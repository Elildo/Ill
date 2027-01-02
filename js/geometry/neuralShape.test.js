import assert from 'node:assert/strict';
import test from 'node:test';
import {
  FEATURE_COUNT,
  classifyContour,
  clearNeuralModelCache,
  collectDocumentContours,
  computeShapeSimilarity,
  ensureNeuralModel,
  extractShapeFeatures,
  findSimilarShapes,
  retrainNeuralModel,
  scanAllShapes,
} from './neuralShape.js';

function makeCircle(cx, cy, r, n = 64) {
  return Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2;
    return { x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) };
  });
}

function makeEllipse(cx, cy, rx, ry, rot = 0, n = 64) {
  const c = Math.cos(rot), s = Math.sin(rot);
  return Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2;
    const x = rx * Math.cos(a), y = ry * Math.sin(a);
    return { x: cx + x * c - y * s, y: cy + x * s + y * c };
  });
}

function makeRect(x, y, w, h, r = 0, rot = 0) {
  const cx = x + w / 2, cy = y + h / 2;
  const c = Math.cos(rot), s = Math.sin(rot);
  const tr = (pt) => {
    const dx = pt.x - cx, dy = pt.y - cy;
    return { x: cx + dx * c - dy * s, y: cy + dx * s + dy * c };
  };
  if (r <= 0) {
    return [
      tr({ x, y }),
      tr({ x: x + w, y }),
      tr({ x: x + w, y: y + h }),
      tr({ x, y: y + h }),
    ];
  }
  const rr = Math.min(r, w / 2, h / 2);
  const corners = [
    { cx: x + w - rr, cy: y + rr, a0: -Math.PI / 2, a1: 0 },
    { cx: x + w - rr, cy: y + h - rr, a0: 0, a1: Math.PI / 2 },
    { cx: x + rr, cy: y + h - rr, a0: Math.PI / 2, a1: Math.PI },
    { cx: x + rr, cy: y + rr, a0: Math.PI, a1: (Math.PI * 3) / 2 },
  ];
  const pts = [];
  for (const cn of corners) {
    for (let i = 0; i <= 8; i++) {
      const a = cn.a0 + ((cn.a1 - cn.a0) * i) / 8;
      pts.push(tr({ x: cn.cx + rr * Math.cos(a), y: cn.cy + rr * Math.sin(a) }));
    }
  }
  return pts;
}

function makePolygon(cx, cy, r, sides, rot = -Math.PI / 2) {
  return Array.from({ length: sides }, (_, i) => {
    const a = rot + (i / sides) * Math.PI * 2;
    return { x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) };
  });
}

function makeStar(cx, cy, outerR, innerR, points, rot = -Math.PI / 2) {
  return Array.from({ length: points * 2 }, (_, i) => {
    const a = rot + (i / (points * 2)) * Math.PI * 2;
    const r = i % 2 === 0 ? outerR : innerR;
    return { x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) };
  });
}

function makeLine(x1, y1, x2, y2, n = 64) {
  return Array.from({ length: n }, (_, i) => {
    const t = i / (n - 1);
    return { x: x1 + (x2 - x1) * t, y: y1 + (y2 - y1) * t };
  });
}

function makeSCurve(x0, y0, len, amp, n = 64) {
  const p0 = { x: x0, y: y0 };
  const p1 = { x: x0 + len * 0.33, y: y0 - amp };
  const p2 = { x: x0 + len * 0.66, y: y0 + amp };
  const p3 = { x: x0 + len, y: y0 };
  return Array.from({ length: n }, (_, i) => {
    const t = i / (n - 1);
    const mt = 1 - t;
    return {
      x: mt * mt * mt * p0.x + 3 * mt * mt * t * p1.x + 3 * mt * t * t * p2.x + t * t * t * p3.x,
      y: mt * mt * mt * p0.y + 3 * mt * mt * t * p1.y + 3 * mt * t * t * p2.y + t * t * t * p3.y,
    };
  });
}

test('neuralShape trains cleanly with zero NaN and validation accuracy > 95%', () => {
  clearNeuralModelCache();
  const model = ensureNeuralModel();
  assert.ok(model.meta.accuracy > 0.95, `expected val accuracy > 95%, got ${(model.meta.accuracy * 100).toFixed(1)}%`);
  assert.ok(Number.isFinite(model.meta.loss), 'loss must be finite');
  assert.equal(model.mean.length, FEATURE_COUNT);
  assert.equal(model.std.length, FEATURE_COUNT);
  for (let i = 0; i < FEATURE_COUNT; i++) {
    assert.ok(Number.isFinite(model.mean[i]) && Number.isFinite(model.std[i]));
  }
  assert.equal(model.meta.architecture, '22 → 28 → 18 → 10');
});

test('neuralShape extracts 22 finite invariant features', () => {
  const feats = extractShapeFeatures(makeCircle(10, 20, 50), true);
  assert.equal(feats.length, FEATURE_COUNT);
  for (let i = 0; i < feats.length; i++) {
    assert.ok(Number.isFinite(feats[i]), `feature[${i}] must be finite`);
  }
  assert.equal(feats[0], 1);
  assert.ok(feats[2] > 0.95, `circle circularity should be near 1, got ${feats[2]}`);
});

test('neuralShape classifies all real-world geometric shapes accurately', () => {
  const cases = [
    ['círculo', makeCircle(100, 100, 80), true, 'circle'],
    ['elipse', makeEllipse(100, 100, 120, 55, 0.4), true, 'ellipse'],
    ['quadrado exato', makeRect(0, 0, 100, 100, 0, 0), true, 'square'],
    ['quadrado arredondado', makeRect(0, 0, 100, 100, 18, 0.25), true, 'square'],
    ['retângulo largo', makeRect(0, 0, 200, 80, 0, 0.2), true, 'rect'],
    ['triângulo', makePolygon(0, 0, 90, 3), true, 'triangle'],
    ['losango', [{ x: 0, y: -55 }, { x: 110, y: 0 }, { x: 0, y: 55 }, { x: -110, y: 0 }], true, 'diamond'],
    ['pentágono', makePolygon(0, 0, 90, 5), true, 'polygon'],
    ['hexágono', makePolygon(0, 0, 90, 6), true, 'polygon'],
    ['estrela 4 pontas', makeStar(0, 0, 100, 40, 4), true, 'star'],
    ['estrela 5 pontas', makeStar(0, 0, 100, 45, 5), true, 'star'],
    ['linha reta', makeLine(0, 0, 180, 65), false, 'line'],
    ['curva S aberta', makeSCurve(0, 0, 200, 90), false, 'curve'],
  ];

  for (const [label, pts, closed, expected] of cases) {
    const res = classifyContour(pts, closed);
    assert.equal(
      res.classId,
      expected,
      `${label}: expected ${expected}, got ${res.classId} (${(res.confidence * 100).toFixed(1)}%) top4=${res.top4.map((t) => `${t.classId}:${(t.probability * 100).toFixed(0)}%`).join(',')}`
    );
  }
});

test('neuralShape similarity scores high for similar shapes and low for distinct shapes', () => {
  const cSmall = classifyContour(makeCircle(0, 0, 30), true);
  const cLarge = classifyContour(makeCircle(250, 180, 140), true);
  const sq0 = classifyContour(makeRect(0, 0, 100, 100, 0, 0), true);
  const sq45 = classifyContour(makeRect(150, 120, 140, 140, 0, Math.PI / 4), true);
  const star5 = classifyContour(makeStar(0, 0, 90, 40, 5), true);
  const line = classifyContour(makeLine(0, 0, 120, 10), false);

  const simCircles = computeShapeSimilarity(cSmall, cLarge);
  const simSquares = computeShapeSimilarity(sq0, sq45);
  const simCircleStar = computeShapeSimilarity(cSmall, star5);
  const simSquareLine = computeShapeSimilarity(sq0, line);

  assert.ok(simCircles >= 85, `similar circles should score >= 85%, got ${simCircles}%`);
  assert.ok(simSquares >= 85, `rotated squares should score >= 85%, got ${simSquares}%`);
  assert.ok(simCircleStar < 60, `circle vs star should score well below threshold, got ${simCircleStar}%`);
  assert.ok(simSquareLine < 40, `square vs line should score very low, got ${simSquareLine}%`);
});

test('collectDocumentContours traverses groups recursively and skips text', () => {
  const doc = {
    layers: [{ id: 'l1', visible: true, objectIds: ['grp1', 'txt1', 'c2'] }],
    objects: {
      grp1: {
        id: 'grp1',
        kind: 'group',
        visible: true,
        transform: { x: 100, y: 50, width: 200, height: 120, rotation: 0 },
        childIds: ['c1'],
      },
      c1: {
        id: 'c1',
        name: 'Círculo no grupo',
        kind: 'shape',
        shapeKind: 'circle',
        visible: true,
        transform: { x: 120, y: 60, width: 80, height: 80, rotation: 0 },
      },
      c2: {
        id: 'c2',
        name: 'Círculo solto',
        kind: 'shape',
        shapeKind: 'ellipse',
        visible: true,
        transform: { x: 300, y: 120, width: 60, height: 60, rotation: 0 },
      },
      txt1: {
        id: 'txt1',
        name: 'Texto',
        kind: 'text',
        visible: true,
        transform: { x: 0, y: 0, width: 100, height: 30, rotation: 0 },
      },
    },
  };

  const contours = collectDocumentContours(doc);
  assert.equal(contours.length, 2);
  const grouped = contours.find((c) => c.id === 'c1');
  assert.equal(grouped.parentGroupId, 'grp1');
  assert.ok(Math.abs(grouped.bounds.x - 120) < 1 && Math.abs(grouped.bounds.y - 60) < 1);

  const sim = findSimilarShapes(doc, 'c1', { minSimilarity: 72 });
  assert.equal(sim.matches.length, 1);
  assert.equal(sim.matches[0].id, 'c2');

  const scan = scanAllShapes(doc);
  assert.equal(scan.total, 2);
  assert.equal(scan.byClass.find((c) => c.id === 'circle').count, 2);

  const retrained = retrainNeuralModel({ seed: 987654, epochs: 50 });
  assert.ok(retrained.accuracy > 0.94);
});

test('neuralShape filters similar shapes and scans by selected artboard or all artboards', () => {
  const doc = {
    artboards: [
      { id: 'ab_1', name: 'Prancheta 1' },
      { id: 'ab_2', name: 'Prancheta 2' },
    ],
    layers: [
      { id: 'l1', artboardId: 'ab_1', visible: true, objectIds: ['c1', 'grp1'] },
      { id: 'l2', artboardId: 'ab_2', visible: true, objectIds: ['c3', 's1'] },
    ],
    objects: {
      c1: {
        id: 'c1',
        name: 'Círculo A1',
        kind: 'shape',
        shapeKind: 'circle',
        artboardId: 'ab_1',
        visible: true,
        transform: { x: 20, y: 20, width: 80, height: 80, rotation: 0 },
      },
      grp1: {
        id: 'grp1',
        kind: 'group',
        artboardId: 'ab_1',
        visible: true,
        transform: { x: 140, y: 20, width: 60, height: 60, rotation: 0 },
        childIds: ['c2'],
      },
      c2: {
        id: 'c2',
        name: 'Círculo Grupo A1',
        kind: 'shape',
        shapeKind: 'circle',
        visible: true,
        transform: { x: 140, y: 20, width: 60, height: 60, rotation: 0 },
      },
      c3: {
        id: 'c3',
        name: 'Círculo A2',
        kind: 'shape',
        shapeKind: 'circle',
        artboardId: 'ab_2',
        visible: true,
        transform: { x: 600, y: 20, width: 90, height: 90, rotation: 0 },
      },
      s1: {
        id: 's1',
        name: 'Estrela A2',
        kind: 'shape',
        shapeKind: 'star',
        artboardId: 'ab_2',
        visible: true,
        points: 5,
        innerRatio: 0.45,
        transform: { x: 750, y: 20, width: 90, height: 90, rotation: 0 },
      },
    },
  };

  // Contours scoped to ab_1 vs all
  const ab1Contours = collectDocumentContours(doc, { artboardId: 'ab_1' });
  assert.deepEqual(
    ab1Contours.map((c) => c.id).sort(),
    ['c1', 'c2']
  );
  assert.equal(ab1Contours.every((c) => c.artboardId === 'ab_1'), true);

  const allContours = collectDocumentContours(doc);
  assert.equal(allContours.length, 4);

  // Similar shapes only on ab_1
  const simAb1 = findSimilarShapes(doc, 'c1', { minSimilarity: 72, artboardId: 'ab_1' });
  assert.equal(simAb1.reference.id, 'c1');
  assert.deepEqual(
    simAb1.matches.map((m) => m.id),
    ['c2']
  );

  // Similar shapes across all artboards
  const simAll = findSimilarShapes(doc, 'c1', { minSimilarity: 72, artboardId: null });
  assert.deepEqual(
    simAll.matches.map((m) => m.id).sort(),
    ['c2', 'c3']
  );

  // Cross-artboard reference: c1 is on ab_1, active artboard filter is ab_2
  const simCross = findSimilarShapes(doc, 'c1', { minSimilarity: 72, artboardId: 'ab_2' });
  assert.equal(simCross.reference.id, 'c1');
  assert.deepEqual(
    simCross.matches.map((m) => m.id),
    ['c3']
  );

  // Scans scoped to ab_2 vs all
  const scanAb2 = scanAllShapes(doc, { artboardId: 'ab_2' });
  assert.equal(scanAb2.total, 2);
  const scanAll = scanAllShapes(doc, { artboardId: null });
  assert.equal(scanAll.total, 4);
});

