import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  REFRACTION_MAP_PROFILES,
  buildGlassLensNormalField,
  buildGlassLensNormalMapDataUrl,
  buildLiquidGlassFilterSpec,
  buildRainbowCssGradient,
  clearLiquidGlassCaches,
  computeBeerLambertTransmission,
  computeExactFresnel,
  computeGlassWorldMargin,
  createLiquidGlassFromPreset,
  DEFAULT_LIQUID_GLASS_CONFIG,
  exportCustomLiquidGlassPresetsJson,
  exportLiquidGlassConfigPresetJson,
  generateRainbowSpectrumStops,
  getLiquidGlassCacheStats,
  importCustomLiquidGlassPresets,
  loadCustomLiquidGlassPresets,
  normalizeLiquidGlassConfig,
  samplePhysicalSpectralLineRgb,
  saveCustomLiquidGlassPreset,
  traceTwoInterfaceSlabRefraction,
} from '../geometry/liquidGlassEngine.js';
import { inferMimeTypeFromFilename, sanitizeDownloadFilename } from '../export/zipExporter.js';
import { computeEffectiveGlassDpr, resolveLiquidGlassBackend } from './liquidGlassRendererManager.js';
import {
  boundsOverlap,
  buildSceneGlassPlan,
  computeGlassBorderOccluderMap,
  isBoundsInViewport,
  SharedBackdropRasterCache,
} from './liquidGlassSharedBackdrop.js';
import { buildLiquidGlassExportSvg } from './liquidGlassSvgComposer.js';

function makeRectObj(id, x, y, w, h, extra = {}) {
  return {
    id,
    kind: 'shape',
    shapeKind: 'rect',
    parentId: null,
    layerId: 'layer_1',
    artboardId: 'art_1',
    visible: true,
    opacity: 1,
    blendMode: 'normal',
    cornerRadius: 18,
    transform: { x, y, width: w, height: h, rotation: 0, scaleX: 1, scaleY: 1, pivotX: 0.5, pivotY: 0.5 },
    fill: { type: 'solid', color: '#38BDF8', opacity: 1 },
    stroke: { color: '#FFFFFF', width: 1, opacity: 0.4, enabled: true },
    effects: {},
    ...extra,
  };
}

function makeDocWithObjects(objs) {
  const objects = {};
  const objectIds = [];
  objs.forEach((o) => {
    objects[o.id] = o;
    objectIds.push(o.id);
  });
  return {
    artboards: [{ id: 'art_1', x: 0, y: 0, width: 1000, height: 800, background: '#111827' }],
    layers: [{ id: 'layer_1', name: 'Main', visible: true, opacity: 1, blendMode: 'normal', objectIds, childLayerIds: [] }],
    objects,
    variables: {},
  };
}

test('resolveLiquidGlassBackend chooses optimal backend and respects overrides', () => {
  assert.equal(resolveLiquidGlassBackend('svg', true), 'svg');
  assert.equal(resolveLiquidGlassBackend('svg', false), 'svg');
  assert.equal(resolveLiquidGlassBackend('canvas2d', true), 'canvas2d');
  assert.equal(resolveLiquidGlassBackend('webgl2', true), 'webgl2');
  assert.equal(resolveLiquidGlassBackend('webgl2', false), 'canvas2d');
  assert.equal(resolveLiquidGlassBackend('auto', true), 'webgl2');
  // In Node (no document), auto without webgl2 falls back to svg
  assert.equal(resolveLiquidGlassBackend('auto', false), 'svg');
});

test('buildGlassLensNormalField caches raw normal fields without PNG overhead', () => {
  clearLiquidGlassCaches();
  const obj = makeRectObj('g1', 100, 100, 200, 120, {
    liquidGlass: createLiquidGlassFromPreset('crystal'),
  });
  const doc = makeDocWithObjects([obj]);
  const box = { x: 0, y: 0, width: 200, height: 120 };

  const f1 = buildGlassLensNormalField(obj, doc, box, { maxGrid: 64 });
  const f2 = buildGlassLensNormalField(obj, doc, box, { maxGrid: 64 });
  assert.ok(f1 && f1.rgba instanceof Uint8Array);
  assert.equal(f1, f2, 'second call should return cached field reference');
  const stats = getLiquidGlassCacheStats();
  assert.ok(stats.fieldEntries >= 1);
  assert.equal(stats.pngEntries, 0, 'raw field generation must not encode PNG');

  const margin = computeGlassWorldMargin(obj.liquidGlass);
  assert.ok(Number.isFinite(margin) && margin > 0);
});

test('buildSceneGlassPlan splits bottom, inter-glass bands, glass groups, and top vectors', () => {
  const glassCfg = () => createLiquidGlassFromPreset('crystal');
  const bg = makeRectObj('bg', 0, 0, 900, 700);
  const g1 = makeRectObj('g1', 80, 80, 180, 120, { liquidGlass: glassCfg() });
  const mid = makeRectObj('mid', 150, 100, 120, 80);
  const g2 = makeRectObj('g2', 200, 110, 180, 120, { liquidGlass: glassCfg() });
  const g3 = makeRectObj('g3', 500, 80, 140, 100, { liquidGlass: glassCfg() });
  const top = makeRectObj('top', 60, 60, 80, 40);

  const doc = makeDocWithObjects([bg, g1, mid, g2, g3, top]);
  const plan = buildSceneGlassPlan(doc, doc.artboards);

  assert.equal(plan.hasGlass, true);
  assert.equal(plan.bottomIds.has('bg'), true);
  assert.equal(plan.middleNonGlassIds.has('mid'), true);
  assert.equal(plan.topIds.has('top'), true);
  assert.equal(plan.glassEntries.length, 3);
  assert.ok(plan.segments.some((s) => s.type === 'nonGlassBand' && s.ids.includes('mid')));
  assert.equal(plan.glassIds.size, 3);
  plan.glassEntries.forEach((entry) => {
    assert.ok(Array.isArray(entry.worldMat) && entry.worldMat.length === 6);
    assert.ok(Number.isFinite(entry.worldBounds.minX) && Number.isFinite(entry.worldBounds.maxX));
    assert.ok(Number.isFinite(entry.worldBounds.minY) && Number.isFinite(entry.worldBounds.maxY));
  });
});

test('isBoundsInViewport and boundsOverlap perform accurate culling', () => {
  const vp = { minX: 0, minY: 0, maxX: 500, maxY: 400 };
  assert.equal(isBoundsInViewport({ minX: 100, minY: 100, maxX: 200, maxY: 200 }, vp), true);
  assert.equal(isBoundsInViewport({ minX: 600, minY: 100, maxX: 700, maxY: 200 }, vp), false);
  assert.equal(isBoundsInViewport({ minX: 520, minY: 100, maxX: 600, maxY: 200 }, vp, 30), true);
  assert.equal(
    boundsOverlap(
      { minX: 0, minY: 0, maxX: 100, maxY: 100 },
      { minX: 90, minY: 90, maxX: 180, maxY: 180 }
    ),
    true
  );
  assert.equal(
    boundsOverlap(
      { minX: 0, minY: 0, maxX: 100, maxY: 100 },
      { minX: 200, minY: 200, maxX: 300, maxY: 300 }
    ),
    false
  );
});

test('buildLiquidGlassExportSvg stays linear by referencing flatNodeId for prior glass objects', () => {
  const g1 = makeRectObj('g1', 40, 40, 180, 120, { liquidGlass: createLiquidGlassFromPreset('crystal') });
  const g2 = makeRectObj('g2', 90, 70, 180, 120, { liquidGlass: createLiquidGlassFromPreset('frost') });
  const doc = makeDocWithObjects([g1, g2]);
  let idSeq = 0;
  const allocId = (prefix) => `${prefix}_${++idSeq}`;
  const defs = [];
  const markup = buildLiquidGlassExportSvg(g2, 'out_g2', doc, allocId, defs, {
    lgBackdrop: {
      artboards: doc.artboards,
      priorEntries: [{ nodeId: 'out_g1', flatNodeId: 'flat_g1', layerOpacity: 1, layerBlendMode: 'normal' }],
    },
  });
  assert.ok(markup.includes('flat_g1'), 'should reference flat non-recursive proxy');
  assert.equal(markup.includes('href="#out_g1"'), false, 'must not recursively reference filtered glass node');
});

test('SharedBackdropRasterCache delivers intermediate live frames and coalesces queued updates without starvation', () => {
  const prevImage = globalThis.Image;
  const prevDoc = globalThis.document;
  const prevUrl = globalThis.URL;
  const createdImages = [];
  let urlSeq = 0;

  class FakeImage {
    constructor() {
      this.onload = null;
      this.onerror = null;
      createdImages.push(this);
    }
    set src(val) {
      this._src = val;
    }
  }
  const fakeCanvas = () => ({
    width: 0,
    height: 0,
    getContext: () => ({ clearRect() {}, drawImage() {} }),
  });

  globalThis.Image = FakeImage;
  globalThis.document = { createElement: (tag) => (tag === 'canvas' ? fakeCanvas() : {}) };
  globalThis.URL = {
    createObjectURL: () => `blob:test-${++urlSeq}`,
    revokeObjectURL: () => {},
  };

  try {
    const cache = new SharedBackdropRasterCache();
    const rect = { x: 0, y: 0, width: 200, height: 100, pixelW: 200, pixelH: 100 };
    const readyVersions = [];
    const onReady = (_k, entry) => readyVersions.push(entry.version);

    cache.requestSnapshot('bg', rect, '<rect x="1"/>', '#000', onReady);
    cache.requestSnapshot('bg', rect, '<rect x="2"/>', '#000', onReady);
    cache.requestSnapshot('bg', rect, '<rect x="3"/>', '#000', onReady);
    cache.requestSnapshot('bg', rect, '<rect x="4"/>', '#000', onReady);

    assert.equal(createdImages.length, 1, 'only one decode should be in flight at a time');
    createdImages[0].onload();
    assert.equal(readyVersions.length, 1, 'first frame must still paint instead of being starved');
    assert.equal(createdImages.length, 2, 'frames 2-4 should coalesce into one follow-up decode');
    createdImages[1].onload();
    assert.equal(readyVersions.length, 2, 'final coalesced frame must paint and update version');
    assert.ok(cache.entries.get('bg').sig.includes('<rect x="4"/>'));
    cache.destroy();
  } finally {
    globalThis.Image = prevImage;
    globalThis.document = prevDoc;
    globalThis.URL = prevUrl;
  }
});

test('computeGlassBorderOccluderMap masks back Liquid Glass borders only behind overlapping front glass and bands', () => {
  const g1 = makeRectObj('g1', 100, 100, 200, 120, { liquidGlass: createLiquidGlassFromPreset('crystal') });
  const mid = makeRectObj('mid', 150, 110, 120, 80);
  const g2 = makeRectObj('g2', 200, 120, 200, 120, { liquidGlass: createLiquidGlassFromPreset('frost') });
  const g3 = makeRectObj('g3', 700, 100, 140, 100, { liquidGlass: createLiquidGlassFromPreset('crystal') });

  const doc = makeDocWithObjects([g1, mid, g2, g3]);
  const plan = buildSceneGlassPlan(doc, doc.artboards);
  const { occMap, sig } = computeGlassBorderOccluderMap(plan, doc);

  assert.ok(occMap.has('g1'), 'back glass g1 must be occluded');
  assert.deepEqual(occMap.get('g1').map((o) => o.id), ['mid', 'g2']);
  assert.equal(occMap.has('g2'), false, 'front glass g2 must not be occluded by behind objects');
  assert.equal(occMap.has('g3'), false, 'non-overlapping glass g3 must have no occluder mask');
  assert.ok(sig.includes('g1<mid,g2'));

  // Move g3 to overlap g2 -> signature must change so live drag attaches the occluder mask immediately
  const movedG3 = { ...g3, transform: { ...g3.transform, x: 260, y: 140 } };
  const doc2 = makeDocWithObjects([g1, mid, g2, movedG3]);
  const plan2 = buildSceneGlassPlan(doc2, doc2.artboards);
  const res2 = computeGlassBorderOccluderMap(plan2, doc2);
  assert.deepEqual(res2.occMap.get('g2').map((o) => o.id), ['g3']);
  assert.notEqual(res2.sig, sig);
});

test('computeEffectiveGlassDpr downscales smoothly on mobile during interaction and restores crisp DPR when settled', () => {
  // Smartphone with 3x DPR and 25 glass objects
  assert.equal(
    computeEffectiveGlassDpr({ rawDpr: 3, viewportW: 390, viewportH: 844, lowComplexity: true, glassCount: 25 }),
    0.75
  );
  // Smartphone with 50 glass objects during active drag/zoom
  assert.equal(
    computeEffectiveGlassDpr({ rawDpr: 3, viewportW: 390, viewportH: 844, lowComplexity: true, glassCount: 50 }),
    0.625
  );
  // Smartphone settled (25 vs 50 glass objects)
  assert.equal(
    computeEffectiveGlassDpr({ rawDpr: 3, viewportW: 390, viewportH: 844, lowComplexity: false, glassCount: 25 }),
    1.5
  );
  assert.equal(
    computeEffectiveGlassDpr({ rawDpr: 3, viewportW: 390, viewportH: 844, lowComplexity: false, glassCount: 50 }),
    1.25
  );
  // Desktop stays crisp when settled and scales gently only on heavy scenes during interaction
  assert.equal(
    computeEffectiveGlassDpr({ rawDpr: 2, viewportW: 1440, viewportH: 900, lowComplexity: false, glassCount: 30 }),
    2
  );
  assert.equal(
    computeEffectiveGlassDpr({ rawDpr: 2, viewportW: 1440, viewportH: 900, lowComplexity: true, glassCount: 70 }),
    1.0
  );
});

test('Rainbow refraction gamut generates exact 3..100 gradient colors and exports matching SVG stops', () => {
  const minCfg = normalizeLiquidGlassConfig({ enabled: true, dispersion: 0.9, rainbowEnabled: true, rainbowColorCount: 1 });
  const maxCfg = normalizeLiquidGlassConfig({ enabled: true, dispersion: 0.9, rainbowEnabled: true, rainbowColorCount: 250 });
  assert.equal(minCfg.rainbowColorCount, 3);
  assert.equal(maxCfg.rainbowColorCount, 100);

  const stops3 = generateRainbowSpectrumStops(minCfg);
  const stops24 = generateRainbowSpectrumStops({ ...minCfg, rainbowColorCount: 24, rainbowPreset: 'aurora' });
  const stops100 = generateRainbowSpectrumStops(maxCfg);
  assert.equal(stops3.length, 3);
  assert.equal(stops24.length, 24);
  assert.equal(stops100.length, 100);
  assert.equal(stops100[0].offset, 0);
  assert.equal(stops100[99].offset, 1);

  const customCfg = normalizeLiquidGlassConfig({
    enabled: true,
    dispersion: 1.0,
    rainbowEnabled: true,
    rainbowPreset: 'custom',
    rainbowColorCount: 12,
    rainbowCustomColors: ['#FF0000', '#00FF00', '#0000FF'],
    rainbowPhase: 45,
    rainbowSaturation: 1.4,
  });
  const css = buildRainbowCssGradient(customCfg);
  assert.ok(css.startsWith('linear-gradient(90deg,'));
  assert.equal(css.split('%').length - 1, 12);

  // SVG export must emit exact 12 <stop> tags inside the rainbow dispersion gradient
  const glassObj = makeRectObj('g_rb', 80, 80, 220, 140, { liquidGlass: customCfg });
  const doc = makeDocWithObjects([glassObj]);
  let idSeq = 0;
  const allocId = (prefix) => `${prefix}_${++idSeq}`;
  const defs = [];
  buildLiquidGlassExportSvg(glassObj, 'out_rb', doc, allocId, defs, {
    lgBackdrop: { artboards: doc.artboards, priorEntries: [] },
  });
  const defsStr = defs.join('\n');
  const m = defsStr.match(/<linearGradient id="lgrb_[^"]+"[^>]*>([\s\S]*?)<\/linearGradient>/);
  assert.ok(m, 'SVG export must contain lgrb_* rainbow linearGradient');
  const stopMatches = m[1].match(/<stop\b/g) || [];
  assert.equal(stopMatches.length, 12);

  // Verify rainbowSpread widens chromatic stroke width cleanly
  assert.equal(normalizeLiquidGlassConfig({ rainbowSpread: 0.01 }).rainbowSpread, 0.2);
  assert.equal(normalizeLiquidGlassConfig({ rainbowSpread: 99 }).rainbowSpread, 4.0);
  const narrowObj = makeRectObj('g_rb_n', 80, 80, 220, 140, { liquidGlass: { ...customCfg, rainbowSpread: 0.4 } });
  const wideObj = makeRectObj('g_rb_w', 80, 80, 220, 140, { liquidGlass: { ...customCfg, rainbowSpread: 3.2 } });
  const narrowSvg = buildLiquidGlassExportSvg(narrowObj, 'out_rb_n', doc, allocId, [], { lgBackdrop: { artboards: doc.artboards, priorEntries: [] } });
  const wideSvg = buildLiquidGlassExportSvg(wideObj, 'out_rb_w', doc, allocId, [], { lgBackdrop: { artboards: doc.artboards, priorEntries: [] } });
  const wNarrow = Number((narrowSvg.match(/stroke="url\(#lgrb_[^"]+\)" stroke-width="([0-9.]+)"/) || [])[1] || 0);
  const wWide = Number((wideSvg.match(/stroke="url\(#lgrb_[^"]+\)" stroke-width="([0-9.]+)"/) || [])[1] || 0);
  assert.ok(wWide > wNarrow, `Expected wide rainbow stroke (${wWide}) > narrow (${wNarrow})`);
});

test('Shape-based refraction map supports all 7 profiles, group compound contours, and clamping', () => {
  const baseCfg = normalizeLiquidGlassConfig({
    enabled: true,
    refractionMapProfile: 'unknown_profile',
    refractionMapRes: 999,
    refractionMapStrength: 9,
  });
  assert.equal(baseCfg.refractionMapProfile, 'auto');
  assert.equal(baseCfg.refractionMapRes, 160);
  assert.equal(baseCfg.refractionMapStrength, 2.5);

  const lowCfg = normalizeLiquidGlassConfig({
    refractionMapRes: 10,
    refractionMapStrength: -3,
  });
  assert.equal(lowCfg.refractionMapRes, 48);
  assert.equal(lowCfg.refractionMapStrength, 0);

  const localBox = { minX: 0, minY: 0, maxX: 160, maxY: 160, width: 160, height: 160 };
  const doc = makeDocWithObjects([]);

  const fields = new Map();
  for (const pf of REFRACTION_MAP_PROFILES) {
    const obj = makeRectObj(`rm_${pf.id}`, 0, 0, 160, 160, {
      liquidGlass: {
        enabled: true,
        refraction: 28,
        ior: 1.56,
        refractionMapProfile: pf.id,
        refractionMapRes: 64,
        refractionMapStrength: 1.15,
      },
    });
    const field = buildGlassLensNormalField(obj, doc, localBox, { maxGrid: 64 });
    assert.ok(field, `Expected field for profile ${pf.id}`);
    assert.equal(field.width, 64);
    assert.equal(field.height, 64);
    assert.equal(field.rgba.length, 64 * 64 * 4);
    assert.equal(field.rgba[3], 255);
    assert.equal(field.profile, pf.id);
    fields.set(pf.id, field);
  }

  // Concave profile must invert X deflection sign relative to convex on left interior bevel
  const convex = fields.get('convex');
  const concave = fields.get('concave');
  const sampleIdx = (32 * 64 + 10) * 4;
  const cxDx = convex.rgba[sampleIdx] - 128;
  const ccDx = concave.rgba[sampleIdx] - 128;
  assert.ok(cxDx * ccDx < 0, `Expected convex (${cxDx}) and concave (${ccDx}) X deflections to oppose`);

  // Ripple profile must differ from flat profile inside the shape
  const ripple = fields.get('ripple');
  const flat = fields.get('flat');
  let rippleDiff = 0;
  for (let x = 14; x <= 50; x++) {
    const idx = (32 * 64 + x) * 4;
    rippleDiff += Math.abs(ripple.rgba[idx + 2] - flat.rgba[idx + 2]);
  }
  assert.ok(rippleDiff > 120, `Expected ripple height variation vs flat, got ${rippleDiff}`);

  // Group object with two offset child shapes must produce a compound SDF distinct from a plain box
  const c1 = makeRectObj('grp_c1', 0, 0, 60, 60, { shapeKind: 'ellipse' });
  const c2 = makeRectObj('grp_c2', 100, 100, 60, 60, { shapeKind: 'ellipse' });
  const groupObj = {
    id: 'grp_lens',
    kind: 'group',
    parentId: null,
    layerId: 'layer_1',
    artboardId: 'art_1',
    visible: true,
    opacity: 1,
    blendMode: 'normal',
    childIds: ['grp_c1', 'grp_c2'],
    transform: { x: 0, y: 0, width: 160, height: 160, rotation: 0, scaleX: 1, scaleY: 1, pivotX: 0.5, pivotY: 0.5 },
    liquidGlass: { enabled: true, refraction: 26, ior: 1.52, refractionMapProfile: 'convex' },
  };
  const groupDoc = makeDocWithObjects([groupObj, c1, c2]);
  const emptyGroup = { ...groupObj, id: 'grp_empty', childIds: [] };
  const grpField = buildGlassLensNormalField(groupObj, groupDoc, localBox, { maxGrid: 64 });
  const boxField = buildGlassLensNormalField(emptyGroup, groupDoc, localBox, { maxGrid: 64 });
  assert.ok(grpField.cacheKey.includes(':grp:'), `Expected compound group cacheKey, got ${grpField.cacheKey}`);
  // The dead center between the two separated ellipses should be outside (meniscusH = 0)
  const midIdx = (32 * 64 + 32) * 4;
  assert.equal(grpField.rgba[midIdx + 2], 0, 'Center gap between separated group children should be outside SDF');
  assert.ok(boxField.rgba[midIdx + 2] > 180, 'Fallback box center should be inside SDF');

  // PNG export respects options.maxGrid
  const pngUrl = buildGlassLensNormalMapDataUrl(groupObj, groupDoc, localBox, { maxGrid: 80 });
  assert.ok(pngUrl && pngUrl.startsWith('data:image/png;base64,'));
});

test('Exact Fresnel, Beer-Lambert absorption, and two-interface slab refraction satisfy physical laws', () => {
  // Normal incidence on crown glass (n1=1.0, n2=1.52): R0 ≈ 0.04258
  const f0 = computeExactFresnel(1.0, 1.0, 1.52);
  const expectedR0 = Math.pow((1.0 - 1.52) / (1.0 + 1.52), 2);
  assert.ok(Math.abs(f0.R - expectedR0) < 1e-5, `R0 mismatch: ${f0.R} vs ${expectedR0}`);
  assert.ok(Math.abs(f0.R + f0.T - 1) < 1e-6, 'Energy conservation R + T = 1');
  assert.equal(f0.isTir, false);

  // Grazing angle reflects strongly
  const fGraze = computeExactFresnel(0.08, 1.0, 1.52);
  assert.ok(fGraze.R > 0.55 && fGraze.R > f0.R);

  // Total internal reflection when exiting glass (n1=1.52) into air (n2=1.0) past critical angle
  const fTir = computeExactFresnel(0.3, 1.52, 1.0, 1.0);
  assert.equal(fTir.isTir, true);
  assert.equal(fTir.R, 1);
  assert.equal(fTir.T, 0);

  // Beer-Lambert transmission: pure white transmits 100%; colored glass absorbs complementary channels more with thickness
  const tWhite = computeBeerLambertTransmission([1, 1, 1], 2.0, 0.8);
  assert.deepEqual(tWhite, [1, 1, 1]);
  const tThin = computeBeerLambertTransmission([0.2, 0.8, 1.0], 0.5, 0.6);
  const tThick = computeBeerLambertTransmission([0.2, 0.8, 1.0], 2.5, 0.6);
  assert.ok(tThick[0] < tThin[0] && tThick[0] < tThick[1] && tThick[2] === 1);

  // Two-interface slab refraction
  const noBend = traceTwoInterfaceSlabRefraction(0.4, 0.1, 2.0, 1.52, 1.52);
  assert.ok(Math.abs(noBend.dx) < 1e-5 && Math.abs(noBend.dy) < 1e-5);
  const thinSlab = traceTwoInterfaceSlabRefraction(0.45, 0.0, 1.0, 1.52, 1.0);
  const thickSlab = traceTwoInterfaceSlabRefraction(0.45, 0.0, 3.0, 1.52, 1.0);
  const diamondSlab = traceTwoInterfaceSlabRefraction(0.45, 0.0, 1.0, 2.42, 1.0);
  assert.ok(Math.abs(thickSlab.dx) > Math.abs(thinSlab.dx) * 2.5);
  assert.ok(Math.abs(diamondSlab.dx) > Math.abs(thinSlab.dx));
  assert.ok(thickSlab.pathLen > thinSlab.pathLen);
  const tirSlab = traceTwoInterfaceSlabRefraction(0.9, 0.0, 1.0, 1.0, 1.52, 1.0);
  assert.equal(tirSlab.isTir, true);
});

test('Multi-line chromatic dispersion clamps 3..256 lines, samples full visible spectrum, and emits 7 SVG passes', () => {
  assert.equal(normalizeLiquidGlassConfig({}).dispersionLines, 15);
  assert.equal(normalizeLiquidGlassConfig({ dispersionLines: 1 }).dispersionLines, 3);
  assert.equal(normalizeLiquidGlassConfig({ dispersionLines: 99 }).dispersionLines, 99);
  assert.equal(normalizeLiquidGlassConfig({ dispersionLines: 256 }).dispersionLines, 256);
  assert.equal(normalizeLiquidGlassConfig({ dispersionLines: 999 }).dispersionLines, 256);

  // Verify spectrum progression: red dominates at t=0.05, green at t=0.45, blue/violet at t=0.80..0.95
  const cRed = samplePhysicalSpectralLineRgb(0.05);
  const cGreen = samplePhysicalSpectralLineRgb(0.45);
  const cBlue = samplePhysicalSpectralLineRgb(0.76);
  const cViolet = samplePhysicalSpectralLineRgb(0.95);
  assert.ok(cRed.r > cRed.b && cRed.r > cRed.g);
  assert.ok(cGreen.g > cGreen.r && cGreen.g > cGreen.b);
  assert.ok(cBlue.b > cBlue.r && cBlue.b > cBlue.g);
  assert.ok(cViolet.b > cViolet.g && cViolet.r > 0.25);

  const obj = makeRectObj('g_multi_spec', 40, 40, 180, 120, {
    liquidGlass: normalizeLiquidGlassConfig({
      enabled: true,
      refraction: 28,
      ior: 1.62,
      dispersion: 0.9,
      dispersionLines: 20,
    }),
  });
  const doc = makeDocWithObjects([obj]);
  const localBox = { minX: 0, minY: 0, maxX: 180, maxY: 120, width: 180, height: 120 };
  const lensMapDataUrl = buildGlassLensNormalMapDataUrl(obj, doc, localBox);
  const spec = buildLiquidGlassFilterSpec(obj.liquidGlass, localBox, false, { lensMapDataUrl });
  const dispMaps = spec.primitives.filter((p) => p.tag === 'feDisplacementMap');
  const chromaIds = ['lg_disp_r_full', 'lg_disp_o_full', 'lg_disp_y_full', 'lg_disp_g_full', 'lg_disp_c_full', 'lg_disp_b_full', 'lg_disp_v_full'];
  const chromaMaps = chromaIds.map((id) => dispMaps.find((d) => d.attrs.result === id));
  assert.ok(chromaMaps.every(Boolean), `Expected all 7 refracted SVG chromatic lines (R/O/Y/G/C/B/V), found ${chromaMaps.filter(Boolean).length}`);

  const rS = dispMaps.find((d) => d.attrs.result === 'lg_disp_r_full').attrs.scale;
  const oS = dispMaps.find((d) => d.attrs.result === 'lg_disp_o_full').attrs.scale;
  const yS = dispMaps.find((d) => d.attrs.result === 'lg_disp_y_full').attrs.scale;
  const gS = dispMaps.find((d) => d.attrs.result === 'lg_disp_g_full').attrs.scale;
  const cS = dispMaps.find((d) => d.attrs.result === 'lg_disp_c_full').attrs.scale;
  const bS = dispMaps.find((d) => d.attrs.result === 'lg_disp_b_full').attrs.scale;
  const vS = dispMaps.find((d) => d.attrs.result === 'lg_disp_v_full').attrs.scale;
  assert.ok(rS < oS && oS < yS && yS < gS && gS < cS && cS < bS && bS < vS,
    `Expected monotonic spectral dispersion R<O<Y<G<C<B<V, got ${[rS, oS, yS, gS, cS, bS, vS].join(', ')}`);
});

test('Export and import saved Liquid Glass presets round-trips cleanly with validation', () => {
  const store = new Map();
  const prevStorage = globalThis.localStorage;
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(k, String(v)); },
    removeItem: (k) => { store.delete(k); },
  };
  try {
    const saved = saveCustomLiquidGlassPreset('Prisma 256', {
      ior: 1.72,
      dispersion: 1.4,
      dispersionLines: 256,
      tintColor: '#38BDF8',
    });
    assert.ok(saved && saved.id.startsWith('custom_'));

    const json = exportCustomLiquidGlassPresetsJson();
    const parsed = JSON.parse(json);
    assert.equal(parsed.format, 'illustra-liquid-glass-presets');
    assert.equal(parsed.presets.length, 1);
    assert.equal(parsed.presets[0].name, 'Prisma 256');
    assert.equal(parsed.presets[0].config.dispersionLines, 256);

    // Clear storage and re-import
    store.clear();
    assert.equal(loadCustomLiquidGlassPresets().length, 0);
    const imp = importCustomLiquidGlassPresets(json);
    assert.equal(imp.ok, true);
    assert.equal(imp.importedCount, 1);
    assert.equal(imp.updatedCount, 0);
    assert.equal(loadCustomLiquidGlassPresets()[0].config.dispersionLines, 256);

    // Re-importing same export updates in place without duplicating
    const reimp = importCustomLiquidGlassPresets(json);
    assert.equal(reimp.ok, true);
    assert.equal(reimp.importedCount, 0);
    assert.equal(reimp.updatedCount, 1);
    assert.equal(loadCustomLiquidGlassPresets().length, 1);

    // Invalid JSON rejected cleanly
    const bad = importCustomLiquidGlassPresets('{invalid');
    assert.equal(bad.ok, false);
    assert.ok(bad.error);
  } finally {
    globalThis.localStorage = prevStorage;
  }
});

test('Single edited Liquid Glass preset JSON exports and imports ALL parameters with 100% accuracy', () => {
  const store = new Map();
  const prevStorage = globalThis.localStorage;
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(k, String(v)); },
    removeItem: (k) => { store.delete(k); },
  };
  try {
    const edited = {
      enabled: true,
      presetId: 'prism',
      blur: 27,
      refraction: 63,
      ior: 2.34,
      iorIncident: 1.33,
      snellThetaDeg: 61,
      snellMode: 'hyperbolic',
      snellGainScale: 1.85,
      cauchyB: 0.042,
      fresnelPower: 7.5,
      tirStrength: 0.68,
      lightRefraction: 1.92,
      dispersion: 1.77,
      dispersionLines: 240,
      saturation: 2.15,
      brightness: 1.24,
      tintColor: '#0EA5E9',
      tintOpacity: 0.37,
      specularIntensity: 0.91,
      specularAngle: -127,
      innerGlow: 0.83,
      frostGrain: 0.14,
      pixelate: 12,
      pixelateOpacity: 0.72,
      edgeThickness: 3.6,
      edgeRefraction: 2.85,
      edgeColor: '#F472B6',
      edgeOpacity: 0.89,
      shadowOpacity: 0.44,
      shadowBlur: 33,
      shadowOffsetY: -12,
      keepObjectFill: true,
      temperature: 1450,
      heatZones: [
        { nx: 0.25, ny: 0.75, radiusNorm: 0.32, temp: 0 },
        { nx: 0.8, ny: 0.2, radiusNorm: 0.48, temp: 2200 },
      ],
      thickness: 2.75,
      bevel: 0.64,
      cornerRadius: 42,
      volume: 1.45,
      convexity: 0.88,
      concavity: 0.12,
      asymmetry: -0.75,
      curvature: 1.35,
      absorption: 0.29,
      distortion: 1.62,
      secondaryLightIntensity: 0.56,
      secondaryLightAngle: 144,
      fresnel: 1.48,
      innerShadowOpacity: 0.31,
      transparencyGradient: 0.77,
      rainbowEnabled: true,
      rainbowColorCount: 48,
      rainbowPreset: 'custom',
      rainbowPhase: 215,
      rainbowSaturation: 1.45,
      rainbowSpread: 2.65,
      rainbowCustomColors: ['#FF004C', '#FFD500', '#00E5FF', '#8B5CF6'],
      refractionMapProfile: 'ripple',
      refractionMapRes: 128,
      refractionMapStrength: 1.85,
    };

    const json = exportLiquidGlassConfigPresetJson('Meu Cristal Exacto', edited);
    const parsed = JSON.parse(json);
    assert.equal(parsed.format, 'illustra-liquid-glass-presets');
    assert.equal(parsed.version, 2);
    assert.equal(parsed.parameterCount, Object.keys(DEFAULT_LIQUID_GLASS_CONFIG).length);
    assert.equal(parsed.presets.length, 1);

    const imp = importCustomLiquidGlassPresets(json);
    assert.equal(imp.ok, true);
    assert.equal(imp.importedPresets.length, 1);
    const restored = imp.importedPresets[0].config;

    for (const key of Object.keys(DEFAULT_LIQUID_GLASS_CONFIG)) {
      if (key === 'presetId') continue; // custom preset receives safe custom_* ID
      assert.deepEqual(restored[key], edited[key], `Mismatch on Liquid Glass parameter "${key}"`);
    }
    // Verify 0 °C heatZone was preserved accurately (not defaulted to 20)
    assert.equal(restored.heatZones[0].temp, 0);
    // Verify applying custom preset keeps every parameter verbatim
    const applied = createLiquidGlassFromPreset(imp.importedPresets[0].id);
    assert.equal(applied.keepObjectFill, true);
    assert.equal(applied.dispersionLines, 240);
    assert.deepEqual(applied.rainbowCustomColors, edited.rainbowCustomColors);
  } finally {
    globalThis.localStorage = prevStorage;
  }
});

test('Project export helpers keep .illustra/.illayer/.ilpat extensions and safe MIME types', () => {
  assert.equal(inferMimeTypeFromFilename('Projeto.illustra'), 'application/octet-stream');
  assert.equal(inferMimeTypeFromFilename('Camada.illayer'), 'application/octet-stream');
  assert.equal(inferMimeTypeFromFilename('Padrao.ilpat'), 'application/octet-stream');
  assert.equal(inferMimeTypeFromFilename('preset.json'), 'application/json;charset=utf-8');
  assert.equal(inferMimeTypeFromFilename('arte.svg'), 'image/svg+xml;charset=utf-8');
  assert.equal(inferMimeTypeFromFilename('icone.xml'), 'application/xml;charset=utf-8');
  assert.equal(sanitizeDownloadFilename('Banner/v2: final .illustra'), 'Banner_v2_ final.illustra');
  assert.equal(sanitizeDownloadFilename('Meu Projeto.illustra'), 'Meu Projeto.illustra');
});




