import { getSubpaths, shapeToAnchors } from '../geometry/pathParser.js';

/**
 * 2D Affine Matrix represented as [a, b, c, d, e, f]:
 *   x' = a*x + c*y + e
 *   y' = b*x + d*y + f
 */
export function matIdentity() {
  return [1, 0, 0, 1, 0, 0];
}

export function matMultiply(m1, m2) {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

export function matTranslate(tx, ty) {
  return [1, 0, 0, 1, tx, ty];
}

export function matScale(sx, sy) {
  return [sx, 0, 0, sy, 0, 0];
}

export function matRotateDeg(deg) {
  const rad = (deg * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return [c, s, -s, c, 0, 0];
}

export function matSkewDeg(skewXDeg, skewYDeg) {
  const tx = skewXDeg ? Math.tan((skewXDeg * Math.PI) / 180) : 0;
  const ty = skewYDeg ? Math.tan((skewYDeg * Math.PI) / 180) : 0;
  // Matches nodeEngine.js localToWorld: dy1 = ty*dx + dy; dx1 = dx + tx*dy1
  return [1 + tx * ty, ty, tx, 1, 0, 0];
}

export function matApplyPoint(m, pt) {
  return {
    x: m[0] * pt.x + m[2] * pt.y + m[4],
    y: m[1] * pt.x + m[3] * pt.y + m[5],
  };
}

export function isIdentityMatrix(m, eps = 1e-5) {
  return (
    Math.abs(m[0] - 1) < eps &&
    Math.abs(m[1]) < eps &&
    Math.abs(m[2]) < eps &&
    Math.abs(m[3] - 1) < eps &&
    Math.abs(m[4]) < eps &&
    Math.abs(m[5]) < eps
  );
}

/**
 * Computes exact affine transform matrix for an IllustraApp object relative to parent (offsetX, offsetY).
 * Order matches nodeEngine.localToWorld and svgExporter identically.
 */
export function buildObjectAffineMatrix(obj, offsetX = 0, offsetY = 0) {
  const tr = obj?.transform || {};
  const relX = (Number(tr.x) || 0) - offsetX;
  const relY = (Number(tr.y) || 0) - offsetY;
  const w = Number(tr.width) || 0;
  const h = Number(tr.height) || 0;
  const rotation = Number(tr.rotation) || 0;
  const skewX = Number(tr.skewX) || 0;
  const skewY = Number(tr.skewY) || 0;
  const sx = Number.isFinite(Number(tr.scaleX)) ? Number(tr.scaleX) : 1;
  const sy = Number.isFinite(Number(tr.scaleY)) ? Number(tr.scaleY) : 1;
  const hasSkew = Math.abs(skewX) > 1e-6 || Math.abs(skewY) > 1e-6;
  const hasScale = Math.abs(sx - 1) > 1e-6 || Math.abs(sy - 1) > 1e-6;
  const flipX = Boolean(tr.flipX);
  const flipY = Boolean(tr.flipY);
  const pivotXNorm = Number.isFinite(Number(tr.pivotX)) ? Number(tr.pivotX) : 0.5;
  const pivotYNorm = Number.isFinite(Number(tr.pivotY)) ? Number(tr.pivotY) : 0.5;
  const px = w * pivotXNorm;
  const py = h * pivotYNorm;

  let m = matTranslate(relX, relY);
  if (Math.abs(rotation) > 1e-6) {
    m = matMultiply(m, matTranslate(px, py));
    m = matMultiply(m, matRotateDeg(rotation));
    m = matMultiply(m, matTranslate(-px, -py));
  }
  if (hasSkew || hasScale) {
    m = matMultiply(m, matTranslate(px, py));
    if (hasSkew) {
      m = matMultiply(m, matSkewDeg(skewX, skewY));
    }
    if (hasScale) {
      m = matMultiply(m, matScale(sx, sy));
    }
    m = matMultiply(m, matTranslate(-px, -py));
  }
  if (flipX || flipY) {
    m = matMultiply(m, matTranslate(flipX ? w : 0, flipY ? h : 0));
    m = matMultiply(m, matScale(flipX ? -1 : 1, flipY ? -1 : 1));
  }
  return m;
}

/**
 * Extracts Android <group>-compatible transform attributes when safe (no skew, pivot matches flip/rotation).
 * Returns null if transform must be baked into path coordinates or split into nested group.
 */
export function extractAndroidGroupTransform(obj, offsetX = 0, offsetY = 0) {
  const tr = obj?.transform || {};
  const skewX = Number(tr.skewX) || 0;
  const skewY = Number(tr.skewY) || 0;
  if (Math.abs(skewX) > 1e-4 || Math.abs(skewY) > 1e-4) {
    return null; // Android <group> has no skew attribute; must bake into pathData
  }

  const relX = (Number(tr.x) || 0) - offsetX;
  const relY = (Number(tr.y) || 0) - offsetY;
  const w = Number(tr.width) || 0;
  const h = Number(tr.height) || 0;
  const rotation = Number(tr.rotation) || 0;
  const sx = Number.isFinite(Number(tr.scaleX)) ? Number(tr.scaleX) : 1;
  const sy = Number.isFinite(Number(tr.scaleY)) ? Number(tr.scaleY) : 1;
  const flipX = Boolean(tr.flipX);
  const flipY = Boolean(tr.flipY);
  const pivotXNorm = Number.isFinite(Number(tr.pivotX)) ? Number(tr.pivotX) : 0.5;
  const pivotYNorm = Number.isFinite(Number(tr.pivotY)) ? Number(tr.pivotY) : 0.5;

  // In Android VGroup: M = T(translateX + pivotX, translateY + pivotY) * R(rot) * S(sx, sy) * T(-pivotX, -pivotY)
  // Flip around w/2, h/2 matches rotation/scale pivot ONLY if pivot is 0.5,0.5 (or no flip occurs)
  if ((flipX || flipY) && (Math.abs(pivotXNorm - 0.5) > 1e-4 || Math.abs(pivotYNorm - 0.5) > 1e-4)) {
    return null;
  }

  return {
    translateX: relX,
    translateY: relY,
    rotation,
    pivotX: w * pivotXNorm,
    pivotY: h * pivotYNorm,
    scaleX: sx * (flipX ? -1 : 1),
    scaleY: sy * (flipY ? -1 : 1),
  };
}

export function formatNum(n, precision = 2) {
  if (!Number.isFinite(n)) return '0';
  const factor = Math.pow(10, precision);
  let r = Math.round(n * factor) / factor;
  if (Object.is(r, -0) || Math.abs(r) < 1 / (factor * 2)) r = 0;
  return Number.isInteger(r) ? String(r) : String(Number(r.toFixed(precision)));
}

export function transformSubpaths(subpaths, matrix) {
  if (!subpaths || subpaths.length === 0) return [];
  if (!matrix || isIdentityMatrix(matrix)) return subpaths;
  return subpaths.map((sp) => ({
    ...sp,
    anchors: (sp.anchors || []).map((a) => ({
      ...a,
      ...matApplyPoint(matrix, a),
      inHandle: a.inHandle ? matApplyPoint(matrix, a.inHandle) : null,
      outHandle: a.outHandle ? matApplyPoint(matrix, a.outHandle) : null,
    })),
  }));
}

/**
 * Extracts raw subpaths for any IllustraApp shape or path object in local coordinates.
 */
export function extractObjectSubpaths(obj) {
  if (!obj) return [];
  if (obj.kind === 'shape') {
    const res = shapeToAnchors(obj);
    return [{ id: 'shape_0', closed: Boolean(res.closed), anchors: res.anchors || [] }];
  }
  if (obj.kind === 'path') {
    return getSubpaths(obj);
  }
  return [];
}

/**
 * Converts a sequence of IllustraApp subpaths into structured Android pathData commands
 * supporting M, L, H, V, C, S, Z with geometric optimization.
 */
export function subpathsToAndroidCommands(subpaths, options = {}) {
  const precision = options.precision ?? 2;
  const simplifyHV = options.simplifyPaths !== false;
  const useSmoothS = Boolean(options.useSmoothCubic);
  const eps = Math.pow(10, -(precision + 1));
  const cmds = [];

  for (const sp of subpaths || []) {
    const anchors = sp.anchors || [];
    if (anchors.length === 0) continue;

    const closed = Boolean(sp.closed);
    const p0 = anchors[0];
    cmds.push({ type: 'M', args: [p0.x, p0.y] });

    let curX = p0.x;
    let curY = p0.y;
    let prevCtrl2 = null;
    let prevWasCubic = false;

    const segCount = closed ? anchors.length : anchors.length - 1;
    for (let i = 0; i < segCount; i++) {
      const a = anchors[i];
      const b = anchors[(i + 1) % anchors.length];
      const hasHandles = Boolean(a.outHandle || b.inHandle);

      if (!hasHandles) {
        const dx = b.x - curX;
        const dy = b.y - curY;
        if (Math.hypot(dx, dy) < eps && simplifyHV) {
          // Skip zero-length segment
          prevWasCubic = false;
          prevCtrl2 = null;
          continue;
        }
        if (simplifyHV && Math.abs(dy) <= eps && Math.abs(dx) > eps) {
          cmds.push({ type: 'H', args: [b.x] });
        } else if (simplifyHV && Math.abs(dx) <= eps && Math.abs(dy) > eps) {
          cmds.push({ type: 'V', args: [b.y] });
        } else {
          cmds.push({ type: 'L', args: [b.x, b.y] });
        }
        curX = b.x;
        curY = b.y;
        prevWasCubic = false;
        prevCtrl2 = null;
      } else {
        const c1 = a.outHandle || { x: a.x, y: a.y };
        const c2 = b.inHandle || { x: b.x, y: b.y };

        if (
          simplifyHV &&
          Math.hypot(b.x - curX, b.y - curY) < eps &&
          Math.hypot(c1.x - curX, c1.y - curY) < eps &&
          Math.hypot(c2.x - curX, c2.y - curY) < eps
        ) {
          continue;
        }

        // Check if C degenerates to straight line
        const lineLen = Math.hypot(b.x - curX, b.y - curY);
        if (
          simplifyHV &&
          lineLen > eps &&
          Math.hypot(c1.x - curX, c1.y - curY) < eps &&
          Math.hypot(c2.x - b.x, c2.y - b.y) < eps
        ) {
          const dx = b.x - curX;
          const dy = b.y - curY;
          if (Math.abs(dy) <= eps) cmds.push({ type: 'H', args: [b.x] });
          else if (Math.abs(dx) <= eps) cmds.push({ type: 'V', args: [b.y] });
          else cmds.push({ type: 'L', args: [b.x, b.y] });
          curX = b.x;
          curY = b.y;
          prevWasCubic = false;
          prevCtrl2 = null;
          continue;
        }

        // Check smooth cubic reflection for S optimization
        if (useSmoothS && prevWasCubic && prevCtrl2) {
          const rx = 2 * curX - prevCtrl2.x;
          const ry = 2 * curY - prevCtrl2.y;
          if (Math.hypot(c1.x - rx, c1.y - ry) <= eps * 5) {
            cmds.push({ type: 'S', args: [c2.x, c2.y, b.x, b.y] });
            curX = b.x;
            curY = b.y;
            prevCtrl2 = { x: c2.x, y: c2.y };
            prevWasCubic = true;
            continue;
          }
        }

        cmds.push({ type: 'C', args: [c1.x, c1.y, c2.x, c2.y, b.x, b.y] });
        curX = b.x;
        curY = b.y;
        prevCtrl2 = { x: c2.x, y: c2.y };
        prevWasCubic = true;
      }
    }

    if (closed) {
      // Remove redundant trailing L back to p0 right before Z when closed
      const last = cmds[cmds.length - 1];
      if (
        simplifyHV &&
        last &&
        (last.type === 'L' || last.type === 'H' || last.type === 'V') &&
        Math.hypot(curX - p0.x, curY - p0.y) <= eps * 2
      ) {
        cmds.pop();
      }
      cmds.push({ type: 'Z', args: [] });
    }
  }

  return cmds;
}

/**
 * Serializes structured commands into compact, valid Android pathData string.
 */
export function serializeAndroidPathData(commands, precision = 2) {
  if (!commands || commands.length === 0) return '';
  return commands
    .map((cmd) => {
      if (cmd.type === 'Z' || cmd.type === 'z') return cmd.type;
      if (cmd.type === 'H' || cmd.type === 'h' || cmd.type === 'V' || cmd.type === 'v') {
        return `${cmd.type}${formatNum(cmd.args[0], precision)}`;
      }
      if (cmd.type === 'C' || cmd.type === 'c') {
        return `${cmd.type}${formatNum(cmd.args[0], precision)},${formatNum(cmd.args[1], precision)} ${formatNum(cmd.args[2], precision)},${formatNum(cmd.args[3], precision)} ${formatNum(cmd.args[4], precision)},${formatNum(cmd.args[5], precision)}`;
      }
      if (cmd.type === 'S' || cmd.type === 's' || cmd.type === 'Q' || cmd.type === 'q') {
        return `${cmd.type}${formatNum(cmd.args[0], precision)},${formatNum(cmd.args[1], precision)} ${formatNum(cmd.args[2], precision)},${formatNum(cmd.args[3], precision)}`;
      }
      if (cmd.type === 'A' || cmd.type === 'a') {
        return `${cmd.type}${formatNum(cmd.args[0], precision)},${formatNum(cmd.args[1], precision)} ${formatNum(cmd.args[2], precision)} ${cmd.args[3] ? 1 : 0} ${cmd.args[4] ? 1 : 0} ${formatNum(cmd.args[5], precision)},${formatNum(cmd.args[6], precision)}`;
      }
      return `${cmd.type}${cmd.args.map((n) => formatNum(n, precision)).join(',')}`;
    })
    .join(' ');
}

/**
 * Direct shape -> crisp Android pathData helper (optimizes un-baked rects/lines cleanly).
 */
export function objectToAndroidPathData(obj, matrix = null, options = {}) {
  const precision = options.precision ?? 2;
  const simplifyHV = options.simplifyPaths !== false;

  if (obj?.kind === 'shape' && (!matrix || isIdentityMatrix(matrix))) {
    const w = Number(obj.transform?.width) || 0;
    const h = Number(obj.transform?.height) || 0;
    if (obj.shapeKind === 'rect' || (obj.shapeKind === 'roundedRect' && (obj.cornerRadius || 0) <= 0)) {
      if (simplifyHV) {
        return `M0,0 H${formatNum(w, precision)} V${formatNum(h, precision)} H0 Z`;
      }
      return `M0,0 L${formatNum(w, precision)},0 L${formatNum(w, precision)},${formatNum(h, precision)} L0,${formatNum(h, precision)} Z`;
    }
    if (obj.shapeKind === 'line') {
      return `M0,0 L${formatNum(w, precision)},${formatNum(h, precision)}`;
    }
  }

  let subpaths = extractObjectSubpaths(obj);
  if (matrix && !isIdentityMatrix(matrix)) {
    subpaths = transformSubpaths(subpaths, matrix);
  }
  const cmds = subpathsToAndroidCommands(subpaths, options);
  return {
    pathData: serializeAndroidPathData(cmds, precision),
    commandCount: cmds.length,
    segmentCount: cmds.filter((c) => c.type !== 'M' && c.type !== 'Z').length,
    subpathCount: subpaths.length,
  };
}

/**
 * Convenience wrapper returning both pathData string and segment metrics.
 */
export function buildObjectPathGeometry(obj, matrix = null, options = {}) {
  const res = objectToAndroidPathData(obj, matrix, options);
  if (typeof res === 'string') {
    const cmds = parseAndroidPathDataTokens(res);
    return {
      pathData: res,
      commandCount: cmds.length,
      segmentCount: cmds.filter((c) => c.type !== 'M' && c.type !== 'Z').length,
      subpathCount: 1,
    };
  }
  return res;
}

const CMD_ARG_COUNTS = {
  M: 2,
  m: 2,
  L: 2,
  l: 2,
  H: 1,
  h: 1,
  V: 1,
  v: 1,
  C: 6,
  c: 6,
  S: 4,
  s: 4,
  Q: 4,
  q: 4,
  T: 2,
  t: 2,
  A: 7,
  a: 7,
  Z: 0,
  z: 0,
};

/**
 * Strict tokenizer supporting all 10 Android VectorDrawable commands (uppercase + lowercase)
 * including compact SVG/Android arc flag concatenation like "a5,5 0 0110,0".
 */
export function parseAndroidPathDataTokens(pathData) {
  if (!pathData || typeof pathData !== 'string') return [];
  const commands = [];
  let i = 0;
  const len = pathData.length;
  let currentCmd = '';

  const skipSep = () => {
    while (i < len && (pathData[i] === ' ' || pathData[i] === '\t' || pathData[i] === '\n' || pathData[i] === '\r' || pathData[i] === ',')) {
      i++;
    }
  };

  const readNumber = () => {
    skipSep();
    if (i >= len) return null;
    const match = pathData.slice(i).match(/^[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/);
    if (!match) return null;
    i += match[0].length;
    const val = Number(match[0]);
    return Number.isFinite(val) ? val : NaN;
  };

  const readFlag = () => {
    skipSep();
    if (i >= len) return null;
    const ch = pathData[i];
    if (ch === '0' || ch === '1') {
      i++;
      return Number(ch);
    }
    return NaN;
  };

  while (i < len) {
    skipSep();
    if (i >= len) break;
    const ch = pathData[i];
    if (/[a-zA-Z]/.test(ch)) {
      if (!(ch in CMD_ARG_COUNTS)) {
        throw new Error(`Comando inválido em pathData: "${ch}"`);
      }
      currentCmd = ch;
      i++;
      if (currentCmd === 'Z' || currentCmd === 'z') {
        commands.push({ type: currentCmd, args: [] });
        currentCmd = '';
        continue;
      }
      // Peek if followed immediately by another command (invalid unless Z)
      skipSep();
      if (i < len && /[a-zA-Z]/.test(pathData[i])) {
        throw new Error(`Comando "${currentCmd}" sem parâmetros numéricos em pathData`);
      }
    } else if (!currentCmd) {
      throw new Error(`pathData deve iniciar com comando M/m antes de "${ch}"`);
    }

    const expected = CMD_ARG_COUNTS[currentCmd];
    const args = [];
    if (currentCmd === 'A' || currentCmd === 'a') {
      const rx = readNumber();
      const ry = readNumber();
      const rot = readNumber();
      const largeArc = readFlag();
      const sweep = readFlag();
      const x = readNumber();
      const y = readNumber();
      if ([rx, ry, rot, largeArc, sweep, x, y].some((v) => v === null || Number.isNaN(v))) {
        throw new Error(`Parâmetros inválidos para comando "${currentCmd}" em pathData`);
      }
      args.push(rx, ry, rot, largeArc, sweep, x, y);
    } else {
      for (let k = 0; k < expected; k++) {
        const n = readNumber();
        if (n === null || Number.isNaN(n)) {
          throw new Error(`Parâmetros insuficientes ou inválidos para comando "${currentCmd}" em pathData`);
        }
        args.push(n);
      }
    }

    commands.push({ type: currentCmd, args });
    // Subsequent implicit pairs after M become L, and after m become l (per SVG/Android spec)
    if (currentCmd === 'M') currentCmd = 'L';
    else if (currentCmd === 'm') currentCmd = 'l';
  }

  return commands;
}

/**
 * Estimates bounding box of transformed objects for viewport "Fit to Content".
 */
export function computeObjectsWorldBounds(doc, objs) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  const visit = (obj, parentX = 0, parentY = 0) => {
    if (!obj || obj.visible === false) return;
    if (obj.kind === 'group') {
      const gx = (obj.transform?.x || 0) - parentX;
      const gy = (obj.transform?.y || 0) - parentY;
      // Approximate using child bounds + group offset when root
      const children = (obj.childIds || []).map((cid) => doc.objects[cid]).filter(Boolean);
      if (children.length === 0) return;
      children.forEach((ch) => visit(ch, 0, 0));
      if (!Number.isFinite(minX)) {
        minX = gx;
        minY = gy;
        maxX = gx + (obj.transform?.width || 0);
        maxY = gy + (obj.transform?.height || 0);
      }
      return;
    }
    const m = buildObjectAffineMatrix(obj, 0, 0);
    const w = obj.transform?.width || 0;
    const h = obj.transform?.height || 0;
    const corners = [
      { x: 0, y: 0 },
      { x: w, y: 0 },
      { x: w, y: h },
      { x: 0, y: h },
    ];
    corners.forEach((c) => {
      const wp = matApplyPoint(m, c);
      minX = Math.min(minX, wp.x);
      minY = Math.min(minY, wp.y);
      maxX = Math.max(maxX, wp.x);
      maxY = Math.max(maxY, wp.y);
    });
  };

  objs.forEach((o) => visit(o, 0, 0));
  if (!Number.isFinite(minX)) return null;
  return {
    x: minX,
    y: minY,
    width: Math.max(1, maxX - minX),
    height: Math.max(1, maxY - minY),
  };
}
