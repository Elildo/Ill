/**
 * IllustraApp — Interchangeable Renderer Backend Architecture
 *
 * Layer C of the 3-layer rendering architecture.
 * Defines the standardized `RendererBackend` interface implemented by:
 *   - WebGL2 (primary GPU engine)
 *   - Canvas 2D (software/hardware fallback)
 *   - SVG (vector/hybrid export & preview)
 *   - WebGPU (future capability probe — non-mandatory)
 */

import { LiquidGlassWebGLRenderer } from './liquidGlassWebGLRenderer.js';
import { LiquidGlassCanvas2DRenderer } from './liquidGlassCanvas2DRenderer.js';
import { buildSceneDependencyGraph, planExportTiles, resolveRenderQualityConfig } from './renderCore.js';
import { exportArtboardToSvg } from '../export/svgExporter.js';

/**
 * Abstract base contract every rendering engine must satisfy.
 */
export class RendererBackend {
  constructor(id, label) {
    this.id = id;
    this.label = label;
    this.initialized = false;
    this.contextLost = false;
  }

  getCapabilities() {
    return {
      id: this.id,
      label: this.label,
      available: false,
      unavailableReason: 'Backend não implementado.',
      gpuAccelerated: false,
      supportsIncrementalRegions: false,
      supportsLiquidGlass: false,
      supportsVectorExport: false,
      supportsRasterExport: false,
      maxTextureSize: 0,
      rendererName: '',
      vendor: '',
    };
  }

  initialize(_opts = {}) {
    this.initialized = true;
    return this.getCapabilities().available;
  }

  render(_frame) {
    return false;
  }

  renderRegion(frame, _region) {
    return this.render(frame);
  }

  renderObject(frame, objectId) {
    const graph = frame?.graph || (frame?.doc ? buildSceneDependencyGraph(frame.doc, frame.artboards) : null);
    const node = graph?.nodes?.get(objectId);
    return this.renderRegion(frame, node?.expandedBounds || null);
  }

  renderPreview(frame) {
    return this.render(frame);
  }

  async exportImage(_doc, _artboard, _options = {}) {
    throw new Error(`exportImage() não suportado pelo backend "${this.id}".`);
  }

  dispose() {
    this.initialized = false;
  }
}

/**
 * Probes host graphics capabilities (WebGL2, WebGPU, Canvas 2D, SVG, GPU limits).
 * Safe in headless Node.js test environments where DOM/navigator do not exist.
 */
export function probeGpuCapabilities() {
  const hasDom = typeof document !== 'undefined';
  const hasNavigator = typeof navigator !== 'undefined';
  const ua = hasNavigator ? String(navigator.userAgent || '') : '';
  const isAndroid = /Android/i.test(ua);
  const isMobile = isAndroid || /iPhone|iPad|iPod|Mobile/i.test(ua);
  const deviceMemoryGB = hasNavigator && Number.isFinite(Number(navigator.deviceMemory))
    ? Number(navigator.deviceMemory)
    : null;
  const hardwareConcurrency = hasNavigator && Number.isFinite(Number(navigator.hardwareConcurrency))
    ? Number(navigator.hardwareConcurrency)
    : null;

  let webgl2 = false;
  let webgl2Reason = hasDom ? 'WebGL2 indisponível neste dispositivo/navegador.' : 'Ambiente sem DOM (Node/headless).';
  let maxTextureSize = 0;
  let maxRenderbufferSize = 0;
  let maxColorAttachments = 0;
  let floatTextureLinear = false;
  let rendererName = '';
  let vendor = '';

  if (hasDom) {
    try {
      const c = document.createElement('canvas');
      const gl = c.getContext('webgl2', { alpha: true, antialias: false, preserveDrawingBuffer: false });
      if (gl) {
        webgl2 = true;
        webgl2Reason = '';
        maxTextureSize = Number(gl.getParameter(gl.MAX_TEXTURE_SIZE)) || 4096;
        maxRenderbufferSize = Number(gl.getParameter(gl.MAX_RENDERBUFFER_SIZE)) || maxTextureSize;
        maxColorAttachments = Number(gl.getParameter(gl.MAX_COLOR_ATTACHMENTS)) || 4;
        floatTextureLinear = Boolean(gl.getExtension('OES_texture_float_linear'));
        try {
          const dbg = gl.getExtension('WEBGL_debug_renderer_info');
          if (dbg) {
            rendererName = String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || '');
            vendor = String(gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL) || '');
          } else {
            rendererName = String(gl.getParameter(gl.RENDERER) || '');
            vendor = String(gl.getParameter(gl.VENDOR) || '');
          }
        } catch {
          /* ignore restricted GPU strings */
        }
        // Explicitly release probe context so we don't consume a mobile GPU context slot
        try {
          gl.getExtension('WEBGL_lose_context')?.loseContext();
        } catch {
          /* ignore */
        }
      }
      c.width = 0;
      c.height = 0;
    } catch (err) {
      webgl2 = false;
      webgl2Reason = err?.message || 'Erro ao inicializar WebGL2.';
    }
  }

  let canvas2d = false;
  if (hasDom) {
    try {
      const c = document.createElement('canvas');
      canvas2d = Boolean(c.getContext('2d'));
      c.width = 0;
      c.height = 0;
    } catch {
      canvas2d = false;
    }
  }

  const webgpuSupportedApi = Boolean(hasNavigator && navigator.gpu && typeof navigator.gpu.requestAdapter === 'function');
  const svgAvailable = true; // Pure string SVG generation works in both browser and Node.js

  return {
    webgl2: {
      available: webgl2,
      reason: webgl2Reason,
      maxTextureSize,
      maxRenderbufferSize,
      maxColorAttachments,
      floatTextureLinear,
      rendererName,
      vendor,
    },
    canvas2d: {
      available: canvas2d,
      reason: canvas2d ? '' : (hasDom ? 'Canvas 2D indisponível.' : 'Ambiente sem DOM (Node/headless).'),
    },
    svg: {
      available: svgAvailable,
      reason: '',
    },
    webgpu: {
      available: false, // Future backend: probe API only, never required
      apiDetected: webgpuSupportedApi,
      reason: webgpuSupportedApi
        ? 'API WebGPU detectada (backend experimental reservado para futura versão).'
        : 'WebGPU não suportado neste dispositivo/navegador.',
    },
    platform: {
      isAndroid,
      isMobile,
      deviceMemoryGB,
      hardwareConcurrency,
      offscreenCanvas: typeof OffscreenCanvas !== 'undefined',
      compressionStream: typeof CompressionStream !== 'undefined',
    },
  };
}

export class WebGL2RendererBackend extends RendererBackend {
  constructor(canvasEl = null, caps = null) {
    super('webgl2', 'WebGL2 GPU (Principal)');
    this.canvas = canvasEl;
    this._caps = caps;
    this.impl = null;
  }

  getCapabilities() {
    const probed = this._caps || probeGpuCapabilities();
    const available = this.impl ? this.impl.isAvailable() : probed.webgl2.available;
    return {
      id: this.id,
      label: this.label,
      available,
      unavailableReason: available ? '' : (this.contextLost ? 'Contexto WebGL2 perdido.' : probed.webgl2.reason),
      gpuAccelerated: true,
      supportsIncrementalRegions: true,
      supportsLiquidGlass: true,
      supportsVectorExport: false,
      supportsRasterExport: available,
      maxTextureSize: probed.webgl2.maxTextureSize || 4096,
      rendererName: probed.webgl2.rendererName || '',
      vendor: probed.webgl2.vendor || '',
    };
  }

  initialize({ canvasEl } = {}) {
    if (canvasEl) this.canvas = canvasEl;
    if (!this.canvas || typeof document === 'undefined') {
      this.initialized = false;
      return false;
    }
    if (!this.impl) {
      this.impl = new LiquidGlassWebGLRenderer(this.canvas);
    }
    this.contextLost = Boolean(this.impl.contextLost);
    this.initialized = this.impl.isAvailable();
    return this.initialized;
  }

  render(frame) {
    if (!this.impl?.isAvailable()) {
      this.contextLost = Boolean(this.impl?.contextLost);
      return false;
    }
    return this.impl.render(frame);
  }

  renderRegion(frame, region) {
    if (!region || !this.impl?.isAvailable()) return this.render(frame);
    // Scissor-free safe call: passes region hint while keeping full shader parity
    return this.impl.render({ ...frame, dirtyRegion: region });
  }

  renderPreview(frame) {
    const q = resolveRenderQualityConfig(frame?.qualityLevel || 'balanced', {
      viewportW: frame?.viewportW,
      viewportH: frame?.viewportH,
      rawDpr: frame?.dpr,
      glassCount: frame?.plan?.glassEntries?.length || 0,
      lowComplexity: frame?.lowComplexity,
    });
    return this.render({
      ...frame,
      dpr: q.effectiveDpr * q.effectivePreviewScale,
    });
  }

  async exportImage(doc, artboard, options = {}) {
    const { exportArtboardToPngBlob } = await import('../export/pngExporter.js');
    return exportArtboardToPngBlob(doc, artboard, {
      ...options,
      renderer: 'webgl2',
      qualityLevel: 'export',
      tilePlan: planExportTiles(
        Math.round(artboard.width * (options.scale || 1)),
        Math.round(artboard.height * (options.scale || 1)),
        { maxTextureSize: this.getCapabilities().maxTextureSize, overlapPx: options.overlapPx ?? 64 }
      ),
    });
  }

  dispose() {
    this.impl?.destroy?.();
    this.impl = null;
    super.dispose();
  }
}

export class Canvas2DRendererBackend extends RendererBackend {
  constructor(canvasEl = null, caps = null) {
    super('canvas2d', 'Canvas 2D (Fallback)');
    this.canvas = canvasEl;
    this._caps = caps;
    this.impl = null;
  }

  getCapabilities() {
    const probed = this._caps || probeGpuCapabilities();
    const available = this.impl ? this.impl.isAvailable() : probed.canvas2d.available;
    return {
      id: this.id,
      label: this.label,
      available,
      unavailableReason: available ? '' : probed.canvas2d.reason,
      gpuAccelerated: false,
      supportsIncrementalRegions: true,
      supportsLiquidGlass: true,
      supportsVectorExport: false,
      supportsRasterExport: available,
      maxTextureSize: 8192,
      rendererName: 'Canvas 2D',
      vendor: 'Browser',
    };
  }

  initialize({ canvasEl } = {}) {
    if (canvasEl) this.canvas = canvasEl;
    if (!this.canvas || typeof document === 'undefined') {
      this.initialized = false;
      return false;
    }
    if (!this.impl) {
      this.impl = new LiquidGlassCanvas2DRenderer(this.canvas);
    }
    this.initialized = this.impl.isAvailable();
    return this.initialized;
  }

  render(frame) {
    if (!this.impl?.isAvailable()) return false;
    return this.impl.render(frame);
  }

  renderRegion(frame, region) {
    if (!region || !this.impl?.isAvailable()) return this.render(frame);
    return this.impl.render({ ...frame, dirtyRegion: region });
  }

  async exportImage(doc, artboard, options = {}) {
    const { exportArtboardToPngBlob } = await import('../export/pngExporter.js');
    return exportArtboardToPngBlob(doc, artboard, {
      ...options,
      renderer: 'canvas2d',
      qualityLevel: 'export',
    });
  }

  dispose() {
    this.impl?.destroy?.();
    this.impl = null;
    super.dispose();
  }
}

export class SvgRendererBackend extends RendererBackend {
  constructor() {
    super('svg', 'SVG Vetorial');
  }

  getCapabilities() {
    return {
      id: this.id,
      label: this.label,
      available: true,
      unavailableReason: '',
      gpuAccelerated: false,
      supportsIncrementalRegions: false,
      supportsLiquidGlass: true,
      supportsVectorExport: true,
      supportsRasterExport: typeof document !== 'undefined',
      maxTextureSize: Infinity,
      rendererName: 'SVG DOM / XML',
      vendor: 'W3C',
    };
  }

  initialize() {
    this.initialized = true;
    return true;
  }

  render(frame) {
    if (!frame?.doc || !frame?.artboard) return false;
    this.lastSvg = exportArtboardToSvg(frame.doc, frame.artboard, frame.svgOptions || {});
    return true;
  }

  async exportImage(doc, artboard, options = {}) {
    const svg = exportArtboardToSvg(doc, artboard, options);
    return new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
  }
}

export class WebGpuFutureBackend extends RendererBackend {
  constructor(caps = null) {
    super('webgpu', 'WebGPU (Futuro)');
    this._caps = caps;
  }

  getCapabilities() {
    const probed = this._caps || probeGpuCapabilities();
    return {
      id: this.id,
      label: this.label,
      available: false,
      unavailableReason: probed.webgpu.reason,
      gpuAccelerated: probed.webgpu.apiDetected,
      supportsIncrementalRegions: false,
      supportsLiquidGlass: false,
      supportsVectorExport: false,
      supportsRasterExport: false,
      maxTextureSize: 0,
      rendererName: probed.webgpu.apiDetected ? 'WebGPU API detectada (não ativo)' : '',
      vendor: '',
    };
  }

  initialize() {
    return false;
  }

  render() {
    return false;
  }
}

/**
 * Creates a registry containing all known interchangeable backends.
 */
export function createRendererBackendRegistry(caps = null) {
  const probed = caps || probeGpuCapabilities();
  const backends = new Map([
    ['webgl2', new WebGL2RendererBackend(null, probed)],
    ['canvas2d', new Canvas2DRendererBackend(null, probed)],
    ['svg', new SvgRendererBackend()],
    ['webgpu', new WebGpuFutureBackend(probed)],
  ]);

  return {
    caps: probed,
    get(id) {
      return backends.get(id) || null;
    },
    list() {
      return Array.from(backends.values()).map((b) => b.getCapabilities());
    },
    selectBest(requestedId = 'auto') {
      return selectBestBackend(requestedId, probed);
    },
    disposeAll() {
      backends.forEach((b) => b.dispose());
    },
  };
}

/**
 * Picks the highest-priority available backend matching the user preference.
 */
export function selectBestBackend(requestedId = 'auto', caps = null) {
  const probed = caps || probeGpuCapabilities();
  const req = String(requestedId || 'auto');

  if (req === 'svg') return 'svg';
  if (req === 'canvas2d') return probed.canvas2d.available ? 'canvas2d' : 'svg';
  if (req === 'webgl2') {
    if (probed.webgl2.available) return 'webgl2';
    if (probed.canvas2d.available) return 'canvas2d';
    return 'svg';
  }
  if (req === 'webgpu') {
    if (probed.webgpu.available) return 'webgpu';
    if (probed.webgl2.available) return 'webgl2';
    if (probed.canvas2d.available) return 'canvas2d';
    return 'svg';
  }
  // 'auto'
  if (probed.webgl2.available) return 'webgl2';
  if (probed.canvas2d.available) return 'canvas2d';
  return 'svg';
}
