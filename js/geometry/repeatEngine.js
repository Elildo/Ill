import { createId } from '../core/id.js';
import { cloneDeep } from '../core/objectManager.js';
import { getObjectBBox } from './math.js';

/**
 * Generates radial repeat clone descriptors around a center point.
 */
export function generateRadialRepeat(obj, {
  count = 12,
  centerPoint = null,
  startAngle = 0,
  rotateInstances = true,
  radius = null,
} = {}) {
  if (!obj) return [];
  const n = Math.max(2, Math.min(72, Math.round(Number(count) || 12)));
  const bbox = getObjectBBox(obj);
  const objCx = bbox.x + bbox.width * 0.5;
  const objCy = bbox.y + bbox.height * 0.5;
  const cx = centerPoint ? Number(centerPoint.x) : objCx;
  const cy = centerPoint ? Number(centerPoint.y) : objCy + Math.max(80, bbox.height * 1.4);
  const r = radius !== null && Number.isFinite(Number(radius))
    ? Number(radius)
    : Math.max(12, Math.hypot(objCx - cx, objCy - cy));
  const stepDeg = 360 / n;
  const baseRad = ((Number(startAngle) || 0) * Math.PI) / 180;

  const clones = [];
  for (let i = 0; i < n; i++) {
    const angleDeg = (Number(startAngle) || 0) + stepDeg * i;
    const rad = baseRad + (stepDeg * i * Math.PI) / 180;
    const targetCx = cx + Math.cos(rad) * r;
    const targetCy = cy + Math.sin(rad) * r;
    const copy = cloneDeep(obj);
    copy.id = createId('rep');
    copy.name = `${obj.name || 'Cópia'} R${i + 1}`;
    copy.transform = {
      ...copy.transform,
      x: targetCx - bbox.width * 0.5,
      y: targetCy - bbox.height * 0.5,
      rotation: rotateInstances ? (copy.transform.rotation || 0) + angleDeg + 90 : (copy.transform.rotation || 0),
    };
    copy.repeatInstanceOf = obj.id;
    copy.repeatIndex = i;
    clones.push(copy);
  }
  return clones;
}

/**
 * Generates grid repeat clone descriptors with optional brick/staggered row offset.
 */
export function generateGridRepeat(obj, {
  rows = 5,
  cols = 5,
  spacingX = null,
  spacingY = null,
  offsetAlternateRows = false,
} = {}) {
  if (!obj) return [];
  const rCount = Math.max(1, Math.min(24, Math.round(Number(rows) || 5)));
  const cCount = Math.max(1, Math.min(24, Math.round(Number(cols) || 5)));
  const bbox = getObjectBBox(obj);
  const stepX = spacingX !== null && Number.isFinite(Number(spacingX))
    ? Number(spacingX)
    : bbox.width + 24;
  const stepY = spacingY !== null && Number.isFinite(Number(spacingY))
    ? Number(spacingY)
    : bbox.height + 24;

  const clones = [];
  let idx = 0;
  for (let row = 0; row < rCount; row++) {
    const xOffset = offsetAlternateRows && row % 2 === 1 ? stepX * 0.5 : 0;
    for (let col = 0; col < cCount; col++) {
      const copy = cloneDeep(obj);
      copy.id = createId('rep');
      copy.name = `${obj.name || 'Cópia'} ${row + 1}×${col + 1}`;
      copy.transform = {
        ...copy.transform,
        x: bbox.x + col * stepX + xOffset,
        y: bbox.y + row * stepY,
      };
      copy.repeatInstanceOf = obj.id;
      copy.repeatIndex = idx++;
      clones.push(copy);
    }
  }
  return clones;
}

/**
 * Creates a live Repeat group object in the document so editing the source object
 * automatically updates every copy until the user clicks "Expandir".
 */
export function createLiveRepeatGroupInDoc(doc, sourceObjId, mode = 'radial', params = {}) {
  const source = doc?.objects?.[sourceObjId];
  if (!source) return { ok: false, nextDoc: doc, groupId: null };
  const nextDoc = cloneDeep(doc);
  const srcObj = nextDoc.objects[sourceObjId];

  const clones = mode === 'grid'
    ? generateGridRepeat(srcObj, params)
    : generateRadialRepeat(srcObj, params);

  if (clones.length === 0) return { ok: false, nextDoc: doc, groupId: null };

  const groupId = createId('grp');
  const layer = (nextDoc.layers || []).find((l) => (l.objectIds || []).includes(sourceObjId)) || nextDoc.layers?.[0];

  // Store source template safely inside repeatMeta so editing source or updating params stays live
  const childIds = clones.map((c) => c.id);
  const groupObj = {
    id: groupId,
    kind: 'group',
    name: mode === 'grid' ? `Repetição Grade (${params.rows || 5}×${params.cols || 5})` : `Repetição Radial (${params.count || 12}×)`,
    visible: true,
    locked: false,
    opacity: 1,
    blendMode: 'normal',
    parentId: srcObj.parentId || null,
    childIds,
    transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0, skewX: 0, skewY: 0, flipX: false, flipY: false, pivotX: 0.5, pivotY: 0.5 },
    effects: [],
    repeatMeta: {
      live: true,
      mode,
      sourceId: sourceObjId,
      sourceTemplate: cloneDeep(srcObj),
      params: cloneDeep(params),
    },
  };

  clones.forEach((c) => {
    c.parentId = groupId;
    nextDoc.objects[c.id] = c;
  });
  nextDoc.objects[groupId] = groupObj;

  // Replace original slot on layer/parent with the live repeat group
  if (srcObj.parentId && nextDoc.objects[srcObj.parentId]?.kind === 'group') {
    const parent = nextDoc.objects[srcObj.parentId];
    const i = parent.childIds.indexOf(sourceObjId);
    if (i >= 0) parent.childIds.splice(i, 1, groupId);
    else parent.childIds.push(groupId);
  } else if (layer) {
    const i = layer.objectIds.indexOf(sourceObjId);
    if (i >= 0) layer.objectIds.splice(i, 1, groupId);
    else layer.objectIds.push(groupId);
  }
  delete nextDoc.objects[sourceObjId];

  return { ok: true, nextDoc, groupId, count: clones.length };
}

/**
 * Updates parameters of an existing live repeat group and regenerates all live copies.
 */
export function updateLiveRepeatGroup(doc, groupId, nextParams = {}, nextMode = null) {
  const grp = doc?.objects?.[groupId];
  if (!grp?.repeatMeta?.live || !grp.repeatMeta.sourceTemplate) return doc;
  const nextDoc = cloneDeep(doc);
  const g = nextDoc.objects[groupId];
  const mode = nextMode || g.repeatMeta.mode;
  const merged = { ...(g.repeatMeta.params || {}), ...nextParams };

  // Remove old clones
  (g.childIds || []).forEach((cid) => delete nextDoc.objects[cid]);

  const clones = mode === 'grid'
    ? generateGridRepeat(g.repeatMeta.sourceTemplate, merged)
    : generateRadialRepeat(g.repeatMeta.sourceTemplate, merged);

  g.childIds = clones.map((c) => c.id);
  g.repeatMeta.mode = mode;
  g.repeatMeta.params = merged;
  g.name = mode === 'grid' ? `Repetição Grade (${merged.rows || 5}×${merged.cols || 5})` : `Repetição Radial (${merged.count || 12}×)`;

  clones.forEach((c) => {
    c.parentId = groupId;
    nextDoc.objects[c.id] = c;
  });
  return nextDoc;
}

/**
 * Expands a live repeat group into static, independently editable objects.
 */
export function expandLiveRepeatGroup(doc, groupId) {
  const grp = doc?.objects?.[groupId];
  if (!grp?.repeatMeta?.live) return doc;
  const nextDoc = cloneDeep(doc);
  const g = nextDoc.objects[groupId];
  (g.childIds || []).forEach((cid) => {
    const child = nextDoc.objects[cid];
    if (child) {
      delete child.repeatInstanceOf;
      delete child.repeatIndex;
    }
  });
  delete g.repeatMeta;
  g.name = `${g.name} (Expandido)`;
  return nextDoc;
}
