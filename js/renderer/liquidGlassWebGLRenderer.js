import {
  buildGlassLensNormalField,
  computeGlassThermalState,
  computeRefractedBackgroundLights,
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
uniform float u_refraction;    // 0..50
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
uniform float u_saturation;    // 0.4..3.0
uniform float u_brightness;    // 0.5..1.8
uniform float u_lightRefract;  // 0..2.5
uniform float u_frostGrain;    // 0..0.5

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
  float r = clamp(refraction, 0.0, 50.0);
  float rNorm = r / 50.0;
  float refractEase = r * (0.40 + 0.82 * pow(rNorm, 1.65));
  float e = clamp(edgeRefract, 0.2, 4.0);
  float edgeFactor = 0.65 + 0.24 * e + 0.08 * pow(max(0.0, e - 1.5), 1.4);
  return refractEase * edgeFactor * computeSnellGainGlsl(ior);
}

float computeHarmonicDispersionGlsl(float d) {
  float dc = clamp(d, 0.0, 2.5);
  return pow(dc / 2.5, 1.35) * 2.5;
}

void main() {
  float maskA = texture(u_maskTex, v_uv).a;
  if (maskA < 0.005) discard;

  // Curved 3D Snell meniscus normal sample (RG = Snell deflection around 128/255, B = meniscus elevation 0..1)
  vec4 nSamp = texture(u_normalTex, v_uv);
  vec2 nVec = (nSamp.rg - (128.0 / 255.0)) * 2.0; // approx [-0.97..0.97]
  float meniscusH = clamp(nSamp.b, 0.0, 1.0);
  float nMag = clamp(length(nVec), 0.0, 0.99);

  // True Snell deviation gain & progressive natural-to-exaggerated harmonic scale
  float snellGain = computeSnellGainGlsl(u_ior);
  float lensScale = computeHarmonicLensScaleGlsl(u_refraction, u_ior, u_edgeRefract);
  float dispEase = computeHarmonicDispersionGlsl(u_dispersion);

  // Schlick Fresnel reflection coefficient governed by full n1, n2, and exponent p
  float safeN1 = max(0.01, u_iorIncident);
  float safeN2 = max(0.01, u_ior);
  float f0 = pow((safeN1 - safeN2) / max(0.02, safeN1 + safeN2), 2.0);
  float cosSurf = clamp(mix(0.28, 1.0, meniscusH) * sqrt(max(0.02, 1.0 - nMag * nMag * 0.72)), 0.0, 1.0);
  bool isTir = (u_ior < u_iorIncident) && (safeN1 * sin(u_snellThetaRad) >= safeN2);
  float fresnel = isTir
    ? clamp(f0 + (1.0 - f0) * u_tirStrength, 0.0, 1.0)
    : f0 + (1.0 - f0) * pow(1.0 - cosSurf, clamp(u_fresnelPower, 0.5, 12.0));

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

  float blurWorld = u_blur * 0.75;
  vec2 baseOff = nVec * lensScale + shimmer + grainOff;

  vec3 col;
  if ((u_dispersion > 0.02 || u_cauchyB > 0.002) && u_refraction >= 1.5 && abs(u_ior - u_iorIncident) > 0.005) {
    // 5-band Snell + Cauchy spectral dispersion (n(lambda) = n_d + B/lambda^2)
    float deltaN = clamp(dispEase * max(0.08, abs(u_ior - u_iorIncident)) * 0.22, 0.012, 0.72);
    float cDeltaR = u_cauchyB * (1.0 / (0.65 * 0.65) - 1.0 / (0.55 * 0.55));
    float cDeltaB = u_cauchyB * (1.0 / (0.45 * 0.45) - 1.0 / (0.55 * 0.55));
    float sfG = max(0.0001, abs(snellDev(u_ior)));
    float rRatio = abs(snellDev(max(0.05, u_ior - deltaN * 0.45 + cDeltaR * 1.4))) / sfG;
    float yRatio = abs(snellDev(max(0.05, u_ior - deltaN * 0.20 + cDeltaR * 0.6))) / sfG;
    float cRatio = abs(snellDev(min(8.0, u_ior + deltaN * 0.34 + cDeltaB * 0.6))) / sfG;
    float bRatio = abs(snellDev(min(8.0, u_ior + deltaN * 0.80 + cDeltaB * 1.4))) / sfG;
    float absLens = abs(lensScale);
    float sgnLens = lensScale < 0.0 ? -1.0 : 1.0;
    float spread = clamp(absLens * (dispEase + u_cauchyB * 4.0) * (0.28 + 0.08 * u_edgeRefract), 1.0, 68.0);

    float sG = lensScale;
    float sR = max(0.0, absLens - max(spread * 0.62, absLens * max(0.0, 1.0 - rRatio) + spread * 0.28)) * sgnLens;
    float sY = max(0.0, absLens - max(spread * 0.28, absLens * max(0.0, 1.0 - yRatio) + spread * 0.12)) * sgnLens;
    float sC = (absLens + max(spread * 0.42, absLens * max(0.0, cRatio - 1.0) + spread * 0.24)) * sgnLens;
    float sB = (absLens + max(spread * 0.96, absLens * max(0.0, bRatio - 1.0) + spread * 0.54)) * sgnLens;

    vec3 cR = sampleBlurredBackdrop(v_worldPos + nVec * sR + shimmer + grainOff, blurWorld);
    vec3 cY = sampleBlurredBackdrop(v_worldPos + nVec * sY + shimmer + grainOff, blurWorld);
    vec3 cG = sampleBlurredBackdrop(v_worldPos + nVec * sG + shimmer + grainOff, blurWorld);
    vec3 cC = sampleBlurredBackdrop(v_worldPos + nVec * sC + shimmer + grainOff, blurWorld);
    vec3 cB = sampleBlurredBackdrop(v_worldPos + nVec * sB + shimmer + grainOff, blurWorld);

    // Normalized spectral weights keep neutral whites clean while edges bloom into harmonic rainbows
    col.r = cR.r * 0.68 + cY.r * 0.32;
    col.g = cY.g * 0.24 + cG.g * 0.52 + cC.g * 0.24;
    col.b = cC.b * 0.30 + cB.b * 0.70;
  } else {
    col = sampleBlurredBackdrop(v_worldPos + baseOff, blurWorld);
  }

  col = applySatBright(col, u_saturation, u_brightness);

  // Subtle internal optical scatter bloom from bright refracted background pixels
  if (u_lightRefract > 0.02) {
    vec3 bloomSrc = sampleBlurredBackdrop(v_worldPos + baseOff * 0.65, blurWorld + 14.0);
    float bLuma = dot(bloomSrc, vec3(0.2126, 0.7152, 0.0722));
    float thresh = smoothstep(0.38, 0.96, bLuma);
    float bGain = clamp(u_lightRefract * (0.28 + u_refraction * 0.008), 0.0, 0.85);
    col = 1.0 - (1.0 - col) * (1.0 - bloomSrc * thresh * bGain);
  }

  // Optional keepObjectFill underneath tint & specular sheen
  if (u_hasKeepFill == 1 && u_keepFill.a > 0.005) {
    col = mix(col, u_keepFill.rgb, u_keepFill.a);
  }

  // Translucent glass body tint with subtle meniscus depth (Beer-Lambert optical density)
  if (u_tint.a > 0.005) {
    float depthTint = clamp(u_tint.a * (0.86 + 0.26 * meniscusH), 0.0, 0.95);
    col = mix(col, u_tint.rgb, depthTint);
  }

  // Subtle physical Fresnel glass sheen (concentrated harmonically on steep meniscus bevels)
  if (u_ior > 1.01) {
    float fresnelBoost = fresnel * (0.22 + 0.42 * u_specIntensity) * (0.72 + 0.28 * clamp(snellGain, 0.0, 1.5));
    vec3 envColor = vec3(0.94, 0.97, 1.0);
    col = mix(col, envColor, clamp(fresnelBoost, 0.0, 0.42));
  }

  // Directional specular sheen matching computeSpecularGradientEndpoints
  if (u_specIntensity > 0.01) {
    vec2 dir = vec2(cos(u_specAngleRad), sin(u_specAngleRad));
    float proj = dot(v_uv - 0.5, dir) + 0.5;
    float g0 = smoothstep(0.34, 0.0, proj) * 0.50;
    float g1 = smoothstep(0.68, 1.0, proj) * 0.24;
    float sheen = clamp((g0 + g1) * u_specIntensity, 0.0, 0.80);
    col = 1.0 - (1.0 - col) * (1.0 - vec3(sheen));
  }

  // Edge bevel proximity from mask finite difference (clean on straight rects & curved contours)
  vec2 pxUv = vec2(2.2) / max(vec2(12.0), u_localRect.zw);
  vec2 uvL = v_uv - vec2(pxUv.x, 0.0);
  vec2 uvR = v_uv + vec2(pxUv.x, 0.0);
  vec2 uvU = v_uv - vec2(0.0, pxUv.y);
  vec2 uvD = v_uv + vec2(0.0, pxUv.y);
  float mL = (uvL.x < 0.0 || uvL.x > 1.0 || uvL.y < 0.0 || uvL.y > 1.0) ? 0.0 : texture(u_maskTex, uvL).a;
  float mR = (uvR.x < 0.0 || uvR.x > 1.0 || uvR.y < 0.0 || uvR.y > 1.0) ? 0.0 : texture(u_maskTex, uvR).a;
  float mU = (uvU.x < 0.0 || uvU.x > 1.0 || uvU.y < 0.0 || uvU.y > 1.0) ? 0.0 : texture(u_maskTex, uvU).a;
  float mD = (uvD.x < 0.0 || uvD.x > 1.0 || uvD.y < 0.0 || uvD.y > 1.0) ? 0.0 : texture(u_maskTex, uvD).a;
  float rimAmt = clamp(1.0 - min(min(mL, mR), min(mU, mD)), 0.0, 1.0);

  // Inner caustic specular rim glow + directional rim highlight modulated by Fresnel curve
  if (u_innerGlow > 0.01 && rimAmt > 0.01) {
    vec2 specDir = vec2(cos(u_specAngleRad), sin(u_specAngleRad));
    float edgeDir = dot(v_uv - 0.5, specDir) * 2.0;
    float rimWeight = mix(0.24, 0.96, clamp(0.5 - edgeDir * 0.5, 0.0, 1.0));
    float fresnelRim = mix(0.75, 1.15, clamp(fresnel * 2.2, 0.0, 1.0));
    float rimGlow = rimAmt * rimWeight * u_innerGlow * 0.72 * fresnelRim;
    col = 1.0 - (1.0 - col) * (1.0 - vec3(clamp(rimGlow, 0.0, 0.85)));
  }

  // Prismatic chromatic edge bevel dispersion (cyan/rose/violet) driven harmonically by Fresnel & dispEase
  if (u_dispersion > 0.02 && rimAmt > 0.01) {
    float dispEdge = rimAmt * clamp(dispEase * (0.28 + 0.34 * clamp(fresnel * 2.5, 0.0, 1.0)), 0.0, 0.72);
    vec2 uvA = v_uv + pxUv * 1.4;
    vec2 uvB = v_uv - pxUv * 1.4;
    float mA = (uvA.x < 0.0 || uvA.x > 1.0 || uvA.y < 0.0 || uvA.y > 1.0) ? 0.0 : texture(u_maskTex, uvA).a;
    float mB = (uvB.x < 0.0 || uvB.x > 1.0 || uvB.y < 0.0 || uvB.y > 1.0) ? 0.0 : texture(u_maskTex, uvB).a;
    float sideA = clamp(mA - maskA + rimAmt * 0.65, 0.0, 1.0);
    float sideB = clamp(mB - maskA + rimAmt * 0.65, 0.0, 1.0);
    vec3 prism = vec3(0.133, 0.827, 0.933) * sideA * dispEdge * 0.48
               + vec3(0.957, 0.247, 0.369) * sideB * dispEdge * 0.42;
    if (dispEase > 0.35) {
      prism += vec3(0.659, 0.333, 0.969) * rimAmt * dispEdge * 0.24;
    }
    col = 1.0 - (1.0 - col) * (1.0 - clamp(prism, 0.0, 0.85));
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
      vec2 perp = vec2(-sin(ang), cos(ang)) * dOff * 1.25;
      float dc = ellipseFalloff(v_localPos, center - perp, radii, ang);
      float dm = ellipseFalloff(v_localPos, center + perp, radii, ang);
      if (dc < 1.0) {
        vec3 cCol = vec3(0.133, 0.827, 0.933) * dOp * pow(1.0 - dc, 1.5);
        col = 1.0 - (1.0 - col) * (1.0 - cCol);
      }
      if (dm < 1.0) {
        vec3 mCol = vec3(0.957, 0.247, 0.369) * dOp * 0.92 * pow(1.0 - dm, 1.5);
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
        'u_cauchyB', 'u_fresnelPower', 'u_tirStrength', 'u_edgeRefract', 'u_dispersion', 'u_saturation', 'u_brightness',
        'u_lightRefract', 'u_frostGrain', 'u_tint', 'u_specIntensity', 'u_specAngleRad', 'u_innerGlow',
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

      this.backdropTex = this._makeTexture();
      this.available = true;

      this.canvas.addEventListener('webglcontextlost', (e) => {
        e.preventDefault();
        this.contextLost = true;
        this.available = false;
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
    const field = buildGlassLensNormalField(obj, doc, localBox, { maxGrid: lowComplexity ? 48 : 64 });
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
    if (this.normalTextures.size >= 192) {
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
    if (this.maskTextures.size >= 192) {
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
    if (this.lightCache.size > 160) this.lightCache.clear();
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
    const hasOverlapOrMiddle = plan.segments.length > 1 && plan.segments.some((s) => s.type === 'nonGlassBand')
      || (() => {
        for (let i = 0; i < plan.glassEntries.length; i++) {
          for (let j = i + 1; j < plan.glassEntries.length; j++) {
            if (boundsOverlap(plan.glassEntries[i].expandedBounds, plan.glassEntries[j].worldBounds, 2)) {
              return true;
            }
          }
        }
        return false;
      })();

    // Ping-pong offscreen FBOs are allocated ONLY when glass-over-glass or inter-glass bands actually exist!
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

    for (let si = 0; si < plan.segments.length; si++) {
      const seg = plan.segments[si];

      if (seg.type === 'nonGlassBand') {
        const bandSnap = bandEntries?.get(seg.bandKey);
        const bandTex = bandSnap?.canvas ? this._getBandTexture(seg.bandKey, bandSnap) : null;
        if (bandTex && bandSnap.rect) {
          gl.bindFramebuffer(gl.FRAMEBUFFER, targetFbo);
          gl.viewport(0, 0, pw, ph);
          gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
          this._drawBlitWorldRect(bandTex, bandSnap.rect, viewportW, viewportH, pan, zoom, 1.0);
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
        }
      }

      const cfg = entry.cfg;
      const lb = entry.localBox;
      const wm = entry.worldMat;
      const wmArr = Array.isArray(wm) ? wm : [wm?.a ?? 1, wm?.b ?? 0, wm?.c ?? 0, wm?.d ?? 1, wm?.e ?? 0, wm?.f ?? 0];

      const maskEntry = maskCache.getMask(entry.obj, doc, lb);
      const maskTex = this._getMaskTexture(maskEntry);
      const normalTex = this._getNormalTexture(entry.obj, doc, lb, cfg, lowComplexity);

      gl.bindFramebuffer(gl.FRAMEBUFFER, targetFbo);
      gl.viewport(0, 0, pw, ph);

      // 1. Outer drop shadow pass
      if (cfg.shadowOpacity > 0.01) {
        const pad = Math.ceil(cfg.shadowBlur * 1.6 + Math.abs(cfg.shadowOffsetY) + 12);
        gl.useProgram(this.shadowProg);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.uniform2f(this.shadowLoc.u_viewportSize, viewportW, viewportH);
        gl.uniform2f(this.shadowLoc.u_pan, pan.x, pan.y);
        gl.uniform1f(this.shadowLoc.u_zoom, zoom);
        gl.uniform1i(this.shadowLoc.u_isWorldRect, 0);
        gl.uniform4f(this.shadowLoc.u_localRect, lb.minX - pad, lb.minY - pad, lb.width + pad * 2, lb.height + pad * 2);
        gl.uniform1fv(this.shadowLoc.u_worldMat, wmArr);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, maskTex);
        gl.uniform1i(this.shadowLoc.u_maskTex, 0);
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
        gl.useProgram(this.shadowProg);
        gl.blendFunc(gl.ONE, gl.ONE); // additive screen glow
        gl.uniform2f(this.shadowLoc.u_viewportSize, viewportW, viewportH);
        gl.uniform2f(this.shadowLoc.u_pan, pan.x, pan.y);
        gl.uniform1f(this.shadowLoc.u_zoom, zoom);
        gl.uniform1i(this.shadowLoc.u_isWorldRect, 0);
        gl.uniform4f(this.shadowLoc.u_localRect, lb.minX - pad, lb.minY - pad, lb.width + pad * 2, lb.height + pad * 2);
        gl.uniform1fv(this.shadowLoc.u_worldMat, wmArr);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, maskTex);
        gl.uniform1i(this.shadowLoc.u_maskTex, 0);
        gl.uniform2f(this.shadowLoc.u_localSize, lb.width, lb.height);
        gl.uniform2f(this.shadowLoc.u_offset, 0, 0);
        gl.uniform1f(this.shadowLoc.u_blurRadius, Math.max(4, peakThermal.auraBlur * 1.1));
        gl.uniform4f(this.shadowLoc.u_color, auraRgb[0], auraRgb[1], auraRgb[2], peakThermal.auraOpacity * 0.72);
        gl.uniform1f(this.shadowLoc.u_isAura, 1.0);
        gl.uniform1f(this.shadowLoc.u_expandPad, pad);
        gl.drawArrays(gl.TRIANGLES, 0, 6);
      }

      // 3. Single-Pass Optical Liquid Glass Refraction Pass
      gl.useProgram(this.glassProg);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.uniform2f(this.glassLoc.u_viewportSize, viewportW, viewportH);
      gl.uniform2f(this.glassLoc.u_pan, pan.x, pan.y);
      gl.uniform1f(this.glassLoc.u_zoom, zoom);
      gl.uniform1i(this.glassLoc.u_isWorldRect, 0);
      gl.uniform4f(this.glassLoc.u_localRect, lb.minX, lb.minY, lb.width, lb.height);
      gl.uniform1fv(this.glassLoc.u_worldMat, wmArr);

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, currentBackdropTex);
      gl.uniform1i(this.glassLoc.u_backdropTex, 0);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, maskTex);
      gl.uniform1i(this.glassLoc.u_maskTex, 1);
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, normalTex);
      gl.uniform1i(this.glassLoc.u_normalTex, 2);

      gl.uniform4f(this.glassLoc.u_backdropRect, currentBackdropRect.x, currentBackdropRect.y, currentBackdropRect.width, currentBackdropRect.height);
      gl.uniform3f(this.glassLoc.u_canvasBg, bgRgb[0], bgRgb[1], bgRgb[2]);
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
      gl.uniform1f(this.glassLoc.u_saturation, cfg.saturation);
      gl.uniform1f(this.glassLoc.u_brightness, cfg.brightness);
      gl.uniform1f(this.glassLoc.u_lightRefract, lowComplexity ? 0 : (cfg.lightRefraction ?? 0.85));
      gl.uniform1f(this.glassLoc.u_frostGrain, lowComplexity ? 0 : cfg.frostGrain);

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
        const hzData = new Float32Array(24);
        const hzCore = new Float32Array(18);
        const hzMid = new Float32Array(18);
        hotZones.forEach((z, idx) => {
          const zs = computeGlassThermalState(z.temp);
          hzData[idx * 4] = z.nx;
          hzData[idx * 4 + 1] = z.ny;
          hzData[idx * 4 + 2] = z.radiusNorm;
          hzData[idx * 4 + 3] = zs.glowIntensity;
          const cr = hexToRgbNorm(zs.coreHex);
          const mr = hexToRgbNorm(zs.midHex);
          hzCore.set(cr, idx * 3);
          hzMid.set(mr, idx * 3);
        });
        gl.uniform4fv(this.glassLoc.u_heatZones, hzData);
        gl.uniform3fv(this.glassLoc.u_heatZoneCores, hzCore);
        gl.uniform3fv(this.glassLoc.u_heatZoneMids, hzMid);
      }

      // Refracted background light lobes & caustic arcs
      const rl = lowComplexity ? { lobes: [], causticArcs: [] } : this._getRefractedLightsCached(entry, doc, lightSig);
      const lobes = (rl.lobes || []).slice(0, 4);
      gl.uniform1i(this.glassLoc.u_lobeCount, lobes.length);
      if (lobes.length > 0) {
        const lRect = new Float32Array(16);
        const lCol = new Float32Array(16);
        const lAng = new Float32Array(4);
        lobes.forEach((lbItem, idx) => {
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
        });
        gl.uniform4fv(this.glassLoc.u_lobes, lRect);
        gl.uniform4fv(this.glassLoc.u_lobeColors, lCol);
        gl.uniform1fv(this.glassLoc.u_lobeAngles, lAng);
      }

      const arcs = (rl.causticArcs || []).slice(0, 4);
      gl.uniform1i(this.glassLoc.u_arcCount, arcs.length);
      if (arcs.length > 0) {
        const aRect = new Float32Array(16);
        const aCol = new Float32Array(16);
        const aMeta = new Float32Array(8);
        const aDisp = new Float32Array(4);
        arcs.forEach((arc, idx) => {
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
        });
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
    this.normalTextures.forEach((t) => gl.deleteTexture(t));
    this.normalTextures.clear();
    this.maskTextures.forEach((v) => v?.tex && gl.deleteTexture(v.tex));
    this.maskTextures.clear();
    this.bandTextures.forEach((v) => v?.tex && gl.deleteTexture(v.tex));
    this.bandTextures.clear();
    if (this.backdropTex) gl.deleteTexture(this.backdropTex);
    if (this.neutralNormalTex) gl.deleteTexture(this.neutralNormalTex);
    if (this.accumFbo) gl.deleteFramebuffer(this.accumFbo);
    if (this.accumTex) gl.deleteTexture(this.accumTex);
    if (this.snapFbo) gl.deleteFramebuffer(this.snapFbo);
    if (this.snapTex) gl.deleteTexture(this.snapTex);
    if (this.glassProg) gl.deleteProgram(this.glassProg);
    if (this.shadowProg) gl.deleteProgram(this.shadowProg);
    if (this.blitProg) gl.deleteProgram(this.blitProg);
    if (this.vbo) gl.deleteBuffer(this.vbo);
    if (this.vao) gl.deleteVertexArray(this.vao);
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
