import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';

import {
  buildRasterTileChunks,
  computeSafeExportDimensions,
  encodeRgbaProviderToPngBlobChunked,
  hasVisibleLiquidGlassInArtboard,
  patchSvgRootDimensions,
} from './pngExporter.js';
import { exportArtboardToSvg } from './svgExporter.js';
import { createLiquidGlassFromPreset } from '../geometry/liquidGlassEngine.js';

function parsePngChunks(buf) {
  assert.deepEqual(buf.subarray(0, 8), Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  const chunks = [];
  let offset = 8;
  while (offset + 8 <= buf.length) {
    const len = buf.readUInt32BE(offset);
    const type = buf.subarray(offset + 4, offset + 8).toString('ascii');
    const payload = buf.subarray(offset + 8, offset + 8 + len);
    chunks.push({ type, len, payload });
    if (type === 'IEND') break;
    offset += 12 + len;
  }
  return chunks;
}

test('patchSvgRootDimensions scales only root <svg> dimensions while keeping viewBox intact', () => {
  const raw = '<svg xmlns="http://www.w3.org/2000/svg" width="800px" height="600px" viewBox="0 0 800 600"><rect width="100" height="50"/></svg>';
  const patched = patchSvgRootDimensions(raw, 2400, 1800);
  assert.ok(patched.includes('width="2400"'));
  assert.ok(patched.includes('height="1800"'));
  assert.ok(patched.includes('viewBox="0 0 800 600"'));
  assert.ok(patched.includes('<rect width="100" height="50"/>'));
});

test('buildRasterTileChunks covers full area with non-overlapping tiles', () => {
  const tiles = buildRasterTileChunks(1100, 700, 512);
  assert.equal(tiles.length, 6);
  const coveredArea = tiles.reduce((acc, t) => acc + t.width * t.height, 0);
  assert.equal(coveredArea, 1100 * 700);
  assert.deepEqual(tiles[0], { x: 0, y: 0, width: 512, height: 512 });
  assert.deepEqual(tiles[5], { x: 1024, y: 512, width: 76, height: 188 });
});

test('encodeRgbaProviderToPngBlobChunked streams RGBA strips into valid compressed PNG bytes and supports abort', async () => {
  const w = 120;
  const h = 90;
  const progressEvents = [];
  const blob = await encodeRgbaProviderToPngBlobChunked(
    w,
    h,
    (yStart, rows) => {
      const strip = new Uint8Array(w * rows * 4);
      for (let r = 0; r < rows; r++) {
        const y = yStart + r;
        for (let x = 0; x < w; x++) {
          const i = (r * w + x) * 4;
          strip[i] = (x * 2) & 0xff;
          strip[i + 1] = (y * 2) & 0xff;
          strip[i + 2] = 200;
          strip[i + 3] = 255;
        }
      }
      return strip;
    },
    {
      stripRows: 25,
      onProgress: (ev) => progressEvents.push(ev.progress),
    }
  );

  assert.equal(blob.type, 'image/png');
  assert.ok(progressEvents.length >= 4);
  assert.equal(progressEvents[progressEvents.length - 1], 1);

  const buf = Buffer.from(await blob.arrayBuffer());
  const chunks = parsePngChunks(buf);
  assert.equal(chunks[0].type, 'IHDR');
  assert.equal(chunks[0].payload.readUInt32BE(0), w);
  assert.equal(chunks[0].payload.readUInt32BE(4), h);
  assert.equal(chunks[chunks.length - 1].type, 'IEND');

  const idatAll = Buffer.concat(chunks.filter((c) => c.type === 'IDAT').map((c) => c.payload));
  const raw = zlib.inflateSync(idatAll);
  const stride = 1 + w * 4;
  assert.equal(raw.length, stride * h);
  // Spot check pixel (37, 62)
  const pOff = 62 * stride + 1 + 37 * 4;
  assert.equal(raw[pOff], (37 * 2) & 0xff);
  assert.equal(raw[pOff + 1], (62 * 2) & 0xff);
  assert.equal(raw[pOff + 2], 200);
  assert.equal(raw[pOff + 3], 255);

  const ac = new AbortController();
  ac.abort();
  await assert.rejects(
    encodeRgbaProviderToPngBlobChunked(w, h, () => new Uint8Array(w * 4), { signal: ac.signal }),
    { name: 'AbortError' }
  );
});

test('computeSafeExportDimensions caps oversized dimensions while preserving aspect ratio', () => {
  assert.deepEqual(computeSafeExportDimensions(1600, 900, 2048), { width: 1600, height: 900, factor: 1 });
  const scaled = computeSafeExportDimensions(4000, 2000, 2048);
  assert.equal(scaled.width, 2048);
  assert.equal(scaled.height, 1024);
  assert.ok(Math.abs(scaled.factor - 2048 / 4000) < 1e-6);
});

function makeGlassTestDoc() {
  const artboard = { id: 'art_1', name: 'Main', x: 0, y: 0, width: 800, height: 600, background: '#111827' };
  const makeRect = (id, x, y, w, h, extra = {}) => ({
    id,
    kind: 'shape',
    shapeKind: 'rect',
    parentId: null,
    layerId: 'layer_1',
    artboardId: 'art_1',
    visible: true,
    opacity: 1,
    blendMode: 'normal',
    cornerRadius: 12,
    transform: { x, y, width: w, height: h, rotation: 0, scaleX: 1, scaleY: 1, pivotX: 0.5, pivotY: 0.5 },
    fill: { type: 'solid', color: '#38BDF8', opacity: 1 },
    stroke: { color: '#FFFFFF', width: 2, opacity: 0.8, enabled: true },
    effects: [],
    ...extra,
  });

  const bg = makeRect('bg', 0, 0, 800, 600, { stroke: { enabled: false } });
  const g1 = makeRect('g1', 60, 60, 220, 140, { liquidGlass: createLiquidGlassFromPreset('crystal') });
  const g2 = makeRect('g2', 120, 90, 220, 140, { liquidGlass: createLiquidGlassFromPreset('frost') });
  const noEdge = makeRect('g3', 420, 80, 120, 100, {
    liquidGlass: { ...createLiquidGlassFromPreset('crystal'), edgeThickness: 0, edgeOpacity: 0 },
    stroke: { enabled: false },
  });
  const top = makeRect('top', 20, 20, 90, 50, { stroke: { enabled: false } });

  const innerGlass = makeRect('ig1', 20, 20, 80, 60, {
    parentId: 'grp1',
    liquidGlass: createLiquidGlassFromPreset('crystal'),
  });
  const innerPlain = makeRect('ip1', 40, 40, 40, 30, { parentId: 'grp1', stroke: { enabled: false } });
  const grp = {
    id: 'grp1',
    kind: 'group',
    parentId: null,
    layerId: 'layer_1',
    artboardId: 'art_1',
    visible: true,
    opacity: 1,
    blendMode: 'normal',
    childIds: ['ip1', 'ig1'],
    transform: { x: 500, y: 200, width: 120, height: 100, rotation: 15, scaleX: 1, scaleY: 1, pivotX: 0.5, pivotY: 0.5 },
    effects: [],
  };

  return {
    artboard,
    doc: {
      activeArtboardId: 'art_1',
      artboards: [artboard],
      layers: [{
        id: 'layer_1',
        name: 'Main',
        artboardId: 'art_1',
        visible: true,
        opacity: 1,
        blendMode: 'normal',
        objectIds: ['bg', 'g1', 'g2', 'g3', 'grp1', 'top'],
        childLayerIds: [],
      }],
      objects: { bg, g1, g2, g3: noEdge, grp1: grp, ip1: innerPlain, ig1: innerGlass, top },
      symbols: {},
      variables: {},
    },
  };
}

test('hasVisibleLiquidGlassInArtboard accurately detects Liquid Glass presence', () => {
  const { doc, artboard } = makeGlassTestDoc();
  assert.equal(hasVisibleLiquidGlassInArtboard(doc, artboard), true);

  const plainDoc = {
    ...doc,
    layers: [{ ...doc.layers[0], objectIds: ['bg', 'top'] }],
    objects: { bg: doc.objects.bg, top: doc.objects.top },
  };
  assert.equal(hasVisibleLiquidGlassInArtboard(plainDoc, artboard), false);
});

test('exportArtboardToSvg emits linear lgflat_ proxies and supports hybrid layer splitting options', () => {
  const { doc, artboard } = makeGlassTestDoc();

  const fullSvg = exportArtboardToSvg(doc, artboard, { excludeGuides: true });
  assert.ok(fullSvg.includes('id="lgflat_g1"'), 'full SVG should register flat silhouette proxy for g1');
  assert.ok(fullSvg.includes('href="#lgflat_g1"'), 'overlapping g2 should reference non-recursive #lgflat_g1');
  assert.equal(fullSvg.includes('href="#g1"'), false, 'must not recursively reference filtered glass #g1');

  const bottomSvg = exportArtboardToSvg(doc, artboard, {
    onlyRootIds: new Set(['bg']),
    skipLighting: false,
  });
  assert.ok(bottomSvg.includes('id="bg"'));
  assert.equal(bottomSvg.includes('<filter'), false, 'bottom vector-only pass must have zero glass filters');

  const bordersSvg = exportArtboardToSvg(doc, artboard, {
    transparent: true,
    skipLighting: true,
    glassBorderOnly: true,
  });
  assert.equal(bordersSvg.includes('<filter'), false, 'border-only pass must emit zero <filter> nodes');
  assert.ok(bordersSvg.includes('id="g1_edge"'), 'border-only pass should emit crisp edge for g1');
  assert.ok(bordersSvg.includes('id="ig1_edge"'), 'border-only pass should recurse into mixed groups for glass edges');
  assert.ok(bordersSvg.includes('rotate(15'), 'border-only mixed group wrapper should preserve group rotation');
  assert.equal(bordersSvg.includes('id="ip1"'), false, 'border-only mixed group must exclude non-glass children');
  assert.equal(bordersSvg.includes('id="g3"'), false, 'glass without border/stroke must not fall through to solid shape');
  assert.equal(bordersSvg.includes('id="bg"'), false, 'border-only pass must exclude non-glass shapes');
  assert.equal(bordersSvg.includes('id="top"'), false, 'border-only pass must exclude top non-glass shapes');
});
