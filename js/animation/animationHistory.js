/**
 * Undo/Redo history stack and artboard-scoped layer reordering helpers
 * for the Illustra Studio Object Animator.
 * Recycles reorderStackItem and moveNodeInHierarchy from js/layers/layerEngine.js.
 */

import { cloneDeep } from '../core/objectManager.js';
import { getLayerMap, moveNodeInHierarchy, reorderStackItem } from '../layers/layerEngine.js';
import { getArtboardObjects } from '../document/artboardEngine.js';

/**
 * Creates a bounded Undo/Redo stack that snapshots working document state
 * (covering both animation keyframes/settings and layer z-order edits).
 */
export function createAnimationHistory({ maxSteps = 80 } = {}) {
  let past = [];
  let future = [];
  let activeCoalesceKey = null;

  function pushSnapshot(doc, label = 'Editar', { coalesceKey = null } = {}) {
    if (!doc) return;
    if (coalesceKey && activeCoalesceKey === coalesceKey && past.length > 0) {
      return;
    }
    activeCoalesceKey = coalesceKey || null;
    past.push({ snapshot: cloneDeep(doc), label });
    if (past.length > maxSteps) {
      past.shift();
    }
    future = [];
  }

  function resetCoalesce() {
    activeCoalesceKey = null;
  }

  function undo(currentDoc) {
    if (past.length === 0) return null;
    activeCoalesceKey = null;
    const entry = past.pop();
    future.push({ snapshot: cloneDeep(currentDoc), label: entry.label });
    return { doc: cloneDeep(entry.snapshot), label: entry.label };
  }

  function redo(currentDoc) {
    if (future.length === 0) return null;
    activeCoalesceKey = null;
    const entry = future.pop();
    past.push({ snapshot: cloneDeep(currentDoc), label: entry.label });
    return { doc: cloneDeep(entry.snapshot), label: entry.label };
  }

  function getState() {
    return {
      canUndo: past.length > 0,
      canRedo: future.length > 0,
      undoCount: past.length,
      redoCount: future.length,
      undoLabel: past.length > 0 ? past[past.length - 1].label : '',
      redoLabel: future.length > 0 ? future[future.length - 1].label : '',
    };
  }

  function clear() {
    past = [];
    future = [];
    activeCoalesceKey = null;
  }

  return {
    pushSnapshot,
    resetCoalesce,
    undo,
    redo,
    getState,
    clear,
  };
}

/**
 * Returns root object IDs for an artboard in exact painter's order (back -> front),
 * traversing doc.layers hierarchically.
 */
export function getArtboardPainterOrderRootIds(doc, artboardId, { includeHidden = true } = {}) {
  const artIds = new Set(getArtboardObjects(doc, artboardId).map((o) => o.id));
  const layerMap = getLayerMap(doc);
  const seen = new Set();
  const ordered = [];

  const visitLayer = (layer) => {
    if (!layer) return;
    if (!includeHidden && layer.visible === false) return;
    (layer.objectIds || []).forEach((oid) => {
      const obj = doc.objects?.[oid];
      if (!obj || obj.parentId || !artIds.has(oid) || seen.has(oid)) return;
      seen.add(oid);
      ordered.push(oid);
    });
    (layer.childLayerIds || []).forEach((cid) => visitLayer(layerMap.get(cid)));
  };

  (doc?.layers || []).filter((l) => !l.parentLayerId).forEach(visitLayer);

  // Fallback for any root object on the artboard missing from layer.objectIds
  artIds.forEach((oid) => {
    const obj = doc.objects?.[oid];
    if (!obj || obj.parentId || seen.has(oid)) return;
    seen.add(oid);
    ordered.push(oid);
  });

  return ordered;
}

/**
 * Moves a root object up/down/top/bottom in the artboard's visual stacking order.
 * Seamlessly crosses layer boundaries when the object hits the edge of its current layer.
 * action: 'up' (closer to front) | 'down' (closer to back) | 'top' | 'bottom'
 */
export function moveArtboardObjectOrder(doc, artboardId, objectId, action) {
  if (!doc || !objectId || !doc.objects?.[objectId]) {
    return { nextDoc: doc, moved: false };
  }

  const beforeOrder = getArtboardPainterOrderRootIds(doc, artboardId, { includeHidden: true });
  const idx = beforeOrder.indexOf(objectId);
  if (idx < 0 || beforeOrder.length <= 1) {
    return { nextDoc: doc, moved: false };
  }

  let targetIdx = idx;
  if (action === 'up') targetIdx = Math.min(beforeOrder.length - 1, idx + 1);
  else if (action === 'down') targetIdx = Math.max(0, idx - 1);
  else if (action === 'top') targetIdx = beforeOrder.length - 1;
  else if (action === 'bottom') targetIdx = 0;

  if (targetIdx === idx) {
    return { nextDoc: doc, moved: false };
  }

  const obj = doc.objects[objectId];
  // First try fast intra-layer reorder using the main editor's engine
  if (!obj.parentId) {
    const targetId = beforeOrder[targetIdx];
    const targetObj = doc.objects[targetId];
    if (targetObj && targetObj.layerId === obj.layerId) {
      const res = reorderStackItem(doc, { kind: 'object', id: objectId }, action);
      const afterOrder = getArtboardPainterOrderRootIds(res.nextDoc, artboardId, { includeHidden: true });
      if (afterOrder.indexOf(objectId) !== idx) {
        return { nextDoc: res.nextDoc, moved: true, label: res.label || 'Organizar camadas' };
      }
    }

    // Cross-layer move using moveNodeInHierarchy ('before' = above visually, 'after' = below visually)
    const position = targetIdx > idx ? 'before' : 'after';
    const res = moveNodeInHierarchy(
      doc,
      { kind: 'object', id: objectId },
      { kind: 'object', id: targetId, position }
    );
    if (!res.error) {
      const afterOrder = getArtboardPainterOrderRootIds(res.nextDoc, artboardId, { includeHidden: true });
      if (afterOrder.indexOf(objectId) !== idx) {
        return { nextDoc: res.nextDoc, moved: true, label: res.label || 'Organizar camadas' };
      }
    }
  } else {
    // Nested child inside a group: reorder within its parent group
    const res = reorderStackItem(doc, { kind: 'object', id: objectId }, action);
    return { nextDoc: res.nextDoc, moved: res.nextDoc !== doc, label: res.label || 'Organizar camadas' };
  }

  return { nextDoc: doc, moved: false };
}
