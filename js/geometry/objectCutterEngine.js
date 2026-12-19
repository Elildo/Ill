import { createId } from '../core/id.js';
import { cloneDeep, createPathObject } from '../core/objectManager.js';
import { getEffectiveObjectLock, isObjectEffectivelyVisible, normalizeLayerTree } from '../layers/layerEngine.js';
import { clamp, dist, evalCubicBezier, lerpVec } from './math.js';
import { localToWorld, normalizePathObjectWorld, subdivideCubicAt, worldToLocal } from './nodeEngine.js';
import { applySubpathsToObject, getResolvedSubpaths, getSubpaths, shapeToAnchors } from './pathParser.js';
import { extractObjectStrokeWorldLoops } from './strokeToPathEngine.js';

const VERTEX_SNAP_EPS = 0.04;
const SPLIT_T_EPS = 1e-4;
const MIN_SEG_LEN = 0.03;
const MIN_LOOP_AREA = 1.5;

export const OBJECT_CUTTER_DEFAULT_CONFIG = {
  mode: 'subtract', // 'subtract' | 'divide' | 'intersect'
  keepCutter: false,
  cutBelow: false,
  invertCut: false,
  showPreview: true,
};

/**
 * Returns true if the object has a visible interior fill.
 * Open paths and `line` shapes never have a fillable interior for cutting.
 */
export function hasVisibleFill(obj) {
  if (!obj) return false;
  if (obj.kind === 'shape' && obj.shapeKind === 'line') return false;
  if (!obj.fill || obj.fill.type === 'none') return false;
  if ((obj.fill.opacity ?? 1) <= 0) return false;
  if (obj.kind === 'path') {
    const subs = getSubpaths(obj);
    if (!subs.some((sp) => sp.closed && sp.anchors && sp.anchors.length >= 3)) {
      return false;
    }
  }
  return true;
}

/**
 * Returns true if the object has a visible border stroke with positive width.
 */
export function hasVisibleStroke(obj) {
  if (!obj?.stroke) return false;
  const w = Number(obj.stroke.width || 0);
  if (!Number.isFinite(w) || w <= 0) return false;
  if ((obj.stroke.opacity ?? 1) <= 0) return false;
  if (obj.stroke.color === 'none' || obj.stroke.color === 'transparent') return false;
  return true;
}

/**
 * Unfilled objects (including closed shapes/paths with `fill: none`, open paths, and `line` shapes)
 * cut using the exact geometric outline and thickness of their border stroke.
 */
export function shouldCutWithStroke(obj) {
  return Boolean(obj && obj.visible && !hasVisibleFill(obj) && hasVisibleStroke(obj));
}

/**
 * Checks whether an object can act as a vector cutting target (closed shapes or closed paths).
 */
export function isVectorCuttableObject(obj) {
  if (!obj || !obj.visible) return false;
  if (obj.kind === 'shape') return obj.shapeKind !== 'line';
  if (obj.kind === 'path') {
    const subs = getSubpaths(obj);
    return subs.some((sp) => sp.closed && sp.anchors && sp.anchors.length >= 3);
  }
  return false;
}

/**
 * Checks whether an object leaf can act as a cutting blade:
 * either a closed vector object or an unfilled object with a visible stroke.
 */
export function isVectorCutterLeaf(obj) {
  if (!obj || !obj.visible) return false;
  if (isVectorCuttableObject(obj)) return true;
  return (obj.kind === 'shape' || obj.kind === 'path') && shouldCutWithStroke(obj);
}

export function canBeCutterObject(doc, objId) {
  if (!doc || !objId) return false;
  const obj = doc.objects?.[objId];
  if (!obj || !obj.visible) return false;
  if (isVectorCutterLeaf(obj)) return true;
  if (obj.kind === 'group') {
    return collectGroupVectorLeafIds(doc, obj.id).length > 0;
  }
  return false;
}

export function collectGroupVectorLeafIds(doc, groupId, out = []) {
  const grp = doc.objects?.[groupId];
  if (!grp || grp.kind !== 'group' || !grp.visible) return out;
  for (const cid of grp.childIds || []) {
    const child = doc.objects?.[cid];
    if (!child || !child.visible) continue;
    if (child.kind === 'group') collectGroupVectorLeafIds(doc, cid, out);
    else if (isVectorCutterLeaf(child)) out.push(cid);
  }
  return out;
}

/**
 * Ancestor chain from outermost root group down to direct parent of `objId`.
 */
function getAncestorGroups(doc, objId, objectOverrides = null) {
  const chain = [];
  let curr = objectOverrides?.[objId] || doc.objects?.[objId];
  const guard = new Set();
  while (curr && curr.parentId && !guard.has(curr.parentId)) {
    guard.add(curr.parentId);
    const parent = objectOverrides?.[curr.parentId] || doc.objects?.[curr.parentId];
    if (!parent) break;
    chain.unshift(parent);
    curr = parent;
  }
  return chain;
}

/**
 * Maps a point from leaf-object local space through all ancestor group transforms into world space,
 * matching `svgObjectNode.js` rendering 1:1.
 */
export function leafLocalToWorld(doc, obj, localPt, objectOverrides = null) {
  let pt = localToWorld(obj, localPt);
  const ancestors = getAncestorGroups(doc, obj.id, objectOverrides);
  for (let i = ancestors.length - 1; i >= 0; i--) {
    const grp = ancestors[i];
    pt = localToWorld(grp, {
      x: pt.x - grp.transform.x,
      y: pt.y - grp.transform.y,
    });
  }
  return pt;
}

/**
 * Inverse of group transform stack: converts world-space point into the coordinate frame
 * expected by direct children of `parentId` (where `child.transform.x/y` are rendered relative to parent).
 */
export function worldToParentChildFrame(doc, parentId, worldPt, objectOverrides = null) {
  if (!parentId) return { x: worldPt.x, y: worldPt.y };
  const directParent = objectOverrides?.[parentId] || doc.objects?.[parentId];
  if (!directParent) return { x: worldPt.x, y: worldPt.y };
  const ancestors = [...getAncestorGroups(doc, parentId, objectOverrides), directParent];
  let pt = { x: worldPt.x, y: worldPt.y };
  for (let i = 0; i < ancestors.length; i++) {
    const grp = ancestors[i];
    const local = worldToLocal(grp, pt);
    pt = {
      x: local.x + grp.transform.x,
      y: local.y + grp.transform.y,
    };
  }
  return pt;
}

function getEffectiveDocObject(doc, id, overrides = null) {
  if (!doc) return null;
  if (overrides?.objects?.[id]) return overrides.objects[id];
  const base = doc.objects?.[id];
  if (!base) return null;
  if (overrides?.transforms?.[id]) {
    return { ...base, transform: overrides.transforms[id] };
  }
  return base;
}

function buildEffectiveOverridesMap(doc, overrides = null) {
  if (!overrides) return null;
  const map = {};
  if (overrides.transforms) {
    Object.entries(overrides.transforms).forEach(([id, tr]) => {
      if (doc.objects?.[id]) map[id] = { ...doc.objects[id], transform: tr };
    });
  }
  if (overrides.objects) {
    Object.entries(overrides.objects).forEach(([id, obj]) => {
      map[id] = obj;
    });
  }
  return map;
}

/**
 * Extracts world-space closed segment loops from a vector object (`shape` or `path`).
 */
export function extractWorldLoopsFromLeaf(doc, obj, overridesMap = null) {
  if (!isVectorCuttableObject(obj)) return null;
  const subs = obj.kind === 'path' ? getResolvedSubpaths(obj) : [{ id: 'shape', ...shapeToAnchors(obj) }];
  const loops = [];
  subs.forEach((sp) => {
    if (!sp.closed || !sp.anchors || sp.anchors.length < 3) return;
    const n = sp.anchors.length;
    const segs = [];
    for (let i = 0; i < n; i++) {
      const a = sp.anchors[i];
      const b = sp.anchors[(i + 1) % n];
      const p0 = leafLocalToWorld(doc, obj, a, overridesMap);
      const p3 = leafLocalToWorld(doc, obj, b, overridesMap);
      const hasCurvedHandle = Boolean(a.outHandle || b.inHandle);
      const p1 = a.outHandle ? leafLocalToWorld(doc, obj, a.outHandle, overridesMap) : { x: p0.x, y: p0.y };
      const p2 = b.inHandle ? leafLocalToWorld(doc, obj, b.inHandle, overridesMap) : { x: p3.x, y: p3.y };
      if (!hasCurvedHandle && dist(p0, p3) < 1e-4) continue;
      segs.push({ p0, p1, p2, p3, isCurved: hasCurvedHandle });
    }
    if (segs.length >= 2) loops.push(segs);
  });
  if (loops.length === 0) return null;
  const fillRule = obj.fillRule || (loops.length > 1 ? 'evenodd' : 'nonzero');
  return shapeFromLoops(loops, fillRule);
}

export function segBBox(seg) {
  if (!seg.isCurved) {
    return {
      minX: Math.min(seg.p0.x, seg.p3.x),
      minY: Math.min(seg.p0.y, seg.p3.y),
      maxX: Math.max(seg.p0.x, seg.p3.x),
      maxY: Math.max(seg.p0.y, seg.p3.y),
    };
  }
  return {
    minX: Math.min(seg.p0.x, seg.p1.x, seg.p2.x, seg.p3.x),
    minY: Math.min(seg.p0.y, seg.p1.y, seg.p2.y, seg.p3.y),
    maxX: Math.max(seg.p0.x, seg.p1.x, seg.p2.x, seg.p3.x),
    maxY: Math.max(seg.p0.y, seg.p1.y, seg.p2.y, seg.p3.y),
  };
}

export function boxesOverlap(a, b, pad = 0.25) {
  return !(a.maxX < b.minX - pad || a.minX > b.maxX + pad || a.maxY < b.minY - pad || a.minY > b.maxY + pad);
}

export function shapeFromLoops(loops, fillRule = 'evenodd') {
  const segments = [];
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  loops.forEach((loop) => {
    loop.forEach((s) => {
      const box = segBBox(s);
      minX = Math.min(minX, box.minX);
      minY = Math.min(minY, box.minY);
      maxX = Math.max(maxX, box.maxX);
      maxY = Math.max(maxY, box.maxY);
      segments.push({ ...s, box });
    });
  });
  return {
    loops,
    segments,
    fillRule,
    bbox: isFinite(minX) ? { minX, minY, maxX, maxY } : { minX: 0, minY: 0, maxX: 0, maxY: 0 },
  };
}

export function evalSegPoint(seg, t) {
  if (!seg.isCurved) return lerpVec(seg.p0, seg.p3, t);
  return evalCubicBezier(seg.p0, seg.p1, seg.p2, seg.p3, t);
}

export function evalSegTangent(seg, t) {
  if (!seg.isCurved) {
    const dx = seg.p3.x - seg.p0.x;
    const dy = seg.p3.y - seg.p0.y;
    const len = Math.hypot(dx, dy);
    return len > 1e-8 ? { x: dx / len, y: dy / len } : { x: 1, y: 0 };
  }
  const mt = 1 - t;
  let dx =
    3 * mt * mt * (seg.p1.x - seg.p0.x) +
    6 * mt * t * (seg.p2.x - seg.p1.x) +
    3 * t * t * (seg.p3.x - seg.p2.x);
  let dy =
    3 * mt * mt * (seg.p1.y - seg.p0.y) +
    6 * mt * t * (seg.p2.y - seg.p1.y) +
    3 * t * t * (seg.p3.y - seg.p2.y);
  let len = Math.hypot(dx, dy);
  if (len < 1e-6) {
    // Fallback secant if control points coincide at endpoint
    const t2 = t < 0.5 ? Math.min(1, t + 0.02) : Math.max(0, t - 0.02);
    const pA = evalSegPoint(seg, t < 0.5 ? t : t2);
    const pB = evalSegPoint(seg, t < 0.5 ? t2 : t);
    dx = pB.x - pA.x;
    dy = pB.y - pA.y;
    len = Math.hypot(dx, dy);
  }
  return len > 1e-8 ? { x: dx / len, y: dy / len } : { x: 1, y: 0 };
}

export function reverseSeg(seg) {
  return {
    p0: { ...seg.p3 },
    p1: seg.isCurved ? { ...seg.p2 } : { ...seg.p3 },
    p2: seg.isCurved ? { ...seg.p1 } : { ...seg.p0 },
    p3: { ...seg.p0 },
    isCurved: seg.isCurved,
  };
}

export function cubicFlatness(p0, p1, p2, p3) {
  const dx = p3.x - p0.x;
  const dy = p3.y - p0.y;
  const len = Math.hypot(dx, dy);
  if (len < 1e-6) return Math.max(dist(p0, p1), dist(p0, p2));
  const d1 = Math.abs((p1.x - p0.x) * dy - (p1.y - p0.y) * dx) / len;
  const d2 = Math.abs((p2.x - p0.x) * dy - (p2.y - p0.y) * dx) / len;
  return Math.max(d1, d2);
}

/**
 * Exact horizontal ray casting for point-in-shape test over line & cubic Bezier loops.
 */
function countHorizontalRaySegment(pt, seg) {
  const box = seg.box || segBBox(seg);
  if (pt.y < box.minY - 1e-5 || pt.y > box.maxY + 1e-5 || box.maxX < pt.x - 1e-5) {
    return 0;
  }

  if (!seg.isCurved) {
    const y0 = seg.p0.y, y1 = seg.p3.y;
    if ((y0 > pt.y) === (y1 > pt.y)) return 0;
    const xHit = seg.p0.x + ((pt.y - y0) * (seg.p3.x - seg.p0.x)) / (y1 - y0);
    if (xHit > pt.x) return y1 > y0 ? 1 : -1;
    return 0;
  }

  let winding = 0;
  const walk = (p0, p1, p2, p3, depth) => {
    const minY = Math.min(p0.y, p1.y, p2.y, p3.y);
    const maxY = Math.max(p0.y, p1.y, p2.y, p3.y);
    const maxX = Math.max(p0.x, p1.x, p2.x, p3.x);
    if (pt.y < minY - 1e-6 || pt.y > maxY + 1e-6 || maxX < pt.x - 1e-6) return;
    if (depth >= 11 || cubicFlatness(p0, p1, p2, p3) < 0.004) {
      const y0 = p0.y, y1 = p3.y;
      if ((y0 > pt.y) !== (y1 > pt.y)) {
        const xHit = p0.x + ((pt.y - y0) * (p3.x - p0.x)) / (y1 - y0);
        if (xHit > pt.x) winding += y1 > y0 ? 1 : -1;
      }
      return;
    }
    const { q0, q2, r0, r1, s } = subdivideCubicAt(p0, p1, p2, p3, 0.5);
    walk(p0, q0, r0, s, depth + 1);
    walk(s, r1, q2, p3, depth + 1);
  };
  walk(seg.p0, seg.p1, seg.p2, seg.p3, 0);
  return winding;
}

export function isPointInWorldShape(pt, shapeData) {
  if (!shapeData || shapeData.segments.length === 0) return false;
  const b = shapeData.bbox;
  if (pt.x < b.minX || pt.x > b.maxX || pt.y < b.minY || pt.y > b.maxY) return false;
  // Tiny irrational Y-offset avoids exact vertex tie ambiguity while staying inside interior probe tolerance
  const testPt = { x: pt.x, y: pt.y + 1.37e-5 };
  let winding = 0;
  for (let i = 0; i < shapeData.segments.length; i++) {
    winding += countHorizontalRaySegment(testPt, shapeData.segments[i]);
  }
  if (shapeData.fillRule === 'evenodd') return Math.abs(winding) % 2 === 1;
  return winding !== 0;
}

function lineSegHitAll(a1, a2, b1, b2) {
  const dax = a2.x - a1.x, day = a2.y - a1.y;
  const dbx = b2.x - b1.x, dby = b2.y - b1.y;
  const denom = dax * dby - day * dbx;
  const lenA2 = dax * dax + day * day;
  const lenB2 = dbx * dbx + dby * dby;
  if (lenA2 < 1e-10 || lenB2 < 1e-10) return [];

  if (Math.abs(denom) < 1e-7 * Math.sqrt(lenA2 * lenB2)) {
    // Check collinearity distance
    const lenA = Math.sqrt(lenA2);
    const perp1 = Math.abs((b1.x - a1.x) * day - (b1.y - a1.y) * dax) / lenA;
    const perp2 = Math.abs((b2.x - a1.x) * day - (b2.y - a1.y) * dax) / lenA;
    if (perp1 > 0.02 || perp2 > 0.02) return [];
    const tb1 = ((b1.x - a1.x) * dax + (b1.y - a1.y) * day) / lenA2;
    const tb2 = ((b2.x - a1.x) * dax + (b2.y - a1.y) * day) / lenA2;
    const taMin = Math.max(0, Math.min(tb1, tb2));
    const taMax = Math.min(1, Math.max(tb1, tb2));
    if (taMax < taMin - 1e-4) return [];
    const out = [];
    [taMin, taMax].forEach((taRaw) => {
      const ta = clamp(taRaw, 0, 1);
      const px = a1.x + ta * dax;
      const py = a1.y + ta * day;
      const tb = clamp(((px - b1.x) * dbx + (py - b1.y) * dby) / lenB2, 0, 1);
      out.push({ ta, tb, pt: { x: px, y: py } });
    });
    return out;
  }

  const dx = b1.x - a1.x, dy = b1.y - a1.y;
  const ta = (dx * dby - dy * dbx) / denom;
  const tb = (dx * day - dy * dax) / denom;
  if (ta >= -1e-4 && ta <= 1 + 1e-4 && tb >= -1e-4 && tb <= 1 + 1e-4) {
    const tA = clamp(ta, 0, 1);
    const tB = clamp(tb, 0, 1);
    return [{ ta: tA, tb: tB, pt: { x: a1.x + tA * dax, y: a1.y + tA * day } }];
  }
  return [];
}

/**
 * Finds all intersections between two segments (line or cubic Bezier) with sub-0.02px precision.
 */
export function intersectWorldSegments(segA, segB) {
  const boxA = segA.box || segBBox(segA);
  const boxB = segB.box || segBBox(segB);
  if (!boxesOverlap(boxA, boxB, 0.35)) return [];

  if (!segA.isCurved && !segB.isCurved) {
    return lineSegHitAll(segA.p0, segA.p3, segB.p0, segB.p3);
  }

  const rawHits = [];

  const subdivideRec = (a0, a1, ap0, ap1, ap2, ap3, aCurved, b0, b1, bp0, bp1, bp2, bp3, bCurved, depth) => {
    const minAX = aCurved ? Math.min(ap0.x, ap1.x, ap2.x, ap3.x) : Math.min(ap0.x, ap3.x);
    const minAY = aCurved ? Math.min(ap0.y, ap1.y, ap2.y, ap3.y) : Math.min(ap0.y, ap3.y);
    const maxAX = aCurved ? Math.max(ap0.x, ap1.x, ap2.x, ap3.x) : Math.max(ap0.x, ap3.x);
    const maxAY = aCurved ? Math.max(ap0.y, ap1.y, ap2.y, ap3.y) : Math.max(ap0.y, ap3.y);

    const minBX = bCurved ? Math.min(bp0.x, bp1.x, bp2.x, bp3.x) : Math.min(bp0.x, bp3.x);
    const minBY = bCurved ? Math.min(bp0.y, bp1.y, bp2.y, bp3.y) : Math.min(bp0.y, bp3.y);
    const maxBX = bCurved ? Math.max(bp0.x, bp1.x, bp2.x, bp3.x) : Math.max(bp0.x, bp3.x);
    const maxBY = bCurved ? Math.max(bp0.y, bp1.y, bp2.y, bp3.y) : Math.max(bp0.y, bp3.y);

    if (maxAX < minBX - 0.15 || minAX > maxBX + 0.15 || maxAY < minBY - 0.15 || minAY > maxBY + 0.15) return;

    const flatA = aCurved ? cubicFlatness(ap0, ap1, ap2, ap3) : 0;
    const flatB = bCurved ? cubicFlatness(bp0, bp1, bp2, bp3) : 0;

    if (depth >= 13 || (flatA < 0.04 && flatB < 0.04)) {
      const hits = lineSegHitAll(ap0, ap3, bp0, bp3);
      for (const h of hits) {
        const ta = clamp(a0 + (a1 - a0) * h.ta, 0, 1);
        const tb = clamp(b0 + (b1 - b0) * h.tb, 0, 1);
        rawHits.push({ ta, tb, pt: lerpVec(evalSegPoint(segA, ta), evalSegPoint(segB, tb), 0.5) });
      }
      return;
    }

    const splitA = aCurved && (flatA >= flatB || !bCurved);
    if (splitA) {
      const am = (a0 + a1) * 0.5;
      const { q0, q2, r0, r1, s } = subdivideCubicAt(ap0, ap1, ap2, ap3, 0.5);
      subdivideRec(a0, am, ap0, q0, r0, s, true, b0, b1, bp0, bp1, bp2, bp3, bCurved, depth + 1);
      subdivideRec(am, a1, s, r1, q2, ap3, true, b0, b1, bp0, bp1, bp2, bp3, bCurved, depth + 1);
    } else {
      const bm = (b0 + b1) * 0.5;
      const { q0, q2, r0, r1, s } = subdivideCubicAt(bp0, bp1, bp2, bp3, 0.5);
      subdivideRec(a0, a1, ap0, ap1, ap2, ap3, aCurved, b0, bm, bp0, q0, r0, s, true, depth + 1);
      subdivideRec(a0, a1, ap0, ap1, ap2, ap3, aCurved, bm, b1, s, r1, q2, bp3, true, depth + 1);
    }
  };

  subdivideRec(
    0, 1, segA.p0, segA.p1, segA.p2, segA.p3, segA.isCurved,
    0, 1, segB.p0, segB.p1, segB.p2, segB.p3, segB.isCurved,
    0
  );

  // Deduplicate close hits
  const out = [];
  rawHits.sort((u, v) => u.ta - v.ta);
  for (const h of rawHits) {
    if (out.every((prev) => Math.abs(prev.ta - h.ta) > 8e-4 || Math.abs(prev.tb - h.tb) > 8e-4)) {
      out.push(h);
    }
  }
  return out;
}

export function splitSegmentAtParams(seg, params) {
  const sorted = params
    .map((t) => clamp(t, 0, 1))
    .filter((t) => t > SPLIT_T_EPS && t < 1 - SPLIT_T_EPS)
    .sort((a, b) => a - b);

  const unique = [];
  for (const t of sorted) {
    if (unique.length === 0 || t - unique[unique.length - 1] > SPLIT_T_EPS) {
      unique.push(t);
    }
  }
  if (unique.length === 0) return [seg];

  const out = [];
  let rem = seg;
  let prevT = 0;

  for (const t of unique) {
    const u = (t - prevT) / (1 - prevT);
    if (u <= SPLIT_T_EPS || u >= 1 - SPLIT_T_EPS) continue;
    if (!rem.isCurved) {
      const splitPt = lerpVec(rem.p0, rem.p3, u);
      out.push({ p0: rem.p0, p1: rem.p0, p2: splitPt, p3: splitPt, isCurved: false });
      rem = { p0: splitPt, p1: splitPt, p2: rem.p3, p3: rem.p3, isCurved: false };
    } else {
      const { q0, q2, r0, r1, s } = subdivideCubicAt(rem.p0, rem.p1, rem.p2, rem.p3, u);
      out.push({ p0: rem.p0, p1: q0, p2: r0, p3: s, isCurved: true });
      rem = { p0: s, p1: r1, p2: q2, p3: rem.p3, isCurved: true };
    }
    prevT = t;
  }
  out.push(rem);
  return out.filter((s) => dist(s.p0, s.p3) > MIN_SEG_LEN || s.isCurved);
}

export function findMinDistanceToOtherSegments(pt, selfIdx, allSegs) {
  let minD = Infinity;
  for (let i = 0; i < allSegs.length; i++) {
    if (i === selfIdx) continue;
    const s = allSegs[i];
    const b = s.box || segBBox(s);
    if (pt.x < b.minX - 1 || pt.x > b.maxX + 1 || pt.y < b.minY - 1 || pt.y > b.maxY + 1) continue;
    const dMid = dist(pt, evalSegPoint(s, 0.5));
    const d0 = dist(pt, s.p0);
    const d3 = dist(pt, s.p3);
    minD = Math.min(minD, dMid, d0, d3);
  }
  return minD;
}

export function snapVerticesAndDeduplicate(edges) {
  if (edges.length === 0) return [];
  const points = [];
  const snapPt = (p) => {
    for (let i = 0; i < points.length; i++) {
      if (Math.hypot(points[i].x - p.x, points[i].y - p.y) <= VERTEX_SNAP_EPS) {
        return points[i];
      }
    }
    const np = { x: p.x, y: p.y };
    points.push(np);
    return np;
  };

  const snapped = edges.map((e) => {
    const p0 = snapPt(e.p0);
    const p3 = snapPt(e.p3);
    return {
      ...e,
      p0,
      p3,
      p1: e.isCurved ? { ...e.p1 } : { ...p0 },
      p2: e.isCurved ? { ...e.p2 } : { ...p3 },
    };
  });

  // Deduplicate identical/coincident split segments
  const unique = [];
  for (const s of snapped) {
    if (!s.isCurved && s.p0 === s.p3) continue;
    if (dist(s.p0, s.p3) < MIN_SEG_LEN && (!s.isCurved || cubicFlatness(s.p0, s.p1, s.p2, s.p3) < 0.02)) continue;
    const mid = evalSegPoint(s, 0.5);
    const dup = unique.some((u) => {
      const sameEnds = (u.p0 === s.p0 && u.p3 === s.p3) || (u.p0 === s.p3 && u.p3 === s.p0);
      if (!sameEnds) return false;
      const uMid = evalSegPoint(u, 0.5);
      return dist(mid, uMid) < 0.06;
    });
    if (!dup) {
      unique.push({ ...s, box: segBBox(s) });
    }
  }
  return unique;
}

export function stitchDirectedEdgesToLoops(directedEdges) {
  if (directedEdges.length === 0) return [];

  // Re-snap vertex references cleanly
  const points = [];
  const resolvePt = (p) => {
    for (let i = 0; i < points.length; i++) {
      if (Math.hypot(points[i].x - p.x, points[i].y - p.y) <= VERTEX_SNAP_EPS) {
        return points[i];
      }
    }
    const np = { x: p.x, y: p.y, key: `v${points.length}` };
    points.push(np);
    return np;
  };

  const halfEdges = directedEdges.map((e, idx) => {
    const startV = resolvePt(e.p0);
    const endV = resolvePt(e.p3);
    const tanStart = evalSegTangent(e, 0.02);
    const tanEnd = evalSegTangent(e, 0.98);
    return {
      id: idx,
      seg: {
        p0: { x: startV.x, y: startV.y },
        p1: e.isCurved ? e.p1 : { x: startV.x, y: startV.y },
        p2: e.isCurved ? e.p2 : { x: endV.x, y: endV.y },
        p3: { x: endV.x, y: endV.y },
        isCurved: e.isCurved,
      },
      startKey: startV.key,
      endKey: endV.key,
      tanStart,
      tanEnd,
      used: false,
    };
  });

  const outMap = new Map();
  halfEdges.forEach((he) => {
    if (!outMap.has(he.startKey)) outMap.set(he.startKey, []);
    outMap.get(he.startKey).push(he);
  });

  const loops = [];

  for (const startEdge of halfEdges) {
    if (startEdge.used) continue;
    const chain = [];
    let curr = startEdge;
    let guard = 0;

    while (curr && !curr.used && guard < 10000) {
      guard++;
      curr.used = true;
      chain.push(curr);
      if (curr.endKey === startEdge.startKey) break;

      const candidates = (outMap.get(curr.endKey) || []).filter((c) => !c.used);
      if (candidates.length === 0) break;

      if (candidates.length === 1) {
        curr = candidates[0];
      } else {
        // Choose sharpest turn hugging the keptLeft region
        const e1 = { x: -curr.tanEnd.x, y: -curr.tanEnd.y };
        const e2 = { x: -curr.tanEnd.y, y: curr.tanEnd.x };
        let best = candidates[0];
        let bestAng = Infinity;
        for (const cand of candidates) {
          let ang = Math.atan2(
            cand.tanStart.x * e2.x + cand.tanStart.y * e2.y,
            cand.tanStart.x * e1.x + cand.tanStart.y * e1.y
          );
          if (ang <= 1e-6) ang += Math.PI * 2;
          if (ang < bestAng) {
            bestAng = ang;
            best = cand;
          }
        }
        curr = best;
      }
    }

    if (chain.length >= 2 && chain[chain.length - 1].endKey === startEdge.startKey) {
      loops.push(chain.map((he) => he.seg));
    }
  }

  return loops;
}

export function sampleLoopPolygon(loop) {
  const pts = [];
  loop.forEach((seg) => {
    if (!seg.isCurved) {
      pts.push(seg.p0);
    } else {
      for (let i = 0; i < 12; i++) {
        pts.push(evalCubicBezier(seg.p0, seg.p1, seg.p2, seg.p3, i / 12));
      }
    }
  });
  return pts;
}

export function computePolygonArea(poly) {
  if (!poly || poly.length < 3) return 0;
  let sum = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return Math.abs(sum) * 0.5;
}

export function getStrictLoopInteriorPoint(loop) {
  const poly = sampleLoopPolygon(loop);
  if (poly.length < 3) return null;
  let minY = Infinity, maxY = -Infinity;
  for (const p of poly) {
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  const fractions = [0.5, 0.37, 0.63, 0.23, 0.77];
  for (const f of fractions) {
    const y = minY + (maxY - minY) * f;
    const xs = [];
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const yi = poly[i].y, yj = poly[j].y;
      if ((yi > y) !== (yj > y)) {
        xs.push(poly[i].x + ((y - yi) * (poly[j].x - poly[i].x)) / (yj - yi));
      }
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      if (xs[k + 1] - xs[k] > 0.05) {
        return { x: (xs[k] + xs[k + 1]) * 0.5, y };
      }
    }
  }
  return poly[0];
}

export function simplifyCollinearLoopSegments(loop) {
  if (loop.length <= 2) return loop;
  const out = [];
  for (const s of loop) {
    const prev = out[out.length - 1];
    if (prev && !prev.isCurved && !s.isCurved) {
      const dx1 = prev.p3.x - prev.p0.x, dy1 = prev.p3.y - prev.p0.y;
      const dx2 = s.p3.x - s.p0.x, dy2 = s.p3.y - s.p0.y;
      const l1 = Math.hypot(dx1, dy1), l2 = Math.hypot(dx2, dy2);
      if (l1 > 1e-6 && l2 > 1e-6) {
        const dot = (dx1 * dx2 + dy1 * dy2) / (l1 * l2);
        const cross = Math.abs(dx1 * dy2 - dy1 * dx2) / (l1 * l2);
        if (dot > 0.9999 && cross < 1e-3) {
          prev.p3 = s.p3;
          prev.p2 = s.p3;
          continue;
        }
      }
    }
    out.push({ ...s });
  }
  if (out.length > 2) {
    const first = out[0], last = out[out.length - 1];
    if (!first.isCurved && !last.isCurved) {
      const dx1 = last.p3.x - last.p0.x, dy1 = last.p3.y - last.p0.y;
      const dx2 = first.p3.x - first.p0.x, dy2 = first.p3.y - first.p0.y;
      const l1 = Math.hypot(dx1, dy1), l2 = Math.hypot(dx2, dy2);
      if (l1 > 1e-6 && l2 > 1e-6) {
        const dot = (dx1 * dx2 + dy1 * dy2) / (l1 * l2);
        const cross = Math.abs(dx1 * dy2 - dy1 * dx2) / (l1 * l2);
        if (dot > 0.9999 && cross < 1e-3) {
          first.p0 = last.p0;
          first.p1 = last.p0;
          out.pop();
        }
      }
    }
  }
  return out;
}

/**
 * Nests closed loops into independent outer-with-holes shape groups.
 */
export function groupLoopsIntoShapes(rawLoops) {
  const valid = rawLoops
    .map((l) => simplifyCollinearLoopSegments(l))
    .map((loop) => {
      const poly = sampleLoopPolygon(loop);
      return { loop, poly, area: computePolygonArea(poly) };
    })
    .filter((item) => item.loop.length >= 2 && item.area >= MIN_LOOP_AREA);

  if (valid.length === 0) return [];
  if (valid.length === 1) return [[valid[0].loop]];

  valid.sort((a, b) => b.area - a.area);
  const shapes = valid.map((v) => shapeFromLoops([v.loop], 'evenodd'));
  const depths = new Array(valid.length).fill(0);
  const parentIdx = new Array(valid.length).fill(-1);

  for (let i = 0; i < valid.length; i++) {
    const pt = getStrictLoopInteriorPoint(valid[i].loop);
    if (!pt) continue;
    let count = 0;
    let directParent = -1;
    for (let j = 0; j < valid.length; j++) {
      if (i === j || valid[j].area <= valid[i].area * 1.01) continue;
      if (isPointInWorldShape(pt, shapes[j])) {
        count++;
        directParent = j; // valid is sorted descending, so last containing j is smallest container
      }
    }
    depths[i] = count;
    parentIdx[i] = directParent;
  }

  const outGroups = [];
  valid.forEach((v, i) => {
    if (depths[i] % 2 === 0) {
      const holes = [];
      valid.forEach((h, hIdx) => {
        if (depths[hIdx] % 2 === 1 && parentIdx[hIdx] === i) {
          holes.push(h.loop);
        }
      });
      outGroups.push([v.loop, ...holes]);
    }
  });

  return outGroups;
}

/**
 * Core Planar Bezier Boolean Engine on two World Shapes:
 * Evaluates arbitrary predicate `opPred(inA, inB)` preserving exact cubic Beziers.
 */
export function booleanWorldShapes(shapeA, shapeB, op) {
  if (!shapeA || shapeA.segments.length === 0) return [];
  if (!shapeB || shapeB.segments.length === 0) {
    return op === 'subtract' || op === 'union' ? [shapeA.loops] : [];
  }

  const pred =
    op === 'subtract'
      ? (a, b) => a && !b
      : op === 'intersect'
      ? (a, b) => a && b
      : op === 'union'
      ? (a, b) => a || b
      : (a, b) => a !== b;

  // Fast AABB non-overlap shortcut
  if (!boxesOverlap(shapeA.bbox, shapeB.bbox, 0.5)) {
    if (op === 'subtract') return [shapeA.loops];
    if (op === 'intersect') return [];
    if (op === 'union' || op === 'xor') return [[...shapeA.loops], [...shapeB.loops]];
  }

  const hitsA = shapeA.segments.map(() => []);
  const hitsB = shapeB.segments.map(() => []);
  let anyIntersection = false;

  for (let i = 0; i < shapeA.segments.length; i++) {
    for (let j = 0; j < shapeB.segments.length; j++) {
      const hits = intersectWorldSegments(shapeA.segments[i], shapeB.segments[j]);
      if (hits.length > 0) {
        anyIntersection = true;
        hits.forEach((h) => {
          hitsA[i].push(h.ta);
          hitsB[j].push(h.tb);
        });
      }
    }
  }

  // Self-intersection splits (rare, handles user-drawn figure-8 paths cleanly)
  for (let i = 0; i < shapeA.segments.length; i++) {
    for (let j = i + 2; j < shapeA.segments.length; j++) {
      const hits = intersectWorldSegments(shapeA.segments[i], shapeA.segments[j]);
      hits.forEach((h) => {
        if (h.ta > 1e-3 && h.ta < 1 - 1e-3) hitsA[i].push(h.ta);
        if (h.tb > 1e-3 && h.tb < 1 - 1e-3) hitsA[j].push(h.tb);
      });
    }
  }

  const splitA = [];
  shapeA.segments.forEach((s, idx) => {
    splitA.push(...splitSegmentAtParams(s, hitsA[idx]));
  });
  const splitB = [];
  shapeB.segments.forEach((s, idx) => {
    splitB.push(...splitSegmentAtParams(s, hitsB[idx]));
  });

  const allUnique = snapVerticesAndDeduplicate([...splitA, ...splitB]);
  const directedKept = [];

  for (let i = 0; i < allUnique.length; i++) {
    const seg = allUnique[i];
    const mid = evalSegPoint(seg, 0.5);
    const tan = evalSegTangent(seg, 0.5);
    const nx = -tan.y;
    const ny = tan.x;
    const minNear = findMinDistanceToOtherSegments(mid, i, allUnique);
    const eps = minNear < 0.16 ? clamp(minNear * 0.25, 0.002, 0.04) : 0.05;

    const pL = { x: mid.x + nx * eps, y: mid.y + ny * eps };
    const pR = { x: mid.x - nx * eps, y: mid.y - ny * eps };

    const keepL = pred(isPointInWorldShape(pL, shapeA), isPointInWorldShape(pL, shapeB));
    const keepR = pred(isPointInWorldShape(pR, shapeA), isPointInWorldShape(pR, shapeB));

    if (keepL && !keepR) directedKept.push(seg);
    else if (!keepL && keepR) directedKept.push(reverseSeg(seg));
  }

  if (directedKept.length === 0) return [];
  const rawLoops = stitchDirectedEdgesToLoops(directedKept);
  const grouped = groupLoopsIntoShapes(rawLoops);
  return grouped;
}

/**
 * Resolves self-intersections and overlapping winding regions inside world-space loops
 * using the SVG nonzero winding rule, returning clean non-overlapping outer+hole loop groups.
 */
export function resolveNonZeroUnion(loops) {
  if (!loops || loops.length === 0) return [];
  const rawShape = shapeFromLoops(loops, 'nonzero');
  if (rawShape.segments.length === 0) return [];

  const hits = rawShape.segments.map(() => []);
  for (let i = 0; i < rawShape.segments.length; i++) {
    for (let j = i + 1; j < rawShape.segments.length; j++) {
      const pairHits = intersectWorldSegments(rawShape.segments[i], rawShape.segments[j]);
      pairHits.forEach((h) => {
        if (h.ta > 1e-3 && h.ta < 1 - 1e-3) hits[i].push(h.ta);
        if (h.tb > 1e-3 && h.tb < 1 - 1e-3) hits[j].push(h.tb);
      });
    }
  }

  const splitSegs = [];
  rawShape.segments.forEach((s, idx) => {
    splitSegs.push(...splitSegmentAtParams(s, hits[idx]));
  });

  const allUnique = snapVerticesAndDeduplicate(splitSegs);
  const directedKept = [];

  for (let i = 0; i < allUnique.length; i++) {
    const seg = allUnique[i];
    const mid = evalSegPoint(seg, 0.5);
    const tan = evalSegTangent(seg, 0.5);
    const nx = -tan.y;
    const ny = tan.x;
    const minNear = findMinDistanceToOtherSegments(mid, i, allUnique);
    const eps = minNear < 0.16 ? clamp(minNear * 0.25, 0.002, 0.04) : 0.05;

    const pL = { x: mid.x + nx * eps, y: mid.y + ny * eps };
    const pR = { x: mid.x - nx * eps, y: mid.y - ny * eps };

    const keepL = isPointInWorldShape(pL, rawShape);
    const keepR = isPointInWorldShape(pR, rawShape);

    if (keepL && !keepR) directedKept.push(seg);
    else if (!keepL && keepR) directedKept.push(reverseSeg(seg));
  }

  if (directedKept.length === 0) return [];
  const stitched = stitchDirectedEdgesToLoops(directedKept);
  return groupLoopsIntoShapes(stitched);
}

export function unionWorldShapesList(shapes) {
  if (!shapes || shapes.length === 0) return null;
  let acc = shapes[0];
  for (let i = 1; i < shapes.length; i++) {
    const grouped = booleanWorldShapes(acc, shapes[i], 'union');
    const combinedLoops = grouped.flat();
    acc = shapeFromLoops(combinedLoops, 'evenodd');
  }
  return acc;
}

/**
 * Extracts the cutting WorldShape of a single leaf object:
 * - If unfilled with a visible stroke, expands the exact border outline loops with stroke thickness.
 * - Otherwise extracts the closed boundary loops.
 */
export function extractCutterWorldShapeFromLeaf(doc, obj, overridesMap = null) {
  if (!doc || !obj || !obj.visible) return null;
  if (shouldCutWithStroke(obj)) {
    const strokeLoops = extractObjectStrokeWorldLoops(doc, obj, overridesMap);
    if (!strokeLoops || strokeLoops.length === 0) return null;
    return shapeFromLoops(strokeLoops, strokeLoops.length > 1 ? 'evenodd' : 'nonzero');
  }
  return extractWorldLoopsFromLeaf(doc, obj, overridesMap);
}

/**
 * Extracts a single unified WorldShape from a cutter object (shape, path, or group).
 */
export function extractCutterWorldShape(doc, cutterId, overridesMap = null) {
  const cutterObj = overridesMap?.[cutterId] || doc.objects?.[cutterId];
  if (!cutterObj || !cutterObj.visible) return null;

  if (cutterObj.kind !== 'group') {
    return extractCutterWorldShapeFromLeaf(doc, cutterObj, overridesMap);
  }

  const leafIds = collectGroupVectorLeafIds(doc, cutterObj.id);
  const shapes = leafIds
    .map((lid) => extractCutterWorldShapeFromLeaf(doc, overridesMap?.[lid] || doc.objects?.[lid], overridesMap))
    .filter(Boolean);

  if (shapes.length === 0) return null;
  if (shapes.length === 1) return shapes[0];
  return unionWorldShapesList(shapes);
}

/**
 * Performs a Bezier boolean operation between two leaf vector objects while supporting
 * unfilled stroked cutters (closed unfilled shapes, open paths, and lines) using their stroke thickness.
 */
export function performStrokeAwareBooleanOperation(doc, objA, objB, op) {
  if (!doc || !objA || !objB) return [];
  const shapeA = extractCutterWorldShapeFromLeaf(doc, objA);
  const shapeB = extractCutterWorldShapeFromLeaf(doc, objB);
  if (!shapeA || !shapeB) return [];

  const mappedOp = op === 'difference' ? 'xor' : op;
  const groups = booleanWorldShapes(shapeA, shapeB, mappedOp);
  if (!groups || groups.length === 0) return [];

  const names = { union: 'União', subtract: 'Subtração', intersect: 'Interseção', difference: 'Diferença' };
  const baseName = names[op] || 'Booleana';
  return groups.map((worldLoops, idx) =>
    worldLoopsToPathObject(
      doc,
      objA,
      worldLoops,
      createId('obj'),
      groups.length > 1 ? `${baseName} ${idx + 1}` : baseName
    )
  );
}

/**
 * Converts a list of world-space closed segment loops into an editable IllustraApp `kind: 'path'` object,
 * preserving style, opacity, blendMode, effects, layer, and parent group coordinate space.
 */
export function worldLoopsToPathObject(doc, templateObj, worldLoops, newId, newName, overridesMap = null) {
  const parentId = templateObj.parentId || null;
  const subpaths = worldLoops.map((loop) => {
    const anchors = loop.map((seg, idx) => {
      const prevSeg = loop[(idx - 1 + loop.length) % loop.length];
      const pt = worldToParentChildFrame(doc, parentId, seg.p0, overridesMap);
      const inH = prevSeg.isCurved ? worldToParentChildFrame(doc, parentId, prevSeg.p2, overridesMap) : null;
      const outH = seg.isCurved ? worldToParentChildFrame(doc, parentId, seg.p1, overridesMap) : null;
      return {
        id: createId('vtx'),
        x: pt.x,
        y: pt.y,
        inHandle: inH,
        outHandle: outH,
        type: (inH || outH) ? 'cusp' : 'corner',
      };
    });
    return {
      id: createId('sub'),
      closed: true,
      anchors,
    };
  });

  // Compute tight axis-aligned bounding box in parent frame
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  subpaths.forEach((sp) => {
    sp.anchors.forEach((a) => {
      minX = Math.min(minX, a.x); minY = Math.min(minY, a.y);
      maxX = Math.max(maxX, a.x); maxY = Math.max(maxY, a.y);
      if (a.inHandle) {
        minX = Math.min(minX, a.inHandle.x); minY = Math.min(minY, a.inHandle.y);
        maxX = Math.max(maxX, a.inHandle.x); maxY = Math.max(maxY, a.inHandle.y);
      }
      if (a.outHandle) {
        minX = Math.min(minX, a.outHandle.x); minY = Math.min(minY, a.outHandle.y);
        maxX = Math.max(maxX, a.outHandle.x); maxY = Math.max(maxY, a.outHandle.y);
      }
    });
  });

  const base = createPathObject(subpaths[0].anchors, true, templateObj.artboardId, templateObj.layerId, newName || templateObj.name);
  base.id = newId;
  base.parentId = parentId;
  base.visible = templateObj.visible !== false;
  base.locked = Boolean(templateObj.locked);
  base.lockPosition = Boolean(templateObj.lockPosition);
  base.lockTransform = Boolean(templateObj.lockTransform);
  base.lockAppearance = Boolean(templateObj.lockAppearance);
  base.lockContent = Boolean(templateObj.lockContent);
  base.lockCanvasSelect = Boolean(templateObj.lockCanvasSelect);
  base.opacity = templateObj.opacity ?? 1;
  base.blendMode = templateObj.blendMode || 'normal';
  base.printable = templateObj.printable !== false;
  base.exportable = templateObj.exportable !== false;
  base.fill = cloneDeep(templateObj.fill);
  base.stroke = cloneDeep(templateObj.stroke);
  base.effects = cloneDeep(templateObj.effects || []);
  if (templateObj.bindings) base.bindings = cloneDeep(templateObj.bindings);
  if (subpaths.length > 1) base.fillRule = 'evenodd';
  else if (templateObj.fillRule) base.fillRule = templateObj.fillRule;

  // Normalize anchors to local [0..w, 0..h]
  if (isFinite(minX)) {
    const localSubs = subpaths.map((sp) => ({
      ...sp,
      anchors: sp.anchors.map((a) => ({
        ...a,
        x: a.x - minX,
        y: a.y - minY,
        inHandle: a.inHandle ? { x: a.inHandle.x - minX, y: a.inHandle.y - minY } : null,
        outHandle: a.outHandle ? { x: a.outHandle.x - minX, y: a.outHandle.y - minY } : null,
      })),
    }));
    const applied = applySubpathsToObject(base, localSubs);
    applied.transform = {
      ...applied.transform,
      x: minX,
      y: minY,
      width: Math.max(2, maxX - minX),
      height: Math.max(2, maxY - minY),
    };
    return normalizePathObjectWorld(applied);
  }
  return base;
}

/**
 * Returns cuttable leaf vector objects ordered bottom-to-top on the active artboard.
 */
function getEligibleTargetLeafIds(doc, cutterId, overridesMap = null, isolatedItem = null) {
  const excludedIds = new Set([cutterId]);
  const cutterObj = overridesMap?.[cutterId] || doc.objects?.[cutterId];
  if (cutterObj?.kind === 'group') {
    const walkExc = (gid) => {
      excludedIds.add(gid);
      const g = overridesMap?.[gid] || doc.objects?.[gid];
      if (g?.kind === 'group') (g.childIds || []).forEach(walkExc);
    };
    walkExc(cutterId);
  }

  const orderedIds = [];
  const layerMap = new Map((doc.layers || []).map((l) => [l.id, l]));

  const walkObj = (oid) => {
    if (excludedIds.has(oid)) return;
    const o = overridesMap?.[oid] || doc.objects?.[oid];
    if (!o || o.artboardId !== doc.activeArtboardId) return;
    if (o.kind === 'group') {
      (o.childIds || []).forEach(walkObj);
    } else if (isVectorCuttableObject(o)) {
      if (!isObjectEffectivelyVisible(doc, oid)) return;
      const lck = getEffectiveObjectLock(doc, oid);
      if (lck.locked || lck.lockContent) return;
      orderedIds.push(oid);
    }
  };

  const walkLayer = (layer) => {
    if (!layer || layer.visible === false || layer.locked) return;
    (layer.objectIds || []).forEach((oid) => {
      const o = overridesMap?.[oid] || doc.objects?.[oid];
      if (o && o.parentId === null) walkObj(oid);
    });
    (layer.childLayerIds || []).forEach((cid) => walkLayer(layerMap.get(cid)));
  };

  (doc.layers || []).filter((l) => !l.parentLayerId).forEach(walkLayer);

  if (isolatedItem && (isolatedItem.kind === 'group' || isolatedItem.kind === 'object')) {
    const allowed = new Set([isolatedItem.id]);
    const walkIso = (oid) => {
      const o = doc.objects?.[oid];
      if (o?.kind === 'group') (o.childIds || []).forEach((cid) => { allowed.add(cid); walkIso(cid); });
    };
    walkIso(isolatedItem.id);
    return orderedIds.filter((id) => allowed.has(id));
  }

  return orderedIds;
}

function loopsOverlapAreaSignificant(shapeA, shapeB) {
  if (!boxesOverlap(shapeA.bbox, shapeB.bbox, 0.2)) return false;
  const inter = booleanWorldShapes(shapeA, shapeB, 'intersect');
  if (inter.length === 0) return false;
  return inter.some((grp) => computePolygonArea(sampleLoopPolygon(grp[0])) >= MIN_LOOP_AREA);
}

/**
 * Analyzes an Object Cutter session in real time WITHOUT mutating `doc`.
 */
export function analyzeObjectCutterOperation(doc, session, config = {}, isolatedItem = null) {
  const cfg = { ...OBJECT_CUTTER_DEFAULT_CONFIG, ...(config || {}) };
  const cutterId = session?.cutterId;
  if (!doc || !cutterId || !doc.objects?.[cutterId]) {
    return {
      hasIntersection: false,
      cutterId: null,
      cutterName: null,
      cutterShape: null,
      targetIds: [],
      targetNames: [],
      resultsByTargetId: new Map(),
      keptLoopsPreview: [],
      removedLoopsPreview: [],
      allResultCount: 0,
    };
  }

  const overridesMap = buildEffectiveOverridesMap(doc, session.liveOverrides);
  const cutterObj = overridesMap?.[cutterId] || doc.objects[cutterId];
  const cutterUsesStroke = cutterObj?.kind === 'group'
    ? collectGroupVectorLeafIds(doc, cutterId).some((lid) => shouldCutWithStroke(overridesMap?.[lid] || doc.objects?.[lid]))
    : shouldCutWithStroke(cutterObj);
  const cutterShape = extractCutterWorldShape(doc, cutterId, overridesMap);
  if (!cutterShape || cutterShape.segments.length === 0) {
    return {
      hasIntersection: false,
      cutterId,
      cutterName: cutterObj?.name || 'Cortador',
      cutterUsesStroke,
      cutterShape: null,
      targetIds: [],
      targetNames: [],
      resultsByTargetId: new Map(),
      keptLoopsPreview: [],
      removedLoopsPreview: [],
      allResultCount: 0,
    };
  }

  const candidates = getEligibleTargetLeafIds(doc, cutterId, overridesMap, isolatedItem);
  const targetIds = [];
  const targetNames = [];
  const resultsByTargetId = new Map();
  const keptLoopsPreview = [];
  const removedLoopsPreview = [];
  let allResultCount = 0;

  // Iterate top-to-bottom visually
  for (let i = candidates.length - 1; i >= 0; i--) {
    const tid = candidates[i];
    const tObj = overridesMap?.[tid] || doc.objects[tid];
    const tShape = extractWorldLoopsFromLeaf(doc, tObj, overridesMap);
    if (!tShape) continue;

    if (!boxesOverlap(cutterShape.bbox, tShape.bbox, 0.2)) continue;
    const interGroups = booleanWorldShapes(tShape, cutterShape, 'intersect');
    const hasRealOverlap = interGroups.some((grp) => computePolygonArea(sampleLoopPolygon(grp[0])) >= MIN_LOOP_AREA);
    if (!hasRealOverlap) continue;

    const subGroups = booleanWorldShapes(tShape, cutterShape, 'subtract');
    let finalGroups = [];
    let removedGroups = [];

    if (cfg.mode === 'subtract') {
      if (!cfg.invertCut) {
        finalGroups = subGroups;
        removedGroups = interGroups;
      } else {
        finalGroups = interGroups;
        removedGroups = subGroups;
      }
    } else if (cfg.mode === 'intersect') {
      if (!cfg.invertCut) {
        finalGroups = interGroups;
        removedGroups = subGroups;
      } else {
        finalGroups = subGroups;
        removedGroups = interGroups;
      }
    } else {
      // 'divide' splits target into outside + overlapping independent fragments
      finalGroups = cfg.invertCut ? [...interGroups, ...subGroups] : [...subGroups, ...interGroups];
      removedGroups = [];
    }

    targetIds.push(tid);
    targetNames.push(tObj.name || 'Objeto');
    resultsByTargetId.set(tid, {
      targetObj: tObj,
      finalGroups,
      removedGroups,
      interGroups,
      subGroups,
    });
    allResultCount += finalGroups.length;
    keptLoopsPreview.push(...finalGroups);
    removedLoopsPreview.push(...removedGroups);

    if (!cfg.cutBelow) break;
  }

  return {
    hasIntersection: targetIds.length > 0,
    cutterId,
    cutterName: cutterObj?.name || 'Cortador',
    cutterUsesStroke,
    cutterShape,
    targetIds,
    targetNames,
    resultsByTargetId,
    keptLoopsPreview,
    removedLoopsPreview,
    allResultCount,
  };
}

/**
 * Commits the Object Cutter operation on a cloned document, producing real editable vector paths
 * in the exact z-order & group hierarchy. Returns { nextDoc, createdIds, affectedCount, label }.
 */
export function executeObjectCutterCommit(doc, session, config = {}, isolatedItem = null) {
  const cfg = { ...OBJECT_CUTTER_DEFAULT_CONFIG, ...(config || {}) };
  const analysis = analyzeObjectCutterOperation(doc, session, cfg, isolatedItem);
  if (!analysis.hasIntersection) {
    return {
      nextDoc: doc,
      createdIds: [],
      affectedCount: 0,
      label: '',
    };
  }

  const next = cloneDeep(doc);
  const overridesMap = buildEffectiveOverridesMap(next, session.liveOverrides);
  const createdIds = [];

  const modeLabels = {
    subtract: cfg.invertCut ? 'Estilete por Objeto (Subtração Invertida)' : 'Estilete por Objeto (Subtração)',
    divide: 'Estilete por Objeto (Divisão)',
    intersect: cfg.invertCut ? 'Estilete por Objeto (Interseção Invertida)' : 'Estilete por Objeto (Interseção)',
  };

  for (const [tid, entry] of analysis.resultsByTargetId.entries()) {
    const origObj = next.objects[tid];
    if (!origObj) continue;

    const newObjs = entry.finalGroups.map((worldLoops, idx) => {
      const nid = createId('obj');
      const suffix = entry.finalGroups.length > 1 ? ` (${idx + 1})` : '';
      return worldLoopsToPathObject(next, origObj, worldLoops, nid, `${origObj.name}${suffix}`, overridesMap);
    });

    const newIds = newObjs.map((o) => o.id);
    createdIds.push(...newIds);

    // Replace origId in parent group or layer in exact z-order slot
    if (origObj.parentId && next.objects[origObj.parentId]?.kind === 'group') {
      const grp = next.objects[origObj.parentId];
      const idx = grp.childIds.indexOf(tid);
      if (idx >= 0) grp.childIds.splice(idx, 1, ...newIds);
      else grp.childIds.push(...newIds);
    } else {
      const layer = next.layers.find((l) => l.id === origObj.layerId);
      if (layer) {
        const idx = layer.objectIds.indexOf(tid);
        if (idx >= 0) layer.objectIds.splice(idx, 1, ...newIds);
        else layer.objectIds.push(...newIds);
      }
    }

    delete next.objects[tid];
    newObjs.forEach((no) => {
      next.objects[no.id] = no;
    });
  }

  // Handle keepCutter: apply positioned cutter transform OR remove cutter cleanly
  const cutterId = analysis.cutterId;
  if (cfg.keepCutter) {
    if (session?.liveOverrides?.transforms) {
      Object.entries(session.liveOverrides.transforms).forEach(([id, tr]) => {
        if (next.objects[id]) next.objects[id].transform = cloneDeep(tr);
      });
    }
    if (session?.liveOverrides?.objects) {
      Object.entries(session.liveOverrides.objects).forEach(([id, obj]) => {
        if (next.objects[id]) next.objects[id] = cloneDeep(obj);
      });
    }
  } else if (next.objects[cutterId]) {
    const collectDel = (id, acc = []) => {
      acc.push(id);
      const o = next.objects[id];
      if (o?.kind === 'group') (o.childIds || []).forEach((cid) => collectDel(cid, acc));
      return acc;
    };
    const cutterObj = next.objects[cutterId];
    if (cutterObj.parentId && next.objects[cutterObj.parentId]?.kind === 'group') {
      const pGrp = next.objects[cutterObj.parentId];
      pGrp.childIds = (pGrp.childIds || []).filter((cid) => cid !== cutterId);
    }
    next.layers.forEach((l) => {
      l.objectIds = (l.objectIds || []).filter((oid) => oid !== cutterId);
    });
    collectDel(cutterId).forEach((did) => delete next.objects[did]);
  }

  normalizeLayerTree(next);

  return {
    nextDoc: next,
    createdIds,
    affectedCount: analysis.targetIds.length,
    label: `${modeLabels[cfg.mode] || 'Estilete por Objeto'}: ${analysis.targetIds.length} alvo(s)`,
  };
}

/**
 * Converts world-space loop groups directly into SVG path `d` string for live canvas preview overlays.
 */
export function worldLoopsToSvgPath(loops) {
  if (!loops || loops.length === 0) return '';
  return loops
    .filter((loop) => loop && loop.length > 0)
    .map((loop) => {
      const parts = [`M ${loop[0].p0.x.toFixed(2)} ${loop[0].p0.y.toFixed(2)}`];
      for (const seg of loop) {
        if (!seg.isCurved) {
          parts.push(`L ${seg.p3.x.toFixed(2)} ${seg.p3.y.toFixed(2)}`);
        } else {
          parts.push(
            `C ${seg.p1.x.toFixed(2)} ${seg.p1.y.toFixed(2)}, ${seg.p2.x.toFixed(2)} ${seg.p2.y.toFixed(2)}, ${seg.p3.x.toFixed(2)} ${seg.p3.y.toFixed(2)}`
          );
        }
      }
      parts.push('Z');
      return parts.join(' ');
    })
    .join(' ');
}
