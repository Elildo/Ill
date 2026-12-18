import { createId } from '../core/id.js';
import {
  cloneDeep,
  createDefaultFill,
  createDefaultStroke,
} from '../core/objectManager.js';
import {
  buildObjectAffineMatrix,
  matApplyPoint,
} from '../export/vectorDrawableGeometry.js';
import {
  applySubpathsToObject,
  pathObjectToSvgPath,
} from '../geometry/pathParser.js';
import { samplePathPoints } from '../geometry/math.js';
import { normalizeTextConfig } from './richTextEngine.js';
import { layoutTextBox, resolveStyledSegments } from './textRenderer.js';
import { resolveFontForVectorization } from './fontOutlineEngine.js';

function clamp01(v) {
  return Math.max(0, Math.min(1, v));
}

function parseHexToRgb(hex) {
  const clean = String(hex || '#FFFFFF').replace('#', '').trim();
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16);
    const g = parseInt(clean[1] + clean[1], 16);
    const b = parseInt(clean[2] + clean[2], 16);
    return { r, g, b };
  }
  const num = parseInt(clean.slice(0, 6), 16);
  if (Number.isNaN(num)) return { r: 248, g: 250, b: 252 };
  return { r: (num >> 16) & 255, g: (num >> 8) & 255, b: num & 255 };
}

function rgbToHex({ r, g, b }) {
  const h = (n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
  return `#${h(r)}${h(g)}${h(b)}`;
}

function sampleGradientStopAt(stops, t) {
  const sorted = [...(stops || [])].sort((a, b) => (a.offset ?? 0) - (b.offset ?? 0));
  if (sorted.length === 0) return { color: '#A78BFA', opacity: 1 };
  const c = clamp01(t);
  if (c <= (sorted[0].offset ?? 0)) {
    return { color: sorted[0].color || '#A78BFA', opacity: sorted[0].opacity ?? 1 };
  }
  const last = sorted[sorted.length - 1];
  if (c >= (last.offset ?? 1)) {
    return { color: last.color || '#38BDF8', opacity: last.opacity ?? 1 };
  }
  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i];
    const b = sorted[i + 1];
    const oa = a.offset ?? 0;
    const ob = b.offset ?? 1;
    if (c >= oa && c <= ob) {
      const u = ob > oa ? (c - oa) / (ob - oa) : 0;
      const ca = parseHexToRgb(a.color);
      const cb = parseHexToRgb(b.color);
      return {
        color: rgbToHex({
          r: ca.r + (cb.r - ca.r) * u,
          g: ca.g + (cb.g - ca.g) * u,
          b: ca.b + (cb.b - ca.b) * u,
        }),
        opacity: (a.opacity ?? 1) + ((b.opacity ?? 1) - (a.opacity ?? 1)) * u,
      };
    }
  }
  return { color: '#A78BFA', opacity: 1 };
}

/**
 * Computes a seamlessly mapped linear gradient fill for a child path whose world bounding box
 * lies inside the original text object's world-transformed gradient space.
 */
function buildMappedGradientFill(textCfg, objWorldMatrix, origW, origH, childMinX, childMinY, childW, childH, opacityMult = 1) {
  const angle = Number(textCfg.gradientAngle) || 0;
  const rad = (angle * Math.PI) / 180;
  const lx1 = origW * (0.5 - 0.5 * Math.cos(rad));
  const ly1 = origH * (0.5 - 0.5 * Math.sin(rad));
  const lx2 = origW * (0.5 + 0.5 * Math.cos(rad));
  const ly2 = origH * (0.5 + 0.5 * Math.sin(rad));

  const w1 = matApplyPoint(objWorldMatrix, { x: lx1, y: ly1 });
  const w2 = matApplyPoint(objWorldMatrix, { x: lx2, y: ly2 });
  const vx = w2.x - w1.x;
  const vy = w2.y - w1.y;
  const len2 = vx * vx + vy * vy || 1;
  const worldAngleDeg = (Math.atan2(vy, vx) * 180) / Math.PI;

  const wRad = (worldAngleDeg * Math.PI) / 180;
  const c1 = {
    x: childMinX + childW * (0.5 - 0.5 * Math.cos(wRad)),
    y: childMinY + childH * (0.5 - 0.5 * Math.sin(wRad)),
  };
  const c2 = {
    x: childMinX + childW * (0.5 + 0.5 * Math.cos(wRad)),
    y: childMinY + childH * (0.5 + 0.5 * Math.sin(wRad)),
  };

  const proj = (pt) => ((pt.x - w1.x) * vx + (pt.y - w1.y) * vy) / len2;
  const uStart = proj(c1);
  const uEnd = proj(c2);
  const span = uEnd - uStart;

  const origStops = [...(textCfg.gradientStops || [])].sort((a, b) => (a.offset ?? 0) - (b.offset ?? 0));
  let mappedStops;

  if (Math.abs(span) < 1e-4) {
    const sample = sampleGradientStopAt(origStops, uStart);
    mappedStops = [
      { id: createId('stop'), offset: 0, color: sample.color, opacity: sample.opacity },
      { id: createId('stop'), offset: 1, color: sample.color, opacity: sample.opacity },
    ];
  } else {
    const startSample = sampleGradientStopAt(origStops, uStart);
    const endSample = sampleGradientStopAt(origStops, uEnd);
    mappedStops = [{ id: createId('stop'), offset: 0, color: startSample.color, opacity: startSample.opacity }];
    const minU = Math.min(uStart, uEnd);
    const maxU = Math.max(uStart, uEnd);
    for (const s of origStops) {
      const off = s.offset ?? 0;
      if (off > minU + 0.005 && off < maxU - 0.005) {
        const localOff = clamp01((off - uStart) / span);
        mappedStops.push({
          id: createId('stop'),
          offset: localOff,
          color: s.color,
          opacity: s.opacity ?? 1,
        });
      }
    }
    mappedStops.push({ id: createId('stop'), offset: 1, color: endSample.color, opacity: endSample.opacity });
    mappedStops.sort((a, b) => a.offset - b.offset);
  }

  return {
    ...createDefaultFill(mappedStops[0]?.color || '#A78BFA', 'linear'),
    type: 'linear',
    opacity: opacityMult,
    gradientAngle: worldAngleDeg,
    gradientStops: mappedStops,
  };
}

function makeRoundedRectAnchors(x, y, w, h, rx = 0) {
  const r = Math.max(0, Math.min(rx, w / 2, h / 2));
  if (r <= 0.25) {
    return [
      { id: createId('vtx'), x, y, inHandle: null, outHandle: null, type: 'corner' },
      { id: createId('vtx'), x: x + w, y, inHandle: null, outHandle: null, type: 'corner' },
      { id: createId('vtx'), x: x + w, y: y + h, inHandle: null, outHandle: null, type: 'corner' },
      { id: createId('vtx'), x, y: y + h, inHandle: null, outHandle: null, type: 'corner' },
    ];
  }
  const k = 0.5522847498 * r;
  return [
    { id: createId('vtx'), x: x + r, y, inHandle: { x: x + r - k, y }, outHandle: null, type: 'corner' },
    { id: createId('vtx'), x: x + w - r, y, inHandle: null, outHandle: { x: x + w - r + k, y }, type: 'corner' },
    { id: createId('vtx'), x: x + w, y: y + r, inHandle: { x: x + w, y: y + r - k }, outHandle: null, type: 'corner' },
    { id: createId('vtx'), x: x + w, y: y + h - r, inHandle: null, outHandle: { x: x + w, y: y + h - r + k }, type: 'corner' },
    { id: createId('vtx'), x: x + w - r, y: y + h, inHandle: { x: x + w - r + k, y: y + h }, outHandle: null, type: 'corner' },
    { id: createId('vtx'), x: x + r, y: y + h, inHandle: null, outHandle: { x: x + r - k, y: y + h }, type: 'corner' },
    { id: createId('vtx'), x, y: y + h - r, inHandle: { x, y: y + h - r + k }, outHandle: null, type: 'corner' },
    { id: createId('vtx'), x, y: y + r, inHandle: null, outHandle: { x, y: y + r - k }, type: 'corner' },
  ];
}

function computeSubpathsWorldBounds(subpaths) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const sp of subpaths) {
    for (const a of sp.anchors || []) {
      const pts = [a, a.inHandle, a.outHandle].filter(Boolean);
      for (const p of pts) {
        if (p.x < minX) minX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.x > maxX) maxX = p.x;
        if (p.y > maxY) maxY = p.y;
      }
    }
  }
  if (!Number.isFinite(minX)) return null;
  return {
    minX,
    minY,
    maxX,
    maxY,
    width: Math.max(0.5, maxX - minX),
    height: Math.max(0.5, maxY - minY),
  };
}

function createNormalizedPathObjectFromWorldSubpaths({
  worldSubpaths,
  artboardId,
  layerId,
  name,
  fill,
  stroke,
  opacity = 1,
  fillRule = 'nonzero',
}) {
  const bounds = computeSubpathsWorldBounds(worldSubpaths);
  if (!bounds) return null;

  const localSubpaths = worldSubpaths.map((sp) => ({
    id: createId('sub'),
    closed: Boolean(sp.closed),
    anchors: (sp.anchors || []).map((a) => ({
      id: createId('vtx'),
      x: a.x - bounds.minX,
      y: a.y - bounds.minY,
      inHandle: a.inHandle ? { x: a.inHandle.x - bounds.minX, y: a.inHandle.y - bounds.minY } : null,
      outHandle: a.outHandle ? { x: a.outHandle.x - bounds.minX, y: a.outHandle.y - bounds.minY } : null,
      type: a.type || 'corner',
    })),
  }));

  const base = {
    id: createId('obj'),
    name,
    kind: 'path',
    anchors: [],
    closed: true,
    fillRule,
    artboardId,
    layerId,
    parentId: null,
    visible: true,
    locked: false,
    lockPosition: false,
    lockTransform: false,
    lockAppearance: false,
    lockContent: false,
    lockCanvasSelect: false,
    opacity,
    blendMode: 'normal',
    printable: true,
    exportable: true,
    transform: {
      x: bounds.minX,
      y: bounds.minY,
      width: Math.max(1, bounds.width),
      height: Math.max(1, bounds.height),
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      flipX: false,
      flipY: false,
      pivotX: 0.5,
      pivotY: 0.5,
    },
    fill,
    stroke,
    effects: [],
  };

  return applySubpathsToObject(base, localSubpaths);
}

function samplePolylineWithArcLength(pts) {
  const cum = [0];
  let total = 0;
  for (let i = 1; i < pts.length; i++) {
    total += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    cum.push(total);
  }
  return { pts, cum, total };
}

function evalPointAndAngleAtDistance(sampled, dist) {
  const { pts, cum, total } = sampled;
  if (pts.length < 2) return { x: pts[0]?.x || 0, y: pts[0]?.y || 0, angle: 0 };
  const clamped = Math.max(0, Math.min(total, dist));
  let idx = 0;
  while (idx < cum.length - 2 && cum[idx + 1] < clamped) idx++;
  const segLen = Math.max(1e-6, cum[idx + 1] - cum[idx]);
  const t = (clamped - cum[idx]) / segLen;
  const p0 = pts[idx];
  const p1 = pts[idx + 1];
  return {
    x: p0.x + (p1.x - p0.x) * t,
    y: p0.y + (p1.y - p0.y) * t,
    angle: Math.atan2(p1.y - p0.y, p1.x - p0.x),
  };
}

/**
 * Vectorizes a Rich-Text IllustraApp object (`kind === 'text'`) into real editable vector `path` objects
 * and optional grouping (`'by-char'` | `'by-run'`).
 */
export async function vectorizeTextObject(doc, obj, options = {}) {
  if (!obj || obj.kind !== 'text' || !obj.text) {
    return {
      ok: false,
      canVectorize: false,
      warnings: [{ type: 'invalid', message: 'O objeto selecionado não é um objeto de texto válido.' }],
      missingFonts: [],
      missingGlyphs: [],
      objects: [],
      rootIds: [],
    };
  }

  const groupMode = options.groupMode === 'by-run' ? 'by-run' : 'by-char';
  const t = normalizeTextConfig(cloneDeep(obj.text));
  const w = Math.max(1, obj.transform?.width || 300);
  const h = Math.max(1, obj.transform?.height || 80);
  const objWorldMatrix = buildObjectAffineMatrix(obj, 0, 0);

  // Determine layout segments (standard box vs curved textPath/arc)
  const isCurved = Boolean((t.textPathId && doc?.objects?.[t.textPathId]) || Math.abs(t.arcAmount || 0) > 1);
  let lines = [];
  let curveSampler = null;
  let curveStartOffsetPx = 0;

  if (t.textPathId && doc?.objects?.[t.textPathId]) {
    const target = doc.objects[t.textPathId];
    const d = pathObjectToSvgPath(target);
    if (d) {
      const targetAnchors = target.kind === 'path' ? target.anchors : null;
      let pts = [];
      if (target.kind === 'path' && targetAnchors?.length) {
        pts = samplePathPoints(targetAnchors, Boolean(target.closed), 24);
      } else {
        // Approximate SVG path curve via quadratic/line points fallback
        pts = [{ x: 0, y: h * 0.5 }, { x: w, y: h * 0.5 }];
      }
      const dx = (target.transform?.x || 0) - (obj.transform?.x || 0);
      const dy = (target.transform?.y || 0) - (obj.transform?.y || 0);
      pts = pts.map((p) => ({ x: p.x + dx, y: p.y + dy }));
      curveSampler = samplePolylineWithArcLength(pts);
      curveStartOffsetPx = ((t.textPathOffset || 0) / 100) * curveSampler.total;
    }
  } else if (Math.abs(t.arcAmount || 0) > 1) {
    const sag = -(t.arcAmount / 100) * (h * 0.8);
    const cy = h * 0.65;
    const pts = [];
    const steps = 64;
    for (let i = 0; i <= steps; i++) {
      const u = i / steps;
      const mu = 1 - u;
      pts.push({
        x: mu * mu * 0 + 2 * mu * u * (w / 2) + u * u * w,
        y: mu * mu * cy + 2 * mu * u * (cy + sag) + u * u * cy,
      });
    }
    curveSampler = samplePolylineWithArcLength(pts);
  }

  if (curveSampler) {
    const segs = resolveStyledSegments(t, 1);
    let totalAdv = 0;
    const expandedSegs = segs.map((seg) => {
      const txt = seg.text.replace(/\n+/g, ' ');
      const sx = (seg.scaleX ?? 100) / 100;
      const advances = Array.from(txt).map((ch) => {
        const baseW = ch === ' ' ? seg.effectiveFontSize * 0.28 + (seg.wordSpacing || 0) : seg.effectiveFontSize * 0.58;
        return baseW * sx + (seg.letterSpacing || 0);
      });
      const width = advances.reduce((a, b) => a + b, 0);
      totalAdv += width;
      return { ...seg, text: txt, width, advances, effectiveAscent: seg.effectiveFontSize * 0.82, effectiveDescent: seg.effectiveFontSize * 0.22 };
    });
    let cursor = Math.abs(t.arcAmount || 0) > 1
      ? Math.max(0, (curveSampler.total - totalAdv) / 2)
      : curveStartOffsetPx;
    expandedSegs.forEach((seg) => {
      seg.x = cursor;
      cursor += seg.width;
    });
    lines = [{ y: 0, xStart: 0, width: totalAdv, segments: expandedSegs }];
  } else {
    const laid = layoutTextBox(t, w, h);
    lines = laid.lines;
  }

  // Collect all unique font variants used across segments
  const fontRequests = new Map();
  for (const line of lines) {
    for (const seg of line.segments) {
      const styleKey = `${(seg.fontFamily || 'Plus Jakarta Sans').trim().toLowerCase()}|${seg.fontWeight || 400}|${seg.fontStyle || (seg.italic ? 'italic' : 'normal')}`;
      if (!fontRequests.has(styleKey)) {
        fontRequests.set(styleKey, {
          fontFamily: seg.fontFamily || 'Plus Jakarta Sans',
          fontWeight: seg.fontWeight || 400,
          fontStyle: seg.fontStyle || (seg.italic ? 'italic' : 'normal'),
        });
      }
    }
  }

  // Resolve real font binaries
  const resolvedFonts = new Map();
  const warnings = [];
  const missingFonts = [];
  const seenWarnings = new Set();

  const pushWarning = (wObj) => {
    const k = `${wObj.type}:${wObj.fontFamily || ''}:${wObj.message}`;
    if (!seenWarnings.has(k)) {
      seenWarnings.add(k);
      warnings.push(wObj);
    }
  };

  for (const [k, req] of fontRequests.entries()) {
    const res = await resolveFontForVectorization(req.fontFamily, req.fontWeight, req.fontStyle);
    resolvedFonts.set(k, res);
    if (!res.font) {
      missingFonts.push({
        fontFamily: req.fontFamily,
        fontWeight: req.fontWeight,
        fontStyle: req.fontStyle,
        reason: res.warning,
      });
      pushWarning({
        type: 'missing-font',
        fontFamily: req.fontFamily,
        fontWeight: req.fontWeight,
        fontStyle: req.fontStyle,
        message: res.warning,
      });
    } else if (res.warning) {
      pushWarning({
        type: 'font-approximation',
        fontFamily: req.fontFamily,
        message: res.warning,
      });
    }
  }

  if (missingFonts.length > 0) {
    return {
      ok: false,
      canVectorize: false,
      warnings,
      missingFonts,
      missingGlyphs: [],
      objects: [],
      rootIds: [],
      stats: { glyphCount: 0, highlightCount: 0, decorationCount: 0 },
    };
  }

  const missingGlyphSet = new Set();
  const highlightObjects = [];
  const glyphPathObjects = [];
  const decorationObjects = [];

  const runBuckets = new Map(); // runKey -> { name, subpaths, fill, stroke, opacity, seg }

  for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
    const line = lines[lineIdx];
    for (let segIdx = 0; segIdx < line.segments.length; segIdx++) {
      const seg = line.segments[segIdx];
      const chars = Array.from(seg.text || '');
      if (chars.length === 0) continue;

      const styleKey = `${(seg.fontFamily || 'Plus Jakarta Sans').trim().toLowerCase()}|${seg.fontWeight || 400}|${seg.fontStyle || (seg.italic ? 'italic' : 'normal')}`;
      const fontInfo = resolvedFonts.get(styleKey);
      const font = fontInfo?.font;
      if (!font) continue;

      const segBaseY = line.y + (seg.baselineDy || 0);
      const effFs = seg.effectiveFontSize || 36;
      const sx = (seg.scaleX ?? 100) / 100;
      const sy = (seg.scaleY ?? 100) / 100;
      const segOpacity = seg.opacity !== undefined ? Number(seg.opacity) : 1;
      const objOpacity = obj.opacity !== undefined ? Number(obj.opacity) : 1;
      const effOpacity = clamp01(objOpacity * segOpacity);
      const strokeW = Math.max(0, Number(seg.strokeWidth) || 0);
      const shear = fontInfo.fauxItalic ? Math.tan((14 * Math.PI) / 180) : 0;

      // 1. Highlight background rectangle -> real vector path
      if (!curveSampler && seg.backgroundColor && seg.width > 0) {
        const bgY = segBaseY - seg.effectiveAscent * 1.04;
        const bgH = Math.max(4, (seg.effectiveAscent + seg.effectiveDescent) * 1.14);
        const rectAnchors = makeRoundedRectAnchors(seg.x, bgY, seg.width, bgH, 2).map((a) => ({
          ...a,
          ...matApplyPoint(objWorldMatrix, a),
          inHandle: a.inHandle ? matApplyPoint(objWorldMatrix, a.inHandle) : null,
          outHandle: a.outHandle ? matApplyPoint(objWorldMatrix, a.outHandle) : null,
        }));
        const hlPath = createNormalizedPathObjectFromWorldSubpaths({
          worldSubpaths: [{ id: createId('sub'), closed: true, anchors: rectAnchors }],
          artboardId: obj.artboardId,
          layerId: obj.layerId,
          name: `Realce "${seg.text.trim().slice(0, 14) || 'trecho'}"`,
          fill: createDefaultFill(seg.backgroundColor, 'solid'),
          stroke: createDefaultStroke('#000000', 0),
          opacity: effOpacity,
          fillRule: 'nonzero',
        });
        if (hlPath) {
          hlPath.fill.opacity = 1;
          highlightObjects.push(hlPath);
        }
      }

      // Compute segment total width using Canvas/layout advances or real hmtx fallback
      let segTotalAdvance = 0;
      const charAdvances = chars.map((ch, idx) => {
        if (Array.isArray(seg.advances) && Number.isFinite(seg.advances[idx])) {
          segTotalAdvance += seg.advances[idx];
          return seg.advances[idx];
        }
        const gData = font.getGlyphSubpaths(ch);
        const adv = (gData.advanceUnits / font.unitsPerEm) * effFs * sx +
          (seg.letterSpacing || 0) +
          (ch === ' ' ? seg.wordSpacing || 0 : 0);
        segTotalAdvance += adv;
        return adv;
      });

      // 2. Underline & Strikethrough -> real vector rectangle paths
      const addSegBarDecoration = (barY, barH, label) => {
        if (curveSampler || segTotalAdvance <= 0.5) return;
        const rectAnchors = makeRoundedRectAnchors(seg.x, barY, segTotalAdvance, Math.max(0.8, barH), 0).map((a) => ({
          ...a,
          ...matApplyPoint(objWorldMatrix, a),
        }));
        const bounds = computeSubpathsWorldBounds([{ closed: true, anchors: rectAnchors }]);
        if (!bounds) return;
        const fill = t.fillMode === 'gradient'
          ? buildMappedGradientFill(t, objWorldMatrix, w, h, bounds.minX, bounds.minY, bounds.width, bounds.height, 1)
          : createDefaultFill(seg.color || t.color || '#F8FAFC', 'solid');
        const decObj = createNormalizedPathObjectFromWorldSubpaths({
          worldSubpaths: [{ id: createId('sub'), closed: true, anchors: rectAnchors }],
          artboardId: obj.artboardId,
          layerId: obj.layerId,
          name: label,
          fill,
          stroke: createDefaultStroke('#000000', 0),
          opacity: effOpacity,
          fillRule: 'nonzero',
        });
        if (decObj) decorationObjects.push(decObj);
      };

      if (seg.underline) {
        const uThick = Math.max(1, (Math.abs(font.underlineThickness) / font.unitsPerEm) * effFs * sy || effFs * 0.065 * sy);
        const uOffset = (-font.underlinePos / font.unitsPerEm) * effFs * sy || effFs * 0.14 * sy;
        addSegBarDecoration(segBaseY + uOffset, uThick, `Sublinhado "${seg.text.trim().slice(0, 12)}"`);
      }
      if (seg.strikethrough) {
        const sThick = Math.max(1, (Math.abs(font.strikeoutSize) / font.unitsPerEm) * effFs * sy || effFs * 0.065 * sy);
        const sOffset = (font.strikeoutPos / font.unitsPerEm) * effFs * sy || effFs * 0.34 * sy;
        addSegBarDecoration(segBaseY - sOffset, sThick, `Tachado "${seg.text.trim().slice(0, 12)}"`);
      }

      // 3. Extract real glyph contours for every character in the segment
      let charCursorX = seg.x;
      const segSubpathsForRun = [];

      for (let cIdx = 0; cIdx < chars.length; cIdx++) {
        const ch = chars[cIdx];
        const adv = charAdvances[cIdx];

        if (/^\s$/.test(ch)) {
          charCursorX += adv;
          continue;
        }

        // Handle smallCaps visually (lowercase mapped to uppercase at 0.78 scale)
        let targetChar = ch;
        let smallCapFactor = 1;
        if (seg.smallCaps && ch !== ch.toUpperCase() && ch.toLowerCase() === ch) {
          targetChar = ch.toUpperCase();
          smallCapFactor = 0.78;
        }

        const glyphData = font.getGlyphSubpaths(targetChar);
        if (glyphData.gid === 0) {
          missingGlyphSet.add(ch);
        }

        if (!glyphData.subpaths || glyphData.subpaths.length === 0) {
          charCursorX += adv;
          continue;
        }

        const glyphScale = (effFs * smallCapFactor) / font.unitsPerEm;
        const mapFontPt = (pt) => {
          const gx = pt.x + pt.y * shear;
          const gy = pt.y;
          let lx = gx * glyphScale * sx;
          let ly = -gy * glyphScale * sy;

          if (curveSampler) {
            const centerDist = charCursorX + adv * 0.5;
            const pose = evalPointAndAngleAtDistance(curveSampler, centerDist);
            const ca = Math.cos(pose.angle);
            const sa = Math.sin(pose.angle);
            const rx = lx - adv * 0.5;
            const ry = ly + (seg.baselineDy || 0);
            lx = pose.x + rx * ca - ry * sa;
            ly = pose.y + rx * sa + ry * ca;
          } else {
            lx += charCursorX;
            ly += segBaseY;
          }
          return matApplyPoint(objWorldMatrix, { x: lx, y: ly });
        };

        const worldSubpaths = glyphData.subpaths.map((sp) => ({
          id: createId('sub'),
          closed: true,
          anchors: sp.anchors.map((a) => ({
            id: createId('vtx'),
            ...mapFontPt(a),
            inHandle: a.inHandle ? mapFontPt(a.inHandle) : null,
            outHandle: a.outHandle ? mapFontPt(a.outHandle) : null,
            type: a.type || 'corner',
          })),
        }));

        if (groupMode === 'by-char') {
          const bounds = computeSubpathsWorldBounds(worldSubpaths);
          if (bounds) {
            const fill = t.fillMode === 'gradient'
              ? buildMappedGradientFill(t, objWorldMatrix, w, h, bounds.minX, bounds.minY, bounds.width, bounds.height, 1)
              : createDefaultFill(seg.color || t.color || '#F8FAFC', 'solid');
            const stroke = strokeW > 0
              ? createDefaultStroke(seg.strokeColor || '#000000', strokeW)
              : createDefaultStroke('#000000', 0);

            const charPath = createNormalizedPathObjectFromWorldSubpaths({
              worldSubpaths,
              artboardId: obj.artboardId,
              layerId: obj.layerId,
              name: `Caractere "${ch}"`,
              fill,
              stroke,
              opacity: effOpacity,
              fillRule: 'nonzero',
            });
            if (charPath) glyphPathObjects.push(charPath);
          }
        } else {
          segSubpathsForRun.push(...worldSubpaths);
        }

        charCursorX += adv;
      }

      if (groupMode === 'by-run' && segSubpathsForRun.length > 0) {
        const runKey = `${seg.runId || segIdx}|${effOpacity}|${strokeW}|${seg.color}|${seg.strokeColor}`;
        if (!runBuckets.has(runKey)) {
          runBuckets.set(runKey, {
            snippet: seg.text.trim(),
            subpaths: [],
            seg,
            effOpacity,
            strokeW,
          });
        } else {
          const prev = runBuckets.get(runKey);
          if (prev.snippet.length < 22 && seg.text.trim()) {
            prev.snippet = `${prev.snippet} ${seg.text.trim()}`.trim();
          }
        }
        runBuckets.get(runKey).subpaths.push(...segSubpathsForRun);
      }
    }
  }

  if (groupMode === 'by-run') {
    for (const bucket of runBuckets.values()) {
      const bounds = computeSubpathsWorldBounds(bucket.subpaths);
      if (!bounds) continue;
      const fill = t.fillMode === 'gradient'
        ? buildMappedGradientFill(t, objWorldMatrix, w, h, bounds.minX, bounds.minY, bounds.width, bounds.height, 1)
        : createDefaultFill(bucket.seg.color || t.color || '#F8FAFC', 'solid');
      const stroke = bucket.strokeW > 0
        ? createDefaultStroke(bucket.seg.strokeColor || '#000000', bucket.strokeW)
        : createDefaultStroke('#000000', 0);
      const runPath = createNormalizedPathObjectFromWorldSubpaths({
        worldSubpaths: bucket.subpaths,
        artboardId: obj.artboardId,
        layerId: obj.layerId,
        name: `Trecho "${(bucket.snippet || 'Texto').slice(0, 20)}"`,
        fill,
        stroke,
        opacity: bucket.effOpacity,
        fillRule: 'nonzero',
      });
      if (runPath) glyphPathObjects.push(runPath);
    }
  }

  if (missingGlyphSet.size > 0) {
    const charsList = Array.from(missingGlyphSet).join(' ');
    pushWarning({
      type: 'missing-glyph',
      chars: charsList,
      message: `Caractere(s) sem contorno na fonte selecionada: ${charsList}`,
    });
  }

  const allChildren = [...highlightObjects, ...glyphPathObjects, ...decorationObjects];
  if (allChildren.length === 0) {
    return {
      ok: false,
      canVectorize: false,
      warnings: warnings.length > 0 ? warnings : [{ type: 'empty', message: 'Nenhum caractere visível encontrado para vetorizar.' }],
      missingFonts,
      missingGlyphs: Array.from(missingGlyphSet),
      objects: [],
      rootIds: [],
      stats: { glyphCount: 0, highlightCount: 0, decorationCount: 0 },
    };
  }

  // Carry over text shadow + object effects onto root result
  const inheritedEffects = cloneDeep(obj.effects || []);
  if (t.shadowEnabled) {
    inheritedEffects.push({
      id: createId('eff'),
      type: 'drop-shadow',
      color: t.shadowColor || '#000000',
      opacity: t.shadowOpacity ?? 0.45,
      offsetX: t.shadowOffsetX ?? 2,
      offsetY: t.shadowOffsetY ?? 4,
      blur: t.shadowBlur ?? 8,
      visible: true,
    });
  }

  let outputObjects = [];
  let rootIds = [];

  if (allChildren.length === 1) {
    const single = allChildren[0];
    single.name = `${obj.name || 'Texto'} (Vetor)`;
    single.parentId = obj.parentId || null;
    single.blendMode = obj.blendMode || 'normal';
    single.effects = inheritedEffects;
    single.printable = obj.printable !== false;
    single.exportable = obj.exportable !== false;
    outputObjects = [single];
    rootIds = [single.id];
  } else {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const c of allChildren) {
      minX = Math.min(minX, c.transform.x);
      minY = Math.min(minY, c.transform.y);
      maxX = Math.max(maxX, c.transform.x + c.transform.width);
      maxY = Math.max(maxY, c.transform.y + c.transform.height);
    }
    const groupId = createId('grp');
    const groupObj = {
      id: groupId,
      name: `${obj.name || 'Texto'} (${groupMode === 'by-char' ? 'Vetores/Caractere' : 'Vetores/Trecho'})`,
      kind: 'group',
      childIds: allChildren.map((c) => c.id),
      expanded: true,
      artboardId: obj.artboardId,
      layerId: obj.layerId,
      parentId: obj.parentId || null,
      visible: true,
      locked: false,
      lockPosition: false,
      lockTransform: false,
      lockAppearance: false,
      lockContent: false,
      lockCanvasSelect: false,
      opacity: 1,
      blendMode: obj.blendMode || 'normal',
      printable: obj.printable !== false,
      exportable: obj.exportable !== false,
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
      fill: createDefaultFill('#8B5CF6', 'none'),
      stroke: createDefaultStroke('#000000', 0),
      effects: inheritedEffects,
    };
    allChildren.forEach((c) => {
      c.parentId = groupId;
    });
    outputObjects = [groupObj, ...allChildren];
    rootIds = [groupId];
  }

  return {
    ok: true,
    canVectorize: true,
    warnings,
    missingFonts: [],
    missingGlyphs: Array.from(missingGlyphSet),
    objects: outputObjects,
    rootIds,
    stats: {
      glyphCount: glyphPathObjects.length,
      highlightCount: highlightObjects.length,
      decorationCount: decorationObjects.length,
    },
  };
}

/**
 * Commits a vectorized conversion result into the document at the original object's stack slot.
 */
export function applyConvertedObjectsToDoc(doc, sourceObjId, newObjects, rootIds, { duplicateOriginal = false, label = 'Converter texto' } = {}) {
  const next = cloneDeep(doc);
  const src = next.objects[sourceObjId];
  if (!src) return { nextDoc: doc, selectedIds: [], label };

  for (const o of newObjects) {
    next.objects[o.id] = cloneDeep(o);
  }

  if (src.parentId && next.objects[src.parentId]?.kind === 'group') {
    const parentGrp = next.objects[src.parentId];
    const idx = parentGrp.childIds.indexOf(sourceObjId);
    const insertAt = idx >= 0 ? (duplicateOriginal ? idx + 1 : idx) : parentGrp.childIds.length;
    if (!duplicateOriginal && idx >= 0) {
      parentGrp.childIds.splice(idx, 1, ...rootIds);
    } else {
      parentGrp.childIds.splice(insertAt, 0, ...rootIds);
    }
    rootIds.forEach((rid) => {
      if (next.objects[rid]) next.objects[rid].parentId = src.parentId;
    });
  } else {
    const layer = next.layers.find((l) => l.id === src.layerId) || next.layers[0];
    if (layer) {
      const idx = layer.objectIds.indexOf(sourceObjId);
      const insertAt = idx >= 0 ? (duplicateOriginal ? idx + 1 : idx) : layer.objectIds.length;
      if (!duplicateOriginal && idx >= 0) {
        layer.objectIds.splice(idx, 1, ...rootIds);
      } else {
        layer.objectIds.splice(insertAt, 0, ...rootIds);
      }
    }
    rootIds.forEach((rid) => {
      if (next.objects[rid]) next.objects[rid].parentId = null;
    });
  }

  if (!duplicateOriginal) {
    delete next.objects[sourceObjId];
  }

  return {
    nextDoc: next,
    selectedIds: [...rootIds],
    label,
  };
}
