import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeOddLoupeCellCount,
  createCompositeSampler,
  findTopObjectAtWorldPoint,
  hitTestObjectGeometry,
  inspectVectorObjectProperties,
  normalizeSampleKernel,
  sampleGradientAtLocalPoint,
  samplePatternAtLocalPoint,
  sampleRasterArea,
  sampleRasterPoint,
  sampleWorldFallback,
} from './eyedropperEngine.js';

function createBuffer(width, height, fillRgba = [0, 0, 0, 0]) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const idx = i * 4;
    data[idx] = fillRgba[0];
    data[idx + 1] = fillRgba[1];
    data[idx + 2] = fillRgba[2];
    data[idx + 3] = fillRgba[3];
  }
  return { data, width, height };
}

function setBufPx(buf, x, y, r, g, b, a = 255) {
  const idx = (y * buf.width + x) * 4;
  buf.data[idx] = r;
  buf.data[idx + 1] = g;
  buf.data[idx + 2] = b;
  buf.data[idx + 3] = a;
}

function makeDoc(objects = {}, layerOrder = null, artOverrides = {}) {
  const ids = layerOrder || Object.keys(objects);
  return {
    id: 'doc-test',
    updatedAt: 1,
    activeArtboardId: 'art-1',
    artboards: [
      {
        id: 'art-1',
        name: 'Prancheta 1',
        x: 0,
        y: 0,
        width: 400,
        height: 300,
        background: '#FFFFFF',
        ...artOverrides,
      },
    ],
    layers: [
      {
        id: 'layer-1',
        name: 'Camada 1',
        visible: true,
        objectIds: ids,
        childLayerIds: [],
      },
    ],
    objects,
    variables: {},
  };
}

function makeRect(id, { x = 10, y = 10, width = 100, height = 80, fillColor = '#FF0000', fillOpacity = 1, strokeColor = null, strokeWidth = 0, rotation = 0, opacity = 1, visible = true, name = id } = {}) {
  return {
    id,
    name,
    kind: 'shape',
    shapeKind: 'rect',
    artboardId: 'art-1',
    visible,
    opacity,
    transform: { x, y, width, height, rotation, scaleX: 1, scaleY: 1, skewX: 0, skewY: 0 },
    fill: fillColor ? { type: 'solid', color: fillColor, opacity: fillOpacity } : { type: 'none', color: '#000000', opacity: 0 },
    stroke: strokeColor && strokeWidth > 0
      ? { color: strokeColor, opacity: 1, width: strokeWidth }
      : { color: '#FFFFFF', opacity: 0, width: 0 },
  };
}

test('normalizeSampleKernel always produces odd integer >= 1', () => {
  assert.equal(normalizeSampleKernel(1), 1);
  assert.equal(normalizeSampleKernel(2), 1);
  assert.equal(normalizeSampleKernel(3), 3);
  assert.equal(normalizeSampleKernel(4), 3);
  assert.equal(normalizeSampleKernel(5), 5);
  assert.equal(normalizeSampleKernel(6), 5);
  assert.equal(normalizeSampleKernel(9), 9);
  assert.equal(normalizeSampleKernel(15), 15);
  assert.equal(normalizeSampleKernel(0), 5);
  assert.equal(normalizeSampleKernel(-4), 1);
  assert.equal(normalizeSampleKernel(NaN), 5);
  assert.equal(normalizeSampleKernel('8'), 7);
});

test('computeOddLoupeCellCount always returns odd count within bounds', () => {
  for (const zoom of [4, 8, 12, 16]) {
    for (const cssSize of [78, 114, 126]) {
      const n = computeOddLoupeCellCount(zoom, 25, cssSize);
      assert.equal(n % 2, 1, `expected odd count for zoom=${zoom} cssSize=${cssSize}, got ${n}`);
      assert.ok(n >= 5 && n <= 25);
    }
  }
});

test('sampleRasterPoint handles pixel, visible compositing, transparent fallback, and alpha hex', () => {
  const buf = createBuffer(10, 10, [0, 0, 0, 0]);
  setBufPx(buf, 2, 3, 255, 0, 0, 255); // opaque red
  setBufPx(buf, 4, 3, 255, 0, 0, 128); // ~50% translucent red

  // Transparent pixel falls back to artboard background
  const empty = sampleRasterPoint(buf, {
    width: 10,
    height: 10,
    artBgRgba: { r: 240, g: 245, b: 250, a: 1 },
    artName: 'Base',
    worldPt: { x: 0.2, y: 0.2 },
    mode: 'visible',
  });
  assert.deepEqual(empty.rgba, { r: 240, g: 245, b: 250, a: 1 });
  assert.equal(empty.hex, '#F0F5FA');
  assert.equal(empty.sourceLabel, 'Base');

  // Opaque pixel
  const solid = sampleRasterPoint(buf, {
    width: 10,
    height: 10,
    worldPt: { x: 2.5, y: 3.5 },
    mode: 'pixel',
  });
  assert.deepEqual(solid.rgba, { r: 255, g: 0, b: 0, a: 1 });
  assert.equal(solid.hex, '#FF0000');

  // Translucent pixel in visible mode without preserveAlpha composites over white
  const visible = sampleRasterPoint(buf, {
    width: 10,
    height: 10,
    artBgRgba: { r: 255, g: 255, b: 255, a: 1 },
    worldPt: { x: 4.5, y: 3.5 },
    mode: 'visible',
    preserveAlpha: false,
  });
  assert.equal(visible.rgba.r, 255);
  assert.equal(visible.rgba.a, 1);
  assert.ok(visible.rgba.g >= 126 && visible.rgba.g <= 129);
  assert.equal(visible.hex.length, 7);

  // Translucent pixel with preserveAlpha keeps alpha and formats 8-digit HEX
  const preserved = sampleRasterPoint(buf, {
    width: 10,
    height: 10,
    worldPt: { x: 4.5, y: 3.5 },
    mode: 'visible',
    preserveAlpha: true,
  });
  assert.ok(preserved.rgba.a > 0.49 && preserved.rgba.a < 0.51);
  assert.equal(preserved.hex.length, 9);
  assert.equal(preserved.hex.slice(0, 7), '#FF0000');

  // Out of bounds returns null
  assert.equal(sampleRasterPoint(buf, { width: 10, height: 10, worldPt: { x: 10.5, y: 3 } }), null);
  assert.equal(sampleRasterPoint(buf, { width: 10, height: 10, worldPt: { x: -0.1, y: 3 } }), null);
});

test('sampleRasterPoint average mode normalizes even kernels to match reticle footprint and handles edges', () => {
  const buf = createBuffer(7, 7, [255, 255, 255, 255]);
  // Paint a 3x3 red block centered at (3,3) and a blue ring at radius 2
  for (let y = 1; y <= 5; y++) {
    for (let x = 1; x <= 5; x++) {
      const dist = Math.max(Math.abs(x - 3), Math.abs(y - 3));
      if (dist <= 1) setBufPx(buf, x, y, 255, 0, 0, 255);
      else setBufPx(buf, x, y, 0, 0, 255, 255);
    }
  }

  // Even sampleSize=4 must normalize to 3x3 (strictly red center block, zero blue!)
  const avgEven = sampleRasterPoint(buf, {
    width: 7,
    height: 7,
    worldPt: { x: 3.5, y: 3.5 },
    mode: 'average',
    sampleSize: 4,
  });
  assert.equal(avgEven.sampleSize, 3);
  assert.equal(avgEven.sourceLabel, 'Média 3×3');
  assert.deepEqual(avgEven.rgba, { r: 255, g: 0, b: 0, a: 1 });

  // 5x5 averages 9 red + 16 blue pixels
  const avg5 = sampleRasterPoint(buf, {
    width: 7,
    height: 7,
    worldPt: { x: 3.5, y: 3.5 },
    mode: 'average',
    sampleSize: 5,
  });
  assert.equal(avg5.sampleSize, 5);
  assert.equal(avg5.rgba.r, Math.round((9 * 255) / 25));
  assert.equal(avg5.rgba.b, Math.round((16 * 255) / 25));

  // Corner edge clamping does not crash or skew alpha
  const corner = sampleRasterPoint(buf, {
    width: 7,
    height: 7,
    worldPt: { x: 0.5, y: 0.5 },
    mode: 'average',
    sampleSize: 5,
  });
  assert.ok(corner && corner.rgba.a === 1);
});

test('sampleRasterPoint respects non-zero artboard origin and non-uniform scale', () => {
  const buf = createBuffer(20, 10, [0, 0, 0, 255]);
  setBufPx(buf, 10, 5, 16, 185, 129, 255); // world x=[105,106)? With scaleX=2, artX=100 -> px 10 is [105,105.5)

  const res = sampleRasterPoint(buf, {
    width: 20,
    height: 10,
    artX: 100,
    artY: 50,
    scaleX: 2,
    scaleY: 1,
    worldPt: { x: 105.25, y: 55.5 },
    mode: 'pixel',
  });
  assert.deepEqual(res.pixelCoords, { x: 10, y: 5 });
  assert.deepEqual(res.rgba, { r: 16, g: 185, b: 129, a: 1 });
  assert.ok(Math.abs(res.centerWorld.x - 105.25) < 0.001);
  assert.ok(Math.abs(res.centerWorld.y - 55.5) < 0.001);
});

test('sampleRasterArea composites transparent SVG raster pixels over artboard background', () => {
  const buf = createBuffer(10, 10, [0, 0, 0, 0]);

  // Completely empty transparent buffer over white artboard => white (NOT transparent black!)
  const emptyArea = sampleRasterArea(buf, {
    width: 10,
    height: 10,
    artBgRgba: { r: 255, g: 255, b: 255, a: 1 },
    worldRect: { x1: 0, y1: 0, x2: 9, y2: 9 },
  });
  assert.deepEqual(emptyArea.rgba, { r: 255, g: 255, b: 255, a: 1 });
  assert.equal(emptyArea.hex, '#FFFFFF');
  assert.deepEqual(emptyArea.worldPt, { x: 4.5, y: 4.5 });

  // Left half opaque red, right half empty transparent => composite average = pink, alpha = 1
  for (let y = 0; y < 10; y++) {
    for (let x = 0; x < 5; x++) {
      setBufPx(buf, x, y, 255, 0, 0, 255);
    }
  }
  const halfArea = sampleRasterArea(buf, {
    width: 10,
    height: 10,
    artBgRgba: { r: 255, g: 255, b: 255, a: 1 },
    // Reversed corners (x1 > x2, y1 > y2) must also work
    worldRect: { x1: 9.5, y1: 9.5, x2: 0, y2: 0 },
  });
  assert.equal(halfArea.rgba.r, 255);
  assert.ok(halfArea.rgba.g >= 127 && halfArea.rgba.g <= 128);
  assert.ok(halfArea.rgba.b >= 127 && halfArea.rgba.b <= 128);
  assert.equal(halfArea.rgba.a, 1);
  assert.ok(halfArea.palette.length >= 2);
  // Palette must not contain transparent black #000000
  assert.equal(halfArea.palette.some((c) => c.hex === '#000000'), false);

  // Completely outside buffer returns null
  assert.equal(
    sampleRasterArea(buf, {
      width: 10,
      height: 10,
      worldRect: { x1: 50, y1: 50, x2: 60, y2: 60 },
    }),
    null
  );
});

test('sampleGradientAtLocalPoint interpolates linear and radial stops accurately', () => {
  const linear = {
    type: 'linear',
    gradientAngle: 0,
    gradientStops: [
      { offset: 0, color: '#000000', opacity: 1 },
      { offset: 1, color: '#FFFFFF', opacity: 1 },
    ],
  };
  assert.deepEqual(sampleGradientAtLocalPoint(linear, { x: 0, y: 50 }, 100, 100), { r: 0, g: 0, b: 0, a: 1 });
  assert.deepEqual(sampleGradientAtLocalPoint(linear, { x: 100, y: 50 }, 100, 100), { r: 255, g: 255, b: 255, a: 1 });
  const mid = sampleGradientAtLocalPoint(linear, { x: 50, y: 50 }, 100, 100);
  assert.ok(mid.r >= 127 && mid.r <= 128);

  const radial = {
    type: 'radial',
    gradientStops: [
      { offset: 0, color: '#FF0000', opacity: 1 },
      { offset: 1, color: '#0000FF', opacity: 1 },
    ],
  };
  assert.deepEqual(sampleGradientAtLocalPoint(radial, { x: 50, y: 50 }, 100, 100), { r: 255, g: 0, b: 0, a: 1 });
  assert.deepEqual(sampleGradientAtLocalPoint(radial, { x: 100, y: 50 }, 100, 100), { r: 0, g: 0, b: 255, a: 1 });
});

test('samplePatternAtLocalPoint returns deterministic fg/bg tokens', () => {
  const stripes = samplePatternAtLocalPoint({ patternType: 'stripes', patternScale: 20 }, { x: 0, y: 0 });
  assert.ok(stripes === 'patternColor' || stripes === 'patternBg');
  const dotsCenter = samplePatternAtLocalPoint({ patternType: 'dots', patternScale: 16 }, { x: 8, y: 8 });
  assert.ok(dotsCenter === 'patternColor' || dotsCenter === 'patternBg');
  const grid = samplePatternAtLocalPoint({ patternType: 'grid', patternScale: 16 }, { x: 0, y: 0 });
  assert.equal(grid, 'patternColor');
});

test('hitTestObjectGeometry accurately distinguishes fill, stroke, rotation, and visibility', () => {
  const rect = makeRect('r1', { x: 100, y: 100, width: 100, height: 60, fillColor: '#10B981', strokeColor: '#000000', strokeWidth: 8 });

  const inside = hitTestObjectGeometry(rect, { x: 150, y: 130 });
  assert.equal(inside.hit, true);
  assert.equal(inside.onFill, true);
  assert.equal(inside.onStroke, false);

  const edge = hitTestObjectGeometry(rect, { x: 100, y: 130 });
  assert.equal(edge.hit, true);
  assert.equal(edge.onStroke, true);

  const outside = hitTestObjectGeometry(rect, { x: 50, y: 50 });
  assert.equal(outside.hit, false);

  const hidden = makeRect('r2', { visible: false });
  assert.equal(hitTestObjectGeometry(hidden, { x: 50, y: 50 }).hit, false);

  const line = {
    id: 'l1',
    kind: 'shape',
    shapeKind: 'line',
    visible: true,
    transform: { x: 0, y: 0, width: 100, height: 0, rotation: 0, scaleX: 1, scaleY: 1 },
    fill: { type: 'none' },
    stroke: { color: '#FFFFFF', width: 6, opacity: 1 },
  };
  assert.equal(hitTestObjectGeometry(line, { x: 50, y: 2 }).onStroke, true);
  assert.equal(hitTestObjectGeometry(line, { x: 50, y: 20 }).hit, false);
});

test('inspectVectorObjectProperties extracts fill, stroke, gradient, and respects hitTargetHint', () => {
  const rect = makeRect('r1', {
    x: 10,
    y: 10,
    width: 100,
    height: 100,
    fillColor: '#22C55E',
    strokeColor: '#3B82F6',
    strokeWidth: 6,
    opacity: 0.5,
  });
  const doc = makeDoc({ r1: rect });

  const fillInfo = inspectVectorObjectProperties(rect, { x: 60, y: 60 }, { doc });
  assert.equal(fillInfo.properties.length, 2);
  assert.equal(fillInfo.primaryProp.propKind, 'fill');
  assert.deepEqual(fillInfo.fillProp.rgba, { r: 34, g: 197, b: 94, a: 0.5 });
  assert.deepEqual(fillInfo.strokeProp.rgba, { r: 59, g: 130, b: 246, a: 0.5 });

  const strokeInfo = inspectVectorObjectProperties(rect, { x: 10, y: 60 }, { doc, hitTargetHint: 'stroke' });
  assert.equal(strokeInfo.primaryProp.propKind, 'stroke');
  assert.deepEqual(strokeInfo.primaryProp.rgba, { r: 59, g: 130, b: 246, a: 0.5 });
});

test('sampleWorldFallback composites translucent stacked objects bottom-to-top and honors hidden layers', () => {
  const bottom = makeRect('b', { x: 0, y: 0, width: 100, height: 100, fillColor: '#0000FF', fillOpacity: 1 });
  const top = makeRect('t', { x: 0, y: 0, width: 100, height: 100, fillColor: '#FF0000', fillOpacity: 0.5 });
  const doc = makeDoc({ b: bottom, t: top }, ['b', 't']);

  const comp = sampleWorldFallback(doc, { x: 50, y: 50 }, { preserveAlpha: false });
  assert.ok(comp.r >= 127 && comp.r <= 128);
  assert.equal(comp.g, 0);
  assert.ok(comp.b >= 127 && comp.b <= 128);
  assert.equal(comp.a, 1);

  const emptyArt = sampleWorldFallback(doc, { x: 350, y: 250 });
  assert.deepEqual({ r: emptyArt.r, g: emptyArt.g, b: emptyArt.b, a: emptyArt.a }, { r: 255, g: 255, b: 255, a: 1 });

  // Hidden top object falls through to bottom
  doc.objects.t.visible = false;
  const under = sampleWorldFallback(doc, { x: 50, y: 50 });
  assert.deepEqual({ r: under.r, g: under.g, b: under.b, a: under.a }, { r: 0, g: 0, b: 255, a: 1 });

  // findTopObjectAtWorldPoint ignores hidden object
  assert.equal(findTopObjectAtWorldPoint(doc, { x: 50, y: 50 })?.id, 'b');
});

test('createCompositeSampler headless fallback returns consistent hex, coords, and area center', () => {
  const rect = makeRect('r1', { x: 20, y: 20, width: 80, height: 80, fillColor: '#8B5CF6', fillOpacity: 0.5 });
  const doc = makeDoc({ r1: rect });
  const sampler = createCompositeSampler();

  const ptRes = sampler.sampleCanvasPoint(doc, { x: 60, y: 60 }, { mode: 'visible', preserveAlpha: true });
  assert.equal(ptRes.hex, '#8B5CF680');
  assert.equal(ptRes.rgba.a, 0.5);

  const areaRes = sampler.sampleCanvasArea(doc, { x1: 20, y1: 20, x2: 100, y2: 100 });
  assert.deepEqual(areaRes.worldPt, { x: 60, y: 60 });
  assert.ok(areaRes.palette.length >= 1);
});
