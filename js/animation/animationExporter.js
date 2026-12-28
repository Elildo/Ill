/**
 * Exporters & Importers for Illustra Studio object animations:
 * - Portable JSON animation bundle (objects, layers, resources & animation tracks — lossless round-trip)
 * - Backwards-compatible animation-only JSON (illustra-animation-v1)
 * - CSS @keyframes snippet (transform, opacity, colors)
 * - SMIL <animate> / <animateTransform> preview snippet
 */

import { createId } from '../core/id.js';
import { cloneDeep, createLayerObject } from '../core/objectManager.js';
import { normalizeLayerTree } from '../layers/layerEngine.js';
import { formatCssTimingFunction } from './animationEasings.js';
import {
  createEmptyArtboardAnimation,
  getValueAtPath,
  normalizeArtboardAnimation,
} from './animationSchema.js';
import { getAnimationStats, sampleTrackAtTime } from './animationEngine.js';

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function sanitizeIdent(str, fallback = 'obj') {
  const clean = String(str || fallback)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return clean || fallback;
}

function isPlainObject(val) {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

function stripForbiddenKeys(value, depth = 0) {
  if (depth > 40 || value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    return value.map((item) => stripForbiddenKeys(item, depth + 1));
  }
  const out = {};
  Object.keys(value).forEach((k) => {
    if (FORBIDDEN_KEYS.has(k)) return;
    out[k] = stripForbiddenKeys(value[k], depth + 1);
  });
  return out;
}

function collectArtboardBundleData(doc, artboard) {
  const artId = artboard?.id;
  const allObjects = isPlainObject(doc?.objects) ? doc.objects : {};
  const allLayers = Array.isArray(doc?.layers) ? doc.layers : [];
  const collectedObjects = {};
  const visitedObjIds = new Set();

  const collectObject = (oid) => {
    if (!oid || typeof oid !== 'string' || visitedObjIds.has(oid)) return;
    const obj = allObjects[oid];
    if (!isPlainObject(obj)) return;
    visitedObjIds.add(oid);
    collectedObjects[oid] = cloneDeep(obj);

    // Follow group children
    if (Array.isArray(obj.childIds)) {
      obj.childIds.forEach((cid) => collectObject(cid));
    }
    // Follow cross-object references so imported animations remain intact
    if (typeof obj.text?.textPathId === 'string') collectObject(obj.text.textPathId);
    if (typeof obj.maskId === 'string') collectObject(obj.maskId);
    if (typeof obj.maskObjectId === 'string') collectObject(obj.maskObjectId);
    if (typeof obj.clipObjectId === 'string') collectObject(obj.clipObjectId);
    if (typeof obj.clipTargetId === 'string') collectObject(obj.clipTargetId);
    if (isPlainObject(obj.objectsOnPathMeta)) {
      if (typeof obj.objectsOnPathMeta.pathId === 'string') {
        collectObject(obj.objectsOnPathMeta.pathId);
      }
      if (Array.isArray(obj.objectsOnPathMeta.sourceObjectIds)) {
        obj.objectsOnPathMeta.sourceObjectIds.forEach((sid) => collectObject(sid));
      }
    }
    // Follow slot source ref inside OOP generated items
    if (typeof obj.oopSourceObjectId === 'string') collectObject(obj.oopSourceObjectId);
  };

  // Seed with every object belonging to this artboard
  Object.values(allObjects).forEach((obj) => {
    if (obj && obj.id && (!artId || obj.artboardId === artId)) {
      collectObject(obj.id);
    }
  });

  // Collect layers belonging to this artboard or referenced by any collected object
  const layerMap = new Map(allLayers.filter((l) => l && l.id).map((l) => [l.id, l]));
  const neededLayerIds = new Set();

  const includeLayerAndAncestors = (lid) => {
    let curId = lid;
    let guard = 0;
    while (curId && guard++ < 64) {
      if (neededLayerIds.has(curId)) break;
      const lyr = layerMap.get(curId);
      if (!lyr) break;
      neededLayerIds.add(curId);
      curId = lyr.parentLayerId || null;
    }
  };

  allLayers.forEach((lyr) => {
    if (!lyr || !lyr.id) return;
    if (!artId || lyr.artboardId === artId) {
      includeLayerAndAncestors(lyr.id);
    }
  });

  Object.values(collectedObjects).forEach((obj) => {
    if (obj.layerId) includeLayerAndAncestors(obj.layerId);
  });

  // Preserve original layer stacking order
  const collectedLayers = allLayers
    .filter((lyr) => lyr && neededLayerIds.has(lyr.id))
    .map((lyr) => {
      const copy = cloneDeep(lyr);
      copy.childLayerIds = Array.isArray(copy.childLayerIds)
        ? copy.childLayerIds.filter((cid) => neededLayerIds.has(cid))
        : [];
      copy.objectIds = Array.isArray(copy.objectIds)
        ? copy.objectIds.filter((oid) => Boolean(collectedObjects[oid]))
        : [];
      return copy;
    });

  // Collect only referenced symbols and patterns so the JSON stays self-contained & compact
  const symbols = {};
  const patterns = {};
  const docSymbols = isPlainObject(doc?.symbols) ? doc.symbols : {};
  const docPatterns = isPlainObject(doc?.patterns) ? doc.patterns : {};

  Object.values(collectedObjects).forEach((obj) => {
    if (obj.kind === 'symbolInstance' && obj.symbolId && docSymbols[obj.symbolId]) {
      symbols[obj.symbolId] = cloneDeep(docSymbols[obj.symbolId]);
    }
    if (obj.fill?.patternId && docPatterns[obj.fill.patternId]) {
      patterns[obj.fill.patternId] = cloneDeep(docPatterns[obj.fill.patternId]);
    }
    if (obj.stroke?.patternId && docPatterns[obj.stroke.patternId]) {
      patterns[obj.stroke.patternId] = cloneDeep(docPatterns[obj.stroke.patternId]);
    }
  });

  const resources = {};
  if (Object.keys(symbols).length > 0) resources.symbols = symbols;
  if (Object.keys(patterns).length > 0) resources.patterns = patterns;

  return {
    objects: collectedObjects,
    layers: collectedLayers,
    resources,
  };
}

function buildArtboardMeta(artboard) {
  const meta = {
    id: artboard?.id || null,
    name: artboard?.name || 'Prancheta',
    width: Number(artboard?.width) > 0 ? Number(artboard.width) : 1080,
    height: Number(artboard?.height) > 0 ? Number(artboard.height) : 1080,
  };
  if (artboard?.backgroundColor !== undefined) meta.backgroundColor = artboard.backgroundColor;
  if (artboard?.backgroundOpacity !== undefined) meta.backgroundOpacity = artboard.backgroundOpacity;
  if (artboard?.background !== undefined) meta.background = cloneDeep(artboard.background);
  return meta;
}

/**
 * Exports an artboard's animation (and by default all its objects, layers & referenced
 * symbols/patterns) as a portable, self-contained JSON string.
 */
export function exportAnimationToJson(doc, artboard, anim, options = {}) {
  const includeObjects = options.includeObjects !== false;
  const cleanAnim = normalizeArtboardAnimation(anim, artboard?.id);

  const payload = {
    format: 'illustra-animation-v1',
    version: includeObjects ? 2 : 1,
    exportedAt: new Date().toISOString(),
    documentName: doc?.name || 'Documento',
    artboard: buildArtboardMeta(artboard),
    animation: cleanAnim,
  };

  if (includeObjects) {
    const bundle = collectArtboardBundleData(doc, artboard);
    // Keep only tracks whose objects are actually exported (or all tracks if objects map is empty)
    const filteredTracks = {};
    Object.entries(cleanAnim.tracks || {}).forEach(([oid, objTracks]) => {
      if (bundle.objects[oid]) {
        filteredTracks[oid] = objTracks;
      }
    });
    payload.animation = {
      ...cleanAnim,
      tracks: Object.keys(filteredTracks).length > 0 ? filteredTracks : cleanAnim.tracks,
    };
    payload.layers = bundle.layers;
    payload.objects = bundle.objects;
    if (Object.keys(bundle.resources).length > 0) {
      payload.resources = bundle.resources;
    }
  }

  return JSON.stringify(payload, null, 2);
}

/**
 * Summarizes an already-parsed animation bundle for UI feedback.
 */
export function summarizeAnimationBundle(bundle) {
  const animStats = getAnimationStats(bundle?.animation);
  const objectCount = isPlainObject(bundle?.objects) ? Object.keys(bundle.objects).length : 0;
  const layerCount = Array.isArray(bundle?.layers) ? bundle.layers.length : 0;
  return {
    hasObjects: objectCount > 0,
    objectCount,
    layerCount,
    animatedObjectCount: animStats.objectCount,
    trackCount: animStats.trackCount,
    keyframeCount: animStats.keyframeCount,
    durationMs: bundle?.animation?.durationMs || 4000,
    fps: bundle?.animation?.fps || 30,
    artboardName: bundle?.artboard?.name || '',
  };
}

/**
 * Parses and strictly validates an animation JSON string.
 * Supports:
 * - Full portable bundle (illustra-animation-v1 v2 / v2 with objects, layers, resources & animation)
 * - Legacy animation-only illustra-animation-v1 (no objects)
 * - Raw animation object ({ durationMs, fps, tracks })
 */
export function parseAndValidateAnimationJson(rawText) {
  if (typeof rawText !== 'string' || !rawText.trim()) {
    return { ok: false, error: 'O arquivo JSON está vazio.' };
  }

  let rawParsed;
  try {
    rawParsed = JSON.parse(rawText);
  } catch {
    return { ok: false, error: 'JSON inválido. Verifique se o arquivo não está corrompido.' };
  }

  const data = stripForbiddenKeys(rawParsed);
  if (!isPlainObject(data)) {
    return { ok: false, error: 'Estrutura JSON inválida para animação.' };
  }

  const knownFormats = new Set(['illustra-animation-v1', 'illustra-animation-v2']);
  let rawAnim = null;
  if (data.format && !knownFormats.has(data.format)) {
    return { ok: false, error: `Formato não suportado: "${String(data.format)}".` };
  }

  if (isPlainObject(data.animation)) {
    rawAnim = data.animation;
  } else if (isPlainObject(data.tracks)) {
    rawAnim = data;
  } else {
    return {
      ok: false,
      error: 'O arquivo não contém dados de animação (campo "animation" ou "tracks").',
    };
  }

  const objects = {};
  if (data.objects !== undefined) {
    if (!isPlainObject(data.objects)) {
      return { ok: false, error: 'O campo "objects" do JSON está em formato inválido.' };
    }
    Object.entries(data.objects).forEach(([key, obj]) => {
      if (!isPlainObject(obj) || FORBIDDEN_KEYS.has(key)) return;
      const oid = typeof obj.id === 'string' && obj.id ? obj.id : key;
      const cloned = cloneDeep(obj);
      cloned.id = oid;
      objects[key] = cloned;
    });
  }

  const layers = Array.isArray(data.layers)
    ? data.layers
        .filter((l) => isPlainObject(l) && typeof l.id === 'string' && l.id)
        .map((l) => cloneDeep(l))
    : [];

  const resources = {
    symbols: isPlainObject(data.resources?.symbols)
      ? cloneDeep(data.resources.symbols)
      : (isPlainObject(data.symbols) ? cloneDeep(data.symbols) : {}),
    patterns: isPlainObject(data.resources?.patterns)
      ? cloneDeep(data.resources.patterns)
      : (isPlainObject(data.patterns) ? cloneDeep(data.patterns) : {}),
  };

  const artboard = isPlainObject(data.artboard) ? buildArtboardMeta(data.artboard) : null;
  const animation = normalizeArtboardAnimation(rawAnim, artboard?.id || null);

  const bundle = {
    format: data.format || 'illustra-animation-v1',
    version: Number(data.version) || (Object.keys(objects).length > 0 ? 2 : 1),
    documentName: typeof data.documentName === 'string' ? data.documentName : '',
    artboard,
    layers,
    objects,
    resources,
    animation,
  };

  const stats = summarizeAnimationBundle(bundle);
  if (!stats.hasObjects && stats.keyframeCount === 0) {
    return {
      ok: false,
      error: 'O arquivo JSON não contém objetos nem keyframes de animação.',
    };
  }

  return { ok: true, bundle: { ...bundle, stats } };
}

function remapTrackKeyframes(objTracks, newObjId) {
  const out = {};
  Object.entries(objTracks || {}).forEach(([propPath, trk]) => {
    if (!trk || !Array.isArray(trk.keyframes) || trk.keyframes.length === 0) return;
    out[propPath] = {
      enabled: trk.enabled !== false,
      keyframes: trk.keyframes.map((k, idx) => ({
        ...cloneDeep(k),
        id: `kf_${newObjId}_${idx}_${Math.round(Number(k.timeMs) || 0)}_${Math.random().toString(36).slice(2, 6)}`,
      })),
    };
  });
  return out;
}

/**
 * Applies a validated animation bundle into a document's target artboard.
 * - mode === 'merge': appends imported objects/layers (with fresh IDs) and merges their animations.
 * - mode === 'replace': replaces the target artboard's objects, local layers & animation with the bundle.
 * Returns { nextDoc, importedObjectIds, matchedTracksCount, ignoredTracksCount, stats, mode }.
 */
export function applyAnimationBundleImport(doc, targetArtboardId, parsedBundle, options = {}) {
  const mode = options.mode === 'replace' ? 'replace' : 'merge';
  const nextDoc = cloneDeep(doc);
  if (!isPlainObject(nextDoc.objects)) nextDoc.objects = {};
  if (!Array.isArray(nextDoc.layers)) nextDoc.layers = [];
  if (!isPlainObject(nextDoc.animations)) nextDoc.animations = {};
  if (!isPlainObject(nextDoc.symbols)) nextDoc.symbols = {};
  if (!isPlainObject(nextDoc.patterns)) nextDoc.patterns = {};

  const bundle = parsedBundle?.bundle || parsedBundle;
  const srcObjects = isPlainObject(bundle?.objects) ? bundle.objects : {};
  const srcObjectEntries = Object.entries(srcObjects);
  const srcLayers = Array.isArray(bundle?.layers) ? bundle.layers : [];
  const srcAnim = normalizeArtboardAnimation(bundle?.animation, targetArtboardId);
  const hasObjects = srcObjectEntries.length > 0;

  const existingAnim = nextDoc.animations[targetArtboardId]
    ? normalizeArtboardAnimation(nextDoc.animations[targetArtboardId], targetArtboardId)
    : createEmptyArtboardAnimation(targetArtboardId);

  // Case 1: Animation-only JSON (no objects bundled)
  if (!hasObjects) {
    const nextTracks = mode === 'replace' ? {} : cloneDeep(existingAnim.tracks || {});
    let matchedTracksCount = 0;
    let ignoredTracksCount = 0;
    const matchedObjIds = [];

    Object.entries(srcAnim.tracks || {}).forEach(([oldObjId, objTracks]) => {
      const targetObj = nextDoc.objects[oldObjId];
      if (!targetObj || targetObj.artboardId !== targetArtboardId) {
        ignoredTracksCount++;
        return;
      }
      const remapped = remapTrackKeyframes(objTracks, oldObjId);
      if (Object.keys(remapped).length === 0) return;
      matchedTracksCount++;
      matchedObjIds.push(oldObjId);
      nextTracks[oldObjId] = {
        ...(nextTracks[oldObjId] || {}),
        ...remapped,
      };
    });

    const nextDuration = mode === 'replace'
      ? srcAnim.durationMs
      : Math.max(existingAnim.durationMs, srcAnim.durationMs);

    nextDoc.animations[targetArtboardId] = normalizeArtboardAnimation(
      {
        artboardId: targetArtboardId,
        durationMs: nextDuration,
        fps: mode === 'replace' ? srcAnim.fps : existingAnim.fps,
        loop: mode === 'replace' ? srcAnim.loop : existingAnim.loop,
        pingPong: mode === 'replace' ? srcAnim.pingPong : existingAnim.pingPong,
        tracks: nextTracks,
      },
      targetArtboardId
    );

    return {
      nextDoc,
      mode,
      hasObjects: false,
      importedObjectIds: matchedObjIds,
      matchedTracksCount,
      ignoredTracksCount,
      stats: summarizeAnimationBundle(bundle),
    };
  }

  // Case 2: Full bundle with objects + animations
  // If replacing, remove target artboard's existing local layers and objects first
  if (mode === 'replace') {
    const removedLayerIds = new Set(
      nextDoc.layers
        .filter((l) => l && l.artboardId === targetArtboardId && l.scope !== 'global')
        .map((l) => l.id)
    );
    const removedObjectIds = new Set();
    Object.values(nextDoc.objects).forEach((obj) => {
      if (obj && (obj.artboardId === targetArtboardId || removedLayerIds.has(obj.layerId))) {
        removedObjectIds.add(obj.id);
        delete nextDoc.objects[obj.id];
      }
    });
    nextDoc.layers = nextDoc.layers
      .filter((l) => l && !removedLayerIds.has(l.id))
      .map((l) => ({
        ...l,
        objectIds: Array.isArray(l.objectIds)
          ? l.objectIds.filter((oid) => !removedObjectIds.has(oid))
          : [],
        childLayerIds: Array.isArray(l.childLayerIds)
          ? l.childLayerIds.filter((cid) => !removedLayerIds.has(cid))
          : [],
      }));
  }

  // Remap resources (symbols & patterns) on ID collision
  const symbolIdMap = new Map();
  Object.entries(bundle?.resources?.symbols || {}).forEach(([oldSymId, symDef]) => {
    if (!isPlainObject(symDef)) return;
    if (!nextDoc.symbols[oldSymId]) {
      nextDoc.symbols[oldSymId] = cloneDeep(symDef);
      symbolIdMap.set(oldSymId, oldSymId);
    } else if (JSON.stringify(nextDoc.symbols[oldSymId]) === JSON.stringify(symDef)) {
      symbolIdMap.set(oldSymId, oldSymId);
    } else {
      const freshId = createId('sym');
      const cloned = cloneDeep(symDef);
      if (cloned.id) cloned.id = freshId;
      nextDoc.symbols[freshId] = cloned;
      symbolIdMap.set(oldSymId, freshId);
    }
  });

  const patternIdMap = new Map();
  Object.entries(bundle?.resources?.patterns || {}).forEach(([oldPatId, patDef]) => {
    if (!isPlainObject(patDef)) return;
    if (!nextDoc.patterns[oldPatId]) {
      nextDoc.patterns[oldPatId] = cloneDeep(patDef);
      patternIdMap.set(oldPatId, oldPatId);
    } else if (JSON.stringify(nextDoc.patterns[oldPatId]) === JSON.stringify(patDef)) {
      patternIdMap.set(oldPatId, oldPatId);
    } else {
      const freshId = createId('pat');
      const cloned = cloneDeep(patDef);
      if (cloned.id) cloned.id = freshId;
      nextDoc.patterns[freshId] = cloned;
      patternIdMap.set(oldPatId, freshId);
    }
  });

  // Always allocate fresh object & layer IDs so importing the same JSON twice never collides
  const objIdMap = new Map();
  srcObjectEntries.forEach(([key, orig]) => {
    const newId = createId('obj');
    objIdMap.set(key, newId);
    if (orig.id && orig.id !== key) objIdMap.set(orig.id, newId);
  });

  const layerIdMap = new Map();
  srcLayers.forEach((lyr) => {
    layerIdMap.set(lyr.id, createId('lyr'));
  });

  const remapRef = (id) => (id && objIdMap.has(id) ? objIdMap.get(id) : id);

  // Build fallback layer only if any root imported object lacks a valid mapped layer
  let fallbackLayer = null;
  const ensureFallbackLayer = () => {
    if (!fallbackLayer) {
      fallbackLayer = createLayerObject({
        id: createId('lyr'),
        name: bundle?.artboard?.name ? `Importado · ${bundle.artboard.name}` : 'Camada Importada',
        artboardId: targetArtboardId,
        objectIds: [],
      });
    }
    return fallbackLayer;
  };

  // Remap layers
  const importedLayers = srcLayers.map((srcLyr) => {
    const cloned = cloneDeep(srcLyr);
    const newLayerId = layerIdMap.get(srcLyr.id);
    cloned.id = newLayerId;
    cloned.artboardId = targetArtboardId;
    cloned.scope = 'local';
    cloned.parentLayerId =
      cloned.parentLayerId && layerIdMap.has(cloned.parentLayerId)
        ? layerIdMap.get(cloned.parentLayerId)
        : null;
    cloned.childLayerIds = Array.isArray(cloned.childLayerIds)
      ? cloned.childLayerIds.map((cid) => layerIdMap.get(cid)).filter(Boolean)
      : [];
    cloned.objectIds = Array.isArray(cloned.objectIds)
      ? cloned.objectIds.map((oid) => objIdMap.get(oid)).filter(Boolean)
      : [];
    return cloned;
  });

  const importedLayerById = new Map(importedLayers.map((l) => [l.id, l]));
  const importedObjectIds = [];

  // Remap objects and all internal references
  srcObjectEntries.forEach(([key, orig]) => {
    const newId = objIdMap.get(key);
    const cloned = cloneDeep(orig);
    cloned.id = newId;
    cloned.artboardId = targetArtboardId;

    const mappedLayerId = orig.layerId && layerIdMap.has(orig.layerId)
      ? layerIdMap.get(orig.layerId)
      : null;

    if (mappedLayerId) {
      cloned.layerId = mappedLayerId;
    } else {
      const fb = ensureFallbackLayer();
      cloned.layerId = fb.id;
    }

    cloned.parentId = orig.parentId && objIdMap.has(orig.parentId)
      ? objIdMap.get(orig.parentId)
      : null;

    if (Array.isArray(cloned.childIds)) {
      cloned.childIds = cloned.childIds.map((cid) => objIdMap.get(cid)).filter(Boolean);
    }
    if (cloned.text?.textPathId && objIdMap.has(cloned.text.textPathId)) {
      cloned.text.textPathId = objIdMap.get(cloned.text.textPathId);
    }
    if (cloned.maskId && objIdMap.has(cloned.maskId)) {
      cloned.maskId = objIdMap.get(cloned.maskId);
    }
    if (cloned.maskObjectId && objIdMap.has(cloned.maskObjectId)) {
      cloned.maskObjectId = objIdMap.get(cloned.maskObjectId);
    }
    if (cloned.clipObjectId && objIdMap.has(cloned.clipObjectId)) {
      cloned.clipObjectId = objIdMap.get(cloned.clipObjectId);
    }
    if (cloned.clipTargetId && objIdMap.has(cloned.clipTargetId)) {
      cloned.clipTargetId = objIdMap.get(cloned.clipTargetId);
    }
    if (isPlainObject(cloned.objectsOnPathMeta)) {
      if (cloned.objectsOnPathMeta.pathId && objIdMap.has(cloned.objectsOnPathMeta.pathId)) {
        cloned.objectsOnPathMeta.pathId = remapRef(cloned.objectsOnPathMeta.pathId);
      }
      if (Array.isArray(cloned.objectsOnPathMeta.sourceObjectIds)) {
        cloned.objectsOnPathMeta.sourceObjectIds = cloned.objectsOnPathMeta.sourceObjectIds
          .map((sid) => objIdMap.get(sid))
          .filter(Boolean);
      }
    }
    if (cloned.oopSourceObjectId && objIdMap.has(cloned.oopSourceObjectId)) {
      cloned.oopSourceObjectId = objIdMap.get(cloned.oopSourceObjectId);
    }
    if (cloned.kind === 'symbolInstance' && cloned.symbolId && symbolIdMap.has(cloned.symbolId)) {
      cloned.symbolId = symbolIdMap.get(cloned.symbolId);
    }
    if (cloned.fill?.patternId && patternIdMap.has(cloned.fill.patternId)) {
      cloned.fill.patternId = patternIdMap.get(cloned.fill.patternId);
    }
    if (cloned.stroke?.patternId && patternIdMap.has(cloned.stroke.patternId)) {
      cloned.stroke.patternId = patternIdMap.get(cloned.stroke.patternId);
    }

    nextDoc.objects[newId] = cloned;
    importedObjectIds.push(newId);

    // Ensure root objects appear in their layer's objectIds list
    if (!cloned.parentId) {
      const targetLayer = importedLayerById.get(cloned.layerId) || fallbackLayer;
      if (targetLayer && !targetLayer.objectIds.includes(newId)) {
        targetLayer.objectIds.push(newId);
      }
    }
  });

  if (fallbackLayer) {
    importedLayers.push(fallbackLayer);
  }
  importedLayers.forEach((lyr) => nextDoc.layers.push(lyr));

  if (importedLayers.length > 0 && (!nextDoc.activeLayerId || mode === 'replace')) {
    nextDoc.activeLayerId = importedLayers[0].id;
  }

  // Remap animation tracks from oldObjId -> newObjId
  const nextTracks = mode === 'replace' ? {} : cloneDeep(existingAnim.tracks || {});
  let matchedTracksCount = 0;
  let ignoredTracksCount = 0;

  Object.entries(srcAnim.tracks || {}).forEach(([oldObjId, objTracks]) => {
    const newObjId = objIdMap.get(oldObjId);
    if (!newObjId) {
      ignoredTracksCount++;
      return;
    }
    const remapped = remapTrackKeyframes(objTracks, newObjId);
    if (Object.keys(remapped).length === 0) return;
    matchedTracksCount++;
    nextTracks[newObjId] = remapped;
  });

  const nextDuration = mode === 'replace'
    ? srcAnim.durationMs
    : Math.max(existingAnim.durationMs, srcAnim.durationMs);

  nextDoc.animations[targetArtboardId] = normalizeArtboardAnimation(
    {
      artboardId: targetArtboardId,
      durationMs: nextDuration,
      fps: mode === 'replace' ? srcAnim.fps : existingAnim.fps,
      loop: mode === 'replace' ? srcAnim.loop : existingAnim.loop,
      pingPong: mode === 'replace' ? srcAnim.pingPong : existingAnim.pingPong,
      tracks: nextTracks,
    },
    targetArtboardId
  );

  const normalizedDoc = normalizeLayerTree(nextDoc);
  normalizedDoc.animations = nextDoc.animations;

  return {
    nextDoc: normalizedDoc,
    mode,
    hasObjects: true,
    importedObjectIds,
    matchedTracksCount,
    ignoredTracksCount,
    stats: summarizeAnimationBundle(bundle),
  };
}

export function exportAnimationToCss(doc, artboard, anim) {
  const clean = normalizeArtboardAnimation(anim, artboard?.id);
  const durSec = (clean.durationMs / 1000).toFixed(2);
  const blocks = [];

  Object.entries(clean.tracks).forEach(([objId, objTracks]) => {
    const obj = doc?.objects?.[objId];
    if (!obj) return;
    const kfName = `anim-${sanitizeIdent(obj.name, objId)}`;
    const percents = new Set([0, 100]);

    Object.values(objTracks).forEach((trk) => {
      (trk.keyframes || []).forEach((k) => {
        percents.add(Number(((k.timeMs / clean.durationMs) * 100).toFixed(1)));
      });
    });

    const sortedPct = Array.from(percents).sort((a, b) => a - b);
    const baseX = Number(getValueAtPath(obj, 'transform.x', 0));
    const baseY = Number(getValueAtPath(obj, 'transform.y', 0));
    const basePivotX = Number(getValueAtPath(obj, 'transform.pivotX', 0.5));
    const basePivotY = Number(getValueAtPath(obj, 'transform.pivotY', 0.5));
    const hasPivotAnim = Boolean(
      objTracks['transform.pivotX']?.keyframes?.length ||
      objTracks['transform.pivotY']?.keyframes?.length
    );

    const frames = sortedPct.map((pct) => {
      const tMs = (pct / 100) * clean.durationMs;
      const decls = [];
      const x = sampleTrackAtTime(objTracks['transform.x'], tMs, { type: 'number', step: 1 });
      const y = sampleTrackAtTime(objTracks['transform.y'], tMs, { type: 'number', step: 1 });
      const rot = sampleTrackAtTime(objTracks['transform.rotation'], tMs, { type: 'number', step: 1 });
      const sx = sampleTrackAtTime(objTracks['transform.scaleX'], tMs, { type: 'number', step: 0.01 });
      const sy = sampleTrackAtTime(objTracks['transform.scaleY'], tMs, { type: 'number', step: 0.01 });
      const skx = sampleTrackAtTime(objTracks['transform.skewX'], tMs, { type: 'number', step: 1 });
      const sky = sampleTrackAtTime(objTracks['transform.skewY'], tMs, { type: 'number', step: 1 });
      const pvx = sampleTrackAtTime(objTracks['transform.pivotX'], tMs, { type: 'number', step: 0.01 });
      const pvy = sampleTrackAtTime(objTracks['transform.pivotY'], tMs, { type: 'number', step: 0.01 });

      const tParts = [];
      if (x.active || y.active) {
        const dx = (x.active ? x.value : baseX) - baseX;
        const dy = (y.active ? y.value : baseY) - baseY;
        tParts.push(`translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px)`);
      }
      if (rot.active) tParts.push(`rotate(${rot.value}deg)`);
      if (sx.active || sy.active) {
        tParts.push(`scale(${sx.active ? sx.value : 1}, ${sy.active ? sy.value : 1})`);
      }
      if (skx.active) tParts.push(`skewX(${skx.value}deg)`);
      if (sky.active) tParts.push(`skewY(${sky.value}deg)`);
      if (tParts.length > 0) decls.push(`transform: ${tParts.join(' ')};`);
      if (pvx.active || pvy.active) {
        const ox = ((pvx.active ? pvx.value : basePivotX) * 100).toFixed(1);
        const oy = ((pvy.active ? pvy.value : basePivotY) * 100).toFixed(1);
        decls.push(`transform-origin: ${ox}% ${oy}%;`);
      }

      const op = sampleTrackAtTime(objTracks.opacity, tMs, { type: 'number', step: 0.01 });
      if (op.active) decls.push(`opacity: ${op.value};`);

      const fc = sampleTrackAtTime(objTracks['fill.color'], tMs, { type: 'color' });
      if (fc.active) decls.push(`fill: ${fc.value};`);

      const sc = sampleTrackAtTime(objTracks['stroke.color'], tMs, { type: 'color' });
      if (sc.active) decls.push(`stroke: ${sc.value};`);

      const sw = sampleTrackAtTime(objTracks['stroke.width'], tMs, { type: 'number', step: 0.5 });
      if (sw.active) decls.push(`stroke-width: ${sw.value}px;`);

      if (decls.length === 0) return null;
      return `  ${pct}% { ${decls.join(' ')} }`;
    }).filter(Boolean);

    if (frames.length === 0) return;

    const firstTrack = Object.values(objTracks)[0];
    const easing = formatCssTimingFunction(firstTrack?.keyframes?.[0]?.easing || 'easeInOut', firstTrack?.keyframes?.[0]?.bezier);
    const iter = clean.loop ? 'infinite' : '1';
    const dir = clean.pingPong ? 'alternate' : 'normal';
    const staticOriginDecl = !hasPivotAnim && (Math.abs(basePivotX - 0.5) > 0.001 || Math.abs(basePivotY - 0.5) > 0.001)
      ? `  transform-origin: ${(basePivotX * 100).toFixed(1)}% ${(basePivotY * 100).toFixed(1)}%;\n`
      : '';

    blocks.push(
      `/* ${obj.name || objId} */\n@keyframes ${kfName} {\n${frames.join('\n')}\n}\n.${kfName} {\n${staticOriginDecl}  animation: ${kfName} ${durSec}s ${easing} ${iter} ${dir} both;\n}`
    );
  });

  if (blocks.length === 0) {
    return '/* Adicione keyframes aos objetos para gerar o CSS @keyframes. */';
  }
  return blocks.join('\n\n');
}

export function exportAnimationToSmilSnippet(doc, artboard, anim) {
  const clean = normalizeArtboardAnimation(anim, artboard?.id);
  const durSec = (clean.durationMs / 1000).toFixed(2);
  const repeat = clean.loop ? 'indefinite' : '1';
  const lines = [];

  Object.entries(clean.tracks).forEach(([objId, objTracks]) => {
    const obj = doc?.objects?.[objId];
    if (!obj) return;
    lines.push(`<!-- ${obj.name || objId} (${objId}) -->`);

    const opTrack = objTracks.opacity;
    if (opTrack?.keyframes?.length >= 2) {
      const vals = opTrack.keyframes.map((k) => k.value).join(';');
      const times = opTrack.keyframes.map((k) => (k.timeMs / clean.durationMs).toFixed(3)).join(';');
      lines.push(`  <animate attributeName="opacity" dur="${durSec}s" repeatCount="${repeat}" values="${vals}" keyTimes="${times}" />`);
    }

    const fillTrack = objTracks['fill.color'];
    if (fillTrack?.keyframes?.length >= 2) {
      const vals = fillTrack.keyframes.map((k) => k.value).join(';');
      const times = fillTrack.keyframes.map((k) => (k.timeMs / clean.durationMs).toFixed(3)).join(';');
      lines.push(`  <animate attributeName="fill" dur="${durSec}s" repeatCount="${repeat}" values="${vals}" keyTimes="${times}" />`);
    }

    const rotTrack = objTracks['transform.rotation'];
    if (rotTrack?.keyframes?.length >= 2) {
      const cx = ((obj.transform?.width || 0) * (obj.transform?.pivotX ?? 0.5)).toFixed(1);
      const cy = ((obj.transform?.height || 0) * (obj.transform?.pivotY ?? 0.5)).toFixed(1);
      const vals = rotTrack.keyframes.map((k) => `${k.value} ${cx} ${cy}`).join(';');
      const times = rotTrack.keyframes.map((k) => (k.timeMs / clean.durationMs).toFixed(3)).join(';');
      lines.push(`  <animateTransform attributeName="transform" type="rotate" additive="sum" dur="${durSec}s" repeatCount="${repeat}" values="${vals}" keyTimes="${times}" />`);
    }

    const dTrack = objTracks.pathD;
    if (dTrack?.keyframes?.length >= 2) {
      const vals = dTrack.keyframes.map((k) => String(k.value ?? '').trim()).join(';');
      const times = dTrack.keyframes.map((k) => (k.timeMs / clean.durationMs).toFixed(3)).join(';');
      lines.push(`  <animate attributeName="d" dur="${durSec}s" repeatCount="${repeat}" values="${vals}" keyTimes="${times}" />`);
    }
  });

  if (lines.length === 0) {
    return '<!-- Nenhum track compatível com SMIL encontrado ainda. -->';
  }
  return lines.join('\n');
}
