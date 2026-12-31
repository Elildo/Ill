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
  checkPasteAnimationCompatibility,
  clearObjectAnimation,
  clearTrack,
  computeAnimatedTransformString,
  computePivotShiftCompensation,
  copyObjectAnimation,
  deleteKeyframe,
  duplicateKeyframes,
  evaluateArtboardAtTime,
  getAnimationClipboardSlot,
  getAnimationStats,
  getEffectivePropertyValue,
  getKeyframeAtTime,
  getObjectPivotPoint,
  interpolateColor,
  interpolatePathD,
  interpolateWidthProfile,
  isTextAnimationObject,
  moveKeyframe,
  objectLocalToWorld,
  pasteObjectAnimation,
  resampleSubpathToCount,
  reverseKeyframes,
  scaleKeyframeTimes,
  stepPlayheadTime,
  updateKeyframeEasing,
  upsertKeyframe,
  worldPointToObjectLocal,
} from './animationEngine.js';
import { computeObjectTransformString } from '../renderer/svgObjectNode.js';
import { buildObjectLocalMatrix, applyAffineToPoint } from '../geometry/liquidGlassEngine.js';
import { localToWorld, worldToLocal } from '../geometry/nodeEngine.js';
import { buildObjectAffineMatrix, extractAndroidGroupTransform } from '../export/vectorDrawableGeometry.js';
import { computeCellElementTransform } from '../pattern/svgPatternRenderer.js';
import { exportArtboardToSvg } from '../export/svgExporter.js';
import {
  applyAnimationBundleImport,
  exportAnimationToCss,
  exportAnimationToJson,
  exportAnimationToSmilSnippet,
  parseAndValidateAnimationJson,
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
import {
  MAX_BITRATE_MBPS,
  MIN_BITRATE_MBPS,
  buildFrameTimeline,
  clampBitrateMbps,
  computeExportDimensions,
  computeVideoBitrate,
  getH264CodecCandidates,
  getResolutionBadge,
  getVp9CodecString,
  recommendedBitrateMbps,
} from './animationVideoExporter.js';
import { annexBToAvcc, isValidAvccSample, muxMp4Video } from './mp4Muxer.js';
import { computeWorldBackdropRect } from '../renderer/liquidGlassSharedBackdrop.js';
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

test('scaleX/scaleY transforms remain mathematically identical across renderer, WebGL2/Liquid Glass, nodeEngine, SVG/PNG exporter, pattern, and VectorDrawable', () => {
  const sampleObj = {
    id: 'scaled_1',
    artboardId: 'ab_1',
    parentId: null,
    kind: 'shape',
    shapeKind: 'rect',
    visible: true,
    opacity: 1,
    fill: { type: 'solid', color: '#3B82F6', opacity: 1 },
    stroke: { color: '#0F172A', width: 2, opacity: 1 },
    transform: {
      x: 140,
      y: 90,
      width: 200,
      height: 120,
      rotation: 28,
      skewX: 11,
      skewY: -6,
      scaleX: 1.75,
      scaleY: 0.65,
      flipX: true,
      flipY: false,
      pivotX: 0.25,
      pivotY: 0.8,
    },
  };

  // 1. SVG transform strings match (animationEngine vs svgObjectNode vs pattern)
  const animStr = computeAnimatedTransformString(sampleObj, 0, 0);
  const nodeStr = computeObjectTransformString(sampleObj, 0, 0);
  assert.equal(nodeStr, animStr);
  assert.ok(nodeStr.includes('scale(1.75, 0.65)'));
  assert.ok(nodeStr.indexOf('scale(1.75, 0.65)') < nodeStr.indexOf('scale(-1, 1)'));

  const patternStr = computeCellElementTransform(sampleObj);
  assert.ok(patternStr.includes('scale(1.7500, 0.6500)'));
  assert.ok(patternStr.indexOf('scale(1.7500, 0.6500)') < patternStr.indexOf('scale(-1, 1)'));

  // 2. Numeric point parity: localToWorld vs buildObjectLocalMatrix vs buildObjectAffineMatrix
  //    (with flipX applied inside local box for objectLocalToWorld comparison)
  const testLocalPt = { x: 35, y: 18 };
  const unflippedPt = { x: sampleObj.transform.width - testLocalPt.x, y: testLocalPt.y };
  const expected = objectLocalToWorld(unflippedPt.x, unflippedPt.y, sampleObj.transform);

  const neWorld = localToWorld(sampleObj, testLocalPt);
  assert.ok(Math.abs(neWorld.x - expected.x) < 1e-6, `nodeEngine.localToWorld x mismatch: ${neWorld.x} vs ${expected.x}`);
  assert.ok(Math.abs(neWorld.y - expected.y) < 1e-6, `nodeEngine.localToWorld y mismatch: ${neWorld.y} vs ${expected.y}`);

  const neRoundTrip = worldToLocal(sampleObj, neWorld);
  assert.ok(Math.abs(neRoundTrip.x - testLocalPt.x) < 1e-6);
  assert.ok(Math.abs(neRoundTrip.y - testLocalPt.y) < 1e-6);

  const lgMat = buildObjectLocalMatrix(sampleObj, 0, 0);
  const lgWorld = applyAffineToPoint(lgMat, testLocalPt);
  assert.ok(Math.abs(lgWorld.x - expected.x) < 1e-6, `buildObjectLocalMatrix x mismatch: ${lgWorld.x} vs ${expected.x}`);
  assert.ok(Math.abs(lgWorld.y - expected.y) < 1e-6, `buildObjectLocalMatrix y mismatch: ${lgWorld.y} vs ${expected.y}`);

  const vdMat = buildObjectAffineMatrix(sampleObj, 0, 0);
  const vdWorld = applyAffineToPoint(vdMat, testLocalPt);
  assert.ok(Math.abs(vdWorld.x - expected.x) < 1e-6, `buildObjectAffineMatrix x mismatch: ${vdWorld.x} vs ${expected.x}`);
  assert.ok(Math.abs(vdWorld.y - expected.y) < 1e-6, `buildObjectAffineMatrix y mismatch: ${vdWorld.y} vs ${expected.y}`);

  // 3. Android <group> transform extraction preserves scaleX/scaleY (and combines flip when centered)
  const grpTr = extractAndroidGroupTransform({
    transform: { x: 10, y: 20, width: 100, height: 80, rotation: 15, scaleX: 1.5, scaleY: 0.5, flipX: true, flipY: false, pivotX: 0.5, pivotY: 0.5 },
  }, 0, 0);
  assert.ok(grpTr);
  assert.equal(grpTr.scaleX, -1.5);
  assert.equal(grpTr.scaleY, 0.5);

  const grpTrNoFlipOffPivot = extractAndroidGroupTransform({
    transform: { x: 10, y: 20, width: 100, height: 80, rotation: 15, scaleX: 2, scaleY: 0.8, flipX: false, flipY: false, pivotX: 0, pivotY: 1 },
  }, 0, 0);
  assert.ok(grpTrNoFlipOffPivot);
  assert.equal(grpTrNoFlipOffPivot.scaleX, 2);
  assert.equal(grpTrNoFlipOffPivot.scaleY, 0.8);

  // 4. SVG exporter includes scale(sx, sy) before flip
  const doc = createSampleDoc();
  doc.objects.scaled_1 = sampleObj;
  doc.layers = [{ id: 'layer_1', name: 'Base', artboardId: 'ab_1', visible: true, opacity: 1, blendMode: 'normal', objectIds: ['scaled_1'] }];
  const svgOut = exportArtboardToSvg(doc, doc.artboards[0], { exportMode: 'editable' });
  assert.ok(svgOut.includes('scale(1.75, 0.65)'), 'exportArtboardToSvg must emit scaleX/scaleY');
  assert.ok(svgOut.indexOf('scale(1.75, 0.65)') < svgOut.indexOf('scale(-1, 1)'));
});

test('video export supports real Full HD (1080p), 2K (1440p), and 4K (2160p) dimensions, VP9 levels, bitrate, and backdrop sizing', () => {
  const ab16x9 = { x: 0, y: 0, width: 1280, height: 720 };
  const ab9x16 = { x: 0, y: 0, width: 720, height: 1280 };
  const ab1x1 = { x: 0, y: 0, width: 800, height: 800 };
  const ab4x5 = { x: 0, y: 0, width: 800, height: 1000 };
  const ab21x9 = { x: 0, y: 0, width: 2100, height: 900 };

  assert.deepEqual(computeExportDimensions(ab16x9, 'hd'), { width: 1280, height: 720 });
  assert.deepEqual(computeExportDimensions(ab16x9, 'fhd'), { width: 1920, height: 1080 });
  assert.deepEqual(computeExportDimensions(ab16x9, '2k'), { width: 2560, height: 1440 });
  assert.deepEqual(computeExportDimensions(ab16x9, '4k'), { width: 3840, height: 2160 });

  assert.deepEqual(computeExportDimensions(ab9x16, 'fhd'), { width: 1080, height: 1920 });
  assert.deepEqual(computeExportDimensions(ab9x16, '2k'), { width: 1440, height: 2560 });
  assert.deepEqual(computeExportDimensions(ab9x16, '4k'), { width: 2160, height: 3840 });

  assert.deepEqual(computeExportDimensions(ab1x1, 'fhd'), { width: 1080, height: 1080 });
  assert.deepEqual(computeExportDimensions(ab1x1, '2k'), { width: 1440, height: 1440 });
  assert.deepEqual(computeExportDimensions(ab1x1, '4k'), { width: 2160, height: 2160 });

  assert.deepEqual(computeExportDimensions(ab4x5, 'fhd'), { width: 1080, height: 1350 });
  assert.deepEqual(computeExportDimensions(ab21x9, '4k'), { width: 3840, height: 1646 });

  // Even dimensions check
  const ultrawide = computeExportDimensions({ width: 1001, height: 433 }, '4k');
  assert.equal(ultrawide.width % 2, 0);
  assert.equal(ultrawide.height % 2, 0);

  // Badges
  assert.equal(getResolutionBadge(1280, 720), 'HD');
  assert.equal(getResolutionBadge(1920, 1080), 'Full HD');
  assert.equal(getResolutionBadge(2560, 1440), '2K QHD');
  assert.equal(getResolutionBadge(3840, 2160), '4K UHD');
  assert.equal(getResolutionBadge(2160, 3840), '4K UHD');

  // Bitrate scales above old 20 Mbps cap for 2K/4K
  const brFhd30 = computeVideoBitrate(1920, 1080, 30, 'high');
  const br2k30 = computeVideoBitrate(2560, 1440, 30, 'high');
  const br4k30 = computeVideoBitrate(3840, 2160, 30, 'high');
  const br4k60Ultra = computeVideoBitrate(3840, 2160, 60, 'ultra');
  assert.ok(br2k30 > brFhd30);
  assert.ok(br4k30 > 25_000_000);
  assert.equal(br4k60Ultra, 80_000_000);

  // VP9 levels support real 4K30 and 4K60
  assert.equal(getVp9CodecString(1920, 1080, 60), 'vp09.00.41.08');
  assert.equal(getVp9CodecString(3840, 2160, 30), 'vp09.00.51.08');
  assert.equal(getVp9CodecString(3840, 2160, 60), 'vp09.00.52.08');

  // Export backdrop sizing allows 4K textures while interactive default stays capped at 2048
  const defaultRect = computeWorldBackdropRect({}, [{ x: 0, y: 0, width: 3840, height: 2160 }], [], 160);
  const exportRect = computeWorldBackdropRect({}, [{ x: 0, y: 0, width: 3840, height: 2160 }], [], 160, { maxDim: 4096, maxScale: 4 });
  assert.ok(defaultRect.pixelW <= 2048);
  assert.ok(exportRect.pixelW >= 3840);
});

test('JSON animation bundle export and import round-trips objects, layers, resources, cross-refs, and tracks safely', () => {
  const doc = createSampleDoc();
  doc.layers = [
    {
      id: 'lyr_1',
      name: 'Principal',
      artboardId: 'ab_1',
      parentLayerId: null,
      childLayerIds: [],
      objectIds: ['grp_1', 'text_1', 'light_1'],
      visible: true,
      locked: false,
      opacity: 1,
      blendMode: 'normal',
      scope: 'local',
    },
    {
      id: 'lyr_2',
      name: 'Secundaria',
      artboardId: 'ab_2',
      parentLayerId: null,
      childLayerIds: [],
      objectIds: ['other_ab'],
      visible: true,
      locked: false,
      opacity: 1,
      blendMode: 'normal',
      scope: 'local',
    },
  ];
  doc.symbols = { sym_badge: { id: 'sym_badge', name: 'Selo', objects: {} } };
  doc.patterns = { pat_dots: { id: 'pat_dots', name: 'Pontos', svg: '<circle r="2"/>' } };
  doc.objects.shape_1.layerId = 'lyr_1';
  doc.objects.shape_1.parentId = 'grp_1';
  doc.objects.shape_1.fill = { type: 'pattern', patternId: 'pat_dots', color: '#000000', opacity: 1 };
  doc.objects.text_1.layerId = 'lyr_1';
  doc.objects.text_1.parentId = null;
  doc.objects.text_1.text.textPathId = 'shape_1';
  doc.objects.light_1.layerId = 'lyr_1';
  doc.objects.light_1.parentId = null;
  doc.objects.other_ab.layerId = 'lyr_2';
  doc.objects.other_ab.parentId = null;
  doc.objects.grp_1 = {
    id: 'grp_1',
    artboardId: 'ab_1',
    layerId: 'lyr_1',
    parentId: null,
    kind: 'group',
    name: 'Grupo Card',
    childIds: ['shape_1'],
    opacity: 1,
    visible: true,
    transform: { x: 0, y: 0, width: 300, height: 180, rotation: 0, scaleX: 1, scaleY: 1 },
  };
  doc.objects.sym_inst = {
    id: 'sym_inst',
    artboardId: 'ab_1',
    layerId: 'lyr_1',
    parentId: null,
    kind: 'symbolInstance',
    symbolId: 'sym_badge',
    name: 'Selo Inst',
    transform: { x: 10, y: 10, width: 40, height: 40, rotation: 0 },
  };
  doc.layers[0].objectIds.push('sym_inst');

  let anim = createEmptyArtboardAnimation('ab_1');
  anim.durationMs = 3000;
  anim.fps = 60;
  anim = upsertKeyframe(anim, 'shape_1', 'opacity', 0, 0.2, 'linear');
  anim = upsertKeyframe(anim, 'shape_1', 'opacity', 2000, 1, 'linear');
  anim = upsertKeyframe(anim, 'grp_1', 'transform.rotation', 0, 0, 'linear');
  anim = upsertKeyframe(anim, 'grp_1', 'transform.rotation', 3000, 180, 'linear');

  // Export full bundle (default)
  const jsonStr = exportAnimationToJson(doc, doc.artboards[0], anim);
  const parsedRes = parseAndValidateAnimationJson(jsonStr);
  assert.equal(parsedRes.ok, true);
  assert.equal(parsedRes.bundle.stats.hasObjects, true);
  assert.equal(parsedRes.bundle.stats.objectCount, 5);
  assert.equal(parsedRes.bundle.stats.layerCount, 1);
  assert.equal(parsedRes.bundle.stats.keyframeCount, 4);
  assert.ok(parsedRes.bundle.resources.symbols.sym_badge);
  assert.ok(parsedRes.bundle.resources.patterns.pat_dots);
  // Must NOT leak objects from ab_2
  assert.equal(parsedRes.bundle.objects.other_ab, undefined);

  // Merge import into target artboard ab_2 (must preserve other_ab and remap all IDs cleanly)
  const mergeRes = applyAnimationBundleImport(doc, 'ab_2', parsedRes.bundle, { mode: 'merge' });
  assert.equal(mergeRes.mode, 'merge');
  assert.equal(mergeRes.hasObjects, true);
  assert.equal(mergeRes.importedObjectIds.length, 5);
  assert.equal(mergeRes.matchedTracksCount, 2);
  assert.ok(mergeRes.nextDoc.objects.other_ab); // existing object kept
  // Find imported group & shape inside ab_2
  const importedObjs = mergeRes.importedObjectIds.map((id) => mergeRes.nextDoc.objects[id]);
  const impGrp = importedObjs.find((o) => o.kind === 'group');
  const impShape = importedObjs.find((o) => o.name === 'Cartão Glass');
  const impText = importedObjs.find((o) => o.kind === 'text');
  assert.ok(impGrp && impShape && impText);
  assert.notEqual(impShape.id, 'shape_1'); // fresh unique ID
  assert.equal(impShape.artboardId, 'ab_2');
  assert.equal(impShape.parentId, impGrp.id);
  assert.deepEqual(impGrp.childIds, [impShape.id]);
  assert.equal(impText.text.textPathId, impShape.id);
  // Verify remapped keyframes evaluate identically on the imported shape
  const impAnim = mergeRes.nextDoc.animations.ab_2;
  assert.equal(getEffectivePropertyValue(impShape, impAnim, 'opacity', 1000), 0.6);
  assert.equal(getEffectivePropertyValue(impGrp, impAnim, 'transform.rotation', 1500), 90);

  // Importing a second time into ab_2 must not collide
  const mergeRes2 = applyAnimationBundleImport(mergeRes.nextDoc, 'ab_2', parsedRes.bundle, { mode: 'merge' });
  assert.equal(Object.values(mergeRes2.nextDoc.objects).filter((o) => o.artboardId === 'ab_2').length, 11);

  // Replace import on ab_2 must replace ab_2 objects while leaving ab_1 untouched
  const replaceRes = applyAnimationBundleImport(doc, 'ab_2', parsedRes.bundle, { mode: 'replace' });
  assert.equal(replaceRes.nextDoc.objects.other_ab, undefined);
  assert.equal(Object.values(replaceRes.nextDoc.objects).filter((o) => o.artboardId === 'ab_2').length, 5);
  assert.ok(replaceRes.nextDoc.objects.shape_1); // ab_1 untouched
  assert.equal(replaceRes.nextDoc.animations.ab_2.durationMs, 3000);
  assert.equal(replaceRes.nextDoc.animations.ab_2.fps, 60);

  // Animation-only export & legacy import
  const animOnlyJson = exportAnimationToJson(doc, doc.artboards[0], anim, { includeObjects: false });
  const animOnlyParsed = parseAndValidateAnimationJson(animOnlyJson);
  assert.equal(animOnlyParsed.ok, true);
  assert.equal(animOnlyParsed.bundle.stats.hasObjects, false);
  const legacyApply = applyAnimationBundleImport(doc, 'ab_1', animOnlyParsed.bundle, { mode: 'merge' });
  assert.equal(legacyApply.hasObjects, false);
  assert.equal(legacyApply.matchedTracksCount, 2);

  // Validation rejects invalid / unsafe payloads
  assert.equal(parseAndValidateAnimationJson('').ok, false);
  assert.equal(parseAndValidateAnimationJson('{bad').ok, false);
  assert.equal(parseAndValidateAnimationJson('{"format":"unknown","tracks":{}}').ok, false);
  const protoCheck = parseAndValidateAnimationJson(
    '{"format":"illustra-animation-v1","__proto__":{"polluted":true},"animation":{"tracks":{"a":{"opacity":{"keyframes":[{"timeMs":0,"value":1}]}}}}}'
  );
  assert.equal(protoCheck.ok, true);
  assert.equal(({}).polluted, undefined);
});

test('mp4Muxer produces valid fastStart MP4 (AVCC & Annex-B), H.264 High Profile levels, and 2-20 Mbps bitrate controls', () => {
  // Bitrate clamping strictly within 2..20 Mbps
  assert.equal(MIN_BITRATE_MBPS, 2);
  assert.equal(MAX_BITRATE_MBPS, 20);
  assert.equal(clampBitrateMbps(0.5), 2);
  assert.equal(clampBitrateMbps(2), 2);
  assert.equal(clampBitrateMbps(12.26), 12.5);
  assert.equal(clampBitrateMbps(50), 20);
  assert.equal(clampBitrateMbps(Number.NaN), 12);
  const rec4kUltra = recommendedBitrateMbps(3840, 2160, 60, 'ultra');
  assert.ok(rec4kUltra >= 2 && rec4kUltra <= 20);

  // H.264 High Profile level progression
  assert.equal(getH264CodecCandidates(1920, 1080, 30)[0], 'avc1.640028');
  assert.equal(getH264CodecCandidates(1920, 1080, 60)[0], 'avc1.64002a');
  assert.equal(getH264CodecCandidates(3840, 2160, 30)[0], 'avc1.640033');
  assert.equal(getH264CodecCandidates(3840, 2160, 60)[0], 'avc1.640034');

  // Helper to scan top-level MP4 boxes
  const parseBoxes = (bytes, start = 0, end = bytes.length) => {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const list = [];
    let pos = start;
    while (pos + 8 <= end) {
      const size = dv.getUint32(pos, false);
      const type = String.fromCharCode(bytes[pos + 4], bytes[pos + 5], bytes[pos + 6], bytes[pos + 7]);
      if (size < 8 || pos + size > end) break;
      list.push({ type, offset: pos, size, dataStart: pos + 8 });
      pos += size;
    }
    return list;
  };

  // Annex-B stream: SPS (type 7) + PPS (type 8) + IDR slice (type 5)
  const annexBFrame0 = new Uint8Array([
    0x00, 0x00, 0x00, 0x01, 0x67, 0x64, 0x00, 0x2a, 0xac,
    0x00, 0x00, 0x00, 0x01, 0x68, 0xee, 0x3c, 0x80,
    0x00, 0x00, 0x00, 0x01, 0x65, 0x88, 0x84, 0x01, 0x02,
  ]);
  const annexBFrame1 = new Uint8Array([
    0x00, 0x00, 0x00, 0x01, 0x41, 0x9a, 0x24, 0x03,
  ]);
  const conv = annexBToAvcc(annexBFrame0);
  assert.equal(conv.sps.length, 1);
  assert.equal(conv.pps.length, 1);
  assert.equal(conv.data.length, 4 + 5); // 4-byte length + 5-byte IDR

  const mp4 = muxMp4Video({
    width: 1920,
    height: 1080,
    fps: 30,
    durationMs: 2000,
    chunks: [
      { data: annexBFrame0, timestampUs: 0, keyFrame: true },
      { data: annexBFrame1, timestampUs: 33333, keyFrame: false },
    ],
  });

  const top = parseBoxes(mp4);
  assert.deepEqual(top.map((b) => b.type), ['ftyp', 'moov', 'mdat']);
  const moov = top[1];
  const mdat = top[2];
  // fastStart: moov must precede mdat
  assert.ok(moov.offset < mdat.offset);

  // Verify stco points cleanly at mdat.dataStart and mvhd has exact duration = 2.0s * 90000
  const moovChildren = parseBoxes(mp4, moov.dataStart, moov.offset + moov.size);
  const mvhd = moovChildren.find((b) => b.type === 'mvhd');
  const dv = new DataView(mp4.buffer, mp4.byteOffset, mp4.byteLength);
  const timescale = dv.getUint32(mvhd.dataStart + 12, false);
  const duration = dv.getUint32(mvhd.dataStart + 16, false);
  assert.equal(timescale, 90000);
  assert.equal(duration, 180000);

  const trak = moovChildren.find((b) => b.type === 'trak');
  const mdia = parseBoxes(mp4, trak.dataStart, trak.offset + trak.size).find((b) => b.type === 'mdia');
  const minf = parseBoxes(mp4, mdia.dataStart, mdia.offset + mdia.size).find((b) => b.type === 'minf');
  const stbl = parseBoxes(mp4, minf.dataStart, minf.offset + minf.size).find((b) => b.type === 'stbl');
  const stblChildren = parseBoxes(mp4, stbl.dataStart, stbl.offset + stbl.size);
  const stco = stblChildren.find((b) => b.type === 'stco');
  const stcoOffset = dv.getUint32(stco.dataStart + 8, false);
  assert.equal(stcoOffset, mdat.dataStart);
  const stsz = stblChildren.find((b) => b.type === 'stsz');
  const sampleCount = dv.getUint32(stsz.dataStart + 8, false);
  assert.equal(sampleCount, 2);
});

test('mp4Muxer preserves 256-511 byte AVCC frames (0x00 00 01 XX), handles B-frame ctts/elst, and writes GOP chunks', () => {
  const parseBoxes = (bytes, start = 0, end = bytes.length) => {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const list = [];
    let pos = start;
    while (pos + 8 <= end) {
      const size = dv.getUint32(pos, false);
      const type = String.fromCharCode(bytes[pos + 4], bytes[pos + 5], bytes[pos + 6], bytes[pos + 7]);
      if (size < 8 || pos + size > end) break;
      list.push({ type, offset: pos, size, dataStart: pos + 8 });
      pos += size;
    }
    return list;
  };

  // Minimal valid avcC description (lengthSizeMinusOne = 3 => 4-byte lengths)
  const avcC = new Uint8Array([
    0x01, 0x64, 0x00, 0x28, 0xff, 0xe1,
    0x00, 0x05, 0x67, 0x64, 0x00, 0x28, 0xac,
    0x01,
    0x00, 0x04, 0x68, 0xee, 0x3c, 0x80,
  ]);

  // 300-byte AVCC frame: length header is 0x00 0x00 0x01 0x28 (= 296 bytes)!
  // Previously isAnnexB() falsely matched `00 00 01` and destroyed this entire frame.
  const trickyAvccPFrame = new Uint8Array(300);
  trickyAvccPFrame[0] = 0x00;
  trickyAvccPFrame[1] = 0x00;
  trickyAvccPFrame[2] = 0x01;
  trickyAvccPFrame[3] = 0x28; // 0x128 = 296 bytes
  trickyAvccPFrame[4] = 0x41; // non-IDR slice, forbidden_zero_bit = 0
  for (let i = 5; i < trickyAvccPFrame.length; i++) trickyAvccPFrame[i] = i & 0xff;
  assert.equal(isValidAvccSample(trickyAvccPFrame, 4), true);

  // IDR frame (12 bytes: len=8 + 0x65...)
  const idrFrame = new Uint8Array([0x00, 0x00, 0x00, 0x08, 0x65, 0x88, 0x84, 0x01, 0x02, 0x03, 0x04, 0x05]);
  assert.equal(isValidAvccSample(idrFrame, 4), true);

  // Emit out-of-order PTS simulating H.264 High Profile B-frames + second GOP keyframe
  const mp4 = muxMp4Video({
    width: 1920,
    height: 1080,
    fps: 30,
    durationMs: 200,
    avcDescription: avcC,
    colorSpace: { primaries: 'bt709', transfer: 'bt709', matrix: 'bt709', fullRange: false },
    chunks: [
      { data: idrFrame, timestampUs: 0, keyFrame: true },
      { data: trickyAvccPFrame, timestampUs: 100000, keyFrame: false }, // P-frame ahead (B-frame reorder!)
      { data: trickyAvccPFrame, timestampUs: 33333, keyFrame: false },  // B-frame
      { data: trickyAvccPFrame, timestampUs: 66666, keyFrame: false },  // B-frame
      { data: idrFrame, timestampUs: 133333, keyFrame: true },          // 2nd GOP chunk
    ],
  });

  const dv = new DataView(mp4.buffer, mp4.byteOffset, mp4.byteLength);
  const top = parseBoxes(mp4);
  const moov = top.find((b) => b.type === 'moov');
  const mdat = top.find((b) => b.type === 'mdat');
  assert.ok(moov && mdat);

  // Verify the 300-byte AVCC frame inside mdat is intact byte-for-byte
  const frame1Start = mdat.dataStart + idrFrame.length;
  assert.deepEqual(mp4.subarray(frame1Start, frame1Start + trickyAvccPFrame.length), trickyAvccPFrame);

  // Verify ctts + edts exist for B-frame reorder and 2 GOP chunks exist in stco
  const trak = parseBoxes(mp4, moov.dataStart, moov.offset + moov.size).find((b) => b.type === 'trak');
  const trakChildren = parseBoxes(mp4, trak.dataStart, trak.offset + trak.size);
  assert.ok(trakChildren.some((b) => b.type === 'edts'));
  const mdia = trakChildren.find((b) => b.type === 'mdia');
  const minf = parseBoxes(mp4, mdia.dataStart, mdia.offset + mdia.size).find((b) => b.type === 'minf');
  const stbl = parseBoxes(mp4, minf.dataStart, minf.offset + minf.size).find((b) => b.type === 'stbl');
  const stblChildren = parseBoxes(mp4, stbl.dataStart, stbl.offset + stbl.size);
  assert.ok(stblChildren.some((b) => b.type === 'ctts'));
  const stco = stblChildren.find((b) => b.type === 'stco');
  assert.equal(dv.getUint32(stco.dataStart + 4, false), 2); // 2 GOP chunks
  assert.equal(dv.getUint32(stco.dataStart + 8, false), mdat.dataStart);
  assert.equal(dv.getUint32(stco.dataStart + 12, false), mdat.dataStart + idrFrame.length + trickyAvccPFrame.length * 3);
});

test('copy/paste object animations strictly differentiates text objects from non-text objects and preserves relative positions', () => {
  const txtSrc = {
    id: 'txt_1',
    artboardId: 'ab_1',
    kind: 'text',
    name: 'Título',
    transform: { x: 100, y: 80, width: 320, height: 60, rotation: 0, scaleX: 1, scaleY: 1 },
    text: { content: 'Olá', fontSize: 40, color: '#ffffff', revealMode: 'chars', revealProgress: 1 },
  };
  const txtDst = {
    id: 'txt_2',
    artboardId: 'ab_1',
    kind: 'text',
    name: 'Subtítulo',
    transform: { x: 100, y: 260, width: 280, height: 48, rotation: 0, scaleX: 1, scaleY: 1 },
    text: { content: 'Mundo', fontSize: 28, color: '#cbd5e1', revealMode: 'none', revealProgress: 1 },
  };
  const rectSrc = {
    id: 'rect_1',
    artboardId: 'ab_1',
    kind: 'shape',
    shapeKind: 'roundedRect',
    name: 'Cartão',
    cornerRadius: 16,
    transform: { x: 50, y: 50, width: 200, height: 120, rotation: 0, scaleX: 1, scaleY: 1 },
    fill: { type: 'solid', color: '#2563eb', opacity: 1 },
    stroke: { color: '#ffffff', width: 2, opacity: 1 },
  };
  const imgDst = {
    id: 'img_1',
    artboardId: 'ab_1',
    kind: 'image',
    name: 'Foto',
    transform: { x: 350, y: 150, width: 240, height: 160, rotation: 0, scaleX: 1, scaleY: 1 },
  };

  assert.equal(isTextAnimationObject(txtSrc), true);
  assert.equal(getAnimationClipboardSlot(txtSrc), 'text');
  assert.equal(isTextAnimationObject(rectSrc), false);
  assert.equal(getAnimationClipboardSlot(rectSrc), 'object');
  assert.equal(getAnimationClipboardSlot(imgDst), 'object');

  let anim = createEmptyArtboardAnimation('ab_1');
  anim = upsertKeyframe(anim, 'txt_1', 'text.revealProgress', 0, 0, 'cubicBezier', [0.2, 0.8, 0.2, 1]);
  anim = upsertKeyframe(anim, 'txt_1', 'text.revealProgress', 1000, 1, 'linear');
  anim = upsertKeyframe(anim, 'txt_1', 'transform.x', 0, 100, 'easeOut');
  anim = upsertKeyframe(anim, 'txt_1', 'transform.x', 1000, 220, 'easeOut');
  anim = upsertKeyframe(anim, 'txt_1', 'transform.y', 0, 80, 'linear');
  anim = upsertKeyframe(anim, 'txt_1', 'transform.y', 1000, 110, 'linear');

  anim = upsertKeyframe(anim, 'rect_1', 'cornerRadius', 0, 8, 'linear');
  anim = upsertKeyframe(anim, 'rect_1', 'cornerRadius', 1000, 48, 'linear');
  anim = upsertKeyframe(anim, 'rect_1', 'opacity', 0, 0.2, 'easeIn');
  anim = upsertKeyframe(anim, 'rect_1', 'opacity', 1000, 1, 'easeIn');
  anim = upsertKeyframe(anim, 'rect_1', 'transform.x', 0, 50, 'linear');
  anim = upsertKeyframe(anim, 'rect_1', 'transform.x', 1000, 150, 'linear');

  // Empty object returns null
  assert.equal(copyObjectAnimation(anim, imgDst), null);

  // Copy text animation
  const textClip = copyObjectAnimation(anim, txtSrc);
  assert.ok(textClip);
  assert.equal(textClip.slot, 'text');
  assert.equal(textClip.isText, true);
  assert.equal(textClip.trackCount, 3);
  assert.equal(textClip.keyframeCount, 6);

  // Cannot paste text clip into non-text object
  assert.equal(checkPasteAnimationCompatibility(textClip, rectSrc).ok, false);
  const badTextToRect = pasteObjectAnimation(anim, rectSrc, textClip);
  assert.equal(badTextToRect.ok, false);
  assert.equal(badTextToRect.anim.tracks.rect_1.cornerRadius.keyframes.length, 2);

  // Paste text clip into another text object -> succeeds with fresh IDs & relative Y offset
  const okTextToText = pasteObjectAnimation(anim, txtDst, textClip);
  assert.equal(okTextToText.ok, true);
  assert.equal(okTextToText.appliedTracks, 3);
  assert.equal(okTextToText.skippedTracks.length, 0);
  assert.equal(okTextToText.keyframeCount, 6);
  const srcKf0 = anim.tracks.txt_1['text.revealProgress'].keyframes[0];
  const dstKf0 = okTextToText.anim.tracks.txt_2['text.revealProgress'].keyframes[0];
  assert.notEqual(dstKf0.id, srcKf0.id);
  assert.deepEqual(dstKf0.bezier, [0.2, 0.8, 0.2, 1]);
  // Relative Y: src started at 80 -> 110 (+30); dst starts at 260 -> 290 (+30)
  assert.equal(okTextToText.anim.tracks.txt_2['transform.y'].keyframes[0].value, 260);
  assert.equal(okTextToText.anim.tracks.txt_2['transform.y'].keyframes[1].value, 290);

  // Mutating dst bezier must not leak back to source or clipboard
  dstKf0.bezier[0] = 0.99;
  assert.equal(textClip.tracks['text.revealProgress'].keyframes[0].bezier[0], 0.2);
  assert.equal(anim.tracks.txt_1['text.revealProgress'].keyframes[0].bezier[0], 0.2);

  // Copy non-text animation (shape)
  const objClip = copyObjectAnimation(anim, rectSrc);
  assert.ok(objClip);
  assert.equal(objClip.slot, 'object');
  assert.equal(objClip.isText, false);
  assert.equal(objClip.trackCount, 3);

  // Cannot paste non-text clip into text object
  assert.equal(checkPasteAnimationCompatibility(objClip, txtDst).ok, false);
  const badObjToText = pasteObjectAnimation(okTextToText.anim, txtDst, objClip);
  assert.equal(badObjToText.ok, false);

  // Paste shape clip into image -> pastes opacity & transform.x (+100 relative), skips cornerRadius
  const okShapeToImg = pasteObjectAnimation(anim, imgDst, objClip);
  assert.equal(okShapeToImg.ok, true);
  assert.equal(okShapeToImg.appliedTracks, 2);
  assert.deepEqual(okShapeToImg.skippedTracks, ['cornerRadius']);
  assert.equal(okShapeToImg.anim.tracks.img_1['transform.x'].keyframes[0].value, 350);
  assert.equal(okShapeToImg.anim.tracks.img_1['transform.x'].keyframes[1].value, 450);
});

test('computeWorldBackdropRect keeps maximum pixel sharpness on focused artboard when multiple artboards exist', () => {
  const doc = createSampleDoc();
  const spacedArtboards = [
    { id: 'ab_1', name: 'Principal', x: 0, y: 0, width: 1080, height: 1080 },
    { id: 'ab_2', name: 'Distante', x: 4800, y: 0, width: 1080, height: 1080 },
  ];
  const extraObjects = [
    {
      id: 'txt_a',
      artboardId: 'ab_1',
      kind: 'text',
      transform: { x: 100, y: 120, width: 200, height: 40, rotation: 0 },
    },
    {
      id: 'txt_b',
      artboardId: 'ab_2',
      kind: 'text',
      transform: { x: 5000, y: 120, width: 200, height: 40, rotation: 0 },
    },
  ];

  const fullRect = computeWorldBackdropRect(doc, spacedArtboards, extraObjects, 120, { maxDim: 2048, maxScale: 2.0 });
  const focusedRect = computeWorldBackdropRect(doc, spacedArtboards, extraObjects, 120, {
    focusArtboardId: 'ab_1',
    maxDim: 2048,
    maxScale: 2.0,
  });

  assert.ok(fullRect.width > 5500, 'unfocused rect should span all spaced artboards');
  assert.ok(focusedRect.width < 1400, 'focused rect should stay tight around selected artboard');
  assert.ok(focusedRect.scale > fullRect.scale * 3, 'focused artboard should receive dramatically higher pixel density');
  assert.ok(focusedRect.x <= 0 && focusedRect.x + focusedRect.width >= 1080);
});

test('duplicateKeyframes, reverseKeyframes, and scaleKeyframeTimes transform tracks cleanly', () => {
  let anim = createEmptyArtboardAnimation('ab_1');
  anim = normalizeArtboardAnimation({ ...anim, durationMs: 4000 }, 'ab_1');
  anim = upsertKeyframe(anim, 'shape_1', 'opacity', 0, 0, 'linear');
  anim = upsertKeyframe(anim, 'shape_1', 'opacity', 400, 0.5, 'easeIn');
  anim = upsertKeyframe(anim, 'shape_1', 'opacity', 1000, 1, 'easeOut');

  const origIds = anim.tracks.shape_1.opacity.keyframes.map((k) => k.id);

  // Duplicate forward with explicit offset
  const dup = duplicateKeyframes(anim, 'shape_1', { propPath: 'opacity', offsetMs: 1200 });
  assert.equal(dup.count, 3);
  assert.equal(dup.anim.tracks.shape_1.opacity.keyframes.length, 6);
  dup.createdEntries.forEach((entry) => {
    assert.ok(!origIds.includes(entry.kfId), 'duplicated keyframes must get fresh IDs');
  });
  assert.deepEqual(
    dup.anim.tracks.shape_1.opacity.keyframes.map((k) => k.timeMs),
    [0, 400, 1000, 1200, 1600, 2200]
  );

  // Duplicate near end clamps safely inside [0, durationMs]
  const nearEnd = duplicateKeyframes(
    upsertKeyframe(createEmptyArtboardAnimation('ab_1'), 'shape_1', 'opacity', 3900, 1, 'linear'),
    'shape_1',
    { propPath: 'opacity', offsetMs: 500 }
  );
  assert.equal(nearEnd.count, 1);
  assert.ok(nearEnd.createdEntries[0].timeMs >= 0 && nearEnd.createdEntries[0].timeMs <= 4000);

  // Reverse mirrors timestamps around [minT, maxT]
  const rev = reverseKeyframes(anim, 'shape_1', { propPath: 'opacity' });
  assert.equal(rev.reversed, true);
  assert.deepEqual(
    rev.anim.tracks.shape_1.opacity.keyframes.map((k) => [k.timeMs, k.value]),
    [
      [0, 1],
      [600, 0.5],
      [1000, 0],
    ]
  );

  // Scale doubles spacing around anchor=0 and clamps to duration
  const scaled = scaleKeyframeTimes(anim, 'shape_1', 2, { propPath: 'opacity' });
  assert.equal(scaled.scaled, true);
  assert.deepEqual(
    scaled.anim.tracks.shape_1.opacity.keyframes.map((k) => k.timeMs),
    [0, 800, 2000]
  );

  const clampedScale = scaleKeyframeTimes(anim, 'shape_1', 10, { propPath: 'opacity' });
  assert.deepEqual(
    clampedScale.anim.tracks.shape_1.opacity.keyframes.map((k) => k.timeMs),
    [0, 4000, 4000]
  );
});

test('stepPlayheadTime and normalizeArtboardAnimation enforce In/Out work-area bounds', () => {
  const norm = normalizeArtboardAnimation(
    { durationMs: 4000, workAreaEnabled: true, workAreaStartMs: 2500, workAreaEndMs: 2520 },
    'ab_1'
  );
  assert.equal(norm.workAreaEnabled, true);
  assert.ok(norm.workAreaEndMs - norm.workAreaStartMs >= 100, 'work area must preserve minimum 100ms span');

  const normClamped = normalizeArtboardAnimation(
    { durationMs: 2000, workAreaEnabled: true, workAreaStartMs: -50, workAreaEndMs: 9999 },
    'ab_1'
  );
  assert.equal(normClamped.workAreaStartMs, 0);
  assert.equal(normClamped.workAreaEndMs, 2000);

  // Normal loop inside [500, 1500]
  const loopWrap = stepPlayheadTime(1450, 120, 4000, {
    loop: true,
    pingPong: false,
    direction: 1,
    minMs: 500,
    maxMs: 1500,
  });
  assert.deepEqual(loopWrap, { timeMs: 570, direction: 1, ended: false });

  // Non-loop stops cleanly at Out handle
  const stopOut = stepPlayheadTime(1450, 120, 4000, {
    loop: false,
    pingPong: false,
    direction: 1,
    minMs: 500,
    maxMs: 1500,
  });
  assert.deepEqual(stopOut, { timeMs: 1500, direction: 1, ended: true });

  // Ping-pong bounces at both In and Out handles
  const bounceOut = stepPlayheadTime(1450, 100, 4000, {
    loop: true,
    pingPong: true,
    direction: 1,
    minMs: 500,
    maxMs: 1500,
  });
  assert.deepEqual(bounceOut, { timeMs: 1450, direction: -1, ended: false });

  const bounceIn = stepPlayheadTime(550, 100, 4000, {
    loop: true,
    pingPong: true,
    direction: -1,
    minMs: 500,
    maxMs: 1500,
  });
  assert.deepEqual(bounceIn, { timeMs: 550, direction: 1, ended: false });
});



