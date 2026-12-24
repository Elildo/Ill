import { clamp, dist } from './math.js';
import { getResolvedSubpaths, shapeToAnchors } from './pathParser.js';

export const WIDTH_PROFILE_PRESETS = [
  { id: 'uniform', label: 'Uniforme', points: [{ t: 0, widthLeft: 1, widthRight: 1 }, { t: 1, widthLeft: 1, widthRight: 1 }] },
  { id: 'brush', label: 'Pincel Chinês', points: [{ t: 0, widthLeft: 0.12, widthRight: 0.12 }, { t: 0.25, widthLeft: 1.4, widthRight: 1.4 }, { t: 0.65, widthLeft: 1.0, widthRight: 1.0 }, { t: 1, widthLeft: 0.08, widthRight: 0.08 }] },
  { id: 'taperEnd', label: 'Afilar Ponta', points: [{ t: 0, widthLeft: 1.2, widthRight: 1.2 }, { t: 1, widthLeft: 0.06, widthRight: 0.06 }] },
  { id: 'leaf', label: 'Folha / Lente', points: [{ t: 0, widthLeft: 0.05, widthRight: 0.05 }, { t: 0.5, widthLeft: 1.65, widthRight: 1.65 }, { t: 1, widthLeft: 0.05, widthRight: 0.05 }] },
  { id: 'asymmetric', label: 'Assimétrico', points: [{ t: 0, widthLeft: 0.2, widthRight: 0.2 }, { t: 0.45, widthLeft: 1.8, widthRight: 0.4 }, { t: 1, widthLeft: 0.2, widthRight: 0.2 }] },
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

/**
 * Smooth Catmull-Rom / monotone cubic interpolation of width profile at normalized arc t in [0, 1].
 */
export function evaluateWidthProfileAt(profile, t, baseHalfWidth = 2) {
  if (!Array.isArray(profile) || profile.length === 0) {
    return { left: baseHalfWidth, right: baseHalfWidth };
  }
  const sorted = profile
    .map((p) => ({
      t: clamp(Number(p.t) || 0, 0, 1),
      widthLeft: Math.max(0, Number(p.widthLeft ?? baseHalfWidth)),
      widthRight: Math.max(0, Number(p.widthRight ?? baseHalfWidth)),
    }))
    .sort((a, b) => a.t - b.t);

  const u = clamp(t, 0, 1);
  if (sorted.length === 1 || u <= sorted[0].t) {
    return { left: sorted[0].widthLeft, right: sorted[0].widthRight };
  }
  if (u >= sorted[sorted.length - 1].t) {
    const last = sorted[sorted.length - 1];
    return { left: last.widthLeft, right: last.widthRight };
  }

  let i = 0;
  while (i < sorted.length - 1 && sorted[i + 1].t < u) i++;
  const p1 = sorted[i];
  const p2 = sorted[i + 1];
  const p0 = sorted[Math.max(0, i - 1)];
  const p3 = sorted[Math.min(sorted.length - 1, i + 2)];
  const span = Math.max(1e-5, p2.t - p1.t);
  const s = (u - p1.t) / span;
  // Smoothstep-blended Catmull-Rom avoids overshoot into negative widths
  const catmull = (a, b, c, d) => {
    const v = 0.5 * (
      (2 * b) +
      (-a + c) * s +
      (2 * a - 5 * b + 4 * c - d) * s * s +
      (-a + 3 * b - 3 * c + d) * s * s * s
    );
    return Math.max(0, v);
  };
  return {
    left: catmull(p0.widthLeft, p1.widthLeft, p2.widthLeft, p3.widthLeft),
    right: catmull(p0.widthRight, p1.widthRight, p2.widthRight, p3.widthRight),
  };
}

/**
 * Adds or updates a width control point on an object's widthProfile.
 */
export function upsertWidthProfilePoint(obj, t, widthLeft, widthRight, mergeTolerance = 0.04) {
  const baseHalf = Math.max(0.5, (obj?.stroke?.width || 2) * 0.5);
  const current = Array.isArray(obj?.widthProfile) && obj.widthProfile.length > 0
    ? obj.widthProfile.map((p) => ({ ...p }))
    : [
        { t: 0, widthLeft: baseHalf, widthRight: baseHalf },
        { t: 1, widthLeft: baseHalf, widthRight: baseHalf },
      ];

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

function evalCubicLocal(p0, c1, c2, p3, t) {
  const mt = 1 - t;
  const mt2 = mt * mt;
  const t2 = t * t;
  return {
    x: mt2 * mt * p0.x + 3 * mt2 * t * c1.x + 3 * mt * t2 * c2.x + t2 * t * p3.x,
    y: mt2 * mt * p0.y + 3 * mt2 * t * c1.y + 3 * mt * t2 * c2.y + t2 * t * p3.y,
  };
}

function sampleLocalSubpath(sp, samplesPerSeg = 14) {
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

/**
 * Generates closed polygon ribbon loops (local coords) representing the variable-width stroke.
 * Used both for live SVG rendering, SVG export, and strokeToPathEngine expansion!
 */
export function buildVariableWidthOutlineLoops(obj) {
  if (!hasActiveWidthProfile(obj)) return [];
  const baseHalf = Math.max(0.5, (obj.stroke?.width || 2) * 0.5);
  const subpaths = obj.kind === 'shape' ? [shapeToAnchors(obj)] : getResolvedSubpaths(obj);
  const loops = [];

  for (const sp of subpaths) {
    const pts = sampleLocalSubpath(sp, 16);
    if (pts.length < 2) continue;

    // Cumulative arc length
    const arc = [0];
    for (let i = 1; i < pts.length; i++) {
      arc.push(arc[i - 1] + dist(pts[i - 1], pts[i]));
    }
    const totalLen = Math.max(1e-4, arc[arc.length - 1]);

    const leftPts = [];
    const rightPts = [];

    for (let i = 0; i < pts.length; i++) {
      const prev = pts[Math.max(0, i - 1)];
      const next = pts[Math.min(pts.length - 1, i + 1)];
      let tx = next.x - prev.x;
      let ty = next.y - prev.y;
      const tLen = Math.hypot(tx, ty) || 1;
      tx /= tLen;
      ty /= tLen;
      const nx = -ty;
      const ny = tx;

      const u = arc[i] / totalLen;
      const { left, right } = evaluateWidthProfileAt(obj.widthProfile, u, baseHalf);
      leftPts.push({ x: pts[i].x + nx * left, y: pts[i].y + ny * left });
      rightPts.push({ x: pts[i].x - nx * right, y: pts[i].y - ny * right });
    }

    if (sp.closed) {
      // Closed path -> outer loop + inner reversed loop (evenodd fills ring cleanly!)
      loops.push(leftPts);
      loops.push(rightPts.slice().reverse());
    } else {
      // Open path -> single continuous closed ribbon
      loops.push(leftPts.concat(rightPts.reverse()));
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
 * Projects a local point onto the primary subpath of an object, returning
 * normalized arc position t in [0,1], perpendicular signed distance, and closest point.
 */
export function projectPointOntoPathStroke(obj, localPt) {
  const subpaths = obj.kind === 'shape' ? [shapeToAnchors(obj)] : getResolvedSubpaths(obj);
  if (!subpaths?.length) return null;
  const pts = sampleLocalSubpath(subpaths[0], 16);
  if (pts.length < 2) return null;

  const arc = [0];
  for (let i = 1; i < pts.length; i++) arc.push(arc[i - 1] + dist(pts[i - 1], pts[i]));
  const totalLen = Math.max(1e-4, arc[arc.length - 1]);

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
      best = { t: u, dist: d, signedDist, point: { x: cx, y: cy }, normal: { x: nx, y: ny } };
    }
  }
  return best;
}
