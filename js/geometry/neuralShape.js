import { evalCubicBezier, clamp } from './math.js';
import { getResolvedSubpaths, shapeToAnchors } from './pathParser.js';
import { applyAffineToPoint, buildObjectLocalMatrix, multiplyAffine } from './liquidGlassEngine.js';

export const NEURAL_MODEL_VERSION = 1;
export const NEURAL_STORAGE_KEY = 'vecstudio_neural_shape_model_v1';
export const FEATURE_COUNT = 22;
export const HIDDEN1_SIZE = 28;
export const HIDDEN2_SIZE = 18;
export const SAMPLE_POINTS = 64;

export const SHAPE_CLASSES = [
  { id: 'circle', label: 'Círculo', plural: 'Círculos', color: '#38BDF8' },
  { id: 'ellipse', label: 'Elipse', plural: 'Elipses', color: '#06B6D4' },
  { id: 'square', label: 'Quadrado', plural: 'Quadrados', color: '#A78BFA' },
  { id: 'rect', label: 'Retângulo', plural: 'Retângulos', color: '#818CF8' },
  { id: 'triangle', label: 'Triângulo', plural: 'Triângulos', color: '#F59E0B' },
  { id: 'diamond', label: 'Losango', plural: 'Losangos', color: '#FB923C' },
  { id: 'polygon', label: 'Polígono', plural: 'Polígonos', color: '#34D399' },
  { id: 'star', label: 'Estrela', plural: 'Estrelas', color: '#F472B6' },
  { id: 'line', label: 'Linha', plural: 'Linhas', color: '#94A3B8' },
  { id: 'curve', label: 'Curva / Livre', plural: 'Curvas / Livres', color: '#FBBF24' },
];

export const CLASS_BY_ID = new Map(SHAPE_CLASSES.map((c, idx) => [c.id, { ...c, index: idx }]));
const NUM_CLASSES = SHAPE_CLASSES.length;

// Deterministic PRNG (Mulberry32)
function createRng(seed = 20270102) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randRange(rng, min, max) {
  return min + (max - min) * rng();
}

function randNormal(rng) {
  const u1 = Math.max(1e-7, rng());
  const u2 = rng();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

function safeFinite(val, fallback = 0) {
  return Number.isFinite(val) ? val : fallback;
}

function rotateAndScalePoints(pts, angle, scaleX = 1, scaleY = 1, tx = 0, ty = 0) {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return pts.map((p) => {
    const sx = p.x * scaleX;
    const sy = p.y * scaleY;
    return {
      x: sx * cos - sy * sin + tx,
      y: sx * sin + sy * cos + ty,
    };
  });
}

// ============================================================================
// 1. Contour Resampling & Geometry Helpers
// ============================================================================

export function resampleContour(pts, closed, count = SAMPLE_POINTS) {
  if (!Array.isArray(pts) || pts.length === 0) return [];
  if (pts.length === 1) {
    return Array.from({ length: count }, () => ({ x: safeFinite(pts[0].x), y: safeFinite(pts[0].y) }));
  }

  const clean = [];
  for (let i = 0; i < pts.length; i++) {
    const p = { x: safeFinite(pts[i].x), y: safeFinite(pts[i].y) };
    const prev = clean[clean.length - 1];
    if (!prev || Math.hypot(p.x - prev.x, p.y - prev.y) > 1e-7) {
      clean.push(p);
    }
  }
  if (closed && clean.length > 2) {
    const first = clean[0];
    const last = clean[clean.length - 1];
    if (Math.hypot(first.x - last.x, first.y - last.y) <= 1e-7) {
      clean.pop();
    }
  }
  if (clean.length < 2) {
    return Array.from({ length: count }, () => ({ ...clean[0] }));
  }

  const segCount = closed ? clean.length : clean.length - 1;
  const cum = [0];
  let total = 0;
  for (let i = 0; i < segCount; i++) {
    const a = clean[i];
    const b = clean[(i + 1) % clean.length];
    total += Math.hypot(b.x - a.x, b.y - a.y);
    cum.push(total);
  }

  if (total < 1e-7) {
    return Array.from({ length: count }, () => ({ ...clean[0] }));
  }

  const out = [];
  const step = closed ? total / count : total / Math.max(1, count - 1);
  let segIdx = 0;
  for (let i = 0; i < count; i++) {
    const target = i === count - 1 && !closed ? total : i * step;
    while (segIdx < segCount - 1 && cum[segIdx + 1] < target) {
      segIdx++;
    }
    const d0 = cum[segIdx];
    const d1 = cum[segIdx + 1];
    const segLen = d1 - d0;
    const t = segLen > 1e-9 ? clamp((target - d0) / segLen, 0, 1) : 0;
    const a = clean[segIdx];
    const b = clean[(segIdx + 1) % clean.length];
    out.push({
      x: a.x + (b.x - a.x) * t,
      y: a.y + (b.y - a.y) * t,
    });
  }
  return out;
}

function polygonArea(pts) {
  const n = pts.length;
  if (n < 3) return 0;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    sum += a.x * b.y - b.x * a.y;
  }
  return Math.abs(sum) * 0.5;
}

function contourPerimeter(pts, closed) {
  const n = pts.length;
  if (n < 2) return 0;
  const count = closed ? n : n - 1;
  let total = 0;
  for (let i = 0; i < count; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    total += Math.hypot(b.x - a.x, b.y - a.y);
  }
  return total;
}

function convexHull(pts) {
  if (pts.length <= 2) return pts.slice();
  const sorted = pts
    .map((p) => ({ x: p.x, y: p.y }))
    .sort((a, b) => (a.x === b.x ? a.y - b.y : a.x - b.x));

  const cross = (o, a, b) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);

  const lower = [];
  for (const p of sorted) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) {
      lower.pop();
    }
    lower.push(p);
  }
  const upper = [];
  for (let i = sorted.length - 1; i >= 0; i--) {
    const p = sorted[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) {
      upper.pop();
    }
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

function computeObbStats(pts) {
  let bestArea = Infinity;
  let bestW = 1;
  let bestH = 1;
  for (let deg = 0; deg < 90; deg += 5) {
    const rad = (deg * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    let minU = Infinity;
    let maxU = -Infinity;
    let minV = Infinity;
    let maxV = -Infinity;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      const u = p.x * cos + p.y * sin;
      const v = -p.x * sin + p.y * cos;
      if (u < minU) minU = u;
      if (u > maxU) maxU = u;
      if (v < minV) minV = v;
      if (v > maxV) maxV = v;
    }
    const w = Math.max(0, maxU - minU);
    const h = Math.max(0, maxV - minV);
    const area = w * h;
    if (area < bestArea) {
      bestArea = area;
      bestW = w;
      bestH = h;
    }
  }
  const minSide = Math.min(bestW, bestH);
  const maxSide = Math.max(bestW, bestH);
  return {
    minSide,
    maxSide,
    area: Math.max(0, bestArea === Infinity ? 0 : bestArea),
    obbAspect: maxSide > 1e-7 ? clamp(minSide / maxSide, 0, 1) : 0,
  };
}

function smoothCircular(arr, passes = 2) {
  let cur = arr.slice();
  const n = cur.length;
  for (let p = 0; p < passes; p++) {
    const next = new Array(n);
    for (let i = 0; i < n; i++) {
      const prev = cur[(i - 1 + n) % n];
      const mid = cur[i];
      const nxt = cur[(i + 1) % n];
      next[i] = 0.25 * prev + 0.5 * mid + 0.25 * nxt;
    }
    cur = next;
  }
  return cur;
}

// ============================================================================
// 2. 22 Invariant Geometric Features Extractor
// ============================================================================

export function extractShapeFeatures(rawPts, closed) {
  const isClosed = Boolean(closed);
  const pts = resampleContour(rawPts, isClosed, SAMPLE_POINTS);
  const n = pts.length;
  if (n < 2) {
    return new Float32Array(FEATURE_COUNT);
  }

  let cx = 0;
  let cy = 0;
  for (let i = 0; i < n; i++) {
    cx += pts[i].x;
    cy += pts[i].y;
  }
  cx /= n;
  cy /= n;

  const perim = Math.max(1e-7, contourPerimeter(pts, isClosed));
  const area = isClosed ? polygonArea(pts) : 0;
  const obb = computeObbStats(pts);
  const hull = convexHull(pts);
  const hullArea = isClosed ? Math.max(1e-7, polygonArea(hull)) : 1;
  const hullPerim = contourPerimeter(hull, hull.length >= 3);

  const circularity = isClosed ? clamp((4 * Math.PI * area) / (perim * perim), 0, 1) : 0;
  const solidity = isClosed ? clamp(area / hullArea, 0, 1) : 0;
  const convexity = clamp(hullPerim / perim, 0, 1);
  const extent = isClosed && obb.area > 1e-7 ? clamp(area / obb.area, 0, 1) : 0;

  // Radial statistics normalized by maxR
  const radiiRaw = new Array(n);
  let maxR = 0;
  let minR = Infinity;
  for (let i = 0; i < n; i++) {
    const r = Math.hypot(pts[i].x - cx, pts[i].y - cy);
    radiiRaw[i] = r;
    if (r > maxR) maxR = r;
    if (r < minR) minR = r;
  }
  const safeMaxR = Math.max(1e-7, maxR);
  const radii = radiiRaw.map((r) => r / safeMaxR);
  let radialSum = 0;
  for (let i = 0; i < n; i++) radialSum += radii[i];
  const radialMean = radialSum / n;
  let varSum = 0;
  for (let i = 0; i < n; i++) {
    const d = radii[i] - radialMean;
    varSum += d * d;
  }
  const radialStd = Math.sqrt(varSum / n);
  const radialMinMax = clamp(minR / safeMaxR, 0, 1);
  const bboxFillRatio = isClosed ? clamp(area / (Math.PI * safeMaxR * safeMaxR), 0, 1) : 0;

  // Smoothed radial extrema (peaks & valleys)
  const peakRadii = [];
  let peaks = 0;
  let valleys = 0;
  if (isClosed) {
    const smoothed = smoothCircular(radii, 2);
    const minProm = 0.008;
    const isPeak = (i) => {
      const prev = smoothed[(i - 1 + n) % n];
      const cur = smoothed[i];
      const nxt = smoothed[(i + 1) % n];
      const prev2 = smoothed[(i - 2 + n) % n];
      const nxt2 = smoothed[(i + 2) % n];
      return cur >= prev && cur > nxt && (cur - Math.min(prev2, nxt2) >= minProm);
    };
    const isValley = (i) => {
      const prev = smoothed[(i - 1 + n) % n];
      const cur = smoothed[i];
      const nxt = smoothed[(i + 1) % n];
      const prev2 = smoothed[(i - 2 + n) % n];
      const nxt2 = smoothed[(i + 2) % n];
      return cur <= prev && cur < nxt && (Math.max(prev2, nxt2) - cur >= minProm);
    };
    // Avoid double-counting adjacent samples within 2 indices
    let lastPeakIdx = -10;
    let lastValleyIdx = -10;
    for (let i = 0; i < n; i++) {
      if (isPeak(i) && i - lastPeakIdx >= 3 && (n - i + lastPeakIdx >= 3 || lastPeakIdx < 0)) {
        peaks++;
        peakRadii.push(radii[i]);
        lastPeakIdx = i;
      }
      if (isValley(i) && i - lastValleyIdx >= 3 && (n - i + lastValleyIdx >= 3 || lastValleyIdx < 0)) {
        valleys++;
        lastValleyIdx = i;
      }
    }
  }

  let peakSpread = 0;
  if (peakRadii.length >= 2) {
    let pMin = Infinity;
    let pMax = -Infinity;
    for (let i = 0; i < peakRadii.length; i++) {
      if (peakRadii[i] < pMin) pMin = peakRadii[i];
      if (peakRadii[i] > pMax) pMax = peakRadii[i];
    }
    peakSpread = clamp((pMax - pMin) * 2.5, 0, 2.5);
  }

  // Turning angles
  const SHARP_RAD = (35 * Math.PI) / 180;
  const SMOOTH_RAD = (14 * Math.PI) / 180;
  let sharpCount = 0;
  let smoothCount = 0;
  let turnSum = 0;
  let turnTotal = 0;
  const startIdx = isClosed ? 0 : 1;
  const endIdx = isClosed ? n : n - 1;
  for (let i = startIdx; i < endIdx; i++) {
    const prev = pts[(i - 1 + n) % n];
    const cur = pts[i];
    const nxt = pts[(i + 1) % n];
    const v1x = cur.x - prev.x;
    const v1y = cur.y - prev.y;
    const v2x = nxt.x - cur.x;
    const v2y = nxt.y - cur.y;
    const l1 = Math.hypot(v1x, v1y);
    const l2 = Math.hypot(v2x, v2y);
    if (l1 < 1e-7 || l2 < 1e-7) continue;
    const dot = clamp((v1x * v2x + v1y * v2y) / (l1 * l2), -1, 1);
    const ang = Math.acos(dot);
    if (ang > SHARP_RAD) sharpCount++;
    if (ang < SMOOTH_RAD) smoothCount++;
    turnSum += ang;
    turnTotal++;
  }
  const sharpCornersNorm = clamp(sharpCount / 20, 0, 2);
  const turnSmoothFrac = turnTotal > 0 ? smoothCount / turnTotal : 1;
  const turnAbsMean = turnTotal > 0 ? turnSum / (turnTotal * Math.PI) : 0;

  const endDist = Math.hypot(pts[n - 1].x - pts[0].x, pts[n - 1].y - pts[0].y);
  const straightness = isClosed ? 0 : clamp(endDist / perim, 0, 1);
  const concavity = isClosed ? Math.max(0, radialMean - radialMinMax) : 0;

  // Radial DFT harmonic magnitudes k = 2, 3, 4, 5
  const dftDenom = Math.max(1e-7, n * Math.max(1e-5, radialMean));
  const harmonics = [0, 0, 0, 0];
  if (isClosed) {
    for (let hi = 0; hi < 4; hi++) {
      const k = hi + 2;
      let re = 0;
      let im = 0;
      for (let i = 0; i < n; i++) {
        const theta = (2 * Math.PI * k * i) / n;
        re += radii[i] * Math.cos(theta);
        im -= radii[i] * Math.sin(theta);
      }
      harmonics[hi] = clamp((Math.hypot(re, im) / dftDenom) * 2.5, 0, 2.5);
    }
  }

  const f = new Float32Array(FEATURE_COUNT);
  f[0] = isClosed ? 1 : 0;
  f[1] = obb.obbAspect;
  f[2] = circularity;
  f[3] = solidity;
  f[4] = convexity;
  f[5] = extent;
  f[6] = bboxFillRatio;
  f[7] = radialMean;
  f[8] = radialStd;
  f[9] = radialMinMax;
  f[10] = clamp(peaks / 12, 0, 2);
  f[11] = clamp(valleys / 12, 0, 2);
  f[12] = sharpCornersNorm;
  f[13] = turnSmoothFrac;
  f[14] = turnAbsMean;
  f[15] = straightness;
  f[16] = concavity;
  f[17] = peakSpread;
  f[18] = harmonics[0];
  f[19] = harmonics[1];
  f[20] = harmonics[2];
  f[21] = harmonics[3];

  for (let i = 0; i < FEATURE_COUNT; i++) {
    f[i] = safeFinite(f[i], 0);
  }
  return f;
}

// ============================================================================
// 3. Synthetic Dataset Generators (Deterministic & Geometrically Clean)
// ============================================================================

function sampleRoundedRectLocal(w, h, rxIn, ryIn, stepsPerCorner = 8) {
  const rx = clamp(rxIn || 0, 0, w / 2);
  const ry = clamp(ryIn || 0, 0, h / 2);
  if (rx <= 0.01 || ry <= 0.01) {
    return [
      { x: 0, y: 0 },
      { x: w, y: 0 },
      { x: w, y: h },
      { x: 0, y: h },
    ];
  }
  const pts = [];
  const corners = [
    { cx: w - rx, cy: ry, start: -Math.PI / 2, end: 0 },
    { cx: w - rx, cy: h - ry, start: 0, end: Math.PI / 2 },
    { cx: rx, cy: h - ry, start: Math.PI / 2, end: Math.PI },
    { cx: rx, cy: ry, start: Math.PI, end: (Math.PI * 3) / 2 },
  ];
  for (const c of corners) {
    for (let i = 0; i <= stepsPerCorner; i++) {
      const a = c.start + ((c.end - c.start) * i) / stepsPerCorner;
      pts.push({ x: c.cx + rx * Math.cos(a), y: c.cy + ry * Math.sin(a) });
    }
  }
  return pts;
}

function sampleEllipseLocal(cx, cy, rx, ry, count = SAMPLE_POINTS) {
  const pts = [];
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2;
    pts.push({ x: cx + rx * Math.cos(a), y: cy + ry * Math.sin(a) });
  }
  return pts;
}

function sampleRegularPolygonLocal(cx, cy, rx, ry, sides, startAngle = -Math.PI / 2) {
  const pts = [];
  for (let i = 0; i < sides; i++) {
    const a = startAngle + (i / sides) * Math.PI * 2;
    pts.push({ x: cx + rx * Math.cos(a), y: cy + ry * Math.sin(a) });
  }
  return pts;
}

function sampleStarLocal(cx, cy, outerR, innerR, points, startAngle = -Math.PI / 2) {
  const pts = [];
  const total = points * 2;
  for (let i = 0; i < total; i++) {
    const a = startAngle + (i / total) * Math.PI * 2;
    const r = i % 2 === 0 ? outerR : innerR;
    pts.push({ x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) });
  }
  return pts;
}

function addMildJitter(pts, amp, rng) {
  if (amp <= 0) return pts;
  return pts.map((p) => ({
    x: p.x + randRange(rng, -amp, amp),
    y: p.y + randRange(rng, -amp, amp),
  }));
}

function generateSyntheticSample(classId, rng) {
  const scale = randRange(rng, 40, 220);
  const angle = randRange(rng, 0, Math.PI * 2);

  if (classId === 'circle') {
    const aspect = randRange(rng, 0.93, 1.0);
    const pts = addMildJitter(
      sampleEllipseLocal(0, 0, scale, scale * aspect, SAMPLE_POINTS),
      scale * randRange(rng, 0, 0.008),
      rng
    );
    return { pts: rotateAndScalePoints(pts, angle), closed: true };
  }

  if (classId === 'ellipse') {
    const aspect = randRange(rng, 0.28, 0.78);
    const pts = addMildJitter(
      sampleEllipseLocal(0, 0, scale, scale * aspect, SAMPLE_POINTS),
      scale * randRange(rng, 0, 0.008),
      rng
    );
    return { pts: rotateAndScalePoints(pts, angle), closed: true };
  }

  if (classId === 'square') {
    const aspect = randRange(rng, 0.91, 1.0);
    const w = scale;
    const h = scale * aspect;
    const isRounded = rng() < 0.35;
    const r = isRounded ? randRange(rng, 0.04, 0.3) * Math.min(w, h) : 0;
    const base = sampleRoundedRectLocal(w, h, r, r, 8).map((p) => ({ x: p.x - w / 2, y: p.y - h / 2 }));
    const pts = addMildJitter(base, scale * randRange(rng, 0, 0.006), rng);
    return { pts: rotateAndScalePoints(pts, angle), closed: true };
  }

  if (classId === 'rect') {
    const aspect = randRange(rng, 0.2, 0.76);
    const w = scale;
    const h = scale * aspect;
    const isRounded = rng() < 0.35;
    const r = isRounded ? randRange(rng, 0.04, 0.28) * Math.min(w, h) : 0;
    const base = sampleRoundedRectLocal(w, h, r, r, 8).map((p) => ({ x: p.x - w / 2, y: p.y - h / 2 }));
    const pts = addMildJitter(base, scale * randRange(rng, 0, 0.006), rng);
    return { pts: rotateAndScalePoints(pts, angle), closed: true };
  }

  if (classId === 'triangle') {
    const kind = rng();
    let base;
    if (kind < 0.45) {
      // Equilateral / near-equilateral
      base = sampleRegularPolygonLocal(0, 0, scale, scale * randRange(rng, 0.92, 1.08), 3);
    } else if (kind < 0.8) {
      // Isosceles
      const w = scale * randRange(rng, 0.55, 1.45);
      const h = scale;
      base = [
        { x: 0, y: -h * 0.5 },
        { x: w * 0.5, y: h * 0.5 },
        { x: -w * 0.5, y: h * 0.5 },
      ];
    } else {
      // Scalene
      const w = scale;
      const h = scale * randRange(rng, 0.6, 1.15);
      base = [
        { x: randRange(rng, -0.35, 0.35) * w, y: -h * 0.5 },
        { x: w * 0.5, y: h * randRange(rng, 0.3, 0.55) },
        { x: -w * 0.5, y: h * randRange(rng, 0.3, 0.55) },
      ];
    }
    const pts = addMildJitter(base, scale * randRange(rng, 0, 0.006), rng);
    return { pts: rotateAndScalePoints(pts, angle), closed: true };
  }

  if (classId === 'diamond') {
    // True stretched rhombus (unequal diagonals → peakSpread clearly separates from square/rect!)
    const ratio = randRange(rng, 0.35, 0.82);
    const rx = scale;
    const ry = scale * ratio;
    const base = [
      { x: 0, y: -ry },
      { x: rx, y: 0 },
      { x: 0, y: ry },
      { x: -rx, y: 0 },
    ];
    const pts = addMildJitter(base, scale * randRange(rng, 0, 0.005), rng);
    return { pts: rotateAndScalePoints(pts, angle), closed: true };
  }

  if (classId === 'polygon') {
    const sideChoices = [5, 6, 7, 8];
    const sides = sideChoices[Math.floor(rng() * sideChoices.length)];
    const aspect = randRange(rng, 0.82, 1.0);
    const base = sampleRegularPolygonLocal(0, 0, scale, scale * aspect, sides);
    const pts = addMildJitter(base, scale * randRange(rng, 0, 0.006), rng);
    return { pts: rotateAndScalePoints(pts, angle), closed: true };
  }

  if (classId === 'star') {
    const ptChoices = [4, 5, 6, 7, 8];
    const sp = ptChoices[Math.floor(rng() * ptChoices.length)];
    const innerRatio = randRange(rng, 0.28, 0.58);
    const base = sampleStarLocal(0, 0, scale, scale * innerRatio, sp);
    const pts = addMildJitter(base, scale * randRange(rng, 0, 0.006), rng);
    return { pts: rotateAndScalePoints(pts, angle), closed: true };
  }

  if (classId === 'line') {
    // IMPORTANT: compute smooth bend offset as a constant OUTSIDE the point loop!
    // Never add independent per-point random jitter to straight lines.
    const len = scale * 1.4;
    const bendAmp = rng() < 0.65 ? 0 : randRange(rng, -0.025, 0.025) * len;
    const pts = [];
    for (let i = 0; i < SAMPLE_POINTS; i++) {
      const t = i / (SAMPLE_POINTS - 1);
      pts.push({
        x: (t - 0.5) * len,
        y: bendAmp * Math.sin(t * Math.PI),
      });
    }
    return { pts: rotateAndScalePoints(pts, angle), closed: false };
  }

  // 'curve' — open S-curves, arcs, wavy lines, plus some organic closed blobs
  const variant = rng();
  if (variant < 0.36) {
    // Open S-curve (cubic Bezier)
    const len = scale * 1.4;
    const amp = randRange(rng, 0.22, 0.65) * scale;
    const p0 = { x: -len * 0.5, y: 0 };
    const p1 = { x: -len * 0.16, y: -amp };
    const p2 = { x: len * 0.16, y: amp };
    const p3 = { x: len * 0.5, y: 0 };
    const pts = [];
    for (let i = 0; i < SAMPLE_POINTS; i++) {
      pts.push(evalCubicBezier(p0, p1, p2, p3, i / (SAMPLE_POINTS - 1)));
    }
    return { pts: rotateAndScalePoints(pts, angle), closed: false };
  }
  if (variant < 0.68) {
    // Open C-arc / U-curve
    const len = scale * 1.3;
    const bend = randRange(rng, 0.18, 0.68) * len * (rng() < 0.5 ? 1 : -1);
    const pts = [];
    for (let i = 0; i < SAMPLE_POINTS; i++) {
      const t = i / (SAMPLE_POINTS - 1);
      pts.push({
        x: (t - 0.5) * len,
        y: bend * Math.sin(t * Math.PI),
      });
    }
    return { pts: rotateAndScalePoints(pts, angle), closed: false };
  }
  if (variant < 0.86) {
    // Open multi-wave curve
    const len = scale * 1.5;
    const cycles = randRange(rng, 1.0, 2.5);
    const amp = randRange(rng, 0.16, 0.42) * scale;
    const phase = randRange(rng, 0, Math.PI * 2);
    const pts = [];
    for (let i = 0; i < SAMPLE_POINTS; i++) {
      const t = i / (SAMPLE_POINTS - 1);
      pts.push({
        x: (t - 0.5) * len,
        y: amp * Math.sin(t * cycles * Math.PI * 2 + phase),
      });
    }
    return { pts: rotateAndScalePoints(pts, angle), closed: false };
  }
  // Organic closed blob
  const pts = [];
  const a2 = randRange(rng, 0.1, 0.28);
  const a3 = randRange(rng, 0.12, 0.3);
  const a4 = randRange(rng, 0.08, 0.22);
  const p2 = randRange(rng, 0, Math.PI * 2);
  const p3 = randRange(rng, 0, Math.PI * 2);
  const p4 = randRange(rng, 0, Math.PI * 2);
  for (let i = 0; i < SAMPLE_POINTS; i++) {
    const t = (i / SAMPLE_POINTS) * Math.PI * 2;
    const r = scale * (1 + a2 * Math.sin(2 * t + p2) + a3 * Math.sin(3 * t + p3) + a4 * Math.sin(4 * t + p4));
    pts.push({ x: r * Math.cos(t), y: r * Math.sin(t) });
  }
  return { pts: rotateAndScalePoints(pts, angle), closed: true };
}

function buildSyntheticDataset(samplesPerClass = 80, seed = 20270102) {
  const rng = createRng(seed);
  const all = [];
  for (let ci = 0; ci < NUM_CLASSES; ci++) {
    const classId = SHAPE_CLASSES[ci].id;
    const clsSamples = [];
    for (let s = 0; s < samplesPerClass; s++) {
      const { pts, closed } = generateSyntheticSample(classId, rng);
      const features = extractShapeFeatures(pts, closed);
      clsSamples.push({ x: features, y: ci });
    }
    // Deterministic Fisher-Yates shuffle per class for stratified split
    for (let i = clsSamples.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [clsSamples[i], clsSamples[j]] = [clsSamples[j], clsSamples[i]];
    }
    all.push(clsSamples);
  }

  const train = [];
  const val = [];
  for (const clsSamples of all) {
    const split = Math.round(clsSamples.length * 0.82);
    for (let i = 0; i < clsSamples.length; i++) {
      if (i < split) train.push(clsSamples[i]);
      else val.push(clsSamples[i]);
    }
  }
  return { train, val, rng };
}

// ============================================================================
// 4. Client-side MLP (22 → 28 → 18 → 10) with Backpropagation
// ============================================================================

const LEAKY_ALPHA = 0.01;

function leakyRelu(v) {
  return v > 0 ? v : LEAKY_ALPHA * v;
}

function leakyReluGrad(v) {
  return v > 0 ? 1 : LEAKY_ALPHA;
}

function softmax(logits) {
  let maxVal = -Infinity;
  for (let i = 0; i < logits.length; i++) {
    if (logits[i] > maxVal) maxVal = logits[i];
  }
  const out = new Float64Array(logits.length);
  let sum = 0;
  for (let i = 0; i < logits.length; i++) {
    const e = Math.exp(clamp(logits[i] - maxVal, -50, 50));
    out[i] = e;
    sum += e;
  }
  const inv = sum > 0 ? 1 / sum : 1 / logits.length;
  for (let i = 0; i < logits.length; i++) out[i] *= inv;
  return out;
}

function initMatrixXavier(rows, cols, rng) {
  const std = Math.sqrt(2 / (rows + cols));
  const arr = new Float64Array(rows * cols);
  for (let i = 0; i < arr.length; i++) {
    arr[i] = randNormal(rng) * std;
  }
  return arr;
}

function standardizeFeatures(raw, mean, std) {
  const out = new Float64Array(FEATURE_COUNT);
  for (let i = 0; i < FEATURE_COUNT; i++) {
    const v = (safeFinite(raw[i], 0) - mean[i]) / Math.max(1e-4, std[i]);
    out[i] = clamp(safeFinite(v, 0), -6, 6);
  }
  return out;
}

function forwardPass(model, xStd) {
  const { W1, b1, W2, b2, W3, b3 } = model;
  const z1 = new Float64Array(HIDDEN1_SIZE);
  const h1 = new Float64Array(HIDDEN1_SIZE);
  for (let o = 0; o < HIDDEN1_SIZE; o++) {
    let s = b1[o];
    const row = o * FEATURE_COUNT;
    for (let i = 0; i < FEATURE_COUNT; i++) s += W1[row + i] * xStd[i];
    z1[o] = s;
    h1[o] = leakyRelu(s);
  }

  const z2 = new Float64Array(HIDDEN2_SIZE);
  const h2 = new Float64Array(HIDDEN2_SIZE);
  for (let o = 0; o < HIDDEN2_SIZE; o++) {
    let s = b2[o];
    const row = o * HIDDEN1_SIZE;
    for (let i = 0; i < HIDDEN1_SIZE; i++) s += W2[row + i] * h1[i];
    z2[o] = s;
    h2[o] = leakyRelu(s);
  }

  const z3 = new Float64Array(NUM_CLASSES);
  for (let o = 0; o < NUM_CLASSES; o++) {
    let s = b3[o];
    const row = o * HIDDEN2_SIZE;
    for (let i = 0; i < HIDDEN2_SIZE; i++) s += W3[row + i] * h2[i];
    z3[o] = s;
  }
  const probs = softmax(z3);
  return { xStd, z1, h1, z2, h2, z3, probs };
}

function trainNeuralModelInternal({
  samplesPerClass = 80,
  epochs = 55,
  batchSize = 16,
  lr = 0.03,
  momentum = 0.85,
  l2 = 0.0005,
  seed = 20270102,
} = {}) {
  const { train, val, rng } = buildSyntheticDataset(samplesPerClass, seed);

  // Mean / Std strictly from training set
  const mean = new Float64Array(FEATURE_COUNT);
  const std = new Float64Array(FEATURE_COUNT);
  for (const s of train) {
    for (let i = 0; i < FEATURE_COUNT; i++) mean[i] += safeFinite(s.x[i], 0);
  }
  for (let i = 0; i < FEATURE_COUNT; i++) mean[i] /= Math.max(1, train.length);
  for (const s of train) {
    for (let i = 0; i < FEATURE_COUNT; i++) {
      const d = safeFinite(s.x[i], 0) - mean[i];
      std[i] += d * d;
    }
  }
  for (let i = 0; i < FEATURE_COUNT; i++) {
    std[i] = Math.max(1e-4, Math.sqrt(std[i] / Math.max(1, train.length)));
  }

  const trainStd = train.map((s) => ({ x: standardizeFeatures(s.x, mean, std), y: s.y }));
  const valStd = val.map((s) => ({ x: standardizeFeatures(s.x, mean, std), y: s.y }));

  const W1 = initMatrixXavier(HIDDEN1_SIZE, FEATURE_COUNT, rng);
  const b1 = new Float64Array(HIDDEN1_SIZE);
  const W2 = initMatrixXavier(HIDDEN2_SIZE, HIDDEN1_SIZE, rng);
  const b2 = new Float64Array(HIDDEN2_SIZE);
  const W3 = initMatrixXavier(NUM_CLASSES, HIDDEN2_SIZE, rng);
  const b3 = new Float64Array(NUM_CLASSES);

  const vW1 = new Float64Array(W1.length);
  const vb1 = new Float64Array(b1.length);
  const vW2 = new Float64Array(W2.length);
  const vb2 = new Float64Array(b2.length);
  const vW3 = new Float64Array(W3.length);
  const vb3 = new Float64Array(b3.length);

  const gW1 = new Float64Array(W1.length);
  const gb1 = new Float64Array(b1.length);
  const gW2 = new Float64Array(W2.length);
  const gb2 = new Float64Array(b2.length);
  const gW3 = new Float64Array(W3.length);
  const gb3 = new Float64Array(b3.length);

  const model = { W1, b1, W2, b2, W3, b3, mean, std };
  const indices = trainStd.map((_, i) => i);

  for (let epoch = 0; epoch < epochs; epoch++) {
    // Shuffle train indices
    for (let i = indices.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [indices[i], indices[j]] = [indices[j], indices[i]];
    }
    const curLr = lr / (1 + epoch * 0.018);

    for (let start = 0; start < indices.length; start += batchSize) {
      const end = Math.min(indices.length, start + batchSize);
      const count = end - start;
      gW1.fill(0); gb1.fill(0);
      gW2.fill(0); gb2.fill(0);
      gW3.fill(0); gb3.fill(0);

      for (let bi = start; bi < end; bi++) {
        const sample = trainStd[indices[bi]];
        const { xStd, z1, h1, z2, h2, probs } = forwardPass(model, sample.x);

        const dz3 = new Float64Array(NUM_CLASSES);
        for (let k = 0; k < NUM_CLASSES; k++) {
          dz3[k] = probs[k] - (k === sample.y ? 1 : 0);
          gb3[k] += dz3[k];
          const row = k * HIDDEN2_SIZE;
          for (let j = 0; j < HIDDEN2_SIZE; j++) gW3[row + j] += dz3[k] * h2[j];
        }

        const dz2 = new Float64Array(HIDDEN2_SIZE);
        for (let j = 0; j < HIDDEN2_SIZE; j++) {
          let err = 0;
          for (let k = 0; k < NUM_CLASSES; k++) err += W3[k * HIDDEN2_SIZE + j] * dz3[k];
          dz2[j] = err * leakyReluGrad(z2[j]);
          gb2[j] += dz2[j];
          const row = j * HIDDEN1_SIZE;
          for (let i = 0; i < HIDDEN1_SIZE; i++) gW2[row + i] += dz2[j] * h1[i];
        }

        const dz1 = new Float64Array(HIDDEN1_SIZE);
        for (let i = 0; i < HIDDEN1_SIZE; i++) {
          let err = 0;
          for (let j = 0; j < HIDDEN2_SIZE; j++) err += W2[j * HIDDEN1_SIZE + i] * dz2[j];
          dz1[i] = err * leakyReluGrad(z1[i]);
          gb1[i] += dz1[i];
          const row = i * FEATURE_COUNT;
          for (let x = 0; x < FEATURE_COUNT; x++) gW1[row + x] += dz1[i] * xStd[x];
        }
      }

      const invBatch = 1 / Math.max(1, count);
      const applyLayer = (W, vW, gW) => {
        for (let i = 0; i < W.length; i++) {
          const grad = clamp(gW[i] * invBatch + l2 * W[i], -4, 4);
          vW[i] = momentum * vW[i] - curLr * grad;
          W[i] += vW[i];
        }
      };
      const applyBias = (b, vb, gb) => {
        for (let i = 0; i < b.length; i++) {
          const grad = clamp(gb[i] * invBatch, -4, 4);
          vb[i] = momentum * vb[i] - curLr * grad;
          b[i] += vb[i];
        }
      };
      applyLayer(W1, vW1, gW1);
      applyBias(b1, vb1, gb1);
      applyLayer(W2, vW2, gW2);
      applyBias(b2, vb2, gb2);
      applyLayer(W3, vW3, gW3);
      applyBias(b3, vb3, gb3);
    }
  }

  // Evaluate on validation set
  let correct = 0;
  let lossSum = 0;
  for (const s of valStd) {
    const { probs } = forwardPass(model, s.x);
    let bestIdx = 0;
    for (let k = 1; k < NUM_CLASSES; k++) {
      if (probs[k] > probs[bestIdx]) bestIdx = k;
    }
    if (bestIdx === s.y) correct++;
    lossSum += -Math.log(Math.max(1e-9, probs[s.y]));
  }
  const accuracy = valStd.length > 0 ? correct / valStd.length : 0;
  const loss = valStd.length > 0 ? lossSum / valStd.length : 0;

  return {
    version: NEURAL_MODEL_VERSION,
    weights: {
      W1: Array.from(W1),
      b1: Array.from(b1),
      W2: Array.from(W2),
      b2: Array.from(b2),
      W3: Array.from(W3),
      b3: Array.from(b3),
    },
    mean: Array.from(mean),
    std: Array.from(std),
    meta: {
      architecture: `${FEATURE_COUNT} → ${HIDDEN1_SIZE} → ${HIDDEN2_SIZE} → ${NUM_CLASSES}`,
      accuracy: safeFinite(accuracy, 0),
      loss: safeFinite(loss, 0),
      epochs,
      samples: train.length + val.length,
      trainSamples: train.length,
      valSamples: val.length,
      trainedAt: new Date().toISOString(),
    },
  };
}

// ============================================================================
// 5. Lazy In-Memory + localStorage Cache
// ============================================================================

let cachedModel = null;

function hydrateModel(raw) {
  if (
    !raw ||
    raw.version !== NEURAL_MODEL_VERSION ||
    !raw.weights ||
    !Array.isArray(raw.mean) ||
    !Array.isArray(raw.std) ||
    raw.mean.length !== FEATURE_COUNT ||
    raw.std.length !== FEATURE_COUNT ||
    raw.weights.W1?.length !== HIDDEN1_SIZE * FEATURE_COUNT ||
    raw.weights.W2?.length !== HIDDEN2_SIZE * HIDDEN1_SIZE ||
    raw.weights.W3?.length !== NUM_CLASSES * HIDDEN2_SIZE
  ) {
    return null;
  }
  return {
    version: raw.version,
    W1: Float64Array.from(raw.weights.W1),
    b1: Float64Array.from(raw.weights.b1),
    W2: Float64Array.from(raw.weights.W2),
    b2: Float64Array.from(raw.weights.b2),
    W3: Float64Array.from(raw.weights.W3),
    b3: Float64Array.from(raw.weights.b3),
    mean: Float64Array.from(raw.mean),
    std: Float64Array.from(raw.std),
    meta: { ...(raw.meta || {}) },
  };
}

function loadModelFromStorage() {
  try {
    if (typeof localStorage === 'undefined') return null;
    const rawStr = localStorage.getItem(NEURAL_STORAGE_KEY);
    if (!rawStr) return null;
    return hydrateModel(JSON.parse(rawStr));
  } catch {
    return null;
  }
}

function saveModelToStorage(serialized) {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(NEURAL_STORAGE_KEY, JSON.stringify(serialized));
  } catch {
    // Ignore storage quota errors
  }
}

export function ensureNeuralModel() {
  if (cachedModel) return cachedModel;
  const fromStorage = loadModelFromStorage();
  if (fromStorage) {
    cachedModel = fromStorage;
    return cachedModel;
  }
  const trained = trainNeuralModelInternal();
  saveModelToStorage(trained);
  cachedModel = hydrateModel(trained);
  return cachedModel;
}

export function retrainNeuralModel(options = {}) {
  const seed = options.seed ?? ((Date.now() & 0xffffffff) >>> 0);
  const trained = trainNeuralModelInternal({ ...options, seed });
  saveModelToStorage(trained);
  cachedModel = hydrateModel(trained);
  return cachedModel.meta;
}

export function getNeuralModelMeta() {
  const model = ensureNeuralModel();
  return { ...model.meta };
}

export function clearNeuralModelCache() {
  cachedModel = null;
}

// ============================================================================
// 6. Classification & Similarity Scoring
// ============================================================================

export function classifyContour(pts, closed) {
  const model = ensureNeuralModel();
  const features = extractShapeFeatures(pts, closed);
  const xStd = standardizeFeatures(features, model.mean, model.std);
  const { h2, probs } = forwardPass(model, xStd);

  const ranked = SHAPE_CLASSES.map((cls, idx) => ({
    classId: cls.id,
    label: cls.label,
    plural: cls.plural,
    color: cls.color,
    probability: safeFinite(probs[idx], 0),
  })).sort((a, b) => b.probability - a.probability);

  const best = ranked[0];
  return {
    classId: best.classId,
    label: best.label,
    plural: best.plural,
    color: best.color,
    confidence: best.probability,
    probs: Array.from(probs),
    top4: ranked.slice(0, 4),
    embedding: Array.from(h2),
    features: Array.from(features),
  };
}

function cosineSimilarity(a, b) {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    const va = a[i] || 0;
    const vb = b[i] || 0;
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }
  const denom = Math.sqrt(normA * normB);
  return denom > 1e-9 ? clamp(dot / denom, -1, 1) : 0;
}

// Higher weight on closed, obbAspect, circularity, radialPeaks, radialValleys
const FEATURE_WEIGHTS = [
  3.0, // 0: closed
  2.4, // 1: obbAspect
  2.2, // 2: circularity
  1.2, // 3: solidity
  1.0, // 4: convexity
  1.0, // 5: extent
  0.8, // 6: bboxFillRatio
  0.8, // 7: radialMean
  1.0, // 8: radialStd
  1.0, // 9: radialMinMax
  2.2, // 10: radialPeaks
  2.2, // 11: radialValleys
  1.2, // 12: sharpCornersNorm
  1.0, // 13: turnSmoothFrac
  1.0, // 14: turnAbsMean
  1.5, // 15: straightness
  1.0, // 16: concavity
  1.5, // 17: peakSpread
  1.0, // 18: harmonic k=2
  1.0, // 19: harmonic k=3
  1.0, // 20: harmonic k=4
  1.0, // 21: harmonic k=5
];

export function computeShapeSimilarity(a, b) {
  const embSim = Math.max(0, cosineSimilarity(a.embedding, b.embedding));
  const probSim = Math.max(0, cosineSimilarity(a.probs, b.probs));

  let weightedSq = 0;
  let wSum = 0;
  for (let i = 0; i < FEATURE_COUNT; i++) {
    const d = (a.features[i] || 0) - (b.features[i] || 0);
    const w = FEATURE_WEIGHTS[i] || 1;
    weightedSq += w * d * d;
    wSum += w;
  }
  const geomSim = Math.exp(-Math.sqrt(weightedSq / Math.max(1, wSum)) * 1.15);

  let score = 0.42 * embSim + 0.38 * probSim + 0.2 * geomSim;
  if (a.classId === b.classId) score += 0.05;
  else score -= 0.06;

  return Math.round(clamp(score * 100, 0, 100));
}

// ============================================================================
// 7. Universal Vector Object Contour Sampler + Recursive Group Traversal
// ============================================================================

function sampleSvgPathString(d, count = SAMPLE_POINTS) {
  const raw = String(d || '').trim();
  if (!raw) return { pts: [], closed: false };
  const isClosed = /[zZ]\s*$/.test(raw) || /[zZ]/.test(raw);
  if (typeof document !== 'undefined' && typeof document.createElementNS === 'function') {
    try {
      const pathEl = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      pathEl.setAttribute('d', raw);
      const totalLen = pathEl.getTotalLength();
      if (Number.isFinite(totalLen) && totalLen > 1e-4) {
        const pts = [];
        for (let i = 0; i < count; i++) {
          const t = isClosed ? i / count : i / Math.max(1, count - 1);
          const pt = pathEl.getPointAtLength(t * totalLen);
          pts.push({ x: pt.x, y: pt.y });
        }
        return { pts, closed: isClosed };
      }
    } catch {
      // Fallback below
    }
  }
  // Minimal fallback for Node.js (extract numeric M/L/C/Q endpoints)
  const nums = raw.match(/-?\d*\.?\d+(?:e[-+]?\d+)?/gi);
  const pts = [];
  if (nums && nums.length >= 2) {
    for (let i = 0; i + 1 < nums.length; i += 2) {
      pts.push({ x: Number(nums[i]), y: Number(nums[i + 1]) });
    }
  }
  return { pts, closed: isClosed };
}

function sampleAnchorsToPts(anchors, closed, stepsPerSeg = 12) {
  if (!Array.isArray(anchors) || anchors.length === 0) return [];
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

export function sampleObjectContour(obj) {
  if (!obj || obj.visible === false) return null;
  if (obj.kind === 'text' || obj.kind === 'group' || obj.kind === 'image' || obj.kind === 'video') {
    return null;
  }

  const tr = obj.transform || {};
  const w = Number(tr.width) || 0;
  const h = Number(tr.height) || 0;

  if (obj.kind === 'shape') {
    const kind = obj.shapeKind;
    if (kind === 'rect' || kind === 'roundedRect') {
      const rx = Number(obj.rx ?? obj.cornerRadius ?? 0) || 0;
      const ry = Number(obj.ry ?? obj.cornerRadius ?? rx) || 0;
      const pts = sampleRoundedRectLocal(w, h, rx, ry, 8);
      return { pts, closed: true };
    }
    if (kind === 'ellipse' || kind === 'circle') {
      const rx = Math.max(0.5, w / 2);
      const ry = Math.max(0.5, h / 2);
      return { pts: sampleEllipseLocal(w / 2, h / 2, rx, ry, SAMPLE_POINTS), closed: true };
    }
    if (kind === 'line') {
      const x1 = Number(obj.x1 ?? 0);
      const y1 = Number(obj.y1 ?? 0);
      const x2 = Number(obj.x2 ?? w);
      const y2 = Number(obj.y2 ?? h);
      const pts = [];
      for (let i = 0; i < SAMPLE_POINTS; i++) {
        const t = i / (SAMPLE_POINTS - 1);
        pts.push({ x: x1 + (x2 - x1) * t, y: y1 + (y2 - y1) * t });
      }
      return { pts, closed: false };
    }
    if (kind === 'star') {
      const points = Math.max(3, Math.round(obj.points || obj.sides || 5));
      const outerR = Math.max(0.5, Math.min(w, h) / 2);
      const innerR = outerR * clamp(Number(obj.innerRatio) || 0.45, 0.1, 0.92);
      return { pts: sampleStarLocal(w / 2, h / 2, outerR, innerR, points), closed: true };
    }
    if (kind === 'polygon') {
      if (Array.isArray(obj.points) && obj.points.length >= 3 && typeof obj.points[0] === 'object') {
        return { pts: obj.points.map((p) => ({ x: p.x, y: p.y })), closed: true };
      }
      const sides = Math.max(3, Math.round(obj.sides || 6));
      return { pts: sampleRegularPolygonLocal(w / 2, h / 2, w / 2, h / 2, sides), closed: true };
    }
    // Generic shape fallback via shapeToAnchors
    try {
      const res = shapeToAnchors(obj);
      const pts = sampleAnchorsToPts(res.anchors, res.closed, 12);
      if (pts.length >= 2) return { pts, closed: Boolean(res.closed) };
    } catch {
      return null;
    }
  }

  if (obj.kind === 'path') {
    const subs = getResolvedSubpaths(obj);
    if (subs.length > 0 && subs[0].anchors?.length >= 2) {
      const primary = subs[0];
      const pts = sampleAnchorsToPts(primary.anchors, primary.closed, 14);
      if (pts.length >= 2) return { pts, closed: Boolean(primary.closed) };
    }
    if (typeof obj.d === 'string' && obj.d.trim()) {
      const sampled = sampleSvgPathString(obj.d, SAMPLE_POINTS);
      if (sampled.pts.length >= 2) return sampled;
    }
  }

  return null;
}

function computePointsBounds(pts) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  if (!Number.isFinite(minX)) return { x: 0, y: 0, width: 0, height: 0, cx: 0, cy: 0 };
  return {
    x: minX,
    y: minY,
    width: maxX - minX,
    height: maxY - minY,
    cx: (minX + maxX) * 0.5,
    cy: (minY + maxY) * 0.5,
  };
}

export function collectDocumentContours(doc, { artboardId = null } = {}) {
  if (!doc || !doc.objects) return [];
  const results = [];
  const visited = new Set();
  const fallbackArtboardId = doc.artboards?.[0]?.id || null;

  const visit = (objId, offsetX, offsetY, parentMat, parentGroupId, inheritedArtboardId) => {
    if (!objId || visited.has(objId)) return;
    const obj = doc.objects[objId];
    if (!obj || obj.visible === false) return;
    visited.add(objId);

    const resolvedArtboardId = obj.artboardId || inheritedArtboardId || fallbackArtboardId || null;
    const worldMat = multiplyAffine(parentMat, buildObjectLocalMatrix(obj, offsetX, offsetY));
    if (obj.kind === 'group') {
      const gx = Number(obj.transform?.x) || 0;
      const gy = Number(obj.transform?.y) || 0;
      (obj.childIds || []).forEach((cid) => visit(cid, gx, gy, worldMat, obj.id, resolvedArtboardId));
      return;
    }

    if (artboardId && resolvedArtboardId !== artboardId) return;

    const sampled = sampleObjectContour(obj);
    if (!sampled || sampled.pts.length < 2) return;
    const worldPts = sampled.pts.map((p) => applyAffineToPoint(worldMat, p));
    const bounds = computePointsBounds(worldPts);
    if (bounds.width < 0.5 && bounds.height < 0.5) return;

    results.push({
      id: obj.id,
      name: obj.name || obj.shapeKind || 'Forma',
      kind: obj.kind,
      parentGroupId: parentGroupId || null,
      artboardId: resolvedArtboardId,
      pts: worldPts,
      closed: sampled.closed,
      bounds,
    });
  };

  if (Array.isArray(doc.layers) && doc.layers.length > 0) {
    doc.layers.forEach((layer) => {
      if (layer.visible === false) return;
      if (artboardId && layer.artboardId && layer.artboardId !== artboardId) return;
      const layerArtboardId = layer.artboardId || null;
      (layer.objectIds || []).forEach((oid) => visit(oid, 0, 0, [1, 0, 0, 1, 0, 0], null, layerArtboardId));
    });
  } else {
    Object.keys(doc.objects).forEach((oid) => {
      if (!doc.objects[oid]?.parentId) {
        visit(oid, 0, 0, [1, 0, 0, 1, 0, 0], null, null);
      }
    });
  }
  return results;
}

export function analyzeDocumentObject(doc, objId) {
  const entries = collectDocumentContours(doc);
  const found = entries.find((e) => e.id === objId);
  if (!found) return null;
  const cls = classifyContour(found.pts, found.closed);
  return { ...found, ...cls };
}

export function findSimilarShapes(doc, refId, { minSimilarity = 72, artboardId = null } = {}) {
  const entries = collectDocumentContours(doc, { artboardId });
  const allAnalyzed = entries.map((e) => ({
    ...e,
    ...classifyContour(e.pts, e.closed),
  }));
  let reference = allAnalyzed.find((a) => a.id === refId) || null;
  if (!reference && artboardId) {
    reference = analyzeDocumentObject(doc, refId);
  }
  if (!reference) {
    return { reference: null, matches: [], allAnalyzed, artboardId };
  }
  const threshold = clamp(Number(minSimilarity) || 72, 0, 100);
  const matches = allAnalyzed
    .filter((a) => a.id !== refId)
    .map((a) => ({
      ...a,
      similarity: computeShapeSimilarity(reference, a),
    }))
    .filter((a) => a.similarity >= threshold)
    .sort((x, y) => y.similarity - x.similarity);

  return { reference, matches, allAnalyzed, artboardId };
}

export function scanAllShapes(doc, { artboardId = null } = {}) {
  const entries = collectDocumentContours(doc, { artboardId });
  const items = entries.map((e) => ({
    ...e,
    ...classifyContour(e.pts, e.closed),
  }));
  const byClass = SHAPE_CLASSES.map((cls) => {
    const clsItems = items.filter((it) => it.classId === cls.id);
    return {
      ...cls,
      count: clsItems.length,
      ids: clsItems.map((it) => it.id),
    };
  });
  return {
    items,
    byClass,
    total: items.length,
    artboardId,
  };
}
