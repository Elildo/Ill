import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeRgbaBufferByChunks,
  computeIdentifySettings,
} from './colorIdentifyEngine.js';

function makeSolidBandsRgba(width, height, bands) {
  const buf = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const band = bands.find((b) => y >= b.y0 && y < b.y1) || bands[bands.length - 1];
      const idx = (y * width + x) * 4;
      buf[idx] = band.r;
      buf[idx + 1] = band.g;
      buf[idx + 2] = band.b;
      buf[idx + 3] = band.a ?? 255;
    }
  }
  return buf;
}

test('computeIdentifySettings scales resolution, stride, and threshold smoothly with precision', () => {
  const low = computeIdentifySettings(10);
  const mid = computeIdentifySettings(55);
  const high = computeIdentifySettings(95);

  assert.equal(low.tierLabel, 'Rápida');
  assert.equal(high.tierLabel, 'Ultra fina');
  assert.ok(high.maxSide > mid.maxSide && mid.maxSide > low.maxSide);
  assert.ok(high.threshold < mid.threshold && mid.threshold < low.threshold);
  assert.ok(high.pixelStep <= mid.pixelStep && mid.pixelStep <= low.pixelStep);
  assert.ok(high.bucketBits >= low.bucketBits);
});

test('analyzeRgbaBufferByChunks extracts dominant colors across multiple chunks with accurate shares', async () => {
  const width = 64;
  const height = 96;
  const rgba = makeSolidBandsRgba(width, height, [
    { y0: 0, y1: 64, r: 220, g: 40, b: 60, a: 255 },   // 2/3 red
    { y0: 64, y1: 88, r: 30, g: 120, b: 240, a: 255 }, // 1/4 blue
    { y0: 88, y1: 96, r: 20, g: 200, b: 90, a: 255 },  // 1/12 green
  ]);

  const progressEvents = [];
  const { colors, stats } = await analyzeRgbaBufferByChunks(rgba, width, height, {
    precision: 80,
    chunkRows: 16,
    maxColors: 6,
    onProgress: (ev) => progressEvents.push(ev),
  });

  assert.equal(colors.length, 3);
  assert.equal(stats.chunksProcessed, 6);
  assert.equal(stats.totalChunks, 6);
  assert.ok(colors[0].sharePct > 60 && colors[0].sharePct < 72, `expected red ~66.7%, got ${colors[0].sharePct}`);
  assert.ok(colors[1].sharePct > 20 && colors[1].sharePct < 30, `expected blue ~25%, got ${colors[1].sharePct}`);
  assert.ok(colors[2].sharePct > 5 && colors[2].sharePct < 12, `expected green ~8.3%, got ${colors[2].sharePct}`);
  assert.ok(progressEvents.some((e) => e.stage === 'chunks'));
  assert.ok(progressEvents.some((e) => e.stage === 'cluster'));
  assert.equal(progressEvents[progressEvents.length - 1].stage, 'done');
});

test('analyzeRgbaBufferByChunks precision splits subtle shades at high precision and merges at low precision', async () => {
  const width = 40;
  const height = 40;
  const rgba = makeSolidBandsRgba(width, height, [
    { y0: 0, y1: 20, r: 100, g: 120, b: 200, a: 255 },
    { y0: 20, y1: 40, r: 125, g: 135, b: 215, a: 255 },
  ]);

  const coarse = await analyzeRgbaBufferByChunks(rgba, width, height, { precision: 10, maxColors: 8 });
  const fine = await analyzeRgbaBufferByChunks(rgba, width, height, { precision: 95, maxColors: 8 });

  assert.equal(coarse.colors.length, 1);
  assert.equal(fine.colors.length, 2);
});

test('analyzeRgbaBufferByChunks ignores near-transparent pixels when enabled', async () => {
  const width = 32;
  const height = 32;
  const rgba = makeSolidBandsRgba(width, height, [
    { y0: 0, y1: 16, r: 255, g: 0, b: 0, a: 15 },    // near-transparent
    { y0: 16, y1: 32, r: 10, g: 20, b: 240, a: 255 }, // opaque blue
  ]);

  const filtered = await analyzeRgbaBufferByChunks(rgba, width, height, {
    precision: 85,
    ignoreNearTransparent: true,
    maxColors: 6,
  });
  const included = await analyzeRgbaBufferByChunks(rgba, width, height, {
    precision: 85,
    ignoreNearTransparent: false,
    maxColors: 6,
  });

  assert.equal(filtered.colors.length, 1);
  assert.ok(included.colors.length >= 2);
});

test('analyzeRgbaBufferByChunks respects AbortSignal immediately', async () => {
  const ctrl = new AbortController();
  ctrl.abort();
  const rgba = makeSolidBandsRgba(16, 16, [{ y0: 0, y1: 16, r: 255, g: 255, b: 255, a: 255 }]);

  await assert.rejects(
    () => analyzeRgbaBufferByChunks(rgba, 16, 16, { signal: ctrl.signal }),
    (err) => err?.name === 'AbortError'
  );
});
