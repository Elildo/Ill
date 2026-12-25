import { createId } from '../core/id.js';
import {
  cloneDeep,
  createDefaultFill,
  createDefaultStroke,
  createPathObject,
} from '../core/objectManager.js';
import {
  buildObjectAffineMatrix,
  matApplyPoint,
  matIdentity,
  matMultiply,
} from '../export/vectorDrawableGeometry.js';
import { clamp, pointInPolygon, samplePathPoints } from './math.js';
import { getResolvedSubpaths, shapeToAnchors } from './pathParser.js';
import { vectorizeTextObject } from '../typography/textVectorizeEngine.js';

export const MODE_3D_OPTIONS = [
  { id: 'extrude', label: 'Extrusão', desc: 'Profundidade 3D reta com faces e laterais' },
  { id: 'bevel', label: 'Chanfro', desc: 'Bordas biseladas / arredondadas em relevo' },
  { id: 'lathe', label: 'Revolução', desc: 'Torno 360° em torno de um eixo' },
  { id: 'inflate', label: 'Inflar', desc: 'Relevo almofadado e abaulado 3D' },
];

export const MATERIAL_3D_OPTIONS = [
  { id: 'solid', label: 'Sólido', desc: 'Acabamento acetinado clássico', swatch: 'linear-gradient(135deg,#A78BFA,#4F46E5)' },
  { id: 'clay', label: 'Argila', desc: 'Fosco suave estilo ícone 3D', swatch: 'linear-gradient(135deg,#FDE68A,#D97757)' },
  { id: 'plastic', label: 'Plástico', desc: 'Brilho intenso e cores vivas', swatch: 'linear-gradient(135deg,#F472B6,#7C3AED)' },
  { id: 'metallic', label: 'Metálico', desc: 'Reflexos e brilho especular', swatch: 'linear-gradient(135deg,#F8FAFC,#475569)' },
  { id: 'glass', label: 'Vidro', desc: 'Translúcido com borda Fresnel', swatch: 'linear-gradient(135deg,rgba(224,242,254,.95),rgba(56,189,248,.35))' },
  { id: 'cel', label: 'Cel-Shaded', desc: 'Sombreamento em faixas cartoon', swatch: 'linear-gradient(135deg,#38BDF8 50%,#0284C7 50%)' },
  { id: 'wireframe', label: 'Wireframe', desc: 'Malha estrutural e arestas', swatch: 'repeating-linear-gradient(45deg,#38BDF8 0 2px,#0F172A 2px 6px)' },
];

export const CAMERA_PRESETS_3D = [
  { id: 'hero', label: '3/4 Clássico', rotX: -24, rotY: 32, rotZ: -4, projection: 'perspective', fov: 42 },
  { id: 'iso', label: 'Isométrico', rotX: -35.26, rotY: 45, rotZ: 0, projection: 'ortho', fov: 40 },
  { id: 'dramatic', label: 'Dramático', rotX: -18, rotY: -38, rotZ: 6, projection: 'perspective', fov: 66 },
  { id: 'top', label: 'Superior', rotX: -66, rotY: 20, rotZ: 0, projection: 'perspective', fov: 38 },
  { id: 'front', label: 'Frontal', rotX: -6, rotY: 12, rotZ: 0, projection: 'perspective', fov: 36 },
  { id: 'side', label: 'Lateral', rotX: -12, rotY: 68, rotZ: 0, projection: 'perspective', fov: 42 },
];

export const STYLE_PRESETS_3D = [
  {
    id: 'extrudeClean',
    label: 'Extrusão Studio',
    patch: {
      mode: 'extrude',
      depth: 76,
      bevelSize: 4,
      material: 'solid',
      sideColorMode: 'auto',
      bevelColorMode: 'auto',
      showEdges: false,
      groundShadow: true,
    },
  },
  {
    id: 'bevelGold',
    label: 'Chanfro Luxo',
    patch: {
      mode: 'bevel',
      depth: 64,
      bevelSize: 12,
      bevelSegments: 3,
      bevelProfile: 'round',
      material: 'metallic',
      baseColorMode: 'object',
      sideColorMode: 'custom',
      customSideColor: '#D97706',
      bevelColorMode: 'custom',
      customBevelColor: '#FDE68A',
      specular: 0.92,
      shininess: 56,
      showEdges: false,
    },
  },
  {
    id: 'chromeMetal',
    label: 'Cromo Metálico',
    patch: {
      mode: 'bevel',
      depth: 68,
      bevelSize: 9,
      bevelSegments: 3,
      bevelProfile: 'straight',
      material: 'metallic',
      baseColorMode: 'custom',
      customBaseColor: '#94A3B8',
      sideColorMode: 'custom',
      customSideColor: '#475569',
      bevelColorMode: 'custom',
      customBevelColor: '#E2E8F0',
      specular: 1.0,
      shininess: 68,
      lightAzimuth: -38,
      lightElevation: 56,
      showEdges: false,
    },
  },
  {
    id: 'glassCrystal',
    label: 'Cristal / Vidro',
    patch: {
      mode: 'bevel',
      depth: 60,
      bevelSize: 8,
      bevelSegments: 2,
      bevelProfile: 'round',
      material: 'glass',
      baseColorMode: 'object',
      sideColorMode: 'auto',
      bevelColorMode: 'auto',
      specular: 0.95,
      shininess: 72,
      showEdges: true,
      edgeColor: '#E0F2FE',
      edgeOpacity: 0.52,
      edgeWidth: 0.8,
    },
  },
  {
    id: 'latheSculpt',
    label: 'Torno 360°',
    patch: {
      mode: 'lathe',
      latheSegments: 26,
      latheAngle: 360,
      latheAxis: 'left',
      material: 'solid',
      rotX: -18,
      rotY: 28,
      rotZ: 0,
      showEdges: false,
    },
  },
  {
    id: 'inflatePop',
    label: 'Inflado 3D',
    patch: {
      mode: 'inflate',
      inflateBulge: 42,
      inflateSteps: 4,
      depth: 24,
      material: 'solid',
      specular: 0.62,
      shininess: 42,
      showEdges: false,
    },
  },
  {
    id: 'celToon',
    label: 'Cel-Shaded',
    patch: {
      mode: 'extrude',
      depth: 68,
      bevelSize: 0,
      material: 'cel',
      showEdges: true,
      edgeColor: '#0F172A',
      edgeOpacity: 0.88,
      edgeWidth: 1.4,
    },
  },
  {
    id: 'clayIcon',
    label: 'Clay Ícone',
    swatch: 'linear-gradient(135deg,#FDE68A,#D97757)',
    patch: {
      mode: 'inflate',
      inflateBulge: 38,
      inflateSteps: 5,
      inflateDoubleSided: false,
      depth: 22,
      material: 'clay',
      ambient: 0.42,
      diffuse: 0.72,
      rimLight: 0.32,
      specular: 0.14,
      showEdges: false,
      groundShadow: true,
      groundShadowOpacity: 0.26,
    },
  },
  {
    id: 'plasticPop',
    label: 'Plástico Pop',
    swatch: 'linear-gradient(135deg,#F472B6,#7C3AED)',
    patch: {
      mode: 'bevel',
      depth: 66,
      bevelSize: 12,
      bevelSegments: 3,
      bevelProfile: 'round',
      material: 'plastic',
      ambient: 0.32,
      diffuse: 0.85,
      specular: 0.96,
      shininess: 60,
      rimLight: 0.35,
      showEdges: false,
      groundShadow: true,
    },
  },
  {
    id: 'wireTech',
    label: 'Wireframe CAD',
    swatch: 'repeating-linear-gradient(45deg,#38BDF8 0 2px,#0F172A 2px 6px)',
    patch: {
      mode: 'bevel',
      depth: 74,
      bevelSize: 8,
      bevelSegments: 2,
      material: 'wireframe',
      showEdges: true,
      edgeColor: '#38BDF8',
      edgeOpacity: 0.92,
      edgeWidth: 1.0,
      groundShadow: false,
    },
  },
];

export const DEFAULT_3D_CONFIG = {
  mode: 'extrude',
  depth: 72,
  taper: 1, // 0.4 .. 1.4 back-face scale for extrude
  bevelSize: 10,
  bevelSegments: 2,
  bevelProfile: 'round', // 'straight' | 'round' | 'concave' | 'stepped'
  latheSegments: 24,
  latheAngle: 360,
  latheAxis: 'left', // 'left' | 'center' | 'right'
  latheOffset: 0,
  inflateBulge: 36,
  inflateSteps: 4,
  inflateDoubleSided: true,
  rotX: -24,
  rotY: 32,
  rotZ: -4,
  projection: 'perspective', // 'perspective' | 'ortho'
  fov: 42,
  material: 'solid', // 'solid' | 'clay' | 'plastic' | 'metallic' | 'glass' | 'cel' | 'wireframe'
  baseColorMode: 'object', // 'object' | 'custom'
  customBaseColor: '#8B5CF6',
  sideColorMode: 'auto', // 'auto' | 'custom'
  customSideColor: '#4F46E5',
  bevelColorMode: 'auto', // 'auto' | 'custom'
  customBevelColor: '#C4B5FD',
  lightAzimuth: -40,
  lightElevation: 52,
  ambient: 0.28,
  diffuse: 0.78,
  specular: 0.48,
  shininess: 32,
  rimLight: 0.24,
  showEdges: false,
  edgeColor: '#E2E8F0',
  edgeOpacity: 0.42,
  edgeWidth: 0.9,
  groundShadow: true,
  groundShadowOpacity: 0.28,
  replaceOriginal: false,
};

export function normalize3dConfig(raw = {}) {
  const s = raw && typeof raw === 'object' ? raw : {};
  const validModes = ['extrude', 'bevel', 'lathe', 'inflate'];
  const validProfiles = ['straight', 'round', 'concave', 'stepped'];
  const validAxes = ['left', 'center', 'right'];
  const validMaterials = ['solid', 'clay', 'plastic', 'metallic', 'glass', 'cel', 'wireframe'];
  const num = (v, min, max, fb) => {
    const n = Number(v);
    return Number.isFinite(n) ? clamp(n, min, max) : fb;
  };
  const hex = (v, fb) => (typeof v === 'string' && /^#[0-9a-f]{3,8}$/i.test(v.trim()) ? v.trim() : fb);
  return {
    mode: validModes.includes(s.mode) ? s.mode : DEFAULT_3D_CONFIG.mode,
    depth: num(s.depth, 4, 420, DEFAULT_3D_CONFIG.depth),
    taper: num(s.taper, 0.4, 1.4, DEFAULT_3D_CONFIG.taper),
    bevelSize: num(s.bevelSize, 0, 48, DEFAULT_3D_CONFIG.bevelSize),
    bevelSegments: Math.round(num(s.bevelSegments, 1, 5, DEFAULT_3D_CONFIG.bevelSegments)),
    bevelProfile: validProfiles.includes(s.bevelProfile) ? s.bevelProfile : DEFAULT_3D_CONFIG.bevelProfile,
    latheSegments: Math.round(num(s.latheSegments, 8, 48, DEFAULT_3D_CONFIG.latheSegments)),
    latheAngle: num(s.latheAngle, 45, 360, DEFAULT_3D_CONFIG.latheAngle),
    latheAxis: validAxes.includes(s.latheAxis) ? s.latheAxis : DEFAULT_3D_CONFIG.latheAxis,
    latheOffset: num(s.latheOffset, 0, 140, DEFAULT_3D_CONFIG.latheOffset),
    inflateBulge: num(s.inflateBulge, 4, 140, DEFAULT_3D_CONFIG.inflateBulge),
    inflateSteps: Math.round(num(s.inflateSteps, 2, 6, DEFAULT_3D_CONFIG.inflateSteps)),
    inflateDoubleSided: typeof s.inflateDoubleSided === 'boolean' ? s.inflateDoubleSided : DEFAULT_3D_CONFIG.inflateDoubleSided,
    rotX: num(s.rotX, -180, 180, DEFAULT_3D_CONFIG.rotX),
    rotY: num(s.rotY, -180, 180, DEFAULT_3D_CONFIG.rotY),
    rotZ: num(s.rotZ, -180, 180, DEFAULT_3D_CONFIG.rotZ),
    projection: s.projection === 'ortho' ? 'ortho' : 'perspective',
    fov: num(s.fov, 18, 95, DEFAULT_3D_CONFIG.fov),
    material: validMaterials.includes(s.material) ? s.material : DEFAULT_3D_CONFIG.material,
    baseColorMode: s.baseColorMode === 'custom' ? 'custom' : 'object',
    customBaseColor: hex(s.customBaseColor, DEFAULT_3D_CONFIG.customBaseColor),
    sideColorMode: s.sideColorMode === 'custom' ? 'custom' : 'auto',
    customSideColor: hex(s.customSideColor, DEFAULT_3D_CONFIG.customSideColor),
    bevelColorMode: s.bevelColorMode === 'custom' ? 'custom' : 'auto',
    customBevelColor: hex(s.customBevelColor, DEFAULT_3D_CONFIG.customBevelColor),
    lightAzimuth: num(s.lightAzimuth, -180, 180, DEFAULT_3D_CONFIG.lightAzimuth),
    lightElevation: num(s.lightElevation, 5, 88, DEFAULT_3D_CONFIG.lightElevation),
    ambient: num(s.ambient, 0.05, 0.85, DEFAULT_3D_CONFIG.ambient),
    diffuse: num(s.diffuse, 0.05, 1.3, DEFAULT_3D_CONFIG.diffuse),
    specular: num(s.specular, 0, 1.3, DEFAULT_3D_CONFIG.specular),
    shininess: num(s.shininess, 4, 96, DEFAULT_3D_CONFIG.shininess),
    rimLight: num(s.rimLight, 0, 1, DEFAULT_3D_CONFIG.rimLight),
    showEdges: typeof s.showEdges === 'boolean' ? s.showEdges : DEFAULT_3D_CONFIG.showEdges,
    edgeColor: hex(s.edgeColor, DEFAULT_3D_CONFIG.edgeColor),
    edgeOpacity: num(s.edgeOpacity, 0.04, 1, DEFAULT_3D_CONFIG.edgeOpacity),
    edgeWidth: num(s.edgeWidth, 0.3, 4, DEFAULT_3D_CONFIG.edgeWidth),
    groundShadow: typeof s.groundShadow === 'boolean' ? s.groundShadow : DEFAULT_3D_CONFIG.groundShadow,
    groundShadowOpacity: num(s.groundShadowOpacity, 0, 0.7, DEFAULT_3D_CONFIG.groundShadowOpacity),
    replaceOriginal: Boolean(s.replaceOriginal),
  };
}

// ---------- Color Utilities ----------
export function parseColorHex(hex, fallback = '#8B5CF6') {
  const clean = String(hex || fallback).trim().replace('#', '');
  if (/^[0-9a-f]{3}$/i.test(clean)) {
    return {
      r: parseInt(clean[0] + clean[0], 16),
      g: parseInt(clean[1] + clean[1], 16),
      b: parseInt(clean[2] + clean[2], 16),
    };
  }
  if (/^[0-9a-f]{6,8}$/i.test(clean)) {
    return {
      r: parseInt(clean.slice(0, 2), 16),
      g: parseInt(clean.slice(2, 4), 16),
      b: parseInt(clean.slice(4, 6), 16),
    };
  }
  if (hex !== fallback) return parseColorHex(fallback, '#8B5CF6');
  return { r: 139, g: 92, b: 246 };
}

export function rgbToHexColor(r, g, b) {
  const c = (n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
  return `#${c(r)}${c(g)}${c(b)}`;
}

function adjustRgb(rgb, factor, add = 0) {
  return {
    r: clamp(rgb.r * factor + add, 0, 255),
    g: clamp(rgb.g * factor + add, 0, 255),
    b: clamp(rgb.b * factor + add, 0, 255),
  };
}

function extractObjectPrimaryColor(obj) {
  if (!obj) return '#8B5CF6';
  const f = obj.fill;
  if (f) {
    if (f.type === 'solid' && f.color) return f.color;
    if ((f.type === 'linear' || f.type === 'radial') && f.gradientStops?.length) {
      return f.gradientStops[0].color || '#8B5CF6';
    }
    if (f.type === 'pattern' && f.patternColor) return f.patternColor;
  }
  if (obj.stroke?.width > 0 && obj.stroke?.color) return obj.stroke.color;
  if (obj.text?.color) return obj.text.color;
  return '#8B5CF6';
}

// ---------- 2D Polygon Helpers ----------
function signedArea2D(pts) {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const p0 = pts[i];
    const p1 = pts[(i + 1) % pts.length];
    a += p0.x * p1.y - p1.x * p0.y;
  }
  return a * 0.5;
}

function dedupePolygon2D(pts, eps = 0.25) {
  if (!pts || pts.length === 0) return [];
  const out = [];
  for (const p of pts) {
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
    const prev = out[out.length - 1];
    if (!prev || Math.hypot(p.x - prev.x, p.y - prev.y) > eps) {
      out.push({ x: p.x, y: p.y });
    }
  }
  while (out.length > 2 && Math.hypot(out[0].x - out[out.length - 1].x, out[0].y - out[out.length - 1].y) <= eps) {
    out.pop();
  }
  return out;
}

function ensureCCW2D(pts) {
  return signedArea2D(pts) < 0 ? [...pts].reverse() : [...pts];
}

function ensureCW2D(pts) {
  return signedArea2D(pts) > 0 ? [...pts].reverse() : [...pts];
}

function buildCapsuleFromOpenPolyline(pts, halfWidth = 4) {
  if (!pts || pts.length < 2) return [];
  const left = [];
  const right = [];
  for (let i = 0; i < pts.length; i++) {
    const prev = pts[Math.max(0, i - 1)];
    const next = pts[Math.min(pts.length - 1, i + 1)];
    let dx = next.x - prev.x;
    let dy = next.y - prev.y;
    const len = Math.hypot(dx, dy) || 1;
    dx /= len;
    dy /= len;
    const nx = -dy;
    const ny = dx;
    left.push({ x: pts[i].x + nx * halfWidth, y: pts[i].y + ny * halfWidth });
    right.push({ x: pts[i].x - nx * halfWidth, y: pts[i].y - ny * halfWidth });
  }
  return dedupePolygon2D([...left, ...right.reverse()], 0.2);
}

/**
 * Checks if an object can be converted into 3D.
 */
export function canObjectBeConverted3d(obj) {
  if (!obj || obj.visible === false) return false;
  if (obj.kind === 'shape' || obj.kind === 'path' || obj.kind === 'text' || obj.kind === 'group') return true;
  return false;
}

/**
 * Builds fallback blocky vector contours for a text object if async font outlines are unavailable.
 */
function buildFallbackTextRectContours(obj, worldMatrix) {
  const tr = obj.transform || { width: 200, height: 60 };
  const w = Math.max(20, tr.width || 200);
  const h = Math.max(16, tr.height || 60);
  const pts = [
    { x: 0, y: 0 },
    { x: w, y: 0 },
    { x: w, y: h },
    { x: 0, y: h },
  ].map((p) => matApplyPoint(worldMatrix, p));
  return [{ outer: ensureCCW2D(pts), holes: [], baseColor: extractObjectPrimaryColor(obj), name: obj.name || 'Texto' }];
}

/**
 * Classifies an array of world-space rings into outer contours with nested inner holes.
 */
function nestRingsIntoShapes(rings, baseColor, name) {
  const valid = rings
    .map((r) => dedupePolygon2D(r, 0.25))
    .filter((r) => r.length >= 3 && Math.abs(signedArea2D(r)) > 1.0);
  if (valid.length === 0) return [];

  // Sort largest area first
  const items = valid
    .map((pts) => ({ pts, area: Math.abs(signedArea2D(pts)), depth: 0, parentIdx: -1 }))
    .sort((a, b) => b.area - a.area);

  for (let i = 0; i < items.length; i++) {
    const probe = items[i].pts[0];
    let depth = 0;
    let parentIdx = -1;
    for (let j = 0; j < items.length; j++) {
      if (i === j || items[j].area <= items[i].area) continue;
      if (pointInPolygon(probe, items[j].pts)) {
        depth++;
        parentIdx = j; // smallest enclosing parent because sorted largest->smallest
      }
    }
    items[i].depth = depth;
    items[i].parentIdx = parentIdx;
  }

  const shapeMap = new Map();
  items.forEach((it, idx) => {
    if (it.depth % 2 === 0) {
      shapeMap.set(idx, {
        outer: ensureCCW2D(it.pts),
        holes: [],
        baseColor,
        name,
      });
    }
  });
  items.forEach((it, idx) => {
    if (it.depth % 2 === 1) {
      const target = shapeMap.get(it.parentIdx);
      if (target) {
        target.holes.push(ensureCW2D(it.pts));
      } else {
        // Orphan odd ring: treat as solid shape
        shapeMap.set(idx, {
          outer: ensureCCW2D(it.pts),
          holes: [],
          baseColor,
          name,
        });
      }
    }
  });

  return Array.from(shapeMap.values());
}

/**
 * Extracts world-space 2D vector contours from any selection of shapes, paths, groups, or text.
 */
export async function extract2dSceneFor3d(doc, objectIds = []) {
  const shapes = [];
  const sourceNames = [];
  const validIds = Array.from(new Set(objectIds || [])).filter((id) => Boolean(doc?.objects?.[id]));

  async function processNode(obj, parentMatrix, parentOffsetX, parentOffsetY) {
    if (!obj || obj.visible === false || obj.kind === 'light') return;
    const localMat = buildObjectAffineMatrix(obj, parentOffsetX, parentOffsetY);
    const worldMat = matMultiply(parentMatrix, localMat);

    if (obj.kind === 'group') {
      const gx = obj.transform?.x || 0;
      const gy = obj.transform?.y || 0;
      const startIdx = obj.hasClipMask || obj.hasOpacityMask ? 1 : 0;
      const childIds = obj.childIds || [];
      for (let i = startIdx; i < childIds.length; i++) {
        const child = doc.objects[childIds[i]];
        if (child) {
          await processNode(child, worldMat, gx, gy);
        }
      }
      return;
    }

    if (obj.kind === 'text') {
      let handled = false;
      try {
        const vec = await vectorizeTextObject(doc, obj, { groupMode: 'by-char' });
        if (vec?.ok && vec.objects?.length) {
          for (const vo of vec.objects) {
            if (vo.kind !== 'path') continue;
            const subpaths = getResolvedSubpaths(vo);
            const vMat = matMultiply(parentMatrix, buildObjectAffineMatrix(vo, parentOffsetX, parentOffsetY));
            const rings = [];
            for (const sp of subpaths) {
              if (!sp.anchors || sp.anchors.length < 3) continue;
              const sampled = samplePathPoints(sp.anchors, true, 8);
              rings.push(sampled.map((p) => matApplyPoint(vMat, p)));
            }
            const col = extractObjectPrimaryColor(vo);
            shapes.push(...nestRingsIntoShapes(rings, col, vo.name || obj.name || 'Texto'));
          }
          handled = true;
        }
      } catch {
        handled = false;
      }
      if (!handled) {
        shapes.push(...buildFallbackTextRectContours(obj, worldMat));
      }
      return;
    }

    const color = extractObjectPrimaryColor(obj);
    const rings = [];

    if (obj.kind === 'shape') {
      const res = shapeToAnchors(obj);
      if (res?.anchors?.length >= 2) {
        const sampled = samplePathPoints(res.anchors, Boolean(res.closed), 12);
        const worldPts = sampled.map((p) => matApplyPoint(worldMat, p));
        if (!res.closed || worldPts.length < 3) {
          const halfW = Math.max(2, (obj.stroke?.width || 6) * 0.5);
          const cap = buildCapsuleFromOpenPolyline(worldPts, halfW);
          if (cap.length >= 3) rings.push(cap);
        } else {
          rings.push(worldPts);
        }
      }
    } else if (obj.kind === 'path') {
      const subpaths = getResolvedSubpaths(obj);
      for (const sp of subpaths) {
        if (!sp.anchors || sp.anchors.length < 2) continue;
        const closed = Boolean(sp.closed) && sp.anchors.length >= 3;
        const sampled = samplePathPoints(sp.anchors, closed, 10);
        const worldPts = sampled.map((p) => matApplyPoint(worldMat, p));
        if (!closed) {
          // Open path with >=3 points could either close directly if stroke thin or expand to ribbon
          const sw = Math.max(2, (obj.stroke?.width || 6) * 0.5);
          const cap = worldPts.length >= 3 && obj.fill?.type && obj.fill.type !== 'none'
            ? worldPts
            : buildCapsuleFromOpenPolyline(worldPts, sw);
          if (cap.length >= 3) rings.push(cap);
        } else {
          rings.push(worldPts);
        }
      }
    }

    if (rings.length > 0) {
      shapes.push(...nestRingsIntoShapes(rings, color, obj.name || 'Objeto'));
    }
  }

  for (const id of validIds) {
    const obj = doc.objects[id];
    if (!obj) continue;
    sourceNames.push(obj.name || 'Objeto');
    await processNode(obj, matIdentity(), 0, 0);
  }

  if (shapes.length === 0) {
    return { ok: false, shapes: [], bounds: null, center: { x: 0, y: 0 }, label: 'Objeto 3D' };
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const sh of shapes) {
    for (const p of sh.outer) {
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    }
  }
  const cx = (minX + maxX) * 0.5;
  const cy = (minY + maxY) * 0.5;
  const width = Math.max(4, maxX - minX);
  const height = Math.max(4, maxY - minY);

  // Center local polygons around (0, 0) for crisp 3D rotation around object pivot
  const centeredShapes = shapes.map((sh) => ({
    ...sh,
    outer: sh.outer.map((p) => ({ x: p.x - cx, y: p.y - cy })),
    holes: sh.holes.map((h) => h.map((p) => ({ x: p.x - cx, y: p.y - cy }))),
  }));

  const baseName = sourceNames.length === 1 ? sourceNames[0] : `${sourceNames[0]} +${sourceNames.length - 1}`;
  return {
    ok: true,
    shapes: centeredShapes,
    bounds: { minX, minY, maxX, maxY, width, height },
    center: { x: cx, y: cy },
    label: `${baseName} 3D`,
  };
}

// ---------- Ear-Clipping Triangulation With Hole Bridging ----------
function cross2D(o, a, b) {
  return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
}

function pointInTriangle2D(p, a, b, c) {
  const c1 = cross2D(a, b, p);
  const c2 = cross2D(b, c, p);
  const c3 = cross2D(c, a, p);
  return c1 >= -1e-6 && c2 >= -1e-6 && c3 >= -1e-6;
}

function mergeHolesIntoOuter2D(outerCCW, holesCW) {
  if (!holesCW || holesCW.length === 0) return [...outerCCW];
  let poly = [...outerCCW];

  // Sort holes by rightmost X descending so each bridge touches cleanly without crossing later holes
  const holeInfos = holesCW
    .map((h) => {
      let maxIdx = 0;
      for (let i = 1; i < h.length; i++) {
        if (h[i].x > h[maxIdx].x) maxIdx = i;
      }
      return { ring: h, maxIdx, maxX: h[maxIdx].x };
    })
    .sort((a, b) => b.maxX - a.maxX);

  for (const hInfo of holeInfos) {
    const hole = hInfo.ring;
    const hIdx = hInfo.maxIdx;
    const M = hole[hIdx];

    // Cast +X ray from M to find closest intersection with edges of poly
    let bestT = Infinity;
    let bestI = -1;
    let Ipt = null;
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i];
      const b = poly[(i + 1) % poly.length];
      if ((a.y <= M.y && b.y > M.y) || (b.y <= M.y && a.y > M.y)) {
        const t = (M.y - a.y) / (b.y - a.y);
        const ix = a.x + t * (b.x - a.x);
        if (ix >= M.x - 1e-6 && ix - M.x < bestT) {
          bestT = ix - M.x;
          bestI = i;
          Ipt = { x: ix, y: M.y };
        }
      }
    }
    if (bestI < 0 || !Ipt) continue;

    const a = poly[bestI];
    const b = poly[(bestI + 1) % poly.length];
    let pIdx = a.x >= b.x ? bestI : (bestI + 1) % poly.length;
    const P = poly[pIdx];

    // Check if any reflex vertex inside triangle (M, Ipt, P) is closer in angle
    let minAngle = Infinity;
    const dirRef = Math.atan2(P.y - M.y, P.x - M.x);
    let bestReflexIdx = pIdx;
    for (let k = 0; k < poly.length; k++) {
      if (k === pIdx) continue;
      const V = poly[k];
      if (V.x < M.x - 1e-6) continue;
      const inTri =
        signedArea2D([M, Ipt, P]) >= 0
          ? pointInTriangle2D(V, M, Ipt, P)
          : pointInTriangle2D(V, M, P, Ipt);
      if (inTri) {
        const ang = Math.abs(Math.atan2(V.y - M.y, V.x - M.x));
        if (ang < minAngle || (Math.abs(ang - minAngle) < 1e-5 && V.x < poly[bestReflexIdx].x)) {
          minAngle = ang;
          bestReflexIdx = k;
        }
      }
    }
    if (minAngle < Infinity && Math.abs(dirRef) > 1e-4) {
      pIdx = bestReflexIdx;
    }

    // Splice hole ring into poly at pIdx
    const reorderedHole = [];
    for (let k = 0; k < hole.length; k++) {
      reorderedHole.push(hole[(hIdx + k) % hole.length]);
    }
    const bridgeTarget = { x: poly[pIdx].x, y: poly[pIdx].y };
    const bridgeStart = { x: M.x, y: M.y };
    poly = [
      ...poly.slice(0, pIdx + 1),
      ...reorderedHole,
      bridgeStart,
      bridgeTarget,
      ...poly.slice(pIdx + 1),
    ];
  }

  return poly;
}

export function triangulatePolygonWithHoles(outer, holes = []) {
  const outerCCW = ensureCCW2D(outer);
  const holesCW = holes.map((h) => ensureCW2D(h));
  const merged = mergeHolesIntoOuter2D(outerCCW, holesCW);
  if (merged.length < 3) return [];

  const indices = merged.map((_, i) => i);
  const triangles = [];
  let guard = 0;
  const maxGuard = merged.length * merged.length + 256;

  while (indices.length > 3 && guard < maxGuard) {
    guard++;
    let earFound = false;
    const n = indices.length;
    for (let i = 0; i < n; i++) {
      const iPrev = indices[(i - 1 + n) % n];
      const iCurr = indices[i];
      const iNext = indices[(i + 1) % n];
      const A = merged[iPrev];
      const B = merged[iCurr];
      const C = merged[iNext];
      if (cross2D(A, B, C) <= 1e-6) continue;

      let containsOther = false;
      for (let j = 0; j < n; j++) {
        const idx = indices[j];
        if (idx === iPrev || idx === iCurr || idx === iNext) continue;
        const P = merged[idx];
        // Skip duplicate bridge vertices at exact same coordinates
        if (
          (Math.abs(P.x - A.x) < 1e-5 && Math.abs(P.y - A.y) < 1e-5) ||
          (Math.abs(P.x - B.x) < 1e-5 && Math.abs(P.y - B.y) < 1e-5) ||
          (Math.abs(P.x - C.x) < 1e-5 && Math.abs(P.y - C.y) < 1e-5)
        ) {
          continue;
        }
        if (pointInTriangle2D(P, A, B, C)) {
          containsOther = true;
          break;
        }
      }
      if (!containsOther) {
        triangles.push([A, B, C]);
        indices.splice(i, 1);
        earFound = true;
        break;
      }
    }
    if (!earFound) break;
  }

  if (indices.length === 3) {
    triangles.push([merged[indices[0]], merged[indices[1]], merged[indices[2]]]);
  }
  return triangles;
}

/**
 * Computes an inset/outset ring for a CCW/CW 2D polygon using inward/outward mitered normals.
 */
function offsetPolygon2D(pts, delta) {
  const n = pts.length;
  if (n < 3 || Math.abs(delta) < 1e-4) return pts.map((p) => ({ x: p.x, y: p.y }));
  const isCCW = signedArea2D(pts) >= 0;
  const sign = isCCW ? 1 : -1;
  const res = [];
  for (let i = 0; i < n; i++) {
    const p0 = pts[(i - 1 + n) % n];
    const p1 = pts[i];
    const p2 = pts[(i + 1) % n];
    let dx1 = p1.x - p0.x;
    let dy1 = p1.y - p0.y;
    const l1 = Math.hypot(dx1, dy1) || 1;
    dx1 /= l1;
    dy1 /= l1;

    let dx2 = p2.x - p1.x;
    let dy2 = p2.y - p1.y;
    const l2 = Math.hypot(dx2, dy2) || 1;
    dx2 /= l2;
    dy2 /= l2;

    // Inward normal for CCW is (-dy, dx)
    const n1x = -dy1 * sign;
    const n1y = dx1 * sign;
    const n2x = -dy2 * sign;
    const n2y = dx2 * sign;

    let bx = n1x + n2x;
    let by = n1y + n2y;
    const bl = Math.hypot(bx, by);
    if (bl < 1e-4) {
      res.push({ x: p1.x + n1x * delta, y: p1.y + n1y * delta });
    } else {
      bx /= bl;
      by /= bl;
      const denom = Math.max(0.35, bx * n1x + by * n1y);
      const miter = clamp(delta / denom, -Math.abs(delta) * 2.2, Math.abs(delta) * 2.2);
      res.push({ x: p1.x + bx * miter, y: p1.y + by * miter });
    }
  }
  return res;
}

/**
 * Safe inset/outset that prevents polygon inversion or bowtie collapse on tight shapes/text.
 */
function safeOffsetPolygon2D(pts, delta) {
  const n = pts.length;
  if (n < 3 || Math.abs(delta) < 1e-4) return pts.map((p) => ({ x: p.x, y: p.y }));
  const origArea = signedArea2D(pts);
  const origAbs = Math.abs(origArea);
  if (origAbs < 1e-3) return pts.map((p) => ({ x: p.x, y: p.y }));
  const offset = offsetPolygon2D(pts, delta);
  const newArea = signedArea2D(offset);
  // If inward offset flipped orientation or collapsed too hard, fall back to gentle centroid scaling
  if (origArea * newArea <= 0 || (delta > 0 && Math.abs(newArea) < origAbs * 0.08)) {
    let cx = 0;
    let cy = 0;
    for (const p of pts) {
      cx += p.x;
      cy += p.y;
    }
    cx /= n;
    cy /= n;
    const minDim = Math.max(4, Math.sqrt(origAbs));
    const scale = delta > 0 ? clamp(1 - (delta * 1.4) / minDim, 0.28, 0.96) : clamp(1 + (-delta * 1.4) / minDim, 1.04, 1.5);
    return pts.map((p) => ({
      x: cx + (p.x - cx) * scale,
      y: cy + (p.y - cy) * scale,
    }));
  }
  return offset;
}

function scaleRingAround2D(pts, factor, cx, cy) {
  if (Math.abs(factor - 1) < 1e-4) return pts.map((p) => ({ x: p.x, y: p.y }));
  return pts.map((p) => ({
    x: cx + (p.x - cx) * factor,
    y: cy + (p.y - cy) * factor,
  }));
}

// ---------- 3D Vector & Matrix Math ----------
function sub3(a, b) {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

function cross3(a, b) {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

function dot3(a, b) {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

function norm3(v) {
  const l = Math.hypot(v.x, v.y, v.z) || 1;
  return { x: v.x / l, y: v.y / l, z: v.z / l };
}

export function buildRotationMatrix3D(rotXDeg, rotYDeg, rotZDeg) {
  const rx = (rotXDeg * Math.PI) / 180;
  const ry = (rotYDeg * Math.PI) / 180;
  const rz = (rotZDeg * Math.PI) / 180;
  const cx = Math.cos(rx), sx = Math.sin(rx);
  const cy = Math.cos(ry), sy = Math.sin(ry);
  const cz = Math.cos(rz), sz = Math.sin(rz);

  // Combined rotation: Rz * Rx * Ry
  return [
    cz * cy - sz * sx * sy, -sz * cx, cz * sy + sz * sx * cy,
    sz * cy + cz * sx * sy, cz * cx, sz * sy - cz * sx * cy,
    -cx * sy, sx, cx * cy,
  ];
}

function applyMat3(m, p) {
  return {
    x: m[0] * p.x + m[1] * p.y + m[2] * p.z,
    y: m[3] * p.x + m[4] * p.y + m[5] * p.z,
    z: m[6] * p.x + m[7] * p.y + m[8] * p.z,
  };
}

// ---------- Mesh Builders (Pure JS) ----------
function makeQuadFace(p0, p1, p2, p3, zone, baseColor, silhouette = false) {
  return {
    pts: [p0, p1, p2, p3],
    zone, // 'front' | 'back' | 'side' | 'bevel'
    baseColor,
    silhouette,
  };
}

function makeTriFace(p0, p1, p2, zone, baseColor, silhouette = false) {
  return {
    pts: [p0, p1, p2],
    zone,
    baseColor,
    silhouette,
  };
}

function buildExtrudeMeshForShape(shape, cfg) {
  const faces = [];
  const edges = [];
  const halfD = cfg.depth * 0.5;
  const col = shape.baseColor;
  const taper = clamp(cfg.taper ?? 1, 0.4, 1.4);

  // Compute shape centroid for symmetrical taper scaling
  let cx = 0;
  let cy = 0;
  for (const p of shape.outer) {
    cx += p.x;
    cy += p.y;
  }
  cx /= Math.max(1, shape.outer.length);
  cy /= Math.max(1, shape.outer.length);

  const frontOuter = shape.outer;
  const frontHoles = shape.holes;
  const backOuter = scaleRingAround2D(shape.outer, taper, cx, cy);
  const backHoles = shape.holes.map((h) => scaleRingAround2D(h, taper, cx, cy));
  const frontRings = [frontOuter, ...frontHoles];
  const backRings = [backOuter, ...backHoles];

  // Front cap (+Z) & Back cap (-Z)
  const capTris = triangulatePolygonWithHoles(frontOuter, frontHoles);
  for (const [a, b, c] of capTris) {
    faces.push(makeTriFace(
      { x: a.x, y: a.y, z: halfD },
      { x: b.x, y: b.y, z: halfD },
      { x: c.x, y: c.y, z: halfD },
      'front',
      col
    ));
    faces.push(makeTriFace(
      { x: cx + (a.x - cx) * taper, y: cy + (a.y - cy) * taper, z: -halfD },
      { x: cx + (c.x - cx) * taper, y: cy + (c.y - cy) * taper, z: -halfD },
      { x: cx + (b.x - cx) * taper, y: cy + (b.y - cy) * taper, z: -halfD },
      'back',
      col
    ));
  }

  // Side walls & contour edges
  for (let rIdx = 0; rIdx < frontRings.length; rIdx++) {
    const fRing = frontRings[rIdx];
    const bRing = backRings[rIdx];
    const n = fRing.length;
    for (let i = 0; i < n; i++) {
      const nextI = (i + 1) % n;
      const pf0 = fRing[i];
      const pf1 = fRing[nextI];
      const pb0 = bRing[i];
      const pb1 = bRing[nextI];
      const f0 = { x: pf0.x, y: pf0.y, z: halfD };
      const f1 = { x: pf1.x, y: pf1.y, z: halfD };
      const b1 = { x: pb1.x, y: pb1.y, z: -halfD };
      const b0 = { x: pb0.x, y: pb0.y, z: -halfD };
      const faceIdx = faces.length;
      faces.push(makeQuadFace(f0, b0, b1, f1, 'side', col, true));
      edges.push([f0, f1, faceIdx, 'front'], [b0, b1, faceIdx, 'back']);
      const pPrev = fRing[(i - 1 + n) % n];
      const ax = pf0.x - pPrev.x;
      const ay = pf0.y - pPrev.y;
      const bx = pf1.x - pf0.x;
      const by = pf1.y - pf0.y;
      const dot = (ax * bx + ay * by) / ((Math.hypot(ax, ay) || 1) * (Math.hypot(bx, by) || 1));
      if (dot < 0.86) {
        edges.push([f0, b0, faceIdx, 'side']);
      }
    }
  }

  return { faces, edges };
}

function buildBevelMeshForShape(shape, cfg, sizeHint) {
  const faces = [];
  const edges = [];
  const col = shape.baseColor;
  const maxSafeBevel = Math.max(1, sizeHint * 0.24);
  const bev = clamp(cfg.bevelSize, 0.5, maxSafeBevel);
  const steps = Math.max(1, cfg.bevelSegments);
  const halfD = Math.max(bev + 2, cfg.depth * 0.5);
  const innerZ = Math.max(1, halfD - bev);

  // Build bevel profile curve (u from 0 = cap edge to 1 = outer rim)
  const buildRingSteps = (ring) => {
    const levels = [];
    if (cfg.bevelProfile === 'stepped') {
      const stepCount = Math.max(2, steps);
      for (let s = 0; s <= stepCount; s++) {
        const t = s / stepCount;
        const inset = bev * (1 - t);
        const z = innerZ + bev * (1 - t);
        if (s > 0) {
          levels.push({ pts: safeOffsetPolygon2D(ring, bev * (1 - (s - 1) / stepCount)), z });
        }
        levels.push({ pts: safeOffsetPolygon2D(ring, inset), z });
      }
      return levels;
    }
    for (let s = 0; s <= steps; s++) {
      const t = s / steps; // 0 = innermost cap face, 1 = outermost wall
      let insetFactor;
      let zFactor;
      if (cfg.bevelProfile === 'straight') {
        insetFactor = 1 - t;
        zFactor = 1 - t;
      } else if (cfg.bevelProfile === 'concave') {
        insetFactor = Math.cos(t * Math.PI * 0.5);
        zFactor = 1 - Math.sin(t * Math.PI * 0.5);
      } else {
        // round quarter-circle profile
        insetFactor = 1 - Math.sin(t * Math.PI * 0.5);
        zFactor = Math.cos(t * Math.PI * 0.5);
      }
      const pts = safeOffsetPolygon2D(ring, bev * insetFactor);
      const z = innerZ + bev * zFactor;
      levels.push({ pts, z });
    }
    return levels;
  };

  const outerLevels = buildRingSteps(shape.outer);
  const holeLevelsList = shape.holes.map((h) => buildRingSteps(h));

  // Front & Back inset caps (at level 0)
  const capOuter = outerLevels[0].pts;
  const capHoles = holeLevelsList.map((hl) => hl[0].pts);
  const capZ = outerLevels[0].z;
  const capTris = triangulatePolygonWithHoles(capOuter, capHoles);
  for (const [a, b, c] of capTris) {
    faces.push(makeTriFace(
      { x: a.x, y: a.y, z: capZ },
      { x: b.x, y: b.y, z: capZ },
      { x: c.x, y: c.y, z: capZ },
      'front',
      col
    ));
    faces.push(makeTriFace(
      { x: a.x, y: a.y, z: -capZ },
      { x: c.x, y: c.y, z: -capZ },
      { x: b.x, y: b.y, z: -capZ },
      'back',
      col
    ));
  }

  // Bevel strips + middle wall for outer & each hole
  const allRingLevels = [outerLevels, ...holeLevelsList];
  for (const levels of allRingLevels) {
    const n = levels[0].pts.length;
    for (let s = 0; s < levels.length - 1; s++) {
      const lA = levels[s];
      const lB = levels[s + 1];
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        const a0 = { x: lA.pts[i].x, y: lA.pts[i].y, z: lA.z };
        const a1 = { x: lA.pts[j].x, y: lA.pts[j].y, z: lA.z };
        const b1 = { x: lB.pts[j].x, y: lB.pts[j].y, z: lB.z };
        const b0 = { x: lB.pts[i].x, y: lB.pts[i].y, z: lB.z };
        faces.push(makeQuadFace(a0, b0, b1, a1, 'bevel', col));

        const ma0 = { x: lA.pts[i].x, y: lA.pts[i].y, z: -lA.z };
        const ma1 = { x: lA.pts[j].x, y: lA.pts[j].y, z: -lA.z };
        const mb1 = { x: lB.pts[j].x, y: lB.pts[j].y, z: -lB.z };
        const mb0 = { x: lB.pts[i].x, y: lB.pts[i].y, z: -lB.z };
        faces.push(makeQuadFace(ma0, ma1, mb1, mb0, 'bevel', col));
      }
    }

    const rim = levels[levels.length - 1];
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const f0 = { x: rim.pts[i].x, y: rim.pts[i].y, z: rim.z };
      const f1 = { x: rim.pts[j].x, y: rim.pts[j].y, z: rim.z };
      const b1 = { x: rim.pts[j].x, y: rim.pts[j].y, z: -rim.z };
      const b0 = { x: rim.pts[i].x, y: rim.pts[i].y, z: -rim.z };
      const faceIdx = faces.length;
      faces.push(makeQuadFace(f0, b0, b1, f1, 'side', col, true));
      edges.push(
        [{ x: levels[0].pts[i].x, y: levels[0].pts[i].y, z: levels[0].z }, { x: levels[0].pts[j].x, y: levels[0].pts[j].y, z: levels[0].z }, faceIdx, 'front'],
        [f0, f1, faceIdx, 'side'],
        [b0, b1, faceIdx, 'back']
      );
    }
  }

  return { faces, edges };
}

function buildLatheMeshForShape(shape, cfg, bounds) {
  const faces = [];
  const edges = [];
  const col = shape.baseColor;
  const segs = Math.max(8, cfg.latheSegments);
  const totalRad = (clamp(cfg.latheAngle, 45, 360) * Math.PI) / 180;
  const isFullCircle = cfg.latheAngle >= 359.5;
  const halfW = (bounds?.width || 100) * 0.5;
  const offset = clamp(cfg.latheOffset || 0, 0, 140);
  const axisX =
    cfg.latheAxis === 'left'
      ? -halfW - offset
      : cfg.latheAxis === 'right'
      ? halfW + offset
      : 0;

  const rings = [shape.outer, ...shape.holes];
  for (const ring of rings) {
    const profile = ring.map((p) => {
      const rawR = cfg.latheAxis === 'right' ? axisX - p.x : p.x - axisX;
      // Prevent inverted negative radius crossing through center axis unless full offset
      const r = cfg.latheAxis === 'center' ? rawR : Math.max(0.25, rawR);
      return { r, y: p.y };
    });

    const revRings = [];
    const ringCount = isFullCircle ? segs : segs + 1;
    for (let s = 0; s < ringCount; s++) {
      const theta = (s / segs) * totalRad;
      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta);
      revRings.push(
        profile.map((pr) => ({
          x: pr.r * cosT,
          y: pr.y,
          z: pr.r * sinT,
        }))
      );
    }

    const m = profile.length;
    for (let s = 0; s < segs; s++) {
      const rA = revRings[s];
      const rB = revRings[(s + 1) % revRings.length];
      for (let i = 0; i < m; i++) {
        const j = (i + 1) % m;
        const p0 = rA[i];
        const p1 = rA[j];
        const p2 = rB[j];
        const p3 = rB[i];
        if (
          Math.hypot(p0.x - p3.x, p0.y - p3.y, p0.z - p3.z) < 0.05 &&
          Math.hypot(p1.x - p2.x, p1.y - p2.y, p1.z - p2.z) < 0.05
        ) {
          continue;
        }
        const f = makeQuadFace(p0, p3, p2, p1, 'side', col);
        f.twoSided = true; // Lathe profiles may have arbitrary winding; shade visible side reliably
        faces.push(f);
      }
      if (s % Math.max(1, Math.floor(segs / 8)) === 0) {
        const faceIdx = Math.max(0, faces.length - 1);
        for (let i = 0; i < m; i++) {
          edges.push([rA[i], rA[(i + 1) % m], faceIdx, 'side']);
        }
      }
    }

    if (!isFullCircle) {
      const startTris = triangulatePolygonWithHoles(shape.outer, shape.holes);
      const cosEnd = Math.cos(totalRad);
      const sinEnd = Math.sin(totalRad);
      for (const [a, b, c] of startTris) {
        const ra = cfg.latheAxis === 'right' ? Math.max(0.25, axisX - a.x) : cfg.latheAxis === 'left' ? Math.max(0.25, a.x - axisX) : a.x - axisX;
        const rb = cfg.latheAxis === 'right' ? Math.max(0.25, axisX - b.x) : cfg.latheAxis === 'left' ? Math.max(0.25, b.x - axisX) : b.x - axisX;
        const rc = cfg.latheAxis === 'right' ? Math.max(0.25, axisX - c.x) : cfg.latheAxis === 'left' ? Math.max(0.25, c.x - axisX) : c.x - axisX;
        const fStart = makeTriFace(
          { x: ra, y: a.y, z: 0 },
          { x: rc, y: c.y, z: 0 },
          { x: rb, y: b.y, z: 0 },
          'front',
          col
        );
        fStart.twoSided = true;
        faces.push(fStart);
        const fEnd = makeTriFace(
          { x: ra * cosEnd, y: a.y, z: ra * sinEnd },
          { x: rb * cosEnd, y: b.y, z: rb * sinEnd },
          { x: rc * cosEnd, y: c.y, z: rc * sinEnd },
          'back',
          col
        );
        fEnd.twoSided = true;
        faces.push(fEnd);
      }
    }
  }

  return { faces, edges };
}

function buildInflateMeshForShape(shape, cfg, sizeHint) {
  const faces = [];
  const edges = [];
  const col = shape.baseColor;
  const steps = Math.max(2, cfg.inflateSteps);
  const bulge = clamp(cfg.inflateBulge, 4, sizeHint * 0.65);
  const halfRim = Math.max(1, cfg.depth * 0.14);
  const maxInset = clamp(sizeHint * 0.24, 4, 44);
  const doubleSided = cfg.inflateDoubleSided !== false;

  const buildDome = (ring) => {
    const levels = [];
    for (let s = 0; s <= steps; s++) {
      const t = s / steps; // 0 = outer rim, 1 = inner dome plateau
      const inset = maxInset * t;
      const z = halfRim + bulge * Math.sin(t * Math.PI * 0.5);
      levels.push({ pts: safeOffsetPolygon2D(ring, inset), z });
    }
    return levels;
  };

  const outerLevels = buildDome(shape.outer);
  const holeLevelsList = shape.holes.map((h) => buildDome(h));

  // Front triangulated dome plateau
  const topOuter = outerLevels[outerLevels.length - 1].pts;
  const topHoles = holeLevelsList.map((hl) => hl[hl.length - 1].pts);
  const topZ = outerLevels[outerLevels.length - 1].z;
  const topTris = triangulatePolygonWithHoles(topOuter, topHoles);
  for (const [a, b, c] of topTris) {
    faces.push(makeTriFace(
      { x: a.x, y: a.y, z: topZ },
      { x: b.x, y: b.y, z: topZ },
      { x: c.x, y: c.y, z: topZ },
      'front',
      col
    ));
    if (doubleSided) {
      faces.push(makeTriFace(
        { x: a.x, y: a.y, z: -topZ },
        { x: c.x, y: c.y, z: -topZ },
        { x: b.x, y: b.y, z: -topZ },
        'back',
        col
      ));
    }
  }

  // Flat back cap when single-sided (great for 3D stickers / icons / badges)
  if (!doubleSided) {
    const backTris = triangulatePolygonWithHoles(shape.outer, shape.holes);
    for (const [a, b, c] of backTris) {
      faces.push(makeTriFace(
        { x: a.x, y: a.y, z: -halfRim },
        { x: c.x, y: c.y, z: -halfRim },
        { x: b.x, y: b.y, z: -halfRim },
        'back',
        col
      ));
    }
  }

  const allLevels = [outerLevels, ...holeLevelsList];
  for (const levels of allLevels) {
    const n = levels[0].pts.length;
    for (let s = 0; s < levels.length - 1; s++) {
      const lA = levels[s];
      const lB = levels[s + 1];
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        const a0 = { x: lA.pts[i].x, y: lA.pts[i].y, z: lA.z };
        const a1 = { x: lA.pts[j].x, y: lA.pts[j].y, z: lA.z };
        const b1 = { x: lB.pts[j].x, y: lB.pts[j].y, z: lB.z };
        const b0 = { x: lB.pts[i].x, y: lB.pts[i].y, z: lB.z };
        faces.push(makeQuadFace(b0, a0, a1, b1, 'bevel', col));

        if (doubleSided) {
          const ma0 = { x: lA.pts[i].x, y: lA.pts[i].y, z: -lA.z };
          const ma1 = { x: lA.pts[j].x, y: lA.pts[j].y, z: -lA.z };
          const mb1 = { x: lB.pts[j].x, y: lB.pts[j].y, z: -lB.z };
          const mb0 = { x: lB.pts[i].x, y: lB.pts[i].y, z: -lB.z };
          faces.push(makeQuadFace(ma0, mb0, mb1, ma1, 'bevel', col));
        }
      }
    }
    const rim = levels[0];
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const f0 = { x: rim.pts[i].x, y: rim.pts[i].y, z: rim.z };
      const f1 = { x: rim.pts[j].x, y: rim.pts[j].y, z: rim.z };
      const b1 = { x: rim.pts[j].x, y: rim.pts[j].y, z: -halfRim };
      const b0 = { x: rim.pts[i].x, y: rim.pts[i].y, z: -halfRim };
      const faceIdx = faces.length;
      faces.push(makeQuadFace(f0, b0, b1, f1, 'side', col, true));
      edges.push([f0, f1, faceIdx, 'front']);
    }
  }

  return { faces, edges };
}

/**
 * Generates the complete raw 3D mesh (faces + structural edges) in local centered 3D space.
 */
export function build3dMesh(sceneData, rawConfig) {
  const cfg = normalize3dConfig(rawConfig);
  const shapes = sceneData?.shapes || [];
  if (shapes.length === 0) {
    return { faces: [], edges: [], bounds: { width: 100, height: 100 } };
  }
  const sizeHint = Math.min(sceneData.bounds?.width || 120, sceneData.bounds?.height || 120);
  const allFaces = [];
  const allEdges = [];

  for (const sh of shapes) {
    let built;
    if (cfg.mode === 'bevel') {
      built = buildBevelMeshForShape(sh, cfg, sizeHint);
    } else if (cfg.mode === 'lathe') {
      built = buildLatheMeshForShape(sh, cfg, sceneData.bounds);
    } else if (cfg.mode === 'inflate') {
      built = buildInflateMeshForShape(sh, cfg, sizeHint);
    } else {
      built = buildExtrudeMeshForShape(sh, cfg);
    }
    allFaces.push(...built.faces);
    allEdges.push(...built.edges);
  }

  return { faces: allFaces, edges: allEdges, bounds: sceneData.bounds };
}

// ---------- Lighting & Projection Engine (Pure JS) ----------
function computeLightDirection(azimuthDeg, elevationDeg) {
  const az = (azimuthDeg * Math.PI) / 180;
  const elRad = (elevationDeg * Math.PI) / 180;
  const cosEl = Math.cos(elRad);
  return norm3({
    x: Math.sin(az) * cosEl,
    y: -Math.sin(elRad),
    z: Math.cos(az) * cosEl,
  });
}

function shadeFaceColor(normal, zone, rawBaseHex, cfg, lightDir) {
  const baseHex = cfg.baseColorMode === 'custom' ? cfg.customBaseColor : rawBaseHex;
  const baseRgb = parseColorHex(baseHex, '#8B5CF6');

  let zoneRgb = baseRgb;
  if (zone === 'side') {
    zoneRgb = cfg.sideColorMode === 'custom'
      ? parseColorHex(cfg.customSideColor, '#4F46E5')
      : adjustRgb(baseRgb, 0.84, -4);
  } else if (zone === 'bevel') {
    zoneRgb = cfg.bevelColorMode === 'custom'
      ? parseColorHex(cfg.customBevelColor, '#C4B5FD')
      : adjustRgb(baseRgb, 1.08, 12);
  } else if (zone === 'back') {
    zoneRgb = adjustRgb(baseRgb, 0.72, -10);
  }

  // Flip normal toward camera when shading two-sided geometry or glass
  const n = normal.z < 0
    ? { x: -normal.x, y: -normal.y, z: -normal.z }
    : normal;

  const ndotl = Math.max(0, dot3(n, lightDir));
  // Soft cool fill light opposite the key light so shadow sides retain form
  const fillDir = { x: -lightDir.x * 0.7, y: 0.35, z: 0.55 };
  const fill = Math.max(0, dot3(n, fillDir)) * 0.16;
  const halfVec = norm3({ x: lightDir.x, y: lightDir.y, z: lightDir.z + 1 });
  const ndoth = Math.max(0, dot3(n, halfVec));
  const rim = Math.pow(1 - clamp(Math.abs(n.z), 0, 1), 2.1);
  const rimBoost = rim * (cfg.rimLight ?? 0.24);

  let diff = cfg.diffuse * ndotl + fill;
  let spec = cfg.specular * Math.pow(ndoth, cfg.shininess);
  let amb = cfg.ambient;
  let opacity = 1;

  if (cfg.material === 'clay') {
    // Soft matte ceramic/clay 3D icon look with gentle hemisphere wrap & rim glow
    const wrapDiff = cfg.diffuse * clamp((dot3(n, lightDir) + 0.38) / 1.38, 0, 1) * 0.82 + fill * 0.9;
    const softSpec = cfg.specular * 0.22 * Math.pow(ndoth, 8);
    const r = clamp(zoneRgb.r * (amb + wrapDiff) + 255 * (softSpec + rimBoost * 0.24), 0, 255);
    const g = clamp(zoneRgb.g * (amb + wrapDiff) + 248 * (softSpec + rimBoost * 0.22), 0, 255);
    const b = clamp(zoneRgb.b * (amb + wrapDiff) + 242 * (softSpec + rimBoost * 0.28), 0, 255);
    return { hex: rgbToHexColor(r, g, b), opacity: 1 };
  }

  if (cfg.material === 'plastic') {
    // Vivid saturated glossy toy/badge finish with crisp clearcoat highlight
    const clearSpec = Math.pow(ndoth, Math.max(20, cfg.shininess * 1.4)) * Math.max(0.55, cfg.specular * 1.15);
    const r = clamp(zoneRgb.r * (amb + diff * 1.05) + 255 * (clearSpec * 0.95 + rimBoost * 0.26), 0, 255);
    const g = clamp(zoneRgb.g * (amb + diff * 1.05) + 255 * (clearSpec * 0.95 + rimBoost * 0.28), 0, 255);
    const b = clamp(zoneRgb.b * (amb + diff * 1.05) + 255 * (clearSpec * 1.0 + rimBoost * 0.34), 0, 255);
    return { hex: rgbToHexColor(r, g, b), opacity: 1 };
  }

  if (cfg.material === 'metallic') {
    diff *= 0.8;
    spec = Math.pow(ndoth, Math.max(12, cfg.shininess * 1.15)) * Math.max(0.65, cfg.specular * 1.35);
    amb *= 0.72;
    const fresnel = rim * (0.34 + (cfg.rimLight ?? 0.24) * 0.45);
    const r = clamp(zoneRgb.r * (amb + diff) + 255 * (spec * 0.82 + fresnel * 0.45), 0, 255);
    const g = clamp(zoneRgb.g * (amb + diff) + 255 * (spec * 0.85 + fresnel * 0.5), 0, 255);
    const b = clamp(zoneRgb.b * (amb + diff) + 255 * (spec * 0.92 + fresnel * 0.6), 0, 255);
    return { hex: rgbToHexColor(r, g, b), opacity: 1 };
  }

  if (cfg.material === 'glass') {
    const fresnel = Math.pow(1 - clamp(Math.abs(n.z), 0, 1), 1.6);
    opacity = clamp(0.24 + fresnel * 0.36 + spec * 0.25, 0.22, 0.84);
    const r = clamp(zoneRgb.r * (0.45 + diff * 0.55) + 235 * (spec + fresnel * 0.34), 0, 255);
    const g = clamp(zoneRgb.g * (0.48 + diff * 0.55) + 245 * (spec + fresnel * 0.4), 0, 255);
    const b = clamp(zoneRgb.b * (0.55 + diff * 0.55) + 255 * (spec + fresnel * 0.48), 0, 255);
    return { hex: rgbToHexColor(r, g, b), opacity };
  }

  if (cfg.material === 'cel') {
    const lum = amb + diff;
    const band = lum > 0.86 ? 1.18 : lum > 0.54 ? 0.96 : 0.64;
    const specPop = spec > 0.38 ? 48 : rimBoost > 0.22 ? 22 : 0;
    const r = clamp(zoneRgb.r * band + specPop, 0, 255);
    const g = clamp(zoneRgb.g * band + specPop, 0, 255);
    const b = clamp(zoneRgb.b * band + specPop, 0, 255);
    return { hex: rgbToHexColor(r, g, b), opacity: 1 };
  }

  if (cfg.material === 'wireframe') {
    return { hex: baseHex, opacity: 0.08 };
  }

  // Standard Solid satin finish
  const lightMult = amb + diff;
  const r = clamp(zoneRgb.r * lightMult + 255 * (spec * 0.62 + rimBoost * 0.2), 0, 255);
  const g = clamp(zoneRgb.g * lightMult + 255 * (spec * 0.62 + rimBoost * 0.22), 0, 255);
  const b = clamp(zoneRgb.b * lightMult + 255 * (spec * 0.68 + rimBoost * 0.28), 0, 255);
  return { hex: rgbToHexColor(r, g, b), opacity };
}

/**
 * Projects the 3D mesh into sorted 2D vector polygons, edge segments, and ground shadow.
 */
export function project3dMeshTo2d(sceneData, rawConfig, options = {}) {
  const cfg = normalize3dConfig(rawConfig);
  const mesh = options.mesh || build3dMesh(sceneData, cfg);
  const rotMat = buildRotationMatrix3D(cfg.rotX, cfg.rotY, cfg.rotZ);
  const lightDir = computeLightDirection(cfg.lightAzimuth, cfg.lightElevation);

  const w = sceneData?.bounds?.width || 120;
  const h = sceneData?.bounds?.height || 120;
  const maxSpan = Math.max(w, h, cfg.depth, 60);
  const camDist = maxSpan * (1.25 / Math.tan(((cfg.fov * 0.5) * Math.PI) / 180));

  const projectPt = (pt) => {
    const r = applyMat3(rotMat, pt);
    if (cfg.projection === 'ortho') {
      return { x: r.x, y: r.y, z: r.z, scale: 1 };
    }
    const denom = Math.max(maxSpan * 0.28, camDist - r.z);
    const scale = camDist / denom;
    return { x: r.x * scale, y: r.y * scale, z: r.z, scale };
  };

  const projectedFaces = [];
  const visibleFaceSet = new Set();
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  const isTransparentMode = cfg.material === 'glass' || cfg.material === 'wireframe';

  for (let fIdx = 0; fIdx < mesh.faces.length; fIdx++) {
    const face = mesh.faces[fIdx];
    const rotPts = face.pts.map((p) => applyMat3(rotMat, p));
    const v1 = sub3(rotPts[1], rotPts[0]);
    const v2 = sub3(rotPts[2], rotPts[0]);
    const normal = norm3(cross3(v1, v2));

    let cx = 0;
    let cy = 0;
    let cz = 0;
    for (let i = 0; i < rotPts.length; i++) {
      cx += rotPts[i].x;
      cy += rotPts[i].y;
      cz += rotPts[i].z;
    }
    cx /= rotPts.length;
    cy /= rotPts.length;
    cz /= rotPts.length;

    // View-space backface culling (skip for two-sided lathe or transparent materials)
    if (!isTransparentMode && !face.twoSided) {
      if (cfg.projection === 'perspective') {
        const toCam = norm3({ x: -cx, y: -cy, z: camDist - cz });
        if (dot3(normal, toCam) <= -0.02) continue;
      } else if (normal.z <= -0.02) {
        continue;
      }
    }

    visibleFaceSet.add(fIdx);

    const pts2d = rotPts.map((r) => {
      if (cfg.projection === 'ortho') return { x: r.x, y: r.y };
      const denom = Math.max(maxSpan * 0.28, camDist - r.z);
      const scale = camDist / denom;
      return { x: r.x * scale, y: r.y * scale };
    });

    let zMin = Infinity;
    for (let i = 0; i < rotPts.length; i++) {
      if (rotPts[i].z < zMin) zMin = rotPts[i].z;
      const p2 = pts2d[i];
      if (p2.x < minX) minX = p2.x;
      if (p2.y < minY) minY = p2.y;
      if (p2.x > maxX) maxX = p2.x;
      if (p2.y > maxY) maxY = p2.y;
    }

    // Use camera distance in perspective mode for tighter Painter's sort accuracy
    const sortDepth = cfg.projection === 'perspective'
      ? -Math.hypot(cx, cy, camDist - cz)
      : cz;

    const shaded = shadeFaceColor(normal, face.zone, face.baseColor, cfg, lightDir);
    projectedFaces.push({
      pts: pts2d,
      zAvg: sortDepth,
      zMin,
      fill: shaded.hex,
      opacity: shaded.opacity,
      zone: face.zone,
    });
  }

  projectedFaces.sort((a, b) => {
    const dz = a.zAvg - b.zAvg;
    if (Math.abs(dz) > 0.25) return dz;
    return a.zMin - b.zMin;
  });

  // Project structural edges (cull hidden back edges on opaque materials)
  const projectedEdges = [];
  if (cfg.showEdges || cfg.material === 'wireframe') {
    const frontFacing = applyMat3(rotMat, { x: 0, y: 0, z: 1 }).z > -0.02;
    const backFacing = applyMat3(rotMat, { x: 0, y: 0, z: -1 }).z > -0.02;
    for (const edge of mesh.edges) {
      const e0 = edge[0];
      const e1 = edge[1];
      const faceIdx = edge[2];
      const edgeRole = edge[3];
      if (!isTransparentMode && typeof faceIdx === 'number') {
        const capVisible =
          edgeRole === 'front' ? frontFacing : edgeRole === 'back' ? backFacing : false;
        if (!visibleFaceSet.has(faceIdx) && !capVisible) continue;
      }
      const p0 = projectPt(e0);
      const p1 = projectPt(e1);
      projectedEdges.push({
        x1: p0.x,
        y1: p0.y,
        x2: p1.x,
        y2: p1.y,
        zAvg: (p0.z + p1.z) * 0.5,
      });
    }
    projectedEdges.sort((a, b) => a.zAvg - b.zAvg);
  }

  if (!Number.isFinite(minX)) {
    minX = -50; minY = -50; maxX = 50; maxY = 50;
  }

  const outW = Math.max(8, maxX - minX);
  const outH = Math.max(8, maxY - minY);
  const groundShadow = cfg.groundShadow
    ? {
        cx: (minX + maxX) * 0.5,
        cy: maxY + Math.max(10, outH * 0.1),
        rx: outW * 0.44,
        ry: Math.max(6, outH * 0.085),
        opacity: cfg.groundShadowOpacity,
      }
    : null;

  return {
    faces: projectedFaces,
    edges: projectedEdges,
    bounds: { minX, minY, maxX, maxY, width: outW, height: outH },
    groundShadow,
    config: cfg,
  };
}

/**
 * Generates an inline SVG string for fast interactive preview in the 3D Studio modal.
 * Accepts optional `{ mesh, proj, zoom }` to avoid recomputing geometry while orbiting.
 */
export function build3dPreviewSvgMarkup(sceneData, rawConfig, boxWidth = 520, boxHeight = 380, options = {}) {
  const proj = options.proj || project3dMeshTo2d(sceneData, rawConfig, options.mesh ? { mesh: options.mesh } : {});
  const zoom = clamp(Number(options.zoom) || 1, 0.55, 2.25);
  const { faces, edges, bounds, groundShadow, config } = proj;
  const pad = 28;
  const totalMinX = bounds.minX;
  const totalMinY = bounds.minY;
  const totalMaxX = bounds.maxX;
  const totalMaxY = groundShadow ? Math.max(bounds.maxY, groundShadow.cy + groundShadow.ry) : bounds.maxY;
  const spanW = Math.max(10, totalMaxX - totalMinX);
  const spanH = Math.max(10, totalMaxY - totalMinY);
  const baseScale = Math.min((boxWidth - pad * 2) / spanW, (boxHeight - pad * 2) / spanH);
  const scale = baseScale * zoom;
  const tx = boxWidth * 0.5 - ((totalMinX + totalMaxX) * 0.5) * scale;
  const ty = boxHeight * 0.5 - ((totalMinY + totalMaxY) * 0.5) * scale;

  const fmt = (n) => Number(n.toFixed(2));
  const parts = [];

  if (groundShadow && groundShadow.opacity > 0.01) {
    parts.push(
      `<defs><radialGradient id="c3d_shadow_grad" cx="50%" cy="50%" r="50%"><stop offset="0%" stop-color="#020617" stop-opacity="${fmt(groundShadow.opacity)}"/><stop offset="100%" stop-color="#020617" stop-opacity="0"/></radialGradient></defs>`
    );
    parts.push(
      `<ellipse cx="${fmt(groundShadow.cx)}" cy="${fmt(groundShadow.cy)}" rx="${fmt(groundShadow.rx)}" ry="${fmt(groundShadow.ry)}" fill="url(#c3d_shadow_grad)"/>`
    );
  }

  for (const f of faces) {
    const d = f.pts.map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${fmt(p.x)} ${fmt(p.y)}`).join(' ') + ' Z';
    if (config.material === 'wireframe') {
      parts.push(`<path d="${d}" fill="${f.fill}" fill-opacity="0.08" stroke="none"/>`);
    } else {
      parts.push(
        `<path d="${d}" fill="${f.fill}" fill-opacity="${fmt(f.opacity)}" stroke="${f.fill}" stroke-opacity="${fmt(f.opacity * 0.72)}" stroke-width="0.45" stroke-linejoin="round"/>`
      );
    }
  }

  if (edges.length > 0) {
    const edgePath = edges.map((e) => `M ${fmt(e.x1)} ${fmt(e.y1)} L ${fmt(e.x2)} ${fmt(e.y2)}`).join(' ');
    parts.push(
      `<path d="${edgePath}" fill="none" stroke="${config.edgeColor}" stroke-opacity="${fmt(config.edgeOpacity)}" stroke-width="${fmt(config.edgeWidth / Math.max(0.25, scale))}" stroke-linecap="round" stroke-linejoin="round"/>`
    );
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${boxWidth} ${boxHeight}" width="100%" height="100%">
    <g transform="translate(${fmt(tx)}, ${fmt(ty)}) scale(${fmt(scale)})">
      ${parts.join('\n')}
    </g>
  </svg>`;
}

// ---------- Bake 3D Projection into Editable Illustra Studio Vector Group ----------
/**
 * Converts projected 3D faces & edges into clean editable vector `path` objects inside a `group`
 * in `state.doc`, attaching non-destructive `meta3d` so the user can reopen & edit 3D settings anytime.
 */
export function bake3dResultToDocument(doc, sourceIds = [], sceneData, rawConfig, options = {}) {
  const next = cloneDeep(doc);
  const cfg = normalize3dConfig(rawConfig);
  const validSourceIds = Array.from(new Set(sourceIds || [])).filter((id) => Boolean(next.objects[id]));
  const editingGroupId = options.editingGroupId && next.objects[options.editingGroupId]?.kind === 'group'
    ? options.editingGroupId
    : null;

  const anchorObj = (editingGroupId ? next.objects[editingGroupId] : null) || next.objects[validSourceIds[0]];
  const activeArt = next.artboards.find((a) => a.id === next.activeArtboardId) || next.artboards[0];
  const activeLayer = next.layers.find((l) => l.id === (anchorObj?.layerId || next.activeLayerId)) || next.layers[0];
  const artboardId = anchorObj?.artboardId || activeArt.id;
  const layerId = anchorObj?.layerId || activeLayer.id;
  const targetParentId = anchorObj?.parentId || null;

  const proj = project3dMeshTo2d(sceneData, cfg);
  const offsetX = sceneData?.center?.x ?? (activeArt.x + activeArt.width * 0.5);
  const offsetY = sceneData?.center?.y ?? (activeArt.y + activeArt.height * 0.5);

  const createdChildren = [];

  // 1. Optional ground contact shadow ellipse
  if (proj.groundShadow && proj.groundShadow.opacity > 0.01) {
    const gs = proj.groundShadow;
    const kx = gs.rx * 0.55228475;
    const ky = gs.ry * 0.55228475;
    const cx = offsetX + gs.cx;
    const cy = offsetY + gs.cy;
    const shadowAnchors = [
      { id: createId('vtx'), x: cx, y: cy - gs.ry, inHandle: { x: cx - kx, y: cy - gs.ry }, outHandle: { x: cx + kx, y: cy - gs.ry }, type: 'smooth' },
      { id: createId('vtx'), x: cx + gs.rx, y: cy, inHandle: { x: cx + gs.rx, y: cy - ky }, outHandle: { x: cx + gs.rx, y: cy + ky }, type: 'smooth' },
      { id: createId('vtx'), x: cx, y: cy + gs.ry, inHandle: { x: cx + kx, y: cy + gs.ry }, outHandle: { x: cx - kx, y: cy + gs.ry }, type: 'smooth' },
      { id: createId('vtx'), x: cx - gs.rx, y: cy, inHandle: { x: cx - gs.rx, y: cy + ky }, outHandle: { x: cx - gs.rx, y: cy - ky }, type: 'smooth' },
    ];
    const shadowObj = createPathObject(shadowAnchors, true, artboardId, layerId, 'Sombra 3D');
    shadowObj.fill = {
      ...createDefaultFill('#020617', 'radial'),
      gradientStops: [
        { id: createId('stop'), offset: 0, color: '#020617', opacity: gs.opacity },
        { id: createId('stop'), offset: 1, color: '#020617', opacity: 0 },
      ],
    };
    shadowObj.stroke = createDefaultStroke('#000000', 0);
    createdChildren.push(shadowObj);
  }

  // 2. Group consecutive faces by identical fill + opacity + zone to keep layer tree super crisp while preserving Z painter order!
  const runs = [];
  for (const f of proj.faces) {
    const key = `${f.fill}|${f.opacity.toFixed(2)}|${f.zone}`;
    const last = runs[runs.length - 1];
    if (last && last.key === key && last.subpaths.length < 48) {
      last.subpaths.push(f.pts);
    } else {
      runs.push({ key, fill: f.fill, opacity: f.opacity, zone: f.zone, subpaths: [f.pts] });
    }
  }

  const zoneNames = { front: 'Frente 3D', back: 'Verso 3D', side: 'Lateral 3D', bevel: 'Chanfro 3D' };
  runs.forEach((run, idx) => {
    const worldSubpaths = run.subpaths.map((pts) => ({
      id: createId('sub'),
      closed: true,
      anchors: pts.map((p) => ({
        id: createId('vtx'),
        x: offsetX + p.x,
        y: offsetY + p.y,
        inHandle: null,
        outHandle: null,
        type: 'corner',
      })),
    }));

    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const sp of worldSubpaths) {
      for (const a of sp.anchors) {
        if (a.x < minX) minX = a.x;
        if (a.y < minY) minY = a.y;
        if (a.x > maxX) maxX = a.x;
        if (a.y > maxY) maxY = a.y;
      }
    }
    const localSubpaths = worldSubpaths.map((sp) => ({
      ...sp,
      anchors: sp.anchors.map((a) => ({
        ...a,
        x: a.x - minX,
        y: a.y - minY,
      })),
    }));

    const first = localSubpaths[0];
    const pathObj = createPathObject(first.anchors, true, artboardId, layerId, `${zoneNames[run.zone] || 'Face 3D'} ${idx + 1}`);
    pathObj.transform.x = minX;
    pathObj.transform.y = minY;
    pathObj.transform.width = Math.max(1, maxX - minX);
    pathObj.transform.height = Math.max(1, maxY - minY);
    if (localSubpaths.length > 1) {
      pathObj.subpaths = localSubpaths;
    }
    pathObj.opacity = run.opacity;
    pathObj.fill = createDefaultFill(run.fill, cfg.material === 'wireframe' ? 'none' : 'solid');
    pathObj.stroke = cfg.material === 'wireframe'
      ? createDefaultStroke('#000000', 0)
      : createDefaultStroke(run.fill, 0.45);
    if (pathObj.stroke.width > 0) {
      pathObj.stroke.lineJoin = 'round';
      pathObj.stroke.opacity = 0.72;
    }
    createdChildren.push(pathObj);
  });

  // 3. Structural wireframe / contour edges as a single clean compound open path
  if (proj.edges.length > 0) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const e of proj.edges) {
      const x1 = offsetX + e.x1, y1 = offsetY + e.y1;
      const x2 = offsetX + e.x2, y2 = offsetY + e.y2;
      minX = Math.min(minX, x1, x2);
      minY = Math.min(minY, y1, y2);
      maxX = Math.max(maxX, x1, x2);
      maxY = Math.max(maxY, y1, y2);
    }
    const edgeSubpaths = proj.edges.map((e) => ({
      id: createId('sub'),
      closed: false,
      anchors: [
        { id: createId('vtx'), x: offsetX + e.x1 - minX, y: offsetY + e.y1 - minY, inHandle: null, outHandle: null, type: 'corner' },
        { id: createId('vtx'), x: offsetX + e.x2 - minX, y: offsetY + e.y2 - minY, inHandle: null, outHandle: null, type: 'corner' },
      ],
    }));
    const wireObj = createPathObject(edgeSubpaths[0].anchors, false, artboardId, layerId, 'Arestas 3D');
    wireObj.transform.x = minX;
    wireObj.transform.y = minY;
    wireObj.transform.width = Math.max(1, maxX - minX);
    wireObj.transform.height = Math.max(1, maxY - minY);
    if (edgeSubpaths.length > 1) wireObj.subpaths = edgeSubpaths;
    wireObj.fill = createDefaultFill('#000000', 'none');
    wireObj.stroke = createDefaultStroke(cfg.edgeColor, cfg.edgeWidth);
    wireObj.stroke.opacity = cfg.edgeOpacity;
    wireObj.stroke.lineCap = 'round';
    wireObj.stroke.lineJoin = 'round';
    createdChildren.push(wireObj);
  }

  if (createdChildren.length === 0) {
    return { nextDoc: doc, groupId: null, createdIds: [], label: 'Converter em 3D' };
  }

  // Build parent 3D group bounding box
  let gMinX = Infinity, gMinY = Infinity, gMaxX = -Infinity, gMaxY = -Infinity;
  createdChildren.forEach((c) => {
    gMinX = Math.min(gMinX, c.transform.x);
    gMinY = Math.min(gMinY, c.transform.y);
    gMaxX = Math.max(gMaxX, c.transform.x + c.transform.width);
    gMaxY = Math.max(gMaxY, c.transform.y + c.transform.height);
  });

  const groupId = editingGroupId || createId('grp3d');
  const existingMeta = editingGroupId ? next.objects[editingGroupId]?.meta3d : null;
  let sourceSnapshots = existingMeta?.sourceSnapshots;
  if (!sourceSnapshots) {
    const seenSnapIds = new Set();
    sourceSnapshots = [];
    const collectSnapTree = (oid) => {
      if (!oid || seenSnapIds.has(oid) || !doc.objects[oid]) return;
      seenSnapIds.add(oid);
      const o = doc.objects[oid];
      sourceSnapshots.push(cloneDeep(o));
      if (o.kind === 'group' && Array.isArray(o.childIds)) {
        o.childIds.forEach(collectSnapTree);
      }
    };
    validSourceIds.forEach(collectSnapTree);
  }
  const sourceRootIds = existingMeta?.sourceRootIds || [...validSourceIds];

  // If updating an existing 3D group, remove its previous baked children
  if (editingGroupId && next.objects[editingGroupId]?.kind === 'group') {
    const oldChildren = next.objects[editingGroupId].childIds || [];
    oldChildren.forEach((cid) => { delete next.objects[cid]; });
  }

  createdChildren.forEach((c) => {
    c.parentId = groupId;
    next.objects[c.id] = c;
  });

  const groupObj = {
    id: groupId,
    name: existingMeta ? next.objects[editingGroupId].name : (sceneData.label || 'Objeto 3D'),
    kind: 'group',
    childIds: createdChildren.map((c) => c.id),
    expanded: false,
    artboardId,
    layerId,
    parentId: targetParentId,
    visible: true,
    locked: false,
    lockPosition: false,
    lockTransform: false,
    lockAppearance: false,
    lockContent: false,
    lockCanvasSelect: false,
    opacity: 1,
    blendMode: 'normal',
    printable: true,
    exportable: true,
    transform: {
      x: gMinX,
      y: gMinY,
      width: Math.max(4, gMaxX - gMinX),
      height: Math.max(4, gMaxY - gMinY),
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      flipX: false,
      flipY: false,
      pivotX: 0.5,
      pivotY: 0.5,
    },
    fill: createDefaultFill('#8B5CF6', 'none'),
    stroke: createDefaultStroke('#000000', 0),
    effects: [],
    meta3d: {
      version: 1,
      config: cloneDeep(cfg),
      sourceRootIds,
      sourceSnapshots,
      sceneBounds: cloneDeep(sceneData.bounds),
      sceneCenter: cloneDeep(sceneData.center),
      sceneLabel: sceneData.label,
    },
  };

  next.objects[groupId] = groupObj;

  if (!editingGroupId) {
    // Insert into parent or layer stack
    if (targetParentId && next.objects[targetParentId]?.kind === 'group') {
      const parentGrp = next.objects[targetParentId];
      const anchorIdx = parentGrp.childIds.indexOf(validSourceIds[0]);
      if (cfg.replaceOriginal) {
        const removeSet = new Set(validSourceIds);
        const insertAt = anchorIdx >= 0 ? anchorIdx : parentGrp.childIds.length;
        parentGrp.childIds.splice(insertAt, 0, groupId);
        parentGrp.childIds = parentGrp.childIds.filter((id) => id === groupId || !removeSet.has(id));
      } else {
        const insertAt = anchorIdx >= 0 ? anchorIdx + 1 : parentGrp.childIds.length;
        parentGrp.childIds.splice(insertAt, 0, groupId);
      }
    } else if (activeLayer) {
      const anchorIdx = activeLayer.objectIds.indexOf(validSourceIds[0]);
      if (cfg.replaceOriginal) {
        const removeSet = new Set(validSourceIds);
        const insertAt = anchorIdx >= 0 ? anchorIdx : activeLayer.objectIds.length;
        activeLayer.objectIds.splice(insertAt, 0, groupId);
        activeLayer.objectIds = activeLayer.objectIds.filter((id) => id === groupId || !removeSet.has(id));
      } else {
        const insertAt = anchorIdx >= 0 ? anchorIdx + 1 : activeLayer.objectIds.length;
        activeLayer.objectIds.splice(insertAt, 0, groupId);
      }
    }

    if (cfg.replaceOriginal) {
      validSourceIds.forEach((id) => {
        const obj = next.objects[id];
        if (obj?.kind === 'group') {
          (obj.childIds || []).forEach((cid) => delete next.objects[cid]);
        }
        delete next.objects[id];
      });
    }
  }

  return {
    nextDoc: next,
    groupId,
    createdIds: createdChildren.map((c) => c.id),
    label: editingGroupId ? 'Atualizar Objeto 3D' : `Converter em 3D (${cfg.mode})`,
  };
}

/**
 * Rebuilds sceneData from a previously baked 3D group's `meta3d.sourceSnapshots`,
 * keeping the group's current canvas center if the user moved it.
 */
export async function extractSceneFromMeta3d(doc, groupObj) {
  const meta = groupObj?.meta3d;
  if (!meta?.sourceSnapshots?.length) return null;
  const virtualDoc = {
    ...(doc || {}),
    objects: Object.fromEntries(meta.sourceSnapshots.map((s) => [s.id, cloneDeep(s)])),
  };
  const rootIds = meta.sourceRootIds?.length
    ? meta.sourceRootIds
    : [meta.sourceSnapshots[0].id];
  const scene = await extract2dSceneFor3d(virtualDoc, rootIds);
  if (!scene.ok) return null;

  if (groupObj.transform) {
    scene.center = {
      x: groupObj.transform.x + (groupObj.transform.width || 0) * 0.5,
      y: groupObj.transform.y + (groupObj.transform.height || 0) * 0.5,
    };
  }
  return scene;
}

