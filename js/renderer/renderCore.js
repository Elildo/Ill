/**
 * IllustraApp — Unified Shared Math Core & Scene Dependency Engine
 *
 * Layer B of the 3-layer rendering architecture:
 *   A. Vector document (JSON source of truth)
 *   B. Shared Math Core (this module + geometry/*, adgs/*)
 *   C. Interchangeable Renderer Backends (WebGL2, Canvas 2D, SVG, WebGPU-future)
 *
 * All quality presets control ONLY rasterization/sampling resolution — never
 * mathematical object parameters — guaranteeing parity between editing and export.
 */

import {
  buildSceneGlassPlan,
  boundsOverlap,
  computeGlassBorderOccluderMap,
  isBoundsInViewport,
} from './liquidGlassSharedBackdrop.js';
import {
  computeCumulativeWorldMatrix,
  computeGlassThermalState,
  computeGlassWorldMargin,
  computeObjectLocalTightBox,
  computeObjectWorldAabb,
  computeSnellDeviation,
  computeSnellGain,
  evaluateOpticalEquation,
  hasActiveLiquidGlass,
  normalizeLiquidGlassConfig,
  solveSnellSurfaceRefraction,
} from '../geometry/liquidGlassEngine.js';
import {
  hasActiveWaterDrop,
  normalizeWaterDropConfig,
  solveWaterDropOptics,
} from '../geometry/waterDropEngine.js';
import {
  computeEffectiveLightRgb,
  isLightVisibleInTree,
  kelvinToRgb,
  luminanceToGain,
} from '../geometry/lighting2dEngine.js';
import {
  normalizeAdgsConfig,
  oklabToRgb,
  rgbToOklab,
} from '../adgs/adgsColorField.js';

export const RENDER_QUALITY_LEVELS = Object.freeze([
  {
    id: 'performance',
    label: 'Desempenho',
    shortLabel: 'Desemp.',
    description: 'Prioriza fluidez em smartphones com dezenas de objetos de vidro.',
    previewScale: 0.75,
    maxDprMobile: 1.0,
    maxDprDesktop: 1.5,
    shadowTaps: 6,
    normalMapMaxDim: 192,
    backdropMaxDim: 1280,
    blurScale: 0.85,
  },
  {
    id: 'balanced',
    label: 'Equilibrado',
    shortLabel: 'Equil.',
    description: 'Equilíbrio ideal entre fluidez e fidelidade visual no editor.',
    previewScale: 1.0,
    maxDprMobile: 1.5,
    maxDprDesktop: 2.0,
    shadowTaps: 12,
    normalMapMaxDim: 256,
    backdropMaxDim: 2048,
    blurScale: 1.0,
  },
  {
    id: 'high',
    label: 'Alta qualidade',
    shortLabel: 'Alta',
    description: 'Máxima nitidez de refração, sombras e iluminação durante a edição.',
    previewScale: 1.0,
    maxDprMobile: 2.0,
    maxDprDesktop: 2.5,
    shadowTaps: 16,
    normalMapMaxDim: 384,
    backdropMaxDim: 3072,
    blurScale: 1.0,
  },
  {
    id: 'export',
    label: 'Exportação',
    shortLabel: 'Export.',
    description: 'Resolução integral, sem limites de prévia — paridade total com o documento.',
    previewScale: 1.0,
    maxDprMobile: 4.0,
    maxDprDesktop: 4.0,
    shadowTaps: 16,
    normalMapMaxDim: 512,
    backdropMaxDim: 4096,
    blurScale: 1.0,
  },
]);

const QUALITY_MAP = new Map(RENDER_QUALITY_LEVELS.map((q) => [q.id, q]));

export function normalizeRenderQualityLevel(level) {
  if (QUALITY_MAP.has(level)) return level;
  if (level === 'max' || level === 'ultra') return 'performance';
  if (level === 'quality' || level === 'ultra_quality') return 'high';
  return 'balanced';
}

/**
 * Maps legacy `prefs.performanceLevel` ('balanced' | 'high' | 'max') into unified quality levels.
 */
export function mapPerformanceLevelToQuality(perfLevel = 'balanced') {
  if (perfLevel === 'high' || perfLevel === 'max') return 'performance';
  if (perfLevel === 'quality') return 'high';
  if (perfLevel === 'export') return 'export';
  return 'balanced';
}

/**
 * Resolves effective rasterization parameters for a quality tier without ever
 * altering the mathematical definition of any scene object.
 */
export function resolveRenderQualityConfig(level = 'balanced', options = {}) {
  const id = normalizeRenderQualityLevel(level);
  const base = QUALITY_MAP.get(id) || QUALITY_MAP.get('balanced');
  const viewportW = Math.max(1, Number(options.viewportW) || 1280);
  const viewportH = Math.max(1, Number(options.viewportH) || 720);
  const rawDpr = Math.max(0.5, Number.isFinite(Number(options.rawDpr)) ? Number(options.rawDpr) : 1);
  const glassCount = Math.max(0, Number(options.glassCount) || 0);
  const lowComplexity = Boolean(options.lowComplexity);
  const maxTextureSize = Math.max(512, Number(options.maxTextureSize) || 4096);
  const isMobile = options.isMobile !== undefined ? Boolean(options.isMobile) : Math.min(viewportW, viewportH) <= 768;

  if (id === 'export') {
    const reqScale = Math.max(0.25, Number(options.exportScale) || 1);
    return {
      ...base,
      isMobile,
      effectiveDpr: reqScale,
      effectivePreviewScale: 1.0,
      effectiveBackdropMaxDim: maxTextureSize,
      effectiveShadowTaps: base.shadowTaps,
      adaptiveDownscaled: false,
    };
  }

  let effectiveDpr = Math.min(rawDpr, isMobile ? base.maxDprMobile : base.maxDprDesktop);
  let effectivePreviewScale = base.previewScale;
  let adaptiveDownscaled = false;

  if (isMobile) {
    if (lowComplexity) {
      effectiveDpr = glassCount >= 35 ? Math.min(effectiveDpr, 0.625) : Math.min(effectiveDpr, 0.75);
      adaptiveDownscaled = true;
    } else if (id === 'performance' && glassCount >= 25) {
      effectiveDpr = Math.min(effectiveDpr, 0.875);
      adaptiveDownscaled = true;
    } else if (id === 'balanced' && glassCount >= 40) {
      effectiveDpr = Math.min(effectiveDpr, 1.25);
      adaptiveDownscaled = true;
    }
  } else if (lowComplexity && glassCount >= 20) {
    effectiveDpr = glassCount >= 60 ? Math.min(effectiveDpr, 1.0) : Math.min(effectiveDpr, 1.5);
    adaptiveDownscaled = true;
  }

  // User-configured preview resolution scale (optional, never applies to export)
  const userPreviewScale = Number(options.previewResolutionScale);
  if (Number.isFinite(userPreviewScale) && userPreviewScale > 0.25 && userPreviewScale <= 1.0) {
    effectivePreviewScale = Math.min(effectivePreviewScale, userPreviewScale);
  }

  return {
    ...base,
    isMobile,
    effectiveDpr: Math.max(0.5, effectiveDpr),
    effectivePreviewScale,
    effectiveBackdropMaxDim: Math.min(base.backdropMaxDim, maxTextureSize),
    effectiveShadowTaps: lowComplexity ? Math.min(6, base.shadowTaps) : base.shadowTaps,
    adaptiveDownscaled,
  };
}

/**
 * Classifies every visible root object's optical capabilities for dependency & export engines.
 */
export function inspectObjectOpticalFeatures(obj, doc = null) {
  if (!obj) {
    return {
      hasLiquidGlass: false,
      hasWaterDrop: false,
      hasAdgs: false,
      hasBlockLiquidGlass: false,
      hasFilterEffects: false,
      hasBlendMode: false,
      hasClipOrMask: false,
      hasOpacity: false,
      isLight: false,
      isGroup: false,
      isText: false,
      isImage: false,
      opticalMargin: 0,
    };
  }
  const hasLG = hasActiveLiquidGlass(obj);
  const hasWD = hasActiveWaterDrop(obj);
  const fillType = obj.fill?.type;
  const hasAdgs = fillType === 'adgs' || Boolean(obj.adgs?.enabled);
  const hasBlockLG = Boolean(hasAdgs && obj.adgs?.blockLiquidGlass);
  const effects = Array.isArray(obj.effects) ? obj.effects.filter((e) => e && e.enabled !== false) : [];
  const hasFilterEffects = effects.length > 0;
  const hasBlendMode = Boolean(obj.blendMode && obj.blendMode !== 'normal');
  const hasClipOrMask = Boolean(obj.clipPath || obj.mask || obj.isMask);
  const hasOpacity = obj.opacity !== undefined && obj.opacity < 0.999;

  let opticalMargin = 0;
  if (hasLG) {
    const cfg = normalizeLiquidGlassConfig(obj.liquidGlass);
    opticalMargin = Math.max(opticalMargin, computeGlassWorldMargin(cfg));
  }
  if (hasWD) {
    const wd = normalizeWaterDropConfig(obj.waterDrop);
    opticalMargin = Math.max(opticalMargin, Math.max(12, Math.abs(wd.refraction || 0) * 0.8 + (wd.shadowBlur || 0) * 1.5));
  }
  if (hasFilterEffects) {
    for (let i = 0; i < effects.length; i++) {
      const e = effects[i];
      const blur = Number(e.blur || e.radius || 0);
      const dist = Math.hypot(Number(e.offsetX || 0), Number(e.offsetY || 0));
      opticalMargin = Math.max(opticalMargin, blur * 2 + dist);
    }
  }
  const strokeW = Number(obj.stroke?.width || 0);
  if (strokeW > 0) opticalMargin = Math.max(opticalMargin, strokeW * 0.6);

  // Recurse shallowly for groups so group-level dependency margin catches child glass
  if (obj.kind === 'group' && Array.isArray(obj.childIds) && doc?.objects) {
    for (let i = 0; i < obj.childIds.length; i++) {
      const ch = doc.objects[obj.childIds[i]];
      if (!ch || !ch.visible) continue;
      if (hasActiveLiquidGlass(ch)) {
        const cCfg = normalizeLiquidGlassConfig(ch.liquidGlass);
        opticalMargin = Math.max(opticalMargin, computeGlassWorldMargin(cCfg));
      }
    }
  }

  return {
    hasLiquidGlass: hasLG,
    hasWaterDrop: hasWD,
    hasAdgs,
    hasBlockLiquidGlass: hasBlockLG,
    hasFilterEffects,
    hasBlendMode,
    hasClipOrMask,
    hasOpacity,
    isLight: obj.kind === 'light',
    isGroup: obj.kind === 'group',
    isText: obj.kind === 'text',
    isImage: obj.kind === 'image',
    opticalMargin,
  };
}

function fastBoundsForRoot(obj, doc) {
  if (!obj) return null;
  const localBox = computeObjectLocalTightBox(obj, doc);
  const wm = computeCumulativeWorldMatrix(obj, doc, 0, 0);
  const x0 = localBox.minX;
  const y0 = localBox.minY;
  const x1 = localBox.maxX;
  const y1 = localBox.maxY;
  const a = wm[0], b = wm[1], c = wm[2], d = wm[3], e = wm[4], f = wm[5];
  const cx0 = a * x0 + c * y0 + e;
  const cy0 = b * x0 + d * y0 + f;
  const cx1 = a * x1 + c * y0 + e;
  const cy1 = b * x1 + d * y0 + f;
  const cx2 = a * x1 + c * y1 + e;
  const cy2 = b * x1 + d * y1 + f;
  const cx3 = a * x0 + c * y1 + e;
  const cy3 = b * x0 + d * y1 + f;
  const minX = Math.min(cx0, cx1, cx2, cx3);
  const minY = Math.min(cy0, cy1, cy2, cy3);
  const maxX = Math.max(cx0, cx1, cx2, cx3);
  const maxY = Math.max(cy0, cy1, cy2, cy3);
  return {
    minX,
    minY,
    maxX,
    maxY,
    width: Math.max(1, maxX - minX),
    height: Math.max(1, maxY - minY),
  };
}

/**
 * Builds the canonical scene dependency graph shared by WebGL2, Canvas 2D, SVG, and Export.
 * Tracks painter's order, optical margins, spatial refraction dependencies, and occluders.
 */
export function buildSceneDependencyGraph(doc, artboardsOverride = null) {
  const plan = buildSceneGlassPlan(doc, artboardsOverride);
  const nodes = new Map(); // id -> SceneGraphNode
  const order = []; // root ids in painter's order
  const lightIds = [];
  const opticalNodeIds = [];

  if (doc?.objects) {
    Object.values(doc.objects).forEach((o) => {
      if (o && o.kind === 'light' && isLightVisibleInTree(doc, o)) {
        lightIds.push(o.id);
      }
    });
  }

  const orderedRoots = plan.orderedRoots || [];
  for (let i = 0; i < orderedRoots.length; i++) {
    const r = orderedRoots[i];
    const obj = r.obj;
    const features = inspectObjectOpticalFeatures(obj, doc);
    const bounds = fastBoundsForRoot(obj, doc);
    const margin = features.opticalMargin;
    const expandedBounds = bounds
      ? {
          minX: bounds.minX - margin,
          minY: bounds.minY - margin,
          maxX: bounds.maxX + margin,
          maxY: bounds.maxY + margin,
        }
      : null;

    const node = {
      id: r.id,
      zIndex: i,
      layerId: r.layerId,
      layerOpacity: r.layerOpacity,
      layerBlendMode: r.layerBlendMode,
      isGlass: r.isGlass,
      features,
      bounds,
      expandedBounds,
      dependsOn: [], // ids strictly below that feed refraction/water-drop/backdrop
      dependents: [], // ids strictly above that must invalidate when this node changes
    };
    nodes.set(r.id, node);
    order.push(r.id);
    if (features.hasLiquidGlass || features.hasWaterDrop || r.isGlass) {
      opticalNodeIds.push(r.id);
    }
  }

  // Link spatial refraction/overlap dependencies: only refractive/optical nodes pull from prior bounds.
  // O(optical * N) instead of O(N^2), keeping 1000-object scenes instant.
  for (let oi = 0; oi < opticalNodeIds.length; oi++) {
    const optId = opticalNodeIds[oi];
    const optNode = nodes.get(optId);
    if (!optNode || !optNode.expandedBounds) continue;
    for (let j = 0; j < optNode.zIndex; j++) {
      const underId = order[j];
      const underNode = nodes.get(underId);
      if (!underNode || !underNode.bounds) continue;
      if (boundsOverlap(optNode.expandedBounds, underNode.bounds, 0)) {
        optNode.dependsOn.push(underId);
        underNode.dependents.push(optId);
      }
    }
  }

  const occluders = plan.hasGlass ? computeGlassBorderOccluderMap(plan, doc) : { occMap: new Map(), sig: '' };

  return {
    plan,
    nodes,
    order,
    lightIds,
    opticalNodeIds,
    occluders,
    stats: {
      totalRoots: order.length,
      glassCount: plan.glassEntries.length,
      lightCount: lightIds.length,
      dependencyEdges: opticalNodeIds.reduce((sum, id) => sum + (nodes.get(id)?.dependsOn.length || 0), 0),
    },
  };
}

/**
 * Given a set/array of modified object IDs, transitively computes all affected IDs
 * (including downstream overlapping Liquid Glass / Water Drop objects) for incremental redraw.
 */
export function computeAffectedObjectIds(graph, changedIds) {
  const affected = new Set();
  if (!graph || !changedIds) return affected;

  const queue = [];
  for (const id of changedIds) {
    if (!id || affected.has(id)) continue;
    affected.add(id);
    queue.push(id);
  }

  while (queue.length > 0) {
    const curId = queue.shift();
    const node = graph.nodes.get(curId);
    if (!node) continue;
    for (let i = 0; i < node.dependents.length; i++) {
      const depId = node.dependents[i];
      if (!affected.has(depId)) {
        affected.add(depId);
        queue.push(depId);
      }
    }
  }

  return affected;
}

/**
 * Filters a dependency graph's root IDs to only those intersecting a world viewport rect.
 */
export function queryVisibleNodeIds(graph, viewWorld, extraPad = 32) {
  const visible = [];
  if (!graph) return visible;
  for (let i = 0; i < graph.order.length; i++) {
    const id = graph.order[i];
    const node = graph.nodes.get(id);
    if (!node?.expandedBounds || isBoundsInViewport(node.expandedBounds, viewWorld, extraPad)) {
      visible.push(id);
    }
  }
  return visible;
}

/**
 * Estimates GPU VRAM footprint (bytes) for the current document & quality tier.
 * Used for mobile safety diagnostics and tiled export budgeting.
 */
export function estimateDocumentGpuMemoryBytes(doc, qualityLevel = 'balanced', viewportW = 1280, viewportH = 720, dpr = 1) {
  const qCfg = resolveRenderQualityConfig(qualityLevel, { viewportW, viewportH, rawDpr: dpr });
  const backingW = Math.max(1, Math.round(viewportW * qCfg.effectiveDpr));
  const backingH = Math.max(1, Math.round(viewportH * qCfg.effectiveDpr));

  // Main surface + 2 ping-pong FBOs (RGBA8)
  const mainFboBytes = backingW * backingH * 4 * 3;
  // Shared backdrop cache (approx up to backdropMaxDim^2 * 0.5 RGBA8)
  const bdDim = qCfg.effectiveBackdropMaxDim;
  const backdropBytes = Math.round(bdDim * (bdDim * 0.65) * 4);

  let glassCount = 0;
  let adgsCount = 0;
  if (doc?.objects) {
    Object.values(doc.objects).forEach((o) => {
      if (!o || !o.visible) return;
      if (hasActiveLiquidGlass(o)) glassCount++;
      if (o.fill?.type === 'adgs' || o.adgs?.enabled) adgsCount++;
    });
  }

  // Per-glass silhouette mask + normal map texture estimate (bounded by LRU cache)
  const cachedGlassSlots = Math.min(256, glassCount);
  const perGlassBytes = qCfg.normalMapMaxDim * qCfg.normalMapMaxDim * 4 + 256 * 256 * 1;
  const glassCacheBytes = cachedGlassSlots * perGlassBytes;

  // ADGS raster field estimate
  const adgsBytes = adgsCount * (320 * 320 * 4);

  const totalBytes = mainFboBytes + backdropBytes + glassCacheBytes + adgsBytes;
  return {
    totalBytes,
    totalMB: Number((totalBytes / (1024 * 1024)).toFixed(2)),
    breakdown: {
      mainFboBytes,
      backdropBytes,
      glassCacheBytes,
      adgsBytes,
    },
    glassCount,
    adgsCount,
    qualityLevel: qCfg.id,
  };
}

/**
 * Plans tiled export regions for oversized artboards/mobile GPU limits,
 * preserving spatial `overlapPx` margins so refractive/blur effects never produce tile seams.
 */
export function planExportTiles(width, height, options = {}) {
  const targetW = Math.max(1, Math.round(Number(width) || 1));
  const targetH = Math.max(1, Math.round(Number(height) || 1));
  const maxTextureSize = Math.max(256, Math.round(Number(options.maxTextureSize) || 4096));
  const maxTilePixels = Math.max(65536, Math.round(Number(options.maxTilePixels) || 16_777_216)); // 4096x4096
  const overlapPx = Math.max(0, Math.round(Number(options.overlapPx) || 0));

  const singlePassOk = targetW <= maxTextureSize && targetH <= maxTextureSize && targetW * targetH <= maxTilePixels;
  if (singlePassOk) {
    return {
      tiled: false,
      cols: 1,
      rows: 1,
      overlapPx: 0,
      targetW,
      targetH,
      tiles: [
        {
          index: 0,
          col: 0,
          row: 0,
          x: 0,
          y: 0,
          width: targetW,
          height: targetH,
          paddedX: 0,
          paddedY: 0,
          paddedWidth: targetW,
          paddedHeight: targetH,
        },
      ],
    };
  }

  const maxSideFromArea = Math.floor(Math.sqrt(maxTilePixels));
  const safeCoreMax = Math.max(128, Math.min(maxTextureSize, maxSideFromArea) - overlapPx * 2);
  const cols = Math.ceil(targetW / safeCoreMax);
  const rows = Math.ceil(targetH / safeCoreMax);
  const coreW = Math.ceil(targetW / cols);
  const coreH = Math.ceil(targetH / rows);

  const tiles = [];
  let index = 0;
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const x = col * coreW;
      const y = row * coreH;
      const w = Math.min(coreW, targetW - x);
      const h = Math.min(coreH, targetH - y);
      const px0 = Math.max(0, x - overlapPx);
      const py0 = Math.max(0, y - overlapPx);
      const px1 = Math.min(targetW, x + w + overlapPx);
      const py1 = Math.min(targetH, y + h + overlapPx);
      tiles.push({
        index: index++,
        col,
        row,
        x,
        y,
        width: w,
        height: h,
        paddedX: px0,
        paddedY: py0,
        paddedWidth: px1 - px0,
        paddedHeight: py1 - py0,
      });
    }
  }

  return {
    tiled: true,
    cols,
    rows,
    overlapPx,
    targetW,
    targetH,
    tiles,
  };
}

// Re-export canonical math utilities so every backend consumes identical math
export {
  buildSceneGlassPlan,
  computeCumulativeWorldMatrix,
  computeObjectWorldAabb,
  computeGlassWorldMargin,
  computeGlassThermalState,
  computeSnellDeviation,
  computeSnellGain,
  evaluateOpticalEquation,
  solveSnellSurfaceRefraction,
  normalizeLiquidGlassConfig,
  normalizeWaterDropConfig,
  solveWaterDropOptics,
  normalizeAdgsConfig,
  rgbToOklab,
  oklabToRgb,
  kelvinToRgb,
  luminanceToGain,
  computeEffectiveLightRgb,
};
