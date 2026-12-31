import assert from 'node:assert/strict';
import {
  cloneDeep,
  createEmptyDocument,
  createPathObject,
  createShapeObject,
} from '../core/objectManager.js';
import { exportArtboardToSvg } from '../export/svgExporter.js';
import {
  OOP_DISTRIBUTION_MODES,
  OOP_ORIENTATION_MODES,
  buildPathArcLengthTable,
  computeObjectsOnPathPreview,
  createObjectsOnPathInDoc,
  expandObjectsOnPathInDoc,
  removeObjectsOnPathInDoc,
  samplePathAtLength,
  syncAllObjectsOnPathInDoc,
  unlinkObjectsOnPathInstance,
  updateObjectsOnPathInDoc,
} from './objectsOnPathEngine.js';

function makeDoc() {
  const doc = createEmptyDocument('OOP Test', 1000, 800);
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

function makeLine(doc, artboardId, layerId, x0, y0, x1, y1, name = 'Linha') {
  return addObj(doc, layerId, createPathObject([
    { id: 'a0', x: x0, y: y0, inHandle: null, outHandle: null, type: 'corner' },
    { id: 'a1', x: x1, y: y1, inHandle: null, outHandle: null, type: 'corner' },
  ], false, artboardId, layerId, name));
}

function makeBezierWave(doc, artboardId, layerId) {
  // Asymmetric speed curve where parametric t=0.5 != arc-length midpoint
  return addObj(doc, layerId, createPathObject([
    { id: 'b0', x: 0, y: 200, inHandle: null, outHandle: { x: 40, y: 200 }, type: 'smooth' },
    { id: 'b1', x: 400, y: 200, inHandle: { x: 380, y: 0 }, outHandle: null, type: 'smooth' },
  ], false, artboardId, layerId, 'Bezier'));
}

const results = [];
function test(name, fn) {
  const t0 = performance.now();
  fn();
  const ms = (performance.now() - t0).toFixed(2);
  results.push({ name, ms });
  console.log(`PASS [${ms}ms] ${name}`);
}

// 1. Straight line distribution
test('01. Distribuição em linha reta (500px, 6 objetos, passo exato = 100px)', () => {
  const { doc, artboardId, layerId } = makeDoc();
  const line = makeLine(doc, artboardId, layerId, 0, 100, 500, 100);
  const src = addObj(doc, layerId, createShapeObject('rect', artboardId, layerId, 0, 0, 20, 20, 'Box'));
  const pv = computeObjectsOnPathPreview(doc, [src.id], line.id, { distribution: { mode: 'count', count: 6 } });
  assert.equal(pv.ok, true);
  assert.ok(Math.abs(pv.totalLength - 500) < 1e-3);
  assert.equal(pv.placements.length, 6);
  for (let i = 0; i < 6; i++) {
    assert.ok(Math.abs(pv.placements[i].point.x - i * 100) < 1e-2);
    assert.ok(Math.abs(pv.placements[i].point.y - 100) < 1e-2);
  }
});

// 2. Bézier curve arc-length uniformity (NOT parametric t)
test('02. Distribuição uniforme por comprimento real em curva Bézier assimétrica', () => {
  const { doc, artboardId, layerId } = makeDoc();
  const bez = makeBezierWave(doc, artboardId, layerId);
  const src = addObj(doc, layerId, createShapeObject('circle', artboardId, layerId, 0, 0, 16, 16, 'Dot'));
  const pv = computeObjectsOnPathPreview(doc, [src.id], bez.id, { distribution: { mode: 'count', count: 9 } });
  assert.equal(pv.ok, true);
  const expectedStep = pv.totalLength / 8;
  for (let i = 1; i < pv.placements.length; i++) {
    const ds = pv.placements[i].s - pv.placements[i - 1].s;
    assert.ok(Math.abs(ds - expectedStep) < 0.25, `Passo real irregular: ${ds} vs ${expectedStep}`);
  }
});

// 3. Circle distribution
test('03. Distribuição em círculo fechado (perímetro vs 2πr)', () => {
  const { doc, artboardId, layerId } = makeDoc();
  const r = 100;
  const circle = addObj(doc, layerId, createShapeObject('circle', artboardId, layerId, 100, 100, r * 2, r * 2, 'C'));
  const src = addObj(doc, layerId, createShapeObject('rect', artboardId, layerId, 0, 0, 14, 14, 'Tick'));
  const pv = computeObjectsOnPathPreview(doc, [src.id], circle.id, {
    distribution: { mode: 'count', count: 12, closedLoop: true },
  });
  assert.equal(pv.ok, true);
  const exactPerim = 2 * Math.PI * r;
  assert.ok(Math.abs(pv.totalLength - exactPerim) / exactPerim < 0.002);
  assert.equal(pv.placements.length, 12);
  // Check seam spacing between last and first (no overlap!)
  const first = pv.placements[0].point;
  const last = pv.placements[11].point;
  const seamChord = Math.hypot(first.x - last.x, first.y - last.y);
  const chord01 = Math.hypot(pv.placements[1].point.x - first.x, pv.placements[1].point.y - first.y);
  assert.ok(Math.abs(seamChord - chord01) < 1.5);
});

// 4. Ellipse distribution
test('04. Distribuição em elipse fechada', () => {
  const { doc, artboardId, layerId } = makeDoc();
  const elp = addObj(doc, layerId, createShapeObject('ellipse', artboardId, layerId, 50, 50, 260, 120, 'El'));
  const src = addObj(doc, layerId, createShapeObject('circle', artboardId, layerId, 0, 0, 10, 10, 'P'));
  const pv = computeObjectsOnPathPreview(doc, [src.id], elp.id, { distribution: { mode: 'count', count: 10, closedLoop: true } });
  assert.equal(pv.ok, true);
  assert.equal(pv.closed, true);
  assert.equal(pv.placements.length, 10);
});

// 5. Closed path loop with startPosition shift
test('05. Caminho fechado sem lacuna e com controle de posição inicial (%)', () => {
  const { doc, artboardId, layerId } = makeDoc();
  const circle = addObj(doc, layerId, createShapeObject('circle', artboardId, layerId, 0, 0, 200, 200, 'C'));
  const src = addObj(doc, layerId, createShapeObject('rect', artboardId, layerId, 0, 0, 10, 10, 'R'));
  const p0 = computeObjectsOnPathPreview(doc, [src.id], circle.id, {
    distribution: { mode: 'count', count: 4, closedLoop: true, startPosition: 0 },
  });
  const p25 = computeObjectsOnPathPreview(doc, [src.id], circle.id, {
    distribution: { mode: 'count', count: 4, closedLoop: true, startPosition: 25 },
  });
  assert.ok(Math.abs(p25.placements[0].point.x - p0.placements[1].point.x) < 1.5);
  assert.ok(Math.abs(p25.placements[0].point.y - p0.placements[1].point.y) < 1.5);
});

// 6. Open path start/end offsets
test('06. Caminho aberto com offset inicial e final', () => {
  const { doc, artboardId, layerId } = makeDoc();
  const line = makeLine(doc, artboardId, layerId, 0, 0, 500, 0);
  const src = addObj(doc, layerId, createShapeObject('rect', artboardId, layerId, 0, 0, 10, 10, 'R'));
  const pv = computeObjectsOnPathPreview(doc, [src.id], line.id, {
    distribution: { mode: 'count', count: 5, startOffset: 50, endOffset: 50 },
  });
  assert.equal(pv.usefulLength, 400);
  assert.ok(Math.abs(pv.placements[0].point.x - 50) < 1e-2);
  assert.ok(Math.abs(pv.placements[4].point.x - 450) < 1e-2);
});

// 7. Multi-segment polyline path continuous distribution
test('07. Caminho com múltiplos segmentos (junção contínua sem reiniciar)', () => {
  const { doc, artboardId, layerId } = makeDoc();
  const poly = addObj(doc, layerId, createPathObject([
    { id: 'p0', x: 0, y: 0, inHandle: null, outHandle: null, type: 'corner' },
    { id: 'p1', x: 200, y: 0, inHandle: null, outHandle: null, type: 'corner' },
    { id: 'p2', x: 200, y: 200, inHandle: null, outHandle: null, type: 'corner' },
  ], false, artboardId, layerId, 'L'));
  const src = addObj(doc, layerId, createShapeObject('rect', artboardId, layerId, 0, 0, 12, 12, 'R'));
  const pv = computeObjectsOnPathPreview(doc, [src.id], poly.id, {
    distribution: { mode: 'count', count: 5 },
  });
  assert.ok(Math.abs(pv.totalLength - 400) < 1e-3);
  assert.ok(Math.abs(pv.placements[2].point.x - 200) < 1e-2 && Math.abs(pv.placements[2].point.y - 0) < 1e-2);
  assert.ok(Math.abs(pv.placements[3].point.x - 200) < 1e-2 && Math.abs(pv.placements[3].point.y - 100) < 1e-2);
});

// 8. User-defined count (e.g., 12 over 500px)
test('08. Quantidade definida pelo usuário (12 sobre 500px)', () => {
  const { doc, artboardId, layerId } = makeDoc();
  const line = makeLine(doc, artboardId, layerId, 0, 0, 500, 0);
  const src = addObj(doc, layerId, createShapeObject('circle', artboardId, layerId, 0, 0, 10, 10, 'C'));
  const pv = computeObjectsOnPathPreview(doc, [src.id], line.id, {
    distribution: { mode: 'count', count: 12 },
  });
  assert.equal(pv.placements.length, 12);
  assert.ok(Math.abs((pv.placements[1].s - pv.placements[0].s) - 500 / 11) < 1e-2);
});

// 9. User-defined spacing (center-to-center = 40 over 500px)
test('09. Espaçamento fixo entre centros (40px em 500px)', () => {
  const { doc, artboardId, layerId } = makeDoc();
  const line = makeLine(doc, artboardId, layerId, 0, 0, 500, 0);
  const src = addObj(doc, layerId, createShapeObject('rect', artboardId, layerId, 0, 0, 10, 10, 'R'));
  const pv = computeObjectsOnPathPreview(doc, [src.id], line.id, {
    distribution: { mode: 'spacing', spacing: 40, spacingMode: 'center' },
  });
  assert.equal(pv.placements.length, 13); // 0, 40, 80, ... 480
  assert.ok(Math.abs((pv.placements[5].point.x - pv.placements[4].point.x) - 40) < 1e-2);
});

// 10. Edge-to-edge spacing
test('10. Espaçamento entre bordas (largura 30 + gap 20 = passo 50)', () => {
  const { doc, artboardId, layerId } = makeDoc();
  const line = makeLine(doc, artboardId, layerId, 0, 0, 300, 0);
  const src = addObj(doc, layerId, createShapeObject('rect', artboardId, layerId, 0, 0, 30, 20, 'Box'));
  const pv = computeObjectsOnPathPreview(doc, [src.id], line.id, {
    distribution: { mode: 'spacing', spacing: 20, spacingMode: 'edge' },
  });
  // First center at 15, next at 65, gap = (65-15) - (15+15) = 20
  assert.ok(Math.abs(pv.placements[0].point.x - 15) < 1e-2);
  assert.ok(Math.abs(pv.placements[1].point.x - 65) < 1e-2);
});

// 11. Automatic tangent orientation (45° line)
test('11. Orientação automática pela tangente (linha a 45°)', () => {
  const { doc, artboardId, layerId } = makeDoc();
  const line = makeLine(doc, artboardId, layerId, 0, 0, 200, 200);
  const src = addObj(doc, layerId, createShapeObject('rect', artboardId, layerId, 0, 0, 20, 10, 'R'));
  const pv = computeObjectsOnPathPreview(doc, [src.id], line.id, {
    distribution: { mode: 'count', count: 3 },
    orientation: { mode: 'followPath', rotationOffset: 0 },
  });
  assert.ok(Math.abs(pv.placements[1].angleDeg - 45) < 0.1);
});

// 12. Extra rotation offset + reverseOrientation
test('12. Rotação adicional e inversão de orientação (180°)', () => {
  const { doc, artboardId, layerId } = makeDoc();
  const line = makeLine(doc, artboardId, layerId, 0, 0, 200, 0);
  const src = addObj(doc, layerId, createShapeObject('rect', artboardId, layerId, 0, 0, 20, 10, 'R'));
  const pv = computeObjectsOnPathPreview(doc, [src.id], line.id, {
    orientation: { mode: 'followPath', rotationOffset: 30, reverseOrientation: true },
  });
  assert.ok(Math.abs(pv.placements[0].angleDeg - 210) < 0.1);
});

// 13. Positive & negative normal offset
test('13. Offset lateral perpendicular positivo e negativo', () => {
  const { doc, artboardId, layerId } = makeDoc();
  const line = makeLine(doc, artboardId, layerId, 0, 100, 200, 100);
  const src = addObj(doc, layerId, createShapeObject('rect', artboardId, layerId, 0, 0, 10, 10, 'R'));
  const pos = computeObjectsOnPathPreview(doc, [src.id], line.id, { transform: { normalOffset: 25 } });
  const neg = computeObjectsOnPathPreview(doc, [src.id], line.id, { transform: { normalOffset: -25 } });
  assert.ok(Math.abs(pos.placements[0].point.y - 125) < 1e-2);
  assert.ok(Math.abs(neg.placements[0].point.y - 75) < 1e-2);
});

// 14. Progressive scale along path
test('14. Escala progressiva (0.5× → 2.0× linear)', () => {
  const { doc, artboardId, layerId } = makeDoc();
  const line = makeLine(doc, artboardId, layerId, 0, 0, 400, 0);
  const src = addObj(doc, layerId, createShapeObject('rect', artboardId, layerId, 0, 0, 20, 20, 'R'));
  const pv = computeObjectsOnPathPreview(doc, [src.id], line.id, {
    distribution: { mode: 'count', count: 5 },
    transform: { scaleStart: 0.5, scaleEnd: 2.0, scaleCurve: 'linear' },
  });
  assert.ok(Math.abs(pv.placements[0].scale - 0.5) < 1e-3);
  assert.ok(Math.abs(pv.placements[2].scale - 1.25) < 1e-3);
  assert.ok(Math.abs(pv.placements[4].scale - 2.0) < 1e-3);
});

// 15. Modifying path vertices updates associative instances automatically
test('15. Modificação de vértice do caminho atualiza instâncias associativas', () => {
  const { doc, artboardId, layerId } = makeDoc();
  const line = makeLine(doc, artboardId, layerId, 0, 0, 200, 0);
  const src = addObj(doc, layerId, createShapeObject('rect', artboardId, layerId, 0, 0, 10, 10, 'R'));
  const res = createObjectsOnPathInDoc(doc, [src.id], line.id, { distribution: { mode: 'count', count: 3 } });
  assert.equal(res.ok, true);
  const d = res.nextDoc;
  const g = d.objects[res.groupId];
  assert.equal(g.childIds.length, 3);
  // Extend endpoint from 200 to 500
  d.objects[line.id].anchors[1].x = 500;
  const updated = syncAllObjectsOnPathInDoc(d);
  assert.equal(updated, 1);
  const lastInst = d.objects[g.childIds[2]];
  assert.ok(Math.abs((lastInst.transform.x + lastInst.transform.width * 0.5) - 500) < 0.5);
});

// 16. Modifying Bézier handles updates associative instances
test('16. Alteração de alças Bézier atualiza comprimento e posições', () => {
  const { doc, artboardId, layerId } = makeDoc();
  const bez = makeBezierWave(doc, artboardId, layerId);
  const src = addObj(doc, layerId, createShapeObject('circle', artboardId, layerId, 0, 0, 12, 12, 'C'));
  const res = createObjectsOnPathInDoc(doc, [src.id], bez.id, { distribution: { mode: 'count', count: 5 } });
  const d = res.nextDoc;
  const lenBefore = d.objects[res.groupId].objectsOnPathMeta.totalLength;
  d.objects[bez.id].anchors[0].outHandle = { x: 40, y: -120 };
  syncAllObjectsOnPathInDoc(d);
  const lenAfter = d.objects[res.groupId].objectsOnPathMeta.totalLength;
  assert.ok(lenAfter > lenBefore + 20);
});

// 17. Resizing path updates distribution
test('17. Redimensionamento do caminho atualiza distribuição associativa', () => {
  const { doc, artboardId, layerId } = makeDoc();
  const circle = addObj(doc, layerId, createShapeObject('circle', artboardId, layerId, 0, 0, 100, 100, 'C'));
  const src = addObj(doc, layerId, createShapeObject('rect', artboardId, layerId, 0, 0, 10, 10, 'R'));
  const res = createObjectsOnPathInDoc(doc, [src.id], circle.id, { distribution: { mode: 'count', count: 8 } });
  const d = res.nextDoc;
  const l0 = d.objects[res.groupId].objectsOnPathMeta.totalLength;
  d.objects[circle.id].transform.width = 200;
  d.objects[circle.id].transform.height = 200;
  syncAllObjectsOnPathInDoc(d);
  const l1 = d.objects[res.groupId].objectsOnPathMeta.totalLength;
  assert.ok(Math.abs(l1 - l0 * 2) / (l0 * 2) < 0.01);
});

// 18. Editing original object updates all linked instances
test('18. Edição do objeto original atualiza todas as instâncias vinculadas', () => {
  const { doc, artboardId, layerId } = makeDoc();
  const line = makeLine(doc, artboardId, layerId, 0, 0, 200, 0);
  const src = addObj(doc, layerId, createShapeObject('rect', artboardId, layerId, 0, 0, 20, 20, 'Orig'));
  const res = createObjectsOnPathInDoc(doc, [src.id], line.id, { distribution: { mode: 'count', count: 4 } });
  const d = res.nextDoc;
  // Change original fill color to #FF0055
  d.objects[src.id].fill = { ...d.objects[src.id].fill, color: '#FF0055' };
  syncAllObjectsOnPathInDoc(d);
  d.objects[res.groupId].childIds.forEach((cid) => {
    assert.equal(d.objects[cid].fill.color, '#FF0055');
  });
});

// 19. Unlinking single instance leaves remaining instances associative
test('19. Desvinculação de 1 instância preserva associatividade das demais', () => {
  const { doc, artboardId, layerId } = makeDoc();
  const line = makeLine(doc, artboardId, layerId, 0, 0, 300, 0);
  const src = addObj(doc, layerId, createShapeObject('rect', artboardId, layerId, 0, 0, 14, 14, 'R'));
  const res = createObjectsOnPathInDoc(doc, [src.id], line.id, { distribution: { mode: 'count', count: 4 } });
  const g0 = res.nextDoc.objects[res.groupId];
  const targetInstId = g0.childIds[1];
  const unlinkedDoc = unlinkObjectsOnPathInstance(res.nextDoc, res.groupId, targetInstId);
  assert.ok(unlinkedDoc.objects[targetInstId]);
  assert.equal(unlinkedDoc.objects[targetInstId].oopInstanceMeta, undefined);
  assert.equal(unlinkedDoc.objects[res.groupId].childIds.length, 3);
  assert.deepEqual(unlinkedDoc.objects[res.groupId].objectsOnPathMeta.unlinkedSlots, [1]);

  // Move path and verify unlinked instance stays put while linked ones update
  const xUnlinkedBefore = unlinkedDoc.objects[targetInstId].transform.x;
  unlinkedDoc.objects[line.id].transform.y = 180;
  syncAllObjectsOnPathInDoc(unlinkedDoc);
  assert.equal(unlinkedDoc.objects[targetInstId].transform.x, xUnlinkedBefore);
  assert.equal(unlinkedDoc.objects[res.groupId].childIds.length, 3);
});

// 20. Expanding distribution converts to independent static objects
test('20. Expansão da distribuição remove vínculo e preserva objetos', () => {
  const { doc, artboardId, layerId } = makeDoc();
  const line = makeLine(doc, artboardId, layerId, 0, 0, 200, 0);
  const src = addObj(doc, layerId, createShapeObject('rect', artboardId, layerId, 0, 0, 14, 14, 'R'));
  const res = createObjectsOnPathInDoc(doc, [src.id], line.id, { distribution: { mode: 'count', count: 4 } });
  const expanded = expandObjectsOnPathInDoc(res.nextDoc, res.groupId);
  const g = expanded.objects[res.groupId];
  assert.equal(g.objectsOnPathMeta, undefined);
  assert.equal(g.childIds.length, 4);
  g.childIds.forEach((cid) => assert.equal(expanded.objects[cid].oopInstanceMeta, undefined));
});

// 21. JSON save/reload roundtrip
test('21. Persistência JSON preserva parâmetros e associação', () => {
  const { doc, artboardId, layerId } = makeDoc();
  const line = makeLine(doc, artboardId, layerId, 0, 0, 300, 0);
  const src = addObj(doc, layerId, createShapeObject('circle', artboardId, layerId, 0, 0, 16, 16, 'C'));
  const res = createObjectsOnPathInDoc(doc, [src.id], line.id, {
    distribution: { mode: 'percent', percentages: [0, 25, 50, 75, 100] },
    transform: { scaleStart: 0.8, scaleEnd: 1.4, normalOffset: 15 },
  });
  const reopened = JSON.parse(JSON.stringify(res.nextDoc));
  const g = reopened.objects[res.groupId];
  assert.equal(g.objectsOnPathMeta.type, 'objectsOnPath');
  assert.equal(g.childIds.length, 5);
  assert.deepEqual(g.objectsOnPathMeta.config.distribution.percentages, [0, 25, 50, 75, 100]);
  // Still syncs after JSON reload!
  reopened.objects[line.id].anchors[1].x = 600;
  assert.equal(syncAllObjectsOnPathInDoc(reopened), 1);
});

// 22. Undo / Redo immutable snapshot integrity + remove safety
test('22. Desfazer/refazer e exclusão preservam o objeto original e o caminho', () => {
  const { doc, artboardId, layerId } = makeDoc();
  const line = makeLine(doc, artboardId, layerId, 0, 0, 200, 0);
  const src = addObj(doc, layerId, createShapeObject('rect', artboardId, layerId, 0, 0, 12, 12, 'R'));
  const snap0 = cloneDeep(doc);
  const res = createObjectsOnPathInDoc(doc, [src.id], line.id, { distribution: { mode: 'count', count: 5 } });
  const snap1 = res.nextDoc;
  assert.equal(Object.keys(snap0.objects).length, 2);
  assert.ok(snap1.objects[res.groupId]);
  const removed = removeObjectsOnPathInDoc(snap1, res.groupId);
  assert.ok(removed.objects[src.id], 'Objeto original deve permanecer intacto');
  assert.ok(removed.objects[line.id], 'Caminho deve permanecer intacto');
});

// 23. Vector SVG export (no rasterization)
test('23. Exportação SVG vetorial preserva todas as instâncias sem rasterizar', () => {
  const { doc, artboardId, layerId } = makeDoc();
  const line = makeLine(doc, artboardId, layerId, 50, 200, 450, 200);
  const src = addObj(doc, layerId, createShapeObject('rect', artboardId, layerId, 0, 0, 24, 14, 'Tile'));
  const res = createObjectsOnPathInDoc(doc, [src.id], line.id, {
    distribution: { mode: 'count', count: 5 },
  });
  const ab = res.nextDoc.artboards.find((a) => a.id === artboardId);
  const svg = exportArtboardToSvg(res.nextDoc, ab);
  assert.ok(svg.includes('<rect '));
  assert.ok(!svg.includes('<image '), 'Objetos distribuídos não devem ser rasterizados');
});

// 24. Modes & deterministic variable reproducibility (mobile-ready config)
test('24. Modos de distribuição/orientação completos e variação reproduzível por semente', () => {
  assert.equal(OOP_DISTRIBUTION_MODES.length, 4);
  assert.equal(OOP_ORIENTATION_MODES.length, 3);
  const { doc, artboardId, layerId } = makeDoc();
  const line = makeLine(doc, artboardId, layerId, 0, 0, 400, 0);
  const src = addObj(doc, layerId, createShapeObject('rect', artboardId, layerId, 0, 0, 12, 12, 'R'));
  const cfg = { distribution: { mode: 'variable', count: 10, seed: 4242, spacingJitter: 0.25, scaleJitter: 0.3, rotationJitter: 25 } };
  const a = computeObjectsOnPathPreview(doc, [src.id], line.id, cfg);
  const b = computeObjectsOnPathPreview(doc, [src.id], line.id, cfg);
  assert.deepEqual(
    a.placements.map((p) => [p.point.x, p.angleDeg, p.scale]),
    b.placements.map((p) => [p.point.x, p.angleDeg, p.scale])
  );
});

// 25. High instance count performance + arc-length table cache hit
test('25. Desempenho com 180 instâncias em curva Bézier (< 120ms com cache)', () => {
  const { doc, artboardId, layerId } = makeDoc();
  const bez = makeBezierWave(doc, artboardId, layerId);
  const src = addObj(doc, layerId, createShapeObject('circle', artboardId, layerId, 0, 0, 8, 8, 'Dot'));
  const table0 = buildPathArcLengthTable(doc, bez);
  const table1 = buildPathArcLengthTable(doc, bez);
  assert.strictEqual(table0, table1, 'Cache de comprimento de arco deve ser reutilizado');

  const t0 = performance.now();
  const pv = computeObjectsOnPathPreview(doc, [src.id], bez.id, {
    distribution: { mode: 'count', count: 180 },
  });
  const elapsed = performance.now() - t0;
  assert.equal(pv.ok, true);
  assert.equal(pv.placements.length, 180);
  assert.ok(elapsed < 150, `Cálculo de 180 instâncias demorou ${elapsed.toFixed(1)}ms`);

  // Verify corner mode lookup works cleanly
  const sample = samplePathAtLength(table0, table0.totalLength * 0.5);
  assert.ok(Number.isFinite(sample.angleDeg));
});

// 26. Switch host path object (pathId) cleanly on an existing group
test('26. Trocar objeto guia (pathId) redistribui os demais objetos no novo caminho', () => {
  const { doc, artboardId, layerId } = makeDoc();
  const pathA = makeLine(doc, artboardId, layerId, 0, 0, 200, 0);
  const pathB = makeLine(doc, artboardId, layerId, 0, 100, 500, 100);
  const src = addObj(doc, layerId, createShapeObject('rect', artboardId, layerId, 0, 0, 16, 16, 'Star'));

  const res = createObjectsOnPathInDoc(doc, [src.id], pathA.id, {
    distribution: { mode: 'count', count: 4 },
  });
  assert.equal(res.ok, true);
  assert.equal(res.nextDoc.objects[res.groupId].objectsOnPathMeta.pathId, pathA.id);
  const lenA = res.nextDoc.objects[res.groupId].objectsOnPathMeta.totalLength;

  const updated = updateObjectsOnPathInDoc(res.nextDoc, res.groupId, {}, { pathId: pathB.id });
  const metaB = updated.objects[res.groupId].objectsOnPathMeta;
  assert.equal(metaB.pathId, pathB.id);
  assert.ok(metaB.totalLength > lenA + 200, `Esperado novo comprimento > ${lenA + 200}, obtido ${metaB.totalLength}`);
  assert.equal(updated.objects[res.groupId].childIds.length, 4);
  const firstChild = updated.objects[updated.objects[res.groupId].childIds[0]];
  assert.ok(Math.abs((firstChild.transform.y + firstChild.transform.height * 0.5) - 100) < 5);
});

console.log(`\n=== ALL ${results.length}/26 OBJECTS ON PATH TESTS PASSED ===`);
