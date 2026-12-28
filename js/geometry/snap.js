import { clamp, computePathStats, dist, getObjectBBox } from './math.js';
import {
  closestPointOnSegmentWorld,
  evalSegmentTangent,
  findSegmentIntersectionsWorld,
  localToWorld,
  SpatialNodeIndex,
} from './nodeEngine.js';
import { getSubpaths, shapeToAnchors } from './pathParser.js';
import { computeRealtimeProximityField, evaluateProximityPairNN } from './proximityNN.js';

export const DEFAULT_SNAP_CONFIG = {
  enabled: true,
  smartGuides: true,
  neuralProximity: true,
  proximityRangePx: 96,
  distancePx: 12,
  sensitivity: 1.0,
  strength: 'normal', // 'soft' | 'normal' | 'strong'
  zoomBased: true,
  bypassKey: 'Alt', // 'Alt' | 'Control' | 'Shift' | 'None'
  angleStep: 15,
  customAngles: [],
  priorityOrder: [
    'vertex',
    'endpoint',
    'intersection',
    'midpoint',
    'segment',
    'equalDist',
    'dimensions',
    'alignment',
    'guide',
    'grid',
  ],
  toVertices: true,
  toEndpoints: true,
  toMidpoints: true,
  toSegments: true,
  toIntersections: true,
  toGeometricCenters: true,
  toCenter: true,
  toEdges: true,
  toCirclePoints: true,
  toArtboard: true,
  toGuides: true,
  toRulers: true,
  toGrid: true,
  toHorizontalAlign: true,
  toVerticalAlign: true,
  toAngles: true,
  toRelativeAngles: true,
  toHandles: true,
  toTangents: true,
  toPerpendicular: true,
  toVertexAlign: true,
  toSegmentAlign: true,
  toDistances: true,
  toDimensions: true,
  snapGroupMode: 'bounds', // 'bounds' | 'all'
  snapSelectedVertices: false,
  snapLockedObjects: false,
  snapHiddenObjects: false,
  snapOtherPaths: true,
  snapSamePath: true,
  toolOverrides: {},
};

const STRENGTH_MULT = {
  soft: 0.7,
  normal: 1.0,
  strong: 1.48,
};

export function normalizeSnapConfig(rawSnap = {}, toolId = null) {
  const baseOrder = Array.isArray(rawSnap?.priorityOrder) && rawSnap.priorityOrder.length > 0
    ? [...rawSnap.priorityOrder]
    : [...DEFAULT_SNAP_CONFIG.priorityOrder];
  // Ensure new categories exist in priorityOrder for legacy documents
  DEFAULT_SNAP_CONFIG.priorityOrder.forEach((cat) => {
    if (!baseOrder.includes(cat)) baseOrder.push(cat);
  });

  const merged = {
    ...DEFAULT_SNAP_CONFIG,
    ...rawSnap,
    priorityOrder: baseOrder,
    customAngles: Array.isArray(rawSnap?.customAngles) ? rawSnap.customAngles : [],
    toolOverrides: rawSnap?.toolOverrides || {},
  };
  if (toolId && merged.toolOverrides[toolId]) {
    return { ...merged, ...merged.toolOverrides[toolId] };
  }
  return merged;
}

export function isSnapBypassed(eventLike, cfg) {
  if (!eventLike || !cfg) return false;
  const key = cfg.bypassKey || 'Alt';
  if (key === 'None') return false;
  if (key === 'Alt') return Boolean(eventLike.altKey);
  if (key === 'Control') return Boolean(eventLike.ctrlKey || eventLike.metaKey);
  if (key === 'Shift') return Boolean(eventLike.shiftKey);
  return false;
}

export function getEffectiveSnapRadius(cfg, zoom = 1, isTouchLayout = false) {
  const strMult = STRENGTH_MULT[cfg?.strength] || 1.0;
  const touchMult = isTouchLayout ? 1.25 : 1.0;
  const basePx = (cfg?.distancePx ?? 12) * (cfg?.sensitivity ?? 1.0) * strMult * touchMult;
  if (cfg?.zoomBased === false) {
    return Math.max(1.5, basePx);
  }
  return Math.max(1.5, basePx / Math.max(0.05, zoom));
}

export function getEffectiveProximityRadius(cfg, zoom = 1, isTouchLayout = false) {
  const touchMult = isTouchLayout ? 1.15 : 1.0;
  const basePx = clamp(cfg?.proximityRangePx ?? 96, 24, 240) * (cfg?.sensitivity ?? 1.0) * touchMult;
  if (cfg?.zoomBased === false) {
    return Math.max(12, basePx);
  }
  return Math.max(12, basePx / Math.max(0.05, zoom));
}

export function normalizeGridConfig(rawGrid = {}) {
  const spacing = Math.max(6, Number(rawGrid.spacing) || 40);
  return {
    visible: Boolean(rawGrid.visible),
    snap: Boolean(rawGrid.snap),
    type: rawGrid.type || 'square',
    spacing,
    spacingX: Math.max(6, Number(rawGrid.spacingX) || spacing),
    spacingY: Math.max(6, Number(rawGrid.spacingY) || spacing),
    offsetX: Number(rawGrid.offsetX) || 0,
    offsetY: Number(rawGrid.offsetY) || 0,
    originX: Number(rawGrid.originX) || 0,
    originY: Number(rawGrid.originY) || 0,
    angle: Number(rawGrid.angle) || 0,
    subdivisions: Math.max(1, Math.min(16, Number(rawGrid.subdivisions) || 4)),
  };
}

/**
 * Multi-mode Grid Coordinate Snapper supporting:
 * square, rect, isometric, triangular, hexagonal, circular, and custom (rotated/offset).
 */
export function snapPointToGrid(doc, pt, cfg = null) {
  const g = normalizeGridConfig(doc?.grid);
  const sub = g.subdivisions;
  const ox = g.originX + g.offsetX;
  const oy = g.originY + g.offsetY;

  if (g.type === 'square') {
    const sp = g.spacing / sub;
    const gx = ox + Math.round((pt.x - ox) / sp) * sp;
    const gy = oy + Math.round((pt.y - oy) / sp) * sp;
    return { x: gx, y: gy, label: 'Grade' };
  }

  if (g.type === 'rect') {
    const spx = g.spacingX / sub;
    const spy = g.spacingY / sub;
    const gx = ox + Math.round((pt.x - ox) / spx) * spx;
    const gy = oy + Math.round((pt.y - oy) / spy) * spy;
    return { x: gx, y: gy, label: 'Grade Ret.' };
  }

  if (g.type === 'custom') {
    const spx = g.spacingX / sub;
    const spy = g.spacingY / sub;
    const rad = (g.angle * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const dx = pt.x - ox;
    const dy = pt.y - oy;
    const lx = dx * cos + dy * sin;
    const ly = -dx * sin + dy * cos;
    const slx = Math.round(lx / spx) * spx;
    const sly = Math.round(ly / spy) * spy;
    return {
      x: ox + slx * cos - sly * sin,
      y: oy + slx * sin + sly * cos,
      label: 'Grade Pers.',
    };
  }

  if (g.type === 'isometric') {
    // True 30-deg isometric diamond vertex lattice
    const step = g.spacing / Math.max(1, Math.min(4, Math.round(sub / 2) || 1));
    const dxUnit = step * Math.cos(Math.PI / 6); // ~0.866 * step
    const dyUnit = step * 0.5;
    const col = Math.round((pt.x - ox) / dxUnit);
    const colEven = (col & 1) === 0;
    const yBase = oy + (colEven ? 0 : dyUnit);
    const rowStep = dyUnit * 2;
    const row = Math.round((pt.y - yBase) / rowStep);
    const c1 = { x: ox + col * dxUnit, y: yBase + row * rowStep };
    // Check adjacent column too to guarantee closest lattice point
    let best = c1;
    let bestD = dist(pt, c1);
    for (const dc of [-1, 1]) {
      const nc = col + dc;
      const nEven = (nc & 1) === 0;
      const nBase = oy + (nEven ? 0 : dyUnit);
      const nr = Math.round((pt.y - nBase) / rowStep);
      const cand = { x: ox + nc * dxUnit, y: nBase + nr * rowStep };
      const d = dist(pt, cand);
      if (d < bestD) {
        bestD = d;
        best = cand;
      }
    }
    return { x: best.x, y: best.y, label: 'Isométrica' };
  }

  if (g.type === 'triangular') {
    const step = g.spacing / Math.max(1, Math.min(4, Math.round(sub / 2) || 1));
    const h = step * Math.sin(Math.PI / 3);
    const row = Math.round((pt.y - oy) / h);
    let best = null;
    let bestD = Infinity;
    for (let r = row - 1; r <= row + 1; r++) {
      const xShift = (Math.abs(r) % 2) === 1 ? step * 0.5 : 0;
      const col = Math.round((pt.x - ox - xShift) / step);
      const cand = { x: ox + xShift + col * step, y: oy + r * h };
      const d = dist(pt, cand);
      if (d < bestD) {
        bestD = d;
        best = cand;
      }
    }
    return { x: best.x, y: best.y, label: 'Triangular' };
  }

  if (g.type === 'hexagonal') {
    const size = g.spacing * 0.6;
    const px = pt.x - ox;
    const py = pt.y - oy;
    // Pointy-top hex axial coordinates
    const qf = ((Math.sqrt(3) / 3) * px - (1 / 3) * py) / size;
    const rf = ((2 / 3) * py) / size;
    const sf = -qf - rf;
    let rq = Math.round(qf);
    let rr = Math.round(rf);
    let rs = Math.round(sf);
    const dq = Math.abs(rq - qf);
    const dr = Math.abs(rr - rf);
    const ds = Math.abs(rs - sf);
    if (dq > dr && dq > ds) rq = -rr - rs;
    else if (dr > ds) rr = -rq - rs;
    else rs = -rq - rr;

    const hexCenter = {
      x: ox + size * Math.sqrt(3) * (rq + rr / 2),
      y: oy + size * 1.5 * rr,
    };
    let best = hexCenter;
    let bestD = dist(pt, hexCenter);
    // Also snap to all 6 vertices of that hexagon
    for (let i = 0; i < 6; i++) {
      const ang = (Math.PI / 180) * (60 * i - 30);
      const vx = hexCenter.x + size * Math.cos(ang);
      const vy = hexCenter.y + size * Math.sin(ang);
      const d = dist(pt, { x: vx, y: vy });
      if (d < bestD) {
        bestD = d;
        best = { x: vx, y: vy };
      }
    }
    return { x: best.x, y: best.y, label: 'Hexagonal' };
  }

  if (g.type === 'circular') {
    const art = doc?.artboards?.find((a) => a.id === doc.activeArtboardId) || doc?.artboards?.[0];
    const cx = (art ? art.x + art.width / 2 : 0) + g.offsetX;
    const cy = (art ? art.y + art.height / 2 : 0) + g.offsetY;
    const rStep = g.spacing / Math.max(1, Math.min(4, sub));
    const aStep = (Math.PI * 2) / (12 * Math.max(1, Math.min(3, Math.round(sub / 2) || 1)));
    const dx = pt.x - cx;
    const dy = pt.y - cy;
    const r = Math.hypot(dx, dy);
    const ang = Math.atan2(dy, dx);
    const sr = Math.max(0, Math.round(r / rStep) * rStep);
    const sang = Math.round(ang / aStep) * aStep;
    return {
      x: cx + Math.cos(sang) * sr,
      y: cy + Math.sin(sang) * sr,
      label: 'Grade Polar',
    };
  }

  const sp = g.spacing / sub;
  return {
    x: ox + Math.round((pt.x - ox) / sp) * sp,
    y: oy + Math.round((pt.y - oy) / sp) * sp,
    label: cfg?.label || 'Grade',
  };
}

function getWorldObjectGeom(obj) {
  const baseBox = getObjectBBox(obj);
  const tr = obj.transform || {};
  const w = tr.width || 0;
  const h = tr.height || 0;
  const hasAffine = Boolean(
    tr.rotation ||
    tr.skewX ||
    tr.skewY ||
    Math.abs((Number.isFinite(Number(tr.scaleX)) ? Number(tr.scaleX) : 1) - 1) > 1e-4 ||
    Math.abs((Number.isFinite(Number(tr.scaleY)) ? Number(tr.scaleY) : 1) - 1) > 1e-4
  );

  let box = baseBox;
  let corners;
  if (hasAffine) {
    corners = [
      localToWorld(obj, { x: 0, y: 0 }),
      localToWorld(obj, { x: w, y: 0 }),
      localToWorld(obj, { x: w, y: h }),
      localToWorld(obj, { x: 0, y: h }),
    ];
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    corners.forEach((c) => {
      minX = Math.min(minX, c.x);
      minY = Math.min(minY, c.y);
      maxX = Math.max(maxX, c.x);
      maxY = Math.max(maxY, c.y);
    });
    box = {
      x: minX,
      y: minY,
      width: Math.max(1, maxX - minX),
      height: Math.max(1, maxY - minY),
      cx: (minX + maxX) / 2,
      cy: (minY + maxY) / 2,
      right: maxX,
      bottom: maxY,
    };
  } else {
    corners = [
      { x: box.x, y: box.y },
      { x: box.right, y: box.y },
      { x: box.right, y: box.bottom },
      { x: box.x, y: box.bottom },
    ];
  }

  let geoCenter = { x: box.cx, y: box.cy };
  const vertices = [];
  const circleCardinals = [];

  if (obj.kind === 'shape') {
    if (obj.shapeKind === 'circle' || obj.shapeKind === 'ellipse') {
      const c = localToWorld(obj, { x: w / 2, y: h / 2 });
      geoCenter = c;
      circleCardinals.push(
        c,
        localToWorld(obj, { x: w / 2, y: 0 }),
        localToWorld(obj, { x: w, y: h / 2 }),
        localToWorld(obj, { x: w / 2, y: h }),
        localToWorld(obj, { x: 0, y: h / 2 })
      );
    } else if (obj.shapeKind === 'polygon' || obj.shapeKind === 'line') {
      const { anchors } = shapeToAnchors(obj);
      anchors.forEach((a) => vertices.push(localToWorld(obj, a)));
    } else {
      corners.forEach((c) => vertices.push(c));
    }
  } else if (obj.kind === 'path') {
    const subs = getSubpaths(obj);
    if (subs[0]?.anchors?.length >= 3) {
      const st = computePathStats(subs[0].anchors, subs[0].closed);
      geoCenter = localToWorld(obj, st.centroid);
    }
    subs.forEach((sp) => {
      sp.anchors.forEach((a) => vertices.push(localToWorld(obj, a)));
    });
  }

  const edgeMidpoints = [
    { x: (corners[0].x + corners[1].x) / 2, y: (corners[0].y + corners[1].y) / 2 },
    { x: (corners[1].x + corners[2].x) / 2, y: (corners[1].y + corners[2].y) / 2 },
    { x: (corners[2].x + corners[3].x) / 2, y: (corners[2].y + corners[3].y) / 2 },
    { x: (corners[3].x + corners[0].x) / 2, y: (corners[3].y + corners[0].y) / 2 },
  ];

  return {
    id: obj.id,
    obj,
    box,
    baseBox,
    corners,
    edgeMidpoints,
    geoCenter,
    vertices,
    circleCardinals,
    rotation: tr.rotation || 0,
  };
}

/**
 * Unified Spatial Index & Geometric Cache for fast <16ms snapping across large documents.
 */
export class SpatialSnapCache {
  constructor(cellSize = 140) {
    this.cellSize = Math.max(48, cellSize);
    this.docRef = null;
    this.configKey = '';
    this.nodeIndex = new SpatialNodeIndex(64);
    this.entries = [];
    this.entryById = new Map();
    this.objCells = new Map();
    this.xLines = []; // sorted by value: { val, id, kind, minSpan, maxSpan }
    this.yLines = []; // sorted by value: { val, id, kind, minSpan, maxSpan }
  }

  invalidate() {
    this.docRef = null;
    this.configKey = '';
  }

  _key(cx, cy) {
    return `${cx},${cy}`;
  }

  ensureBuilt(doc, cfg) {
    if (!doc) return;
    const key = `${cfg.snapLockedObjects ? 1 : 0}:${cfg.snapHiddenObjects ? 1 : 0}:${cfg.snapGroupMode || 'bounds'}`;
    if (this.docRef === doc && this.configKey === key) return;
    this.build(doc, cfg, key);
  }

  build(doc, cfg, configKey = '') {
    this.docRef = doc;
    this.configKey = configKey;
    this.entries = [];
    this.entryById.clear();
    this.objCells.clear();
    this.xLines = [];
    this.yLines = [];

    this.nodeIndex.indexDocument(doc, {
      includeLocked: cfg.snapLockedObjects,
      includeHidden: cfg.snapHiddenObjects,
    });

    const groupMode = cfg.snapGroupMode || 'bounds';
    Object.values(doc.objects || {}).forEach((obj) => {
      if (!obj) return;
      if (!cfg.snapHiddenObjects && obj.visible === false) return;
      if (!cfg.snapLockedObjects && obj.locked) return;
      if (obj.parentId !== null && groupMode !== 'all') return;

      const geom = getWorldObjectGeom(obj);
      if (obj.kind === 'group' && groupMode === 'bounds') {
        geom.childCenters = [];
        (obj.childIds || []).forEach((cid) => {
          const ch = doc.objects[cid];
          if (ch && (cfg.snapHiddenObjects || ch.visible !== false)) {
            const cb = getObjectBBox(ch);
            geom.childCenters.push({ x: cb.cx, y: cb.cy });
          }
        });
      }

      this.entries.push(geom);
      this.entryById.set(obj.id, geom);

      const cs = this.cellSize;
      const b = geom.box;
      const x0 = Math.floor(b.x / cs);
      const y0 = Math.floor(b.y / cs);
      const x1 = Math.floor(b.right / cs);
      const y1 = Math.floor(b.bottom / cs);
      for (let cx = x0; cx <= x1; cx++) {
        for (let cy = y0; cy <= y1; cy++) {
          const k = this._key(cx, cy);
          let arr = this.objCells.get(k);
          if (!arr) {
            arr = [];
            this.objCells.set(k, arr);
          }
          arr.push(geom);
        }
      }

      if (obj.parentId === null || groupMode === 'all') {
        this.xLines.push({ val: b.x, id: obj.id, kind: 'edge', minSpan: b.y, maxSpan: b.bottom, entry: geom });
        this.xLines.push({ val: b.cx, id: obj.id, kind: 'center', minSpan: b.y, maxSpan: b.bottom, entry: geom });
        this.xLines.push({ val: b.right, id: obj.id, kind: 'edge', minSpan: b.y, maxSpan: b.bottom, entry: geom });

        this.yLines.push({ val: b.y, id: obj.id, kind: 'edge', minSpan: b.x, maxSpan: b.right, entry: geom });
        this.yLines.push({ val: b.cy, id: obj.id, kind: 'center', minSpan: b.x, maxSpan: b.right, entry: geom });
        this.yLines.push({ val: b.bottom, id: obj.id, kind: 'edge', minSpan: b.x, maxSpan: b.right, entry: geom });

        if (geom.geoCenter && (Math.abs(geom.geoCenter.x - b.cx) > 0.5 || Math.abs(geom.geoCenter.y - b.cy) > 0.5)) {
          this.xLines.push({ val: geom.geoCenter.x, id: obj.id, kind: 'geoCenter', minSpan: b.y, maxSpan: b.bottom, entry: geom });
          this.yLines.push({ val: geom.geoCenter.y, id: obj.id, kind: 'geoCenter', minSpan: b.x, maxSpan: b.right, entry: geom });
        }
      }
    });

    this.xLines.sort((a, b) => a.val - b.val);
    this.yLines.sort((a, b) => a.val - b.val);
  }

  queryNearbyObjects(minX, minY, maxX, maxY, pad = 0) {
    const cs = this.cellSize;
    const x0 = Math.floor((minX - pad) / cs);
    const y0 = Math.floor((minY - pad) / cs);
    const x1 = Math.floor((maxX + pad) / cs);
    const y1 = Math.floor((maxY + pad) / cs);
    const seen = new Set();
    const out = [];
    for (let cx = x0; cx <= x1; cx++) {
      for (let cy = y0; cy <= y1; cy++) {
        const arr = this.objCells.get(this._key(cx, cy));
        if (!arr) continue;
        for (const g of arr) {
          if (!seen.has(g.id)) {
            seen.add(g.id);
            out.push(g);
          }
        }
      }
    }
    return out;
  }

  _binaryRange(sortedArr, targetVal, radius) {
    const loVal = targetVal - radius;
    const hiVal = targetVal + radius;
    let lo = 0;
    let hi = sortedArr.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (sortedArr[mid].val < loVal) lo = mid + 1;
      else hi = mid;
    }
    const out = [];
    for (let i = lo; i < sortedArr.length; i++) {
      if (sortedArr[i].val > hiVal) break;
      out.push(sortedArr[i]);
    }
    return out;
  }

  queryXLines(val, radius) {
    return this._binaryRange(this.xLines, val, radius);
  }

  queryYLines(val, radius) {
    return this._binaryRange(this.yLines, val, radius);
  }
}

function getCache(doc, cfg, externalCache = null) {
  const cache = externalCache || new SpatialSnapCache();
  cache.ensureBuilt(doc, cfg);
  return cache;
}

function priorityScore(cat, distVal, radiusWorld, cfg, hysteresisMatch = false) {
  const idx = cfg.priorityOrder.indexOf(cat);
  const rank = idx >= 0 ? idx : 99;
  const hyst = hysteresisMatch ? -radiusWorld * 0.25 : 0;
  return rank * radiusWorld * 0.35 + distVal + hyst;
}

/**
 * Equal Distance / Spacing detection along an axis ('x' or 'y').
 */
function findEqualSpacingCandidates(entries, movingSet, targetBox, axis, radiusWorld, activeArtboardId = null) {
  const candidates = [];
  const isX = axis === 'x';
  const minOrth = isX ? targetBox.y : targetBox.x;
  const maxOrth = isX ? targetBox.bottom : targetBox.right;
  const posStart = isX ? targetBox.x : targetBox.y;
  const size = isX ? targetBox.width : targetBox.height;

  // Filter items on same visual band (overlapping perpendicular projection or near)
  const bandItems = [];
  for (const e of entries) {
    if (movingSet.has(e.id)) continue;
    if (activeArtboardId && e.obj?.artboardId && e.obj.artboardId !== activeArtboardId) continue;
    const oMinOrth = isX ? e.box.y : e.box.x;
    const oMaxOrth = isX ? e.box.bottom : e.box.right;
    const overlap = Math.min(maxOrth, oMaxOrth) - Math.max(minOrth, oMinOrth);
    if (overlap >= -60) {
      bandItems.push({
        id: e.id,
        start: isX ? e.box.x : e.box.y,
        end: isX ? e.box.right : e.box.bottom,
        midOrth: (oMinOrth + oMaxOrth) / 2,
        box: e.box,
      });
    }
  }
  if (bandItems.length < 1) return candidates;
  bandItems.sort((a, b) => a.start - b.start);

  // Collect observed positive gaps between consecutive non-overlapping items
  const observedGaps = [];
  for (let i = 0; i < bandItems.length - 1; i++) {
    const a = bandItems[i];
    const b = bandItems[i + 1];
    const gap = b.start - a.end;
    if (gap > 1 && gap < 1200) {
      observedGaps.push({ gap, left: a, right: b });
    }
  }

  // Case A: Centered equidistantly between two adjacent items (Left --gap-- Moving --gap-- Right)
  for (let i = 0; i < bandItems.length - 1; i++) {
    const a = bandItems[i];
    const b = bandItems[i + 1];
    const spaceBetween = b.start - a.end;
    if (spaceBetween > size + 4) {
      const gap = (spaceBetween - size) / 2;
      const candStart = a.end + gap;
      const d = Math.abs(candStart - posStart);
      if (d <= radiusWorld) {
        const yBar = (Math.max(minOrth, a.midOrth, b.midOrth) + Math.min(maxOrth, a.midOrth, b.midOrth)) / 2;
        candidates.push({
          cat: 'equalDist',
          targetPos: candStart,
          dist: d,
          gap,
          bars: [
            { x1: a.end, x2: candStart, orth: yBar, gap },
            { x1: candStart + size, x2: b.start, orth: yBar, gap },
          ],
        });
      }
    }
  }

  // Case B: Matching an existing adjacent gap to the right of item B or left of item A
  for (const og of observedGaps) {
    const { gap, left: refL, right: refR } = og;
    const refBar = { x1: refL.end, x2: refR.start, orth: (refL.midOrth + refR.midOrth) / 2, gap };
    const bandCenterY = (minOrth + maxOrth) / 2;

    for (const anchorItem of bandItems) {
      // To the right of anchorItem
      const candRight = anchorItem.end + gap;
      const dRight = Math.abs(candRight - posStart);
      if (dRight <= radiusWorld) {
        candidates.push({
          cat: 'equalDist',
          targetPos: candRight,
          dist: dRight,
          gap,
          bars: [
            refBar,
            { x1: anchorItem.end, x2: candRight, orth: (bandCenterY + anchorItem.midOrth) / 2, gap },
          ],
        });
      }
      // To the left of anchorItem
      const candLeft = anchorItem.start - gap - size;
      const dLeft = Math.abs(candLeft - posStart);
      if (dLeft <= radiusWorld) {
        candidates.push({
          cat: 'equalDist',
          targetPos: candLeft,
          dist: dLeft,
          gap,
          bars: [
            refBar,
            { x1: candLeft + size, x2: anchorItem.start, orth: (bandCenterY + anchorItem.midOrth) / 2, gap },
          ],
        });
      }
    }
  }

  return candidates;
}

/**
 * Universal Object / Multi-Selection Move Snap Engine.
 * Supports object edges, bbox & geometric centers, circle cardinals, real polygon/path vertices,
 * multi-object collinear alignment, equal spacing / distance snap, artboards, guides, multi-type grids, rulers.
 */
export function computeObjectMoveSnap(doc, movingIds, targetX, targetY, width, height, options = {}) {
  const {
    zoom = 1,
    toolId = 'select',
    isTouchLayout = false,
    bypassed = false,
    event = null,
    snapCache = null,
    lastSnap = null,
  } = options;

  const cfg = normalizeSnapConfig(doc?.snap, toolId);
  if (!cfg.enabled || bypassed || isSnapBypassed(event, cfg)) {
    return { x: targetX, y: targetY, snapped: false, guides: [], indicators: [], target: null };
  }

  const radiusWorld = options.threshold
    ? Math.min(options.threshold * 1.45, getEffectiveSnapRadius(cfg, zoom, isTouchLayout))
    : getEffectiveSnapRadius(cfg, zoom, isTouchLayout);

  const movingSet = movingIds instanceof Set ? movingIds : new Set(movingIds || []);
  const cache = getCache(doc, cfg, snapCache);

  const cx = targetX + width / 2;
  const cy = targetY + height / 2;
  const right = targetX + width;
  const bottom = targetY + height;
  const targetBox = { x: targetX, y: targetY, width, height, cx, cy, right, bottom };

  const xCands = [];
  const yCands = [];
  const pointSnapCands = [];

  const activeArt = doc?.artboards?.find((a) => a.id === doc.activeArtboardId) || doc?.artboards?.[0];

  // 1. Multi-Type Grid Snap
  if (cfg.toGrid && doc?.grid?.snap) {
    const g = normalizeGridConfig(doc.grid);
    if (g.type === 'square' || g.type === 'rect') {
      const tl = snapPointToGrid(doc, { x: targetX, y: targetY }, cfg);
      const dx = Math.abs(tl.x - targetX);
      const dy = Math.abs(tl.y - targetY);
      if (dx <= radiusWorld) {
        xCands.push({ cat: 'grid', type: 'grid', x: tl.x, linePos: tl.x, dist: dx, minSpan: targetY - 30 / zoom, maxSpan: bottom + 30 / zoom, label: tl.label });
      }
      if (dy <= radiusWorld) {
        yCands.push({ cat: 'grid', type: 'grid', y: tl.y, linePos: tl.y, dist: dy, minSpan: targetX - 30 / zoom, maxSpan: right + 30 / zoom, label: tl.label });
      }
    } else {
      const snappedCorner = snapPointToGrid(doc, { x: targetX, y: targetY }, cfg);
      const dCorner = dist({ x: targetX, y: targetY }, snappedCorner);
      if (dCorner <= radiusWorld) {
        pointSnapCands.push({
          cat: 'grid',
          type: 'grid',
          x: snappedCorner.x,
          y: snappedCorner.y,
          dist: dCorner,
          label: snappedCorner.label,
        });
      }
      const snappedCenter = snapPointToGrid(doc, { x: cx, y: cy }, cfg);
      const dCenter = dist({ x: cx, y: cy }, snappedCenter);
      if (dCenter <= radiusWorld) {
        pointSnapCands.push({
          cat: 'grid',
          type: 'grid',
          x: snappedCenter.x - width / 2,
          y: snappedCenter.y - height / 2,
          anchorX: snappedCenter.x,
          anchorY: snappedCenter.y,
          dist: dCenter,
          label: `${snappedCenter.label} (Centro)`,
        });
      }
    }
  }

  // 2. Guides
  if (cfg.toGuides) {
    for (const g of doc?.guides || []) {
      if (g.orientation === 'vertical') {
        const refs = [
          { offset: 0, label: 'Guia V' },
          { offset: width / 2, label: 'Centro em Guia' },
          { offset: width, label: 'Guia V' },
        ];
        for (const r of refs) {
          const candX = g.position - r.offset;
          const d = Math.abs(candX - targetX);
          if (d <= radiusWorld) {
            xCands.push({ cat: 'guide', type: 'guideX', x: candX, linePos: g.position, dist: d, minSpan: targetY - 120 / zoom, maxSpan: bottom + 120 / zoom, label: r.label });
          }
        }
      } else {
        const refs = [
          { offset: 0, label: 'Guia H' },
          { offset: height / 2, label: 'Centro em Guia' },
          { offset: height, label: 'Guia H' },
        ];
        for (const r of refs) {
          const candY = g.position - r.offset;
          const d = Math.abs(candY - targetY);
          if (d <= radiusWorld) {
            yCands.push({ cat: 'guide', type: 'guideY', y: candY, linePos: g.position, dist: d, minSpan: targetX - 120 / zoom, maxSpan: right + 120 / zoom, label: r.label });
          }
        }
      }
    }
  }

  // 3. Artboard Edges & Centers
  if (cfg.toArtboard) {
    for (const art of doc?.artboards || []) {
      const aCx = art.x + art.width / 2;
      const aCy = art.y + art.height / 2;
      if (cfg.toEdges) {
        [
          { pos: art.x, offset: 0 },
          { pos: art.x + art.width, offset: width },
          { pos: art.x, offset: width },
          { pos: art.x + art.width, offset: 0 },
        ].forEach(({ pos, offset }) => {
          const candX = pos - offset;
          const d = Math.abs(candX - targetX);
          if (d <= radiusWorld) {
            xCands.push({ cat: 'guide', type: 'artboardX', x: candX, linePos: pos, dist: d, minSpan: Math.min(art.y, targetY), maxSpan: Math.max(art.y + art.height, bottom), label: 'Prancheta' });
          }
        });
        [
          { pos: art.y, offset: 0 },
          { pos: art.y + art.height, offset: height },
          { pos: art.y, offset: height },
          { pos: art.y + art.height, offset: 0 },
        ].forEach(({ pos, offset }) => {
          const candY = pos - offset;
          const d = Math.abs(candY - targetY);
          if (d <= radiusWorld) {
            yCands.push({ cat: 'guide', type: 'artboardY', y: candY, linePos: pos, dist: d, minSpan: Math.min(art.x, targetX), maxSpan: Math.max(art.x + art.width, right), label: 'Prancheta' });
          }
        });
      }
      if (cfg.toCenter) {
        const dx = Math.abs(aCx - cx);
        if (dx <= radiusWorld) {
          xCands.push({ cat: 'guide', type: 'artboardCenterX', x: aCx - width / 2, linePos: aCx, dist: dx, minSpan: Math.min(art.y, targetY), maxSpan: Math.max(art.y + art.height, bottom), label: 'Centro Prancheta' });
        }
        const dy = Math.abs(aCy - cy);
        if (dy <= radiusWorld) {
          yCands.push({ cat: 'guide', type: 'artboardCenterY', y: aCy - height / 2, linePos: aCy, dist: dy, minSpan: Math.min(art.x, targetX), maxSpan: Math.max(art.x + art.width, right), label: 'Centro Prancheta' });
        }
      }
    }
  }

  // 4. Objects O(log N) Edge, Center & Geometric Center Alignment + Multi-Object Collinearity
  if (cfg.toEdges || cfg.toCenter || cfg.toGeometricCenters || cfg.toHorizontalAlign || cfg.toVerticalAlign) {
    const xRefs = [];
    if (cfg.toEdges) {
      xRefs.push({ val: targetX, offset: 0, kind: 'edge' });
      xRefs.push({ val: right, offset: width, kind: 'edge' });
    }
    if (cfg.toCenter || cfg.toHorizontalAlign) {
      xRefs.push({ val: cx, offset: width / 2, kind: 'center' });
    }

    for (const ref of xRefs) {
      const hits = cache.queryXLines(ref.val, radiusWorld);
      for (const h of hits) {
        if (movingSet.has(h.id)) continue;
        if (h.kind === 'edge' && !cfg.toEdges) continue;
        if (h.kind === 'center' && !cfg.toCenter) continue;
        if (h.kind === 'geoCenter' && !cfg.toGeometricCenters) continue;
        const candX = h.val - ref.offset;
        const d = Math.abs(h.val - ref.val);
        xCands.push({
          cat: 'alignment',
          type: `objX_${h.kind}`,
          x: candX,
          linePos: h.val,
          dist: d,
          minSpan: Math.min(targetY, h.minSpan),
          maxSpan: Math.max(bottom, h.maxSpan),
          label: h.kind === 'center' ? 'Centro' : h.kind === 'geoCenter' ? 'C. Geométrico' : 'Alinhar',
        });
      }
    }

    const yRefs = [];
    if (cfg.toEdges) {
      yRefs.push({ val: targetY, offset: 0, kind: 'edge' });
      yRefs.push({ val: bottom, offset: height, kind: 'edge' });
    }
    if (cfg.toCenter || cfg.toVerticalAlign) {
      yRefs.push({ val: cy, offset: height / 2, kind: 'center' });
    }

    for (const ref of yRefs) {
      const hits = cache.queryYLines(ref.val, radiusWorld);
      for (const h of hits) {
        if (movingSet.has(h.id)) continue;
        if (h.kind === 'edge' && !cfg.toEdges) continue;
        if (h.kind === 'center' && !cfg.toCenter) continue;
        if (h.kind === 'geoCenter' && !cfg.toGeometricCenters) continue;
        const candY = h.val - ref.offset;
        const d = Math.abs(h.val - ref.val);
        yCands.push({
          cat: 'alignment',
          type: `objY_${h.kind}`,
          y: candY,
          linePos: h.val,
          dist: d,
          minSpan: Math.min(targetX, h.minSpan),
          maxSpan: Math.max(right, h.maxSpan),
          label: h.kind === 'center' ? 'Centro' : h.kind === 'geoCenter' ? 'C. Geométrico' : 'Alinhar',
        });
      }
    }
  }

  // 5. Real Vertex / Circle Cardinal / Midpoint / Group Child Point Snapping (for single moving object)
  if ((cfg.toVertices || cfg.toCirclePoints || cfg.toMidpoints) && movingSet.size >= 1) {
    const firstId = Array.from(movingSet)[0];
    const movingObj = doc?.objects?.[firstId];
    const nearEntries = cache.queryNearbyObjects(targetX, targetY, right, bottom, radiusWorld * 1.4);

    if (movingObj && movingSet.size === 1) {
      // Check key points on the moved object (corners, center, circle cardinals, polygon vertices) vs target vertices/cardinals/midpoints
      const movedPts = [
        { x: targetX, y: targetY },
        { x: right, y: targetY },
        { x: right, y: bottom },
        { x: targetX, y: bottom },
        { x: cx, y: cy },
      ];
      if (movingObj.kind === 'shape' && (movingObj.shapeKind === 'circle' || movingObj.shapeKind === 'ellipse')) {
        movedPts.push(
          { x: cx, y: targetY },
          { x: right, y: cy },
          { x: cx, y: bottom },
          { x: targetX, y: cy }
        );
      }
      const dxBase = targetX - movingObj.transform.x;
      const dyBase = targetY - movingObj.transform.y;
      const movingGeom = cache.entryById.get(firstId);
      if (movingGeom?.vertices?.length > 0 && movingGeom.vertices.length <= 24) {
        movingGeom.vertices.forEach((v) => movedPts.push({ x: v.x + dxBase, y: v.y + dyBase }));
      }

      for (const ne of nearEntries) {
        if (movingSet.has(ne.id)) continue;
        const targetPts = [];
        if (cfg.toVertices) {
          ne.vertices.slice(0, 32).forEach((v) => targetPts.push({ ...v, cat: 'vertex', type: 'vertex', label: 'Vértice' }));
          ne.corners.forEach((c) => targetPts.push({ ...c, cat: 'vertex', type: 'vertex', label: 'Canto' }));
        }
        if (cfg.toCirclePoints) {
          ne.circleCardinals.forEach((p, idx) =>
            targetPts.push({ ...p, cat: 'vertex', type: idx === 0 ? 'center' : 'cardinal', label: idx === 0 ? 'Centro Círculo' : 'Quadrante' })
          );
        }
        if (cfg.toMidpoints) {
          ne.edgeMidpoints.forEach((m) => targetPts.push({ ...m, cat: 'midpoint', type: 'midpoint', label: 'Ponto Médio' }));
        }
        if (ne.childCenters) {
          ne.childCenters.forEach((cc) => targetPts.push({ ...cc, cat: 'alignment', type: 'center', label: 'Sub-centro' }));
        }

        for (const mp of movedPts) {
          for (const tp of targetPts) {
            const d = dist(mp, tp);
            if (d <= radiusWorld) {
              pointSnapCands.push({
                cat: tp.cat,
                type: tp.type,
                x: targetX + (tp.x - mp.x),
                y: targetY + (tp.y - mp.y),
                anchorX: tp.x,
                anchorY: tp.y,
                dist: d,
                label: tp.label,
              });
            }
          }
        }
      }
    }
  }

  // 6. Equal Distance / Spacing Snap
  if (cfg.toDistances) {
    const eqX = findEqualSpacingCandidates(cache.entries, movingSet, targetBox, 'x', radiusWorld, activeArt?.id);
    eqX.forEach((eq) => {
      xCands.push({
        cat: 'equalDist',
        type: 'equalDistX',
        x: eq.targetPos,
        linePos: eq.targetPos,
        dist: eq.dist,
        bars: eq.bars,
        gap: eq.gap,
        label: `${Math.round(eq.gap)} px`,
      });
    });
    const eqY = findEqualSpacingCandidates(cache.entries, movingSet, targetBox, 'y', radiusWorld, activeArt?.id);
    eqY.forEach((eq) => {
      yCands.push({
        cat: 'equalDist',
        type: 'equalDistY',
        y: eq.targetPos,
        linePos: eq.targetPos,
        dist: eq.dist,
        bars: eq.bars,
        gap: eq.gap,
        label: `${Math.round(eq.gap)} px`,
      });
    });
  }

  // Score Point Snaps vs Axis Snaps (modulated by Proximity NN magnetic pull when enabled)
  const useNN = cfg.neuralProximity !== false;
  const proxRadiusWorld = getEffectiveProximityRadius(cfg, zoom, isTouchLayout);
  let bestPt = null;
  if (pointSnapCands.length > 0) {
    if (useNN) {
      for (const c of pointSnapCands) {
        const nn = evaluateProximityPairNN({
          distance: c.dist,
          proximityRadius: Math.max(radiusWorld, 1),
          dx: (c.anchorX ?? c.x) - targetX,
          dy: (c.anchorY ?? c.y) - targetY,
          sourceKind: 'vertex',
          targetKind: c.type || 'vertex',
          zoom,
          priorityHint: c.cat === 'vertex' ? 0.9 : 0.78,
        });
        c._nnPull = nn.magneticPull;
      }
    }
    pointSnapCands.sort((a, b) => {
      const ha = lastSnap?.type === a.type && Math.abs((lastSnap.x ?? 0) - a.x) < 2 / zoom && Math.abs((lastSnap.y ?? 0) - a.y) < 2 / zoom;
      const hb = lastSnap?.type === b.type && Math.abs((lastSnap.x ?? 0) - b.x) < 2 / zoom && Math.abs((lastSnap.y ?? 0) - b.y) < 2 / zoom;
      const dA = useNN ? a.dist / clamp(a._nnPull || 1, 0.75, 1.32) : a.dist;
      const dB = useNN ? b.dist / clamp(b._nnPull || 1, 0.75, 1.32) : b.dist;
      return priorityScore(a.cat, dA, radiusWorld, cfg, ha) - priorityScore(b.cat, dB, radiusWorld, cfg, hb);
    });
    bestPt = pointSnapCands[0];
  }

  let bestX = null;
  if (xCands.length > 0) {
    xCands.sort((a, b) => {
      const ha = lastSnap?.xType === a.type && Math.abs((lastSnap.x ?? 0) - a.x) < 2 / zoom;
      const hb = lastSnap?.xType === b.type && Math.abs((lastSnap.x ?? 0) - b.x) < 2 / zoom;
      return priorityScore(a.cat, a.dist, radiusWorld, cfg, ha) - priorityScore(b.cat, b.dist, radiusWorld, cfg, hb);
    });
    bestX = xCands[0];
  }

  let bestY = null;
  if (yCands.length > 0) {
    yCands.sort((a, b) => {
      const ha = lastSnap?.yType === a.type && Math.abs((lastSnap.y ?? 0) - a.y) < 2 / zoom;
      const hb = lastSnap?.yType === b.type && Math.abs((lastSnap.y ?? 0) - b.y) < 2 / zoom;
      return priorityScore(a.cat, a.dist, radiusWorld, cfg, ha) - priorityScore(b.cat, b.dist, radiusWorld, cfg, hb);
    });
    bestY = yCands[0];
  }

  // Decide whether dominant 2D point snap wins over independent X/Y axis snaps
  let outX = targetX;
  let outY = targetY;
  let usedPoint = false;

  if (bestPt) {
    const ptScore = priorityScore(bestPt.cat, bestPt.dist, radiusWorld, cfg, false);
    const axisScore = Math.min(
      bestX ? priorityScore(bestX.cat, bestX.dist, radiusWorld, cfg, false) : Infinity,
      bestY ? priorityScore(bestY.cat, bestY.dist, radiusWorld, cfg, false) : Infinity
    );
    if (ptScore <= axisScore + radiusWorld * 0.15) {
      outX = bestPt.x;
      outY = bestPt.y;
      usedPoint = true;
    }
  }

  if (!usedPoint) {
    if (bestX) outX = bestX.x;
    if (bestY) outY = bestY.y;
  }

  // Ruler ticks (when rulers are visible) + whole-pixel precision fallback
  if (cfg.toRulers) {
    if (doc?.showRulers) {
      const rStep = zoom < 0.35 ? 200 : zoom < 0.8 ? 100 : 50;
      const rRadius = Math.min(radiusWorld * 0.65, rStep * 0.25);
      if (outX === targetX) {
        const rx = Math.round(targetX / rStep) * rStep;
        if (Math.abs(rx - targetX) <= rRadius) {
          outX = rx;
          if (cfg.smartGuides !== false) {
            bestX = bestX || { type: 'rulerX', linePos: rx, minSpan: targetY - 60 / zoom, maxSpan: bottom + 60 / zoom };
          }
        }
      }
      if (outY === targetY) {
        const ry = Math.round(targetY / rStep) * rStep;
        if (Math.abs(ry - targetY) <= rRadius) {
          outY = ry;
          if (cfg.smartGuides !== false) {
            bestY = bestY || { type: 'rulerY', linePos: ry, minSpan: targetX - 60 / zoom, maxSpan: right + 60 / zoom };
          }
        }
      }
    }
    if (outX === targetX && Math.abs(Math.round(targetX) - targetX) < 0.55 / Math.max(0.2, zoom)) outX = Math.round(targetX);
    if (outY === targetY && Math.abs(Math.round(targetY) - targetY) < 0.55 / Math.max(0.2, zoom)) outY = Math.round(targetY);
  }

  const guides = [];
  const indicators = [];

  if (cfg.smartGuides !== false) {
    if (usedPoint && bestPt) {
      indicators.push({
        kind: 'point',
        type: bestPt.type,
        x: bestPt.anchorX ?? outX,
        y: bestPt.anchorY ?? outY,
        label: bestPt.label,
      });
    }

    if (!usedPoint && bestX) {
      if (bestX.type === 'equalDistX' && bestX.bars) {
        bestX.bars.forEach((bar) => {
          indicators.push({
            kind: 'distance',
            orientation: 'horizontal',
            x1: bar.x1,
            y1: bar.orth,
            x2: bar.x2,
            y2: bar.orth,
            label: `${Math.round(bar.gap)} px`,
          });
        });
      } else {
        // Check multi-object collinearity on X
        const colMatches = cache.queryXLines(bestX.linePos, 0.75).filter((h) => !movingSet.has(h.id));
        const isMulti = colMatches.length >= 2;
        const startY = Math.min(outY, bestX.minSpan, ...colMatches.map((m) => m.minSpan)) - 12 / zoom;
        const endY = Math.max(outY + height, bestX.maxSpan, ...colMatches.map((m) => m.maxSpan)) + 12 / zoom;
        if (isMulti) {
          indicators.push({
            kind: 'line',
            style: 'collinear3',
            x1: bestX.linePos,
            y1: startY,
            x2: bestX.linePos,
            y2: endY,
          });
        } else {
          guides.push({
            orientation: 'vertical',
            position: bestX.linePos,
            start: startY,
            end: endY,
          });
        }
      }
    }

    if (!usedPoint && bestY) {
      if (bestY.type === 'equalDistY' && bestY.bars) {
        bestY.bars.forEach((bar) => {
          indicators.push({
            kind: 'distance',
            orientation: 'vertical',
            x1: bar.orth,
            y1: bar.x1,
            x2: bar.orth,
            y2: bar.x2,
            label: `${Math.round(bar.gap)} px`,
          });
        });
      } else {
        const colMatches = cache.queryYLines(bestY.linePos, 0.75).filter((h) => !movingSet.has(h.id));
        const isMulti = colMatches.length >= 2;
        const startX = Math.min(outX, bestY.minSpan, ...colMatches.map((m) => m.minSpan)) - 12 / zoom;
        const endX = Math.max(outX + width, bestY.maxSpan, ...colMatches.map((m) => m.maxSpan)) + 12 / zoom;
        if (isMulti) {
          indicators.push({
            kind: 'line',
            style: 'collinear3',
            x1: startX,
            y1: bestY.linePos,
            x2: endX,
            y2: bestY.linePos,
          });
        } else {
          guides.push({
            orientation: 'horizontal',
            position: bestY.linePos,
            start: startX,
            end: endX,
          });
        }
      }
    }
  }

  let proximity = null;
  if (useNN && cfg.smartGuides !== false && movingSet.size >= 1) {
    const firstId = Array.from(movingSet)[0];
    const movingObj = doc?.objects?.[firstId];
    const movingGeom = movingSet.size === 1 ? cache.entryById.get(firstId) : null;
    const finalBox = {
      x: outX,
      y: outY,
      width,
      height,
      cx: outX + width / 2,
      cy: outY + height / 2,
      right: outX + width,
      bottom: outY + height,
    };
    const dxBase = movingObj ? outX - (movingObj.transform?.x || 0) : 0;
    const dyBase = movingObj ? outY - (movingObj.transform?.y || 0) : 0;
    proximity = computeRealtimeProximityField(
      doc,
      {
        kind: 'object',
        movingSet,
        box: finalBox,
        movingGeom,
        dxBase,
        dyBase,
      },
      {
        zoom,
        cfg,
        cache,
        proximityRangeWorld: proxRadiusWorld,
        maxLinks: 3,
      }
    );
    const snapAnchorX = usedPoint && bestPt ? (bestPt.anchorX ?? outX) : null;
    const snapAnchorY = usedPoint && bestPt ? (bestPt.anchorY ?? outY) : null;
    for (const link of proximity.links) {
      if (snapAnchorX !== null && Math.hypot(link.x2 - snapAnchorX, link.y2 - snapAnchorY) < 1.5 / Math.max(0.1, zoom) && link.dist < 1.5 / Math.max(0.1, zoom)) {
        continue;
      }
      indicators.push(link);
    }
  }

  return {
    x: outX,
    y: outY,
    snapped: outX !== targetX || outY !== targetY,
    guides,
    indicators,
    proximity,
    target: {
      x: outX,
      y: outY,
      type: usedPoint ? bestPt?.type : null,
      xType: bestX?.type || null,
      yType: bestY?.type || null,
    },
  };
}

/**
 * Backwards-compatible wrapper for computeObjectMoveSnap.
 */
export function computeSnapForBox(doc, movingIds, targetX, targetY, width, height, threshold = 7, zoom = 1, options = {}) {
  return computeObjectMoveSnap(doc, movingIds, targetX, targetY, width, height, {
    ...options,
    threshold,
    zoom,
  });
}

/**
 * Universal Resize Snap Engine.
 * Snaps active resize handles/edges to other objects, artboards, guides, multi-type grids,
 * AND detects Equal Width / Equal Height matching existing objects (toDimensions).
 */
export function computeResizeSnap(doc, movingIds, handle, proposedBox, options = {}) {
  const {
    zoom = 1,
    toolId = 'resize',
    isTouchLayout = false,
    bypassed = false,
    event = null,
    snapCache = null,
    preserveAspect = false,
    origBox = null,
  } = options;

  let { x, y, width, height } = proposedBox;
  const cfg = normalizeSnapConfig(doc?.snap, toolId);
  if (!cfg.enabled || bypassed || isSnapBypassed(event, cfg)) {
    return { x, y, width, height, snapped: false, guides: [], indicators: [] };
  }

  const radiusWorld = getEffectiveSnapRadius(cfg, zoom, isTouchLayout);
  const movingSet = movingIds instanceof Set ? movingIds : new Set(movingIds || []);
  const cache = getCache(doc, cfg, snapCache);

  const hasW = handle.includes('w');
  const hasE = handle.includes('e');
  const hasN = handle.includes('n');
  const hasS = handle.includes('s');

  const xCands = [];
  const yCands = [];

  const activeEdgeX = hasW ? x : hasE ? x + width : null;
  const activeEdgeY = hasN ? y : hasS ? y + height : null;

  // Grid snap for active corner/edge
  if (cfg.toGrid && doc?.grid?.snap) {
    const g = normalizeGridConfig(doc.grid);
    if (activeEdgeX !== null || activeEdgeY !== null) {
      const refPt = {
        x: activeEdgeX !== null ? activeEdgeX : x + width,
        y: activeEdgeY !== null ? activeEdgeY : y + height,
      };
      const gp = snapPointToGrid(doc, refPt, cfg);
      if (activeEdgeX !== null && Math.abs(gp.x - activeEdgeX) <= radiusWorld) {
        xCands.push({ cat: 'grid', type: 'grid', edgePos: gp.x, dist: Math.abs(gp.x - activeEdgeX), minSpan: y - 20 / zoom, maxSpan: y + height + 20 / zoom });
      }
      if (activeEdgeY !== null && Math.abs(gp.y - activeEdgeY) <= radiusWorld) {
        yCands.push({ cat: 'grid', type: 'grid', edgePos: gp.y, dist: Math.abs(gp.y - activeEdgeY), minSpan: x - 20 / zoom, maxSpan: x + width + 20 / zoom });
      }
    }
  }

  // Guides
  if (cfg.toGuides) {
    for (const g of doc?.guides || []) {
      if (g.orientation === 'vertical' && activeEdgeX !== null) {
        const d = Math.abs(g.position - activeEdgeX);
        if (d <= radiusWorld) {
          xCands.push({ cat: 'guide', type: 'guideX', edgePos: g.position, dist: d, minSpan: y - 80 / zoom, maxSpan: y + height + 80 / zoom });
        }
      }
      if (g.orientation === 'horizontal' && activeEdgeY !== null) {
        const d = Math.abs(g.position - activeEdgeY);
        if (d <= radiusWorld) {
          yCands.push({ cat: 'guide', type: 'guideY', edgePos: g.position, dist: d, minSpan: x - 80 / zoom, maxSpan: x + width + 80 / zoom });
        }
      }
    }
  }

  // Artboards
  if (cfg.toArtboard) {
    for (const art of doc?.artboards || []) {
      if (activeEdgeX !== null) {
        [art.x, art.x + art.width / 2, art.x + art.width].forEach((ax) => {
          const d = Math.abs(ax - activeEdgeX);
          if (d <= radiusWorld) {
            xCands.push({ cat: 'guide', type: 'artboardX', edgePos: ax, dist: d, minSpan: Math.min(art.y, y), maxSpan: Math.max(art.y + art.height, y + height) });
          }
        });
      }
      if (activeEdgeY !== null) {
        [art.y, art.y + art.height / 2, art.y + art.height].forEach((ay) => {
          const d = Math.abs(ay - activeEdgeY);
          if (d <= radiusWorld) {
            yCands.push({ cat: 'guide', type: 'artboardY', edgePos: ay, dist: d, minSpan: Math.min(art.x, x), maxSpan: Math.max(art.x + art.width, x + width) });
          }
        });
      }
    }
  }

  // Object edges / centers / vertices
  if ((cfg.toEdges || cfg.toCenter) && activeEdgeX !== null) {
    for (const h of cache.queryXLines(activeEdgeX, radiusWorld)) {
      if (movingSet.has(h.id)) continue;
      if (h.kind === 'edge' && !cfg.toEdges) continue;
      if (h.kind === 'center' && !cfg.toCenter) continue;
      xCands.push({
        cat: 'alignment',
        type: 'objEdgeX',
        edgePos: h.val,
        dist: Math.abs(h.val - activeEdgeX),
        minSpan: Math.min(y, h.minSpan),
        maxSpan: Math.max(y + height, h.maxSpan),
      });
    }
  }

  if ((cfg.toEdges || cfg.toCenter) && activeEdgeY !== null) {
    for (const h of cache.queryYLines(activeEdgeY, radiusWorld)) {
      if (movingSet.has(h.id)) continue;
      if (h.kind === 'edge' && !cfg.toEdges) continue;
      if (h.kind === 'center' && !cfg.toCenter) continue;
      yCands.push({
        cat: 'alignment',
        type: 'objEdgeY',
        edgePos: h.val,
        dist: Math.abs(h.val - activeEdgeY),
        minSpan: Math.min(x, h.minSpan),
        maxSpan: Math.max(x + width, h.maxSpan),
      });
    }
  }

  // Equal Width / Equal Height (toDimensions)
  const activeArtId = doc?.activeArtboardId;
  if (cfg.toDimensions) {
    for (const e of cache.entries) {
      if (movingSet.has(e.id)) continue;
      if (activeArtId && e.obj?.artboardId && e.obj.artboardId !== activeArtId) continue;
      if (activeEdgeX !== null) {
        const dw = Math.abs(e.box.width - width);
        if (dw <= radiusWorld && e.box.width >= 4) {
          const edgePos = hasW ? x + width - e.box.width : x + e.box.width;
          xCands.push({
            cat: 'dimensions',
            type: 'equalWidth',
            edgePos,
            dist: dw,
            matchBox: e.box,
            dimVal: e.box.width,
          });
        }
      }
      if (activeEdgeY !== null) {
        const dh = Math.abs(e.box.height - height);
        if (dh <= radiusWorld && e.box.height >= 4) {
          const edgePos = hasN ? y + height - e.box.height : y + e.box.height;
          yCands.push({
            cat: 'dimensions',
            type: 'equalHeight',
            edgePos,
            dist: dh,
            matchBox: e.box,
            dimVal: e.box.height,
          });
        }
      }
    }
  }

  let bestX = null;
  if (xCands.length > 0) {
    xCands.sort((a, b) => priorityScore(a.cat, a.dist, radiusWorld, cfg, false) - priorityScore(b.cat, b.dist, radiusWorld, cfg, false));
    bestX = xCands[0];
  }

  let bestY = null;
  if (yCands.length > 0) {
    yCands.sort((a, b) => priorityScore(a.cat, a.dist, radiusWorld, cfg, false) - priorityScore(b.cat, b.dist, radiusWorld, cfg, false));
    bestY = yCands[0];
  }

  let outX = x;
  let outY = y;
  let outW = width;
  let outH = height;

  if (bestX) {
    if (hasW) {
      const rightPinned = x + width;
      outW = Math.max(4, rightPinned - bestX.edgePos);
      outX = rightPinned - outW;
    } else if (hasE) {
      outW = Math.max(4, bestX.edgePos - x);
    }
  }

  if (bestY) {
    if (hasN) {
      const bottomPinned = y + height;
      outH = Math.max(4, bottomPinned - bestY.edgePos);
      outY = bottomPinned - outH;
    } else if (hasS) {
      outH = Math.max(4, bestY.edgePos - y);
    }
  }

  if (preserveAspect && origBox && handle.length === 2) {
    const aspect = origBox.width / Math.max(1, origBox.height);
    if (bestY && !bestX) {
      outW = Math.max(4, outH * aspect);
      if (hasW) outX = x + width - outW;
    } else {
      outH = Math.max(4, outW / aspect);
      if (hasN) outY = y + height - outH;
    }
  }

  const guides = [];
  const indicators = [];
  if (cfg.smartGuides !== false) {
    if (bestX) {
      if (bestX.type === 'equalWidth' && bestX.matchBox) {
        const mb = bestX.matchBox;
        indicators.push(
          { kind: 'dimension', orientation: 'horizontal', x1: mb.x, x2: mb.right, y: mb.bottom + 14 / zoom, label: `L ${Math.round(bestX.dimVal)} px` },
          { kind: 'dimension', orientation: 'horizontal', x1: outX, x2: outX + outW, y: outY + outH + 14 / zoom, label: `L ${Math.round(outW)} px` }
        );
      } else {
        guides.push({ orientation: 'vertical', position: bestX.edgePos, start: bestX.minSpan, end: bestX.maxSpan });
      }
    }
    if (bestY) {
      if (bestY.type === 'equalHeight' && bestY.matchBox) {
        const mb = bestY.matchBox;
        indicators.push(
          { kind: 'dimension', orientation: 'vertical', y1: mb.y, y2: mb.bottom, x: mb.right + 14 / zoom, label: `A ${Math.round(bestY.dimVal)} px` },
          { kind: 'dimension', orientation: 'vertical', y1: outY, y2: outY + outH, x: outX + outW + 14 / zoom, label: `A ${Math.round(outH)} px` }
        );
      } else {
        guides.push({ orientation: 'horizontal', position: bestY.edgePos, start: bestY.minSpan, end: bestY.maxSpan });
      }
    }
  }

  if (cfg.neuralProximity !== false && cfg.smartGuides !== false) {
    const proxRadiusWorld = getEffectiveProximityRadius(cfg, zoom, isTouchLayout);
    const finalBox = {
      x: outX,
      y: outY,
      width: outW,
      height: outH,
      cx: outX + outW / 2,
      cy: outY + outH / 2,
      right: outX + outW,
      bottom: outY + outH,
    };
    const prox = computeRealtimeProximityField(
      doc,
      {
        kind: 'object',
        movingSet,
        box: finalBox,
      },
      {
        zoom,
        cfg,
        cache,
        proximityRangeWorld: proxRadiusWorld,
        maxLinks: 2,
      }
    );
    prox.links.forEach((link) => indicators.push(link));
  }

  return {
    x: outX,
    y: outY,
    width: outW,
    height: outH,
    snapped: outX !== x || outY !== y || outW !== width || outH !== height,
    guides,
    indicators,
  };
}

function normalizeAngleDeg(deg) {
  let a = deg % 360;
  if (a > 180) a -= 360;
  if (a <= -180) a += 360;
  return a;
}

function angleDiffDeg(a, b) {
  return Math.abs(normalizeAngleDeg(a - b));
}

/**
 * Universal Rotation Snap Engine.
 * Snaps to 0/45/90/180/270, configurable angleStep, customAngles, AND relative object angles.
 */
export function computeRotateSnap(doc, targetIds, rawAngleDeg, options = {}) {
  const {
    center = { x: 0, y: 0 },
    handleRadius = 60,
    zoom = 1,
    toolId = 'rotate',
    bypassed = false,
    event = null,
    forceStep = false,
    snapCache = null,
  } = options;

  const cfg = normalizeSnapConfig(doc?.snap, toolId);
  if ((!cfg.enabled && !forceStep) || bypassed || isSnapBypassed(event, cfg)) {
    return { angle: Math.round(rawAngleDeg * 10) / 10, snapped: false, indicators: [] };
  }

  const radiusWorld = getEffectiveSnapRadius(cfg, zoom, false);
  const strMult = STRENGTH_MULT[cfg.strength] || 1.0;
  const degThreshold = forceStep
    ? 999
    : clamp((radiusWorld / Math.max(28, handleRadius)) * (180 / Math.PI) * 0.9 * strMult, 2.5, 9.5);

  const candidates = [];

  if (cfg.toAngles || forceStep) {
    const step = forceStep ? 15 : Math.max(1, Number(cfg.angleStep) || 15);
    const nearestStep = Math.round(rawAngleDeg / step) * step;
    const diff = Math.abs(nearestStep - rawAngleDeg);
    if (diff <= degThreshold) {
      const norm = ((Math.round(nearestStep) % 360) + 360) % 360;
      const isCardinal = norm % 45 === 0;
      candidates.push({
        angle: nearestStep,
        diff: isCardinal ? diff * 0.75 : diff,
        label: `${norm}°`,
        isRelative: false,
      });
    }
  }

  if (!forceStep && cfg.customAngles?.length > 0) {
    for (const ca of cfg.customAngles) {
      const diff = angleDiffDeg(rawAngleDeg, Number(ca) || 0);
      if (diff <= degThreshold) {
        candidates.push({
          angle: rawAngleDeg + normalizeAngleDeg((Number(ca) || 0) - rawAngleDeg),
          diff,
          label: `${ca}°`,
          isRelative: false,
        });
      }
    }
  }

  if (!forceStep && cfg.toRelativeAngles) {
    const targetSet = targetIds instanceof Set ? targetIds : new Set(targetIds || []);
    const cache = getCache(doc, cfg, snapCache);
    for (const e of cache.entries) {
      if (targetSet.has(e.id)) continue;
      const refRot = e.rotation || 0;
      if (Math.abs(refRot) < 0.1) continue;
      const diff = angleDiffDeg(rawAngleDeg, refRot);
      if (diff <= degThreshold) {
        const delta = normalizeAngleDeg(refRot - rawAngleDeg);
        candidates.push({
          angle: rawAngleDeg + delta,
          diff: diff * 0.85,
          label: `${Math.round(refRot * 10) / 10}° (= Ref)`,
          isRelative: true,
        });
      }
    }
  }

  if (candidates.length === 0) {
    return { angle: Math.round(rawAngleDeg * 10) / 10, snapped: false, indicators: [] };
  }

  candidates.sort((a, b) => a.diff - b.diff);
  const best = candidates[0];
  const outAngle = Math.round(best.angle * 10) / 10;
  const indicators = [];

  if (cfg.smartGuides !== false) {
    const rayLen = Math.max(50 / zoom, handleRadius + 16 / zoom);
    const rad = ((outAngle - 90) * Math.PI) / 180;
    indicators.push({
      kind: 'angle',
      cx: center.x,
      cy: center.y,
      x2: center.x + Math.cos(rad) * rayLen,
      y2: center.y + Math.sin(rad) * rayLen,
      angleDeg: outAngle,
      label: best.label,
    });
  }

  return { angle: outAngle, snapped: true, indicators };
}

/**
 * Artboard Move & Resize Snap (aligns against other artboards, equal inter-artboard gaps, guides, and grid).
 */
export function computeArtboardSnap(doc, artId, mode, rect, options = {}) {
  const { zoom = 1, bypassed = false, event = null, handle = 'se' } = options;
  const cfg = normalizeSnapConfig(doc?.snap, 'artboard');
  if (!cfg.enabled || bypassed || isSnapBypassed(event, cfg)) {
    return { ...rect, snapped: false, guides: [], indicators: [] };
  }

  const radiusWorld = getEffectiveSnapRadius(cfg, zoom, false);
  const others = (doc?.artboards || []).filter((a) => a.id !== artId);
  const guides = [];
  const indicators = [];

  if (mode === 'move') {
    let bestX = rect.x;
    let bestDx = radiusWorld;
    let bestXBar = null;
    let bestY = rect.y;
    let bestDy = radiusWorld;
    let bestYBar = null;

    if (cfg.toGrid && doc?.grid?.snap) {
      const gp = snapPointToGrid(doc, { x: rect.x, y: rect.y }, cfg);
      if (Math.abs(gp.x - rect.x) < bestDx) {
        bestDx = Math.abs(gp.x - rect.x);
        bestX = gp.x;
      }
      if (Math.abs(gp.y - rect.y) < bestDy) {
        bestDy = Math.abs(gp.y - rect.y);
        bestY = gp.y;
      }
    }

    for (const o of others) {
      [
        { pos: o.x, off: 0 },
        { pos: o.x + o.width, off: rect.width },
        { pos: o.x + o.width / 2, off: rect.width / 2 },
      ].forEach(({ pos, off }) => {
        const cx = pos - off;
        const d = Math.abs(cx - rect.x);
        if (d < bestDx) {
          bestDx = d;
          bestX = cx;
          bestXBar = { orientation: 'vertical', position: pos, start: Math.min(rect.y, o.y), end: Math.max(rect.y + rect.height, o.y + o.height) };
        }
      });
      [
        { pos: o.y, off: 0 },
        { pos: o.y + o.height, off: rect.height },
        { pos: o.y + o.height / 2, off: rect.height / 2 },
      ].forEach(({ pos, off }) => {
        const cy = pos - off;
        const d = Math.abs(cy - rect.y);
        if (d < bestDy) {
          bestDy = d;
          bestY = cy;
          bestYBar = { orientation: 'horizontal', position: pos, start: Math.min(rect.x, o.x), end: Math.max(rect.x + rect.width, o.x + o.width) };
        }
      });
    }

    // Standard inter-artboard gaps (e.g. 40, 60, 80, 100 or existing gaps)
    if (cfg.toDistances && others.length >= 2) {
      const sortedX = [...others].sort((a, b) => a.x - b.x);
      for (let i = 0; i < sortedX.length - 1; i++) {
        const gap = sortedX[i + 1].x - (sortedX[i].x + sortedX[i].width);
        if (gap > 8) {
          const rightArt = sortedX[sortedX.length - 1];
          const candX = rightArt.x + rightArt.width + gap;
          const d = Math.abs(candX - rect.x);
          if (d < bestDx) {
            bestDx = d;
            bestX = candX;
            bestXBar = null;
            indicators.push({
              kind: 'distance',
              orientation: 'horizontal',
              x1: rightArt.x + rightArt.width,
              x2: candX,
              y1: rect.y + rect.height / 2,
              y2: rect.y + rect.height / 2,
              label: `${Math.round(gap)} px`,
            });
          }
        }
      }
    }

    if (bestXBar) guides.push(bestXBar);
    if (bestYBar) guides.push(bestYBar);
    return {
      x: Math.round(bestX),
      y: Math.round(bestY),
      width: rect.width,
      height: rect.height,
      snapped: bestX !== rect.x || bestY !== rect.y,
      guides,
      indicators,
    };
  }

  // Resize artboard (pick closest matching artboard edge/grid)
  let outX = rect.x;
  let outY = rect.y;
  let outW = rect.width;
  let outH = rect.height;
  const hasW = handle.includes('w');
  const hasE = handle.includes('e');
  const hasN = handle.includes('n');
  const hasS = handle.includes('s');

  let bestDx = radiusWorld;
  let bestXGuide = null;
  let bestDy = radiusWorld;
  let bestYGuide = null;

  for (const o of others) {
    if (hasE) {
      const d = Math.abs(rect.x + rect.width - (o.x + o.width));
      if (d <= bestDx) {
        bestDx = d;
        outW = Math.max(64, o.x + o.width - rect.x);
        bestXGuide = { orientation: 'vertical', position: o.x + o.width, start: Math.min(rect.y, o.y), end: Math.max(rect.y + outH, o.y + o.height) };
      }
    } else if (hasW) {
      const d = Math.abs(rect.x - o.x);
      if (d <= bestDx) {
        bestDx = d;
        const rPinned = rect.x + rect.width;
        outX = o.x;
        outW = Math.max(64, rPinned - outX);
        bestXGuide = { orientation: 'vertical', position: o.x, start: Math.min(rect.y, o.y), end: Math.max(rect.y + outH, o.y + o.height) };
      }
    }
    if (hasS) {
      const d = Math.abs(rect.y + rect.height - (o.y + o.height));
      if (d <= bestDy) {
        bestDy = d;
        outH = Math.max(64, o.y + o.height - rect.y);
        bestYGuide = { orientation: 'horizontal', position: o.y + o.height, start: Math.min(rect.x, o.x), end: Math.max(rect.x + outW, o.x + o.width) };
      }
    } else if (hasN) {
      const d = Math.abs(rect.y - o.y);
      if (d <= bestDy) {
        bestDy = d;
        const bPinned = rect.y + rect.height;
        outY = o.y;
        outH = Math.max(64, bPinned - outY);
        bestYGuide = { orientation: 'horizontal', position: o.y, start: Math.min(rect.x, o.x), end: Math.max(rect.x + outW, o.x + o.width) };
      }
    }
  }

  if (bestXGuide) guides.push(bestXGuide);
  if (bestYGuide) guides.push(bestYGuide);

  return {
    x: Math.round(outX),
    y: Math.round(outY),
    width: Math.round(outW),
    height: Math.round(outH),
    snapped: outX !== rect.x || outY !== rect.y || outW !== rect.width || outH !== rect.height,
    guides,
    indicators,
  };
}

/**
 * Advanced Magnetic Snap for vertex, handle, segment, shape-draw, pencil, knife, guide, and pen operations.
 * Distance is evaluated in screen pixels when zoomBased !== false.
 * Uses priority ordering and hysteresis to prevent rapid candidate jitter.
 */
export function computeMagneticPointSnap(doc, cursorWorld, options = {}) {
  const {
    zoom = 1,
    toolId = 'direct',
    activeObjId = null,
    movingVertexIds = new Set(),
    referenceAnchorWorld = null,
    referenceTangent = null,
    movingSegments = null,
    sourceType = 'vertex',
    spatialIndex = null,
    snapCache = null,
    lastSnap = null,
    isTouchLayout = false,
    bypassed = false,
    event = null,
    excludeObjectIds = null,
  } = options;

  const cfg = normalizeSnapConfig(doc?.snap, toolId);
  if (!cfg.enabled || bypassed || isSnapBypassed(event, cfg)) {
    return { x: cursorWorld.x, y: cursorWorld.y, snapped: false, kind: null, indicators: [], target: null };
  }

  const radiusWorld = getEffectiveSnapRadius(cfg, zoom, isTouchLayout);
  const proxRadiusWorld = getEffectiveProximityRadius(cfg, zoom, isTouchLayout);
  const useNN = cfg.neuralProximity !== false;
  const priorityRank = (cat) => {
    const idx = cfg.priorityOrder.indexOf(cat);
    return idx >= 0 ? idx : 99;
  };

  let cache = snapCache;
  let idxObj = spatialIndex;
  if (cache) {
    cache.ensureBuilt(doc, cfg);
    idxObj = cache.nodeIndex;
  } else if (!idxObj) {
    idxObj = new SpatialNodeIndex(Math.max(48, radiusWorld * 4));
    idxObj.indexDocument(doc, {
      includeLocked: cfg.snapLockedObjects,
      includeHidden: cfg.snapHiddenObjects,
    });
  }

  const excludeSet = excludeObjectIds instanceof Set ? excludeObjectIds : new Set(excludeObjectIds || []);
  const candidates = [];
  const indicators = [];

  const allowVtx = (v) => {
    if (excludeSet.has(v.objId)) return false;
    if (v.objId === activeObjId && !cfg.snapSamePath) return false;
    if (v.objId !== activeObjId && !cfg.snapOtherPaths) return false;
    if (!cfg.snapSelectedVertices && movingVertexIds.has(v.vtxId)) return false;
    return true;
  };

  // 1 & 2. Vertices, Endpoints & Bezier Handles
  if (cfg.toVertices || cfg.toEndpoints || cfg.toHandles) {
    const nearVerts = idxObj.queryVertices(cursorWorld.x, cursorWorld.y, radiusWorld * 1.15);
    for (const v of nearVerts) {
      if (!allowVtx(v)) continue;
      if (v.isEndpoint && cfg.toEndpoints) {
        candidates.push({
          cat: 'endpoint',
          type: 'endpoint',
          x: v.x,
          y: v.y,
          dist: v.dist,
          label: 'Extremidade',
          objId: v.objId,
          vtxId: v.vtxId,
        });
      } else if (cfg.toVertices) {
        candidates.push({
          cat: 'vertex',
          type: 'vertex',
          x: v.x,
          y: v.y,
          dist: v.dist,
          label: 'Vértice',
          objId: v.objId,
          vtxId: v.vtxId,
        });
      }
      if (cfg.toHandles) {
        if (v.inHandleWorld) {
          const d = dist(cursorWorld, v.inHandleWorld);
          if (d <= radiusWorld) {
            candidates.push({ cat: 'vertex', type: 'handle', x: v.inHandleWorld.x, y: v.inHandleWorld.y, dist: d, label: 'Alça Bézier' });
          }
        }
        if (v.outHandleWorld) {
          const d = dist(cursorWorld, v.outHandleWorld);
          if (d <= radiusWorld) {
            candidates.push({ cat: 'vertex', type: 'handle', x: v.outHandleWorld.x, y: v.outHandleWorld.y, dist: d, label: 'Alça Bézier' });
          }
        }
      }
    }
  }

  // 3, 4 & 5. Segments, Midpoints & Intersections
  const nearSegs =
    cfg.toSegments || cfg.toMidpoints || cfg.toIntersections || cfg.toPerpendicular || cfg.toTangents
      ? idxObj.querySegments(cursorWorld.x, cursorWorld.y, radiusWorld * 1.4)
      : [];

  if (cfg.toMidpoints) {
    for (const s of nearSegs) {
      if (excludeSet.has(s.objId)) continue;
      if (s.objId === activeObjId && !cfg.snapSamePath) continue;
      if (s.objId !== activeObjId && !cfg.snapOtherPaths) continue;
      const d = dist(cursorWorld, s.midpoint);
      if (d <= radiusWorld) {
        candidates.push({ cat: 'midpoint', type: 'midpoint', x: s.midpoint.x, y: s.midpoint.y, dist: d, label: 'Ponto Médio', seg: s });
      }
    }
  }

  if (cfg.toIntersections && nearSegs.length >= 2) {
    for (let i = 0; i < Math.min(nearSegs.length, 10); i++) {
      for (let j = i + 1; j < Math.min(nearSegs.length, 10); j++) {
        const a = nearSegs[i];
        const b = nearSegs[j];
        if (a.objId === b.objId && a.subIdx === b.subIdx && Math.abs(a.segIdx - b.segIdx) <= 1) continue;
        const hits = findSegmentIntersectionsWorld(a, b);
        for (const h of hits) {
          const d = dist(cursorWorld, h.pt);
          if (d <= radiusWorld * 1.1) {
            candidates.push({ cat: 'intersection', type: 'intersection', x: h.pt.x, y: h.pt.y, dist: d, label: 'Interseção' });
          }
        }
      }
    }
  }

  if (cfg.toSegments) {
    for (const s of nearSegs) {
      if (excludeSet.has(s.objId)) continue;
      if (s.objId === activeObjId && !cfg.snapSamePath) continue;
      if (s.objId !== activeObjId && !cfg.snapOtherPaths) continue;
      if (s.dist <= radiusWorld) {
        candidates.push({ cat: 'segment', type: 'segment', x: s.pt.x, y: s.pt.y, dist: s.dist, label: 'Segmento', seg: s });
      }
    }
  }

  // Perpendicular projection from referenceAnchorWorld onto nearby segments
  if (cfg.toPerpendicular && referenceAnchorWorld) {
    for (const s of nearSegs) {
      if (excludeSet.has(s.objId)) continue;
      const proj = closestPointOnSegmentWorld(s, referenceAnchorWorld);
      const d = dist(cursorWorld, proj.pt);
      if (d <= radiusWorld * 1.1 && proj.t > 0.01 && proj.t < 0.99) {
        const tan = evalSegmentTangent(s, proj.t);
        candidates.push({
          cat: 'segment',
          type: 'perpendicular',
          x: proj.pt.x,
          y: proj.pt.y,
          dist: d,
          label: 'Perpendicular',
          extra: { ref: referenceAnchorWorld, tan },
        });
      }
    }
  }

  // 6, 7, 8 & Circle Cardinals
  if (cfg.toCenter || cfg.toGeometricCenters || cfg.toEdges || cfg.toCirclePoints || cfg.toMidpoints) {
    const objs = cache
      ? cache.queryNearbyObjects(cursorWorld.x, cursorWorld.y, cursorWorld.x, cursorWorld.y, radiusWorld * 2).map((e) => e.obj)
      : Object.values(doc?.objects || {});
    for (const o of objs) {
      if (!o || excludeSet.has(o.id)) continue;
      if (o.id === activeObjId && !cfg.snapSamePath) continue;
      if (!cfg.snapHiddenObjects && o.visible === false) continue;
      if (!cfg.snapLockedObjects && o.locked) continue;
      const b = getObjectBBox(o);
      if (cfg.toCenter) {
        const d = dist(cursorWorld, { x: b.cx, y: b.cy });
        if (d <= radiusWorld) {
          candidates.push({ cat: 'alignment', type: 'center', x: b.cx, y: b.cy, dist: d, label: 'Centro Objeto' });
        }
      }
      if (cfg.toCirclePoints && o.kind === 'shape' && (o.shapeKind === 'circle' || o.shapeKind === 'ellipse')) {
        const w = o.transform.width;
        const h = o.transform.height;
        [
          { x: w / 2, y: 0 },
          { x: w, y: h / 2 },
          { x: w / 2, y: h },
          { x: 0, y: h / 2 },
        ].forEach((lp) => {
          const wp = localToWorld(o, lp);
          const d = dist(cursorWorld, wp);
          if (d <= radiusWorld) {
            candidates.push({ cat: 'vertex', type: 'cardinal', x: wp.x, y: wp.y, dist: d, label: 'Quadrante' });
          }
        });
      }
      if (cfg.toGeometricCenters && (o.kind === 'path' || o.kind === 'shape')) {
        const subs = o.kind === 'path' ? getSubpaths(o) : [{ ...shapeToAnchors(o) }];
        if (subs[0]?.anchors?.length >= 3) {
          const st = computePathStats(subs[0].anchors, subs[0].closed);
          const gw = localToWorld(o, st.centroid);
          const d = dist(cursorWorld, gw);
          if (d <= radiusWorld) {
            candidates.push({ cat: 'alignment', type: 'center', x: gw.x, y: gw.y, dist: d, label: 'Centro Geométrico' });
          }
        }
      }
      if (cfg.toEdges) {
        if (Math.abs(cursorWorld.x - b.x) <= radiusWorld && cursorWorld.y >= b.y - radiusWorld && cursorWorld.y <= b.bottom + radiusWorld) {
          candidates.push({ cat: 'alignment', type: 'edgeX', x: b.x, y: cursorWorld.y, dist: Math.abs(cursorWorld.x - b.x), label: 'Borda' });
        }
        if (Math.abs(cursorWorld.x - b.right) <= radiusWorld && cursorWorld.y >= b.y - radiusWorld && cursorWorld.y <= b.bottom + radiusWorld) {
          candidates.push({ cat: 'alignment', type: 'edgeX', x: b.right, y: cursorWorld.y, dist: Math.abs(cursorWorld.x - b.right), label: 'Borda' });
        }
        if (Math.abs(cursorWorld.y - b.y) <= radiusWorld && cursorWorld.x >= b.x - radiusWorld && cursorWorld.x <= b.right + radiusWorld) {
          candidates.push({ cat: 'alignment', type: 'edgeY', x: cursorWorld.x, y: b.y, dist: Math.abs(cursorWorld.y - b.y), label: 'Borda' });
        }
        if (Math.abs(cursorWorld.y - b.bottom) <= radiusWorld && cursorWorld.x >= b.x - radiusWorld && cursorWorld.x <= b.right + radiusWorld) {
          candidates.push({ cat: 'alignment', type: 'edgeY', x: cursorWorld.x, y: b.bottom, dist: Math.abs(cursorWorld.y - b.bottom), label: 'Borda' });
        }
      }
    }
  }

  // 9. Artboard Limits & Center
  if (cfg.toArtboard) {
    for (const art of doc?.artboards || []) {
      const aCx = art.x + art.width / 2;
      const aCy = art.y + art.height / 2;
      const dC = dist(cursorWorld, { x: aCx, y: aCy });
      if (dC <= radiusWorld) {
        candidates.push({ cat: 'guide', type: 'center', x: aCx, y: aCy, dist: dC, label: 'Centro Prancheta' });
      }
      const xs = [art.x, aCx, art.x + art.width];
      const ys = [art.y, aCy, art.y + art.height];
      xs.forEach((ax) => {
        const d = Math.abs(cursorWorld.x - ax);
        if (d <= radiusWorld) {
          candidates.push({ cat: 'guide', type: 'artboardX', x: ax, y: cursorWorld.y, dist: d, label: 'Prancheta', axis: 'x', lineStart: art.y, lineEnd: art.y + art.height });
        }
      });
      ys.forEach((ay) => {
        const d = Math.abs(cursorWorld.y - ay);
        if (d <= radiusWorld) {
          candidates.push({ cat: 'guide', type: 'artboardY', x: cursorWorld.x, y: ay, dist: d, label: 'Prancheta', axis: 'y', lineStart: art.x, lineEnd: art.x + art.width });
        }
      });
    }
  }

  // 10. Guides
  if (cfg.toGuides) {
    for (const g of doc?.guides || []) {
      if (g.orientation === 'vertical') {
        const d = Math.abs(cursorWorld.x - g.position);
        if (d <= radiusWorld) candidates.push({ cat: 'guide', type: 'guideX', x: g.position, y: cursorWorld.y, dist: d, label: 'Guia V', axis: 'x' });
      } else {
        const d = Math.abs(cursorWorld.y - g.position);
        if (d <= radiusWorld) candidates.push({ cat: 'guide', type: 'guideY', x: cursorWorld.x, y: g.position, dist: d, label: 'Guia H', axis: 'y' });
      }
    }
  }

  // 13, 14, 19. Horizontal / Vertical Vertex Alignment & Multi-vertex Collinear Temp Guide
  let bestAlignX = null;
  let bestAlignY = null;
  const alignedXVerts = [];
  const alignedYVerts = [];

  if (cfg.toHorizontalAlign || cfg.toVerticalAlign || cfg.toVertexAlign) {
    for (const v of idxObj.vertices) {
      if (!allowVtx(v)) continue;
      const dx = Math.abs(v.x - cursorWorld.x);
      const dy = Math.abs(v.y - cursorWorld.y);
      if ((cfg.toVerticalAlign || cfg.toVertexAlign) && dx <= radiusWorld) {
        alignedXVerts.push(v);
        if (!bestAlignX || dx < bestAlignX.dist) bestAlignX = { x: v.x, dist: dx, ref: v };
      }
      if ((cfg.toHorizontalAlign || cfg.toVertexAlign) && dy <= radiusWorld) {
        alignedYVerts.push(v);
        if (!bestAlignY || dy < bestAlignY.dist) bestAlignY = { y: v.y, dist: dy, ref: v };
      }
    }
  }

  if (bestAlignX) {
    candidates.push({
      cat: 'alignment',
      type: 'alignX',
      x: bestAlignX.x,
      y: cursorWorld.y,
      dist: bestAlignX.dist,
      axis: 'x',
      label: alignedXVerts.length >= 2 ? 'Guia Colinear V' : 'Alinh. V',
      refVerts: alignedXVerts,
    });
  }
  if (bestAlignY) {
    candidates.push({
      cat: 'alignment',
      type: 'alignY',
      x: cursorWorld.x,
      y: bestAlignY.y,
      dist: bestAlignY.dist,
      axis: 'y',
      label: alignedYVerts.length >= 2 ? 'Guia Colinear H' : 'Alinh. H',
      refVerts: alignedYVerts,
    });
  }

  // 15 & 17. Angular & Tangent Snap relative to reference anchor
  if ((cfg.toAngles || cfg.toTangents) && referenceAnchorWorld) {
    const dx = cursorWorld.x - referenceAnchorWorld.x;
    const dy = cursorWorld.y - referenceAnchorWorld.y;
    const r = Math.hypot(dx, dy);
    if (r > 4 / zoom) {
      if (cfg.toTangents && referenceTangent) {
        const dot = dx * referenceTangent.x + dy * referenceTangent.y;
        const projPt = {
          x: referenceAnchorWorld.x + referenceTangent.x * dot,
          y: referenceAnchorWorld.y + referenceTangent.y * dot,
        };
        const d = dist(cursorWorld, projPt);
        if (d <= radiusWorld) {
          candidates.push({ cat: 'alignment', type: 'tangent', x: projPt.x, y: projPt.y, dist: d, label: 'Tangente', ref: referenceAnchorWorld });
        }
      }
      if (cfg.toAngles) {
        const stepRad = ((cfg.angleStep || 15) * Math.PI) / 180;
        const ang = Math.atan2(dy, dx);
        const snappedAng = Math.round(ang / stepRad) * stepRad;
        const projPt = {
          x: referenceAnchorWorld.x + Math.cos(snappedAng) * r,
          y: referenceAnchorWorld.y + Math.sin(snappedAng) * r,
        };
        const d = dist(cursorWorld, projPt);
        if (d <= radiusWorld * 0.85) {
          candidates.push({
            cat: 'alignment',
            type: 'angle',
            x: projPt.x,
            y: projPt.y,
            dist: d,
            label: `${Math.round((snappedAng * 180) / Math.PI)}°`,
            ref: referenceAnchorWorld,
          });
        }
      }
    }
  }

  // 20. Segment Parallelism indicator
  if (cfg.toSegmentAlign && referenceAnchorWorld) {
    const dx = cursorWorld.x - referenceAnchorWorld.x;
    const dy = cursorWorld.y - referenceAnchorWorld.y;
    const r = Math.hypot(dx, dy);
    if (r > 8 / zoom) {
      const ang = Math.atan2(dy, dx);
      for (const s of idxObj.segments.slice(0, 60)) {
        if (s.isCurved) continue;
        const sa = Math.atan2(s.p3.y - s.p0.y, s.p3.x - s.p0.x);
        const diff = Math.abs(Math.sin(ang - sa));
        if (diff < 0.045) {
          const dir = { x: Math.cos(sa), y: Math.sin(sa) };
          const sign = dx * dir.x + dy * dir.y >= 0 ? 1 : -1;
          const projPt = { x: referenceAnchorWorld.x + dir.x * r * sign, y: referenceAnchorWorld.y + dir.y * r * sign };
          const d = dist(cursorWorld, projPt);
          if (d <= radiusWorld) {
            candidates.push({ cat: 'alignment', type: 'parallel', x: projPt.x, y: projPt.y, dist: d, label: 'Paralelo', ref: referenceAnchorWorld, seg: s });
            break;
          }
        }
      }
    }
  }

  // 12 & 11. Multi-type Grid & Rulers
  if (cfg.toGrid && doc?.grid?.snap) {
    const gp = snapPointToGrid(doc, cursorWorld, cfg);
    const d = dist(cursorWorld, gp);
    if (d <= radiusWorld) {
      candidates.push({ cat: 'grid', type: 'grid', x: gp.x, y: gp.y, dist: d, label: gp.label });
    }
  }

  if (candidates.length === 0) {
    let outX = cursorWorld.x;
    let outY = cursorWorld.y;
    let rulerSnapped = false;
    if (cfg.toRulers) {
      if (doc?.showRulers) {
        const rStep = zoom < 0.35 ? 200 : zoom < 0.8 ? 100 : 50;
        const rRadius = Math.min(radiusWorld * 0.65, rStep * 0.25);
        const rx = Math.round(cursorWorld.x / rStep) * rStep;
        const ry = Math.round(cursorWorld.y / rStep) * rStep;
        const sx = Math.abs(rx - cursorWorld.x) <= rRadius ? rx : cursorWorld.x;
        const sy = Math.abs(ry - cursorWorld.y) <= rRadius ? ry : cursorWorld.y;
        if (sx !== cursorWorld.x || sy !== cursorWorld.y) {
          outX = sx;
          outY = sy;
          rulerSnapped = true;
        }
      }
      if (!rulerSnapped) {
        const rx = Math.round(cursorWorld.x);
        const ry = Math.round(cursorWorld.y);
        if (Math.hypot(rx - cursorWorld.x, ry - cursorWorld.y) < 0.45 / Math.max(0.2, zoom)) {
          outX = rx;
          outY = ry;
          rulerSnapped = true;
        }
      }
    }

    let proximity = null;
    if (useNN && cfg.smartGuides !== false) {
      proximity = computeRealtimeProximityField(
        doc,
        {
          kind: movingSegments?.length ? 'segment' : 'point',
          pt: { x: outX, y: outY },
          activeObjId,
          movingVertexIds,
          excludeObjectIds: excludeSet,
          referenceTangent,
          sourceType,
          movingSegments,
        },
        {
          zoom,
          cfg,
          cache,
          spatialIndex: idxObj,
          proximityRangeWorld: proxRadiusWorld,
          maxLinks: 3,
        }
      );
      proximity.links.forEach((link) => indicators.push(link));
    }

    return {
      x: outX,
      y: outY,
      snapped: rulerSnapped,
      kind: rulerSnapped ? 'ruler' : null,
      indicators,
      proximity,
      target: rulerSnapped ? { type: 'ruler', x: outX, y: outY } : null,
    };
  }

  // Score candidates using priority order + NN-calibrated distance + hysteresis stability bonus
  if (useNN) {
    for (const c of candidates) {
      const nn = evaluateProximityPairNN({
        distance: c.dist,
        proximityRadius: Math.max(radiusWorld, 1),
        dx: c.x - cursorWorld.x,
        dy: c.y - cursorWorld.y,
        sourceKind: movingSegments?.length ? 'segment' : sourceType,
        targetKind: c.type || 'vertex',
        curvature: c.seg?.isCurved ? 1 : 0,
        zoom,
        priorityHint: c.cat === 'vertex' || c.cat === 'endpoint' || c.cat === 'intersection' ? 0.92 : 0.78,
      });
      c._nnPull = nn.magneticPull;
    }
  }
  candidates.sort((a, b) => {
    const pa = priorityRank(a.cat);
    const pb = priorityRank(b.cat);
    const hystA = lastSnap && lastSnap.type === a.type && Math.hypot(lastSnap.x - a.x, lastSnap.y - a.y) < 2 / zoom ? -radiusWorld * 0.25 : 0;
    const hystB = lastSnap && lastSnap.type === b.type && Math.hypot(lastSnap.x - b.x, lastSnap.y - b.y) < 2 / zoom ? -radiusWorld * 0.25 : 0;
    const distA = useNN ? a.dist / clamp(a._nnPull || 1, 0.75, 1.32) : a.dist;
    const distB = useNN ? b.dist / clamp(b._nnPull || 1, 0.75, 1.32) : b.dist;
    const scoreA = pa * radiusWorld * 0.45 + distA + hystA;
    const scoreB = pb * radiusWorld * 0.45 + distB + hystB;
    return scoreA - scoreB;
  });

  const best = candidates[0];
  let outX = best.x;
  let outY = best.y;

  if (cfg.smartGuides !== false) {
    // Combine orthogonal axis alignments if best was single-axis align
    if (best.axis === 'x' && bestAlignY) {
      outY = bestAlignY.y;
      indicators.push({
        kind: 'line',
        style: alignedYVerts.length >= 2 ? 'collinear3' : 'horizontal',
        x1: Math.min(outX, ...alignedYVerts.map((v) => v.x)) - 40 / zoom,
        y1: outY,
        x2: Math.max(outX, ...alignedYVerts.map((v) => v.x)) + 40 / zoom,
        y2: outY,
      });
    }
    if (best.axis === 'y' && bestAlignX) {
      outX = bestAlignX.x;
      indicators.push({
        kind: 'line',
        style: alignedXVerts.length >= 2 ? 'collinear3' : 'vertical',
        x1: outX,
        y1: Math.min(outY, ...alignedXVerts.map((v) => v.y)) - 40 / zoom,
        x2: outX,
        y2: Math.max(outY, ...alignedXVerts.map((v) => v.y)) + 40 / zoom,
      });
    }

    if (best.type === 'alignX' && best.refVerts) {
      const ys = [outY, ...best.refVerts.map((v) => v.y)];
      indicators.push({
        kind: 'line',
        style: best.refVerts.length >= 2 ? 'collinear3' : 'vertical',
        x1: outX,
        y1: Math.min(...ys) - 40 / zoom,
        x2: outX,
        y2: Math.max(...ys) + 40 / zoom,
      });
    } else if (best.type === 'alignY' && best.refVerts) {
      const xs = [outX, ...best.refVerts.map((v) => v.x)];
      indicators.push({
        kind: 'line',
        style: best.refVerts.length >= 2 ? 'collinear3' : 'horizontal',
        x1: Math.min(...xs) - 40 / zoom,
        y1: outY,
        x2: Math.max(...xs) + 40 / zoom,
        y2: outY,
      });
    } else if (best.type === 'angle' || best.type === 'tangent' || best.type === 'parallel') {
      indicators.push({
        kind: 'line',
        style: best.type === 'angle' ? 'angular' : best.type,
        x1: best.ref.x,
        y1: best.ref.y,
        x2: outX,
        y2: outY,
      });
      if (best.type === 'parallel' && best.seg) {
        indicators.push({ kind: 'line', style: 'parallel', x1: best.seg.p0.x, y1: best.seg.p0.y, x2: best.seg.p3.x, y2: best.seg.p3.y });
      }
    } else if (best.type === 'perpendicular' && best.extra) {
      indicators.push({ kind: 'line', style: 'perpendicular', x1: best.extra.ref.x, y1: best.extra.ref.y, x2: outX, y2: outY });
      indicators.push({ kind: 'rightAngle', x: outX, y: outY, tan: best.extra.tan, ref: best.extra.ref });
    } else if (best.type === 'artboardX' || best.type === 'guideX') {
      indicators.push({
        kind: 'line',
        style: best.type === 'artboardX' ? 'artboard' : 'vertical',
        x1: outX,
        y1: (best.lineStart ?? outY - 120 / zoom),
        x2: outX,
        y2: (best.lineEnd ?? outY + 120 / zoom),
      });
    } else if (best.type === 'artboardY' || best.type === 'guideY') {
      indicators.push({
        kind: 'line',
        style: best.type === 'artboardY' ? 'artboard' : 'horizontal',
        x1: (best.lineStart ?? outX - 120 / zoom),
        y1: outY,
        x2: (best.lineEnd ?? outX + 120 / zoom),
        y2: outY,
      });
    }

    indicators.push({ kind: 'point', type: best.type, x: outX, y: outY, label: best.label });
  }

  let proximity = null;
  if (useNN && cfg.smartGuides !== false) {
    proximity = computeRealtimeProximityField(
      doc,
      {
        kind: movingSegments?.length ? 'segment' : 'point',
        pt: { x: outX, y: outY },
        activeObjId,
        movingVertexIds,
        excludeObjectIds: excludeSet,
        referenceTangent,
        sourceType,
        movingSegments,
      },
      {
        zoom,
        cfg,
        cache,
        spatialIndex: idxObj,
        proximityRangeWorld: proxRadiusWorld,
        maxLinks: 2,
      }
    );
    const minSep = 2 / Math.max(0.1, zoom);
    for (const link of proximity.links) {
      if (Math.hypot(link.x2 - outX, link.y2 - outY) < minSep && link.dist < minSep) continue;
      indicators.push(link);
    }
  }

  return {
    x: outX,
    y: outY,
    snapped: true,
    kind: best.type,
    indicators,
    proximity,
    target: best,
  };
}
