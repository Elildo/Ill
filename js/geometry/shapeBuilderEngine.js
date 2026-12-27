import { createId } from '../core/id.js';
import {
  cloneDeep,
  createDefaultFill,
  createDefaultStroke,
  createPathObject,
} from '../core/objectManager.js';
import { normalizePathObjectWorld } from './nodeEngine.js';
import {
  computePolygonArea,
  extractWorldLoopsFromLeaf,
  isPointInWorldShape,
  leafLocalToWorld,
  sampleLoopPolygon,
  worldLoopsToPathObject,
  worldLoopsToSvgPath,
} from './objectCutterEngine.js';
import {
  evaluateMultiBooleanWorldShapes,
  executePathfinderOperation,
  expandSelectedToVectorItems,
} from './pathfinderEngine.js';
import {
  applySubpathsToObject,
  getResolvedSubpaths,
} from './pathParser.js';

export const SHAPE_BUILDER_DEFAULT_CONFIG = {
  mode: 'merge', // 'merge' | 'erase' | 'extract'
  colorSource: 'first', // 'original' | 'first' | 'last' | 'custom'
  customColor: '#7C6EF7',
  customStrokeEnabled: false,
  customStrokeColor: '#E2E8F0',
  customStrokeWidth: 2,
  gapDetection: false,
  gapTolerance: 4,
  preserveOriginals: true,
  keepUnmodified: true,
  minArea: 0.5,
};

function computeSignedPolygonArea(poly) {
  if (!poly || poly.length < 3) return 0;
  let area2 = 0;
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % n];
    area2 += a.x * b.y - b.x * a.y;
  }
  return area2 * 0.5;
}

function computePolygonCentroid(poly) {
  if (!poly || poly.length === 0) return { x: 0, y: 0 };
  let sx = 0;
  let sy = 0;
  let area2 = 0;
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % n];
    const cross = a.x * b.y - b.x * a.y;
    area2 += cross;
    sx += (a.x + b.x) * cross;
    sy += (a.y + b.y) * cross;
  }
  if (Math.abs(area2) > 1e-4) {
    return { x: sx / (3 * area2), y: sy / (3 * area2) };
  }
  let mx = 0;
  let my = 0;
  for (const p of poly) {
    mx += p.x;
    my += p.y;
  }
  return { x: mx / n, y: my / n };
}

/**
 * Computes net region area (outer boundary minus inner holes) and orientation.
 */
function computeShapeMetrics(shape) {
  if (!shape?.loops || shape.loops.length === 0) {
    return { netArea: 0, outerArea: 0, holeCount: 0, hasHoles: false, orientation: 'ccw', outerPoly: [] };
  }
  const outerPoly = sampleLoopPolygon(shape.loops[0]);
  const signedOuter = computeSignedPolygonArea(outerPoly);
  const outerArea = Math.abs(signedOuter);
  let holeArea = 0;
  for (let i = 1; i < shape.loops.length; i++) {
    holeArea += Math.abs(computePolygonArea(sampleLoopPolygon(shape.loops[i])));
  }
  const netArea = Math.max(0, outerArea - holeArea);
  return {
    netArea,
    outerArea,
    holeCount: Math.max(0, shape.loops.length - 1),
    hasHoles: shape.loops.length > 1,
    orientation: signedOuter >= 0 ? 'cw' : 'ccw',
    outerPoly,
  };
}

/**
 * Computes a guaranteed interior label point for placing `+` / `−` / `↗` glyphs.
 * Avoids floating inside donut holes or outside concave regions.
 */
export function computeInteriorPointForShape(shape, fallbackPoly = null) {
  const outerPoly = fallbackPoly || (shape?.loops?.[0] ? sampleLoopPolygon(shape.loops[0]) : []);
  const centroid = computePolygonCentroid(outerPoly);
  if (!shape || !shape.bbox) return centroid;
  if (isPointInWorldShape(centroid, shape)) {
    return centroid;
  }

  const { minX, maxX, minY, maxY } = shape.bbox;
  const w = maxX - minX;
  const h = maxY - minY;
  if (w <= 1e-4 || h <= 1e-4) return centroid;

  let bestPt = centroid;
  let bestSpan = -1;

  // Scan horizontal chords across bbox to find midpoint of widest strictly-inside span
  const rows = 9;
  const cols = 32;
  for (let r = 1; r <= rows; r++) {
    const y = minY + (h * r) / (rows + 1);
    let spanStart = -1;
    let spanLen = 0;
    for (let c = 0; c <= cols; c++) {
      const x = minX + (w * c) / cols;
      const inside = c < cols && isPointInWorldShape({ x, y }, shape);
      if (inside) {
        if (spanStart < 0) spanStart = c;
        spanLen++;
      } else if (spanStart >= 0) {
        if (spanLen > bestSpan) {
          bestSpan = spanLen;
          const midC = spanStart + (spanLen - 1) * 0.5;
          bestPt = { x: minX + (w * midC) / cols, y };
        }
        spanStart = -1;
        spanLen = 0;
      }
    }
  }

  // Fallback vertical scan if region is very narrow horizontally
  if (bestSpan <= 0) {
    const vCols = 9;
    const vRows = 32;
    for (let c = 1; c <= vCols; c++) {
      const x = minX + (w * c) / (vCols + 1);
      let spanStart = -1;
      let spanLen = 0;
      for (let r = 0; r <= vRows; r++) {
        const y = minY + (h * r) / vRows;
        const inside = r < vRows && isPointInWorldShape({ x, y }, shape);
        if (inside) {
          if (spanStart < 0) spanStart = r;
          spanLen++;
        } else if (spanStart >= 0) {
          if (spanLen > bestSpan) {
            bestSpan = spanLen;
            const midR = spanStart + (spanLen - 1) * 0.5;
            bestPt = { x, y: minY + (h * midR) / vRows };
          }
          spanStart = -1;
          spanLen = 0;
        }
      }
    }
  }

  return bestPt;
}

function fillPreviewHex(fill) {
  if (!fill || fill.type === 'none') return 'none';
  if (fill.type === 'solid') return fill.color || '#7C6EF7';
  if (Array.isArray(fill.gradientStops) && fill.gradientStops.length > 0) {
    return fill.gradientStops[0].color || '#7C6EF7';
  }
  return '#7C6EF7';
}

function hasValidStyleFill(fill) {
  if (!fill || fill.type === 'none') return false;
  return (fill.opacity ?? 1) > 0;
}

function resolveStyleObject(picked, cfg, fallbackStyle = null) {
  let styleReg = picked[0];
  if (cfg.colorSource === 'last') {
    styleReg = picked[picked.length - 1];
  } else if (cfg.colorSource === 'original' && fallbackStyle) {
    styleReg = fallbackStyle;
  }

  const baseFill = hasValidStyleFill(styleReg?.fill)
    ? cloneDeep(styleReg.fill)
    : cloneDeep(styleReg?.fill || createDefaultFill('#7C6EF7', 'solid'));
  const fillToUse = cfg.colorSource === 'custom'
    ? createDefaultFill(cfg.customColor || '#7C6EF7', 'solid')
    : baseFill;

  const strokeToUse = cfg.customStrokeEnabled
    ? createDefaultStroke(cfg.customStrokeColor || '#E2E8F0', Math.max(0, Number(cfg.customStrokeWidth ?? 2)))
    : cloneDeep(styleReg?.stroke || createDefaultStroke('#000000', 0));

  return {
    styleReg,
    fillToUse,
    strokeToUse,
    opacity: styleReg?.opacity ?? 1,
    blendMode: styleReg?.blendMode || 'normal',
    effects: cloneDeep(styleReg?.effects || []),
  };
}

function collectSelectedVectorLeafIds(doc, selectedIds) {
  const out = [];
  const seen = new Set();
  const walk = (id) => {
    if (!id || seen.has(id)) return;
    const o = doc?.objects?.[id];
    if (!o) return;
    seen.add(id);
    if (o.kind === 'group') {
      (o.childIds || []).forEach(walk);
    } else if (o.kind === 'path' || o.kind === 'shape') {
      out.push(id);
    }
  };
  (selectedIds || []).forEach(walk);
  return out;
}

function reverseSubpathAnchors(anchors) {
  return [...anchors].reverse().map((a) => ({
    id: createId('vtx'),
    x: a.x,
    y: a.y,
    inHandle: a.outHandle ? { ...a.outHandle } : null,
    outHandle: a.inHandle ? { ...a.inHandle } : null,
    type: a.type || ((a.inHandle || a.outHandle) ? 'cusp' : 'corner'),
  }));
}

function pointToSegDistance(pt, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  if (len2 < 1e-8) return { dist: Math.hypot(pt.x - a.x, pt.y - a.y), closest: { x: a.x, y: a.y } };
  const t = Math.max(0, Math.min(1, ((pt.x - a.x) * dx + (pt.y - a.y) * dy) / len2));
  const cx = a.x + dx * t;
  const cy = a.y + dy * t;
  return { dist: Math.hypot(pt.x - cx, pt.y - cy), closest: { x: cx, y: cy } };
}

/**
 * Detects real gaps between open path endpoints (self-closing gaps and inter-path endpoint bridges)
 * within `gapTolerance` without mutating the source document.
 */
export function detectShapeBuilderGaps(doc, selectedIds, gapTolerance = 4) {
  const tol = Math.max(0.5, Number(gapTolerance) || 4);
  const leafIds = collectSelectedVectorLeafIds(doc, selectedIds);
  const gapSegments = [];
  const openEntries = [];

  for (const oid of leafIds) {
    const obj = doc.objects[oid];
    if (!obj || obj.kind !== 'path') continue;
    const subs = getResolvedSubpaths(obj);
    subs.forEach((sp, subIdx) => {
      if (sp.closed || !sp.anchors || sp.anchors.length < 2) return;
      const worldAnchors = sp.anchors.map((a) => ({
        id: a.id || createId('vtx'),
        x: leafLocalToWorld(doc, obj, a).x,
        y: leafLocalToWorld(doc, obj, a).y,
        inHandle: a.inHandle ? leafLocalToWorld(doc, obj, a.inHandle) : null,
        outHandle: a.outHandle ? leafLocalToWorld(doc, obj, a.outHandle) : null,
        type: a.type || ((a.inHandle || a.outHandle) ? 'cusp' : 'corner'),
      }));
      const pStart = { x: worldAnchors[0].x, y: worldAnchors[0].y };
      const last = worldAnchors[worldAnchors.length - 1];
      const pEnd = { x: last.x, y: last.y };
      const selfDist = Math.hypot(pEnd.x - pStart.x, pEnd.y - pStart.y);

      if (selfDist <= tol) {
        gapSegments.push({
          p0: pEnd,
          p1: pStart,
          dist: selfDist,
          type: 'selfClose',
          objId: oid,
          subIdx,
        });
        openEntries.push({
          objId: oid,
          subIdx,
          obj,
          worldAnchors,
          pStart,
          pEnd,
          selfClosed: true,
        });
      } else {
        openEntries.push({
          objId: oid,
          subIdx,
          obj,
          worldAnchors,
          pStart,
          pEnd,
          selfClosed: false,
        });
      }
    });
  }

  // Pair remaining open endpoints across different subpaths within tolerance
  const endpoints = [];
  openEntries.forEach((entry, entryIdx) => {
    if (entry.selfClosed) return;
    endpoints.push({ entryIdx, endKind: 'start', pt: entry.pStart, used: false });
    endpoints.push({ entryIdx, endKind: 'end', pt: entry.pEnd, used: false });
  });

  const candidatePairs = [];
  for (let i = 0; i < endpoints.length; i++) {
    for (let j = i + 1; j < endpoints.length; j++) {
      if (endpoints[i].entryIdx === endpoints[j].entryIdx) continue;
      const d = Math.hypot(endpoints[i].pt.x - endpoints[j].pt.x, endpoints[i].pt.y - endpoints[j].pt.y);
      if (d <= tol) {
        candidatePairs.push({ i, j, d });
      }
    }
  }
  candidatePairs.sort((a, b) => a.d - b.d);

  const bridges = [];
  for (const pair of candidatePairs) {
    const epA = endpoints[pair.i];
    const epB = endpoints[pair.j];
    if (epA.used || epB.used) continue;
    epA.used = true;
    epB.used = true;
    bridges.push({ epA, epB, dist: pair.d });
    gapSegments.push({
      p0: epA.pt,
      p1: epB.pt,
      dist: pair.d,
      type: 'bridge',
      objIdA: openEntries[epA.entryIdx].objId,
      objIdB: openEntries[epB.entryIdx].objId,
    });
  }

  // Detect any remaining open endpoint very close to another shape's boundary edge (visual hint)
  const unusedEndpoints = endpoints.filter((ep) => !ep.used);
  if (unusedEndpoints.length > 0) {
    for (const oid of leafIds) {
      const obj = doc.objects[oid];
      const sh = extractWorldLoopsFromLeaf(doc, obj);
      if (!sh?.segments?.length) continue;
      for (const ep of unusedEndpoints) {
        if (ep.used || openEntries[ep.entryIdx].objId === oid) continue;
        let bestD = tol;
        let bestPt = null;
        for (const seg of sh.segments) {
          const res = pointToSegDistance(ep.pt, seg.p0, seg.p3);
          if (res.dist <= bestD) {
            bestD = res.dist;
            bestPt = res.closest;
          }
        }
        if (bestPt) {
          ep.used = true;
          gapSegments.push({
            p0: ep.pt,
            p1: bestPt,
            dist: bestD,
            type: 'snapToEdge',
            objId: openEntries[ep.entryIdx].objId,
            targetObjId: oid,
          });
        }
      }
    }
  }

  return {
    gapSegments,
    gapCount: gapSegments.length,
    openEntries,
    bridges,
  };
}

/**
 * Builds a cloned virtual analysis document where detected gaps are virtually closed
 * without ever mutating the original user document.
 */
function buildVirtualGapClosedDoc(doc, selectedIds, gapInfo) {
  const virtualDoc = cloneDeep(doc);
  const virtualSelectedIds = [...selectedIds];
  const virtualObjIds = new Set();
  const selfClosedByObj = new Map();

  gapInfo.openEntries.forEach((entry) => {
    if (!entry.selfClosed) return;
    if (!selfClosedByObj.has(entry.objId)) selfClosedByObj.set(entry.objId, new Set());
    selfClosedByObj.get(entry.objId).add(entry.subIdx);
  });

  // Virtually close self-closing open subpaths in the cloned doc
  selfClosedByObj.forEach((subIdxSet, oid) => {
    const obj = virtualDoc.objects[oid];
    if (!obj || obj.kind !== 'path') return;
    const subs = getResolvedSubpaths(obj).map((sp, idx) => (subIdxSet.has(idx) ? { ...sp, closed: true } : sp));
    virtualDoc.objects[oid] = normalizePathObjectWorld(applySubpathsToObject(obj, subs));
    virtualObjIds.add(oid);
  });

  // Chain bridged open entries into closed virtual loops when bridges form cycles
  const unclosedEntries = gapInfo.openEntries
    .map((e, idx) => ({ ...e, origIdx: idx }))
    .filter((e) => !e.selfClosed);

  if (gapInfo.bridges.length >= 2 && unclosedEntries.length >= 2) {
    const adj = new Map();
    const addAdj = (entryIdx, endKind, otherIdx, otherEndKind) => {
      if (!adj.has(entryIdx)) adj.set(entryIdx, {});
      adj.get(entryIdx)[endKind] = { otherIdx, otherEndKind };
    };
    gapInfo.bridges.forEach(({ epA, epB }) => {
      addAdj(epA.entryIdx, epA.endKind, epB.entryIdx, epB.endKind);
      addAdj(epB.entryIdx, epB.endKind, epA.entryIdx, epA.endKind);
    });

    const visited = new Set();
    for (const entry of unclosedEntries) {
      const startIdx = entry.origIdx;
      if (visited.has(startIdx) || !adj.has(startIdx)) continue;
      const chain = [];
      let currIdx = startIdx;
      let enterKind = 'start';
      let closedCycle = false;
      let guard = 0;

      while (guard++ < 64) {
        visited.add(currIdx);
        const currEntry = gapInfo.openEntries[currIdx];
        const oriented = enterKind === 'start'
          ? currEntry.worldAnchors.map((a) => ({
              id: createId('vtx'),
              x: a.x,
              y: a.y,
              inHandle: a.inHandle ? { ...a.inHandle } : null,
              outHandle: a.outHandle ? { ...a.outHandle } : null,
              type: a.type,
            }))
          : reverseSubpathAnchors(currEntry.worldAnchors);

        // Merge cleanly with previous anchor if near-coincident
        if (chain.length > 0 && oriented.length > 0) {
          const prev = chain[chain.length - 1];
          const first = oriented[0];
          if (Math.hypot(prev.x - first.x, prev.y - first.y) <= Math.max(0.5, Number(gapInfo.tolerance) || 4)) {
            if (!prev.outHandle && first.outHandle) prev.outHandle = first.outHandle;
            oriented.shift();
          }
        }
        chain.push(...oriented);

        const exitKind = enterKind === 'start' ? 'end' : 'start';
        const link = adj.get(currIdx)?.[exitKind];
        if (!link) break;
        if (link.otherIdx === startIdx) {
          closedCycle = true;
          break;
        }
        if (visited.has(link.otherIdx)) break;
        currIdx = link.otherIdx;
        enterKind = link.otherEndKind;
      }

      if (closedCycle && chain.length >= 3) {
        const refObj = entry.obj;
        const vPath = createPathObject(chain, true, refObj.artboardId, refObj.layerId, refObj.name || 'Região Virtual');
        vPath.id = createId('sbv');
        vPath.parentId = null;
        vPath.fill = cloneDeep(refObj.fill || createDefaultFill('#7C6EF7', 'solid'));
        vPath.stroke = cloneDeep(refObj.stroke || createDefaultStroke('#000000', 0));
        vPath.opacity = refObj.opacity ?? 1;
        vPath.blendMode = refObj.blendMode || 'normal';
        vPath.effects = cloneDeep(refObj.effects || []);
        const norm = normalizePathObjectWorld(vPath);
        virtualDoc.objects[norm.id] = norm;
        const layer = virtualDoc.layers.find((l) => l.id === refObj.layerId) || virtualDoc.layers[0];
        if (layer) layer.objectIds.push(norm.id);
        virtualSelectedIds.push(norm.id);
        virtualObjIds.add(norm.id);
      }
    }
  }

  return { virtualDoc, virtualSelectedIds, virtualObjIds };
}

function removeIdsCleanly(nextDoc, idsToRemove) {
  const removeSet = new Set(idsToRemove || []);
  const collectChildren = (id) => {
    const o = nextDoc.objects[id];
    if (!o || o.kind !== 'group') return;
    (o.childIds || []).forEach((cid) => {
      if (!removeSet.has(cid)) {
        removeSet.add(cid);
        collectChildren(cid);
      }
    });
  };
  Array.from(removeSet).forEach(collectChildren);

  removeSet.forEach((id) => {
    const o = nextDoc.objects[id];
    if (o?.parentId && nextDoc.objects[o.parentId]?.kind === 'group') {
      const grp = nextDoc.objects[o.parentId];
      grp.childIds = (grp.childIds || []).filter((cid) => !removeSet.has(cid));
    }
    delete nextDoc.objects[id];
  });

  (nextDoc.layers || []).forEach((layer) => {
    layer.objectIds = (layer.objectIds || []).filter((oid) => !removeSet.has(oid));
  });

  let changed = true;
  while (changed) {
    changed = false;
    Object.values(nextDoc.objects).forEach((o) => {
      if (o.kind === 'group' && (!o.childIds || o.childIds.length === 0)) {
        const gid = o.id;
        if (o.parentId && nextDoc.objects[o.parentId]?.kind === 'group') {
          nextDoc.objects[o.parentId].childIds = nextDoc.objects[o.parentId].childIds.filter((cid) => cid !== gid);
        }
        (nextDoc.layers || []).forEach((layer) => {
          layer.objectIds = (layer.objectIds || []).filter((oid) => oid !== gid);
        });
        delete nextDoc.objects[gid];
        changed = true;
      }
    });
  }
}

function insertCreatedObjects(nextDoc, createdObjects, parentGroup, targetLayer, insertIdx) {
  const createdIds = [];
  createdObjects.forEach((o) => {
    nextDoc.objects[o.id] = o;
    createdIds.push(o.id);
  });
  if (parentGroup) {
    const pos = insertIdx >= 0 ? Math.min(insertIdx, parentGroup.childIds.length) : parentGroup.childIds.length;
    parentGroup.childIds.splice(pos, 0, ...createdIds);
  } else if (targetLayer) {
    const pos = insertIdx >= 0 ? Math.min(insertIdx, targetLayer.objectIds.length) : targetLayer.objectIds.length;
    targetLayer.objectIds.splice(pos, 0, ...createdIds);
  }
  return createdIds;
}

function isValidCreatedPathObject(obj) {
  if (!obj || obj.kind !== 'path') return false;
  const subs = getResolvedSubpaths(obj);
  if (!Array.isArray(subs) || subs.length === 0) return false;
  return subs.some((sp) => Array.isArray(sp.anchors) && sp.anchors.length >= 2);
}

/**
 * Splits 2+ selected overlapping vector objects into non-overlapping atomic regions
 * ready for live hover/drag Merge (+), Erase (−), or Extract (↗) interaction.
 * Preserves true cubic Bézier curves and optionally detects/bridges open path gaps virtually.
 */
export function computeShapeBuilderRegions(doc, selectedIds, options = {}) {
  const cfg = { ...SHAPE_BUILDER_DEFAULT_CONFIG, ...(options || {}) };
  const safeIds = (selectedIds || []).filter((id) => Boolean(doc?.objects?.[id]));
  if (safeIds.length < 2) {
    const singleGap = safeIds.length === 1 && cfg.gapDetection
      ? detectShapeBuilderGaps(doc, safeIds, cfg.gapTolerance)
      : { gapSegments: [], gapCount: 0 };
    return {
      ok: false,
      regions: [],
      gapSegments: singleGap.gapSegments,
      gapCount: singleGap.gapCount,
      sourceTopIds: safeIds,
      message: 'Selecione 2 ou mais formas vetoriais sobrepostas.',
    };
  }

  const gapInfo = detectShapeBuilderGaps(doc, safeIds, cfg.gapTolerance);
  gapInfo.tolerance = cfg.gapTolerance;

  let analysisDoc = doc;
  let analysisIds = safeIds;
  let virtualObjIds = new Set();

  if (cfg.gapDetection && gapInfo.gapCount > 0) {
    const virt = buildVirtualGapClosedDoc(doc, safeIds, gapInfo);
    analysisDoc = virt.virtualDoc;
    analysisIds = virt.virtualSelectedIds;
    virtualObjIds = virt.virtualObjIds;
  }

  const expanded = expandSelectedToVectorItems(analysisDoc, analysisIds, {
    useLayerOrder: true,
    useStrokeForUnfilled: true,
  });

  if (expanded.items.length < 1) {
    return {
      ok: false,
      regions: [],
      gapSegments: gapInfo.gapSegments,
      gapCount: gapInfo.gapCount,
      sourceTopIds: expanded.sourceTopIds,
      message: 'Os objetos selecionados precisam ser formas ou caminhos vetoriais.',
    };
  }

  const minArea = Math.max(0.25, Number(cfg.minArea ?? 0.5));
  const regions = [];
  const origExpanded = expandSelectedToVectorItems(doc, safeIds, {
    useLayerOrder: true,
    useStrokeForUnfilled: true,
  });
  const sourceTopIds = origExpanded.sourceTopIds.length > 0 ? origExpanded.sourceTopIds : safeIds;
  const anchorObj = origExpanded.items[origExpanded.items.length - 1]?.obj
    || doc.objects[sourceTopIds[sourceTopIds.length - 1]];

  const pushRegionFromObject = (srcDoc, obj, idx, isVirtualGapRegion = false) => {
    if (!obj) return;
    // Reuse extractWorldLoopsFromLeaf to preserve true cubic Bézier curves (p0, p1, p2, p3, isCurved)
    const shape = extractWorldLoopsFromLeaf(srcDoc, obj);
    if (!shape || !shape.loops || shape.loops.length === 0) return;

    const metrics = computeShapeMetrics(shape);
    if (!Number.isFinite(metrics.netArea) || metrics.netArea < minArea) return;

    const svgD = worldLoopsToSvgPath(shape.loops);
    if (!svgD) return;

    const centroid = computePolygonCentroid(metrics.outerPoly);
    const labelPoint = computeInteriorPointForShape(shape, metrics.outerPoly);

    regions.push({
      id: `sbreg_${idx}_${obj.id}`,
      sourcePathObj: cloneDeep(obj),
      shape,
      svgD,
      area: metrics.netArea,
      outerArea: metrics.outerArea,
      hasHoles: metrics.hasHoles,
      holeCount: metrics.holeCount,
      orientation: metrics.orientation,
      fillRule: shape.fillRule || obj.fillRule || (metrics.hasHoles ? 'evenodd' : 'nonzero'),
      bbox: shape.bbox,
      centroid,
      labelPoint,
      fillHex: fillPreviewHex(obj.fill),
      fill: cloneDeep(obj.fill || createDefaultFill('#7C6EF7', 'solid')),
      stroke: cloneDeep(obj.stroke || createDefaultStroke('#000000', 0)),
      opacity: obj.opacity ?? 1,
      blendMode: obj.blendMode || 'normal',
      effects: cloneDeep(obj.effects || []),
      isVirtualGapRegion,
      layerId: obj.layerId,
      artboardId: obj.artboardId,
    });
  };

  if (expanded.items.length >= 2) {
    const divided = executePathfinderOperation(analysisDoc, analysisIds, 'divide', {
      useLayerOrder: true,
      keepOriginals: true,
      groupResult: false,
      useStrokeForUnfilled: true,
      minArea,
    });

    if (divided.ok && divided.nextDoc && divided.selectedIds?.length) {
      const divDoc = divided.nextDoc;
      divided.selectedIds.forEach((rid, idx) => {
        pushRegionFromObject(divDoc, divDoc.objects?.[rid], idx, virtualObjIds.size > 0);
      });
    }
  } else if (expanded.items.length === 1) {
    // Single closed region (e.g., formed by bridging 2 open paths with Gap Detection)
    pushRegionFromObject(analysisDoc, expanded.items[0].obj, 0, virtualObjIds.size > 0);
  }

  if (regions.length === 0) {
    const hint = !cfg.gapDetection && gapInfo.gapCount > 0
      ? ` ${gapInfo.gapCount} lacuna(s) aberta(s) detectada(s) — ative "Detectar lacunas".`
      : '';
    return {
      ok: false,
      regions: [],
      gapSegments: gapInfo.gapSegments,
      gapCount: gapInfo.gapCount,
      sourceTopIds,
      message: `Nenhuma região fechada encontrada.${hint}`,
    };
  }

  return {
    ok: true,
    regions,
    gapSegments: gapInfo.gapSegments,
    gapCount: gapInfo.gapCount,
    sourceTopIds,
    anchorObj,
    layerId: anchorObj?.layerId,
    artboardId: anchorObj?.artboardId,
    message: `${regions.length} região(ões) detectada(s)${gapInfo.gapCount > 0 ? ` · ${gapInfo.gapCount} lacuna(s)` : ''}.`,
  };
}

/**
 * Returns the smallest (innermost/topmost) atomic region containing worldPt.
 */
export function findShapeBuilderRegionAtPoint(regions, worldPt) {
  if (!Array.isArray(regions) || !worldPt) return null;
  let best = null;
  for (let i = 0; i < regions.length; i++) {
    const reg = regions[i];
    const b = reg.bbox;
    if (b && (worldPt.x < b.minX - 1 || worldPt.x > b.maxX + 1 || worldPt.y < b.minY - 1 || worldPt.y > b.maxY + 1)) {
      continue;
    }
    if (isPointInWorldShape(worldPt, reg.shape)) {
      if (!best || reg.area < best.area) {
        best = reg;
      }
    }
  }
  return best;
}

/**
 * Samples points along a drag polyline to collect every atomic region crossed during a drag stroke.
 */
export function collectRegionsAlongStroke(regions, strokePts) {
  if (!Array.isArray(regions) || !Array.isArray(strokePts) || strokePts.length === 0) return [];
  const seen = new Set();
  const hitIds = [];
  const testPt = (pt) => {
    const reg = findShapeBuilderRegionAtPoint(regions, pt);
    if (reg && !seen.has(reg.id)) {
      seen.add(reg.id);
      hitIds.push(reg.id);
    }
  };
  testPt(strokePts[0]);
  for (let i = 1; i < strokePts.length; i++) {
    const a = strokePts[i - 1];
    const b = strokePts[i];
    const d = Math.hypot(b.x - a.x, b.y - a.y);
    const steps = Math.max(1, Math.min(48, Math.ceil(d / 6)));
    for (let s = 1; s <= steps; s++) {
      const t = s / steps;
      testPt({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    }
  }
  return hitIds;
}

/**
 * Builds editable vector path object(s) from one or more picked regions using true cubic Bézier union.
 */
function buildUnifiedObjectsFromPicked(nextDoc, picked, cfg, parentGroup, artboardId, layerId, baseName) {
  const { fillToUse, strokeToUse, opacity, blendMode, effects, styleReg } = resolveStyleObject(picked, cfg);
  const built = [];

  if (picked.length === 1) {
    const single = cloneDeep(picked[0].sourcePathObj);
    single.id = createId('obj');
    single.name = baseName;
    single.fill = cloneDeep(fillToUse);
    single.stroke = cloneDeep(strokeToUse);
    single.opacity = opacity;
    single.blendMode = blendMode;
    single.effects = cloneDeep(effects);
    single.fillRule = picked[0].fillRule || (picked[0].hasHoles ? 'evenodd' : 'nonzero');
    single.parentId = parentGroup ? parentGroup.id : null;
    single.artboardId = artboardId;
    single.layerId = layerId;
    if (isValidCreatedPathObject(single)) built.push(single);
    return built;
  }

  // evaluateMultiBooleanWorldShapes returns Array<Array<Loop>> (loop groups per connected component)
  const minArea = Math.max(0.25, Number(cfg.minArea ?? 0.5));
  const unionGroups = evaluateMultiBooleanWorldShapes(
    picked.map((r) => r.shape),
    'unite',
    minArea
  );

  if (!Array.isArray(unionGroups) || unionGroups.length === 0) {
    return [];
  }

  const refProto = {
    ...cloneDeep(styleReg?.sourcePathObj || picked[0].sourcePathObj),
    fill: cloneDeep(fillToUse),
    stroke: cloneDeep(strokeToUse),
    opacity,
    blendMode,
    effects: cloneDeep(effects),
    artboardId,
    layerId,
    parentId: parentGroup ? parentGroup.id : null,
  };

  unionGroups.forEach((worldLoops, idx) => {
    if (!Array.isArray(worldLoops) || worldLoops.length === 0) return;
    const objId = createId('obj');
    const objName = unionGroups.length > 1 ? `${baseName} ${idx + 1}` : baseName;
    const pathObj = worldLoopsToPathObject(nextDoc, refProto, worldLoops, objId, objName);
    if (!pathObj) return;
    pathObj.id = objId;
    pathObj.name = objName;
    pathObj.fill = cloneDeep(fillToUse);
    pathObj.stroke = cloneDeep(strokeToUse);
    pathObj.opacity = opacity;
    pathObj.blendMode = blendMode;
    pathObj.effects = cloneDeep(effects);
    pathObj.fillRule = worldLoops.length > 1 ? 'evenodd' : (refProto.fillRule || 'nonzero');
    pathObj.parentId = parentGroup ? parentGroup.id : null;
    pathObj.artboardId = artboardId;
    pathObj.layerId = layerId;
    if (isValidCreatedPathObject(pathObj)) {
      built.push(pathObj);
    }
  });

  return built;
}

/**
 * Commits a Merge (+), Erase (−), or Extract (↗) operation on the selected atomic regions.
 * Strictly transactional: never deletes source objects if resulting geometry is empty or invalid.
 */
export function applyShapeBuilderAction(doc, analysis, selectedRegionIds, action = 'merge', config = {}) {
  if (!doc || !analysis?.ok || !Array.isArray(analysis.regions) || analysis.regions.length === 0) {
    return { ok: false, message: 'Nenhuma região pronta para editar.' };
  }

  const pickedSet = new Set(selectedRegionIds || []);
  const picked = (selectedRegionIds || [])
    .map((id) => analysis.regions.find((r) => r.id === id))
    .filter(Boolean);

  if (picked.length === 0) {
    return { ok: false, message: 'Clique ou arraste sobre ao menos uma região.' };
  }

  const remaining = analysis.regions.filter((r) => !pickedSet.has(r.id));
  const cfg = { ...SHAPE_BUILDER_DEFAULT_CONFIG, ...(config || {}) };
  const nextDoc = cloneDeep(doc);
  const anchorObj = analysis.anchorObj || doc.objects?.[analysis.sourceTopIds?.[0]];
  const artboardId = anchorObj?.artboardId || doc.activeArtboardId;
  const layerId = anchorObj?.layerId || doc.activeLayerId || doc.layers?.[0]?.id;
  const parentGroup = anchorObj?.parentId && nextDoc.objects[anchorObj.parentId]?.kind === 'group'
    ? nextDoc.objects[anchorObj.parentId]
    : null;
  const targetLayer = nextDoc.layers.find((l) => l.id === layerId) || nextDoc.layers[0];
  const insertIdx = parentGroup
    ? parentGroup.childIds.indexOf(anchorObj?.id)
    : (targetLayer ? targetLayer.objectIds.indexOf(anchorObj?.id) : -1);

  const buildRemainingObjects = () => {
    const out = [];
    remaining.forEach((reg, idx) => {
      const o = cloneDeep(reg.sourcePathObj);
      o.id = createId('obj');
      o.name = `Forma ${idx + 1}`;
      o.parentId = parentGroup ? parentGroup.id : null;
      o.artboardId = artboardId;
      o.layerId = layerId;
      if (isValidCreatedPathObject(o)) out.push(o);
    });
    return out;
  };

  if (action === 'merge') {
    const mergedObjects = buildUnifiedObjectsFromPicked(
      nextDoc,
      picked,
      cfg,
      parentGroup,
      artboardId,
      layerId,
      'Forma Construída'
    );

    if (mergedObjects.length === 0) {
      return {
        ok: false,
        message: 'Não foi possível unir as regiões selecionadas. Os objetos originais foram preservados.',
      };
    }

    const remainingObjects = buildRemainingObjects();
    const allCreated = [...remainingObjects, ...mergedObjects];
    const mergedIds = mergedObjects.map((o) => o.id);
    const createdIds = insertCreatedObjects(nextDoc, allCreated, parentGroup, targetLayer, insertIdx);

    removeIdsCleanly(nextDoc, analysis.sourceTopIds);

    return {
      ok: true,
      action: 'merge',
      label: `Construtor de Formas: unir ${picked.length} região(ões)`,
      nextDoc,
      selectedIds: createdIds,
      mergedIds,
      message: picked.length > 1
        ? `${picked.length} regiões unidas em ${mergedObjects.length} forma(s).`
        : 'Estilo aplicado à região.',
    };
  }

  if (action === 'extract') {
    const preserveOriginals = cfg.preserveOriginals !== false;
    const extractedObjects = buildUnifiedObjectsFromPicked(
      nextDoc,
      picked,
      cfg,
      preserveOriginals ? null : parentGroup,
      artboardId,
      layerId,
      'Região Extraída'
    );

    if (extractedObjects.length === 0) {
      return {
        ok: false,
        message: 'Não foi possível extrair a(s) região(ões) selecionada(s).',
      };
    }

    const extractedIds = extractedObjects.map((o) => o.id);

    if (preserveOriginals) {
      // Keep original objects untouched; place extracted independent shapes directly above them
      const targetPos = targetLayer ? targetLayer.objectIds.length : -1;
      extractedObjects.forEach((o) => {
        o.parentId = null;
      });
      insertCreatedObjects(nextDoc, extractedObjects, null, targetLayer, targetPos);
      return {
        ok: true,
        action: 'extract',
        label: `Construtor de Formas: extrair ${picked.length} região(ões)`,
        nextDoc,
        selectedIds: extractedIds,
        mergedIds: extractedIds,
        message: `${extractedObjects.length} região(ões) extraída(s) (originais preservados).`,
      };
    }

    // Extract destructively: cut extracted regions out and keep remaining topology
    const remainingObjects = buildRemainingObjects();
    const allCreated = [...remainingObjects, ...extractedObjects];
    insertCreatedObjects(nextDoc, allCreated, parentGroup, targetLayer, insertIdx);
    removeIdsCleanly(nextDoc, analysis.sourceTopIds);

    return {
      ok: true,
      action: 'extract',
      label: `Construtor de Formas: extrair e recortar ${picked.length} região(ões)`,
      nextDoc,
      selectedIds: extractedIds,
      mergedIds: extractedIds,
      message: `${extractedObjects.length} região(ões) extraída(s) do conjunto.`,
    };
  }

  // action === 'erase'
  const remainingObjects = buildRemainingObjects();
  const createdIds = insertCreatedObjects(nextDoc, remainingObjects, parentGroup, targetLayer, insertIdx);
  removeIdsCleanly(nextDoc, analysis.sourceTopIds);

  return {
    ok: true,
    action: 'erase',
    label: `Construtor de Formas: remover ${picked.length} região(ões)`,
    nextDoc,
    selectedIds: createdIds,
    mergedIds: [],
    message: remainingObjects.length > 0
      ? `${picked.length} região(ões) removida(s).`
      : 'Todas as regiões selecionadas foram removidas.',
  };
}
