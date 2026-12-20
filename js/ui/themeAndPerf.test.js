import test from 'node:test';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';

import {
  THEME_OPTIONS,
  applyThemeToDocument,
  cycleThemeId,
  getThemeDefinition,
  getThemeLabel,
  normalizeThemeId,
} from './themeManager.js';

import {
  PERFORMANCE_LEVELS,
  createPerformanceController,
  evaluateSceneComplexity,
  normalizePerformanceLevel,
  resolveAdaptiveQualityTier,
} from '../core/performanceManager.js';

import {
  DEFAULT_LIQUID_GLASS_CONFIG,
  LIQUID_GLASS_PRESETS,
  createLiquidGlassFromPreset,
  normalizeLiquidGlassConfig,
} from '../geometry/liquidGlassEngine.js';

function createMockRoot(initialClasses = []) {
  const set = new Set(initialClasses);
  const ops = [];
  return {
    dataset: {},
    style: { colorScheme: '' },
    ops,
    classList: {
      contains: (c) => set.has(c),
      add: (c) => {
        ops.push(`add:${c}`);
        set.add(c);
      },
      remove: (c) => {
        ops.push(`remove:${c}`);
        set.delete(c);
      },
      values: () => Array.from(set),
    },
  };
}

function createMockMeta() {
  let content = '';
  return {
    getAttribute: (k) => (k === 'content' ? content : null),
    setAttribute: (k, v) => {
      if (k === 'content') content = v;
    },
  };
}

test('THEME_OPTIONS exposes all 6 official themes with unique IDs and metadata', () => {
  assert.equal(THEME_OPTIONS.length, 6);
  const ids = THEME_OPTIONS.map((t) => t.id);
  assert.deepEqual(ids, [
    'original',
    'liquid-glass-light',
    'liquid-glass-dark',
    'liquid-controls-light',
    'liquid-controls-dark',
    'performance',
  ]);
  assert.equal(getThemeDefinition('original').metaColor, '#1E2028');
  assert.equal(getThemeLabel('performance'), 'Performance Mode');
});

test('normalizeThemeId migrates legacy saved theme aliases accurately', () => {
  assert.equal(normalizeThemeId('dark'), 'original');
  assert.equal(normalizeThemeId('light'), 'liquid-controls-light');
  assert.equal(normalizeThemeId('liquid-glass'), 'liquid-glass-light');
  assert.equal(normalizeThemeId('liquid-glass-heavy'), 'liquid-glass-dark');
  assert.equal(normalizeThemeId('unknown-theme'), 'original');
});

test('cycleThemeId visits all 6 themes and wraps around', () => {
  const seen = [];
  let current = 'original';
  for (let i = 0; i < THEME_OPTIONS.length; i++) {
    seen.push(current);
    current = cycleThemeId(current);
  }
  assert.equal(new Set(seen).size, 6);
  assert.equal(current, 'original');
});

test('applyThemeToDocument uses minimal class diffing (zero flicker)', () => {
  const root = createMockRoot(['dark', 'theme-original']);
  const meta = createMockMeta();

  // Re-applying same theme performs zero class mutations
  applyThemeToDocument('original', { root, metaTheme: meta });
  assert.equal(root.ops.length, 0);
  assert.equal(meta.getAttribute('content'), '#1E2028');
  assert.equal(root.dataset.theme, 'original');

  // Switching original -> liquid-controls-dark preserves shared 'dark' class
  applyThemeToDocument('liquid-controls-dark', { root, metaTheme: meta });
  assert.ok(!root.ops.includes('remove:dark'));
  assert.ok(!root.ops.includes('add:dark'));
  assert.ok(root.ops.includes('remove:theme-original'));
  assert.ok(root.ops.includes('add:theme-liquid-controls-dark'));
  assert.ok(root.ops.includes('add:liquid-controls'));
  assert.equal(root.dataset.theme, 'liquid-controls-dark');
  assert.equal(root.style.colorScheme, 'dark');

  // Switching to Liquid Glass Light updates scheme & meta color
  applyThemeToDocument('liquid-glass-light', { root, metaTheme: meta });
  assert.equal(root.dataset.colorScheme, 'light');
  assert.equal(root.style.colorScheme, 'light');
  assert.equal(meta.getAttribute('content'), '#dce6f4');
});

test('PERFORMANCE_LEVELS exposes balanced, high, and max modes', () => {
  assert.deepEqual(
    PERFORMANCE_LEVELS.map((p) => p.id),
    ['balanced', 'high', 'max']
  );
  assert.equal(normalizePerformanceLevel('MAX'), 'max');
  assert.equal(normalizePerformanceLevel('invalid'), 'balanced');
});

test('resolveAdaptiveQualityTier reacts to level, interaction, FPS, and complexity', () => {
  // Balanced idle light scene -> full
  assert.equal(
    resolveAdaptiveQualityTier({ performanceLevel: 'balanced', isInteracting: false, fps: 60, complexityScore: 20 }),
    'full'
  );
  // Balanced interacting heavy scene -> low
  assert.equal(
    resolveAdaptiveQualityTier({ performanceLevel: 'balanced', isInteracting: true, fps: 60, complexityScore: 120 }),
    'low'
  );
  // Balanced FPS drop -> low
  assert.equal(
    resolveAdaptiveQualityTier({ performanceLevel: 'balanced', isInteracting: false, fps: 22, complexityScore: 20 }),
    'low'
  );
  // High idle -> medium; High interacting -> low
  assert.equal(
    resolveAdaptiveQualityTier({ performanceLevel: 'high', isInteracting: false, fps: 60, complexityScore: 40 }),
    'medium'
  );
  assert.equal(
    resolveAdaptiveQualityTier({ performanceLevel: 'high', isInteracting: true, fps: 60, complexityScore: 40 }),
    'low'
  );
  // Max / Performance theme -> medium idle, low interacting
  assert.equal(
    resolveAdaptiveQualityTier({ performanceLevel: 'max', isInteracting: false, fps: 60, complexityScore: 10 }),
    'medium'
  );
  assert.equal(
    resolveAdaptiveQualityTier({ performanceLevel: 'balanced', isPerformanceTheme: true, isInteracting: true }),
    'low'
  );
});

test('evaluateSceneComplexity scales with objects, anchors, filters, and viewport (with timing benchmark)', () => {
  const lightDoc = {
    objects: {
      a: { visible: true, anchors: new Array(4).fill({ x: 0, y: 0 }), effects: [] },
      b: { visible: true, anchors: new Array(8).fill({ x: 0, y: 0 }), effects: [] },
    },
  };
  const heavyDoc = { objects: {} };
  for (let i = 0; i < 60; i++) {
    heavyDoc.objects[`obj_${i}`] = {
      visible: true,
      anchors: new Array(24).fill({ x: i, y: i }),
      effects: [{ type: 'dropShadow' }],
      liquidGlass: i % 5 === 0 ? { enabled: true } : undefined,
      waterDrop: i % 10 === 0 ? { enabled: true } : undefined,
    };
  }

  const t0 = performance.now();
  let lightRes;
  let heavyRes;
  for (let iter = 0; iter < 100; iter++) {
    lightRes = evaluateSceneComplexity(lightDoc, 1280, 720);
    heavyRes = evaluateSceneComplexity(heavyDoc, 1920, 1080);
  }
  const elapsedMs = performance.now() - t0;

  assert.equal(lightRes.objectCount, 2);
  assert.equal(lightRes.anchorCount, 12);
  assert.equal(lightRes.glassCount, 0);

  assert.equal(heavyRes.objectCount, 60);
  assert.equal(heavyRes.anchorCount, 60 * 24);
  assert.equal(heavyRes.glassCount, 12);
  assert.equal(heavyRes.waterDropCount, 6);
  assert.ok(heavyRes.score > lightRes.score * 10);
  assert.ok(elapsedMs < 250, `expected complexity evaluation to stay fast, got ${elapsedMs.toFixed(2)}ms`);

  console.log(
    `[benchmark] light score=${lightRes.score} | heavy score=${heavyRes.score} | 200 evaluations=${elapsedMs.toFixed(2)}ms`
  );
});

test('createPerformanceController emits transitions and restores cleanly', () => {
  const events = [];
  const ctrl = createPerformanceController({
    initialLevel: 'balanced',
    adaptiveEnabled: true,
    onQualityChange: (ev) => events.push(ev),
  });
  assert.equal(ctrl.getEffectiveTier(), 'full');
  ctrl.beginInteraction('drag');
  assert.equal(ctrl.getEffectiveTier(), 'medium');
  ctrl.setConfig({ performanceLevel: 'max' });
  assert.equal(ctrl.getEffectiveTier(), 'low');
  assert.ok(events.length >= 2);
  ctrl.destroy();
});

test('LIQUID_GLASS_PRESETS includes 9+ optical presets and clamps extended non-destructive parameters', () => {
  assert.ok(LIQUID_GLASS_PRESETS.length >= 12);
  const presetIds = new Set(LIQUID_GLASS_PRESETS.map((p) => p.id));
  for (const required of ['crystal', 'frosted', 'transparent', 'lens', 'liquidDrop', 'bubble', 'tinted', 'thick', 'prism']) {
    assert.ok(presetIds.has(required), `missing preset: ${required}`);
    const created = createLiquidGlassFromPreset(required);
    assert.equal(created.enabled, true);
    assert.ok(Number.isFinite(created.ior));
    assert.ok(Number.isFinite(created.thickness));
    assert.ok(Number.isFinite(created.bevel));
    assert.ok(Number.isFinite(created.volume));
    assert.ok(Number.isFinite(created.fresnel));
  }

  const extreme = normalizeLiquidGlassConfig({
    ...DEFAULT_LIQUID_GLASS_CONFIG,
    thickness: 9999,
    bevel: -50,
    convexity: 99,
    concavity: -99,
    asymmetry: 50,
    absorption: 999,
    distortion: 999,
    fresnel: 999,
    innerShadowOpacity: 99,
    transparencyGradient: 99,
  });
  assert.ok(extreme.thickness <= 120);
  assert.ok(extreme.bevel >= 0);
  assert.ok(extreme.convexity <= 100);
  assert.ok(extreme.concavity >= 0);
  assert.ok(extreme.asymmetry <= 100);
  assert.ok(extreme.absorption <= 100);
  assert.ok(extreme.fresnel <= 100);
  assert.ok(extreme.innerShadowOpacity <= 1);
  assert.ok(extreme.transparencyGradient <= 100);
});
