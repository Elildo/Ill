import { anchorsToSvgPath, getResolvedSubpaths, pathObjectToSvgPath, shapeToAnchors } from './pathParser.js';
import { clamp } from './math.js';
import { formatHex, parseColorString } from '../color/colorEngine.js';

export const LIQUID_GLASS_SUPPORTED_KINDS = new Set(['shape', 'path', 'text', 'image', 'group']);

export const DEFAULT_LIQUID_GLASS_CONFIG = {
  enabled: false,
  presetId: 'crystal',
  blur: 16,
  refraction: 24,
  ior: 1.52,
  iorIncident: 1.0,
  snellThetaDeg: 44,
  snellMode: 'snell', // 'snell' | 'paraxial' | 'hyperbolic'
  snellGainScale: 1.0,
  cauchyB: 0.0, // 0 = driven by dispersion slider; > 0 adds physical B/lambda^2 dispersion
  fresnelPower: 5.0,
  tirStrength: 1.0,
  lightRefraction: 1.45,
  dispersion: 0.55,
  dispersionLines: 15, // 3..256 distinct refracted spectral color lines
  saturation: 1.68,
  brightness: 1.12,
  tintColor: '#FFFFFF',
  tintOpacity: 0.14,
  specularIntensity: 0.80,
  specularAngle: -42,
  innerGlow: 0.74,
  frostGrain: 0.03,
  pixelate: 0, // 0..64 world px backdrop mosaic block size (0 = off)
  pixelateOpacity: 1.0, // 0..1 blend strength of pixelated backdrop
  edgeThickness: 1.4,
  edgeRefraction: 1.45,
  edgeColor: '#FFFFFF',
  edgeOpacity: 0.58,
  shadowOpacity: 0.26,
  shadowBlur: 20,
  shadowOffsetY: 10,
  keepObjectFill: false,
  temperature: 20,
  heatZones: [],
  // Extended non-destructive optical geometry & lighting properties (never mutate vector vertices)
  thickness: 1.0, // optical thickness multiplier (0.1..4.0)
  bevel: 0.35, // optical bevel intensity (0..1)
  cornerRadius: 0, // optical curvature radius override (0..120)
  volume: 0.65, // apparent optical volume (0..2)
  convexity: 0.55, // convex lens profile (0..1)
  concavity: 0.0, // concave profile (0..1)
  asymmetry: 0.0, // directional meniscus asymmetry (-1..1)
  curvature: 0.60, // independent surface curvature (0..2)
  absorption: 0.08, // optical absorption (0..1)
  distortion: 0.35, // optical lens distortion (0..2.5)
  secondaryLightIntensity: 0.32, // secondary rim light intensity (0..1)
  secondaryLightAngle: 138, // secondary light direction (-180..180)
  fresnel: 0.62, // Fresnel edge reflection strength (0..2)
  innerShadowOpacity: 0.16, // inner ambient shadow (0..0.9)
  transparencyGradient: 0.42, // reflected-light transparency gradient (0..1)
  // Rainbow spectral refraction gamut (3..100 colors)
  rainbowEnabled: false,
  rainbowColorCount: 7,
  rainbowPreset: 'solar', // 'solar' | 'prism' | 'neon' | 'aurora' | 'pastel' | 'custom'
  rainbowPhase: 0, // 0..360 deg
  rainbowSaturation: 1.0, // 0..2.0
  rainbowSpread: 1.8, // 0.2..4.0 — width/amplitude of chromatic gradient across refraction & bevels
  rainbowCustomColors: ['#FF004C', '#FFD500', '#00E5FF'],
  // Shape-derived refraction / normal map controls
  refractionMapProfile: 'auto', // 'auto' | 'convex' | 'concave' | 'bevel' | 'pillow' | 'ripple' | 'flat'
  refractionMapRes: 64, // 48..160 px base SDF grid resolution
  refractionMapStrength: 1.0, // 0..2.5 deflection depth multiplier
};

export const REFRACTION_MAP_PROFILES = [
  { id: 'auto', label: 'Auto (Menisco)', shortLabel: 'Auto' },
  { id: 'convex', label: 'Convexa (Cúpula)', shortLabel: 'Convexa' },
  { id: 'concave', label: 'Côncava (Rebaixada)', shortLabel: 'Côncava' },
  { id: 'bevel', label: 'Bisel (Chanfro)', shortLabel: 'Bisel' },
  { id: 'pillow', label: 'Almofada (Suave)', shortLabel: 'Almofada' },
  { id: 'ripple', label: 'Ondulação (Líquida)', shortLabel: 'Ondulação' },
  { id: 'flat', label: 'Plana (Borda)', shortLabel: 'Plana' },
];

export const RAINBOW_MIN_COLORS = 3;
export const RAINBOW_MAX_COLORS = 100;
export const DISPERSION_MIN_LINES = 3;
export const DISPERSION_MAX_LINES = 256;

/**
 * Returns a crisp perceptual RGB color for a normalized spectral wavelength t in [0, 1]
 * spanning red (700 nm) -> orange -> yellow -> green -> cyan -> blue -> indigo -> violet (380 nm).
 */
export function samplePhysicalSpectralLineRgb(tInput = 0.5) {
  const t = clamp(Number(tInput) || 0, 0, 1);
  // Piecewise Gaussian-like spectral bands tuned for distinct visible refracted lines
  const r = clamp(Math.exp(-Math.pow((t - 0.10) / 0.16, 2)) + 0.62 * Math.exp(-Math.pow((t - 0.92) / 0.12, 2)) + 0.52 * Math.exp(-Math.pow((t - 0.28) / 0.13, 2)), 0, 1);
  const g = clamp(Math.exp(-Math.pow((t - 0.44) / 0.18, 2)) + 0.72 * Math.exp(-Math.pow((t - 0.28) / 0.13, 2)) + 0.48 * Math.exp(-Math.pow((t - 0.58) / 0.11, 2)), 0, 1);
  const b = clamp(Math.exp(-Math.pow((t - 0.74) / 0.17, 2)) + 0.85 * Math.exp(-Math.pow((t - 0.90) / 0.14, 2)) + 0.42 * Math.exp(-Math.pow((t - 0.58) / 0.11, 2)), 0, 1);
  return { r, g, b };
}

export const RAINBOW_SPECTRUM_PRESETS = [
  { id: 'solar', label: 'Solar', colors: ['#FF0033', '#FF7A00', '#FFE600', '#00E676', '#00E5FF', '#2979FF', '#9D00FF', '#FF00A8'] },
  { id: 'prism', label: 'Prisma', colors: ['#22D3EE', '#38BDF8', '#6366F1', '#A855F7', '#EC4899', '#F43F5E', '#FBBF24'] },
  { id: 'neon', label: 'Neon', colors: ['#FF00E5', '#8A2BE2', '#0066FF', '#00FFE0', '#7BFF00', '#FFF200'] },
  { id: 'aurora', label: 'Aurora', colors: ['#10B981', '#14B8A6', '#06B6D4', '#3B82F6', '#8B5CF6', '#EC4899'] },
  { id: 'pastel', label: 'Pastel', colors: ['#FF99C8', '#FCF6BD', '#D0F4DE', '#A9DEF9', '#E4C1F9'] },
  { id: 'custom', label: 'Custom', colors: ['#FF004C', '#FFD500', '#00E5FF'] },
];

export const GLASS_MIN_TEMP_C = 0;
export const GLASS_MAX_TEMP_C = 3000;

export const SNELL_MODES = [
  { id: 'snell', label: 'Snell-Descartes (Exata)', formula: 'n₁·sin(θ₁) = n₂·sin(θ₂)' },
  { id: 'paraxial', label: 'Paraxial (Linear)', formula: 'θ₂ = θ₁·(n₁/n₂)' },
  { id: 'hyperbolic', label: 'Hiperbólica (Estilizada)', formula: 'k·tan(θ₁ − θ₂)·(1 + 0.35·Δn)' },
];

export const INCIDENT_MEDIUM_PRESETS = [
  { id: 'air', label: 'Ar', value: 1.0 },
  { id: 'water', label: 'Água', value: 1.33 },
  { id: 'oil', label: 'Óleo', value: 1.47 },
  { id: 'glass', label: 'Vidro', value: 1.52 },
];

export const GLASS_THERMAL_PRESETS = [
  { id: 'ambient', label: 'Ambiente', shortLabel: '20°C', tempC: 20, swatch: '#94A3B8' },
  { id: 'anneal', label: 'Recozer', shortLabel: '620°C', tempC: 620, swatch: '#B91C1C' },
  { id: 'soften', label: 'Amolecer', shortLabel: '950°C', tempC: 950, swatch: '#EA580C' },
  { id: 'molten', label: 'Fundido', shortLabel: '1450°C', tempC: 1450, swatch: '#F59E0B' },
  { id: 'whiteHot', label: 'Incandescente', shortLabel: '2200°C', tempC: 2200, swatch: '#FEF08A' },
  { id: 'plasma', label: 'Plasma', shortLabel: '3000°C', tempC: 3000, swatch: '#E0F2FE' },
];

const BLACKBODY_STOPS_C = [
  { t: 0, core: '#94A3B8', mid: '#64748B', outer: '#334155', aura: '#475569' },
  { t: 480, core: '#7F1D1D', mid: '#581212', outer: '#3B0A0A', aura: '#7F1D1D' },
  { t: 620, core: '#DC2626', mid: '#991B1B', outer: '#450A0A', aura: '#B91C1C' },
  { t: 920, core: '#FB923C', mid: '#EA580C', outer: '#9A3412', aura: '#EA580C' },
  { t: 1350, core: '#FDE047', mid: '#F59E0B', outer: '#C2410C', aura: '#F97316' },
  { t: 1850, core: '#FEF9C3', mid: '#FACC15', outer: '#EA580C', aura: '#FBBF24' },
  { t: 2450, core: '#FFFFFF', mid: '#FEF3C7', outer: '#F59E0B', aura: '#FDE68A' },
  { t: 3000, core: '#F0F9FF', mid: '#BAE6FD', outer: '#FDE68A', aura: '#7DD3FC' },
];

function lerpColorHex(hexA, hexB, t) {
  const a = parseColorString(hexA) || { r: 255, g: 255, b: 255 };
  const b = parseColorString(hexB) || { r: 255, g: 255, b: 255 };
  const k = clamp(t, 0, 1);
  return formatHex(
    {
      r: Math.round(a.r + (b.r - a.r) * k),
      g: Math.round(a.g + (b.g - a.g) * k),
      b: Math.round(a.b + (b.b - a.b) * k),
      a: 255,
    },
    { includeHash: true }
  );
}

/**
 * Solves glass thermodynamic, blackbody radiation, viscosity/melt softening,
 * thermo-optic refractive index drift, and convective heat-haze state for 0..3000 °C.
 */
export function computeGlassThermalState(tempInput = 20) {
  const tempC = clamp(Number.isFinite(Number(tempInput)) ? Number(tempInput) : 20, GLASS_MIN_TEMP_C, GLASS_MAX_TEMP_C);
  const kelvin = tempC + 273.15;

  let lo = BLACKBODY_STOPS_C[0];
  let hi = BLACKBODY_STOPS_C[BLACKBODY_STOPS_C.length - 1];
  for (let i = 0; i < BLACKBODY_STOPS_C.length - 1; i++) {
    if (tempC >= BLACKBODY_STOPS_C[i].t && tempC <= BLACKBODY_STOPS_C[i + 1].t) {
      lo = BLACKBODY_STOPS_C[i];
      hi = BLACKBODY_STOPS_C[i + 1];
      break;
    }
  }
  const span = Math.max(1, hi.t - lo.t);
  const frac = clamp((tempC - lo.t) / span, 0, 1);
  const coreHex = lerpColorHex(lo.core, hi.core, frac);
  const midHex = lerpColorHex(lo.mid, hi.mid, frac);
  const outerHex = lerpColorHex(lo.outer, hi.outer, frac);
  const auraHex = lerpColorHex(lo.aura, hi.aura, frac);

  // Draper point (~525 °C) marks visible thermal blackbody incandescence in glass
  const draperNorm = clamp((tempC - 500) / 2500, 0, 1);
  const glowIntensity = tempC <= 500 ? 0 : clamp(Math.pow(draperNorm, 0.72), 0, 1);

  // Viscosity drop / meniscus softening spans 450 °C -> 1850 °C
  const meltFactor = tempC <= 450 ? 0 : clamp((tempC - 450) / 1400, 0, 1);
  // Convective heat shimmer grows cleanly from 320 °C -> 3000 °C
  const heatShimmer = tempC <= 320 ? 0 : clamp(Math.pow((tempC - 320) / 2680, 0.85), 0, 1);
  // Glass dn/dT shifts optical index subtly (+ up to ~0.12 at molten plasma)
  const thermoOpticDeltaN = Number(clamp((tempC - 20) * 0.000042, -0.002, 0.13).toFixed(4));

  let phaseId = 'solid';
  let phaseLabel = 'Sólido';
  let badgeColor = '#94A3B8';
  if (tempC >= 2300) {
    phaseId = 'plasma';
    phaseLabel = 'Plasma Vítreo';
    badgeColor = '#BAE6FD';
  } else if (tempC >= 1500) {
    phaseId = 'incandescent';
    phaseLabel = 'Branco Incandescente';
    badgeColor = '#FEF08A';
  } else if (tempC >= 850) {
    phaseId = 'molten';
    phaseLabel = 'Vidro Fundido';
    badgeColor = '#FB923C';
  } else if (tempC >= 450) {
    phaseId = 'softening';
    phaseLabel = 'Amolecimento';
    badgeColor = '#EF4444';
  } else if (tempC >= 150) {
    phaseId = 'warm';
    phaseLabel = 'Aquecido';
    badgeColor = '#F59E0B';
  }

  return {
    tempC,
    kelvin: Number(kelvin.toFixed(2)),
    phaseId,
    phaseLabel,
    badgeColor,
    coreHex,
    midHex,
    outerHex,
    auraHex,
    glowIntensity,
    meltFactor,
    heatShimmer,
    thermoOpticDeltaN,
    convectionScale: Number((heatShimmer * 14).toFixed(2)),
    auraOpacity: Number(clamp(glowIntensity * 0.72, 0, 0.72).toFixed(3)),
    auraBlur: Number(clamp(10 + glowIntensity * 28, 8, 38).toFixed(1)),
  };
}

export const LIQUID_GLASS_PRESETS = [
  {
    id: 'crystal',
    name: 'Liquid Cristal',
    shortName: 'Cristal',
    swatch: 'linear-gradient(135deg, rgba(255,255,255,0.88), rgba(186,230,253,0.45) 55%, rgba(255,255,255,0.65))',
    config: {
      enabled: true,
      presetId: 'crystal',
      blur: 16,
      refraction: 24,
      ior: 1.52,
      lightRefraction: 1.45,
      dispersion: 0.52,
      saturation: 1.72,
      brightness: 1.12,
      tintColor: '#FFFFFF',
      tintOpacity: 0.12,
      specularIntensity: 0.82,
      specularAngle: -42,
      innerGlow: 0.78,
      frostGrain: 0.02,
      edgeThickness: 1.4,
      edgeRefraction: 1.45,
      edgeColor: '#FFFFFF',
      edgeOpacity: 0.60,
      shadowOpacity: 0.26,
      shadowBlur: 22,
      shadowOffsetY: 10,
      keepObjectFill: false,
    },
  },
  {
    id: 'frosted',
    name: 'Vidro Fosco',
    shortName: 'Fosco',
    swatch: 'linear-gradient(135deg, rgba(248,250,252,0.92), rgba(203,213,225,0.68))',
    config: {
      enabled: true,
      presetId: 'frosted',
      blur: 24,
      refraction: 16,
      ior: 1.48,
      lightRefraction: 1.10,
      dispersion: 0.28,
      saturation: 1.45,
      brightness: 1.12,
      tintColor: '#F8FAFC',
      tintOpacity: 0.26,
      specularIntensity: 0.52,
      specularAngle: -35,
      innerGlow: 0.58,
      frostGrain: 0.18,
      edgeThickness: 1.3,
      edgeRefraction: 1.20,
      edgeColor: '#FFFFFF',
      edgeOpacity: 0.50,
      shadowOpacity: 0.22,
      shadowBlur: 18,
      shadowOffsetY: 8,
      keepObjectFill: false,
    },
  },
  {
    id: 'obsidian',
    name: 'Obsidian Escuro',
    shortName: 'Obsidian',
    swatch: 'linear-gradient(135deg, rgba(30,41,59,0.92), rgba(15,23,42,0.85) 60%, rgba(148,163,184,0.38))',
    config: {
      enabled: true,
      presetId: 'obsidian',
      blur: 18,
      refraction: 22,
      ior: 1.58,
      lightRefraction: 1.30,
      dispersion: 0.48,
      saturation: 1.62,
      brightness: 0.88,
      tintColor: '#0B1020',
      tintOpacity: 0.44,
      specularIntensity: 0.72,
      specularAngle: -45,
      innerGlow: 0.62,
      frostGrain: 0.04,
      edgeThickness: 1.3,
      edgeRefraction: 1.40,
      edgeColor: '#E2E8F0',
      edgeOpacity: 0.38,
      shadowOpacity: 0.40,
      shadowBlur: 24,
      shadowOffsetY: 12,
      keepObjectFill: false,
    },
  },
  {
    id: 'prism',
    name: 'Prisma Cromático',
    shortName: 'Prisma',
    swatch: 'linear-gradient(135deg, rgba(56,189,248,0.68), rgba(244,114,182,0.52) 50%, rgba(255,255,255,0.78))',
    config: {
      enabled: true,
      presetId: 'prism',
      blur: 12,
      refraction: 46,
      ior: 1.82,
      lightRefraction: 1.85,
      dispersion: 1.95,
      saturation: 2.10,
      brightness: 1.16,
      tintColor: '#E0F2FE',
      tintOpacity: 0.11,
      specularIntensity: 0.94,
      specularAngle: -50,
      innerGlow: 0.92,
      frostGrain: 0.02,
      edgeThickness: 1.7,
      edgeRefraction: 2.60,
      edgeColor: '#FFFFFF',
      edgeOpacity: 0.74,
      shadowOpacity: 0.28,
      shadowBlur: 24,
      shadowOffsetY: 10,
      keepObjectFill: false,
    },
  },
  {
    id: 'polar',
    name: 'Gelo Polar',
    shortName: 'Gelo',
    swatch: 'linear-gradient(135deg, rgba(186,230,253,0.85), rgba(56,189,248,0.45))',
    config: {
      enabled: true,
      presetId: 'polar',
      blur: 20,
      refraction: 24,
      ior: 1.33,
      lightRefraction: 1.42,
      dispersion: 0.65,
      saturation: 1.60,
      brightness: 1.12,
      tintColor: '#E0F2FE',
      tintOpacity: 0.16,
      specularIntensity: 0.82,
      specularAngle: -40,
      innerGlow: 0.78,
      frostGrain: 0.03,
      edgeThickness: 1.4,
      edgeRefraction: 1.45,
      edgeColor: '#FFFFFF',
      edgeOpacity: 0.62,
      shadowOpacity: 0.25,
      shadowBlur: 20,
      shadowOffsetY: 9,
      keepObjectFill: false,
    },
  },

  {
    id: 'amber',
    name: 'Âmbar Dourado',
    shortName: 'Âmbar',
    swatch: 'linear-gradient(135deg, rgba(253,230,138,0.85), rgba(245,158,11,0.48))',
    config: {
      enabled: true,
      presetId: 'amber',
      blur: 15,
      refraction: 18,
      ior: 1.54,
      lightRefraction: 0.95,
      dispersion: 0.45,
      saturation: 1.64,
      brightness: 1.09,
      tintColor: '#F59E0B',
      tintOpacity: 0.18,
      specularIntensity: 0.78,
      specularAngle: -38,
      innerGlow: 0.68,
      frostGrain: 0.05,
      edgeThickness: 1.4,
      edgeRefraction: 1.35,
      edgeColor: '#FDE68A',
      edgeOpacity: 0.54,
      shadowOpacity: 0.28,
      shadowBlur: 20,
      shadowOffsetY: 10,
      keepObjectFill: false,
    },
  },
  {
    id: 'transparent',
    name: 'Vidro Transparente',
    shortName: 'Transp.',
    swatch: 'linear-gradient(135deg, rgba(255,255,255,0.62), rgba(226,232,240,0.18) 55%, rgba(255,255,255,0.44))',
    config: {
      enabled: true,
      presetId: 'transparent',
      blur: 4,
      refraction: 14,
      ior: 1.50,
      lightRefraction: 1.25,
      dispersion: 0.18,
      saturation: 1.15,
      brightness: 1.05,
      tintColor: '#FFFFFF',
      tintOpacity: 0.05,
      specularIntensity: 0.66,
      specularAngle: -38,
      innerGlow: 0.42,
      frostGrain: 0,
      edgeThickness: 1.0,
      edgeRefraction: 1.15,
      edgeColor: '#FFFFFF',
      edgeOpacity: 0.48,
      shadowOpacity: 0.18,
      shadowBlur: 14,
      shadowOffsetY: 6,
      keepObjectFill: false,
      absorption: 0.02,
      distortion: 0.18,
      fresnel: 0.55,
    },
  },
  {
    id: 'lens',
    name: 'Lente Óptica',
    shortName: 'Lente',
    swatch: 'radial-gradient(circle at 35% 30%, rgba(255,255,255,0.92), rgba(147,197,253,0.42) 60%, rgba(30,64,175,0.34))',
    config: {
      enabled: true,
      presetId: 'lens',
      blur: 2,
      refraction: 42,
      ior: 1.72,
      lightRefraction: 2.1,
      dispersion: 0.72,
      saturation: 1.4,
      brightness: 1.12,
      tintColor: '#EFF6FF',
      tintOpacity: 0.08,
      specularIntensity: 0.94,
      specularAngle: -45,
      innerGlow: 0.85,
      frostGrain: 0,
      edgeThickness: 2.2,
      edgeRefraction: 2.45,
      edgeColor: '#FFFFFF',
      edgeOpacity: 0.78,
      shadowOpacity: 0.30,
      shadowBlur: 24,
      shadowOffsetY: 12,
      keepObjectFill: false,
      thickness: 2.2,
      bevel: 0.72,
      volume: 1.35,
      convexity: 0.92,
      curvature: 1.45,
      distortion: 1.25,
      fresnel: 1.15,
    },
  },
  {
    id: 'liquidDrop',
    name: 'Gota Líquida',
    shortName: 'Gota',
    swatch: 'radial-gradient(circle at 32% 28%, rgba(255,255,255,0.95), rgba(56,189,248,0.46) 58%, rgba(14,116,144,0.38))',
    config: {
      enabled: true,
      presetId: 'liquidDrop',
      blur: 1,
      refraction: 38,
      ior: 1.33,
      lightRefraction: 1.95,
      dispersion: 0.64,
      saturation: 1.55,
      brightness: 1.16,
      tintColor: '#E0F2FE',
      tintOpacity: 0.10,
      specularIntensity: 0.98,
      specularAngle: -48,
      innerGlow: 0.92,
      frostGrain: 0,
      edgeThickness: 1.8,
      edgeRefraction: 2.2,
      edgeColor: '#FFFFFF',
      edgeOpacity: 0.74,
      shadowOpacity: 0.34,
      shadowBlur: 18,
      shadowOffsetY: 10,
      keepObjectFill: false,
      volume: 1.5,
      convexity: 0.96,
      curvature: 1.6,
      distortion: 1.1,
      fresnel: 1.05,
      transparencyGradient: 0.68,
    },
  },
  {
    id: 'bubble',
    name: 'Bolha Transparente',
    shortName: 'Bolha',
    swatch: 'radial-gradient(circle at 30% 25%, rgba(255,255,255,0.9), rgba(244,114,182,0.28) 45%, rgba(56,189,248,0.34) 75%, rgba(167,139,250,0.44))',
    config: {
      enabled: true,
      presetId: 'bubble',
      blur: 0,
      refraction: 18,
      ior: 1.12,
      lightRefraction: 1.3,
      dispersion: 1.85,
      saturation: 1.85,
      brightness: 1.18,
      tintColor: '#FFFFFF',
      tintOpacity: 0.04,
      specularIntensity: 1.0,
      specularAngle: -40,
      innerGlow: 0.64,
      frostGrain: 0,
      edgeThickness: 1.6,
      edgeRefraction: 1.8,
      edgeColor: '#E0F2FE',
      edgeOpacity: 0.82,
      shadowOpacity: 0.12,
      shadowBlur: 12,
      shadowOffsetY: 6,
      keepObjectFill: false,
      thickness: 0.25,
      volume: 1.2,
      convexity: 1.0,
      fresnel: 1.65,
      transparencyGradient: 0.85,
    },
  },
  {
    id: 'tinted',
    name: 'Vidro Colorido',
    shortName: 'Colorido',
    swatch: 'linear-gradient(135deg, rgba(135,82,252,0.78), rgba(199,252,82,0.42))',
    config: {
      enabled: true,
      presetId: 'tinted',
      blur: 14,
      refraction: 24,
      ior: 1.54,
      lightRefraction: 1.48,
      dispersion: 0.44,
      saturation: 1.9,
      brightness: 1.08,
      tintColor: '#8752FC',
      tintOpacity: 0.28,
      specularIntensity: 0.82,
      specularAngle: -42,
      innerGlow: 0.72,
      frostGrain: 0.02,
      edgeThickness: 1.5,
      edgeRefraction: 1.5,
      edgeColor: '#E9D5FF',
      edgeOpacity: 0.64,
      shadowOpacity: 0.28,
      shadowBlur: 22,
      shadowOffsetY: 10,
      keepObjectFill: false,
      absorption: 0.38,
    },
  },
  {
    id: 'thick',
    name: 'Vidro Espesso',
    shortName: 'Espesso',
    swatch: 'linear-gradient(135deg, rgba(203,213,225,0.78), rgba(71,85,105,0.68) 60%, rgba(148,163,184,0.82))',
    config: {
      enabled: true,
      presetId: 'thick',
      blur: 22,
      refraction: 34,
      ior: 1.66,
      lightRefraction: 1.75,
      dispersion: 0.82,
      saturation: 1.35,
      brightness: 1.04,
      tintColor: '#CBD5E1',
      tintOpacity: 0.20,
      specularIntensity: 0.78,
      specularAngle: -44,
      innerGlow: 0.62,
      frostGrain: 0.06,
      edgeThickness: 3.4,
      edgeRefraction: 2.1,
      edgeColor: '#F1F5F9',
      edgeOpacity: 0.76,
      shadowOpacity: 0.38,
      shadowBlur: 28,
      shadowOffsetY: 14,
      keepObjectFill: false,
      thickness: 3.2,
      bevel: 0.86,
      volume: 1.65,
      absorption: 0.28,
      innerShadowOpacity: 0.34,
    },
  },
];

const CUSTOM_LG_PRESETS_KEY = 'illustra_custom_liquid_glass_presets_v1';

export function loadCustomLiquidGlassPresets() {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(CUSTOM_LG_PRESETS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((p) => p && typeof p.id === 'string' && typeof p.name === 'string' && p.config)
      : [];
  } catch {
    return [];
  }
}

const MAX_CUSTOM_LG_PRESETS = 200;

function writeCustomLiquidGlassPresets(list) {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(CUSTOM_LG_PRESETS_KEY, JSON.stringify(list));
    }
  } catch {
    // Ignore storage errors
  }
}

export function saveCustomLiquidGlassPreset(name, config) {
  const cleanName = String(name || '').trim();
  if (!cleanName) return null;
  const current = loadCustomLiquidGlassPresets();
  const id = `custom_${Date.now().toString(36)}`;
  const entry = {
    id,
    name: cleanName,
    shortName: cleanName.slice(0, 12),
    swatch: `linear-gradient(135deg, ${config?.tintColor || '#8752FC'}, rgba(255,255,255,0.65))`,
    config: normalizeLiquidGlassConfig({ ...(config || {}), enabled: true, presetId: id }),
  };
  const next = [...current.slice(-(MAX_CUSTOM_LG_PRESETS - 1)), entry];
  writeCustomLiquidGlassPresets(next);
  return entry;
}

export function deleteCustomLiquidGlassPreset(id) {
  const next = loadCustomLiquidGlassPresets().filter((p) => p.id !== id);
  writeCustomLiquidGlassPresets(next);
  return next;
}

export const LIQUID_GLASS_PRESETS_EXPORT_FORMAT = 'illustra-liquid-glass-presets';

function cloneExactPresetConfig(rawCfg, presetId) {
  const normalized = normalizeLiquidGlassConfig({ ...(rawCfg || {}), enabled: true, presetId });
  return {
    ...normalized,
    heatZones: Array.isArray(normalized.heatZones) ? normalized.heatZones.map((z) => ({ ...z })) : [],
    rainbowCustomColors: Array.isArray(normalized.rainbowCustomColors) ? [...normalized.rainbowCustomColors] : ['#FF004C', '#FFD500', '#00E5FF'],
  };
}

function buildPresetExportEntry({ id, name, shortName, swatch, config }) {
  const cleanName = String(name || 'Preset Liquid Glass').trim() || 'Preset Liquid Glass';
  const entryId = typeof id === 'string' && id.startsWith('custom_')
    ? id
    : `custom_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const fullConfig = cloneExactPresetConfig(config, entryId);
  return {
    id: entryId,
    name: cleanName,
    shortName: String(shortName || cleanName).trim().slice(0, 12) || cleanName.slice(0, 12),
    swatch: typeof swatch === 'string' && swatch.trim()
      ? swatch.trim()
      : `linear-gradient(135deg, ${fullConfig.tintColor || '#8752FC'}, rgba(255,255,255,0.65))`,
    config: fullConfig,
  };
}

export function exportLiquidGlassConfigPreset(name, config, meta = {}) {
  const entry = buildPresetExportEntry({
    id: meta.id || (typeof config?.presetId === 'string' && config.presetId.startsWith('custom_') ? config.presetId : null),
    name,
    shortName: meta.shortName,
    swatch: meta.swatch,
    config,
  });
  return {
    format: LIQUID_GLASS_PRESETS_EXPORT_FORMAT,
    version: 2,
    exportedAt: new Date().toISOString(),
    parameterCount: Object.keys(entry.config).length,
    presets: [entry],
  };
}

export function exportLiquidGlassConfigPresetJson(name, config, meta = {}) {
  return JSON.stringify(exportLiquidGlassConfigPreset(name, config, meta), null, 2);
}

export function exportCustomLiquidGlassPresets(presetIds = null) {
  const all = loadCustomLiquidGlassPresets();
  const filterSet = Array.isArray(presetIds) && presetIds.length > 0 ? new Set(presetIds) : null;
  const selected = filterSet ? all.filter((p) => filterSet.has(p.id)) : all;
  const entries = selected.map((p) => buildPresetExportEntry({
    id: p.id,
    name: p.name,
    shortName: p.shortName,
    swatch: p.swatch,
    config: p.config,
  }));
  return {
    format: LIQUID_GLASS_PRESETS_EXPORT_FORMAT,
    version: 2,
    exportedAt: new Date().toISOString(),
    parameterCount: Object.keys(DEFAULT_LIQUID_GLASS_CONFIG).length,
    presets: entries,
  };
}

export function exportCustomLiquidGlassPresetsJson(presetIds = null) {
  return JSON.stringify(exportCustomLiquidGlassPresets(presetIds), null, 2);
}

function isLikelyRawLiquidGlassConfig(obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return false;
  const knownKeys = ['ior', 'blur', 'refraction', 'dispersion', 'dispersionLines', 'pixelate', 'pixelateOpacity', 'tintColor', 'specularIntensity', 'thickness', 'snellMode', 'rainbowEnabled', 'refractionMapProfile'];
  return knownKeys.some((k) => k in obj);
}

export function importCustomLiquidGlassPresets(rawInput, { mode = 'merge' } = {}) {
  let parsed;
  try {
    parsed = typeof rawInput === 'string' ? JSON.parse(rawInput) : rawInput;
  } catch {
    return { ok: false, importedCount: 0, updatedCount: 0, skippedCount: 0, presets: loadCustomLiquidGlassPresets(), importedPresets: [], error: 'Arquivo JSON inválido.' };
  }

  let candidateList = null;
  if (Array.isArray(parsed)) {
    candidateList = parsed;
  } else if (parsed && typeof parsed === 'object') {
    if (Array.isArray(parsed.presets)) {
      candidateList = parsed.presets;
    } else if (parsed.preset && typeof parsed.preset === 'object') {
      candidateList = [parsed.preset];
    } else if (parsed.config && typeof parsed.config === 'object') {
      candidateList = [parsed];
    } else if (isLikelyRawLiquidGlassConfig(parsed)) {
      candidateList = [{ name: parsed.name || 'Preset Importado', config: parsed }];
    }
  }

  if (!candidateList) {
    return {
      ok: false,
      importedCount: 0,
      updatedCount: 0,
      skippedCount: 0,
      presets: loadCustomLiquidGlassPresets(),
      importedPresets: [],
      error: 'Formato não reconhecido. Selecione um arquivo JSON de presets Liquid Glass.',
    };
  }

  const baseList = mode === 'replace' ? [] : loadCustomLiquidGlassPresets().slice();
  const existingIndexById = new Map(baseList.map((p, idx) => [p.id, idx]));
  let importedCount = 0;
  let updatedCount = 0;
  let skippedCount = 0;
  const importedPresets = [];
  const stamp = Date.now().toString(36);

  candidateList.forEach((raw, idx) => {
    if (!raw || typeof raw !== 'object') {
      skippedCount++;
      return;
    }
    const rawCfg = raw.config && typeof raw.config === 'object' ? raw.config : (isLikelyRawLiquidGlassConfig(raw) ? raw : null);
    if (!rawCfg) {
      skippedCount++;
      return;
    }
    const cleanName = String(raw.name || raw.shortName || `Preset Importado ${idx + 1}`).trim().slice(0, 64);
    if (!cleanName) {
      skippedCount++;
      return;
    }
    const rawId = typeof raw.id === 'string' && raw.id.startsWith('custom_') ? raw.id : null;
    const existingIdx = rawId && existingIndexById.has(rawId) ? existingIndexById.get(rawId) : -1;
    const id = rawId || `custom_${stamp}_${idx}_${Math.random().toString(36).slice(2, 6)}`;
    const normalizedCfg = cloneExactPresetConfig(rawCfg, id);
    const entry = {
      id,
      name: cleanName,
      shortName: String(raw.shortName || cleanName).trim().slice(0, 12) || cleanName.slice(0, 12),
      swatch: typeof raw.swatch === 'string' && raw.swatch.trim()
        ? raw.swatch.trim()
        : `linear-gradient(135deg, ${normalizedCfg.tintColor || '#8752FC'}, rgba(255,255,255,0.65))`,
      config: normalizedCfg,
    };

    if (existingIdx >= 0) {
      baseList[existingIdx] = entry;
      updatedCount++;
    } else {
      existingIndexById.set(id, baseList.length);
      baseList.push(entry);
      importedCount++;
    }
    importedPresets.push(entry);
  });

  if (importedCount === 0 && updatedCount === 0) {
    return {
      ok: false,
      importedCount: 0,
      updatedCount: 0,
      skippedCount,
      presets: loadCustomLiquidGlassPresets(),
      importedPresets: [],
      error: 'Nenhum preset válido encontrado no arquivo.',
    };
  }

  const finalList = baseList.slice(-MAX_CUSTOM_LG_PRESETS);
  writeCustomLiquidGlassPresets(finalList);
  return {
    ok: true,
    importedCount,
    updatedCount,
    skippedCount,
    presets: finalList,
    importedPresets,
  };
}

export function canObjectUseLiquidGlass(obj) {
  return Boolean(obj && LIQUID_GLASS_SUPPORTED_KINDS.has(obj.kind));
}

export function hasActiveLiquidGlass(obj) {
  return Boolean(obj && canObjectUseLiquidGlass(obj) && obj.liquidGlass?.enabled);
}

export function normalizeLiquidGlassConfig(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const preset = LIQUID_GLASS_PRESETS.find((p) => p.id === src.presetId);
  const base = preset ? { ...DEFAULT_LIQUID_GLASS_CONFIG, ...preset.config } : { ...DEFAULT_LIQUID_GLASS_CONFIG };
  const num = (v, fb, lo, hi) => {
    const n = Number(v);
    return Number.isFinite(n) ? clamp(n, lo, hi) : fb;
  };
  return {
    enabled: Boolean(src.enabled),
    presetId: typeof src.presetId === 'string' && src.presetId ? src.presetId : base.presetId,
    blur: num(src.blur, base.blur, 0, 60),
    refraction: num(src.refraction, base.refraction, 0, 200),
    ior: num(src.ior, base.ior, 0.0, 8.0),
    iorIncident: num(src.iorIncident, base.iorIncident ?? 1.0, 0.0, 8.0),
    snellThetaDeg: num(src.snellThetaDeg, base.snellThetaDeg ?? 44, 0, 89),
    snellMode: SNELL_MODES.some((m) => m.id === src.snellMode) ? src.snellMode : (base.snellMode || 'snell'),
    snellGainScale: num(src.snellGainScale, base.snellGainScale ?? 1.0, 0.0, 4.0),
    cauchyB: num(src.cauchyB, base.cauchyB ?? 0.0, 0.0, 0.25),
    fresnelPower: num(src.fresnelPower, base.fresnelPower ?? 5.0, 0.5, 12.0),
    tirStrength: num(src.tirStrength, base.tirStrength ?? 1.0, 0.0, 1.0),
    lightRefraction: num(src.lightRefraction, base.lightRefraction, 0, 2.5),
    dispersion: num(src.dispersion, base.dispersion, 0, 2.5),
    dispersionLines: Math.round(num(src.dispersionLines, base.dispersionLines ?? 15, DISPERSION_MIN_LINES, DISPERSION_MAX_LINES)),
    saturation: num(src.saturation, base.saturation, 0.4, 3),
    brightness: num(src.brightness, base.brightness, 0.5, 1.8),
    tintColor: typeof src.tintColor === 'string' && src.tintColor.trim() ? src.tintColor.trim() : base.tintColor,
    tintOpacity: num(src.tintOpacity, base.tintOpacity, 0, 0.9),
    specularIntensity: num(src.specularIntensity, base.specularIntensity, 0, 1),
    specularAngle: num(src.specularAngle, base.specularAngle, -180, 180),
    innerGlow: num(src.innerGlow, base.innerGlow, 0, 1),
    frostGrain: num(src.frostGrain, base.frostGrain, 0, 0.5),
    pixelate: Math.round(num(src.pixelate, base.pixelate ?? 0, 0, 64)),
    pixelateOpacity: num(src.pixelateOpacity, base.pixelateOpacity ?? 1.0, 0, 1),
    edgeThickness: num(src.edgeThickness, base.edgeThickness, 0, 12),
    edgeRefraction: num(src.edgeRefraction, base.edgeRefraction, 0.2, 4.0),
    edgeColor: typeof src.edgeColor === 'string' && src.edgeColor.trim() ? src.edgeColor.trim() : base.edgeColor,
    edgeOpacity: num(src.edgeOpacity, base.edgeOpacity, 0, 1),
    shadowOpacity: num(src.shadowOpacity, base.shadowOpacity, 0, 0.9),
    shadowBlur: num(src.shadowBlur, base.shadowBlur, 0, 60),
    shadowOffsetY: num(src.shadowOffsetY, base.shadowOffsetY, -40, 50),
    keepObjectFill: Boolean(src.keepObjectFill),
    temperature: num(src.temperature, base.temperature, GLASS_MIN_TEMP_C, GLASS_MAX_TEMP_C),
    heatZones: Array.isArray(src.heatZones)
      ? src.heatZones
          .filter((z) => z && Number.isFinite(Number(z.nx)) && Number.isFinite(Number(z.ny)))
          .slice(-24)
          .map((z) => ({
            nx: clamp(Number(z.nx), -0.1, 1.1),
            ny: clamp(Number(z.ny), -0.1, 1.1),
            radiusNorm: clamp(Number.isFinite(Number(z.radiusNorm)) ? Number(z.radiusNorm) : 0.25, 0.05, 1.25),
            temp: clamp(Number.isFinite(Number(z.temp)) ? Number(z.temp) : 20, GLASS_MIN_TEMP_C, GLASS_MAX_TEMP_C),
          }))
      : [],
    thickness: num(src.thickness, base.thickness, 0.1, 4.0),
    bevel: num(src.bevel, base.bevel, 0, 1),
    cornerRadius: num(src.cornerRadius, base.cornerRadius, 0, 120),
    volume: num(src.volume, base.volume, 0, 2),
    convexity: num(src.convexity, base.convexity, 0, 1),
    concavity: num(src.concavity, base.concavity, 0, 1),
    asymmetry: num(src.asymmetry, base.asymmetry, -1, 1),
    curvature: num(src.curvature, base.curvature, 0, 2),
    absorption: num(src.absorption, base.absorption, 0, 1),
    distortion: num(src.distortion, base.distortion, 0, 2.5),
    secondaryLightIntensity: num(src.secondaryLightIntensity, base.secondaryLightIntensity, 0, 1),
    secondaryLightAngle: num(src.secondaryLightAngle, base.secondaryLightAngle, -180, 180),
    fresnel: num(src.fresnel, base.fresnel, 0, 2),
    innerShadowOpacity: num(src.innerShadowOpacity, base.innerShadowOpacity, 0, 0.9),
    transparencyGradient: num(src.transparencyGradient, base.transparencyGradient, 0, 1),
    rainbowEnabled: Boolean(src.rainbowEnabled),
    rainbowColorCount: Math.round(num(src.rainbowColorCount, base.rainbowColorCount ?? 7, RAINBOW_MIN_COLORS, RAINBOW_MAX_COLORS)),
    rainbowPreset: RAINBOW_SPECTRUM_PRESETS.some((p) => p.id === src.rainbowPreset)
      ? src.rainbowPreset
      : (base.rainbowPreset || 'solar'),
    rainbowPhase: num(src.rainbowPhase, base.rainbowPhase ?? 0, 0, 360),
    rainbowSaturation: num(src.rainbowSaturation, base.rainbowSaturation ?? 1.0, 0, 2.0),
    rainbowSpread: num(src.rainbowSpread, base.rainbowSpread ?? 1.8, 0.2, 4.0),
    rainbowCustomColors: normalizeRainbowCustomColors(src.rainbowCustomColors, base.rainbowCustomColors),
    refractionMapProfile: REFRACTION_MAP_PROFILES.some((p) => p.id === src.refractionMapProfile)
      ? src.refractionMapProfile
      : (base.refractionMapProfile || 'auto'),
    refractionMapRes: Math.round(num(src.refractionMapRes, base.refractionMapRes ?? 64, 48, 160)),
    refractionMapStrength: num(src.refractionMapStrength, base.refractionMapStrength ?? 1.0, 0, 2.5),
  };
}

function normalizeRainbowCustomColors(raw, fallback = ['#FF004C', '#FFD500', '#00E5FF']) {
  const arr = Array.isArray(raw) ? raw : fallback;
  const cleaned = arr
    .filter((c) => typeof c === 'string' && c.trim())
    .slice(0, RAINBOW_MAX_COLORS)
    .map((c) => {
      const parsed = parseColorString(c.trim());
      return parsed ? formatHex({ r: parsed.r, g: parsed.g, b: parsed.b }) : '#FFFFFF';
    });
  while (cleaned.length < RAINBOW_MIN_COLORS) {
    cleaned.push(fallback[cleaned.length % fallback.length] || '#FFFFFF');
  }
  return cleaned;
}

function applySaturationToRgb01(r, g, b, sat = 1.0) {
  const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return {
    r: clamp(luma + (r - luma) * sat, 0, 1),
    g: clamp(luma + (g - luma) * sat, 0, 1),
    b: clamp(luma + (b - luma) * sat, 0, 1),
  };
}

function resolveRainbowAnchors(cfg) {
  const presetId = cfg?.rainbowPreset || 'solar';
  const rawAnchors = presetId === 'custom'
    ? normalizeRainbowCustomColors(cfg?.rainbowCustomColors)
    : (RAINBOW_SPECTRUM_PRESETS.find((p) => p.id === presetId)?.colors || RAINBOW_SPECTRUM_PRESETS[0].colors);
  return rawAnchors.map((hex) => {
    const p = parseColorString(hex) || { r: 255, g: 255, b: 255 };
    return { r: p.r / 255, g: p.g / 255, b: p.b / 255 };
  });
}

function sampleAnchorsRgb(anchors, u) {
  const n = anchors.length;
  if (n === 0) return { r: 1, g: 1, b: 1 };
  if (n === 1) return anchors[0];
  const t = ((u % 1) + 1) % 1;
  const scaled = t * (n - 1);
  const idx = Math.min(n - 2, Math.floor(scaled));
  const frac = scaled - idx;
  const a = anchors[idx];
  const b = anchors[idx + 1];
  return {
    r: a.r + (b.r - a.r) * frac,
    g: a.g + (b.g - a.g) * frac,
    b: a.b + (b.b - a.b) * frac,
  };
}

/**
 * Generates an exact array of 3..100 rainbow spectral gradient stops
 * shared identically by WebGL2, Canvas 2D, SVG, and Properties UI.
 */
export function generateRainbowSpectrumStops(cfgInput = {}) {
  const cfg = cfgInput || {};
  const count = Math.round(clamp(Number(cfg.rainbowColorCount) || 7, RAINBOW_MIN_COLORS, RAINBOW_MAX_COLORS));
  const phase = (Number(cfg.rainbowPhase) || 0) / 360;
  const sat = clamp(Number.isFinite(Number(cfg.rainbowSaturation)) ? Number(cfg.rainbowSaturation) : 1.0, 0, 2.0);
  const anchors = resolveRainbowAnchors(cfg);

  const stops = new Array(count);
  for (let i = 0; i < count; i++) {
    const offset = count === 1 ? 0 : i / (count - 1);
    const base = sampleAnchorsRgb(anchors, offset + phase);
    const adj = sat === 1 ? base : applySaturationToRgb01(base.r, base.g, base.b, sat);
    const r = Math.round(adj.r * 255);
    const g = Math.round(adj.g * 255);
    const b = Math.round(adj.b * 255);
    stops[i] = {
      offset: Number(offset.toFixed(4)),
      r,
      g,
      b,
      hex: formatHex({ r, g, b }),
    };
  }
  return stops;
}

/**
 * Samples the configured rainbow refraction spectrum at normalized t in [0..1].
 */
export function sampleRainbowSpectrumRgb(t, cfgInput = {}) {
  const cfg = cfgInput || {};
  const phase = (Number(cfg.rainbowPhase) || 0) / 360;
  const sat = clamp(Number.isFinite(Number(cfg.rainbowSaturation)) ? Number(cfg.rainbowSaturation) : 1.0, 0, 2.0);
  const anchors = resolveRainbowAnchors(cfg);
  const count = Math.round(clamp(Number(cfg.rainbowColorCount) || 7, RAINBOW_MIN_COLORS, RAINBOW_MAX_COLORS));
  // Quantize to the chosen stop count so 3 colors show crisp 3-step gradient while 100 is silk-smooth
  const clampedT = clamp(Number(t) || 0, 0, 1);
  const stepIdx = Math.round(clampedT * (count - 1));
  const qT = count > 1 ? stepIdx / (count - 1) : 0;
  const base = sampleAnchorsRgb(anchors, qT + phase);
  return sat === 1 ? base : applySaturationToRgb01(base.r, base.g, base.b, sat);
}

/**
 * Builds a CSS linear-gradient string representing the exact 3..100 rainbow stops.
 */
export function buildRainbowCssGradient(cfgInput = {}, angleDeg = 90) {
  const stops = generateRainbowSpectrumStops(cfgInput);
  const parts = stops.map((s) => `${s.hex} ${(s.offset * 100).toFixed(1)}%`);
  return `linear-gradient(${angleDeg}deg, ${parts.join(', ')})`;
}

/**
 * Returns a compact signature string uniquely identifying the rainbow LUT texture state.
 */
export function getRainbowSpectrumSignature(cfgInput = {}) {
  const c = cfgInput || {};
  const count = Math.round(clamp(Number(c.rainbowColorCount) || 7, RAINBOW_MIN_COLORS, RAINBOW_MAX_COLORS));
  const preset = c.rainbowPreset || 'solar';
  const phase = Math.round(Number(c.rainbowPhase) || 0);
  const sat = (Number.isFinite(Number(c.rainbowSaturation)) ? Number(c.rainbowSaturation) : 1.0).toFixed(2);
  const custom = preset === 'custom' ? (c.rainbowCustomColors || []).join(',') : '';
  return `${preset}|${count}|${phase}|${sat}|${custom}`;
}

export function createLiquidGlassFromPreset(presetId = 'crystal', overrides = {}) {
  const custom = loadCustomLiquidGlassPresets().find((p) => p.id === presetId);
  const preset = custom || LIQUID_GLASS_PRESETS.find((p) => p.id === presetId) || LIQUID_GLASS_PRESETS[0];
  return normalizeLiquidGlassConfig({
    ...preset.config,
    ...overrides,
    enabled: overrides.enabled !== undefined ? overrides.enabled : true,
    presetId: preset.id,
  });
}

// =========================================================================
// Exact 2D Affine Matrix Math matching computeObjectTransformString
// Matrix form: [a, b, c, d, e, f] => x' = a*x + c*y + e, y' = b*x + d*y + f
// =========================================================================

export function multiplyAffine(m1, m2) {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

export function invertAffineMatrix(m) {
  const [a, b, c, d, e, f] = m;
  const det = a * d - b * c;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-10) {
    return [1, 0, 0, 1, 0, 0];
  }
  const invDet = 1 / det;
  return [
    d * invDet,
    -b * invDet,
    -c * invDet,
    a * invDet,
    (c * f - d * e) * invDet,
    (b * e - a * f) * invDet,
  ];
}

export function applyAffineToPoint(m, pt) {
  return {
    x: m[0] * pt.x + m[2] * pt.y + m[4],
    y: m[1] * pt.x + m[3] * pt.y + m[5],
  };
}

export function formatSvgMatrix(m, precision = 5) {
  const fmt = (n) => {
    const v = Math.abs(n) < 1e-9 ? 0 : n;
    return Number(v.toFixed(precision));
  };
  return `matrix(${fmt(m[0])}, ${fmt(m[1])}, ${fmt(m[2])}, ${fmt(m[3])}, ${fmt(m[4])}, ${fmt(m[5])})`;
}

export function buildObjectLocalMatrix(obj, offsetX = 0, offsetY = 0) {
  const tr = obj?.transform || {};
  const relX = (Number(tr.x) || 0) - offsetX;
  const relY = (Number(tr.y) || 0) - offsetY;
  const width = Number(tr.width) || 0;
  const height = Number(tr.height) || 0;
  const pivotX = Number.isFinite(Number(tr.pivotX)) ? Number(tr.pivotX) : 0.5;
  const pivotY = Number.isFinite(Number(tr.pivotY)) ? Number(tr.pivotY) : 0.5;
  const px = width * pivotX;
  const py = height * pivotY;
  const rotation = Number(tr.rotation) || 0;
  const skewX = Number(tr.skewX) || 0;
  const skewY = Number(tr.skewY) || 0;
  const sx = Number.isFinite(Number(tr.scaleX)) ? Number(tr.scaleX) : 1;
  const sy = Number.isFinite(Number(tr.scaleY)) ? Number(tr.scaleY) : 1;
  const hasSkew = Math.abs(skewX) > 1e-4 || Math.abs(skewY) > 1e-4;
  const hasScale = Math.abs(sx - 1) > 1e-4 || Math.abs(sy - 1) > 1e-4;

  let m = [1, 0, 0, 1, relX, relY];

  if (Math.abs(rotation) > 1e-4) {
    const rad = (rotation * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    m = multiplyAffine(m, [1, 0, 0, 1, px, py]);
    m = multiplyAffine(m, [cos, sin, -sin, cos, 0, 0]);
    m = multiplyAffine(m, [1, 0, 0, 1, -px, -py]);
  }

  if (hasSkew || hasScale) {
    m = multiplyAffine(m, [1, 0, 0, 1, px, py]);
    if (Math.abs(skewX) > 1e-4) {
      const tx = Math.tan((skewX * Math.PI) / 180);
      m = multiplyAffine(m, [1, 0, tx, 1, 0, 0]);
    }
    if (Math.abs(skewY) > 1e-4) {
      const ty = Math.tan((skewY * Math.PI) / 180);
      m = multiplyAffine(m, [1, ty, 0, 1, 0, 0]);
    }
    if (hasScale) {
      m = multiplyAffine(m, [sx, 0, 0, sy, 0, 0]);
    }
    m = multiplyAffine(m, [1, 0, 0, 1, -px, -py]);
  }

  if (tr.flipX || tr.flipY) {
    const fxScale = tr.flipX ? -1 : 1;
    const fyScale = tr.flipY ? -1 : 1;
    const fx = tr.flipX ? width : 0;
    const fy = tr.flipY ? height : 0;
    m = multiplyAffine(m, [fxScale, 0, 0, fyScale, fx, fy]);
  }

  return m;
}

export function computeCumulativeWorldMatrix(obj, doc, rootOffsetX = 0, rootOffsetY = 0) {
  if (!obj) return [1, 0, 0, 1, 0, 0];
  const chain = [];
  const seen = new Set();
  let cur = obj;
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    chain.unshift(cur);
    cur = cur.parentId && doc?.objects ? doc.objects[cur.parentId] : null;
  }
  let m = [1, 0, 0, 1, 0, 0];
  for (let i = 0; i < chain.length; i++) {
    const node = chain[i];
    const parent = i > 0 ? chain[i - 1] : null;
    const ox = parent ? (parent.transform?.x || 0) : rootOffsetX;
    const oy = parent ? (parent.transform?.y || 0) : rootOffsetY;
    m = multiplyAffine(m, buildObjectLocalMatrix(node, ox, oy));
  }
  return m;
}

export function computeObjectWorldAabb(obj, doc, rootOffsetX = 0, rootOffsetY = 0, pad = 0) {
  const m = computeCumulativeWorldMatrix(obj, doc, rootOffsetX, rootOffsetY);
  const b = computeObjectLocalTightBox(obj, doc);
  const corners = [
    applyAffineToPoint(m, { x: b.minX, y: b.minY }),
    applyAffineToPoint(m, { x: b.maxX, y: b.minY }),
    applyAffineToPoint(m, { x: b.maxX, y: b.maxY }),
    applyAffineToPoint(m, { x: b.minX, y: b.maxY }),
  ];
  const minX = Math.min(...corners.map((p) => p.x)) - pad;
  const minY = Math.min(...corners.map((p) => p.y)) - pad;
  const maxX = Math.max(...corners.map((p) => p.x)) + pad;
  const maxY = Math.max(...corners.map((p) => p.y)) + pad;
  return { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY };
}

export function aabbOverlaps(a, b, margin = 0) {
  if (!a || !b) return true;
  return !(
    a.maxX + margin < b.minX ||
    a.minX - margin > b.maxX ||
    a.maxY + margin < b.minY ||
    a.minY - margin > b.maxY
  );
}

/**
 * Tight local bounding box for filter regions and gradient endpoints.
 * Falls back gracefully to transform.width/height, and handles open/zero-thickness paths.
 */
export function computeObjectLocalTightBox(obj, doc = null) {
  const w = Math.max(0, obj?.transform?.width || 0);
  const h = Math.max(0, obj?.transform?.height || 0);
  let minX = 0;
  let minY = 0;
  let maxX = w;
  let maxY = h;

  if (obj?.kind === 'path' || obj?.kind === 'shape') {
    const subs = obj.kind === 'path' ? getResolvedSubpaths(obj) : [{ anchors: shapeToAnchors(obj).anchors }];
    let pMinX = Infinity;
    let pMinY = Infinity;
    let pMaxX = -Infinity;
    let pMaxY = -Infinity;
    subs.forEach((sp) => {
      (sp.anchors || []).forEach((a) => {
        pMinX = Math.min(pMinX, a.x);
        pMinY = Math.min(pMinY, a.y);
        pMaxX = Math.max(pMaxX, a.x);
        pMaxY = Math.max(pMaxY, a.y);
        if (a.inHandle) {
          pMinX = Math.min(pMinX, a.inHandle.x);
          pMinY = Math.min(pMinY, a.inHandle.y);
          pMaxX = Math.max(pMaxX, a.inHandle.x);
          pMaxY = Math.max(pMaxY, a.inHandle.y);
        }
        if (a.outHandle) {
          pMinX = Math.min(pMinX, a.outHandle.x);
          pMinY = Math.min(pMinY, a.outHandle.y);
          pMaxX = Math.max(pMaxX, a.outHandle.x);
          pMaxY = Math.max(pMaxY, a.outHandle.y);
        }
      });
    });
    if (Number.isFinite(pMinX)) {
      minX = Math.min(minX, pMinX);
      minY = Math.min(minY, pMinY);
      maxX = Math.max(maxX, pMaxX);
      maxY = Math.max(maxY, pMaxY);
    }
  } else if (obj?.kind === 'image') {
    const crop = obj.crop || { x: 0, y: 0, width: 1, height: 1 };
    minX = (crop.x || 0) * w;
    minY = (crop.y || 0) * h;
    maxX = minX + (crop.width ?? 1) * w;
    maxY = minY + (crop.height ?? 1) * h;
  } else if (obj?.kind === 'group' && doc?.objects && Array.isArray(obj.childIds) && obj.childIds.length > 0) {
    // Expand if children overflow group's nominal width/height
    let gMinX = 0;
    let gMinY = 0;
    let gMaxX = w;
    let gMaxY = h;
    obj.childIds.forEach((cid) => {
      const ch = doc.objects[cid];
      if (!ch || !ch.visible) return;
      const lm = buildObjectLocalMatrix(ch, obj.transform.x || 0, obj.transform.y || 0);
      const cb = computeObjectLocalTightBox(ch, doc);
      [
        { x: cb.minX, y: cb.minY },
        { x: cb.maxX, y: cb.minY },
        { x: cb.maxX, y: cb.maxY },
        { x: cb.minX, y: cb.maxY },
      ].forEach((pt) => {
        const tp = applyAffineToPoint(lm, pt);
        gMinX = Math.min(gMinX, tp.x);
        gMinY = Math.min(gMinY, tp.y);
        gMaxX = Math.max(gMaxX, tp.x);
        gMaxY = Math.max(gMaxY, tp.y);
      });
    });
    minX = gMinX;
    minY = gMinY;
    maxX = gMaxX;
    maxY = gMaxY;
  }

  return {
    minX,
    minY,
    maxX,
    maxY,
    width: Math.max(1, maxX - minX),
    height: Math.max(1, maxY - minY),
  };
}

/**
 * Collects flattened vector path entries { d, fillRule, transformStr } for shapes/paths/images
 * inside a group so <clipPath> and glass edge overlays never contain invalid nested <g> or duplicate IDs.
 */
export function collectGroupClipShapes(groupObj, doc, parentMatrix = [1, 0, 0, 1, 0, 0], out = []) {
  if (!groupObj || !doc?.objects || !Array.isArray(groupObj.childIds)) return out;
  const startIdx = (groupObj.hasClipMask || groupObj.hasOpacityMask) && groupObj.childIds.length > 1 ? 1 : 0;
  for (let i = startIdx; i < groupObj.childIds.length; i++) {
    const child = doc.objects[groupObj.childIds[i]];
    if (!child || !child.visible) continue;
    const localM = buildObjectLocalMatrix(child, groupObj.transform?.x || 0, groupObj.transform?.y || 0);
    const mat = multiplyAffine(parentMatrix, localM);
    const trStr = formatSvgMatrix(mat, 4);
    if (child.kind === 'shape' || child.kind === 'path') {
      const d = child.kind === 'shape'
        ? (() => { const { anchors, closed } = shapeToAnchors(child); return anchorsToSvgPath(anchors, closed); })()
        : pathObjectToSvgPath(child);
      if (d) {
        out.push({
          kind: 'path',
          d,
          fillRule: child.fillRule || (child.subpaths && child.subpaths.length > 1 ? 'evenodd' : undefined),
          transform: trStr,
        });
      }
    } else if (child.kind === 'image') {
      const w = child.transform?.width || 0;
      const h = child.transform?.height || 0;
      const crop = child.crop || { x: 0, y: 0, width: 1, height: 1 };
      out.push({
        kind: 'rect',
        x: (crop.x || 0) * w,
        y: (crop.y || 0) * h,
        width: (crop.width ?? 1) * w,
        height: (crop.height ?? 1) * h,
        transform: trStr,
      });
    } else if (child.kind === 'group') {
      collectGroupClipShapes(child, doc, mat, out);
    }
  }
  return out;
}

// =========================================================================
// Pure-JS Curved Optical Lens Normal-Map PNG Encoder (for SDF Refraction)
// =========================================================================

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32Bytes(buf, start = 0, end = buf.length) {
  let c = 0xffffffff;
  for (let i = start; i < end; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function adler32Bytes(buf) {
  let s1 = 1;
  let s2 = 0;
  const MOD = 65521;
  const NMAX = 5552;
  let i = 0;
  const len = buf.length;
  while (i < len) {
    const chunkEnd = Math.min(i + NMAX, len);
    for (; i < chunkEnd; i++) {
      s1 += buf[i];
      s2 += s1;
    }
    s1 %= MOD;
    s2 %= MOD;
  }
  return ((s2 << 16) | s1) >>> 0;
}

function bytesToBase64(bytes) {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

/**
 * Encodes an uncompressed 32-bit RGBA buffer into a valid PNG data URI (`data:image/png;base64,...`).
 */
export function encodeRgbaToPngDataUrl(width, height, rgba) {
  const w = Math.max(1, Math.floor(width));
  const h = Math.max(1, Math.floor(height));
  const stride = 1 + w * 4;
  const raw = new Uint8Array(stride * h);
  for (let y = 0; y < h; y++) {
    const rowOut = y * stride;
    raw[rowOut] = 0; // filter type 0 (None)
    const rowIn = y * w * 4;
    raw.set(rgba.subarray(rowIn, rowIn + w * 4), rowOut + 1);
  }

  // Zlib stream containing uncompressed DEFLATE block(s) (max 65535 bytes each)
  const blockCount = Math.max(1, Math.ceil(raw.length / 65535));
  const zlibLen = 2 + raw.length + blockCount * 5 + 4;
  const zlib = new Uint8Array(zlibLen);
  zlib[0] = 0x78;
  zlib[1] = 0x01;
  let zp = 2;
  let rp = 0;
  while (rp < raw.length || zp === 2) {
    const rem = raw.length - rp;
    const len = Math.min(65535, rem);
    const isFinal = rp + len >= raw.length ? 1 : 0;
    zlib[zp++] = isFinal;
    zlib[zp++] = len & 0xff;
    zlib[zp++] = (len >>> 8) & 0xff;
    const nlen = (~len) & 0xffff;
    zlib[zp++] = nlen & 0xff;
    zlib[zp++] = (nlen >>> 8) & 0xff;
    zlib.set(raw.subarray(rp, rp + len), zp);
    zp += len;
    rp += len;
  }
  const adler = adler32Bytes(raw);
  zlib[zp++] = (adler >>> 24) & 0xff;
  zlib[zp++] = (adler >>> 16) & 0xff;
  zlib[zp++] = (adler >>> 8) & 0xff;
  zlib[zp++] = adler & 0xff;

  const makeChunk = (typeStr, data) => {
    const len = data.length;
    const out = new Uint8Array(12 + len);
    out[0] = (len >>> 24) & 0xff;
    out[1] = (len >>> 16) & 0xff;
    out[2] = (len >>> 8) & 0xff;
    out[3] = len & 0xff;
    for (let i = 0; i < 4; i++) out[4 + i] = typeStr.charCodeAt(i);
    out.set(data, 8);
    const crc = crc32Bytes(out, 4, 8 + len);
    out[8 + len] = (crc >>> 24) & 0xff;
    out[9 + len] = (crc >>> 16) & 0xff;
    out[10 + len] = (crc >>> 8) & 0xff;
    out[11 + len] = crc & 0xff;
    return out;
  };

  const ihdr = new Uint8Array(13);
  ihdr[0] = (w >>> 24) & 0xff;
  ihdr[1] = (w >>> 16) & 0xff;
  ihdr[2] = (w >>> 8) & 0xff;
  ihdr[3] = w & 0xff;
  ihdr[4] = (h >>> 24) & 0xff;
  ihdr[5] = (h >>> 16) & 0xff;
  ihdr[6] = (h >>> 8) & 0xff;
  ihdr[7] = h & 0xff;
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const c1 = makeChunk('IHDR', ihdr);
  const c2 = makeChunk('IDAT', zlib);
  const c3 = makeChunk('IEND', new Uint8Array(0));
  const png = new Uint8Array(sig.length + c1.length + c2.length + c3.length);
  let off = 0;
  png.set(sig, off); off += sig.length;
  png.set(c1, off); off += c1.length;
  png.set(c2, off); off += c2.length;
  png.set(c3, off);

  return `data:image/png;base64,${bytesToBase64(png)}`;
}

function flattenAnchorsToPolyline(anchors = [], closed = true, segSteps = 8) {
  const n = anchors.length;
  if (n < 2) return [];
  const pts = [];
  const count = closed ? n : n - 1;
  for (let i = 0; i < count; i++) {
    const a = anchors[i];
    const b = anchors[(i + 1) % n];
    const p0x = a.x;
    const p0y = a.y;
    const p1x = a.outHandle ? a.outHandle.x : p0x;
    const p1y = a.outHandle ? a.outHandle.y : p0y;
    const p2x = b.inHandle ? b.inHandle.x : b.x;
    const p2y = b.inHandle ? b.inHandle.y : b.y;
    const p3x = b.x;
    const p3y = b.y;
    const isStraight = !a.outHandle && !b.inHandle;
    const steps = isStraight ? 1 : segSteps;
    if (i === 0) pts.push({ x: p0x, y: p0y });
    for (let s = 1; s <= steps; s++) {
      const t = s / steps;
      const mt = 1 - t;
      const x = mt * mt * mt * p0x + 3 * mt * mt * t * p1x + 3 * mt * t * t * p2x + t * t * t * p3x;
      const y = mt * mt * mt * p0y + 3 * mt * mt * t * p1y + 3 * mt * t * t * p2y + t * t * t * p3y;
      pts.push({ x, y });
    }
  }
  return pts;
}

function pointInPolyEvenOddLocal(px, py, polys) {
  let inside = false;
  for (let p = 0; p < polys.length; p++) {
    const poly = polys[p];
    if (!poly.closed || poly.pts.length < 3) continue;
    if (px < poly.minX || px > poly.maxX || py < poly.minY || py > poly.maxY) continue;
    const pts = poly.pts;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const xi = pts[i].x, yi = pts[i].y;
      const xj = pts[j].x, yj = pts[j].y;
      if (((yi > py) !== (yj > py)) && (px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-12) + xi)) {
        inside = !inside;
      }
    }
  }
  return inside;
}

const LENS_CACHE_MAX = 256;
const lensNormalFieldCache = new Map();
const lensNormalMapCache = new Map();
const lastLensMapByObjId = new Map();

function lruGet(map, key) {
  if (!map.has(key)) return undefined;
  const val = map.get(key);
  map.delete(key);
  map.set(key, val);
  return val;
}

function lruSet(map, key, val, max = LENS_CACHE_MAX) {
  if (map.has(key)) map.delete(key);
  else if (map.size >= max) {
    const firstKey = map.keys().next().value;
    map.delete(firstKey);
  }
  map.set(key, val);
}

export function clearLiquidGlassCaches() {
  lensNormalFieldCache.clear();
  lensNormalMapCache.clear();
  lastLensMapByObjId.clear();
}

export function getLiquidGlassCacheStats() {
  return {
    fieldEntries: lensNormalFieldCache.size,
    pngEntries: lensNormalMapCache.size,
    fallbackEntries: lastLensMapByObjId.size,
  };
}

export function computeGlassWorldMargin(cfg) {
  const c = normalizeLiquidGlassConfig(cfg);
  const thermalMaxTemp = (c.heatZones || []).reduce((mx, z) => Math.max(mx, z.temp || 0), c.temperature ?? 20);
  const thermal = computeGlassThermalState(thermalMaxTemp);
  const auraPad = thermal.glowIntensity > 0.015 ? thermal.auraBlur * 2.6 + 20 : 0;
  return Math.max(
    40,
    Math.ceil(
      c.blur * 1.8 +
        c.refraction * (1.4 + 0.35 * (c.edgeRefraction ?? 1.6)) +
        c.shadowBlur * 2 +
        Math.abs(c.shadowOffsetY) +
        auraPad +
        24
    )
  );
}

function hashPolysForCache(polyGroups) {
  let h = 2166136261;
  let ptCount = 0;
  for (let gi = 0; gi < polyGroups.length; gi++) {
    const grp = polyGroups[gi];
    h = Math.imul(h ^ (gi + 1), 16777619);
    for (let pi = 0; pi < grp.length; pi++) {
      const pts = grp[pi].pts;
      const closed = grp[pi].closed ? 1 : 0;
      h = Math.imul(h ^ (pts.length * 3 + closed), 16777619);
      const stride = Math.max(1, Math.floor(pts.length / 24));
      for (let i = 0; i < pts.length; i += stride) {
        const qx = Math.round(pts[i].x * 2);
        const qy = Math.round(pts[i].y * 2);
        h = Math.imul(h ^ qx, 16777619);
        h = Math.imul(h ^ qy, 16777619);
        ptCount++;
      }
    }
  }
  return `${(h >>> 0).toString(36)}_${ptCount}`;
}

function collectGroupPolyGroups(groupObj, doc, parentMatrix = [1, 0, 0, 1, 0, 0], out = [], depth = 0) {
  if (!groupObj || !doc?.objects || !Array.isArray(groupObj.childIds) || depth > 8) return out;
  const hasMask = (groupObj.hasClipMask || groupObj.hasOpacityMask) && groupObj.childIds.length > 1;
  const idsToWalk = hasMask ? [groupObj.childIds[0]] : groupObj.childIds;
  const ox = groupObj.transform?.x || 0;
  const oy = groupObj.transform?.y || 0;

  for (let i = 0; i < idsToWalk.length; i++) {
    const child = doc.objects[idsToWalk[i]];
    if (!child || child.visible === false) continue;
    const localM = buildObjectLocalMatrix(child, ox, oy);
    const mat = multiplyAffine(parentMatrix, localM);

    if (child.kind === 'shape') {
      const sh = shapeToAnchors(child);
      const rawPts = flattenAnchorsToPolyline(sh.anchors || [], sh.closed !== false, 6);
      if (rawPts.length >= 2) {
        const pts = rawPts.map((pt) => applyAffineToPoint(mat, pt));
        out.push([{ pts, closed: sh.closed !== false }]);
      }
    } else if (child.kind === 'path') {
      const subs = getResolvedSubpaths(child);
      const childPolys = [];
      subs.forEach((sp) => {
        const rawPts = flattenAnchorsToPolyline(sp.anchors || [], sp.closed !== false, 5);
        if (rawPts.length >= 2) {
          childPolys.push({ pts: rawPts.map((pt) => applyAffineToPoint(mat, pt)), closed: sp.closed !== false });
        }
      });
      if (childPolys.length > 0) out.push(childPolys);
    } else if (child.kind === 'group') {
      collectGroupPolyGroups(child, doc, mat, out, depth + 1);
    } else if (child.kind === 'image' || child.kind === 'text') {
      const cw = Math.max(2, child.transform?.width || 0);
      const ch = Math.max(2, child.transform?.height || 0);
      const crop = child.kind === 'image' ? (child.crop || { x: 0, y: 0, width: 1, height: 1 }) : { x: 0, y: 0, width: 1, height: 1 };
      const x0 = (crop.x || 0) * cw;
      const y0 = (crop.y || 0) * ch;
      const x1 = x0 + (crop.width ?? 1) * cw;
      const y1 = y0 + (crop.height ?? 1) * ch;
      out.push([{
        pts: [
          applyAffineToPoint(mat, { x: x0, y: y0 }),
          applyAffineToPoint(mat, { x: x1, y: y0 }),
          applyAffineToPoint(mat, { x: x1, y: y1 }),
          applyAffineToPoint(mat, { x: x0, y: y1 }),
        ],
        closed: true,
      }]);
    }
  }
  return out;
}

function buildLensNormalMapCacheMeta(obj, localBox, options = {}, doc = null) {
  const lgCfg = normalizeLiquidGlassConfig(obj.liquidGlass);
  const w = Math.max(8, localBox.width || 100);
  const h = Math.max(8, localBox.height || 100);
  const aspect = clamp(w / h, 0.25, 4);
  const targetRes = options.maxGrid
    ? clamp(Math.round(options.maxGrid), 32, 160)
    : clamp(Math.round(lgCfg.refractionMapRes ?? 64), 32, 160);
  const dimCap = Math.min(200, Math.round(targetRes * 1.5));
  const gw = clamp(Math.round(targetRes * Math.sqrt(aspect)), 32, dimCap);
  const gh = clamp(Math.round(targetRes / Math.sqrt(aspect)), 32, dimCap);

  let geomSig = '';
  let polys = [];
  let polyGroups = [];
  if (obj.kind === 'shape') {
    const sh = shapeToAnchors(obj);
    const pts = flattenAnchorsToPolyline(sh.anchors || [], sh.closed !== false, 6);
    if (pts.length >= 2) {
      const poly = { pts, closed: sh.closed !== false };
      polys.push(poly);
      polyGroups.push([poly]);
    }
    geomSig = `sh:${obj.shapeKind}:${Math.round(w * 2)}:${Math.round(h * 2)}:${obj.cornerRadius ?? 0}:${obj.pointsCount ?? 0}:${obj.innerRadiusRatio ?? 0}:${hashPolysForCache(polyGroups)}`;
  } else if (obj.kind === 'path') {
    const subs = getResolvedSubpaths(obj);
    subs.forEach((sp) => {
      const pts = flattenAnchorsToPolyline(sp.anchors || [], sp.closed !== false, 5);
      if (pts.length >= 2) polys.push({ pts, closed: sp.closed !== false });
    });
    if (polys.length > 0) polyGroups.push(polys);
    geomSig = `pa:${Math.round(localBox.minX)}:${Math.round(localBox.minY)}:${Math.round(w)}:${Math.round(h)}:${hashPolysForCache(polyGroups)}`;
  } else if (obj.kind === 'group' && doc?.objects && Array.isArray(obj.childIds) && obj.childIds.length > 0) {
    polyGroups = collectGroupPolyGroups(obj, doc);
    polyGroups.forEach((grp) => grp.forEach((p) => polys.push(p)));
    geomSig = polyGroups.length > 0
      ? `grp:${Math.round(localBox.minX)}:${Math.round(localBox.minY)}:${Math.round(w)}:${Math.round(h)}:${polyGroups.length}:${hashPolysForCache(polyGroups)}`
      : `box:group:${Math.round(w)}:${Math.round(h)}`;
  } else {
    geomSig = `box:${obj.kind}:${Math.round(w)}:${Math.round(h)}`;
  }

  const edgeRefractParam = clamp(lgCfg.edgeRefraction ?? 1.6, 0.2, 4.0);
  const refractNorm = clamp((lgCfg.refraction ?? 34) / 50, 0, 1);
  const ior = clamp(lgCfg.ior ?? 1.52, 0.0, 8.0);
  const iorIncident = clamp(lgCfg.iorIncident ?? 1.0, 0.0, 8.0);
  const snellThetaDeg = clamp(lgCfg.snellThetaDeg ?? 44, 0, 89);
  const snellMode = lgCfg.snellMode || 'snell';
  const snellGainScale = clamp(lgCfg.snellGainScale ?? 1.0, 0.0, 4.0);
  const fresnelPower = clamp(lgCfg.fresnelPower ?? 5.0, 0.5, 12.0);
  const tirStrength = clamp(lgCfg.tirStrength ?? 1.0, 0.0, 1.0);
  const mapProfile = lgCfg.refractionMapProfile || 'auto';
  const mapStrength = clamp(lgCfg.refractionMapStrength ?? 1.0, 0, 2.5);
  const thickness = clamp(lgCfg.thickness ?? 1.0, 0.1, 4.0);
  const bevel = clamp(lgCfg.bevel ?? 0.35, 0, 1);
  const convexity = clamp(lgCfg.convexity ?? 0.55, 0, 1);
  const concavity = clamp(lgCfg.concavity ?? 0.0, 0, 1);
  const asymmetry = clamp(lgCfg.asymmetry ?? 0.0, -1, 1);
  const curvature = clamp(lgCfg.curvature ?? 0.60, 0, 2);

  const thermalMaxTemp = (lgCfg.heatZones || []).reduce((mx, z) => Math.max(mx, z.temp || 0), lgCfg.temperature ?? 20);
  const thermalState = computeGlassThermalState(thermalMaxTemp);
  const meltQ = Math.round(thermalState.meltFactor * 40);
  const thermalTag = meltQ > 0 ? `:mlt${meltQ}` : '';
  const eqTag =
    iorIncident !== 1.0 || snellMode !== 'snell' || snellGainScale !== 1.0 || tirStrength !== 1.0
      ? `:n1_${Math.round(iorIncident * 100)}_${snellMode[0]}_k${Math.round(snellGainScale * 100)}_t${Math.round(tirStrength * 100)}`
      : '';
  const mapTag =
    mapProfile !== 'auto' || Math.abs(mapStrength - 1.0) > 0.005 || Math.abs(thickness - 1.0) > 0.01 || Math.abs(bevel - 0.35) > 0.01 || Math.abs(convexity - 0.55) > 0.01 || concavity > 0.01 || Math.abs(asymmetry) > 0.01 || Math.abs(curvature - 0.60) > 0.01
      ? `:mp_${mapProfile}_s${Math.round(mapStrength * 100)}_th${Math.round(thickness * 10)}_bv${Math.round(bevel * 100)}_cv${Math.round(convexity * 100)}_cc${Math.round(concavity * 100)}_as${Math.round(asymmetry * 100)}_cr${Math.round(curvature * 100)}`
      : '';
  const cacheKey = `${gw}x${gh}:${geomSig}:er${Math.round(edgeRefractParam * 100)}:rf${Math.round(refractNorm * 100)}:ior${Math.round(ior * 100)}${eqTag}${mapTag}${thermalTag}`;

  return {
    w,
    h,
    gw,
    gh,
    polys,
    polyGroups,
    edgeRefractParam,
    refractNorm,
    ior,
    iorIncident,
    snellThetaDeg,
    snellMode,
    snellGainScale,
    fresnelPower,
    tirStrength,
    mapProfile,
    mapStrength,
    thickness,
    bevel,
    convexity,
    concavity,
    asymmetry,
    curvature,
    meltFactor: thermalState.meltFactor,
    cacheKey,
  };
}

const SNELL_REF_THETA_RAD = (44 * Math.PI) / 180;
const SNELL_REF_SIN = Math.sin(SNELL_REF_THETA_RAD);

/**
 * Characteristic Snell lateral deviation tan(thetaI - thetaT) for an oblique reference ray.
 * Supports full equation modes: 'snell' (exact), 'paraxial' (linear), and 'hyperbolic' (stylized),
 * plus custom deviation multiplier `gainScale` (k).
 */
export function computeSnellDeviation(n2 = 1.52, n1 = 1.0, thetaRefRad = SNELL_REF_THETA_RAD, options = null) {
  const safeN1 = Math.max(0.01, Number(n1));
  const safeN2 = clamp(Number(n2), 0.0, 8.0);
  const mode = options?.mode || 'snell';
  const gainScale = clamp(Number.isFinite(Number(options?.gainScale)) ? Number(options.gainScale) : 1.0, 0.0, 4.0);
  if (gainScale === 0 || Math.abs(safeN2 - safeN1) <= 1e-4) return 0;

  const theta = clamp(Number.isFinite(Number(thetaRefRad)) ? Number(thetaRefRad) : SNELL_REF_THETA_RAD, 0.001, (89 * Math.PI) / 180);
  const sinI = theta === SNELL_REF_THETA_RAD ? SNELL_REF_SIN : Math.sin(theta);

  if (mode === 'paraxial') {
    const thetaT = clamp(theta * (safeN1 / Math.max(0.05, safeN2)), 0, Math.PI * 0.495);
    return Math.max(-1.85, Math.min(2.4, (theta - thetaT) * 1.15)) * gainScale;
  }

  let dev = 0;
  if (safeN2 < safeN1) {
    // Sub-unity / rarer medium regime: ray bends away from normal (bounded before TIR asymptote)
    const thetaT = Math.asin(clamp((sinI * safeN1) / Math.max(0.05, safeN2), 0, 0.995));
    dev = -Math.min(1.85, Math.tan(Math.max(0, thetaT - theta)) * 0.45);
  } else {
    const thetaT = Math.asin(clamp((sinI * safeN1) / safeN2, 0, 0.9999));
    dev = Math.tan(Math.max(0, theta - thetaT));
  }
  if (mode === 'hyperbolic') {
    const boost = 1 + Math.min(1.6, Math.abs(safeN2 - safeN1) * 0.35);
    dev *= boost;
  }
  return dev * gainScale;
}

/**
 * Snell deviation gain normalized relative to crown glass (n2 = 1.52, n1 = 1.0, theta = 44 deg -> 1.0).
 * Shared across normal-field generation, SVG filter export, WebGL2, and Canvas 2D renderers.
 */
export function computeSnellGain(ior = 1.52, n1 = 1.0, options = null) {
  const crownRef = Math.max(1e-4, computeSnellDeviation(1.52, 1.0, SNELL_REF_THETA_RAD));
  const thetaRad = options?.thetaRefRad ?? (Number.isFinite(Number(options?.snellThetaDeg)) ? (clamp(Number(options.snellThetaDeg), 0, 89) * Math.PI) / 180 : SNELL_REF_THETA_RAD);
  return computeSnellDeviation(ior, n1, thetaRad, options) / crownRef;
}

/**
 * Progressive harmonic displacement scale: natural, gentle, and crystalline across typical values,
 * escalating smoothly into dramatic lens distortion when controls are pushed toward their maximums.
 */
export function computeHarmonicLensScale(refraction = 24, ior = 1.52, edgeRefraction = 1.45, equationOpts = null) {
  const r = clamp(Number(refraction) || 0, 0, 200);
  let refractEase;
  if (r <= 50) {
    const rNorm = r / 50;
    refractEase = r * (0.40 + 0.82 * Math.pow(rNorm, 1.65));
  } else {
    const extra = (r - 50) / 50;
    refractEase = 61.0 + extra * 92.0 + Math.pow(extra, 1.15) * 18.0;
  }
  const e = clamp(Number(edgeRefraction) || 1.45, 0.2, 4.0);
  const edgeFactor = 0.65 + 0.24 * e + 0.08 * Math.pow(Math.max(0, e - 1.5), 1.4);
  const n1 = Number.isFinite(Number(equationOpts?.n1 ?? equationOpts?.iorIncident)) ? Number(equationOpts.n1 ?? equationOpts.iorIncident) : 1.0;
  return refractEase * edgeFactor * computeSnellGain(ior, n1, equationOpts);
}

/**
 * Real-time readout of the full Snell-Descartes / Cauchy / Fresnel optical equation.
 */
export function evaluateOpticalEquation(cfg = {}) {
  const n1 = clamp(Number.isFinite(Number(cfg.iorIncident)) ? Number(cfg.iorIncident) : 1.0, 0.0, 8.0);
  const n2 = clamp(Number.isFinite(Number(cfg.ior)) ? Number(cfg.ior) : 1.52, 0.0, 8.0);
  const thetaIDeg = clamp(Number.isFinite(Number(cfg.snellThetaDeg)) ? Number(cfg.snellThetaDeg) : 44, 0, 89);
  const thetaIRad = (thetaIDeg * Math.PI) / 180;
  const mode = SNELL_MODES.some((m) => m.id === cfg.snellMode) ? cfg.snellMode : 'snell';
  const gainScale = clamp(Number.isFinite(Number(cfg.snellGainScale)) ? Number(cfg.snellGainScale) : 1.0, 0.0, 4.0);
  const cauchyB = clamp(Number.isFinite(Number(cfg.cauchyB)) ? Number(cfg.cauchyB) : 0.0, 0.0, 0.25);
  const fresnelPower = clamp(Number.isFinite(Number(cfg.fresnelPower)) ? Number(cfg.fresnelPower) : 5.0, 0.5, 12.0);
  const tirStrength = clamp(Number.isFinite(Number(cfg.tirStrength)) ? Number(cfg.tirStrength) : 1.0, 0.0, 1.0);

  const safeN1 = Math.max(0.01, n1);
  const safeN2 = Math.max(0.01, n2);
  const eta = safeN1 / safeN2;
  const sinT = eta * Math.sin(thetaIRad);
  const isTir = n2 < n1 && sinT >= 1.0;
  const criticalDeg = n2 < n1 ? Number(((Math.asin(clamp(safeN2 / safeN1, 0, 1)) * 180) / Math.PI).toFixed(1)) : null;

  let thetaTRad = thetaIRad;
  if (mode === 'paraxial') {
    thetaTRad = clamp(thetaIRad * eta, 0, Math.PI * 0.5);
  } else if (isTir) {
    thetaTRad = Math.PI * 0.5;
  } else {
    thetaTRad = Math.asin(clamp(sinT, 0, 1));
  }
  const thetaTDeg = Number(((thetaTRad * 180) / Math.PI).toFixed(1));

  const dev = computeSnellDeviation(n2, n1, thetaIRad, { mode, gainScale });
  const gain = computeSnellGain(n2, n1, { mode, gainScale, thetaRefRad: thetaIRad });
  const fresnelR0 = Math.pow((safeN1 - safeN2) / Math.max(0.02, safeN1 + safeN2), 2);
  const cosI = Math.cos(thetaIRad);
  const fresnelAtTheta = isTir
    ? clamp(fresnelR0 + (1 - fresnelR0) * tirStrength, 0, 1)
    : clamp(fresnelR0 + (1 - fresnelR0) * Math.pow(1 - cosI, fresnelPower), 0, 1);

  // Real Cauchy dispersion deltas at R=650nm, G=550nm, B=450nm
  const cauchyDeltaR = Number((cauchyB * (1 / (0.65 * 0.65) - 1 / (0.55 * 0.55))).toFixed(4));
  const cauchyDeltaB = Number((cauchyB * (1 / (0.45 * 0.45) - 1 / (0.55 * 0.55))).toFixed(4));

  const formulaText = isTir
    ? `${n1.toFixed(2)}·sin(${thetaIDeg.toFixed(0)}°) ≥ ${n2.toFixed(2)} → TIR`
    : mode === 'paraxial'
      ? `θ₂ = ${thetaIDeg.toFixed(0)}°·(${n1.toFixed(2)}/${n2.toFixed(2)}) = ${thetaTDeg.toFixed(1)}°`
      : `${n1.toFixed(2)}·sin(${thetaIDeg.toFixed(0)}°) = ${n2.toFixed(2)}·sin(${thetaTDeg.toFixed(1)}°)`;

  return {
    n1,
    n2,
    eta: Number(eta.toFixed(3)),
    thetaIDeg,
    thetaTDeg,
    criticalDeg,
    isTir,
    snellDeviation: Number(dev.toFixed(3)),
    snellGain: Number(gain.toFixed(3)),
    fresnelR0: Number(fresnelR0.toFixed(3)),
    fresnelAtTheta: Number(fresnelAtTheta.toFixed(3)),
    cauchyB,
    cauchyDeltaR,
    cauchyDeltaB,
    fresnelPower,
    tirStrength,
    mode,
    gainScale,
    formulaText,
  };
}

/**
 * Progressive harmonic dispersion curve: delicate, jewel-like prism at low/mid values,
 * expanding into bold rainbow separation when exaggerated.
 */
export function computeHarmonicDispersion(dispersion = 0.55) {
  const d = clamp(Number(dispersion) || 0, 0, 2.5);
  return Math.pow(d / 2.5, 1.35) * 2.5;
}

/**
 * Exact 3D Vector Snell's Law surface refraction (n1 * sin(theta1) = n2 * sin(theta2))
 * for an incident ray I = (0, 0, -1) entering a medium of refractive index n2 from n1 = 1.0,
 * plus exact unpolarized Fresnel reflectance/transmittance (Rs, Rp).
 */
export function solveSnellSurfaceRefraction(slopeX, slopeY, n2 = 1.52, n1 = 1.0, options = null) {
  const safeN1 = Math.max(0.01, Number(n1));
  const safeN2 = clamp(Number(n2), 0.0, 8.0);
  const mode = options?.mode || 'snell';
  const gainScale = clamp(Number.isFinite(Number(options?.gainScale)) ? Number(options.gainScale) : 1.0, 0.0, 4.0);
  const tirStrength = clamp(Number.isFinite(Number(options?.tirStrength)) ? Number(options.tirStrength) : 1.0, 0.0, 1.0);
  const slopeSq = slopeX * slopeX + slopeY * slopeY;
  const cosI = 1 / Math.sqrt(1 + slopeSq);
  const sinISq = Math.max(0, 1 - cosI * cosI);
  const sinI = Math.sqrt(sinISq);
  const thetaI = Math.asin(clamp(sinI, 0, 1));
  if (Math.abs(safeN2 - safeN1) <= 1e-6) {
    return {
      rx: 0,
      ry: 0,
      cosI,
      cosT: cosI,
      thetaI,
      thetaT: thetaI,
      fresnelReflectance: 0,
      fresnelTransmittance: 1,
      isTir: false,
    };
  }
  const denomN2 = Math.max(0.05, safeN2);
  const eta = safeN1 / denomN2;
  const sinTSq = eta * eta * sinISq;
  if (mode !== 'paraxial' && sinTSq >= 1.0) {
    // Total internal reflection when entering a rarer medium beyond critical angle
    const tirMag = 0.65 * tirStrength * gainScale;
    return {
      rx: -slopeX * tirMag,
      ry: -slopeY * tirMag,
      cosI,
      cosT: 0,
      thetaI,
      thetaT: Math.PI * 0.5,
      fresnelReflectance: clamp(tirStrength, 0, 1),
      fresnelTransmittance: clamp(1 - tirStrength, 0, 1),
      isTir: true,
    };
  }
  const cosT = Math.sqrt(Math.max(0, 1 - Math.min(0.9999, sinTSq)));

  // T = eta * I + (eta * cosI - cosT) * N, with N = (-slopeX, -slopeY, 1) * cosI
  const k = eta * cosI - cosT;
  const tx = -k * slopeX * cosI;
  const ty = -k * slopeY * cosI;
  const tz = -eta + k * cosI;
  const absTz = Math.max(0.08, -tz);

  // Unpolarized Fresnel reflectance R = 0.5 * (Rs + Rp)
  const nRatio = denomN2 / safeN1;
  const rsDen = cosI + nRatio * cosT;
  const rpDen = nRatio * cosI + cosT;
  const rs = rsDen > 1e-6 ? Math.pow((cosI - nRatio * cosT) / rsDen, 2) : 0;
  const rp = rpDen > 1e-6 ? Math.pow((nRatio * cosI - cosT) / rpDen, 2) : 0;
  const fresnelReflectance = clamp(0.5 * (rs + rp), 0, 1);

  const modeBoost = mode === 'hyperbolic' ? 1 + Math.min(1.6, Math.abs(safeN2 - safeN1) * 0.35) : mode === 'paraxial' ? 0.92 : 1.0;

  return {
    rx: (tx / absTz) * gainScale * modeBoost,
    ry: (ty / absTz) * gainScale * modeBoost,
    cosI,
    cosT,
    thetaI,
    thetaT: mode === 'paraxial' ? clamp(thetaI * eta, 0, Math.PI * 0.5) : Math.asin(clamp(Math.sqrt(sinTSq), 0, 1)),
    fresnelReflectance,
    fresnelTransmittance: 1 - fresnelReflectance,
    isTir: false,
  };
}

/**
 * Exact unpolarized dielectric Fresnel reflectance R = 0.5 * (Rs + Rp)
 * with smooth Total Internal Reflection (TIR) handling when n2 < n1.
 */
export function computeExactFresnel(cosIInput, n1 = 1.0, n2 = 1.52, tirStrength = 1.0) {
  const cosI = clamp(Number(cosIInput) || 0, 0, 1);
  const safeN1 = Math.max(0.01, Number(n1) || 1.0);
  const safeN2 = Math.max(0.01, Number(n2) || 1.52);
  const eta = safeN1 / safeN2;
  const sinISq = Math.max(0, 1 - cosI * cosI);
  const sinTSq = eta * eta * sinISq;
  if (sinTSq >= 1.0) {
    const r0 = Math.pow((safeN1 - safeN2) / Math.max(0.02, safeN1 + safeN2), 2);
    const k = clamp(Number.isFinite(Number(tirStrength)) ? Number(tirStrength) : 1.0, 0, 1);
    const R = clamp(r0 + (1 - r0) * k, 0, 1);
    return { R, T: 1 - R, cosT: 0, isTir: true };
  }
  const cosT = Math.sqrt(Math.max(0, 1 - sinTSq));
  const rsDen = safeN1 * cosI + safeN2 * cosT;
  const rpDen = safeN2 * cosI + safeN1 * cosT;
  const rs = rsDen > 1e-6 ? Math.pow((safeN1 * cosI - safeN2 * cosT) / rsDen, 2) : 0;
  const rp = rpDen > 1e-6 ? Math.pow((safeN2 * cosI - safeN1 * cosT) / rpDen, 2) : 0;
  const R = clamp(0.5 * (rs + rp), 0, 1);
  return { R, T: 1 - R, cosT, isTir: false };
}

/**
 * Beer-Lambert spectral optical transmittance T = exp(-sigma * pathLen),
 * where higher absorption and thicker optical paths saturate tint hues naturally.
 */
export function computeBeerLambertTransmission(rgbNorm = [1, 1, 1], pathLen = 1.0, absorption = 0.08) {
  const absVal = clamp(Number(absorption) || 0, 0, 1);
  const len = clamp(Number(pathLen) || 0, 0, 8);
  const k = absVal * len * 1.45;
  const r = clamp(Number(rgbNorm[0]) ?? 1, 0, 1);
  const g = clamp(Number(rgbNorm[1]) ?? 1, 0, 1);
  const b = clamp(Number(rgbNorm[2]) ?? 1, 0, 1);
  return [
    Math.exp(-(1 - r) * k),
    Math.exp(-(1 - g) * k),
    Math.exp(-(1 - b) * k),
  ];
}

/**
 * Two-interface optical slab ray trace (entry air->glass + optical thickness propagation)
 * returning lateral displacement, refracted cosine, exact Fresnel R/T, and optical path length.
 */
export function traceTwoInterfaceSlabRefraction(nx, ny, thickness = 1.0, n2 = 1.52, n1 = 1.0, tirStrength = 1.0) {
  const nLenSq = nx * nx + ny * ny;
  const nClampSq = Math.min(0.96, nLenSq);
  const scaleN = nLenSq > 0.96 ? Math.sqrt(0.96 / nLenSq) : 1;
  const sx = nx * scaleN;
  const sy = ny * scaleN;
  const sz = Math.sqrt(Math.max(0.04, 1 - nClampSq));
  // Incident ray I = (0, 0, -1), dot(-I, N) = sz
  const fresnel = computeExactFresnel(sz, n1, n2, tirStrength);
  const safeN1 = Math.max(0.01, Number(n1) || 1.0);
  const safeN2 = Math.max(0.01, Number(n2) || 1.52);
  const eta = safeN1 / safeN2;
  const thick = Math.max(0.05, Number(thickness) || 1.0);

  if (fresnel.isTir) {
    // Total internal reflection bounces ray laterally inside the slab
    const reflX = 2 * sz * sx;
    const reflY = 2 * sz * sy;
    const tirMag = 0.72 * clamp(Number(tirStrength) ?? 1.0, 0, 1);
    return {
      dx: -reflX * thick * tirMag,
      dy: -reflY * thick * tirMag,
      pathLen: thick * 2.1,
      cosI: sz,
      cosT: 0,
      fresnelR: fresnel.R,
      fresnelT: fresnel.T,
      isTir: true,
    };
  }

  // Exact GLSL-equivalent refract(I, N, eta) with I = (0, 0, -1)
  const k = eta * sz - fresnel.cosT;
  const tx = k * sx;
  const ty = k * sy;
  const tz = -eta + k * sz;
  const invAbsTz = 1 / Math.max(0.18, -tz);
  return {
    dx: tx * invAbsTz * thick,
    dy: ty * invAbsTz * thick,
    pathLen: thick * invAbsTz,
    cosI: sz,
    cosT: fresnel.cosT,
    fresnelR: fresnel.R,
    fresnelT: fresnel.T,
    isTir: false,
  };
}


/**
 * Fast cache-only lookup for an object's curved lens normal-map PNG so procedural Frame 0
 * and live slider scrubs preserve curved optical refraction without CPU rebuilds or turbulence flicker.
 */
export function getCachedGlassLensNormalMapDataUrl(obj, doc, localBox, allowFallbackById = true) {
  if (!obj || !localBox) return null;
  const { cacheKey } = buildLensNormalMapCacheMeta(obj, localBox, {}, doc);
  const hit = lruGet(lensNormalMapCache, cacheKey);
  if (hit) return hit;
  if (allowFallbackById && obj.id && lastLensMapByObjId.has(obj.id)) {
    return lruGet(lastLensMapByObjId, obj.id);
  }
  return null;
}

/**
 * Computes and caches a raw RGBA curved-lens normal field (`{ width, height, rgba, edgeMask, cacheKey }`)
 * shared directly by WebGL2 GPU textures, Canvas 2D compositors, and SVG PNG export.
 * R/G encode normalized Snell refraction deflection around neutral 128; B encodes signed-distance elevation.
 */
export function buildGlassLensNormalField(obj, doc, localBox, options = {}) {
  if (!obj || !localBox) return null;
  const {
    w, h, gw, gh, polys, polyGroups = [], edgeRefractParam, refractNorm, ior,
    iorIncident = 1.0, snellMode = 'snell', snellGainScale = 1.0, tirStrength = 1.0,
    mapProfile = 'auto', mapStrength = 1.0,
    thickness = 1.0, bevel = 0.35, convexity = 0.55, concavity = 0.0, asymmetry = 0.0, curvature = 0.60,
    meltFactor = 0, cacheKey,
  } = buildLensNormalMapCacheMeta(obj, localBox, options, doc);
  const eqOpts = { mode: snellMode, gainScale: snellGainScale, tirStrength };
  const existing = lruGet(lensNormalFieldCache, cacheKey);
  if (existing) return existing;

  const segs = [];
  for (const poly of polys) {
    const pts = poly.pts;
    let pMinX = Infinity, pMinY = Infinity, pMaxX = -Infinity, pMaxY = -Infinity;
    for (let i = 0; i < pts.length; i++) {
      const pt = pts[i];
      if (pt.x < pMinX) pMinX = pt.x;
      if (pt.y < pMinY) pMinY = pt.y;
      if (pt.x > pMaxX) pMaxX = pt.x;
      if (pt.y > pMaxY) pMaxY = pt.y;
    }
    poly.minX = pMinX;
    poly.minY = pMinY;
    poly.maxX = pMaxX;
    poly.maxY = pMaxY;

    const sc = poly.closed ? pts.length : pts.length - 1;
    for (let i = 0; i < sc; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % pts.length];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const lenSq = dx * dx + dy * dy;
      if (lenSq < 1e-6) continue;
      segs.push({
        ax: a.x,
        ay: a.y,
        dx,
        dy,
        lenSq,
        minX: a.x < b.x ? a.x : b.x,
        maxX: a.x > b.x ? a.x : b.x,
        minY: a.y < b.y ? a.y : b.y,
        maxY: a.y > b.y ? a.y : b.y,
      });
    }
  }

  const cx = localBox.minX + w * 0.5;
  const cy = localBox.minY + h * 0.5;
  const minDim = Math.min(w, h);
  const bevelScale = mapProfile === 'auto' ? 1.0 : (0.65 + bevel * 1.1);
  const bevelW = clamp(minDim * (0.34 + meltFactor * 0.14) * bevelScale, 10, Math.max(24, minDim * 0.72));
  const halfW = Math.max(4, w * 0.5);
  const halfH = Math.max(4, h * 0.5);
  const rr = clamp(minDim * 0.24, 4, 48);
  const strengthGain = clamp(mapStrength, 0, 2.5);
  const thicknessBoost = mapProfile === 'auto' ? 1.0 : clamp(0.6 + thickness * 0.4, 0.5, 2.2);
  const curveBoost = mapProfile === 'auto' ? 1.0 : clamp(0.45 + curvature * 0.85, 0.35, 2.2);
  const netConvex = clamp(convexity - concavity, -1, 1);

  // Smooth C2 spherical-meniscus profile: continuous from flat/domed interior to curved edge
  const edgeNorm = clamp((edgeRefractParam - 0.2) / 3.8, 0, 1);
  const kSoft = lerp(0.30, 0.06, edgeNorm);
  const slopeGain = (0.76 + 0.66 * edgeRefractParam + 0.18 * Math.pow(Math.max(0, edgeRefractParam - 1.5), 1.35)) * (1 - meltFactor * 0.12) * strengthGain * thicknessBoost;
  const domeCurvature = (0.12 + 0.28 * Math.pow(refractNorm, 1.35) + meltFactor * 0.24) * curveBoost;
  const edgeSnell = solveSnellSurfaceRefraction(slopeGain * 1.9, 0, ior, iorIncident, eqOpts);
  const edgeMaxRefract = Math.hypot(edgeSnell.rx, edgeSnell.ry) * (0.85 + 0.26 * edgeRefractParam);

  const testInside = (px, py) => {
    if (polyGroups.length > 1) {
      for (let gi = 0; gi < polyGroups.length; gi++) {
        if (pointInPolyEvenOddLocal(px, py, polyGroups[gi])) return true;
      }
      return false;
    }
    return pointInPolyEvenOddLocal(px, py, polys);
  };

  const evalSdfSample = (px, py) => {
    let signedDist = 0;
    let gx = 0;
    let gy = 0;

    if (segs.length > 0) {
      let bestDSq = Infinity;
      let bestD = Infinity;
      let closestX = px;
      let closestY = py;
      for (let si = 0; si < segs.length; si++) {
        const s = segs[si];
        if (px < s.minX - bestD || px > s.maxX + bestD || py < s.minY - bestD || py > s.maxY + bestD) continue;
        const t = clamp(((px - s.ax) * s.dx + (py - s.ay) * s.dy) / s.lenSq, 0, 1);
        const qx = s.ax + t * s.dx;
        const qy = s.ay + t * s.dy;
        const dSq = (px - qx) * (px - qx) + (py - qy) * (py - qy);
        if (dSq < bestDSq) {
          bestDSq = dSq;
          bestD = Math.sqrt(dSq);
          closestX = qx;
          closestY = qy;
        }
      }
      const rawD = bestD;
      const inside = testInside(px, py);
      signedDist = inside ? rawD : -rawD;
      const vx = px - closestX;
      const vy = py - closestY;
      const vLen = Math.hypot(vx, vy);
      if (vLen > 1e-4) {
        gx = inside ? vx / vLen : -vx / vLen;
        gy = inside ? vy / vLen : -vy / vLen;
      }
    } else {
      const qx = Math.abs(px - cx) - (halfW - rr);
      const qy = Math.abs(py - cy) - (halfH - rr);
      const ox = Math.max(qx, 0);
      const oy = Math.max(qy, 0);
      const outD = Math.hypot(ox, oy);
      const inD = Math.min(Math.max(qx, qy), 0);
      signedDist = -(outD + inD - rr);
      const sx = px >= cx ? -1 : 1;
      const sy = py >= cy ? -1 : 1;
      if (outD > 1e-4) {
        gx = (ox / outD) * sx;
        gy = (oy / outD) * sy;
      } else if (qx > qy) {
        gx = sx;
      } else {
        gy = sy;
      }
    }

    let sx = 0;
    let sy = 0;
    let meniscusH = 1.0;
    let thicknessNorm = 0.80;
    let outsideFade = 1;

    if (signedDist >= 0) {
      const u = clamp(signedDist / bevelW, 0, 1);
      const t = 1 - u;
      const dxC = (px - cx) / halfW;
      const dyC = (py - cy) / halfH;
      const asymBias = mapProfile === 'auto' ? 0 : asymmetry * 0.45 * dxC;
      const uBiased = clamp(u + asymBias * (1 - u), 0, 1);

      if (mapProfile === 'convex') {
        const uDeep = clamp(signedDist / Math.max(bevelW, minDim * 0.52), 0, 1);
        const td = 1 - uDeep;
        meniscusH = Math.sqrt(Math.max(0, 1 - td * td));
        thicknessNorm = 0.72 + 0.28 * meniscusH;
        const slope = (td / Math.sqrt(Math.max(0.05, 1 - td * td + 0.14))) * (1 - uDeep * uDeep * 0.35);
        sx += gx * slope * slopeGain * 0.92;
        sy += gy * slope * slopeGain * 0.92;
        sx -= dxC * domeCurvature * 1.45;
        sy -= dyC * domeCurvature * 1.45;
      } else if (mapProfile === 'concave') {
        const uDeep = clamp(signedDist / Math.max(bevelW, minDim * 0.52), 0, 1);
        const td = 1 - uDeep;
        meniscusH = clamp(1 - Math.sqrt(Math.max(0, 1 - td * td)) * 0.85, 0.08, 1);
        thicknessNorm = 0.72 + 0.28 * (1 - meniscusH);
        const slope = -(td / Math.sqrt(Math.max(0.05, 1 - td * td + 0.14)));
        sx += gx * slope * slopeGain * 0.95;
        sy += gy * slope * slopeGain * 0.95;
        sx += dxC * domeCurvature * 1.5;
        sy += dyC * domeCurvature * 1.5;
      } else if (mapProfile === 'bevel') {
        const bw = Math.max(8, bevelW * 0.78);
        const ub = clamp(signedDist / bw, 0, 1);
        meniscusH = ub;
        thicknessNorm = 0.75 + 0.25 * ub;
        if (ub < 1) {
          const edgeRamp = ub < 0.86 ? 1.0 : (1 - (ub - 0.86) / 0.14);
          const chamferSlope = edgeRamp * slopeGain * 1.22;
          sx += gx * chamferSlope;
          sy += gy * chamferSlope;
        }
      } else if (mapProfile === 'pillow') {
        const uP = clamp(signedDist / Math.max(bevelW, minDim * 0.48), 0, 1);
        const smooth = uP * uP * uP * (uP * (uP * 6 - 15) + 10);
        const deriv = 30 * uP * uP * (1 - uP) * (1 - uP);
        meniscusH = smooth;
        thicknessNorm = 0.74 + 0.26 * smooth;
        sx += gx * deriv * slopeGain * 0.62;
        sy += gy * deriv * slopeGain * 0.62;
        sx -= dxC * domeCurvature * (0.6 + 0.6 * Math.max(0, netConvex));
        sy -= dyC * domeCurvature * (0.6 + 0.6 * Math.max(0, netConvex));
      } else if (mapProfile === 'ripple') {
        const waveFreq = (Math.PI * 2) / Math.max(10, minDim * (0.19 - Math.min(0.08, bevel * 0.06)));
        const decay = Math.exp(-signedDist / Math.max(18, minDim * 0.42));
        const waveH = 0.5 + 0.5 * Math.sin(signedDist * waveFreq - 0.6);
        const waveSlope = Math.cos(signedDist * waveFreq - 0.6) * decay * 1.15;
        meniscusH = clamp(0.18 + (1 - t) * 0.42 + (waveH - 0.5) * 0.55 * decay, 0, 1);
        thicknessNorm = 0.78 + 0.22 * meniscusH;
        const rimSlope = t * (1 - u) * 0.65;
        sx += gx * (rimSlope + waveSlope) * slopeGain * 0.85;
        sy += gy * (rimSlope + waveSlope) * slopeGain * 0.85;
      } else if (mapProfile === 'flat') {
        const rimW = Math.max(5, bevelW * 0.32);
        const uf = clamp(signedDist / rimW, 0, 1);
        const tf = 1 - uf;
        meniscusH = uf >= 1 ? 1.0 : Math.sqrt(Math.max(0, 1 - tf * tf));
        thicknessNorm = 0.90 + 0.10 * meniscusH;
        if (tf > 1e-4) {
          const rimSlope = tf * tf * slopeGain * 0.55;
          sx += gx * rimSlope;
          sy += gy * rimSlope;
        }
      } else {
        // 'auto' — exact smooth C2 spherical meniscus (preserves full backward compatibility)
        const tb = 1 - uBiased;
        meniscusH = Math.sqrt(Math.max(0, 1 - tb * tb));
        thicknessNorm = 0.80 + 0.20 * meniscusH;
        if (tb > 1e-4) {
          const uEase = Math.pow(uBiased, 1.18);
          const c2Taper = uBiased >= 1 ? 0 : (1 - uEase * uEase * (3 - 2 * uEase));
          const arcSlope = tb / Math.sqrt(Math.max(0.01, 1 + kSoft - tb * tb));
          const bevelSlope = arcSlope * c2Taper * slopeGain;
          sx += gx * bevelSlope;
          sy += gy * bevelSlope;
        }
        sx -= dxC * domeCurvature * strengthGain;
        sy -= dyC * domeCurvature * strengthGain;
      }
    } else {
      meniscusH = 0;
      outsideFade = clamp(1 + signedDist / Math.max(2, bevelW * 0.16), 0, 1);
      const rimFalloff = Math.exp(signedDist / (bevelW * 0.14)) * 0.52 * outsideFade * strengthGain;
      const vx = gx * edgeMaxRefract * rimFalloff;
      const vy = gy * edgeMaxRefract * rimFalloff;
      const vLen = Math.hypot(vx, vy);
      if (vLen > 1e-5) {
        const smoothScale = (Math.tanh(vLen * 0.92) * 0.96) / vLen;
        return { signedDist, fx: vx * smoothScale, fy: vy * smoothScale, meniscusH: 0 };
      }
      return { signedDist, fx: 0, fy: 0, meniscusH: 0 };
    }

    const snell = solveSnellSurfaceRefraction(sx, sy, ior, iorIncident, eqOpts);
    // Physical Snell transmission smoothly moderated by optical thickness (no harsh grazing jump)
    const deflectGain = thicknessNorm * (0.86 + 0.18 * Math.min(2.5, edgeRefractParam));
    const vx = snell.rx * deflectGain;
    const vy = snell.ry * deflectGain;
    const vLen = Math.hypot(vx, vy);
    if (vLen > 1e-5) {
      const smoothScale = (Math.tanh(vLen * 0.92) * 0.96) / vLen;
      return { signedDist, fx: vx * smoothScale, fy: vy * smoothScale, meniscusH };
    }
    return { signedDist, fx: 0, fy: 0, meniscusH };
  };

  const stepX = w / gw;
  const stepY = h / gh;
  const rgba = new Uint8Array(gw * gh * 4);
  const edgeMask = new Uint8Array(gw * gh);
  for (let iy = 0; iy < gh; iy++) {
    const py = localBox.minY + ((iy + 0.5) / gh) * h;
    for (let ix = 0; ix < gw; ix++) {
      const px = localBox.minX + ((ix + 0.5) / gw) * w;
      const center = evalSdfSample(px, py);
      let fx = center.fx;
      let fy = center.fy;
      let mh = center.meniscusH;

      if (Math.abs(center.signedDist) < bevelW * 0.52) {
        const s1 = evalSdfSample(px - stepX * 0.25, py - stepY * 0.25);
        const s2 = evalSdfSample(px + stepX * 0.25, py - stepY * 0.25);
        const s3 = evalSdfSample(px - stepX * 0.25, py + stepY * 0.25);
        const s4 = evalSdfSample(px + stepX * 0.25, py + stepY * 0.25);
        fx = (center.fx + s1.fx + s2.fx + s3.fx + s4.fx) * 0.2;
        fy = (center.fy + s1.fy + s2.fy + s3.fy + s4.fy) * 0.2;
        mh = (center.meniscusH + s1.meniscusH + s2.meniscusH + s3.meniscusH + s4.meniscusH) * 0.2;
      }

      const pIdx = iy * gw + ix;
      const idx = pIdx * 4;
      rgba[idx] = Math.round(128 + clamp(fx, -1, 1) * 124);
      rgba[idx + 1] = Math.round(128 + clamp(fy, -1, 1) * 124);
      // Blue channel encodes smooth meniscus elevation (0 at rim -> 255 plateau) for GPU Fresnel & Beer-Lambert depth
      rgba[idx + 2] = Math.round(clamp(mh, 0, 1) * 255);
      rgba[idx + 3] = 255;

      // Normalized bevel proximity (0 in flat center, 255 on rim) for GPU shaders
      const rimProx = center.signedDist >= 0 ? clamp(1 - center.signedDist / Math.max(4, bevelW * 0.45), 0, 1) : 1;
      edgeMask[pIdx] = Math.round(rimProx * 255);
    }
  }

  const field = {
    width: gw,
    height: gh,
    rgba,
    edgeMask,
    cacheKey,
    bevelW,
    profile: mapProfile,
  };
  lruSet(lensNormalFieldCache, cacheKey, field);
  return field;
}

/**
 * Generates a curved 3D glass-lens normal-map PNG (`data:image/png;base64,...`) in `localBox`
 * encoding bevel & dome optical refraction gradients for `<feDisplacementMap>`.
 */
export function buildGlassLensNormalMapDataUrl(obj, doc, localBox, options = {}) {
  if (!obj || !localBox) return null;
  const { cacheKey } = buildLensNormalMapCacheMeta(obj, localBox, options, doc);
  const cachedUrl = lruGet(lensNormalMapCache, cacheKey);
  if (cachedUrl) {
    if (obj.id) lruSet(lastLensMapByObjId, obj.id, cachedUrl);
    return cachedUrl;
  }

  const field = buildGlassLensNormalField(obj, doc, localBox, options);
  if (!field) return null;

  const url = encodeRgbaToPngDataUrl(field.width, field.height, field.rgba);
  lruSet(lensNormalMapCache, cacheKey, url);
  if (obj.id) lruSet(lastLensMapByObjId, obj.id, url);
  return url;
}

/**
 * Computes SVG <filter> primitive specifications for the optical Liquid Glass backdrop & outer shadow.
 * Supports curved lens bevel refraction, organic liquid ripple, true RGB wavelength dispersion,
 * and high-luminance background light bloom/scatter.
 */
export function buildLiquidGlassFilterSpec(cfg, localBox, lowComplexity = false, options = {}) {
  const c = normalizeLiquidGlassConfig(cfg);
  const zoneMax = (c.heatZones || []).reduce((mx, z) => Math.max(mx, z.temp || 0), c.temperature ?? 20);
  const effectiveTempC = Number.isFinite(Number(options.effectiveTempC)) ? Number(options.effectiveTempC) : zoneMax;
  const thermal = computeGlassThermalState(effectiveTempC);
  const stdDev = Number(((c.blur + thermal.meltFactor * 6) * (lowComplexity ? 0.44 : 0.52)).toFixed(2));
  const refraction = c.refraction;
  const edgeRefract = clamp(c.edgeRefraction ?? 1.45, 0.2, 4.0);
  const ior = clamp((c.ior ?? 1.52) + thermal.thermoOpticDeltaN, 0.0, 8.0);
  const iorIncident = clamp(c.iorIncident ?? 1.0, 0.0, 8.0);
  const eqOpts = {
    n1: iorIncident,
    snellThetaDeg: c.snellThetaDeg ?? 44,
    mode: c.snellMode || 'snell',
    gainScale: c.snellGainScale ?? 1.0,
    fresnelPower: c.fresnelPower ?? 5.0,
    tirStrength: c.tirStrength ?? 1.0,
  };
  const snellGain = computeSnellGain(ior, iorIncident, eqOpts);
  const lensScale = Number(computeHarmonicLensScale(refraction, ior, edgeRefract, eqOpts).toFixed(2));
  const absLensScale = Math.abs(lensScale);
  const minDim = Math.max(40, Math.min(localBox.width, localBox.height));
  const baseFreq = Number(clamp(2.4 / minDim, 0.004, 0.026).toFixed(4));
  const dispPad = lowComplexity ? 0 : Math.min(64, (computeHarmonicDispersion(c.dispersion) + (c.cauchyB || 0) * 6) * 42);
  const thermalPad = lowComplexity ? 0 : thermal.convectionScale * 1.4;
  const margin = Math.min(520, Math.ceil(c.blur * 1.8 + Math.max(refraction * 1.4, (absLensScale + dispPad) * 1.15) + thermalPad + 36));

  const fx = Number((localBox.minX - margin).toFixed(2));
  const fy = Number((localBox.minY - margin).toFixed(2));
  const fw = Number((localBox.width + margin * 2).toFixed(2));
  const fh = Number((localBox.height + margin * 2).toFixed(2));

  const primitives = [];
  let lastResult = 'SourceGraphic';
  const hasRefractionPass = refraction > 0.2 && Math.abs(ior - iorIncident) > 0.005;
  const preBlur = hasRefractionPass ? Number((stdDev * 0.85).toFixed(2)) : stdDev;

  const pixPx = Math.round(clamp(c.pixelate ?? 0, 0, 64));
  const pixOp = clamp(c.pixelateOpacity ?? 1.0, 0, 1);
  if (pixPx >= 2 && pixOp > 0.01 && !lowComplexity) {
    const cell = Math.max(2, pixPx);
    const half = Math.max(1, Math.floor(cell / 2));
    const dilateR = Math.max(1, Math.ceil(cell / 2));
    primitives.push({
      tag: 'feFlood',
      attrs: { x: half, y: half, width: 1, height: 1, 'flood-color': '#000000', 'flood-opacity': 1, result: 'lg_pix_dot' },
    });
    primitives.push({
      tag: 'feComposite',
      attrs: { in: 'lg_pix_dot', in2: 'lg_pix_dot', operator: 'over', x: 0, y: 0, width: cell, height: cell, result: 'lg_pix_cell' },
    });
    primitives.push({
      tag: 'feTile',
      attrs: { in: 'lg_pix_cell', result: 'lg_pix_grid' },
    });
    primitives.push({
      tag: 'feComposite',
      attrs: { in: lastResult, in2: 'lg_pix_grid', operator: 'in', result: 'lg_pix_sampled' },
    });
    primitives.push({
      tag: 'feMorphology',
      attrs: { in: 'lg_pix_sampled', operator: 'dilate', radius: dilateR, result: 'lg_pix_blocks' },
    });
    if (pixOp < 0.99) {
      primitives.push({
        tag: 'feComposite',
        attrs: {
          in: 'lg_pix_blocks',
          in2: lastResult,
          operator: 'arithmetic',
          k1: 0,
          k2: Number(pixOp.toFixed(3)),
          k3: Number((1 - pixOp).toFixed(3)),
          k4: 0,
          result: 'lg_pix_out',
        },
      });
      lastResult = 'lg_pix_out';
    } else {
      lastResult = 'lg_pix_blocks';
    }
  }

  if (preBlur > 0.05) {
    primitives.push({
      tag: 'feGaussianBlur',
      attrs: {
        in: lastResult,
        stdDeviation: preBlur,
        edgeMode: 'duplicate',
        result: 'lg_blur',
      },
    });
    lastResult = 'lg_blur';
  }

  if (Math.abs(c.saturation - 1) > 0.01) {
    primitives.push({
      tag: 'feColorMatrix',
      attrs: {
        in: lastResult,
        type: 'saturate',
        values: Number(c.saturation.toFixed(3)),
        result: 'lg_sat',
      },
    });
    lastResult = 'lg_sat';
  }

  if (Math.abs(c.brightness - 1) > 0.01) {
    const slope = Number(c.brightness.toFixed(3));
    primitives.push({
      tag: 'feComponentTransfer',
      attrs: { in: lastResult, result: 'lg_bright' },
      children: [
        { tag: 'feFuncR', attrs: { type: 'linear', slope } },
        { tag: 'feFuncG', attrs: { type: 'linear', slope } },
        { tag: 'feFuncB', attrs: { type: 'linear', slope } },
      ],
    });
    lastResult = 'lg_bright';
  }

  // Optical Refraction: curved Snell bevel/dome normal map + organic liquid ripple + Cauchy RGB dispersion
  if (hasRefractionPass) {
    const lensMapUrl = typeof options.lensMapDataUrl === 'string' && options.lensMapDataUrl ? options.lensMapDataUrl : null;
    const rNorm = clamp(refraction / 50, 0, 1);
    // Keep curved Snell meniscus clean & harmonic at normal values; organic liquid wave emerges when exaggerated
    const rippleFactor = lensMapUrl ? (0.04 + 0.20 * Math.pow(rNorm, 1.8)) : 1.0;
    const rippleScale = lowComplexity ? 0 : Number((refraction * snellGain * rippleFactor).toFixed(2));
    const doChromatic = !lowComplexity && c.dispersion > 0.02 && refraction >= 1.5;

    if (lensMapUrl) {
      const smoothStd = Number(clamp(minDim * 0.0055, 0.85, 1.85).toFixed(2));
      primitives.push({
        tag: 'feFlood',
        attrs: {
          'flood-color': '#808080',
          'flood-opacity': 1,
          result: 'lg_lens_neutral',
        },
      });
      primitives.push({
        tag: 'feImage',
        attrs: {
          href: lensMapUrl,
          x: Number(localBox.minX.toFixed(2)),
          y: Number(localBox.minY.toFixed(2)),
          width: Number(localBox.width.toFixed(2)),
          height: Number(localBox.height.toFixed(2)),
          preserveAspectRatio: 'none',
          result: 'lg_lens_map',
        },
      });
      primitives.push({
        tag: 'feComposite',
        attrs: {
          in: 'lg_lens_map',
          in2: 'lg_lens_neutral',
          operator: 'over',
          result: 'lg_lens_padded',
        },
      });
      primitives.push({
        tag: 'feGaussianBlur',
        attrs: {
          in: 'lg_lens_padded',
          stdDeviation: smoothStd,
          edgeMode: 'duplicate',
          result: 'lg_lens_smooth',
        },
      });
    }

    if (rippleScale > 0.15) {
      primitives.push({
        tag: 'feTurbulence',
        attrs: {
          type: 'fractalNoise',
          baseFrequency: baseFreq,
          numOctaves: lensMapUrl ? 1 : 2,
          seed: 7,
          result: 'lg_ripple',
        },
      });
    }

    const dispMapId = lensMapUrl ? 'lg_lens_smooth' : (rippleScale > 0.15 ? 'lg_ripple' : null);
    const primaryScale = lensMapUrl ? lensScale : rippleScale;

    if (dispMapId && doChromatic) {
      // Snell + Cauchy wavelength dispersion (n(lambda) = ior + B/lambda^2: blue/violet bend strictly further than red)
      const dispEase = computeHarmonicDispersion(c.dispersion);
      const cauchyB = clamp(c.cauchyB ?? 0, 0, 0.25);
      const absPrimary = Math.abs(primaryScale);
      const signPrimary = primaryScale < 0 ? -1 : 1;
      const baseDeltaN = clamp(dispEase * Math.max(0.08, Math.abs(ior - iorIncident)) * 0.24, 0.015, 0.78);
      const cDeltaR = cauchyB > 0 ? cauchyB * (1 / (0.65 * 0.65) - 1 / (0.55 * 0.55)) : 0; // negative
      const cDeltaB = cauchyB > 0 ? cauchyB * (1 / (0.45 * 0.45) - 1 / (0.55 * 0.55)) : 0; // positive
      const nR = Math.max(0.05, ior - baseDeltaN * 0.50 + cDeltaR * 1.45);
      const nB = Math.min(8.0, ior + baseDeltaN * 0.86 + cDeltaB * 1.45);
      const sfG = Math.max(1e-4, Math.abs(computeSnellDeviation(ior, iorIncident, (eqOpts.snellThetaDeg * Math.PI) / 180, eqOpts)));
      const cauchyRatioR = Math.abs(computeSnellDeviation(nR, iorIncident, (eqOpts.snellThetaDeg * Math.PI) / 180, eqOpts)) / sfG;
      const cauchyRatioB = Math.abs(computeSnellDeviation(nB, iorIncident, (eqOpts.snellThetaDeg * Math.PI) / 180, eqOpts)) / sfG;
      const effDisp = dispEase + cauchyB * 4.2;
      const spread = clamp(absPrimary * effDisp * (0.34 + 0.10 * edgeRefract), 1.6, 76);
      const rawRedShift = Math.max(spread * 0.68, absPrimary * Math.max(0, 1 - cauchyRatioR) + spread * 0.30);
      const rawBlueShift = Math.max(rawRedShift * 1.42, absPrimary * Math.max(0, cauchyRatioB - 1) + spread * 0.60);
      const scaleG = Number((absPrimary * signPrimary).toFixed(2));
      const scaleR = Number((Math.max(0.05, absPrimary - rawRedShift) * signPrimary).toFixed(2));
      const scaleB = Number(((absPrimary + Math.max(rawBlueShift, (absPrimary - Math.abs(scaleR)) * 1.35)) * signPrimary).toFixed(2));
      const useMultiLineSvg = !lowComplexity && (c.dispersionLines ?? 15) >= 5;

      // Primary R/G/B anchor passes (preserved for exact Cauchy ordering parity)
      const rW = useMultiLineSvg ? 0.54 : 1.0;
      const gW = useMultiLineSvg ? 0.48 : 1.0;
      const bW = useMultiLineSvg ? 0.52 : 1.0;

      primitives.push({
        tag: 'feDisplacementMap',
        attrs: { in: lastResult, in2: dispMapId, scale: scaleG, xChannelSelector: 'R', yChannelSelector: 'G', result: 'lg_disp_g_full' },
      });
      primitives.push({
        tag: 'feColorMatrix',
        attrs: { in: 'lg_disp_g_full', type: 'matrix', values: `0 0 0 0 0  0 ${gW} 0 0 0  0 0 0 0 0  0 0 0 1 0`, result: 'lg_ch_g' },
      });

      primitives.push({
        tag: 'feDisplacementMap',
        attrs: { in: lastResult, in2: dispMapId, scale: scaleR, xChannelSelector: 'R', yChannelSelector: 'G', result: 'lg_disp_r_full' },
      });
      primitives.push({
        tag: 'feColorMatrix',
        attrs: { in: 'lg_disp_r_full', type: 'matrix', values: `${rW} 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0`, result: 'lg_ch_r' },
      });

      primitives.push({
        tag: 'feDisplacementMap',
        attrs: { in: lastResult, in2: dispMapId, scale: scaleB, xChannelSelector: 'R', yChannelSelector: 'G', result: 'lg_disp_b_full' },
      });
      primitives.push({
        tag: 'feColorMatrix',
        attrs: { in: 'lg_disp_b_full', type: 'matrix', values: `0 0 0 0 0  0 0 0 0 0  0 0 ${bW} 0 0  0 0 0 1 0`, result: 'lg_ch_b' },
      });

      primitives.push({
        tag: 'feBlend',
        attrs: { in: 'lg_ch_r', in2: 'lg_ch_g', mode: 'screen', result: 'lg_ch_rg' },
      });
      primitives.push({
        tag: 'feBlend',
        attrs: { in: 'lg_ch_rg', in2: 'lg_ch_b', mode: 'screen', result: 'lg_ch_rgb' },
      });

      let blendResult = 'lg_ch_rgb';
      if (useMultiLineSvg) {
        // 4 additional refracted spectral lines: Orange, Yellow, Cyan, Violet (7 total crisp bands in SVG)
        const extraBands = [
          { id: 'o', scale: Number((scaleR + (scaleG - scaleR) * 0.36).toFixed(2)), m: '0.32 0 0 0 0  0.14 0.14 0 0 0  0 0 0 0 0  0 0 0 1 0' },
          { id: 'y', scale: Number((scaleR + (scaleG - scaleR) * 0.68).toFixed(2)), m: '0.26 0 0 0 0  0.26 0.24 0 0 0  0 0 0 0 0  0 0 0 1 0' },
          { id: 'c', scale: Number((scaleG + (scaleB - scaleG) * 0.45).toFixed(2)), m: '0 0 0 0 0  0 0.24 0.24 0 0  0 0.26 0.26 0 0  0 0 0 1 0' },
          { id: 'v', scale: Number((scaleB + (scaleB - scaleG) * 0.34).toFixed(2)), m: '0.20 0 0 0 0  0 0 0 0 0  0 0 0.34 0 0  0 0 0 1 0' },
        ];
        for (const band of extraBands) {
          const dispId = `lg_disp_${band.id}_full`;
          const chId = `lg_ch_${band.id}`;
          const nextBlend = `lg_ch_mix_${band.id}`;
          primitives.push({
            tag: 'feDisplacementMap',
            attrs: { in: lastResult, in2: dispMapId, scale: band.scale, xChannelSelector: 'R', yChannelSelector: 'G', result: dispId },
          });
          primitives.push({
            tag: 'feColorMatrix',
            attrs: { in: dispId, type: 'matrix', values: band.m, result: chId },
          });
          primitives.push({
            tag: 'feBlend',
            attrs: { in: blendResult, in2: chId, mode: 'screen', result: nextBlend },
          });
          blendResult = nextBlend;
        }
      }

      primitives.push({
        tag: 'feComposite',
        attrs: { in: blendResult, in2: 'lg_disp_g_full', operator: 'in', result: 'lg_disp_primary' },
      });
      lastResult = 'lg_disp_primary';
    } else if (dispMapId) {
      primitives.push({
        tag: 'feDisplacementMap',
        attrs: {
          in: lastResult,
          in2: dispMapId,
          scale: Number(primaryScale.toFixed(2)),
          xChannelSelector: 'R',
          yChannelSelector: 'G',
          result: 'lg_disp_primary',
        },
      });
      lastResult = 'lg_disp_primary';
    }

    if (lensMapUrl && rippleScale > 0.15) {
      primitives.push({
        tag: 'feDisplacementMap',
        attrs: {
          in: lastResult,
          in2: 'lg_ripple',
          scale: rippleScale,
          xChannelSelector: 'R',
          yChannelSelector: 'G',
          result: 'lg_disp',
        },
      });
      lastResult = 'lg_disp';
    }
  }

  // Refracted Background Light Scatter & Internal Optical Bloom
  if (!lowComplexity && c.lightRefraction > 0.02) {
    const bloomStd = Number(clamp(7 + c.blur * 0.38 + c.lightRefraction * 4.5, 6, 22).toFixed(2));
    const bloomGain = Number(clamp(c.lightRefraction * (0.42 + c.refraction * 0.011), 0.04, 1.05).toFixed(3));
    primitives.push({
      tag: 'feComponentTransfer',
      attrs: { in: lastResult, result: 'lg_bloom_thresh' },
      children: [
        { tag: 'feFuncR', attrs: { type: 'table', tableValues: '0 0 0 0.05 0.26 0.68 1' } },
        { tag: 'feFuncG', attrs: { type: 'table', tableValues: '0 0 0 0.05 0.26 0.68 1' } },
        { tag: 'feFuncB', attrs: { type: 'table', tableValues: '0 0 0 0.05 0.26 0.68 1' } },
      ],
    });
    primitives.push({
      tag: 'feGaussianBlur',
      attrs: {
        in: 'lg_bloom_thresh',
        stdDeviation: bloomStd,
        edgeMode: 'duplicate',
        result: 'lg_bloom_blur',
      },
    });
    primitives.push({
      tag: 'feComponentTransfer',
      attrs: { in: 'lg_bloom_blur', result: 'lg_bloom_scaled' },
      children: [
        { tag: 'feFuncR', attrs: { type: 'linear', slope: bloomGain } },
        { tag: 'feFuncG', attrs: { type: 'linear', slope: bloomGain } },
        { tag: 'feFuncB', attrs: { type: 'linear', slope: bloomGain } },
      ],
    });
    primitives.push({
      tag: 'feBlend',
      attrs: { in: lastResult, in2: 'lg_bloom_scaled', mode: 'screen', result: 'lg_lit_bloom' },
    });
    lastResult = 'lg_lit_bloom';
  }

  if (c.frostGrain > 0.01 && !lowComplexity) {
    const grainScale = Number((c.frostGrain * 26).toFixed(2));
    primitives.push({
      tag: 'feTurbulence',
      attrs: {
        type: 'fractalNoise',
        baseFrequency: '0.68',
        numOctaves: 1,
        seed: 19,
        result: 'lg_grain_noise',
      },
    });
    primitives.push({
      tag: 'feDisplacementMap',
      attrs: {
        in: lastResult,
        in2: 'lg_grain_noise',
        scale: grainScale,
        xChannelSelector: 'R',
        yChannelSelector: 'B',
        result: 'lg_grain',
      },
    });
    lastResult = 'lg_grain';
  }

  // Convective thermal air shimmer & viscous melt ripple for heated glass (320..3000 °C)
  if (!lowComplexity && thermal.convectionScale > 0.15) {
    const heatFreq = Number(clamp(4.8 / minDim, 0.01, 0.048).toFixed(4));
    primitives.push({
      tag: 'feTurbulence',
      attrs: {
        type: 'turbulence',
        baseFrequency: `${heatFreq} ${Number((heatFreq * 0.65).toFixed(4))}`,
        numOctaves: 2,
        seed: 41,
        result: 'lg_heat_plume',
      },
    });
    primitives.push({
      tag: 'feDisplacementMap',
      attrs: {
        in: lastResult,
        in2: 'lg_heat_plume',
        scale: thermal.convectionScale,
        xChannelSelector: 'R',
        yChannelSelector: 'G',
        result: 'lg_heat_shimmer',
      },
    });
    lastResult = 'lg_heat_shimmer';
  }

  // Fallback no-op if all sliders are zeroed so <filter> remains valid
  if (primitives.length === 0) {
    primitives.push({
      tag: 'feOffset',
      attrs: { in: 'SourceGraphic', dx: 0, dy: 0, result: 'lg_noop' },
    });
  }

  return {
    filterAttrs: {
      filterUnits: 'userSpaceOnUse',
      x: fx,
      y: fy,
      width: fw,
      height: fh,
      'color-interpolation-filters': 'sRGB',
    },
    primitives,
    worldPadBounds: { x: fx - 40, y: fy - 40, width: fw + 80, height: fh + 80 },
    margin,
  };
}

export function computeSpecularGradientEndpoints(angleDeg = -42) {
  const rad = ((angleDeg || 0) * Math.PI) / 180;
  const cx = 50;
  const cy = 50;
  const dx = 50 * Math.cos(rad);
  const dy = 50 * Math.sin(rad);
  return {
    x1: `${Number((cx - dx).toFixed(1))}%`,
    y1: `${Number((cy - dy).toFixed(1))}%`,
    x2: `${Number((cx + dx).toFixed(1))}%`,
    y2: `${Number((cy + dy).toFixed(1))}%`,
  };
}

// =========================================================================
// Analytical Background Light & Luminous Object Refraction Solver
// Computes refracted transmission lobes & opposite-rim caustic focus arcs
// =========================================================================

function colorMetrics(rawColor, doc) {
  if (!rawColor || rawColor === 'none') return null;
  let hexStr = rawColor;
  if (typeof hexStr === 'string' && hexStr.startsWith('var:')) {
    const vid = hexStr.slice(4);
    const v = (doc?.variables || []).find((x) => x.id === vid);
    if (v?.value) hexStr = v.value;
  }
  const rgba = parseColorString(hexStr);
  if (!rgba || rgba.a <= 0.02) return null;
  const r = rgba.r / 255;
  const g = rgba.g / 255;
  const b = rgba.b / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const sat = max > 1e-4 ? (max - min) / max : 0;
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const hex = formatHex({ r: rgba.r, g: rgba.g, b: rgba.b, a: 1 }, { includeHash: true });
  return { hex, lum, sat, alpha: rgba.a, r: rgba.r, g: rgba.g, b: rgba.b };
}

function extractLuminousSignature(obj, doc) {
  if (!obj || !obj.visible || obj.kind === 'light') return null;
  const objOp = clamp(obj.opacity ?? 1, 0, 1);
  if (objOp <= 0.05) return null;

  let bestColor = null;
  let bestLuminosity = 0;

  const consider = (raw, weight = 1) => {
    const m = colorMetrics(raw, doc);
    if (!m) return;
    // Vivid saturated hues or bright fills act as colored luminous emitters
    const score = clamp((m.lum * 0.82 + m.sat * 0.42 - 0.14) * m.alpha * weight, 0, 1.4);
    if (score > bestLuminosity) {
      bestLuminosity = score;
      bestColor = m;
    }
  };

  if (obj.kind === 'shape' || obj.kind === 'path') {
    const fill = obj.fill;
    const fillOp = fill?.opacity ?? 1;
    if (fill?.type === 'solid') {
      consider(obj.bindings?.fillColorVarId ? `var:${obj.bindings.fillColorVarId}` : fill.color, fillOp);
    } else if ((fill?.type === 'linear' || fill?.type === 'radial') && Array.isArray(fill.gradientStops)) {
      fill.gradientStops.forEach((st) => consider(st.color, fillOp * (st.opacity ?? 1) * 1.1));
    }
    if ((obj.stroke?.width || 0) > 0) {
      const swBoost = clamp(0.65 + (obj.stroke.width || 0) / 14, 0.65, 1.35);
      consider(obj.bindings?.strokeColorVarId ? `var:${obj.bindings.strokeColorVarId}` : obj.stroke.color, (obj.stroke.opacity ?? 1) * swBoost);
    }
    if (hasActiveLiquidGlass(obj)) {
      const lg = normalizeLiquidGlassConfig(obj.liquidGlass);
      consider(lg.edgeColor, lg.edgeOpacity * 0.6);
      const peakT = (lg.heatZones || []).reduce((mx, z) => Math.max(mx, z.temp || 0), lg.temperature ?? 20);
      if (peakT >= 525) {
        const th = computeGlassThermalState(peakT);
        consider(th.coreHex, 0.75 + th.glowIntensity * 0.85);
      }
    }
  } else if (obj.kind === 'text' && obj.text) {
    if (obj.text.fillMode === 'gradient' && Array.isArray(obj.text.gradientStops)) {
      obj.text.gradientStops.forEach((st) => consider(st.color, 1.05));
    } else {
      consider(obj.text.color, 1.0);
    }
  }

  // Drop-shadow / outer glow with bright color strongly boosts object's optical radiance
  const ds = obj.effects?.dropShadow;
  if (ds?.enabled && ds.color) {
    const glowM = colorMetrics(ds.color, doc);
    if (glowM && glowM.lum > 0.25) {
      const glowScore = clamp((glowM.lum * 0.8 + glowM.sat * 0.45) * (ds.opacity ?? 0.6) * clamp((ds.blur || 0) / 18, 0.5, 1.4), 0, 1.5);
      if (glowScore > bestLuminosity) {
        bestLuminosity = glowScore;
        bestColor = glowM;
      }
    }
  }

  if (!bestColor || bestLuminosity <= 0.08) return null;
  return {
    hex: bestColor.hex,
    rgb: { r: bestColor.r, g: bestColor.g, b: bestColor.b },
    luminosity: clamp(bestLuminosity * objOp, 0, 1.35),
  };
}

function mixHexColors(hexA, hexB, t) {
  const a = parseColorString(hexA) || { r: 255, g: 255, b: 255 };
  const b = parseColorString(hexB) || { r: 255, g: 255, b: 255 };
  const k = clamp(t, 0, 1);
  return formatHex({
    r: Math.round(a.r + (b.r - a.r) * k),
    g: Math.round(a.g + (b.g - a.g) * k),
    b: Math.round(a.b + (b.b - a.b) * k),
    a: 255,
  }, { includeHash: true });
}

/**
 * Computes analytical refracted light transmission lobes & opposite-rim caustic focus arcs
 * inside `glassObj` from background luminous objects and 2D lights.
 */
export function computeRefractedBackgroundLights(glassObj, doc, options = {}) {
  if (!glassObj || !doc || !hasActiveLiquidGlass(glassObj)) {
    return { sources: [], lobes: [], causticArcs: [] };
  }
  const cfg = normalizeLiquidGlassConfig(glassObj.liquidGlass);
  const lightGain = clamp(cfg.lightRefraction ?? 0.85, 0, 2.5);
  if (lightGain <= 0.02) {
    return { sources: [], lobes: [], causticArcs: [] };
  }

  const rootOffsetX = options.rootOffsetX || 0;
  const rootOffsetY = options.rootOffsetY || 0;
  const localBox = options.localBox || computeObjectLocalTightBox(glassObj, doc);
  const worldMat = options.worldMat || computeCumulativeWorldMatrix(glassObj, doc, rootOffsetX, rootOffsetY);
  const invWorldMat = options.invWorldMat || invertAffineMatrix(worldMat);

  const localCx = (localBox.minX + localBox.maxX) * 0.5;
  const localCy = (localBox.minY + localBox.maxY) * 0.5;
  const halfW = Math.max(8, localBox.width * 0.5);
  const halfH = Math.max(8, localBox.height * 0.5);
  const localRadius = Math.hypot(halfW, halfH);

  const glassWorldAabb = computeObjectWorldAabb(glassObj, doc, rootOffsetX, rootOffsetY, 0);
  const glassWorldCx = (glassWorldAabb.minX + glassWorldAabb.maxX) * 0.5;
  const glassWorldCy = (glassWorldAabb.minY + glassWorldAabb.maxY) * 0.5;
  const glassWorldR = Math.max(16, Math.hypot(glassWorldAabb.width, glassWorldAabb.height) * 0.5);

  const candidates = [];
  const priorIds = options.priorObjectIds instanceof Set
    ? options.priorObjectIds
    : new Set((options.lgBackdrop?.priorEntries || []).map((e) => String(e.nodeId || '').replace(/^sc_obj_/, '')));

  // Collect ordered artboard lights + objects so any doc layout works cleanly in unit tests & runtime
  const layerMap = new Map((doc.layers || []).map((l) => [l.id, l]));
  const orderedIds = [];
  let glassPaintIdx = Infinity;
  const visitL = (layer) => {
    if (!layer || layer.visible === false) return;
    (layer.objectIds || []).forEach((oid) => {
      if (oid === glassObj.id) glassPaintIdx = orderedIds.length;
      orderedIds.push(oid);
    });
    (layer.childLayerIds || []).forEach((cid) => visitL(layerMap.get(cid)));
  };
  (doc.layers || []).filter((l) => !l.parentLayerId).forEach(visitL);

  const boundHostSet = new Set();
  Object.values(doc.objects || {}).forEach((o) => {
    if (o?.kind === 'light' && o.visible !== false && o.light?.hostObjectId) {
      boundHostSet.add(o.light.hostObjectId);
    }
  });

  // 1. Evaluate 2D lights (`kind === 'light'`) in the same artboard
  const idxMap = new Map(orderedIds.map((id, i) => [id, i]));
  Object.values(doc.objects || {}).forEach((o) => {
    if (!o || o.kind !== 'light' || o.visible === false) return;
    if (glassObj.artboardId && o.artboardId && o.artboardId !== glassObj.artboardId) return;
    const lt = o.light || {};
    const radius = Math.max(24, Number(lt.radius) || 260);
    const lx = (o.transform?.x || 0) + (o.transform?.width || 0) * 0.5 - rootOffsetX;
    const ly = (o.transform?.y || 0) + (o.transform?.height || 0) * 0.5 - rootOffsetY;

    let srcX = lx;
    let srcY = ly;
    let srcHex = lt.color || '#FFE6B8';
    const hostObj = lt.hostObjectId ? doc.objects?.[lt.hostObjectId] : null;
    if (hostObj && hostObj.visible) {
      const hBox = computeObjectWorldAabb(hostObj, doc, rootOffsetX, rootOffsetY, 0);
      srcX = (hBox.minX + hBox.maxX) * 0.5;
      srcY = (hBox.minY + hBox.maxY) * 0.5;
      if (lt.emitterSyncColor !== false) {
        const sig = extractLuminousSignature(hostObj, doc);
        if (sig?.hex) srcHex = sig.hex;
      }
    }

    const d = Math.hypot(glassWorldCx - srcX, glassWorldCy - srcY);
    if (d > Math.max(radius * 5, 2000) + glassWorldR * 3) return;

    // Respect spotlight cone if spot/directional
    const isSpot = hostObj ? lt.emitterMode === 'directional' : lt.emitterType === 'spot';
    let coneAtten = 1;
    if (isSpot && d > 4) {
      const dirRad = ((lt.angle || 0) * Math.PI) / 180;
      const halfCone = (clamp(lt.coneAngle ?? 58, 8, 172) * 0.5 * Math.PI) / 180 + 0.25;
      const angToGlass = Math.atan2(glassWorldCy - srcY, glassWorldCx - srcX);
      let diff = ((angToGlass - dirRad + Math.PI) % (Math.PI * 2)) - Math.PI;
      if (diff < -Math.PI) diff += Math.PI * 2;
      const absDiff = Math.abs(diff);
      if (absDiff > halfCone + Math.atan2(glassWorldR, d) + 0.35) return;
      coneAtten = clamp(1 - (absDiff / (halfCone + 0.45)) * 0.45, 0.18, 1);
    }

    const lightIdx = hostObj ? (idxMap.get(hostObj.id) ?? idxMap.get(o.id) ?? -1) : (idxMap.get(o.id) ?? -1);
    const isBehind = glassPaintIdx === Infinity || (lightIdx >= 0 && lightIdx < glassPaintIdx);
    const zBoost = isBehind ? 1.25 : 0.72;
    const distAtten = clamp(1 / (1 + (d / Math.max(80, radius)) * 0.55), 0.06, 1);
    const nitsGain = clamp(Math.pow((lt.luminanceCdM2 ?? 1000) / 1000, 0.36), 0.45, 1.85);
    const intensityNorm = clamp(((lt.intensity ?? 110) / 100) * (lt.opacity ?? 1), 0.05, 2.2);
    const power = clamp(distAtten * coneAtten * nitsGain * intensityNorm * zBoost * lightGain, 0, 1.65);

    if (power > 0.06) {
      candidates.push({
        id: o.id,
        kind: 'light',
        worldX: srcX,
        worldY: srcY,
        colorHex: srcHex,
        power,
        isBehind,
      });
    }
  });

  // 2. Evaluate luminous background objects behind `glassObj`
  for (let i = 0; i < orderedIds.length; i++) {
    const oid = orderedIds[i];
    if (oid === glassObj.id) break;
    if (boundHostSet.has(oid)) continue; // already accounted for by its bound 2D light emitter
    const o = doc.objects?.[oid];
    if (!o || o.parentId !== null || !o.visible || o.kind === 'light') continue;
    if (glassObj.artboardId && o.artboardId && o.artboardId !== glassObj.artboardId) continue;
    if (priorIds.size > 0 && !priorIds.has(oid) && glassPaintIdx === Infinity) continue;

    const sig = extractLuminousSignature(o, doc);
    if (!sig) continue;

    const oBox = computeObjectWorldAabb(o, doc, rootOffsetX, rootOffsetY, 0);
    const reachMargin = clamp(Math.max(oBox.width, oBox.height) * 0.85 + 36, 40, 180);
    if (!aabbOverlaps(glassWorldAabb, oBox, reachMargin)) continue;

    const ox = (oBox.minX + oBox.maxX) * 0.5;
    const oy = (oBox.minY + oBox.maxY) * 0.5;
    const d = Math.hypot(glassWorldCx - ox, glassWorldCy - oy);
    const maxD = glassWorldR + Math.hypot(oBox.width, oBox.height) * 0.5 + reachMargin;
    const overlapDist = clamp(1 - Math.max(0, d - glassWorldR * 0.35) / Math.max(24, maxD), 0.1, 1);
    const power = clamp(sig.luminosity * overlapDist * 0.92 * lightGain, 0, 1.35);

    if (power > 0.08) {
      candidates.push({
        id: o.id,
        kind: 'object',
        worldX: ox,
        worldY: oy,
        colorHex: sig.hex,
        power,
        isBehind: true,
      });
    }
  }

  if (candidates.length === 0) {
    return { sources: [], lobes: [], causticArcs: [] };
  }

  candidates.sort((a, b) => b.power - a.power);
  const topSources = candidates.slice(0, 4);

  const refractRatio = clamp(cfg.refraction / 50, 0, 1.6);
  const dispNorm = clamp(cfg.dispersion, 0, 2.5);
  const lobes = [];
  const causticArcs = [];

  for (const src of topSources) {
    const localSrc = applyAffineToPoint(invWorldMat, { x: src.worldX, y: src.worldY });
    const dx = localCx - localSrc.x;
    const dy = localCy - localSrc.y;
    const dLocal = Math.hypot(dx, dy);

    // Direction vector pointing FROM background light THROUGH glass center toward the far rim
    let dirX = 0.707;
    let dirY = 0.707;
    if (dLocal > 1.5) {
      dirX = dx / dLocal;
      dirY = dy / dLocal;
    }

    // Exact 3D oblique Snell's Law (n1*sin(thetaI) = n2*sin(thetaT)) + unpolarized Fresnel equations + Beer-Lambert volume attenuation
    const zSep = Math.max(24, localRadius * 0.68);
    const cosIncidence = clamp(zSep / Math.hypot(dLocal, zSep), 0.18, 1);
    const sinIncidence = Math.sqrt(Math.max(0, 1 - cosIncidence * cosIncidence));
    const ior = clamp(cfg.ior ?? 1.52, 0.0, 8.0);
    const safeIor = Math.max(0.05, ior);
    const thetaI = Math.acos(cosIncidence);
    const thetaT = Math.asin(clamp(sinIncidence / safeIor, 0, 0.999));
    const cosT = Math.cos(thetaT);
    const snellDeflect = 2 * Math.abs(thetaI - thetaT);
    const snellBendGain = clamp(snellDeflect / 0.44, 0, 2.8);

    const rsDen = cosIncidence + safeIor * cosT;
    const rpDen = safeIor * cosIncidence + cosT;
    const rs = rsDen > 1e-6 ? Math.pow((cosIncidence - safeIor * cosT) / rsDen, 2) : 0;
    const rp = rpDen > 1e-6 ? Math.pow((safeIor * cosIncidence - cosT) / rpDen, 2) : 0;
    const fresnelReflect = clamp(0.5 * (rs + rp), 0, 1);
    const fresnelTransmit = clamp(1 - fresnelReflect, 0.18, 1.0);
    const edgeFocusGain = clamp(0.76 + 0.18 * (cfg.edgeRefraction ?? 1.45), 0.68, 1.65) * (0.58 + 0.52 * snellBendGain);

    const pathLength = Math.max(8, Math.min(halfW, halfH) * 1.6);
    const absCoeff = 0.008 * cfg.blur + 0.30 * cfg.frostGrain + 0.42 * cfg.tintOpacity;
    const beerAttenuation = Math.exp(-absCoeff * (pathLength / 32));
    const transmissionFactor = clamp(fresnelTransmit * beerAttenuation * lightGain, 0.04, 2.0);
    const pNorm = clamp(src.power * transmissionFactor, 0.04, 1.55);

    const whiteBlend = mixHexColors(src.colorHex, '#FFFFFF', 0.44);
    const tintMixed = cfg.tintOpacity > 0.22 ? mixHexColors(src.colorHex, cfg.tintColor, 0.24) : src.colorHex;
    const dispEase = computeHarmonicDispersion(dispNorm);

    // 1. Entry & Refracted Internal Transmission Lobe (glowing light passing through glass volume)
    const behindFactor = clamp(1 - dLocal / Math.max(24, localRadius * 1.4), 0, 1);
    const entryDist = lerp(Math.min(halfW, halfH) * 0.38, 0, behindFactor);
    const entryCx = localCx - dirX * entryDist;
    const entryCy = localCy - dirY * entryDist;
    const lobeRx = clamp(localRadius * (0.50 + 0.30 * refractRatio), 24, localRadius * 1.15);
    const lobeRy = clamp(lobeRx * (0.76 + 0.18 * behindFactor), 20, localRadius);

    lobes.push({
      id: src.id,
      cx: Number(entryCx.toFixed(2)),
      cy: Number(entryCy.toFixed(2)),
      rx: Number(lobeRx.toFixed(2)),
      ry: Number(lobeRy.toFixed(2)),
      angleDeg: Number(((Math.atan2(dirY, dirX) * 180) / Math.PI).toFixed(1)),
      coreHex: whiteBlend,
      outerHex: tintMixed,
      opacity: Number(clamp(pNorm * (0.28 + 0.22 * lightGain), 0.05, 0.68).toFixed(3)),
    });

    // 2. Opposite-Rim Refracted Caustic Focus Crescent (Two-interface Snell bending + edge focal compression)
    const angleDeg = (Math.atan2(dirY, dirX) * 180) / Math.PI;
    const rimDist = Math.min(halfW, halfH) * clamp(0.54 + 0.22 * refractRatio + 0.08 * snellBendGain, 0.48, 0.90);
    const causticCx = localCx + dirX * rimDist;
    const causticCy = localCy + dirY * rimDist;
    const cRx = clamp(localRadius * (0.48 + 0.16 * refractRatio), 22, localRadius * 0.95);
    const cRy = clamp(cRx * clamp(0.60 - 0.08 * (edgeFocusGain - 1), 0.38, 0.66), 12, localRadius * 0.68);

    causticArcs.push({
      id: src.id,
      cx: Number(causticCx.toFixed(2)),
      cy: Number(causticCy.toFixed(2)),
      rx: Number(cRx.toFixed(2)),
      ry: Number(cRy.toFixed(2)),
      angleDeg: Number(angleDeg.toFixed(1)),
      colorHex: whiteBlend,
      edgeHex: src.colorHex,
      opacity: Number(clamp(pNorm * (0.32 + cfg.innerGlow * 0.34) * fresnelTransmit * clamp(Math.sqrt(edgeFocusGain), 0.55, 1.38), 0.05, 0.84).toFixed(3)),
      dispersionOffset: Number((dispEase * (2.8 + refractRatio * 5.2) * clamp(snellBendGain, 0, 1.5)).toFixed(2)),
      dispersionOpacity: Number(clamp(dispEase * pNorm * 0.58 * clamp(snellBendGain, 0, 1.35), 0, 0.74).toFixed(3)),
    });
  }

  return {
    sources: topSources,
    lobes,
    causticArcs,
  };
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

