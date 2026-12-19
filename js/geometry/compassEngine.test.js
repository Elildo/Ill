import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_COMPASS_CONFIG,
  arcToBezierAnchors,
  buildCompassDraftObjects,
  computeCompassDivisionTicks,
  computeCompassGeometry,
  formatCompassLength,
  hitTestCompassPart,
  normalizeCompassConfig,
  snapCompassAngle,
  swapCompassPivotAndLead,
} from './compassEngine.js';
import { anchorsToSvgPath } from './pathParser.js';
import { exportArtboardToSvg } from '../export/svgExporter.js';

function evalCubic(p0, p1, p2, p3, t) {
  const mt = 1 - t;
  return {
    x: mt * mt * mt * p0.x + 3 * mt * mt * t * p1.x + 3 * mt * t * t * p2.x + t * t * t * p3.x,
    y: mt * mt * mt * p0.y + 3 * mt * mt * t * p1.y + 3 * mt * t * t * p2.y + t * t * t * p3.y,
  };
}

function makeEmptyDoc() {
  return {
    id: 'doc_cmp',
    name: 'Teste Compasso',
    activeArtboardId: 'art_1',
    activeLayerId: 'layer_1',
    artboards: [{ id: 'art_1', name: 'Artboard 1', x: 0, y: 0, width: 800, height: 600, background: '#FFFFFF' }],
    layers: [{ id: 'layer_1', name: 'Camada 1', artboardId: 'art_1', parentLayerId: null, visible: true, locked: false, opacity: 1, blendMode: 'normal', objectIds: [] }],
    objects: {},
    symbols: {},
    patterns: {},
  };
}

test('arcToBezierAnchors gera curvas Bézier cúbicas exatas (< 0.05% erro radial) e comandos C no SVG', () => {
  const cx = 300;
  const cy = 240;
  const r = 120;
  const { anchors, closed } = arcToBezierAnchors(cx, cy, r, 0, 270, { clockwise: true, closeMode: 'none' });
  assert.equal(closed, false);
  assert.equal(anchors.length, 4);

  const d = anchorsToSvgPath(anchors, closed);
  assert.ok(d.includes('C '), `Esperado comando cúbico C no path SVG, recebido: ${d}`);

  for (let i = 0; i < anchors.length - 1; i++) {
    const a = anchors[i];
    const b = anchors[i + 1];
    assert.ok(a.outHandle && b.inHandle, 'Cada segmento de arco deve possuir outHandle e inHandle');
    for (const t of [0.25, 0.5, 0.75]) {
      const pt = evalCubic(a, a.outHandle, b.inHandle, b, t);
      const dist = Math.hypot(pt.x - cx, pt.y - cy);
      const errPct = (Math.abs(dist - r) / r) * 100;
      assert.ok(errPct < 0.05, `Erro radial alto (${errPct.toFixed(4)}%) em t=${t}`);
    }
  }
});

test('modos círculo, setor, corda, concêntricos e divisor constroem geometrias válidas', () => {
  const doc = makeEmptyDoc();

  const circle = buildCompassDraftObjects(doc, { ...DEFAULT_COMPASS_CONFIG, mode: 'circle', radius: 90 });
  assert.equal(circle.objects.length, 1);
  assert.equal(circle.rootObject.closed, true);
  assert.equal(circle.rootObject.anchors.length, 4);

  const sector = buildCompassDraftObjects(doc, { ...DEFAULT_COMPASS_CONFIG, mode: 'sector', startAngle: 0, sweepAngle: 90, enableSectorFill: true });
  assert.equal(sector.rootObject.closed, true);
  assert.equal(sector.rootObject.anchors.length, 3); // start, end, center
  assert.equal(sector.rootObject.fill.type, 'solid');

  const chord = buildCompassDraftObjects(doc, { ...DEFAULT_COMPASS_CONFIG, mode: 'chord', startAngle: 30, sweepAngle: 120 });
  assert.equal(chord.rootObject.closed, true);
  assert.equal(chord.rootObject.anchors.length, 3); // 0, 90, 120

  const concentric = buildCompassDraftObjects(doc, { ...DEFAULT_COMPASS_CONFIG, mode: 'concentric', concentricCount: 4, concentricStep: 20 });
  assert.equal(concentric.rootObject.kind, 'group');
  assert.equal(concentric.rootObject.childIds.length, 4);
  assert.equal(concentric.rootObject.fill.type, 'none');
  assert.equal(concentric.rootObject.stroke.width, 0);
  assert.equal(concentric.rootObject.transform.pivotX, 0.5);

  const ticks = buildCompassDraftObjects(doc, { ...DEFAULT_COMPASS_CONFIG, mode: 'ticks', divisionsCount: 12, sweepAngle: 360 });
  assert.equal(ticks.rootObject.kind, 'group');
  assert.equal(ticks.rootObject.childIds.length, 12);
  assert.equal(ticks.rootObject.fill.type, 'none');
  assert.equal(ticks.rootObject.stroke.width, 0);
  const rawTicks = computeCompassDivisionTicks({ ...DEFAULT_COMPASS_CONFIG, mode: 'ticks', divisionsCount: 12, sweepAngle: 360 });
  assert.equal(rawTicks.length, 12);
});

test('snap angular, troca de pontas (pivô <-> grafite), unidades e hitTest funcionam com precisão', () => {
  assert.equal(snapCompassAngle(14, 15, false), 15);
  assert.equal(snapCompassAngle(22, 15, false), 15);
  assert.equal(snapCompassAngle(23, 15, false), 30);
  assert.equal(snapCompassAngle(356, 0, true), 360 % 360);

  assert.equal(DEFAULT_COMPASS_CONFIG.pinned, false);
  const cfg = normalizeCompassConfig({ centerX: 200, centerY: 200, radius: 100, startAngle: 0, sweepAngle: 120 });
  assert.equal(cfg.pinned, false);
  assert.equal(normalizeCompassConfig({ ...cfg, pinned: true }).pinned, true);
  const swapped = swapCompassPivotAndLead(cfg);
  assert.ok(Math.abs(swapped.centerX - 300) < 0.01);
  assert.ok(Math.abs(swapped.centerY - 200) < 0.01);
  assert.equal(swapped.radius, 100);
  assert.equal(Math.round(swapped.startAngle), 180);

  assert.equal(formatCompassLength(96, 'mm'), '25.4 mm');
  assert.equal(formatCompassLength(96, 'pt'), '72.0 pt');

  const geom = computeCompassGeometry(cfg);
  assert.equal(hitTestCompassPart(cfg, { x: geom.cx, y: geom.cy }, 1), 'pivot');
  assert.equal(hitTestCompassPart(cfg, geom.leadPt, 1), 'lead');
  assert.equal(hitTestCompassPart(cfg, geom.endPt, 1), 'end');
  assert.equal(hitTestCompassPart(cfg, geom.midPt, 1), 'radius');
  assert.equal(hitTestCompassPart(cfg, geom.hingePt, 1), 'hinge');
  assert.equal(hitTestCompassPart(cfg, { x: 9999, y: 9999 }, 1), null);
});

test('exportArtboardToSvg exporta arco/grupo do compasso sem erros nem referências quebradas', () => {
  const doc = makeEmptyDoc();
  const built = buildCompassDraftObjects(doc, {
    ...DEFAULT_COMPASS_CONFIG,
    mode: 'concentric',
    concentricCount: 3,
    sweepAngle: 180,
    drawCenterMark: true,
    strokeColor: '#0EA5E9',
  });
  built.objects.forEach((o) => { doc.objects[o.id] = o; });
  doc.layers[0].objectIds.push(built.rootObject.id);

  const svg = exportArtboardToSvg(doc, doc.artboards[0]);
  assert.ok(svg.startsWith('<?xml') && svg.includes('<svg'));
  assert.ok(svg.includes('C '), 'SVG exportado deve conter curvas Bézier cúbicas');
  assert.ok(svg.includes('#0EA5E9'));
});
