/**
 * IllustraApp — Central Android WebView & Cross-Browser Compatibility Layer.
 *
 * Single source of truth for:
 *  - Environment detection (Android OS, System WebView, Chromium major, origin protocol)
 *  - Feature & capability probing (WebGL2, WebGPU, IndexedDB, LocalStorage, APIs)
 *  - Safe fallbacks for missing Web APIs (replaceChildren, clipboard, downloads,
 *    AbortController, Pointer Capture, createImageBitmap)
 *  - Global diagnostic capture (window.onerror, unhandledrejection, fatal boot fallback)
 *    surfaced via window.IllustraDiagnostics for WebChromeClient / native inspection
 *    without cluttering the production UI.
 */

const MAX_DIAG_EVENTS = 60;
const diagEvents = [];
let diagnosticsInstalled = false;
let lastWebGpuProbe = { probed: false, available: false, reason: 'Não verificado.' };

function parseAndroidVersion(ua) {
  const m = String(ua || '').match(/Android\s+(\d+(?:\.\d+)*)/i);
  return m ? m[1] : null;
}

function parseChromiumMajor(ua) {
  const m = String(ua || '').match(/(?:Chrome|Chromium)\/(\d+)/i);
  return m ? Number(m[1]) : null;
}

function detectWebView(ua) {
  const s = String(ua || '');
  // Standard Android System WebView includes "; wv)" or "Version/X.Y Chrome/..."
  return /;\s*wv\)/i.test(s) || (/Android/i.test(s) && /Version\/\d+\.\d+/i.test(s));
}

export function getWebViewEnvironment() {
  const hasNav = typeof navigator !== 'undefined';
  const hasWin = typeof window !== 'undefined';
  const ua = hasNav ? String(navigator.userAgent || '') : '';
  const protocol = hasWin && window.location ? String(window.location.protocol || '') : '';
  const host = hasWin && window.location ? String(window.location.hostname || '') : '';
  const isAndroid = /Android/i.test(ua);
  const isWebView = detectWebView(ua);
  const isIOS = /iPhone|iPad|iPod/i.test(ua);
  const isAppAssetsOrigin = host === 'appassets.androidplatform.net';
  const isFileProtocol = protocol === 'file:';

  return {
    userAgent: ua,
    isAndroid,
    isWebView,
    isIOS,
    isMobile: isAndroid || isIOS || /Mobile/i.test(ua),
    androidVersion: parseAndroidVersion(ua),
    chromiumMajor: parseChromiumMajor(ua),
    protocol,
    host,
    isAppAssetsOrigin,
    isFileProtocol,
    isSecureContext: hasWin ? Boolean(window.isSecureContext) : false,
    online: hasNav && typeof navigator.onLine === 'boolean' ? navigator.onLine : true,
  };
}

export function checkStorageAvailable(type = 'localStorage') {
  if (typeof window === 'undefined') return { available: false, reason: 'Ambiente sem window.' };
  if (type === 'indexedDB') {
    try {
      const idb = window.indexedDB;
      return {
        available: Boolean(idb && typeof idb.open === 'function'),
        reason: idb ? '' : 'IndexedDB indisponível neste WebView.',
      };
    } catch (err) {
      return { available: false, reason: err?.message || 'Acesso ao IndexedDB bloqueado.' };
    }
  }
  try {
    const store = window[type];
    if (!store) return { available: false, reason: `${type} ausente.` };
    const k = '__illustra_probe__';
    store.setItem(k, '1');
    store.removeItem(k);
    return { available: true, reason: '' };
  } catch (err) {
    return { available: false, reason: err?.message || `${type} bloqueado ou sem quota.` };
  }
}

export function probeWebGL2Safe() {
  if (typeof document === 'undefined') {
    return { available: false, reason: 'Ambiente sem DOM.', maxTextureSize: 0, renderer: '' };
  }
  try {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2', { alpha: true, antialias: false, preserveDrawingBuffer: false });
    if (!gl) {
      c.width = 0;
      c.height = 0;
      return { available: false, reason: 'WebGL2 não suportado ou desabilitado.', maxTextureSize: 0, renderer: '' };
    }
    const maxTextureSize = Number(gl.getParameter(gl.MAX_TEXTURE_SIZE)) || 0;
    const maxRenderbufferSize = Number(gl.getParameter(gl.MAX_RENDERBUFFER_SIZE)) || maxTextureSize;
    let renderer = '';
    try {
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      renderer = String((dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)) || '');
    } catch {
      /* ignore restricted GPU string */
    }
    try {
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    } catch {
      /* ignore */
    }
    c.width = 0;
    c.height = 0;
    return { available: true, reason: '', maxTextureSize, maxRenderbufferSize, renderer };
  } catch (err) {
    return { available: false, reason: err?.message || 'Erro ao inicializar WebGL2.', maxTextureSize: 0, renderer: '' };
  }
}

export async function probeWebGpuAdapterSafe() {
  if (typeof navigator === 'undefined' || !navigator.gpu || typeof navigator.gpu.requestAdapter !== 'function') {
    lastWebGpuProbe = { probed: true, available: false, reason: 'API navigator.gpu ausente.' };
    return lastWebGpuProbe;
  }
  try {
    const adapter = await navigator.gpu.requestAdapter();
    lastWebGpuProbe = adapter
      ? { probed: true, available: true, reason: '' }
      : { probed: true, available: false, reason: 'requestAdapter() retornou null; mantendo WebGL2.' };
  } catch (err) {
    lastWebGpuProbe = { probed: true, available: false, reason: err?.message || 'Falha ao consultar adaptador WebGPU.' };
  }
  return lastWebGpuProbe;
}

export function detectVideoExportSupport() {
  const hasWebCodecs =
    typeof VideoEncoder !== 'undefined' &&
    typeof VideoEncoder.isConfigSupported === 'function' &&
    typeof VideoFrame !== 'undefined';
  let hasMediaRecorder = false;
  if (typeof MediaRecorder !== 'undefined' && typeof document !== 'undefined') {
    try {
      const probe = document.createElement('canvas');
      hasMediaRecorder = typeof probe.captureStream === 'function';
      probe.width = 0;
      probe.height = 0;
    } catch {
      hasMediaRecorder = false;
    }
  }
  return {
    hasWebCodecs,
    hasMediaRecorder,
    canExportVideo: hasWebCodecs || hasMediaRecorder,
  };
}

export function getWebViewCapabilities() {
  const hasWin = typeof window !== 'undefined';
  const hasNav = typeof navigator !== 'undefined';
  const video = detectVideoExportSupport();
  const webgl2 = probeWebGL2Safe();
  const localStorageStatus = checkStorageAvailable('localStorage');
  const indexedDBStatus = checkStorageAvailable('indexedDB');

  return {
    webgl2,
    webgpu: {
      apiPresent: Boolean(hasNav && navigator.gpu && typeof navigator.gpu.requestAdapter === 'function'),
      ...lastWebGpuProbe,
    },
    indexedDB: indexedDBStatus.available,
    localStorage: localStorageStatus.available,
    queryLocalFonts: Boolean(hasWin && typeof window.queryLocalFonts === 'function'),
    clipboard: Boolean(hasNav && navigator.clipboard && typeof navigator.clipboard.writeText === 'function'),
    share: Boolean(hasNav && typeof navigator.share === 'function'),
    filePickerApi: Boolean(hasWin && typeof window.showOpenFilePicker === 'function'),
    saveFilePickerApi: Boolean(hasWin && typeof window.showSaveFilePicker === 'function'),
    decompressionStream: typeof DecompressionStream !== 'undefined',
    compressionStream: typeof CompressionStream !== 'undefined',
    offscreenCanvas: typeof OffscreenCanvas !== 'undefined',
    createImageBitmap: typeof createImageBitmap === 'function',
    resizeObserver: typeof ResizeObserver !== 'undefined',
    intersectionObserver: typeof IntersectionObserver !== 'undefined',
    pointerEvent: typeof PointerEvent !== 'undefined',
    cryptoSubtle: Boolean(typeof crypto !== 'undefined' && crypto && crypto.subtle),
    replaceChildren: Boolean(typeof Element !== 'undefined' && typeof Element.prototype.replaceChildren === 'function'),
    fontFace: typeof FontFace !== 'undefined',
    videoExport: video,
  };
}

/* ---------- Safe Cross-Browser API Helpers ---------- */

export function safeSetPointerCapture(el, pointerId) {
  if (!el || typeof el.setPointerCapture !== 'function' || pointerId === undefined) return;
  try {
    el.setPointerCapture(pointerId);
  } catch {
    /* Android WebView / synthetic pointers may reject capture */
  }
}

export function safeReleasePointerCapture(el, pointerId) {
  if (!el || typeof el.releasePointerCapture !== 'function' || pointerId === undefined) return;
  try {
    if (typeof el.hasPointerCapture === 'function' && !el.hasPointerCapture(pointerId)) {
      return;
    }
    el.releasePointerCapture(pointerId);
  } catch {
    /* Pointer may already be released or cancelled by OS gesture */
  }
}

/**
 * Drop-in replacement for Element.prototype.replaceChildren (missing in WebView < 86 / Safari < 14).
 */
export function setElementChildren(parent, ...nodes) {
  if (!parent) return;
  if (typeof parent.replaceChildren === 'function') {
    parent.replaceChildren(...nodes);
    return;
  }
  while (parent.firstChild) {
    parent.removeChild(parent.firstChild);
  }
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    if (n === null || n === undefined || n === false) continue;
    if (typeof n === 'string' || typeof n === 'number') {
      parent.appendChild(document.createTextNode(String(n)));
    } else {
      parent.appendChild(n);
    }
  }
}

export async function copyTextToClipboard(text) {
  const str = String(text ?? '');
  if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(str);
      return true;
    } catch {
      /* Fall through to execCommand fallback */
    }
  }
  if (typeof document === 'undefined') return false;
  let ta = null;
  try {
    ta = document.createElement('textarea');
    ta.value = str;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '-9999px';
    ta.style.left = '-9999px';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    if (typeof ta.setSelectionRange === 'function') {
      ta.setSelectionRange(0, str.length);
    }
    return typeof document.execCommand === 'function' ? Boolean(document.execCommand('copy')) : false;
  } catch {
    return false;
  } finally {
    if (ta && ta.parentNode) ta.parentNode.removeChild(ta);
  }
}

export async function readTextFromClipboard() {
  if (typeof navigator === 'undefined' || !navigator.clipboard || typeof navigator.clipboard.readText !== 'function') {
    return null;
  }
  try {
    return await navigator.clipboard.readText();
  } catch {
    return null;
  }
}

/**
 * Triggers a Blob download with a 15s revoke timeout so Android DownloadManager
 * has time to consume the object URL before invalidation.
 */
export function downloadBlobCompat(blobOrFilename, filenameOrBlob, mimeType = 'application/octet-stream') {
  if (typeof document === 'undefined') return false;
  // Support both (blob, filename) and (filename, blob) signatures cleanly
  let blob = blobOrFilename;
  let filename = filenameOrBlob;
  if (typeof blobOrFilename === 'string' && filenameOrBlob && typeof filenameOrBlob !== 'string') {
    filename = blobOrFilename;
    blob = filenameOrBlob;
  } else if (typeof blobOrFilename === 'string' && typeof filenameOrBlob === 'string') {
    blob = new Blob([blobOrFilename], { type: mimeType });
    filename = filenameOrBlob;
  }
  if (!blob) return false;

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = String(filename || 'arquivo');
  a.rel = 'noopener';
  a.style.display = 'none';
  document.body.appendChild(a);
  try {
    a.click();
  } finally {
    if (a.parentNode) a.parentNode.removeChild(a);
    window.setTimeout(() => {
      try {
        URL.revokeObjectURL(url);
      } catch {
        /* ignore */
      }
    }, 15000);
  }
  return true;
}

export function createSafeAbortController() {
  if (typeof AbortController !== 'undefined') {
    return new AbortController();
  }
  const listeners = [];
  const signal = {
    aborted: false,
    addEventListener(type, fn) {
      if (type === 'abort' && typeof fn === 'function') listeners.push(fn);
    },
    removeEventListener(type, fn) {
      const idx = listeners.indexOf(fn);
      if (idx >= 0) listeners.splice(idx, 1);
    },
  };
  return {
    signal,
    abort() {
      if (signal.aborted) return;
      signal.aborted = true;
      listeners.slice().forEach((fn) => {
        try {
          fn();
        } catch {
          /* ignore */
        }
      });
    },
  };
}

export function supportsCssAspectRatio() {
  if (typeof CSS === 'undefined' || typeof CSS.supports !== 'function') return false;
  try {
    return CSS.supports('aspect-ratio', '1 / 1');
  } catch {
    return false;
  }
}

/**
 * Decodes a raster Blob into an ImageBitmap or HTMLImageElement drawable source,
 * working reliably even on older Android WebViews lacking createImageBitmap.
 */
export async function decodeBlobToCanvasSource(blob) {
  if (!blob) throw new Error('Blob de imagem inválido.');
  if (typeof createImageBitmap === 'function') {
    try {
      const bmp = await createImageBitmap(blob);
      return {
        source: bmp,
        width: bmp.width,
        height: bmp.height,
        close: () => {
          try {
            if (typeof bmp.close === 'function') bmp.close();
          } catch {
            /* ignore */
          }
        },
      };
    } catch {
      /* Fall back to HTMLImageElement */
    }
  }
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error('Falha ao decodificar imagem.'));
      i.src = url;
    });
    return {
      source: img,
      width: img.naturalWidth || img.width,
      height: img.naturalHeight || img.height,
      close: () => URL.revokeObjectURL(url),
    };
  } catch (err) {
    URL.revokeObjectURL(url);
    throw err;
  }
}

export function bytesToBase64Pure(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < u8.length; i += chunk) {
    bin += String.fromCharCode.apply(null, u8.subarray(i, i + chunk));
  }
  return btoa(bin);
}

/* ---------- Diagnostics & Fatal Error Capture ---------- */

export function recordDiagnosticEvent(kind, message, detail = null) {
  const entry = {
    ts: Date.now(),
    kind: String(kind || 'info'),
    message: String(message || ''),
    detail: detail ? String(detail).slice(0, 800) : '',
  };
  diagEvents.push(entry);
  if (diagEvents.length > MAX_DIAG_EVENTS) {
    diagEvents.shift();
  }
  if (kind === 'error' || kind === 'fatal') {
    console.error(`[IllustraDiag:${entry.kind}] ${entry.message}`, entry.detail);
  }
  return entry;
}

export function getDiagnosticsReport() {
  return {
    timestamp: new Date().toISOString(),
    environment: getWebViewEnvironment(),
    capabilities: getWebViewCapabilities(),
    events: diagEvents.slice(),
  };
}

export function installWebViewDiagnostics() {
  if (typeof window === 'undefined' || diagnosticsInstalled) return;
  diagnosticsInstalled = true;

  // Safe polyfill for Element.prototype.replaceChildren on WebView < 86
  if (typeof Element !== 'undefined' && typeof Element.prototype.replaceChildren !== 'function') {
    try {
      Element.prototype.replaceChildren = function replaceChildrenPolyfill(...nodes) {
        setElementChildren(this, ...nodes);
      };
    } catch {
      /* ignore if sealed */
    }
  }

  window.addEventListener('error', (ev) => {
    const target = ev?.target;
    if (target && target !== window && (target.tagName === 'SCRIPT' || target.tagName === 'LINK' || target.tagName === 'IMG')) {
      recordDiagnosticEvent(
        'resource-error',
        `Falha ao carregar ${target.tagName}: ${target.src || target.href || '(desconhecido)'}`
      );
      return;
    }
    recordDiagnosticEvent(
      'error',
      ev?.message || 'Erro JavaScript não tratado.',
      ev?.error?.stack || `${ev?.filename || ''}:${ev?.lineno || 0}:${ev?.colno || 0}`
    );
  }, true);

  window.addEventListener('unhandledrejection', (ev) => {
    const reason = ev?.reason;
    recordDiagnosticEvent(
      'unhandledrejection',
      reason?.message || String(reason || 'Promise rejeitada sem tratamento.'),
      reason?.stack || ''
    );
  });

  window.IllustraDiagnostics = {
    getReport: getDiagnosticsReport,
    getEvents: () => diagEvents.slice(),
    clearEvents: () => { diagEvents.length = 0; },
    probeWebGpu: probeWebGpuAdapterSafe,
  };
}

export function renderFatalBootFallback(error) {
  if (typeof document === 'undefined') return;
  recordDiagnosticEvent('fatal', error?.message || String(error), error?.stack || '');
  const root = document.getElementById('app') || document.body;
  if (!root) return;
  while (root.firstChild) root.removeChild(root.firstChild);

  const report = getDiagnosticsReport();
  const box = document.createElement('div');
  box.setAttribute(
    'style',
    'position:fixed;top:0;right:0;bottom:0;left:0;display:flex;align-items:center;justify-content:center;padding:20px;background:#0f172a;color:#f8fafc;font-family:system-ui,-apple-system,sans-serif;z-index:99999;'
  );
  const card = document.createElement('div');
  card.setAttribute(
    'style',
    'max-width:460px;width:100%;background:#1e293b;border:1px solid rgba(255,255,255,0.14);border-radius:16px;padding:20px;box-sizing:border-box;'
  );
  const title = document.createElement('h2');
  title.textContent = 'Illustra Studio — Diagnóstico de Inicialização';
  title.setAttribute('style', 'margin:0 0 8px;font-size:17px;font-weight:700;');
  const desc = document.createElement('p');
  desc.textContent = error?.message || 'Ocorreu uma falha ao iniciar o editor neste WebView.';
  desc.setAttribute('style', 'margin:0 0 12px;font-size:13px;color:#cbd5e1;line-height:1.45;');
  const pre = document.createElement('pre');
  pre.textContent = JSON.stringify(
    {
      android: report.environment.androidVersion,
      chromium: report.environment.chromiumMajor,
      isWebView: report.environment.isWebView,
      webgl2: report.capabilities.webgl2.available,
      indexedDB: report.capabilities.indexedDB,
      localStorage: report.capabilities.localStorage,
      origin: `${report.environment.protocol}//${report.environment.host}`,
    },
    null,
    2
  );
  pre.setAttribute(
    'style',
    'margin:0 0 14px;padding:10px;border-radius:10px;background:#0f172a;color:#93c5fd;font-size:11px;overflow:auto;max-height:180px;'
  );
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.textContent = 'Recarregar Editor';
  btn.setAttribute(
    'style',
    'width:100%;padding:12px;border:none;border-radius:10px;background:#2563eb;color:#ffffff;font-weight:600;font-size:14px;cursor:pointer;'
  );
  btn.onclick = () => {
    try {
      window.location.reload();
    } catch {
      /* ignore */
    }
  };
  card.appendChild(title);
  card.appendChild(desc);
  card.appendChild(pre);
  card.appendChild(btn);
  box.appendChild(card);
  root.appendChild(box);
}
