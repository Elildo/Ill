import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildSelectionDialPatch,
  normalizeSelectionDialProps,
  readSelectionDialPropertyState,
} from './selectionDialEngine.js';

function makeRowObjs() {
  return [
    { id: 'b', transform: { x: 120, y: 10, width: 60, height: 50 } },
    { id: 'a', transform: { x: 20, y: 10, width: 80, height: 50 } },
    { id: 'c', transform: { x: 230, y: 10, width: 50, height: 50 } },
  ];
}

function makeColObjs() {
  return [
    { id: 'b', transform: { x: 20, y: 100, width: 60, height: 40 } },
    { id: 'a', transform: { x: 20, y: 10, width: 60, height: 50 } },
    { id: 'c', transform: { x: 20, y: 220, width: 60, height: 30 } },
  ];
}

function makeGrid3x4(cols = 3, rows = 4, w = 50, h = 40, gx = 20, gy = 30) {
  const out = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      out.push({
        id: `r${r}c${c}`,
        transform: {
          x: c * (w + gx),
          y: r * (h + gy),
          width: w,
          height: h,
        },
      });
    }
  }
  return out;
}

test('spacingH and spacingV are registered and require at least 2 objects', () => {
  assert.deepEqual(normalizeSelectionDialProps(['spacingH', 'spacingV', 'invalid']), ['spacingH', 'spacingV']);

  const single = [makeRowObjs()[1]];
  const stateH = readSelectionDialPropertyState('spacingH', single);
  const stateV = readSelectionDialPropertyState('spacingV', single);
  assert.equal(stateH.supported, false);
  assert.equal(stateV.supported, false);
  assert.equal(buildSelectionDialPatch('spacingH', 20, single), null);
  assert.equal(buildSelectionDialPatch('spacingV', 20, single), null);
});

test('spacingH reads horizontal neighbor gaps and ignores pure vertical stacks', () => {
  const row = makeRowObjs();
  // Sorted X: a [20..100], b [120..180] (gap=20), c [230..280] (gap=50)
  const st = readSelectionDialPropertyState('spacingH', row);
  assert.equal(st.supported, true);
  assert.equal(st.value, 20);
  assert.equal(st.mixed, true);

  const patch = buildSelectionDialPatch('spacingH', 15, row);
  assert.equal(patch.transformOnly, true);
  assert.equal(patch.liveTransforms.a, undefined); // no left neighbor -> anchored
  assert.equal(patch.liveTransforms.b.x, 115); // 100 + 15
  assert.equal(patch.liveTransforms.c.x, 190); // (115 + 60) + 15

  // Negative gap (overlap)
  const overlap = buildSelectionDialPatch('spacingH', -10, row);
  assert.equal(overlap.liveTransforms.b.x, 90);
  assert.equal(overlap.liveTransforms.c.x, 140);

  // Pure vertical column has NO left/right neighbors -> spacingH is N/A and does not move anything
  const col = makeColObjs();
  assert.equal(readSelectionDialPropertyState('spacingH', col).supported, false);
  assert.equal(buildSelectionDialPatch('spacingH', 15, col), null);
});

test('spacingV reads vertical neighbor gaps and ignores pure horizontal rows', () => {
  const col = makeColObjs();
  // Sorted Y: a [10..60], b [100..140] (gap=40), c [220..250] (gap=80)
  const st = readSelectionDialPropertyState('spacingV', col);
  assert.equal(st.supported, true);
  assert.equal(st.value, 40);
  assert.equal(st.mixed, true);

  const patch = buildSelectionDialPatch('spacingV', 25, col);
  assert.equal(patch.transformOnly, true);
  assert.equal(patch.liveTransforms.a, undefined); // no top neighbor -> anchored
  assert.equal(patch.liveTransforms.b.y, 85); // 60 + 25
  assert.equal(patch.liveTransforms.c.y, 150); // (85 + 40) + 25

  // Pure horizontal row has NO top/bottom neighbors -> spacingV is N/A and does not move anything
  const row = makeRowObjs();
  assert.equal(readSelectionDialPropertyState('spacingV', row).supported, false);
  assert.equal(buildSelectionDialPatch('spacingV', 25, row), null);
});

test('spacingH and spacingV handle 3x4 multi-column/row grids cleanly while anchoring edges without neighbors', () => {
  const grid = makeGrid3x4(3, 4, 50, 40, 20, 30);

  const stH = readSelectionDialPropertyState('spacingH', grid);
  assert.equal(stH.supported, true);
  assert.equal(stH.value, 20);
  assert.equal(stH.mixed, false);

  const patchH = buildSelectionDialPatch('spacingH', 10, grid);
  // Column 0 has no left neighbor -> all 4 rows stay anchored at x=0!
  for (let r = 0; r < 4; r++) {
    assert.equal(patchH.liveTransforms[`r${r}c0`], undefined);
    assert.equal(patchH.liveTransforms[`r${r}c1`].x, 60); // 50 + 10
    assert.equal(patchH.liveTransforms[`r${r}c2`].x, 120); // (60 + 50) + 10
  }

  const stV = readSelectionDialPropertyState('spacingV', grid);
  assert.equal(stV.supported, true);
  assert.equal(stV.value, 30);
  assert.equal(stV.mixed, false);

  const patchV = buildSelectionDialPatch('spacingV', 12, grid);
  // Row 0 has no top neighbor -> all 3 columns stay anchored at y=0!
  for (let c = 0; c < 3; c++) {
    assert.equal(patchV.liveTransforms[`r0c${c}`], undefined);
    assert.equal(patchV.liveTransforms[`r1c${c}`].y, 52); // 40 + 12
    assert.equal(patchV.liveTransforms[`r2c${c}`].y, 104); // (52 + 40) + 12
    assert.equal(patchV.liveTransforms[`r3c${c}`].y, 156); // (104 + 40) + 12
  }
});

test('objects with no neighbor on the left/top are never shifted even in ragged grids', () => {
  const ragged = [
    { id: 'r0c0', transform: { x: 10, y: 10, width: 50, height: 40 } },
    { id: 'r0c1', transform: { x: 90, y: 10, width: 50, height: 40 } },
    { id: 'r1_solo', transform: { x: 200, y: 120, width: 50, height: 40 } },
  ];
  const patchH = buildSelectionDialPatch('spacingH', 20, ragged);
  assert.equal(patchH.liveTransforms.r0c0, undefined);
  assert.equal(patchH.liveTransforms.r0c1.x, 80); // 60 + 20
  assert.equal(patchH.liveTransforms.r1_solo, undefined); // no left neighbor on its row!
});
