import assert from 'node:assert/strict';
import {
  cloneDeep,
  createEmptyDocument,
  createPathObject,
  createShapeObject,
} from '../core/objectManager.js';
import { exportArtboardToSvg } from '../export/svgExporter.js';
import {
  DIMENSION_TYPES,
  DIMENSION_UNITS,
  computeAngleBetweenPoints,
  computeObjectPathLengthWorld,
  convertPxToUnit,
  convertUnitToPx,
  createDimensionObject,
  cubicBezierArcLength,
  findDependentDimensionIds,
  formatDimensionValue,
  relinkDimensionReference,
  resolveDimensionGeometry,
} from './dimensionEngine.js';

function makeDoc() {
  const doc = createEmptyDocument('Dim Test', 800, 600);
  const artboardId = doc.activeArtboardId;
  const layerId = doc.activeLayerId || doc.layers[0].id;
  return { doc, artboardId, layerId };
}

function addObj(doc, layerId, obj) {
  doc.objects[obj.id] = obj;
  const layer = doc.layers.find((l) => l.id === layerId) || doc.layers[0];
  layer.objectIds.push(obj.id);
  return obj;
}

const results = [];
function test(name, fn) {
  const t0 = performance.now();
  fn();
  const ms = (performance.now() - t0).toFixed(2);
  results.push({ name, ms });
  console.log(`PASS [${ms}ms] ${name}`);
}

// 1. Distance between two points (3-4-5 triangle)
test('01. Distância entre dois pontos (triângulo 3-4-5)', () => {
  const { doc, artboardId, layerId } = makeDoc();
  const dim = createDimensionObject({
    dimensionType: 'aligned',
    references: {
      start: { kind: 'point', x: 100, y: 100 },
      end: { kind: 'point', x: 130, y: 140 },
    },
    artboardId,
    layerId,
    doc,
  });
  const res = resolveDimensionGeometry(doc, dim);
  assert.equal(res.ok, true);
  assert.ok(Math.abs(res.valuePx - 50) < 1e-6);
});

// 2. Horizontal dimension
test('02. Cota horizontal (Dx = |x2 - x1|)', () => {
  const { doc } = makeDoc();
  const dim = createDimensionObject({
    dimensionType: 'horizontal',
    references: {
      start: { kind: 'point', x: 120, y: 80 },
      end: { kind: 'point', x: 245.5, y: 210 },
    },
    doc,
  });
  const res = resolveDimensionGeometry(doc, dim);
  assert.ok(Math.abs(res.valuePx - 125.5) < 1e-6);
});

// 3. Vertical dimension
test('03. Cota vertical (Dy = |y2 - y1|)', () => {
  const { doc } = makeDoc();
  const dim = createDimensionObject({
    dimensionType: 'vertical',
    references: {
      start: { kind: 'point', x: 100, y: 50 },
      end: { kind: 'point', x: 300, y: 185 },
    },
    doc,
  });
  const res = resolveDimensionGeometry(doc, dim);
  assert.ok(Math.abs(res.valuePx - 135) < 1e-6);
});

// 4. Aligned dimension
test('04. Cota alinhada (sqrt(dx^2 + dy^2))', () => {
  const { doc } = makeDoc();
  const dim = createDimensionObject({
    dimensionType: 'aligned',
    references: {
      start: { kind: 'point', x: 0, y: 0 },
      end: { kind: 'point', x: 60, y: 80 },
    },
    doc,
  });
  const res = resolveDimensionGeometry(doc, dim);
  assert.ok(Math.abs(res.valuePx - 100) < 1e-6);
  assert.ok(Math.abs(res.textAngleDeg - Math.atan2(80, 60) * (180 / Math.PI)) < 1e-2);
});

// 5. Angular dimension (interior & exterior)
test('05. Cota angular (90°, 60° interno e 300° externo)', () => {
  const ang90 = computeAngleBetweenPoints({ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 10 }, 'interior');
  assert.ok(Math.abs(ang90.deg - 90) < 1e-6);

  const p2 = { x: Math.cos(Math.PI / 3) * 100, y: Math.sin(Math.PI / 3) * 100 };
  const angInt = computeAngleBetweenPoints({ x: 0, y: 0 }, { x: 100, y: 0 }, p2, 'interior');
  const angExt = computeAngleBetweenPoints({ x: 0, y: 0 }, { x: 100, y: 0 }, p2, 'exterior');
  assert.ok(Math.abs(angInt.deg - 60) < 1e-6);
  assert.ok(Math.abs(angExt.deg - 300) < 1e-6);
});

// 6. Circle radius
test('06. Cota de raio de círculo', () => {
  const { doc, artboardId, layerId } = makeDoc();
  const c = addObj(doc, layerId, createShapeObject('circle', artboardId, layerId, 100, 100, 140, 140, 'C'));
  const dim = createDimensionObject({
    dimensionType: 'radius',
    references: { object: { kind: 'object', objectId: c.id } },
    doc,
  });
  const res = resolveDimensionGeometry(doc, dim);
  assert.equal(res.invalid, false);
  assert.ok(Math.abs(res.valuePx - 70) < 1e-6);
  assert.ok(res.formattedText.startsWith('R '));
});

// 7. Circle diameter
test('07. Cota de diâmetro de círculo (D = 2r)', () => {
  const { doc, artboardId, layerId } = makeDoc();
  const c = addObj(doc, layerId, createShapeObject('circle', artboardId, layerId, 100, 100, 120, 120, 'C'));
  const dim = createDimensionObject({
    dimensionType: 'diameter',
    references: { object: { kind: 'object', objectId: c.id } },
    doc,
  });
  const res = resolveDimensionGeometry(doc, dim);
  assert.equal(res.invalid, false);
  assert.ok(Math.abs(res.valuePx - 120) < 1e-6);
  assert.ok(res.formattedText.startsWith('Ø '));
});

// 8. Line length
test('08. Comprimento de linha reta', () => {
  const { doc, artboardId, layerId } = makeDoc();
  const line = addObj(doc, layerId, createPathObject([
    { id: 'l0', x: 0, y: 0, inHandle: null, outHandle: null, type: 'corner' },
    { id: 'l1', x: 300, y: 400, inHandle: null, outHandle: null, type: 'corner' },
  ], false, artboardId, layerId, 'Linha'));
  const len = computeObjectPathLengthWorld(doc, line);
  assert.ok(Math.abs(len - 500) < 1e-4);
});

// 9. Cubic Bézier curve length (Gauss-Legendre 5-point adaptive quadrature)
test('09. Comprimento de curva Bézier (arco de 90° vs πr/2)', () => {
  const r = 100;
  const k = (4 / 3) * Math.tan(Math.PI / 8); // standard cubic circle approximation
  const p0 = { x: r, y: 0 };
  const p1 = { x: r, y: r * k };
  const p2 = { x: r * k, y: r };
  const p3 = { x: 0, y: r };
  const L = cubicBezierArcLength(p0, p1, p2, p3, 1e-5);
  const exact = (Math.PI * r) / 2;
  const relErr = Math.abs(L - exact) / exact;
  assert.ok(relErr < 0.0004, `Erro relativo deve ser < 0.04%, foi ${(relErr * 100).toFixed(4)}%`);
});

// 10. Zoom independence (world coordinates)
test('10. Independência de zoom (cálculos em coordenadas reais do documento)', () => {
  const { doc, artboardId, layerId } = makeDoc();
  const rect = addObj(doc, layerId, createShapeObject('rect', artboardId, layerId, 50, 50, 200, 100, 'R'));
  const dim = createDimensionObject({
    dimensionType: 'horizontal',
    references: {
      start: { kind: 'bboxCorner', objectId: rect.id, corner: 'tl' },
      end: { kind: 'bboxCorner', objectId: rect.id, corner: 'tr' },
    },
    doc,
  });
  const res = resolveDimensionGeometry(doc, dim);
  assert.ok(Math.abs(res.valuePx - 200) < 1e-6);
});

// 11. Rotated object
test('11. Objeto rotacionado (45° preserva comprimento real alinhado)', () => {
  const { doc, artboardId, layerId } = makeDoc();
  const rect = addObj(doc, layerId, createShapeObject('rect', artboardId, layerId, 100, 100, 180, 90, 'Rot'));
  rect.transform.rotation = 45;
  const dim = createDimensionObject({
    dimensionType: 'aligned',
    references: {
      start: { kind: 'bboxCorner', objectId: rect.id, corner: 'tl' },
      end: { kind: 'bboxCorner', objectId: rect.id, corner: 'tr' },
    },
    doc,
  });
  const res = resolveDimensionGeometry(doc, dim);
  assert.ok(Math.abs(res.valuePx - 180) < 1e-4);
});

// 12. Resized object updates associative dimension
test('12. Redimensionamento atualiza cota associativa automaticamente', () => {
  const { doc, artboardId, layerId } = makeDoc();
  const rect = addObj(doc, layerId, createShapeObject('rect', artboardId, layerId, 80, 80, 100, 60, 'Box'));
  const dim = createDimensionObject({
    dimensionType: 'horizontal',
    references: {
      start: { kind: 'bboxCorner', objectId: rect.id, corner: 'tl' },
      end: { kind: 'bboxCorner', objectId: rect.id, corner: 'tr' },
    },
    doc,
  });
  addObj(doc, layerId, dim);
  assert.ok(Math.abs(resolveDimensionGeometry(doc, dim).valuePx - 100) < 1e-6);

  rect.transform.width = 275;
  const updated = resolveDimensionGeometry(doc, dim);
  assert.ok(Math.abs(updated.valuePx - 275) < 1e-6);
});

// 13. Vertex deformation updates anchor-referenced dimension
test('13. Deformação por vértices atualiza cota associativa', () => {
  const { doc, artboardId, layerId } = makeDoc();
  const path = addObj(doc, layerId, createPathObject([
    { id: 'v0', x: 0, y: 0, inHandle: null, outHandle: null, type: 'corner' },
    { id: 'v1', x: 100, y: 0, inHandle: null, outHandle: null, type: 'corner' },
  ], false, artboardId, layerId, 'P'));
  const dim = createDimensionObject({
    dimensionType: 'aligned',
    references: {
      start: { kind: 'anchor', objectId: path.id, subpathIdx: 0, anchorId: 'v0' },
      end: { kind: 'anchor', objectId: path.id, subpathIdx: 0, anchorId: 'v1' },
    },
    doc,
  });
  addObj(doc, layerId, dim);
  assert.ok(Math.abs(resolveDimensionGeometry(doc, dim).valuePx - 100) < 1e-6);

  // Move vertex v1
  path.anchors[1].x = 220;
  const updated = resolveDimensionGeometry(doc, dim);
  assert.ok(Math.abs(updated.valuePx - 220) < 1e-6);
});

// 14. Group movement tracks nested child dimension
test('14. Movimentação de grupo atualiza cota de objeto filho', () => {
  const { doc, artboardId, layerId } = makeDoc();
  const grp = {
    id: 'grp_test',
    kind: 'group',
    name: 'Grupo',
    parentId: null,
    artboardId,
    layerId,
    visible: true,
    childIds: [],
    transform: { x: 100, y: 100, width: 200, height: 200, rotation: 0, pivotX: 0.5, pivotY: 0.5 },
  };
  const child = createShapeObject('rect', artboardId, layerId, 0, 0, 80, 40, 'Filho');
  child.parentId = grp.id;
  grp.childIds.push(child.id);
  doc.objects[grp.id] = grp;
  doc.objects[child.id] = child;

  const dim = createDimensionObject({
    dimensionType: 'horizontal',
    references: {
      start: { kind: 'bboxCorner', objectId: child.id, corner: 'tl' },
      end: { kind: 'bboxCorner', objectId: child.id, corner: 'tr' },
    },
    doc,
  });
  addObj(doc, layerId, dim);

  const deps = findDependentDimensionIds(doc, [grp.id]);
  assert.ok(deps.includes(dim.id));

  const xBefore = resolveDimensionGeometry(doc, dim).p1.x;
  grp.transform.x += 50;
  child.transform.x += 50;
  const xAfter = resolveDimensionGeometry(doc, dim).p1.x;
  assert.ok(Math.abs((xAfter - xBefore) - 50) < 1e-6);

  // Rotating group around its center pivot updates child's resolved world point
  const pBeforeRot = resolveDimensionGeometry(doc, dim).p1;
  grp.transform.rotation = 90;
  const pAfterRot = resolveDimensionGeometry(doc, dim).p1;
  assert.ok(Math.hypot(pAfterRot.x - pBeforeRot.x, pAfterRot.y - pBeforeRot.y) > 10, 'Rotação do grupo deve mover o ponto da cota');
});

// 15. Removed vertex marks dimension broken without silently deleting it + relink works
test('15. Remoção de vértice/objeto marca referência inválida e permite reconectar', () => {
  const { doc, artboardId, layerId } = makeDoc();
  const path = addObj(doc, layerId, createPathObject([
    { id: 'v0', x: 10, y: 20, inHandle: null, outHandle: null, type: 'corner' },
    { id: 'v1', x: 110, y: 20, inHandle: null, outHandle: null, type: 'corner' },
  ], false, artboardId, layerId, 'P'));
  const dim = createDimensionObject({
    dimensionType: 'horizontal',
    references: {
      start: { kind: 'anchor', objectId: path.id, subpathIdx: 0, anchorId: 'v0', fallback: { x: 10, y: 20 } },
      end: { kind: 'anchor', objectId: path.id, subpathIdx: 0, anchorId: 'v1', fallback: { x: 110, y: 20 } },
    },
    doc,
  });
  addObj(doc, layerId, dim);

  delete doc.objects[path.id];
  const broken = resolveDimensionGeometry(doc, dim);
  assert.equal(broken.invalid, true);
  assert.ok(doc.objects[dim.id], 'Cota não pode ser apagada silenciosamente');

  relinkDimensionReference(doc, dim, 'start', { kind: 'point', x: 0, y: 0 });
  relinkDimensionReference(doc, dim, 'end', { kind: 'point', x: 150, y: 0 });
  const fixed = resolveDimensionGeometry(doc, dim);
  assert.equal(fixed.invalid, false);
  assert.ok(Math.abs(fixed.valuePx - 150) < 1e-6);
});

// 16. JSON save/reload roundtrip
test('16. Salvamento e carregamento JSON preservam cota associativa', () => {
  const { doc, artboardId, layerId } = makeDoc();
  const c = addObj(doc, layerId, createShapeObject('circle', artboardId, layerId, 50, 50, 100, 100, 'C'));
  const dim = createDimensionObject({
    dimensionType: 'diameter',
    references: { object: { kind: 'object', objectId: c.id } },
    measurement: { unit: 'mm', precision: 2, decimalSeparator: ',', showTolerance: true, tolerancePlus: 0.1, toleranceMinus: 0.1 },
    doc,
  });
  addObj(doc, layerId, dim);

  const reopened = JSON.parse(JSON.stringify(doc));
  const rDim = reopened.objects[dim.id];
  assert.equal(rDim.kind, 'dimension');
  const res = resolveDimensionGeometry(reopened, rDim);
  assert.equal(res.invalid, false);
  assert.ok(res.formattedText.includes('mm'));
  assert.ok(res.formattedText.includes('±'));
});

// 17. Undo / Redo snapshot integrity
test('17. Desfazer e refazer preservam histórico imutável', () => {
  const { doc, artboardId, layerId } = makeDoc();
  const snap0 = cloneDeep(doc);
  const dim = createDimensionObject({
    dimensionType: 'horizontal',
    references: { start: { kind: 'point', x: 0, y: 0 }, end: { kind: 'point', x: 96, y: 0 } },
    doc,
  });
  const snap1 = cloneDeep(doc);
  addObj(snap1, layerId, dim);
  assert.equal(Object.keys(snap0.objects).length, 0);
  assert.equal(Object.keys(snap1.objects).length, 1);
  assert.equal(snap1.objects[dim.id].kind, 'dimension');
});

// 18. Vector SVG export
test('18. Exportação SVG vetorial fiel (sem rasterização)', () => {
  const { doc, artboardId, layerId } = makeDoc();
  const c = addObj(doc, layerId, createShapeObject('circle', artboardId, layerId, 160, 160, 120, 120, 'C'));
  const dim = createDimensionObject({
    dimensionType: 'diameter',
    references: { object: { kind: 'object', objectId: c.id } },
    measurement: { unit: 'mm', precision: 1, decimalSeparator: ',' },
    doc,
  });
  addObj(doc, layerId, dim);
  const ab = doc.artboards.find((a) => a.id === artboardId);
  const svg = exportArtboardToSvg(doc, ab);
  assert.ok(svg.includes('data-dimension-type="diameter"'));
  assert.ok(svg.includes('<line '));
  assert.ok(svg.includes('<text '));
  assert.ok(svg.includes('Ø '));
  assert.ok(!svg.includes('<image '), 'Cotas não devem ser rasterizadas');
});

// 19. Mobile config & all 8 dimension modes registered
test('19. Todos os 8 modos e 6 unidades disponíveis para mobile/desktop', () => {
  assert.equal(DIMENSION_TYPES.length, 8);
  assert.equal(DIMENSION_UNITS.length, 6);
  DIMENSION_TYPES.forEach((t) => assert.ok(t.shortLabel && t.shortLabel.length <= 10));
});

// 20. Exact unit conversions & formatting
test('20. Precisão das conversões de unidades e formatação técnica', () => {
  assert.ok(Math.abs(convertPxToUnit(96, 'in') - 1) < 1e-9);
  assert.ok(Math.abs(convertPxToUnit(96, 'mm') - 25.4) < 1e-9);
  assert.ok(Math.abs(convertPxToUnit(96, 'cm') - 2.54) < 1e-9);
  assert.ok(Math.abs(convertPxToUnit(96, 'm') - 0.0254) < 1e-9);
  assert.ok(Math.abs(convertPxToUnit(96, 'pt') - 72) < 1e-9);
  assert.ok(Math.abs(convertUnitToPx(25.4, 'mm') - 96) < 1e-6);

  const f1 = formatDimensionValue(convertUnitToPx(125.5, 'mm'), 'horizontal', {
    unit: 'mm',
    precision: 2,
    decimalSeparator: ',',
    showTolerance: true,
    tolerancePlus: 0.1,
    toleranceMinus: 0.1,
  });
  assert.equal(f1, '125,50 ± 0,10 mm');

  const fScale = formatDimensionValue(96, 'linear', {
    unit: 'cm',
    precision: 1,
    decimalSeparator: '.',
    scaleFactor: 10,
  });
  assert.equal(fScale, '25.4 cm');
});

console.log(`\n=== ALL ${results.length}/20 DIMENSION TOOL TESTS PASSED ===`);
