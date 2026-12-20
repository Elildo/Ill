/**
 * Performance Mode & Adaptive Quality Controller for Illustra Studio.
 * Evaluates scene complexity (objects, anchors, optical filters, viewport area),
 * active interactions (drag/pan/zoom), and rolling frame-time FPS without ever
 * mutating permanent object material parameters.
 */

export const PERFORMANCE_LEVELS = [
  {
    id: 'balanced',
    label: 'Equilibrado',
    shortLabel: 'Equilibrado',
    desc: 'Mantém boa qualidade visual e reduz operações redundantes.',
  },
  {
    id: 'high',
    label: 'Alto desempenho',
    shortLabel: 'Alto',
    desc: 'Simplifica sombras, desfoques e filtros SVG pesados durante edição.',
  },
  {
    id: 'max',
    label: 'Máximo desempenho',
    shortLabel: 'Máximo',
    desc: 'Prioriza fluidez máxima com pré-visualização leve durante interações.',
  },
];

export function normalizePerformanceLevel(rawLevel) {
  const key = String(rawLevel || 'balanced').trim().toLowerCase();
  return PERFORMANCE_LEVELS.some((p) => p.id === key) ? key : 'balanced';
}

export function getPerformanceLevelDefinition(rawLevel) {
  const id = normalizePerformanceLevel(rawLevel);
  return PERFORMANCE_LEVELS.find((p) => p.id === id) || PERFORMANCE_LEVELS[0];
}

/**
 * Computes a multi-factor scene complexity score combining object count,
 * vector anchor count, active optical/filter count, and viewport render area.
 */
export function evaluateSceneComplexity(doc, viewportWidth = 1280, viewportHeight = 720) {
  const objects = doc?.objects ? Object.values(doc.objects) : [];
  let objectCount = 0;
  let anchorCount = 0;
  let filterCount = 0;
  let glassCount = 0;
  let waterDropCount = 0;

  for (let i = 0; i < objects.length; i++) {
    const obj = objects[i];
    if (!obj || obj.visible === false) continue;
    objectCount++;
    if (Array.isArray(obj.anchors)) {
      anchorCount += obj.anchors.length;
    }
    if (Array.isArray(obj.subpaths)) {
      for (let s = 0; s < obj.subpaths.length; s++) {
        anchorCount += obj.subpaths[s]?.anchors?.length || 0;
      }
    }
    if (Array.isArray(obj.effects) && obj.effects.length > 0) {
      filterCount += obj.effects.length;
    }
    if (obj.liquidGlass?.enabled) {
      glassCount++;
      filterCount += 2;
    }
    if (obj.waterDrop?.enabled) {
      waterDropCount++;
      filterCount += 2;
    }
  }

  const areaMP = Math.max(0.1, (Number(viewportWidth) * Number(viewportHeight)) / 1_000_000);
  // Weighted score reflecting real browser paint & SVG filter composition cost
  const score =
    objectCount * 0.45 +
    anchorCount * 0.08 +
    filterCount * 7.5 +
    glassCount * 10 +
    waterDropCount * 12 +
    areaMP * 6;

  return {
    objectCount,
    anchorCount,
    filterCount,
    glassCount,
    waterDropCount,
    areaMP: Number(areaMP.toFixed(2)),
    score: Number(score.toFixed(1)),
  };
}

/**
 * Pure computation of the effective adaptive quality tier:
 * 'full' | 'medium' | 'low'.
 */
export function resolveAdaptiveQualityTier({
  performanceLevel = 'balanced',
  isInteracting = false,
  fps = 60,
  complexityScore = 0,
  adaptiveEnabled = true,
  isPerformanceTheme = false,
} = {}) {
  const level = normalizePerformanceLevel(performanceLevel);
  if (isPerformanceTheme || level === 'max') {
    return isInteracting ? 'low' : 'medium';
  }
  if (!adaptiveEnabled) {
    return level === 'high' ? 'medium' : 'full';
  }
  if (level === 'high') {
    if (isInteracting || fps < 36 || complexityScore >= 110) return 'low';
    return 'medium';
  }
  // Balanced mode adapts progressively when interaction, FPS drop, or scene cost rises
  if (fps < 26 || (isInteracting && complexityScore >= 95)) return 'low';
  if (isInteracting || fps < 45 || complexityScore >= 120) return 'medium';
  return 'full';
}

export function createPerformanceController({
  initialLevel = 'balanced',
  adaptiveEnabled = true,
  isPerformanceTheme = false,
  onQualityChange = null,
} = {}) {
  let level = normalizePerformanceLevel(initialLevel);
  let adaptive = Boolean(adaptiveEnabled);
  let perfTheme = Boolean(isPerformanceTheme);
  let activeInteractions = new Set();
  let recoveryTimer = null;
  let rafId = null;
  let lastFrameTs = 0;
  let emaFps = 60;
  let lastComplexity = { score: 0, objectCount: 0, anchorCount: 0, filterCount: 0, glassCount: 0, waterDropCount: 0, areaMP: 0.9 };
  let currentTier = resolveAdaptiveQualityTier({
    performanceLevel: level,
    isInteracting: false,
    fps: emaFps,
    complexityScore: lastComplexity.score,
    adaptiveEnabled: adaptive,
    isPerformanceTheme: perfTheme,
  });

  function syncDom() {
    if (typeof document === 'undefined' || !document.documentElement?.dataset) return;
    const ds = document.documentElement.dataset;
    const effectiveLevel = perfTheme ? 'max' : level;
    if (ds.perfLevel !== effectiveLevel) ds.perfLevel = effectiveLevel;
    if (ds.adaptiveQuality !== currentTier) ds.adaptiveQuality = currentTier;
    const interStr = activeInteractions.size > 0 ? 'true' : 'false';
    if (ds.interacting !== interStr) ds.interacting = interStr;
  }

  function recompute(forceEmit = false) {
    const nextTier = resolveAdaptiveQualityTier({
      performanceLevel: level,
      isInteracting: activeInteractions.size > 0,
      fps: emaFps,
      complexityScore: lastComplexity.score,
      adaptiveEnabled: adaptive,
      isPerformanceTheme: perfTheme,
    });
    const changed = nextTier !== currentTier;
    currentTier = nextTier;
    syncDom();
    if (changed || forceEmit) {
      onQualityChange?.({
        tier: currentTier,
        level,
        fps: Math.round(emaFps),
        isInteracting: activeInteractions.size > 0,
        complexity: lastComplexity,
      });
    }
    return currentTier;
  }

  function tickFrame(ts) {
    if (lastFrameTs > 0) {
      const dt = Math.max(4, Math.min(250, ts - lastFrameTs));
      const instFps = 1000 / dt;
      emaFps = emaFps * 0.85 + instFps * 0.15;
    }
    lastFrameTs = ts;
    if (activeInteractions.size > 0) {
      recompute(false);
      if (typeof requestAnimationFrame === 'function') {
        rafId = requestAnimationFrame(tickFrame);
      }
    } else {
      rafId = null;
      lastFrameTs = 0;
    }
  }

  function setConfig({ performanceLevel, adaptiveEnabled: nextAdaptive, isPerformanceTheme: nextPerfTheme } = {}) {
    if (performanceLevel !== undefined) level = normalizePerformanceLevel(performanceLevel);
    if (nextAdaptive !== undefined) adaptive = Boolean(nextAdaptive);
    if (nextPerfTheme !== undefined) perfTheme = Boolean(nextPerfTheme);
    return recompute(false);
  }

  function beginInteraction(tag = 'drag') {
    if (recoveryTimer) {
      clearTimeout(recoveryTimer);
      recoveryTimer = null;
    }
    activeInteractions.add(tag);
    recompute(false);
    if (rafId === null && typeof requestAnimationFrame === 'function') {
      lastFrameTs = 0;
      rafId = requestAnimationFrame(tickFrame);
    }
  }

  function endInteraction(tag = 'drag', restoreDelayMs = 260) {
    activeInteractions.delete(tag);
    if (activeInteractions.size > 0) {
      recompute(false);
      return;
    }
    if (recoveryTimer) clearTimeout(recoveryTimer);
    // Smooth progressive restore after interaction settles
    recoveryTimer = setTimeout(() => {
      recoveryTimer = null;
      emaFps = Math.max(emaFps, 58);
      recompute(false);
    }, Math.max(80, restoreDelayMs));
  }

  function pulseInteraction(tag = 'zoom', durationMs = 220) {
    beginInteraction(tag);
    if (recoveryTimer) clearTimeout(recoveryTimer);
    recoveryTimer = setTimeout(() => {
      recoveryTimer = null;
      activeInteractions.delete(tag);
      emaFps = Math.max(emaFps, 58);
      recompute(false);
    }, Math.max(100, durationMs));
  }

  function updateDocumentComplexity(doc, vw = 1280, vh = 720) {
    lastComplexity = evaluateSceneComplexity(doc, vw, vh);
    return recompute(false);
  }

  function getSnapshot() {
    return {
      level,
      adaptiveEnabled: adaptive,
      isPerformanceTheme: perfTheme,
      tier: currentTier,
      fps: Math.round(emaFps),
      isInteracting: activeInteractions.size > 0,
      complexity: lastComplexity,
    };
  }

  function destroy() {
    if (recoveryTimer) clearTimeout(recoveryTimer);
    if (rafId !== null && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(rafId);
    recoveryTimer = null;
    rafId = null;
  }

  syncDom();

  return {
    setConfig,
    beginInteraction,
    endInteraction,
    pulseInteraction,
    updateDocumentComplexity,
    getEffectiveTier: () => currentTier,
    getSnapshot,
    destroy,
  };
}
