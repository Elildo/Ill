import { createId } from '../core/id.js';
import { dist, lerpVec } from './math.js';

export function normalizePathBounds(obj) {
  if (!obj.anchors || obj.anchors.length === 0) return obj;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const a of obj.anchors) {
    minX = Math.min(minX, a.x); minY = Math.min(minY, a.y);
    maxX = Math.max(maxX, a.x); maxY = Math.max(maxY, a.y);
    if (a.inHandle) {
      minX = Math.min(minX, a.inHandle.x); minY = Math.min(minY, a.inHandle.y);
      maxX = Math.max(maxX, a.inHandle.x); maxY = Math.max(maxY, a.inHandle.y);
    }
    if (a.outHandle) {
      minX = Math.min(minX, a.outHandle.x); minY = Math.min(minY, a.outHandle.y);
      maxX = Math.max(maxX, a.outHandle.x); maxY = Math.max(maxY, a.outHandle.y);
    }
  }
  const anchors = obj.anchors.map((a) => ({
    ...a,
    x: a.x - minX,
    y: a.y - minY,
    inHandle: a.inHandle ? { x: a.inHandle.x - minX, y: a.inHandle.y - minY } : null,
    outHandle: a.outHandle ? { x: a.outHandle.x - minX, y: a.outHandle.y - minY } : null,
  }));
  return {
    ...obj,
    anchors,
    transform: {
      ...obj.transform,
      x: obj.transform.x + minX,
      y: obj.transform.y + minY,
      width: Math.max(2, maxX - minX),
      height: Math.max(2, maxY - minY),
    },
  };
}

export function setVertexType(anchors, idx, type) {
  return anchors.map((a, i) => {
    if (i !== idx) return a;
    if (type === 'corner') return { ...a, type };
    const prev = anchors[(i - 1 + anchors.length) % anchors.length];
    const next = anchors[(i + 1) % anchors.length];
    const dx = next.x - prev.x, dy = next.y - prev.y;
    const len = Math.hypot(dx, dy) || 1;
    const ux = dx / len, uy = dy / len;
    const dIn = a.inHandle ? dist(a, a.inHandle) : Math.min(40, dist(a, prev) * 0.3);
    const dOut = a.outHandle ? dist(a, a.outHandle) : Math.min(40, dist(a, next) * 0.3);
    const avg = type === 'symmetric' || type === 'auto' ? (dIn + dOut) / 2 : null;
    return {
      ...a,
      type,
      inHandle: { x: a.x - ux * (avg ?? dIn), y: a.y - uy * (avg ?? dIn) },
      outHandle: { x: a.x + ux * (avg ?? dOut), y: a.y + uy * (avg ?? dOut) },
    };
  });
}

export function moveVertexHandle(anchors, idx, which, pos) {
  return anchors.map((a, i) => {
    if (i !== idx) return a;
    const updated = { ...a };
    if (which === 'in') {
      updated.inHandle = { ...pos };
      if ((a.type === 'smooth' || a.type === 'symmetric' || a.type === 'auto') && a.outHandle) {
        const dx = a.x - pos.x, dy = a.y - pos.y;
        const dIn = Math.hypot(dx, dy) || 1;
        const dOut = a.type === 'symmetric' ? dIn : dist(a, a.outHandle);
        updated.outHandle = { x: a.x + (dx / dIn) * dOut, y: a.y + (dy / dIn) * dOut };
      }
    } else {
      updated.outHandle = { ...pos };
      if ((a.type === 'smooth' || a.type === 'symmetric' || a.type === 'auto') && a.inHandle) {
        const dx = a.x - pos.x, dy = a.y - pos.y;
        const dOut = Math.hypot(dx, dy) || 1;
        const dIn = a.type === 'symmetric' ? dOut : dist(a, a.inHandle);
        updated.inHandle = { x: a.x + (dx / dOut) * dIn, y: a.y + (dy / dOut) * dIn };
      }
    }
    return updated;
  });
}

export function splitSegmentAt(anchors, segIndex, closed, t = 0.5) {
  const n = anchors.length;
  if (n < 2) return anchors;
  const nextIdx = (segIndex + 1) % n;
  if (!closed && segIndex >= n - 1) return anchors;
  const a = anchors[segIndex], b = anchors[nextIdx];
  const nextAnchors = anchors.map((pt) => ({
    ...pt,
    inHandle: pt.inHandle ? { ...pt.inHandle } : null,
    outHandle: pt.outHandle ? { ...pt.outHandle } : null,
  }));

  if (!a.outHandle && !b.inHandle) {
    const mid = lerpVec(a, b, t);
    nextAnchors.splice(segIndex + 1, 0, { id: createId('vtx'), x: mid.x, y: mid.y, inHandle: null, outHandle: null, type: 'corner' });
    return nextAnchors;
  }

  const p0 = { x: a.x, y: a.y };
  const p1 = a.outHandle || p0;
  const p3 = { x: b.x, y: b.y };
  const p2 = b.inHandle || p3;

  const q0 = lerpVec(p0, p1, t), q1 = lerpVec(p1, p2, t), q2 = lerpVec(p2, p3, t);
  const r0 = lerpVec(q0, q1, t), r1 = lerpVec(q1, q2, t), s = lerpVec(r0, r1, t);

  nextAnchors[segIndex].outHandle = q0;
  nextAnchors[nextIdx].inHandle = q2;
  nextAnchors.splice(segIndex + 1, 0, { id: createId('vtx'), x: s.x, y: s.y, inHandle: r0, outHandle: r1, type: 'smooth' });
  return nextAnchors;
}

export function toggleSegmentCurve(anchors, segIndex, closed) {
  const n = anchors.length;
  if (n < 2) return anchors;
  const nextIdx = (segIndex + 1) % n;
  if (!closed && segIndex >= n - 1) return anchors;
  const next = anchors.map((pt) => ({
    ...pt,
    inHandle: pt.inHandle ? { ...pt.inHandle } : null,
    outHandle: pt.outHandle ? { ...pt.outHandle } : null,
  }));
  const a = next[segIndex], b = next[nextIdx];
  if (a.outHandle || b.inHandle) {
    a.outHandle = null;
    b.inHandle = null;
  } else {
    a.outHandle = lerpVec(a, b, 0.33);
    b.inHandle = lerpVec(a, b, 0.67);
  }
  return next;
}

export function alignVertices(anchors, selectedIds, mode) {
  const sel = anchors.filter((a) => selectedIds.has(a.id));
  if (sel.length < 2) return anchors;
  const minX = Math.min(...sel.map((s) => s.x)), maxX = Math.max(...sel.map((s) => s.x));
  const minY = Math.min(...sel.map((s) => s.y)), maxY = Math.max(...sel.map((s) => s.y));
  const targetX = mode === 'left' ? minX : mode === 'right' ? maxX : (minX + maxX) / 2;
  const targetY = mode === 'top' ? minY : mode === 'bottom' ? maxY : (minY + maxY) / 2;

  return anchors.map((a) => {
    if (!selectedIds.has(a.id)) return a;
    const dx = mode === 'left' || mode === 'centerX' || mode === 'right' ? targetX - a.x : 0;
    const dy = mode === 'top' || mode === 'centerY' || mode === 'bottom' ? targetY - a.y : 0;
    return {
      ...a,
      x: a.x + dx,
      y: a.y + dy,
      inHandle: a.inHandle ? { x: a.inHandle.x + dx, y: a.inHandle.y + dy } : null,
      outHandle: a.outHandle ? { x: a.outHandle.x + dx, y: a.outHandle.y + dy } : null,
    };
  });
}

export function distributeVertices(anchors, selectedIds, axis) {
  const sel = anchors.filter((a) => selectedIds.has(a.id));
  if (sel.length < 3) return anchors;
  const sorted = [...sel].sort((a, b) => (axis === 'x' ? a.x - b.x : a.y - b.y));
  const first = sorted[0], last = sorted[sorted.length - 1];
  const span = axis === 'x' ? last.x - first.x : last.y - first.y;
  const targetById = new Map();
  sorted.forEach((v, idx) => {
    targetById.set(v.id, (axis === 'x' ? first.x : first.y) + (span * idx) / (sorted.length - 1));
  });
  return anchors.map((a) => {
    const t = targetById.get(a.id);
    if (t === undefined) return a;
    const dx = axis === 'x' ? t - a.x : 0;
    const dy = axis === 'y' ? t - a.y : 0;
    return {
      ...a,
      x: a.x + dx,
      y: a.y + dy,
      inHandle: a.inHandle ? { x: a.inHandle.x + dx, y: a.inHandle.y + dy } : null,
      outHandle: a.outHandle ? { x: a.outHandle.x + dx, y: a.outHandle.y + dy } : null,
    };
  });
}

export function roundCorners(anchors, closed, radius, selectedIds) {
  if (anchors.length < 3 || radius <= 0) return anchors;
  const result = [];
  const n = anchors.length;
  const k = 0.5522847498;
  for (let i = 0; i < n; i++) {
    const curr = anchors[i];
    const isEndpoint = !closed && (i === 0 || i === n - 1);
    const applyHere = !isEndpoint && (!selectedIds || selectedIds.size === 0 || selectedIds.has(curr.id));
    if (!applyHere) { result.push({ ...curr }); continue; }
    const prev = anchors[(i - 1 + n) % n];
    const next = anchors[(i + 1) % n];
    const d1 = dist(curr, prev), d2 = dist(curr, next);
    const r = Math.min(radius, d1 * 0.45, d2 * 0.45);
    if (r < 0.5) { result.push({ ...curr }); continue; }
    const pStart = { x: curr.x + ((prev.x - curr.x) / d1) * r, y: curr.y + ((prev.y - curr.y) / d1) * r };
    const pEnd = { x: curr.x + ((next.x - curr.x) / d2) * r, y: curr.y + ((next.y - curr.y) / d2) * r };
    result.push({ id: createId('vtx'), x: pStart.x, y: pStart.y, inHandle: null, outHandle: lerpVec(pStart, curr, k), type: 'corner' });
    result.push({ id: createId('vtx'), x: pEnd.x, y: pEnd.y, inHandle: lerpVec(pEnd, curr, k), outHandle: null, type: 'corner' });
  }
  return result;
}

function perpDist(pt, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  if (len === 0) return dist(pt, a);
  return Math.abs(dy * pt.x - dx * pt.y + b.x * a.y - b.y * a.x) / len;
}

export function simplifyAnchors(anchors, tolerance, closed) {
  if (anchors.length <= (closed ? 3 : 2)) return anchors;
  const rdp = (pts) => {
    if (pts.length <= 2) return pts;
    let maxD = 0, index = 0;
    for (let i = 1; i < pts.length - 1; i++) {
      const d = perpDist(pts[i], pts[0], pts[pts.length - 1]);
      if (d > maxD) { maxD = d; index = i; }
    }
    if (maxD > tolerance) {
      return [...rdp(pts.slice(0, index + 1)).slice(0, -1), ...rdp(pts.slice(index))];
    }
    return [pts[0], pts[pts.length - 1]];
  };
  if (closed) {
    const simplified = rdp([...anchors, anchors[0]]);
    simplified.pop();
    return simplified.length >= 3 ? simplified : anchors.slice(0, 3);
  }
  return rdp(anchors);
}

export function smoothAnchors(anchors, closed, intensity, preserveSelected) {
  const n = anchors.length;
  if (n < 3) return anchors;
  const factor = Math.min(1, Math.max(0, intensity / 100)) * 0.5;
  const relaxed = anchors.map((a, i) => {
    const isEndpoint = !closed && (i === 0 || i === n - 1);
    if (isEndpoint || (preserveSelected && preserveSelected.has(a.id))) return { ...a };
    const prev = anchors[(i - 1 + n) % n];
    const next = anchors[(i + 1) % n];
    return {
      ...a,
      x: a.x + ((prev.x + next.x) / 2 - a.x) * factor,
      y: a.y + ((prev.y + next.y) / 2 - a.y) * factor,
      type: 'smooth',
    };
  });
  return relaxed.map((a, i) => {
    const isEndpoint = !closed && (i === 0 || i === n - 1);
    if (isEndpoint || (preserveSelected && preserveSelected.has(a.id))) return a;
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
}

export function refineAnchors(anchors, closed, selectedIds) {
  const n = anchors.length;
  if (n < 2) return anchors;
  const out = [];
  const segCount = closed ? n : n - 1;
  for (let i = 0; i < segCount; i++) {
    const a = anchors[i], b = anchors[(i + 1) % n];
    const shouldSub = !selectedIds || selectedIds.size === 0 || selectedIds.has(a.id) || selectedIds.has(b.id);
    if (!shouldSub) { out.push({ ...a }); continue; }
    if (!a.outHandle && !b.inHandle) {
      out.push({ ...a });
      const mid = lerpVec(a, b, 0.5);
      out.push({ id: createId('vtx'), x: mid.x, y: mid.y, inHandle: null, outHandle: null, type: 'corner' });
    } else {
      const p0 = { x: a.x, y: a.y }, p1 = a.outHandle || p0, p3 = { x: b.x, y: b.y }, p2 = b.inHandle || p3;
      const q0 = lerpVec(p0, p1, 0.5), q1 = lerpVec(p1, p2, 0.5), q2 = lerpVec(p2, p3, 0.5);
      const r0 = lerpVec(q0, q1, 0.5), r1 = lerpVec(q1, q2, 0.5), s = lerpVec(r0, r1, 0.5);
      out.push({ ...a, outHandle: q0 });
      out.push({ id: createId('vtx'), x: s.x, y: s.y, inHandle: r0, outHandle: r1, type: 'smooth' });
    }
  }
  if (!closed) out.push({ ...anchors[n - 1] });
  return out;
}

export function reverseAnchors(anchors) {
  return [...anchors].reverse().map((a) => ({
    ...a,
    inHandle: a.outHandle ? { ...a.outHandle } : null,
    outHandle: a.inHandle ? { ...a.inHandle } : null,
  }));
}
