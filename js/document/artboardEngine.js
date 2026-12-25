import { createId } from '../core/id.js';
import { cloneDeep, createLayerObject } from '../core/objectManager.js';
import { scaleArtboardObjectsForRectChange } from './presets.js';

export const DEFAULT_ARTBOARD_CONFIG = {
  moveObjectsWithArtboard: true,
  scaleObjectsOnResize: false,
  duplicateWithObjects: true,
  showCenterGuides: true,
  lockAspectRatio: false,
  fitPadding: 40,
  arrangeSpacing: 100,
};

export function normalizeArtboardConfig(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const fitPadding = Number(src.fitPadding);
  const arrangeSpacing = Number(src.arrangeSpacing);
  return {
    moveObjectsWithArtboard: src.moveObjectsWithArtboard !== false,
    scaleObjectsOnResize: Boolean(src.scaleObjectsOnResize),
    duplicateWithObjects: src.duplicateWithObjects !== false,
    showCenterGuides: src.showCenterGuides !== false,
    lockAspectRatio: Boolean(src.lockAspectRatio),
    fitPadding: Number.isFinite(fitPadding) ? Math.max(0, Math.min(500, Math.round(fitPadding))) : 40,
    arrangeSpacing: Number.isFinite(arrangeSpacing) ? Math.max(0, Math.min(1000, Math.round(arrangeSpacing))) : 100,
  };
}

export function getActiveArtboard(doc) {
  if (!doc?.artboards?.length) return null;
  return doc.artboards.find((a) => a.id === doc.activeArtboardId) || doc.artboards[0];
}

export function getArtboardObjects(doc, artboardId, { visibleOnly = false } = {}) {
  return Object.values(doc?.objects || {}).filter((o) => {
    if (!o || o.artboardId !== artboardId) return false;
    if (visibleOnly && o.visible === false) return false;
    return true;
  });
}

export function getFirstLayerIdForArtboard(doc, artboardId) {
  const lyr = (doc?.layers || []).find((l) => l.artboardId === artboardId);
  return lyr ? lyr.id : doc?.layers?.[0]?.id || null;
}

export function computeArtboardContentBBox(doc, artboardId, selectedIds = null) {
  const useSelection = Array.isArray(selectedIds) && selectedIds.length > 0;
  let objs = getArtboardObjects(doc, artboardId, { visibleOnly: !useSelection });
  if (useSelection) {
    const selSet = new Set(selectedIds);
    const filtered = objs.filter((o) => selSet.has(o.id));
    if (filtered.length > 0) objs = filtered;
  }
  const leaves = objs.filter((o) => o && o.kind !== 'group' && o.transform);
  const candidates = leaves.length > 0 ? leaves : objs.filter((o) => o && o.transform);
  if (candidates.length === 0) return null;

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const o of candidates) {
    const tr = o.transform || {};
    const x = Number(tr.x) || 0;
    const y = Number(tr.y) || 0;
    const w = Math.max(0, Number(tr.width) || 0);
    const h = Math.max(0, Number(tr.height) || 0);
    const padStroke = (o.stroke?.width && o.stroke?.style !== 'none') ? o.stroke.width * 0.5 : 0;
    const rot = ((Number(tr.rotation) || 0) * Math.PI) / 180;
    if (Math.abs(rot) < 1e-4) {
      minX = Math.min(minX, x - padStroke);
      minY = Math.min(minY, y - padStroke);
      maxX = Math.max(maxX, x + w + padStroke);
      maxY = Math.max(maxY, y + h + padStroke);
    } else {
      const px = x + w * (typeof tr.pivotX === 'number' ? tr.pivotX : 0.5);
      const py = y + h * (typeof tr.pivotY === 'number' ? tr.pivotY : 0.5);
      const cos = Math.cos(rot);
      const sin = Math.sin(rot);
      const corners = [
        [x - padStroke, y - padStroke],
        [x + w + padStroke, y - padStroke],
        [x + w + padStroke, y + h + padStroke],
        [x - padStroke, y + h + padStroke],
      ];
      for (const [cx, cy] of corners) {
        const dx = cx - px;
        const dy = cy - py;
        const wx = px + dx * cos - dy * sin;
        const wy = py + dx * sin + dy * cos;
        minX = Math.min(minX, wx);
        minY = Math.min(minY, wy);
        maxX = Math.max(maxX, wx);
        maxY = Math.max(maxY, wy);
      }
    }
  }

  if (!Number.isFinite(minX) || !Number.isFinite(minY)) return null;
  return {
    x: minX,
    y: minY,
    width: Math.max(32, maxX - minX),
    height: Math.max(32, maxY - minY),
  };
}

export function createArtboardInDoc(doc, options = {}) {
  const next = cloneDeep(doc);
  const refArt = getActiveArtboard(next);
  const artList = next.artboards || [];
  const gap = Number.isFinite(options.spacing) ? options.spacing : 100;
  const maxRight = artList.length > 0 ? Math.max(...artList.map((a) => a.x + a.width)) : 0;

  const width = Math.max(32, Math.round(options.width ?? refArt?.width ?? 1080));
  const height = Math.max(32, Math.round(options.height ?? refArt?.height ?? 1080));
  const x = Math.round(options.x ?? (artList.length > 0 ? maxRight + gap : 0));
  const y = Math.round(options.y ?? refArt?.y ?? 0);
  const background = options.background ?? refArt?.background ?? '#1E2028';
  const name = options.name || `Prancheta ${artList.length + 1}`;

  const artId = createId('art');
  const lyrId = createId('lyr');
  next.artboards.push({ id: artId, name, x, y, width, height, background });
  next.layers.push(createLayerObject({ id: lyrId, name: 'Camada 1', artboardId: artId }));
  next.activeArtboardId = artId;
  next.activeLayerId = lyrId;
  next.updatedAt = Date.now();
  return { nextDoc: next, artboardId: artId, layerId: lyrId };
}

export function duplicateArtboardInDoc(doc, artboardId, options = {}) {
  const next = cloneDeep(doc);
  const srcArt = next.artboards.find((a) => a.id === artboardId);
  if (!srcArt) return { nextDoc: next, artboardId: null };

  const withObjects = options.withObjects !== false;
  const gap = Number.isFinite(options.spacing) ? options.spacing : 100;
  const newX = options.x !== undefined ? Math.round(options.x) : Math.round(srcArt.x + srcArt.width + gap);
  const newY = options.y !== undefined ? Math.round(options.y) : Math.round(srcArt.y);
  const dx = newX - srcArt.x;
  const dy = newY - srcArt.y;

  const newArtId = createId('art');
  const newArt = {
    ...cloneDeep(srcArt),
    id: newArtId,
    name: options.name || `${srcArt.name} (Cópia)`,
    x: newX,
    y: newY,
  };
  next.artboards.push(newArt);

  const srcLayers = (next.layers || []).filter((l) => l.artboardId === artboardId);
  const layerIdMap = new Map();
  const objIdMap = new Map();
  let firstNewLayerId = null;

  if (!withObjects || srcLayers.length === 0) {
    const lyrId = createId('lyr');
    next.layers.push(createLayerObject({ id: lyrId, name: 'Camada 1', artboardId: newArtId }));
    firstNewLayerId = lyrId;
  } else {
    // Pass 1: Allocate IDs for all objects belonging to the source artboard
    Object.values(next.objects || {}).forEach((o) => {
      if (o && o.artboardId === artboardId) {
        objIdMap.set(o.id, createId('obj'));
      }
    });

    // Pass 2: Allocate IDs for all layers belonging to the source artboard
    srcLayers.forEach((l) => {
      const nlId = createId('lyr');
      layerIdMap.set(l.id, nlId);
      if (!firstNewLayerId) firstNewLayerId = nlId;
    });

    // Pass 3: Clone objects and remap IDs + translate coordinates
    objIdMap.forEach((newObjId, oldObjId) => {
      const cloned = cloneDeep(next.objects[oldObjId]);
      if (!cloned) return;
      cloned.id = newObjId;
      cloned.artboardId = newArtId;
      if (cloned.layerId && layerIdMap.has(cloned.layerId)) {
        cloned.layerId = layerIdMap.get(cloned.layerId);
      } else if (firstNewLayerId) {
        cloned.layerId = firstNewLayerId;
      }
      if (cloned.parentId && objIdMap.has(cloned.parentId)) {
        cloned.parentId = objIdMap.get(cloned.parentId);
      } else {
        cloned.parentId = null;
      }
      if (Array.isArray(cloned.childIds)) {
        cloned.childIds = cloned.childIds.map((cid) => objIdMap.get(cid) || cid);
      }
      if (cloned.maskId && objIdMap.has(cloned.maskId)) {
        cloned.maskId = objIdMap.get(cloned.maskId);
      }
      if (cloned.clipId && objIdMap.has(cloned.clipId)) {
        cloned.clipId = objIdMap.get(cloned.clipId);
      }
      if (cloned.textPathId && objIdMap.has(cloned.textPathId)) {
        cloned.textPathId = objIdMap.get(cloned.textPathId);
      }
      if (cloned.transform) {
        cloned.transform.x = (Number(cloned.transform.x) || 0) + dx;
        cloned.transform.y = (Number(cloned.transform.y) || 0) + dy;
      }
      if (cloned.light?.targetObjectId && objIdMap.has(cloned.light.targetObjectId)) {
        cloned.light.targetObjectId = objIdMap.get(cloned.light.targetObjectId);
      }
      next.objects[newObjId] = cloned;
    });

    // Pass 4: Clone layers preserving hierarchy and remapped objectIds
    srcLayers.forEach((l) => {
      const newLyr = cloneDeep(l);
      newLyr.id = layerIdMap.get(l.id);
      newLyr.artboardId = newArtId;
      if (newLyr.parentLayerId && layerIdMap.has(newLyr.parentLayerId)) {
        newLyr.parentLayerId = layerIdMap.get(newLyr.parentLayerId);
      } else {
        newLyr.parentLayerId = null;
      }
      newLyr.objectIds = (l.objectIds || [])
        .map((oid) => objIdMap.get(oid))
        .filter(Boolean);
      next.layers.push(newLyr);
    });
  }

  next.activeArtboardId = newArtId;
  if (firstNewLayerId) next.activeLayerId = firstNewLayerId;
  next.updatedAt = Date.now();
  return { nextDoc: next, artboardId: newArtId, layerId: firstNewLayerId };
}

export function deleteArtboardInDoc(doc, artboardId) {
  if (!doc?.artboards || doc.artboards.length <= 1) return null;
  const next = cloneDeep(doc);
  next.artboards = next.artboards.filter((a) => a.id !== artboardId);
  next.layers = next.layers.filter((l) => l.artboardId !== artboardId);
  Object.keys(next.objects || {}).forEach((oid) => {
    if (next.objects[oid]?.artboardId === artboardId) {
      delete next.objects[oid];
    }
  });
  const fallbackArt = next.artboards[0];
  next.activeArtboardId = fallbackArt.id;
  let fallbackLayerId = getFirstLayerIdForArtboard(next, fallbackArt.id);
  if (!fallbackLayerId) {
    fallbackLayerId = createId('lyr');
    next.layers.push(createLayerObject({ id: fallbackLayerId, name: 'Camada 1', artboardId: fallbackArt.id }));
  }
  next.activeLayerId = fallbackLayerId;
  next.updatedAt = Date.now();
  return next;
}

export function renameArtboardInDoc(doc, artboardId, rawName) {
  const name = String(rawName || '').trim();
  if (!name) return doc;
  const next = cloneDeep(doc);
  const art = next.artboards.find((a) => a.id === artboardId);
  if (!art) return doc;
  art.name = name;
  next.updatedAt = Date.now();
  return next;
}

export function moveArtboardInDoc(doc, artboardId, newX, newY, { moveObjects = true } = {}) {
  const next = cloneDeep(doc);
  const art = next.artboards.find((a) => a.id === artboardId);
  if (!art) return next;
  const tx = Math.round(newX);
  const ty = Math.round(newY);
  const dx = tx - art.x;
  const dy = ty - art.y;
  art.x = tx;
  art.y = ty;
  if (moveObjects && (dx !== 0 || dy !== 0)) {
    Object.values(next.objects || {}).forEach((obj) => {
      if (obj && obj.artboardId === artboardId && obj.transform) {
        obj.transform.x = (Number(obj.transform.x) || 0) + dx;
        obj.transform.y = (Number(obj.transform.y) || 0) + dy;
      }
    });
  }
  next.updatedAt = Date.now();
  return next;
}

export function resizeArtboardRectInDoc(doc, artboardId, rect, { scaleObjects = false } = {}) {
  const next = cloneDeep(doc);
  const art = next.artboards.find((a) => a.id === artboardId);
  if (!art) return next;

  const oldRect = { x: art.x, y: art.y, width: Math.max(1, art.width), height: Math.max(1, art.height) };
  const newRect = {
    x: Math.round(rect.x ?? art.x),
    y: Math.round(rect.y ?? art.y),
    width: Math.max(32, Math.round(rect.width ?? art.width)),
    height: Math.max(32, Math.round(rect.height ?? art.height)),
  };

  art.x = newRect.x;
  art.y = newRect.y;
  art.width = newRect.width;
  art.height = newRect.height;

  if (scaleObjects) {
    const sx = newRect.width / oldRect.width;
    const sy = newRect.height / oldRect.height;
    const uniScale = Math.min(sx, sy);
    scaleArtboardObjectsForRectChange(next, artboardId, oldRect, newRect, sx, sy, uniScale);
  }
  next.updatedAt = Date.now();
  return next;
}

export function flipArtboardOrientation(doc, artboardId, { scaleObjects = false } = {}) {
  const art = doc?.artboards?.find((a) => a.id === artboardId);
  if (!art) return doc;
  const cx = art.x + art.width * 0.5;
  const cy = art.y + art.height * 0.5;
  const newW = art.height;
  const newH = art.width;
  return resizeArtboardRectInDoc(
    doc,
    artboardId,
    { x: Math.round(cx - newW * 0.5), y: Math.round(cy - newH * 0.5), width: newW, height: newH },
    { scaleObjects }
  );
}

export function fitArtboardToArtwork(doc, artboardId, { padding = 40, selectedIds = null } = {}) {
  const bbox = computeArtboardContentBBox(doc, artboardId, selectedIds);
  if (!bbox) return null;
  const pad = Math.max(0, Math.round(padding));
  return resizeArtboardRectInDoc(
    doc,
    artboardId,
    {
      x: Math.round(bbox.x - pad),
      y: Math.round(bbox.y - pad),
      width: Math.max(32, Math.round(bbox.width + pad * 2)),
      height: Math.max(32, Math.round(bbox.height + pad * 2)),
    },
    { scaleObjects: false }
  );
}

export function reorderArtboardInDoc(doc, artboardId, direction) {
  const next = cloneDeep(doc);
  const idx = next.artboards.findIndex((a) => a.id === artboardId);
  if (idx < 0) return next;
  const targetIdx = direction === 'up' ? idx - 1 : direction === 'down' ? idx + 1 : Number(direction);
  if (!Number.isInteger(targetIdx) || targetIdx < 0 || targetIdx >= next.artboards.length || targetIdx === idx) {
    return next;
  }
  const [moved] = next.artboards.splice(idx, 1);
  next.artboards.splice(targetIdx, 0, moved);
  next.updatedAt = Date.now();
  return next;
}

export function arrangeArtboardsInDoc(doc, { layout = 'row', spacing = 100, columns = 0, moveObjects = true } = {}) {
  const next = cloneDeep(doc);
  const arts = next.artboards || [];
  if (arts.length <= 1) return next;
  const gap = Math.max(0, Math.round(spacing));
  const originX = arts[0].x;
  const originY = arts[0].y;

  const translateObjects = (artId, dx, dy) => {
    if (!moveObjects || (dx === 0 && dy === 0)) return;
    Object.values(next.objects || {}).forEach((o) => {
      if (o && o.artboardId === artId && o.transform) {
        o.transform.x = (Number(o.transform.x) || 0) + dx;
        o.transform.y = (Number(o.transform.y) || 0) + dy;
      }
    });
  };

  if (layout === 'row') {
    let cursorX = originX;
    for (const art of arts) {
      const dx = Math.round(cursorX - art.x);
      const dy = Math.round(originY - art.y);
      art.x += dx;
      art.y += dy;
      translateObjects(art.id, dx, dy);
      cursorX = art.x + art.width + gap;
    }
  } else if (layout === 'column') {
    let cursorY = originY;
    for (const art of arts) {
      const dx = Math.round(originX - art.x);
      const dy = Math.round(cursorY - art.y);
      art.x += dx;
      art.y += dy;
      translateObjects(art.id, dx, dy);
      cursorY = art.y + art.height + gap;
    }
  } else {
    const cols = columns > 0 ? columns : Math.ceil(Math.sqrt(arts.length));
    let cursorX = originX;
    let cursorY = originY;
    let rowMaxH = 0;
    arts.forEach((art, idx) => {
      const col = idx % cols;
      if (idx > 0 && col === 0) {
        cursorX = originX;
        cursorY += rowMaxH + gap;
        rowMaxH = 0;
      }
      const dx = Math.round(cursorX - art.x);
      const dy = Math.round(cursorY - art.y);
      art.x += dx;
      art.y += dy;
      translateObjects(art.id, dx, dy);
      cursorX = art.x + art.width + gap;
      rowMaxH = Math.max(rowMaxH, art.height);
    });
  }

  next.updatedAt = Date.now();
  return next;
}
