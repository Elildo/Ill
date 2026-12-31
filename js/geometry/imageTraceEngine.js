import { createId } from '../core/id.js';
import { createDefaultFill, createDefaultStroke, createPathObject } from '../core/objectManager.js';
import { normalizePathObjectWorld } from './nodeEngine.js';
import { anchorsToSvgPath } from './pathParser.js';

export const IMAGE_TRACE_PRESETS = [
  {
    id: 'logo-color',
    label: 'Logo Cores',
    description: '6 cores, cantos nítidos e remoção de fundo',
    options: {
      mode: 'color',
      colors: 6,
      smoothness: 0.55,
      cornerThresholdDeg: 52,
      minArea: 18,
      simplifyTolerance: 0.9,
      preBlur: 1,
      despeckle: true,
      backgroundMode: 'auto',
      whiteThreshold: 238,
      outputMode: 'filled',
      gapFill: true,
      maxDim: 360,
    },
  },
  {
    id: 'logo-bw',
    label: 'Logo P&B',
    description: 'Silhueta nítida em preto e branco (Otsu)',
    options: {
      mode: 'bw',
      colors: 2,
      autoThreshold: true,
      threshold: 128,
      invert: false,
      smoothness: 0.5,
      cornerThresholdDeg: 50,
      minArea: 14,
      simplifyTolerance: 0.85,
      preBlur: 1,
      despeckle: true,
      backgroundMode: 'white',
      whiteThreshold: 240,
      outputMode: 'filled',
      gapFill: false,
      maxDim: 400,
    },
  },
  {
    id: 'low-fidelity',
    label: 'Baixa Fidelidade',
    description: 'Poucas formas suaves e limpas (estilo ícone)',
    options: {
      mode: 'color',
      colors: 4,
      smoothness: 0.8,
      cornerThresholdDeg: 68,
      minArea: 42,
      simplifyTolerance: 1.6,
      preBlur: 1,
      despeckle: true,
      backgroundMode: 'white',
      whiteThreshold: 238,
      outputMode: 'filled',
      gapFill: true,
      maxDim: 260,
    },
  },
  {
    id: 'high-fidelity',
    label: 'Alta Fidelidade',
    description: 'Até 14 cores e alto detalhe para ilustrações',
    options: {
      mode: 'color',
      colors: 14,
      smoothness: 0.5,
      cornerThresholdDeg: 45,
      minArea: 8,
      simplifyTolerance: 0.65,
      preBlur: 0,
      despeckle: true,
      backgroundMode: 'none',
      whiteThreshold: 245,
      outputMode: 'filled',
      gapFill: true,
      maxDim: 480,
    },
  },
  {
    id: 'grayscale',
    label: 'Tons de Cinza',
    description: '6 níveis de luminância equilibrados',
    options: {
      mode: 'grayscale',
      colors: 6,
      smoothness: 0.6,
      cornerThresholdDeg: 55,
      minArea: 18,
      simplifyTolerance: 1.0,
      preBlur: 1,
      despeckle: true,
      backgroundMode: 'white',
      whiteThreshold: 240,
      outputMode: 'filled',
      gapFill: true,
      maxDim: 340,
    },
  },
  {
    id: 'line-art',
    label: 'Contorno',
    description: 'Apenas traçados vetoriais (wireframe/line art)',
    options: {
      mode: 'bw',
      colors: 2,
      autoThreshold: true,
      threshold: 128,
      invert: false,
      smoothness: 0.65,
      cornerThresholdDeg: 52,
      minArea: 12,
      simplifyTolerance: 0.85,
      preBlur: 1,
      despeckle: true,
      backgroundMode: 'white',
      whiteThreshold: 240,
      outputMode: 'stroked',
      strokeWidth: 1.5,
      gapFill: false,
      maxDim: 380,
    },
  },
];

function clampByte(v) {
  return v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
}

function rgbToHex(r, g, b) {
  return `#${[r, g, b].map((v) => clampByte(v).toString(16).padStart(2, '0')).join('')}`.toUpperCase();
}

function perceptualDist2(r1, g1, b1, r2, g2, b2) {
  const rMean = (r1 + r2) * 0.5;
  const dr = r1 - r2;
  const dg = g1 - g2;
  const db = b1 - b2;
  return (2 + rMean / 256) * dr * dr + 4 * dg * dg + (2 + (255 - rMean) / 256) * db * db;
}

function luminance(r, g, b) {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function isNearWhite(r, g, b, threshold = 240) {
  const lum = luminance(r, g, b);
  const maxC = Math.max(r, g, b);
  const minC = Math.min(r, g, b);
  const chroma = maxC - minC;
  return lum >= threshold && chroma <= 28;
}

function makeSeededRng(seed = 1337) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/**
 * Alpha-weighted separable 3x3 box blur to tame JPEG ringing and anti-aliasing fringes.
 */
function preprocessPixels(src, width, height, passes = 0) {
  const count = Math.max(0, Math.min(3, Math.round(passes)));
  if (count === 0) return src;

  let cur = new Uint8ClampedArray(src);
  let tmp = new Uint8ClampedArray(src.length);

  for (let p = 0; p < count; p++) {
    // Horizontal pass
    for (let y = 0; y < height; y++) {
      const row = y * width;
      for (let x = 0; x < width; x++) {
        let wr = 0;
        let wg = 0;
        let wb = 0;
        let wa = 0;
        let wSum = 0;
        for (let dx = -1; dx <= 1; dx++) {
          const nx = Math.max(0, Math.min(width - 1, x + dx));
          const off = (row + nx) * 4;
          const a = cur[off + 3];
          const w = dx === 0 ? 2 : 1;
          wa += a * w;
          wSum += w;
          if (a > 0) {
            const cw = w * (a / 255);
            wr += cur[off] * cw;
            wg += cur[off + 1] * cw;
            wb += cur[off + 2] * cw;
          }
        }
        const outOff = (row + x) * 4;
        const avgA = wa / wSum;
        tmp[outOff + 3] = Math.round(avgA);
        if (avgA > 0) {
          const norm = avgA / 255 * wSum;
          tmp[outOff] = Math.round(wr / norm);
          tmp[outOff + 1] = Math.round(wg / norm);
          tmp[outOff + 2] = Math.round(wb / norm);
        } else {
          tmp[outOff] = 0;
          tmp[outOff + 1] = 0;
          tmp[outOff + 2] = 0;
        }
      }
    }
    // Vertical pass
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        let wr = 0;
        let wg = 0;
        let wb = 0;
        let wa = 0;
        let wSum = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const ny = Math.max(0, Math.min(height - 1, y + dy));
          const off = (ny * width + x) * 4;
          const a = tmp[off + 3];
          const w = dy === 0 ? 2 : 1;
          wa += a * w;
          wSum += w;
          if (a > 0) {
            const cw = w * (a / 255);
            wr += tmp[off] * cw;
            wg += tmp[off + 1] * cw;
            wb += tmp[off + 2] * cw;
          }
        }
        const outOff = (y * width + x) * 4;
        const avgA = wa / wSum;
        cur[outOff + 3] = Math.round(avgA);
        if (avgA > 0) {
          const norm = avgA / 255 * wSum;
          cur[outOff] = Math.round(wr / norm);
          cur[outOff + 1] = Math.round(wg / norm);
          cur[outOff + 2] = Math.round(wb / norm);
        } else {
          cur[outOff] = 0;
          cur[outOff + 1] = 0;
          cur[outOff + 2] = 0;
        }
      }
    }
  }
  return cur;
}

/**
 * Computes optimal global luminance threshold using Otsu's between-class variance method.
 */
export function computeOtsuThreshold(data, width, height) {
  const hist = new Uint32Array(256);
  let total = 0;
  for (let i = 0; i < width * height; i++) {
    const off = i * 4;
    if (data[off + 3] < 128) continue;
    const lum = Math.max(0, Math.min(255, Math.round(luminance(data[off], data[off + 1], data[off + 2]))));
    hist[lum] += 1;
    total += 1;
  }
  if (total === 0) return 128;

  let sumAll = 0;
  for (let t = 0; t < 256; t++) sumAll += t * hist[t];

  let sumB = 0;
  let wB = 0;
  let maxVar = -1;
  let threshold = 128;

  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (wB === 0) continue;
    const wF = total - wB;
    if (wF === 0) break;
    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (sumAll - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > maxVar) {
      maxVar = between;
      threshold = t;
    }
  }
  return threshold;
}

/**
 * Samples border pixels to detect a dominant opaque background color (e.g. white, cream, dark).
 */
function detectBorderBackgroundRgb(data, width, height) {
  const borderSamples = [];
  const step = Math.max(1, Math.floor(Math.max(width, height) / 64));
  const pushPx = (x, y) => {
    const off = (y * width + x) * 4;
    if (data[off + 3] < 180) return;
    borderSamples.push([data[off], data[off + 1], data[off + 2]]);
  };
  for (let x = 0; x < width; x += step) {
    pushPx(x, 0);
    pushPx(x, height - 1);
  }
  for (let y = 0; y < height; y += step) {
    pushPx(0, y);
    pushPx(width - 1, y);
  }
  if (borderSamples.length < 4) return null;

  // Cluster by coarse 16-level buckets to find the mode border color
  const buckets = new Map();
  for (const [r, g, b] of borderSamples) {
    const k = `${r >> 4}_${g >> 4}_${b >> 4}`;
    let entry = buckets.get(k);
    if (!entry) {
      entry = { count: 0, sr: 0, sg: 0, sb: 0 };
      buckets.set(k, entry);
    }
    entry.count += 1;
    entry.sr += r;
    entry.sg += g;
    entry.sb += b;
  }

  let best = null;
  for (const entry of buckets.values()) {
    if (!best || entry.count > best.count) best = entry;
  }
  if (!best || best.count < borderSamples.length * 0.45) return null;
  return [
    Math.round(best.sr / best.count),
    Math.round(best.sg / best.count),
    Math.round(best.sb / best.count),
  ];
}

/**
 * Deterministic K-means++ color quantization with perceptual redmean distance.
 */
function quantizeColorPixels(data, width, height, numColors = 6) {
  const k = Math.max(2, Math.min(24, Math.round(numColors)));
  const total = width * height;
  const maxSamples = 6000;
  const stride = Math.max(1, Math.floor(total / maxSamples));
  const samples = [];

  for (let i = 0; i < total; i += stride) {
    const off = i * 4;
    if (data[off + 3] < 128) continue;
    samples.push([data[off], data[off + 1], data[off + 2]]);
  }
  if (samples.length === 0) {
    return { palette: [[0, 0, 0]], labels: new Int16Array(total).fill(-1) };
  }

  // K-means++ seeding for crisp accent color separation
  const rng = makeSeededRng(width * 73856093 ^ height * 19349663 ^ k * 83492791);
  const centroids = [];
  centroids.push(samples[Math.floor(rng() * samples.length)].slice());

  const minDists = new Float64Array(samples.length);
  while (centroids.length < k && centroids.length < samples.length) {
    let totalWeight = 0;
    const last = centroids[centroids.length - 1];
    for (let s = 0; s < samples.length; s++) {
      const px = samples[s];
      const d = perceptualDist2(px[0], px[1], px[2], last[0], last[1], last[2]);
      if (centroids.length === 1 || d < minDists[s]) minDists[s] = d;
      totalWeight += minDists[s];
    }
    if (totalWeight <= 1e-6) break;
    let pick = rng() * totalWeight;
    let chosenIdx = samples.length - 1;
    for (let s = 0; s < samples.length; s++) {
      pick -= minDists[s];
      if (pick <= 0) {
        chosenIdx = s;
        break;
      }
    }
    centroids.push(samples[chosenIdx].slice());
  }

  const realK = centroids.length;
  const maxIter = 12;
  for (let iter = 0; iter < maxIter; iter++) {
    const sums = Array.from({ length: realK }, () => [0, 0, 0, 0]);
    for (let s = 0; s < samples.length; s++) {
      const px = samples[s];
      let best = 0;
      let bestD = Infinity;
      for (let c = 0; c < realK; c++) {
        const d = perceptualDist2(px[0], px[1], px[2], centroids[c][0], centroids[c][1], centroids[c][2]);
        if (d < bestD) { bestD = d; best = c; }
      }
      sums[best][0] += px[0];
      sums[best][1] += px[1];
      sums[best][2] += px[2];
      sums[best][3] += 1;
    }

    let maxShift = 0;
    for (let c = 0; c < realK; c++) {
      if (sums[c][3] > 0) {
        const nr = sums[c][0] / sums[c][3];
        const ng = sums[c][1] / sums[c][3];
        const nb = sums[c][2] / sums[c][3];
        const shift = perceptualDist2(nr, ng, nb, centroids[c][0], centroids[c][1], centroids[c][2]);
        if (shift > maxShift) maxShift = shift;
        centroids[c][0] = nr;
        centroids[c][1] = ng;
        centroids[c][2] = nb;
      }
    }
    if (maxShift < 1.5) break;
  }

  // Assign every opaque pixel to its closest perceptual centroid
  const labels = new Int16Array(total).fill(-1);
  const counts = new Uint32Array(realK);
  for (let i = 0; i < total; i++) {
    const off = i * 4;
    if (data[off + 3] < 128) continue;
    const r = data[off];
    const g = data[off + 1];
    const b = data[off + 2];
    let best = 0;
    let bestD = Infinity;
    for (let c = 0; c < realK; c++) {
      const d = perceptualDist2(r, g, b, centroids[c][0], centroids[c][1], centroids[c][2]);
      if (d < bestD) { bestD = d; best = c; }
    }
    labels[i] = best;
    counts[best] += 1;
  }

  // Keep only non-empty clusters and remap cleanly
  const palette = [];
  const remap = new Int16Array(realK).fill(-1);
  for (let c = 0; c < realK; c++) {
    if (counts[c] > 0) {
      remap[c] = palette.length;
      palette.push([Math.round(centroids[c][0]), Math.round(centroids[c][1]), Math.round(centroids[c][2])]);
    }
  }
  if (palette.length === 0) {
    return { palette: [[0, 0, 0]], labels: new Int16Array(total).fill(-1) };
  }
  for (let i = 0; i < total; i++) {
    if (labels[i] >= 0) labels[i] = remap[labels[i]];
  }
  return { palette, labels };
}

/**
 * Grayscale quantization with 2..16 balanced levels.
 */
function quantizeGrayscalePixels(data, width, height, numLevels = 6) {
  const levels = Math.max(2, Math.min(16, Math.round(numLevels)));
  const total = width * height;
  let minL = 255;
  let maxL = 0;
  for (let i = 0; i < total; i++) {
    const off = i * 4;
    if (data[off + 3] < 128) continue;
    const lum = luminance(data[off], data[off + 1], data[off + 2]);
    if (lum < minL) minL = lum;
    if (lum > maxL) maxL = lum;
  }
  const span = Math.max(1, maxL - minL);
  const palette = [];
  for (let l = 0; l < levels; l++) {
    const g = Math.round(minL + (l / (levels - 1)) * span);
    palette.push([g, g, g]);
  }
  const labels = new Int16Array(total).fill(-1);
  const used = new Uint8Array(levels);
  for (let i = 0; i < total; i++) {
    const off = i * 4;
    if (data[off + 3] < 128) continue;
    const lum = luminance(data[off], data[off + 1], data[off + 2]);
    const idx = Math.max(0, Math.min(levels - 1, Math.round(((lum - minL) / span) * (levels - 1))));
    labels[i] = idx;
    used[idx] = 1;
  }
  const compactPalette = [];
  const remap = new Int16Array(levels).fill(-1);
  for (let l = 0; l < levels; l++) {
    if (used[l]) {
      remap[l] = compactPalette.length;
      compactPalette.push(palette[l]);
    }
  }
  if (compactPalette.length === 0) return { palette: [[0, 0, 0]], labels: new Int16Array(total).fill(-1) };
  for (let i = 0; i < total; i++) {
    if (labels[i] >= 0) labels[i] = remap[labels[i]];
  }
  return { palette: compactPalette, labels };
}

/**
 * Black & White quantization with manual or Otsu auto-threshold and invert toggle.
 */
function quantizeBlackWhitePixels(data, width, height, { threshold = 128, autoThreshold = true, invert = false } = {}) {
  const th = autoThreshold ? computeOtsuThreshold(data, width, height) : Math.max(1, Math.min(254, Math.round(threshold)));
  const total = width * height;
  const labels = new Int16Array(total).fill(-1);
  for (let i = 0; i < total; i++) {
    const off = i * 4;
    if (data[off + 3] < 128) continue;
    const lum = luminance(data[off], data[off + 1], data[off + 2]);
    const isLight = lum >= th;
    const fg = invert ? isLight : !isLight;
    labels[i] = fg ? 0 : 1;
  }
  return {
    palette: invert ? [[255, 255, 255], [0, 0, 0]] : [[0, 0, 0], [255, 255, 255]],
    labels,
    autoThresholdUsed: th,
  };
}

/**
 * Single majority-neighbor pass removes isolated 1-pixel speckles without blurring shapes.
 */
function despeckleLabels(labels, width, height) {
  const out = new Int16Array(labels);
  const neighbors = new Int16Array(4);
  for (let y = 1; y < height - 1; y++) {
    const row = y * width;
    for (let x = 1; x < width - 1; x++) {
      const idx = row + x;
      const cur = labels[idx];
      if (cur < 0) continue;
      neighbors[0] = labels[idx - 1];
      neighbors[1] = labels[idx + 1];
      neighbors[2] = labels[idx - width];
      neighbors[3] = labels[idx + width];
      let same = 0;
      for (let i = 0; i < 4; i++) if (neighbors[i] === cur) same++;
      if (same > 0) continue;
      // Pick the most frequent valid neighbor
      let bestLbl = cur;
      let bestCnt = 0;
      for (let i = 0; i < 4; i++) {
        const cand = neighbors[i];
        if (cand < 0) continue;
        let cnt = 0;
        for (let j = 0; j < 4; j++) if (neighbors[j] === cand) cnt++;
        if (cnt > bestCnt) {
          bestCnt = cnt;
          bestLbl = cand;
        }
      }
      if (bestLbl !== cur && bestCnt >= 2) out[idx] = bestLbl;
    }
  }
  return out;
}

/**
 * Extracts directed grid boundary loops with right-turn saddle disambiguation
 * so diagonal touching pixels never form self-crossing figure-8 loops.
 */
function traceMaskContours(labels, width, height, targetLabel) {
  const stride = width + 1;
  const at = (x, y) => (x >= 0 && y >= 0 && x < width && y < height && labels[y * width + x] === targetLabel ? 1 : 0);
  // Directions: 0=right(+1,0), 1=down(0,+1), 2=left(-1,0), 3=up(0,-1)
  const DX = [1, 0, -1, 0];
  const DY = [0, 1, 0, -1];
  const edgeMap = new Map();
  const addEdge = (x, y, dir) => {
    const k = y * stride + x;
    let list = edgeMap.get(k);
    if (!list) {
      list = [];
      edgeMap.set(k, list);
    }
    list.push(dir);
  };

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!at(x, y)) continue;
      if (!at(x, y - 1)) addEdge(x, y, 0);         // top edge -> right
      if (!at(x + 1, y)) addEdge(x + 1, y, 1);     // right edge -> down
      if (!at(x, y + 1)) addEdge(x + 1, y + 1, 2); // bottom edge -> left
      if (!at(x - 1, y)) addEdge(x, y + 1, 3);     // left edge -> up
    }
  }

  const loops = [];
  const maxSteps = Math.max(64, width * height * 4);

  for (const [startKey, startDirs] of edgeMap.entries()) {
    while (startDirs.length > 0) {
      const sx = startKey % stride;
      const sy = Math.floor(startKey / stride);
      let dir = startDirs.pop();
      let cx = sx;
      let cy = sy;
      const loop = [{ x: cx, y: cy }];
      let steps = 0;

      while (steps < maxSteps) {
        steps += 1;
        cx += DX[dir];
        cy += DY[dir];
        if (cx === sx && cy === sy) break;
        loop.push({ x: cx, y: cy });

        const ck = cy * stride + cx;
        const list = edgeMap.get(ck);
        if (!list || list.length === 0) break;

        if (list.length === 1) {
          dir = list.pop();
        } else {
          // Prefer rightmost relative turn to keep connected foreground pixels separated
          const turnPriority = [(dir + 1) & 3, dir, (dir + 3) & 3, (dir + 2) & 3];
          let chosenIdx = 0;
          for (const pDir of turnPriority) {
            const idx = list.indexOf(pDir);
            if (idx >= 0) {
              chosenIdx = idx;
              break;
            }
          }
          dir = list.splice(chosenIdx, 1)[0];
        }
      }
      if (loop.length >= 4) loops.push(loop);
    }
  }
  return loops;
}

function polygonAreaSigned(pts) {
  let sum = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return sum * 0.5;
}

function pointSegDist(p, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  if (len2 < 1e-8) return Math.hypot(p.x - a.x, p.y - a.y);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return Math.hypot(p.x - (a.x + dx * t), p.y - (a.y + dy * t));
}

function rdpOpen(pts, tol) {
  if (pts.length <= 2 || tol <= 0) return pts;
  const keep = new Uint8Array(pts.length);
  keep[0] = 1;
  keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];

  while (stack.length > 0) {
    const [start, end] = stack.pop();
    if (end - start <= 1) continue;
    let maxD = 0;
    let idx = start;
    const a = pts[start];
    const b = pts[end];
    for (let i = start + 1; i < end; i++) {
      const d = pointSegDist(pts[i], a, b);
      if (d > maxD) {
        maxD = d;
        idx = i;
      }
    }
    if (maxD > tol) {
      keep[idx] = 1;
      stack.push([start, idx], [idx, end]);
    }
  }

  const out = [];
  for (let i = 0; i < pts.length; i++) {
    if (keep[i]) out.push(pts[i]);
  }
  return out;
}

/**
 * Closed-loop Douglas-Peucker: splits at the farthest pair of points so start/end never pinches.
 */
function rdpClosed(pts, tol) {
  const n = pts.length;
  if (n <= 4 || tol <= 0) return pts;
  // First remove collinear grid-step midpoints in O(n) for massive speedup
  const reduced = [];
  for (let i = 0; i < n; i++) {
    const prev = pts[(i - 1 + n) % n];
    const cur = pts[i];
    const next = pts[(i + 1) % n];
    const cross = (cur.x - prev.x) * (next.y - cur.y) - (cur.y - prev.y) * (next.x - cur.x);
    if (Math.abs(cross) > 1e-6) reduced.push(cur);
  }
  const src = reduced.length >= 4 ? reduced : pts;
  const m = src.length;
  if (m <= 4) return src;

  // Approximate diameter split: farthest from index 0, then farthest from that
  let farA = 0;
  let maxD = -1;
  for (let i = 1; i < m; i++) {
    const d = (src[i].x - src[0].x) ** 2 + (src[i].y - src[0].y) ** 2;
    if (d > maxD) { maxD = d; farA = i; }
  }
  let farB = 0;
  maxD = -1;
  for (let i = 0; i < m; i++) {
    const d = (src[i].x - src[farA].x) ** 2 + (src[i].y - src[farA].y) ** 2;
    if (d > maxD) { maxD = d; farB = i; }
  }
  if (farA === farB) return src;
  const lo = Math.min(farA, farB);
  const hi = Math.max(farA, farB);
  const chain1 = src.slice(lo, hi + 1);
  const chain2 = src.slice(hi).concat(src.slice(0, lo + 1));

  const simp1 = rdpOpen(chain1, tol);
  const simp2 = rdpOpen(chain2, tol);
  return simp1.slice(0, -1).concat(simp2.slice(0, -1));
}

/**
 * Corner-aware Laplacian relaxation eliminates pixel staircases while keeping real sharp corners crisp.
 */
function smoothContourPoints(pts, iterations = 1, strength = 0.35, cornerThresholdDeg = 55) {
  let cur = pts;
  const n = cur.length;
  if (n < 5 || iterations <= 0 || strength <= 0.01) return cur;
  const cornerRad = (Math.max(10, Math.min(170, Number(cornerThresholdDeg) || 55)) * Math.PI) / 180;

  for (let it = 0; it < iterations; it++) {
    const next = new Array(n);
    for (let i = 0; i < n; i++) {
      const prev = cur[(i - 1 + n) % n];
      const p = cur[i];
      const nxt = cur[(i + 1) % n];
      const v1x = p.x - prev.x;
      const v1y = p.y - prev.y;
      const v2x = nxt.x - p.x;
      const v2y = nxt.y - p.y;
      const l1 = Math.hypot(v1x, v1y);
      const l2 = Math.hypot(v2x, v2y);
      if (l1 > 1e-3 && l2 > 1e-3) {
        const dot = (v1x * v2x + v1y * v2y) / (l1 * l2);
        const turnAngle = Math.acos(Math.max(-1, Math.min(1, dot)));
        if (turnAngle >= cornerRad) {
          next[i] = { x: p.x, y: p.y };
          continue;
        }
      }
      const mx = (prev.x + nxt.x) * 0.5;
      const my = (prev.y + nxt.y) * 0.5;
      next[i] = {
        x: p.x + (mx - p.x) * strength,
        y: p.y + (my - p.y) * strength,
      };
    }
    cur = next;
  }
  return cur;
}

/**
 * Converts a simplified closed polygon into corner-preserving cubic Bezier anchor nodes.
 */
function fitClosedAnchors(pts, smoothness = 0.55, cornerThresholdDeg = 55) {
  const n = pts.length;
  if (n < 3) return [];
  const k = Math.max(0, Math.min(0.42, Number(smoothness) * 0.38));
  const cornerThresholdRad = (Math.max(10, Math.min(170, Number(cornerThresholdDeg) || 55)) * Math.PI) / 180;

  return pts.map((p, i) => {
    const prev = pts[(i - 1 + n) % n];
    const next = pts[(i + 1) % n];
    const v1x = p.x - prev.x;
    const v1y = p.y - prev.y;
    const v2x = next.x - p.x;
    const v2y = next.y - p.y;
    const l1 = Math.hypot(v1x, v1y);
    const l2 = Math.hypot(v2x, v2y);

    if (k < 0.02 || l1 < 1e-3 || l2 < 1e-3) {
      return { id: createId('vtx'), x: p.x, y: p.y, inHandle: null, outHandle: null, type: 'corner' };
    }

    // Turning angle between incoming vector (v1) and outgoing vector (v2)
    const dot = (v1x * v2x + v1y * v2y) / (l1 * l2);
    const turnAngle = Math.acos(Math.max(-1, Math.min(1, dot)));

    if (turnAngle >= cornerThresholdRad) {
      return { id: createId('vtx'), x: p.x, y: p.y, inHandle: null, outHandle: null, type: 'corner' };
    }

    // Weighted tangent prevents asymmetry on unequal segments
    const dx = next.x - prev.x;
    const dy = next.y - prev.y;
    const len = Math.hypot(dx, dy);
    if (len < 1e-3) {
      return { id: createId('vtx'), x: p.x, y: p.y, inHandle: null, outHandle: null, type: 'corner' };
    }
    const ux = dx / len;
    const uy = dy / len;
    // Clamp handle length cleanly so Bezier curves never overshoot or self-loop
    const d1 = Math.min(l1 * 0.42, l1 * k);
    const d2 = Math.min(l2 * 0.42, l2 * k);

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

/**
 * Generates clean standalone SVG markup from a trace result (with real cubic Bezier curves!).
 */
export function buildTracedSvgMarkup(result, {
  background = null,
  wireframe = false,
  wireframeColor = '#38BDF8',
  includeViewBoxOnly = false,
} = {}) {
  if (!result || !Array.isArray(result.objects)) return '';
  const vbW = Number(result.width) || 400;
  const vbH = Number(result.height) || 400;
  const originX = Number(result.originX) || 0;
  const originY = Number(result.originY) || 0;
  const parts = [];

  if (background && !wireframe) {
    parts.push(`<rect x="0" y="0" width="${vbW}" height="${vbH}" fill="${background}"/>`);
  }

  for (const obj of result.objects) {
    const subs = obj.subpaths && obj.subpaths.length > 0
      ? obj.subpaths
      : [{ anchors: obj.anchors, closed: obj.closed }];
    const ox = (obj.transform?.x || 0) - originX;
    const oy = (obj.transform?.y || 0) - originY;
    const d = subs
      .map((sp) => {
        if (!sp.anchors?.length) return '';
        const shifted = ox || oy
          ? sp.anchors.map((a) => ({
              ...a,
              x: a.x + ox,
              y: a.y + oy,
              inHandle: a.inHandle ? { x: a.inHandle.x + ox, y: a.inHandle.y + oy } : null,
              outHandle: a.outHandle ? { x: a.outHandle.x + ox, y: a.outHandle.y + oy } : null,
            }))
          : sp.anchors;
        return anchorsToSvgPath(shifted, sp.closed);
      })
      .filter(Boolean)
      .join(' ');
    if (!d) continue;

    if (wireframe) {
      const sw = Math.max(0.6, Math.min(2.0, vbW / 320));
      parts.push(`<path d="${d}" fill="none" stroke="${wireframeColor}" stroke-width="${sw.toFixed(2)}" stroke-linejoin="round" fill-rule="evenodd"/>`);
    } else {
      const hasFill = obj.fill && obj.fill.type !== 'none' && (obj.fill.opacity ?? 1) > 0;
      const fillAttr = hasFill ? obj.fill.color || '#000000' : 'none';
      const hasStroke = obj.stroke && (obj.stroke.width || 0) > 0 && obj.stroke.color;
      const strokeAttrs = hasStroke
        ? ` stroke="${obj.stroke.color}" stroke-width="${Number(obj.stroke.width).toFixed(2)}" stroke-linejoin="round" stroke-linecap="round"`
        : '';
      parts.push(`<path d="${d}" fill="${fillAttr}" fill-rule="evenodd"${strokeAttrs}/>`);
    }
  }

  if (includeViewBoxOnly) return parts.join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${vbW} ${vbH}" width="${vbW}" height="${vbH}">${parts.join('')}</svg>`;
}

/**
 * Vectorizes an ImageData raster buffer into clean, corner-preserving editable cubic Bezier vector paths.
 */
export function traceImageDataToPaths(imageData, {
  mode = 'color', // 'color' | 'grayscale' | 'bw'
  colors = 6,
  threshold = 128,
  autoThreshold = true,
  invert = false,
  smoothness = 0.55,
  cornerThresholdDeg = 55,
  minArea = 18,
  simplifyTolerance = 0.9,
  preBlur = 1,
  despeckle = true,
  backgroundMode = 'auto', // 'none' | 'white' | 'auto'
  ignoreWhiteBackground = undefined, // legacy boolean alias
  whiteThreshold = 240,
  excludedColors = [],
  outputMode = 'filled', // 'filled' | 'stroked' | 'both'
  strokeWidth = 1.5,
  gapFill = true,
  targetWidth = null,
  targetHeight = null,
  artboardId = 'ab_1',
  layerId = 'layer_1',
  offsetX = 0,
  offsetY = 0,
} = {}) {
  const t0 = typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
  const { data: rawData, width, height } = imageData;
  const data = preBlur > 0 ? preprocessPixels(rawData, width, height, preBlur) : rawData;

  const effBgMode = ignoreWhiteBackground === false
    ? 'none'
    : (ignoreWhiteBackground === true && !backgroundMode ? 'white' : backgroundMode);

  let quant;
  if (mode === 'bw') {
    quant = quantizeBlackWhitePixels(data, width, height, { threshold, autoThreshold, invert });
  } else if (mode === 'grayscale') {
    quant = quantizeGrayscalePixels(data, width, height, colors);
  } else {
    quant = quantizeColorPixels(data, width, height, colors);
  }

  let { palette, labels } = quant;
  if (despeckle) {
    labels = despeckleLabels(labels, width, height);
  }

  const autoBgRgb = effBgMode === 'auto' ? detectBorderBackgroundRgb(data, width, height) : null;
  const excludedSet = new Set(
    (Array.isArray(excludedColors) ? excludedColors : [...(excludedColors || [])])
      .map((c) => String(c || '').trim().toUpperCase())
  );

  const outW = targetWidth || width;
  const outH = targetHeight || height;
  const scaleX = outW / width;
  const scaleY = outH / height;

  const layerItems = [];
  const paletteInfo = [];

  // Pre-compute area per label to order largest-first (back-to-front)
  const labelPixelCounts = new Uint32Array(palette.length);
  for (let i = 0; i < labels.length; i++) {
    if (labels[i] >= 0) labelPixelCounts[labels[i]] += 1;
  }

  for (let labelIdx = 0; labelIdx < palette.length; labelIdx++) {
    const [r, g, b] = palette[labelIdx];
    const hex = rgbToHex(r, g, b);
    const pxCount = labelPixelCounts[labelIdx];

    let isBg = false;
    if (mode === 'bw') {
      // In B&W mode label 1 is always background
      if (labelIdx === 1 && effBgMode !== 'none') isBg = true;
    } else if (effBgMode === 'white') {
      isBg = isNearWhite(r, g, b, whiteThreshold);
    } else if (effBgMode === 'auto') {
      if (autoBgRgb) {
        const d2 = perceptualDist2(r, g, b, autoBgRgb[0], autoBgRgb[1], autoBgRgb[2]);
        isBg = d2 <= 2600;
      } else {
        isBg = isNearWhite(r, g, b, whiteThreshold);
      }
    }

    const excluded = excludedSet.has(hex);
    paletteInfo.push({
      hex,
      pixelCount: pxCount,
      isBackground: isBg,
      excluded,
      skipped: isBg || excluded,
    });
    if (isBg || excluded || pxCount === 0) continue;

    const loops = traceMaskContours(labels, width, height, labelIdx);
    const validSubs = [];
    let totalArea = 0;

    // Gentle staircase relaxation proportional to smoothness
    const smoothIter = smoothness >= 0.25 ? 1 : 0;
    const smoothStrength = Math.min(0.42, smoothness * 0.45);

    for (const rawLoop of loops) {
      const signedArea = polygonAreaSigned(rawLoop);
      const absArea = Math.abs(signedArea);
      if (absArea < minArea) continue;
      totalArea += absArea;

      // Simplify first in grid space so straight lines stay razor straight
      const simplified = rdpClosed(rawLoop, simplifyTolerance);
      if (simplified.length < 3) continue;

      // Gently smooth only curved runs while preserving sharp corners strictly
      const preSmoothed = simplified.length >= 8 && smoothIter > 0
        ? smoothContourPoints(simplified, smoothIter, smoothStrength, cornerThresholdDeg)
        : simplified;

      const scaled = preSmoothed.map((p) => ({
        x: p.x * scaleX + offsetX,
        y: p.y * scaleY + offsetY,
      }));
      const anchors = fitClosedAnchors(scaled, smoothness, cornerThresholdDeg);
      if (anchors.length >= 3) {
        validSubs.push({ id: createId('sub'), closed: true, anchors });
      }
    }

    if (validSubs.length === 0) continue;
    layerItems.push({ hex, totalArea, validSubs });
  }

  // Largest shapes first so small foreground details sit cleanly on top
  layerItems.sort((a, b) => b.totalArea - a.totalArea);

  const objects = [];
  let pathCount = 0;
  let anchorCount = 0;

  for (const item of layerItems) {
    const obj = createPathObject(item.validSubs[0].anchors, true, artboardId, layerId, `Vetor ${item.hex}`);
    if (outputMode === 'stroked') {
      obj.fill = { ...createDefaultFill('none'), type: 'none', opacity: 0 };
      obj.stroke = {
        ...createDefaultStroke(),
        color: item.hex,
        width: Math.max(0.25, Number(strokeWidth) || 1.5),
        lineJoin: 'round',
        lineCap: 'round',
      };
    } else if (outputMode === 'both') {
      obj.fill = { ...createDefaultFill('solid'), color: item.hex, opacity: 1 };
      obj.stroke = {
        ...createDefaultStroke(),
        color: item.hex,
        width: Math.max(0.25, Number(strokeWidth) || 1.0),
        lineJoin: 'round',
        lineCap: 'round',
      };
    } else {
      obj.fill = { ...createDefaultFill('solid'), color: item.hex, opacity: 1 };
      if (gapFill && layerItems.length > 1) {
        obj.stroke = {
          ...createDefaultStroke(),
          color: item.hex,
          width: 0.45,
          lineJoin: 'round',
          lineCap: 'round',
        };
      } else {
        obj.stroke = { ...createDefaultStroke(), width: 0 };
      }
    }

    if (item.validSubs.length > 1) obj.subpaths = item.validSubs;
    pathCount += item.validSubs.length;
    for (const sp of item.validSubs) anchorCount += sp.anchors.length;
    objects.push(normalizePathObjectWorld(obj));
  }

  const t1 = typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
  return {
    ok: objects.length > 0,
    objects,
    palette: palette.map(([r, g, b]) => rgbToHex(r, g, b)),
    paletteInfo,
    detectedBackground: autoBgRgb ? rgbToHex(autoBgRgb[0], autoBgRgb[1], autoBgRgb[2]) : null,
    autoThresholdUsed: quant.autoThresholdUsed ?? null,
    pathCount,
    anchorCount,
    width: outW,
    height: outH,
    originX: offsetX,
    originY: offsetY,
    mode,
    elapsedMs: Math.max(0, Math.round(t1 - t0)),
  };
}
