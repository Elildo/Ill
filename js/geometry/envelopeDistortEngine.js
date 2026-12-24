import { createId } from '../core/id.js';
import {
  cloneDeep,
  createPathObject,
} from '../core/objectManager.js';
import { applyAffineToPoint, buildObjectLocalMatrix } from './liquidGlassEngine.js';
import { clamp } from './math.js';
import { normalizePathObjectWorld } from './nodeEngine.js';
import {
  anchorsToSvgPath,
  applySubpathsToObject,
  getResolvedSubpaths,
  shapeToAnchors,
} from './pathParser.js';

export const ENVELOPE_MODES = [
  { id: 'warp', label: 'Preset (Warp)' },
  { id: 'mesh', label: 'Malha (Mesh)' },
  { id: 'corners', label: '4 Cantos' },
];

export const ENVELOPE_WARP_PRESETS = [
  { id: 'arc', label: 'Arco' },
  { id: 'arcLower', label: 'Arco Inferior' },
  { id: 'arcUpper', label: 'Arco Superior' },
  { id: 'arch', label: 'Abóbada' },
  { id: 'bulge', label: 'Bojo / Lente' },
  { id: 'shellLower', label: 'Concha Inf.' },
  { id: 'shellUpper', label: 'Concha Sup.' },
  { id: 'flag', label: 'Bandeira' },
  { id: 'wave', label: 'Onda' },
  { id: 'fish', label: 'Peixe' },
  { id: 'rise', label: 'Ascensão' },
  { id: 'squeeze', label: 'Compressão' },
  { id: 'twist', label: 'Torção' },
  { id: 'perspective', label: 'Perspectiva' },
];

export const ENVELOPE_DEFAULT_CONFIG = {
  mode: 'warp', // 'warp' | 'mesh' | 'corners'
  preset: 'arc',
  orientation: 'horizontal', // 'horizontal' | 'vertical'
  bend: 35, // -100..100 (%)
  hDistort: 0, // -100..100 (%)
  vDistort: 0, // -100..100 (%)
  meshRows: 2, // 1..4 cells
  meshCols: 2, // 1..4 cells
  meshPoints: null, // (rows+1)*(cols+1) world points [{x,y}] or null (auto-initialized from bounds)
  cornerPoints: null, // 4 world points [TL, TR, BR, BL] or null (auto-initialized from bounds)
  subdivisions: 8, // segment subdivision density along straight/curved spans
  smoothCurves: true,
  keepOriginal: false,
};

export function canObjectBeEnveloped(obj) {
  return Boolean(obj && (obj.kind === 'shape' || obj.kind === 'path' || obj.kind === 'group') && obj.visible !== false);
}

function collectLeafVectorObjects(doc, ids) {
  const result = [];
  const seen = new Set();
  const visit = (id) => {
    if (!id || seen.has(id)) return;
    seen.add(id);
    const obj = doc?.objects?.[id];
    if (!obj || obj.visible === false) return;
    if (obj.kind === 'group') {
      (obj.childIds || []).forEach(visit);
    } else if (obj.kind === 'shape' || obj.kind === 'path') {
      result.push(obj);
    }
  };
  (ids || []).forEach(visit);
  return result;
}

function getObjectWorldMatrix(doc, obj) {
  const chain = [];
  let cur = obj;
  const seen = new Set();
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    chain.unshift(cur);
    cur = cur.parentId ? doc?.objects?.[cur.parentId] : null;
  }
  let worldMat = [1, 0, 0, 1, 0, 0];
  for (let i = 0; i < chain.length; i++) {
    const node = chain[i];
    const parent = i > 0 ? chain[i - 1] : null;
    const lm = buildObjectLocalMatrix(node, parent?.transform?.x || 0, parent?.transform?.y || 0);
    const a = worldMat;
    worldMat = [
      a[0] * lm[0] + a[2] * lm[1],
      a[1] * lm[0] + a[3] * lm[1],
      a[0] * lm[2] + a[2] * lm[3],
      a[1] * lm[2] + a[3] * lm[3],
      a[0] * lm[4] + a[2] * lm[5] + a[4],
      a[1] * lm[4] + a[3] * lm[5] + a[5],
    ];
  }
  return worldMat;
}

function evalCubic(p0, c1, c2, p3, t) {
  const mt = 1 - t;
  const mt2 = mt * mt;
  const t2 = t * t;
  return {
    x: mt2 * mt * p0.x + 3 * mt2 * t * c1.x + 3 * mt * t2 * c2.x + t2 * t * p3.x,
    y: mt2 * mt * p0.y + 3 * mt2 * t * c1.y + 3 * mt * t2 * c2.y + t2 * t * p3.y,
  };
}

function getLeafWorldSubpaths(doc, obj, subdivisions = 8) {
  const rawSubpaths = obj.kind === 'shape'
    ? [shapeToAnchors(obj)]
    : getResolvedSubpaths(obj);
  if (!rawSubpaths || rawSubpaths.length === 0) return [];

  const worldMat = getObjectWorldMatrix(doc, obj);
  const subCount = clamp(Math.round(Number(subdivisions) || 8), 3, 20);
  const out = [];

  for (const sp of rawSubpaths) {
    const anchors = sp?.anchors;
    if (!anchors || anchors.length < 2) continue;
    const closed = Boolean(sp.closed);
    const segCount = closed ? anchors.length : anchors.length - 1;
    const pts = [];
    const cornerFlags = [];

    for (let i = 0; i < segCount; i++) {
      const a0 = anchors[i];
      const a1 = anchors[(i + 1) % anchors.length];
      const p0 = applyAffineToPoint(worldMat, { x: a0.x, y: a0.y });
      const c1 = applyAffineToPoint(worldMat, a0.outHandle || { x: a0.x, y: a0.y });
      const c2 = applyAffineToPoint(worldMat, a1.inHandle || { x: a1.x, y: a1.y });
      const p3 = applyAffineToPoint(worldMat, { x: a1.x, y: a1.y });
      const isCurved = Boolean(a0.outHandle || a1.inHandle);
      const isOrigCorner = a0.type === 'corner' || !isCurved;
      const steps = isCurved ? Math.max(subCount, 8) : subCount;

      for (let s = 0; s < steps; s++) {
        pts.push(evalCubic(p0, c1, c2, p3, s / steps));
        cornerFlags.push(s === 0 && isOrigCorner);
      }
    }
    if (!closed) {
      const last = anchors[anchors.length - 1];
      pts.push(applyAffineToPoint(worldMat, { x: last.x, y: last.y }));
      cornerFlags.push(true);
    }

    out.push({ closed, pts, cornerFlags });
  }
  return out;
}

export function createDefaultMeshPoints(bounds, rows = 2, cols = 2) {
  const r = clamp(Math.round(rows), 1, 4);
  const c = clamp(Math.round(cols), 1, 4);
  const pts = [];
  for (let row = 0; row <= r; row++) {
    const v = row / r;
    for (let col = 0; col <= c; col++) {
      const u = col / c;
      pts.push({
        x: bounds.x + u * bounds.width,
        y: bounds.y + v * bounds.height,
      });
    }
  }
  return pts;
}

export function createDefaultCornerPoints(bounds) {
  return [
    { x: bounds.x, y: bounds.y }, // TL
    { x: bounds.x + bounds.width, y: bounds.y }, // TR
    { x: bounds.x + bounds.width, y: bounds.y + bounds.height }, // BR
    { x: bounds.x, y: bounds.y + bounds.height }, // BL
  ];
}

function computeSubpathsBounds(leafItems) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const item of leafItems) {
    for (const sp of item.subpaths) {
      for (const p of sp.pts) {
        if (p.x < minX) minX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.x > maxX) maxX = p.x;
        if (p.y > maxY) maxY = p.y;
      }
    }
  }
  if (!Number.isFinite(minX)) {
    return { x: 0, y: 0, width: 100, height: 100 };
  }
  return {
    x: minX,
    y: minY,
    width: Math.max(4, maxX - minX),
    height: Math.max(4, maxY - minY),
  };
}

/**
 * Evaluates a normalized point (u, v) in [0, 1]^2 under any Illustrator-style Warp preset.
 */
function evalWarpPreset(u, v, preset, bendPct, hDistPct, vDistPct, orientation = 'horizontal') {
  const isVert = orientation === 'vertical';
  let s = isVert ? v : u; // along axis [0..1]
  let t = isVert ? u : v; // across axis [0..1]

  const bend = clamp((Number(bendPct) || 0) / 100, -1, 1);
  const hD = clamp((Number(hDistPct) || 0) / 100, -1, 1);
  const vD = clamp((Number(vDistPct) || 0) / 100, -1, 1);

  // Center coordinates in [-1, 1]
  const sc = s * 2 - 1;
  const tc = t * 2 - 1;

  // Apply horizontal/vertical perspective taper distortions
  const scaleAlong = Math.max(0.18, 1 + hD * tc * 0.48);
  const scaleAcross = Math.max(0.18, 1 + vD * sc * 0.48);
  let ns = sc * scaleAlong;
  let nt = tc * scaleAcross;

  const arcShape = 1 - sc * sc; // 0 at ends, 1 at middle

  switch (preset) {
    case 'arc': {
      // Polar-feel curved banner
      const angle = sc * bend * 0.95;
      const radSign = bend >= 0 ? 1 : -1;
      const baseR = 1.65;
      const r = baseR + radSign * (0.35 * nt);
      if (Math.abs(bend) > 0.005) {
        ns = (Math.sin(angle) / Math.max(0.35, Math.abs(bend) * 0.95)) * Math.max(0.55, 1 + radSign * nt * bend * 0.25);
        nt = nt - bend * 0.72 * arcShape;
      }
      break;
    }
    case 'arcLower': {
      const w = (nt + 1) * 0.5; // 0 top, 1 bottom
      nt = nt + bend * 0.75 * arcShape * w;
      break;
    }
    case 'arcUpper': {
      const w = 1 - (nt + 1) * 0.5; // 1 top, 0 bottom
      nt = nt - bend * 0.75 * arcShape * w;
      break;
    }
    case 'arch': {
      nt = nt - bend * 0.72 * arcShape;
      break;
    }
    case 'bulge': {
      nt = nt * (1 + bend * 0.65 * arcShape);
      break;
    }
    case 'shellLower': {
      const w = (nt + 1) * 0.5;
      nt = nt + bend * 0.7 * arcShape * w;
      ns = ns * (1 + bend * 0.28 * w);
      break;
    }
    case 'shellUpper': {
      const w = 1 - (nt + 1) * 0.5;
      nt = nt - bend * 0.7 * arcShape * w;
      ns = ns * (1 + bend * 0.28 * w);
      break;
    }
    case 'flag': {
      nt = nt - bend * 0.45 * Math.sin(sc * Math.PI);
      break;
    }
    case 'wave': {
      nt = nt - bend * 0.36 * Math.sin(sc * Math.PI * 1.5);
      ns = ns + bend * 0.1 * Math.cos(sc * Math.PI) * nt;
      break;
    }
    case 'fish': {
      const env = Math.sin((sc + 1) * 0.5 * Math.PI);
      nt = nt * (0.65 + 0.55 * env) - bend * 0.38 * Math.sin(sc * Math.PI) * (1 - Math.abs(nt) * 0.3);
      break;
    }
    case 'rise': {
      nt = nt - bend * 0.55 * (sc * 0.5 + 0.5 - 0.5);
      break;
    }
    case 'squeeze': {
      nt = nt * Math.max(0.25, 1 - bend * 0.58 * arcShape);
      ns = ns * Math.max(0.45, 1 - Math.abs(bend) * 0.18 * (1 - nt * nt));
      break;
    }
    case 'twist': {
      const dist = Math.hypot(sc, tc);
      const ang = bend * 1.2 * Math.max(0, 1 - dist * 0.55);
      const c = Math.cos(ang);
      const si = Math.sin(ang);
      const rx = ns * c - nt * si;
      const ry = ns * si + nt * c;
      ns = rx;
      nt = ry;
      break;
    }
    case 'perspective': {
      const taper = Math.max(0.22, 1 - bend * 0.52 * ((nt + 1) * 0.5));
      ns = ns * taper;
      break;
    }
    default:
      break;
  }

  const outS = (ns + 1) * 0.5;
  const outT = (nt + 1) * 0.5;
  return isVert ? { u: outT, v: outS } : { u: outS, v: outT };
}

/**
 * Evaluates a smooth bicubic-feel Catmull-Rom surface over a (rows+1)x(cols+1) grid of control points.
 */
function catmullRom1D(p0, p1, p2, p3, t) {
  const t2 = t * t;
  const t3 = t2 * t;
  return 0.5 * (
    (2 * p1) +
    (-p0 + p2) * t +
    (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
    (-p0 + 3 * p1 - 3 * p2 + p3) * t3
  );
}

function evalMeshGrid(gridPts, rows, cols, u, v) {
  const getPt = (r, c) => {
    const rr = clamp(r, 0, rows);
    const cc = clamp(c, 0, cols);
    return gridPts[rr * (cols + 1) + cc] || { x: 0, y: 0 };
  };

  const uu = clamp(u, 0, 1) * cols;
  const vv = clamp(v, 0, 1) * rows;
  const ci = Math.min(cols - 1, Math.floor(uu));
  const ri = Math.min(rows - 1, Math.floor(vv));
  const fu = uu - ci;
  const fv = vv - ri;

  // Bicubic Catmull-Rom interpolation across 4x4 neighborhood (clamped at boundaries)
  const rowInterp = [];
  for (let dr = -1; dr <= 2; dr++) {
    const p0 = getPt(ri + dr, ci - 1);
    const p1 = getPt(ri + dr, ci);
    const p2 = getPt(ri + dr, ci + 1);
    const p3 = getPt(ri + dr, ci + 2);
    rowInterp.push({
      x: catmullRom1D(p0.x, p1.x, p2.x, p3.x, fu),
      y: catmullRom1D(p0.y, p1.y, p2.y, p3.y, fu),
    });
  }
  return {
    x: catmullRom1D(rowInterp[0].x, rowInterp[1].x, rowInterp[2].x, rowInterp[3].x, fv),
    y: catmullRom1D(rowInterp[0].y, rowInterp[1].y, rowInterp[2].y, rowInterp[3].y, fv),
  };
}

/**
 * Evaluates a projective homography mapping from unit square [0..1]^2 to quad [TL, TR, BR, BL],
 * falling back cleanly to bilinear interpolation if the quad becomes nearly degenerate.
 */
function evalQuadCornerMap(corners, u, v) {
  const [tl, tr, br, bl] = corners;
  const uu = clamp(u, 0, 1);
  const vv = clamp(v, 0, 1);

  // Bilinear baseline
  const topX = tl.x + (tr.x - tl.x) * uu;
  const topY = tl.y + (tr.y - tl.y) * uu;
  const botX = bl.x + (br.x - bl.x) * uu;
  const botY = bl.y + (br.y - bl.y) * uu;
  const bilinear = { x: topX + (botX - topX) * vv, y: topY + (botY - topY) * vv };

  // Compute projective homography (unit square -> quad)
  const dx1 = tr.x - br.x;
  const dx2 = bl.x - br.x;
  const sx = tl.x - tr.x + br.x - bl.x;
  const dy1 = tr.y - br.y;
  const dy2 = bl.y - br.y;
  const sy = tl.y - tr.y + br.y - bl.y;
  const denom = dx1 * dy2 - dx2 * dy1;
  if (Math.abs(denom) < 1e-5) return bilinear;

  const g = (sx * dy2 - sy * dx2) / denom;
  const h = (dx1 * sy - dy1 * sx) / denom;
  const a = tr.x - tl.x + g * tr.x;
  const b = bl.x - tl.x + h * bl.x;
  const c = tl.x;
  const d = tr.y - tl.y + g * tr.y;
  const e = bl.y - tl.y + h * bl.y;
  const f = tl.y;

  const w = g * uu + h * vv + 1;
  if (Math.abs(w) < 1e-4 || w < 0.08) return bilinear;
  return {
    x: (a * uu + b * vv + c) / w,
    y: (d * uu + e * vv + f) / w,
  };
}

function buildAdaptiveSmoothAnchors(pts, cornerFlags, closed, smoothCurves = true) {
  const n = pts.length;
  if (!smoothCurves || n < 3) {
    return pts.map((p) => ({
      id: createId('vtx'),
      x: p.x,
      y: p.y,
      inHandle: null,
      outHandle: null,
      type: 'corner',
    }));
  }

  const tension = 1 / 6;
  const cornerCos = Math.cos((42 * Math.PI) / 180);

  return pts.map((p, i) => {
    const isEndpoint = !closed && (i === 0 || i === n - 1);
    const prev = pts[(i - 1 + n) % n];
    const next = pts[(i + 1) % n];
    if (isEndpoint) {
      return { id: createId('vtx'), x: p.x, y: p.y, inHandle: null, outHandle: null, type: 'corner' };
    }
    if (cornerFlags?.[i]) {
      const v1x = p.x - prev.x;
      const v1y = p.y - prev.y;
      const v2x = next.x - p.x;
      const v2y = next.y - p.y;
      const l1 = Math.hypot(v1x, v1y);
      const l2 = Math.hypot(v2x, v2y);
      if (l1 < 1e-4 || l2 < 1e-4 || (v1x * v2x + v1y * v2y) / (l1 * l2) < cornerCos) {
        return { id: createId('vtx'), x: p.x, y: p.y, inHandle: null, outHandle: null, type: 'corner' };
      }
    }
    const tx = (next.x - prev.x) * tension;
    const ty = (next.y - prev.y) * tension;
    return {
      id: createId('vtx'),
      x: p.x,
      y: p.y,
      inHandle: { x: p.x - tx, y: p.y - ty },
      outHandle: { x: p.x + tx, y: p.y + ty },
      type: 'smooth',
    };
  });
}

function buildMappingFn(bounds, cfg) {
  if (cfg.mode === 'mesh') {
    const rows = clamp(Math.round(cfg.meshRows || 2), 1, 4);
    const cols = clamp(Math.round(cfg.meshCols || 2), 1, 4);
    const expected = (rows + 1) * (cols + 1);
    const gridPts = (Array.isArray(cfg.meshPoints) && cfg.meshPoints.length === expected)
      ? cfg.meshPoints
      : createDefaultMeshPoints(bounds, rows, cols);
    return {
      mapPoint: (p) => {
        const u = (p.x - bounds.x) / bounds.width;
        const v = (p.y - bounds.y) / bounds.height;
        return evalMeshGrid(gridPts, rows, cols, u, v);
      },
      mapUV: (u, v) => evalMeshGrid(gridPts, rows, cols, u, v),
      gridPts,
      cornerPts: null,
      rows,
      cols,
    };
  }

  if (cfg.mode === 'corners') {
    const cornerPts = (Array.isArray(cfg.cornerPoints) && cfg.cornerPoints.length === 4)
      ? cfg.cornerPoints
      : createDefaultCornerPoints(bounds);
    return {
      mapPoint: (p) => {
        const u = (p.x - bounds.x) / bounds.width;
        const v = (p.y - bounds.y) / bounds.height;
        return evalQuadCornerMap(cornerPts, u, v);
      },
      mapUV: (u, v) => evalQuadCornerMap(cornerPts, u, v),
      gridPts: null,
      cornerPts,
      rows: 1,
      cols: 1,
    };
  }

  // Preset Warp
  return {
    mapPoint: (p) => {
      const u = (p.x - bounds.x) / bounds.width;
      const v = (p.y - bounds.y) / bounds.height;
      const w = evalWarpPreset(u, v, cfg.preset, cfg.bend, cfg.hDistort, cfg.vDistort, cfg.orientation);
      return { x: bounds.x + w.u * bounds.width, y: bounds.y + w.v * bounds.height };
    },
    mapUV: (u, v) => {
      const w = evalWarpPreset(u, v, cfg.preset, cfg.bend, cfg.hDistort, cfg.vDistort, cfg.orientation);
      return { x: bounds.x + w.u * bounds.width, y: bounds.y + w.v * bounds.height };
    },
    gridPts: null,
    cornerPts: null,
    rows: 2,
    cols: 2,
  };
}

function buildWireframeLines(mapper, rows, cols) {
  const paths = [];
  const segs = 16;
  for (let r = 0; r <= rows; r++) {
    const v = r / rows;
    const dParts = [];
    for (let s = 0; s <= segs; s++) {
      const p = mapper.mapUV(s / segs, v);
      dParts.push(`${s === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`);
    }
    paths.push(dParts.join(' '));
  }
  for (let c = 0; c <= cols; c++) {
    const u = c / cols;
    const dParts = [];
    for (let s = 0; s <= segs; s++) {
      const p = mapper.mapUV(u, s / segs);
      dParts.push(`${s === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`);
    }
    paths.push(dParts.join(' '));
  }
  return paths;
}

/**
 * Computes a non-destructive live preview of Envelope Distort for 1+ selected vector objects.
 */
export function computeEnvelopePreview(doc, selectedIds, config = {}) {
  const cfg = { ...ENVELOPE_DEFAULT_CONFIG, ...(config || {}) };
  const leaves = collectLeafVectorObjects(doc, selectedIds);

  if (leaves.length === 0) {
    return {
      ok: false,
      items: [],
      wireframePaths: [],
      handles: [],
      bounds: null,
      sourceIds: [],
      message: 'Selecione 1 ou mais formas, caminhos ou grupos vetoriais.',
    };
  }

  const leafData = leaves.map((obj) => ({
    obj,
    subpaths: getLeafWorldSubpaths(doc, obj, cfg.subdivisions),
  })).filter((item) => item.subpaths.length > 0);

  if (leafData.length === 0) {
    return {
      ok: false,
      items: [],
      wireframePaths: [],
      handles: [],
      bounds: null,
      sourceIds: [],
      message: 'Os objetos selecionados não possuem geometria vetorial deformável.',
    };
  }

  const bounds = computeSubpathsBounds(leafData);
  const mapper = buildMappingFn(bounds, cfg);
  const wireframePaths = buildWireframeLines(mapper, mapper.rows, mapper.cols);

  const handles = [];
  if (cfg.mode === 'mesh' && mapper.gridPts) {
    mapper.gridPts.forEach((pt, idx) => {
      handles.push({ kind: 'mesh', index: idx, x: pt.x, y: pt.y });
    });
  } else if (cfg.mode === 'corners' && mapper.cornerPts) {
    const labels = ['TL', 'TR', 'BR', 'BL'];
    mapper.cornerPts.forEach((pt, idx) => {
      handles.push({ kind: 'corner', index: idx, label: labels[idx], x: pt.x, y: pt.y });
    });
  }

  const items = leafData.map(({ obj, subpaths }) => {
    const warpedSubpaths = subpaths.map((sp) => {
      const pts = sp.pts.map(mapper.mapPoint);
      const anchors = buildAdaptiveSmoothAnchors(pts, sp.cornerFlags, sp.closed, cfg.smoothCurves !== false);
      return {
        closed: sp.closed,
        pts,
        anchors,
        svgD: anchorsToSvgPath(anchors, sp.closed),
      };
    });

    const fillHex = obj.fill?.type === 'none'
      ? 'none'
      : (obj.fill?.type === 'solid'
        ? (obj.fill.color || '#7C6EF7')
        : (obj.fill?.gradientStops?.[0]?.color || '#7C6EF7'));

    return {
      sourceId: obj.id,
      name: obj.name || 'Forma',
      fillColor: fillHex,
      fillOpacity: obj.fill?.type === 'none' ? 0 : (obj.fill?.opacity ?? 1),
      strokeColor: obj.stroke?.color || '#000000',
      strokeWidth: Number(obj.stroke?.width || 0),
      strokeOpacity: obj.stroke?.opacity ?? 1,
      opacity: obj.opacity ?? 1,
      artboardId: obj.artboardId || doc.activeArtboardId,
      layerId: obj.layerId || doc.activeLayerId || doc.layers?.[0]?.id,
      parentId: obj.parentId || null,
      subpaths: warpedSubpaths,
      svgD: warpedSubpaths.map((s) => s.svgD).join(' '),
    };
  });

  return {
    ok: items.length > 0,
    mode: cfg.mode,
    bounds,
    meshRows: mapper.rows,
    meshCols: mapper.cols,
    gridPts: mapper.gridPts,
    cornerPts: mapper.cornerPts,
    wireframePaths,
    handles,
    items,
    sourceIds: leaves.map((o) => o.id),
    topSelectedIds: (selectedIds || []).filter((id) => Boolean(doc?.objects?.[id])),
    message: `${items.length} objeto(s) pronto(s) para aplicar distorção.`,
  };
}

/**
 * Materializes the Envelope Distort result as editable vector path objects inside `nextDoc`.
 */
export function executeEnvelopeDistortInDoc(doc, selectedIds, config = {}) {
  const cfg = { ...ENVELOPE_DEFAULT_CONFIG, ...(config || {}) };
  const preview = computeEnvelopePreview(doc, selectedIds, cfg);
  if (!preview.ok || preview.items.length === 0) {
    return { ok: false, message: preview.message };
  }

  const nextDoc = cloneDeep(doc);
  const createdIds = [];
  const removeSet = cfg.keepOriginal ? new Set() : new Set(preview.sourceIds);

  // Build new warped path objects
  preview.items.forEach((item) => {
    const src = nextDoc.objects[item.sourceId];
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    item.subpaths.forEach((sp) => {
      sp.pts.forEach((p) => {
        if (p.x < minX) minX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.x > maxX) maxX = p.x;
        if (p.y > maxY) maxY = p.y;
      });
    });

    const localSubpaths = item.subpaths.map((sp) => {
      const shift = (p) => (p ? { x: p.x - minX, y: p.y - minY } : null);
      const localAnchors = sp.anchors.map((a) => ({
        ...a,
        id: createId('vtx'),
        x: a.x - minX,
        y: a.y - minY,
        inHandle: shift(a.inHandle),
        outHandle: shift(a.outHandle),
      }));
      return { id: createId('sp'), closed: sp.closed, anchors: localAnchors };
    });

    const po = createPathObject(
      localSubpaths[0].anchors,
      localSubpaths[0].closed,
      item.artboardId,
      item.layerId,
      cfg.keepOriginal ? `${item.name} (Envelope)` : item.name
    );
    if (src?.fill) po.fill = cloneDeep(src.fill);
    if (src?.stroke) po.stroke = cloneDeep(src.stroke);
    if (Array.isArray(src?.effects)) po.effects = cloneDeep(src.effects);
    po.opacity = src?.opacity ?? 1;
    po.blendMode = src?.blendMode || 'normal';

    const applied = applySubpathsToObject(po, localSubpaths);
    applied.transform = {
      ...applied.transform,
      x: Number.isFinite(minX) ? minX : 0,
      y: Number.isFinite(minY) ? minY : 0,
      width: Number.isFinite(maxX - minX) ? Math.max(2, maxX - minX) : 10,
      height: Number.isFinite(maxY - minY) ? Math.max(2, maxY - minY) : 10,
    };
    const normalized = normalizePathObjectWorld(applied);
    nextDoc.objects[normalized.id] = normalized;
    createdIds.push(normalized.id);

    const layer = nextDoc.layers.find((l) => l.id === item.layerId) || nextDoc.layers[0];
    if (!cfg.keepOriginal && src?.parentId && nextDoc.objects[src.parentId]?.kind === 'group') {
      const grp = nextDoc.objects[src.parentId];
      const idx = grp.childIds.indexOf(src.id);
      normalized.parentId = grp.id;
      if (idx >= 0) grp.childIds.splice(idx, 1, normalized.id);
      else grp.childIds.push(normalized.id);
      delete nextDoc.objects[src.id];
    } else if (layer) {
      if (!cfg.keepOriginal) {
        const idx = layer.objectIds.indexOf(item.sourceId);
        if (idx >= 0) layer.objectIds.splice(idx, 1, normalized.id);
        else layer.objectIds.push(normalized.id);
        delete nextDoc.objects[item.sourceId];
      } else {
        layer.objectIds.push(normalized.id);
      }
    }
  });

  // Remove any empty source groups if we replaced their children
  if (!cfg.keepOriginal && removeSet.size > 0) {
    (nextDoc.layers || []).forEach((layer) => {
      layer.objectIds = (layer.objectIds || []).filter((oid) => Boolean(nextDoc.objects[oid]));
    });
  }

  return {
    ok: true,
    nextDoc,
    createdIds,
    selectedIds: createdIds,
    label: `Envelope Distort (${cfg.mode === 'warp' ? cfg.preset : cfg.mode})`,
    message: `Envelope Distort aplicado em ${createdIds.length} objeto(s).`,
  };
}
