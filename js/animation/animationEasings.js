/**
 * Easing curve registry, presets, and cubic-bezier evaluator for the Illustra Object Animator.
 */

import { clamp } from '../geometry/math.js';

export const CUBIC_BEZIER_PRESETS = [
  { id: 'linear', label: 'Linear', bezier: [0, 0, 1, 1] },
  { id: 'ease', label: 'Ease', bezier: [0.25, 0.1, 0.25, 1] },
  { id: 'easeInOut', label: 'Suave', bezier: [0.42, 0, 0.58, 1] },
  { id: 'easeOut', label: 'Desacel.', bezier: [0, 0, 0.58, 1] },
  { id: 'easeIn', label: 'Acelerar', bezier: [0.42, 0, 1, 1] },
  { id: 'easeOutCubic', label: 'Cúb. Out', bezier: [0.33, 1, 0.68, 1] },
  { id: 'easeInCubic', label: 'Cúb. In', bezier: [0.32, 0, 0.67, 0] },
  { id: 'easeInOutCubic', label: 'Cúb. I/O', bezier: [0.65, 0, 0.35, 1] },
  { id: 'easeOutQuart', label: 'Quárt. Out', bezier: [0.25, 1, 0.5, 1] },
  { id: 'easeOutExpo', label: 'Expo Out', bezier: [0.16, 1, 0.3, 1] },
  { id: 'snappy', label: 'Rápida', bezier: [0.2, 0.9, 0.3, 1] },
  { id: 'easeOutBack', label: 'Recuo Out', bezier: [0.34, 1.56, 0.64, 1] },
  { id: 'easeInBack', label: 'Recuo In', bezier: [0.36, 0, 0.66, -0.56] },
];

export const EASING_LIST = [
  { id: 'linear', label: 'Linear', bezier: [0, 0, 1, 1] },
  { id: 'ease', label: 'Ease', bezier: [0.25, 0.1, 0.25, 1] },
  { id: 'easeInOut', label: 'Suave', bezier: [0.42, 0, 0.58, 1] },
  { id: 'easeOut', label: 'Desacelerar', bezier: [0, 0, 0.58, 1] },
  { id: 'easeIn', label: 'Acelerar', bezier: [0.42, 0, 1, 1] },
  { id: 'easeOutCubic', label: 'Cúbica Out', bezier: [0.33, 1, 0.68, 1] },
  { id: 'easeInCubic', label: 'Cúbica In', bezier: [0.32, 0, 0.67, 0] },
  { id: 'easeInOutCubic', label: 'Cúbica In/Out', bezier: [0.65, 0, 0.35, 1] },
  { id: 'easeOutQuart', label: 'Quártica Out', bezier: [0.25, 1, 0.5, 1] },
  { id: 'easeOutExpo', label: 'Expo Out', bezier: [0.16, 1, 0.3, 1] },
  { id: 'snappy', label: 'Rápida', bezier: [0.2, 0.9, 0.3, 1] },
  { id: 'easeOutBack', label: 'Recuo Out', bezier: [0.34, 1.56, 0.64, 1] },
  { id: 'easeInBack', label: 'Recuo In', bezier: [0.36, 0, 0.66, -0.56] },
  { id: 'easeOutElastic', label: 'Elástico', bezier: null },
  { id: 'easeOutBounce', label: 'Quicar', bezier: null },
  { id: 'step', label: 'Degrau', bezier: null },
  { id: 'custom', label: 'Bézier Livre', bezier: [0.25, 0.85, 0.35, 1] },
];

const EASING_MAP = new Map(EASING_LIST.map((e) => [e.id, e]));

export const DEFAULT_CUSTOM_BEZIER = [0.25, 0.85, 0.35, 1];

export function getEasingMeta(id) {
  return EASING_MAP.get(id) || EASING_MAP.get('easeInOut');
}

function roundBezierCoord(v) {
  return Math.round(v * 100) / 100;
}

/**
 * Safely normalizes a 4-tuple cubic-bezier(x1, y1, x2, y2).
 * Handles 0 values accurately (no falsy fallback bugs).
 */
export function normalizeCubicBezier(bezier, fallback = DEFAULT_CUSTOM_BEZIER) {
  const fb = Array.isArray(fallback) && fallback.length === 4 ? fallback : DEFAULT_CUSTOM_BEZIER;
  if (!Array.isArray(bezier) || bezier.length !== 4) {
    return [...fb];
  }
  const n0 = Number(bezier[0]);
  const n1 = Number(bezier[1]);
  const n2 = Number(bezier[2]);
  const n3 = Number(bezier[3]);
  return [
    roundBezierCoord(clamp(Number.isFinite(n0) ? n0 : fb[0], 0, 1)),
    roundBezierCoord(clamp(Number.isFinite(n1) ? n1 : fb[1], -1, 2)),
    roundBezierCoord(clamp(Number.isFinite(n2) ? n2 : fb[2], 0, 1)),
    roundBezierCoord(clamp(Number.isFinite(n3) ? n3 : fb[3], -1, 2)),
  ];
}

/**
 * Returns the cubic-bezier tuple for an easing id, or null for non-bezier curves.
 */
export function getEasingBezierTuple(id, customBezier = null) {
  if (id === 'step' || id === 'easeOutElastic' || id === 'easeOutBounce') return null;
  if (id === 'custom') return normalizeCubicBezier(customBezier, DEFAULT_CUSTOM_BEZIER);
  const meta = getEasingMeta(id);
  return meta.bezier ? [...meta.bezier] : [...DEFAULT_CUSTOM_BEZIER];
}

/**
 * Finds the matching preset id for a given bezier tuple within tolerance.
 */
export function matchBezierPresetId(bezier, tolerance = 0.015) {
  if (!Array.isArray(bezier) || bezier.length !== 4) return null;
  const clean = normalizeCubicBezier(bezier);
  for (const p of CUBIC_BEZIER_PRESETS) {
    if (
      Math.abs(clean[0] - p.bezier[0]) <= tolerance &&
      Math.abs(clean[1] - p.bezier[1]) <= tolerance &&
      Math.abs(clean[2] - p.bezier[2]) <= tolerance &&
      Math.abs(clean[3] - p.bezier[3]) <= tolerance
    ) {
      return p.id;
    }
  }
  return null;
}

function sampleCubicX(t, x1, x2) {
  const mt = 1 - t;
  return 3 * mt * mt * t * x1 + 3 * mt * t * t * x2 + t * t * t;
}

function sampleCubicY(t, y1, y2) {
  const mt = 1 - t;
  return 3 * mt * mt * t * y1 + 3 * mt * t * t * y2 + t * t * t;
}

function sampleCubicDerivX(t, x1, x2) {
  const mt = 1 - t;
  return 3 * mt * mt * x1 + 6 * mt * t * (x2 - x1) + 3 * t * t * (1 - x2);
}

/**
 * Solves a CSS cubic-bezier(x1, y1, x2, y2) timing function for normalized progress t in [0..1].
 */
export function solveCubicBezier(t, x1, y1, x2, y2) {
  const u = clamp(t, 0, 1);
  if (u <= 0) return 0;
  if (u >= 1) return 1;
  if (x1 === y1 && x2 === y2) return u;

  let s = u;
  for (let i = 0; i < 6; i++) {
    const err = sampleCubicX(s, x1, x2) - u;
    if (Math.abs(err) < 1e-5) break;
    const dx = sampleCubicDerivX(s, x1, x2);
    if (Math.abs(dx) < 1e-5) break;
    s = clamp(s - err / dx, 0, 1);
  }

  let lo = 0;
  let hi = 1;
  let cur = s;
  for (let i = 0; i < 10; i++) {
    const x = sampleCubicX(cur, x1, x2);
    if (Math.abs(x - u) < 1e-5) break;
    if (x < u) lo = cur;
    else hi = cur;
    cur = (lo + hi) * 0.5;
  }
  return sampleCubicY(cur, y1, y2);
}

function easeOutElastic(t) {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  const c4 = (2 * Math.PI) / 3;
  return Math.pow(2, -10 * t) * Math.sin((t * 10 - 0.75) * c4) + 1;
}

function easeOutBounce(t) {
  const n1 = 7.5625;
  const d1 = 2.75;
  if (t < 1 / d1) return n1 * t * t;
  if (t < 2 / d1) {
    const k = t - 1.5 / d1;
    return n1 * k * k + 0.75;
  }
  if (t < 2.5 / d1) {
    const k = t - 2.25 / d1;
    return n1 * k * k + 0.9375;
  }
  const k = t - 2.625 / d1;
  return n1 * k * k + 0.984375;
}

export function evaluateEasing(id, t, customBezier = null) {
  const u = clamp(t, 0, 1);
  if (id === 'linear') return u;
  if (id === 'step') return u >= 1 ? 1 : 0;
  if (id === 'easeOutElastic') return easeOutElastic(u);
  if (id === 'easeOutBounce') return easeOutBounce(u);

  if (id === 'custom' && Array.isArray(customBezier) && customBezier.length === 4) {
    const [x1, y1, x2, y2] = normalizeCubicBezier(customBezier);
    return solveCubicBezier(u, x1, y1, x2, y2);
  }

  const meta = getEasingMeta(id);
  if (meta.bezier) {
    const [x1, y1, x2, y2] = meta.bezier;
    return solveCubicBezier(u, x1, y1, x2, y2);
  }
  return u;
}

export function formatCssTimingFunction(id, customBezier = null) {
  if (id === 'step') return 'steps(1, end)';
  if (id === 'linear') return 'linear';
  if (id === 'custom' && Array.isArray(customBezier) && customBezier.length === 4) {
    const clean = normalizeCubicBezier(customBezier);
    return `cubic-bezier(${clean.map((v) => v.toFixed(2)).join(', ')})`;
  }
  const meta = getEasingMeta(id);
  if (meta.bezier) {
    return `cubic-bezier(${meta.bezier.join(', ')})`;
  }
  return 'ease-in-out';
}

/**
 * Generates an SVG path preview for a compact easing icon inside pickers & preset chips.
 */
export function buildEasingPreviewPath(id, customBezier = null, width = 34, height = 22, pad = 3) {
  const iw = width - pad * 2;
  const ih = height - pad * 2;
  const pts = [];
  const steps = 18;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const v = evaluateEasing(id, t, customBezier);
    const x = pad + t * iw;
    const y = pad + (1 - clamp(v, -0.35, 1.35)) * ih;
    pts.push(`${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`);
  }
  return pts.join(' ');
}
