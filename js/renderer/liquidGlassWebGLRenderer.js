import {
  buildGlassLensNormalField,
  computeGlassThermalState,
  computeRefractedBackgroundLights,
  generateRainbowSpectrumStops,
  getRainbowSpectrumSignature,
} from '../geometry/liquidGlassEngine.js';
import { parseColorString } from '../color/colorEngine.js';
import { clamp } from '../geometry/math.js';
import { boundsOverlap, isBoundsInViewport } from './liquidGlassSharedBackdrop.js';

const VERT_SRC = `#version 300 es
precision highp float;

// Unit quad [0..1]
in vec2 a_pos;

uniform vec2 u_viewportSize;   // CSS px
uniform vec2 u_pan;            // CSS px
uniform float u_zoom;

// Local box of object [minX, minY, width, height] + optional expand pad
uniform vec4 u_localRect;
// Object local -> world affine matrix [a, b, c, d, e, f]
uniform float u_worldMat[6];
// Screen-space blit mode (when drawing fullscreen/band quads directly)
uniform int u_isWorldRect;
uniform vec4 u_worldRect;      // [x, y, width, height]

out vec2 v_uv;          // [0..1] inside unexpanded localBox (or quad)
out vec2 v_localPos;    // object local coords
out vec2 v_worldPos;    // world coords

void main() {
  vec2 wp;
  if (u_isWorldRect == 1) {
    wp = u_worldRect.xy + a_pos * u_worldRect.zw;
    v_uv = a_pos;
    v_localPos = wp;
  } else {
    vec2 lp = u_localRect.xy + a_pos * u_localRect.zw;
    wp = vec2(
      u_worldMat[0] * lp.x + u_worldMat[2] * lp.y + u_worldMat[4],
      u_worldMat[1] * lp.x + u_worldMat[3] * lp.y + u_worldMat[5]
    );
    v_uv = a_pos;
    v_localPos = lp;
  }
  v_worldPos = wp;

  vec2 sp = wp * u_zoom + u_pan;
  vec2 clip = (sp / u_viewportSize) * 2.0 - 1.0;
  gl_Position = vec4(clip.x, -clip.y, 0.0, 1.0);
}
`;

// Fast soft-shadow / thermal outer-aura pass using cached mask texture
const SHADOW_FRAG_SRC = `#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 outColor;

uniform sampler2D u_maskTex;
uniform vec2 u_localSize;      // localBox width, height
uniform vec2 u_offset;         // offset in local coords
uniform float u_blurRadius;    // in local coords
uniform vec4 u_color;          // rgb, alpha
uniform float u_isAura;        // 1.0 = screen blend glow aura, 0.0 = outer drop shadow
uniform float u_expandPad;     // padding added outside [0..1] UV

vec2 toMaskUv(vec2 uv) {
  vec2 expandedSize = u_localSize + vec2(u_expandPad * 2.0);
  vec2 p = uv * expandedSize - vec2(u_expandPad);
  return (p - u_offset) / max(vec2(1.0), u_localSize);
}

float sampleMask(vec2 muv) {
  if (muv.x < 0.0 || muv.x > 1.0 || muv.y < 0.0 || muv.y > 1.0) return 0.0;
  return texture(u_maskTex, muv).a;
}

void main() {
  vec2 selfMuv = toMaskUv(v_uv) + u_offset / max(vec2(1.0), u_localSize);
  float selfA = sampleMask(selfMuv);

  // 12-tap Vogel disc blur for smooth outer shadow / radiative thermal aura
  float acc = 0.0;
  vec2 baseMuv = toMaskUv(v_uv);
  vec2 texScale = vec2(u_blurRadius) / max(vec2(1.0), u_localSize);

  const int TAPS = 12;
  for (int i = 0; i < TAPS; i++) {
    float fi = float(i) + 0.5;
    float r = sqrt(fi / float(TAPS));
    float a = fi * 2.39996323; // golden angle
    vec2 off = vec2(cos(a), sin(a)) * r * texScale;
    acc += sampleMask(baseMuv + off);
  }
  float blurred = acc / float(TAPS);

  // Outer-only mask (do not darken glass interior for shadow)
  float outerFactor = u_isAura > 0.5 ? blurred : blurred * (1.0 - selfA);
  float alpha = clamp(outerFactor * u_color.a, 0.0, 1.0);
  if (alpha < 0.003) discard;
  outColor = vec4(u_color.rgb * alpha, alpha);
}
`;

// Fullscreen/rect blit shader (premultiplied RGBA)
const BLIT_FRAG_SRC = `#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 outColor;

uniform sampler2D u_tex;
uniform float u_flipY;

void main() {
  vec2 uv = u_flipY > 0.5 ? vec2(v_uv.x, 1.0 - v_uv.y) : v_uv;
  outColor = texture(u_tex, uv);
}
`;

// Main single-pass GPU Liquid Glass optical fragment shader
const GLASS_FRAG_SRC = `#version 300 es
precision highp float;

in vec2 v_uv;
in vec2 v_localPos;
in vec2 v_worldPos;
out vec4 outColor;

uniform sampler2D u_backdropTex;
uniform sampler2D u_maskTex;
uniform sampler2D u_normalTex;

uniform vec4 u_backdropRect;   // world [x, y, width, height]
uniform vec4 u_localRect;      // local [minX, minY, width, height]
uniform vec3 u_canvasBg;
uniform float u_objOpacity;

// Optical parameters
uniform float u_blur;          // world px
uniform float u_refraction;    // 0..200
uniform float u_ior;           // 0.0..8.0 (n2)
uniform float u_iorIncident;   // 0.0..8.0 (n1)
uniform float u_snellThetaRad; // 0..89 deg in radians
uniform float u_snellGainScale;// 0.0..4.0
uniform int u_snellMode;       // 0=snell, 1=paraxial, 2=hyperbolic
uniform float u_cauchyB;       // 0.0..0.25 um^2
uniform float u_fresnelPower;  // 0.5..12.0
uniform float u_tirStrength;   // 0.0..1.0
uniform float u_edgeRefract;   // 0.2..4.0
uniform float u_dispersion;    // 0..2.5
uniform int u_dispersionLines; // 3..256 distinct refracted spectral color lines
uniform int u_exportPrecision; // 1=preserve exact filtered sampling for all 3..256 lines (no jitter smear)
uniform int u_rainbowEnabled;  // 0=physical Cauchy, 1=rainbow LUT (3..100 colors)
uniform float u_rainbowSpread; // 0.2..4.0 gradient width across refraction & bevels
uniform sampler2D u_rainbowTex;// 1D LUT RGBA texture encoding exact 3..100 color stops
uniform float u_saturation;    // 0.4..3.0
uniform float u_brightness;    // 0.5..1.8
uniform float u_lightRefract;  // 0..2.5
uniform float u_frostGrain;    // 0..0.5
uniform float u_pixelate;      // 0..64 world px mosaic cell size
uniform float u_pixelateOpacity; // 0..1 mosaic blend strength

// Physical volume, absorption, distortion & dual lighting
uniform float u_thickness;     // 0.1..4.0
uniform float u_volume;        // 0..2.0
uniform float u_distortion;    // 0..2.5
uniform float u_absorption;    // 0..1.0
uniform float u_fresnel;       // 0..2.0
uniform float u_secLightIntensity; // 0..1.0
uniform float u_secLightAngleRad;
uniform float u_innerShadowOpacity; // 0..0.9
uniform float u_transparencyGradient; // 0..1.0
uniform float u_edgeThickness; // 0..12
uniform vec3 u_edgeColor;
uniform float u_edgeOpacity;   // 0..1.0

// Surface tint, sheen & rim
uniform vec4 u_tint;           // rgb, opacity
uniform float u_specIntensity; // 0..1
uniform float u_specAngleRad;
uniform float u_innerGlow;     // 0..1

// Optional solid keepObjectFill
uniform int u_hasKeepFill;
uniform vec4 u_keepFill;       // rgb, opacity

// Thermal blackbody state (0..3000 C)
uniform float u_thermalGlow;   // 0..1
uniform float u_thermalShimmer;// 0..14
uniform vec3 u_thermalCore;
uniform vec3 u_thermalMid;
uniform vec3 u_thermalOuter;
uniform int u_heatZoneCount;
uniform vec4 u_heatZones[6];       // [nx, ny, radiusNorm, glowIntensity]
uniform vec3 u_heatZoneCores[6];
uniform vec3 u_heatZoneMids[6];

// Analytical refracted background lights (lobes + opposite-rim caustics)
uniform int u_lobeCount;
uniform vec4 u_lobes[4];           // [cx, cy, rx, ry] in local space
uniform vec4 u_lobeColors[4];      // [r, g, b, opacity]
uniform float u_lobeAngles[4];

uniform int u_arcCount;
uniform vec4 u_arcs[4];            // [cx, cy, rx, ry]
uniform vec4 u_arcColors[4];       // [r, g, b, opacity]
uniform vec2 u_arcMeta[4];         // [angleRad, dispOffset]
uniform float u_arcDispOp[4];

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

vec3 sampleBackdrop(vec2 worldPt) {
  vec2 buv = (worldPt - u_backdropRect.xy) / max(vec2(1.0), u_backdropRect.zw);
  vec2 clamped = clamp(buv, vec2(0.001), vec2(0.999));
  if (u_pixelate >= 1.5 && u_pixelateOpacity > 0.005) {
    vec2 cellSize = vec2(max(1.5, u_pixelate));
    vec2 snappedWorld = (floor(worldPt / cellSize) + 0.5) * cellSize;
    vec2 puv = clamp((snappedWorld - u_backdropRect.xy) / max(vec2(1.0), u_backdropRect.zw), vec2(0.001), vec2(0.999));
    vec4 pc = texture(u_backdropTex, vec2(puv.x, 1.0 - puv.y));
    vec3 pixCol = pc.rgb + u_canvasBg * (1.0 - pc.a);
    if (u_pixelateOpacity >= 0.995) {
      return pixCol;
    }
    vec4 c = texture(u_backdropTex, vec2(clamped.x, 1.0 - clamped.y));
    vec3 sharpCol = c.rgb + u_canvasBg * (1.0 - c.a);
    return mix(sharpCol, pixCol, u_pixelateOpacity);
  }
  vec4 c = texture(u_backdropTex, vec2(clamped.x, 1.0 - clamped.y));
  return c.rgb + u_canvasBg * (1.0 - c.a);
}

vec3 sampleBlurredBackdrop(vec2 worldPt, float blurPx) {
  if (blurPx < 0.35) return sampleBackdrop(worldPt);
  vec3 acc = vec3(0.0);
  const int TAPS = 12;
  for (int i = 0; i < TAPS; i++) {
    float fi = float(i) + 0.5;
    float r = sqrt(fi / float(TAPS)) * blurPx;
    float a = fi * 2.39996323;
    acc += sampleBackdrop(worldPt + vec2(cos(a), sin(a)) * r);
  }
  return acc / float(TAPS);
}

vec3 sampleBlurredBackdropFast(vec2 worldPt, float blurPx) {
  if (blurPx < 0.35) return sampleBackdrop(worldPt);
  float r = blurPx * 0.62;
  return (
    sampleBackdrop(worldPt) * 0.28 +
    sampleBackdrop(worldPt + vec2(r, 0.0)) * 0.18 +
    sampleBackdrop(worldPt - vec2(r, 0.0)) * 0.18 +
    sampleBackdrop(worldPt + vec2(0.0, r)) * 0.18 +
    sampleBackdrop(worldPt - vec2(0.0, r)) * 0.18
  );
}

// Ultra-light 3-tap kernel for high-line-count (up to 256 bands) chromatic dispersion on mobile GPUs
vec3 sampleBlurredBackdropChroma(vec2 worldPt, float blurPx) {
  if (blurPx < 0.45) return sampleBackdrop(worldPt);
  float r = blurPx * 0.48;
  return (
    sampleBackdrop(worldPt) * 0.48 +
    sampleBackdrop(worldPt + vec2(r, r * 0.5)) * 0.26 +
    sampleBackdrop(worldPt - vec2(r, r * 0.5)) * 0.26
  );
}

// Crisp perceptual spectral line RGB (700nm red -> orange -> yellow -> green -> cyan -> blue -> indigo -> 380nm violet)
vec3 spectralLineRgb(float t) {
  float tc = clamp(t, 0.0, 1.0);
  float r = clamp(exp(-pow((tc - 0.10) / 0.16, 2.0)) + 0.62 * exp(-pow((tc - 0.92) / 0.12, 2.0)) + 0.52 * exp(-pow((tc - 0.28) / 0.13, 2.0)), 0.0, 1.0);
  float g = clamp(exp(-pow((tc - 0.44) / 0.18, 2.0)) + 0.72 * exp(-pow((tc - 0.28) / 0.13, 2.0)) + 0.48 * exp(-pow((tc - 0.58) / 0.11, 2.0)), 0.0, 1.0);
  float b = clamp(exp(-pow((tc - 0.74) / 0.17, 2.0)) + 0.85 * exp(-pow((tc - 0.90) / 0.14, 2.0)) + 0.42 * exp(-pow((tc - 0.58) / 0.11, 2.0)), 0.0, 1.0);
  return max(vec3(0.02), vec3(r, g, b));
}

vec3 applySatBright(vec3 c, float sat, float bright) {
  float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
  vec3 s = mix(vec3(luma), c, sat);
  return clamp(s * bright, 0.0, 1.6);
}

float ellipseFalloff(vec2 p, vec2 center, vec2 radii, float angleRad) {
  vec2 d = p - center;
  float ca = cos(-angleRad);
  float sa = sin(-angleRad);
  vec2 rot = vec2(d.x * ca - d.y * sa, d.x * sa + d.y * ca);
  vec2 n = rot / max(vec2(2.0), radii);
  return length(n);
}

float snellDevEq(float n2, float n1, float thetaRad, int mode, float gainScale) {
  float nc1 = max(0.01, clamp(n1, 0.0, 8.0));
  float nc2 = clamp(n2, 0.0, 8.0);
  if (gainScale <= 0.0001 || abs(nc2 - nc1) <= 0.001) return 0.0;
  float th = clamp(thetaRad, 0.001, 1.5533);
  if (mode == 1) {
    float thetaT = clamp(th * (nc1 / max(0.05, nc2)), 0.0, 1.5533);
    return clamp((th - thetaT) * 1.15, -1.85, 2.4) * gainScale;
  }
  float sinI = sin(th);
  float dev = 0.0;
  if (nc2 < nc1) {
    float thetaT = asin(clamp((sinI * nc1) / max(0.05, nc2), 0.0, 0.995));
    dev = -min(1.85, tan(max(0.0, thetaT - th)) * 0.45);
  } else {
    float thetaT = asin(clamp((sinI * nc1) / max(0.05, nc2), 0.0, 0.9999));
    dev = tan(max(0.0, th - thetaT));
  }
  if (mode == 2) {
    dev *= 1.0 + min(1.6, abs(nc2 - nc1) * 0.35);
  }
  return dev * gainScale;
}

float snellDev(float n) {
  return snellDevEq(n, u_iorIncident, u_snellThetaRad, u_snellMode, u_snellGainScale);
}

float computeSnellGainGlsl(float ior) {
  float crownRef = max(0.0001, snellDevEq(1.52, 1.0, 0.76794487, 0, 1.0));
  return snellDev(ior) / crownRef;
}

float computeHarmonicLensScaleGlsl(float refraction, float ior, float edgeRefract) {
  float r = clamp(refraction, 0.0, 200.0);
  float refractEase;
  if (r <= 50.0) {
    float rNorm = r / 50.0;
    refractEase = r * (0.40 + 0.82 * pow(rNorm, 1.65));
  } else {
    float extra = (r - 50.0) / 50.0;
    refractEase = 61.0 + extra * 92.0 + pow(extra, 1.15) * 18.0;
  }
  float e = clamp(edgeRefract, 0.2, 4.0);
  float edgeFactor = 0.65 + 0.24 * e + 0.08 * pow(max(0.0, e - 1.5), 1.4);
  return refractEase * edgeFactor * computeSnellGainGlsl(ior);
}

float computeHarmonicDispersionGlsl(float d) {
  float dc = clamp(d, 0.0, 2.5);
  return pow(dc / 2.5, 1.35) * 2.5;
}

// Exact unpolarized dielectric Fresnel R = 0.5 * (Rs + Rp) with TIR handling
float exactDielectricFresnel(float cosI, float n1, float n2, float tirStrength, out float cosTOut, out bool isTirOut) {
  float cI = clamp(cosI, 0.0, 1.0);
  float sN1 = max(0.01, n1);
  float sN2 = max(0.01, n2);
  float eta = sN1 / sN2;
  float sinISq = max(0.0, 1.0 - cI * cI);
  float sinTSq = eta * eta * sinISq;
  if (sinTSq >= 1.0) {
    float r0 = pow((sN1 - sN2) / max(0.02, sN1 + sN2), 2.0);
    cosTOut = 0.0;
    isTirOut = true;
    return clamp(r0 + (1.0 - r0) * clamp(tirStrength, 0.0, 1.0), 0.0, 1.0);
  }
  float cT = sqrt(max(0.0, 1.0 - sinTSq));
  float rsDen = sN1 * cI + sN2 * cT;
  float rpDen = sN2 * cI + sN1 * cT;
  float rs = rsDen > 0.0001 ? pow((sN1 * cI - sN2 * cT) / rsDen, 2.0) : 0.0;
  float rp = rpDen > 0.0001 ? pow((sN2 * cI - sN1 * cT) / rpDen, 2.0) : 0.0;
  cosTOut = cT;
  isTirOut = false;
  return clamp(0.5 * (rs + rp), 0.0, 1.0);
}

// Physical 3D slab ray-trace through glass thickness along refract(I, N, eta)
vec2 traceOpticalRay(vec3 N, float n1, float n2, float slabThick, float tirStrength) {
  vec3 I = vec3(0.0, 0.0, -1.0);
  float cI = clamp(dot(-I, N), 0.02, 1.0);
  float sN1 = max(0.01, n1);
  float sN2 = max(0.01, n2);
  float eta = sN1 / sN2;
  float sinTSq = eta * eta * max(0.0, 1.0 - cI * cI);
  if (u_snellMode != 1 && sinTSq >= 1.0) {
    vec3 R = reflect(I, N);
    return R.xy * slabThick * (0.65 * clamp(tirStrength, 0.0, 1.0));
  }
  vec3 T = refract(I, N, eta);
  if (u_snellMode == 1) {
    T = normalize(vec3(N.xy * (1.0 - eta) * 0.92, -1.0));
  } else if (u_snellMode == 2) {
    T.xy *= 1.0 + min(1.5, abs(sN2 - sN1) * 0.35);
  }
  float invTz = 1.0 / max(0.22, -T.z);
  return T.xy * invTz * slabThick;
}

// Synthetic studio softbox / horizon environment reflection for curved glass sheen
vec3 sampleStudioEnvironment(vec3 reflDir, float keyAngleRad, float secAngleRad) {
  vec2 d = reflDir.xy;
  float up = clamp(reflDir.z * 0.5 + 0.5, 0.0, 1.0);
  vec2 kDir = vec2(cos(keyAngleRad), sin(keyAngleRad));
  vec2 sDir = vec2(cos(secAngleRad), sin(secAngleRad));
  float keyBox = smoothstep(0.18, 0.92, dot(normalize(d + vec2(0.0001)), kDir) * 0.5 + 0.5);
  float secBox = smoothstep(0.45, 0.96, dot(normalize(d + vec2(0.0001)), sDir) * 0.5 + 0.5);
  float horizon = exp(-abs(reflDir.z - 0.16) * 5.2);
  vec3 sky = mix(vec3(0.18, 0.24, 0.34), vec3(0.92, 0.96, 1.0), up);
  return sky * 0.42 + vec3(1.0, 0.99, 0.96) * keyBox * 0.85 + vec3(0.76, 0.88, 1.0) * secBox * 0.48 + vec3(0.90, 0.95, 1.0) * horizon * 0.55;
}

void main() {
  float maskA = texture(u_maskTex, v_uv).a;
  if (maskA < 0.005) discard;

  // Curved 3D Snell meniscus normal sample (RG = Snell deflection around 128/255, B = meniscus elevation 0..1)
  vec4 nSamp = texture(u_normalTex, v_uv);
  vec2 nVec = (nSamp.rg - (128.0 / 255.0)) * 2.0; // approx [-0.97..0.97]
  float meniscusH = clamp(nSamp.b, 0.0, 1.0);

  // Finite-difference elevation gradient reinforces 3D normal across smooth domes, bevels & ripples
  vec2 nStep = vec2(1.5) / max(vec2(16.0), u_localRect.zw);
  float hL = texture(u_normalTex, clamp(v_uv - vec2(nStep.x, 0.0), 0.0, 1.0)).b;
  float hR = texture(u_normalTex, clamp(v_uv + vec2(nStep.x, 0.0), 0.0, 1.0)).b;
  float hU = texture(u_normalTex, clamp(v_uv - vec2(0.0, nStep.y), 0.0, 1.0)).b;
  float hD = texture(u_normalTex, clamp(v_uv + vec2(0.0, nStep.y), 0.0, 1.0)).b;
  vec2 hGrad = vec2(hL - hR, hU - hD) * (1.35 + u_volume * 0.65);

  // Compose clean 3D surface normal N pointing toward viewer (+Z)
  vec2 slope2d = nVec * (0.82 + 0.24 * clamp(u_edgeRefract, 0.2, 4.0)) + hGrad * 0.45;
  float slopeLen = length(slope2d);
  if (slopeLen > 0.94) slope2d *= 0.94 / slopeLen;
  vec3 N = normalize(vec3(-slope2d.x, -slope2d.y, sqrt(max(0.08, 1.0 - dot(slope2d, slope2d)))));
  float nMag = clamp(length(slope2d), 0.0, 0.98);

  // True Snell deviation gain & progressive natural-to-exaggerated harmonic scale
  float snellGain = computeSnellGainGlsl(u_ior);
  float lensScale = computeHarmonicLensScaleGlsl(u_refraction, u_ior, u_edgeRefract);
  float dispEase = computeHarmonicDispersionGlsl(u_dispersion);

  // Physical slab thickness (modulated by meniscus height, thickness, volume, and refraction)
  float safeN1 = max(0.01, u_iorIncident);
  float safeN2 = max(0.01, u_ior);
  float minDim = max(16.0, min(u_localRect.z, u_localRect.w));
  float slabThickPx = max(0.0, lensScale) * (0.58 + u_thickness * 0.52) * mix(0.42, 1.25, meniscusH) * (0.82 + u_volume * 0.28);
  // Subtle optical barrel/pincushion magnification proportional to distortion & curvature
  vec2 centeredUv = v_uv - 0.5;
  float r2 = dot(centeredUv, centeredUv);
  vec2 lensRadialDist = -centeredUv * (r2 * minDim * 0.14 * clamp(u_distortion, 0.0, 2.5) * clamp(u_refraction / 32.0, 0.0, 3.6));

  // Exact unpolarized Fresnel reflectance + optical path length
  float cosT = 1.0;
  bool isTirLocal = false;
  float fresnelExact = exactDielectricFresnel(N.z, safeN1, safeN2, u_tirStrength, cosT, isTirLocal);
  float f0 = pow((safeN1 - safeN2) / max(0.02, safeN1 + safeN2), 2.0);
  float fresnelSchlick = f0 + (1.0 - f0) * pow(1.0 - clamp(N.z, 0.0, 1.0), clamp(u_fresnelPower, 0.5, 12.0));
  bool isTirGlobal = (u_ior < u_iorIncident) && (safeN1 * sin(u_snellThetaRad) >= safeN2);
  float fresnel = (isTirLocal || isTirGlobal)
    ? clamp(f0 + (1.0 - f0) * u_tirStrength, 0.0, 1.0)
    : clamp(mix(fresnelExact, fresnelSchlick, 0.35) * (0.55 + u_fresnel * 0.72), 0.0, 1.0);

  // Two-interface optical ray displacement in world space
  vec2 rayOff = traceOpticalRay(N, safeN1, safeN2, slabThickPx * max(0.0, u_snellGainScale), u_tirStrength);
  float rayBlend = clamp(abs(u_ior - u_iorIncident) * 1.4, 0.0, 1.0);
  vec2 primaryDisp = mix(nVec * lensScale, rayOff * (0.85 + 0.35 * clamp(u_edgeRefract, 0.2, 4.0)), 0.72 * rayBlend + 0.28) + lensRadialDist;

  // Convective thermal heat shimmer wave (320..3000 C)
  vec2 shimmer = vec2(0.0);
  if (u_thermalShimmer > 0.1) {
    float wx = sin(v_localPos.y * 0.08 + v_localPos.x * 0.03) * 0.6 + sin(v_localPos.y * 0.19) * 0.4;
    float wy = cos(v_localPos.x * 0.07 - v_localPos.y * 0.04) * 0.6 + cos(v_localPos.x * 0.17) * 0.4;
    shimmer = vec2(wx, wy) * u_thermalShimmer * 0.65;
  }

  // Optional frost micro-grain jitter
  vec2 grainOff = vec2(0.0);
  if (u_frostGrain > 0.01) {
    float gx = hash21(floor(v_localPos * 0.85)) - 0.5;
    float gy = hash21(floor(v_localPos * 0.85) + 17.3) - 0.5;
    grainOff = vec2(gx, gy) * u_frostGrain * 22.0;
  }

  // Slightly clearer center, softer frosted bevel scattering for realistic glass optics
  float blurWorld = u_blur * (0.64 + 0.24 * (1.0 - meniscusH));
  vec2 baseOff = primaryDisp + shimmer + grainOff;

  vec3 col;
  if ((u_dispersion > 0.02 || u_cauchyB > 0.002) && u_refraction >= 1.2 && abs(u_ior - u_iorIncident) > 0.005) {
    // Physical Cauchy wavelength dispersion: n(lambda) = n_d + B / lambda^2
    float deltaN = clamp((dispEase * 0.22 + u_cauchyB * 1.15) * max(0.08, abs(u_ior - u_iorIncident)), 0.012, 0.78);
    float cDeltaR = u_cauchyB * (1.0 / (0.65 * 0.65) - 1.0 / (0.55 * 0.55));
    float cDeltaB = u_cauchyB * (1.0 / (0.45 * 0.45) - 1.0 / (0.55 * 0.55));
    float nR = max(0.05, u_ior - deltaN * 0.52 + cDeltaR * 1.45);
    float nB = min(8.0, u_ior + deltaN * 0.88 + cDeltaB * 1.45);

    int lines = clamp(u_dispersionLines, 3, 256);
    float denom = float(max(1, lines - 1));
    bool fastSingleTap = (u_exportPrecision == 0) && (lines > 48);
    if (u_rainbowEnabled == 1) {
      // Wide multi-line physical spectral fan across the 3..100-color rainbow LUT (up to 256 refracted lines)
      float wideFactor = 1.35 + u_rainbowSpread * 1.45;
      float nLo = mix(u_ior, nR, wideFactor);
      float nHi = mix(u_ior, nB, wideFactor);
      vec2 dispSpan = primaryDisp * (0.36 + 0.34 * dispEase) * wideFactor;
      float minSpanPx = max(5.5, (3.2 + u_rainbowSpread * 3.8) * dispEase * (0.55 + nMag));
      vec2 dirN = nMag > 0.01 ? normalize(slope2d) : vec2(cos(u_specAngleRad), sin(u_specAngleRad));
      if (length(dispSpan) < minSpanPx) dispSpan = dirN * minSpanPx;

      vec3 acc = vec3(0.0);
      vec3 wSum = vec3(0.0);
      for (int bi = 0; bi < 256; bi++) {
        if (bi >= lines) break;
        float bt = float(bi) / denom;
        float nLam = mix(nLo, nHi, bt);
        vec2 rLam = traceOpticalRay(N, safeN1, nLam, slabThickPx * max(0.0, u_snellGainScale), u_tirStrength);
        vec2 offLam = mix(primaryDisp + dispSpan * (bt - 0.5) * 1.65, rLam + lensRadialDist + dispSpan * (bt - 0.5) * 0.90, 0.58) + shimmer + grainOff;
        vec3 sCol;
        if (fastSingleTap) {
          vec2 blurJ = vec2(0.0);
          if (blurWorld >= 0.45) {
            float ja = float(bi) * 2.39996323;
            float jr = sqrt(fract(float(bi) * 0.61803399)) * blurWorld * 0.72;
            blurJ = vec2(cos(ja), sin(ja)) * jr;
          }
          sCol = sampleBackdrop(v_worldPos + offLam + blurJ);
        } else {
          sCol = sampleBlurredBackdropChroma(v_worldPos + offLam, blurWorld);
        }
        vec3 lutCol = texture(u_rainbowTex, vec2(bt, 0.5)).rgb;
        vec3 w = max(vec3(0.03), lutCol);
        acc += sCol * w;
        wSum += w;
      }
      col = acc / max(vec3(0.001), wSum);
    } else {
      // Multi-line perceptual Cauchy spectral refraction (up to 256 distinct color lines)
      vec3 acc = vec3(0.0);
      vec3 wSum = vec3(0.0);
      vec2 dispDir = nMag > 0.01 ? normalize(slope2d) : vec2(cos(u_specAngleRad), sin(u_specAngleRad));
      float minChroma = clamp(dispEase * (1.4 + u_edgeRefract * 0.65) * (2.6 + u_cauchyB * 28.0) * (0.42 + nMag * 1.05), 1.5, 42.0);
      float nLo = max(0.05, u_ior - deltaN * 0.65 + cDeltaR * 1.6);
      float nHi = min(8.0, u_ior + deltaN * 1.05 + cDeltaB * 1.6);
      for (int bi = 0; bi < 256; bi++) {
        if (bi >= lines) break;
        float bt = float(bi) / denom;
        float nLam = mix(nLo, nHi, bt);
        vec2 rLam = traceOpticalRay(N, safeN1, nLam, slabThickPx * max(0.0, u_snellGainScale), u_tirStrength);
        vec2 offLam = mix(primaryDisp, rLam + lensRadialDist, 0.72) + dispDir * (bt - 0.5) * minChroma + shimmer + grainOff;
        vec3 sCol;
        if (fastSingleTap) {
          vec2 blurJ = vec2(0.0);
          if (blurWorld >= 0.45) {
            float ja = float(bi) * 2.39996323;
            float jr = sqrt(fract(float(bi) * 0.61803399)) * blurWorld * 0.72;
            blurJ = vec2(cos(ja), sin(ja)) * jr;
          }
          sCol = sampleBackdrop(v_worldPos + offLam + blurJ);
        } else {
          sCol = sampleBlurredBackdropChroma(v_worldPos + offLam, blurWorld);
        }
        vec3 w = spectralLineRgb(bt);
        acc += sCol * w;
        wSum += w;
      }
      col = acc / max(vec3(0.001), wSum);
    }
  } else {
    col = sampleBlurredBackdrop(v_worldPos + baseOff, blurWorld);
  }

  col = applySatBright(col, u_saturation, u_brightness);

  // Subtle internal optical scatter bloom from bright refracted background pixels
  if (u_lightRefract > 0.02) {
    vec3 bloomSrc = sampleBlurredBackdrop(v_worldPos + baseOff * 0.62, blurWorld + 14.0);
    float bLuma = dot(bloomSrc, vec3(0.2126, 0.7152, 0.0722));
    float thresh = smoothstep(0.36, 0.94, bLuma);
    float bGain = clamp(u_lightRefract * (0.28 + u_refraction * 0.009), 0.0, 0.88);
    col = 1.0 - (1.0 - col) * (1.0 - bloomSrc * thresh * bGain);
  }

  // Optional keepObjectFill underneath tint & absorption
  if (u_hasKeepFill == 1 && u_keepFill.a > 0.005) {
    col = mix(col, u_keepFill.rgb, u_keepFill.a);
  }

  // Physical Beer-Lambert volumetric absorption along optical path length
  float opticalPathLen = (0.35 + u_thickness * 0.75) * (0.55 + 0.65 * meniscusH) / max(0.28, cosT);
  if (u_absorption > 0.01) {
    vec3 sigma = (vec3(1.0) - clamp(u_tint.rgb, 0.0, 1.0)) * (u_absorption * opticalPathLen * 1.45);
    col *= exp(-sigma);
  }

  // Translucent glass body tint with Beer-Lambert depth modulation
  if (u_tint.a > 0.005) {
    float depthTint = clamp(u_tint.a * (0.78 + 0.34 * meniscusH + 0.14 * clamp(u_thickness - 1.0, 0.0, 2.0)), 0.0, 0.95);
    col = mix(col, u_tint.rgb, depthTint);
  }

  // Energy-conserving Fresnel studio environment reflection along reflect(I, N)
  vec3 reflDir = reflect(vec3(0.0, 0.0, -1.0), N);
  if (abs(u_ior - u_iorIncident) > 0.01) {
    vec3 envCol = sampleStudioEnvironment(reflDir, u_specAngleRad, u_secLightAngleRad);
    float envMix = clamp(fresnel * (0.36 + 0.50 * u_specIntensity) * (0.72 + 0.28 * clamp(abs(snellGain), 0.0, 1.5)), 0.0, 0.56);
    col = mix(col * (1.0 - envMix * 0.16), envCol, envMix);
  }

  // Dual-light physically shaped specular lobes (GGX-like sharp key + soft secondary rim)
  vec3 V = vec3(0.0, 0.0, 1.0);
  if (u_specIntensity > 0.01) {
    vec3 keyL = normalize(vec3(-cos(u_specAngleRad) * 0.72, -sin(u_specAngleRad) * 0.72, 0.68));
    vec3 H1 = normalize(keyL + V);
    float ndh1 = max(0.0, dot(N, H1));
    float specSharp = pow(ndh1, mix(18.0, 72.0, clamp(1.0 - u_frostGrain * 1.8, 0.0, 1.0)));
    float specBroad = pow(ndh1, 6.0) * 0.32;
    vec2 dir = vec2(cos(u_specAngleRad), sin(u_specAngleRad));
    float proj = dot(v_uv - 0.5, dir) + 0.5;
    float gradSheen = (smoothstep(0.36, 0.0, proj) * 0.44 + smoothstep(0.70, 1.0, proj) * 0.18) * (0.55 + 0.45 * u_transparencyGradient);
    float totalKey = clamp((specSharp * 0.78 + specBroad + gradSheen) * u_specIntensity, 0.0, 0.90);
    col = 1.0 - (1.0 - col) * (1.0 - vec3(totalKey));
  }
  if (u_secLightIntensity > 0.01) {
    vec3 secL = normalize(vec3(-cos(u_secLightAngleRad) * 0.80, -sin(u_secLightAngleRad) * 0.80, 0.56));
    vec3 H2 = normalize(secL + V);
    float ndh2 = max(0.0, dot(N, H2));
    float secRim = pow(ndh2, 14.0) * 0.55 + pow(max(0.0, 1.0 - N.z), 2.4) * max(0.0, dot(normalize(N.xy + vec2(0.0001)), secL.xy)) * 0.62;
    vec3 secCol = vec3(0.86, 0.94, 1.0) * clamp(secRim * u_secLightIntensity, 0.0, 0.65);
    col = 1.0 - (1.0 - col) * (1.0 - secCol);
  }

  // Edge bevel proximity from mask finite difference + optical edgeThickness
  float edgePx = max(1.4, 1.6 + u_edgeThickness * 0.9);
  vec2 pxUv = vec2(edgePx) / max(vec2(12.0), u_localRect.zw);
  vec2 uvL = v_uv - vec2(pxUv.x, 0.0);
  vec2 uvR = v_uv + vec2(pxUv.x, 0.0);
  vec2 uvU = v_uv - vec2(0.0, pxUv.y);
  vec2 uvD = v_uv + vec2(0.0, pxUv.y);
  float mL = (uvL.x < 0.0 || uvL.x > 1.0 || uvL.y < 0.0 || uvL.y > 1.0) ? 0.0 : texture(u_maskTex, uvL).a;
  float mR = (uvR.x < 0.0 || uvR.x > 1.0 || uvR.y < 0.0 || uvR.y > 1.0) ? 0.0 : texture(u_maskTex, uvR).a;
  float mU = (uvU.x < 0.0 || uvU.x > 1.0 || uvU.y < 0.0 || uvU.y > 1.0) ? 0.0 : texture(u_maskTex, uvU).a;
  float mD = (uvD.x < 0.0 || uvD.x > 1.0 || uvD.y < 0.0 || uvD.y > 1.0) ? 0.0 : texture(u_maskTex, uvD).a;
  float rimAmt = clamp(1.0 - min(min(mL, mR), min(mU, mD)), 0.0, 1.0);

  // Subtle inner ambient occlusion shadow along steep recessed bevels
  if (u_innerShadowOpacity > 0.01 && rimAmt > 0.01) {
    vec2 keyDir = vec2(cos(u_specAngleRad), sin(u_specAngleRad));
    float shadowSide = clamp(dot(normalize(N.xy + vec2(0.0001)), keyDir) * 0.5 + 0.5, 0.0, 1.0);
    float occ = rimAmt * (0.35 + 0.65 * shadowSide) * u_innerShadowOpacity * 0.65;
    col *= 1.0 - clamp(occ, 0.0, 0.58);
  }

  // Transmitted edge caustic glow + crisp Fresnel rim highlight
  if (u_innerGlow > 0.01 && rimAmt > 0.01) {
    vec2 specDir = vec2(cos(u_specAngleRad), sin(u_specAngleRad));
    float edgeDir = dot(v_uv - 0.5, specDir) * 2.0;
    // Both illuminated entry rim and opposite caustic exit rim catch crisp light
    float keyCatch = clamp(0.5 - edgeDir * 0.5, 0.0, 1.0);
    float oppCaustic = pow(clamp(0.5 + edgeDir * 0.5, 0.0, 1.0), 2.2) * 0.62;
    float rimWeight = mix(0.28, 1.0, max(keyCatch, oppCaustic));
    float fresnelRim = mix(0.75, 1.25, clamp(fresnel * 2.4, 0.0, 1.0));
    float rimGlow = rimAmt * rimWeight * u_innerGlow * 0.78 * fresnelRim;
    col = 1.0 - (1.0 - col) * (1.0 - vec3(clamp(rimGlow, 0.0, 0.88)));
  }

  // Optical glass border stroke respecting edgeColor / edgeOpacity
  if (u_edgeOpacity > 0.01 && u_edgeThickness > 0.05 && rimAmt > 0.05) {
    float crispBorder = smoothstep(0.18, 0.82, rimAmt) * u_edgeOpacity * (0.55 + 0.45 * clamp(fresnel * 2.2, 0.0, 1.0));
    col = mix(col, u_edgeColor, clamp(crispBorder * 0.78, 0.0, 0.85));
  }

  // Prismatic chromatic edge bevel dispersion (cyan/rose/violet) driven harmonically by Fresnel & dispEase
  if (u_dispersion > 0.02 && rimAmt > 0.01) {
    float dispEdge = rimAmt * clamp(dispEase * (0.30 + 0.38 * clamp(fresnel * 2.6, 0.0, 1.0)), 0.0, 0.76);
    vec2 uvA = v_uv + pxUv * 1.4;
    vec2 uvB = v_uv - pxUv * 1.4;
    float mA = (uvA.x < 0.0 || uvA.x > 1.0 || uvA.y < 0.0 || uvA.y > 1.0) ? 0.0 : texture(u_maskTex, uvA).a;
    float mB = (uvB.x < 0.0 || uvB.x > 1.0 || uvB.y < 0.0 || uvB.y > 1.0) ? 0.0 : texture(u_maskTex, uvB).a;
    float sideA = clamp(mA - maskA + rimAmt * 0.65, 0.0, 1.0);
    float sideB = clamp(mB - maskA + rimAmt * 0.65, 0.0, 1.0);
    vec3 prism;
    if (u_rainbowEnabled == 1) {
      vec2 widePx = pxUv * (1.8 + u_rainbowSpread * 2.4);
      float wL = (v_uv.x - widePx.x < 0.0) ? 0.0 : texture(u_maskTex, v_uv - vec2(widePx.x, 0.0)).a;
      float wR = (v_uv.x + widePx.x > 1.0) ? 0.0 : texture(u_maskTex, v_uv + vec2(widePx.x, 0.0)).a;
      float wU = (v_uv.y - widePx.y < 0.0) ? 0.0 : texture(u_maskTex, v_uv - vec2(0.0, widePx.y)).a;
      float wD = (v_uv.y + widePx.y > 1.0) ? 0.0 : texture(u_maskTex, v_uv + vec2(0.0, widePx.y)).a;
      float wideRim = clamp(1.0 - min(min(wL, wR), min(wU, wD)), 0.0, 1.0);
      float specT = fract(atan(v_uv.y - 0.5, v_uv.x - 0.5) / 6.2831853 + 0.5 + fresnel * 0.45);
      float linT = clamp(dot(v_uv - 0.5, vec2(cos(u_specAngleRad), sin(u_specAngleRad))) * (0.95 / max(0.35, u_rainbowSpread * 0.55)) + 0.5, 0.0, 1.0);
      vec3 rbEdge = mix(
        texture(u_rainbowTex, vec2(specT, 0.5)).rgb,
        texture(u_rainbowTex, vec2(linT, 0.5)).rgb,
        0.55
      );
      vec3 rbOpp = texture(u_rainbowTex, vec2(fract(linT + 0.35), 0.5)).rgb;
      float bandOp = clamp(dispEase * (0.28 + 0.24 * clamp(u_rainbowSpread * 0.45, 0.1, 1.0)), 0.0, 0.82);
      float washOp = clamp(dispEase * (0.10 + 0.10 * clamp(u_rainbowSpread * 0.5, 0.1, 1.0)) * (0.35 + 0.65 * clamp(fresnel * 2.2 + meniscusH * 0.4, 0.0, 1.0)), 0.0, 0.42);
      prism = rbEdge * max(sideA, wideRim * 0.92) * bandOp
            + rbOpp * sideB * bandOp * 0.65
            + rbEdge * washOp;
    } else {
      prism = vec3(0.133, 0.827, 0.933) * sideA * dispEdge * 0.58
            + vec3(0.957, 0.247, 0.369) * sideB * dispEdge * 0.50;
      if (dispEase > 0.24) {
        prism += vec3(0.659, 0.333, 0.969) * rimAmt * dispEdge * 0.34;
      }
    }
    col = 1.0 - (1.0 - col) * (1.0 - clamp(prism, 0.0, 0.92));
  }

  // Analytical refracted background light lobes
  for (int i = 0; i < 4; i++) {
    if (i >= u_lobeCount) break;
    float d = ellipseFalloff(v_localPos, u_lobes[i].xy, u_lobes[i].zw, u_lobeAngles[i]);
    if (d < 1.0) {
      float fall = (1.0 - d) * (1.0 - d);
      vec3 lCol = mix(vec3(1.0), u_lobeColors[i].rgb, clamp(d * 1.15, 0.0, 1.0));
      float op = u_lobeColors[i].a * fall;
      col = 1.0 - (1.0 - col) * (1.0 - lCol * op);
    }
  }

  // Opposite-rim caustic focus crescents (+ chromatic dispersion split)
  for (int i = 0; i < 4; i++) {
    if (i >= u_arcCount) break;
    vec2 center = u_arcs[i].xy;
    vec2 radii = u_arcs[i].zw;
    float ang = u_arcMeta[i].x;
    float d = ellipseFalloff(v_localPos, center, radii, ang);
    if (d < 1.0) {
      float fall = pow(1.0 - d, 1.4);
      vec3 aCol = mix(vec3(1.0), u_arcColors[i].rgb, clamp(d * 1.1, 0.0, 1.0));
      float op = u_arcColors[i].a * fall;
      col = 1.0 - (1.0 - col) * (1.0 - aCol * op);
    }
    float dOff = u_arcMeta[i].y;
    float dOp = u_arcDispOp[i];
    if (dOp > 0.02 && dOff > 0.25) {
      float arcSpreadMult = u_rainbowEnabled == 1 ? (1.25 + u_rainbowSpread * 0.65) : 1.25;
      vec2 perp = vec2(-sin(ang), cos(ang)) * dOff * arcSpreadMult;
      float dc = ellipseFalloff(v_localPos, center - perp, radii, ang);
      float dm = ellipseFalloff(v_localPos, center + perp, radii, ang);
      if (dc < 1.0) {
        vec3 baseC = u_rainbowEnabled == 1 ? texture(u_rainbowTex, vec2(0.18, 0.5)).rgb : vec3(0.133, 0.827, 0.933);
        vec3 cCol = baseC * dOp * pow(1.0 - dc, 1.5);
        col = 1.0 - (1.0 - col) * (1.0 - cCol);
      }
      if (dm < 1.0) {
        vec3 baseM = u_rainbowEnabled == 1 ? texture(u_rainbowTex, vec2(0.82, 0.5)).rgb : vec3(0.957, 0.247, 0.369);
        vec3 mCol = baseM * dOp * 0.92 * pow(1.0 - dm, 1.5);
        col = 1.0 - (1.0 - col) * (1.0 - mCol);
      }
    }
  }

  // Uniform blackbody thermal glow (505..3000 C)
  if (u_thermalGlow > 0.01) {
    float rDist = length((v_uv - 0.5) * 1.65);
    vec3 tCol = rDist < 0.55
      ? mix(u_thermalCore, u_thermalMid, rDist / 0.55)
      : mix(u_thermalMid, u_thermalOuter, clamp((rDist - 0.55) / 0.45, 0.0, 1.0));
    float tOp = clamp((0.22 + u_thermalGlow * 0.72) * (1.0 - smoothstep(0.0, 1.25, rDist) * 0.42), 0.0, 0.92);
    vec3 rimHeat = u_thermalCore * rimAmt * u_thermalGlow * 0.68;
    col = 1.0 - (1.0 - col) * (1.0 - clamp(tCol * tOp + rimHeat, 0.0, 0.98));
  }

  // Localized torch-heated radial zones
  float maxDim = max(20.0, max(u_localRect.z, u_localRect.w));
  for (int i = 0; i < 6; i++) {
    if (i >= u_heatZoneCount) break;
    vec4 hz = u_heatZones[i];
    vec2 zPos = u_localRect.xy + hz.xy * u_localRect.zw;
    float zr = max(12.0, hz.z * maxDim);
    float zd = length(v_localPos - zPos) / zr;
    if (zd < 1.0) {
      float zf = pow(1.0 - zd, 1.5);
      vec3 zCol = mix(u_heatZoneCores[i], u_heatZoneMids[i], clamp(zd * 1.35, 0.0, 1.0));
      float zOp = clamp((0.28 + hz.w * 0.68) * zf, 0.0, 0.94);
      col = 1.0 - (1.0 - col) * (1.0 - zCol * zOp);
    }
  }

  float finalAlpha = clamp(maskA * u_objOpacity, 0.0, 1.0);
  outColor = vec4(clamp(col, 0.0, 1.0) * finalAlpha, finalAlpha);
}
`;

function hexToRgbNorm(hex, fb = [1, 1, 1]) {
  const c = parseColorString(hex);
  if (!c) return fb;
  return [c.r / 255, c.g / 255, c.b / 255];
}

function compileShader(gl, type, src) {
  const s = gl.createShader(type);
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(s);
    gl.deleteShader(s);
    throw new Error(`Shader compile error: ${log}`);
  }
  return s;
}

function createProgram(gl, vsSrc, fsSrc) {
  const p = gl.createProgram();
  const vs = compileShader(gl, gl.VERTEX_SHADER, vsSrc);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSrc);
  gl.attachShader(p, vs);
  gl.attachShader(p, fs);
  gl.linkProgram(p);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(p);
    gl.deleteProgram(p);
    throw new Error(`Program link error: ${log}`);
  }
  return p;
}

/**
 * GPU-accelerated WebGL2 Optical Liquid Glass Compositor.
 * Handles dozens of simultaneous Liquid Glass objects in strict O(N) linear time
 * using shared backdrop textures, cached raw normal-field textures, viewport culling,
 * and ping-pong framebuffer compositing for glass-over-glass refraction.
 */
export class LiquidGlassWebGLRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.gl = null;
    this.available = false;
    this.contextLost = false;
    this.normalTextures = new Map(); // cacheKey -> WebGLTexture
    this.maskTextures = new Map();   // key -> { tex, version }
    this.backdropTex = null;
    this.backdropVersion = -1;
    this.backdropRect = null;
    this.bandTextures = new Map();   // bandKey -> { tex, version }
    this.accumFbo = null;
    this.accumTex = null;
    this.snapFbo = null;
    this.snapTex = null;
    this.fboW = 0;
    this.fboH = 0;
    this.neutralNormalTex = null;
    this.neutralRainbowTex = null;
    this.rainbowTextures = new Map(); // sig -> WebGLTexture
    this.lightCache = new Map();     // objId -> { sig, data }

    this._init();
  }

  _init() {
    if (!this.canvas) return;
    try {
      const gl = this.canvas.getContext('webgl2', {
        alpha: true,
        premultipliedAlpha: true,
        antialias: true,
        depth: false,
        stencil: false,
        preserveDrawingBuffer: false,
      });
      if (!gl) return;
      this.gl = gl;

      this.glassProg = createProgram(gl, VERT_SRC, GLASS_FRAG_SRC);
      this.shadowProg = createProgram(gl, VERT_SRC, SHADOW_FRAG_SRC);
      this.blitProg = createProgram(gl, VERT_SRC, BLIT_FRAG_SRC);

      this.glassLoc = this._collectLocs(gl, this.glassProg, [
        'u_viewportSize', 'u_pan', 'u_zoom', 'u_localRect', 'u_worldMat', 'u_isWorldRect', 'u_worldRect',
        'u_backdropTex', 'u_maskTex', 'u_normalTex', 'u_backdropRect', 'u_canvasBg', 'u_objOpacity',
        'u_blur', 'u_refraction', 'u_ior', 'u_iorIncident', 'u_snellThetaRad', 'u_snellGainScale', 'u_snellMode',
        'u_cauchyB', 'u_fresnelPower', 'u_tirStrength', 'u_edgeRefract', 'u_dispersion', 'u_dispersionLines', 'u_exportPrecision', 'u_rainbowEnabled', 'u_rainbowSpread', 'u_rainbowTex', 'u_saturation', 'u_brightness',
        'u_lightRefract', 'u_frostGrain', 'u_pixelate', 'u_pixelateOpacity',
        'u_thickness', 'u_volume', 'u_distortion', 'u_absorption', 'u_fresnel',
        'u_secLightIntensity', 'u_secLightAngleRad', 'u_innerShadowOpacity', 'u_transparencyGradient',
        'u_edgeThickness', 'u_edgeColor', 'u_edgeOpacity',
        'u_tint', 'u_specIntensity', 'u_specAngleRad', 'u_innerGlow',
        'u_hasKeepFill', 'u_keepFill', 'u_thermalGlow', 'u_thermalShimmer', 'u_thermalCore', 'u_thermalMid',
        'u_thermalOuter', 'u_heatZoneCount', 'u_heatZones', 'u_heatZoneCores', 'u_heatZoneMids',
        'u_lobeCount', 'u_lobes', 'u_lobeColors', 'u_lobeAngles',
        'u_arcCount', 'u_arcs', 'u_arcColors', 'u_arcMeta', 'u_arcDispOp',
      ]);
      this.shadowLoc = this._collectLocs(gl, this.shadowProg, [
        'u_viewportSize', 'u_pan', 'u_zoom', 'u_localRect', 'u_worldMat', 'u_isWorldRect', 'u_worldRect',
        'u_maskTex', 'u_localSize', 'u_offset', 'u_blurRadius', 'u_color', 'u_isAura', 'u_expandPad',
      ]);
      this.blitLoc = this._collectLocs(gl, this.blitProg, [
        'u_viewportSize', 'u_pan', 'u_zoom', 'u_localRect', 'u_worldMat', 'u_isWorldRect', 'u_worldRect',
        'u_tex', 'u_flipY',
      ]);

      // Unit quad VAO
      this.vao = gl.createVertexArray();
      gl.bindVertexArray(this.vao);
      this.vbo = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 1]), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      gl.bindVertexArray(null);

      // 1x1 neutral normal texture (128, 128, 128, 255)
      this.neutralNormalTex = this._makeTexture();
      gl.bindTexture(gl.TEXTURE_2D, this.neutralNormalTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([128, 128, 128, 255]));

      this.neutralRainbowTex = this._makeTexture();
      gl.bindTexture(gl.TEXTURE_2D, this.neutralRainbowTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]));

      this.backdropTex = this._makeTexture();
      // Reusable zero-GC scratch typed arrays for hot per-object shader uniform uploads (20–100+ glass objects)
      this._scratchHzData = new Float32Array(24);
      this._scratchHzCore = new Float32Array(18);
      this._scratchHzMid = new Float32Array(18);
      this._scratchLRect = new Float32Array(16);
      this._scratchLCol = new Float32Array(16);
      this._scratchLAng = new Float32Array(4);
      this._scratchARect = new Float32Array(16);
      this._scratchACol = new Float32Array(16);
      this._scratchAMeta = new Float32Array(8);
      this._scratchADisp = new Float32Array(4);
      this._scratchWmArr = new Float32Array(6);
      this.available = true;

      this.canvas.addEventListener('webglcontextlost', (e) => {
        e.preventDefault();
        this.contextLost = true;
        this.available = false;
        this._onContextLost?.();
      });
      this.canvas.addEventListener('webglcontextrestored', () => {
        this.contextLost = false;
      });
    } catch {
      this.available = false;
    }
  }

  _collectLocs(gl, prog, names) {
    const out = {};
    names.forEach((n) => { out[n] = gl.getUniformLocation(prog, n); });
    return out;
  }

  _makeTexture() {
    const gl = this.gl;
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    return t;
  }

  _ensureFbos(w, h) {
    const gl = this.gl;
    if (this.fboW === w && this.fboH === h && this.accumFbo && this.snapFbo) return;
    if (this.accumFbo) gl.deleteFramebuffer(this.accumFbo);
    if (this.accumTex) gl.deleteTexture(this.accumTex);
    if (this.snapFbo) gl.deleteFramebuffer(this.snapFbo);
    if (this.snapTex) gl.deleteTexture(this.snapTex);

    const makeTarget = () => {
      const tex = this._makeTexture();
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      const fbo = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      return { fbo, tex };
    };
    const a = makeTarget();
    const s = makeTarget();
    this.accumFbo = a.fbo;
    this.accumTex = a.tex;
    this.snapFbo = s.fbo;
    this.snapTex = s.tex;
    this.fboW = w;
    this.fboH = h;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  isAvailable() {
    return this.available && !this.contextLost && Boolean(this.gl);
  }

  _getNormalTexture(obj, doc, localBox, cfg, lowComplexity) {
    const gl = this.gl;
    if (cfg.refraction <= 0.2) return this.neutralNormalTex;
    const desiredRes = Math.max(48, Math.min(160, Math.round(cfg.refractionMapRes || 64)));
    const field = buildGlassLensNormalField(obj, doc, localBox, {
      maxGrid: lowComplexity ? Math.min(64, desiredRes) : desiredRes,
    });
    if (!field) return this.neutralNormalTex;
    if (this.normalTextures.has(field.cacheKey)) {
      const tex = this.normalTextures.get(field.cacheKey);
      this.normalTextures.delete(field.cacheKey);
      this.normalTextures.set(field.cacheKey, tex);
      return tex;
    }
    const tex = this._makeTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, field.width, field.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, field.rgba);
    if (this.normalTextures.size >= 256) {
      const firstKey = this.normalTextures.keys().next().value;
      const old = this.normalTextures.get(firstKey);
      if (old) gl.deleteTexture(old);
      this.normalTextures.delete(firstKey);
    }
    this.normalTextures.set(field.cacheKey, tex);
    return tex;
  }

  _getMaskTexture(maskEntry) {
    const gl = this.gl;
    const hit = this.maskTextures.get(maskEntry.key);
    if (hit && hit.version === maskEntry.version) {
      this.maskTextures.delete(maskEntry.key);
      this.maskTextures.set(maskEntry.key, hit);
      return hit.tex;
    }
    const tex = hit ? hit.tex : this._makeTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, maskEntry.canvas);
    this.maskTextures.set(maskEntry.key, { tex, version: maskEntry.version });
    if (this.maskTextures.size >= 256) {
      const firstKey = this.maskTextures.keys().next().value;
      const old = this.maskTextures.get(firstKey);
      if (old?.tex) gl.deleteTexture(old.tex);
      this.maskTextures.delete(firstKey);
    }
    return tex;
  }

  _getBandTexture(key, snapEntry) {
    const gl = this.gl;
    if (!snapEntry?.canvas) return null;
    const hit = this.bandTextures.get(key);
    if (hit && hit.version === snapEntry.version) return hit.tex;
    const tex = hit ? hit.tex : this._makeTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, snapEntry.canvas);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    this.bandTextures.set(key, { tex, version: snapEntry.version });
    return tex;
  }

  _getRainbowTexture(cfg) {
    if (!cfg?.rainbowEnabled) return this.neutralRainbowTex;
    const gl = this.gl;
    const sig = getRainbowSpectrumSignature(cfg);
    if (this.rainbowTextures.has(sig)) {
      const hit = this.rainbowTextures.get(sig);
      this.rainbowTextures.delete(sig);
      this.rainbowTextures.set(sig, hit);
      return hit;
    }
    const stops = generateRainbowSpectrumStops(cfg);
    const width = Math.max(3, stops.length);
    const data = new Uint8Array(width * 4);
    for (let i = 0; i < width; i++) {
      const s = stops[i];
      data[i * 4] = s.r;
      data[i * 4 + 1] = s.g;
      data[i * 4 + 2] = s.b;
      data[i * 4 + 3] = 255;
    }
    const tex = this._makeTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
    if (this.rainbowTextures.size >= 64) {
      const firstKey = this.rainbowTextures.keys().next().value;
      const oldTex = this.rainbowTextures.get(firstKey);
      if (oldTex) gl.deleteTexture(oldTex);
      this.rainbowTextures.delete(firstKey);
    }
    this.rainbowTextures.set(sig, tex);
    return tex;
  }

  _getRefractedLightsCached(entry, doc, lightSig) {
    if (entry.cfg.lightRefraction <= 0.02) return { lobes: [], causticArcs: [] };
    const wm = entry.worldMat;
    const wmArr = Array.isArray(wm) ? wm : [wm?.a ?? 1, wm?.b ?? 0, wm?.c ?? 0, wm?.d ?? 1, wm?.e ?? 0, wm?.f ?? 0];
    const sig = `${wmArr[0].toFixed(3)},${wmArr[1].toFixed(3)},${wmArr[2].toFixed(3)},${wmArr[3].toFixed(3)},${wmArr[4].toFixed(1)},${wmArr[5].toFixed(1)}|${(entry.cfg.lightRefraction ?? 0).toFixed(2)}|${(entry.cfg.refraction ?? 0).toFixed(1)}|${(entry.cfg.ior ?? 1.52).toFixed(2)}|${(entry.cfg.dispersion ?? 0).toFixed(2)}|${lightSig}`;
    const prev = this.lightCache.get(entry.id);
    if (prev && prev.sig === sig) return prev.data;
    const data = computeRefractedBackgroundLights(entry.obj, doc, {
      localBox: entry.localBox,
      worldMat: wmArr,
    });
    if (this.lightCache.size > 256) this.lightCache.clear();
    this.lightCache.set(entry.id, { sig, data });
    return data;
  }

  /**
   * Renders all visible Liquid Glass objects & inter-glass bands strictly in Z-order.
   */
  render({
    doc,
    plan,
    viewportW,
    viewportH,
    dpr,
    pan,
    zoom,
    backdropEntry,
    bandEntries,
    maskCache,
    canvasBgColor = '#0C0E14',
    lowComplexity = false,
    lightSig = '',
    exportPrecision = false,
  }) {
    if (!this.isAvailable()) return false;
    const gl = this.gl;
    const pw = Math.max(1, Math.round(viewportW * dpr));
    const ph = Math.max(1, Math.round(viewportH * dpr));
    if (this.canvas.width !== pw || this.canvas.height !== ph) {
      this.canvas.width = pw;
      this.canvas.height = ph;
    }

    if (!plan?.hasGlass || !backdropEntry?.canvas || !backdropEntry?.rect) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, pw, ph);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      return true;
    }

    // Upload shared base backdrop texture only when its version changes (zero cost on pan/zoom/glass drag!)
    const bRect = backdropEntry.rect;
    if (this.backdropVersion !== backdropEntry.version) {
      gl.bindTexture(gl.TEXTURE_2D, this.backdropTex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, backdropEntry.canvas);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      this.backdropVersion = backdropEntry.version;
      this.backdropRect = bRect;
    }

    // Visible world viewport for automatic frustum culling
    const viewWorld = {
      minX: -pan.x / Math.max(0.01, zoom),
      minY: -pan.y / Math.max(0.01, zoom),
      maxX: (viewportW - pan.x) / Math.max(0.01, zoom),
      maxY: (viewportH - pan.y) / Math.max(0.01, zoom),
    };

    const bgRgb = hexToRgbNorm(canvasBgColor, [0.047, 0.055, 0.078]);
    const visibleGlassEntries = plan.glassEntries.filter((ge) => isBoundsInViewport(ge.expandedBounds, viewWorld, 16));
    const hasOverlapOrMiddle = plan.segments.length > 1 && plan.segments.some((s) => s.type === 'nonGlassBand')
      || (() => {
        for (let i = 0; i < visibleGlassEntries.length; i++) {
          for (let j = i + 1; j < visibleGlassEntries.length; j++) {
            if (boundsOverlap(visibleGlassEntries[i].expandedBounds, visibleGlassEntries[j].worldBounds, 2)) {
              return true;
            }
          }
        }
        return false;
      })();

    // Ping-pong offscreen FBOs are allocated ONLY when visible glass-over-glass or inter-glass bands exist!
    const usePingPong = hasOverlapOrMiddle;
    if (usePingPong) {
      this._ensureFbos(pw, ph);
      // Initialize accumFbo with transparent clear (overlay layer) and snapFbo with base backdrop in screen space
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.snapFbo);
      gl.viewport(0, 0, pw, ph);
      gl.clearColor(bgRgb[0], bgRgb[1], bgRgb[2], 1.0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      this._drawBlitWorldRect(this.backdropTex, bRect, viewportW, viewportH, pan, zoom, 1.0);

      gl.bindFramebuffer(gl.FRAMEBUFFER, this.accumFbo);
      gl.viewport(0, 0, pw, ph);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
    } else {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, pw, ph);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
    }

    gl.bindVertexArray(this.vao);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    let dirtyBounds = [];
    let snapDirty = false;
    let currentBackdropTex = this.backdropTex;
    let currentBackdropRect = bRect;

    const flushSnapFromAccum = () => {
      if (!usePingPong || !snapDirty) return;
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.snapFbo);
      gl.viewport(0, 0, pw, ph);
      gl.clearColor(bgRgb[0], bgRgb[1], bgRgb[2], 1.0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.disable(gl.BLEND);
      this._drawBlitWorldRect(this.backdropTex, bRect, viewportW, viewportH, pan, zoom, 1.0);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      this._drawBlitScreen(this.accumTex, viewportW, viewportH, 1.0);
      currentBackdropTex = this.snapTex;
      currentBackdropRect = viewWorldToRect(viewWorld);
      snapDirty = false;
    };

    const targetFbo = usePingPong ? this.accumFbo : null;
    let activeProg = null;
    let lastBackdropTexBound = null;
    let lastBackdropRectRef = null;
    let lastBlendAdditive = false;
    const wmBuf = this._scratchWmArr;

    const bindShadowProg = () => {
      if (activeProg !== this.shadowProg) {
        gl.useProgram(this.shadowProg);
        activeProg = this.shadowProg;
        gl.uniform2f(this.shadowLoc.u_viewportSize, viewportW, viewportH);
        gl.uniform2f(this.shadowLoc.u_pan, pan.x, pan.y);
        gl.uniform1f(this.shadowLoc.u_zoom, zoom);
        gl.uniform1i(this.shadowLoc.u_isWorldRect, 0);
        gl.uniform1i(this.shadowLoc.u_maskTex, 0);
      }
    };

    const bindGlassProg = () => {
      if (activeProg !== this.glassProg) {
        gl.useProgram(this.glassProg);
        activeProg = this.glassProg;
        gl.uniform2f(this.glassLoc.u_viewportSize, viewportW, viewportH);
        gl.uniform2f(this.glassLoc.u_pan, pan.x, pan.y);
        gl.uniform1f(this.glassLoc.u_zoom, zoom);
        gl.uniform1i(this.glassLoc.u_isWorldRect, 0);
        gl.uniform3f(this.glassLoc.u_canvasBg, bgRgb[0], bgRgb[1], bgRgb[2]);
        gl.uniform1i(this.glassLoc.u_backdropTex, 0);
        gl.uniform1i(this.glassLoc.u_maskTex, 1);
        gl.uniform1i(this.glassLoc.u_normalTex, 2);
        gl.uniform1i(this.glassLoc.u_rainbowTex, 3);
        lastBackdropTexBound = null;
        lastBackdropRectRef = null;
      }
      if (lastBackdropTexBound !== currentBackdropTex) {
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, currentBackdropTex);
        lastBackdropTexBound = currentBackdropTex;
      }
      if (lastBackdropRectRef !== currentBackdropRect) {
        gl.uniform4f(this.glassLoc.u_backdropRect, currentBackdropRect.x, currentBackdropRect.y, currentBackdropRect.width, currentBackdropRect.height);
        lastBackdropRectRef = currentBackdropRect;
      }
    };

    for (let si = 0; si < plan.segments.length; si++) {
      const seg = plan.segments[si];

      if (seg.type === 'nonGlassBand') {
        const bandSnap = bandEntries?.get(seg.bandKey);
        const bandTex = bandSnap?.canvas ? this._getBandTexture(seg.bandKey, bandSnap) : null;
        if (bandTex && bandSnap.rect) {
          gl.bindFramebuffer(gl.FRAMEBUFFER, targetFbo);
          gl.viewport(0, 0, pw, ph);
          if (lastBlendAdditive) {
            gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
            lastBlendAdditive = false;
          }
          this._drawBlitWorldRect(bandTex, bandSnap.rect, viewportW, viewportH, pan, zoom, 1.0);
          activeProg = this.blitProg;
          dirtyBounds.push({
            minX: bandSnap.rect.x,
            minY: bandSnap.rect.y,
            maxX: bandSnap.rect.x + bandSnap.rect.width,
            maxY: bandSnap.rect.y + bandSnap.rect.height,
          });
          snapDirty = true;
        }
        continue;
      }

      const entry = seg.entry;
      // Viewport frustum culling: completely skip off-screen Liquid Glass objects!
      if (!isBoundsInViewport(entry.expandedBounds, viewWorld, 16)) {
        continue;
      }

      // Refresh ping-pong backdrop ONLY if a prior glass/non-glass band actually overlaps this glass object
      if (usePingPong && snapDirty) {
        const overlapsPrior = dirtyBounds.some((gb) => boundsOverlap(gb, entry.expandedBounds, 2));
        if (overlapsPrior) {
          flushSnapFromAccum();
          activeProg = this.blitProg;
          lastBackdropTexBound = null;
          lastBackdropRectRef = null;
        }
      }

      const cfg = entry.cfg;
      const lb = entry.localBox;
      const wm = entry.worldMat;
      if (Array.isArray(wm)) {
        wmBuf[0] = wm[0]; wmBuf[1] = wm[1]; wmBuf[2] = wm[2];
        wmBuf[3] = wm[3]; wmBuf[4] = wm[4]; wmBuf[5] = wm[5];
      } else {
        wmBuf[0] = wm?.a ?? 1; wmBuf[1] = wm?.b ?? 0; wmBuf[2] = wm?.c ?? 0;
        wmBuf[3] = wm?.d ?? 1; wmBuf[4] = wm?.e ?? 0; wmBuf[5] = wm?.f ?? 0;
      }

      const maskEntry = maskCache.getMask(entry.obj, doc, lb);
      const maskTex = this._getMaskTexture(maskEntry);
      const normalTex = this._getNormalTexture(entry.obj, doc, lb, cfg, lowComplexity);

      gl.bindFramebuffer(gl.FRAMEBUFFER, targetFbo);
      gl.viewport(0, 0, pw, ph);

      // 1. Outer drop shadow pass
      if (cfg.shadowOpacity > 0.01) {
        const pad = Math.ceil(cfg.shadowBlur * 1.6 + Math.abs(cfg.shadowOffsetY) + 12);
        bindShadowProg();
        if (lastBlendAdditive) {
          gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
          lastBlendAdditive = false;
        }
        gl.uniform4f(this.shadowLoc.u_localRect, lb.minX - pad, lb.minY - pad, lb.width + pad * 2, lb.height + pad * 2);
        gl.uniform1fv(this.shadowLoc.u_worldMat, wmBuf);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, maskTex);
        lastBackdropTexBound = null;
        gl.uniform2f(this.shadowLoc.u_localSize, lb.width, lb.height);
        gl.uniform2f(this.shadowLoc.u_offset, 0, cfg.shadowOffsetY);
        gl.uniform1f(this.shadowLoc.u_blurRadius, Math.max(1, cfg.shadowBlur * 0.85));
        gl.uniform4f(this.shadowLoc.u_color, 0.008, 0.024, 0.09, cfg.shadowOpacity);
        gl.uniform1f(this.shadowLoc.u_isAura, 0.0);
        gl.uniform1f(this.shadowLoc.u_expandPad, pad);
        gl.drawArrays(gl.TRIANGLES, 0, 6);
      }

      // 2. Outer blackbody radiative thermal aura pass (505..3000 C)
      const zoneMaxTemp = (cfg.heatZones || []).reduce((mx, z) => Math.max(mx, z.temp || 0), cfg.temperature ?? 20);
      const thermalState = computeGlassThermalState(cfg.temperature ?? 20);
      const peakThermal = computeGlassThermalState(zoneMaxTemp);
      if (peakThermal.glowIntensity > 0.015 && !lowComplexity) {
        const pad = Math.ceil(peakThermal.auraBlur * 2.2 + 16);
        const auraRgb = hexToRgbNorm(peakThermal.auraHex, [1, 0.4, 0.1]);
        bindShadowProg();
        if (!lastBlendAdditive) {
          gl.blendFunc(gl.ONE, gl.ONE); // additive screen glow
          lastBlendAdditive = true;
        }
        gl.uniform4f(this.shadowLoc.u_localRect, lb.minX - pad, lb.minY - pad, lb.width + pad * 2, lb.height + pad * 2);
        gl.uniform1fv(this.shadowLoc.u_worldMat, wmBuf);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, maskTex);
        lastBackdropTexBound = null;
        gl.uniform2f(this.shadowLoc.u_localSize, lb.width, lb.height);
        gl.uniform2f(this.shadowLoc.u_offset, 0, 0);
        gl.uniform1f(this.shadowLoc.u_blurRadius, Math.max(4, peakThermal.auraBlur * 1.1));
        gl.uniform4f(this.shadowLoc.u_color, auraRgb[0], auraRgb[1], auraRgb[2], peakThermal.auraOpacity * 0.72);
        gl.uniform1f(this.shadowLoc.u_isAura, 1.0);
        gl.uniform1f(this.shadowLoc.u_expandPad, pad);
        gl.drawArrays(gl.TRIANGLES, 0, 6);
      }

      // 3. Single-Pass Optical Liquid Glass Refraction Pass
      bindGlassProg();
      if (lastBlendAdditive) {
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        lastBlendAdditive = false;
      }
      gl.uniform4f(this.glassLoc.u_localRect, lb.minX, lb.minY, lb.width, lb.height);
      gl.uniform1fv(this.glassLoc.u_worldMat, wmBuf);

      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, maskTex);
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, normalTex);
      gl.activeTexture(gl.TEXTURE3);
      gl.bindTexture(gl.TEXTURE_2D, this._getRainbowTexture(cfg));

      gl.uniform1f(this.glassLoc.u_objOpacity, entry.obj.opacity ?? 1);

      gl.uniform1f(this.glassLoc.u_blur, lowComplexity ? cfg.blur * 0.55 : cfg.blur);
      gl.uniform1f(this.glassLoc.u_refraction, cfg.refraction);
      gl.uniform1f(this.glassLoc.u_ior, (cfg.ior ?? 1.52) + thermalState.thermoOpticDeltaN);
      gl.uniform1f(this.glassLoc.u_iorIncident, cfg.iorIncident ?? 1.0);
      gl.uniform1f(this.glassLoc.u_snellThetaRad, ((cfg.snellThetaDeg ?? 44) * Math.PI) / 180);
      gl.uniform1f(this.glassLoc.u_snellGainScale, cfg.snellGainScale ?? 1.0);
      const modeIdx = cfg.snellMode === 'paraxial' ? 1 : (cfg.snellMode === 'hyperbolic' ? 2 : 0);
      gl.uniform1i(this.glassLoc.u_snellMode, modeIdx);
      gl.uniform1f(this.glassLoc.u_cauchyB, cfg.cauchyB ?? 0.0);
      gl.uniform1f(this.glassLoc.u_fresnelPower, cfg.fresnelPower ?? 5.0);
      gl.uniform1f(this.glassLoc.u_tirStrength, cfg.tirStrength ?? 1.0);
      gl.uniform1f(this.glassLoc.u_edgeRefract, cfg.edgeRefraction ?? 1.6);
      gl.uniform1f(this.glassLoc.u_dispersion, lowComplexity ? cfg.dispersion * 0.35 : cfg.dispersion);
      const dispLines = (!exportPrecision && lowComplexity)
        ? Math.max(5, Math.min(9, Math.round(cfg.dispersionLines ?? 15)))
        : Math.max(3, Math.min(256, Math.round(cfg.dispersionLines ?? 15)));
      gl.uniform1i(this.glassLoc.u_dispersionLines, dispLines);
      gl.uniform1i(this.glassLoc.u_exportPrecision, exportPrecision ? 1 : 0);
      gl.uniform1i(this.glassLoc.u_rainbowEnabled, cfg.rainbowEnabled ? 1 : 0);
      gl.uniform1f(this.glassLoc.u_rainbowSpread, cfg.rainbowSpread ?? 1.8);
      gl.uniform1f(this.glassLoc.u_saturation, cfg.saturation);
      gl.uniform1f(this.glassLoc.u_brightness, cfg.brightness);
      gl.uniform1f(this.glassLoc.u_lightRefract, lowComplexity ? 0 : (cfg.lightRefraction ?? 0.85));
      gl.uniform1f(this.glassLoc.u_frostGrain, lowComplexity ? 0 : cfg.frostGrain);
      gl.uniform1f(this.glassLoc.u_pixelate, cfg.pixelate ?? 0);
      gl.uniform1f(this.glassLoc.u_pixelateOpacity, cfg.pixelateOpacity ?? 1.0);

      gl.uniform1f(this.glassLoc.u_thickness, cfg.thickness ?? 1.0);
      gl.uniform1f(this.glassLoc.u_volume, cfg.volume ?? 0.65);
      gl.uniform1f(this.glassLoc.u_distortion, cfg.distortion ?? 0.35);
      gl.uniform1f(this.glassLoc.u_absorption, cfg.absorption ?? 0.08);
      gl.uniform1f(this.glassLoc.u_fresnel, cfg.fresnel ?? 0.62);
      gl.uniform1f(this.glassLoc.u_secLightIntensity, cfg.secondaryLightIntensity ?? 0.32);
      gl.uniform1f(this.glassLoc.u_secLightAngleRad, ((cfg.secondaryLightAngle ?? 138) * Math.PI) / 180);
      gl.uniform1f(this.glassLoc.u_innerShadowOpacity, cfg.innerShadowOpacity ?? 0.16);
      gl.uniform1f(this.glassLoc.u_transparencyGradient, cfg.transparencyGradient ?? 0.42);
      gl.uniform1f(this.glassLoc.u_edgeThickness, cfg.edgeThickness ?? 1.4);
      const edgeRgb = hexToRgbNorm(cfg.edgeColor, [1, 1, 1]);
      gl.uniform3f(this.glassLoc.u_edgeColor, edgeRgb[0], edgeRgb[1], edgeRgb[2]);
      gl.uniform1f(this.glassLoc.u_edgeOpacity, cfg.edgeOpacity ?? 0.58);

      const tintRgb = hexToRgbNorm(cfg.tintColor, [1, 1, 1]);
      gl.uniform4f(this.glassLoc.u_tint, tintRgb[0], tintRgb[1], tintRgb[2], cfg.tintOpacity);
      gl.uniform1f(this.glassLoc.u_specIntensity, cfg.specularIntensity);
      gl.uniform1f(this.glassLoc.u_specAngleRad, ((cfg.specularAngle || -42) * Math.PI) / 180);
      gl.uniform1f(this.glassLoc.u_innerGlow, cfg.innerGlow);

      const hasSolidKeep = Boolean(cfg.keepObjectFill && entry.obj.fill?.type === 'solid');
      gl.uniform1i(this.glassLoc.u_hasKeepFill, hasSolidKeep ? 1 : 0);
      if (hasSolidKeep) {
        const kRgb = hexToRgbNorm(entry.obj.fill.color || '#8B5CF6', [0.54, 0.36, 0.96]);
        gl.uniform4f(this.glassLoc.u_keepFill, kRgb[0], kRgb[1], kRgb[2], entry.obj.fill.opacity ?? 1);
      }

      // Thermal uniforms
      const tCore = hexToRgbNorm(thermalState.coreHex, [1, 0.9, 0.5]);
      const tMid = hexToRgbNorm(thermalState.midHex, [0.95, 0.4, 0.1]);
      const tOut = hexToRgbNorm(thermalState.outerHex, [0.5, 0.1, 0.05]);
      gl.uniform1f(this.glassLoc.u_thermalGlow, thermalState.glowIntensity);
      gl.uniform1f(this.glassLoc.u_thermalShimmer, lowComplexity ? 0 : peakThermal.convectionScale);
      gl.uniform3f(this.glassLoc.u_thermalCore, tCore[0], tCore[1], tCore[2]);
      gl.uniform3f(this.glassLoc.u_thermalMid, tMid[0], tMid[1], tMid[2]);
      gl.uniform3f(this.glassLoc.u_thermalOuter, tOut[0], tOut[1], tOut[2]);

      const hotZones = (cfg.heatZones || []).filter((z) => (z.temp || 0) >= 505).slice(-6);
      gl.uniform1i(this.glassLoc.u_heatZoneCount, hotZones.length);
      if (hotZones.length > 0) {
        const hzData = this._scratchHzData;
        const hzCore = this._scratchHzCore;
        const hzMid = this._scratchHzMid;
        for (let idx = 0; idx < hotZones.length; idx++) {
          const z = hotZones[idx];
          const zs = computeGlassThermalState(z.temp);
          hzData[idx * 4] = z.nx;
          hzData[idx * 4 + 1] = z.ny;
          hzData[idx * 4 + 2] = z.radiusNorm;
          hzData[idx * 4 + 3] = zs.glowIntensity;
          const cr = hexToRgbNorm(zs.coreHex);
          const mr = hexToRgbNorm(zs.midHex);
          hzCore[idx * 3] = cr[0]; hzCore[idx * 3 + 1] = cr[1]; hzCore[idx * 3 + 2] = cr[2];
          hzMid[idx * 3] = mr[0]; hzMid[idx * 3 + 1] = mr[1]; hzMid[idx * 3 + 2] = mr[2];
        }
        gl.uniform4fv(this.glassLoc.u_heatZones, hzData);
        gl.uniform3fv(this.glassLoc.u_heatZoneCores, hzCore);
        gl.uniform3fv(this.glassLoc.u_heatZoneMids, hzMid);
      }

      // Refracted background light lobes & caustic arcs
      const rl = lowComplexity ? { lobes: [], causticArcs: [] } : this._getRefractedLightsCached(entry, doc, lightSig);
      const lobes = rl.lobes || [];
      const lobeCount = Math.min(4, lobes.length);
      gl.uniform1i(this.glassLoc.u_lobeCount, lobeCount);
      if (lobeCount > 0) {
        const lRect = this._scratchLRect;
        const lCol = this._scratchLCol;
        const lAng = this._scratchLAng;
        for (let idx = 0; idx < lobeCount; idx++) {
          const lbItem = lobes[idx];
          lRect[idx * 4] = lbItem.cx;
          lRect[idx * 4 + 1] = lbItem.cy;
          lRect[idx * 4 + 2] = lbItem.rx;
          lRect[idx * 4 + 3] = lbItem.ry;
          const rgb = hexToRgbNorm(lbItem.outerHex || '#FFFFFF');
          lCol[idx * 4] = rgb[0];
          lCol[idx * 4 + 1] = rgb[1];
          lCol[idx * 4 + 2] = rgb[2];
          lCol[idx * 4 + 3] = clamp(lbItem.opacity || 0.3, 0, 0.85);
          lAng[idx] = ((lbItem.angleDeg || 0) * Math.PI) / 180;
        }
        gl.uniform4fv(this.glassLoc.u_lobes, lRect);
        gl.uniform4fv(this.glassLoc.u_lobeColors, lCol);
        gl.uniform1fv(this.glassLoc.u_lobeAngles, lAng);
      }

      const arcs = rl.causticArcs || [];
      const arcCount = Math.min(4, arcs.length);
      gl.uniform1i(this.glassLoc.u_arcCount, arcCount);
      if (arcCount > 0) {
        const aRect = this._scratchARect;
        const aCol = this._scratchACol;
        const aMeta = this._scratchAMeta;
        const aDisp = this._scratchADisp;
        for (let idx = 0; idx < arcCount; idx++) {
          const arc = arcs[idx];
          aRect[idx * 4] = arc.cx;
          aRect[idx * 4 + 1] = arc.cy;
          aRect[idx * 4 + 2] = arc.rx;
          aRect[idx * 4 + 3] = arc.ry;
          const rgb = hexToRgbNorm(arc.edgeHex || '#FFFFFF');
          aCol[idx * 4] = rgb[0];
          aCol[idx * 4 + 1] = rgb[1];
          aCol[idx * 4 + 2] = rgb[2];
          aCol[idx * 4 + 3] = clamp(arc.opacity || 0.4, 0, 0.9);
          aMeta[idx * 2] = ((arc.angleDeg || 0) * Math.PI) / 180;
          aMeta[idx * 2 + 1] = arc.dispersionOffset || 0;
          aDisp[idx] = arc.dispersionOpacity || 0;
        }
        gl.uniform4fv(this.glassLoc.u_arcs, aRect);
        gl.uniform4fv(this.glassLoc.u_arcColors, aCol);
        gl.uniform2fv(this.glassLoc.u_arcMeta, aMeta);
        gl.uniform1fv(this.glassLoc.u_arcDispOp, aDisp);
      }

      gl.drawArrays(gl.TRIANGLES, 0, 6);
      dirtyBounds.push(entry.worldBounds);
      snapDirty = true;
    }

    // Final blit from accumFbo to display canvas if ping-pong was active
    if (usePingPong) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, pw, ph);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.disable(gl.BLEND);
      this._drawBlitScreen(this.accumTex, viewportW, viewportH, 1.0);
    }

    gl.bindVertexArray(null);
    return true;
  }

  _drawBlitWorldRect(tex, rect, viewportW, viewportH, pan, zoom, flipY = 1.0) {
    const gl = this.gl;
    gl.useProgram(this.blitProg);
    gl.bindVertexArray(this.vao);
    gl.uniform2f(this.blitLoc.u_viewportSize, viewportW, viewportH);
    gl.uniform2f(this.blitLoc.u_pan, pan.x, pan.y);
    gl.uniform1f(this.blitLoc.u_zoom, zoom);
    gl.uniform1i(this.blitLoc.u_isWorldRect, 1);
    gl.uniform4f(this.blitLoc.u_worldRect, rect.x, rect.y, rect.width, rect.height);
    gl.uniform1f(this.blitLoc.u_flipY, flipY);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.uniform1i(this.blitLoc.u_tex, 0);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
  }

  _drawBlitScreen(tex, viewportW, viewportH, flipY = 1.0) {
    const gl = this.gl;
    gl.useProgram(this.blitProg);
    gl.bindVertexArray(this.vao);
    gl.uniform2f(this.blitLoc.u_viewportSize, viewportW, viewportH);
    gl.uniform2f(this.blitLoc.u_pan, 0, 0);
    gl.uniform1f(this.blitLoc.u_zoom, 1);
    gl.uniform1i(this.blitLoc.u_isWorldRect, 1);
    gl.uniform4f(this.blitLoc.u_worldRect, 0, 0, viewportW, viewportH);
    gl.uniform1f(this.blitLoc.u_flipY, flipY);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.uniform1i(this.blitLoc.u_tex, 0);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
  }

  destroy() {
    if (!this.gl) return;
    const gl = this.gl;
    const lost = this.contextLost || (typeof gl.isContextLost === 'function' && gl.isContextLost());
    if (!lost) {
      this.normalTextures.forEach((t) => gl.deleteTexture(t));
      this.maskTextures.forEach((v) => v?.tex && gl.deleteTexture(v.tex));
      this.bandTextures.forEach((v) => v?.tex && gl.deleteTexture(v.tex));
      if (this.backdropTex) gl.deleteTexture(this.backdropTex);
      if (this.neutralNormalTex) gl.deleteTexture(this.neutralNormalTex);
      if (this.neutralRainbowTex) gl.deleteTexture(this.neutralRainbowTex);
      this.rainbowTextures.forEach((t) => t && gl.deleteTexture(t));
      if (this.accumFbo) gl.deleteFramebuffer(this.accumFbo);
      if (this.accumTex) gl.deleteTexture(this.accumTex);
      if (this.snapFbo) gl.deleteFramebuffer(this.snapFbo);
      if (this.snapTex) gl.deleteTexture(this.snapTex);
      if (this.glassProg) gl.deleteProgram(this.glassProg);
      if (this.shadowProg) gl.deleteProgram(this.shadowProg);
      if (this.blitProg) gl.deleteProgram(this.blitProg);
      if (this.vbo) gl.deleteBuffer(this.vbo);
      if (this.vao) gl.deleteVertexArray(this.vao);
    }
    this.normalTextures.clear();
    this.maskTextures.clear();
    this.bandTextures.clear();
    this.rainbowTextures.clear();
    this.available = false;
  }
}

function viewWorldToRect(vw) {
  return {
    x: vw.minX,
    y: vw.minY,
    width: Math.max(1, vw.maxX - vw.minX),
    height: Math.max(1, vw.maxY - vw.minY),
  };
}
