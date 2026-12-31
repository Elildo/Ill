import {
  computeCumulativeWorldMatrix,
  computeGlassWorldMargin,
  computeObjectLocalTightBox,
  formatSvgMatrix,
  hasActiveLiquidGlass,
  normalizeLiquidGlassConfig,
} from '../geometry/liquidGlassEngine.js';
import { getLayerMap } from '../layers/layerEngine.js';
import { anchorsToSvgPath, pathObjectToSvgPath, shapeToAnchors } from '../geometry/pathParser.js';
import { getObjectBBox } from '../geometry/math.js';
import { layoutTextBox } from '../typography/textRenderer.js';

const MAX_BACKDROP_DIM = 2048;
const MAX_MASK_DIM = 512;

function hasGlassInSubtree(obj, doc) {
  if (!obj) return false;
  if (hasActiveLiquidGlass(obj)) return true;
  if (obj.kind === 'group' && Array.isArray(obj.childIds) && doc?.objects) {
    for (let i = 0; i < obj.childIds.length; i++) {
      if (hasGlassInSubtree(doc.objects[obj.childIds[i]], doc)) return true;
    }
  }
  return false;
}

/**
 * Returns the exact painter's-order scene partition splitting visible root objects around Liquid Glass nodes:
 * - bottomNonGlass: objects strictly below the first glass object (rendered crisp in base SVG & in backdrop bitmap)
 * - middleItems: ordered sequence of { kind: 'glass' | 'nonGlass', ... } between first and last glass (inclusive)
 * - topNonGlass: objects strictly above the last glass object (rendered crisp in upper overlay SVG)
 * - glassEntries: ordered array of all visible Liquid Glass items with world AABBs & matrices
 */
export function buildSceneGlassPlan(doc, artboardsOverride = null, options = {}) {
  const artboards = artboardsOverride || doc?.artboards || [];
  const rawFocusId = options?.focusArtboardId || null;
  const focusArtboardId =
    rawFocusId && artboards.length > 1 && artboards.some((a) => a && a.id === rawFocusId)
      ? rawFocusId
      : null;
  if (!doc) {
    return {
      artboards,
      focusArtboardId,
      hasGlass: false,
      orderedRoots: [],
      bottomIds: new Set(),
      topIds: new Set(),
      glassIds: new Set(),
      middleNonGlassIds: new Set(),
      glassEntries: [],
      segments: [],
      firstGlassIdx: -1,
      lastGlassIdx: -1,
    };
  }

  const layerMap = getLayerMap(doc);
  const orderedRoots = [];

  const visitLayer = (layer) => {
    if (!layer || !layer.visible) return;
    const layerOpacity = layer.opacity !== undefined ? layer.opacity : 1;
    const layerBlendMode = layer.blendMode && layer.blendMode !== 'normal' ? layer.blendMode : 'normal';
    const oids = layer.objectIds || [];
    for (let i = 0; i < oids.length; i++) {
      const oid = oids[i];
      const obj = doc.objects?.[oid];
      if (!obj || obj.parentId !== null || !obj.visible || obj.kind === 'light') continue;
      const inFocusedScope = !focusArtboardId || !obj.artboardId || obj.artboardId === focusArtboardId;
      const isGlass = inFocusedScope && hasActiveLiquidGlass(obj);
      const hasSubGlass = inFocusedScope && !isGlass && hasGlassInSubtree(obj, doc);
      orderedRoots.push({
        id: oid,
        obj,
        layerId: layer.id,
        layerOpacity,
        layerBlendMode,
        isGlass: isGlass || hasSubGlass,
        isDirectGlass: isGlass,
      });
    }
    const cids = layer.childLayerIds || [];
    for (let i = 0; i < cids.length; i++) {
      visitLayer(layerMap.get(cids[i]));
    }
  };
  (doc.layers || []).filter((l) => !l.parentLayerId).forEach(visitLayer);

  let firstGlassIdx = -1;
  let lastGlassIdx = -1;
  for (let i = 0; i < orderedRoots.length; i++) {
    if (orderedRoots[i].isGlass) {
      if (firstGlassIdx < 0) firstGlassIdx = i;
      lastGlassIdx = i;
    }
  }

  if (firstGlassIdx < 0) {
    return {
      artboards,
      hasGlass: false,
      orderedRoots,
      bottomIds: new Set(orderedRoots.map((r) => r.id)),
      topIds: new Set(),
      glassIds: new Set(),
      middleNonGlassIds: new Set(),
      glassEntries: [],
      segments: [],
      firstGlassIdx: -1,
      lastGlassIdx: -1,
    };
  }

  const bottomIds = new Set();
  const topIds = new Set();
  const glassIds = new Set();
  const middleNonGlassIds = new Set();
  const glassEntries = [];
  const segments = [];
  let pendingNonGlass = null;

  for (let i = 0; i < orderedRoots.length; i++) {
    const r = orderedRoots[i];
    if (i < firstGlassIdx) {
      bottomIds.add(r.id);
      continue;
    }
    if (i > lastGlassIdx) {
      topIds.add(r.id);
      continue;
    }
    if (r.isGlass) {
      if (pendingNonGlass) {
        segments.push(pendingNonGlass);
        pendingNonGlass = null;
      }
      glassIds.add(r.id);
      const cfg = normalizeLiquidGlassConfig(r.obj.liquidGlass);
      const localBox = computeObjectLocalTightBox(r.obj, doc);
      const worldMat = computeCumulativeWorldMatrix(r.obj, doc, 0, 0);
      const margin = computeGlassWorldMargin(cfg);
      const corners = [
        { x: localBox.minX, y: localBox.minY },
        { x: localBox.maxX, y: localBox.minY },
        { x: localBox.maxX, y: localBox.maxY },
        { x: localBox.minX, y: localBox.maxY },
      ].map((p) => ({
        x: worldMat[0] * p.x + worldMat[2] * p.y + worldMat[4],
        y: worldMat[1] * p.x + worldMat[3] * p.y + worldMat[5],
      }));
      const minX = Math.min(...corners.map((c) => c.x));
      const minY = Math.min(...corners.map((c) => c.y));
      const maxX = Math.max(...corners.map((c) => c.x));
      const maxY = Math.max(...corners.map((c) => c.y));
      const entry = {
        ...r,
        cfg,
        localBox,
        worldMat,
        margin,
        worldBounds: { minX, minY, maxX, maxY, width: Math.max(1, maxX - minX), height: Math.max(1, maxY - minY) },
        expandedBounds: { minX: minX - margin, minY: minY - margin, maxX: maxX + margin, maxY: maxY + margin },
        zIndex: i,
      };
      glassEntries.push(entry);
      segments.push({ type: 'glass', entry });
    } else {
      middleNonGlassIds.add(r.id);
      if (!pendingNonGlass) {
        pendingNonGlass = { type: 'nonGlassBand', ids: [], entries: [], bandKey: `mid_${i}`, zIndex: i };
      }
      pendingNonGlass.ids.push(r.id);
      pendingNonGlass.entries.push(r);
    }
  }
  if (pendingNonGlass) segments.push(pendingNonGlass);

  return {
    artboards,
    focusArtboardId,
    hasGlass: glassEntries.length > 0,
    orderedRoots,
    bottomIds,
    topIds,
    glassIds,
    middleNonGlassIds,
    glassEntries,
    segments,
    firstGlassIdx,
    lastGlassIdx,
  };
}

function computeRootWorldBounds(obj, doc) {
  if (!obj) return null;
  const localBox = computeObjectLocalTightBox(obj, doc);
  const wm = computeCumulativeWorldMatrix(obj, doc, 0, 0);
  const corners = [
    { x: localBox.minX, y: localBox.minY },
    { x: localBox.maxX, y: localBox.minY },
    { x: localBox.maxX, y: localBox.maxY },
    { x: localBox.minX, y: localBox.maxY },
  ].map((p) => ({
    x: wm[0] * p.x + wm[2] * p.y + wm[4],
    y: wm[1] * p.x + wm[3] * p.y + wm[5],
  }));
  const minX = Math.min(...corners.map((c) => c.x));
  const minY = Math.min(...corners.map((c) => c.y));
  const maxX = Math.max(...corners.map((c) => c.x));
  const maxY = Math.max(...corners.map((c) => c.y));
  return { minX, minY, maxX, maxY, width: Math.max(1, maxX - minX), height: Math.max(1, maxY - minY) };
}

/**
 * Computes for each Liquid Glass root object the ordered list of overlapping objects
 * stacked strictly in front of it (later glass objects and inter-glass non-glass bands),
 * so back glass borders/strokes never bleed over front objects.
 */
export function computeGlassBorderOccluderMap(plan, doc) {
  const occMap = new Map();
  if (!plan || !plan.hasGlass || !Array.isArray(plan.glassEntries) || plan.glassEntries.length === 0) {
    return { occMap, sig: '' };
  }

  const bandBoundsCache = new Map();
  const sigParts = [];
  const glassEntries = plan.glassEntries;
  const segments = plan.segments || [];

  for (let i = 0; i < glassEntries.length; i++) {
    const geA = glassEntries[i];
    const strokeW = Number(geA.obj?.stroke?.width || 0);
    const edgeW = Number(geA.cfg?.edgeThickness || 0);
    const padA = Math.max(8, strokeW + edgeW + 6);
    const occs = [];

    for (let si = 0; si < segments.length; si++) {
      const seg = segments[si];
      if (seg.type === 'glass') {
        const geB = seg.entry;
        if (!geB || geB.zIndex <= geA.zIndex) continue;
        if (boundsOverlap(geA.worldBounds, geB.worldBounds, padA)) {
          occs.push({ id: geB.id, kind: 'glass', zIndex: geB.zIndex });
        }
      } else if (seg.type === 'nonGlassBand') {
        if ((seg.zIndex ?? -1) <= geA.zIndex) continue;
        (seg.entries || []).forEach((nb) => {
          if (!nb || !nb.obj) return;
          let b = bandBoundsCache.get(nb.id);
          if (!b) {
            b = computeRootWorldBounds(nb.obj, doc);
            if (b) bandBoundsCache.set(nb.id, b);
          }
          if (b && boundsOverlap(geA.worldBounds, b, padA)) {
            occs.push({ id: nb.id, kind: 'nonGlass', zIndex: seg.zIndex ?? 0 });
          }
        });
      }
    }

    if (occs.length > 0) {
      occMap.set(geA.id, occs);
      sigParts.push(`${geA.id}<${occs.map((o) => o.id).join(',')}`);
    }
  }

  return { occMap, sig: sigParts.join('|') };
}

/**
 * Checks whether a world bounding box intersects the visible viewport world rect.
 */
export function isBoundsInViewport(bounds, viewWorld, pad = 0) {
  if (!bounds || !viewWorld) return true;
  return !(
    bounds.maxX + pad < viewWorld.minX ||
    bounds.minX - pad > viewWorld.maxX ||
    bounds.maxY + pad < viewWorld.minY ||
    bounds.minY - pad > viewWorld.maxY
  );
}

export function boundsOverlap(a, b, pad = 0) {
  if (!a || !b) return false;
  return !(
    a.maxX + pad < b.minX ||
    a.minX - pad > b.maxX ||
    a.maxY + pad < b.minY ||
    a.minY - pad > b.maxY
  );
}

/**
 * Computes the world-space capture rect covering artboards + visible non-glass objects so
 * panning & zooming reuse a single cached backdrop bitmap without re-rasterizing SVG.
 */
export function computeWorldBackdropRect(doc, artboards, extraObjects = [], pad = 120, options = {}) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  const expand = (x0, y0, x1, y1) => {
    if (!Number.isFinite(x0) || !Number.isFinite(y0) || !Number.isFinite(x1) || !Number.isFinite(y1)) return;
    if (x0 < minX) minX = x0;
    if (y0 < minY) minY = y0;
    if (x1 > maxX) maxX = x1;
    if (y1 > maxY) maxY = y1;
  };

  const allArts = Array.isArray(artboards) ? artboards : [];
  const rawFocusId = options?.focusArtboardId || null;
  const focusedArt =
    rawFocusId && allArts.length > 1
      ? allArts.find((a) => a && a.id === rawFocusId) || null
      : null;
  const targetArts = focusedArt ? [focusedArt] : allArts;

  targetArts.forEach((a) => {
    if (!a) return;
    expand(a.x || 0, a.y || 0, (a.x || 0) + (a.width || 800), (a.y || 0) + (a.height || 600));
  });

  extraObjects.forEach((o) => {
    if (!o) return;
    if (focusedArt && o.artboardId && o.artboardId !== focusedArt.id) return;
    const bb = getObjectBBox(o);
    if (bb) expand(bb.x, bb.y, bb.x + bb.width, bb.y + bb.height);
  });

  if (!Number.isFinite(minX)) {
    minX = 0;
    minY = 0;
    maxX = 1200;
    maxY = 800;
  }

  minX -= pad;
  minY -= pad;
  maxX += pad;
  maxY += pad;
  const worldW = Math.max(64, maxX - minX);
  const worldH = Math.max(64, maxY - minY);
  const maxDim = Math.max(512, Number(options?.maxDim) || MAX_BACKDROP_DIM);
  const maxScale = Math.max(0.5, Number(options?.maxScale) || 1.5);
  const scale = Math.min(maxScale, maxDim / Math.max(worldW, worldH));
  const pixelW = Math.max(16, Math.round(worldW * scale));
  const pixelH = Math.max(16, Math.round(worldH * scale));

  return {
    x: minX,
    y: minY,
    width: worldW,
    height: worldH,
    pixelW,
    pixelH,
    scale,
  };
}

/**
 * Serializes a subset of SVG DOM nodes cleanly into a standalone SVG data blob URL
 * for crisp one-shot rasterization into an offscreen Canvas bitmap.
 */
function serializeSvgLayerNodesToUrl(rect, nodesMarkup, bgColor = null) {
  const bgRect = bgColor
    ? `<rect x="${rect.x}" y="${rect.y}" width="${rect.width}" height="${rect.height}" fill="${bgColor}"/>`
    : '';
  const svgStr =
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" ` +
    `width="${rect.pixelW}" height="${rect.pixelH}" viewBox="${rect.x} ${rect.y} ${rect.width} ${rect.height}">` +
    `${bgRect}${nodesMarkup}</svg>`;
  const blob = new Blob([svgStr], { type: 'image/svg+xml;charset=utf-8' });
  return URL.createObjectURL(blob);
}

function drawVectorPathOnCtx(ctx, obj, doc) {
  const { width = 100, height = 100 } = obj.transform || {};
  if (obj.kind === 'shape') {
    const sh = shapeToAnchors(obj);
    const d = anchorsToSvgPath(sh.anchors, sh.closed);
    if (d && typeof Path2D !== 'undefined') {
      const p = new Path2D(d);
      return { path2d: p, fillRule: obj.fillRule || 'nonzero' };
    }
    ctx.beginPath();
    ctx.rect(0, 0, width, height);
    return { path2d: null, fillRule: 'nonzero' };
  }
  if (obj.kind === 'path') {
    const d = pathObjectToSvgPath(obj);
    if (d && typeof Path2D !== 'undefined') {
      const fillRule = obj.fillRule || (obj.subpaths && obj.subpaths.length > 1 ? 'evenodd' : 'nonzero');
      return { path2d: new Path2D(d), fillRule };
    }
    ctx.beginPath();
    ctx.rect(0, 0, width, height);
    return { path2d: null, fillRule: 'nonzero' };
  }
  if (obj.kind === 'image') {
    const crop = obj.crop || { x: 0, y: 0, width: 1, height: 1 };
    ctx.beginPath();
    ctx.rect((crop.x || 0) * width, (crop.y || 0) * height, (crop.width ?? 1) * width, (crop.height ?? 1) * height);
    return { path2d: null, fillRule: 'nonzero' };
  }
  if (obj.kind === 'text' && obj.text) {
    const { lines } = layoutTextBox(obj.text, width, height);
    ctx.save();
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    const ops = [];
    lines.forEach((line) => {
      line.segments.forEach((seg) => {
        if (!seg.text) return;
        const style = seg.fontStyle || (seg.italic ? 'italic' : 'normal');
        const weight = seg.fontWeight || 400;
        const size = seg.effectiveFontSize || obj.text.fontSize || 24;
        const famRaw = seg.fontFamily || obj.text.fontFamily || 'sans-serif';
        const fam = /[\s,]/.test(famRaw) && !/^['"]/.test(famRaw) ? `'${famRaw}', sans-serif` : famRaw;
        ops.push({
          text: seg.text,
          x: seg.x,
          y: line.y + (seg.baselineDy || 0),
          font: `${style} ${weight} ${size}px ${fam}`,
          sx: (seg.scaleX ?? 100) / 100,
          sy: (seg.scaleY ?? 100) / 100,
          sk: seg.skewX || 0,
        });
      });
    });
    ctx.restore();
    return { textOps: ops };
  }
  ctx.beginPath();
  ctx.rect(0, 0, width, height);
  return { path2d: null, fillRule: 'nonzero' };
}

/**
 * Generates or retrieves a cached alpha silhouette mask canvas for any Liquid Glass object
 * (`shape`, `path`, `image`, `text`, `group`) in its `localBox` coordinate space.
 */
export class GlassObjectMaskCache {
  constructor(maxEntries = 192) {
    this.maxEntries = maxEntries;
    this.cache = new Map();
  }

  clear() {
    this.cache.clear();
  }

  _buildKey(obj, doc, localBox) {
    const w = Math.round(localBox.width || 100);
    const h = Math.round(localBox.height || 100);
    if (obj.kind === 'shape') {
      return `sh:${obj.shapeKind}:${w}x${h}:${obj.cornerRadius ?? 0}:${obj.pointsCount ?? 0}:${obj.innerRadiusRatio ?? 0}`;
    }
    if (obj.kind === 'path') {
      const d = pathObjectToSvgPath(obj);
      return `pa:${w}x${h}:${obj.fillRule || ''}:${d.length}:${d.slice(0, 64)}:${d.slice(-32)}`;
    }
    if (obj.kind === 'text') {
      const t = obj.text || {};
      const runsSig = Array.isArray(t.runs) && t.runs.length > 0
        ? t.runs.map((r) => `${r.start || 0}-${r.end || 0}:${r.fontSize || ''}:${r.fontFamily || ''}:${r.fontWeight || ''}:${r.fontStyle || ''}:${r.italic ? 1 : 0}:${r.letterSpacing ?? ''}:${r.scaleX ?? ''}:${r.scaleY ?? ''}`).join(',')
        : '';
      return `tx:${obj.id}:${w}x${h}:${t.content || ''}:${t.fontSize || 24}:${t.fontWeight || 400}:${t.fontStyle || ''}:${t.fontFamily || ''}:${t.align || ''}:${t.letterSpacing || 0}:${t.lineHeight || 1.25}:${t.arcAmount || 0}:${t.textPathId || ''}:${t.textPathOffset ?? 0}:${t.writingMode || ''}:${t.textOrientation || ''}:${runsSig}`;
    }
    if (obj.kind === 'image') {
      const c = obj.crop || {};
      return `im:${w}x${h}:${c.x || 0},${c.y || 0},${c.width ?? 1},${c.height ?? 1}`;
    }
    const cids = (obj.childIds || []).map((id) => {
      const ch = doc?.objects?.[id];
      if (!ch) return id;
      const t = ch.transform || {};
      return `${id}:${Math.round(t.x || 0)},${Math.round(t.y || 0)},${Math.round(t.width || 0)}x${Math.round(t.height || 0)},r${(t.rotation || 0).toFixed(1)},sk${(t.skewX || 0).toFixed(1)}_${(t.skewY || 0).toFixed(1)},s${(t.scaleX ?? 1).toFixed(3)}_${(t.scaleY ?? 1).toFixed(3)},f${t.flipX ? 1 : 0}${t.flipY ? 1 : 0},p${(t.pivotX ?? 0.5).toFixed(2)}_${(t.pivotY ?? 0.5).toFixed(2)}`;
    }).join('|');
    return `gr:${obj.id}:${w}x${h}:${cids}`;
  }

  getMask(obj, doc, localBox) {
    const key = this._buildKey(obj, doc, localBox);
    if (this.cache.has(key)) {
      const hit = this.cache.get(key);
      this.cache.delete(key);
      this.cache.set(key, hit);
      return hit;
    }

    const w = Math.max(4, localBox.width || 100);
    const h = Math.max(4, localBox.height || 100);
    const scale = Math.min(2, MAX_MASK_DIM / Math.max(w, h));
    const pw = Math.max(8, Math.round(w * scale));
    const ph = Math.max(8, Math.round(h * scale));

    const canvas = document.createElement('canvas');
    canvas.width = pw;
    canvas.height = ph;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, pw, ph);
    ctx.save();
    ctx.scale(pw / w, ph / h);
    ctx.translate(-localBox.minX, -localBox.minY);
    ctx.fillStyle = '#FFFFFF';

    const drawSingle = (targetObj, offsetX = 0, offsetY = 0) => {
      if (!targetObj) return;
      ctx.save();
      if (offsetX || offsetY) ctx.translate(offsetX, offsetY);
      const info = drawVectorPathOnCtx(ctx, targetObj, doc);
      if (info?.textOps) {
        info.textOps.forEach((op) => {
          ctx.save();
          ctx.font = op.font;
          ctx.translate(op.x, op.y);
          if (Math.abs(op.sk) > 0.1) ctx.transform(1, 0, -Math.tan((op.sk * Math.PI) / 180), 1, 0, 0);
          if (Math.abs(op.sx - 1) > 0.001 || Math.abs(op.sy - 1) > 0.001) ctx.scale(op.sx, op.sy);
          ctx.fillText(op.text, 0, 0);
          ctx.restore();
        });
      } else if (info?.path2d) {
        ctx.fill(info.path2d, info.fillRule);
      } else {
        ctx.fill();
      }
      ctx.restore();
    };

    if (obj.kind === 'group') {
      // Use direct local relative positions for clean group silhouettes
      const applyChildLocalCtxTransform = (ch, ox, oy) => {
        const tr = ch.transform || {};
        const cx = (Number(tr.x) || 0) - ox;
        const cy = (Number(tr.y) || 0) - oy;
        const cw = Number(tr.width) || 0;
        const chH = Number(tr.height) || 0;
        const pivotX = Number.isFinite(Number(tr.pivotX)) ? Number(tr.pivotX) : 0.5;
        const pivotY = Number.isFinite(Number(tr.pivotY)) ? Number(tr.pivotY) : 0.5;
        const px = cw * pivotX;
        const py = chH * pivotY;
        const rot = Number(tr.rotation) || 0;
        const skx = Number(tr.skewX) || 0;
        const sky = Number(tr.skewY) || 0;
        const sx = Number.isFinite(Number(tr.scaleX)) ? Number(tr.scaleX) : 1;
        const sy = Number.isFinite(Number(tr.scaleY)) ? Number(tr.scaleY) : 1;
        const hasSkew = Math.abs(skx) > 1e-4 || Math.abs(sky) > 1e-4;
        const hasScale = Math.abs(sx - 1) > 1e-4 || Math.abs(sy - 1) > 1e-4;
        ctx.translate(cx, cy);
        if (Math.abs(rot) > 1e-4) {
          ctx.translate(px, py);
          ctx.rotate((rot * Math.PI) / 180);
          ctx.translate(-px, -py);
        }
        if (hasSkew || hasScale) {
          ctx.translate(px, py);
          if (Math.abs(skx) > 1e-4) ctx.transform(1, 0, Math.tan((skx * Math.PI) / 180), 1, 0, 0);
          if (Math.abs(sky) > 1e-4) ctx.transform(1, Math.tan((sky * Math.PI) / 180), 0, 1, 0, 0);
          if (hasScale) ctx.scale(sx, sy);
          ctx.translate(-px, -py);
        }
        if (tr.flipX || tr.flipY) {
          ctx.translate(tr.flipX ? cw : 0, tr.flipY ? chH : 0);
          ctx.scale(tr.flipX ? -1 : 1, tr.flipY ? -1 : 1);
        }
      };
      const drawGroupRel = (gObj, ox, oy) => {
        (gObj.childIds || []).forEach((cid) => {
          const ch = doc?.objects?.[cid];
          if (!ch || !ch.visible) return;
          ctx.save();
          applyChildLocalCtxTransform(ch, ox, oy);
          if (ch.kind === 'group') {
            drawGroupRel(ch, Number(ch.transform?.x) || 0, Number(ch.transform?.y) || 0);
          } else {
            drawSingle(ch, 0, 0);
          }
          ctx.restore();
        });
      };
      drawGroupRel(obj, obj.transform?.x || 0, obj.transform?.y || 0);
    } else {
      drawSingle(obj, 0, 0);
    }

    ctx.restore();

    const entry = { key, canvas, width: pw, height: ph, version: (this._ver = (this._ver || 0) + 1) };
    if (this.cache.size >= this.maxEntries) {
      const firstKey = this.cache.keys().next().value;
      this.cache.delete(firstKey);
    }
    this.cache.set(key, entry);
    return entry;
  }
}

/**
 * Asynchronous double-buffered SVG->Canvas rasterizer cache for backdrop & inter-glass bands.
 * Never stalls pan/zoom or glass dragging: only refreshes when underlying non-glass SVG markup changes.
 */
export class SharedBackdropRasterCache {
  constructor() {
    this.entries = new Map(); // key -> { sig, canvas, rect, version, inFlight, inFlightSig, queued, url }
    this.serializer = typeof XMLSerializer !== 'undefined' ? new XMLSerializer() : null;
    this.versionCounter = 1;
    this._destroyed = false;
  }

  destroy() {
    this._destroyed = true;
    this.entries.forEach((e) => {
      e.queued = null;
      if (e.url) URL.revokeObjectURL(e.url);
    });
    this.entries.clear();
  }

  _serializeElement(node) {
    if (!node || !this.serializer) return '';
    try {
      return this.serializer.serializeToString(node);
    } catch {
      return '';
    }
  }

  /**
   * Builds SVG markup for a specific list of root object IDs from the live `layersG` DOM,
   * preserving exact layer opacity and blendMode attributes.
   */
  collectNodesMarkup(layersG, rootIdsSet, artboardsMarkup = '', lightingMarkup = '') {
    const parts = [];
    if (artboardsMarkup) parts.push(artboardsMarkup);
    if (layersG && rootIdsSet && rootIdsSet.size > 0) {
      const visitLayerG = (layerEl) => {
        if (!layerEl) return;
        const op = layerEl.getAttribute('opacity');
        const st = layerEl.getAttribute('style');
        const inner = [];
        for (let i = 0; i < layerEl.children.length; i++) {
          const ch = layerEl.children[i];
          if (ch.hasAttribute('data-layer-id')) {
            const sub = visitLayerG(ch);
            if (sub) inner.push(sub);
          } else {
            const oid = ch.getAttribute('data-obj-id');
            if (oid && rootIdsSet.has(oid)) {
              inner.push(this._serializeElement(ch));
            }
          }
        }
        if (inner.length === 0) return '';
        const attrs = [];
        if (op !== null && op !== '1') attrs.push(`opacity="${op}"`);
        if (st) attrs.push(`style="${st.replace(/"/g, '&quot;')}"`);
        return attrs.length > 0 ? `<g ${attrs.join(' ')}>${inner.join('')}</g>` : inner.join('');
      };

      for (let i = 0; i < layersG.children.length; i++) {
        const res = visitLayerG(layersG.children[i]);
        if (res) parts.push(res);
      }
    }
    if (lightingMarkup) parts.push(lightingMarkup);
    return parts.join('');
  }

  serializeArtboards(artboards) {
    return (artboards || []).map((a) =>
      `<rect x="${a.x || 0}" y="${a.y || 0}" width="${a.width || 800}" height="${a.height || 600}" fill="${a.background || '#FFFFFF'}"/>`
    ).join('');
  }

  serializeLighting(lightingG) {
    if (!lightingG || lightingG.childNodes.length === 0) return '';
    return this._serializeElement(lightingG);
  }

  _startDecode(key, entry, job) {
    if (this._destroyed || !this.entries.has(key)) return;
    const { sig, rect, markup, bgColor, onReady } = job;
    entry.inFlight = true;
    entry.inFlightSig = sig;
    if (typeof Image === 'undefined' || typeof Blob === 'undefined' || typeof URL === 'undefined') {
      entry.inFlight = false;
      entry.inFlightSig = '';
      return;
    }

    const url = serializeSvgLayerNodesToUrl(rect, markup, bgColor);
    entry.url = url;
    const img = new Image();
    img.decoding = 'async';

    const pumpNext = () => {
      const nextJob = entry.queued;
      entry.queued = null;
      entry.inFlight = false;
      entry.inFlightSig = '';
      if (this._destroyed || !this.entries.has(key) || !nextJob) return;
      if (nextJob.sig === entry.sig && entry.canvas) return;
      this._startDecode(key, entry, nextJob);
    };

    img.onload = () => {
      URL.revokeObjectURL(url);
      if (entry.url === url) entry.url = null;
      if (!this._destroyed && this.entries.has(key)) {
        const canvas = entry.canvas || document.createElement('canvas');
        if (canvas.width !== rect.pixelW) canvas.width = rect.pixelW;
        if (canvas.height !== rect.pixelH) canvas.height = rect.pixelH;
        const ctx = canvas.getContext('2d');
        ctx.clearRect(0, 0, rect.pixelW, rect.pixelH);
        ctx.drawImage(img, 0, 0, rect.pixelW, rect.pixelH);
        entry.canvas = canvas;
        entry.rect = rect;
        entry.sig = sig;
        entry.version = ++this.versionCounter;
        if (typeof onReady === 'function') onReady(key, entry);
      }
      pumpNext();
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      if (entry.url === url) entry.url = null;
      pumpNext();
    };
    img.src = url;
  }

  /**
   * Returns current ready raster `{ canvas, rect, version }` for `key`,
   * decoding at most one snapshot in flight and coalescing rapid live changes into `queued`
   * so moving objects continuously update the backdrop in real time without starvation.
   */
  requestSnapshot(key, rect, markup, bgColor, onReady) {
    const sig = `${rect.x},${rect.y},${rect.width},${rect.height},${rect.pixelW}x${rect.pixelH}|${bgColor || ''}|${markup.length}|${markup.slice(0, 128)}|${markup.slice(-128)}|${fastHash(markup)}`;
    let entry = this.entries.get(key);
    if (entry && entry.sig === sig && entry.canvas && !entry.inFlight) {
      return entry;
    }

    if (!entry) {
      entry = { sig: '', canvas: null, rect, version: 0, inFlight: false, inFlightSig: '', queued: null, url: null };
      this.entries.set(key, entry);
    }

    const job = { sig, rect, markup, bgColor, onReady };
    if (entry.inFlight) {
      // Already decoding latest? Drop duplicate. Otherwise keep only newest frame to decode next.
      if (entry.inFlightSig === sig) {
        entry.queued = null;
      } else {
        entry.queued = job;
      }
      return entry;
    }

    this._startDecode(key, entry, job);
    return entry;
  }

  /**
   * Prunes unused band cache entries to keep memory bounded.
   */
  prune(activeKeys) {
    for (const k of this.entries.keys()) {
      if (!activeKeys.has(k)) this.entries.delete(k);
    }
  }
}

function fastHash(str) {
  let h = 2166136261 >>> 0;
  const step = str.length > 65536 ? Math.max(1, Math.floor(str.length / 16384)) : 1;
  for (let i = 0; i < str.length; i += step) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h.toString(36);
}

/**
 * Helper used by both WebGL2 and Canvas2D to compute a fast transform signature for refracted light caching.
 */
export function computeGlassMatrixString(mat) {
  return formatSvgMatrix(mat, 4);
}
