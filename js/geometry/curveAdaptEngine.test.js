import assert from 'node:assert/strict';
import test from 'node:test';
import { findSegmentIntersectionsWorld } from './nodeEngine.js';
import {
  findClosestContourHit,
  findContourIntersections,
  findContourPairIntersections,
  traceContourBetweenHits,
} from './curveAdaptEngine.js';

function makeContour(key, segs, closed = true) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  let totalLen = 0;
  const built = segs.map((s, segIdx) => {
    const sxMin = Math.min(s.p0.x, s.p1.x, s.p2.x, s.p3.x);
    const syMin = Math.min(s.p0.y, s.p1.y, s.p2.y, s.p3.y);
    const sxMax = Math.max(s.p0.x, s.p1.x, s.p2.x, s.p3.x);
    const syMax = Math.max(s.p0.y, s.p1.y, s.p2.y, s.p3.y);
    minX = Math.min(minX, sxMin);
    minY = Math.min(minY, syMin);
    maxX = Math.max(maxX, sxMax);
    maxY = Math.max(maxY, syMax);
    const len = Math.hypot(s.p3.x - s.p0.x, s.p3.y - s.p0.y) || 1;
    const entry = {
      ...s,
      segIdx,
      segLen: len,
      cumStart: totalLen,
      cumEnd: totalLen + len,
      minX: sxMin,
      minY: syMin,
      maxX: sxMax,
      maxY: syMax,
      curvature: s.isCurved ? 0.5 : 0,
    };
    totalLen += len;
    return entry;
  });
  return { contourKey: key, objId: key, subIdx: 0, closed, segs: built, totalLen, minX, minY, maxX, maxY };
}

test('findSegmentIntersectionsWorld finds exact line and cubic intersections', () => {
  const lA = { p0: { x: 0, y: 50 }, p1: { x: 0, y: 50 }, p2: { x: 100, y: 50 }, p3: { x: 100, y: 50 }, isCurved: false };
  const lB = { p0: { x: 50, y: 0 }, p1: { x: 50, y: 0 }, p2: { x: 50, y: 100 }, p3: { x: 50, y: 100 }, isCurved: false };
  const lineHits = findSegmentIntersectionsWorld(lA, lB);
  assert.equal(lineHits.length, 1);
  assert.ok(Math.abs(lineHits[0].pt.x - 50) < 0.5);
  assert.ok(Math.abs(lineHits[0].pt.y - 50) < 0.5);

  const cA = { p0: { x: 0, y: 0 }, p1: { x: 0, y: 120 }, p2: { x: 120, y: 120 }, p3: { x: 120, y: 0 }, isCurved: true };
  const cB = { p0: { x: 0, y: 90 }, p1: { x: 40, y: 90 }, p2: { x: 80, y: 20 }, p3: { x: 120, y: 20 }, isCurved: true };
  const curveHits = findSegmentIntersectionsWorld(cA, cB);
  assert.ok(curveHits.length >= 1 && curveHits.length <= 4, `unexpected hit count: ${curveHits.length}`);
});

test('findSegmentIntersectionsWorld handles identical and near-coincident curves instantaneously', () => {
  const segA = { p0: { x: 0, y: 0 }, p1: { x: 200, y: 0 }, p2: { x: 200, y: 200 }, p3: { x: 0, y: 200 }, isCurved: true };
  const segB = { p0: { x: 0, y: 0 }, p1: { x: 200, y: 0 }, p2: { x: 200, y: 200 }, p3: { x: 0, y: 200 }, isCurved: true };
  const segNear = { p0: { x: 0, y: 0.5 }, p1: { x: 200, y: 0.5 }, p2: { x: 200, y: 200.5 }, p3: { x: 0, y: 200.5 }, isCurved: true };
  const segRev = { p0: { x: 0, y: 200 }, p1: { x: 200, y: 200 }, p2: { x: 200, y: 0 }, p3: { x: 0, y: 0 }, isCurved: true };

  const t0 = performance.now();
  assert.equal(findSegmentIntersectionsWorld(segA, segB).length, 0);
  assert.equal(findSegmentIntersectionsWorld(segA, segNear).length, 0);
  assert.equal(findSegmentIntersectionsWorld(segA, segRev).length, 0);
  assert.ok(performance.now() - t0 < 20);
});

test('findContourIntersections and findClosestContourHit stay fast on overlapping identical curves', () => {
  const seg = { p0: { x: 0, y: 0 }, p1: { x: 200, y: 0 }, p2: { x: 200, y: 200 }, p3: { x: 0, y: 200 }, isCurved: true };
  const cA = makeContour('a:0', [seg, seg, seg, seg]);
  const cB = makeContour('b:0', [seg, seg, seg, seg]);
  const cC = makeContour('c:0', [
    { p0: { x: 0, y: 100 }, p1: { x: 60, y: 100 }, p2: { x: 140, y: 100 }, p3: { x: 200, y: 100 }, isCurved: false },
  ], false);

  const samples = [];
  let inters = [];
  let pairHits = [];
  let hit = null;
  for (let i = 0; i < 3; i++) {
    const t0 = performance.now();
    inters = findContourIntersections([cA, cB, cC]);
    pairHits = findContourPairIntersections(cA, cC);
    hit = findClosestContourHit([cA, cB, cC], { x: 150, y: 100 }, 18, { zoom: 1 });
    samples.push(performance.now() - t0);
  }
  samples.sort((a, b) => a - b);
  const dt = samples[1];

  assert.ok(dt < 150, `contour intersection sweep too slow (median): ${dt.toFixed(1)}ms`);
  assert.ok(inters.length <= 256);
  assert.ok(pairHits.length >= 1);
  assert.ok(hit && hit.pt);
});

test('traceContourBetweenHits traces crossing contours without full-document sweep', () => {
  const cH = makeContour('h:0', [
    { p0: { x: 0, y: 50 }, p1: { x: 0, y: 50 }, p2: { x: 100, y: 50 }, p3: { x: 100, y: 50 }, isCurved: false },
  ], false);
  const cV = makeContour('v:0', [
    { p0: { x: 50, y: 0 }, p1: { x: 50, y: 0 }, p2: { x: 50, y: 100 }, p3: { x: 50, y: 100 }, isCurved: false },
  ], false);

  const hitA = { contourKey: 'h:0', objId: 'h', subIdx: 0, segIdx: 0, t: 0.1, pt: { x: 10, y: 50 }, tangent: { x: 1, y: 0 } };
  const hitB = { contourKey: 'v:0', objId: 'v', subIdx: 0, segIdx: 0, t: 0.9, pt: { x: 50, y: 90 }, tangent: { x: 0, y: 1 } };

  const trace = traceContourBetweenHits([cH, cV], hitA, hitB);
  assert.ok(trace);
  assert.equal(trace.crossContour, true);
  assert.ok(Math.abs(trace.intersectionPt.x - 50) < 0.5);
  assert.ok(Math.abs(trace.intersectionPt.y - 50) < 0.5);
});
