/**
 * Pixel Studio — Pure RGBA pixel buffer engine & drawing primitives.
 * Uses flat Uint8ClampedArray (width * height * 4) for fast, zero-dependency editing.
 */

export const MAX_GRID_DIM = 256;
export const MIN_GRID_DIM = 4;

export function clampGridDim(val, fallback = 32) {
  const n = Math.round(Number(val));
  if (!Number.isFinite(n)) return fallback;
  return Math.max(MIN_GRID_DIM, Math.min(MAX_GRID_DIM, n));
}

export function createPixelBuffer(width, height, fillRgba = null) {
  const w = clampGridDim(width);
  const h = clampGridDim(height);
  const data = new Uint8ClampedArray(w * h * 4);
  if (fillRgba && (fillRgba.a ?? 255) > 0) {
    const r = clampByte(fillRgba.r);
    const g = clampByte(fillRgba.g);
    const b = clampByte(fillRgba.b);
    const a = clampByte(fillRgba.a ?? 255);
    for (let i = 0; i < data.length; i += 4) {
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
      data[i + 3] = a;
    }
  }
  return { width: w, height: h, data };
}

export function clonePixelBuffer(buf) {
  return {
    width: buf.width,
    height: buf.height,
    data: new Uint8ClampedArray(buf.data),
  };
}

export function clearPixelBuffer(buf) {
  buf.data.fill(0);
  return buf;
}

export function buffersEqual(a, b) {
  if (!a || !b || a.width !== b.width || a.height !== b.height) return false;
  if (a.data.length !== b.data.length) return false;
  for (let i = 0; i < a.data.length; i++) {
    if (a.data[i] !== b.data[i]) return false;
  }
  return true;
}

export function clampByte(v) {
  const n = Math.round(Number(v) || 0);
  return n < 0 ? 0 : n > 255 ? 255 : n;
}

export function rgbaToHex({ r, g, b }) {
  return (
    '#' +
    clampByte(r).toString(16).padStart(2, '0') +
    clampByte(g).toString(16).padStart(2, '0') +
    clampByte(b).toString(16).padStart(2, '0')
  ).toUpperCase();
}

export function hexToRgba(hex, alpha = 255) {
  let clean = String(hex || '#000000').trim().replace(/^#/, '');
  if (clean.length === 3) {
    clean = clean[0] + clean[0] + clean[1] + clean[1] + clean[2] + clean[2];
  } else if (clean.length === 4) {
    const a = parseInt(clean[0] + clean[0], 16);
    const r = parseInt(clean[1] + clean[1], 16);
    const g = parseInt(clean[2] + clean[2], 16);
    const b = parseInt(clean[3] + clean[3], 16);
    return { r, g, b, a };
  } else if (clean.length === 8) {
    const a = parseInt(clean.slice(0, 2), 16);
    const r = parseInt(clean.slice(2, 4), 16);
    const g = parseInt(clean.slice(4, 6), 16);
    const b = parseInt(clean.slice(6, 8), 16);
    return { r, g, b, a };
  }
  if (clean.length !== 6 || !/^[0-9a-fA-F]{6}$/.test(clean)) {
    return { r: 0, g: 0, b: 0, a: clampByte(alpha) };
  }
  return {
    r: parseInt(clean.slice(0, 2), 16),
    g: parseInt(clean.slice(2, 4), 16),
    b: parseInt(clean.slice(4, 6), 16),
    a: clampByte(alpha),
  };
}

export function rgbaKey(r, g, b, a) {
  return ((a & 0xff) << 24) | ((r & 0xff) << 16) | ((g & 0xff) << 8) | (b & 0xff);
}

export function keyToRgba(key) {
  return {
    a: (key >>> 24) & 0xff,
    r: (key >>> 16) & 0xff,
    g: (key >>> 8) & 0xff,
    b: key & 0xff,
  };
}

export function getPixel(buf, x, y) {
  if (x < 0 || y < 0 || x >= buf.width || y >= buf.height) {
    return { r: 0, g: 0, b: 0, a: 0 };
  }
  const idx = (y * buf.width + x) * 4;
  return {
    r: buf.data[idx],
    g: buf.data[idx + 1],
    b: buf.data[idx + 2],
    a: buf.data[idx + 3],
  };
}

export function setPixel(buf, x, y, rgba) {
  if (x < 0 || y < 0 || x >= buf.width || y >= buf.height) return false;
  const idx = (y * buf.width + x) * 4;
  const r = clampByte(rgba.r);
  const g = clampByte(rgba.g);
  const b = clampByte(rgba.b);
  const a = clampByte(rgba.a ?? 255);
  if (
    buf.data[idx] === r &&
    buf.data[idx + 1] === g &&
    buf.data[idx + 2] === b &&
    buf.data[idx + 3] === a
  ) {
    return false;
  }
  buf.data[idx] = r;
  buf.data[idx + 1] = g;
  buf.data[idx + 2] = b;
  buf.data[idx + 3] = a;
  return true;
}

export function applySymmetryCoords(x, y, width, height, symH = false, symV = false) {
  const pts = [{ x, y }];
  if (symH) {
    const mx = width - 1 - x;
    if (mx !== x) pts.push({ x: mx, y });
  }
  if (symV) {
    const my = height - 1 - y;
    if (my !== y) {
      const len = pts.length;
      for (let i = 0; i < len; i++) {
        pts.push({ x: pts[i].x, y: my });
      }
    }
  }
  return pts;
}

export function setPixelWithSymmetry(buf, x, y, rgba, symH = false, symV = false) {
  const coords = applySymmetryCoords(x, y, buf.width, buf.height, symH, symV);
  let changed = false;
  for (let i = 0; i < coords.length; i++) {
    if (setPixel(buf, coords[i].x, coords[i].y, rgba)) {
      changed = true;
    }
  }
  return changed;
}

/**
 * Computes integer Bresenham line coordinates between (x0, y0) and (x1, y1).
 */
export function getLineCoords(x0, y0, x1, y1) {
  const pts = [];
  let cx = Math.round(x0);
  let cy = Math.round(y0);
  const tx = Math.round(x1);
  const ty = Math.round(y1);
  const dx = Math.abs(tx - cx);
  const dy = Math.abs(ty - cy);
  const sx = cx < tx ? 1 : -1;
  const sy = cy < ty ? 1 : -1;
  let err = dx - dy;

  while (true) {
    pts.push({ x: cx, y: cy });
    if (cx === tx && cy === ty) break;
    const e2 = err * 2;
    if (e2 > -dy) {
      err -= dy;
      cx += sx;
    }
    if (e2 < dx) {
      err += dx;
      cy += sy;
    }
  }
  return pts;
}

/**
 * Computes integer rectangle coordinates (outline or filled).
 */
export function getRectCoords(x0, y0, x1, y1, filled = false) {
  const minX = Math.min(Math.round(x0), Math.round(x1));
  const maxX = Math.max(Math.round(x0), Math.round(x1));
  const minY = Math.min(Math.round(y0), Math.round(y1));
  const maxY = Math.max(Math.round(y0), Math.round(y1));
  const pts = [];

  for (let y = minY; y <= maxY; y++) {
    if (filled || y === minY || y === maxY) {
      for (let x = minX; x <= maxX; x++) {
        pts.push({ x, y });
      }
    } else {
      pts.push({ x: minX, y });
      if (maxX !== minX) pts.push({ x: maxX, y });
    }
  }
  return pts;
}

/**
 * Computes crisp pixel ellipse coordinates inside bounding box (x0, y0)..(x1, y1).
 */
export function getEllipseCoords(x0, y0, x1, y1, filled = false) {
  const minX = Math.min(Math.round(x0), Math.round(x1));
  const maxX = Math.max(Math.round(x0), Math.round(x1));
  const minY = Math.min(Math.round(y0), Math.round(y1));
  const maxY = Math.max(Math.round(y0), Math.round(y1));
  const w = maxX - minX + 1;
  const h = maxY - minY + 1;

  if (w <= 2 || h <= 2) {
    return getRectCoords(minX, minY, maxX, maxY, filled);
  }

  const rx = w / 2;
  const ry = h / 2;
  const cx = minX + rx;
  const cy = minY + ry;
  const seen = new Set();
  const pts = [];

  const add = (x, y) => {
    const key = `${x},${y}`;
    if (!seen.has(key)) {
      seen.add(key);
      pts.push({ x, y });
    }
  };

  if (filled) {
    for (let y = minY; y <= maxY; y++) {
      const ny = (y + 0.5 - cy) / ry;
      const ny2 = ny * ny;
      if (ny2 > 1.0001) continue;
      for (let x = minX; x <= maxX; x++) {
        const nx = (x + 0.5 - cx) / rx;
        if (nx * nx + ny2 <= 1.0) {
          add(x, y);
        }
      }
    }
    return pts;
  }

  // Outline: pixel belongs to outline if inside ellipse and at least one 4-neighbor is outside
  const inside = (x, y) => {
    if (x < minX || x > maxX || y < minY || y > maxY) return false;
    const nx = (x + 0.5 - cx) / rx;
    const ny = (y + 0.5 - cy) / ry;
    return nx * nx + ny * ny <= 1.0;
  };

  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      if (!inside(x, y)) continue;
      if (!inside(x - 1, y) || !inside(x + 1, y) || !inside(x, y - 1) || !inside(x, y + 1)) {
        add(x, y);
      }
    }
  }
  return pts;
}

export function applyCoordsWithSymmetry(buf, coords, rgba, symH = false, symV = false) {
  let changed = false;
  for (let i = 0; i < coords.length; i++) {
    const p = coords[i];
    if (setPixelWithSymmetry(buf, p.x, p.y, rgba, symH, symV)) {
      changed = true;
    }
  }
  return changed;
}

export function drawLine(buf, x0, y0, x1, y1, rgba, symH = false, symV = false) {
  return applyCoordsWithSymmetry(buf, getLineCoords(x0, y0, x1, y1), rgba, symH, symV);
}

export function drawRect(buf, x0, y0, x1, y1, rgba, filled = false, symH = false, symV = false) {
  return applyCoordsWithSymmetry(buf, getRectCoords(x0, y0, x1, y1, filled), rgba, symH, symV);
}

export function drawEllipse(buf, x0, y0, x1, y1, rgba, filled = false, symH = false, symV = false) {
  return applyCoordsWithSymmetry(buf, getEllipseCoords(x0, y0, x1, y1, filled), rgba, symH, symV);
}

/**
 * Iterative 4-connected flood fill (bucket tool) supporting symmetry.
 */
export function floodFill(buf, startX, startY, rgba, symH = false, symV = false) {
  const seeds = applySymmetryCoords(startX, startY, buf.width, buf.height, symH, symV);
  const tr = clampByte(rgba.r);
  const tg = clampByte(rgba.g);
  const tb = clampByte(rgba.b);
  const ta = clampByte(rgba.a ?? 255);
  const w = buf.width;
  const h = buf.height;
  const d = buf.data;
  let changed = false;

  for (let s = 0; s < seeds.length; s++) {
    const sx = Math.round(seeds[s].x);
    const sy = Math.round(seeds[s].y);
    if (sx < 0 || sy < 0 || sx >= w || sy >= h) continue;

    const si = (sy * w + sx) * 4;
    const sr = d[si];
    const sg = d[si + 1];
    const sb = d[si + 2];
    const sa = d[si + 3];

    if (sr === tr && sg === tg && sb === tb && sa === ta) continue;

    const stack = [sx, sy];
    const visited = new Uint8Array(w * h);
    while (stack.length > 0) {
      const y = stack.pop();
      const x = stack.pop();
      const p = y * w + x;
      if (visited[p]) continue;
      const idx = p * 4;
      if (d[idx] !== sr || d[idx + 1] !== sg || d[idx + 2] !== sb || d[idx + 3] !== sa) continue;
      visited[p] = 1;
      d[idx] = tr;
      d[idx + 1] = tg;
      d[idx + 2] = tb;
      d[idx + 3] = ta;
      changed = true;

      if (x > 0) stack.push(x - 1, y);
      if (x < w - 1) stack.push(x + 1, y);
      if (y > 0) stack.push(x, y - 1);
      if (y < h - 1) stack.push(x, y + 1);
    }
  }
  return changed;
}

/**
 * Counts unique non-transparent RGBA colors and extracts a frequency-sorted palette.
 */
export function extractAutoPalette(buf, options = {}) {
  const alphaThreshold = Math.max(1, Math.min(255, Number(options.alphaThreshold ?? 1)));
  const maxColors = Math.max(1, Number(options.maxColors ?? 48));
  const counts = new Map();
  const d = buf.data;
  let nonEmptyPixels = 0;

  for (let i = 0; i < d.length; i += 4) {
    const a = d[i + 3];
    if (a < alphaThreshold) continue;
    nonEmptyPixels++;
    const key = rgbaKey(d[i], d[i + 1], d[i + 2], a);
    counts.set(key, (counts.get(key) || 0) + 1);
  }

  const entries = Array.from(counts.entries())
    .map(([key, count]) => {
      const c = keyToRgba(key);
      return {
        ...c,
        hex: rgbaToHex(c),
        count,
        key,
      };
    })
    .sort((a, b) => b.count - a.count);

  return {
    colors: entries.slice(0, maxColors),
    totalUniqueColors: entries.length,
    nonEmptyPixels,
  };
}

/**
 * Removes faint alpha pixels below threshold and optionally quantizes colors
 * using weighted median-split style clustering / RGB step reduction.
 */
export function applyAlphaAndQuantization(buf, options = {}) {
  const alphaThreshold = Math.max(1, Math.min(255, Math.round(Number(options.alphaThreshold ?? 1))));
  const maxColors = Math.round(Number(options.maxColors ?? 0)); // 0 = exact (no quantization)
  const out = clonePixelBuffer(buf);
  const d = out.data;

  // Step 1: clean faint alpha pixels
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] < alphaThreshold) {
      d[i] = 0;
      d[i + 1] = 0;
      d[i + 2] = 0;
      d[i + 3] = 0;
    }
  }

  if (!maxColors || maxColors <= 0) return out;

  // Step 2: collect weighted unique colors
  const counts = new Map();
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] === 0) continue;
    const key = rgbaKey(d[i], d[i + 1], d[i + 2], d[i + 3]);
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  if (counts.size <= maxColors) return out;

  // Median-cut quantization in RGBA space
  const items = Array.from(counts.entries()).map(([key, count]) => ({
    ...keyToRgba(key),
    count,
    key,
  }));

  let boxes = [items];
  while (boxes.length < maxColors) {
    // Pick box with largest range weighted by log(count)
    let bestIdx = -1;
    let bestScore = -1;
    let bestChannel = 'r';

    for (let i = 0; i < boxes.length; i++) {
      const box = boxes[i];
      if (box.length <= 1) continue;
      let minR = 255, maxR = 0, minG = 255, maxG = 0, minB = 255, maxB = 0, minA = 255, maxA = 0;
      let total = 0;
      for (let j = 0; j < box.length; j++) {
        const it = box[j];
        if (it.r < minR) minR = it.r;
        if (it.r > maxR) maxR = it.r;
        if (it.g < minG) minG = it.g;
        if (it.g > maxG) maxG = it.g;
        if (it.b < minB) minB = it.b;
        if (it.b > maxB) maxB = it.b;
        if (it.a < minA) minA = it.a;
        if (it.a > maxA) maxA = it.a;
        total += it.count;
      }
      const rSpan = maxR - minR;
      const gSpan = maxG - minG;
      const bSpan = maxB - minB;
      const aSpan = (maxA - minA) * 0.7;
      const maxSpan = Math.max(rSpan, gSpan, bSpan, aSpan);
      const score = maxSpan * Math.sqrt(total);
      if (score > bestScore && maxSpan > 0) {
        bestScore = score;
        bestIdx = i;
        if (maxSpan === rSpan) bestChannel = 'r';
        else if (maxSpan === gSpan) bestChannel = 'g';
        else if (maxSpan === bSpan) bestChannel = 'b';
        else bestChannel = 'a';
      }
    }

    if (bestIdx === -1) break;
    const box = boxes[bestIdx];
    box.sort((a, b) => a[bestChannel] - b[bestChannel]);
    const totalW = box.reduce((sum, it) => sum + it.count, 0);
    let acc = 0;
    let split = 1;
    for (let i = 0; i < box.length - 1; i++) {
      acc += box[i].count;
      if (acc >= totalW / 2) {
        split = i + 1;
        break;
      }
    }
    boxes.splice(bestIdx, 1, box.slice(0, split), box.slice(split));
  }

  // Build nearest palette lookup map
  const lookup = new Map();
  for (let i = 0; i < boxes.length; i++) {
    const box = boxes[i];
    let sr = 0, sg = 0, sb = 0, sa = 0, wSum = 0;
    for (let j = 0; j < box.length; j++) {
      const it = box[j];
      sr += it.r * it.count;
      sg += it.g * it.count;
      sb += it.b * it.count;
      sa += it.a * it.count;
      wSum += it.count;
    }
    const avg = {
      r: clampByte(sr / wSum),
      g: clampByte(sg / wSum),
      b: clampByte(sb / wSum),
      a: clampByte(sa / wSum),
    };
    for (let j = 0; j < box.length; j++) {
      lookup.set(box[j].key, avg);
    }
  }

  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] === 0) continue;
    const key = rgbaKey(d[i], d[i + 1], d[i + 2], d[i + 3]);
    const rep = lookup.get(key);
    if (rep) {
      d[i] = rep.r;
      d[i + 1] = rep.g;
      d[i + 2] = rep.b;
      d[i + 3] = rep.a;
    }
  }
  return out;
}

/**
 * Counts whether a buffer has any visible (non-transparent) pixels.
 */
export function isBufferEmpty(buf) {
  const d = buf.data;
  for (let i = 3; i < d.length; i += 4) {
    if (d[i] > 0) return false;
  }
  return true;
}

/**
 * Exports a pixel buffer to a crisp PNG Blob using nearest-neighbor integer scaling.
 */
export async function pixelBufferToPngBlob(buf, scale = 1) {
  const intScale = Math.max(1, Math.min(32, Math.round(Number(scale) || 1)));
  const srcCanvas = document.createElement('canvas');
  srcCanvas.width = buf.width;
  srcCanvas.height = buf.height;
  const sCtx = srcCanvas.getContext('2d');
  const imgData = new ImageData(new Uint8ClampedArray(buf.data), buf.width, buf.height);
  sCtx.putImageData(imgData, 0, 0);

  let outCanvas = srcCanvas;
  if (intScale > 1) {
    outCanvas = document.createElement('canvas');
    outCanvas.width = buf.width * intScale;
    outCanvas.height = buf.height * intScale;
    const oCtx = outCanvas.getContext('2d');
    oCtx.imageSmoothingEnabled = false;
    oCtx.drawImage(srcCanvas, 0, 0, outCanvas.width, outCanvas.height);
  }

  return new Promise((resolve, reject) => {
    outCanvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Falha ao gerar PNG pixelado.'));
    }, 'image/png', 1);
  });
}
