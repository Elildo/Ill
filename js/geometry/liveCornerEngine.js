import { createId } from '../core/id.js';
import { clamp, dist, evalCubicBezier, lerpVec } from './math.js';

const DEFAULT_KAPPA = 0.5522847498;

/**
 * Normalizes legacy two-anchor `cornerMeta` pairs back into single live corner vertices.
 * Leaves already-single-vertex anchors (with or without `a.corner`) cleanly intact.
 */
export function normalizeLegacyCornerSubpath(sp) {
  const anchors = sp?.anchors || [];
  if (anchors.length === 0) return sp;
  const hasLegacy = anchors.some((a) => a?.cornerMeta);
  if (!hasLegacy) return sp;

  const n = anchors.length;
  const consumed = new Set();
  const normalized = [];

  for (let i = 0; i < n; i++) {
    if (consumed.has(i)) continue;
    const a = anchors[i];
    const nextI = (i + 1) % n;
    const nextA = anchors[nextI];

    if (
      a?.cornerMeta?.role === 'start' &&
      (sp.closed || i + 1 < n) &&
      nextA?.cornerMeta?.role === 'end' &&
      nextA.cornerMeta.cornerId === a.cornerMeta.cornerId &&
      a.cornerMeta.origin
    ) {
      consumed.add(i);
      consumed.add(nextI);
      const meta = a.cornerMeta;
      normalized.push({
        id: meta.cornerId || a.id,
        x: meta.origin.x,
        y: meta.origin.y,
        inHandle: null,
        outHandle: null,
        type: meta.origin.type || 'corner',
        constraint: meta.origin.constraint || 'free',
        locked: Boolean(meta.origin.locked),
        corner: {
          radius: Math.max(0, Number(meta.radius) || 0),
          radius2: Math.max(0, Number(meta.radius2 ?? meta.radius) || 0),
          style: meta.style || 'round',
        },
      });
      continue;
    }

    const clean = { ...a };
    delete clean.cornerMeta;
    normalized.push(clean);
  }

  return { ...sp, anchors: normalized };
}

export function splitCubicDeCasteljau(p0, p1, p2, p3, t) {
  const ct = clamp(t, 0, 1);
  const q0 = lerpVec(p0, p1, ct);
  const q1 = lerpVec(p1, p2, ct);
  const q2 = lerpVec(p2, p3, ct);
  const r0 = lerpVec(q0, q1, ct);
  const r1 = lerpVec(q1, q2, ct);
  const s = lerpVec(r0, r1, ct);
  return {
    left: [p0, q0, r0, s],
    right: [s, r1, q2, p3],
  };
}

/**
 * Extracts exact cubic sub-curve over parameter interval [u0, u1] using two De Casteljau splits.
 */
export function subCurveCubic(p0, p1, p2, p3, u0, u1) {
  const a = clamp(u0, 0, 1);
  const b = clamp(u1, a, 1);
  if (a <= 1e-6 && b >= 1 - 1e-6) {
    return { p0, c1: p1, c2: p2, p3 };
  }
  const { right } = splitCubicDeCasteljau(p0, p1, p2, p3, a);
  const rem = 1 - a;
  const relT = rem > 1e-6 ? clamp((b - a) / rem, 0, 1) : 1;
  const { left } = splitCubicDeCasteljau(right[0], right[1], right[2], right[3], relT);
  return {
    p0: left[0],
    c1: left[1],
    c2: left[2],
    p3: left[3],
  };
}

function buildCubicArcTable(p0, c1, c2, p3, steps = 24) {
  const ts = new Float64Array(steps + 1);
  const lens = new Float64Array(steps + 1);
  let prev = p0;
  let accum = 0;
  for (let s = 1; s <= steps; s++) {
    const t = s / steps;
    const pt = evalCubicBezier(p0, c1, c2, p3, t);
    accum += dist(prev, pt);
    ts[s] = t;
    lens[s] = accum;
    prev = pt;
  }
  return { ts, lens, total: accum, steps };
}

function arcLengthToParam(seg, targetLen, fromEnd = false) {
  if (!seg.isCurved) {
    if (seg.length <= 1e-6) return fromEnd ? 1 : 0;
    const frac = clamp(targetLen / seg.length, 0, 1);
    return fromEnd ? 1 - frac : frac;
  }
  const { ts, lens, total, steps } = seg.arcTable;
  if (total <= 1e-6) return fromEnd ? 1 : 0;
  const desired = clamp(fromEnd ? total - targetLen : targetLen, 0, total);
  let lo = 0;
  let hi = steps;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (lens[mid] <= desired) lo = mid;
    else hi = mid;
  }
  const span = lens[hi] - lens[lo];
  const frac = span > 1e-6 ? (desired - lens[lo]) / span : 0;
  return clamp(ts[lo] + frac * (ts[hi] - ts[lo]), 0, 1);
}

function normalizeVec(dx, dy, fallbackX = 1, fallbackY = 0) {
  const len = Math.hypot(dx, dy);
  if (len > 1e-6) return { x: dx / len, y: dy / len };
  const flen = Math.hypot(fallbackX, fallbackY);
  if (flen > 1e-6) return { x: fallbackX / flen, y: fallbackY / flen };
  return { x: 1, y: 0 };
}

function cubicDerivativeAt(p0, c1, c2, p3, t) {
  const mt = 1 - t;
  const dx =
    3 * mt * mt * (c1.x - p0.x) +
    6 * mt * t * (c2.x - c1.x) +
    3 * t * t * (p3.x - c2.x);
  const dy =
    3 * mt * mt * (c1.y - p0.y) +
    6 * mt * t * (c2.y - c1.y) +
    3 * t * t * (p3.y - c2.y);
  if (Math.hypot(dx, dy) > 1e-4) return normalizeVec(dx, dy);
  const eps = 1e-3;
  const tA = clamp(t - eps, 0, 1);
  const tB = clamp(t + eps, 0, 1);
  const pA = evalCubicBezier(p0, c1, c2, p3, tA);
  const pB = evalCubicBezier(p0, c1, c2, p3, tB);
  return normalizeVec(pB.x - pA.x, pB.y - pA.y, p3.x - p0.x, p3.y - p0.y);
}

export function buildSegmentTable(anchors, closed) {
  const m = anchors.length;
  const segCount = closed ? m : Math.max(0, m - 1);
  const segs = [];
  for (let i = 0; i < segCount; i++) {
    const a = anchors[i];
    const b = anchors[(i + 1) % m];
    const isCurved = Boolean(a.outHandle || b.inHandle);
    const p0 = { x: a.x, y: a.y };
    const p3 = { x: b.x, y: b.y };
    const c1 = isCurved ? (a.outHandle ? { ...a.outHandle } : { ...p0 }) : p0;
    const c2 = isCurved ? (b.inHandle ? { ...b.inHandle } : { ...p3 }) : p3;
    if (!isCurved) {
      segs.push({
        isCurved: false,
        p0,
        c1: p0,
        c2: p3,
        p3,
        length: dist(p0, p3),
        arcTable: null,
      });
    } else {
      const arcTable = buildCubicArcTable(p0, c1, c2, p3, 24);
      segs.push({
        isCurved: true,
        p0,
        c1,
        c2,
        p3,
        length: arcTable.total,
        arcTable,
      });
    }
  }
  return segs;
}

/**
 * Computes exact corner tangent geometry (handles both straight and curved neighbor segments).
 * Returns incoming tangent pointing away from corner (`u1`), outgoing tangent away from corner (`u2`),
 * interior angle `alpha`, half-angle `theta`, bisector `bisectorLocal`, and safe max circular radius.
 */
export function inspectAnchorCornerGeometry(anchors, closed, i, segTable = null) {
  const m = anchors.length;
  if (m < 3 || (!closed && (i === 0 || i === m - 1))) return null;
  const segs = segTable || buildSegmentTable(anchors, closed);
  const inSeg = segs[(i - 1 + m) % m];
  const outSeg = segs[i];
  if (!inSeg || !outSeg || inSeg.length < 1 || outSeg.length < 1) return null;

  // u1 points BACK along incoming leg (from vertex i toward vertex i-1)
  const tanInAtEnd = inSeg.isCurved
    ? cubicDerivativeAt(inSeg.p0, inSeg.c1, inSeg.c2, inSeg.p3, 1)
    : normalizeVec(inSeg.p3.x - inSeg.p0.x, inSeg.p3.y - inSeg.p0.y);
  const u1 = { x: -tanInAtEnd.x, y: -tanInAtEnd.y };

  // u2 points FORWARD along outgoing leg (from vertex i toward vertex i+1)
  const u2 = outSeg.isCurved
    ? cubicDerivativeAt(outSeg.p0, outSeg.c1, outSeg.c2, outSeg.p3, 0)
    : normalizeVec(outSeg.p3.x - outSeg.p0.x, outSeg.p3.y - outSeg.p0.y);

  const bx = u1.x + u2.x;
  const by = u1.y + u2.y;
  const bLen = Math.hypot(bx, by);
  const dot = clamp(u1.x * u2.x + u1.y * u2.y, -1, 1);
  const alpha = Math.acos(dot); // interior angle in (0, PI]
  const theta = Math.max(0.015, alpha * 0.5);
  const phi = Math.max(0, Math.PI - alpha);

  // If 180 deg straight line, bisector falls back to left normal of outgoing tangent
  const bisectorLocal =
    bLen > 1e-4 ? { x: bx / bLen, y: by / bLen } : { x: -u2.y, y: u2.x };

  const maxTangent = Math.min(inSeg.length, outSeg.length) * 0.49;
  const maxCircularRadius = alpha < Math.PI - 0.02
    ? maxTangent * Math.tan(theta)
    : maxTangent;

  return {
    inSeg,
    outSeg,
    d1: inSeg.length,
    d2: outSeg.length,
    u1,
    u2,
    alpha,
    theta,
    phi,
    bisectorLocal,
    maxTangent,
    maxRadius: Math.max(0, maxCircularRadius),
    hasNearFlatAngle: alpha >= Math.PI - 0.02,
  };
}

function buildCornerArcAnchors(pStart, tanIn, pEnd, tanOut, s1, s2, style, alpha, phi) {
  const cleanType = 'corner';
  if (style === 'chamfer') {
    return {
      startOutHandle: null,
      midAnchors: [],
      endInHandle: null,
    };
  }

  const hRatio =
    alpha > 0.03 && phi > 0.01 && alpha < Math.PI - 0.02
      ? (4 / 3) * Math.tan(alpha * 0.5) * Math.tan(phi * 0.25)
      : DEFAULT_KAPPA;

  if (style === 'concave') {
    const vApex = { x: pStart.x + tanIn.x * s1, y: pStart.y + tanIn.y * s1 };
    const opp = { x: pStart.x + pEnd.x - vApex.x, y: pStart.y + pEnd.y - vApex.y };
    const kFactor = clamp(hRatio, 0.25, 0.85);
    return {
      startOutHandle: lerpVec(pStart, opp, kFactor),
      midAnchors: [],
      endInHandle: lerpVec(pEnd, opp, kFactor),
    };
  }

  if (style === 'convex') {
    const kFactor = clamp(hRatio * 1.45, 0.35, 0.96);
    return {
      startOutHandle: { x: pStart.x + tanIn.x * (s1 * kFactor), y: pStart.y + tanIn.y * (s1 * kFactor) },
      midAnchors: [],
      endInHandle: { x: pEnd.x - tanOut.x * (s2 * kFactor), y: pEnd.y - tanOut.y * (s2 * kFactor) },
    };
  }

  // Exact circular arc ('round' or 'asymmetric')
  // For sharp acute corners (phi > ~100 deg) with balanced tangent legs, split into two exact G1 sub-arcs
  if (
    style !== 'asymmetric' &&
    phi > 1.75 &&
    phi < Math.PI - 0.03 &&
    s1 > 0 &&
    s2 > 0 &&
    Math.abs(s1 - s2) <= Math.max(s1, s2) * 0.15
  ) {
    const sAvg = (s1 + s2) * 0.5;
    const theta = alpha * 0.5;
    const R = sAvg * Math.tan(theta);
    const vApex = { x: pStart.x + tanIn.x * s1, y: pStart.y + tanIn.y * s1 };
    const bVec = normalizeVec(tanOut.x - tanIn.x, tanOut.y - tanIn.y);
    const sinTheta = Math.max(0.02, Math.sin(theta));
    const center = { x: vApex.x + bVec.x * (R / sinTheta), y: vApex.y + bVec.y * (R / sinTheta) };
    const pMid = { x: center.x - bVec.x * R, y: center.y - bVec.y * R };
    const tanMid = normalizeVec(pEnd.x - pStart.x, pEnd.y - pStart.y);
    const hHalf = (4 / 3) * R * Math.tan(phi * 0.125);
    return {
      startOutHandle: { x: pStart.x + tanIn.x * hHalf, y: pStart.y + tanIn.y * hHalf },
      midAnchors: [
        {
          id: createId('vtx'),
          x: pMid.x,
          y: pMid.y,
          inHandle: { x: pMid.x - tanMid.x * hHalf, y: pMid.y - tanMid.y * hHalf },
          outHandle: { x: pMid.x + tanMid.x * hHalf, y: pMid.y + tanMid.y * hHalf },
          type: 'smooth',
        },
      ],
      endInHandle: { x: pEnd.x - tanOut.x * hHalf, y: pEnd.y - tanOut.y * hHalf },
      cleanType,
    };
  }

  const f1 = clamp(s1 * hRatio, 0, s1 * 0.98);
  const f2 = clamp(s2 * hRatio, 0, s2 * 0.98);
  return {
    startOutHandle: { x: pStart.x + tanIn.x * f1, y: pStart.y + tanIn.y * f1 },
    midAnchors: [],
    endInHandle: { x: pEnd.x - tanOut.x * f2, y: pEnd.y - tanOut.y * f2 },
  };
}

/**
 * Resolves single-vertex `anchor.corner` live rounding specs (and legacy `cornerMeta`)
 * into clean output anchors ready for SVG path serialization, PDF export, or geometry baking.
 * Returns raw anchors directly if no active corners exist.
 */
export function resolveAnchorsLiveCorners(rawAnchors, closed) {
  if (!Array.isArray(rawAnchors) || rawAnchors.length === 0) return rawAnchors || [];
  const normSp = normalizeLegacyCornerSubpath({ closed: Boolean(closed), anchors: rawAnchors });
  const anchors = normSp.anchors;
  const m = anchors.length;
  if (m < 3) return anchors;

  const hasAnyActive = anchors.some((a, idx) => {
    const isEp = !closed && (idx === 0 || idx === m - 1);
    return !isEp && !a.locked && a.corner && (Number(a.corner.radius) || 0) >= 0.5;
  });
  if (!hasAnyActive) return anchors;

  const segs = buildSegmentTable(anchors, closed);

  // 1. Compute requested tangent trim lengths tIn[i], tOut[i] per vertex
  const specs = anchors.map((a, i) => {
    const isEp = !closed && (i === 0 || i === m - 1);
    const cfg = a.corner;
    if (isEp || a.locked || !cfg || (Number(cfg.radius) || 0) < 0.5) {
      return { active: false, tIn: 0, tOut: 0, geom: null, style: 'round' };
    }
    const geom = inspectAnchorCornerGeometry(anchors, closed, i, segs);
    if (!geom || geom.hasNearFlatAngle) {
      return { active: false, tIn: 0, tOut: 0, geom: null, style: cfg.style || 'round' };
    }
    const style = cfg.style || 'round';
    const tanTheta = Math.max(0.015, Math.tan(geom.theta));
    const r1 = Math.max(0, Number(cfg.radius) || 0);
    const r2 = style === 'asymmetric' ? Math.max(0, Number(cfg.radius2 ?? r1) || 0) : r1;
    // Exact circular fillet tangent distance: t = R / tan(theta)
    const tReq1 = style === 'asymmetric' ? r1 : r1 / tanTheta;
    const tReq2 = style === 'asymmetric' ? r2 : r2 / tanTheta;
    const symMax = Math.min(geom.d1, geom.d2) * 0.995;
    let tIn = Math.min(tReq1, geom.d1 * 0.995);
    let tOut = Math.min(tReq2, geom.d2 * 0.995);
    if (style !== 'asymmetric') {
      const tSym = Math.min(tIn, tOut, symMax);
      tIn = tSym;
      tOut = tSym;
    }
    if (tIn < 0.5 || tOut < 0.5) {
      return { active: false, tIn: 0, tOut: 0, geom, style };
    }
    return { active: true, tIn, tOut, geom, style };
  });

  // 2. Enforce edge-share clamping so neighboring rounded corners never self-intersect
  const segCount = segs.length;
  for (let s = 0; s < segCount; s++) {
    const i = s;
    const j = (s + 1) % m;
    const segLen = segs[s].length;
    const maxEdge = Math.max(0, segLen * 0.996);
    const sum = specs[i].tOut + specs[j].tIn;
    if (sum > maxEdge && sum > 1e-6) {
      const scale = maxEdge / sum;
      if (specs[i].active) {
        specs[i].tOut *= scale;
        if (specs[i].style !== 'asymmetric') specs[i].tIn = Math.min(specs[i].tIn, specs[i].tOut);
      }
      if (specs[j].active) {
        specs[j].tIn *= scale;
        if (specs[j].style !== 'asymmetric') specs[j].tOut = Math.min(specs[j].tOut, specs[j].tIn);
      }
    }
  }
  // Keep symmetric styles balanced after clamping across both adjacent edges
  for (let i = 0; i < m; i++) {
    if (!specs[i].active) continue;
    if (specs[i].style !== 'asymmetric') {
      const tSym = Math.min(specs[i].tIn, specs[i].tOut);
      specs[i].tIn = tSym;
      specs[i].tOut = tSym;
    }
    if (specs[i].tIn < 0.45 || specs[i].tOut < 0.45) {
      specs[i].active = false;
      specs[i].tIn = 0;
      specs[i].tOut = 0;
    }
  }

  // 3. Emit trimmed corner node ranges and split curved segments cleanly
  const outAnchors = [];
  const ranges = new Array(m);

  for (let i = 0; i < m; i++) {
    const a = anchors[i];
    const sp = specs[i];
    if (!sp.active) {
      const clean = { ...a, inHandle: a.inHandle ? { ...a.inHandle } : null, outHandle: a.outHandle ? { ...a.outHandle } : null };
      delete clean.corner;
      delete clean.cornerMeta;
      const idx = outAnchors.length;
      outAnchors.push(clean);
      ranges[i] = { startIdx: idx, endIdx: idx, uIn: 1, uOut: 0 };
      continue;
    }

    const { inSeg, outSeg } = sp.geom;
    const uIn = arcLengthToParam(inSeg, sp.tIn, true);
    const uOut = arcLengthToParam(outSeg, sp.tOut, false);

    const pStart = inSeg.isCurved
      ? evalCubicBezier(inSeg.p0, inSeg.c1, inSeg.c2, inSeg.p3, uIn)
      : lerpVec(inSeg.p0, inSeg.p3, uIn);
    const pEnd = outSeg.isCurved
      ? evalCubicBezier(outSeg.p0, outSeg.c1, outSeg.c2, outSeg.p3, uOut)
      : lerpVec(outSeg.p0, outSeg.p3, uOut);

    const tanIn = inSeg.isCurved
      ? cubicDerivativeAt(inSeg.p0, inSeg.c1, inSeg.c2, inSeg.p3, uIn)
      : normalizeVec(inSeg.p3.x - inSeg.p0.x, inSeg.p3.y - inSeg.p0.y);
    const tanOut = outSeg.isCurved
      ? cubicDerivativeAt(outSeg.p0, outSeg.c1, outSeg.c2, outSeg.p3, uOut)
      : normalizeVec(outSeg.p3.x - outSeg.p0.x, outSeg.p3.y - outSeg.p0.y);

    // Intersect tangent lines pStart + s1*tanIn and pEnd - s2*tanOut for curved-edge G1 fillet
    let s1 = sp.tIn;
    let s2 = sp.tOut;
    let phi = sp.geom.phi;
    let alpha = sp.geom.alpha;
    if (inSeg.isCurved || outSeg.isCurved) {
      const cosPhi = clamp(tanIn.x * tanOut.x + tanIn.y * tanOut.y, -1, 1);
      phi = Math.acos(cosPhi);
      alpha = Math.PI - phi;
      const dx = pEnd.x - pStart.x;
      const dy = pEnd.y - pStart.y;
      const det = tanIn.x * tanOut.y - tanIn.y * tanOut.x;
      if (Math.abs(det) > 1e-4) {
        const cand1 = (dx * tanOut.y - dy * tanOut.x) / det;
        const cand2 = (tanIn.x * dy - tanIn.y * dx) / det;
        if (cand1 > 0.25 && cand2 > 0.25 && cand1 < sp.tIn * 4 && cand2 < sp.tOut * 4) {
          s1 = cand1;
          s2 = cand2;
        }
      }
    }

    const arcSpec = buildCornerArcAnchors(pStart, tanIn, pEnd, tanOut, s1, s2, sp.style, alpha, phi);
    const startIdx = outAnchors.length;
    outAnchors.push({
      id: `${a.id}_c0`,
      x: pStart.x,
      y: pStart.y,
      inHandle: null,
      outHandle: arcSpec.startOutHandle,
      type: 'corner',
    });
    arcSpec.midAnchors.forEach((ma) => outAnchors.push(ma));
    const endIdx = outAnchors.length;
    outAnchors.push({
      id: `${a.id}_c1`,
      x: pEnd.x,
      y: pEnd.y,
      inHandle: arcSpec.endInHandle,
      outHandle: null,
      type: 'corner',
    });

    ranges[i] = { startIdx, endIdx, uIn, uOut };
  }

  // 4. Reconnect remaining segment spans [u0, u1] with exact De Casteljau handle preservation
  for (let s = 0; s < segCount; s++) {
    const i = s;
    const j = (s + 1) % m;
    const fromAnchor = outAnchors[ranges[i].endIdx];
    const toAnchor = outAnchors[ranges[j].startIdx];
    const seg = segs[s];
    const u0 = ranges[i].uOut;
    const u1 = ranges[j].uIn;

    if (!seg.isCurved) {
      fromAnchor.outHandle = null;
      toAnchor.inHandle = null;
    } else if (u1 - u0 <= 1e-5) {
      fromAnchor.outHandle = null;
      toAnchor.inHandle = null;
    } else {
      const sub = subCurveCubic(seg.p0, seg.c1, seg.c2, seg.p3, u0, u1);
      fromAnchor.outHandle = sub.c1;
      toAnchor.inHandle = sub.c2;
    }
  }

  // 5. Collapse near-zero segments (e.g. full pill/stadium corner joins) cleanly
  const finalAnchors = [];
  for (let idx = 0; idx < outAnchors.length; idx++) {
    const curr = outAnchors[idx];
    const prev = finalAnchors[finalAnchors.length - 1];
    if (prev && dist(prev, curr) < 0.05 && !prev.outHandle && !curr.inHandle) {
      prev.outHandle = curr.outHandle;
      continue;
    }
    finalAnchors.push(curr);
  }
  if (closed && finalAnchors.length > 2) {
    const first = finalAnchors[0];
    const last = finalAnchors[finalAnchors.length - 1];
    if (dist(first, last) < 0.05 && !last.outHandle && !first.inHandle) {
      first.inHandle = last.inHandle;
      finalAnchors.pop();
    }
  }

  return finalAnchors;
}

export function resolveSubpathLiveCorners(sp) {
  if (!sp) return sp;
  const resolved = resolveAnchorsLiveCorners(sp.anchors, sp.closed);
  return resolved === sp.anchors ? sp : { ...sp, anchors: resolved };
}
