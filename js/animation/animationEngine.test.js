import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildEasingPreviewPath,
  CUBIC_BEZIER_PRESETS,
  evaluateEasing,
  formatCssTimingFunction,
  getEasingBezierTuple,
  matchBezierPresetId,
  normalizeCubicBezier,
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
  deleteKeyframesBatch,
  evaluateArtboardAtTime,
  getAnimationStats,
  getEffectivePropertyValue,
  getKeyframeAtTime,
  interpolateColor,
  moveKeyframe,
  moveKeyframesBatch,
  stepPlayheadTime,
  updateKeyframeEasing,
  updateKeyframesEasingBatch,
  upsertKeyframe,
} from './animationEngine.js';
import {
  exportAnimationToCss,
  exportAnimationToJson,
  exportAnimationToSmilSnippet,
} from './animationExporter.js';
import {
  createAnimationHistory,
  getArtboardPainterOrderRootIds,
  moveArtboardObjectOrder,
} from './animationHistory.js';
import {
  computeMp4Bitrate,
  computeMp4OutputDimensions,
} from './animationMp4Exporter.js';
import {
  createSafeAbortController,
  detectVideoExportSupport,
  safeReleasePointerCapture,
  safeSetPointerCapture,
  setElementChildren,
} from './animationCompat.js';
import { buildObjectLocalMatrix } from '../geometry/liquidGlassEngine.js';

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

test('createAnimationHistory supports undo, redo, coalescing, and bounded capacity', () => {
  const history = createAnimationHistory({ maxSteps: 2 });
  let cur = { v: 0 };

  history.pushSnapshot(cur, 'drag1', { coalesceKey: 'slider:1' });
  cur = { v: 1 };
  history.pushSnapshot(cur, 'drag1', { coalesceKey: 'slider:1' });
  cur = { v: 2 };
  history.resetCoalesce();

  assert.equal(history.getState().undoCount, 1);
  const u1 = history.undo(cur);
  assert.equal(u1.doc.v, 0);
  const r1 = history.redo(u1.doc);
  assert.equal(r1.doc.v, 2);

  history.pushSnapshot({ v: 10 }, 's1');
  history.pushSnapshot({ v: 20 }, 's2');
  history.pushSnapshot({ v: 30 }, 's3');
  assert.equal(history.getState().undoCount, 2);
});

test('moveArtboardObjectOrder reorders objects within and across layers accurately', () => {
  const doc = createSampleDoc();
  doc.objects.shape_1.layerId = 'lyr_1';
  doc.objects.shape_1.parentId = null;
  doc.objects.text_1.layerId = 'lyr_1';
  doc.objects.text_1.parentId = null;
  doc.objects.light_1.layerId = 'lyr_2';
  doc.objects.light_1.parentId = null;
  doc.layers = [
    { id: 'lyr_1', name: 'Base', artboardId: 'ab_1', visible: true, objectIds: ['shape_1', 'text_1'], childLayerIds: [] },
    { id: 'lyr_2', name: 'Topo', artboardId: 'ab_1', visible: true, objectIds: ['light_1'], childLayerIds: [] },
  ];

  assert.deepEqual(getArtboardPainterOrderRootIds(doc, 'ab_1'), ['shape_1', 'text_1', 'light_1']);

  const up1 = moveArtboardObjectOrder(doc, 'ab_1', 'shape_1', 'up');
  assert.equal(up1.moved, true);
  assert.deepEqual(getArtboardPainterOrderRootIds(up1.nextDoc, 'ab_1'), ['text_1', 'shape_1', 'light_1']);

  // Cross-layer move up into lyr_2
  const up2 = moveArtboardObjectOrder(up1.nextDoc, 'ab_1', 'shape_1', 'up');
  assert.equal(up2.moved, true);
  assert.deepEqual(getArtboardPainterOrderRootIds(up2.nextDoc, 'ab_1'), ['text_1', 'light_1', 'shape_1']);

  const bot = moveArtboardObjectOrder(up2.nextDoc, 'ab_1', 'shape_1', 'bottom');
  assert.equal(bot.moved, true);
  assert.deepEqual(getArtboardPainterOrderRootIds(bot.nextDoc, 'ab_1'), ['shape_1', 'text_1', 'light_1']);
});

test('buildObjectLocalMatrix applies transform.scaleX/scaleY around pivot', () => {
  const obj = {
    transform: { x: 100, y: 100, width: 200, height: 100, rotation: 0, scaleX: 2, scaleY: 0.5, pivotX: 0.5, pivotY: 0.5 },
  };
  const m = buildObjectLocalMatrix(obj, 0, 0);
  // Center (100, 50) in local coords maps to world (200, 150) unchanged
  const cx = m[0] * 100 + m[2] * 50 + m[4];
  const cy = m[1] * 100 + m[3] * 50 + m[5];
  assert.ok(Math.abs(cx - 200) < 1e-6);
  assert.ok(Math.abs(cy - 150) < 1e-6);
  // Local top-left (0, 0) scales out around center to (0, 125)
  assert.ok(Math.abs(m[4] - 0) < 1e-6);
  assert.ok(Math.abs(m[5] - 125) < 1e-6);
});

test('computeMp4OutputDimensions enforces even H.264 dimensions and computes bitrate', () => {
  const oddArt = { width: 1081, height: 1919 };
  const dims720 = computeMp4OutputDimensions(oddArt, '720p');
  assert.equal(dims720.width % 2, 0);
  assert.equal(dims720.height % 2, 0);
  assert.ok(dims720.height <= 1282);

  const dims1080 = computeMp4OutputDimensions({ width: 1080, height: 1080 }, '1080p');
  assert.deepEqual({ width: dims1080.width, height: dims1080.height }, { width: 1080, height: 1080 });

  const brHigh = computeMp4Bitrate(1080, 1080, 30, 'high');
  const brStd = computeMp4Bitrate(1080, 1080, 30, 'standard');
  assert.ok(brHigh > brStd);
  assert.ok(brHigh >= 1_000_000);
});

test('moveKeyframesBatch and deleteKeyframesBatch retime, clamp, sort, and prune cleanly', () => {
  let anim = createEmptyArtboardAnimation('ab_1');
  anim = upsertKeyframe(anim, 'shape_1', 'opacity', 0, 0, 'linear');
  anim = upsertKeyframe(anim, 'shape_1', 'opacity', 1000, 1, 'linear');
  anim = upsertKeyframe(anim, 'shape_1', 'transform.x', 0, 10, 'linear');

  const kOp0 = getKeyframeAtTime(anim, 'shape_1', 'opacity', 0, 5);
  const kX0 = getKeyframeAtTime(anim, 'shape_1', 'transform.x', 0, 5);
  assert.ok(kOp0 && kX0);

  // Move both past the 1000ms keyframe and verify re-sorting + clamping
  anim = moveKeyframesBatch(anim, [
    { objId: 'shape_1', propPath: 'opacity', kfId: kOp0.id, timeMs: 2500 },
    { objId: 'shape_1', propPath: 'transform.x', kfId: kX0.id, timeMs: 99999 },
  ]);
  assert.deepEqual(
    anim.tracks.shape_1.opacity.keyframes.map((k) => k.timeMs),
    [1000, 2500]
  );
  assert.equal(anim.tracks.shape_1['transform.x'].keyframes[0].timeMs, anim.durationMs);

  // Delete both and verify empty transform.x track is pruned while opacity retains its remaining keyframe
  anim = deleteKeyframesBatch(anim, [
    { objId: 'shape_1', propPath: 'opacity', kfId: kOp0.id },
    { objId: 'shape_1', propPath: 'transform.x', kfId: kX0.id },
  ]);
  assert.equal(anim.tracks.shape_1.opacity.keyframes.length, 1);
  assert.equal(anim.tracks.shape_1['transform.x'], undefined);

  // Deleting the final keyframe removes the object entry cleanly
  const lastOp = anim.tracks.shape_1.opacity.keyframes[0];
  anim = deleteKeyframesBatch(anim, [{ objId: 'shape_1', propPath: 'opacity', kfId: lastOp.id }]);
  assert.equal(anim.tracks.shape_1, undefined);
});

test('cubic bezier normalization, presets, zero-handling, and batch easing updates', () => {
  assert.ok(CUBIC_BEZIER_PRESETS.length >= 10);
  // Zero coordinates on x2 / y2 must remain 0 (not fall back to 1)
  assert.deepEqual(normalizeCubicBezier([0.4, 0, 0, 0]), [0.4, 0, 0, 0]);
  assert.deepEqual(normalizeCubicBezier([-1, -5, 2, 5]), [0, -1, 1, 2]);
  assert.equal(formatCssTimingFunction('custom', [0.2, 0, 0, 0]), 'cubic-bezier(0.20, 0.00, 0.00, 0.00)');

  assert.equal(matchBezierPresetId([0.34, 1.56, 0.64, 1]), 'easeOutBack');
  assert.equal(matchBezierPresetId([0.16, 1, 0.3, 1]), 'easeOutExpo');
  assert.equal(matchBezierPresetId([0.12, 0.87, 0.41, 1.21]), null);
  assert.equal(getEasingBezierTuple('step'), null);
  assert.deepEqual(getEasingBezierTuple('custom', [0.1, 0.2, 0, 0.9]), [0.1, 0.2, 0, 0.9]);

  // Verify custom bezier with x2=0, y2=0 evaluates with true 0s (not falling back to 1s)
  const lowMid = evaluateEasing('custom', 0.5, [0.5, 0, 0, 0]);
  assert.equal(lowMid, solveCubicBezier(0.5, 0.5, 0, 0, 0));
  assert.notEqual(lowMid, solveCubicBezier(0.5, 0.5, 0, 0, 1));
  assert.ok(lowMid > 0.3 && lowMid < 0.45);

  let anim = createEmptyArtboardAnimation('ab_1');
  anim = upsertKeyframe(anim, 'shape_1', 'opacity', 0, 0, 'linear');
  anim = upsertKeyframe(anim, 'shape_1', 'transform.x', 0, 10, 'linear');
  const kOp = getKeyframeAtTime(anim, 'shape_1', 'opacity', 0, 5);
  const kX = getKeyframeAtTime(anim, 'shape_1', 'transform.x', 0, 5);

  anim = updateKeyframesEasingBatch(
    anim,
    [
      { objId: 'shape_1', propPath: 'opacity', kfId: kOp.id },
      { objId: 'shape_1', propPath: 'transform.x', kfId: kX.id },
    ],
    'custom',
    [0.18, 1.25, 0.32, 0]
  );

  assert.equal(anim.tracks.shape_1.opacity.keyframes[0].easing, 'custom');
  assert.deepEqual(anim.tracks.shape_1.opacity.keyframes[0].bezier, [0.18, 1.25, 0.32, 0]);
  assert.deepEqual(anim.tracks.shape_1['transform.x'].keyframes[0].bezier, [0.18, 1.25, 0.32, 0]);
});

test('animationCompat helpers handle missing or throwing WebView APIs gracefully', () => {
  // Pointer capture errors must never escape
  const flakyEl = {
    setPointerCapture() {
      throw new Error('NotFoundError');
    },
    hasPointerCapture() {
      return false;
    },
    releasePointerCapture() {
      throw new Error('InvalidStateError');
    },
  };
  assert.doesNotThrow(() => safeSetPointerCapture(flakyEl, 7));
  assert.doesNotThrow(() => safeReleasePointerCapture(flakyEl, 7));
  assert.doesNotThrow(() => safeSetPointerCapture(null, 1));

  // setElementChildren fallback without replaceChildren
  const children = ['old'];
  const parent = {
    get firstChild() {
      return children[0] ?? null;
    },
    removeChild() {
      children.shift();
    },
    appendChild(node) {
      children.push(node);
    },
  };
  const nodeA = { tag: 'div' };
  const nodeB = { tag: 'span' };
  setElementChildren(parent, nodeA, null, undefined, nodeB);
  assert.deepEqual(children, [nodeA, nodeB]);

  // Abort controller works cleanly in any runtime
  const ac = createSafeAbortController();
  assert.equal(ac.signal.aborted, false);
  let fired = false;
  ac.signal.addEventListener('abort', () => {
    fired = true;
  });
  ac.abort();
  assert.equal(ac.signal.aborted, true);
  assert.equal(fired, true);

  // Feature detection returns structured booleans without throwing
  const cap = detectVideoExportSupport();
  assert.equal(typeof cap.hasWebCodecs, 'boolean');
  assert.equal(typeof cap.hasMediaRecorder, 'boolean');
  assert.equal(cap.canExportVideo, cap.hasWebCodecs || cap.hasMediaRecorder);
});

