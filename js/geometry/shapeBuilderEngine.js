import { createId } from '../core/id.js';
import {
  cloneDeep,
  createDefaultFill,
  createDefaultStroke,
} from '../core/objectManager.js';
import {
  computePolygonArea,
  isPointInWorldShape,
  leafLocalToWorld,
  sampleLoopPolygon,
  shapeFromLoops,
  worldLoopsToPathObject,
  worldLoopsToSvgPath,
} from './objectCutterEngine.js';
import {
  evaluateMultiBooleanWorldShapes,
  executePathfinderOperation,
  expandSelectedToVectorItems,
} from './pathfinderEngine.js';
import { getResolvedSubpaths, shapeToAnchors } from './pathParser.js';

export const SHAPE_BUILDER_DEFAULT_CONFIG = {
  mode: 'merge', // 'merge' | 'erase'
  colorSource: 'first', // 'first' | 'last' | 'custom'
  customColor: '#7C6EF7',
  gapTolerance: 1.5,
  keepUnmodified: true,
};

function computeWorldShapeFromPathObject(doc, obj) {
  if (!obj || (obj.kind !== 'path' && obj.kind !== 'shape')) return null;
  const subpaths = obj.kind === 'shape'
    ? [shapeToAnchors(obj)]
    : getResolvedSubpaths(obj);
  if (!subpaths || subpaths.length === 0) return null;
  const loops = [];
  for (const sp of subpaths) {
    if (!sp.anchors || sp.anchors.length < 2) continue;
    const n = sp.anchors.length;
    const segCount = sp.closed ? n : n - 1;
    const segs = [];
    for (let i = 0; i < segCount; i++) {
      const a0 = sp.anchors[i];
      const a1 = sp.anchors[(i + 1) % n];
      const p0 = leafLocalToWorld(doc, obj, a0);
      const c1 = leafLocalToWorld(doc, obj, a0.outHandle || a0);
      const c2 = leafLocalToWorld(doc, obj, a1.inHandle || a1);
      const p3 = leafLocalToWorld(doc, obj, a1);
      segs.push({ p0, c1, c2, p3 });
    }
    if (segs.length >= 2) loops.push(segs);
  }
  if (loops.length === 0) return null;
  return shapeFromLoops(loops);
}

function computePolygonCentroid(poly) {
  if (!poly || poly.length === 0) return { x: 0, y: 0 };
  let sx = 0;
  let sy = 0;
  let area2 = 0;
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % n];
    const cross = a.x * b.y - b.x * a.y;
    area2 += cross;
    sx += (a.x + b.x) * cross;
    sy += (a.y + b.y) * cross;
  }
  if (Math.abs(area2) > 1e-4) {
    return { x: sx / (3 * area2), y: sy / (3 * area2) };
  }
  let mx = 0;
  let my = 0;
  for (const p of poly) {
    mx += p.x;
    my += p.y;
  }
  return { x: mx / n, y: my / n };
}

function fillPreviewHex(fill) {
  if (!fill || fill.type === 'none') return 'none';
  if (fill.type === 'solid') return fill.color || '#7C6EF7';
  if (Array.isArray(fill.gradientStops) && fill.gradientStops.length > 0) {
    return fill.gradientStops[0].color || '#7C6EF7';
  }
  return '#7C6EF7';
}

function removeIdsCleanly(nextDoc, idsToRemove) {
  const removeSet = new Set(idsToRemove || []);
  const collectChildren = (id) => {
    const o = nextDoc.objects[id];
    if (!o || o.kind !== 'group') return;
    (o.childIds || []).forEach((cid) => {
      if (!removeSet.has(cid)) {
        removeSet.add(cid);
        collectChildren(cid);
      }
    });
  };
  Array.from(removeSet).forEach(collectChildren);

  removeSet.forEach((id) => {
    const o = nextDoc.objects[id];
    if (o?.parentId && nextDoc.objects[o.parentId]?.kind === 'group') {
      const grp = nextDoc.objects[o.parentId];
      grp.childIds = (grp.childIds || []).filter((cid) => !removeSet.has(cid));
    }
    delete nextDoc.objects[id];
  });

  (nextDoc.layers || []).forEach((layer) => {
    layer.objectIds = (layer.objectIds || []).filter((oid) => !removeSet.has(oid));
  });

  let changed = true;
  while (changed) {
    changed = false;
    Object.values(nextDoc.objects).forEach((o) => {
      if (o.kind === 'group' && (!o.childIds || o.childIds.length === 0)) {
        const gid = o.id;
        if (o.parentId && nextDoc.objects[o.parentId]?.kind === 'group') {
          nextDoc.objects[o.parentId].childIds = nextDoc.objects[o.parentId].childIds.filter((cid) => cid !== gid);
        }
        (nextDoc.layers || []).forEach((layer) => {
          layer.objectIds = (layer.objectIds || []).filter((oid) => oid !== gid);
        });
        delete nextDoc.objects[gid];
        changed = true;
      }
    });
  }
}

/**
 * Splits 2+ selected overlapping vector objects into non-overlapping atomic regions
 * ready for live hover/drag Merge (+) or Erase (-) interaction.
 */
export function computeShapeBuilderRegions(doc, selectedIds, options = {}) {
  const safeIds = (selectedIds || []).filter((id) => Boolean(doc?.objects?.[id]));
  if (safeIds.length < 2) {
    return {
      ok: false,
      regions: [],
      sourceTopIds: safeIds,
      message: 'Selecione 2 ou mais formas vetoriais sobrepostas.',
    };
  }

  const expanded = expandSelectedToVectorItems(doc, safeIds, {
    useLayerOrder: true,
    useStrokeForUnfilled: true,
  });

  if (expanded.items.length < 2) {
    return {
      ok: false,
      regions: [],
      sourceTopIds: expanded.sourceTopIds,
      message: 'Os objetos selecionados precisam ser formas ou caminhos vetoriais.',
    };
  }

  const divided = executePathfinderOperation(doc, safeIds, 'divide', {
    useLayerOrder: true,
    keepOriginals: true,
    groupResult: false,
    useStrokeForUnfilled: true,
    minArea: Math.max(1.5, Number(options.gapTolerance) || 1.5),
  });

  if (!divided.ok || !divided.nextDoc || !divided.selectedIds?.length) {
    return {
      ok: false,
      regions: [],
      sourceTopIds: expanded.sourceTopIds,
      message: divided.message || 'Nenhuma região vetorial encontrada.',
    };
  }

  const divDoc = divided.nextDoc;
  const regions = [];
  divided.selectedIds.forEach((rid, idx) => {
    const obj = divDoc.objects?.[rid];
    if (!obj) return;
    const shape = computeWorldShapeFromPathObject(divDoc, obj);
    if (!shape || !shape.loops || shape.loops.length === 0) return;
    const poly = sampleLoopPolygon(shape.loops[0], 10);
    const area = Math.abs(computePolygonArea(poly));
    if (!Number.isFinite(area) || area < 1) return;
    const svgD = worldLoopsToSvgPath(shape.loops);
    if (!svgD) return;
    const centroid = computePolygonCentroid(poly);
    regions.push({
      id: `sbreg_${idx}_${rid}`,
      sourcePathObj: cloneDeep(obj),
      shape,
      svgD,
      area,
      bbox: shape.bbox,
      centroid,
      fillHex: fillPreviewHex(obj.fill),
      fill: cloneDeep(obj.fill || createDefaultFill('#7C6EF7', 'solid')),
      stroke: cloneDeep(obj.stroke || createDefaultStroke('#000000', 0)),
      opacity: obj.opacity ?? 1,
      blendMode: obj.blendMode || 'normal',
      layerId: obj.layerId,
      artboardId: obj.artboardId,
    });
  });

  if (regions.length === 0) {
    return {
      ok: false,
      regions: [],
      sourceTopIds: expanded.sourceTopIds,
      message: 'Não foi possível dividir as formas em regiões editáveis.',
    };
  }

  return {
    ok: true,
    regions,
    sourceTopIds: expanded.sourceTopIds,
    anchorObj: expanded.items[expanded.items.length - 1].obj,
    layerId: expanded.items[expanded.items.length - 1].obj.layerId,
    artboardId: expanded.items[expanded.items.length - 1].obj.artboardId,
    message: `${regions.length} região(ões) detectada(s).`,
  };
}

/**
 * Returns the smallest (innermost/topmost) atomic region containing worldPt.
 */
export function findShapeBuilderRegionAtPoint(regions, worldPt) {
  if (!Array.isArray(regions) || !worldPt) return null;
  let best = null;
  for (let i = 0; i < regions.length; i++) {
    const reg = regions[i];
    const b = reg.bbox;
    if (b && (worldPt.x < b.minX - 1 || worldPt.x > b.maxX + 1 || worldPt.y < b.minY - 1 || worldPt.y > b.maxY + 1)) {
      continue;
    }
    if (isPointInWorldShape(worldPt, reg.shape)) {
      if (!best || reg.area < best.area) {
        best = reg;
      }
    }
  }
  return best;
}

/**
 * Samples points along a drag polyline to collect every atomic region crossed during a drag stroke.
 */
export function collectRegionsAlongStroke(regions, strokePts) {
  if (!Array.isArray(regions) || !Array.isArray(strokePts) || strokePts.length === 0) return [];
  const seen = new Set();
  const hitIds = [];
  const testPt = (pt) => {
    const reg = findShapeBuilderRegionAtPoint(regions, pt);
    if (reg && !seen.has(reg.id)) {
      seen.add(reg.id);
      hitIds.push(reg.id);
    }
  };
  testPt(strokePts[0]);
  for (let i = 1; i < strokePts.length; i++) {
    const a = strokePts[i - 1];
    const b = strokePts[i];
    const d = Math.hypot(b.x - a.x, b.y - a.y);
    const steps = Math.max(1, Math.min(48, Math.ceil(d / 6)));
    for (let s = 1; s <= steps; s++) {
      const t = s / steps;
      testPt({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    }
  }
  return hitIds;
}

/**
 * Commits a Merge (+) or Erase (-) operation on the selected atomic regions,
 * replacing source objects cleanly with the merged/remaining editable paths.
 */
export function applyShapeBuilderAction(doc, analysis, selectedRegionIds, action = 'merge', config = {}) {
  if (!doc || !analysis?.ok || !Array.isArray(analysis.regions) || analysis.regions.length === 0) {
    return { ok: false, message: 'Nenhuma região pronta para editar.' };
  }
  const pickedSet = new Set(selectedRegionIds || []);
  const picked = (selectedRegionIds || [])
    .map((id) => analysis.regions.find((r) => r.id === id))
    .filter(Boolean);

  if (picked.length === 0) {
    return { ok: false, message: 'Clique ou arraste sobre ao menos uma região.' };
  }

  const remaining = analysis.regions.filter((r) => !pickedSet.has(r.id));
  const cfg = { ...SHAPE_BUILDER_DEFAULT_CONFIG, ...(config || {}) };
  const nextDoc = cloneDeep(doc);
  const anchorObj = analysis.anchorObj || doc.objects?.[analysis.sourceTopIds?.[0]];
  const artboardId = anchorObj?.artboardId || doc.activeArtboardId;
  const layerId = anchorObj?.layerId || doc.activeLayerId || doc.layers?.[0]?.id;
  const parentGroup = anchorObj?.parentId && nextDoc.objects[anchorObj.parentId]?.kind === 'group'
    ? nextDoc.objects[anchorObj.parentId]
    : null;
  const targetLayer = nextDoc.layers.find((l) => l.id === layerId) || nextDoc.layers[0];
  const insertIdx = parentGroup
    ? parentGroup.childIds.indexOf(anchorObj?.id)
    : (targetLayer ? targetLayer.objectIds.indexOf(anchorObj?.id) : -1);

  const createdIds = [];
  const createdObjects = [];

  // Keep untouched regions as independent editable vector paths
  remaining.forEach((reg, idx) => {
    const o = cloneDeep(reg.sourcePathObj);
    o.id = createId('obj');
    o.name = `Forma ${idx + 1}`;
    o.parentId = parentGroup ? parentGroup.id : null;
    o.artboardId = artboardId;
    o.layerId = layerId;
    createdObjects.push(o);
  });

  if (action === 'merge') {
    let styleReg = picked[0];
    if (cfg.colorSource === 'last') styleReg = picked[picked.length - 1];
    const fillToUse = cfg.colorSource === 'custom'
      ? createDefaultFill(cfg.customColor || '#7C6EF7', 'solid')
      : cloneDeep(styleReg.fill || createDefaultFill('#7C6EF7', 'solid'));
    const strokeToUse = cloneDeep(styleReg.stroke || createDefaultStroke('#000000', 0));

    let mergedObjects = [];
    if (picked.length === 1) {
      const single = cloneDeep(picked[0].sourcePathObj);
      single.id = createId('obj');
      single.name = 'Forma Construída';
      single.fill = fillToUse;
      single.stroke = strokeToUse;
      single.parentId = parentGroup ? parentGroup.id : null;
      single.artboardId = artboardId;
      single.layerId = layerId;
      mergedObjects = [single];
    } else {
      const unionShapes = evaluateMultiBooleanWorldShapes(
        picked.map((r) => r.shape),
        'unite',
        1.0
      );
      const refProto = {
        ...cloneDeep(picked[0].sourcePathObj),
        fill: fillToUse,
        stroke: strokeToUse,
        opacity: styleReg.opacity ?? 1,
        blendMode: styleReg.blendMode || 'normal',
        artboardId,
        layerId,
        parentId: parentGroup ? parentGroup.id : null,
      };
      unionShapes.forEach((sh) => {
        if (!sh.loops || sh.loops.length === 0) return;
        const built = worldLoopsToPathObject(nextDoc, refProto, sh.loops, 'Forma Construída');
        if (built) {
          built.fill = cloneDeep(fillToUse);
          built.stroke = cloneDeep(strokeToUse);
          built.parentId = parentGroup ? parentGroup.id : null;
          built.artboardId = artboardId;
          built.layerId = layerId;
          mergedObjects.push(built);
        }
      });
    }

    createdObjects.push(...mergedObjects);
    const mergedIds = mergedObjects.map((o) => o.id);

    createdObjects.forEach((o) => {
      nextDoc.objects[o.id] = o;
      createdIds.push(o.id);
    });

    if (parentGroup) {
      const pos = insertIdx >= 0 ? insertIdx : parentGroup.childIds.length;
      parentGroup.childIds.splice(pos, 0, ...createdIds);
    } else if (targetLayer) {
      const pos = insertIdx >= 0 ? insertIdx : targetLayer.objectIds.length;
      targetLayer.objectIds.splice(pos, 0, ...createdIds);
    }

    removeIdsCleanly(nextDoc, analysis.sourceTopIds);

    return {
      ok: true,
      action: 'merge',
      label: `Construtor de Formas: unir ${picked.length} região(ões)`,
      nextDoc,
      selectedIds: createdIds,
      mergedIds,
      message: picked.length > 1
        ? `${picked.length} regiões unidas em ${mergedObjects.length} forma(s).`
        : 'Cor/estilo aplicado à região.',
    };
  }

  // action === 'erase'
  createdObjects.forEach((o) => {
    nextDoc.objects[o.id] = o;
    createdIds.push(o.id);
  });
  if (parentGroup) {
    const pos = insertIdx >= 0 ? insertIdx : parentGroup.childIds.length;
    parentGroup.childIds.splice(pos, 0, ...createdIds);
  } else if (targetLayer) {
    const pos = insertIdx >= 0 ? insertIdx : targetLayer.objectIds.length;
    targetLayer.objectIds.splice(pos, 0, ...createdIds);
  }
  removeIdsCleanly(nextDoc, analysis.sourceTopIds);

  return {
    ok: true,
    action: 'erase',
    label: `Construtor de Formas: remover ${picked.length} região(ões)`,
    nextDoc,
    selectedIds: createdIds,
    mergedIds: [],
    message: `${picked.length} região(ões) removida(s).`,
  };
}
