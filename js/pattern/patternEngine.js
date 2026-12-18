import { createId } from '../core/id.js';
import { cloneDeep, createDefaultFill, createDefaultStroke, createShapeObject } from '../core/objectManager.js';
import { getObjectBBox, samplePathPoints } from '../geometry/math.js';
import { getSubpaths } from '../geometry/pathParser.js';
import { formatHex, parseColorString } from '../color/colorEngine.js';

export const PATTERN_CATEGORIES = [
  { id: 'all', label: 'Todos' },
  { id: 'meus', label: 'Meus Patterns' },
  { id: 'documento', label: 'Do Documento' },
  { id: 'recentes', label: 'Recentes' },
  { id: 'favoritos', label: 'Favoritos' },
  { id: 'geometrico', label: 'Geométricos' },
  { id: 'organico', label: 'Orgânicos' },
  { id: 'decorativo', label: 'Decorativos' },
  { id: 'tesselacao', label: 'Tesselações' },
  { id: 'radial', label: 'Radiais' },
  { id: 'abstrato', label: 'Abstratos' },
];

export const PATTERN_REPEAT_MODES = [
  { id: 'grid', label: 'Grade Regular (Grid)' },
  { id: 'brick', label: 'Tijolos (Brick)' },
  { id: 'halfDrop', label: 'Meia Queda (Half-Drop)' },
  { id: 'mirror', label: 'Espelhado (Mirror)' },
  { id: 'hexagonal', label: 'Hexagonal' },
  { id: 'radial', label: 'Radial' },
  { id: 'concentric', label: 'Circular / Concêntrico' },
  { id: 'spiral', label: 'Espiral' },
  { id: 'tessellation', label: 'Tesselação / Ladrilho' },
  { id: 'wallpaper', label: 'Grupo Cristalográfico (17)' },
  { id: 'procedural', label: 'Distribuição Procedural' },
  { id: 'custom', label: 'Vetores Personalizados' },
];

export const WALLPAPER_GROUPS = [
  { id: 'p1', label: 'p1 — Translação pura', desc: 'Apenas translação bidimensional' },
  { id: 'p2', label: 'p2 — Rotação 180°', desc: 'Centros de rotação de ordem 2' },
  { id: 'pm', label: 'pm — Reflexão paralela', desc: 'Eixos de espelhamento paralelos' },
  { id: 'pg', label: 'pg — Reflexão deslizante', desc: 'Glide reflection sem espelho puro' },
  { id: 'cm', label: 'cm — Reflexão + deslizamento', desc: 'Losango centrado com espelhos' },
  { id: 'pmm', label: 'pmm — 2 Espelhos ortogonais', desc: 'Reflexões X e Y + rotação 180°' },
  { id: 'pmg', label: 'pmg — Espelho + deslizamento', desc: 'Eixos paralelos e rotações 180°' },
  { id: 'pgg', label: 'pgg — 2 Deslizamentos ortogonais', desc: 'Duas reflexões deslizantes perpendiculares' },
  { id: 'cmm', label: 'cmm — Rede rômbica simétrica', desc: 'Reflexões ortogonais em rede centrada' },
  { id: 'p4', label: 'p4 — Rotação 90°', desc: 'Simetria quadrada rotacional pura' },
  { id: 'p4m', label: 'p4m — Quadrado completo (D4)', desc: 'Rotação 90° + espelhos a 0°, 45°, 90°' },
  { id: 'p4g', label: 'p4g — Rotação 90° + deslizamento', desc: 'Rotação 90° e reflexões diagonais' },
  { id: 'p3', label: 'p3 — Rotação 120°', desc: 'Simetria triangular rotacional pura' },
  { id: 'p3m1', label: 'p3m1 — Triangular com espelho', desc: 'Rotação 120° + reflexões nos eixos' },
  { id: 'p31m', label: 'p31m — Triangular alternada', desc: 'Rotação 120° + reflexões entre vértices' },
  { id: 'p6', label: 'p6 — Rotação 60°', desc: 'Simetria hexagonal rotacional pura' },
  { id: 'p6m', label: 'p6m — Hexagonal completa (D6)', desc: 'Rotação 60° + 6 eixos de reflexão' },
];

export const TESSELLATION_SHAPES = [
  { id: 'square', label: 'Quadrado' },
  { id: 'rect', label: 'Retângulo' },
  { id: 'triangle', label: 'Triângulo Equilátero' },
  { id: 'rhombus', label: 'Losango (60°/120°)' },
  { id: 'hexagon', label: 'Hexágono Regular' },
  { id: 'custom', label: 'Forma Personalizada' },
];

export const SYMMETRY_MODES = [
  { id: 'none', label: 'Nenhuma' },
  { id: 'horizontal', label: 'Espelhamento Horizontal' },
  { id: 'vertical', label: 'Espelhamento Vertical' },
  { id: 'diagonal', label: 'Simetria Diagonal' },
  { id: 'radial', label: 'Simetria Radial' },
  { id: 'rotational', label: 'Simetria Rotacional' },
  { id: 'translational', label: 'Simetria Translacional' },
  { id: 'alternate', label: 'Simetria Alternada' },
  { id: 'combined', label: 'Simetria Combinada' },
];

export const PROCEDURAL_DISTRIBUTIONS = [
  { id: 'regular', label: 'Regular com Variação' },
  { id: 'random', label: 'Aleatória (Seed)' },
  { id: 'pseudo', label: 'Pseudoaleatória (Quase-uniforme)' },
  { id: 'density', label: 'Por Densidade (Centro/Borda)' },
  { id: 'minDist', label: 'Por Distância Mínima (Poisson)' },
  { id: 'radial', label: 'Radial Dispersa' },
  { id: 'organic', label: 'Orgânica (Ruído Suave)' },
  { id: 'path', label: 'Orientada por Caminho' },
];

/**
 * Deterministic 32-bit PRNG (Mulberry32) so the exact same Seed produces identical distributions.
 */
export function createSeededRng(seed = 1337) {
  let a = (Number(seed) || 1) >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function createDefaultPatternInstance() {
  return {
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
  };
}

export function createDefaultPattern(overrides = {}) {
  const now = Date.now();
  const baseTileW = overrides.tile?.width ?? 120;
  const baseTileH = overrides.tile?.height ?? 120;
  const base = {
    id: overrides.id || createId('pat'),
    name: overrides.name || 'Novo Pattern',
    category: overrides.category || 'geometrico',
    customCategory: overrides.customCategory || '',
    favorite: Boolean(overrides.favorite),
    createdAt: overrides.createdAt || now,
    updatedAt: overrides.updatedAt || now,
    type: overrides.type || overrides.repeat?.mode || 'grid',
    tile: {
      width: Math.max(12, Number(baseTileW) || 120),
      height: Math.max(12, Number(baseTileH) || 120),
      offsetX: 0,
      offsetY: 0,
      originX: 0.5,
      originY: 0.5,
      overflowMode: 'wrap', // 'wrap' | 'visible' | 'clip'
      background: null,
      ...(overrides.tile || {}),
    },
    repeat: {
      mode: overrides.type || 'grid',
      spacingX: 0,
      spacingY: 0,
      cols: 5,
      rows: 5,
      offsetX: 0,
      offsetY: 0,
      brickRatio: 0.5,
      brickAxis: 'row', // 'row' | 'col'
      dropRatio: 0.5,
      mirrorMode: 'alternate', // 'horizontal' | 'vertical' | 'alternate' | 'both'
      hex: {
        radius: 64,
        orientation: 'pointy', // 'pointy' | 'flat'
        overlap: 0,
      },
      radial: {
        count: 8,
        totalAngle: 360,
        startAngle: 0,
        radius: 90,
        centerX: baseTileW / 2,
        centerY: baseTileH / 2,
        progressiveScale: 0,
        selfRotate: true,
        alternateMirror: false,
      },
      concentric: {
        rings: 3,
        perRing: 6,
        ringGap: 48,
        ringRotationStep: 15,
        progressiveScale: 10,
        alternateAngle: true,
      },
      spiral: {
        count: 24,
        radiusStart: 12,
        radiusStep: 6,
        angleStep: 28,
        totalAngle: 720,
        progressiveScale: 3,
        selfRotate: true,
        direction: 1,
      },
      customVectors: {
        ax: baseTileW,
        ay: 0,
        bx: 30,
        by: baseTileH,
      },
      tessellation: {
        shape: 'hexagon', // 'square' | 'rect' | 'triangle' | 'rhombus' | 'hexagon' | 'custom'
        edgeOffset: 0,
        edgeMirror: false,
        gapTolerance: 0.5,
      },
      wallpaperGroup: 'p4m',
      procedural: {
        distribution: 'pseudo',
        seed: 2026,
        count: 24,
        minDistance: 24,
        densityBias: 'center', // 'uniform' | 'center' | 'edges'
        variationPos: 18,
        variationRot: 35,
        variationScale: 25,
        variationColor: 20,
        variationOpacity: 15,
        pathAlign: 'tangent', // 'tangent' | 'perpendicular' | 'none'
        guidePath: [
          { x: -120, y: 0 },
          { x: -40, y: -70 },
          { x: 40, y: 70 },
          { x: 140, y: 0 },
        ],
      },
      ...(overrides.repeat || {}),
    },
    transform: {
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      skewX: 0,
      skewY: 0,
      mirrorX: false,
      mirrorY: false,
      ...(overrides.transform || {}),
    },
    progressive: {
      scaleStepPct: 0,
      rotateStepDeg: 0,
      opacityStepPct: 0,
      offsetStepX: 0,
      offsetStepY: 0,
      hueShiftStepDeg: 0,
      alternateScale: 1,
      alternateRotate: 0,
      alternateMirror: false,
      alternateColors: [],
      ...(overrides.progressive || {}),
    },
    symmetry: {
      mode: 'none',
      axes: 4,
      startAngle: 0,
      mirrorSegments: true,
      ...(overrides.symmetry || {}),
    },
    seamless: true,
    seamlessConfig: {
      enabled: true,
      wrapEdgeCopies: true,
      tolerance: 0.5,
      ...(overrides.seamlessConfig || {}),
    },
    view: {
      previewMode: 'grid', // 'cellOnly' | 'around' | 'grid' | 'infinite' | 'resultOnly'
      showTileBounds: true,
      showSnapZones: true,
      showContinuity: true,
      ...(overrides.view || {}),
    },
    elements: Array.isArray(overrides.elements) ? cloneDeep(overrides.elements) : [],
  };

  if (base.elements.length === 0 && !overrides.skipDefaultElement) {
    const s = createShapeObject('polygon', 'pat_art', 'pat_lyr', base.tile.width * 0.25, base.tile.height * 0.25, base.tile.width * 0.5, base.tile.height * 0.5, 'Forma');
    s.sides = 6;
    s.fill = createDefaultFill('#8B5CF6', 'solid');
    s.stroke = createDefaultStroke('#38BDF8', 2);
    base.elements.push(s);
  }
  return base;
}

export function normalizePattern(raw) {
  if (!raw || typeof raw !== 'object') return createDefaultPattern();
  const base = createDefaultPattern({ ...raw, skipDefaultElement: true });
  base.elements = Array.isArray(raw.elements) ? cloneDeep(raw.elements) : [];
  base.type = raw.repeat?.mode || raw.type || 'grid';
  base.repeat.mode = base.type;
  base.seamless = raw.seamless !== undefined ? Boolean(raw.seamless) : Boolean(base.seamlessConfig?.enabled);
  return base;
}

/**
 * Creates a reusable Pattern definition from currently selected document objects/groups.
 */
export function createPatternFromObjects(doc, selectedIds = [], name = 'Pattern da Seleção') {
  const validObjs = (selectedIds || []).map((id) => doc?.objects?.[id]).filter(Boolean);
  if (validObjs.length === 0) {
    return createDefaultPattern({ name });
  }

  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  validObjs.forEach((o) => {
    const b = getObjectBBox(o);
    minX = Math.min(minX, b.x);
    minY = Math.min(minY, b.y);
    maxX = Math.max(maxX, b.right);
    maxY = Math.max(maxY, b.bottom);
  });

  const width = Math.max(24, Math.round(maxX - minX));
  const height = Math.max(24, Math.round(maxY - minY));

  const elements = [];
  const flattenIntoCell = (obj, offsetX, offsetY) => {
    const cloned = cloneDeep(obj);
    if (cloned.kind === 'group') {
      (cloned.childIds || []).forEach((cid) => {
        const child = doc.objects[cid];
        if (child) flattenIntoCell(child, offsetX, offsetY);
      });
      return;
    }
    cloned.parentId = null;
    cloned.artboardId = 'pat_art';
    cloned.layerId = 'pat_lyr';
    cloned.transform.x -= offsetX;
    cloned.transform.y -= offsetY;
    elements.push(cloned);
  };

  validObjs.forEach((o) => flattenIntoCell(o, minX, minY));

  return createDefaultPattern({
    name,
    category: 'personalizado',
    tile: { width, height, offsetX: 0, offsetY: 0, overflowMode: 'wrap' },
    elements,
  });
}

/**
 * Generates symmetry transforms inside the fundamental cell for symmetry modes.
 */
export function buildCellSymmetryTransforms(pattern) {
  const sym = pattern.symmetry || { mode: 'none', axes: 4, startAngle: 0 };
  const w = Math.max(12, pattern.tile?.width || 100);
  const h = Math.max(12, pattern.tile?.height || 100);
  const cx = w / 2;
  const cy = h / 2;
  const mode = sym.mode || 'none';

  const idList = [{ sx: 1, sy: 1, rot: 0, tx: 0, ty: 0, cx, cy }];
  if (mode === 'none') return idList;

  if (mode === 'horizontal') {
    return [
      ...idList,
      { sx: -1, sy: 1, rot: 0, tx: 0, ty: 0, cx, cy },
    ];
  }
  if (mode === 'vertical') {
    return [
      ...idList,
      { sx: 1, sy: -1, rot: 0, tx: 0, ty: 0, cx, cy },
    ];
  }
  if (mode === 'diagonal') {
    return [
      ...idList,
      { sx: -1, sy: -1, rot: 90, tx: 0, ty: 0, cx, cy },
    ];
  }
  if (mode === 'translational') {
    return [
      ...idList,
      { sx: 1, sy: 1, rot: 0, tx: w * 0.5, ty: h * 0.5, cx, cy },
    ];
  }
  if (mode === 'alternate') {
    return [
      ...idList,
      { sx: -1, sy: 1, rot: 180, tx: 0, ty: 0, cx, cy },
    ];
  }
  if (mode === 'rotational' || mode === 'radial' || mode === 'combined') {
    const axes = Math.max(2, Math.min(24, Number(sym.axes) || 4));
    const start = Number(sym.startAngle) || 0;
    const out = [];
    for (let i = 0; i < axes; i++) {
      const ang = start + (360 / axes) * i;
      out.push({ sx: 1, sy: 1, rot: ang, tx: 0, ty: 0, cx, cy });
      if (mode === 'radial' || mode === 'combined') {
        out.push({ sx: -1, sy: 1, rot: ang, tx: 0, ty: 0, cx, cy });
      }
    }
    return out;
  }
  return idList;
}

/**
 * Generates exact 2D affine operations [sx, sy, rotDeg, txRatio, tyRatio] for all 17 crystallographic wallpaper groups.
 */
export function getWallpaperGroupOperations(groupId, tileW, tileH) {
  const hw = tileW / 2;
  const hh = tileH / 2;
  switch (groupId) {
    case 'p1':
      return [{ sx: 1, sy: 1, rot: 0, tx: 0, ty: 0 }];
    case 'p2':
      return [
        { sx: 1, sy: 1, rot: 0, tx: 0, ty: 0 },
        { sx: -1, sy: -1, rot: 0, tx: 0, ty: 0 },
      ];
    case 'pm':
      return [
        { sx: 1, sy: 1, rot: 0, tx: 0, ty: 0 },
        { sx: -1, sy: 1, rot: 0, tx: 0, ty: 0 },
      ];
    case 'pg':
      return [
        { sx: 1, sy: 1, rot: 0, tx: 0, ty: 0 },
        { sx: -1, sy: 1, rot: 0, tx: 0, ty: hh },
      ];
    case 'cm':
      return [
        { sx: 1, sy: 1, rot: 0, tx: 0, ty: 0 },
        { sx: -1, sy: 1, rot: 0, tx: 0, ty: 0 },
        { sx: 1, sy: 1, rot: 0, tx: hw, ty: hh },
        { sx: -1, sy: 1, rot: 0, tx: hw, ty: hh },
      ];
    case 'pmm':
      return [
        { sx: 1, sy: 1, rot: 0, tx: 0, ty: 0 },
        { sx: -1, sy: 1, rot: 0, tx: 0, ty: 0 },
        { sx: 1, sy: -1, rot: 0, tx: 0, ty: 0 },
        { sx: -1, sy: -1, rot: 0, tx: 0, ty: 0 },
      ];
    case 'pmg':
      return [
        { sx: 1, sy: 1, rot: 0, tx: 0, ty: 0 },
        { sx: -1, sy: 1, rot: 0, tx: 0, ty: 0 },
        { sx: 1, sy: -1, rot: 0, tx: hw, ty: hh },
        { sx: -1, sy: -1, rot: 0, tx: hw, ty: hh },
      ];
    case 'pgg':
      return [
        { sx: 1, sy: 1, rot: 0, tx: 0, ty: 0 },
        { sx: -1, sy: -1, rot: 0, tx: 0, ty: 0 },
        { sx: -1, sy: 1, rot: 0, tx: hw, ty: hh },
        { sx: 1, sy: -1, rot: 0, tx: hw, ty: hh },
      ];
    case 'cmm':
      return [
        { sx: 1, sy: 1, rot: 0, tx: 0, ty: 0 },
        { sx: -1, sy: 1, rot: 0, tx: 0, ty: 0 },
        { sx: 1, sy: -1, rot: 0, tx: 0, ty: 0 },
        { sx: -1, sy: -1, rot: 0, tx: 0, ty: 0 },
        { sx: 1, sy: 1, rot: 0, tx: hw, ty: hh },
        { sx: -1, sy: 1, rot: 0, tx: hw, ty: hh },
        { sx: 1, sy: -1, rot: 0, tx: hw, ty: hh },
        { sx: -1, sy: -1, rot: 0, tx: hw, ty: hh },
      ];
    case 'p4':
      return [0, 90, 180, 270].map((rot) => ({ sx: 1, sy: 1, rot, tx: 0, ty: 0 }));
    case 'p4m':
      return [0, 90, 180, 270].flatMap((rot) => [
        { sx: 1, sy: 1, rot, tx: 0, ty: 0 },
        { sx: -1, sy: 1, rot, tx: 0, ty: 0 },
      ]);
    case 'p4g':
      return [0, 90, 180, 270].flatMap((rot) => [
        { sx: 1, sy: 1, rot, tx: 0, ty: 0 },
        { sx: -1, sy: 1, rot: rot + 45, tx: hw * 0.5, ty: hh * 0.5 },
      ]);
    case 'p3':
      return [0, 120, 240].map((rot) => ({ sx: 1, sy: 1, rot, tx: 0, ty: 0 }));
    case 'p3m1':
      return [0, 120, 240].flatMap((rot) => [
        { sx: 1, sy: 1, rot, tx: 0, ty: 0 },
        { sx: -1, sy: 1, rot, tx: 0, ty: 0 },
      ]);
    case 'p31m':
      return [0, 120, 240].flatMap((rot) => [
        { sx: 1, sy: 1, rot, tx: 0, ty: 0 },
        { sx: -1, sy: 1, rot: rot + 30, tx: 0, ty: 0 },
      ]);
    case 'p6':
      return [0, 60, 120, 180, 240, 300].map((rot) => ({ sx: 1, sy: 1, rot, tx: 0, ty: 0 }));
    case 'p6m':
    default:
      return [0, 60, 120, 180, 240, 300].flatMap((rot) => [
        { sx: 1, sy: 1, rot, tx: 0, ty: 0 },
        { sx: -1, sy: 1, rot, tx: 0, ty: 0 },
      ]);
  }
}

/**
 * Computes periodic lattice basis vectors for tiling repeat modes so SVG <pattern>
 * or canvas viewports tile accurately with zero floating-point drift.
 */
export function getPatternLatticeMetrics(pattern) {
  const w = Math.max(12, Number(pattern.tile?.width) || 120);
  const h = Math.max(12, Number(pattern.tile?.height) || 120);
  const rep = pattern.repeat || {};
  const sx = Number(rep.spacingX) || 0;
  const sy = Number(rep.spacingY) || 0;
  const stepX = Math.max(8, w + sx);
  const stepY = Math.max(8, h + sy);
  const mode = rep.mode || pattern.type || 'grid';

  if (mode === 'brick') {
    const ratio = Number.isFinite(rep.brickRatio) ? rep.brickRatio : 0.5;
    if (rep.brickAxis === 'col') {
      return {
        periodic: true,
        ax: stepX,
        ay: stepY * ratio,
        bx: 0,
        by: stepY,
        superW: stepX * 2,
        superH: stepY,
      };
    }
    return {
      periodic: true,
      ax: stepX,
      ay: 0,
      bx: stepX * ratio,
      by: stepY,
      superW: stepX,
      superH: stepY * 2,
    };
  }

  if (mode === 'halfDrop') {
    const ratio = Number.isFinite(rep.dropRatio) ? rep.dropRatio : 0.5;
    return {
      periodic: true,
      ax: stepX,
      ay: stepY * ratio,
      bx: 0,
      by: stepY,
      superW: stepX * 2,
      superH: stepY,
    };
  }

  if (mode === 'mirror') {
    const m = rep.mirrorMode || 'alternate';
    const multX = m === 'vertical' ? 1 : 2;
    const multY = m === 'horizontal' ? 1 : 2;
    return {
      periodic: true,
      ax: stepX,
      ay: 0,
      bx: 0,
      by: stepY,
      superW: stepX * multX,
      superH: stepY * multY,
    };
  }

  if (mode === 'hexagonal') {
    const r = Math.max(12, Number(rep.hex?.radius) || Math.max(w, h) * 0.55);
    const overlap = Number(rep.hex?.overlap) || 0;
    const effR = Math.max(8, r - overlap);
    if (rep.hex?.orientation === 'flat') {
      const dx = effR * 1.5;
      const dy = effR * Math.sqrt(3);
      return {
        periodic: true,
        ax: dx,
        ay: dy / 2,
        bx: 0,
        by: dy,
        superW: dx * 2,
        superH: dy,
      };
    }
    const dx = effR * Math.sqrt(3);
    const dy = effR * 1.5;
    return {
      periodic: true,
      ax: dx,
      ay: 0,
      bx: dx / 2,
      by: dy,
      superW: dx,
      superH: dy * 2,
    };
  }

  if (mode === 'tessellation') {
    const shape = rep.tessellation?.shape || 'hexagon';
    if (shape === 'triangle') {
      const dx = stepX;
      const dy = stepY * 0.8660254;
      return { periodic: true, ax: dx, ay: 0, bx: dx * 0.5, by: dy, superW: dx, superH: dy * 2 };
    }
    if (shape === 'rhombus') {
      return { periodic: true, ax: stepX, ay: 0, bx: stepX * 0.5, by: stepY * 0.8660254, superW: stepX, superH: stepY * 1.7320508 };
    }
    if (shape === 'hexagon') {
      const dx = stepX;
      const dy = stepY * 0.8660254;
      return { periodic: true, ax: dx, ay: 0, bx: dx * 0.5, by: dy, superW: dx, superH: dy * 2 };
    }
    return { periodic: true, ax: stepX, ay: 0, bx: 0, by: stepY, superW: stepX, superH: stepY };
  }

  if (mode === 'wallpaper') {
    const g = rep.wallpaperGroup || 'p4m';
    if (['p3', 'p3m1', 'p31m', 'p6', 'p6m'].includes(g)) {
      const dx = stepX * 1.5;
      const dy = stepY * 1.7320508;
      return { periodic: true, ax: dx, ay: 0, bx: dx * 0.5, by: dy * 0.5, superW: dx, superH: dy };
    }
    return { periodic: true, ax: stepX, ay: 0, bx: 0, by: stepY, superW: stepX, superH: stepY };
  }

  if (mode === 'custom') {
    const cv = rep.customVectors || { ax: stepX, ay: 0, bx: 0, by: stepY };
    const ax = Number(cv.ax) || stepX;
    const ay = Number(cv.ay) || 0;
    const bx = Number(cv.bx) || 0;
    const by = Number(cv.by) || stepY;
    return {
      periodic: true,
      ax,
      ay,
      bx,
      by,
      superW: Math.max(stepX, Math.abs(ax) + Math.abs(bx)),
      superH: Math.max(stepY, Math.abs(ay) + Math.abs(by)),
    };
  }

  if (mode === 'radial' || mode === 'concentric' || mode === 'spiral' || mode === 'procedural') {
    const span = Math.max(w * 3, h * 3, (rep.radial?.radius || 90) * 2.6, (rep.concentric?.rings || 3) * (rep.concentric?.ringGap || 48) * 2.2);
    return { periodic: false, ax: span, ay: 0, bx: 0, by: span, superW: span, superH: span };
  }

  return {
    periodic: true,
    ax: stepX,
    ay: 0,
    bx: 0,
    by: stepY,
    superW: stepX,
    superH: stepY,
  };
}

function applyProgressiveStep(inst, prog, idx, row, col) {
  const sStep = (Number(prog?.scaleStepPct) || 0) / 100;
  const rStep = Number(prog?.rotateStepDeg) || 0;
  const oStep = (Number(prog?.opacityStepPct) || 0) / 100;
  const oxStep = Number(prog?.offsetStepX) || 0;
  const oyStep = Number(prog?.offsetStepY) || 0;
  const hueStep = Number(prog?.hueShiftStepDeg) || 0;
  const isAlt = (Math.abs(row + col) % 2) === 1;

  const altScale = isAlt && Number.isFinite(prog?.alternateScale) ? prog.alternateScale : 1;
  const altRot = isAlt ? (Number(prog?.alternateRotate) || 0) : 0;
  const altMirror = isAlt && Boolean(prog?.alternateMirror);
  const altColors = Array.isArray(prog?.alternateColors) ? prog.alternateColors.filter(Boolean) : [];
  const colorOverride = altColors.length > 0 ? altColors[Math.abs(idx) % altColors.length] : null;

  return {
    ...inst,
    x: inst.x + idx * oxStep,
    y: inst.y + idx * oyStep,
    scaleX: Math.max(0.08, inst.scaleX * (1 + idx * sStep) * altScale * (altMirror ? -1 : 1)),
    scaleY: Math.max(0.08, inst.scaleY * (1 + idx * sStep) * altScale),
    rotation: inst.rotation + idx * rStep + altRot,
    opacity: Math.max(0.05, Math.min(1, inst.opacity * (1 - idx * oStep))),
    hueShift: (inst.hueShift || 0) + idx * hueStep,
    colorOverride,
  };
}

/**
 * Computes culled virtual pattern instances covering `boundsRect` (without duplicating document objects).
 * Supports thousands of virtual instances smoothly by strictly culling outside boundsRect.
 */
export function buildPatternInstances(pattern, boundsRect = { x: -240, y: -240, width: 720, height: 720 }, options = {}) {
  const w = Math.max(12, Number(pattern.tile?.width) || 120);
  const h = Math.max(12, Number(pattern.tile?.height) || 120);
  const rep = pattern.repeat || {};
  const prog = pattern.progressive || {};
  const mode = rep.mode || pattern.type || 'grid';
  const maxInstances = options.maxInstances || 1200;
  const instances = [];

  const minX = boundsRect.x - w * 1.5;
  const minY = boundsRect.y - h * 1.5;
  const maxX = boundsRect.x + boundsRect.width + w * 1.5;
  const maxY = boundsRect.y + boundsRect.height + h * 1.5;

  const pushIfVisible = (inst) => {
    if (instances.length >= maxInstances) return;
    if (options.cull !== false) {
      if (inst.x < minX || inst.x > maxX || inst.y < minY || inst.y > maxY) return;
    }
    instances.push(inst);
  };

  if (mode === 'radial') {
    const rCfg = rep.radial || {};
    const count = Math.max(1, Math.min(360, Number(rCfg.count) || 8));
    const totalAngle = Number(rCfg.totalAngle) || 360;
    const startAngle = Number(rCfg.startAngle) || 0;
    const radius = Number(rCfg.radius) ?? 90;
    const cx = Number.isFinite(rCfg.centerX) ? rCfg.centerX : w / 2;
    const cy = Number.isFinite(rCfg.centerY) ? rCfg.centerY : h / 2;
    const denom = Math.abs(totalAngle) >= 360 ? count : Math.max(1, count - 1);

    for (let i = 0; i < count; i++) {
      const angDeg = startAngle + (totalAngle / denom) * i;
      const rad = (angDeg * Math.PI) / 180;
      const scaleProg = 1 + i * ((Number(rCfg.progressiveScale) || 0) / 100);
      const mirror = rCfg.alternateMirror && i % 2 === 1 ? -1 : 1;
      const base = {
        index: i,
        row: 0,
        col: i,
        x: cx + Math.cos(rad) * radius - w / 2,
        y: cy + Math.sin(rad) * radius - h / 2,
        scaleX: Math.max(0.08, scaleProg) * mirror,
        scaleY: Math.max(0.08, scaleProg),
        rotation: rCfg.selfRotate !== false ? angDeg + 90 : 0,
        opacity: 1,
        hueShift: 0,
      };
      pushIfVisible(applyProgressiveStep(base, prog, i, 0, i));
    }
    return instances;
  }

  if (mode === 'concentric') {
    const cCfg = rep.concentric || {};
    const rings = Math.max(1, Math.min(30, Number(cCfg.rings) || 3));
    const perRing = Math.max(1, Math.min(72, Number(cCfg.perRing) || 6));
    const ringGap = Number(cCfg.ringGap) || 48;
    const rotStep = Number(cCfg.ringRotationStep) || 15;
    const progScale = (Number(cCfg.progressiveScale) || 0) / 100;
    const cx = w / 2;
    const cy = h / 2;
    let idx = 0;

    for (let r = 0; r < rings; r++) {
      const radius = (r + 1) * ringGap;
      const countThisRing = Math.max(3, Math.round(perRing * (1 + r * 0.35)));
      const ringOffsetDeg = (cCfg.alternateAngle && r % 2 === 1 ? 180 / countThisRing : 0) + r * rotStep;
      const ringScale = Math.max(0.15, 1 + r * progScale);
      for (let k = 0; k < countThisRing; k++) {
        const angDeg = ringOffsetDeg + (360 / countThisRing) * k;
        const rad = (angDeg * Math.PI) / 180;
        const base = {
          index: idx,
          row: r,
          col: k,
          x: cx + Math.cos(rad) * radius - w / 2,
          y: cy + Math.sin(rad) * radius - h / 2,
          scaleX: ringScale,
          scaleY: ringScale,
          rotation: angDeg + 90,
          opacity: 1,
          hueShift: 0,
        };
        pushIfVisible(applyProgressiveStep(base, prog, idx, r, k));
        idx++;
      }
    }
    return instances;
  }

  if (mode === 'spiral') {
    const sCfg = rep.spiral || {};
    const count = Math.max(1, Math.min(500, Number(sCfg.count) || 24));
    const rStart = Number(sCfg.radiusStart) || 12;
    const rStep = Number(sCfg.radiusStep) || 6;
    const aStep = Number(sCfg.angleStep) || 28;
    const dir = Number(sCfg.direction) === -1 ? -1 : 1;
    const progScale = (Number(sCfg.progressiveScale) || 0) / 100;
    const cx = w / 2;
    const cy = h / 2;

    for (let i = 0; i < count; i++) {
      const radius = rStart + i * rStep;
      const angDeg = dir * i * aStep;
      const rad = (angDeg * Math.PI) / 180;
      const s = Math.max(0.1, 1 + i * progScale);
      const base = {
        index: i,
        row: 0,
        col: i,
        x: cx + Math.cos(rad) * radius - w / 2,
        y: cy + Math.sin(rad) * radius - h / 2,
        scaleX: s,
        scaleY: s,
        rotation: sCfg.selfRotate !== false ? angDeg + 90 : 0,
        opacity: 1,
        hueShift: 0,
      };
      pushIfVisible(applyProgressiveStep(base, prog, i, 0, i));
    }
    return instances;
  }

  if (mode === 'procedural') {
    const pCfg = rep.procedural || {};
    const rng = createSeededRng(pCfg.seed ?? 2026);
    const distMode = pCfg.distribution || 'pseudo';
    const count = Math.max(1, Math.min(500, Number(pCfg.count) || 24));
    const spanW = Math.max(w * 2, boundsRect.width || w * 4);
    const spanH = Math.max(h * 2, boundsRect.height || h * 4);
    const minDist = Math.max(4, Number(pCfg.minDistance) || 20);
    const vPos = Number(pCfg.variationPos) || 0;
    const vRot = Number(pCfg.variationRot) || 0;
    const vScale = (Number(pCfg.variationScale) || 0) / 100;
    const vColor = Number(pCfg.variationColor) || 0;
    const vOp = (Number(pCfg.variationOpacity) || 0) / 100;

    if (distMode === 'path' && Array.isArray(pCfg.guidePath) && pCfg.guidePath.length >= 2) {
      const pts = pCfg.guidePath;
      const samples = [];
      let totalLen = 0;
      for (let i = 0; i < pts.length - 1; i++) {
        totalLen += Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y);
      }
      totalLen = Math.max(1, totalLen);
      for (let i = 0; i < count; i++) {
        const targetDist = (i / Math.max(1, count - 1)) * totalLen;
        let acc = 0;
        let px = pts[0].x, py = pts[0].y, tangDeg = 0;
        for (let s = 0; s < pts.length - 1; s++) {
          const segLen = Math.hypot(pts[s + 1].x - pts[s].x, pts[s + 1].y - pts[s].y);
          if (acc + segLen >= targetDist || s === pts.length - 2) {
            const t = segLen > 1e-6 ? Math.max(0, Math.min(1, (targetDist - acc) / segLen)) : 0;
            px = pts[s].x + (pts[s + 1].x - pts[s].x) * t;
            py = pts[s].y + (pts[s + 1].y - pts[s].y) * t;
            tangDeg = (Math.atan2(pts[s + 1].y - pts[s].y, pts[s + 1].x - pts[s].x) * 180) / Math.PI;
            break;
          }
          acc += segLen;
        }
        const alignRot = pCfg.pathAlign === 'perpendicular' ? tangDeg + 90 : pCfg.pathAlign === 'none' ? 0 : tangDeg;
        const base = {
          index: i,
          row: 0,
          col: i,
          x: px + (rng() - 0.5) * vPos - w / 2,
          y: py + (rng() - 0.5) * vPos - h / 2,
          scaleX: Math.max(0.15, 1 + (rng() - 0.5) * vScale),
          scaleY: Math.max(0.15, 1 + (rng() - 0.5) * vScale),
          rotation: alignRot + (rng() - 0.5) * vRot,
          opacity: Math.max(0.1, Math.min(1, 1 - rng() * vOp)),
          hueShift: (rng() - 0.5) * vColor * 2,
        };
        samples.push(applyProgressiveStep(base, prog, i, 0, i));
      }
      return samples;
    }

    const placed = [];
    const maxAttempts = count * 14;
    let attempts = 0;
    while (placed.length < count && attempts < maxAttempts) {
      attempts++;
      const i = placed.length;
      let px = 0;
      let py = 0;
      if (distMode === 'regular' || distMode === 'pseudo') {
        const cols = Math.max(1, Math.ceil(Math.sqrt(count * (spanW / spanH))));
        const rows = Math.max(1, Math.ceil(count / cols));
        const c = i % cols;
        const r = Math.floor(i / cols);
        px = boundsRect.x + ((c + 0.5) / cols) * spanW + (rng() - 0.5) * vPos * 1.4;
        py = boundsRect.y + ((r + 0.5) / rows) * spanH + (rng() - 0.5) * vPos * 1.4;
      } else if (distMode === 'radial') {
        const ang = rng() * Math.PI * 2;
        const rad = Math.sqrt(rng()) * Math.min(spanW, spanH) * 0.45;
        px = boundsRect.x + spanW / 2 + Math.cos(ang) * rad;
        py = boundsRect.y + spanH / 2 + Math.sin(ang) * rad;
      } else if (distMode === 'density') {
        const u = (rng() + rng()) / 2;
        const v = (rng() + rng()) / 2;
        if (pCfg.densityBias === 'edges') {
          px = boundsRect.x + (u < 0.5 ? u * 0.6 : 0.4 + u * 0.6) * spanW;
          py = boundsRect.y + (v < 0.5 ? v * 0.6 : 0.4 + v * 0.6) * spanH;
        } else {
          px = boundsRect.x + u * spanW;
          py = boundsRect.y + v * spanH;
        }
      } else if (distMode === 'organic') {
        const t = i * 2.39996323; // Golden angle phyllotaxis
        const rad = Math.sqrt((i + 0.5) / count) * Math.min(spanW, spanH) * 0.48;
        px = boundsRect.x + spanW / 2 + Math.cos(t) * rad + (rng() - 0.5) * vPos;
        py = boundsRect.y + spanH / 2 + Math.sin(t) * rad + (rng() - 0.5) * vPos;
      } else {
        px = boundsRect.x + rng() * spanW;
        py = boundsRect.y + rng() * spanH;
      }

      if (distMode === 'minDist') {
        const tooClose = placed.some((p) => Math.hypot(p.x - (px - w / 2), p.y - (py - h / 2)) < minDist);
        if (tooClose) continue;
      }

      const sc = Math.max(0.15, 1 + (rng() - 0.5) * vScale * 2);
      const base = {
        index: i,
        row: 0,
        col: i,
        x: px - w / 2,
        y: py - h / 2,
        scaleX: sc,
        scaleY: sc,
        rotation: (rng() - 0.5) * vRot * 2,
        opacity: Math.max(0.1, Math.min(1, 1 - rng() * vOp)),
        hueShift: (rng() - 0.5) * vColor * 2,
      };
      placed.push(applyProgressiveStep(base, prog, i, 0, i));
    }
    return placed;
  }

  // Periodic lattice repeat modes: grid, brick, halfDrop, mirror, hexagonal, tessellation, wallpaper, custom
  const lattice = getPatternLatticeMetrics(pattern);
  const { ax, ay, bx, by } = lattice;
  const det = ax * by - ay * bx;

  // Estimate row/col loop bounds covering boundsRect via inverse lattice transform
  let colMin = -3, colMax = 3, rowMin = -3, rowMax = 3;
  if (Math.abs(det) > 1e-4) {
    const corners = [
      { x: minX, y: minY },
      { x: maxX, y: minY },
      { x: maxX, y: maxY },
      { x: minX, y: maxY },
    ];
    let uMin = Infinity, uMax = -Infinity, vMin = Infinity, vMax = -Infinity;
    corners.forEach((c) => {
      const u = (c.x * by - c.y * bx) / det;
      const v = (-c.x * ay + c.y * ax) / det;
      uMin = Math.min(uMin, u);
      uMax = Math.max(uMax, u);
      vMin = Math.min(vMin, v);
      vMax = Math.max(vMax, v);
    });
    colMin = Math.max(-60, Math.floor(uMin) - 1);
    colMax = Math.min(60, Math.ceil(uMax) + 1);
    rowMin = Math.max(-60, Math.floor(vMin) - 1);
    rowMax = Math.min(60, Math.ceil(vMax) + 1);
  }

  // Clamp finite grid when previewMode === 'around' or 'cellOnly'
  if (options.fixedColsRows) {
    const cLim = Math.max(1, Number(rep.cols) || 5);
    const rLim = Math.max(1, Number(rep.rows) || 5);
    colMin = -Math.floor(cLim / 2);
    colMax = Math.floor((cLim - 1) / 2);
    rowMin = -Math.floor(rLim / 2);
    rowMax = Math.floor((rLim - 1) / 2);
  }

  const mirrorMode = rep.mirrorMode || 'alternate';
  const tessShape = rep.tessellation?.shape || 'hexagon';
  const wpOps = mode === 'wallpaper' ? getWallpaperGroupOperations(rep.wallpaperGroup || 'p4m', w, h) : null;

  let idx = 0;
  for (let row = rowMin; row <= rowMax; row++) {
    for (let col = colMin; col <= colMax; col++) {
      const baseX = col * ax + row * bx + (Number(rep.offsetX) || 0);
      const baseY = col * ay + row * by + (Number(rep.offsetY) || 0);

      let sx = 1;
      let sy = 1;
      let rot = 0;

      if (mode === 'mirror') {
        const flipC = Math.abs(col) % 2 === 1;
        const flipR = Math.abs(row) % 2 === 1;
        if (mirrorMode === 'horizontal' && flipC) sx = -1;
        else if (mirrorMode === 'vertical' && flipR) sy = -1;
        else if (mirrorMode === 'both') {
          if (flipC) sx = -1;
          if (flipR) sy = -1;
        } else if (mirrorMode === 'alternate') {
          if (flipC) sx = -1;
          if (flipR) sy = -1;
        }
      } else if (mode === 'tessellation' && tessShape === 'triangle') {
        // Alternate inverted triangles fill plane with 0 gaps
        if ((Math.abs(row + col) % 2) === 1) {
          sy = -1;
          rot = 0;
        }
      }

      if (wpOps) {
        wpOps.forEach((op, opIdx) => {
          const inst = applyProgressiveStep(
            {
              index: idx,
              opIndex: opIdx,
              row,
              col,
              x: baseX + op.tx,
              y: baseY + op.ty,
              scaleX: op.sx,
              scaleY: op.sy,
              rotation: op.rot,
              opacity: 1,
              hueShift: 0,
            },
            prog,
            idx,
            row,
            col
          );
          pushIfVisible(inst);
        });
      } else {
        const inst = applyProgressiveStep(
          {
            index: idx,
            row,
            col,
            x: baseX,
            y: baseY,
            scaleX: sx,
            scaleY: sy,
            rotation: rot,
            opacity: 1,
            hueShift: 0,
          },
          prog,
          idx,
          row,
          col
        );
        pushIfVisible(inst);
      }
      idx++;
      if (instances.length >= maxInstances) return instances;
    }
  }

  return instances;
}

/**
 * Geometric continuity & tessellation validator with floating-point tolerance.
 * Detects overflowing edges, missing wrap pairs, gaps, and excessive cell overlaps.
 */
export function validatePatternContinuity(pattern) {
  const w = Math.max(12, Number(pattern.tile?.width) || 120);
  const h = Math.max(12, Number(pattern.tile?.height) || 120);
  const tol = Math.max(0.05, Number(pattern.seamlessConfig?.tolerance) || 0.5);
  const rep = pattern.repeat || {};
  const sx = Number(rep.spacingX) || 0;
  const sy = Number(rep.spacingY) || 0;
  const issues = [];
  const edgeCrossings = [];

  if (sx > tol || sy > tol) {
    issues.push({
      kind: 'gap',
      severity: 'warning',
      message: `Espaçamento positivo (${sx}×${sy}px) cria lacunas entre as células.`,
    });
  }
  if (sx < -w * 0.4 || sy < -h * 0.4) {
    issues.push({
      kind: 'overlap',
      severity: 'warning',
      message: `Espaçamento negativo acentuado (${sx}×${sy}px) gera sobreposição entre células.`,
    });
  }

  (pattern.elements || []).forEach((elObj) => {
    const b = getObjectBBox(elObj);
    const crossL = b.x < -tol;
    const crossR = b.right > w + tol;
    const crossT = b.y < -tol;
    const crossB = b.bottom > h + tol;
    if (crossL || crossR || crossT || crossB) {
      edgeCrossings.push({
        id: elObj.id,
        name: elObj.name || 'Elemento',
        crossL,
        crossR,
        crossT,
        crossB,
      });
    }
  });

  if (edgeCrossings.length > 0 && pattern.tile?.overflowMode === 'clip') {
    issues.push({
      kind: 'mismatch',
      severity: 'error',
      message: `${edgeCrossings.length} elemento(s) cruzam a borda com modo "Recortar", causando cortes visíveis nas emendas.`,
    });
  } else if (edgeCrossings.length > 0 && pattern.seamlessConfig?.wrapEdgeCopies !== false) {
    issues.push({
      kind: 'wrapOk',
      severity: 'info',
      message: `${edgeCrossings.length} elemento(s) atravessam bordas e recebem réplica sincronizada Seamless 3×3.`,
    });
  }

  if (rep.mode === 'tessellation' && rep.tessellation?.shape === 'custom') {
    const hasPath = (pattern.elements || []).some((e) => e.kind === 'path' || e.kind === 'shape');
    if (!hasPath) {
      issues.push({
        kind: 'empty',
        severity: 'error',
        message: 'Tesselação personalizada precisa de pelo menos um caminho ou forma na célula.',
      });
    }
  }

  const isSeamlessValid = !issues.some((i) => i.severity === 'error') && sx <= tol && sy <= tol;

  return {
    isSeamlessValid,
    edgeCrossings,
    issues,
  };
}

/**
 * Snaps elements near cell borders cleanly to exact border alignment or wraps overflowing bounds.
 */
export function snapPatternElementsToBorders(pattern, tolerance = 6) {
  const next = cloneDeep(pattern);
  const w = next.tile.width;
  const h = next.tile.height;
  let snappedCount = 0;

  next.elements.forEach((elObj) => {
    const b = getObjectBBox(elObj);
    if (Math.abs(b.x) <= tolerance) {
      elObj.transform.x -= b.x;
      snappedCount++;
    } else if (Math.abs(b.right - w) <= tolerance) {
      elObj.transform.x += w - b.right;
      snappedCount++;
    }
    if (Math.abs(b.y) <= tolerance) {
      elObj.transform.y -= b.y;
      snappedCount++;
    } else if (Math.abs(b.bottom - h) <= tolerance) {
      elObj.transform.y += h - b.bottom;
      snappedCount++;
    }
  });

  next.updatedAt = Date.now();
  return { pattern: next, snappedCount };
}

/**
 * Collects all distinct colors used inside a Pattern's elements.
 */
export function getPatternColors(pattern) {
  const set = new Set();
  const addCol = (c) => {
    const p = parseColorString(c);
    if (p.ok) set.add(formatHex(p, { includeHash: true }));
  };
  if (pattern?.tile?.background) addCol(pattern.tile.background);
  (pattern?.elements || []).forEach((elObj) => {
    if (elObj.fill?.type === 'solid') addCol(elObj.fill.color);
    if (elObj.fill?.type === 'linear' || elObj.fill?.type === 'radial') {
      (elObj.fill.gradientStops || []).forEach((s) => addCol(s.color));
    }
    if (elObj.stroke?.width > 0) addCol(elObj.stroke.color);
    if (elObj.kind === 'text' && elObj.text) {
      addCol(elObj.text.color);
      (elObj.text.runs || []).forEach((r) => {
        if (r.style?.color) addCol(r.style.color);
        if (r.style?.backgroundColor) addCol(r.style.backgroundColor);
      });
    }
  });
  return Array.from(set);
}

/**
 * Globally replaces a specific color across all elements inside a Pattern, preserving opacity/geometry.
 */
export function replacePatternColor(pattern, fromColor, toColor) {
  const next = cloneDeep(pattern);
  const fromNorm = parseColorString(fromColor);
  const toNorm = parseColorString(toColor);
  if (!fromNorm.ok || !toNorm.ok) return next;
  const fromHex = formatHex(fromNorm, { includeHash: true }).toUpperCase();
  const toHex = formatHex(toNorm, { includeHash: true });
  const match = (c) => {
    const p = parseColorString(c);
    return p.ok && formatHex(p, { includeHash: true }).toUpperCase() === fromHex;
  };

  if (next.tile?.background && match(next.tile.background)) {
    next.tile.background = toHex;
  }
  (next.elements || []).forEach((elObj) => {
    if (elObj.fill?.type === 'solid' && match(elObj.fill.color)) elObj.fill.color = toHex;
    (elObj.fill?.gradientStops || []).forEach((s) => {
      if (match(s.color)) s.color = toHex;
    });
    if (elObj.stroke?.color && match(elObj.stroke.color)) elObj.stroke.color = toHex;
    if (elObj.kind === 'text' && elObj.text) {
      if (match(elObj.text.color)) elObj.text.color = toHex;
      (elObj.text.runs || []).forEach((r) => {
        if (r.style?.color && match(r.style.color)) r.style.color = toHex;
        if (r.style?.backgroundColor && match(r.style.backgroundColor)) r.style.backgroundColor = toHex;
      });
    }
  });
  next.updatedAt = Date.now();
  return next;
}

/**
 * Applies a color palette sequentially across all elements in a Pattern.
 */
export function applyPaletteToPattern(pattern, palette = []) {
  if (!Array.isArray(palette) || palette.length === 0) return pattern;
  const next = cloneDeep(pattern);
  (next.elements || []).forEach((elObj, idx) => {
    const c = palette[idx % palette.length];
    const sc = palette[(idx + 1) % palette.length];
    if (elObj.fill && elObj.fill.type !== 'none') {
      if (elObj.fill.type === 'solid') elObj.fill.color = c;
      else if (elObj.fill.gradientStops?.length >= 2) {
        elObj.fill.gradientStops[0].color = c;
        elObj.fill.gradientStops[elObj.fill.gradientStops.length - 1].color = sc;
      }
    }
    if (elObj.stroke && elObj.stroke.width > 0) {
      elObj.stroke.color = sc;
    }
    if (elObj.kind === 'text' && elObj.text) {
      elObj.text.color = c;
    }
  });
  next.updatedAt = Date.now();
  return next;
}

/**
 * Shifts a hex color hue by degrees (for progressive chromatic variations).
 */
export function shiftColorHue(colorStr, deg = 0) {
  if (!deg || Math.abs(deg) < 0.5) return colorStr;
  const p = parseColorString(colorStr);
  if (!p.ok) return colorStr;
  const r = p.r / 255, g = p.g / 255, b = p.b / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  let h = 0, s = 0;
  const l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
    else if (max === g) h = ((b - r) / d + 2) / 6;
    else h = ((r - g) / d + 4) / 6;
  }
  const h2 = (((h * 360 + deg) % 360) + 360) % 360 / 360;
  const hue2rgb = (p1, q1, t1) => {
    let t = t1;
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p1 + (q1 - p1) * 6 * t;
    if (t < 1 / 2) return q1;
    if (t < 2 / 3) return p1 + (q1 - p1) * (2 / 3 - t) * 6;
    return p1;
  };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const pp = 2 * l - q;
  return formatHex(
    {
      r: Math.round(hue2rgb(pp, q, h2 + 1 / 3) * 255),
      g: Math.round(hue2rgb(pp, q, h2) * 255),
      b: Math.round(hue2rgb(pp, q, h2 - 1 / 3) * 255),
      a: p.a,
    },
    { includeHash: true }
  );
}

/**
 * Helper to serialize/deserialize individual `.ilpat` pattern files.
 */
export function serializePatternFile(pattern) {
  return JSON.stringify(
    {
      format: 'illustra-pattern',
      version: '1.0.0',
      exportedAt: Date.now(),
      pattern: normalizePattern(pattern),
    },
    null,
    2
  );
}

export function parsePatternFile(raw) {
  try {
    const data = JSON.parse(raw);
    const pat = data?.format === 'illustra-pattern' && data.pattern ? data.pattern : data;
    if (!pat || typeof pat !== 'object' || !pat.tile) {
      return { ok: false, error: 'Arquivo de Pattern inválido.' };
    }
    const normalized = normalizePattern({ ...pat, id: createId('pat') });
    return { ok: true, pattern: normalized };
  } catch (err) {
    return { ok: false, error: err?.message || 'Erro ao ler Pattern.' };
  }
}

/**
 * Builds local path geometry points for any cell element (useful for bounding/snap).
 */
export function sampleCellElementPoints(elObj) {
  if (!elObj) return [];
  if (elObj.kind === 'path' || elObj.kind === 'shape') {
    const subs = elObj.kind === 'path' ? getSubpaths(elObj) : [{ anchors: [], closed: true }];
    return subs.flatMap((sp) => samplePathPoints(sp.anchors, sp.closed, 10));
  }
  return [];
}
