import assert from 'node:assert/strict';
import test from 'node:test';
import {
  alignOrDistributeSimilar,
  applyQuickBatchStyle,
  computeObjectsCombinedBBox,
  convertSimilarToSymbol,
  copyStyleFromReference,
  deleteSimilarKeepReference,
  groupSimilarShapes,
  moveSimilarToNewLayer,
  normalizeSizeToReference,
  propagateReferenceEdit,
  renameSimilarSequentially,
  replaceWithReference,
  setBatchLocked,
  setBatchVisibility,
} from './neuralShapeActions.js';

function makeDoc() {
  return {
    activeArtboardId: 'ab_1',
    activeLayerId: 'l1',
    artboards: [
      { id: 'ab_1', name: 'Prancheta 1', x: 0, y: 0, width: 400, height: 300, background: '#FFFFFF' },
      { id: 'ab_2', name: 'Prancheta 2', x: 500, y: 0, width: 400, height: 300, background: '#FFFFFF' },
    ],
    layers: [
      { id: 'l1', name: 'Camada 1', artboardId: 'ab_1', visible: true, locked: false, objectIds: ['ref', 'm1', 'm2'] },
      { id: 'l2', name: 'Camada 2', artboardId: 'ab_2', visible: true, locked: false, objectIds: ['m3'] },
    ],
    symbols: {},
    objects: {
      ref: {
        id: 'ref',
        name: 'Ref',
        kind: 'shape',
        shapeKind: 'roundedRect',
        artboardId: 'ab_1',
        layerId: 'l1',
        parentId: null,
        visible: true,
        locked: false,
        opacity: 0.8,
        blendMode: 'multiply',
        cornerRadius: 12,
        rx: 12,
        ry: 12,
        fill: { type: 'solid', color: '#38BDF8', opacity: 1 },
        stroke: { color: '#0F172A', width: 3, opacity: 1 },
        effects: [{ id: 'eff_1', type: 'shadow', blur: 6 }],
        transform: { x: 40, y: 40, width: 80, height: 60, rotation: 0 },
      },
      m1: {
        id: 'm1',
        name: 'Match 1',
        kind: 'shape',
        shapeKind: 'rect',
        artboardId: 'ab_1',
        layerId: 'l1',
        parentId: null,
        visible: true,
        locked: false,
        opacity: 1,
        blendMode: 'normal',
        fill: { type: 'solid', color: '#FF0000', opacity: 1 },
        stroke: { color: '#000000', width: 0, opacity: 1 },
        effects: [],
        transform: { x: 180, y: 80, width: 40, height: 40, rotation: 30 },
      },
      m2: {
        id: 'm2',
        name: 'Match 2',
        kind: 'shape',
        shapeKind: 'rect',
        artboardId: 'ab_1',
        layerId: 'l1',
        parentId: null,
        visible: true,
        locked: false,
        opacity: 1,
        blendMode: 'normal',
        fill: { type: 'solid', color: '#00FF00', opacity: 1 },
        stroke: { color: '#000000', width: 1, opacity: 1 },
        effects: [],
        transform: { x: 280, y: 120, width: 100, height: 50, rotation: 15 },
      },
      m3: {
        id: 'm3',
        name: 'Match A2',
        kind: 'shape',
        shapeKind: 'rect',
        artboardId: 'ab_2',
        layerId: 'l2',
        parentId: null,
        visible: true,
        locked: false,
        opacity: 1,
        blendMode: 'normal',
        fill: { type: 'solid', color: '#AAAAAA', opacity: 1 },
        stroke: { color: '#000000', width: 1, opacity: 1 },
        effects: [],
        transform: { x: 700, y: 180, width: 50, height: 50, rotation: 0 },
      },
    },
  };
}

test('copyStyleFromReference and applyQuickBatchStyle update appearance without mutating geometry', () => {
  const doc = makeDoc();
  const res = copyStyleFromReference(doc, 'ref', ['m1', 'm2']);
  assert.equal(res.ok, true);
  assert.equal(res.nextDoc.objects.m1.fill.color, '#38BDF8');
  assert.equal(res.nextDoc.objects.m1.stroke.width, 3);
  assert.equal(res.nextDoc.objects.m1.opacity, 0.8);
  assert.equal(res.nextDoc.objects.m1.cornerRadius, 12);
  assert.equal(res.nextDoc.objects.m1.transform.width, 40);
  // Effect IDs must be distinct
  assert.notEqual(res.nextDoc.objects.m1.effects[0].id, doc.objects.ref.effects[0].id);

  const q = applyQuickBatchStyle(res.nextDoc, ['ref', 'm1'], { fillColor: '#F472B6', strokeWidth: 5 });
  assert.equal(q.nextDoc.objects.ref.fill.color, '#F472B6');
  assert.equal(q.nextDoc.objects.m1.stroke.width, 5);
});

test('replaceWithReference preserves center and optional size/rotation', () => {
  const doc = makeDoc();
  const res = replaceWithReference(doc, 'ref', ['m1'], { preserveSize: true, preserveRotation: true });
  assert.equal(res.ok, true);
  const replacedId = res.selectedIds.find((id) => id !== 'ref');
  const rep = res.nextDoc.objects[replacedId];
  assert.equal(rep.shapeKind, 'roundedRect');
  assert.equal(rep.fill.color, '#38BDF8');
  assert.equal(rep.transform.width, 40);
  assert.equal(rep.transform.height, 40);
  assert.equal(rep.transform.rotation, 30);
  // Center must match original m1 center (200, 100)
  assert.equal(rep.transform.x + rep.transform.width / 2, 200);
  assert.equal(rep.transform.y + rep.transform.height / 2, 100);
  assert.equal(res.nextDoc.objects.m1, undefined);
});

test('convertSimilarToSymbol creates symbol master and replaces ref + matches with linked instances', () => {
  const doc = makeDoc();
  const res = convertSimilarToSymbol(doc, 'ref', ['m1', 'm3'], 'Botão');
  assert.equal(res.ok, true);
  assert.ok(res.nextDoc.symbols[res.symbolId]);
  assert.equal(res.selectedIds.length, 3);
  res.selectedIds.forEach((id) => {
    const o = res.nextDoc.objects[id];
    assert.equal(o.kind, 'symbolInstance');
    assert.equal(o.symbolId, res.symbolId);
  });
  const m3Inst = res.selectedIds.map((id) => res.nextDoc.objects[id]).find((o) => o.artboardId === 'ab_2');
  assert.ok(m3Inst);
});

test('normalizeSizeToReference supports both, width, height, and proportional anchored at center', () => {
  const doc = makeDoc();
  const both = normalizeSizeToReference(doc, 'ref', ['m1'], 'both');
  assert.equal(both.nextDoc.objects.m1.transform.width, 80);
  assert.equal(both.nextDoc.objects.m1.transform.height, 60);
  // Center of m1 remains (200, 100)
  assert.equal(both.nextDoc.objects.m1.transform.x + 40, 200);
  assert.equal(both.nextDoc.objects.m1.transform.y + 30, 100);

  const prop = normalizeSizeToReference(doc, 'ref', ['m2'], 'proportional');
  // m2 was 100x50, ref max is 80 → 80x40
  assert.equal(prop.nextDoc.objects.m2.transform.width, 80);
  assert.equal(prop.nextDoc.objects.m2.transform.height, 40);
});

test('organize, visibility, lock, delete, align/distribute, propagate, and bbox helpers work cleanly', () => {
  const doc = makeDoc();

  // Group per artboard
  const grp = groupSimilarShapes(doc, ['ref', 'm1', 'm3'], 'Botões');
  assert.equal(grp.ok, true);
  assert.equal(grp.selectedIds.length, 2);

  // Move to new layer
  const lyr = moveSimilarToNewLayer(doc, ['ref', 'm1'], 'Círculos');
  assert.equal(lyr.ok, true);
  assert.equal(lyr.nextDoc.objects.ref.layerId, lyr.layerIds[0]);
  assert.equal(lyr.nextDoc.objects.m1.layerId, lyr.layerIds[0]);

  // Sequential rename
  const ren = renameSimilarSequentially(doc, ['ref', 'm1', 'm2'], 'Círculo');
  assert.equal(ren.nextDoc.objects.ref.name, 'Círculo 01');
  assert.equal(ren.nextDoc.objects.m1.name, 'Círculo 02');
  assert.equal(ren.nextDoc.objects.m2.name, 'Círculo 03');

  // Visibility & lock
  const hid = setBatchVisibility(doc, ['m1', 'm2'], false);
  assert.equal(hid.nextDoc.objects.m1.visible, false);
  const lck = setBatchLocked(doc, ['m1'], true);
  assert.equal(lck.nextDoc.objects.m1.locked, true);

  // Delete keeps reference
  const del = deleteSimilarKeepReference(doc, ['m1', 'm2']);
  assert.ok(del.nextDoc.objects.ref);
  assert.equal(del.nextDoc.objects.m1, undefined);
  assert.equal(del.nextDoc.objects.m2, undefined);

  // Align & distribute
  const al = alignOrDistributeSimilar(doc, ['ref', 'm1', 'm2'], 'alignCenterX', 'ref');
  assert.equal(al.nextDoc.objects.m1.transform.x + 20, 80); // ref center X = 40 + 40 = 80
  const dist = alignOrDistributeSimilar(doc, ['ref', 'm1', 'm2'], 'distributeH', 'ref');
  assert.equal(dist.ok, true);
  const ctr = alignOrDistributeSimilar(doc, ['ref', 'm3'], 'centerInArtboard');
  assert.equal(ctr.nextDoc.objects.m3.transform.x + 25, 700); // ab_2 center X = 500 + 200

  // Propagate across artboards preserves relative position inside target artboard
  const prop = propagateReferenceEdit(doc, 'ref', ['m3']);
  assert.equal(prop.ok, true);
  const refCenterXRel = (40 + 40) / 400; // 0.2
  const refCenterYRel = (40 + 30) / 300; // 0.2333...
  const m3Next = prop.nextDoc.objects.m3;
  assert.equal(m3Next.fill.color, '#38BDF8');
  assert.ok(Math.abs(m3Next.transform.x + m3Next.transform.width / 2 - (500 + 400 * refCenterXRel)) < 0.01);
  assert.ok(Math.abs(m3Next.transform.y + m3Next.transform.height / 2 - 300 * refCenterYRel) < 0.01);

  // Combined bbox
  const bbox = computeObjectsCombinedBBox(doc, ['ref', 'm1']);
  assert.deepEqual(bbox, { x: 40, y: 40, width: 180, height: 80 });
});
