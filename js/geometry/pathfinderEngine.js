import { createId } from '../core/id.js';
import {
  cloneDeep,
  createDefaultFill,
  createDefaultStroke,
  createPathObject,
} from '../core/objectManager.js';
import { clamp, dist } from './math.js';
import { normalizePathObjectWorld } from './nodeEngine.js';
import {
  applySubpathsToObject,
  getResolvedSubpaths,
  shapeToAnchors,
} from './pathParser.js';
import {
  boxesOverlap,
  computePolygonArea,
  evalSegPoint,
  evalSegTangent,
  extractCutterWorldShapeFromLeaf,
  extractWorldLoopsFromLeaf,
  findMinDistanceToOtherSegments,
  groupLoopsIntoShapes,
  intersectWorldSegments,
  isPointInWorldShape,
  leafLocalToWorld,
  reverseSeg,
  sampleLoopPolygon,
  segBBox,
  shapeFromLoops,
  snapVerticesAndDeduplicate,
  splitSegmentAtParams,
  stitchDirectedEdgesToLoops,
  worldLoopsToPathObject,
  worldToParentChildFrame,
} from './objectCutterEngine.js';
import { applyStrokeToPathInDoc } from './strokeToPathEngine.js';

export const PATHFINDER_DEFAULT_CONFIG = {
  useLayerOrder: true, // true = real z-order (bottom -> top); false = selection order
  keepOriginals: false, // non-destructive: keep source objects
  groupResult: true, // group multi-piece results (divide, trim, merge, crop, outline)
  useStrokeForUnfilled: true, // expand visible stroke for unfilled shapes / lines
  removeStrokesOnTrimMerge: true, // classic Illustrator behavior for Trim / Merge / Crop
  fillRule: 'evenodd', // 'evenodd' | 'nonzero' for compound paths
  minArea: 1.5, // filter microscopic sliver faces (px^2)
};

export const PATHFINDER_SHAPE_MODES = [
  { id: 'unite', label: 'Unir', shortLabel: 'Unir', icon: 'pfUnite', desc: 'Une todas as formas selecionadas em um único contorno' },
  { id: 'minusFront', label: 'Menos Frente', shortLabel: '− Frente', icon: 'pfMinusFront', desc: 'Subtrai os objetos da frente do objeto mais atrás' },
  { id: 'intersect', label: 'Interseção', shortLabel: 'Inters.', icon: 'pfIntersect', desc: 'Mantém apenas a área sobreposta por todos os objetos' },
  { id: 'exclude', label: 'Excluir', shortLabel: 'Excluir', icon: 'pfExclude', desc: 'Exclui áreas de sobreposição par (XOR multi-objeto)' },
];

export const PATHFINDER_OPS = [
  { id: 'divide', label: 'Dividir', shortLabel: 'Dividir', icon: 'pfDivide', desc: 'Divide todas as interseções em regiões independentes' },
  { id: 'trim', label: 'Aparar', shortLabel: 'Aparar', icon: 'pfTrim', desc: 'Remove áreas ocultas abaixo de objetos superiores' },
  { id: 'merge', label: 'Mesclar', shortLabel: 'Mesclar', icon: 'pfMerge', desc: 'Apara áreas ocultas e une regiões da mesma cor' },
  { id: 'crop', label: 'Recortar', shortLabel: 'Recortar', icon: 'pfCrop', desc: 'Recorta os objetos inferiores usando o objeto do topo' },
  { id: 'outline', label: 'Contornar', shortLabel: 'Contorno', icon: 'pfOutline', desc: 'Divide todas as bordas em segmentos de contorno independentes' },
  { id: 'minusBack', label: 'Menos Trás', shortLabel: '− Trás', icon: 'pfMinusBack', desc: 'Subtrai os objetos de trás do objeto mais à frente' },
];

export const PATHFINDER_EXTRAS = [
  { id: 'makeCompound', label: 'Caminho Composto', shortLabel: 'Composto', icon: 'pfCompound', desc: 'Combina formas em um único caminho composto com furos' },
  { id: 'releaseCompound', label: 'Liberar Composto', shortLabel: 'Liberar', icon: 'pfRelease', desc: 'Separa um caminho composto em objetos independentes' },
  { id: 'expandStroke', label: 'Expandir Contorno', shortLabel: 'Cont.→Forma', icon: 'pfExpandStroke', desc: 'Converte a espessura do contorno em forma vetorial fechada' },
];

const OP_LABELS = {
  unite: 'Unir',
  minusFront: 'Menos Frente',
  intersect: 'Interseção',
  exclude: 'Excluir',
  divide: 'Dividir',
  trim: 'Aparar',
  merge: 'Mesclar',
  crop: 'Recortar',
  outline: 'Contornar',
  minusBack: 'Menos Trás',
  makeCompound: 'Caminho Composto',
  releaseCompound: 'Liberar Composto',
  expandStroke: 'Expandir Contorno',
};

/**
 * Returns a list of all leaf vector object IDs in exact paint order (bottom -> top)
 * across all layers on the active artboard (or whole document).
 */
export function collectPaintOrderLeafIds(doc, artboardId = null) {
  const ordered = [];
  const visited = new Set();

  const walkObj = (id) => {
    if (!id || visited.has(id)) return;
    const obj = doc.objects?.[id];
    if (!obj) return;
    visited.add(id);
    if (obj.kind === 'group') {
      (obj.childIds || []).forEach(walkObj);
    } else {
      ordered.push(id);
    }
  };

  const layers = doc.layers || [];
  const orderedLayers = layers.filter((l) => !artboardId || !l.artboardId || l.artboardId === artboardId);
  orderedLayers.forEach((layer) => {
    (layer.objectIds || []).forEach(walkObj);
  });

  // Fallback for any orphaned entries not reached via layers
  Object.keys(doc.objects || {}).forEach((id) => {
    if (!visited.has(id) && doc.objects[id]?.kind !== 'group') {
      ordered.push(id);
    }
  });

  return ordered;
}

/**
 * Expands selected IDs into ordered vector leaf objects (shape / path).
 */
export function expandSelectedToVectorItems(doc, selectedIds, config = {}) {
  const cfg = { ...PATHFINDER_DEFAULT_CONFIG, ...(config || {}) };
  const rawLeafIds = [];
  const sourceTopIds = [];
  const skippedIds = [];
  const seen = new Set();

  const pushLeaf = (id) => {
    if (!id || seen.has(id)) return;
    const obj = doc.objects?.[id];
    if (!obj) return;
    if (obj.kind === 'group') {
      const children = obj.childIds || [];
      children.forEach(pushLeaf);
      return;
    }
    if (obj.kind === 'shape' || obj.kind === 'path') {
      seen.add(id);
      rawLeafIds.push(id);
    } else {
      skippedIds.push(id);
    }
  };

  (selectedIds || []).forEach((id) => {
    const obj = doc.objects?.[id];
    if (!obj) return;
    sourceTopIds.push(id);
    pushLeaf(id);
  });

  let orderedLeafIds = rawLeafIds;
  if (cfg.useLayerOrder) {
    const paintOrder = collectPaintOrderLeafIds(doc);
    const rankMap = new Map(paintOrder.map((id, i) => [id, i]));
    orderedLeafIds = [...rawLeafIds].sort((a, b) => (rankMap.get(a) ?? 0) - (rankMap.get(b) ?? 0));
  }

  const items = [];
  orderedLeafIds.forEach((id) => {
    const obj = doc.objects?.[id];
    if (!obj || !obj.visible) return;
    const shape = cfg.useStrokeForUnfilled
      ? extractCutterWorldShapeFromLeaf(doc, obj)
      : extractWorldLoopsFromLeaf(doc, obj);
    if (shape && shape.segments.length > 0) {
      items.push({ id, obj, shape });
    } else {
      skippedIds.push(id);
    }
  });

  return {
    items,
    orderedLeafIds,
    sourceTopIds,
    skippedIds,
  };
}

/**
 * Inspects selection and returns readiness flags for every Pathfinder action.
 */
export function analyzePathfinderSelection(doc, selectedIds, config = {}) {
  const safeIds = (selectedIds || []).filter((id) => doc?.objects?.[id]);
  const expanded = expandSelectedToVectorItems(doc, safeIds, config);
  const objs = safeIds.map((id) => doc.objects[id]).filter(Boolean);

  const hasCompound = objs.some((o) => o.kind === 'path' && Array.isArray(o.subpaths) && o.subpaths.length > 1);
  const hasExpandableStroke = objs.some((o) => {
    if (o.kind === 'group') return true;
    if (o.kind !== 'shape' && o.kind !== 'path') return false;
    return Number(o.stroke?.width || 0) > 0 && (o.stroke?.opacity ?? 1) > 0;
  });

  return {
    selectedCount: safeIds.length,
    vectorLeafCount: expanded.items.length,
    skippedCount: expanded.skippedIds.length,
    canRunMultiOp: expanded.items.length >= 2,
    canMakeCompound: expanded.orderedLeafIds.length >= 2,
    canReleaseCompound: hasCompound,
    canExpandStroke: hasExpandableStroke,
    bottomName: expanded.items[0]?.obj?.name || null,
    topName: expanded.items[expanded.items.length - 1]?.obj?.name || null,
    items: expanded.items,
  };
}

function getFillSignature(fill) {
  if (!fill || fill.type === 'none') return 'none';
  const op = Number(fill.opacity ?? 1).toFixed(3);
  if (fill.type === 'solid') {
    return `solid:${String(fill.color || '#000000').toLowerCase()}:${op}`;
  }
  if (fill.type === 'linear' || fill.type === 'radial' || fill.type === 'conic') {
    const stops = (fill.gradientStops || [])
      .map((s) => `${Number(s.offset ?? 0).toFixed(3)}:${String(s.color || '').toLowerCase()}:${Number(s.opacity ?? 1).toFixed(3)}`)
      .join('|');
    return `${fill.type}:${Number(fill.gradientAngle ?? 0).toFixed(1)}:${op}:${stops}`;
  }
  if (fill.type === 'pattern') {
    return `pattern:${fill.patternId || fill.patternType || 'default'}:${String(fill.patternColor || '').toLowerCase()}:${op}`;
  }
  return `${fill.type}:${op}`;
}

function getOutlineStrokeColor(obj) {
  if (obj?.fill && obj.fill.type === 'solid' && (obj.fill.opacity ?? 1) > 0 && obj.fill.color && obj.fill.color !== 'none') {
    return obj.fill.color;
  }
  if (obj?.fill && Array.isArray(obj.fill.gradientStops) && obj.fill.gradientStops.length > 0) {
    return obj.fill.gradientStops[0].color || '#38BDF8';
  }
  if (obj?.stroke && Number(obj.stroke.width || 0) > 0 && obj.stroke.color && obj.stroke.color !== 'none') {
    return obj.stroke.color;
  }
  return '#E2E8F0';
}

function filterLoopGroupsByMinArea(loopGroups, minArea) {
  const threshold = Math.max(0.1, Number(minArea ?? 1.5));
  return (loopGroups || []).filter((loops) => {
    if (!loops || loops.length === 0) return false;
    const outerArea = computePolygonArea(sampleLoopPolygon(loops[0]));
    return outerArea >= threshold;
  });
}

/**
 * Splits all segments from a list of WorldShapes against each other (and self-intersections)
 * into a single deduplicated planar edge arrangement.
 * Preserves `ownerIdx` on each segment for operations like Outline.
 */
function buildPlanarArrangement(shapes) {
  const allSegs = [];
  shapes.forEach((sh, ownerIdx) => {
    sh.segments.forEach((s) => {
      allSegs.push({ ...s, box: s.box || segBBox(s), ownerIdx });
    });
  });
  if (allSegs.length === 0) return [];

  // Sort by bounding-box minX for sweep-and-prune intersection culling
  allSegs.sort((a, b) => a.box.minX - b.box.minX);
  const PAD = 0.25;

  const hits = allSegs.map(() => []);
  for (let i = 0; i < allSegs.length; i++) {
    const segI = allSegs[i];
    const boxI = segI.box;
    const maxXI = boxI.maxX + PAD;
    const minYI = boxI.minY - PAD;
    const maxYI = boxI.maxY + PAD;
    for (let j = i + 1; j < allSegs.length; j++) {
      const segJ = allSegs[j];
      const boxJ = segJ.box;
      if (boxJ.minX > maxXI) break;
      if (boxJ.minY > maxYI || boxJ.maxY < minYI) continue;
      const pairHits = intersectWorldSegments(segI, segJ);
      if (pairHits.length > 0) {
        for (const h of pairHits) {
          if (h.ta > 1e-4 && h.ta < 1 - 1e-4) hits[i].push(h.ta);
          if (h.tb > 1e-4 && h.tb < 1 - 1e-4) hits[j].push(h.tb);
        }
      }
    }
  }

  const splitAll = [];
  allSegs.forEach((s, idx) => {
    const pieces = splitSegmentAtParams(s, hits[idx]);
    pieces.forEach((p) => {
      splitAll.push({ ...p, ownerIdx: s.ownerIdx });
    });
  });

  // Sort highest ownerIdx first so deduplicated shared edges keep the topmost shape's color in Outline
  splitAll.sort((a, b) => (b.ownerIdx ?? 0) - (a.ownerIdx ?? 0));
  return snapVerticesAndDeduplicate(splitAll);
}

/**
 * Classifies both sides (left / right) of every segment in a planar arrangement
 * against all shapes, returning an array of side-membership records.
 */
function classifyArrangementSides(uniqueSegs, shapes) {
  const records = new Array(uniqueSegs.length);
  for (let i = 0; i < uniqueSegs.length; i++) {
    const seg = uniqueSegs[i];
    const mid = evalSegPoint(seg, 0.5);
    const tan = evalSegTangent(seg, 0.5);
    const nx = -tan.y;
    const ny = tan.x;
    const minNear = findMinDistanceToOtherSegments(mid, i, uniqueSegs);
    const eps = minNear < 0.16 ? clamp(minNear * 0.25, 0.002, 0.04) : 0.05;
    const pL = { x: mid.x + nx * eps, y: mid.y + ny * eps };
    const pR = { x: mid.x - nx * eps, y: mid.y - ny * eps };

    const leftFlags = new Array(shapes.length);
    const rightFlags = new Array(shapes.length);
    for (let k = 0; k < shapes.length; k++) {
      const sh = shapes[k];
      leftFlags[k] = isPointInWorldShape(pL, sh);
      rightFlags[k] = isPointInWorldShape(pR, sh);
    }

    records[i] = { seg, leftFlags, rightFlags };
  }
  return records;
}

function stitchByPredicate(records, predFn, minArea = 1.5) {
  const directed = [];
  for (let i = 0; i < records.length; i++) {
    const rec = records[i];
    const keepL = Boolean(predFn(rec.leftFlags));
    const keepR = Boolean(predFn(rec.rightFlags));
    if (keepL && !keepR) directed.push(rec.seg);
    else if (!keepL && keepR) directed.push(reverseSeg(rec.seg));
  }
  if (directed.length === 0) return [];
  const rawLoops = stitchDirectedEdgesToLoops(directed);
  return filterLoopGroupsByMinArea(groupLoopsIntoShapes(rawLoops), minArea);
}

/**
 * Evaluates a multi-object boolean mode (`unite`, `minusFront`, `minusBack`, `intersect`, `exclude`)
 * directly on the unified planar arrangement for maximum cubic-Bezier precision.
 */
export function evaluateMultiBooleanWorldShapes(shapes, op, minArea = 1.5) {
  if (!shapes || shapes.length === 0) return [];
  if (shapes.length === 1) return filterLoopGroupsByMinArea([shapes[0].loops], minArea);

  const uniqueSegs = buildPlanarArrangement(shapes);
  const records = classifyArrangementSides(uniqueSegs, shapes);
  const n = shapes.length;

  let pred;
  if (op === 'unite') {
    pred = (flags) => flags.some(Boolean);
  } else if (op === 'minusFront') {
    pred = (flags) => {
      if (!flags[0]) return false;
      for (let i = 1; i < n; i++) {
        if (flags[i]) return false;
      }
      return true;
    };
  } else if (op === 'minusBack') {
    pred = (flags) => {
      if (!flags[n - 1]) return false;
      for (let i = 0; i < n - 1; i++) {
        if (flags[i]) return false;
      }
      return true;
    };
  } else if (op === 'intersect') {
    pred = (flags) => flags.every(Boolean);
  } else if (op === 'exclude') {
    pred = (flags) => {
      let count = 0;
      for (let i = 0; i < n; i++) {
        if (flags[i]) count++;
      }
      return count % 2 === 1;
    };
  } else {
    pred = (flags) => flags.some(Boolean);
  }

  return stitchByPredicate(records, pred, minArea);
}

function createPathfinderGroupObject(children, doc, templateObj, name) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  children.forEach((c) => {
    const t = c.transform || { x: 0, y: 0, width: 0, height: 0 };
    minX = Math.min(minX, t.x);
    minY = Math.min(minY, t.y);
    maxX = Math.max(maxX, t.x + (t.width || 0));
    maxY = Math.max(maxY, t.y + (t.height || 0));
  });
  const gx = isFinite(minX) ? minX : 0;
  const gy = isFinite(minY) ? minY : 0;
  const gw = isFinite(maxX - minX) ? Math.max(2, maxX - minX) : 2;
  const gh = isFinite(maxY - minY) ? Math.max(2, maxY - minY) : 2;

  const groupId = createId('grp');
  children.forEach((c) => {
    c.parentId = groupId;
  });

  return {
    id: groupId,
    name: name || 'Grupo Pathfinder',
    kind: 'group',
    artboardId: templateObj.artboardId,
    layerId: templateObj.layerId,
    parentId: templateObj.parentId || null,
    childIds: children.map((c) => c.id),
    visible: true,
    locked: false,
    expanded: true,
    lockPosition: false,
    lockTransform: false,
    lockAppearance: false,
    lockContent: false,
    lockCanvasSelect: false,
    opacity: 1,
    blendMode: 'normal',
    printable: true,
    exportable: true,
    fill: createDefaultFill('#8B5CF6', 'none'),
    stroke: createDefaultStroke('#E2E8F0', 0),
    transform: {
      x: gx,
      y: gy,
      width: gw,
      height: gh,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      flipX: false,
      flipY: false,
      pivotX: 0.5,
      pivotY: 0.5,
    },
    effects: [],
  };
}

function makeOpenSegmentPathObject(doc, seg, templateObj, color, name) {
  const parentId = templateObj.parentId || null;
  const p0 = worldToParentChildFrame(doc, parentId, seg.p0);
  const p3 = worldToParentChildFrame(doc, parentId, seg.p3);
  const p1 = seg.isCurved ? worldToParentChildFrame(doc, parentId, seg.p1) : null;
  const p2 = seg.isCurved ? worldToParentChildFrame(doc, parentId, seg.p2) : null;

  const anchors = [
    { id: createId('vtx'), x: p0.x, y: p0.y, inHandle: null, outHandle: p1, type: p1 ? 'cusp' : 'corner' },
    { id: createId('vtx'), x: p3.x, y: p3.y, inHandle: p2, outHandle: null, type: p2 ? 'cusp' : 'corner' },
  ];

  const base = createPathObject(anchors, false, templateObj.artboardId, templateObj.layerId, name);
  base.parentId = parentId;
  base.visible = true;
  base.locked = false;
  base.opacity = templateObj.opacity ?? 1;
  base.blendMode = templateObj.blendMode || 'normal';
  base.fill = createDefaultFill('#8B5CF6', 'none');
  const sw = Math.max(1, Number(templateObj.stroke?.width || 0) > 0 ? Number(templateObj.stroke.width) : 1.5);
  base.stroke = {
    ...createDefaultStroke(color, sw),
    lineCap: 'round',
    lineJoin: 'round',
  };
  base.effects = [];
  return normalizePathObjectWorld(base);
}

function buildCompoundPathObject(doc, items, config) {
  const topObj = items[items.length - 1].obj;
  const parentId = topObj.parentId || null;
  const subpaths = [];

  items.forEach(({ obj }) => {
    const subs = obj.kind === 'path' ? getResolvedSubpaths(obj) : [{ id: 'sh', ...shapeToAnchors(obj) }];
    subs.forEach((sp) => {
      if (!sp.anchors || sp.anchors.length < 2) return;
      const worldAnchors = sp.anchors.map((a) => {
        const pt = worldToParentChildFrame(doc, parentId, leafLocalToWorld(doc, obj, a));
        const inH = a.inHandle ? worldToParentChildFrame(doc, parentId, leafLocalToWorld(doc, obj, a.inHandle)) : null;
        const outH = a.outHandle ? worldToParentChildFrame(doc, parentId, leafLocalToWorld(doc, obj, a.outHandle)) : null;
        return {
          id: createId('vtx'),
          x: pt.x,
          y: pt.y,
          inHandle: inH,
          outHandle: outH,
          type: a.type || ((inH || outH) ? 'cusp' : 'corner'),
        };
      });
      subpaths.push({
        id: createId('sub'),
        closed: Boolean(sp.closed),
        anchors: worldAnchors,
      });
    });
  });

  if (subpaths.length === 0) return null;

  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  subpaths.forEach((sp) => {
    sp.anchors.forEach((a) => {
      minX = Math.min(minX, a.x); minY = Math.min(minY, a.y);
      maxX = Math.max(maxX, a.x); maxY = Math.max(maxY, a.y);
      if (a.inHandle) {
        minX = Math.min(minX, a.inHandle.x); minY = Math.min(minY, a.inHandle.y);
        maxX = Math.max(maxX, a.inHandle.x); maxY = Math.max(maxY, a.inHandle.y);
      }
      if (a.outHandle) {
        minX = Math.min(minX, a.outHandle.x); minY = Math.min(minY, a.outHandle.y);
        maxX = Math.max(maxX, a.outHandle.x); maxY = Math.max(maxY, a.outHandle.y);
      }
    });
  });

  const base = createPathObject(subpaths[0].anchors, subpaths[0].closed, topObj.artboardId, topObj.layerId, 'Caminho Composto');
  base.parentId = parentId;
  base.opacity = topObj.opacity ?? 1;
  base.blendMode = topObj.blendMode || 'normal';
  base.fill = cloneDeep(topObj.fill || createDefaultFill('#8B5CF6', 'solid'));
  base.stroke = cloneDeep(topObj.stroke || createDefaultStroke('#E2E8F0', 0));
  base.effects = cloneDeep(topObj.effects || []);
  base.fillRule = config.fillRule === 'nonzero' ? 'nonzero' : 'evenodd';

  if (isFinite(minX)) {
    const localSubs = subpaths.map((sp) => ({
      ...sp,
      anchors: sp.anchors.map((a) => ({
        ...a,
        x: a.x - minX,
        y: a.y - minY,
        inHandle: a.inHandle ? { x: a.inHandle.x - minX, y: a.inHandle.y - minY } : null,
        outHandle: a.outHandle ? { x: a.outHandle.x - minX, y: a.outHandle.y - minY } : null,
      })),
    }));
    const applied = applySubpathsToObject(base, localSubs);
    applied.transform = {
      ...applied.transform,
      x: minX,
      y: minY,
      width: Math.max(2, maxX - minX),
      height: Math.max(2, maxY - minY),
    };
    return normalizePathObjectWorld(applied);
  }
  return base;
}

function removeObjectsFromDoc(nextDoc, idsToRemove) {
  const removeSet = new Set(idsToRemove);
  const visited = new Set();

  const collectTree = (id) => {
    if (!id || visited.has(id)) return;
    const obj = nextDoc.objects[id];
    if (!obj) return;
    visited.add(id);
    removeSet.add(id);
    if (obj.kind === 'group') {
      (obj.childIds || []).forEach(collectTree);
    }
  };

  Array.from(removeSet).forEach(collectTree);

  removeSet.forEach((id) => {
    const obj = nextDoc.objects[id];
    if (obj?.parentId && nextDoc.objects[obj.parentId]?.kind === 'group') {
      const grp = nextDoc.objects[obj.parentId];
      grp.childIds = (grp.childIds || []).filter((cid) => !removeSet.has(cid));
    }
    delete nextDoc.objects[id];
  });

  (nextDoc.layers || []).forEach((layer) => {
    layer.objectIds = (layer.objectIds || []).filter((oid) => !removeSet.has(oid));
  });

  // Clean up any groups left empty after leaf removal
  let cleaned = true;
  while (cleaned) {
    cleaned = false;
    Object.values(nextDoc.objects).forEach((obj) => {
      if (obj.kind === 'group' && (!obj.childIds || obj.childIds.length === 0)) {
        const gid = obj.id;
        if (obj.parentId && nextDoc.objects[obj.parentId]?.kind === 'group') {
          nextDoc.objects[obj.parentId].childIds = nextDoc.objects[obj.parentId].childIds.filter((cid) => cid !== gid);
        }
        (nextDoc.layers || []).forEach((layer) => {
          layer.objectIds = (layer.objectIds || []).filter((oid) => oid !== gid);
        });
        delete nextDoc.objects[gid];
        cleaned = true;
      }
    });
  }
}

function insertResultsIntoDoc(nextDoc, createdObjects, anchorObj, sourceTopIds, keepOriginals) {
  const parentGroup = !keepOriginals && anchorObj.parentId && nextDoc.objects[anchorObj.parentId]?.kind === 'group'
    ? nextDoc.objects[anchorObj.parentId]
    : null;
  const layer = nextDoc.layers.find((l) => l.id === anchorObj.layerId) ?? nextDoc.layers[0];

  const insertIdx = parentGroup
    ? parentGroup.childIds.indexOf(anchorObj.id)
    : (layer ? layer.objectIds.indexOf(anchorObj.id) : -1);

  const createdIds = [];
  createdObjects.forEach((o) => {
    if (!parentGroup) o.parentId = null;
    nextDoc.objects[o.id] = o;
    createdIds.push(o.id);
  });

  if (parentGroup) {
    const pos = insertIdx >= 0 ? insertIdx + (keepOriginals ? 1 : 0) : parentGroup.childIds.length;
    parentGroup.childIds.splice(pos, 0, ...createdIds);
  } else if (layer) {
    const pos = insertIdx >= 0 ? insertIdx + (keepOriginals ? 1 : 0) : layer.objectIds.length;
    layer.objectIds.splice(pos, 0, ...createdIds);
  }

  if (!keepOriginals) {
    removeObjectsFromDoc(nextDoc, sourceTopIds);
  }

  return createdIds;
}

/**
 * Computes resulting vector objects for any Pathfinder operation without mutating `doc`.
 * Returns `{ ok, op, label, nextDoc, selectedIds, createdCount, message }`.
 */
export function executePathfinderOperation(doc, selectedIds, op, options = {}) {
  const cfg = { ...PATHFINDER_DEFAULT_CONFIG, ...(options || {}) };
  const label = OP_LABELS[op] || 'Pathfinder';

  if (!doc || !selectedIds || selectedIds.length === 0) {
    return { ok: false, op, label, message: 'Selecione ao menos um objeto vetorial.' };
  }

  // Extra 1: Expand Stroke (delegates to existing strokeToPathEngine)
  if (op === 'expandStroke') {
    const res = applyStrokeToPathInDoc(doc, selectedIds);
    if (!res || !res.changedCount) {
      return { ok: false, op, label, message: 'Nenhum objeto selecionado possui contorno expandível.' };
    }
    return {
      ok: true,
      op,
      label,
      nextDoc: res.nextDoc,
      selectedIds: res.createdIds || selectedIds,
      createdCount: res.changedCount,
      message: `${res.changedCount} contorno(s) convertido(s) em forma.`,
    };
  }

  // Extra 2: Release Compound Path
  if (op === 'releaseCompound') {
    const compounds = selectedIds
      .map((id) => doc.objects?.[id])
      .filter((o) => o && o.kind === 'path' && Array.isArray(o.subpaths) && o.subpaths.length > 1);
    if (compounds.length === 0) {
      return { ok: false, op, label, message: 'Selecione um caminho composto (com múltiplos subcaminhos) para liberar.' };
    }
    const nextDoc = cloneDeep(doc);
    const createdIds = [];
    compounds.forEach((comp) => {
      const parentGroup = comp.parentId && nextDoc.objects[comp.parentId]?.kind === 'group' ? nextDoc.objects[comp.parentId] : null;
      const layer = nextDoc.layers.find((l) => l.id === comp.layerId) ?? nextDoc.layers[0];
      const idx = parentGroup ? parentGroup.childIds.indexOf(comp.id) : (layer ? layer.objectIds.indexOf(comp.id) : -1);

      const pieces = [];
      comp.subpaths.forEach((sp, sIdx) => {
        if (!sp.anchors || sp.anchors.length < 2) return;
        const worldAnchors = sp.anchors.map((a) => {
          const pt = worldToParentChildFrame(doc, comp.parentId || null, leafLocalToWorld(doc, comp, a));
          const inH = a.inHandle ? worldToParentChildFrame(doc, comp.parentId || null, leafLocalToWorld(doc, comp, a.inHandle)) : null;
          const outH = a.outHandle ? worldToParentChildFrame(doc, comp.parentId || null, leafLocalToWorld(doc, comp, a.outHandle)) : null;
          return {
            id: createId('vtx'),
            x: pt.x,
            y: pt.y,
            inHandle: inH,
            outHandle: outH,
            type: a.type || 'corner',
          };
        });
        const piece = createPathObject(worldAnchors, Boolean(sp.closed), comp.artboardId, comp.layerId, `${comp.name} ${sIdx + 1}`);
        piece.parentId = comp.parentId || null;
        piece.opacity = comp.opacity ?? 1;
        piece.blendMode = comp.blendMode || 'normal';
        piece.fill = cloneDeep(comp.fill || createDefaultFill('#8B5CF6', 'solid'));
        piece.stroke = cloneDeep(comp.stroke || createDefaultStroke('#E2E8F0', 0));
        piece.effects = cloneDeep(comp.effects || []);
        const norm = normalizePathObjectWorld(piece);
        nextDoc.objects[norm.id] = norm;
        pieces.push(norm.id);
        createdIds.push(norm.id);
      });

      if (parentGroup) {
        if (idx >= 0) parentGroup.childIds.splice(idx, 1, ...pieces);
        else parentGroup.childIds.push(...pieces);
      } else if (layer) {
        if (idx >= 0) layer.objectIds.splice(idx, 1, ...pieces);
        else layer.objectIds.push(...pieces);
      }
      delete nextDoc.objects[comp.id];
    });
    return {
      ok: true,
      op,
      label,
      nextDoc,
      selectedIds: createdIds,
      createdCount: createdIds.length,
      message: `Caminho composto liberado em ${createdIds.length} objetos.`,
    };
  }

  // Extra 3: Make Compound Path (supports shapes & open/closed paths)
  if (op === 'makeCompound') {
    const expanded = expandSelectedToVectorItems(doc, selectedIds, { ...cfg, useStrokeForUnfilled: false });
    const rawItems = expanded.orderedLeafIds.map((id) => ({ id, obj: doc.objects[id] })).filter((it) => it.obj);
    if (rawItems.length < 2) {
      return { ok: false, op, label, message: 'Selecione ao menos 2 formas ou caminhos para criar um caminho composto.' };
    }
    const nextDoc = cloneDeep(doc);
    const compoundObj = buildCompoundPathObject(doc, rawItems, cfg);
    if (!compoundObj) {
      return { ok: false, op, label, message: 'Não foi possível criar o caminho composto.' };
    }
    const anchorObj = rawItems[rawItems.length - 1].obj;
    const inserted = insertResultsIntoDoc(nextDoc, [compoundObj], anchorObj, expanded.orderedLeafIds.concat(expanded.sourceTopIds), cfg.keepOriginals);
    return {
      ok: true,
      op,
      label,
      nextDoc,
      selectedIds: inserted,
      createdCount: inserted.length,
      message: `Caminho composto criado com ${compoundObj.subpaths?.length || 1} subcaminhos.`,
    };
  }

  // All geometric multi-object Pathfinder operations require >= 2 valid vector items
  const expanded = expandSelectedToVectorItems(doc, selectedIds, cfg);
  const { items, orderedLeafIds, sourceTopIds } = expanded;
  if (items.length < 2) {
    return { ok: false, op, label, message: 'Selecione ao menos 2 formas ou caminhos vetoriais válidos.' };
  }

  const shapes = items.map((it) => it.shape);
  const topItem = items[items.length - 1];
  const bottomItem = items[0];
  const removeIds = Array.from(new Set([...orderedLeafIds, ...sourceTopIds]));
  const resultObjects = [];
  let anchorObj = topItem.obj;

  // --- SHAPE MODES ---
  if (op === 'unite' || op === 'minusFront' || op === 'minusBack' || op === 'intersect' || op === 'exclude') {
    const groups = evaluateMultiBooleanWorldShapes(shapes, op, cfg.minArea);
    if (groups.length === 0) {
      return { ok: false, op, label, message: `A operação "${label}" resultou em geometria vazia.` };
    }
    const templateObj = (op === 'minusFront' || op === 'unite') ? bottomItem.obj : topItem.obj;
    // In Illustrator, Unite takes topmost style, Minus Front takes bottommost, Minus Back takes topmost
    const styleOwner = op === 'minusFront' ? bottomItem.obj : topItem.obj;
    anchorObj = templateObj;

    groups.forEach((worldLoops, idx) => {
      const obj = worldLoopsToPathObject(
        doc,
        styleOwner,
        worldLoops,
        createId('obj'),
        groups.length > 1 ? `${label} ${idx + 1}` : label
      );
      resultObjects.push(obj);
    });
  }

  // --- DIVIDE ---
  else if (op === 'divide') {
    const uniqueSegs = buildPlanarArrangement(shapes);
    const records = classifyArrangementSides(uniqueSegs, shapes);

    // Collect distinct non-empty membership masks
    const maskSet = new Set();
    const recordMasks = records.map((r) => {
      const ml = r.leftFlags.map((b) => (b ? '1' : '0')).join('');
      const mr = r.rightFlags.map((b) => (b ? '1' : '0')).join('');
      if (ml.includes('1')) maskSet.add(ml);
      if (mr.includes('1')) maskSet.add(mr);
      return { seg: r.seg, ml, mr };
    });

    const sortedMasks = Array.from(maskSet).sort((a, b) => {
      // Paint roughly bottom-to-top using topmost active bit
      return b.lastIndexOf('1') - a.lastIndexOf('1');
    }).reverse();

    let pieceIdx = 1;
    sortedMasks.forEach((mask) => {
      const directed = [];
      for (let i = 0; i < recordMasks.length; i++) {
        const rm = recordMasks[i];
        const inL = rm.ml === mask;
        const inR = rm.mr === mask;
        if (inL && !inR) directed.push(rm.seg);
        else if (!inL && inR) directed.push(reverseSeg(rm.seg));
      }
      if (directed.length === 0) return;
      const groups = filterLoopGroupsByMinArea(groupLoopsIntoShapes(stitchDirectedEdgesToLoops(directed)), cfg.minArea);
      const topOwnerIdx = mask.lastIndexOf('1');
      const styleOwner = items[topOwnerIdx]?.obj || topItem.obj;

      groups.forEach((worldLoops) => {
        const piece = worldLoopsToPathObject(
          doc,
          styleOwner,
          worldLoops,
          createId('obj'),
          `Divisão ${pieceIdx++}`
        );
        resultObjects.push(piece);
      });
    });

    if (resultObjects.length === 0) {
      return { ok: false, op, label, message: 'Não foram encontradas regiões para dividir.' };
    }
  }

  // --- TRIM & MERGE ---
  else if (op === 'trim' || op === 'merge') {
    const uniqueSegs = buildPlanarArrangement(shapes);
    const records = classifyArrangementSides(uniqueSegs, shapes);
    const n = shapes.length;

    // Collect visible loop groups per object index k (where k is the topmost shape covering the region)
    const rawPieces = [];
    for (let k = 0; k < n; k++) {
      const groups = stitchByPredicate(
        records,
        (flags) => {
          if (!flags[k]) return false;
          for (let j = k + 1; j < n; j++) {
            if (flags[j]) return false;
          }
          return true;
        },
        cfg.minArea
      );
      groups.forEach((worldLoops) => {
        rawPieces.push({ k, obj: items[k].obj, worldLoops, fillSig: getFillSignature(items[k].obj.fill) });
      });
    }

    if (rawPieces.length === 0) {
      return { ok: false, op, label, message: `A operação "${label}" resultou em geometria vazia.` };
    }

    if (op === 'trim') {
      rawPieces.forEach((p, idx) => {
        const outObj = worldLoopsToPathObject(
          doc,
          p.obj,
          p.worldLoops,
          createId('obj'),
          `Aparado ${idx + 1}`
        );
        if (cfg.removeStrokesOnTrimMerge && outObj.stroke) {
          outObj.stroke.width = 0;
        }
        resultObjects.push(outObj);
      });
    } else {
      // Merge: combine all visible regions sharing the same fill signature
      const byFill = new Map();
      rawPieces.forEach((p) => {
        if (!byFill.has(p.fillSig)) byFill.set(p.fillSig, []);
        byFill.get(p.fillSig).push(p);
      });

      let mIdx = 1;
      byFill.forEach((entries) => {
        const styleOwner = entries[entries.length - 1].obj;
        if (entries.length === 1) {
          const outObj = worldLoopsToPathObject(
            doc,
            styleOwner,
            entries[0].worldLoops,
            createId('obj'),
            `Mesclado ${mIdx++}`
          );
          if (cfg.removeStrokesOnTrimMerge && outObj.stroke) outObj.stroke.width = 0;
          resultObjects.push(outObj);
        } else {
          const subShapes = entries.map((e) => shapeFromLoops(e.worldLoops, 'evenodd'));
          const mergedGroups = evaluateMultiBooleanWorldShapes(subShapes, 'unite', cfg.minArea);
          mergedGroups.forEach((worldLoops) => {
            const outObj = worldLoopsToPathObject(
              doc,
              styleOwner,
              worldLoops,
              createId('obj'),
              `Mesclado ${mIdx++}`
            );
            if (cfg.removeStrokesOnTrimMerge && outObj.stroke) outObj.stroke.width = 0;
            resultObjects.push(outObj);
          });
        }
      });
    }
  }

  // --- CROP ---
  else if (op === 'crop') {
    const uniqueSegs = buildPlanarArrangement(shapes);
    const records = classifyArrangementSides(uniqueSegs, shapes);
    const topIdx = shapes.length - 1;
    let cIdx = 1;

    for (let k = 0; k < topIdx; k++) {
      const groups = stitchByPredicate(
        records,
        (flags) => {
          if (!flags[k] || !flags[topIdx]) return false;
          for (let j = k + 1; j < topIdx; j++) {
            if (flags[j]) return false;
          }
          return true;
        },
        cfg.minArea
      );
      groups.forEach((worldLoops) => {
        const outObj = worldLoopsToPathObject(
          doc,
          items[k].obj,
          worldLoops,
          createId('obj'),
          `Recortado ${cIdx++}`
        );
        if (cfg.removeStrokesOnTrimMerge && outObj.stroke) {
          outObj.stroke.width = 0;
        }
        resultObjects.push(outObj);
      });
    }

    if (resultObjects.length === 0) {
      return { ok: false, op, label, message: 'O objeto do topo não se sobrepõe aos objetos inferiores.' };
    }
  }

  // --- OUTLINE ---
  else if (op === 'outline') {
    const uniqueSegs = buildPlanarArrangement(shapes);
    if (uniqueSegs.length === 0) {
      return { ok: false, op, label, message: 'Não há segmentos de contorno para gerar.' };
    }
    uniqueSegs.forEach((seg, idx) => {
      if (!seg.isCurved && dist(seg.p0, seg.p3) < 0.15) return;
      const owner = items[seg.ownerIdx]?.obj || topItem.obj;
      const strokeColor = getOutlineStrokeColor(owner);
      const lineObj = makeOpenSegmentPathObject(doc, seg, owner, strokeColor, `Contorno ${idx + 1}`);
      resultObjects.push(lineObj);
    });
    if (resultObjects.length === 0) {
      return { ok: false, op, label, message: 'Nenhum segmento de contorno válido encontrado.' };
    }
  }

  else {
    return { ok: false, op, label, message: `Operação desconhecida: ${op}` };
  }

  // Wrap multi-piece outputs in a group when requested (divide, trim, merge, crop, outline)
  const shouldGroup = cfg.groupResult && resultObjects.length > 1 && ['divide', 'trim', 'merge', 'crop', 'outline'].includes(op);
  const finalCreated = shouldGroup
    ? [createPathfinderGroupObject(resultObjects, doc, anchorObj, `${label} (${resultObjects.length})`), ...resultObjects]
    : resultObjects;
  const topInserted = shouldGroup ? [finalCreated[0]] : resultObjects;

  const nextDoc = cloneDeep(doc);
  if (shouldGroup) {
    // Store children in objects map directly; only the group gets attached to layer/parent
    resultObjects.forEach((child) => {
      nextDoc.objects[child.id] = child;
    });
  }

  const insertedTopIds = insertResultsIntoDoc(
    nextDoc,
    topInserted,
    anchorObj,
    removeIds,
    cfg.keepOriginals
  );

  return {
    ok: true,
    op,
    label,
    nextDoc,
    selectedIds: insertedTopIds,
    createdCount: resultObjects.length,
    grouped: shouldGroup,
    message: shouldGroup
      ? `${label}: ${resultObjects.length} partes agrupadas.`
      : `${label}: ${resultObjects.length} objeto(s) criado(s).`,
  };
}
