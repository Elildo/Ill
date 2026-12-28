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
  clearObjectAnimation,
  clearTrack,
  deleteKeyframe,
  evaluateArtboardAtTime,
  getAnimationStats,
  getEffectivePropertyValue,
  getKeyframeAtTime,
  interpolateColor,
  moveKeyframe,
  stepPlayheadTime,
  updateKeyframeEasing,
  upsertKeyframe,
} from './animationEngine.js';
import {
  exportAnimationToCss,
  exportAnimationToJson,
  exportAnimationToSmilSnippet,
} from './animationExporter.js';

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
