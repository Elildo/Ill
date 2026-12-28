import { clamp, dist, evalCubicBezier } from './math.js';
import {
  cloneDeep,
  createLightObject,
  DEFAULT_LIGHT_CONFIG,
  getCollectDescendants,
  getLightOrigin,
  normalizeLightConfig,
} from '../core/objectManager.js';
import { localToWorld } from './nodeEngine.js';
import { getResolvedSubpaths, shapeToAnchors } from './pathParser.js';
import { OPTICAL_SURFACE_NN_INFO, evaluateOpticalSurfaceNN } from './opticalSurfaceNN.js';
import { hasActiveLiquidGlass, normalizeLiquidGlassConfig } from './liquidGlassEngine.js';

export const LIGHT_LUMINANCE_PRESETS = [
  { id: 'monitor', label: 'Monitor', nits: 250 },
  { id: 'hdr', label: 'HDR', nits: 1000 },
  { id: 'sunlight', label: 'Luz Solar', nits: 3500 },
];

export const LIGHT_STUDIO_PRESETS = [
  {
    id: 'keyStudio',
    label: 'Estúdio Quente',
    patch: {
      emitterType: 'spot',
      color: '#FFF1D4',
      temperatureK: 4800,
      intensity: 118,
      luminanceNits: 1000,
      luminanceCdM2: 1000,
      dispersion: 58,
      sourceSize: 16,
      falloffType: 'natural',
      coneAngle: 64,
      opacity: 0.94,
      ambientDarkness: 0.62,
      ambientColor: '#060813',
      shadow: { intensity: 82, softness: 46, gradientDistance: 74, transparency: 68, penumbraReach: 45, color: '#05070E' },
      reflection: { intensity: 56, range: 52, objectColorInfluence: 62, rimIntensity: 42 },
    },
  },
  {
    id: 'sunlightHard',
    label: 'Luz Solar',
    patch: {
      emitterType: 'point',
      color: '#FFF7E4',
      temperatureK: 5700,
      intensity: 145,
      luminanceNits: 3500,
      luminanceCdM2: 3500,
      dispersion: 44,
      sourceSize: 6,
      falloffType: 'smooth',
      opacity: 0.96,
      ambientDarkness: 0.34,
      ambientColor: '#0D1629',
      shadow: { intensity: 86, softness: 22, gradientDistance: 84, transparency: 54, penumbraReach: 24, color: '#070B18' },
      reflection: { intensity: 64, range: 60, objectColorInfluence: 72, rimIntensity: 52 },
    },
  },
  {
    id: 'moonlight',
    label: 'Luar Frio',
    patch: {
      emitterType: 'point',
      color: '#A9C8FF',
      temperatureK: 8600,
      intensity: 98,
      luminanceNits: 650,
      luminanceCdM2: 650,
      dispersion: 66,
      sourceSize: 22,
      falloffType: 'inverseSq',
      opacity: 0.9,
      ambientDarkness: 0.78,
      ambientColor: '#04091A',
      shadow: { intensity: 84, softness: 58, gradientDistance: 78, transparency: 64, penumbraReach: 56, color: '#030816' },
      reflection: { intensity: 44, range: 54, objectColorInfluence: 48, rimIntensity: 48 },
    },
  },
  {
    id: 'neonCyber',
    label: 'Neon Ciano',
    patch: {
      emitterType: 'point',
      color: '#22D3EE',
      temperatureK: 6800,
      intensity: 138,
      luminanceNits: 1400,
      luminanceCdM2: 1400,
      dispersion: 62,
      sourceSize: 18,
      falloffType: 'inverseSq',
      opacity: 0.95,
      ambientDarkness: 0.76,
      ambientColor: '#080518',
      shadow: { intensity: 86, softness: 48, gradientDistance: 70, transparency: 62, penumbraReach: 48, color: '#050412' },
      reflection: { intensity: 76, range: 64, objectColorInfluence: 78, rimIntensity: 74 },
    },
  },
  {
    id: 'candle',
    label: 'Vela / Âmbar',
    patch: {
      emitterType: 'point',
      color: '#FF9B42',
      temperatureK: 2300,
      intensity: 108,
      luminanceNits: 420,
      luminanceCdM2: 420,
      dispersion: 72,
      sourceSize: 20,
      falloffType: 'inverseSq',
      opacity: 0.92,
      ambientDarkness: 0.82,
      ambientColor: '#120806',
      shadow: { intensity: 76, softness: 66, gradientDistance: 68, transparency: 72, penumbraReach: 64, color: '#0D0504' },
      reflection: { intensity: 62, range: 46, objectColorInfluence: 80, rimIntensity: 36 },
    },
  },
  {
    id: 'stageSpot',
    label: 'Holofote Palco',
    patch: {
      emitterType: 'spot',
      color: '#FFE7B3',
      temperatureK: 4200,
      intensity: 162,
      luminanceNits: 2200,
      luminanceCdM2: 2200,
      dispersion: 48,
      sourceSize: 10,
      falloffType: 'natural',
      coneAngle: 42,
      opacity: 0.98,
      ambientDarkness: 0.8,
      ambientColor: '#05060D',
      shadow: { intensity: 92, softness: 34, gradientDistance: 82, transparency: 52, penumbraReach: 34, color: '#04050B' },
      reflection: { intensity: 58, range: 52, objectColorInfluence: 65, rimIntensity: 56 },
    },
  },
];

/**
 * Evaluates normalized physical light attenuation at t in [0..1] for smooth multi-stop gradients.
 */
export function sampleFalloffCurve(falloffType = 'natural', dispersionPct = 55, t = 0) {
  const x = clamp(t, 0, 1);
  if (x >= 1) return 0;
  const disp = clamp(dispersionPct / 100, 0, 1);
  if (falloffType === 'linear') {
    const exp = 0.85 + (1 - disp) * 0.6;
    return clamp(Math.pow(1 - x, exp), 0, 1);
  }
  if (falloffType === 'smooth') {
    const u = Math.pow(x, 0.72 + disp * 0.45);
    return clamp(1 - (3 * u * u - 2 * u * u * u), 0, 1);
  }
  if (falloffType === 'inverseSq') {
    const k = 4.2 + (1 - disp) * 10.5;
    const raw = 1 / (1 + k * x * x);
    const minEnd = 1 / (1 + k);
    return clamp((raw - minEnd) / (1 - minEnd), 0, 1) * (1 - Math.pow(x, 4) * 0.35);
  }
  // 'natural': smooth cosine + gentle inverse-power studio falloff
  const cosTerm = Math.cos(x * Math.PI * 0.5);
  const power = 1.15 + (1 - disp) * 0.95;
  return clamp(Math.pow(Math.max(0, cosTerm), power), 0, 1);
}

export function parseHexRgb(hex) {
  if (!hex || typeof hex !== 'string') return { r: 255, g: 230, b: 184 };
  let h = hex.trim().replace(/^#/, '');
  if (h.length === 3) {
    h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
  }
  if (h.length < 6) return { r: 255, g: 230, b: 184 };
  const n = parseInt(h.slice(0, 6), 16);
  if (!Number.isFinite(n)) return { r: 255, g: 230, b: 184 };
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

export function rgbToHex({ r, g, b }) {
  const c = (v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  return `#${c(r)}${c(g)}${c(b)}`;
}

/**
 * Converts Kelvin color temperature (1800K..12000K) into an RGB tint.
 */
export function kelvinToRgb(kelvin = 5500) {
  const temp = clamp(Number(kelvin) || 5500, 1000, 15000) / 100;
  let r, g, b;
  if (temp <= 66) {
    r = 255;
    g = 99.4708025861 * Math.log(Math.max(1, temp)) - 161.1195681661;
    b = temp <= 19 ? 0 : 138.5177312231 * Math.log(Math.max(1, temp - 10)) - 305.0447927307;
  } else {
    r = 329.698727446 * Math.pow(Math.max(1, temp - 60), -0.1332047592);
    g = 288.1221695283 * Math.pow(Math.max(1, temp - 60), -0.0755148492);
    b = 255;
  }
  return {
    r: clamp(r, 0, 255),
    g: clamp(g, 0, 255),
    b: clamp(b, 0, 255),
  };
}

export function mixRgb(c1, c2, t) {
  const f = clamp(t, 0, 1);
  return {
    r: c1.r + (c2.r - c1.r) * f,
    g: c1.g + (c2.g - c1.g) * f,
    b: c1.b + (c2.b - c1.b) * f,
  };
}

/**
 * Multiplies base light color with normalized Kelvin temperature tint cleanly.
 */
export function computeEffectiveLightRgb(colorHex, temperatureK = 4800) {
  const base = parseHexRgb(colorHex);
  const kRgb = kelvinToRgb(temperatureK);
  // Blend multiplicatively while keeping saturation balanced
  const mult = {
    r: (base.r * kRgb.r) / 255,
    g: (base.g * kRgb.g) / 255,
    b: (base.b * kRgb.b) / 255,
  };
  return mixRgb(base, mult, 0.58);
}

/**
 * Maps luminance (10..20000 cd/m² / nits) into a smooth perceptual optical exposure gain.
 */
export function luminanceToGain(cdM2 = 1000) {
  const v = clamp(Number(cdM2) || 1000, 10, 20000);
  // Reference 250 nits ~ 0.68, 1000 nits ~ 1.05, 3500 nits ~ 1.48, 20000 nits ~ 2.05
  return clamp(0.32 + Math.log10(v / 10 + 1) * 0.52, 0.25, 2.25);
}

export function isLightVisibleInTree(doc, obj, layerMap = null) {
  if (!doc || !obj || obj.visible === false) return false;
  const map = layerMap || new Map((doc.layers || []).map((l) => [l.id, l]));
  let lid = obj.layerId;
  const seen = new Set();
  while (lid && !seen.has(lid)) {
    seen.add(lid);
    const lyr = map.get(lid);
    if (!lyr) break;
    if (lyr.visible === false) return false;
    lid = lyr.parentLayerId;
  }
  let pid = obj.parentId;
  const seenP = new Set();
  while (pid && !seenP.has(pid)) {
    seenP.add(pid);
    const pObj = doc.objects?.[pid];
    if (!pObj || pObj.visible === false) return false;
    pid = pObj.parentId;
  }
  return true;
}

export function isRasterizedTextObject(obj) {
  if (!obj || obj.kind !== 'image') return false;
  if (obj.isRasterizedText === true || obj.rasterizedFrom === 'text') return true;
  if (typeof obj.name === 'string' && /\(Raster\s+\d+\s*DPI\)/i.test(obj.name)) return true;
  return false;
}

export function isLightingExemptObject(obj) {
  if (!obj) return true;
  return obj.kind === 'text' || isRasterizedTextObject(obj);
}

export function canObjectBlockLightByDefault(obj) {
  if (!obj || isLightingExemptObject(obj)) return false;
  return (
    obj.kind === 'shape' ||
    obj.kind === 'path' ||
    obj.kind === 'group' ||
    obj.kind === 'symbolInstance' ||
    obj.kind === 'smartObject'
  );
}

export function getObjectLightingFlags(obj) {
  if (!obj || isLightingExemptObject(obj)) return { blockLight: false, castShadow: false };
  const defBlock = canObjectBlockLightByDefault(obj);
  const blockLight =
    obj.lighting && typeof obj.lighting.blockLight === 'boolean'
      ? obj.lighting.blockLight
      : defBlock;
  const castShadow =
    obj.lighting && typeof obj.lighting.castShadow === 'boolean'
      ? obj.lighting.castShadow
      : true;
  return { blockLight, castShadow };
}

function getHexAlphaMultiplier(hex) {
  if (!hex || typeof hex !== 'string') return 1;
  const clean = hex.trim().replace(/^#/, '');
  if (clean.length === 8) {
    const a = parseInt(clean.slice(6, 8), 16);
    if (Number.isFinite(a)) return clamp(a / 255, 0, 1);
  } else if (clean.length === 4) {
    const a = parseInt(clean[3] + clean[3], 16);
    if (Number.isFinite(a)) return clamp(a / 255, 0, 1);
  }
  return 1;
}

function computeFillOpacity(obj) {
  if (!obj) return 0;
  if (obj.kind === 'image' || obj.kind === 'video') return 1;
  const f = obj.fill;
  if (!f || !f.type || f.type === 'none') return 0;
  const baseOp = clamp(f.opacity ?? 1, 0, 1);
  if (f.type === 'solid') {
    if (!f.color || f.color === 'none' || f.color === 'transparent') return 0;
    return clamp(baseOp * getHexAlphaMultiplier(f.color), 0, 1);
  }
  if ((f.type === 'linear' || f.type === 'radial') && Array.isArray(f.gradientStops) && f.gradientStops.length > 0) {
    const avgStopOp =
      f.gradientStops.reduce((sum, st) => sum + clamp((st?.opacity ?? 1) * getHexAlphaMultiplier(st?.color), 0, 1), 0) /
      f.gradientStops.length;
    return clamp(baseOp * avgStopOp, 0, 1);
  }
  return baseOp;
}

function computeStrokeMetrics(obj) {
  const s = obj?.stroke;
  if (!s || (s.width || 0) <= 0 || !s.color || s.color === 'none' || s.color === 'transparent') {
    return { width: 0, opacity: 0 };
  }
  return {
    width: Number(s.width) || 0,
    opacity: clamp((s.opacity ?? 1) * getHexAlphaMultiplier(s.color), 0, 1),
  };
}

function getDominantObjectColorHex(obj, doc) {
  if (!obj) return '#8B5CF6';
  if (obj.fill?.type === 'solid' && obj.fill.color && obj.fill.color !== 'none') {
    return obj.fill.color;
  }
  if ((obj.fill?.type === 'linear' || obj.fill?.type === 'radial') && obj.fill.gradientStops?.[0]?.color) {
    return obj.fill.gradientStops[0].color;
  }
  if (obj.fill?.type === 'pattern' && obj.fill.patternColor) {
    return obj.fill.patternColor;
  }
  if ((obj.stroke?.width || 0) > 0 && obj.stroke?.color && obj.stroke.color !== 'none') {
    return obj.stroke.color;
  }
  if (obj.kind === 'text' && obj.text?.color) return obj.text.color;
  if (obj.kind === 'group' && Array.isArray(obj.childIds)) {
    for (const cid of obj.childIds) {
      const c = doc?.objects?.[cid];
      if (c) return getDominantObjectColorHex(c, doc);
    }
  }
  return '#CBD5E1';
}

function distPtToLine(p, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-8) return dist(p, a);
  return Math.abs(dy * p.x - dx * p.y + b.x * a.y - b.y * a.x) / Math.sqrt(lenSq);
}

function flattenCurvePtsAdaptive(p0, p1, p2, p3, maxSteps = 24) {
  const chord = dist(p0, p3);
  const net = dist(p0, p1) + dist(p1, p2) + dist(p2, p3);
  const flatness = Math.max(distPtToLine(p1, p0, p3), distPtToLine(p2, p0, p3));
  const bend = Math.max(flatness, net - chord);
  if (bend < 0.2 && chord < 10) return [p0, p3];
  const steps = clamp(Math.ceil(Math.max(Math.sqrt(bend / 0.25) * 2.1, chord / 14)), 4, maxSteps);
  const out = [p0];
  for (let i = 1; i < steps; i++) {
    out.push(evalCubicBezier(p0, p1, p2, p3, i / steps));
  }
  out.push(p3);
  return out;
}

function subpathToWorldPolyline(sp, worldTransformFn) {
  const anchors = sp?.anchors || [];
  if (anchors.length < 2) return null;
  const closed = Boolean(sp.closed);
  const segCount = closed ? anchors.length : anchors.length - 1;
  const pts = [];
  const edgeCurved = [];
  let lastSegCurved = false;
  const pushPt = (pt, curvedFlag) => {
    if (pts.length === 0) {
      pts.push(pt);
      return;
    }
    if (dist(pts[pts.length - 1], pt) > 0.25) {
      edgeCurved.push(Boolean(curvedFlag));
      pts.push(pt);
    }
  };
  for (let i = 0; i < segCount; i++) {
    const a = anchors[i];
    const b = anchors[(i + 1) % anchors.length];
    const p0 = worldTransformFn(a);
    const p3 = worldTransformFn(b);
    const isCurved = Boolean(a.outHandle || b.inHandle);
    lastSegCurved = isCurved;
    if (!isCurved) {
      if (pts.length === 0) pts.push(p0);
      pushPt(p3, false);
    } else {
      const p1 = a.outHandle ? worldTransformFn(a.outHandle) : p0;
      const p2 = b.inHandle ? worldTransformFn(b.inHandle) : p3;
      const sampled = flattenCurvePtsAdaptive(p0, p1, p2, p3, 24);
      for (let k = 0; k < sampled.length; k++) {
        pushPt(sampled[k], k > 0);
      }
    }
  }
  if (closed && pts.length > 2 && dist(pts[0], pts[pts.length - 1]) < 0.25) {
    pts.pop();
    const poppedCurved = edgeCurved.pop();
    edgeCurved.push(typeof poppedCurved === 'boolean' ? poppedCurved : lastSegCurved);
  } else if (closed && pts.length >= 2) {
    edgeCurved.push(lastSegCurved);
  }
  if (pts.length < 2) return null;
  return { pts, closed, edgeCurved };
}

function computePolygonSignedArea(pts) {
  let area = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    area += a.x * b.y - b.x * a.y;
  }
  return area * 0.5;
}

const localPolyCache = new WeakMap();

function getCachedDirectObjectPolys(obj) {
  if (!obj || obj.parentId !== null) return null;
  if (obj.kind !== 'path' && obj.kind !== 'shape') return null;
  const tr = obj.transform || {};
  const tx = tr.x || 0;
  const ty = tr.y || 0;
  const tw = tr.width || 0;
  const th = tr.height || 0;
  const trot = tr.rotation || 0;
  const tsx = tr.scaleX ?? 1;
  const tsy = tr.scaleY ?? 1;
  const prev = localPolyCache.get(obj);
  if (
    prev &&
    prev.tx === tx &&
    prev.ty === ty &&
    prev.tw === tw &&
    prev.th === th &&
    prev.trot === trot &&
    prev.tsx === tsx &&
    prev.tsy === tsy &&
    prev.anchorsRef === obj.anchors &&
    prev.subpathsRef === obj.subpaths &&
    prev.shapeKind === obj.shapeKind &&
    prev.cornerRadius === obj.cornerRadius &&
    prev.closed === obj.closed
  ) {
    return prev.polys;
  }
  const subpaths = obj.kind === 'path' ? getResolvedSubpaths(obj) : [{ id: 'shape', ...shapeToAnchors(obj) }];
  const worldFn = (p) => localToWorld(obj, p);
  const polys = [];
  for (const sp of subpaths) {
    const poly = subpathToWorldPolyline(sp, worldFn);
    if (poly) polys.push(poly);
  }
  localPolyCache.set(obj, {
    tx,
    ty,
    tw,
    th,
    trot,
    tsx,
    tsy,
    anchorsRef: obj.anchors,
    subpathsRef: obj.subpaths,
    shapeKind: obj.shapeKind,
    cornerRadius: obj.cornerRadius,
    closed: obj.closed,
    polys,
  });
  return polys;
}

function buildWorldMatrixChain(doc, obj, overridesMap = null) {
  const chain = [];
  let curr = obj;
  const seen = new Set();
  while (curr && !seen.has(curr.id)) {
    seen.add(curr.id);
    const eff = overridesMap?.get?.(curr.id) || curr;
    chain.unshift(eff);
    curr = curr.parentId ? doc.objects?.[curr.parentId] : null;
  }
  return (localPt) => {
    let pt = { x: localPt.x, y: localPt.y };
    for (let i = chain.length - 1; i >= 0; i--) {
      const owner = chain[i];
      const wPt = localToWorld(owner, pt);
      if (i > 0) {
        const parent = chain[i - 1];
        pt = {
          x: wPt.x - (parent.transform?.x || 0),
          y: wPt.y - (parent.transform?.y || 0),
        };
      } else {
        pt = wPt;
      }
    }
    return pt;
  };
}

/**
 * Extracts world-space vector obstacle records for an artboard in exact SVG paint order (bottom-to-top).
 * Attaches `_sceneItems` with surface geometry and `_lightZMap` with light Z indices.
 */
export function extractArtboardObstacles(doc, artboard, opts = {}) {
  if (!doc || !artboard) return [];
  const layerMap = new Map((doc.layers || []).map((l) => [l.id, l]));
  const overridesMap = opts.overridesMap || null;
  const obstacles = [];
  const sceneItems = [];
  const lightZMap = new Map();
  const visitedObjIds = new Set();
  const boundHostIds = new Set();
  Object.values(doc.objects || {}).forEach((raw) => {
    const o = overridesMap?.get?.(raw?.id) || raw;
    if (o?.kind === 'light' && o.light?.hostObjectId && (!o.artboardId || o.artboardId === artboard.id)) {
      boundHostIds.add(o.light.hostObjectId);
    }
  });
  let nextZ = 0;

  const pushObstaclePoly = (
    obj,
    zIndex,
    poly,
    castShadow,
    domColor,
    surfaceOpacity = 1,
    hasSolidInterior = true,
    extraMeta = {}
  ) => {
    const pts = poly.pts;
    const closed = Boolean(poly.closed && pts.length >= 3 && hasSolidInterior);
    const area = closed ? computePolygonSignedArea(pts) : 0;
    const windingSign = area >= 0 ? 1 : -1;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    const edges = [];
    const segCount = poly.closed && pts.length >= 3 ? pts.length : pts.length - 1;
    for (let i = 0; i < segCount; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % pts.length];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy);
      if (len < 0.2) continue;
      minX = Math.min(minX, a.x, b.x);
      minY = Math.min(minY, a.y, b.y);
      maxX = Math.max(maxX, a.x, b.x);
      maxY = Math.max(maxY, a.y, b.y);
      const nx = (dy / len) * windingSign;
      const ny = (-dx / len) * windingSign;
      edges.push({
        x1: a.x,
        y1: a.y,
        x2: b.x,
        y2: b.y,
        dx,
        dy,
        minX: Math.min(a.x, b.x),
        maxX: Math.max(a.x, b.x),
        minY: Math.min(a.y, b.y),
        maxY: Math.max(a.y, b.y),
        len,
        nx,
        ny,
        vNx1: nx,
        vNy1: ny,
        vNx2: nx,
        vNy2: ny,
        isCurved: Boolean(poly.edgeCurved?.[i]),
        ownerId: obj.id,
        ownerZ: zIndex,
      });
    }
    if (edges.length === 0) return null;
    if (edges.length >= 2) {
      const adjLimit = closed ? edges.length : edges.length - 1;
      for (let i = 0; i < adjLimit; i++) {
        const e1 = edges[i];
        const e2 = edges[(i + 1) % edges.length];
        if (Math.hypot(e2.x1 - e1.x2, e2.y1 - e1.y2) > 1.2) continue;
        const dot = e1.nx * e2.nx + e1.ny * e2.ny;
        if (dot > 0.72) {
          const sx = e1.nx + e2.nx;
          const sy = e1.ny + e2.ny;
          const sl = Math.hypot(sx, sy) || 1;
          const vnx = sx / sl;
          const vny = sy / sl;
          e1.vNx2 = vnx;
          e1.vNy2 = vny;
          e2.vNx1 = vnx;
          e2.vNy1 = vny;
        }
      }
    }
    const op = clamp(surfaceOpacity, 0, 1);
    const isLiquidGlass = Boolean(extraMeta.isLiquidGlass);
    const isTransparentLiquidGlass = Boolean(extraMeta.isTransparentLiquidGlass);
    const rec = {
      id: obj.id,
      zIndex,
      castShadow,
      closed,
      hasFill: hasSolidInterior,
      opacity: op,
      transmittance: clamp(1 - op, 0, 1),
      blocksRays: isTransparentLiquidGlass ? false : (hasSolidInterior && op >= 0.82),
      isLiquidGlass,
      isTransparentLiquidGlass,
      liquidGlassCfg: extraMeta.liquidGlassCfg || null,
      effObjOp: extraMeta.effObjOp ?? 1,
      colorHex: domColor,
      colorRgb: parseHexRgb(domColor),
      bbox: { minX, minY, maxX, maxY },
      pts,
      edges,
    };
    obstacles.push(rec);
    return rec;
  };

  const computePolyBBox = (polys) => {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const poly of polys) {
      for (const pt of poly.pts) {
        if (pt.x < minX) minX = pt.x;
        if (pt.y < minY) minY = pt.y;
        if (pt.x > maxX) maxX = pt.x;
        if (pt.y > maxY) maxY = pt.y;
      }
    }
    if (!Number.isFinite(minX)) return null;
    return { minX, minY, maxX, maxY };
  };

  const collectObject = (rawObj, parentCastShadow = true, parentBlock = true, parentOpacity = 1) => {
    if (!rawObj) return;
    visitedObjIds.add(rawObj.id);
    const obj = overridesMap?.get?.(rawObj.id) || rawObj;
    if (obj.kind === 'light') {
      if (!obj.artboardId || obj.artboardId === artboard.id) {
        lightZMap.set(obj.id, nextZ++);
      }
      return;
    }
    if (obj.artboardId && obj.artboardId !== artboard.id) return;
    if (!isLightVisibleInTree(doc, obj, layerMap)) return;
    const isBoundEmitterTarget = boundHostIds.has(obj.id);
    const isExempt = isLightingExemptObject(obj);
    // Text boxes and rasterized text never block light unless explicitly converted to an emitter/obstacle
    if (isExempt && !isBoundEmitterTarget) return;

    const effObjOp = clamp(parentOpacity * (obj.opacity ?? 1), 0, 1);
    if (effObjOp <= 0.03) return;

    const flags = getObjectLightingFlags(obj);
    const blockLight = !isExempt && parentBlock && flags.blockLight;
    const castShadow = !isExempt && parentCastShadow && flags.castShadow;
    const lgActive = hasActiveLiquidGlass(obj);
    const lgCfg = lgActive ? normalizeLiquidGlassConfig(obj.liquidGlass) : null;
    const lgTransparent = Boolean(lgActive && !lgCfg.keepObjectFill);

    if (obj.kind === 'group') {
      const kids = obj.childIds || [];
      const renderKids = (obj.hasClipMask || obj.hasOpacityMask) && kids.length > 1 ? kids.slice(1) : kids;
      const beforeSceneIdx = sceneItems.length;
      const beforeObsIdx = obstacles.length;
      const groupZ = nextZ;
      for (const cid of renderKids) {
        if (doc.objects?.[cid]) collectObject(doc.objects[cid], castShadow, blockLight, effObjOp);
      }
      if ((isBoundEmitterTarget || lgTransparent) && sceneItems.length > beforeSceneIdx) {
        const descItems = sceneItems.slice(beforeSceneIdx);
        const combinedPolys = [];
        let gHasFill = false;
        let gStrokeW = 0;
        let gSurfOp = 0;
        let gColor = descItems[0]?.colorHex || getDominantObjectColorHex(obj, doc);
        const memberIds = new Set(getCollectDescendants(doc, obj.id));
        descItems.forEach((it) => {
          if (it.polys?.length) combinedPolys.push(...it.polys);
          if (it.hasFill) gHasFill = true;
          if ((it.strokeWidth || 0) > gStrokeW) gStrokeW = it.strokeWidth;
          if ((it.surfaceOpacity || 0) > gSurfOp) gSurfOp = it.surfaceOpacity;
        });
        const gBBox = computePolyBBox(combinedPolys);
        if (lgTransparent) {
          sceneItems.length = beforeSceneIdx;
          obstacles.length = beforeObsIdx;
          const lgBodyOp = clamp(effObjOp * Math.max(0.10, (lgCfg.tintOpacity ?? 0.16) * 0.72), 0.08, 0.78);
          const lgColor = lgCfg.tintOpacity > 0.12 && lgCfg.tintColor ? lgCfg.tintColor : (lgCfg.edgeColor || gColor);
          if (gBBox && combinedPolys.length > 0) {
            if (blockLight) {
              combinedPolys.forEach((poly) => {
                pushObstaclePoly(obj, groupZ, poly, castShadow && !isBoundEmitterTarget, lgColor, lgBodyOp, true, {
                  isLiquidGlass: true,
                  isTransparentLiquidGlass: true,
                  liquidGlassCfg: lgCfg,
                  effObjOp,
                });
              });
            }
            sceneItems.push({
              id: obj.id,
              name: obj.name || '',
              zIndex: groupZ,
              blockLight,
              castShadow: castShadow && !isBoundEmitterTarget,
              hasFill: true,
              strokeWidth: gStrokeW,
              surfaceOpacity: lgBodyOp,
              transmittance: clamp(1 - lgBodyOp, 0, 1),
              isLiquidGlass: true,
              isTransparentLiquidGlass: true,
              liquidGlassCfg: lgCfg,
              effObjOp,
              colorHex: lgColor,
              polys: combinedPolys,
              bbox: gBBox,
              memberIds,
            });
          }
        } else if (gBBox && combinedPolys.length > 0) {
          sceneItems.push({
            id: obj.id,
            name: obj.name || '',
            zIndex: groupZ,
            blockLight: false,
            castShadow: false,
            hasFill: gHasFill,
            strokeWidth: gStrokeW,
            surfaceOpacity: Math.max(0.25, gSurfOp),
            transmittance: clamp(1 - gSurfOp, 0, 1),
            isLiquidGlass: lgActive,
            isTransparentLiquidGlass: false,
            liquidGlassCfg: lgCfg,
            effObjOp,
            colorHex: gColor,
            polys: combinedPolys,
            bbox: gBBox,
            memberIds,
          });
        }
      }
      return;
    }

    const objZ = nextZ++;
    const toWorld = buildWorldMatrixChain(doc, obj, overridesMap);
    const itemPolys = [];
    let hasFill = false;
    let strokeWidth = 0;
    let surfaceOpacity = 0;
    let itemColorHex = getDominantObjectColorHex(obj, doc);

    if (obj.kind === 'symbolInstance' && doc.symbols?.[obj.symbolId]) {
      const sym = doc.symbols[obj.symbolId];
      const sx = (obj.transform?.width || sym.width || 1) / Math.max(1, sym.width || 1);
      const sy = (obj.transform?.height || sym.height || 1) / Math.max(1, sym.height || 1);
      const walkSym = (sid) => {
        const sObj = sym.objects?.[sid];
        if (!sObj || sObj.visible === false || isLightingExemptObject(sObj)) return;
        if (sObj.kind === 'group') {
          (sObj.childIds || []).forEach(walkSym);
          return;
        }
        const sOp = clamp(effObjOp * (sObj.opacity ?? 1), 0, 1);
        if (sOp <= 0.03) return;
        const fOp = clamp(sOp * computeFillOpacity(sObj), 0, 1);
        const st = computeStrokeMetrics(sObj);
        const stOp = clamp(sOp * st.opacity, 0, 1);
        const sSolid = fOp > 0.03;
        const sStroke = st.width > 0 && stOp > 0.03;
        if (!sSolid && !sStroke) return;
        if (sSolid) hasFill = true;
        if (sStroke && st.width > strokeWidth) strokeWidth = st.width;
        const sSurfOp = sSolid ? fOp : clamp(stOp * clamp(st.width / 10, 0.25, 0.9), 0, 1);
        surfaceOpacity = Math.max(surfaceOpacity, sSurfOp);
        const sSubs = sObj.kind === 'path' ? getResolvedSubpaths(sObj) : sObj.kind === 'shape' ? [shapeToAnchors(sObj)] : [];
        sSubs.forEach((sp) => {
          const poly = subpathToWorldPolyline(sp, (p) => {
            const lp = localToWorld(sObj, p);
            return toWorld({ x: lp.x * sx, y: lp.y * sy });
          });
          if (poly) {
            itemPolys.push(poly);
            if (blockLight) pushObstaclePoly(obj, objZ, poly, castShadow, getDominantObjectColorHex(sObj, doc), sSurfOp, sSolid);
          }
        });
      };
      (sym.rootIds || []).forEach(walkSym);
    } else if (obj.kind === 'smartObject' && obj.embeddedObjects) {
      const walkSmart = (sid) => {
        const sObj = obj.embeddedObjects?.[sid];
        if (!sObj || sObj.visible === false || isLightingExemptObject(sObj)) return;
        if (sObj.kind === 'group') {
          (sObj.childIds || []).forEach(walkSmart);
          return;
        }
        const sOp = clamp(effObjOp * (sObj.opacity ?? 1), 0, 1);
        if (sOp <= 0.03) return;
        const fOp = clamp(sOp * computeFillOpacity(sObj), 0, 1);
        const st = computeStrokeMetrics(sObj);
        const stOp = clamp(sOp * st.opacity, 0, 1);
        const sSolid = fOp > 0.03;
        const sStroke = st.width > 0 && stOp > 0.03;
        if (!sSolid && !sStroke) return;
        if (sSolid) hasFill = true;
        if (sStroke && st.width > strokeWidth) strokeWidth = st.width;
        const sSurfOp = sSolid ? fOp : clamp(stOp * clamp(st.width / 10, 0.25, 0.9), 0, 1);
        surfaceOpacity = Math.max(surfaceOpacity, sSurfOp);
        const sSubs = sObj.kind === 'path' ? getResolvedSubpaths(sObj) : sObj.kind === 'shape' ? [shapeToAnchors(sObj)] : [];
        sSubs.forEach((sp) => {
          const poly = subpathToWorldPolyline(sp, (p) => toWorld(localToWorld(sObj, p)));
          if (poly) {
            itemPolys.push(poly);
            if (blockLight) pushObstaclePoly(obj, objZ, poly, castShadow, getDominantObjectColorHex(sObj, doc), sSurfOp, sSolid);
          }
        });
      };
      (obj.rootIds || []).forEach(walkSmart);
    } else {
      let subpaths = [];
      const isMedia = obj.kind === 'image' || obj.kind === 'video';
      const isTextEmitter = isExempt && isBoundEmitterTarget;
      const effFillOp = isTextEmitter ? effObjOp : clamp(effObjOp * computeFillOpacity(obj), 0, 1);
      const st = computeStrokeMetrics(obj);
      const effStrokeOp = clamp(effObjOp * st.opacity, 0, 1);

      const lgBodyOp = lgTransparent
        ? clamp(effObjOp * Math.max(0.10, (lgCfg.tintOpacity ?? 0.16) * 0.72), 0.08, 0.78)
        : 0;
      hasFill = lgTransparent ? true : effFillOp > 0.03;
      strokeWidth = st.width > 0 && effStrokeOp > 0.03 ? st.width : 0;
      if (!hasFill && strokeWidth <= 0) return;

      surfaceOpacity = lgTransparent
        ? lgBodyOp
        : (hasFill ? effFillOp : clamp(effStrokeOp * clamp(strokeWidth / 10, 0.25, 0.9), 0, 1));
      if (surfaceOpacity <= 0.03) return;

      const baseDomColor = getDominantObjectColorHex(obj, doc);
      const domColor = lgTransparent
        ? (lgCfg.tintOpacity > 0.12 && lgCfg.tintColor ? lgCfg.tintColor : (lgCfg.edgeColor || baseDomColor))
        : baseDomColor;
      itemColorHex = domColor;
      const obsExtra = lgActive
        ? {
            isLiquidGlass: true,
            isTransparentLiquidGlass: lgTransparent,
            liquidGlassCfg: lgCfg,
            effObjOp,
          }
        : undefined;
      const cachedPolys = isTextEmitter ? null : getCachedDirectObjectPolys(obj);
      if (cachedPolys) {
        for (const poly of cachedPolys) {
          itemPolys.push(poly);
          if (blockLight) pushObstaclePoly(obj, objZ, poly, castShadow, domColor, surfaceOpacity, hasFill, obsExtra);
        }
      } else {
        if (obj.kind === 'path') {
          subpaths = getResolvedSubpaths(obj);
        } else if (obj.kind === 'shape') {
          subpaths = [{ id: 'shape', ...shapeToAnchors(obj) }];
        } else if (isMedia || isTextEmitter) {
          const w = Math.max(8, obj.transform?.width || 120);
          const h = Math.max(8, obj.transform?.height || 48);
          subpaths = [{
            closed: true,
            anchors: [
              { x: 0, y: 0 },
              { x: w, y: 0 },
              { x: w, y: h },
              { x: 0, y: h },
            ],
          }];
        }

        for (const sp of subpaths) {
          const poly = subpathToWorldPolyline(sp, toWorld);
          if (poly) {
            itemPolys.push(poly);
            if (blockLight) pushObstaclePoly(obj, objZ, poly, castShadow, domColor, surfaceOpacity, hasFill, obsExtra);
          }
        }
      }
    }

    if (itemPolys.length > 0 && surfaceOpacity > 0.03 && (hasFill || strokeWidth > 0)) {
      const bbox = computePolyBBox(itemPolys);
      if (bbox) {
        sceneItems.push({
          id: obj.id,
          name: obj.name || '',
          zIndex: objZ,
          blockLight,
          castShadow,
          hasFill,
          strokeWidth,
          surfaceOpacity,
          transmittance: clamp(1 - surfaceOpacity, 0, 1),
          isLiquidGlass: lgActive,
          isTransparentLiquidGlass: lgTransparent,
          liquidGlassCfg: lgCfg,
          effObjOp,
          colorHex: itemColorHex,
          polys: itemPolys,
          bbox,
        });
      }
    }
  };

  const walkLayer = (layer, parentLayerOp = 1) => {
    if (!layer || layer.visible === false) return;
    const effLayerOp = clamp(parentLayerOp * (layer.opacity ?? 1), 0, 1);
    for (const oid of layer.objectIds || []) {
      const rawObj = doc.objects?.[oid];
      if (!rawObj || rawObj.parentId !== null) continue;
      collectObject(rawObj, true, true, effLayerOp);
    }
    for (const cid of layer.childLayerIds || []) {
      const sub = layerMap.get(cid);
      if (sub) walkLayer(sub, effLayerOp);
    }
  };

  for (const layer of doc.layers || []) {
    if (!layer.parentLayerId) walkLayer(layer, 1);
  }

  // Fallback for any unindexed root objects
  for (const obj of Object.values(doc.objects || {})) {
    if (!obj || obj.parentId !== null || visitedObjIds.has(obj.id)) continue;
    collectObject(obj, true, true, 1);
  }

  obstacles._sceneItems = sceneItems;
  obstacles._lightZMap = lightZMap;
  return obstacles;
}

function segmentIntersectSegment(a1x, a1y, a2x, a2y, b1x, b1y, b2x, b2y) {
  const dax = a2x - a1x;
  const day = a2y - a1y;
  const dbx = b2x - b1x;
  const dby = b2y - b1y;
  const denom = dax * dby - day * dbx;
  if (Math.abs(denom) < 1e-7) return null;
  const qpx = b1x - a1x;
  const qpy = b1y - a1y;
  const t = (qpx * dby - qpy * dbx) / denom;
  const u = (qpx * day - qpy * dax) / denom;
  if (t > 1e-4 && t < 1 - 1e-4 && u > 1e-4 && u < 1 - 1e-4) {
    return { x: a1x + t * dax, y: a1y + t * day };
  }
  return null;
}

function rayIntersectSegment(ox, oy, rdx, rdy, seg) {
  const sdx = seg.dx;
  const sdy = seg.dy;
  const denom = rdx * sdy - rdy * sdx;
  if (Math.abs(denom) < 1e-8) return Infinity;
  const qpx = seg.x1 - ox;
  const qpy = seg.y1 - oy;
  const t = (qpx * sdy - qpy * sdx) / denom;
  if (t < 0) return Infinity;
  const u = (qpx * rdy - qpy * rdx) / denom;
  if (u < -1e-4 || u > 1 + 1e-4) return Infinity;
  return t;
}

function rayIntersectsBBox(ox, oy, hasInvX, invX, hasInvY, invY, bb, maxT) {
  let tmin = 0;
  let tmax = maxT;
  const pad = 0.25;
  if (hasInvX) {
    let tx1 = (bb.minX - pad - ox) * invX;
    let tx2 = (bb.maxX + pad - ox) * invX;
    if (tx1 > tx2) {
      const tmp = tx1;
      tx1 = tx2;
      tx2 = tmp;
    }
    if (tx1 > tmin) tmin = tx1;
    if (tx2 < tmax) tmax = tx2;
    if (tmin > tmax) return false;
  } else if (ox < bb.minX - pad || ox > bb.maxX + pad) {
    return false;
  }
  if (hasInvY) {
    let ty1 = (bb.minY - pad - oy) * invY;
    let ty2 = (bb.maxY + pad - oy) * invY;
    if (ty1 > ty2) {
      const tmp = ty1;
      ty1 = ty2;
      ty2 = tmp;
    }
    if (ty1 > tmin) tmin = ty1;
    if (ty2 < tmax) tmax = ty2;
    if (tmin > tmax) return false;
  } else if (oy < bb.minY - pad || oy > bb.maxY + pad) {
    return false;
  }
  return tmax >= 0 && tmin <= maxT;
}

function bboxesOverlap(a, b, pad = 0) {
  return !(a.maxX + pad < b.minX || a.minX - pad > b.maxX || a.maxY + pad < b.minY || a.minY - pad > b.maxY);
}

function normalizeAngleRad(a) {
  let res = a % (Math.PI * 2);
  if (res < 0) res += Math.PI * 2;
  return res;
}

function shortestAngleDiffRad(a, b) {
  let d = ((a - b + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

function pointInClosedPolygon(px, py, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i].x, yi = pts[i].y;
    const xj = pts[j].x, yj = pts[j].y;
    const intersect = ((yi > py) !== (yj > py)) && (px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-12) + xi);
    if (intersect) inside = !inside;
  }
  return inside;
}

function pointInPolysEvenOdd(px, py, polys) {
  let parity = false;
  for (const poly of polys || []) {
    if (!poly?.closed || !poly.pts || poly.pts.length < 3) continue;
    if (pointInClosedPolygon(px, py, poly.pts)) parity = !parity;
  }
  return parity;
}

function distPointToSegmentSq(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-9) return (px - x1) * (px - x1) + (py - y1) * (py - y1);
  const t = clamp(((px - x1) * dx + (py - y1) * dy) / lenSq, 0, 1);
  const projX = x1 + t * dx;
  const projY = y1 + t * dy;
  return (px - projX) * (px - projX) + (py - projY) * (py - projY);
}

function isPointOverSceneItem(px, py, item) {
  if (!item || !item.bbox || !item.polys?.length) return false;
  const pad = item.hasFill ? 1 : Math.max(7, (item.strokeWidth || 2) * 0.65);
  if (
    px < item.bbox.minX - pad ||
    px > item.bbox.maxX + pad ||
    py < item.bbox.minY - pad ||
    py > item.bbox.maxY + pad
  ) {
    return false;
  }
  if (item.hasFill && item.polys.some((p) => p.closed && p.pts?.length >= 3)) {
    if (pointInPolysEvenOdd(px, py, item.polys)) return true;
  }
  if (!item.hasFill || (item.strokeWidth || 0) > 0) {
    const tolSq = pad * pad;
    for (const poly of item.polys) {
      const pts = poly?.pts;
      if (!pts || pts.length < 2) continue;
      const segCount = poly.closed ? pts.length : pts.length - 1;
      for (let i = 0; i < segCount; i++) {
        const a = pts[i];
        const b = pts[(i + 1) % pts.length];
        if (distPointToSegmentSq(px, py, a.x, a.y, b.x, b.y) <= tolSq) return true;
      }
    }
  }
  return false;
}

function collectHostEmitterSamples(hostItem, origin, hasOtherObstacles, emitterMode = 'surface') {
  const samples = [{ x: origin.x, y: origin.y }];
  if (!hasOtherObstacles || !hostItem?.polys?.length) return samples;
  const bb = hostItem.bbox;
  const w = bb.maxX - bb.minX;
  const h = bb.maxY - bb.minY;
  const span = Math.hypot(w, h);
  if (span < 12) return samples;

  const cx = (bb.minX + bb.maxX) * 0.5;
  const cy = (bb.minY + bb.maxY) * 0.5;
  const minSep = clamp(span * 0.14, 10, 32);

  // Arc-length perimeter sampling across all subpaths so long/curved objects emit continuous area light
  const segList = [];
  let totalLen = 0;
  for (const poly of hostItem.polys) {
    const pts = poly?.pts;
    if (!pts || pts.length < 2) continue;
    const segCount = poly.closed ? pts.length : pts.length - 1;
    for (let i = 0; i < segCount; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % pts.length];
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      if (len < 0.5) continue;
      segList.push({ ax: a.x, ay: a.y, bx: b.x, by: b.y, accStart: totalLen, len });
      totalLen += len;
    }
  }
  if (totalLen < 4 || segList.length === 0) return samples;

  const pushUnique = (cand) => {
    for (const s of samples) {
      if (dist(s, cand) < minSep) return;
    }
    samples.push(cand);
  };

  if (emitterMode === 'contour') {
    samples.length = 0;
  }

  const targetCount = clamp(Math.round(totalLen / 55), 5, 8);
  let segCursor = 0;
  for (let i = 0; i < targetCount; i++) {
    const targetDist = ((i + 0.5) / targetCount) * totalLen;
    while (segCursor < segList.length - 1 && segList[segCursor].accStart + segList[segCursor].len < targetDist) {
      segCursor++;
    }
    const seg = segList[segCursor];
    const localT = clamp((targetDist - seg.accStart) / Math.max(1e-4, seg.len), 0, 1);
    const px = seg.ax + (seg.bx - seg.ax) * localT;
    const py = seg.ay + (seg.by - seg.ay) * localT;
    const dx = cx - px;
    const dy = cy - py;
    const d = Math.hypot(dx, dy) || 1;
    const inset = hostItem.hasFill ? Math.min(3.2, d * 0.08) : 0;
    const cand = { x: px + (dx / d) * inset, y: py + (dy / d) * inset };
    if (!hostItem.hasFill || emitterMode === 'contour' || !hostItem.polys.some((p) => p.closed) || pointInPolysEvenOdd(cand.x, cand.y, hostItem.polys)) {
      pushUnique(cand);
    }
  }
  if (samples.length === 0) samples.push({ x: origin.x, y: origin.y });
  return samples.slice(0, 9);
}

function collectPointApertureSamples(origin, apertureR, isSpot, dirRad, hasOtherObstacles) {
  const samples = [{ x: origin.x, y: origin.y }];
  if (!hasOtherObstacles || apertureR < 2) return samples;
  const rApp = Math.max(2, apertureR);
  if (isSpot) {
    const px = -Math.sin(dirRad);
    const py = Math.cos(dirRad);
    [-1, -0.5, 0.5, 1].forEach((f) => {
      samples.push({ x: origin.x + px * rApp * f, y: origin.y + py * rApp * f });
    });
    return samples;
  }
  const ringCount = 6;
  const ringR = rApp * 0.85;
  for (let i = 0; i < ringCount; i++) {
    const a = (i / ringCount) * Math.PI * 2;
    samples.push({ x: origin.x + Math.cos(a) * ringR, y: origin.y + Math.sin(a) * ringR });
  }
  return samples;
}

export function detectHostEmitterForLight(lightObj, obstacles) {
  if (!lightObj || !obstacles) return null;
  const sceneItems = obstacles._sceneItems || obstacles;
  const boundId = lightObj.light?.hostObjectId;
  if (boundId) {
    const bound = sceneItems.find((it) => it.id === boundId);
    if (bound) return bound;
  }
  if (lightObj.light?.backlightEdgeOnly) return null;
  const origin = getLightOrigin(lightObj);
  for (let i = sceneItems.length - 1; i >= 0; i--) {
    const it = sceneItems[i];
    if (it.surfaceOpacity <= 0.01) continue;
    if (isPointOverSceneItem(origin.x, origin.y, it)) {
      return it;
    }
  }
  return null;
}

export function getBoundEmitterLightsForObject(doc, objectId) {
  if (!doc || !objectId) return [];
  return Object.values(doc.objects || {}).filter(
    (o) => o && o.kind === 'light' && o.light?.hostObjectId === objectId
  );
}

export function convertObjectsToLightEmitters(doc, objectIds, toolConfig = {}, opts = {}) {
  if (!doc || !Array.isArray(objectIds) || objectIds.length === 0) {
    return { nextDoc: doc, lightIds: [], createdCount: 0, updatedCount: 0 };
  }
  const next = cloneDeep(doc);
  const lightIds = [];
  let createdCount = 0;
  let updatedCount = 0;
  const artMap = new Map((next.artboards || []).map((a) => [a.id, a]));
  const artObsCache = new Map();
  const getObsForArt = (artId) => {
    const art = artMap.get(artId) || next.artboards?.[0];
    if (!art) return [];
    if (!artObsCache.has(art.id)) {
      artObsCache.set(art.id, extractArtboardObstacles(next, art));
    }
    return artObsCache.get(art.id);
  };

  for (const oid of objectIds) {
    const obj = next.objects?.[oid];
    if (!obj || obj.kind === 'light') continue;

    const existing = getBoundEmitterLightsForObject(next, obj.id);
    if (existing.length > 0) {
      const target = existing[0];
      if (opts.emitterMode) {
        target.light = normalizeLightConfig({ ...target.light, emitterMode: opts.emitterMode });
        updatedCount++;
      }
      lightIds.push(target.id);
      continue;
    }

    const artId = obj.artboardId || next.activeArtboardId || next.artboards?.[0]?.id;
    const obs = getObsForArt(artId);
    const sceneItems = obs._sceneItems || [];
    const matchedItem = sceneItems.find((it) => it.id === obj.id);

    let cx = (obj.transform?.x || 0) + (obj.transform?.width || 0) * 0.5;
    let cy = (obj.transform?.y || 0) + (obj.transform?.height || 0) * 0.5;
    let w = Math.max(24, obj.transform?.width || 80);
    let h = Math.max(24, obj.transform?.height || 80);
    if (matchedItem?.bbox) {
      cx = (matchedItem.bbox.minX + matchedItem.bbox.maxX) * 0.5;
      cy = (matchedItem.bbox.minY + matchedItem.bbox.maxY) * 0.5;
      w = Math.max(16, matchedItem.bbox.maxX - matchedItem.bbox.minX);
      h = Math.max(16, matchedItem.bbox.maxY - matchedItem.bbox.minY);
    }

    const diag = Math.hypot(w, h);
    const domColor = matchedItem?.colorHex || getDominantObjectColorHex(obj, next);
    const hasFill = computeFillOpacity(obj) > 0.03 || obj.kind === 'text' || obj.kind === 'image';
    const st = computeStrokeMetrics(obj);
    const strokeOnly = !hasFill && st.width > 0 && st.opacity > 0.03;
    const chosenMode = opts.emitterMode || (strokeOnly ? 'contour' : toolConfig.emitterMode || 'surface');

    const baseRadius = clamp(Math.round(Math.max(diag * 2.25, toolConfig.radius || 280)), 160, 1200);
    const autoSourceSize = clamp(Math.round(Math.min(w, h) * 0.28), 14, 64);

    const layerId =
      obj.layerId && next.layers.some((l) => l.id === obj.layerId)
        ? obj.layerId
        : next.activeLayerId || next.layers?.[0]?.id;

    const newLight = createLightObject(artId, layerId, cx, cy, {
      ...toolConfig,
      name: `Emissor: ${obj.name || 'Objeto'}`,
      emitterType: chosenMode === 'directional' ? 'spot' : 'point',
      hostObjectId: obj.id,
      emitterMode: chosenMode,
      emitterSyncColor: opts.emitterSyncColor ?? toolConfig.emitterSyncColor ?? true,
      innerGlow: opts.innerGlow ?? toolConfig.innerGlow ?? 78,
      color: domColor,
      radius: baseRadius,
      sourceSize: autoSourceSize,
      intensity: clamp(toolConfig.intensity ?? 128, 80, 260),
      backlightEdgeOnly: false,
      shadow: {
        ...DEFAULT_LIGHT_CONFIG.shadow,
        ...(toolConfig.shadow || {}),
        softness: Math.max(46, toolConfig.shadow?.softness ?? 54),
        penumbraReach: Math.max(54, toolConfig.shadow?.penumbraReach ?? 64),
      },
      reflection: {
        ...DEFAULT_LIGHT_CONFIG.reflection,
        ...(toolConfig.reflection || {}),
        intensity: Math.max(52, toolConfig.reflection?.intensity ?? 60),
        rimIntensity: Math.max(42, toolConfig.reflection?.rimIntensity ?? 52),
      },
    });

    next.objects[newLight.id] = newLight;
    const layer = next.layers.find((l) => l.id === layerId) || next.layers[0];
    if (layer) {
      const idx = layer.objectIds.indexOf(obj.id);
      if (idx >= 0) layer.objectIds.splice(idx, 0, newLight.id);
      else layer.objectIds.push(newLight.id);
    }
    lightIds.push(newLight.id);
    createdCount++;
  }

  return { nextDoc: next, lightIds, createdCount, updatedCount };
}

export function removeLightEmittersForObjects(doc, objectIds) {
  if (!doc || !Array.isArray(objectIds) || objectIds.length === 0) {
    return { nextDoc: doc, removedIds: [] };
  }
  const idSet = new Set(objectIds);
  const targetLightIds = Object.values(doc.objects || {})
    .filter((o) => o?.kind === 'light' && o.light?.hostObjectId && idSet.has(o.light.hostObjectId))
    .map((o) => o.id);
  if (targetLightIds.length === 0) return { nextDoc: doc, removedIds: [] };

  const next = cloneDeep(doc);
  const rmSet = new Set(targetLightIds);
  targetLightIds.forEach((lid) => {
    delete next.objects[lid];
  });
  next.layers.forEach((l) => {
    l.objectIds = l.objectIds.filter((oid) => !rmSet.has(oid));
  });
  return { nextDoc: next, removedIds: targetLightIds };
}

/**
 * Computes full 2D visibility polygon, gradient occlusion shadows, reflected bounce lobes,
 * specular rim segments, paint-order shadow masks / upper-layer recoveries, and automatic
 * object-emitter mode when a light origin rests on top of a scene object.
 */
export function computeLightField2D(lightObj, obstacles, artboard, opts = {}) {
  const cfg = normalizeLightConfig(lightObj?.light);
  const rawOrigin = getLightOrigin(lightObj);
  const radius = Math.max(24, cfg.radius);
  const lumGain = luminanceToGain(cfg.luminanceCdM2);
  const sceneItems = opts.sceneItems || obstacles._sceneItems || obstacles;
  const lightZ = Number.isFinite(opts.lightZ)
    ? opts.lightZ
    : (obstacles._lightZMap?.get?.(lightObj.id) ?? Infinity);
  const backlightEdgeOnly = Boolean(cfg.backlightEdgeOnly);
  const edgeW = clamp(cfg.backlightEdgeWidth ?? 12, 2, 40);

  // Resolve bound hostObjectId emitter first; otherwise detect spatially when origin rests over a visible scene object
  let hostEmitter = null;
  if (cfg.hostObjectId) {
    hostEmitter = sceneItems.find((it) => it.id === cfg.hostObjectId) || null;
  }
  if (!hostEmitter && !backlightEdgeOnly) {
    for (let i = sceneItems.length - 1; i >= 0; i--) {
      const it = sceneItems[i];
      if (it.surfaceOpacity <= 0.01) continue;
      if (isPointOverSceneItem(rawOrigin.x, rawOrigin.y, it)) {
        hostEmitter = it;
        break;
      }
    }
  }

  // Bound object emitters always follow their host object's live centroid & color (when synced)
  const origin = hostEmitter && cfg.hostObjectId
    ? {
        x: (hostEmitter.bbox.minX + hostEmitter.bbox.maxX) * 0.5,
        y: (hostEmitter.bbox.minY + hostEmitter.bbox.maxY) * 0.5,
      }
    : rawOrigin;
  const ox = origin.x;
  const oy = origin.y;

  const baseColorHex = hostEmitter && cfg.hostObjectId && cfg.emitterSyncColor && hostEmitter.colorHex
    ? hostEmitter.colorHex
    : cfg.color;
  const effRgb = computeEffectiveLightRgb(baseColorHex, cfg.temperatureK);
  const effHex = rgbToHex(effRgb);

  // Clamped artboard ray boundary (extended around hostEmitter if an object became the emitter)
  const emitterMinX = hostEmitter ? Math.min(ox, hostEmitter.bbox.minX) : ox;
  const emitterMinY = hostEmitter ? Math.min(oy, hostEmitter.bbox.minY) : oy;
  const emitterMaxX = hostEmitter ? Math.max(ox, hostEmitter.bbox.maxX) : ox;
  const emitterMaxY = hostEmitter ? Math.max(oy, hostEmitter.bbox.maxY) : oy;

  const bx1 = Math.min(artboard.x, emitterMinX - 2);
  const by1 = Math.min(artboard.y, emitterMinY - 2);
  const bx2 = Math.max(artboard.x + artboard.width, emitterMaxX + 2);
  const by2 = Math.max(artboard.y + artboard.height, emitterMaxY + 2);

  // Use artboard-cropped box bounded around light radius (and hostEmitter bounds)
  const rx1 = Math.max(bx1, emitterMinX - radius * 1.12);
  const ry1 = Math.max(by1, emitterMinY - radius * 1.12);
  const rx2 = Math.min(bx2, emitterMaxX + radius * 1.12);
  const ry2 = Math.min(by2, emitterMaxY + radius * 1.12);

  const lightBBox = {
    minX: emitterMinX - radius,
    minY: emitterMinY - radius,
    maxX: emitterMaxX + radius,
    maxY: emitterMaxY + radius,
  };

  // Object emitter radiates 360° unless emitterMode === 'directional'; point/spot keeps configured cone
  const isSpot = hostEmitter ? cfg.emitterMode === 'directional' : cfg.emitterType === 'spot';
  const dirRad = (cfg.angle * Math.PI) / 180;
  const halfConeRad = (clamp(cfg.coneAngle, 8, 172) * 0.5 * Math.PI) / 180;
  const coneFeatherRad = clamp((cfg.dispersion / 100) * 0.28 + (cfg.shadow.softness / 100) * 0.14, 0.02, 0.42);
  const outerHalfRad = Math.min(Math.PI * 0.96, halfConeRad + coneFeatherRad);
  const innerHalfRad = Math.max(0.04, halfConeRad * (0.68 - (cfg.dispersion / 100) * 0.12));

  const inCone = (ang) => {
    if (!isSpot) return true;
    return Math.abs(shortestAngleDiffRad(ang, dirRad)) <= outerHalfRad + 1e-4;
  };

  const collectUpperMaskItems = (ownerZ, targetBBox, pad = 0, excludeId = null) => {
    if (!targetBBox || !sceneItems || sceneItems.length === 0) return null;
    const minX = targetBBox.minX - pad;
    const minY = targetBBox.minY - pad;
    const maxX = targetBBox.maxX + pad;
    const maxY = targetBBox.maxY + pad;
    const items = [];
    for (const item of sceneItems) {
      if ((item.zIndex ?? 0) <= ownerZ) continue;
      if (excludeId && item.id === excludeId) continue;
      if (item.surfaceOpacity <= 0.03) continue;
      if (!item.hasFill && !(item.strokeWidth > 0)) continue;
      const stPad = (item.strokeWidth || 0) * 0.55;
      if (
        item.bbox.maxX + stPad < minX ||
        item.bbox.minX - stPad > maxX ||
        item.bbox.maxY + stPad < minY ||
        item.bbox.minY - stPad > maxY
      ) {
        continue;
      }
      items.push(item);
    }
    if (items.length === 0) return null;
    return {
      maskKey: items.map((it) => it.id).join('|'),
      items,
    };
  };

  // Identify objects positioned in front of the light (Z > lightZ or light tucked behind/under object)
  const backlitEdgeItems = [];
  const backlitIds = new Set();
  const originUnderBacklitIds = new Set();
  if (backlightEdgeOnly) {
    const pointInSpotSector = (px, py) => {
      if (!isSpot) return true;
      const ang = Math.atan2(py - oy, px - ox);
      return Math.abs(shortestAngleDiffRad(ang, dirRad)) <= outerHalfRad + 0.14;
    };
    const itemTouchesSpot = (it) => {
      if (!isSpot) return true;
      const bb = it.bbox;
      if (pointInSpotSector((bb.minX + bb.maxX) * 0.5, (bb.minY + bb.maxY) * 0.5)) return true;
      if (
        pointInSpotSector(bb.minX, bb.minY) ||
        pointInSpotSector(bb.maxX, bb.minY) ||
        pointInSpotSector(bb.maxX, bb.maxY) ||
        pointInSpotSector(bb.minX, bb.maxY)
      ) {
        return true;
      }
      for (const poly of it.polys || []) {
        for (const pt of poly.pts || []) {
          if (pointInSpotSector(pt.x, pt.y)) return true;
        }
      }
      return false;
    };
    const beamStrengthEst = clamp((cfg.intensity / 100) * lumGain * cfg.opacity, 0, 1.85);
    for (const item of sceneItems) {
      if (item.surfaceOpacity <= 0.01 || !item.polys?.length) continue;
      if (!bboxesOverlap(item.bbox, lightBBox)) continue;
      const isBehindInZ = Number.isFinite(lightZ) && (item.zIndex ?? 0) > lightZ;
      const isOriginUnder = isPointOverSceneItem(ox, oy, item);
      if (!isBehindInZ && !isOriginUnder) continue;
      if (!isOriginUnder && !itemTouchesSpot(item)) continue;
      backlitIds.add(item.id);
      if (isOriginUnder) originUnderBacklitIds.add(item.id);
      const upperMask = collectUpperMaskItems(
        item.zIndex ?? 0,
        item.bbox,
        edgeW * 1.2 + 4,
        item.id
      );
      backlitEdgeItems.push({
        item,
        edgeWidth: edgeW,
        isOriginUnder,
        opacityScale: clamp(0.45 + beamStrengthEst * 0.45, 0.25, 1.05),
        shieldOpacity: item.surfaceOpacity >= 0.94 ? 1 : clamp(item.surfaceOpacity * 1.1, 0.25, 1),
        upperMaskKey: upperMask?.maskKey || '',
        upperMaskItems: upperMask?.items || null,
      });
    }
  }

  const activeObstacles = [];
  for (const ob of obstacles) {
    if (hostEmitter && (ob.id === hostEmitter.id || hostEmitter.memberIds?.has(ob.id))) continue;
    if (!bboxesOverlap(ob.bbox, lightBBox)) continue;
    const originInside =
      (ob.closed && pointInClosedPolygon(ox, oy, ob.pts)) ||
      originUnderBacklitIds.has(ob.id);
    activeObstacles.push({ ...ob, originInside });
  }

  // Boundary segments (artboard/light window)
  const boundaryCorners = [
    { x: rx1, y: ry1 },
    { x: rx2, y: ry1 },
    { x: rx2, y: ry2 },
    { x: rx1, y: ry2 },
  ];
  const boundarySegments = [];
  for (let i = 0; i < 4; i++) {
    const p = boundaryCorners[i];
    const q = boundaryCorners[(i + 1) % 4];
    boundarySegments.push({
      x1: p.x,
      y1: p.y,
      x2: q.x,
      y2: q.y,
      dx: q.x - p.x,
      dy: q.y - p.y,
      minX: Math.min(p.x, q.x),
      maxX: Math.max(p.x, q.x),
      minY: Math.min(p.y, q.y),
      maxY: Math.max(p.y, q.y),
      len: Math.hypot(q.x - p.x, q.y - p.y),
      isBoundary: true,
    });
  }

  const distSqToBBox = (px, py, bb) => {
    const cx = px < bb.minX ? bb.minX : px > bb.maxX ? bb.maxX : px;
    const cy = py < bb.minY ? bb.minY : py > bb.maxY ? bb.maxY : py;
    const dx = cx - px;
    const dy = cy - py;
    return dx * dx + dy * dy;
  };

  const castRayFrom = (srcX, srcY, segSource, worldAngle, excludeOwnerId = null, minZ = -Infinity) => {
    const rdx = Math.cos(worldAngle);
    const rdy = Math.sin(worldAngle);
    let minT = radius * 1.25;
    let hitSeg = null;

    if (Array.isArray(segSource)) {
      for (let i = 0; i < segSource.length; i++) {
        const seg = segSource[i];
        if (excludeOwnerId && seg.ownerId === excludeOwnerId) continue;
        if (minZ > -Infinity && !seg.isBoundary && seg.ownerZ < minZ) continue;
        if (rdx > 1e-6 && seg.maxX < srcX - 0.1) continue;
        if (rdx < -1e-6 && seg.minX > srcX + 0.1) continue;
        if (rdy > 1e-6 && seg.maxY < srcY - 0.1) continue;
        if (rdy < -1e-6 && seg.minY > srcY + 0.1) continue;
        const t = rayIntersectSegment(srcX, srcY, rdx, rdy, seg);
        if (t < minT) {
          minT = t;
          hitSeg = seg;
        }
      }
    } else if (segSource) {
      const boundary = segSource.boundarySegs || boundarySegments;
      for (let i = 0; i < boundary.length; i++) {
        const seg = boundary[i];
        if (rdx > 1e-6 && seg.maxX < srcX - 0.1) continue;
        if (rdx < -1e-6 && seg.minX > srcX + 0.1) continue;
        if (rdy > 1e-6 && seg.maxY < srcY - 0.1) continue;
        if (rdy < -1e-6 && seg.minY > srcY + 0.1) continue;
        const t = rayIntersectSegment(srcX, srcY, rdx, rdy, seg);
        if (t < minT) {
          minT = t;
          hitSeg = seg;
        }
      }

      const hasInvX = Math.abs(rdx) > 1e-9;
      const invX = hasInvX ? 1 / rdx : 0;
      const hasInvY = Math.abs(rdy) > 1e-9;
      const invY = hasInvY ? 1 / rdy : 0;
      const buckets = segSource.castBuckets || [];
      for (let bi = 0; bi < buckets.length; bi++) {
        const bucket = buckets[bi];
        if (excludeOwnerId && bucket.ownerId === excludeOwnerId) continue;
        if (minZ > -Infinity && bucket.ownerZ < minZ) continue;
        if (!rayIntersectsBBox(srcX, srcY, hasInvX, invX, hasInvY, invY, bucket.bbox, minT)) continue;
        const segs = bucket.segs;
        for (let i = 0; i < segs.length; i++) {
          const seg = segs[i];
          if (rdx > 1e-6 && seg.maxX < srcX - 0.1) continue;
          if (rdx < -1e-6 && seg.minX > srcX + 0.1) continue;
          if (rdy > 1e-6 && seg.maxY < srcY - 0.1) continue;
          if (rdy < -1e-6 && seg.minY > srcY + 0.1) continue;
          const t = rayIntersectSegment(srcX, srcY, rdx, rdy, seg);
          if (t < minT) {
            minT = t;
            hitSeg = seg;
          }
        }
      }
    }

    return {
      x: srcX + rdx * minT,
      y: srcY + rdy * minT,
      dist: minT,
      angle: worldAngle,
      hitSeg,
    };
  };

  const isSmoothNonSilhouetteVertex = (sx, sy, prev, curr) => {
    if (!prev || !curr) return false;
    if (!prev.isCurved || !curr.isCurved) return false;
    if (Math.abs(prev.x2 - curr.x1) > 0.25 || Math.abs(prev.y2 - curr.y1) > 0.25) return false;
    if (prev.nx * curr.nx + prev.ny * curr.ny <= 0.72) return false;
    const vx = curr.x1 - sx;
    const vy = curr.y1 - sy;
    const dSq = vx * vx + vy * vy;
    if (dSq < 1) return false;
    const dot1 = vx * prev.nx + vy * prev.ny;
    const dot2 = vx * curr.nx + vy * curr.ny;
    if (dot1 * dot2 <= 0) return false;
    const threshSq = 0.0064 * dSq; // |sin/cos grazing| > 0.08
    return dot1 * dot1 > threshSq && dot2 * dot2 > threshSq;
  };

  const computeVisibilityForSubset = (subsetObstacles, srcPt = origin) => {
    const sx = srcPt.x;
    const sy = srcPt.y;
    const castBuckets = [];
    for (const ob of subsetObstacles) {
      // Translucent obstacles (opacity < 0.82) allow transmitted light rays through rather than hard-cutting visibility
      if (ob.blocksRays === false) continue;
      const insideForSample = (ob.closed && pointInClosedPolygon(sx, sy, ob.pts)) || originUnderBacklitIds.has(ob.id);
      if (!insideForSample && ob.castShadow && ob.edges.length > 0) {
        castBuckets.push({
          ownerId: ob.id,
          ownerZ: ob.zIndex ?? 0,
          closed: ob.closed,
          bbox: ob.bbox,
          minDistSq: distSqToBBox(sx, sy, ob.bbox),
          segs: ob.edges,
        });
      }
    }
    castBuckets.sort((a, b) => a.minDistSq - b.minDistSq);
    const rayTarget = { boundarySegs: boundarySegments, castBuckets };

    const extraVertices = [];
    let pairBudget = 2800;
    for (let bi = 0; bi < castBuckets.length && pairBudget > 0; bi++) {
      const b1 = castBuckets[bi];
      for (let bj = bi + 1; bj < castBuckets.length && pairBudget > 0; bj++) {
        const b2 = castBuckets[bj];
        if (b1.ownerId === b2.ownerId || !bboxesOverlap(b1.bbox, b2.bbox)) continue;
        for (let si = 0; si < b1.segs.length && pairBudget > 0; si++) {
          const s1 = b1.segs[si];
          if (s1.maxX < b2.bbox.minX || s1.minX > b2.bbox.maxX || s1.maxY < b2.bbox.minY || s1.minY > b2.bbox.maxY) {
            continue;
          }
          for (let sj = 0; sj < b2.segs.length && pairBudget > 0; sj++) {
            const s2 = b2.segs[sj];
            if (s2.maxX < s1.minX || s2.minX > s1.maxX || s2.maxY < s1.minY || s2.minY > s1.maxY) {
              continue;
            }
            pairBudget--;
            const hit = segmentIntersectSegment(s1.x1, s1.y1, s1.x2, s1.y2, s2.x1, s2.y1, s2.x2, s2.y2);
            if (hit && dist(srcPt, hit) <= radius * 1.25) {
              extraVertices.push(hit);
            }
          }
        }
      }
    }

    const rawAngles = [];
    const pushTargetVertex = (vx, vy, withGrazing = true) => {
      const ang = Math.atan2(vy - sy, vx - sx);
      if (!inCone(ang)) return;
      if (withGrazing) {
        rawAngles.push(ang - 0.00015, ang, ang + 0.00015);
      } else {
        rawAngles.push(ang);
      }
    };

    for (const bucket of castBuckets) {
      const segs = bucket.segs;
      const n = segs.length;
      if (bucket.closed) {
        for (let i = 0; i < n; i++) {
          const curr = segs[i];
          const prev = segs[(i - 1 + n) % n];
          pushTargetVertex(curr.x1, curr.y1, !isSmoothNonSilhouetteVertex(sx, sy, prev, curr));
        }
      } else {
        for (let i = 0; i < n; i++) {
          const curr = segs[i];
          const prev = i > 0 ? segs[i - 1] : null;
          pushTargetVertex(curr.x1, curr.y1, !isSmoothNonSilhouetteVertex(sx, sy, prev, curr));
        }
        const last = segs[n - 1];
        if (last) pushTargetVertex(last.x2, last.y2, true);
      }
    }
    for (const ev of extraVertices) {
      pushTargetVertex(ev.x, ev.y, true);
    }
    for (const c of boundaryCorners) {
      pushTargetVertex(c.x, c.y, true);
    }

    if (isSpot) {
      const steps = 10;
      for (let i = 0; i <= steps; i++) {
        const t = -1 + (2 * i) / steps;
        rawAngles.push(dirRad + t * outerHalfRad);
      }
      rawAngles.push(dirRad - halfConeRad, dirRad + halfConeRad);
    } else {
      const ringSteps = 16;
      for (let i = 0; i < ringSteps; i++) {
        rawAngles.push((i / ringSteps) * Math.PI * 2);
      }
    }

    const sortedAngles = rawAngles
      .map((a) => (isSpot ? shortestAngleDiffRad(a, dirRad) : normalizeAngleRad(a)))
      .filter((a) => (!isSpot ? true : Math.abs(a) <= outerHalfRad + 1e-4))
      .sort((a, b) => a - b);

    const uniqueAngles = [];
    for (const a of sortedAngles) {
      if (uniqueAngles.length === 0 || Math.abs(a - uniqueAngles[uniqueAngles.length - 1]) > 1e-5) {
        uniqueAngles.push(a);
      }
    }

    const rayHits = uniqueAngles.map((a) => castRayFrom(sx, sy, rayTarget, isSpot ? dirRad + a : a));
    const visibilityPts = isSpot
      ? [{ x: sx, y: sy }, ...rayHits]
      : rayHits;

    return { visibilityPts, castBuckets, rayTarget };
  };

  const subsetVisCache = new Map();
  const baseKey = activeObstacles.map((o) => o.id).join('|');
  const baseVis = computeVisibilityForSubset(activeObstacles, origin);
  subsetVisCache.set(baseKey, baseVis);
  const getSubsetVisibility = (subsetKey, subsetObs) => {
    if (subsetVisCache.has(subsetKey)) return subsetVisCache.get(subsetKey);
    const res = computeVisibilityForSubset(subsetObs, origin);
    subsetVisCache.set(subsetKey, res);
    return res;
  };

  const visibilityPts = baseVis.visibilityPts;
  const baseRayTarget = baseVis.rayTarget;

  // Inner volumetric core beam for spotlights so cone brightness peaks cleanly along its central axis
  let innerSpotVisibilityPts = null;
  if (isSpot && outerHalfRad - innerHalfRad > 0.03) {
    const innerAngles = [];
    const inInner = (a) => Math.abs(shortestAngleDiffRad(a, dirRad)) <= innerHalfRad + 1e-4;
    const pushInnerVertex = (vx, vy, withGrazing = true) => {
      const a = Math.atan2(vy - oy, vx - ox);
      if (!inInner(a)) return;
      if (withGrazing) {
        innerAngles.push(a - 0.00015, a, a + 0.00015);
      } else {
        innerAngles.push(a);
      }
    };
    for (const bucket of baseVis.castBuckets) {
      const segs = bucket.segs;
      const n = segs.length;
      if (bucket.closed) {
        for (let i = 0; i < n; i++) {
          const curr = segs[i];
          const prev = segs[(i - 1 + n) % n];
          pushInnerVertex(curr.x1, curr.y1, !isSmoothNonSilhouetteVertex(ox, oy, prev, curr));
        }
      } else {
        for (let i = 0; i < n; i++) {
          const curr = segs[i];
          const prev = i > 0 ? segs[i - 1] : null;
          pushInnerVertex(curr.x1, curr.y1, !isSmoothNonSilhouetteVertex(ox, oy, prev, curr));
        }
        const last = segs[n - 1];
        if (last) pushInnerVertex(last.x2, last.y2, true);
      }
    }
    const coreSteps = 8;
    for (let i = 0; i <= coreSteps; i++) {
      const t = -1 + (2 * i) / coreSteps;
      innerAngles.push(dirRad + t * innerHalfRad);
    }
    const sortedInner = innerAngles
      .map((a) => shortestAngleDiffRad(a, dirRad))
      .filter((a) => Math.abs(a) <= innerHalfRad + 1e-4)
      .sort((a, b) => a - b);
    const uniqInner = [];
    for (const a of sortedInner) {
      if (uniqInner.length === 0 || Math.abs(a - uniqInner[uniqInner.length - 1]) > 1e-5) uniqInner.push(a);
    }
    innerSpotVisibilityPts = [{ x: ox, y: oy }, ...uniqInner.map((a) => castRayFrom(ox, oy, baseRayTarget, dirRad + a))];
  }

  const hasShadowCasters = activeObstacles.some((ob) => ob.castShadow && ob.blocksRays !== false && !ob.originInside);
  const hostSpanDim = hostEmitter
    ? Math.max(hostEmitter.bbox.maxX - hostEmitter.bbox.minX, hostEmitter.bbox.maxY - hostEmitter.bbox.minY)
    : 0;
  const penumbraReachNorm = clamp(cfg.shadow.penumbraReach / 100, 0, 1);
  const softnessNorm = clamp(cfg.shadow.softness / 100, 0, 1);
  const apertureFromPenumbra = penumbraReachNorm * 18;
  const effectiveSourceSize = hostEmitter
    ? Math.max(cfg.sourceSize, Math.min(hostSpanDim * 0.42, radius * 0.45), apertureFromPenumbra)
    : Math.max(cfg.sourceSize, apertureFromPenumbra);

  // Gather area-source emitter samples (object perimeter or light aperture disc) for true multi-sample penumbras & umbra cones
  const emitterSamples = hostEmitter
    ? collectHostEmitterSamples(hostEmitter, origin, hasShadowCasters, cfg.emitterMode)
    : collectPointApertureSamples(origin, effectiveSourceSize, isSpot, dirRad, hasShadowCasters);

  const visSamples = emitterSamples.length > 1
    ? emitterSamples.map((sp) =>
        Math.abs(sp.x - ox) < 0.01 && Math.abs(sp.y - oy) < 0.01
          ? visibilityPts
          : computeVisibilityForSubset(activeObstacles, sp).visibilityPts
      )
    : [visibilityPts];

  const hostSamples = hostEmitter ? emitterSamples : [origin];
  const hostSampleVisPolys = hostEmitter ? visSamples : [];

  const pickNearestEmitterOrigin = (ob) => {
    if (!hostEmitter || hostSamples.length <= 1) return origin;
    const cx = (ob.bbox.minX + ob.bbox.maxX) * 0.5;
    const cy = (ob.bbox.minY + ob.bbox.maxY) * 0.5;
    let best = hostSamples[0];
    let bestD = Infinity;
    for (const sp of hostSamples) {
      const d = (sp.x - cx) * (sp.x - cx) + (sp.y - cy) * (sp.y - cy);
      if (d < bestD) {
        bestD = d;
        best = sp;
      }
    }
    return best;
  };

  // Helper: intersect two positive rays P1 + t1*d1 and P2 + t2*d2
  const intersectPositiveRays = (p1, d1, p2, d2) => {
    const denom = d1.x * d2.y - d1.y * d2.x;
    if (Math.abs(denom) < 1e-6) return null;
    const qx = p2.x - p1.x;
    const qy = p2.y - p1.y;
    const t1 = (qx * d2.y - qy * d2.x) / denom;
    const t2 = (qx * d1.y - qy * d1.x) / denom;
    if (t1 > 2 && t2 > 2) {
      return { x: p1.x + d1.x * t1, y: p1.y + d1.y * t1, t1, t2 };
    }
    return null;
  };

  // Helper: compute exact outer-penumbra & inner-umbra rays at a horizon silhouette vertex P
  const computeHorizonPenumbraRays = (vertexPt, srcCenter, eMin, eMax, obCenter) => {
    const dxC = obCenter.x - srcCenter.x;
    const dyC = obCenter.y - srcCenter.y;
    const toVertexX = vertexPt.x - srcCenter.x;
    const toVertexY = vertexPt.y - srcCenter.y;
    const vLen = Math.hypot(toVertexX, toVertexY) || 1;
    const baseDir = { x: toVertexX / vLen, y: toVertexY / vLen };
    // Outward unit normal pointing AWAY from the obstacle center
    const candPerp = { x: -baseDir.y, y: baseDir.x };
    const dotCenter = (obCenter.x - vertexPt.x) * candPerp.x + (obCenter.y - vertexPt.y) * candPerp.y;
    const nOutward = dotCenter > 0 ? { x: -candPerp.x, y: -candPerp.y } : candPerp;

    const makeRay = (em) => {
      const rx = vertexPt.x - em.x;
      const ry = vertexPt.y - em.y;
      const l = Math.hypot(rx, ry) || 1;
      return { x: rx / l, y: ry / l };
    };
    const rA = makeRay(eMin);
    const rB = makeRay(eMax);
    const dotA = rA.x * nOutward.x + rA.y * nOutward.y;
    const dotB = rB.x * nOutward.x + rB.y * nOutward.y;
    let rOuter = dotA >= dotB ? rA : rB;
    let rInner = dotA >= dotB ? rB : rA;

    // Ensure tiny minimal angular safety separation when emitter span is small
    const crossInOut = rInner.x * rOuter.y - rInner.y * rOuter.x;
    const dotInOut = rInner.x * rOuter.x + rInner.y * rOuter.y;
    const spreadAng = Math.atan2(Math.abs(crossInOut), clamp(dotInOut, -1, 1));
    return { rOuter, rInner, nOutward, spreadAng, baseDir, refLen: Math.hypot(dxC, dyC) };
  };

  // Build progressive Umbra & exact Cross-Gradient Penumbra Fin wedges behind obstacles
  const shadowWedges = [];
  const shadowReach = Math.max(28, radius * (0.28 + (cfg.shadow.gradientDistance / 100) * 1.05));
  const shadowStrength = (cfg.shadow.intensity / 100) * (1 - (cfg.shadow.transparency / 100) * 0.55);

  if (shadowStrength > 0.01) {
    for (const ob of activeObstacles) {
      if (!ob.castShadow || ob.originInside || ob.edges.length === 0) continue;
      const obZ = ob.zIndex ?? 0;
      const srcPt = pickNearestEmitterOrigin(ob);
      const sx = srcPt.x;
      const sy = srcPt.y;
      const obCx = (ob.bbox.minX + ob.bbox.maxX) * 0.5;
      const obCy = (ob.bbox.minY + ob.bbox.maxY) * 0.5;
      const obCenter = { x: obCx, y: obCy };

      // Projected emitter extremes relative to obstacle line-of-sight
      const dirObsX = obCx - sx;
      const dirObsY = obCy - sy;
      const dirObsLen = Math.hypot(dirObsX, dirObsY) || 1;
      const perpObsX = -dirObsY / dirObsLen;
      const perpObsY = dirObsX / dirObsLen;
      const reachBoost = 0.35 + penumbraReachNorm * 1.15;

      let eMin, eMax;
      if (hostEmitter && hostSamples.length >= 2) {
        let minP = Infinity;
        let maxP = -Infinity;
        let minPt = hostSamples[0];
        let maxPt = hostSamples[0];
        for (const sp of hostSamples) {
          const p = (sp.x - sx) * perpObsX + (sp.y - sy) * perpObsY;
          if (p < minP) { minP = p; minPt = sp; }
          if (p > maxP) { maxP = p; maxPt = sp; }
        }
        const padSpan = (cfg.sourceSize || 0) * 0.45 + penumbraReachNorm * 10;
        const scale = clamp(0.45 + penumbraReachNorm * 0.75, 0.25, 1.35);
        eMin = {
          x: sx + (minPt.x - sx) * scale - perpObsX * padSpan,
          y: sy + (minPt.y - sy) * scale - perpObsY * padSpan,
        };
        eMax = {
          x: sx + (maxPt.x - sx) * scale + perpObsX * padSpan,
          y: sy + (maxPt.y - sy) * scale + perpObsY * padSpan,
        };
      } else {
        const halfSpan = clamp(effectiveSourceSize * reachBoost + softnessNorm * 6, 0, radius * 0.45);
        eMin = { x: ox - perpObsX * halfSpan, y: oy - perpObsY * halfSpan };
        eMax = { x: ox + perpObsX * halfSpan, y: oy + perpObsY * halfSpan };
      }
      const hasPhysicalPenumbra = Math.hypot(eMax.x - eMin.x, eMax.y - eMin.y) > 2;

      const N = ob.edges.length;
      const edgeShadows = new Array(N).fill(null);

      for (let ei = 0; ei < N; ei++) {
        const e = ob.edges[ei];
        const mx = (e.x1 + e.x2) * 0.5;
        const my = (e.y1 + e.y2) * 0.5;
        const toMidX = mx - sx;
        const toMidY = my - sy;
        const midDist = Math.hypot(toMidX, toMidY);
        if (midDist < 1 || midDist > radius * 1.15) continue;
        // Back-facing edge (or open wall) casts shadow away from light
        const facingDot = ob.closed ? (toMidX * e.nx + toMidY * e.ny) : 1;
        if (facingDot <= 0) continue;

        const a1 = Math.atan2(e.y1 - sy, e.x1 - sx);
        const a2 = Math.atan2(e.y2 - sy, e.x2 - sx);
        if (isSpot && !inCone(a1) && !inCone(a2)) continue;

        const d1 = Math.hypot(e.x1 - sx, e.y1 - sy) || 1;
        const d2 = Math.hypot(e.x2 - sx, e.y2 - sy) || 1;

        // Skip only if completely occluded by another obstacle at the same or higher Z-level
        const midAngle = Math.atan2(my - sy, mx - sx);
        const midRay = castRayFrom(sx, sy, baseRayTarget, midAngle, ob.id, obZ);
        if (midRay.dist + 4 < midDist) {
          const r1 = castRayFrom(sx, sy, baseRayTarget, a1, ob.id, obZ);
          const r2 = castRayFrom(sx, sy, baseRayTarget, a2, ob.id, obZ);
          if (r1.dist + 4 < d1 && r2.dist + 4 < d2) continue;
        }

        const u1 = { x: (e.x1 - sx) / d1, y: (e.y1 - sy) / d1 };
        const u2 = { x: (e.x2 - sx) / d2, y: (e.y2 - sy) / d2 };

        const ext1 = Math.min(shadowReach, Math.max(40, radius * 1.12 - d1));
        const ext2 = Math.min(shadowReach, Math.max(40, radius * 1.12 - d2));
        if (ext1 <= 4 || ext2 <= 4) continue;

        const p1Out = { x: e.x1 + u1.x * ext1, y: e.y1 + u1.y * ext1 };
        const p2Out = { x: e.x2 + u2.x * ext2, y: e.y2 + u2.y * ext2 };
        const distFade = clamp(1 - (midDist / (radius * 1.1)) * 0.65, 0.25, 1);
        const obOpacity = clamp(ob.opacity ?? 1, 0, 1);
        const glassShadowAtten = ob.isLiquidGlass && ob.isTransparentLiquidGlass ? 0.52 : 1;
        const effShadowPeak = clamp(shadowStrength * distFade * obOpacity * glassShadowAtten, 0.02, 0.92);
        if (effShadowPeak <= 0.02) continue;
        const tintColor = obOpacity < 0.86 ? ob.colorHex : null;

        edgeShadows[ei] = {
          e,
          mx,
          my,
          a1,
          a2,
          u1,
          u2,
          ext1,
          ext2,
          p1Out,
          p2Out,
          effShadowPeak,
          tintColor,
        };
      }

      // Extract contiguous runs of back-facing shadow edges (rotation-aware for closed curves)
      const firstNull = ob.closed ? edgeShadows.findIndex((s) => s === null) : -1;
      const startIdx = firstNull >= 0 ? (firstNull + 1) % N : 0;
      const runs = [];
      let curRun = [];
      for (let step = 0; step < N; step++) {
        const idx = (startIdx + step) % N;
        const item = edgeShadows[idx];
        if (!item) {
          if (curRun.length > 0) {
            runs.push(curRun);
            curRun = [];
          }
          continue;
        }
        if (curRun.length > 0) {
          const prev = curRun[curRun.length - 1];
          const gap = Math.hypot(item.e.x1 - prev.e.x2, item.e.y1 - prev.e.y2);
          if (gap > 1.5) {
            runs.push(curRun);
            curRun = [];
          }
        }
        curRun.push(item);
      }
      if (curRun.length > 0) runs.push(curRun);

      for (const run of runs) {
        if (run.length === 0) continue;
        const hasHorizonEnds = !ob.closed || firstNull >= 0;
        const firstEs = run[0];
        const lastEs = run[run.length - 1];

        let apexPt = null;
        let leftHoriz = null;
        let rightHoriz = null;

        if (hasHorizonEnds && hasPhysicalPenumbra) {
          const pLeft = { x: firstEs.e.x1, y: firstEs.e.y1 };
          const pRight = { x: lastEs.e.x2, y: lastEs.e.y2 };
          leftHoriz = computeHorizonPenumbraRays(pLeft, srcPt, eMin, eMax, obCenter);
          rightHoriz = computeHorizonPenumbraRays(pRight, srcPt, eMin, eMax, obCenter);

          const maxExt = Math.max(firstEs.ext1, lastEs.ext2);
          const hitApex = intersectPositiveRays(pLeft, leftHoriz.rInner, pRight, rightHoriz.rInner);
          if (hitApex && hitApex.t1 < maxExt * 1.15 && hitApex.t2 < maxExt * 1.15) {
            apexPt = { x: hitApex.x, y: hitApex.y };
          }
        }

        if (apexPt && leftHoriz && rightHoriz) {
          // Converging Umbra Core (when emitter span exceeds obstacle width): tight dark cone tapering to apexPt
          const polyPts = [{ x: firstEs.e.x1, y: firstEs.e.y1 }];
          for (const es of run) polyPts.push({ x: es.e.x2, y: es.e.y2 });
          polyPts.push(apexPt);
          const midEs = run[Math.floor(run.length / 2)];
          let peakSum = 0;
          for (const es of run) peakSum += es.effShadowPeak;
          shadowWedges.push({
            ownerId: ob.id,
            ownerZ: obZ,
            nearPt: { x: midEs.mx, y: midEs.my },
            farPt: apexPt,
            pts: polyPts,
            peakOpacity: clamp(peakSum / run.length, 0.04, 0.92),
            endOpacity: clamp((peakSum / run.length) * 0.22, 0.01, 0.24),
            tintColor: firstEs.tintColor,
          });

          // Soft Antumbra tail beyond the converging Umbra apex
          const dirToApexX = apexPt.x - srcPt.x;
          const dirToApexY = apexPt.y - srcPt.y;
          const apexDist = Math.hypot(dirToApexX, dirToApexY) || 1;
          const antExt = Math.max(24, shadowReach - apexDist * 0.45);
          const antLeft = {
            x: apexPt.x + rightHoriz.rInner.x * antExt,
            y: apexPt.y + rightHoriz.rInner.y * antExt,
          };
          const antRight = {
            x: apexPt.x + leftHoriz.rInner.x * antExt,
            y: apexPt.y + leftHoriz.rInner.y * antExt,
          };
          shadowWedges.push({
            ownerId: ob.id,
            ownerZ: obZ,
            nearPt: apexPt,
            farPt: { x: (antLeft.x + antRight.x) * 0.5, y: (antLeft.y + antRight.y) * 0.5 },
            pts: [apexPt, antLeft, antRight],
            peakOpacity: clamp((peakSum / run.length) * 0.26, 0.02, 0.34),
            tintColor: firstEs.tintColor,
            isPenumbra: true,
          });
        } else {
          // Adjust horizon ray endpoints inward to match inner-umbra boundary seamlessly
          if (leftHoriz && leftHoriz.spreadAng > 0.015) {
            firstEs.p1Out = {
              x: firstEs.e.x1 + leftHoriz.rInner.x * firstEs.ext1,
              y: firstEs.e.y1 + leftHoriz.rInner.y * firstEs.ext1,
            };
          }
          if (rightHoriz && rightHoriz.spreadAng > 0.015) {
            lastEs.p2Out = {
              x: lastEs.e.x2 + rightHoriz.rInner.x * lastEs.ext2,
              y: lastEs.e.y2 + rightHoriz.rInner.y * lastEs.ext2,
            };
          }

          // Merge smooth curved micro-chords into continuous fan shadow polygons (eliminating internal stripe artifacts)
          let ri = 0;
          while (ri < run.length) {
            const chunk = [run[ri]];
            let chordSum = run[ri].e.len;
            while (
              ri + chunk.length < run.length &&
              chunk.length < 5 &&
              chordSum < 36
            ) {
              const prevEs = chunk[chunk.length - 1];
              const nextEs = run[ri + chunk.length];
              const smoothTurn = prevEs.e.nx * nextEs.e.nx + prevEs.e.ny * nextEs.e.ny > 0.85;
              if (!(prevEs.e.isCurved || nextEs.e.isCurved || smoothTurn)) break;
              if (!smoothTurn || prevEs.tintColor !== nextEs.tintColor) break;
              chunk.push(nextEs);
              chordSum += nextEs.e.len;
            }

            const first = chunk[0];
            const last = chunk[chunk.length - 1];
            const polyPts = [{ x: first.e.x1, y: first.e.y1 }];
            for (const es of chunk) {
              polyPts.push({ x: es.e.x2, y: es.e.y2 });
            }
            for (let ci = chunk.length - 1; ci >= 0; ci--) {
              polyPts.push(chunk[ci].p2Out);
            }
            polyPts.push(first.p1Out);

            const midEs = chunk[Math.floor(chunk.length / 2)];
            let peakSum = 0;
            for (const es of chunk) peakSum += es.effShadowPeak;

            shadowWedges.push({
              ownerId: ob.id,
              ownerZ: obZ,
              nearPt: { x: midEs.mx, y: midEs.my },
              farPt: { x: (first.p1Out.x + last.p2Out.x) * 0.5, y: (first.p1Out.y + last.p2Out.y) * 0.5 },
              pts: polyPts,
              peakOpacity: peakSum / chunk.length,
              tintColor: first.tintColor,
            });
            ri += chunk.length;
          }
        }

        // True Geometric Cross-Gradient Penumbra Fins at both silhouette horizons (zero near contact, widening smoothly with distance)
        if (hasHorizonEnds && leftHoriz && rightHoriz && hasPhysicalPenumbra) {
          const emitPenumbraFin = (pHoriz, horiz, extLen, peakOp, tintCol) => {
            if (!horiz || horiz.spreadAng < 0.01) return;
            const pOuter = {
              x: pHoriz.x + horiz.rOuter.x * extLen,
              y: pHoriz.y + horiz.rOuter.y * extLen,
            };
            const pInner = {
              x: pHoriz.x + horiz.rInner.x * extLen,
              y: pHoriz.y + horiz.rInner.y * extLen,
            };
            // Perpendicular unit vector from inner umbra boundary toward outer penumbra boundary
            const nFanRaw = { x: -horiz.rInner.y, y: horiz.rInner.x };
            const signDot = (pOuter.x - pHoriz.x) * nFanRaw.x + (pOuter.y - pHoriz.y) * nFanRaw.y;
            const nFan = signDot >= 0 ? nFanRaw : { x: -nFanRaw.x, y: -nFanRaw.y };
            const projSpan = Math.max(2, Math.abs(signDot));
            const farLitPt = { x: pHoriz.x + nFan.x * projSpan, y: pHoriz.y + nFan.y * projSpan };
            shadowWedges.push({
              ownerId: ob.id,
              ownerZ: obZ,
              nearPt: pHoriz,
              farPt: farLitPt,
              pts: [pHoriz, pInner, pOuter],
              peakOpacity: clamp(peakOp * 0.88, 0.02, 0.84),
              tintColor: tintCol,
              isPenumbra: true,
              penumbraMode: 'cross',
            });
          };

          emitPenumbraFin(
            { x: firstEs.e.x1, y: firstEs.e.y1 },
            leftHoriz,
            firstEs.ext1,
            firstEs.effShadowPeak,
            firstEs.tintColor
          );
          emitPenumbraFin(
            { x: lastEs.e.x2, y: lastEs.e.y2 },
            rightHoriz,
            lastEs.ext2,
            lastEs.effShadowPeak,
            lastEs.tintColor
          );
        }
      }
    }
  }

  // Group shadow wedges by paint-order upper-mask set so lower objects never cast shadows onto upper objects
  const wedgesByZ = new Map();
  for (const w of shadowWedges) {
    const z = w.ownerZ ?? 0;
    let grp = wedgesByZ.get(z);
    if (!grp) {
      grp = {
        ownerZ: z,
        wedges: [],
        bbox: { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity },
      };
      wedgesByZ.set(z, grp);
    }
    grp.wedges.push(w);
    for (const pt of w.pts) {
      if (pt.x < grp.bbox.minX) grp.bbox.minX = pt.x;
      if (pt.y < grp.bbox.minY) grp.bbox.minY = pt.y;
      if (pt.x > grp.bbox.maxX) grp.bbox.maxX = pt.x;
      if (pt.y > grp.bbox.maxY) grp.bbox.maxY = pt.y;
    }
  }

  const shadowGroupMap = new Map();
  for (const [ownerZ, grp] of wedgesByZ.entries()) {
    const upperMask = collectUpperMaskItems(ownerZ, grp.bbox, 2);
    const upperMaskItems = upperMask?.items || [];
    const maskKey = upperMask?.maskKey || '';
    let merged = shadowGroupMap.get(maskKey);
    if (!merged) {
      merged = { maskKey, upperMaskItems, wedges: [] };
      shadowGroupMap.set(maskKey, merged);
    }
    merged.wedges.push(...grp.wedges);
  }
  const shadowGroups = Array.from(shadowGroupMap.values());

  // Multi-Parameter Optical Neural Network evaluation across ALL directly illuminated surfaces
  const bounceLobes = [];
  const rimSegments = [];
  const rimPaths = [];
  const surfaceHits = [];
  let nnEvaluatedCount = 0;

  const bounceIntensity = (cfg.reflection.intensity / 100) * (cfg.intensity / 100) * cfg.opacity * clamp(lumGain * 0.75, 0.35, 1.5);
  const rimGain = (cfg.reflection.rimIntensity / 100) * (cfg.intensity / 100) * cfg.opacity * clamp(lumGain * 0.72, 0.35, 1.45);
  const directSurfaceGain = (cfg.intensity / 100) * cfg.opacity * clamp(lumGain * 0.85, 0.35, 1.65);
  const bounceRange = Math.max(18, (cfg.reflection.range / 100) * Math.min(260, radius * 0.65));
  const colorInfluence = cfg.reflection.objectColorInfluence / 100;

  for (const ob of activeObstacles) {
    if (ob.originInside || (ob.opacity ?? 1) <= 0.03) continue;
    if (backlitIds.has(ob.id)) continue;
    const obZ = ob.zIndex ?? 0;
    const srcPt = pickNearestEmitterOrigin(ob);
    const sx = srcPt.x;
    const sy = srcPt.y;
    const mixedBounce = mixRgb(effRgb, ob.colorRgb, colorInfluence);
    const bounceHex = rgbToHex(mixedBounce);
    const rimHex = rgbToHex(mixRgb(effRgb, { r: 255, g: 255, b: 255 }, 0.38));

    const candidates = [];
    const totalObEdges = ob.edges.length;
    for (let edgeIdx = 0; edgeIdx < totalObEdges; edgeIdx++) {
      const e = ob.edges[edgeIdx];
      if (e.len < 1.5) continue;
      const mx = (e.x1 + e.x2) * 0.5;
      const my = (e.y1 + e.y2) * 0.5;
      const vx = sx - mx;
      const vy = sy - my;
      const d = Math.hypot(vx, vy);
      if (d < 2 || d > radius * 1.05) continue;

      let nx = e.nx;
      let ny = e.ny;
      let facing = (vx * nx + vy * ny) / d;
      let flipNormal = false;
      if (!ob.closed && facing < 0) {
        nx = -nx;
        ny = -ny;
        facing = -facing;
        flipNormal = true;
      }
      if (facing <= 0.06) continue;

      const rayAng = Math.atan2(my - sy, mx - sx);
      let spotFocus = 1.0;
      if (isSpot) {
        const coneDiff = Math.abs(shortestAngleDiffRad(rayAng, dirRad));
        if (coneDiff > outerHalfRad) continue;
        spotFocus = clamp(1 - coneDiff / Math.max(0.05, outerHalfRad), 0.15, 1);
      }

      const hitCheck = castRayFrom(sx, sy, baseRayTarget, rayAng, null, obZ);
      if (hitCheck.dist + 3.5 < d) continue;

      const nn = evaluateOpticalSurfaceNN({
        ndotl: facing,
        normDist: d / radius,
        albedoRgb: ob.colorRgb,
        lightLumGain: lumGain,
        surfaceOpacity: ob.opacity ?? 1,
        edgeLen: e.len,
        dispersionPct: cfg.dispersion,
        softnessPct: cfg.shadow.softness,
        colorInfluencePct: cfg.reflection.objectColorInfluence,
        spotFocus,
        sourceAreaRatio: effectiveSourceSize / Math.max(24, d),
      });
      nnEvaluatedCount++;

      const totalEnergy = nn.directIrradiance * 0.45 + nn.bounceGain * 0.35 + nn.specularRim * 0.2;
      if (totalEnergy > 0.025) {
        const lobeR = Math.min(bounceRange * 1.25, Math.max(24, e.len * 0.8 + bounceRange * 0.48 * nn.scatterReach));
        const tangentAng = Math.atan2(e.dy, e.dx) * (180 / Math.PI);
        const nSign = flipNormal ? -1 : 1;
        const rec = {
          edgeIdx,
          e,
          mx,
          my,
          nx,
          ny,
          vNx1: (e.vNx1 ?? e.nx) * nSign,
          vNy1: (e.vNy1 ?? e.ny) * nSign,
          vNx2: (e.vNx2 ?? e.nx) * nSign,
          vNy2: (e.vNy2 ?? e.ny) * nSign,
          d,
          facing,
          nn,
          score: totalEnergy * clamp(e.len / 36, 0.3, 1.8),
          lobeRadius: lobeR,
          angleDeg: Number(tangentAng.toFixed(1)),
          rx: Math.min(lobeR * 1.48, Math.max(lobeR * 0.9, e.len * 0.72 + lobeR * 0.35)),
          ry: lobeR * 0.78,
        };
        candidates.push(rec);
        surfaceHits.push({
          ownerId: ob.id,
          ownerZ: obZ,
          mx,
          my,
          nx,
          ny,
          x1: e.x1,
          y1: e.y1,
          x2: e.x2,
          y2: e.y2,
          ndotl: facing,
          dist: d,
          directIrradiance: clamp(nn.directIrradiance * directSurfaceGain, 0, 1.5),
          bounceGain: nn.bounceGain,
          specularRim: nn.specularRim,
          occlusionStrength: nn.occlusionStrength,
          colorHex: bounceHex,
        });
      }
    }

    const sortedCandidates = [...candidates].sort((a, b) => b.score - a.score);
    if (bounceIntensity > 0.015) {
      const pickedBounce = [];
      const minSep = Math.max(18, Math.min(bounceRange * 0.34, 42));
      const minSepSq = minSep * minSep;
      for (const c of sortedCandidates) {
        if (pickedBounce.length >= 6) break;
        let tooClose = false;
        for (const prev of pickedBounce) {
          const dx = c.mx - prev.mx;
          const dy = c.my - prev.my;
          if (dx * dx + dy * dy < minSepSq) {
            tooClose = true;
            break;
          }
        }
        if (!tooClose) pickedBounce.push(c);
      }
      for (const c of pickedBounce) {
        const lobeAlpha = clamp(bounceIntensity * c.nn.bounceGain * 0.78, 0.03, 0.76);
        if (lobeAlpha <= 0.025) continue;
        bounceLobes.push({
          ownerId: ob.id,
          ownerZ: obZ,
          cx: c.mx + c.nx * Math.min(10, c.lobeRadius * 0.16),
          cy: c.my + c.ny * Math.min(10, c.lobeRadius * 0.16),
          fx: c.mx,
          fy: c.my,
          r: c.lobeRadius,
          rx: c.rx,
          ry: c.ry,
          angleDeg: c.angleDeg,
          colorHex: bounceHex,
          opacity: lobeAlpha,
        });
      }
    }

    if (rimGain > 0.02) {
      const rimWidth = clamp(1.3 + (cfg.reflection.rimIntensity / 100) * 1.9, 1.2, 3.4);
      const rimEligible = candidates
        .filter((c) => c.facing > 0.14)
        .map((c) => ({
          c,
          op: clamp(rimGain * c.nn.specularRim * 0.85, 0.03, 0.88),
        }))
        .filter((item) => item.op > 0.025);

      for (const { c, op } of rimEligible) {
        rimSegments.push({
          ownerId: ob.id,
          ownerZ: obZ,
          x1: c.e.x1 + c.vNx1 * 0.6,
          y1: c.e.y1 + c.vNy1 * 0.6,
          x2: c.e.x2 + c.vNx2 * 0.6,
          y2: c.e.y2 + c.vNy2 * 0.6,
          colorHex: rimHex,
          opacity: op,
          width: rimWidth,
        });
      }

      // Merge contiguous lit curved/smooth rim segments into continuous SVG polylines
      if (rimEligible.length > 0) {
        const byEdgeIdx = new Array(totalObEdges).fill(null);
        for (const item of rimEligible) byEdgeIdx[item.c.edgeIdx] = item;
        const firstGap = ob.closed ? byEdgeIdx.findIndex((x) => x === null) : -1;
        const rimStart = firstGap >= 0 ? (firstGap + 1) % totalObEdges : 0;
        const chains = [];
        let curChain = [];
        for (let step = 0; step < totalObEdges; step++) {
          const idx = (rimStart + step) % totalObEdges;
          const item = byEdgeIdx[idx];
          if (!item) {
            if (curChain.length > 0) {
              chains.push(curChain);
              curChain = [];
            }
            continue;
          }
          if (curChain.length > 0) {
            const prev = curChain[curChain.length - 1];
            const gapDist = Math.hypot(item.c.e.x1 - prev.c.e.x2, item.c.e.y1 - prev.c.e.y2);
            const smoothJoin = prev.c.nx * item.c.nx + prev.c.ny * item.c.ny > 0.72;
            if (gapDist > 2.2 || !smoothJoin) {
              chains.push(curChain);
              curChain = [];
            }
          }
          curChain.push(item);
        }
        if (curChain.length > 0) chains.push(curChain);

        for (const chain of chains) {
          const first = chain[0];
          const pts = [{
            x: first.c.e.x1 + first.c.vNx1 * 0.6,
            y: first.c.e.y1 + first.c.vNy1 * 0.6,
          }];
          let opSum = 0;
          let maxOp = 0;
          let anyCurved = false;
          for (const item of chain) {
            pts.push({
              x: item.c.e.x2 + item.c.vNx2 * 0.6,
              y: item.c.e.y2 + item.c.vNy2 * 0.6,
            });
            opSum += item.op;
            if (item.op > maxOp) maxOp = item.op;
            if (item.c.e.isCurved) anyCurved = true;
          }
          rimPaths.push({
            ownerId: ob.id,
            ownerZ: obZ,
            pts,
            closed: Boolean(ob.closed && firstGap === -1 && chain.length === totalObEdges),
            isCurved: anyCurved,
            colorHex: rimHex,
            opacity: clamp(opSum / chain.length * 0.6 + maxOp * 0.4, 0.03, 0.88),
            width: rimWidth,
          });
        }
      }
    }
  }
  surfaceHits.sort((a, b) => b.directIrradiance - a.directIrradiance);
  const topSurfaceHits = surfaceHits.slice(0, 48);

  // Upper-layer illumination recovery: if a lower obstacle casts visibility/ambient occlusion toward
  // an upper filled object inside lightBBox, compute upper object's visibility ignoring lower obstacles.
  const bboxMaxDistFromOrigin = (bb) => {
    const dx = Math.max(Math.abs(bb.minX - ox), Math.abs(bb.maxX - ox));
    const dy = Math.max(Math.abs(bb.minY - oy), Math.abs(bb.maxY - oy));
    return Math.hypot(dx, dy);
  };
  const bboxMinDistFromOrigin = (bb) => {
    const cx = clamp(ox, bb.minX, bb.maxX);
    const cy = clamp(oy, bb.minY, bb.maxY);
    return Math.hypot(cx - ox, cy - oy);
  };

  const upperRecoveries = [];
  const bounceClipMap = new Map();
  const castActiveObstacles = activeObstacles.filter((ob) => ob.castShadow && !ob.originInside);

  if (castActiveObstacles.length > 0) {
    for (const item of sceneItems) {
      if (hostEmitter && item.id === hostEmitter.id) continue;
      if (backlitIds.has(item.id)) continue;
      if (!item.hasFill || item.surfaceOpacity <= 0.01 || !item.polys?.length) continue;
      if (!bboxesOverlap(item.bbox, lightBBox)) continue;
      const itemZ = item.zIndex ?? 0;
      const itemMaxD = bboxMaxDistFromOrigin(item.bbox);
      const hasPotentialLowerBlocker = castActiveObstacles.some((ob) => {
        if ((ob.zIndex ?? 0) >= itemZ) return false;
        if (bboxesOverlap(ob.bbox, item.bbox)) return true;
        return bboxMinDistFromOrigin(ob.bbox) <= itemMaxD + 4;
      });
      if (!hasPotentialLowerBlocker) continue;

      const higherObs = activeObstacles.filter((ob) => (item.blockLight ? (ob.zIndex ?? 0) >= itemZ : (ob.zIndex ?? 0) > itemZ));
      const hKey = higherObs.map((o) => o.id).join('|');
      if (hKey === baseKey) continue;
      const upperVis = getSubsetVisibility(hKey, higherObs);
      upperRecoveries.push({
        item,
        visKey: hKey,
        visibilityPts: upperVis.visibilityPts,
      });
    }

    // Ensure upper obstacles' bounce lobes & rim paths are clipped against obstacles >= their Z, never clipped out by lower ones
    const zCheckSet = new Set();
    for (const b of bounceLobes) zCheckSet.add(b.ownerZ ?? 0);
    for (const rm of rimSegments) zCheckSet.add(rm.ownerZ ?? 0);
    for (const rp of rimPaths) zCheckSet.add(rp.ownerZ ?? 0);
    for (const bz of zCheckSet) {
      if (bounceClipMap.has(bz)) continue;
      const hasLower = castActiveObstacles.some((ob) => (ob.zIndex ?? 0) < bz);
      if (!hasLower) continue;
      const higherObs = activeObstacles.filter((ob) => (ob.zIndex ?? 0) >= bz);
      const hKey = higherObs.map((o) => o.id).join('|');
      if (hKey !== baseKey) {
        bounceClipMap.set(bz, getSubsetVisibility(hKey, higherObs).visibilityPts);
      }
    }
  }

  // Compute per-Z upper-object exclusion masks so lit edges, rim halos, and bounce lobes never overwrite upper objects
  const edgeBBoxByZ = new Map();
  const expandEdgeBBox = (ownerZ, x1, y1, x2, y2) => {
    const z = ownerZ ?? 0;
    let bb = edgeBBoxByZ.get(z);
    if (!bb) {
      bb = { minX: x1, minY: y1, maxX: x2, maxY: y2 };
      edgeBBoxByZ.set(z, bb);
    } else {
      if (x1 < bb.minX) bb.minX = x1;
      if (y1 < bb.minY) bb.minY = y1;
      if (x2 > bb.maxX) bb.maxX = x2;
      if (y2 > bb.maxY) bb.maxY = y2;
    }
  };
  for (const b of bounceLobes) {
    const pad = Math.max(b.rx || b.r || 0, b.ry || b.r || 0) + 4;
    expandEdgeBBox(b.ownerZ, b.cx - pad, b.cy - pad, b.cx + pad, b.cy + pad);
  }
  for (const rp of rimPaths) {
    const pad = (rp.width || 2) * 1.3 + 4;
    for (const pt of rp.pts || []) {
      expandEdgeBBox(rp.ownerZ, pt.x - pad, pt.y - pad, pt.x + pad, pt.y + pad);
    }
  }
  for (const rm of rimSegments) {
    const pad = (rm.width || 2) * 1.3 + 4;
    expandEdgeBBox(
      rm.ownerZ,
      Math.min(rm.x1, rm.x2) - pad,
      Math.min(rm.y1, rm.y2) - pad,
      Math.max(rm.x1, rm.x2) + pad,
      Math.max(rm.y1, rm.y2) + pad
    );
  }
  // Focused Refractive Caustic Lobes cast on the exit side of illuminated Liquid Glass objects
  const causticLobes = [];
  for (const ob of activeObstacles) {
    if (!ob.isLiquidGlass || !ob.isTransparentLiquidGlass || ob.originInside || !ob.bbox) continue;
    const lgCfg = ob.liquidGlassCfg || {};
    const lightRefractGain = clamp(lgCfg.lightRefraction ?? 1.45, 0, 2.5);
    if (lightRefractGain <= 0.03) continue;

    const obZ = ob.zIndex ?? 0;
    const srcPt = pickNearestEmitterOrigin(ob);
    const obCx = (ob.bbox.minX + ob.bbox.maxX) * 0.5;
    const obCy = (ob.bbox.minY + ob.bbox.maxY) * 0.5;
    const dx = obCx - srcPt.x;
    const dy = obCy - srcPt.y;
    const d = Math.hypot(dx, dy);
    if (d < 4 || d > Math.max(radius * 5, 2000)) continue;

    const rayAng = Math.atan2(dy, dx);
    let spotFocus = 1;
    if (isSpot) {
      const coneDiff = Math.abs(shortestAngleDiffRad(rayAng, dirRad));
      if (coneDiff > outerHalfRad + 0.35) continue;
      spotFocus = clamp(1 - coneDiff / Math.max(0.05, outerHalfRad + 0.2), 0.18, 1);
    }

    const obW = Math.max(12, ob.bbox.maxX - ob.bbox.minX);
    const obH = Math.max(12, ob.bbox.maxY - ob.bbox.minY);
    const obSpan = Math.min(obW, obH);
    const hitCheck = castRayFrom(srcPt.x, srcPt.y, baseRayTarget, rayAng, ob.id, obZ);
    if (hitCheck.dist + 4 < Math.max(4, d - obSpan * 0.42)) continue;

    const ux = dx / d;
    const uy = dy / d;
    const refractRatio = clamp((lgCfg.refraction ?? 34) / 50, 0.08, 1.6);
    const ior = clamp(lgCfg.ior ?? 1.52, 0.0, 8.0);
    const safeIor = Math.max(0.05, ior);
    const thetaI = clamp(Math.atan2(obSpan * 0.45, Math.max(20, d * 0.65)), 0.14, 1.18);
    const sinThetaI = Math.sin(thetaI);
    const thetaT = Math.asin(clamp(sinThetaI / safeIor, 0, 0.999));
    const cosI = Math.cos(thetaI);
    const cosT = Math.cos(thetaT);
    const snellDeflect = 2 * Math.abs(thetaI - thetaT);
    const snellFocus = clamp(snellDeflect / 0.42, 0, 2.8);
    const rsDen = cosI + safeIor * cosT;
    const rpDen = safeIor * cosI + cosT;
    const rs = rsDen > 1e-6 ? Math.pow((cosI - safeIor * cosT) / rsDen, 2) : 0;
    const rp = rpDen > 1e-6 ? Math.pow((safeIor * cosI - cosT) / rpDen, 2) : 0;
    const fresnelTrans = clamp(1 - 0.5 * (rs + rp), 0.18, 1.0);

    const edgeFocus = clamp(0.84 + 0.22 * (lgCfg.edgeRefraction ?? 1.6), 0.72, 1.75) * (0.55 + 0.55 * snellFocus);
    const absCoeff = 0.007 * (lgCfg.blur ?? 18) + 0.28 * (lgCfg.frostGrain ?? 0.04) + 0.38 * (lgCfg.tintOpacity ?? 0.16);
    const beerTrans = Math.exp(-absCoeff * clamp(obSpan / 48, 0.4, 2.2));
    const distAtten = clamp(1 / (1 + (d / Math.max(80, radius)) * 0.55), 0.06, 1);
    const power = clamp((cfg.intensity / 100) * lumGain * cfg.opacity * distAtten * spotFocus * lightRefractGain * fresnelTrans * beerTrans, 0.05, 1.9);
    const exitDist = obSpan * 0.48 + 12 + refractRatio * (34 + 12 * snellFocus);
    const cx = obCx + ux * exitDist;
    const cy = obCy + uy * exitDist;
    const frostSpread = clamp((lgCfg.blur ?? 18) * 0.006 + (lgCfg.frostGrain ?? 0.04) * 0.35, 0, 0.28);
    const rx = clamp(obSpan * (0.36 + refractRatio * 0.24 + frostSpread), 16, Math.min(145, radius * 0.52));
    const ry = clamp(obSpan * clamp(0.24 + (1 - refractRatio) * 0.14 - 0.06 * snellFocus + frostSpread * 0.5, 0.12, 0.44), 10, Math.min(82, radius * 0.35));

    const whiteMix = mixRgb(effRgb, { r: 255, g: 255, b: 255 }, 0.48);
    const tintInfluence = clamp(lgCfg.tintOpacity ?? 0.16, 0, 0.85) * 0.52;
    const causticRgb = mixRgb(whiteMix, ob.colorRgb || whiteMix, tintInfluence);
    const colorHex = rgbToHex(causticRgb);
    const opacity = clamp(power * 0.48 * clamp(Math.sqrt(edgeFocus), 0.5, 1.45), 0.05, 0.78);
    const dispNorm = clamp(lgCfg.dispersion ?? 0.85, 0, 2.5);

    causticLobes.push({
      ownerId: ob.id,
      ownerZ: obZ,
      cx,
      cy,
      ux,
      uy,
      rx,
      ry,
      angleDeg: Number(((rayAng * 180) / Math.PI).toFixed(1)),
      colorHex,
      coreHex: '#FFFFFF',
      opacity,
      dispersionShift: Number((dispNorm * (3.4 + refractRatio * 5.8) * clamp(snellFocus, 0, 1.5)).toFixed(2)),
      dispersionOpacity: Number(clamp(dispNorm * opacity * 0.84 * clamp(snellFocus, 0, 1.4), 0, 0.78).toFixed(3)),
    });
  }

  for (const c of causticLobes) {
    const pad = Math.max(c.rx, c.ry) + (c.dispersionShift || 0) + 6;
    expandEdgeBBox(c.ownerZ, c.cx - pad, c.cy - pad, c.cx + pad, c.cy + pad);
  }

  const edgeUpperMaskMap = new Map();
  for (const [ownerZ, bb] of edgeBBoxByZ.entries()) {
    const upperMask = collectUpperMaskItems(ownerZ, bb, 0);
    if (upperMask) {
      edgeUpperMaskMap.set(ownerZ, upperMask);
    }
  }

  const hostUpperMask = hostEmitter
    ? collectUpperMaskItems(
        hostEmitter.zIndex ?? 0,
        hostEmitter.bbox,
        Math.max(4, (hostEmitter.strokeWidth || 2) + 4),
        hostEmitter.id
      )
    : null;

  const effectiveLightZ = hostEmitter ? (hostEmitter.zIndex ?? lightZ) : lightZ;
  const glassAboveItems = [];
  const glassAboveKeyParts = [];
  for (const item of sceneItems) {
    if (!item.isLiquidGlass || !item.isTransparentLiquidGlass) continue;
    if (hostEmitter && item.id === hostEmitter.id) continue;
    if ((item.zIndex ?? 0) <= effectiveLightZ) continue;
    if (!bboxesOverlap(item.bbox, lightBBox, 24)) continue;
    glassAboveItems.push(item);
    glassAboveKeyParts.push(item.id);
  }

  return {
    id: lightObj.id,
    lightZ,
    effectiveLightZ,
    cfg,
    origin,
    radius,
    effHex,
    effRgb,
    lumGain,
    isSpot,
    dirRad,
    halfConeRad,
    innerHalfRad,
    outerHalfRad,
    effectiveSourceSize,
    hostEmitter: hostEmitter
      ? {
          id: hostEmitter.id,
          name: hostEmitter.name || '',
          zIndex: hostEmitter.zIndex,
          hasFill: hostEmitter.hasFill,
          strokeWidth: hostEmitter.strokeWidth,
          surfaceOpacity: hostEmitter.surfaceOpacity,
          colorHex: hostEmitter.colorHex || effHex,
          polys: hostEmitter.polys,
          bbox: hostEmitter.bbox,
          samples: hostSamples,
          sampleVisPolys: hostSampleVisPolys,
          emitterMode: cfg.emitterMode || 'surface',
          innerGlow: cfg.innerGlow ?? 72,
          upperMaskKey: hostUpperMask?.maskKey || '',
          upperMaskItems: hostUpperMask?.items || null,
        }
      : null,
    backlitEdgeItems,
    visibilityPts,
    visSamples,
    innerSpotVisibilityPts,
    shadowWedges,
    shadowGroups,
    upperRecoveries,
    bounceLobes,
    causticLobes,
    rimSegments,
    rimPaths,
    edgeUpperMaskMap,
    glassAboveItems,
    glassAboveMaskKey: glassAboveKeyParts.join('|'),
    surfaceHits: topSurfaceHits,
    neuralSummary: {
      evaluatedSegments: nnEvaluatedCount,
      hitCount: topSurfaceHits.length,
      paramCount: OPTICAL_SURFACE_NN_INFO.paramCount,
      architecture: OPTICAL_SURFACE_NN_INFO.architecture,
      penumbraSamples: visSamples.length,
    },
    bounceClipMap,
    boundsRect: { x: rx1, y: ry1, width: Math.max(1, rx2 - rx1), height: Math.max(1, ry2 - ry1) },
  };
}

/**
 * Computes a combined directional light hint for an object (used by Water Drops and
 * other optical effects that sync highlights/shadows with visible 2D scene lights).
 */
export function computeSceneLightHintForObject(obj, doc, artboard = null) {
  if (!obj || !doc || !doc.objects) return null;
  const targetArtId = artboard?.id || obj.artboardId || doc.activeArtboardId;
  const tx = obj.transform || {};
  const cx = (Number(tx.x) || 0) + (Number(tx.width) || 0) * 0.5;
  const cy = (Number(tx.y) || 0) + (Number(tx.height) || 0) * 0.5;

  const layerMap = new Map();
  for (const l of doc.layers || []) layerMap.set(l.id, l);

  let sumDx = 0;
  let sumDy = 0;
  let totalWeight = 0;
  let dominantWeight = 0;
  let dominantHex = '#FFE6B8';

  for (const lObj of Object.values(doc.objects)) {
    if (!lObj || lObj.kind !== 'light') continue;
    if (lObj.id === obj.id) continue;
    const layer = layerMap.get(lObj.layerId);
    const isGlobal = layer?.scope === 'global';
    if (targetArtId && !isGlobal && lObj.artboardId && lObj.artboardId !== targetArtId) continue;
    if (!isLightVisibleInTree(doc, lObj, layerMap)) continue;

    const cfg = normalizeLightConfig(lObj.light);
    if (cfg.hostObjectId && cfg.hostObjectId === obj.id) continue;

    let origin = getLightOrigin(lObj);
    if (cfg.hostObjectId && doc.objects[cfg.hostObjectId]?.transform) {
      const htx = doc.objects[cfg.hostObjectId].transform;
      origin = {
        x: (Number(htx.x) || 0) + (Number(htx.width) || 0) * 0.5,
        y: (Number(htx.y) || 0) + (Number(htx.height) || 0) * 0.5,
      };
    }

    const dx = origin.x - cx;
    const dy = origin.y - cy;
    const d = Math.hypot(dx, dy);
    const radius = Math.max(24, Number(cfg.radius) || 320);
    if (d > radius * 1.45) continue;

    let coneFactor = 1;
    if (cfg.emitterType === 'spot' && d > 1) {
      const lightDirRad = ((Number(cfg.angle) || 0) * Math.PI) / 180;
      const toObjRad = Math.atan2(-dy, -dx);
      const halfCone = (clamp(cfg.coneAngle ?? 60, 8, 172) * 0.5 * Math.PI) / 180;
      const feather = Math.max(0.18, halfCone * 0.35);
      const diff = Math.abs(shortestAngleDiffRad(toObjRad, lightDirRad));
      if (diff > halfCone + feather) continue;
      coneFactor = diff <= halfCone ? 1 : 1 - (diff - halfCone) / feather;
    }

    const t = clamp(d / radius, 0, 1);
    const falloff = sampleFalloffCurve(cfg.falloffType, cfg.dispersion, t);
    const gain = luminanceToGain(cfg.luminanceCdM2);
    const intensity = clamp((Number(cfg.intensity) || 0) / 100, 0, 4);
    const opacity = clamp(cfg.opacity ?? 1, 0, 1);
    const w = falloff * gain * intensity * opacity * coneFactor;
    if (w <= 0.005) continue;

    const invD = d > 1e-4 ? 1 / d : 0;
    const nx = d > 1e-4 ? dx * invD : 0;
    const ny = d > 1e-4 ? dy * invD : -1;
    sumDx += nx * w;
    sumDy += ny * w;
    totalWeight += w;

    if (w > dominantWeight) {
      dominantWeight = w;
      dominantHex = rgbToHex(computeEffectiveLightRgb(cfg.color, cfg.temperatureK));
    }
  }

  if (totalWeight <= 0.015) return null;

  const wrapDeg = (deg) => {
    let a = ((Number(deg) || 0) + 180) % 360;
    if (a < 0) a += 360;
    return Math.round(a - 180);
  };

  const lightAngle = wrapDeg((Math.atan2(sumDy, sumDx) * 180) / Math.PI);
  const shadowDirection = wrapDeg(lightAngle + 180);
  const rad = (lightAngle * Math.PI) / 180;
  const lightRadius = 0.74;

  return {
    lightAngle,
    lightX: Number((Math.cos(rad) * lightRadius).toFixed(3)),
    lightY: Number((Math.sin(rad) * lightRadius).toFixed(3)),
    shadowDirection,
    intensityWeight: clamp(totalWeight, 0, 1.5),
    colorHex: dominantHex,
  };
}

