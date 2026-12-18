import { createId } from '../core/id.js';
import { cloneDeep, createSymbolFromSelection, getCollectDescendants } from '../core/objectManager.js';
import { normalizeLayerTree } from '../layers/layerEngine.js';
import { buildSvgObjectNode } from '../renderer/svgObjectNode.js';

export function countSymbolInstances(doc, symbolId) {
  let count = 0;
  for (const obj of Object.values(doc?.objects || {})) {
    if (obj?.kind === 'symbolInstance' && obj.symbolId === symbolId) count++;
  }
  return count;
}

export function insertSymbolInstance(doc, symbolId, x = null, y = null) {
  const sym = doc?.symbols?.[symbolId];
  if (!sym) return { nextDoc: doc, instanceId: null };

  const next = cloneDeep(doc);
  const art = next.artboards.find((a) => a.id === next.activeArtboardId) ?? next.artboards[0];
  const layer = next.layers.find((l) => l.id === next.activeLayerId) ?? next.layers[0];
  if (!art || !layer) return { nextDoc: doc, instanceId: null };

  const w = Math.max(10, sym.width || 100);
  const h = Math.max(10, sym.height || 100);
  const posX = x !== null ? x : art.x + art.width / 2 - w / 2;
  const posY = y !== null ? y : art.y + art.height / 2 - h / 2;

  const instanceId = createId('obj');
  next.objects[instanceId] = {
    id: instanceId,
    name: sym.name || 'Símbolo',
    kind: 'symbolInstance',
    symbolId,
    artboardId: art.id,
    layerId: layer.id,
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
    transform: {
      x: posX,
      y: posY,
      width: w,
      height: h,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      flipX: false,
      flipY: false,
      pivotX: 0.5,
      pivotY: 0.5,
    },
    fill: { type: 'none', color: '#8B5CF6', opacity: 1 },
    stroke: { color: '#000000', width: 0, opacity: 1 },
    effects: [],
  };

  layer.objectIds.push(instanceId);
  return { nextDoc: normalizeLayerTree(next), instanceId, label: `Inserir símbolo "${sym.name}"` };
}

function cloneSubtreeIntoDoc(symObjects, sourceId, targetObjects, newParentId, artboardId, layerId, sx, sy, offsetX, offsetY, isRoot) {
  const src = symObjects[sourceId];
  if (!src) return null;
  const newId = createId('obj');
  const cloned = cloneDeep(src);
  cloned.id = newId;
  cloned.parentId = newParentId;
  cloned.artboardId = artboardId;
  cloned.layerId = layerId;

  if (isRoot) {
    cloned.transform.x = (cloned.transform.x || 0) * sx + offsetX;
    cloned.transform.y = (cloned.transform.y || 0) * sy + offsetY;
  } else {
    cloned.transform.x = (cloned.transform.x || 0) * sx;
    cloned.transform.y = (cloned.transform.y || 0) * sy;
  }
  cloned.transform.width = Math.max(2, (cloned.transform.width || 10) * sx);
  cloned.transform.height = Math.max(2, (cloned.transform.height || 10) * sy);

  if (cloned.kind === 'path' && Array.isArray(cloned.anchors)) {
    const scaleAnchors = (anchors) =>
      anchors.map((a) => ({
        ...a,
        id: createId('vtx'),
        x: a.x * sx,
        y: a.y * sy,
        inHandle: a.inHandle ? { x: a.inHandle.x * sx, y: a.inHandle.y * sy } : null,
        outHandle: a.outHandle ? { x: a.outHandle.x * sx, y: a.outHandle.y * sy } : null,
      }));
    cloned.anchors = scaleAnchors(cloned.anchors);
    if (Array.isArray(cloned.subpaths)) {
      cloned.subpaths = cloned.subpaths.map((sp) => ({
        ...sp,
        id: createId('sub'),
        anchors: scaleAnchors(sp.anchors || []),
      }));
    }
  }

  if (cloned.kind === 'group' && Array.isArray(src.childIds)) {
    cloned.childIds = src.childIds
      .map((cid) => cloneSubtreeIntoDoc(symObjects, cid, targetObjects, newId, artboardId, layerId, sx, sy, 0, 0, false))
      .filter(Boolean);
  }

  targetObjects[newId] = cloned;
  return newId;
}

export function unlinkSymbolInstance(doc, instanceId) {
  const inst = doc?.objects?.[instanceId];
  if (!inst || inst.kind !== 'symbolInstance') return { nextDoc: doc, createdIds: [] };
  const sym = doc.symbols?.[inst.symbolId];
  if (!sym) return { nextDoc: doc, createdIds: [] };

  const next = cloneDeep(doc);
  const liveInst = next.objects[instanceId];
  const sx = (liveInst.transform.width || sym.width || 100) / Math.max(1, sym.width || 100);
  const sy = (liveInst.transform.height || sym.height || 100) / Math.max(1, sym.height || 100);

  const createdRootIds = [];
  for (const rid of sym.rootIds || []) {
    const newId = cloneSubtreeIntoDoc(
      sym.objects || {},
      rid,
      next.objects,
      null,
      liveInst.artboardId,
      liveInst.layerId,
      sx,
      sy,
      0,
      0,
      true
    );
    if (newId) createdRootIds.push(newId);
  }

  let outputIds = [];
  if (createdRootIds.length === 1 && !liveInst.transform.rotation && (liveInst.opacity ?? 1) >= 0.999) {
    const single = next.objects[createdRootIds[0]];
    single.transform.x += liveInst.transform.x || 0;
    single.transform.y += liveInst.transform.y || 0;
    single.parentId = liveInst.parentId ?? null;
    outputIds = [single.id];
  } else {
    const groupId = createId('obj');
    createdRootIds.forEach((cid) => {
      if (next.objects[cid]) next.objects[cid].parentId = groupId;
    });
    next.objects[groupId] = {
      id: groupId,
      name: `${liveInst.name || sym.name} (Desvinculado)`,
      kind: 'group',
      childIds: createdRootIds,
      expanded: true,
      artboardId: liveInst.artboardId,
      layerId: liveInst.layerId,
      parentId: liveInst.parentId ?? null,
      visible: liveInst.visible !== false,
      locked: Boolean(liveInst.locked),
      opacity: liveInst.opacity ?? 1,
      blendMode: liveInst.blendMode || 'normal',
      printable: liveInst.printable !== false,
      exportable: liveInst.exportable !== false,
      transform: cloneDeep(liveInst.transform),
      fill: { type: 'none', color: '#000000', opacity: 1 },
      stroke: { color: '#000000', width: 0, opacity: 1 },
      effects: cloneDeep(liveInst.effects || []),
    };
    outputIds = [groupId];
  }

  // Replace instanceId in parent/layer list at exact stacking position
  if (liveInst.parentId && next.objects[liveInst.parentId]?.kind === 'group') {
    const parent = next.objects[liveInst.parentId];
    const idx = parent.childIds.indexOf(instanceId);
    if (idx >= 0) parent.childIds.splice(idx, 1, ...outputIds);
    else parent.childIds.push(...outputIds);
  } else {
    const layer = next.layers.find((l) => l.id === liveInst.layerId);
    if (layer) {
      const idx = layer.objectIds.indexOf(instanceId);
      if (idx >= 0) layer.objectIds.splice(idx, 1, ...outputIds);
      else layer.objectIds.push(...outputIds);
    }
  }

  delete next.objects[instanceId];

  return {
    nextDoc: normalizeLayerTree(next),
    createdIds: outputIds,
    label: `Desvincular instância "${sym.name}"`,
  };
}

export function duplicateSymbolMaster(doc, symbolId) {
  const src = doc?.symbols?.[symbolId];
  if (!src) return { nextDoc: doc, symbolId: null };
  const next = cloneDeep(doc);
  const newSymId = createId('sym');
  const cloned = cloneDeep(src);
  cloned.id = newSymId;
  cloned.name = `${src.name || 'Símbolo'} (Cópia)`;
  next.symbols[newSymId] = cloned;
  return { nextDoc: next, symbolId: newSymId, label: `Duplicar símbolo "${src.name}"` };
}

export function deleteSymbolMaster(doc, symbolId, { unlinkInstances = true } = {}) {
  const sym = doc?.symbols?.[symbolId];
  if (!sym) return { nextDoc: doc };
  let working = cloneDeep(doc);
  const instIds = Object.values(working.objects || {})
    .filter((o) => o?.kind === 'symbolInstance' && o.symbolId === symbolId)
    .map((o) => o.id);

  if (unlinkInstances) {
    for (const iid of instIds) {
      working = unlinkSymbolInstance(working, iid).nextDoc;
    }
  } else {
    for (const iid of instIds) {
      getCollectDescendants(working, iid).forEach((did) => delete working.objects[did]);
      working.layers.forEach((l) => {
        l.objectIds = l.objectIds.filter((id) => id !== iid);
      });
    }
  }
  delete working.symbols[symbolId];
  return { nextDoc: normalizeLayerTree(working), label: `Excluir símbolo "${sym.name}"` };
}

export function updateSymbolMaster(doc, symbolId, mutatorFn) {
  const sym = doc?.symbols?.[symbolId];
  if (!sym) return { nextDoc: doc };
  const next = cloneDeep(doc);
  const nextSym = next.symbols[symbolId];
  mutatorFn(nextSym, next);
  nextSym.width = Math.max(4, Number(nextSym.width) || 100);
  nextSym.height = Math.max(4, Number(nextSym.height) || 100);
  return { nextDoc: next, label: `Editar símbolo "${nextSym.name}"` };
}

export function createSymbolMasterFromSelection(doc, selectedIds, name = 'Novo Símbolo') {
  const res = createSymbolFromSelection(doc, selectedIds, name);
  if (!res) return { nextDoc: doc, symbolId: null, instanceId: null };
  return { ...res, label: `Criar símbolo "${name}"` };
}

export function renderSymbolThumbnailSvg(sym, doc, size = 56) {
  if (!sym || typeof document === 'undefined') return '';
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const w = Math.max(10, sym.width || 100);
  const h = Math.max(10, sym.height || 100);
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  svg.setAttribute('preserveAspectRatio', sym.preserveAspectRatio || 'xMidYMid meet');
  const symDoc = { ...(doc || {}), objects: sym.objects || {} };
  for (const rid of sym.rootIds || []) {
    const child = sym.objects?.[rid];
    if (!child) continue;
    const node = buildSvgObjectNode(child, symDoc, {}, { lowComplexity: true });
    if (node) svg.appendChild(node);
  }
  return svg.outerHTML;
}
