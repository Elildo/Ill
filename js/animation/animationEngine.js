/**
 * Core keyframe CRUD, interpolation, and live document evaluation engine.
 * Recycles math helpers from js/geometry/math.js and color parsing/formatting
 * from js/color/colorEngine.js.
 */

import { createId } from '../core/id.js';
import { cloneDeep } from '../core/objectManager.js';
import { formatHex, parseColorString } from '../color/colorEngine.js';
import { clamp, lerp } from '../geometry/math.js';
import { applySvgPathDToObject, svgPathToSubpaths } from '../geometry/pathParser.js';
import { applyCornerStyle } from '../geometry/nodeEngine.js';
import { normalizeAdgsConfig } from '../adgs/adgsColorField.js';
import { captureAdgsReference } from '../adgs/adgsGeometryAdapter.js';
import {
  mergeOopConfig,
  OOP_DEFAULT_CONFIG,
  syncObjectsOnPathGroupInShadowDoc,
} from '../geometry/objectsOnPathEngine.js';
import { evaluateEasing } from './animationEasings.js';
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

function fmtMorphNum(n, precision = 2) {
  const val = Number(n);
  if (!Number.isFinite(val)) return '0';
  const rounded = Number(val.toFixed(precision));
  return Object.is(rounded, -0) ? '0' : String(rounded);
}

export function formatSubpathsToD(subpaths, precision = 2) {
  const f = (v) => fmtMorphNum(v, precision);
  return subpaths
    .filter((sp) => Array.isArray(sp.anchors) && sp.anchors.length > 0)
    .map((sp) => {
      const a0 = sp.anchors[0];
      const cmds = [`M ${f(a0.x)} ${f(a0.y)}`];
      const segCount = sp.closed ? sp.anchors.length : sp.anchors.length - 1;
      for (let i = 0; i < segCount; i++) {
        const a = sp.anchors[i];
        const b = sp.anchors[(i + 1) % sp.anchors.length];
        if (!a.outHandle && !b.inHandle) {
          if (sp.closed && i === segCount - 1) continue;
          cmds.push(`L ${f(b.x)} ${f(b.y)}`);
        } else {
          const c1 = a.outHandle || a;
          const c2 = b.inHandle || b;
          cmds.push(`C ${f(c1.x)} ${f(c1.y)}, ${f(c2.x)} ${f(c2.y)}, ${f(b.x)} ${f(b.y)}`);
        }
      }
      if (sp.closed) cmds.push('Z');
      return cmds.join(' ');
    })
    .join(' ');
}

function estimateSegmentLength(a, b) {
  if (!a.outHandle && !b.inHandle) {
    return Math.hypot(b.x - a.x, b.y - a.y);
  }
  const c1 = a.outHandle || a;
  const c2 = b.inHandle || b;
  const chord = Math.hypot(b.x - a.x, b.y - a.y);
  const net = Math.hypot(c1.x - a.x, c1.y - a.y) + Math.hypot(c2.x - c1.x, c2.y - c1.y) + Math.hypot(b.x - c2.x, b.y - c2.y);
  return 0.5 * (chord + net);
}

function splitSegmentAtHalf(a, b) {
  if (!a.outHandle && !b.inHandle) {
    return {
      aOut: null,
      mid: { x: (a.x + b.x) * 0.5, y: (a.y + b.y) * 0.5, inHandle: null, outHandle: null },
      bIn: null,
    };
  }
  const p0 = { x: a.x, y: a.y };
  const p1 = a.outHandle || p0;
  const p3 = { x: b.x, y: b.y };
  const p2 = b.inHandle || p3;
  const p01 = { x: (p0.x + p1.x) * 0.5, y: (p0.y + p1.y) * 0.5 };
  const p12 = { x: (p1.x + p2.x) * 0.5, y: (p1.y + p2.y) * 0.5 };
  const p23 = { x: (p2.x + p3.x) * 0.5, y: (p2.y + p3.y) * 0.5 };
  const p012 = { x: (p01.x + p12.x) * 0.5, y: (p01.y + p12.y) * 0.5 };
  const p123 = { x: (p12.x + p23.x) * 0.5, y: (p12.y + p23.y) * 0.5 };
  const p0123 = { x: (p012.x + p123.x) * 0.5, y: (p012.y + p123.y) * 0.5 };
  return {
    aOut: p01,
    mid: { x: p0123.x, y: p0123.y, inHandle: p012, outHandle: p123 },
    bIn: p23,
  };
}

/**
 * Subdivides the longest segment of a subpath repeatedly using exact De Casteljau splitting
 * until it reaches `targetCount` anchors without altering its visible geometry.
 */
export function resampleSubpathToCount(subpath, targetCount) {
  const closed = Boolean(subpath?.closed);
  const anchors = (subpath?.anchors || []).map((a) => ({
    x: Number(a.x) || 0,
    y: Number(a.y) || 0,
    inHandle: a.inHandle ? { x: Number(a.inHandle.x) || 0, y: Number(a.inHandle.y) || 0 } : null,
    outHandle: a.outHandle ? { x: Number(a.outHandle.x) || 0, y: Number(a.outHandle.y) || 0 } : null,
  }));
  if (anchors.length < 2 || anchors.length >= targetCount) {
    return { closed, anchors };
  }
  while (anchors.length < targetCount) {
    const segCount = closed ? anchors.length : anchors.length - 1;
    let bestIdx = 0;
    let bestLen = -1;
    for (let i = 0; i < segCount; i++) {
      const len = estimateSegmentLength(anchors[i], anchors[(i + 1) % anchors.length]);
      if (len > bestLen) {
        bestLen = len;
        bestIdx = i;
      }
    }
    const nextIdx = (bestIdx + 1) % anchors.length;
    const { aOut, mid, bIn } = splitSegmentAtHalf(anchors[bestIdx], anchors[nextIdx]);
    anchors[bestIdx].outHandle = aOut;
    anchors[nextIdx].inHandle = bIn;
    anchors.splice(bestIdx + 1, 0, mid);
  }
  return { closed, anchors };
}

function alignClosedAnchors(refAnchors, targetAnchors) {
  const n = refAnchors.length;
  if (n !== targetAnchors.length || n < 2) return targetAnchors;
  let bestShift = 0;
  let bestDist = Infinity;
  for (let shift = 0; shift < n; shift++) {
    let dist = 0;
    for (let i = 0; i < n; i++) {
      const a = refAnchors[i];
      const b = targetAnchors[(i + shift) % n];
      const dx = a.x - b.x;
      const dy = a.y - b.y;
      dist += dx * dx + dy * dy;
    }
    if (dist < bestDist) {
      bestDist = dist;
      bestShift = shift;
    }
  }
  if (bestShift === 0) return targetAnchors;
  return targetAnchors.map((_, i) => targetAnchors[(i + bestShift) % n]);
}

export function interpolatePathD(dA, dB, t) {
  const strA = String(dA ?? '').trim();
  const strB = String(dB ?? '').trim();
  if (t <= 0) return strA;
  if (t >= 1) return strB;
  if (!strA || !strB || strA === strB) return t < 0.999 ? strA : strB;

  const subsA = svgPathToSubpaths(strA);
  const subsB = svgPathToSubpaths(strB);
  const compatible =
    subsA.length > 0 &&
    subsA.length === subsB.length &&
    subsA.every((spA, idx) => spA.anchors.length >= 2 && subsB[idx].anchors.length >= 2 && Boolean(spA.closed) === Boolean(subsB[idx].closed));

  if (!compatible) {
    return t < 0.999 ? strA : strB;
  }

  const lerpHandle = (hA, hB, ancA, ancB) => {
    if (!hA && !hB) return null;
    const pA = hA || ancA;
    const pB = hB || ancB;
    return { x: lerp(pA.x, pB.x, t), y: lerp(pA.y, pB.y, t) };
  };

  const morphed = subsA.map((rawA, sIdx) => {
    const rawB = subsB[sIdx];
    const needsResample = rawA.anchors.length !== rawB.anchors.length;
    const targetCount = Math.max(rawA.anchors.length, rawB.anchors.length);
    const spA = needsResample ? resampleSubpathToCount(rawA, targetCount) : rawA;
    const resampledB = needsResample ? resampleSubpathToCount(rawB, targetCount) : rawB;
    // Preserve exact index-to-index order when counts match; minimize twist when auto-resampled.
    const alignedB = needsResample && spA.closed
      ? alignClosedAnchors(spA.anchors, resampledB.anchors)
      : resampledB.anchors;
    return {
      closed: Boolean(spA.closed),
      anchors: spA.anchors.map((aA, aIdx) => {
        const aB = alignedB[aIdx];
        return {
          x: lerp(aA.x, aB.x, t),
          y: lerp(aA.y, aB.y, t),
          inHandle: lerpHandle(aA.inHandle, aB.inHandle, aA, aB),
          outHandle: lerpHandle(aA.outHandle, aB.outHandle, aA, aB),
        };
      }),
    };
  });

  return formatSubpathsToD(morphed, 2);
}

function sampleWidthProfileAtT(profile, u, baseHalf = 2) {
  const safeHalf = Math.max(0.5, Number(baseHalf) || 2);
  const sorted = (Array.isArray(profile) && profile.length > 0
    ? profile
    : [
        { t: 0, widthLeft: safeHalf, widthRight: safeHalf },
        { t: 1, widthLeft: safeHalf, widthRight: safeHalf },
      ]
  )
    .map((pt) => ({
      t: clamp(Number(pt.t) || 0, 0, 1),
      widthLeft: Math.max(0, Number(pt.widthLeft ?? safeHalf)),
      widthRight: Math.max(0, Number(pt.widthRight ?? safeHalf)),
    }))
    .sort((a, b) => a.t - b.t);

  if (sorted.length === 1 || u <= sorted[0].t) return sorted[0];
  const last = sorted[sorted.length - 1];
  if (u >= last.t) return last;
  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i];
    const b = sorted[i + 1];
    if (u >= a.t && u <= b.t) {
      const span = Math.max(1e-5, b.t - a.t);
      const k = (u - a.t) / span;
      return {
        t: u,
        widthLeft: lerp(a.widthLeft, b.widthLeft, k),
        widthRight: lerp(a.widthRight, b.widthRight, k),
      };
    }
  }
  return last;
}

/**
 * Smoothly interpolates between two variable stroke width profiles even when they have
 * different control-point counts by evaluating over the merged sorted `t` grid.
 * Uses `baseHalf` (half of stroke.width in px) when interpolating from/to Uniforme ([]).
 */
export function interpolateWidthProfile(profA, profB, t, baseHalf = 2) {
  const safeHalf = Number(Math.max(0.5, Number(baseHalf) || 2).toFixed(2));
  const uniform = [
    { t: 0, widthLeft: safeHalf, widthRight: safeHalf },
    { t: 1, widthLeft: safeHalf, widthRight: safeHalf },
  ];
  const aList = Array.isArray(profA) && profA.length >= 2 ? profA : uniform;
  const bList = Array.isArray(profB) && profB.length >= 2 ? profB : uniform;
  if (t <= 0) return aList.map((pt) => ({ ...pt }));
  if (t >= 1) return bList.map((pt) => ({ ...pt }));

  const rawTs = [];
  aList.forEach((p) => rawTs.push(clamp(Number(p.t) || 0, 0, 1)));
  bList.forEach((p) => rawTs.push(clamp(Number(p.t) || 0, 0, 1)));
  rawTs.sort((x, y) => x - y);

  const uniqueTs = [];
  for (const u of rawTs) {
    if (uniqueTs.length === 0 || Math.abs(u - uniqueTs[uniqueTs.length - 1]) > 0.004) {
      uniqueTs.push(u);
    }
  }
  if (uniqueTs.length < 2) {
    return uniform;
  }

  return uniqueTs.map((u) => {
    const sA = sampleWidthProfileAtT(aList, u, safeHalf);
    const sB = sampleWidthProfileAtT(bList, u, safeHalf);
    return {
      t: Number(u.toFixed(3)),
      widthLeft: Number(lerp(sA.widthLeft, sB.widthLeft, t).toFixed(2)),
      widthRight: Number(lerp(sA.widthRight, sB.widthRight, t).toFixed(2)),
    };
  });
}

/**
 * Non-destructively slices plain or multi-run rich text for typewriter/word/line reveals
 * while preserving every revealed run's inline styling.
 */
export function applyTextReveal(textObj, mode = 'none', progress = 1, showCursor = false, timeMs = 0) {
  if (!textObj || !mode || mode === 'none') return textObj;
  const p = clamp(Number.isFinite(Number(progress)) ? Number(progress) : 1, 0, 1);
  const hasRuns = Array.isArray(textObj.runs) && textObj.runs.length > 0;
  const fullText = hasRuns
    ? textObj.runs.map((r) => String(r?.text ?? '')).join('')
    : String(textObj.content ?? '');

  if (p >= 1) {
    textObj.content = fullText;
    return textObj;
  }

  let cutoff = fullText.length;
  if (mode === 'chars') {
    cutoff = Math.round(fullText.length * p);
  } else if (mode === 'words') {
    const wordEnds = [];
    const re = /\S+/g;
    let m;
    while ((m = re.exec(fullText)) !== null) {
      wordEnds.push(m.index + m[0].length);
    }
    const targetCount = Math.round(wordEnds.length * p);
    cutoff = targetCount <= 0 ? 0 : wordEnds[Math.min(wordEnds.length - 1, targetCount - 1)];
  } else if (mode === 'lines') {
    const lines = fullText.split('\n');
    const targetLines = Math.round(lines.length * p);
    if (targetLines <= 0) {
      cutoff = 0;
    } else {
      cutoff = lines.slice(0, targetLines).join('\n').length;
    }
  }

  const cursorVisible = Boolean(showCursor && p < 1 && Math.floor((Number(timeMs) || 0) / 500) % 2 === 0);
  if (hasRuns) {
    let remaining = cutoff;
    const slicedRuns = [];
    for (let i = 0; i < textObj.runs.length && remaining > 0; i++) {
      const r = textObj.runs[i];
      const txt = String(r?.text ?? '');
      if (!txt) continue;
      if (txt.length <= remaining) {
        slicedRuns.push({ ...r, text: txt });
        remaining -= txt.length;
      } else {
        slicedRuns.push({ ...r, text: txt.slice(0, remaining) });
        remaining = 0;
      }
    }
    if (cursorVisible) {
      const lastStyle = slicedRuns.length > 0 ? slicedRuns[slicedRuns.length - 1].style : (textObj.runs[0]?.style || {});
      slicedRuns.push({ id: `${textObj.runs[0]?.id || 'run'}_cur`, text: '|', style: { ...(lastStyle || {}) } });
    }
    if (slicedRuns.length === 0) {
      slicedRuns.push({ id: `${textObj.runs[0]?.id || 'run'}_empty`, text: '', style: {} });
    }
    textObj.runs = slicedRuns;
    textObj.content = slicedRuns.map((r) => r.text).join('');
  } else {
    const baseSlice = fullText.slice(0, cutoff);
    textObj.content = cursorVisible ? `${baseSlice}|` : baseSlice;
  }
  return textObj;
}

export function interpolateTrackValue(desc, valA, valB, easedT, context = null) {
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
  if (type === 'pathD') {
    return interpolatePathD(String(valA ?? ''), String(valB ?? ''), easedT);
  }
  if (type === 'widthProfile') {
    return interpolateWidthProfile(valA, valB, easedT, context?.baseHalf);
  }
  return easedT < 0.999 ? valA : valB;
}

export function sampleTrackAtTime(track, timeMs, desc, context = null) {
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
      return { active: true, value: interpolateTrackValue(desc, a.value, b.value, easedT, context) };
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

export function moveKeyframeGroup(anim, objId, entries, newTimeMs) {
  const next = normalizeArtboardAnimation(anim, anim?.artboardId);
  const objTracks = next.tracks[objId];
  if (!objTracks || !Array.isArray(entries) || entries.length === 0) return next;
  const clampedTime = clamp(Math.round(Number(newTimeMs) || 0), 0, next.durationMs);
  const touchedTracks = new Set();
  for (const entry of entries) {
    const track = objTracks[entry.propPath];
    if (!track) continue;
    const target = track.keyframes.find((k) => k.id === entry.kfId);
    if (!target) continue;
    target.timeMs = clampedTime;
    touchedTracks.add(track);
  }
  touchedTracks.forEach((tr) => {
    tr.keyframes.sort((a, b) => a.timeMs - b.timeMs);
  });
  return next;
}

export function deleteKeyframeGroup(anim, objId, entries) {
  const next = normalizeArtboardAnimation(anim, anim?.artboardId);
  const objTracks = next.tracks[objId];
  if (!objTracks || !Array.isArray(entries) || entries.length === 0) return next;
  const removeByTrack = new Map();
  for (const entry of entries) {
    if (!removeByTrack.has(entry.propPath)) removeByTrack.set(entry.propPath, new Set());
    removeByTrack.get(entry.propPath).add(entry.kfId);
  }
  removeByTrack.forEach((idSet, propPath) => {
    const track = objTracks[propPath];
    if (!track) return;
    track.keyframes = track.keyframes.filter((k) => !idSet.has(k.id));
    if (track.keyframes.length === 0) delete objTracks[propPath];
  });
  if (Object.keys(objTracks).length === 0) {
    delete next.tracks[objId];
  }
  return next;
}

export function updateKeyframeEasing(anim, objId, propPath, kfId, easing, bezier = null) {
  const next = normalizeArtboardAnimation(anim, anim?.artboardId);
  const track = next.tracks[objId]?.[propPath];
  if (!track) return next;
  const target = track.keyframes.find((k) => k.id === kfId);
  if (!target) return next;
  target.easing = easing || 'easeInOut';
  target.bezier = Array.isArray(bezier) ? [...bezier] : null;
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

export function isTextAnimationObject(obj) {
  return obj?.kind === 'text';
}

export function getAnimationClipboardSlot(obj) {
  return isTextAnimationObject(obj) ? 'text' : 'object';
}

/**
 * Extracts a deep-cloned, portable animation payload from a single object.
 * Classifies the clip strictly as 'text' or 'object' (non-text) so text-specific
 * animations never mix with vector/image/shape/group animations.
 */
export function copyObjectAnimation(anim, sourceObj) {
  if (!sourceObj?.id) return null;
  const norm = normalizeArtboardAnimation(anim, anim?.artboardId);
  const rawTracks = norm.tracks?.[sourceObj.id];
  if (!rawTracks || typeof rawTracks !== 'object') return null;

  const tracks = {};
  let trackCount = 0;
  let keyframeCount = 0;

  Object.entries(rawTracks).forEach(([propPath, trk]) => {
    if (!trk || !Array.isArray(trk.keyframes) || trk.keyframes.length === 0) return;
    tracks[propPath] = {
      enabled: trk.enabled !== false,
      keyframes: trk.keyframes
        .map((kf) => ({
          timeMs: Number(kf.timeMs) || 0,
          value: cloneDeep(kf.value),
          easing: kf.easing || 'easeInOut',
          bezier: Array.isArray(kf.bezier) ? [...kf.bezier] : null,
        }))
        .sort((a, b) => a.timeMs - b.timeMs),
    };
    trackCount++;
    keyframeCount += tracks[propPath].keyframes.length;
  });

  if (trackCount === 0 || keyframeCount === 0) return null;

  const isText = isTextAnimationObject(sourceObj);
  return {
    version: 1,
    slot: isText ? 'text' : 'object',
    isText,
    sourceObjectId: sourceObj.id,
    sourceName: sourceObj.name || (isText ? 'Texto' : 'Objeto'),
    sourceKind: sourceObj.kind || 'shape',
    sourceDurationMs: norm.durationMs,
    sourceTransform: sourceObj.transform
      ? {
          x: Number(sourceObj.transform.x) || 0,
          y: Number(sourceObj.transform.y) || 0,
          width: Number(sourceObj.transform.width) || 0,
          height: Number(sourceObj.transform.height) || 0,
        }
      : null,
    trackCount,
    keyframeCount,
    tracks,
  };
}

/**
 * Checks whether a copied animation payload can be pasted onto `targetObj`.
 * Strictly separates text objects from all other object types.
 */
export function checkPasteAnimationCompatibility(clip, targetObj) {
  if (!clip || !clip.tracks || typeof clip.tracks !== 'object') {
    return { ok: false, reason: 'Nenhuma animação copiada.' };
  }
  if (!targetObj?.id) {
    return { ok: false, reason: 'Selecione um objeto de destino.' };
  }
  const clipIsText = Boolean(clip.isText ?? clip.slot === 'text');
  const targetIsText = isTextAnimationObject(targetObj);
  if (clipIsText && !targetIsText) {
    return {
      ok: false,
      reason: 'Animação copiada de Texto só pode ser colada em outro objeto de Texto.',
    };
  }
  if (!clipIsText && targetIsText) {
    return {
      ok: false,
      reason: 'Animação copiada de um objeto comum não pode ser colada em um objeto de Texto.',
    };
  }
  return { ok: true, reason: '' };
}

/**
 * Pastes all compatible tracks from a copied animation payload onto `targetObj`.
 * Generates fresh keyframe IDs, validates every track against `targetObj`'s descriptor
 * registry, optionally preserves the target's base position (relative X/Y delta),
 * and strictly enforces text vs. non-text separation.
 */
export function pasteObjectAnimation(
  anim,
  targetObj,
  clip,
  { replace = true, relativePosition = true } = {}
) {
  const next = normalizeArtboardAnimation(anim, anim?.artboardId);
  const compat = checkPasteAnimationCompatibility(clip, targetObj);
  if (!compat.ok) {
    return {
      ok: false,
      anim: next,
      appliedTracks: 0,
      skippedTracks: [],
      keyframeCount: 0,
      error: compat.reason,
    };
  }

  // Probe target with fill.type if the clip switches fill to 'deformable' so ADGS params resolve
  const fillTypeTrack = clip.tracks['fill.type'];
  const switchesToDeformable =
    !isTextAnimationObject(targetObj) &&
    fillTypeTrack?.keyframes?.some((kf) => kf?.value === 'deformable');
  const probeObj = switchesToDeformable
    ? { ...targetObj, fill: { ...(targetObj.fill || {}), type: 'deformable' } }
    : targetObj;

  const targetTracks = replace ? {} : cloneDeep(next.tracks[targetObj.id] || {});
  const skippedTracks = [];
  let appliedTracks = 0;
  let keyframeCount = 0;

  const hasSrcPos =
    relativePosition &&
    clip.sourceTransform &&
    Number.isFinite(Number(clip.sourceTransform.x)) &&
    Number.isFinite(Number(clip.sourceTransform.y)) &&
    targetObj.transform &&
    Number.isFinite(Number(targetObj.transform.x)) &&
    Number.isFinite(Number(targetObj.transform.y));
  const deltaX = hasSrcPos ? Number(targetObj.transform.x) - Number(clip.sourceTransform.x) : 0;
  const deltaY = hasSrcPos ? Number(targetObj.transform.y) - Number(clip.sourceTransform.y) : 0;

  Object.entries(clip.tracks).forEach(([propPath, trk]) => {
    if (!trk || !Array.isArray(trk.keyframes) || trk.keyframes.length === 0) return;
    if (isTextAnimationObject(targetObj) && (propPath === 'pathD' || propPath === 'widthProfile' || propPath.startsWith('fill.') || propPath.startsWith('stroke.'))) {
      skippedTracks.push(propPath);
      return;
    }
    if (!isTextAnimationObject(targetObj) && propPath.startsWith('text.')) {
      skippedTracks.push(propPath);
      return;
    }
    const desc = findParamDescriptor(probeObj, propPath);
    if (!desc) {
      skippedTracks.push(propPath);
      return;
    }
    const kfs = trk.keyframes
      .map((kf) => {
        let rawVal = cloneDeep(kf.value);
        if (hasSrcPos && propPath === 'transform.x' && Number.isFinite(Number(rawVal))) {
          rawVal = Math.round((Number(rawVal) + deltaX) * 100) / 100;
        } else if (hasSrcPos && propPath === 'transform.y' && Number.isFinite(Number(rawVal))) {
          rawVal = Math.round((Number(rawVal) + deltaY) * 100) / 100;
        }
        return {
          id: createId('kf'),
          timeMs: clamp(Math.round(Number(kf.timeMs) || 0), 0, next.durationMs),
          value: coerceParamValue(desc, rawVal),
          easing: kf.easing || 'easeInOut',
          bezier: Array.isArray(kf.bezier) ? [...kf.bezier] : null,
        };
      })
      .sort((a, b) => a.timeMs - b.timeMs);

    targetTracks[propPath] = {
      enabled: trk.enabled !== false,
      keyframes: kfs,
    };
    appliedTracks++;
    keyframeCount += kfs.length;
  });

  if (appliedTracks === 0) {
    return {
      ok: false,
      anim: next,
      appliedTracks: 0,
      skippedTracks,
      keyframeCount: 0,
      error: 'Nenhuma trilha compatível encontrada para este objeto.',
    };
  }

  next.tracks[targetObj.id] = targetTracks;
  return {
    ok: true,
    anim: next,
    appliedTracks,
    skippedTracks,
    keyframeCount,
    error: '',
  };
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
  const context = propPath === 'widthProfile'
    ? { baseHalf: Math.max(0.5, (Number(getEffectivePropertyValue(obj, anim, 'stroke.width', timeMs)) || 4) * 0.5) }
    : null;
  const sampled = sampleTrackAtTime(track, timeMs, desc, context);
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
  const mutatedIds = new Set();
  const oopDirectSyncIds = new Set();
  let mutated = false;

  Object.entries(anim.tracks).forEach(([objId, objTracks]) => {
    const orig = baseDoc.objects?.[objId];
    if (!orig || orig.artboardId !== artboardId) return;
    let clonedObj = null;
    let touchedOopConfig = false;

    const entries = Object.entries(objTracks || {});
    // Apply pathD first, fill.type before fill.adgs.*, stroke.width before widthProfile, and cornerStyle.* after pathD.
    const orderRank = (k) => {
      if (k === 'pathD') return 0;
      if (k === 'fill.type') return 1;
      if (k === 'widthProfile') return 3;
      if (k.startsWith('fill.adgs.')) return 4;
      if (k.startsWith('cornerStyle.')) return 5;
      return 2;
    };
    entries.sort(([a], [b]) => orderRank(a) - orderRank(b));

    let pendingCornerStyle = null;
    let touchedAdgs = false;

    entries.forEach(([propPath, track]) => {
      if (!track || track.enabled === false || !track.keyframes?.length) return;
      const descProbe = propPath.startsWith('fill.adgs.') || propPath.startsWith('cornerStyle.')
        ? (clonedObj || orig)
        : orig;
      const desc = findParamDescriptor(descProbe, propPath);
      const trackContext = propPath === 'widthProfile'
        ? { baseHalf: Math.max(0.5, (Number((clonedObj || orig)?.stroke?.width) || 4) * 0.5) }
        : null;
      const sampled = sampleTrackAtTime(track, t, desc, trackContext);
      if (!sampled.active) return;
      if (!clonedObj) clonedObj = cloneDeep(orig);

      if (propPath === 'pathD') {
        const applied = applySvgPathDToObject(clonedObj, sampled.value, {
          worldCoords: false,
          normalizeBounds: false,
        });
        if (applied.ok && applied.nextObj) {
          clonedObj = applied.nextObj;
        }
        return;
      }

      if (propPath === 'widthProfile') {
        const cleanProf = coerceParamValue(desc || { type: 'widthProfile' }, sampled.value);
        if (cleanProf.length >= 2) {
          clonedObj.widthProfile = cleanProf;
        } else {
          delete clonedObj.widthProfile;
        }
        return;
      }

      if (propPath.startsWith('cornerStyle.')) {
        if (!pendingCornerStyle) {
          pendingCornerStyle = {
            radius: Number(getValueAtPath(clonedObj, 'cornerStyle.radius', 0)) || 0,
            radius2: Number(getValueAtPath(clonedObj, 'cornerStyle.radius2', 0)) || 0,
            style: getValueAtPath(clonedObj, 'cornerStyle.style', 'round') || 'round',
          };
        }
        const key = propPath.slice('cornerStyle.'.length);
        pendingCornerStyle[key] = coerceParamValue(desc, sampled.value);
        return;
      }

      if (propPath.startsWith('fill.adgs.')) {
        if (!touchedAdgs) {
          touchedAdgs = true;
          if (!clonedObj.fill) clonedObj.fill = { type: 'deformable', opacity: 1 };
          if (!clonedObj.fill.adgs) {
            clonedObj.fill.adgs = normalizeAdgsConfig(
              { ...captureAdgsReference(clonedObj) },
              clonedObj.fill.gradientStops
            );
          } else {
            clonedObj.fill.adgs = normalizeAdgsConfig(
              clonedObj.fill.adgs,
              clonedObj.fill.gradientStops
            );
          }
        }
      }

      if (propPath.startsWith('objectsOnPathMeta.config.')) {
        if (!touchedOopConfig) {
          touchedOopConfig = true;
          if (clonedObj.objectsOnPathMeta?.live) {
            clonedObj.objectsOnPathMeta.config = mergeOopConfig(
              OOP_DEFAULT_CONFIG,
              clonedObj.objectsOnPathMeta.config || {}
            );
          }
        }
        oopDirectSyncIds.add(objId);
      }

      const coerced = coerceParamValue(desc, sampled.value);
      setValueAtPath(clonedObj, propPath, coerced);

      // Promote rect -> roundedRect so animating cornerRadius works on plain rectangles too.
      if (propPath === 'cornerRadius' && clonedObj.kind === 'shape') {
        if (clonedObj.shapeKind === 'rect' && Number(coerced) > 0) {
          clonedObj.shapeKind = 'roundedRect';
        }
      }

      // Auto-initialize ADGS config if a fill.type keyframe switched to 'deformable'.
      if (propPath === 'fill.type' && coerced === 'deformable' && !clonedObj.fill?.adgs) {
        clonedObj.fill.adgs = normalizeAdgsConfig(
          { ...captureAdgsReference(clonedObj) },
          clonedObj.fill.gradientStops
        );
      }

      // Keep text.italic and text.fontStyle synchronized
      if (propPath === 'text.italic' && clonedObj.kind === 'text' && clonedObj.text) {
        clonedObj.text.fontStyle = coerced ? 'italic' : 'normal';
      }

      // Keep text.backgroundEnabled gating text.backgroundColor cleanly
      if (propPath === 'text.backgroundEnabled' && clonedObj.kind === 'text' && clonedObj.text) {
        if (!coerced) {
          clonedObj.text.backgroundColor = null;
        } else if (!clonedObj.text.backgroundColor) {
          clonedObj.text.backgroundColor = '#2563EB';
        }
      }
    });

    if (clonedObj?.kind === 'text' && clonedObj.text) {
      if (clonedObj.text.backgroundEnabled === false) {
        clonedObj.text.backgroundColor = null;
      }
      const rMode = clonedObj.text.revealMode || 'none';
      if (rMode !== 'none') {
        const rProg = clonedObj.text.revealProgress !== undefined ? clonedObj.text.revealProgress : 1;
        applyTextReveal(clonedObj.text, rMode, rProg, Boolean(clonedObj.text.revealCursor), t);
      }
    }

    if (pendingCornerStyle && clonedObj?.kind === 'path') {
      clonedObj = applyCornerStyle(clonedObj, null, {
        radius: Math.max(0, Number(pendingCornerStyle.radius) || 0),
        radius2: Math.max(0, Number(pendingCornerStyle.radius2 ?? pendingCornerStyle.radius) || 0),
        style: pendingCornerStyle.style || 'round',
        cornersOnly: true,
      });
    }

    if (clonedObj) {
      nextObjects[objId] = clonedObj;
      mutatedIds.add(objId);
      mutated = true;
    }
  });

  // Sync live Objects on Path groups whose config OR referenced path/source objects changed
  if (mutated) {
    const oopToSync = new Set(oopDirectSyncIds);
    Object.values(nextObjects).forEach((o) => {
      const m = o?.objectsOnPathMeta;
      if (!o || o.kind !== 'group' || !m?.live || o.artboardId !== artboardId) return;
      if (oopToSync.has(o.id)) return;
      const pathChanged = mutatedIds.has(m.pathId);
      const sourceChanged = (m.sourceObjectIds || []).some((sid) => mutatedIds.has(sid));
      if (pathChanged || sourceChanged) {
        oopToSync.add(o.id);
      }
    });

    if (oopToSync.size > 0) {
      const shadowDoc = { ...baseDoc, objects: nextObjects };
      oopToSync.forEach((gid) => {
        const curG = nextObjects[gid];
        if (!curG?.objectsOnPathMeta?.live) return;
        const origG = baseDoc.objects?.[gid];
        // Ensure we never mutate baseDoc objects or meta
        const safeG = cloneDeep(curG);
        safeG.objectsOnPathMeta.config = mergeOopConfig(OOP_DEFAULT_CONFIG, safeG.objectsOnPathMeta.config || {});
        const savedTransform = { ...(safeG.transform || {}) };
        const hasAnimScale =
          Math.abs(Number(savedTransform.scaleX ?? 1) - 1) > 1e-4 ||
          Math.abs(Number(savedTransform.scaleY ?? 1) - 1) > 1e-4;
        const hasAnimRot =
          origG?.transform && Math.abs(Number(savedTransform.rotation ?? 0) - Number(origG.transform.rotation ?? 0)) > 1e-4;
        const hasAnimSkew =
          origG?.transform &&
          (Math.abs(Number(savedTransform.skewX ?? 0) - Number(origG.transform.skewX ?? 0)) > 1e-4 ||
            Math.abs(Number(savedTransform.skewY ?? 0) - Number(origG.transform.skewY ?? 0)) > 1e-4);
        const hasAnimPivot =
          origG?.transform &&
          (Math.abs(Number(savedTransform.pivotX ?? 0.5) - Number(origG.transform.pivotX ?? 0.5)) > 1e-4 ||
            Math.abs(Number(savedTransform.pivotY ?? 0.5) - Number(origG.transform.pivotY ?? 0.5)) > 1e-4);
        const savedOpacity = safeG.opacity;

        nextObjects[gid] = safeG;
        const synced = syncObjectsOnPathGroupInShadowDoc(shadowDoc, gid, { force: oopDirectSyncIds.has(gid) });
        if (synced && nextObjects[gid]) {
          nextObjects[gid].opacity = savedOpacity;
          if (hasAnimScale) {
            nextObjects[gid].transform.scaleX = savedTransform.scaleX;
            nextObjects[gid].transform.scaleY = savedTransform.scaleY;
          }
          if (hasAnimRot) {
            nextObjects[gid].transform.rotation = savedTransform.rotation;
          }
          if (hasAnimSkew) {
            nextObjects[gid].transform.skewX = savedTransform.skewX;
            nextObjects[gid].transform.skewY = savedTransform.skewY;
          }
          if (hasAnimPivot) {
            nextObjects[gid].transform.pivotX = savedTransform.pivotX;
            nextObjects[gid].transform.pivotY = savedTransform.pivotY;
          }
        }
      });
    }
  }

  if (!mutated) return baseDoc;
  return { ...baseDoc, objects: nextObjects };
}

/**
 * Resolves targeted keyframes for batch timeline operations (explicit entries > single propPath > all tracks of object).
 */
function resolveTargetKeyframeRefs(objTracks, { propPath = null, entries = null } = {}) {
  const refs = [];
  if (!objTracks || typeof objTracks !== 'object') return refs;
  if (Array.isArray(entries) && entries.length > 0) {
    entries.forEach((e) => {
      if (!e?.propPath || !e?.kfId) return;
      const trk = objTracks[e.propPath];
      const kf = trk?.keyframes?.find((k) => k.id === e.kfId);
      if (kf) refs.push({ propPath: e.propPath, kfId: kf.id, timeMs: kf.timeMs });
    });
    return refs;
  }
  if (propPath) {
    const trk = objTracks[propPath];
    (trk?.keyframes || []).forEach((kf) => {
      refs.push({ propPath, kfId: kf.id, timeMs: kf.timeMs });
    });
    return refs;
  }
  Object.entries(objTracks).forEach(([pp, trk]) => {
    (trk?.keyframes || []).forEach((kf) => {
      refs.push({ propPath: pp, kfId: kf.id, timeMs: kf.timeMs });
    });
  });
  return refs;
}

/**
 * Duplicates targeted keyframes with fresh IDs and a time offset clamped to [0, durationMs].
 */
export function duplicateKeyframes(anim, objId, { propPath = null, entries = null, offsetMs = null } = {}) {
  const next = normalizeArtboardAnimation(cloneDeep(anim), anim?.artboardId);
  const objTracks = next.tracks?.[objId];
  const refs = resolveTargetKeyframeRefs(objTracks, { propPath, entries });
  if (refs.length === 0) return { anim: next, createdEntries: [], count: 0 };

  const dur = next.durationMs;
  const times = refs.map((r) => r.timeMs);
  const minT = Math.min(...times);
  const maxT = Math.max(...times);
  let delta = Number.isFinite(Number(offsetMs))
    ? Math.round(Number(offsetMs))
    : Math.max(200, Math.round((maxT - minT) * 0.25) || 350);

  // If duplicating forward pushes past the end of the timeline, nudge back so copies stay distinct
  if (maxT + delta > dur) {
    const spaceRight = dur - maxT;
    if (spaceRight >= 50) {
      delta = spaceRight;
    } else {
      delta = -Math.min(minT, Math.max(200, Math.round((maxT - minT) * 0.25) || 350));
    }
  }
  if (delta === 0) delta = minT >= 100 ? -100 : Math.min(100, dur - maxT);

  const createdEntries = [];
  const refsByProp = new Map();
  refs.forEach((r) => {
    if (!refsByProp.has(r.propPath)) refsByProp.set(r.propPath, new Set());
    refsByProp.get(r.propPath).add(r.kfId);
  });

  refsByProp.forEach((idSet, pp) => {
    const trk = objTracks[pp];
    if (!trk) return;
    const additions = [];
    trk.keyframes.forEach((kf) => {
      if (!idSet.has(kf.id)) return;
      const newId = createId('kf');
      const newTime = clamp(Math.round(kf.timeMs + delta), 0, dur);
      additions.push({
        id: newId,
        timeMs: newTime,
        value: cloneDeep(kf.value),
        easing: kf.easing || 'easeInOut',
        bezier: Array.isArray(kf.bezier) ? [...kf.bezier] : null,
      });
      createdEntries.push({ propPath: pp, kfId: newId, timeMs: newTime });
    });
    trk.keyframes.push(...additions);
    trk.keyframes.sort((a, b) => a.timeMs - b.timeMs);
  });

  return { anim: next, createdEntries, count: createdEntries.length };
}

/**
 * Mirrors targeted keyframe timestamps around their [minT, maxT] span so the animation plays backwards.
 */
export function reverseKeyframes(anim, objId, { propPath = null, entries = null } = {}) {
  const next = normalizeArtboardAnimation(cloneDeep(anim), anim?.artboardId);
  const objTracks = next.tracks?.[objId];
  const refs = resolveTargetKeyframeRefs(objTracks, { propPath, entries });
  if (refs.length < 2) return { anim: next, reversed: false, count: refs.length };

  const times = refs.map((r) => r.timeMs);
  const minT = Math.min(...times);
  const maxT = Math.max(...times);
  if (maxT <= minT) return { anim: next, reversed: false, count: refs.length };

  const refsByProp = new Map();
  refs.forEach((r) => {
    if (!refsByProp.has(r.propPath)) refsByProp.set(r.propPath, new Set());
    refsByProp.get(r.propPath).add(r.kfId);
  });

  const dur = next.durationMs;
  refsByProp.forEach((idSet, pp) => {
    const trk = objTracks[pp];
    if (!trk) return;
    trk.keyframes.forEach((kf) => {
      if (!idSet.has(kf.id)) return;
      kf.timeMs = clamp(Math.round(minT + maxT - kf.timeMs), 0, dur);
    });
    trk.keyframes.sort((a, b) => a.timeMs - b.timeMs);
  });

  return { anim: next, reversed: true, count: refs.length };
}

/**
 * Scales targeted keyframe timestamps proportionally around anchorMs (default: earliest target keyframe).
 */
export function scaleKeyframeTimes(anim, objId, factor, { propPath = null, entries = null, anchorMs = null } = {}) {
  const next = normalizeArtboardAnimation(cloneDeep(anim), anim?.artboardId);
  const safeFactor = clamp(Number(factor) || 1, 0.1, 10);
  const objTracks = next.tracks?.[objId];
  const refs = resolveTargetKeyframeRefs(objTracks, { propPath, entries });
  if (refs.length === 0 || Math.abs(safeFactor - 1) < 1e-4) {
    return { anim: next, scaled: false, count: refs.length };
  }

  const minT = Math.min(...refs.map((r) => r.timeMs));
  const anchor = anchorMs !== null && Number.isFinite(Number(anchorMs)) ? Number(anchorMs) : minT;
  const dur = next.durationMs;

  const refsByProp = new Map();
  refs.forEach((r) => {
    if (!refsByProp.has(r.propPath)) refsByProp.set(r.propPath, new Set());
    refsByProp.get(r.propPath).add(r.kfId);
  });

  refsByProp.forEach((idSet, pp) => {
    const trk = objTracks[pp];
    if (!trk) return;
    trk.keyframes.forEach((kf) => {
      if (!idSet.has(kf.id)) return;
      kf.timeMs = clamp(Math.round(anchor + (kf.timeMs - anchor) * safeFactor), 0, dur);
    });
    trk.keyframes.sort((a, b) => a.timeMs - b.timeMs);
  });

  return { anim: next, scaled: true, count: refs.length, factor: safeFactor };
}

/**
 * Advances playhead time respecting loop, ping-pong, and optional [minMs, maxMs] work-area bounds.
 */
export function stepPlayheadTime(
  currentMs,
  deltaMs,
  durationMs,
  { loop = true, pingPong = false, direction = 1, minMs = 0, maxMs = null } = {}
) {
  const dur = Math.max(100, Number(durationMs) || 4000);
  const lo = clamp(Number.isFinite(Number(minMs)) ? Number(minMs) : 0, 0, Math.max(0, dur - 1));
  const rawHi = maxMs !== null && Number.isFinite(Number(maxMs)) ? Number(maxMs) : dur;
  const hi = clamp(rawHi, Math.min(dur, lo + 100), dur);
  const span = Math.max(1, hi - lo);
  let dir = direction >= 0 ? 1 : -1;
  let next = currentMs + deltaMs * dir;
  let ended = false;

  if (pingPong) {
    if (next >= hi) {
      if (loop) {
        next = hi - (next - hi);
        dir = -1;
      } else {
        next = hi;
        ended = true;
      }
    } else if (next <= lo) {
      if (loop) {
        next = lo + (lo - next);
        dir = 1;
      } else {
        next = lo;
        ended = true;
      }
    }
  } else if (next >= hi) {
    if (loop) {
      next = lo + ((next - lo) % span);
    } else {
      next = hi;
      ended = true;
    }
  } else if (next < lo) {
    next = loop ? lo + ((((next - lo) % span) + span) % span) : lo;
  }

  return { timeMs: clamp(next, lo, hi), direction: dir, ended };
}

/**
 * Pure affine transform & pivot math shared between the live stage, inspector, and tests.
 * Keeps (px, py) = (width * pivotX, height * pivotY) as the exact fixed point of
 * rotation, skew, AND scale — even when flipX/flipY is enabled.
 */
export function getObjectPivotPoint(objOrTransform) {
  const tr = objOrTransform?.transform ? objOrTransform.transform : (objOrTransform || {});
  const w = Math.max(0, Number(tr.width) || 0);
  const h = Math.max(0, Number(tr.height) || 0);
  const pivotX = Number.isFinite(Number(tr.pivotX)) ? Number(tr.pivotX) : 0.5;
  const pivotY = Number.isFinite(Number(tr.pivotY)) ? Number(tr.pivotY) : 0.5;
  return { pivotX, pivotY, px: w * pivotX, py: h * pivotY, width: w, height: h };
}

function mul2x2(m1, m2) {
  return {
    a: m1.a * m2.a + m1.c * m2.b,
    b: m1.b * m2.a + m1.d * m2.b,
    c: m1.a * m2.c + m1.c * m2.d,
    d: m1.b * m2.c + m1.d * m2.d,
  };
}

/**
 * Computes the 2x2 linear matrix L = R(rot) * SkewX(skx) * SkewY(sky) * S(sx, sy).
 * Note: flipX/flipY mirrors the geometry inside its own box BEFORE L is applied,
 * so the box pivot (px, py) stays fixed under rotate/skew/scale even when flipped.
 */
export function getObjectLinearMatrix(transform = {}) {
  const rad = ((Number(transform.rotation) || 0) * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const skx = Math.tan(((Number(transform.skewX) || 0) * Math.PI) / 180);
  const sky = Math.tan(((Number(transform.skewY) || 0) * Math.PI) / 180);
  const sx = Number.isFinite(Number(transform.scaleX)) ? Number(transform.scaleX) : 1;
  const sy = Number.isFinite(Number(transform.scaleY)) ? Number(transform.scaleY) : 1;

  let m = { a: cos, b: sin, c: -sin, d: cos };
  if (Math.abs(skx) > 1e-8) m = mul2x2(m, { a: 1, b: 0, c: skx, d: 1 });
  if (Math.abs(sky) > 1e-8) m = mul2x2(m, { a: 1, b: sky, c: 0, d: 1 });
  if (Math.abs(sx - 1) > 1e-8 || Math.abs(sy - 1) > 1e-8) m = mul2x2(m, { a: sx, b: 0, c: 0, d: sy });
  return m;
}

export function applyLinearMatrix(m, vx, vy) {
  return { x: m.a * vx + m.c * vy, y: m.b * vx + m.d * vy };
}

export function invertLinearMatrix(m) {
  const det = m.a * m.d - m.b * m.c;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-8) return null;
  const inv = 1 / det;
  return { a: m.d * inv, b: -m.b * inv, c: -m.c * inv, d: m.a * inv };
}

/**
 * Builds an SVG transform attribute string for an animated object where
 * scale is applied around (px, py) BEFORE flipX/flipY so the pivot never jumps.
 */
export function computeAnimatedTransformString(obj, offsetX = 0, offsetY = 0) {
  const tr = obj?.transform || {};
  const relX = (Number(tr.x) || 0) - offsetX;
  const relY = (Number(tr.y) || 0) - offsetY;
  const width = Number(tr.width) || 0;
  const height = Number(tr.height) || 0;
  const rotation = Number(tr.rotation) || 0;
  const skewX = Number(tr.skewX) || 0;
  const skewY = Number(tr.skewY) || 0;
  const sx = Number.isFinite(Number(tr.scaleX)) ? Number(tr.scaleX) : 1;
  const sy = Number.isFinite(Number(tr.scaleY)) ? Number(tr.scaleY) : 1;
  const flipX = Boolean(tr.flipX);
  const flipY = Boolean(tr.flipY);
  const pivotX = Number.isFinite(Number(tr.pivotX)) ? Number(tr.pivotX) : 0.5;
  const pivotY = Number.isFinite(Number(tr.pivotY)) ? Number(tr.pivotY) : 0.5;
  const px = width * pivotX;
  const py = height * pivotY;

  const hasSkew = Math.abs(skewX) > 1e-4 || Math.abs(skewY) > 1e-4;
  const hasScale = Math.abs(sx - 1) > 1e-4 || Math.abs(sy - 1) > 1e-4;

  const parts = [`translate(${relX}, ${relY})`];
  if (Math.abs(rotation) > 1e-4) parts.push(`rotate(${rotation}, ${px}, ${py})`);
  if (hasSkew || hasScale) {
    parts.push(`translate(${px}, ${py})`);
    if (Math.abs(skewX) > 1e-4) parts.push(`skewX(${skewX})`);
    if (Math.abs(skewY) > 1e-4) parts.push(`skewY(${skewY})`);
    if (hasScale) parts.push(`scale(${sx}, ${sy})`);
    parts.push(`translate(${-px}, ${-py})`);
  }
  if (flipX || flipY) {
    parts.push(`translate(${flipX ? width : 0}, ${flipY ? height : 0}) scale(${flipX ? -1 : 1}, ${flipY ? -1 : 1})`);
  }
  return parts.join(' ');
}

/**
 * Maps an unflipped local box point (lx, ly) to world/artboard coordinates.
 */
export function objectLocalToWorld(lx, ly, objOrTransform) {
  const tr = objOrTransform?.transform ? objOrTransform.transform : (objOrTransform || {});
  const { px, py } = getObjectPivotPoint(tr);
  const m = getObjectLinearMatrix(tr);
  const lv = applyLinearMatrix(m, lx - px, ly - py);
  return {
    x: (Number(tr.x) || 0) + px + lv.x,
    y: (Number(tr.y) || 0) + py + lv.y,
  };
}

/**
 * Maps a world/artboard coordinate (wx, wy) back to unflipped local box coordinates.
 */
export function worldPointToObjectLocal(wx, wy, objOrTransform) {
  const tr = objOrTransform?.transform ? objOrTransform.transform : (objOrTransform || {});
  const { px, py } = getObjectPivotPoint(tr);
  const m = getObjectLinearMatrix(tr);
  const inv = invertLinearMatrix(m);
  if (!inv) return { x: wx - (Number(tr.x) || 0), y: wy - (Number(tr.y) || 0) };
  const vx = wx - ((Number(tr.x) || 0) + px);
  const vy = wy - ((Number(tr.y) || 0) + py);
  const lv = applyLinearMatrix(inv, vx, vy);
  return { x: px + lv.x, y: py + lv.y };
}

/**
 * Computes the exact (dx, dy) position adjustment needed when changing an object's pivot
 * from its current (pivotX, pivotY) to (nextPivotX, nextPivotY) so the object stays
 * 100% visually stationary under rotation, skew, and scale.
 */
export function computePivotShiftCompensation(transform, nextPivotX, nextPivotY) {
  const tr = transform || {};
  const { px: p1x, py: p1y, width, height } = getObjectPivotPoint(tr);
  const p2x = width * nextPivotX;
  const p2y = height * nextPivotY;
  const dpx = p2x - p1x;
  const dpy = p2y - p1y;
  const m = getObjectLinearMatrix(tr);
  const ldp = applyLinearMatrix(m, dpx, dpy);
  const dx = ldp.x - dpx;
  const dy = ldp.y - dpy;
  return {
    dx,
    dy,
    nextX: (Number(tr.x) || 0) + dx,
    nextY: (Number(tr.y) || 0) + dy,
  };
}
