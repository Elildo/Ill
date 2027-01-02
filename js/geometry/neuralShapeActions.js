import { createId } from '../core/id.js';
import { cloneDeep, createLayerObject } from '../core/objectManager.js';
import { captureGraphicStyle, applyGraphicStyleToObject } from '../style/graphicStylesEngine.js';
import { groupObjects, deleteObjectsByIds, normalizeLayerTree } from '../layers/layerEngine.js';
import { executePathfinderOperation } from './pathfinderEngine.js';
import { exportArtboardToSvg } from '../export/svgExporter.js';
import { exportArtboardToPngBlob } from '../export/pngExporter.js';
import { createZipBlob, sanitizeDownloadFilename, triggerDownload } from '../export/zipExporter.js';

function getObjCenter(obj) {
  const tr = obj?.transform || {};
  const x = Number(tr.x) || 0;
  const y = Number(tr.y) || 0;
  const w = Number(tr.width) || 0;
  const h = Number(tr.height) || 0;
  return { cx: x + w * 0.5, cy: y + h * 0.5, x, y, width: w, height: h };
}

function scalePathAnchorsInPlace(obj, sx, sy) {
  if (!obj || obj.kind !== 'path') return;
  const scaleList = (anchors) => {
    if (!Array.isArray(anchors)) return anchors;
    return anchors.map((a) => ({
      ...a,
      x: (Number(a.x) || 0) * sx,
      y: (Number(a.y) || 0) * sy,
      inHandle: a.inHandle
        ? { x: (Number(a.inHandle.x) || 0) * sx, y: (Number(a.inHandle.y) || 0) * sy }
        : null,
      outHandle: a.outHandle
        ? { x: (Number(a.outHandle.x) || 0) * sx, y: (Number(a.outHandle.y) || 0) * sy }
        : null,
    }));
  };
  if (Array.isArray(obj.anchors)) obj.anchors = scaleList(obj.anchors);
  if (Array.isArray(obj.subpaths)) {
    obj.subpaths = obj.subpaths.map((sp) => ({
      ...sp,
      anchors: scaleList(sp.anchors),
    }));
  }
}

function assignFreshPathIds(obj) {
  if (!obj || obj.kind !== 'path') return;
  const remap = (anchors) =>
    Array.isArray(anchors) ? anchors.map((a) => ({ ...a, id: createId('vtx') })) : anchors;
  if (Array.isArray(obj.anchors)) obj.anchors = remap(obj.anchors);
  if (Array.isArray(obj.subpaths)) {
    obj.subpaths = obj.subpaths.map((sp) => ({
      ...sp,
      id: createId('sub'),
      anchors: remap(sp.anchors),
    }));
  }
}

function assignFreshEffectIds(obj) {
  if (Array.isArray(obj?.effects)) {
    obj.effects = obj.effects.map((eff) => ({ ...cloneDeep(eff), id: createId('eff') }));
  }
}

function resizeObjectAnchoredCenter(obj, targetW, targetH) {
  if (!obj?.transform) return;
  const tr = obj.transform;
  const oldW = Math.max(1e-4, Number(tr.width) || 1);
  const oldH = Math.max(1e-4, Number(tr.height) || 1);
  const newW = Math.max(2, Number(targetW) || oldW);
  const newH = Math.max(2, Number(targetH) || oldH);
  const cx = (Number(tr.x) || 0) + oldW * 0.5;
  const cy = (Number(tr.y) || 0) + oldH * 0.5;
  const sx = newW / oldW;
  const sy = newH / oldH;

  tr.width = newW;
  tr.height = newH;
  tr.x = cx - newW * 0.5;
  tr.y = cy - newH * 0.5;

  if (obj.kind === 'path') {
    scalePathAnchorsInPlace(obj, sx, sy);
  } else if (obj.kind === 'shape' && (obj.shapeKind === 'rect' || obj.shapeKind === 'roundedRect')) {
    const scaleAvg = (sx + sy) * 0.5;
    if (typeof obj.rx === 'number') obj.rx = Math.max(0, Math.min(newW * 0.5, obj.rx * scaleAvg));
    if (typeof obj.ry === 'number') obj.ry = Math.max(0, Math.min(newH * 0.5, obj.ry * scaleAvg));
    if (typeof obj.cornerRadius === 'number') {
      obj.cornerRadius = Math.max(0, Math.min(Math.min(newW, newH) * 0.5, obj.cornerRadius * scaleAvg));
    }
  } else if (obj.kind === 'shape' && obj.shapeKind === 'line') {
    if (typeof obj.x1 === 'number') obj.x1 *= sx;
    if (typeof obj.x2 === 'number') obj.x2 *= sx;
    if (typeof obj.y1 === 'number') obj.y1 *= sy;
    if (typeof obj.y2 === 'number') obj.y2 *= sy;
  }
}

function replaceObjectSlot(nextDoc, oldId, newId) {
  const oldObj = nextDoc.objects[oldId];
  if (!oldObj) return;
  if (oldObj.parentId && nextDoc.objects[oldObj.parentId]?.kind === 'group') {
    const parent = nextDoc.objects[oldObj.parentId];
    if (Array.isArray(parent.childIds)) {
      const idx = parent.childIds.indexOf(oldId);
      if (idx !== -1) parent.childIds.splice(idx, 1, newId);
      else parent.childIds.push(newId);
    }
  } else {
    let placed = false;
    nextDoc.layers.forEach((l) => {
      const idx = (l.objectIds || []).indexOf(oldId);
      if (idx !== -1) {
        l.objectIds.splice(idx, 1, newId);
        placed = true;
      }
    });
    if (!placed) {
      const targetLayer =
        nextDoc.layers.find((l) => l.id === oldObj.layerId) ||
        nextDoc.layers.find((l) => l.artboardId === oldObj.artboardId) ||
        nextDoc.layers[0];
      if (targetLayer) targetLayer.objectIds.push(newId);
    }
  }
}

function resolveValidUniqueIds(doc, ids) {
  return Array.from(new Set(ids || [])).filter((id) => Boolean(doc?.objects?.[id]));
}

function copyCornerProps(src, dest) {
  if (src?.kind !== 'shape' || dest?.kind !== 'shape') return;
  if (typeof src.rx === 'number') dest.rx = src.rx;
  if (typeof src.ry === 'number') dest.ry = src.ry;
  if (typeof src.cornerRadius === 'number') dest.cornerRadius = src.cornerRadius;
}

// ============================================================================
// 1. Aparência e Estilo em lote
// ============================================================================

export function copyStyleFromReference(doc, refId, targetIds) {
  const ref = doc?.objects?.[refId];
  if (!ref) return { ok: false, message: 'Forma de referência não encontrada.' };
  const style = captureGraphicStyle(ref, ref.name || 'Estilo');
  const ids = resolveValidUniqueIds(doc, targetIds).filter((id) => id !== refId);
  if (!ids.length) return { ok: false, message: 'Nenhuma forma semelhante para receber o estilo.' };

  const next = cloneDeep(doc);
  let count = 0;
  ids.forEach((id) => {
    const obj = next.objects[id];
    if (!obj) return;
    const styled = applyGraphicStyleToObject(obj, style);
    copyCornerProps(ref, styled);
    next.objects[id] = styled;
    count++;
  });
  return {
    ok: count > 0,
    nextDoc: next,
    selectedIds: [refId, ...ids],
    count,
    label: 'Copiar estilo da referência',
    message: `Estilo aplicado em ${count} forma${count !== 1 ? 's' : ''}.`,
  };
}

export function applyQuickBatchStyle(doc, targetIds, { fillColor = null, strokeColor = null, strokeWidth = null } = {}) {
  const ids = resolveValidUniqueIds(doc, targetIds);
  if (!ids.length) return { ok: false, message: 'Nenhuma forma selecionada.' };

  const next = cloneDeep(doc);
  let count = 0;
  ids.forEach((id) => {
    const obj = next.objects[id];
    if (!obj) return;
    if (fillColor) {
      if (fillColor === 'none') {
        obj.fill = { ...(obj.fill || {}), type: 'none', opacity: obj.fill?.opacity ?? 1 };
      } else {
        obj.fill = {
          ...(obj.fill || {}),
          type: 'solid',
          color: fillColor,
          opacity: typeof obj.fill?.opacity === 'number' ? obj.fill.opacity : 1,
        };
      }
    }
    if (strokeColor) {
      if (strokeColor === 'none') {
        obj.stroke = { ...(obj.stroke || {}), width: 0, opacity: obj.stroke?.opacity ?? 1 };
      } else {
        obj.stroke = {
          ...(obj.stroke || {}),
          color: strokeColor,
          width: Math.max(1, Number(obj.stroke?.width) || 2),
          opacity: typeof obj.stroke?.opacity === 'number' ? obj.stroke.opacity : 1,
        };
      }
    }
    if (strokeWidth !== null && Number.isFinite(Number(strokeWidth))) {
      const w = Math.max(0, Number(strokeWidth));
      obj.stroke = {
        ...(obj.stroke || { color: '#000000', opacity: 1 }),
        width: w,
      };
    }
    count++;
  });

  return {
    ok: count > 0,
    nextDoc: next,
    selectedIds: ids,
    count,
    label: 'Unificar aparência das formas',
    message: `Aparência atualizada em ${count} forma${count !== 1 ? 's' : ''}.`,
  };
}

// ============================================================================
// 2. Substituição e Padronização
// ============================================================================

export function replaceWithReference(doc, refId, matchIds, { preserveSize = false, preserveRotation = true } = {}) {
  const ref = doc?.objects?.[refId];
  if (!ref || ref.kind === 'group') {
    return { ok: false, message: 'Forma de referência inválida para substituição.' };
  }
  const targets = resolveValidUniqueIds(doc, matchIds).filter((id) => id !== refId);
  if (!targets.length) return { ok: false, message: 'Nenhuma correspondência para substituir.' };

  const next = cloneDeep(doc);
  const newIds = [];
  targets.forEach((oldId) => {
    const oldObj = next.objects[oldId];
    if (!oldObj) return;
    const oldInfo = getObjCenter(oldObj);
    const cloned = cloneDeep(ref);
    const newId = createId('obj');
    cloned.id = newId;
    cloned.name = oldObj.name || ref.name || 'Forma';
    cloned.artboardId = oldObj.artboardId;
    cloned.layerId = oldObj.layerId;
    cloned.parentId = oldObj.parentId || null;

    assignFreshPathIds(cloned);
    assignFreshEffectIds(cloned);

    const targetW = preserveSize ? oldInfo.width : Math.max(2, Number(ref.transform?.width) || oldInfo.width);
    const targetH = preserveSize ? oldInfo.height : Math.max(2, Number(ref.transform?.height) || oldInfo.height);
    if (preserveSize) {
      resizeObjectAnchoredCenter(cloned, targetW, targetH);
    }
    cloned.transform.x = oldInfo.cx - (cloned.transform.width || 0) * 0.5;
    cloned.transform.y = oldInfo.cy - (cloned.transform.height || 0) * 0.5;
    if (preserveRotation) {
      cloned.transform.rotation = Number(oldObj.transform?.rotation) || 0;
    }

    next.objects[newId] = cloned;
    replaceObjectSlot(next, oldId, newId);
    delete next.objects[oldId];
    newIds.push(newId);
  });

  return {
    ok: newIds.length > 0,
    nextDoc: normalizeLayerTree(next),
    selectedIds: [refId, ...newIds],
    count: newIds.length,
    label: 'Substituir pela referência',
    message: `${newIds.length} forma${newIds.length !== 1 ? 's' : ''} substituída${newIds.length !== 1 ? 's' : ''} pela referência.`,
  };
}

export function convertSimilarToSymbol(doc, refId, matchIds, symbolName = 'Forma Símbolo') {
  const ref = doc?.objects?.[refId];
  if (!ref || ref.kind === 'group') {
    return { ok: false, message: 'Selecione uma forma vetorial válida para criar o símbolo.' };
  }

  const next = cloneDeep(doc);
  if (!next.symbols || typeof next.symbols !== 'object') next.symbols = {};

  const cleanName = String(symbolName || ref.name || 'Forma Símbolo').trim().slice(0, 48) || 'Forma Símbolo';
  const refW = Math.max(4, Number(ref.transform?.width) || 64);
  const refH = Math.max(4, Number(ref.transform?.height) || 64);

  const symObj = cloneDeep(ref);
  symObj.id = createId('obj');
  symObj.parentId = null;
  symObj.transform = {
    ...symObj.transform,
    x: 0,
    y: 0,
    width: refW,
    height: refH,
    rotation: 0,
  };
  assignFreshPathIds(symObj);
  assignFreshEffectIds(symObj);

  const symbolId = createId('sym');
  next.symbols[symbolId] = {
    id: symbolId,
    name: cleanName,
    objects: { [symObj.id]: symObj },
    rootIds: [symObj.id],
    width: refW,
    height: refH,
  };

  const allTargetIds = resolveValidUniqueIds(doc, [refId, ...(matchIds || [])]);
  const instanceIds = [];

  allTargetIds.forEach((oldId) => {
    const oldObj = next.objects[oldId];
    if (!oldObj) return;
    const info = getObjCenter(oldObj);
    const w = Math.max(4, info.width);
    const h = Math.max(4, info.height);
    const instId = createId('obj');
    next.objects[instId] = {
      id: instId,
      name: cleanName,
      kind: 'symbolInstance',
      symbolId,
      artboardId: oldObj.artboardId,
      layerId: oldObj.layerId,
      parentId: oldObj.parentId || null,
      visible: oldObj.visible !== false,
      locked: Boolean(oldObj.locked),
      lockPosition: false,
      lockTransform: false,
      lockAppearance: false,
      lockContent: false,
      lockCanvasSelect: false,
      opacity: typeof oldObj.opacity === 'number' ? oldObj.opacity : 1,
      blendMode: oldObj.blendMode || 'normal',
      printable: true,
      exportable: true,
      transform: {
        x: info.cx - w * 0.5,
        y: info.cy - h * 0.5,
        width: w,
        height: h,
        rotation: Number(oldObj.transform?.rotation) || 0,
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
    replaceObjectSlot(next, oldId, instId);
    delete next.objects[oldId];
    instanceIds.push(instId);
  });

  return {
    ok: instanceIds.length > 0,
    nextDoc: normalizeLayerTree(next),
    symbolId,
    selectedIds: instanceIds,
    count: instanceIds.length,
    label: `Converter em símbolo "${cleanName}"`,
    message: `Símbolo "${cleanName}" criado com ${instanceIds.length} instância${instanceIds.length !== 1 ? 's' : ''}.`,
  };
}

export function normalizeSizeToReference(doc, refId, matchIds, mode = 'both') {
  const ref = doc?.objects?.[refId];
  if (!ref?.transform) return { ok: false, message: 'Forma de referência não encontrada.' };
  const refW = Math.max(2, Number(ref.transform.width) || 2);
  const refH = Math.max(2, Number(ref.transform.height) || 2);
  const refMax = Math.max(refW, refH);
  const targets = resolveValidUniqueIds(doc, matchIds).filter((id) => id !== refId);
  if (!targets.length) return { ok: false, message: 'Nenhuma correspondência para redimensionar.' };

  const next = cloneDeep(doc);
  let count = 0;
  targets.forEach((id) => {
    const obj = next.objects[id];
    if (!obj?.transform) return;
    const oldW = Math.max(2, Number(obj.transform.width) || 2);
    const oldH = Math.max(2, Number(obj.transform.height) || 2);
    let targetW = oldW;
    let targetH = oldH;
    if (mode === 'width') {
      targetW = refW;
    } else if (mode === 'height') {
      targetH = refH;
    } else if (mode === 'proportional') {
      const s = refMax / Math.max(oldW, oldH);
      targetW = oldW * s;
      targetH = oldH * s;
    } else {
      targetW = refW;
      targetH = refH;
    }
    resizeObjectAnchoredCenter(obj, targetW, targetH);
    count++;
  });

  return {
    ok: count > 0,
    nextDoc: next,
    selectedIds: [refId, ...targets],
    count,
    label: 'Normalizar tamanho',
    message: `Tamanho normalizado em ${count} forma${count !== 1 ? 's' : ''}.`,
  };
}

// ============================================================================
// 3. Organização (Camadas, Grupos, Renomear, Visibilidade, Bloqueio)
// ============================================================================

export function groupSimilarShapes(doc, ids, groupName = 'Formas Semelhantes') {
  const valid = resolveValidUniqueIds(doc, ids);
  if (valid.length < 1) return { ok: false, message: 'Nenhuma forma para agrupar.' };

  // Group per artboard so multi-artboard selections keep objects on their own artboards
  const byArtboard = new Map();
  valid.forEach((id) => {
    const abId = doc.objects[id]?.artboardId || doc.activeArtboardId || 'default';
    if (!byArtboard.has(abId)) byArtboard.set(abId, []);
    byArtboard.get(abId).push(id);
  });

  let working = doc;
  const createdGroupIds = [];
  let idx = 1;
  for (const [, abIds] of byArtboard.entries()) {
    const name = byArtboard.size > 1 ? `${groupName} ${idx++}` : groupName;
    const res = groupObjects(working, abIds, name);
    working = res.nextDoc;
    if (res.groupId) createdGroupIds.push(res.groupId);
  }

  return {
    ok: createdGroupIds.length > 0,
    nextDoc: working,
    selectedIds: createdGroupIds,
    count: valid.length,
    label: `Agrupar "${groupName}"`,
    message: `${valid.length} forma${valid.length !== 1 ? 's' : ''} agrupada${valid.length !== 1 ? 's' : ''} em ${createdGroupIds.length} grupo${createdGroupIds.length !== 1 ? 's' : ''}.`,
  };
}

export function moveSimilarToNewLayer(doc, ids, layerName = 'Formas Semelhantes', layerColor = '#38BDF8') {
  const valid = resolveValidUniqueIds(doc, ids);
  if (!valid.length) return { ok: false, message: 'Nenhuma forma para mover.' };

  const next = cloneDeep(doc);
  const byArtboard = new Map();
  valid.forEach((id) => {
    const abId = next.objects[id]?.artboardId || next.activeArtboardId || next.artboards?.[0]?.id;
    if (!byArtboard.has(abId)) byArtboard.set(abId, []);
    byArtboard.get(abId).push(id);
  });

  const createdLayerIds = [];
  const validSet = new Set(valid);

  // Detach from old layers and parent groups
  next.layers.forEach((l) => {
    l.objectIds = (l.objectIds || []).filter((oid) => !validSet.has(oid));
  });
  Object.values(next.objects).forEach((o) => {
    if (o?.kind === 'group' && Array.isArray(o.childIds)) {
      o.childIds = o.childIds.filter((cid) => !validSet.has(cid));
    }
  });

  for (const [abId, abIds] of byArtboard.entries()) {
    const newLayer = createLayerObject({
      name: layerName,
      artboardId: abId,
      color: layerColor,
      objectIds: abIds,
    });
    abIds.forEach((id) => {
      if (next.objects[id]) {
        next.objects[id].layerId = newLayer.id;
        next.objects[id].parentId = null;
        next.objects[id].artboardId = abId;
      }
    });
    next.layers.push(newLayer);
    createdLayerIds.push(newLayer.id);
  }
  if (createdLayerIds.length > 0) next.activeLayerId = createdLayerIds[0];

  return {
    ok: true,
    nextDoc: normalizeLayerTree(next),
    selectedIds: valid,
    layerIds: createdLayerIds,
    count: valid.length,
    label: `Mover para camada "${layerName}"`,
    message: `${valid.length} forma${valid.length !== 1 ? 's' : ''} movida${valid.length !== 1 ? 's' : ''} para "${layerName}".`,
  };
}

export function renameSimilarSequentially(doc, ids, baseName = 'Forma') {
  const valid = resolveValidUniqueIds(doc, ids);
  if (!valid.length) return { ok: false, message: 'Nenhuma forma para renomear.' };
  const pad = valid.length >= 100 ? 3 : 2;
  const cleanBase = String(baseName || 'Forma').trim() || 'Forma';

  const next = cloneDeep(doc);
  valid.forEach((id, i) => {
    if (next.objects[id]) {
      next.objects[id].name = `${cleanBase} ${String(i + 1).padStart(pad, '0')}`;
    }
  });

  return {
    ok: true,
    nextDoc: next,
    selectedIds: valid,
    count: valid.length,
    label: `Renomear em sequência (${cleanBase})`,
    message: `${valid.length} forma${valid.length !== 1 ? 's' : ''} renomeada${valid.length !== 1 ? 's' : ''} como ${cleanBase} 01…`,
  };
}

export function setBatchVisibility(doc, ids, visible) {
  const valid = resolveValidUniqueIds(doc, ids);
  if (!valid.length) return { ok: false, message: 'Nenhuma forma selecionada.' };
  const next = cloneDeep(doc);
  valid.forEach((id) => {
    if (next.objects[id]) next.objects[id].visible = Boolean(visible);
  });
  return {
    ok: true,
    nextDoc: next,
    selectedIds: visible ? valid : [],
    count: valid.length,
    label: visible ? 'Mostrar formas semelhantes' : 'Ocultar formas semelhantes',
    message: `${valid.length} forma${valid.length !== 1 ? 's' : ''} ${visible ? 'exibida' : 'ocultada'}${valid.length !== 1 ? 's' : ''}.`,
  };
}

export function setBatchLocked(doc, ids, locked) {
  const valid = resolveValidUniqueIds(doc, ids);
  if (!valid.length) return { ok: false, message: 'Nenhuma forma selecionada.' };
  const next = cloneDeep(doc);
  valid.forEach((id) => {
    if (next.objects[id]) next.objects[id].locked = Boolean(locked);
  });
  return {
    ok: true,
    nextDoc: next,
    selectedIds: valid,
    count: valid.length,
    label: locked ? 'Travar formas semelhantes' : 'Destravar formas semelhantes',
    message: `${valid.length} forma${valid.length !== 1 ? 's' : ''} ${locked ? 'travada' : 'destravada'}${valid.length !== 1 ? 's' : ''}.`,
  };
}

// ============================================================================
// 4. Limpeza, Alinhamento, Booleana & Propagação entre Pranchetas
// ============================================================================

export function deleteSimilarKeepReference(doc, matchIds) {
  const targets = resolveValidUniqueIds(doc, matchIds);
  if (!targets.length) return { ok: false, message: 'Nenhuma correspondência para excluir.' };
  const next = deleteObjectsByIds(doc, targets);
  return {
    ok: true,
    nextDoc: next,
    count: targets.length,
    label: 'Excluir semelhantes (manter referência)',
    message: `${targets.length} forma${targets.length !== 1 ? 's' : ''} removida${targets.length !== 1 ? 's' : ''}. Referência mantida.`,
  };
}

export function alignOrDistributeSimilar(doc, ids, action, refId = null) {
  const valid = resolveValidUniqueIds(doc, ids);
  if (!valid.length) return { ok: false, message: 'Nenhuma forma para alinhar.' };
  if ((action === 'distributeH' || action === 'distributeV') && valid.length < 3) {
    return { ok: false, message: 'Distribuir exige pelo menos 3 formas encontradas.' };
  }

  const next = cloneDeep(doc);
  const infos = valid.map((id) => ({ id, obj: next.objects[id], ...getObjCenter(next.objects[id]) }));
  const refObj = refId ? next.objects[refId] : null;
  const refCenter = refObj ? getObjCenter(refObj) : null;

  if (action === 'centerInArtboard') {
    const artMap = new Map((next.artboards || []).map((a) => [a.id, a]));
    infos.forEach(({ obj, width, height }) => {
      const art = artMap.get(obj.artboardId) || next.artboards?.[0];
      if (!art) return;
      obj.transform.x = (Number(art.x) || 0) + (Number(art.width) || 0) * 0.5 - width * 0.5;
      obj.transform.y = (Number(art.y) || 0) + (Number(art.height) || 0) * 0.5 - height * 0.5;
    });
    return {
      ok: true,
      nextDoc: next,
      selectedIds: valid,
      count: valid.length,
      label: 'Centralizar formas na prancheta',
      message: `${valid.length} forma${valid.length !== 1 ? 's' : ''} centralizada${valid.length !== 1 ? 's' : ''} na prancheta.`,
    };
  }

  const avgCx = refCenter ? refCenter.cx : infos.reduce((s, i) => s + i.cx, 0) / infos.length;
  const avgCy = refCenter ? refCenter.cy : infos.reduce((s, i) => s + i.cy, 0) / infos.length;

  if (action === 'alignCenterX' || action === 'alignCenterBoth') {
    infos.forEach(({ obj, width }) => {
      obj.transform.x = avgCx - width * 0.5;
    });
  }
  if (action === 'alignCenterY' || action === 'alignCenterBoth') {
    infos.forEach(({ obj, height }) => {
      obj.transform.y = avgCy - height * 0.5;
    });
  }
  if (action === 'distributeH') {
    const sorted = [...infos].sort((a, b) => a.cx - b.cx);
    const first = sorted[0].cx;
    const last = sorted[sorted.length - 1].cx;
    const step = (last - first) / (sorted.length - 1);
    sorted.forEach((it, idx) => {
      it.obj.transform.x = first + idx * step - it.width * 0.5;
    });
  }
  if (action === 'distributeV') {
    const sorted = [...infos].sort((a, b) => a.cy - b.cy);
    const first = sorted[0].cy;
    const last = sorted[sorted.length - 1].cy;
    const step = (last - first) / (sorted.length - 1);
    sorted.forEach((it, idx) => {
      it.obj.transform.y = first + idx * step - it.height * 0.5;
    });
  }

  const labels = {
    alignCenterX: 'Alinhar centros (horizontal)',
    alignCenterY: 'Alinhar centros (vertical)',
    alignCenterBoth: 'Alinhar centros',
    distributeH: 'Distribuir horizontalmente',
    distributeV: 'Distribuir verticalmente',
  };
  return {
    ok: true,
    nextDoc: next,
    selectedIds: valid,
    count: valid.length,
    label: labels[action] || 'Alinhar formas',
    message: `${labels[action] || 'Alinhamento aplicado'} (${valid.length} formas).`,
  };
}

export function booleanCombineSimilar(doc, ids, op = 'unite') {
  const valid = resolveValidUniqueIds(doc, ids);
  if (valid.length < 2) {
    return { ok: false, message: 'É necessário ao menos 2 formas para combinar.' };
  }
  return executePathfinderOperation(doc, valid, op);
}

/**
 * Propagates reference shape's geometry + appearance + size to matched objects on
 * other artboards, preserving each target's relative position inside its own artboard
 * (or center when reference/target are on the same artboard).
 */
export function propagateReferenceEdit(doc, refId, matchIds) {
  const ref = doc?.objects?.[refId];
  if (!ref || ref.kind === 'group') {
    return { ok: false, message: 'Forma de referência inválida para propagar.' };
  }
  const targets = resolveValidUniqueIds(doc, matchIds).filter((id) => id !== refId);
  if (!targets.length) return { ok: false, message: 'Nenhuma correspondência para propagar.' };

  const artMap = new Map((doc.artboards || []).map((a) => [a.id, a]));
  const refArt = artMap.get(ref.artboardId);
  const refCenter = getObjCenter(ref);
  const relRx = refArt && refArt.width > 0 ? (refCenter.cx - refArt.x) / refArt.width : null;
  const relRy = refArt && refArt.height > 0 ? (refCenter.cy - refArt.y) / refArt.height : null;

  const next = cloneDeep(doc);
  const updatedIds = [];
  targets.forEach((oldId) => {
    const oldObj = next.objects[oldId];
    if (!oldObj) return;
    const oldCenter = getObjCenter(oldObj);
    const targetArt = artMap.get(oldObj.artboardId);
    const sameArtboard = oldObj.artboardId && ref.artboardId && oldObj.artboardId === ref.artboardId;

    const cloned = cloneDeep(ref);
    cloned.id = oldId; // keep existing IDs stable!
    cloned.name = oldObj.name || ref.name;
    cloned.artboardId = oldObj.artboardId;
    cloned.layerId = oldObj.layerId;
    cloned.parentId = oldObj.parentId || null;
    assignFreshPathIds(cloned);
    assignFreshEffectIds(cloned);

    let destCx = oldCenter.cx;
    let destCy = oldCenter.cy;
    if (!sameArtboard && targetArt && relRx !== null && relRy !== null) {
      destCx = targetArt.x + targetArt.width * relRx;
      destCy = targetArt.y + targetArt.height * relRy;
    }
    cloned.transform.x = destCx - (cloned.transform.width || 0) * 0.5;
    cloned.transform.y = destCy - (cloned.transform.height || 0) * 0.5;
    next.objects[oldId] = cloned;
    updatedIds.push(oldId);
  });

  return {
    ok: updatedIds.length > 0,
    nextDoc: next,
    selectedIds: [refId, ...updatedIds],
    count: updatedIds.length,
    label: 'Propagar edição entre pranchetas',
    message: `Edição propagada para ${updatedIds.length} forma${updatedIds.length !== 1 ? 's' : ''}.`,
  };
}

// ============================================================================
// 5. Bounding Box Helper + Exportação Individual / ZIP
// ============================================================================

export function computeObjectsCombinedBBox(doc, ids) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  resolveValidUniqueIds(doc, ids).forEach((id) => {
    const obj = doc.objects[id];
    if (!obj?.transform) return;
    const x = Number(obj.transform.x) || 0;
    const y = Number(obj.transform.y) || 0;
    const w = Math.max(1, Number(obj.transform.width) || 1);
    const h = Math.max(1, Number(obj.transform.height) || 1);
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x + w);
    maxY = Math.max(maxY, y + h);
  });
  if (!Number.isFinite(minX)) return null;
  return {
    x: minX,
    y: minY,
    width: Math.max(4, maxX - minX),
    height: Math.max(4, maxY - minY),
  };
}

function buildTightArtboardForObject(doc, obj, pad = 12) {
  const tr = obj.transform || {};
  const x = (Number(tr.x) || 0) - pad;
  const y = (Number(tr.y) || 0) - pad;
  const width = Math.max(16, (Number(tr.width) || 32) + pad * 2);
  const height = Math.max(16, (Number(tr.height) || 32) + pad * 2);
  const baseArt = (doc.artboards || []).find((a) => a.id === obj.artboardId) || doc.artboards?.[0] || {};
  return {
    ...baseArt,
    id: obj.artboardId || baseArt.id || 'ab_export',
    name: obj.name || 'Forma',
    x,
    y,
    width,
    height,
    background: 'none',
  };
}

export async function exportSimilarObjects(doc, ids, format = 'svg', basePrefix = 'forma') {
  const valid = resolveValidUniqueIds(doc, ids);
  if (!valid.length) return { ok: false, message: 'Nenhuma forma para exportar.' };

  const entries = [];
  for (let i = 0; i < valid.length; i++) {
    const id = valid[i];
    const obj = doc.objects[id];
    if (!obj) continue;
    const tightArt = buildTightArtboardForObject(doc, obj, 8);
    const rawName = `${obj.name || basePrefix}_${String(i + 1).padStart(2, '0')}`;
    const filename = sanitizeDownloadFilename(rawName, `${basePrefix}_${i + 1}`);

    // Create isolated shallow doc containing this object's position relative to the tight artboard
    const expDoc = cloneDeep(doc);
    expDoc.objects[id].transform.x = (Number(obj.transform.x) || 0) - tightArt.x;
    expDoc.objects[id].transform.y = (Number(obj.transform.y) || 0) - tightArt.y;
    const localArt = { ...tightArt, x: 0, y: 0 };

    if (format === 'png') {
      const pngBlob = await exportArtboardToPngBlob(expDoc, localArt, {
        onlySelected: true,
        selectedIds: [id],
        transparent: true,
        scale: 2,
      });
      const data = new Uint8Array(await pngBlob.arrayBuffer());
      entries.push({ name: `${filename}.png`, data, blob: pngBlob });
    } else {
      const svgMarkup = exportArtboardToSvg(expDoc, localArt, {
        onlySelected: true,
        selectedIds: [id],
        transparent: true,
        skipLighting: true,
      });
      const data = new TextEncoder().encode(svgMarkup);
      entries.push({
        name: `${filename}.svg`,
        data,
        blob: new Blob([svgMarkup], { type: 'image/svg+xml;charset=utf-8' }),
      });
    }
  }

  if (!entries.length) return { ok: false, message: 'Falha ao gerar arquivos para exportação.' };
  if (entries.length === 1) {
    triggerDownload(entries[0].blob, entries[0].name);
    return { ok: true, count: 1, message: `Exportado: ${entries[0].name}` };
  }
  const zipBlob = createZipBlob(entries.map((e) => ({ name: e.name, data: e.data })));
  const zipName = `formas_semelhantes_${format}.zip`;
  triggerDownload(zipBlob, zipName, 'application/zip');
  return { ok: true, count: entries.length, message: `${entries.length} formas exportadas em ${zipName}.` };
}
