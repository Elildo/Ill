/**
 * High-fidelity MP4 video exporter for the Illustra Studio Object Animator.
 * Renders every frame using the same SVG + Lighting 2D + WebGL2 Liquid Glass pipeline
 * as the main editor and encodes via WebCodecs + mp4-muxer (H.264 .mp4),
 * with automatic MediaRecorder fallback when WebCodecs isn't available.
 */

import { ArrayBufferTarget, Muxer } from 'mp4-muxer';
import { exportArtboardToSvg } from '../export/svgExporter.js';
import { computeSafeExportDimensions, patchSvgRootDimensions, yieldToMainThread } from '../export/pngExporter.js';
import { buildSceneGlassPlan, GlassObjectMaskCache } from '../renderer/liquidGlassSharedBackdrop.js';
import { LiquidGlassWebGLRenderer } from '../renderer/liquidGlassWebGLRenderer.js';
import { LiquidGlassCanvas2DRenderer } from '../renderer/liquidGlassCanvas2DRenderer.js';
import { getVisibleLightsForArtboard } from '../renderer/lightingSvgComposer.js';
import { evaluateArtboardAtTime } from './animationEngine.js';
import { normalizeArtboardAnimation } from './animationSchema.js';

const MAX_GLASS_FRAME_DIM = 1920;

export const MP4_RESOLUTION_OPTIONS = [
  { id: '720p', label: '720p (HD)', maxDim: 1280 },
  { id: '1080p', label: '1080p (Full HD)', maxDim: 1920 },
  { id: 'original', label: 'Original', maxDim: 2048 },
];

export const MP4_QUALITY_OPTIONS = [
  { id: 'standard', label: 'Padrão', bpp: 0.08 },
  { id: 'high', label: 'Alta', bpp: 0.14 },
  { id: 'ultra', label: 'Máxima', bpp: 0.22 },
];

function toEvenDim(v) {
  const n = Math.max(16, Math.round(v));
  return n % 2 === 0 ? n : n + 1;
}

export function computeMp4OutputDimensions(artboard, resolutionId = '1080p') {
  const aw = Math.max(16, Number(artboard?.width) || 1080);
  const ah = Math.max(16, Number(artboard?.height) || 1080);
  const preset = MP4_RESOLUTION_OPTIONS.find((r) => r.id === resolutionId) || MP4_RESOLUTION_OPTIONS[1];
  const maxDim = preset.maxDim;
  const maxSide = Math.max(aw, ah);
  const factor = maxSide > maxDim || (resolutionId !== 'original' && maxSide > maxDim) ? maxDim / maxSide : 1;
  return {
    width: toEvenDim(aw * factor),
    height: toEvenDim(ah * factor),
    scale: factor,
  };
}

export function computeMp4Bitrate(width, height, fps, qualityId = 'high') {
  const preset = MP4_QUALITY_OPTIONS.find((q) => q.id === qualityId) || MP4_QUALITY_OPTIONS[1];
  const raw = Math.round(width * height * fps * preset.bpp);
  return Math.max(1_000_000, Math.min(28_000_000, raw));
}

function createAbortError() {
  const err = new Error('Exportação de vídeo cancelada.');
  err.name = 'AbortError';
  return err;
}

function checkAborted(signal) {
  if (signal?.aborted) throw createAbortError();
}

async function decodeSvgFrame(svgMarkup, targetW, targetH, signal) {
  const patched = patchSvgRootDimensions(svgMarkup, targetW, targetH);
  const blob = new Blob([patched], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise((resolve, reject) => {
      const i = new Image();
      i.decoding = 'async';
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error('Falha ao rasterizar quadro SVG.'));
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

async function pickSupportedH264Config(width, height, fps, bitrate) {
  if (typeof VideoEncoder === 'undefined' || typeof VideoEncoder.isConfigSupported !== 'function') {
    return null;
  }
  const codecs = ['avc1.64002a', 'avc1.4d002a', 'avc1.42002a', 'avc1.42001f'];
  const variants = [
    { avc: { format: 'avc' }, latencyMode: 'quality' },
    { avc: { format: 'avc' }, hardwareAcceleration: 'no-preference' },
    { avc: { format: 'avc' } },
  ];
  for (const variant of variants) {
    for (const codec of codecs) {
      try {
        const cfg = {
          codec,
          width,
          height,
          framerate: fps,
          bitrate,
          ...variant,
        };
        const support = await VideoEncoder.isConfigSupported(cfg);
        if (support?.supported) return support.config || cfg;
      } catch {
        /* try next profile/variant */
      }
    }
  }
  return null;
}

/**
 * Reusable offscreen WebGL2 + SVG compositor so exporting N frames creates at most
 * ONE WebGL2 GPU context for the entire video.
 */
function createFrameCompositor(artboard, targetW, targetH, scale) {
  const artRect = {
    x: artboard.x || 0,
    y: artboard.y || 0,
    width: Math.max(1, artboard.width || 1080),
    height: Math.max(1, artboard.height || 1080),
  };
  const bgColor = artboard.background || '#FFFFFF';

  const outCanvas = document.createElement('canvas');
  outCanvas.width = targetW;
  outCanvas.height = targetH;
  const outCtx = outCanvas.getContext('2d', { willReadFrequently: false });
  if (!outCtx) {
    throw new Error('Contexto Canvas 2D indisponível neste dispositivo para exportar vídeo.');
  }

  const glassDims = computeSafeExportDimensions(targetW, targetH, MAX_GLASS_FRAME_DIM);
  const glassScale = scale * glassDims.factor;
  const glassPan = { x: -artRect.x * glassScale, y: -artRect.y * glassScale };

  const glassCanvas = document.createElement('canvas');
  glassCanvas.width = glassDims.width;
  glassCanvas.height = glassDims.height;

  const backdropCanvas = document.createElement('canvas');
  backdropCanvas.width = glassDims.width;
  backdropCanvas.height = glassDims.height;
  const backdropCtx = backdropCanvas.getContext('2d');
  if (!backdropCtx) {
    throw new Error('Contexto auxiliar Canvas 2D indisponível neste dispositivo.');
  }

  const maskCache = new GlassObjectMaskCache(128);
  const tempCanvases = [outCanvas, glassCanvas, backdropCanvas];
  let webglRenderer = null;
  let canvas2dRenderer = null;
  let versionCounter = 1;

  function ensureGlassRenderer() {
    if (webglRenderer?.isAvailable()) return webglRenderer;
    if (canvas2dRenderer?.isAvailable()) return canvas2dRenderer;
    try {
      webglRenderer = new LiquidGlassWebGLRenderer(glassCanvas);
      if (webglRenderer.isAvailable()) return webglRenderer;
      webglRenderer.destroy();
      webglRenderer = null;
    } catch {
      webglRenderer = null;
    }
    const c2dCanvas = document.createElement('canvas');
    c2dCanvas.width = glassDims.width;
    c2dCanvas.height = glassDims.height;
    tempCanvases.push(c2dCanvas);
    canvas2dRenderer = new LiquidGlassCanvas2DRenderer(c2dCanvas);
    return canvas2dRenderer.isAvailable() ? canvas2dRenderer : null;
  }

  async function renderFrame(frameDoc, signal) {
    outCtx.fillStyle = bgColor;
    outCtx.fillRect(0, 0, targetW, targetH);

    const plan = buildSceneGlassPlan(frameDoc, [artboard]);
    if (!plan?.hasGlass) {
      const fullSvg = exportArtboardToSvg(frameDoc, artboard, {
        transparent: false,
        customBackground: bgColor,
        excludeGuides: true,
      });
      const img = await decodeSvgFrame(fullSvg, targetW, targetH, signal);
      outCtx.drawImage(img, 0, 0, targetW, targetH);
      return outCanvas;
    }

    // 1. Bottom vector + 2D lighting
    const bottomSvg = exportArtboardToSvg(frameDoc, artboard, {
      transparent: false,
      customBackground: bgColor,
      excludeGuides: true,
      onlyRootIds: plan.bottomIds,
      skipLighting: false,
    });
    const bottomImg = await decodeSvgFrame(bottomSvg, targetW, targetH, signal);
    outCtx.drawImage(bottomImg, 0, 0, targetW, targetH);

    backdropCtx.fillStyle = bgColor;
    backdropCtx.fillRect(0, 0, glassDims.width, glassDims.height);
    backdropCtx.drawImage(outCanvas, 0, 0, glassDims.width, glassDims.height);

    const backdropEntry = {
      canvas: backdropCanvas,
      rect: { ...artRect, pixelW: glassDims.width, pixelH: glassDims.height },
      version: ++versionCounter,
    };

    // 2. Inter-glass bands
    const bandEntries = new Map();
    for (const seg of plan.segments) {
      if (seg.type !== 'nonGlassBand') continue;
      checkAborted(signal);
      const bandSvg = exportArtboardToSvg(frameDoc, artboard, {
        transparent: true,
        excludeGuides: true,
        onlyRootIds: new Set(seg.ids),
        skipLighting: true,
      });
      const bandImg = await decodeSvgFrame(bandSvg, glassDims.width, glassDims.height, signal);
      const bc = document.createElement('canvas');
      bc.width = glassDims.width;
      bc.height = glassDims.height;
      bc.getContext('2d').drawImage(bandImg, 0, 0, glassDims.width, glassDims.height);
      bandEntries.set(seg.bandKey, {
        canvas: bc,
        rect: { ...artRect, pixelW: glassDims.width, pixelH: glassDims.height },
        version: ++versionCounter,
      });
    }

    // 3. WebGL2 Liquid Glass + crisp borders
    const renderer = ensureGlassRenderer();
    const lightSig = getVisibleLightsForArtboard(frameDoc, artboard)
      .map((l) => `${l.id}@${l.transform?.x ?? 0},${l.transform?.y ?? 0},${l.transform?.rotation ?? 0}`)
      .join('|');

    for (let si = 0; si < plan.segments.length; si++) {
      checkAborted(signal);
      const seg = plan.segments[si];
      if (seg.type === 'nonGlassBand') {
        const b = bandEntries.get(seg.bandKey);
        if (b?.canvas) {
          outCtx.drawImage(b.canvas, 0, 0, targetW, targetH);
          backdropCtx.drawImage(b.canvas, 0, 0, glassDims.width, glassDims.height);
          backdropEntry.version = ++versionCounter;
        }
        continue;
      }

      if (renderer) {
        const singlePlan = { ...plan, segments: [seg], glassEntries: [seg.entry] };
        const ok = renderer.render({
          doc: frameDoc,
          plan: singlePlan,
          viewportW: glassDims.width,
          viewportH: glassDims.height,
          dpr: 1,
          pan: glassPan,
          zoom: glassScale,
          backdropEntry,
          bandEntries,
          maskCache,
          canvasBgColor: bgColor,
          lowComplexity: false,
          lightSig,
        });
        const srcCanvas = renderer === webglRenderer && ok ? glassCanvas : canvas2dRenderer?.canvas;
        if (srcCanvas) {
          outCtx.drawImage(srcCanvas, 0, 0, targetW, targetH);
          if (si + 1 < plan.segments.length) {
            backdropCtx.drawImage(srcCanvas, 0, 0, glassDims.width, glassDims.height);
            backdropEntry.version = ++versionCounter;
          }
        }
      }

      const borderSvg = exportArtboardToSvg(frameDoc, artboard, {
        transparent: true,
        excludeGuides: true,
        onlyRootIds: new Set([seg.entry.id]),
        skipLighting: true,
        glassBorderOnly: true,
      });
      if (/<(?:path|rect|circle|ellipse|polygon|polyline|text)\b/i.test(borderSvg)) {
        const borderImg = await decodeSvgFrame(borderSvg, targetW, targetH, signal);
        outCtx.drawImage(borderImg, 0, 0, targetW, targetH);
        if (si + 1 < plan.segments.length) {
          backdropCtx.drawImage(borderImg, 0, 0, glassDims.width, glassDims.height);
          backdropEntry.version = ++versionCounter;
        }
      }
    }

    // 4. Top non-glass vector objects
    if (plan.topIds && plan.topIds.size > 0) {
      const topSvg = exportArtboardToSvg(frameDoc, artboard, {
        transparent: true,
        excludeGuides: true,
        onlyRootIds: plan.topIds,
        skipLighting: true,
      });
      const topImg = await decodeSvgFrame(topSvg, targetW, targetH, signal);
      outCtx.drawImage(topImg, 0, 0, targetW, targetH);
    }

    return outCanvas;
  }

  function dispose() {
    try { webglRenderer?.destroy?.(); } catch { /* ignore */ }
    try { canvas2dRenderer?.destroy?.(); } catch { /* ignore */ }
    maskCache.clear();
    tempCanvases.forEach((c) => {
      try { c.width = 0; c.height = 0; } catch { /* ignore */ }
    });
  }

  return { canvas: outCanvas, renderFrame, dispose };
}

function sanitizeFilename(name) {
  return String(name || 'animacao')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'animacao';
}

export async function exportAnimationToMp4(doc, artboard, anim, options = {}) {
  const cleanAnim = normalizeArtboardAnimation(anim, artboard?.id);
  const fps = Math.max(12, Math.min(60, Number(options.fps) || cleanAnim.fps || 30));
  const resolutionId = options.resolutionId || '1080p';
  const qualityId = options.qualityId || 'high';
  const signal = options.signal;
  const onProgress = typeof options.onProgress === 'function' ? options.onProgress : null;

  const { width, height, scale } = computeMp4OutputDimensions(artboard, resolutionId);
  const bitrate = computeMp4Bitrate(width, height, fps, qualityId);
  const durationSec = cleanAnim.durationMs / 1000;
  const totalFrames = Math.max(2, Math.ceil(durationSec * fps));
  const baseName = sanitizeFilename(artboard?.name);

  checkAborted(signal);
  onProgress?.({ progress: 0.02, frame: 0, totalFrames, label: `Preparando ${width}×${height} @ ${fps}fps...` });

  const compositor = createFrameCompositor(artboard, width, height, scale);
  const encoderConfig = await pickSupportedH264Config(width, height, fps, bitrate);

  try {
    if (encoderConfig && typeof VideoFrame !== 'undefined') {
      let encoder = null;
      try {
        const target = new ArrayBufferTarget();
        const muxer = new Muxer({
          target,
          video: {
            codec: 'avc',
            width,
            height,
          },
          fastStart: 'in-memory',
        });

        let encoderError = null;
        encoder = new VideoEncoder({
          output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
          error: (err) => {
            encoderError = err;
          },
        });
        encoder.configure(encoderConfig);

        const frameDurationUs = Math.round(1_000_000 / fps);
        const keyFrameInterval = Math.max(1, fps);

        for (let i = 0; i < totalFrames; i++) {
          checkAborted(signal);
          if (encoderError) throw encoderError;

          const tMs = Math.min(cleanAnim.durationMs, (i / Math.max(1, totalFrames - 1)) * cleanAnim.durationMs);
          const frameDoc = evaluateArtboardAtTime(doc, artboard.id, cleanAnim, tMs);
          const frameCanvas = await compositor.renderFrame(frameDoc, signal);

          const timestampUs = i * frameDurationUs;
          const vf = new VideoFrame(frameCanvas, { timestamp: timestampUs, duration: frameDurationUs });
          encoder.encode(vf, { keyFrame: i % keyFrameInterval === 0 });
          vf.close();

          // Prevent encoder queue overflow on low-RAM mobile devices
          if (encoder.encodeQueueSize > 8) {
            await yieldToMainThread();
          } else if (i % 2 === 0) {
            await yieldToMainThread();
          }

          const pct = 0.05 + ((i + 1) / totalFrames) * 0.88;
          onProgress?.({
            progress: pct,
            frame: i + 1,
            totalFrames,
            label: `Renderizando quadro ${i + 1}/${totalFrames}...`,
          });
        }

        onProgress?.({ progress: 0.96, frame: totalFrames, totalFrames, label: 'Finalizando arquivo MP4...' });
        await encoder.flush();
        if (encoderError) throw encoderError;
        encoder.close();
        encoder = null;
        muxer.finalize();

        const blob = new Blob([target.buffer], { type: 'video/mp4' });
        onProgress?.({ progress: 1, frame: totalFrames, totalFrames, label: 'MP4 pronto!' });
        return {
          blob,
          filename: `${baseName}-animacao.mp4`,
          mimeType: 'video/mp4',
          format: 'mp4',
          encoder: 'webcodecs-h264',
          width,
          height,
          fps,
          totalFrames,
        };
      } catch (err) {
        if (encoder) {
          try {
            if (encoder.state !== 'closed') encoder.close();
          } catch {
            /* ignore */
          }
        }
        if (err?.name === 'AbortError' || signal?.aborted) throw err;
        // Android hardware H.264 encoders may pass isConfigSupported yet fail at runtime — fall back to MediaRecorder.
        onProgress?.({ progress: 0.04, frame: 0, totalFrames, label: 'Alternando para gravador compatível...' });
      }
    }

    // Fallback: MediaRecorder (supports video/mp4 on Safari or video/webm elsewhere)
    if (typeof MediaRecorder === 'undefined' || typeof compositor.canvas.captureStream !== 'function') {
      throw new Error('Este navegador/WebView não suporta gravação de vídeo (WebCodecs / MediaRecorder). Use CSS, JSON ou SVG SMIL.');
    }
    const candidates = [
      { mime: 'video/mp4;codecs=avc1.42E01E', ext: 'mp4', format: 'mp4' },
      { mime: 'video/mp4', ext: 'mp4', format: 'mp4' },
      { mime: 'video/webm;codecs=vp9', ext: 'webm', format: 'webm' },
      { mime: 'video/webm;codecs=vp8', ext: 'webm', format: 'webm' },
      { mime: 'video/webm', ext: 'webm', format: 'webm' },
    ];
    let picked = { mime: '', ext: 'webm', format: 'webm' };
    for (const c of candidates) {
      try {
        if (typeof MediaRecorder.isTypeSupported === 'function' && MediaRecorder.isTypeSupported(c.mime)) {
          picked = c;
          break;
        }
      } catch {
        /* ignore unsupported mime query */
      }
    }
    let stream;
    try {
      stream = compositor.canvas.captureStream(fps);
    } catch {
      throw new Error('Não foi possível capturar o canvas neste WebView para gravar o vídeo.');
    }
    let recorder;
    try {
      recorder = new MediaRecorder(
        stream,
        picked.mime ? { mimeType: picked.mime, videoBitsPerSecond: bitrate } : { videoBitsPerSecond: bitrate }
      );
    } catch {
      recorder = new MediaRecorder(stream);
      picked = { mime: recorder.mimeType || 'video/webm', ext: (recorder.mimeType || '').includes('mp4') ? 'mp4' : 'webm', format: (recorder.mimeType || '').includes('mp4') ? 'mp4' : 'webm' };
    }
    const chunks = [];
    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) chunks.push(ev.data);
    };

    const donePromise = new Promise((resolve, reject) => {
      recorder.onstop = () => resolve();
      recorder.onerror = (ev) => reject(ev.error || new Error('Erro no MediaRecorder.'));
    });

    recorder.start();
    const frameIntervalMs = 1000 / fps;
    try {
      for (let i = 0; i < totalFrames; i++) {
        checkAborted(signal);
        const tMs = Math.min(cleanAnim.durationMs, (i / Math.max(1, totalFrames - 1)) * cleanAnim.durationMs);
        const frameDoc = evaluateArtboardAtTime(doc, artboard.id, cleanAnim, tMs);
        await compositor.renderFrame(frameDoc, signal);
        onProgress?.({
          progress: 0.05 + ((i + 1) / totalFrames) * 0.9,
          frame: i + 1,
          totalFrames,
          label: `Gravando quadro ${i + 1}/${totalFrames}...`,
        });
        await new Promise((r) => setTimeout(r, Math.max(8, frameIntervalMs)));
      }
    } catch (err) {
      try { if (recorder.state !== 'inactive') recorder.stop(); } catch { /* ignore */ }
      stream.getTracks().forEach((t) => t.stop());
      throw err;
    }
    if (recorder.state !== 'inactive') recorder.stop();
    await donePromise;
    stream.getTracks().forEach((t) => t.stop());

    const finalMime = picked.mime || recorder.mimeType || 'video/webm';
    const blob = new Blob(chunks, { type: finalMime });
    onProgress?.({ progress: 1, frame: totalFrames, totalFrames, label: `${picked.ext.toUpperCase()} pronto!` });
    return {
      blob,
      filename: `${baseName}-animacao.${picked.ext}`,
      mimeType: finalMime,
      format: picked.format,
      encoder: 'mediarecorder',
      width,
      height,
      fps,
      totalFrames,
    };
  } finally {
    compositor.dispose();
  }
}
