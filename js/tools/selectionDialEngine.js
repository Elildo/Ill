import { cloneDeep, createDefaultStroke } from '../core/objectManager.js';
import { clamp } from '../geometry/math.js';
import { applyCornerStyle, inspectPathCorners } from '../geometry/nodeEngine.js';
import { applySubpathsToObject, getSubpaths } from '../geometry/pathParser.js';

export const SELECTION_DIAL_PROPS = [
  {
    id: 'x',
    label: 'X',
    shortLabel: 'X',
    fullLabel: 'Posição X',
    unit: 'px',
    step: 1,
    degPerUnit: 1.5,
    min: -50000,
    max: 50000,
    decimals: 0,
    bounded: false,
    resetValue: null,
    transformOnly: true,
    commitLabel: 'Ajustar X',
  },
  {
    id: 'y',
    label: 'Y',
    shortLabel: 'Y',
    fullLabel: 'Posição Y',
    unit: 'px',
    step: 1,
    degPerUnit: 1.5,
    min: -50000,
    max: 50000,
    decimals: 0,
    bounded: false,
    resetValue: null,
    transformOnly: true,
    commitLabel: 'Ajustar Y',
  },
  {
    id: 'width',
    label: 'Largura',
    shortLabel: 'Larg',
    fullLabel: 'Largura',
    unit: 'px',
    step: 1,
    degPerUnit: 1.5,
    min: 2,
    max: 50000,
    decimals: 0,
    bounded: false,
    resetValue: null,
    transformOnly: false,
    commitLabel: 'Ajustar largura',
  },
  {
    id: 'height',
    label: 'Altura',
    shortLabel: 'Alt',
    fullLabel: 'Altura',
    unit: 'px',
    step: 1,
    degPerUnit: 1.5,
    min: 2,
    max: 50000,
    decimals: 0,
    bounded: false,
    resetValue: null,
    transformOnly: false,
    commitLabel: 'Ajustar altura',
  },
  {
    id: 'scale',
    label: 'Escala %',
    shortLabel: 'Esc%',
    fullLabel: 'Escala Proporcional',
    unit: '%',
    step: 1,
    degPerUnit: 1.8,
    min: 5,
    max: 2000,
    decimals: 0,
    bounded: false,
    resetValue: 100,
    transformOnly: false,
    commitLabel: 'Escalar objeto',
  },
  {
    id: 'rotation',
    label: 'Rotação',
    shortLabel: 'Rot',
    fullLabel: 'Rotação',
    unit: '°',
    step: 1,
    degPerUnit: 1,
    min: -36000,
    max: 36000,
    decimals: 0,
    bounded: false,
    resetValue: 0,
    transformOnly: true,
    commitLabel: 'Rotacionar objeto',
  },
  {
    id: 'opacity',
    label: 'Opacidade',
    shortLabel: 'Opac',
    fullLabel: 'Opacidade',
    unit: '%',
    step: 1,
    degPerUnit: 1.8,
    min: 0,
    max: 100,
    decimals: 0,
    bounded: true,
    resetValue: 100,
    transformOnly: false,
    commitLabel: 'Ajustar opacidade',
  },
  {
    id: 'strokeWidth',
    label: 'Traçado',
    shortLabel: 'Borda',
    fullLabel: 'Espessura do Traçado',
    unit: 'px',
    step: 0.5,
    degPerUnit: 4.5,
    min: 0,
    max: 200,
    decimals: 1,
    bounded: true,
    resetValue: 0,
    transformOnly: false,
    commitLabel: 'Ajustar traçado',
  },
  {
    id: 'cornerRadius',
    label: 'Raio',
    shortLabel: 'Raio',
    fullLabel: 'Raio dos Cantos',
    unit: 'px',
    step: 1,
    degPerUnit: 2.5,
    min: 0,
    max: 300,
    decimals: 0,
    bounded: true,
    resetValue: 0,
    transformOnly: false,
    commitLabel: 'Ajustar raio dos cantos',
  },
  {
    id: 'spacingH',
    label: 'Dist. H',
    shortLabel: 'Dist H',
    fullLabel: 'Distância Horizontal entre objetos',
    unit: 'px',
    step: 1,
    degPerUnit: 1.2,
    min: -5000,
    max: 50000,
    decimals: 0,
    bounded: false,
    resetValue: 0,
    transformOnly: true,
    minSelection: 2,
    commitLabel: 'Ajustar distância horizontal',
  },
  {
    id: 'spacingV',
    label: 'Dist. V',
    shortLabel: 'Dist V',
    fullLabel: 'Distância Vertical entre objetos',
    unit: 'px',
    step: 1,
    degPerUnit: 1.2,
    min: -5000,
    max: 50000,
    decimals: 0,
    bounded: false,
    resetValue: 0,
    transformOnly: true,
    minSelection: 2,
    commitLabel: 'Ajustar distância vertical',
  },
];

const PROP_MAP = new Map(SELECTION_DIAL_PROPS.map((p) => [p.id, p]));

export function getSelectionDialPropMeta(propId) {
  return PROP_MAP.get(propId) || SELECTION_DIAL_PROPS[0];
}

export function normalizeSelectionDialProps(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const id of list) {
    if (PROP_MAP.has(id) && !seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  return out;
}

export function resolveActiveSelectionDialProp(checkedProps, activeProp) {
  const valid = normalizeSelectionDialProps(checkedProps);
  if (valid.length === 0) return null;
  if (activeProp && valid.includes(activeProp)) return activeProp;
  return valid[0];
}

export function isObjectEditableForDialProp(obj, propId) {
  if (!obj) return false;
  if (propId === 'strokeWidth') {
    return obj.kind === 'shape' || obj.kind === 'path' || obj.kind === 'text';
  }
  if (propId === 'cornerRadius') {
    if (obj.kind === 'shape') {
      return obj.shapeKind === 'rect' || obj.shapeKind === 'roundedRect';
    }
    if (obj.kind === 'path') {
      return inspectPathCorners(obj).length > 0;
    }
    return false;
  }
  return true;
}

function getAxisRect(obj, axis) {
  const tr = obj?.transform || {};
  const x = Number(tr.x) || 0;
  const y = Number(tr.y) || 0;
  const w = Number(tr.width) || 0;
  const h = Number(tr.height) || 0;
  if (axis === 'x') {
    return {
      start: x,
      end: x + w,
      size: w,
      center: x + w * 0.5,
      crossStart: y,
      crossEnd: y + h,
      crossSize: h,
      crossCenter: y + h * 0.5,
    };
  }
  return {
    start: y,
    end: y + h,
    size: h,
    center: y + h * 0.5,
    crossStart: x,
    crossEnd: x + w,
    crossSize: w,
    crossCenter: x + w * 0.5,
  };
}

/**
 * Finds immediate previous/next neighbors along `axis` ('x' = left/right, 'y' = top/bottom)
 * among objects whose perpendicular projections overlap.
 */
function buildAxisNeighborGraph(objs, axis) {
  const items = objs.map((obj) => ({ obj, id: obj.id, rect: getAxisRect(obj, axis) }));
  // Sort ascending along primary axis so previous neighbors are always processed first
  items.sort((a, b) => {
    if (Math.abs(a.rect.center - b.rect.center) > 1e-4) return a.rect.center - b.rect.center;
    if (Math.abs(a.rect.start - b.rect.start) > 1e-4) return a.rect.start - b.rect.start;
    return String(a.id || '').localeCompare(String(b.id || ''));
  });

  const prevById = new Map();
  const nextById = new Map();
  const pairs = [];

  for (let i = 0; i < items.length; i++) {
    const cur = items[i];
    let bestPrev = null;
    let bestPrevScore = -Infinity;
    let bestPrevCrossDist = Infinity;

    let bestNext = null;
    let bestNextScore = Infinity;
    let bestNextCrossDist = Infinity;

    for (let j = 0; j < items.length; j++) {
      if (i === j) continue;
      const cand = items[j];
      const overlap =
        Math.min(cur.rect.crossEnd, cand.rect.crossEnd) -
        Math.max(cur.rect.crossStart, cand.rect.crossStart);
      if (overlap <= 0.5) continue;

      const crossDist = Math.abs(cur.rect.crossCenter - cand.rect.crossCenter);

      // Left / Top neighbor
      if (cand.rect.center < cur.rect.center - 1e-3) {
        if (
          cand.rect.end > bestPrevScore + 1e-3 ||
          (Math.abs(cand.rect.end - bestPrevScore) <= 1e-3 && crossDist < bestPrevCrossDist)
        ) {
          bestPrev = cand;
          bestPrevScore = cand.rect.end;
          bestPrevCrossDist = crossDist;
        }
      }
      // Right / Bottom neighbor
      if (cand.rect.center > cur.rect.center + 1e-3) {
        if (
          cand.rect.start < bestNextScore - 1e-3 ||
          (Math.abs(cand.rect.start - bestNextScore) <= 1e-3 && crossDist < bestNextCrossDist)
        ) {
          bestNext = cand;
          bestNextScore = cand.rect.start;
          bestNextCrossDist = crossDist;
        }
      }
    }

    if (bestPrev) {
      prevById.set(cur.id, bestPrev);
      pairs.push({
        prev: bestPrev,
        cur,
        gap: cur.rect.start - bestPrev.rect.end,
      });
    }
    if (bestNext) {
      nextById.set(cur.id, bestNext);
    }
  }

  return { items, prevById, nextById, pairs };
}

export function getSelectedObjectsList(doc, selectedIds) {
  if (!doc || !Array.isArray(selectedIds) || selectedIds.length === 0) return [];
  return selectedIds.map((id) => doc.objects?.[id]).filter(Boolean);
}

function getCornerRadiusValue(obj) {
  if (!obj) return 0;
  if (obj.kind === 'shape') {
    return obj.shapeKind === 'roundedRect' ? Math.max(0, Number(obj.cornerRadius || 0)) : 0;
  }
  if (obj.kind === 'path') {
    const corners = inspectPathCorners(obj);
    if (corners.length === 0) return 0;
    const rounded = corners.filter((c) => c.isRounded);
    if (rounded.length === 0) return 0;
    const sum = rounded.reduce((acc, c) => acc + (Number(c.radius) || 0), 0);
    return sum / rounded.length;
  }
  return 0;
}

function getCornerRadiusMax(objs) {
  let maxVal = 300;
  for (const o of objs) {
    if (o.kind === 'shape' && (o.shapeKind === 'rect' || o.shapeKind === 'roundedRect')) {
      const halfMin = Math.max(1, Math.min(o.transform.width || 0, o.transform.height || 0) * 0.5);
      maxVal = Math.min(maxVal, Math.ceil(halfMin));
    } else if (o.kind === 'path') {
      const corners = inspectPathCorners(o);
      if (corners.length > 0) {
        const localMax = Math.max(...corners.map((c) => c.maxRadius || 100));
        maxVal = Math.min(maxVal, Math.ceil(localMax));
      }
    }
  }
  return clamp(maxVal, 1, 300);
}

function readSingleObjectProp(obj, propId) {
  switch (propId) {
    case 'x':
      return Number(obj.transform?.x ?? 0);
    case 'y':
      return Number(obj.transform?.y ?? 0);
    case 'width':
      return Math.max(2, Number(obj.transform?.width ?? 2));
    case 'height':
      return Math.max(2, Number(obj.transform?.height ?? 2));
    case 'scale':
      return 100;
    case 'rotation':
      return Number(obj.transform?.rotation ?? 0);
    case 'opacity':
      return Math.round(clamp(Number(obj.opacity ?? 1) * 100, 0, 100));
    case 'strokeWidth':
      return Math.max(0, Number(obj.stroke?.width ?? 0));
    case 'cornerRadius':
      return getCornerRadiusValue(obj);
    default:
      return 0;
  }
}

export function formatSelectionDialNumber(val, decimals = 0) {
  if (!Number.isFinite(val)) return '0';
  if (decimals <= 0) return String(Math.round(val));
  const rounded = Math.round(val * 10 ** decimals) / 10 ** decimals;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(decimals);
}

export function readSelectionDialPropertyState(propId, objs) {
  const meta = getSelectionDialPropMeta(propId);
  if (!objs || objs.length === 0) {
    return {
      hasSelection: false,
      supported: true,
      mixed: false,
      value: propId === 'scale' || propId === 'opacity' ? 100 : 0,
      displayText: '--',
      unit: meta.unit,
      min: meta.min,
      max: meta.max,
      meta,
    };
  }

  if (propId === 'spacingH' || propId === 'spacingV') {
    if (objs.length < 2) {
      return {
        hasSelection: true,
        supported: false,
        mixed: false,
        value: 0,
        displayText: '≥ 2',
        unit: '',
        min: meta.min,
        max: meta.max,
        meta,
      };
    }
    const axis = propId === 'spacingH' ? 'x' : 'y';
    const { pairs } = buildAxisNeighborGraph(objs, axis);
    if (pairs.length === 0) {
      return {
        hasSelection: true,
        supported: false,
        mixed: false,
        value: 0,
        displayText: 'N/A',
        unit: '',
        min: meta.min,
        max: meta.max,
        meta,
      };
    }
    const gaps = pairs.map((p) => p.gap);
    const firstGap = gaps[0] ?? 0;
    const mixed = gaps.some((g) => Math.abs(g - firstGap) > 0.5);
    const clamped = clamp(Math.round(firstGap), meta.min, meta.max);
    return {
      hasSelection: true,
      supported: true,
      mixed,
      value: clamped,
      displayText: formatSelectionDialNumber(clamped, meta.decimals),
      unit: meta.unit,
      min: meta.min,
      max: meta.max,
      meta,
    };
  }

  const eligible = objs.filter((o) => isObjectEditableForDialProp(o, propId));
  if (eligible.length === 0) {
    return {
      hasSelection: true,
      supported: false,
      mixed: false,
      value: 0,
      displayText: 'N/A',
      unit: '',
      min: meta.min,
      max: meta.max,
      meta,
    };
  }

  const values = eligible.map((o) => readSingleObjectProp(o, propId));
  const first = values[0];
  const mixed = propId !== 'scale' && values.some((v) => Math.abs(v - first) > 0.05);
  const maxBound = propId === 'cornerRadius' ? getCornerRadiusMax(eligible) : meta.max;
  const clamped = clamp(first, meta.min, maxBound);

  return {
    hasSelection: true,
    supported: true,
    mixed,
    value: clamped,
    displayText: formatSelectionDialNumber(clamped, meta.decimals),
    unit: meta.unit,
    min: meta.min,
    max: maxBound,
    meta,
  };
}

function scaleStrokeWithObject(baseStroke, sx, sy) {
  if (!baseStroke || baseStroke.scaleMode !== 'scale' || (baseStroke.width || 0) <= 0) return baseStroke;
  const strokeScale = Math.sqrt(Math.max(0.001, Math.abs(sx * sy)));
  const nextStroke = {
    ...baseStroke,
    width: Math.max(0.1, Math.round(baseStroke.width * strokeScale * 100) / 100),
  };
  if (Array.isArray(baseStroke.dashArray)) {
    nextStroke.dashArray = baseStroke.dashArray.map((v) => Math.max(0, Math.round(v * strokeScale * 100) / 100));
  }
  if (typeof baseStroke.dashOffset === 'number' && baseStroke.dashOffset !== 0) {
    nextStroke.dashOffset = Math.round(baseStroke.dashOffset * strokeScale * 100) / 100;
  }
  return nextStroke;
}

function computeScaledPathObject(baseObj, sx, sy, nextX, nextY, nextW, nextH) {
  let next = {
    ...cloneDeep(baseObj),
    transform: {
      ...baseObj.transform,
      x: nextX,
      y: nextY,
      width: Math.max(2, nextW),
      height: Math.max(2, nextH),
    },
  };
  if (next.kind === 'path') {
    const subs = getSubpaths(next);
    if (subs.length > 0) {
      const scaledSubs = subs.map((sp) => ({
        ...sp,
        anchors: (sp.anchors || []).map((a) => ({
          ...a,
          x: a.x * sx,
          y: a.y * sy,
          inHandle: a.inHandle ? { x: a.inHandle.x * sx, y: a.inHandle.y * sy } : null,
          outHandle: a.outHandle ? { x: a.outHandle.x * sx, y: a.outHandle.y * sy } : null,
          ...(a.cornerMeta?.origin
            ? {
                cornerMeta: {
                  ...a.cornerMeta,
                  origin: {
                    ...a.cornerMeta.origin,
                    x: a.cornerMeta.origin.x * sx,
                    y: a.cornerMeta.origin.y * sy,
                  },
                },
              }
            : {}),
        })),
      }));
      next = applySubpathsToObject(next, scaledSubs);
    }
  }
  if (next.stroke?.scaleMode === 'scale') {
    next.stroke = scaleStrokeWithObject(next.stroke, sx, sy);
  }
  return next;
}

function getBaselineGroupCenter(baselineObjs) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const o of baselineObjs) {
    const t = o.transform;
    if (!t) continue;
    minX = Math.min(minX, t.x);
    minY = Math.min(minY, t.y);
    maxX = Math.max(maxX, t.x + t.width);
    maxY = Math.max(maxY, t.y + t.height);
  }
  if (!Number.isFinite(minX)) return { cx: 0, cy: 0 };
  return { cx: (minX + maxX) * 0.5, cy: (minY + maxY) * 0.5 };
}

/**
 * Computes updated object/transform overrides from a baseline snapshot without mutating `doc`.
 */
export function buildSelectionDialPatch(propId, rawTargetValue, baselineObjs) {
  if (!baselineObjs || baselineObjs.length === 0) return null;
  const meta = getSelectionDialPropMeta(propId);
  const eligible = baselineObjs.filter((o) => isObjectEditableForDialProp(o, propId));
  if (eligible.length === 0) return null;

  const maxBound = propId === 'cornerRadius' ? getCornerRadiusMax(eligible) : meta.max;
  const targetValue = clamp(Number(rawTargetValue) || 0, meta.min, maxBound);
  const roundedTarget =
    meta.decimals <= 0
      ? Math.round(targetValue)
      : Math.round(targetValue * 10 ** meta.decimals) / 10 ** meta.decimals;

  if (propId === 'spacingH' || propId === 'spacingV') {
    if (baselineObjs.length < 2) return null;
    const axis = propId === 'spacingH' ? 'x' : 'y';
    const { items, prevById, pairs } = buildAxisNeighborGraph(baselineObjs, axis);
    if (pairs.length === 0) return null;

    const liveTransforms = {};
    const resolvedEnd = new Map();

    for (const item of items) {
      const prev = prevById.get(item.id);
      if (!prev) {
        // No neighbor to the left (H) or above (V) -> keep anchored, do not apply spacing!
        resolvedEnd.set(item.id, item.rect.end);
        continue;
      }
      const prevEnd = resolvedEnd.has(prev.id) ? resolvedEnd.get(prev.id) : prev.rect.end;
      const nextPos = Math.round((prevEnd + roundedTarget) * 100) / 100;
      const tr = item.obj.transform || {};
      liveTransforms[item.id] =
        axis === 'x'
          ? { ...tr, x: nextPos }
          : { ...tr, y: nextPos };
      resolvedEnd.set(item.id, nextPos + item.rect.size);
    }

    return {
      propId,
      appliedValue: roundedTarget,
      transformOnly: true,
      commitLabel: meta.commitLabel,
      liveObjects: {},
      liveTransforms,
    };
  }

  const primary = eligible[0];
  const liveObjects = {};
  const liveTransforms = {};
  const groupCenter = propId === 'scale' ? getBaselineGroupCenter(eligible) : null;

  for (const baseObj of eligible) {
    if (propId === 'x') {
      const dx = roundedTarget - (primary.transform?.x ?? 0);
      liveTransforms[baseObj.id] = {
        ...baseObj.transform,
        x: Math.round(((baseObj.transform?.x ?? 0) + dx) * 100) / 100,
      };
    } else if (propId === 'y') {
      const dy = roundedTarget - (primary.transform?.y ?? 0);
      liveTransforms[baseObj.id] = {
        ...baseObj.transform,
        y: Math.round(((baseObj.transform?.y ?? 0) + dy) * 100) / 100,
      };
    } else if (propId === 'rotation') {
      const drot = roundedTarget - (primary.transform?.rotation ?? 0);
      liveTransforms[baseObj.id] = {
        ...baseObj.transform,
        rotation: Math.round(((baseObj.transform?.rotation ?? 0) + drot) * 100) / 100,
      };
    } else if (propId === 'width') {
      const pW = Math.max(2, primary.transform?.width ?? 2);
      const sx = roundedTarget / pW;
      const prevW = Math.max(2, baseObj.transform?.width ?? 2);
      const nextW = Math.max(2, prevW * sx);
      const actualSx = nextW / prevW;
      liveObjects[baseObj.id] = computeScaledPathObject(
        baseObj,
        actualSx,
        1,
        baseObj.transform.x,
        baseObj.transform.y,
        nextW,
        baseObj.transform.height
      );
    } else if (propId === 'height') {
      const pH = Math.max(2, primary.transform?.height ?? 2);
      const sy = roundedTarget / pH;
      const prevH = Math.max(2, baseObj.transform?.height ?? 2);
      const nextH = Math.max(2, prevH * sy);
      const actualSy = nextH / prevH;
      liveObjects[baseObj.id] = computeScaledPathObject(
        baseObj,
        1,
        actualSy,
        baseObj.transform.x,
        baseObj.transform.y,
        baseObj.transform.width,
        nextH
      );
    } else if (propId === 'scale') {
      const factor = Math.max(0.05, roundedTarget / 100);
      const prevW = Math.max(2, baseObj.transform?.width ?? 2);
      const prevH = Math.max(2, baseObj.transform?.height ?? 2);
      const nextW = Math.max(2, prevW * factor);
      const nextH = Math.max(2, prevH * factor);
      const actualFactor = Math.min(nextW / prevW, nextH / prevH);
      const objCx = baseObj.transform.x + prevW * 0.5;
      const objCy = baseObj.transform.y + prevH * 0.5;
      const nextCx = groupCenter.cx + (objCx - groupCenter.cx) * actualFactor;
      const nextCy = groupCenter.cy + (objCy - groupCenter.cy) * actualFactor;
      liveObjects[baseObj.id] = computeScaledPathObject(
        baseObj,
        nextW / prevW,
        nextH / prevH,
        nextCx - nextW * 0.5,
        nextCy - nextH * 0.5,
        nextW,
        nextH
      );
    } else if (propId === 'opacity') {
      const nextObj = cloneDeep(baseObj);
      nextObj.opacity = clamp(roundedTarget / 100, 0, 1);
      liveObjects[baseObj.id] = nextObj;
    } else if (propId === 'strokeWidth') {
      const nextObj = cloneDeep(baseObj);
      const baseStroke = nextObj.stroke ? cloneDeep(nextObj.stroke) : createDefaultStroke('#E2E8F0', 0);
      baseStroke.width = clamp(roundedTarget, 0, 200);
      if (baseStroke.width > 0 && (!baseStroke.color || baseStroke.color === 'none' || baseStroke.color === 'transparent')) {
        baseStroke.color = '#E2E8F0';
      }
      if (baseStroke.width > 0 && (baseStroke.opacity ?? 1) <= 0) {
        baseStroke.opacity = 1;
      }
      nextObj.stroke = baseStroke;
      liveObjects[baseObj.id] = nextObj;
    } else if (propId === 'cornerRadius') {
      const nextObj = cloneDeep(baseObj);
      if (nextObj.kind === 'shape' && (nextObj.shapeKind === 'rect' || nextObj.shapeKind === 'roundedRect')) {
        nextObj.shapeKind = roundedTarget > 0 ? 'roundedRect' : 'rect';
        nextObj.cornerRadius = Math.max(0, roundedTarget);
        liveObjects[baseObj.id] = nextObj;
      } else if (nextObj.kind === 'path') {
        const applied = applyCornerStyle(nextObj, [], {
          radius: roundedTarget,
          radius2: roundedTarget,
          style: 'round',
          cornersOnly: true,
        });
        liveObjects[baseObj.id] = applied;
      }
    }
  }

  return {
    propId,
    appliedValue: roundedTarget,
    transformOnly: Boolean(meta.transformOnly),
    commitLabel: meta.commitLabel,
    liveObjects,
    liveTransforms,
  };
}
