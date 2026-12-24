import { createId } from '../core/id.js';
import { cloneDeep } from '../core/objectManager.js';
import { clamp, dist } from './math.js';
import { localToWorld, normalizePathObjectWorld, worldToLocal } from './nodeEngine.js';
import { applySubpathsToObject, getResolvedSubpaths, shapeToAnchors } from './pathParser.js';

export const PATH_ERASER_DEFAULT_CONFIG = {
  radius: 18,
  hardness: 'hard', // 'hard' | 'soft'
  simplifyTolerance: 0.9,
};

function evalCubic(p0, c1, c2, p3, t) {
  const mt = 1 - t;
  const mt2 = mt * mt;
  const t2 = t * t;
  return {
    x: mt2 * mt * p0.x + 3 * mt2 * t * c1.x + 3 * mt * t2 * c2.x + t2 * t * p3.x,
    y: mt2 * mt * p0.y + 3 * mt2 * t * c1.y + 3 * mt * t2 * c2.y + t2 * t * p3.y,
  };
}

function pointToSegmentDist(p, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  if (len2 < 1e-8) return dist(p, a);
  const t = clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / len2, 0, 1);
  return Math.hypot(p.x - (a.x + dx * t), p.y - (a.y + dy * t));
}

function distanceToEraserStroke(pt, strokePts) {
  if (!strokePts || strokePts.length === 0) return Infinity;
  if (strokePts.length === 1) return dist(pt, strokePts[0]);
  let minD = Infinity;
  for (let i = 0; i < strokePts.length - 1; i++) {
    const d = pointToSegmentDist(pt, strokePts[i], strokePts[i + 1]);
    if (d < minD) minD = d;
  }
  return minD;
}

/**
 * Computes exact circle-segment intersection parameters t in (0, 1)
 * for a line segment a->b and circle centered at c with radius r.
 */
function lineCircleHitTs(a, b, c, r) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const fx = a.x - c.x;
  const fy = a.y - c.y;
  const A = dx * dx + dy * dy;
  if (A < 1e-8) return [];
  const B = 2 * (fx * dx + fy * dy);
  const C = fx * fx + fy * fy - r * r;
  const disc = B * B - 4 * A * C;
  if (disc <= 0) return [];
  const sq = Math.sqrt(disc);
  const t1 = (-B - sq) / (2 * A);
  const t2 = (-B + sq) / (2 * A);
  const ts = [];
  if (t1 > 0.001 && t1 < 0.999) ts.push(t1);
  if (t2 > 0.001 && t2 < 0.999) ts.push(t2);
  return ts;
}

function sampleSubpathWorld(obj, sp, maxStepPx = 2.5) {
  const anchors = sp?.anchors || [];
  if (anchors.length < 2) return [];
  const closed = Boolean(sp.closed);
  const segCount = closed ? anchors.length : anchors.length - 1;
  const pts = [];

  for (let i = 0; i < segCount; i++) {
    const a = anchors[i];
    const b = anchors[(i + 1) % anchors.length];
    const p0 = localToWorld(obj, a);
    const p3 = localToWorld(obj, b);
    const isCurved = Boolean(a.outHandle || b.inHandle);

    if (!isCurved) {
      const segLen = dist(p0, p3);
      const steps = Math.max(1, Math.min(80, Math.ceil(segLen / maxStepPx)));
      for (let s = 0; s < steps; s++) {
        const t = s / steps;
        pts.push({
          x: p0.x + (p3.x - p0.x) * t,
          y: p0.y + (p3.y - p0.y) * t,
        });
      }
    } else {
      const c1 = localToWorld(obj, a.outHandle || a);
      const c2 = localToWorld(obj, b.inHandle || b);
      const roughLen = dist(p0, c1) + dist(c1, c2) + dist(c2, p3);
      const steps = Math.max(6, Math.min(96, Math.ceil(roughLen / maxStepPx)));
      for (let s = 0; s < steps; s++) {
        pts.push(evalCubic(p0, c1, c2, p3, s / steps));
      }
    }
  }

  if (!closed) {
    const last = anchors[anchors.length - 1];
    pts.push(localToWorld(obj, last));
  }
  return pts;
}

function rdpSimplify(pts, tol = 0.8) {
  if (!pts || pts.length <= 2 || tol <= 0) return pts || [];
  let maxD = 0;
  let idx = 0;
  const first = pts[0];
  const last = pts[pts.length - 1];
  for (let i = 1; i < pts.length - 1; i++) {
    const d = pointToSegmentDist(pts[i], first, last);
    if (d > maxD) {
      maxD = d;
      idx = i;
    }
  }
  if (maxD > tol) {
    const left = rdpSimplify(pts.slice(0, idx + 1), tol);
    const right = rdpSimplify(pts.slice(idx), tol);
    return left.slice(0, -1).concat(right);
  }
  return [first, last];
}

function polylineToAnchors(worldPts, obj, closed = false, simplifyTol = 0.8, smooth = false) {
  const simplified = closed ? worldPts : rdpSimplify(worldPts, simplifyTol);
  if (simplified.length < 2) return null;

  const localPts = simplified.map((p) => worldToLocal(obj, p));
  const n = localPts.length;
  const anchors = localPts.map((p, i) => ({
    id: createId('vtx'),
    x: p.x,
    y: p.y,
    inHandle: null,
    outHandle: null,
    type: smooth && (closed || (i > 0 && i < n - 1)) ? 'smooth' : 'corner',
  }));

  if (smooth && n >= 3) {
    for (let i = 0; i < n; i++) {
      if (!closed && (i === 0 || i === n - 1)) continue;
      const prev = localPts[(i - 1 + n) % n];
      const curr = localPts[i];
      const next = localPts[(i + 1) % n];
      const tx = next.x - prev.x;
      const ty = next.y - prev.y;
      const len = Math.hypot(tx, ty);
      if (len < 1e-4) continue;
      const ux = tx / len;
      const uy = ty / len;
      const dPrev = Math.min(dist(curr, prev) * 0.25, 24);
      const dNext = Math.min(dist(curr, next) * 0.25, 24);
      anchors[i].inHandle = { x: curr.x - ux * dPrev, y: curr.y - uy * dPrev };
      anchors[i].outHandle = { x: curr.x + ux * dNext, y: curr.y + uy * dNext };
    }
  }

  return {
    id: createId('sub'),
    closed: Boolean(closed),
    anchors,
  };
}

/**
 * Splits a sampled polyline against eraser stroke circles, accurately inserting
 * boundary intersection points so cuts end right on the brush perimeter.
 */
function clipPolylineWithEraser(pts, closed, strokePts, radius) {
  if (!pts || pts.length < 2) return { keptRuns: [], touched: false };

  const segCount = closed ? pts.length : pts.length - 1;
  const enriched = [];

  for (let i = 0; i < segCount; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    const ts = new Set();
    // Sample circle hits only from nearby stroke points for performance
    for (let k = 0; k < strokePts.length; k++) {
      const c = strokePts[k];
      if (Math.hypot((a.x + b.x) * 0.5 - c.x, (a.y + b.y) * 0.5 - c.y) > radius + dist(a, b) * 0.6 + 2) {
        continue;
      }
      lineCircleHitTs(a, b, c, radius).forEach((t) => ts.add(t));
    }
    enriched.push(a);
    const sorted = Array.from(ts).sort((u, v) => u - v);
    for (const t of sorted) {
      enriched.push({
        x: a.x + (b.x - a.x) * t,
        y: a.y + (b.y - a.y) * t,
      });
    }
  }
  if (!closed) {
    enriched.push(pts[pts.length - 1]);
  }

  const m = enriched.length;
  const edgeCount = closed ? m : m - 1;
  const edgeKept = new Array(edgeCount);
  let touched = false;
  let allKept = true;

  for (let i = 0; i < edgeCount; i++) {
    const a = enriched[i];
    const b = enriched[(i + 1) % m];
    const mid = { x: (a.x + b.x) * 0.5, y: (a.y + b.y) * 0.5 };
    const hit = distanceToEraserStroke(mid, strokePts) < radius - 1e-3;
    edgeKept[i] = !hit;
    if (hit) {
      touched = true;
      allKept = false;
    }
  }

  if (!touched || allKept) {
    return { keptRuns: [], touched: false };
  }

  const anyKept = edgeKept.some(Boolean);
  if (!anyKept) {
    return { keptRuns: [], touched: true, fullyErased: true };
  }

  // Build ordered runs of kept edges; if closed, rotate start to first erased edge
  // so remaining geometry stays continuous across the original seam!
  const keptRuns = [];
  if (closed) {
    const firstErasedIdx = edgeKept.findIndex((k) => !k);
    let current = [];
    for (let offset = 1; offset <= edgeCount; offset++) {
      const idx = (firstErasedIdx + offset) % edgeCount;
      if (edgeKept[idx]) {
        const a = enriched[idx];
        const b = enriched[(idx + 1) % m];
        if (current.length === 0) current.push(a);
        current.push(b);
      } else if (current.length >= 2) {
        keptRuns.push(current);
        current = [];
      } else {
        current = [];
      }
    }
    if (current.length >= 2) keptRuns.push(current);
  } else {
    let current = [];
    for (let i = 0; i < edgeCount; i++) {
      if (edgeKept[i]) {
        const a = enriched[i];
        const b = enriched[i + 1];
        if (current.length === 0) current.push(a);
        current.push(b);
      } else if (current.length >= 2) {
        keptRuns.push(current);
        current = [];
      } else {
        current = [];
      }
    }
    if (current.length >= 2) keptRuns.push(current);
  }

  // Discard microscopic crumbs shorter than 1.2 px
  const filteredRuns = keptRuns.filter((run) => {
    let len = 0;
    for (let i = 0; i < run.length - 1; i++) len += dist(run[i], run[i + 1]);
    return len >= 1.2;
  });

  return {
    keptRuns: filteredRuns,
    touched: true,
    fullyErased: filteredRuns.length === 0,
  };
}

/**
 * Erases segments from a single vector object (path or shape) using an eraser stroke.
 *
 * Returns:
 * - { status: 'unchanged', object: pathObj }
 * - { status: 'erased', object: null }
 * - { status: 'modified', object: updatedPathObj, subpathCount: number }
 */
export function erasePathWithStroke(pathObj, eraserPoints, options = {}) {
  if (!pathObj || (pathObj.kind !== 'path' && pathObj.kind !== 'shape')) {
    return { status: 'unchanged', object: pathObj, subpathCount: 0 };
  }
  const strokePts = (eraserPoints || []).filter(
    (p) => p && Number.isFinite(p.x) && Number.isFinite(p.y)
  );
  if (strokePts.length === 0) {
    return { status: 'unchanged', object: pathObj, subpathCount: 0 };
  }

  const radius = clamp(Number(options.radius) || PATH_ERASER_DEFAULT_CONFIG.radius, 2, 220);
  const hardness = options.hardness === 'soft' ? 'soft' : 'hard';
  // Soft brush uses slightly wider effective radius with smoothed cut terminals
  const effectiveRadius = hardness === 'soft' ? radius * 1.1 : radius;
  const simplifyTol = Number(options.simplifyTolerance) || PATH_ERASER_DEFAULT_CONFIG.simplifyTolerance;

  const baseObj = cloneDeep(pathObj);
  const rawSubpaths = baseObj.kind === 'shape'
    ? [shapeToAnchors(baseObj)]
    : getResolvedSubpaths(baseObj);

  if (!rawSubpaths || rawSubpaths.length === 0) {
    return { status: 'unchanged', object: pathObj, subpathCount: 0 };
  }

  let anyTouched = false;
  const nextSubpaths = [];

  for (const sp of rawSubpaths) {
    const sampled = sampleSubpathWorld(baseObj, sp, Math.max(1.5, Math.min(3.5, effectiveRadius * 0.16)));
    if (sampled.length < 2) continue;

    const clipped = clipPolylineWithEraser(sampled, Boolean(sp.closed), strokePts, effectiveRadius);
    if (!clipped.touched) {
      nextSubpaths.push(sp);
      continue;
    }
    anyTouched = true;
    for (const run of clipped.keptRuns) {
      const rebuilt = polylineToAnchors(run, baseObj, false, simplifyTol, hardness === 'soft');
      if (rebuilt && rebuilt.anchors.length >= 2) {
        nextSubpaths.push(rebuilt);
      }
    }
  }

  if (!anyTouched) {
    return { status: 'unchanged', object: pathObj, subpathCount: rawSubpaths.length };
  }
  if (nextSubpaths.length === 0) {
    return { status: 'erased', object: null, subpathCount: 0 };
  }

  // Convert shape primitive to editable path object once cut
  let updated = {
    ...baseObj,
    kind: 'path',
  };
  delete updated.shapeKind;
  delete updated.cornerRadius;
  delete updated.polygonSides;
  delete updated.innerRadiusRatio;

  updated = applySubpathsToObject(updated, nextSubpaths);
  updated = normalizePathObjectWorld(updated);

  return {
    status: 'modified',
    object: updated,
    subpathCount: nextSubpaths.length,
  };
}

function removeObjectFromDoc(nextDoc, id) {
  const obj = nextDoc.objects?.[id];
  if (!obj) return;
  if (obj.parentId && nextDoc.objects?.[obj.parentId]?.kind === 'group') {
    const parent = nextDoc.objects[obj.parentId];
    parent.childIds = (parent.childIds || []).filter((cid) => cid !== id);
  }
  (nextDoc.layers || []).forEach((layer) => {
    layer.objectIds = (layer.objectIds || []).filter((oid) => oid !== id);
  });
  delete nextDoc.objects[id];
}

/**
 * Applies a Path Eraser gesture across target object IDs in a document.
 * If splitIntoObjects is true and a single path splits into 2+ subpaths,
 * returns separate path objects (making rectangles cut in the middle become 2 paths!).
 */
export function applyPathEraserToDoc(doc, targetIds, eraserPoints, options = {}) {
  const nextDoc = cloneDeep(doc);
  const ids = (targetIds && targetIds.length > 0)
    ? targetIds.filter((id) => nextDoc.objects?.[id])
    : Object.values(nextDoc.objects || {})
        .filter((o) => o && (o.kind === 'path' || o.kind === 'shape') && o.visible !== false && !o.locked)
        .map((o) => o.id);

  let modifiedCount = 0;
  let erasedCount = 0;
  const resultingIds = [];
  const splitIntoObjects = options.splitIntoObjects !== false;

  for (const id of ids) {
    const obj = nextDoc.objects?.[id];
    if (!obj || (obj.kind !== 'path' && obj.kind !== 'shape')) continue;
    const res = erasePathWithStroke(obj, eraserPoints, options);
    if (res.status === 'unchanged') {
      continue;
    }
    if (res.status === 'erased') {
      removeObjectFromDoc(nextDoc, id);
      erasedCount += 1;
      continue;
    }

    const modified = res.object;
    if (splitIntoObjects && Array.isArray(modified.subpaths) && modified.subpaths.length > 1) {
      const parentId = obj.parentId || null;
      const layer = (nextDoc.layers || []).find((l) => (l.objectIds || []).includes(id));
      const newIds = [];
      modified.subpaths.forEach((sp, idx) => {
        const piece = cloneDeep(modified);
        piece.id = idx === 0 ? obj.id : createId('obj');
        piece.name = `${obj.name || 'Caminho'} ${idx + 1}`;
        delete piece.subpaths;
        piece.anchors = sp.anchors;
        piece.closed = false;
        piece.parentId = parentId;
        const normalizedPiece = normalizePathObjectWorld(piece);
        nextDoc.objects[normalizedPiece.id] = normalizedPiece;
        newIds.push(normalizedPiece.id);
      });
      if (parentId && nextDoc.objects?.[parentId]?.kind === 'group') {
        const p = nextDoc.objects[parentId];
        const i = (p.childIds || []).indexOf(id);
        if (i >= 0) p.childIds.splice(i, 1, ...newIds);
      } else if (layer) {
        const i = layer.objectIds.indexOf(id);
        if (i >= 0) layer.objectIds.splice(i, 1, ...newIds);
      }
      resultingIds.push(...newIds);
    } else {
      nextDoc.objects[id] = modified;
      resultingIds.push(id);
    }
    modifiedCount += 1;
  }

  return {
    ok: modifiedCount > 0 || erasedCount > 0,
    nextDoc,
    modifiedCount,
    erasedCount,
    selectedIds: resultingIds,
  };
}
