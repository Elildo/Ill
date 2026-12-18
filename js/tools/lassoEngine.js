import { evalCubicBezier, pointInPolygon } from '../geometry/math.js';
import { inspectPathCorners, localToWorld } from '../geometry/nodeEngine.js';
import { getSubpaths, shapeToAnchors } from '../geometry/pathParser.js';
import { getLayerDescendantIds, isObjectCanvasSelectable } from '../layers/layerEngine.js';

export const LASSO_DEFAULT_CONFIG = {
  targetMode: 'auto', // 'auto' | 'objects' | 'vertices' | 'segments'
  containment: 'intersect', // 'intersect' | 'contain'
  op: 'replace', // 'replace' | 'add' | 'subtract'
};

const EPS = 1e-6;

function orientation(p, q, r) {
  const val = (q.y - p.y) * (r.x - q.x) - (q.x - p.x) * (r.y - q.y);
  if (Math.abs(val) < EPS) return 0;
  return val > 0 ? 1 : 2;
}

function onSegment(p, q, r) {
  return (
    q.x <= Math.max(p.x, r.x) + EPS &&
    q.x >= Math.min(p.x, r.x) - EPS &&
    q.y <= Math.max(p.y, r.y) + EPS &&
    q.y >= Math.min(p.y, r.y) - EPS
  );
}

export function segmentsIntersect(a1, a2, b1, b2) {
  const minAx = Math.min(a1.x, a2.x) - EPS;
  const maxAx = Math.max(a1.x, a2.x) + EPS;
  const minAy = Math.min(a1.y, a2.y) - EPS;
  const maxAy = Math.max(a1.y, a2.y) + EPS;
  const minBx = Math.min(b1.x, b2.x) - EPS;
  const maxBx = Math.max(b1.x, b2.x) + EPS;
  const minBy = Math.min(b1.y, b2.y) - EPS;
  const maxBy = Math.max(b1.y, b2.y) + EPS;

  if (maxAx < minBx || maxBx < minAx || maxAy < minBy || maxBy < minAy) {
    return false;
  }

  const o1 = orientation(a1, a2, b1);
  const o2 = orientation(a1, a2, b2);
  const o3 = orientation(b1, b2, a1);
  const o4 = orientation(b1, b2, a2);

  if (o1 !== o2 && o3 !== o4) return true;
  if (o1 === 0 && onSegment(a1, b1, a2)) return true;
  if (o2 === 0 && onSegment(a1, b2, a2)) return true;
  if (o3 === 0 && onSegment(b1, a1, b2)) return true;
  if (o4 === 0 && onSegment(b1, a2, b2)) return true;
  return false;
}

function pointNearSegment(pt, a, b, tol) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  if (len2 < EPS) return Math.hypot(pt.x - a.x, pt.y - a.y) <= tol;
  const t = Math.max(0, Math.min(1, ((pt.x - a.x) * dx + (pt.y - a.y) * dy) / len2));
  const px = a.x + t * dx;
  const py = a.y + t * dy;
  return Math.hypot(pt.x - px, pt.y - py) <= tol;
}

function getPolygonBBox(poly) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i];
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return { minX, minY, maxX, maxY };
}

function bboxesOverlap(a, b) {
  return a.minX <= b.maxX + EPS && a.maxX >= b.minX - EPS && a.minY <= b.maxY + EPS && a.maxY >= b.minY - EPS;
}

export function shapeIntersectsPolygon(pts, closed, lassoPoly) {
  if (!pts || pts.length === 0 || !lassoPoly || lassoPoly.length < 3) return false;
  const shapeBox = getPolygonBBox(pts);
  const lassoBox = getPolygonBBox(lassoPoly);
  if (!bboxesOverlap(shapeBox, lassoBox)) return false;

  // 1. Any vertex of shape inside lasso
  for (let i = 0; i < pts.length; i++) {
    if (pointInPolygon(pts[i], lassoPoly)) return true;
  }

  // 2. If closed shape, any vertex of lasso inside shape
  if (closed && pts.length >= 3) {
    for (let i = 0; i < lassoPoly.length; i++) {
      if (pointInPolygon(lassoPoly[i], pts)) return true;
    }
  }

  // 3. Any edge of shape intersects any edge of lasso
  const segCount = closed ? pts.length : pts.length - 1;
  for (let i = 0; i < segCount; i++) {
    const a1 = pts[i];
    const a2 = pts[(i + 1) % pts.length];
    for (let j = 0; j < lassoPoly.length; j++) {
      const b1 = lassoPoly[j];
      const b2 = lassoPoly[(j + 1) % lassoPoly.length];
      if (segmentsIntersect(a1, a2, b1, b2)) return true;
    }
  }

  return false;
}

export function polygonIntersectsPolygon(polyA, polyB) {
  return shapeIntersectsPolygon(polyA, true, polyB);
}

export function shapeContainedInPolygon(pts, closed, lassoPoly) {
  if (!pts || pts.length === 0 || !lassoPoly || lassoPoly.length < 3) return false;
  const shapeBox = getPolygonBBox(pts);
  const lassoBox = getPolygonBBox(lassoPoly);
  if (
    shapeBox.minX < lassoBox.minX - EPS ||
    shapeBox.maxX > lassoBox.maxX + EPS ||
    shapeBox.minY < lassoBox.minY - EPS ||
    shapeBox.maxY > lassoBox.maxY + EPS
  ) {
    return false;
  }

  for (let i = 0; i < pts.length; i++) {
    if (!pointInPolygon(pts[i], lassoPoly)) return false;
  }

  // Verify no segment leaves a concave lasso polygon
  const segCount = closed ? pts.length : pts.length - 1;
  for (let i = 0; i < segCount; i++) {
    const a1 = pts[i];
    const a2 = pts[(i + 1) % pts.length];
    const mid = { x: (a1.x + a2.x) * 0.5, y: (a1.y + a2.y) * 0.5 };
    if (!pointInPolygon(mid, lassoPoly)) return false;
    for (let j = 0; j < lassoPoly.length; j++) {
      const b1 = lassoPoly[j];
      const b2 = lassoPoly[(j + 1) % lassoPoly.length];
      if (segmentsIntersect(a1, a2, b1, b2)) return false;
    }
  }

  return true;
}

export function polygonContainsPolygon(outer, inner) {
  return shapeContainedInPolygon(inner, true, outer);
}

function sampleSubpathWorld(obj, anchors, closed, curveSteps = 10) {
  if (!anchors || anchors.length === 0) return { pts: [], closed: Boolean(closed) };
  const pts = [];
  const count = closed ? anchors.length : anchors.length - 1;
  for (let i = 0; i < count; i++) {
    const a = anchors[i];
    const b = anchors[(i + 1) % anchors.length];
    const p0 = localToWorld(obj, a);
    if (!a.outHandle && !b.inHandle) {
      pts.push(p0);
    } else {
      const p1 = a.outHandle ? localToWorld(obj, a.outHandle) : p0;
      const p3 = localToWorld(obj, b);
      const p2 = b.inHandle ? localToWorld(obj, b.inHandle) : p3;
      for (let s = 0; s < curveSteps; s++) {
        pts.push(evalCubicBezier(p0, p1, p2, p3, s / curveSteps));
      }
    }
  }
  if (!closed && anchors.length > 0) {
    pts.push(localToWorld(obj, anchors[anchors.length - 1]));
  }
  return { pts, closed: Boolean(closed) };
}

export function getObjectWorldPolygons(doc, obj) {
  if (!obj) return [];
  if (obj.kind === 'group') {
    const polys = [];
    (obj.childIds || []).forEach((cid) => {
      const child = doc.objects?.[cid];
      if (!child || child.visible === false) return;
      polys.push(...getObjectWorldPolygons(doc, child));
    });
    if (polys.length > 0) return polys;
  }

  if (obj.kind === 'path') {
    return getSubpaths(obj)
      .map((sp) => sampleSubpathWorld(obj, sp.anchors, sp.closed, 10))
      .filter((p) => p.pts.length > 0);
  }

  if (obj.kind === 'shape') {
    const res = shapeToAnchors(obj);
    const sampled = sampleSubpathWorld(obj, res.anchors, res.closed, 10);
    return sampled.pts.length > 0 ? [sampled] : [];
  }

  const w = obj.transform?.width || 0;
  const h = obj.transform?.height || 0;
  return [
    {
      closed: true,
      pts: [
        localToWorld(obj, { x: 0, y: 0 }),
        localToWorld(obj, { x: w, y: 0 }),
        localToWorld(obj, { x: w, y: h }),
        localToWorld(obj, { x: 0, y: h }),
      ],
    },
  ];
}

function collectOrderedLayerObjects(doc, layerId, out) {
  const layer = (doc.layers || []).find((l) => l.id === layerId);
  if (!layer || layer.visible === false) return;
  (layer.objectIds || []).forEach((oid) => {
    const obj = doc.objects?.[oid];
    if (obj) out.push(obj);
  });
  (layer.childLayerIds || []).forEach((cid) => collectOrderedLayerObjects(doc, cid, out));
}

export function getScopedSelectableObjects(doc, isolatedItem = null) {
  if (!doc) return [];

  if (isolatedItem?.kind === 'group') {
    const grp = doc.objects?.[isolatedItem.id];
    if (!grp || grp.kind !== 'group') return [];
    return (grp.childIds || [])
      .map((cid) => doc.objects?.[cid])
      .filter((o) => o && isObjectCanvasSelectable(doc, o.id));
  }

  if (isolatedItem?.kind === 'object') {
    const obj = doc.objects?.[isolatedItem.id];
    if (!obj || !isObjectCanvasSelectable(doc, obj.id)) return [];
    return [obj];
  }

  if (isolatedItem?.kind === 'layer') {
    const allowedLayers = new Set(getLayerDescendantIds(doc, isolatedItem.id, true));
    const ordered = [];
    collectOrderedLayerObjects(doc, isolatedItem.id, ordered);
    return ordered.filter((o) => o.parentId === null && allowedLayers.has(o.layerId) && isObjectCanvasSelectable(doc, o.id));
  }

  const activeArtId = doc.activeArtboardId;
  const rootLayers = (doc.layers || []).filter(
    (l) => !l.parentLayerId && (l.scope === 'global' || !activeArtId || l.artboardId === activeArtId)
  );
  const ordered = [];
  rootLayers.forEach((l) => collectOrderedLayerObjects(doc, l.id, ordered));

  const seen = new Set(ordered.map((o) => o.id));
  Object.values(doc.objects || {}).forEach((o) => {
    if (!seen.has(o.id) && o.parentId === null) {
      if (!activeArtId || o.artboardId === activeArtId) ordered.push(o);
    }
  });

  return ordered.filter((o) => o.parentId === null && isObjectCanvasSelectable(doc, o.id));
}

function applySetOperation(currentList, hitList, op) {
  if (op === 'add') {
    const next = [...(currentList || [])];
    const seen = new Set(next);
    hitList.forEach((item) => {
      if (!seen.has(item)) {
        seen.add(item);
        next.push(item);
      }
    });
    return next;
  }
  if (op === 'subtract') {
    const removeSet = new Set(hitList);
    return (currentList || []).filter((item) => !removeSet.has(item));
  }
  return Array.from(new Set(hitList));
}

function evaluateObjectHits(doc, scopedObjs, lassoPoly, containment) {
  const hits = [];
  for (let i = 0; i < scopedObjs.length; i++) {
    const obj = scopedObjs[i];
    const polys = getObjectWorldPolygons(doc, obj);
    if (polys.length === 0) continue;
    const matched =
      containment === 'contain'
        ? polys.every((p) => shapeContainedInPolygon(p.pts, p.closed, lassoPoly))
        : polys.some((p) => shapeIntersectsPolygon(p.pts, p.closed, lassoPoly));
    if (matched) hits.push(obj.id);
  }
  return hits;
}

function evaluatePathVertices(obj, lassoPoly) {
  if (!obj || obj.kind !== 'path') return { hitIds: [], cornerIds: [], totalVertices: 0 };
  const subs = getSubpaths(obj);
  const hitSet = new Set();
  let totalVertices = 0;

  subs.forEach((sp) => {
    sp.anchors.forEach((a) => {
      totalVertices++;
      const wp = localToWorld(obj, a);
      if (pointInPolygon(wp, lassoPoly)) {
        hitSet.add(a.id);
      }
    });
  });

  const cornerIds = [];
  inspectPathCorners(obj).forEach((corner) => {
    const origInside = corner.originWorld && pointInPolygon(corner.originWorld, lassoPoly);
    const anyAnchorInside = corner.anchorIds.some((id) => hitSet.has(id));
    if (origInside || anyAnchorInside) {
      corner.anchorIds.forEach((id) => hitSet.add(id));
      cornerIds.push(corner.cornerId);
    }
  });

  return {
    hitIds: Array.from(hitSet),
    cornerIds,
    totalVertices,
  };
}

function evaluatePathSegments(obj, lassoPoly, containment) {
  if (!obj || obj.kind !== 'path') return { hitKeys: [], totalSegments: 0 };
  const subs = getSubpaths(obj);
  const hitKeys = [];
  let totalSegments = 0;

  subs.forEach((sp, subIdx) => {
    const n = sp.anchors.length;
    const count = sp.closed ? n : n - 1;
    for (let segIdx = 0; segIdx < count; segIdx++) {
      totalSegments++;
      const a = sp.anchors[segIdx];
      const b = sp.anchors[(segIdx + 1) % n];
      const p0 = localToWorld(obj, a);
      const p3 = localToWorld(obj, b);
      const p1 = a.outHandle ? localToWorld(obj, a.outHandle) : p0;
      const p2 = b.inHandle ? localToWorld(obj, b.inHandle) : p3;
      const isCurved = Boolean(a.outHandle || b.inHandle);
      const steps = isCurved ? 12 : 2;
      const pts = [];
      for (let s = 0; s <= steps; s++) {
        const t = s / steps;
        pts.push(
          isCurved
            ? evalCubicBezier(p0, p1, p2, p3, t)
            : { x: p0.x + (p3.x - p0.x) * t, y: p0.y + (p3.y - p0.y) * t }
        );
      }
      const matched =
        containment === 'contain'
          ? shapeContainedInPolygon(pts, false, lassoPoly)
          : shapeIntersectsPolygon(pts, false, lassoPoly);
      if (matched) hitKeys.push(`${subIdx}:${segIdx}`);
    }
  });

  return { hitKeys, totalSegments };
}

export function analyzeLassoSelection(doc, lassoPoints, config = LASSO_DEFAULT_CONFIG, context = {}) {
  const cfg = { ...LASSO_DEFAULT_CONFIG, ...(config || {}) };
  const {
    selectedIds = [],
    selectedVertexIds = [],
    selectedSegmentKeys = [],
    isolatedItem = null,
    shiftKey = false,
    altKey = false,
  } = context;

  const effectiveOp = shiftKey ? 'add' : altKey ? 'subtract' : cfg.op || 'replace';
  const containment = cfg.containment === 'contain' ? 'contain' : 'intersect';
  const scopedObjs = getScopedSelectableObjects(doc, isolatedItem);

  if (!doc || !lassoPoints || lassoPoints.length < 3) {
    return {
      resolvedMode: cfg.targetMode === 'auto' ? 'objects' : cfg.targetMode,
      effectiveOp,
      containment,
      targetObjId: null,
      objectIds: selectedIds,
      rawHitObjectIds: [],
      vertexIds: selectedVertexIds,
      rawHitVertexIds: [],
      segmentKeys: selectedSegmentKeys,
      rawHitSegmentKeys: [],
      cornerIds: [],
    };
  }

  const singleSelectedObj = selectedIds.length === 1 ? doc.objects?.[selectedIds[0]] : null;
  const singleIsPath = Boolean(singleSelectedObj && singleSelectedObj.kind === 'path' && isObjectCanvasSelectable(doc, singleSelectedObj.id));

  let resolvedMode = cfg.targetMode || 'auto';
  let chosenPath = singleIsPath ? singleSelectedObj : null;

  if (resolvedMode === 'auto') {
    const rawObjHits = evaluateObjectHits(doc, scopedObjs, lassoPoints, containment);
    if (singleIsPath) {
      const vEval = evaluatePathVertices(singleSelectedObj, lassoPoints);
      const sEval = evaluatePathSegments(singleSelectedObj, lassoPoints, containment);
      if (selectedSegmentKeys.length > 0 && effectiveOp !== 'replace' && sEval.hitKeys.length > 0) {
        resolvedMode = 'segments';
      } else if (vEval.hitIds.length > 0 && vEval.hitIds.length < vEval.totalVertices) {
        resolvedMode = 'vertices';
      } else if (
        selectedVertexIds.length > 0 &&
        (vEval.hitIds.length > 0 || (effectiveOp !== 'replace' && rawObjHits.length <= 1))
      ) {
        resolvedMode = 'vertices';
      } else if (rawObjHits.length === 0 && sEval.hitKeys.length > 0) {
        resolvedMode = 'segments';
      } else {
        resolvedMode = 'objects';
      }
    } else {
      resolvedMode = 'objects';
    }
  }

  if (resolvedMode === 'vertices') {
    let vEval = chosenPath ? evaluatePathVertices(chosenPath, lassoPoints) : { hitIds: [], cornerIds: [], totalVertices: 0 };
    if (!chosenPath || (vEval.hitIds.length === 0 && effectiveOp === 'replace')) {
      for (let i = scopedObjs.length - 1; i >= 0; i--) {
        const candidate = scopedObjs[i];
        if (candidate.kind !== 'path') continue;
        const evalRes = evaluatePathVertices(candidate, lassoPoints);
        if (evalRes.hitIds.length > 0) {
          chosenPath = candidate;
          vEval = evalRes;
          break;
        }
      }
    }

    const sameTarget = Boolean(chosenPath && singleSelectedObj && chosenPath.id === singleSelectedObj.id);
    const baseVerts = sameTarget ? selectedVertexIds : [];
    const nextVerts = chosenPath ? applySetOperation(baseVerts, vEval.hitIds, effectiveOp) : [];
    const nextObjIds = chosenPath ? [chosenPath.id] : selectedIds;

    return {
      resolvedMode: 'vertices',
      effectiveOp,
      containment,
      targetObjId: chosenPath?.id || null,
      objectIds: nextObjIds,
      rawHitObjectIds: chosenPath ? [chosenPath.id] : [],
      vertexIds: nextVerts,
      rawHitVertexIds: vEval.hitIds,
      segmentKeys: [],
      rawHitSegmentKeys: [],
      cornerIds: vEval.cornerIds,
    };
  }

  if (resolvedMode === 'segments') {
    let sEval = chosenPath ? evaluatePathSegments(chosenPath, lassoPoints, containment) : { hitKeys: [], totalSegments: 0 };
    if (!chosenPath || (sEval.hitKeys.length === 0 && effectiveOp === 'replace')) {
      for (let i = scopedObjs.length - 1; i >= 0; i--) {
        const candidate = scopedObjs[i];
        if (candidate.kind !== 'path') continue;
        const evalRes = evaluatePathSegments(candidate, lassoPoints, containment);
        if (evalRes.hitKeys.length > 0) {
          chosenPath = candidate;
          sEval = evalRes;
          break;
        }
      }
    }

    const sameTarget = Boolean(chosenPath && singleSelectedObj && chosenPath.id === singleSelectedObj.id);
    const baseSegs = sameTarget ? selectedSegmentKeys : [];
    const nextSegs = chosenPath ? applySetOperation(baseSegs, sEval.hitKeys, effectiveOp) : [];
    const nextObjIds = chosenPath ? [chosenPath.id] : selectedIds;

    return {
      resolvedMode: 'segments',
      effectiveOp,
      containment,
      targetObjId: chosenPath?.id || null,
      objectIds: nextObjIds,
      rawHitObjectIds: chosenPath ? [chosenPath.id] : [],
      vertexIds: [],
      rawHitVertexIds: [],
      segmentKeys: nextSegs,
      rawHitSegmentKeys: sEval.hitKeys,
      cornerIds: [],
    };
  }

  const rawHitObjectIds = evaluateObjectHits(doc, scopedObjs, lassoPoints, containment);
  const objectIds = applySetOperation(selectedIds, rawHitObjectIds, effectiveOp);

  return {
    resolvedMode: 'objects',
    effectiveOp,
    containment,
    targetObjId: null,
    objectIds,
    rawHitObjectIds,
    vertexIds: [],
    rawHitVertexIds: [],
    segmentKeys: [],
    rawHitSegmentKeys: [],
    cornerIds: [],
  };
}

function pointHitsObject(doc, obj, worldPt, tol) {
  const polys = getObjectWorldPolygons(doc, obj);
  for (let i = 0; i < polys.length; i++) {
    const poly = polys[i];
    if (poly.closed && poly.pts.length >= 3 && pointInPolygon(worldPt, poly.pts)) {
      return true;
    }
    const segCount = poly.closed ? poly.pts.length : poly.pts.length - 1;
    for (let s = 0; s < segCount; s++) {
      if (pointNearSegment(worldPt, poly.pts[s], poly.pts[(s + 1) % poly.pts.length], tol)) {
        return true;
      }
    }
  }
  return false;
}

export function lassoClickSelect(doc, worldPt, tolerance = 8, config = LASSO_DEFAULT_CONFIG, context = {}) {
  const cfg = { ...LASSO_DEFAULT_CONFIG, ...(config || {}) };
  const {
    selectedIds = [],
    selectedVertexIds = [],
    selectedSegmentKeys = [],
    isolatedItem = null,
    shiftKey = false,
    altKey = false,
  } = context;

  const effectiveOp = shiftKey ? 'add' : altKey ? 'subtract' : cfg.op || 'replace';
  const scopedObjs = getScopedSelectableObjects(doc, isolatedItem);
  const singleSelectedObj = selectedIds.length === 1 ? doc.objects?.[selectedIds[0]] : null;
  const singleIsPath = Boolean(singleSelectedObj && singleSelectedObj.kind === 'path' && isObjectCanvasSelectable(doc, singleSelectedObj.id));

  if ((cfg.targetMode === 'vertices' || (cfg.targetMode === 'auto' && singleIsPath && selectedVertexIds.length > 0)) && singleIsPath) {
    const subs = getSubpaths(singleSelectedObj);
    let hitVtxId = null;
    let bestD = tolerance;
    subs.forEach((sp) => {
      sp.anchors.forEach((a) => {
        const wp = localToWorld(singleSelectedObj, a);
        const d = Math.hypot(wp.x - worldPt.x, wp.y - worldPt.y);
        if (d <= bestD) {
          bestD = d;
          hitVtxId = a.id;
        }
      });
    });

    if (hitVtxId) {
      let nextVerts;
      if (effectiveOp === 'add') {
        nextVerts = selectedVertexIds.includes(hitVtxId)
          ? selectedVertexIds
          : [...selectedVertexIds, hitVtxId];
      } else if (effectiveOp === 'subtract') {
        nextVerts = selectedVertexIds.filter((id) => id !== hitVtxId);
      } else {
        nextVerts = [hitVtxId];
      }
      return {
        resolvedMode: 'vertices',
        objectIds: [singleSelectedObj.id],
        vertexIds: nextVerts,
        segmentKeys: [],
      };
    }

    if (effectiveOp === 'replace' && cfg.targetMode === 'vertices') {
      return {
        resolvedMode: 'vertices',
        objectIds: [singleSelectedObj.id],
        vertexIds: [],
        segmentKeys: [],
      };
    }
  }

  if ((cfg.targetMode === 'segments' || (cfg.targetMode === 'auto' && singleIsPath && selectedSegmentKeys.length > 0)) && singleIsPath) {
    const subs = getSubpaths(singleSelectedObj);
    let hitSegKey = null;
    let bestD = tolerance;
    subs.forEach((sp, subIdx) => {
      const n = sp.anchors.length;
      const count = sp.closed ? n : n - 1;
      for (let segIdx = 0; segIdx < count; segIdx++) {
        const a = sp.anchors[segIdx];
        const b = sp.anchors[(segIdx + 1) % n];
        const p0 = localToWorld(singleSelectedObj, a);
        const p3 = localToWorld(singleSelectedObj, b);
        const p1 = a.outHandle ? localToWorld(singleSelectedObj, a.outHandle) : p0;
        const p2 = b.inHandle ? localToWorld(singleSelectedObj, b.inHandle) : p3;
        const isCurved = Boolean(a.outHandle || b.inHandle);
        const steps = isCurved ? 14 : 2;
        let prev = p0;
        for (let s = 1; s <= steps; s++) {
          const t = s / steps;
          const curr = isCurved
            ? evalCubicBezier(p0, p1, p2, p3, t)
            : { x: p0.x + (p3.x - p0.x) * t, y: p0.y + (p3.y - p0.y) * t };
          if (pointNearSegment(worldPt, prev, curr, bestD)) {
            hitSegKey = `${subIdx}:${segIdx}`;
            bestD = tolerance;
          }
          prev = curr;
        }
      }
    });

    if (hitSegKey) {
      let nextSegs;
      if (effectiveOp === 'add') {
        nextSegs = selectedSegmentKeys.includes(hitSegKey)
          ? selectedSegmentKeys
          : [...selectedSegmentKeys, hitSegKey];
      } else if (effectiveOp === 'subtract') {
        nextSegs = selectedSegmentKeys.filter((k) => k !== hitSegKey);
      } else {
        nextSegs = [hitSegKey];
      }
      return {
        resolvedMode: 'segments',
        objectIds: [singleSelectedObj.id],
        vertexIds: [],
        segmentKeys: nextSegs,
      };
    }

    if (effectiveOp === 'replace' && cfg.targetMode === 'segments') {
      return {
        resolvedMode: 'segments',
        objectIds: [singleSelectedObj.id],
        vertexIds: [],
        segmentKeys: [],
      };
    }
  }

  let hitObjId = null;
  for (let i = scopedObjs.length - 1; i >= 0; i--) {
    if (pointHitsObject(doc, scopedObjs[i], worldPt, tolerance)) {
      hitObjId = scopedObjs[i].id;
      break;
    }
  }

  if (!hitObjId) {
    return {
      resolvedMode: 'objects',
      objectIds: effectiveOp === 'replace' ? [] : selectedIds,
      vertexIds: effectiveOp === 'replace' ? [] : selectedVertexIds,
      segmentKeys: effectiveOp === 'replace' ? [] : selectedSegmentKeys,
    };
  }

  let nextIds;
  if (effectiveOp === 'add') {
    nextIds = selectedIds.includes(hitObjId)
      ? selectedIds
      : [...selectedIds, hitObjId];
  } else if (effectiveOp === 'subtract') {
    nextIds = selectedIds.filter((id) => id !== hitObjId);
  } else {
    nextIds = [hitObjId];
  }

  return {
    resolvedMode: 'objects',
    objectIds: nextIds,
    vertexIds: [],
    segmentKeys: [],
  };
}

export function invertObjectSelection(doc, selectedIds = [], isolatedItem = null) {
  const curSet = new Set(selectedIds);
  return getScopedSelectableObjects(doc, isolatedItem)
    .map((o) => o.id)
    .filter((id) => !curSet.has(id));
}
