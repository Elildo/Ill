/**
 * ADGS — Geometry Adapter.
 * Interprets all Illustra Studio vector objects (shapes, paths, cubic Bézier curves,
 * concave polygons, multi-contours, holes, converted text, groups) in LOCAL object space.
 * Never stores screen coordinates — zoom, pan, and object moves cannot alter the gradient.
 */

import { getResolvedSubpaths, shapeToAnchors } from '../geometry/pathParser.js';
import { clamp } from '../geometry/math.js';
import { normalizeAdgsConfig } from './adgsColorField.js';

/**
 * Signed area of a 2D polygon (positive = CCW in standard coords, negative = CW).
 */
export function computePolygonSignedArea(pts) {
  if (!pts || pts.length < 3) return 0;
  let sum = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return sum * 0.5;
}

export function pointInPolygon(px, py, poly) {
  if (!poly || poly.length < 3) return false;
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x, yi = poly[i].y;
    const xj = poly[j].x, yj = poly[j].y;
    const intersect = (yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function computePointsBBox(pts) {
  if (!pts || pts.length === 0) {
    return { minX: 0, minY: 0, maxX: 1, maxY: 1, width: 1, height: 1 };
  }
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return {
    minX,
    minY,
    maxX,
    maxY,
    width: Math.max(1e-3, maxX - minX),
    height: Math.max(1e-3, maxY - minY),
  };
}

/**
 * Curvature-adaptive De Casteljau cubic Bézier subdivision.
 * Stops when control-point distance to chord falls below `flatnessTol`.
 */
function flattenCubicAdaptive(p0, p1, p2, p3, flatnessTol, out, depth = 0, maxDepth = 6) {
  const dx = p3.x - p0.x;
  const dy = p3.y - p0.y;
  const dLen = Math.hypot(dx, dy);
  let err;
  if (dLen < 1e-5) {
    err = Math.max(Math.hypot(p1.x - p0.x, p1.y - p0.y), Math.hypot(p2.x - p0.x, p2.y - p0.y));
  } else {
    const d1 = Math.abs((p1.x - p3.x) * dy - (p1.y - p3.y) * dx) / dLen;
    const d2 = Math.abs((p2.x - p3.x) * dy - (p2.y - p3.y) * dx) / dLen;
    err = Math.max(d1, d2);
  }
  if (err <= flatnessTol || depth >= maxDepth) {
    out.push({ x: p3.x, y: p3.y });
    return;
  }
  const m01 = { x: (p0.x + p1.x) * 0.5, y: (p0.y + p1.y) * 0.5 };
  const m12 = { x: (p1.x + p2.x) * 0.5, y: (p1.y + p2.y) * 0.5 };
  const m23 = { x: (p2.x + p3.x) * 0.5, y: (p2.y + p3.y) * 0.5 };
  const m012 = { x: (m01.x + m12.x) * 0.5, y: (m01.y + m12.y) * 0.5 };
  const m123 = { x: (m12.x + m23.x) * 0.5, y: (m12.y + m23.y) * 0.5 };
  const mid = { x: (m012.x + m123.x) * 0.5, y: (m012.y + m123.y) * 0.5 };
  flattenCubicAdaptive(p0, m01, m012, mid, flatnessTol, out, depth + 1, maxDepth);
  flattenCubicAdaptive(mid, m123, m23, p3, flatnessTol, out, depth + 1, maxDepth);
}

/**
 * Resolves raw local subpaths with stable vertex IDs for any object kind.
 */
export function resolveObjectLocalSubpaths(obj) {
  if (!obj) return [];
  if (obj.kind === 'path' || (Array.isArray(obj.subpaths) && obj.subpaths.length > 0)) {
    const subs = getResolvedSubpaths(obj);
    return subs.map((sp, sIdx) => ({
      id: sp.id || `sub_${sIdx}`,
      closed: sp.closed !== false,
      anchors: (sp.anchors || []).map((a, aIdx) => ({
        id: a.id || `s${sIdx}_v${aIdx}`,
        x: Number(a.x) || 0,
        y: Number(a.y) || 0,
        inHandle: a.inHandle ? { x: Number(a.inHandle.x) || 0, y: Number(a.inHandle.y) || 0 } : null,
        outHandle: a.outHandle ? { x: Number(a.outHandle.x) || 0, y: Number(a.outHandle.y) || 0 } : null,
        type: a.type || 'corner',
      })),
    }));
  }
  if (obj.kind === 'shape') {
    const res = shapeToAnchors(obj);
    const anchors = Array.isArray(res) ? res : res?.anchors;
    const closed = Array.isArray(res) ? obj.shapeKind !== 'line' : res?.closed !== false;
    if (Array.isArray(anchors) && anchors.length >= 2) {
      return [
        {
          id: 'sub_0',
          closed,
          anchors: anchors.map((a, aIdx) => ({
            id: a.id || `s0_v${aIdx}`,
            x: Number(a.x) || 0,
            y: Number(a.y) || 0,
            inHandle: a.inHandle ? { x: Number(a.inHandle.x) || 0, y: Number(a.inHandle.y) || 0 } : null,
            outHandle: a.outHandle ? { x: Number(a.outHandle.x) || 0, y: Number(a.outHandle.y) || 0 } : null,
            type: a.type || 'corner',
          })),
        },
      ];
    }
  }
  const w = Math.max(1, obj.transform?.width || 100);
  const h = Math.max(1, obj.transform?.height || 100);
  return [
    {
      id: 'sub_0',
      closed: true,
      anchors: [
        { id: 'box_0', x: 0, y: 0, inHandle: null, outHandle: null, type: 'corner' },
        { id: 'box_1', x: w, y: 0, inHandle: null, outHandle: null, type: 'corner' },
        { id: 'box_2', x: w, y: h, inHandle: null, outHandle: null, type: 'corner' },
        { id: 'box_3', x: 0, y: h, inHandle: null, outHandle: null, type: 'corner' },
      ],
    },
  ];
}

/**
 * Deduplicates consecutive nearly-identical vertices on a closed contour.
 */
function dedupeRing(pts, eps = 1e-3) {
  const out = [];
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const prev = out[out.length - 1];
    if (!prev || Math.hypot(p.x - prev.x, p.y - prev.y) > eps) {
      out.push(p);
    }
  }
  while (out.length > 2 && Math.hypot(out[0].x - out[out.length - 1].x, out[0].y - out[out.length - 1].y) <= eps) {
    out.pop();
  }
  return out;
}

/**
 * Classifies closed contours into outer regions and their nested hole contours
 * using even-odd containment depth, supporting compound paths & multiple holes.
 */
export function classifyContoursWithHoles(rings) {
  const items = rings
    .map((pts, idx) => ({
      idx,
      pts: dedupeRing(pts),
      absArea: Math.abs(computePolygonSignedArea(pts)),
      bbox: computePointsBBox(pts),
      depth: 0,
      parentIdx: -1,
    }))
    .filter((it) => it.pts.length >= 3 && it.absArea > 0.5);

  if (items.length === 0) return [];

  // Sort largest area first so parents precede holes
  items.sort((a, b) => b.absArea - a.absArea);

  for (let i = 0; i < items.length; i++) {
    const sample = items[i].pts[0];
    let depth = 0;
    let parentIdx = -1;
    for (let j = i - 1; j >= 0; j--) {
      if (pointInPolygon(sample.x, sample.y, items[j].pts)) {
        depth++;
        if (parentIdx === -1) parentIdx = j;
      }
    }
    items[i].depth = depth;
    items[i].parentIdx = parentIdx;
  }

  const regions = [];
  const outerMap = new Map();
  for (let i = 0; i < items.length; i++) {
    if (items[i].depth % 2 === 0) {
      // Ensure outer ring is CCW (positive signed area)
      const outer = computePolygonSignedArea(items[i].pts) < 0 ? [...items[i].pts].reverse() : [...items[i].pts];
      const reg = { outer, holes: [] };
      regions.push(reg);
      outerMap.set(i, reg);
    } else if (items[i].parentIdx >= 0 && outerMap.has(items[i].parentIdx)) {
      // Ensure hole ring is CW (negative signed area)
      const hole = computePolygonSignedArea(items[i].pts) > 0 ? [...items[i].pts].reverse() : [...items[i].pts];
      outerMap.get(items[i].parentIdx).holes.push(hole);
    }
  }
  return regions;
}

/**
 * Extracts flattened adaptive contours + anchor displacement pairs (P_i^0 -> P_i) in local object space.
 */
export function adaptObjectGeometry(obj, adgsCfgInput = null) {
  const subs = resolveObjectLocalSubpaths(obj);
  const cfg = normalizeAdgsConfig(adgsCfgInput || obj?.fill?.adgs, obj?.fill?.gradientStops);
  const allAnchors = [];
  subs.forEach((sp) => {
    sp.anchors.forEach((a) => allAnchors.push(a));
  });
  const anchorBBox = computePointsBBox(allAnchors);
  const diag = Math.hypot(anchorBBox.width, anchorBBox.height);
  const flatnessTol = clamp((diag / 260) * (1.5 - cfg.precision * 1.15), 0.35, 6.0);

  const rings = [];
  const controlConstraints = [];
  const refAnchors = cfg.refAnchors || {};

  subs.forEach((sp) => {
    const n = sp.anchors.length;
    if (n < 2) return;
    const pts = [];
    const segCount = sp.closed ? n : n - 1;

    for (let i = 0; i < segCount; i++) {
      const a = sp.anchors[i];
      const b = sp.anchors[(i + 1) % n];
      const refA = refAnchors[a.id];
      const curA = {
        x: a.x,
        y: a.y,
        anchorId: a.id,
        refX: refA ? refA.x : a.x,
        refY: refA ? refA.y : a.y,
        isControl: true,
      };
      if (i === 0 || pts.length === 0) {
        pts.push(curA);
      } else {
        pts[pts.length - 1].anchorId = a.id;
        pts[pts.length - 1].refX = refA ? refA.x : a.x;
        pts[pts.length - 1].refY = refA ? refA.y : a.y;
        pts[pts.length - 1].isControl = true;
      }

      if (a.outHandle || b.inHandle) {
        const p0 = { x: a.x, y: a.y };
        const p1 = a.outHandle || p0;
        const p3 = { x: b.x, y: b.y };
        const p2 = b.inHandle || p3;
        const refB = refAnchors[b.id];
        const refStart = { x: refA ? refA.x : a.x, y: refA ? refA.y : a.y };
        const refEnd = { x: refB ? refB.x : b.x, y: refB ? refB.y : b.y };
        const subPts = [];
        flattenCubicAdaptive(p0, p1, p2, p3, flatnessTol, subPts, 0, 5);
        for (let k = 0; k < subPts.length; k++) {
          const frac = (k + 1) / subPts.length;
          const isLast = k === subPts.length - 1;
          pts.push({
            x: subPts[k].x,
            y: subPts[k].y,
            anchorId: isLast ? b.id : null,
            refX: isLast ? refEnd.x : refStart.x + (refEnd.x - refStart.x) * frac,
            refY: isLast ? refEnd.y : refStart.y + (refEnd.y - refStart.y) * frac,
            isControl: isLast,
          });
        }
      } else {
        const refB = refAnchors[b.id];
        pts.push({
          x: b.x,
          y: b.y,
          anchorId: b.id,
          refX: refB ? refB.x : b.x,
          refY: refB ? refB.y : b.y,
          isControl: true,
        });
      }
    }

    // Collect explicit control displacements D_i = P_i - P_i^0
    sp.anchors.forEach((a) => {
      const ref = refAnchors[a.id];
      const rx = ref ? Number(ref.x) : a.x;
      const ry = ref ? Number(ref.y) : a.y;
      controlConstraints.push({
        id: a.id,
        x: a.x,
        y: a.y,
        refX: rx,
        refY: ry,
        dx: a.x - rx,
        dy: a.y - ry,
      });
    });

    if (sp.closed && pts.length >= 3) {
      rings.push(pts);
    } else if (!sp.closed && pts.length >= 2) {
      // Open paths still participate by closing gently around their bbox
      rings.push(pts);
    }
  });

  const regions = classifyContoursWithHoles(rings);
  const allPts = [];
  regions.forEach((reg) => {
    reg.outer.forEach((p) => allPts.push(p));
    reg.holes.forEach((h) => h.forEach((p) => allPts.push(p)));
  });
  const bbox = allPts.length > 0 ? computePointsBBox(allPts) : anchorBBox;
  const refBBox = cfg.refBBox || { minX: bbox.minX, minY: bbox.minY, width: bbox.width, height: bbox.height };

  return {
    subpaths: subs,
    regions,
    bbox,
    refBBox,
    controlConstraints,
    hasDeformation: controlConstraints.some((c) => Math.hypot(c.dx, c.dy) > 1e-3),
    flatnessTol,
  };
}

/**
 * Captures the compact reference coordinate map P_i^0 for every anchor vertex in local space.
 * Calling this when activating ADGS or clicking "Reinicializar deformação" resets D_i = 0.
 */
export function captureAdgsReference(obj) {
  const subs = resolveObjectLocalSubpaths(obj);
  const refAnchors = {};
  const pts = [];
  subs.forEach((sp) => {
    sp.anchors.forEach((a) => {
      refAnchors[a.id] = { x: Number(a.x.toFixed(3)), y: Number(a.y.toFixed(3)) };
      pts.push(a);
    });
  });
  const bb = computePointsBBox(pts);
  return {
    refAnchors,
    refBBox: {
      minX: Number(bb.minX.toFixed(3)),
      minY: Number(bb.minY.toFixed(3)),
      width: Number(bb.width.toFixed(3)),
      height: Number(bb.height.toFixed(3)),
    },
    refVersion: ((obj?.fill?.adgs?.refVersion || 0) + 1),
  };
}

/**
 * Preserves the exact color field when a new vertex is inserted onto a segment (Req 5.1):
 * registers the new vertex's reference position P_new^0 along the reference segment at `t`
 * so its initial displacement D_new = 0 produces ZERO sudden color jump.
 */
export function syncAdgsReferenceOnInsert(obj, prevObj, subIdx, segIdx, t, newVertexId) {
  if (!obj || obj.fill?.type !== 'deformable' || !obj.fill.adgs || obj.fill.adgs.locked || !newVertexId) {
    return obj;
  }
  const adgs = obj.fill.adgs;
  const refAnchors = { ...(adgs.refAnchors || {}) };
  const prevSubs = resolveObjectLocalSubpaths(prevObj || obj);
  const sp = prevSubs[subIdx];
  if (sp && sp.anchors.length >= 2) {
    const a = sp.anchors[segIdx];
    const b = sp.anchors[(segIdx + 1) % sp.anchors.length];
    const rA = refAnchors[a?.id] || a;
    const rB = refAnchors[b?.id] || b;
    const tc = clamp(Number(t) || 0.5, 0, 1);
    refAnchors[newVertexId] = {
      x: Number((rA.x + (rB.x - rA.x) * tc).toFixed(3)),
      y: Number((rA.y + (rB.y - rA.y) * tc).toFixed(3)),
    };
  } else {
    const curSubs = resolveObjectLocalSubpaths(obj);
    for (const csp of curSubs) {
      const found = csp.anchors.find((a) => a.id === newVertexId);
      if (found) {
        refAnchors[newVertexId] = { x: Number(found.x.toFixed(3)), y: Number(found.y.toFixed(3)) };
        break;
      }
    }
  }
  return {
    ...obj,
    fill: {
      ...obj.fill,
      adgs: { ...adgs, refAnchors },
    },
  };
}

/**
 * Cleans up reference entries for removed vertices while keeping all surviving
 * reference coordinates intact (Req 5.3).
 */
export function syncAdgsReferenceOnRemove(obj, removedIds) {
  if (!obj || obj.fill?.type !== 'deformable' || !obj.fill.adgs?.refAnchors) return obj;
  const remSet = new Set(removedIds || []);
  if (remSet.size === 0) return obj;
  const refAnchors = { ...obj.fill.adgs.refAnchors };
  let changed = false;
  remSet.forEach((id) => {
    if (id in refAnchors) {
      delete refAnchors[id];
      changed = true;
    }
  });
  if (!changed) return obj;
  return {
    ...obj,
    fill: {
      ...obj.fill,
      adgs: { ...obj.fill.adgs, refAnchors },
    },
  };
}
