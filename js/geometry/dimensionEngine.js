import { createId } from '../core/id.js';
import { clamp, dist } from './math.js';
import { leafLocalToWorld } from './objectCutterEngine.js';
import { getResolvedSubpaths, shapeToAnchors } from './pathParser.js';

export const DIMENSION_TYPES = [
  { id: 'linear', label: 'Linear', shortLabel: 'Linear', hint: 'Auto H/V/Alinhada' },
  { id: 'horizontal', label: 'Horizontal', shortLabel: 'Horiz.', hint: 'ΔX = |x₂ − x₁|' },
  { id: 'vertical', label: 'Vertical', shortLabel: 'Vert.', hint: 'ΔY = |y₂ − y₁|' },
  { id: 'aligned', label: 'Alinhada', shortLabel: 'Alinh.', hint: 'Distância real' },
  { id: 'angular', label: 'Angular', shortLabel: 'Ângulo', hint: 'Ângulo em graus' },
  { id: 'radius', label: 'Raio', shortLabel: 'Raio', hint: 'R de círculo/arco' },
  { id: 'diameter', label: 'Diâmetro', shortLabel: 'Diâm.', hint: 'Ø = 2r' },
  { id: 'pathLength', label: 'Comprimento', shortLabel: 'Compr.', hint: 'Comprimento total' },
];

export const DIMENSION_UNITS = [
  { id: 'px', label: 'px', factor: 1, defaultPrecision: 1 },
  { id: 'pt', label: 'pt', factor: 72 / 96, defaultPrecision: 1 },
  { id: 'mm', label: 'mm', factor: 25.4 / 96, defaultPrecision: 2 },
  { id: 'cm', label: 'cm', factor: 2.54 / 96, defaultPrecision: 2 },
  { id: 'm', label: 'm', factor: 0.0254 / 96, defaultPrecision: 3 },
  { id: 'in', label: 'in', factor: 1 / 96, defaultPrecision: 2 },
];

export const DIMENSION_ARROW_TYPES = [
  { id: 'arrow', label: 'Seta preenchida' },
  { id: 'openArrow', label: 'Seta aberta' },
  { id: 'tick', label: 'Traço 45°' },
  { id: 'dot', label: 'Ponto' },
  { id: 'none', label: 'Nenhuma' },
];

export const DEFAULT_DIMENSION_MEASUREMENT = {
  unit: 'px',
  precision: 1,
  rounding: 'round', // 'round' | 'floor' | 'ceil'
  decimalSeparator: ',', // ',' | '.'
  showUnit: true,
  showTypePrefix: true,
  prefix: '',
  suffix: '',
  showTolerance: false,
  tolerancePlus: 0,
  toleranceMinus: 0,
  scaleFactor: 1, // e.g., 1 = 1:1, 10 = 1:10 (real = drawn * scaleFactor)
};

export const DEFAULT_DIMENSION_STYLE = {
  stroke: '#38BDF8',
  strokeWidth: 1.25,
  extensionColor: '', // empty = inherit stroke
  extensionGap: 5,
  extensionOvershoot: 6,
  extensionLength: 0, // 0 = auto from offset
  textColor: '#F8FAFC',
  textBg: 'rgba(15, 23, 42, 0.86)',
  showTextBg: true,
  fontSize: 12,
  fontFamily: 'Inter, system-ui, sans-serif',
  arrowType: 'arrow', // 'arrow' | 'openArrow' | 'tick' | 'dot' | 'none'
  arrowSize: 8,
  flipArrows: false,
  textPosition: 'center', // 'center' | 'above' | 'below'
  keepUpright: true,
};

export const DEFAULT_DIMENSION_TOOL_CONFIG = {
  dimensionType: 'linear',
  associative: true,
  angleMode: 'interior', // 'interior' | 'exterior'
  measurement: { ...DEFAULT_DIMENSION_MEASUREMENT },
  style: { ...DEFAULT_DIMENSION_STYLE },
};

// 5-point Gauss-Legendre quadrature nodes and weights on [-1, 1]
const GL5_NODES = [
  0,
  -0.5384693101056831,
  0.5384693101056831,
  -0.906179845938664,
  0.906179845938664,
];
const GL5_WEIGHTS = [
  0.5688888888888889,
  0.4786286704993665,
  0.4786286704993665,
  0.2369268850561891,
  0.2369268850561891,
];

const RAD2DEG = 180 / Math.PI;
const DEG2RAD = Math.PI / 180;

// Selective resolution cache keyed by dimension object identity + signature string
const resolvedDimCache = new WeakMap();

export function getUnitMeta(unitId = 'px') {
  return DIMENSION_UNITS.find((u) => u.id === unitId) || DIMENSION_UNITS[0];
}

export function convertPxToUnit(px, unit = 'px', scaleFactor = 1) {
  const meta = getUnitMeta(unit);
  const scale = Number.isFinite(Number(scaleFactor)) && Number(scaleFactor) > 0 ? Number(scaleFactor) : 1;
  return (Number(px) || 0) * meta.factor * scale;
}

export function convertUnitToPx(value, unit = 'px', scaleFactor = 1) {
  const meta = getUnitMeta(unit);
  const scale = Number.isFinite(Number(scaleFactor)) && Number(scaleFactor) > 0 ? Number(scaleFactor) : 1;
  return (Number(value) || 0) / (meta.factor * scale);
}

function applyRounding(val, precision, mode = 'round') {
  const p = clamp(Math.round(Number(precision) || 0), 0, 4);
  const factor = Math.pow(10, p);
  const scaled = val * factor;
  if (mode === 'floor') return Math.floor(scaled + 1e-12) / factor;
  if (mode === 'ceil') return Math.ceil(scaled - 1e-12) / factor;
  return Math.round(scaled) / factor;
}

export function formatNumericValue(value, precision = 1, rounding = 'round', decimalSeparator = ',') {
  const p = clamp(Math.round(Number(precision) || 0), 0, 4);
  const rounded = applyRounding(Number(value) || 0, p, rounding);
  const raw = rounded.toFixed(p);
  return decimalSeparator === ',' ? raw.replace('.', ',') : raw;
}

/**
 * Formats a measured value in document px (or degrees for angular) strictly for display,
 * without mutating the underlying mathematical value.
 */
export function formatDimensionValue(rawVal, dimensionType = 'linear', measurement = {}) {
  const m = { ...DEFAULT_DIMENSION_MEASUREMENT, ...(measurement || {}) };
  const isAngle = dimensionType === 'angular';
  const precision = clamp(Math.round(Number(m.precision ?? (isAngle ? 1 : 2))), 0, 4);
  const sep = m.decimalSeparator === '.' ? '.' : ',';
  const scaledVal = isAngle
    ? (Number(rawVal) || 0)
    : convertPxToUnit(rawVal, m.unit, m.scaleFactor);

  const numStr = formatNumericValue(scaledVal, precision, m.rounding, sep);
  let tolStr = '';
  if (m.showTolerance) {
    const tp = Math.abs(Number(m.tolerancePlus) || 0);
    const tm = Math.abs(Number(m.toleranceMinus) || 0);
    if (tp > 0 || tm > 0) {
      if (Math.abs(tp - tm) < 1e-9) {
        tolStr = ` ± ${formatNumericValue(tp, precision, m.rounding, sep)}`;
      } else {
        tolStr = ` +${formatNumericValue(tp, precision, m.rounding, sep)}/−${formatNumericValue(tm, precision, m.rounding, sep)}`;
      }
    }
  }

  let autoPrefix = '';
  if (m.showTypePrefix !== false) {
    if (dimensionType === 'radius') autoPrefix = 'R ';
    else if (dimensionType === 'diameter') autoPrefix = 'Ø ';
    else if (dimensionType === 'pathLength') autoPrefix = 'L ';
  }

  const customPrefix = m.prefix ? `${m.prefix}` : '';
  const customSuffix = m.suffix ? `${m.suffix}` : '';
  const unitStr = isAngle
    ? '°'
    : (m.showUnit !== false ? ` ${getUnitMeta(m.unit).label}` : '');

  return `${customPrefix}${autoPrefix}${numStr}${tolStr}${unitStr}${customSuffix}`.trim();
}

/**
 * Derivative magnitude |B'(t)| of a cubic Bézier curve at parameter t in [0, 1].
 */
export function cubicBezierSpeed(p0, p1, p2, p3, t) {
  const mt = 1 - t;
  const dx = 3 * mt * mt * (p1.x - p0.x)
    + 6 * mt * t * (p2.x - p1.x)
    + 3 * t * t * (p3.x - p2.x);
  const dy = 3 * mt * mt * (p1.y - p0.y)
    + 6 * mt * t * (p2.y - p1.y)
    + 3 * t * t * (p3.y - p2.y);
  return Math.hypot(dx, dy);
}

function gl5CubicInterval(p0, p1, p2, p3, a, b) {
  const half = (b - a) * 0.5;
  const mid = (a + b) * 0.5;
  let sum = 0;
  for (let i = 0; i < 5; i++) {
    sum += GL5_WEIGHTS[i] * cubicBezierSpeed(p0, p1, p2, p3, mid + half * GL5_NODES[i]);
  }
  return half * sum;
}

/**
 * Exact cubic Bézier arc length using adaptive 5-point Gauss-Legendre quadrature:
 * L = ∫₀¹ |B'(t)| dt
 */
export function cubicBezierArcLength(p0, p1, p2, p3, tol = 1e-4, maxDepth = 14) {
  if (!p0 || !p3) return 0;
  const c1 = p1 || p0;
  const c2 = p2 || p3;

  // Check if control points lie nearly collinear with chord (straight segment fast path)
  const chord = dist(p0, p3);
  if (chord < 1e-9 && dist(p0, c1) < 1e-9 && dist(c2, p3) < 1e-9) return 0;
  const netPoly = dist(p0, c1) + dist(c1, c2) + dist(c2, p3);
  if (Math.abs(netPoly - chord) <= Math.min(tol * 0.1, 1e-7)) {
    return chord;
  }

  const integrate = (a, b, fullVal, depth) => {
    const mid = (a + b) * 0.5;
    const leftVal = gl5CubicInterval(p0, c1, c2, p3, a, mid);
    const rightVal = gl5CubicInterval(p0, c1, c2, p3, mid, b);
    const err = Math.abs(leftVal + rightVal - fullVal);
    if (depth >= maxDepth || err <= tol) {
      return leftVal + rightVal;
    }
    return integrate(a, mid, leftVal, depth + 1) + integrate(mid, b, rightVal, depth + 1);
  };

  const full = gl5CubicInterval(p0, c1, c2, p3, 0, 1);
  return integrate(0, 1, full, 0);
}

/**
 * Evaluates a point along a cubic Bézier curve (or straight line) at t in [0, 1].
 */
export function evalSegmentPoint(p0, p1, p2, p3, t) {
  const mt = 1 - t;
  const c1 = p1 || p0;
  const c2 = p2 || p3;
  return {
    x: mt * mt * mt * p0.x + 3 * mt * mt * t * c1.x + 3 * mt * t * t * c2.x + t * t * t * p3.x,
    y: mt * mt * mt * p0.y + 3 * mt * mt * t * c1.y + 3 * mt * t * t * c2.y + t * t * t * p3.y,
  };
}

/**
 * Computes exact world-space arc length of a single object (shape, path, compound path, line)
 * respecting rotation, scale, skew, flip, and nested group transforms.
 */
export function computeObjectPathLengthWorld(doc, obj, subpathIdx = null, tol = 1e-4) {
  if (!doc || !obj || (obj.kind !== 'path' && obj.kind !== 'shape')) return 0;
  const subs = obj.kind === 'shape' ? [shapeToAnchors(obj)] : getResolvedSubpaths(obj);
  if (!Array.isArray(subs) || subs.length === 0) return 0;

  const targetSubs = subpathIdx !== null && subs[subpathIdx] ? [subs[subpathIdx]] : subs;
  let total = 0;

  targetSubs.forEach((sp) => {
    const anchors = sp?.anchors;
    if (!Array.isArray(anchors) || anchors.length < 2) return;
    const n = anchors.length;
    const segCount = sp.closed ? n : n - 1;
    for (let i = 0; i < segCount; i++) {
      const a = anchors[i];
      const b = anchors[(i + 1) % n];
      const p0 = leafLocalToWorld(doc, obj, a);
      const p3 = leafLocalToWorld(doc, obj, b);
      if (a.outHandle || b.inHandle) {
        const p1 = a.outHandle ? leafLocalToWorld(doc, obj, a.outHandle) : p0;
        const p2 = b.inHandle ? leafLocalToWorld(doc, obj, b.inHandle) : p3;
        total += cubicBezierArcLength(p0, p1, p2, p3, tol);
      } else {
        total += dist(p0, p3);
      }
    }
  });

  return total;
}

/**
 * Exact angle between vectors (p1 - vertex) and (p2 - vertex):
 * θ = arccos((A · B) / (|A||B|))
 */
export function computeAngleBetweenPoints(vertex, p1, p2, mode = 'interior') {
  const ax = p1.x - vertex.x;
  const ay = p1.y - vertex.y;
  const bx = p2.x - vertex.x;
  const by = p2.y - vertex.y;
  const la = Math.hypot(ax, ay);
  const lb = Math.hypot(bx, by);
  if (la < 1e-6 || lb < 1e-6) {
    return { deg: 0, interiorDeg: 0, startRad: 0, endRad: 0, sweepRad: 0, valid: false };
  }
  const cosVal = clamp((ax * bx + ay * by) / (la * lb), -1, 1);
  const interiorRad = Math.acos(cosVal);
  const interiorDeg = interiorRad * RAD2DEG;

  const ang1 = Math.atan2(ay, ax);
  const ang2 = Math.atan2(by, bx);
  // Directed CCW delta from ang1 to ang2 in [0, 2π)
  let ccwDelta = ang2 - ang1;
  while (ccwDelta < 0) ccwDelta += Math.PI * 2;
  while (ccwDelta >= Math.PI * 2) ccwDelta -= Math.PI * 2;

  const isExterior = mode === 'exterior';
  let startRad = ang1;
  let sweepRad = interiorRad;

  if (ccwDelta <= Math.PI) {
    if (!isExterior) {
      startRad = ang1;
      sweepRad = ccwDelta;
    } else {
      startRad = ang2;
      sweepRad = Math.PI * 2 - ccwDelta;
    }
  } else {
    if (!isExterior) {
      startRad = ang2;
      sweepRad = Math.PI * 2 - ccwDelta;
    } else {
      startRad = ang1;
      sweepRad = ccwDelta;
    }
  }

  return {
    deg: isExterior ? (360 - interiorDeg) : interiorDeg,
    interiorDeg,
    startRad,
    endRad: startRad + sweepRad,
    sweepRad,
    valid: true,
  };
}

/**
 * Fits a circle through 3 points for circular arc recognition.
 */
function fitCircle3Pts(a, b, c) {
  const ax = a.x, ay = a.y;
  const bx = b.x, by = b.y;
  const cx = c.x, cy = c.y;
  const d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
  if (Math.abs(d) < 1e-6) return null;
  const a2 = ax * ax + ay * ay;
  const b2 = bx * bx + by * by;
  const c2 = cx * cx + cy * cy;
  const ux = (a2 * (by - cy) + b2 * (cy - ay) + c2 * (ay - by)) / d;
  const uy = (a2 * (cx - bx) + b2 * (ax - cx) + c2 * (bx - ax)) / d;
  const r = Math.hypot(ax - ux, ay - uy);
  if (!Number.isFinite(r) || r <= 0.1) return null;
  return { center: { x: ux, y: uy }, radius: r };
}

/**
 * Extracts world-space circle, ellipse, or circular arc geometry from an object.
 */
export function extractCircleOrArcInfo(doc, obj, subpathIdx = 0) {
  if (!doc || !obj) return null;

  if (obj.kind === 'shape' && (obj.shapeKind === 'circle' || obj.shapeKind === 'ellipse')) {
    const w = obj.transform.width || 0;
    const h = obj.transform.height || 0;
    const center = leafLocalToWorld(doc, obj, { x: w * 0.5, y: h * 0.5 });
    const ptRight = leafLocalToWorld(doc, obj, { x: w, y: h * 0.5 });
    const ptBottom = leafLocalToWorld(doc, obj, { x: w * 0.5, y: h });
    const rx = dist(center, ptRight);
    const ry = dist(center, ptBottom);
    const isCircle = Math.abs(rx - ry) <= Math.max(0.5, Math.max(rx, ry) * 0.01);
    const r = isCircle ? (rx + ry) * 0.5 : Math.max(rx, ry);
    const axisAng = Math.atan2(ptRight.y - center.y, ptRight.x - center.x);
    return {
      ok: true,
      isCircle,
      isEllipse: !isCircle,
      center,
      radius: r,
      rx,
      ry,
      diameter: r * 2,
      axisAng,
      note: isCircle ? '' : `Elipse (${rx.toFixed(1)}×${ry.toFixed(1)})`,
    };
  }

  // Test curved paths / arcs via 3-point circumcircle verification
  if (obj.kind === 'path') {
    const subs = getResolvedSubpaths(obj);
    const sp = subs[subpathIdx] || subs[0];
    if (!sp?.anchors || sp.anchors.length < 2) return null;
    const samples = [];
    const n = sp.anchors.length;
    const segCount = sp.closed ? n : n - 1;
    for (let i = 0; i < segCount; i++) {
      const a = sp.anchors[i];
      const b = sp.anchors[(i + 1) % n];
      const p0 = leafLocalToWorld(doc, obj, a);
      const p3 = leafLocalToWorld(doc, obj, b);
      const p1 = a.outHandle ? leafLocalToWorld(doc, obj, a.outHandle) : p0;
      const p2 = b.inHandle ? leafLocalToWorld(doc, obj, b.inHandle) : p3;
      samples.push(p0);
      samples.push(evalSegmentPoint(p0, p1, p2, p3, 0.5));
      if (!sp.closed && i === segCount - 1) samples.push(p3);
    }
    if (samples.length < 3) return null;
    const pA = samples[0];
    const pB = samples[Math.floor(samples.length / 3)];
    const pC = samples[Math.floor((samples.length * 2) / 3)];
    const fit = fitCircle3Pts(pA, pB, pC);
    if (!fit) return null;
    let maxErr = 0;
    for (const s of samples) {
      maxErr = Math.max(maxErr, Math.abs(dist(s, fit.center) - fit.radius));
    }
    // Accept as circle/arc if radial error is <= 3% of radius (or <= 2px)
    if (maxErr <= Math.max(2, fit.radius * 0.03)) {
      return {
        ok: true,
        isCircle: Boolean(sp.closed),
        isArc: !sp.closed,
        center: fit.center,
        radius: fit.radius,
        rx: fit.radius,
        ry: fit.radius,
        diameter: fit.radius * 2,
        axisAng: Math.atan2(pA.y - fit.center.y, pA.x - fit.center.x),
        note: sp.closed ? '' : 'Arco circular',
      };
    }
  }

  return null;
}

function getBBoxCornerLocal(obj, corner) {
  const w = obj.transform.width || 0;
  const h = obj.transform.height || 0;
  switch (corner) {
    case 'tl': return { x: 0, y: 0 };
    case 'tr': return { x: w, y: 0 };
    case 'br': return { x: w, y: h };
    case 'bl': return { x: 0, y: h };
    case 'tm': return { x: w * 0.5, y: 0 };
    case 'bm': return { x: w * 0.5, y: h };
    case 'ml': return { x: 0, y: h * 0.5 };
    case 'mr': return { x: w, y: h * 0.5 };
    case 'center': return { x: w * 0.5, y: h * 0.5 };
    default: return { x: w * 0.5, y: h * 0.5 };
  }
}

/**
 * Resolves a single associative reference to a world-space point { pt, valid, reason }.
 */
export function resolveReferencePoint(doc, ref) {
  if (!ref) return { pt: { x: 0, y: 0 }, valid: false, reason: 'Referência ausente' };

  if (ref.kind === 'point') {
    return { pt: { x: Number(ref.x) || 0, y: Number(ref.y) || 0 }, valid: true, reason: '' };
  }

  const fallback = ref.fallback
    ? { x: Number(ref.fallback.x) || 0, y: Number(ref.fallback.y) || 0 }
    : { x: Number(ref.x) || 0, y: Number(ref.y) || 0 };

  const obj = doc?.objects?.[ref.objectId];
  if (!obj) {
    return { pt: fallback, valid: false, reason: 'Objeto removido' };
  }

  if (ref.kind === 'bboxCorner') {
    const pt = leafLocalToWorld(doc, obj, getBBoxCornerLocal(obj, ref.corner));
    return { pt, valid: true, reason: '' };
  }

  if (ref.kind === 'anchor') {
    if (obj.kind === 'path') {
      const subs = getResolvedSubpaths(obj);
      const sp = subs[ref.subpathIdx ?? 0];
      if (!sp?.anchors) {
        return { pt: fallback, valid: false, reason: 'Subcaminho removido' };
      }
      const anchor = sp.anchors.find((a) => a.id === ref.anchorId);
      if (!anchor) {
        return { pt: fallback, valid: false, reason: 'Vértice removido' };
      }
      return { pt: leafLocalToWorld(doc, obj, anchor), valid: true, reason: '' };
    }
    if (obj.kind === 'shape') {
      const sp = shapeToAnchors(obj);
      const anchor = sp?.anchors?.find((a) => a.id === ref.anchorId)
        || (typeof ref.anchorIdx === 'number' ? sp?.anchors?.[ref.anchorIdx] : null);
      if (anchor) {
        return { pt: leafLocalToWorld(doc, obj, anchor), valid: true, reason: '' };
      }
      return { pt: fallback, valid: false, reason: 'Vértice removido' };
    }
  }

  if (ref.kind === 'curveParam') {
    const subs = obj.kind === 'shape' ? [shapeToAnchors(obj)] : getResolvedSubpaths(obj);
    const sp = subs[ref.subpathIdx ?? 0];
    const n = sp?.anchors?.length || 0;
    if (n < 2) return { pt: fallback, valid: false, reason: 'Curva removida' };
    const idx = clamp(ref.segIdx ?? 0, 0, sp.closed ? n - 1 : n - 2);
    const a = sp.anchors[idx];
    const b = sp.anchors[(idx + 1) % n];
    const p0 = leafLocalToWorld(doc, obj, a);
    const p3 = leafLocalToWorld(doc, obj, b);
    const p1 = a.outHandle ? leafLocalToWorld(doc, obj, a.outHandle) : p0;
    const p2 = b.inHandle ? leafLocalToWorld(doc, obj, b.inHandle) : p3;
    return { pt: evalSegmentPoint(p0, p1, p2, p3, clamp(Number(ref.t ?? 0.5), 0, 1)), valid: true, reason: '' };
  }

  return { pt: fallback, valid: false, reason: 'Tipo de referência inválido' };
}

function resolveSegmentWorld(doc, segRef) {
  const obj = doc?.objects?.[segRef?.objectId];
  if (!obj) {
    return {
      valid: false,
      reason: 'Objeto removido',
      p0: segRef?.p0Fallback || { x: 0, y: 0 },
      p1: segRef?.p1Fallback || { x: 10, y: 0 },
    };
  }
  const subs = obj.kind === 'shape' ? [shapeToAnchors(obj)] : getResolvedSubpaths(obj);
  const sp = subs[segRef.subpathIdx ?? 0];
  const n = sp?.anchors?.length || 0;
  if (n < 2 || segRef.segIdx >= (sp.closed ? n : n - 1)) {
    return {
      valid: false,
      reason: 'Segmento removido',
      p0: segRef?.p0Fallback || { x: 0, y: 0 },
      p1: segRef?.p1Fallback || { x: 10, y: 0 },
    };
  }
  const a = sp.anchors[segRef.segIdx];
  const b = sp.anchors[(segRef.segIdx + 1) % n];
  return {
    valid: true,
    reason: '',
    p0: leafLocalToWorld(doc, obj, a),
    p1: leafLocalToWorld(doc, obj, b),
  };
}

function lineIntersection(a1, a2, b1, b2) {
  const dax = a2.x - a1.x, day = a2.y - a1.y;
  const dbx = b2.x - b1.x, dby = b2.y - b1.y;
  const denom = dax * dby - day * dbx;
  if (Math.abs(denom) < 1e-6) return null;
  const t = ((b1.x - a1.x) * dby - (b1.y - a1.y) * dbx) / denom;
  return { x: a1.x + t * dax, y: a1.y + t * day };
}

function computeAncestorChainSignature(doc, obj) {
  if (!obj) return 'null';
  const parts = [];
  let curr = obj;
  let guard = 0;
  while (curr && guard++ < 16) {
    const tr = curr.transform || {};
    parts.push(`${curr.id}:${tr.x ?? 0},${tr.y ?? 0},${tr.width ?? 0},${tr.height ?? 0},${tr.rotation ?? 0},${tr.skewX ?? 0},${tr.skewY ?? 0},${tr.scaleX ?? 1},${tr.scaleY ?? 1},${tr.flipX ? 1 : 0},${tr.flipY ? 1 : 0}`);
    curr = curr.parentId ? doc.objects?.[curr.parentId] : null;
  }
  return parts.join('^');
}

function buildDimensionCacheSignature(doc, dimObj) {
  const refs = dimObj.references || {};
  const refIds = new Set();
  ['start', 'end', 'vertex', 'object', 'segA', 'segB'].forEach((k) => {
    if (refs[k]?.objectId) refIds.add(refs[k].objectId);
  });
  const objSigs = Array.from(refIds).sort().map((oid) => {
    const o = doc?.objects?.[oid];
    if (!o) return `${oid}:MISSING`;
    const subLen = o.kind === 'path'
      ? JSON.stringify(o.subpaths || o.anchors || [])
      : `${o.shapeKind}:${o.cornerRadius ?? 0}:${o.pointsCount ?? 0}`;
    return `${computeAncestorChainSignature(doc, o)}|${subLen}`;
  });
  return JSON.stringify([
    dimObj.dimensionType,
    dimObj.associative !== false,
    dimObj.placement,
    dimObj.measurement,
    dimObj.style,
    refs,
    objSigs,
  ]);
}

function computeBBoxFromPoints(pts, pad = 16) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  pts.forEach((p) => {
    if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) return;
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x);
    maxY = Math.max(maxY, p.y);
  });
  if (!Number.isFinite(minX)) return { x: 0, y: 0, width: 40, height: 24, minX: 0, minY: 0, maxX: 40, maxY: 24 };
  const bx = minX - pad;
  const by = minY - pad;
  const bw = Math.max(12, maxX - minX + pad * 2);
  const bh = Math.max(12, maxY - minY + pad * 2);
  return { x: bx, y: by, width: bw, height: bh, minX: bx, minY: by, maxX: bx + bw, maxY: by + bh };
}

/**
 * Resolves a dimension object into exact world-space geometry, value, formatted text,
 * and reference validity status — with selective caching for performance.
 */
export function resolveDimensionGeometry(doc, dimObj) {
  if (!dimObj || dimObj.kind !== 'dimension') return null;

  const sig = buildDimensionCacheSignature(doc, dimObj);
  const cached = resolvedDimCache.get(dimObj);
  if (cached && cached.sig === sig && cached.docObjectsRef === doc?.objects) {
    return cached.result;
  }

  const dimType = dimObj.dimensionType || 'linear';
  const refs = dimObj.references || {};
  const placement = dimObj.placement || {};
  const style = { ...DEFAULT_DIMENSION_STYLE, ...(dimObj.style || {}) };
  const measurement = { ...DEFAULT_DIMENSION_MEASUREMENT, ...(dimObj.measurement || {}) };
  const offset = Number(placement.offset ?? 32);
  const textOffsetX = Number(placement.textOffsetX ?? 0);
  const textOffsetY = Number(placement.textOffsetY ?? 0);
  const associative = dimObj.associative !== false;
  const extGap = Math.max(0, Number(style.extensionGap ?? 5));
  const extOver = Math.max(0, Number(style.extensionOvershoot ?? 6));
  const fixedExtLen = Math.max(0, Number(style.extensionLength ?? 0));

  let result = null;

  // --- LINEAR / HORIZONTAL / VERTICAL / ALIGNED ---
  if (dimType === 'linear' || dimType === 'horizontal' || dimType === 'vertical' || dimType === 'aligned') {
    const r1 = associative
      ? resolveReferencePoint(doc, refs.start)
      : { pt: refs.start?.fallback || refs.start || { x: 0, y: 0 }, valid: true, reason: '' };
    const r2 = associative
      ? resolveReferencePoint(doc, refs.end)
      : { pt: refs.end?.fallback || refs.end || { x: 100, y: 0 }, valid: true, reason: '' };

    const p1 = r1.pt;
    const p2 = r2.pt;
    const invalid = associative && (!r1.valid || !r2.valid);
    const invalidReason = [!r1.valid ? r1.reason : '', !r2.valid ? r2.reason : ''].filter(Boolean).join(' / ');

    // Resolve effective orientation when type === 'linear'
    let mode = dimType;
    if (mode === 'linear') {
      if (placement.orientation === 'horizontal' || placement.orientation === 'vertical' || placement.orientation === 'aligned') {
        mode = placement.orientation;
      } else {
        const dx = Math.abs(p2.x - p1.x);
        const dy = Math.abs(p2.y - p1.y);
        if (dx > dy * 2.2) mode = 'horizontal';
        else if (dy > dx * 2.2) mode = 'vertical';
        else mode = 'aligned';
      }
    }

    let d1, d2, valuePx, extLines, textBase, textAngleDeg = 0;

    if (mode === 'horizontal') {
      valuePx = Math.abs(p2.x - p1.x);
      const baseY = offset >= 0 ? Math.min(p1.y, p2.y) - offset : Math.max(p1.y, p2.y) - offset;
      const yLine = Number.isFinite(placement.linePos) ? placement.linePos : baseY;
      d1 = { x: p1.x, y: yLine };
      d2 = { x: p2.x, y: yLine };
      const s1 = yLine >= p1.y ? 1 : -1;
      const s2 = yLine >= p2.y ? 1 : -1;
      const e1Start = fixedExtLen > 0 ? yLine - s1 * fixedExtLen : p1.y + s1 * extGap;
      const e2Start = fixedExtLen > 0 ? yLine - s2 * fixedExtLen : p2.y + s2 * extGap;
      extLines = [
        { p0: { x: p1.x, y: e1Start }, p1: { x: p1.x, y: yLine + s1 * extOver } },
        { p0: { x: p2.x, y: e2Start }, p1: { x: p2.x, y: yLine + s2 * extOver } },
      ];
      textBase = { x: (d1.x + d2.x) * 0.5, y: yLine };
      textAngleDeg = 0;
    } else if (mode === 'vertical') {
      valuePx = Math.abs(p2.y - p1.y);
      const baseX = offset >= 0 ? Math.min(p1.x, p2.x) - offset : Math.max(p1.x, p2.x) - offset;
      const xLine = Number.isFinite(placement.linePos) ? placement.linePos : baseX;
      d1 = { x: xLine, y: p1.y };
      d2 = { x: xLine, y: p2.y };
      const s1 = xLine >= p1.x ? 1 : -1;
      const s2 = xLine >= p2.x ? 1 : -1;
      const e1Start = fixedExtLen > 0 ? xLine - s1 * fixedExtLen : p1.x + s1 * extGap;
      const e2Start = fixedExtLen > 0 ? xLine - s2 * fixedExtLen : p2.x + s2 * extGap;
      extLines = [
        { p0: { x: e1Start, y: p1.y }, p1: { x: xLine + s1 * extOver, y: p1.y } },
        { p0: { x: e2Start, y: p2.y }, p1: { x: xLine + s2 * extOver, y: p2.y } },
      ];
      textBase = { x: xLine, y: (d1.y + d2.y) * 0.5 };
      textAngleDeg = -90;
    } else {
      const dx = p2.x - p1.x;
      const dy = p2.y - p1.y;
      valuePx = Math.hypot(dx, dy);
      const len = valuePx > 1e-6 ? valuePx : 1;
      const ux = dx / len;
      const uy = dy / len;
      // Normal pointing "up/left" relative to p1->p2
      const nx = uy;
      const ny = -ux;
      d1 = { x: p1.x + nx * offset, y: p1.y + ny * offset };
      d2 = { x: p2.x + nx * offset, y: p2.y + ny * offset };
      const dirSign = offset >= 0 ? 1 : -1;
      const sStart = fixedExtLen > 0 ? Math.abs(offset) - fixedExtLen : extGap;
      extLines = [
        {
          p0: { x: p1.x + nx * dirSign * sStart, y: p1.y + ny * dirSign * sStart },
          p1: { x: d1.x + nx * dirSign * extOver, y: d1.y + ny * dirSign * extOver },
        },
        {
          p0: { x: p2.x + nx * dirSign * sStart, y: p2.y + ny * dirSign * sStart },
          p1: { x: d2.x + nx * dirSign * extOver, y: d2.y + ny * dirSign * extOver },
        },
      ];
      textBase = { x: (d1.x + d2.x) * 0.5, y: (d1.y + d2.y) * 0.5 };
      textAngleDeg = Math.atan2(dy, dx) * RAD2DEG;
    }

    if (style.keepUpright !== false && (textAngleDeg > 90 || textAngleDeg < -90)) {
      textAngleDeg += 180;
    }

    const textPos = { x: textBase.x + textOffsetX, y: textBase.y + textOffsetY };
    const formattedText = formatDimensionValue(valuePx, mode, measurement);
    const bbox = computeBBoxFromPoints([p1, p2, d1, d2, textPos, ...extLines.flatMap((l) => [l.p0, l.p1])], Math.max(16, style.fontSize * 1.4));

    result = {
      ok: true,
      invalid,
      invalidReason,
      dimensionType: mode,
      valuePx,
      formattedText,
      p1,
      p2,
      d1,
      d2,
      extLines,
      textPos,
      textAngleDeg,
      arcData: null,
      bbox,
    };
  }

  // --- ANGULAR ---
  else if (dimType === 'angular') {
    let vertex, p1, p2;
    let invalid = false;
    let invalidReason = '';

    if (refs.segA && refs.segB) {
      const sA = resolveSegmentWorld(doc, refs.segA);
      const sB = resolveSegmentWorld(doc, refs.segB);
      if (associative && (!sA.valid || !sB.valid)) {
        invalid = true;
        invalidReason = [sA.reason, sB.reason].filter(Boolean).join(' / ');
      }
      const inter = lineIntersection(sA.p0, sA.p1, sB.p0, sB.p1);
      vertex = inter || sA.p0;
      p1 = dist(sA.p1, vertex) >= dist(sA.p0, vertex) ? sA.p1 : sA.p0;
      p2 = dist(sB.p1, vertex) >= dist(sB.p0, vertex) ? sB.p1 : sB.p0;
    } else {
      const rv = associative ? resolveReferencePoint(doc, refs.vertex) : { pt: refs.vertex?.fallback || refs.vertex || { x: 0, y: 0 }, valid: true };
      const r1 = associative ? resolveReferencePoint(doc, refs.start) : { pt: refs.start?.fallback || refs.start || { x: 50, y: 0 }, valid: true };
      const r2 = associative ? resolveReferencePoint(doc, refs.end) : { pt: refs.end?.fallback || refs.end || { x: 0, y: 50 }, valid: true };
      vertex = rv.pt;
      p1 = r1.pt;
      p2 = r2.pt;
      invalid = associative && (!rv.valid || !r1.valid || !r2.valid);
      invalidReason = [!rv.valid ? rv.reason : '', !r1.valid ? r1.reason : '', !r2.valid ? r2.reason : ''].filter(Boolean).join(' / ');
    }

    const angleMode = placement.angleMode === 'exterior' ? 'exterior' : 'interior';
    const ang = computeAngleBetweenPoints(vertex, p1, p2, angleMode);
    const arcRadius = Math.max(18, Math.abs(Number(placement.offset ?? 42)));

    const arcStart = { x: vertex.x + Math.cos(ang.startRad) * arcRadius, y: vertex.y + Math.sin(ang.startRad) * arcRadius };
    const arcEnd = { x: vertex.x + Math.cos(ang.endRad) * arcRadius, y: vertex.y + Math.sin(ang.endRad) * arcRadius };
    const midRad = ang.startRad + ang.sweepRad * 0.5;
    const textDist = arcRadius + (style.textPosition === 'above' ? 12 : style.textPosition === 'below' ? -12 : 0);
    const textPos = {
      x: vertex.x + Math.cos(midRad) * textDist + textOffsetX,
      y: vertex.y + Math.sin(midRad) * textDist + textOffsetY,
    };

    const largeArcFlag = ang.sweepRad > Math.PI ? 1 : 0;
    const arcPathD = `M ${arcStart.x.toFixed(2)} ${arcStart.y.toFixed(2)} A ${arcRadius.toFixed(2)} ${arcRadius.toFixed(2)} 0 ${largeArcFlag} 1 ${arcEnd.x.toFixed(2)} ${arcEnd.y.toFixed(2)}`;

    const extLines = [
      { p0: vertex, p1: { x: vertex.x + Math.cos(ang.startRad) * (arcRadius + extOver), y: vertex.y + Math.sin(ang.startRad) * (arcRadius + extOver) } },
      { p0: vertex, p1: { x: vertex.x + Math.cos(ang.endRad) * (arcRadius + extOver), y: vertex.y + Math.sin(ang.endRad) * (arcRadius + extOver) } },
    ];

    const formattedText = formatDimensionValue(ang.deg, 'angular', measurement);
    const bbox = computeBBoxFromPoints([vertex, arcStart, arcEnd, textPos, ...extLines.flatMap((l) => [l.p0, l.p1])], 18);

    result = {
      ok: true,
      invalid,
      invalidReason,
      dimensionType: 'angular',
      valuePx: ang.deg,
      valueDeg: ang.deg,
      formattedText,
      vertex,
      p1,
      p2,
      d1: arcStart,
      d2: arcEnd,
      extLines,
      textPos,
      textAngleDeg: 0,
      arcData: {
        center: vertex,
        radius: arcRadius,
        startRad: ang.startRad,
        endRad: ang.endRad,
        sweepRad: ang.sweepRad,
        largeArcFlag,
        pathD: arcPathD,
      },
      bbox,
    };
  }

  // --- RADIUS / DIAMETER ---
  else if (dimType === 'radius' || dimType === 'diameter') {
    const objRef = refs.object || {};
    const targetObj = doc?.objects?.[objRef.objectId];
    let info = targetObj ? extractCircleOrArcInfo(doc, targetObj, objRef.subpathIdx ?? 0) : null;
    let invalid = false;
    let invalidReason = '';

    if (!info && objRef.fallbackCircle) {
      info = { ...objRef.fallbackCircle, ok: true };
      invalid = associative;
      invalidReason = targetObj ? 'Geometria não circular' : 'Objeto removido';
    } else if (!info) {
      info = { ok: false, center: { x: 0, y: 0 }, radius: 40, diameter: 80, axisAng: 0 };
      invalid = true;
      invalidReason = targetObj ? 'Geometria não circular' : 'Objeto removido';
    }

    const angleRad = Number.isFinite(placement.angleRad) ? placement.angleRad : (-Math.PI / 4);
    const cos = Math.cos(angleRad);
    const sin = Math.sin(angleRad);
    const c = info.center;
    const r = info.isEllipse
      ? (info.rx * info.ry) / Math.max(1e-6, Math.hypot(info.ry * Math.cos(angleRad - info.axisAng), info.rx * Math.sin(angleRad - info.axisAng)))
      : info.radius;

    const pRim = { x: c.x + cos * r, y: c.y + sin * r };
    const pOpp = { x: c.x - cos * r, y: c.y - sin * r };
    const d1 = dimType === 'diameter' ? pOpp : c;
    const d2 = pRim;
    const leaderExtra = Number(placement.offset ?? 24);
    const textAnchor = { x: pRim.x + cos * Math.max(0, leaderExtra), y: pRim.y + sin * Math.max(0, leaderExtra) };
    const textPos = {
      x: (leaderExtra >= 16 ? textAnchor.x : (d1.x + d2.x) * 0.5) + textOffsetX,
      y: (leaderExtra >= 16 ? textAnchor.y : (d1.y + d2.y) * 0.5) + textOffsetY,
    };
    const extLines = leaderExtra >= 16
      ? [{ p0: pRim, p1: textAnchor }]
      : [];

    const valuePx = dimType === 'diameter' ? r * 2 : r;
    const formattedText = formatDimensionValue(valuePx, dimType, measurement);
    const bbox = computeBBoxFromPoints([c, d1, d2, textPos, ...extLines.flatMap((l) => [l.p0, l.p1])], 18);

    result = {
      ok: true,
      invalid,
      invalidReason,
      dimensionType: dimType,
      valuePx,
      formattedText,
      center: c,
      p1: d1,
      p2: d2,
      d1,
      d2,
      extLines,
      textPos,
      textAngleDeg: 0,
      arcData: null,
      bbox,
    };
  }

  // --- PATH LENGTH ---
  else if (dimType === 'pathLength') {
    const objRef = refs.object || {};
    const targetObj = doc?.objects?.[objRef.objectId];
    let valuePx = 0;
    let invalid = false;
    let invalidReason = '';
    let anchorPt = objRef.fallbackCenter || { x: 0, y: 0 };

    if (targetObj && (targetObj.kind === 'path' || targetObj.kind === 'shape')) {
      valuePx = computeObjectPathLengthWorld(doc, targetObj, objRef.subpathIdx ?? null);
      const w = targetObj.transform.width || 0;
      const h = targetObj.transform.height || 0;
      anchorPt = leafLocalToWorld(doc, targetObj, { x: w * 0.5, y: 0 });
    } else {
      valuePx = Number(objRef.fallbackLength ?? 0);
      invalid = associative;
      invalidReason = targetObj ? 'Objeto inválido' : 'Objeto removido';
    }

    const leaderY = anchorPt.y - offset;
    const d2 = { x: anchorPt.x + textOffsetX, y: leaderY + textOffsetY };
    const extLines = [{ p0: anchorPt, p1: d2 }];
    const formattedText = formatDimensionValue(valuePx, 'pathLength', measurement);
    const bbox = computeBBoxFromPoints([anchorPt, d2], 24);

    result = {
      ok: true,
      invalid,
      invalidReason,
      dimensionType: 'pathLength',
      valuePx,
      formattedText,
      p1: anchorPt,
      p2: d2,
      d1: anchorPt,
      d2,
      extLines,
      textPos: d2,
      textAngleDeg: 0,
      arcData: null,
      bbox,
    };
  }

  resolvedDimCache.set(dimObj, { sig, docObjectsRef: doc?.objects, result });
  return result;
}

/**
 * Finds the best associative snap reference point near `worldPt` within `radius`.
 * Priority: anchor/vertex -> circle center -> bbox corners/midpoints -> curve param -> free point.
 */
export function findClosestDimensionReference(doc, worldPt, radius = 16, opts = {}) {
  if (!doc || !worldPt) return { kind: 'point', x: worldPt?.x || 0, y: worldPt?.y || 0, snapType: 'free', snapPt: { x: worldPt?.x || 0, y: worldPt?.y || 0 } };
  const maxD = Math.max(4, Number(radius) || 16);
  let best = null;

  const tryCand = (pt, ref, priority, snapType) => {
    const d = dist(worldPt, pt);
    if (d <= maxD) {
      const score = d + priority * 2.5;
      if (!best || score < best.score) {
        best = { score, d, ref: { ...ref, fallback: { x: pt.x, y: pt.y } }, snapType, snapPt: { x: pt.x, y: pt.y } };
      }
    }
  };

  Object.values(doc.objects || {}).forEach((obj) => {
    if (!obj || !obj.visible || obj.kind === 'dimension' || obj.kind === 'light') return;
    if (opts.artboardId && obj.artboardId && obj.artboardId !== opts.artboardId) return;

    if (obj.kind === 'path') {
      const subs = getResolvedSubpaths(obj);
      subs.forEach((sp, sIdx) => {
        (sp.anchors || []).forEach((a, aIdx) => {
          const wp = leafLocalToWorld(doc, obj, a);
          tryCand(wp, { kind: 'anchor', objectId: obj.id, subpathIdx: sIdx, anchorId: a.id, anchorIdx: aIdx }, 0, 'vertex');
        });
      });
    } else if (obj.kind === 'shape') {
      if (obj.shapeKind === 'circle' || obj.shapeKind === 'ellipse') {
        const c = leafLocalToWorld(doc, obj, getBBoxCornerLocal(obj, 'center'));
        tryCand(c, { kind: 'bboxCorner', objectId: obj.id, corner: 'center' }, 0.2, 'center');
      }
      ['tl', 'tr', 'br', 'bl', 'tm', 'bm', 'ml', 'mr'].forEach((corner) => {
        const wp = leafLocalToWorld(doc, obj, getBBoxCornerLocal(obj, corner));
        tryCand(wp, { kind: 'bboxCorner', objectId: obj.id, corner }, corner.length === 2 && !['tm', 'bm', 'ml', 'mr'].includes(corner) ? 0.5 : 1.0, 'corner');
      });
    }
  });

  if (best) return { ...best.ref, snapType: best.snapType, snapPt: best.snapPt };
  return { kind: 'point', x: worldPt.x, y: worldPt.y, fallback: { x: worldPt.x, y: worldPt.y }, snapType: 'free', snapPt: { x: worldPt.x, y: worldPt.y } };
}

/**
 * Finds closest vector segment (for angular dimensioning between two line segments).
 */
export function findClosestVectorSegment(doc, worldPt, radius = 18) {
  if (!doc || !worldPt) return null;
  let best = null;
  Object.values(doc.objects || {}).forEach((obj) => {
    if (!obj || !obj.visible || (obj.kind !== 'path' && obj.kind !== 'shape')) return;
    const subs = obj.kind === 'shape' ? [shapeToAnchors(obj)] : getResolvedSubpaths(obj);
    subs.forEach((sp, sIdx) => {
      const anchors = sp.anchors || [];
      const n = anchors.length;
      if (n < 2) return;
      const count = sp.closed ? n : n - 1;
      for (let i = 0; i < count; i++) {
        const p0 = leafLocalToWorld(doc, obj, anchors[i]);
        const p1 = leafLocalToWorld(doc, obj, anchors[(i + 1) % n]);
        const dx = p1.x - p0.x, dy = p1.y - p0.y;
        const l2 = dx * dx + dy * dy;
        const t = l2 > 1e-6 ? clamp(((worldPt.x - p0.x) * dx + (worldPt.y - p0.y) * dy) / l2, 0, 1) : 0;
        const proj = { x: p0.x + dx * t, y: p0.y + dy * t };
        const d = dist(worldPt, proj);
        if (d <= radius && (!best || d < best.d)) {
          best = {
            d,
            p0,
            p1,
            ref: { kind: 'segment', objectId: obj.id, subpathIdx: sIdx, segIdx: i, p0Fallback: p0, p1Fallback: p1 },
          };
        }
      }
    });
  });
  return best;
}

/**
 * Creates a real associative `kind: 'dimension'` document object.
 */
export function createDimensionObject(options = {}) {
  const {
    id = createId('dim'),
    dimensionType = 'linear',
    references = {},
    placement = {},
    measurement = {},
    style = {},
    associative = true,
    artboardId = null,
    layerId = null,
    name = '',
    doc = null,
  } = options;

  const typeMeta = DIMENSION_TYPES.find((t) => t.id === dimensionType) || DIMENSION_TYPES[0];
  const obj = {
    id,
    kind: 'dimension',
    type: 'dimension',
    name: name || `Cota ${typeMeta.label}`,
    dimensionType,
    associative: associative !== false,
    references,
    placement: {
      offset: 32,
      textOffsetX: 0,
      textOffsetY: 0,
      angleMode: 'interior',
      ...placement,
    },
    measurement: {
      ...DEFAULT_DIMENSION_MEASUREMENT,
      ...measurement,
    },
    style: {
      ...DEFAULT_DIMENSION_STYLE,
      ...style,
    },
    transform: {
      x: 0,
      y: 0,
      width: 100,
      height: 40,
      rotation: 0,
      skewX: 0,
      skewY: 0,
      flipX: false,
      flipY: false,
      pivotX: 0.5,
      pivotY: 0.5,
    },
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
    parentId: null,
    artboardId,
    layerId,
    fill: { type: 'none', color: 'none', opacity: 0 },
    stroke: { type: 'solid', color: style.stroke || DEFAULT_DIMENSION_STYLE.stroke, width: style.strokeWidth ?? DEFAULT_DIMENSION_STYLE.strokeWidth, opacity: 1 },
    effects: [],
  };

  if (doc) syncDimensionBBox(doc, obj);
  return obj;
}

/**
 * Syncs `dimObj.transform` tightly to its resolved world bounding box so selection,
 * marquee, and hit-testing work natively across the editor.
 */
export function syncDimensionBBox(doc, dimObj) {
  if (!dimObj || dimObj.kind !== 'dimension') return dimObj;
  const res = resolveDimensionGeometry(doc, dimObj);
  if (res?.bbox) {
    dimObj.transform = {
      ...(dimObj.transform || {}),
      x: res.bbox.x,
      y: res.bbox.y,
      width: res.bbox.width,
      height: res.bbox.height,
      rotation: 0,
      skewX: 0,
      skewY: 0,
      flipX: false,
      flipY: false,
      pivotX: 0.5,
      pivotY: 0.5,
    };
  }
  return dimObj;
}

/**
 * Re-links a broken dimension reference to a new target object/point cleanly.
 */
export function relinkDimensionReference(doc, dimObj, slot, newRef) {
  if (!dimObj || dimObj.kind !== 'dimension' || !slot || !newRef) return dimObj;
  dimObj.references = {
    ...(dimObj.references || {}),
    [slot]: newRef,
  };
  dimObj.associative = true;
  resolvedDimCache.delete(dimObj);
  syncDimensionBBox(doc, dimObj);
  return dimObj;
}

/**
 * Collects all dimension IDs whose references include any object in `changedIds`.
 */
export function findDependentDimensionIds(doc, changedIds) {
  if (!doc || !changedIds || changedIds.length === 0) return [];
  const changedSet = new Set(changedIds);
  // Include descendants of moved/transformed groups!
  const expandGroup = (gid) => {
    const g = doc.objects?.[gid];
    if (g?.kind === 'group' && Array.isArray(g.childIds)) {
      g.childIds.forEach((cid) => {
        if (!changedSet.has(cid)) {
          changedSet.add(cid);
          expandGroup(cid);
        }
      });
    }
  };
  Array.from(changedSet).forEach(expandGroup);

  const dims = [];
  Object.values(doc.objects || {}).forEach((o) => {
    if (!o || o.kind !== 'dimension') return;
    const refs = o.references || {};
    const hit = ['start', 'end', 'vertex', 'object', 'segA', 'segB'].some(
      (k) => refs[k]?.objectId && changedSet.has(refs[k].objectId)
    );
    if (hit) dims.push(o.id);
  });
  return dims;
}

export function clearDimensionCache(dimObj = null) {
  if (dimObj) resolvedDimCache.delete(dimObj);
}
