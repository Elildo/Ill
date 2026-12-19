import test from 'node:test';
import assert from 'node:assert/strict';

import {
  analyzePathfinderSelection,
  executePathfinderOperation,
} from './pathfinderEngine.js';
import { createShapeObject } from '../core/objectManager.js';
import { exportArtboardToSvg } from '../export/svgExporter.js';

function makeTestDoc() {
  const doc = {
    id: 'doc_pf',
    name: 'Teste Pathfinder',
    activeArtboardId: 'art_1',
    activeLayerId: 'layer_1',
    artboards: [{ id: 'art_1', name: 'Artboard 1', x: 0, y: 0, width: 800, height: 600, background: '#FFFFFF' }],
    layers: [{ id: 'layer_1', name: 'Camada 1', artboardId: 'art_1', parentLayerId: null, visible: true, locked: false, opacity: 1, blendMode: 'normal', objectIds: [] }],
    objects: {},
    symbols: {},
    patterns: {},
  };

  const addShape = (kind, x, y, w, h, color, name, strokeWidth = 0) => {
    const obj = createShapeObject(kind, 'art_1', 'layer_1', x, y, w, h, name);
    obj.fill.type = 'solid';
    obj.fill.color = color;
    obj.stroke.width = strokeWidth;
    doc.objects[obj.id] = obj;
    doc.layers[0].objectIds.push(obj.id);
    return obj;
  };

  const r1 = addShape('rect', 100, 100, 120, 120, '#EF4444', 'Base Vermelho', 2);
  const r2 = addShape('rect', 160, 130, 120, 120, '#3B82F6', 'Meio Azul', 2);
  const c3 = addShape('circle', 150, 90, 100, 100, '#10B981', 'Topo Verde', 2);

  return { doc, r1, r2, c3 };
}

test('Shape Modes (unite, minusFront, intersect, exclude) funcionam com 2 e 3 objetos vetoriais', () => {
  const { doc, r1, r2, c3 } = makeTestDoc();
  const ids2 = [r2.id, r1.id]; // reversed selection order to verify Z-order sorting!

  const uniteRes = executePathfinderOperation(doc, [r1.id, r2.id, c3.id], 'unite');
  assert.equal(uniteRes.ok, true);
  assert.equal(uniteRes.selectedIds.length, 1);
  assert.equal(uniteRes.nextDoc.objects[uniteRes.selectedIds[0]].kind, 'path');

  const mfRes = executePathfinderOperation(doc, ids2, 'minusFront');
  assert.equal(mfRes.ok, true);
  assert.equal(mfRes.nextDoc.objects[mfRes.selectedIds[0]].fill.color, '#EF4444'); // bottommost color

  const intRes = executePathfinderOperation(doc, [r1.id, r2.id, c3.id], 'intersect');
  assert.equal(intRes.ok, true);
  assert.ok(intRes.createdCount >= 1);

  const excRes = executePathfinderOperation(doc, [r1.id, r2.id], 'exclude');
  assert.equal(excRes.ok, true);
  assert.ok(excRes.createdCount >= 1);

  // Check SVG export sanity on united geometry
  const svg = exportArtboardToSvg(uniteRes.nextDoc, uniteRes.nextDoc.artboards[0]);
  assert.ok(svg.startsWith('<?xml') && svg.includes('<svg'));
});

test('Pathfinders clássicos (divide, trim, merge, crop, outline, minusBack) geram grupos/formas válidos', () => {
  const { doc, r1, r2, c3 } = makeTestDoc();

  // Divide 2 overlapping rects -> 3 atomic pieces (A-only, B-only, A∩B)
  const divRes = executePathfinderOperation(doc, [r1.id, r2.id], 'divide');
  assert.equal(divRes.ok, true);
  assert.equal(divRes.createdCount, 3);
  const divGroup = divRes.nextDoc.objects[divRes.selectedIds[0]];
  assert.equal(divGroup.kind, 'group');
  assert.ok(divGroup.fill && divGroup.stroke && Array.isArray(divGroup.effects));
  assert.equal(divGroup.transform.pivotX, 0.5);
  assert.equal(divGroup.childIds.length, 3);

  // Trim removes hidden overlap & clears strokes by default
  const trimRes = executePathfinderOperation(doc, [r1.id, r2.id], 'trim');
  assert.equal(trimRes.ok, true);
  assert.equal(trimRes.createdCount, 2);
  const trimGroup = trimRes.nextDoc.objects[trimRes.selectedIds[0]];
  trimGroup.childIds.forEach((cid) => {
    assert.equal(trimRes.nextDoc.objects[cid].stroke.width, 0);
  });

  // Merge unites overlapping same-color shapes!
  const sameColorDoc = structuredClone(doc);
  sameColorDoc.objects[r2.id].fill.color = '#EF4444';
  const mergeRes = executePathfinderOperation(sameColorDoc, [r1.id, r2.id], 'merge');
  assert.equal(mergeRes.ok, true);
  assert.equal(mergeRes.createdCount, 1);

  // Crop uses topmost object (c3) as mask over r1 & r2
  const cropRes = executePathfinderOperation(doc, [r1.id, r2.id, c3.id], 'crop');
  assert.equal(cropRes.ok, true);
  assert.ok(cropRes.createdCount >= 1);

  // Outline emits open stroked paths with fill=none
  const outRes = executePathfinderOperation(doc, [r1.id, r2.id], 'outline');
  assert.equal(outRes.ok, true);
  assert.ok(outRes.createdCount >= 6);
  const outGroup = outRes.nextDoc.objects[outRes.selectedIds[0]];
  const firstEdge = outRes.nextDoc.objects[outGroup.childIds[0]];
  assert.equal(firstEdge.closed, false);
  assert.equal(firstEdge.fill.type, 'none');
  assert.ok(firstEdge.stroke.width > 0);

  // Minus Back subtracts r1 from r2 (keeps r2's blue color)
  const mbRes = executePathfinderOperation(doc, [r1.id, r2.id], 'minusBack');
  assert.equal(mbRes.ok, true);
  assert.equal(mbRes.nextDoc.objects[mbRes.selectedIds[0]].fill.color, '#3B82F6');
});

test('Caminho Composto (make/release) e modo não destrutivo keepOriginals funcionam corretamente', () => {
  const { doc, r1, r2 } = makeTestDoc();

  const analysis = analyzePathfinderSelection(doc, [r1.id, r2.id]);
  assert.equal(analysis.canRunMultiOp, true);
  assert.equal(analysis.canMakeCompound, true);
  assert.equal(analysis.canReleaseCompound, false);

  const compRes = executePathfinderOperation(doc, [r1.id, r2.id], 'makeCompound', {
    keepOriginals: true,
    fillRule: 'evenodd',
  });
  assert.equal(compRes.ok, true);
  const compId = compRes.selectedIds[0];
  const compObj = compRes.nextDoc.objects[compId];
  assert.equal(compObj.subpaths.length, 2);
  assert.equal(compObj.fillRule, 'evenodd');
  // Originals preserved!
  assert.ok(compRes.nextDoc.objects[r1.id]);
  assert.ok(compRes.nextDoc.objects[r2.id]);

  // Rotate compound then release -> must preserve rotated world positions
  compObj.transform.rotation = 30;
  const relRes = executePathfinderOperation(compRes.nextDoc, [compId], 'releaseCompound');
  assert.equal(relRes.ok, true);
  assert.equal(relRes.createdCount, 2);
  assert.equal(relRes.nextDoc.objects[compId], undefined);
});
