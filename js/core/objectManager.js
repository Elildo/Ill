import { createId } from './id.js';
import { normalizeTextConfig } from '../typography/richTextEngine.js';
import { DEFAULT_BRUSH_CONFIG } from '../tools/brushEngine.js';
import { DEFAULT_PEN_CONFIG } from '../tools/toolManager.js';

export function createDefaultFill(color = '#8B5CF6', type = 'solid') {
  return {
    type,
    color,
    opacity: 1,
    gradientStops: [
      { id: createId('stop'), offset: 0, color: '#8B5CF6', opacity: 1 },
      { id: createId('stop'), offset: 1, color: '#3B82F6', opacity: 1 },
    ],
    gradientAngle: 45,
    patternType: 'stripes',
    patternColor: '#8B5CF6',
    patternBg: '#1F2129',
    patternScale: 16,
    patternId: null,
    patternInstance: {
      scaleX: 1,
      scaleY: 1,
      rotation: 0,
      offsetX: 0,
      offsetY: 0,
      skewX: 0,
      skewY: 0,
      originX: 0.5,
      originY: 0.5,
      opacity: 1,
      snapToTile: false,
      linked: true,
    },
  };
}

export function createDefaultStroke(color = '#E2E8F0', width = 0) {
  return {
    color,
    width,
    opacity: 1,
    dashStyle: 'solid',
    lineCap: 'round',
    lineJoin: 'round',
    scaleMode: 'fixed', // 'fixed' | 'scale' | 'non-scaling'
    startMarker: 'none', // 'none' | 'triangle' | 'arrow' | 'circle' | 'square' | 'diamond' | 'bar'
    endMarker: 'none',
    markerScale: 1,
    trimStart: 0,
    trimEnd: 100,
    trimOffset: 0,
  };
}

export function createDefaultTextConfig(content = 'Novo Texto') {
  return normalizeTextConfig({
    content,
    spans: [],
    runs: [{ id: createId('run'), text: String(content ?? ''), style: {} }],
    fontFamily: 'Plus Jakarta Sans',
    fontSize: 36,
    fontWeight: 600,
    fontStyle: 'normal',
    bold: false,
    italic: false,
    underline: false,
    strikethrough: false,
    color: '#F8FAFC',
    backgroundColor: null,
    letterSpacing: 0,
    wordSpacing: 0,
    kerning: 'auto',
    scaleX: 100,
    scaleY: 100,
    baselineShift: 0,
    opacity: 1,
    subScale: 0.68,
    supOffset: -0.35,
    subOffset: 0.25,
    lineHeight: 1.3,
    paragraphSpacing: 8,
    firstLineIndent: 0,
    align: 'left',
    listType: 'none',
    hyphenation: false,
    caseTransform: 'none',
    smallCaps: false,
    boxMode: 'free',
    minFontSize: 12,
    columns: 1,
    columnGap: 20,
    arcAmount: 0,
    textPathId: null,
    textPathOffset: 0,
    fillMode: 'solid',
    gradientStops: [
      { id: createId('tstop'), offset: 0, color: '#A78BFA', opacity: 1 },
      { id: createId('tstop'), offset: 1, color: '#38BDF8', opacity: 1 },
    ],
    gradientAngle: 45,
    strokeColor: '#000000',
    strokeWidth: 0,
    shadowEnabled: false,
    shadowColor: '#000000',
    shadowBlur: 8,
    shadowOffsetX: 2,
    shadowOffsetY: 4,
    shadowOpacity: 0.45,
    spellcheckEnabled: true,
  });
}

export function createLayerObject({
  id = createId('lyr'),
  name = 'Nova Camada',
  artboardId,
  parentLayerId = null,
  childLayerIds = [],
  color = '#8B5CF6',
  visible = true,
  locked = false,
  expanded = true,
  opacity = 1,
  blendMode = 'normal',
  layerRole = 'normal',
  scope = 'local',
  printable = true,
  exportable = true,
  isolated = false,
  lockPosition = false,
  lockTransform = false,
  lockAppearance = false,
  lockContent = false,
  lockCanvasSelect = false,
  objectIds = [],
} = {}) {
  return {
    id,
    name,
    artboardId,
    parentLayerId,
    childLayerIds: [...childLayerIds],
    color,
    visible,
    locked,
    expanded,
    opacity,
    blendMode,
    layerRole,
    scope,
    printable,
    exportable,
    isolated,
    lockPosition,
    lockTransform,
    lockAppearance,
    lockContent,
    lockCanvasSelect,
    objectIds: [...objectIds],
  };
}

export function createShapeObject(shapeKind, artboardId, layerId, x, y, width, height, name) {
  const names = {
    rect: 'Retângulo',
    roundedRect: 'Retângulo Arredondado',
    ellipse: 'Elipse',
    circle: 'Círculo',
    polygon: 'Polígono',
    line: 'Linha',
  };
  return {
    id: createId('obj'),
    name: name || names[shapeKind] || 'Forma',
    kind: 'shape',
    shapeKind,
    cornerRadius: shapeKind === 'roundedRect' ? 24 : 0,
    sides: 6,
    artboardId,
    layerId,
    parentId: null,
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
      x,
      y,
      width: Math.max(2, width),
      height: shapeKind === 'line' ? Math.max(0, height) : Math.max(2, height),
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      flipX: false,
      flipY: false,
      pivotX: 0.5,
      pivotY: 0.5,
    },
    fill: shapeKind === 'line' ? createDefaultFill('#8B5CF6', 'none') : createDefaultFill('#8B5CF6', 'solid'),
    stroke: shapeKind === 'line' ? createDefaultStroke('#A78BFA', 4) : createDefaultStroke('#E2E8F0', 0),
    effects: [],
  };
}

export function createPathObject(anchors, closed, artboardId, layerId, name = 'Caminho Vetorial') {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const a of anchors) {
    minX = Math.min(minX, a.x);
    minY = Math.min(minY, a.y);
    maxX = Math.max(maxX, a.x);
    maxY = Math.max(maxY, a.y);
  }
  if (!isFinite(minX)) {
    minX = 0;
    minY = 0;
    maxX = 100;
    maxY = 100;
  }
  const width = Math.max(2, maxX - minX);
  const height = Math.max(2, maxY - minY);
  const localAnchors = anchors.map((a) => ({
    ...a,
    x: a.x - minX,
    y: a.y - minY,
    inHandle: a.inHandle ? { x: a.inHandle.x - minX, y: a.inHandle.y - minY } : null,
    outHandle: a.outHandle ? { x: a.outHandle.x - minX, y: a.outHandle.y - minY } : null,
  }));

  return {
    id: createId('obj'),
    name,
    kind: 'path',
    anchors: localAnchors,
    closed,
    artboardId,
    layerId,
    parentId: null,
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
      x: minX,
      y: minY,
      width,
      height,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      flipX: false,
      flipY: false,
      pivotX: 0.5,
      pivotY: 0.5,
    },
    fill: closed ? createDefaultFill('#8B5CF6', 'solid') : createDefaultFill('#8B5CF6', 'none'),
    stroke: closed ? createDefaultStroke('#E2E8F0', 0) : createDefaultStroke('#A78BFA', 3),
    effects: [],
  };
}

export function createCompoundPathObject(
  subpaths,
  artboardId,
  layerId,
  name = 'Traço de Pincel',
  opts = {}
) {
  const clean = (subpaths || []).filter((sp) => sp && Array.isArray(sp.anchors) && sp.anchors.length > 0);
  if (clean.length === 0) {
    return createPathObject([], Boolean(opts.closed), artboardId, layerId, name);
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const sp of clean) {
    for (const a of sp.anchors) {
      minX = Math.min(minX, a.x);
      minY = Math.min(minY, a.y);
      maxX = Math.max(maxX, a.x);
      maxY = Math.max(maxY, a.y);
    }
  }
  if (!isFinite(minX)) {
    minX = 0;
    minY = 0;
    maxX = 100;
    maxY = 100;
  }
  const width = Math.max(2, maxX - minX);
  const height = Math.max(2, maxY - minY);
  const shiftedSubpaths = clean.map((sp) => ({
    id: sp.id || createId('sub'),
    closed: Boolean(sp.closed),
    anchors: sp.anchors.map((a) => ({
      ...a,
      x: a.x - minX,
      y: a.y - minY,
      inHandle: a.inHandle ? { x: a.inHandle.x - minX, y: a.inHandle.y - minY } : null,
      outHandle: a.outHandle ? { x: a.outHandle.x - minX, y: a.outHandle.y - minY } : null,
    })),
  }));

  const first = shiftedSubpaths[0];
  const isClosed = shiftedSubpaths.length > 1 ? shiftedSubpaths.some((sp) => sp.closed) : Boolean(first.closed);
  const fillMode = opts.fillType ?? (isClosed ? 'solid' : 'none');
  const fillColor = opts.fillColor || '#8B5CF6';
  const strokeColor = opts.strokeColor || '#A78BFA';
  const strokeWidth = opts.strokeWidth ?? (isClosed ? 0 : 3);

  const obj = {
    id: createId('obj'),
    name,
    kind: 'path',
    anchors: first.anchors,
    closed: Boolean(first.closed),
    subpathId: first.id,
    artboardId,
    layerId,
    parentId: null,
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
      x: minX,
      y: minY,
      width,
      height,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      flipX: false,
      flipY: false,
      pivotX: 0.5,
      pivotY: 0.5,
    },
    fill: createDefaultFill(fillColor, fillMode),
    stroke: createDefaultStroke(strokeColor, strokeWidth),
    effects: [],
  };

  if (shiftedSubpaths.length > 1) {
    obj.subpaths = shiftedSubpaths;
  }
  return obj;
}

export function formatTextLayerName(content) {
  const cleaned = String(content ?? '').replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim();
  const first10 = Array.from(cleaned).slice(0, 10).join('').trim();
  return first10 || 'Texto';
}

export function syncTextObjectAutoName(obj, prevContent = null) {
  if (!obj || obj.kind !== 'text' || obj.hasCustomName) return obj;
  const nextAuto = formatTextLayerName(obj.text?.content ?? '');
  const prevAuto = prevContent !== null ? formatTextLayerName(prevContent) : null;
  if (
    !obj.name ||
    obj.name === 'Texto' ||
    obj.name === 'Novo Texto' ||
    (prevAuto !== null && obj.name === prevAuto)
  ) {
    obj.name = nextAuto;
  }
  return obj;
}

export function createTextObject(artboardId, layerId, x, y, content = 'Illustra Studio', width = 360, height = 80) {
  return {
    id: createId('obj'),
    name: formatTextLayerName(content),
    kind: 'text',
    artboardId,
    layerId,
    parentId: null,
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
      x,
      y,
      width,
      height,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      flipX: false,
      flipY: false,
      pivotX: 0.5,
      pivotY: 0.5,
    },
    fill: createDefaultFill('#F8FAFC', 'solid'),
    stroke: createDefaultStroke('#000000', 0),
    effects: [],
    text: createDefaultTextConfig(content),
  };
}

export const DEFAULT_LIGHT_CONFIG = {
  emitterType: 'point', // 'point' | 'spot'
  radius: 340,
  sourceSize: 12, // 0..80 px physical emitter aperture driving realistic penumbra spread & core bloom
  falloffType: 'natural', // 'natural' | 'smooth' | 'inverseSq' | 'linear'
  angle: 45, // spotlight direction angle in degrees
  coneAngle: 64, // spotlight cone spread angle in degrees
  dispersion: 55, // 0..100 falloff dispersion / beam softness
  color: '#FFE6B8',
  temperatureK: 4800, // 1800..12000 K
  intensity: 110, // 0..300 %
  luminanceNits: 1000, // 50..5000 nits
  luminanceCdM2: 1000, // 10..20000 cd/m²
  opacity: 0.92, // 0..1
  ambientDarkness: 0.62, // 0..0.95 artboard ambient veil strength
  ambientColor: '#05070E', // tinted ambient darkness color
  hostObjectId: null, // bound scene object id when object itself is converted to a light emitter
  emitterMode: 'surface', // 'surface' | 'contour' | 'directional'
  emitterSyncColor: true, // inherit emissive color from bound host object fill/stroke
  innerGlow: 72, // 0..100 self-illumination boost on the emitting object
  backlightEdgeOnly: false, // when behind an object, illuminate only its edges/borders
  backlightEdgeWidth: 12, // 2..40 px inner edge rim band width when backlightEdgeOnly is enabled
  shadow: {
    intensity: 82, // 0..100
    softness: 45, // 0..100
    gradientDistance: 72, // 10..100
    transparency: 70, // 0..100 (higher = softer, more translucent tails)
    penumbraReach: 42, // 0..100
    color: '#05070E', // tinted shadow umbra color
  },
  reflection: {
    intensity: 54, // 0..100
    range: 48, // 5..100
    objectColorInfluence: 65, // 0..100
    rimIntensity: 38, // 0..100 specular edge glint on lit faces
  },
};

export function normalizeLightConfig(raw = {}) {
  const unwrapped =
    raw && typeof raw === 'object' && (raw.kind === 'light' || (raw.light && typeof raw.light === 'object' && !('emitterType' in raw)))
      ? raw.light
      : raw;
  const src = unwrapped && typeof unwrapped === 'object' ? unwrapped : {};
  const s = src.shadow && typeof src.shadow === 'object' ? src.shadow : {};
  const r = src.reflection && typeof src.reflection === 'object' ? src.reflection : {};
  const clampNum = (v, min, max, fb) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fb;
  };
  const cdM2 = clampNum(
    src.luminanceCdM2 ?? src.luminanceNits,
    10,
    20000,
    DEFAULT_LIGHT_CONFIG.luminanceCdM2
  );
  const nits = clampNum(src.luminanceNits ?? cdM2, 50, 5000, clampNum(cdM2, 50, 5000, 1000));
  const validFalloffs = ['natural', 'smooth', 'inverseSq', 'linear'];
  const falloffType = validFalloffs.includes(src.falloffType) ? src.falloffType : DEFAULT_LIGHT_CONFIG.falloffType;
  const validEmitterModes = ['surface', 'contour', 'directional'];
  const emitterMode = validEmitterModes.includes(src.emitterMode) ? src.emitterMode : DEFAULT_LIGHT_CONFIG.emitterMode;
  const normHex = (val, fb) => (typeof val === 'string' && val.trim() ? val.trim() : fb);
  return {
    emitterType: src.emitterType === 'spot' ? 'spot' : 'point',
    radius: clampNum(src.radius, 24, 4000, DEFAULT_LIGHT_CONFIG.radius),
    sourceSize: clampNum(src.sourceSize, 0, 80, DEFAULT_LIGHT_CONFIG.sourceSize),
    falloffType,
    angle: Number.isFinite(Number(src.angle)) ? Number(src.angle) : DEFAULT_LIGHT_CONFIG.angle,
    coneAngle: clampNum(src.coneAngle, 8, 172, DEFAULT_LIGHT_CONFIG.coneAngle),
    dispersion: clampNum(src.dispersion, 0, 100, DEFAULT_LIGHT_CONFIG.dispersion),
    color: normHex(src.color, DEFAULT_LIGHT_CONFIG.color),
    temperatureK: clampNum(src.temperatureK, 1800, 12000, DEFAULT_LIGHT_CONFIG.temperatureK),
    intensity: clampNum(src.intensity, 0, 300, DEFAULT_LIGHT_CONFIG.intensity),
    luminanceNits: nits,
    luminanceCdM2: cdM2,
    opacity: clampNum(src.opacity, 0, 1, DEFAULT_LIGHT_CONFIG.opacity),
    ambientDarkness: clampNum(src.ambientDarkness, 0, 0.96, DEFAULT_LIGHT_CONFIG.ambientDarkness),
    ambientColor: normHex(src.ambientColor, DEFAULT_LIGHT_CONFIG.ambientColor),
    hostObjectId: typeof src.hostObjectId === 'string' && src.hostObjectId.trim() ? src.hostObjectId.trim() : null,
    emitterMode,
    emitterSyncColor: typeof src.emitterSyncColor === 'boolean' ? src.emitterSyncColor : DEFAULT_LIGHT_CONFIG.emitterSyncColor,
    innerGlow: clampNum(src.innerGlow, 0, 100, DEFAULT_LIGHT_CONFIG.innerGlow),
    backlightEdgeOnly: typeof src.backlightEdgeOnly === 'boolean' ? src.backlightEdgeOnly : DEFAULT_LIGHT_CONFIG.backlightEdgeOnly,
    backlightEdgeWidth: clampNum(src.backlightEdgeWidth, 2, 40, DEFAULT_LIGHT_CONFIG.backlightEdgeWidth),
    shadow: {
      intensity: clampNum(s.intensity, 0, 100, DEFAULT_LIGHT_CONFIG.shadow.intensity),
      softness: clampNum(s.softness, 0, 100, DEFAULT_LIGHT_CONFIG.shadow.softness),
      gradientDistance: clampNum(s.gradientDistance, 10, 100, DEFAULT_LIGHT_CONFIG.shadow.gradientDistance),
      transparency: clampNum(s.transparency, 0, 100, DEFAULT_LIGHT_CONFIG.shadow.transparency),
      penumbraReach: clampNum(s.penumbraReach, 0, 100, DEFAULT_LIGHT_CONFIG.shadow.penumbraReach),
      color: normHex(s.color, DEFAULT_LIGHT_CONFIG.shadow.color),
    },
    reflection: {
      intensity: clampNum(r.intensity, 0, 100, DEFAULT_LIGHT_CONFIG.reflection.intensity),
      range: clampNum(r.range, 5, 100, DEFAULT_LIGHT_CONFIG.reflection.range),
      objectColorInfluence: clampNum(r.objectColorInfluence, 0, 100, DEFAULT_LIGHT_CONFIG.reflection.objectColorInfluence),
      rimIntensity: clampNum(r.rimIntensity, 0, 100, DEFAULT_LIGHT_CONFIG.reflection.rimIntensity),
    },
  };
}

export function getLightOrigin(obj) {
  if (!obj?.transform) return { x: 0, y: 0 };
  return {
    x: obj.transform.x + (obj.transform.width || 0) * 0.5,
    y: obj.transform.y + (obj.transform.height || 0) * 0.5,
  };
}

export function createLightObject(artboardId, layerId, cx, cy, opts = {}) {
  const light = normalizeLightConfig(opts.light || opts);
  const r = light.radius;
  const label = light.emitterType === 'spot' ? 'Holofote 2D' : 'Luz Pontual 2D';
  return {
    id: createId('obj'),
    name: opts.name || label,
    kind: 'light',
    artboardId,
    layerId,
    parentId: null,
    visible: true,
    locked: false,
    lockPosition: false,
    lockTransform: false,
    lockAppearance: false,
    lockContent: false,
    lockCanvasSelect: false,
    opacity: light.opacity,
    blendMode: 'normal',
    printable: true,
    exportable: true,
    transform: {
      x: cx - r,
      y: cy - r,
      width: r * 2,
      height: r * 2,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      flipX: false,
      flipY: false,
      pivotX: 0.5,
      pivotY: 0.5,
    },
    fill: createDefaultFill(light.color, 'none'),
    stroke: createDefaultStroke(light.color, 0),
    effects: [],
    light,
  };
}

export function cloneDeep(val) {
  return JSON.parse(JSON.stringify(val));
}

export function getCollectDescendants(doc, objectId) {
  const obj = doc.objects[objectId];
  if (!obj) return [];
  if (obj.kind !== 'group') return [objectId];
  const ids = [objectId];
  for (const cid of obj.childIds) {
    ids.push(...getCollectDescendants(doc, cid));
  }
  return ids;
}

export function duplicateObjectTree(doc, objectId, offset = 24, targetLayerId, targetParentId = null) {
  const nextDoc = cloneDeep(doc);
  const cloneRecursive = (srcId, parentId, isRoot) => {
    const orig = nextDoc.objects[srcId];
    if (!orig) return srcId;
    const newId = createId('obj');
    const cloned = cloneDeep(orig);
    cloned.id = newId;
    cloned.name = isRoot ? `${orig.name} (Cópia)` : orig.name;
    cloned.parentId = parentId;
    if (targetLayerId) cloned.layerId = targetLayerId;
    if (isRoot) {
      cloned.transform.x += offset;
      cloned.transform.y += offset;
    }
    if (cloned.kind === 'group') {
      cloned.childIds = cloned.childIds.map((cid) => cloneRecursive(cid, newId, false));
    }
    if (cloned.kind === 'light' && cloned.light) {
      cloned.light = { ...cloned.light, hostObjectId: null };
    }
    nextDoc.objects[newId] = cloned;
    return newId;
  };

  const origRoot = nextDoc.objects[objectId];
  const rootId = cloneRecursive(objectId, targetParentId ?? origRoot?.parentId ?? null, true);

  if (targetParentId && nextDoc.objects[targetParentId]?.kind === 'group') {
    nextDoc.objects[targetParentId].childIds.push(rootId);
  } else {
    const layer = nextDoc.layers.find((l) => l.id === (targetLayerId ?? origRoot?.layerId));
    if (layer) layer.objectIds.push(rootId);
  }

  return { nextDoc, rootId };
}

export function collectUsedColors(doc) {
  const colors = new Set();
  Object.values(doc.objects).forEach((obj) => {
    if (obj.kind === 'light' && obj.light?.color) {
      colors.add(obj.light.color.toUpperCase());
    }
    if (obj.fill?.type === 'solid') colors.add(obj.fill.color.toUpperCase());
    if (obj.fill?.type === 'linear' || obj.fill?.type === 'radial') {
      obj.fill.gradientStops.forEach((s) => colors.add(s.color.toUpperCase()));
    }
    if (obj.fill?.type === 'deformable' && Array.isArray(obj.fill.adgs?.stops)) {
      obj.fill.adgs.stops.forEach((s) => s?.color && colors.add(s.color.toUpperCase()));
    }
    if (obj.fill?.type === 'pattern' && obj.fill.patternId) {
      const pat = doc.patterns?.[obj.fill.patternId];
      if (pat) {
        if (pat.tile?.background) colors.add(pat.tile.background.toUpperCase());
        (pat.elements || []).forEach((pe) => {
          if (pe.fill?.type === 'solid' && pe.fill.color) colors.add(pe.fill.color.toUpperCase());
          if (pe.stroke?.width > 0 && pe.stroke.color) colors.add(pe.stroke.color.toUpperCase());
        });
      }
    }
    if (obj.stroke?.width > 0) colors.add(obj.stroke.color.toUpperCase());
    if (obj.kind === 'text' && obj.text) {
      if (obj.text.color) colors.add(obj.text.color.toUpperCase());
      if (obj.text.backgroundColor) colors.add(obj.text.backgroundColor.toUpperCase());
      (obj.text.runs || []).forEach((r) => {
        if (r?.style?.color) colors.add(r.style.color.toUpperCase());
        if (r?.style?.backgroundColor) colors.add(r.style.backgroundColor.toUpperCase());
        if (r?.style?.strokeColor && (r.style.strokeWidth ?? obj.text.strokeWidth) > 0) {
          colors.add(r.style.strokeColor.toUpperCase());
        }
      });
      (obj.text.spans || []).forEach((sp) => {
        if (sp.color) colors.add(sp.color.toUpperCase());
      });
    }
  });
  return Array.from(colors);
}

export function createEmptyDocument(name = 'Sem título', width = 1080, height = 1080) {
  const artId = createId('art');
  const layerId = createId('lyr');
  return {
    id: createId('doc'),
    name,
    version: '1.0.0',
    createdAt: Date.now(),
    updatedAt: Date.now(),
    artboards: [
      {
        id: artId,
        name: 'Prancheta 1',
        x: 120,
        y: 120,
        width,
        height,
        background: '#1E2028',
      },
    ],
    activeArtboardId: artId,
    layers: [
      createLayerObject({
        id: layerId,
        name: 'Camada 1',
        artboardId: artId,
      }),
    ],
    activeLayerId: layerId,
    objects: {},
    symbols: {},
    patterns: {},
    guides: [],
    grid: {
      visible: false,
      snap: false,
      type: 'square',
      spacing: 40,
      spacingX: 40,
      spacingY: 40,
      offsetX: 0,
      offsetY: 0,
      originX: 0,
      originY: 0,
      angle: 0,
      subdivisions: 4,
    },
    snap: {
      enabled: true,
      smartGuides: true,
      neuralProximity: true,
      proximityRangePx: 96,
      distancePx: 12,
      sensitivity: 1.0,
      strength: 'normal',
      zoomBased: true,
      bypassKey: 'Alt',
      angleStep: 15,
      customAngles: [],
      priorityOrder: ['vertex', 'endpoint', 'intersection', 'midpoint', 'segment', 'equalDist', 'dimensions', 'alignment', 'guide', 'grid'],
      toVertices: true,
      toEndpoints: true,
      toMidpoints: true,
      toSegments: true,
      toIntersections: true,
      toGeometricCenters: true,
      toCenter: true,
      toEdges: true,
      toCirclePoints: true,
      toArtboard: true,
      toGuides: true,
      toRulers: true,
      toGrid: true,
      toHorizontalAlign: true,
      toVerticalAlign: true,
      toAngles: true,
      toRelativeAngles: true,
      toHandles: true,
      toTangents: true,
      toPerpendicular: true,
      toVertexAlign: true,
      toSegmentAlign: true,
      toDistances: true,
      toDimensions: true,
      snapGroupMode: 'bounds',
      snapSelectedVertices: false,
      snapLockedObjects: false,
      snapHiddenObjects: false,
      snapOtherPaths: true,
      snapSamePath: true,
      toolOverrides: {},
    },
    showRulers: true,
    palette: ['#8B5CF6', '#A78BFA', '#38BDF8', '#22C55E', '#F59E0B', '#EF4444', '#F8FAFC', '#1E2028'],
    variables: [
      { id: createId('var'), name: 'Cor Primária', type: 'color', value: '#8B5CF6' },
      { id: createId('var'), name: 'Cor Destaque', type: 'color', value: '#38BDF8' },
    ],
    symmetryMode: 'none',
    pencilSmoothing: 45,
    pencilPrecision: 6,
    pencilBrushMode: 'free',
    brushConfig: { ...DEFAULT_BRUSH_CONFIG },
    penConfig: { ...DEFAULT_PEN_CONFIG },
  };
}

export function createSymbolFromSelection(doc, selectedIds, symbolName = 'Novo Símbolo') {
  if (selectedIds.length === 0) return null;
  const nextDoc = cloneDeep(doc);
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const symbolObjects = {};

  const collectSubtree = (id) => {
    const o = nextDoc.objects[id];
    if (!o) return;
    symbolObjects[id] = cloneDeep(o);
    if (o.kind === 'group') o.childIds.forEach(collectSubtree);
  };

  for (const id of selectedIds) {
    const o = nextDoc.objects[id];
    if (!o) continue;
    minX = Math.min(minX, o.transform.x);
    minY = Math.min(minY, o.transform.y);
    maxX = Math.max(maxX, o.transform.x + o.transform.width);
    maxY = Math.max(maxY, o.transform.y + o.transform.height);
    collectSubtree(id);
  }

  const width = Math.max(10, maxX - minX);
  const height = Math.max(10, maxY - minY);

  for (const id of selectedIds) {
    if (symbolObjects[id]) {
      symbolObjects[id].transform.x -= minX;
      symbolObjects[id].transform.y -= minY;
      symbolObjects[id].parentId = null;
    }
  }

  const symbolId = createId('sym');
  nextDoc.symbols[symbolId] = {
    id: symbolId,
    name: symbolName,
    objects: symbolObjects,
    rootIds: [...selectedIds],
    width,
    height,
  };

  const firstObj = nextDoc.objects[selectedIds[0]];
  const artboardId = firstObj?.artboardId ?? nextDoc.activeArtboardId;
  const layerId = firstObj?.layerId ?? nextDoc.activeLayerId;

  for (const id of selectedIds) {
    getCollectDescendants(nextDoc, id).forEach((did) => delete nextDoc.objects[did]);
    nextDoc.layers.forEach((l) => {
      l.objectIds = l.objectIds.filter((oid) => oid !== id);
    });
  }

  const instanceId = createId('obj');
  nextDoc.objects[instanceId] = {
    id: instanceId,
    name: symbolName,
    kind: 'symbolInstance',
    symbolId,
    artboardId,
    layerId,
    parentId: null,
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
      x: minX,
      y: minY,
      width,
      height,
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
  };
  const layer = nextDoc.layers.find((l) => l.id === layerId);
  if (layer) layer.objectIds.push(instanceId);

  return { nextDoc, symbolId, instanceId };
}

export function convertToSmartObject(doc, selectedIds, name = 'Objeto Inteligente') {
  if (selectedIds.length === 0) return null;
  const nextDoc = cloneDeep(doc);
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const embedded = {};

  const collect = (id) => {
    const o = nextDoc.objects[id];
    if (!o) return;
    embedded[id] = cloneDeep(o);
    if (o.kind === 'group') o.childIds.forEach(collect);
  };

  for (const id of selectedIds) {
    const o = nextDoc.objects[id];
    if (!o) continue;
    minX = Math.min(minX, o.transform.x);
    minY = Math.min(minY, o.transform.y);
    maxX = Math.max(maxX, o.transform.x + o.transform.width);
    maxY = Math.max(maxY, o.transform.y + o.transform.height);
    collect(id);
  }

  for (const id of selectedIds) {
    if (embedded[id]) {
      embedded[id].transform.x -= minX;
      embedded[id].transform.y -= minY;
      embedded[id].parentId = null;
    }
  }

  const firstObj = nextDoc.objects[selectedIds[0]];
  const artboardId = firstObj?.artboardId ?? nextDoc.activeArtboardId;
  const layerId = firstObj?.layerId ?? nextDoc.activeLayerId;

  for (const id of selectedIds) {
    getCollectDescendants(nextDoc, id).forEach((did) => delete nextDoc.objects[did]);
    nextDoc.layers.forEach((l) => {
      l.objectIds = l.objectIds.filter((oid) => oid !== id);
    });
  }

  const smartId = createId('obj');
  nextDoc.objects[smartId] = {
    id: smartId,
    name,
    kind: 'smartObject',
    embeddedObjects: embedded,
    rootIds: [...selectedIds],
    artboardId,
    layerId,
    parentId: null,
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
      x: minX,
      y: minY,
      width: Math.max(10, maxX - minX),
      height: Math.max(10, maxY - minY),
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
  };

  const layer = nextDoc.layers.find((l) => l.id === layerId);
  if (layer) layer.objectIds.push(smartId);

  return { nextDoc, smartId };
}
