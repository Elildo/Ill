import { createId } from '../core/id.js';
import {
  createDefaultFill,
  createDefaultStroke,
  createPathObject,
  createShapeObject,
} from '../core/objectManager.js';
import { createDefaultPattern, createSeededRng } from './patternEngine.js';

export const PATTERN_GENERATOR_TYPES = [
  { id: 'geometric', label: 'Geométrico', category: 'geometrico' },
  { id: 'floral', label: 'Floral', category: 'organico' },
  { id: 'mandala', label: 'Mandala', category: 'radial' },
  { id: 'radial', label: 'Radial', category: 'radial' },
  { id: 'hexagonal', label: 'Hexagonal', category: 'geometrico' },
  { id: 'triangular', label: 'Triangular', category: 'tesselacao' },
  { id: 'circular', label: 'Circular', category: 'geometrico' },
  { id: 'spiral', label: 'Espiral', category: 'abstrato' },
  { id: 'tessellation', label: 'Tesselação', category: 'tesselacao' },
  { id: 'lines', label: 'Linhas Paralelas', category: 'geometrico' },
  { id: 'waves', label: 'Ondas', category: 'organico' },
  { id: 'grid', label: 'Grade', category: 'geometrico' },
  { id: 'mosaic', label: 'Mosaico', category: 'tesselacao' },
  { id: 'ornamental', label: 'Ornamental', category: 'decorativo' },
  { id: 'abstract', label: 'Abstrato', category: 'abstrato' },
];

function makeAnchor(x, y, inH = null, outH = null, type = 'corner') {
  return {
    id: createId('vtx'),
    x,
    y,
    type,
    inHandle: inH,
    outHandle: outH,
  };
}

function makePath(anchors, closed, name, fillCol, strokeCol = '#E2E8F0', strokeW = 0) {
  const p = createPathObject(anchors, closed, 'pat_art', 'pat_lyr', name);
  p.fill = fillCol ? createDefaultFill(fillCol, 'solid') : createDefaultFill('#8B5CF6', 'none');
  p.stroke = createDefaultStroke(strokeCol || '#E2E8F0', strokeW);
  return p;
}

function makeShape(kind, x, y, w, h, name, fillCol, strokeCol = '#E2E8F0', strokeW = 0, extra = {}) {
  const s = createShapeObject(kind, 'pat_art', 'pat_lyr', x, y, w, h, name);
  s.fill = fillCol ? createDefaultFill(fillCol, 'solid') : createDefaultFill('#8B5CF6', 'none');
  s.stroke = createDefaultStroke(strokeCol || '#E2E8F0', strokeW);
  Object.assign(s, extra);
  return s;
}

/**
 * Generates an editable vector Pattern from any of the 15 algorithmic generators.
 */
export function generateVectorPattern(type = 'geometric', rawParams = {}) {
  const params = {
    name: rawParams.name || `Pattern ${PATTERN_GENERATOR_TYPES.find((t) => t.id === type)?.label || 'Vetorial'}`,
    count: Math.max(2, Math.min(24, Number(rawParams.count) || 6)),
    size: Math.max(40, Math.min(320, Number(rawParams.size) || 120)),
    spacing: Math.max(-20, Math.min(80, Number(rawParams.spacing) || 0)),
    rotation: Number(rawParams.rotation) || 0,
    symmetryAxes: Math.max(2, Math.min(16, Number(rawParams.symmetryAxes) || 6)),
    complexity: Math.max(1, Math.min(6, Number(rawParams.complexity) || 3)),
    variation: Math.max(0, Math.min(100, Number(rawParams.variation) || 25)),
    seed: Number(rawParams.seed) || 2026,
    colors: Array.isArray(rawParams.colors) && rawParams.colors.length > 0
      ? rawParams.colors
      : ['#8B5CF6', '#38BDF8', '#EC4899', '#F59E0B', '#10B981'],
    background: rawParams.background ?? null,
  };

  const rng = createSeededRng(params.seed);
  const w = params.size;
  const h = params.size;
  const cx = w / 2;
  const cy = h / 2;
  const cols = params.colors;
  const c0 = cols[0];
  const c1 = cols[1 % cols.length];
  const c2 = cols[2 % cols.length];
  const c3 = cols[3 % cols.length];

  const elements = [];
  let repeat = { mode: 'grid', spacingX: params.spacing, spacingY: params.spacing };
  let symmetry = { mode: 'none', axes: params.symmetryAxes, startAngle: 0 };
  let category = PATTERN_GENERATOR_TYPES.find((t) => t.id === type)?.category || 'geometrico';

  switch (type) {
    case 'geometric': {
      const steps = Math.min(5, Math.max(2, params.complexity));
      for (let i = 0; i < steps; i++) {
        const inset = (i / steps) * (w * 0.36);
        const side = Math.max(12, w - inset * 2);
        const s = makeShape(i % 2 === 0 ? 'rect' : 'polygon', (w - side) / 2, (h - side) / 2, side, side, `Geo ${i + 1}`, cols[i % cols.length], '#0F172A', 1.2, { sides: 4 + (i % 3) * 2 });
        s.transform.rotation = params.rotation + i * 22.5;
        elements.push(s);
      }
      break;
    }

    case 'floral': {
      const petals = Math.max(4, Math.min(14, params.count));
      const rOuter = w * 0.38;
      const rWidth = w * (0.18 + (params.variation / 100) * 0.08);
      for (let i = 0; i < petals; i++) {
        const ang = (i / petals) * Math.PI * 2 + (params.rotation * Math.PI) / 180;
        const tipX = cx + Math.cos(ang) * rOuter;
        const tipY = cy + Math.sin(ang) * rOuter;
        const perp = ang + Math.PI / 2;
        const midX = cx + Math.cos(ang) * (rOuter * 0.55);
        const midY = cy + Math.sin(ang) * (rOuter * 0.55);
        const c1x = midX + Math.cos(perp) * rWidth;
        const c1y = midY + Math.sin(perp) * rWidth;
        const c2x = midX - Math.cos(perp) * rWidth;
        const c2y = midY - Math.sin(perp) * rWidth;
        elements.push(makePath([
          makeAnchor(cx, cy, { x: c2x, y: c2y }, { x: c1x, y: c1y }, 'corner'),
          makeAnchor(tipX, tipY, { x: c1x, y: c1y }, { x: c2x, y: c2y }, 'smooth'),
        ], true, `Pétala ${i + 1}`, i % 2 === 0 ? c0 : c2, c1, 1));
      }
      elements.push(makeShape('circle', cx - w * 0.1, cy - h * 0.1, w * 0.2, h * 0.2, 'Miolo', c3, '#FFFFFF', 1));
      repeat = { mode: 'halfDrop', spacingX: params.spacing, spacingY: params.spacing, dropRatio: 0.5 };
      break;
    }

    case 'mandala': {
      const axes = Math.max(4, params.symmetryAxes);
      const rings = Math.max(2, params.complexity);
      for (let r = 0; r < rings; r++) {
        const rad = w * (0.14 + (r / rings) * 0.3);
        const arch = makePath([
          makeAnchor(cx, cy - rad * 0.35),
          makeAnchor(cx + rad * 0.3, cy - rad * 0.8, { x: cx + rad * 0.08, y: cy - rad * 0.75 }, { x: cx + rad * 0.36, y: cy - rad * 0.95 }, 'smooth'),
          makeAnchor(cx, cy - rad * 1.15),
          makeAnchor(cx - rad * 0.3, cy - rad * 0.8, { x: cx - rad * 0.36, y: cy - rad * 0.95 }, { x: cx - rad * 0.08, y: cy - rad * 0.75 }, 'smooth'),
        ], true, `Arco Mandala ${r + 1}`, cols[r % cols.length], '#F8FAFC', 1);
        elements.push(arch);
      }
      elements.push(makeShape('circle', cx - w * 0.07, cy - h * 0.07, w * 0.14, h * 0.14, 'Centro', c3));
      symmetry = { mode: 'radial', axes, startAngle: params.rotation };
      repeat = { mode: 'grid', spacingX: params.spacing, spacingY: params.spacing };
      break;
    }

    case 'radial': {
      const rays = Math.max(4, params.count * 2);
      for (let i = 0; i < rays; i++) {
        const ang = (i / rays) * Math.PI * 2 + (params.rotation * Math.PI) / 180;
        const rInner = w * 0.12;
        const rOuter = w * 0.44;
        elements.push(makePath([
          makeAnchor(cx + Math.cos(ang - 0.1) * rInner, cy + Math.sin(ang - 0.1) * rInner),
          makeAnchor(cx + Math.cos(ang) * rOuter, cy + Math.sin(ang) * rOuter),
          makeAnchor(cx + Math.cos(ang + 0.1) * rInner, cy + Math.sin(ang + 0.1) * rInner),
        ], true, `Raio ${i + 1}`, cols[i % cols.length]));
      }
      repeat = {
        mode: 'radial',
        radial: {
          count: Math.max(4, params.count),
          totalAngle: 360,
          startAngle: params.rotation,
          radius: w * 0.9,
          centerX: w / 2,
          centerY: h / 2,
          progressiveScale: 0,
          selfRotate: true,
        },
      };
      break;
    }

    case 'hexagonal': {
      const hex = makeShape('polygon', w * 0.06, h * 0.06, w * 0.88, h * 0.88, 'Hexágono Base', c0, c1, 2, { sides: 6 });
      const inner = makeShape('polygon', w * 0.24, h * 0.24, w * 0.52, h * 0.52, 'Hexágono Interno', c1, '#FFFFFF', 1, { sides: 6 });
      inner.transform.rotation = params.rotation;
      elements.push(hex, inner);
      if (params.complexity >= 3) {
        elements.push(makeShape('circle', cx - w * 0.1, cy - h * 0.1, w * 0.2, h * 0.2, 'Núcleo', c2));
      }
      repeat = {
        mode: 'hexagonal',
        spacingX: params.spacing,
        spacingY: params.spacing,
        hex: { radius: w * 0.52 + params.spacing * 0.5, orientation: 'pointy', overlap: 0 },
      };
      break;
    }

    case 'triangular': {
      const tri = makePath([
        makeAnchor(cx, 2),
        makeAnchor(w - 2, h * 0.866),
        makeAnchor(2, h * 0.866),
      ], true, 'Triângulo Base', c0, c1, 1.5);
      const triInner = makePath([
        makeAnchor(cx, h * 0.22),
        makeAnchor(w * 0.72, h * 0.74),
        makeAnchor(w * 0.28, h * 0.74),
      ], true, 'Triângulo Interno', c2, '#FFFFFF', 1);
      elements.push(tri, triInner);
      repeat = {
        mode: 'tessellation',
        spacingX: params.spacing,
        spacingY: params.spacing,
        tessellation: { shape: 'triangle', edgeOffset: 0, edgeMirror: true, gapTolerance: 0.5 },
      };
      break;
    }

    case 'circular': {
      const rings = Math.max(2, Math.min(6, params.complexity + 1));
      for (let i = 0; i < rings; i++) {
        const d = w * (0.9 - i * (0.7 / rings));
        const o = makeShape('circle', (w - d) / 2, (h - d) / 2, d, d, `Anel ${i + 1}`, i % 2 === 0 ? c0 : c1, c2, 1.5);
        elements.push(o);
      }
      repeat = { mode: 'brick', spacingX: params.spacing, spacingY: params.spacing, brickRatio: 0.5, brickAxis: 'row' };
      break;
    }

    case 'spiral': {
      const drop = makePath([
        makeAnchor(cx, cy - h * 0.35),
        makeAnchor(cx + w * 0.25, cy + h * 0.1, { x: cx + w * 0.28, y: cy - h * 0.15 }, { x: cx + w * 0.15, y: cy + h * 0.32 }, 'smooth'),
        makeAnchor(cx - w * 0.25, cy + h * 0.1, { x: cx - w * 0.15, y: cy + h * 0.32 }, { x: cx - w * 0.28, y: cy - h * 0.15 }, 'smooth'),
      ], true, 'Gota Espiral', c0, c1, 1.2);
      elements.push(drop);
      repeat = {
        mode: 'spiral',
        spiral: {
          count: Math.max(12, params.count * 4),
          radiusStart: 8,
          radiusStep: Math.max(3, w * 0.045),
          angleStep: 26,
          progressiveScale: 2,
          selfRotate: true,
          direction: 1,
        },
      };
      break;
    }

    case 'tessellation': {
      const d = Math.min(w, h) * 0.18;
      const tess = makePath([
        makeAnchor(0, 0),
        makeAnchor(w * 0.5, -d),
        makeAnchor(w, 0),
        makeAnchor(w + d, h * 0.5),
        makeAnchor(w, h),
        makeAnchor(w * 0.5, h - d),
        makeAnchor(0, h),
        makeAnchor(d, h * 0.5),
      ], true, 'Peça Tesselada', c0, c1, 1.5);
      elements.push(tess);
      if (params.complexity >= 2) {
        elements.push(makeShape('circle', cx - w * 0.12, cy - h * 0.12, w * 0.24, h * 0.24, 'Olho', c2));
      }
      repeat = {
        mode: 'tessellation',
        spacingX: 0,
        spacingY: 0,
        tessellation: { shape: 'square', edgeOffset: d, edgeMirror: false, gapTolerance: 0.5 },
      };
      break;
    }

    case 'lines': {
      const count = Math.max(2, params.count);
      const step = h / count;
      for (let i = 0; i < count; i++) {
        const y = step * (i + 0.5);
        const line = makePath([
          makeAnchor(-4, y),
          makeAnchor(w + 4, y),
        ], false, `Linha ${i + 1}`, null, cols[i % cols.length], Math.max(2, step * 0.34));
        elements.push(line);
      }
      repeat = { mode: 'grid', spacingX: 0, spacingY: params.spacing };
      break;
    }

    case 'waves': {
      const count = Math.max(2, Math.min(8, params.count));
      const step = h / count;
      const amp = step * (0.28 + (params.variation / 100) * 0.25);
      for (let i = 0; i < count; i++) {
        const y = step * (i + 0.5);
        const wave = makePath([
          makeAnchor(0, y, null, { x: w * 0.25, y: y - amp }, 'smooth'),
          makeAnchor(w * 0.5, y, { x: w * 0.25, y: y - amp }, { x: w * 0.75, y: y + amp }, 'smooth'),
          makeAnchor(w, y, { x: w * 0.75, y: y + amp }, null, 'smooth'),
        ], false, `Onda ${i + 1}`, null, cols[i % cols.length], Math.max(2.5, step * 0.28));
        elements.push(wave);
      }
      repeat = { mode: 'grid', spacingX: 0, spacingY: params.spacing };
      break;
    }

    case 'grid': {
      const sub = Math.max(2, Math.min(6, params.complexity + 1));
      const sw = w / sub;
      const sh = h / sub;
      for (let r = 0; r < sub; r++) {
        for (let c = 0; c < sub; c++) {
          const pad = Math.min(sw, sh) * 0.14;
          const cell = makeShape('rect', c * sw + pad, r * sh + pad, sw - pad * 2, sh - pad * 2, `Bloco ${r}-${c}`, cols[(r + c) % cols.length]);
          cell.cornerRadius = 4;
          elements.push(cell);
        }
      }
      repeat = { mode: 'grid', spacingX: params.spacing, spacingY: params.spacing };
      break;
    }

    case 'mosaic': {
      const shards = Math.max(4, params.count);
      const pts = [];
      for (let i = 0; i < shards; i++) {
        const ang = (i / shards) * Math.PI * 2;
        const rad = w * (0.28 + rng() * 0.18);
        pts.push({ x: cx + Math.cos(ang) * rad, y: cy + Math.sin(ang) * rad });
      }
      for (let i = 0; i < pts.length; i++) {
        const p1 = pts[i];
        const p2 = pts[(i + 1) % pts.length];
        elements.push(makePath([
          makeAnchor(cx, cy),
          makeAnchor(p1.x, p1.y),
          makeAnchor(p2.x, p2.y),
        ], true, `Tesselado ${i + 1}`, cols[i % cols.length], '#0F172A', 1.4));
      }
      repeat = { mode: 'brick', spacingX: params.spacing, spacingY: params.spacing, brickRatio: 0.5 };
      break;
    }

    case 'ornamental': {
      const scroll = makePath([
        makeAnchor(cx, 6, { x: cx - w * 0.3, y: 6 }, { x: cx + w * 0.3, y: 6 }, 'smooth'),
        makeAnchor(w - 8, cy, { x: w - 8, y: cy - h * 0.28 }, { x: w - 8, y: cy + h * 0.28 }, 'smooth'),
        makeAnchor(cx, h - 6, { x: cx + w * 0.3, y: h - 6 }, { x: cx - w * 0.3, y: h - 6 }, 'smooth'),
        makeAnchor(8, cy, { x: 8, y: cy + h * 0.28 }, { x: 8, y: cy - h * 0.28 }, 'smooth'),
      ], true, 'Moldura Ornamental', null, c0, 3.5);
      const fleur = makeShape('polygon', cx - w * 0.22, cy - h * 0.22, w * 0.44, h * 0.44, 'Estrela Central', c1, c2, 1.5, { sides: 8 });
      elements.push(scroll, fleur);
      repeat = { mode: 'wallpaper', wallpaperGroup: 'p4m', spacingX: params.spacing, spacingY: params.spacing };
      break;
    }

    case 'abstract':
    default: {
      const shapes = Math.max(3, params.count);
      for (let i = 0; i < shapes; i++) {
        const rx = rng() * w * 0.65;
        const ry = rng() * h * 0.65;
        const rw = w * (0.16 + rng() * 0.3);
        const rh = h * (0.16 + rng() * 0.3);
        const kind = i % 3 === 0 ? 'circle' : i % 3 === 1 ? 'roundedRect' : 'polygon';
        const sh = makeShape(kind, rx, ry, rw, rh, `Forma Abs ${i + 1}`, cols[i % cols.length], '#FFFFFF', i % 2 === 0 ? 1 : 0);
        sh.transform.rotation = Math.round(rng() * 180);
        sh.opacity = 0.72 + rng() * 0.28;
        elements.push(sh);
      }
      repeat = {
        mode: 'procedural',
        procedural: {
          distribution: 'pseudo',
          seed: params.seed,
          count: 18,
          minDistance: 22,
          variationPos: (params.variation / 100) * 32,
          variationRot: (params.variation / 100) * 65,
          variationScale: 30,
          variationColor: 25,
          variationOpacity: 15,
        },
      };
      break;
    }
  }

  return createDefaultPattern({
    name: params.name,
    category,
    type: repeat.mode,
    tile: {
      width: w,
      height: h,
      overflowMode: 'wrap',
      background: params.background,
    },
    repeat,
    symmetry,
    transform: {
      rotation: params.rotation,
      scaleX: 1,
      scaleY: 1,
    },
    elements,
  });
}

/**
 * Curated editable built-in Pattern library spanning all categories.
 */
export function getBuiltInLibraryPatterns() {
  return [
    {
      ...generateVectorPattern('hexagonal', { name: 'Colmeia Geométrica', size: 110, colors: ['#8B5CF6', '#38BDF8', '#F59E0B'], seed: 101 }),
      id: 'builtin_hex_colmeia',
      category: 'geometrico',
    },
    {
      ...generateVectorPattern('geometric', { name: 'Prisma Ortogonal', size: 108, complexity: 4, colors: ['#6366F1', '#22D3EE', '#F43F5E', '#1E293B'], seed: 202 }),
      id: 'builtin_geo_prisma',
      category: 'geometrico',
    },
    {
      ...generateVectorPattern('floral', { name: 'Flor Botânica', size: 120, count: 8, colors: ['#EC4899', '#F472B6', '#A78BFA', '#FBBF24'], seed: 303 }),
      id: 'builtin_org_flor',
      category: 'organico',
    },
    {
      ...generateVectorPattern('waves', { name: 'Ondas Fluídas', size: 112, count: 4, variation: 45, colors: ['#38BDF8', '#818CF8', '#2DD4BF', '#A855F7'], seed: 404 }),
      id: 'builtin_org_ondas',
      category: 'organico',
    },
    {
      ...generateVectorPattern('ornamental', { name: 'Arabesco Real (p4m)', size: 120, colors: ['#F59E0B', '#8B5CF6', '#FDE68A'], seed: 505 }),
      id: 'builtin_dec_arabesco',
      category: 'decorativo',
    },
    {
      ...generateVectorPattern('mosaic', { name: 'Mosaico Bizantino', size: 116, count: 7, colors: ['#06B6D4', '#3B82F6', '#8B5CF6', '#F59E0B', '#EC4899'], seed: 606 }),
      id: 'builtin_dec_mosaico',
      category: 'decorativo',
    },
    {
      ...generateVectorPattern('tessellation', { name: 'Ladrilho Encaixado', size: 110, colors: ['#10B981', '#06B6D4', '#FBBF24'], seed: 707 }),
      id: 'builtin_tess_ladrilho',
      category: 'tesselacao',
    },
    {
      ...generateVectorPattern('triangular', { name: 'Malha Triangular', size: 108, colors: ['#3B82F6', '#60A5FA', '#93C5FD'], seed: 808 }),
      id: 'builtin_tess_tri',
      category: 'tesselacao',
    },
    {
      ...generateVectorPattern('mandala', { name: 'Mandala Estelar', size: 120, symmetryAxes: 8, complexity: 3, colors: ['#A855F7', '#EC4899', '#38BDF8', '#FBBF24'], seed: 909 }),
      id: 'builtin_rad_mandala',
      category: 'radial',
    },
    {
      ...generateVectorPattern('spiral', { name: 'Espiral Dourada', size: 112, count: 6, colors: ['#F59E0B', '#FB7185', '#8B5CF6'], seed: 1010 }),
      id: 'builtin_abs_espiral',
      category: 'abstrato',
    },
    {
      ...generateVectorPattern('abstract', { name: 'Composição Bauhaus', size: 124, count: 5, variation: 50, colors: ['#EF4444', '#F59E0B', '#3B82F6', '#10B981'], seed: 1111 }),
      id: 'builtin_abs_bauhaus',
      category: 'abstrato',
    },
  ];
}
