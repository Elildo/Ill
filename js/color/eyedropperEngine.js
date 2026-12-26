import { el } from '../core/dom.js';
import { getCollectDescendants } from '../core/objectManager.js';
import { exportArtboardToSvg, resolveColorWithVars } from '../export/svgExporter.js';
import { getObjectBBox, pointInPolygon, samplePathPoints } from '../geometry/math.js';
import { worldToLocal } from '../geometry/nodeEngine.js';
import {
  applyAffineToPoint,
  computeCumulativeWorldMatrix,
  computeObjectWorldAabb,
} from '../geometry/liquidGlassEngine.js';
import { getSubpaths, shapeToAnchors } from '../geometry/pathParser.js';
import { normalizeTextConfig, resolveRunStyle } from '../typography/richTextEngine.js';
import { hitTestTextPosition, layoutTextBox } from '../typography/textRenderer.js';
import { getPatternColors } from '../pattern/patternEngine.js';
import { sampleAdgsColorAtLocalPoint } from '../adgs/adgsRenderer.js';
import {
  blendRgbaOver,
  clampAlpha,
  clampByte,
  formatHex,
  normalizeSvgColorAndOpacity,
  parseColorString,
  quantizeAndExtractPalette,
} from './colorEngine.js';

function interpolateStops(stops, t) {
  const sorted = [...(stops || [])].sort((a, b) => (a.offset ?? 0) - (b.offset ?? 0));
  if (sorted.length === 0) return { r: 139, g: 92, b: 246, a: 1 };
  const clamped = Math.max(0, Math.min(1, t));
  if (clamped <= (sorted[0].offset ?? 0)) {
    return normalizeSvgColorAndOpacity(sorted[0].color, sorted[0].opacity ?? 1).rgba;
  }
  const last = sorted[sorted.length - 1];
  if (clamped >= (last.offset ?? 1)) {
    return normalizeSvgColorAndOpacity(last.color, last.opacity ?? 1).rgba;
  }
  for (let i = 0; i < sorted.length - 1; i++) {
    const s0 = sorted[i];
    const s1 = sorted[i + 1];
    const o0 = s0.offset ?? 0;
    const o1 = s1.offset ?? 1;
    if (clamped >= o0 && clamped <= o1) {
      const span = Math.max(0.0001, o1 - o0);
      const u = (clamped - o0) / span;
      const c0 = normalizeSvgColorAndOpacity(s0.color, s0.opacity ?? 1).rgba;
      const c1 = normalizeSvgColorAndOpacity(s1.color, s1.opacity ?? 1).rgba;
      return {
        r: clampByte(c0.r + (c1.r - c0.r) * u),
        g: clampByte(c0.g + (c1.g - c0.g) * u),
        b: clampByte(c0.b + (c1.b - c0.b) * u),
        a: clampAlpha(c0.a + (c1.a - c0.a) * u),
      };
    }
  }
  return normalizeSvgColorAndOpacity(sorted[0].color, sorted[0].opacity ?? 1).rgba;
}

export function sampleGradientAtLocalPoint(fill, localPt, width, height) {
  const w = Math.max(1, width || 1);
  const h = Math.max(1, height || 1);
  const nx = Math.max(0, Math.min(1, (localPt?.x ?? w / 2) / w));
  const ny = Math.max(0, Math.min(1, (localPt?.y ?? h / 2) / h));
  if (fill.type === 'radial') {
    const dist = Math.hypot(nx - 0.5, ny - 0.5) * 2;
    return interpolateStops(fill.gradientStops, dist);
  }
  const rad = ((Number(fill.gradientAngle) || 0) * Math.PI) / 180;
  const dx = Math.cos(rad);
  const dy = Math.sin(rad);
  const proj = (nx - 0.5) * dx + (ny - 0.5) * dy + 0.5;
  return interpolateStops(fill.gradientStops, proj);
}

export function samplePatternAtLocalPoint(fill, localPt) {
  const s = Math.max(4, fill.patternScale || 16);
  const x = localPt?.x ?? 0;
  const y = localPt?.y ?? 0;
  // svgObjectNode uses patternTransform="rotate(45)"
  const c = Math.SQRT1_2;
  const px = (((x * c + y * c) % s) + s) % s;
  const py = (((-x * c + y * c) % s) + s) % s;

  if (fill.patternType === 'stripes') {
    const halfStroke = s * 0.225;
    return px <= halfStroke || px >= s - halfStroke ? 'patternColor' : 'patternBg';
  }
  if (fill.patternType === 'dots') {
    return Math.hypot(px - s / 2, py - s / 2) <= s * 0.22 ? 'patternColor' : 'patternBg';
  }
  if (fill.patternType === 'grid') {
    return px <= 0.75 || px >= s - 0.75 || py <= 0.75 || py >= s - 0.75 ? 'patternColor' : 'patternBg';
  }
  const isFg = (px < s / 2 && py < s / 2) || (px >= s / 2 && py >= s / 2);
  return isFg ? 'patternColor' : 'patternBg';
}

function pointToSegmentDist(pt, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  if (len2 < 1e-9) return Math.hypot(pt.x - a.x, pt.y - a.y);
  const t = Math.max(0, Math.min(1, ((pt.x - a.x) * dx + (pt.y - a.y) * dy) / len2));
  return Math.hypot(pt.x - (a.x + t * dx), pt.y - (a.y + t * dy));
}

function minDistToPolyline(pt, pts, closed) {
  if (!pts || pts.length === 0) return Infinity;
  if (pts.length === 1) return Math.hypot(pt.x - pts[0].x, pt.y - pts[0].y);
  let minD = Infinity;
  const segs = closed ? pts.length : pts.length - 1;
  for (let i = 0; i < segs; i++) {
    const d = pointToSegmentDist(pt, pts[i], pts[(i + 1) % pts.length]);
    if (d < minD) minD = d;
  }
  return minD;
}

function windingNumber(pt, polygon) {
  let wn = 0;
  const n = polygon.length;
  for (let i = 0; i < n; i++) {
    const a = polygon[i];
    const b = polygon[(i + 1) % n];
    if (a.y <= pt.y) {
      if (b.y > pt.y && (b.x - a.x) * (pt.y - a.y) - (pt.x - a.x) * (b.y - a.y) > 0) {
        wn++;
      }
    } else if (b.y <= pt.y && (b.x - a.x) * (pt.y - a.y) - (pt.x - a.x) * (b.y - a.y) < 0) {
      wn--;
    }
  }
  return wn;
}

function invertAffine(m) {
  if (!m) return null;
  const [a, b, c, d, e, f] = m;
  const det = a * d - b * c;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-8) return null;
  const invDet = 1 / det;
  return [
    d * invDet,
    -b * invDet,
    -c * invDet,
    a * invDet,
    (c * f - d * e) * invDet,
    (b * e - a * f) * invDet,
  ];
}

export function worldToObjectLocal(obj, worldPt, doc = null) {
  if (!obj || !worldPt) return { x: 0, y: 0 };
  if (doc) {
    const cumMat = computeCumulativeWorldMatrix(obj, doc, 0, 0);
    const inv = invertAffine(cumMat);
    if (inv) {
      return applyAffineToPoint(inv, worldPt);
    }
  }
  return worldToLocal(obj, worldPt);
}

function isObjectEffectivelyVisible(obj, doc) {
  if (!obj || obj.visible === false) return false;
  if (!doc?.objects) return true;
  const seen = new Set([obj.id]);
  let parentId = obj.parentId;
  while (parentId && !seen.has(parentId)) {
    seen.add(parentId);
    const p = doc.objects[parentId];
    if (!p) break;
    if (p.visible === false) return false;
    parentId = p.parentId;
  }
  return true;
}

function isPointInsideClipAncestors(obj, worldPt, doc) {
  if (!obj || !doc?.objects) return true;
  const seen = new Set([obj.id]);
  let childId = obj.id;
  let parentId = obj.parentId;
  while (parentId && !seen.has(parentId)) {
    seen.add(parentId);
    const parent = doc.objects[parentId];
    if (!parent) break;
    if (parent.hasClipMask && Array.isArray(parent.childIds) && parent.childIds.length > 1) {
      const maskId = parent.childIds[0];
      if (childId === maskId) return false; // mask object itself is not rendered
      const maskObj = doc.objects[maskId];
      if (maskObj) {
        const maskGeo = hitTestObjectGeometry(maskObj, worldPt, doc);
        if (!maskGeo.onFill && !maskGeo.hit) return false;
      }
    }
    childId = parent.id;
    parentId = parent.parentId;
  }
  return true;
}

/**
 * Exact transform-aware geometric hit-testing against local shape/path/text/image geometry.
 * Uses cumulative ancestor group affine matrix inversion so nested/rotated/skewed/flipped
 * objects hit at their exact rendered position.
 */
export function hitTestObjectGeometry(obj, worldPt, doc = null) {
  if (!obj || !worldPt || obj.visible === false || obj.kind === 'group') {
    return { hit: false, onFill: false, onStroke: false, edgeDist: Infinity, localPt: { x: 0, y: 0 } };
  }

  const localPt = worldToObjectLocal(obj, worldPt, doc);
  const w = Math.max(0, obj.transform?.width || 0);
  const h = Math.max(0, obj.transform?.height || 0);
  const strokeWidth = Math.max(0, obj.stroke?.width || 0);
  const hasVisibleStroke = strokeWidth > 0 && (obj.stroke?.opacity ?? 1) > 0.01;
  const hasVisibleFill = Boolean(obj.fill && obj.fill.type !== 'none' && (obj.fill.opacity ?? 1) > 0.01);
  const strokeHalf = hasVisibleStroke ? Math.max(1.25, strokeWidth / 2) : 0;

  let inside = false;
  let edgeDist = Infinity;

  if (obj.kind === 'shape') {
    const kind = obj.shapeKind;
    if (kind === 'line') {
      edgeDist = pointToSegmentDist(localPt, { x: 0, y: 0 }, { x: w, y: h });
      inside = false;
    } else if (kind === 'rect' || (kind === 'roundedRect' && (obj.cornerRadius || 0) <= 0)) {
      inside = localPt.x >= 0 && localPt.x <= w && localPt.y >= 0 && localPt.y <= h;
      if (inside) {
        edgeDist = Math.min(localPt.x, w - localPt.x, localPt.y, h - localPt.y);
      } else {
        const dx = Math.max(-localPt.x, 0, localPt.x - w);
        const dy = Math.max(-localPt.y, 0, localPt.y - h);
        edgeDist = Math.hypot(dx, dy);
      }
    } else if (kind === 'roundedRect') {
      const r = Math.max(0, Math.min(obj.cornerRadius || 0, w / 2, h / 2));
      const cx = w / 2;
      const cy = h / 2;
      const qx = Math.abs(localPt.x - cx) - (cx - r);
      const qy = Math.abs(localPt.y - cy) - (cy - r);
      const sdf = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
      inside = sdf <= 0;
      edgeDist = Math.abs(sdf);
    } else if (kind === 'ellipse' || kind === 'circle') {
      const rx = Math.max(0.5, w / 2);
      const ry = Math.max(0.5, h / 2);
      const dx = localPt.x - rx;
      const dy = localPt.y - ry;
      const k = (dx * dx) / (rx * rx) + (dy * dy) / (ry * ry);
      inside = k <= 1;
      const sqrtK = Math.sqrt(k);
      if (sqrtK < 1e-6) {
        edgeDist = Math.min(rx, ry);
      } else {
        const grad = Math.hypot(dx / (rx * rx * sqrtK), dy / (ry * ry * sqrtK));
        edgeDist = Math.abs(sqrtK - 1) / Math.max(1e-6, grad);
      }
    } else {
      const { anchors, closed } = shapeToAnchors(obj);
      const pts = samplePathPoints(anchors, closed, 16);
      inside = closed && pts.length >= 3 ? pointInPolygon(localPt, pts) : false;
      edgeDist = minDistToPolyline(localPt, pts, closed);
    }

    const onStroke = hasVisibleStroke && edgeDist <= strokeHalf;
    const onFill = hasVisibleFill && inside;
    return { hit: onFill || onStroke, onFill, onStroke, edgeDist, localPt };
  }

  if (obj.kind === 'path') {
    const subs = getSubpaths(obj);
    let minEdge = Infinity;
    let evenOddCount = 0;
    let nonzeroSum = 0;
    const fillRule = obj.fillRule || (subs.length > 1 ? 'evenodd' : 'nonzero');

    subs.forEach((sp) => {
      const pts = samplePathPoints(sp.anchors, sp.closed, 20);
      const d = minDistToPolyline(localPt, pts, sp.closed);
      if (d < minEdge) minEdge = d;
      if (pts.length >= 3) {
        if (pointInPolygon(localPt, pts)) evenOddCount++;
        nonzeroSum += windingNumber(localPt, pts);
      }
    });

    edgeDist = minEdge;
    inside = fillRule === 'evenodd' ? evenOddCount % 2 === 1 : nonzeroSum !== 0;
    const onStroke = hasVisibleStroke && edgeDist <= strokeHalf;
    const onFill = hasVisibleFill && inside;
    return { hit: onFill || onStroke, onFill, onStroke, edgeDist, localPt };
  }

  if (obj.kind === 'image') {
    const crop = obj.crop || { x: 0, y: 0, width: 1, height: 1 };
    const cx = crop.x * w;
    const cy = crop.y * h;
    const cw = crop.width * w;
    const ch = crop.height * h;
    inside = localPt.x >= cx && localPt.x <= cx + cw && localPt.y >= cy && localPt.y <= cy + ch;
    if (inside) {
      edgeDist = Math.min(localPt.x - cx, cx + cw - localPt.x, localPt.y - cy, cy + ch - localPt.y);
    } else {
      const dx = Math.max(cx - localPt.x, 0, localPt.x - (cx + cw));
      const dy = Math.max(cy - localPt.y, 0, localPt.y - (cy + ch));
      edgeDist = Math.hypot(dx, dy);
    }
    const onStroke = hasVisibleStroke && edgeDist <= strokeHalf;
    return { hit: inside || onStroke, onFill: inside, onStroke, edgeDist, localPt };
  }

  if (obj.kind === 'text' && obj.text) {
    const inBox = localPt.x >= -2 && localPt.x <= w + 2 && localPt.y >= -2 && localPt.y <= h + 2;
    if (!inBox) {
      return { hit: false, onFill: false, onStroke: false, edgeDist: Infinity, localPt };
    }
    // Check actual glyph/highlight bounds if standard layout applies
    let onRichBg = false;
    let onGlyph = false;
    if (!obj.text.textPathId && Math.abs(obj.text.arcAmount || 0) <= 1) {
      try {
        normalizeTextConfig(obj.text);
        const { lines } = layoutTextBox(obj.text, Math.max(1, w), Math.max(1, h));
        for (const line of lines) {
          for (const seg of line.segments) {
            if (seg.width <= 0) continue;
            const segTop = line.y + (seg.baselineDy || 0) - seg.effectiveAscent * 1.05;
            const segBot = line.y + (seg.baselineDy || 0) + seg.effectiveDescent * 1.15;
            if (localPt.x >= seg.x && localPt.x <= seg.x + seg.width && localPt.y >= segTop && localPt.y <= segBot) {
              if (seg.backgroundColor) onRichBg = true;
              onGlyph = true;
            }
          }
        }
      } catch {
        onGlyph = true;
      }
    } else {
      onGlyph = true;
    }
    return {
      hit: onGlyph || inBox,
      onFill: onGlyph || inBox,
      onStroke: false,
      onRichBg,
      onGlyph,
      edgeDist: 0,
      localPt,
    };
  }

  // Fallback for video, symbolInstance, smartObject
  inside = localPt.x >= 0 && localPt.x <= w && localPt.y >= 0 && localPt.y <= h;
  return { hit: inside, onFill: inside, onStroke: false, edgeDist: inside ? 0 : Infinity, localPt };
}

/**
 * Extracts original vector color properties from a given document object at worldPt.
 */
export function inspectVectorObjectProperties(obj, worldPt, options = {}) {
  if (!obj) return null;
  const doc = typeof options === 'object' && options !== null ? options.doc || null : null;
  const objOpacity = typeof options === 'number' ? options : options?.objOpacity ?? 1;
  const hitGeo = typeof options === 'object' && options !== null ? options.hitGeo || null : null;
  const hitTargetHint = typeof options === 'object' && options !== null ? options.hitTargetHint || null : null;
  const onReady = typeof options === 'object' && options !== null ? options.onReady || null : null;

  const localPt = hitGeo?.localPt || worldToObjectLocal(obj, worldPt, doc);
  const w = Math.max(1, obj.transform?.width || 1);
  const h = Math.max(1, obj.transform?.height || 1);
  const overallOp = clampAlpha(obj.opacity ?? objOpacity ?? 1);
  const properties = [];

  if (obj.kind === 'image') {
    const imgRgba = sampleImageObjectPixel(obj, localPt, { onReady });
    if (imgRgba) {
      properties.push({
        propKind: 'fill',
        sourceKind: 'raster-image',
        label: obj.name || 'Imagem',
        rgba: imgRgba,
      });
    }
  }

  if (obj.kind === 'text') {
    normalizeTextConfig(obj.text);
    const hit = hitTestTextPosition(obj.text, w, h, localPt.x, localPt.y);
    const run = (obj.text.runs || []).find((r, idx) => {
      let cursor = 0;
      for (let i = 0; i <= idx; i++) {
        const curRun = obj.text.runs[i];
        const end = cursor + (curRun.text || '').length;
        if (i === idx && hit.offset >= cursor && hit.offset <= end) return true;
        cursor = end;
      }
      return false;
    }) || obj.text.runs?.[0];

    const style = resolveRunStyle(obj.text, run);
    if (obj.text.fillMode === 'gradient' && obj.text.gradientStops?.length > 0) {
      const gRgba = sampleGradientAtLocalPoint(
        { type: 'linear', gradientAngle: obj.text.gradientAngle ?? 90, gradientStops: obj.text.gradientStops },
        localPt,
        w,
        h
      );
      properties.push({
        propKind: 'richText',
        sourceKind: 'vector-text-gradient',
        label: 'Gradiente do Texto',
        rgba: { ...gRgba, a: clampAlpha(gRgba.a * overallOp) },
      });
    } else {
      const tNorm = normalizeSvgColorAndOpacity(
        style.color || obj.text.color || obj.fill?.color || '#FFFFFF',
        (style.opacity ?? 1) * overallOp
      );
      properties.push({
        propKind: 'richText',
        sourceKind: 'vector-text',
        label: 'Cor do Trecho',
        rgba: tNorm.rgba,
      });
    }
    if (style.backgroundColor) {
      const bgNorm = normalizeSvgColorAndOpacity(style.backgroundColor, overallOp);
      properties.push({
        propKind: 'richTextBg',
        sourceKind: 'vector-text-bg',
        label: 'Fundo do Trecho',
        rgba: bgNorm.rgba,
      });
    }
    if (style.strokeColor && (style.strokeWidth || 0) > 0) {
      const stNorm = normalizeSvgColorAndOpacity(style.strokeColor, overallOp);
      properties.push({
        propKind: 'stroke',
        sourceKind: 'vector-text-stroke',
        label: 'Contorno do Texto',
        rgba: stNorm.rgba,
      });
    }
  } else if (obj.fill) {
    const resolvedFillColor = doc
      ? resolveColorWithVars(doc, obj.fill.color || '#8B5CF6', obj.bindings?.fillColorVarId)
      : obj.fill.color || '#8B5CF6';

    if (obj.fill.type === 'solid') {
      const fNorm = normalizeSvgColorAndOpacity(resolvedFillColor, (obj.fill.opacity ?? 1) * overallOp);
      properties.push({
        propKind: 'fill',
        sourceKind: 'vector-fill',
        label: 'Preenchimento',
        rgba: fNorm.rgba,
      });
    } else if (obj.fill.type === 'linear' || obj.fill.type === 'radial') {
      const gRgba = sampleGradientAtLocalPoint(obj.fill, localPt, w, h);
      properties.push({
        propKind: 'fill',
        sourceKind: 'vector-gradient',
        label: obj.fill.type === 'radial' ? 'Gradiente Radial' : 'Gradiente Linear',
        rgba: { ...gRgba, a: clampAlpha(gRgba.a * (obj.fill.opacity ?? 1) * overallOp) },
      });
    } else if (obj.fill.type === 'deformable') {
      const adgsRgba = sampleAdgsColorAtLocalPoint(obj, localPt, obj.fill.adgs);
      if (adgsRgba) {
        properties.push({
          propKind: 'fill',
          sourceKind: 'vector-adgs',
          label: obj.fill.adgs?.blockAverage ? 'Gradiente Deformável (Blocos)' : 'Gradiente Deformável',
          rgba: {
            r: adgsRgba.r,
            g: adgsRgba.g,
            b: adgsRgba.b,
            a: clampAlpha((adgsRgba.a ?? 1) * (obj.fill.opacity ?? 1) * overallOp),
          },
        });
      } else {
        const fallbackStops = obj.fill.adgs?.stops || obj.fill.gradientStops || [];
        const fallbackCol = fallbackStops[0]?.color || obj.fill.color || '#8B5CF6';
        const fNorm = normalizeSvgColorAndOpacity(fallbackCol, (fallbackStops[0]?.opacity ?? 1) * (obj.fill.opacity ?? 1) * overallOp);
        properties.push({
          propKind: 'fill',
          sourceKind: 'vector-adgs',
          label: 'Gradiente Deformável',
          rgba: fNorm.rgba,
        });
      }
    } else if (obj.fill.type === 'pattern') {
      const complexPat = obj.fill.patternId ? (doc?.patterns?.[obj.fill.patternId] || obj.fill.patternSnapshot) : null;
      if (complexPat) {
        const patCols = getPatternColors(complexPat);
        patCols.forEach((col, i) => {
          const pNorm = normalizeSvgColorAndOpacity(col, (obj.fill.opacity ?? 1) * (obj.fill.patternInstance?.opacity ?? 1) * overallOp);
          properties.push({
            propKind: i === 0 ? 'patternColor' : 'patternBg',
            sourceKind: 'vector-pattern-complex',
            label: `Pattern (${complexPat.name || 'Padrão'} #${i + 1})`,
            rgba: pNorm.rgba,
          });
        });
      }
      if (!complexPat || properties.length === 0) {
        const pFg = normalizeSvgColorAndOpacity(obj.fill.patternColor || '#A78BFA', (obj.fill.opacity ?? 1) * overallOp);
        const pBg = normalizeSvgColorAndOpacity(obj.fill.patternBg || '#18181B', (obj.fill.opacity ?? 1) * overallOp);
        const hitWhich = samplePatternAtLocalPoint(obj.fill, localPt);
        const fgProp = {
          propKind: 'patternColor',
          sourceKind: 'vector-pattern',
          label: 'Padrão (Cor)',
          rgba: pFg.rgba,
        };
        const bgProp = {
          propKind: 'patternBg',
          sourceKind: 'vector-pattern-bg',
          label: 'Padrão (Fundo)',
          rgba: pBg.rgba,
        };
        if (hitWhich === 'patternBg') properties.push(bgProp, fgProp);
        else properties.push(fgProp, bgProp);
      }
    }
  }

  if (obj.stroke && (obj.stroke.width || 0) > 0) {
    const resolvedStrokeColor = doc
      ? resolveColorWithVars(doc, obj.stroke.color || '#FFFFFF', obj.bindings?.strokeColorVarId)
      : obj.stroke.color || '#FFFFFF';
    const sNorm = normalizeSvgColorAndOpacity(resolvedStrokeColor, (obj.stroke.opacity ?? 1) * overallOp);
    properties.push({
      propKind: 'stroke',
      sourceKind: 'vector-stroke',
      label: 'Contorno',
      rgba: sNorm.rgba,
    });
  }

  if (properties.length === 0) return null;

  const fillProp = properties.find((p) => p.propKind === 'fill' || p.propKind === 'richText' || p.propKind === 'patternColor' || p.propKind === 'patternBg') || properties[0];
  const strokeProp = properties.find((p) => p.propKind === 'stroke') || null;
  const richBgProp = properties.find((p) => p.propKind === 'richTextBg') || null;

  let primaryProp = fillProp;
  if (hitTargetHint === 'richTextBg' && richBgProp) {
    primaryProp = richBgProp;
  } else if ((hitTargetHint === 'stroke' || (hitGeo?.onStroke && !hitGeo?.onFill)) && strokeProp) {
    primaryProp = strokeProp;
  }

  return {
    obj,
    properties,
    fillProp,
    strokeProp,
    richBgProp,
    primaryProp,
    hitGeo,
  };
}

/**
 * Inspects the topmost vector object under (clientX, clientY) using SVG DOM hit testing
 * verified against exact object geometry (rejecting transparent hit-slop strokes)
 * with geometric z-order fallback.
 */
export function inspectVectorObjectAtClientPoint(doc, clientX, clientY, worldPt, getEffectiveObj = null) {
  if (!doc) return null;
  let hitObj = null;
  let hitGeo = null;
  let hitTargetHint = null;

  if (typeof document !== 'undefined' && typeof document.elementsFromPoint === 'function') {
    const els = document.elementsFromPoint(clientX, clientY);
    for (const node of els) {
      if (!node || typeof node.closest !== 'function') continue;
      if (
        node.closest('.eyedropper-loupe') ||
        node.closest('.eyedropper-studio-bar') ||
        node.closest('.canvas-fab-dock') ||
        node.closest('.floating-pill') ||
        node.closest('.node-ctx-bar') ||
        node.closest('.sel-dial-dock') ||
        node.closest('.props-floating-panel') ||
        node.closest('.oc-floating-panel') ||
        node.closest('.pf-floating-panel')
      ) {
        continue;
      }
      const objWrap = node.closest('[data-obj-id]');
      if (objWrap && !objWrap.hasAttribute('data-mask-for')) {
        const oid = objWrap.getAttribute('data-obj-id');
        const candidate = getEffectiveObj ? getEffectiveObj(oid, doc) : doc.objects?.[oid];
        if (candidate && isObjectEffectivelyVisible(candidate, doc) && candidate.kind !== 'group') {
          if (!isPointInsideClipAncestors(candidate, worldPt, doc)) continue;
          const geo = hitTestObjectGeometry(candidate, worldPt, doc);
          // Reject svgObjectNode's invisible 8px hit-slop stroke when point is outside real geometry
          if (!geo.hit && (candidate.kind === 'shape' || candidate.kind === 'path')) {
            continue;
          }
          hitObj = candidate;
          hitGeo = geo;

          if (node.hasAttribute?.('data-rich-bg')) {
            hitTargetHint = 'richTextBg';
          } else {
            const tag = node.tagName?.toLowerCase();
            if (tag === 'tspan' || tag === 'text' || tag === 'textpath') {
              hitTargetHint = 'richText';
            } else {
              const fillAttr = node.getAttribute?.('fill');
              const strokeAttr = node.getAttribute?.('stroke');
              if (
                geo.onStroke &&
                (!geo.onFill || ((candidate.stroke?.width || 0) >= 2 && geo.edgeDist <= (candidate.stroke?.width || 0) / 2))
              ) {
                hitTargetHint = 'stroke';
              } else if ((fillAttr === 'none' || fillAttr === 'transparent') && strokeAttr && strokeAttr !== 'none') {
                hitTargetHint = 'stroke';
              }
            }
          }
          break;
        }
      }
    }
  }

  if (!hitObj) {
    const topHit = findTopObjectAtWorldPoint(doc, worldPt, { returnGeo: true, getEffectiveObj });
    if (topHit) {
      hitObj = topHit.obj;
      hitGeo = topHit.geo;
      if (hitGeo?.onStroke && (!hitGeo.onFill || hitGeo.edgeDist <= (hitObj.stroke?.width || 0) / 2)) {
        hitTargetHint = 'stroke';
      }
    }
  }
  if (!hitObj) return null;

  return inspectVectorObjectProperties(hitObj, worldPt, { doc, hitGeo, hitTargetHint });
}

export function findTopObjectAtWorldPoint(doc, worldPt, options = {}) {
  if (!doc || !worldPt) return null;
  const { returnGeo = false, getEffectiveObj = null } = options;
  const hitArt = findArtboardContainingPoint(doc, worldPt);
  const targetArtId = hitArt?.id || doc.activeArtboardId;
  const orderedIds = [];
  const walkLayer = (layer) => {
    if (!layer || layer.visible === false) return;
    (layer.objectIds || []).forEach((oid) => {
      const obj = doc.objects[oid];
      if (!obj || obj.visible === false) return;
      if (obj.kind === 'group') {
        const pushNonMaskLeaves = (grpId) => {
          const grp = doc.objects[grpId];
          if (!grp || grp.visible === false || !Array.isArray(grp.childIds)) return;
          const startIdx = (grp.hasClipMask || grp.hasOpacityMask) && grp.childIds.length > 1 ? 1 : 0;
          for (let ci = startIdx; ci < grp.childIds.length; ci++) {
            const cid = grp.childIds[ci];
            const child = doc.objects[cid];
            if (!child || child.visible === false) continue;
            if (child.kind === 'group') pushNonMaskLeaves(cid);
            else if (isObjectEffectivelyVisible(child, doc)) orderedIds.push(cid);
          }
        };
        pushNonMaskLeaves(oid);
      } else {
        orderedIds.push(oid);
      }
    });
    (layer.childLayerIds || []).forEach((cid) => {
      const sub = (doc.layers || []).find((l) => l.id === cid);
      if (sub) walkLayer(sub);
    });
  };
  (doc.layers || []).filter((l) => !l.parentLayerId).forEach(walkLayer);

  for (let i = orderedIds.length - 1; i >= 0; i--) {
    const oid = orderedIds[i];
    const obj = getEffectiveObj ? getEffectiveObj(oid, doc) : doc.objects[oid];
    if (!obj || !isObjectEffectivelyVisible(obj, doc)) continue;
    if (obj.artboardId && targetArtId && obj.artboardId !== targetArtId) continue;

    // Exact world-space AABB broadphase (handles nested groups, rotation, skew, flip)
    const strokePad = Math.max(4, (obj.stroke?.width || 0) / 2);
    const wb = computeObjectWorldAabb(obj, doc, 0, 0, strokePad);
    if (
      worldPt.x < wb.minX ||
      worldPt.x > wb.maxX ||
      worldPt.y < wb.minY ||
      worldPt.y > wb.maxY
    ) {
      continue;
    }

    if (!isPointInsideClipAncestors(obj, worldPt, doc)) continue;

    const geo = hitTestObjectGeometry(obj, worldPt, doc);
    if (geo.hit) {
      return returnGeo ? { obj, geo } : obj;
    }
  }
  return null;
}

function findArtboardContainingPoint(doc, worldPt) {
  if (!doc?.artboards?.length || !worldPt) return null;
  return (
    doc.artboards.find(
      (a) =>
        worldPt.x >= a.x &&
        worldPt.x <= a.x + a.width &&
        worldPt.y >= a.y &&
        worldPt.y <= a.y + a.height
    ) || null
  );
}

const imageBitmapCache = new Map();

function ensureImageDecoded(src, onReady = null) {
  if (!src || typeof document === 'undefined' || typeof Image === 'undefined') return null;
  const existing = imageBitmapCache.get(src);
  if (existing) {
    if (existing.loading && onReady && !existing.callbacks.includes(onReady)) {
      existing.callbacks.push(onReady);
    }
    return existing;
  }
  const entry = {
    src,
    loading: true,
    failed: false,
    width: 0,
    height: 0,
    canvas: null,
    imageData: null,
    callbacks: onReady ? [onReady] : [],
  };
  imageBitmapCache.set(src, entry);

  try {
    const img = new Image();
    if (!src.startsWith('data:')) {
      img.crossOrigin = 'anonymous';
    }
    img.onload = () => {
      try {
        const natW = Math.max(1, img.naturalWidth || img.width || 1);
        const natH = Math.max(1, img.naturalHeight || img.height || 1);
        const maxSide = Math.max(natW, natH);
        const scale = maxSide > 2048 ? 2048 / maxSide : 1;
        const cw = Math.max(1, Math.round(natW * scale));
        const ch = Math.max(1, Math.round(natH * scale));
        const c = document.createElement('canvas');
        c.width = cw;
        c.height = ch;
        const ctx = c.getContext('2d', { willReadFrequently: true });
        if (ctx) {
          ctx.drawImage(img, 0, 0, cw, ch);
          entry.canvas = c;
          entry.width = cw;
          entry.height = ch;
          entry.imageData = ctx.getImageData(0, 0, cw, ch);
        } else {
          entry.failed = true;
        }
      } catch {
        entry.failed = true;
      } finally {
        entry.loading = false;
        const cbs = entry.callbacks.splice(0, entry.callbacks.length);
        cbs.forEach((cb) => {
          try { cb(entry); } catch {}
        });
      }
    };
    img.onerror = () => {
      entry.loading = false;
      entry.failed = true;
      entry.callbacks.length = 0;
    };
    img.src = src;
  } catch {
    entry.loading = false;
    entry.failed = true;
  }
  return entry;
}

export function sampleImageObjectPixel(obj, localPt, options = {}) {
  const src = obj?.src || obj?.image?.src;
  if (!src || !localPt) return null;
  const entry = ensureImageDecoded(src, options?.onReady || null);
  if (!entry?.imageData) return null;
  const w = Math.max(1, obj.transform?.width || 1);
  const h = Math.max(1, obj.transform?.height || 1);
  const crop = obj.crop || { x: 0, y: 0, width: 1, height: 1 };
  const cx = (crop.x || 0) * w;
  const cy = (crop.y || 0) * h;
  const cw = Math.max(1e-6, (crop.width ?? 1) * w);
  const ch = Math.max(1e-6, (crop.height ?? 1) * h);
  // Map localPt inside cropped frame back to full source UV
  const u = Math.max(0, Math.min(0.999999, (crop.x || 0) + ((localPt.x - cx) / cw) * (crop.width ?? 1)));
  const v = Math.max(0, Math.min(0.999999, (crop.y || 0) + ((localPt.y - cy) / ch) * (crop.height ?? 1)));
  const ix = Math.max(0, Math.min(entry.width - 1, Math.floor(u * entry.width)));
  const iy = Math.max(0, Math.min(entry.height - 1, Math.floor(v * entry.height)));
  const idx = (iy * entry.width + ix) * 4;
  const d = entry.imageData.data;
  const objOp = clampAlpha(obj.opacity ?? 1);
  return {
    r: d[idx],
    g: d[idx + 1],
    b: d[idx + 2],
    a: clampAlpha((d[idx + 3] / 255) * objOp),
  };
}

function collectOrderedActiveObjects(doc, getEffectiveObj = null, targetArtId = null) {
  const ordered = [];
  const artId = targetArtId || doc.activeArtboardId;
  const walkLayer = (layer) => {
    if (!layer || layer.visible === false) return;
    (layer.objectIds || []).forEach((oid) => {
      const obj = doc.objects?.[oid];
      if (!obj || obj.visible === false) return;
      if (obj.kind === 'group') {
        const pushNonMaskLeaves = (grpId) => {
          const grp = doc.objects?.[grpId];
          if (!grp || grp.visible === false || !Array.isArray(grp.childIds)) return;
          const startIdx = (grp.hasClipMask || grp.hasOpacityMask) && grp.childIds.length > 1 ? 1 : 0;
          for (let ci = startIdx; ci < grp.childIds.length; ci++) {
            const cid = grp.childIds[ci];
            const rawChild = doc.objects?.[cid];
            if (!rawChild || rawChild.visible === false) continue;
            if (rawChild.kind === 'group') {
              pushNonMaskLeaves(cid);
            } else {
              const d = getEffectiveObj ? getEffectiveObj(cid, doc) : rawChild;
              if (d && isObjectEffectivelyVisible(d, doc) && (!artId || !d.artboardId || d.artboardId === artId)) {
                ordered.push(d);
              }
            }
          }
        };
        pushNonMaskLeaves(oid);
      } else {
        const eff = getEffectiveObj ? getEffectiveObj(oid, doc) : obj;
        if (eff && isObjectEffectivelyVisible(eff, doc) && (!artId || !eff.artboardId || eff.artboardId === artId)) {
          ordered.push(eff);
        }
      }
    });
    (layer.childLayerIds || []).forEach((cid) => {
      const sub = (doc.layers || []).find((l) => l.id === cid);
      if (sub) walkLayer(sub);
    });
  };
  (doc.layers || []).filter((l) => !l.parentLayerId).forEach(walkLayer);
  return ordered;
}

/**
 * Pure vector/artboard fallback sampler with bottom-to-top alpha compositing
 * when SVG raster cache is still loading or running in headless Node.
 */
export function sampleWorldFallback(doc, worldPt, options = {}) {
  if (!doc || !worldPt) return { r: 30, g: 32, b: 40, a: 1, sourceLabel: 'Canvas' };
  const { preserveAlpha = false, getEffectiveObj = null, onReady = null } = options;
  const art = findArtboardContainingPoint(doc, worldPt);

  const baseBg = art
    ? parseColorString(art.background || '#FFFFFF', 1)
    : { ok: true, r: 30, g: 32, b: 40, a: 1 };

  const artBgRgba = baseBg.ok ? { r: baseBg.r, g: baseBg.g, b: baseBg.b, a: baseBg.a } : { r: 255, g: 255, b: 255, a: 1 };
  let acc = preserveAlpha ? { r: 0, g: 0, b: 0, a: 0 } : { ...artBgRgba };
  let hitCount = 0;
  let topLabel = art ? (art.name || 'Prancheta') : 'Canvas';

  const ordered = collectOrderedActiveObjects(doc, getEffectiveObj, art?.id || doc.activeArtboardId);
  for (const obj of ordered) {
    const strokePad = Math.max(4, (obj.stroke?.width || 0) / 2);
    const wb = computeObjectWorldAabb(obj, doc, 0, 0, strokePad);
    if (
      worldPt.x < wb.minX ||
      worldPt.x > wb.maxX ||
      worldPt.y < wb.minY ||
      worldPt.y > wb.maxY
    ) {
      continue;
    }
    if (!isPointInsideClipAncestors(obj, worldPt, doc)) continue;
    const geo = hitTestObjectGeometry(obj, worldPt, doc);
    if (!geo.hit) continue;
    const props = inspectVectorObjectProperties(obj, worldPt, { doc, hitGeo: geo, onReady });
    if (props?.primaryProp?.rgba) {
      acc = acc.a <= 0.001 && preserveAlpha
        ? { ...props.primaryProp.rgba }
        : blendRgbaOver(props.primaryProp.rgba, acc);
      hitCount++;
      topLabel = `${obj.name || 'Objeto'} (${hitCount > 1 ? 'composto' : 'vetorial'})`;
    }
  }

  if (hitCount === 0) {
    return { ...artBgRgba, sourceLabel: art ? (art.name || 'Prancheta') : 'Canvas' };
  }
  return { ...acc, sourceLabel: topLabel };
}

/**
 * Manages cached offscreen Canvas 2D composite rasterization per (doc reference, artboardId)
 * with zoom-aware high-DPI scaling, pixel-cell floor indexing, and async ready callbacks.
 */
/**
 * Normalizes average-mode kernel size to an odd integer >= 1 so sampling math,
 * canvas footprint box, and loupe reticle always match pixel-for-pixel.
 */
export function normalizeSampleKernel(sampleSize = 5) {
  const raw = Math.max(1, Math.round(Number(sampleSize) || 5));
  return raw % 2 === 0 ? Math.max(1, raw - 1) : raw;
}

function readRgbaFromBuffer(data, width, height, px, py) {
  if (!data || px < 0 || py < 0 || px >= width || py >= height) return null;
  const idx = (py * width + px) * 4;
  return {
    r: data[idx],
    g: data[idx + 1],
    b: data[idx + 2],
    a: clampAlpha(data[idx + 3] / 255),
  };
}

function formatSampleHex(rgba) {
  return formatHex(rgba, {
    includeHash: true,
    includeAlpha: (rgba?.a ?? 1) < 0.999,
  });
}

/**
 * Pure pixel-buffer point sampler used by createCompositeSampler and tests.
 * Returns null if worldPt lies outside the raster dimensions.
 */
export function sampleRasterPoint(
  imageData,
  {
    width,
    height,
    artX = 0,
    artY = 0,
    scaleX = 1,
    scaleY = 1,
    artBgRgba = { r: 255, g: 255, b: 255, a: 1 },
    artName = 'Prancheta',
    worldPt,
    mode = 'visible',
    sampleSize = 5,
    preserveAlpha = false,
  } = {}
) {
  const data = imageData?.data || imageData;
  if (!data || !worldPt || !width || !height) return null;
  const sx = scaleX || 1;
  const sy = scaleY || 1;
  const cellWorldSize = 1 / sx;
  const cellWorldSizeY = 1 / sy;
  const cx = Math.floor((worldPt.x - artX) * sx);
  const cy = Math.floor((worldPt.y - artY) * sy);
  if (cx < 0 || cy < 0 || cx >= width || cy >= height) return null;

  const centerWorld = {
    x: artX + (cx + 0.5) * cellWorldSize,
    y: artY + (cy + 0.5) * cellWorldSizeY,
  };

  if (mode === 'average') {
    const n = normalizeSampleKernel(sampleSize);
    const half = Math.floor(n / 2);
    let sumR = 0, sumG = 0, sumB = 0, sumA = 0, count = 0;
    for (let dy = -half; dy <= half; dy++) {
      for (let dx = -half; dx <= half; dx++) {
        const p = readRgbaFromBuffer(data, width, height, cx + dx, cy + dy);
        if (p) {
          const comp = p.a <= 0.001
            ? artBgRgba
            : preserveAlpha
            ? p
            : blendRgbaOver(p, artBgRgba);
          sumR += comp.r;
          sumG += comp.g;
          sumB += comp.b;
          sumA += comp.a;
          count++;
        }
      }
    }
    if (count > 0) {
      const rgba = {
        r: clampByte(sumR / count),
        g: clampByte(sumG / count),
        b: clampByte(sumB / count),
        a: clampAlpha(sumA / count),
      };
      return {
        rgba,
        hex: formatSampleHex(rgba),
        mode,
        sampleSize: n,
        cellWorldSize,
        cellWorldSizeY,
        scale: sx,
        centerWorld,
        pixelCoords: { x: cx, y: cy },
        sourceLabel: `Média ${n}×${n}`,
      };
    }
  }

  const px = readRgbaFromBuffer(data, width, height, cx, cy);
  if (!px) return null;

  let finalRgba = px;
  let label = mode === 'visible' ? 'Cor visível' : 'Pixel 1×1';
  if (px.a <= 0.001) {
    finalRgba = { ...artBgRgba };
    label = artName || 'Prancheta';
  } else if (!preserveAlpha && mode === 'visible') {
    finalRgba = blendRgbaOver(px, artBgRgba);
  }
  return {
    rgba: finalRgba,
    hex: formatSampleHex(finalRgba),
    mode,
    sampleSize: 1,
    cellWorldSize,
    cellWorldSizeY,
    scale: sx,
    centerWorld,
    pixelCoords: { x: cx, y: cy },
    sourceLabel: label,
  };
}

/**
 * Pure pixel-buffer area sampler that composites transparent SVG raster pixels
 * over the artboard background before averaging and palette extraction.
 */
export function sampleRasterArea(
  imageData,
  {
    width,
    height,
    artX = 0,
    artY = 0,
    scaleX = 1,
    scaleY = 1,
    artBgRgba = { r: 255, g: 255, b: 255, a: 1 },
    worldRect,
    maxColors = 6,
    threshold = 38,
  } = {}
) {
  const data = imageData?.data || imageData;
  if (!data || !worldRect || !width || !height) return null;
  const sx = scaleX || 1;
  const sy = scaleY || 1;
  const minX = Math.min(worldRect.x1, worldRect.x2);
  const maxX = Math.max(worldRect.x1, worldRect.x2);
  const minY = Math.min(worldRect.y1, worldRect.y2);
  const maxY = Math.max(worldRect.y1, worldRect.y2);

  const rawX0 = Math.floor((minX - artX) * sx);
  const rawY0 = Math.floor((minY - artY) * sy);
  const rawX1 = Math.floor((maxX - artX) * sx);
  const rawY1 = Math.floor((maxY - artY) * sy);
  if (rawX1 < 0 || rawY1 < 0 || rawX0 >= width || rawY0 >= height) return null;

  const xStart = Math.max(0, rawX0);
  const yStart = Math.max(0, rawY0);
  const xEnd = Math.min(width - 1, rawX1);
  const yEnd = Math.min(height - 1, rawY1);
  if (xEnd < xStart || yEnd < yStart) return null;

  const spanW = Math.max(1, xEnd - xStart + 1);
  const spanH = Math.max(1, yEnd - yStart + 1);
  const step = Math.max(1, Math.floor(Math.max(spanW, spanH) / 96));

  let sumR = 0, sumG = 0, sumB = 0, sumA = 0, count = 0;
  const samples = [];
  for (let py = yStart; py <= yEnd; py += step) {
    for (let px = xStart; px <= xEnd; px += step) {
      const p = readRgbaFromBuffer(data, width, height, px, py);
      if (p) {
        const comp = p.a <= 0.001 ? artBgRgba : blendRgbaOver(p, artBgRgba);
        sumR += comp.r;
        sumG += comp.g;
        sumB += comp.b;
        sumA += comp.a;
        count++;
        samples.push(comp);
      }
    }
  }

  if (count === 0) return null;

  const rgba = {
    r: clampByte(sumR / count),
    g: clampByte(sumG / count),
    b: clampByte(sumB / count),
    a: clampAlpha(sumA / count),
  };
  const mid = { x: (minX + maxX) / 2, y: (minY + maxY) / 2 };
  return {
    rgba,
    hex: formatSampleHex(rgba),
    palette: quantizeAndExtractPalette(samples, { maxColors, threshold }),
    pixelCount: count,
    worldPt: mid,
    centerWorld: mid,
    sourceLabel: `Área (${Math.round(spanW / sx)}×${Math.round(spanH / sy)}px)`,
  };
}

export function createCompositeSampler() {
  const cache = new Map(); // artboardId -> { docRef, updatedAt, scale, width, height, artX, artY, canvas, ctx, imageData, loading, callbacks }

  function invalidate() {
    cache.clear();
  }

  function ensureArtboardRaster(doc, art, options = {}) {
    if (!doc || !art || typeof document === 'undefined' || typeof Blob === 'undefined' || typeof Image === 'undefined') {
      return null;
    }
    const { zoom = 1, onReady = null } = options;
    const maxDim = Math.max(art.width || 1, art.height || 1);
    const dpr = typeof window !== 'undefined' ? Math.min(2, window.devicePixelRatio || 1) : 1;
    const desiredScale = Math.max(1, Math.min(4, Math.max(dpr, Number(zoom) || 1)));
    const scale = maxDim * desiredScale > 4096 ? 4096 / maxDim : desiredScale;

    const existing = cache.get(art.id);
    if (existing && existing.docRef === doc && existing.updatedAt === doc.updatedAt) {
      if (existing.loading) {
        if (onReady && !existing.callbacks.includes(onReady)) existing.callbacks.push(onReady);
        return existing;
      }
      if (scale <= existing.scale * 1.25 || existing.width >= 4095 || existing.height >= 4095) {
        return existing;
      }
    }

    const width = Math.max(1, Math.round(art.width * scale));
    const height = Math.max(1, Math.round(art.height * scale));
    const exactScaleX = width / Math.max(1, art.width);
    const exactScaleY = height / Math.max(1, art.height);

    const parsedBg = parseColorString(art.background || '#FFFFFF', 1);
    const artBgRgba = parsedBg.ok ? { r: parsedBg.r, g: parsedBg.g, b: parsedBg.b, a: parsedBg.a } : { r: 255, g: 255, b: 255, a: 1 };

    const entry = {
      docRef: doc,
      updatedAt: doc.updatedAt,
      scale,
      scaleX: exactScaleX,
      scaleY: exactScaleY,
      width,
      height,
      artX: art.x,
      artY: art.y,
      artBgRgba,
      canvas: existing?.canvas || document.createElement('canvas'),
      ctx: null,
      // Never reuse stale pixel buffer from a different document revision
      imageData: null,
      imageDataDocRef: null,
      imageDataUpdatedAt: null,
      imageDataScaleX: exactScaleX,
      imageDataScaleY: exactScaleY,
      imageDataWidth: width,
      imageDataHeight: height,
      loading: true,
      callbacks: onReady ? [onReady] : [],
    };
    cache.set(art.id, entry);

    try {
      const svgString = exportArtboardToSvg(doc, art, { transparent: true, preview: true });
      const blob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const img = new Image();
      img.onload = () => {
        try {
          const cur = cache.get(art.id);
          if (!cur || cur.docRef !== doc || cur.updatedAt !== doc.updatedAt) return;
          cur.canvas.width = width;
          cur.canvas.height = height;
          const ctx = cur.canvas.getContext('2d', { willReadFrequently: true });
          if (ctx) {
            ctx.clearRect(0, 0, width, height);
            ctx.drawImage(img, 0, 0, width, height);
            cur.ctx = ctx;
            cur.imageData = ctx.getImageData(0, 0, width, height);
            cur.imageDataDocRef = doc;
            cur.imageDataUpdatedAt = doc.updatedAt;
            cur.imageDataScaleX = exactScaleX;
            cur.imageDataScaleY = exactScaleY;
            cur.imageDataWidth = width;
            cur.imageDataHeight = height;
          }
          cur.loading = false;
          const cbs = cur.callbacks.splice(0, cur.callbacks.length);
          cbs.forEach((cb) => {
            try { cb(cur); } catch {}
          });
        } finally {
          URL.revokeObjectURL(url);
        }
      };
      img.onerror = () => {
        entry.loading = false;
        entry.callbacks.length = 0;
        URL.revokeObjectURL(url);
      };
      img.src = url;
    } catch {
      entry.loading = false;
      entry.callbacks.length = 0;
    }

    return entry;
  }

  function findArtboardForPoint(doc, worldPt) {
    return (
      findArtboardContainingPoint(doc, worldPt) ||
      (doc?.artboards || []).find((a) => a.id === doc.activeArtboardId) ||
      doc?.artboards?.[0] ||
      null
    );
  }

  function hasFreshRaster(entry, doc) {
    return Boolean(
      entry?.imageData &&
      entry.imageDataDocRef === doc &&
      entry.imageDataUpdatedAt === doc.updatedAt
    );
  }

  function readPixelFromEntry(entry, px, py) {
    if (!entry?.imageData) return null;
    const w = entry.imageDataWidth || entry.width;
    const h = entry.imageDataHeight || entry.height;
    if (px < 0 || py < 0 || px >= w || py >= h) return null;
    const idx = (py * w + px) * 4;
    const data = entry.imageData.data;
    return {
      r: data[idx],
      g: data[idx + 1],
      b: data[idx + 2],
      a: clampAlpha(data[idx + 3] / 255),
    };
  }

  function worldToPixelIndex(entry, worldPt) {
    const sx = entry.imageDataScaleX || entry.scaleX || entry.scale || 1;
    const sy = entry.imageDataScaleY || entry.scaleY || entry.scale || 1;
    const px = Math.floor((worldPt.x - entry.artX) * sx);
    const py = Math.floor((worldPt.y - entry.artY) * sy);
    return { px, py, scale: sx, scaleX: sx, scaleY: sy, cellWorldSize: 1 / sx, cellWorldSizeY: 1 / sy };
  }

  function sampleCanvasPoint(doc, worldPt, { mode = 'visible', sampleSize = 5, zoom = 1, preserveAlpha = false, onReady = null } = {}) {
    const containingArt = findArtboardContainingPoint(doc, worldPt);
    const entry = containingArt ? ensureArtboardRaster(doc, containingArt, { zoom, onReady }) : null;
    if (!containingArt || !hasFreshRaster(entry, doc)) {
      const fb = sampleWorldFallback(doc, worldPt, { preserveAlpha, onReady });
      const fallbackCell = Math.max(0.25, 1 / Math.max(0.25, Number(zoom) || 1));
      const rgba = { r: fb.r, g: fb.g, b: fb.b, a: fb.a };
      return {
        rgba,
        hex: formatSampleHex(rgba),
        mode,
        sampleSize: mode === 'average' ? normalizeSampleKernel(sampleSize) : 1,
        cellWorldSize: fallbackCell,
        centerWorld: worldPt,
        sourceLabel: fb.sourceLabel,
      };
    }

    const sampled = sampleRasterPoint(entry.imageData, {
      width: entry.imageDataWidth || entry.width,
      height: entry.imageDataHeight || entry.height,
      artX: entry.artX,
      artY: entry.artY,
      scaleX: entry.imageDataScaleX || entry.scaleX || entry.scale || 1,
      scaleY: entry.imageDataScaleY || entry.scaleY || entry.scale || 1,
      artBgRgba: entry.artBgRgba || { r: 255, g: 255, b: 255, a: 1 },
      artName: containingArt.name || 'Prancheta',
      worldPt,
      mode,
      sampleSize,
      preserveAlpha,
    });
    if (sampled) return sampled;

    const fb = sampleWorldFallback(doc, worldPt, { preserveAlpha, onReady });
    const fallbackCell = Math.max(0.25, 1 / Math.max(0.25, Number(zoom) || 1));
    const rgba = { r: fb.r, g: fb.g, b: fb.b, a: fb.a };
    return {
      rgba,
      hex: formatSampleHex(rgba),
      mode,
      sampleSize: 1,
      cellWorldSize: fallbackCell,
      centerWorld: worldPt,
      sourceLabel: fb.sourceLabel,
    };
  }

  function sampleCanvasArea(doc, worldRect, { maxColors = 6, threshold = 38, zoom = 1 } = {}) {
    const mid = {
      x: (worldRect.x1 + worldRect.x2) / 2,
      y: (worldRect.y1 + worldRect.y2) / 2,
    };
    const art = findArtboardForPoint(doc, mid);
    const entry = art ? ensureArtboardRaster(doc, art, { zoom }) : null;
    if (!hasFreshRaster(entry, doc)) {
      const fb = sampleWorldFallback(doc, mid);
      const rgba = { r: fb.r, g: fb.g, b: fb.b, a: fb.a };
      return {
        rgba,
        hex: formatSampleHex(rgba),
        palette: quantizeAndExtractPalette([rgba], { maxColors, threshold }),
        pixelCount: 1,
        worldPt: mid,
        centerWorld: mid,
        sourceLabel: 'Área selecionada',
      };
    }

    const area = sampleRasterArea(entry.imageData, {
      width: entry.imageDataWidth || entry.width,
      height: entry.imageDataHeight || entry.height,
      artX: entry.artX,
      artY: entry.artY,
      scaleX: entry.imageDataScaleX || entry.scaleX || entry.scale || 1,
      scaleY: entry.imageDataScaleY || entry.scaleY || entry.scale || 1,
      artBgRgba: entry.artBgRgba || { r: 255, g: 255, b: 255, a: 1 },
      worldRect,
      maxColors,
      threshold,
    });
    if (area) return area;

    return sampleCanvasPoint(doc, mid, { zoom });
  }

  function readPixelGrid(doc, worldPt, radiusPx = 12, options = {}) {
    const { zoom = 1, onReady = null } = options;
    const size = radiusPx * 2 + 1;
    const art = findArtboardContainingPoint(doc, worldPt);
    const entry = art ? ensureArtboardRaster(doc, art, { zoom, onReady }) : null;
    const fresh = hasFreshRaster(entry, doc);
    const fallbackCell = Math.max(0.25, 1 / Math.max(0.25, Number(zoom) || 1));
    const sx = fresh ? (entry.imageDataScaleX || entry.scaleX || entry.scale || 1) : (1 / fallbackCell);
    const sy = fresh ? (entry.imageDataScaleY || entry.scaleY || entry.scale || 1) : (1 / fallbackCell);
    const cellWorldSize = 1 / sx;
    const cellWorldSizeY = 1 / sy;
    const cx = fresh ? Math.floor((worldPt.x - entry.artX) * sx) : 0;
    const cy = fresh ? Math.floor((worldPt.y - entry.artY) * sy) : 0;
    const centerWorld = fresh
      ? { x: entry.artX + (cx + 0.5) * cellWorldSize, y: entry.artY + (cy + 0.5) * cellWorldSizeY }
      : { x: worldPt.x, y: worldPt.y };

    const grid = [];
    for (let dy = -radiusPx; dy <= radiusPx; dy++) {
      const row = [];
      for (let dx = -radiusPx; dx <= radiusPx; dx++) {
        const px = fresh ? readPixelFromEntry(entry, cx + dx, cy + dy) : null;
        if (px) {
          row.push(px);
        } else {
          const wx = fresh ? entry.artX + (cx + dx + 0.5) * cellWorldSize : worldPt.x + dx * cellWorldSize;
          const wy = fresh ? entry.artY + (cy + dy + 0.5) * cellWorldSizeY : worldPt.y + dy * cellWorldSizeY;
          row.push(sampleWorldFallback(doc, { x: wx, y: wy }));
        }
      }
      grid.push(row);
    }
    return { size, radiusPx, grid, cellWorldSize, scale: sx, centerWorld, worldPt };
  }

  return {
    invalidate,
    ensureArtboardRaster,
    sampleCanvasPoint,
    sampleCanvasArea,
    readPixelGrid,
  };
}

/**
 * Extracts dominant colors from selected objects, a single object, or active artboard.
 * Handles solid fills, gradients, patterns, strokes, Rich Text runs, effects, and raster image objects.
 */
export async function extractDominantColors(
  doc,
  { scope = 'selection', selectedIds = [], compositeSampler = null, maxColors = 8, threshold = 40 } = {}
) {
  if (!doc) return [];
  const samples = [];

  const pushColor = (colorStr, opacity = 1, weight = 10) => {
    const parsed = parseColorString(colorStr, opacity);
    if (parsed.ok && parsed.a > 0.04) {
      samples.push({ r: parsed.r, g: parsed.g, b: parsed.b, a: parsed.a, weight });
    }
  };

  const sampleObjectColors = async (obj) => {
    if (!obj || obj.visible === false) return;
    const op = clampAlpha(obj.opacity ?? 1);
    if (obj.fill) {
      if (obj.fill.type === 'solid') {
        const fc = resolveColorWithVars(doc, obj.fill.color, obj.bindings?.fillColorVarId);
        pushColor(fc, (obj.fill.opacity ?? 1) * op, 40);
      } else if (obj.fill.type === 'linear' || obj.fill.type === 'radial') {
        const stops = obj.fill.gradientStops || [];
        stops.forEach((st) => pushColor(st.color, (st.opacity ?? 1) * (obj.fill.opacity ?? 1) * op, 22));
        for (let i = 0; i < stops.length - 1; i++) {
          const mid = interpolateStops(stops, ((stops[i].offset ?? 0) + (stops[i + 1].offset ?? 1)) / 2);
          samples.push({ ...mid, weight: 10 });
        }
      } else if (obj.fill.type === 'pattern') {
        const complexPat = obj.fill.patternId ? (doc.patterns?.[obj.fill.patternId] || obj.fill.patternSnapshot) : null;
        if (complexPat) {
          getPatternColors(complexPat).forEach((c) => pushColor(c, (obj.fill.opacity ?? 1) * (obj.fill.patternInstance?.opacity ?? 1) * op, 20));
        } else {
          pushColor(obj.fill.patternColor, (obj.fill.opacity ?? 1) * op, 25);
          pushColor(obj.fill.patternBg, (obj.fill.opacity ?? 1) * op, 20);
        }
      }
    }
    if (obj.stroke && (obj.stroke.width || 0) > 0) {
      const sc = resolveColorWithVars(doc, obj.stroke.color, obj.bindings?.strokeColorVarId);
      pushColor(sc, (obj.stroke.opacity ?? 1) * op, 16);
    }
    (obj.effects || []).forEach((ef) => {
      if (ef.visible !== false && ef.color) {
        pushColor(ef.color, (ef.opacity ?? 0.6) * op, 8);
      }
    });
    if (obj.kind === 'text' && obj.text) {
      normalizeTextConfig(obj.text);
      (obj.text.runs || []).forEach((r) => {
        const lenWeight = Math.max(6, Math.min(40, (r.text || '').length * 2));
        if (r.style?.color) pushColor(r.style.color, (r.style.opacity ?? 1) * op, lenWeight);
        else pushColor(obj.text.color, op, lenWeight);
        if (r.style?.backgroundColor) pushColor(r.style.backgroundColor, op, 14);
      });
      if (obj.text.fillMode === 'gradient') {
        (obj.text.gradientStops || []).forEach((st) => pushColor(st.color, (st.opacity ?? 1) * op, 18));
      }
    }
    const imgSrc = obj.src || obj.image?.src;
    if (obj.kind === 'image' && imgSrc && typeof document !== 'undefined' && typeof Image !== 'undefined') {
      try {
        const imgSamples = await rasterizeImageToSamples(imgSrc);
        imgSamples.forEach((s) => samples.push(s));
      } catch {
        // Ignore CORS or image load failures
      }
    }
  };

  if (scope === 'artboard') {
    const art = doc.artboards.find((a) => a.id === doc.activeArtboardId) || doc.artboards[0];
    if (art) {
      pushColor(art.background || '#FFFFFF', 1, 25);
      if (compositeSampler) {
        const areaRes = compositeSampler.sampleCanvasArea(
          doc,
          { x1: art.x, y1: art.y, x2: art.x + art.width, y2: art.y + art.height },
          { maxColors, threshold }
        );
        if (areaRes?.palette?.length > 1) return areaRes.palette;
      }
      for (const obj of Object.values(doc.objects || {})) {
        if (obj.artboardId === art.id) await sampleObjectColors(obj);
      }
    }
  } else {
    const ids = scope === 'object' ? (selectedIds[0] ? [selectedIds[0]] : []) : selectedIds;
    const allIds = new Set();
    ids.forEach((id) => {
      getCollectDescendants(doc, id).forEach((did) => allIds.add(did));
    });
    for (const id of allIds) {
      await sampleObjectColors(doc.objects?.[id]);
    }
  }

  return quantizeAndExtractPalette(samples, { maxColors, threshold });
}

function rasterizeImageToSamples(src) {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const c = document.createElement('canvas');
        const size = 48;
        c.width = size;
        c.height = size;
        const ctx = c.getContext('2d', { willReadFrequently: true });
        if (!ctx) {
          resolve([]);
          return;
        }
        ctx.drawImage(img, 0, 0, size, size);
        const data = ctx.getImageData(0, 0, size, size).data;
        const out = [];
        for (let i = 0; i < data.length; i += 4) {
          const a = data[i + 3] / 255;
          if (a >= 0.1) {
            out.push({ r: data[i], g: data[i + 1], b: data[i + 2], a, weight: 2 });
          }
        }
        resolve(out);
      } catch {
        resolve([]);
      }
    };
    img.onerror = () => resolve([]);
    img.src = src;
  });
}

/**
 * Ensures loupe grid cell count is always odd so the center pixel sits dead-center.
 */
export function computeOddLoupeCellCount(loupeZoom = 8, maxCells = 25, cssSize = 120) {
  let count = Math.max(5, Math.min(maxCells, Math.round(cssSize / Math.max(4, loupeZoom))));
  if (count % 2 === 0) {
    count = count > 5 ? count - 1 : 5;
  }
  return count;
}

/**
 * Floating precision magnifier loupe controller for desktop & touch devices.
 * Uses DPR-scaled Canvas 2D and strictly odd cell grids for exact center-pixel targeting.
 */
export function createPrecisionLoupeOverlay(hostEl) {
  let lastCssSize = 124;
  const wrap = el('div', { className: 'eyedropper-loupe hidden', 'aria-hidden': 'true' });
  const canvas = el('canvas', {
    width: String(lastCssSize),
    height: String(lastCssSize),
    className: 'eyedropper-loupe-canvas',
  });
  const zoomBadgeEl = el('span', { className: 'eyedropper-loupe-zoom font-mono-num' }, '8×');
  const ringEl = el('div', { className: 'eyedropper-loupe-ring' }, [canvas, zoomBadgeEl]);

  const swatchEl = el('div', { className: 'eyedropper-loupe-swatch' });
  const swatchWrapEl = el('div', { className: 'eyedropper-loupe-swatch-wrap' }, swatchEl);
  const hexEl = el('div', { className: 'eyedropper-loupe-hex font-mono-num' }, '#8B5CF6');
  const coordsEl = el('div', { className: 'eyedropper-loupe-coords font-mono-num' }, '0, 0');
  const metaEl = el('div', { className: 'eyedropper-loupe-meta font-mono-num' }, 'RGB 139, 92, 246');
  const sourceEl = el('div', { className: 'eyedropper-loupe-source' }, 'Cor visível');

  const hud = el('div', { className: 'eyedropper-loupe-hud' }, [
    el('div', { className: 'eyedropper-loupe-hud-top' }, [swatchWrapEl, hexEl]),
    el('div', { className: 'eyedropper-loupe-hud-sub' }, [metaEl, coordsEl]),
    sourceEl,
  ]);
  wrap.append(ringEl, hud);
  hostEl.appendChild(wrap);

  function show({
    clientX,
    clientY,
    worldPt = null,
    isTouch = false,
    isSampling = false,
    loupeZoom = 8,
    captureMode = 'visible',
    sampleSize = 5,
    gridData,
    sample,
  }) {
    const rect = hostEl.getBoundingClientRect();
    const lx = clientX - rect.left;
    const ly = clientY - rect.top;

    // Adapt loupe diameter cleanly to viewport size (desktop, tablet, compact mobile)
    const minDim = Math.max(220, Math.min(rect.width || 360, rect.height || 520));
    const cssSize = Math.round(
      Math.max(88, Math.min(isTouch ? 124 : 136, minDim * (isTouch ? 0.28 : 0.22)))
    );
    lastCssSize = cssSize;
    ringEl.style.width = `${cssSize}px`;
    ringEl.style.height = `${cssSize}px`;
    canvas.style.width = `${cssSize - 10}px`;
    canvas.style.height = `${cssSize - 10}px`;
    const drawSize = Math.max(76, cssSize - 10);

    // Smart non-occluding placement (on touch, float cleanly above finger contact)
    const loupeW = Math.max(132, cssSize + 18);
    const loupeH = cssSize + 72;
    const margin = 8;
    const gap = isTouch ? 44 : 22;

    let posX = isTouch ? lx - loupeW / 2 : lx + gap;
    let posY = isTouch ? ly - loupeH - gap : ly - loupeH / 2;

    if (posX < margin) posX = margin;
    if (posX + loupeW > rect.width - margin) {
      posX = isTouch
        ? Math.max(margin, rect.width - loupeW - margin)
        : Math.max(margin, lx - loupeW - gap);
    }
    if (posY < margin) {
      posY = isTouch
        ? Math.min(Math.max(margin, rect.height - loupeH - margin), ly + gap)
        : margin;
    }
    if (posY + loupeH > rect.height - margin) {
      posY = Math.max(margin, rect.height - loupeH - margin);
    }

    wrap.style.width = `${loupeW}px`;
    wrap.style.transform = `translate3d(${Math.round(posX)}px, ${Math.round(posY)}px, 0)`;
    wrap.dataset.sampling = String(Boolean(isSampling));
    wrap.dataset.touch = String(Boolean(isTouch));
    wrap.classList.remove('hidden');

    zoomBadgeEl.textContent = `${loupeZoom}×`;

    // Render HiDPI-crisp magnified pixel grid with strictly odd cellCount
    const dpr = typeof window !== 'undefined' ? Math.min(3, Math.max(1, window.devicePixelRatio || 1)) : 1;
    const targetPx = Math.round(drawSize * dpr);
    if (canvas.width !== targetPx || canvas.height !== targetPx) {
      canvas.width = targetPx;
      canvas.height = targetPx;
    }

    const ctx = canvas.getContext('2d');
    if (ctx && gridData?.grid?.length) {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const n = gridData.size;
      const cellCount = computeOddLoupeCellCount(loupeZoom, n, drawSize);
      const start = Math.floor((n - cellCount) / 2);
      const cellSize = drawSize / cellCount;

      ctx.clearRect(0, 0, drawSize, drawSize);
      // Checkerboard base for alpha visibility
      const chk = 8;
      for (let y = 0; y < drawSize; y += chk) {
        for (let x = 0; x < drawSize; x += chk) {
          ctx.fillStyle = ((x / chk + y / chk) % 2 === 0) ? '#2b2e3a' : '#1b1d26';
          ctx.fillRect(x, y, chk, chk);
        }
      }

      for (let gy = 0; gy < cellCount; gy++) {
        const y0 = Math.floor(gy * cellSize);
        const y1 = Math.ceil((gy + 1) * cellSize);
        for (let gx = 0; gx < cellCount; gx++) {
          const px = gridData.grid[start + gy]?.[start + gx];
          if (!px) continue;
          const x0 = Math.floor(gx * cellSize);
          const x1 = Math.ceil((gx + 1) * cellSize);
          ctx.fillStyle = `rgba(${px.r}, ${px.g}, ${px.b}, ${px.a ?? 1})`;
          ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
        }
      }

      // Crisp sub-pixel grid lines
      ctx.strokeStyle = 'rgba(255,255,255,0.14)';
      ctx.lineWidth = 0.6;
      for (let i = 1; i < cellCount; i++) {
        const p = Math.round(i * cellSize * dpr) / dpr;
        ctx.beginPath();
        ctx.moveTo(p, 0);
        ctx.lineTo(p, drawSize);
        ctx.moveTo(0, p);
        ctx.lineTo(drawSize, p);
        ctx.stroke();
      }

      // Center sample reticle (1x1 or odd NxN centered strictly on middle cell)
      const kernel = captureMode === 'average'
        ? Math.min(cellCount, normalizeSampleKernel(sampleSize))
        : 1;
      const centerIdx = Math.floor(cellCount / 2);
      const halfK = Math.floor(kernel / 2);
      const rx = (centerIdx - halfK) * cellSize;
      const ry = (centerIdx - halfK) * cellSize;
      const rw = kernel * cellSize;

      // Center crosshairs inside loupe ring leading toward target cell
      const midPx = drawSize / 2;
      ctx.strokeStyle = 'rgba(255,255,255,0.42)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(midPx, 2);
      ctx.lineTo(midPx, Math.max(2, ry - 2));
      ctx.moveTo(midPx, Math.min(drawSize - 2, ry + rw + 2));
      ctx.lineTo(midPx, drawSize - 2);
      ctx.moveTo(2, midPx);
      ctx.lineTo(Math.max(2, rx - 2), midPx);
      ctx.moveTo(Math.min(drawSize - 2, rx + rw + 2), midPx);
      ctx.lineTo(drawSize - 2, midPx);
      ctx.stroke();

      ctx.strokeStyle = 'rgba(0, 0, 0, 0.92)';
      ctx.lineWidth = 2.6;
      ctx.strokeRect(rx, ry, rw, rw);
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 1.4;
      ctx.strokeRect(rx, ry, rw, rw);
    }

    const pt = sample?.worldPt || worldPt;
    if (pt) {
      coordsEl.textContent = `${Math.round(pt.x)}, ${Math.round(pt.y)}`;
    }

    if (sample?.rgba) {
      const { r, g, b, a } = sample.rgba;
      const cssRgba = `rgba(${r}, ${g}, ${b}, ${a ?? 1})`;
      swatchEl.style.background = cssRgba;
      ringEl.style.setProperty('--ed-live-color', cssRgba);
      hexEl.textContent = sample.hex || formatSampleHex(sample.rgba);
      metaEl.textContent = (a ?? 1) < 0.999 ? `${r},${g},${b} · ${Math.round(a * 100)}%` : `${r}, ${g}, ${b}`;
      sourceEl.textContent = sample.sourceLabel || 'Cor visível';
    }
  }

  function hide() {
    wrap.classList.add('hidden');
  }

  function destroy() {
    wrap.remove();
  }

  return { show, hide, destroy };
}
