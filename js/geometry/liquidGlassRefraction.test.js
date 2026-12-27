import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';

import {
  createLayerObject,
  createLightObject,
  createShapeObject,
} from '../core/objectManager.js';
import {
  buildGlassLensNormalMapDataUrl,
  buildLiquidGlassFilterSpec,
  computeGlassThermalState,
  computeHarmonicDispersion,
  computeHarmonicLensScale,
  computeObjectLocalTightBox,
  computeRefractedBackgroundLights,
  computeSnellGain,
  encodeRgbaToPngDataUrl,
  evaluateOpticalEquation,
  getCachedGlassLensNormalMapDataUrl,
  LIQUID_GLASS_PRESETS,
  normalizeLiquidGlassConfig,
  solveSnellSurfaceRefraction,
} from './liquidGlassEngine.js';
import {
  computeLightField2D,
  extractArtboardObstacles,
} from './lighting2dEngine.js';
import { buildArtboardLightingExportSvg } from '../renderer/lightingSvgComposer.js';
import { exportArtboardToSvg } from '../export/svgExporter.js';

function makeTestDoc() {
  const artboard = {
    id: 'art_1',
    name: 'Prancheta 1',
    x: 0,
    y: 0,
    width: 800,
    height: 600,
    background: '#0F172A',
  };
  const layer = createLayerObject({
    id: 'lyr_1',
    name: 'Camada 1',
    artboardId: artboard.id,
  });

  // 1. Background luminous glowing gradient orb behind the lens
  const glowOrb = createShapeObject('circle', artboard.id, layer.id, 180, 200, 140, 140, 'Glow Orb');
  glowOrb.fill = {
    ...glowOrb.fill,
    type: 'radial',
    gradientStops: [
      { id: 's1', offset: 0, color: '#FEF08A', opacity: 1 },
      { id: 's2', offset: 1, color: '#F97316', opacity: 1 },
    ],
  };
  glowOrb.effects = [
    { id: 'fx_1', type: 'outerGlow', enabled: true, color: '#FACC15', blur: 24, opacity: 0.9 },
  ];

  // 2. Host shape acting as a cyan 2D Light emitter behind the lens
  const emitterHost = createShapeObject('circle', artboard.id, layer.id, 240, 250, 70, 70, 'Neon Emitter');
  emitterHost.fill = { ...emitterHost.fill, type: 'solid', color: '#38BDF8', opacity: 1 };

  const lightObj = createLightObject(artboard.id, layer.id, 275, 285, {
    color: '#38BDF8',
    radius: 360,
    intensity: 145,
    ambientDarkness: 0.65,
    dispersion: 65,
    hostObjectId: emitterHost.id,
  });

  // 3. Liquid Glass lens placed in front of both light & luminous background objects
  const glassLens = createShapeObject('circle', artboard.id, layer.id, 300, 210, 200, 200, 'Liquid Glass Lens');
  glassLens.fill = { ...glassLens.fill, type: 'solid', color: '#FFFFFF', opacity: 1 };
  glassLens.liquidGlass = {
    ...LIQUID_GLASS_PRESETS[0].config,
    enabled: true,
    keepObjectFill: false,
    lightRefraction: 1.05,
    refraction: 24,
    dispersion: 0.65,
  };

  layer.objectIds = [glowOrb.id, emitterHost.id, lightObj.id, glassLens.id];

  return {
    doc: {
      id: 'doc_test',
      name: 'Teste Liquid Glass Refração',
      activeArtboardId: artboard.id,
      artboards: [artboard],
      layers: [layer],
      objects: {
        [glowOrb.id]: glowOrb,
        [emitterHost.id]: emitterHost,
        [lightObj.id]: lightObj,
        [glassLens.id]: glassLens,
      },
      variables: [],
      patterns: {},
      symbols: {},
    },
    artboard,
    layer,
    glowOrb,
    emitterHost,
    lightObj,
    glassLens,
  };
}

function decodePngPixels(dataUrl) {
  assert.ok(dataUrl.startsWith('data:image/png;base64,'));
  const buf = Buffer.from(dataUrl.slice('data:image/png;base64,'.length), 'base64');
  // Validate PNG signature
  assert.deepEqual(buf.subarray(0, 8), Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  let offset = 8;
  let width = 0;
  let height = 0;
  const idatChunks = [];
  while (offset + 8 <= buf.length) {
    const len = buf.readUInt32BE(offset);
    const type = buf.subarray(offset + 4, offset + 8).toString('ascii');
    const payload = buf.subarray(offset + 8, offset + 8 + len);
    if (type === 'IHDR') {
      width = payload.readUInt32BE(0);
      height = payload.readUInt32BE(4);
    } else if (type === 'IDAT') {
      idatChunks.push(payload);
    } else if (type === 'IEND') {
      break;
    }
    offset += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idatChunks));
  const stride = 1 + width * 4;
  assert.equal(raw.length, stride * height);
  return { width, height, raw, stride };
}

test('normalizeLiquidGlassConfig clamps lightRefraction/ior and includes preset defaults', () => {
  const def = normalizeLiquidGlassConfig({ enabled: true });
  assert.equal(def.lightRefraction, 1.45);
  assert.equal(def.ior, 1.52);

  const clampedHigh = normalizeLiquidGlassConfig({ enabled: true, lightRefraction: 4.5, ior: 12.0 });
  assert.equal(clampedHigh.lightRefraction, 2.5);
  assert.equal(clampedHigh.ior, 8.0);

  const midHigh = normalizeLiquidGlassConfig({ enabled: true, ior: 4.0 });
  assert.equal(midHigh.ior, 4.0);

  const subUnity = normalizeLiquidGlassConfig({ enabled: true, ior: 0.5 });
  assert.equal(subUnity.ior, 0.5);

  const clampedLow = normalizeLiquidGlassConfig({ enabled: true, lightRefraction: -1, ior: -1.0 });
  assert.equal(clampedLow.lightRefraction, 0);
  assert.equal(clampedLow.ior, 0.0);

  for (const preset of LIQUID_GLASS_PRESETS) {
    assert.ok(preset.config.lightRefraction > 0 && preset.config.lightRefraction <= 2.5);
    assert.ok(preset.config.ior >= 0.0 && preset.config.ior <= 8.0);
  }
});

test('solveSnellSurfaceRefraction satisfies n1*sin(thetaI) = n2*sin(thetaT), zero bend at n2=1, and Fresnel reflectance', () => {
  const airRay = solveSnellSurfaceRefraction(1.5, 0.5, 1.0, 1.0);
  assert.equal(airRay.rx, 0);
  assert.equal(airRay.ry, 0);
  assert.equal(airRay.fresnelReflectance, 0);
  assert.ok(Math.abs(airRay.thetaI - airRay.thetaT) < 1e-6);

  const crown = solveSnellSurfaceRefraction(1.2, 0.0, 1.52, 1.0);
  assert.ok(Math.abs(Math.sin(crown.thetaI) - 1.52 * Math.sin(crown.thetaT)) < 1e-6, 'Snell ratio mismatch');
  assert.ok(crown.rx > 0, 'convex bevel slope bends ray inward (+X)');
  assert.ok(crown.fresnelReflectance > 0.04 && crown.fresnelReflectance < 0.25);

  const diamond = solveSnellSurfaceRefraction(1.2, 0.0, 2.40, 1.0);
  assert.ok(Math.abs(Math.sin(diamond.thetaI) - 2.40 * Math.sin(diamond.thetaT)) < 1e-6);
  assert.ok(diamond.rx > crown.rx, 'higher Snell IOR should refract ray more strongly');

  const ultra = solveSnellSurfaceRefraction(1.2, 0.0, 8.0, 1.0);
  assert.ok(Math.abs(Math.sin(ultra.thetaI) - 8.0 * Math.sin(ultra.thetaT)) < 1e-6);
  assert.ok(ultra.rx > diamond.rx, 'IOR 8.0 should bend stronger than diamond');
  assert.ok(Number.isFinite(ultra.fresnelReflectance) && ultra.fresnelReflectance > 0.5);

  const exoticZero = solveSnellSurfaceRefraction(1.2, 0.0, 0.0, 1.0);
  assert.ok(Number.isFinite(exoticZero.rx) && Number.isFinite(exoticZero.fresnelReflectance));
});

test('encodeRgbaToPngDataUrl and buildGlassLensNormalMapDataUrl generate valid curved normal maps', () => {
  const px = new Uint8Array([255, 0, 128, 255, 0, 255, 128, 255]);
  const sampleUrl = encodeRgbaToPngDataUrl(2, 1, px);
  const decodedSample = decodePngPixels(sampleUrl);
  assert.equal(decodedSample.width, 2);
  assert.equal(decodedSample.height, 1);
  assert.equal(decodedSample.raw[1], 255);
  assert.equal(decodedSample.raw[5], 0);

  const { doc, glassLens } = makeTestDoc();
  const localBox = computeObjectLocalTightBox(glassLens, doc);
  const lensUrl = buildGlassLensNormalMapDataUrl(glassLens, doc, localBox);
  assert.ok(lensUrl);
  const lensPng = decodePngPixels(lensUrl);
  assert.equal(lensPng.width, 64);
  assert.equal(lensPng.height, 64);

  // Center pixel should be near neutral (128, 128)
  const midRow = 32;
  const midCol = 32;
  const centerIdx = midRow * lensPng.stride + 1 + midCol * 4;
  const cr = lensPng.raw[centerIdx];
  const cg = lensPng.raw[centerIdx + 1];
  assert.ok(Math.abs(cr - 128) <= 8, `center R expected near 128, got ${cr}`);
  assert.ok(Math.abs(cg - 128) <= 8, `center G expected near 128, got ${cg}`);

  // Left rim inside bevel (~16% in along row 32) vs right rim should have opposing horizontal X normal gradients
  const leftIdx = midRow * lensPng.stride + 1 + 9 * 4;
  const rightIdx = midRow * lensPng.stride + 1 + 54 * 4;
  const lr = lensPng.raw[leftIdx];
  const rr = lensPng.raw[rightIdx];
  assert.ok(Math.abs(lr - rr) > 40, `expected left (${lr}) vs right (${rr}) lens bevel X normals to diverge`);

  // Outer bevel pixel (col 2, closer to border) must bend strictly more strongly than inner bevel pixel (col 12)
  const outerLeftIdx = midRow * lensPng.stride + 1 + 2 * 4;
  const innerLeftIdx = midRow * lensPng.stride + 1 + 12 * 4;
  const olr = lensPng.raw[outerLeftIdx];
  const ilr = lensPng.raw[innerLeftIdx];
  assert.ok(olr > ilr && olr < 254, `expected smooth non-saturated edge acceleration: outer=${olr}, inner=${ilr}`);

  // Increasing edgeRefraction intensifies bevel normal deflection
  const lowEdgeLens = { ...glassLens, liquidGlass: { ...glassLens.liquidGlass, edgeRefraction: 0.4 } };
  const highEdgeLens = { ...glassLens, liquidGlass: { ...glassLens.liquidGlass, edgeRefraction: 3.2 } };
  const lowPng = decodePngPixels(buildGlassLensNormalMapDataUrl(lowEdgeLens, doc, localBox));
  const highPng = decodePngPixels(buildGlassLensNormalMapDataUrl(highEdgeLens, doc, localBox));
  assert.ok(Math.abs(highPng.raw[leftIdx] - 128) > Math.abs(lowPng.raw[leftIdx] - 128), 'higher edgeRefraction should steepen bevel normal deflection');
});

test('buildLiquidGlassFilterSpec emits curved normal feImage with neutral #808080 padding, Cauchy chromatic RGB dispersion, and light scatter bloom', () => {
  const { doc, glassLens } = makeTestDoc();
  const localBox = computeObjectLocalTightBox(glassLens, doc);
  const lensMapDataUrl = buildGlassLensNormalMapDataUrl(glassLens, doc, localBox);
  assert.equal(getCachedGlassLensNormalMapDataUrl(glassLens, doc, localBox), lensMapDataUrl);

  const cfg = normalizeLiquidGlassConfig(glassLens.liquidGlass);
  const spec = buildLiquidGlassFilterSpec(cfg, localBox, false, { lensMapDataUrl });

  const tags = spec.primitives.map((p) => p.tag);
  assert.ok(tags.includes('feFlood'));
  assert.ok(tags.includes('feImage'));
  assert.ok(tags.includes('feComposite'));
  assert.ok(tags.includes('feDisplacementMap'));
  assert.ok(tags.includes('feComponentTransfer'));

  const neutralPad = spec.primitives.find((p) => p.tag === 'feFlood' && p.attrs.result === 'lg_lens_neutral');
  assert.equal(neutralPad?.attrs['flood-color'], '#808080');

  const feImages = spec.primitives.filter((p) => p.tag === 'feImage');
  assert.ok(feImages.some((p) => String(p.attrs.href || '').startsWith('data:image/png;base64,')));

  const dispMaps = spec.primitives.filter((p) => p.tag === 'feDisplacementMap');
  // Chromatic dispersion emits 3 wavelength channels (G, R, B) with Cauchy asymmetry (B shifts further from G than R)
  assert.ok(dispMaps.length >= 3, `expected >= 3 chromatic displacement passes, got ${dispMaps.length}`);
  const scaleG = dispMaps.find((d) => d.attrs.result === 'lg_disp_g_full')?.attrs.scale;
  const scaleR = dispMaps.find((d) => d.attrs.result === 'lg_disp_r_full')?.attrs.scale;
  const scaleB = dispMaps.find((d) => d.attrs.result === 'lg_disp_b_full')?.attrs.scale;
  assert.ok(scaleR < scaleG && scaleG < scaleB, `expected R < G < B scales, got R=${scaleR}, G=${scaleG}, B=${scaleB}`);
  assert.ok((scaleB - scaleG) > (scaleG - scaleR), 'Cauchy dispersion should bend blue further than red relative to green');

  const blends = spec.primitives.filter((p) => p.tag === 'feBlend');
  assert.ok(blends.some((p) => p.attrs.mode === 'screen'));

  // Low-complexity cached preview keeps curved lens map without Perlin feTurbulence flicker
  const fastSpec = buildLiquidGlassFilterSpec(cfg, localBox, true, { lensMapDataUrl });
  assert.ok(!fastSpec.primitives.some((p) => p.tag === 'feTurbulence'));
});

test('computeRefractedBackgroundLights computes refracted lobes & opposite-rim caustic crescents that shift with glass position', () => {
  const { doc, glassLens, lightObj, glowOrb } = makeTestDoc();
  const res1 = computeRefractedBackgroundLights(glassLens, doc);
  assert.ok(res1.sources.length >= 2, 'should detect both 2D light / emitter and luminous background glow orb');
  assert.ok(res1.lobes.length >= 2);
  assert.ok(res1.causticArcs.length >= 2);

  // Confirm source IDs include light and/or luminous orb
  const sourceIds = new Set(res1.sources.map((s) => s.id));
  assert.ok(sourceIds.has(lightObj.id));
  assert.ok(sourceIds.has(glowOrb.id));

  // Move light to the right side of the glass -> opposite caustic rim angle/position must flip across horizontal axis
  const shiftedGlass = {
    ...glassLens,
    transform: { ...glassLens.transform, x: 40, y: 210 },
  };
  const res2 = computeRefractedBackgroundLights(shiftedGlass, {
    ...doc,
    objects: { ...doc.objects, [glassLens.id]: shiftedGlass },
  });
  const arc1 = res1.causticArcs.find((a) => a.id === lightObj.id);
  const arc2 = res2.causticArcs.find((a) => a.id === lightObj.id);
  assert.ok(arc1 && arc2);
  assert.notEqual(arc1.cx, arc2.cx);
  // In res1 light is left of glass center (dirX > 0 -> caustic right of 100); in res2 light is right of glass center (caustic left of 100)
  assert.ok(arc1.cx > 100 && arc2.cx < 100, `expected caustic focus to invert side: res1.cx=${arc1.cx}, res2.cx=${arc2.cx}`);
});

test('lighting2dEngine lets transparent Liquid Glass transmit light and casts exit caustics', () => {
  const { doc, artboard, glassLens, lightObj } = makeTestDoc();
  const obstacles = extractArtboardObstacles(doc, artboard);
  const glassObs = obstacles.find((o) => o.id === glassLens.id);
  assert.ok(glassObs, 'glass obstacle should be extracted');
  assert.equal(glassObs.isLiquidGlass, true);
  assert.equal(glassObs.isTransparentLiquidGlass, true);
  assert.equal(glassObs.blocksRays, false, 'transparent Liquid Glass must not cast opaque shadow wall');

  const field = computeLightField2D(lightObj, obstacles, artboard);
  assert.ok(field.causticLobes.length >= 1, 'should emit exit-side caustic lobes behind illuminated glass');
  assert.ok(field.glassAboveItems.some((g) => g.id === glassLens.id), 'glass should be flagged in glassAboveItems for clean behind-glass masking');
  assert.ok(field.effectiveLightZ < glassObs.zIndex, 'background emitter light should have lower Z than glass');
});

test('buildArtboardLightingExportSvg and exportArtboardToSvg wire behind-glass lighting & caustics with valid IDs', () => {
  const { doc, artboard } = makeTestDoc();
  const used = new Set();
  const alloc = (p) => {
    let c = p.replace(/[^A-Za-z0-9_:-]/g, '_');
    let i = 2;
    while (used.has(c)) c = `${p}_${i++}`;
    used.add(c);
    return c;
  };
  const lightExport = buildArtboardLightingExportSvg(doc, artboard, alloc, 2);
  assert.ok(lightExport.defsMarkup.includes('lg_add_'), 'additive lighting field def should exist');
  assert.ok(lightExport.defsMarkup.includes('lcaus_'), 'exit caustic gradient should be serialized');
  assert.ok(lightExport.lgMeta && Object.keys(lightExport.lgMeta.glassZById).length >= 1);

  const fullSvg = exportArtboardToSvg(doc, artboard);
  assert.ok(fullSvg.includes('<?xml version="1.0"'));
  assert.ok(fullSvg.includes('data-lighting-stage="export"'));

  // Verify every url(#id) and href="#id" resolves to a unique id="..." defined inside the SVG
  const definedIds = new Set();
  const duplicates = [];
  for (const m of fullSvg.matchAll(/\bid="([^"]+)"/g)) {
    if (definedIds.has(m[1])) duplicates.push(m[1]);
    definedIds.add(m[1]);
  }
  assert.deepEqual(duplicates, [], `duplicate SVG IDs found: ${duplicates.join(', ')}`);

  const unresolved = [];
  for (const m of fullSvg.matchAll(/url\(#([^)]+)\)|href="#([^"]+)"/g)) {
    const refId = m[1] || m[2];
    if (refId && !definedIds.has(refId)) unresolved.push(refId);
  }
  assert.deepEqual(unresolved, [], `unresolved SVG references: ${unresolved.join(', ')}`);
});

test('computeGlassThermalState and normalizeLiquidGlassConfig handle 0 to 3000 C regimes cleanly', () => {
  const cold = normalizeLiquidGlassConfig({ enabled: true, temperature: -120 });
  assert.equal(cold.temperature, 0);

  const extreme = normalizeLiquidGlassConfig({
    enabled: true,
    temperature: 4500,
    heatZones: [{ nx: 0.4, ny: 0.6, radiusNorm: 0.35, temp: 3600 }],
  });
  assert.equal(extreme.temperature, 3000);
  assert.equal(extreme.heatZones.length, 1);
  assert.equal(extreme.heatZones[0].temp, 3000);

  const s0 = computeGlassThermalState(0);
  const s650 = computeGlassThermalState(650);
  const s1450 = computeGlassThermalState(1450);
  const s3000 = computeGlassThermalState(3000);

  assert.equal(s0.glowIntensity, 0);
  assert.equal(s0.meltFactor, 0);
  assert.ok(s650.glowIntensity > 0 && s650.glowIntensity < s1450.glowIntensity);
  assert.ok(s1450.glowIntensity < s3000.glowIntensity && s3000.glowIntensity === 1);
  assert.ok(s3000.convectionScale > s1450.convectionScale);
  assert.equal(s3000.phaseId, 'plasma');
});

test('heated Liquid Glass emits thermal convection filter & unique glow/aura SVG export refs', () => {
  const { doc, artboard, glassLens } = makeTestDoc();
  glassLens.liquidGlass = normalizeLiquidGlassConfig({
    ...glassLens.liquidGlass,
    temperature: 1450,
    heatZones: [{ nx: 0.35, ny: 0.45, radiusNorm: 0.32, temp: 2600 }],
  });

  const localBox = computeObjectLocalTightBox(glassLens, doc);
  const heatedSpec = buildLiquidGlassFilterSpec(glassLens.liquidGlass, localBox, false, {
    lensMapDataUrl: buildGlassLensNormalMapDataUrl(glassLens, doc, localBox),
  });
  assert.ok(
    heatedSpec.primitives.some((p) => p.attrs?.result === 'lg_heat_shimmer'),
    'heated glass should emit convective heat shimmer displacement pass'
  );

  const fullSvg = exportArtboardToSvg(doc, artboard);
  assert.ok(fullSvg.includes('lghtaura_'), 'heated glass export should include outer radiative heat aura');
  assert.ok(fullSvg.includes('lghtcore_'), 'heated glass export should include blackbody molten core gradient');

  const definedIds = new Set();
  const duplicates = [];
  for (const m of fullSvg.matchAll(/\bid="([^"]+)"/g)) {
    if (definedIds.has(m[1])) duplicates.push(m[1]);
    definedIds.add(m[1]);
  }
  assert.deepEqual(duplicates, []);

  const unresolved = [];
  for (const m of fullSvg.matchAll(/url\(#([^)]+)\)|href="#([^"]+)"/g)) {
    const refId = m[1] || m[2];
    if (refId && !definedIds.has(refId)) unresolved.push(refId);
  }
  assert.deepEqual(unresolved, []);
});

test('harmonic Snell helpers keep default refraction natural while allowing exaggerated extremes and encode meniscus height in B channel', () => {
  assert.equal(computeSnellGain(1.0), 0);
  assert.ok(Math.abs(computeSnellGain(1.52) - 1.0) < 1e-6);
  const gWater = computeSnellGain(1.33);
  const gDiamond = computeSnellGain(2.4);
  const gUltra = computeSnellGain(8.0);
  const gSub = computeSnellGain(0.5);
  assert.ok(gWater > 0.5 && gWater < 0.9);
  assert.ok(gDiamond > 1.5 && gDiamond < 2.0, `expected physical Snell saturation at diamond, got ${gDiamond}`);
  assert.ok(gUltra > gDiamond && Number.isFinite(gUltra), `expected IOR 8.0 gain > diamond, got ${gUltra}`);
  assert.ok(gSub < 0 && Number.isFinite(gSub), `expected sub-unity diverging gain < 0, got ${gSub}`);

  const mild = computeHarmonicLensScale(24, 1.52, 1.45);
  const strong = computeHarmonicLensScale(46, 1.82, 2.6);
  const extreme = computeHarmonicLensScale(50, 2.4, 4.0);
  const ultra100 = computeHarmonicLensScale(100, 2.4, 4.0);
  const ultra200 = computeHarmonicLensScale(200, 2.4, 4.0);
  const clamped300 = computeHarmonicLensScale(300, 2.4, 4.0);
  assert.ok(mild > 10 && mild < 22, `expected natural default crystal lensScale, got ${mild}`);
  assert.ok(strong > mild * 4, `expected progressive prism boost: strong=${strong}, mild=${mild}`);
  assert.ok(extreme > strong * 1.8, `expected exaggerated max distortion: extreme=${extreme}, strong=${strong}`);
  assert.ok(ultra100 > extreme && ultra200 > ultra100, `expected monotonic scaling 50->100->200: ${extreme}, ${ultra100}, ${ultra200}`);
  assert.equal(clamped300, ultra200);

  assert.ok(computeHarmonicDispersion(0.55) < 0.35);
  assert.equal(computeHarmonicDispersion(2.5), 2.5);

  const { doc, glassLens } = makeTestDoc();
  const localBox = computeObjectLocalTightBox(glassLens, doc);
  const lensPng = decodePngPixels(buildGlassLensNormalMapDataUrl(glassLens, doc, localBox));
  const midRow = 32;
  const edgeB = lensPng.raw[midRow * lensPng.stride + 1 + 0 * 4 + 2];
  const centerB = lensPng.raw[midRow * lensPng.stride + 1 + 32 * 4 + 2];
  assert.ok(centerB >= 245 && edgeB < centerB, `expected meniscus height B channel to rise from rim (${edgeB}) to plateau (${centerB})`);
});

test('evaluateOpticalEquation computes exact Snell, paraxial, hyperbolic, TIR, Fresnel, and Cauchy values', () => {
  const crown = evaluateOpticalEquation({ iorIncident: 1.0, ior: 1.52, snellThetaDeg: 44, snellMode: 'snell', snellGainScale: 1.0, cauchyB: 0.012, fresnelPower: 5.0 });
  assert.equal(crown.isTir, false);
  assert.equal(crown.criticalDeg, null);
  assert.ok(Math.abs(crown.thetaTDeg - 27.2) <= 0.2, `expected ~27.2 deg, got ${crown.thetaTDeg}`);
  assert.ok(crown.cauchyDeltaR < 0 && crown.cauchyDeltaB > 0, 'Cauchy B should split blue higher than red');
  assert.ok(crown.fresnelAtTheta >= crown.fresnelR0);

  const tirCase = evaluateOpticalEquation({ iorIncident: 1.52, ior: 1.0, snellThetaDeg: 60, snellMode: 'snell', tirStrength: 1.0 });
  assert.equal(tirCase.isTir, true);
  assert.ok(tirCase.criticalDeg > 40 && tirCase.criticalDeg < 42, `expected critical angle ~41.1 deg, got ${tirCase.criticalDeg}`);
  assert.equal(tirCase.fresnelAtTheta, 1);

  const parax = evaluateOpticalEquation({ iorIncident: 1.0, ior: 2.0, snellThetaDeg: 40, snellMode: 'paraxial' });
  assert.equal(parax.thetaTDeg, 20);

  const hyp = evaluateOpticalEquation({ iorIncident: 1.0, ior: 2.4, snellThetaDeg: 44, snellMode: 'hyperbolic', snellGainScale: 1.5 });
  assert.ok(hyp.snellGain > crown.snellGain * 2.5);
  assert.ok(hyp.formulaText.includes('sin'));

  const clampedEq = normalizeLiquidGlassConfig({
    enabled: true,
    iorIncident: 12,
    snellThetaDeg: 120,
    snellGainScale: 9,
    cauchyB: 1.5,
    fresnelPower: 25,
    tirStrength: -2,
    snellMode: 'invalid',
  });
  assert.equal(clampedEq.iorIncident, 8.0);
  assert.equal(clampedEq.snellThetaDeg, 89);
  assert.equal(clampedEq.snellGainScale, 4.0);
  assert.equal(clampedEq.cauchyB, 0.25);
  assert.equal(clampedEq.fresnelPower, 12.0);
  assert.equal(clampedEq.tirStrength, 0.0);
  assert.equal(clampedEq.snellMode, 'snell');
});
