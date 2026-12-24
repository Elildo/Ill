import { createId } from '../core/id.js';
import { createDefaultFill, createDefaultStroke, createPathObject } from '../core/objectManager.js';
import { dist } from './math.js';
import { normalizePathObjectWorld } from './nodeEngine.js';

function rgbDist2(a, b) {
  const dr = a[0] - b[0];
  const dg = a[1] - b[1];
  const db = a[2] - b[2];
  return dr * dr + dg * dg + db * db;
}

function rgbToHex(r, g, b) {
  return `#${[r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')}`.toUpperCase();
}

/**
 * Simple fast K-means color quantization over RGBA ImageData.
 */
function quantizePixels(data, width, height, numColors = 4) {
  const k = Math.max(2, Math.min(16, Math.round(numColors)));
  const total = width * height;
  const samples = [];
  const stride = Math.max(1, Math.floor(total / 2500));

  for (let i = 0; i < total; i += stride) {
    const off = i * 4;
    if (data[off + 3] < 128) continue;
    samples.push([data[off], data[off + 1], data[off + 2]]);
  }
  if (samples.length === 0) return { palette: [[0, 0, 0]], labels: new Int16Array(total).fill(-1) };

  // Seed centroids evenly across samples
  const centroids = [];
  for (let c = 0; c < k; c++) {
    const idx = Math.floor((c / k) * samples.length);
    centroids.push(samples[idx].slice());
  }

  for (let iter = 0; iter < 6; iter++) {
    const sums = Array.from({ length: k }, () => [0, 0, 0, 0]);
    for (let s = 0; s < samples.length; s++) {
      const px = samples[s];
      let best = 0;
      let bestD = Infinity;
      for (let c = 0; c < k; c++) {
        const d = rgbDist2(px, centroids[c]);
        if (d < bestD) { bestD = d; best = c; }
      }
      sums[best][0] += px[0];
      sums[best][1] += px[1];
      sums[best][2] += px[2];
      sums[best][3] += 1;
    }
    for (let c = 0; c < k; c++) {
      if (sums[c][3] > 0) {
        centroids[c][0] = sums[c][0] / sums[c][3];
        centroids[c][1] = sums[c][1] / sums[c][3];
        centroids[c][2] = sums[c][2] / sums[c][3];
      }
    }
  }

  const labels = new Int16Array(total).fill(-1);
  for (let i = 0; i < total; i++) {
    const off = i * 4;
    if (data[off + 3] < 128) continue;
    const px = [data[off], data[off + 1], data[off + 2]];
    let best = 0;
    let bestD = Infinity;
    for (let c = 0; c < k; c++) {
      const d = rgbDist2(px, centroids[c]);
      if (d < bestD) { bestD = d; best = c; }
    }
    labels[i] = best;
  }
  return { palette: centroids, labels };
}

function pointSegDist(p, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  if (len2 < 1e-6) return dist(p, a);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return Math.hypot(p.x - (a.x + dx * t), p.y - (a.y + dy * t));
}

function rdpSimplify(pts, tol) {
  if (!pts || pts.length <= 3 || tol <= 0) return pts;
  let maxD = 0;
  let idx = 0;
  const a = pts[0];
  const b = pts[pts.length - 1];
  for (let i = 1; i < pts.length - 1; i++) {
    const d = pointSegDist(pts[i], a, b);
    if (d > maxD) { maxD = d; idx = i; }
  }
  if (maxD > tol) {
    const left = rdpSimplify(pts.slice(0, idx + 1), tol);
    const right = rdpSimplify(pts.slice(idx), tol);
    return left.slice(0, -1).concat(right);
  }
  return [a, b];
}

function fitClosedAnchors(pts, smoothness = 0.5) {
  const n = pts.length;
  if (n < 3) return [];
  const k = Math.max(0, Math.min(0.45, Number(smoothness) * 0.35));
  return pts.map((p, i) => {
    const prev = pts[(i - 1 + n) % n];
    const next = pts[(i + 1) % n];
    const dx = next.x - prev.x;
    const dy = next.y - prev.y;
    const len = Math.hypot(dx, dy);
    if (k < 0.02 || len < 1e-3) {
      return { id: createId('vtx'), x: p.x, y: p.y, inHandle: null, outHandle: null, type: 'corner' };
    }
    const ux = dx / len;
    const uy = dy / len;
    const d1 = dist(p, prev) * k;
    const d2 = dist(p, next) * k;
    return {
      id: createId('vtx'),
      x: p.x,
      y: p.y,
      inHandle: { x: p.x - ux * d1, y: p.y - uy * d1 },
      outHandle: { x: p.x + ux * d2, y: p.y + uy * d2 },
      type: 'smooth',
    };
  });
}

function polygonAreaAbs(pts) {
  let sum = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return Math.abs(sum) * 0.5;
}

/**
 * Extracts boundary loops for a binary mask using directed grid edge stitching.
 * Robust, clean, and handles multi-color logos smoothly.
 */
function traceMaskContours(labels, width, height, targetLabel) {
  const at = (x, y) => (x >= 0 && y >= 0 && x < width && y < height && labels[y * width + x] === targetLabel ? 1 : 0);
  const edgeMap = new Map();
  const key = (x, y) => `${x},${y}`;
  const addEdge = (x1, y1, x2, y2) => {
    const k = key(x1, y1);
    if (!edgeMap.has(k)) edgeMap.set(k, []);
    edgeMap.get(k).push({ x: x2, y: y2 });
  };

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!at(x, y)) continue;
      if (!at(x, y - 1)) addEdge(x, y, x + 1, y);       // top
      if (!at(x + 1, y)) addEdge(x + 1, y, x + 1, y + 1); // right
      if (!at(x, y + 1)) addEdge(x + 1, y + 1, x, y + 1); // bottom
      if (!at(x - 1, y)) addEdge(x, y + 1, x, y);       // left
    }
  }

  const loops = [];
  for (const [startKey, nexts] of edgeMap.entries()) {
    while (nexts.length > 0) {
      const [sx, sy] = startKey.split(',').map(Number);
      const loop = [{ x: sx, y: sy }];
      let cur = nexts.pop();
      let safety = 0;
      while ((cur.x !== sx || cur.y !== sy) && safety < width * height * 2) {
        safety += 1;
        loop.push(cur);
        const ck = key(cur.x, cur.y);
        const list = edgeMap.get(ck);
        if (!list || list.length === 0) break;
        cur = list.pop();
      }
      if (loop.length >= 4) loops.push(loop);
    }
  }
  return loops;
}

/**
 * Vectorizes an ImageData raster buffer into editable vector path objects.
 */
export function traceImageDataToPaths(imageData, {
  colors = 4,
  smoothness = 0.65,
  minArea = 24,
  simplifyTolerance = 1.2,
  targetWidth = null,
  targetHeight = null,
  ignoreWhiteBackground = true,
} = {}) {
  const { data, width, height } = imageData;
  const { palette, labels } = quantizePixels(data, width, height, colors);

  const scaleX = targetWidth ? targetWidth / width : 1;
  const scaleY = targetHeight ? targetHeight / height : 1;
  const objects = [];

  for (let labelIdx = 0; labelIdx < palette.length; labelIdx++) {
    const [r, g, b] = palette[labelIdx];
    const hex = rgbToHex(r, g, b);
    if (ignoreWhiteBackground && r > 244 && g > 244 && b > 244) continue;

    const loops = traceMaskContours(labels, width, height, labelIdx);
    const validSubs = [];
    for (const rawLoop of loops) {
      const area = polygonAreaAbs(rawLoop);
      if (area < minArea) continue;
      const simplified = rdpSimplify(rawLoop, simplifyTolerance);
      if (simplified.length < 3) continue;
      const scaled = simplified.map((p) => ({ x: p.x * scaleX, y: p.y * scaleY }));
      const anchors = fitClosedAnchors(scaled, smoothness);
      if (anchors.length >= 3) {
        validSubs.push({ id: createId('sub'), closed: true, anchors });
      }
    }

    if (validSubs.length === 0) continue;
    const obj = createPathObject(validSubs[0].anchors, true, 'ab_1', 'layer_1', `Vetor ${hex}`);
    obj.fill = { ...createDefaultFill('solid'), color: hex, opacity: 1 };
    obj.stroke = { ...createDefaultStroke(), width: 0 };
    if (validSubs.length > 1) obj.subpaths = validSubs;
    objects.push(normalizePathObjectWorld(obj));
  }

  return {
    ok: objects.length > 0,
    objects,
    palette: palette.map(([r, g, b]) => rgbToHex(r, g, b)),
  };
}
