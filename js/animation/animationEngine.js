/**
 * Core keyframe CRUD, interpolation, and live document evaluation engine.
 * Recycles math helpers from js/geometry/math.js and color parsing/formatting
 * from js/color/colorEngine.js.
 */

import { createId } from '../core/id.js';
import { cloneDeep } from '../core/objectManager.js';
import { formatHex, parseColorString } from '../color/colorEngine.js';
import { clamp, lerp } from '../geometry/math.js';
import { evaluateEasing, normalizeCubicBezier } from './animationEasings.js';
import {
  ANIMATION_PRESETS,
  coerceParamValue,
  findParamDescriptor,
  getValueAtPath,
  normalizeArtboardAnimation,
  setValueAtPath,
} from './animationSchema.js';

export function interpolateColor(hexA, hexB, t) {
  const c1 = parseColorString(hexA || '#000000', 1);
  const c2 = parseColorString(hexB || '#000000', 1);
  const rgba = {
    r: Math.round(lerp(c1.r, c2.r, t)),
    g: Math.round(lerp(c1.g, c2.g, t)),
    b: Math.round(lerp(c1.b, c2.b, t)),
    a: lerp(c1.a ?? 1, c2.a ?? 1, t),
  };
  return formatHex(rgba, { includeHash: true, includeAlpha: rgba.a < 0.995 });
}

export function interpolateTrackValue(desc, valA, valB, easedT) {
  if (easedT <= 0) return valA;
  if (easedT >= 1) return valB;
  const type = desc?.type || (typeof valA === 'number' ? 'number' : 'step');
  if (type === 'number') {
    const a = Number(valA);
    const b = Number(valB);
    if (!Number.isFinite(a) || !Number.isFinite(b)) return valA;
    const raw = lerp(a, b, easedT);
    const step = desc?.step || 0.01;
    const precision = step >= 1 ? 0 : step >= 0.1 ? 1 : step >= 0.01 ? 2 : 3;
    return Number(raw.toFixed(precision));
  }
  if (type === 'color') {
    return interpolateColor(String(valA), String(valB), easedT);
  }
  return easedT < 0.999 ? valA : valB;
}

export function sampleTrackAtTime(track, timeMs, desc) {
  if (!track || track.enabled === false || !Array.isArray(track.keyframes) || track.keyframes.length === 0) {
    return { active: false, value: undefined };
  }
  const kfs = track.keyframes;
  if (kfs.length === 1 || timeMs <= kfs[0].timeMs) {
    return { active: true, value: kfs[0].value };
  }
  const last = kfs[kfs.length - 1];
  if (timeMs >= last.timeMs) {
    return { active: true, value: last.value };
  }
  for (let i = 0; i < kfs.length - 1; i++) {
    const a = kfs[i];
    const b = kfs[i + 1];
    if (timeMs >= a.timeMs && timeMs <= b.timeMs) {
      const span = Math.max(1e-4, b.timeMs - a.timeMs);
      const rawT = (timeMs - a.timeMs) / span;
      const easedT = evaluateEasing(a.easing || 'easeInOut', rawT, a.bezier);
      return { active: true, value: interpolateTrackValue(desc, a.value, b.value, easedT) };
    }
  }
  return { active: true, value: last.value };
}

export function getKeyframeAtTime(anim, objId, propPath, timeMs, toleranceMs = 40) {
  const kfs = anim?.tracks?.[objId]?.[propPath]?.keyframes;
  if (!Array.isArray(kfs) || kfs.length === 0) return null;
  let best = null;
  let bestDist = toleranceMs + 1;
  for (const kf of kfs) {
    const d = Math.abs(kf.timeMs - timeMs);
    if (d <= toleranceMs && d < bestDist) {
      bestDist = d;
      best = kf;
    }
  }
  return best;
}

export function upsertKeyframe(anim, objId, propPath, timeMs, value, easing = 'easeInOut', bezier = null) {
  const next = normalizeArtboardAnimation(anim, anim?.artboardId);
  const clampedTime = clamp(Math.round(Number(timeMs) || 0), 0, next.durationMs);
  if (!next.tracks[objId]) next.tracks[objId] = {};
  if (!next.tracks[objId][propPath]) {
    next.tracks[objId][propPath] = { enabled: true, keyframes: [] };
  }
  const track = next.tracks[objId][propPath];
  const existingIdx = track.keyframes.findIndex((k) => Math.abs(k.timeMs - clampedTime) <= 20);
  if (existingIdx >= 0) {
    track.keyframes[existingIdx] = {
      ...track.keyframes[existingIdx],
      timeMs: clampedTime,
      value,
      easing: easing || track.keyframes[existingIdx].easing || 'easeInOut',
      bezier: bezier ?? track.keyframes[existingIdx].bezier ?? null,
    };
  } else {
    track.keyframes.push({
      id: createId('kf'),
      timeMs: clampedTime,
      value,
      easing: easing || 'easeInOut',
      bezier: Array.isArray(bezier) ? [...bezier] : null,
    });
  }
  track.keyframes.sort((a, b) => a.timeMs - b.timeMs);
  return next;
}

export function deleteKeyframe(anim, objId, propPath, kfId) {
  const next = normalizeArtboardAnimation(anim, anim?.artboardId);
  const track = next.tracks[objId]?.[propPath];
  if (!track) return next;
  track.keyframes = track.keyframes.filter((k) => k.id !== kfId);
  if (track.keyframes.length === 0) {
    delete next.tracks[objId][propPath];
    if (Object.keys(next.tracks[objId]).length === 0) {
      delete next.tracks[objId];
    }
  }
  return next;
}

export function moveKeyframe(anim, objId, propPath, kfId, newTimeMs) {
  const next = normalizeArtboardAnimation(anim, anim?.artboardId);
  const track = next.tracks[objId]?.[propPath];
  if (!track) return next;
  const clampedTime = clamp(Math.round(Number(newTimeMs) || 0), 0, next.durationMs);
  const target = track.keyframes.find((k) => k.id === kfId);
  if (!target) return next;
  target.timeMs = clampedTime;
  track.keyframes.sort((a, b) => a.timeMs - b.timeMs);
  return next;
}

export function moveKeyframesBatch(anim, moves) {
  const next = normalizeArtboardAnimation(anim, anim?.artboardId);
  if (!Array.isArray(moves) || moves.length === 0) return next;
  const touchedTracks = new Set();
  for (const m of moves) {
    const track = next.tracks[m.objId]?.[m.propPath];
    if (!track) continue;
    const target = track.keyframes.find((k) => k.id === m.kfId);
    if (!target) continue;
    target.timeMs = clamp(Math.round(Number(m.timeMs) || 0), 0, next.durationMs);
    touchedTracks.add(track);
  }
  touchedTracks.forEach((track) => {
    track.keyframes.sort((a, b) => a.timeMs - b.timeMs);
  });
  return next;
}

export function deleteKeyframesBatch(anim, items) {
  const next = normalizeArtboardAnimation(anim, anim?.artboardId);
  if (!Array.isArray(items) || items.length === 0) return next;
  const byTrack = new Map();
  for (const it of items) {
    const key = `${it.objId}\u0000${it.propPath}`;
    if (!byTrack.has(key)) byTrack.set(key, { objId: it.objId, propPath: it.propPath, ids: new Set() });
    byTrack.get(key).ids.add(it.kfId);
  }
  byTrack.forEach(({ objId, propPath, ids }) => {
    const track = next.tracks[objId]?.[propPath];
    if (!track) return;
    track.keyframes = track.keyframes.filter((k) => !ids.has(k.id));
    if (track.keyframes.length === 0) {
      delete next.tracks[objId][propPath];
      if (Object.keys(next.tracks[objId]).length === 0) {
        delete next.tracks[objId];
      }
    }
  });
  return next;
}

export function updateKeyframeEasing(anim, objId, propPath, kfId, easing, bezier = null) {
  const next = normalizeArtboardAnimation(anim, anim?.artboardId);
  const track = next.tracks[objId]?.[propPath];
  if (!track) return next;
  const target = track.keyframes.find((k) => k.id === kfId);
  if (!target) return next;
  target.easing = easing || 'easeInOut';
  target.bezier = Array.isArray(bezier) && bezier.length === 4 ? normalizeCubicBezier(bezier) : null;
  return next;
}

export function updateKeyframesEasingBatch(anim, items, easing, bezier = null) {
  const next = normalizeArtboardAnimation(anim, anim?.artboardId);
  if (!Array.isArray(items) || items.length === 0) return next;
  const cleanEasing = easing || 'easeInOut';
  const cleanBezier = Array.isArray(bezier) && bezier.length === 4 ? normalizeCubicBezier(bezier) : null;
  for (const it of items) {
    const track = next.tracks[it.objId]?.[it.propPath];
    if (!track) continue;
    const target = track.keyframes.find((k) => k.id === it.kfId);
    if (!target) continue;
    target.easing = cleanEasing;
    target.bezier = cleanBezier ? [...cleanBezier] : null;
  }
  return next;
}

export function clearTrack(anim, objId, propPath) {
  const next = normalizeArtboardAnimation(anim, anim?.artboardId);
  if (!next.tracks[objId]) return next;
  delete next.tracks[objId][propPath];
  if (Object.keys(next.tracks[objId]).length === 0) delete next.tracks[objId];
  return next;
}

export function clearObjectAnimation(anim, objId) {
  const next = normalizeArtboardAnimation(anim, anim?.artboardId);
  delete next.tracks[objId];
  return next;
}

export function applyPresetToObject(anim, obj, presetId) {
  if (!obj) return normalizeArtboardAnimation(anim, anim?.artboardId);
  const preset = ANIMATION_PRESETS.find((pr) => pr.id === presetId);
  if (!preset) return normalizeArtboardAnimation(anim, anim?.artboardId);
  let next = normalizeArtboardAnimation(anim, anim?.artboardId);
  const tracksDef = preset.build(obj, next.durationMs);
  Object.entries(tracksDef).forEach(([propPath, points]) => {
    const desc = findParamDescriptor(obj, propPath);
    points.forEach((pt) => {
      const val = desc ? coerceParamValue(desc, pt.v) : pt.v;
      next = upsertKeyframe(next, obj.id, propPath, pt.t, val, pt.e || 'easeInOut');
    });
  });
  return next;
}

export function getAnimationStats(anim) {
  const tracks = anim?.tracks || {};
  const objectIds = Object.keys(tracks);
  let trackCount = 0;
  let keyframeCount = 0;
  objectIds.forEach((oid) => {
    Object.values(tracks[oid] || {}).forEach((trk) => {
      if (!trk || !Array.isArray(trk.keyframes)) return;
      trackCount++;
      keyframeCount += trk.keyframes.length;
    });
  });
  return { objectCount: objectIds.length, trackCount, keyframeCount };
}

export function getEffectivePropertyValue(obj, anim, propPath, timeMs) {
  const desc = findParamDescriptor(obj, propPath);
  const track = anim?.tracks?.[obj?.id]?.[propPath];
  const sampled = sampleTrackAtTime(track, timeMs, desc);
  if (sampled.active) return sampled.value;
  return getValueAtPath(obj, propPath, desc?.defaultVal);
}

/**
 * Evaluates a shallow-cloned document snapshot with all animated object values interpolated
 * at the given playhead time. Never mutates baseDoc.
 */
export function evaluateArtboardAtTime(baseDoc, artboardId, anim, timeMs) {
  if (!baseDoc || !anim?.tracks) return baseDoc;
  const t = clamp(Number(timeMs) || 0, 0, anim.durationMs || 4000);
  const nextObjects = { ...baseDoc.objects };
  let mutated = false;

  Object.entries(anim.tracks).forEach(([objId, objTracks]) => {
    const orig = baseDoc.objects?.[objId];
    if (!orig || orig.artboardId !== artboardId) return;
    let clonedObj = null;

    Object.entries(objTracks || {}).forEach(([propPath, track]) => {
      if (!track || track.enabled === false || !track.keyframes?.length) return;
      const desc = findParamDescriptor(orig, propPath);
      const sampled = sampleTrackAtTime(track, t, desc);
      if (!sampled.active) return;
      if (!clonedObj) clonedObj = cloneDeep(orig);
      setValueAtPath(clonedObj, propPath, coerceParamValue(desc, sampled.value));
    });

    if (clonedObj) {
      nextObjects[objId] = clonedObj;
      mutated = true;
    }
  });

  if (!mutated) return baseDoc;
  return { ...baseDoc, objects: nextObjects };
}

/**
 * Advances playhead time respecting loop and ping-pong playback modes.
 */
export function stepPlayheadTime(currentMs, deltaMs, durationMs, { loop = true, pingPong = false, direction = 1 } = {}) {
  const dur = Math.max(100, Number(durationMs) || 4000);
  let dir = direction >= 0 ? 1 : -1;
  let next = currentMs + deltaMs * dir;
  let ended = false;

  if (pingPong) {
    if (next >= dur) {
      if (loop) {
        next = dur - (next - dur);
        dir = -1;
      } else {
        next = dur;
        ended = true;
      }
    } else if (next <= 0) {
      if (loop) {
        next = -next;
        dir = 1;
      } else {
        next = 0;
        ended = true;
      }
    }
  } else if (next >= dur) {
    if (loop) {
      next = next % dur;
    } else {
      next = dur;
      ended = true;
    }
  } else if (next < 0) {
    next = loop ? ((next % dur) + dur) % dur : 0;
  }

  return { timeMs: clamp(next, 0, dur), direction: dir, ended };
}
