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
 * Converts a pixel RGBA buffer into validated Android Vector Drawable XML
 * using exact greedy maximal rectangle merging per unique RGBA color.
 */
export function convertPixelBufferToVectorDrawable(buf, options = {}) {
  const w = Math.max(1, Math.round(Number(buf?.width) || 32));
  const h = Math.max(1, Math.round(Number(buf?.height) || 32));
  const d = buf?.data || new Uint8ClampedArray(w * h * 4);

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
    // Guarantee non-zero sentinel for opaque/visible pixels by using Map
    pixelKeys[i] = key >>> 0;
    colorCounts.set(key >>> 0, (colorCounts.get(key >>> 0) || 0) + 1);
  }

  // Sort colors by largest area first (stable visual stacking & readable XML)
  const sortedColors = Array.from(colorCounts.entries()).sort((a, b) => b[1] - a[1]);

  const layers = [];
  let totalRects = 0;
  const pathNodes = [];

  for (let i = 0; i < sortedColors.length; i++) {
    const [key, pixelCount] = sortedColors[i];
    const rgba = keyToRgba(key);
    const hex = rgbaToHex(rgba);
    const rects = mergeColorMaskToRects(w, h, key, pixelKeys);
    if (rects.length === 0) continue;

    totalRects += rects.length;
    const pathData = rectsToPathData(rects);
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
  const reductionPct = nonEmptyPixels > 0
    ? Math.max(0, Math.round((1 - totalRects / nonEmptyPixels) * 100))
    : 0;

  return {
    xml,
    resourceName,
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
    const subpaths = layer.rects.map((r) => {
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
