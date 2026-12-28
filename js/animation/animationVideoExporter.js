/**
 * Native JavaScript Video Exporter for Illustra Studio Animation Studio.
 * Zero external libraries:
 * - Primary engine (WebM VP9/VP8 opaque): WebCodecs VideoEncoder + pure-JS EBML/WebM muxer
 *   for exact frame timestamps and exact Duration metadata independent of render speed.
 * - Fallback engine (MP4 H.264, transparent WebM, or browsers without WebCodecs):
 *   Pre-renders all frames first, then paces playback into MediaRecorder strictly against
 *   the stipulated timeline duration (so heavy rendering never stretches video length).
 */

import { evaluateArtboardAtTime } from './animationEngine.js';
import { createAnimationStage } from './animationStage.js';
import { muxWebmVideo, patchWebmDurationInPlace } from './webmMuxer.js';

const QUALITY_MULTIPLIERS = {
  standard: 0.08,
  high: 0.16,
  ultra: 0.28,
};

const FORMAT_CANDIDATES = [
  {
    id: 'webm-vp9',
    label: 'WebM (VP9 · Alta qualidade)',
    shortLabel: 'WebM VP9',
    ext: 'webm',
    supportsAlpha: true,
    mimes: ['video/webm;codecs=vp9', 'video/webm;codecs=vp9.0'],
  },
  {
    id: 'webm-vp8',
    label: 'WebM (VP8 · Compatível)',
    shortLabel: 'WebM VP8',
    ext: 'webm',
    supportsAlpha: true,
    mimes: ['video/webm;codecs=vp8', 'video/webm'],
  },
  {
    id: 'mp4',
    label: 'MP4 (H.264)',
    shortLabel: 'MP4 H.264',
    ext: 'mp4',
    supportsAlpha: false,
    mimes: ['video/mp4;codecs=avc1.42E01E', 'video/mp4;codecs=h264', 'video/mp4'],
  },
];

export const VIDEO_SCALE_OPTIONS = [
  { value: 0.5, label: '0.5× (Leve)' },
  { value: 1, label: '1× (Nativo)' },
  { value: 1.5, label: '1.5× (Nítido)' },
  { value: 2, label: '2× (HD)' },
];

export const VIDEO_QUALITY_OPTIONS = [
  { id: 'standard', label: 'Padrão' },
  { id: 'high', label: 'Alta' },
  { id: 'ultra', label: 'Ultra' },
];

const MAX_IN_MEMORY_BITMAP_BYTES = 180 * 1024 * 1024;

export function hasWebCodecsSupport() {
  return (
    typeof window !== 'undefined' &&
    typeof window.VideoEncoder === 'function' &&
    typeof window.VideoFrame === 'function' &&
    typeof window.VideoEncoder.isConfigSupported === 'function'
  );
}

export function isVideoExportSupported() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;
  if (hasWebCodecsSupport()) return true;
  if (typeof window.MediaRecorder === 'undefined') return false;
  try {
    const testCanvas = document.createElement('canvas');
    return typeof testCanvas.captureStream === 'function';
  } catch {
    return false;
  }
}

export function getSupportedVideoFormats() {
  if (typeof window === 'undefined') return [];
  const hasMr = typeof window.MediaRecorder !== 'undefined';
  const isTypeSupported =
    hasMr && typeof window.MediaRecorder.isTypeSupported === 'function'
      ? (mime) => window.MediaRecorder.isTypeSupported(mime)
      : () => false;
  const webCodecs = hasWebCodecsSupport();

  const list = [];
  for (let i = 0; i < FORMAT_CANDIDATES.length; i++) {
    const cand = FORMAT_CANDIDATES[i];
    const supportedMime = cand.mimes.find((m) => {
      try {
        return isTypeSupported(m);
      } catch {
        return false;
      }
    });
    const wcCandidate = webCodecs && (cand.id === 'webm-vp9' || cand.id === 'webm-vp8');
    if (supportedMime || wcCandidate) {
      list.push({
        id: cand.id,
        label: cand.label,
        shortLabel: cand.shortLabel,
        ext: cand.ext,
        mimeType: supportedMime || cand.mimes[0],
        supportsAlpha: cand.supportsAlpha,
      });
    }
  }

  // Fallback for browsers where isTypeSupported is missing or returns false for generic webm
  if (list.length === 0) {
    list.push({
      id: 'webm-auto',
      label: 'WebM (Automático)',
      shortLabel: 'WebM',
      ext: 'webm',
      mimeType: '',
      supportsAlpha: false,
    });
  }
  return list;
}

export function pickVideoFormat(preferredId = null) {
  const formats = getSupportedVideoFormats();
  if (formats.length === 0) return null;
  if (preferredId) {
    const exact = formats.find((f) => f.id === preferredId);
    if (exact) return exact;
  }
  return formats[0];
}

/**
 * Ensures even integer dimensions required by H.264/VP8/VP9 encoders.
 */
export function computeExportDimensions(artboard, scale = 1, maxDim = 2560) {
  const rawW = Math.max(2, Number(artboard?.width) || 1080);
  const rawH = Math.max(2, Number(artboard?.height) || 1080);
  const safeScale = Math.max(0.25, Math.min(3, Number(scale) || 1));

  let w = rawW * safeScale;
  let h = rawH * safeScale;
  const peak = Math.max(w, h);
  if (peak > maxDim) {
    const factor = maxDim / peak;
    w *= factor;
    h *= factor;
  }

  const evenW = Math.max(2, Math.round(w / 2) * 2);
  const evenH = Math.max(2, Math.round(h / 2) * 2);
  return { width: evenW, height: evenH };
}

export function computeVideoBitrate(width, height, fps = 30, quality = 'high') {
  const mult = QUALITY_MULTIPLIERS[quality] || QUALITY_MULTIPLIERS.high;
  const pixels = Math.max(1, Number(width) * Number(height));
  const safeFps = Math.max(10, Math.min(60, Number(fps) || 30));
  const raw = Math.round(pixels * safeFps * mult);
  return Math.max(800_000, Math.min(20_000_000, raw));
}

/**
 * Generates exact-count frame timestamps in milliseconds spanning the full stipulated
 * duration (`durationMs * cycles`). The final frame of the last pass lands cleanly at
 * the terminal keyframe (`durationMs` or `0` for even ping-pong passes).
 */
export function buildFrameTimeline(durationMs, fps = 30, { pingPong = false, cycles = 1 } = {}) {
  const dur = Math.max(100, Number(durationMs) || 4000);
  const safeFps = Math.max(1, Math.min(60, Number(fps) || 30));
  const safeCycles = Math.max(1, Math.min(6, Math.round(Number(cycles) || 1)));
  const totalDurationMs = Math.round(dur * safeCycles);
  const totalFrames = Math.max(2, Math.round((totalDurationMs / 1000) * safeFps));
  const times = [];

  for (let c = 0; c < safeCycles; c++) {
    const startIdx = Math.round((c * totalFrames) / safeCycles);
    const endIdx = Math.round(((c + 1) * totalFrames) / safeCycles);
    const passLen = Math.max(1, endIdx - startIdx);
    const isLastPass = c === safeCycles - 1;
    const reverse = Boolean(pingPong && c % 2 === 1);

    for (let i = 0; i < passLen; i++) {
      const denom = isLastPass ? Math.max(1, passLen - 1) : passLen;
      const ratio = passLen === 1 ? 0 : i / denom;
      const t = reverse ? dur * (1 - ratio) : dur * ratio;
      times.push(Math.round(Math.max(0, Math.min(dur, t)) * 100) / 100);
    }
  }

  return times;
}

export function formatBytesCompact(bytes) {
  const n = Math.max(0, Number(bytes) || 0);
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

function sleepMs(ms) {
  if (ms <= 1) return Promise.resolve();
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function serializeSvgToImage(svgNode, width, height, { transparent = false } = {}) {
  return new Promise((resolve, reject) => {
    try {
      const clone = svgNode.cloneNode(true);
      clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
      clone.setAttribute('xmlns:xlink', 'http://www.w3.org/1999/xlink');
      clone.setAttribute('width', String(width));
      clone.setAttribute('height', String(height));
      clone.style.display = 'block';
      clone.style.width = `${width}px`;
      clone.style.height = `${height}px`;

      if (transparent) {
        const bgEl = clone.querySelector('.anim-stage-bg');
        if (bgEl) bgEl.setAttribute('fill', 'none');
      }

      const markup = new XMLSerializer().serializeToString(clone);
      const blob = new Blob([markup], { type: 'image/svg+xml;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const img = new Image();
      img.decoding = 'async';

      let settled = false;
      const cleanup = () => {
        URL.revokeObjectURL(url);
      };
      img.onload = () => {
        if (settled) return;
        settled = true;
        if (typeof img.decode === 'function') {
          img.decode().then(() => { cleanup(); resolve(img); }, () => { cleanup(); resolve(img); });
        } else {
          cleanup();
          resolve(img);
        }
      };
      img.onerror = () => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new Error('Falha ao rasterizar quadro SVG para o vídeo.'));
      };
      img.src = url;
    } catch (err) {
      reject(err);
    }
  });
}

function canvasToBlobAsync(canvas, mime, quality) {
  return new Promise((resolve, reject) => {
    try {
      canvas.toBlob(
        (blob) => {
          if (blob) resolve(blob);
          else reject(new Error('Falha ao armazenar quadro em memória.'));
        },
        mime,
        quality
      );
    } catch (err) {
      reject(err);
    }
  });
}

function decodeBlobToImage(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      if (typeof img.decode === 'function') {
        img.decode().then(
          () => { URL.revokeObjectURL(url); resolve(img); },
          () => { URL.revokeObjectURL(url); resolve(img); }
        );
      } else {
        URL.revokeObjectURL(url);
        resolve(img);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Falha ao decodificar quadro pré-renderizado.'));
    };
    img.src = url;
  });
}

function createMediaRecorderSafe(stream, mimeType, bitrate) {
  const attempts = [];
  if (mimeType && bitrate) attempts.push({ mimeType, videoBitsPerSecond: bitrate });
  if (mimeType) attempts.push({ mimeType });
  if (bitrate) attempts.push({ videoBitsPerSecond: bitrate });
  attempts.push({});

  let lastErr = null;
  for (let i = 0; i < attempts.length; i++) {
    try {
      return new MediaRecorder(stream, attempts[i]);
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error('MediaRecorder não pôde ser inicializado neste navegador.');
}

function getVp9CodecString(width, height, fps) {
  const pixels = width * height;
  if (pixels <= 921_600 && fps <= 30) return 'vp09.00.31.08';
  if (pixels <= 2_211_840 && fps <= 60) return 'vp09.00.41.08';
  return 'vp09.00.51.08';
}

async function resolveWebCodecsConfig(formatId, width, height, fps, bitrate) {
  if (!hasWebCodecsSupport()) return null;
  if (formatId !== 'webm-vp9' && formatId !== 'webm-vp8' && formatId !== 'webm-auto') {
    return null;
  }

  const vp9Str = getVp9CodecString(width, height, fps);
  const candidates =
    formatId === 'webm-vp8'
      ? [{ codec: 'vp8', muxCodec: 'V_VP8', mimeType: 'video/webm;codecs=vp8' }]
      : [
          { codec: vp9Str, muxCodec: 'V_VP9', mimeType: 'video/webm;codecs=vp9' },
          { codec: 'vp09.00.41.08', muxCodec: 'V_VP9', mimeType: 'video/webm;codecs=vp9' },
          { codec: 'vp09.00.51.08', muxCodec: 'V_VP9', mimeType: 'video/webm;codecs=vp9' },
          { codec: 'vp8', muxCodec: 'V_VP8', mimeType: 'video/webm;codecs=vp8' },
        ];

  const hwModes = ['no-preference', 'prefer-software'];
  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i];
    for (let j = 0; j < hwModes.length; j++) {
      const cfg = {
        codec: c.codec,
        width,
        height,
        bitrate,
        framerate: fps,
        hardwareAcceleration: hwModes[j],
      };
      try {
        const support = await window.VideoEncoder.isConfigSupported(cfg);
        if (support?.supported) {
          return {
            encoderConfig: support.config || cfg,
            muxCodec: c.muxCodec,
            mimeType: c.mimeType,
          };
        }
      } catch {
        // try next config
      }
    }
  }
  return null;
}

async function encodeWithWebCodecs({
  wcChoice,
  exportCanvas,
  frameTimes,
  expectedDurationMs,
  safeFps,
  width,
  height,
  drawCompositeFrameAt,
  signal,
  onProgress,
  startWall,
}) {
  const totalFrames = frameTimes.length;
  const keyframeInterval = Math.max(15, Math.round(safeFps * 2));
  const encodedChunks = [];
  let encoderError = null;

  const encoder = new window.VideoEncoder({
    output: (chunk) => {
      try {
        const buf = new Uint8Array(chunk.byteLength);
        chunk.copyTo(buf);
        encodedChunks.push({
          data: buf,
          timestampUs: Number.isFinite(chunk.timestamp) ? chunk.timestamp : 0,
          keyFrame: chunk.type === 'key',
        });
      } catch (err) {
        encoderError = err;
      }
    },
    error: (err) => {
      encoderError = err || new Error('Erro interno no VideoEncoder.');
    },
  });

  try {
    encoder.configure(wcChoice.encoderConfig);

    for (let i = 0; i < totalFrames; i++) {
      if (signal?.aborted) {
        throw new DOMException('Exportação cancelada.', 'AbortError');
      }
      if (encoderError) throw encoderError;

      await drawCompositeFrameAt(frameTimes[i]);

      while (encoder.encodeQueueSize > 8) {
        if (signal?.aborted) throw new DOMException('Exportação cancelada.', 'AbortError');
        if (encoderError) throw encoderError;
        await sleepMs(8);
      }

      const tsUs = Math.round((i * expectedDurationMs * 1000) / totalFrames);
      const nextTsUs = Math.round(((i + 1) * expectedDurationMs * 1000) / totalFrames);
      const durUs = Math.max(1, nextTsUs - tsUs);

      const frame = new window.VideoFrame(exportCanvas, {
        timestamp: tsUs,
        duration: durUs,
      });
      try {
        encoder.encode(frame, { keyFrame: i === 0 || i % keyframeInterval === 0 });
      } finally {
        frame.close();
      }

      const pct = Math.min(95, Math.round(((i + 1) / totalFrames) * 95));
      onProgress?.({
        phase: 'encoding',
        frame: i + 1,
        totalFrames,
        percent: pct,
        elapsedMs: Math.round(performance.now() - startWall),
      });
    }

    onProgress?.({
      phase: 'finalizing',
      frame: totalFrames,
      totalFrames,
      percent: 97,
      elapsedMs: Math.round(performance.now() - startWall),
    });

    await encoder.flush();
    if (encoderError) throw encoderError;
  } finally {
    try {
      if (encoder.state !== 'closed') encoder.close();
    } catch {
      /* noop */
    }
  }

  const webmBytes = muxWebmVideo({
    width,
    height,
    fps: safeFps,
    codec: wcChoice.muxCodec,
    durationMs: expectedDurationMs,
    chunks: encodedChunks,
  });

  const blob = new Blob([webmBytes], { type: wcChoice.mimeType });
  if (blob.size === 0) {
    throw new Error('O arquivo de vídeo gerado está vazio.');
  }

  return {
    blob,
    mimeType: wcChoice.mimeType,
    ext: 'webm',
  };
}

/**
 * Fallback exact-duration recorder:
 * 1. Pre-renders all frames to memory (ImageBitmaps for short/medium clips, WebP/PNG blobs for large clips).
 * 2. Replays pre-rendered frames at strict wall-clock timing into MediaRecorder so slow SVG/WebGL rendering
 *    NEVER inflates the final video duration.
 */
async function encodeWithPacedMediaRecorder({
  format,
  exportCanvas,
  ctx,
  frameTimes,
  expectedDurationMs,
  safeFps,
  width,
  height,
  bitrate,
  useAlpha,
  drawCompositeFrameAt,
  signal,
  onProgress,
  startWall,
}) {
  if (typeof window.MediaRecorder === 'undefined' || typeof exportCanvas.captureStream !== 'function') {
    throw new Error('Este navegador não oferece suporte nativo à gravação de vídeo.');
  }

  const totalFrames = frameTimes.length;
  const estRgbaBytes = width * height * 4 * totalFrames;
  const useBitmaps = estRgbaBytes <= MAX_IN_MEMORY_BITMAP_BYTES && typeof createImageBitmap === 'function';
  const storedFrames = new Array(totalFrames);

  let stream = null;
  let recorder = null;
  const chunks = [];

  const releaseStored = () => {
    for (let i = 0; i < storedFrames.length; i++) {
      const f = storedFrames[i];
      if (!f) continue;
      if (typeof f.close === 'function') {
        try { f.close(); } catch { /* noop */ }
      }
      storedFrames[i] = null;
    }
  };

  try {
    // Phase 1: Pre-render every frame offscreen before starting MediaRecorder
    for (let i = 0; i < totalFrames; i++) {
      if (signal?.aborted) throw new DOMException('Exportação cancelada.', 'AbortError');
      await drawCompositeFrameAt(frameTimes[i]);
      if (useBitmaps) {
        storedFrames[i] = await createImageBitmap(exportCanvas);
      } else {
        storedFrames[i] = await canvasToBlobAsync(
          exportCanvas,
          useAlpha ? 'image/png' : 'image/webp',
          useAlpha ? undefined : 0.92
        );
      }

      const pct = Math.min(55, Math.round(((i + 1) / totalFrames) * 55));
      onProgress?.({
        phase: 'rendering',
        frame: i + 1,
        totalFrames,
        percent: pct,
        elapsedMs: Math.round(performance.now() - startWall),
      });
    }

    // Sliding decode window if frames were stored as Blobs
    const decodedWindow = useBitmaps ? null : new Map();
    const preloadAhead = (fromIdx) => {
      if (!decodedWindow) return;
      for (let k = fromIdx; k < Math.min(totalFrames, fromIdx + 6); k++) {
        if (!decodedWindow.has(k) && storedFrames[k] instanceof Blob) {
          decodedWindow.set(k, decodeBlobToImage(storedFrames[k]));
        }
      }
    };
    const drawStoredFrame = async (idx) => {
      ctx.clearRect(0, 0, width, height);
      if (useBitmaps) {
        const bmp = storedFrames[idx];
        if (bmp) ctx.drawImage(bmp, 0, 0, width, height);
      } else {
        preloadAhead(idx);
        const img = await decodedWindow.get(idx);
        if (img) ctx.drawImage(img, 0, 0, width, height);
        decodedWindow.delete(idx);
        preloadAhead(idx + 1);
      }
    };

    // Draw frame 0 before starting MediaRecorder
    await drawStoredFrame(0);
    if (signal?.aborted) throw new DOMException('Exportação cancelada.', 'AbortError');

    // Prefer manual frame capture (0) when browser supports track.requestFrame()
    let manualCapture = false;
    try {
      stream = exportCanvas.captureStream(0);
      const vt = stream.getVideoTracks?.()[0];
      manualCapture = Boolean(vt && typeof vt.requestFrame === 'function');
      if (!manualCapture) {
        stream.getTracks().forEach((t) => { try { t.stop(); } catch { /* noop */ } });
        stream = exportCanvas.captureStream(safeFps);
      }
    } catch {
      stream = exportCanvas.captureStream(safeFps);
      manualCapture = false;
    }

    const videoTrack = stream.getVideoTracks?.()[0] || null;
    const emitTrackFrame = () => {
      if (manualCapture && videoTrack && typeof videoTrack.requestFrame === 'function') {
        try { videoTrack.requestFrame(); } catch { /* noop */ }
      }
    };

    recorder = createMediaRecorderSafe(stream, format.mimeType, bitrate);
    const stopPromise = new Promise((resolve, reject) => {
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunks.push(ev.data);
      };
      recorder.onerror = (ev) => {
        reject(ev?.error || new Error('Erro durante a gravação do vídeo.'));
      };
      recorder.onstop = () => resolve();
    });

    // Phase 2: Real-time paced playback matching exact expectedDurationMs
    recorder.start(100);
    const recStartWall = performance.now();
    emitTrackFrame();

    const frameStepMs = expectedDurationMs / totalFrames;
    for (let i = 1; i < totalFrames; i++) {
      if (signal?.aborted) {
        try { if (recorder.state !== 'inactive') recorder.stop(); } catch { /* noop */ }
        await stopPromise.catch(() => {});
        throw new DOMException('Exportação cancelada.', 'AbortError');
      }

      const targetMs = i * frameStepMs;
      const waitMs = targetMs - (performance.now() - recStartWall);
      if (waitMs > 1) {
        await sleepMs(waitMs);
      }

      await drawStoredFrame(i);
      emitTrackFrame();

      const pct = Math.min(98, 55 + Math.round(((i + 1) / totalFrames) * 43));
      onProgress?.({
        phase: 'recording',
        frame: i + 1,
        totalFrames,
        percent: pct,
        elapsedMs: Math.round(performance.now() - startWall),
      });
    }

    // Hold final frame so total recorded elapsed time equals exact expectedDurationMs
    const remainingMs = expectedDurationMs - (performance.now() - recStartWall);
    if (remainingMs > 1) {
      await sleepMs(remainingMs);
    }
    emitTrackFrame();

    onProgress?.({
      phase: 'finalizing',
      frame: totalFrames,
      totalFrames,
      percent: 99,
      elapsedMs: Math.round(performance.now() - startWall),
    });

    if (recorder.state !== 'inactive') {
      recorder.stop();
    }
    await stopPromise;

    const finalMime = recorder.mimeType || format.mimeType || `video/${format.ext}`;
    const realExt = finalMime.includes('mp4') ? 'mp4' : 'webm';
    let blob = new Blob(chunks, { type: finalMime });
    if (blob.size === 0) {
      throw new Error('O arquivo de vídeo gerado está vazio. Tente reduzir a escala ou usar WebM VP8.');
    }

    if (realExt === 'webm' && typeof blob.arrayBuffer === 'function') {
      try {
        const rawBytes = new Uint8Array(await blob.arrayBuffer());
        const patched = patchWebmDurationInPlace(rawBytes, expectedDurationMs);
        blob = new Blob([patched], { type: finalMime });
      } catch {
        // Keep original blob if container cannot be patched in-place
      }
    }

    return {
      blob,
      mimeType: finalMime,
      ext: realExt,
    };
  } finally {
    if (stream) {
      stream.getTracks().forEach((t) => {
        try { t.stop(); } catch { /* noop */ }
      });
    }
    releaseStored();
  }
}

/**
 * Exports an artboard animation directly to a downloadable video Blob with exact
 * duration matching the editor timeline (`anim.durationMs * cycles`).
 */
export async function exportAnimationToVideo({
  doc,
  artboard,
  anim,
  lgRenderMode = 'auto',
  scale = 1,
  fps = 30,
  quality = 'high',
  formatId = null,
  cycles = 1,
  transparent = false,
  signal = null,
  onProgress = null,
}) {
  if (!isVideoExportSupported()) {
    throw new Error('Este navegador não oferece suporte nativo à gravação de vídeo (WebCodecs / MediaRecorder).');
  }
  if (!doc || !artboard || !anim) {
    throw new Error('Documento ou animação inválidos para exportação.');
  }

  const format = pickVideoFormat(formatId);
  if (!format) {
    throw new Error('Nenhum codec de vídeo compatível foi encontrado neste navegador.');
  }

  const safeFps = Math.max(12, Math.min(60, Number(fps) || Number(anim.fps) || 30));
  const safeCycles = anim.pingPong ? Math.max(2, Math.round(Number(cycles) || 2)) : Math.max(1, Math.round(Number(cycles) || 1));
  const expectedDurationMs = Math.max(100, Math.round((Number(anim.durationMs) || 4000) * safeCycles));
  const { width, height } = computeExportDimensions(artboard, scale);
  const useAlpha = Boolean(transparent && format.supportsAlpha);
  const bitrate = computeVideoBitrate(width, height, safeFps, quality);
  const frameTimes = buildFrameTimeline(anim.durationMs, safeFps, {
    pingPong: Boolean(anim.pingPong),
    cycles: safeCycles,
  });
  const totalFrames = frameTimes.length;

  // Target output canvas
  const exportCanvas = document.createElement('canvas');
  exportCanvas.width = width;
  exportCanvas.height = height;
  const ctx = exportCanvas.getContext('2d', { alpha: useAlpha });
  if (!ctx) throw new Error('Não foi possível criar o canvas de exportação.');

  // Reusable synchronous snapshot canvas for WebGL2/Canvas2D Liquid Glass buffer safety
  const gpuSnapCanvas = document.createElement('canvas');
  gpuSnapCanvas.width = width;
  gpuSnapCanvas.height = height;
  const gpuSnapCtx = gpuSnapCanvas.getContext('2d', { alpha: true });

  // Hidden full-resolution offscreen stage so mobile previews still export crisp HD frames
  const host = document.createElement('div');
  host.setAttribute('aria-hidden', 'true');
  host.style.cssText = `position:fixed;left:-10000px;top:0;width:${width}px;height:${height}px;overflow:hidden;pointer-events:none;visibility:hidden;z-index:-1;`;
  const offscreenStage = createAnimationStage({
    lgRenderMode: lgRenderMode || 'auto',
    onSelectObject: () => {},
  });
  offscreenStage.el.style.width = `${width}px`;
  offscreenStage.el.style.height = `${height}px`;
  host.appendChild(offscreenStage.el);
  document.body.appendChild(host);

  const startWall = performance.now();

  const cleanup = () => {
    try { offscreenStage.destroy?.(); } catch { /* noop */ }
    try { host.remove(); } catch { /* noop */ }
  };

  async function drawCompositeFrameAt(tMs) {
    const evaluatedDoc = evaluateArtboardAtTime(doc, artboard.id, anim, tMs);
    offscreenStage.renderFrame({
      doc: evaluatedDoc,
      artboard,
      selectedObjectId: null,
      showSelectionOutline: false,
      isPlaying: false,
    });

    const snap = offscreenStage.getExportSnapshot();
    let hasGpuSnapshot = false;

    if (snap.hasGpuGlass && snap.gpuCanvas && gpuSnapCtx) {
      await snap.awaitBackdropReady(140);
      snap.redrawGpu?.();
      try {
        gpuSnapCtx.clearRect(0, 0, width, height);
        if (snap.gpuCanvas.width > 0 && snap.gpuCanvas.height > 0) {
          gpuSnapCtx.drawImage(snap.gpuCanvas, 0, 0, width, height);
          hasGpuSnapshot = true;
        }
      } catch {
        hasGpuSnapshot = false;
      }
    }

    const baseImg = await serializeSvgToImage(snap.svg, width, height, { transparent: useAlpha });
    const upperImg = snap.upperSvg
      ? await serializeSvgToImage(snap.upperSvg, width, height, { transparent: true })
      : null;

    ctx.clearRect(0, 0, width, height);
    if (!useAlpha) {
      ctx.fillStyle = artboard.background || '#FFFFFF';
      ctx.fillRect(0, 0, width, height);
    }
    ctx.drawImage(baseImg, 0, 0, width, height);
    if (hasGpuSnapshot) ctx.drawImage(gpuSnapCanvas, 0, 0, width, height);
    if (upperImg) ctx.drawImage(upperImg, 0, 0, width, height);
  }

  try {
    onProgress?.({ phase: 'preparing', frame: 0, totalFrames, percent: 0, elapsedMs: 0 });

    // Primary path: WebCodecs VideoEncoder + pure-JS WebM muxer (exact timestamps, zero wall-clock drift)
    let encoded = null;
    if (!useAlpha) {
      const wcChoice = await resolveWebCodecsConfig(format.id, width, height, safeFps, bitrate);
      if (wcChoice) {
        try {
          encoded = await encodeWithWebCodecs({
            wcChoice,
            exportCanvas,
            frameTimes,
            expectedDurationMs,
            safeFps,
            width,
            height,
            drawCompositeFrameAt,
            signal,
            onProgress,
            startWall,
          });
        } catch (err) {
          if (err?.name === 'AbortError') throw err;
          encoded = null; // Fall back cleanly to paced MediaRecorder
        }
      }
    }

    if (!encoded) {
      encoded = await encodeWithPacedMediaRecorder({
        format,
        exportCanvas,
        ctx,
        frameTimes,
        expectedDurationMs,
        safeFps,
        width,
        height,
        bitrate,
        useAlpha,
        drawCompositeFrameAt,
        signal,
        onProgress,
        startWall,
      });
    }

    onProgress?.({
      phase: 'done',
      frame: totalFrames,
      totalFrames,
      percent: 100,
      elapsedMs: Math.round(performance.now() - startWall),
    });

    return {
      blob: encoded.blob,
      mimeType: encoded.mimeType,
      ext: encoded.ext,
      width,
      height,
      fps: safeFps,
      durationMs: expectedDurationMs,
      frameCount: totalFrames,
      sizeBytes: encoded.blob.size,
    };
  } finally {
    cleanup();
  }
}
