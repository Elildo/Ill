import { formatHex, hslToRgb, parseColorString, rgbToHsl } from './colorEngine.js';

export const COLOR_HARMONY_RULES = [
  { id: 'complementary', label: 'Complementar', offsets: [0, 180] },
  { id: 'analogous', label: 'Análoga', offsets: [-30, 0, 30] },
  { id: 'triadic', label: 'Tríade', offsets: [0, 120, 240] },
  { id: 'splitComplementary', label: 'Comp. Dividida', offsets: [0, 150, 210] },
  { id: 'tetradic', label: 'Tetrádica', offsets: [0, 90, 180, 270] },
  { id: 'monochromatic', label: 'Monocromática', offsets: null },
];

function wrapHue(h) {
  return ((Math.round(h) % 360) + 360) % 360;
}

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

export function relativeLuminance(rgb) {
  const toLinear = (c) => {
    const s = clamp(c, 0, 255) / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * toLinear(rgb.r) + 0.7152 * toLinear(rgb.g) + 0.0722 * toLinear(rgb.b);
}

export function computeContrastRatio(hexA, hexB) {
  const a = parseColorString(hexA);
  const b = parseColorString(hexB);
  if (!a || !b) return 1;
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  const hi = Math.max(la, lb);
  const lo = Math.min(la, lb);
  return Math.round(((hi + 0.05) / (lo + 0.05)) * 100) / 100;
}

/**
 * Generates a chromatic-wheel color harmony palette from a base color.
 * Returns `{ rule, baseHex, baseHsl, colors: [{ hex, h, s, l, role, angleDeg, contrastWhite, contrastBlack }] }`.
 */
export function generateColorHarmony(baseHex, ruleId = 'triadic') {
  const parsed = parseColorString(baseHex || '#7C6EF7') || { r: 124, g: 110, b: 247, a: 1 };
  const baseHsl = rgbToHsl(parsed.r, parsed.g, parsed.b);
  const normBaseHex = formatHex(parsed);
  const rule = COLOR_HARMONY_RULES.find((r) => r.id === ruleId) || COLOR_HARMONY_RULES[2];

  let entries = [];
  if (rule.id === 'monochromatic') {
    const lumSteps = [
      { dl: -30, ds: 8, role: 'Sombra' },
      { dl: -15, ds: 4, role: 'Escura' },
      { dl: 0, ds: 0, role: 'Base' },
      { dl: 16, ds: -6, role: 'Clara' },
      { dl: 30, ds: -14, role: 'Realce' },
    ];
    entries = lumSteps.map((st) => {
      const h = baseHsl.h;
      const s = clamp(baseHsl.s + st.ds, 4, 100);
      const l = clamp(baseHsl.l + st.dl, 8, 94);
      const rgb = hslToRgb(h, s, l);
      const hex = formatHex(rgb);
      return { hex, h, s, l, angleDeg: h, role: st.role };
    });
  } else {
    const offsets = rule.offsets || [0, 120, 240];
    entries = offsets.map((off, idx) => {
      const h = wrapHue(baseHsl.h + off);
      const s = clamp(baseHsl.s, 8, 100);
      const l = clamp(baseHsl.l, 10, 92);
      const rgb = hslToRgb(h, s, l);
      const hex = formatHex(rgb);
      const role = off === 0 ? 'Base' : `Harm. ${idx + 1}`;
      return { hex, h, s, l, angleDeg: h, role };
    });
  }

  return {
    rule: rule.id,
    ruleLabel: rule.label,
    baseHex: normBaseHex,
    baseHsl,
    colors: entries.map((e) => ({
      ...e,
      contrastWhite: computeContrastRatio(e.hex, '#FFFFFF'),
      contrastBlack: computeContrastRatio(e.hex, '#000000'),
    })),
  };
}

/**
 * Computes wheel dot coordinates (0..1 normalized inside radius) to overlay on chromaticWheel.js.
 */
export function computeHarmonyWheelPoints(harmony) {
  if (!harmony?.colors?.length) return [];
  return harmony.colors.map((c) => {
    const rad = (c.angleDeg * Math.PI) / 180;
    const dist = clamp(c.s / 100, 0.12, 0.96);
    return {
      hex: c.hex,
      role: c.role,
      nx: Math.cos(rad) * dist,
      ny: Math.sin(rad) * dist,
    };
  });
}
