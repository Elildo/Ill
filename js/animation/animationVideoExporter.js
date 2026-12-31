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
import { detectWebGL2Support } from '../renderer/liquidGlassRendererManager.js';
import { muxWebmVideo, patchWebmDurationInPlace } from './webmMuxer.js';
import { muxMp4Video } from './mp4Muxer.js';

const QUALITY_MULTIPLIERS = {
  standard: 0.08,
  high: 0.16,
  ultra: 0.28,
};

const FORMAT_CANDIDATES = [
  {
    id: 'mp4',
    label: 'MP4 (H.264 · Altíssima definição)',
    shortLabel: 'MP4 H.264',
    ext: 'mp4',
    supportsAlpha: false,
    mimes: [
      'video/mp4;codecs=avc1.640033',
      'video/mp4;codecs=avc1.64002a',
      'video/mp4;codecs=avc1.4d0032',
      'video/mp4;codecs=avc1.42e02a',
      'video/mp4;codecs=avc1.42E01E',
      'video/mp4;codecs=h264',
      'video/mp4',
    ],
  },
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
];

export const MAX_VIDEO_EXPORT_DIM = 4096;
export const MAX_VIDEO_BITRATE = 80_000_000;
export const MIN_BITRATE_MBPS = 2;
export const MAX_BITRATE_MBPS = 20;
export const DEFAULT_BITRATE_MBPS = 12;

export const VIDEO_RESOLUTION_OPTIONS = [
  { id: 'fhd', label: 'Full HD (1080p Real)', shortLabel: 'Full HD', short: 1080, maxLong: 1920, tag: 'fhd' },
  { id: '2k', label: '2K (1440p QHD Real)', shortLabel: '2K QHD', short: 1440, maxLong: 2560, tag: '2k' },
  { id: '4k', label: '4K (2160p UHD Real)', shortLabel: '4K UHD', short: 2160, maxLong: 3840, tag: '4k' },
  { id: 'hd', label: 'HD (720p)', shortLabel: 'HD', short: 720, maxLong: 1280, tag: 'hd' },
  { id: 'native', label: 'Nativo (1× prancheta)', shortLabel: '1×', scale: 1, tag: '1x' },
  { id: 'half', label: 'Leve (0.5× prancheta)', shortLabel: '0.5×', scale: 0.5, tag: '0.5x' },
  { id: '2x', label: 'Dobro (2× prancheta)', shortLabel: '2×', scale: 2, tag: '2x' },
];

export const VIDEO_SCALE_OPTIONS = [
  { value: 0.5, label: '0.5× (Leve)' },
  { value: 1, label: '1× (Nativo)' },
  { value: 1.5, label: '1.5× (Nítido)' },
  { value: 2, label: '2× (Dobro)' },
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
    const wcCandidate =
      webCodecs && (cand.id === 'mp4' || cand.id === 'webm-vp9' || cand.id === 'webm-vp8');
    if (supportedMime || wcCandidate) {
      list.push({
        id: cand.id,
        label: cand.label,
        shortLabel: cand.shortLabel,
        ext: cand.ext,
        mimeType: supportedMime || (cand.id === 'mp4' ? 'video/mp4' : cand.mimes[0]),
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

export function getResolutionBadge(width, height) {
  const shortSide = Math.min(Number(width) || 0, Number(height) || 0);
  const longSide = Math.max(Number(width) || 0, Number(height) || 0);
  if (shortSide >= 2160 || longSide >= 3840) return '4K UHD';
  if (shortSide >= 1440 || longSide >= 2560) return '2K QHD';
  if (shortSide >= 1080 || longSide >= 1920) return 'Full HD';
  if (shortSide >= 720 || longSide >= 1280) return 'HD';
  return 'SD';
}

export function getResolutionOptionById(id) {
  return VIDEO_RESOLUTION_OPTIONS.find((opt) => opt.id === id) || null;
}

/**
 * Ensures even integer dimensions required by H.264/VP8/VP9 encoders.
 * Accepts either a resolution preset id ('hd' | 'fhd' | '2k' | '4k' | 'native' | 'half' | '2x')
 * or a numeric scale multiplier relative to the artboard.
 * Preserves the exact artboard aspect ratio without cropping or distortion.
 */
export function computeExportDimensions(artboard, scaleOrPreset = 1, maxDim = MAX_VIDEO_EXPORT_DIM) {
  const rawW = Math.max(2, Number(artboard?.width) || 1080);
  const rawH = Math.max(2, Number(artboard?.height) || 1080);
  const safeMax = Math.max(2, Math.min(MAX_VIDEO_EXPORT_DIM, Number(maxDim) || MAX_VIDEO_EXPORT_DIM));

  let w = rawW;
  let h = rawH;
  const preset = typeof scaleOrPreset === 'string' ? getResolutionOptionById(scaleOrPreset) : null;

  if (preset && preset.short && preset.maxLong) {
    const aspect = rawW / rawH;
    const capLong = Math.min(preset.maxLong, safeMax);
    if (rawW >= rawH) {
      h = preset.short;
      w = h * aspect;
      if (w > capLong) {
        w = capLong;
        h = w / aspect;
      }
    } else {
      w = preset.short;
      h = w / aspect;
      if (h > capLong) {
        h = capLong;
        w = h * aspect;
      }
    }
  } else {
    const rawScale = preset && Number.isFinite(preset.scale) ? preset.scale : Number(scaleOrPreset);
    const safeScale = Math.max(0.25, Math.min(4, Number.isFinite(rawScale) && rawScale > 0 ? rawScale : 1));
    w = rawW * safeScale;
    h = rawH * safeScale;
  }

  const peak = Math.max(w, h);
  if (peak > safeMax) {
    const factor = safeMax / peak;
    w *= factor;
    h *= factor;
  }

  const evenW = Math.max(2, Math.round(w / 2) * 2);
  const evenH = Math.max(2, Math.round(h / 2) * 2);
  return { width: evenW, height: evenH };
}

export function clampBitrateMbps(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return DEFAULT_BITRATE_MBPS;
  const clamped = Math.max(MIN_BITRATE_MBPS, Math.min(MAX_BITRATE_MBPS, n));
  return Math.round(clamped * 2) / 2;
}

export function recommendedBitrateMbps(width, height, fps = 30, quality = 'high') {
  const bps = computeVideoBitrate(width, height, fps, quality);
  return clampBitrateMbps(bps / 1_000_000);
}

export function computeVideoBitrate(width, height, fps = 30, quality = 'high') {
  const mult = QUALITY_MULTIPLIERS[quality] || QUALITY_MULTIPLIERS.high;
  const pixels = Math.max(1, Number(width) * Number(height));
  const safeFps = Math.max(10, Math.min(60, Number(fps) || 30));
  const raw = Math.round(pixels * safeFps * mult);
  return Math.max(800_000, Math.min(MAX_VIDEO_BITRATE, raw));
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
          if (blob && blob.size > 0) {
            resolve(blob);
            return;
          }
          // Fallback for Android WebViews where image/webp encoding may return null
          if (mime === 'image/webp') {
            try {
              canvas.toBlob(
                (jpegBlob) => {
                  if (jpegBlob && jpegBlob.size > 0) resolve(jpegBlob);
                  else reject(new Error('Falha ao armazenar quadro em memória.'));
                },
                'image/jpeg',
                0.94
              );
              return;
            } catch (fallbackErr) {
              reject(fallbackErr);
              return;
            }
          }
          reject(new Error('Falha ao armazenar quadro em memória.'));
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

export function getH264CodecCandidates(width, height, fps) {
  const pixels = width * height;
  if (pixels > 3_686_400) {
    // 2K+ / 4K UHD (High -> Main -> Baseline at Levels 5.2 / 5.1)
    return fps > 30
      ? ['avc1.640034', 'avc1.640033', 'avc1.4d0034', 'avc1.4d0033', 'avc1.42e033']
      : ['avc1.640033', 'avc1.640034', 'avc1.4d0033', 'avc1.4d0032', 'avc1.42e033'];
  }
  if (pixels > 2_073_600) {
    // 2K QHD (Level 5.0 / 5.1 / 5.2)
    return fps > 30
      ? ['avc1.640033', 'avc1.640032', 'avc1.4d0033', 'avc1.4d0032', 'avc1.42e032']
      : ['avc1.640032', 'avc1.640033', 'avc1.4d0032', 'avc1.64002a', 'avc1.42e032'];
  }
  if (pixels > 921_600) {
    // Full HD 1080p (Level 4.2 for 60fps, 4.0/4.1 for 30fps)
    return fps > 30
      ? ['avc1.64002a', 'avc1.640032', 'avc1.4d002a', 'avc1.42e02a']
      : ['avc1.640028', 'avc1.64002a', 'avc1.4d0028', 'avc1.4d002a', 'avc1.42e028'];
  }
  // HD 720p and below
  return fps > 30
    ? ['avc1.640020', 'avc1.640028', 'avc1.4d0020', 'avc1.42e020']
    : ['avc1.64001f', 'avc1.640028', 'avc1.4d001f', 'avc1.42e01f', 'avc1.42e01e'];
}

export function getVp9CodecString(width, height, fps) {
  const pixels = width * height;
  if (pixels <= 921_600 && fps <= 30) return 'vp09.00.31.08'; // 720p30
  if (pixels <= 2_211_840 && fps <= 60) return 'vp09.00.41.08'; // 1080p60
  if (pixels <= 3_686_400 && fps <= 30) return 'vp09.00.50.08'; // 2K30
  if (pixels <= 8_847_360 && fps <= 30) return 'vp09.00.51.08'; // 4K30
  if (pixels <= 8_847_360 && fps <= 60) return 'vp09.00.52.08'; // 4K60
  return 'vp09.00.60.08'; // 4K+ / high bitrate
}

async function resolveWebCodecsCandidates(formatId, width, height, fps, bitrate) {
  if (!hasWebCodecsSupport()) return [];
  if (
    formatId !== 'mp4' &&
    formatId !== 'webm-vp9' &&
    formatId !== 'webm-vp8' &&
    formatId !== 'webm-auto'
  ) {
    return [];
  }

  let candidates;
  if (formatId === 'mp4') {
    const h264List = getH264CodecCandidates(width, height, fps);
    candidates = h264List.map((codec) => ({
      codec,
      container: 'mp4',
      muxCodec: 'AVC1',
      mimeType: 'video/mp4',
      extra: { avc: { format: 'avc' } },
    }));
  } else if (formatId === 'webm-vp8') {
    candidates = [
      { codec: 'vp8', container: 'webm', muxCodec: 'V_VP8', mimeType: 'video/webm;codecs=vp8' },
    ];
  } else {
    const vp9Str = getVp9CodecString(width, height, fps);
    candidates = [
      { codec: vp9Str, container: 'webm', muxCodec: 'V_VP9', mimeType: 'video/webm;codecs=vp9' },
      { codec: 'vp09.00.52.08', container: 'webm', muxCodec: 'V_VP9', mimeType: 'video/webm;codecs=vp9' },
      { codec: 'vp09.00.51.08', container: 'webm', muxCodec: 'V_VP9', mimeType: 'video/webm;codecs=vp9' },
      { codec: 'vp09.00.50.08', container: 'webm', muxCodec: 'V_VP9', mimeType: 'video/webm;codecs=vp9' },
      { codec: 'vp09.00.41.08', container: 'webm', muxCodec: 'V_VP9', mimeType: 'video/webm;codecs=vp9' },
      { codec: 'vp8', container: 'webm', muxCodec: 'V_VP8', mimeType: 'video/webm;codecs=vp8' },
    ];
  }

  const uniqueCandidates = [];
  const seen = new Set();
  for (let i = 0; i < candidates.length; i++) {
    if (!seen.has(candidates[i].codec)) {
      seen.add(candidates[i].codec);
      uniqueCandidates.push(candidates[i]);
    }
  }

  const bitrateAttempts = bitrate > 45_000_000 ? [bitrate, 45_000_000] : [bitrate];
  // Prefer software encoding first for MP4/VP9 at high quality if hardware is unstable;
  // check no-preference and prefer-software so callers can retry on failure.
  const hwModes = ['prefer-software', 'no-preference'];
  const verified = [];
  const verifiedKeys = new Set();

  for (let b = 0; b < bitrateAttempts.length; b++) {
    const br = bitrateAttempts[b];
    for (let i = 0; i < uniqueCandidates.length; i++) {
      const c = uniqueCandidates[i];
      for (let j = 0; j < hwModes.length; j++) {
        const hw = hwModes[j];
        const vKey = `${c.codec}|${hw}|${br}`;
        if (verifiedKeys.has(vKey)) continue;
        const cfg = {
          codec: c.codec,
          width,
          height,
          bitrate: br,
          framerate: fps,
          latencyMode: 'quality',
          bitrateMode: 'variable',
          hardwareAcceleration: hw,
          ...(c.extra || {}),
        };
        try {
          const support = await window.VideoEncoder.isConfigSupported(cfg);
          const resolvedCfg = support?.config || cfg;
          const exactDims =
            (!resolvedCfg.width || resolvedCfg.width === width) &&
            (!resolvedCfg.height || resolvedCfg.height === height);
          if (support?.supported && exactDims) {
            verifiedKeys.add(vKey);
            verified.push({
              encoderConfig: resolvedCfg,
              container: c.container,
              muxCodec: c.muxCodec,
              mimeType: c.mimeType,
              codecLabel: c.codec,
              hwMode: hw,
            });
            continue;
          }
        } catch {
          // retry without optional bitrateMode/latencyMode for older Android WebViews
        }
        const basicCfg = {
          codec: c.codec,
          width,
          height,
          bitrate: br,
          framerate: fps,
          hardwareAcceleration: hw,
          ...(c.extra || {}),
        };
        try {
          const support = await window.VideoEncoder.isConfigSupported(basicCfg);
          const resolvedCfg = support?.config || basicCfg;
          const exactDims =
            (!resolvedCfg.width || resolvedCfg.width === width) &&
            (!resolvedCfg.height || resolvedCfg.height === height);
          if (support?.supported && exactDims) {
            verifiedKeys.add(vKey);
            verified.push({
              encoderConfig: resolvedCfg,
              container: c.container,
              muxCodec: c.muxCodec,
              mimeType: c.mimeType,
              codecLabel: c.codec,
              hwMode: hw,
            });
          }
        } catch {
          // try next config
        }
      }
    }
    if (verified.length > 0) break;
  }

  return verified;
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
  // Tight GOP (1 second) improves high-motion quality & instant seeking, prevents drift
  const keyframeInterval = Math.max(15, Math.round(safeFps));
  const encodedChunks = [];
  let avcDescription = null;
  let decoderColorSpace = null;
  let encoderError = null;

  const encoder = new window.VideoEncoder({
    output: (chunk, metadata) => {
      try {
        if (metadata?.decoderConfig) {
          if (metadata.decoderConfig.description && !avcDescription) {
            const desc = metadata.decoderConfig.description;
            avcDescription = desc instanceof Uint8Array
              ? new Uint8Array(desc)
              : new Uint8Array(desc.slice ? desc.slice(0) : desc);
          }
          if (metadata.decoderConfig.colorSpace && !decoderColorSpace) {
            const cs = metadata.decoderConfig.colorSpace;
            decoderColorSpace = {
              primaries: cs.primaries,
              transfer: cs.transfer,
              matrix: cs.matrix,
              fullRange: Boolean(cs.fullRange),
            };
          }
        }
        const buf = new Uint8Array(chunk.byteLength);
        chunk.copyTo(buf);
        encodedChunks.push({
          data: buf,
          timestampUs: Number.isFinite(chunk.timestamp) ? chunk.timestamp : 0,
          durationUs: Number.isFinite(chunk.duration) ? chunk.duration : undefined,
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
    const maxQueue = width * height >= 2_073_600 ? 2 : 4;

    for (let i = 0; i < totalFrames; i++) {
      if (signal?.aborted) {
        throw new DOMException('Exportação cancelada.', 'AbortError');
      }
      if (encoderError) throw encoderError;
      if (encoder.state !== 'configured') {
        throw new Error('O codificador de vídeo foi encerrado inesperadamente.');
      }

      await drawCompositeFrameAt(frameTimes[i]);

      while (encoder.encodeQueueSize > maxQueue) {
        if (signal?.aborted) throw new DOMException('Exportação cancelada.', 'AbortError');
        if (encoderError) throw encoderError;
        await sleepMs(6);
      }

      const tsUs = Math.round((i * expectedDurationMs * 1000) / totalFrames);
      const nextTsUs = Math.round(((i + 1) * expectedDurationMs * 1000) / totalFrames);
      const durUs = Math.max(1, nextTsUs - tsUs);

      // Snapshot via ImageBitmap so the encoder receives an immutable copy of the frame.
      // Avoid { premultiplyAlpha: 'none' } which triggers color/stride glitches in Chromium H.264 encoders.
      let bitmap = null;
      let frame = null;
      try {
        if (typeof createImageBitmap === 'function') {
          bitmap = await createImageBitmap(exportCanvas);
          frame = new window.VideoFrame(bitmap, {
            timestamp: tsUs,
            duration: durUs,
            alpha: 'discard',
          });
        } else {
          frame = new window.VideoFrame(exportCanvas, {
            timestamp: tsUs,
            duration: durUs,
            alpha: 'discard',
          });
        }
        encoder.encode(frame, { keyFrame: i === 0 || i % keyframeInterval === 0 });
      } finally {
        if (frame) {
          try { frame.close(); } catch { /* noop */ }
        }
        if (bitmap) {
          try { bitmap.close(); } catch { /* noop */ }
        }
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

  if (wcChoice.container === 'mp4') {
    const mp4Bytes = muxMp4Video({
      width,
      height,
      fps: safeFps,
      durationMs: expectedDurationMs,
      avcDescription,
      colorSpace: decoderColorSpace,
      chunks: encodedChunks,
    });
    const blob = new Blob([mp4Bytes], { type: 'video/mp4' });
    if (blob.size === 0) {
      throw new Error('O arquivo MP4 gerado está vazio.');
    }
    return {
      blob,
      mimeType: 'video/mp4',
      ext: 'mp4',
      codec: wcChoice.codecLabel,
      engine: wcChoice.hwMode === 'prefer-software' ? 'webcodecs-sw' : 'webcodecs-hw',
    };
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
    codec: wcChoice.codecLabel,
    engine: wcChoice.hwMode === 'prefer-software' ? 'webcodecs-sw' : 'webcodecs-hw',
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
      // CRITICAL: decode/resolve frame BEFORE touching exportCanvas so opaque alpha:false
      // canvases never expose a cleared solid-black frame during async decode awaits.
      let frameSource = null;
      if (useBitmaps) {
        frameSource = storedFrames[idx] || null;
      } else {
        preloadAhead(idx);
        frameSource = await decodedWindow.get(idx);
        decodedWindow.delete(idx);
        preloadAhead(idx + 1);
      }
      if (!frameSource) return;
      if (useAlpha) {
        ctx.clearRect(0, 0, width, height);
      }
      ctx.drawImage(frameSource, 0, 0, width, height);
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
      codec: finalMime,
      engine: 'mediarecorder',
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
  resolution = null,
  scale = 1,
  fps = 30,
  quality = 'high',
  bitrateMbps = null,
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
  const { width, height } = computeExportDimensions(artboard, resolution || scale, MAX_VIDEO_EXPORT_DIM);
  const resolutionLabel = getResolutionBadge(width, height);
  const useAlpha = Boolean(transparent && format.supportsAlpha);
  const bitrate =
    bitrateMbps !== null && bitrateMbps !== undefined && Number.isFinite(Number(bitrateMbps))
      ? Math.round(clampBitrateMbps(bitrateMbps) * 1_000_000)
      : computeVideoBitrate(width, height, safeFps, quality);
  const frameTimes = buildFrameTimeline(anim.durationMs, safeFps, {
    pingPong: Boolean(anim.pingPong),
    cycles: safeCycles,
  });
  const totalFrames = frameTimes.length;

  // Target output canvas (receives ONLY completed, atomically blitted frames)
  const exportCanvas = document.createElement('canvas');
  exportCanvas.width = width;
  exportCanvas.height = height;
  const ctx = exportCanvas.getContext('2d', { alpha: useAlpha });
  if (!ctx) throw new Error('Não foi possível criar o canvas de exportação.');

  // Offscreen double-buffer staging canvas so async SVG/WebGL draws never expose blank/black frames
  const stagingCanvas = document.createElement('canvas');
  stagingCanvas.width = width;
  stagingCanvas.height = height;
  const stagingCtx = stagingCanvas.getContext('2d', { alpha: useAlpha });
  if (!stagingCtx) throw new Error('Não foi possível criar o buffer auxiliar de exportação.');

  // Reusable synchronous snapshot canvas for WebGL2/Canvas2D Liquid Glass buffer safety
  const gpuSnapCanvas = document.createElement('canvas');
  gpuSnapCanvas.width = width;
  gpuSnapCanvas.height = height;
  const gpuSnapCtx = gpuSnapCanvas.getContext('2d', { alpha: true });

  // Hidden full-resolution offscreen stage so mobile/desktop previews export real 1080p/2K/4K frames
  const host = document.createElement('div');
  host.setAttribute('aria-hidden', 'true');
  host.style.cssText = `position:fixed;left:-10000px;top:0;width:${width}px;height:${height}px;overflow:hidden;pointer-events:none;opacity:0;z-index:-1;`;
  const webgl2Supported = detectWebGL2Support();
  const exportLgMode = webgl2Supported ? 'webgl2' : (lgRenderMode || 'auto');
  const offscreenStage = createAnimationStage({
    lgRenderMode: exportLgMode,
    strictWebGL2: webgl2Supported,
    qualityLevel: 'export',
    exportSize: { width, height },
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
      await snap.awaitBackdropReady(10000);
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

    // Compose completely on stagingCanvas first
    if (useAlpha) {
      stagingCtx.clearRect(0, 0, width, height);
    } else {
      stagingCtx.fillStyle = artboard.background || '#FFFFFF';
      stagingCtx.fillRect(0, 0, width, height);
    }
    stagingCtx.drawImage(baseImg, 0, 0, width, height);
    if (hasGpuSnapshot) stagingCtx.drawImage(gpuSnapCanvas, 0, 0, width, height);
    if (upperImg) stagingCtx.drawImage(upperImg, 0, 0, width, height);

    // Atomic blit to exportCanvas (no clearRect gap on opaque video exports)
    if (useAlpha) ctx.clearRect(0, 0, width, height);
    ctx.drawImage(stagingCanvas, 0, 0, width, height);
  }

  try {
    onProgress?.({ phase: 'preparing', frame: 0, totalFrames, percent: 0, elapsedMs: 0 });

    // Primary path: WebCodecs VideoEncoder + pure-JS MP4 (H.264) or WebM (VP9/VP8) muxer
    // Exact frame timestamps, zero wall-clock drift, zero black flicker, software retry fallback.
    let encoded = null;
    if (!useAlpha) {
      const wcChoices = await resolveWebCodecsCandidates(format.id, width, height, safeFps, bitrate);
      for (let i = 0; i < wcChoices.length; i++) {
        try {
          encoded = await encodeWithWebCodecs({
            wcChoice: wcChoices[i],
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
          if (encoded) break;
        } catch (err) {
          if (err?.name === 'AbortError') throw err;
          encoded = null; // Retry next verified codec / hwMode candidate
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

    const activeBackend = offscreenStage.getActiveBackend?.() || 'svg';
    const webgl2Warning = !webgl2Supported
      ? 'WebGL2 indisponível neste dispositivo: efeitos com muitas linhas espectrais podem ser simplificados.'
      : '';

    return {
      blob: encoded.blob,
      mimeType: encoded.mimeType,
      ext: encoded.ext,
      codec: encoded.codec || '',
      engine: encoded.engine || '',
      renderBackend: activeBackend,
      webgl2Warning,
      width,
      height,
      resolutionLabel,
      fps: safeFps,
      durationMs: expectedDurationMs,
      frameCount: totalFrames,
      sizeBytes: encoded.blob.size,
      bitrate,
    };
  } finally {
    cleanup();
  }
}
