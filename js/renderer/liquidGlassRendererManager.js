import {
  buildSceneGlassPlan,
  computeWorldBackdropRect,
  GlassObjectMaskCache,
  SharedBackdropRasterCache,
} from './liquidGlassSharedBackdrop.js';
import { LiquidGlassWebGLRenderer } from './liquidGlassWebGLRenderer.js';
import { LiquidGlassCanvas2DRenderer } from './liquidGlassCanvas2DRenderer.js';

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
        this._activeCanvasKind = 'webgl2';
      }
      if (this.webglRenderer?.isAvailable()) {
        this.activeBackend = 'webgl2';
        this.canvas.style.display = 'block';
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
      return 'canvas2d';
    }

    this.activeBackend = 'svg';
    this.canvas.style.display = 'none';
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

  setMode(mode) {
    const normalized = ['auto', 'webgl2', 'canvas2d', 'svg'].includes(mode) ? mode : 'auto';
    if (normalized === this.requestedMode) return false;
    const prevBackend = this.activeBackend;
    this._initPreferredCanvasBackend(normalized);
    return prevBackend !== this.activeBackend || normalized !== this.requestedMode;
  }

  getActiveBackend() {
    return this.activeBackend;
  }

  isGpuOrCanvasActive() {
    return this.activeBackend === 'webgl2' || this.activeBackend === 'canvas2d';
  }

  getCanvasElement() {
    return this.canvas;
  }

  /**
   * Synchronizes the Z-ordered scene partition and triggers async backdrop/band rasterization
   * ONLY when non-glass backdrop content or artboards change (never on pan, zoom, or glass drag).
   */
  syncScene({ doc, artboards, layersG, lightingG, lightSig = '' }) {
    const plan = buildSceneGlassPlan(doc, artboards);
    this.lastPlan = plan;
    this.lastLightSig = lightSig;

    if (!this.isGpuOrCanvasActive() || !plan.hasGlass) {
      if (this.canvas) this.canvas.style.display = 'none';
      return plan;
    }

    if (this.canvas) this.canvas.style.display = 'block';

    const nonGlassBottomObjs = [];
    plan.bottomIds.forEach((id) => {
      const o = doc?.objects?.[id];
      if (o) nonGlassBottomObjs.push(o);
    });
    const allMiddleObjs = [];
    plan.middleNonGlassIds.forEach((id) => {
      const o = doc?.objects?.[id];
      if (o) allMiddleObjs.push(o);
    });

    const backdropRect = computeWorldBackdropRect(doc, artboards, [...nonGlassBottomObjs, ...allMiddleObjs], 160);
    const artMarkup = this.backdropCache.serializeArtboards(artboards);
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
    this._backdropEntry = this.backdropCache.requestSnapshot(
      '__base_backdrop__',
      backdropRect,
      bottomMarkup,
      '#0C0E14',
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
   * Re-renders the Liquid Glass layer using the active GPU/Canvas2D backend.
   * Called freely at 60 FPS on pan, zoom, live dragging, and async backdrop readiness!
   */
  drawFrame({ doc, viewportW, viewportH, pan, zoom, lowComplexity = false, canvasBgColor = '#0C0E14' }) {
    if (!this.isGpuOrCanvasActive() || !this.lastPlan?.hasGlass) {
      return false;
    }
    const dpr = Math.min(2, typeof window !== 'undefined' ? (window.devicePixelRatio || 1) : 1);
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
      lowComplexity,
      lightSig: this.lastLightSig,
    };

    if (this.activeBackend === 'webgl2' && this.webglRenderer?.isAvailable()) {
      const ok = this.webglRenderer.render(args);
      if (ok) return true;
      // Runtime context loss fallback -> Canvas 2D
      this._initPreferredCanvasBackend('canvas2d');
      return this.canvas2dRenderer?.render(args) || false;
    }

    if (this.activeBackend === 'canvas2d' && this.canvas2dRenderer?.isAvailable()) {
      return this.canvas2dRenderer.render(args);
    }

    return false;
  }

  /**
   * Fast live-transform update for a moving/resizing/rotating Liquid Glass object
   * without touching the backdrop cache or re-serializing SVG.
   */
  updateLivePlan(docProxy, artboards) {
    if (!this.isGpuOrCanvasActive()) return;
    this.lastPlan = buildSceneGlassPlan(docProxy, artboards);
  }

  /**
   * Selectively refreshes the live backdrop or affected non-glass bands while dragging
   * non-glass objects/lights behind Liquid Glass so refraction tracks in real time.
   */
  refreshBackdropLive({ doc, artboards, layersG, lightingG, lightSig, touchedRootIds = null, includeBottom = true, includeBands = true }) {
    if (!this.isGpuOrCanvasActive() || !this.lastPlan?.hasGlass) return;
    const plan = buildSceneGlassPlan(doc, artboards);
    this.lastPlan = plan;
    if (lightSig !== undefined) this.lastLightSig = lightSig;
    if (!plan.hasGlass) return;

    const nonGlassBottomObjs = [];
    plan.bottomIds.forEach((id) => {
      const o = doc?.objects?.[id];
      if (o) nonGlassBottomObjs.push(o);
    });
    const allMiddleObjs = [];
    plan.middleNonGlassIds.forEach((id) => {
      const o = doc?.objects?.[id];
      if (o) allMiddleObjs.push(o);
    });
    const backdropRect = computeWorldBackdropRect(doc, artboards, [...nonGlassBottomObjs, ...allMiddleObjs], 160);

    const scheduleRedraw = () => {
      if (this._rafScheduled) return;
      this._rafScheduled = true;
      window.requestAnimationFrame(() => {
        this._rafScheduled = false;
        this.onAsyncFrameNeeded?.();
      });
    };

    if (includeBottom) {
      const artMarkup = this.backdropCache.serializeArtboards(artboards);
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
