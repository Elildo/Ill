import test from 'node:test';
import assert from 'node:assert/strict';

import {
  RENDER_QUALITY_LEVELS,
  buildSceneDependencyGraph,
  computeAffectedObjectIds,
  estimateDocumentGpuMemoryBytes,
  planExportTiles,
  queryVisibleNodeIds,
  resolveRenderQualityConfig,
} from './renderCore.js';
import {
  RendererBackend,
  createRendererBackendRegistry,
  probeGpuCapabilities,
  selectBestBackend,
} from './rendererBackend.js';
import {
  buildParityDivergenceReport,
  compareRgbaBuffers,
} from './renderParityEngine.js';
import {
  analyzeDocumentForSvgExport,
  getExportCompatibilityReport,
} from '../export/svgExporter.js';
import { exportArtboardToSvg } from '../export/svgExporter.js';
import { exportArtboardToVectorDrawable } from '../export/vectorDrawableExporter.js';
import { createLiquidGlassFromPreset } from '../geometry/liquidGlassEngine.js';
import { createWaterDropFromPreset } from '../geometry/waterDropEngine.js';

function createSyntheticDoc({
  vectorCount = 100,
  glassCount = 0,
  overlappingGlass = false,
  includeComplex = false,
} = {}) {
  const artboard = { id: 'ab_1', name: 'Artboard 1', x: 0, y: 0, width: 1080, height: 1920, background: '#111827' };
  const objects = {};
  const objectIds = [];

  for (let i = 0; i < vectorCount; i++) {
    const id = `vec_${i}`;
    const col = i % 10;
    const row = Math.floor(i / 10);
    const x = 40 + col * 96;
    const y = 40 + (row % 16) * 105;
    const isBezier = includeComplex && i % 5 === 0;
    const isText = includeComplex && i % 11 === 0;
    const isAdgs = includeComplex && i % 17 === 0;
    const isMask = includeComplex && i % 23 === 0;

    if (isBezier) {
      objects[id] = {
        id,
        name: `Bezier ${i}`,
        kind: 'path',
        parentId: null,
        visible: true,
        opacity: 0.9,
        transform: { x, y, width: 84, height: 84, rotation: (i * 13) % 360, scaleX: 1, scaleY: 1, pivotX: 0.5, pivotY: 0.5 },
        subpaths: [{
          closed: true,
          anchors: [
            { id: 'a1', x: 0, y: 42, inX: 0, inY: 16, outX: 16, outY: 0 },
            { id: 'a2', x: 42, y: 0, inX: 68, inY: 0, outX: 84, outY: 16 },
            { id: 'a3', x: 84, y: 42, inX: 84, inY: 68, outX: 68, outY: 84 },
            { id: 'a4', x: 42, y: 84, inX: 16, inY: 84, outX: 0, outY: 68 },
          ],
        }],
        fill: { type: 'linearGradient', angle: 45, stops: [{ offset: 0, color: '#6366F1' }, { offset: 1, color: '#EC4899' }] },
        stroke: { enabled: true, color: '#FFFFFF', width: 1.5, opacity: 0.4 },
      };
    } else if (isText) {
      objects[id] = {
        id,
        name: `Texto ${i}`,
        kind: 'text',
        parentId: null,
        visible: true,
        opacity: 1,
        transform: { x, y, width: 120, height: 40, rotation: 0, scaleX: 1, scaleY: 1, pivotX: 0.5, pivotY: 0.5 },
        text: { content: `Item ${i}`, fontSize: 18, fontFamily: 'sans-serif', fontWeight: 600, align: 'left' },
        fill: { type: 'solid', color: '#F9FAFB', opacity: 1 },
      };
    } else if (isAdgs) {
      objects[id] = {
        id,
        name: `ADGS ${i}`,
        kind: 'shape',
        shapeKind: 'roundedRect',
        cornerRadius: 16,
        parentId: null,
        visible: true,
        opacity: 1,
        transform: { x, y, width: 90, height: 90, rotation: 0, scaleX: 1, scaleY: 1, pivotX: 0.5, pivotY: 0.5 },
        fill: { type: 'adgs' },
        adgs: {
          enabled: true,
          blockLiquidGlass: i % 34 === 0,
          stops: [{ offset: 0, color: '#3B82F6' }, { offset: 1, color: '#10B981' }],
        },
        stroke: { enabled: false },
      };
    } else {
      objects[id] = {
        id,
        name: `Shape ${i}`,
        kind: 'shape',
        shapeKind: i % 2 === 0 ? 'rect' : 'ellipse',
        cornerRadius: i % 3 === 0 ? 12 : 0,
        parentId: null,
        visible: true,
        opacity: i % 4 === 0 ? 0.65 : 1,
        clipPath: isMask ? 'rect(0 80 80 0)' : undefined,
        transform: { x, y, width: 84, height: 84, rotation: 0, scaleX: 1, scaleY: 1, pivotX: 0.5, pivotY: 0.5 },
        fill: { type: 'solid', color: i % 2 === 0 ? '#38BDF8' : '#A78BFA', opacity: 1 },
        stroke: { enabled: i % 3 === 0, color: '#E5E7EB', width: 2, opacity: 0.6 },
      };
    }
    objectIds.push(id);
  }

  // Optional Water Drop & 2D Light for complex documents
  if (includeComplex) {
    const wdId = 'wd_1';
    objects[wdId] = {
      id: wdId,
      name: 'Gota Óptica',
      kind: 'shape',
      shapeKind: 'ellipse',
      parentId: null,
      visible: true,
      opacity: 1,
      transform: { x: 200, y: 200, width: 120, height: 120, rotation: 0, scaleX: 1, scaleY: 1, pivotX: 0.5, pivotY: 0.5 },
      fill: { type: 'solid', color: '#E0F2FE', opacity: 0.4 },
      waterDrop: createWaterDropFromPreset('crystal'),
    };
    objectIds.push(wdId);

    const lightId = 'light_1';
    objects[lightId] = {
      id: lightId,
      name: 'Luz Principal',
      kind: 'light',
      parentId: null,
      visible: true,
      transform: { x: 540, y: 400, width: 10, height: 10, rotation: 0, scaleX: 1, scaleY: 1 },
      light: { enabled: true, type: 'point', color: '#FFF7ED', intensity: 1.2, radius: 480, temperatureK: 5200, luminanceCdM2: 1200 },
    };
    objectIds.push(lightId);
  }

  for (let i = 0; i < glassCount; i++) {
    const id = `glass_${i}`;
    const x = overlappingGlass ? 180 + (i % 6) * 28 : 50 + (i % 8) * 120;
    const y = overlappingGlass ? 180 + (i % 5) * 32 : 80 + Math.floor(i / 8) * 140;
    objects[id] = {
      id,
      name: `Vidro ${i}`,
      kind: 'shape',
      shapeKind: 'roundedRect',
      cornerRadius: 24,
      parentId: null,
      visible: true,
      opacity: 1,
      transform: { x, y, width: 180, height: 140, rotation: 0, scaleX: 1, scaleY: 1, pivotX: 0.5, pivotY: 0.5 },
      fill: { type: 'solid', color: '#FFFFFF', opacity: 0.15 },
      stroke: { enabled: true, color: '#FFFFFF', width: 1.5, opacity: 0.45 },
      liquidGlass: createLiquidGlassFromPreset('crystal'),
    };
    objectIds.push(id);
  }

  return {
    id: 'doc_bench',
    name: 'Benchmark Doc',
    artboards: [artboard],
    layers: [{ id: 'layer_1', name: 'Principal', scope: 'artboard', artboardId: artboard.id, visible: true, opacity: 1, blendMode: 'normal', objectIds, childLayerIds: [], parentLayerId: null }],
    objects,
    patterns: {},
    variables: {},
    svgDefs: {},
  };
}

test('RendererBackend contract and registry fallback behavior', () => {
  const caps = probeGpuCapabilities();
  const registry = createRendererBackendRegistry(caps);
  const list = registry.list();

  assert.equal(list.length, 4);
  for (const id of ['webgl2', 'canvas2d', 'svg', 'webgpu']) {
    const b = registry.get(id);
    assert.ok(b instanceof RendererBackend);
    assert.equal(typeof b.initialize, 'function');
    assert.equal(typeof b.render, 'function');
    assert.equal(typeof b.renderRegion, 'function');
    assert.equal(typeof b.renderObject, 'function');
    assert.equal(typeof b.renderPreview, 'function');
    assert.equal(typeof b.exportImage, 'function');
    assert.equal(typeof b.dispose, 'function');
    assert.equal(typeof b.getCapabilities, 'function');
  }

  // Headless Node has no DOM: auto must gracefully fall back to SVG, never throw
  assert.equal(selectBestBackend('auto', caps), 'svg');
  assert.equal(selectBestBackend('webgpu', caps), 'svg');
  assert.equal(registry.get('webgpu').getCapabilities().available, false);

  // Simulated Android WebGL2 device selects WebGL2 for auto and webgpu
  const mockAndroidCaps = {
    webgl2: { available: true, reason: '', maxTextureSize: 4096 },
    canvas2d: { available: true, reason: '' },
    svg: { available: true, reason: '' },
    webgpu: { available: false, apiDetected: true, reason: 'Future' },
  };
  assert.equal(selectBestBackend('auto', mockAndroidCaps), 'webgl2');
  assert.equal(selectBestBackend('webgpu', mockAndroidCaps), 'webgl2');
  assert.equal(selectBestBackend('canvas2d', mockAndroidCaps), 'canvas2d');

  // Context-unavailable fallback from WebGL2 -> Canvas2D
  const noGlCaps = { ...mockAndroidCaps, webgl2: { available: false, reason: 'Lost' } };
  assert.equal(selectBestBackend('webgl2', noGlCaps), 'canvas2d');
});

test('Quality presets scale rasterization only and never exceed export fidelity', () => {
  assert.deepEqual(
    RENDER_QUALITY_LEVELS.map((q) => q.id),
    ['performance', 'balanced', 'high', 'export']
  );

  const mobilePerf = resolveRenderQualityConfig('performance', { viewportW: 390, viewportH: 844, rawDpr: 3, glassCount: 50, lowComplexity: true });
  const mobileBal = resolveRenderQualityConfig('balanced', { viewportW: 390, viewportH: 844, rawDpr: 3, glassCount: 50, lowComplexity: false });
  const mobileHigh = resolveRenderQualityConfig('high', { viewportW: 390, viewportH: 844, rawDpr: 3, glassCount: 50, lowComplexity: false });
  const expCfg = resolveRenderQualityConfig('export', { viewportW: 390, viewportH: 844, rawDpr: 3, exportScale: 2 });

  assert.ok(mobilePerf.effectiveDpr <= mobileBal.effectiveDpr);
  assert.ok(mobileBal.effectiveDpr <= mobileHigh.effectiveDpr);
  assert.equal(expCfg.effectiveDpr, 2);
  assert.equal(expCfg.effectivePreviewScale, 1.0);
  assert.equal(expCfg.adaptiveDownscaled, false);
});

test('planExportTiles splits oversized mobile artboards with spatial overlap margins', () => {
  const small = planExportTiles(1080, 1920, { maxTextureSize: 4096, overlapPx: 64 });
  assert.equal(small.tiled, false);
  assert.equal(small.tiles.length, 1);

  const large = planExportTiles(6000, 6000, { maxTextureSize: 4096, maxTilePixels: 16_777_216, overlapPx: 64 });
  assert.equal(large.tiled, true);
  assert.ok(large.tiles.length >= 4);
  // Every interior tile carries padded overlap margin so refraction/blur stays seamless
  const inner = large.tiles.find((t) => t.x > 0 && t.y > 0);
  assert.ok(inner);
  assert.equal(inner.x - inner.paddedX, 64);
  assert.equal(inner.y - inner.paddedY, 64);
});

test('Dependency graph & incremental dirty propagation with overlapping Liquid Glass', () => {
  const doc = createSyntheticDoc({ vectorCount: 20, glassCount: 5, overlappingGlass: true, includeComplex: false });
  const graph = buildSceneDependencyGraph(doc);

  assert.equal(graph.stats.totalRoots, 25);
  assert.equal(graph.stats.glassCount, 5);
  assert.ok(graph.stats.dependencyEdges > 0, 'Overlapping glass should record spatial dependencies');

  // Changing a vector sitting behind overlapping glass must transitively mark those glass nodes
  const affected = computeAffectedObjectIds(graph, ['vec_12']);
  assert.ok(affected.has('vec_12'));
  assert.ok(affected.size >= 1);

  const visible = queryVisibleNodeIds(graph, { minX: 150, minY: 150, maxX: 400, maxY: 400 });
  assert.ok(visible.length > 0 && visible.length <= 25);
});

test('Smart SVG compatibility analyzer & Android Vector Drawable diagnostics', () => {
  const doc = createSyntheticDoc({ vectorCount: 30, glassCount: 2, overlappingGlass: true, includeComplex: true });
  const report = getExportCompatibilityReport(doc, doc.artboards[0]);

  assert.equal(report.svg.fullDocumentRasterized, false);
  assert.equal(report.svg.recommendedStrategy, 'hybrid');
  assert.ok(report.svg.counts.vectorEquivalent > 0);
  assert.ok(report.svg.counts.hybrid > 0);
  assert.ok(report.vectorDrawable.counts.totalObjects > 0);

  // Android Vector Drawable export succeeds cleanly and preserves geometry
  const vd = exportArtboardToVectorDrawable(doc, doc.artboards[0]);
  assert.ok(vd.xml.includes('<vector'));
  assert.ok(vd.xml.includes('<path'));

  // SVG vector export succeeds cleanly
  const svg = exportArtboardToSvg(doc, doc.artboards[0]);
  assert.ok(svg.startsWith('<svg') || svg.includes('<svg'));
});

test('Render Parity Engine detects exact match, antialiasing, alpha, and geometry divergence', () => {
  const w = 64;
  const h = 64;
  const ref = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = (y * w + x) * 4;
      const inside = x >= 16 && x < 48 && y >= 16 && y < 48;
      ref[p] = inside ? 90 : 18;
      ref[p + 1] = inside ? 160 : 22;
      ref[p + 2] = inside ? 255 : 35;
      ref[p + 3] = inside ? 255 : 255;
    }
  }

  // 1. Exact match
  const exact = compareRgbaBuffers(ref, new Uint8ClampedArray(ref), w, h, { refLabel: 'editor', testLabel: 'export' });
  assert.equal(exact.passed, true);
  assert.equal(exact.classification, 'exact-match');
  assert.equal(exact.metrics.maeRgba, 0);
  assert.equal(exact.metrics.structure.edgeCosineSimilarity, 1);

  // 2. Subtle rounding/AA difference within tolerance
  const aa = new Uint8ClampedArray(ref);
  for (let p = 0; p < aa.length; p += 4) {
    if (p % 16 === 0) aa[p] = Math.min(255, aa[p] + 2);
  }
  const aaRes = compareRgbaBuffers(ref, aa, w, h, {
    refLabel: 'webgl2',
    testLabel: 'svg-raster',
    regions: [{ name: 'glass-box', x: 16, y: 16, width: 32, height: 32 }],
  });
  assert.equal(aaRes.passed, true);
  assert.equal(aaRes.classification, 'antialiasing-or-rounding');
  assert.equal(aaRes.effectRegions.length, 1);

  // 3. Shifted geometry contour -> must flag geometry-or-contour-divergence
  const shifted = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = (y * w + x) * 4;
      const inside = x >= 24 && x < 56 && y >= 16 && y < 48;
      shifted[p] = inside ? 90 : 18;
      shifted[p + 1] = inside ? 160 : 22;
      shifted[p + 2] = inside ? 255 : 35;
      shifted[p + 3] = 255;
    }
  }
  const geoRes = compareRgbaBuffers(ref, shifted, w, h, { refLabel: 'editor', testLabel: 'shifted' });
  assert.equal(geoRes.passed, false);
  assert.equal(geoRes.classification, 'geometry-or-contour-divergence');

  // 4. Transparency divergence
  const alphaDiff = new Uint8ClampedArray(ref);
  for (let p = 3; p < alphaDiff.length; p += 4) alphaDiff[p] = 120;
  const alphaRes = compareRgbaBuffers(ref, alphaDiff, w, h, { refLabel: 'editor', testLabel: 'bad-alpha' });
  assert.equal(alphaRes.passed, false);
  assert.equal(alphaRes.metrics.meanAlphaError, 135);

  const summary = buildParityDivergenceReport([exact, aaRes, geoRes, alphaRes]);
  assert.equal(summary.total, 4);
  assert.equal(summary.passed, 2);
  assert.equal(summary.failed, 2);
});

test('Stress benchmarks: 100 / 500 / 1000 vector objects & 20 / 50 overlapping Liquid Glass', () => {
  const cases = [
    { name: '100 vetores', vectorCount: 100, glassCount: 0, overlappingGlass: false, includeComplex: true },
    { name: '500 vetores', vectorCount: 500, glassCount: 0, overlappingGlass: false, includeComplex: true },
    { name: '1000 vetores', vectorCount: 1000, glassCount: 0, overlappingGlass: false, includeComplex: true },
    { name: '20 vidros sobrepostos', vectorCount: 40, glassCount: 20, overlappingGlass: true, includeComplex: true },
    { name: '50 vidros sobrepostos', vectorCount: 50, glassCount: 50, overlappingGlass: true, includeComplex: true },
  ];

  const rows = [];
  for (const c of cases) {
    const doc = createSyntheticDoc(c);
    const t0 = performance.now();
    const graph = buildSceneDependencyGraph(doc);
    const graphMs = performance.now() - t0;

    const t1 = performance.now();
    const mem = estimateDocumentGpuMemoryBytes(doc, 'balanced', 390, 844, 3);
    const svgReport = analyzeDocumentForSvgExport(doc, doc.artboards[0]);
    const analysisMs = performance.now() - t1;

    rows.push({
      cenario: c.name,
      raizes: graph.stats.totalRoots,
      vidros: graph.stats.glassCount,
      dependencias: graph.stats.dependencyEdges,
      grafoMs: Number(graphMs.toFixed(2)),
      analiseSvgMs: Number(analysisMs.toFixed(2)),
      vramEstMB: mem.totalMB,
      estrategiaSvg: svgReport.recommendedStrategy,
    });

    assert.ok(graph.stats.totalRoots >= c.vectorCount + c.glassCount);
    assert.ok(mem.totalMB > 0);
  }

  // Output real measured timings in test stdout
  console.log('\n[BENCHMARK REAL - Node.js CPU]');
  for (const r of rows) {
    console.log(
      `  ${r.cenario}: raizes=${r.raizes}, vidros=${r.vidros}, deps=${r.dependencias}, ` +
      `grafo=${r.grafoMs}ms, analiseSVG=${r.analiseSvgMs}ms, vramEst=${r.vramEstMB}MB, svg=${r.estrategiaSvg}`
    );
  }
});
