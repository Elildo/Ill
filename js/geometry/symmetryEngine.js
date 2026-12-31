import { createId } from '../core/id.js';
import { cloneDeep } from '../core/objectManager.js';
import { clamp } from './math.js';
import { localToWorld } from './nodeEngine.js';
import { leafLocalToWorld } from './objectCutterEngine.js';
import { applySubpathsToObject, getSubpaths } from './pathParser.js';
import { computeObjectMoveSnap, computeRotateSnap } from './snap.js';

export const SYMMETRY_LINE_MODES = [
  { id: 'vertical', label: 'Vertical', angleDeg: 90, desc: 'Linha vertical (espelho esquerda ↔ direita)' },
  { id: 'horizontal', label: 'Horizontal', angleDeg: 0, desc: 'Linha horizontal (espelho cima ↕ baixo)' },
  { id: 'custom', label: 'Livre', angleDeg: 45, desc: 'Ângulo livre com snap magnético' },
];

export const DEFAULT_SYMMETRY_SESSION = {
  phase: 'idle', // 'idle' | 'positioning' | 'active'
  paused: false,
  mode: 'vertical', // 'vertical' | 'horizontal' | 'custom'
  axisX: null,
  axisY: null,
  angleDeg: 90,
  magneticSnap: true,
  snapStepDeg: 15,
};

export function normalizeSymmetryAngle(deg) {
  let a = Number(deg);
  if (!Number.isFinite(a)) return 90;
  a = ((a % 180) + 180) % 180;
  if (Math.abs(a - 180) < 1e-6) a = 0;
  return Number(a.toFixed(2));
}

export function normalizeFullAngle(deg) {
  let a = Number(deg);
  if (!Number.isFinite(a)) return 0;
  a = ((a % 360) + 360) % 360;
  if (a > 180) a -= 360;
  return Number(a.toFixed(3));
}

export function snapSymmetryAngle(deg, step = 15) {
  const s = Math.max(1, Number(step) || 15);
  return normalizeSymmetryAngle(Math.round(Number(deg) / s) * s);
}

export function normalizeSymmetrySession(raw, doc = null) {
  const s = {
    ...DEFAULT_SYMMETRY_SESSION,
    ...(raw && typeof raw === 'object' ? raw : {}),
  };
  if (!['idle', 'positioning', 'active'].includes(s.phase)) s.phase = 'idle';
  if (!['vertical', 'horizontal', 'custom'].includes(s.mode)) s.mode = 'vertical';
  s.paused = Boolean(s.paused);
  s.magneticSnap = s.magneticSnap !== false;
  s.snapStepDeg = clamp(Number(s.snapStepDeg) || 15, 1, 90);
  if (s.mode === 'vertical') s.angleDeg = 90;
  else if (s.mode === 'horizontal') s.angleDeg = 0;
  else s.angleDeg = normalizeSymmetryAngle(s.angleDeg);

  const axFinite = s.axisX !== null && Number.isFinite(Number(s.axisX));
  const ayFinite = s.axisY !== null && Number.isFinite(Number(s.axisY));
  if ((!axFinite || !ayFinite) && doc) {
    const ab = getActiveArtboardForSymmetry(doc);
    s.axisX = Number((ab.x + ab.width * 0.5).toFixed(1));
    s.axisY = Number((ab.y + ab.height * 0.5).toFixed(1));
  } else {
    s.axisX = axFinite ? Number(s.axisX) : null;
    s.axisY = ayFinite ? Number(s.axisY) : null;
  }
  return s;
}

export function isLiveSymmetryDrawingActive(doc) {
  const s = doc?.symmetrySession;
  return Boolean(s && s.phase === 'active' && !s.paused && Number.isFinite(Number(s.axisX)) && Number.isFinite(Number(s.axisY)));
}

export function isSymmetryVisible(doc) {
  const s = doc?.symmetrySession;
  return Boolean(s && (s.phase === 'positioning' || s.phase === 'active'));
}

export function getActiveArtboardForSymmetry(doc) {
  if (!doc?.artboards?.length) return { id: null, x: 0, y: 0, width: 1080, height: 1080 };
  return doc.artboards.find((a) => a.id === doc.activeArtboardId) || doc.artboards[0];
}

export function getAxisGeometry(axisX, axisY, angleDeg) {
  const normDeg = normalizeSymmetryAngle(angleDeg);
  const rad = (normDeg * Math.PI) / 180;
  const tx = Math.cos(rad);
  const ty = Math.sin(rad);
  const nx = -ty;
  const ny = tx;
  return {
    x: Number(axisX) || 0,
    y: Number(axisY) || 0,
    angleDeg: normDeg,
    rad,
    tx,
    ty,
    nx,
    ny,
  };
}

export function getActiveSymmetryAxis(doc) {
  const s = normalizeSymmetrySession(doc?.symmetrySession, doc);
  return getAxisGeometry(s.axisX ?? 0, s.axisY ?? 0, s.angleDeg);
}

/**
 * Exact SVG transform attribute that reflects any world-space SVG subtree across an axis.
 */
export function getSymmetryReflectionSvgTransform(axis) {
  const x = Number(axis?.x) || 0;
  const y = Number(axis?.y) || 0;
  const deg = Number(axis?.angleDeg) || 0;
  return `translate(${x.toFixed(2)} ${y.toFixed(2)}) rotate(${deg.toFixed(2)}) scale(1 -1) rotate(${(-deg).toFixed(2)}) translate(${(-x).toFixed(2)} ${(-y).toFixed(2)})`;
}

/**
 * Returns world-space center grip and rotation handle endpoints synced between renderer and hit-tester.
 */
export function getSymmetryHandlesWorld(axis, zoom = 1) {
  const z = Math.max(0.15, Number(zoom) || 1);
  const span = 152 / z;
  return {
    center: { x: axis.x, y: axis.y },
    rotPos: { x: axis.x + axis.tx * span, y: axis.y + axis.ty * span },
    rotNeg: { x: axis.x - axis.tx * span, y: axis.y - axis.ty * span },
    span,
  };
}

/**
 * Computes one-click artboard alignment position for the symmetry dividing line.
 */
export function alignAxisToArtboard(doc, session, preset) {
  const ab = getActiveArtboardForSymmetry(doc);
  const cur = normalizeSymmetrySession(session, doc);
  const x = Number(ab.x) || 0;
  const y = Number(ab.y) || 0;
  const w = Number(ab.width) || 1080;
  const h = Number(ab.height) || 1080;

  switch (preset) {
    case 'centerH':
      return { ...cur, axisX: Number((x + w * 0.5).toFixed(1)) };
    case 'centerV':
      return { ...cur, axisY: Number((y + h * 0.5).toFixed(1)) };
    case 'left':
      return { ...cur, axisX: Number(x.toFixed(1)) };
    case 'right':
      return { ...cur, axisX: Number((x + w).toFixed(1)) };
    case 'top':
      return { ...cur, axisY: Number(y.toFixed(1)) };
    case 'bottom':
      return { ...cur, axisY: Number((y + h).toFixed(1)) };
    case 'centerBoth':
    default:
      return {
        ...cur,
        axisX: Number((x + w * 0.5).toFixed(1)),
        axisY: Number((y + h * 0.5).toFixed(1)),
      };
  }
}

/**
 * Applies the studio's real magnetic snap engine to the dividing axis position
 * (artboard edges/centers/thirds, guides, grid, and other objects' edges/centers).
 */
export function computeSymmetryAxisPositionSnap(doc, rawX, rawY, session, options = {}) {
  const { zoom = 1, snapCache = null, isTouchLayout = false, forceBypass = false, shiftLockNormal = null, startX = 0, startY = 0 } = options;
  const s = normalizeSymmetrySession(session, doc);
  let targetX = Number(rawX) || 0;
  let targetY = Number(rawY) || 0;

  if (shiftLockNormal) {
    const dx = targetX - startX;
    const dy = targetY - startY;
    const d = dx * shiftLockNormal.x + dy * shiftLockNormal.y;
    targetX = startX + shiftLockNormal.x * d;
    targetY = startY + shiftLockNormal.y * d;
  }

  if (!s.magneticSnap || forceBypass || !doc) {
    return {
      x: Number(targetX.toFixed(1)),
      y: Number(targetY.toFixed(1)),
      snapped: false,
      guides: [],
      indicators: [],
    };
  }

  // Temporarily run the studio's native object-box snap using a 0x0 anchor box centered at (targetX, targetY)
  const nativeSnapDoc = doc.snap?.enabled === false
    ? { ...doc, snap: { ...(doc.snap || {}), enabled: true } }
    : doc;

  const boxRes = computeObjectMoveSnap(nativeSnapDoc, new Set(), targetX, targetY, 0, 0, {
    zoom,
    toolId: 'move',
    snapCache,
    isTouchLayout,
    bypassed: false,
  });

  let sx = Number(boxRes?.x ?? targetX);
  let sy = Number(boxRes?.y ?? targetY);
  const guides = Array.isArray(boxRes?.guides) ? [...boxRes.guides] : [];
  const indicators = Array.isArray(boxRes?.indicators) ? [...boxRes.indicators] : [];
  let snapped = Boolean(boxRes?.snapped);

  // Reinforce artboard center, edges, and thirds/quarters magnetic snap rules explicitly
  const ab = getActiveArtboardForSymmetry(doc);
  const thresh = (isTouchLayout ? 14 : 9) / Math.max(0.2, Number(zoom) || 1);
  const abXs = [
    { v: ab.x, label: 'Borda Esq.' },
    { v: ab.x + ab.width * 0.25, label: '1/4' },
    { v: ab.x + ab.width / 3, label: '1/3' },
    { v: ab.x + ab.width * 0.5, label: 'Centro H' },
    { v: ab.x + (ab.width * 2) / 3, label: '2/3' },
    { v: ab.x + ab.width * 0.75, label: '3/4' },
    { v: ab.x + ab.width, label: 'Borda Dir.' },
  ];
  const abYs = [
    { v: ab.y, label: 'Topo' },
    { v: ab.y + ab.height * 0.25, label: '1/4' },
    { v: ab.y + ab.height / 3, label: '1/3' },
    { v: ab.y + ab.height * 0.5, label: 'Centro V' },
    { v: ab.y + (ab.height * 2) / 3, label: '2/3' },
    { v: ab.y + ab.height * 0.75, label: '3/4' },
    { v: ab.y + ab.height, label: 'Base' },
  ];

  // Snap X when relevant (vertical/custom mode always, or when moving center)
  let bestDx = thresh;
  let matchX = null;
  for (const c of abXs) {
    const d = Math.abs(targetX - c.v);
    if (d <= bestDx) {
      bestDx = d;
      matchX = c;
    }
  }
  if (matchX && (!snapped || Math.abs(sx - targetX) > bestDx)) {
    sx = matchX.v;
    snapped = true;
    guides.push({ orientation: 'vertical', position: matchX.v, kind: 'artboard', label: matchX.label });
  }

  let bestDy = thresh;
  let matchY = null;
  for (const c of abYs) {
    const d = Math.abs(targetY - c.v);
    if (d <= bestDy) {
      bestDy = d;
      matchY = c;
    }
  }
  if (matchY && (!snapped || Math.abs(sy - targetY) > bestDy)) {
    sy = matchY.v;
    snapped = true;
    guides.push({ orientation: 'horizontal', position: matchY.v, kind: 'artboard', label: matchY.label });
  }

  return {
    x: Number(sx.toFixed(1)),
    y: Number(sy.toFixed(1)),
    snapped,
    guides,
    indicators,
  };
}

/**
 * Computes magnetic angle snap for free-angle symmetry axis rotation.
 */
export function computeSymmetryAxisAngleSnap(doc, rawAngleDeg, session, options = {}) {
  const s = normalizeSymmetrySession(session, doc);
  const { forceSnap = false } = options;
  if (!s.magneticSnap && !forceSnap) {
    return { angleDeg: normalizeSymmetryAngle(rawAngleDeg), snapped: false };
  }
  const step = Math.max(1, Number(s.snapStepDeg) || 15);
  const cardinal = [0, 45, 90, 135, 180];
  const norm = normalizeSymmetryAngle(rawAngleDeg);
  for (const c of cardinal) {
    if (Math.abs(norm - c) <= 4 || (c === 180 && Math.abs(norm - 180) <= 4)) {
      return { angleDeg: normalizeSymmetryAngle(c), snapped: true };
    }
  }
  const native = doc ? computeRotateSnap(doc, new Set(), rawAngleDeg, { bypassed: false, snapStep: step }) : null;
  if (native?.snapped && Number.isFinite(Number(native.angleDeg))) {
    return { angleDeg: normalizeSymmetryAngle(native.angleDeg), snapped: true };
  }
  return { angleDeg: snapSymmetryAngle(rawAngleDeg, step), snapped: true };
}

/**
 * Reflects a 2D point across an arbitrary line passing through (axis.x, axis.y) at axis.angleDeg.
 */
export function reflectPoint(pt, axis) {
  if (!pt || !axis) return { x: pt?.x || 0, y: pt?.y || 0 };
  const dx = pt.x - axis.x;
  const dy = pt.y - axis.y;
  const dotN = dx * axis.nx + dy * axis.ny;
  return {
    x: pt.x - 2 * dotN * axis.nx,
    y: pt.y - 2 * dotN * axis.ny,
  };
}

export function reflectVector(vec, axis) {
  if (!vec || !axis) return { x: vec?.x || 0, y: vec?.y || 0 };
  const dotN = vec.x * axis.nx + vec.y * axis.ny;
  return {
    x: vec.x - 2 * dotN * axis.nx,
    y: vec.y - 2 * dotN * axis.ny,
  };
}

export function distanceToAxis(pt, axis) {
  if (!pt || !axis) return Infinity;
  return Math.abs((pt.x - axis.x) * axis.nx + (pt.y - axis.y) * axis.ny);
}

function reflectFillGradient(fill, axis) {
  if (!fill || typeof fill !== 'object') return fill;
  const next = cloneDeep(fill);
  if (next.type === 'linear' && Number.isFinite(Number(next.angle))) {
    const gRad = (Number(next.angle) * Math.PI) / 180;
    const rv = reflectVector({ x: Math.cos(gRad), y: Math.sin(gRad) }, axis);
    next.angle = Number(((Math.atan2(rv.y, rv.x) * 180) / Math.PI).toFixed(2));
  }
  return next;
}

/**
 * Exact affine reflection of a transform for shapes, text, images, and symbols across any axis angle.
 */
export function reflectObjectTransform(obj, axis, mapWorldFn = null) {
  const tr = obj?.transform || { x: 0, y: 0, width: 0, height: 0 };
  const w = Number(tr.width) || 0;
  const h = Number(tr.height) || 0;
  const origRot = Number(tr.rotation) || 0;
  const origSkewX = Number(tr.skewX) || 0;
  const origSkewY = Number(tr.skewY) || 0;
  const origFlipX = Boolean(tr.flipX);
  const origFlipY = Boolean(tr.flipY);
  const origPivotX = Number.isFinite(Number(tr.pivotX)) ? Number(tr.pivotX) : 0.5;
  const origPivotY = Number.isFinite(Number(tr.pivotY)) ? Number(tr.pivotY) : 0.5;

  const toWorld = mapWorldFn || ((pt) => localToWorld(obj, pt));
  const worldPivot = toWorld({ x: w * origPivotX, y: h * origPivotY });
  const refPivot = reflectPoint(worldPivot, axis);

  const useFlipX = Math.abs(Math.sin(axis.rad)) >= Math.abs(Math.cos(axis.rad));
  const nextFlipX = useFlipX ? !origFlipX : origFlipX;
  const nextFlipY = useFlipX ? origFlipY : !origFlipY;
  const nextPivotX = useFlipX ? 1 - origPivotX : origPivotX;
  const nextPivotY = useFlipX ? origPivotY : 1 - origPivotY;
  const nextRot = useFlipX
    ? normalizeFullAngle(2 * (axis.angleDeg - 90) - origRot)
    : normalizeFullAngle(2 * axis.angleDeg - origRot);

  return {
    ...tr,
    x: refPivot.x - w * nextPivotX,
    y: refPivot.y - h * nextPivotY,
    width: w,
    height: h,
    rotation: nextRot,
    skewX: -origSkewX,
    skewY: -origSkewY,
    scaleX: Number.isFinite(Number(tr.scaleX)) ? Number(tr.scaleX) : 1,
    scaleY: Number.isFinite(Number(tr.scaleY)) ? Number(tr.scaleY) : 1,
    flipX: nextFlipX,
    flipY: nextFlipY,
    pivotX: nextPivotX,
    pivotY: nextPivotY,
  };
}

/**
 * Mirrors any object (path, shape, image, text, symbol, group) exactly across an axis in world coordinates.
 * Preserves targetId if provided (crucial for live linked updates without recreating IDs!).
 */
export function mirrorSingleObject(doc, obj, axis, opts = {}) {
  if (!obj) return null;
  const {
    newId = createId('obj'),
    targetLayerId = obj.layerId,
    targetArtboardId = obj.artboardId,
    parentId = obj.parentId || null,
    name = obj.name || 'Objeto',
    liveSymmetryLink = null,
  } = opts;

  const isInsideGroup = Boolean(doc && obj.parentId);
  const toWorld = (pt) => (isInsideGroup ? leafLocalToWorld(doc, obj, pt) : localToWorld(obj, pt));

  const cloned = cloneDeep(obj);
  cloned.id = newId;
  cloned.name = name;
  cloned.layerId = targetLayerId;
  cloned.artboardId = targetArtboardId;
  cloned.parentId = parentId;
  cloned.fill = reflectFillGradient(cloned.fill, axis);
  if (liveSymmetryLink) {
    cloned.liveSymmetryLink = cloneDeep(liveSymmetryLink);
  } else {
    delete cloned.liveSymmetryLink;
  }

  if (obj.kind === 'path') {
    const subs = getSubpaths(obj);
    if (subs.length > 0) {
      const worldSubs = subs.map((sp) => ({
        ...sp,
        id: sp.id || createId('sub'),
        anchors: sp.anchors.map((a) => {
          const wp = reflectPoint(toWorld({ x: a.x, y: a.y }), axis);
          const wi = a.inHandle ? reflectPoint(toWorld(a.inHandle), axis) : null;
          const wo = a.outHandle ? reflectPoint(toWorld(a.outHandle), axis) : null;
          const na = {
            ...a,
            x: wp.x,
            y: wp.y,
            inHandle: wi,
            outHandle: wo,
          };
          if (a.cornerMeta?.origin) {
            const wc = reflectPoint(toWorld(a.cornerMeta.origin), axis);
            na.cornerMeta = {
              ...a.cornerMeta,
              origin: { ...a.cornerMeta.origin, x: wc.x, y: wc.y },
            };
          }
          return na;
        }),
      }));

      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const sp of worldSubs) {
        for (const a of sp.anchors) {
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
        }
      }
      if (!isFinite(minX)) { minX = 0; minY = 0; maxX = 1; maxY = 1; }

      const shiftedSubs = worldSubs.map((sp) => ({
        ...sp,
        anchors: sp.anchors.map((a) => {
          const na = {
            ...a,
            x: a.x - minX,
            y: a.y - minY,
            inHandle: a.inHandle ? { x: a.inHandle.x - minX, y: a.inHandle.y - minY } : null,
            outHandle: a.outHandle ? { x: a.outHandle.x - minX, y: a.outHandle.y - minY } : null,
          };
          if (a.cornerMeta?.origin) {
            na.cornerMeta = {
              ...a.cornerMeta,
              origin: { ...a.cornerMeta.origin, x: a.cornerMeta.origin.x - minX, y: a.cornerMeta.origin.y - minY },
            };
          }
          return na;
        }),
      }));

      const withSubs = applySubpathsToObject(cloned, shiftedSubs);
      withSubs.transform = {
        x: minX,
        y: minY,
        width: Math.max(0.5, maxX - minX),
        height: Math.max(0.5, maxY - minY),
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
        skewX: 0,
        skewY: 0,
        flipX: false,
        flipY: false,
        pivotX: 0.5,
        pivotY: 0.5,
      };
      return withSubs;
    }
  }

  cloned.transform = reflectObjectTransform(obj, axis, toWorld);
  return cloned;
}

/**
 * Attaches a live linked mirrored twin for a newly drawn object in `nextDoc`.
 * Returns the created mirror object ID (or null if symmetry is not active).
 */
export function attachLiveSymmetryPair(nextDoc, sourceObjId, sessionOverride = null) {
  const session = sessionOverride || nextDoc?.symmetrySession;
  if (!session || session.phase !== 'active' || session.paused) return null;
  const src = nextDoc?.objects?.[sourceObjId];
  if (!src || src.kind === 'light' || src.kind === 'dimension' || src.liveSymmetryLink) return null;

  const axis = getAxisGeometry(session.axisX, session.axisY, session.angleDeg);
  const pairId = createId('symp');
  const mirrorId = createId('obj');
  const axisSnap = { x: axis.x, y: axis.y, angleDeg: axis.angleDeg };

  const mirrorObj = mirrorSingleObject(nextDoc, src, axis, {
    newId: mirrorId,
    targetLayerId: src.layerId,
    targetArtboardId: src.artboardId,
    parentId: src.parentId || null,
    name: `${src.name || 'Objeto'} (Espelho)`,
    liveSymmetryLink: {
      pairId,
      partnerId: src.id,
      role: 'mirror',
      axis: axisSnap,
    },
  });
  if (!mirrorObj) return null;

  src.liveSymmetryLink = {
    pairId,
    partnerId: mirrorId,
    role: 'primary',
    axis: axisSnap,
  };

  nextDoc.objects[mirrorId] = mirrorObj;
  const layer = nextDoc.layers.find((l) => l.id === src.layerId) || nextDoc.layers[0];
  if (layer) {
    layer.objectIds = layer.objectIds || [];
    layer.objectIds.push(mirrorId);
  }
  return mirrorId;
}

function objectsSnapshotEqual(a, b) {
  if (a === b) return true;
  if (!a || !b) return false;
  return JSON.stringify(a.transform) === JSON.stringify(b.transform)
    && JSON.stringify(a.anchors || null) === JSON.stringify(b.anchors || null)
    && JSON.stringify(a.subpaths || null) === JSON.stringify(b.subpaths || null)
    && JSON.stringify(a.fill || null) === JSON.stringify(b.fill || null)
    && JSON.stringify(a.stroke || null) === JSON.stringify(b.stroke || null)
    && a.opacity === b.opacity
    && a.blendMode === b.blendMode
    && a.visible === b.visible
    && a.cornerRadius === b.cornerRadius
    && JSON.stringify(a.text || null) === JSON.stringify(b.text || null)
    && JSON.stringify(a.effects || null) === JSON.stringify(b.effects || null)
    && JSON.stringify(a.widthProfile || null) === JSON.stringify(b.widthProfile || null);
}

/**
 * Synchronizes every live-linked symmetry pair inside `nextDoc` by diffing against `prevDoc`.
 * Editing EITHER side (primary OR mirror) updates its twin seamlessly across the pair's axis!
 */
export function syncLiveSymmetryPairsInDoc(prevDoc, nextDoc, preferredEditedIds = null) {
  if (!nextDoc?.objects || !prevDoc?.objects) return 0;
  const preferredSet = new Set(preferredEditedIds || []);
  const handledPairs = new Set();
  let updatedCount = 0;

  for (const id of Object.keys(nextDoc.objects)) {
    const obj = nextDoc.objects[id];
    const link = obj?.liveSymmetryLink;
    if (!link?.pairId || !link?.partnerId || handledPairs.has(link.pairId)) continue;

    const partner = nextDoc.objects[link.partnerId];
    if (!partner?.liveSymmetryLink || partner.liveSymmetryLink.pairId !== link.pairId) {
      // Partner was deleted or detached; clean dangling link so object becomes standalone
      delete obj.liveSymmetryLink;
      continue;
    }

    handledPairs.add(link.pairId);
    const prevA = prevDoc.objects[id];
    const prevB = prevDoc.objects[link.partnerId];
    const aChanged = !objectsSnapshotEqual(prevA, obj);
    const bChanged = !objectsSnapshotEqual(prevB, partner);
    if (!aChanged && !bChanged) continue;

    // Choose driver side: whichever changed (if both, prefer selected/edited side)
    let driver = obj;
    let target = partner;
    if (bChanged && !aChanged) {
      driver = partner;
      target = obj;
    } else if (aChanged && bChanged && preferredSet.has(partner.id) && !preferredSet.has(obj.id)) {
      driver = partner;
      target = obj;
    }

    const axisInfo = driver.liveSymmetryLink?.axis || link.axis;
    if (!axisInfo) continue;
    const axis = getAxisGeometry(axisInfo.x, axisInfo.y, axisInfo.angleDeg);

    const syncedTwin = mirrorSingleObject(nextDoc, driver, axis, {
      newId: target.id,
      targetLayerId: target.layerId,
      targetArtboardId: target.artboardId,
      parentId: target.parentId || null,
      name: target.name,
      liveSymmetryLink: cloneDeep(target.liveSymmetryLink),
    });
    if (syncedTwin) {
      nextDoc.objects[target.id] = syncedTwin;
      updatedCount += 1;
    }
  }
  return updatedCount;
}

/**
 * Counts active live-linked pairs in the document.
 */
export function countLiveSymmetryPairs(doc) {
  if (!doc?.objects) return 0;
  const pairs = new Set();
  for (const obj of Object.values(doc.objects)) {
    const pid = obj?.liveSymmetryLink?.pairId;
    if (pid) pairs.add(pid);
  }
  return pairs.size;
}

/**
 * Checks if any of the selected IDs belong to a live symmetry pair.
 */
export function hasLinkedSelection(doc, selectedIds = []) {
  if (!doc?.objects || !selectedIds?.length) return false;
  return selectedIds.some((id) => Boolean(doc.objects[id]?.liveSymmetryLink?.pairId));
}

/**
 * Unlinks ("Separar") symmetry pairs for the selected objects, leaving both objects independent.
 */
export function unlinkSymmetryPairsInDoc(doc, selectedIds = []) {
  if (!doc?.objects || !selectedIds?.length) return { nextDoc: doc, unlinkedPairs: 0 };
  const next = cloneDeep(doc);
  const targetPairIds = new Set();
  for (const id of selectedIds) {
    const pid = next.objects[id]?.liveSymmetryLink?.pairId;
    if (pid) targetPairIds.add(pid);
  }
  if (targetPairIds.size === 0) return { nextDoc: doc, unlinkedPairs: 0 };
  for (const obj of Object.values(next.objects)) {
    if (obj?.liveSymmetryLink?.pairId && targetPairIds.has(obj.liveSymmetryLink.pairId)) {
      delete obj.liveSymmetryLink;
    }
  }
  return { nextDoc: next, unlinkedPairs: targetPairIds.size };
}

/**
 * Unlinks ALL live symmetry pairs in the document ("Separar Todos").
 */
export function unlinkAllSymmetryPairsInDoc(doc) {
  if (!doc?.objects) return { nextDoc: doc, unlinkedPairs: 0 };
  const next = cloneDeep(doc);
  const pairs = new Set();
  for (const obj of Object.values(next.objects)) {
    if (obj?.liveSymmetryLink?.pairId) {
      pairs.add(obj.liveSymmetryLink.pairId);
      delete obj.liveSymmetryLink;
    }
  }
  if (pairs.size === 0) return { nextDoc: doc, unlinkedPairs: 0 };
  return { nextDoc: next, unlinkedPairs: pairs.size };
}

/**
 * Generates live mirrored ghost transform preview entries for interactive drag/move/resize/rotate.
 */
export function computeLivePartnerTransformEntries(doc, liveTransformsMap, liveObjectsMap = null) {
  const outTransforms = new Map();
  const outObjects = new Map();
  if (!doc?.objects) return { outTransforms, outObjects };

  const checkedPairs = new Set();
  const handleDriver = (id) => {
    const baseObj = doc.objects[id];
    const link = baseObj?.liveSymmetryLink;
    if (!link?.pairId || !link?.partnerId || checkedPairs.has(link.pairId)) return;
    const partner = doc.objects[link.partnerId];
    if (!partner?.liveSymmetryLink || partner.liveSymmetryLink.pairId !== link.pairId) return;
    // Don't override partner if user is actively dragging BOTH objects at once
    if (liveTransformsMap?.has(partner.id) || liveObjectsMap?.has(partner.id)) return;

    checkedPairs.add(link.pairId);
    const axisInfo = link.axis || partner.liveSymmetryLink.axis;
    if (!axisInfo) return;
    const axis = getAxisGeometry(axisInfo.x, axisInfo.y, axisInfo.angleDeg);

    const liveObj = liveObjectsMap?.get(id);
    if (liveObj) {
      const mirrored = mirrorSingleObject(doc, liveObj, axis, {
        newId: partner.id,
        targetLayerId: partner.layerId,
        targetArtboardId: partner.artboardId,
        parentId: partner.parentId || null,
        name: partner.name,
        liveSymmetryLink: cloneDeep(partner.liveSymmetryLink),
      });
      if (mirrored) {
        outObjects.set(partner.id, mirrored);
        outTransforms.set(partner.id, mirrored.transform);
      }
      return;
    }

    const liveTr = liveTransformsMap?.get(id);
    if (liveTr) {
      const tempObj = { ...baseObj, transform: liveTr };
      outTransforms.set(partner.id, reflectObjectTransform(tempObj, axis));
    }
  };

  if (liveObjectsMap) {
    for (const id of liveObjectsMap.keys()) handleDriver(id);
  }
  if (liveTransformsMap) {
    for (const id of liveTransformsMap.keys()) handleDriver(id);
  }
  return { outTransforms, outObjects };
}
