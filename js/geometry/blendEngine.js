import { createId } from '../core/id.js';
import {
  cloneDeep,
  createDefaultFill,
  createDefaultStroke,
  createPathObject,
} from '../core/objectManager.js';
import { formatHex, hslToRgb, parseColorString, rgbToHsl } from '../color/colorEngine.js';
import { buildObjectLocalMatrix, applyAffineToPoint } from './liquidGlassEngine.js';
import { clamp } from './math.js';
import { normalizePathObjectWorld } from './nodeEngine.js';
import {
  anchorsToSvgPath,
  applySubpathsToObject,
  getResolvedSubpaths,
  shapeToAnchors,
} from './pathParser.js';

export const BLEND_EASING_OPTIONS = [
  { id: 'linear', label: 'Linear' },
  { id: 'easeInOut', label: 'Suave (Ease In-Out)' },
  { id: 'easeIn', label: 'Acelerar (Ease In)' },
  { id: 'easeOut', label: 'Desacelerar (Ease Out)' },
];

export const BLEND_COLOR_SPACE_OPTIONS = [
  { id: 'hsl', label: 'HSL (Vibrante)' },
  { id: 'rgb', label: 'RGB (Direto)' },
];

export const BLEND_SCALE_OPTIONS = [
  { id: 'none', label: 'Constante' },
  { id: 'peak', label: 'Pulso ↑' },
  { id: 'dip', label: 'Pulso ↓' },
  { id: 'grow', label: 'Crescer' },
  { id: 'shrink', label: 'Reduzir' },
];

export const BLEND_DEFAULT_CONFIG = {
  mode: 'steps', // 'steps' | 'distance'
  steps: 6, // 1..64 intermediate copies per pair
  distance: 40, // 6..240 px target center spacing
  easing: 'linear', // 'linear' | 'easeInOut' | 'easeIn' | 'easeOut'
  colorSpace: 'hsl', // 'hsl' | 'rgb'
  interpolateColor: true,
  interpolateStroke: true,
  interpolateOpacity: true,
  interpolateShape: true,
  smoothCurves: true, // Fit Catmull-Rom cubic Bezier handles while preserving sharp corners
  orientToPath: false, // Rotate intermediate shapes along the spine curve tangent
  scaleMode: 'none', // 'none' | 'peak' | 'dip' | 'grow' | 'shrink'
  scaleAmount: 0.45, // 0..1 modulation intensity for scaleMode
  arcCurve: 0, // -320..320 perpendicular spine curvature (px)
  rotationOffset: 0, // -360..360 extra twist along interpolation
  stackOrder: 'backToFront', // 'backToFront' | 'frontToBack'
  reverseOrder: false, // Flip source sequence 1->2 to 2->1
  groupResult: true,
};

function applyEasing(t, easing = 'linear') {
  const u = clamp(t, 0, 1);
  if (easing === 'easeIn') return u * u;
  if (easing === 'easeOut') return 1 - (1 - u) * (1 - u);
  if (easing === 'easeInOut') {
    return u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2;
  }
  return u;
}

function evalScaleMultiplier(t, scaleMode = 'none', scaleAmount = 0.45) {
  const amt = clamp(Number(scaleAmount) || 0, 0, 1);
  if (scaleMode === 'none' || amt <= 0.001) return 1;
  if (scaleMode === 'peak') {
    // Smooth bell curve peeking at center (t = 0.5)
    return 1 + Math.sin(t * Math.PI) * amt * 0.9;
  }
  if (scaleMode === 'dip') {
    return Math.max(0.18, 1 - Math.sin(t * Math.PI) * amt * 0.72);
  }
  if (scaleMode === 'grow') {
    return Math.max(0.2, 1 - amt * 0.45 + t * amt * 0.9);
  }
  if (scaleMode === 'shrink') {
    return Math.max(0.2, 1 + amt * 0.45 - t * amt * 0.9);
  }
  return 1;
}

function getPrimaryColorHex(fill, fallback = '#7C6EF7') {
  if (!fill || fill.type === 'none') return null;
  if (fill.type === 'solid') return fill.color || fallback;
  if (Array.isArray(fill.gradientStops) && fill.gradientStops.length > 0) {
    return fill.gradientStops[0].color || fallback;
  }
  return fallback;
}

function lerpColorHex(hexA, hexB, t, colorSpace = 'hsl') {
  const a = parseColorString(hexA || '#7C6EF7');
  const b = parseColorString(hexB || '#38BDF8');
  if (!a || !b) return hexA || hexB || '#7C6EF7';

  if (colorSpace === 'hsl') {
    const ha = rgbToHsl(a.r, a.g, a.b);
    const hb = rgbToHsl(b.r, b.g, b.b);
    // Avoid wild hue swings when either color is achromatic (gray/white/black)
    let h;
    if (ha.s < 4) h = hb.h;
    else if (hb.s < 4) h = ha.h;
    else {
      let dh = hb.h - ha.h;
      if (dh > 180) dh -= 360;
      else if (dh < -180) dh += 360;
      h = (ha.h + dh * t + 360) % 360;
    }
    const s = ha.s + (hb.s - ha.s) * t;
    const l = ha.l + (hb.l - ha.l) * t;
    return formatHex(hslToRgb(h, s, l));
  }

  return formatHex({
    r: Math.round(a.r + (b.r - a.r) * t),
    g: Math.round(a.g + (b.g - a.g) * t),
    b: Math.round(a.b + (b.b - a.b) * t),
  });
}

function evalCubic(p0, c1, c2, p3, t) {
  const mt = 1 - t;
  const mt2 = mt * mt;
  const t2 = t * t;
  return {
    x: mt2 * mt * p0.x + 3 * mt2 * t * c1.x + 3 * mt * t2 * c2.x + t2 * t * p3.x,
    y: mt2 * mt * p0.y + 3 * mt2 * t * c1.y + 3 * mt * t2 * c2.y + t2 * t * p3.y,
  };
}

function getObjectWorldPolyline(doc, obj, sampleCount = 64) {
  if (!obj || (obj.kind !== 'shape' && obj.kind !== 'path')) return null;
  const subpaths = obj.kind === 'shape'
    ? [shapeToAnchors(obj)]
    : getResolvedSubpaths(obj);
  if (!subpaths || subpaths.length === 0) return null;
  const sp = subpaths[0];
  if (!sp?.anchors || sp.anchors.length < 2) return null;

  // Compute cumulative world matrix including ancestor groups
  const chain = [];
  let cur = obj;
  const seen = new Set();
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    chain.unshift(cur);
    cur = cur.parentId ? doc?.objects?.[cur.parentId] : null;
  }
  let worldMat = [1, 0, 0, 1, 0, 0];
  for (let i = 0; i < chain.length; i++) {
    const node = chain[i];
    const parent = i > 0 ? chain[i - 1] : null;
    const lm = buildObjectLocalMatrix(node, parent?.transform?.x || 0, parent?.transform?.y || 0);
    const a = worldMat;
    worldMat = [
      a[0] * lm[0] + a[2] * lm[1],
      a[1] * lm[0] + a[3] * lm[1],
      a[0] * lm[2] + a[2] * lm[3],
      a[1] * lm[2] + a[3] * lm[3],
      a[0] * lm[4] + a[2] * lm[5] + a[4],
      a[1] * lm[4] + a[3] * lm[5] + a[5],
    ];
  }

  const rawPts = [];
  const anchors = sp.anchors;
  const closed = Boolean(sp.closed);
  const segCount = closed ? anchors.length : anchors.length - 1;
  const perSeg = Math.max(4, Math.ceil(Math.max(sampleCount * 2, 96) / Math.max(1, segCount)));

  for (let i = 0; i < segCount; i++) {
    const a0 = anchors[i];
    const a1 = anchors[(i + 1) % anchors.length];
    const p0 = applyAffineToPoint(worldMat, { x: a0.x, y: a0.y });
    const c1 = applyAffineToPoint(worldMat, a0.outHandle || { x: a0.x, y: a0.y });
    const c2 = applyAffineToPoint(worldMat, a1.inHandle || { x: a1.x, y: a1.y });
    const p3 = applyAffineToPoint(worldMat, { x: a1.x, y: a1.y });
    const steps = (a0.outHandle || a1.inHandle) ? perSeg : Math.max(2, Math.ceil(perSeg * 0.5));
    for (let s = 0; s < steps; s++) {
      rawPts.push(evalCubic(p0, c1, c2, p3, s / steps));
    }
  }
  if (!closed) {
    const last = anchors[anchors.length - 1];
    rawPts.push(applyAffineToPoint(worldMat, { x: last.x, y: last.y }));
  }

  // Arc-length uniform resampling to exact sampleCount points
  const cumLen = [0];
  for (let i = 1; i < rawPts.length; i++) {
    cumLen.push(cumLen[i - 1] + Math.hypot(rawPts[i].x - rawPts[i - 1].x, rawPts[i].y - rawPts[i - 1].y));
  }
  if (closed && rawPts.length > 1) {
    cumLen.push(cumLen[cumLen.length - 1] + Math.hypot(rawPts[0].x - rawPts[rawPts.length - 1].x, rawPts[0].y - rawPts[rawPts.length - 1].y));
  }
  const totalLen = cumLen[cumLen.length - 1] || 1;

  const resampled = [];
  const segPts = closed ? [...rawPts, rawPts[0]] : rawPts;
  let segIdx = 0;
  for (let k = 0; k < sampleCount; k++) {
    const target = closed
      ? (k / sampleCount) * totalLen
      : (k / Math.max(1, sampleCount - 1)) * totalLen;
    while (segIdx < cumLen.length - 2 && cumLen[segIdx + 1] < target) segIdx++;
    const l0 = cumLen[segIdx];
    const l1 = cumLen[segIdx + 1] || l0 + 1;
    const f = l1 > l0 ? clamp((target - l0) / (l1 - l0), 0, 1) : 0;
    const pA = segPts[segIdx];
    const pB = segPts[segIdx + 1] || pA;
    resampled.push({ x: pA.x + (pB.x - pA.x) * f, y: pA.y + (pB.y - pA.y) * f });
  }

  // Center of points
  let cx = 0;
  let cy = 0;
  for (const p of resampled) {
    cx += p.x;
    cy += p.y;
  }
  cx /= resampled.length || 1;
  cy /= resampled.length || 1;

  // Ensure consistent CCW winding for closed curves so morphing never twists inside-out
  if (closed && resampled.length >= 3) {
    let signedArea = 0;
    for (let i = 0; i < resampled.length; i++) {
      const a = resampled[i];
      const b = resampled[(i + 1) % resampled.length];
      signedArea += a.x * b.y - b.x * a.y;
    }
    if (signedArea < 0) resampled.reverse();
  }

  return {
    pts: resampled,
    localPts: resampled.map((p) => ({ x: p.x - cx, y: p.y - cy })),
    center: { x: cx, y: cy },
    closed,
  };
}

function alignClosedRingStart(ptsA, ptsB) {
  const n = ptsB.length;
  if (n < 3 || ptsA.length !== n) return ptsB;
  let bestShift = 0;
  let bestDist = Infinity;
  for (let shift = 0; shift < n; shift++) {
    let dSum = 0;
    for (let i = 0; i < n; i += 4) {
      const a = ptsA[i];
      const b = ptsB[(i + shift) % n];
      const dx = a.x - b.x;
      const dy = a.y - b.y;
      dSum += dx * dx + dy * dy;
    }
    if (dSum < bestDist) {
      bestDist = dSum;
      bestShift = shift;
    }
  }
  if (bestShift === 0) return ptsB;
  return ptsB.slice(bestShift).concat(ptsB.slice(0, bestShift));
}

function computePairSpine(cA, cB, arcCurve = 0) {
  const dx = cB.x - cA.x;
  const dy = cB.y - cA.y;
  const len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len;
  const ny = dx / len;
  const control = { x: (cA.x + cB.x) * 0.5 + nx * arcCurve, y: (cA.y + cB.y) * 0.5 + ny * arcCurve };
  const evalAt = (t) => {
    const mt = 1 - t;
    return {
      x: mt * mt * cA.x + 2 * mt * t * control.x + t * t * cB.x,
      y: mt * mt * cA.y + 2 * mt * t * control.y + t * t * cB.y,
    };
  };
  const tangentAt = (t) => {
    const tx = 2 * (1 - t) * (control.x - cA.x) + 2 * t * (cB.x - control.x);
    const ty = 2 * (1 - t) * (control.y - cA.y) + 2 * t * (cB.y - control.y);
    return Math.atan2(ty, tx);
  };
  const baseAngle = Math.atan2(dy, dx);
  const midPoint = evalAt(0.5);
  const svgD = `M ${cA.x.toFixed(1)} ${cA.y.toFixed(1)} Q ${control.x.toFixed(1)} ${control.y.toFixed(1)} ${cB.x.toFixed(1)} ${cB.y.toFixed(1)}`;
  return {
    evalAt,
    tangentAt,
    baseAngle,
    start: cA,
    end: cB,
    control,
    midPoint,
    normal: { x: nx, y: ny },
    length: len,
    svgD,
  };
}

/**
 * Projects a world drag point onto the perpendicular normal of a blend spine
 * so the on-canvas midpoint handle updates `arcCurve` intuitively with soft snap to 0.
 */
export function projectPointOntoSpineArc(spineHandle, worldPt, snapZeroPx = 8) {
  if (!spineHandle || !worldPt) return 0;
  const mx = (spineHandle.start.x + spineHandle.end.x) * 0.5;
  const my = (spineHandle.start.y + spineHandle.end.y) * 0.5;
  const nx = spineHandle.normal?.x ?? 0;
  const ny = spineHandle.normal?.y ?? 0;
  // Because the quadratic curve passes through 0.5 * control at t = 0.5, multiply by 2
  const proj = ((worldPt.x - mx) * nx + (worldPt.y - my) * ny) * 2;
  if (Math.abs(proj) <= snapZeroPx) return 0;
  return clamp(Math.round(proj), -320, 320);
}

/**
 * Converts a resampled polyline into anchors with smooth Catmull-Rom cubic Bezier
 * handles while keeping sharp corners crisp whenever the turn angle exceeds ~38°.
 */
function buildAdaptiveSmoothAnchors(pts, closed, smoothCurves = true) {
  const n = pts.length;
  if (!smoothCurves || n < 3) {
    return pts.map((p) => ({
      id: createId('vtx'),
      x: p.x,
      y: p.y,
      inHandle: null,
      outHandle: null,
      type: 'corner',
    }));
  }

  const cornerCosThreshold = Math.cos((38 * Math.PI) / 180);
  const tension = 1 / 6;

  return pts.map((p, i) => {
    const isEndpoint = !closed && (i === 0 || i === n - 1);
    if (isEndpoint) {
      return {
        id: createId('vtx'),
        x: p.x,
        y: p.y,
        inHandle: null,
        outHandle: null,
        type: 'corner',
      };
    }

    const prev = pts[(i - 1 + n) % n];
    const next = pts[(i + 1) % n];
    const v1x = p.x - prev.x;
    const v1y = p.y - prev.y;
    const v2x = next.x - p.x;
    const v2y = next.y - p.y;
    const l1 = Math.hypot(v1x, v1y);
    const l2 = Math.hypot(v2x, v2y);

    if (l1 < 1e-4 || l2 < 1e-4) {
      return {
        id: createId('vtx'),
        x: p.x,
        y: p.y,
        inHandle: null,
        outHandle: null,
        type: 'corner',
      };
    }

    const dot = (v1x * v2x + v1y * v2y) / (l1 * l2);
    if (dot < cornerCosThreshold) {
      return {
        id: createId('vtx'),
        x: p.x,
        y: p.y,
        inHandle: null,
        outHandle: null,
        type: 'corner',
      };
    }

    const tx = (next.x - prev.x) * tension;
    const ty = (next.y - prev.y) * tension;
    return {
      id: createId('vtx'),
      x: p.x,
      y: p.y,
      inHandle: { x: p.x - tx, y: p.y - ty },
      outHandle: { x: p.x + tx, y: p.y + ty },
      type: 'smooth',
    };
  });
}

export function canObjectBeBlended(obj) {
  return Boolean(obj && (obj.kind === 'shape' || obj.kind === 'path') && obj.visible !== false);
}

/**
 * Generates live preview geometry + style items for blending 2+ selected vector objects.
 * Does NOT mutate the document.
 */
export function computeBlendPreview(doc, selectedIds, config = {}) {
  const cfg = { ...BLEND_DEFAULT_CONFIG, ...(config || {}) };
  let sources = (selectedIds || [])
    .map((id) => doc?.objects?.[id])
    .filter(canObjectBeBlended);

  if (cfg.reverseOrder && sources.length >= 2) {
    sources = [...sources].reverse();
  }

  if (sources.length < 2) {
    return {
      ok: false,
      items: [],
      spines: [],
      spineHandles: [],
      sourceCenters: [],
      totalSteps: 0,
      sourceIds: sources.map((s) => s.id),
      message: 'Selecione 2 ou mais formas/caminhos vetoriais para mesclar.',
    };
  }

  const sampleCount = 64;
  const items = [];
  const spines = [];
  const spineHandles = [];
  const sourceCenters = [];
  const colorSpace = cfg.colorSpace === 'rgb' ? 'rgb' : 'hsl';
  const smoothCurves = cfg.smoothCurves !== false;

  const polys = sources.map((obj) => getObjectWorldPolyline(doc, obj, sampleCount));
  for (let i = 0; i < sources.length; i++) {
    if (polys[i]) {
      sourceCenters.push({
        id: sources[i].id,
        index: i + 1,
        x: polys[i].center.x,
        y: polys[i].center.y,
      });
    }
  }

  for (let p = 0; p < sources.length - 1; p++) {
    const objA = sources[p];
    const objB = sources[p + 1];
    const polyA = polys[p];
    const polyB = polys[p + 1];
    if (!polyA || !polyB) continue;

    const arcCurve = Number(cfg.arcCurve) || 0;
    const spine = computePairSpine(polyA.center, polyB.center, arcCurve);
    spines.push(spine.svgD);
    spineHandles.push({
      pairIndex: p,
      start: spine.start,
      mid: spine.midPoint,
      control: spine.control,
      end: spine.end,
      normal: spine.normal,
      length: spine.length,
      arcCurve,
    });

    const steps = cfg.mode === 'distance'
      ? clamp(Math.round(spine.length / Math.max(6, Number(cfg.distance) || 40)) - 1, 1, 64)
      : clamp(Math.round(Number(cfg.steps) || 6), 1, 64);

    const alignedLocalB = (polyA.closed && polyB.closed)
      ? alignClosedRingStart(polyA.localPts, polyB.localPts)
      : polyB.localPts;
    const closed = polyA.closed && polyB.closed;

    const fillHexA = getPrimaryColorHex(objA.fill);
    const fillHexB = getPrimaryColorHex(objB.fill);
    const fillOpA = objA.fill?.type === 'none' ? 0 : (objA.fill?.opacity ?? 1);
    const fillOpB = objB.fill?.type === 'none' ? 0 : (objB.fill?.opacity ?? 1);
    const strokeHexA = objA.stroke?.color && objA.stroke.color !== 'none' ? objA.stroke.color : '#000000';
    const strokeHexB = objB.stroke?.color && objB.stroke.color !== 'none' ? objB.stroke.color : '#000000';
    const strokeWA = Number(objA.stroke?.width || 0);
    const strokeWB = Number(objB.stroke?.width || 0);
    const strokeOpA = objA.stroke?.opacity ?? 1;
    const strokeOpB = objB.stroke?.opacity ?? 1;
    const opA = objA.opacity ?? 1;
    const opB = objB.opacity ?? 1;
    const rotExtra = Number(cfg.rotationOffset) || 0;

    for (let s = 1; s <= steps; s++) {
      const rawT = s / (steps + 1);
      const t = applyEasing(rawT, cfg.easing);
      const c = spine.evalAt(t);
      const tangentDelta = cfg.orientToPath ? (spine.tangentAt(t) - spine.baseAngle) : 0;
      const rotRad = ((rotExtra * t) * Math.PI) / 180 + tangentDelta;
      const hasRot = Math.abs(rotRad) > 1e-5;
      const cosR = Math.cos(rotRad);
      const sinR = Math.sin(rotRad);
      const scaleMul = evalScaleMultiplier(rawT, cfg.scaleMode, cfg.scaleAmount);

      const pts = new Array(sampleCount);
      for (let i = 0; i < sampleCount; i++) {
        const la = polyA.localPts[i];
        const lb = cfg.interpolateShape ? alignedLocalB[i] : polyA.localPts[i];
        const lx = (la.x + (lb.x - la.x) * t) * scaleMul;
        const ly = (la.y + (lb.y - la.y) * t) * scaleMul;
        const rx = hasRot ? lx * cosR - ly * sinR : lx;
        const ry = hasRot ? lx * sinR + ly * cosR : ly;
        pts[i] = { x: c.x + rx, y: c.y + ry };
      }

      const anchors = buildAdaptiveSmoothAnchors(pts, closed, smoothCurves);
      const svgD = anchorsToSvgPath(anchors, closed);

      let fillColor = fillHexA || 'none';
      let fillOpacity = fillOpA;
      if (cfg.interpolateColor) {
        if (fillHexA && fillHexB) {
          fillColor = lerpColorHex(fillHexA, fillHexB, t, colorSpace);
          fillOpacity = fillOpA + (fillOpB - fillOpA) * t;
        } else if (fillHexA || fillHexB) {
          fillColor = fillHexA || fillHexB;
          fillOpacity = fillOpA + (fillOpB - fillOpA) * t;
        }
      }

      const strokeColor = cfg.interpolateStroke ? lerpColorHex(strokeHexA, strokeHexB, t, colorSpace) : strokeHexA;
      const strokeWidth = cfg.interpolateStroke ? strokeWA + (strokeWB - strokeWA) * t : strokeWA;
      const strokeOpacity = cfg.interpolateStroke ? strokeOpA + (strokeOpB - strokeOpA) * t : strokeOpA;
      const opacity = cfg.interpolateOpacity ? opA + (opB - opA) * t : opA;

      items.push({
        pairIndex: p,
        stepIndex: s,
        t,
        pts,
        closed,
        svgD,
        smoothCurves,
        fillColor,
        fillOpacity,
        strokeColor,
        strokeWidth,
        strokeOpacity,
        opacity,
        artboardId: objA.artboardId || doc.activeArtboardId,
        layerId: objA.layerId || doc.activeLayerId || doc.layers?.[0]?.id,
      });
    }
  }

  const orderedItems = cfg.stackOrder === 'frontToBack' ? [...items].reverse() : items;

  return {
    ok: orderedItems.length > 0,
    items: orderedItems,
    spines,
    spineHandles,
    sourceCenters,
    totalSteps: orderedItems.length,
    sourceIds: sources.map((s) => s.id),
    message: orderedItems.length > 0
      ? `${orderedItems.length} etapa(s) intermediária(s) gerada(s).`
      : 'Não foi possível gerar etapas entre os objetos.',
  };
}

/**
 * Materializes the live blend preview into real editable vector path objects inside `nextDoc`.
 */
export function executeBlendInDoc(doc, selectedIds, config = {}) {
  const cfg = { ...BLEND_DEFAULT_CONFIG, ...(config || {}) };
  const preview = computeBlendPreview(doc, selectedIds, cfg);
  if (!preview.ok || preview.items.length === 0) {
    return { ok: false, message: preview.message };
  }

  const nextDoc = cloneDeep(doc);
  const firstSrc = nextDoc.objects[preview.sourceIds[0]];
  const artboardId = firstSrc?.artboardId || nextDoc.activeArtboardId;
  const layerId = firstSrc?.layerId || nextDoc.activeLayerId || nextDoc.layers?.[0]?.id;
  const targetLayer = nextDoc.layers.find((l) => l.id === layerId) || nextDoc.layers[0];

  const createdIds = [];
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;

  const createdObjs = preview.items.map((item, idx) => {
    let lx0 = Infinity, ly0 = Infinity, lx1 = -Infinity, ly1 = -Infinity;
    for (const p of item.pts) {
      if (p.x < lx0) lx0 = p.x;
      if (p.y < ly0) ly0 = p.y;
      if (p.x > lx1) lx1 = p.x;
      if (p.y > ly1) ly1 = p.y;
    }
    minX = Math.min(minX, lx0);
    minY = Math.min(minY, ly0);
    maxX = Math.max(maxX, lx1);
    maxY = Math.max(maxY, ly1);

    const shiftedPts = item.pts.map((p) => ({ x: p.x - lx0, y: p.y - ly0 }));
    const localAnchors = buildAdaptiveSmoothAnchors(shiftedPts, item.closed, item.smoothCurves !== false);

    const po = createPathObject(localAnchors, item.closed, artboardId, layerId, `Mescla ${idx + 1}`);
    po.opacity = clamp(item.opacity, 0, 1);
    po.fill = item.fillColor === 'none' || item.fillOpacity <= 0.001
      ? createDefaultFill('#7C6EF7', 'none')
      : { ...createDefaultFill(item.fillColor, 'solid'), opacity: clamp(item.fillOpacity, 0, 1) };
    po.stroke = item.strokeWidth > 0.05
      ? { ...createDefaultStroke(item.strokeColor, Number(item.strokeWidth.toFixed(2))), opacity: clamp(item.strokeOpacity, 0, 1) }
      : createDefaultStroke('#000000', 0);

    const applied = applySubpathsToObject(po, [{ id: createId('sp'), closed: item.closed, anchors: localAnchors }]);
    applied.transform = {
      ...applied.transform,
      x: lx0,
      y: ly0,
      width: Math.max(2, lx1 - lx0),
      height: Math.max(2, ly1 - ly0),
    };
    return normalizePathObjectWorld(applied);
  });

  if (cfg.groupResult) {
    const gid = createId('grp');
    createdObjs.forEach((o) => {
      o.parentId = gid;
      nextDoc.objects[o.id] = o;
      createdIds.push(o.id);
    });
    nextDoc.objects[gid] = {
      id: gid,
      name: `Mescla (${createdIds.length} passos)`,
      kind: 'group',
      childIds: [...createdIds],
      expanded: false,
      artboardId,
      layerId,
      parentId: null,
      visible: true,
      locked: false,
      opacity: 1,
      blendMode: 'normal',
      printable: true,
      exportable: true,
      transform: {
        x: Number.isFinite(minX) ? minX : 0,
        y: Number.isFinite(minY) ? minY : 0,
        width: Number.isFinite(maxX - minX) ? Math.max(4, maxX - minX) : 100,
        height: Number.isFinite(maxY - minY) ? Math.max(4, maxY - minY) : 100,
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
        flipX: false,
        flipY: false,
        pivotX: 0.5,
        pivotY: 0.5,
      },
      fill: createDefaultFill('#7C6EF7', 'none'),
      stroke: createDefaultStroke('#000000', 0),
      effects: [],
    };
    if (targetLayer) {
      const firstIdx = targetLayer.objectIds.indexOf(preview.sourceIds[0]);
      const insertAt = firstIdx >= 0 ? firstIdx + 1 : targetLayer.objectIds.length;
      targetLayer.objectIds.splice(insertAt, 0, gid);
    }
    return {
      ok: true,
      nextDoc,
      groupId: gid,
      createdIds,
      selectedIds: [gid],
      label: `Criar mescla (${createdIds.length} passos)`,
      message: `Mescla criada com ${createdIds.length} etapas intermediárias.`,
    };
  }

  createdObjs.forEach((o) => {
    o.parentId = null;
    nextDoc.objects[o.id] = o;
    createdIds.push(o.id);
  });
  if (targetLayer) {
    const firstIdx = targetLayer.objectIds.indexOf(preview.sourceIds[0]);
    const insertAt = firstIdx >= 0 ? firstIdx + 1 : targetLayer.objectIds.length;
    targetLayer.objectIds.splice(insertAt, 0, ...createdIds);
  }
  return {
    ok: true,
    nextDoc,
    groupId: null,
    createdIds,
    selectedIds: createdIds,
    label: `Criar mescla (${createdIds.length} passos)`,
    message: `Mescla criada com ${createdIds.length} etapas intermediárias.`,
  };
}
