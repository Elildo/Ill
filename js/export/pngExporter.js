import { exportArtboardToSvg } from './svgExporter.js';
import {
  buildSceneGlassPlan,
  GlassObjectMaskCache,
} from '../renderer/liquidGlassSharedBackdrop.js';
import {
  buildSceneDependencyGraph,
  planExportTiles,
} from '../renderer/renderCore.js';
import { LiquidGlassWebGLRenderer } from '../renderer/liquidGlassWebGLRenderer.js';
import { LiquidGlassCanvas2DRenderer } from '../renderer/liquidGlassCanvas2DRenderer.js';
import { getVisibleLightsForArtboard } from '../renderer/lightingSvgComposer.js';

const PNG_SIG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
const MAX_IDAT_BYTES = 65536;
const FRAME_BUDGET_MS = 6;
const MAX_GLASS_EXPORT_DIM = 2048;

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32Bytes(buf, start = 0, end = buf.length) {
  let c = 0xffffffff;
  for (let i = start; i < end; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function nowMs() {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function createAbortError() {
  const err = new Error('Exportação PNG cancelada.');
  err.name = 'AbortError';
  return err;
}

function checkAborted(signal) {
  if (signal?.aborted) {
    throw createAbortError();
  }
}

/**
 * Yields back to the browser main loop without stalling in background tabs.
 */
export function yieldToMainThread() {
  return new Promise((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    const timer = setTimeout(done, 16);
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => {
        clearTimeout(timer);
        done();
      });
    }
  });
}

function makePngChunk(typeStr, data) {
  const len = data ? data.length : 0;
  const out = new Uint8Array(12 + len);
  out[0] = (len >>> 24) & 0xff;
  out[1] = (len >>> 16) & 0xff;
  out[2] = (len >>> 8) & 0xff;
  out[3] = len & 0xff;
  for (let i = 0; i < 4; i++) out[4 + i] = typeStr.charCodeAt(i);
  if (len > 0) out.set(data, 8);
  const crc = crc32Bytes(out, 4, 8 + len);
  out[8 + len] = (crc >>> 24) & 0xff;
  out[9 + len] = (crc >>> 16) & 0xff;
  out[10 + len] = (crc >>> 8) & 0xff;
  out[11 + len] = crc & 0xff;
  return out;
}

function buildPngIhdrChunk(width, height) {
  const ihdr = new Uint8Array(13);
  ihdr[0] = (width >>> 24) & 0xff;
  ihdr[1] = (width >>> 16) & 0xff;
  ihdr[2] = (width >>> 8) & 0xff;
  ihdr[3] = width & 0xff;
  ihdr[4] = (height >>> 24) & 0xff;
  ihdr[5] = (height >>> 16) & 0xff;
  ihdr[6] = (height >>> 8) & 0xff;
  ihdr[7] = height & 0xff;
  ihdr[8] = 8; // 8-bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  return makePngChunk('IHDR', ihdr);
}

/**
 * Updates only the root <svg> width/height attributes to exact pixel output dimensions
 * while keeping viewBox untouched so 1x..4x rasterization stays sharp across tile chunks.
 */
export function patchSvgRootDimensions(svgString, targetWidth, targetHeight) {
  const w = Math.max(1, Math.round(targetWidth));
  const h = Math.max(1, Math.round(targetHeight));
  return String(svgString).replace(/<svg\b([^>]*)>/i, (fullMatch, attrs) => {
    let nextAttrs = attrs;
    if (/\bwidth\s*=\s*(['"])[^'"]*\1/i.test(nextAttrs)) {
      nextAttrs = nextAttrs.replace(/\bwidth\s*=\s*(['"])[^'"]*\1/i, `width="${w}"`);
    } else {
      nextAttrs += ` width="${w}"`;
    }
    if (/\bheight\s*=\s*(['"])[^'"]*\1/i.test(nextAttrs)) {
      nextAttrs = nextAttrs.replace(/\bheight\s*=\s*(['"])[^'"]*\1/i, `height="${h}"`);
    } else {
      nextAttrs += ` height="${h}"`;
    }
    return `<svg${nextAttrs}>`;
  });
}

/**
 * Builds spatial tile chunks covering (width x height) for non-blocking SVG rasterization.
 */
export function buildRasterTileChunks(width, height, chunkSize = 512) {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  const size = Math.max(128, Math.round(chunkSize));
  const tiles = [];
  for (let y = 0; y < h; y += size) {
    const th = Math.min(size, h - y);
    for (let x = 0; x < w; x += size) {
      const tw = Math.min(size, w - x);
      tiles.push({ x, y, width: tw, height: th });
    }
  }
  return tiles;
}

/**
 * Computes a GPU/memory-safe working resolution preserving aspect ratio.
 */
export function computeSafeExportDimensions(targetW, targetH, maxDim = MAX_GLASS_EXPORT_DIM) {
  const w = Math.max(1, Math.round(targetW));
  const h = Math.max(1, Math.round(targetH));
  const limit = Math.max(256, Math.round(maxDim));
  const maxSide = Math.max(w, h);
  if (maxSide <= limit) {
    return { width: w, height: h, factor: 1 };
  }
  const factor = limit / maxSide;
  return {
    width: Math.max(1, Math.round(w * factor)),
    height: Math.max(1, Math.round(h * factor)),
    factor,
  };
}

/**
 * Quickly checks whether an artboard contains any visible Liquid Glass object or group.
 */
export function hasVisibleLiquidGlassInArtboard(doc, artboard) {
  if (!doc || !artboard) return false;
  const plan = buildSceneGlassPlan(doc, [artboard]);
  return Boolean(plan?.hasGlass);
}

/**
 * Streams RGBA row strips through CompressionStream('deflate') into standard PNG IDAT chunks
 * without allocating a single monolithic raw pixel buffer or blocking the main thread.
 */
export async function encodeRgbaProviderToPngBlobChunked(width, height, readRgbaStrip, options = {}) {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  const signal = options.signal;
  const onProgress = typeof options.onProgress === 'function' ? options.onProgress : null;
  const progressStart = Number.isFinite(options.progressStart) ? options.progressStart : 0.65;
  const progressEnd = Number.isFinite(options.progressEnd) ? options.progressEnd : 1.0;
  const rowBytes = w * 4;
  const stride = 1 + rowBytes;
  const stripRows = Math.max(
    16,
    Math.min(128, Number(options.stripRows) || Math.floor((1.5 * 1024 * 1024) / Math.max(1, stride)))
  );

  checkAborted(signal);
  if (typeof CompressionStream === 'undefined') {
    throw new Error('CompressionStream indisponível.');
  }

  const cs = new CompressionStream('deflate');
  const writer = cs.writable.getWriter();
  const reader = cs.readable.getReader();
  const idatChunks = [];

  const readerTask = (async () => {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value || value.length === 0) continue;
      for (let off = 0; off < value.length; off += MAX_IDAT_BYTES) {
        const end = Math.min(off + MAX_IDAT_BYTES, value.length);
        idatChunks.push(makePngChunk('IDAT', value.subarray(off, end)));
      }
    }
  })();

  let sliceStartMs = nowMs();
  try {
    for (let y = 0; y < h; y += stripRows) {
      checkAborted(signal);
      const rows = Math.min(stripRows, h - y);
      const rgba = await readRgbaStrip(y, rows);
      const filtered = new Uint8Array(rows * stride);
      for (let r = 0; r < rows; r++) {
        const dst = r * stride;
        const src = r * rowBytes;
        filtered[dst] = 0; // PNG filter type 0 (None)
        filtered.set(rgba.subarray(src, src + rowBytes), dst + 1);
      }

      await writer.write(filtered);

      if (onProgress) {
        const ratio = Math.min(1, (y + rows) / h);
        const pct = progressStart + ratio * (progressEnd - progressStart);
        onProgress({
          stage: 'encode',
          progress: pct,
          label: `Comprimindo PNG... ${Math.round(pct * 100)}%`,
        });
      }

      if (y + rows < h && nowMs() - sliceStartMs >= FRAME_BUDGET_MS) {
        await yieldToMainThread();
        sliceStartMs = nowMs();
      }
    }
    await writer.close();
    await readerTask;
  } catch (err) {
    try { await writer.abort(err); } catch { /* ignore */ }
    try { await reader.cancel(err); } catch { /* ignore */ }
    throw err;
  }

  checkAborted(signal);
  const ihdrChunk = buildPngIhdrChunk(w, h);
  const iendChunk = makePngChunk('IEND', new Uint8Array(0));
  return new Blob([PNG_SIG, ihdrChunk, ...idatChunks, iendChunk], { type: 'image/png' });
}

async function decodeSvgToImage(svgMarkup, targetW, targetH, signal) {
  const patched = patchSvgRootDimensions(svgMarkup, targetW, targetH);
  const svgBlob = new Blob([patched], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(svgBlob);
  try {
    const img = await new Promise((resolve, reject) => {
      const i = new Image();
      i.decoding = 'async';
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error('Falha ao rasterizar camada SVG para PNG.'));
      i.src = url;
    });
    if (typeof img.decode === 'function') {
      await img.decode().catch(() => {});
    }
    checkAborted(signal);
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function drawImageTiledNonBlocking(ctx, img, targetW, targetH, options = {}) {
  const {
    chunkSize = 512,
    bgColor = null,
    signal,
    onTileProgress = null,
  } = options;
  const tiles = buildRasterTileChunks(targetW, targetH, chunkSize);
  const totalTiles = tiles.length;
  let sliceStartMs = nowMs();

  for (let idx = 0; idx < totalTiles; idx++) {
    checkAborted(signal);
    const tile = tiles[idx];
    if (bgColor) {
      ctx.fillStyle = bgColor;
      ctx.fillRect(tile.x, tile.y, tile.width, tile.height);
    }
    ctx.drawImage(
      img,
      tile.x, tile.y, tile.width, tile.height,
      tile.x, tile.y, tile.width, tile.height
    );
    if (onTileProgress) {
      onTileProgress(idx + 1, totalTiles);
    }
    if (idx + 1 < totalTiles && nowMs() - sliceStartMs >= FRAME_BUDGET_MS) {
      await yieldToMainThread();
      sliceStartMs = nowMs();
    }
  }
}

async function encodeCanvasToPngBlob(canvas, ctx, targetW, targetH, options = {}) {
  const { signal, onProgress, progressStart = 0.72, progressEnd = 1.0 } = options;
  checkAborted(signal);
  if (typeof CompressionStream !== 'undefined') {
    return await encodeRgbaProviderToPngBlobChunked(
      targetW,
      targetH,
      (yStart, rows) => ctx.getImageData(0, yStart, targetW, rows).data,
      { signal, onProgress, progressStart, progressEnd }
    );
  }
  if (onProgress) {
    onProgress({ stage: 'encode', progress: 0.9, label: 'Gerando arquivo PNG...' });
  }
  await yieldToMainThread();
  const pngBlob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png', 1));
  if (!pngBlob) throw new Error('Falha ao gerar arquivo PNG.');
  if (onProgress) {
    onProgress({ stage: 'done', progress: 1, label: 'PNG concluído!' });
  }
  return pngBlob;
}

/**
 * Non-blocking hybrid PNG exporter for artboards containing Liquid Glass objects:
 * - Renders pure-vector layers (bottom, inter-glass bands, crisp borders, top) with zero filter recursion
 * - Renders Liquid Glass progressively via WebGL2 GPU (or Canvas2D fallback), yielding between each object
 * - Encodes output via streaming chunked deflate so the UI stays 100% responsive and cancelable
 */
async function exportArtboardWithGlassHybrid(doc, artboard, plan, targetW, targetH, options = {}) {
  const {
    scale = 1,
    transparent = false,
    customBackground,
    excludeGuides = true,
    chunkSize = 512,
    signal,
    onProgress = null,
    renderer: requestedRenderer = 'auto',
  } = options;

  const bgColor = !transparent ? (customBackground ?? artboard.background ?? '#FFFFFF') : null;
  const artRect = {
    x: artboard.x || 0,
    y: artboard.y || 0,
    width: Math.max(1, artboard.width || 800),
    height: Math.max(1, artboard.height || 600),
  };

  const outCanvas = document.createElement('canvas');
  outCanvas.width = targetW;
  outCanvas.height = targetH;
  const outCtx = outCanvas.getContext('2d', { willReadFrequently: true });
  if (!outCtx) throw new Error('Contexto Canvas 2D indisponível.');

  // Compact GPU/Canvas2D working canvas (capped at 2048px to avoid GPU OOM on 4K/8K exports)
  const glassDims = computeSafeExportDimensions(targetW, targetH, MAX_GLASS_EXPORT_DIM);
  const glassScale = scale * glassDims.factor;
  const glassPan = { x: -artRect.x * glassScale, y: -artRect.y * glassScale };

  const glassCanvas = document.createElement('canvas');
  glassCanvas.width = glassDims.width;
  glassCanvas.height = glassDims.height;

  const backdropCanvas = document.createElement('canvas');
  backdropCanvas.width = glassDims.width;
  backdropCanvas.height = glassDims.height;
  const backdropCtx = backdropCanvas.getContext('2d');

  const maskCache = new GlassObjectMaskCache(128);
  const tempCanvases = [outCanvas, glassCanvas, backdropCanvas];
  let webglRenderer = null;
  let canvas2dRenderer = null;

  try {
    // 1. Render pure-vector bottom layer (artboard bg + bottomIds + 2D lighting, ZERO glass filters!)
    if (onProgress) {
      onProgress({ stage: 'bottom', progress: 0.08, label: 'Rasterizando fundo vetorial...' });
      await yieldToMainThread();
    }
    checkAborted(signal);

    const bottomSvg = exportArtboardToSvg(doc, artboard, {
      transparent,
      customBackground,
      excludeGuides,
      onlyRootIds: plan.bottomIds,
      skipLighting: false,
    });
    const bottomImg = await decodeSvgToImage(bottomSvg, targetW, targetH, signal);
    await drawImageTiledNonBlocking(outCtx, bottomImg, targetW, targetH, {
      chunkSize,
      bgColor,
      signal,
      onTileProgress: (done, total) => {
        if (onProgress) {
          onProgress({
            stage: 'bottom',
            progress: 0.10 + (done / total) * 0.18,
            label: `Rasterizando fundo (${done}/${total})...`,
          });
        }
      },
    });

    // Build compact backdrop bitmap from the full-res bottom canvas for fast refraction sampling
    if (backdropCtx) {
      backdropCtx.clearRect(0, 0, glassDims.width, glassDims.height);
      if (bgColor) {
        backdropCtx.fillStyle = bgColor;
        backdropCtx.fillRect(0, 0, glassDims.width, glassDims.height);
      }
      backdropCtx.drawImage(outCanvas, 0, 0, glassDims.width, glassDims.height);
    }

    const backdropEntry = {
      canvas: backdropCanvas,
      rect: { ...artRect, pixelW: glassDims.width, pixelH: glassDims.height },
      version: 1,
    };

    // 2. Pre-rasterize any inter-glass non-glass bands (rare; only if non-glass sits between two glasses)
    const bandEntries = new Map();
    const bandSegments = plan.segments.filter((s) => s.type === 'nonGlassBand');
    for (let bi = 0; bi < bandSegments.length; bi++) {
      checkAborted(signal);
      const seg = bandSegments[bi];
      const bandSvg = exportArtboardToSvg(doc, artboard, {
        transparent: true,
        excludeGuides,
        onlyRootIds: new Set(seg.ids),
        skipLighting: true,
      });
      const bandImg = await decodeSvgToImage(bandSvg, glassDims.width, glassDims.height, signal);
      const bc = document.createElement('canvas');
      bc.width = glassDims.width;
      bc.height = glassDims.height;
      tempCanvases.push(bc);
      const bctx = bc.getContext('2d');
      bctx.drawImage(bandImg, 0, 0, glassDims.width, glassDims.height);
      bandEntries.set(seg.bandKey, {
        canvas: bc,
        rect: { ...artRect, pixelW: glassDims.width, pixelH: glassDims.height },
        version: bi + 1,
      });
      if (onProgress) {
        onProgress({
          stage: 'bands',
          progress: 0.28 + ((bi + 1) / Math.max(1, bandSegments.length)) * 0.08,
          label: `Preparando camadas intermediárias (${bi + 1}/${bandSegments.length})...`,
        });
      }
      await yieldToMainThread();
    }

    // 3. Pick fast offscreen Liquid Glass renderer (WebGL2 GPU -> Canvas2D fallback)
    let activeRenderer = null;
    const allowWebGL = requestedRenderer === 'auto' || requestedRenderer === 'webgl2';
    if (allowWebGL) {
      try {
        webglRenderer = new LiquidGlassWebGLRenderer(glassCanvas);
        if (webglRenderer.isAvailable()) {
          activeRenderer = webglRenderer;
        } else {
          webglRenderer.destroy();
          webglRenderer = null;
        }
      } catch {
        webglRenderer = null;
      }
    }
    if (!activeRenderer) {
      // Fresh canvas required if WebGL2 context failed to initialize
      const c2dCanvas = document.createElement('canvas');
      c2dCanvas.width = glassDims.width;
      c2dCanvas.height = glassDims.height;
      tempCanvases.push(c2dCanvas);
      canvas2dRenderer = new LiquidGlassCanvas2DRenderer(c2dCanvas);
      if (canvas2dRenderer.isAvailable()) {
        activeRenderer = canvas2dRenderer;
      }
    }
    if (!activeRenderer) {
      throw new Error('Nenhum renderizador Liquid Glass disponível para exportação.');
    }

    const lightSig = getVisibleLightsForArtboard(doc, artboard)
      .map((l) => `${l.id}@${l.transform?.x ?? 0},${l.transform?.y ?? 0},${l.transform?.width ?? 0},${l.transform?.height ?? 0}`)
      .join('|');

    // 4. Composite segments progressively, yielding to main thread between glass objects so UI never freezes!
    const totalSegs = Math.max(1, plan.segments.length);
    const activeCanvasEl = webglRenderer ? glassCanvas : canvas2dRenderer.canvas;
    let sliceStartMs = nowMs();

    for (let si = 0; si < plan.segments.length; si++) {
      checkAborted(signal);
      const seg = plan.segments[si];

      if (seg.type === 'nonGlassBand') {
        const bandEntry = bandEntries.get(seg.bandKey);
        if (bandEntry?.canvas) {
          outCtx.drawImage(bandEntry.canvas, 0, 0, targetW, targetH);
          if (backdropCtx) {
            backdropCtx.drawImage(bandEntry.canvas, 0, 0, glassDims.width, glassDims.height);
            backdropEntry.version++;
          }
        }
      } else {
        const singlePlan = {
          ...plan,
          segments: [seg],
          glassEntries: [seg.entry],
        };
        const ok = activeRenderer.render({
          doc,
          plan: singlePlan,
          viewportW: glassDims.width,
          viewportH: glassDims.height,
          dpr: 1,
          pan: glassPan,
          zoom: glassScale,
          backdropEntry,
          bandEntries,
          maskCache,
          canvasBgColor: bgColor || '#0C0E14',
          lowComplexity: false,
          lightSig,
        });
        if (!ok && activeRenderer === webglRenderer) {
          // Graceful mid-export fallback to Canvas2D if GPU context lost
          const c2dCanvas = document.createElement('canvas');
          c2dCanvas.width = glassDims.width;
          c2dCanvas.height = glassDims.height;
          tempCanvases.push(c2dCanvas);
          canvas2dRenderer = new LiquidGlassCanvas2DRenderer(c2dCanvas);
          activeRenderer = canvas2dRenderer;
          canvas2dRenderer.render({
            doc,
            plan: singlePlan,
            viewportW: glassDims.width,
            viewportH: glassDims.height,
            dpr: 1,
            pan: glassPan,
            zoom: glassScale,
            backdropEntry,
            bandEntries,
            maskCache,
            canvasBgColor: bgColor || '#0C0E14',
            lowComplexity: false,
            lightSig,
          });
        }

        const drawSource = webglRenderer && activeRenderer === webglRenderer ? activeCanvasEl : canvas2dRenderer.canvas;
        outCtx.drawImage(drawSource, 0, 0, targetW, targetH);
        // Feed rendered glass into backdrop so subsequent overlapping glass refracts it accurately
        const hasMoreSegs = si + 1 < plan.segments.length;
        if (backdropCtx && hasMoreSegs) {
          backdropCtx.drawImage(drawSource, 0, 0, glassDims.width, glassDims.height);
          backdropEntry.version++;
        }

        // Composite this glass object's crisp full-res border/stroke immediately on top of its own body
        // (and strictly UNDERNEATH every subsequent overlapping glass / inter-glass band / top object!)
        const segBorderSvg = exportArtboardToSvg(doc, artboard, {
          transparent: true,
          excludeGuides,
          onlyRootIds: new Set([seg.entry.id]),
          skipLighting: true,
          glassBorderOnly: true,
        });
        if (/<(?:path|rect|circle|ellipse|polygon|polyline|text)\b/i.test(segBorderSvg)) {
          const borderImg = await decodeSvgToImage(segBorderSvg, targetW, targetH, signal);
          await drawImageTiledNonBlocking(outCtx, borderImg, targetW, targetH, { chunkSize, signal });
          if (backdropCtx && hasMoreSegs) {
            backdropCtx.drawImage(borderImg, 0, 0, glassDims.width, glassDims.height);
            backdropEntry.version++;
          }
        }
      }

      if (onProgress) {
        const ratio = (si + 1) / totalSegs;
        onProgress({
          stage: 'glass',
          progress: 0.36 + ratio * 0.28,
          label: `Renderizando Liquid Glass (${si + 1}/${totalSegs})...`,
        });
      }

      if (si + 1 < plan.segments.length && nowMs() - sliceStartMs >= FRAME_BUDGET_MS) {
        await yieldToMainThread();
        sliceStartMs = nowMs();
      }
    }

    // 5. Crisp full-resolution top non-glass vector objects stacked strictly ABOVE Liquid Glass
    if (plan.topIds && plan.topIds.size > 0) {
      checkAborted(signal);
      if (onProgress) {
        onProgress({ stage: 'top', progress: 0.68, label: 'Rasterizando camada superior...' });
        await yieldToMainThread();
      }
      const topSvg = exportArtboardToSvg(doc, artboard, {
        transparent: true,
        excludeGuides,
        onlyRootIds: plan.topIds,
        skipLighting: true,
      });
      const topImg = await decodeSvgToImage(topSvg, targetW, targetH, signal);
      await drawImageTiledNonBlocking(outCtx, topImg, targetW, targetH, { chunkSize, signal });
    }

    // 7. Stream final PNG via non-blocking chunked CompressionStream('deflate')
    return await encodeCanvasToPngBlob(outCanvas, outCtx, targetW, targetH, {
      signal,
      onProgress,
      progressStart: 0.72,
      progressEnd: 1.0,
    });
  } finally {
    try { webglRenderer?.destroy?.(); } catch { /* ignore */ }
    try { canvas2dRenderer?.destroy?.(); } catch { /* ignore */ }
    maskCache.clear();
    tempCanvases.forEach((c) => {
      try { c.width = 0; c.height = 0; } catch { /* ignore */ }
    });
  }
}

export async function exportArtboardToPngBlob(doc, artboard, options = {}) {
  const scale = Math.max(0.25, Number(options.scale ?? 1) || 1);
  const signal = options.signal;
  const onProgress = typeof options.onProgress === 'function' ? options.onProgress : null;
  const chunkSize = Math.max(128, Math.round(Number(options.chunkSize) || 512));
  const targetW = Math.max(1, Math.round(artboard.width * scale));
  const targetH = Math.max(1, Math.round(artboard.height * scale));

  checkAborted(signal);
  if (onProgress) {
    onProgress({ stage: 'svg', progress: 0.04, label: 'Preparando geometria e filtros...' });
    await yieldToMainThread();
    checkAborted(signal);
  }

  // Plan safe tiles for large mobile artboards preserving effect margins
  const tilePlan = options.tilePlan || planExportTiles(targetW, targetH, {
    maxTextureSize: Number(options.maxTextureSize) || MAX_GLASS_EXPORT_DIM * 2,
    overlapPx: Number(options.overlapPx) || 64,
  });

  // Hybrid GPU/Canvas2D path for artboards with Liquid Glass: linear O(N), zero filter-recursion freeze!
  if (options.renderer !== 'svg' && typeof document !== 'undefined') {
    const graph = buildSceneDependencyGraph(doc, [artboard]);
    const plan = graph?.plan || buildSceneGlassPlan(doc, [artboard]);
    if (plan?.hasGlass) {
      if (onProgress && tilePlan.tiled) {
        onProgress({
          stage: 'tiles',
          progress: 0.08,
          label: `Exportando em ${tilePlan.tiles.length} blocos com margem de efeito...`,
          tilePlan,
        });
      }
      try {
        return await exportArtboardWithGlassHybrid(doc, artboard, plan, targetW, targetH, {
          ...options,
          scale,
          chunkSize,
          qualityLevel: 'export',
          tilePlan,
          dependencyGraph: graph,
        });
      } catch (err) {
        if (err?.name === 'AbortError') throw err;
        // Fall back seamlessly to linear O(N) SVG rasterization if hybrid path fails
      }
    }
  }

  const rawSvg = exportArtboardToSvg(doc, artboard, {
    transparent: options.transparent,
    customBackground: options.customBackground,
    excludeGuides: options.excludeGuides,
  });

  if (onProgress) {
    onProgress({ stage: 'decode', progress: 0.12, label: 'Decodificando SVG em alta resolução...' });
    await yieldToMainThread();
    checkAborted(signal);
  }

  const img = await decodeSvgToImage(rawSvg, targetW, targetH, signal);

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Contexto Canvas 2D indisponível.');

  try {
    const bgColor = !options.transparent ? (options.customBackground ?? artboard.background ?? '#FFFFFF') : null;
    await drawImageTiledNonBlocking(ctx, img, targetW, targetH, {
      chunkSize,
      bgColor,
      signal,
      onTileProgress: (done, total) => {
        if (onProgress) {
          onProgress({
            stage: 'rasterize',
            progress: 0.15 + (done / total) * 0.50,
            chunkIndex: done,
            totalChunks: total,
            label: `Rasterizando blocos (${done}/${total})...`,
          });
        }
      },
    });

    return await encodeCanvasToPngBlob(canvas, ctx, targetW, targetH, {
      signal,
      onProgress,
      progressStart: 0.65,
      progressEnd: 1.0,
    });
  } finally {
    try { canvas.width = 0; canvas.height = 0; } catch { /* ignore */ }
  }
}
