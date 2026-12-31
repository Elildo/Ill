import { createId } from '../core/id.js';
import { cloneDeep } from '../core/objectManager.js';
import { cubicBezierArcLength, cubicBezierSpeed, evalSegmentPoint } from './dimensionEngine.js';
import { clamp, dist } from './math.js';
import { leafLocalToWorld, worldToParentChildFrame } from './objectCutterEngine.js';
import { getResolvedSubpaths, shapeToAnchors } from './pathParser.js';

export const OOP_DISTRIBUTION_MODES = [
  { id: 'count', label: 'Por quantidade', shortLabel: 'Qtd', desc: 'Uniforme pela quantidade de cópias' },
  { id: 'spacing', label: 'Por espaçamento', shortLabel: 'Espaço', desc: 'Distância real fixa em px' },
  { id: 'percent', label: 'Proporcional (%)', shortLabel: '%', desc: 'Posições percentuais no caminho' },
  { id: 'variable', label: 'Variável', shortLabel: 'Var.', desc: 'Espaçamento, escala e rotação com variação reproduzível' },
];

export const OOP_SPACING_MODES = [
  { id: 'center', label: 'Entre centros' },
  { id: 'edge', label: 'Entre bordas' },
  { id: 'customAnchor', label: 'Ponto de referência' },
];

export const OOP_ORIENTATION_MODES = [
  { id: 'followPath', label: 'Seguir caminho' },
  { id: 'keepOriginal', label: 'Original' },
  { id: 'manual', label: 'Manual' },
];

export const OOP_ALIGNMENT_MODES = [
  { id: 'center', label: 'Centro' },
  { id: 'baseline', label: 'Base' },
  { id: 'top', label: 'Topo' },
  { id: 'custom', label: 'Personalizado' },
];

export const OOP_CORNER_MODES = [
  { id: 'average', label: 'Intermediária' },
  { id: 'incoming', label: 'Tangente entrada' },
  { id: 'outgoing', label: 'Tangente saída' },
  { id: 'keepPrevious', label: 'Manter anterior' },
];

export const OOP_SCALE_CURVES = [
  { id: 'linear', label: 'Linear' },
  { id: 'easeIn', label: 'Acelerada' },
  { id: 'easeOut', label: 'Desacelerada' },
  { id: 'easeInOut', label: 'Suave (S)' },
  { id: 'wave', label: 'Onda' },
];

export const OOP_DEFAULT_CONFIG = {
  distribution: {
    mode: 'count', // 'count' | 'spacing' | 'percent' | 'variable'
    count: 8,
    spacing: 56,
    spacingMode: 'center', // 'center' | 'edge' | 'customAnchor'
    percentages: [0, 25, 50, 75, 100],
    startOffset: 0,
    endOffset: 0,
    startPosition: 0, // 0..100 (% shift around closed loop)
    closedLoop: true, // when path is closed, distribute evenly without seam overlap
    reversePath: false,
    tolerance: 0.05,
    // Variable / deterministic jitter settings
    seed: 1337,
    spacingJitter: 0.15, // 0..0.8 fraction
    scaleJitter: 0.2, // 0..0.8 fraction
    rotationJitter: 18, // degrees
    normalJitter: 0, // px
    tangentJitter: 0, // px
  },
  orientation: {
    mode: 'followPath', // 'followPath' | 'keepOriginal' | 'manual'
    rotationOffset: 0, // extra degrees
    reverseOrientation: false, // +180 deg
    alignment: 'center', // 'center' | 'baseline' | 'top' | 'custom'
    refX: 0.5, // 0..1 normalized object reference X
    refY: 0.5, // 0..1 normalized object reference Y
    cornerMode: 'average', // 'average' | 'incoming' | 'outgoing' | 'keepPrevious'
  },
  transform: {
    scaleStart: 1,
    scaleEnd: 1,
    scaleCurve: 'linear',
    scaleX: 1,
    scaleY: 1,
    normalOffset: 0, // perpendicular offset along N(t)
    tangentOffset: 0, // longitudinal offset along T(t)
  },
  appearance: {
    preserveStyle: true,
    hideSources: false,
  },
  associative: true,
  perObjectOverrides: {}, // { [slotIdx]: { scale?, rotation?, normalOffset?, tangentOffset? } }
};

export function mergeOopConfig(base = OOP_DEFAULT_CONFIG, patch = {}) {
  const b = base || OOP_DEFAULT_CONFIG;
  const p = patch || {};
  return {
    distribution: { ...OOP_DEFAULT_CONFIG.distribution, ...(b.distribution || {}), ...(p.distribution || {}) },
    orientation: { ...OOP_DEFAULT_CONFIG.orientation, ...(b.orientation || {}), ...(p.orientation || {}) },
    transform: { ...OOP_DEFAULT_CONFIG.transform, ...(b.transform || {}), ...(p.transform || {}) },
    appearance: { ...OOP_DEFAULT_CONFIG.appearance, ...(b.appearance || {}), ...(p.appearance || {}) },
    associative: p.associative !== undefined ? Boolean(p.associative) : (b.associative !== false),
    perObjectOverrides: p.perObjectOverrides !== undefined
      ? cloneDeep(p.perObjectOverrides || {})
      : cloneDeep(b.perObjectOverrides || {}),
  };
}

// Deterministic seeded PRNG (Mulberry32) so variable distribution is predictable & reproducible
function mulberry32(seed) {
  let a = (Number(seed) >>> 0) || 1;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Cache arc-length lookup tables keyed by path object identity + ancestor/geometry signature
const arcTableCache = new WeakMap();

export function canUseAsTargetPath(obj) {
  if (!obj || obj.visible === false) return false;
  return obj.kind === 'path' || obj.kind === 'shape';
}

export function canDistributeOnPath(obj) {
  if (!obj || obj.visible === false) return false;
  if (obj.kind === 'light' || obj.kind === 'dimension') return false;
  if (obj.objectsOnPathMeta?.live) return false;
  return ['shape', 'path', 'text', 'group', 'image'].includes(obj.kind);
}

function evalCubicDeriv(p0, p1, p2, p3, t) {
  const mt = 1 - t;
  return {
    x: 3 * mt * mt * (p1.x - p0.x) + 6 * mt * t * (p2.x - p1.x) + 3 * t * t * (p3.x - p2.x),
    y: 3 * mt * mt * (p1.y - p0.y) + 6 * mt * t * (p2.y - p1.y) + 3 * t * t * (p3.y - p2.y),
  };
}

function evalCubicSecondDeriv(p0, p1, p2, p3, t) {
  const mt = 1 - t;
  return {
    x: 6 * mt * (p2.x - 2 * p1.x + p0.x) + 6 * t * (p3.x - 2 * p2.x + p1.x),
    y: 6 * mt * (p2.y - 2 * p1.y + p0.y) + 6 * t * (p3.y - 2 * p2.y + p1.y),
  };
}

function normalizeVec(v, fallback = { x: 1, y: 0 }) {
  const len = Math.hypot(v.x, v.y);
  if (len < 1e-7) return fallback;
  return { x: v.x / len, y: v.y / len };
}

function getAncestorSig(doc, obj) {
  const parts = [];
  let cur = obj;
  let guard = 0;
  while (cur && guard++ < 16) {
    const tr = cur.transform || {};
    parts.push(`${cur.id}:${tr.x ?? 0},${tr.y ?? 0},${tr.width ?? 0},${tr.height ?? 0},${tr.rotation ?? 0},${tr.skewX ?? 0},${tr.skewY ?? 0},${tr.scaleX ?? 1},${tr.scaleY ?? 1},${tr.flipX ? 1 : 0},${tr.flipY ? 1 : 0}`);
    cur = cur.parentId ? doc?.objects?.[cur.parentId] : null;
  }
  return parts.join('^');
}

function getObjectGeoSig(doc, obj) {
  if (!obj) return 'MISSING';
  const anc = getAncestorSig(doc, obj);
  if (obj.kind === 'path') {
    return `${anc}|P|${obj.closed ? 1 : 0}|${JSON.stringify(obj.subpaths || obj.anchors || [])}`;
  }
  if (obj.kind === 'shape') {
    return `${anc}|S|${obj.shapeKind}|${obj.cornerRadius ?? 0}|${obj.pointsCount ?? 0}|${obj.innerRadius ?? 0}`;
  }
  if (obj.kind === 'text') {
    return `${anc}|T|${JSON.stringify(obj.text || {})}`;
  }
  if (obj.kind === 'group') {
    const childSigs = (obj.childIds || []).map((cid) => getObjectGeoSig(doc, doc?.objects?.[cid]));
    return `${anc}|G|${childSigs.join('~')}`;
  }
  return `${anc}|${obj.kind}|${JSON.stringify(obj.fill || {})}|${JSON.stringify(obj.stroke || {})}`;
}

function getAppearanceSig(doc, obj) {
  if (!obj) return '';
  if (obj.kind === 'group') {
    return `${obj.opacity ?? 1}:${obj.blendMode || 'normal'}:${(obj.childIds || []).map((cid) => getAppearanceSig(doc, doc?.objects?.[cid])).join(',')}`;
  }
  return `${obj.opacity ?? 1}:${obj.blendMode || 'normal'}:${JSON.stringify(obj.fill || {})}:${JSON.stringify(obj.stroke || {})}:${JSON.stringify(obj.effects || [])}`;
}

/**
 * Evaluates curvature kappa at parameter t of a cubic Bézier segment.
 * |kappa| = |x'y'' - y'x''| / (x'^2 + y'^2)^(3/2)
 */
function cubicCurvature(p0, p1, p2, p3, t) {
  const d1 = evalCubicDeriv(p0, p1, p2, p3, t);
  const d2 = evalCubicSecondDeriv(p0, p1, p2, p3, t);
  const speed2 = d1.x * d1.x + d1.y * d1.y;
  if (speed2 < 1e-8) return 0;
  const cross = Math.abs(d1.x * d2.y - d1.y * d2.x);
  return cross / Math.pow(speed2, 1.5);
}

/**
 * Evaluates exact cubic sub-segment length from [0, t] via adaptive Gauss-Legendre 5-point quadrature.
 */
function cubicLengthUpTo(p0, p1, p2, p3, tEnd, tol = 1e-3) {
  if (tEnd <= 0) return 0;
  if (tEnd >= 1) return cubicBezierArcLength(p0, p1, p2, p3, tol);
  // De Casteljau split at tEnd
  const q0 = p0;
  const q1 = { x: p0.x + (p1.x - p0.x) * tEnd, y: p0.y + (p1.y - p0.y) * tEnd };
  const r1 = { x: p1.x + (p2.x - p1.x) * tEnd, y: p1.y + (p2.y - p1.y) * tEnd };
  const r2 = { x: p2.x + (p3.x - p2.x) * tEnd, y: p2.y + (p3.y - p2.y) * tEnd };
  const q2 = { x: q1.x + (r1.x - q1.x) * tEnd, y: q1.y + (r1.y - q1.y) * tEnd };
  const s1 = { x: r1.x + (r2.x - r1.x) * tEnd, y: r1.y + (r2.y - r1.y) * tEnd };
  const q3 = { x: q2.x + (s1.x - q2.x) * tEnd, y: q2.y + (s1.y - q2.y) * tEnd };
  return cubicBezierArcLength(q0, q1, q2, q3, tol);
}

/**
 * Builds an accurate, continuous cumulative arc-length lookup table across ALL segments
 * of a shape or path object in world coordinates, cached via WeakMap.
 */
export function buildPathArcLengthTable(doc, pathObj, opts = {}) {
  if (!doc || !pathObj || !canUseAsTargetPath(pathObj)) return null;
  const reverse = Boolean(opts.reversePath);
  const tol = Math.max(1e-4, Math.min(2, Number(opts.tolerance) || 0.05));
  const sig = `${getObjectGeoSig(doc, pathObj)}|rev:${reverse ? 1 : 0}|tol:${tol}`;
  const cached = arcTableCache.get(pathObj);
  if (cached && cached.sig === sig && cached.docObjectsRef === doc.objects) {
    return cached.table;
  }

  const rawSubs = pathObj.kind === 'shape' ? [shapeToAnchors(pathObj)] : getResolvedSubpaths(pathObj);
  if (!Array.isArray(rawSubs) || rawSubs.length === 0) return null;

  // Build continuous list of world-space segments across subpaths
  const segments = [];
  let isClosed = false;

  rawSubs.forEach((sp, spIdx) => {
    const anchors = sp?.anchors;
    if (!Array.isArray(anchors) || anchors.length < 2) return;
    if (spIdx === 0 && sp.closed) isClosed = true;
    const n = anchors.length;
    const count = sp.closed ? n : n - 1;
    for (let i = 0; i < count; i++) {
      const a = anchors[i];
      const b = anchors[(i + 1) % n];
      const p0 = leafLocalToWorld(doc, pathObj, a);
      const p3 = leafLocalToWorld(doc, pathObj, b);
      const isCubic = Boolean(a.outHandle || b.inHandle);
      const p1 = a.outHandle ? leafLocalToWorld(doc, pathObj, a.outHandle) : p0;
      const p2 = b.inHandle ? leafLocalToWorld(doc, pathObj, b.inHandle) : p3;
      segments.push({ p0, p1, p2, p3, isCubic, subpathIdx: spIdx, segIdx: i });
    }
  });

  if (segments.length === 0) return null;

  if (reverse) {
    segments.reverse();
    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i];
      segments[i] = {
        ...seg,
        p0: seg.p3,
        p1: seg.p2,
        p2: seg.p1,
        p3: seg.p0,
      };
    }
  }

  const samples = []; // { s, segIdx, t, x, y, tx, ty, curvature }
  const segMeta = []; // { sStart, sEnd, length, p0, p1, p2, p3, isCubic, startTan, endTan }
  let cumS = 0;

  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    const segLen = seg.isCubic
      ? cubicBezierArcLength(seg.p0, seg.p1, seg.p2, seg.p3, Math.min(tol * 0.25, 1e-3))
      : dist(seg.p0, seg.p3);
    if (segLen < 1e-6) continue;

    const startTan = seg.isCubic
      ? normalizeVec(evalCubicDeriv(seg.p0, seg.p1, seg.p2, seg.p3, 1e-4), normalizeVec({ x: seg.p3.x - seg.p0.x, y: seg.p3.y - seg.p0.y }))
      : normalizeVec({ x: seg.p3.x - seg.p0.x, y: seg.p3.y - seg.p0.y });
    const endTan = seg.isCubic
      ? normalizeVec(evalCubicDeriv(seg.p0, seg.p1, seg.p2, seg.p3, 1 - 1e-4), startTan)
      : startTan;

    // Adaptive sample count: straight segments only need 2 points; curved segments scale with length
    const steps = seg.isCubic ? clamp(Math.ceil(segLen / Math.max(4, tol * 80)), 12, 96) : 1;
    const sStart = cumS;
    const localIdx = segMeta.length;

    if (samples.length === 0) {
      samples.push({
        s: 0,
        segIdx: localIdx,
        t: 0,
        x: seg.p0.x,
        y: seg.p0.y,
        tx: startTan.x,
        ty: startTan.y,
        curvature: seg.isCubic ? cubicCurvature(seg.p0, seg.p1, seg.p2, seg.p3, 0) : 0,
      });
    }

    for (let k = 1; k <= steps; k++) {
      const t = k / steps;
      const pt = seg.isCubic
        ? evalSegmentPoint(seg.p0, seg.p1, seg.p2, seg.p3, t)
        : { x: seg.p0.x + (seg.p3.x - seg.p0.x) * t, y: seg.p0.y + (seg.p3.y - seg.p0.y) * t };
      const tan = seg.isCubic
        ? normalizeVec(evalCubicDeriv(seg.p0, seg.p1, seg.p2, seg.p3, t), endTan)
        : startTan;
      const localS = seg.isCubic
        ? cubicLengthUpTo(seg.p0, seg.p1, seg.p2, seg.p3, t, Math.min(tol * 0.5, 5e-3))
        : segLen * t;
      samples.push({
        s: sStart + localS,
        segIdx: localIdx,
        t,
        x: pt.x,
        y: pt.y,
        tx: tan.x,
        ty: tan.y,
        curvature: seg.isCubic ? cubicCurvature(seg.p0, seg.p1, seg.p2, seg.p3, t) : 0,
      });
    }

    cumS += segLen;
    segMeta.push({
      sStart,
      sEnd: cumS,
      length: segLen,
      p0: seg.p0,
      p1: seg.p1,
      p2: seg.p2,
      p3: seg.p3,
      isCubic: seg.isCubic,
      startTan,
      endTan,
    });
  }

  if (segMeta.length === 0 || cumS < 1e-6) return null;

  // Detect C0 corners at segment junctions (angle > 15°)
  const corners = [];
  const cosCorner = Math.cos((15 * Math.PI) / 180);
  const segCount = segMeta.length;
  for (let i = 0; i < segCount; i++) {
    const nextIdx = i + 1;
    if (nextIdx >= segCount && !isClosed) break;
    const prev = segMeta[i];
    const next = segMeta[nextIdx % segCount];
    const dot = prev.endTan.x * next.startTan.x + prev.endTan.y * next.startTan.y;
    if (dot < cosCorner) {
      corners.push({
        s: nextIdx >= segCount ? 0 : prev.sEnd,
        inTan: prev.endTan,
        outTan: next.startTan,
      });
    }
  }

  const table = {
    totalLength: cumS,
    closed: isClosed,
    reverse,
    samples,
    segments: segMeta,
    corners,
    tol,
  };

  arcTableCache.set(pathObj, { sig, docObjectsRef: doc.objects, table });
  return table;
}

/**
 * Finds the exact point, unit tangent, unit normal, angle, and local curvature at arc length `s`
 * using binary search + linear interpolation + Newton-Raphson refinement on cubic Béziers.
 */
export function samplePathAtLength(table, rawS, opts = {}) {
  if (!table || table.totalLength <= 0 || table.segments.length === 0) return null;
  const L = table.totalLength;
  const cornerMode = opts.cornerMode || 'average';
  const prevTangent = opts.prevTangent || null;
  const tol = Math.max(1e-4, Number(opts.tol ?? table.tol ?? 0.05));

  let s = Number(rawS) || 0;
  if (table.closed) {
    s = ((s % L) + L) % L;
  } else {
    s = clamp(s, 0, L);
  }

  // Binary search segment containing `s`
  const segs = table.segments;
  let lo = 0;
  let hi = segs.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (segs[mid].sEnd < s) lo = mid + 1;
    else hi = mid;
  }
  const segIdx = lo;
  const seg = segs[segIdx];
  const targetLocalS = clamp(s - seg.sStart, 0, seg.length);

  let t = seg.length > 1e-6 ? targetLocalS / seg.length : 0;

  if (seg.isCubic) {
    // Initial guess from sample table via binary search for fast convergence
    const samples = table.samples;
    let slo = 0;
    let shi = samples.length - 1;
    while (slo < shi - 1) {
      const mid = (slo + shi) >> 1;
      if (samples[mid].s <= s) slo = mid;
      else shi = mid;
    }
    const a = samples[slo];
    const b = samples[shi];
    if (a.segIdx === segIdx && b.segIdx === segIdx && b.s > a.s + 1e-7) {
      const frac = clamp((s - a.s) / (b.s - a.s), 0, 1);
      t = a.t + (b.t - a.t) * frac;
    }

    // Newton-Raphson refinement to achieve L(t) ≈ targetLocalS within tolerance
    for (let iter = 0; iter < 6; iter++) {
      const curS = cubicLengthUpTo(seg.p0, seg.p1, seg.p2, seg.p3, t, Math.min(tol * 0.2, 1e-3));
      const err = curS - targetLocalS;
      if (Math.abs(err) <= tol) break;
      const spd = cubicBezierSpeed(seg.p0, seg.p1, seg.p2, seg.p3, t);
      if (spd < 1e-5) break;
      t = clamp(t - err / spd, 0, 1);
    }
  }

  const point = seg.isCubic
    ? evalSegmentPoint(seg.p0, seg.p1, seg.p2, seg.p3, t)
    : { x: seg.p0.x + (seg.p3.x - seg.p0.x) * t, y: seg.p0.y + (seg.p3.y - seg.p0.y) * t };

  let tangent = seg.isCubic
    ? normalizeVec(evalCubicDeriv(seg.p0, seg.p1, seg.p2, seg.p3, t), seg.startTan)
    : seg.startTan;

  // Check if `s` lands right on a sharp corner junction
  const cornerTol = Math.max(0.75, L * 0.002);
  let matchedCorner = null;
  for (let i = 0; i < table.corners.length; i++) {
    const c = table.corners[i];
    let ds = Math.abs(s - c.s);
    if (table.closed) ds = Math.min(ds, L - ds);
    if (ds <= cornerTol) {
      matchedCorner = c;
      break;
    }
  }

  if (matchedCorner) {
    if (cornerMode === 'incoming') {
      tangent = matchedCorner.inTan;
    } else if (cornerMode === 'outgoing') {
      tangent = matchedCorner.outTan;
    } else if (cornerMode === 'keepPrevious' && prevTangent) {
      tangent = prevTangent;
    } else {
      // Smooth bisector (intermediate tangent)
      const avg = {
        x: matchedCorner.inTan.x + matchedCorner.outTan.x,
        y: matchedCorner.inTan.y + matchedCorner.outTan.y,
      };
      tangent = Math.hypot(avg.x, avg.y) > 1e-5 ? normalizeVec(avg) : matchedCorner.outTan;
    }
  }

  // Unit normal perpendicular to tangent: N = (-Ty, Tx)
  const normal = { x: -tangent.y, y: tangent.x };
  const curvature = seg.isCubic ? cubicCurvature(seg.p0, seg.p1, seg.p2, seg.p3, t) : 0;
  const angleRad = Math.atan2(tangent.y, tangent.x);

  return {
    s,
    point,
    tangent,
    normal,
    angleRad,
    angleDeg: (angleRad * 180) / Math.PI,
    segIdx,
    t,
    curvature,
    isCorner: Boolean(matchedCorner),
    inTangent: matchedCorner?.inTan || tangent,
    outTangent: matchedCorner?.outTan || tangent,
  };
}

function evalScaleCurve(u, curve = 'linear') {
  const t = clamp(u, 0, 1);
  switch (curve) {
    case 'easeIn': return t * t;
    case 'easeOut': return 1 - (1 - t) * (1 - t);
    case 'easeInOut': return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
    case 'wave': return 0.5 - 0.5 * Math.cos(t * Math.PI * 2);
    default: return t;
  }
}

function getSourceBBoxWorld(doc, obj) {
  const tr = obj?.transform || { x: 0, y: 0, width: 40, height: 40 };
  const w = Math.max(1, Number(tr.width) || 40);
  const h = Math.max(1, Number(tr.height) || 40);
  const corners = [
    leafLocalToWorld(doc, obj, { x: 0, y: 0 }),
    leafLocalToWorld(doc, obj, { x: w, y: 0 }),
    leafLocalToWorld(doc, obj, { x: w, y: h }),
    leafLocalToWorld(doc, obj, { x: 0, y: h }),
  ];
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  corners.forEach((p) => {
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x);
    maxY = Math.max(maxY, p.y);
  });
  return {
    x: minX,
    y: minY,
    width: Math.max(1, maxX - minX),
    height: Math.max(1, maxY - minY),
    cx: (minX + maxX) * 0.5,
    cy: (minY + maxY) * 0.5,
    localW: w,
    localH: h,
  };
}

function getAlignmentRefNorm(orientation) {
  const al = orientation?.alignment || 'center';
  if (al === 'baseline') return { x: 0.5, y: 1 };
  if (al === 'top') return { x: 0.5, y: 0 };
  if (al === 'custom') {
    return {
      x: clamp(Number(orientation?.refX ?? 0.5), 0, 1),
      y: clamp(Number(orientation?.refY ?? 0.5), 0, 1),
    };
  }
  return { x: 0.5, y: 0.5 };
}

/**
 * Unwraps angles smoothly to avoid sudden ±360° flips across consecutive placements.
 */
function unwrapAngleDeg(angleDeg, prevAngleDeg) {
  if (!Number.isFinite(prevAngleDeg)) return angleDeg;
  let a = angleDeg;
  while (a - prevAngleDeg > 180) a -= 360;
  while (a - prevAngleDeg < -180) a += 360;
  return a;
}

/**
 * Computes exact preview placements (positions, tangents, normals, rotations, scales,
 * curvature overlap warnings) without modifying the document.
 */
export function computeObjectsOnPathPreview(doc, sourceObjectIds, pathId, rawConfig = {}) {
  if (!doc || !pathId || !Array.isArray(sourceObjectIds) || sourceObjectIds.length === 0) {
    return { ok: false, reason: 'Selecione ao menos 1 objeto e 1 caminho.', placements: [], totalLength: 0, usefulLength: 0 };
  }
  const pathObj = doc.objects?.[pathId];
  if (!canUseAsTargetPath(pathObj)) {
    return { ok: false, reason: 'Caminho de destino inválido ou ausente.', placements: [], totalLength: 0, usefulLength: 0 };
  }
  const sources = sourceObjectIds
    .filter((id) => id !== pathId)
    .map((id) => doc.objects?.[id])
    .filter(canDistributeOnPath);
  if (sources.length === 0) {
    return { ok: false, reason: 'Nenhum objeto válido para distribuir.', placements: [], totalLength: 0, usefulLength: 0 };
  }

  const cfg = mergeOopConfig(OOP_DEFAULT_CONFIG, rawConfig);
  const dCfg = cfg.distribution;
  const oCfg = cfg.orientation;
  const tCfg = cfg.transform;

  const table = buildPathArcLengthTable(doc, pathObj, {
    reversePath: dCfg.reversePath,
    tolerance: dCfg.tolerance,
  });
  if (!table || table.totalLength < 1e-3) {
    return { ok: false, reason: 'Caminho com comprimento nulo.', placements: [], totalLength: 0, usefulLength: 0 };
  }

  const L = table.totalLength;
  const isLoop = Boolean(table.closed && dCfg.closedLoop);
  const startOff = clamp(Number(dCfg.startOffset) || 0, 0, Math.max(0, L - 1));
  const endOff = clamp(Number(dCfg.endOffset) || 0, 0, Math.max(0, L - startOff - 1));
  const usefulLen = Math.max(0, L - startOff - endOff);
  const loopShift = isLoop ? ((Number(dCfg.startPosition) || 0) / 100) * L : 0;

  if (usefulLen < 1e-3) {
    return { ok: false, reason: 'Comprimento útil insuficiente (ajuste os offsets).', placements: [], totalLength: L, usefulLength: 0 };
  }

  const srcBBoxes = sources.map((s) => getSourceBBoxWorld(doc, s));
  const rng = mulberry32(dCfg.seed || 1337);
  const mode = dCfg.mode || 'count';
  const maxInstances = 240;

  // Build ordered arc-length stations `sStations`
  const sStations = [];
  if (mode === 'count' || mode === 'variable') {
    const n = clamp(Math.round(Number(dCfg.count) || 8), 1, maxInstances);
    if (n === 1) {
      sStations.push(startOff + loopShift + usefulLen * 0.5);
    } else if (isLoop && endOff < 0.5 && startOff < 0.5) {
      const step = usefulLen / n;
      for (let i = 0; i < n; i++) {
        const jitter = mode === 'variable' ? (rng() * 2 - 1) * step * clamp(Number(dCfg.spacingJitter) || 0, 0, 0.8) : 0;
        sStations.push(startOff + loopShift + i * step + jitter);
      }
    } else {
      const step = usefulLen / (n - 1);
      for (let i = 0; i < n; i++) {
        const base = startOff + loopShift + i * step;
        const jitter = mode === 'variable' && i > 0 && i < n - 1
          ? (rng() * 2 - 1) * step * clamp(Number(dCfg.spacingJitter) || 0, 0, 0.8)
          : 0;
        sStations.push(base + jitter);
      }
    }
  } else if (mode === 'percent') {
    const rawPct = Array.isArray(dCfg.percentages) && dCfg.percentages.length > 0
      ? dCfg.percentages
      : [0, 25, 50, 75, 100];
    rawPct.slice(0, maxInstances).forEach((p) => {
      const frac = clamp((Number(p) || 0) / 100, 0, 1);
      sStations.push(startOff + loopShift + frac * usefulLen);
    });
  } else if (mode === 'spacing') {
    const gap = Math.max(1, Number(dCfg.spacing) || 40);
    const spMode = dCfg.spacingMode || 'center';
    let cur = startOff;
    let guard = 0;
    while (guard < maxInstances) {
      const srcIdx = guard % sources.length;
      const nextSrcIdx = (guard + 1) % sources.length;
      const wA = srcBBoxes[srcIdx].localW * (Number(tCfg.scaleStart) + Number(tCfg.scaleEnd)) * 0.5 * Math.abs(Number(tCfg.scaleX) || 1);
      const wB = srcBBoxes[nextSrcIdx].localW * (Number(tCfg.scaleStart) + Number(tCfg.scaleEnd)) * 0.5 * Math.abs(Number(tCfg.scaleX) || 1);

      if (spMode === 'edge') {
        const pos = guard === 0 ? cur + wA * 0.5 : cur;
        if (pos > startOff + usefulLen + 1e-4) break;
        if (isLoop && guard > 0 && (pos - startOff) >= usefulLen - (wA * 0.5 + gap * 0.25)) break;
        sStations.push(pos + loopShift);
        cur = pos + wA * 0.5 + gap + wB * 0.5;
      } else {
        // center or customAnchor
        if (cur > startOff + usefulLen + 1e-4) break;
        if (isLoop && guard > 0 && (cur - startOff) >= usefulLen - gap * 0.25) break;
        sStations.push(cur + loopShift);
        cur += gap;
      }
      guard++;
    }
  }

  const refNorm = getAlignmentRefNorm(oCfg);
  const placements = [];
  let prevAngleDeg = NaN;
  let prevTangent = null;
  let curvatureWarning = false;
  const countTotal = sStations.length;
  const sStart = Number(tCfg.scaleStart ?? 1);
  const sEnd = Number(tCfg.scaleEnd ?? 1);
  const baseScaleX = Number(tCfg.scaleX ?? 1);
  const baseScaleY = Number(tCfg.scaleY ?? 1);
  const baseNormalOff = Number(tCfg.normalOffset ?? 0);
  const baseTangentOff = Number(tCfg.tangentOffset ?? 0);

  for (let i = 0; i < countTotal; i++) {
    const srcIdx = i % sources.length;
    const srcObj = sources[srcIdx];
    const srcBox = srcBBoxes[srcIdx];
    const override = cfg.perObjectOverrides?.[i] || {};
    const u = countTotal > 1 ? i / (countTotal - 1) : 0;

    // Deterministic jitter values for variable mode
    const jScale = mode === 'variable' ? 1 + (rng() * 2 - 1) * clamp(Number(dCfg.scaleJitter) || 0, 0, 0.8) : 1;
    const jRot = mode === 'variable' ? (rng() * 2 - 1) * (Number(dCfg.rotationJitter) || 0) : 0;
    const jNorm = mode === 'variable' ? (rng() * 2 - 1) * (Number(dCfg.normalJitter) || 0) : 0;
    const jTan = mode === 'variable' ? (rng() * 2 - 1) * (Number(dCfg.tangentJitter) || 0) : 0;

    const effTanOff = baseTangentOff + jTan + (Number(override.tangentOffset) || 0);
    const effNormOff = baseNormalOff + jNorm + (Number(override.normalOffset) || 0);
    const sample = samplePathAtLength(table, sStations[i] + effTanOff, {
      cornerMode: oCfg.cornerMode,
      prevTangent,
      tol: dCfg.tolerance,
    });
    if (!sample) continue;
    prevTangent = sample.tangent;

    // Check high-curvature offset overlap risk (|normalOffset| >= local radius of curvature)
    const minRadius = sample.curvature > 1e-5 ? 1 / sample.curvature : Infinity;
    const tightBend = Math.abs(effNormOff) > 1 && Math.abs(effNormOff) >= minRadius * 0.92;
    if (tightBend) curvatureWarning = true;

    // Progressive scale interpolation along curve
    const kCurve = evalScaleCurve(u, tCfg.scaleCurve);
    const progScale = (sStart + (sEnd - sStart) * kCurve) * jScale * (override.scale !== undefined ? Number(override.scale) : 1);
    const effScaleX = clamp(progScale * baseScaleX, 0.05, 16);
    const effScaleY = clamp(progScale * baseScaleY, 0.05, 16);

    // Orientation calculation
    let rotDeg = Number(srcObj.transform?.rotation || 0);
    if (oCfg.mode === 'followPath') {
      const pathDeg = unwrapAngleDeg(sample.angleDeg, prevAngleDeg);
      prevAngleDeg = pathDeg;
      rotDeg = pathDeg;
    } else if (oCfg.mode === 'manual') {
      rotDeg = 0;
    }
    rotDeg += Number(oCfg.rotationOffset || 0) + (oCfg.reverseOrientation ? 180 : 0) + jRot + (Number(override.rotation) || 0);

    // Final world position with perpendicular normal offset: Pf = P(t) + dn * N(t)
    const worldPos = {
      x: sample.point.x + sample.normal.x * effNormOff,
      y: sample.point.y + sample.normal.y * effNormOff,
    };

    const instW = Math.max(1, srcBox.localW * effScaleX);
    const instH = Math.max(1, srcBox.localH * effScaleY);

    // Pivot inside instance matches selected alignment / custom reference point
    const pivotX = refNorm.x;
    const pivotY = refNorm.y;

    placements.push({
      slotIdx: i,
      sourceId: srcObj.id,
      s: sample.s,
      t: sample.t,
      segIdx: sample.segIdx,
      pathPoint: sample.point,
      point: worldPos,
      tangent: sample.tangent,
      normal: sample.normal,
      angleDeg: rotDeg,
      scale: progScale,
      scaleX: effScaleX,
      scaleY: effScaleY,
      normalOffset: effNormOff,
      width: instW,
      height: instH,
      pivotX,
      pivotY,
      isCorner: sample.isCorner,
      tightBend,
      transform: {
        x: worldPos.x - instW * pivotX,
        y: worldPos.y - instH * pivotY,
        width: instW,
        height: instH,
        rotation: rotDeg,
        pivotX,
        pivotY,
      },
    });
  }

  return {
    ok: true,
    pathId,
    sourceObjectIds: sources.map((s) => s.id),
    totalLength: L,
    usefulLength: usefulLen,
    closed: table.closed,
    isLoop,
    curvatureWarning,
    placements,
    table,
    config: cfg,
  };
}

/**
 * Recursively clones a source object (and its children if group) into `nextDoc`,
 * preserving fills, gradients, strokes, effects, opacity, blendMode, text runs, and geometry,
 * scaled to match the placement transform cleanly in parent coordinate frame.
 */
function cloneSourceSubtreeForPlacement(doc, nextDoc, sourceObj, placement, groupId, slotIdx, config, isRoot = true, rootCtx = null) {
  const newId = createId('oopi');
  const copy = cloneDeep(sourceObj);
  copy.id = newId;
  copy.name = isRoot ? `${sourceObj.name || 'Objeto'} #${slotIdx + 1}` : sourceObj.name;
  copy.parentId = groupId;
  copy.locked = false;

  if (config.appearance?.preserveStyle === false && copy.kind !== 'group') {
    copy.effects = [];
  }

  if (isRoot) {
    // Convert world placement center into group parent's frame (groups in IllustraApp use world coords at rot=0)
    const ptInGroup = worldToParentChildFrame(nextDoc, groupId, placement.point);
    const instW = placement.width;
    const instH = placement.height;
    const srcW = Math.max(1, Number(sourceObj.transform?.width) || instW);
    const srcH = Math.max(1, Number(sourceObj.transform?.height) || instH);
    const sx = instW / srcW;
    const sy = instH / srcH;

    copy.transform = {
      ...(copy.transform || {}),
      x: ptInGroup.x - instW * placement.pivotX,
      y: ptInGroup.y - instH * placement.pivotY,
      width: instW,
      height: instH,
      rotation: placement.angleDeg,
      skewX: sourceObj.transform?.skewX || 0,
      skewY: sourceObj.transform?.skewY || 0,
      flipX: Boolean(sourceObj.transform?.flipX),
      flipY: Boolean(sourceObj.transform?.flipY),
      pivotX: placement.pivotX,
      pivotY: placement.pivotY,
    };

    // Scale local anchors / font size proportionally so geometry stays crisp & vector
    if (copy.kind === 'path' && (Math.abs(sx - 1) > 1e-4 || Math.abs(sy - 1) > 1e-4)) {
      const scaleAnchor = (a) => ({
        ...a,
        x: a.x * sx,
        y: a.y * sy,
        inHandle: a.inHandle ? { x: a.inHandle.x * sx, y: a.inHandle.y * sy } : null,
        outHandle: a.outHandle ? { x: a.outHandle.x * sx, y: a.outHandle.y * sy } : null,
      });
      if (Array.isArray(copy.anchors)) copy.anchors = copy.anchors.map(scaleAnchor);
      if (Array.isArray(copy.subpaths)) {
        copy.subpaths = copy.subpaths.map((sp) => ({
          ...sp,
          anchors: Array.isArray(sp.anchors) ? sp.anchors.map(scaleAnchor) : sp.anchors,
        }));
      }
    } else if (copy.kind === 'text' && copy.text) {
      const fontScale = (sx + sy) * 0.5;
      if (Math.abs(fontScale - 1) > 1e-4 && Number(copy.text.fontSize) > 0) {
        copy.text.fontSize = Math.max(2, Number(copy.text.fontSize) * fontScale);
      }
    }

    copy.oopInstanceMeta = {
      groupId,
      sourceId: sourceObj.id,
      slotIdx,
    };
    rootCtx = { sx, sy, srcOriginX: sourceObj.transform?.x || 0, srcOriginY: sourceObj.transform?.y || 0, dstOriginX: copy.transform.x, dstOriginY: copy.transform.y };
  } else if (rootCtx) {
    const relX = (sourceObj.transform?.x || 0) - rootCtx.srcOriginX;
    const relY = (sourceObj.transform?.y || 0) - rootCtx.srcOriginY;
    copy.transform = {
      ...(copy.transform || {}),
      x: rootCtx.dstOriginX + relX * rootCtx.sx,
      y: rootCtx.dstOriginY + relY * rootCtx.sy,
      width: Math.max(1, (sourceObj.transform?.width || 10) * rootCtx.sx),
      height: Math.max(1, (sourceObj.transform?.height || 10) * rootCtx.sy),
    };
    if (copy.kind === 'path' && (Math.abs(rootCtx.sx - 1) > 1e-4 || Math.abs(rootCtx.sy - 1) > 1e-4)) {
      const scaleAnchor = (a) => ({
        ...a,
        x: a.x * rootCtx.sx,
        y: a.y * rootCtx.sy,
        inHandle: a.inHandle ? { x: a.inHandle.x * rootCtx.sx, y: a.inHandle.y * rootCtx.sy } : null,
        outHandle: a.outHandle ? { x: a.outHandle.x * rootCtx.sx, y: a.outHandle.y * rootCtx.sy } : null,
      });
      if (Array.isArray(copy.anchors)) copy.anchors = copy.anchors.map(scaleAnchor);
      if (Array.isArray(copy.subpaths)) {
        copy.subpaths = copy.subpaths.map((sp) => ({
          ...sp,
          anchors: Array.isArray(sp.anchors) ? sp.anchors.map(scaleAnchor) : sp.anchors,
        }));
      }
    }
  }

  nextDoc.objects[newId] = copy;

  if (sourceObj.kind === 'group' && Array.isArray(sourceObj.childIds)) {
    const newChildIds = [];
    sourceObj.childIds.forEach((cid) => {
      const child = doc.objects?.[cid];
      if (!child) return;
      const clonedChildId = cloneSourceSubtreeForPlacement(doc, nextDoc, child, placement, newId, slotIdx, config, false, rootCtx);
      if (clonedChildId) newChildIds.push(clonedChildId);
    });
    copy.childIds = newChildIds;
  }

  return newId;
}

function deleteSubtree(doc, rootId) {
  const obj = doc?.objects?.[rootId];
  if (!obj) return;
  if (obj.kind === 'group' && Array.isArray(obj.childIds)) {
    obj.childIds.forEach((cid) => deleteSubtree(doc, cid));
  }
  delete doc.objects[rootId];
}

function computeGroupBBox(doc, childIds) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  (childIds || []).forEach((cid) => {
    const o = doc?.objects?.[cid];
    if (!o?.transform) return;
    const tx = Number(o.transform.x) || 0;
    const ty = Number(o.transform.y) || 0;
    const tw = Number(o.transform.width) || 0;
    const th = Number(o.transform.height) || 0;
    minX = Math.min(minX, tx);
    minY = Math.min(minY, ty);
    maxX = Math.max(maxX, tx + tw);
    maxY = Math.max(maxY, ty + th);
  });
  if (!Number.isFinite(minX)) return { x: 0, y: 0, width: 40, height: 40 };
  return { x: minX, y: minY, width: Math.max(10, maxX - minX), height: Math.max(10, maxY - minY) };
}

function computeOopSyncSignature(doc, groupObj) {
  const meta = groupObj?.objectsOnPathMeta;
  if (!meta) return '';
  const pathSig = getObjectGeoSig(doc, doc?.objects?.[meta.pathId]);
  const srcSigs = (meta.sourceObjectIds || []).map((id) => {
    const o = doc?.objects?.[id];
    return `${getObjectGeoSig(doc, o)}#${getAppearanceSig(doc, o)}`;
  });
  return JSON.stringify([
    pathSig,
    srcSigs,
    meta.config,
    meta.unlinkedSlots || [],
    meta.associative !== false,
  ]);
}

function populateGroupInstances(doc, nextDoc, groupId, preview, meta) {
  const g = nextDoc.objects[groupId];
  if (!g) return;
  const unlinkedSet = new Set(meta.unlinkedSlots || []);
  const newChildIds = [];

  preview.placements.forEach((pl) => {
    if (unlinkedSet.has(pl.slotIdx)) return;
    const srcObj = doc.objects?.[pl.sourceId];
    if (!srcObj) return;
    const instId = cloneSourceSubtreeForPlacement(doc, nextDoc, srcObj, pl, groupId, pl.slotIdx, meta.config, true);
    if (instId) newChildIds.push(instId);
  });

  g.childIds = newChildIds;
  const bb = computeGroupBBox(nextDoc, newChildIds);
  g.transform = {
    x: bb.x,
    y: bb.y,
    width: bb.width,
    height: bb.height,
    rotation: 0,
    skewX: 0,
    skewY: 0,
    flipX: false,
    flipY: false,
    pivotX: 0.5,
    pivotY: 0.5,
  };
  g.name = `Objetos no Caminho (${newChildIds.length}×)`;
}

/**
 * Creates a live associative Objects on Path group in the document while preserving
 * the original source objects and target path untouched.
 */
export function createObjectsOnPathInDoc(doc, sourceObjectIds, pathId, rawConfig = {}) {
  const preview = computeObjectsOnPathPreview(doc, sourceObjectIds, pathId, rawConfig);
  if (!preview.ok || preview.placements.length === 0) {
    return { ok: false, reason: preview.reason || 'Nenhuma instância gerada.', nextDoc: doc, groupId: null };
  }

  const nextDoc = cloneDeep(doc);
  const pathObj = nextDoc.objects[pathId];
  const groupId = createId('oop');
  const layerId = pathObj?.layerId || nextDoc.activeLayerId || nextDoc.layers?.[0]?.id;
  const artboardId = pathObj?.artboardId || nextDoc.activeArtboardId;

  const meta = {
    live: true,
    type: 'objectsOnPath',
    sourceObjectIds: [...preview.sourceObjectIds],
    pathId,
    config: cloneDeep(preview.config),
    unlinkedSlots: [],
    associative: preview.config.associative !== false,
    brokenReason: '',
    totalLength: preview.totalLength,
    usefulLength: preview.usefulLength,
    curvatureWarning: preview.curvatureWarning,
    lastSyncSig: '',
  };

  const groupObj = {
    id: groupId,
    kind: 'group',
    name: `Objetos no Caminho (${preview.placements.length}×)`,
    visible: true,
    locked: false,
    lockPosition: false,
    lockTransform: false,
    lockAppearance: false,
    lockContent: false,
    lockCanvasSelect: false,
    opacity: 1,
    blendMode: 'normal',
    printable: true,
    exportable: true,
    artboardId,
    layerId,
    parentId: null,
    childIds: [],
    transform: { x: 0, y: 0, width: 40, height: 40, rotation: 0, skewX: 0, skewY: 0, flipX: false, flipY: false, pivotX: 0.5, pivotY: 0.5 },
    effects: [],
    objectsOnPathMeta: meta,
  };

  nextDoc.objects[groupId] = groupObj;
  const layer = (nextDoc.layers || []).find((l) => l.id === layerId) || nextDoc.layers?.[0];
  if (layer && !layer.objectIds.includes(groupId)) layer.objectIds.push(groupId);

  // Optionally hide originals without ever deleting them
  if (meta.config.appearance?.hideSources) {
    meta.sourceObjectIds.forEach((sid) => {
      if (nextDoc.objects[sid]) nextDoc.objects[sid].visible = false;
    });
  }

  populateGroupInstances(doc, nextDoc, groupId, preview, meta);
  meta.lastSyncSig = computeOopSyncSignature(nextDoc, groupObj);

  return { ok: true, nextDoc, groupId, count: groupObj.childIds.length, preview };
}

/**
 * Updates parameters of an existing Objects on Path group and regenerates linked instances.
 */
export function updateObjectsOnPathInDoc(doc, groupId, configPatch = {}, options = {}) {
  const grp = doc?.objects?.[groupId];
  if (!grp?.objectsOnPathMeta?.live) return doc;
  const nextDoc = cloneDeep(doc);
  const g = nextDoc.objects[groupId];
  const meta = g.objectsOnPathMeta;
  const nextCfg = mergeOopConfig(meta.config, configPatch);
  meta.config = nextCfg;
  meta.associative = nextCfg.associative !== false;

  // Optionally switch the host path object that groups/hosts the others
  const requestedPathId = options?.pathId && typeof options.pathId === 'string' ? options.pathId : null;
  if (requestedPathId && requestedPathId !== meta.pathId) {
    const newPathObj = nextDoc.objects[requestedPathId];
    if (canUseAsTargetPath(newPathObj)) {
      const oldPathId = meta.pathId;
      meta.pathId = requestedPathId;
      // Avoid distributing the host path onto itself
      if (Array.isArray(options?.sourceObjectIds)) {
        meta.sourceObjectIds = options.sourceObjectIds.filter((sid) => sid && sid !== requestedPathId && nextDoc.objects[sid]);
      } else {
        const nextSources = (meta.sourceObjectIds || []).filter((sid) => sid !== requestedPathId);
        // If old path isn't in sources and the user swapped host directly, keep existing sources cleanly
        if (nextSources.length === 0 && oldPathId && canDistributeOnPath(nextDoc.objects[oldPathId])) {
          nextSources.push(oldPathId);
        }
        meta.sourceObjectIds = nextSources;
      }
    }
  } else if (Array.isArray(options?.sourceObjectIds)) {
    meta.sourceObjectIds = options.sourceObjectIds.filter((sid) => sid && sid !== meta.pathId && nextDoc.objects[sid]);
  }

  // Toggle source visibility if hideSources changed
  if (configPatch?.appearance?.hideSources !== undefined) {
    const hide = Boolean(configPatch.appearance.hideSources);
    (meta.sourceObjectIds || []).forEach((sid) => {
      if (nextDoc.objects[sid]) nextDoc.objects[sid].visible = !hide;
    });
  }

  // Temporarily allow computing even if source is hidden
  const computeDoc = cloneDeep(nextDoc);
  (meta.sourceObjectIds || []).forEach((sid) => {
    if (computeDoc.objects[sid]) computeDoc.objects[sid].visible = true;
  });

  const preview = computeObjectsOnPathPreview(computeDoc, meta.sourceObjectIds, meta.pathId, meta.config);
  if (!preview.ok) {
    meta.brokenReason = preview.reason || 'Referência inválida';
    return nextDoc;
  }
  meta.brokenReason = '';
  meta.totalLength = preview.totalLength;
  meta.usefulLength = preview.usefulLength;
  meta.curvatureWarning = preview.curvatureWarning;

  (g.childIds || []).forEach((cid) => deleteSubtree(nextDoc, cid));
  populateGroupInstances(computeDoc, nextDoc, groupId, preview, meta);
  meta.lastSyncSig = computeOopSyncSignature(nextDoc, g);
  return nextDoc;
}

/**
 * Associatively synchronizes all live Objects on Path groups in `doc` whose target path
 * or source objects changed geometry/appearance. Skips unchanged groups in O(1) via signature check.
 */
export function syncAllObjectsOnPathInDoc(doc) {
  if (!doc?.objects) return 0;
  let updatedCount = 0;

  Object.values(doc.objects).forEach((g) => {
    const meta = g?.objectsOnPathMeta;
    if (!g || g.kind !== 'group' || !meta?.live || meta.associative === false) return;

    const sig = computeOopSyncSignature(doc, g);
    if (sig === meta.lastSyncSig) return;

    const pathObj = doc.objects[meta.pathId];
    if (!pathObj || !canUseAsTargetPath(pathObj)) {
      meta.brokenReason = 'Caminho removido';
      meta.lastSyncSig = sig;
      return;
    }

    const aliveSources = (meta.sourceObjectIds || []).filter((sid) => Boolean(doc.objects[sid]));
    if (aliveSources.length === 0) {
      meta.brokenReason = 'Objeto original removido';
      meta.lastSyncSig = sig;
      return;
    }

    // Use visibility-enabled shallow clones for hidden originals during computation
    const shadowObjs = { ...doc.objects };
    aliveSources.forEach((sid) => {
      if (shadowObjs[sid] && shadowObjs[sid].visible === false) {
        shadowObjs[sid] = { ...shadowObjs[sid], visible: true };
      }
    });
    const shadowDoc = { ...doc, objects: shadowObjs };

    const preview = computeObjectsOnPathPreview(shadowDoc, aliveSources, meta.pathId, meta.config);
    if (!preview.ok) {
      meta.brokenReason = preview.reason || 'Falha ao recalcular distribuição';
      meta.lastSyncSig = sig;
      return;
    }

    meta.brokenReason = '';
    meta.totalLength = preview.totalLength;
    meta.usefulLength = preview.usefulLength;
    meta.curvatureWarning = preview.curvatureWarning;

    (g.childIds || []).forEach((cid) => deleteSubtree(doc, cid));
    populateGroupInstances(shadowDoc, doc, g.id, preview, meta);
    meta.lastSyncSig = computeOopSyncSignature(doc, g);
    updatedCount++;
  });

  return updatedCount;
}

/**
 * Synchronizes a single live Objects on Path group inside a shadow document snapshot
 * (used by the Animator so frames regenerate only affected groups without full-doc cloning).
 */
export function syncObjectsOnPathGroupInShadowDoc(shadowDoc, groupId, { force = false } = {}) {
  const g = shadowDoc?.objects?.[groupId];
  const meta = g?.objectsOnPathMeta;
  if (!g || g.kind !== 'group' || !meta?.live) return false;

  if (!force) {
    if (meta.associative === false) return false;
    const sig = computeOopSyncSignature(shadowDoc, g);
    if (sig === meta.lastSyncSig) return false;
  }

  const pathObj = shadowDoc.objects[meta.pathId];
  if (!pathObj || !canUseAsTargetPath(pathObj)) {
    meta.brokenReason = 'Caminho removido';
    return false;
  }

  const aliveSources = (meta.sourceObjectIds || []).filter((sid) => Boolean(shadowDoc.objects[sid]));
  if (aliveSources.length === 0) {
    meta.brokenReason = 'Objeto original removido';
    return false;
  }

  const srcShadowObjs = { ...shadowDoc.objects };
  aliveSources.forEach((sid) => {
    if (srcShadowObjs[sid] && srcShadowObjs[sid].visible === false) {
      srcShadowObjs[sid] = { ...srcShadowObjs[sid], visible: true };
    }
  });
  const srcShadowDoc = { ...shadowDoc, objects: srcShadowObjs };

  const preview = computeObjectsOnPathPreview(srcShadowDoc, aliveSources, meta.pathId, meta.config);
  if (!preview.ok) {
    meta.brokenReason = preview.reason || 'Falha ao recalcular distribuição';
    return false;
  }

  meta.brokenReason = '';
  meta.totalLength = preview.totalLength;
  meta.usefulLength = preview.usefulLength;
  meta.curvatureWarning = preview.curvatureWarning;

  (g.childIds || []).forEach((cid) => deleteSubtree(shadowDoc, cid));
  populateGroupInstances(srcShadowDoc, shadowDoc, g.id, preview, meta);
  meta.lastSyncSig = computeOopSyncSignature(shadowDoc, g);
  return true;
}

/**
 * Unlinks a single instance out of an Objects on Path group, promoting it to an
 * independent editable object while keeping all remaining instances associative.
 */
export function unlinkObjectsOnPathInstance(doc, groupId, instanceObjId) {
  const grp = doc?.objects?.[groupId];
  const inst = doc?.objects?.[instanceObjId];
  if (!grp?.objectsOnPathMeta?.live || !inst) return doc;
  const nextDoc = cloneDeep(doc);
  const g = nextDoc.objects[groupId];
  const obj = nextDoc.objects[instanceObjId];
  if (!g || !obj) return doc;

  const slotIdx = obj.oopInstanceMeta?.slotIdx;
  g.childIds = (g.childIds || []).filter((cid) => cid !== instanceObjId);

  if (typeof slotIdx === 'number') {
    const set = new Set(g.objectsOnPathMeta.unlinkedSlots || []);
    set.add(slotIdx);
    g.objectsOnPathMeta.unlinkedSlots = Array.from(set).sort((a, b) => a - b);
  }

  delete obj.oopInstanceMeta;
  obj.parentId = g.parentId || null;
  obj.name = `${obj.name || 'Objeto'} (Desvinculado)`;

  const layer = (nextDoc.layers || []).find((l) => l.id === g.layerId) || nextDoc.layers?.[0];
  if (layer && !layer.objectIds.includes(instanceObjId)) {
    const gi = layer.objectIds.indexOf(groupId);
    if (gi >= 0) layer.objectIds.splice(gi + 1, 0, instanceObjId);
    else layer.objectIds.push(instanceObjId);
  }
  g.objectsOnPathMeta.lastSyncSig = computeOopSyncSignature(nextDoc, g);
  return nextDoc;
}

/**
 * Expands an associative Objects on Path group into independent static vector objects.
 */
export function expandObjectsOnPathInDoc(doc, groupId) {
  const grp = doc?.objects?.[groupId];
  if (!grp?.objectsOnPathMeta?.live) return doc;
  const nextDoc = cloneDeep(doc);
  const g = nextDoc.objects[groupId];
  (g.childIds || []).forEach((cid) => {
    const child = nextDoc.objects[cid];
    if (child) delete child.oopInstanceMeta;
  });
  // Restore visibility of original objects if they were hidden
  if (g.objectsOnPathMeta.config?.appearance?.hideSources) {
    (g.objectsOnPathMeta.sourceObjectIds || []).forEach((sid) => {
      if (nextDoc.objects[sid]) nextDoc.objects[sid].visible = true;
    });
  }
  delete g.objectsOnPathMeta;
  g.name = `${g.name.replace(/\s*\(\d+×\)/, '')} (Expandido)`;
  return nextDoc;
}

/**
 * Removes an Objects on Path distribution group (keeping source objects & path safe by default).
 */
export function removeObjectsOnPathInDoc(doc, groupId, { deleteSources = false } = {}) {
  const grp = doc?.objects?.[groupId];
  if (!grp) return doc;
  const nextDoc = cloneDeep(doc);
  const g = nextDoc.objects[groupId];
  const meta = g.objectsOnPathMeta;
  if (meta && !deleteSources && meta.config?.appearance?.hideSources) {
    (meta.sourceObjectIds || []).forEach((sid) => {
      if (nextDoc.objects[sid]) nextDoc.objects[sid].visible = true;
    });
  }
  (nextDoc.layers || []).forEach((l) => {
    l.objectIds = (l.objectIds || []).filter((id) => id !== groupId);
  });
  deleteSubtree(nextDoc, groupId);
  if (deleteSources && meta) {
    (meta.sourceObjectIds || []).forEach((sid) => deleteSubtree(nextDoc, sid));
  }
  return nextDoc;
}

export function findDependentObjectsOnPathIds(doc, changedIds) {
  if (!doc?.objects || !Array.isArray(changedIds) || changedIds.length === 0) return [];
  const changed = new Set(changedIds);
  const expand = (id) => {
    const o = doc.objects[id];
    if (o?.kind === 'group' && Array.isArray(o.childIds)) {
      o.childIds.forEach((cid) => {
        if (!changed.has(cid)) {
          changed.add(cid);
          expand(cid);
        }
      });
    }
  };
  Array.from(changed).forEach(expand);

  return Object.values(doc.objects)
    .filter((o) => {
      const m = o?.objectsOnPathMeta;
      if (!m?.live) return false;
      return changed.has(m.pathId) || (m.sourceObjectIds || []).some((sid) => changed.has(sid));
    })
    .map((o) => o.id);
}

export function clearObjectsOnPathCache(pathObj = null) {
  if (pathObj) arcTableCache.delete(pathObj);
}
