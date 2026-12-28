import { createId } from '../core/id.js';
import { createPathObject } from '../core/objectManager.js';
import { clamp, dist, evalCubicBezier, lerpVec } from './math.js';
import {
  buildSegmentTable,
  inspectAnchorCornerGeometry,
  normalizeLegacyCornerSubpath,
  resolveAnchorsLiveCorners,
} from './liveCornerEngine.js';
import { applySubpathsToObject, getSubpaths, shapeToAnchors } from './pathParser.js';
import { syncAdgsReferenceOnInsert, syncAdgsReferenceOnRemove } from '../adgs/adgsGeometryAdapter.js';

/**
 * Transform-aware coordinate conversions between object-local space and document-world space.
 * Respects x, y, width, height, rotation around pivot, skewX/skewY around pivot, scaleX/scaleY around pivot, and flipX/flipY.
 */
export function localToWorld(obj, pt) {
  if (!obj?.transform || !pt) return { x: pt?.x || 0, y: pt?.y || 0 };
  const tr = obj.transform;
  const w = Number(tr.width) || 0;
  const h = Number(tr.height) || 0;
  const sx = Number.isFinite(Number(tr.scaleX)) ? Number(tr.scaleX) : 1;
  const sy = Number.isFinite(Number(tr.scaleY)) ? Number(tr.scaleY) : 1;
  const hasScale = Math.abs(sx - 1) > 1e-8 || Math.abs(sy - 1) > 1e-8;
  let lx = tr.flipX ? w - pt.x : pt.x;
  let ly = tr.flipY ? h - pt.y : pt.y;
  const pivotX = Number.isFinite(Number(tr.pivotX)) ? Number(tr.pivotX) : 0.5;
  const pivotY = Number.isFinite(Number(tr.pivotY)) ? Number(tr.pivotY) : 0.5;
  const px = w * pivotX;
  const py = h * pivotY;
  if (hasScale) {
    lx = px + (lx - px) * sx;
    ly = py + (ly - py) * sy;
  }
  if (tr.skewX || tr.skewY) {
    const tx = Math.tan(((tr.skewX || 0) * Math.PI) / 180);
    const ty = Math.tan(((tr.skewY || 0) * Math.PI) / 180);
    const dx = lx - px;
    const dy = ly - py;
    const dy1 = ty * dx + dy;
    const dx1 = dx + tx * dy1;
    lx = px + dx1;
    ly = py + dy1;
  }
  if (tr.rotation) {
    const rad = (tr.rotation * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const dx = lx - px;
    const dy = ly - py;
    lx = px + dx * cos - dy * sin;
    ly = py + dx * sin + dy * cos;
  }
  return { x: (Number(tr.x) || 0) + lx, y: (Number(tr.y) || 0) + ly };
}

export function worldToLocal(obj, pt) {
  const tr = obj.transform;
  const w = Number(tr.width) || 0;
  const h = Number(tr.height) || 0;
  const sx = Number.isFinite(Number(tr.scaleX)) ? Number(tr.scaleX) : 1;
  const sy = Number.isFinite(Number(tr.scaleY)) ? Number(tr.scaleY) : 1;
  const hasScale = Math.abs(sx - 1) > 1e-8 || Math.abs(sy - 1) > 1e-8;
  let lx = pt.x - (Number(tr.x) || 0);
  let ly = pt.y - (Number(tr.y) || 0);
  const pivotX = Number.isFinite(Number(tr.pivotX)) ? Number(tr.pivotX) : 0.5;
  const pivotY = Number.isFinite(Number(tr.pivotY)) ? Number(tr.pivotY) : 0.5;
  const px = w * pivotX;
  const py = h * pivotY;
  if (tr.rotation) {
    const rad = (-tr.rotation * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const dx = lx - px;
    const dy = ly - py;
    lx = px + dx * cos - dy * sin;
    ly = py + dx * sin + dy * cos;
  }
  if (tr.skewX || tr.skewY) {
    const tx = Math.tan(((tr.skewX || 0) * Math.PI) / 180);
    const ty = Math.tan(((tr.skewY || 0) * Math.PI) / 180);
    const dx = lx - px;
    const dy = ly - py;
    const dx1 = dx - tx * dy;
    const dy1 = dy - ty * dx1;
    lx = px + dx1;
    ly = py + dy1;
  }
  if (hasScale) {
    lx = px + (Math.abs(sx) > 1e-8 ? (lx - px) / sx : 0);
    ly = py + (Math.abs(sy) > 1e-8 ? (ly - py) / sy : 0);
  }
  return {
    x: tr.flipX ? w - lx : lx,
    y: tr.flipY ? h - ly : ly,
  };
}

/**
 * Re-normalizes object bounding box without displacing unedited vertices in world coordinates.
 * Works across rotations, skew, scale, flips, and multi-subpath compound paths.
 */
export function normalizePathObjectWorld(obj) {
  const subs = getSubpaths(obj);
  if (subs.length === 0) return obj;

  const worldSubs = subs.map((sp) => ({
    ...sp,
    anchors: sp.anchors.map((a) => ({
      ...a,
      worldPos: localToWorld(obj, a),
      worldIn: a.inHandle ? localToWorld(obj, a.inHandle) : null,
      worldOut: a.outHandle ? localToWorld(obj, a.outHandle) : null,
    })),
  }));

  // Compute new unrotated local bounds relative to current rotation/skew/scale/flip frame
  // so unmoved vertices stay pinned at exact same world coordinates.
  const sx = Number.isFinite(Number(obj.transform.scaleX)) ? Number(obj.transform.scaleX) : 1;
  const sy = Number.isFinite(Number(obj.transform.scaleY)) ? Number(obj.transform.scaleY) : 1;
  const hasScale = Math.abs(sx - 1) > 1e-4 || Math.abs(sy - 1) > 1e-4;
  if (!obj.transform.rotation && !obj.transform.flipX && !obj.transform.flipY && !obj.transform.skewX && !obj.transform.skewY && !hasScale) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    subs.forEach((sp) => {
      sp.anchors.forEach((a) => {
        minX = Math.min(minX, a.x);
        minY = Math.min(minY, a.y);
        maxX = Math.max(maxX, a.x);
        maxY = Math.max(maxY, a.y);
        if (a.inHandle) {
          minX = Math.min(minX, a.inHandle.x); minY = Math.min(minY, a.inHandle.y);
          maxX = Math.max(maxX, a.inHandle.x); maxY = Math.max(maxY, a.inHandle.y);
        }
        if (a.outHandle) {
          minX = Math.min(minX, a.outHandle.x); minY = Math.min(minY, a.outHandle.y);
          maxX = Math.max(maxX, a.outHandle.x); maxY = Math.max(maxY, a.outHandle.y);
        }
      });
    });
    if (!isFinite(minX)) return obj;
    const shifted = subs.map((sp) => ({
      ...sp,
      anchors: sp.anchors.map((a) => ({
        ...a,
        x: a.x - minX,
        y: a.y - minY,
        inHandle: a.inHandle ? { x: a.inHandle.x - minX, y: a.inHandle.y - minY } : null,
        outHandle: a.outHandle ? { x: a.outHandle.x - minX, y: a.outHandle.y - minY } : null,
        ...(a.cornerMeta?.origin
          ? {
              cornerMeta: {
                ...a.cornerMeta,
                origin: {
                  ...a.cornerMeta.origin,
                  x: a.cornerMeta.origin.x - minX,
                  y: a.cornerMeta.origin.y - minY,
                },
              },
            }
          : {}),
      })),
    }));
    const updated = applySubpathsToObject(obj, shifted);
    updated.transform = {
      ...obj.transform,
      x: obj.transform.x + minX,
      y: obj.transform.y + minY,
      width: Math.max(2, maxX - minX),
      height: Math.max(2, maxY - minY),
    };
    if ((minX !== 0 || minY !== 0) && updated.fill?.type === 'deformable' && updated.fill.adgs) {
      const adgs = updated.fill.adgs;
      const nextRefAnchors = adgs.refAnchors
        ? Object.fromEntries(
            Object.entries(adgs.refAnchors).map(([id, pt]) => [
              id,
              { x: Number((pt.x - minX).toFixed(3)), y: Number((pt.y - minY).toFixed(3)) },
            ])
          )
        : null;
      const nextRefBBox = adgs.refBBox
        ? {
            ...adgs.refBBox,
            minX: Number((adgs.refBBox.minX - minX).toFixed(3)),
            minY: Number((adgs.refBBox.minY - minY).toFixed(3)),
          }
        : null;
      updated.fill = {
        ...updated.fill,
        adgs: { ...adgs, refAnchors: nextRefAnchors, refBBox: nextRefBBox },
      };
    }
    return updated;
  }

  // Rotated/flipped object: update bbox around current world points with rotation preserved
  let minWX = Infinity, minWY = Infinity, maxWX = -Infinity, maxWY = -Infinity;
  worldSubs.forEach((sp) => {
    sp.anchors.forEach((a) => {
      minWX = Math.min(minWX, a.worldPos.x); minWY = Math.min(minWY, a.worldPos.y);
      maxWX = Math.max(maxWX, a.worldPos.x); maxWY = Math.max(maxWY, a.worldPos.y);
    });
  });
  if (!isFinite(minWX)) return obj;
  const nextObj = {
    ...obj,
    transform: {
      ...obj.transform,
      x: minWX,
      y: minWY,
      width: Math.max(2, maxWX - minWX),
      height: Math.max(2, maxWY - minWY),
    },
  };
  const reprojected = worldSubs.map((sp) => ({
    ...sp,
    anchors: sp.anchors.map((a) => {
      const p = worldToLocal(nextObj, a.worldPos);
      const ih = a.worldIn ? worldToLocal(nextObj, a.worldIn) : null;
      const oh = a.worldOut ? worldToLocal(nextObj, a.worldOut) : null;
      const nextOrigin = a.cornerMeta?.origin
        ? {
            ...a.cornerMeta.origin,
            ...worldToLocal(nextObj, localToWorld(obj, a.cornerMeta.origin)),
          }
        : null;
      const { worldPos, worldIn, worldOut, ...rest } = a;
      return {
        ...rest,
        x: p.x,
        y: p.y,
        inHandle: ih,
        outHandle: oh,
        ...(nextOrigin ? { cornerMeta: { ...a.cornerMeta, origin: nextOrigin } } : {}),
      };
    }),
  }));
  const finalObj = applySubpathsToObject(nextObj, reprojected);
  if (finalObj.fill?.type === 'deformable' && finalObj.fill.adgs) {
    const adgs = finalObj.fill.adgs;
    const nextRefAnchors = adgs.refAnchors
      ? Object.fromEntries(
          Object.entries(adgs.refAnchors).map(([id, pt]) => {
            const np = worldToLocal(nextObj, localToWorld(obj, pt));
            return [id, { x: Number(np.x.toFixed(3)), y: Number(np.y.toFixed(3)) }];
          })
        )
      : null;
    const nextRefBBox = adgs.refBBox
      ? (() => {
          const p0 = worldToLocal(nextObj, localToWorld(obj, { x: adgs.refBBox.minX, y: adgs.refBBox.minY }));
          return {
            ...adgs.refBBox,
            minX: Number(p0.x.toFixed(3)),
            minY: Number(p0.y.toFixed(3)),
          };
        })()
      : null;
    finalObj.fill = {
      ...finalObj.fill,
      adgs: { ...adgs, refAnchors: nextRefAnchors, refBBox: nextRefBBox },
    };
  }
  return finalObj;
}

/**
 * Spatial Grid Index for O(1) lookup of vertices and segments across thousands of nodes.
 */
export class SpatialNodeIndex {
  constructor(cellSize = 64) {
    this.cellSize = Math.max(16, cellSize);
    this.vertexCells = new Map();
    this.segmentCells = new Map();
    this.vertices = [];
    this.segments = [];
  }

  _key(cx, cy) {
    return `${cx},${cy}`;
  }

  _insertBox(map, minX, minY, maxX, maxY, item) {
    const cs = this.cellSize;
    const x0 = Math.floor(minX / cs);
    const y0 = Math.floor(minY / cs);
    const x1 = Math.floor(maxX / cs);
    const y1 = Math.floor(maxY / cs);
    for (let cx = x0; cx <= x1; cx++) {
      for (let cy = y0; cy <= y1; cy++) {
        const k = this._key(cx, cy);
        let arr = map.get(k);
        if (!arr) {
          arr = [];
          map.set(k, arr);
        }
        arr.push(item);
      }
    }
  }

  indexDocument(doc, options = {}) {
    const {
      includeLocked = true,
      includeHidden = false,
      excludeObjectId = null,
    } = options;
    this.vertexCells.clear();
    this.segmentCells.clear();
    this.vertices = [];
    this.segments = [];

    Object.values(doc.objects || {}).forEach((obj) => {
      if (!obj || obj.id === excludeObjectId) return;
      if (!includeHidden && !obj.visible) return;
      if (!includeLocked && obj.locked) return;
      if (obj.kind !== 'path' && obj.kind !== 'shape') return;

      const subs = obj.kind === 'path'
        ? getSubpaths(obj)
        : [{ id: 'shape', ...shapeToAnchors(obj) }];

      subs.forEach((sp, subIdx) => {
        const n = sp.anchors.length;
        sp.anchors.forEach((a, vtxIdx) => {
          const wp = localToWorld(obj, a);
          const isEndpoint = !sp.closed && (vtxIdx === 0 || vtxIdx === n - 1);
          const vItem = {
            objId: obj.id,
            subIdx,
            vtxIdx,
            vtxId: a.id,
            x: wp.x,
            y: wp.y,
            isEndpoint,
            isStart: !sp.closed && vtxIdx === 0,
            isEnd: !sp.closed && vtxIdx === n - 1,
            anchor: a,
            inHandleWorld: a.inHandle ? localToWorld(obj, a.inHandle) : null,
            outHandleWorld: a.outHandle ? localToWorld(obj, a.outHandle) : null,
          };
          this.vertices.push(vItem);
          const k = this._key(Math.floor(wp.x / this.cellSize), Math.floor(wp.y / this.cellSize));
          let arr = this.vertexCells.get(k);
          if (!arr) { arr = []; this.vertexCells.set(k, arr); }
          arr.push(vItem);
        });

        const segCount = sp.closed ? n : n - 1;
        for (let segIdx = 0; segIdx < segCount; segIdx++) {
          const a = sp.anchors[segIdx];
          const b = sp.anchors[(segIdx + 1) % n];
          const p0 = localToWorld(obj, a);
          const p3 = localToWorld(obj, b);
          const p1 = a.outHandle ? localToWorld(obj, a.outHandle) : null;
          const p2 = b.inHandle ? localToWorld(obj, b.inHandle) : null;
          const isCurved = Boolean(p1 || p2);
          const minX = Math.min(p0.x, p3.x, p1 ? p1.x : p0.x, p2 ? p2.x : p3.x);
          const minY = Math.min(p0.y, p3.y, p1 ? p1.y : p0.y, p2 ? p2.y : p3.y);
          const maxX = Math.max(p0.x, p3.x, p1 ? p1.x : p0.x, p2 ? p2.x : p3.x);
          const maxY = Math.max(p0.y, p3.y, p1 ? p1.y : p0.y, p2 ? p2.y : p3.y);
          const sItem = {
            objId: obj.id,
            subIdx,
            segIdx,
            segKey: `${subIdx}:${segIdx}`,
            p0,
            p1: p1 || p0,
            p2: p2 || p3,
            p3,
            isCurved,
            midpoint: isCurved ? evalCubicBezier(p0, p1 || p0, p2 || p3, p3, 0.5) : lerpVec(p0, p3, 0.5),
          };
          this.segments.push(sItem);
          this._insertBox(this.segmentCells, minX, minY, maxX, maxY, sItem);
        }
      });
    });
  }

  queryVertices(wx, wy, radius) {
    const cs = this.cellSize;
    const x0 = Math.floor((wx - radius) / cs);
    const y0 = Math.floor((wy - radius) / cs);
    const x1 = Math.floor((wx + radius) / cs);
    const y1 = Math.floor((wy + radius) / cs);
    const r2 = radius * radius;
    const out = [];
    for (let cx = x0; cx <= x1; cx++) {
      for (let cy = y0; cy <= y1; cy++) {
        const arr = this.vertexCells.get(this._key(cx, cy));
        if (!arr) continue;
        for (const v of arr) {
          const d2 = (v.x - wx) ** 2 + (v.y - wy) ** 2;
          if (d2 <= r2) out.push({ ...v, dist: Math.sqrt(d2) });
        }
      }
    }
    out.sort((a, b) => a.dist - b.dist);
    return out;
  }

  querySegments(wx, wy, radius) {
    const cs = this.cellSize;
    const x0 = Math.floor((wx - radius) / cs);
    const y0 = Math.floor((wy - radius) / cs);
    const x1 = Math.floor((wx + radius) / cs);
    const y1 = Math.floor((wy + radius) / cs);
    const seen = new Set();
    const out = [];
    for (let cx = x0; cx <= x1; cx++) {
      for (let cy = y0; cy <= y1; cy++) {
        const arr = this.segmentCells.get(this._key(cx, cy));
        if (!arr) continue;
        for (const s of arr) {
          const uid = `${s.objId}:${s.segKey}`;
          if (seen.has(uid)) continue;
          seen.add(uid);
          const proj = closestPointOnSegmentWorld(s, { x: wx, y: wy });
          if (proj.dist <= radius) out.push({ ...s, ...proj });
        }
      }
    }
    out.sort((a, b) => a.dist - b.dist);
    return out;
  }
}

/**
 * Closest point & parameter t in [0, 1] on a straight or cubic Bezier segment.
 */
export function closestPointOnSegmentWorld(seg, pt) {
  if (!seg.isCurved) {
    const dx = seg.p3.x - seg.p0.x;
    const dy = seg.p3.y - seg.p0.y;
    const len2 = dx * dx + dy * dy;
    const t = len2 < 1e-9 ? 0 : clamp(((pt.x - seg.p0.x) * dx + (pt.y - seg.p0.y) * dy) / len2, 0, 1);
    const p = { x: seg.p0.x + t * dx, y: seg.p0.y + t * dy };
    return { pt: p, t, dist: Math.hypot(pt.x - p.x, pt.y - p.y) };
  }
  const samples = 24;
  let bestT = 0;
  let bestD = Infinity;
  let bestP = seg.p0;
  for (let i = 0; i <= samples; i++) {
    const t = i / samples;
    const p = evalCubicBezier(seg.p0, seg.p1, seg.p2, seg.p3, t);
    const d = Math.hypot(pt.x - p.x, pt.y - p.y);
    if (d < bestD) { bestD = d; bestT = t; bestP = p; }
  }
  // Golden-section / ternary refinement around bestT
  let lo = Math.max(0, bestT - 1 / samples);
  let hi = Math.min(1, bestT + 1 / samples);
  for (let iter = 0; iter < 12; iter++) {
    const t1 = lo + (hi - lo) / 3;
    const t2 = hi - (hi - lo) / 3;
    const p1 = evalCubicBezier(seg.p0, seg.p1, seg.p2, seg.p3, t1);
    const p2 = evalCubicBezier(seg.p0, seg.p1, seg.p2, seg.p3, t2);
    const d1 = (pt.x - p1.x) ** 2 + (pt.y - p1.y) ** 2;
    const d2 = (pt.x - p2.x) ** 2 + (pt.y - p2.y) ** 2;
    if (d1 < d2) {
      hi = t2;
      if (d1 < bestD * bestD) { bestD = Math.sqrt(d1); bestT = t1; bestP = p1; }
    } else {
      lo = t1;
      if (d2 < bestD * bestD) { bestD = Math.sqrt(d2); bestT = t2; bestP = p2; }
    }
  }
  return { pt: bestP, t: bestT, dist: bestD };
}

export function evalSegmentTangent(seg, t) {
  if (!seg.isCurved) {
    const dx = seg.p3.x - seg.p0.x;
    const dy = seg.p3.y - seg.p0.y;
    const len = Math.hypot(dx, dy) || 1;
    return { x: dx / len, y: dy / len };
  }
  const mt = 1 - t;
  const dx =
    3 * mt * mt * (seg.p1.x - seg.p0.x) +
    6 * mt * t * (seg.p2.x - seg.p1.x) +
    3 * t * t * (seg.p3.x - seg.p2.x);
  const dy =
    3 * mt * mt * (seg.p1.y - seg.p0.y) +
    6 * mt * t * (seg.p2.y - seg.p1.y) +
    3 * t * t * (seg.p3.y - seg.p2.y);
  const len = Math.hypot(dx, dy) || 1;
  return { x: dx / len, y: dy / len };
}

export function computeSegmentArcLength(seg, steps = 28) {
  if (!seg.isCurved) return dist(seg.p0, seg.p3);
  let len = 0;
  let prev = seg.p0;
  for (let i = 1; i <= steps; i++) {
    const p = evalCubicBezier(seg.p0, seg.p1, seg.p2, seg.p3, i / steps);
    len += dist(prev, p);
    prev = p;
  }
  return len;
}

/**
 * Exact De Casteljau cubic Bezier split at t in (0, 1).
 */
export function subdivideCubicAt(p0, p1, p2, p3, t) {
  const q0 = lerpVec(p0, p1, t);
  const q1 = lerpVec(p1, p2, t);
  const q2 = lerpVec(p2, p3, t);
  const r0 = lerpVec(q0, q1, t);
  const r1 = lerpVec(q1, q2, t);
  const s = lerpVec(r0, r1, t);
  return { q0, q1, q2, r0, r1, s };
}

/**
 * Locate vertex or segment in a path object (supports compound subpaths).
 */
export function locateVertex(obj, vtxId) {
  const subs = getSubpaths(obj);
  for (let subIdx = 0; subIdx < subs.length; subIdx++) {
    const vtxIdx = subs[subIdx].anchors.findIndex((a) => a.id === vtxId);
    if (vtxIdx >= 0) return { subIdx, vtxIdx, subpath: subs[subIdx], anchor: subs[subIdx].anchors[vtxIdx], subs };
  }
  return null;
}

export function parseSegKey(segKey) {
  if (typeof segKey === 'string' && segKey.includes(':')) {
    const [s, i] = segKey.split(':').map(Number);
    return { subIdx: s || 0, segIdx: i || 0 };
  }
  return { subIdx: 0, segIdx: Number(segKey) || 0 };
}

export function getAllSegmentKeys(obj) {
  const subs = getSubpaths(obj);
  const keys = [];
  subs.forEach((sp, subIdx) => {
    const n = sp.anchors.length;
    const count = sp.closed ? n : n - 1;
    for (let i = 0; i < count; i++) keys.push(`${subIdx}:${i}`);
  });
  return keys;
}

export function getVertexContext(obj, vtxId) {
  const loc = locateVertex(obj, vtxId);
  if (!loc) return null;
  const { subIdx, vtxIdx, subpath, anchor } = loc;
  const n = subpath.anchors.length;
  const hasPrev = subpath.closed || vtxIdx > 0;
  const hasNext = subpath.closed || vtxIdx < n - 1;
  const prevIdx = hasPrev ? (vtxIdx - 1 + n) % n : -1;
  const nextIdx = hasNext ? (vtxIdx + 1) % n : -1;
  const prevAnchor = prevIdx >= 0 ? subpath.anchors[prevIdx] : null;
  const nextAnchor = nextIdx >= 0 ? subpath.anchors[nextIdx] : null;

  const worldPos = localToWorld(obj, anchor);
  const prevWorld = prevAnchor ? localToWorld(obj, prevAnchor) : null;
  const nextWorld = nextAnchor ? localToWorld(obj, nextAnchor) : null;
  const inWorld = anchor.inHandle ? localToWorld(obj, anchor.inHandle) : null;
  const outWorld = anchor.outHandle ? localToWorld(obj, anchor.outHandle) : null;

  const inAngle = inWorld
    ? (Math.atan2(inWorld.y - worldPos.y, inWorld.x - worldPos.x) * 180) / Math.PI
    : prevWorld
    ? (Math.atan2(prevWorld.y - worldPos.y, prevWorld.x - worldPos.x) * 180) / Math.PI
    : 0;
  const outAngle = outWorld
    ? (Math.atan2(outWorld.y - worldPos.y, outWorld.x - worldPos.x) * 180) / Math.PI
    : nextWorld
    ? (Math.atan2(nextWorld.y - worldPos.y, nextWorld.x - worldPos.x) * 180) / Math.PI
    : 0;

  const inHandleLen = inWorld ? dist(worldPos, inWorld) : 0;
  const outHandleLen = outWorld ? dist(worldPos, outWorld) : 0;
  const prevDist = prevWorld ? dist(worldPos, prevWorld) : 0;
  const nextDist = nextWorld ? dist(worldPos, nextWorld) : 0;

  let inSegLen = prevDist;
  if (prevAnchor && prevWorld) {
    const p1 = prevAnchor.outHandle ? localToWorld(obj, prevAnchor.outHandle) : prevWorld;
    const p2 = inWorld || worldPos;
    inSegLen = computeSegmentArcLength({ p0: prevWorld, p1, p2, p3: worldPos, isCurved: Boolean(prevAnchor.outHandle || anchor.inHandle) });
  }
  let outSegLen = nextDist;
  if (nextAnchor && nextWorld) {
    const p1 = outWorld || worldPos;
    const p2 = nextAnchor.inHandle ? localToWorld(obj, nextAnchor.inHandle) : nextWorld;
    outSegLen = computeSegmentArcLength({ p0: worldPos, p1, p2, p3: nextWorld, isCurved: Boolean(anchor.outHandle || nextAnchor.inHandle) });
  }

  return {
    subIdx,
    vtxIdx,
    subpath,
    anchor,
    prevAnchor,
    nextAnchor,
    inSegKey: prevIdx >= 0 ? `${subIdx}:${prevIdx}` : null,
    outSegKey: nextIdx >= 0 ? `${subIdx}:${vtxIdx}` : null,
    isEndpoint: !subpath.closed && (vtxIdx === 0 || vtxIdx === n - 1),
    isStart: !subpath.closed && vtxIdx === 0,
    isEnd: !subpath.closed && vtxIdx === n - 1,
    worldPos,
    inHandleLen,
    outHandleLen,
    inAngle,
    outAngle,
    prevDist,
    nextDist,
    inSegLen,
    outSegLen,
  };
}

/**
 * 15 Vertex Selection Modes
 */
export function selectVerticesByMode(obj, currentVertexIds, mode, options = {}) {
  const subs = getSubpaths(obj);
  const allAnchors = subs.flatMap((sp) => sp.anchors);
  const curSet = new Set(currentVertexIds || []);

  if (mode === 'all') return allAnchors.map((a) => a.id);
  if (mode === 'none') return [];
  if (mode === 'invert') return allAnchors.filter((a) => !curSet.has(a.id)).map((a) => a.id);

  if (mode === 'subpath') {
    const refId = options.activeVertexId || currentVertexIds?.[0];
    const loc = refId ? locateVertex(obj, refId) : { subIdx: 0 };
    const sp = subs[loc?.subIdx ?? 0];
    return sp ? sp.anchors.map((a) => a.id) : [];
  }

  if (mode === 'adjacent') {
    if (curSet.size === 0) return [];
    const nextSet = new Set(curSet);
    subs.forEach((sp) => {
      const n = sp.anchors.length;
      sp.anchors.forEach((a, i) => {
        if (!curSet.has(a.id)) return;
        if (sp.closed || i > 0) nextSet.add(sp.anchors[(i - 1 + n) % n].id);
        if (sp.closed || i < n - 1) nextSet.add(sp.anchors[(i + 1) % n].id);
      });
    });
    return Array.from(nextSet);
  }

  if (mode === 'consecutive') {
    if (currentVertexIds.length >= 2) {
      const firstLoc = locateVertex(obj, currentVertexIds[0]);
      const lastLoc = locateVertex(obj, currentVertexIds[currentVertexIds.length - 1]);
      if (firstLoc && lastLoc && firstLoc.subIdx === lastLoc.subIdx) {
        const sp = subs[firstLoc.subIdx];
        const i0 = Math.min(firstLoc.vtxIdx, lastLoc.vtxIdx);
        const i1 = Math.max(firstLoc.vtxIdx, lastLoc.vtxIdx);
        return sp.anchors.slice(i0, i1 + 1).map((a) => a.id);
      }
    }
    const refLoc = currentVertexIds[0] ? locateVertex(obj, currentVertexIds[0]) : null;
    const sp = refLoc ? subs[refLoc.subIdx] : subs[0];
    if (!sp) return [];
    const start = refLoc ? refLoc.vtxIdx : 0;
    const count = Math.min(sp.anchors.length, options.count || 3);
    const res = [];
    for (let k = 0; k < count; k++) {
      const idx = sp.closed ? (start + k) % sp.anchors.length : Math.min(sp.anchors.length - 1, start + k);
      res.push(sp.anchors[idx].id);
    }
    return Array.from(new Set(res));
  }

  if (mode === 'alternating') {
    const refLoc = currentVertexIds[0] ? locateVertex(obj, currentVertexIds[0]) : null;
    const sp = refLoc ? subs[refLoc.subIdx] : subs[0];
    if (!sp) return [];
    const offset = refLoc ? refLoc.vtxIdx % 2 : 0;
    return sp.anchors.filter((_, idx) => idx % 2 === offset).map((a) => a.id);
  }

  if (mode === 'endpoints') {
    const out = [];
    subs.forEach((sp) => {
      if (!sp.closed && sp.anchors.length > 0) {
        out.push(sp.anchors[0].id);
        if (sp.anchors.length > 1) out.push(sp.anchors[sp.anchors.length - 1].id);
      }
    });
    return out;
  }

  if (mode === 'corners') {
    return allAnchors.filter((a) => !a.type || a.type === 'corner' || a.type === 'cusp').map((a) => a.id);
  }

  if (mode === 'smooth') {
    return allAnchors.filter((a) => a.type === 'smooth' || a.type === 'symmetric' || a.type === 'auto').map((a) => a.id);
  }

  if (mode === 'coincident') {
    const eps = options.tolerance ?? 1.5;
    const out = new Set();
    for (let i = 0; i < allAnchors.length; i++) {
      for (let j = i + 1; j < allAnchors.length; j++) {
        if (dist(allAnchors[i], allAnchors[j]) <= eps) {
          out.add(allAnchors[i].id);
          out.add(allAnchors[j].id);
        }
      }
    }
    return Array.from(out);
  }

  if (mode === 'bySegments') {
    const segKeys = options.selectedSegmentKeys || [];
    const out = new Set();
    segKeys.forEach((sk) => {
      const { subIdx, segIdx } = parseSegKey(sk);
      const sp = subs[subIdx];
      if (!sp || sp.anchors.length < 2) return;
      const a = sp.anchors[segIdx];
      const b = sp.anchors[(segIdx + 1) % sp.anchors.length];
      if (a) out.add(a.id);
      if (b) out.add(b.id);
    });
    return Array.from(out);
  }

  return currentVertexIds || [];
}

/**
 * 8 Segment Selection Modes
 */
export function selectSegmentsByMode(obj, currentSegKeys, mode, selectedVertexIds = []) {
  const subs = getSubpaths(obj);
  const allKeys = getAllSegmentKeys(obj);
  const curSet = new Set(currentSegKeys || []);

  if (mode === 'all') return allKeys;
  if (mode === 'none') return [];
  if (mode === 'invert') return allKeys.filter((k) => !curSet.has(k));

  if (mode === 'straight' || mode === 'curved') {
    const wantCurved = mode === 'curved';
    const out = [];
    subs.forEach((sp, subIdx) => {
      const n = sp.anchors.length;
      const count = sp.closed ? n : n - 1;
      for (let i = 0; i < count; i++) {
        const a = sp.anchors[i];
        const b = sp.anchors[(i + 1) % n];
        const isCurved = Boolean(a.outHandle || b.inHandle);
        if (isCurved === wantCurved) out.push(`${subIdx}:${i}`);
      }
    });
    return out;
  }

  if (mode === 'adjacentToVertices') {
    const vSet = new Set(selectedVertexIds);
    const out = new Set();
    subs.forEach((sp, subIdx) => {
      const n = sp.anchors.length;
      sp.anchors.forEach((a, i) => {
        if (!vSet.has(a.id)) return;
        if (sp.closed || i > 0) out.add(`${subIdx}:${(i - 1 + n) % n}`);
        if (sp.closed || i < n - 1) out.add(`${subIdx}:${i}`);
      });
    });
    return Array.from(out);
  }

  if (mode === 'consecutive') {
    if (currentSegKeys.length >= 2) {
      const first = parseSegKey(currentSegKeys[0]);
      const last = parseSegKey(currentSegKeys[currentSegKeys.length - 1]);
      if (first.subIdx === last.subIdx) {
        const i0 = Math.min(first.segIdx, last.segIdx);
        const i1 = Math.max(first.segIdx, last.segIdx);
        const out = [];
        for (let k = i0; k <= i1; k++) out.push(`${first.subIdx}:${k}`);
        return out;
      }
    }
    const base = currentSegKeys[0] ? parseSegKey(currentSegKeys[0]) : { subIdx: 0, segIdx: 0 };
    const sp = subs[base.subIdx];
    if (!sp) return [];
    const count = sp.closed ? sp.anchors.length : sp.anchors.length - 1;
    const out = [];
    for (let k = 0; k < Math.min(3, count); k++) {
      const idx = sp.closed ? (base.segIdx + k) % count : Math.min(count - 1, base.segIdx + k);
      out.push(`${base.subIdx}:${idx}`);
    }
    return Array.from(new Set(out));
  }

  return currentSegKeys || [];
}

/**
 * Insert a vertex on a straight or cubic Bezier segment using De Casteljau (preserving exact curve shape).
 */
export function insertVertexOnSegment(obj, subIdx, segIdx, t = 0.5) {
  const subs = getSubpaths(obj);
  const sp = subs[subIdx];
  if (!sp || sp.anchors.length < 2) return { obj, newVertexId: null };
  const n = sp.anchors.length;
  if (!sp.closed && segIdx >= n - 1) return { obj, newVertexId: null };
  const nextIdx = (segIdx + 1) % n;
  const tClamped = clamp(t, 0.001, 0.999);

  const anchors = sp.anchors.map((pt) => ({
    ...pt,
    inHandle: pt.inHandle ? { ...pt.inHandle } : null,
    outHandle: pt.outHandle ? { ...pt.outHandle } : null,
  }));
  const a = anchors[segIdx];
  const b = anchors[nextIdx];
  const newId = createId('vtx');

  if (!a.outHandle && !b.inHandle) {
    const pt = lerpVec(a, b, tClamped);
    anchors.splice(segIdx + 1, 0, { id: newId, x: pt.x, y: pt.y, inHandle: null, outHandle: null, type: 'corner' });
  } else {
    const p0 = { x: a.x, y: a.y };
    const p1 = a.outHandle || p0;
    const p3 = { x: b.x, y: b.y };
    const p2 = b.inHandle || p3;
    const { q0, q2, r0, r1, s } = subdivideCubicAt(p0, p1, p2, p3, tClamped);
    anchors[segIdx].outHandle = q0;
    anchors[nextIdx].inHandle = q2;
    anchors.splice(segIdx + 1, 0, { id: newId, x: s.x, y: s.y, inHandle: r0, outHandle: r1, type: 'smooth' });
  }

  const nextSubs = subs.map((item, idx) => (idx === subIdx ? { ...item, anchors } : item));
  let preNorm = applySubpathsToObject(obj, nextSubs);
  if (preNorm.fill?.type === 'deformable' && preNorm.fill.adgs) {
    preNorm = syncAdgsReferenceOnInsert(preNorm, obj, subIdx, segIdx, tClamped, newId);
  }
  return { obj: normalizePathObjectWorld(preNorm), newVertexId: newId };
}

export function insertVertexAtWorldPoint(obj, wx, wy, maxDist = Infinity) {
  const subs = getSubpaths(obj);
  let best = null;
  subs.forEach((sp, subIdx) => {
    const n = sp.anchors.length;
    const count = sp.closed ? n : n - 1;
    for (let segIdx = 0; segIdx < count; segIdx++) {
      const a = sp.anchors[segIdx];
      const b = sp.anchors[(segIdx + 1) % n];
      const p0 = localToWorld(obj, a);
      const p3 = localToWorld(obj, b);
      const p1 = a.outHandle ? localToWorld(obj, a.outHandle) : p0;
      const p2 = b.inHandle ? localToWorld(obj, b.inHandle) : p3;
      const proj = closestPointOnSegmentWorld({ p0, p1, p2, p3, isCurved: Boolean(a.outHandle || b.inHandle) }, { x: wx, y: wy });
      if (proj.dist <= maxDist && (!best || proj.dist < best.dist)) {
        best = { subIdx, segIdx, t: proj.t, dist: proj.dist, pt: proj.pt };
      }
    }
  });
  if (!best) return { obj, newVertexId: null };
  return insertVertexOnSegment(obj, best.subIdx, best.segIdx, best.t);
}

function splitCubicFlat(x0, y0, x1, y1, x2, y2, x3, y3) {
  const x01 = (x0 + x1) * 0.5, y01 = (y0 + y1) * 0.5;
  const x12 = (x1 + x2) * 0.5, y12 = (y1 + y2) * 0.5;
  const x23 = (x2 + x3) * 0.5, y23 = (y2 + y3) * 0.5;
  const x012 = (x01 + x12) * 0.5, y012 = (y01 + y12) * 0.5;
  const x123 = (x12 + x23) * 0.5, y123 = (y12 + y23) * 0.5;
  const xm = (x012 + x123) * 0.5, ym = (y012 + y123) * 0.5;
  return [
    [x0, y0, x01, y01, x012, y012, xm, ym],
    [xm, ym, x123, y123, x23, y23, x3, y3],
  ];
}

function cubicControlPoints(seg) {
  if (seg.isCurved) {
    return [seg.p0.x, seg.p0.y, seg.p1.x, seg.p1.y, seg.p2.x, seg.p2.y, seg.p3.x, seg.p3.y];
  }
  const dx = (seg.p3.x - seg.p0.x) / 3;
  const dy = (seg.p3.y - seg.p0.y) / 3;
  return [seg.p0.x, seg.p0.y, seg.p0.x + dx, seg.p0.y + dy, seg.p3.x - dx, seg.p3.y - dy, seg.p3.x, seg.p3.y];
}

function areCurvesNearlyCoincident(a, b, tol = 1.2) {
  const near = (ax, ay, bx, by) => Math.abs(ax - bx) <= tol && Math.abs(ay - by) <= tol;
  const sameFwd =
    near(a[0], a[1], b[0], b[1]) &&
    near(a[2], a[3], b[2], b[3]) &&
    near(a[4], a[5], b[4], b[5]) &&
    near(a[6], a[7], b[6], b[7]);
  if (sameFwd) return true;
  return (
    near(a[0], a[1], b[6], b[7]) &&
    near(a[2], a[3], b[4], b[5]) &&
    near(a[4], a[5], b[2], b[3]) &&
    near(a[6], a[7], b[0], b[1])
  );
}

/**
 * Find intersection parameters (tA, tB) between two segments (line or cubic Bezier).
 * Uses iterative De Casteljau convex-hull subdivision with coincident-curve guards
 * and hard step/hit caps so overlapping curves can never freeze the main thread.
 */
export function findSegmentIntersectionsWorld(segA, segB, depth = 0, a0 = 0, a1 = 1, b0 = 0, b1 = 1) {
  if (!segA?.p0 || !segA?.p3 || !segB?.p0 || !segB?.p3) return [];

  if (!segA.isCurved && !segB.isCurved) {
    const dax = segA.p3.x - segA.p0.x, day = segA.p3.y - segA.p0.y;
    const dbx = segB.p3.x - segB.p0.x, dby = segB.p3.y - segB.p0.y;
    const denom = dax * dby - day * dbx;
    if (Math.abs(denom) < 1e-8) return [];
    const dx = segB.p0.x - segA.p0.x, dy = segB.p0.y - segA.p0.y;
    const ta = (dx * dby - dy * dbx) / denom;
    const tb = (dx * day - dy * dax) / denom;
    if (ta > 0.002 && ta < 0.998 && tb > 0.002 && tb < 0.998) {
      return [{ ta, tb, pt: { x: segA.p0.x + ta * dax, y: segA.p0.y + ta * day } }];
    }
    return [];
  }

  const rootA = cubicControlPoints(segA);
  const rootB = cubicControlPoints(segB);
  if (depth === 0 && areCurvesNearlyCoincident(rootA, rootB)) {
    return [];
  }

  const MAX_DEPTH = 10;
  const MAX_STEPS = 2048;
  const MAX_HITS = 12;
  const hits = [];
  const stack = [[rootA, rootB, depth, a0, a1, b0, b1]];
  let steps = 0;

  while (stack.length > 0 && steps < MAX_STEPS && hits.length < MAX_HITS) {
    steps++;
    const [ca, cb, d, ta0, ta1, tb0, tb1] = stack.pop();

    const aMinX = Math.min(ca[0], ca[2], ca[4], ca[6]);
    const aMaxX = Math.max(ca[0], ca[2], ca[4], ca[6]);
    const aMinY = Math.min(ca[1], ca[3], ca[5], ca[7]);
    const aMaxY = Math.max(ca[1], ca[3], ca[5], ca[7]);

    const bMinX = Math.min(cb[0], cb[2], cb[4], cb[6]);
    const bMaxX = Math.max(cb[0], cb[2], cb[4], cb[6]);
    const bMinY = Math.min(cb[1], cb[3], cb[5], cb[7]);
    const bMaxY = Math.max(cb[1], cb[3], cb[5], cb[7]);

    if (aMaxX < bMinX - 0.5 || aMinX > bMaxX + 0.5 || aMaxY < bMinY - 0.5 || aMinY > bMaxY + 0.5) {
      continue;
    }

    const sizeA = (aMaxX - aMinX) + (aMaxY - aMinY);
    const sizeB = (bMaxX - bMinX) + (bMaxY - bMinY);
    if (d >= MAX_DEPTH || (sizeA < 1.0 && sizeB < 1.0)) {
      const ta = (ta0 + ta1) * 0.5;
      const tb = (tb0 + tb1) * 0.5;
      if (ta <= 0.004 || ta >= 0.996 || tb <= 0.004 || tb >= 0.996) continue;
      const pax = (ca[0] + ca[6]) * 0.5;
      const pay = (ca[1] + ca[7]) * 0.5;
      const pbx = (cb[0] + cb[6]) * 0.5;
      const pby = (cb[1] + cb[7]) * 0.5;
      const d2 = (pax - pbx) * (pax - pbx) + (pay - pby) * (pay - pby);
      if (d2 < 2.25) {
        const px = (pax + pbx) * 0.5;
        const py = (pay + pby) * 0.5;
        let isDup = false;
        for (let i = 0; i < hits.length; i++) {
          const h = hits[i];
          if ((Math.abs(h.ta - ta) < 0.02 && Math.abs(h.tb - tb) < 0.02) ||
              ((h.pt.x - px) * (h.pt.x - px) + (h.pt.y - py) * (h.pt.y - py) < 4.0)) {
            isDup = true;
            break;
          }
        }
        if (!isDup) {
          hits.push({ ta, tb, pt: { x: px, y: py } });
        }
      }
      continue;
    }

    // Subdivide only the larger curve when clearly disproportionate to keep branching low
    const am = (ta0 + ta1) * 0.5;
    const bm = (tb0 + tb1) * 0.5;
    if (sizeA > sizeB * 2.5 && sizeA >= 1.0) {
      const [aL, aR] = splitCubicFlat(ca[0], ca[1], ca[2], ca[3], ca[4], ca[5], ca[6], ca[7]);
      stack.push([aR, cb, d + 1, am, ta1, tb0, tb1]);
      stack.push([aL, cb, d + 1, ta0, am, tb0, tb1]);
    } else if (sizeB > sizeA * 2.5 && sizeB >= 1.0) {
      const [bL, bR] = splitCubicFlat(cb[0], cb[1], cb[2], cb[3], cb[4], cb[5], cb[6], cb[7]);
      stack.push([ca, bR, d + 1, ta0, ta1, bm, tb1]);
      stack.push([ca, bL, d + 1, ta0, ta1, tb0, bm]);
    } else {
      const [aL, aR] = splitCubicFlat(ca[0], ca[1], ca[2], ca[3], ca[4], ca[5], ca[6], ca[7]);
      const [bL, bR] = splitCubicFlat(cb[0], cb[1], cb[2], cb[3], cb[4], cb[5], cb[6], cb[7]);
      stack.push([aR, bR, d + 1, am, ta1, bm, tb1]);
      stack.push([aR, bL, d + 1, am, ta1, tb0, bm]);
      stack.push([aL, bR, d + 1, ta0, am, bm, tb1]);
      stack.push([aL, bL, d + 1, ta0, am, tb0, bm]);
    }
  }

  return hits;
}

function buildWorldSegments(obj) {
  if (!obj || (obj.kind !== 'path' && obj.kind !== 'shape')) return [];
  const subs = obj.kind === 'path' ? getSubpaths(obj) : [{ id: 's', ...shapeToAnchors(obj) }];
  const segs = [];
  subs.forEach((sp, subIdx) => {
    const n = sp.anchors.length;
    const count = sp.closed ? n : n - 1;
    for (let segIdx = 0; segIdx < count; segIdx++) {
      const a = sp.anchors[segIdx];
      const b = sp.anchors[(segIdx + 1) % n];
      const p0 = localToWorld(obj, a);
      const p3 = localToWorld(obj, b);
      const p1 = a.outHandle ? localToWorld(obj, a.outHandle) : p0;
      const p2 = b.inHandle ? localToWorld(obj, b.inHandle) : p3;
      segs.push({ subIdx, segIdx, p0, p1, p2, p3, isCurved: Boolean(a.outHandle || b.inHandle) });
    }
  });
  return segs;
}

export function insertVerticesAtIntersections(obj, otherObj = null) {
  const segsA = buildWorldSegments(obj);
  const segsB = otherObj ? buildWorldSegments(otherObj) : segsA;
  const hitsBySeg = new Map();

  for (let i = 0; i < segsA.length; i++) {
    const startJ = otherObj ? 0 : i + 1;
    for (let j = startJ; j < segsB.length; j++) {
      if (!otherObj && segsA[i].subIdx === segsB[j].subIdx && Math.abs(segsA[i].segIdx - segsB[j].segIdx) <= 1) {
        continue;
      }
      const hits = findSegmentIntersectionsWorld(segsA[i], segsB[j]);
      hits.forEach((h) => {
        const keyA = `${segsA[i].subIdx}:${segsA[i].segIdx}`;
        if (!hitsBySeg.has(keyA)) hitsBySeg.set(keyA, []);
        hitsBySeg.get(keyA).push(h.ta);
        if (!otherObj) {
          const keyB = `${segsB[j].subIdx}:${segsB[j].segIdx}`;
          if (!hitsBySeg.has(keyB)) hitsBySeg.set(keyB, []);
          hitsBySeg.get(keyB).push(h.tb);
        }
      });
    }
  }

  let working = obj;
  let inserted = 0;
  // Insert in descending segment index and descending t so indices stay valid!
  const keys = Array.from(hitsBySeg.keys()).sort((a, b) => {
    const pa = parseSegKey(a), pb = parseSegKey(b);
    return pb.subIdx - pa.subIdx || pb.segIdx - pa.segIdx;
  });

  keys.forEach((k) => {
    const { subIdx, segIdx } = parseSegKey(k);
    const ts = hitsBySeg.get(k).sort((a, b) => b - a);
    const dedup = [];
    ts.forEach((t) => {
      if (dedup.every((prev) => Math.abs(prev - t) > 0.015)) dedup.push(t);
    });
    // Adjust t when splitting sequentially from high t to low t:
    // After splitting at t_high, the lower segment occupies [0, t_high], so next split is t_low / prevSplit!
    let span = 1;
    dedup.forEach((tOrig) => {
      const localT = tOrig / span;
      if (localT > 0.01 && localT < 0.99) {
        const res = insertVertexOnSegment(working, subIdx, segIdx, localT);
        working = res.obj;
        if (res.newVertexId) inserted++;
        span = tOrig;
      }
    });
  });

  return { obj: working, inserted };
}

/**
 * 3.1 Special Mode: Add vertices at open-path endpoints without closing the path.
 */
export function addVertexAtEndpoints(obj, options = {}) {
  const {
    subIdx = 0,
    end = 'end', // 'start' | 'end' | 'both'
    distance = 60,
    targetWorld = null,
    preserveTangent = true,
  } = options;

  const subs = getSubpaths(obj);
  const sp = subs[subIdx];
  if (!sp || sp.anchors.length < 1 || sp.closed) {
    return { obj, addedIds: [] };
  }

  const anchors = sp.anchors.map((a) => ({
    ...a,
    inHandle: a.inHandle ? { ...a.inHandle } : null,
    outHandle: a.outHandle ? { ...a.outHandle } : null,
  }));
  const addedIds = [];

  const extendStart = () => {
    const first = anchors[0];
    const firstW = localToWorld(obj, first);
    let newW;
    let outTangent = null;
    if (targetWorld) {
      newW = { x: targetWorld.x, y: targetWorld.y };
    } else {
      let tx = -1, ty = 0;
      if (first.outHandle) {
        const ohW = localToWorld(obj, first.outHandle);
        const dx = firstW.x - ohW.x, dy = firstW.y - ohW.y;
        const len = Math.hypot(dx, dy);
        if (len > 1e-4) { tx = dx / len; ty = dy / len; outTangent = { tx, ty }; }
      } else if (anchors.length > 1) {
        const secW = localToWorld(obj, anchors[1]);
        const dx = firstW.x - secW.x, dy = firstW.y - secW.y;
        const len = Math.hypot(dx, dy);
        if (len > 1e-4) { tx = dx / len; ty = dy / len; }
      }
      newW = { x: firstW.x + tx * distance, y: firstW.y + ty * distance };
    }

    const newLocal = worldToLocal(obj, newW);
    const newId = createId('vtx');
    const isCurvedExt = preserveTangent && (Boolean(first.outHandle) || Boolean(outTangent));
    let newNode = { id: newId, x: newLocal.x, y: newLocal.y, inHandle: null, outHandle: null, type: isCurvedExt ? 'smooth' : 'corner' };

    if (isCurvedExt) {
      const segLen = dist(first, newLocal);
      const tx = outTangent ? outTangent.tx : (newLocal.x - first.x) / (segLen || 1);
      const ty = outTangent ? outTangent.ty : (newLocal.y - first.y) / (segLen || 1);
      const dirLocal = worldToLocal(obj, { x: firstW.x + tx * (segLen * 0.35), y: firstW.y + ty * (segLen * 0.35) });
      const hx = dirLocal.x - first.x, hy = dirLocal.y - first.y;
      first.inHandle = { x: first.x + hx, y: first.y + hy };
      first.type = 'smooth';
      newNode.outHandle = { x: newLocal.x - hx * 0.65, y: newLocal.y - hy * 0.65 };
    }
    anchors.unshift(newNode);
    addedIds.push(newId);
  };

  const extendEnd = () => {
    const last = anchors[anchors.length - 1];
    const lastW = localToWorld(obj, last);
    let newW;
    let endTangent = null;
    if (targetWorld) {
      newW = { x: targetWorld.x, y: targetWorld.y };
    } else {
      let tx = 1, ty = 0;
      if (last.inHandle) {
        const ihW = localToWorld(obj, last.inHandle);
        const dx = lastW.x - ihW.x, dy = lastW.y - ihW.y;
        const len = Math.hypot(dx, dy);
        if (len > 1e-4) { tx = dx / len; ty = dy / len; endTangent = { tx, ty }; }
      } else if (anchors.length > 1) {
        const prevW = localToWorld(obj, anchors[anchors.length - 2]);
        const dx = lastW.x - prevW.x, dy = lastW.y - prevW.y;
        const len = Math.hypot(dx, dy);
        if (len > 1e-4) { tx = dx / len; ty = dy / len; }
      }
      newW = { x: lastW.x + tx * distance, y: lastW.y + ty * distance };
    }

    const newLocal = worldToLocal(obj, newW);
    const newId = createId('vtx');
    const isCurvedExt = preserveTangent && (Boolean(last.inHandle) || Boolean(endTangent));
    const newNode = { id: newId, x: newLocal.x, y: newLocal.y, inHandle: null, outHandle: null, type: isCurvedExt ? 'smooth' : 'corner' };

    if (isCurvedExt) {
      const segLen = dist(last, newLocal);
      const tx = endTangent ? endTangent.tx : (newLocal.x - last.x) / (segLen || 1);
      const ty = endTangent ? endTangent.ty : (newLocal.y - last.y) / (segLen || 1);
      const dirLocal = worldToLocal(obj, { x: lastW.x + tx * (segLen * 0.35), y: lastW.y + ty * (segLen * 0.35) });
      const hx = dirLocal.x - last.x, hy = dirLocal.y - last.y;
      last.outHandle = { x: last.x + hx, y: last.y + hy };
      last.type = 'smooth';
      newNode.inHandle = { x: newLocal.x - hx * 0.65, y: newLocal.y - hy * 0.65 };
    }
    anchors.push(newNode);
    addedIds.push(newId);
  };

  if (end === 'start') extendStart();
  else if (end === 'end') extendEnd();
  else if (end === 'both') {
    extendStart();
    extendEnd();
  }

  const nextSubs = subs.map((item, idx) => (idx === subIdx ? { ...item, closed: false, anchors } : item));
  return {
    obj: normalizePathObjectWorld(applySubpathsToObject(obj, nextSubs)),
    addedIds,
  };
}

/**
 * 4. Remove Vertices with 3 modes: 'connect', 'smooth', 'preserve'.
 * Never closes open paths when endpoints are removed.
 */
export function removeVertices(obj, vertexIds, mode = 'connect') {
  const removeSet = new Set(vertexIds || []);
  if (removeSet.size === 0) return { obj, removedCount: 0 };

  const subs = getSubpaths(obj);
  let removedCount = 0;

  const nextSubs = subs
    .map((sp) => {
      const n = sp.anchors.length;
      if (n <= 2 && !sp.closed) {
        const remaining = sp.anchors.filter((a) => !removeSet.has(a.id));
        if (remaining.length < 2) return null;
      }

      const anchors = sp.anchors.map((a) => ({
        ...a,
        inHandle: a.inHandle ? { ...a.inHandle } : null,
        outHandle: a.outHandle ? { ...a.outHandle } : null,
      }));

      // Process removals one by one from end to start so curve preservation refits neighbors cleanly
      for (let i = anchors.length - 1; i >= 0; i--) {
        if (!removeSet.has(anchors[i].id)) continue;
        if (anchors.length <= (sp.closed ? 3 : 2)) break;

        removedCount++;
        const len = anchors.length;
        const isStart = !sp.closed && i === 0;
        const isEnd = !sp.closed && i === len - 1;
        const rem = anchors[i];

        if (isStart) {
          anchors.shift();
          anchors[0].inHandle = null;
          continue;
        }
        if (isEnd) {
          anchors.pop();
          anchors[anchors.length - 1].outHandle = null;
          continue;
        }

        const prevIdx = (i - 1 + len) % len;
        const nextIdx = (i + 1) % len;
        const prev = anchors[prevIdx];
        const next = anchors[nextIdx];

        if (mode === 'smooth') {
          const d = dist(prev, next);
          const dx = next.x - prev.x, dy = next.y - prev.y;
          const uLen = d || 1;
          prev.outHandle = { x: prev.x + (dx / uLen) * d * 0.3, y: prev.y + (dy / uLen) * d * 0.3 };
          next.inHandle = { x: next.x - (dx / uLen) * d * 0.3, y: next.y - (dy / uLen) * d * 0.3 };
        } else if (mode === 'preserve') {
          // Fit cubic Bezier (prev -> next) passing through removed vertex position at t=0.5 (or parameterized t)
          // Using chord-length parameterization: P(t) = (1-t)^3 P0 + 3(1-t)^2 t P1 + 3(1-t) t^2 P2 + t^3 P3
          const d1 = dist(prev, rem);
          const d2 = dist(rem, next);
          const t = clamp(d1 / Math.max(1e-4, d1 + d2), 0.15, 0.85);
          const mt = 1 - t;
          // Tangents from existing handles or chord
          const tanPrev = prev.outHandle
            ? { x: prev.outHandle.x - prev.x, y: prev.outHandle.y - prev.y }
            : rem.inHandle
            ? { x: rem.inHandle.x - prev.x, y: rem.inHandle.y - prev.y }
            : { x: rem.x - prev.x, y: rem.y - prev.y };
          const tanNext = next.inHandle
            ? { x: next.inHandle.x - next.x, y: next.inHandle.y - next.y }
            : rem.outHandle
            ? { x: rem.outHandle.x - next.x, y: rem.outHandle.y - next.y }
            : { x: rem.x - next.x, y: rem.y - next.y };
          const lp = Math.hypot(tanPrev.x, tanPrev.y) || 1;
          const ln = Math.hypot(tanNext.x, tanNext.y) || 1;
          const uPrev = { x: tanPrev.x / lp, y: tanPrev.y / lp };
          const uNext = { x: tanNext.x / ln, y: tanNext.y / ln };

          // Solve linear system 3*mt^2*t * alpha * uPrev + 3*mt*t^2 * beta * uNext = rem - ((1-t)^3 prev + t^3 next)
          const rhsX = rem.x - (mt ** 3 * prev.x + t ** 3 * next.x);
          const rhsY = rem.y - (mt ** 3 * prev.y + t ** 3 * next.y);
          const a11 = 3 * mt * mt * t * uPrev.x;
          const a12 = 3 * mt * t * t * uNext.x;
          const a21 = 3 * mt * mt * t * uPrev.y;
          const a22 = 3 * mt * t * t * uNext.y;
          const det = a11 * a22 - a12 * a21;
          const chord = dist(prev, next);
          if (Math.abs(det) > 1e-4) {
            const alpha = clamp((rhsX * a22 - rhsY * a12) / det, 2, chord * 0.9);
            const beta = clamp((a11 * rhsY - a21 * rhsX) / det, 2, chord * 0.9);
            prev.outHandle = { x: prev.x + uPrev.x * alpha, y: prev.y + uPrev.y * alpha };
            next.inHandle = { x: next.x + uNext.x * beta, y: next.y + uNext.y * beta };
          } else {
            const hLen = chord * 0.33;
            prev.outHandle = { x: prev.x + uPrev.x * hLen, y: prev.y + uPrev.y * hLen };
            next.inHandle = { x: next.x + uNext.x * hLen, y: next.y + uNext.y * hLen };
          }
        }
        anchors.splice(i, 1);
      }

      return { ...sp, anchors };
    })
    .filter(Boolean);

  if (nextSubs.length === 0) return { obj, removedCount: 0 };
  let nextObj = normalizePathObjectWorld(applySubpathsToObject(obj, nextSubs));
  if (nextObj.fill?.type === 'deformable' && nextObj.fill.adgs) {
    nextObj = syncAdgsReferenceOnRemove(nextObj, Array.from(removeSet));
  }
  return { obj: nextObj, removedCount };
}

export function cleanupRedundantVertices(obj, options = {}) {
  const { minDistance = 2.5, collinearTol = 0.75, removeDuplicates = true } = options;
  const subs = getSubpaths(obj);
  let removed = 0;

  const nextSubs = subs.map((sp) => {
    let anchors = sp.anchors.map((a) => ({ ...a }));
    const minLen = sp.closed ? 3 : 2;
    if (anchors.length <= minLen) return sp;

    // 1. Duplicate / coincident / minDistance removal
    if (removeDuplicates || minDistance > 0) {
      const tol = Math.max(removeDuplicates ? 0.5 : 0, minDistance);
      const filtered = [anchors[0]];
      for (let i = 1; i < anchors.length; i++) {
        const last = filtered[filtered.length - 1];
        if (dist(last, anchors[i]) < tol && anchors.length - removed > minLen) {
          removed++;
        } else {
          filtered.push(anchors[i]);
        }
      }
      if (sp.closed && filtered.length > minLen && dist(filtered[0], filtered[filtered.length - 1]) < tol) {
        filtered.pop();
        removed++;
      }
      anchors = filtered;
    }

    // 2. Collinear straight-line redundant vertices removal
    if (collinearTol > 0 && anchors.length > minLen) {
      const out = [];
      const n = anchors.length;
      for (let i = 0; i < n; i++) {
        const curr = anchors[i];
        const isEndpoint = !sp.closed && (i === 0 || i === n - 1);
        if (isEndpoint || curr.inHandle || curr.outHandle) {
          out.push(curr);
          continue;
        }
        const prev = anchors[(i - 1 + n) % n];
        const next = anchors[(i + 1) % n];
        if (prev.outHandle || next.inHandle) {
          out.push(curr);
          continue;
        }
        const len = dist(prev, next);
        if (len < 1e-5) {
          removed++;
          continue;
        }
        const area2 = Math.abs((next.x - prev.x) * (curr.y - prev.y) - (next.y - prev.y) * (curr.x - prev.x));
        const perp = area2 / len;
        if (perp <= collinearTol && (anchors.length - removed) > minLen) {
          removed++;
        } else {
          out.push(curr);
        }
      }
      anchors = out;
    }

    return { ...sp, anchors };
  });

  return { obj: normalizePathObjectWorld(applySubpathsToObject(obj, nextSubs)), removed };
}

/**
 * 5. Segment Editing & Geometric Operations
 */
export function moveSegmentsWorld(obj, segKeys, dxWorld, dyWorld) {
  const subs = getSubpaths(obj);
  const deltaLocal = (() => {
    const p0 = worldToLocal(obj, { x: 0, y: 0 });
    const p1 = worldToLocal(obj, { x: dxWorld, y: dyWorld });
    return { x: p1.x - p0.x, y: p1.y - p0.y };
  })();

  const movedVertexIds = new Set();
  const nextSubs = subs.map((sp, subIdx) => {
    const anchors = sp.anchors.map((a) => ({
      ...a,
      inHandle: a.inHandle ? { ...a.inHandle } : null,
      outHandle: a.outHandle ? { ...a.outHandle } : null,
    }));
    const n = anchors.length;
    segKeys.forEach((sk) => {
      const { subIdx: sIdx, segIdx } = parseSegKey(sk);
      if (sIdx !== subIdx || (!sp.closed && segIdx >= n - 1)) return;
      const a = anchors[segIdx];
      const b = anchors[(segIdx + 1) % n];
      if (a && !a.locked && !movedVertexIds.has(a.id)) {
        a.x += deltaLocal.x;
        a.y += deltaLocal.y;
        if (a.inHandle) { a.inHandle.x += deltaLocal.x; a.inHandle.y += deltaLocal.y; }
        if (a.outHandle) { a.outHandle.x += deltaLocal.x; a.outHandle.y += deltaLocal.y; }
        movedVertexIds.add(a.id);
      }
      if (b && !b.locked && !movedVertexIds.has(b.id)) {
        b.x += deltaLocal.x;
        b.y += deltaLocal.y;
        if (b.inHandle) { b.inHandle.x += deltaLocal.x; b.inHandle.y += deltaLocal.y; }
        if (b.outHandle) { b.outHandle.x += deltaLocal.x; b.outHandle.y += deltaLocal.y; }
        movedVertexIds.add(b.id);
      }
    });
    return { ...sp, anchors };
  });

  return applySubpathsToObject(obj, nextSubs);
}

export function getSegmentMetrics(obj, segKey) {
  const { subIdx, segIdx } = parseSegKey(segKey);
  const subs = getSubpaths(obj);
  const sp = subs[subIdx];
  if (!sp || sp.anchors.length < 2) return null;
  const n = sp.anchors.length;
  if (!sp.closed && segIdx >= n - 1) return null;
  const a = sp.anchors[segIdx];
  const b = sp.anchors[(segIdx + 1) % n];
  const p0 = localToWorld(obj, a);
  const p3 = localToWorld(obj, b);
  const p1 = a.outHandle ? localToWorld(obj, a.outHandle) : p0;
  const p2 = b.inHandle ? localToWorld(obj, b.inHandle) : p3;
  const isCurved = Boolean(a.outHandle || b.inHandle);
  const length = computeSegmentArcLength({ p0, p1, p2, p3, isCurved });
  const dx = p3.x - p0.x;
  const dy = p3.y - p0.y;
  const angleDeg = (Math.atan2(dy, dx) * 180) / Math.PI;
  const slope = Math.abs(dx) < 1e-4 ? Infinity : dy / dx;
  const midpointWorld = isCurved ? evalCubicBezier(p0, p1, p2, p3, 0.5) : lerpVec(p0, p3, 0.5);
  return { subIdx, segIdx, length, angleDeg, slope, dx, dy, startWorld: p0, endWorld: p3, midpointWorld, isCurved };
}

export function transformSegment(obj, segKey, action, params = {}) {
  const { subIdx, segIdx } = parseSegKey(segKey);
  const subs = getSubpaths(obj);
  const sp = subs[subIdx];
  if (!sp || sp.anchors.length < 2) return obj;
  const n = sp.anchors.length;
  if (!sp.closed && segIdx >= n - 1) return obj;
  const nextIdx = (segIdx + 1) % n;

  const anchors = sp.anchors.map((a) => ({
    ...a,
    inHandle: a.inHandle ? { ...a.inHandle } : null,
    outHandle: a.outHandle ? { ...a.outHandle } : null,
  }));
  const a = anchors[segIdx];
  const b = anchors[nextIdx];

  const movePairPoint = (pt, newPos) => {
    const dx = newPos.x - pt.x, dy = newPos.y - pt.y;
    pt.x = newPos.x; pt.y = newPos.y;
    if (pt.inHandle) { pt.inHandle.x += dx; pt.inHandle.y += dy; }
    if (pt.outHandle) { pt.outHandle.x += dx; pt.outHandle.y += dy; }
  };

  if (action === 'toCurve') {
    if (!a.outHandle) a.outHandle = lerpVec(a, b, 0.33);
    if (!b.inHandle) b.inHandle = lerpVec(a, b, 0.67);
  } else if (action === 'toLine') {
    a.outHandle = null;
    b.inHandle = null;
  } else if (action === 'toggleCurve') {
    if (a.outHandle || b.inHandle) { a.outHandle = null; b.inHandle = null; }
    else { a.outHandle = lerpVec(a, b, 0.33); b.inHandle = lerpVec(a, b, 0.67); }
  } else if (action === 'setLength' || action === 'extend' || action === 'shorten') {
    const curLen = dist(a, b) || 1;
    const targetLen = action === 'setLength'
      ? Math.max(2, params.length ?? curLen)
      : action === 'extend'
      ? curLen + (params.delta ?? 20)
      : Math.max(2, curLen - (params.delta ?? 20));
    const ratio = targetLen / curLen;
    const ux = (b.x - a.x) / curLen, uy = (b.y - a.y) / curLen;
    if (params.anchorAt === 'midpoint') {
      const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      movePairPoint(a, { x: mx - ux * (targetLen / 2), y: my - uy * (targetLen / 2) });
      movePairPoint(b, { x: mx + ux * (targetLen / 2), y: my + uy * (targetLen / 2) });
    } else {
      movePairPoint(b, { x: a.x + ux * targetLen, y: a.y + uy * targetLen });
      if (a.outHandle) a.outHandle = { x: a.x + (a.outHandle.x - a.x) * ratio, y: a.y + (a.outHandle.y - a.y) * ratio };
    }
  } else if (action === 'setAngle' || action === 'rotate' || action === 'setSlope') {
    const curLen = dist(a, b) || 1;
    const curAngle = Math.atan2(b.y - a.y, b.x - a.x);
    const targetAngle = action === 'setAngle'
      ? ((params.angleDeg ?? 0) * Math.PI) / 180
      : action === 'setSlope'
      ? Math.atan(params.slope ?? 0)
      : curAngle + ((params.deltaDeg ?? 15) * Math.PI) / 180;
    const pivot = params.anchorAt === 'start' ? { x: a.x, y: a.y } : { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const delta = targetAngle - curAngle;
    const cos = Math.cos(delta), sin = Math.sin(delta);
    const rotPt = (p) => ({
      x: pivot.x + (p.x - pivot.x) * cos - (p.y - pivot.y) * sin,
      y: pivot.y + (p.x - pivot.x) * sin + (p.y - pivot.y) * cos,
    });
    const na = rotPt(a), nb = rotPt(b);
    if (a.outHandle) a.outHandle = rotPt(a.outHandle);
    if (b.inHandle) b.inHandle = rotPt(b.inHandle);
    a.x = na.x; a.y = na.y;
    b.x = nb.x; b.y = nb.y;
  } else if (action === 'mirror') {
    const axis = params.axis || 'chord';
    const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
    if (axis === 'x') {
      if (a.outHandle) a.outHandle.x = 2 * mx - a.outHandle.x;
      if (b.inHandle) b.inHandle.x = 2 * mx - b.inHandle.x;
      const ax = a.x, bx = b.x;
      a.x = 2 * mx - ax; b.x = 2 * mx - bx;
    } else if (axis === 'y') {
      if (a.outHandle) a.outHandle.y = 2 * my - a.outHandle.y;
      if (b.inHandle) b.inHandle.y = 2 * my - b.inHandle.y;
      const ay = a.y, by = b.y;
      a.y = 2 * my - ay; b.y = 2 * my - by;
    } else {
      // Mirror handles across chord a-b
      const dx = b.x - a.x, dy = b.y - a.y;
      const len2 = dx * dx + dy * dy || 1;
      const reflect = (p) => {
        const vx = p.x - a.x, vy = p.y - a.y;
        const proj = (vx * dx + vy * dy) / len2;
        const px = a.x + proj * dx, py = a.y + proj * dy;
        return { x: 2 * px - p.x, y: 2 * py - p.y };
      };
      if (a.outHandle) a.outHandle = reflect(a.outHandle);
      if (b.inHandle) b.inHandle = reflect(b.inHandle);
    }
  } else if (action === 'parallel') {
    const offset = params.distance ?? 24;
    const dx = b.x - a.x, dy = b.y - a.y;
    const len = Math.hypot(dx, dy) || 1;
    const nx = (-dy / len) * offset, ny = (dx / len) * offset;
    const newSub = {
      id: createId('sub'),
      closed: false,
      anchors: [
        { id: createId('vtx'), x: a.x + nx, y: a.y + ny, inHandle: null, outHandle: a.outHandle ? { x: a.outHandle.x + nx, y: a.outHandle.y + ny } : null, type: a.type },
        { id: createId('vtx'), x: b.x + nx, y: b.y + ny, inHandle: b.inHandle ? { x: b.inHandle.x + nx, y: b.inHandle.y + ny } : null, outHandle: null, type: b.type },
      ],
    };
    const nextSubs = [...subs, newSub];
    return normalizePathObjectWorld(applySubpathsToObject(obj, nextSubs));
  } else if (action === 'perpendicular') {
    const t = params.t ?? 0.5;
    const segLen = params.length ?? 60;
    const segObj = { p0: a, p1: a.outHandle || a, p2: b.inHandle || b, p3: b, isCurved: Boolean(a.outHandle || b.inHandle) };
    const pt = segObj.isCurved ? evalCubicBezier(segObj.p0, segObj.p1, segObj.p2, segObj.p3, t) : lerpVec(a, b, t);
    const tan = evalSegmentTangent(segObj, t);
    const px = -tan.y, py = tan.x;
    const newSub = {
      id: createId('sub'),
      closed: false,
      anchors: [
        { id: createId('vtx'), x: pt.x - px * (segLen / 2), y: pt.y - py * (segLen / 2), inHandle: null, outHandle: null, type: 'corner' },
        { id: createId('vtx'), x: pt.x + px * (segLen / 2), y: pt.y + py * (segLen / 2), inHandle: null, outHandle: null, type: 'corner' },
      ],
    };
    return normalizePathObjectWorld(applySubpathsToObject(obj, [...subs, newSub]));
  } else if (action === 'joinNext') {
    // Merge vertex b (remove intermediate vertex between current segment and next segment)
    if (anchors.length > (sp.closed ? 3 : 2)) {
      return removeVertices(obj, [b.id], 'connect').obj;
    }
  }

  const nextSubs = subs.map((item, idx) => (idx === subIdx ? { ...item, anchors } : item));
  return normalizePathObjectWorld(applySubpathsToObject(obj, nextSubs));
}

export function reverseSubpaths(obj, subIdx = null) {
  const subs = getSubpaths(obj);
  const nextSubs = subs.map((sp, idx) => {
    if (subIdx !== null && idx !== subIdx) return sp;
    return {
      ...sp,
      anchors: [...sp.anchors].reverse().map((a) => ({
        ...a,
        inHandle: a.outHandle ? { ...a.outHandle } : null,
        outHandle: a.inHandle ? { ...a.inHandle } : null,
      })),
    };
  });
  return applySubpathsToObject(obj, nextSubs);
}

/**
 * 6. Advanced Bezier & Handle Controls
 */
export function convertVerticesType(obj, vertexIds, type) {
  const idSet = new Set(vertexIds);
  const subs = getSubpaths(obj);
  const nextSubs = subs.map((sp) => {
    const n = sp.anchors.length;
    const anchors = sp.anchors.map((a, i) => {
      if (!idSet.has(a.id)) return a;
      if (type === 'corner') {
        return { ...a, type: 'corner', inHandle: null, outHandle: null };
      }
      if (type === 'cusp') {
        return { ...a, type: 'cusp' };
      }
      const prev = sp.anchors[(i - 1 + n) % n];
      const next = sp.anchors[(i + 1) % n];
      let dx = next.x - prev.x, dy = next.y - prev.y;
      if (a.inHandle && a.outHandle && type === 'smooth') {
        dx = a.outHandle.x - a.inHandle.x;
        dy = a.outHandle.y - a.inHandle.y;
      }
      const len = Math.hypot(dx, dy) || 1;
      const ux = dx / len, uy = dy / len;
      const dIn = a.inHandle ? dist(a, a.inHandle) : Math.min(45, dist(a, prev) * 0.32);
      const dOut = a.outHandle ? dist(a, a.outHandle) : Math.min(45, dist(a, next) * 0.32);
      const symLen = (dIn + dOut) / 2;
      const isSym = type === 'symmetric' || type === 'auto';
      return {
        ...a,
        type,
        inHandle: !sp.closed && i === 0 ? null : { x: a.x - ux * (isSym ? symLen : dIn), y: a.y - uy * (isSym ? symLen : dIn) },
        outHandle: !sp.closed && i === n - 1 ? null : { x: a.x + ux * (isSym ? symLen : dOut), y: a.y + uy * (isSym ? symLen : dOut) },
      };
    });
    return { ...sp, anchors };
  });
  return normalizePathObjectWorld(applySubpathsToObject(obj, nextSubs));
}

export function setVertexHandleNumeric(obj, vtxId, which, { length, angleDeg, syncOpposite = true }) {
  const loc = locateVertex(obj, vtxId);
  if (!loc) return obj;
  const subs = getSubpaths(obj);
  const { subIdx, vtxIdx } = loc;
  const rad = ((angleDeg ?? 0) * Math.PI) / 180;
  const len = Math.max(0, length ?? 0);

  const nextSubs = subs.map((sp, idx) => {
    if (idx !== subIdx) return sp;
    const anchors = sp.anchors.map((a, i) => {
      if (i !== vtxIdx) return a;
      const updated = { ...a };
      const hx = a.x + Math.cos(rad) * len;
      const hy = a.y + Math.sin(rad) * len;
      if (which === 'in') {
        updated.inHandle = len > 0 ? { x: hx, y: hy } : null;
        if (syncOpposite && (a.type === 'smooth' || a.type === 'symmetric') && a.outHandle && len > 0) {
          const outLen = a.type === 'symmetric' ? len : dist(a, a.outHandle);
          updated.outHandle = { x: a.x - Math.cos(rad) * outLen, y: a.y - Math.sin(rad) * outLen };
        }
      } else {
        updated.outHandle = len > 0 ? { x: hx, y: hy } : null;
        if (syncOpposite && (a.type === 'smooth' || a.type === 'symmetric') && a.inHandle && len > 0) {
          const inLen = a.type === 'symmetric' ? len : dist(a, a.inHandle);
          updated.inHandle = { x: a.x - Math.cos(rad) * inLen, y: a.y - Math.sin(rad) * inLen };
        }
      }
      return updated;
    });
    return { ...sp, anchors };
  });
  return normalizePathObjectWorld(applySubpathsToObject(obj, nextSubs));
}

export function invertVertexHandles(obj, vertexIds) {
  const idSet = new Set(vertexIds);
  const subs = getSubpaths(obj);
  const nextSubs = subs.map((sp) => ({
    ...sp,
    anchors: sp.anchors.map((a) => {
      if (!idSet.has(a.id)) return a;
      return {
        ...a,
        inHandle: a.outHandle ? { ...a.outHandle } : null,
        outHandle: a.inHandle ? { ...a.inHandle } : null,
      };
    }),
  }));
  return applySubpathsToObject(obj, nextSubs);
}

export function removeVertexHandles(obj, vertexIds) {
  const idSet = new Set(vertexIds);
  const subs = getSubpaths(obj);
  const nextSubs = subs.map((sp) => ({
    ...sp,
    anchors: sp.anchors.map((a) => (idSet.has(a.id) ? { ...a, inHandle: null, outHandle: null, type: 'corner' } : a)),
  }));
  return normalizePathObjectWorld(applySubpathsToObject(obj, nextSubs));
}

export function moveVertexHandleWorld(obj, subIdx, vtxIdx, which, worldPos, breakContinuity = false) {
  const localPos = worldToLocal(obj, worldPos);
  const subs = getSubpaths(obj);
  const nextSubs = subs.map((sp, sIdx) => {
    if (sIdx !== subIdx) return sp;
    const anchors = sp.anchors.map((a, i) => {
      if (i !== vtxIdx) return a;
      const updated = { ...a };
      if (breakContinuity) updated.type = 'cusp';
      const keepCont = !breakContinuity && (updated.type === 'smooth' || updated.type === 'symmetric' || updated.type === 'auto');
      if (which === 'in') {
        updated.inHandle = { ...localPos };
        if (keepCont && updated.outHandle) {
          const dx = updated.x - localPos.x, dy = updated.y - localPos.y;
          const dIn = Math.hypot(dx, dy) || 1;
          const dOut = updated.type === 'symmetric' ? dIn : dist(updated, updated.outHandle);
          updated.outHandle = { x: updated.x + (dx / dIn) * dOut, y: updated.y + (dy / dIn) * dOut };
        }
      } else {
        updated.outHandle = { ...localPos };
        if (keepCont && updated.inHandle) {
          const dx = updated.x - localPos.x, dy = updated.y - localPos.y;
          const dOut = Math.hypot(dx, dy) || 1;
          const dIn = updated.type === 'symmetric' ? dOut : dist(updated, updated.inHandle);
          updated.inHandle = { x: updated.x + (dx / dOut) * dIn, y: updated.y + (dy / dOut) * dIn };
        }
      }
      return updated;
    });
    return { ...sp, anchors };
  });
  return applySubpathsToObject(obj, nextSubs);
}

/**
 * Direct Bezier curve bending: drags any straight or curved segment directly through targetWorld
 * while preserving endpoint continuity for smooth/symmetric vertices unless breakContinuity is true.
 */
export function bendSegmentAtPointWorld(obj, subIdx, segIdx, tRaw, targetWorld, options = {}) {
  const subs = getSubpaths(obj);
  const sp = subs[subIdx];
  if (!sp || sp.anchors.length < 2) return obj;
  const n = sp.anchors.length;
  if (!sp.closed && segIdx >= n - 1) return obj;
  const nextIdx = (segIdx + 1) % n;

  const t = clamp(Number.isFinite(tRaw) ? tRaw : 0.5, 0.1, 0.9);
  const u = 1 - t;
  const w1 = 3 * u * u * t;
  const w2 = 3 * u * t * t;
  const denom = w1 * w1 + w2 * w2 || 1;
  const alpha = w1 / denom;
  const beta = w2 / denom;

  const targetLocal = worldToLocal(obj, targetWorld);
  const breakContinuity = Boolean(options.breakContinuity);

  const anchors = sp.anchors.map((anc) => ({
    ...anc,
    inHandle: anc.inHandle ? { ...anc.inHandle } : null,
    outHandle: anc.outHandle ? { ...anc.outHandle } : null,
  }));

  const a = anchors[segIdx];
  const b = anchors[nextIdx];
  if (a.locked && b.locked) return obj;

  const p0 = { x: a.x, y: a.y };
  const p3 = { x: b.x, y: b.y };
  const p1Base = a.outHandle ? { ...a.outHandle } : lerpVec(p0, p3, 1 / 3);
  const p2Base = b.inHandle ? { ...b.inHandle } : lerpVec(p0, p3, 2 / 3);
  const basePt = evalCubicBezier(p0, p1Base, p2Base, p3, t);

  const dx = targetLocal.x - basePt.x;
  const dy = targetLocal.y - basePt.y;

  if (!a.locked) {
    a.outHandle = {
      x: p1Base.x + dx * alpha,
      y: p1Base.y + dy * alpha,
    };
    if (breakContinuity && (a.type === 'smooth' || a.type === 'symmetric' || a.type === 'auto')) {
      a.type = 'cusp';
    } else if (!breakContinuity && (a.type === 'smooth' || a.type === 'symmetric' || a.type === 'auto') && a.inHandle) {
      const hx = a.x - a.outHandle.x;
      const hy = a.y - a.outHandle.y;
      const dOut = Math.hypot(hx, hy);
      if (dOut > 1e-4) {
        const dIn = a.type === 'symmetric' ? dOut : dist(a, a.inHandle);
        a.inHandle = { x: a.x + (hx / dOut) * dIn, y: a.y + (hy / dOut) * dIn };
      }
    }
  }

  if (!b.locked) {
    b.inHandle = {
      x: p2Base.x + dx * beta,
      y: p2Base.y + dy * beta,
    };
    if (breakContinuity && (b.type === 'smooth' || b.type === 'symmetric' || b.type === 'auto')) {
      b.type = 'cusp';
    } else if (!breakContinuity && (b.type === 'smooth' || b.type === 'symmetric' || b.type === 'auto') && b.outHandle) {
      const hx = b.x - b.inHandle.x;
      const hy = b.y - b.inHandle.y;
      const dIn = Math.hypot(hx, hy);
      if (dIn > 1e-4) {
        const dOut = b.type === 'symmetric' ? dIn : dist(b, b.outHandle);
        b.outHandle = { x: b.x + (hx / dIn) * dOut, y: b.y + (hy / dIn) * dOut };
      }
    }
  }

  const nextSubs = subs.map((item, idx) => (idx === subIdx ? { ...item, anchors } : item));
  return applySubpathsToObject(obj, nextSubs);
}

/**
 * Keyboard/precision vertex nudge in world coordinates with constraint & handle sync.
 */
export function nudgeVerticesWorld(obj, vertexIds, dxWorld, dyWorld) {
  const idSet = new Set(vertexIds || []);
  if (idSet.size === 0 || (Math.abs(dxWorld) < 1e-6 && Math.abs(dyWorld) < 1e-6)) return obj;
  const subs = getSubpaths(obj);
  const nextSubs = subs.map((sp) => ({
    ...sp,
    anchors: sp.anchors.map((a) => {
      if (!idSet.has(a.id) || a.locked) return a;
      const curW = localToWorld(obj, a);
      const nextW = {
        x: curW.x + dxWorld,
        y: curW.y + dyWorld,
      };
      const nextL = worldToLocal(obj, nextW);
      const ax = a.constraint === 'vertical' ? a.x : nextL.x;
      const ay = a.constraint === 'horizontal' ? a.y : nextL.y;
      const dlx = ax - a.x;
      const dly = ay - a.y;
      return {
        ...a,
        x: ax,
        y: ay,
        inHandle: a.inHandle ? { x: a.inHandle.x + dlx, y: a.inHandle.y + dly } : null,
        outHandle: a.outHandle ? { x: a.outHandle.x + dlx, y: a.outHandle.y + dly } : null,
      };
    }),
  }));
  return normalizePathObjectWorld(applySubpathsToObject(obj, nextSubs));
}

const VERTEX_TYPE_CYCLE = ['corner', 'smooth', 'symmetric', 'cusp'];

export function cycleVertexType(obj, vertexIds) {
  const ids = Array.isArray(vertexIds) ? vertexIds.filter(Boolean) : [];
  if (!obj || obj.kind !== 'path' || ids.length === 0) return { obj, nextType: null };
  const loc = locateVertex(obj, ids[0]);
  const curType = loc?.anchor?.type || 'corner';
  const curIdx = VERTEX_TYPE_CYCLE.indexOf(curType);
  const nextType = VERTEX_TYPE_CYCLE[(curIdx + 1) % VERTEX_TYPE_CYCLE.length];
  return {
    obj: convertVerticesType(obj, ids, nextType),
    nextType,
  };
}

export function togglePathClosedAtSelection(obj, selectedVertexIds = []) {
  if (!obj || obj.kind !== 'path') return { obj, action: null };
  const subs = getSubpaths(obj);
  if (subs.length === 0) return { obj, action: null };
  const primaryVtx = selectedVertexIds?.[0] || null;
  const loc = primaryVtx ? locateVertex(obj, primaryVtx) : null;
  const subIdx = loc ? loc.subIdx : 0;
  const sp = subs[subIdx];
  if (!sp || sp.anchors.length < 2) return { obj, action: null };

  if (sp.closed) {
    const openVtxId = loc ? primaryVtx : sp.anchors[0].id;
    return { obj: openPathAtVertex(obj, openVtxId), action: 'opened' };
  }

  const nextSubs = subs.map((item, idx) => (idx === subIdx ? { ...item, closed: true } : item));
  return {
    obj: normalizePathObjectWorld(applySubpathsToObject(obj, nextSubs)),
    action: 'closed',
  };
}

/**
 * 8. Vertex Alignment (16 modes) & Distribution (8 modes)
 */
export function alignVerticesAdvanced(obj, vertexIds, mode, options = {}) {
  const idSet = new Set(vertexIds || []);
  if (idSet.size === 0) return obj;
  const subs = getSubpaths(obj);
  const selected = [];
  subs.forEach((sp) => {
    sp.anchors.forEach((a) => {
      if (idSet.has(a.id)) selected.push({ id: a.id, world: localToWorld(obj, a), anchor: a });
    });
  });
  if (selected.length < 1) return obj;
  if (selected.length < 2 && !['exactX', 'exactY', 'toGuide', 'toObject'].includes(mode)) return obj;

  const xs = selected.map((s) => s.world.x);
  const ys = selected.map((s) => s.world.y);
  const minX = Math.min(...xs), maxX = Math.max(...xs);
  const minY = Math.min(...ys), maxY = Math.max(...ys);
  const avgX = xs.reduce((a, b) => a + b, 0) / xs.length;
  const avgY = ys.reduce((a, b) => a + b, 0) / ys.length;

  const firstItem = selected.find((s) => s.id === vertexIds[0]) || selected[0];
  const lastItem = selected.find((s) => s.id === vertexIds[vertexIds.length - 1]) || selected[selected.length - 1];
  const activeItem = selected.find((s) => s.id === options.activeVertexId) || firstItem;

  const targetById = new Map();

  selected.forEach((item) => {
    let tx = item.world.x;
    let ty = item.world.y;
    const axis = options.axis || 'x';

    if (mode === 'left') tx = minX;
    else if (mode === 'centerX') tx = (minX + maxX) / 2;
    else if (mode === 'right') tx = maxX;
    else if (mode === 'top') ty = minY;
    else if (mode === 'centerY') ty = (minY + maxY) / 2;
    else if (mode === 'bottom') ty = maxY;
    else if (mode === 'firstSelected') {
      if (axis === 'x' || axis === 'both') tx = firstItem.world.x;
      if (axis === 'y' || axis === 'both') ty = firstItem.world.y;
    } else if (mode === 'lastSelected') {
      if (axis === 'x' || axis === 'both') tx = lastItem.world.x;
      if (axis === 'y' || axis === 'both') ty = lastItem.world.y;
    } else if (mode === 'activeVertex') {
      if (axis === 'x' || axis === 'both') tx = activeItem.world.x;
      if (axis === 'y' || axis === 'both') ty = activeItem.world.y;
    } else if (mode === 'outermost') {
      if (axis === 'x') tx = Math.abs(avgX - minX) > Math.abs(maxX - avgX) ? minX : maxX;
      else ty = Math.abs(avgY - minY) > Math.abs(maxY - avgY) ? minY : maxY;
    } else if (mode === 'average') {
      if (axis === 'x' || axis === 'both') tx = avgX;
      if (axis === 'y' || axis === 'both') ty = avgY;
    } else if (mode === 'exactX') {
      tx = options.x ?? avgX;
    } else if (mode === 'exactY') {
      ty = options.y ?? avgY;
    } else if (mode === 'angledLine') {
      const rad = ((options.angleDeg ?? 45) * Math.PI) / 180;
      const ux = Math.cos(rad), uy = Math.sin(rad);
      const ox = activeItem.world.x, oy = activeItem.world.y;
      const proj = (item.world.x - ox) * ux + (item.world.y - oy) * uy;
      tx = ox + proj * ux;
      ty = oy + proj * uy;
    } else if (mode === 'toGuide' && options.guide) {
      if (options.guide.orientation === 'vertical') tx = options.guide.position;
      else ty = options.guide.position;
    } else if (mode === 'toObject' && options.targetBBox) {
      const b = options.targetBBox;
      if (axis === 'x') tx = b.cx;
      else if (axis === 'y') ty = b.cy;
      else { tx = b.cx; ty = b.cy; }
    }

    targetById.set(item.id, { x: tx, y: ty });
  });

  const nextSubs = subs.map((sp) => ({
    ...sp,
    anchors: sp.anchors.map((a) => {
      const tw = targetById.get(a.id);
      if (!tw || a.locked) return a;
      const tl = worldToLocal(obj, tw);
      const dx = tl.x - a.x, dy = tl.y - a.y;
      return {
        ...a,
        x: tl.x,
        y: tl.y,
        inHandle: a.inHandle ? { x: a.inHandle.x + dx, y: a.inHandle.y + dy } : null,
        outHandle: a.outHandle ? { x: a.outHandle.x + dx, y: a.outHandle.y + dy } : null,
      };
    }),
  }));

  return normalizePathObjectWorld(applySubpathsToObject(obj, nextSubs));
}

export function distributeVerticesAdvanced(obj, vertexIds, mode, options = {}) {
  const idSet = new Set(vertexIds || []);
  const subs = getSubpaths(obj);
  // Preserve path vertex order!
  const ordered = [];
  subs.forEach((sp) => {
    sp.anchors.forEach((a) => {
      if (idSet.has(a.id)) ordered.push({ id: a.id, world: localToWorld(obj, a) });
    });
  });
  if (ordered.length < 3) return obj;

  const targetById = new Map();
  const n = ordered.length;
  const fixedSpacing = options.spacing != null && Number(options.spacing) > 0 ? Number(options.spacing) : null;

  if (mode === 'horizontal' || mode === 'vertical' || mode === 'uniformSpacing' || mode === 'centerDistance' || mode === 'endpointDistance') {
    const axis = mode === 'vertical' ? 'y' : 'x';
    // Sort by coordinate only for determining target positions while NEVER reordering anchors in the path!
    const sorted = [...ordered].sort((a, b) => (axis === 'x' ? a.world.x - b.world.x : a.world.y - b.world.y));
    const first = sorted[0].world;
    const last = sorted[n - 1].world;
    const totalSpan = axis === 'x' ? last.x - first.x : last.y - first.y;
    const step = fixedSpacing !== null ? fixedSpacing : totalSpan / (n - 1);
    const startVal = axis === 'x' ? first.x : first.y;
    sorted.forEach((item, idx) => {
      const val = startVal + step * idx;
      targetById.set(item.id, {
        x: axis === 'x' ? val : item.world.x,
        y: axis === 'y' ? val : item.world.y,
      });
    });
  } else if (mode === 'alongLine') {
    const p0 = ordered[0].world;
    const p1 = ordered[n - 1].world;
    const total = dist(p0, p1) || 1;
    const ux = (p1.x - p0.x) / total, uy = (p1.y - p0.y) / total;
    const step = fixedSpacing !== null ? fixedSpacing : total / (n - 1);
    ordered.forEach((item, idx) => {
      targetById.set(item.id, { x: p0.x + ux * step * idx, y: p0.y + uy * step * idx });
    });
  } else if (mode === 'alongCurve' || mode === 'alongSegment') {
    const p0 = ordered[0].world;
    const p3 = ordered[n - 1].world;
    const seg = options.segmentWorld || {
      p0,
      p1: { x: p0.x + (p3.x - p0.x) * 0.33, y: p0.y - 60 },
      p2: { x: p0.x + (p3.x - p0.x) * 0.67, y: p3.y - 60 },
      p3,
      isCurved: mode === 'alongCurve',
    };
    ordered.forEach((item, idx) => {
      const t = idx / (n - 1);
      const pt = seg.isCurved ? evalCubicBezier(seg.p0, seg.p1, seg.p2, seg.p3, t) : lerpVec(seg.p0, seg.p3, t);
      targetById.set(item.id, pt);
    });
  }

  const nextSubs = subs.map((sp) => ({
    ...sp,
    anchors: sp.anchors.map((a) => {
      const tw = targetById.get(a.id);
      if (!tw || a.locked) return a;
      const tl = worldToLocal(obj, tw);
      const dx = tl.x - a.x, dy = tl.y - a.y;
      return {
        ...a,
        x: tl.x,
        y: tl.y,
        inHandle: a.inHandle ? { x: a.inHandle.x + dx, y: a.inHandle.y + dy } : null,
        outHandle: a.outHandle ? { x: a.outHandle.x + dx, y: a.outHandle.y + dy } : null,
      };
    }),
  }));

  return normalizePathObjectWorld(applySubpathsToObject(obj, nextSubs));
}

/**
 * 9. Path Diagnostics & Optimization
 */
export function diagnosePath(obj) {
  const subs = getSubpaths(obj);
  const segs = buildWorldSegments(obj);
  const selfIntersections = [];
  const overlappingSegments = [];
  let zeroLengthSegments = 0;
  let duplicateVertices = 0;

  subs.forEach((sp, subIdx) => {
    const n = sp.anchors.length;
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        if (dist(sp.anchors[i], sp.anchors[j]) < 0.5) duplicateVertices++;
      }
    }
    const count = sp.closed ? n : n - 1;
    for (let i = 0; i < count; i++) {
      const a = sp.anchors[i], b = sp.anchors[(i + 1) % n];
      if (!a.outHandle && !b.inHandle && dist(a, b) < 0.5) zeroLengthSegments++;
    }
  });

  for (let i = 0; i < segs.length; i++) {
    for (let j = i + 1; j < segs.length; j++) {
      const a = segs[i], b = segs[j];
      if (a.subIdx === b.subIdx && Math.abs(a.segIdx - b.segIdx) <= 1) continue;
      if (dist(a.p0, b.p0) < 1 && dist(a.p3, b.p3) < 1) {
        overlappingSegments.push({ a: `${a.subIdx}:${a.segIdx}`, b: `${b.subIdx}:${b.segIdx}` });
      } else {
        const hits = findSegmentIntersectionsWorld(a, b);
        hits.forEach((h) => selfIntersections.push(h.pt));
      }
    }
  }

  return {
    selfIntersections,
    overlappingSegments,
    zeroLengthSegments,
    duplicateVertices,
    disconnectedSubpaths: Math.max(0, subs.length - 1),
    totalVertices: subs.reduce((s, sp) => s + sp.anchors.length, 0),
    totalSegments: segs.length,
  };
}

export function optimizePathAdvanced(obj, options = {}) {
  const {
    simplifyTol = 0,
    smoothIntensity = 0,
    straightenLinearTol = 0,
    removeZeroLength = true,
    removeDuplicates = true,
    regularizeCurves = false,
  } = options;

  let working = obj;
  if (removeZeroLength || removeDuplicates) {
    working = cleanupRedundantVertices(working, {
      minDistance: removeZeroLength ? 1.5 : 0,
      collinearTol: 0.35,
      removeDuplicates,
    }).obj;
  }

  let subs = getSubpaths(working);

  if (straightenLinearTol > 0) {
    subs = subs.map((sp) => {
      const n = sp.anchors.length;
      const anchors = sp.anchors.map((a) => ({ ...a, inHandle: a.inHandle ? { ...a.inHandle } : null, outHandle: a.outHandle ? { ...a.outHandle } : null }));
      const count = sp.closed ? n : n - 1;
      for (let i = 0; i < count; i++) {
        const a = anchors[i], b = anchors[(i + 1) % n];
        if (!a.outHandle && !b.inHandle) continue;
        const len = dist(a, b) || 1;
        const d1 = a.outHandle ? Math.abs((b.x - a.x) * (a.outHandle.y - a.y) - (b.y - a.y) * (a.outHandle.x - a.x)) / len : 0;
        const d2 = b.inHandle ? Math.abs((b.x - a.x) * (b.inHandle.y - a.y) - (b.y - a.y) * (b.inHandle.x - a.x)) / len : 0;
        if (d1 <= straightenLinearTol && d2 <= straightenLinearTol) {
          a.outHandle = null;
          b.inHandle = null;
        }
      }
      return { ...sp, anchors };
    });
  }

  if (simplifyTol > 0) {
    const perpDist = (pt, a, b) => {
      const dx = b.x - a.x, dy = b.y - a.y;
      const len = Math.hypot(dx, dy);
      if (len === 0) return dist(pt, a);
      return Math.abs(dy * pt.x - dx * pt.y + b.x * a.y - b.y * a.x) / len;
    };
    const rdp = (pts) => {
      if (pts.length <= 2) return pts;
      let maxD = 0, index = 0;
      for (let i = 1; i < pts.length - 1; i++) {
        const d = perpDist(pts[i], pts[0], pts[pts.length - 1]);
        if (d > maxD) { maxD = d; index = i; }
      }
      if (maxD > simplifyTol) return [...rdp(pts.slice(0, index + 1)).slice(0, -1), ...rdp(pts.slice(index))];
      return [pts[0], pts[pts.length - 1]];
    };
    subs = subs.map((sp) => {
      const minPts = sp.closed ? 3 : 2;
      if (sp.anchors.length <= minPts) return sp;
      if (sp.closed) {
        const res = rdp([...sp.anchors, sp.anchors[0]]);
        res.pop();
        return { ...sp, anchors: res.length >= 3 ? res : sp.anchors.slice(0, 3) };
      }
      return { ...sp, anchors: rdp(sp.anchors) };
    });
  }

  if (smoothIntensity > 0) {
    const factor = clamp(smoothIntensity / 100, 0, 1) * 0.45;
    subs = subs.map((sp) => {
      const n = sp.anchors.length;
      if (n < 3) return sp;
      const relaxed = sp.anchors.map((a, i) => {
        if (!sp.closed && (i === 0 || i === n - 1)) return { ...a };
        const prev = sp.anchors[(i - 1 + n) % n];
        const next = sp.anchors[(i + 1) % n];
        return {
          ...a,
          x: a.x + ((prev.x + next.x) / 2 - a.x) * factor,
          y: a.y + ((prev.y + next.y) / 2 - a.y) * factor,
          type: 'smooth',
        };
      });
      const handled = relaxed.map((a, i) => {
        if (!sp.closed && (i === 0 || i === n - 1)) return a;
        const prev = relaxed[(i - 1 + n) % n];
        const next = relaxed[(i + 1) % n];
        const tx = next.x - prev.x, ty = next.y - prev.y;
        const len = Math.hypot(tx, ty) || 1;
        const d1 = dist(a, prev) * 0.28, d2 = dist(a, next) * 0.28;
        return {
          ...a,
          inHandle: { x: a.x - (tx / len) * d1, y: a.y - (ty / len) * d1 },
          outHandle: { x: a.x + (tx / len) * d2, y: a.y + (ty / len) * d2 },
        };
      });
      return { ...sp, anchors: handled };
    });
  }

  if (regularizeCurves) {
    subs = subs.map((sp) => ({
      ...sp,
      anchors: sp.anchors.map((a, i) => {
        if (a.type !== 'smooth' && a.type !== 'symmetric' && !a.inHandle && !a.outHandle) return a;
        if (!sp.closed && (i === 0 || i === sp.anchors.length - 1)) return a;
        const prev = sp.anchors[(i - 1 + sp.anchors.length) % sp.anchors.length];
        const next = sp.anchors[(i + 1) % sp.anchors.length];
        const tx = next.x - prev.x, ty = next.y - prev.y;
        const len = Math.hypot(tx, ty) || 1;
        const avg = ((a.inHandle ? dist(a, a.inHandle) : dist(a, prev) * 0.28) + (a.outHandle ? dist(a, a.outHandle) : dist(a, next) * 0.28)) / 2;
        return {
          ...a,
          type: 'symmetric',
          inHandle: { x: a.x - (tx / len) * avg, y: a.y - (ty / len) * avg },
          outHandle: { x: a.x + (tx / len) * avg, y: a.y + (ty / len) * avg },
        };
      }),
    }));
  }

  return normalizePathObjectWorld(applySubpathsToObject(working, subs));
}

/**
 * 11. Connection, Splitting & Subpath Operations
 */
export function connectEndpointsWithinPath(obj, vtxAId, vtxBId) {
  const subs = getSubpaths(obj);
  const locA = locateVertex(obj, vtxAId);
  const locB = locateVertex(obj, vtxBId);
  if (!locA || !locB) return obj;

  if (locA.subIdx === locB.subIdx) {
    const sp = subs[locA.subIdx];
    if (sp.closed || sp.anchors.length < 2) return obj;
    const isEnds = (locA.vtxIdx === 0 && locB.vtxIdx === sp.anchors.length - 1) || (locB.vtxIdx === 0 && locA.vtxIdx === sp.anchors.length - 1);
    if (!isEnds) return obj;
    const nextSubs = subs.map((item, idx) => (idx === locA.subIdx ? { ...item, closed: true } : item));
    return applySubpathsToObject(obj, nextSubs);
  }

  const spA = subs[locA.subIdx];
  const spB = subs[locB.subIdx];
  if (spA.closed || spB.closed) return obj;

  let ancA = [...spA.anchors];
  let ancB = [...spB.anchors];
  // Orient ancA so vtxA is at the end, and ancB so vtxB is at the start
  if (locA.vtxIdx === 0) ancA = ancA.reverse().map((a) => ({ ...a, inHandle: a.outHandle, outHandle: a.inHandle }));
  if (locB.vtxIdx !== 0) ancB = ancB.reverse().map((a) => ({ ...a, inHandle: a.outHandle, outHandle: a.inHandle }));

  const merged = { id: spA.id, closed: false, anchors: [...ancA, ...ancB] };
  const nextSubs = subs.filter((_, idx) => idx !== locA.subIdx && idx !== locB.subIdx);
  nextSubs.splice(Math.min(locA.subIdx, locB.subIdx), 0, merged);
  return normalizePathObjectWorld(applySubpathsToObject(obj, nextSubs));
}

export function joinPathObjects(objA, objB, options = {}) {
  const { reverseA = false, reverseB = false, alignEndpoints = false } = options;
  const subsA = getSubpaths(reverseA ? reverseSubpaths(objA) : objA);
  const subsB = getSubpaths(reverseB ? reverseSubpaths(objB) : objB);
  const worldSubsA = subsA.map((sp) => ({
    ...sp,
    anchors: sp.anchors.map((a) => ({
      ...a,
      ...localToWorld(objA, a),
      inHandle: a.inHandle ? localToWorld(objA, a.inHandle) : null,
      outHandle: a.outHandle ? localToWorld(objA, a.outHandle) : null,
    })),
  }));
  const worldSubsB = subsB.map((sp) => ({
    ...sp,
    anchors: sp.anchors.map((a) => ({
      ...a,
      ...localToWorld(objB, a),
      inHandle: a.inHandle ? localToWorld(objB, a.inHandle) : null,
      outHandle: a.outHandle ? localToWorld(objB, a.outHandle) : null,
    })),
  }));

  if (!worldSubsA[0].closed && !worldSubsB[0].closed) {
    const endA = worldSubsA[0].anchors[worldSubsA[0].anchors.length - 1];
    const startB = worldSubsB[0].anchors[0];
    if (alignEndpoints) {
      const dx = endA.x - startB.x, dy = endA.y - startB.y;
      worldSubsB[0].anchors = worldSubsB[0].anchors.map((a) => ({
        ...a,
        x: a.x + dx,
        y: a.y + dy,
        inHandle: a.inHandle ? { x: a.inHandle.x + dx, y: a.inHandle.y + dy } : null,
        outHandle: a.outHandle ? { x: a.outHandle.x + dx, y: a.outHandle.y + dy } : null,
      }));
    }
    const mergedFirst = {
      id: worldSubsA[0].id,
      closed: false,
      anchors: [...worldSubsA[0].anchors, ...worldSubsB[0].anchors],
    };
    const allSubs = [mergedFirst, ...worldSubsA.slice(1), ...worldSubsB.slice(1)];
    const created = createPathObject(allSubs[0].anchors, false, objA.artboardId, objA.layerId, objA.name);
    created.fill = JSON.parse(JSON.stringify(objA.fill));
    created.stroke = JSON.parse(JSON.stringify(objA.stroke));
    created.effects = JSON.parse(JSON.stringify(objA.effects));
    if (allSubs.length > 1) {
      const norm = normalizePathObjectWorld(applySubpathsToObject({ ...created, transform: { ...created.transform, x: 0, y: 0 } }, allSubs));
      return norm;
    }
    return created;
  }

  // Compound merge
  const allSubs = [...worldSubsA, ...worldSubsB];
  const created = createPathObject(allSubs[0].anchors, allSubs[0].closed, objA.artboardId, objA.layerId, objA.name);
  created.fill = JSON.parse(JSON.stringify(objA.fill));
  created.stroke = JSON.parse(JSON.stringify(objA.stroke));
  created.effects = JSON.parse(JSON.stringify(objA.effects));
  return normalizePathObjectWorld(applySubpathsToObject({ ...created, transform: { ...created.transform, x: 0, y: 0 } }, allSubs));
}

export function openPathAtVertex(obj, vtxId) {
  const loc = locateVertex(obj, vtxId);
  if (!loc) return obj;
  const subs = getSubpaths(obj);
  const sp = subs[loc.subIdx];
  if (!sp.closed) return splitPathAtVertex(obj, vtxId);
  const reordered = [...sp.anchors.slice(loc.vtxIdx), ...sp.anchors.slice(0, loc.vtxIdx)];
  const endClone = {
    ...reordered[0],
    id: createId('vtx'),
    outHandle: null,
  };
  reordered[0] = { ...reordered[0], inHandle: null };
  reordered.push(endClone);
  const nextSubs = subs.map((item, idx) => (idx === loc.subIdx ? { ...item, closed: false, anchors: reordered } : item));
  return applySubpathsToObject(obj, nextSubs);
}

export function splitPathAtVertex(obj, vtxId) {
  const loc = locateVertex(obj, vtxId);
  if (!loc) return obj;
  const subs = getSubpaths(obj);
  const sp = subs[loc.subIdx];
  if (sp.closed) return openPathAtVertex(obj, vtxId);
  if (loc.vtxIdx === 0 || loc.vtxIdx === sp.anchors.length - 1) return obj;

  const part1 = sp.anchors.slice(0, loc.vtxIdx + 1).map((a, i, arr) => (i === arr.length - 1 ? { ...a, outHandle: null } : a));
  const splitVtx = sp.anchors[loc.vtxIdx];
  const part2 = [
    { ...splitVtx, id: createId('vtx'), inHandle: null },
    ...sp.anchors.slice(loc.vtxIdx + 1),
  ];
  const nextSubs = [...subs];
  nextSubs.splice(loc.subIdx, 1, { id: createId('sub'), closed: false, anchors: part1 }, { id: createId('sub'), closed: false, anchors: part2 });
  return applySubpathsToObject(obj, nextSubs);
}

export function splitPathAtSegment(obj, subIdx, segIdx, t = 0.5) {
  const ins = insertVertexOnSegment(obj, subIdx, segIdx, t);
  if (!ins.newVertexId) return obj;
  return splitPathAtVertex(ins.obj, ins.newVertexId);
}

export function separateSubpaths(obj) {
  const subs = getSubpaths(obj);
  if (subs.length <= 1) return [obj];
  return subs.map((sp, idx) => {
    const worldAnchors = sp.anchors.map((a) => ({
      ...a,
      ...localToWorld(obj, a),
      inHandle: a.inHandle ? localToWorld(obj, a.inHandle) : null,
      outHandle: a.outHandle ? localToWorld(obj, a.outHandle) : null,
    }));
    const child = createPathObject(worldAnchors, sp.closed, obj.artboardId, obj.layerId, `${obj.name} (${idx + 1})`);
    child.fill = JSON.parse(JSON.stringify(obj.fill));
    child.stroke = JSON.parse(JSON.stringify(obj.stroke));
    child.effects = JSON.parse(JSON.stringify(obj.effects));
    child.opacity = obj.opacity;
    return child;
  });
}

/**
 * 12. Single-Vertex Live Parametric Corner Rounding & Independent Revert Engine
 * Keeps 1 live vertex per corner (`anchor.corner`), preserving exact circular arcs
 * across arbitrary angles and curved neighbor segments, with optional explicit bake-to-nodes.
 */
export function inspectPathCorners(obj) {
  if (!obj || obj.kind !== 'path') return [];
  const subs = getSubpaths(obj);
  const corners = [];

  subs.forEach((rawSp, subIdx) => {
    const sp = normalizeLegacyCornerSubpath(rawSp);
    const anchors = sp.anchors || [];
    const m = anchors.length;
    if (m < 3) return;
    const segs = buildSegmentTable(anchors, sp.closed);

    for (let i = 0; i < m; i++) {
      const a = anchors[i];
      const isEndpoint = !sp.closed && (i === 0 || i === m - 1);
      if (isEndpoint || a.locked) continue;
      const vType = a.type || 'corner';
      const isRounded = Boolean(a.corner && (Number(a.corner.radius) || 0) >= 0.5);
      if (!isRounded && vType !== 'corner' && vType !== 'cusp') continue;

      const geom = inspectAnchorCornerGeometry(anchors, sp.closed, i, segs);
      if (!geom || geom.hasNearFlatAngle) continue;

      const originLocal = { x: a.x, y: a.y };
      const originWorld = localToWorld(obj, originLocal);
      const u1TipW = localToWorld(obj, { x: a.x + geom.u1.x * 10, y: a.y + geom.u1.y * 10 });
      const u2TipW = localToWorld(obj, { x: a.x + geom.u2.x * 10, y: a.y + geom.u2.y * 10 });
      const uw1x = u1TipW.x - originWorld.x;
      const uw1y = u1TipW.y - originWorld.y;
      const uw2x = u2TipW.x - originWorld.x;
      const uw2y = u2TipW.y - originWorld.y;
      const l1w = Math.hypot(uw1x, uw1y) || 1;
      const l2w = Math.hypot(uw2x, uw2y) || 1;
      const bx = uw1x / l1w + uw2x / l2w;
      const by = uw1y / l1w + uw2y / l2w;
      const bLen = Math.hypot(bx, by);
      if (bLen <= 0.05) continue;

      const tipWorldSample = localToWorld(obj, {
        x: originLocal.x + geom.bisectorLocal.x * 10,
        y: originLocal.y + geom.bisectorLocal.y * 10,
      });
      const edgeScale = Math.max(0.05, dist(originWorld, tipWorldSample) / 10);

      corners.push({
        cornerId: a.id,
        subIdx,
        nodeIdx: i,
        vtxIdx: i,
        startIdx: i,
        endIdx: i,
        anchorIds: [a.id],
        isRounded,
        radius: isRounded ? Number(a.corner.radius) || 0 : 0,
        radius2: isRounded ? Number(a.corner.radius2 ?? a.corner.radius) || 0 : 0,
        style: isRounded ? a.corner.style || 'round' : 'round',
        alpha: geom.alpha,
        originLocal,
        originWorld,
        bisectorLocal: geom.bisectorLocal,
        bisectorWorld: { x: bx / bLen, y: by / bLen },
        edgeScale,
        maxRadius: geom.maxRadius,
      });
    }
  });

  return corners;
}

export function resolveCornerIdSet(obj, vertexOrCornerIds = []) {
  const out = new Set();
  if (!obj || !Array.isArray(vertexOrCornerIds) || vertexOrCornerIds.length === 0) return out;
  const inputSet = new Set(vertexOrCornerIds);
  const corners = inspectPathCorners(obj);
  corners.forEach((c) => {
    if (inputSet.has(c.cornerId) || c.anchorIds.some((aid) => inputSet.has(aid))) {
      out.add(c.cornerId);
    }
  });
  return out;
}

export function getSelectedCornerAnchorIds(obj, targetCornerOrVertexIds = []) {
  const cornerIds = resolveCornerIdSet(obj, targetCornerOrVertexIds);
  if (cornerIds.size === 0) return [];
  const corners = inspectPathCorners(obj);
  const anchorIds = [];
  corners.forEach((c) => {
    if (cornerIds.has(c.cornerId)) {
      c.anchorIds.forEach((aid) => anchorIds.push(aid));
    }
  });
  return anchorIds;
}

export function applyCornerStyle(obj, vertexIds, options = {}) {
  const {
    radius = 16,
    radius2 = 16,
    style = 'round', // 'round' | 'chamfer' | 'concave' | 'convex' | 'asymmetric'
    cornersOnly = false,
  } = options;
  const selSet = vertexIds && vertexIds.length > 0 ? resolveCornerIdSet(obj, vertexIds) : null;
  if (selSet && selSet.size === 0 && vertexIds.length > 0) {
    vertexIds.forEach((id) => selSet.add(id));
  }
  if (radius < 0) return obj;

  const subs = getSubpaths(obj);
  const nextSubs = subs.map((rawSp) => {
    const sp = normalizeLegacyCornerSubpath(rawSp);
    const anchors = sp.anchors || [];
    const m = anchors.length;
    if (m < 3) return sp;

    const nextAnchors = anchors.map((a, i) => {
      const isEndpoint = !sp.closed && (i === 0 || i === m - 1);
      const isCorner = !a.type || a.type === 'corner' || a.type === 'cusp';
      const matchesSel = !selSet || selSet.has(a.id);
      const applyHere = !isEndpoint && !a.locked && matchesSel && (!cornersOnly || isCorner);

      if (!applyHere) return a;
      if (radius < 0.5) {
        const clean = { ...a };
        delete clean.corner;
        return clean;
      }
      return {
        ...a,
        corner: {
          radius: Math.round(radius * 1000) / 1000,
          radius2: Math.round((style === 'asymmetric' ? radius2 : radius) * 1000) / 1000,
          style: style || 'round',
        },
      };
    });

    return { ...sp, anchors: nextAnchors };
  });

  return applySubpathsToObject(obj, nextSubs);
}

export function revertCornersToOriginal(obj, targetVertexOrCornerIds = null) {
  if (!obj || obj.kind !== 'path') return obj;
  const targetSet =
    targetVertexOrCornerIds && targetVertexOrCornerIds.length > 0
      ? resolveCornerIdSet(obj, targetVertexOrCornerIds)
      : null;
  if (targetSet && targetSet.size === 0 && targetVertexOrCornerIds.length > 0) {
    targetVertexOrCornerIds.forEach((id) => targetSet.add(id));
  }

  const subs = getSubpaths(obj);
  const nextSubs = subs.map((rawSp) => {
    const sp = normalizeLegacyCornerSubpath(rawSp);
    const anchors = (sp.anchors || []).map((a) => {
      const matches = !targetSet || targetSet.has(a.id);
      if (!matches) return a;
      const clean = { ...a };
      delete clean.corner;
      return clean;
    });
    return { ...sp, anchors };
  });

  return applySubpathsToObject(obj, nextSubs);
}

/**
 * Converts live parametric corners (`anchor.corner`) into explicit raw Bezier anchors.
 */
export function bakeCornersToAnchors(obj, targetVertexOrCornerIds = null) {
  if (!obj || obj.kind !== 'path') return obj;
  const targetSet =
    targetVertexOrCornerIds && targetVertexOrCornerIds.length > 0 ? new Set(targetVertexOrCornerIds) : null;

  const subs = getSubpaths(obj);
  const nextSubs = subs.map((rawSp) => {
    const sp = normalizeLegacyCornerSubpath(rawSp);
    const anchors = sp.anchors || [];
    if (!targetSet) {
      return { ...sp, anchors: resolveAnchorsLiveCorners(anchors, sp.closed) };
    }
    const savedCorners = new Map();
    const maskedAnchors = anchors.map((a) => {
      if (a.corner && !targetSet.has(a.id)) {
        savedCorners.set(a.id, a.corner);
        const clean = { ...a };
        delete clean.corner;
        return clean;
      }
      return a;
    });
    const baked = resolveAnchorsLiveCorners(maskedAnchors, sp.closed).map((a) => {
      const restore = savedCorners.get(a.id);
      return restore ? { ...a, corner: restore } : a;
    });
    return { ...sp, anchors: baked };
  });

  return normalizePathObjectWorld(applySubpathsToObject(obj, nextSubs));
}
