import { createId } from '../core/id.js';
import { pathObjectToSvgPath, shapeToAnchors, anchorsToSvgPath } from '../geometry/pathParser.js';

function hexToRgb(hex) {
  const clean = String(hex || '#8B5CF6').replace('#', '');
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean.padEnd(6, '0').slice(0, 6);
  const num = parseInt(full, 16);
  return {
    r: (num >> 16) & 255,
    g: (num >> 8) & 255,
    b: num & 255,
  };
}

function rgbToHex(r, g, b) {
  const clampByte = (v) => Math.max(0, Math.min(255, Math.round(v)));
  return (
    '#' +
    [clampByte(r), clampByte(g), clampByte(b)]
      .map((v) => v.toString(16).padStart(2, '0'))
      .join('')
  );
}

function lerpColorRgba(c00, c10, c01, c11, u, v) {
  const p00 = hexToRgb(c00.color);
  const p10 = hexToRgb(c10.color);
  const p01 = hexToRgb(c01.color);
  const p11 = hexToRgb(c11.color);
  const w00 = (1 - u) * (1 - v);
  const w10 = u * (1 - v);
  const w01 = (1 - u) * v;
  const w11 = u * v;
  return {
    color: rgbToHex(
      p00.r * w00 + p10.r * w10 + p01.r * w01 + p11.r * w11,
      p00.g * w00 + p10.g * w10 + p01.g * w01 + p11.g * w11,
      p00.b * w00 + p10.b * w10 + p01.b * w01 + p11.b * w11
    ),
    opacity:
      (c00.opacity ?? 1) * w00 +
      (c10.opacity ?? 1) * w10 +
      (c01.opacity ?? 1) * w01 +
      (c11.opacity ?? 1) * w11,
  };
}

export function createDefaultMeshGradient(rows = 2, cols = 2, paletteColors = ['#8B5CF6', '#38BDF8', '#EC4899', '#F59E0B']) {
  const rCount = Math.max(1, Math.min(6, rows));
  const cCount = Math.max(1, Math.min(6, cols));
  const nodes = [];
  for (let r = 0; r <= rCount; r++) {
    const v = r / rCount;
    for (let c = 0; c <= cCount; c++) {
      const u = c / cCount;
      const c00 = { color: paletteColors[0] || '#8B5CF6', opacity: 1 };
      const c10 = { color: paletteColors[1] || '#38BDF8', opacity: 1 };
      const c01 = { color: paletteColors[2] || '#EC4899', opacity: 1 };
      const c11 = { color: paletteColors[3] || '#F59E0B', opacity: 1 };
      const interp = lerpColorRgba(c00, c10, c01, c11, u, v);
      nodes.push({
        id: createId('mnode'),
        row: r,
        col: c,
        u,
        v,
        color: interp.color,
        opacity: 1,
      });
    }
  }
  return { rows: rCount, cols: cCount, subdivisions: 4, nodes };
}

export function resizeMeshGrid(meshData, newRows, newCols) {
  if (!meshData || !Array.isArray(meshData.nodes) || meshData.nodes.length === 0) {
    return createDefaultMeshGradient(newRows, newCols);
  }
  const rCount = Math.max(1, Math.min(6, newRows));
  const cCount = Math.max(1, Math.min(6, newCols));
  const oldRows = meshData.rows || 2;
  const oldCols = meshData.cols || 2;

  const sampleOld = (u, v) => {
    const cF = Math.max(0, Math.min(oldCols - 0.0001, u * oldCols));
    const rF = Math.max(0, Math.min(oldRows - 0.0001, v * oldRows));
    const c0 = Math.floor(cF);
    const r0 = Math.floor(rF);
    const c1 = Math.min(oldCols, c0 + 1);
    const r1 = Math.min(oldRows, r0 + 1);
    const getN = (rr, cc) => meshData.nodes.find((n) => n.row === rr && n.col === cc) || meshData.nodes[0];
    return lerpColorRgba(getN(r0, c0), getN(r0, c1), getN(r1, c0), getN(r1, c1), cF - c0, rF - r0);
  };

  const nodes = [];
  for (let r = 0; r <= rCount; r++) {
    const v = r / rCount;
    for (let c = 0; c <= cCount; c++) {
      const u = c / cCount;
      const s = sampleOld(u, v);
      nodes.push({ id: createId('mnode'), row: r, col: c, u, v, color: s.color, opacity: Number(s.opacity.toFixed(3)) });
    }
  }
  return { rows: rCount, cols: cCount, subdivisions: meshData.subdivisions || 4, nodes };
}

export function distributeGradientStopsEvenly(stops) {
  if (!Array.isArray(stops) || stops.length < 2) return stops;
  const sorted = [...stops].sort((a, b) => (a.offset ?? 0) - (b.offset ?? 0));
  const last = sorted.length - 1;
  return sorted.map((st, idx) => ({
    ...st,
    offset: Number((idx / last).toFixed(4)),
  }));
}

export function computeMeshPatchQuads(meshData, width, height) {
  if (!meshData || !Array.isArray(meshData.nodes) || meshData.nodes.length === 0) return [];
  const rows = Math.max(1, meshData.rows || 2);
  const cols = Math.max(1, meshData.cols || 2);
  const subs = Math.max(2, Math.min(6, meshData.subdivisions || 4));
  const getNode = (r, c) => meshData.nodes.find((n) => n.row === r && n.col === c) || { u: c / cols, v: r / rows, color: '#8B5CF6', opacity: 1 };

  const quads = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const n00 = getNode(r, c);
      const n10 = getNode(r, c + 1);
      const n01 = getNode(r + 1, c);
      const n11 = getNode(r + 1, c + 1);

      const pt = (lu, lv) => {
        const w00 = (1 - lu) * (1 - lv);
        const w10 = lu * (1 - lv);
        const w01 = (1 - lu) * lv;
        const w11 = lu * lv;
        return {
          x: (n00.u * w00 + n10.u * w10 + n01.u * w01 + n11.u * w11) * width,
          y: (n00.v * w00 + n10.v * w10 + n01.v * w01 + n11.v * w11) * height,
        };
      };

      for (let sr = 0; sr < subs; sr++) {
        const v0 = sr / subs;
        const v1 = (sr + 1) / subs;
        for (let sc = 0; sc < subs; sc++) {
          const u0 = sc / subs;
          const u1 = (sc + 1) / subs;
          const pA = pt(u0, v0);
          const pB = pt(u1, v0);
          const pC = pt(u1, v1);
          const pD = pt(u0, v1);
          const col = lerpColorRgba(n00, n10, n01, n11, (u0 + u1) / 2, (v0 + v1) / 2);
          quads.push({
            points: [pA, pB, pC, pD],
            color: col.color,
            opacity: col.opacity,
          });
        }
      }
    }
  }
  return quads;
}

export function getObjectGeometrySvgPath(obj) {
  if (!obj) return '';
  if (obj.kind === 'path') return pathObjectToSvgPath(obj);
  if (obj.kind === 'shape') {
    const { anchors, closed } = shapeToAnchors(obj);
    return anchorsToSvgPath(anchors, closed);
  }
  const w = Math.max(2, obj.transform?.width || 100);
  const h = Math.max(2, obj.transform?.height || 100);
  return `M 0 0 L ${w} 0 L ${w} ${h} L 0 ${h} Z`;
}

export function buildMeshGradientDomNodes(svgElFn, clipId, meshData, obj, fillOpacity = 1) {
  const w = Math.max(2, obj.transform?.width || 100);
  const h = Math.max(2, obj.transform?.height || 100);
  const quads = computeMeshPatchQuads(meshData, w, h);
  const d = getObjectGeometrySvgPath(obj);

  const clipEl = svgElFn('clipPath', { id: clipId }, [svgElFn('path', { d })]);
  const meshGroup = svgElFn('g', { 'clip-path': `url(#${clipId})`, opacity: fillOpacity });
  quads.forEach((q) => {
    const pd = `M ${q.points[0].x.toFixed(2)} ${q.points[0].y.toFixed(2)} L ${q.points[1].x.toFixed(2)} ${q.points[1].y.toFixed(2)} L ${q.points[2].x.toFixed(2)} ${q.points[2].y.toFixed(2)} L ${q.points[3].x.toFixed(2)} ${q.points[3].y.toFixed(2)} Z`;
    meshGroup.appendChild(svgElFn('path', {
      d: pd,
      fill: q.color,
      'fill-opacity': q.opacity < 0.999 ? q.opacity.toFixed(3) : undefined,
      stroke: q.color,
      'stroke-width': '0.6',
      'stroke-linejoin': 'round',
    }));
  });
  return { clipEl, meshGroup };
}

export function serializeMeshGradientSvgMarkup(clipId, meshData, obj, fillOpacity = 1, precision = 2) {
  const w = Math.max(2, obj.transform?.width || 100);
  const h = Math.max(2, obj.transform?.height || 100);
  const quads = computeMeshPatchQuads(meshData, w, h);
  const d = getObjectGeometrySvgPath(obj);
  const f = (n) => Number(n.toFixed(precision));
  const clipMarkup = `<clipPath id="${clipId}"><path d="${d}"/></clipPath>`;
  const paths = quads.map((q) => {
    const pd = `M ${f(q.points[0].x)} ${f(q.points[0].y)} L ${f(q.points[1].x)} ${f(q.points[1].y)} L ${f(q.points[2].x)} ${f(q.points[2].y)} L ${f(q.points[3].x)} ${f(q.points[3].y)} Z`;
    const opAttr = q.opacity < 0.999 ? ` fill-opacity="${q.opacity.toFixed(3)}"` : '';
    return `<path d="${pd}" fill="${q.color}"${opAttr} stroke="${q.color}" stroke-width="0.6" stroke-linejoin="round"/>`;
  }).join('');
  return {
    clipMarkup,
    groupMarkup: `<g clip-path="url(#${clipId})" opacity="${fillOpacity}">${paths}</g>`,
  };
}
