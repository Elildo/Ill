import { createId } from '../core/id.js';
import { clamp, dist, evalCubicBezier, lerpVec } from './math.js';
import {
  closestPointOnSegmentWorld,
  evalSegmentTangent,
  findSegmentIntersectionsWorld,
  localToWorld,
} from './nodeEngine.js';
import { getResolvedSubpaths, shapeToAnchors } from './pathParser.js';
import { scorePenContourCandidate } from './penCurveNN.js';

const intersectionCache = new WeakMap();

/**
 * Splits a cubic Bezier [p0, p1, p2, p3] at parameter t in [0, 1] using De Casteljau.
 */
export function splitCubicWorld(p0, p1, p2, p3, t) {
  const u = clamp(t, 0, 1);
  const q0 = lerpVec(p0, p1, u);
  const q1 = lerpVec(p1, p2, u);
  const q2 = lerpVec(p2, p3, u);
  const r0 = lerpVec(q0, q1, u);
  const r1 = lerpVec(q1, q2, u);
  const mid = lerpVec(r0, r1, u);
  return {
    left: [p0, q0, r0, mid],
    right: [mid, r1, q2, p3],
  };
}

/**
 * Extracts exact cubic Bezier [c0, c1, c2, c3] sub-range from tStart -> tEnd (supports reverse tStart > tEnd).
 */
export function subCubicRangeWorld(seg, tStart, tEnd) {
  const { p0, p1, p2, p3, isCurved } = seg;
  if (!isCurved) {
    const a = lerpVec(p0, p3, tStart);
    const b = lerpVec(p0, p3, tEnd);
    return { c0: a, c1: a, c2: b, c3: b, isCurved: false };
  }
  const reverse = tStart > tEnd;
  const t0 = reverse ? tEnd : tStart;
  const t1 = reverse ? tStart : tEnd;

  let cur = [p0, p1, p2, p3];
  if (t0 > 1e-6) {
    cur = splitCubicWorld(cur[0], cur[1], cur[2], cur[3], t0).right;
  }
  const rem = 1 - t0;
  if (t1 < 1 - 1e-6 && rem > 1e-7) {
    const localU = clamp((t1 - t0) / rem, 0, 1);
    cur = splitCubicWorld(cur[0], cur[1], cur[2], cur[3], localU).left;
  }
  if (reverse) {
    return { c0: cur[3], c1: cur[2], c2: cur[1], c3: cur[0], isCurved: true };
  }
  return { c0: cur[0], c1: cur[1], c2: cur[2], c3: cur[3], isCurved: true };
}

function approxSegmentLength(p0, p1, p2, p3, isCurved) {
  if (!isCurved) return dist(p0, p3);
  let total = 0;
  let prev = p0;
  const steps = 16;
  for (let i = 1; i <= steps; i++) {
    const pt = evalCubicBezier(p0, p1, p2, p3, i / steps);
    total += dist(prev, pt);
    prev = pt;
  }
  return total;
}

function estimateSegCurvature(seg) {
  if (!seg.isCurved) return 0;
  const chord = Math.max(1, dist(seg.p0, seg.p3));
  const mid = evalCubicBezier(seg.p0, seg.p1, seg.p2, seg.p3, 0.5);
  const chordMid = lerpVec(seg.p0, seg.p3, 0.5);
  return clamp((dist(mid, chordMid) / chord) * 2.5, 0, 1);
}

/**
 * Extracts all visible background vector contours (shapes + resolved live-corner paths) in world space.
 */
export function extractWorldContours(doc, options = {}) {
  const { includeLocked = true, excludeObjectId = null } = options;
  if (!doc || !doc.objects) return [];

  const contours = [];
  Object.values(doc.objects).forEach((obj) => {
    if (!obj || obj.id === excludeObjectId) return;
    if (!obj.visible) return;
    if (!includeLocked && obj.locked) return;
    if (obj.kind !== 'path' && obj.kind !== 'shape') return;

    const subs = obj.kind === 'path'
      ? getResolvedSubpaths(obj)
      : [{ id: 'shape', ...shapeToAnchors(obj) }];

    subs.forEach((sp, subIdx) => {
      const anchors = sp.anchors || [];
      const n = anchors.length;
      if (n < 2) return;
      const closed = Boolean(sp.closed);
      const segCount = closed ? n : n - 1;
      const segs = [];
      let totalLen = 0;
      let cMinX = Infinity, cMinY = Infinity, cMaxX = -Infinity, cMaxY = -Infinity;

      for (let segIdx = 0; segIdx < segCount; segIdx++) {
        const a = anchors[segIdx];
        const b = anchors[(segIdx + 1) % n];
        const p0 = localToWorld(obj, a);
        const p3 = localToWorld(obj, b);
        const p1 = a.outHandle ? localToWorld(obj, a.outHandle) : p0;
        const p2 = b.inHandle ? localToWorld(obj, b.inHandle) : p3;
        const isCurved = Boolean(a.outHandle || b.inHandle);
        const segLen = approxSegmentLength(p0, p1, p2, p3, isCurved);
        const minX = Math.min(p0.x, p1.x, p2.x, p3.x);
        const minY = Math.min(p0.y, p1.y, p2.y, p3.y);
        const maxX = Math.max(p0.x, p1.x, p2.x, p3.x);
        const maxY = Math.max(p0.y, p1.y, p2.y, p3.y);
        cMinX = Math.min(cMinX, minX);
        cMinY = Math.min(cMinY, minY);
        cMaxX = Math.max(cMaxX, maxX);
        cMaxY = Math.max(cMaxY, maxY);
        const seg = {
          segIdx,
          p0,
          p1,
          p2,
          p3,
          isCurved,
          segLen,
          cumStart: totalLen,
          cumEnd: totalLen + segLen,
          minX,
          minY,
          maxX,
          maxY,
          curvature: 0,
        };
        seg.curvature = estimateSegCurvature(seg);
        segs.push(seg);
        totalLen += segLen;
      }

      if (segs.length > 0 && totalLen > 1e-3) {
        contours.push({
          contourKey: `${obj.id}:${subIdx}`,
          objId: obj.id,
          subIdx,
          closed,
          segs,
          totalLen,
          minX: cMinX,
          minY: cMinY,
          maxX: cMaxX,
          maxY: cMaxY,
        });
      }
    });
  });

  return contours;
}

function appendPairIntersections(cA, cB, out, bucketMap, filterBox = null, budget = null) {
  if (
    cA.maxX < cB.minX - 1 ||
    cA.minX > cB.maxX + 1 ||
    cA.maxY < cB.minY - 1 ||
    cA.minY > cB.maxY + 1
  ) {
    return;
  }
  const pairKey = cA.contourKey < cB.contourKey ? `${cA.contourKey}|${cB.contourKey}` : `${cB.contourKey}|${cA.contourKey}`;
  let pairList = bucketMap.get(pairKey);

  for (const segA of cA.segs) {
    if (filterBox && (
      segA.maxX < filterBox.minX || segA.minX > filterBox.maxX ||
      segA.maxY < filterBox.minY || segA.minY > filterBox.maxY
    )) {
      continue;
    }
    for (const segB of cB.segs) {
      if (filterBox && (
        segB.maxX < filterBox.minX || segB.minX > filterBox.maxX ||
        segB.maxY < filterBox.minY || segB.minY > filterBox.maxY
      )) {
        continue;
      }
      if (
        segA.maxX < segB.minX - 1 ||
        segA.minX > segB.maxX + 1 ||
        segA.maxY < segB.minY - 1 ||
        segA.minY > segB.maxY + 1
      ) {
        continue;
      }
      if (budget) {
        if (budget.pairs >= budget.maxPairs || out.length >= budget.maxHits) return;
        budget.pairs++;
      }
      const segHits = findSegmentIntersectionsWorld(segA, segB);
      for (const h of segHits) {
        if (filterBox && (
          h.pt.x < filterBox.minX || h.pt.x > filterBox.maxX ||
          h.pt.y < filterBox.minY || h.pt.y > filterBox.maxY
        )) {
          continue;
        }
        if (pairList && pairList.some((existing) => dist(existing.pt, h.pt) < 2.5)) {
          continue;
        }
        const entry = {
          contourKeyA: cA.contourKey,
          contourKeyB: cB.contourKey,
          segIdxA: segA.segIdx,
          segIdxB: segB.segIdx,
          tA: h.ta,
          tB: h.tb,
          pt: h.pt,
        };
        if (!pairList) {
          pairList = [];
          bucketMap.set(pairKey, pairList);
        }
        pairList.push(entry);
        out.push(entry);
        if (budget && out.length >= budget.maxHits) return;
      }
    }
  }
}

export function findContourPairIntersections(cA, cB) {
  if (!cA || !cB || cA.contourKey === cB.contourKey) return [];
  const hits = [];
  appendPairIntersections(cA, cB, hits, new Map(), null, { pairs: 0, maxPairs: 4000, maxHits: 32 });
  return hits;
}

/**
 * Computes and caches world-space intersections between distinct background contours.
 */
export function findContourIntersections(contours) {
  if (!Array.isArray(contours) || contours.length < 2) return [];
  if (intersectionCache.has(contours)) {
    return intersectionCache.get(contours);
  }

  const hits = [];
  const bucketMap = new Map();
  const budget = { pairs: 0, maxPairs: 8000, maxHits: 256 };
  for (let i = 0; i < contours.length && budget.pairs < budget.maxPairs && hits.length < budget.maxHits; i++) {
    const cA = contours[i];
    for (let j = i + 1; j < contours.length && budget.pairs < budget.maxPairs && hits.length < budget.maxHits; j++) {
      appendPairIntersections(cA, contours[j], hits, bucketMap, null, budget);
    }
  }

  intersectionCache.set(contours, hits);
  return hits;
}

/**
 * Neural Network contour hit finder: evaluates background contours, vertices, and
 * cross-contour intersections with the 1,288-parameter Pen Curve NN.
 */
export function findClosestContourHit(contours, worldPt, maxDistWorld, options = {}) {
  const { preferredContourKey = null, prevHit = null, prevTangent = null, zoom = 1 } = options;
  if (!contours || contours.length === 0 || !worldPt) return null;

  const effPreferredKey = preferredContourKey || prevHit?.contourKey || null;
  const endSnapTol = 3.2 / Math.max(0.1, zoom);
  const interSnapTol = Math.min(maxDistWorld, 10 / Math.max(0.1, zoom));

  // Filter strictly to contours near the cursor to avoid O(N^2 * S^2) document sweeps on hover
  const nearContours = [];
  let prevContour = null;
  for (const c of contours) {
    if (effPreferredKey && c.contourKey === effPreferredKey) prevContour = c;
    if (
      worldPt.x >= c.minX - maxDistWorld &&
      worldPt.x <= c.maxX + maxDistWorld &&
      worldPt.y >= c.minY - maxDistWorld &&
      worldPt.y <= c.maxY + maxDistWorld
    ) {
      nearContours.push(c);
    }
  }
  if (nearContours.length === 0) return null;

  const intersections = [];
  const intersectingWithPrev = new Set();
  if (nearContours.length >= 2) {
    const filterBox = {
      minX: worldPt.x - interSnapTol,
      maxX: worldPt.x + interSnapTol,
      minY: worldPt.y - interSnapTol,
      maxY: worldPt.y + interSnapTol,
    };
    const bucketMap = new Map();
    const budget = { pairs: 0, maxPairs: 600, maxHits: 24 };
    for (let i = 0; i < nearContours.length && budget.pairs < budget.maxPairs && intersections.length < budget.maxHits; i++) {
      for (let j = i + 1; j < nearContours.length && budget.pairs < budget.maxPairs && intersections.length < budget.maxHits; j++) {
        appendPairIntersections(nearContours[i], nearContours[j], intersections, bucketMap, filterBox, budget);
      }
    }
    for (const inter of intersections) {
      if (effPreferredKey && inter.contourKeyA === effPreferredKey) intersectingWithPrev.add(inter.contourKeyB);
      if (effPreferredKey && inter.contourKeyB === effPreferredKey) intersectingWithPrev.add(inter.contourKeyA);
    }
  }
  if (prevContour && nearContours.some((c) => c.contourKey !== effPreferredKey && !intersectingWithPrev.has(c.contourKey))) {
    for (const c of nearContours) {
      if (c.contourKey === effPreferredKey || intersectingWithPrev.has(c.contourKey)) continue;
      if (
        prevContour.maxX >= c.minX - 1 &&
        prevContour.minX <= c.maxX + 1 &&
        prevContour.maxY >= c.minY - 1 &&
        prevContour.minY <= c.maxY + 1
      ) {
        intersectingWithPrev.add(c.contourKey);
      }
    }
  }

  let bestHit = null;
  let bestNNScore = -1;

  // Cursor direction from previous anchor (when active pen stroke exists)
  let cursorDir = null;
  if (prevHit?.pt) {
    const dx = worldPt.x - prevHit.pt.x;
    const dy = worldPt.y - prevHit.pt.y;
    const dl = Math.hypot(dx, dy);
    if (dl > 1e-4) cursorDir = { x: dx / dl, y: dy / dl };
  }

  // 1. Evaluate exact intersections near worldPt first
  for (const inter of intersections) {
    const d = dist(inter.pt, worldPt);
    if (d > interSnapTol) continue;

    // Prefer staying on effPreferredKey if intersection involves it, else contourA
    const preferB = effPreferredKey && inter.contourKeyB === effPreferredKey;
    const primaryKey = preferB ? inter.contourKeyB : inter.contourKeyA;
    const primarySegIdx = preferB ? inter.segIdxB : inter.segIdxA;
    const primaryT = preferB ? inter.tB : inter.tA;
    const contour = contours.find((c) => c.contourKey === primaryKey);
    const seg = contour?.segs[primarySegIdx];
    if (!contour || !seg) continue;

    const tangent = evalSegmentTangent(seg, primaryT);
    const tanCont = prevTangent ? prevTangent.x * tangent.x + prevTangent.y * tangent.y : 0;
    const curAlign = cursorDir ? Math.abs(cursorDir.x * tangent.x + cursorDir.y * tangent.y) : 0.5;
    const nn = scorePenContourCandidate({
      normDist: d / Math.max(1e-3, maxDistWorld),
      isVertexOrEndpoint: 1,
      vertexSharpness: 0.9,
      isIntersection: 1,
      isCurvedSegment: seg.isCurved ? 1 : 0,
      sameContourAsPrev: effPreferredKey === primaryKey ? 1 : 0,
      adjacentSegment: 1,
      tangentContinuity: tanCont,
      cursorAlignWithTangent: curAlign,
      normalizedCurvature: seg.curvature,
      contourClosed: contour.closed ? 1 : 0,
      crossContourIntersectMatch: effPreferredKey && effPreferredKey !== primaryKey ? 1 : 0,
    });

    if (nn.contourAffinity > bestNNScore) {
      bestNNScore = nn.contourAffinity;
      bestHit = {
        contourKey: contour.contourKey,
        objId: contour.objId,
        subIdx: contour.subIdx,
        segIdx: seg.segIdx,
        t: primaryT,
        pt: { x: inter.pt.x, y: inter.pt.y },
        dist: d,
        isCurved: seg.isCurved,
        isIntersection: true,
        tangent,
        seg,
        nnAffinity: nn.contourAffinity,
      };
    }
  }

  // 2. Evaluate nearby contour segments and vertices
  for (const contour of nearContours) {
    if (
      worldPt.x < contour.minX - maxDistWorld ||
      worldPt.x > contour.maxX + maxDistWorld ||
      worldPt.y < contour.minY - maxDistWorld ||
      worldPt.y > contour.maxY + maxDistWorld
    ) {
      continue;
    }

    const sameContour = effPreferredKey === contour.contourKey ? 1 : 0;
    const crossMatch = !sameContour && intersectingWithPrev.has(contour.contourKey) ? 1 : 0;

    for (const seg of contour.segs) {
      if (
        worldPt.x < seg.minX - maxDistWorld ||
        worldPt.x > seg.maxX + maxDistWorld ||
        worldPt.y < seg.minY - maxDistWorld ||
        worldPt.y > seg.maxY + maxDistWorld
      ) {
        continue;
      }
      const proj = closestPointOnSegmentWorld(seg, worldPt);
      if (proj.dist > maxDistWorld) continue;

      let snappedT = proj.t;
      let snappedPt = proj.pt;
      let isVtx = 0;
      if (dist(proj.pt, seg.p0) <= endSnapTol) {
        snappedT = 0;
        snappedPt = { x: seg.p0.x, y: seg.p0.y };
        isVtx = 1;
      } else if (dist(proj.pt, seg.p3) <= endSnapTol) {
        snappedT = 1;
        snappedPt = { x: seg.p3.x, y: seg.p3.y };
        isVtx = 1;
      }

      const tangent = evalSegmentTangent(seg, snappedT);
      const tanCont = prevTangent ? prevTangent.x * tangent.x + prevTangent.y * tangent.y : 0;
      const curAlign = cursorDir ? Math.abs(cursorDir.x * tangent.x + cursorDir.y * tangent.y) : 0.5;
      const adjSeg = sameContour && prevHit && Math.abs(prevHit.segIdx - seg.segIdx) <= 1 ? 1 : 0;

      const nn = scorePenContourCandidate({
        normDist: proj.dist / Math.max(1e-3, maxDistWorld),
        isVertexOrEndpoint: isVtx,
        vertexSharpness: isVtx ? (seg.isCurved ? 0.65 : 0.95) : 0.1,
        isIntersection: 0,
        isCurvedSegment: seg.isCurved ? 1 : 0,
        sameContourAsPrev: sameContour,
        adjacentSegment: adjSeg,
        tangentContinuity: tanCont,
        cursorAlignWithTangent: curAlign,
        normalizedCurvature: seg.curvature,
        contourClosed: contour.closed ? 1 : 0,
        crossContourIntersectMatch: crossMatch,
      });

      // Break close ties cleanly by true Euclidean distance
      const effectiveScore = nn.contourAffinity - (proj.dist / Math.max(1e-3, maxDistWorld)) * 0.08;
      if (effectiveScore > bestNNScore) {
        bestNNScore = effectiveScore;
        bestHit = {
          contourKey: contour.contourKey,
          objId: contour.objId,
          subIdx: contour.subIdx,
          segIdx: seg.segIdx,
          t: snappedT,
          pt: snappedPt,
          dist: proj.dist,
          isCurved: seg.isCurved,
          isVertex: Boolean(isVtx),
          isIntersection: false,
          tangent,
          seg,
          nnAffinity: nn.contourAffinity,
        };
      }
    }
  }

  return bestHit;
}

function traceSingleContourCore(contour, hitA, hitB, options = {}) {
  if (!contour || !hitA || !hitB || hitA.contourKey !== hitB.contourKey) return null;
  const { flipDirection = false, prevTangent = null } = options;

  const segs = contour.segs;
  const n = segs.length;
  if (n === 0) return null;

  const segA = segs[hitA.segIdx];
  const segB = segs[hitB.segIdx];
  if (!segA || !segB) return null;

  const sA = segA.cumStart + hitA.t * segA.segLen;
  const sB = segB.cumStart + hitB.t * segB.segLen;
  const totalLen = contour.totalLen;

  let dir = 1;
  let arcLength = 0;
  let wrapSameSeg = false;

  if (!contour.closed) {
    if (sB >= sA) {
      dir = 1;
      arcLength = sB - sA;
    } else {
      dir = -1;
      arcLength = sA - sB;
    }
  } else {
    const fwdLen = (sB - sA + totalLen) % totalLen;
    const bwdLen = (sA - sB + totalLen) % totalLen;

    // Neural arc-direction prediction from ongoing stroke tangent continuity
    let useFwd = fwdLen <= bwdLen;
    if (prevTangent) {
      const fwdTangent = evalSegmentTangent(segA, hitA.t);
      const bwdTangent = { x: -fwdTangent.x, y: -fwdTangent.y };
      const dotFwd = prevTangent.x * fwdTangent.x + prevTangent.y * fwdTangent.y;
      const dotBwd = prevTangent.x * bwdTangent.x + prevTangent.y * bwdTangent.y;
      const nn = scorePenContourCandidate({
        normDist: 0,
        isCurvedSegment: segA.isCurved ? 1 : 0,
        sameContourAsPrev: 1,
        tangentContinuity: Math.max(dotFwd, dotBwd),
        contourClosed: 1,
        prevTangentDotFwdDir: dotFwd,
        prevTangentDotBwdDir: dotBwd,
        fwdVsBwdLengthRatio: clamp((bwdLen - fwdLen) / Math.max(1, totalLen), -1, 1),
      });
      if (Math.abs(nn.arcDirectionScore) > 0.14) {
        useFwd = nn.arcDirectionScore >= 0;
      }
    }

    if (flipDirection) useFwd = !useFwd;
    dir = useFwd ? 1 : -1;
    arcLength = useFwd ? fwdLen : bwdLen;
    if (hitA.segIdx === hitB.segIdx) {
      const directForward = useFwd && hitB.t >= hitA.t;
      const directBackward = !useFwd && hitB.t <= hitA.t;
      wrapSameSeg = !(directForward || directBackward);
    }
  }

  if (arcLength < 0.5) return null;

  const pieces = [];
  if (hitA.segIdx === hitB.segIdx && !wrapSameSeg) {
    const piece = subCubicRangeWorld(segA, hitA.t, hitB.t);
    if (dist(piece.c0, piece.c3) > 0.2 || piece.isCurved) {
      pieces.push(piece);
    }
  } else {
    const firstEndT = dir === 1 ? 1 : 0;
    if (Math.abs(firstEndT - hitA.t) > 1e-5) {
      const pFirst = subCubicRangeWorld(segA, hitA.t, firstEndT);
      if (dist(pFirst.c0, pFirst.c3) > 0.25 || pFirst.isCurved) {
        pieces.push(pFirst);
      }
    }

    let curIdx = (hitA.segIdx + dir + n) % n;
    let guard = 0;
    while (curIdx !== hitB.segIdx && guard < n + 2) {
      const s = segs[curIdx];
      if (dir === 1) {
        pieces.push({ c0: s.p0, c1: s.p1, c2: s.p2, c3: s.p3, isCurved: s.isCurved });
      } else {
        pieces.push({ c0: s.p3, c1: s.p2, c2: s.p1, c3: s.p0, isCurved: s.isCurved });
      }
      curIdx = (curIdx + dir + n) % n;
      guard++;
    }

    const lastStartT = dir === 1 ? 0 : 1;
    if (Math.abs(hitB.t - lastStartT) > 1e-5) {
      const pLast = subCubicRangeWorld(segB, lastStartT, hitB.t);
      if (dist(pLast.c0, pLast.c3) > 0.25 || pLast.isCurved) {
        pieces.push(pLast);
      }
    }
  }

  if (pieces.length === 0) return null;

  const startOutHandle = pieces[0].isCurved ? { x: pieces[0].c1.x, y: pieces[0].c1.y } : null;
  const endInHandle = pieces[pieces.length - 1].isCurved
    ? { x: pieces[pieces.length - 1].c2.x, y: pieces[pieces.length - 1].c2.y }
    : null;

  const middleAnchors = [];
  for (let i = 0; i < pieces.length - 1; i++) {
    const prevP = pieces[i];
    const nextP = pieces[i + 1];
    const inH = prevP.isCurved ? { x: prevP.c2.x, y: prevP.c2.y } : null;
    const outH = nextP.isCurved ? { x: nextP.c1.x, y: nextP.c1.y } : null;
    middleAnchors.push({
      id: createId('vtx'),
      x: prevP.c3.x,
      y: prevP.c3.y,
      inHandle: inH,
      outHandle: outH,
      type: inH || outH ? 'cusp' : 'corner',
    });
  }

  const tracedCurveHasHandles = pieces.some((p) => p.isCurved);
  const lastPiece = pieces[pieces.length - 1];
  const exitTanVec = lastPiece.isCurved
    ? { x: lastPiece.c3.x - lastPiece.c2.x, y: lastPiece.c3.y - lastPiece.c2.y }
    : { x: lastPiece.c3.x - lastPiece.c0.x, y: lastPiece.c3.y - lastPiece.c0.y };
  const exitLen = Math.hypot(exitTanVec.x, exitTanVec.y);
  const exitTangent = exitLen > 1e-5 ? { x: exitTanVec.x / exitLen, y: exitTanVec.y / exitLen } : hitB.tangent;

  return {
    startOutHandle,
    middleAnchors,
    endInHandle,
    tracedCurveHasHandles,
    arcLength,
    direction: dir,
    exitTangent,
    crossContour: false,
  };
}

/**
 * Traces exact background contour geometry between hitA and hitB.
 * Supports BOTH:
 *   1. Single-contour tracing (contour, hitA, hitB, flipDirection | options)
 *   2. Cross-contour tracing across intersecting background objects when passed (contours, hitA, hitB, options)
 */
export function traceContourBetweenHits(contourOrContours, hitA, hitB, flipOrOptions = false) {
  if (!contourOrContours || !hitA || !hitB) return null;

  const options = typeof flipOrOptions === 'boolean'
    ? { flipDirection: flipOrOptions }
    : (flipOrOptions || {});

  const contours = Array.isArray(contourOrContours)
    ? contourOrContours
    : options.contours || [contourOrContours];

  if (hitA.contourKey === hitB.contourKey) {
    const contour = contours.find((c) => c.contourKey === hitA.contourKey);
    return contour ? traceSingleContourCore(contour, hitA, hitB, options) : null;
  }

  // Cross-contour intersection bridge (contourA -> exact intersection X -> contourB)
  const cA = contours.find((c) => c.contourKey === hitA.contourKey);
  const cB = contours.find((c) => c.contourKey === hitB.contourKey);
  if (!cA || !cB) return null;

  const pairInters = options.intersections
    ? options.intersections.filter(
        (it) =>
          (it.contourKeyA === cA.contourKey && it.contourKeyB === cB.contourKey) ||
          (it.contourKeyA === cB.contourKey && it.contourKeyB === cA.contourKey)
      )
    : findContourPairIntersections(cA, cB);
  if (pairInters.length === 0) return null;

  const directDist = Math.max(1, dist(hitA.pt, hitB.pt));
  let bestCross = null;
  let bestCrossScore = Infinity;

  for (const it of pairInters) {
    const aIsA = it.contourKeyA === cA.contourKey;
    const hitXA = {
      contourKey: cA.contourKey,
      objId: cA.objId,
      subIdx: cA.subIdx,
      segIdx: aIsA ? it.segIdxA : it.segIdxB,
      t: aIsA ? it.tA : it.tB,
      pt: it.pt,
      tangent: evalSegmentTangent(cA.segs[aIsA ? it.segIdxA : it.segIdxB], aIsA ? it.tA : it.tB),
    };
    const hitXB = {
      contourKey: cB.contourKey,
      objId: cB.objId,
      subIdx: cB.subIdx,
      segIdx: aIsA ? it.segIdxB : it.segIdxA,
      t: aIsA ? it.tB : it.tA,
      pt: it.pt,
      tangent: evalSegmentTangent(cB.segs[aIsA ? it.segIdxB : it.segIdxA], aIsA ? it.tB : it.tA),
    };

    const part1 = dist(hitA.pt, it.pt) < 0.8
      ? { startOutHandle: null, middleAnchors: [], endInHandle: null, tracedCurveHasHandles: false, arcLength: 0, exitTangent: hitXA.tangent }
      : traceSingleContourCore(cA, hitA, hitXA, { ...options, flipDirection: false });
    const part2 = dist(it.pt, hitB.pt) < 0.8
      ? { startOutHandle: null, middleAnchors: [], endInHandle: null, tracedCurveHasHandles: false, arcLength: 0, exitTangent: hitB.tangent }
      : traceSingleContourCore(cB, hitXB, hitB, { ...options, prevTangent: part1?.exitTangent || null, flipDirection: false });

    if (!part1 || !part2) continue;
    const totalArc = part1.arcLength + part2.arcLength;
    if (totalArc < 0.5) continue;

    // Neural check to confirm clean bridge vs wildly wrapping detour
    const nn = scorePenContourCandidate({
      normDist: 0,
      isIntersection: 1,
      isCurvedSegment: (part1.tracedCurveHasHandles || part2.tracedCurveHasHandles) ? 1 : 0,
      sameContourAsPrev: 0,
      tangentContinuity: part1.exitTangent && part2.exitTangent
        ? part1.exitTangent.x * part2.exitTangent.x + part1.exitTangent.y * part2.exitTangent.y
        : 0.4,
      chordToArcRatio: clamp(directDist / Math.max(1, totalArc), 0, 1),
      crossContourIntersectMatch: 1,
    });

    if (nn.intersectionBridgeScore >= 0.45 && totalArc < bestCrossScore && totalArc <= directDist * 2.6 + 24) {
      bestCrossScore = totalArc;
      const middleAnchors = [];
      if (part1.arcLength >= 0.5) {
        middleAnchors.push(...part1.middleAnchors);
      }
      if (part1.arcLength >= 0.5 && part2.arcLength >= 0.5) {
        middleAnchors.push({
          id: createId('vtx'),
          x: it.pt.x,
          y: it.pt.y,
          inHandle: part1.endInHandle,
          outHandle: part2.startOutHandle,
          type: 'cusp',
        });
      }
      if (part2.arcLength >= 0.5) {
        middleAnchors.push(...part2.middleAnchors);
      }

      bestCross = {
        startOutHandle: part1.arcLength >= 0.5 ? part1.startOutHandle : part2.startOutHandle,
        middleAnchors,
        endInHandle: part2.arcLength >= 0.5 ? part2.endInHandle : part1.endInHandle,
        tracedCurveHasHandles: part1.tracedCurveHasHandles || part2.tracedCurveHasHandles,
        arcLength: totalArc,
        direction: 1,
        exitTangent: part2.exitTangent || hitB.tangent,
        crossContour: true,
        intersectionPt: { x: it.pt.x, y: it.pt.y },
      };
    }
  }

  return bestCross;
}
