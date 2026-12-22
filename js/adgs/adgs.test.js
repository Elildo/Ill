import test from 'node:test';
import assert from 'node:assert/strict';

import { createPathObject } from '../core/objectManager.js';
import { insertVertexOnSegment, normalizePathObjectWorld, removeVertices } from '../geometry/nodeEngine.js';
import { applySubpathsToObject, getSubpaths, shapeToAnchors } from '../geometry/pathParser.js';
import { exportArtboardToSvg } from '../export/svgExporter.js';
import { DEFAULT_ADGS_STOPS, normalizeAdgsConfig, hexToOklab, oklabToRgb } from './adgsColorField.js';
import { adaptObjectGeometry, captureAdgsReference, pointInPolygon } from './adgsGeometryAdapter.js';
import { generateAdaptiveMesh } from './adgsMeshGenerator.js';
import { evaluateInverseMapPoint, solveDeformationField } from './adgsDeformationSolver.js';
import { clearAdgsRenderCache, computeTriangleAverageColor, renderAdgsFillData } from './adgsRenderer.js';
import { prepareOklabStops } from './adgsColorField.js';

function makePathWithAdgs(anchors, closed = true, extraSubpaths = null, adgsOverrides = {}) {
  const subs = extraSubpaths || [{ id: 'sub_0', closed, anchors }];
  const base = createPathObject(subs[0].anchors, closed, 'ab_1', 'layer_1', 'ADGS Test');
  base.id = 'adgs_obj';
  base.transform.x = 50;
  base.transform.y = 50;
  let obj = normalizePathObjectWorld(applySubpathsToObject(base, subs));
  const ref = captureAdgsReference(obj);
  obj = {
    ...obj,
    fillRule: subs.length > 1 ? 'evenodd' : undefined,
    fill: {
      ...obj.fill,
      type: 'deformable',
      adgs: normalizeAdgsConfig({
        enabled: true,
        baseMode: 'linear',
        angle: 90,
        stops: DEFAULT_ADGS_STOPS.map((s) => ({ ...s })),
        ...ref,
        ...adgsOverrides,
      }),
    },
  };
  return obj;
}

function makeSquareAnchors(w = 200, h = 200) {
  return [
    { id: 'v0', x: 0, y: 0, inHandle: null, outHandle: null, type: 'corner' },
    { id: 'v1', x: w, y: 0, inHandle: null, outHandle: null, type: 'corner' },
    { id: 'v2', x: w, y: h, inHandle: null, outHandle: null, type: 'corner' },
    { id: 'v3', x: 0, y: h, inHandle: null, outHandle: null, type: 'corner' },
  ];
}

function moveVertex(obj, vertexId, dx, dy) {
  const subs = getSubpaths(obj).map((sp) => ({
    ...sp,
    anchors: sp.anchors.map((a) => (a.id === vertexId ? { ...a, x: a.x + dx, y: a.y + dy } : { ...a })),
  }));
  return normalizePathObjectWorld(applySubpathsToObject(obj, subs));
}

function getVertexLocal(obj, vertexId) {
  for (const sp of getSubpaths(obj)) {
    const found = sp.anchors.find((a) => a.id === vertexId);
    if (found) return found;
  }
  return null;
}

function sampleBufferPixel(renderData, localX, localY) {
  const { rgba, width, height, bbox } = renderData;
  const px = Math.max(0, Math.min(width - 1, Math.floor(((localX - bbox.minX) / Math.max(1, bbox.width)) * width)));
  const py = Math.max(0, Math.min(height - 1, Math.floor(((localY - bbox.minY) / Math.max(1, bbox.height)) * height)));
  const off = (py * width + px) * 4;
  return { r: rgba[off], g: rgba[off + 1], b: rgba[off + 2], a: rgba[off + 3] };
}

test('OKLab round-trip preserves perceptual color fidelity', () => {
  for (const hex of ['#8752FC', '#3B82F6', '#22C55E', '#FFFFFF', '#000000']) {
    const lab = hexToOklab(hex, 1);
    const rgb = oklabToRgb(lab.L, lab.a, lab.b);
    const expR = parseInt(hex.slice(1, 3), 16);
    const expG = parseInt(hex.slice(3, 5), 16);
    const expB = parseInt(hex.slice(5, 7), 16);
    assert.ok(Math.abs(rgb.r - expR) <= 2, `${hex} R mismatch`);
    assert.ok(Math.abs(rgb.g - expG) <= 2, `${hex} G mismatch`);
    assert.ok(Math.abs(rgb.b - expB) <= 2, `${hex} B mismatch`);
  }
});

test('Test A: Square insert top-middle vertex & drag up/down/left/right transports color field smoothly', () => {
  clearAdgsRenderCache();
  const sq = makePathWithAdgs(makeSquareAnchors(200, 200));
  const baseRender = renderAdgsFillData(sq, null, { includeRgba: true, bypassCache: true });
  assert.ok(baseRender.dataUrl.startsWith('data:image/png;base64,'));
  assert.equal(baseRender.diagnostics.invertedTriangles, 0);

  // Insert vertex on top edge (v0 -> v1 at t=0.5)
  const ins = insertVertexOnSegment(sq, 0, 0, 0.5);
  assert.ok(ins.newVertexId);
  const insertedObj = ins.obj;

  // Verify ZERO sudden jump upon vertex insertion
  const afterInsert = renderAdgsFillData(insertedObj, null, { includeRgba: true, bypassCache: true });
  assert.equal(afterInsert.solution.hasActiveDeformation, false, 'Inserting a vertex must not create fake deformation');

  // Test all 4 drag directions (up, down, left, right)
  const directions = [
    { name: 'up', dx: 0, dy: -65 },
    { name: 'down', dx: 0, dy: 55 },
    { name: 'left', dx: -50, dy: 0 },
    { name: 'right', dx: 50, dy: 0 },
  ];

  for (const dir of directions) {
    const moved = moveVertex(insertedObj, ins.newVertexId, dir.dx, dir.dy);
    const movedRender = renderAdgsFillData(moved, null, { includeRgba: true, bypassCache: true });
    assert.equal(movedRender.solution.hasActiveDeformation, true, `Should detect deformation on ${dir.name}`);

    // The moved vertex itself must map straight back to its original reference coordinate (top center)
    const vNow = getVertexLocal(moved, ins.newVertexId);
    const vRef = moved.fill.adgs.refAnchors[ins.newVertexId];
    const inv = evaluateInverseMapPoint(movedRender.solution, vNow.x, vNow.y);
    assert.ok(Math.hypot(inv.refX - vRef.x, inv.refY - vRef.y) < 1.5, `Inverse map exact at moved vertex (${dir.name})`);

    // Displacement near moved vertex must exceed displacement near distant bottom corners
    const bottomCorner = getVertexLocal(moved, 'v2');
    const invBottom = evaluateInverseMapPoint(movedRender.solution, bottomCorner.x, bottomCorner.y);
    const dispTop = Math.hypot(vNow.x - inv.refX, vNow.y - inv.refY);
    const dispBottom = Math.hypot(bottomCorner.x - invBottom.refX, bottomCorner.y - invBottom.refY);
    assert.ok(dispTop > dispBottom + 15, `Local falloff failed for ${dir.name}: top=${dispTop} bottom=${dispBottom}`);

    // Upward peak pixel should carry the purple stop (#8752FC: R>100, B>200)
    if (dir.name === 'up') {
      const tipPx = sampleBufferPixel(movedRender, vNow.x, vNow.y + 4);
      assert.ok(tipPx.b > 190 && tipPx.r > 100, `Expected purple transported to top peak, got ${JSON.stringify(tipPx)}`);
    }
  }

  // Removing vertex cleans up its reference entry safely
  const rem = removeVertices(insertedObj, [ins.newVertexId], 'connect');
  assert.equal(rem.removedCount, 1);
  assert.equal(ins.newVertexId in rem.obj.fill.adgs.refAnchors, false);
});

test('Test B: Star (concave) generates valid non-inverted mesh and transports colors', () => {
  const starRes = shapeToAnchors({
    kind: 'shape',
    shapeKind: 'star',
    transform: { width: 220, height: 220 },
    shapeProps: { points: 5, innerRadiusRatio: 0.42 },
  });
  const star = makePathWithAdgs(starRes.anchors, true);
  const firstId = getSubpaths(star)[0].anchors[0].id;
  const deformed = moveVertex(star, firstId, 0, -40);
  const res = renderAdgsFillData(deformed, null, { bypassCache: true });
  assert.ok(res.diagnostics.triangleCount >= 12);
  assert.equal(res.diagnostics.invertedTriangles, 0);
  assert.ok(res.dataUrl.startsWith('data:image/png;base64,'));
});

test('Test C: Circle (cubic Bezier) uses adaptive curve subdivision smoothly', () => {
  const circleRes = shapeToAnchors({
    kind: 'shape',
    shapeKind: 'ellipse',
    transform: { width: 200, height: 200 },
  });
  const circle = makePathWithAdgs(circleRes.anchors, true, null, { precision: 0.7 });
  const adapted = adaptObjectGeometry(circle);
  assert.ok(adapted.regions[0].outer.length >= 16, 'Expected adaptive subdivision of cubic circle');
  const firstId = getSubpaths(circle)[0].anchors[0].id;
  const pulled = moveVertex(circle, firstId, 0, -35);
  const res = renderAdgsFillData(pulled, null, { bypassCache: true });
  assert.equal(res.diagnostics.invertedTriangles, 0);
  assert.ok(res.diagnostics.vertexCount > 25);
});

test('Test D: Irregular concave U-shape keeps triangles strictly inside contour', () => {
  const uAnchors = [
    { id: 'u0', x: 0, y: 0 },
    { id: 'u1', x: 60, y: 0 },
    { id: 'u2', x: 60, y: 120 },
    { id: 'u3', x: 140, y: 120 },
    { id: 'u4', x: 140, y: 0 },
    { id: 'u5', x: 200, y: 0 },
    { id: 'u6', x: 200, y: 200 },
    { id: 'u7', x: 0, y: 200 },
  ].map((p) => ({ ...p, inHandle: null, outHandle: null, type: 'corner' }));

  const uObj = makePathWithAdgs(uAnchors, true);
  const adapted = adaptObjectGeometry(uObj);
  const mesh = generateAdaptiveMesh(adapted, uObj.fill.adgs);
  const outer = adapted.regions[0].outer;

  // Verify every triangle centroid stays strictly inside the concave U-shape (never bridges the gap)
  for (const [i0, i1, i2] of mesh.triangles) {
    const cx = (mesh.nodes[i0].x + mesh.nodes[i1].x + mesh.nodes[i2].x) / 3;
    const cy = (mesh.nodes[i0].y + mesh.nodes[i1].y + mesh.nodes[i2].y) / 3;
    assert.ok(pointInPolygon(cx, cy, outer), `Triangle centroid (${cx.toFixed(1)}, ${cy.toFixed(1)}) escaped concavity`);
  }
  const sol = solveDeformationField(mesh, uObj.fill.adgs);
  assert.equal(sol.diagnostics.invertedTriangles, 0);
});

test('Test E: Compound path with hole excludes hole from mesh and preserves even-odd clipping', () => {
  const outer = [
    { id: 'o0', x: 0, y: 0 },
    { id: 'o1', x: 200, y: 0 },
    { id: 'o2', x: 200, y: 200 },
    { id: 'o3', x: 0, y: 200 },
  ].map((p) => ({ ...p, inHandle: null, outHandle: null, type: 'corner' }));
  const hole = [
    { id: 'h0', x: 65, y: 65 },
    { id: 'h1', x: 65, y: 135 },
    { id: 'h2', x: 135, y: 135 },
    { id: 'h3', x: 135, y: 65 },
  ].map((p) => ({ ...p, inHandle: null, outHandle: null, type: 'corner' }));

  const obj = makePathWithAdgs(outer, true, [
    { id: 'outer', closed: true, anchors: outer },
    { id: 'hole', closed: true, anchors: hole },
  ]);
  const adapted = adaptObjectGeometry(obj);
  assert.equal(adapted.regions.length, 1);
  assert.equal(adapted.regions[0].holes.length, 1, 'Inner contour must be classified as a hole');

  const mesh = generateAdaptiveMesh(adapted, obj.fill.adgs);
  const holeRing = adapted.regions[0].holes[0];
  for (const [i0, i1, i2] of mesh.triangles) {
    const cx = (mesh.nodes[i0].x + mesh.nodes[i1].x + mesh.nodes[i2].x) / 3;
    const cy = (mesh.nodes[i0].y + mesh.nodes[i1].y + mesh.nodes[i2].y) / 3;
    assert.equal(pointInPolygon(cx, cy, holeRing), false, `Triangle centroid (${cx.toFixed(1)}, ${cy.toFixed(1)}) leaked into hole`);
  }
});

test('Test F: Multi-vertex simultaneous move satisfies all boundary Dirichlet constraints', () => {
  let obj = makePathWithAdgs(makeSquareAnchors(200, 200));
  const ins = insertVertexOnSegment(obj, 0, 0, 0.5);
  obj = ins.obj;
  obj = moveVertex(obj, 'v0', -20, -25);
  obj = moveVertex(obj, ins.newVertexId, 0, -50);
  obj = moveVertex(obj, 'v1', 25, -20);

  const res = renderAdgsFillData(obj, null, { bypassCache: true });
  for (const id of ['v0', ins.newVertexId, 'v1']) {
    const cur = getVertexLocal(obj, id);
    const ref = obj.fill.adgs.refAnchors[id];
    const inv = evaluateInverseMapPoint(res.solution, cur.x, cur.y);
    assert.ok(Math.hypot(inv.refX - ref.x, inv.refY - ref.y) < 1.5, `Constraint drift for ${id}`);
  }
  assert.equal(res.diagnostics.invertedTriangles, 0);
});

test('Test G & H: Compact History Undo/Redo & JSON persistence round-trip', () => {
  const original = makePathWithAdgs(makeSquareAnchors(200, 200));
  const undoSnap = JSON.stringify(original);
  assert.ok(undoSnap.length < 3000, `Expected compact serialization without mesh, got ${undoSnap.length} bytes`);

  const ins = insertVertexOnSegment(original, 0, 0, 0.5);
  const deformed = moveVertex(ins.obj, ins.newVertexId, 0, -60);
  const redoSnap = JSON.stringify(deformed);

  // Round-trip persistence produces identical PNG data URL
  const r1 = renderAdgsFillData(deformed, null, { bypassCache: true });
  const restoredDeformed = JSON.parse(redoSnap);
  const r2 = renderAdgsFillData(restoredDeformed, null, { bypassCache: true });
  assert.equal(r1.dataUrl, r2.dataUrl, 'Persistence round-trip must produce identical rendered output');

  // Undo restores exact initial reference state
  const restoredUndo = JSON.parse(undoSnap);
  const ru = renderAdgsFillData(restoredUndo, null, { bypassCache: true });
  assert.equal(ru.solution.hasActiveDeformation, false);
});

test('Test I: SVG export embeds seamless ADGS pattern and NEVER exports mesh helper overlay', () => {
  const obj = makePathWithAdgs(makeSquareAnchors(200, 200), true, null, { showMesh: true });
  const ins = insertVertexOnSegment(obj, 0, 0, 0.5);
  const deformed = moveVertex(ins.obj, ins.newVertexId, 0, -50);

  const doc = {
    meta: { title: 'ADGS Export Test' },
    artboards: [{ id: 'ab_1', name: 'Artboard 1', x: 0, y: 0, width: 400, height: 400, background: '#1E2028' }],
    layers: [{ id: 'layer_1', name: 'Layer 1', artboardId: 'ab_1', visible: true, locked: false, opacity: 1, objectIds: [deformed.id] }],
    objects: { [deformed.id]: deformed },
    patterns: {},
    variables: [],
  };

  const svg = exportArtboardToSvg(doc, doc.artboards[0]);
  assert.ok(svg.includes('data-adgs-pattern="true"'), 'Exported SVG must contain ADGS pattern definition');
  assert.ok(svg.includes('data:image/png;base64,'), 'Exported ADGS pattern must embed lossless PNG data URL');
  assert.ok(svg.includes(`url(#fill_${deformed.id})`), 'Exported vector path must reference ADGS pattern');
  assert.equal(svg.includes('data-adgs-mesh'), false, 'Exported SVG must NEVER include auxiliary mesh wireframe');
});

test('Test J: Performance benchmark across simple, medium, and heavy shapes + LRU cache hit', () => {
  clearAdgsRenderCache();

  // Simple: square
  const sq = moveVertex(insertVertexOnSegment(makePathWithAdgs(makeSquareAnchors(200, 200), true, null, { precision: 0.4 }), 0, 0, 0.5).obj, 'v0', -10, -20);
  // Medium: circle
  const circle = makePathWithAdgs(
    shapeToAnchors({ kind: 'shape', shapeKind: 'ellipse', transform: { width: 220, height: 220 } }).anchors,
    true,
    null,
    { precision: 0.65 }
  );
  // Heavy: star with inner hole at high precision
  const outer = shapeToAnchors({ kind: 'shape', shapeKind: 'star', transform: { width: 280, height: 280 }, shapeProps: { points: 8, innerRadiusRatio: 0.5 } }).anchors;
  const hole = [
    { id: 'h0', x: 110, y: 110 },
    { id: 'h1', x: 110, y: 170 },
    { id: 'h2', x: 170, y: 170 },
    { id: 'h3', x: 170, y: 110 },
  ].map((p) => ({ ...p, inHandle: null, outHandle: null, type: 'corner' }));
  const heavy = makePathWithAdgs(outer, true, [
    { id: 'outer', closed: true, anchors: outer },
    { id: 'hole', closed: true, anchors: hole },
  ], { precision: 0.9 });

  for (const [label, item] of [['simple', sq], ['medium', circle], ['heavy', heavy]]) {
    const first = renderAdgsFillData(item, null, { bypassCache: false });
    const second = renderAdgsFillData(item, null, { bypassCache: false });
    assert.equal(second.cacheHit, true, `Expected LRU cache hit for ${label}`);
    assert.ok(first.diagnostics.totalMs < 2000, `${label} took too long: ${first.diagnostics.totalMs}ms`);
    console.log(
      `[ADGS bench ${label}] ${first.diagnostics.vertexCount}v/${first.diagnostics.triangleCount}t ` +
      `mesh=${first.diagnostics.meshMs}ms solve=${first.diagnostics.solveMs}ms render=${first.diagnostics.renderMs}ms total=${first.diagnostics.totalMs}ms ` +
      `minDetJ=${first.diagnostics.minJacobianDet}`
    );
  }
});

test('blockAverage fills each mesh triangle uniformly with the average of mixed colors inside it', () => {
  clearAdgsRenderCache();
  const base = makePathWithAdgs(makeSquareAnchors(200, 200), true, null, {
    precision: 0.25,
    blockAverage: false,
    stops: [
      { offset: 0, color: '#FF0000', opacity: 1 },
      { offset: 1, color: '#0000FF', opacity: 1 },
    ],
  });
  const smoothRender = renderAdgsFillData(base, null, { includeRgba: true, bypassCache: false });

  const blockObj = {
    ...base,
    fill: {
      ...base.fill,
      adgs: { ...base.fill.adgs, blockAverage: true },
    },
  };
  const blockRender = renderAdgsFillData(blockObj, null, { includeRgba: true, bypassCache: false });
  assert.equal(blockRender.cacheHit, false, 'blockAverage toggle must produce a distinct cache key');
  assert.notEqual(blockRender.dataUrl, smoothRender.dataUrl, 'Block average render must differ from smooth gradient');

  // Verify the mean color of a triangle spanning the red-to-blue mix sits strictly between red and blue
  const cfg = blockObj.fill.adgs;
  const labStops = prepareOklabStops(cfg.stops);
  const avgMixed = computeTriangleAverageColor(0, 0, 200, 0, 100, 200, blockRender.refBBox, cfg, labStops);
  assert.ok(avgMixed.r > 50 && avgMixed.r < 240, `Expected mixed R between red and blue, got ${avgMixed.r}`);
  assert.ok(avgMixed.b > 50 && avgMixed.b < 240, `Expected mixed B between red and blue, got ${avgMixed.b}`);

  // Pick a large interior triangle and verify two distinct interior points share the EXACT same RGBA color
  const { mesh, refNodesX, refNodesY } = blockRender.solution;
  let checked = false;
  for (const [i0, i1, i2] of mesh.triangles) {
    const n0 = mesh.nodes[i0], n1 = mesh.nodes[i1], n2 = mesh.nodes[i2];
    const area = Math.abs((n1.x - n0.x) * (n2.y - n0.y) - (n1.y - n0.y) * (n2.x - n0.x));
    if (area < 1200) continue;
    const pA = { x: n0.x * 0.5 + n1.x * 0.25 + n2.x * 0.25, y: n0.y * 0.5 + n1.y * 0.25 + n2.y * 0.25 };
    const pB = { x: n0.x * 0.2 + n1.x * 0.45 + n2.x * 0.35, y: n0.y * 0.2 + n1.y * 0.45 + n2.y * 0.35 };
    const colA = sampleBufferPixel(blockRender, pA.x, pA.y);
    const colB = sampleBufferPixel(blockRender, pB.x, pB.y);
    assert.deepEqual(colA, colB, 'Points strictly inside the same mesh block must share the exact average color');
    const exp = computeTriangleAverageColor(refNodesX[i0], refNodesY[i0], refNodesX[i1], refNodesY[i1], refNodesX[i2], refNodesY[i2], blockRender.refBBox, cfg, labStops);
    assert.deepEqual(colA, exp, 'Block pixel color must match computed OKLab average color');
    checked = true;
    break;
  }
  assert.ok(checked, 'Expected to inspect at least one interior triangle block');

  // Verify SVG export works cleanly with blockAverage enabled and never exports mesh overlay
  const doc = {
    meta: { title: 'ADGS Block Average Export' },
    artboards: [{ id: 'ab_1', name: 'Artboard 1', x: 0, y: 0, width: 300, height: 300, background: '#1E2028' }],
    layers: [{ id: 'layer_1', name: 'Layer 1', artboardId: 'ab_1', visible: true, locked: false, opacity: 1, objectIds: [blockObj.id] }],
    objects: { [blockObj.id]: blockObj },
    patterns: {},
    variables: [],
  };
  const svg = exportArtboardToSvg(doc, doc.artboards[0]);
  assert.ok(svg.includes('data-adgs-pattern="true"'));
  assert.ok(svg.includes('data-adgs-vector-blocks="true"'), 'blockAverage export should emit infinite-resolution vector polygons');
  assert.ok(svg.includes('<polygon points='), 'blockAverage SVG export must contain crisp vector polygons');
  assert.equal(svg.includes('data-adgs-mesh'), false);
});

test('export mode upgrades mesh density and targets true 4K (3840px) resolution without slowing interactive preview', () => {
  clearAdgsRenderCache();
  const obj = makePathWithAdgs(makeSquareAnchors(200, 200), true, null, { precision: 0.6 });
  const preview = renderAdgsFillData(obj, null, { forExport: false, bypassCache: true });
  const exp = renderAdgsFillData(obj, null, { forExport: true, skipRaster: true, bypassCache: true });

  assert.equal(preview.cfg.exportResolution, '4k');
  assert.ok(preview.width >= 220 && preview.width <= 768, `Expected responsive preview width, got ${preview.width}`);
  assert.equal(exp.targetWidth, 3840, `Expected 4K target export width, got ${exp.targetWidth}`);
  assert.equal(exp.targetHeight, 3840, `Expected 4K target export height, got ${exp.targetHeight}`);
  assert.ok(
    exp.diagnostics.triangleCount > preview.diagnostics.triangleCount,
    `Expected denser export mesh (${exp.diagnostics.triangleCount} > ${preview.diagnostics.triangleCount})`
  );

  // Smooth SVG export advertises 4K target resolution in pattern metadata and never emits helper mesh
  const doc = {
    meta: { title: 'ADGS 4K Export' },
    artboards: [{ id: 'ab_1', name: 'Artboard 1', x: 0, y: 0, width: 300, height: 300, background: '#1E2028' }],
    layers: [{ id: 'layer_1', name: 'Layer 1', artboardId: 'ab_1', visible: true, locked: false, opacity: 1, objectIds: [obj.id] }],
    objects: { [obj.id]: obj },
    patterns: {},
    variables: [],
  };
  const svg = exportArtboardToSvg(doc, doc.artboards[0]);
  assert.ok(svg.includes('data-adgs-res="3840x3840"'), 'Smooth SVG export should target 4K 3840x3840 resolution');
  assert.equal(svg.includes('data-adgs-mesh'), false);
});

test('blockLiquidGlass applies per-block optical bevel/refraction/specular shading and exports cleanly', () => {
  clearAdgsRenderCache();
  const baseSmooth = makePathWithAdgs(makeSquareAnchors(200, 200), true, null, {
    precision: 0.3,
    blockAverage: false,
    blockLiquidGlass: false,
  });
  const rSmooth = renderAdgsFillData(baseSmooth, null, { includeRgba: true, bypassCache: false });

  const glassSmooth = {
    ...baseSmooth,
    fill: {
      ...baseSmooth.fill,
      adgs: {
        ...baseSmooth.fill.adgs,
        blockLiquidGlass: true,
        blockGlassIntensity: 0.85,
        blockGlassBevel: 0.32,
        blockGlassSpecular: 1.0,
        blockGlassRefraction: 0.65,
        blockGlassLightAngle: -45,
      },
    },
  };
  const rGlassSmooth = renderAdgsFillData(glassSmooth, null, { includeRgba: true, bypassCache: false });
  assert.equal(rGlassSmooth.cacheHit, false, 'blockLiquidGlass must produce a distinct cache key');
  assert.notEqual(rGlassSmooth.dataUrl, rSmooth.dataUrl, 'Per-block Liquid Glass must visibly alter rendered pixels');

  const glassAvg = {
    ...glassSmooth,
    fill: {
      ...glassSmooth.fill,
      adgs: { ...glassSmooth.fill.adgs, blockAverage: true },
    },
  };
  const rGlassAvg = renderAdgsFillData(glassAvg, null, { includeRgba: true, bypassCache: false });
  assert.notEqual(rGlassAvg.dataUrl, rGlassSmooth.dataUrl, 'Combining blockAverage + blockLiquidGlass must render faceted glass tiles');

  // Verify SVG export for both smooth liquid glass (4K raster) and blockAverage liquid glass (vector facets)
  const docSmooth = {
    meta: { title: 'ADGS Block Glass Smooth' },
    artboards: [{ id: 'ab_1', name: 'Artboard 1', x: 0, y: 0, width: 300, height: 300, background: '#1E2028' }],
    layers: [{ id: 'layer_1', name: 'Layer 1', artboardId: 'ab_1', visible: true, locked: false, opacity: 1, objectIds: [glassSmooth.id] }],
    objects: { [glassSmooth.id]: glassSmooth },
    patterns: {},
    variables: [],
  };
  const svgSmooth = exportArtboardToSvg(docSmooth, docSmooth.artboards[0]);
  assert.ok(svgSmooth.includes('data-adgs-block-glass="true"'));
  assert.ok(svgSmooth.includes('data-adgs-res="3840x3840"'));
  assert.equal(svgSmooth.includes('data-adgs-mesh'), false);

  const docAvg = {
    ...docSmooth,
    objects: { [glassAvg.id]: glassAvg },
  };
  const svgAvg = exportArtboardToSvg(docAvg, docAvg.artboards[0]);
  assert.ok(svgAvg.includes('data-adgs-vector-blocks="true"'));
  assert.ok(svgAvg.includes('data-adgs-block-glass="true"'));
  assert.ok(svgAvg.includes('<linearGradient id="'), 'Vector blockAverage liquid glass export must emit sheen gradients');
  assert.ok(svgAvg.includes('<line '), 'Vector blockAverage liquid glass export must emit directional rim highlights');
  assert.equal(svgAvg.includes('data-adgs-mesh'), false);
});

