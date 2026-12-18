import { createId } from '../core/id.js';
import { clamp, dist } from '../geometry/math.js';
import { simplifyAnchors } from '../geometry/pathOps.js';

export const PENCIL_BRUSH_MODES = [
  { id: 'free', label: 'Lápis Livre', shortLabel: 'Livre', icon: 'pencil', desc: 'Traço livre clássico com simplificação' },
  { id: 'stabilizer', label: 'Stroke Stabilizer', shortLabel: 'Stabilizer', icon: 'brushStabilizer', desc: 'Zona morta circular e amortecimento anti-tremor' },
  { id: 'streamline', label: 'Streamline Brush', shortLabel: 'Streamline', icon: 'brushStreamline', desc: 'Filtro de fluxo contínuo adaptativo à velocidade' },
  { id: 'rope', label: 'Rope Brush', shortLabel: 'Rope', icon: 'brushRope', desc: 'Ponta puxada por corda rígida para curvas e quinas firmes' },
  { id: 'bristle', label: 'Long Bristle Brush', shortLabel: 'Long Bristle', icon: 'brushBristle', desc: 'Feixe de cerdas longas com leque dinâmico e pontas afiladas' },
  { id: 'calligraphy', label: 'Smooth Calligraphy Brush', shortLabel: 'Calligraphy', icon: 'brushCalligraphy', desc: 'Pena elíptica inclinada com contorno suave e resposta à velocidade' },
];

export const DEFAULT_BRUSH_CONFIG = {
  color: '#A78BFA',
  strokeWidth: 4,
  stabilizerRadius: 24,
  stabilizerStrength: 78,
  stabilizerCatchUp: true,
  streamlineStrength: 75,
  ropeLength: 36,
  ropeCatchUp: false,
  bristleCount: 9,
  bristleWidth: 20,
  bristleLength: 72,
  bristleSpread: 55,
  bristleTaper: 85,
  calligraphyWidth: 26,
  calligraphyAngle: 35,
  calligraphyRoundness: 24,
  calligraphyStreamline: 72,
  calligraphyVelocity: 45,
};

export function resolveBrushConfig(doc) {
  return {
    ...DEFAULT_BRUSH_CONFIG,
    ...(doc?.brushConfig || {}),
  };
}

function normalizeVec(dx, dy, fx = 1, fy = 0) {
  const l = Math.hypot(dx, dy);
  if (l > 1e-6) return { x: dx / l, y: dy / l };
  const fl = Math.hypot(fx, fy);
  if (fl > 1e-6) return { x: fx / fl, y: fy / fl };
  return { x: 1, y: 0 };
}

/**
 * Fits clean smooth cubic Bezier handles across open or closed anchor polylines,
 * clamping handle magnitudes safely to prevent overshoots/loops.
 */
export function fitSmoothAnchors(pts, closed = false, smoothFactor = 0.28, tolerance = 1.5) {
  if (!pts || pts.length === 0) return [];
  if (pts.length === 1) {
    return [{ id: createId('vtx'), x: pts[0].x, y: pts[0].y, inHandle: null, outHandle: null, type: 'smooth' }];
  }
  const raw = pts.map((p) => ({
    id: createId('vtx'),
    x: p.x,
    y: p.y,
    inHandle: null,
    outHandle: null,
    type: 'smooth',
  }));
  const simplified = tolerance > 0.4 ? simplifyAnchors(raw, tolerance, closed) : raw;
  const n = simplified.length;
  if (n < 2 || smoothFactor <= 0.01) return simplified;

  for (let i = 0; i < n; i++) {
    if (!closed && (i === 0 || i === n - 1)) continue;
    const prev = simplified[(i - 1 + n) % n];
    const curr = simplified[i];
    const next = simplified[(i + 1) % n];
    const dPrev = dist(prev, curr);
    const dNext = dist(curr, next);
    if (dPrev < 0.5 || dNext < 0.5) continue;

    const tx = next.x - prev.x;
    const ty = next.y - prev.y;
    const tLen = Math.hypot(tx, ty);
    if (tLen < 1e-4) continue;
    const ux = tx / tLen;
    const uy = ty / tLen;

    const hInLen = Math.min(dPrev * 0.42, dPrev * smoothFactor * 1.15);
    const hOutLen = Math.min(dNext * 0.42, dNext * smoothFactor * 1.15);
    curr.inHandle = { x: curr.x - ux * hInLen, y: curr.y - uy * hInLen };
    curr.outHandle = { x: curr.x + ux * hOutLen, y: curr.y + uy * hOutLen };
  }
  return simplified;
}

function chaikinSmoothOpen(pts, iterations = 1, ratio = 0.25) {
  let curr = pts.map((p) => ({ ...p }));
  for (let it = 0; it < iterations; it++) {
    if (curr.length < 3) break;
    const out = [curr[0]];
    for (let i = 0; i < curr.length - 1; i++) {
      const a = curr[i];
      const b = curr[i + 1];
      out.push({
        x: a.x + (b.x - a.x) * ratio,
        y: a.y + (b.y - a.y) * ratio,
        v: ((a.v ?? 0) + (b.v ?? 0)) * 0.5,
      });
      out.push({
        x: a.x + (b.x - a.x) * (1 - ratio),
        y: a.y + (b.y - a.y) * (1 - ratio),
        v: ((a.v ?? 0) + (b.v ?? 0)) * 0.5,
      });
    }
    out.push(curr[curr.length - 1]);
    curr = out;
  }
  return curr;
}

/**
 * Exact rotated-ellipse Minkowski envelope offset vector for nib normal `(nx, ny)`.
 */
function computeCalligraphyNibOffset(nx, ny, rx, ry, cosA, sinA) {
  const nxl = nx * cosA + ny * sinA;
  const nyl = -nx * sinA + ny * cosA;
  const denom = Math.hypot(rx * nxl, ry * nyl);
  if (denom < 1e-6) return { x: nx * rx, y: ny * rx };
  const ex = (rx * rx * nxl) / denom;
  const ey = (ry * ry * nyl) / denom;
  return {
    x: ex * cosA - ey * sinA,
    y: ex * sinA + ey * cosA,
  };
}

/**
 * Builds a smooth closed vector calligraphic ribbon outline from trajectory points `{ x, y, v }`.
 */
export function buildCalligraphyOutlineAnchors(rawSpine, cfg = DEFAULT_BRUSH_CONFIG) {
  const width = Math.max(2, Number(cfg.calligraphyWidth) || 26);
  const angleRad = ((Number(cfg.calligraphyAngle) || 0) * Math.PI) / 180;
  const roundness = clamp((Number(cfg.calligraphyRoundness) || 24) / 100, 0.08, 1);
  const velSensitivity = clamp((Number(cfg.calligraphyVelocity) || 0) / 100, 0, 1);
  const cosA = Math.cos(angleRad);
  const sinA = Math.sin(angleRad);
  const rx = width * 0.5;
  const ry = rx * roundness;

  if (!rawSpine || rawSpine.length === 0) return [];
  if (rawSpine.length === 1 || (rawSpine.length === 2 && dist(rawSpine[0], rawSpine[1]) < 1.5)) {
    // Crisp tilted elliptic calligraphic nib stamp
    const c = rawSpine[0];
    const k = 0.5522847498;
    const mapPt = (lx, ly) => ({
      x: c.x + lx * cosA - ly * sinA,
      y: c.y + lx * sinA + ly * cosA,
    });
    const pts = [
      { p: mapPt(rx, 0), inV: mapPt(rx, -ry * k), outV: mapPt(rx, ry * k) },
      { p: mapPt(0, ry), inV: mapPt(rx * k, ry), outV: mapPt(-rx * k, ry) },
      { p: mapPt(-rx, 0), inV: mapPt(-rx, ry * k), outV: mapPt(-rx, -ry * k) },
      { p: mapPt(0, -ry), inV: mapPt(-rx * k, -ry), outV: mapPt(rx * k, -ry) },
    ];
    return pts.map((item) => ({
      id: createId('vtx'),
      x: item.p.x,
      y: item.p.y,
      inHandle: item.inV,
      outHandle: item.outV,
      type: 'symmetric',
    }));
  }

  // Resample & gently smooth spine for clean edge progression without pinching
  const spine = chaikinSmoothOpen(rawSpine, 1, 0.25);
  const deduped = [spine[0]];
  for (let i = 1; i < spine.length; i++) {
    if (dist(deduped[deduped.length - 1], spine[i]) >= 1.2 || i === spine.length - 1) {
      deduped.push(spine[i]);
    }
  }
  if (deduped.length < 2) {
    return buildCalligraphyOutlineAnchors([rawSpine[0]], cfg);
  }

  const upper = [];
  const lower = [];
  let prevV = deduped[0].v || 0;

  for (let i = 0; i < deduped.length; i++) {
    const prev = deduped[Math.max(0, i - 1)];
    const next = deduped[Math.min(deduped.length - 1, i + 1)];
    const tan = normalizeVec(next.x - prev.x, next.y - prev.y);
    const nx = -tan.y;
    const ny = tan.x;

    const rawV = deduped[i].v || 0;
    prevV = prevV * 0.65 + rawV * 0.35;
    const speedFactor = clamp(1 - velSensitivity * 0.65 * clamp(prevV / 1.8, 0, 1), 0.28, 1);

    const off = computeCalligraphyNibOffset(nx, ny, rx * speedFactor, ry * speedFactor, cosA, sinA);
    upper.push({ x: deduped[i].x + off.x, y: deduped[i].y + off.y });
    lower.push({ x: deduped[i].x - off.x, y: deduped[i].y - off.y });
  }

  // Smooth rounded elliptic end caps at end and start aligned with nib & stroke tangents
  const endCenter = deduped[deduped.length - 1];
  const endTan = normalizeVec(endCenter.x - deduped[deduped.length - 2].x, endCenter.y - deduped[deduped.length - 2].y);
  const endScale = clamp(1 - velSensitivity * 0.65 * clamp((deduped[deduped.length - 1].v || 0) / 1.8, 0, 1), 0.28, 1);
  const endCapOff = computeCalligraphyNibOffset(endTan.x, endTan.y, rx * endScale, ry * endScale, cosA, sinA);
  const endCapPt = { x: endCenter.x + endCapOff.x, y: endCenter.y + endCapOff.y };

  const startCenter = deduped[0];
  const startTan = normalizeVec(deduped[1].x - startCenter.x, deduped[1].y - startCenter.y);
  const startScale = clamp(1 - velSensitivity * 0.65 * clamp((deduped[0].v || 0) / 1.8, 0, 1), 0.28, 1);
  const startCapOff = computeCalligraphyNibOffset(-startTan.x, -startTan.y, rx * startScale, ry * startScale, cosA, sinA);
  const startCapPt = { x: startCenter.x + startCapOff.x, y: startCenter.y + startCapOff.y };

  const simplifyTol = clamp(width * 0.035, 0.6, 2.5);
  const upSimple = simplifyAnchors(
    upper.map((p) => ({ id: createId('vtx'), x: p.x, y: p.y, inHandle: null, outHandle: null, type: 'smooth' })),
    simplifyTol,
    false
  );
  const lowSimple = simplifyAnchors(
    lower.slice().reverse().map((p) => ({ id: createId('vtx'), x: p.x, y: p.y, inHandle: null, outHandle: null, type: 'smooth' })),
    simplifyTol,
    false
  );

  const ringPts = [
    ...upSimple,
    { id: createId('vtx'), x: endCapPt.x, y: endCapPt.y, inHandle: null, outHandle: null, type: 'smooth' },
    ...lowSimple,
    { id: createId('vtx'), x: startCapPt.x, y: startCapPt.y, inHandle: null, outHandle: null, type: 'smooth' },
  ];

  return fitSmoothAnchors(ringPts, true, 0.3, 0);
}

/**
 * Builds closed tapered vector filament subpaths from simulated bristle hair tracks.
 */
export function buildBristleSubpaths(bristleTracks, cfg = DEFAULT_BRUSH_CONFIG) {
  const taperPct = clamp((Number(cfg.bristleTaper) || 85) / 100, 0.1, 1);
  const baseBundleW = Math.max(4, Number(cfg.bristleWidth) || 20);
  const nHairs = Math.max(3, bristleTracks.length);
  const maxHairHalfW = clamp((baseBundleW / nHairs) * 0.62, 0.65, 3.2);
  const subpaths = [];

  bristleTracks.forEach((track, idx) => {
    const pts = track.points || [];
    if (pts.length < 2) return;
    // Check total length
    let totalLen = 0;
    const cumLen = [0];
    for (let i = 1; i < pts.length; i++) {
      totalLen += dist(pts[i - 1], pts[i]);
      cumLen.push(totalLen);
    }
    if (totalLen < 2.5) return;

    const hairScale = track.thicknessScale || 1;
    const upper = [];
    const lower = [];

    for (let i = 0; i < pts.length; i++) {
      const s = cumLen[i] / totalLen;
      // Asymmetric calligraphic bristle profile: thick near 0.25, sharp tapered tail at s=1
      const envStart = Math.pow(Math.sin(Math.min(1, s / 0.25) * (Math.PI * 0.5)), 0.65);
      const envTail = Math.pow(Math.max(0, 1 - s), 0.45 + taperPct * 0.85);
      const env = Math.max(0.06, envStart * envTail * (1 - taperPct * 0.15 + 0.15));
      const hw = maxHairHalfW * hairScale * env;

      const prev = pts[Math.max(0, i - 1)];
      const next = pts[Math.min(pts.length - 1, i + 1)];
      const tan = normalizeVec(next.x - prev.x, next.y - prev.y);
      const nx = -tan.y;
      const ny = tan.x;
      upper.push({ x: pts[i].x + nx * hw, y: pts[i].y + ny * hw });
      lower.push({ x: pts[i].x - nx * hw, y: pts[i].y - ny * hw });
    }

    const startTip = pts[0];
    const endTip = pts[pts.length - 1];
    const tol = 0.65;
    const upSimple = simplifyAnchors(
      upper.map((p) => ({ id: createId('vtx'), x: p.x, y: p.y, inHandle: null, outHandle: null, type: 'smooth' })),
      tol,
      false
    );
    const lowSimple = simplifyAnchors(
      lower.slice().reverse().map((p) => ({ id: createId('vtx'), x: p.x, y: p.y, inHandle: null, outHandle: null, type: 'smooth' })),
      tol,
      false
    );

    const ring = [
      { id: createId('vtx'), x: startTip.x, y: startTip.y, inHandle: null, outHandle: null, type: 'corner' },
      ...upSimple,
      { id: createId('vtx'), x: endTip.x, y: endTip.y, inHandle: null, outHandle: null, type: 'corner' },
      ...lowSimple,
    ];
    const fitted = fitSmoothAnchors(ring, true, 0.24, 0);
    // Keep start/end tips sharp
    if (fitted.length >= 2) {
      fitted[0].type = 'corner';
      fitted[0].inHandle = null;
      fitted[0].outHandle = null;
      const endTipIdx = 1 + upSimple.length;
      if (fitted[endTipIdx]) {
        fitted[endTipIdx].type = 'corner';
        fitted[endTipIdx].inHandle = null;
        fitted[endTipIdx].outHandle = null;
      }
    }
    subpaths.push({
      id: createId('sub'),
      closed: true,
      anchors: fitted,
      bristleIndex: idx,
    });
  });

  return subpaths;
}

/**
 * Creates a live stateful brush session driven by pointerdown -> pointermove -> pointerup.
 */
export function createBrushSession(mode = 'free', docOrCfg = {}, startPt = { x: 0, y: 0 }, zoom = 1) {
  const cfg = docOrCfg?.brushConfig ? resolveBrushConfig(docOrCfg) : { ...DEFAULT_BRUSH_CONFIG, ...docOrCfg };
  const pencilSmoothing = Number(docOrCfg?.pencilSmoothing ?? 45);
  const pencilPrecision = Number(docOrCfg?.pencilPrecision ?? 6);
  const safeZoom = Math.max(0.05, zoom || 1);
  const now0 = typeof performance !== 'undefined' ? performance.now() : Date.now();

  const rawPoints = [{ x: startPt.x, y: startPt.y, t: now0 }];
  const strokePoints = [{ x: startPt.x, y: startPt.y, v: 0, t: now0 }];

  let nib = { x: startPt.x, y: startPt.y };
  let pointer = { x: startPt.x, y: startPt.y };
  let lastT = now0;
  let lastTangent = { x: 1, y: 0 };
  let smoothVel = 0;

  // Bristle tuft initialization
  const bristleCount = clamp(Math.round(cfg.bristleCount || 9), 3, 18);
  const bristles = [];
  if (mode === 'bristle') {
    for (let k = 0; k < bristleCount; k++) {
      const frac = bristleCount === 1 ? 0 : (k / (bristleCount - 1)) * 2 - 1; // [-1..1]
      const jitter = Math.sin(k * 12.9898) * 0.14;
      const lenVariance = 0.65 + ((Math.sin(k * 78.233) * 0.5 + 0.5) * 0.65);
      const thickVariance = 0.72 + ((Math.cos(k * 43.17) * 0.5 + 0.5) * 0.48);
      bristles.push({
        u: clamp(frac + jitter, -1.08, 1.08),
        lenVariance,
        thicknessScale: thickVariance,
        x: startPt.x,
        y: startPt.y,
        points: [{ x: startPt.x, y: startPt.y }],
      });
    }
  }

  function step(rawPt, timestampMs = null, currentZoom = safeZoom) {
    const z = Math.max(0.05, currentZoom || 1);
    const tNow = timestampMs ?? (typeof performance !== 'undefined' ? performance.now() : Date.now());
    const dt = Math.max(4, tNow - lastT);
    const stepDist = dist(pointer, rawPt);
    if (stepDist < 0.35 / z) return false;

    const instVel = (stepDist * z) / dt; // screen px / ms
    smoothVel = smoothVel * 0.72 + instVel * 0.28;
    pointer = { x: rawPt.x, y: rawPt.y };
    rawPoints.push({ x: rawPt.x, y: rawPt.y, t: tNow });
    lastT = tNow;

    if (mode === 'free') {
      const last = strokePoints[strokePoints.length - 1];
      if (dist(last, pointer) >= 3.2 / z) {
        nib = { ...pointer };
        strokePoints.push({ x: pointer.x, y: pointer.y, v: smoothVel, t: tNow });
      }
      return true;
    }

    if (mode === 'stabilizer') {
      const rWorld = Math.max(4, Number(cfg.stabilizerRadius) || 24) / z;
      const strength = clamp((Number(cfg.stabilizerStrength) || 78) / 100, 0.05, 0.98);
      const d = dist(nib, pointer);
      if (d > rWorld) {
        const dir = normalizeVec(pointer.x - nib.x, pointer.y - nib.y);
        const rimTarget = { x: pointer.x - dir.x * rWorld, y: pointer.y - dir.y * rWorld };
        const pull = clamp(1 - strength * 0.72, 0.14, 0.95);
        nib = {
          x: nib.x + (rimTarget.x - nib.x) * pull,
          y: nib.y + (rimTarget.y - nib.y) * pull,
        };
      } else {
        // Gentle micro-relaxation inside radius so tight curves still turn gracefully
        const micro = clamp((1 - strength) * 0.18, 0.01, 0.18);
        nib = {
          x: nib.x + (pointer.x - nib.x) * micro,
          y: nib.y + (pointer.y - nib.y) * micro,
        };
      }
      const last = strokePoints[strokePoints.length - 1];
      if (dist(last, nib) >= 1.5 / z) {
        strokePoints.push({ x: nib.x, y: nib.y, v: smoothVel, t: tNow });
      }
      return true;
    }

    if (mode === 'streamline') {
      const s = clamp((Number(cfg.streamlineStrength) || 75) / 100, 0.05, 0.98);
      const speedBoost = clamp(smoothVel * 0.16, 0, 0.28);
      const alpha = clamp(1 - s * 0.88 + speedBoost, 0.08, 0.85);
      nib = {
        x: nib.x + (pointer.x - nib.x) * alpha,
        y: nib.y + (pointer.y - nib.y) * alpha,
      };
      const last = strokePoints[strokePoints.length - 1];
      if (dist(last, nib) >= 1.4 / z) {
        strokePoints.push({ x: nib.x, y: nib.y, v: smoothVel, t: tNow });
      }
      return true;
    }

    if (mode === 'rope') {
      const ropeW = Math.max(4, Number(cfg.ropeLength) || 36) / z;
      const d = dist(nib, pointer);
      if (d > ropeW) {
        const dir = normalizeVec(pointer.x - nib.x, pointer.y - nib.y);
        nib = {
          x: pointer.x - dir.x * ropeW,
          y: pointer.y - dir.y * ropeW,
        };
        const last = strokePoints[strokePoints.length - 1];
        if (dist(last, nib) >= 1.2 / z) {
          strokePoints.push({ x: nib.x, y: nib.y, v: smoothVel, t: tNow });
        }
      }
      return true;
    }

    if (mode === 'calligraphy') {
      const s = clamp((Number(cfg.calligraphyStreamline) || 72) / 100, 0.05, 0.96);
      const alpha = clamp(1 - s * 0.82, 0.12, 0.9);
      nib = {
        x: nib.x + (pointer.x - nib.x) * alpha,
        y: nib.y + (pointer.y - nib.y) * alpha,
      };
      const last = strokePoints[strokePoints.length - 1];
      if (dist(last, nib) >= 1.5 / z) {
        strokePoints.push({ x: nib.x, y: nib.y, v: smoothVel, t: tNow });
      }
      return true;
    }

    if (mode === 'bristle') {
      // Smooth spine lightly first, then drive bristle hair particles
      nib = {
        x: nib.x + (pointer.x - nib.x) * 0.42,
        y: nib.y + (pointer.y - nib.y) * 0.42,
      };
      const prevSpine = strokePoints[strokePoints.length - 1];
      const moved = dist(prevSpine, nib);
      if (moved >= 1.4 / z) {
        const nextTan = normalizeVec(nib.x - prevSpine.x, nib.y - prevSpine.y, lastTangent.x, lastTangent.y);
        const turnCross = Math.abs(lastTangent.x * nextTan.y - lastTangent.y * nextTan.x);
        lastTangent = nextTan;
        strokePoints.push({ x: nib.x, y: nib.y, v: smoothVel, t: tNow });

        const bundleHalfW = Math.max(2, Number(cfg.bristleWidth) || 20) * 0.5;
        const lengthPct = clamp((Number(cfg.bristleLength) || 72) / 100, 0.1, 1);
        const spreadPct = clamp((Number(cfg.bristleSpread) || 55) / 100, 0, 1.5);
        const fan = 1 + turnCross * spreadPct * 1.4;
        const normX = -nextTan.y;
        const normY = nextTan.x;

        bristles.forEach((b) => {
          const lagDist = lengthPct * 14 * b.lenVariance;
          const latOffset = b.u * bundleHalfW * fan;
          const targetX = nib.x + normX * latOffset - nextTan.x * lagDist * 0.25;
          const targetY = nib.y + normY * latOffset - nextTan.y * lagDist * 0.25;
          const follow = clamp(0.68 - lengthPct * 0.34 * b.lenVariance, 0.22, 0.85);
          b.x += (targetX - b.x) * follow;
          b.y += (targetY - b.y) * follow;
          const lastB = b.points[b.points.length - 1];
          if (dist(lastB, b) >= 1.4 / z) {
            b.points.push({ x: b.x, y: b.y });
          }
        });
      }
      return true;
    }

    return true;
  }

  function finish() {
    if (mode === 'stabilizer' && cfg.stabilizerCatchUp && strokePoints.length >= 2) {
      const tailDist = dist(nib, pointer);
      if (tailDist > 2) {
        // Gentle catch-up easing half-way toward release point without straight kink
        const mid = { x: (nib.x + pointer.x) * 0.5, y: (nib.y + pointer.y) * 0.5 };
        strokePoints.push({ x: mid.x, y: mid.y, v: smoothVel, t: lastT });
        strokePoints.push({ x: pointer.x, y: pointer.y, v: smoothVel, t: lastT });
        nib = { ...pointer };
      }
    } else if (mode === 'rope' && cfg.ropeCatchUp && strokePoints.length >= 1) {
      if (dist(nib, pointer) > 1) {
        strokePoints.push({ x: pointer.x, y: pointer.y, v: smoothVel, t: lastT });
        nib = { ...pointer };
      }
    } else if (mode === 'streamline' && strokePoints.length >= 2) {
      const tailDist = dist(nib, pointer);
      if (tailDist > 1.5) {
        strokePoints.push({ x: (nib.x + pointer.x) * 0.5, y: (nib.y + pointer.y) * 0.5, v: smoothVel, t: lastT });
        strokePoints.push({ x: pointer.x, y: pointer.y, v: smoothVel, t: lastT });
      }
    }

    return {
      mode,
      cfg,
      rawPoints,
      strokePoints,
      bristles,
      pencilSmoothing,
      pencilPrecision,
    };
  }

  function getGuideState(currentZoom = safeZoom) {
    const z = Math.max(0.05, currentZoom || 1);
    return {
      mode,
      cfg,
      nib: { ...nib },
      pointer: { ...pointer },
      radiusWorld:
        mode === 'stabilizer'
          ? Math.max(4, Number(cfg.stabilizerRadius) || 24) / z
          : mode === 'rope'
          ? Math.max(4, Number(cfg.ropeLength) || 36) / z
          : mode === 'bristle'
          ? Math.max(2, Number(cfg.bristleWidth) || 20) * 0.5
          : 0,
      strokePoints,
      bristles,
    };
  }

  return {
    mode,
    step,
    finish,
    getGuideState,
  };
}

/**
 * Converts a finished brush session result into vector subpaths + stroke/fill descriptor.
 */
export function buildVectorResultFromBrushSession(result) {
  const { mode, cfg, strokePoints, bristles, pencilSmoothing, pencilPrecision } = result;
  const color = cfg?.color || '#A78BFA';
  const strokeW = Math.max(0.5, Number(cfg?.strokeWidth) || 3);

  if (mode === 'calligraphy') {
    const anchors = buildCalligraphyOutlineAnchors(strokePoints, cfg);
    if (anchors.length < 3) return null;
    return {
      kind: 'fill',
      label: 'Pincel Caligráfico Suave',
      closed: true,
      subpaths: [{ id: createId('sub'), closed: true, anchors }],
      fillColor: color,
    };
  }

  if (mode === 'bristle') {
    const subpaths = buildBristleSubpaths(bristles, cfg);
    if (subpaths.length === 0) {
      // Fallback single tapered stroke if short tap
      if (strokePoints.length < 2) return null;
      const anchors = fitSmoothAnchors(strokePoints, false, 0.3, 1.5);
      return {
        kind: 'stroke',
        label: 'Pincel Cerdas Longas',
        closed: false,
        subpaths: [{ id: createId('sub'), closed: false, anchors }],
        strokeColor: color,
        strokeWidth: Math.max(2, (cfg.bristleWidth || 20) * 0.25),
      };
    }
    return {
      kind: 'compoundFill',
      label: 'Pincel Cerdas Longas',
      closed: true,
      subpaths,
      fillColor: color,
    };
  }

  // Open smooth Bezier stroke modes: free, stabilizer, streamline, rope
  if (!strokePoints || strokePoints.length < 2) return null;

  let pts = strokePoints;
  let smoothFac = clamp((pencilSmoothing / 100) * 0.35, 0.05, 0.38);
  let tol = Math.max(1, pencilPrecision || 6);
  let label = 'Traço Lápis';

  if (mode === 'stabilizer') {
    pts = chaikinSmoothOpen(strokePoints, 1, 0.25);
    smoothFac = 0.32;
    tol = Math.max(1.5, Math.min(6, (cfg.stabilizerStrength || 78) * 0.055));
    label = 'Traço Stabilizer';
  } else if (mode === 'streamline') {
    const str = clamp((Number(cfg.streamlineStrength) || 75) / 100, 0.1, 1);
    pts = chaikinSmoothOpen(strokePoints, str > 0.6 ? 2 : 1, 0.25);
    smoothFac = 0.34;
    tol = Math.max(1.8, 2 + str * 4.5);
    label = 'Traço Streamline';
  } else if (mode === 'rope') {
    smoothFac = 0.28;
    tol = 2.2;
    label = 'Traço Rope';
  }

  const anchors = fitSmoothAnchors(pts, false, smoothFac, tol);
  if (anchors.length < 2) return null;
  return {
    kind: 'stroke',
    label,
    closed: false,
    subpaths: [{ id: createId('sub'), closed: false, anchors }],
    strokeColor: color,
    strokeWidth: strokeW,
  };
}

/**
 * Mirrors subpaths cleanly across center axis (cx, cy) for symmetry modes.
 */
export function mirrorBrushSubpaths(subpaths, cx, cy, mirrorX = false, mirrorY = false) {
  const mapPt = (pt) =>
    pt
      ? {
          x: mirrorX ? 2 * cx - pt.x : pt.x,
          y: mirrorY ? 2 * cy - pt.y : pt.y,
        }
      : null;

  return subpaths.map((sp) => ({
    ...sp,
    id: createId('sub'),
    anchors: sp.anchors.map((a) => ({
      ...a,
      id: createId('vtx'),
      ...mapPt(a),
      inHandle: mapPt(a.inHandle),
      outHandle: mapPt(a.outHandle),
    })),
  }));
}
