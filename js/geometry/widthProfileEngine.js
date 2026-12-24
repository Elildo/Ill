import { clamp, dist } from './math.js';
import { buildObjectLocalMatrix, applyAffineToPoint } from './liquidGlassEngine.js';
import { getResolvedSubpaths, shapeToAnchors } from './pathParser.js';

export const WIDTH_PROFILE_PRESETS = [
  {
    id: 'uniform',
    label: 'Uniforme',
    points: [
      { t: 0, widthLeft: 1, widthRight: 1 },
      { t: 1, widthLeft: 1, widthRight: 1 },
    ],
  },
  {
    id: 'leaf',
    label: 'Lente / Folha',
    points: [
      { t: 0, widthLeft: 0.04, widthRight: 0.04 },
      { t: 0.5, widthLeft: 1.65, widthRight: 1.65 },
      { t: 1, widthLeft: 0.04, widthRight: 0.04 },
    ],
  },
  {
    id: 'taperEnd',
    label: 'Afilar Ponta',
    points: [
      { t: 0, widthLeft: 1.25, widthRight: 1.25 },
      { t: 1, widthLeft: 0.04, widthRight: 0.04 },
    ],
  },
  {
    id: 'taperBoth',
    label: 'Afilar Pontas',
    points: [
      { t: 0, widthLeft: 0.04, widthRight: 0.04 },
      { t: 0.16, widthLeft: 1.0, widthRight: 1.0 },
      { t: 0.84, widthLeft: 1.0, widthRight: 1.0 },
      { t: 1, widthLeft: 0.04, widthRight: 0.04 },
    ],
  },
  {
    id: 'brush',
    label: 'Pincel Chinês',
    points: [
      { t: 0, widthLeft: 0.1, widthRight: 0.1 },
      { t: 0.22, widthLeft: 1.48, widthRight: 1.48 },
      { t: 0.62, widthLeft: 1.0, widthRight: 1.0 },
      { t: 0.85, widthLeft: 0.45, widthRight: 0.45 },
      { t: 1, widthLeft: 0.06, widthRight: 0.06 },
    ],
  },
  {
    id: 'calligraphy',
    label: 'Caligrafia',
    points: [
      { t: 0, widthLeft: 1.15, widthRight: 0.25 },
      { t: 0.35, widthLeft: 0.4, widthRight: 1.3 },
      { t: 0.7, widthLeft: 1.45, widthRight: 0.3 },
      { t: 1, widthLeft: 0.3, widthRight: 1.0 },
    ],
  },
  {
    id: 'hourglass',
    label: 'Ampulheta',
    points: [
      { t: 0, widthLeft: 1.5, widthRight: 1.5 },
      { t: 0.5, widthLeft: 0.25, widthRight: 0.25 },
      { t: 1, widthLeft: 1.5, widthRight: 1.5 },
    ],
  },
  {
    id: 'wave',
    label: 'Onda',
    points: [
      { t: 0, widthLeft: 0.2, widthRight: 0.2 },
      { t: 0.25, widthLeft: 1.45, widthRight: 1.45 },
      { t: 0.5, widthLeft: 0.35, widthRight: 0.35 },
      { t: 0.75, widthLeft: 1.45, widthRight: 1.45 },
      { t: 1, widthLeft: 0.2, widthRight: 0.2 },
    ],
  },
  {
    id: 'asymmetric',
    label: 'Assimétrico',
    points: [
      { t: 0, widthLeft: 0.15, widthRight: 0.15 },
      { t: 0.45, widthLeft: 1.85, widthRight: 0.35 },
      { t: 1, widthLeft: 0.15, widthRight: 0.15 },
    ],
  },
];

export function hasActiveWidthProfile(obj) {
  return Boolean(
    obj &&
    (obj.kind === 'path' || obj.kind === 'shape') &&
    (obj.stroke?.width || 0) > 0 &&
    Array.isArray(obj.widthProfile) &&
    obj.widthProfile.length > 0
  );
}

function normalizeSortedProfile(profile, baseHalfWidth = 2) {
  if (!Array.isArray(profile) || profile.length === 0) return [];
  return profile
    .map((p) => ({
      t: clamp(Number(p.t) || 0, 0, 1),
      widthLeft: Math.max(0, Number(p.widthLeft ?? baseHalfWidth)),
      widthRight: Math.max(0, Number(p.widthRight ?? baseHalfWidth)),
    }))
    .sort((a, b) => a.t - b.t);
}

/**
 * Fritsch-Carlson monotone cubic Hermite interpolation of width values.
 * Prevents overshoot / negative ringing bumps around sharp width transitions.
 */
function buildMonotoneHermiteEval(ts, ys) {
  const n = ts.length;
  if (n === 0) return () => 0;
  if (n === 1) return () => Math.max(0, ys[0]);

  const dx = new Array(n - 1);
  const dy = new Array(n - 1);
  const m = new Array(n - 1);
  for (let i = 0; i < n - 1; i++) {
    dx[i] = Math.max(1e-6, ts[i + 1] - ts[i]);
    dy[i] = ys[i + 1] - ys[i];
    m[i] = dy[i] / dx[i];
  }

  const tangents = new Array(n);
  tangents[0] = m[0];
  tangents[n - 1] = m[n - 2];
  for (let i = 1; i < n - 1; i++) {
    if (m[i - 1] * m[i] <= 0) {
      tangents[i] = 0;
    } else {
      tangents[i] = (m[i - 1] + m[i]) * 0.5;
    }
  }

  // Enforce monotonicity so curve stays bounded between neighboring control points
  for (let i = 0; i < n - 1; i++) {
    if (Math.abs(m[i]) < 1e-8) {
      tangents[i] = 0;
      tangents[i + 1] = 0;
    } else {
      const a = tangents[i] / m[i];
      const b = tangents[i + 1] / m[i];
      const s = a * a + b * b;
      if (s > 9) {
        const tau = 3 / Math.sqrt(s);
        tangents[i] = tau * a * m[i];
        tangents[i + 1] = tau * b * m[i];
      }
    }
  }

  return (u) => {
    if (u <= ts[0]) return Math.max(0, ys[0]);
    if (u >= ts[n - 1]) return Math.max(0, ys[n - 1]);
    let i = 0;
    while (i < n - 2 && ts[i + 1] < u) i++;
    const h = dx[i];
    const s = clamp((u - ts[i]) / h, 0, 1);
    const s2 = s * s;
    const s3 = s2 * s;
    const h00 = 2 * s3 - 3 * s2 + 1;
    const h10 = s3 - 2 * s2 + s;
    const h01 = -2 * s3 + 3 * s2;
    const h11 = s3 - s2;
    return Math.max(0, h00 * ys[i] + h10 * h * tangents[i] + h01 * ys[i + 1] + h11 * h * tangents[i + 1]);
  };
}

/**
 * Smooth monotone cubic interpolation of width profile at normalized arc t in [0, 1].
 */
export function evaluateWidthProfileAt(profile, t, baseHalfWidth = 2) {
  const sorted = normalizeSortedProfile(profile, baseHalfWidth);
  if (sorted.length === 0) {
    return { left: baseHalfWidth, right: baseHalfWidth };
  }
  const u = clamp(t, 0, 1);
  if (sorted.length === 1 || u <= sorted[0].t) {
    return { left: sorted[0].widthLeft, right: sorted[0].widthRight };
  }
  if (u >= sorted[sorted.length - 1].t) {
    const last = sorted[sorted.length - 1];
    return { left: last.widthLeft, right: last.widthRight };
  }

  const ts = sorted.map((p) => p.t);
  const evalL = buildMonotoneHermiteEval(ts, sorted.map((p) => p.widthLeft));
  const evalR = buildMonotoneHermiteEval(ts, sorted.map((p) => p.widthRight));
  return { left: evalL(u), right: evalR(u) };
}

export function ensureWidthProfilePoints(obj) {
  const baseHalf = Math.max(0.5, (obj?.stroke?.width || 2) * 0.5);
  if (Array.isArray(obj?.widthProfile) && obj.widthProfile.length > 0) {
    return normalizeSortedProfile(obj.widthProfile, baseHalf);
  }
  return [
    { t: 0, widthLeft: baseHalf, widthRight: baseHalf },
    { t: 1, widthLeft: baseHalf, widthRight: baseHalf },
  ];
}

/**
 * Adds or updates a width control point on an object's widthProfile.
 */
export function upsertWidthProfilePoint(obj, t, widthLeft, widthRight, mergeTolerance = 0.035) {
  const current = ensureWidthProfilePoints(obj);
  const nt = clamp(t, 0, 1);
  const existingIdx = current.findIndex((p) => Math.abs(p.t - nt) <= mergeTolerance);
  const nextPoint = {
    t: nt,
    widthLeft: Math.max(0, Number(widthLeft)),
    widthRight: Math.max(0, Number(widthRight)),
  };
  if (existingIdx >= 0) {
    current[existingIdx] = { ...current[existingIdx], ...nextPoint };
  } else {
    current.push(nextPoint);
  }
  current.sort((a, b) => a.t - b.t);
  return current;
}

export function updateWidthProfilePointAtIndex(obj, index, patch = {}) {
  const current = ensureWidthProfilePoints(obj);
  if (index < 0 || index >= current.length) return { profile: current, index: -1 };
  const target = { ...current[index] };
  if (patch.t !== undefined && Number.isFinite(Number(patch.t))) {
    target.t = clamp(Number(patch.t), 0, 1);
  }
  if (patch.widthLeft !== undefined && Number.isFinite(Number(patch.widthLeft))) {
    target.widthLeft = Math.max(0, Number(patch.widthLeft));
  }
  if (patch.widthRight !== undefined && Number.isFinite(Number(patch.widthRight))) {
    target.widthRight = Math.max(0, Number(patch.widthRight));
  }
  const tagged = current.map((p, i) => (i === index ? { ...target, __sel: true } : { ...p, __sel: false }));
  tagged.sort((a, b) => a.t - b.t);
  const nextIdx = tagged.findIndex((p) => p.__sel);
  const profile = tagged.map(({ __sel, ...rest }) => rest);
  return { profile, index: nextIdx };
}

export function moveWidthProfilePoint(obj, index, nextT) {
  const current = ensureWidthProfilePoints(obj);
  if (index < 0 || index >= current.length) return { profile: current, index: -1 };
  const prevT = index > 0 ? current[index - 1].t + 0.008 : 0;
  const maxT = index < current.length - 1 ? current[index + 1].t - 0.008 : 1;
  const clampedT = clamp(Number(nextT) || 0, Math.min(prevT, maxT), Math.max(prevT, maxT));
  const next = current.map((p, i) => (i === index ? { ...p, t: clampedT } : { ...p }));
  return { profile: next, index };
}

export function removeWidthProfilePoint(obj, index) {
  const current = ensureWidthProfilePoints(obj);
  if (index < 0 || index >= current.length) return current;
  if (current.length <= 2) return null;
  return current.filter((_, i) => i !== index);
}

export function duplicateWidthProfilePoint(obj, index) {
  const current = ensureWidthProfilePoints(obj);
  if (index < 0 || index >= current.length) return { profile: current, index: -1 };
  const src = current[index];
  const candidateAfter = src.t + 0.08 <= 0.99 ? src.t + 0.08 : null;
  const candidateBefore = src.t - 0.08 >= 0.01 ? src.t - 0.08 : null;
  let nextT = candidateAfter ?? candidateBefore ?? clamp(src.t + 0.03, 0, 1);
  if (current.some((p) => Math.abs(p.t - nextT) < 0.015)) {
    nextT = clamp(src.t + (src.t < 0.5 ? 0.04 : -0.04), 0, 1);
  }
  const copy = { t: nextT, widthLeft: src.widthLeft, widthRight: src.widthRight, __sel: true };
  const tagged = current.map((p) => ({ ...p, __sel: false })).concat(copy);
  tagged.sort((a, b) => a.t - b.t);
  const nextIdx = tagged.findIndex((p) => p.__sel);
  return { profile: tagged.map(({ __sel, ...rest }) => rest), index: nextIdx };
}

export function flipWidthProfile(profile) {
  if (!Array.isArray(profile) || profile.length === 0) return null;
  return profile.map((p) => ({
    t: clamp(Number(p.t) || 0, 0, 1),
    widthLeft: Math.max(0, Number(p.widthRight) || 0),
    widthRight: Math.max(0, Number(p.widthLeft) || 0),
  }));
}

export function reverseWidthProfile(profile) {
  if (!Array.isArray(profile) || profile.length === 0) return null;
  return profile
    .map((p) => ({
      t: clamp(1 - (Number(p.t) || 0), 0, 1),
      widthLeft: Math.max(0, Number(p.widthRight) || 0),
      widthRight: Math.max(0, Number(p.widthLeft) || 0),
    }))
    .sort((a, b) => a.t - b.t);
}

export function applyWidthProfilePreset(obj, presetId) {
  const preset = WIDTH_PROFILE_PRESETS.find((p) => p.id === presetId) || WIDTH_PROFILE_PRESETS[0];
  const baseHalf = Math.max(0.5, (obj?.stroke?.width || 4) * 0.5);
  if (preset.id === 'uniform') return null;
  return preset.points.map((pt) => ({
    t: pt.t,
    widthLeft: pt.widthLeft * baseHalf,
    widthRight: pt.widthRight * baseHalf,
  }));
}

/**
 * Generates an SVG path `d` string representing a tiny horizontal silhouette of a preset
 * for rendering crisp mini-previews inside the Width Tool preset picker.
 */
export function buildWidthPresetPreviewPath(preset, w = 64, h = 18) {
  const pts = preset?.points || WIDTH_PROFILE_PRESETS[0].points;
  const midY = h * 0.5;
  const maxAmp = Math.max(
    1,
    ...pts.map((p) => Math.max(Number(p.widthLeft) || 0, Number(p.widthRight) || 0))
  );
  const scaleY = (h * 0.38) / Math.max(1.2, maxAmp);
  const samples = 24;
  const top = [];
  const bottom = [];
  for (let i = 0; i <= samples; i++) {
    const u = i / samples;
    const x = 2 + u * (w - 4);
    const { left, right } = evaluateWidthProfileAt(pts, u, 1);
    top.push(`${x.toFixed(1)} ${(midY - left * scaleY).toFixed(1)}`);
    bottom.push(`${x.toFixed(1)} ${(midY + right * scaleY).toFixed(1)}`);
  }
  return `M ${top.join(' L ')} L ${bottom.reverse().join(' L ')} Z`;
}

function evalCubicLocal(p0, c1, c2, p3, t) {
  const mt = 1 - t;
  const mt2 = mt * mt;
  const t2 = t * t;
  return {
    x: mt2 * mt * p0.x + 3 * mt2 * t * c1.x + 3 * mt * t2 * c2.x + t2 * t * p3.x,
    y: mt2 * mt * p0.y + 3 * mt2 * t * c1.y + 3 * mt * t2 * c2.y + t2 * t * p3.y,
  };
}

function sampleLocalSubpath(sp, samplesPerSeg = 18) {
  const anchors = sp?.anchors || [];
  if (anchors.length < 2) return [];
  const closed = Boolean(sp.closed);
  const segCount = closed ? anchors.length : anchors.length - 1;
  const pts = [];

  for (let i = 0; i < segCount; i++) {
    const a = anchors[i];
    const b = anchors[(i + 1) % anchors.length];
    const isCurved = Boolean(a.outHandle || b.inHandle);
    const steps = isCurved ? samplesPerSeg : Math.max(4, Math.ceil(dist(a, b) / 8));
    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      if (!isCurved) {
        pts.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
      } else {
        pts.push(evalCubicLocal(a, a.outHandle || a, b.inHandle || b, b, t));
      }
    }
  }
  const endPt = closed ? anchors[0] : anchors[anchors.length - 1];
  pts.push({ x: endPt.x, y: endPt.y });
  return pts;
}

function computeArcLengths(pts) {
  const arc = [0];
  for (let i = 1; i < pts.length; i++) {
    arc.push(arc[i - 1] + dist(pts[i - 1], pts[i]));
  }
  return { arc, totalLen: Math.max(1e-4, arc[arc.length - 1] || 0) };
}

function computeTangentNormalAtIndex(pts, i, closed = false) {
  const n = pts.length;
  let prev;
  let next;
  if (closed && n >= 3) {
    const ringLen = n - 1; // last point duplicates first
    const idx = i >= ringLen ? 0 : i;
    prev = pts[(idx - 1 + ringLen) % ringLen];
    next = pts[(idx + 1) % ringLen];
  } else {
    prev = pts[Math.max(0, i - 1)];
    next = pts[Math.min(n - 1, i + 1)];
  }
  let tx = next.x - prev.x;
  let ty = next.y - prev.y;
  const tLen = Math.hypot(tx, ty) || 1;
  tx /= tLen;
  ty /= tLen;
  return { tx, ty, nx: -ty, ny: tx };
}

function buildRoundCapArc(center, startNormal, leftW, rightW, tx, ty, outwardSign, segs = 8) {
  const r = (leftW + rightW) * 0.5;
  if (r < 0.35) return [];
  const shift = (leftW - rightW) * 0.5;
  const capCenter = {
    x: center.x + startNormal.x * shift,
    y: center.y + startNormal.y * shift,
  };
  const arcPts = [];
  const baseAngle = Math.atan2(startNormal.y, startNormal.x);
  const endAngle = Math.atan2(-startNormal.y, -startNormal.x);
  const dirX = tx * outwardSign;
  const dirY = ty * outwardSign;
  const midDot = Math.cos((baseAngle + endAngle) * 0.5) * dirX + Math.sin((baseAngle + endAngle) * 0.5) * dirY;
  const sweep = midDot >= 0 ? Math.PI : -Math.PI;
  for (let s = 1; s < segs; s++) {
    const a = baseAngle + (sweep * s) / segs;
    arcPts.push({ x: capCenter.x + Math.cos(a) * r, y: capCenter.y + Math.sin(a) * r });
  }
  return arcPts;
}

/**
 * Generates closed polygon ribbon loops (local coords) representing the variable-width stroke.
 * Uses periodic normals on closed paths and respects lineCap ('round'/'square'/'butt') on open paths.
 */
export function buildVariableWidthOutlineLoops(obj) {
  if (!hasActiveWidthProfile(obj)) return [];
  const baseHalf = Math.max(0.5, (obj.stroke?.width || 2) * 0.5);
  const lineCap = obj.stroke?.lineCap || 'round';
  const subpaths = obj.kind === 'shape' ? [shapeToAnchors(obj)] : getResolvedSubpaths(obj);
  const loops = [];

  for (const sp of subpaths) {
    const pts = sampleLocalSubpath(sp, 18);
    if (pts.length < 2) continue;

    const { arc, totalLen } = computeArcLengths(pts);
    const leftPts = [];
    const rightPts = [];
    const normals = [];
    const tangents = [];
    const widths = [];

    for (let i = 0; i < pts.length; i++) {
      const { tx, ty, nx, ny } = computeTangentNormalAtIndex(pts, i, Boolean(sp.closed));
      const u = arc[i] / totalLen;
      const { left, right } = evaluateWidthProfileAt(obj.widthProfile, u, baseHalf);
      normals.push({ x: nx, y: ny });
      tangents.push({ x: tx, y: ty });
      widths.push({ left, right });
      leftPts.push({ x: pts[i].x + nx * left, y: pts[i].y + ny * left });
      rightPts.push({ x: pts[i].x - nx * right, y: pts[i].y - ny * right });
    }

    if (sp.closed) {
      loops.push(leftPts);
      loops.push(rightPts.slice().reverse());
    } else {
      const nLast = pts.length - 1;
      const startW = widths[0];
      const endW = widths[nLast];
      let endCap = [];
      let startCap = [];

      if (lineCap === 'square') {
        const sExt = (startW.left + startW.right) * 0.5;
        const eExt = (endW.left + endW.right) * 0.5;
        leftPts[0] = { x: leftPts[0].x - tangents[0].x * sExt, y: leftPts[0].y - tangents[0].y * sExt };
        rightPts[0] = { x: rightPts[0].x - tangents[0].x * sExt, y: rightPts[0].y - tangents[0].y * sExt };
        leftPts[nLast] = { x: leftPts[nLast].x + tangents[nLast].x * eExt, y: leftPts[nLast].y + tangents[nLast].y * eExt };
        rightPts[nLast] = { x: rightPts[nLast].x + tangents[nLast].x * eExt, y: rightPts[nLast].y + tangents[nLast].y * eExt };
      } else if (lineCap === 'round') {
        endCap = buildRoundCapArc(pts[nLast], normals[nLast], endW.left, endW.right, tangents[nLast].x, tangents[nLast].y, 1, 8);
        const startNormNeg = { x: -normals[0].x, y: -normals[0].y };
        startCap = buildRoundCapArc(pts[0], startNormNeg, startW.right, startW.left, tangents[0].x, tangents[0].y, -1, 8);
      }

      loops.push(leftPts.concat(endCap, rightPts.slice().reverse(), startCap));
    }
  }

  return loops;
}

export function buildVariableWidthOutlinePath(obj) {
  const loops = buildVariableWidthOutlineLoops(obj);
  if (loops.length === 0) return '';
  return loops
    .filter((lp) => lp.length >= 3)
    .map((lp) => `M ${lp.map((p) => `${p.x.toFixed(2)} ${p.y.toFixed(2)}`).join(' L ')} Z`)
    .join(' ');
}

/**
 * Computes the cumulative world affine matrix for an object including ancestor groups.
 */
export function getObjectWorldMatrix(doc, obj) {
  if (!obj) return [1, 0, 0, 1, 0, 0];
  const chain = [];
  let cur = obj;
  const seen = new Set();
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    chain.unshift(cur);
    cur = cur.parentId ? doc?.objects?.[cur.parentId] : null;
  }
  let worldMat = [1, 0, 0, 1, 0, 0];
  for (let i = 0; i < chain.length; i++) {
    const node = chain[i];
    const parent = i > 0 ? chain[i - 1] : null;
    const lm = buildObjectLocalMatrix(node, parent?.transform?.x || 0, parent?.transform?.y || 0);
    const a = worldMat;
    worldMat = [
      a[0] * lm[0] + a[2] * lm[1],
      a[1] * lm[0] + a[3] * lm[1],
      a[0] * lm[2] + a[2] * lm[3],
      a[1] * lm[2] + a[3] * lm[3],
      a[0] * lm[4] + a[2] * lm[5] + a[4],
      a[1] * lm[4] + a[3] * lm[5] + a[5],
    ];
  }
  return worldMat;
}

function invertAffine(m) {
  const det = m[0] * m[3] - m[1] * m[2];
  if (Math.abs(det) < 1e-8) return [1, 0, 0, 1, 0, 0];
  const inv = 1 / det;
  return [
    m[3] * inv,
    -m[1] * inv,
    -m[2] * inv,
    m[0] * inv,
    (m[2] * m[5] - m[3] * m[4]) * inv,
    (m[1] * m[4] - m[0] * m[5]) * inv,
  ];
}

function sampleLocalSpineWithFrame(obj, samplesPerSeg = 18) {
  const subpaths = obj?.kind === 'shape' ? [shapeToAnchors(obj)] : getResolvedSubpaths(obj);
  if (!subpaths?.length) return null;
  const sp = subpaths[0];
  const pts = sampleLocalSubpath(sp, samplesPerSeg);
  if (pts.length < 2) return null;
  const { arc, totalLen } = computeArcLengths(pts);
  return { pts, arc, totalLen, closed: Boolean(sp.closed) };
}

function sampleSpineAtArcT(spine, u) {
  const { pts, arc, totalLen, closed } = spine;
  const target = clamp(u, 0, 1) * totalLen;
  let i = 0;
  while (i < arc.length - 2 && arc[i + 1] < target) i++;
  const l0 = arc[i];
  const l1 = arc[i + 1] || l0 + 1;
  const f = l1 > l0 ? clamp((target - l0) / (l1 - l0), 0, 1) : 0;
  const pA = pts[i];
  const pB = pts[i + 1] || pA;
  const point = { x: pA.x + (pB.x - pA.x) * f, y: pA.y + (pB.y - pA.y) * f };
  const nA = computeTangentNormalAtIndex(pts, i, closed);
  const nB = computeTangentNormalAtIndex(pts, Math.min(pts.length - 1, i + 1), closed);
  let nx = nA.nx + (nB.nx - nA.nx) * f;
  let ny = nA.ny + (nB.ny - nA.ny) * f;
  const nLen = Math.hypot(nx, ny) || 1;
  nx /= nLen;
  ny /= nLen;
  return { point, normal: { x: nx, y: ny }, tangent: { x: ny, y: -nx } };
}

/**
 * Returns world-space centerline spine polyline for overlay rendering.
 */
export function sampleObjectSpineWorld(doc, obj, samplesPerSeg = 18) {
  const spine = sampleLocalSpineWithFrame(obj, samplesPerSeg);
  if (!spine) return null;
  const wm = getObjectWorldMatrix(doc, obj);
  const worldPts = spine.pts.map((p) => applyAffineToPoint(wm, p));
  return {
    points: worldPts,
    closed: spine.closed,
    svgD: worldPts.length >= 2
      ? `M ${worldPts.map((p) => `${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' L ')}${spine.closed ? ' Z' : ''}`
      : '',
  };
}

/**
 * Returns world-space interactive handles for every control point in an object's widthProfile.
 */
export function getWidthProfileHandlesWorld(doc, obj) {
  if (!obj || (obj.kind !== 'path' && obj.kind !== 'shape')) return [];
  const spine = sampleLocalSpineWithFrame(obj, 18);
  if (!spine) return [];
  const baseHalf = Math.max(0.5, (obj.stroke?.width || 4) * 0.5);
  const profile = ensureWidthProfilePoints(obj);
  const wm = getObjectWorldMatrix(doc, obj);

  return profile.map((pt, index) => {
    const frame = sampleSpineAtArcT(spine, pt.t);
    const localLeft = {
      x: frame.point.x + frame.normal.x * pt.widthLeft,
      y: frame.point.y + frame.normal.y * pt.widthLeft,
    };
    const localRight = {
      x: frame.point.x - frame.normal.x * pt.widthRight,
      y: frame.point.y - frame.normal.y * pt.widthRight,
    };
    const center = applyAffineToPoint(wm, frame.point);
    const leftPt = applyAffineToPoint(wm, localLeft);
    const rightPt = applyAffineToPoint(wm, localRight);
    const wnx = wm[0] * frame.normal.x + wm[2] * frame.normal.y;
    const wny = wm[1] * frame.normal.x + wm[3] * frame.normal.y;
    const wnLen = Math.hypot(wnx, wny) || 1;
    return {
      index,
      t: pt.t,
      center,
      leftPt,
      rightPt,
      normal: { x: wnx / wnLen, y: wny / wnLen },
      localNormal: frame.normal,
      localPoint: frame.point,
      widthLeft: pt.widthLeft,
      widthRight: pt.widthRight,
      totalWidth: pt.widthLeft + pt.widthRight,
    };
  });
}

/**
 * Projects a local point onto the primary subpath of an object, returning
 * normalized arc position t in [0,1], perpendicular signed distance, and closest point.
 */
export function projectPointOntoPathStroke(obj, localPt) {
  const spine = sampleLocalSpineWithFrame(obj, 18);
  if (!spine) return null;
  const { pts, arc, totalLen } = spine;
  const baseHalf = Math.max(0.5, (obj.stroke?.width || 4) * 0.5);

  let best = null;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len2 = dx * dx + dy * dy;
    const s = len2 < 1e-6 ? 0 : clamp(((localPt.x - a.x) * dx + (localPt.y - a.y) * dy) / len2, 0, 1);
    const cx = a.x + dx * s;
    const cy = a.y + dy * s;
    const d = Math.hypot(localPt.x - cx, localPt.y - cy);
    if (!best || d < best.dist) {
      const segLen = Math.sqrt(len2) || 1;
      const nx = -dy / segLen;
      const ny = dx / segLen;
      const signedDist = (localPt.x - cx) * nx + (localPt.y - cy) * ny;
      const u = (arc[i] + (arc[i + 1] - arc[i]) * s) / totalLen;
      const widths = evaluateWidthProfileAt(obj.widthProfile, u, baseHalf);
      best = {
        t: u,
        dist: d,
        signedDist,
        point: { x: cx, y: cy },
        normal: { x: nx, y: ny },
        widthLeft: widths.left,
        widthRight: widths.right,
      };
    }
  }
  return best;
}

/**
 * Projects a world-space point onto an object's stroke using its full cumulative world transform.
 */
export function projectWorldPointOntoStroke(doc, obj, worldPt) {
  if (!obj || (obj.kind !== 'path' && obj.kind !== 'shape')) return null;
  const wm = getObjectWorldMatrix(doc, obj);
  const inv = invertAffine(wm);
  const localPt = applyAffineToPoint(inv, worldPt);
  const proj = projectPointOntoPathStroke(obj, localPt);
  if (!proj) return null;
  const center = applyAffineToPoint(wm, proj.point);
  const leftPt = applyAffineToPoint(wm, {
    x: proj.point.x + proj.normal.x * proj.widthLeft,
    y: proj.point.y + proj.normal.y * proj.widthLeft,
  });
  const rightPt = applyAffineToPoint(wm, {
    x: proj.point.x - proj.normal.x * proj.widthRight,
    y: proj.point.y - proj.normal.y * proj.widthRight,
  });
  const wnx = wm[0] * proj.normal.x + wm[2] * proj.normal.y;
  const wny = wm[1] * proj.normal.x + wm[3] * proj.normal.y;
  const wnLen = Math.hypot(wnx, wny) || 1;
  return {
    ...proj,
    center,
    leftPt,
    rightPt,
    worldDist: Math.hypot(worldPt.x - center.x, worldPt.y - center.y),
    worldNormal: { x: wnx / wnLen, y: wny / wnLen },
    worldMat: wm,
    invWorldMat: inv,
    localPt,
  };
}

/**
 * Finds the closest visible vector path/shape stroke to a world point so users can
 * click directly on another object while using the Width Tool without switching tools.
 */
export function findClosestStrokeObjectAtWorld(doc, worldPt, maxDistWorld = 24) {
  if (!doc?.objects) return null;
  let best = null;
  const candidates = Object.values(doc.objects).filter(
    (o) => o && (o.kind === 'path' || o.kind === 'shape') && o.visible !== false && !o.locked
  );
  for (const obj of candidates) {
    const proj = projectWorldPointOntoStroke(doc, obj, worldPt);
    if (!proj) continue;
    const strokeMargin = Math.max(maxDistWorld, (obj.stroke?.width || 4) * 0.65);
    if (proj.worldDist <= strokeMargin && (!best || proj.worldDist < best.proj.worldDist)) {
      best = { objectId: obj.id, obj, proj };
    }
  }
  return best;
}
