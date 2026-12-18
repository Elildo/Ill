import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildGlassLensNormalField,
  clearLiquidGlassCaches,
  computeGlassWorldMargin,
  createLiquidGlassFromPreset,
  getLiquidGlassCacheStats,
} from '../geometry/liquidGlassEngine.js';
import { resolveLiquidGlassBackend } from './liquidGlassRendererManager.js';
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
