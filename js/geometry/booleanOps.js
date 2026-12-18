import { createId } from '../core/id.js';
import { createPathObject } from '../core/objectManager.js';
import { pointInPolygon, samplePathPoints } from './math.js';
import { simplifyAnchors } from './pathOps.js';
import { getResolvedSubpaths, shapeToAnchors } from './pathParser.js';

function objectToWorldPolygon(obj) {
  let anchors = [], closed = true;
  if (obj.kind === 'path') {
    const first = getResolvedSubpaths(obj)[0];
    anchors = first?.anchors || obj.anchors || [];
    closed = first ? first.closed : obj.closed;
  } else if (obj.kind === 'shape') {
    const res = shapeToAnchors(obj);
    anchors = res.anchors; closed = res.closed;
  } else {
    return null;
  }
  if (!closed || anchors.length < 3) return null;
  const sampled = samplePathPoints(anchors, true, 16);
  const { x, y, width, height, rotation } = obj.transform;
  const cx = width / 2, cy = height / 2;
  const rad = (rotation * Math.PI) / 180;
  const cos = Math.cos(rad), sin = Math.sin(rad);
  return sampled.map((p) => {
    const dx = p.x - cx, dy = p.y - cy;
    return { x: x + cx + dx * cos - dy * sin, y: y + cy + dx * sin + dy * cos };
  });
}

function segIntersect(a1, a2, b1, b2) {
  const dax = a2.x - a1.x, day = a2.y - a1.y;
  const dbx = b2.x - b1.x, dby = b2.y - b1.y;
  const denom = dax * dby - day * dbx;
  if (Math.abs(denom) < 1e-9) return null;
  const dx = b1.x - a1.x, dy = b1.y - a1.y;
  const ta = (dx * dby - dy * dbx) / denom;
  const tb = (dx * day - dy * dax) / denom;
  if (ta > 1e-6 && ta < 1 - 1e-6 && tb > 1e-6 && tb < 1 - 1e-6) {
    return { pt: { x: a1.x + ta * dax, y: a1.y + ta * day }, ta, tb };
  }
  return null;
}

function ensureCCW(poly) {
  let area = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    area += a.x * b.y - b.x * a.y;
  }
  return area < 0 ? [...poly].reverse() : [...poly];
}

function clipPolygons(polyAIn, polyBIn, op) {
  const polyA = ensureCCW(polyAIn);
  const polyB = ensureCCW(polyBIn);
  const buildList = (pts) => pts.map((p) => ({ x: p.x, y: p.y, isInter: false, alpha: 0 }));
  const listA = buildList(polyA);
  const listB = buildList(polyB);
  const linkList = (nodes) => {
    for (let i = 0; i < nodes.length; i++) {
      nodes[i].next = nodes[(i + 1) % nodes.length];
      nodes[i].prev = nodes[(i - 1 + nodes.length) % nodes.length];
    }
  };
  linkList(listA); linkList(listB);

  const intersOnA = [], intersOnB = [];
  for (let i = 0; i < polyA.length; i++) {
    const a1 = polyA[i], a2 = polyA[(i + 1) % polyA.length];
    for (let j = 0; j < polyB.length; j++) {
      const b1 = polyB[j], b2 = polyB[(j + 1) % polyB.length];
      const hit = segIntersect(a1, a2, b1, b2);
      if (hit) {
        const na = { x: hit.pt.x, y: hit.pt.y, isInter: true, alpha: hit.ta };
        const nb = { x: hit.pt.x, y: hit.pt.y, isInter: true, alpha: hit.tb };
        na.neighbor = nb; nb.neighbor = na;
        intersOnA.push({ segIdx: i, node: na });
        intersOnB.push({ segIdx: j, node: nb });
      }
    }
  }

  if (intersOnA.length === 0) {
    const aInB = pointInPolygon(polyA[0], polyB);
    const bInA = pointInPolygon(polyB[0], polyA);
    if (op === 'union') return aInB ? [polyB] : bInA ? [polyA] : [polyA, polyB];
    if (op === 'intersect') return aInB ? [polyA] : bInA ? [polyB] : [];
    if (op === 'subtract') return aInB ? [] : [polyA];
    if (op === 'difference') return aInB ? [polyB] : bInA ? [polyA] : [polyA, polyB];
  }

  const insertInters = (base, inters) => {
    const bySeg = new Map();
    inters.forEach((item) => {
      const arr = bySeg.get(item.segIdx) || [];
      arr.push(item.node);
      bySeg.set(item.segIdx, arr);
    });
    const combined = [];
    for (let i = 0; i < base.length; i++) {
      combined.push(base[i]);
      const extra = bySeg.get(i);
      if (extra) {
        extra.sort((u, v) => u.alpha - v.alpha);
        combined.push(...extra);
      }
    }
    linkList(combined);
    return combined;
  };

  const fullA = insertInters(listA, intersOnA);
  const fullB = insertInters(listB, intersOnB);

  const markFlags = (nodes, otherPoly, invertEntry) => {
    let status = pointInPolygon(nodes[0], otherPoly);
    if (invertEntry) status = !status;
    for (const n of nodes) {
      if (n.isInter) { n.entry = !status; status = !status; }
    }
  };

  const aWantInside = op === 'intersect';
  const bWantInside = op === 'intersect' || op === 'subtract';
  markFlags(fullA, polyB, !aWantInside);
  markFlags(fullB, polyA, !bWantInside);

  if (op === 'difference') {
    return [...clipPolygons(polyA, polyB, 'subtract'), ...clipPolygons(polyB, polyA, 'subtract')];
  }

  const results = [];
  for (const start of fullA) {
    if (!start.isInter || start.visited) continue;
    const contour = [];
    let curr = start, onA = true, guard = 0;
    while (curr && guard < 10000) {
      guard++;
      curr.visited = true;
      if (curr.neighbor) curr.neighbor.visited = true;
      contour.push({ x: curr.x, y: curr.y });
      const forward = Boolean(onA ? curr.entry : op !== 'subtract' ? curr.entry : !curr.entry);
      let step = forward ? curr.next : curr.prev;
      while (step && !step.isInter && step !== start && guard < 10000) {
        guard++;
        contour.push({ x: step.x, y: step.y });
        step = forward ? step.next : step.prev;
      }
      if (!step || step === start || step.visited) break;
      curr = step.neighbor;
      onA = !onA;
    }
    if (contour.length >= 3) results.push(contour);
  }
  return results;
}

export function performBooleanOperation(objA, objB, op) {
  const polyA = objectToWorldPolygon(objA);
  const polyB = objectToWorldPolygon(objB);
  if (!polyA || !polyB) return [];
  const contours = clipPolygons(polyA, polyB, op);
  const names = { union: 'União', subtract: 'Subtração', intersect: 'Interseção', difference: 'Diferença' };
  return contours.map((pts, idx) => {
    const rawAnchors = pts.map((p) => ({ id: createId('vtx'), x: p.x, y: p.y, inHandle: null, outHandle: null, type: 'corner' }));
    const cleanAnchors = simplifyAnchors(rawAnchors, 0.75, true);
    const created = createPathObject(cleanAnchors, true, objA.artboardId, objA.layerId, contours.length > 1 ? `${names[op]} ${idx + 1}` : names[op]);
    created.fill = JSON.parse(JSON.stringify(objA.fill));
    created.stroke = JSON.parse(JSON.stringify(objA.stroke));
    created.effects = JSON.parse(JSON.stringify(objA.effects));
    created.opacity = objA.opacity;
    return created;
  });
}
