import { createId } from '../core/id.js';
import { cloneDeep } from '../core/objectManager.js';
import { clamp, dist } from './math.js';
import { normalizePathObjectWorld } from './nodeEngine.js';
import { applySubpathsToObject, getResolvedSubpaths, shapeToAnchors, subpathsToSvgPath } from './pathParser.js';

function seededRng(seed = 42) {
  let a = (Number(seed) || 1) >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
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

function getSubpathsFromInput(pathObjOrSubpaths) {
  if (Array.isArray(pathObjOrSubpaths)) return pathObjOrSubpaths;
  if (!pathObjOrSubpaths) return [];
  if (pathObjOrSubpaths.kind === 'shape') return [shapeToAnchors(pathObjOrSubpaths)];
  return getResolvedSubpaths(pathObjOrSubpaths);
}

function buildSmoothAnchors(pts, closed) {
  const n = pts.length;
  if (n < 2) return [];
  const anchors = pts.map((p) => ({
    id: createId('vtx'),
    x: p.x,
    y: p.y,
    inHandle: null,
    outHandle: null,
    type: 'smooth',
  }));
  for (let i = 0; i < n; i++) {
    if (!closed && (i === 0 || i === n - 1)) {
      anchors[i].type = 'corner';
      continue;
    }
    const prev = pts[(i - 1 + n) % n];
    const curr = pts[i];
    const next = pts[(i + 1) % n];
    const dx = next.x - prev.x;
    const dy = next.y - prev.y;
    const len = Math.hypot(dx, dy);
    if (len < 1e-4) continue;
    const ux = dx / len;
    const uy = dy / len;
    const d1 = dist(curr, prev) * 0.25;
    const d2 = dist(curr, next) * 0.25;
    anchors[i].inHandle = { x: curr.x - ux * d1, y: curr.y - uy * d1 };
    anchors[i].outHandle = { x: curr.x + ux * d2, y: curr.y + uy * d2 };
  }
  return anchors;
}

function buildCornerAnchors(pts) {
  return pts.map((p) => ({
    id: createId('vtx'),
    x: p.x,
    y: p.y,
    inHandle: null,
    outHandle: null,
    type: 'corner',
  }));
}

function subdivideSubpathUniform(sp, subdivisionsPerSeg) {
  const anchors = sp?.anchors || [];
  if (anchors.length < 2) return [];
  const closed = Boolean(sp.closed);
  const segCount = closed ? anchors.length : anchors.length - 1;
  const pts = [];
  const steps = Math.max(1, Math.round(subdivisionsPerSeg));

  for (let i = 0; i < segCount; i++) {
    const a = anchors[i];
    const b = anchors[(i + 1) % anchors.length];
    const isCurved = Boolean(a.outHandle || b.inHandle);
    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      if (!isCurved) {
        pts.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
      } else {
        pts.push(evalCubic(a, a.outHandle || a, b.inHandle || b, b, t));
      }
    }
  }
  if (!closed) {
    const last = anchors[anchors.length - 1];
    pts.push({ x: last.x, y: last.y });
  }
  return pts;
}

/**
 * Pure Roughen distortion: randomly displaces points along the path normal.
 */
export function applyRoughen(pathObjOrSubpaths, { size = 6, detail = 4, smooth = true, seed = 1337 } = {}) {
  const subpaths = getSubpathsFromInput(pathObjOrSubpaths);
  const rng = seededRng(seed);
  const amp = clamp(Number(size) || 0, 0, 80);
  const subCount = clamp(Number(detail) || 2, 1, 24);

  return subpaths.map((sp) => {
    const pts = subdivideSubpathUniform(sp, subCount);
    const n = pts.length;
    if (n < 2) return sp;
    const displaced = pts.map((p, i) => {
      const prev = pts[(i - 1 + n) % n];
      const next = pts[(i + 1) % n];
      let tx = next.x - prev.x;
      let ty = next.y - prev.y;
      if (!sp.closed && i === 0) {
        tx = next.x - p.x;
        ty = next.y - p.y;
      } else if (!sp.closed && i === n - 1) {
        tx = p.x - prev.x;
        ty = p.y - prev.y;
      }
      const len = Math.hypot(tx, ty) || 1;
      const nx = -ty / len;
      const ny = tx / len;
      const jitter = (rng() * 2 - 1) * amp;
      return { x: p.x + nx * jitter, y: p.y + ny * jitter };
    });
    return {
      id: createId('sub'),
      closed: Boolean(sp.closed),
      anchors: smooth ? buildSmoothAnchors(displaced, Boolean(sp.closed)) : buildCornerAnchors(displaced),
    };
  });
}

/**
 * Pure Zigzag distortion: inserts regular alternating peaks perpendicular to path segments.
 */
export function applyZigzag(pathObjOrSubpaths, { size = 8, ridgesPerSegment = 4, smooth = false } = {}) {
  const subpaths = getSubpathsFromInput(pathObjOrSubpaths);
  const amp = clamp(Number(size) || 0, 0, 80);
  const ridges = clamp(Math.round(Number(ridgesPerSegment) || 2), 1, 20);
  const samples = ridges * 2;

  return subpaths.map((sp) => {
    const pts = subdivideSubpathUniform(sp, samples);
    const n = pts.length;
    if (n < 2) return sp;
    const zigzagged = pts.map((p, i) => {
      const prev = pts[(i - 1 + n) % n];
      const next = pts[(i + 1) % n];
      let tx = next.x - prev.x;
      let ty = next.y - prev.y;
      if (!sp.closed && i === 0) {
        tx = next.x - p.x;
        ty = next.y - p.y;
      } else if (!sp.closed && i === n - 1) {
        tx = p.x - prev.x;
        ty = p.y - prev.y;
      }
      const len = Math.hypot(tx, ty) || 1;
      const nx = -ty / len;
      const ny = tx / len;
      const sign = i % 2 === 0 ? 1 : -1;
      const scale = (!sp.closed && (i === 0 || i === n - 1)) ? 0 : sign * amp;
      return { x: p.x + nx * scale, y: p.y + ny * scale };
    });
    return {
      id: createId('sub'),
      closed: Boolean(sp.closed),
      anchors: smooth ? buildSmoothAnchors(zigzagged, Boolean(sp.closed)) : buildCornerAnchors(zigzagged),
    };
  });
}

function intersectHorizontalLineWithPoly(poly, y) {
  const xs = [];
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % n];
    if ((a.y <= y && b.y > y) || (b.y <= y && a.y > y)) {
      const t = (y - a.y) / (b.y - a.y);
      xs.push(a.x + (b.x - a.x) * t);
    }
  }
  xs.sort((u, v) => u - v);
  return xs;
}

/**
 * Pure Scribble fill effect: generates hatch/scribble strokes filling the interior area
 * of a closed shape without altering the outer outline.
 */
export function applyScribble(pathObjOrSubpaths, {
  angle = 35,
  lineSpacing = 8,
  variation = 2.5,
  loopiness = 0.25,
  seed = 777,
} = {}) {
  const subpaths = getSubpathsFromInput(pathObjOrSubpaths);
  if (!subpaths.length) return [];
  const rng = seededRng(seed);
  const gap = clamp(Number(lineSpacing) || 8, 2, 48);
  const rad = ((Number(angle) || 0) * Math.PI) / 180;
  const cosA = Math.cos(rad);
  const sinA = Math.sin(rad);

  // Sample closed polygons and rotate them into horizontal scanline space
  const rotatedPolys = subpaths.map((sp) => {
    const pts = subdivideSubpathUniform(sp, 6);
    return pts.map((p) => ({
      x: p.x * cosA + p.y * sinA,
      y: -p.x * sinA + p.y * cosA,
    }));
  });

  let minY = Infinity;
  let maxY = -Infinity;
  rotatedPolys.forEach((poly) => poly.forEach((p) => {
    minY = Math.min(minY, p.y);
    maxY = Math.max(maxY, p.y);
  }));
  if (!Number.isFinite(minY) || maxY - minY < 1) return [];

  const toOrig = (rx, ry) => ({
    x: rx * cosA - ry * sinA,
    y: rx * sinA + ry * cosA,
  });

  const strokePts = [];
  let flip = false;
  for (let y = minY + gap * 0.5; y < maxY; y += gap) {
    const xs = [];
    rotatedPolys.forEach((poly) => {
      const hits = intersectHorizontalLineWithPoly(poly, y);
      for (let i = 0; i + 1 < hits.length; i += 2) {
        xs.push([hits[i], hits[i + 1]]);
      }
    });
    if (xs.length === 0) continue;
    const span = xs[0];
    const jitter = (rng() * 2 - 1) * variation;
    const xStart = span[0] + jitter;
    const xEnd = span[1] - jitter;
    const pA = toOrig(flip ? xEnd : xStart, y + (rng() - 0.5) * variation);
    const pB = toOrig(flip ? xStart : xEnd, y + (rng() - 0.5) * variation);
    strokePts.push(pA, pB);
    flip = !flip;
  }

  if (strokePts.length < 2) return [];
  const smooth = clamp(Number(loopiness) || 0, 0, 1) > 0.15;
  return [{
    id: createId('scribble'),
    closed: false,
    anchors: smooth ? buildSmoothAnchors(strokePts, false) : buildCornerAnchors(strokePts),
  }];
}

export function hasActivePathDistortEffects(obj) {
  return Boolean(
    obj &&
    (obj.kind === 'path' || obj.kind === 'shape') &&
    Array.isArray(obj.pathEffects) &&
    obj.pathEffects.some((ef) => ef && ef.enabled !== false)
  );
}

/**
 * Evaluates all active non-destructive pathEffects on an object and returns
 * { outlineD, scribbleD, subpaths, scribbleSubpaths }.
 */
export function evaluateObjectPathEffects(obj) {
  const baseSubpaths = obj.kind === 'shape' ? [shapeToAnchors(obj)] : getResolvedSubpaths(obj);
  const effects = Array.isArray(obj.pathEffects) ? obj.pathEffects.filter((e) => e && e.enabled !== false) : [];
  if (effects.length === 0) {
    return { subpaths: baseSubpaths, scribbleSubpaths: [], outlineD: subpathsToSvgPath(baseSubpaths), scribbleD: '' };
  }

  let curSubpaths = baseSubpaths;
  const scribbleSubpaths = [];

  for (const ef of effects) {
    if (ef.type === 'roughen') {
      curSubpaths = applyRoughen(curSubpaths, ef.params || {});
    } else if (ef.type === 'zigzag') {
      curSubpaths = applyZigzag(curSubpaths, ef.params || {});
    } else if (ef.type === 'scribble') {
      const sc = applyScribble(curSubpaths, ef.params || {});
      scribbleSubpaths.push(...sc);
    }
  }

  return {
    subpaths: curSubpaths,
    scribbleSubpaths,
    outlineD: subpathsToSvgPath(curSubpaths),
    scribbleD: subpathsToSvgPath(scribbleSubpaths),
  };
}

/**
 * Bakes non-destructive pathEffects permanently into real vector geometry.
 */
export function expandPathEffectsOnObject(obj) {
  if (!hasActivePathDistortEffects(obj)) return obj;
  const evalRes = evaluateObjectPathEffects(obj);
  let next = cloneDeep(obj);
  next.kind = 'path';
  delete next.shapeKind;
  delete next.cornerRadius;
  delete next.polygonSides;
  delete next.innerRadiusRatio;
  delete next.pathEffects;

  const combined = [...evalRes.subpaths, ...evalRes.scribbleSubpaths];
  next = applySubpathsToObject(next, combined);
  return normalizePathObjectWorld(next);
}
