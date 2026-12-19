import { createId } from '../core/id.js';
import { createDefaultFill, createDefaultStroke, createPathObject } from '../core/objectManager.js';
import { clamp } from './math.js';

export const COMPASS_MODES = [
  { id: 'arc', label: 'Arco', shortLabel: 'Arco', desc: 'Arco circular exato em Bézier' },
  { id: 'circle', label: 'Círculo', shortLabel: 'Círculo', desc: 'Circunferência completa (360°)' },
  { id: 'sector', label: 'Setor', shortLabel: 'Setor', desc: 'Fatia fechada ligada ao pivô' },
  { id: 'chord', label: 'Corda', shortLabel: 'Corda', desc: 'Segmento fechado pela corda' },
  { id: 'concentric', label: 'Concêntricos', shortLabel: 'Conc.', desc: 'Múltiplos arcos/círculos concêntricos' },
  { id: 'ticks', label: 'Divisor', shortLabel: 'Divisor', desc: 'Marcações radiais equidistantes' },
];

export const COMPASS_ANGLE_SNAPS = [
  { value: 0, label: 'Livre' },
  { value: 5, label: '5°' },
  { value: 15, label: '15°' },
  { value: 30, label: '30°' },
  { value: 45, label: '45°' },
  { value: 90, label: '90°' },
];

export const COMPASS_UNITS = [
  { id: 'px', label: 'px', factor: 1 },
  { id: 'mm', label: 'mm', factor: 25.4 / 96 },
  { id: 'cm', label: 'cm', factor: 2.54 / 96 },
  { id: 'pt', label: 'pt', factor: 72 / 96 },
];

export const DEFAULT_COMPASS_CONFIG = {
  mode: 'arc', // 'arc' | 'circle' | 'sector' | 'chord' | 'concentric' | 'ticks'
  centerX: 400,
  centerY: 300,
  radius: 120,
  startAngle: 0, // degrees, 0 = +X (East), clockwise positive in SVG
  sweepAngle: 120, // degrees (positive magnitude; direction controlled by clockwise)
  clockwise: true,
  angleSnapStep: 0, // 0, 5, 15, 30, 45, 90
  strokeColor: '#E2E8F0',
  strokeWidth: 2,
  dashStyle: 'solid', // 'solid' | 'dashed' | 'dotted'
  fillSectorColor: '#38BDF8',
  fillSectorOpacity: 0.12,
  enableSectorFill: false,
  concentricCount: 3,
  concentricStep: 28,
  divisionsCount: 12,
  tickLength: 14,
  tickAlign: 'cross', // 'cross' | 'in' | 'out'
  showProtractor: true,
  showGuides: true,
  drawCenterMark: false,
  keepAfterDraw: true,
  dragAction: 'sweep', // 'sweep' | 'adjust'
  unit: 'px',
  pinned: false,
  initialized: false,
};

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

export function normalizeAngleDeg(deg) {
  let n = Number(deg);
  if (!Number.isFinite(n)) return 0;
  n %= 360;
  if (n < 0) n += 360;
  return n;
}

export function normalizeCompassConfig(raw = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const validModes = new Set(COMPASS_MODES.map((m) => m.id));
  const validUnits = new Set(COMPASS_UNITS.map((u) => u.id));
  const validDashes = new Set(['solid', 'dashed', 'dotted']);
  const validTickAligns = new Set(['cross', 'in', 'out']);

  const mode = validModes.has(src.mode) ? src.mode : DEFAULT_COMPASS_CONFIG.mode;
  const unit = validUnits.has(src.unit) ? src.unit : DEFAULT_COMPASS_CONFIG.unit;
  const dashStyle = validDashes.has(src.dashStyle) ? src.dashStyle : DEFAULT_COMPASS_CONFIG.dashStyle;
  const tickAlign = validTickAligns.has(src.tickAlign) ? src.tickAlign : DEFAULT_COMPASS_CONFIG.tickAlign;

  const centerX = Number.isFinite(Number(src.centerX)) ? Number(src.centerX) : DEFAULT_COMPASS_CONFIG.centerX;
  const centerY = Number.isFinite(Number(src.centerY)) ? Number(src.centerY) : DEFAULT_COMPASS_CONFIG.centerY;
  const radius = clamp(Number.isFinite(Number(src.radius)) ? Number(src.radius) : DEFAULT_COMPASS_CONFIG.radius, 6, 4000);
  const startAngle = normalizeAngleDeg(src.startAngle ?? DEFAULT_COMPASS_CONFIG.startAngle);
  const rawSweep = Number.isFinite(Number(src.sweepAngle)) ? Number(src.sweepAngle) : DEFAULT_COMPASS_CONFIG.sweepAngle;
  const sweepAngle = mode === 'circle' ? 360 : clamp(Math.abs(rawSweep), 1, 360);
  const angleSnapStep = [0, 5, 15, 30, 45, 90].includes(Number(src.angleSnapStep))
    ? Number(src.angleSnapStep)
    : DEFAULT_COMPASS_CONFIG.angleSnapStep;

  return {
    ...DEFAULT_COMPASS_CONFIG,
    ...src,
    mode,
    unit,
    dashStyle,
    tickAlign,
    centerX,
    centerY,
    radius,
    startAngle,
    sweepAngle,
    clockwise: src.clockwise !== false,
    angleSnapStep,
    strokeColor: typeof src.strokeColor === 'string' && src.strokeColor.trim() ? src.strokeColor.trim() : DEFAULT_COMPASS_CONFIG.strokeColor,
    strokeWidth: clamp(Number.isFinite(Number(src.strokeWidth)) ? Number(src.strokeWidth) : DEFAULT_COMPASS_CONFIG.strokeWidth, 0.25, 64),
    fillSectorColor: typeof src.fillSectorColor === 'string' && src.fillSectorColor.trim() ? src.fillSectorColor.trim() : DEFAULT_COMPASS_CONFIG.fillSectorColor,
    fillSectorOpacity: clamp(Number.isFinite(Number(src.fillSectorOpacity)) ? Number(src.fillSectorOpacity) : DEFAULT_COMPASS_CONFIG.fillSectorOpacity, 0, 1),
    enableSectorFill: Boolean(src.enableSectorFill),
    concentricCount: Math.round(clamp(Number(src.concentricCount) || DEFAULT_COMPASS_CONFIG.concentricCount, 2, 24)),
    concentricStep: clamp(Number.isFinite(Number(src.concentricStep)) ? Number(src.concentricStep) : DEFAULT_COMPASS_CONFIG.concentricStep, 2, 800),
    divisionsCount: Math.round(clamp(Number(src.divisionsCount) || DEFAULT_COMPASS_CONFIG.divisionsCount, 2, 120)),
    tickLength: clamp(Number.isFinite(Number(src.tickLength)) ? Number(src.tickLength) : DEFAULT_COMPASS_CONFIG.tickLength, 2, 200),
    showProtractor: src.showProtractor !== false,
    showGuides: src.showGuides !== false,
    drawCenterMark: Boolean(src.drawCenterMark),
    keepAfterDraw: src.keepAfterDraw !== false,
    dragAction: src.dragAction === 'adjust' ? 'adjust' : 'sweep',
    pinned: Boolean(src.pinned),
    initialized: Boolean(src.initialized),
  };
}

export function snapCompassAngle(angleDeg, stepDeg = 0, forceStep15 = false) {
  const effectiveStep = forceStep15 ? 15 : Number(stepDeg) || 0;
  const norm = normalizeAngleDeg(angleDeg);
  if (effectiveStep <= 0) return Math.round(norm * 10) / 10;
  return normalizeAngleDeg(Math.round(norm / effectiveStep) * effectiveStep);
}

export function computeSignedSweep(startDeg, pointerDeg, clockwise = true) {
  const s = normalizeAngleDeg(startDeg);
  const p = normalizeAngleDeg(pointerDeg);
  let delta = clockwise ? p - s : s - p;
  if (delta < 0) delta += 360;
  return delta;
}

export function formatCompassLength(px, unit = 'px') {
  const meta = COMPASS_UNITS.find((u) => u.id === unit) || COMPASS_UNITS[0];
  const val = (Number(px) || 0) * meta.factor;
  const digits = unit === 'px' ? 1 : unit === 'cm' ? 2 : 1;
  return `${val.toFixed(digits)} ${meta.label}`;
}

export function getCompassDashArray(dashStyle, strokeWidth = 2) {
  const w = Math.max(1, Number(strokeWidth) || 2);
  if (dashStyle === 'dashed') return [w * 4, w * 2.5];
  if (dashStyle === 'dotted') return [w * 0.5, w * 2.5];
  return [];
}

/**
 * Generates exact cubic Bézier anchors in world space for a circular arc, circle, sector, or chord.
 * Splits sweeps into segments <= 90 degrees so radial error stays below 0.027%.
 */
export function arcToBezierAnchors(cx, cy, radius, startDeg, sweepDeg, opts = {}) {
  const {
    clockwise = true,
    closeMode = 'none', // 'none' | 'circle' | 'sector' | 'chord'
    idPrefix = 'cp',
  } = opts;

  const r = Math.max(0.5, Number(radius) || 1);
  const absSweep = clamp(Math.abs(Number(sweepDeg) || 0), 0.1, 360);
  const isFullCircle = closeMode === 'circle' || absSweep >= 359.999;
  const dir = clockwise ? 1 : -1;
  const effectiveSweep = isFullCircle ? 360 : absSweep;
  const segments = Math.max(1, Math.ceil(effectiveSweep / 90));
  const segRad = ((effectiveSweep / segments) * DEG2RAD) * dir;
  const k = (4 / 3) * Math.tan(segRad / 4);
  const startRad = startDeg * DEG2RAD;

  const anchors = [];
  const totalPts = isFullCircle ? segments : segments + 1;

  for (let i = 0; i < totalPts; i++) {
    const theta = startRad + i * segRad;
    const cos = Math.cos(theta);
    const sin = Math.sin(theta);
    const px = cx + r * cos;
    const py = cy + r * sin;

    // Tangent vector scaled by k * r (inward = before point, outward = after point)
    const tx = -sin * r * k;
    const ty = cos * r * k;

    const hasIn = isFullCircle || i > 0;
    const hasOut = isFullCircle || i < segments;

    anchors.push({
      id: `${idPrefix}_${i}`,
      x: Number(px.toFixed(3)),
      y: Number(py.toFixed(3)),
      inHandle: hasIn ? { x: Number((px - tx).toFixed(3)), y: Number((py - ty).toFixed(3)) } : null,
      outHandle: hasOut ? { x: Number((px + tx).toFixed(3)), y: Number((py + ty).toFixed(3)) } : null,
      type: 'smooth',
      cornerRadius: 0,
    });
  }

  let closed = false;
  if (isFullCircle) {
    closed = true;
  } else if (closeMode === 'sector') {
    // Straight edges back to pivot center
    anchors[0].inHandle = null;
    const last = anchors[anchors.length - 1];
    last.outHandle = null;
    anchors.push({
      id: `${idPrefix}_center`,
      x: Number(cx.toFixed(3)),
      y: Number(cy.toFixed(3)),
      inHandle: null,
      outHandle: null,
      type: 'corner',
      cornerRadius: 0,
    });
    closed = true;
  } else if (closeMode === 'chord') {
    anchors[0].inHandle = null;
    const last = anchors[anchors.length - 1];
    last.outHandle = null;
    closed = true;
  }

  return { anchors, closed };
}

/**
 * Generates radial tick line descriptors around the compass circumference for the Divider mode.
 */
export function computeCompassDivisionTicks(config) {
  const cfg = normalizeCompassConfig(config);
  const count = cfg.divisionsCount;
  const startRad = cfg.startAngle * DEG2RAD;
  const isFull = cfg.sweepAngle >= 359.5 || cfg.mode === 'circle';
  const totalRad = (isFull ? 360 : cfg.sweepAngle) * DEG2RAD * (cfg.clockwise ? 1 : -1);
  const denom = isFull ? count : Math.max(1, count - 1);
  const ticks = [];

  for (let i = 0; i < count; i++) {
    const theta = startRad + (totalRad * i) / denom;
    const cos = Math.cos(theta);
    const sin = Math.sin(theta);
    let r1 = cfg.radius - cfg.tickLength * 0.5;
    let r2 = cfg.radius + cfg.tickLength * 0.5;
    if (cfg.tickAlign === 'in') {
      r1 = cfg.radius - cfg.tickLength;
      r2 = cfg.radius;
    } else if (cfg.tickAlign === 'out') {
      r1 = cfg.radius;
      r2 = cfg.radius + cfg.tickLength;
    }
    r1 = Math.max(0, r1);
    ticks.push({
      index: i,
      angleDeg: normalizeAngleDeg(theta * RAD2DEG),
      x1: cfg.centerX + cos * r1,
      y1: cfg.centerY + sin * r1,
      x2: cfg.centerX + cos * r2,
      y2: cfg.centerY + sin * r2,
    });
  }
  return ticks;
}

/**
 * Returns live geometry for rendering the drafting compass instrument and HUD measurements.
 */
export function computeCompassGeometry(config) {
  const cfg = normalizeCompassConfig(config);
  const startRad = cfg.startAngle * DEG2RAD;
  const dir = cfg.clockwise ? 1 : -1;
  const effectiveSweep = cfg.mode === 'circle' ? 360 : cfg.sweepAngle;
  const endDeg = normalizeAngleDeg(cfg.startAngle + effectiveSweep * dir);
  const endRad = startRad + effectiveSweep * dir * DEG2RAD;

  const leadPt = {
    x: cfg.centerX + Math.cos(startRad) * cfg.radius,
    y: cfg.centerY + Math.sin(startRad) * cfg.radius,
  };
  const endPt = {
    x: cfg.centerX + Math.cos(endRad) * cfg.radius,
    y: cfg.centerY + Math.sin(endRad) * cfg.radius,
  };
  const midPt = {
    x: (cfg.centerX + leadPt.x) * 0.5,
    y: (cfg.centerY + leadPt.y) * 0.5,
  };

  // Hinge stands perpendicular above the line connecting pivot and lead (keeps compass realistic at any angle)
  const legDist = Math.max(24, cfg.radius);
  const armLength = Math.max(105, Math.min(460, legDist * 1.18 + 68));
  const halfSpan = Math.min(legDist * 0.5, armLength * 0.88);
  const hingeHeight = Math.sqrt(Math.max(36 * 36, armLength * armLength - halfSpan * halfSpan));
  const dx = leadPt.x - cfg.centerX;
  const dy = leadPt.y - cfg.centerY;
  const invLen = legDist > 0 ? 1 / Math.hypot(dx, dy) : 0;
  // Normal pointing generally upward in screen space (-y)
  let nx = -dy * invLen;
  let ny = dx * invLen;
  if (ny > 0.15) {
    nx = -nx;
    ny = -ny;
  }
  const hingePt = {
    x: midPt.x + nx * hingeHeight,
    y: midPt.y + ny * hingeHeight,
  };

  const arcLength = cfg.radius * (effectiveSweep * DEG2RAD);
  const halfTheta = (Math.min(effectiveSweep, 360) * 0.5) * DEG2RAD;
  const chordLength = effectiveSweep >= 359.999 ? 0 : 2 * cfg.radius * Math.sin(halfTheta);
  const sagitta = effectiveSweep >= 359.999 ? cfg.radius * 2 : cfg.radius * (1 - Math.cos(halfTheta));
  const armSpreadDeg = 2 * Math.asin(clamp(halfSpan / armLength, 0, 1)) * RAD2DEG;

  return {
    cfg,
    cx: cfg.centerX,
    cy: cfg.centerY,
    r: cfg.radius,
    startRad,
    endRad,
    startDeg: cfg.startAngle,
    endDeg,
    sweepDeg: effectiveSweep,
    leadPt,
    endPt,
    midPt,
    hingePt,
    armLength,
    hingeHeight,
    armSpreadDeg,
    arcLength,
    chordLength,
    sagitta,
    ticks: cfg.mode === 'ticks' ? computeCompassDivisionTicks(cfg) : [],
    concentricRadii: cfg.mode === 'concentric'
      ? Array.from({ length: cfg.concentricCount }, (_, i) => cfg.radius + i * cfg.concentricStep)
      : [cfg.radius],
  };
}

/**
 * Hit tests interactive handles of the drafting compass overlay in world coordinates.
 */
export function hitTestCompassPart(config, worldPt, zoom = 1) {
  if (!worldPt) return null;
  const geom = computeCompassGeometry(config);
  const z = Math.max(0.05, Number(zoom) || 1);
  const hitTol = 18 / z;

  const dPivot = Math.hypot(worldPt.x - geom.cx, worldPt.y - geom.cy);
  const dLead = Math.hypot(worldPt.x - geom.leadPt.x, worldPt.y - geom.leadPt.y);
  const dEnd = Math.hypot(worldPt.x - geom.endPt.x, worldPt.y - geom.endPt.y);
  const dMid = Math.hypot(worldPt.x - geom.midPt.x, worldPt.y - geom.midPt.y);
  const dHinge = Math.hypot(worldPt.x - geom.hingePt.x, worldPt.y - geom.hingePt.y);

  if (dPivot <= hitTol) return 'pivot';
  if (dLead <= hitTol * 1.15) return 'lead';
  if (geom.cfg.mode !== 'circle' && dEnd <= hitTol * 1.1) return 'end';
  if (dMid <= hitTol * 0.95) return 'radius';
  if (dHinge <= hitTol) return 'hinge';
  return null;
}

/**
 * Flips the needle pivot to the current lead tip while keeping the exact same radius,
 * mirroring the angle by 180° — essential for classical geometric constructions.
 */
export function swapCompassPivotAndLead(config) {
  const geom = computeCompassGeometry(config);
  return normalizeCompassConfig({
    ...geom.cfg,
    centerX: geom.leadPt.x,
    centerY: geom.leadPt.y,
    startAngle: normalizeAngleDeg(geom.startDeg + 180),
  });
}

function makeLineAnchors(x1, y1, x2, y2, idPrefix = 'ln') {
  return [
    {
      id: `${idPrefix}_0`,
      x: Number(x1.toFixed(3)),
      y: Number(y1.toFixed(3)),
      inHandle: null,
      outHandle: null,
      type: 'corner',
      cornerRadius: 0,
    },
    {
      id: `${idPrefix}_1`,
      x: Number(x2.toFixed(3)),
      y: Number(y2.toFixed(3)),
      inHandle: null,
      outHandle: null,
      type: 'corner',
      cornerRadius: 0,
    },
  ];
}

function applyStrokeStyle(obj, cfg, fillAllowed = false) {
  const dashArr = getCompassDashArray(cfg.dashStyle, cfg.strokeWidth);
  obj.stroke = {
    ...createDefaultStroke(cfg.strokeColor, cfg.strokeWidth),
    opacity: 1,
    lineCap: 'round',
    lineJoin: 'round',
    dashStyle: cfg.dashStyle,
    dashArray: dashArr,
  };
  if (fillAllowed && cfg.enableSectorFill && cfg.fillSectorOpacity > 0.005) {
    obj.fill = {
      ...createDefaultFill(cfg.fillSectorColor, 'solid'),
      opacity: cfg.fillSectorOpacity,
    };
  } else {
    obj.fill = createDefaultFill(cfg.strokeColor, 'none');
  }
  return obj;
}

/**
 * Builds editable vector object(s) from the current compass configuration for committing to a layer.
 * Returns { objects: [], rootObject, selectedIds, label }.
 */
export function buildCompassDraftObjects(doc, rawConfig, overrideSweep = null) {
  const cfg = normalizeCompassConfig({
    ...rawConfig,
    ...(overrideSweep !== null ? { sweepAngle: overrideSweep } : {}),
  });
  const artboardId = doc?.activeArtboardId || doc?.artboards?.[0]?.id || 'art_1';
  const layerId = doc?.activeLayerId || doc?.layers?.[0]?.id || 'layer_1';
  const objects = [];
  const prefix = createId('cmp');
  const effSweep = cfg.mode === 'circle' ? 360 : cfg.sweepAngle;

  if (cfg.mode === 'concentric') {
    const radii = Array.from({ length: cfg.concentricCount }, (_, i) => cfg.radius + i * cfg.concentricStep);
    radii.forEach((r, idx) => {
      const closeMode = effSweep >= 359.5 ? 'circle' : 'none';
      const { anchors, closed } = arcToBezierAnchors(cfg.centerX, cfg.centerY, r, cfg.startAngle, effSweep, {
        clockwise: cfg.clockwise,
        closeMode,
        idPrefix: `${prefix}_c${idx}`,
      });
      const name = `Arco Concêntrico ${idx + 1} (r=${Math.round(r)})`;
      const pathObj = applyStrokeStyle(createPathObject(anchors, closed, artboardId, layerId, name), cfg, false);
      objects.push(pathObj);
    });
  } else if (cfg.mode === 'ticks') {
    const ticks = computeCompassDivisionTicks(cfg);
    ticks.forEach((tk, idx) => {
      const lineAnchors = makeLineAnchors(tk.x1, tk.y1, tk.x2, tk.y2, `${prefix}_t${idx}`);
      const pObj = applyStrokeStyle(createPathObject(lineAnchors, false, artboardId, layerId, `Marcação ${idx + 1}`), cfg, false);
      objects.push(pObj);
    });
  } else {
    const closeMode = cfg.mode === 'circle'
      ? 'circle'
      : cfg.mode === 'sector'
      ? 'sector'
      : cfg.mode === 'chord'
      ? 'chord'
      : 'none';
    const { anchors, closed } = arcToBezierAnchors(cfg.centerX, cfg.centerY, cfg.radius, cfg.startAngle, effSweep, {
      clockwise: cfg.clockwise,
      closeMode,
      idPrefix: `${prefix}_m`,
    });
    const modeLabel = cfg.mode === 'circle'
      ? `Círculo Compasso (r=${Math.round(cfg.radius)})`
      : cfg.mode === 'sector'
      ? `Setor Circular (${Math.round(effSweep)}°)`
      : cfg.mode === 'chord'
      ? `Corda Circular (${Math.round(effSweep)}°)`
      : `Arco Compasso (${Math.round(effSweep)}°)`;
    const fillAllowed = closeMode === 'circle' || closeMode === 'sector' || closeMode === 'chord';
    const pathObj = applyStrokeStyle(createPathObject(anchors, closed, artboardId, layerId, modeLabel), cfg, fillAllowed);
    objects.push(pathObj);
  }

  // Optional center crosshair mark as a crisp subtle construction reference
  if (cfg.drawCenterMark) {
    const m = Math.max(6, Math.min(18, cfg.radius * 0.12));
    const hLine = applyStrokeStyle(
      createPathObject(makeLineAnchors(cfg.centerX - m, cfg.centerY, cfg.centerX + m, cfg.centerY, `${prefix}_ch`), false, artboardId, layerId, 'Centro (H)'),
      { ...cfg, strokeWidth: Math.max(0.75, cfg.strokeWidth * 0.6) },
      false
    );
    const vLine = applyStrokeStyle(
      createPathObject(makeLineAnchors(cfg.centerX, cfg.centerY - m, cfg.centerX, cfg.centerY + m, `${prefix}_cv`), false, artboardId, layerId, 'Centro (V)'),
      { ...cfg, strokeWidth: Math.max(0.75, cfg.strokeWidth * 0.6) },
      false
    );
    objects.push(hLine, vLine);
  }

  // Single object stays flat; multi-object constructions (concentric, ticks, or center mark) become a clean group!
  if (objects.length === 1) {
    return {
      objects,
      rootObject: objects[0],
      selectedIds: [objects[0].id],
      label: objects[0].name,
    };
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  objects.forEach((o) => {
    const t = o.transform || { x: 0, y: 0, width: 1, height: 1 };
    minX = Math.min(minX, t.x);
    minY = Math.min(minY, t.y);
    maxX = Math.max(maxX, t.x + t.width);
    maxY = Math.max(maxY, t.y + t.height);
  });
  const groupId = createId('grp');
  const groupName = cfg.mode === 'concentric'
    ? `Arcos Concêntricos (${cfg.concentricCount})`
    : cfg.mode === 'ticks'
    ? `Divisões Radiais (${cfg.divisionsCount})`
    : `${objects[0].name} + Centro`;
  const group = {
    id: groupId,
    kind: 'group',
    name: groupName,
    expanded: true,
    parentId: null,
    artboardId,
    layerId,
    visible: true,
    locked: false,
    opacity: 1,
    blendMode: 'normal',
    printable: true,
    exportable: true,
    childIds: objects.map((o) => o.id),
    transform: {
      x: minX,
      y: minY,
      width: Math.max(1, maxX - minX),
      height: Math.max(1, maxY - minY),
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      flipX: false,
      flipY: false,
      pivotX: 0.5,
      pivotY: 0.5,
    },
    fill: createDefaultFill(cfg.strokeColor, 'none'),
    stroke: createDefaultStroke(cfg.strokeColor, 0),
    effects: [],
  };
  objects.forEach((o) => { o.parentId = groupId; });
  return {
    objects: [...objects, group],
    rootObject: group,
    selectedIds: [groupId],
    label: groupName,
  };
}
