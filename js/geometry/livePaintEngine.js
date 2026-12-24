import { cloneDeep, createDefaultFill } from '../core/objectManager.js';
import { dist } from './math.js';
import { executePathfinderOperation } from './pathfinderEngine.js';
import { isPointInWorldShape, leafLocalToWorld, sampleLoopPolygon, shapeFromLoops } from './objectCutterEngine.js';
import { getResolvedSubpaths, shapeToAnchors } from './pathParser.js';

export const LIVE_PAINT_DEFAULT_CONFIG = {
  fillColor: '#38BDF8',
  gapTolerance: 1.5,
};

function computeWorldShape(doc, obj) {
  if (!obj || (obj.kind !== 'path' && obj.kind !== 'shape')) return null;
  const subpaths = obj.kind === 'shape' ? [shapeToAnchors(obj)] : getResolvedSubpaths(obj);
  if (!subpaths?.length) return null;
  const loops = [];
  for (const sp of subpaths) {
    if (!sp.anchors || sp.anchors.length < 2) continue;
    const n = sp.anchors.length;
    const segCount = sp.closed ? n : n - 1;
    const segs = [];
    for (let i = 0; i < segCount; i++) {
      const a0 = sp.anchors[i];
      const a1 = sp.anchors[(i + 1) % n];
      segs.push({
        p0: leafLocalToWorld(doc, obj, a0),
        c1: leafLocalToWorld(doc, obj, a0.outHandle || a0),
        c2: leafLocalToWorld(doc, obj, a1.inHandle || a1),
        p3: leafLocalToWorld(doc, obj, a1),
      });
    }
    if (segs.length >= 2) loops.push(segs);
  }
  return loops.length > 0 ? shapeFromLoops(loops) : null;
}

function polygonCentroid(poly) {
  if (!poly || poly.length === 0) return { x: 0, y: 0 };
  let sx = 0, sy = 0, a2 = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i];
    const q = poly[(i + 1) % poly.length];
    const cross = p.x * q.y - q.x * p.y;
    a2 += cross;
    sx += (p.x + q.x) * cross;
    sy += (p.y + q.y) * cross;
  }
  if (Math.abs(a2) > 1e-4) return { x: sx / (3 * a2), y: sy / (3 * a2) };
  return {
    x: poly.reduce((acc, p) => acc + p.x, 0) / poly.length,
    y: poly.reduce((acc, p) => acc + p.y, 0) / poly.length,
  };
}

function buildSourceSignature(doc, objectIds) {
  return objectIds
    .map((id) => {
      const o = doc?.objects?.[id];
      if (!o) return '';
      const t = o.transform || {};
      const pts = (o.anchors || []).map((a) => `${Math.round(a.x)},${Math.round(a.y)}`).join(';');
      return `${id}:${Math.round(t.x || 0)},${Math.round(t.y || 0)},${Math.round(t.width || 0)},${Math.round(t.height || 0)},${Math.round(t.rotation || 0)}:${pts}`;
    })
    .join('|');
}

function cellKeyFromCenter(cx, cy) {
  return `lp_${Math.round(cx)}_${Math.round(cy)}`;
}

/**
 * Computes closed cell regions formed by overlapping paths/shapes.
 * Stores NO new document objects — returns pure cell descriptors attached as metadata.
 */
export function computeLivePaintCells(doc, sourceIds, options = {}) {
  const safeIds = (sourceIds || []).filter((id) => Boolean(doc?.objects?.[id]));
  if (safeIds.length < 1) {
    return { ok: false, cells: [], sourceSig: '', message: 'Selecione um grupo ou 2+ formas sobrepostas.' };
  }

  // Expand group IDs to their leaf vector children if a single live-paint group is passed
  const expandedIds = [];
  const collectLeaves = (id) => {
    const o = doc.objects[id];
    if (!o) return;
    if (o.kind === 'group') {
      (o.childIds || []).forEach(collectLeaves);
    } else if (o.kind === 'path' || o.kind === 'shape') {
      expandedIds.push(id);
    }
  };
  safeIds.forEach(collectLeaves);

  if (expandedIds.length === 0) {
    return { ok: false, cells: [], sourceSig: '', message: 'Nenhum caminho vetorial encontrado.' };
  }

  const divided = executePathfinderOperation(doc, expandedIds, 'divide', {
    useLayerOrder: true,
    keepOriginals: true,
    groupResult: false,
    useStrokeForUnfilled: true,
    minArea: Math.max(1.5, Number(options.gapTolerance) || 1.5),
  });

  if (!divided.ok || !divided.nextDoc || !divided.selectedIds?.length) {
    return { ok: false, cells: [], sourceSig: buildSourceSignature(doc, expandedIds), message: 'Não foram encontradas regiões fechadas.' };
  }

  const prevCells = options.previousCells || [];
  const cells = [];

  for (const rid of divided.selectedIds) {
    const ro = divided.nextDoc.objects[rid];
    if (!ro) continue;
    const worldShape = computeWorldShape(divided.nextDoc, ro);
    if (!worldShape || !worldShape.loops?.length) continue;
    const poly = sampleLoopPolygon(worldShape.loops[0], 10);
    const center = polygonCentroid(poly);
    const svgD = worldShape.loops
      .map((lp) => {
        const p = sampleLoopPolygon(lp, 10);
        if (p.length < 3) return '';
        return `M ${p.map((pt) => `${pt.x.toFixed(2)} ${pt.y.toFixed(2)}`).join(' L ')} Z`;
      })
      .filter(Boolean)
      .join(' ');

    // Preserve previous painted color by closest centroid match (within 36px)
    let matchedFill = null;
    let bestD = 36;
    for (const prev of prevCells) {
      if (!prev?.fill) continue;
      const d = dist(center, { x: prev.cx, y: prev.cy });
      if (d < bestD) {
        bestD = d;
        matchedFill = cloneDeep(prev.fill);
      }
    }

    cells.push({
      id: cellKeyFromCenter(center.x, center.y),
      cx: center.x,
      cy: center.y,
      d: svgD,
      worldShape,
      fill: matchedFill,
    });
  }

  return {
    ok: cells.length > 0,
    cells,
    sourceIds: expandedIds,
    sourceSig: buildSourceSignature(doc, expandedIds),
    message: `${cells.length} região(ões) detectada(s).`,
  };
}

export function findLivePaintCellAtPoint(cells, worldPt) {
  if (!Array.isArray(cells) || !worldPt) return null;
  for (let i = cells.length - 1; i >= 0; i--) {
    const c = cells[i];
    if (c.worldShape && isPointInWorldShape(worldPt, c.worldShape)) {
      return c;
    }
  }
  return null;
}

/**
 * Stores a painted cell fill inside metadata on the target group/document
 * without destroying or converting the original source paths.
 */
export function applyLivePaintFillToDoc(doc, groupOrIds, cellId, cellsSnapshot, fillInput) {
  const nextDoc = cloneDeep(doc);
  const fillObj = typeof fillInput === 'string'
    ? { ...createDefaultFill('solid'), color: fillInput, opacity: 1 }
    : cloneDeep(fillInput || createDefaultFill('solid'));

  const targetGroupId = typeof groupOrIds === 'string' ? groupOrIds : null;
  const serializedCells = (cellsSnapshot || []).map((c) => ({
    id: c.id,
    cx: c.cx,
    cy: c.cy,
    d: c.d,
    fill: c.id === cellId ? fillObj : (c.fill ? cloneDeep(c.fill) : null),
  }));

  if (targetGroupId && nextDoc.objects?.[targetGroupId]?.kind === 'group') {
    const g = nextDoc.objects[targetGroupId];
    g.livePaint = {
      enabled: true,
      sourceSig: buildSourceSignature(nextDoc, g.childIds || []),
      cells: serializedCells,
    };
  } else {
    if (!nextDoc.livePaintGroups) nextDoc.livePaintGroups = {};
    const ids = Array.isArray(groupOrIds) ? groupOrIds : [groupOrIds].filter(Boolean);
    const key = ids.slice().sort().join('__') || 'default';
    nextDoc.livePaintGroups[key] = {
      sourceIds: ids,
      sourceSig: buildSourceSignature(nextDoc, ids),
      cells: serializedCells,
    };
  }

  return nextDoc;
}

/**
 * Recalculates Live Paint metadata cells whenever any underlying path in a Live Paint group changes.
 */
export function refreshAllLivePaintGroups(doc) {
  if (!doc || !doc.objects) return doc;
  let changed = false;

  for (const obj of Object.values(doc.objects)) {
    if (obj?.kind === 'group' && obj.livePaint?.enabled && Array.isArray(obj.childIds)) {
      const nextSig = buildSourceSignature(doc, obj.childIds);
      if (nextSig !== obj.livePaint.sourceSig) {
        const res = computeLivePaintCells(doc, obj.childIds, {
          previousCells: obj.livePaint.cells || [],
        });
        if (res.ok) {
          obj.livePaint = {
            enabled: true,
            sourceSig: nextSig,
            cells: res.cells.map((c) => ({
              id: c.id,
              cx: c.cx,
              cy: c.cy,
              d: c.d,
              fill: c.fill || null,
            })),
          };
          changed = true;
        }
      }
    }
  }

  if (doc.livePaintGroups && typeof doc.livePaintGroups === 'object') {
    for (const key of Object.keys(doc.livePaintGroups)) {
      const lp = doc.livePaintGroups[key];
      if (!lp?.sourceIds?.length) continue;
      const aliveIds = lp.sourceIds.filter((id) => Boolean(doc.objects[id]));
      if (aliveIds.length === 0) {
        delete doc.livePaintGroups[key];
        changed = true;
        continue;
      }
      const nextSig = buildSourceSignature(doc, aliveIds);
      if (nextSig !== lp.sourceSig) {
        const res = computeLivePaintCells(doc, aliveIds, { previousCells: lp.cells || [] });
        if (res.ok) {
          doc.livePaintGroups[key] = {
            sourceIds: aliveIds,
            sourceSig: nextSig,
            cells: res.cells.map((c) => ({
              id: c.id,
              cx: c.cx,
              cy: c.cy,
              d: c.d,
              fill: c.fill || null,
            })),
          };
          changed = true;
        }
      }
    }
  }

  return changed ? doc : doc;
}
