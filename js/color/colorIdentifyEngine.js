import {
  clampAlpha,
  clampByte,
  colorDistance,
  createSwatchEntry,
  formatHex,
  parseColorString,
} from './colorEngine.js';
import { getCollectDescendants } from '../core/objectManager.js';
import { exportArtboardToSvg, resolveColorWithVars } from '../export/svgExporter.js';
import { getPatternColors } from '../pattern/patternEngine.js';
import { normalizeTextConfig } from '../typography/richTextEngine.js';
import { computeCumulativeWorldMatrix, computeObjectLocalTightBox } from '../geometry/liquidGlassEngine.js';

const SLICE_BUDGET_MS = 6;

function nowMs() {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function createAbortError() {
  const err = new Error('Análise de cores cancelada.');
  err.name = 'AbortError';
  return err;
}

function checkAborted(signal) {
  if (signal?.aborted) {
    throw createAbortError();
  }
}

function yieldToMainThread() {
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      resolve();
    };
    const timer = setTimeout(finish, 12);
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => {
        clearTimeout(timer);
        finish();
      });
    }
  });
}

function clampPrecision(val) {
  const n = Number(val);
  if (!Number.isFinite(n)) return 60;
  return Math.max(1, Math.min(100, Math.round(n)));
}

/**
 * Maps a unified precision slider (1..100) to scan resolution, chunk size,
 * channel quantization depth, pixel stride, and perceptual color merge tolerance.
 */
export function computeIdentifySettings(precisionInput = 60, overrides = {}) {
  const precision = clampPrecision(precisionInput);
  const t = (precision - 1) / 99; // 0..1

  const maxSide = Math.round(96 + t * (900 - 96));
  const pixelStep = precision >= 75 ? 1 : precision >= 40 ? 2 : 3;
  const bucketBits = precision >= 78 ? 6 : 5;
  const defaultThreshold = Math.round(62 - t * 52); // 62 (coarse) -> 10 (ultra-fine)
  const threshold = Number.isFinite(Number(overrides.threshold))
    ? Math.max(4, Math.min(90, Number(overrides.threshold)))
    : Math.max(6, Math.min(72, defaultThreshold));
  const maxColors = Math.max(2, Math.min(24, Math.round(Number(overrides.maxColors) || 10)));
  const chunkRows = Math.max(8, Math.min(64, Math.round(Number(overrides.chunkRows) || (precision >= 75 ? 24 : 32))));
  const minAlpha = overrides.ignoreNearTransparent === false ? 0.02 : 0.12;

  let tierLabel = 'Balanceada';
  if (precision < 30) tierLabel = 'Rápida';
  else if (precision < 65) tierLabel = 'Balanceada';
  else if (precision < 88) tierLabel = 'Alta';
  else tierLabel = 'Ultra fina';

  return {
    precision,
    tierLabel,
    maxSide,
    pixelStep,
    bucketBits,
    threshold,
    maxColors,
    chunkRows,
    minAlpha,
    ignoreNearTransparent: overrides.ignoreNearTransparent !== false,
  };
}

/**
 * Pure, non-blocking chunked RGBA color analyzer.
 * Processes horizontal row strips (chunks), yielding back to the main thread when
 * slice time reaches 6ms, supporting instant cancellation via AbortSignal.
 */
export async function analyzeRgbaBufferByChunks(rgba, width, height, options = {}) {
  const w = Math.max(0, Math.floor(width || 0));
  const h = Math.max(0, Math.floor(height || 0));
  const signal = options.signal;
  const onProgress = typeof options.onProgress === 'function' ? options.onProgress : null;
  const settings = computeIdentifySettings(options.precision ?? 60, options);
  const { pixelStep, bucketBits, threshold, maxColors, chunkRows, minAlpha } = settings;

  checkAborted(signal);
  if (!rgba || w === 0 || h === 0) {
    return {
      colors: [],
      stats: {
        width: w,
        height: h,
        totalPixels: 0,
        analyzedPixels: 0,
        chunksProcessed: 0,
        totalChunks: 0,
        uniqueBuckets: 0,
        elapsedMs: 0,
        ...settings,
      },
    };
  }

  const startMs = nowMs();
  const shift = 8 - bucketBits;
  const maskBits = (1 << bucketBits) - 1;
  const buckets = new Map();
  const totalChunks = Math.max(1, Math.ceil(h / chunkRows));
  const minAlpha255 = Math.max(1, Math.round(minAlpha * 255));

  let analyzedPixels = 0;
  let chunksProcessed = 0;
  let sliceStartMs = startMs;

  for (let yStart = 0; yStart < h; yStart += chunkRows) {
    checkAborted(signal);
    const yEnd = Math.min(h, yStart + chunkRows);

    for (let y = yStart; y < yEnd; y += pixelStep) {
      const rowOffset = y * w * 4;
      for (let x = 0; x < w; x += pixelStep) {
        const i = rowOffset + x * 4;
        const aByte = rgba[i + 3];
        if (aByte < minAlpha255) continue;
        const r = rgba[i];
        const g = rgba[i + 1];
        const b = rgba[i + 2];
        const aWeight = aByte / 255;

        const key = (((r >> shift) & maskBits) << (bucketBits * 2))
          | (((g >> shift) & maskBits) << bucketBits)
          | ((b >> shift) & maskBits);

        let entry = buckets.get(key);
        if (!entry) {
          entry = { sumR: 0, sumG: 0, sumB: 0, sumA: 0, count: 0, weight: 0 };
          buckets.set(key, entry);
        }
        entry.sumR += r * aWeight;
        entry.sumG += g * aWeight;
        entry.sumB += b * aWeight;
        entry.sumA += aWeight;
        entry.weight += aWeight;
        entry.count += 1;
        analyzedPixels += 1;
      }
    }

    chunksProcessed += 1;
    if (onProgress) {
      const pct = Math.min(0.84, (chunksProcessed / totalChunks) * 0.84);
      onProgress({
        stage: 'chunks',
        progress: pct,
        chunkIndex: chunksProcessed,
        totalChunks,
        yStart,
        yEnd,
        height: h,
        analyzedPixels,
        uniqueBuckets: buckets.size,
        label: `Analisando bloco ${chunksProcessed}/${totalChunks} (${analyzedPixels.toLocaleString('pt-BR')} px)...`,
      });
    }

    if (yEnd < h && nowMs() - sliceStartMs >= SLICE_BUDGET_MS) {
      await yieldToMainThread();
      sliceStartMs = nowMs();
    }
  }

  checkAborted(signal);
  if (onProgress) {
    onProgress({
      stage: 'cluster',
      progress: 0.9,
      chunkIndex: totalChunks,
      totalChunks,
      analyzedPixels,
      uniqueBuckets: buckets.size,
      label: 'Agrupando tons dominantes...',
    });
  }

  const sorted = Array.from(buckets.values())
    .map((e) => {
      const denom = Math.max(1e-6, e.weight);
      return {
        r: clampByte(e.sumR / denom),
        g: clampByte(e.sumG / denom),
        b: clampByte(e.sumB / denom),
        a: clampAlpha(e.sumA / Math.max(1, e.count)),
        weight: e.weight,
        count: e.count,
      };
    })
    .sort((a, b) => b.weight - a.weight);

  const clusters = [];
  for (let i = 0; i < sorted.length; i++) {
    const c = sorted[i];
    let match = null;
    for (let j = 0; j < clusters.length; j++) {
      if (colorDistance(clusters[j], c) < threshold) {
        match = clusters[j];
        break;
      }
    }
    if (match) {
      const tot = match.weight + c.weight;
      match.r = clampByte((match.r * match.weight + c.r * c.weight) / tot);
      match.g = clampByte((match.g * match.weight + c.g * c.weight) / tot);
      match.b = clampByte((match.b * match.weight + c.b * c.weight) / tot);
      match.a = clampAlpha((match.a * match.weight + c.a * c.weight) / tot);
      match.weight = tot;
      match.count += c.count;
    } else {
      clusters.push({ ...c });
    }
    if (i > 0 && i % 800 === 0 && nowMs() - sliceStartMs >= SLICE_BUDGET_MS) {
      checkAborted(signal);
      await yieldToMainThread();
      sliceStartMs = nowMs();
    }
  }

  const topClusters = clusters
    .sort((a, b) => b.weight - a.weight)
    .slice(0, maxColors);
  const topTotalWeight = topClusters.reduce((acc, c) => acc + c.weight, 0) || 1;
  const totalWeightAll = clusters.reduce((acc, c) => acc + c.weight, 0) || 1;

  const colors = topClusters.map((cl) => {
    const rgbaObj = { r: cl.r, g: cl.g, b: cl.b, a: cl.a > 0.96 ? 1 : Number(cl.a.toFixed(2)) };
    const hex = formatHex(rgbaObj, { includeHash: true, includeAlpha: false });
    const entry = createSwatchEntry(rgbaObj, hex);
    const sharePct = Number(((cl.weight / totalWeightAll) * 100).toFixed(1));
    const relativePct = Number(((cl.weight / topTotalWeight) * 100).toFixed(1));
    return {
      ...entry,
      hex,
      rgba: rgbaObj,
      weight: cl.weight,
      count: cl.count,
      sharePct,
      relativePct,
    };
  });

  const elapsedMs = Math.max(1, Math.round(nowMs() - startMs));
  const stats = {
    width: w,
    height: h,
    totalPixels: w * h,
    analyzedPixels,
    chunksProcessed,
    totalChunks,
    uniqueBuckets: buckets.size,
    elapsedMs,
    ...settings,
  };

  if (onProgress) {
    onProgress({
      stage: 'done',
      progress: 1,
      chunkIndex: totalChunks,
      totalChunks,
      analyzedPixels,
      uniqueBuckets: buckets.size,
      label: `${colors.length} cor(es) identificada(s) em ${elapsedMs} ms`,
    });
  }

  return { colors, stats };
}

function collectFallbackVectorColors(doc, targetObj) {
  const map = new Map();
  const add = (colorStr, opacity = 1, weight = 10) => {
    const parsed = parseColorString(colorStr, opacity);
    if (!parsed.ok || parsed.a < 0.05) return;
    const rgbaObj = { r: parsed.r, g: parsed.g, b: parsed.b, a: 1 };
    const hex = formatHex(rgbaObj, { includeHash: true, includeAlpha: false });
    const prev = map.get(hex);
    if (prev) prev.weight += weight;
    else map.set(hex, { ...createSwatchEntry(rgbaObj, hex), hex, rgba: rgbaObj, weight, count: 1 });
  };

  const ids = getCollectDescendants(doc, targetObj.id);
  ids.forEach((id) => {
    const obj = doc.objects?.[id];
    if (!obj || obj.visible === false) return;
    const op = clampAlpha(obj.opacity ?? 1);
    if (obj.fill?.type === 'solid') {
      add(resolveColorWithVars(doc, obj.fill.color, obj.bindings?.fillColorVarId), (obj.fill.opacity ?? 1) * op, 40);
    } else if (obj.fill?.type === 'linear' || obj.fill?.type === 'radial') {
      (obj.fill.gradientStops || []).forEach((st) => add(st.color, (st.opacity ?? 1) * (obj.fill.opacity ?? 1) * op, 20));
    } else if (obj.fill?.type === 'pattern') {
      const pat = obj.fill.patternId ? (doc.patterns?.[obj.fill.patternId] || obj.fill.patternSnapshot) : null;
      if (pat) getPatternColors(pat).forEach((c) => add(c, (obj.fill.opacity ?? 1) * op, 18));
      else {
        add(obj.fill.patternColor, (obj.fill.opacity ?? 1) * op, 18);
        add(obj.fill.patternBg, (obj.fill.opacity ?? 1) * op, 14);
      }
    }
    if (obj.stroke && (obj.stroke.width || 0) > 0) {
      add(resolveColorWithVars(doc, obj.stroke.color, obj.bindings?.strokeColorVarId), (obj.stroke.opacity ?? 1) * op, 15);
    }
    if (obj.kind === 'text' && obj.text) {
      normalizeTextConfig(obj.text);
      (obj.text.runs || []).forEach((r) => {
        add(r.style?.color || obj.text.color, (r.style?.opacity ?? 1) * op, Math.max(8, (r.text || '').length * 2));
        if (r.style?.backgroundColor) add(r.style.backgroundColor, op, 12);
      });
      if (obj.text.fillMode === 'gradient') {
        (obj.text.gradientStops || []).forEach((st) => add(st.color, (st.opacity ?? 1) * op, 18));
      }
    }
    if (obj.liquidGlass?.enabled) {
      add(obj.liquidGlass.tintColor, Math.max(0.25, obj.liquidGlass.tintOpacity ?? 0.25), 14);
      add(obj.liquidGlass.edgeColor, Math.max(0.25, obj.liquidGlass.edgeOpacity ?? 0.5), 10);
    }
  });

  const list = Array.from(map.values()).sort((a, b) => b.weight - a.weight);
  const tot = list.reduce((s, x) => s + x.weight, 0) || 1;
  return list.map((x) => ({
    ...x,
    sharePct: Number(((x.weight / tot) * 100).toFixed(1)),
    relativePct: Number(((x.weight / tot) * 100).toFixed(1)),
  }));
}

function loadHtmlImage(src, signal) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    if (!/^data:|^blob:/i.test(String(src))) {
      img.crossOrigin = 'anonymous';
    }
    img.onload = () => {
      if (signal?.aborted) reject(createAbortError());
      else resolve(img);
    };
    img.onerror = () => reject(new Error('Não foi possível carregar os pixels da imagem.'));
    img.src = src;
  });
}

function computeTargetWorldBounds(doc, targetObj) {
  const localBox = computeObjectLocalTightBox(targetObj, doc);
  const wm = computeCumulativeWorldMatrix(targetObj, doc, 0, 0);
  const corners = [
    { x: localBox.minX, y: localBox.minY },
    { x: localBox.maxX, y: localBox.minY },
    { x: localBox.maxX, y: localBox.maxY },
    { x: localBox.minX, y: localBox.maxY },
  ].map((p) => ({
    x: wm[0] * p.x + wm[2] * p.y + wm[4],
    y: wm[1] * p.x + wm[3] * p.y + wm[5],
  }));
  const strokePad = Math.max(4, Number(targetObj.stroke?.width || 0) + 8);
  const minX = Math.min(...corners.map((c) => c.x)) - strokePad;
  const minY = Math.min(...corners.map((c) => c.y)) - strokePad;
  const maxX = Math.max(...corners.map((c) => c.x)) + strokePad;
  const maxY = Math.max(...corners.map((c) => c.y)) + strokePad;
  return {
    x: minX,
    y: minY,
    width: Math.max(8, maxX - minX),
    height: Math.max(8, maxY - minY),
  };
}

function buildTargetObjectLabel(targetObj) {
  if (!targetObj) return 'Seleção';
  if (targetObj.name) return targetObj.name;
  const map = {
    image: 'Imagem',
    shape: 'Forma',
    path: 'Caminho',
    text: 'Texto',
    group: 'Grupo',
    symbolInstance: 'Símbolo',
  };
  return map[targetObj.kind] || 'Objeto';
}

function buildTargetKindLabel(targetObj) {
  if (!targetObj) return 'Objeto';
  if (targetObj.kind === 'image') return 'Imagem';
  if (targetObj.kind === 'text') return 'Texto';
  if (targetObj.kind === 'group') return 'Grupo';
  if (targetObj.kind === 'path') return 'Caminho';
  if (targetObj.kind === 'shape') return 'Forma';
  return 'Objeto';
}

/**
 * Rasterizes a selected image or vector/text/group/glass object into an offscreen RGBA buffer
 * scaled smoothly according to the requested precision setting.
 */
export async function rasterizeObjectOrImageForIdentify(doc, targetObj, options = {}) {
  const signal = options.signal;
  const settings = computeIdentifySettings(options.precision ?? 60, options);
  const maxSide = settings.maxSide;
  const fallbackColors = collectFallbackVectorColors(doc, targetObj);
  const imgSrc = targetObj?.src || targetObj?.image?.src || '';

  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    return {
      canvas: null,
      width: 0,
      height: 0,
      imageData: null,
      sourceType: 'vector-fallback',
      fallbackColors,
      targetName: buildTargetObjectLabel(targetObj),
      targetKind: buildTargetKindLabel(targetObj),
    };
  }

  // Case 1: Direct raster image object (reads native pixels respecting crop!)
  if (targetObj.kind === 'image' && imgSrc) {
    try {
      const img = await loadHtmlImage(imgSrc, signal);
      checkAborted(signal);
      const natW = Math.max(1, img.naturalWidth || img.width || 1);
      const natH = Math.max(1, img.naturalHeight || img.height || 1);
      const crop = targetObj.crop || { x: 0, y: 0, width: 1, height: 1 };
      const sx = Math.max(0, Math.min(natW - 1, crop.x * natW));
      const sy = Math.max(0, Math.min(natH - 1, crop.y * natH));
      const sw = Math.max(1, Math.min(natW - sx, (crop.width ?? 1) * natW));
      const sh = Math.max(1, Math.min(natH - sy, (crop.height ?? 1) * natH));
      const scale = Math.min(1, maxSide / Math.max(sw, sh));
      const cw = Math.max(8, Math.round(sw * scale));
      const ch = Math.max(8, Math.round(sh * scale));

      const canvas = document.createElement('canvas');
      canvas.width = cw;
      canvas.height = ch;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.clearRect(0, 0, cw, ch);
      ctx.drawImage(img, sx, sy, sw, sh, 0, 0, cw, ch);
      const imageData = ctx.getImageData(0, 0, cw, ch);
      return {
        canvas,
        width: cw,
        height: ch,
        imageData,
        sourceType: 'image',
        fallbackColors,
        targetName: buildTargetObjectLabel(targetObj),
        targetKind: 'Imagem',
      };
    } catch (err) {
      if (err?.name === 'AbortError') throw err;
      // Fall through to SVG / vector fallback on CORS or decode error
    }
  }

  // Case 2: Any vector, text, path, group, pattern, or Liquid Glass object
  try {
    const bounds = computeTargetWorldBounds(doc, targetObj);
    const virtualArt = {
      id: targetObj.artboardId || '__identify_art__',
      name: 'Identify',
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
      background: 'transparent',
    };
    const svgMarkup = exportArtboardToSvg(doc, virtualArt, {
      transparent: true,
      excludeGuides: true,
      onlyRootIds: new Set([targetObj.id]),
      skipLighting: true,
    });
    const scale = Math.min(2, maxSide / Math.max(bounds.width, bounds.height));
    const cw = Math.max(16, Math.round(bounds.width * scale));
    const ch = Math.max(16, Math.round(bounds.height * scale));
    const patchedSvg = svgMarkup.replace(/<svg\b([^>]*)>/i, (m, attrs) => {
      let next = attrs;
      next = /\bwidth\s*=\s*['"][^'"]*['"]/i.test(next)
        ? next.replace(/\bwidth\s*=\s*['"][^'"]*['"]/i, `width="${cw}"`)
        : `${next} width="${cw}"`;
      next = /\bheight\s*=\s*['"][^'"]*['"]/i.test(next)
        ? next.replace(/\bheight\s*=\s*['"][^'"]*['"]/i, `height="${ch}"`)
        : `${next} height="${ch}"`;
      return `<svg${next}>`;
    });

    const blob = new Blob([patchedSvg], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    try {
      const img = await loadHtmlImage(url, signal);
      checkAborted(signal);
      const canvas = document.createElement('canvas');
      canvas.width = cw;
      canvas.height = ch;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.clearRect(0, 0, cw, ch);
      ctx.drawImage(img, 0, 0, cw, ch);
      const imageData = ctx.getImageData(0, 0, cw, ch);
      return {
        canvas,
        width: cw,
        height: ch,
        imageData,
        sourceType: 'object-svg',
        fallbackColors,
        targetName: buildTargetObjectLabel(targetObj),
        targetKind: buildTargetKindLabel(targetObj),
      };
    } finally {
      URL.revokeObjectURL(url);
    }
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    return {
      canvas: null,
      width: 0,
      height: 0,
      imageData: null,
      sourceType: 'vector-fallback',
      fallbackColors,
      targetName: buildTargetObjectLabel(targetObj),
      targetKind: buildTargetKindLabel(targetObj),
    };
  }
}

/**
 * Full read-only automated chunked color identification pipeline for a selected object/image.
 * NEVER auto-saves palettes — caller persists only when the user explicitly clicks "Salvar paleta".
 */
export async function identifyColorsFromTarget(doc, targetObj, options = {}) {
  const signal = options.signal;
  const onProgress = typeof options.onProgress === 'function' ? options.onProgress : null;
  const onPreviewReady = typeof options.onPreviewReady === 'function' ? options.onPreviewReady : null;

  checkAborted(signal);
  if (onProgress) {
    onProgress({ stage: 'prepare', progress: 0.03, label: 'Preparando imagem/objeto para análise...' });
  }

  const raster = await rasterizeObjectOrImageForIdentify(doc, targetObj, options);
  checkAborted(signal);

  if (onPreviewReady && raster.canvas) {
    onPreviewReady(raster.canvas, raster);
  }

  if (!raster.imageData) {
    const settings = computeIdentifySettings(options.precision ?? 60, options);
    const colors = (raster.fallbackColors || []).slice(0, settings.maxColors);
    return {
      colors,
      stats: {
        width: 0,
        height: 0,
        totalPixels: 0,
        analyzedPixels: 0,
        chunksProcessed: 0,
        totalChunks: 0,
        uniqueBuckets: colors.length,
        elapsedMs: 1,
        ...settings,
      },
      previewCanvas: null,
      targetName: raster.targetName,
      targetKind: raster.targetKind,
      sourceType: 'vector-fallback',
    };
  }

  const { colors, stats } = await analyzeRgbaBufferByChunks(
    raster.imageData.data,
    raster.width,
    raster.height,
    { ...options, signal, onProgress }
  );

  // If SVG had zero opaque pixels (e.g., pure invisible filter/empty group), use vector metadata fallback
  const finalColors = colors.length > 0 ? colors : (raster.fallbackColors || []).slice(0, stats.maxColors);
  return {
    colors: finalColors,
    stats,
    previewCanvas: raster.canvas,
    targetName: raster.targetName,
    targetKind: raster.targetKind,
    sourceType: colors.length > 0 ? raster.sourceType : 'vector-fallback',
  };
}
