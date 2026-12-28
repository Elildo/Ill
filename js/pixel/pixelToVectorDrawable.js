/**
 * Pixel Studio — Exact Pixel-to-Android-Vector-Drawable Converter.
 * Groups every unique RGBA color into a single <path> using greedy maximal
 * horizontal+vertical rectangle merging, preserving 100% pixel-for-pixel fidelity
 * while dramatically reducing XML size and command count.
 */

import { createCompoundPathObject } from '../core/objectManager.js';
import { createId } from '../core/id.js';
import { vectorDrawableXmlToPreviewSvg } from '../export/vectorDrawableExporter.js';
import { sanitizeAndroidResourceName } from '../export/vectorDrawableStyles.js';
import { validateAndroidVectorDrawableXml } from '../export/vectorDrawableValidator.js';
import { keyToRgba, rgbaKey, rgbaToHex } from './pixelEngine.js';

function formatAlpha(a) {
  const ratio = Math.max(0, Math.min(1, a / 255));
  return ratio.toFixed(3).replace(/0+$/, '').replace(/\.$/, '');
}

function escapeXmlAttr(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Computes exact greedy maximal rectangles covering all pixels belonging to a single color key.
 * Returns an array of { x, y, w, h } disjoint integer rectangles.
 */
export function mergeColorMaskToRects(width, height, colorKey, pixelKeys) {
  const total = width * height;
  const visited = new Uint8Array(total);
  const rects = [];

  for (let y = 0; y < height; y++) {
    const rowOff = y * width;
    for (let x = 0; x < width; x++) {
      const idx = rowOff + x;
      if (visited[idx] || pixelKeys[idx] !== colorKey) continue;

      // Expand horizontally as far as possible
      let w = 1;
      while (x + w < width) {
        const rightIdx = rowOff + x + w;
        if (visited[rightIdx] || pixelKeys[rightIdx] !== colorKey) break;
        w++;
      }

      // Expand vertically while the entire row segment [x, x + w) matches & is unvisited
      let h = 1;
      let canExpand = true;
      while (y + h < height && canExpand) {
        const nextRowOff = (y + h) * width;
        for (let dx = 0; dx < w; dx++) {
          const checkIdx = nextRowOff + x + dx;
          if (visited[checkIdx] || pixelKeys[checkIdx] !== colorKey) {
            canExpand = false;
            break;
          }
        }
        if (canExpand) h++;
      }

      // Mark rectangle cells visited
      for (let dy = 0; dy < h; dy++) {
        const markRowOff = (y + dy) * width;
        for (let dx = 0; dx < w; dx++) {
          visited[markRowOff + x + dx] = 1;
        }
      }

      rects.push({ x, y, w, h });
    }
  }

  return rects;
}

/**
 * Serializes disjoint integer rectangles into compact Android Vector Drawable pathData.
 * Example: M2,4h6v2h-6Z
 */
export function rectsToPathData(rects) {
  if (!rects || rects.length === 0) return '';
  let out = '';
  for (let i = 0; i < rects.length; i++) {
    const { x, y, w, h } = rects[i];
    out += `M${x},${y}h${w}v${h}h-${w}Z`;
  }
  return out;
}

/**
 * Traces all pixels of a single color key into exact, seamless, orthogonal closed contour loops
 * (CW outer contours + CCW inner holes in Y-down coordinates) with collinear vertex removal.
 * Works cleanly with both Android/SVG nonzero and evenodd fill rules, including holes, islands,
 * and diagonal corner touches (right-hand rule keeps filled region strictly on the right).
 */
export function traceColorMaskToContours(width, height, colorKey, pixelKeys) {
  const isFill = (x, y) => x >= 0 && y >= 0 && x < width && y < height && pixelKeys[y * width + x] === colorKey;

  // Direction index: 0 = Right (+1,0), 1 = Down (0,+1), 2 = Left (-1,0), 3 = Up (0,-1)
  const DX = [1, 0, -1, 0];
  const DY = [0, 1, 0, -1];
  const stride = width + 1;
  const outEdges = new Map();

  const addEdge = (x, y, dir) => {
    const vKey = y * stride + x;
    let slot = outEdges.get(vKey);
    if (!slot) {
      slot = [];
      outEdges.set(vKey, slot);
    }
    slot.push({ x, y, dir, nx: x + DX[dir], ny: y + DY[dir], used: false });
  };

  for (let y = 0; y < height; y++) {
    const rowOff = y * width;
    for (let x = 0; x < width; x++) {
      if (pixelKeys[rowOff + x] !== colorKey) continue;
      if (!isFill(x, y - 1)) addEdge(x, y, 0);         // top: right
      if (!isFill(x + 1, y)) addEdge(x + 1, y, 1);     // right: down
      if (!isFill(x, y + 1)) addEdge(x + 1, y + 1, 2); // bottom: left
      if (!isFill(x - 1, y)) addEdge(x, y + 1, 3);     // left: up
    }
  }

  const pickNextEdge = (vx, vy, inDir) => {
    const list = outEdges.get(vy * stride + vx);
    if (!list) return null;
    // Right turn keeps filled region strictly on the right side (separates diagonal pinches cleanly)
    const prefs = [(inDir + 1) & 3, inDir, (inDir + 3) & 3, (inDir + 2) & 3];
    for (let p = 0; p < 4; p++) {
      const wantDir = prefs[p];
      for (let i = 0; i < list.length; i++) {
        const e = list[i];
        if (!e.used && e.dir === wantDir) return e;
      }
    }
    return null;
  };

  const contours = [];
  for (const list of outEdges.values()) {
    for (let i = 0; i < list.length; i++) {
      const start = list[i];
      if (start.used) continue;

      const rawPts = [];
      let cur = start;
      let guard = 0;
      const maxSteps = width * height * 4 + 8;

      while (cur && !cur.used && guard++ < maxSteps) {
        cur.used = true;
        rawPts.push({ x: cur.x, y: cur.y });
        if (cur.nx === start.x && cur.ny === start.y) break;
        cur = pickNextEdge(cur.nx, cur.ny, cur.dir);
      }

      if (rawPts.length < 4) continue;

      // Remove collinear intermediate vertices along straight horizontal/vertical edges
      const simplified = [];
      const n = rawPts.length;
      for (let k = 0; k < n; k++) {
        const prev = rawPts[(k - 1 + n) % n];
        const curr = rawPts[k];
        const next = rawPts[(k + 1) % n];
        const sameX = prev.x === curr.x && curr.x === next.x;
        const sameY = prev.y === curr.y && curr.y === next.y;
        if (!sameX && !sameY) simplified.push(curr);
      }

      if (simplified.length >= 4) {
        contours.push(simplified);
      }
    }
  }

  return contours;
}

/**
 * Serializes simplified orthogonal contour loops into compact Android Vector Drawable pathData.
 * Example: M0,0h4v2h-2v2h-2Z
 */
export function contoursToPathData(contours) {
  if (!contours || contours.length === 0) return '';
  let out = '';
  for (let i = 0; i < contours.length; i++) {
    const pts = contours[i];
    if (!pts || pts.length < 3) continue;
    let seg = `M${pts[0].x},${pts[0].y}`;
    for (let j = 1; j < pts.length; j++) {
      const dx = pts[j].x - pts[j - 1].x;
      const dy = pts[j].y - pts[j - 1].y;
      if (dx !== 0 && dy === 0) seg += `h${dx}`;
      else if (dy !== 0 && dx === 0) seg += `v${dy}`;
      else if (dx !== 0 || dy !== 0) seg += `l${dx},${dy}`;
    }
    out += `${seg}Z`;
  }
  return out;
}

/**
 * Converts a pixel RGBA buffer into validated Android Vector Drawable XML.
 * Supports two modes:
 * - 'rects' (default/legacy): disjoint maximal rectangles per unique color.
 * - 'merged': all same-color pixels fused into a single seamless contour object (no internal seams).
 */
export function convertPixelBufferToVectorDrawable(buf, options = {}) {
  const w = Math.max(1, Math.round(Number(buf?.width) || 32));
  const h = Math.max(1, Math.round(Number(buf?.height) || 32));
  const d = buf?.data || new Uint8ClampedArray(w * h * 4);

  const mergeMode = options.mergeMode === 'merged' ? 'merged' : 'rects';
  const alphaThreshold = Math.max(1, Math.min(255, Math.round(Number(options.alphaThreshold ?? 1))));
  const resourceName = sanitizeAndroidResourceName(options.resourceName || 'ic_pixel_art');
  const dpWidth = Math.max(1, Math.min(1024, Math.round(Number(options.dpWidth) || w)));
  const dpHeight = Math.max(1, Math.min(1024, Math.round(Number(options.dpHeight) || h)));
  const includeNames = options.includeNames !== false;
  const minSdk = Number(options.minSdk) || 24;

  const total = w * h;
  const pixelKeys = new Uint32Array(total);
  const colorCounts = new Map();
  let nonEmptyPixels = 0;

  for (let i = 0; i < total; i++) {
    const off = i * 4;
    const a = d[off + 3];
    if (a < alphaThreshold) {
      pixelKeys[i] = 0;
      continue;
    }
    nonEmptyPixels++;
    const key = rgbaKey(d[off], d[off + 1], d[off + 2], a);
    pixelKeys[i] = key >>> 0;
    colorCounts.set(key >>> 0, (colorCounts.get(key >>> 0) || 0) + 1);
  }

  // Sort colors by largest area first (stable visual stacking & readable XML)
  const sortedColors = Array.from(colorCounts.entries()).sort((a, b) => b[1] - a[1]);

  const layers = [];
  let totalRects = 0;
  let totalContours = 0;
  let totalSegments = 0;
  const pathNodes = [];

  for (let i = 0; i < sortedColors.length; i++) {
    const [key, pixelCount] = sortedColors[i];
    const rgba = keyToRgba(key);
    const hex = rgbaToHex(rgba);

    let rects = [];
    let contours = null;
    let pathData = '';

    if (mergeMode === 'merged') {
      contours = traceColorMaskToContours(w, h, key, pixelKeys);
      if (contours.length === 0) continue;
      totalContours += contours.length;
      for (let c = 0; c < contours.length; c++) {
        totalSegments += contours[c].length;
      }
      pathData = contoursToPathData(contours);
    } else {
      rects = mergeColorMaskToRects(w, h, key, pixelKeys);
      if (rects.length === 0) continue;
      totalRects += rects.length;
      pathData = rectsToPathData(rects);
    }

    const isSemiTransparent = rgba.a < 255;
    const fillAlphaAttr = isSemiTransparent ? `\n        android:fillAlpha="${formatAlpha(rgba.a)}"` : '';
    const nameAttr = includeNames ? `\n        android:name="color_${i + 1}_${hex.slice(1).toLowerCase()}"` : '';

    pathNodes.push(
      `    <path${nameAttr}\n        android:fillColor="${escapeXmlAttr(hex)}"${fillAlphaAttr}\n        android:pathData="${pathData}"/>`
    );

    layers.push({
      key,
      hex,
      r: rgba.r,
      g: rgba.g,
      b: rgba.b,
      a: rgba.a,
      alphaRatio: rgba.a / 255,
      pixelCount,
      rects,
      contours,
      pathData,
    });
  }

  const nameLine = includeNames ? `\n    android:name="${escapeXmlAttr(resourceName)}"` : '';
  const body = pathNodes.length > 0 ? `\n${pathNodes.join('\n')}\n` : '\n';
  const xml = [
    `<vector xmlns:android="http://schemas.android.com/apk/res/android"${nameLine}`,
    `    android:width="${dpWidth}dp"`,
    `    android:height="${dpHeight}dp"`,
    `    android:viewportWidth="${w}"`,
    `    android:viewportHeight="${h}">` + body + `</vector>`,
  ].join('\n');

  const validation = validateAndroidVectorDrawableXml(xml, { minSdk });
  const previewSvg = vectorDrawableXmlToPreviewSvg(xml);

  const rawRectBytes = nonEmptyPixels * 24;
  const byteSize = typeof TextEncoder !== 'undefined' ? new TextEncoder().encode(xml).length : xml.length;
  const compactCount = mergeMode === 'merged' ? totalContours : totalRects;
  const reductionPct = nonEmptyPixels > 0
    ? Math.max(0, Math.round((1 - compactCount / nonEmptyPixels) * 100))
    : 0;

  return {
    xml,
    resourceName,
    mergeMode,
    width: w,
    height: h,
    dpWidth,
    dpHeight,
    layers,
    validation,
    previewSvg,
    stats: {
      colorCount: layers.length,
      pathCount: layers.length,
      rectCount: totalRects,
      contourCount: totalContours,
      segmentCount: totalSegments,
      nonEmptyPixels,
      rawRectBytes,
      byteSize,
      reductionPct,
    },
  };
}

/**
 * Converts a Pixel Studio conversion result into editable vector compound path objects
 * positioned accurately over the active artboard.
 */
export function buildVectorObjectsFromPixelResult(result, artboard, layerId) {
  if (!result || !artboard || !Array.isArray(result.layers) || result.layers.length === 0) {
    return [];
  }

  const ox = Number(artboard.x) || 0;
  const oy = Number(artboard.y) || 0;
  const scaleX = (Number(artboard.width) || result.width) / Math.max(1, result.width);
  const scaleY = (Number(artboard.height) || result.height) / Math.max(1, result.height);
  const objects = [];

  for (let i = 0; i < result.layers.length; i++) {
    const layer = result.layers[i];
    let subpaths;

    if (result.mergeMode === 'merged' && Array.isArray(layer.contours) && layer.contours.length > 0) {
      subpaths = layer.contours.map((pts) => ({
        id: createId('sub'),
        closed: true,
        anchors: pts.map((pt) => ({
          x: ox + pt.x * scaleX,
          y: oy + pt.y * scaleY,
          inHandle: null,
          outHandle: null,
          kind: 'corner',
        })),
      }));
    } else {
      subpaths = (layer.rects || []).map((r) => {
        const x1 = ox + r.x * scaleX;
        const y1 = oy + r.y * scaleY;
        const x2 = ox + (r.x + r.w) * scaleX;
        const y2 = oy + (r.y + r.h) * scaleY;
        return {
          id: createId('sub'),
          closed: true,
          anchors: [
            { x: x1, y: y1, inHandle: null, outHandle: null, kind: 'corner' },
            { x: x2, y: y1, inHandle: null, outHandle: null, kind: 'corner' },
            { x: x2, y: y2, inHandle: null, outHandle: null, kind: 'corner' },
            { x: x1, y: y2, inHandle: null, outHandle: null, kind: 'corner' },
          ],
        };
      });
    }

    if (subpaths.length === 0) continue;

    const obj = createCompoundPathObject(
      subpaths,
      artboard.id,
      layerId,
      `Pixel ${layer.hex}`,
      {
        closed: true,
        fillType: 'solid',
        fillColor: layer.hex,
        strokeWidth: 0,
      }
    );
    if (result.mergeMode === 'merged') {
      obj.fillRule = 'nonzero';
    }
    if (layer.a < 255) {
      obj.opacity = Number((layer.a / 255).toFixed(3));
    }
    objects.push(obj);
  }

  return objects;
}

/**
 * Formats byte count into a clean Portuguese human-readable string (e.g., "2,4 KB").
 */
export function formatByteSize(bytes) {
  const n = Math.max(0, Number(bytes) || 0);
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1).replace('.', ',')} KB`;
  return `${(n / (1024 * 1024)).toFixed(2).replace('.', ',')} MB`;
}
