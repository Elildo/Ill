import { createId } from '../core/id.js';
import {
  cloneDeep,
  createDefaultFill,
  createDefaultStroke,
} from '../core/objectManager.js';
import { normalizeLayerTree } from '../layers/layerEngine.js';
import { clamp, dist } from './math.js';
import { subdivideCubicAt } from './nodeEngine.js';
import {
  leafLocalToWorld,
  resolveNonZeroUnion,
  shapeFromLoops,
  unionWorldShapesList,
  worldLoopsToPathObject,
} from './objectCutterEngine.js';
import { buildMarkerWorldLoops, getTrimmedObjectSubpaths } from './strokeEndingsEngine.js';
import { buildVariableWidthOutlineLoops, hasActiveWidthProfile } from './widthProfileEngine.js';

const ZERO_LEN_EPS = 1e-4;
const MIN_LOOP_AREA = 0.25;

/**
 * Returns effective numeric SVG dash-array pattern [on, off, ...] or null for solid strokes.
 */
export function getEffectiveStrokeDashNumbers(stroke) {
  if (!stroke || !stroke.dashStyle || stroke.dashStyle === 'solid') return null;
  if (Array.isArray(stroke.dashArray) && stroke.dashArray.length > 0) {
    const nums = stroke.dashArray.map((n) => Number(n)).filter((n) => Number.isFinite(n) && n >= 0);
    if (nums.length > 0 && nums.some((n) => n > 0)) {
      return nums.length % 2 === 1 ? [...nums, ...nums] : nums;
    }
  }
  const w = Math.max(1, stroke.width || 0);
  if (stroke.dashStyle === 'dashed') return [w * 3, w * 2];
  if (stroke.dashStyle === 'dotted') return [w, w * 1.8];
  if (stroke.dashStyle === 'dash-dot') return [w * 3.5, w * 1.5, w, w * 1.5];
  return null;
}

function flattenCubicToPolyline(p0, p1, p2, p3, tolerance = 0.22) {
  const out = [{ x: p0.x, y: p0.y }];
  const walk = (a, b, c, d, depth) => {
    const dx = d.x - a.x;
    const dy = d.y - a.y;
    const len = Math.hypot(dx, dy);
    let flat = 0;
    if (len < 1e-6) {
      flat = Math.max(dist(a, b), dist(a, c));
    } else {
      const d1 = Math.abs((b.x - a.x) * dy - (b.y - a.y) * dx) / len;
      const d2 = Math.abs((c.x - a.x) * dy - (c.y - a.y) * dx) / len;
      flat = Math.max(d1, d2);
    }
    if (depth >= 8 || (depth >= 1 && flat <= tolerance && len < 64)) {
      out.push({ x: d.x, y: d.y });
      return;
    }
    const { q0, q2, r0, r1, s } = subdivideCubicAt(a, b, c, d, 0.5);
    walk(a, q0, r0, s, depth + 1);
    walk(s, r1, q2, d, depth + 1);
  };
  walk(p0, p1, p2, p3, 0);
  return out;
}

function dedupePolyline(pts, closed) {
  const clean = [];
  for (const p of pts) {
    if (clean.length === 0 || dist(clean[clean.length - 1], p) > 1e-3) {
      clean.push({ x: p.x, y: p.y });
    }
  }
  if (closed && clean.length > 1 && dist(clean[0], clean[clean.length - 1]) <= 1e-3) {
    clean.pop();
  }
  return clean;
}

function signedPolylineArea(pts) {
  if (!pts || pts.length < 3) return 0;
  let sum = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return sum * 0.5;
}

function signedLoopArea(loop) {
  if (!loop || loop.length === 0) return 0;
  const pts = [];
  for (const seg of loop) {
    if (!seg.isCurved) {
      pts.push(seg.p0);
    } else {
      for (let i = 0; i < 8; i++) {
        const t = i / 8;
        const mt = 1 - t;
        pts.push({
          x: mt * mt * mt * seg.p0.x + 3 * mt * mt * t * seg.p1.x + 3 * mt * t * t * seg.p2.x + t * t * t * seg.p3.x,
          y: mt * mt * mt * seg.p0.y + 3 * mt * mt * t * seg.p1.y + 3 * mt * t * t * seg.p2.y + t * t * t * seg.p3.y,
        });
      }
    }
  }
  return signedPolylineArea(pts);
}

function reverseWorldLoop(loop) {
  const out = [];
  for (let i = loop.length - 1; i >= 0; i--) {
    const s = loop[i];
    out.push({
      p0: { ...s.p3 },
      p1: s.isCurved ? { ...s.p2 } : { ...s.p3 },
      p2: s.isCurved ? { ...s.p1 } : { ...s.p0 },
      p3: { ...s.p0 },
      isCurved: s.isCurved,
    });
  }
  return out;
}

function makeLineSeg(a, b) {
  return {
    p0: { x: a.x, y: a.y },
    p1: { x: a.x, y: a.y },
    p2: { x: b.x, y: b.y },
    p3: { x: b.x, y: b.y },
    isCurved: false,
  };
}

function buildArcCubicSegs(center, r, uStart, uEnd, explicitDelta = null) {
  let delta = explicitDelta;
  if (delta === null) {
    const cross = uStart.x * uEnd.y - uStart.y * uEnd.x;
    const dot = clamp(uStart.x * uEnd.x + uStart.y * uEnd.y, -1, 1);
    delta = Math.atan2(cross, dot);
  }
  if (Math.abs(delta) < 1e-5) {
    const a = { x: center.x + uStart.x * r, y: center.y + uStart.y * r };
    const b = { x: center.x + uEnd.x * r, y: center.y + uEnd.y * r };
    return dist(a, b) > 1e-4 ? [makeLineSeg(a, b)] : [];
  }
  const steps = Math.max(1, Math.ceil(Math.abs(delta) / (Math.PI / 2)));
  const stepAng = delta / steps;
  const a0 = Math.atan2(uStart.y, uStart.x);
  const hFactor = (4 / 3) * Math.tan(stepAng / 4) * r;
  const segs = [];

  for (let i = 0; i < steps; i++) {
    const th0 = a0 + i * stepAng;
    const th1 = a0 + (i + 1) * stepAng;
    const v0 = { x: Math.cos(th0), y: Math.sin(th0) };
    const v1 = i === steps - 1 && explicitDelta === null
      ? { x: uEnd.x, y: uEnd.y }
      : { x: Math.cos(th1), y: Math.sin(th1) };
    const p0 = { x: center.x + v0.x * r, y: center.y + v0.y * r };
    const p3 = { x: center.x + v1.x * r, y: center.y + v1.y * r };
    const p1 = { x: p0.x - v0.y * hFactor, y: p0.y + v0.x * hFactor };
    const p2 = { x: p3.x + v1.y * hFactor, y: p3.y - v1.x * hFactor };
    segs.push({ p0, p1, p2, p3, isCurved: true });
  }
  return segs;
}

function buildRoundCircleLoop(center, r) {
  const top = { x: 0, y: -1 };
  const right = { x: 1, y: 0 };
  const bot = { x: 0, y: 1 };
  const left = { x: -1, y: 0 };
  // Clockwise in screen coords = positive signed area
  return [
    ...buildArcCubicSegs(center, r, top, right, Math.PI / 2),
    ...buildArcCubicSegs(center, r, right, bot, Math.PI / 2),
    ...buildArcCubicSegs(center, r, bot, left, Math.PI / 2),
    ...buildArcCubicSegs(center, r, left, top, Math.PI / 2),
  ];
}

function buildSquareCapLoop(center, r) {
  const tl = { x: center.x - r, y: center.y - r };
  const tr = { x: center.x + r, y: center.y - r };
  const br = { x: center.x + r, y: center.y + r };
  const bl = { x: center.x - r, y: center.y + r };
  return [
    makeLineSeg(tl, tr),
    makeLineSeg(tr, br),
    makeLineSeg(br, bl),
    makeLineSeg(bl, tl),
  ];
}

function slicePolylineWithDashes(points, closed, dashArr, dashOffset = 0) {
  if (!points || points.length === 0) return [];
  if (points.length === 1) return [{ points, closed: false }];

  if (!dashArr || dashArr.length === 0) {
    return [{ points, closed }];
  }

  const edgeCount = closed ? points.length : points.length - 1;
  const cum = new Array(edgeCount + 1);
  cum[0] = 0;
  for (let i = 0; i < edgeCount; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    cum[i + 1] = cum[i] + dist(a, b);
  }
  const totalLen = cum[edgeCount];
  if (totalLen <= ZERO_LEN_EPS) {
    return [{ points: [points[0]], closed: false }];
  }

  const patternLen = dashArr.reduce((acc, v) => acc + v, 0);
  if (patternLen <= ZERO_LEN_EPS) {
    return [{ points, closed }];
  }

  const normOffset = ((dashOffset % patternLen) + patternLen) % patternLen;

  const sampleAtDist = (s) => {
    const cs = clamp(s, 0, totalLen);
    for (let i = 0; i < edgeCount; i++) {
      if (cs <= cum[i + 1] + 1e-7 || i === edgeCount - 1) {
        const segLen = Math.max(1e-9, cum[i + 1] - cum[i]);
        const t = clamp((cs - cum[i]) / segLen, 0, 1);
        const a = points[i];
        const b = points[(i + 1) % points.length];
        return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
      }
    }
    return { ...points[0] };
  };

  const sliceSpan = (s0, s1) => {
    if (s1 - s0 <= 1e-4) {
      const p = sampleAtDist(s0);
      return [p, p];
    }
    const pts = [sampleAtDist(s0)];
    for (let i = 1; i < edgeCount; i++) {
      if (cum[i] > s0 + 1e-4 && cum[i] < s1 - 1e-4) {
        pts.push({ x: points[i].x, y: points[i].y });
      }
    }
    pts.push(sampleAtDist(s1));
    return dedupePolyline(pts, false);
  };

  const pieces = [];
  let cursor = -normOffset;
  let patIdx = 0;
  let guard = 0;

  while (cursor < totalLen + 1e-5 && guard < 20000) {
    guard++;
    const step = dashArr[patIdx % dashArr.length];
    const isOn = patIdx % 2 === 0;
    const a = cursor;
    const b = cursor + step;

    if (isOn && b >= -1e-5 && a <= totalLen + 1e-5) {
      const ca = Math.max(0, a);
      const cb = Math.min(totalLen, b);
      if (cb > ca + 1e-4 || (step <= 1e-4 && a >= -1e-4 && a <= totalLen + 1e-4)) {
        pieces.push({
          ca,
          cb,
          pts: sliceSpan(ca, cb),
        });
      }
    }
    cursor = b;
    patIdx++;
  }

  if (pieces.length === 0) return [];

  if (closed) {
    if (pieces.length === 1 && pieces[0].ca <= 1e-4 && pieces[0].cb >= totalLen - 1e-4) {
      return [{ points, closed: true }];
    }
    if (pieces.length >= 2 && pieces[0].ca <= 1e-4 && pieces[pieces.length - 1].cb >= totalLen - 1e-4) {
      const first = pieces[0];
      const last = pieces[pieces.length - 1];
      const mergedPts = dedupePolyline([...last.pts, ...first.pts], false);
      pieces[0] = { ca: last.ca, cb: first.cb, pts: mergedPts };
      pieces.pop();
    }
  }

  return pieces.map((pc) => ({ points: pc.pts, closed: false }));
}

function unitVec(a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l = Math.hypot(dx, dy);
  return l > 1e-8 ? { x: dx / l, y: dy / l, len: l } : { x: 1, y: 0, len: 0 };
}

function emitCornerJoin(segsOut, P, T_in, T_out, lenIn, lenOut, side, r, lineJoin, miterLimit) {
  const nIn = { x: -T_in.y * side, y: T_in.x * side };
  const nOut = { x: -T_out.y * side, y: T_out.x * side };
  const aIn = { x: P.x + nIn.x * r, y: P.y + nIn.y * r };
  const aOut = { x: P.x + nOut.x * r, y: P.y + nOut.y * r };

  const cross = T_in.x * T_out.y - T_in.y * T_out.x;
  const dot = clamp(T_in.x * T_out.x + T_in.y * T_out.y, -1, 1);

  if (dist(aIn, aOut) <= 1e-4 && dot > 0.99) {
    return { first: aIn, last: aIn, segs: [] };
  }

  const isOuter = side * cross < -1e-7;
  const isReversal = Math.abs(cross) <= 1e-7 && dot < -0.99;

  if (isOuter || isReversal) {
    if (lineJoin === 'round') {
      const arcSegs = isReversal
        ? buildArcCubicSegs(P, r, nIn, nOut, -Math.PI * side)
        : buildArcCubicSegs(P, r, nIn, nOut, null);
      return { first: aIn, last: aOut, segs: arcSegs };
    }
    if (lineJoin === 'miter' && !isReversal) {
      const sinHalf = Math.sqrt(Math.max(0, (1 + dot) * 0.5));
      const miterRatio = sinHalf > 1e-6 ? 1 / sinHalf : Infinity;
      if (miterRatio <= miterLimit && 1 + dot > 1e-6) {
        const scale = r / (1 + dot);
        const miterPt = {
          x: P.x + (nIn.x + nOut.x) * scale,
          y: P.y + (nIn.y + nOut.y) * scale,
        };
        return {
          first: aIn,
          last: aOut,
          segs: [makeLineSeg(aIn, miterPt), makeLineSeg(miterPt, aOut)],
        };
      }
    }
    // Bevel fallback
    return {
      first: aIn,
      last: aOut,
      segs: dist(aIn, aOut) > 1e-4 ? [makeLineSeg(aIn, aOut)] : [],
    };
  }

  // Inner concave corner: compute miter intersection when well-conditioned; bevel otherwise
  if (1 + dot > 0.15) {
    const scale = r / (1 + dot);
    const miterInner = {
      x: P.x + (nIn.x + nOut.x) * scale,
      y: P.y + (nIn.y + nOut.y) * scale,
    };
    if (dist(miterInner, P) <= Math.max(r * 2.5, Math.min(lenIn, lenOut) * 1.6)) {
      return { first: miterInner, last: miterInner, segs: [] };
    }
  }

  return {
    first: aIn,
    last: aOut,
    segs: dist(aIn, aOut) > 1e-4 ? [makeLineSeg(aIn, aOut)] : [],
  };
}

function buildOffsetSideChain(points, closed, side, r, lineJoin, miterLimit) {
  const n = points.length;
  const edgeCount = closed ? n : n - 1;
  const tangents = [];
  for (let i = 0; i < edgeCount; i++) {
    tangents.push(unitVec(points[i], points[(i + 1) % n]));
  }

  const segs = [];

  if (!closed) {
    const t0 = tangents[0];
    let currPt = { x: points[0].x + (-t0.y * side) * r, y: points[0].y + (t0.x * side) * r };
    const startPt = { ...currPt };

    for (let i = 1; i < n - 1; i++) {
      const join = emitCornerJoin(
        segs,
        points[i],
        tangents[i - 1],
        tangents[i],
        tangents[i - 1].len,
        tangents[i].len,
        side,
        r,
        lineJoin,
        miterLimit
      );
      if (dist(currPt, join.first) > 1e-4) {
        segs.push(makeLineSeg(currPt, join.first));
      }
      segs.push(...join.segs);
      currPt = join.last;
    }

    const tLast = tangents[edgeCount - 1];
    const endPt = { x: points[n - 1].x + (-tLast.y * side) * r, y: points[n - 1].y + (tLast.x * side) * r };
    if (dist(currPt, endPt) > 1e-4) {
      segs.push(makeLineSeg(currPt, endPt));
    }
    return { startPt, endPt, segs };
  }

  // Closed polyline ring
  const joins = [];
  for (let i = 0; i < n; i++) {
    const prevIdx = (i - 1 + n) % n;
    joins.push(
      emitCornerJoin(
        segs,
        points[i],
        tangents[prevIdx],
        tangents[i],
        tangents[prevIdx].len,
        tangents[i].len,
        side,
        r,
        lineJoin,
        miterLimit
      )
    );
  }
  const loopSegs = [];
  for (let i = 0; i < n; i++) {
    const jCurr = joins[i];
    const jNext = joins[(i + 1) % n];
    loopSegs.push(...jCurr.segs);
    if (dist(jCurr.last, jNext.first) > 1e-4) {
      loopSegs.push(makeLineSeg(jCurr.last, jNext.first));
    }
  }
  return loopSegs;
}

function buildEndCapSegs(center, dirOut, nLeft, nRight, r, lineCap) {
  const pL = { x: center.x + nLeft.x * r, y: center.y + nLeft.y * r };
  const pR = { x: center.x + nRight.x * r, y: center.y + nRight.y * r };

  if (lineCap === 'round') {
    // Sweep 180 deg through dirOut
    const cross = nLeft.x * dirOut.y - nLeft.y * dirOut.x;
    const sweepSign = cross >= 0 ? 1 : -1;
    return buildArcCubicSegs(center, r, nLeft, nRight, sweepSign * Math.PI);
  }
  if (lineCap === 'square') {
    const extL = { x: pL.x + dirOut.x * r, y: pL.y + dirOut.y * r };
    const extR = { x: pR.x + dirOut.x * r, y: pR.y + dirOut.y * r };
    return [
      makeLineSeg(pL, extL),
      makeLineSeg(extL, extR),
      makeLineSeg(extR, pR),
    ];
  }
  // butt
  return dist(pL, pR) > 1e-4 ? [makeLineSeg(pL, pR)] : [];
}

function loopHasSelfIntersections(loop) {
  if (!loop || loop.length < 4) return false;
  // Fast bounding-box and non-adjacent segment crossing check using segment chords
  const boxes = loop.map((s) => ({
    minX: s.isCurved ? Math.min(s.p0.x, s.p1.x, s.p2.x, s.p3.x) : Math.min(s.p0.x, s.p3.x),
    minY: s.isCurved ? Math.min(s.p0.y, s.p1.y, s.p2.y, s.p3.y) : Math.min(s.p0.y, s.p3.y),
    maxX: s.isCurved ? Math.max(s.p0.x, s.p1.x, s.p2.x, s.p3.x) : Math.max(s.p0.x, s.p3.x),
    maxY: s.isCurved ? Math.max(s.p0.y, s.p1.y, s.p2.y, s.p3.y) : Math.max(s.p0.y, s.p3.y),
  }));
  const n = loop.length;
  for (let i = 0; i < n; i++) {
    const bi = boxes[i];
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      const bj = boxes[j];
      if (bi.maxX < bj.minX - 0.1 || bi.minX > bj.maxX + 0.1 || bi.maxY < bj.minY - 0.1 || bi.minY > bj.maxY + 0.1) {
        continue;
      }
      // Check chord intersection or proximity (exact check will run inside resolveNonZeroUnion)
      return true;
    }
  }
  return false;
}

function pointInPolyline(pt, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x, yi = poly[i].y;
    const xj = poly[j].x, yj = poly[j].y;
    if ((yi > pt.y) !== (yj > pt.y)) {
      const xHit = xi + ((pt.y - yi) * (xj - xi)) / (yj - yi);
      if (pt.x < xHit) inside = !inside;
    }
  }
  return inside;
}

function minDistToClosedPolyline(pt, poly) {
  let best = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len2 = dx * dx + dy * dy;
    let t = 0;
    if (len2 > 1e-9) {
      t = clamp(((pt.x - a.x) * dx + (pt.y - a.y) * dy) / len2, 0, 1);
    }
    const px = a.x + t * dx;
    const py = a.y + t * dy;
    const d = Math.hypot(pt.x - px, pt.y - py);
    if (d < best) best = d;
  }
  return best;
}

function isInnerLoopValid(innerLoop, origPoly, r) {
  if (!innerLoop || innerLoop.length < 3) return false;
  if (signedLoopArea(innerLoop) <= MIN_LOOP_AREA) return false;
  if (loopHasSelfIntersections(innerLoop)) return false;
  const minAllowed = r * 0.9;
  for (const seg of innerLoop) {
    const mid = seg.isCurved
      ? {
          x: 0.125 * seg.p0.x + 0.375 * seg.p1.x + 0.375 * seg.p2.x + 0.125 * seg.p3.x,
          y: 0.125 * seg.p0.y + 0.375 * seg.p1.y + 0.375 * seg.p2.y + 0.125 * seg.p3.y,
        }
      : { x: (seg.p0.x + seg.p3.x) * 0.5, y: (seg.p0.y + seg.p3.y) * 0.5 };
    if (!pointInPolyline(mid, origPoly)) return false;
    if (minDistToClosedPolyline(mid, origPoly) < minAllowed) return false;
  }
  return true;
}

function splitClosedPolylineForUnion(ccwPts) {
  const n = ccwPts.length;
  const splitCount = Math.min(n, Math.max(3, Math.ceil(n / 8)));
  const edgeIndices = [];
  for (let k = 0; k < splitCount; k++) {
    const idx = Math.floor((k * n) / splitCount);
    if (edgeIndices.length === 0 || edgeIndices[edgeIndices.length - 1] !== idx) {
      edgeIndices.push(idx);
    }
  }
  if (edgeIndices.length < 2) return [ccwPts];

  const pieces = [];
  for (let k = 0; k < edgeIndices.length; k++) {
    const eStart = edgeIndices[k];
    const eEnd = edgeIndices[(k + 1) % edgeIndices.length];
    const a0 = ccwPts[eStart];
    const b0 = ccwPts[(eStart + 1) % n];
    const mStart = { x: (a0.x + b0.x) * 0.5, y: (a0.y + b0.y) * 0.5 };

    const a1 = ccwPts[eEnd];
    const b1 = ccwPts[(eEnd + 1) % n];
    const mEnd = { x: (a1.x + b1.x) * 0.5, y: (a1.y + b1.y) * 0.5 };

    const pts = [mStart];
    let cur = (eStart + 1) % n;
    let guard = 0;
    while (guard < n + 2) {
      guard++;
      pts.push({ x: ccwPts[cur].x, y: ccwPts[cur].y });
      if (cur === eEnd) break;
      cur = (cur + 1) % n;
    }
    pts.push(mEnd);
    pieces.push(dedupePolyline(pts, false));
  }
  return pieces.filter((p) => p.length >= 2);
}

function buildPolylineStrokeLoopGroups(points, closed, strokeOpts) {
  const { radius: r, lineCap, lineJoin, miterLimit } = strokeOpts;
  if (!points || points.length === 0 || r <= 0) return [];

  if (points.length === 1 || (!closed && points.length === 2 && dist(points[0], points[1]) <= ZERO_LEN_EPS)) {
    if (lineCap === 'round') return [[buildRoundCircleLoop(points[0], r)]];
    if (lineCap === 'square') return [[buildSquareCapLoop(points[0], r)]];
    return [];
  }

  if (!closed) {
    const left = buildOffsetSideChain(points, false, 1, r, lineJoin, miterLimit);
    const right = buildOffsetSideChain(points, false, -1, r, lineJoin, miterLimit);
    const tStart = unitVec(points[0], points[1]);
    const tEnd = unitVec(points[points.length - 2], points[points.length - 1]);

    const nEndL = { x: -tEnd.y, y: tEnd.x };
    const nEndR = { x: tEnd.y, y: -tEnd.x };
    const endCap = buildEndCapSegs(points[points.length - 1], { x: tEnd.x, y: tEnd.y }, nEndL, nEndR, r, lineCap);

    const nStartR = { x: tStart.y, y: -tStart.x };
    const nStartL = { x: -tStart.y, y: tStart.x };
    const startCap = buildEndCapSegs(points[0], { x: -tStart.x, y: -tStart.y }, nStartR, nStartL, r, lineCap);

    let fullLoop = [
      ...left.segs,
      ...endCap,
      ...reverseWorldLoop(right.segs),
      ...startCap,
    ].filter((s) => dist(s.p0, s.p3) > 1e-4 || s.isCurved);

    if (fullLoop.length < 2) return [];
    if (signedLoopArea(fullLoop) < 0) fullLoop = reverseWorldLoop(fullLoop);

    if (loopHasSelfIntersections(fullLoop)) {
      const cleaned = resolveNonZeroUnion([fullLoop]);
      if (cleaned.length > 0) return cleaned;
    }
    return [[fullLoop]];
  }

  // Closed polyline: orient positive signed area so right (-1) is outer and left (+1) is inner
  const ccwPts = signedPolylineArea(points) >= 0 ? points : [...points].reverse();
  let outerLoop = buildOffsetSideChain(ccwPts, true, -1, r, lineJoin, miterLimit);
  if (signedLoopArea(outerLoop) < 0) outerLoop = reverseWorldLoop(outerLoop);

  const rawInner = buildOffsetSideChain(ccwPts, true, 1, r, lineJoin, miterLimit);
  if (!loopHasSelfIntersections(outerLoop) && isInnerLoopValid(rawInner, ccwPts, r)) {
    return [[outerLoop, reverseWorldLoop(rawInner)]];
  }

  // Fallback for thick/concave/self-intersecting closed strokes: split at edge midpoints with butt caps & union
  const openPieces = splitClosedPolylineForUnion(ccwPts);
  const openOpts = { ...strokeOpts, lineCap: 'butt' };
  const pieceShapes = [];
  for (const pc of openPieces) {
    const grps = buildPolylineStrokeLoopGroups(pc, false, openOpts);
    grps.forEach((g) => pieceShapes.push(shapeFromLoops(g, 'evenodd')));
  }
  if (pieceShapes.length > 0) {
    const unified = unionWorldShapesList(pieceShapes);
    if (unified && unified.loops && unified.loops.length > 0) {
      return [unified.loops];
    }
  }
  return [[outerLoop]];
}

function shapesBoxesOverlap(a, b, pad = 0.25) {
  return !(a.maxX < b.minX - pad || a.minX > b.maxX + pad || a.maxY < b.minY - pad || a.minY > b.maxY + pad);
}

/**
 * Merges multiple world-space loop groups, running planar union only across components whose AABBs overlap.
 */
function mergeIndependentLoopGroups(loopGroups) {
  if (!loopGroups || loopGroups.length === 0) return [];
  if (loopGroups.length === 1) return loopGroups[0];

  const shapes = loopGroups.map((grp) => shapeFromLoops(grp, 'evenodd'));
  const visited = new Array(shapes.length).fill(false);
  const outLoops = [];

  for (let i = 0; i < shapes.length; i++) {
    if (visited[i]) continue;
    visited[i] = true;
    const queue = [i];
    const cluster = [shapes[i]];

    while (queue.length > 0) {
      const cur = queue.shift();
      for (let j = 0; j < shapes.length; j++) {
        if (!visited[j] && shapesBoxesOverlap(shapes[cur].bbox, shapes[j].bbox, 0.25)) {
          visited[j] = true;
          queue.push(j);
          cluster.push(shapes[j]);
        }
      }
    }

    if (cluster.length === 1) {
      outLoops.push(...cluster[0].loops);
    } else {
      const clusterLoops = cluster.flatMap((c) => c.loops);
      const resolved = resolveNonZeroUnion(clusterLoops);
      if (resolved && resolved.length > 0) {
        outLoops.push(...resolved.flat());
      } else {
        outLoops.push(...clusterLoops);
      }
    }
  }

  return outLoops;
}

/**
 * Extracts merged world-space stroke outline loops (`outer` and `hole` closed cubic/line loops)
 * for a single vector object (`shape` or `path`) with a visible stroke.
 * Returns `null` if the object has no visible stroke or no stroke geometry.
 */
export function extractObjectStrokeWorldLoops(doc, obj, overridesMap = null) {
  if (!doc || !obj) return null;
  if (obj.kind !== 'shape' && obj.kind !== 'path') return null;

  const stroke = obj.stroke;
  const strokeWidth = Number(stroke?.width || 0);
  if (!Number.isFinite(strokeWidth) || strokeWidth <= 0) return null;
  if ((stroke?.opacity ?? 1) <= 0) return null;
  if (stroke?.color === 'none' || stroke?.color === 'transparent') return null;

  if (hasActiveWidthProfile(obj)) {
    const localLoops = buildVariableWidthOutlineLoops(obj);
    if (localLoops.length > 0) {
      const worldLoops = localLoops
        .filter((lp) => lp.length >= 3)
        .map((lp) => {
          const wPts = lp.map((pt) => leafLocalToWorld(doc, obj, pt, overridesMap));
          const segs = [];
          for (let i = 0; i < wPts.length; i++) {
            const p0 = wPts[i];
            const p3 = wPts[(i + 1) % wPts.length];
            segs.push({ p0, p1: p0, p2: p3, p3, isCurved: false });
          }
          return segs;
        });
      if (worldLoops.length > 0) return worldLoops;
    }
  }

  const subpaths = getTrimmedObjectSubpaths(obj);
  if (!subpaths || subpaths.length === 0) return null;

  const dashArr = getEffectiveStrokeDashNumbers(stroke);
  const dashOffset = Number(stroke.dashOffset || 0);
  const strokeOpts = {
    radius: strokeWidth * 0.5,
    lineCap: stroke.lineCap || 'round',
    lineJoin: stroke.lineJoin || 'round',
    miterLimit: Math.max(1, Number(stroke.miterLimit ?? 4)),
  };
  const startMarker = stroke.startMarker && stroke.startMarker !== 'none' ? stroke.startMarker : null;
  const endMarker = stroke.endMarker && stroke.endMarker !== 'none' ? stroke.endMarker : null;
  const markerScale = stroke.markerScale ?? 1;

  const allGroups = [];

  for (const sp of subpaths) {
    const anchors = sp.anchors || [];
    if (anchors.length === 0) continue;

    if (anchors.length === 1) {
      const wp = leafLocalToWorld(doc, obj, anchors[0], overridesMap);
      const groups = buildPolylineStrokeLoopGroups([wp], false, strokeOpts);
      allGroups.push(...groups);
      continue;
    }

    const rawWorldPts = [];
    const segTotal = sp.closed ? anchors.length : anchors.length - 1;
    for (let i = 0; i < segTotal; i++) {
      const a = anchors[i];
      const b = anchors[(i + 1) % anchors.length];
      const p0 = leafLocalToWorld(doc, obj, a, overridesMap);
      const p3 = leafLocalToWorld(doc, obj, b, overridesMap);
      const isCurved = Boolean(a.outHandle || b.inHandle);
      if (!isCurved) {
        if (rawWorldPts.length === 0) rawWorldPts.push(p0);
        rawWorldPts.push(p3);
      } else {
        const p1 = a.outHandle ? leafLocalToWorld(doc, obj, a.outHandle, overridesMap) : p0;
        const p2 = b.inHandle ? leafLocalToWorld(doc, obj, b.inHandle, overridesMap) : p3;
        const sampled = flattenCubicToPolyline(p0, p1, p2, p3, 0.22);
        if (rawWorldPts.length === 0) rawWorldPts.push(...sampled);
        else rawWorldPts.push(...sampled.slice(1));
      }
    }

    const polyPts = dedupePolyline(rawWorldPts, Boolean(sp.closed));
    if (polyPts.length === 0) continue;

    const pieces = slicePolylineWithDashes(polyPts, Boolean(sp.closed), dashArr, dashOffset);
    for (const pc of pieces) {
      const groups = buildPolylineStrokeLoopGroups(pc.points, pc.closed, strokeOpts);
      allGroups.push(...groups);
    }

    if ((startMarker || endMarker) && polyPts.length >= 2) {
      if (startMarker) {
        const pS = polyPts[0];
        const pNext = polyPts[1];
        const dirS = unitVec(pS, pNext);
        const mLoops = buildMarkerWorldLoops(startMarker, 'start', pS, dirS, strokeWidth, markerScale);
        if (mLoops.length > 0) allGroups.push(mLoops);
      }
      if (endMarker) {
        const pE = sp.closed ? polyPts[0] : polyPts[polyPts.length - 1];
        const pPrev = sp.closed ? polyPts[polyPts.length - 1] : polyPts[polyPts.length - 2];
        const dirE = unitVec(pPrev, pE);
        const mLoops = buildMarkerWorldLoops(endMarker, 'end', pE, dirE, strokeWidth, markerScale);
        if (mLoops.length > 0) allGroups.push(mLoops);
      }
    }
  }

  const finalLoops = mergeIndependentLoopGroups(allGroups);
  return finalLoops.length > 0 ? finalLoops : null;
}

/**
 * Converts the stroke of a single vector object (`shape` or `path`) into an editable closed `kind: 'path'` object.
 * Returns null if the object has no visible stroke or unsupported kind.
 */
export function convertObjectStrokeToPath(doc, obj, overridesMap = null) {
  const finalLoops = extractObjectStrokeWorldLoops(doc, obj, overridesMap);
  if (!finalLoops || finalLoops.length === 0) return null;

  const stroke = obj.stroke;
  const newId = createId('obj');
  const newName = `${obj.name || 'Objeto'} (Contorno)`;
  const pathObj = worldLoopsToPathObject(doc, obj, finalLoops, newId, newName, overridesMap);

  // Fill with original stroke paint; strip stroke on resulting outline path
  const strokeFill = createDefaultFill(stroke.color || '#E2E8F0', 'solid');
  strokeFill.opacity = stroke.opacity ?? 1;
  if (stroke.varId) strokeFill.varId = stroke.varId;
  pathObj.fill = strokeFill;
  pathObj.stroke = createDefaultStroke('#000000', 0);
  pathObj.fillRule = finalLoops.length > 1 ? 'evenodd' : 'nonzero';
  return pathObj;
}

/**
 * Expands strokes into editable vector path objects across the given object IDs in `doc`.
 * - If an object has no visible fill (`fill.type === 'none'`), replaces it directly with the expanded stroke path.
 * - If an object has a visible fill, strips its stroke (`stroke.width = 0`) and inserts the expanded stroke path
 *   immediately above it in the exact same layer / parent group.
 */
export function applyStrokeToPathInDoc(doc, objectIds) {
  if (!doc || !Array.isArray(objectIds) || objectIds.length === 0) {
    return { nextDoc: doc, createdIds: [], count: 0 };
  }

  const next = cloneDeep(doc);
  const createdIds = [];
  let count = 0;

  for (const oid of objectIds) {
    const orig = next.objects?.[oid];
    if (!orig) continue;
    const expanded = convertObjectStrokeToPath(next, orig);
    if (!expanded) continue;

    count++;
    createdIds.push(expanded.id);
    next.objects[expanded.id] = expanded;

    const hasVisibleFill = orig.fill && orig.fill.type !== 'none' && (orig.fill.opacity ?? 1) > 0;

    const insertAtSlot = (arr, targetId, replaceOrig) => {
      const idx = arr.indexOf(targetId);
      if (idx >= 0) {
        if (replaceOrig) arr.splice(idx, 1, expanded.id);
        else arr.splice(idx + 1, 0, expanded.id);
      } else {
        arr.push(expanded.id);
      }
    };

    if (orig.parentId && next.objects[orig.parentId]?.kind === 'group') {
      const grp = next.objects[orig.parentId];
      insertAtSlot(grp.childIds, oid, !hasVisibleFill);
    } else {
      const layer = next.layers.find((l) => l.id === orig.layerId);
      if (layer) insertAtSlot(layer.objectIds, oid, !hasVisibleFill);
    }

    if (hasVisibleFill) {
      orig.stroke = {
        ...orig.stroke,
        width: 0,
      };
    } else {
      delete next.objects[oid];
    }
  }

  if (count === 0) {
    return { nextDoc: doc, createdIds: [], count: 0 };
  }

  normalizeLayerTree(next);
  next.updatedAt = Date.now();
  return { nextDoc: next, createdIds, count };
}
