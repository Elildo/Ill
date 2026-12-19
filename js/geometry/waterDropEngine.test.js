import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_WATER_DROP_CONFIG,
  WATER_DROP_PRESETS,
  applyWaterDropHandleDrag,
  buildWaterDropLensMapDataUrl,
  canObjectUseWaterDrop,
  computeWaterDropGeometryTransform,
  computeWaterDropHandles,
  createWaterDropFromPreset,
  hasActiveWaterDrop,
  normalizeWaterDropConfig,
  solveWaterDropOptics,
} from './waterDropEngine.js';
import { exportArtboardToSvg } from '../export/svgExporter.js';

function makeSampleCircle(overrides = {}) {
  return {
    id: 'obj_drop_1',
    kind: 'shape',
    shapeKind: 'ellipse',
    name: 'Gota Teste',
    parentId: null,
    artboardId: 'art_1',
    visible: true,
    locked: false,
    opacity: 1,
    blendMode: 'normal',
    transform: { x: 100, y: 120, width: 160, height: 140, rotation: 0, scaleX: 1, scaleY: 1 },
    fill: { type: 'solid', color: '#38BDF8', opacity: 1 },
    stroke: { enabled: true, color: '#0284C7', width: 2, opacity: 1, align: 'center', dash: [] },
    effects: [],
    ...overrides,
  };
}

function makeSampleDoc(obj) {
  return {
    id: 'doc_1',
    name: 'Teste Water Drop',
    activeArtboardId: 'art_1',
    activeLayerId: 'layer_1',
    artboards: [{ id: 'art_1', name: 'Artboard 1', x: 0, y: 0, width: 800, height: 600, background: '#FFFFFF' }],
    layers: [{ id: 'layer_1', name: 'Camada 1', artboardId: 'art_1', parentLayerId: null, visible: true, locked: false, opacity: 1, blendMode: 'normal', objectIds: [obj.id] }],
    objects: { [obj.id]: obj },
    symbols: {},
    patterns: {},
  };
}

test('todos os 8 presets de Water Drop normalizam com segurança dentro dos limites', () => {
  assert.equal(WATER_DROP_PRESETS.length, 8);
  const ids = new Set();
  for (const preset of WATER_DROP_PRESETS) {
    assert.ok(preset.id && preset.name && preset.swatch);
    assert.ok(!ids.has(preset.id));
    ids.add(preset.id);
    const cfg = createWaterDropFromPreset(preset.id);
    assert.equal(cfg.enabled, true);
    assert.equal(cfg.presetId, preset.id);
    assert.ok(cfg.ior >= 1.0 && cfg.ior <= 2.4);
    assert.ok(cfg.transparency >= 0 && cfg.transparency <= 1);
    assert.ok(cfg.heightScale >= 0.35 && cfg.heightScale <= 1.85);
    assert.ok(cfg.widthScale >= 0.35 && cfg.widthScale <= 1.85);
  }
});

test('canObjectUseWaterDrop e hasActiveWaterDrop respeitam tipos suportados e estado enabled', () => {
  const circle = makeSampleCircle();
  assert.equal(canObjectUseWaterDrop(circle), true);
  assert.equal(hasActiveWaterDrop(circle), false);

  const enabled = makeSampleCircle({ waterDrop: createWaterDropFromPreset('dew') });
  assert.equal(hasActiveWaterDrop(enabled), true);

  const disabled = makeSampleCircle({ waterDrop: { ...createWaterDropFromPreset('dew'), enabled: false } });
  assert.equal(hasActiveWaterDrop(disabled), false);

  const lightObj = { id: 'l1', kind: 'light' };
  assert.equal(canObjectUseWaterDrop(lightObj), false);
});

test('sistema de iluminação 2D acopla sombra, reflexo especular e cáustica de forma coerente', () => {
  const localBox = { minX: 0, minY: 0, width: 160, height: 140 };
  const topLeftCfg = normalizeWaterDropConfig({
    ...DEFAULT_WATER_DROP_CONFIG,
    enabled: true,
    lightX: -0.7,
    lightY: -0.7,
    shadowFollowLight: true,
    shadowDistance: 20,
  });
  const bottomRightCfg = normalizeWaterDropConfig({
    ...DEFAULT_WATER_DROP_CONFIG,
    enabled: true,
    lightX: 0.7,
    lightY: 0.7,
    shadowFollowLight: true,
    shadowDistance: 20,
  });

  const oTL = solveWaterDropOptics(topLeftCfg, localBox);
  const oBR = solveWaterDropOptics(bottomRightCfg, localBox);

  // Luz superior esquerda => sombra projeta para inferior direita (+x, +y)
  assert.ok(oTL.shadow.dx > 0 && oTL.shadow.dy > 0);
  // Luz inferior direita => sombra projeta para superior esquerda (-x, -y)
  assert.ok(oBR.shadow.dx < 0 && oBR.shadow.dy < 0);
  // Especular acompanha o lado iluminado
  assert.ok(oTL.primarySpec.cx < oBR.primarySpec.cx);
  assert.ok(oTL.primarySpec.cy < oBR.primarySpec.cy);
  // Geometria preserva dimensões base quando escalas, volume e achatamento são neutros
  const neutralGeom = computeWaterDropGeometryTransform(
    normalizeWaterDropConfig({ enabled: true, widthScale: 1, heightScale: 1, volume: 1, baseFlattening: 0 }),
    localBox
  );
  assert.equal(neutralGeom.sx, 1);
  assert.equal(neutralGeom.sy, 1);
});

test('buildWaterDropLensMapDataUrl gera PNG válido para refração > 0 e null para refração 0', () => {
  const localBox = { minX: 0, minY: 0, width: 160, height: 140 };
  const url = buildWaterDropLensMapDataUrl(createWaterDropFromPreset('lens'), localBox);
  assert.ok(typeof url === 'string' && url.startsWith('data:image/png;base64,'));

  const zeroCfg = normalizeWaterDropConfig({
    ...DEFAULT_WATER_DROP_CONFIG,
    enabled: true,
    refractionIntensity: 0,
    internalDistortion: 0,
  });
  const nullUrl = buildWaterDropLensMapDataUrl(zeroCfg, localBox);
  assert.equal(nullUrl, null);
});

test('computeWaterDropHandles emite as 6 alças diretas e applyWaterDropHandleDrag atualiza parâmetros', () => {
  const obj = makeSampleCircle({ waterDrop: createWaterDropFromPreset('crystal') });
  const doc = makeSampleDoc(obj);
  const localBox = { minX: 0, minY: 0, width: 160, height: 140 };
  const handles = computeWaterDropHandles(obj, doc, localBox);
  const ids = handles.map((h) => h.id).sort();
  assert.deepEqual(ids, ['curvature', 'height', 'light', 'shadow', 'specular', 'width']);

  const taller = applyWaterDropHandleDrag(obj.waterDrop, 'height', { x: 80, y: -35 }, localBox);
  assert.ok(taller.heightScale > obj.waterDrop.heightScale);

  const wider = applyWaterDropHandleDrag(obj.waterDrop, 'width', { x: 220, y: 70 }, localBox);
  assert.ok(wider.widthScale > obj.waterDrop.widthScale);

  const curved = applyWaterDropHandleDrag(obj.waterDrop, 'curvature', { x: 180, y: -20 }, localBox);
  assert.ok(curved.curvature !== obj.waterDrop.curvature);

  const movedSpec = applyWaterDropHandleDrag(obj.waterDrop, 'specular', { x: 110, y: 90 }, localBox);
  assert.ok(movedSpec.specularOffsetX !== 0 || movedSpec.specularOffsetY !== 0);

  const movedLight = applyWaterDropHandleDrag(obj.waterDrop, 'light', { x: 200, y: 70 }, localBox);
  assert.ok(movedLight.lightX > 0.2);

  const largerShadow = applyWaterDropHandleDrag(obj.waterDrop, 'shadow', { x: 210, y: 200 }, localBox);
  assert.ok(largerShadow.shadowSpread >= obj.waterDrop.shadowSpread || largerShadow.shadowDistance >= obj.waterDrop.shadowDistance);
});

function makeSampleBackdropRect(overrides = {}) {
  return {
    id: 'obj_bg_1',
    kind: 'shape',
    shapeKind: 'rect',
    name: 'Fundo Colorido',
    parentId: null,
    artboardId: 'art_1',
    visible: true,
    locked: false,
    opacity: 1,
    blendMode: 'normal',
    transform: { x: 60, y: 80, width: 220, height: 220, rotation: 0, scaleX: 1, scaleY: 1 },
    fill: { type: 'solid', color: '#FF6600', opacity: 1 },
    stroke: { enabled: false, color: '#000000', width: 0, opacity: 1, align: 'center', dash: [] },
    effects: [],
    ...overrides,
  };
}

function makeSampleDocWithObjects(objs) {
  const objects = {};
  const objectIds = [];
  for (const o of objs) {
    objects[o.id] = o;
    objectIds.push(o.id);
  }
  return {
    id: 'doc_1',
    name: 'Teste Water Drop Backdrop',
    activeArtboardId: 'art_1',
    activeLayerId: 'layer_1',
    artboards: [{ id: 'art_1', name: 'Artboard 1', x: 0, y: 0, width: 800, height: 600, background: '#FFFFFF' }],
    layers: [{ id: 'layer_1', name: 'Camada 1', artboardId: 'art_1', parentLayerId: null, visible: true, locked: false, opacity: 1, blendMode: 'normal', objectIds }],
    objects,
    symbols: {},
    patterns: {},
  };
}

test('exportArtboardToSvg gera SVG válido com aberração cromática real sobre objetos atrás sem IDs duplicados ou refs quebradas', () => {
  const bg = makeSampleBackdropRect();
  const obj = makeSampleCircle({
    waterDrop: createWaterDropFromPreset('blue', { keepOriginalFillUnder: true }),
  });
  const doc = makeSampleDocWithObjects([bg, obj]);
  const svg = exportArtboardToSvg(doc, doc.artboards[0]);

  assert.ok(svg.startsWith('<?xml') && svg.includes('<svg'));
  assert.ok(svg.includes(`data-water-drop="${obj.id}"`));
  assert.ok(svg.includes(`data-wd-backdrop="${obj.id}"`));
  assert.ok(svg.includes('data-wd-chroma="radial-rgb-backdrop"'));
  assert.ok(svg.includes('wdflat_'));
  assert.ok(svg.includes('radialGradient'));
  assert.ok(svg.includes('linearGradient'));
  assert.ok(svg.includes('<mask'));
  assert.ok(svg.includes('feGaussianBlur'));
  assert.ok(svg.includes('feDisplacementMap'));
  assert.ok(svg.includes('feColorMatrix'));
  assert.ok(svg.includes('feBlend'));
  assert.ok(svg.includes('color-interpolation-filters="sRGB"'));
  // Sem contornos falsos pintados em RGB neon
  assert.equal(svg.includes('#FF2A3C'), false);
  assert.equal(svg.includes('#22F068'), false);
  assert.equal(svg.includes('#2878FF'), false);

  const idMatches = [...svg.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
  const uniqueIds = new Set(idMatches);
  assert.equal(idMatches.length, uniqueIds.size, `IDs duplicados encontrados no SVG exportado: ${idMatches.join(', ')}`);

  const urlRefs = [...svg.matchAll(/url\(#([^)]+)\)/g)].map((m) => m[1]);
  for (const ref of urlRefs) {
    assert.ok(uniqueIds.has(ref), `Referência SVG url(#${ref}) sem definição correspondente`);
  }
  const hrefRefs = [...svg.matchAll(/\bhref="#([^"]+)"/g)].map((m) => m[1]);
  for (const ref of hrefRefs) {
    assert.ok(uniqueIds.has(ref), `Referência SVG href="#${ref}" sem definição correspondente`);
  }
  // Confirma que o objeto atrás (obj_bg_1) é realmente referenciado pelo backdrop
  assert.ok(hrefRefs.some((r) => r.includes('obj_bg_1')), 'Backdrop deve referenciar o objeto colorido atrás');
});

test('gotas sobrepostas usam proxy flat wdflat_ para evitar recursão infinita de filtros', () => {
  const bg = makeSampleBackdropRect();
  const drop1 = makeSampleCircle({
    id: 'obj_drop_1',
    transform: { x: 100, y: 120, width: 140, height: 140, rotation: 0, scaleX: 1, scaleY: 1 },
    waterDrop: createWaterDropFromPreset('crystal'),
  });
  const drop2 = makeSampleCircle({
    id: 'obj_drop_2',
    transform: { x: 140, y: 140, width: 140, height: 140, rotation: 0, scaleX: 1, scaleY: 1 },
    waterDrop: createWaterDropFromPreset('lens'),
  });
  const svg = exportArtboardToSvg(makeSampleDocWithObjects([bg, drop1, drop2]), { id: 'art_1', name: 'Artboard 1', x: 0, y: 0, width: 800, height: 600, background: '#FFFFFF' });

  const idMatches = [...svg.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
  const uniqueIds = new Set(idMatches);
  assert.equal(idMatches.length, uniqueIds.size);

  const hrefRefs = [...svg.matchAll(/\bhref="#([^"]+)"/g)].map((m) => m[1]);
  assert.ok(hrefRefs.some((r) => r.startsWith('wdflat_') && r.includes('obj_drop_1')));
  for (const ref of hrefRefs) {
    assert.ok(uniqueIds.has(ref), `Referência SVG href="#${ref}" quebrada em gotas sobrepostas`);
  }
});

test('aberração cromática radial (R, G, B) acompanha o formato do objeto e ordena R > G > B', () => {
  // Retângulo largo (não-quadrado): separação deve ser isotrópica em pixels nas bordas X e Y
  const wideBox = { minX: 0, minY: 0, width: 320, height: 80 };
  const wideCfg = createWaterDropFromPreset('liquidGlass', { chromaticAberration: 1.4, chromaticSpread: 1.2 });
  const wideOpt = solveWaterDropOptics(wideCfg, wideBox);
  assert.equal(wideOpt.chromatic.enabled, true);
  assert.ok(wideOpt.chromatic.scaleXR > wideOpt.chromatic.scaleXG);
  assert.ok(wideOpt.chromatic.scaleXG > wideOpt.chromatic.scaleXB);
  assert.ok(wideOpt.chromatic.scaleYR > wideOpt.chromatic.scaleYG);
  assert.ok(wideOpt.chromatic.scaleYG > wideOpt.chromatic.scaleYB);
  // 3 escalas distintas para dispersão de Cauchy no filtro (R desvia menos, B desvia mais)
  assert.ok(wideOpt.chromatic.filterScaleR < wideOpt.chromatic.filterScaleG);
  assert.ok(wideOpt.chromatic.filterScaleG < wideOpt.chromatic.filterScaleB);

  // Aberração 0 desativa o efeito completamente no solver e no SVG exportado
  const bg = makeSampleBackdropRect();
  const offObj = makeSampleCircle({
    waterDrop: createWaterDropFromPreset('clear', { chromaticAberration: 0 }),
  });
  const offOpt = solveWaterDropOptics(offObj.waterDrop, { minX: 0, minY: 0, width: 160, height: 140 });
  assert.equal(offOpt.chromatic.enabled, false);
  const offDoc = makeSampleDocWithObjects([bg, offObj]);
  const offSvg = exportArtboardToSvg(offDoc, offDoc.artboards[0]);
  assert.equal(offSvg.includes('data-wd-chroma="radial-rgb-backdrop"'), false);

  // Presets devem manter chromaticAberration e chromaticSpread dentro dos limites
  for (const p of WATER_DROP_PRESETS) {
    const c = createWaterDropFromPreset(p.id);
    assert.ok(c.chromaticAberration >= 0 && c.chromaticAberration <= 2.5);
    assert.ok(c.chromaticSpread >= 0 && c.chromaticSpread <= 2.0);
  }
});

