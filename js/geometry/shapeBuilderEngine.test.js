import assert from 'node:assert/strict';
import {
  cloneDeep,
  createDefaultFill,
  createDefaultStroke,
  createEmptyDocument,
  createPathObject,
  createShapeObject,
} from '../core/objectManager.js';
import { exportArtboardToSvg, validateSvgMarkup } from '../export/svgExporter.js';
import { isPointInWorldShape } from './objectCutterEngine.js';
import { getResolvedSubpaths } from './pathParser.js';
import {
  SHAPE_BUILDER_DEFAULT_CONFIG,
  applyShapeBuilderAction,
  collectRegionsAlongStroke,
  computeInteriorPointForShape,
  computeShapeBuilderRegions,
  detectShapeBuilderGaps,
  findShapeBuilderRegionAtPoint,
} from './shapeBuilderEngine.js';

function makeDoc() {
  const doc = createEmptyDocument('SB Test', 800, 600);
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

function makeCircle(doc, artboardId, layerId, cx, cy, r, fill = '#7C6EF7', name = 'Círculo') {
  const obj = createShapeObject('ellipse', artboardId, layerId, cx - r, cy - r, r * 2, r * 2, name);
  obj.fill = createDefaultFill(fill, 'solid');
  obj.stroke = createDefaultStroke('#1E293B', 1);
  return addObj(doc, layerId, obj);
}

function makeRect(doc, artboardId, layerId, x, y, w, h, fill = '#38BDF8', name = 'Retângulo') {
  const obj = createShapeObject('rect', artboardId, layerId, x, y, w, h, name);
  obj.fill = createDefaultFill(fill, 'solid');
  obj.stroke = createDefaultStroke('#1E293B', 1);
  return addObj(doc, layerId, obj);
}

function makePolygon(doc, artboardId, layerId, pts, fill = '#10B981', name = 'Polígono') {
  const anchors = pts.map((p, i) => ({
    id: `v${i}`,
    x: p.x,
    y: p.y,
    inHandle: null,
    outHandle: null,
    type: 'corner',
  }));
  const obj = createPathObject(anchors, true, artboardId, layerId, name);
  obj.fill = createDefaultFill(fill, 'solid');
  obj.stroke = createDefaultStroke('#0F172A', 1);
  return addObj(doc, layerId, obj);
}

function makeRegularPolygon(doc, artboardId, layerId, cx, cy, r, sides, fill = '#F59E0B', name = 'Poly') {
  const pts = [];
  for (let i = 0; i < sides; i++) {
    const ang = (i / sides) * Math.PI * 2;
    pts.push({ x: cx + Math.cos(ang) * r, y: cy + Math.sin(ang) * r });
  }
  return makePolygon(doc, artboardId, layerId, pts, fill, name);
}

function countCurvedSegments(shape) {
  let c = 0;
  (shape?.loops || []).forEach((loop) => {
    loop.forEach((s) => {
      if (s.isCurved) c++;
    });
  });
  return c;
}

function hasCurvedAnchors(obj) {
  const subs = getResolvedSubpaths(obj);
  return subs.some((sp) => sp.anchors.some((a) => a.inHandle || a.outHandle));
}

const results = [];
function test(name, fn) {
  const t0 = performance.now();
  fn();
  const ms = (performance.now() - t0).toFixed(1);
  results.push({ name, ms });
  console.log(`PASS [${ms}ms] ${name}`);
}

// 1. Two overlapping circles
test('01. Dois círculos sobrepostos (3 regiões + união + preservação Bézier)', () => {
  const { doc, artboardId, layerId } = makeDoc();
  const c1 = makeCircle(doc, artboardId, layerId, 200, 200, 80, '#EF4444', 'C1');
  const c2 = makeCircle(doc, artboardId, layerId, 290, 200, 80, '#3B82F6', 'C2');
  const analysis = computeShapeBuilderRegions(doc, [c1.id, c2.id]);
  assert.equal(analysis.ok, true);
  assert.equal(analysis.regions.length, 3, 'Dois círculos sobrepostos devem formar 3 regiões');
  analysis.regions.forEach((r) => {
    assert.ok(countCurvedSegments(r.shape) > 0, 'Cada região circular deve preservar segmentos Bézier curvos');
  });

  // Merge all 3 via stroke
  const strokeIds = collectRegionsAlongStroke(analysis.regions, [
    { x: 150, y: 200 },
    { x: 245, y: 200 },
    { x: 340, y: 200 },
  ]);
  assert.equal(strokeIds.length, 3);
  const res = applyShapeBuilderAction(doc, analysis, strokeIds, 'merge', { colorSource: 'first' });
  assert.equal(res.ok, true);
  assert.equal(res.mergedIds.length, 1);
  const mergedObj = res.nextDoc.objects[res.mergedIds[0]];
  assert.ok(mergedObj, 'Forma unida deve existir no documento');
  assert.notEqual(mergedObj.id, 'Forma Construída', 'ID deve ser único, nunca string literal');
  assert.equal(hasCurvedAnchors(mergedObj), true, 'União de círculos deve preservar alças Bézier');
});

// 2. Three overlapping circles (Venn diagram = 7 regions)
test('02. Três círculos sobrepostos (diagrama de Venn = 7 regiões)', () => {
  const { doc, artboardId, layerId } = makeDoc();
  const c1 = makeCircle(doc, artboardId, layerId, 250, 200, 80, '#EF4444');
  const c2 = makeCircle(doc, artboardId, layerId, 330, 200, 80, '#10B981');
  const c3 = makeCircle(doc, artboardId, layerId, 290, 265, 80, '#3B82F6');
  const analysis = computeShapeBuilderRegions(doc, [c1.id, c2.id, c3.id]);
  assert.equal(analysis.ok, true);
  assert.equal(analysis.regions.length, 7, 'Diagrama de Venn com 3 círculos deve produzir 7 regiões');
  // Merge two adjacent petals
  const rA = findShapeBuilderRegionAtPoint(analysis.regions, { x: 290, y: 222 });
  const rB = findShapeBuilderRegionAtPoint(analysis.regions, { x: 290, y: 170 });
  assert.ok(rA && rB && rA.id !== rB.id);
  const res = applyShapeBuilderAction(doc, analysis, [rA.id, rB.id], 'merge');
  assert.equal(res.ok, true);
  assert.equal(res.mergedIds.length, 1);
  assert.equal(res.selectedIds.length, 6);
});

// 3. Circle + rectangle
test('03. Círculo + retângulo (união e subtração)', () => {
  const { doc, artboardId, layerId } = makeDoc();
  const r = makeRect(doc, artboardId, layerId, 150, 150, 160, 120, '#F59E0B');
  const c = makeCircle(doc, artboardId, layerId, 310, 210, 70, '#8B5CF6');
  const analysis = computeShapeBuilderRegions(doc, [r.id, c.id]);
  assert.equal(analysis.ok, true);
  assert.equal(analysis.regions.length, 3);
  const mid = findShapeBuilderRegionAtPoint(analysis.regions, { x: 275, y: 210 });
  assert.ok(mid);
  const erased = applyShapeBuilderAction(doc, analysis, [mid.id], 'erase');
  assert.equal(erased.ok, true);
  assert.equal(erased.selectedIds.length, 2);
});

// 4. Triangle + rectangle
test('04. Triângulo + retângulo', () => {
  const { doc, artboardId, layerId } = makeDoc();
  const rect = makeRect(doc, artboardId, layerId, 180, 180, 160, 120, '#0EA5E9');
  const tri = makePolygon(doc, artboardId, layerId, [
    { x: 260, y: 110 },
    { x: 370, y: 280 },
    { x: 150, y: 280 },
  ], '#EC4899', 'Triângulo');
  const analysis = computeShapeBuilderRegions(doc, [rect.id, tri.id]);
  assert.equal(analysis.ok, true);
  assert.ok(analysis.regions.length >= 4);
  const res = applyShapeBuilderAction(doc, analysis, analysis.regions.map((x) => x.id), 'merge', {
    colorSource: 'custom',
    customColor: '#22C55E',
  });
  assert.equal(res.ok, true);
  assert.equal(res.mergedIds.length, 1);
  assert.equal(res.nextDoc.objects[res.mergedIds[0]].fill.color, '#22C55E');
});

// 5. Five overlapping objects
test('05. Cinco ou mais objetos sobrepostos', () => {
  const { doc, artboardId, layerId } = makeDoc();
  const ids = [];
  for (let i = 0; i < 5; i++) {
    ids.push(makeRect(doc, artboardId, layerId, 120 + i * 45, 140 + (i % 2) * 35, 110, 110, `#${(i + 2)}8a${i}f`).id);
  }
  const analysis = computeShapeBuilderRegions(doc, ids);
  assert.equal(analysis.ok, true);
  assert.ok(analysis.regions.length >= 7);
});

// 6. Multiple intersections (zigzag polygon across rectangle)
test('06. Múltiplas interseções (faixa em zigue-zague × retângulo)', () => {
  const { doc, artboardId, layerId } = makeDoc();
  const rect = makeRect(doc, artboardId, layerId, 120, 150, 320, 120, '#64748B');
  const zig = makePolygon(doc, artboardId, layerId, [
    { x: 140, y: 110 }, { x: 200, y: 220 }, { x: 260, y: 110 }, { x: 320, y: 220 },
    { x: 380, y: 110 }, { x: 410, y: 110 }, { x: 410, y: 310 }, { x: 320, y: 250 },
    { x: 260, y: 160 }, { x: 200, y: 260 }, { x: 140, y: 160 },
  ], '#F43F5E', 'ZigZag');
  const analysis = computeShapeBuilderRegions(doc, [rect.id, zig.id]);
  assert.equal(analysis.ok, true);
  assert.ok(analysis.regions.length >= 5);
});

// 7. Pure cubic Bézier wave shapes
test('07. Curvas Bézier puras preservadas após divisão e extração', () => {
  const { doc, artboardId, layerId } = makeDoc();
  const waveA = createPathObject([
    { id: 'a0', x: 100, y: 200, inHandle: null, outHandle: { x: 160, y: 80 }, type: 'cusp' },
    { id: 'a1', x: 300, y: 200, inHandle: { x: 240, y: 320 }, outHandle: { x: 300, y: 280 }, type: 'cusp' },
    { id: 'a2', x: 100, y: 280, inHandle: { x: 200, y: 330 }, outHandle: null, type: 'cusp' },
  ], true, artboardId, layerId, 'Onda');
  waveA.fill = createDefaultFill('#A855F7', 'solid');
  waveA.opacity = 0.72;
  waveA.blendMode = 'multiply';
  addObj(doc, layerId, waveA);
  const box = makeRect(doc, artboardId, layerId, 170, 130, 120, 160, '#14B8A6');

  const analysis = computeShapeBuilderRegions(doc, [waveA.id, box.id]);
  assert.equal(analysis.ok, true);
  const curvedRegs = analysis.regions.filter((r) => countCurvedSegments(r.shape) > 0);
  assert.ok(curvedRegs.length >= 2, 'Regiões cortadas por curva Bézier devem manter segmentos curvos');

  // Extract a curved region preserving originals & appearance
  const pick = curvedRegs[0];
  const ext = applyShapeBuilderAction(doc, analysis, [pick.id], 'extract', {
    colorSource: 'original',
    preserveOriginals: true,
    customStrokeEnabled: true,
    customStrokeColor: '#FDE047',
    customStrokeWidth: 3,
  });
  assert.equal(ext.ok, true);
  assert.ok(ext.nextDoc.objects[waveA.id], 'Original waveA deve ser preservado');
  assert.ok(ext.nextDoc.objects[box.id], 'Original box deve ser preservado');
  const extracted = ext.nextDoc.objects[ext.mergedIds[0]];
  assert.ok(extracted);
  assert.equal(extracted.stroke.color, '#FDE047');
  assert.equal(extracted.stroke.width, 3);
  assert.equal(hasCurvedAnchors(extracted), true, 'Extração deve preservar alças Bézier');
});

// 8. Shapes with internal holes (donut ring) + smart interior labelPoint
test('08. Formas com buraco interno (anel) e labelPoint fora do furo', () => {
  const { doc, artboardId, layerId } = makeDoc();
  const outer = makeCircle(doc, artboardId, layerId, 300, 300, 120, '#6366F1', 'Externo');
  const inner = makeCircle(doc, artboardId, layerId, 300, 300, 60, '#F59E0B', 'Interno');
  const analysis = computeShapeBuilderRegions(doc, [outer.id, inner.id]);
  assert.equal(analysis.ok, true);
  assert.equal(analysis.regions.length, 2);

  const ring = analysis.regions.find((r) => r.hasHoles);
  assert.ok(ring, 'Deve detectar o anel com furo interno');
  assert.equal(ring.holeCount, 1);
  assert.ok(
    isPointInWorldShape(ring.labelPoint, ring.shape),
    'labelPoint do anel deve estar dentro da área preenchida, nunca dentro do furo!'
  );

  // Extract the donut ring with hole preserved
  const ext = applyShapeBuilderAction(doc, analysis, [ring.id], 'extract', { preserveOriginals: true });
  assert.equal(ext.ok, true);
  const extObj = ext.nextDoc.objects[ext.mergedIds[0]];
  assert.equal(getResolvedSubpaths(extObj).length, 2, 'Anel extraído deve preservar o furo interno (2 subcaminhos)');
});

// 9. Open paths + Gap Detection
test('09. Caminhos abertos com Gap Detection (sem mutar originais)', () => {
  const { doc, artboardId, layerId } = makeDoc();
  // Nearly-closed square open path with a 3px gap
  const openSq = createPathObject([
    { id: 'o0', x: 120, y: 120, inHandle: null, outHandle: null, type: 'corner' },
    { id: 'o1', x: 240, y: 120, inHandle: null, outHandle: null, type: 'corner' },
    { id: 'o2', x: 240, y: 240, inHandle: null, outHandle: null, type: 'corner' },
    { id: 'o3', x: 123, y: 240, inHandle: null, outHandle: null, type: 'corner' },
    { id: 'o4', x: 120, y: 123, inHandle: null, outHandle: null, type: 'corner' },
  ], false, artboardId, layerId, 'Aberto');
  openSq.fill = createDefaultFill('#38BDF8', 'solid');
  addObj(doc, layerId, openSq);
  const circle = makeCircle(doc, artboardId, layerId, 240, 180, 55, '#F43F5E');

  const gapCheck = detectShapeBuilderGaps(doc, [openSq.id, circle.id], 6);
  assert.equal(gapCheck.gapCount, 1, 'Deve detectar 1 lacuna de ~3px');
  assert.equal(openSq.closed, false, 'Gap detection nunca deve mutar o objeto original');

  const withGap = computeShapeBuilderRegions(doc, [openSq.id, circle.id], {
    ...SHAPE_BUILDER_DEFAULT_CONFIG,
    gapDetection: true,
    gapTolerance: 6,
  });
  assert.equal(withGap.ok, true);
  assert.equal(withGap.gapCount, 1);
  assert.ok(withGap.regions.length >= 2, 'Com Gap Detection ativado deve encontrar as regiões fechadas');
  assert.equal(doc.objects[openSq.id].closed, false, 'Documento original permanece intacto');
});

// 10. Coincident segments (adjacent rects sharing edge)
test('10. Segmentos coincidentes (retângulos adjacentes compartilhando aresta)', () => {
  const { doc, artboardId, layerId } = makeDoc();
  const r1 = makeRect(doc, artboardId, layerId, 100, 100, 100, 100, '#3B82F6');
  const r2 = makeRect(doc, artboardId, layerId, 200, 100, 100, 100, '#10B981');
  const analysis = computeShapeBuilderRegions(doc, [r1.id, r2.id]);
  assert.equal(analysis.ok, true);
  assert.equal(analysis.regions.length, 2);
  const merged = applyShapeBuilderAction(doc, analysis, analysis.regions.map((r) => r.id), 'merge');
  assert.equal(merged.ok, true);
  assert.equal(merged.mergedIds.length, 1);
});

// 11. Tangent curves (touching circles)
test('11. Curvas tangentes (círculos tangentes externamente)', () => {
  const { doc, artboardId, layerId } = makeDoc();
  const c1 = makeCircle(doc, artboardId, layerId, 150, 200, 60, '#EF4444');
  const c2 = makeCircle(doc, artboardId, layerId, 270, 200, 60, '#3B82F6');
  const analysis = computeShapeBuilderRegions(doc, [c1.id, c2.id]);
  assert.equal(analysis.ok, true);
  assert.equal(analysis.regions.length, 2);
});

// 12. Self-intersecting path (bowtie)
test('12. Caminho autointersectante (gravata-borboleta) + forma', () => {
  const { doc, artboardId, layerId } = makeDoc();
  const bowtie = makePolygon(doc, artboardId, layerId, [
    { x: 100, y: 100 },
    { x: 260, y: 220 },
    { x: 260, y: 100 },
    { x: 100, y: 220 },
  ], '#A855F7', 'Bowtie');
  const r = makeRect(doc, artboardId, layerId, 150, 120, 60, 80, '#22C55E');
  const analysis = computeShapeBuilderRegions(doc, [bowtie.id, r.id]);
  assert.equal(analysis.ok, true);
  assert.ok(analysis.regions.length >= 2);
});

// 13. Rotated objects
test('13. Objetos rotacionados (retângulo 45° + círculo)', () => {
  const { doc, artboardId, layerId } = makeDoc();
  const r = makeRect(doc, artboardId, layerId, 180, 180, 140, 100, '#F59E0B');
  r.transform.rotation = 45;
  const c = makeCircle(doc, artboardId, layerId, 260, 230, 65, '#06B6D4');
  const analysis = computeShapeBuilderRegions(doc, [r.id, c.id]);
  assert.equal(analysis.ok, true);
  assert.ok(analysis.regions.length >= 3);
  const res = applyShapeBuilderAction(doc, analysis, [analysis.regions[0].id, analysis.regions[1].id], 'merge');
  assert.equal(res.ok, true);
});

// 14. Scaled objects
test('14. Objetos escalados (scaleX/scaleY não-uniforme)', () => {
  const { doc, artboardId, layerId } = makeDoc();
  const r = makeRect(doc, artboardId, layerId, 150, 150, 100, 100, '#84CC16');
  r.transform.scaleX = 1.6;
  r.transform.scaleY = 0.7;
  const c = makeCircle(doc, artboardId, layerId, 230, 195, 50, '#EC4899');
  const analysis = computeShapeBuilderRegions(doc, [r.id, c.id]);
  assert.equal(analysis.ok, true);
  assert.ok(analysis.regions.length >= 3);
});

// 15. Very small regions
test('15. Regiões muito pequenas (minArea desacoplado de gapTolerance)', () => {
  const { doc, artboardId, layerId } = makeDoc();
  const r1 = makeRect(doc, artboardId, layerId, 100, 100, 100, 100, '#3B82F6');
  const r2 = makeRect(doc, artboardId, layerId, 198, 198, 100, 100, '#EF4444'); // 2x2 = 4 px² overlap
  const analysis = computeShapeBuilderRegions(doc, [r1.id, r2.id], { gapTolerance: 12, minArea: 0.5 });
  assert.equal(analysis.ok, true);
  assert.equal(analysis.regions.length, 3, 'Sobreposição de 4px² deve ser detectada mesmo com gapTolerance=12');
  const tiny = analysis.regions.find((r) => r.area < 10);
  assert.ok(tiny, 'Região minúscula deve existir');
});

// 16. High vertex count (64-vertex polygons + sweep-and-prune speed)
test('16. Geometria com muitos vértices (2 polígonos de 64 lados)', () => {
  const { doc, artboardId, layerId } = makeDoc();
  const p1 = makeRegularPolygon(doc, artboardId, layerId, 250, 250, 100, 64, '#38BDF8', 'P64A');
  const p2 = makeRegularPolygon(doc, artboardId, layerId, 310, 250, 100, 64, '#F97316', 'P64B');
  const t0 = performance.now();
  const analysis = computeShapeBuilderRegions(doc, [p1.id, p2.id]);
  const dt = performance.now() - t0;
  assert.equal(analysis.ok, true);
  assert.equal(analysis.regions.length, 3);
  assert.ok(dt < 2000, `Sweep-and-prune deve manter execução rápida (foi ${dt.toFixed(1)}ms)`);
});

// 17. Consecutive operations (Merge -> Subtract -> Extract destructive)
test('17. Operações consecutivas (Fundir -> Subtrair -> Extrair)', () => {
  const { doc, artboardId, layerId } = makeDoc();
  const c1 = makeCircle(doc, artboardId, layerId, 180, 200, 70, '#EF4444');
  const c2 = makeCircle(doc, artboardId, layerId, 250, 200, 70, '#3B82F6');
  const c3 = makeCircle(doc, artboardId, layerId, 320, 200, 70, '#10B981');

  const a1 = computeShapeBuilderRegions(doc, [c1.id, c2.id, c3.id]);
  assert.equal(a1.ok, true);
  const rLeft = findShapeBuilderRegionAtPoint(a1.regions, { x: 140, y: 200 });
  const rMid1 = findShapeBuilderRegionAtPoint(a1.regions, { x: 215, y: 200 });
  const res1 = applyShapeBuilderAction(doc, a1, [rLeft.id, rMid1.id], 'merge');
  assert.equal(res1.ok, true);

  const a2 = computeShapeBuilderRegions(res1.nextDoc, res1.selectedIds);
  assert.equal(a2.ok, true);
  const rRight = findShapeBuilderRegionAtPoint(a2.regions, { x: 360, y: 200 });
  const res2 = applyShapeBuilderAction(res1.nextDoc, a2, [rRight.id], 'erase');
  assert.equal(res2.ok, true);

  const a3 = computeShapeBuilderRegions(res2.nextDoc, res2.selectedIds);
  assert.equal(a3.ok, true);
  const extRes = applyShapeBuilderAction(res2.nextDoc, a3, [a3.regions[0].id], 'extract', {
    preserveOriginals: false,
  });
  assert.equal(extRes.ok, true);
  assert.equal(extRes.mergedIds.length, 1);
  assert.ok(extRes.nextDoc.objects[extRes.mergedIds[0]]);
});

// 18. Undo / Redo transactionality
test('18. Integridade transacional (Undo/Redo e falha segura sem mutar doc)', () => {
  const { doc, artboardId, layerId } = makeDoc();
  const c1 = makeCircle(doc, artboardId, layerId, 200, 200, 70, '#EF4444');
  const c2 = makeCircle(doc, artboardId, layerId, 260, 200, 70, '#3B82F6');
  const snapshotBefore = JSON.stringify(doc);

  const analysis = computeShapeBuilderRegions(doc, [c1.id, c2.id]);
  const badRes = applyShapeBuilderAction(doc, analysis, ['id_inexistente'], 'merge');
  assert.equal(badRes.ok, false);
  assert.equal(JSON.stringify(doc), snapshotBefore, 'Operação inválida não pode mutar o doc original');

  const okRes = applyShapeBuilderAction(doc, analysis, [analysis.regions[0].id, analysis.regions[1].id], 'merge');
  assert.equal(okRes.ok, true);
  assert.equal(JSON.stringify(doc), snapshotBefore, 'Snapshot anterior (Undo) deve permanecer imutável');
});

// 19. SVG export validity
test('19. Exportação SVG válida após Shape Builder', () => {
  const { doc, artboardId, layerId } = makeDoc();
  const c1 = makeCircle(doc, artboardId, layerId, 200, 200, 70, '#7C6EF7');
  const c2 = makeCircle(doc, artboardId, layerId, 260, 200, 70, '#EC4899');
  const analysis = computeShapeBuilderRegions(doc, [c1.id, c2.id]);
  const res = applyShapeBuilderAction(doc, analysis, analysis.regions.map((r) => r.id), 'merge');
  assert.equal(res.ok, true);

  const ab = res.nextDoc.artboards.find((a) => a.id === artboardId);
  const svgOut = exportArtboardToSvg(res.nextDoc, ab);
  assert.ok(svgOut && svgOut.includes('<svg'), 'SVG exportado deve ser válido');
  assert.ok(svgOut.includes('C '), 'SVG exportado deve conter comandos cúbicos Bézier C');
  if (typeof DOMParser !== 'undefined') {
    const check = validateSvgMarkup(svgOut);
    assert.equal(check.ok, true);
  }
});

// 20. JSON persistence roundtrip
test('20. Persistência JSON (serializar, reabrir e preservar geometria/estilos)', () => {
  const { doc, artboardId, layerId } = makeDoc();
  const c1 = makeCircle(doc, artboardId, layerId, 200, 200, 75, '#10B981');
  c1.opacity = 0.85;
  c1.blendMode = 'screen';
  const c2 = makeCircle(doc, artboardId, layerId, 200, 200, 35, '#0F172A');
  const analysis = computeShapeBuilderRegions(doc, [c1.id, c2.id]);
  const ring = analysis.regions.find((r) => r.hasHoles);
  const res = applyShapeBuilderAction(doc, analysis, [ring.id], 'extract', {
    colorSource: 'original',
    preserveOriginals: false,
  });
  assert.equal(res.ok, true);

  const json = JSON.stringify(res.nextDoc);
  const reopened = JSON.parse(json);
  const obj = reopened.objects[res.mergedIds[0]];
  assert.ok(obj, 'Objeto extraído deve existir após reabrir JSON');
  assert.equal(obj.opacity, 0.85);
  assert.equal(obj.blendMode, 'screen');
  assert.equal(getResolvedSubpaths(obj).length, 2, 'Subcaminhos do furo preservados no JSON');
  assert.equal(hasCurvedAnchors(obj), true, 'Alças Bézier preservadas no JSON');
});

console.log(`\n=== ALL ${results.length}/20 SHAPE BUILDER TESTS PASSED ===`);
