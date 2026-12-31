import assert from 'node:assert/strict';
import test from 'node:test';
import { createEmptyDocument } from '../core/objectManager.js';
import {
  DEFAULT_SYMMETRY_SESSION,
  SYMMETRY_LINE_MODES,
  alignAxisToArtboard,
  attachLiveSymmetryPair,
  computeLivePartnerTransformEntries,
  computeSymmetryAxisAngleSnap,
  computeSymmetryAxisPositionSnap,
  countLiveSymmetryPairs,
  getActiveArtboardForSymmetry,
  getActiveSymmetryAxis,
  getAxisGeometry,
  getSymmetryReflectionSvgTransform,
  hasLinkedSelection,
  isLiveSymmetryDrawingActive,
  isSymmetryVisible,
  mirrorSingleObject,
  normalizeSymmetrySession,
  reflectObjectTransform,
  reflectPoint,
  syncLiveSymmetryPairsInDoc,
  unlinkAllSymmetryPairsInDoc,
  unlinkSymmetryPairsInDoc,
} from './symmetryEngine.js';

function approx(actual, expected, eps = 0.25, label = '') {
  assert.ok(
    Math.abs(actual - expected) <= eps,
    `${label ? `${label}: ` : ''}expected ${expected}, got ${actual} (diff ${Math.abs(actual - expected)})`,
  );
}

function makeDocWithRect() {
  const doc = createEmptyDocument();
  const ab = doc.artboards[0];
  const layer = doc.layers[0];
  const rect = {
    id: 'obj_r1',
    name: 'Retângulo',
    kind: 'rect',
    layerId: layer.id,
    artboardId: ab.id,
    parentId: null,
    transform: {
      x: ab.x + 120,
      y: ab.y + 180,
      width: 100,
      height: 60,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      skewX: 0,
      skewY: 0,
      flipX: false,
      flipY: false,
      pivotX: 0.5,
      pivotY: 0.5,
    },
    fill: { type: 'solid', color: '#38bdf8' },
    stroke: { color: '#0f172a', width: 2 },
    opacity: 1,
    blendMode: 'normal',
    visible: true,
    locked: false,
  };
  doc.objects[rect.id] = rect;
  layer.objectIds = [rect.id];
  return { doc, ab, rect };
}

test('normalizeSymmetrySession defaults to artboard center and enforces phase/mode invariants', () => {
  const { doc, ab } = makeDocWithRect();
  assert.equal(SYMMETRY_LINE_MODES.length, 3);
  assert.equal(DEFAULT_SYMMETRY_SESSION.phase, 'idle');

  const s = normalizeSymmetrySession({ phase: 'bogus', mode: 'vertical' }, doc);
  assert.equal(s.phase, 'idle');
  assert.equal(s.angleDeg, 90);
  approx(s.axisX, ab.x + ab.width * 0.5, 0.1, 'axisX center');
  approx(s.axisY, ab.y + ab.height * 0.5, 0.1, 'axisY center');

  const horiz = normalizeSymmetrySession({ phase: 'positioning', mode: 'horizontal', axisX: 100, axisY: 200 }, doc);
  assert.equal(horiz.angleDeg, 0);

  doc.symmetrySession = horiz;
  assert.equal(isSymmetryVisible(doc), true);
  assert.equal(isLiveSymmetryDrawingActive(doc), false);

  doc.symmetrySession = { ...horiz, phase: 'active', paused: false };
  assert.equal(isLiveSymmetryDrawingActive(doc), true);

  doc.symmetrySession = { ...horiz, phase: 'active', paused: true };
  assert.equal(isLiveSymmetryDrawingActive(doc), false);
});

test('alignAxisToArtboard aligns to center, edges, and centerBoth accurately', () => {
  const { doc, ab } = makeDocWithRect();
  const base = { phase: 'positioning', mode: 'vertical', axisX: ab.x + 12, axisY: ab.y + 15 };

  const cH = alignAxisToArtboard(doc, base, 'centerH');
  approx(cH.axisX, ab.x + ab.width * 0.5, 0.1, 'centerH');

  const cV = alignAxisToArtboard(doc, base, 'centerV');
  approx(cV.axisY, ab.y + ab.height * 0.5, 0.1, 'centerV');

  approx(alignAxisToArtboard(doc, base, 'left').axisX, ab.x, 0.1, 'left');
  approx(alignAxisToArtboard(doc, base, 'right').axisX, ab.x + ab.width, 0.1, 'right');
  approx(alignAxisToArtboard(doc, base, 'top').axisY, ab.y, 0.1, 'top');
  approx(alignAxisToArtboard(doc, base, 'bottom').axisY, ab.y + ab.height, 0.1, 'bottom');

  const both = alignAxisToArtboard(doc, base, 'centerBoth');
  approx(both.axisX, ab.x + ab.width * 0.5, 0.1, 'centerBoth X');
  approx(both.axisY, ab.y + ab.height * 0.5, 0.1, 'centerBoth Y');
});

test('computeSymmetryAxisPositionSnap snaps magnetically to artboard center/edges and respects bypass & Shift lock', () => {
  const { doc, ab } = makeDocWithRect();
  const abObj = getActiveArtboardForSymmetry(doc);
  assert.equal(abObj.id, ab.id);
  const session = normalizeSymmetrySession({ phase: 'positioning', mode: 'vertical', magneticSnap: true }, doc);

  const cx = ab.x + ab.width * 0.5;
  const cy = ab.y + ab.height * 0.5;
  const snappedCenter = computeSymmetryAxisPositionSnap(doc, cx + 5, cy - 4, session, { zoom: 1 });
  assert.equal(snappedCenter.snapped, true);
  approx(snappedCenter.x, cx, 0.1, 'snap X to center');
  approx(snappedCenter.y, cy, 0.1, 'snap Y to center');
  assert.ok(snappedCenter.guides.length >= 1, 'should return magnetic snap guides');

  const bypassed = computeSymmetryAxisPositionSnap(doc, cx + 5, cy - 4, session, { zoom: 1, forceBypass: true });
  assert.equal(bypassed.snapped, false);
  approx(bypassed.x, cx + 5, 0.1, 'bypass X');
  approx(bypassed.y, cy - 4, 0.1, 'bypass Y');

  const locked = computeSymmetryAxisPositionSnap(doc, cx + 40, cy + 55, session, {
    zoom: 1,
    forceBypass: true,
    shiftLockNormal: { x: 1, y: 0 },
    startX: cx,
    startY: cy,
  });
  approx(locked.x, cx + 40, 0.1, 'shift lock moves along normal');
  approx(locked.y, cy, 0.1, 'shift lock holds tangent axis');
});

test('computeSymmetryAxisAngleSnap snaps to cardinal angles and 15-degree increments', () => {
  const { doc } = makeDocWithRect();
  const session = normalizeSymmetrySession({ phase: 'positioning', mode: 'custom', magneticSnap: true, snapStepDeg: 15 }, doc);

  assert.equal(computeSymmetryAxisAngleSnap(doc, 2, session).angleDeg, 0);
  assert.equal(computeSymmetryAxisAngleSnap(doc, 43, session).angleDeg, 45);
  assert.equal(computeSymmetryAxisAngleSnap(doc, 88, session).angleDeg, 90);
  assert.equal(computeSymmetryAxisAngleSnap(doc, 137, session).angleDeg, 135);
  assert.equal(computeSymmetryAxisAngleSnap(doc, 178, session).angleDeg, 0);
  assert.equal(computeSymmetryAxisAngleSnap(doc, 29, session).angleDeg, 30);

  const free = computeSymmetryAxisAngleSnap(doc, 29.4, { ...session, magneticSnap: false });
  assert.equal(free.snapped, false);
  approx(free.angleDeg, 29.4, 0.1, 'free angle without snap');
});

test('reflectPoint, getSymmetryReflectionSvgTransform, and reflectObjectTransform work across multiple angles', () => {
  const vAxis = getAxisGeometry(500, 300, 90);
  const rpV = reflectPoint({ x: 350, y: 220 }, vAxis);
  approx(rpV.x, 650, 0.01, 'vertical reflect X');
  approx(rpV.y, 220, 0.01, 'vertical reflect Y');

  const hAxis = getAxisGeometry(500, 300, 0);
  const rpH = reflectPoint({ x: 350, y: 220 }, hAxis);
  approx(rpH.x, 350, 0.01, 'horizontal reflect X');
  approx(rpH.y, 380, 0.01, 'horizontal reflect Y');

  const dAxis = getAxisGeometry(0, 0, 45);
  const rpD = reflectPoint({ x: 10, y: 0 }, dAxis);
  approx(rpD.x, 0, 0.01, '45deg reflect X');
  approx(rpD.y, 10, 0.01, '45deg reflect Y');

  const svgT = getSymmetryReflectionSvgTransform(dAxis);
  assert.match(svgT, /translate\(0\.00 0\.00\)/);
  assert.match(svgT, /scale\(1 -1\)/);

  const obj = {
    transform: { x: 100, y: 100, width: 80, height: 40, rotation: 15, flipX: false, flipY: false, pivotX: 0.5, pivotY: 0.5 },
  };
  const rt = reflectObjectTransform(obj, vAxis);
  const origCenterX = 140;
  const newCenterX = rt.x + rt.width * rt.pivotX;
  approx(newCenterX, 500 + (500 - origCenterX), 0.1, 'reflected center X');
  assert.equal(rt.flipX, true);
  approx(rt.rotation, -15, 0.1, 'reflected rotation');
});

test('mirrorSingleObject reflects Bézier path anchors and control handles accurately', () => {
  const { doc } = makeDocWithRect();
  const axis = getAxisGeometry(500, 0, 90);
  const pathObj = {
    id: 'obj_p1',
    name: 'Curva',
    kind: 'path',
    layerId: doc.layers[0].id,
    artboardId: doc.artboards[0].id,
    transform: { x: 300, y: 100, width: 100, height: 100, rotation: 0, scaleX: 1, scaleY: 1, skewX: 0, skewY: 0, flipX: false, flipY: false, pivotX: 0.5, pivotY: 0.5 },
    fill: { type: 'linear', angle: 30, stops: [] },
    stroke: { color: '#fff', width: 2 },
    anchors: [
      { x: 0, y: 0, inHandle: null, outHandle: { x: 40, y: 0 } },
      { x: 100, y: 100, inHandle: { x: 60, y: 100 }, outHandle: null },
    ],
    closed: false,
  };

  const mirrored = mirrorSingleObject(doc, pathObj, axis, { newId: 'obj_p2' });
  assert.equal(mirrored.id, 'obj_p2');
  approx(mirrored.fill.angle, 150, 0.1, 'linear gradient angle reflected');

  const mAnchors = mirrored.anchors;
  approx(mirrored.transform.x + mAnchors[0].x, 700, 0.2, 'anchor 0 world X');
  approx(mirrored.transform.y + mAnchors[0].y, 100, 0.2, 'anchor 0 world Y');
  approx(mirrored.transform.x + mAnchors[0].outHandle.x, 660, 0.2, 'anchor 0 outHandle world X');
  approx(mirrored.transform.x + mAnchors[1].x, 600, 0.2, 'anchor 1 world X');
  approx(mirrored.transform.x + mAnchors[1].inHandle.x, 640, 0.2, 'anchor 1 inHandle world X');
});

test('live symmetry pairs attach, sync bidirectionally, preview transforms, and unlink cleanly', () => {
  const { doc, ab, rect } = makeDocWithRect();
  const axisX = ab.x + ab.width * 0.5;
  doc.symmetrySession = normalizeSymmetrySession({
    phase: 'active',
    paused: false,
    mode: 'vertical',
    axisX,
    axisY: ab.y + ab.height * 0.5,
  }, doc);

  const axis = getActiveSymmetryAxis(doc);
  approx(axis.x, axisX, 0.1, 'active axis X');

  // Attach live twin
  const twinId = attachLiveSymmetryPair(doc, rect.id);
  assert.ok(twinId && doc.objects[twinId], 'twin object created');
  assert.equal(countLiveSymmetryPairs(doc), 1);
  assert.equal(hasLinkedSelection(doc, [rect.id]), true);
  assert.equal(hasLinkedSelection(doc, [twinId]), true);
  assert.equal(doc.objects[rect.id].liveSymmetryLink.partnerId, twinId);
  assert.equal(doc.objects[twinId].liveSymmetryLink.partnerId, rect.id);

  // Move primary → twin follows automatically
  const prev1 = structuredClone(doc);
  doc.objects[rect.id].transform.y += 50;
  doc.objects[rect.id].fill = { type: 'solid', color: '#f43f5e' };
  const c1 = syncLiveSymmetryPairsInDoc(prev1, doc, [rect.id]);
  assert.equal(c1, 1);
  approx(doc.objects[twinId].transform.y, prev1.objects[twinId].transform.y + 50, 0.1, 'twin Y synced from primary');
  assert.equal(doc.objects[twinId].fill.color, '#f43f5e');

  // Move mirror → primary follows automatically (bidirectional)
  const prev2 = structuredClone(doc);
  doc.objects[twinId].opacity = 0.45;
  const c2 = syncLiveSymmetryPairsInDoc(prev2, doc, [twinId]);
  assert.equal(c2, 1);
  approx(doc.objects[rect.id].opacity, 0.45, 0.01, 'primary opacity synced from mirror');

  // Live drag transform preview generates partner transform entry
  const liveTransforms = new Map([[rect.id, { ...doc.objects[rect.id].transform, x: doc.objects[rect.id].transform.x + 25 }]]);
  const preview = computeLivePartnerTransformEntries(doc, liveTransforms, null);
  assert.ok(preview.outTransforms.has(twinId), 'live partner transform computed');
  approx(
    preview.outTransforms.get(twinId).x,
    doc.objects[twinId].transform.x - 25,
    0.2,
    'live preview moves twin in opposite direction',
  );

  // Unlink single selection ("Separar")
  const sepOne = unlinkSymmetryPairsInDoc(doc, [rect.id]);
  assert.equal(sepOne.unlinkedPairs, 1);
  assert.equal(countLiveSymmetryPairs(sepOne.nextDoc), 0);
  assert.equal(sepOne.nextDoc.objects[rect.id].liveSymmetryLink, undefined);
  assert.equal(sepOne.nextDoc.objects[twinId].liveSymmetryLink, undefined);

  // Unlink all ("Separar Todos")
  const sepAll = unlinkAllSymmetryPairsInDoc(doc);
  assert.equal(sepAll.unlinkedPairs, 1);
  assert.equal(countLiveSymmetryPairs(sepAll.nextDoc), 0);
});
