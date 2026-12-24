import { createId } from '../core/id.js';
import { cloneDeep } from '../core/objectManager.js';
import { getEffectiveObjectLock, isObjectCanvasSelectable } from '../layers/layerEngine.js';
import { clamp, dist } from './math.js';
import { localToWorld, normalizePathObjectWorld, worldToLocal } from './nodeEngine.js';
import {
  booleanWorldShapes,
  extractWorldLoopsFromLeaf,
  hasVisibleFill,
  resolveNonZeroUnion,
  shapeFromLoops,
  worldLoopsToPathObject,
} from './objectCutterEngine.js';
import { applySubpathsToObject, getResolvedSubpaths, shapeToAnchors } from './pathParser.js';

export const PATH_ERASER_DEFAULT_CONFIG = {
  radius: 18,
  hardness: 'hard', // 'hard' | 'soft'
  mode: 'auto', // 'auto' | 'segment' | 'area'
  splitIntoObjects: true,
  simplifyTolerance: 0.9,
};

const KAPPA = 0.5522847498307936;

function evalCubic(p0, c1, c2, p3, t) {
  const mt = 1 - t;
  const mt2 = mt * mt;
  const t2 = t * t;
  return {
    x: mt2 * mt * p0.x + 3 * mt2 * t * c1.x + 3 * mt * t2 * c2.x + t2 * t * p3.x,
    y: mt2 * mt * p0.y + 3 * mt2 * t * c1.y + 3 * mt * t2 * c2.y + t2 * t * p3.y,
  };
}

function pointToSegmentDist(p, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  if (len2 < 1e-8) return dist(p, a);
  const t = clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / len2, 0, 1);
  return Math.hypot(p.x - (a.x + dx * t), p.y - (a.y + dy * t));
}

function distanceToEraserStroke(pt, strokePts) {
  if (!strokePts || strokePts.length === 0) return Infinity;
  if (strokePts.length === 1) return dist(pt, strokePts[0]);
  let minD = Infinity;
  for (let i = 0; i < strokePts.length - 1; i++) {
    const d = pointToSegmentDist(pt, strokePts[i], strokePts[i + 1]);
    if (d < minD) minD = d;
  }
  return minD;
}

/**
 * Exact intersection parameter t in (0, 1) between line segment a->b and c->d.
 */
function segSegHitT(a, b, c, d) {
  const dax = b.x - a.x;
  const day = b.y - a.y;
  const dcx = d.x - c.x;
  const dcy = d.y - c.y;
  const denom = dax * dcy - day * dcx;
  if (Math.abs(denom) < 1e-9) return null;
  const dx = c.x - a.x;
  const dy = c.y - a.y;
  const ta = (dx * dcy - dy * dcx) / denom;
  const tc = (dx * day - dy * dax) / denom;
  if (ta > 0.0005 && ta < 0.9995 && tc >= -0.0005 && tc <= 1.0005) {
    return ta;
  }
  return null;
}

/**
 * Computes exact circle-segment intersection parameters t in (0, 1)
 * for a line segment a->b and circle centered at c with radius r.
 */
function lineCircleHitTs(a, b, c, r) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const fx = a.x - c.x;
  const fy = a.y - c.y;
  const A = dx * dx + dy * dy;
  if (A < 1e-8) return [];
  const B = 2 * (fx * dx + fy * dy);
  const C = fx * fx + fy * fy - r * r;
  const disc = B * B - 4 * A * C;
  if (disc <= 0) return [];
  const sq = Math.sqrt(disc);
  const t1 = (-B - sq) / (2 * A);
  const t2 = (-B + sq) / (2 * A);
  const ts = [];
  if (t1 > 0.0005 && t1 < 0.9995) ts.push(t1);
  if (t2 > 0.0005 && t2 < 0.9995) ts.push(t2);
  return ts;
}

/**
 * Computes exact intersection parameters t in (0, 1) between segment a->b and
 * the full swept capsule formed by moving a circle of radius r along s0->s1.
 * Includes both parallel side edges AND both endcap circles so even fast swipes
 * cut right on the brush boundary.
 */
function segmentCapsuleHitTs(a, b, s0, s1, r) {
  const ts = [];
  const sx = s1.x - s0.x;
  const sy = s1.y - s0.y;
  const sLen = Math.hypot(sx, sy);

  // Broad-phase check
  const midX = (a.x + b.x) * 0.5;
  const midY = (a.y + b.y) * 0.5;
  const segHalf = dist(a, b) * 0.5;
  if (pointToSegmentDist({ x: midX, y: midY }, s0, s1) > r + segHalf + 2) {
    return ts;
  }

  // Parallel side boundaries of the swept capsule
  if (sLen > 1e-4) {
    const nx = (-sy / sLen) * r;
    const ny = (sx / sLen) * r;
    const tLeft = segSegHitT(
      a,
      b,
      { x: s0.x + nx, y: s0.y + ny },
      { x: s1.x + nx, y: s1.y + ny }
    );
    if (tLeft !== null) ts.push(tLeft);

    const tRight = segSegHitT(
      a,
      b,
      { x: s0.x - nx, y: s0.y - ny },
      { x: s1.x - nx, y: s1.y - ny }
    );
    if (tRight !== null) ts.push(tRight);
  }

  // Endcap circle at s1 (and s0 handled explicitly by caller or first segment)
  ts.push(...lineCircleHitTs(a, b, s0, r));
  if (sLen > 1e-4) {
    ts.push(...lineCircleHitTs(a, b, s1, r));
  }
  return ts;
}

/**
 * Snaps an eraser end point along a straight line from startPt when Shift is held.
 * If snapAngles is true, constrains to multiples of 45 degrees.
 */
export function snapEraserLinePoint(startPt, currentPt, snapAngles = false) {
  if (!startPt || !currentPt) return currentPt;
  if (!snapAngles) return { x: currentPt.x, y: currentPt.y };
  const dx = currentPt.x - startPt.x;
  const dy = currentPt.y - startPt.y;
  const len = Math.hypot(dx, dy);
  if (len < 1e-4) return { x: startPt.x, y: startPt.y };
  const angle = Math.atan2(dy, dx);
  const step = Math.PI / 4;
  const snapped = Math.round(angle / step) * step;
  return {
    x: startPt.x + Math.cos(snapped) * len,
    y: startPt.y + Math.sin(snapped) * len,
  };
}

function sampleSubpathWorld(obj, sp, maxStepPx = 2.5) {
  const anchors = sp?.anchors || [];
  if (anchors.length < 2) return [];
  const closed = Boolean(sp.closed);
  const segCount = closed ? anchors.length : anchors.length - 1;
  const pts = [];

  for (let i = 0; i < segCount; i++) {
    const a = anchors[i];
    const b = anchors[(i + 1) % anchors.length];
    const p0 = localToWorld(obj, a);
    const p3 = localToWorld(obj, b);
    const isCurved = Boolean(a.outHandle || b.inHandle);

    if (!isCurved) {
      const segLen = dist(p0, p3);
      const steps = Math.max(1, Math.min(80, Math.ceil(segLen / maxStepPx)));
      for (let s = 0; s < steps; s++) {
        const t = s / steps;
        pts.push({
          x: p0.x + (p3.x - p0.x) * t,
          y: p0.y + (p3.y - p0.y) * t,
        });
      }
    } else {
      const c1 = localToWorld(obj, a.outHandle || a);
      const c2 = localToWorld(obj, b.inHandle || b);
      const roughLen = dist(p0, c1) + dist(c1, c2) + dist(c2, p3);
      const steps = Math.max(8, Math.min(112, Math.ceil(roughLen / maxStepPx)));
      for (let s = 0; s < steps; s++) {
        pts.push(evalCubic(p0, c1, c2, p3, s / steps));
      }
    }
  }

  if (!closed) {
    const last = anchors[anchors.length - 1];
    pts.push(localToWorld(obj, last));
  }
  return pts;
}

function rdpSimplify(pts, tol = 0.8) {
  if (!pts || pts.length <= 2 || tol <= 0) return pts || [];
  let maxD = 0;
  let idx = 0;
  const first = pts[0];
  const last = pts[pts.length - 1];
  for (let i = 1; i < pts.length - 1; i++) {
    const d = pointToSegmentDist(pts[i], first, last);
    if (d > maxD) {
      maxD = d;
      idx = i;
    }
  }
  if (maxD > tol) {
    const left = rdpSimplify(pts.slice(0, idx + 1), tol);
    const right = rdpSimplify(pts.slice(idx), tol);
    return left.slice(0, -1).concat(right);
  }
  return [first, last];
}

function polylineToAnchors(worldPts, obj, closed = false, simplifyTol = 0.8, smooth = false) {
  const simplified = closed ? worldPts : rdpSimplify(worldPts, simplifyTol);
  if (simplified.length < 2) return null;

  const localPts = simplified.map((p) => worldToLocal(obj, p));
  const n = localPts.length;
  const anchors = localPts.map((p, i) => ({
    id: createId('vtx'),
    x: p.x,
    y: p.y,
    inHandle: null,
    outHandle: null,
    type: smooth && (closed || (i > 0 && i < n - 1)) ? 'smooth' : 'corner',
  }));

  if (smooth && n >= 3) {
    for (let i = 0; i < n; i++) {
      if (!closed && (i === 0 || i === n - 1)) continue;
      const prev = localPts[(i - 1 + n) % n];
      const curr = localPts[i];
      const next = localPts[(i + 1) % n];
      const tx = next.x - prev.x;
      const ty = next.y - prev.y;
      const len = Math.hypot(tx, ty);
      if (len < 1e-4) continue;
      const ux = tx / len;
      const uy = ty / len;
      const dPrev = Math.min(dist(curr, prev) * 0.25, 24);
      const dNext = Math.min(dist(curr, next) * 0.25, 24);
      anchors[i].inHandle = { x: curr.x - ux * dPrev, y: curr.y - uy * dPrev };
      anchors[i].outHandle = { x: curr.x + ux * dNext, y: curr.y + uy * dNext };
    }
  }

  return {
    id: createId('sub'),
    closed: Boolean(closed),
    anchors,
  };
}

/**
 * Builds a single closed cubic-Bezier circle loop (CCW) centered at `c` with radius `r`.
 */
function buildCircleLoop(c, r) {
  const k = r * KAPPA;
  const pR = { x: c.x + r, y: c.y };
  const pT = { x: c.x, y: c.y - r };
  const pL = { x: c.x - r, y: c.y };
  const pB = { x: c.x, y: c.y + r };
  return [
    { p0: pR, p1: { x: c.x + r, y: c.y - k }, p2: { x: c.x + k, y: c.y - r }, p3: pT, isCurved: true },
    { p0: pT, p1: { x: c.x - k, y: c.y - r }, p2: { x: c.x - r, y: c.y - k }, p3: pL, isCurved: true },
    { p0: pL, p1: { x: c.x - r, y: c.y + k }, p2: { x: c.x - k, y: c.y + r }, p3: pB, isCurved: true },
    { p0: pB, p1: { x: c.x + k, y: c.y + r }, p2: { x: c.x + r, y: c.y + k }, p3: pR, isCurved: true },
  ];
}

/**
 * Builds a single closed cubic-Bezier capsule loop along segment a->b with radius r.
 */
function buildSegmentCapsuleLoop(a, b, r) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  if (len < 0.05) return buildCircleLoop(a, r);

  const ux = dx / len;
  const uy = dy / len;
  const nx = -uy;
  const ny = ux;
  const k = r * KAPPA;

  const aL = { x: a.x + nx * r, y: a.y + ny * r };
  const aR = { x: a.x - nx * r, y: a.y - ny * r };
  const bL = { x: b.x + nx * r, y: b.y + ny * r };
  const bR = { x: b.x - nx * r, y: b.y - ny * r };
  const aTip = { x: a.x - ux * r, y: a.y - uy * r };
  const bTip = { x: b.x + ux * r, y: b.y + uy * r };

  return [
    // Side edge aL -> bL
    { p0: aL, p1: aL, p2: bL, p3: bL, isCurved: false },
    // Front semicircle bL -> bTip -> bR
    { p0: bL, p1: { x: bL.x + ux * k, y: bL.y + uy * k }, p2: { x: bTip.x + nx * k, y: bTip.y + ny * k }, p3: bTip, isCurved: true },
    { p0: bTip, p1: { x: bTip.x - nx * k, y: bTip.y - ny * k }, p2: { x: bR.x + ux * k, y: bR.y + uy * k }, p3: bR, isCurved: true },
    // Side edge bR -> aR
    { p0: bR, p1: bR, p2: aR, p3: aR, isCurved: false },
    // Back semicircle aR -> aTip -> aL
    { p0: aR, p1: { x: aR.x - ux * k, y: aR.y - uy * k }, p2: { x: aTip.x - nx * k, y: aTip.y - ny * k }, p3: aTip, isCurved: true },
    { p0: aTip, p1: { x: aTip.x + nx * k, y: aTip.y + ny * k }, p2: { x: aL.x - ux * k, y: aL.y - uy * k }, p3: aL, isCurved: true },
  ];
}

/**
 * Builds a clean unified world-space shape representing the swept eraser brush stroke.
 */
function buildEraserStrokeWorldShape(strokePts, radius) {
  if (!strokePts || strokePts.length === 0) return null;
  if (strokePts.length === 1) {
    return shapeFromLoops([buildCircleLoop(strokePts[0], radius)], 'nonzero');
  }

  // Simplify long strokes for fast, crisp boolean subtraction
  const simplifyTol = Math.max(0.8, Math.min(6, radius * 0.14));
  let simplified = rdpSimplify(strokePts, simplifyTol);
  if (simplified.length > 24) {
    simplified = rdpSimplify(strokePts, simplifyTol * 2.2);
  }

  if (simplified.length === 1) {
    return shapeFromLoops([buildCircleLoop(simplified[0], radius)], 'nonzero');
  }
  if (simplified.length === 2) {
    return shapeFromLoops([buildSegmentCapsuleLoop(simplified[0], simplified[1], radius)], 'nonzero');
  }

  const rawLoops = [];
  for (let i = 0; i < simplified.length - 1; i++) {
    rawLoops.push(buildSegmentCapsuleLoop(simplified[i], simplified[i + 1], radius));
  }

  try {
    const groups = resolveNonZeroUnion(rawLoops);
    const mergedLoops = groups.flat();
    if (mergedLoops.length > 0) {
      return shapeFromLoops(mergedLoops, 'evenodd');
    }
  } catch {
    // Fallback to raw nonzero loops if complex self-overlap occurs
  }
  return shapeFromLoops(rawLoops, 'nonzero');
}

function getStrokeBBox(strokePts, pad = 0) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of strokePts) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return { minX: minX - pad, minY: minY - pad, maxX: maxX + pad, maxY: maxY + pad };
}

function boxesOverlap(a, b) {
  return !(a.maxX < b.minX || a.minX > b.maxX || a.maxY < b.minY || a.minY > b.maxY);
}

/**
 * Splits a sampled polyline against the swept eraser brush capsule, inserting
 * exact boundary intersection points so cuts end right on the brush perimeter.
 */
function clipPolylineWithEraser(pts, closed, strokePts, radius) {
  if (!pts || pts.length < 2) return { keptRuns: [], touched: false };

  const segCount = closed ? pts.length : pts.length - 1;
  const enriched = [];
  const strokeSegCount = Math.max(0, strokePts.length - 1);

  for (let i = 0; i < segCount; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    const tsRaw = [];

    if (strokeSegCount === 0) {
      tsRaw.push(...lineCircleHitTs(a, b, strokePts[0], radius));
    } else {
      for (let k = 0; k < strokeSegCount; k++) {
        const hits = segmentCapsuleHitTs(a, b, strokePts[k], strokePts[k + 1], radius);
        if (hits.length > 0) tsRaw.push(...hits);
      }
    }

    enriched.push(a);
    if (tsRaw.length > 0) {
      tsRaw.sort((u, v) => u - v);
      let prevT = -1;
      for (const t of tsRaw) {
        if (t - prevT < 1e-4) continue;
        prevT = t;
        enriched.push({
          x: a.x + (b.x - a.x) * t,
          y: a.y + (b.y - a.y) * t,
        });
      }
    }
  }
  if (!closed) {
    enriched.push(pts[pts.length - 1]);
  }

  const m = enriched.length;
  const edgeCount = closed ? m : m - 1;
  const edgeKept = new Array(edgeCount);
  let touched = false;
  let allKept = true;

  for (let i = 0; i < edgeCount; i++) {
    const a = enriched[i];
    const b = enriched[(i + 1) % m];
    const mid = { x: (a.x + b.x) * 0.5, y: (a.y + b.y) * 0.5 };
    const hit = distanceToEraserStroke(mid, strokePts) < radius - 1e-3;
    edgeKept[i] = !hit;
    if (hit) {
      touched = true;
      allKept = false;
    }
  }

  if (!touched || allKept) {
    return { keptRuns: [], touched: false };
  }

  if (!edgeKept.some(Boolean)) {
    return { keptRuns: [], touched: true, fullyErased: true };
  }

  const keptRuns = [];
  if (closed) {
    const firstErasedIdx = edgeKept.findIndex((k) => !k);
    let current = [];
    for (let offset = 1; offset <= edgeCount; offset++) {
      const idx = (firstErasedIdx + offset) % edgeCount;
      if (edgeKept[idx]) {
        const a = enriched[idx];
        const b = enriched[(idx + 1) % m];
        if (current.length === 0) current.push(a);
        current.push(b);
      } else if (current.length >= 2) {
        keptRuns.push(current);
        current = [];
      } else {
        current = [];
      }
    }
    if (current.length >= 2) keptRuns.push(current);
  } else {
    let current = [];
    for (let i = 0; i < edgeCount; i++) {
      if (edgeKept[i]) {
        const a = enriched[i];
        const b = enriched[i + 1];
        if (current.length === 0) current.push(a);
        current.push(b);
      } else if (current.length >= 2) {
        keptRuns.push(current);
        current = [];
      } else {
        current = [];
      }
    }
    if (current.length >= 2) keptRuns.push(current);
  }

  const filteredRuns = keptRuns.filter((run) => {
    let len = 0;
    for (let i = 0; i < run.length - 1; i++) len += dist(run[i], run[i + 1]);
    return len >= 1.2;
  });

  return {
    keptRuns: filteredRuns,
    touched: true,
    fullyErased: filteredRuns.length === 0,
  };
}

function isObjectClosedFilled(obj) {
  if (!obj) return false;
  if (!hasVisibleFill(obj)) return false;
  if (obj.kind === 'shape') {
    const sp = shapeToAnchors(obj);
    return Boolean(sp?.closed && sp.anchors?.length >= 3);
  }
  if (obj.kind === 'path') {
    const subs = getResolvedSubpaths(obj);
    return subs.some((sp) => sp.closed && sp.anchors?.length >= 3);
  }
  return false;
}

/**
 * Erases a closed filled shape using exact boolean subtraction of the swept brush capsule.
 * Returns { status: 'unchanged' | 'erased' | 'modified', objects: PathObject[] }
 */
function eraseClosedShapeWithAreaBoolean(doc, obj, eraserShape, strokePts, effectiveRadius) {
  const targetShape = extractWorldLoopsFromLeaf(doc, obj);
  if (!targetShape) return null;

  const strokeBox = getStrokeBBox(strokePts, effectiveRadius + 2);
  if (!boxesOverlap(strokeBox, targetShape.bbox)) {
    return { status: 'unchanged', objects: [obj] };
  }

  const resultGroups = booleanWorldShapes(targetShape, eraserShape, 'subtract');
  if (!resultGroups || resultGroups.length === 0) {
    // Check whether the stroke actually touched/engulfed the shape vs missing it
    return { status: 'erased', objects: [] };
  }

  const nextObjects = resultGroups.map((loops, idx) => {
    const newId = idx === 0 ? obj.id : createId('obj');
    const newName = resultGroups.length > 1 ? `${obj.name || 'Forma'} ${idx + 1}` : obj.name;
    return worldLoopsToPathObject(doc, obj, loops, newId, newName);
  });

  // Detect if subtraction actually changed the geometry
  const unchangedSingle =
    nextObjects.length === 1 &&
    resultGroups.length === 1 &&
    resultGroups[0].length === targetShape.loops.length &&
    (() => {
      const a = targetShape.bbox;
      const b = extractWorldLoopsFromLeaf(doc, nextObjects[0])?.bbox;
      if (!b) return false;
      const sameBox =
        Math.abs(a.minX - b.minX) < 0.05 &&
        Math.abs(a.minY - b.minY) < 0.05 &&
        Math.abs(a.maxX - b.maxX) < 0.05 &&
        Math.abs(a.maxY - b.maxY) < 0.05;
      if (!sameBox) return false;
      const segCountA = targetShape.segments.length;
      const segCountB = resultGroups[0].reduce((acc, l) => acc + l.length, 0);
      return segCountA === segCountB;
    })();

  if (unchangedSingle) {
    return { status: 'unchanged', objects: [obj] };
  }

  return {
    status: 'modified',
    objects: nextObjects,
  };
}

/**
 * Erases segments from a single vector object (path or shape) using an eraser stroke.
 */
export function erasePathWithStroke(pathObj, eraserPoints, options = {}) {
  if (!pathObj || (pathObj.kind !== 'path' && pathObj.kind !== 'shape')) {
    return { status: 'unchanged', object: pathObj, subpathCount: 0 };
  }
  const strokePts = (eraserPoints || []).filter(
    (p) => p && Number.isFinite(p.x) && Number.isFinite(p.y)
  );
  if (strokePts.length === 0) {
    return { status: 'unchanged', object: pathObj, subpathCount: 0 };
  }

  const radius = clamp(Number(options.radius) || PATH_ERASER_DEFAULT_CONFIG.radius, 2, 220);
  const hardness = options.hardness === 'soft' ? 'soft' : 'hard';
  const effectiveRadius = hardness === 'soft' ? radius * 1.1 : radius;
  const simplifyTol = Number(options.simplifyTolerance) || PATH_ERASER_DEFAULT_CONFIG.simplifyTolerance;

  const baseObj = cloneDeep(pathObj);
  const rawSubpaths = baseObj.kind === 'shape'
    ? [shapeToAnchors(baseObj)]
    : getResolvedSubpaths(baseObj);

  if (!rawSubpaths || rawSubpaths.length === 0) {
    return { status: 'unchanged', object: pathObj, subpathCount: 0 };
  }

  let anyTouched = false;
  const nextSubpaths = [];

  for (const sp of rawSubpaths) {
    const sampled = sampleSubpathWorld(baseObj, sp, Math.max(1.2, Math.min(3.5, effectiveRadius * 0.14)));
    if (sampled.length < 2) continue;

    const clipped = clipPolylineWithEraser(sampled, Boolean(sp.closed), strokePts, effectiveRadius);
    if (!clipped.touched) {
      nextSubpaths.push(sp);
      continue;
    }
    anyTouched = true;
    for (const run of clipped.keptRuns) {
      const rebuilt = polylineToAnchors(run, baseObj, false, simplifyTol, hardness === 'soft');
      if (rebuilt && rebuilt.anchors.length >= 2) {
        nextSubpaths.push(rebuilt);
      }
    }
  }

  if (!anyTouched) {
    return { status: 'unchanged', object: pathObj, subpathCount: rawSubpaths.length };
  }
  if (nextSubpaths.length === 0) {
    return { status: 'erased', object: null, subpathCount: 0 };
  }

  let updated = {
    ...baseObj,
    kind: 'path',
  };
  delete updated.shapeKind;
  delete updated.cornerRadius;
  delete updated.polygonSides;
  delete updated.innerRadiusRatio;

  updated = applySubpathsToObject(updated, nextSubpaths);
  updated = normalizePathObjectWorld(updated);

  return {
    status: 'modified',
    object: updated,
    subpathCount: nextSubpaths.length,
  };
}

function getEligibleTargetIds(doc, targetIds) {
  if (targetIds && targetIds.length > 0) {
    return targetIds.filter((id) => {
      const o = doc.objects?.[id];
      if (!o || (o.kind !== 'path' && o.kind !== 'shape') || o.visible === false) return false;
      const lock = getEffectiveObjectLock(doc, id);
      return !lock?.locked && !lock?.lockContent;
    });
  }
  return Object.values(doc.objects || {})
    .filter((o) => {
      if (!o || (o.kind !== 'path' && o.kind !== 'shape')) return false;
      return isObjectCanvasSelectable(doc, o.id);
    })
    .map((o) => o.id);
}

/**
 * Fast live preview helper returning IDs of objects currently intersected by the eraser stroke.
 */
export function findEraserAffectedIds(doc, targetIds, eraserPoints, options = {}) {
  const strokePts = (eraserPoints || []).filter(
    (p) => p && Number.isFinite(p.x) && Number.isFinite(p.y)
  );
  if (!doc || strokePts.length === 0) return [];

  const radius = clamp(Number(options.radius) || PATH_ERASER_DEFAULT_CONFIG.radius, 2, 220);
  const hardness = options.hardness === 'soft' ? 'soft' : 'hard';
  const effectiveRadius = hardness === 'soft' ? radius * 1.1 : radius;
  const strokeBox = getStrokeBBox(strokePts, effectiveRadius + 2);
  const mode = options.mode || PATH_ERASER_DEFAULT_CONFIG.mode;
  const ids = getEligibleTargetIds(doc, targetIds);
  const affected = [];

  for (const id of ids) {
    const obj = doc.objects?.[id];
    if (!obj) continue;
    const rawSubpaths = obj.kind === 'shape' ? [shapeToAnchors(obj)] : getResolvedSubpaths(obj);
    if (!rawSubpaths || rawSubpaths.length === 0) continue;

    // Quick coarse world bbox check from anchors
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    let hit = false;
    const useArea = (mode === 'area' || (mode === 'auto' && isObjectClosedFilled(obj)));

    if (useArea && isObjectClosedFilled(obj)) {
      const shape = extractWorldLoopsFromLeaf(doc, obj);
      if (shape && boxesOverlap(strokeBox, shape.bbox)) {
        // Test if any stroke point is inside or near the shape boundary
        for (const p of strokePts) {
          if (p.x >= shape.bbox.minX - effectiveRadius && p.x <= shape.bbox.maxX + effectiveRadius &&
              p.y >= shape.bbox.minY - effectiveRadius && p.y <= shape.bbox.maxY + effectiveRadius) {
            hit = true;
            break;
          }
        }
      }
      if (hit) affected.push(id);
      continue;
    }

    for (const sp of rawSubpaths) {
      const sampled = sampleSubpathWorld(obj, sp, Math.max(3, effectiveRadius * 0.4));
      for (const p of sampled) {
        if (p.x < minX) minX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.x > maxX) maxX = p.x;
        if (p.y > maxY) maxY = p.y;
        if (distanceToEraserStroke(p, strokePts) <= effectiveRadius + 1) {
          hit = true;
          break;
        }
      }
      if (hit) break;
    }
    if (!hit && minX <= maxX && boxesOverlap(strokeBox, { minX, minY, maxX, maxY })) {
      // Edge-midpoint check for sparse straight segments
      for (const sp of rawSubpaths) {
        const sampled = sampleSubpathWorld(obj, sp, 4);
        for (let i = 0; i < sampled.length - 1; i++) {
          const mid = { x: (sampled[i].x + sampled[i + 1].x) * 0.5, y: (sampled[i].y + sampled[i + 1].y) * 0.5 };
          if (distanceToEraserStroke(mid, strokePts) <= effectiveRadius + 1) {
            hit = true;
            break;
          }
        }
        if (hit) break;
      }
    }
    if (hit) affected.push(id);
  }

  return affected;
}

function removeObjectFromDoc(nextDoc, id) {
  const obj = nextDoc.objects?.[id];
  if (!obj) return;
  if (obj.parentId && nextDoc.objects?.[obj.parentId]?.kind === 'group') {
    const parent = nextDoc.objects[obj.parentId];
    parent.childIds = (parent.childIds || []).filter((cid) => cid !== id);
  }
  (nextDoc.layers || []).forEach((layer) => {
    layer.objectIds = (layer.objectIds || []).filter((oid) => oid !== id);
  });
  delete nextDoc.objects[id];
}

function replaceObjectWithPieces(nextDoc, originalObj, pieces) {
  const id = originalObj.id;
  const parentId = originalObj.parentId || null;
  const layer = (nextDoc.layers || []).find((l) => (l.objectIds || []).includes(id));
  const newIds = [];

  pieces.forEach((piece, idx) => {
    const normalized = normalizePathObjectWorld(piece);
    if (idx === 0) {
      normalized.id = id;
    }
    normalized.parentId = parentId;
    nextDoc.objects[normalized.id] = normalized;
    newIds.push(normalized.id);
  });

  if (parentId && nextDoc.objects?.[parentId]?.kind === 'group') {
    const p = nextDoc.objects[parentId];
    const i = (p.childIds || []).indexOf(id);
    if (i >= 0) p.childIds.splice(i, 1, ...newIds);
  } else if (layer) {
    const i = layer.objectIds.indexOf(id);
    if (i >= 0) layer.objectIds.splice(i, 1, ...newIds);
  }
  return newIds;
}

/**
 * Applies an Eraser gesture across target object IDs in a document.
 * Modes:
 * - 'auto' (default): boolean solid carve on closed filled shapes, precise segment cut on open/stroked paths.
 * - 'segment': always cuts contour segments open along the brush edge.
 * - 'area': always uses boolean subtraction on closed shapes (falls back to segment cut on open paths).
 */
export function applyPathEraserToDoc(doc, targetIds, eraserPoints, options = {}) {
  const nextDoc = cloneDeep(doc);
  const strokePts = (eraserPoints || []).filter(
    (p) => p && Number.isFinite(p.x) && Number.isFinite(p.y)
  );
  if (strokePts.length === 0) {
    return { ok: false, nextDoc, modifiedCount: 0, erasedCount: 0, selectedIds: [] };
  }

  const radius = clamp(Number(options.radius) || PATH_ERASER_DEFAULT_CONFIG.radius, 2, 220);
  const hardness = options.hardness === 'soft' ? 'soft' : 'hard';
  const effectiveRadius = hardness === 'soft' ? radius * 1.1 : radius;
  const mode = options.mode || PATH_ERASER_DEFAULT_CONFIG.mode;
  const splitIntoObjects = options.splitIntoObjects !== false;

  const ids = getEligibleTargetIds(nextDoc, targetIds);
  let eraserShape = null;
  const ensureEraserShape = () => {
    if (!eraserShape) {
      eraserShape = buildEraserStrokeWorldShape(strokePts, effectiveRadius);
    }
    return eraserShape;
  };

  let modifiedCount = 0;
  let erasedCount = 0;
  const resultingIds = [];

  for (const id of ids) {
    const obj = nextDoc.objects?.[id];
    if (!obj || (obj.kind !== 'path' && obj.kind !== 'shape')) continue;

    const shouldUseAreaBoolean =
      (mode === 'area' || mode === 'auto') && isObjectClosedFilled(obj);

    if (shouldUseAreaBoolean) {
      const shape = ensureEraserShape();
      if (shape) {
        try {
          const areaRes = eraseClosedShapeWithAreaBoolean(nextDoc, obj, shape, strokePts, effectiveRadius);
          if (areaRes) {
            if (areaRes.status === 'unchanged') {
              continue;
            }
            if (areaRes.status === 'erased') {
              removeObjectFromDoc(nextDoc, id);
              erasedCount += 1;
              continue;
            }
            if (splitIntoObjects && areaRes.objects.length > 1) {
              const newIds = replaceObjectWithPieces(nextDoc, obj, areaRes.objects);
              resultingIds.push(...newIds);
            } else if (areaRes.objects.length > 1) {
              // Keep as a single compound path object
              const combinedSubs = areaRes.objects.flatMap((piece) => getResolvedSubpaths(piece));
              const merged = applySubpathsToObject(cloneDeep(areaRes.objects[0]), combinedSubs);
              merged.id = obj.id;
              merged.name = obj.name;
              merged.parentId = obj.parentId || null;
              merged.fillRule = 'evenodd';
              nextDoc.objects[id] = normalizePathObjectWorld(merged);
              resultingIds.push(id);
            } else {
              nextDoc.objects[id] = normalizePathObjectWorld(areaRes.objects[0]);
              resultingIds.push(id);
            }
            modifiedCount += 1;
            continue;
          }
        } catch {
          // Fall back cleanly to segment erase if boolean op fails on degenerate geometry
        }
      }
    }

    const res = erasePathWithStroke(obj, strokePts, options);
    if (res.status === 'unchanged') {
      continue;
    }
    if (res.status === 'erased') {
      removeObjectFromDoc(nextDoc, id);
      erasedCount += 1;
      continue;
    }

    const modified = res.object;
    if (splitIntoObjects && Array.isArray(modified.subpaths) && modified.subpaths.length > 1) {
      const pieces = modified.subpaths.map((sp, idx) => {
        const piece = cloneDeep(modified);
        piece.id = idx === 0 ? obj.id : createId('obj');
        piece.name = `${obj.name || 'Caminho'} ${idx + 1}`;
        delete piece.subpaths;
        piece.anchors = sp.anchors;
        piece.closed = false;
        piece.parentId = obj.parentId || null;
        return piece;
      });
      const newIds = replaceObjectWithPieces(nextDoc, obj, pieces);
      resultingIds.push(...newIds);
    } else {
      nextDoc.objects[id] = modified;
      resultingIds.push(id);
    }
    modifiedCount += 1;
  }

  return {
    ok: modifiedCount > 0 || erasedCount > 0,
    nextDoc,
    modifiedCount,
    erasedCount,
    selectedIds: resultingIds,
  };
}
