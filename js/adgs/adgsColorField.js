/**
 * ADGS — Color Field Transport & Perceptual OKLab Interpolation.
 * Preserves gradient stops, opacities, order, and color identity while transporting
 * colors smoothly through the inverse geometric deformation C(x, y) = C0(Phi^-1(x, y)).
 */

import { clamp } from '../geometry/math.js';

export const DEFAULT_ADGS_STOPS = [
  { offset: 0, color: '#8752FC', opacity: 1 },
  { offset: 0.5, color: '#3B82F6', opacity: 1 },
  { offset: 1, color: '#22C55E', opacity: 1 },
];

export const DEFAULT_ADGS_PARAMS = {
  enabled: true,
  baseMode: 'linear', // 'linear' | 'radial'
  angle: 90, // degrees for linear field
  influence: 0.72, // 0..1 — spatial influence radius of vertex moves
  elasticity: 0.68, // 0..1 — biharmonic smoothness propagation
  smoothness: 0.35, // 0..1 — perceptual color field smoothing
  stiffness: 0.30, // 0..1 — regularization / resistance to distortion
  precision: 0.55, // 0..1 — adaptive internal mesh density
  propagation: 1.0, // 0..1.5 — strength of deformation transmitted to color field
  tension: 0.45, // 0..1 — local response tightness around moved vertices
  preserveColors: true,
  locked: false,
  showMesh: false,
  blockAverage: false,
  blockLiquidGlass: false,
  blockGlassIntensity: 0.78, // 0..1 — overall liquid glass visibility per block
  blockGlassBevel: 0.28, // 0.05..0.6 — bevel/thickness depth around each block edge
  blockGlassSpecular: 0.90, // 0..1.5 — glossy specular & rim highlight intensity
  blockGlassRefraction: 0.55, // 0..1 — optical distortion & subtle RGB dispersion per block
  blockGlassLightAngle: -45, // degrees (-180..180)
  exportResolution: '4k', // '1k' | '2k' | '4k' | '8k'
  groupMode: 'individual', // 'individual' | 'joint'
};

export function normalizeHexColor(hex, fallback = '#8752FC') {
  if (typeof hex !== 'string') return fallback;
  const s = hex.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(s)) return s.toUpperCase();
  if (/^#[0-9a-fA-F]{3}$/.test(s)) {
    return `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`.toUpperCase();
  }
  const m = s.match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/i);
  if (m) {
    const toH = (v) => clamp(Math.round(Number(v) || 0), 0, 255).toString(16).padStart(2, '0');
    return `#${toH(m[1])}${toH(m[2])}${toH(m[3])}`.toUpperCase();
  }
  return fallback;
}

export function hexToRgba(hex, opacity = 1) {
  const norm = normalizeHexColor(hex, '#8752FC');
  return {
    r: parseInt(norm.slice(1, 3), 16),
    g: parseInt(norm.slice(3, 5), 16),
    b: parseInt(norm.slice(5, 7), 16),
    a: clamp(Number.isFinite(Number(opacity)) ? Number(opacity) : 1, 0, 1),
  };
}

function srgbToLinear(c) {
  const v = clamp(c, 0, 1);
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

function linearToSrgb(c) {
  const v = clamp(c, 0, 1);
  return v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
}

/**
 * Converts sRGB [0..255] to Björn Ottosson's perceptual OKLab space.
 */
export function rgbToOklab(r, g, b) {
  const lr = srgbToLinear(r / 255);
  const lg = srgbToLinear(g / 255);
  const lb = srgbToLinear(b / 255);

  const l = 0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb;
  const m = 0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb;
  const s = 0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb;

  const l_ = Math.cbrt(Math.max(0, l));
  const m_ = Math.cbrt(Math.max(0, m));
  const s_ = Math.cbrt(Math.max(0, s));

  return {
    L: 0.2104542553 * l_ + 0.7936177850 * m_ - 0.0040720468 * s_,
    a: 1.9779984951 * l_ - 2.4285922050 * m_ + 0.4505937099 * s_,
    b: 0.0259040371 * l_ + 0.7827717662 * m_ - 0.8086757660 * s_,
  };
}

/**
 * Converts OKLab back to clamped sRGB [0..255].
 */
export function oklabToRgb(L, a, b) {
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.2914855480 * b;

  const l = l_ * l_ * l_;
  const m = m_ * m_ * m_;
  const s = s_ * s_ * s_;

  const lr = +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
  const lg = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
  const lb = -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s;

  return {
    r: Math.round(linearToSrgb(lr) * 255),
    g: Math.round(linearToSrgb(lg) * 255),
    b: Math.round(linearToSrgb(lb) * 255),
  };
}

export function hexToOklab(hex, opacity = 1) {
  const rgba = hexToRgba(hex, opacity);
  const lab = rgbToOklab(rgba.r, rgba.g, rgba.b);
  return { L: lab.L, a: lab.a, b: lab.b, alpha: rgba.a };
}

export function oklabToHex(L, a, b) {
  const { r, g, b: bl } = oklabToRgb(L, a, b);
  const toH = (v) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0');
  return `#${toH(r)}${toH(g)}${toH(bl)}`.toUpperCase();
}

export function normalizeAdgsStops(rawStops) {
  const src = Array.isArray(rawStops) && rawStops.length >= 2 ? rawStops : DEFAULT_ADGS_STOPS;
  return src
    .map((s, idx) => ({
      offset: clamp(Number.isFinite(Number(s?.offset)) ? Number(s.offset) : idx / Math.max(1, src.length - 1), 0, 1),
      color: normalizeHexColor(s?.color, DEFAULT_ADGS_STOPS[idx % DEFAULT_ADGS_STOPS.length].color),
      opacity: clamp(Number.isFinite(Number(s?.opacity)) ? Number(s.opacity) : 1, 0, 1),
    }))
    .sort((a, b) => a.offset - b.offset);
}

/**
 * Normalizes ADGS parameters stored on `obj.fill.adgs`.
 * Compact & JSON-serializable — never stores derived meshes.
 */
export function normalizeAdgsConfig(rawAdgs, fallbackStops = null) {
  const src = rawAdgs && typeof rawAdgs === 'object' ? rawAdgs : {};
  const num = (v, fb, lo, hi) => {
    const n = Number(v);
    return Number.isFinite(n) ? clamp(n, lo, hi) : fb;
  };
  const stops = normalizeAdgsStops(src.stops || fallbackStops);
  return {
    enabled: src.enabled !== false,
    baseMode: src.baseMode === 'radial' ? 'radial' : 'linear',
    angle: num(src.angle, DEFAULT_ADGS_PARAMS.angle, -180, 180),
    influence: num(src.influence, DEFAULT_ADGS_PARAMS.influence, 0.05, 1.0),
    elasticity: num(src.elasticity, DEFAULT_ADGS_PARAMS.elasticity, 0.0, 1.0),
    smoothness: num(src.smoothness, DEFAULT_ADGS_PARAMS.smoothness, 0.0, 1.0),
    stiffness: num(src.stiffness, DEFAULT_ADGS_PARAMS.stiffness, 0.0, 1.0),
    precision: num(src.precision, DEFAULT_ADGS_PARAMS.precision, 0.1, 1.0),
    propagation: num(src.propagation, DEFAULT_ADGS_PARAMS.propagation, 0.0, 1.5),
    tension: num(src.tension, DEFAULT_ADGS_PARAMS.tension, 0.0, 1.0),
    preserveColors: src.preserveColors !== false,
    locked: Boolean(src.locked),
    showMesh: Boolean(src.showMesh),
    blockAverage: Boolean(src.blockAverage),
    blockLiquidGlass: Boolean(src.blockLiquidGlass),
    blockGlassIntensity: num(src.blockGlassIntensity, DEFAULT_ADGS_PARAMS.blockGlassIntensity, 0.0, 1.0),
    blockGlassBevel: num(src.blockGlassBevel, DEFAULT_ADGS_PARAMS.blockGlassBevel, 0.05, 0.6),
    blockGlassSpecular: num(src.blockGlassSpecular, DEFAULT_ADGS_PARAMS.blockGlassSpecular, 0.0, 1.5),
    blockGlassRefraction: num(src.blockGlassRefraction, DEFAULT_ADGS_PARAMS.blockGlassRefraction, 0.0, 1.0),
    blockGlassLightAngle: num(src.blockGlassLightAngle, DEFAULT_ADGS_PARAMS.blockGlassLightAngle, -180, 180),
    exportResolution: ['1k', '2k', '4k', '8k'].includes(src.exportResolution) ? src.exportResolution : '4k',
    groupMode: src.groupMode === 'joint' ? 'joint' : 'individual',
    stops,
    refBBox: src.refBBox && Number.isFinite(src.refBBox.width) ? {
      minX: Number(src.refBBox.minX) || 0,
      minY: Number(src.refBBox.minY) || 0,
      width: Math.max(1, Number(src.refBBox.width) || 1),
      height: Math.max(1, Number(src.refBBox.height) || 1),
    } : null,
    refAnchors: src.refAnchors && typeof src.refAnchors === 'object' ? src.refAnchors : null,
    refVersion: Number.isFinite(Number(src.refVersion)) ? Number(src.refVersion) : 1,
  };
}

/**
 * Prepares pre-converted OKLab gradient stops for fast inner-loop sampling.
 */
export function prepareOklabStops(stops) {
  const norm = normalizeAdgsStops(stops);
  return norm.map((s) => ({
    offset: s.offset,
    ...hexToOklab(s.color, s.opacity),
  }));
}

/**
 * Smooth perceptual OKLab + alpha interpolation along t in [0..1].
 */
export function sampleOklabStops(labStops, t, smoothness = 0.35) {
  if (!labStops || labStops.length === 0) {
    return { L: 0.5, a: 0, b: 0, alpha: 1 };
  }
  const tc = clamp(t, 0, 1);
  if (tc <= labStops[0].offset || labStops.length === 1) {
    return labStops[0];
  }
  const last = labStops[labStops.length - 1];
  if (tc >= last.offset) {
    return last;
  }
  for (let i = 0; i < labStops.length - 1; i++) {
    const s0 = labStops[i];
    const s1 = labStops[i + 1];
    if (tc >= s0.offset && tc <= s1.offset) {
      const span = Math.max(1e-6, s1.offset - s0.offset);
      let u = (tc - s0.offset) / span;
      if (smoothness > 0.01) {
        const smoothU = u * u * (3 - 2 * u);
        u = u + (smoothU - u) * clamp(smoothness, 0, 1);
      }
      return {
        L: s0.L + (s1.L - s0.L) * u,
        a: s0.a + (s1.a - s0.a) * u,
        b: s0.b + (s1.b - s0.b) * u,
        alpha: s0.alpha + (s1.alpha - s0.alpha) * u,
      };
    }
  }
  return last;
}

/**
 * Evaluates the base undeformed color field C0(X, Y) in local object reference coordinates.
 */
export function evaluateBaseColorField(refX, refY, refBBox, adgsCfg, preparedStops = null) {
  const labStops = preparedStops || prepareOklabStops(adgsCfg?.stops);
  const bx = refBBox?.minX ?? 0;
  const by = refBBox?.minY ?? 0;
  const bw = Math.max(1, refBBox?.width ?? 100);
  const bh = Math.max(1, refBBox?.height ?? 100);

  let t = 0.5;
  if (adgsCfg?.baseMode === 'radial') {
    const cx = bx + bw * 0.5;
    const cy = by + bh * 0.5;
    const rx = Math.max(1, bw * 0.5);
    const ry = Math.max(1, bh * 0.5);
    t = clamp(Math.hypot((refX - cx) / rx, (refY - cy) / ry), 0, 1);
  } else {
    const rad = ((Number(adgsCfg?.angle) || 0) * Math.PI) / 180;
    const dx = Math.cos(rad);
    const dy = Math.sin(rad);
    const u = (refX - (bx + bw * 0.5)) / bw;
    const v = (refY - (by + bh * 0.5)) / bh;
    const span = Math.abs(dx) + Math.abs(dy);
    const proj = (u * dx + v * dy) / Math.max(1e-5, span * 0.5);
    t = clamp(0.5 + proj * 0.5, 0, 1);
  }

  return sampleOklabStops(labStops, t, adgsCfg?.smoothness ?? 0.35);
}

/**
 * Computes RGBA [0..255] directly from an OKLab sample.
 */
export function oklabSampleToRgbaBytes(sample) {
  const rgb = oklabToRgb(sample.L, sample.a, sample.b);
  return {
    r: rgb.r,
    g: rgb.g,
    b: rgb.b,
    a: clamp(Math.round((sample.alpha ?? 1) * 255), 0, 255),
  };
}
