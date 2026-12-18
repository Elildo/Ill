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
import { samplePathPoints } from '../geometry/math.js';
import { pathObjectToSvgPath } from '../geometry/pathParser.js';
import { normalizeTextConfig } from './richTextEngine.js';
import { layoutTextBox, resolveStyledSegments } from './textRenderer.js';

export const RASTER_DPI_PRESETS = [
  { id: '72', dpi: 72, scale: 1, label: '72 DPI (1× · Tela)' },
  { id: '144', dpi: 144, scale: 2, label: '144 DPI (2× · Retina)' },
  { id: '216', dpi: 216, scale: 3, label: '216 DPI (3× · Alta)' },
  { id: '300', dpi: 300, scale: 300 / 72, label: '300 DPI (4.17× · Impressão)' },
];

function createCanvasGradientForText(ctx, t, w, h) {
  const rad = ((Number(t.gradientAngle) || 0) * Math.PI) / 180;
  const x1 = w * (0.5 - 0.5 * Math.cos(rad));
  const y1 = h * (0.5 - 0.5 * Math.sin(rad));
  const x2 = w * (0.5 + 0.5 * Math.cos(rad));
  const y2 = h * (0.5 + 0.5 * Math.sin(rad));
  const grad = ctx.createLinearGradient(x1, y1, x2, y2);
  const stops = [...(t.gradientStops || [])].sort((a, b) => (a.offset ?? 0) - (b.offset ?? 0));
  if (stops.length === 0) {
    grad.addColorStop(0, '#A78BFA');
    grad.addColorStop(1, '#38BDF8');
  } else {
    for (const s of stops) {
      const col = hexWithAlpha(s.color || '#FFFFFF', s.opacity ?? 1);
      grad.addColorStop(Math.max(0, Math.min(1, s.offset ?? 0)), col);
    }
  }
  return grad;
}

function hexWithAlpha(colorStr, opacity = 1) {
  const op = Math.max(0, Math.min(1, Number(opacity) ?? 1));
  const clean = String(colorStr || '#FFFFFF').trim();
  if (clean.startsWith('#')) {
    let hex = clean.slice(1);
    if (hex.length === 3) hex = hex.split('').map((c) => c + c).join('');
    if (hex.length >= 6) {
      const r = parseInt(hex.slice(0, 2), 16);
      const g = parseInt(hex.slice(2, 4), 16);
      const b = parseInt(hex.slice(4, 6), 16);
      if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) {
        return `rgba(${r}, ${g}, ${b}, ${op})`;
      }
    }
  }
  return clean;
}

function drawRoundedRectPath(ctx, x, y, w, h, r) {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function samplePolylineArc(pts) {
  const cum = [0];
  let total = 0;
  for (let i = 1; i < pts.length; i++) {
    total += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    cum.push(total);
  }
  return { pts, cum, total };
}

function evalCurvePose(sampled, dist) {
  const { pts, cum, total } = sampled;
  if (pts.length < 2) return { x: pts[0]?.x || 0, y: pts[0]?.y || 0, angle: 0 };
  const c = Math.max(0, Math.min(total, dist));
  let idx = 0;
  while (idx < cum.length - 2 && cum[idx + 1] < c) idx++;
  const segLen = Math.max(1e-6, cum[idx + 1] - cum[idx]);
  const u = (c - cum[idx]) / segLen;
  const p0 = pts[idx];
  const p1 = pts[idx + 1];
  return {
    x: p0.x + (p1.x - p0.x) * u,
    y: p0.y + (p1.y - p0.y) * u,
    angle: Math.atan2(p1.y - p0.y, p1.x - p0.x),
  };
}

/**
 * Rasterizes a Rich-Text IllustraApp object onto a transparent high-DPI Canvas 2D,
 * automatically computing an unclipped padded bounding box and trimming excess transparency.
 */
export async function rasterizeTextObject(doc, obj, options = {}) {
  if (!obj || obj.kind !== 'text' || !obj.text) {
    return { ok: false, warnings: [{ type: 'invalid', message: 'Objeto de texto inválido.' }], imageObject: null };
  }
  if (typeof document === 'undefined') {
    return { ok: false, warnings: [{ type: 'headless', message: 'Canvas 2D indisponível neste ambiente.' }], imageObject: null };
  }

  if (document.fonts?.ready) {
    try {
      await document.fonts.ready;
    } catch {
      // Ignore font readiness rejections
    }
  }

  const dpi = Number(options.dpi) || 144;
  const scale = Number(options.scale) || Math.max(1, dpi / 72);
  const t = normalizeTextConfig(cloneDeep(obj.text));
  const w = Math.max(2, obj.transform?.width || 300);
  const h = Math.max(2, obj.transform?.height || 80);
  const objWorldMatrix = buildObjectAffineMatrix(obj, 0, 0);

  // Measure layout
  const laid = layoutTextBox(t, w, h);
  const lines = laid.lines || [];

  // Compute safe expanded local bbox so italic overhang, shadows, strokes, and curved glyphs never clip
  let maxFs = t.fontSize || 36;
  let maxStroke = t.strokeWidth || 0;
  lines.forEach((l) =>
    l.segments.forEach((s) => {
      maxFs = Math.max(maxFs, s.effectiveFontSize || 36);
      maxStroke = Math.max(maxStroke, s.strokeWidth || 0);
    })
  );

  let shadowPad = 0;
  if (t.shadowEnabled) {
    shadowPad = Math.max(shadowPad, (t.shadowBlur || 0) * 2 + Math.abs(t.shadowOffsetX || 0) + Math.abs(t.shadowOffsetY || 0) + 12);
  }
  for (const ef of obj.effects || []) {
    if (ef.visible === false) continue;
    shadowPad = Math.max(shadowPad, (ef.blur || 0) * 2 + Math.abs(ef.offsetX || 0) * 2 + Math.abs(ef.offsetY || 0) * 2 + 12);
  }

  const localPadX = Math.max(28, maxFs * 0.85 + maxStroke + shadowPad);
  const localPadY = Math.max(28, maxFs * 0.95 + maxStroke + shadowPad);
  const localMaxY = Math.max(h, laid.totalHeight || h);

  const corners = [
    matApplyPoint(objWorldMatrix, { x: -localPadX, y: -localPadY }),
    matApplyPoint(objWorldMatrix, { x: w + localPadX, y: -localPadY }),
    matApplyPoint(objWorldMatrix, { x: w + localPadX, y: localMaxY + localPadY }),
    matApplyPoint(objWorldMatrix, { x: -localPadX, y: localMaxY + localPadY }),
  ];

  let preMinX = Math.min(...corners.map((c) => c.x));
  let preMinY = Math.min(...corners.map((c) => c.y));
  let preMaxX = Math.max(...corners.map((c) => c.x));
  let preMaxY = Math.max(...corners.map((c) => c.y));

  // Clamp canvas dimensions safely under browser maximum canvas size (4096px side)
  const rawPxW = Math.ceil((preMaxX - preMinX) * scale);
  const rawPxH = Math.ceil((preMaxY - preMinY) * scale);
  const maxCanvasSide = 4096;
  const effScale = Math.max(rawPxW, rawPxH) > maxCanvasSide
    ? scale * (maxCanvasSide / Math.max(rawPxW, rawPxH))
    : scale;

  const canvasW = Math.max(4, Math.ceil((preMaxX - preMinX) * effScale));
  const canvasH = Math.max(4, Math.ceil((preMaxY - preMinY) * effScale));

  const canvas = document.createElement('canvas');
  canvas.width = canvasW;
  canvas.height = canvasH;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.clearRect(0, 0, canvasW, canvasH);

  ctx.save();
  ctx.scale(effScale, effScale);
  ctx.translate(-preMinX, -preMinY);
  ctx.transform(
    objWorldMatrix[0],
    objWorldMatrix[1],
    objWorldMatrix[2],
    objWorldMatrix[3],
    objWorldMatrix[4],
    objWorldMatrix[5]
  );

  ctx.globalAlpha = Math.max(0, Math.min(1, obj.opacity ?? 1));

  // Apply text shadow or first active drop-shadow/outer-glow effect
  const activeDrop = (obj.effects || []).find((e) => e.visible !== false && (e.type === 'drop-shadow' || e.type === 'outer-glow' || e.type === 'long-shadow'));
  if (t.shadowEnabled) {
    ctx.shadowColor = hexWithAlpha(t.shadowColor || '#000000', t.shadowOpacity ?? 0.45);
    ctx.shadowBlur = (t.shadowBlur ?? 8) * effScale;
    ctx.shadowOffsetX = (t.shadowOffsetX ?? 2) * effScale;
    ctx.shadowOffsetY = (t.shadowOffsetY ?? 4) * effScale;
  } else if (activeDrop) {
    const mult = activeDrop.type === 'long-shadow' ? 2 : 1;
    ctx.shadowColor = hexWithAlpha(activeDrop.color || '#000000', activeDrop.opacity ?? 0.6);
    ctx.shadowBlur = (activeDrop.type === 'outer-glow' ? Math.max(4, activeDrop.blur) : activeDrop.blur || 8) * effScale;
    ctx.shadowOffsetX = (activeDrop.type === 'outer-glow' ? 0 : (activeDrop.offsetX || 0) * mult) * effScale;
    ctx.shadowOffsetY = (activeDrop.type === 'outer-glow' ? 0 : (activeDrop.offsetY || 0) * mult) * effScale;
  }

  const gradFill = t.fillMode === 'gradient' ? createCanvasGradientForText(ctx, t, w, h) : null;

  const drawSegmentAt = (seg, baseX, baseY, angleRad = 0) => {
    const sx = (seg.scaleX ?? 100) / 100;
    const sy = (seg.scaleY ?? 100) / 100;
    const styleKw = seg.fontStyle === 'oblique' ? 'oblique' : (seg.fontStyle === 'italic' || seg.italic) ? 'italic' : 'normal';
    const effFs = seg.effectiveFontSize || 36;
    const fontFamily = `"${seg.fontFamily || 'Plus Jakarta Sans'}", sans-serif`;
    const chars = Array.from(seg.text || '');
    const segOp = seg.opacity !== undefined ? Number(seg.opacity) : 1;

    ctx.save();
    ctx.globalAlpha *= segOp;

    // 1. Background highlight (drawn without text shadow if text shadow is separate)
    if (seg.backgroundColor && seg.width > 0 && Math.abs(angleRad) < 1e-4) {
      ctx.save();
      ctx.shadowColor = 'transparent';
      ctx.fillStyle = seg.backgroundColor;
      const bgY = baseY - seg.effectiveAscent * 1.04;
      const bgH = Math.max(4, (seg.effectiveAscent + seg.effectiveDescent) * 1.14);
      drawRoundedRectPath(ctx, baseX, bgY, seg.width, bgH, 2);
      ctx.fill();
      ctx.restore();
    }

    // 2. Draw glyphs character-by-character using exact layout advances
    let cursorX = baseX;
    for (let i = 0; i < chars.length; i++) {
      const ch = chars[i];
      const adv = Array.isArray(seg.advances) && Number.isFinite(seg.advances[i])
        ? seg.advances[i]
        : effFs * 0.55 * sx;

      let drawChar = ch;
      let scFactor = 1;
      if (seg.smallCaps && ch !== ch.toUpperCase() && ch.toLowerCase() === ch) {
        drawChar = ch.toUpperCase();
        scFactor = 0.78;
      }

      ctx.save();
      ctx.font = `${styleKw} ${seg.fontWeight || 400} ${(effFs * scFactor).toFixed(2)}px ${fontFamily}`;
      ctx.textBaseline = 'alphabetic';
      ctx.textAlign = 'left';

      if (Math.abs(angleRad) > 1e-4) {
        ctx.translate(cursorX, baseY);
        ctx.rotate(angleRad);
        ctx.scale(sx, sy);
      } else {
        ctx.translate(cursorX, baseY);
        ctx.scale(sx, sy);
      }

      if (seg.strokeWidth > 0) {
        ctx.lineWidth = seg.strokeWidth;
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        ctx.strokeStyle = seg.strokeColor || '#000000';
        ctx.strokeText(drawChar, 0, 0);
      }

      if (t.fillMode === 'gradient') {
        const gAngleRad = ((Number(t.gradientAngle) || 0) * Math.PI) / 180;
        const gx1 = w * (0.5 - 0.5 * Math.cos(gAngleRad));
        const gy1 = h * (0.5 - 0.5 * Math.sin(gAngleRad));
        const gx2 = w * (0.5 + 0.5 * Math.cos(gAngleRad));
        const gy2 = h * (0.5 + 0.5 * Math.sin(gAngleRad));
        const invPt = (ox, oy) => {
          const dx = ox - cursorX;
          const dy = oy - baseY;
          const ca = Math.cos(-angleRad);
          const sa = Math.sin(-angleRad);
          const rx = dx * ca - dy * sa;
          const ry = dx * sa + dy * ca;
          return {
            x: rx / (Math.abs(sx) > 1e-4 ? sx : 1),
            y: ry / (Math.abs(sy) > 1e-4 ? sy : 1),
          };
        };
        const q1 = invPt(gx1, gy1);
        const q2 = invPt(gx2, gy2);
        const charGrad = ctx.createLinearGradient(q1.x, q1.y, q2.x, q2.y);
        const stops = [...(t.gradientStops || [])].sort((a, b) => (a.offset ?? 0) - (b.offset ?? 0));
        if (stops.length === 0) {
          charGrad.addColorStop(0, '#A78BFA');
          charGrad.addColorStop(1, '#38BDF8');
        } else {
          for (const s of stops) {
            charGrad.addColorStop(Math.max(0, Math.min(1, s.offset ?? 0)), hexWithAlpha(s.color || '#FFFFFF', s.opacity ?? 1));
          }
        }
        ctx.fillStyle = charGrad;
        ctx.fillText(drawChar, 0, 0);
      } else {
        ctx.fillStyle = seg.color || t.color || '#F8FAFC';
        ctx.fillText(drawChar, 0, 0);
      }

      ctx.restore();
      cursorX += adv;
    }

    // 3. Underline & Strikethrough
    if ((seg.underline || seg.strikethrough) && seg.width > 0 && Math.abs(angleRad) < 1e-4) {
      const lineThick = Math.max(1, effFs * 0.065 * sy);
      ctx.fillStyle = gradFill || seg.color || t.color || '#F8FAFC';
      if (seg.underline) {
        ctx.fillRect(baseX, baseY + effFs * 0.14 * sy, seg.width, lineThick);
      }
      if (seg.strikethrough) {
        ctx.fillRect(baseX, baseY - effFs * 0.28 * sy, seg.width, lineThick);
      }
    }

    ctx.restore();
  };

  // Curved textPath or Arc rendering vs standard multi-line layout
  if (t.textPathId && doc?.objects?.[t.textPathId]) {
    const target = doc.objects[t.textPathId];
    const pathD = pathObjectToSvgPath(target);
    if (pathD) {
      let pts = target.kind === 'path' && target.anchors?.length
        ? samplePathPoints(target.anchors, Boolean(target.closed), 24)
        : [{ x: 0, y: h * 0.5 }, { x: w, y: h * 0.5 }];
      const dx = (target.transform?.x || 0) - (obj.transform?.x || 0);
      const dy = (target.transform?.y || 0) - (obj.transform?.y || 0);
      pts = pts.map((p) => ({ x: p.x + dx, y: p.y + dy }));
      const sampler = samplePolylineArc(pts);
      let cursor = ((t.textPathOffset || 0) / 100) * sampler.total;
      const segs = resolveStyledSegments(t, 1);
      for (const seg of segs) {
        const chars = Array.from(seg.text.replace(/\n+/g, ' '));
        const sx = (seg.scaleX ?? 100) / 100;
        for (const ch of chars) {
          const adv = (ch === ' ' ? seg.effectiveFontSize * 0.28 + (seg.wordSpacing || 0) : seg.effectiveFontSize * 0.58) * sx + (seg.letterSpacing || 0);
          const pose = evalCurvePose(sampler, cursor + adv * 0.5);
          drawSegmentAt(
            { ...seg, text: ch, advances: [adv], width: adv, effectiveAscent: seg.effectiveFontSize * 0.82, effectiveDescent: seg.effectiveFontSize * 0.22 },
            pose.x - (adv * 0.5) * Math.cos(pose.angle),
            pose.y - (adv * 0.5) * Math.sin(pose.angle) + (seg.baselineDy || 0),
            pose.angle
          );
          cursor += adv;
        }
      }
    }
  } else if (Math.abs(t.arcAmount || 0) > 1) {
    const sag = -(t.arcAmount / 100) * (h * 0.8);
    const cy = h * 0.65;
    const pts = [];
    for (let i = 0; i <= 64; i++) {
      const u = i / 64;
      const mu = 1 - u;
      pts.push({
        x: 2 * mu * u * (w / 2) + u * u * w,
        y: mu * mu * cy + 2 * mu * u * (cy + sag) + u * u * cy,
      });
    }
    const sampler = samplePolylineArc(pts);
    const segs = resolveStyledSegments(t, 1);
    const allChars = [];
    let totalAdv = 0;
    for (const seg of segs) {
      const sx = (seg.scaleX ?? 100) / 100;
      for (const ch of Array.from(seg.text.replace(/\n+/g, ' '))) {
        const adv = (ch === ' ' ? seg.effectiveFontSize * 0.28 + (seg.wordSpacing || 0) : seg.effectiveFontSize * 0.58) * sx + (seg.letterSpacing || 0);
        allChars.push({ seg, ch, adv });
        totalAdv += adv;
      }
    }
    let cursor = Math.max(0, (sampler.total - totalAdv) / 2);
    for (const item of allChars) {
      const pose = evalCurvePose(sampler, cursor + item.adv * 0.5);
      drawSegmentAt(
        { ...item.seg, text: item.ch, advances: [item.adv], width: item.adv, effectiveAscent: item.seg.effectiveFontSize * 0.82, effectiveDescent: item.seg.effectiveFontSize * 0.22 },
        pose.x - (item.adv * 0.5) * Math.cos(pose.angle),
        pose.y - (item.adv * 0.5) * Math.sin(pose.angle) + (item.seg.baselineDy || 0),
        pose.angle
      );
      cursor += item.adv;
    }
  } else {
    for (const line of lines) {
      for (const seg of line.segments) {
        drawSegmentAt(seg, seg.x, line.y + (seg.baselineDy || 0), 0);
      }
    }
  }

  ctx.restore();

  // Scan alpha channel to compute tight unclipped bounds
  const imgData = ctx.getImageData(0, 0, canvasW, canvasH);
  const data = imgData.data;
  let minPx = canvasW;
  let minPy = canvasH;
  let maxPx = -1;
  let maxPy = -1;

  for (let py = 0; py < canvasH; py++) {
    const rowOff = py * canvasW * 4;
    for (let px = 0; px < canvasW; px++) {
      if (data[rowOff + px * 4 + 3] > 2) {
        if (px < minPx) minPx = px;
        if (py < minPy) minPy = py;
        if (px > maxPx) maxPx = px;
        if (py > maxPy) maxPy = py;
      }
    }
  }

  if (maxPx < minPx || maxPy < minPy) {
    // Empty/blank text fallback bounds
    minPx = Math.max(0, Math.floor((obj.transform.x - preMinX) * effScale));
    minPy = Math.max(0, Math.floor((obj.transform.y - preMinY) * effScale));
    maxPx = Math.min(canvasW - 1, minPx + Math.max(8, Math.round(w * effScale)));
    maxPy = Math.min(canvasH - 1, minPy + Math.max(8, Math.round(h * effScale)));
  } else {
    const marginPx = Math.max(2, Math.ceil(2 * effScale));
    minPx = Math.max(0, minPx - marginPx);
    minPy = Math.max(0, minPy - marginPx);
    maxPx = Math.min(canvasW - 1, maxPx + marginPx);
    maxPy = Math.min(canvasH - 1, maxPy + marginPx);
  }

  const trimW = Math.max(2, maxPx - minPx + 1);
  const trimH = Math.max(2, maxPy - minPy + 1);

  const outCanvas = document.createElement('canvas');
  outCanvas.width = trimW;
  outCanvas.height = trimH;
  const outCtx = outCanvas.getContext('2d');
  outCtx.drawImage(canvas, minPx, minPy, trimW, trimH, 0, 0, trimW, trimH);

  const dataUrl = outCanvas.toDataURL('image/png');
  const worldX = preMinX + minPx / effScale;
  const worldY = preMinY + minPy / effScale;
  const worldW = trimW / effScale;
  const worldH = trimH / effScale;

  const imageObject = {
    id: createId('obj'),
    name: `${obj.name || 'Texto'} (Raster ${Math.round(dpi)} DPI)`,
    kind: 'image',
    isRasterizedText: true,
    rasterizedFrom: 'text',
    src: dataUrl,
    naturalWidth: trimW,
    naturalHeight: trimH,
    crop: { x: 0, y: 0, width: 1, height: 1 },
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
      x: worldX,
      y: worldY,
      width: Math.max(2, worldW),
      height: Math.max(2, worldH),
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      flipX: false,
      flipY: false,
      pivotX: 0.5,
      pivotY: 0.5,
    },
    fill: createDefaultFill('#000000', 'none'),
    stroke: createDefaultStroke('#000000', 0),
    effects: [],
  };

  return {
    ok: true,
    warnings: [],
    imageObject,
    metrics: {
      dpi: Math.round(dpi),
      effectiveScale: Number(effScale.toFixed(2)),
      pixelWidth: trimW,
      pixelHeight: trimH,
      worldWidth: Math.round(worldW * 10) / 10,
      worldHeight: Math.round(worldH * 10) / 10,
    },
  };
}
