export function dist(a, b) {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

export function lerp(a, b, t) {
  return a + (b - a) * t;
}

export function lerpVec(a, b, t) {
  return { x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t) };
}

export function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

export function evalCubicBezier(p0, p1, p2, p3, t) {
  const mt = 1 - t;
  const mt2 = mt * mt;
  const t2 = t * t;
  return {
    x: mt2 * mt * p0.x + 3 * mt2 * t * p1.x + 3 * mt * t2 * p2.x + t2 * t * p3.x,
    y: mt2 * mt * p0.y + 3 * mt2 * t * p1.y + 3 * mt * t2 * p2.y + t2 * t * p3.y,
  };
}

export function samplePathPoints(anchors, closed, stepsPerSeg = 14) {
  if (!anchors || anchors.length === 0) return [];
  const pts = [];
  const count = closed ? anchors.length : anchors.length - 1;
  for (let i = 0; i < count; i++) {
    const a = anchors[i];
    const b = anchors[(i + 1) % anchors.length];
    if (!a.outHandle && !b.inHandle) {
      pts.push({ x: a.x, y: a.y });
    } else {
      const c1 = a.outHandle || { x: a.x, y: a.y };
      const c2 = b.inHandle || { x: b.x, y: b.y };
      for (let s = 0; s < stepsPerSeg; s++) {
        pts.push(evalCubicBezier(a, c1, c2, b, s / stepsPerSeg));
      }
    }
  }
  if (!closed && anchors.length > 0) {
    const last = anchors[anchors.length - 1];
    pts.push({ x: last.x, y: last.y });
  }
  return pts;
}

export function computePathStats(anchors, closed) {
  const pts = samplePathPoints(anchors, closed, 16);
  if (pts.length < 2) return { length: 0, area: 0, centroid: pts[0] || { x: 0, y: 0 } };

  let length = 0;
  for (let i = 0; i < pts.length - 1; i++) length += dist(pts[i], pts[i + 1]);
  if (closed && pts.length > 2) length += dist(pts[pts.length - 1], pts[0]);

  let area2 = 0, cx = 0, cy = 0;
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const p0 = pts[i];
    const p1 = pts[(i + 1) % n];
    const cross = p0.x * p1.y - p1.x * p0.y;
    area2 += cross;
    cx += (p0.x + p1.x) * cross;
    cy += (p0.y + p1.y) * cross;
  }
  const area = Math.abs(area2) * 0.5;
  if (Math.abs(area2) > 1e-6) {
    return { length, area, centroid: { x: cx / (3 * area2), y: cy / (3 * area2) } };
  }
  let avgX = 0, avgY = 0;
  pts.forEach((p) => { avgX += p.x; avgY += p.y; });
  return { length, area: 0, centroid: { x: avgX / n, y: avgY / n } };
}

export function getObjectBBox(obj) {
  const { x, y, width, height } = obj.transform;
  return { x, y, width, height, cx: x + width / 2, cy: y + height / 2, right: x + width, bottom: y + height };
}

export function getMultiSelectionBBox(objs) {
  if (!objs || objs.length === 0) return null;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const o of objs) {
    const b = getObjectBBox(o);
    minX = Math.min(minX, b.x);
    minY = Math.min(minY, b.y);
    maxX = Math.max(maxX, b.right);
    maxY = Math.max(maxY, b.bottom);
  }
  return {
    x: minX,
    y: minY,
    width: Math.max(1, maxX - minX),
    height: Math.max(1, maxY - minY),
    cx: (minX + maxX) / 2,
    cy: (minY + maxY) / 2,
    right: maxX,
    bottom: maxY,
  };
}

export function pointInPolygon(pt, polygon) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i].x, yi = polygon[i].y;
    const xj = polygon[j].x, yj = polygon[j].y;
    const intersect = yi > pt.y !== yj > pt.y && pt.x < ((xj - xi) * (pt.y - yi)) / (yj - yi + 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}
