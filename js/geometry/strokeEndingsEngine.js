import { createId } from '../core/id.js';
import { clamp, dist, evalCubicBezier } from './math.js';
import { subdivideCubicAt } from './nodeEngine.js';
import { getResolvedSubpaths, shapeToAnchors, subpathsToSvgPath } from './pathParser.js';

export const STROKE_MARKER_TYPES = [
  { value: 'none', label: 'Nenhuma' },
  { value: 'triangle', label: 'Seta Cheia' },
  { value: 'arrow', label: 'Seta Aberta' },
  { value: 'stealth', label: 'Seta Stealth' },
  { value: 'chevron', label: 'Chevron Duplo' },
  { value: 'circle', label: 'Círculo' },
  { value: 'dot-hollow', label: 'Círculo Vazado' },
  { value: 'square', label: 'Quadrado' },
  { value: 'diamond', label: 'Losango' },
  { value: 'bar', label: 'Barra' },
  { value: 'slash', label: 'Barra Inclinada' },
  { value: 'custom', label: 'SVG Personalizado' },
];

export function hasActiveStrokeTrim(stroke) {
  if (!stroke) return false;
  const s = clamp(Number(stroke.trimStart ?? 0), 0, 100);
  const e = clamp(Number(stroke.trimEnd ?? 100), 0, 100);
  const off = Number(stroke.trimOffset ?? 0) || 0;
  return Math.abs(s) > 0.01 || Math.abs(e - 100) > 0.01 || Math.abs(off) > 0.01;
}

export function hasActiveStrokeMarkers(stroke) {
  if (!stroke) return false;
  const sm = stroke.startMarker && stroke.startMarker !== 'none';
  const mm = stroke.midMarker && stroke.midMarker !== 'none';
  const em = stroke.endMarker && stroke.endMarker !== 'none';
  return Boolean(sm || mm || em);
}

function buildCubicArcLut(p0, p1, p2, p3, steps = 32) {
  const lut = new Array(steps + 1);
  lut[0] = { t: 0, s: 0 };
  let prev = p0;
  let total = 0;
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const pt = evalCubicBezier(p0, p1, p2, p3, t);
    total += dist(prev, pt);
    lut[i] = { t, s: total };
    prev = pt;
  }
  return { lut, len: total };
}

function distToCubicParamT(seg, targetDist) {
  if (!seg.isCurved) {
    return seg.len > 1e-8 ? clamp(targetDist / seg.len, 0, 1) : 0;
  }
  if (targetDist <= 0) return 0;
  if (targetDist >= seg.len) return 1;
  const lut = seg.lut;
  let lo = 0;
  let hi = lut.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (lut[mid].s < targetDist) lo = mid;
    else hi = mid;
  }
  const s0 = lut[lo].s;
  const s1 = lut[hi].s;
  const span = Math.max(1e-9, s1 - s0);
  const frac = clamp((targetDist - s0) / span, 0, 1);
  return lut[lo].t + (lut[hi].t - lut[lo].t) * frac;
}

function sliceSegmentBetweenParams(seg, tA, tB) {
  const a = clamp(tA, 0, 1);
  const b = clamp(tB, 0, 1);
  if (b <= a + 1e-6) return null;

  if (!seg.isCurved) {
    const p0 = {
      x: seg.p0.x + (seg.p3.x - seg.p0.x) * a,
      y: seg.p0.y + (seg.p3.y - seg.p0.y) * a,
    };
    const p3 = {
      x: seg.p0.x + (seg.p3.x - seg.p0.x) * b,
      y: seg.p0.y + (seg.p3.y - seg.p0.y) * b,
    };
    return { p0, p1: null, p2: null, p3, isCurved: false };
  }

  let cur0 = seg.p0;
  let cur1 = seg.p1;
  let cur2 = seg.p2;
  let cur3 = seg.p3;
  let relB = b;

  if (a > 1e-5) {
    const split1 = subdivideCubicAt(cur0, cur1, cur2, cur3, a);
    cur0 = split1.s;
    cur1 = split1.r1;
    cur2 = split1.q2;
    relB = clamp((b - a) / (1 - a), 0, 1);
  }
  if (relB < 1 - 1e-5) {
    const split2 = subdivideCubicAt(cur0, cur1, cur2, cur3, relB);
    cur1 = split2.q0;
    cur2 = split2.r0;
    cur3 = split2.s;
  }

  return { p0: cur0, p1: cur1, p2: cur2, p3: cur3, isCurved: true };
}

function buildSubpathSegmentRecords(sp) {
  const anchors = sp.anchors || [];
  if (anchors.length < 2) return { segs: [], totalLen: 0 };
  const segCount = sp.closed ? anchors.length : anchors.length - 1;
  const segs = [];
  let cum = 0;

  for (let i = 0; i < segCount; i++) {
    const a = anchors[i];
    const b = anchors[(i + 1) % anchors.length];
    const isCurved = Boolean(a.outHandle || b.inHandle);
    const p0 = { x: a.x, y: a.y };
    const p3 = { x: b.x, y: b.y };
    const p1 = a.outHandle ? { x: a.outHandle.x, y: a.outHandle.y } : p0;
    const p2 = b.inHandle ? { x: b.inHandle.x, y: b.inHandle.y } : p3;

    let len = 0;
    let lut = null;
    if (!isCurved) {
      len = dist(p0, p3);
    } else {
      const info = buildCubicArcLut(p0, p1, p2, p3, 32);
      len = info.len;
      lut = info.lut;
    }

    if (len > 1e-5) {
      segs.push({
        p0,
        p1,
        p2,
        p3,
        isCurved,
        len,
        lut,
        cumStart: cum,
        cumEnd: cum + len,
      });
      cum += len;
    }
  }

  return { segs, totalLen: cum };
}

function sliceRecordsByDistanceRange(segs, distStart, distEnd) {
  const sliced = [];
  for (const s of segs) {
    if (s.cumEnd <= distStart + 1e-5 || s.cumStart >= distEnd - 1e-5) continue;
    const localStart = clamp(distStart - s.cumStart, 0, s.len);
    const localEnd = clamp(distEnd - s.cumStart, 0, s.len);
    const tA = distToCubicParamT(s, localStart);
    const tB = distToCubicParamT(s, localEnd);
    const piece = sliceSegmentBetweenParams(s, tA, tB);
    if (piece && (piece.isCurved || dist(piece.p0, piece.p3) > 1e-4)) {
      sliced.push(piece);
    }
  }
  return sliced;
}

function segmentListToSubpath(segList, closed = false) {
  if (!segList || segList.length === 0) return null;
  const anchors = [];
  for (let i = 0; i < segList.length; i++) {
    const cur = segList[i];
    const prev = i > 0 ? segList[i - 1] : null;
    anchors.push({
      id: createId('vtx'),
      x: cur.p0.x,
      y: cur.p0.y,
      inHandle: prev && prev.isCurved ? { x: prev.p2.x, y: prev.p2.y } : null,
      outHandle: cur.isCurved ? { x: cur.p1.x, y: cur.p1.y } : null,
      type: 'cusp',
    });
  }
  const last = segList[segList.length - 1];
  if (!closed) {
    anchors.push({
      id: createId('vtx'),
      x: last.p3.x,
      y: last.p3.y,
      inHandle: last.isCurved ? { x: last.p2.x, y: last.p2.y } : null,
      outHandle: null,
      type: 'corner',
    });
  } else if (last.isCurved && anchors.length > 0) {
    anchors[0].inHandle = { x: last.p2.x, y: last.p2.y };
  }
  return {
    id: createId('sub'),
    closed,
    anchors,
  };
}

/**
 * Returns trimmed local-space subpaths for `obj` according to `stroke.trimStart`, `stroke.trimEnd`, `stroke.trimOffset`.
 */
export function getTrimmedObjectSubpaths(obj) {
  if (!obj) return [];
  const rawSubpaths = obj.kind === 'path'
    ? getResolvedSubpaths(obj)
    : obj.kind === 'shape'
    ? [{ id: 'shape_0', ...shapeToAnchors(obj) }]
    : [];

  if (rawSubpaths.length === 0) return [];
  const stroke = obj.stroke;
  if (!hasActiveStrokeTrim(stroke)) return rawSubpaths;

  const rawS = clamp(Number(stroke.trimStart ?? 0), 0, 100);
  const rawE = clamp(Number(stroke.trimEnd ?? 100), 0, 100);
  const startFrac = Math.min(rawS, rawE) / 100;
  const endFrac = Math.max(rawS, rawE) / 100;
  const spanFrac = endFrac - startFrac;
  const offFrac = (Number(stroke.trimOffset ?? 0) || 0) / 100;

  if (spanFrac <= 1e-4) return [];

  const out = [];
  for (const sp of rawSubpaths) {
    const { segs, totalLen } = buildSubpathSegmentRecords(sp);
    if (segs.length === 0 || totalLen <= 1e-5) continue;

    if (!sp.closed) {
      const a = clamp(startFrac + offFrac, 0, 1);
      const b = clamp(endFrac + offFrac, 0, 1);
      if (b - a <= 1e-4) continue;
      const sliced = sliceRecordsByDistanceRange(segs, a * totalLen, b * totalLen);
      const sub = segmentListToSubpath(sliced, false);
      if (sub) out.push(sub);
    } else {
      if (spanFrac >= 0.9999) {
        out.push(sp);
        continue;
      }
      const wrappedStart = (((startFrac + offFrac) % 1) + 1) % 1;
      const wrappedEnd = wrappedStart + spanFrac;
      if (wrappedEnd <= 1 + 1e-6) {
        const sliced = sliceRecordsByDistanceRange(segs, wrappedStart * totalLen, wrappedEnd * totalLen);
        const sub = segmentListToSubpath(sliced, false);
        if (sub) out.push(sub);
      } else {
        const part1 = sliceRecordsByDistanceRange(segs, wrappedStart * totalLen, totalLen);
        const part2 = sliceRecordsByDistanceRange(segs, 0, (wrappedEnd - 1) * totalLen);
        const sub = segmentListToSubpath([...part1, ...part2], false);
        if (sub) out.push(sub);
      }
    }
  }
  return out;
}

export function getTrimmedObjectSvgPath(obj) {
  const subs = getTrimmedObjectSubpaths(obj);
  return subpathsToSvgPath(subs);
}

/**
 * Computes SVG marker attributes (viewBox, refX, refY, markerWidth, markerHeight, inner shapes)
 * for a given marker type, role ('start' | 'end'), color, opacity, and markerScale.
 */
export function getSvgMarkerDescriptor(type, role, color, opacity = 1, markerScale = 1, opts = {}) {
  if (!type || type === 'none') return null;
  const sc = clamp(Number(markerScale ?? 1) || 1, 0.25, 6);
  const units = opts.markerUnits === 'userSpaceOnUse' ? 'userSpaceOnUse' : 'strokeWidth';
  const baseSize = units === 'userSpaceOnUse' ? 14 : 4.5;
  const size = Number((baseSize * sc).toFixed(3));
  const op = clamp(Number(opacity ?? 1), 0, 1);
  const isStart = role === 'start';

  const common = {
    type,
    role,
    viewBox: opts.viewBox || '0 0 12 12',
    markerWidth: size,
    markerHeight: size,
    refX: opts.refX !== undefined && opts.refX !== null ? Number(opts.refX) : 6,
    refY: opts.refY !== undefined && opts.refY !== null ? Number(opts.refY) : 6,
    orient: opts.orient || 'auto',
    markerUnits: units,
    elements: [],
  };

  if (type === 'custom') {
    const customD = (opts.customPath || 'M 2 2 L 10 6 L 2 10 Z').trim();
    common.elements.push({
      tag: 'path',
      attrs: {
        d: customD,
        fill: opts.customFill === 'none' ? 'none' : color,
        'fill-opacity': opts.customFill === 'none' ? undefined : (op < 0.999 ? op : undefined),
        stroke: opts.customStroke ? color : undefined,
        'stroke-width': opts.customStroke ? 1.5 : undefined,
      },
    });
    return common;
  }

  if (type === 'triangle') {
    if (opts.refX === undefined) common.refX = isStart ? 3.5 : 8.5;
    common.elements.push({
      tag: 'path',
      attrs: {
        d: isStart ? 'M 10 2 L 2 6 L 10 10 Z' : 'M 2 2 L 10 6 L 2 10 Z',
        fill: color,
        'fill-opacity': op < 0.999 ? op : undefined,
      },
    });
    return common;
  }

  if (type === 'stealth') {
    if (opts.refX === undefined) common.refX = isStart ? 3 : 9;
    common.elements.push({
      tag: 'path',
      attrs: {
        d: isStart ? 'M 10.5 2 L 1.8 6 L 10.5 10 L 8.2 6 Z' : 'M 1.5 2 L 10.2 6 L 1.5 10 L 3.8 6 Z',
        fill: color,
        'fill-opacity': op < 0.999 ? op : undefined,
      },
    });
    return common;
  }

  if (type === 'arrow') {
    if (opts.refX === undefined) common.refX = isStart ? 3.8 : 8.2;
    common.elements.push({
      tag: 'path',
      attrs: {
        d: isStart ? 'M 9.5 2.2 L 2.8 6 L 9.5 9.8' : 'M 2.5 2.2 L 9.2 6 L 2.5 9.8',
        fill: 'none',
        stroke: color,
        'stroke-opacity': op < 0.999 ? op : undefined,
        'stroke-width': 1.75,
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
      },
    });
    return common;
  }

  if (type === 'chevron') {
    common.elements.push({
      tag: 'path',
      attrs: {
        d: isStart ? 'M 7.5 2.2 L 3 6 L 7.5 9.8 M 10.5 2.2 L 6 6 L 10.5 9.8' : 'M 2 2.2 L 6.5 6 L 2 9.8 M 5 2.2 L 9.5 6 L 5 9.8',
        fill: 'none',
        stroke: color,
        'stroke-opacity': op < 0.999 ? op : undefined,
        'stroke-width': 1.5,
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
      },
    });
    return common;
  }

  if (type === 'circle') {
    common.elements.push({
      tag: 'circle',
      attrs: {
        cx: 6,
        cy: 6,
        r: 3.4,
        fill: color,
        'fill-opacity': op < 0.999 ? op : undefined,
      },
    });
    return common;
  }

  if (type === 'dot-hollow') {
    common.elements.push({
      tag: 'circle',
      attrs: {
        cx: 6,
        cy: 6,
        r: 3.2,
        fill: '#0F1117',
        stroke: color,
        'stroke-width': 1.7,
        'stroke-opacity': op < 0.999 ? op : undefined,
      },
    });
    return common;
  }

  if (type === 'square') {
    common.elements.push({
      tag: 'rect',
      attrs: {
        x: 2.6,
        y: 2.6,
        width: 6.8,
        height: 6.8,
        fill: color,
        'fill-opacity': op < 0.999 ? op : undefined,
      },
    });
    return common;
  }

  if (type === 'diamond') {
    common.elements.push({
      tag: 'path',
      attrs: {
        d: 'M 6 1.6 L 10.4 6 L 6 10.4 L 1.6 6 Z',
        fill: color,
        'fill-opacity': op < 0.999 ? op : undefined,
      },
    });
    return common;
  }

  if (type === 'bar') {
    common.elements.push({
      tag: 'path',
      attrs: {
        d: 'M 6 1.5 L 6 10.5',
        fill: 'none',
        stroke: color,
        'stroke-opacity': op < 0.999 ? op : undefined,
        'stroke-width': 1.9,
        'stroke-linecap': 'round',
      },
    });
    return common;
  }

  if (type === 'slash') {
    common.elements.push({
      tag: 'path',
      attrs: {
        d: 'M 3.2 10 L 8.8 2',
        fill: 'none',
        stroke: color,
        'stroke-opacity': op < 0.999 ? op : undefined,
        'stroke-width': 1.8,
        'stroke-linecap': 'round',
      },
    });
    return common;
  }

  return null;
}

export function serializeSvgMarkerDef(id, desc) {
  if (!desc) return '';
  const inner = desc.elements
    .map((el) => {
      const attrs = Object.entries(el.attrs)
        .filter(([, v]) => v !== undefined && v !== null)
        .map(([k, v]) => `${k}="${v}"`)
        .join(' ');
      return `<${el.tag} ${attrs}/>`;
    })
    .join('');
  return `<marker id="${id}" data-marker-type="${desc.type}" data-marker-role="${desc.role}" viewBox="${desc.viewBox}" refX="${desc.refX}" refY="${desc.refY}" markerWidth="${desc.markerWidth}" markerHeight="${desc.markerHeight}" orient="${desc.orient}" markerUnits="${desc.markerUnits}">${inner}</marker>`;
}

/**
 * Generates closed world-space vector loop(s) representing a stroke marker (arrowhead/cap shape)
 * positioned at `pt` oriented along unit direction `dir` (pointing in the path travel direction).
 * Used by `strokeToPathEngine.js` when expanding strokes into paths.
 */
export function buildMarkerWorldLoops(type, role, pt, dir, strokeWidth, markerScale = 1) {
  if (!type || type === 'none' || !pt || !dir || strokeWidth <= 0) return [];
  const sc = clamp(Number(markerScale ?? 1) || 1, 0.25, 6);
  const unit = (4.5 * sc * strokeWidth) / 12; // 1 SVG viewBox unit in world px
  const refX = type === 'triangle'
    ? (role === 'start' ? 3.5 : 8.5)
    : type === 'arrow'
    ? (role === 'start' ? 3.8 : 8.2)
    : 6;
  const refY = 6;

  const toWorld = (mx, my) => {
    const lx = (mx - refX) * unit;
    const ly = (my - refY) * unit;
    return {
      x: pt.x + dir.x * lx - dir.y * ly,
      y: pt.y + dir.y * lx + dir.x * ly,
    };
  };

  const makeLine = (a, b) => ({
    p0: a,
    p1: a,
    p2: b,
    p3: b,
    isCurved: false,
  });

  const ptsToLoop = (pts) => {
    const loop = [];
    for (let i = 0; i < pts.length; i++) {
      loop.push(makeLine(pts[i], pts[(i + 1) % pts.length]));
    }
    return loop;
  };

  const isStart = role === 'start';

  if (type === 'triangle') {
    const pts = isStart
      ? [toWorld(10, 2), toWorld(2, 6), toWorld(10, 10)]
      : [toWorld(2, 2), toWorld(10, 6), toWorld(2, 10)];
    return [ptsToLoop(pts)];
  }

  if (type === 'square') {
    return [ptsToLoop([toWorld(2.6, 2.6), toWorld(9.4, 2.6), toWorld(9.4, 9.4), toWorld(2.6, 9.4)])];
  }

  if (type === 'diamond') {
    return [ptsToLoop([toWorld(6, 1.6), toWorld(10.4, 6), toWorld(6, 10.4), toWorld(1.6, 6)])];
  }

  if (type === 'circle') {
    const r = 3.4 * unit;
    const k = 0.5522847498 * r;
    const c = toWorld(6, 6);
    const top = { x: c.x, y: c.y - r };
    const right = { x: c.x + r, y: c.y };
    const bot = { x: c.x, y: c.y + r };
    const left = { x: c.x - r, y: c.y };
    return [[
      { p0: top, p1: { x: top.x + k, y: top.y }, p2: { x: right.x, y: right.y - k }, p3: right, isCurved: true },
      { p0: right, p1: { x: right.x, y: right.y + k }, p2: { x: bot.x + k, y: bot.y }, p3: bot, isCurved: true },
      { p0: bot, p1: { x: bot.x - k, y: bot.y }, p2: { x: left.x, y: left.y + k }, p3: left, isCurved: true },
      { p0: left, p1: { x: left.x, y: left.y - k }, p2: { x: top.x - k, y: top.y }, p3: top, isCurved: true },
    ]];
  }

  if (type === 'bar') {
    const hw = 0.95 * unit;
    return [ptsToLoop([
      toWorld(6 - hw / unit, 1.5),
      toWorld(6 + hw / unit, 1.5),
      toWorld(6 + hw / unit, 10.5),
      toWorld(6 - hw / unit, 10.5),
    ])];
  }

  if (type === 'arrow') {
    // Open chevron expanded as thick V stroke polygon
    const a = isStart ? toWorld(9.5, 2.2) : toWorld(2.5, 2.2);
    const tip = isStart ? toWorld(2.8, 6) : toWorld(9.2, 6);
    const b = isStart ? toWorld(9.5, 9.8) : toWorld(2.5, 9.8);
    const hw = 0.875 * unit;
    const u1 = { x: tip.x - a.x, y: tip.y - a.y };
    const l1 = Math.hypot(u1.x, u1.y) || 1;
    const n1 = { x: (-u1.y / l1) * hw, y: (u1.x / l1) * hw };
    const u2 = { x: b.x - tip.x, y: b.y - tip.y };
    const l2 = Math.hypot(u2.x, u2.y) || 1;
    const n2 = { x: (-u2.y / l2) * hw, y: (u2.x / l2) * hw };
    return [
      ptsToLoop([
        { x: a.x + n1.x, y: a.y + n1.y },
        { x: tip.x + n1.x, y: tip.y + n1.y },
        { x: tip.x - n1.x, y: tip.y - n1.y },
        { x: a.x - n1.x, y: a.y - n1.y },
      ]),
      ptsToLoop([
        { x: tip.x + n2.x, y: tip.y + n2.y },
        { x: b.x + n2.x, y: b.y + n2.y },
        { x: b.x - n2.x, y: b.y - n2.y },
        { x: tip.x - n2.x, y: tip.y - n2.y },
      ]),
    ];
  }

  return [];
}
