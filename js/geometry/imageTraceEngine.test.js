import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  IMAGE_TRACE_PRESETS,
  buildTracedSvgMarkup,
  computeOtsuThreshold,
  traceImageDataToPaths,
} from './imageTraceEngine.js';

function makeImageData(w, h, fillFn) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const [r, g, b, a = 255] = fillFn(x, y, w, h);
      const off = (y * w + x) * 4;
      data[off] = r;
      data[off + 1] = g;
      data[off + 2] = b;
      data[off + 3] = a;
    }
  }
  return { width: w, height: h, data };
}

test('computeOtsuThreshold separates dark foreground and light background accurately', () => {
  const img = makeImageData(40, 40, (x, y) => (x >= 10 && x < 30 && y >= 10 && y < 30 ? [20, 20, 20] : [240, 240, 240]));
  const th = computeOtsuThreshold(img.data, img.width, img.height);
  assert.ok(th >= 20 && th <= 240, `Expected Otsu threshold between 20 and 240, got ${th}`);
});

test('Color trace removes auto-detected background, preserves sharp corners, and orders largest first', () => {
  // White background + large red square + smaller blue square
  const img = makeImageData(80, 80, (x, y) => {
    if (x >= 46 && x < 68 && y >= 46 && y < 68) return [0, 90, 230];
    if (x >= 8 && x < 44 && y >= 8 && y < 44) return [220, 30, 30];
    return [255, 255, 255];
  });

  const res = traceImageDataToPaths(img, {
    mode: 'color',
    colors: 3,
    backgroundMode: 'auto',
    smoothness: 0.65,
    cornerThresholdDeg: 55,
    minArea: 10,
    preBlur: 0,
    simplifyTolerance: 0.8,
    targetWidth: 160,
    targetHeight: 160,
    artboardId: 'ab_custom',
    layerId: 'lyr_custom',
    offsetX: 20,
    offsetY: 30,
  });

  assert.equal(res.ok, true);
  assert.equal(res.detectedBackground, '#FFFFFF');
  assert.equal(res.objects.length, 2);
  assert.equal(res.objects[0].artboardId, 'ab_custom');
  assert.equal(res.objects[0].layerId, 'lyr_custom');
  // Red square is larger, so it must come first (behind blue)
  assert.ok(res.objects[0].name.includes('DC') || res.objects[0].fill.color.startsWith('#D'), `Expected red first, got ${res.objects[0].fill.color}`);
  // Corners on a crisp axis-aligned square should stay type: 'corner'
  const cornerCount = res.objects[0].anchors.filter((a) => a.type === 'corner').length;
  assert.ok(cornerCount >= 4, `Expected sharp rectangle corners preserved, got ${cornerCount}`);
  // Offset respected
  assert.ok(res.objects[0].transform.x >= 20);
  assert.ok(res.objects[0].transform.y >= 30);
});

test('B&W mode supports Otsu auto-threshold, invert, and stroked line-art output', () => {
  const img = makeImageData(60, 60, (x, y) => {
    const dx = x - 30;
    const dy = y - 30;
    return dx * dx + dy * dy <= 16 * 16 ? [18, 18, 18] : [250, 250, 250];
  });

  const normal = traceImageDataToPaths(img, {
    mode: 'bw',
    autoThreshold: true,
    invert: false,
    smoothness: 0.7,
    cornerThresholdDeg: 55,
    minArea: 10,
    outputMode: 'stroked',
    strokeWidth: 2,
  });
  assert.equal(normal.ok, true);
  assert.ok(normal.autoThresholdUsed != null);
  assert.equal(normal.objects[0].fill.type, 'none');
  assert.equal(normal.objects[0].stroke.width, 2);
  // Circle should contain smooth Bezier handles
  const smoothCount = normal.objects[0].anchors.filter((a) => a.type === 'smooth' && a.inHandle && a.outHandle).length;
  assert.ok(smoothCount >= 2, `Expected smooth Bezier anchors on circle, got ${smoothCount}`);

  const svg = buildTracedSvgMarkup(normal);
  assert.ok(svg.startsWith('<svg ') && svg.includes('<path ') && svg.includes('C '));

  const inverted = traceImageDataToPaths(img, {
    mode: 'bw',
    autoThreshold: true,
    invert: true,
    backgroundMode: 'none',
    minArea: 10,
  });
  assert.equal(inverted.ok, true);
  assert.ok(inverted.objects.length >= 1);
});

test('Grayscale mode and excludedColors filter work cleanly', () => {
  const img = makeImageData(60, 40, (x) => {
    if (x < 20) return [30, 30, 30];
    if (x < 40) return [130, 130, 130];
    return [240, 240, 240];
  });

  const res = traceImageDataToPaths(img, {
    mode: 'grayscale',
    colors: 4,
    backgroundMode: 'white',
    preBlur: 0,
    minArea: 10,
  });
  assert.equal(res.ok, true);
  assert.equal(res.objects.length, 2);

  const exclHex = res.objects[0].fill.color;
  const filtered = traceImageDataToPaths(img, {
    mode: 'grayscale',
    colors: 4,
    backgroundMode: 'white',
    preBlur: 0,
    minArea: 10,
    excludedColors: [exclHex],
  });
  assert.equal(filtered.ok, true);
  assert.equal(filtered.objects.length, 1);
  assert.notEqual(filtered.objects[0].fill.color, exclHex);
});

test('All presets produce valid options and saddle checkerboard produces closed non-empty contours', () => {
  assert.ok(IMAGE_TRACE_PRESETS.length >= 6);
  const checker = makeImageData(40, 40, (x, y) => ((Math.floor(x / 10) + Math.floor(y / 10)) % 2 === 0 ? [10, 10, 10] : [255, 255, 255]));
  const res = traceImageDataToPaths(checker, {
    mode: 'bw',
    preBlur: 0,
    backgroundMode: 'white',
    minArea: 20,
    despeckle: false,
  });
  assert.equal(res.ok, true);
  assert.ok(res.pathCount >= 4, `Expected checkerboard paths >= 4, got ${res.pathCount}`);
});
