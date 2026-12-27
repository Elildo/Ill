import { createId } from '../core/id.js';
import { cloneDeep } from '../core/objectManager.js';
import { getEffectiveObjectLock, isObjectEffectivelyVisible, normalizeLayerTree } from '../layers/layerEngine.js';
import { clamp, dist, evalCubicBezier, lerpVec } from './math.js';
import { localToWorld, normalizePathObjectWorld, subdivideCubicAt, worldToLocal } from './nodeEngine.js';
import { applySubpathsToObject, getResolvedSubpaths, getSubpaths, shapeToAnchors } from './pathParser.js';
import { cutTextObjectWithStrokes } from './knifeTextEngine.js';

const EPS_T = 1e-4;
const EPS_PT = 0.08;

/**
 * Simplify polyline points (Ramer-Douglas-Peucker) to remove pointer micro-jitter
 * while keeping blade trajectory crisp.
 */
export function simplifyKnifePolyline(points, tolerance = 0.75) {
  if (!points || points.length <= 2) return points ? [...points] : [];
  let maxDist = 0;
  let index = 0;
  const first = points[0];
  const last = points[points.length - 1];
  const dx = last.x - first.x;
  const dy = last.y - first.y;
  const len2 = dx * dx + dy * dy;

  for (let i = 1; i < points.length - 1; i++) {
    const p = points[i];
    let d;
    if (len2 < 1e-9) {
      d = dist(first, p);
    } else {
      const t = clamp(((p.x - first.x) * dx + (p.y - first.y) * dy) / len2, 0, 1);
      d = Math.hypot(p.x - (first.x + t * dx), p.y - (first.y + t * dy));
    }
    if (d > maxDist) {
      maxDist = d;
      index = i;
    }
  }

  if (maxDist > tolerance) {
    const left = simplifyKnifePolyline(points.slice(0, index + 1), tolerance);
    const right = simplifyKnifePolyline(points.slice(index), tolerance);
    return [...left.slice(0, -1), ...right];
  }
  return [first, last];
}

function lineSegIntersect(a1, a2, b1, b2) {
  const dax = a2.x - a1.x;
  const day = a2.y - a1.y;
  const dbx = b2.x - b1.x;
  const dby = b2.y - b1.y;
  const denom = dax * dby - day * dbx;
  if (Math.abs(denom) < 1e-9) return null;
  const dx = b1.x - a1.x;
  const dy = b1.y - a1.y;
  const ta = (dx * dby - dy * dbx) / denom;
  const tb = (dx * day - dy * dax) / denom;
  if (ta >= -1e-4 && ta <= 1 + 1e-4 && tb >= -1e-4 && tb <= 1 + 1e-4) {
    const tA = clamp(ta, 0, 1);
    const tB = clamp(tb, 0, 1);
    return {
      ta: tA,
      tb: tB,
      pt: { x: a1.x + tA * dax, y: a1.y + tA * day },
    };
  }
  return null;
}

function segmentBBox(pts) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of pts) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return { minX, minY, maxX, maxY };
}

function boxesOverlap(a, b, pad = 0.5) {
  return !(a.maxX < b.minX - pad || a.minX > b.maxX + pad || a.maxY < b.minY - pad || a.minY > b.maxY + pad);
}

/**
 * Exact intersection between a world segment (line or cubic Bezier) and a knife line segment (ka -> kb).
 * Uses recursive De Casteljau Bezier subdivision down to sub-pixel flatness + Newton polishing.
 */
export function intersectSegmentWithKnifeLine(seg, ka, kb) {
  const kBox = segmentBBox([ka, kb]);

  if (!seg.isCurved) {
    const sBox = segmentBBox([seg.p0, seg.p3]);
    if (!boxesOverlap(sBox, kBox)) return [];
    const hit = lineSegIntersect(seg.p0, seg.p3, ka, kb);
    return hit ? [{ tSeg: hit.ta, tKnife: hit.tb, pt: hit.pt }] : [];
  }

  const hits = [];
  const kdx = kb.x - ka.x;
  const kdy = kb.y - ka.y;
  const kLen2 = kdx * kdx + kdy * kdy;
  if (kLen2 < 1e-9) return [];

  const polishRoot = (tInit) => {
    let t = clamp(tInit, 0, 1);
    for (let i = 0; i < 4; i++) {
      const p = evalCubicBezier(seg.p0, seg.p1, seg.p2, seg.p3, t);
      const mt = 1 - t;
      const dpx =
        3 * mt * mt * (seg.p1.x - seg.p0.x) +
        6 * mt * t * (seg.p2.x - seg.p1.x) +
        3 * t * t * (seg.p3.x - seg.p2.x);
      const dpy =
        3 * mt * mt * (seg.p1.y - seg.p0.y) +
        6 * mt * t * (seg.p2.y - seg.p1.y) +
        3 * t * t * (seg.p3.y - seg.p2.y);
      const f = (p.x - ka.x) * kdy - (p.y - ka.y) * kdx;
      const df = dpx * kdy - dpy * kdx;
      if (Math.abs(df) < 1e-8) break;
      const nextT = t - f / df;
      if (Math.abs(nextT - t) < 1e-6) {
        t = clamp(nextT, 0, 1);
        break;
      }
      t = clamp(nextT, 0, 1);
    }
    return t;
  };

  const walk = (p0, p1, p2, p3, t0, t1, depth) => {
    const box = segmentBBox([p0, p1, p2, p3]);
    if (!boxesOverlap(box, kBox, 0.4)) return;

    // Flatness metric (max deviation of control points from chord)
    const cx = p3.x - p0.x;
    const cy = p3.y - p0.y;
    const cLen = Math.hypot(cx, cy);
    let flatness = 0;
    if (cLen < 1e-6) {
      flatness = Math.max(dist(p0, p1), dist(p0, p2));
    } else {
      const d1 = Math.abs((p1.x - p0.x) * cy - (p1.y - p0.y) * cx) / cLen;
      const d2 = Math.abs((p2.x - p0.x) * cy - (p2.y - p0.y) * cx) / cLen;
      flatness = Math.max(d1, d2);
    }

    if (depth >= 15 || flatness < 0.08) {
      const hit = lineSegIntersect(p0, p3, ka, kb);
      if (hit) {
        const tRaw = t0 + (t1 - t0) * hit.ta;
        const tPolished = polishRoot(tRaw);
        const pt = evalCubicBezier(seg.p0, seg.p1, seg.p2, seg.p3, tPolished);
        const u = ((pt.x - ka.x) * kdx + (pt.y - ka.y) * kdy) / kLen2;
        const perpDist = Math.abs((pt.x - ka.x) * kdy - (pt.y - ka.y) * kdx) / Math.sqrt(kLen2);
        if (u >= -1e-3 && u <= 1 + 1e-3 && perpDist < 0.25) {
          hits.push({ tSeg: tPolished, tKnife: clamp(u, 0, 1), pt });
        }
      }
      return;
    }

    const { q0, q1, q2, r0, r1, s } = subdivideCubicAt(p0, p1, p2, p3, 0.5);
    const tm = (t0 + t1) * 0.5;
    walk(p0, q0, r0, s, t0, tm, depth + 1);
    walk(s, r1, q2, p3, tm, t1, depth + 1);
  };

  walk(seg.p0, seg.p1, seg.p2, seg.p3, 0, 1, 0);

  // Deduplicate nearby roots
  hits.sort((a, b) => a.tSeg - b.tSeg);
  const out = [];
  for (const h of hits) {
    if (out.every((prev) => Math.abs(prev.tSeg - h.tSeg) > 1e-3 && dist(prev.pt, h.pt) > 0.15)) {
      out.push(h);
    }
  }
  return out;
}

/**
 * Computes all intersections between a subpath's world segments and a knife polyline stroke.
 */
function findSubpathKnifeIntersections(obj, sp, subIdx, knifePts) {
  const n = sp.anchors.length;
  if (n < 2) return [];
  const segCount = sp.closed ? n : n - 1;
  const intersections = [];

  for (let segIdx = 0; segIdx < segCount; segIdx++) {
    const a = sp.anchors[segIdx];
    const b = sp.anchors[(segIdx + 1) % n];
    const p0 = localToWorld(obj, a);
    const p3 = localToWorld(obj, b);
    const p1 = a.outHandle ? localToWorld(obj, a.outHandle) : p0;
    const p2 = b.inHandle ? localToWorld(obj, b.inHandle) : p3;
    const seg = { p0, p1, p2, p3, isCurved: Boolean(a.outHandle || b.inHandle) };

    for (let kIdx = 0; kIdx < knifePts.length - 1; kIdx++) {
      const ka = knifePts[kIdx];
      const kb = knifePts[kIdx + 1];
      if (dist(ka, kb) < 1e-5) continue;
      const hits = intersectSegmentWithKnifeLine(seg, ka, kb);
      for (const h of hits) {
        const knifeParam = kIdx + h.tKnife;
        if (intersections.every((prev) => dist(prev.pt, h.pt) > 0.25)) {
          intersections.push({
            subIdx,
            segIdx,
            tSeg: h.tSeg,
            knifeParam,
            pt: h.pt,
          });
        }
      }
    }
  }

  return intersections;
}

/**
 * Exact point-in-closed-Bezier-loop test (winding / even-odd) by flattening Bezier adaptively.
 */
function flattenSubpathWorld(obj, sp, stepsPerCurve = 24) {
  const pts = [];
  const n = sp.anchors.length;
  const count = sp.closed ? n : n - 1;
  for (let i = 0; i < count; i++) {
    const a = sp.anchors[i];
    const b = sp.anchors[(i + 1) % n];
    const p0 = localToWorld(obj, a);
    const p3 = localToWorld(obj, b);
    if (!a.outHandle && !b.inHandle) {
      pts.push(p0);
    } else {
      const p1 = localToWorld(obj, a.outHandle || a);
      const p2 = localToWorld(obj, b.inHandle || b);
      for (let s = 0; s < stepsPerCurve; s++) {
        pts.push(evalCubicBezier(p0, p1, p2, p3, s / stepsPerCurve));
      }
    }
  }
  if (!sp.closed && n > 0) {
    pts.push(localToWorld(obj, sp.anchors[n - 1]));
  }
  return pts;
}

function pointInClosedPolygonRule(pt, poly, fillRule = 'nonzero') {
  if (!poly || poly.length < 3) return false;
  if (fillRule === 'evenodd') {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const xi = poly[i].x, yi = poly[i].y;
      const xj = poly[j].x, yj = poly[j].y;
      const intersect = (yi > pt.y) !== (yj > pt.y) && pt.x < ((xj - xi) * (pt.y - yi)) / (yj - yi + 1e-12) + xi;
      if (intersect) inside = !inside;
    }
    return inside;
  }
  // nonzero winding rule
  let wn = 0;
  for (let i = 0; i < poly.length; i++) {
    const p1 = poly[i];
    const p2 = poly[(i + 1) % poly.length];
    if (p1.y <= pt.y) {
      if (p2.y > pt.y && (p2.x - p1.x) * (pt.y - p1.y) - (pt.x - p1.x) * (p2.y - p1.y) > 0) wn++;
    } else {
      if (p2.y <= pt.y && (p2.x - p1.x) * (pt.y - p1.y) - (pt.x - p1.x) * (p2.y - p1.y) < 0) wn--;
    }
  }
  return wn !== 0;
}

function isPointInsideWorldLoops(pt, worldPolys, fillRule = 'nonzero') {
  if (fillRule === 'evenodd') {
    let hits = 0;
    for (const poly of worldPolys) {
      if (pointInClosedPolygonRule(pt, poly, 'evenodd')) hits++;
    }
    return hits % 2 === 1;
  }
  // nonzero across subpaths
  let totalWn = 0;
  for (const poly of worldPolys) {
    for (let i = 0; i < poly.length; i++) {
      const p1 = poly[i];
      const p2 = poly[(i + 1) % poly.length];
      if (p1.y <= pt.y) {
        if (p2.y > pt.y && (p2.x - p1.x) * (pt.y - p1.y) - (pt.x - p1.x) * (p2.y - p1.y) > 0) totalWn++;
      } else {
        if (p2.y <= pt.y && (p2.x - p1.x) * (pt.y - p1.y) - (pt.x - p1.x) * (p2.y - p1.y) < 0) totalWn--;
      }
    }
  }
  return totalWn !== 0;
}

/**
 * Evaluates a point along a polyline given fractional parameter `param = segIdx + t`.
 */
function evalPolylineAt(pts, param) {
  if (pts.length === 0) return { x: 0, y: 0 };
  if (param <= 0) return { ...pts[0] };
  if (param >= pts.length - 1) return { ...pts[pts.length - 1] };
  const idx = Math.floor(param);
  const t = param - idx;
  return lerpVec(pts[idx], pts[idx + 1], t);
}

/**
 * Extracts world points along knife polyline between paramStart and paramEnd (inclusive).
 */
function extractKnifeSubPolyline(pts, paramStart, paramEnd) {
  const out = [];
  const pStart = evalPolylineAt(pts, paramStart);
  const pEnd = evalPolylineAt(pts, paramEnd);
  out.push(pStart);
  const i0 = Math.floor(paramStart) + 1;
  const i1 = Math.floor(paramEnd);
  for (let i = i0; i <= i1; i++) {
    if (i > 0 && i < pts.length && dist(out[out.length - 1], pts[i]) > EPS_PT) {
      out.push({ x: pts[i].x, y: pts[i].y });
    }
  }
  if (dist(out[out.length - 1], pEnd) > EPS_PT) {
    out.push(pEnd);
  }
  return out;
}

/**
 * Splits a single subpath (open or closed) at a list of hits { segIdx, tSeg, cutTag }
 * in local coordinates while using exact De Casteljau subdivision on cubic curves.
 * Returns updated anchors array with `cutTag` preserved on exact cut vertices.
 */
function insertCutPointsIntoSubpath(sp, hitsForSub) {
  const anchors = sp.anchors.map((a) => ({
    ...a,
    inHandle: a.inHandle ? { ...a.inHandle } : null,
    outHandle: a.outHandle ? { ...a.outHandle } : null,
  }));

  const bySeg = new Map();
  for (const h of hitsForSub) {
    if (!bySeg.has(h.segIdx)) bySeg.set(h.segIdx, []);
    bySeg.get(h.segIdx).push(h);
  }

  // Process segments in descending order so earlier indices don't shift
  const segIndices = Array.from(bySeg.keys()).sort((a, b) => b - a);
  const createdCutIds = [];

  for (const segIdx of segIndices) {
    const segHits = bySeg.get(segIdx).sort((a, b) => b.tSeg - a.tSeg);
    const n = anchors.length;
    const nextIdx = (segIdx + 1) % n;
    let span = 1;

    for (const h of segHits) {
      const localT = h.tSeg / span;
      if (localT <= EPS_T) {
        // Snap cleanly to existing start vertex of this segment
        anchors[segIdx]._cutTags = anchors[segIdx]._cutTags || [];
        if (h.cutTag) anchors[segIdx]._cutTags.push(h.cutTag);
        createdCutIds.push({ id: anchors[segIdx].id, cutTag: h.cutTag });
        continue;
      }
      if (localT >= 1 - EPS_T) {
        // Snap cleanly to existing end vertex of this segment
        anchors[nextIdx]._cutTags = anchors[nextIdx]._cutTags || [];
        if (h.cutTag) anchors[nextIdx]._cutTags.push(h.cutTag);
        createdCutIds.push({ id: anchors[nextIdx].id, cutTag: h.cutTag });
        continue;
      }

      const a = anchors[segIdx];
      const b = anchors[(segIdx + 1) % anchors.length];
      const newId = createId('vtx');

      if (!a.outHandle && !b.inHandle) {
        const pt = lerpVec(a, b, localT);
        const inserted = {
          id: newId,
          x: pt.x,
          y: pt.y,
          inHandle: null,
          outHandle: null,
          type: 'corner',
          _cutTags: h.cutTag ? [h.cutTag] : [],
        };
        anchors.splice(segIdx + 1, 0, inserted);
      } else {
        const p0 = { x: a.x, y: a.y };
        const p1 = a.outHandle || p0;
        const p3 = { x: b.x, y: b.y };
        const p2 = b.inHandle || p3;
        const { q0, q2, r0, r1, s } = subdivideCubicAt(p0, p1, p2, p3, localT);
        a.outHandle = q0;
        b.inHandle = q2;
        const inserted = {
          id: newId,
          x: s.x,
          y: s.y,
          inHandle: r0,
          outHandle: r1,
          type: 'smooth',
          _cutTags: h.cutTag ? [h.cutTag] : [],
        };
        anchors.splice(segIdx + 1, 0, inserted);
      }

      createdCutIds.push({ id: newId, cutTag: h.cutTag });
      span = h.tSeg;
    }
  }

  return { ...sp, anchors };
}

function cloneAnchorClean(a, newId = false) {
  const { _cutTags, ...rest } = a;
  return {
    ...rest,
    id: newId ? createId('vtx') : rest.id,
    inHandle: rest.inHandle ? { ...rest.inHandle } : null,
    outHandle: rest.outHandle ? { ...rest.outHandle } : null,
  };
}

/**
 * Splits an open subpath at all vertices marked with `_cutTags`, returning array of open subpaths.
 */
function splitOpenSubpathByTags(subpathWithTags) {
  const anchors = subpathWithTags.anchors;
  if (anchors.length < 2) return [subpathWithTags];

  const pieces = [];
  let current = [cloneAnchorClean({ ...anchors[0], inHandle: null }, false)];

  for (let i = 1; i < anchors.length; i++) {
    const a = anchors[i];
    const isCut = a._cutTags && a._cutTags.length > 0;
    const isLast = i === anchors.length - 1;

    if (isCut && !isLast) {
      // End current piece at this cut vertex
      const endVtx = cloneAnchorClean({ ...a, outHandle: null, type: a.inHandle ? 'cusp' : 'corner' }, false);
      current.push(endVtx);
      if (current.length >= 2) {
        pieces.push({ id: createId('sub'), closed: false, anchors: current });
      }
      // Start next piece at same coordinates with a fresh unique vertex ID
      const startVtx = cloneAnchorClean({ ...a, inHandle: null, type: a.outHandle ? 'cusp' : 'corner' }, true);
      current = [startVtx];
    } else {
      current.push(cloneAnchorClean(a, false));
    }
  }

  if (current.length >= 2) {
    pieces.push({ id: pieces.length === 0 ? subpathWithTags.id : createId('sub'), closed: false, anchors: current });
  }
  return pieces.length > 0 ? pieces : [{ id: subpathWithTags.id, closed: false, anchors: anchors.map((a) => cloneAnchorClean(a, false)) }];
}

/**
 * Splits a set of closed loops (world-space anchors!) using a single interior chord [pt0, ..., ptK]
 * where chord endpoints are identified by `tagA` and `tagB` in `loops`.
 */
function splitClosedLoopsByChord(loops, tagA, tagB, chordLocalPts) {
  const findTag = (tag) => {
    for (let lIdx = 0; lIdx < loops.length; lIdx++) {
      const aIdx = loops[lIdx].anchors.findIndex((a) => a._cutTags && a._cutTags.includes(tag));
      if (aIdx >= 0) return { lIdx, aIdx };
    }
    return null;
  };

  const locA = findTag(tagA);
  const locB = findTag(tagB);
  if (!locA || !locB) return loops;

  // Build intermediate local anchors for chord (excluding endpoints)
  const midPts = chordLocalPts.slice(1, -1);

  if (locA.lIdx === locB.lIdx) {
    const loop = loops[locA.lIdx];
    const n = loop.anchors.length;
    if (locA.aIdx === locB.aIdx || n < 3) return loops;

    // Walk forward A -> B
    const buildChain = (startIdx, endIdx) => {
      const chain = [];
      let idx = startIdx;
      let guard = 0;
      while (guard <= n) {
        chain.push(loop.anchors[idx]);
        if (idx === endIdx) break;
        idx = (idx + 1) % n;
        guard++;
      }
      return chain;
    };

    const chainAB = buildChain(locA.aIdx, locB.aIdx);
    const chainBA = buildChain(locB.aIdx, locA.aIdx);

    // Loop 1: chainAB + reversed(midPts)
    const loop1Anchors = chainAB.map((a, idx) => {
      const c = { ...a, inHandle: a.inHandle ? { ...a.inHandle } : null, outHandle: a.outHandle ? { ...a.outHandle } : null };
      if (idx === 0) {
        // Exiting A along loop -> keep outHandle, clear inHandle (straight/chord enters A)
        c.inHandle = null;
        c.type = c.outHandle ? 'cusp' : 'corner';
      } else if (idx === chainAB.length - 1) {
        // Entering B along loop -> keep inHandle, clear outHandle (chord exits B)
        c.outHandle = null;
        c.type = c.inHandle ? 'cusp' : 'corner';
      }
      return c;
    });
    for (let k = midPts.length - 1; k >= 0; k--) {
      loop1Anchors.push({ id: createId('vtx'), x: midPts[k].x, y: midPts[k].y, inHandle: null, outHandle: null, type: 'corner' });
    }

    // Loop 2: chainBA + forward(midPts)
    const loop2Anchors = chainBA.map((a, idx) => {
      const c = {
        ...a,
        id: idx === 0 || idx === chainBA.length - 1 ? createId('vtx') : a.id,
        inHandle: a.inHandle ? { ...a.inHandle } : null,
        outHandle: a.outHandle ? { ...a.outHandle } : null,
      };
      if (idx === 0) {
        c.inHandle = null;
        c.type = c.outHandle ? 'cusp' : 'corner';
      } else if (idx === chainBA.length - 1) {
        c.outHandle = null;
        c.type = c.inHandle ? 'cusp' : 'corner';
      }
      return c;
    });
    for (let k = 0; k < midPts.length; k++) {
      loop2Anchors.push({ id: createId('vtx'), x: midPts[k].x, y: midPts[k].y, inHandle: null, outHandle: null, type: 'corner' });
    }

    const out = [...loops];
    out.splice(locA.lIdx, 1,
      { id: loop.id, closed: true, anchors: loop1Anchors },
      { id: createId('sub'), closed: true, anchors: loop2Anchors }
    );
    return out;
  }

  // Chord bridges two different loops (e.g. outer boundary + inner hole) into ONE connected loop
  // so subsequent chords split the compound shape cleanly!
  const loopA = loops[locA.lIdx];
  const loopB = loops[locB.lIdx];
  const nA = loopA.anchors.length;
  const nB = loopB.anchors.length;
  const merged = [];

  // Walk loopA starting right after locA.aIdx back to locA.aIdx
  for (let s = 0; s < nA; s++) {
    const a = loopA.anchors[(locA.aIdx + s) % nA];
    const c = { ...a, inHandle: a.inHandle ? { ...a.inHandle } : null, outHandle: a.outHandle ? { ...a.outHandle } : null };
    if (s === 0) c.inHandle = null;
    merged.push(c);
  }
  const endA = { ...loopA.anchors[locA.aIdx], id: createId('vtx'), outHandle: null, inHandle: loopA.anchors[locA.aIdx].inHandle ? { ...loopA.anchors[locA.aIdx].inHandle } : null };
  merged.push(endA);
  for (let k = 0; k < midPts.length; k++) {
    merged.push({ id: createId('vtx'), x: midPts[k].x, y: midPts[k].y, inHandle: null, outHandle: null, type: 'corner' });
  }
  for (let s = 0; s < nB; s++) {
    const b = loopB.anchors[(locB.aIdx + s) % nB];
    const c = { ...b, inHandle: b.inHandle ? { ...b.inHandle } : null, outHandle: b.outHandle ? { ...b.outHandle } : null };
    if (s === 0) c.inHandle = null;
    merged.push(c);
  }
  const endB = { ...loopB.anchors[locB.aIdx], id: createId('vtx'), outHandle: null, inHandle: loopB.anchors[locB.aIdx].inHandle ? { ...loopB.anchors[locB.aIdx].inHandle } : null };
  merged.push(endB);
  for (let k = midPts.length - 1; k >= 0; k--) {
    merged.push({ id: createId('vtx'), x: midPts[k].x, y: midPts[k].y, inHandle: null, outHandle: null, type: 'corner' });
  }

  const out = loops.filter((_, idx) => idx !== locA.lIdx && idx !== locB.lIdx);
  out.push({ id: loopA.id, closed: true, anchors: merged });
  return out;
}

/**
 * Cuts a single path/shape object against an array of world-space knife strokes.
 * Returns { modified: boolean, objects: PathObject[], intersections: Point[], affectedSegments: [] }
 */
function cutSingleObjectWithStrokes(origObj, strokes, zoom = 1) {
  if (!origObj) {
    return { modified: false, objects: [], intersections: [], affectedSegments: [] };
  }
  if (origObj.kind === 'text') {
    return cutTextObjectWithStrokes(origObj, strokes);
  }
  if (origObj.kind !== 'path' && origObj.kind !== 'shape') {
    return { modified: false, objects: [origObj], intersections: [], affectedSegments: [] };
  }

  // Convert shape into editable path representation without mutating original
  let workingObj = origObj.kind === 'shape'
    ? (() => {
        const res = shapeToAnchors(origObj);
        return { ...cloneDeep(origObj), kind: 'path', anchors: res.anchors, closed: res.closed };
      })()
    : cloneDeep(origObj);

  const tol = Math.max(0.4, 0.75 / Math.max(0.1, zoom));
  const cleanStrokes = strokes
    .map((s) => simplifyKnifePolyline(s, tol))
    .filter((s) => s.length >= 2);

  if (cleanStrokes.length === 0) {
    return { modified: false, objects: [origObj], intersections: [], affectedSegments: [] };
  }

  const allVisualIntersections = [];
  const affectedSegmentsSet = new Map();

  // Process each knife stroke sequentially on the resulting objects
  let currentObjects = [workingObj];
  let anySplit = false;

  for (const knifePts of cleanStrokes) {
    const nextObjects = [];

    for (const obj of currentObjects) {
      const subs = getResolvedSubpaths(obj);
      const fillRule = obj.fillRule || (subs.length > 1 ? 'evenodd' : 'nonzero');
      const allWorldPolys = subs.filter((sp) => sp.closed).map((sp) => flattenSubpathWorld(obj, sp, 20));

      // Find all intersections between this knife stroke and all subpaths of obj
      const subHits = [];
      let objHitsCount = 0;

      subs.forEach((sp, subIdx) => {
        const hits = findSubpathKnifeIntersections(obj, sp, subIdx, knifePts);
        hits.forEach((h) => {
          objHitsCount++;
          allVisualIntersections.push(h.pt);
          const a = sp.anchors[h.segIdx];
          const b = sp.anchors[(h.segIdx + 1) % sp.anchors.length];
          affectedSegmentsSet.set(`${obj.id}:${subIdx}:${h.segIdx}`, {
            p0: localToWorld(obj, a),
            p1: a.outHandle ? localToWorld(obj, a.outHandle) : localToWorld(obj, a),
            p2: b.inHandle ? localToWorld(obj, b.inHandle) : localToWorld(obj, b),
            p3: localToWorld(obj, b),
            isCurved: Boolean(a.outHandle || b.inHandle),
          });
        });
        subHits.push(hits);
      });

      if (objHitsCount === 0) {
        nextObjects.push(obj);
        continue;
      }

      // Sort all hits by parameter along this knife stroke
      const sortedKnifeHits = subHits
        .flat()
        .map((h, idx) => ({ ...h, cutTag: `cut_${idx}_${createId('ct')}` }))
        .sort((a, b) => a.knifeParam - b.knifeParam);

      // Step 1: Insert exact De Casteljau split vertices into every intersected subpath
      const hitsBySub = new Map();
      sortedKnifeHits.forEach((h) => {
        if (!hitsBySub.has(h.subIdx)) hitsBySub.set(h.subIdx, []);
        hitsBySub.get(h.subIdx).push(h);
      });

      const updatedSubs = subs.map((sp, subIdx) => {
        const hs = hitsBySub.get(subIdx);
        return hs ? insertCutPointsIntoSubpath(sp, hs) : sp;
      });

      // Partition into open subpaths and closed loops
      const openSubs = [];
      let closedLoops = [];

      updatedSubs.forEach((sp) => {
        if (!sp.closed) {
          const splitPieces = splitOpenSubpathByTags(sp);
          if (splitPieces.length > 1) anySplit = true;
          openSubs.push(...splitPieces);
        } else {
          closedLoops.push(sp);
        }
      });

      // Step 2: For closed loops, extract interior knife chords and split regions
      if (closedLoops.length > 0 && sortedKnifeHits.length >= 2) {
        for (let k = 0; k < sortedKnifeHits.length - 1; k++) {
          const hA = sortedKnifeHits[k];
          const hB = sortedKnifeHits[k + 1];
          if (hB.knifeParam - hA.knifeParam < 1e-4) continue;
          const chordWorld = extractKnifeSubPolyline(knifePts, hA.knifeParam, hB.knifeParam);
          if (chordWorld.length < 2) continue;
          const midParam = (hA.knifeParam + hB.knifeParam) * 0.5;
          const midPt = evalPolylineAt(knifePts, midParam);
          if (isPointInsideWorldLoops(midPt, allWorldPolys, fillRule)) {
            const chordLocal = chordWorld.map((p) => worldToLocal(obj, p));
            const beforeCount = closedLoops.length;
            closedLoops = splitClosedLoopsByChord(closedLoops, hA.cutTag, hB.cutTag, chordLocal);
            if (closedLoops.length !== beforeCount || chordLocal.length >= 2) {
              anySplit = true;
            }
          }
        }
      } else if (closedLoops.length === 1 && sortedKnifeHits.length === 1 && obj.fill?.type === 'none') {
        // Single cut across an unfilled closed outline -> open the contour cleanly at the cut point!
        const loop = closedLoops[0];
        const cutIdx = loop.anchors.findIndex((a) => a._cutTags && a._cutTags.length > 0);
        if (cutIdx >= 0) {
          const n = loop.anchors.length;
          const reordered = [];
          for (let i = 0; i < n; i++) {
            const a = loop.anchors[(cutIdx + i) % n];
            reordered.push(cloneAnchorClean(i === 0 ? { ...a, inHandle: null } : a, false));
          }
          const endDup = cloneAnchorClean({ ...loop.anchors[cutIdx], outHandle: null }, true);
          reordered.push(endDup);
          closedLoops = [];
          openSubs.push({ id: loop.id, closed: false, anchors: reordered });
          anySplit = true;
        }
      }

      // Clean temporary _cutTags from closedLoops
      closedLoops = closedLoops.map((sp) => ({
        ...sp,
        anchors: sp.anchors.map((a) => cloneAnchorClean(a, false)),
      }));

      // Build independent resulting Path objects
      // - Each open piece becomes its own independent open Path
      // - Each closed region becomes its own independent closed Path (keeping any contained uncut holes if present)
      const resultSubs = [];
      if (closedLoops.length > 0) {
        // Group nested holes with their containing outer loop if multiple closed loops exist
        if (closedLoops.length > 1) {
          const polys = closedLoops.map((sp) => flattenSubpathWorld(obj, sp, 18));
          const areaOf = (poly) => {
            let s = 0;
            for (let i = 0; i < poly.length; i++) {
              const p1 = poly[i], p2 = poly[(i + 1) % poly.length];
              s += p1.x * p2.y - p2.x * p1.y;
            }
            return Math.abs(s) * 0.5;
          };
          const getStrictInteriorPoint = (poly) => {
            if (!poly || poly.length < 3) return null;
            let minY = Infinity, maxY = -Infinity;
            let cx = 0, cy = 0;
            for (const p of poly) {
              if (p.y < minY) minY = p.y;
              if (p.y > maxY) maxY = p.y;
              cx += p.x;
              cy += p.y;
            }
            const ySamples = [minY + (maxY - minY) * 0.5, minY + (maxY - minY) * 0.37, minY + (maxY - minY) * 0.63];
            for (const y of ySamples) {
              const xs = [];
              for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
                const yi = poly[i].y, yj = poly[j].y;
                if ((yi > y) !== (yj > y)) {
                  xs.push(poly[i].x + ((y - yi) * (poly[j].x - poly[i].x)) / (yj - yi));
                }
              }
              xs.sort((a, b) => a - b);
              if (xs.length >= 2) {
                for (let k = 0; k + 1 < xs.length; k += 2) {
                  if (xs[k + 1] - xs[k] > 1e-3) {
                    return { x: (xs[k] + xs[k + 1]) * 0.5, y };
                  }
                }
              }
            }
            return { x: cx / poly.length, y: cy / poly.length };
          };
          const minDistToPolyBoundary = (pt, poly) => {
            let best = Infinity;
            for (let i = 0; i < poly.length; i++) {
              const a = poly[i], b = poly[(i + 1) % poly.length];
              const vx = b.x - a.x, vy = b.y - a.y;
              const l2 = vx * vx + vy * vy;
              const t = l2 > 1e-12 ? clamp(((pt.x - a.x) * vx + (pt.y - a.y) * vy) / l2, 0, 1) : 0;
              const d = Math.hypot(pt.x - (a.x + t * vx), pt.y - (a.y + t * vy));
              if (d < best) best = d;
            }
            return best;
          };

          const areas = polys.map(areaOf);
          const assignedParent = new Array(closedLoops.length).fill(-1);

          for (let i = 0; i < closedLoops.length; i++) {
            const testPt = getStrictInteriorPoint(polys[i]);
            if (!testPt) continue;
            let bestParent = -1;
            let bestArea = Infinity;
            for (let j = 0; j < closedLoops.length; j++) {
              if (i === j || areas[j] <= areas[i] * 1.02) continue;
              if (
                pointInClosedPolygonRule(testPt, polys[j], 'evenodd') &&
                minDistToPolyBoundary(testPt, polys[j]) > 0.05 &&
                areas[j] < bestArea
              ) {
                bestArea = areas[j];
                bestParent = j;
              }
            }
            assignedParent[i] = bestParent;
          }

          closedLoops.forEach((sp, idx) => {
            if (assignedParent[idx] === -1) {
              const holes = closedLoops.filter((_, hIdx) => assignedParent[hIdx] === idx);
              resultSubs.push([sp, ...holes]);
            }
          });
        } else {
          resultSubs.push([closedLoops[0]]);
        }
      }

      openSubs.forEach((sp) => resultSubs.push([sp]));

      if (resultSubs.length === 0) {
        nextObjects.push(obj);
      } else {
        resultSubs.forEach((subGroup, pieceIdx) => {
          const piece = cloneDeep(obj);
          piece.id = pieceIdx === 0 ? obj.id : createId('obj');
          piece.name = resultSubs.length > 1 ? `${origObj.name} (${pieceIdx + 1})` : origObj.name;
          piece.kind = 'path';
          delete piece.shapeKind;
          delete piece.cornerRadius;
          delete piece.sides;
          const updated = normalizePathObjectWorld(applySubpathsToObject(piece, subGroup));
          nextObjects.push(updated);
        });
      }
    }

    currentObjects = nextObjects;
  }

  return {
    modified: anySplit || (currentObjects.length > 1) || (origObj.kind === 'shape' && anySplit),
    objects: currentObjects,
    intersections: allVisualIntersections,
    affectedSegments: Array.from(affectedSegmentsSet.values()),
  };
}

/**
 * Returns objects in document render order (bottom to top), optionally filtered by isolation mode.
 */
function getOrderedRenderableLeafObjects(doc, isolatedItem = null) {
  const orderedIds = [];
  const layerMap = new Map((doc.layers || []).map((l) => [l.id, l]));

  const walkObj = (oid) => {
    const o = doc.objects[oid];
    if (!o) return;
    if (o.kind === 'group') {
      (o.childIds || []).forEach(walkObj);
    } else if (o.kind === 'shape' || o.kind === 'path' || o.kind === 'text') {
      orderedIds.push(o.id);
    }
  };

  const walkLayer = (layer) => {
    if (!layer || layer.visible === false) return;
    (layer.objectIds || []).forEach((oid) => {
      const o = doc.objects[oid];
      if (o && o.parentId === null) walkObj(oid);
    });
    (layer.childLayerIds || []).forEach((cid) => walkLayer(layerMap.get(cid)));
  };

  (doc.layers || []).filter((l) => !l.parentLayerId).forEach(walkLayer);

  if (!isolatedItem) return orderedIds;

  if (isolatedItem.kind === 'layer') {
    const allowedLayers = new Set([isolatedItem.id]);
    const collectSubLayers = (lid) => {
      const l = layerMap.get(lid);
      (l?.childLayerIds || []).forEach((cid) => {
        allowedLayers.add(cid);
        collectSubLayers(cid);
      });
    };
    collectSubLayers(isolatedItem.id);
    return orderedIds.filter((id) => allowedLayers.has(doc.objects[id]?.layerId));
  }

  if (isolatedItem.kind === 'group' || isolatedItem.kind === 'object') {
    const allowedObjs = new Set([isolatedItem.id]);
    const walkIso = (oid) => {
      const o = doc.objects[oid];
      if (o?.kind === 'group') {
        (o.childIds || []).forEach((cid) => {
          allowedObjs.add(cid);
          walkIso(cid);
        });
      }
    };
    walkIso(isolatedItem.id);
    return orderedIds.filter((id) => allowedObjs.has(id));
  }

  return orderedIds;
}

/**
 * Checks whether an object's hit intersections are completely hidden behind frontmost opaque objects.
 */
function isPointOccludedByFrontObjects(doc, pt, candidateIndex, orderedIds) {
  for (let i = candidateIndex + 1; i < orderedIds.length; i++) {
    const front = doc.objects[orderedIds[i]];
    if (!front || !isObjectEffectivelyVisible(doc, front.id)) continue;
    if (front.kind !== 'path' && front.kind !== 'shape') continue;
    if (front.fill?.type === 'none' || (front.opacity ?? 1) < 0.05) continue;
    const subs = front.kind === 'path' ? getSubpaths(front) : [{ ...shapeToAnchors(front) }];
    const polys = subs.filter((sp) => sp.closed).map((sp) => flattenSubpathWorld(front, sp, 14));
    if (polys.length > 0 && isPointInsideWorldLoops(pt, polys, front.fillRule || 'nonzero')) {
      return true;
    }
  }
  return false;
}

/**
 * Resolves candidate objects and computes real-time preview / intersections without mutating `doc`.
 */
export function analyzeKnifeOperation(doc, strokes, options = {}) {
  const {
    targetMode = 'through', // 'selected' | 'visibleFront' | 'topmost' | 'through'
    ignoreLocked = true,
    selectedIds = [],
    isolatedItem = null,
    zoom = 1,
  } = options;

  if (!doc || !strokes || strokes.length === 0) {
    return { affectedObjectIds: [], intersections: [], affectedSegments: [], resultsByObjId: new Map(), previewObjects: [] };
  }

  const orderedIds = getOrderedRenderableLeafObjects(doc, isolatedItem);

  // Build selected set (expanding any selected groups to their shape/path descendants)
  const selectedLeafSet = new Set();
  const expandSel = (id) => {
    const o = doc.objects[id];
    if (!o) return;
    if (o.kind === 'group') (o.childIds || []).forEach(expandSel);
    else selectedLeafSet.add(id);
  };
  selectedIds.forEach(expandSel);

  const eligibleIndices = [];
  orderedIds.forEach((id, idx) => {
    const obj = doc.objects[id];
    if (!obj || !isObjectEffectivelyVisible(doc, id)) return;
    const effLock = getEffectiveObjectLock(doc, id);
    if (ignoreLocked && (effLock.locked || effLock.lockContent)) return;
    if (targetMode === 'selected' && !selectedLeafSet.has(id)) return;
    eligibleIndices.push({ id, idx, obj });
  });

  const intersections = [];
  const affectedSegments = [];
  const affectedObjectIds = [];
  const resultsByObjId = new Map();
  const previewObjects = [];

  // Evaluate from topmost down so 'topmost' stops at first hit
  for (let k = eligibleIndices.length - 1; k >= 0; k--) {
    const { id, idx, obj } = eligibleIndices[k];
    const res = cutSingleObjectWithStrokes(obj, strokes, zoom);
    if (!res.modified) continue;

    if (targetMode === 'visibleFront') {
      const anyUnoccluded = res.intersections.some((pt) => !isPointOccludedByFrontObjects(doc, pt, idx, orderedIds));
      if (!anyUnoccluded) continue;
    }

    affectedObjectIds.push(id);
    intersections.push(...res.intersections);
    affectedSegments.push(...res.affectedSegments);
    resultsByObjId.set(id, res.objects);
    previewObjects.push(...res.objects);

    if (targetMode === 'topmost') break;
  }

  return {
    affectedObjectIds,
    intersections,
    affectedSegments,
    resultsByObjId,
    previewObjects,
  };
}

/**
 * Executes the knife cut operation on a document clone, updating layers, groups, and hierarchy.
 * Returns { nextDoc, createdIds, cutCount, objectCount }
 */
export function executeKnifeCut(doc, strokes, options = {}) {
  const analysis = analyzeKnifeOperation(doc, strokes, options);
  if (analysis.affectedObjectIds.length === 0) {
    return {
      nextDoc: doc,
      createdIds: [],
      cutCount: 0,
      objectCount: 0,
    };
  }

  const next = cloneDeep(doc);
  const createdIds = [];

  for (const [origId, newObjs] of analysis.resultsByObjId.entries()) {
    const origObj = next.objects[origId];
    if (!origObj || newObjs.length === 0) continue;

    const newIds = newObjs.map((o) => o.id);
    createdIds.push(...newIds);

    // Replace origId in parent group or layer objectIds in exact visual stack order
    if (origObj.parentId && next.objects[origObj.parentId]?.kind === 'group') {
      const grp = next.objects[origObj.parentId];
      const idx = grp.childIds.indexOf(origId);
      if (idx >= 0) grp.childIds.splice(idx, 1, ...newIds);
      else grp.childIds.push(...newIds);
    } else {
      const layer = next.layers.find((l) => l.id === origObj.layerId);
      if (layer) {
        const idx = layer.objectIds.indexOf(origId);
        if (idx >= 0) layer.objectIds.splice(idx, 1, ...newIds);
        else layer.objectIds.push(...newIds);
      }
    }

    if (!newIds.includes(origId)) delete next.objects[origId];
    newObjs.forEach((no) => {
      next.objects[no.id] = no;
    });
  }

  normalizeLayerTree(next);

  return {
    nextDoc: next,
    createdIds,
    cutCount: analysis.intersections.length,
    objectCount: analysis.affectedObjectIds.length,
  };
}
