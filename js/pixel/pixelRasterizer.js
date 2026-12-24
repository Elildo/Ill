/**
 * Pixel Studio — Faithful offscreen rasterizer for the active artboard.
 * Reuses exportArtboardToSvg and existing Liquid Glass PNG export pipeline to match
 * the exact visual output of the artboard (gradients, variable widths, opacity, effects).
 */

import { exportArtboardToSvg } from '../export/svgExporter.js';
import {
  exportArtboardToPngBlob,
  hasVisibleLiquidGlassInArtboard,
  patchSvgRootDimensions,
} from '../export/pngExporter.js';
import { applyAlphaAndQuantization, clampGridDim, createPixelBuffer } from './pixelEngine.js';

function loadImageFromBlob(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Não foi possível decodificar a prancha rasterizada.'));
    };
    img.src = url;
  });
}

/**
 * Checks whether an artboard contains any visible drawable object.
 */
export function artboardHasVisibleContent(doc, artboard) {
  if (!doc || !artboard) return false;
  const objs = Object.values(doc.objects || {});
  return objs.some((o) => o && o.artboardId === artboard.id && o.visible !== false && o.kind !== 'guide');
}

/**
 * Captures the active artboard into a crisp high-res reference canvas (with alpha preserved).
 * Returns { canvas, width, height, empty }.
 */
export async function captureArtboardReferenceCanvas(doc, artboard, options = {}) {
  if (!doc || !artboard) {
    throw new Error('Nenhuma prancha ativa disponível.');
  }

  const artW = Math.max(1, Number(artboard.width) || 100);
  const artH = Math.max(1, Number(artboard.height) || 100);
  const maxRefDim = Math.max(256, Math.min(1024, Number(options.maxRefDim) || 512));
  const scaleFactor = Math.min(1, maxRefDim / Math.max(artW, artH));
  const refW = Math.max(1, Math.round(artW * scaleFactor));
  const refH = Math.max(1, Math.round(artH * scaleFactor));
  const transparent = options.transparent !== false;

  const refCanvas = document.createElement('canvas');
  refCanvas.width = refW;
  refCanvas.height = refH;
  const refCtx = refCanvas.getContext('2d', { willReadFrequently: true });
  if (!refCtx) throw new Error('Contexto Canvas 2D indisponível.');

  if (!artboardHasVisibleContent(doc, artboard) && transparent) {
    return { canvas: refCanvas, width: refW, height: refH, empty: true };
  }

  // Use hybrid exporter if artboard has visible Liquid Glass effects
  if (hasVisibleLiquidGlassInArtboard(doc, artboard)) {
    const blob = await exportArtboardToPngBlob(doc, artboard, {
      scale: scaleFactor,
      transparent,
      excludeGuides: true,
    });
    const img = await loadImageFromBlob(blob);
    refCtx.clearRect(0, 0, refW, refH);
    refCtx.drawImage(img, 0, 0, refW, refH);
    return { canvas: refCanvas, width: refW, height: refH, empty: false };
  }

  // Fast direct SVG -> Image -> Canvas path preserving full RGBA alpha
  const rawSvg = exportArtboardToSvg(doc, artboard, {
    transparent,
    excludeGuides: true,
  });
  const patchedSvg = patchSvgRootDimensions(rawSvg, refW, refH);
  const svgBlob = new Blob([patchedSvg], { type: 'image/svg+xml;charset=utf-8' });
  const img = await loadImageFromBlob(svgBlob);
  refCtx.clearRect(0, 0, refW, refH);
  if (!transparent && artboard.background) {
    refCtx.fillStyle = artboard.background;
    refCtx.fillRect(0, 0, refW, refH);
  }
  refCtx.drawImage(img, 0, 0, refW, refH);
  return { canvas: refCanvas, width: refW, height: refH, empty: false };
}

/**
 * Samples the high-resolution reference canvas down into a grid RGBA pixel buffer.
 * samplingMode:
 *   - 'area'      : smooth area averaging (default, balanced fidelity)
 *   - 'nearest'   : crisp nearest-neighbor cell-center sampling (no new intermediate colors)
 *   - 'threshold' : crisp high-contrast alpha binarization (clean icons/silhouettes)
 */
export function sampleReferenceCanvasToBuffer(refCanvas, targetWidth, targetHeight, options = {}) {
  const w = clampGridDim(targetWidth, 32);
  const h = clampGridDim(targetHeight, 32);
  const samplingMode = options.samplingMode || 'area';
  const alphaThreshold = Math.max(1, Math.min(255, Math.round(Number(options.alphaThreshold ?? 1))));
  const maxColors = Math.round(Number(options.maxColors ?? 0));

  if (!refCanvas || refCanvas.width === 0 || refCanvas.height === 0) {
    return createPixelBuffer(w, h);
  }

  const outCanvas = document.createElement('canvas');
  outCanvas.width = w;
  outCanvas.height = h;
  const ctx = outCanvas.getContext('2d', { willReadFrequently: true });
  ctx.clearRect(0, 0, w, h);

  if (samplingMode === 'nearest') {
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(refCanvas, 0, 0, w, h);
  } else {
    // Progressive 2x downsampling prevents aliasing moire when shrinking large artboards
    let curCanvas = refCanvas;
    let curW = refCanvas.width;
    let curH = refCanvas.height;
    const tempList = [];

    while (curW / 2 > w && curH / 2 > h) {
      const nextW = Math.max(w, Math.floor(curW / 2));
      const nextH = Math.max(h, Math.floor(curH / 2));
      const step = document.createElement('canvas');
      step.width = nextW;
      step.height = nextH;
      const sCtx = step.getContext('2d');
      sCtx.imageSmoothingEnabled = true;
      sCtx.imageSmoothingQuality = 'high';
      sCtx.drawImage(curCanvas, 0, 0, nextW, nextH);
      tempList.push(step);
      curCanvas = step;
      curW = nextW;
      curH = nextH;
    }

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(curCanvas, 0, 0, w, h);
    for (const tc of tempList) {
      tc.width = 0;
      tc.height = 0;
    }
  }

  const imageData = ctx.getImageData(0, 0, w, h);
  const data = new Uint8ClampedArray(imageData.data);

  if (samplingMode === 'threshold') {
    const cutoff = Math.max(16, Math.min(240, alphaThreshold > 1 ? alphaThreshold : 128));
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] >= cutoff) {
        data[i + 3] = 255;
      } else {
        data[i] = 0;
        data[i + 1] = 0;
        data[i + 2] = 0;
        data[i + 3] = 0;
      }
    }
  }

  const rawBuf = { width: w, height: h, data };
  if (maxColors > 0 || (samplingMode !== 'threshold' && alphaThreshold > 1)) {
    return applyAlphaAndQuantization(rawBuf, { alphaThreshold, maxColors });
  }
  return rawBuf;
}
