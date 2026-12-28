import { createId } from '../core/id.js';
import {
  cloneDeep,
  createDefaultFill,
  createDefaultStroke,
  createLayerObject,
  duplicateObjectTree,
  getCollectDescendants,
  normalizeLightConfig,
} from '../core/objectManager.js';
import { normalizeTextConfig } from '../typography/richTextEngine.js';

export const LAYER_PALETTE_COLORS = [
  { hex: '#8B5CF6', name: 'Violeta' },
  { hex: '#38BDF8', name: 'Azul' },
  { hex: '#22C55E', name: 'Verde' },
  { hex: '#F59E0B', name: 'Âmbar' },
  { hex: '#EC4899', name: 'Magenta' },
  { hex: '#EF4444', name: 'Vermelho' },
  { hex: '#14B8A6', name: 'Turquesa' },
  { hex: '#94A3B8', name: 'Grafite' },
];

export const BLEND_MODES = [
  { id: 'normal', label: 'Normal', svgSafe: true, pdfSafe: true },
  { id: 'multiply', label: 'Multiplicação (Multiply)', svgSafe: true, pdfSafe: false },
  { id: 'screen', label: 'Tela (Screen)', svgSafe: true, pdfSafe: false },
  { id: 'overlay', label: 'Sobrepor (Overlay)', svgSafe: true, pdfSafe: false },
  { id: 'darken', label: 'Escurecer (Darken)', svgSafe: true, pdfSafe: false },
  { id: 'lighten', label: 'Clarear (Lighten)', svgSafe: true, pdfSafe: false },
  { id: 'difference', label: 'Diferença (Difference)', svgSafe: true, pdfSafe: false },
  { id: 'exclusion', label: 'Exclusão (Exclusion)', svgSafe: true, pdfSafe: false },
  { id: 'color', label: 'Cor (Color)', svgSafe: true, pdfSafe: false },
  { id: 'hue', label: 'Matiz (Hue)', svgSafe: true, pdfSafe: false },
  { id: 'saturation', label: 'Saturação (Saturation)', svgSafe: true, pdfSafe: false },
  { id: 'luminosity', label: 'Luminosidade (Luminosity)', svgSafe: true, pdfSafe: false },
];

export const LAYER_ROLES = [
  { id: 'normal', label: 'Padrão' },
  { id: 'reference', label: 'Referência' },
  { id: 'guide', label: 'Guia' },
  { id: 'template', label: 'Modelo / Rascunho' },
];

export function isAdvancedBlendMode(mode) {
  return Boolean(mode && mode !== 'normal');
}

export function collectBlendModeWarnings(doc, artboardId = null) {
  const used = new Set();
  for (const l of doc.layers || []) {
    if (artboardId && l.scope !== 'global' && l.artboardId !== artboardId) continue;
    if (isAdvancedBlendMode(l.blendMode)) used.add(l.blendMode);
  }
  for (const o of Object.values(doc.objects || {})) {
    if (artboardId && o.artboardId !== artboardId) continue;
    if (isAdvancedBlendMode(o.blendMode)) used.add(o.blendMode);
  }
  return Array.from(used);
}

/**
 * Ensures full structural integrity across layers, sublayers, groups, and objects.
 * Repairs orphan links, breaks cycles, syncs parentLayerId <-> childLayerIds and parentId <-> childIds.
 */
export function normalizeLayerTree(doc) {
  if (!doc) return doc;
  const next = doc;
  if (!Array.isArray(next.layers)) next.layers = [];
  if (!next.objects || typeof next.objects !== 'object') next.objects = {};

  const layerMap = new Map();
  next.layers = next.layers.map((l) => {
    const normalized = createLayerObject({
      ...l,
      artboardId: l.artboardId || next.artboards?.[0]?.id || null,
      parentLayerId: l.parentLayerId ?? null,
      childLayerIds: Array.isArray(l.childLayerIds) ? [...l.childLayerIds] : [],
      objectIds: Array.isArray(l.objectIds) ? [...l.objectIds] : [],
    });
    layerMap.set(normalized.id, normalized);
    return normalized;
  });

  // Ensure every layer's parentLayerId exists and has no cycles
  for (const l of next.layers) {
    if (l.parentLayerId && !layerMap.has(l.parentLayerId)) {
      l.parentLayerId = null;
    }
    if (l.parentLayerId === l.id) l.parentLayerId = null;
    // Break cycles
    const visited = new Set([l.id]);
    let currId = l.parentLayerId;
    while (currId) {
      if (visited.has(currId)) {
        l.parentLayerId = null;
        break;
      }
      visited.add(currId);
      currId = layerMap.get(currId)?.parentLayerId ?? null;
    }
  }

  // Rebuild childLayerIds consistently preserving existing order + appending missing children
  const childrenByParent = new Map();
  for (const l of next.layers) {
    if (l.parentLayerId) {
      if (!childrenByParent.has(l.parentLayerId)) childrenByParent.set(l.parentLayerId, []);
      childrenByParent.get(l.parentLayerId).push(l.id);
    }
  }
  for (const l of next.layers) {
    const validSet = new Set(childrenByParent.get(l.id) || []);
    const ordered = l.childLayerIds.filter((cid) => validSet.has(cid));
    for (const cid of validSet) {
      if (!ordered.includes(cid)) ordered.push(cid);
    }
    l.childLayerIds = ordered;
  }

  // Normalize objects metadata and parent/child consistency
  for (const obj of Object.values(next.objects)) {
    if (obj.visible === undefined) obj.visible = true;
    if (obj.locked === undefined) obj.locked = false;
    if (obj.lockPosition === undefined) obj.lockPosition = false;
    if (obj.lockTransform === undefined) obj.lockTransform = false;
    if (obj.lockAppearance === undefined) obj.lockAppearance = false;
    if (obj.lockContent === undefined) obj.lockContent = false;
    if (obj.lockCanvasSelect === undefined) obj.lockCanvasSelect = false;
    if (obj.opacity === undefined) obj.opacity = 1;
    if (!obj.blendMode) obj.blendMode = 'normal';
    if (obj.printable === undefined) obj.printable = true;
    if (obj.exportable === undefined) obj.exportable = true;
    if (obj.kind === 'text' && obj.text) {
      normalizeTextConfig(obj.text);
    }
    if (obj.kind === 'light') {
      obj.light = normalizeLightConfig(obj.light);
    }
    if (obj.lighting && typeof obj.lighting === 'object') {
      obj.lighting = {
        blockLight: obj.lighting.blockLight !== false,
        castShadow: obj.lighting.castShadow !== false,
      };
    }
    if (obj.kind === 'group') {
      if (!Array.isArray(obj.childIds)) obj.childIds = [];
      obj.childIds = obj.childIds.filter((cid) => Boolean(next.objects[cid]) && cid !== obj.id);
      if (obj.expanded === undefined) obj.expanded = true;
    }
    if (obj.parentId && (!next.objects[obj.parentId] || next.objects[obj.parentId].kind !== 'group')) {
      obj.parentId = null;
    }
  }

  // Break any object parentId cycles
  for (const obj of Object.values(next.objects)) {
    const visited = new Set([obj.id]);
    let pid = obj.parentId;
    while (pid) {
      if (visited.has(pid)) {
        obj.parentId = null;
        break;
      }
      visited.add(pid);
      pid = next.objects[pid]?.parentId ?? null;
    }
  }

  // Sync group.childIds vs child.parentId
  for (const obj of Object.values(next.objects)) {
    if (obj.kind === 'group') {
      obj.childIds.forEach((cid) => {
        if (next.objects[cid]) {
          next.objects[cid].parentId = obj.id;
          next.objects[cid].layerId = obj.layerId;
        }
      });
    }
  }

  // Ensure every layer.objectIds contains only existing root objects belonging to that layer
  const seenRootIds = new Set();
  for (const l of next.layers) {
    const clean = [];
    for (const oid of l.objectIds) {
      const o = next.objects[oid];
      if (!o || o.parentId !== null || seenRootIds.has(oid)) continue;
      o.layerId = l.id;
      seenRootIds.add(oid);
      clean.push(oid);
    }
    l.objectIds = clean;
  }

  // Re-attach any orphaned root objects to their declared layer or active/first layer
  const fallbackLayer = layerMap.get(next.activeLayerId) || next.layers[0];
  for (const obj of Object.values(next.objects)) {
    if (obj.parentId === null && !seenRootIds.has(obj.id)) {
      const targetLayer = layerMap.get(obj.layerId) || fallbackLayer;
      if (targetLayer) {
        obj.layerId = targetLayer.id;
        targetLayer.objectIds.push(obj.id);
        seenRootIds.add(obj.id);
      }
    }
  }

  if (next.layers.length > 0 && !layerMap.has(next.activeLayerId)) {
    next.activeLayerId = next.layers[0].id;
  }

  return next;
}

export function getLayerMap(doc) {
  const map = new Map();
  for (const l of doc?.layers || []) map.set(l.id, l);
  return map;
}

export function getRootLayersForArtboard(doc, artboardId = null) {
  const aid = artboardId || doc.activeArtboardId;
  return (doc.layers || []).filter(
    (l) => !l.parentLayerId && (l.scope === 'global' || l.artboardId === aid)
  );
}

export function getLayerAncestors(doc, layerId) {
  const map = getLayerMap(doc);
  const res = [];
  const seen = new Set();
  let curr = map.get(layerId);
  while (curr && !seen.has(curr.id)) {
    seen.add(curr.id);
    res.push(curr);
    curr = curr.parentLayerId ? map.get(curr.parentLayerId) : null;
  }
  return res;
}

export function getLayerDescendantIds(doc, layerId, includeSelf = false) {
  const map = getLayerMap(doc);
  const childrenByParent = new Map();
  for (const candidate of doc?.layers || []) {
    if (!candidate?.parentLayerId) continue;
    let bucket = childrenByParent.get(candidate.parentLayerId);
    if (!bucket) {
      bucket = [];
      childrenByParent.set(candidate.parentLayerId, bucket);
    }
    bucket.push(candidate.id);
  }
  const res = includeSelf ? [layerId] : [];
  const seen = new Set([layerId]);
  const walk = (lid) => {
    const l = map.get(lid);
    if (!l) return;
    const explicit = l.childLayerIds;
    if (explicit) {
      for (let i = 0; i < explicit.length; i++) {
        const cid = explicit[i];
        if (seen.has(cid)) continue;
        seen.add(cid);
        res.push(cid);
        walk(cid);
      }
    }
    const implicit = childrenByParent.get(lid);
    if (implicit) {
      for (let i = 0; i < implicit.length; i++) {
        const cid = implicit[i];
        if (seen.has(cid)) continue;
        seen.add(cid);
        res.push(cid);
        walk(cid);
      }
    }
  };
  walk(layerId);
  return res;
}

/**
 * Precomputes O(1) lookup tables for layer visibility, lock state, object counts,
 * and selected-descendant membership to keep large documents responsive.
 */
export function buildLayerTreeContext(doc, selectedIdSet = null) {
  const layerMap = getLayerMap(doc);
  const layerEffVisible = new Map();
  const layerEffLock = new Map();
  const layerDirectCount = new Map();
  const layerTotalCount = new Map();
  const objects = doc?.objects || {};

  const resolveLayerVis = (lid) => {
    if (layerEffVisible.has(lid)) return layerEffVisible.get(lid);
    let curr = layerMap.get(lid);
    const seen = new Set();
    let vis = true;
    while (curr && !seen.has(curr.id)) {
      seen.add(curr.id);
      if (curr.visible === false) {
        vis = false;
        break;
      }
      if (layerEffVisible.has(curr.id)) {
        vis = layerEffVisible.get(curr.id);
        break;
      }
      curr = curr.parentLayerId ? layerMap.get(curr.parentLayerId) : null;
    }
    layerEffVisible.set(lid, vis);
    return vis;
  };

  const resolveLayerLock = (lid) => {
    if (layerEffLock.has(lid)) return layerEffLock.get(lid);
    const state = {
      locked: false,
      lockPosition: false,
      lockTransform: false,
      lockAppearance: false,
      lockContent: false,
      lockCanvasSelect: false,
      inherited: false,
      isTemplate: false,
    };
    let curr = layerMap.get(lid);
    const seen = new Set();
    let depth = 0;
    while (curr && !seen.has(curr.id)) {
      seen.add(curr.id);
      const isParent = depth > 0;
      if (curr.layerRole === 'template') {
        state.isTemplate = true;
        state.lockCanvasSelect = true;
      }
      if (curr.locked) { state.locked = true; if (isParent) state.inherited = true; }
      if (curr.lockPosition) { state.lockPosition = true; if (isParent) state.inherited = true; }
      if (curr.lockTransform) { state.lockTransform = true; if (isParent) state.inherited = true; }
      if (curr.lockAppearance) { state.lockAppearance = true; if (isParent) state.inherited = true; }
      if (curr.lockContent) { state.lockContent = true; if (isParent) state.inherited = true; }
      if (curr.lockCanvasSelect) { state.lockCanvasSelect = true; if (isParent) state.inherited = true; }
      curr = curr.parentLayerId ? layerMap.get(curr.parentLayerId) : null;
      depth++;
    }
    layerEffLock.set(lid, state);
    return state;
  };

  for (const l of doc?.layers || []) {
    resolveLayerVis(l.id);
    resolveLayerLock(l.id);
    layerDirectCount.set(l.id, (l.objectIds?.length || 0));
  }

  const computeLayerTotal = (lid, visiting = new Set()) => {
    if (layerTotalCount.has(lid)) return layerTotalCount.get(lid);
    if (visiting.has(lid)) return 0;
    visiting.add(lid);
    const l = layerMap.get(lid);
    let total = l?.objectIds?.length || 0;
    if (l?.childLayerIds) {
      for (let i = 0; i < l.childLayerIds.length; i++) {
        total += computeLayerTotal(l.childLayerIds[i], visiting);
      }
    }
    layerTotalCount.set(lid, total);
    return total;
  };
  for (const l of doc?.layers || []) {
    computeLayerTotal(l.id);
  }

  const objEffVisCache = new Map();
  const isObjectVisibleFast = (objId) => {
    if (objEffVisCache.has(objId)) return objEffVisCache.get(objId);
    const chain = [];
    let curr = objects[objId];
    const seen = new Set();
    let vis = true;
    while (curr && !seen.has(curr.id)) {
      seen.add(curr.id);
      if (objEffVisCache.has(curr.id)) {
        vis = objEffVisCache.get(curr.id);
        break;
      }
      chain.push(curr.id);
      if (curr.visible === false) {
        vis = false;
        break;
      }
      if (curr.parentId) {
        curr = objects[curr.parentId];
      } else {
        vis = layerEffVisible.has(curr.layerId) ? layerEffVisible.get(curr.layerId) : true;
        break;
      }
    }
    for (let i = 0; i < chain.length; i++) objEffVisCache.set(chain[i], vis);
    return vis;
  };

  const getObjectLockFast = (objId) => {
    const state = {
      locked: false,
      lockPosition: false,
      lockTransform: false,
      lockAppearance: false,
      lockContent: false,
      lockCanvasSelect: false,
      inherited: false,
    };
    let curr = objects[objId];
    if (!curr) return state;
    const seen = new Set();
    let depth = 0;
    let rootLayerId = curr.layerId;
    while (curr && !seen.has(curr.id)) {
      seen.add(curr.id);
      rootLayerId = curr.layerId;
      const isParent = depth > 0;
      if (curr.locked) { state.locked = true; if (isParent) state.inherited = true; }
      if (curr.lockPosition) { state.lockPosition = true; if (isParent) state.inherited = true; }
      if (curr.lockTransform) { state.lockTransform = true; if (isParent) state.inherited = true; }
      if (curr.lockAppearance) { state.lockAppearance = true; if (isParent) state.inherited = true; }
      if (curr.lockContent) { state.lockContent = true; if (isParent) state.inherited = true; }
      if (curr.lockCanvasSelect) { state.lockCanvasSelect = true; if (isParent) state.inherited = true; }
      curr = curr.parentId ? objects[curr.parentId] : null;
      depth++;
    }
    const lLock = layerEffLock.get(rootLayerId);
    if (lLock) {
      if (lLock.locked) { state.locked = true; state.inherited = true; }
      if (lLock.lockPosition) { state.lockPosition = true; state.inherited = true; }
      if (lLock.lockTransform) { state.lockTransform = true; state.inherited = true; }
      if (lLock.lockAppearance) { state.lockAppearance = true; state.inherited = true; }
      if (lLock.lockContent) { state.lockContent = true; state.inherited = true; }
      if (lLock.lockCanvasSelect) { state.lockCanvasSelect = true; state.inherited = true; }
    }
    return state;
  };

  // Precompute which layers/groups contain at least one selected descendant: O(S * depth)
  const layersWithSelected = new Set();
  const groupsWithSelected = new Set();
  if (selectedIdSet && selectedIdSet.size > 0) {
    for (const sid of selectedIdSet) {
      const obj = objects[sid];
      if (!obj) continue;
      // Walk up object ancestors
      const seenObj = new Set([sid]);
      let pid = obj.parentId;
      let rootLayerId = obj.layerId;
      while (pid && !seenObj.has(pid)) {
        seenObj.add(pid);
        groupsWithSelected.add(pid);
        const pObj = objects[pid];
        if (!pObj) break;
        rootLayerId = pObj.layerId;
        pid = pObj.parentId;
      }
      // Walk up layer ancestors
      const seenLyr = new Set();
      let lid = rootLayerId;
      while (lid && !seenLyr.has(lid)) {
        seenLyr.add(lid);
        layersWithSelected.add(lid);
        lid = layerMap.get(lid)?.parentLayerId || null;
      }
    }
  }

  return {
    layerMap,
    layerEffVisible,
    layerEffLock,
    layerDirectCount,
    layerTotalCount,
    isLayerVisible: (lid) => layerEffVisible.get(lid) ?? true,
    getLayerLock: (lid) => layerEffLock.get(lid) || resolveLayerLock(lid),
    isObjectVisible: isObjectVisibleFast,
    getObjectLock: getObjectLockFast,
    hasSelectedDescendant: (kind, id) => (kind === 'layer' ? layersWithSelected.has(id) : groupsWithSelected.has(id)),
  };
}

/**
 * Expands or collapses all layers and groups in the active artboard (or global layers).
 */
export function setAllExpandedInArtboard(doc, expanded, artboardId = null) {
  if (!doc) return { nextDoc: doc, changed: false };
  const aid = artboardId || doc.activeArtboardId;
  const next = cloneDeep(doc);
  let changed = false;
  const activeLayerIds = new Set();
  for (const l of next.layers || []) {
    if (l.scope === 'global' || l.artboardId === aid) {
      activeLayerIds.add(l.id);
      if (Boolean(l.expanded) !== Boolean(expanded)) {
        l.expanded = Boolean(expanded);
        changed = true;
      }
    }
  }
  for (const obj of Object.values(next.objects || {})) {
    if (obj?.kind === 'group' && activeLayerIds.has(obj.layerId)) {
      if (Boolean(obj.expanded) !== Boolean(expanded)) {
        obj.expanded = Boolean(expanded);
        changed = true;
      }
    }
  }
  return {
    nextDoc: changed ? next : doc,
    changed,
    label: expanded ? 'Expandir todas camadas e grupos' : 'Recolher todas camadas e grupos',
  };
}

export function getLayerTreeObjectIds(doc, layerId, includeSublayers = true) {
  const layerIds = includeSublayers ? getLayerDescendantIds(doc, layerId, true) : [layerId];
  const map = getLayerMap(doc);
  const out = [];
  for (const lid of layerIds) {
    const l = map.get(lid);
    if (!l) continue;
    for (const oid of l.objectIds || []) {
      for (const did of getCollectDescendants(doc, oid)) out.push(did);
    }
  }
  return out;
}

export function isLayerEffectivelyVisible(doc, layerId) {
  const chain = getLayerAncestors(doc, layerId);
  return chain.every((l) => l.visible !== false);
}

export function isObjectEffectivelyVisible(doc, objId) {
  let curr = doc.objects?.[objId];
  if (!curr) return false;
  const seen = new Set();
  while (curr && !seen.has(curr.id)) {
    seen.add(curr.id);
    if (curr.visible === false) return false;
    if (curr.parentId) curr = doc.objects[curr.parentId];
    else {
      return isLayerEffectivelyVisible(doc, curr.layerId);
    }
  }
  return true;
}

export function getEffectiveLayerLock(doc, layerId) {
  const chain = getLayerAncestors(doc, layerId);
  const state = {
    locked: false,
    lockPosition: false,
    lockTransform: false,
    lockAppearance: false,
    lockContent: false,
    lockCanvasSelect: false,
    inherited: false,
    isTemplate: false,
  };
  chain.forEach((l, idx) => {
    const isParent = idx > 0;
    if (l.layerRole === 'template') {
      state.isTemplate = true;
      state.lockCanvasSelect = true;
    }
    if (l.locked) { state.locked = true; if (isParent) state.inherited = true; }
    if (l.lockPosition) { state.lockPosition = true; if (isParent) state.inherited = true; }
    if (l.lockTransform) { state.lockTransform = true; if (isParent) state.inherited = true; }
    if (l.lockAppearance) { state.lockAppearance = true; if (isParent) state.inherited = true; }
    if (l.lockContent) { state.lockContent = true; if (isParent) state.inherited = true; }
    if (l.lockCanvasSelect) { state.lockCanvasSelect = true; if (isParent) state.inherited = true; }
  });
  return state;
}

export function getEffectiveObjectLock(doc, objId) {
  const state = {
    locked: false,
    lockPosition: false,
    lockTransform: false,
    lockAppearance: false,
    lockContent: false,
    lockCanvasSelect: false,
    inherited: false,
  };
  let curr = doc.objects?.[objId];
  if (!curr) return state;
  const seen = new Set();
  let depth = 0;
  let rootLayerId = curr.layerId;
  while (curr && !seen.has(curr.id)) {
    seen.add(curr.id);
    rootLayerId = curr.layerId;
    const isParent = depth > 0;
    if (curr.locked) { state.locked = true; if (isParent) state.inherited = true; }
    if (curr.lockPosition) { state.lockPosition = true; if (isParent) state.inherited = true; }
    if (curr.lockTransform) { state.lockTransform = true; if (isParent) state.inherited = true; }
    if (curr.lockAppearance) { state.lockAppearance = true; if (isParent) state.inherited = true; }
    if (curr.lockContent) { state.lockContent = true; if (isParent) state.inherited = true; }
    if (curr.lockCanvasSelect) { state.lockCanvasSelect = true; if (isParent) state.inherited = true; }
    curr = curr.parentId ? doc.objects[curr.parentId] : null;
    depth++;
  }
  const lLock = getEffectiveLayerLock(doc, rootLayerId);
  if (lLock.locked) { state.locked = true; state.inherited = true; }
  if (lLock.lockPosition) { state.lockPosition = true; state.inherited = true; }
  if (lLock.lockTransform) { state.lockTransform = true; state.inherited = true; }
  if (lLock.lockAppearance) { state.lockAppearance = true; state.inherited = true; }
  if (lLock.lockContent) { state.lockContent = true; state.inherited = true; }
  if (lLock.lockCanvasSelect) { state.lockCanvasSelect = true; state.inherited = true; }
  return state;
}

export function isObjectCanvasSelectable(doc, objId) {
  if (!isObjectEffectivelyVisible(doc, objId)) return false;
  const lock = getEffectiveObjectLock(doc, objId);
  return !lock.locked && !lock.lockCanvasSelect;
}

export function hasCycleInLayerOrObjectTree(doc) {
  const layerMap = getLayerMap(doc);
  for (const l of doc.layers || []) {
    const seen = new Set();
    let curr = l;
    while (curr) {
      if (seen.has(curr.id)) return true;
      seen.add(curr.id);
      curr = curr.parentLayerId ? layerMap.get(curr.parentLayerId) : null;
    }
  }
  for (const o of Object.values(doc.objects || {})) {
    const seen = new Set();
    let curr = o;
    while (curr) {
      if (seen.has(curr.id)) return true;
      seen.add(curr.id);
      curr = curr.parentId ? doc.objects[curr.parentId] : null;
    }
  }
  return false;
}

/**
 * Layer Creation & Removal
 */
export function createNewLayer(doc, { name, parentLayerId = null, scope = 'local', layerRole = 'normal', objectIdsToMove = [] } = {}) {
  const next = normalizeLayerTree(cloneDeep(doc));
  const id = createId('lyr');
  const parent = parentLayerId ? next.layers.find((l) => l.id === parentLayerId) : null;
  const artboardId = parent ? parent.artboardId : next.activeArtboardId;
  const sameScopeCount = next.layers.filter((l) => !parentLayerId ? !l.parentLayerId : l.parentLayerId === parentLayerId).length;
  const defaultName = parent
    ? `Subcamada ${sameScopeCount + 1}`
    : `Camada ${sameScopeCount + 1}`;
  const color = parent ? parent.color : LAYER_PALETTE_COLORS[next.layers.length % LAYER_PALETTE_COLORS.length].hex;

  const newLayer = createLayerObject({
    id,
    name: name || defaultName,
    artboardId,
    parentLayerId: parent ? parent.id : null,
    color,
    scope: parent ? parent.scope : scope,
    layerRole,
  });

  if (parent) {
    parent.expanded = true;
    parent.childLayerIds.push(id);
  }
  next.layers.push(newLayer);

  if (objectIdsToMove.length > 0) {
    moveObjectsIntoLayer(next, objectIdsToMove, id);
  }

  next.activeLayerId = id;
  return { nextDoc: normalizeLayerTree(next), layerId: id, label: parent ? 'Criar subcamada' : 'Criar camada' };
}

export function duplicateLayerTree(doc, layerId) {
  const next = normalizeLayerTree(cloneDeep(doc));
  const srcRoot = next.layers.find((l) => l.id === layerId);
  if (!srcRoot) return { nextDoc: doc, layerId: null, label: 'Duplicar camada' };

  const dupRecursive = (srcId, newParentLayerId) => {
    const src = next.layers.find((l) => l.id === srcId);
    if (!src) return null;
    const newLyrId = createId('lyr');
    const copy = createLayerObject({
      ...cloneDeep(src),
      id: newLyrId,
      name: newParentLayerId === srcRoot.parentLayerId ? `${src.name} (Cópia)` : src.name,
      parentLayerId: newParentLayerId,
      childLayerIds: [],
      objectIds: [],
    });
    next.layers.push(copy);

    let working = next;
    src.objectIds.forEach((oid) => {
      const res = duplicateObjectTree(working, oid, 16, newLyrId, null);
      working = res.nextDoc;
    });
    // Sync back into next
    Object.assign(next, working);

    (src.childLayerIds || []).forEach((cid) => {
      const newChildLyrId = dupRecursive(cid, newLyrId);
      if (newChildLyrId) {
        const ref = next.layers.find((l) => l.id === newLyrId);
        if (ref) ref.childLayerIds.push(newChildLyrId);
      }
    });
    return newLyrId;
  };

  const newRootId = dupRecursive(layerId, srcRoot.parentLayerId);
  if (srcRoot.parentLayerId) {
    const p = next.layers.find((l) => l.id === srcRoot.parentLayerId);
    if (p) {
      const idx = p.childLayerIds.indexOf(layerId);
      if (idx >= 0) p.childLayerIds.splice(idx + 1, 0, newRootId);
      else p.childLayerIds.push(newRootId);
    }
  }
  next.activeLayerId = newRootId;
  return { nextDoc: normalizeLayerTree(next), layerId: newRootId, label: `Duplicar camada "${srcRoot.name}"` };
}

export function deleteLayerSafe(doc, layerId, mode = 'delete-all', targetLayerId = null) {
  const next = normalizeLayerTree(cloneDeep(doc));
  const target = next.layers.find((l) => l.id === layerId);
  if (!target) return { nextDoc: doc, error: 'Camada não encontrada.' };

  const rootArtLayers = next.layers.filter((l) => !l.parentLayerId && l.artboardId === target.artboardId);
  if (!target.parentLayerId && rootArtLayers.length <= 1) {
    return { nextDoc: doc, error: 'A prancheta precisa de pelo menos uma camada principal.' };
  }

  const descendantLayerIds = getLayerDescendantIds(next, layerId, true);
  const descendantLayerSet = new Set(descendantLayerIds);

  if (mode === 'delete-all') {
    descendantLayerIds.forEach((lid) => {
      const l = next.layers.find((item) => item.id === lid);
      if (!l) return;
      l.objectIds.forEach((oid) => {
        getCollectDescendants(next, oid).forEach((did) => delete next.objects[did]);
      });
    });
    next.layers = next.layers.filter((l) => !descendantLayerSet.has(l.id));
  } else {
    // Move content up (to parentLayerId or sibling layer) or to explicit targetLayerId
    let destId = targetLayerId;
    if (mode === 'move-up' || !destId || descendantLayerSet.has(destId)) {
      if (target.parentLayerId && !descendantLayerSet.has(target.parentLayerId)) {
        destId = target.parentLayerId;
      } else {
        const siblings = next.layers.filter(
          (l) => !descendantLayerSet.has(l.id) && !l.parentLayerId && l.artboardId === target.artboardId
        );
        const idx = siblings.findIndex((l) => l.id !== layerId);
        destId = siblings[Math.max(0, idx)]?.id || next.layers.find((l) => !descendantLayerSet.has(l.id))?.id;
      }
    }
    const destLayer = next.layers.find((l) => l.id === destId);
    if (!destLayer) return { nextDoc: doc, error: 'Nenhuma camada de destino disponível.' };

    // Transfer objects of target layer
    target.objectIds.forEach((oid) => {
      getCollectDescendants(next, oid).forEach((did) => {
        if (next.objects[did]) {
          next.objects[did].layerId = destLayer.id;
          next.objects[did].artboardId = destLayer.artboardId;
        }
      });
      destLayer.objectIds.push(oid);
    });
    // Re-parent direct sublayers of target to destLayer (or parent)
    (target.childLayerIds || []).forEach((cid) => {
      const sub = next.layers.find((l) => l.id === cid);
      if (sub) {
        sub.parentLayerId = destLayer.id;
        destLayer.childLayerIds.push(cid);
      }
    });
    next.layers = next.layers.filter((l) => l.id !== layerId);
  }

  if (target.parentLayerId) {
    const p = next.layers.find((l) => l.id === target.parentLayerId);
    if (p) p.childLayerIds = p.childLayerIds.filter((cid) => cid !== layerId);
  }

  if (!next.layers.some((l) => l.id === next.activeLayerId)) {
    next.activeLayerId = next.layers[0]?.id || null;
  }

  return { nextDoc: normalizeLayerTree(next), label: `Excluir camada "${target.name}"` };
}

/**
 * Helper to move root objects into a specific layer (updating descendants' layerId/artboardId)
 */
function moveObjectsIntoLayer(doc, objectIds, targetLayerId, insertIndex = -1) {
  const destLayer = doc.layers.find((l) => l.id === targetLayerId);
  if (!destLayer) return;
  const moveSet = new Set(objectIds);

  // Detach from old parents or layers
  doc.layers.forEach((l) => {
    l.objectIds = l.objectIds.filter((oid) => !moveSet.has(oid));
  });
  Object.values(doc.objects).forEach((o) => {
    if (o.kind === 'group') {
      o.childIds = o.childIds.filter((cid) => !moveSet.has(cid));
    }
  });

  objectIds.forEach((oid, i) => {
    const obj = doc.objects[oid];
    if (!obj) return;
    obj.parentId = null;
    getCollectDescendants(doc, oid).forEach((did) => {
      if (doc.objects[did]) {
        doc.objects[did].layerId = destLayer.id;
        doc.objects[did].artboardId = destLayer.artboardId;
      }
    });
    if (insertIndex >= 0) destLayer.objectIds.splice(insertIndex + i, 0, oid);
    else destLayer.objectIds.push(oid);
  });
}

/**
 * Convert Group <-> Layer/Sublayer
 */
export function convertGroupToLayer(doc, groupId, asSublayer = true) {
  const next = normalizeLayerTree(cloneDeep(doc));
  const grp = next.objects[groupId];
  if (!grp || grp.kind !== 'group') return { nextDoc: doc, error: 'Objeto selecionado não é um grupo.' };

  const parentLayer = next.layers.find((l) => l.id === grp.layerId) || next.layers[0];
  const newLyrId = createId('lyr');
  const newLyr = createLayerObject({
    id: newLyrId,
    name: grp.name,
    artboardId: grp.artboardId,
    parentLayerId: asSublayer ? parentLayer.id : parentLayer.parentLayerId,
    color: parentLayer.color,
    visible: grp.visible,
    locked: grp.locked,
    opacity: grp.opacity,
    blendMode: grp.blendMode || 'normal',
    printable: grp.printable !== false,
    exportable: grp.exportable !== false,
    objectIds: [...grp.childIds],
  });

  grp.childIds.forEach((cid) => {
    const child = next.objects[cid];
    if (child) {
      child.parentId = null;
      getCollectDescendants(next, cid).forEach((did) => {
        if (next.objects[did]) next.objects[did].layerId = newLyrId;
      });
    }
  });

  if (grp.parentId && next.objects[grp.parentId]?.kind === 'group') {
    next.objects[grp.parentId].childIds = next.objects[grp.parentId].childIds.filter((c) => c !== groupId);
  } else {
    next.layers.forEach((l) => {
      l.objectIds = l.objectIds.filter((oid) => oid !== groupId);
    });
  }
  delete next.objects[groupId];

  if (asSublayer) {
    parentLayer.childLayerIds.push(newLyrId);
  } else if (parentLayer.parentLayerId) {
    const grand = next.layers.find((l) => l.id === parentLayer.parentLayerId);
    if (grand) grand.childLayerIds.push(newLyrId);
  }
  next.layers.push(newLyr);
  next.activeLayerId = newLyrId;

  return { nextDoc: normalizeLayerTree(next), layerId: newLyrId, label: 'Converter grupo em camada' };
}

export function convertLayerToGroup(doc, layerId) {
  const next = normalizeLayerTree(cloneDeep(doc));
  const target = next.layers.find((l) => l.id === layerId);
  if (!target) return { nextDoc: doc, error: 'Camada não encontrada.' };

  const parentLayer = target.parentLayerId ? next.layers.find((l) => l.id === target.parentLayerId) : null;
  const fallbackSibling = !parentLayer
    ? next.layers.find((l) => !l.parentLayerId && l.artboardId === target.artboardId && l.id !== layerId)
    : null;
  const destLayer = parentLayer || fallbackSibling;
  if (!destLayer) return { nextDoc: doc, error: 'Crie outra camada antes de converter a única camada principal em grupo.' };

  // Flatten any direct sublayers inside this layer into groups recursively first, or move root objects
  const rootObjIds = [...target.objectIds];
  if (rootObjIds.length === 0) {
    // Empty group container
    const gid = createId('grp');
    next.objects[gid] = {
      id: gid,
      name: target.name,
      kind: 'group',
      childIds: [],
      expanded: true,
      artboardId: destLayer.artboardId,
      layerId: destLayer.id,
      parentId: null,
      visible: target.visible,
      locked: target.locked,
      opacity: target.opacity,
      blendMode: target.blendMode || 'normal',
      printable: target.printable !== false,
      exportable: target.exportable !== false,
      transform: { x: 100, y: 100, width: 100, height: 100, rotation: 0, scaleX: 1, scaleY: 1, flipX: false, flipY: false, pivotX: 0.5, pivotY: 0.5 },
      fill: createDefaultFill('#8B5CF6', 'none'),
      stroke: createDefaultStroke('#000000', 0),
      effects: [],
    };
    destLayer.objectIds.push(gid);
    if (parentLayer) parentLayer.childLayerIds = parentLayer.childLayerIds.filter((c) => c !== layerId);
    next.layers = next.layers.filter((l) => l.id !== layerId);
    next.activeLayerId = destLayer.id;
    return { nextDoc: normalizeLayerTree(next), groupId: gid, label: 'Converter camada em grupo' };
  }

  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  rootObjIds.forEach((oid) => {
    const o = next.objects[oid];
    if (!o) return;
    minX = Math.min(minX, o.transform.x);
    minY = Math.min(minY, o.transform.y);
    maxX = Math.max(maxX, o.transform.x + o.transform.width);
    maxY = Math.max(maxY, o.transform.y + o.transform.height);
  });
  if (!isFinite(minX)) { minX = 0; minY = 0; maxX = 100; maxY = 100; }

  const gid = createId('grp');
  next.objects[gid] = {
    id: gid,
    name: target.name,
    kind: 'group',
    childIds: rootObjIds,
    expanded: true,
    artboardId: destLayer.artboardId,
    layerId: destLayer.id,
    parentId: null,
    visible: target.visible,
    locked: target.locked,
    opacity: target.opacity,
    blendMode: target.blendMode || 'normal',
    printable: target.printable !== false,
    exportable: target.exportable !== false,
    transform: {
      x: minX,
      y: minY,
      width: Math.max(4, maxX - minX),
      height: Math.max(4, maxY - minY),
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      flipX: false,
      flipY: false,
      pivotX: 0.5,
      pivotY: 0.5,
    },
    fill: createDefaultFill('#8B5CF6', 'none'),
    stroke: createDefaultStroke('#000000', 0),
    effects: [],
  };
  rootObjIds.forEach((oid) => {
    if (next.objects[oid]) {
      next.objects[oid].parentId = gid;
      getCollectDescendants(next, oid).forEach((did) => {
        if (next.objects[did]) next.objects[did].layerId = destLayer.id;
      });
    }
  });
  destLayer.objectIds.push(gid);
  if (parentLayer) parentLayer.childLayerIds = parentLayer.childLayerIds.filter((c) => c !== layerId);
  // Reparent sublayers if any
  (target.childLayerIds || []).forEach((cid) => {
    const sub = next.layers.find((l) => l.id === cid);
    if (sub) {
      sub.parentLayerId = destLayer.id;
      destLayer.childLayerIds.push(cid);
    }
  });
  next.layers = next.layers.filter((l) => l.id !== layerId);
  next.activeLayerId = destLayer.id;

  return { nextDoc: normalizeLayerTree(next), groupId: gid, label: 'Converter camada em grupo' };
}

/**
 * Grouping & Ungrouping (supports arbitrary nesting + empty group creation + absolute coords preservation)
 */
export function groupObjects(doc, objectIds, name = 'Grupo') {
  const next = normalizeLayerTree(cloneDeep(doc));
  if (!objectIds || objectIds.length === 0) {
    // Empty group in active layer
    const activeLayer = next.layers.find((l) => l.id === next.activeLayerId) || next.layers[0];
    const gid = createId('grp');
    next.objects[gid] = {
      id: gid,
      name,
      kind: 'group',
      childIds: [],
      expanded: true,
      artboardId: activeLayer.artboardId,
      layerId: activeLayer.id,
      parentId: null,
      visible: true,
      locked: false,
      lockPosition: false,
      lockTransform: false,
      lockAppearance: false,
      lockContent: false,
      lockCanvasSelect: false,
      opacity: 1,
      blendMode: 'normal',
      printable: true,
      exportable: true,
      transform: { x: 100, y: 100, width: 100, height: 100, rotation: 0, scaleX: 1, scaleY: 1, flipX: false, flipY: false, pivotX: 0.5, pivotY: 0.5 },
      fill: createDefaultFill('#8B5CF6', 'none'),
      stroke: createDefaultStroke('#000000', 0),
      effects: [],
    };
    activeLayer.objectIds.push(gid);
    return { nextDoc: normalizeLayerTree(next), groupId: gid, label: 'Criar grupo vazio' };
  }

  const rawIds = Array.from(new Set(objectIds)).filter((id) => Boolean(next.objects[id]));
  const rawIdSet = new Set(rawIds);
  const filteredIds = rawIds.filter((id) => {
    let pid = next.objects[id]?.parentId;
    const seen = new Set([id]);
    while (pid && !seen.has(pid)) {
      if (rawIdSet.has(pid)) return false;
      seen.add(pid);
      pid = next.objects[pid]?.parentId;
    }
    return true;
  });
  const validObjs = filteredIds.map((id) => next.objects[id]).filter(Boolean);
  if (validObjs.length === 0) return { nextDoc: doc, groupId: null, label: 'Agrupar' };

  const first = validObjs[0];
  const targetParentId = first.parentId || null;
  const targetLayerId = first.layerId;

  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  validObjs.forEach((o) => {
    minX = Math.min(minX, o.transform.x);
    minY = Math.min(minY, o.transform.y);
    maxX = Math.max(maxX, o.transform.x + o.transform.width);
    maxY = Math.max(maxY, o.transform.y + o.transform.height);
  });

  const gid = createId('grp');
  next.objects[gid] = {
    id: gid,
    name,
    kind: 'group',
    childIds: validObjs.map((o) => o.id),
    expanded: true,
    artboardId: first.artboardId,
    layerId: targetLayerId,
    parentId: targetParentId,
    visible: true,
    locked: false,
    lockPosition: false,
    lockTransform: false,
    lockAppearance: false,
    lockContent: false,
    lockCanvasSelect: false,
    opacity: 1,
    blendMode: 'normal',
    printable: true,
    exportable: true,
    transform: {
      x: minX,
      y: minY,
      width: Math.max(4, maxX - minX),
      height: Math.max(4, maxY - minY),
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      flipX: false,
      flipY: false,
      pivotX: 0.5,
      pivotY: 0.5,
    },
    fill: createDefaultFill('#8B5CF6', 'none'),
    stroke: createDefaultStroke('#000000', 0),
    effects: [],
  };

  const idSet = new Set(validObjs.map((o) => o.id));
  // Detach from old parents/layers
  next.layers.forEach((l) => {
    l.objectIds = l.objectIds.filter((oid) => !idSet.has(oid));
  });
  Object.values(next.objects).forEach((o) => {
    if (o.kind === 'group' && o.id !== gid) {
      o.childIds = o.childIds.filter((cid) => !idSet.has(cid));
    }
  });

  validObjs.forEach((o) => {
    o.parentId = gid;
    getCollectDescendants(next, o.id).forEach((did) => {
      if (next.objects[did]) next.objects[did].layerId = targetLayerId;
    });
  });

  if (targetParentId && next.objects[targetParentId]?.kind === 'group') {
    next.objects[targetParentId].childIds.push(gid);
  } else {
    const layer = next.layers.find((l) => l.id === targetLayerId) || next.layers[0];
    if (layer) layer.objectIds.push(gid);
  }

  return { nextDoc: normalizeLayerTree(next), groupId: gid, label: 'Agrupar objetos' };
}

export function ungroupObjects(doc, groupIds) {
  const next = normalizeLayerTree(cloneDeep(doc));
  const releasedIds = [];
  groupIds.forEach((gid) => {
    const grp = next.objects[gid];
    if (!grp || grp.kind !== 'group') return;
    const parentObj = grp.parentId ? next.objects[grp.parentId] : null;
    const layer = next.layers.find((l) => l.id === grp.layerId);
    const children = [...grp.childIds];

    if (parentObj && parentObj.kind === 'group') {
      const idx = parentObj.childIds.indexOf(gid);
      parentObj.childIds.splice(idx >= 0 ? idx : parentObj.childIds.length, 1, ...children);
      children.forEach((cid) => {
        if (next.objects[cid]) next.objects[cid].parentId = parentObj.id;
      });
    } else if (layer) {
      const idx = layer.objectIds.indexOf(gid);
      layer.objectIds.splice(idx >= 0 ? idx : layer.objectIds.length, 1, ...children);
      children.forEach((cid) => {
        if (next.objects[cid]) next.objects[cid].parentId = null;
      });
    }
    delete next.objects[gid];
    releasedIds.push(...children);
  });

  return { nextDoc: normalizeLayerTree(next), selectedIds: releasedIds, label: 'Desagrupar objetos' };
}

/**
 * Hierarchical Drag & Drop & Reordering
 * target: { kind: 'layer'|'object', id: string, position: 'before'|'after'|'inside' }
 * Note: In visual UI tree (top = frontmost), 'before' means ABOVE visually (higher render order),
 * 'after' means BELOW visually (lower render order).
 */
export function moveNodeInHierarchy(doc, source, target) {
  if (!source || !target || source.id === target.id) return { nextDoc: doc, error: null };
  const next = normalizeLayerTree(cloneDeep(doc));

  if (source.kind === 'layer') {
    const srcLayer = next.layers.find((l) => l.id === source.id);
    if (!srcLayer) return { nextDoc: doc, error: 'Camada de origem não encontrada.' };

    if (target.kind === 'layer') {
      const dstLayer = next.layers.find((l) => l.id === target.id);
      if (!dstLayer) return { nextDoc: doc, error: 'Camada de destino não encontrada.' };

      // Cycle validation: target cannot be inside source subtree
      const srcDesc = new Set(getLayerDescendantIds(next, source.id, true));
      if (srcDesc.has(target.id)) {
        return { nextDoc: doc, error: 'Operação inválida: uma camada não pode ser movida para dentro de si mesma.' };
      }

      // Remove source from current parent
      if (srcLayer.parentLayerId) {
        const oldP = next.layers.find((l) => l.id === srcLayer.parentLayerId);
        if (oldP) oldP.childLayerIds = oldP.childLayerIds.filter((c) => c !== srcLayer.id);
      }

      if (target.position === 'inside') {
        srcLayer.parentLayerId = dstLayer.id;
        srcLayer.artboardId = dstLayer.artboardId;
        dstLayer.expanded = true;
        dstLayer.childLayerIds.push(srcLayer.id);
      } else {
        srcLayer.parentLayerId = dstLayer.parentLayerId;
        srcLayer.artboardId = dstLayer.artboardId;
        if (dstLayer.parentLayerId) {
          const newP = next.layers.find((l) => l.id === dstLayer.parentLayerId);
          if (newP) {
            const idx = newP.childLayerIds.indexOf(dstLayer.id);
            // Visual top = higher index
            const insertAt = target.position === 'before' ? idx + 1 : idx;
            newP.childLayerIds.splice(Math.max(0, insertAt), 0, srcLayer.id);
          }
        } else {
          // Top-level layer reorder in next.layers
          const without = next.layers.filter((l) => l.id !== srcLayer.id);
          const dstIdx = without.findIndex((l) => l.id === dstLayer.id);
          const insertAt = target.position === 'before' ? dstIdx + 1 : dstIdx;
          without.splice(Math.max(0, insertAt), 0, srcLayer);
          next.layers = without;
        }
      }
      // Update artboardId of subtree
      getLayerDescendantIds(next, srcLayer.id, true).forEach((lid) => {
        const l = next.layers.find((item) => item.id === lid);
        if (l) {
          l.artboardId = srcLayer.artboardId;
          l.objectIds.forEach((oid) => {
            getCollectDescendants(next, oid).forEach((did) => {
              if (next.objects[did]) next.objects[did].artboardId = srcLayer.artboardId;
            });
          });
        }
      });

      return { nextDoc: normalizeLayerTree(next), label: `Mover camada "${srcLayer.name}"` };
    }
    return { nextDoc: doc, error: 'Camadas só podem ser movidas para níveis de camadas.' };
  }

  // source.kind === 'object'
  const srcObj = next.objects[source.id];
  if (!srcObj) return { nextDoc: doc, error: 'Objeto de origem não encontrado.' };

  if (target.kind === 'layer') {
    const dstLayer = next.layers.find((l) => l.id === target.id);
    if (!dstLayer) return { nextDoc: doc, error: 'Camada de destino não encontrada.' };
    moveObjectsIntoLayer(next, [source.id], dstLayer.id, target.position === 'after' ? 0 : -1);
    return { nextDoc: normalizeLayerTree(next), label: `Mover "${srcObj.name}" para "${dstLayer.name}"` };
  }

  // target.kind === 'object'
  const dstObj = next.objects[target.id];
  if (!dstObj) return { nextDoc: doc, error: 'Objeto de destino não encontrado.' };

  // Cycle check: target cannot be inside source subtree
  const srcDescendants = new Set(getCollectDescendants(next, source.id));
  if (srcDescendants.has(target.id)) {
    return { nextDoc: doc, error: 'Operação inválida: um grupo não pode ser movido para dentro de si mesmo.' };
  }

  // Detach srcObj from current parent/layer
  if (srcObj.parentId && next.objects[srcObj.parentId]?.kind === 'group') {
    next.objects[srcObj.parentId].childIds = next.objects[srcObj.parentId].childIds.filter((c) => c !== source.id);
  } else {
    next.layers.forEach((l) => {
      l.objectIds = l.objectIds.filter((oid) => oid !== source.id);
    });
  }

  if (target.position === 'inside' && dstObj.kind === 'group') {
    dstObj.expanded = true;
    dstObj.childIds.push(source.id);
    srcObj.parentId = dstObj.id;
    getCollectDescendants(next, source.id).forEach((did) => {
      if (next.objects[did]) {
        next.objects[did].layerId = dstObj.layerId;
        next.objects[did].artboardId = dstObj.artboardId;
      }
    });
  } else {
    const targetParentId = dstObj.parentId;
    srcObj.parentId = targetParentId;
    getCollectDescendants(next, source.id).forEach((did) => {
      if (next.objects[did]) {
        next.objects[did].layerId = dstObj.layerId;
        next.objects[did].artboardId = dstObj.artboardId;
      }
    });
    if (targetParentId && next.objects[targetParentId]?.kind === 'group') {
      const pGrp = next.objects[targetParentId];
      const idx = pGrp.childIds.indexOf(dstObj.id);
      const insertAt = target.position === 'before' ? idx + 1 : idx;
      pGrp.childIds.splice(Math.max(0, insertAt), 0, source.id);
    } else {
      const dstLayer = next.layers.find((l) => l.id === dstObj.layerId);
      if (dstLayer) {
        const idx = dstLayer.objectIds.indexOf(dstObj.id);
        const insertAt = target.position === 'before' ? idx + 1 : idx;
        dstLayer.objectIds.splice(Math.max(0, insertAt), 0, source.id);
      }
    }
  }

  return { nextDoc: normalizeLayerTree(next), label: `Reordenar "${srcObj.name}"` };
}

export function reorderStackItem(doc, { kind, id }, action) {
  // action: 'top' | 'up' | 'down' | 'bottom'
  const next = normalizeLayerTree(cloneDeep(doc));
  if (kind === 'layer') {
    const lyr = next.layers.find((l) => l.id === id);
    if (!lyr) return { nextDoc: doc };
    if (lyr.parentLayerId) {
      const p = next.layers.find((l) => l.id === lyr.parentLayerId);
      if (!p) return { nextDoc: doc };
      const idx = p.childLayerIds.indexOf(id);
      if (idx < 0) return { nextDoc: doc };
      p.childLayerIds.splice(idx, 1);
      if (action === 'top') p.childLayerIds.push(id);
      else if (action === 'bottom') p.childLayerIds.unshift(id);
      else if (action === 'up') p.childLayerIds.splice(Math.min(p.childLayerIds.length, idx + 1), 0, id);
      else p.childLayerIds.splice(Math.max(0, idx - 1), 0, id);
    } else {
      // Only reorder among same artboard root layers visually, preserving relative positions in next.layers
      const sameArtIndices = [];
      next.layers.forEach((l, i) => {
        if (!l.parentLayerId && (l.scope === 'global' || l.artboardId === lyr.artboardId)) sameArtIndices.push(i);
      });
      const posInArt = sameArtIndices.indexOf(next.layers.findIndex((l) => l.id === id));
      if (posInArt < 0) return { nextDoc: doc };
      let targetPos = posInArt;
      if (action === 'top') targetPos = sameArtIndices.length - 1;
      else if (action === 'bottom') targetPos = 0;
      else if (action === 'up') targetPos = Math.min(sameArtIndices.length - 1, posInArt + 1);
      else targetPos = Math.max(0, posInArt - 1);
      if (targetPos !== posInArt) {
        const fromIdx = sameArtIndices[posInArt];
        const toIdx = sameArtIndices[targetPos];
        const [item] = next.layers.splice(fromIdx, 1);
        next.layers.splice(toIdx, 0, item);
      }
    }
    return { nextDoc: normalizeLayerTree(next), label: `Reordenar camada "${lyr.name}"` };
  }

  const obj = next.objects[id];
  if (!obj) return { nextDoc: doc };
  const list = obj.parentId && next.objects[obj.parentId]?.kind === 'group'
    ? next.objects[obj.parentId].childIds
    : next.layers.find((l) => l.id === obj.layerId)?.objectIds;
  if (!list) return { nextDoc: doc };
  const idx = list.indexOf(id);
  if (idx < 0) return { nextDoc: doc };
  list.splice(idx, 1);
  if (action === 'top') list.push(id);
  else if (action === 'bottom') list.unshift(id);
  else if (action === 'up') list.splice(Math.min(list.length, idx + 1), 0, id);
  else list.splice(Math.max(0, idx - 1), 0, id);
  return { nextDoc: normalizeLayerTree(next), label: 'Alterar ordem de empilhamento' };
}

export function indentOrOutdentItem(doc, { kind, id }, direction) {
  // direction: 'indent' (recuar/entrar em nível abaixo) | 'outdent' (avançar/subir nível)
  const next = normalizeLayerTree(cloneDeep(doc));
  if (kind === 'layer') {
    const lyr = next.layers.find((l) => l.id === id);
    if (!lyr) return { nextDoc: doc };
    if (direction === 'outdent') {
      if (!lyr.parentLayerId) return { nextDoc: doc, error: 'A camada já está no nível raiz.' };
      const oldP = next.layers.find((l) => l.id === lyr.parentLayerId);
      if (oldP) oldP.childLayerIds = oldP.childLayerIds.filter((c) => c !== id);
      lyr.parentLayerId = oldP?.parentLayerId ?? null;
      if (lyr.parentLayerId) {
        const grand = next.layers.find((l) => l.id === lyr.parentLayerId);
        if (grand) grand.childLayerIds.push(id);
      }
      return { nextDoc: normalizeLayerTree(next), label: 'Promover subcamada' };
    } else {
      // indent into sibling layer directly below
      const siblings = lyr.parentLayerId
        ? (next.layers.find((l) => l.id === lyr.parentLayerId)?.childLayerIds || []).map((cid) => next.layers.find((l) => l.id === cid)).filter(Boolean)
        : next.layers.filter((l) => !l.parentLayerId && l.artboardId === lyr.artboardId);
      const idx = siblings.findIndex((l) => l.id === id);
      const host = idx > 0 ? siblings[idx - 1] : siblings[idx + 1];
      if (!host || host.id === id) return { nextDoc: doc, error: 'Nenhuma camada irmã para aninhar.' };
      if (lyr.parentLayerId) {
        const oldP = next.layers.find((l) => l.id === lyr.parentLayerId);
        if (oldP) oldP.childLayerIds = oldP.childLayerIds.filter((c) => c !== id);
      }
      lyr.parentLayerId = host.id;
      host.expanded = true;
      host.childLayerIds.push(id);
      return { nextDoc: normalizeLayerTree(next), label: 'Aninhar como subcamada' };
    }
  }

  const obj = next.objects[id];
  if (!obj) return { nextDoc: doc };
  if (direction === 'outdent') {
    if (obj.parentId && next.objects[obj.parentId]) {
      const parentGrp = next.objects[obj.parentId];
      parentGrp.childIds = parentGrp.childIds.filter((c) => c !== id);
      obj.parentId = parentGrp.parentId;
      if (obj.parentId && next.objects[obj.parentId]?.kind === 'group') {
        next.objects[obj.parentId].childIds.push(id);
      } else {
        const l = next.layers.find((item) => item.id === obj.layerId);
        if (l) l.objectIds.push(id);
      }
      return { nextDoc: normalizeLayerTree(next), label: 'Mover objeto para nível superior' };
    }
    const lyr = next.layers.find((l) => l.id === obj.layerId);
    if (lyr?.parentLayerId) {
      moveObjectsIntoLayer(next, [id], lyr.parentLayerId);
      return { nextDoc: normalizeLayerTree(next), label: 'Mover objeto para camada pai' };
    }
    return { nextDoc: doc, error: 'O objeto já está no nível raiz.' };
  }

  // indent object into sibling group below/above or sublayer
  const containerList = obj.parentId && next.objects[obj.parentId]?.kind === 'group'
    ? next.objects[obj.parentId].childIds
    : next.layers.find((l) => l.id === obj.layerId)?.objectIds || [];
  const idx = containerList.indexOf(id);
  const candidateIds = [containerList[idx - 1], containerList[idx + 1]].filter(Boolean);
  const siblingGroup = candidateIds.map((cid) => next.objects[cid]).find((o) => o && o.kind === 'group');
  if (siblingGroup) {
    return moveNodeInHierarchy(doc, { kind: 'object', id }, { kind: 'object', id: siblingGroup.id, position: 'inside' });
  }
  const lyr = next.layers.find((l) => l.id === obj.layerId);
  if (lyr && lyr.childLayerIds?.length > 0) {
    moveObjectsIntoLayer(next, [id], lyr.childLayerIds[lyr.childLayerIds.length - 1]);
    return { nextDoc: normalizeLayerTree(next), label: 'Mover objeto para subcamada' };
  }
  return { nextDoc: doc, error: 'Nenhum grupo ou subcamada adjacente para recuar.' };
}

/**
 * Transfer across layers, artboards, or open documents
 */
export function transferToArtboard(doc, { kind, id }, targetArtboardId, preserveRelative = true) {
  const next = normalizeLayerTree(cloneDeep(doc));
  const targetArt = next.artboards.find((a) => a.id === targetArtboardId);
  if (!targetArt) return { nextDoc: doc, error: 'Prancheta de destino inválida.' };

  if (kind === 'layer') {
    const lyr = next.layers.find((l) => l.id === id);
    if (!lyr) return { nextDoc: doc, error: 'Camada não encontrada.' };
    const srcArt = next.artboards.find((a) => a.id === lyr.artboardId) || next.artboards[0];
    const dx = preserveRelative && srcArt ? targetArt.x - srcArt.x : 0;
    const dy = preserveRelative && srcArt ? targetArt.y - srcArt.y : 0;

    if (lyr.parentLayerId) {
      const p = next.layers.find((l) => l.id === lyr.parentLayerId);
      if (p) p.childLayerIds = p.childLayerIds.filter((c) => c !== lyr.id);
      lyr.parentLayerId = null;
    }

    getLayerDescendantIds(next, lyr.id, true).forEach((lid) => {
      const sub = next.layers.find((item) => item.id === lid);
      if (!sub) return;
      sub.artboardId = targetArtboardId;
      sub.objectIds.forEach((oid) => {
        getCollectDescendants(next, oid).forEach((did) => {
          const obj = next.objects[did];
          if (obj) {
            obj.artboardId = targetArtboardId;
            obj.transform.x += dx;
            obj.transform.y += dy;
          }
        });
      });
    });

    return { nextDoc: normalizeLayerTree(next), label: `Transferir camada para ${targetArt.name}` };
  }

  const obj = next.objects[id];
  if (!obj) return { nextDoc: doc, error: 'Objeto não encontrado.' };
  const srcArt = next.artboards.find((a) => a.id === obj.artboardId) || next.artboards[0];
  const dx = preserveRelative && srcArt ? targetArt.x - srcArt.x : 0;
  const dy = preserveRelative && srcArt ? targetArt.y - srcArt.y : 0;

  let destLayer = next.layers.find((l) => !l.parentLayerId && l.artboardId === targetArtboardId);
  if (!destLayer) {
    destLayer = createLayerObject({ name: 'Camada 1', artboardId: targetArtboardId });
    next.layers.push(destLayer);
  }

  moveObjectsIntoLayer(next, [id], destLayer.id);
  getCollectDescendants(next, id).forEach((did) => {
    const o = next.objects[did];
    if (o) {
      o.artboardId = targetArtboardId;
      o.transform.x += dx;
      o.transform.y += dy;
    }
  });
  return { nextDoc: normalizeLayerTree(next), label: `Transferir objeto para ${targetArt.name}` };
}

export function copySubtreeToAnotherDocument(srcDoc, dstDoc, { kind, id }) {
  const nextDst = normalizeLayerTree(cloneDeep(dstDoc));
  const targetArtId = nextDst.activeArtboardId || nextDst.artboards[0]?.id;

  if (kind === 'layer') {
    const layerIds = getLayerDescendantIds(srcDoc, id, true);
    const layerIdMap = new Map();
    const objIdMap = new Map();

    layerIds.forEach((lid) => layerIdMap.set(lid, createId('lyr')));
    layerIds.forEach((lid) => {
      const l = srcDoc.layers.find((item) => item.id === lid);
      if (!l) return;
      l.objectIds.forEach((oid) => {
        getCollectDescendants(srcDoc, oid).forEach((did) => objIdMap.set(did, createId('obj')));
      });
    });

    layerIds.forEach((lid, idx) => {
      const srcL = srcDoc.layers.find((item) => item.id === lid);
      if (!srcL) return;
      const newLid = layerIdMap.get(lid);
      const copyL = createLayerObject({
        ...cloneDeep(srcL),
        id: newLid,
        artboardId: targetArtId,
        parentLayerId: idx === 0 ? null : (layerIdMap.get(srcL.parentLayerId) || null),
        childLayerIds: (srcL.childLayerIds || []).map((cid) => layerIdMap.get(cid)).filter(Boolean),
        objectIds: srcL.objectIds.map((oid) => objIdMap.get(oid)).filter(Boolean),
      });
      nextDst.layers.push(copyL);
    });

    for (const [oldOid, newOid] of objIdMap.entries()) {
      const srcO = srcDoc.objects[oldOid];
      if (!srcO) continue;
      const copyO = cloneDeep(srcO);
      copyO.id = newOid;
      copyO.artboardId = targetArtId;
      copyO.layerId = layerIdMap.get(srcO.layerId) || layerIdMap.get(id);
      copyO.parentId = srcO.parentId ? (objIdMap.get(srcO.parentId) || null) : null;
      if (copyO.kind === 'group') {
        copyO.childIds = copyO.childIds.map((cid) => objIdMap.get(cid)).filter(Boolean);
      }
      nextDst.objects[newOid] = copyO;
    }
    nextDst.activeLayerId = layerIdMap.get(id);
    return { nextDoc: normalizeLayerTree(nextDst), createdIds: [layerIdMap.get(id)] };
  }

  const targetLayer = nextDst.layers.find((l) => l.id === nextDst.activeLayerId) || nextDst.layers[0];
  const allIds = getCollectDescendants(srcDoc, id);
  const objIdMap = new Map();
  allIds.forEach((oid) => objIdMap.set(oid, createId('obj')));

  allIds.forEach((oldId) => {
    const srcO = srcDoc.objects[oldId];
    if (!srcO) return;
    const copyO = cloneDeep(srcO);
    copyO.id = objIdMap.get(oldId);
    copyO.artboardId = targetArtId;
    copyO.layerId = targetLayer.id;
    copyO.parentId = oldId === id ? null : (objIdMap.get(srcO.parentId) || null);
    if (copyO.kind === 'group') {
      copyO.childIds = copyO.childIds.map((cid) => objIdMap.get(cid)).filter(Boolean);
    }
    nextDst.objects[copyO.id] = copyO;
  });
  const rootNewId = objIdMap.get(id);
  targetLayer.objectIds.push(rootNewId);
  return { nextDoc: normalizeLayerTree(nextDst), createdIds: [rootNewId] };
}

/**
 * Visibility & Lock Presets (preserving individual child flags when parent toggled)
 */
export function captureVisibilitySnapshot(doc) {
  const layers = {};
  const objects = {};
  (doc.layers || []).forEach((l) => { layers[l.id] = l.visible; });
  Object.values(doc.objects || {}).forEach((o) => { objects[o.id] = o.visible; });
  return { layers, objects };
}

export function restoreVisibilitySnapshot(doc, snapshot) {
  if (!snapshot) return { nextDoc: doc };
  const next = cloneDeep(doc);
  next.layers.forEach((l) => {
    if (snapshot.layers[l.id] !== undefined) l.visible = snapshot.layers[l.id];
  });
  Object.values(next.objects).forEach((o) => {
    if (snapshot.objects[o.id] !== undefined) o.visible = snapshot.objects[o.id];
  });
  return { nextDoc: next, label: 'Restaurar visibilidade anterior' };
}

export function applyVisibilityPreset(doc, mode, selectedIds = [], activeLayerId = null) {
  const next = cloneDeep(doc);
  if (mode === 'showAll') {
    next.layers.forEach((l) => { l.visible = true; });
    Object.values(next.objects).forEach((o) => { o.visible = true; });
    return { nextDoc: next, label: 'Mostrar todos os itens' };
  }
  if (mode === 'hideAll') {
    next.layers.forEach((l) => { l.visible = false; });
    return { nextDoc: next, label: 'Ocultar todas as camadas' };
  }
  if (mode === 'invert') {
    next.layers.forEach((l) => { l.visible = !l.visible; });
    return { nextDoc: next, label: 'Inverter visibilidade das camadas' };
  }
  if (mode === 'hideSelected') {
    selectedIds.forEach((id) => {
      if (next.objects[id]) next.objects[id].visible = false;
    });
    return { nextDoc: next, label: 'Ocultar seleção' };
  }
  if (mode === 'showOnlySelected') {
    const keepSet = new Set();
    const keepLayerSet = new Set();
    if (selectedIds.length > 0) {
      selectedIds.forEach((id) => {
        getCollectDescendants(next, id).forEach((did) => keepSet.add(did));
        let curr = next.objects[id];
        while (curr) {
          keepSet.add(curr.id);
          if (curr.layerId) {
            getLayerAncestors(next, curr.layerId).forEach((l) => keepLayerSet.add(l.id));
          }
          curr = curr.parentId ? next.objects[curr.parentId] : null;
        }
      });
      next.layers.forEach((l) => { l.visible = keepLayerSet.has(l.id); });
      Object.values(next.objects).forEach((o) => { o.visible = keepSet.has(o.id); });
    } else if (activeLayerId) {
      getLayerAncestors(next, activeLayerId).forEach((l) => keepLayerSet.add(l.id));
      getLayerDescendantIds(next, activeLayerId, true).forEach((lid) => keepLayerSet.add(lid));
      next.layers.forEach((l) => { l.visible = keepLayerSet.has(l.id); });
    }
    return { nextDoc: next, label: 'Mostrar apenas seleção' };
  }
  return { nextDoc: doc };
}

export function applyLockPreset(doc, mode, selectedIds = [], activeLayerId = null) {
  const next = cloneDeep(doc);
  if (mode === 'unlockAll') {
    next.layers.forEach((l) => {
      l.locked = false;
      l.lockPosition = false;
      l.lockTransform = false;
      l.lockAppearance = false;
      l.lockContent = false;
      l.lockCanvasSelect = false;
    });
    Object.values(next.objects).forEach((o) => {
      o.locked = false;
      o.lockPosition = false;
      o.lockTransform = false;
      o.lockAppearance = false;
      o.lockContent = false;
      o.lockCanvasSelect = false;
    });
    return { nextDoc: next, label: 'Desbloquear tudo' };
  }
  if (mode === 'lockOthers') {
    const selSet = new Set(selectedIds);
    if (selSet.size > 0) {
      Object.values(next.objects).forEach((o) => {
        if (!selSet.has(o.id) && o.parentId === null) o.locked = true;
      });
    } else if (activeLayerId) {
      next.layers.forEach((l) => {
        l.locked = l.id !== activeLayerId;
      });
    }
    return { nextDoc: next, label: 'Bloquear demais itens' };
  }
  return { nextDoc: doc };
}

/**
 * Advanced Selection Helpers
 */
export function selectObjectsByCriteria(doc, criteria, currentSelectedIds = [], activeLayerId = null) {
  const objs = Object.values(doc.objects || {});
  const aid = doc.activeArtboardId;

  if (criteria === 'allInLayer') {
    const lid = activeLayerId || doc.activeLayerId;
    const layer = doc.layers.find((l) => l.id === lid);
    return layer ? [...layer.objectIds] : [];
  }
  if (criteria === 'descendants') {
    const out = new Set();
    currentSelectedIds.forEach((id) => {
      const o = doc.objects[id];
      if (o?.kind === 'group') {
        getCollectDescendants(doc, id).forEach((did) => {
          if (did !== id) out.add(did);
        });
      } else {
        out.add(id);
      }
    });
    return Array.from(out);
  }
  if (criteria === 'groupContents') {
    const out = [];
    currentSelectedIds.forEach((id) => {
      const o = doc.objects[id];
      if (o?.kind === 'group') out.push(...o.childIds);
    });
    return out;
  }
  if (criteria === 'visible') {
    return objs.filter((o) => o.artboardId === aid && o.parentId === null && isObjectEffectivelyVisible(doc, o.id)).map((o) => o.id);
  }
  if (criteria === 'unlocked') {
    return objs.filter((o) => o.artboardId === aid && o.parentId === null && isObjectCanvasSelectable(doc, o.id)).map((o) => o.id);
  }
  if (criteria === 'invert') {
    const sel = new Set(currentSelectedIds);
    return objs.filter((o) => o.artboardId === aid && o.parentId === null && !sel.has(o.id) && isObjectCanvasSelectable(doc, o.id)).map((o) => o.id);
  }
  if (criteria === 'similar') {
    const ref = doc.objects[currentSelectedIds[0]];
    if (!ref) return [];
    return objs.filter((o) => {
      if (o.artboardId !== aid || !isObjectCanvasSelectable(doc, o.id)) return false;
      const sameFill = o.fill?.type === ref.fill?.type && o.fill?.color === ref.fill?.color;
      const sameStroke = o.stroke?.color === ref.stroke?.color && o.stroke?.width === ref.stroke?.width;
      const sameKind = o.kind === ref.kind;
      return sameFill || (sameKind && sameStroke);
    }).map((o) => o.id);
  }
  // By kind: 'text', 'image', 'path', 'shape', 'group', 'masked'
  if (criteria === 'masked') {
    return objs.filter((o) => o.artboardId === aid && (o.hasClipMask || o.hasOpacityMask)).map((o) => o.id);
  }
  return objs.filter((o) => o.artboardId === aid && o.kind === criteria).map((o) => o.id);
}

/**
 * Masks: Clipping Mask & Opacity Mask
 * Convention: a masked group has childIds[0] = mask shape/object (or childIds[last] optionally),
 * and childIds.slice(1) = masked content.
 */
export function createMaskGroup(doc, selectedIds, maskKind = 'clip', maskAtTop = false) {
  if (!selectedIds || selectedIds.length < 2) {
    return { nextDoc: doc, error: 'Selecione 2 ou mais objetos (o objeto máscara + conteúdo).' };
  }
  let orderedIds = [...selectedIds];
  if (maskAtTop && doc?.layers) {
    const zOrder = new Map();
    let idx = 0;
    const walk = (ids) => {
      (ids || []).forEach((oid) => {
        zOrder.set(oid, idx++);
        const o = doc.objects?.[oid];
        if (o?.kind === 'group' && Array.isArray(o.childIds)) walk(o.childIds);
      });
    };
    const walkLayer = (layer) => {
      if (!layer) return;
      walk(layer.objectIds);
      (layer.childLayerIds || []).forEach((cid) => {
        const sub = (doc.layers || []).find((l) => l.id === cid);
        if (sub) walkLayer(sub);
      });
    };
    (doc.layers || []).filter((l) => !l.parentLayerId).forEach(walkLayer);
    const sorted = [...selectedIds].sort((a, b) => (zOrder.get(a) ?? 0) - (zOrder.get(b) ?? 0));
    orderedIds = [sorted[sorted.length - 1], ...sorted.slice(0, -1)];
  }
  const res = groupObjects(doc, orderedIds, maskKind === 'opacity' ? 'Máscara de Opacidade' : 'Máscara de Recorte');
  const next = res.nextDoc;
  const grp = next.objects[res.groupId];
  if (grp) {
    if (maskKind === 'opacity') {
      grp.hasOpacityMask = true;
      grp.hasClipMask = false;
      grp.opacityMaskConfig = { inverted: false, intensity: 1, mode: 'luminance', feather: 0 };
    } else {
      grp.hasClipMask = true;
      grp.hasOpacityMask = false;
      grp.clipMaskConfig = { feather: 0 };
    }
    grp.showMaskOutline = false;
  }
  return {
    nextDoc: normalizeLayerTree(next),
    groupId: res.groupId,
    label: maskKind === 'opacity' ? 'Criar máscara de opacidade' : 'Criar máscara de recorte',
  };
}

export function switchMaskMode(doc, groupId, targetKind = 'clip') {
  const next = normalizeLayerTree(cloneDeep(doc));
  const grp = next.objects[groupId];
  if (!grp || grp.kind !== 'group') return { nextDoc: doc };
  const prevFeather = Number(
    grp.hasOpacityMask
      ? (grp.opacityMaskConfig?.feather ?? 0)
      : (grp.clipMaskConfig?.feather ?? 0)
  ) || 0;
  if (targetKind === 'opacity') {
    grp.hasOpacityMask = true;
    grp.hasClipMask = false;
    grp.opacityMaskConfig = {
      inverted: false,
      intensity: 1,
      mode: 'luminance',
      ...(grp.opacityMaskConfig || {}),
      feather: prevFeather,
    };
    return { nextDoc: next, label: 'Converter para Máscara de Opacidade' };
  }
  if (targetKind === 'clip') {
    grp.hasClipMask = true;
    grp.hasOpacityMask = false;
    grp.clipMaskConfig = {
      ...(grp.clipMaskConfig || {}),
      feather: prevFeather,
    };
    return { nextDoc: next, label: 'Converter para Máscara de Recorte' };
  }
  grp.hasClipMask = false;
  grp.hasOpacityMask = false;
  grp.showMaskOutline = false;
  return { nextDoc: next, label: 'Desativar máscara do grupo' };
}

export function setMaskObjectFromChild(doc, groupId, childId) {
  const next = normalizeLayerTree(cloneDeep(doc));
  const grp = next.objects[groupId];
  if (!grp || grp.kind !== 'group' || !Array.isArray(grp.childIds) || grp.childIds.length < 2) {
    return { nextDoc: doc };
  }
  if (!grp.childIds.includes(childId) || grp.childIds[0] === childId) {
    return { nextDoc: doc };
  }
  grp.childIds = [childId, ...grp.childIds.filter((id) => id !== childId)];
  return { nextDoc: next, label: 'Definir objeto como máscara' };
}

export function releaseMaskGroup(doc, groupId) {
  const next = normalizeLayerTree(cloneDeep(doc));
  const grp = next.objects[groupId];
  if (!grp || grp.kind !== 'group') return { nextDoc: doc };
  grp.hasClipMask = false;
  grp.hasOpacityMask = false;
  grp.showMaskOutline = false;
  delete grp.opacityMaskConfig;
  delete grp.clipMaskConfig;
  return ungroupObjects(next, [groupId]);
}

export function swapMaskAndContent(doc, groupId) {
  const next = normalizeLayerTree(cloneDeep(doc));
  const grp = next.objects[groupId];
  if (!grp || grp.kind !== 'group' || grp.childIds.length < 2) return { nextDoc: doc };
  const [first, second, ...rest] = grp.childIds;
  grp.childIds = [second, first, ...rest];
  return { nextDoc: next, label: 'Inverter objeto máscara e conteúdo' };
}

export function addItemsToMaskGroup(doc, groupId, objectIds) {
  const next = normalizeLayerTree(cloneDeep(doc));
  const grp = next.objects[groupId];
  if (!grp || grp.kind !== 'group') return { nextDoc: doc };
  const grpDesc = new Set(getCollectDescendants(next, groupId));
  for (const oid of objectIds) {
    if (oid === groupId || grpDesc.has(oid)) continue;
    const obj = next.objects[oid];
    if (!obj) continue;
    if (obj.parentId && next.objects[obj.parentId]?.kind === 'group') {
      next.objects[obj.parentId].childIds = next.objects[obj.parentId].childIds.filter((c) => c !== oid);
    } else {
      next.layers.forEach((l) => { l.objectIds = l.objectIds.filter((id) => id !== oid); });
    }
    obj.parentId = groupId;
    getCollectDescendants(next, oid).forEach((did) => {
      if (next.objects[did]) {
        next.objects[did].layerId = grp.layerId;
        next.objects[did].artboardId = grp.artboardId;
      }
    });
    grp.childIds.push(oid);
  }
  return { nextDoc: normalizeLayerTree(next), label: 'Adicionar à máscara' };
}

/**
 * Smart Auto-Organization & Diagnostics
 */
export function previewAutoGroupByType(doc, layerId = null) {
  const lid = layerId || doc.activeLayerId;
  const layer = doc.layers.find((l) => l.id === lid);
  if (!layer) return [];
  const groups = new Map();
  const labels = {
    text: 'Textos',
    image: 'Imagens',
    video: 'Vídeos',
    path: 'Caminhos',
    shape: 'Formas',
    symbolInstance: 'Símbolos',
    smartObject: 'Objetos Inteligentes',
  };
  layer.objectIds.forEach((oid) => {
    const o = doc.objects[oid];
    if (!o || o.kind === 'group') return;
    if (!groups.has(o.kind)) groups.set(o.kind, []);
    groups.get(o.kind).push(oid);
  });
  return Array.from(groups.entries())
    .filter(([, ids]) => ids.length >= 2)
    .map(([kind, ids]) => ({ kind, groupName: labels[kind] || kind, objectIds: ids }));
}

export function applyAutoGroupByType(doc, layerId = null) {
  const plan = previewAutoGroupByType(doc, layerId);
  if (plan.length === 0) return { nextDoc: doc, count: 0 };
  let working = cloneDeep(doc);
  plan.forEach((item) => {
    working = groupObjects(working, item.objectIds, item.groupName).nextDoc;
  });
  return { nextDoc: normalizeLayerTree(working), count: plan.length, label: 'Agrupar objetos por tipo' };
}

export function applySplitLayerByType(doc, layerId = null) {
  const lid = layerId || doc.activeLayerId;
  const srcLayer = doc.layers.find((l) => l.id === lid);
  if (!srcLayer || srcLayer.objectIds.length === 0) return { nextDoc: doc, created: 0 };

  const buckets = new Map();
  const labels = {
    text: 'Textos',
    image: 'Imagens',
    path: 'Caminhos Vetoriais',
    shape: 'Formas',
    group: 'Grupos',
    light: 'Iluminação 2D',
  };
  srcLayer.objectIds.forEach((oid) => {
    const o = doc.objects[oid];
    if (!o) return;
    const key = labels[o.kind] || 'Outros';
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(oid);
  });

  if (buckets.size <= 1) return { nextDoc: doc, created: 0 };
  let working = cloneDeep(doc);
  let created = 0;
  for (const [labelName, ids] of buckets.entries()) {
    const res = createNewLayer(working, {
      name: `${srcLayer.name} · ${labelName}`,
      parentLayerId: srcLayer.parentLayerId,
      objectIdsToMove: ids,
    });
    working = res.nextDoc;
    created++;
  }
  return { nextDoc: normalizeLayerTree(working), created, label: 'Separar objetos em camadas por tipo' };
}

export function sortItemsInContainer(doc, { kind = 'layer', id }, mode = 'alpha-asc') {
  const next = normalizeLayerTree(cloneDeep(doc));
  const compareObjs = (aId, bId) => {
    const a = next.objects[aId];
    const b = next.objects[bId];
    if (!a || !b) return 0;
    if (mode === 'alpha-asc') return a.name.localeCompare(b.name, 'pt-BR');
    if (mode === 'alpha-desc') return b.name.localeCompare(a.name, 'pt-BR');
    if (mode === 'type') return a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name);
    if (mode === 'position') return (a.transform.y - b.transform.y) || (a.transform.x - b.transform.x);
    return 0;
  };

  if (kind === 'object' && next.objects[id]?.kind === 'group') {
    next.objects[id].childIds.sort(compareObjs);
    return { nextDoc: next, label: 'Ordenar itens do grupo' };
  }
  const layer = next.layers.find((l) => l.id === id);
  if (layer) {
    layer.objectIds.sort(compareObjs);
    return { nextDoc: next, label: `Ordenar "${layer.name}"` };
  }
  return { nextDoc: doc };
}

export function batchRenameItems(doc, { objectIds = [], layerIds = [] }, { prefix = '', suffix = '', baseName = '', startNum = 1, deduplicate = false }) {
  const next = cloneDeep(doc);
  let counter = Number(startNum) || 1;
  const usedNames = new Set();

  const formatName = (oldName) => {
    let name = baseName ? `${baseName} ${String(counter++).padStart(2, '0')}` : `${prefix}${oldName}${suffix}`;
    if (deduplicate) {
      let candidate = name;
      let n = 2;
      while (usedNames.has(candidate)) {
        candidate = `${name} (${n++})`;
      }
      name = candidate;
    }
    usedNames.add(name);
    return name;
  };

  layerIds.forEach((lid) => {
    const l = next.layers.find((item) => item.id === lid);
    if (l) l.name = formatName(l.name);
  });
  objectIds.forEach((oid) => {
    const o = next.objects[oid];
    if (o) o.name = formatName(o.name);
  });

  return { nextDoc: next, label: 'Renomear em lote' };
}

export function detectLayerIssues(doc) {
  const emptyLayers = [];
  const emptyGroups = [];
  const unnamedItems = [];
  const redundantGroups = [];

  const rootArtLayers = new Map();
  (doc.layers || []).forEach((l) => {
    if (!l.parentLayerId) {
      rootArtLayers.set(l.artboardId, (rootArtLayers.get(l.artboardId) || 0) + 1);
    }
  });

  (doc.layers || []).forEach((l) => {
    const isOnlyRoot = !l.parentLayerId && (rootArtLayers.get(l.artboardId) || 0) <= 1;
    if (l.objectIds.length === 0 && (l.childLayerIds || []).length === 0 && !isOnlyRoot) {
      emptyLayers.push({ kind: 'layer', id: l.id, name: l.name });
    }
    if (!l.name || !l.name.trim() || /^(camada|layer)\s*$/i.test(l.name.trim())) {
      unnamedItems.push({ kind: 'layer', id: l.id, name: l.name || '(sem nome)' });
    }
  });

  Object.values(doc.objects || {}).forEach((o) => {
    if (o.kind === 'group') {
      if (o.childIds.length === 0) emptyGroups.push({ kind: 'object', id: o.id, name: o.name });
      else if (o.childIds.length === 1 && !o.hasClipMask && !o.hasOpacityMask) {
        redundantGroups.push({ kind: 'object', id: o.id, name: o.name });
      }
    }
    if (!o.name || !o.name.trim()) {
      unnamedItems.push({ kind: 'object', id: o.id, name: '(sem nome)' });
    }
  });

  return {
    emptyLayers,
    emptyGroups,
    unnamedItems,
    redundantGroups,
    totalCount: emptyLayers.length + emptyGroups.length + unnamedItems.length + redundantGroups.length,
  };
}

export function cleanupLayerIssues(doc) {
  const issues = detectLayerIssues(doc);
  let working = normalizeLayerTree(cloneDeep(doc));

  // Delete empty groups
  issues.emptyGroups.forEach((item) => {
    const g = working.objects[item.id];
    if (!g) return;
    if (g.parentId && working.objects[g.parentId]) {
      working.objects[g.parentId].childIds = working.objects[g.parentId].childIds.filter((c) => c !== g.id);
    }
    working.layers.forEach((l) => { l.objectIds = l.objectIds.filter((oid) => oid !== g.id); });
    delete working.objects[g.id];
  });

  // Unwrap redundant 1-child groups
  const redundantIds = issues.redundantGroups.map((r) => r.id);
  if (redundantIds.length > 0) {
    working = ungroupObjects(working, redundantIds).nextDoc;
  }

  // Remove empty layers
  issues.emptyLayers.forEach((item) => {
    const res = deleteLayerSafe(working, item.id, 'delete-all');
    if (!res.error) working = res.nextDoc;
  });

  return { nextDoc: normalizeLayerTree(working), label: 'Limpar camadas e grupos vazios' };
}

/**
 * Layers Panel Multi-Selection & Safe Deletion Helpers
 */
export function toggleIdInSelection(selectedIds, targetId) {
  if (!targetId) return Array.isArray(selectedIds) ? [...selectedIds] : [];
  const current = Array.isArray(selectedIds) ? selectedIds : [];
  if (current.includes(targetId)) {
    return current.filter((id) => id !== targetId);
  }
  return [...current, targetId];
}

export function computeRangeSelectionIds(orderedIds, anchorId, targetId, existingIds = [], additive = false) {
  const list = Array.isArray(orderedIds) ? orderedIds : [];
  const targetIdx = list.indexOf(targetId);
  if (targetIdx < 0) {
    return additive ? Array.from(new Set([...(existingIds || []), targetId].filter(Boolean))) : (targetId ? [targetId] : []);
  }
  const anchorIdx = anchorId ? list.indexOf(anchorId) : -1;
  if (anchorIdx < 0) {
    return additive ? Array.from(new Set([...(existingIds || []), targetId])) : [targetId];
  }
  const start = Math.min(anchorIdx, targetIdx);
  const end = Math.max(anchorIdx, targetIdx);
  const slice = list.slice(start, end + 1);
  if (!additive) return slice;
  return Array.from(new Set([...(existingIds || []), ...slice]));
}

export function collectSelectAllLayerPanelIds(doc, visibleObjectIds = null, hasFilter = false) {
  if (!doc) return [];
  if (hasFilter && Array.isArray(visibleObjectIds)) {
    const unique = Array.from(new Set(visibleObjectIds)).filter((id) => Boolean(doc.objects?.[id]));
    const idSet = new Set(unique);
    return unique.filter((id) => {
      let pid = doc.objects[id]?.parentId;
      const seen = new Set([id]);
      while (pid && !seen.has(pid)) {
        if (idSet.has(pid)) return false;
        seen.add(pid);
        pid = doc.objects[pid]?.parentId;
      }
      return true;
    });
  }
  const aid = doc.activeArtboardId;
  const activeLayerIds = new Set(
    (doc.layers || [])
      .filter((l) => l.scope === 'global' || l.artboardId === aid)
      .map((l) => l.id)
  );
  const out = [];
  const seen = new Set();
  for (const l of doc.layers || []) {
    if (!activeLayerIds.has(l.id)) continue;
    for (const oid of l.objectIds || []) {
      const o = doc.objects?.[oid];
      if (o && o.parentId === null && !seen.has(oid)) {
        seen.add(oid);
        out.push(oid);
      }
    }
  }
  return out;
}

export function hasSelectedDescendant(doc, containerKind, containerId, selectedIdSet) {
  if (!doc || !selectedIdSet || selectedIdSet.size === 0) return false;
  if (containerKind === 'layer') {
    const objIds = getLayerTreeObjectIds(doc, containerId, true);
    return objIds.some((oid) => selectedIdSet.has(oid));
  }
  const obj = doc.objects?.[containerId];
  if (!obj || obj.kind !== 'group') return false;
  const desc = getCollectDescendants(doc, containerId);
  return desc.some((did) => did !== containerId && selectedIdSet.has(did));
}

export function deleteObjectsByIds(doc, objectIds) {
  if (!doc || !Array.isArray(objectIds) || objectIds.length === 0) return doc;
  const next = cloneDeep(doc);
  const removedIds = new Set();
  const removeTree = (id) => {
    const obj = next.objects[id];
    if (!obj) return;
    if (obj.parentId && next.objects[obj.parentId]?.kind === 'group') {
      next.objects[obj.parentId].childIds = next.objects[obj.parentId].childIds.filter((cid) => cid !== id);
    }
    getCollectDescendants(next, id).forEach((did) => {
      removedIds.add(did);
      delete next.objects[did];
    });
    next.layers.forEach((l) => {
      l.objectIds = l.objectIds.filter((oid) => oid !== id);
    });
  };

  objectIds.forEach(removeTree);

  if (removedIds.size > 0) {
    const orphanLights = Object.values(next.objects || [])
      .filter((o) => o?.kind === 'light' && o.light?.hostObjectId && removedIds.has(o.light.hostObjectId))
      .map((o) => o.id);
    orphanLights.forEach(removeTree);
  }
  return normalizeLayerTree(next);
}

