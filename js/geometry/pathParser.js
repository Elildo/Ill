import { createId } from '../core/id.js';
import { resolveAnchorsLiveCorners, resolveSubpathLiveCorners } from './liveCornerEngine.js';

export function anchorsToSvgPath(anchors, closed) {
  if (!anchors || anchors.length === 0) return '';
  const resolved = resolveAnchorsLiveCorners(anchors, closed);
  if (!resolved || resolved.length === 0) return '';
  const parts = [`M ${resolved[0].x.toFixed(3)} ${resolved[0].y.toFixed(3)}`];
  const segCount = closed ? resolved.length : resolved.length - 1;
  for (let i = 0; i < segCount; i++) {
    const a = resolved[i];
    const b = resolved[(i + 1) % resolved.length];
    if (!a.outHandle && !b.inHandle) {
      parts.push(`L ${b.x.toFixed(3)} ${b.y.toFixed(3)}`);
    } else {
      const c1 = a.outHandle || { x: a.x, y: a.y };
      const c2 = b.inHandle || { x: b.x, y: b.y };
      parts.push(
        `C ${c1.x.toFixed(3)} ${c1.y.toFixed(3)}, ${c2.x.toFixed(3)} ${c2.y.toFixed(3)}, ${b.x.toFixed(3)} ${b.y.toFixed(3)}`
      );
    }
  }
  if (closed) parts.push('Z');
  return parts.join(' ');
}

export function getSubpaths(obj) {
  if (!obj) return [];
  if (Array.isArray(obj.subpaths) && obj.subpaths.length > 0) {
    return obj.subpaths.map((sp) => ({
      id: sp.id || createId('sub'),
      closed: Boolean(sp.closed),
      anchors: sp.anchors || [],
    }));
  }
  if (Array.isArray(obj.anchors) && obj.anchors.length > 0) {
    return [
      {
        id: obj.subpathId || 'sub_0',
        closed: Boolean(obj.closed),
        anchors: obj.anchors,
      },
    ];
  }
  return [];
}

export function getResolvedSubpaths(obj) {
  return getSubpaths(obj).map((sp) => resolveSubpathLiveCorners(sp));
}

export function applySubpathsToObject(obj, subpaths) {
  const clean = (subpaths || []).filter((sp) => sp.anchors && sp.anchors.length > 0);
  const first = clean[0] || { id: 'sub_0', closed: false, anchors: [] };
  const next = {
    ...obj,
    anchors: first.anchors,
    closed: Boolean(first.closed),
    subpathId: first.id || obj.subpathId || 'sub_0',
  };
  if (clean.length > 1) {
    next.subpaths = clean.map((sp) => ({
      id: sp.id || createId('sub'),
      closed: Boolean(sp.closed),
      anchors: sp.anchors,
    }));
  } else {
    delete next.subpaths;
  }
  return next;
}

export function subpathsToSvgPath(subpaths) {
  return (subpaths || [])
    .filter((sp) => sp.anchors && sp.anchors.length > 0)
    .map((sp) => anchorsToSvgPath(sp.anchors, sp.closed))
    .join(' ');
}

export function pathObjectToSvgPath(obj) {
  if (!obj) return '';
  if (obj.kind === 'shape') {
    const res = shapeToAnchors(obj);
    return anchorsToSvgPath(res.anchors, res.closed);
  }
  const subs = getSubpaths(obj);
  return subpathsToSvgPath(subs);
}

export function shapeToAnchors(shape) {
  const { width: w, height: h } = shape.transform;
  const kind = shape.shapeKind;

  if (kind === 'line') {
    return {
      closed: false,
      anchors: [
        { id: createId('vtx'), x: 0, y: 0, inHandle: null, outHandle: null, type: 'corner' },
        { id: createId('vtx'), x: w, y: h, inHandle: null, outHandle: null, type: 'corner' },
      ],
    };
  }

  if (kind === 'rect' || (kind === 'roundedRect' && shape.cornerRadius <= 0)) {
    return {
      closed: true,
      anchors: [
        { id: createId('vtx'), x: 0, y: 0, inHandle: null, outHandle: null, type: 'corner' },
        { id: createId('vtx'), x: w, y: 0, inHandle: null, outHandle: null, type: 'corner' },
        { id: createId('vtx'), x: w, y: h, inHandle: null, outHandle: null, type: 'corner' },
        { id: createId('vtx'), x: 0, y: h, inHandle: null, outHandle: null, type: 'corner' },
      ],
    };
  }

  if (kind === 'roundedRect') {
    const r = Math.min(shape.cornerRadius, w / 2, h / 2);
    const k = 0.5522847498 * r;
    return {
      closed: true,
      anchors: [
        { id: createId('vtx'), x: r, y: 0, inHandle: { x: r - k, y: 0 }, outHandle: null, type: 'corner' },
        { id: createId('vtx'), x: w - r, y: 0, inHandle: null, outHandle: { x: w - r + k, y: 0 }, type: 'corner' },
        { id: createId('vtx'), x: w, y: r, inHandle: { x: w, y: r - k }, outHandle: null, type: 'corner' },
        { id: createId('vtx'), x: w, y: h - r, inHandle: null, outHandle: { x: w, y: h - r + k }, type: 'corner' },
        { id: createId('vtx'), x: w - r, y: h, inHandle: { x: w - r + k, y: h }, outHandle: null, type: 'corner' },
        { id: createId('vtx'), x: r, y: h, inHandle: null, outHandle: { x: r - k, y: h }, type: 'corner' },
        { id: createId('vtx'), x: 0, y: h - r, inHandle: { x: 0, y: h - r + k }, outHandle: null, type: 'corner' },
        { id: createId('vtx'), x: 0, y: r, inHandle: null, outHandle: { x: 0, y: r - k }, type: 'corner' },
      ],
    };
  }

  if (kind === 'ellipse' || kind === 'circle') {
    const rx = w / 2, ry = h / 2;
    const kx = rx * 0.5522847498, ky = ry * 0.5522847498;
    return {
      closed: true,
      anchors: [
        { id: createId('vtx'), x: rx, y: 0, inHandle: { x: rx - kx, y: 0 }, outHandle: { x: rx + kx, y: 0 }, type: 'symmetric' },
        { id: createId('vtx'), x: w, y: ry, inHandle: { x: w, y: ry - ky }, outHandle: { x: w, y: ry + ky }, type: 'symmetric' },
        { id: createId('vtx'), x: rx, y: h, inHandle: { x: rx + kx, y: h }, outHandle: { x: rx - kx, y: h }, type: 'symmetric' },
        { id: createId('vtx'), x: 0, y: ry, inHandle: { x: 0, y: ry + ky }, outHandle: { x: 0, y: ry - ky }, type: 'symmetric' },
      ],
    };
  }

  const sides = Math.max(3, Math.round(shape.sides || 6));
  const rx = w / 2, ry = h / 2;
  const anchors = [];
  for (let i = 0; i < sides; i++) {
    const angle = (i / sides) * Math.PI * 2 - Math.PI / 2;
    anchors.push({
      id: createId('vtx'),
      x: rx + rx * Math.cos(angle),
      y: ry + ry * Math.sin(angle),
      inHandle: null,
      outHandle: null,
      type: 'corner',
    });
  }
  return { closed: true, anchors };
}

function arcToCubicSegments(x1, y1, rxIn, ryIn, phiDeg, largeArc, sweep, x2, y2) {
  if (Math.hypot(x2 - x1, y2 - y1) < 1e-6) return [];
  let rx = Math.abs(rxIn);
  let ry = Math.abs(ryIn);
  if (rx < 1e-6 || ry < 1e-6) {
    return [{ x1, y1, c1: null, c2: null, x2, y2 }];
  }
  const phi = (phiDeg * Math.PI) / 180;
  const cosP = Math.cos(phi);
  const sinP = Math.sin(phi);
  const dx2 = (x1 - x2) / 2;
  const dy2 = (y1 - y2) / 2;
  const x1p = cosP * dx2 + sinP * dy2;
  const y1p = -sinP * dx2 + cosP * dy2;

  const lam = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
  if (lam > 1) {
    const s = Math.sqrt(lam);
    rx *= s;
    ry *= s;
  }

  const rx2 = rx * rx;
  const ry2 = ry * ry;
  const num = Math.max(0, rx2 * ry2 - rx2 * y1p * y1p - ry2 * x1p * x1p);
  const den = rx2 * y1p * y1p + ry2 * x1p * x1p || 1;
  const coef = (largeArc === sweep ? -1 : 1) * Math.sqrt(num / den);
  const cxp = coef * ((rx * y1p) / ry);
  const cyp = coef * (-(ry * x1p) / rx);

  const cx = cosP * cxp - sinP * cyp + (x1 + x2) / 2;
  const cy = sinP * cxp + cosP * cyp + (y1 + y2) / 2;

  const vecAngle = (ux, uy, vx, vy) => {
    const dot = ux * vx + uy * vy;
    const len = Math.hypot(ux, uy) * Math.hypot(vx, vy) || 1;
    let ang = Math.acos(Math.max(-1, Math.min(1, dot / len)));
    if (ux * vy - uy * vx < 0) ang = -ang;
    return ang;
  };

  const vx = (x1p - cxp) / rx;
  const vy = (y1p - cyp) / ry;
  const theta1 = vecAngle(1, 0, vx, vy);
  let dTheta = vecAngle(vx, vy, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
  if (!sweep && dTheta > 0) dTheta -= Math.PI * 2;
  if (sweep && dTheta < 0) dTheta += Math.PI * 2;

  const segs = Math.max(1, Math.ceil(Math.abs(dTheta) / (Math.PI / 2)));
  const delta = dTheta / segs;
  const alpha = (4 / 3) * Math.tan(delta / 4);
  const out = [];

  for (let i = 0; i < segs; i++) {
    const t1 = theta1 + i * delta;
    const t2 = t1 + delta;
    const cos1 = Math.cos(t1), sin1 = Math.sin(t1);
    const cos2 = Math.cos(t2), sin2 = Math.sin(t2);
    const p1x = cos1 - alpha * sin1;
    const p1y = sin1 + alpha * cos1;
    const p2x = cos2 + alpha * sin2;
    const p2y = sin2 - alpha * cos2;
    const mapPt = (px, py) => ({
      x: cx + cosP * rx * px - sinP * ry * py,
      y: cy + sinP * rx * px + cosP * ry * py,
    });
    const end = mapPt(cos2, sin2);
    out.push({
      c1: mapPt(p1x, p1y),
      c2: mapPt(p2x, p2y),
      x2: end.x,
      y2: end.y,
    });
  }
  return out;
}

export function svgPathToSubpaths(d) {
  const tokens = d.match(/[a-df-zA-DF-Z]|[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/g) ?? [];
  const subpaths = [];
  let currSub = null;
  let i = 0, cx = 0, cy = 0, startX = 0, startY = 0, cmd = '';
  let lastC2 = null;
  let lastQ = null;

  const ensureSub = () => {
    if (!currSub) {
      currSub = { id: createId('sub'), anchors: [], closed: false };
      subpaths.push(currSub);
    }
    return currSub;
  };
  const nextNum = () => {
    const val = parseFloat(tokens[i] ?? '0');
    i++;
    return isNaN(val) ? 0 : val;
  };
  const isCmd = (tok) => Boolean(tok && /^[a-zA-Z]$/.test(tok));

  while (i < tokens.length) {
    if (isCmd(tokens[i])) {
      cmd = tokens[i];
      i++;
    }
    switch (cmd) {
      case 'M': {
        cx = nextNum();
        cy = nextNum();
        startX = cx;
        startY = cy;
        currSub = { id: createId('sub'), anchors: [], closed: false };
        subpaths.push(currSub);
        currSub.anchors.push({ id: createId('vtx'), x: cx, y: cy, inHandle: null, outHandle: null, type: 'corner' });
        cmd = 'L';
        lastC2 = null;
        lastQ = null;
        break;
      }
      case 'm': {
        cx += nextNum();
        cy += nextNum();
        startX = cx;
        startY = cy;
        currSub = { id: createId('sub'), anchors: [], closed: false };
        subpaths.push(currSub);
        currSub.anchors.push({ id: createId('vtx'), x: cx, y: cy, inHandle: null, outHandle: null, type: 'corner' });
        cmd = 'l';
        lastC2 = null;
        lastQ = null;
        break;
      }
      case 'L': {
        const sub = ensureSub();
        cx = nextNum(); cy = nextNum();
        sub.anchors.push({ id: createId('vtx'), x: cx, y: cy, inHandle: null, outHandle: null, type: 'corner' });
        lastC2 = null; lastQ = null;
        break;
      }
      case 'l': {
        const sub = ensureSub();
        cx += nextNum(); cy += nextNum();
        sub.anchors.push({ id: createId('vtx'), x: cx, y: cy, inHandle: null, outHandle: null, type: 'corner' });
        lastC2 = null; lastQ = null;
        break;
      }
      case 'H': {
        const sub = ensureSub();
        cx = nextNum();
        sub.anchors.push({ id: createId('vtx'), x: cx, y: cy, inHandle: null, outHandle: null, type: 'corner' });
        lastC2 = null; lastQ = null;
        break;
      }
      case 'h': {
        const sub = ensureSub();
        cx += nextNum();
        sub.anchors.push({ id: createId('vtx'), x: cx, y: cy, inHandle: null, outHandle: null, type: 'corner' });
        lastC2 = null; lastQ = null;
        break;
      }
      case 'V': {
        const sub = ensureSub();
        cy = nextNum();
        sub.anchors.push({ id: createId('vtx'), x: cx, y: cy, inHandle: null, outHandle: null, type: 'corner' });
        lastC2 = null; lastQ = null;
        break;
      }
      case 'v': {
        const sub = ensureSub();
        cy += nextNum();
        sub.anchors.push({ id: createId('vtx'), x: cx, y: cy, inHandle: null, outHandle: null, type: 'corner' });
        lastC2 = null; lastQ = null;
        break;
      }
      case 'C': {
        const sub = ensureSub();
        const x1 = nextNum(), y1 = nextNum(), x2 = nextNum(), y2 = nextNum();
        cx = nextNum(); cy = nextNum();
        if (sub.anchors.length > 0) sub.anchors[sub.anchors.length - 1].outHandle = { x: x1, y: y1 };
        sub.anchors.push({ id: createId('vtx'), x: cx, y: cy, inHandle: { x: x2, y: y2 }, outHandle: null, type: 'smooth' });
        lastC2 = { x: x2, y: y2 }; lastQ = null;
        break;
      }
      case 'c': {
        const sub = ensureSub();
        const x1 = cx + nextNum(), y1 = cy + nextNum(), x2 = cx + nextNum(), y2 = cy + nextNum();
        cx += nextNum(); cy += nextNum();
        if (sub.anchors.length > 0) sub.anchors[sub.anchors.length - 1].outHandle = { x: x1, y: y1 };
        sub.anchors.push({ id: createId('vtx'), x: cx, y: cy, inHandle: { x: x2, y: y2 }, outHandle: null, type: 'smooth' });
        lastC2 = { x: x2, y: y2 }; lastQ = null;
        break;
      }
      case 'S': {
        const sub = ensureSub();
        const x2 = nextNum(), y2 = nextNum();
        const ex = nextNum(), ey = nextNum();
        const x1 = lastC2 ? 2 * cx - lastC2.x : cx;
        const y1 = lastC2 ? 2 * cy - lastC2.y : cy;
        cx = ex; cy = ey;
        if (sub.anchors.length > 0) sub.anchors[sub.anchors.length - 1].outHandle = { x: x1, y: y1 };
        sub.anchors.push({ id: createId('vtx'), x: cx, y: cy, inHandle: { x: x2, y: y2 }, outHandle: null, type: 'smooth' });
        lastC2 = { x: x2, y: y2 }; lastQ = null;
        break;
      }
      case 's': {
        const sub = ensureSub();
        const x2 = cx + nextNum(), y2 = cy + nextNum();
        const ex = cx + nextNum(), ey = cy + nextNum();
        const x1 = lastC2 ? 2 * cx - lastC2.x : cx;
        const y1 = lastC2 ? 2 * cy - lastC2.y : cy;
        cx = ex; cy = ey;
        if (sub.anchors.length > 0) sub.anchors[sub.anchors.length - 1].outHandle = { x: x1, y: y1 };
        sub.anchors.push({ id: createId('vtx'), x: cx, y: cy, inHandle: { x: x2, y: y2 }, outHandle: null, type: 'smooth' });
        lastC2 = { x: x2, y: y2 }; lastQ = null;
        break;
      }
      case 'Q': {
        const sub = ensureSub();
        const qx = nextNum(), qy = nextNum(), ex = nextNum(), ey = nextNum();
        const c1x = cx + (2 / 3) * (qx - cx), c1y = cy + (2 / 3) * (qy - cy);
        const c2x = ex + (2 / 3) * (qx - ex), c2y = ey + (2 / 3) * (qy - ey);
        cx = ex; cy = ey;
        if (sub.anchors.length > 0) sub.anchors[sub.anchors.length - 1].outHandle = { x: c1x, y: c1y };
        sub.anchors.push({ id: createId('vtx'), x: cx, y: cy, inHandle: { x: c2x, y: c2y }, outHandle: null, type: 'smooth' });
        lastQ = { x: qx, y: qy }; lastC2 = null;
        break;
      }
      case 'q': {
        const sub = ensureSub();
        const qx = cx + nextNum(), qy = cy + nextNum(), ex = cx + nextNum(), ey = cy + nextNum();
        const c1x = cx + (2 / 3) * (qx - cx), c1y = cy + (2 / 3) * (qy - cy);
        const c2x = ex + (2 / 3) * (qx - ex), c2y = ey + (2 / 3) * (qy - ey);
        cx = ex; cy = ey;
        if (sub.anchors.length > 0) sub.anchors[sub.anchors.length - 1].outHandle = { x: c1x, y: c1y };
        sub.anchors.push({ id: createId('vtx'), x: cx, y: cy, inHandle: { x: c2x, y: c2y }, outHandle: null, type: 'smooth' });
        lastQ = { x: qx, y: qy }; lastC2 = null;
        break;
      }
      case 'T': {
        const sub = ensureSub();
        const ex = nextNum(), ey = nextNum();
        const qx = lastQ ? 2 * cx - lastQ.x : cx;
        const qy = lastQ ? 2 * cy - lastQ.y : cy;
        const c1x = cx + (2 / 3) * (qx - cx), c1y = cy + (2 / 3) * (qy - cy);
        const c2x = ex + (2 / 3) * (qx - ex), c2y = ey + (2 / 3) * (qy - ey);
        cx = ex; cy = ey;
        if (sub.anchors.length > 0) sub.anchors[sub.anchors.length - 1].outHandle = { x: c1x, y: c1y };
        sub.anchors.push({ id: createId('vtx'), x: cx, y: cy, inHandle: { x: c2x, y: c2y }, outHandle: null, type: 'smooth' });
        lastQ = { x: qx, y: qy }; lastC2 = null;
        break;
      }
      case 't': {
        const sub = ensureSub();
        const ex = cx + nextNum(), ey = cy + nextNum();
        const qx = lastQ ? 2 * cx - lastQ.x : cx;
        const qy = lastQ ? 2 * cy - lastQ.y : cy;
        const c1x = cx + (2 / 3) * (qx - cx), c1y = cy + (2 / 3) * (qy - cy);
        const c2x = ex + (2 / 3) * (qx - ex), c2y = ey + (2 / 3) * (qy - ey);
        cx = ex; cy = ey;
        if (sub.anchors.length > 0) sub.anchors[sub.anchors.length - 1].outHandle = { x: c1x, y: c1y };
        sub.anchors.push({ id: createId('vtx'), x: cx, y: cy, inHandle: { x: c2x, y: c2y }, outHandle: null, type: 'smooth' });
        lastQ = { x: qx, y: qy }; lastC2 = null;
        break;
      }
      case 'A':
      case 'a': {
        const sub = ensureSub();
        const rx = nextNum(), ry = nextNum(), rot = nextNum(), la = nextNum(), sw = nextNum();
        const ex = cmd === 'a' ? cx + nextNum() : nextNum();
        const ey = cmd === 'a' ? cy + nextNum() : nextNum();
        const cubics = arcToCubicSegments(cx, cy, rx, ry, rot, Boolean(la), Boolean(sw), ex, ey);
        cubics.forEach((seg) => {
          if (seg.c1 && sub.anchors.length > 0) {
            sub.anchors[sub.anchors.length - 1].outHandle = seg.c1;
          }
          sub.anchors.push({
            id: createId('vtx'),
            x: seg.x2,
            y: seg.y2,
            inHandle: seg.c2 || null,
            outHandle: null,
            type: seg.c2 ? 'smooth' : 'corner',
          });
        });
        cx = ex; cy = ey;
        lastC2 = null; lastQ = null;
        break;
      }
      case 'Z':
      case 'z': {
        if (currSub) {
          currSub.closed = true;
          if (currSub.anchors.length > 2) {
            const first = currSub.anchors[0];
            const last = currSub.anchors[currSub.anchors.length - 1];
            if (Math.hypot(first.x - last.x, first.y - last.y) < 0.05) {
              if (last.inHandle) first.inHandle = last.inHandle;
              currSub.anchors.pop();
            }
          }
        }
        cx = startX; cy = startY;
        lastC2 = null; lastQ = null;
        break;
      }
      default:
        if (!isCmd(tokens[i - 1])) i++;
        break;
    }
  }

  return subpaths.filter((s) => s.anchors.length > 0);
}

export function svgPathToAnchors(d) {
  const subpaths = svgPathToSubpaths(d);
  const first = subpaths[0] || { anchors: [], closed: false };
  return { anchors: first.anchors, closed: first.closed, subpaths };
}

function fmtCleanPathNum(n, precision = 2) {
  const val = Number(n);
  if (!Number.isFinite(val)) return '0';
  const rounded = Number(val.toFixed(precision));
  return Object.is(rounded, -0) ? '0' : String(rounded);
}

/**
 * Formats an object's SVG path `d` string cleanly (trimmed decimals, one command per segment line option).
 */
export function formatPathDReadable(obj, { precision = 2, worldCoords = false, multiline = false } = {}) {
  if (!obj) return '';
  const subs = obj.kind === 'shape'
    ? (() => {
        const res = shapeToAnchors(obj);
        return res.anchors?.length ? [{ closed: res.closed, anchors: res.anchors }] : [];
      })()
    : getResolvedSubpaths(obj);

  const ox = worldCoords ? (Number(obj.transform?.x) || 0) : 0;
  const oy = worldCoords ? (Number(obj.transform?.y) || 0) : 0;
  const f = (v) => fmtCleanPathNum(v, precision);

  const subStrings = subs
    .filter((sp) => Array.isArray(sp.anchors) && sp.anchors.length > 0)
    .map((sp) => {
      const a0 = sp.anchors[0];
      const cmds = [`M ${f(a0.x + ox)} ${f(a0.y + oy)}`];
      const segCount = sp.closed ? sp.anchors.length : sp.anchors.length - 1;
      for (let i = 0; i < segCount; i++) {
        const a = sp.anchors[i];
        const b = sp.anchors[(i + 1) % sp.anchors.length];
        if (!a.outHandle && !b.inHandle) {
          if (sp.closed && i === segCount - 1) continue;
          cmds.push(`L ${f(b.x + ox)} ${f(b.y + oy)}`);
        } else {
          const c1 = a.outHandle || a;
          const c2 = b.inHandle || b;
          cmds.push(
            `C ${f(c1.x + ox)} ${f(c1.y + oy)}, ${f(c2.x + ox)} ${f(c2.y + oy)}, ${f(b.x + ox)} ${f(b.y + oy)}`
          );
        }
      }
      if (sp.closed) cmds.push('Z');
      return cmds.join(multiline ? '\n' : ' ');
    });

  return subStrings.join(multiline ? '\n' : ' ');
}

function computeSubpathsControlBounds(subpaths) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const includePt = (pt) => {
    if (!pt || !Number.isFinite(pt.x) || !Number.isFinite(pt.y)) return;
    if (pt.x < minX) minX = pt.x;
    if (pt.y < minY) minY = pt.y;
    if (pt.x > maxX) maxX = pt.x;
    if (pt.y > maxY) maxY = pt.y;
  };
  for (const sp of subpaths) {
    for (const a of sp.anchors || []) {
      includePt(a);
      if (a.inHandle) includePt(a.inHandle);
      if (a.outHandle) includePt(a.outHandle);
    }
  }
  if (!Number.isFinite(minX)) {
    return { minX: 0, minY: 0, maxX: 0, maxY: 0, width: 1, height: 1 };
  }
  return {
    minX,
    minY,
    maxX,
    maxY,
    width: Math.max(1, maxX - minX),
    height: Math.max(1, maxY - minY),
  };
}

/**
 * Validates and applies an edited SVG path `d` string to a path (or shape) object.
 * Preserves style, fill, stroke, effects, and updates object bounds cleanly.
 */
export function applySvgPathDToObject(obj, rawD, { worldCoords = false, normalizeBounds = true } = {}) {
  if (!obj) return { ok: false, error: 'Nenhum objeto selecionado.' };
  const text = String(rawD ?? '').trim();
  if (!text) return { ok: false, error: 'O atributo "d" não pode ficar vazio.' };
  if (/[^a-zA-Z0-9.,+\-\s]/.test(text)) {
    return { ok: false, error: 'Caractere inválido detectado no path SVG.' };
  }
  if (!/^[Mm]/.test(text)) {
    return { ok: false, error: 'O caminho SVG deve começar com o comando M ou m.' };
  }
  const invalidCmds = text.match(/[bdfgijkoprsuwxyBDFGIJKOPRSUWXY]/g);
  if (invalidCmds && invalidCmds.length > 0) {
    return { ok: false, error: `Comando SVG não suportado: "${invalidCmds[0]}".` };
  }

  const parsedSubs = svgPathToSubpaths(text);
  const validSubs = parsedSubs.filter((sp) => Array.isArray(sp.anchors) && sp.anchors.length >= 2);
  if (validSubs.length === 0) {
    return { ok: false, error: 'Informe pelo menos 2 pontos válidos no caminho (ex: M 0 0 L 100 0 L 100 100 Z).' };
  }

  const bounds = computeSubpathsControlBounds(validSubs);
  const shiftX = (normalizeBounds || worldCoords) ? bounds.minX : 0;
  const shiftY = (normalizeBounds || worldCoords) ? bounds.minY : 0;

  const shiftedSubs = validSubs.map((sp) => ({
    id: sp.id || createId('sub'),
    closed: Boolean(sp.closed),
    anchors: sp.anchors.map((a) => ({
      ...a,
      x: a.x - shiftX,
      y: a.y - shiftY,
      inHandle: a.inHandle ? { x: a.inHandle.x - shiftX, y: a.inHandle.y - shiftY } : null,
      outHandle: a.outHandle ? { x: a.outHandle.x - shiftX, y: a.outHandle.y - shiftY } : null,
    })),
  }));

  const prevTr = obj.transform || { x: 0, y: 0, width: 1, height: 1, rotation: 0 };
  const nextTransform = worldCoords
    ? { ...prevTr, x: bounds.minX, y: bounds.minY, width: bounds.width, height: bounds.height }
    : normalizeBounds
    ? { ...prevTr, x: (Number(prevTr.x) || 0) + bounds.minX, y: (Number(prevTr.y) || 0) + bounds.minY, width: bounds.width, height: bounds.height }
    : { ...prevTr, width: Math.max(1, bounds.maxX), height: Math.max(1, bounds.maxY) };

  const baseObj = {
    ...obj,
    kind: 'path',
    transform: nextTransform,
  };
  if (baseObj.kind === 'path') {
    delete baseObj.shapeKind;
    delete baseObj.cornerRadius;
    delete baseObj.sides;
  }

  const nextObj = applySubpathsToObject(baseObj, shiftedSubs);
  const anchorCount = shiftedSubs.reduce((sum, sp) => sum + sp.anchors.length, 0);
  return {
    ok: true,
    nextObj,
    subpathCount: shiftedSubs.length,
    anchorCount,
  };
}
