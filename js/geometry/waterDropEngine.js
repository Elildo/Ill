import { clamp } from './math.js';
import { formatHex, parseColorString } from '../color/colorEngine.js';
import {
  computeHarmonicDispersion,
  computeObjectLocalTightBox,
  computeSnellGain,
  encodeRgbaToPngDataUrl,
  solveSnellSurfaceRefraction,
} from './liquidGlassEngine.js';

export const WATER_DROP_SUPPORTED_KINDS = new Set(['shape', 'path', 'text', 'image', 'group']);

export const DEFAULT_WATER_DROP_CONFIG = {
  enabled: false,
  presetId: 'crystal',
  compareOriginal: false,
  preserveOutline: true,
  keepOriginalFillUnder: false,

  // 1. Geometria da gota
  heightScale: 1.0,       // 0.35 .. 1.85
  widthScale: 1.0,        // 0.35 .. 1.85
  volume: 1.08,           // 0.0 .. 2.0
  curvature: 1.18,        // 0.0 .. 2.0
  surfaceTension: 0.88,   // 0.0 .. 1.5
  baseFlattening: 0.24,   // 0.0 .. 1.0
  asymmetry: 0.0,         // -1.0 .. 1.0
  edgeSoftness: 0.22,     // 0.0 .. 1.0

  // 2. Propriedades ópticas
  ior: 1.333,             // 0.0 .. 8.0 (água pura ≈ 1.333)
  iorIncident: 1.0,       // 0.0 .. 8.0 (meio incidente n₁, ar ≈ 1.0)
  snellThetaDeg: 44,      // 0 .. 89° (ângulo de incidência de referência)
  snellMode: 'snell',     // 'snell' | 'paraxial' | 'hyperbolic'
  snellGainScale: 1.0,    // 0.0 .. 4.0× (multiplicador de desvio k)
  cauchyB: 0.0,           // 0.0 .. 0.25 µm² (dispersão de Cauchy B/λ²)
  fresnelPower: 5.0,      // 0.5 .. 12.0 (expoente de Fresnel-Schlick)
  tirStrength: 1.0,       // 0.0 .. 1.0 (reflexão interna total)
  refractionIntensity: 1.15, // 0.0 .. 2.5
  internalDistortion: 0.92,  // 0.0 .. 2.5
  transparency: 0.86,     // 0.0 .. 1.0
  density: 0.42,          // 0.0 .. 1.5
  tintColor: '#E0F6FF',   // tonalidade da água
  saturation: 1.18,       // 0.2 .. 2.5
  depth: 0.92,            // 0.0 .. 2.0
  dispersion: 0.48,       // 0.0 .. 2.5
  chromaticAberration: 0.78, // 0.0 .. 2.5 (aberração cromática radial R/G/B)
  chromaticSpread: 1.0,      // 0.0 .. 2.0 (abertura/separação radial R/G/B nas bordas)
  opticalSharpness: 0.88, // 0.0 .. 1.0

  // 3. Reflexos e iluminação
  reflectionIntensity: 1.05, // 0.0 .. 2.0
  lightX: -0.46,          // -1.5 .. 1.5
  lightY: -0.58,          // -1.5 .. 1.5
  lightAngle: -128,       // -180 .. 180 (graus, derivada da posição da luz)
  lightElevation: 0.62,   // 0.15 .. 1.0
  reflectionSize: 1.0,    // 0.25 .. 2.2
  highlightIntensity: 1.25, // 0.0 .. 2.0
  internalReflection: 0.82, // 0.0 .. 1.5
  edgeReflection: 0.86,   // 0.0 .. 1.5
  specular: 1.12,         // 0.0 .. 2.0
  surfaceGloss: 0.94,     // 0.0 .. 1.5
  specularOffsetX: 0.0,   // -0.65 .. 0.65 (alça direta do reflexo principal)
  specularOffsetY: 0.0,   // -0.65 .. 0.65

  // 4. Sombras
  shadowIntensity: 0.92,  // 0.0 .. 2.0
  shadowDistance: 14,     // 0 .. 80
  shadowBlur: 18,         // 0 .. 60
  shadowDirection: 52,    // -180 .. 180 (graus; acompanha a luz quando shadowFollowLight = true)
  shadowFollowLight: true,
  followSceneLight: true, // sincroniza reflexos/cáusticas/sombra com as luzes 2D da prancheta
  shadowOpacity: 0.40,    // 0.0 .. 1.0
  shadowSpread: 1.06,     // 0.5 .. 1.8
  shadowGradient: 0.82,   // 0.0 .. 1.0
};

export const WATER_DROP_PRESETS = [
  {
    id: 'crystal',
    name: 'Água cristalina',
    shortName: 'Cristalina',
    swatch: 'radial-gradient(circle at 32% 28%, rgba(255,255,255,0.96) 0%, rgba(214,244,255,0.56) 28%, rgba(125,211,252,0.34) 68%, rgba(15,23,42,0.38) 100%)',
    config: {
      enabled: true,
      presetId: 'crystal',
      volume: 1.12,
      curvature: 1.22,
      surfaceTension: 0.92,
      baseFlattening: 0.22,
      ior: 1.333,
      refractionIntensity: 1.18,
      internalDistortion: 0.95,
      transparency: 0.88,
      density: 0.36,
      tintColor: '#E0F7FF',
      saturation: 1.18,
      depth: 0.94,
      dispersion: 0.46,
      chromaticAberration: 0.78,
      chromaticSpread: 1.00,
      opticalSharpness: 0.92,
      reflectionIntensity: 1.12,
      reflectionSize: 0.98,
      highlightIntensity: 1.32,
      internalReflection: 0.86,
      edgeReflection: 0.90,
      specular: 1.20,
      surfaceGloss: 0.98,
      shadowIntensity: 0.92,
      shadowDistance: 14,
      shadowBlur: 18,
      shadowOpacity: 0.38,
      shadowSpread: 1.05,
      shadowGradient: 0.84,
    },
  },
  {
    id: 'clear',
    name: 'Água transparente',
    shortName: 'Transparente',
    swatch: 'radial-gradient(circle at 32% 26%, rgba(255,255,255,0.92) 0%, rgba(241,245,249,0.28) 38%, rgba(203,213,225,0.16) 76%, rgba(15,23,42,0.28) 100%)',
    config: {
      enabled: true,
      presetId: 'clear',
      volume: 0.96,
      curvature: 1.04,
      surfaceTension: 0.80,
      baseFlattening: 0.28,
      ior: 1.333,
      refractionIntensity: 0.92,
      internalDistortion: 0.72,
      transparency: 0.96,
      density: 0.20,
      tintColor: '#F8FDFF',
      saturation: 1.06,
      depth: 0.72,
      dispersion: 0.24,
      chromaticAberration: 0.42,
      chromaticSpread: 0.85,
      opticalSharpness: 0.96,
      reflectionIntensity: 0.88,
      reflectionSize: 0.92,
      highlightIntensity: 1.06,
      internalReflection: 0.64,
      edgeReflection: 0.72,
      specular: 0.96,
      surfaceGloss: 0.86,
      shadowIntensity: 0.76,
      shadowDistance: 12,
      shadowBlur: 16,
      shadowOpacity: 0.30,
      shadowSpread: 1.04,
      shadowGradient: 0.88,
    },
  },
  {
    id: 'azure',
    name: 'Água azulada',
    shortName: 'Azulada',
    swatch: 'radial-gradient(circle at 32% 28%, rgba(255,255,255,0.92) 0%, rgba(125,211,252,0.68) 30%, rgba(14,165,233,0.58) 68%, rgba(12,74,110,0.68) 100%)',
    config: {
      enabled: true,
      presetId: 'azure',
      volume: 1.18,
      curvature: 1.24,
      surfaceTension: 0.95,
      baseFlattening: 0.24,
      ior: 1.35,
      refractionIntensity: 1.22,
      internalDistortion: 1.02,
      transparency: 0.76,
      density: 0.68,
      tintColor: '#38BDF8',
      saturation: 1.48,
      depth: 1.18,
      dispersion: 0.58,
      chromaticAberration: 0.85,
      chromaticSpread: 1.05,
      opticalSharpness: 0.86,
      reflectionIntensity: 1.10,
      reflectionSize: 1.04,
      highlightIntensity: 1.26,
      internalReflection: 0.92,
      edgeReflection: 0.88,
      specular: 1.18,
      surfaceGloss: 0.96,
      shadowIntensity: 1.02,
      shadowDistance: 16,
      shadowBlur: 20,
      shadowOpacity: 0.44,
      shadowSpread: 1.08,
      shadowGradient: 0.78,
    },
  },
  {
    id: 'lens',
    name: 'Água com aspecto de lente',
    shortName: 'Lente',
    swatch: 'radial-gradient(circle at 30% 26%, rgba(255,255,255,0.96) 0%, rgba(224,242,254,0.44) 24%, rgba(56,189,248,0.22) 60%, rgba(15,23,42,0.52) 100%)',
    config: {
      enabled: true,
      presetId: 'lens',
      volume: 1.48,
      curvature: 1.66,
      surfaceTension: 1.18,
      baseFlattening: 0.14,
      ior: 1.50,
      refractionIntensity: 1.85,
      internalDistortion: 1.68,
      transparency: 0.90,
      density: 0.34,
      tintColor: '#E8F7FF',
      saturation: 1.26,
      depth: 1.38,
      dispersion: 0.88,
      chromaticAberration: 1.28,
      chromaticSpread: 1.30,
      opticalSharpness: 0.96,
      reflectionIntensity: 1.22,
      reflectionSize: 0.88,
      highlightIntensity: 1.46,
      internalReflection: 1.14,
      edgeReflection: 1.06,
      specular: 1.38,
      surfaceGloss: 1.12,
      shadowIntensity: 1.12,
      shadowDistance: 18,
      shadowBlur: 22,
      shadowOpacity: 0.46,
      shadowSpread: 1.06,
      shadowGradient: 0.82,
    },
  },
  {
    id: 'thick',
    name: 'Água espessa',
    shortName: 'Espessa',
    swatch: 'radial-gradient(circle at 34% 30%, rgba(255,255,255,0.88) 0%, rgba(186,230,253,0.72) 32%, rgba(71,85,105,0.46) 72%, rgba(15,23,42,0.68) 100%)',
    config: {
      enabled: true,
      presetId: 'thick',
      volume: 1.42,
      curvature: 1.38,
      surfaceTension: 1.25,
      baseFlattening: 0.36,
      ior: 1.44,
      refractionIntensity: 1.42,
      internalDistortion: 1.28,
      transparency: 0.68,
      density: 0.92,
      tintColor: '#BAE6FD',
      saturation: 1.32,
      depth: 1.46,
      dispersion: 0.62,
      chromaticAberration: 0.70,
      chromaticSpread: 0.95,
      opticalSharpness: 0.72,
      reflectionIntensity: 0.96,
      reflectionSize: 1.16,
      highlightIntensity: 1.14,
      internalReflection: 0.88,
      edgeReflection: 0.94,
      specular: 1.04,
      surfaceGloss: 0.88,
      shadowIntensity: 1.24,
      shadowDistance: 18,
      shadowBlur: 24,
      shadowOpacity: 0.54,
      shadowSpread: 1.12,
      shadowGradient: 0.74,
    },
  },
  {
    id: 'liquidGlass',
    name: 'Água com aparência de vidro líquido',
    shortName: 'Vidro Líquido',
    swatch: 'radial-gradient(circle at 30% 26%, rgba(255,255,255,0.98) 0%, rgba(196,181,253,0.42) 34%, rgba(56,189,248,0.34) 68%, rgba(15,23,42,0.52) 100%)',
    config: {
      enabled: true,
      presetId: 'liquidGlass',
      volume: 1.30,
      curvature: 1.44,
      surfaceTension: 1.08,
      baseFlattening: 0.18,
      ior: 1.56,
      refractionIntensity: 1.65,
      internalDistortion: 1.42,
      transparency: 0.84,
      density: 0.44,
      tintColor: '#E0E7FF',
      saturation: 1.52,
      depth: 1.24,
      dispersion: 1.35,
      chromaticAberration: 1.65,
      chromaticSpread: 1.45,
      opticalSharpness: 0.90,
      reflectionIntensity: 1.38,
      reflectionSize: 1.10,
      highlightIntensity: 1.52,
      internalReflection: 1.18,
      edgeReflection: 1.22,
      specular: 1.48,
      surfaceGloss: 1.24,
      shadowIntensity: 1.05,
      shadowDistance: 16,
      shadowBlur: 22,
      shadowOpacity: 0.42,
      shadowSpread: 1.08,
      shadowGradient: 0.80,
    },
  },
  {
    id: 'reflective',
    name: 'Gota com reflexos intensos',
    shortName: 'Reflexos',
    swatch: 'radial-gradient(circle at 28% 24%, rgba(255,255,255,1) 0%, rgba(255,255,255,0.72) 22%, rgba(56,189,248,0.30) 58%, rgba(2,6,23,0.62) 100%)',
    config: {
      enabled: true,
      presetId: 'reflective',
      volume: 1.24,
      curvature: 1.34,
      surfaceTension: 1.02,
      baseFlattening: 0.20,
      ior: 1.42,
      refractionIntensity: 1.32,
      internalDistortion: 1.06,
      transparency: 0.80,
      density: 0.50,
      tintColor: '#E0F2FE',
      saturation: 1.34,
      depth: 1.14,
      dispersion: 0.78,
      chromaticAberration: 1.15,
      chromaticSpread: 1.18,
      opticalSharpness: 0.94,
      reflectionIntensity: 1.72,
      reflectionSize: 1.26,
      highlightIntensity: 1.85,
      internalReflection: 1.32,
      edgeReflection: 1.38,
      specular: 1.78,
      surfaceGloss: 1.42,
      shadowIntensity: 1.08,
      shadowDistance: 15,
      shadowBlur: 18,
      shadowOpacity: 0.44,
      shadowSpread: 1.06,
      shadowGradient: 0.80,
    },
  },
  {
    id: 'dew',
    name: 'Gota com aparência de orvalho',
    shortName: 'Orvalho',
    swatch: 'radial-gradient(circle at 32% 28%, rgba(255,255,255,0.96) 0%, rgba(236,253,245,0.64) 30%, rgba(167,243,208,0.40) 68%, rgba(6,78,59,0.42) 100%)',
    config: {
      enabled: true,
      presetId: 'dew',
      volume: 1.28,
      curvature: 1.48,
      surfaceTension: 1.14,
      baseFlattening: 0.16,
      ior: 1.333,
      refractionIntensity: 1.26,
      internalDistortion: 1.08,
      transparency: 0.89,
      density: 0.32,
      tintColor: '#ECFDF5',
      saturation: 1.22,
      depth: 1.08,
      dispersion: 0.54,
      chromaticAberration: 0.92,
      chromaticSpread: 1.08,
      opticalSharpness: 0.95,
      reflectionIntensity: 1.28,
      reflectionSize: 0.84,
      highlightIntensity: 1.56,
      internalReflection: 1.04,
      edgeReflection: 1.02,
      specular: 1.36,
      surfaceGloss: 1.16,
      shadowIntensity: 0.96,
      shadowDistance: 10,
      shadowBlur: 14,
      shadowOpacity: 0.42,
      shadowSpread: 1.04,
      shadowGradient: 0.86,
    },
  },
];

export const WATER_DROP_CATEGORIES = [
  {
    id: 'geometry',
    title: 'Geometria da gota',
    controls: [
      { key: 'heightScale', label: 'Altura da gota', min: 35, max: 185, step: 1, scale: 100, unit: '%' },
      { key: 'widthScale', label: 'Largura da gota', min: 35, max: 185, step: 1, scale: 100, unit: '%' },
      { key: 'volume', label: 'Volume aparente', min: 0, max: 200, step: 2, scale: 100, unit: '%' },
      { key: 'curvature', label: 'Curvatura da superfície', min: 0, max: 200, step: 2, scale: 100, unit: '%' },
      { key: 'surfaceTension', label: 'Tensão superficial', min: 0, max: 150, step: 2, scale: 100, unit: '%' },
      { key: 'baseFlattening', label: 'Achatamento da base', min: 0, max: 100, step: 1, scale: 100, unit: '%' },
      { key: 'asymmetry', label: 'Assimetria', min: -100, max: 100, step: 2, scale: 100, unit: '%' },
      { key: 'edgeSoftness', label: 'Suavidade das bordas', min: 0, max: 100, step: 1, scale: 100, unit: '%' },
    ],
  },
  {
    id: 'optics',
    title: 'Propriedades ópticas',
    controls: [
      { key: 'ior', label: 'Meio refrativo (n₂)', min: 0, max: 800, step: 2, scale: 100, unit: 'n', decimals: 2 },
      { key: 'iorIncident', label: 'Meio incidente (n₁)', min: 0, max: 800, step: 2, scale: 100, unit: 'n', decimals: 2 },
      { key: 'snellThetaDeg', label: 'Ângulo de incidência (θ₁)', min: 0, max: 89, step: 1, scale: 1, unit: '°' },
      { key: 'snellGainScale', label: 'Multiplicador de desvio (k)', min: 0, max: 400, step: 5, scale: 100, unit: '×', decimals: 2 },
      { key: 'cauchyB', label: 'Dispersão de Cauchy (B)', min: 0, max: 250, step: 2, scale: 1000, unit: 'µm²', decimals: 3 },
      { key: 'fresnelPower', label: 'Expoente Fresnel (p)', min: 5, max: 120, step: 5, scale: 10, unit: '', decimals: 1 },
      { key: 'tirStrength', label: 'Reflexão Interna Total (TIR)', min: 0, max: 100, step: 2, scale: 100, unit: '%' },
      { key: 'refractionIntensity', label: 'Intensidade da refração', min: 0, max: 250, step: 5, scale: 100, unit: '%' },
      { key: 'internalDistortion', label: 'Distorção do conteúdo interno', min: 0, max: 250, step: 5, scale: 100, unit: '%' },
      { key: 'transparency', label: 'Transparência da água', min: 0, max: 100, step: 1, scale: 100, unit: '%' },
      { key: 'density', label: 'Densidade visual', min: 0, max: 150, step: 2, scale: 100, unit: '%' },
      { key: 'tintColor', label: 'Tonalidade da água', type: 'color' },
      { key: 'saturation', label: 'Saturação', min: 20, max: 250, step: 5, scale: 100, unit: '%' },
      { key: 'depth', label: 'Profundidade aparente', min: 0, max: 200, step: 2, scale: 100, unit: '%' },
      { key: 'dispersion', label: 'Dispersão de luz', min: 0, max: 250, step: 5, scale: 100, unit: '%' },
      { key: 'chromaticAberration', label: 'Aberração cromática radial (R/G/B)', min: 0, max: 250, step: 5, scale: 100, unit: '%' },
      { key: 'chromaticSpread', label: 'Abertura R/G/B nas bordas', min: 0, max: 200, step: 5, scale: 100, unit: '%' },
      { key: 'opticalSharpness', label: 'Nitidez óptica', min: 0, max: 100, step: 1, scale: 100, unit: '%' },
    ],
  },
  {
    id: 'lighting',
    title: 'Reflexos e iluminação',
    hasLightPad: true,
    controls: [
      { key: 'reflectionIntensity', label: 'Intensidade do reflexo', min: 0, max: 200, step: 2, scale: 100, unit: '%' },
      { key: 'lightAngle', label: 'Direção da iluminação', min: -180, max: 180, step: 1, scale: 1, unit: '°', syncLightPos: true },
      { key: 'lightElevation', label: 'Elevação da luz', min: 15, max: 100, step: 1, scale: 100, unit: '%' },
      { key: 'reflectionSize', label: 'Tamanho dos reflexos', min: 25, max: 220, step: 2, scale: 100, unit: '%' },
      { key: 'highlightIntensity', label: 'Intensidade dos pontos de brilho', min: 0, max: 200, step: 2, scale: 100, unit: '%' },
      { key: 'internalReflection', label: 'Reflexos internos', min: 0, max: 150, step: 2, scale: 100, unit: '%' },
      { key: 'edgeReflection', label: 'Reflexos nas bordas', min: 0, max: 150, step: 2, scale: 100, unit: '%' },
      { key: 'specular', label: 'Reflexo especular', min: 0, max: 200, step: 2, scale: 100, unit: '%' },
      { key: 'surfaceGloss', label: 'Brilho superficial', min: 0, max: 150, step: 2, scale: 100, unit: '%' },
    ],
  },
  {
    id: 'shadows',
    title: 'Sombras',
    hasFollowLightToggle: true,
    controls: [
      { key: 'shadowIntensity', label: 'Intensidade da sombra', min: 0, max: 200, step: 2, scale: 100, unit: '%' },
      { key: 'shadowDistance', label: 'Distância da sombra', min: 0, max: 80, step: 1, scale: 1, unit: 'px' },
      { key: 'shadowBlur', label: 'Desfoque', min: 0, max: 60, step: 1, scale: 1, unit: 'px' },
      { key: 'shadowDirection', label: 'Direção da sombra', min: -180, max: 180, step: 1, scale: 1, unit: '°', disablesFollowLight: true },
      { key: 'shadowOpacity', label: 'Opacidade', min: 0, max: 100, step: 1, scale: 100, unit: '%' },
      { key: 'shadowSpread', label: 'Expansão da sombra', min: 50, max: 180, step: 2, scale: 100, unit: '%' },
      { key: 'shadowGradient', label: 'Gradiente de transparência', min: 0, max: 100, step: 1, scale: 100, unit: '%' },
    ],
  },
];

export function canObjectUseWaterDrop(obj) {
  return Boolean(obj && WATER_DROP_SUPPORTED_KINDS.has(obj.kind));
}

export function hasActiveWaterDrop(obj) {
  return Boolean(obj && canObjectUseWaterDrop(obj) && obj.waterDrop?.enabled);
}

function wrapDeg(deg) {
  let a = ((Number(deg) || 0) + 180) % 360;
  if (a < 0) a += 360;
  return a - 180;
}

function mixHex(hexA, hexB, t) {
  const a = parseColorString(hexA) || { r: 224, g: 246, b: 255 };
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

export function normalizeWaterDropConfig(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const preset = WATER_DROP_PRESETS.find((p) => p.id === src.presetId);
  const base = preset
    ? { ...DEFAULT_WATER_DROP_CONFIG, ...preset.config }
    : { ...DEFAULT_WATER_DROP_CONFIG };
  const num = (v, fb, lo, hi) => {
    const n = Number(v);
    return Number.isFinite(n) ? clamp(n, lo, hi) : fb;
  };

  let lightX = num(src.lightX, base.lightX, -1.5, 1.5);
  let lightY = num(src.lightY, base.lightY, -1.5, 1.5);
  const posProvided = src.lightX !== undefined || src.lightY !== undefined;
  const posChangedFromBase = Math.abs(lightX - base.lightX) > 1e-4 || Math.abs(lightY - base.lightY) > 1e-4;
  const angleProvided = Number.isFinite(Number(src.lightAngle));
  const angleChangedFromBase = angleProvided && Math.abs(wrapDeg(src.lightAngle) - wrapDeg(base.lightAngle)) > 0.1;

  let lightAngle;
  if (angleChangedFromBase && !posChangedFromBase) {
    lightAngle = wrapDeg(src.lightAngle);
    const radius = clamp(Math.hypot(lightX, lightY), 0.35, 1.35);
    const rad = (lightAngle * Math.PI) / 180;
    lightX = Number((Math.cos(rad) * radius).toFixed(3));
    lightY = Number((Math.sin(rad) * radius).toFixed(3));
  } else if (posProvided && (posChangedFromBase || !angleProvided)) {
    lightAngle = wrapDeg((Math.atan2(lightY, lightX) * 180) / Math.PI);
  } else if (angleProvided) {
    lightAngle = wrapDeg(src.lightAngle);
  } else {
    lightAngle = wrapDeg((Math.atan2(lightY, lightX) * 180) / Math.PI);
  }

  const shadowFollowLight = src.shadowFollowLight !== undefined ? Boolean(src.shadowFollowLight) : base.shadowFollowLight;
  const shadowDirection = shadowFollowLight
    ? wrapDeg(lightAngle + 180)
    : wrapDeg(Number.isFinite(Number(src.shadowDirection)) ? src.shadowDirection : lightAngle + 180);

  return {
    enabled: Boolean(src.enabled),
    presetId: typeof src.presetId === 'string' && src.presetId ? src.presetId : base.presetId,
    compareOriginal: Boolean(src.compareOriginal),
    preserveOutline: src.preserveOutline !== undefined ? Boolean(src.preserveOutline) : true,
    keepOriginalFillUnder: Boolean(src.keepOriginalFillUnder),

    heightScale: num(src.heightScale, base.heightScale, 0.35, 1.85),
    widthScale: num(src.widthScale, base.widthScale, 0.35, 1.85),
    volume: num(src.volume, base.volume, 0, 2.0),
    curvature: num(src.curvature, base.curvature, 0, 2.0),
    surfaceTension: num(src.surfaceTension, base.surfaceTension, 0, 1.5),
    baseFlattening: num(src.baseFlattening, base.baseFlattening, 0, 1.0),
    asymmetry: num(src.asymmetry, base.asymmetry, -1.0, 1.0),
    edgeSoftness: num(src.edgeSoftness, base.edgeSoftness, 0, 1.0),

    ior: num(src.ior, base.ior, 0.0, 8.0),
    iorIncident: num(src.iorIncident, base.iorIncident ?? 1.0, 0.0, 8.0),
    snellThetaDeg: num(src.snellThetaDeg, base.snellThetaDeg ?? 44, 0, 89),
    snellMode: ['snell', 'paraxial', 'hyperbolic'].includes(src.snellMode) ? src.snellMode : (base.snellMode || 'snell'),
    snellGainScale: num(src.snellGainScale, base.snellGainScale ?? 1.0, 0.0, 4.0),
    cauchyB: num(src.cauchyB, base.cauchyB ?? 0.0, 0.0, 0.25),
    fresnelPower: num(src.fresnelPower, base.fresnelPower ?? 5.0, 0.5, 12.0),
    tirStrength: num(src.tirStrength, base.tirStrength ?? 1.0, 0.0, 1.0),
    refractionIntensity: num(src.refractionIntensity, base.refractionIntensity, 0, 2.5),
    internalDistortion: num(src.internalDistortion, base.internalDistortion, 0, 2.5),
    transparency: num(src.transparency, base.transparency, 0, 1.0),
    density: num(src.density, base.density, 0, 1.5),
    tintColor: typeof src.tintColor === 'string' && src.tintColor.trim() ? src.tintColor.trim() : base.tintColor,
    saturation: num(src.saturation, base.saturation, 0.2, 2.5),
    depth: num(src.depth, base.depth, 0, 2.0),
    dispersion: num(src.dispersion, base.dispersion, 0, 2.5),
    chromaticAberration: num(src.chromaticAberration, base.chromaticAberration, 0, 2.5),
    chromaticSpread: num(src.chromaticSpread, base.chromaticSpread, 0, 2.0),
    opticalSharpness: num(src.opticalSharpness, base.opticalSharpness, 0, 1.0),

    reflectionIntensity: num(src.reflectionIntensity, base.reflectionIntensity, 0, 2.0),
    lightX,
    lightY,
    lightAngle,
    lightElevation: num(src.lightElevation, base.lightElevation, 0.15, 1.0),
    reflectionSize: num(src.reflectionSize, base.reflectionSize, 0.25, 2.2),
    highlightIntensity: num(src.highlightIntensity, base.highlightIntensity, 0, 2.0),
    internalReflection: num(src.internalReflection, base.internalReflection, 0, 1.5),
    edgeReflection: num(src.edgeReflection, base.edgeReflection, 0, 1.5),
    specular: num(src.specular, base.specular, 0, 2.0),
    surfaceGloss: num(src.surfaceGloss, base.surfaceGloss, 0, 1.5),
    specularOffsetX: num(src.specularOffsetX, base.specularOffsetX, -0.65, 0.65),
    specularOffsetY: num(src.specularOffsetY, base.specularOffsetY, -0.65, 0.65),

    shadowIntensity: num(src.shadowIntensity, base.shadowIntensity, 0, 2.0),
    shadowDistance: num(src.shadowDistance, base.shadowDistance, 0, 80),
    shadowBlur: num(src.shadowBlur, base.shadowBlur, 0, 60),
    shadowDirection,
    shadowFollowLight,
    followSceneLight: src.followSceneLight !== undefined ? Boolean(src.followSceneLight) : true,
    shadowOpacity: num(src.shadowOpacity, base.shadowOpacity, 0, 1.0),
    shadowSpread: num(src.shadowSpread, base.shadowSpread, 0.5, 1.8),
    shadowGradient: num(src.shadowGradient, base.shadowGradient, 0, 1.0),
  };
}

export function createWaterDropFromPreset(presetId = 'crystal', overrides = {}) {
  const preset = WATER_DROP_PRESETS.find((p) => p.id === presetId) || WATER_DROP_PRESETS[0];
  return normalizeWaterDropConfig({
    ...DEFAULT_WATER_DROP_CONFIG,
    ...preset.config,
    ...overrides,
    enabled: overrides.enabled !== undefined ? overrides.enabled : true,
    presetId: preset.id,
  });
}

/**
 * Computes the non-destructive local geometry warp transform for a water drop
 * around its local bounding box center/base without mutating the source object.
 */
export function computeWaterDropGeometryTransform(cfgInput, localBox) {
  const c = normalizeWaterDropConfig(cfgInput);
  const w = Math.max(8, localBox?.width ?? 100);
  const h = Math.max(8, localBox?.height ?? 100);
  const cx = (localBox?.minX ?? 0) + w * 0.5;
  const cy = (localBox?.minY ?? 0) + h * 0.5;
  const baseY = (localBox?.minY ?? 0) + h;

  const volBoost = 1 + (c.volume - 1) * 0.08;
  const sx = clamp(c.widthScale * volBoost * (1 + c.baseFlattening * 0.14), 0.25, 2.4);
  const sy = clamp(c.heightScale * volBoost * (1 - c.baseFlattening * 0.18), 0.25, 2.4);
  const skewXDeg = clamp(c.asymmetry * 18, -22, 22);

  // Anchor bottom slightly more when flattened so the drop rests organically on the surface
  const anchorY = cy + (baseY - cy) * clamp(c.baseFlattening * 0.85, 0, 0.85);
  const svgTransform = `translate(${cx.toFixed(2)}, ${anchorY.toFixed(2)}) scale(${sx.toFixed(4)}, ${sy.toFixed(4)}) skewX(${skewXDeg.toFixed(2)}) translate(${(-cx).toFixed(2)}, ${(-anchorY).toFixed(2)})`;

  return {
    cx,
    cy,
    baseY,
    anchorY,
    w,
    h,
    sx,
    sy,
    skewXDeg,
    svgTransform,
  };
}

/**
 * Full 2D optical solver: derives coherent specular highlights, opposite-side caustic arc,
 * meniscus shadow ring, Beer-Lambert depth gradient, progressive drop shadow, and Snell parameters
 * from a single 2D light source.
 */
export function solveWaterDropOptics(cfgInput, localBox) {
  const c = normalizeWaterDropConfig(cfgInput);
  const w = Math.max(12, localBox?.width ?? 100);
  const h = Math.max(12, localBox?.height ?? 100);
  const cx = (localBox?.minX ?? 0) + w * 0.5;
  const cy = (localBox?.minY ?? 0) + h * 0.5;
  const rx = w * 0.5;
  const ry = h * 0.5;
  const minR = Math.min(rx, ry);

  // Coherent 2D light direction (pointing FROM center TOWARD the light source)
  const lightRad = (c.lightAngle * Math.PI) / 180;
  const lx = Math.cos(lightRad);
  const ly = Math.sin(lightRad);
  const lightDist = Math.hypot(c.lightX, c.lightY);
  const lightBias = clamp(lightDist / 1.1, 0.25, 1.35);

  // Elevation affects shadow length and highlight placement
  const elevFactor = clamp(1.18 - c.lightElevation * 0.68, 0.35, 1.1);

  // Shadow direction vector (points AWAY from light when shadowFollowLight is true)
  const shRad = (c.shadowDirection * Math.PI) / 180;
  const sx = Math.cos(shRad);
  const sy = Math.sin(shRad);

  const wdEqOpts = {
    mode: c.snellMode || 'snell',
    gainScale: c.snellGainScale ?? 1.0,
    snellThetaDeg: c.snellThetaDeg ?? 44,
    fresnelPower: c.fresnelPower ?? 5.0,
    tirStrength: c.tirStrength ?? 1.0,
  };
  const snellGain = computeSnellGain(c.ior, c.iorIncident ?? 1.0, wdEqOpts);
  const dispEase = computeHarmonicDispersion(c.dispersion) + (c.cauchyB || 0) * 4.0;
  const f0 = Math.pow((Math.max(0.01, c.iorIncident ?? 1.0) - Math.max(0.01, c.ior)) / Math.max(0.02, (c.iorIncident ?? 1.0) + c.ior), 2);
  const fresnelBoost = clamp(0.72 + f0 * 3.8 + c.curvature * 0.14, 0.55, 1.85);
  const effectiveRefract = c.refractionIntensity * Math.abs(snellGain) * (0.65 + 0.35 * c.curvature) * (0.72 + 0.28 * c.depth);

  // Shadow ellipse & progressive gradient opacity
  const shDist = c.shadowDistance * elevFactor * (0.75 + 0.35 * c.volume);
  const shCx = cx + sx * shDist;
  const shCy = cy + sy * shDist + c.baseFlattening * minR * 0.12;
  const shScale = clamp(c.shadowSpread * (0.94 + c.depth * 0.06), 0.5, 2.0);
  const shBlur = Number(clamp(c.shadowBlur * (0.72 + c.shadowGradient * 0.45), 0, 68).toFixed(2));
  const shBaseOp = Number(clamp(c.shadowOpacity * c.shadowIntensity * (0.55 + 0.45 * c.density * 0.65 + 0.2 * c.volume), 0, 0.92).toFixed(3));

  // Transmitted lens caustic focus spot inside the shadow (opposite side of light)
  const causticDist = minR * clamp(0.30 + 0.24 * elevFactor + 0.10 * effectiveRefract * 0.4, 0.16, 0.72);
  const causticCx = cx + sx * (shDist * 0.78 + causticDist * 0.45);
  const causticCy = cy + sy * (shDist * 0.78 + causticDist * 0.45);
  const causticRx = minR * clamp(0.34 + 0.18 * (1 - clamp(c.curvature * 0.35, 0, 0.6)), 0.16, 0.72);
  const causticRy = causticRx * clamp(0.68 - c.baseFlattening * 0.18, 0.38, 0.85);
  const causticOp = Number(
    clamp(
      c.transparency *
        (0.24 + 0.42 * c.refractionIntensity) *
        clamp(snellGain, 0.15, 1.6) *
        (0.55 + 0.45 * c.lightElevation) *
        (0.55 + 0.45 * c.shadowIntensity * 0.8),
      0,
      0.86
    ).toFixed(3)
  );

  // Body color palette derived from water tint + density + Beer-Lambert depth
  const deepWaterHex = mixHex(c.tintColor, '#0A2540', clamp(0.24 + c.density * 0.32 + c.depth * 0.14, 0.18, 0.78));
  const meniscusHex = mixHex(c.tintColor, '#061527', clamp(0.46 + c.surfaceTension * 0.22 + c.density * 0.18, 0.36, 0.88));
  const bounceHex = mixHex(c.tintColor, '#FFFFFF', clamp(0.55 + c.internalReflection * 0.22, 0.45, 0.94));
  const causticHex = mixHex(c.tintColor, '#FFFFFF', 0.72);
  const dispCyan = '#22D3EE';
  const dispWarm = '#FDA4AF';

  // Primary specular highlight (shifted by direct specularOffset handle!)
  const specReach = clamp(0.38 * elevFactor + 0.12 * lightBias, 0.18, 0.56);
  const specCx = cx + lx * rx * specReach + c.specularOffsetX * rx;
  const specCy = cy + ly * ry * specReach + c.specularOffsetY * ry;
  const specAngleDeg = (Math.atan2(ly, lx) * 180) / Math.PI + 90;
  const specRx = minR * clamp(0.28 * c.reflectionSize * (1.06 - c.curvature * 0.12), 0.08, 0.62);
  const specRy = specRx * clamp(0.44 + c.surfaceGloss * 0.14, 0.26, 0.72);
  const specOp = Number(clamp(c.specular * c.reflectionIntensity * (0.48 + 0.32 * fresnelBoost), 0, 0.98).toFixed(3));

  // Pinpoint sharp highlight glints
  const pinCx = specCx + lx * specRx * 0.28;
  const pinCy = specCy + ly * specRy * 0.28;
  const pinR = Math.max(1.5, minR * clamp(0.065 * c.reflectionSize * (1.15 - c.opticalSharpness * 0.25), 0.025, 0.16));
  const pinOp = Number(clamp(c.highlightIntensity * c.reflectionIntensity * 0.68, 0, 1.0).toFixed(3));

  // Secondary micro glint opposite-diagonal to primary
  const secGlintCx = specCx - Math.cos((specAngleDeg * Math.PI) / 180) * specRx * 0.92;
  const secGlintCy = specCy - Math.sin((specAngleDeg * Math.PI) / 180) * specRx * 0.42 + minR * 0.06;
  const secGlintR = Math.max(1.2, pinR * 0.56);
  const secGlintOp = Number(clamp(pinOp * 0.78, 0, 0.95).toFixed(3));

  // Opposite-side internal bounce crescent (refracted light glowing out the far rim)
  const rimCx = cx - lx * rx * 0.44;
  const rimCy = cy - ly * ry * 0.44;
  const rimRx = minR * clamp(0.48 + 0.14 * c.reflectionSize, 0.22, 0.86);
  const rimRy = rimRx * clamp(0.38 + 0.16 * (1 - c.baseFlattening * 0.5), 0.22, 0.68);
  const rimOp = Number(clamp(c.internalReflection * c.reflectionIntensity * c.transparency * 0.68, 0, 0.90).toFixed(3));

  // Subtle counter-reflection near the light-side edge
  const edgeSpecOp = Number(clamp(c.edgeReflection * c.reflectionIntensity * fresnelBoost * 0.52, 0, 0.92).toFixed(3));
  const meniscusOp = Number(clamp((0.26 + c.surfaceTension * 0.28 + c.density * 0.20) * (1 - c.edgeSoftness * 0.28), 0.08, 0.82).toFixed(3));
  const edgeBlur = Number(clamp(c.edgeSoftness * Math.max(2, minR * 0.16), 0, 14).toFixed(2));
  const bodyBaseOpacity = Number(clamp(1 - c.transparency * 0.64 + c.density * 0.22, 0.14, 0.94).toFixed(3));
  const internalBlur = Number(clamp((1 - c.opticalSharpness) * 5.2, 0, 6).toFixed(2));
  const dispOffset = Number(clamp(dispEase * effectiveRefract * minR * 0.055, 0, 14).toFixed(2));
  const dispOp = Number(clamp(dispEase * 0.34 * (0.45 + 0.55 * c.edgeReflection), 0, 0.68).toFixed(3));

  // Shape-conforming radial chromatic aberration (R, G, B) around optical center (cx, cy)
  // Physically inspired: Red bends least (outermost), Green is reference, Blue bends most (innermost).
  const chromaInt = clamp(c.chromaticAberration, 0, 2.5);
  const chromaSpreadVal = clamp(c.chromaticSpread, 0, 2.0);
  const chromaCoupled = clamp(0.65 + 0.35 * c.curvature, 0.5, 1.45) * clamp(0.75 + 0.25 * snellGain, 0.6, 1.55);
  const chromaActive = chromaInt > 0.01 && chromaSpreadVal > 0.01;
  const shiftPx = chromaActive
    ? clamp(
        minR * (0.018 + 0.036 * chromaInt * 0.62) * chromaSpreadVal * chromaCoupled + dispEase * 1.4,
        0.4,
        Math.max(2, minR * 0.22)
      )
    : 0;
  // Isotropic edge separation so wide/tall/star/path objects get even R/G/B fringes along all edges
  const baseInsetPx = shiftPx * 0.42;
  const dR = -baseInsetPx + shiftPx * 0.92;
  const dG = -baseInsetPx - shiftPx * 0.04;
  const dB = -baseInsetPx - shiftPx * 1.02;
  const scaleXR = Number(clamp(1 + dR / Math.max(8, rx), 0.72, 1.24).toFixed(4));
  const scaleYR = Number(clamp(1 + dR / Math.max(8, ry), 0.72, 1.24).toFixed(4));
  const scaleXG = Number(clamp(1 + dG / Math.max(8, rx), 0.72, 1.24).toFixed(4));
  const scaleYG = Number(clamp(1 + dG / Math.max(8, ry), 0.72, 1.24).toFixed(4));
  const scaleXB = Number(clamp(1 + dB / Math.max(8, rx), 0.72, 1.24).toFixed(4));
  const scaleYB = Number(clamp(1 + dB / Math.max(8, ry), 0.72, 1.24).toFixed(4));
  const makeRadialTx = (sxVal, syVal) =>
    `translate(${cx.toFixed(2)}, ${cy.toFixed(2)}) scale(${sxVal.toFixed(4)}, ${syVal.toFixed(4)}) translate(${(-cx).toFixed(2)}, ${(-cy).toFixed(2)})`;
  const chromaStrokeW = Number(clamp(Math.max(1.5, minR * (0.045 + 0.025 * chromaSpreadVal) + shiftPx * 0.55), 1.4, Math.max(3, minR * 0.28)).toFixed(2));
  const chromaBaseOp = chromaActive
    ? clamp((0.20 + chromaInt * 0.30) * (0.68 + 0.32 * c.edgeReflection), 0, 0.88)
    : 0;
  const chromaBlur = Number(clamp((0.35 + (1 - c.opticalSharpness) * 2.1 + shiftPx * 0.16), 0.25, 5.5).toFixed(2));
  const chromaInnerStop = Math.round(clamp(44 - chromaSpreadVal * 12, 14, 62));
  const chromaMidStop = Math.round(clamp(chromaInnerStop + 28, chromaInnerStop + 12, 86));
  const chromaDiagR = Number(Math.max(rx, ry, Math.hypot(rx, ry)).toFixed(2));
  const baseRefractScale = Number(clamp(c.internalDistortion * effectiveRefract * 16, 0, 56).toFixed(2));
  const filterSplit = chromaActive ? clamp(0.06 + chromaInt * 0.14 * chromaSpreadVal, 0.03, 0.42) : 0;

  // Coherent gradient endpoints (light side -> opposite deep rim)
  const gX1 = clamp(50 + lx * 42, 0, 100);
  const gY1 = clamp(50 + ly * 42, 0, 100);
  const gX2 = clamp(50 - lx * 42, 0, 100);
  const gY2 = clamp(50 - ly * 42, 0, 100);

  return {
    cx,
    cy,
    rx,
    ry,
    w,
    h,
    minR,
    lx,
    ly,
    sx,
    sy,
    lightAngle: c.lightAngle,
    shadowDirection: c.shadowDirection,
    shadowAngleDeg: Number(((Math.atan2(sy, sx) * 180) / Math.PI).toFixed(1)),
    snellGain,
    effectiveRefract,
    fresnelBoost,
    dispEase,
    dispOffset,
    dispOp,
    dispCyan,
    dispWarm,
    chromatic: {
      enabled: chromaActive,
      intensity: Number(chromaInt.toFixed(3)),
      spread: Number(chromaSpreadVal.toFixed(3)),
      shiftPx: Number(shiftPx.toFixed(2)),
      scaleXR,
      scaleYR,
      scaleXG,
      scaleYG,
      scaleXB,
      scaleYB,
      transformR: makeRadialTx(scaleXR, scaleYR),
      transformG: makeRadialTx(scaleXG, scaleYG),
      transformB: makeRadialTx(scaleXB, scaleYB),
      colorR: '#FF2A3C',
      colorG: '#22F068',
      colorB: '#2878FF',
      strokeWidth: chromaStrokeW,
      opacityR: Number(clamp(chromaBaseOp * 0.96, 0, 0.92).toFixed(3)),
      opacityG: Number(clamp(chromaBaseOp * 0.78, 0, 0.85).toFixed(3)),
      opacityB: Number(clamp(chromaBaseOp * 1.0, 0, 0.95).toFixed(3)),
      blur: chromaBlur,
      maskCx: Number(cx.toFixed(2)),
      maskCy: Number(cy.toFixed(2)),
      maskR: chromaDiagR,
      innerStopPct: chromaInnerStop,
      midStopPct: chromaMidStop,
      filterScaleR: Number(clamp(baseRefractScale * (1 - filterSplit), 0, 64).toFixed(2)),
      filterScaleG: baseRefractScale,
      filterScaleB: Number(clamp(baseRefractScale * (1 + filterSplit), 0, 64).toFixed(2)),
    },
    deepWaterHex,
    meniscusHex,
    bounceHex,
    causticHex,
    bodyBaseOpacity,
    internalBlur,
    edgeBlur,
    meniscusOp,
    edgeSpecOp,
    gradCoords: {
      x1: `${gX1.toFixed(1)}%`,
      y1: `${gY1.toFixed(1)}%`,
      x2: `${gX2.toFixed(1)}%`,
      y2: `${gY2.toFixed(1)}%`,
    },
    shadow: {
      cx: Number(shCx.toFixed(2)),
      cy: Number(shCy.toFixed(2)),
      scale: Number(shScale.toFixed(3)),
      blur: shBlur,
      opacity: shBaseOp,
      spread: c.shadowSpread,
      gradient: c.shadowGradient,
      dx: Number((shCx - cx).toFixed(2)),
      dy: Number((shCy - cy).toFixed(2)),
    },
    caustic: {
      cx: Number(causticCx.toFixed(2)),
      cy: Number(causticCy.toFixed(2)),
      rx: Number(causticRx.toFixed(2)),
      ry: Number(causticRy.toFixed(2)),
      angleDeg: Number(((Math.atan2(sy, sx) * 180) / Math.PI + 90).toFixed(1)),
      opacity: causticOp,
      colorHex: causticHex,
    },
    primarySpec: {
      cx: Number(specCx.toFixed(2)),
      cy: Number(specCy.toFixed(2)),
      rx: Number(specRx.toFixed(2)),
      ry: Number(specRy.toFixed(2)),
      angleDeg: Number(specAngleDeg.toFixed(1)),
      opacity: specOp,
      glossBlur: Number(clamp((1.15 - c.surfaceGloss * 0.72) * Math.max(1.2, minR * 0.045), 0.25, 6.5).toFixed(2)),
    },
    pinGlint: {
      cx: Number(pinCx.toFixed(2)),
      cy: Number(pinCy.toFixed(2)),
      r: Number(pinR.toFixed(2)),
      opacity: pinOp,
    },
    secGlint: {
      cx: Number(secGlintCx.toFixed(2)),
      cy: Number(secGlintCy.toFixed(2)),
      r: Number(secGlintR.toFixed(2)),
      opacity: secGlintOp,
    },
    bounceRim: {
      cx: Number(rimCx.toFixed(2)),
      cy: Number(rimCy.toFixed(2)),
      rx: Number(rimRx.toFixed(2)),
      ry: Number(rimRy.toFixed(2)),
      angleDeg: Number(specAngleDeg.toFixed(1)),
      opacity: rimOp,
      blur: Number(clamp(Math.max(1.2, minR * 0.065), 1, 10).toFixed(2)),
    },
    refractionScale: Number(clamp(c.internalDistortion * effectiveRefract * 16, 0, 56).toFixed(2)),
  };
}

// LRU Cache for Snell drop normal-map PNGs used by SVG <feDisplacementMap>
const dropLensCache = new Map();
function cacheGet(key) {
  if (!dropLensCache.has(key)) return null;
  const v = dropLensCache.get(key);
  dropLensCache.delete(key);
  dropLensCache.set(key, v);
  return v;
}
function cacheSet(key, val) {
  if (dropLensCache.has(key)) dropLensCache.delete(key);
  dropLensCache.set(key, val);
  if (dropLensCache.size > 64) {
    const first = dropLensCache.keys().next().value;
    dropLensCache.delete(first);
  }
}

/**
 * Generates a smooth spherical droplet Snell refraction normal map (`data:image/png;base64,...`)
 * driven by curvature, volume, IOR, surface tension, and asymmetry.
 */
export function buildWaterDropLensMapDataUrl(cfgInput, localBox) {
  const c = normalizeWaterDropConfig(cfgInput);
  const n1 = c.iorIncident ?? 1.0;
  if (c.refractionIntensity <= 0.02 || c.internalDistortion <= 0.02 || Math.abs(c.ior - n1) <= 0.005) return null;
  const gw = 48;
  const gh = 48;
  const key = `${gw}x${gh}:v${Math.round(c.volume * 20)}:cv${Math.round(c.curvature * 20)}:st${Math.round(c.surfaceTension * 20)}:ior${Math.round(c.ior * 100)}:n1_${Math.round(n1 * 100)}:${c.snellMode || 'snell'}:k${Math.round((c.snellGainScale ?? 1) * 100)}:as${Math.round(c.asymmetry * 20)}:bf${Math.round(c.baseFlattening * 20)}`;
  const hit = cacheGet(key);
  if (hit) return hit;

  const rgba = new Uint8Array(gw * gh * 4);
  const curv = 0.4 + c.curvature * 1.15;
  const vol = 0.72 + c.volume * 0.28;
  const tension = 0.65 + c.surfaceTension * 0.42;
  const asym = c.asymmetry * 0.22;
  const flatShift = c.baseFlattening * 0.16;

  for (let iy = 0; iy < gh; iy++) {
    const nyBase = ((iy + 0.5) / gh) * 2 - 1;
    for (let ix = 0; ix < gw; ix++) {
      const nxBase = ((ix + 0.5) / gw) * 2 - 1;
      const nx = nxBase - asym * (1 - nyBase * 0.4);
      const ny = nyBase + flatShift * (nyBase > 0 ? nyBase : 0);
      const rSq = nx * nx + ny * ny;
      const r = Math.sqrt(rSq);
      let fx = 0;
      let fy = 0;
      if (r < 1.0) {
        // Spherical droplet slope with smooth surface-tension meniscus ramp near r -> 1
        const h = Math.sqrt(Math.max(0.02, 1 - rSq));
        const edgeBoost = 1 + tension * Math.pow(r, 2.2) * 0.9;
        const slopeX = (-nx / h) * curv * 0.42 * edgeBoost;
        const slopeY = (-ny / h) * curv * 0.42 * edgeBoost;
        const snell = solveSnellSurfaceRefraction(slopeX, slopeY, c.ior, n1, {
          mode: c.snellMode || 'snell',
          gainScale: c.snellGainScale ?? 1.0,
          tirStrength: c.tirStrength ?? 1.0,
        });
        const mag = Math.hypot(snell.rx, snell.ry) * vol;
        if (mag > 1e-5) {
          const sat = (Math.tanh(mag * 0.95) * 0.96) / mag;
          fx = snell.rx * vol * sat;
          fy = snell.ry * vol * sat;
        }
      }
      const idx = (iy * gw + ix) * 4;
      rgba[idx] = Math.round(128 + clamp(fx, -1, 1) * 124);
      rgba[idx + 1] = Math.round(128 + clamp(fy, -1, 1) * 124);
      rgba[idx + 2] = 128;
      rgba[idx + 3] = 255;
    }
  }
  void localBox;
  const url = encodeRgbaToPngDataUrl(gw, gh, rgba);
  cacheSet(key, url);
  return url;
}

/**
 * Computes direct interactive manipulation handles in object-local coordinates
 * so pointer & touch dragging work identically at any zoom, pan, or rotation.
 */
export function computeWaterDropHandles(obj, doc, localBoxArg = null) {
  if (!obj || !hasActiveWaterDrop(obj)) return [];
  const localBox = localBoxArg || computeObjectLocalTightBox(obj, doc);
  if (!localBox) return [];
  const cfg = normalizeWaterDropConfig(obj.waterDrop);
  const optics = solveWaterDropOptics(cfg, localBox);
  const g = computeWaterDropGeometryTransform(cfg, localBox);
  const halfW = g.w * 0.5 * g.sx;
  const halfH = g.h * 0.5 * g.sy;

  const lightOrbit = Math.max(46, Math.max(halfW, halfH) * 1.24 + 22);
  const lightX = g.cx + optics.lx * lightOrbit;
  const lightY = g.cy + optics.ly * lightOrbit;

  const shEdgeDist = optics.shadow.scale * Math.min(g.w, g.h) * 0.5 + Math.hypot(optics.shadow.dx, optics.shadow.dy) * 0.5;
  const shadowX = g.cx + optics.sx * shEdgeDist;
  const shadowY = g.cy + optics.sy * shEdgeDist;

  const curvAngle = -Math.PI * 0.25;
  const curvRad = clamp(0.62 + cfg.curvature * 0.22, 0.56, 1.08);
  const curvX = g.cx + Math.cos(curvAngle) * halfW * curvRad;
  const curvY = g.cy + Math.sin(curvAngle) * halfH * curvRad;

  return [
    {
      id: 'height',
      label: 'Altura',
      x: g.cx,
      y: g.anchorY - g.h * g.sy * ((g.anchorY - localBox.minY) / g.h),
      color: '#38BDF8',
    },
    {
      id: 'width',
      label: 'Largura',
      x: g.cx + halfW,
      y: g.cy,
      color: '#38BDF8',
    },
    {
      id: 'curvature',
      label: 'Curvatura',
      x: curvX,
      y: curvY,
      color: '#A78BFA',
    },
    {
      id: 'specular',
      label: 'Reflexo',
      x: optics.primarySpec.cx,
      y: optics.primarySpec.cy,
      color: '#FFFFFF',
    },
    {
      id: 'light',
      label: 'Luz',
      x: lightX,
      y: lightY,
      color: '#FDE047',
      anchorX: g.cx,
      anchorY: g.cy,
    },
    {
      id: 'shadow',
      label: 'Sombra',
      x: shadowX,
      y: shadowY,
      color: '#94A3B8',
      anchorX: g.cx,
      anchorY: g.cy,
    },
  ];
}

/**
 * Applies a direct handle drag in object-local coordinates, returning an updated
 * normalized waterDrop configuration patch.
 */
export function applyWaterDropHandleDrag(cfgInput, handleId, localPt, localBox) {
  const c = normalizeWaterDropConfig(cfgInput);
  if (!localPt || !localBox) return c;
  const w = Math.max(12, localBox.width);
  const h = Math.max(12, localBox.height);
  const cx = localBox.minX + w * 0.5;
  const cy = localBox.minY + h * 0.5;
  const rx = w * 0.5;
  const ry = h * 0.5;

  if (handleId === 'height') {
    const dist = Math.max(8, Math.abs(cy + ry * clamp(c.baseFlattening * 0.85, 0, 0.85) - localPt.y));
    const baseSpan = Math.max(10, h * (0.5 + 0.5 * clamp(c.baseFlattening * 0.85, 0, 0.85)));
    const nextH = clamp(dist / baseSpan, 0.35, 1.85);
    return normalizeWaterDropConfig({ ...c, heightScale: Number(nextH.toFixed(3)) });
  }

  if (handleId === 'width') {
    const halfSpan = Math.max(8, Math.abs(localPt.x - cx));
    const nextW = clamp(halfSpan / Math.max(6, rx), 0.35, 1.85);
    return normalizeWaterDropConfig({ ...c, widthScale: Number(nextW.toFixed(3)) });
  }

  if (handleId === 'curvature') {
    const normD = Math.hypot((localPt.x - cx) / Math.max(8, rx * c.widthScale), (localPt.y - cy) / Math.max(8, ry * c.heightScale));
    const nextCurv = clamp((normD - 0.52) / 0.28, 0, 2.0);
    const nextVol = clamp(0.6 + nextCurv * 0.45, 0, 2.0);
    return normalizeWaterDropConfig({
      ...c,
      curvature: Number(nextCurv.toFixed(2)),
      volume: Number(nextVol.toFixed(2)),
    });
  }

  if (handleId === 'specular') {
    const lightRad = (c.lightAngle * Math.PI) / 180;
    const elevFactor = clamp(1.18 - c.lightElevation * 0.68, 0.35, 1.1);
    const lightBias = clamp(Math.hypot(c.lightX, c.lightY) / 1.1, 0.25, 1.35);
    const reach = clamp(0.38 * elevFactor + 0.12 * lightBias, 0.18, 0.56);
    const baseSpecX = cx + Math.cos(lightRad) * rx * reach;
    const baseSpecY = cy + Math.sin(lightRad) * ry * reach;
    const ox = clamp((localPt.x - baseSpecX) / rx, -0.65, 0.65);
    const oy = clamp((localPt.y - baseSpecY) / ry, -0.65, 0.65);
    return normalizeWaterDropConfig({
      ...c,
      specularOffsetX: Number(ox.toFixed(3)),
      specularOffsetY: Number(oy.toFixed(3)),
    });
  }

  if (handleId === 'light') {
    const dx = localPt.x - cx;
    const dy = localPt.y - cy;
    const dist = Math.hypot(dx, dy);
    if (dist < 1) return c;
    const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
    const normR = Math.max(40, Math.max(rx * c.widthScale, ry * c.heightScale) * 1.24 + 22);
    const lx = clamp((dx / normR) * 0.9, -1.5, 1.5);
    const ly = clamp((dy / normR) * 0.9, -1.5, 1.5);
    const elev = clamp(1.1 - clamp(dist / (normR * 1.45), 0.15, 0.95), 0.15, 1.0);
    return normalizeWaterDropConfig({
      ...c,
      lightX: Number(lx.toFixed(3)),
      lightY: Number(ly.toFixed(3)),
      lightAngle: Number(wrapDeg(angle).toFixed(1)),
      lightElevation: Number(elev.toFixed(2)),
      shadowDirection: c.shadowFollowLight ? Number(wrapDeg(angle + 180).toFixed(1)) : c.shadowDirection,
    });
  }

  if (handleId === 'shadow') {
    const dx = localPt.x - cx;
    const dy = localPt.y - cy;
    const dist = Math.hypot(dx, dy);
    if (dist < 2) return c;
    const dirDeg = (Math.atan2(dy, dx) * 180) / Math.PI;
    const baseR = Math.min(rx, ry);
    const nextDist = clamp((dist - baseR * 0.95) * 0.9, 0, 80);
    const nextSpread = clamp(0.85 + (dist / Math.max(18, baseR)) * 0.25, 0.5, 1.8);
    return normalizeWaterDropConfig({
      ...c,
      shadowDirection: Number(wrapDeg(dirDeg).toFixed(1)),
      shadowFollowLight: false,
      shadowDistance: Number(nextDist.toFixed(1)),
      shadowSpread: Number(nextSpread.toFixed(2)),
    });
  }

  return c;
}
