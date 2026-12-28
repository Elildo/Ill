/**
 * Easing curve registry and cubic-bezier evaluator for the Illustra Object Animator.
 */

import { clamp } from '../geometry/math.js';

export const EASING_LIST = [
  { id: 'linear', label: 'Linear', bezier: [0, 0, 1, 1] },
  { id: 'easeInOut', label: 'Suave', bezier: [0.42, 0, 0.58, 1] },
  { id: 'easeOut', label: 'Desacelerar', bezier: [0, 0, 0.58, 1] },
  { id: 'easeIn', label: 'Acelerar', bezier: [0.42, 0, 1, 1] },
  { id: 'easeOutCubic', label: 'Cúbica Out', bezier: [0.33, 1, 0.68, 1] },
  { id: 'easeInCubic', label: 'Cúbica In', bezier: [0.32, 0, 0.67, 0] },
  { id: 'easeInOutCubic', label: 'Cúbica In/Out', bezier: [0.65, 0, 0.35, 1] },
  { id: 'easeOutQuart', label: 'Quártica Out', bezier: [0.25, 1, 0.5, 1] },
  { id: 'easeOutBack', label: 'Recuo Out', bezier: [0.34, 1.56, 0.64, 1] },
  { id: 'easeInBack', label: 'Recuo In', bezier: [0.36, 0, 0.66, -0.56] },
  { id: 'easeOutElastic', label: 'Elástico', bezier: null },
  { id: 'easeOutBounce', label: 'Quicar', bezier: null },
  { id: 'step', label: 'Degrau', bezier: null },
  { id: 'custom', label: 'Bézier Livre', bezier: [0.25, 0.85, 0.35, 1] },
];

const EASING_MAP = new Map(EASING_LIST.map((e) => [e.id, e]));

export function getEasingMeta(id) {
  return EASING_MAP.get(id) || EASING_MAP.get('easeInOut');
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
    return solveCubicBezier(
      u,
      clamp(Number(customBezier[0]) || 0, 0, 1),
      clamp(Number(customBezier[1]) || 0, -1, 2),
      clamp(Number(customBezier[2]) || 1, 0, 1),
      clamp(Number(customBezier[3]) || 1, -1, 2)
    );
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
    return `cubic-bezier(${customBezier.map((v) => Number(v).toFixed(2)).join(', ')})`;
  }
  const meta = getEasingMeta(id);
  if (meta.bezier) {
    return `cubic-bezier(${meta.bezier.join(', ')})`;
  }
  return 'ease-in-out';
}

/**
 * Generates an SVG path preview for a compact easing icon inside pickers.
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
