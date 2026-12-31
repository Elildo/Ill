import {
  buildSceneGlassPlan,
  computeWorldBackdropRect,
  GlassObjectMaskCache,
  SharedBackdropRasterCache,
} from './liquidGlassSharedBackdrop.js';
import { LiquidGlassWebGLRenderer } from './liquidGlassWebGLRenderer.js';
import { LiquidGlassCanvas2DRenderer } from './liquidGlassCanvas2DRenderer.js';
import {
  buildSceneDependencyGraph,
  computeAffectedObjectIds,
  estimateDocumentGpuMemoryBytes,
  normalizeRenderQualityLevel,
  resolveRenderQualityConfig,
} from './renderCore.js';
import { probeGpuCapabilities } from './rendererBackend.js';

export const LIQUID_GLASS_RENDERER_OPTIONS = [
  { id: 'auto', label: 'Automático (WebGL2 GPU)', shortLabel: 'Auto GPU' },
  { id: 'webgl2', label: 'WebGL2 GPU (Ultra Rápido)', shortLabel: 'WebGL2' },
  { id: 'canvas2d', label: 'Canvas 2D Compositor', shortLabel: 'Canvas 2D' },
  { id: 'svg', label: 'SVG Otimizado (Linear)', shortLabel: 'SVG' },
];

export function detectWebGL2Support() {
  if (typeof document === 'undefined') return false;
  try {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2', { alpha: true });
    return Boolean(gl);
  } catch {
    return false;
  }
}

export function resolveLiquidGlassBackend(requestedMode = 'auto', webgl2Available = true) {
  const mode = typeof requestedMode === 'string' ? requestedMode : 'auto';
  if (mode === 'svg') return 'svg';
  if (mode === 'canvas2d') return 'canvas2d';
  if (mode === 'webgl2') return webgl2Available ? 'webgl2' : 'canvas2d';
  // 'auto': prefer WebGL2 GPU -> Canvas 2D -> SVG linear
  if (webgl2Available) return 'webgl2';
  if (typeof document !== 'undefined') return 'canvas2d';
  return 'svg';
}

/**
 * Computes effective backing resolution (DPR) for GPU/Canvas2D Liquid Glass compositing.
 * Downscales smoothly on mobile or high-glass-count scenes during active pan/zoom/drag
 * to dramatically reduce fill-rate pressure, then snaps back to crisp resolution when settled.
 */
export function computeEffectiveGlassDpr({
  rawDpr = 1,
  viewportW = 1280,
  viewportH = 720,
  lowComplexity = false,
  glassCount = 0,
} = {}) {
  const safeDpr = Math.max(0.5, Number.isFinite(Number(rawDpr)) ? Number(rawDpr) : 1);
  const isMobileViewport = Math.min(viewportW, viewportH) <= 768;
  const count = Math.max(0, Number(glassCount) || 0);

  if (isMobileViewport) {
    if (lowComplexity) {
      return count >= 35 ? Math.min(safeDpr, 0.625) : Math.min(safeDpr, 0.75);
    }
    return count >= 40 ? Math.min(safeDpr, 1.25) : Math.min(safeDpr, 1.5);
  }

  if (lowComplexity && count >= 20) {
    return count >= 60 ? Math.min(safeDpr, 1.0) : Math.min(safeDpr, 1.5);
  }
  return Math.min(2, safeDpr);
}

/**
 * Unified Multi-Backend Orchestrator for Liquid Glass rendering.
 * Seamlessly manages WebGL2 GPU, Canvas 2D fallback, and SVG Linear modes,
 * sharing one backdrop raster cache and one object mask cache across backends.
 */
export class LiquidGlassRendererManager {
  constructor(gpuCanvasEl, onAsyncFrameNeeded) {
    this.canvas = gpuCanvasEl;
    this.onAsyncFrameNeeded = onAsyncFrameNeeded;
    this.requestedMode = 'auto';
    this.activeBackend = 'svg';
    this.webglRenderer = null;
    this.canvas2dRenderer = null;
    this.backdropCache = new SharedBackdropRasterCache();
    this.maskCache = new GlassObjectMaskCache(256);
    this.lastPlan = null;
    this.lastLightSig = '';
    this._rafScheduled = false;
    this._activeCanvasKind = null; // 'webgl2' | 'canvas2d' | null
    this.qualityLevel = 'balanced';
    this.previewResolutionScale = 1.0;
    this.suspended = false;
    this.lastGraph = null;
    this._gpuCaps = null;
    this.onBackendChange = null;
    this._frameStats = {
      lastFrameMs: 0,
      avgFrameMs: 0,
      frameCount: 0,
      lastTimestamp: 0,
      fps: 0,
      contextLossCount: 0,
    };

    this._initPreferredCanvasBackend('auto');
  }

  _initPreferredCanvasBackend(mode) {
    this.requestedMode = mode || 'auto';
    if (!this.canvas || mode === 'svg') {
      this.activeBackend = 'svg';
      if (this.canvas) this.canvas.style.display = 'none';
      return 'svg';
    }

    const wantWebGL2 = mode === 'auto' || mode === 'webgl2';
    // Note: a single <canvas> element can only hold ONE context type ('webgl2' OR '2d').
    // If switching between WebGL2 and Canvas 2D, we cleanly recreate the backing canvas element!
    if (wantWebGL2) {
      if (this._activeCanvasKind !== 'webgl2') {
        this._replaceCanvasElement();
        this.canvas2dRenderer?.destroy?.();
        this.canvas2dRenderer = null;
        this.webglRenderer = new LiquidGlassWebGLRenderer(this.canvas);
        this.webglRenderer._onContextLost = () => {
          this._frameStats.contextLossCount++;
          this.onBackendChange?.({ backend: this.activeBackend, contextLost: true });
        };
        this._activeCanvasKind = 'webgl2';
      }
      if (this.webglRenderer?.isAvailable()) {
        this.activeBackend = 'webgl2';
        this.canvas.style.display = 'block';
        this.onBackendChange?.({ backend: 'webgl2', contextLost: false });
        return 'webgl2';
      }
    }

    // Fall back cleanly to Canvas 2D
    if (this._activeCanvasKind !== 'canvas2d') {
      this._replaceCanvasElement();
      this.webglRenderer?.destroy?.();
      this.webglRenderer = null;
      this.canvas2dRenderer = new LiquidGlassCanvas2DRenderer(this.canvas);
      this._activeCanvasKind = 'canvas2d';
    }
    if (this.canvas2dRenderer?.isAvailable()) {
      this.activeBackend = 'canvas2d';
      this.canvas.style.display = 'block';
      this.onBackendChange?.({ backend: 'canvas2d', contextLost: Boolean(this.webglRenderer?.contextLost) });
      return 'canvas2d';
    }

    this.activeBackend = 'svg';
    this.canvas.style.display = 'none';
    this.onBackendChange?.({ backend: 'svg', contextLost: false });
    return 'svg';
  }

  _replaceCanvasElement() {
    if (!this.canvas || !this.canvas.parentNode) return;
    const next = document.createElement('canvas');
    next.className = this.canvas.className;
    next.style.cssText = this.canvas.style.cssText;
    this.canvas.parentNode.replaceChild(next, this.canvas);
    this.canvas = next;
  }

  setMode(mode, { strict = false } = {}) {
    const normalized = ['auto', 'webgl2', 'canvas2d', 'svg'].includes(mode) ? mode : 'auto';
    this._strictWebGL2 = Boolean(strict && normalized === 'webgl2');
    if (normalized === this.requestedMode) return false;
    const prevBackend = this.activeBackend;
    this._initPreferredCanvasBackend(normalized);
    return prevBackend !== this.activeBackend || normalized !== this.requestedMode;
  }

  setQualityLevel(level) {
    const norm = normalizeRenderQualityLevel(level);
    if (norm === this.qualityLevel) return false;
    this.qualityLevel = norm;
    return true;
  }

  getQualityLevel() {
    return this.qualityLevel;
  }

  setPreviewResolutionScale(scale) {
    const num = Number(scale);
    const clamped = Number.isFinite(num) ? Math.max(0.5, Math.min(1.0, num)) : 1.0;
    if (Math.abs(clamped - this.previewResolutionScale) < 0.001) return false;
    this.previewResolutionScale = clamped;
    return true;
  }

  setSuspended(flag) {
    this.suspended = Boolean(flag);
  }

  getGpuCapabilities() {
    if (!this._gpuCaps) {
      this._gpuCaps = probeGpuCapabilities();
    }
    return this._gpuCaps;
  }

  getAffectedIds(changedIds) {
    if (!this.lastGraph || !changedIds) return new Set(changedIds || []);
    return computeAffectedObjectIds(this.lastGraph, changedIds);
  }

  getDiagnostics(doc = null, viewportW = 1280, viewportH = 720) {
    const caps = this.getGpuCapabilities();
    const rawDpr = typeof window !== 'undefined' ? (window.devicePixelRatio || 1) : 1;
    const mem = doc
      ? estimateDocumentGpuMemoryBytes(doc, this.qualityLevel, viewportW, viewportH, rawDpr)
      : null;
    const glassCount = this.lastPlan?.glassEntries?.length || 0;
    const qualityCfg = resolveRenderQualityConfig(this.qualityLevel, {
      viewportW,
      viewportH,
      rawDpr,
      glassCount,
      previewResolutionScale: this.previewResolutionScale,
      maxTextureSize: caps.webgl2.maxTextureSize || 4096,
    });
    return {
      requestedMode: this.requestedMode,
      activeBackend: this.activeBackend,
      qualityLevel: this.qualityLevel,
      effectiveDpr: qualityCfg.effectiveDpr,
      previewResolutionScale: this.previewResolutionScale,
      suspended: this.suspended,
      contextLost: Boolean(this.webglRenderer?.contextLost),
      contextLossCount: this._frameStats.contextLossCount,
      lastFrameMs: Number(this._frameStats.lastFrameMs.toFixed(2)),
      avgFrameMs: Number(this._frameStats.avgFrameMs.toFixed(2)),
      fps: this._frameStats.fps,
      frameCount: this._frameStats.frameCount,
      glassCount,
      maskCacheEntries: this.maskCache?.cache?.size || 0,
      backdropCacheEntries: this.backdropCache?.entries?.size || 0,
      dependencyEdges: this.lastGraph?.stats?.dependencyEdges || 0,
      estimatedMemoryMB: mem ? mem.totalMB : null,
      gpu: caps,
    };
  }

  getActiveBackend() {
    return this.activeBackend;
  }

  isWebGL2Active() {
    return (
      this.activeBackend === 'webgl2' &&
      Boolean(this.webglRenderer?.isAvailable?.()) &&
      !this.webglRenderer?.contextLost
    );
  }

  isWebGL2ContextLost() {
    return Boolean(this.webglRenderer?.contextLost);
  }

  isGpuOrCanvasActive() {
    return this.activeBackend === 'webgl2' || this.activeBackend === 'canvas2d';
  }

  /**
   * Tears down the current GPU/2D canvas context, mounts a fresh <canvas>, re-probes
   * WebGL2 capabilities, and attempts to re-establish a live WebGL2 GPU context.
   */
  reconnectWebGL2({ preferredMode = 'webgl2' } = {}) {
    this._gpuCaps = null;
    this.maskCache.clear();
    const targetMode = preferredMode === 'auto' ? 'auto' : 'webgl2';
    this.requestedMode = targetMode;

    if (!this.canvas) {
      return {
        ok: false,
        backend: this.activeBackend,
        contextLost: false,
        message: 'Canvas gráfico indisponível.',
      };
    }

    // Always replace the <canvas> element so browsers/WebViews allocate a brand-new context
    this._replaceCanvasElement();
    this.webglRenderer?.destroy?.();
    this.webglRenderer = null;
    this.canvas2dRenderer?.destroy?.();
    this.canvas2dRenderer = null;
    this._activeCanvasKind = null;

    const nextBackend = this._initPreferredCanvasBackend(targetMode);
    const ok = nextBackend === 'webgl2' && this.isWebGL2Active();
    return {
      ok,
      backend: nextBackend,
      contextLost: this.isWebGL2ContextLost(),
      message: ok
        ? 'WebGL2 reconectado com sucesso.'
        : `WebGL2 indisponível no momento — usando ${nextBackend.toUpperCase()}.`,
    };
  }

  getCanvasElement() {
    return this.canvas;
  }

  /**
   * Synchronizes the Z-ordered scene partition and triggers async backdrop/band rasterization
   * ONLY when non-glass backdrop content or artboards change (never on pan, zoom, or glass drag).
   */
  _resolveFocusArtboardId(doc, artboards, explicitFocusId = undefined) {
    if (this.qualityLevel === 'export') return null;
    const list = Array.isArray(artboards) ? artboards : [];
    if (list.length <= 1) return null;
    const candidate = explicitFocusId !== undefined ? explicitFocusId : doc?.activeArtboardId;
    return candidate && list.some((a) => a && a.id === candidate) ? candidate : null;
  }

  _resolveBackdropOptions(caps, focusArtboardId) {
    const maxTex = Math.max(512, caps?.webgl2?.maxTextureSize || 4096);
    if (this.qualityLevel === 'export') {
      return { maxDim: Math.min(4096, maxTex), maxScale: 4, focusArtboardId: null };
    }
    const qCfg = resolveRenderQualityConfig(this.qualityLevel, { maxTextureSize: maxTex });
    const dimCap = Math.min(maxTex, qCfg.backdropMaxDim || 2048);
    const maxScale = this.qualityLevel === 'high' ? 2.5 : (this.qualityLevel === 'performance' ? 1.25 : 2.0);
    return { maxDim: dimCap, maxScale, focusArtboardId };
  }

  syncScene({ doc, artboards, layersG, lightingG, lightSig = '', canvasBgColor = null, focusArtboardId = undefined }) {
    const focusId = this._resolveFocusArtboardId(doc, artboards, focusArtboardId);
    const graph = buildSceneDependencyGraph(doc, artboards);
    const plan = focusId ? buildSceneGlassPlan(doc, artboards, { focusArtboardId: focusId }) : graph.plan;
    this.lastGraph = graph;
    this.lastPlan = plan;
    this.lastFocusArtboardId = focusId;
    this.lastLightSig = lightSig;

    if (!this.isGpuOrCanvasActive() || !plan.hasGlass) {
      if (this.canvas) this.canvas.style.display = 'none';
      return plan;
    }

    if (this.canvas) this.canvas.style.display = 'block';

    const nonGlassBottomObjs = [];
    plan.bottomIds.forEach((id) => {
      const o = doc?.objects?.[id];
      if (o && (!focusId || !o.artboardId || o.artboardId === focusId)) nonGlassBottomObjs.push(o);
    });
    const allMiddleObjs = [];
    plan.middleNonGlassIds.forEach((id) => {
      const o = doc?.objects?.[id];
      if (o && (!focusId || !o.artboardId || o.artboardId === focusId)) allMiddleObjs.push(o);
    });

    const caps = this.getGpuCapabilities();
    const isExportMode = this.qualityLevel === 'export';
    const backdropOpts = this._resolveBackdropOptions(caps, focusId);
    const backdropRect = computeWorldBackdropRect(doc, artboards, [...nonGlassBottomObjs, ...allMiddleObjs], 160, backdropOpts);
    const backdropArtboards = focusId ? (artboards || []).filter((a) => a && a.id === focusId) : artboards;
    const artMarkup = this.backdropCache.serializeArtboards(backdropArtboards);
    const lightMarkup = this.backdropCache.serializeLighting(lightingG);
    const bottomMarkup = this.backdropCache.collectNodesMarkup(layersG, plan.bottomIds, artMarkup, lightMarkup);

    const scheduleRedraw = () => {
      if (this._rafScheduled) return;
      this._rafScheduled = true;
      window.requestAnimationFrame(() => {
        this._rafScheduled = false;
        this.onAsyncFrameNeeded?.();
      });
    };

    const activeKeys = new Set(['__base_backdrop__']);
    const fallbackBg = isExportMode && canvasBgColor ? canvasBgColor : '#0C0E14';
    this._backdropEntry = this.backdropCache.requestSnapshot(
      '__base_backdrop__',
      backdropRect,
      bottomMarkup,
      fallbackBg,
      scheduleRedraw
    );

    this._bandEntries = new Map();
    plan.segments.forEach((seg) => {
      if (seg.type !== 'nonGlassBand') return;
      activeKeys.add(seg.bandKey);
      const idSet = new Set(seg.ids);
      const bandMarkup = this.backdropCache.collectNodesMarkup(layersG, idSet, '', '');
      const entry = this.backdropCache.requestSnapshot(
        seg.bandKey,
        backdropRect,
        bandMarkup,
        null,
        scheduleRedraw
      );
      this._bandEntries.set(seg.bandKey, entry);
    });

    this.backdropCache.prune(activeKeys);
    return plan;
  }

  /**
   * Returns true when the main backdrop and all intermediate non-glass bands
   * have finished their latest async SVG-to-canvas decode (safe for crisp video export).
   */
  isBackdropIdle() {
    if (!this.isGpuOrCanvasActive() || !this.lastPlan?.hasGlass) return true;
    const base = this._backdropEntry;
    if (base && (base.inFlight || base.queued || !base.canvas)) return false;
    if (this._bandEntries && this._bandEntries.size > 0) {
      for (const entry of this._bandEntries.values()) {
        if (entry && (entry.inFlight || entry.queued || !entry.canvas)) return false;
      }
    }
    return true;
  }

  /**
   * Forces WebGL2 to finish pending draw commands before reading the canvas into a video frame.
   */
  flushGpu() {
    if (this.activeBackend === 'webgl2' && this.webglRenderer?.gl && !this.webglRenderer.contextLost) {
      try {
        this.webglRenderer.gl.finish();
      } catch {
        /* noop */
      }
    }
  }

  /**
   * Re-renders the Liquid Glass layer using the active GPU/Canvas2D backend.
   * Called freely at 60 FPS on pan, zoom, live dragging, and async backdrop readiness!
   */
  drawFrame({ doc, viewportW, viewportH, pan, zoom, lowComplexity = false, canvasBgColor = '#0C0E14' }) {
    if (this.suspended || !this.isGpuOrCanvasActive() || !this.lastPlan?.hasGlass) {
      return false;
    }
    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const rawDpr = this.qualityLevel === 'export'
      ? 1
      : (typeof window !== 'undefined' ? (window.devicePixelRatio || 1) : 1);
    const caps = this.getGpuCapabilities();
    const qCfg = resolveRenderQualityConfig(this.qualityLevel, {
      rawDpr,
      viewportW,
      viewportH,
      lowComplexity: this.qualityLevel === 'export' ? false : lowComplexity,
      exportScale: this.qualityLevel === 'export' ? 1 : undefined,
      glassCount: this.lastPlan?.glassEntries?.length || 0,
      previewResolutionScale: this.previewResolutionScale,
      maxTextureSize: caps.webgl2.maxTextureSize || 4096,
    });
    const dpr = this.qualityLevel === 'export'
      ? 1
      : Math.max(0.5, qCfg.effectiveDpr * (lowComplexity ? 1 : qCfg.effectivePreviewScale));
    const args = {
      doc,
      plan: this.lastPlan,
      viewportW: Math.max(1, viewportW),
      viewportH: Math.max(1, viewportH),
      dpr,
      pan,
      zoom,
      backdropEntry: this._backdropEntry,
      bandEntries: this._bandEntries,
      maskCache: this.maskCache,
      canvasBgColor,
      lowComplexity: this.qualityLevel === 'export' ? false : (lowComplexity || this.qualityLevel === 'performance'),
      lightSig: this.lastLightSig,
      qualityLevel: this.qualityLevel,
      exportPrecision: this.qualityLevel === 'export',
    };

    let drawn = false;
    if (this.activeBackend === 'webgl2' && this.webglRenderer?.isAvailable()) {
      const ok = this.webglRenderer.render(args);
      if (ok) {
        drawn = true;
      } else if (!this._strictWebGL2) {
        // Runtime context loss fallback -> Canvas 2D
        this._frameStats.contextLossCount++;
        this._initPreferredCanvasBackend('canvas2d');
        drawn = this.canvas2dRenderer?.render(args) || false;
      }
    } else if (this.activeBackend === 'canvas2d' && this.canvas2dRenderer?.isAvailable()) {
      drawn = this.canvas2dRenderer.render(args);
    }

    if (drawn) {
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      const dt = Math.max(0, now - t0);
      this._frameStats.lastFrameMs = dt;
      this._frameStats.frameCount++;
      this._frameStats.avgFrameMs = this._frameStats.frameCount === 1
        ? dt
        : this._frameStats.avgFrameMs * 0.85 + dt * 0.15;
      if (this._frameStats.lastTimestamp > 0) {
        const frameGap = now - this._frameStats.lastTimestamp;
        if (frameGap > 0 && frameGap < 2000) {
          const instFps = Math.min(120, 1000 / frameGap);
          this._frameStats.fps = Math.round(this._frameStats.fps ? this._frameStats.fps * 0.8 + instFps * 0.2 : instFps);
        }
      }
      this._frameStats.lastTimestamp = now;
    }

    return drawn;
  }

  /**
   * Fast live-transform update for a moving/resizing/rotating Liquid Glass object
   * without touching the backdrop cache or re-serializing SVG.
   */
  updateLivePlan(docProxy, artboards) {
    if (!this.isGpuOrCanvasActive()) return;
    const focusId = this._resolveFocusArtboardId(docProxy, artboards, this.lastFocusArtboardId);
    this.lastPlan = buildSceneGlassPlan(docProxy, artboards, { focusArtboardId: focusId });
  }

  /**
   * Selectively refreshes the live backdrop or affected non-glass bands while dragging
   * non-glass objects/lights behind Liquid Glass so refraction tracks in real time.
   */
  refreshBackdropLive({ doc, artboards, layersG, lightingG, lightSig, touchedRootIds = null, includeBottom = true, includeBands = true, focusArtboardId = undefined }) {
    if (!this.isGpuOrCanvasActive() || !this.lastPlan?.hasGlass) return;
    const focusId = this._resolveFocusArtboardId(doc, artboards, focusArtboardId);
    const plan = buildSceneGlassPlan(doc, artboards, { focusArtboardId: focusId });
    this.lastPlan = plan;
    this.lastFocusArtboardId = focusId;
    if (lightSig !== undefined) this.lastLightSig = lightSig;
    if (!plan.hasGlass) return;

    const nonGlassBottomObjs = [];
    plan.bottomIds.forEach((id) => {
      const o = doc?.objects?.[id];
      if (o && (!focusId || !o.artboardId || o.artboardId === focusId)) nonGlassBottomObjs.push(o);
    });
    const allMiddleObjs = [];
    plan.middleNonGlassIds.forEach((id) => {
      const o = doc?.objects?.[id];
      if (o && (!focusId || !o.artboardId || o.artboardId === focusId)) allMiddleObjs.push(o);
    });
    const caps = this.getGpuCapabilities();
    const backdropOpts = this._resolveBackdropOptions(caps, focusId);
    const backdropRect = computeWorldBackdropRect(doc, artboards, [...nonGlassBottomObjs, ...allMiddleObjs], 160, backdropOpts);

    const scheduleRedraw = () => {
      if (this._rafScheduled) return;
      this._rafScheduled = true;
      window.requestAnimationFrame(() => {
        this._rafScheduled = false;
        this.onAsyncFrameNeeded?.();
      });
    };

    if (includeBottom) {
      const backdropArtboards = focusId ? (artboards || []).filter((a) => a && a.id === focusId) : artboards;
      const artMarkup = this.backdropCache.serializeArtboards(backdropArtboards);
      const lightMarkup = this.backdropCache.serializeLighting(lightingG);
      const bottomMarkup = this.backdropCache.collectNodesMarkup(layersG, plan.bottomIds, artMarkup, lightMarkup);
      this._backdropEntry = this.backdropCache.requestSnapshot(
        '__base_backdrop__',
        backdropRect,
        bottomMarkup,
        '#0C0E14',
        scheduleRedraw
      );
    }

    if (includeBands) {
      if (!this._bandEntries) this._bandEntries = new Map();
      const activeBandKeys = new Set(['__base_backdrop__']);
      plan.segments.forEach((seg) => {
        if (seg.type !== 'nonGlassBand') return;
        activeBandKeys.add(seg.bandKey);
        const touched = !touchedRootIds || seg.ids.some((id) => touchedRootIds.has(id));
        if (!touched && this._bandEntries.has(seg.bandKey)) return;
        const bandMarkup = this.backdropCache.collectNodesMarkup(layersG, new Set(seg.ids), '', '');
        const entry = this.backdropCache.requestSnapshot(
          seg.bandKey,
          backdropRect,
          bandMarkup,
          null,
          scheduleRedraw
        );
        this._bandEntries.set(seg.bandKey, entry);
      });
      this.backdropCache.prune(activeBandKeys);
    }
  }

  clearCaches() {
    this.maskCache.clear();
  }

  destroy() {
    this.webglRenderer?.destroy?.();
    this.canvas2dRenderer?.destroy?.();
    this.backdropCache.destroy();
    this.maskCache.clear();
  }
}
