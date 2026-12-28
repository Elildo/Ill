import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildEasingPreviewPath,
  evaluateEasing,
  formatCssTimingFunction,
  solveCubicBezier,
} from './animationEasings.js';
import {
  coerceParamValue,
  createEmptyArtboardAnimation,
  findParamDescriptor,
  getObjectParameterGroups,
  getValueAtPath,
  normalizeArtboardAnimation,
  setValueAtPath,
} from './animationSchema.js';
import {
  applyPresetToObject,
  applyTextReveal,
  clearObjectAnimation,
  clearTrack,
  computeAnimatedTransformString,
  computePivotShiftCompensation,
  deleteKeyframe,
  evaluateArtboardAtTime,
  getAnimationStats,
  getEffectivePropertyValue,
  getKeyframeAtTime,
  getObjectPivotPoint,
  interpolateColor,
  interpolatePathD,
  interpolateWidthProfile,
  moveKeyframe,
  objectLocalToWorld,
  resampleSubpathToCount,
  stepPlayheadTime,
  updateKeyframeEasing,
  upsertKeyframe,
  worldPointToObjectLocal,
} from './animationEngine.js';
import {
  exportAnimationToCss,
  exportAnimationToJson,
  exportAnimationToSmilSnippet,
} from './animationExporter.js';
import {
  applyWidthProfilePreset,
  buildVariableWidthOutlinePath,
} from '../geometry/widthProfileEngine.js';
import {
  encodeEbmlSize,
  muxWebmVideo,
  patchWebmDurationInPlace,
} from './webmMuxer.js';
import { buildFrameTimeline } from './animationVideoExporter.js';
import { createObjectsOnPathInDoc } from '../geometry/objectsOnPathEngine.js';

function createSampleDoc() {
  return {
    name: 'Teste Animacao',
    artboards: [
      { id: 'ab_1', name: 'Principal', x: 0, y: 0, width: 1080, height: 1080 },
      { id: 'ab_2', name: 'Secundaria', x: 1200, y: 0, width: 800, height: 600 },
    ],
    objects: {
      shape_1: {
        id: 'shape_1',
        artboardId: 'ab_1',
        kind: 'shape',
        shapeKind: 'roundedRect',
        name: 'Cartão Glass',
        opacity: 1,
        visible: true,
        blendMode: 'normal',
        cornerRadius: 24,
        transform: {
          x: 100,
          y: 200,
          width: 300,
          height: 180,
          rotation: 0,
          scaleX: 1,
          scaleY: 1,
          skewX: 0,
          skewY: 0,
          pivotX: 0.5,
          pivotY: 0.5,
          flipX: false,
          flipY: false,
        },
        fill: { type: 'solid', color: '#000000', opacity: 1 },
        stroke: { color: '#2563EB', width: 2, opacity: 1, trimStart: 0, trimEnd: 100 },
        liquidGlass: { enabled: true, refraction: 40, blur: 12, specularAngle: -60 },
        waterDrop: { enabled: false },
        effects: [{ id: 'fx_1', type: 'dropShadow', visible: true, blur: 10, offsetX: 0, offsetY: 4, color: '#000000', opacity: 0.3 }],
      },
      text_1: {
        id: 'text_1',
        artboardId: 'ab_1',
        kind: 'text',
        name: 'Título',
        opacity: 1,
        transform: { x: 80, y: 80, width: 400, height: 60, rotation: 0 },
        text: { content: 'Olá', fontSize: 48, fontWeight: 700, color: '#111827' },
      },
      light_1: {
        id: 'light_1',
        artboardId: 'ab_1',
        kind: 'light',
        name: 'Holofote',
        opacity: 1,
        transform: { x: 200, y: 120, width: 24, height: 24, rotation: 0 },
        light: { intensity: 100, radius: 400, color: '#FFFFFF' },
      },
      other_ab: {
        id: 'other_ab',
        artboardId: 'ab_2',
        kind: 'shape',
        shapeKind: 'ellipse',
        name: 'Esfera',
        opacity: 1,
        transform: { x: 50, y: 50, width: 100, height: 100, rotation: 0 },
      },
    },
  };
}

test('animationEasings evaluates boundaries, overshoot curves, and CSS output', () => {
  assert.equal(evaluateEasing('linear', 0), 0);
  assert.equal(evaluateEasing('linear', 0.5), 0.5);
  assert.equal(evaluateEasing('linear', 1), 1);

  assert.equal(evaluateEasing('step', 0), 0);
  assert.equal(evaluateEasing('step', 0.99), 0);
  assert.equal(evaluateEasing('step', 1), 1);

  const easeMid = evaluateEasing('easeInOut', 0.5);
  assert.ok(Math.abs(easeMid - 0.5) < 0.02);

  // easeOutBack should overshoot above 1.0 mid-flight
  assert.ok(evaluateEasing('easeOutBack', 0.7) > 1);
  assert.equal(evaluateEasing('easeOutElastic', 0), 0);
  assert.equal(evaluateEasing('easeOutElastic', 1), 1);
  assert.ok(evaluateEasing('easeOutBounce', 0.5) > 0.7);
  assert.equal(solveCubicBezier(0, 0.25, 0.1, 0.25, 1), 0);
  assert.equal(solveCubicBezier(1, 0.25, 0.1, 0.25, 1), 1);

  assert.equal(formatCssTimingFunction('linear'), 'linear');
  assert.equal(formatCssTimingFunction('step'), 'steps(1, end)');
  assert.equal(formatCssTimingFunction('custom', [0.1, 0.9, 0.2, 1]), 'cubic-bezier(0.10, 0.90, 0.20, 1.00)');

  const path = buildEasingPreviewPath('easeInOut');
  assert.ok(path.startsWith('M '));
  assert.ok(path.includes(' L '));
});

test('animationSchema exposes all object categories including Liquid Glass refraction up to 200 and dynamic effects', () => {
  const doc = createSampleDoc();
  const shapeGroups = getObjectParameterGroups(doc.objects.shape_1);
  const shapeIds = shapeGroups.map((g) => g.id);
  for (const expected of ['transform', 'appearance', 'shape', 'fill', 'stroke', 'liquidGlass', 'waterDrop', 'effects']) {
    assert.ok(shapeIds.includes(expected), `expected category ${expected}`);
  }

  const refr = findParamDescriptor(doc.objects.shape_1, 'liquidGlass.refraction');
  assert.ok(refr);
  assert.equal(refr.min, 0);
  assert.equal(refr.max, 200);
  assert.equal(coerceParamValue(refr, 250), 200);
  assert.equal(coerceParamValue(refr, 165), 165);

  const fxBlur = findParamDescriptor(doc.objects.shape_1, 'effects.0.blur');
  assert.ok(fxBlur);

  const textGroups = getObjectParameterGroups(doc.objects.text_1).map((g) => g.id);
  assert.ok(textGroups.includes('text'));
  const fontSize = findParamDescriptor(doc.objects.text_1, 'text.fontSize');
  assert.equal(fontSize.max, 10000);

  const lightGroups = getObjectParameterGroups(doc.objects.light_1).map((g) => g.id);
  assert.ok(lightGroups.includes('light'));

  const target = { a: { b: 1 } };
  setValueAtPath(target, 'effects.0.blur', 14);
  assert.equal(Array.isArray(target.effects), true);
  assert.equal(getValueAtPath(target, 'effects.0.blur'), 14);
});

test('normalizeArtboardAnimation clamps duration/keyframe times and sorts keyframes', () => {
  const normalized = normalizeArtboardAnimation(
    {
      durationMs: 100, // clamped to 500
      fps: 99, // fallback to 30
      tracks: {
        shape_1: {
          opacity: {
            keyframes: [
              { id: 'k2', timeMs: 9000, value: 0.2, easing: 'linear' },
              { id: 'k1', timeMs: 100, value: 1, easing: 'easeOut' },
            ],
          },
        },
      },
    },
    'ab_1'
  );
  assert.equal(normalized.durationMs, 500);
  assert.equal(normalized.fps, 30);
  assert.deepEqual(
    normalized.tracks.shape_1.opacity.keyframes.map((k) => [k.id, k.timeMs]),
    [
      ['k1', 100],
      ['k2', 500],
    ]
  );
});

test('animationEngine handles color interpolation, keyframe CRUD, presets, and immutable evaluation', () => {
  const doc = createSampleDoc();
  const midColor = interpolateColor('#000000', '#FFFFFF', 0.5);
  assert.match(midColor, /^#808080$/i);

  let anim = createEmptyArtboardAnimation('ab_1');
  anim = upsertKeyframe(anim, 'shape_1', 'opacity', 0, 0, 'linear');
  anim = upsertKeyframe(anim, 'shape_1', 'opacity', 2000, 1, 'linear');
  anim = upsertKeyframe(anim, 'shape_1', 'liquidGlass.refraction', 0, 20, 'linear');
  anim = upsertKeyframe(anim, 'shape_1', 'liquidGlass.refraction', 2000, 180, 'linear');
  anim = upsertKeyframe(anim, 'other_ab', 'opacity', 0, 0, 'linear'); // different artboard

  const kf = getKeyframeAtTime(anim, 'shape_1', 'opacity', 10, 40);
  assert.ok(kf);
  anim = updateKeyframeEasing(anim, 'shape_1', 'opacity', kf.id, 'linear');
  anim = moveKeyframe(anim, 'shape_1', 'opacity', kf.id, 100);
  assert.equal(getKeyframeAtTime(anim, 'shape_1', 'opacity', 100, 20).id, kf.id);
  anim = moveKeyframe(anim, 'shape_1', 'opacity', kf.id, 0);

  assert.equal(getEffectivePropertyValue(doc.objects.shape_1, anim, 'opacity', 1000), 0.5);
  assert.equal(getEffectivePropertyValue(doc.objects.shape_1, anim, 'liquidGlass.refraction', 1000), 100);

  const evalDoc = evaluateArtboardAtTime(doc, 'ab_1', anim, 1000);
  assert.notEqual(evalDoc, doc);
  assert.equal(evalDoc.objects.shape_1.opacity, 0.5);
  assert.equal(evalDoc.objects.shape_1.liquidGlass.refraction, 100);
  // Base doc must stay untouched and objects on other artboards must not be modified
  assert.equal(doc.objects.shape_1.opacity, 1);
  assert.equal(doc.objects.shape_1.liquidGlass.refraction, 40);
  assert.equal(evalDoc.objects.other_ab, doc.objects.other_ab);

  anim = deleteKeyframe(anim, 'shape_1', 'opacity', kf.id);
  assert.equal(anim.tracks.shape_1.opacity.keyframes.length, 1);

  anim = clearTrack(anim, 'shape_1', 'opacity');
  assert.equal(anim.tracks.shape_1.opacity, undefined);

  anim = applyPresetToObject(anim, doc.objects.text_1, 'slideUp');
  const stats = getAnimationStats(anim);
  assert.ok(stats.objectCount >= 2);
  assert.ok(stats.keyframeCount >= 4);

  anim = clearObjectAnimation(anim, 'text_1');
  assert.equal(anim.tracks.text_1, undefined);
});

test('stepPlayheadTime supports normal, loop, and ping-pong playback', () => {
  const normalEnd = stepPlayheadTime(950, 100, 1000, { loop: false, pingPong: false, direction: 1 });
  assert.deepEqual(normalEnd, { timeMs: 1000, direction: 1, ended: true });

  const looped = stepPlayheadTime(950, 150, 1000, { loop: true, pingPong: false, direction: 1 });
  assert.deepEqual(looped, { timeMs: 100, direction: 1, ended: false });

  const bounceTop = stepPlayheadTime(950, 100, 1000, { loop: true, pingPong: true, direction: 1 });
  assert.deepEqual(bounceTop, { timeMs: 950, direction: -1, ended: false });

  const bounceBottom = stepPlayheadTime(50, 100, 1000, { loop: true, pingPong: true, direction: -1 });
  assert.deepEqual(bounceBottom, { timeMs: 50, direction: 1, ended: false });
});

test('animationExporter emits valid JSON, CSS @keyframes, and SMIL snippets', () => {
  const doc = createSampleDoc();
  let anim = createEmptyArtboardAnimation('ab_1');
  anim = upsertKeyframe(anim, 'shape_1', 'opacity', 0, 0, 'easeOut');
  anim = upsertKeyframe(anim, 'shape_1', 'opacity', 2000, 1, 'linear');
  anim = upsertKeyframe(anim, 'shape_1', 'transform.rotation', 0, 0, 'linear');
  anim = upsertKeyframe(anim, 'shape_1', 'transform.rotation', 4000, 360, 'linear');
  anim = upsertKeyframe(anim, 'shape_1', 'fill.color', 0, '#111111', 'linear');
  anim = upsertKeyframe(anim, 'shape_1', 'fill.color', 4000, '#2563EB', 'linear');

  const jsonStr = exportAnimationToJson(doc, doc.artboards[0], anim);
  const parsed = JSON.parse(jsonStr);
  assert.equal(parsed.format, 'illustra-animation-v1');
  assert.equal(parsed.artboard.id, 'ab_1');
  assert.equal(parsed.animation.tracks.shape_1.opacity.keyframes.length, 2);

  const css = exportAnimationToCss(doc, doc.artboards[0], anim);
  assert.ok(css.includes('@keyframes anim-cartao-glass'));
  assert.ok(css.includes('opacity:'));
  assert.ok(css.includes('rotate('));
  assert.ok(css.includes('fill:'));

  const smil = exportAnimationToSmilSnippet(doc, doc.artboards[0], anim);
  assert.ok(smil.includes('<animate attributeName="opacity"'));
  assert.ok(smil.includes('<animate attributeName="fill"'));
  assert.ok(smil.includes('<animateTransform attributeName="transform" type="rotate"'));
});

test('pathD editing exposes d on shapes/paths, morphs matching topologies, steps mismatches, and evaluates immutably', () => {
  const doc = createSampleDoc();
  doc.objects.path_1 = {
    id: 'path_1',
    artboardId: 'ab_1',
    kind: 'path',
    name: 'Forma Livre',
    opacity: 1,
    transform: { x: 20, y: 30, width: 100, height: 100, rotation: 0 },
    fill: { type: 'solid', color: '#2563EB', opacity: 1 },
    stroke: { color: '#0F172A', width: 2, opacity: 1 },
    subpaths: [
      {
        id: 'sp_1',
        closed: true,
        anchors: [
          { id: 'a1', x: 0, y: 0, inHandle: null, outHandle: null },
          { id: 'a2', x: 100, y: 0, inHandle: null, outHandle: null },
          { id: 'a3', x: 100, y: 100, inHandle: null, outHandle: null },
          { id: 'a4', x: 0, y: 100, inHandle: null, outHandle: null },
        ],
      },
    ],
  };

  // Schema exposes pathD on both shape and path objects
  assert.ok(findParamDescriptor(doc.objects.shape_1, 'pathD'));
  assert.ok(findParamDescriptor(doc.objects.path_1, 'pathD'));
  assert.ok(getObjectParameterGroups(doc.objects.path_1).some((g) => g.id === 'shape'));
  const readShapeD = getValueAtPath(doc.objects.shape_1, 'pathD', '');
  assert.ok(readShapeD.startsWith('M '), 'shape pathD should return readable SVG d');

  // Matching topology morph (4-point closed quad -> wider shifted quad)
  const dStart = 'M 0 0 L 100 0 L 100 100 L 0 100 Z';
  const dEnd = 'M 0 0 L 200 0 L 160 120 L 40 120 Z';
  const dMid = interpolatePathD(dStart, dEnd, 0.5);
  assert.equal(dMid, 'M 0 0 L 150 0 L 130 110 L 20 110 Z');

  // Auto-resampling morph (4-point quad -> 3-point triangle) produces smooth 4-point intermediate path
  const dTri = 'M 0 0 L 100 0 L 50 100 Z';
  const dResampledMid = interpolatePathD(dStart, dTri, 0.5);
  assert.notEqual(dResampledMid, dStart, 'different vertex counts should smoothly morph via resampling');
  assert.notEqual(dResampledMid, dTri, 'midpoint should be interpolated between quad and triangle');
  assert.ok(dResampledMid.endsWith('Z'), 'closed morph should stay closed');

  // Open vs closed mismatch falls back cleanly to step
  const dOpen = 'M 0 0 L 100 0 L 50 100';
  assert.equal(interpolatePathD(dStart, dOpen, 0.5), dStart);
  assert.equal(interpolatePathD(dStart, dOpen, 0.999), dOpen);

  // resampleSubpathToCount splits longest segment without altering straight geometry
  const resampledTri = resampleSubpathToCount(
    {
      closed: true,
      anchors: [
        { x: 0, y: 0, inHandle: null, outHandle: null },
        { x: 100, y: 0, inHandle: null, outHandle: null },
        { x: 50, y: 100, inHandle: null, outHandle: null },
      ],
    },
    4
  );
  assert.equal(resampledTri.anchors.length, 4);

  // Straight segment to cubic curve morph interpolates handles smoothly
  const dLine = 'M 0 0 L 100 0';
  const dCurve = 'M 0 0 C 0 50, 100 50, 100 0';
  const dCurveMid = interpolatePathD(dLine, dCurve, 0.5);
  assert.ok(dCurveMid.includes('C '), 'straight-to-curve morph should produce cubic segment');
  assert.equal(dCurveMid, 'M 0 0 C 0 25, 100 25, 100 0');

  // Evaluation applies pathD immutably and preserves fill/stroke/transform origin
  let anim = createEmptyArtboardAnimation('ab_1');
  anim = upsertKeyframe(anim, 'shape_1', 'pathD', 0, dStart, 'linear');
  anim = upsertKeyframe(anim, 'shape_1', 'pathD', 1000, dEnd, 'linear');
  const evalDoc = evaluateArtboardAtTime(doc, 'ab_1', anim, 500);
  assert.equal(doc.objects.shape_1.kind, 'shape', 'base doc must remain untouched');
  assert.equal(evalDoc.objects.shape_1.kind, 'path');
  assert.equal(evalDoc.objects.shape_1.transform.x, 100);
  assert.equal(evalDoc.objects.shape_1.transform.y, 200);
  assert.equal(evalDoc.objects.shape_1.fill.color, '#000000');
  assert.equal(evalDoc.objects.shape_1.stroke.color, '#2563EB');
  assert.equal(evalDoc.objects.shape_1.anchors[1].x, 150);
  assert.equal(evalDoc.objects.shape_1.anchors[2].y, 110);

  // SMIL export emits <animate attributeName="d"> for pathD tracks
  const smilD = exportAnimationToSmilSnippet(doc, doc.artboards[0], anim);
  assert.ok(smilD.includes('<animate attributeName="d"'));
});

test('deformable gradient (ADGS), corner radius (rect & path), and variable stroke width animate smoothly', () => {
  const doc = createSampleDoc();
  doc.objects.rect_1 = {
    id: 'rect_1',
    artboardId: 'ab_1',
    kind: 'shape',
    shapeKind: 'rect',
    name: 'Retângulo Simples',
    opacity: 1,
    cornerRadius: 0,
    transform: { x: 0, y: 0, width: 200, height: 120, rotation: 0 },
    fill: { type: 'solid', color: '#8B5CF6', opacity: 1 },
    stroke: { color: '#111827', width: 4, opacity: 1 },
  };
  doc.objects.poly_path = {
    id: 'poly_path',
    artboardId: 'ab_1',
    kind: 'path',
    name: 'Polígono',
    opacity: 1,
    transform: { x: 40, y: 40, width: 120, height: 120, rotation: 0 },
    fill: { type: 'deformable', opacity: 1 },
    stroke: { color: '#2563EB', width: 8, opacity: 1 },
    closed: true,
    anchors: [
      { id: 'p0', x: 0, y: 0, inHandle: null, outHandle: null },
      { id: 'p1', x: 120, y: 0, inHandle: null, outHandle: null },
      { id: 'p2', x: 120, y: 120, inHandle: null, outHandle: null },
      { id: 'p3', x: 0, y: 120, inHandle: null, outHandle: null },
    ],
  };

  // Schema exposes deformable gradient category + stops, path cornerStyle, and stroke widthProfile
  const polyGroups = getObjectParameterGroups(doc.objects.poly_path).map((g) => g.id);
  assert.ok(polyGroups.includes('deformable'), 'expected deformable gradient tab');
  assert.ok(findParamDescriptor(doc.objects.poly_path, 'fill.adgs.angle'));
  assert.ok(findParamDescriptor(doc.objects.poly_path, 'fill.adgs.stops.0.color'));
  assert.ok(findParamDescriptor(doc.objects.poly_path, 'cornerStyle.radius'));
  assert.ok(findParamDescriptor(doc.objects.poly_path, 'cornerStyle.style'));
  assert.ok(findParamDescriptor(doc.objects.poly_path, 'widthProfile'));
  assert.ok(findParamDescriptor(doc.objects.poly_path, 'stroke.lineCap'));

  // interpolateWidthProfile handles mismatched point counts smoothly
  const profA = [{ t: 0, widthLeft: 1, widthRight: 1 }, { t: 1, widthLeft: 1, widthRight: 1 }];
  const profB = [{ t: 0, widthLeft: 0.2, widthRight: 0.2 }, { t: 0.5, widthLeft: 2, widthRight: 2 }, { t: 1, widthLeft: 0.2, widthRight: 0.2 }];
  const profMid = interpolateWidthProfile(profA, profB, 0.5);
  assert.equal(profMid.length, 3);
  assert.equal(profMid[1].widthLeft, 1.5);

  // Evaluate rect_1 cornerRadius promotion + fill.type switch to deformable + ADGS angle interpolation
  let anim = createEmptyArtboardAnimation('ab_1');
  anim = upsertKeyframe(anim, 'rect_1', 'cornerRadius', 0, 0, 'linear');
  anim = upsertKeyframe(anim, 'rect_1', 'cornerRadius', 1000, 40, 'linear');
  anim = upsertKeyframe(anim, 'rect_1', 'fill.type', 0, 'deformable', 'step');
  anim = upsertKeyframe(anim, 'rect_1', 'fill.adgs.angle', 0, 0, 'linear');
  anim = upsertKeyframe(anim, 'rect_1', 'fill.adgs.angle', 1000, 120, 'linear');
  anim = upsertKeyframe(anim, 'rect_1', 'widthProfile', 0, profA, 'linear');
  anim = upsertKeyframe(anim, 'rect_1', 'widthProfile', 1000, profB, 'linear');

  // Evaluate poly_path cornerStyle.radius & style
  anim = upsertKeyframe(anim, 'poly_path', 'cornerStyle.radius', 0, 0, 'linear');
  anim = upsertKeyframe(anim, 'poly_path', 'cornerStyle.radius', 1000, 24, 'linear');
  anim = upsertKeyframe(anim, 'poly_path', 'cornerStyle.style', 0, 'chamfer', 'step');

  const evalDoc = evaluateArtboardAtTime(doc, 'ab_1', anim, 500);
  assert.equal(evalDoc.objects.rect_1.shapeKind, 'roundedRect', 'rect should promote to roundedRect when cornerRadius > 0');
  assert.equal(evalDoc.objects.rect_1.cornerRadius, 20);
  assert.equal(evalDoc.objects.rect_1.fill.type, 'deformable');
  assert.ok(evalDoc.objects.rect_1.fill.adgs, 'ADGS config should auto-initialize');
  assert.equal(evalDoc.objects.rect_1.fill.adgs.angle, 60);
  assert.equal(evalDoc.objects.rect_1.widthProfile[1].widthLeft, 1.5);
  assert.equal(doc.objects.rect_1.shapeKind, 'rect', 'base doc must remain untouched');

  assert.equal(evalDoc.objects.poly_path.anchors[0].corner.radius, 12);
  assert.equal(evalDoc.objects.poly_path.anchors[0].corner.style, 'chamfer');
});

test('widthProfile preserves Width Tool pixel values > 8px and interpolates Uniforme using stroke baseHalf', () => {
  const doc = createSampleDoc();
  doc.objects.poly_path = {
    id: 'poly_path',
    artboardId: 'ab_1',
    name: 'Traço Lápis',
    kind: 'path',
    closed: false,
    fill: { type: 'none', color: '#000000', opacity: 1 },
    stroke: { color: '#111827', width: 20, opacity: 1, lineCap: 'round', lineJoin: 'round' },
    transform: { x: 20, y: 20, width: 200, height: 40, rotation: 0, scaleX: 1, scaleY: 1 },
    anchors: [
      { id: 'a0', x: 0, y: 20, inHandle: null, outHandle: null },
      { id: 'a1', x: 200, y: 20, inHandle: null, outHandle: null },
    ],
    widthProfile: [
      { t: 0, widthLeft: 2, widthRight: 2 },
      { t: 0.5, widthLeft: 24, widthRight: 18 },
      { t: 1, widthLeft: 4, widthRight: 4 },
    ],
  };

  // coerceParamValue preserves large absolute pixel edits from Width Tool (no 8px crush)
  const desc = findParamDescriptor(doc.objects.poly_path, 'widthProfile');
  const coerced = coerceParamValue(desc, doc.objects.poly_path.widthProfile);
  assert.equal(coerced[1].widthLeft, 24);
  assert.equal(coerced[1].widthRight, 18);

  // applyWidthProfilePreset scales by half stroke.width (10px) and survives coercion
  const leafScaled = applyWidthProfilePreset({ stroke: { width: 20 } }, 'leaf');
  const leafCoerced = coerceParamValue(desc, leafScaled);
  assert.equal(leafCoerced[1].widthLeft, 16.5);
  assert.equal(leafCoerced[1].widthRight, 16.5);

  // Interpolating from Uniforme ([]) with baseHalf=10 (stroke.width=20) uses 10px, not 1px
  const midFromUniform = interpolateWidthProfile(
    [],
    [
      { t: 0, widthLeft: 20, widthRight: 20 },
      { t: 1, widthLeft: 20, widthRight: 20 },
    ],
    0.5,
    10
  );
  assert.equal(midFromUniform[0].widthLeft, 15);
  assert.equal(midFromUniform[1].widthRight, 15);

  // Evaluating an unmodified Width Tool object keeps its exact profile and generates a ribbon SVG path
  const emptyAnim = createEmptyArtboardAnimation('ab_1');
  const passthroughDoc = evaluateArtboardAtTime(doc, 'ab_1', emptyAnim, 0);
  const ribbonD = buildVariableWidthOutlinePath(passthroughDoc.objects.poly_path);
  assert.ok(ribbonD.startsWith('M ') && ribbonD.endsWith(' Z'));

  // Evaluating animated stroke.width + widthProfile from Uniforme respects the animated stroke width
  let anim = createEmptyArtboardAnimation('ab_1');
  anim = upsertKeyframe(anim, 'poly_path', 'stroke.width', 0, 20, 'linear');
  anim = upsertKeyframe(anim, 'poly_path', 'stroke.width', 1000, 20, 'linear');
  anim = upsertKeyframe(anim, 'poly_path', 'widthProfile', 0, [], 'linear');
  anim = upsertKeyframe(anim, 'poly_path', 'widthProfile', 1000, [
    { t: 0, widthLeft: 20, widthRight: 20 },
    { t: 0.5, widthLeft: 30, widthRight: 30 },
    { t: 1, widthLeft: 20, widthRight: 20 },
  ], 'linear');
  const evalDoc = evaluateArtboardAtTime(doc, 'ab_1', anim, 500);
  assert.equal(evalDoc.objects.poly_path.widthProfile[1].widthLeft, 20);
  const animRibbonD = buildVariableWidthOutlinePath(evalDoc.objects.poly_path);
  assert.ok(animRibbonD.startsWith('M ') && animRibbonD.endsWith(' Z'));
});

test('webmMuxer writes exact Duration metadata, valid EBML sizes, monotonic clusters, and accurate Cues offsets', () => {
  // Check EBML VINT size encoding boundaries
  assert.deepEqual(Array.from(encodeEbmlSize(0)), [0x80]);
  assert.deepEqual(Array.from(encodeEbmlSize(126)), [0xfe]);
  assert.deepEqual(Array.from(encodeEbmlSize(127)), [0x40, 0x7f]);
  assert.deepEqual(Array.from(encodeEbmlSize(16382)), [0x7f, 0xfe]);

  // Check buildFrameTimeline produces exact frame count matching durationMs * cycles * fps
  const t1 = buildFrameTimeline(4000, 30, { pingPong: false, cycles: 1 });
  assert.equal(t1.length, 120);
  assert.equal(t1[0], 0);
  assert.equal(t1[t1.length - 1], 4000);

  const t2 = buildFrameTimeline(3000, 24, { pingPong: true, cycles: 2 });
  assert.equal(t2.length, 144);
  assert.equal(t2[0], 0);
  assert.equal(t2[t2.length - 1], 0);

  // Build synthetic encoded chunks representing 4000ms at 30fps (120 frames)
  const expectedDurMs = 4000;
  const totalFrames = 120;
  const chunks = [];
  for (let i = 0; i < totalFrames; i++) {
    chunks.push({
      data: new Uint8Array([0x00, 0x01, i & 0xff, 0x42]),
      timestampUs: Math.round((i * expectedDurMs * 1000) / totalFrames),
      keyFrame: i === 0 || i === 60,
    });
  }

  const webm = muxWebmVideo({
    width: 1080,
    height: 1080,
    fps: 30,
    codec: 'V_VP9',
    durationMs: expectedDurMs,
    chunks,
  });

  // Starts with EBML header ID 0x1A45DFA3
  assert.deepEqual(Array.from(webm.slice(0, 4)), [0x1a, 0x45, 0xdf, 0xa3]);

  // Helper to read EBML VINT
  const readVint = (bytes, pos, keepMarker = false) => {
    const first = bytes[pos];
    let mask = 0x80;
    let len = 1;
    while (len <= 8 && (first & mask) === 0) {
      mask >>= 1;
      len++;
    }
    let val = keepMarker ? first : first & (mask - 1);
    for (let i = 1; i < len; i++) val = val * 256 + bytes[pos + i];
    return { val, len };
  };

  // Parse Segment children to verify Info->Duration, Cluster count, and Cues->CueClusterPosition
  const hdrSize = readVint(webm, 4, false);
  const segPos = 4 + hdrSize.len + hdrSize.val;
  assert.deepEqual(Array.from(webm.slice(segPos, segPos + 4)), [0x18, 0x53, 0x80, 0x67]);
  const segSize = readVint(webm, segPos + 4, false);
  const segPayloadStart = segPos + 4 + segSize.len;
  const segEnd = segPayloadStart + segSize.val;
  assert.equal(segEnd, webm.length);

  let pos = segPayloadStart;
  let parsedDuration = null;
  const clusterOffsets = [];
  const cuePositions = [];
  while (pos < segEnd) {
    const id = readVint(webm, pos, true);
    const sz = readVint(webm, pos + id.len, false);
    const bodyStart = pos + id.len + sz.len;
    if (id.val === 0x1549a966) {
      // Info
      let ip = bodyStart;
      while (ip < bodyStart + sz.val) {
        const iid = readVint(webm, ip, true);
        const isz = readVint(webm, ip + iid.len, false);
        const ib = ip + iid.len + isz.len;
        if (iid.val === 0x4489 && isz.val === 8) {
          parsedDuration = new DataView(webm.buffer, webm.byteOffset + ib, 8).getFloat64(0, false);
        }
        ip = ib + isz.val;
      }
    } else if (id.val === 0x1f43b675) {
      clusterOffsets.push(pos - segPayloadStart);
    } else if (id.val === 0x1c53bb6b) {
      // Cues
      let cp = bodyStart;
      while (cp < bodyStart + sz.val) {
        const cid = readVint(webm, cp, true);
        const csz = readVint(webm, cp + cid.len, false);
        const cb = cp + cid.len + csz.len;
        if (cid.val === 0xbb) {
          let pp = cb;
          while (pp < cb + csz.val) {
            const pid = readVint(webm, pp, true);
            const psz = readVint(webm, pp + pid.len, false);
            const pb = pp + pid.len + psz.len;
            if (pid.val === 0xb7) {
              let tp = pb;
              while (tp < pb + psz.val) {
                const tid = readVint(webm, tp, true);
                const tsz = readVint(webm, tp + tid.len, false);
                const tb = tp + tid.len + tsz.len;
                if (tid.val === 0xf1) {
                  let v = 0;
                  for (let k = 0; k < tsz.val; k++) v = v * 256 + webm[tb + k];
                  cuePositions.push(v);
                }
                tp = tb + tsz.val;
              }
            }
            pp = pb + psz.val;
          }
        }
        cp = cb + csz.val;
      }
    }
    pos = bodyStart + sz.val;
  }

  assert.equal(parsedDuration, 4000, 'WebM Info->Duration must match stipulated editor duration');
  assert.equal(clusterOffsets.length, 2, 'Expected one cluster per keyframe');
  assert.deepEqual(cuePositions, clusterOffsets, 'Cues positions must point directly at cluster starts');

  // Verify patchWebmDurationInPlace updates Info->Duration safely without changing byte length
  const patched = patchWebmDurationInPlace(webm, 6500);
  assert.equal(patched.length, webm.length);
  const patchedDv = new DataView(patched.buffer, patched.byteOffset, patched.byteLength);
  let foundPatched = false;
  for (let i = segPayloadStart; i < segPayloadStart + 64; i++) {
    if (patched[i] === 0x44 && patched[i + 1] === 0x89 && patched[i + 2] === 0x88) {
      assert.equal(patchedDv.getFloat64(i + 3, false), 6500);
      foundPatched = true;
      break;
    }
  }
  assert.ok(foundPatched, 'patchWebmDurationInPlace should update Duration float64 in-place');
});

test('objectsOnPath exposes Caminho controls/presets and animates instances immutably along path changes', () => {
  const base = createSampleDoc();
  // Closed circular path + source star
  base.objects.loop_path = {
    id: 'loop_path',
    artboardId: 'ab_1',
    layerId: 'layer_1',
    name: 'Órbita',
    kind: 'shape',
    shapeKind: 'ellipse',
    visible: true,
    fill: { type: 'none', color: '#000000', opacity: 1 },
    stroke: { color: '#2563EB', width: 2, opacity: 1 },
    transform: { x: 100, y: 100, width: 240, height: 240, rotation: 0, skewX: 0, skewY: 0, flipX: false, flipY: false, pivotX: 0.5, pivotY: 0.5 },
  };
  base.objects.dot_src = {
    id: 'dot_src',
    artboardId: 'ab_1',
    layerId: 'layer_1',
    name: 'Ponto',
    kind: 'shape',
    shapeKind: 'ellipse',
    visible: true,
    fill: { type: 'solid', color: '#EC4899', opacity: 1 },
    stroke: { color: '#000000', width: 0, opacity: 1 },
    transform: { x: 20, y: 20, width: 24, height: 24, rotation: 0, skewX: 0, skewY: 0, flipX: false, flipY: false, pivotX: 0.5, pivotY: 0.5 },
  };
  base.layers = [{ id: 'layer_1', name: 'Camada 1', visible: true, objectIds: ['loop_path', 'dot_src'] }];

  const created = createObjectsOnPathInDoc(base, ['dot_src'], 'loop_path', {
    distribution: { mode: 'count', count: 4, startPosition: 0, closedLoop: true },
    orientation: { mode: 'followPath', rotationOffset: 0 },
  });
  assert.ok(created.ok && created.groupId);
  const doc = created.nextDoc;
  const oopId = created.groupId;

  // Schema exposes 'objectsOnPath' category only for live OOP groups
  const oopGroups = getObjectParameterGroups(doc.objects[oopId]).map((g) => g.id);
  assert.ok(oopGroups.includes('objectsOnPath'), 'expected objectsOnPath category tab');
  assert.ok(!getObjectParameterGroups(doc.objects.shape_1).some((g) => g.id === 'objectsOnPath'));
  assert.ok(findParamDescriptor(doc.objects[oopId], 'objectsOnPathMeta.config.distribution.startPosition'));
  assert.ok(findParamDescriptor(doc.objects[oopId], 'objectsOnPathMeta.config.distribution.count'));
  assert.ok(findParamDescriptor(doc.objects[oopId], 'objectsOnPathMeta.config.orientation.rotationOffset'));
  assert.ok(findParamDescriptor(doc.objects[oopId], 'objectsOnPathMeta.config.transform.normalOffset'));

  const origChildCount = doc.objects[oopId].childIds.length;
  const origFirstId = doc.objects[oopId].childIds[0];
  const origFirstX = doc.objects[origFirstId].transform.x;
  const origFirstY = doc.objects[origFirstId].transform.y;

  // Animate oopOrbit preset + dynamic count (4 -> 8)
  let anim = applyPresetToObject(createEmptyArtboardAnimation('ab_1'), doc.objects[oopId], 'oopOrbit');
  anim = upsertKeyframe(anim, oopId, 'objectsOnPathMeta.config.distribution.count', 0, 4, 'linear');
  anim = upsertKeyframe(anim, oopId, 'objectsOnPathMeta.config.distribution.count', 4000, 8, 'linear');

  const midDoc = evaluateArtboardAtTime(doc, 'ab_1', anim, 1000);
  const midG = midDoc.objects[oopId];
  assert.equal(midG.childIds.length, 5, 'count should animate from 4 to 5 at 25%');
  const midFirst = midDoc.objects[midG.childIds[0]];
  assert.ok(
    Math.hypot(midFirst.transform.x - origFirstX, midFirst.transform.y - origFirstY) > 10,
    'startPosition animation must move instances along the closed path'
  );

  // Moving the target path animates dependent OOP group automatically
  let pathAnim = createEmptyArtboardAnimation('ab_1');
  pathAnim = upsertKeyframe(pathAnim, 'loop_path', 'transform.x', 0, 100, 'linear');
  pathAnim = upsertKeyframe(pathAnim, 'loop_path', 'transform.x', 1000, 300, 'linear');
  const shiftedDoc = evaluateArtboardAtTime(doc, 'ab_1', pathAnim, 1000);
  const shiftedFirst = shiftedDoc.objects[shiftedDoc.objects[oopId].childIds[0]];
  assert.ok(
    Math.abs(shiftedFirst.transform.x - (origFirstX + 200)) < 1,
    'moving target path must shift Objects on Path instances identically'
  );

  // Base document stays strictly untouched
  assert.equal(doc.objects[oopId].childIds.length, origChildCount);
  assert.equal(doc.objects[origFirstId].transform.x, origFirstX);
});

test('expanded text animation controls support typewriter/word/line reveal, glow, skew, gradient, and highlight immutably', () => {
  const doc = createSampleDoc();
  doc.objects.title_1 = {
    id: 'title_1',
    artboardId: 'ab_1',
    name: 'Título Hero',
    kind: 'text',
    visible: true,
    opacity: 1,
    transform: { x: 80, y: 120, width: 520, height: 180, rotation: 0, skewX: 0, skewY: 0, flipX: false, flipY: false, pivotX: 0.5, pivotY: 0.5 },
    text: {
      content: 'Olá Mundo\nIllustra Studio',
      fontFamily: 'Inter',
      fontSize: 48,
      fontWeight: 700,
      color: '#111827',
      runs: [
        { id: 'r1', text: 'Olá ', style: { color: '#EF4444' } },
        { id: 'r2', text: 'Mundo\nIllustra Studio', style: { color: '#2563EB' } },
      ],
    },
  };

  // All new text descriptors exist
  [
    'text.revealMode',
    'text.revealProgress',
    'text.revealCursor',
    'text.italic',
    'text.skewX',
    'text.caseTransform',
    'text.smallCaps',
    'text.underline',
    'text.strikethrough',
    'text.decorationStyle',
    'text.fillType',
    'text.gradientFrom',
    'text.gradientTo',
    'text.glowColor',
    'text.glowBlur',
    'text.backgroundEnabled',
    'text.backgroundColor',
    'text.backgroundPadding',
    'text.backgroundRadius',
    'text.firstLineIndent',
    'text.columns',
    'text.columnGap',
    'text.shadowColor',
  ].forEach((propPath) => {
    assert.ok(findParamDescriptor(doc.objects.title_1, propPath), `missing descriptor: ${propPath}`);
  });

  // applyTextReveal slices words, lines, and chars while preserving multi-run colors
  const wordSample = { content: '', runs: doc.objects.title_1.text.runs.map((r) => ({ ...r })) };
  applyTextReveal(wordSample, 'words', 0.5, false, 0);
  assert.equal(wordSample.content, 'Olá Mundo');
  assert.equal(wordSample.runs[0].style.color, '#EF4444');
  assert.equal(wordSample.runs[1].style.color, '#2563EB');

  const lineSample = { content: 'Linha 1\nLinha 2' };
  applyTextReveal(lineSample, 'lines', 0.5, false, 0);
  assert.equal(lineSample.content, 'Linha 1');

  const charSample = { content: 'ABCDE' };
  applyTextReveal(charSample, 'chars', 0.4, true, 0);
  assert.equal(charSample.content, 'AB|');

  // textTypewriter preset + glow/italic/backgroundEnabled evaluate immutably
  let anim = applyPresetToObject(createEmptyArtboardAnimation('ab_1'), doc.objects.title_1, 'textTypewriter');
  anim = upsertKeyframe(anim, 'title_1', 'text.italic', 0, true, 'step');
  anim = upsertKeyframe(anim, 'title_1', 'text.backgroundEnabled', 0, true, 'step');
  anim = upsertKeyframe(anim, 'title_1', 'text.glowBlur', 0, 0, 'linear');
  anim = upsertKeyframe(anim, 'title_1', 'text.glowBlur', 4000, 16, 'linear');

  const midDoc = evaluateArtboardAtTime(doc, 'ab_1', anim, 1560);
  assert.ok(midDoc.objects.title_1.text.content.length < doc.objects.title_1.text.content.length);
  assert.equal(midDoc.objects.title_1.text.fontStyle, 'italic');
  assert.equal(midDoc.objects.title_1.text.backgroundColor, '#2563EB');
  assert.ok(midDoc.objects.title_1.text.glowBlur > 5);

  const endDoc = evaluateArtboardAtTime(doc, 'ab_1', anim, 4000);
  assert.equal(endDoc.objects.title_1.text.content, 'Olá Mundo\nIllustra Studio');

  // Original document text remains untouched
  assert.equal(doc.objects.title_1.text.content, 'Olá Mundo\nIllustra Studio');
  assert.equal(doc.objects.title_1.text.runs.length, 2);
});

test('transform pivotX/pivotY supports off-object orbit values, fixed-point flip/scale math, compensation, and CSS transform-origin', () => {
  const doc = createSampleDoc();
  const shape = doc.objects.shape_1;

  // Schema supports off-object orbit pivots (-2..3) displayed in %
  const pxDesc = findParamDescriptor(shape, 'transform.pivotX');
  const pyDesc = findParamDescriptor(shape, 'transform.pivotY');
  assert.ok(pxDesc && pyDesc);
  assert.equal(pxDesc.min, -2);
  assert.equal(pxDesc.max, 3);
  assert.equal(pxDesc.unit, '%');
  assert.equal(pxDesc.scaleDisplay, 100);
  assert.equal(coerceParamValue(pxDesc, -0.5), -0.5);
  assert.equal(coerceParamValue(pyDesc, 1.75), 1.75);
  assert.equal(coerceParamValue(pxDesc, 5), 3);

  // Flip-safe transform string places scale BEFORE flip around (px, py)
  const trStr = computeAnimatedTransformString({
    transform: {
      x: 100,
      y: 200,
      width: 200,
      height: 100,
      rotation: 30,
      scaleX: 1.5,
      scaleY: 0.8,
      skewX: 10,
      skewY: 0,
      pivotX: 0,
      pivotY: 1,
      flipX: true,
      flipY: false,
    },
  });
  assert.ok(trStr.includes('rotate(30, 0, 100)'));
  assert.ok(trStr.indexOf('scale(1.5, 0.8)') < trStr.indexOf('scale(-1, 1)'), 'scale around pivot must run before box flip');

  // Local <-> World round-trip and exact fixed-point property at pivot
  const tr = { x: 120, y: 80, width: 300, height: 180, rotation: 47, scaleX: 1.6, scaleY: 0.7, skewX: 12, skewY: -5, pivotX: -0.25, pivotY: 1.2 };
  const { px, py } = getObjectPivotPoint(tr);
  const wp = objectLocalToWorld(px, py, tr);
  assert.ok(Math.abs(wp.x - (tr.x + px)) < 1e-6);
  assert.ok(Math.abs(wp.y - (tr.y + py)) < 1e-6);

  const cornerWorld = objectLocalToWorld(0, 0, tr);
  const backLocal = worldPointToObjectLocal(cornerWorld.x, cornerWorld.y, tr);
  assert.ok(Math.abs(backLocal.x) < 1e-5);
  assert.ok(Math.abs(backLocal.y) < 1e-5);

  // computePivotShiftCompensation keeps every corner visually stationary
  const comp = computePivotShiftCompensation(tr, 1, 0);
  const nextTr = { ...tr, x: comp.nextX, y: comp.nextY, pivotX: 1, pivotY: 0 };
  const cornerAfter = objectLocalToWorld(0, 0, nextTr);
  const farCornerBefore = objectLocalToWorld(tr.width, tr.height, tr);
  const farCornerAfter = objectLocalToWorld(tr.width, tr.height, nextTr);
  assert.ok(Math.abs(cornerAfter.x - cornerWorld.x) < 1e-5);
  assert.ok(Math.abs(cornerAfter.y - cornerWorld.y) < 1e-5);
  assert.ok(Math.abs(farCornerAfter.x - farCornerBefore.x) < 1e-5);
  assert.ok(Math.abs(farCornerAfter.y - farCornerBefore.y) < 1e-5);

  // CSS export emits transform-origin for both static non-center and animated pivots
  let animAnimPivot = createEmptyArtboardAnimation('ab_1');
  animAnimPivot = upsertKeyframe(animAnimPivot, 'shape_1', 'transform.pivotX', 0, 0, 'linear');
  animAnimPivot = upsertKeyframe(animAnimPivot, 'shape_1', 'transform.pivotX', 2000, 1.5, 'linear');
  animAnimPivot = upsertKeyframe(animAnimPivot, 'shape_1', 'transform.rotation', 0, 0, 'linear');
  animAnimPivot = upsertKeyframe(animAnimPivot, 'shape_1', 'transform.rotation', 2000, 180, 'linear');
  const cssAnim = exportAnimationToCss(doc, doc.artboards[0], animAnimPivot);
  assert.ok(cssAnim.includes('transform-origin: 0.0% 50.0%;'));
  assert.ok(cssAnim.includes('transform-origin: 150.0% 50.0%;'));

  doc.objects.shape_1.transform.pivotX = 0;
  doc.objects.shape_1.transform.pivotY = 1;
  let animStaticPivot = createEmptyArtboardAnimation('ab_1');
  animStaticPivot = upsertKeyframe(animStaticPivot, 'shape_1', 'transform.rotation', 0, 0, 'linear');
  animStaticPivot = upsertKeyframe(animStaticPivot, 'shape_1', 'transform.rotation', 1000, 90, 'linear');
  const cssStatic = exportAnimationToCss(doc, doc.artboards[0], animStaticPivot);
  assert.ok(cssStatic.includes('  transform-origin: 0.0% 100.0%;'));
});
