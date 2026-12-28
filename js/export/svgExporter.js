import { cloneDeep } from '../core/objectManager.js';
import { anchorsToSvgPath, pathObjectToSvgPath, shapeToAnchors } from '../geometry/pathParser.js';
import { buildFontFeatureSettingsCss } from '../typography/fontOutlineEngine.js';
import { buildVariableWidthOutlinePath, hasActiveWidthProfile } from '../geometry/widthProfileEngine.js';
import { evaluateObjectPathEffects, hasActivePathDistortEffects } from '../geometry/pathDistortEffects.js';
import {
  getSvgMarkerDescriptor,
  getTrimmedObjectSvgPath,
  hasActiveStrokeTrim,
  serializeSvgMarkerDef,
} from '../geometry/strokeEndingsEngine.js';
import { getLayerMap } from '../layers/layerEngine.js';
import { buildSvgPatternDefMarkup } from '../pattern/svgPatternRenderer.js';
import { compressSvgToSvgzBlob, patchOriginalSvgXml } from '../import/svgXmlStore.js';
import { serializeFilterDefMarkup } from '../renderer/svgFilterEngine.js';
import { buildArtboardLightingExportSvg } from '../renderer/lightingSvgComposer.js';
import {
  aabbOverlaps,
  buildObjectLocalMatrix,
  computeCumulativeWorldMatrix,
  computeObjectWorldAabb,
  formatSvgMatrix,
  hasActiveLiquidGlass,
  invertAffineMatrix,
  multiplyAffine,
} from '../geometry/liquidGlassEngine.js';
import { buildLiquidGlassExportSvg } from '../renderer/liquidGlassSvgComposer.js';
import { hasActiveWaterDrop } from '../geometry/waterDropEngine.js';
import { buildWaterDropExportSvg } from '../renderer/waterDropSvgComposer.js';
import { buildAdgsSvgPatternMarkup } from '../adgs/adgsRenderer.js';
import { computeLineHighlightRects, layoutTextBox, resolveStyledSegments } from '../typography/textRenderer.js';
import { applyConvertedObjectsToDoc, vectorizeTextObject } from '../typography/textVectorizeEngine.js';
import { resolveDimensionGeometry } from '../geometry/dimensionEngine.js';
import { buildDimensionSvgMarkup } from '../renderer/dimensionRenderer.js';

function escapeXml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function fmtNum(val, precision = 2) {
  const n = Number(val);
  if (!Number.isFinite(n)) return '0';
  const fixed = n.toFixed(precision);
  return precision > 0 ? fixed.replace(/\.?0+$/, '') || '0' : fixed;
}

function convertPxToUnit(px, unit) {
  switch (unit) {
    case 'mm':
      return (px * 25.4) / 96;
    case 'cm':
      return (px * 2.54) / 96;
    case 'pt':
      return (px * 72) / 96;
    case 'pc':
      return px / 16;
    case 'in':
      return px / 96;
    default:
      return px;
  }
}

function rewriteRootIdInSvgMarkup(markup, newId) {
  if (!markup || !newId) return markup || '';
  return String(markup).replace(/^(\s*<\s*[a-zA-Z0-9:_-]+[^>]*?)\s+id\s*=\s*(['"])[^'"]*\2/, `$1 id="${escapeXml(newId)}"`).replace(
    /^(\s*<\s*[a-zA-Z0-9:_-]+)(?=[\s>])(?![^>]*\bid\s*=)/,
    `$1 id="${escapeXml(newId)}"`
  );
}

export function resolveColorWithVars(doc, color, varId) {
  if (!varId) return color;
  const v = (doc.variables || []).find((item) => item.id === varId);
  return v ? v.value : color;
}

export function getStrokeDashArray(stroke) {
  if (!stroke) return undefined;
  if (stroke.dashStyle !== 'solid' && Array.isArray(stroke.dashArray) && stroke.dashArray.length > 0) {
    return stroke.dashArray.join(' ');
  }
  const w = Math.max(1, stroke.width || 0);
  if (stroke.dashStyle === 'dashed') return `${w * 3} ${w * 2}`;
  if (stroke.dashStyle === 'dotted') return `${w} ${w * 1.8}`;
  if (stroke.dashStyle === 'dash-dot') return `${w * 3.5} ${w * 1.5} ${w} ${w * 1.5}`;
  return undefined;
}

export function buildFillDef(id, fill, doc, varId, obj = null, precision = 2, options = {}) {
  if (!fill || fill.type === 'none') {
    return { def: '', attr: 'none' };
  }
  if (fill.type === 'solid') {
    return { def: '', attr: resolveColorWithVars(doc, fill.color, varId) };
  }
  if (fill.type === 'linear') {
    const gc = fill.gradientCoords;
    const rad = ((fill.gradientAngle || 0) * Math.PI) / 180;
    const x1 = gc?.x1 ?? `${fmtNum(50 - 50 * Math.cos(rad), precision)}%`;
    const y1 = gc?.y1 ?? `${fmtNum(50 - 50 * Math.sin(rad), precision)}%`;
    const x2 = gc?.x2 ?? `${fmtNum(50 + 50 * Math.cos(rad), precision)}%`;
    const y2 = gc?.y2 ?? `${fmtNum(50 + 50 * Math.sin(rad), precision)}%`;
    const extraAttrs = [
      gc?.gradientUnits ? ` gradientUnits="${escapeXml(gc.gradientUnits)}"` : '',
      gc?.gradientTransform ? ` gradientTransform="${escapeXml(gc.gradientTransform)}"` : '',
      gc?.spreadMethod ? ` spreadMethod="${escapeXml(gc.spreadMethod)}"` : '',
    ].join('');
    const stops = (fill.gradientStops || [])
      .map((s) => `<stop offset="${fmtNum((s.offset ?? 0) * 100, Math.min(2, precision))}%" stop-color="${escapeXml(s.color)}" stop-opacity="${s.opacity ?? 1}"/>`)
      .join('');
    return {
      def: `<linearGradient id="${escapeXml(id)}" x1="${escapeXml(x1)}" y1="${escapeXml(y1)}" x2="${escapeXml(x2)}" y2="${escapeXml(y2)}"${extraAttrs}>${stops}</linearGradient>`,
      attr: `url(#${id})`,
    };
  }
  if (fill.type === 'radial') {
    const gc = fill.gradientCoords;
    const cx = gc?.cx ?? '50%';
    const cy = gc?.cy ?? '50%';
    const r = gc?.r ?? '50%';
    const extraAttrs = [
      gc?.fx !== undefined ? ` fx="${escapeXml(gc.fx)}"` : '',
      gc?.fy !== undefined ? ` fy="${escapeXml(gc.fy)}"` : '',
      gc?.gradientUnits ? ` gradientUnits="${escapeXml(gc.gradientUnits)}"` : '',
      gc?.gradientTransform ? ` gradientTransform="${escapeXml(gc.gradientTransform)}"` : '',
      gc?.spreadMethod ? ` spreadMethod="${escapeXml(gc.spreadMethod)}"` : '',
    ].join('');
    const stops = (fill.gradientStops || [])
      .map((s) => `<stop offset="${fmtNum((s.offset ?? 0) * 100, Math.min(2, precision))}%" stop-color="${escapeXml(s.color)}" stop-opacity="${s.opacity ?? 1}"/>`)
      .join('');
    return {
      def: `<radialGradient id="${escapeXml(id)}" cx="${escapeXml(cx)}" cy="${escapeXml(cy)}" r="${escapeXml(r)}"${extraAttrs}>${stops}</radialGradient>`,
      attr: `url(#${id})`,
    };
  }
  if (fill.type === 'deformable' && obj) {
    return {
      def: buildAdgsSvgPatternMarkup(id, obj, fill.adgs, { forExport: !options?.preview }),
      attr: `url(#${id})`,
    };
  }

  const rawSvgPat = fill.svgPatternId ? doc?.svgDefs?.patterns?.[fill.svgPatternId] : null;
  if (rawSvgPat) {
    return {
      def: rewriteRootIdInSvgMarkup(rawSvgPat, id),
      attr: `url(#${id})`,
    };
  }

  const complexPat = fill.patternId ? (doc?.patterns?.[fill.patternId] || fill.patternSnapshot) : null;
  if (complexPat) {
    return {
      def: buildSvgPatternDefMarkup(id, complexPat, fill.patternInstance || {}, obj),
      attr: `url(#${id})`,
    };
  }
  const s = Math.max(4, fill.patternScale || 16);
  let inner = '';
  if (fill.patternType === 'stripes') {
    inner = `<rect width="${s}" height="${s}" fill="${fill.patternBg}"/><line x1="0" y1="0" x2="0" y2="${s}" stroke="${fill.patternColor}" stroke-width="${s * 0.45}"/>`;
  } else if (fill.patternType === 'dots') {
    inner = `<rect width="${s}" height="${s}" fill="${fill.patternBg}"/><circle cx="${s / 2}" cy="${s / 2}" r="${s * 0.22}" fill="${fill.patternColor}"/>`;
  } else if (fill.patternType === 'grid') {
    inner = `<rect width="${s}" height="${s}" fill="${fill.patternBg}"/><path d="M ${s} 0 L 0 0 0 ${s}" fill="none" stroke="${fill.patternColor}" stroke-width="1.5"/>`;
  } else {
    const h = s / 2;
    inner = `<rect width="${s}" height="${s}" fill="${fill.patternBg}"/><rect width="${h}" height="${h}" fill="${fill.patternColor}"/><rect x="${h}" y="${h}" width="${h}" height="${h}" fill="${fill.patternColor}"/>`;
  }
  return {
    def: `<pattern id="${escapeXml(id)}" width="${s}" height="${s}" patternUnits="userSpaceOnUse" patternTransform="rotate(${Number(fill.patternRotation ?? 45)})">${inner}</pattern>`,
    attr: `url(#${id})`,
  };
}

function buildEffectsFilter(id, effects) {
  return serializeFilterDefMarkup(id, effects);
}

export async function convertDocTextsToPaths(doc) {
  let working = cloneDeep(doc);
  const textIds = Object.values(working.objects || {})
    .filter((o) => o && o.visible && o.kind === 'text')
    .map((o) => o.id);

  for (const tid of textIds) {
    const obj = working.objects[tid];
    if (!obj) continue;
    try {
      const res = await vectorizeTextObject(working, obj, { groupMode: 'by-run' });
      if (res?.ok && res.objects?.length > 0) {
        const applied = applyConvertedObjectsToDoc(working, tid, res.objects, res.rootIds, {
          duplicateOriginal: false,
          label: 'Vetorizar texto para exportação SVG',
        });
        working = applied.nextDoc;
      }
    } catch {
      // Keep original text object if font vectorization cannot complete cleanly
    }
  }
  return working;
}

export function exportArtboardToSvg(doc, artboard, options = {}) {
  const defs = [];
  const bodies = [];
  const forPrint = Boolean(options.forPrint);
  const requestedMode = options.exportMode;
  const exportMode = ['optimized', 'compatible', 'preserve-xml'].includes(requestedMode) ? requestedMode : 'editable';
  const unit = ['px', 'mm', 'cm', 'pt', 'pc', 'in'].includes(options.unit) ? options.unit : 'px';
  const precision = Number.isInteger(options.precision) ? Math.max(0, Math.min(6, options.precision)) : 2;
  const minify = Boolean(options.minify || exportMode === 'optimized');
  const onlySelected = Boolean(options.onlySelected && Array.isArray(options.selectedIds) && options.selectedIds.length > 0);
  const selectedIdSet = onlySelected ? new Set(options.selectedIds) : null;
  const onlyRootIds = options.onlyRootIds instanceof Set ? options.onlyRootIds : null;
  const skipLighting = Boolean(options.skipLighting);
  const glassBorderOnly = Boolean(options.glassBorderOnly);
  const layerMap = getLayerMap(doc);

  const usedIds = new Set();
  const allocId = (preferred, fallbackPrefix = 'el') => {
    const base = String(preferred || fallbackPrefix)
      .trim()
      .replace(/[^A-Za-z0-9_:-]/g, '_')
      .replace(/^[^A-Za-z_]/, (m) => `_${m}`);
    let candidate = base || `${fallbackPrefix}_1`;
    let i = 2;
    while (usedIds.has(candidate)) {
      candidate = `${base}_${i++}`;
    }
    usedIds.add(candidate);
    return candidate;
  };

  const exportArtRect = {
    x: 0,
    y: 0,
    width: artboard.width,
    height: artboard.height,
    background: options.transparent ? 'none' : (options.customBackground ?? artboard.background),
  };
  const priorRootExportEntries = [];
  const hasSelectedLight = onlySelected
    && Array.from(selectedIdSet || []).some((id) => doc.objects?.[id]?.kind === 'light');
  let lightingExport = null;
  if (!skipLighting && !glassBorderOnly && (!onlySelected || hasSelectedLight)) {
    lightingExport = buildArtboardLightingExportSvg(doc, artboard, allocId, precision);
    if (lightingExport?.defsMarkup) defs.push(lightingExport.defsMarkup);
  }
  const exportLightingStages = lightingExport?.lgMeta
    ? [{ ...lightingExport.lgMeta, artboard: exportArtRect }]
    : [];

  const renderObj = (obj, offsetX, offsetY, insideSelection = false, extraCtx = {}) => {
    if (!obj || !obj.visible) return '';
    if (obj.kind === 'light') return '';
    if (obj.exportable === false && !forPrint) return '';
    if (forPrint && obj.printable === false) return '';
    const isMaskClone = Boolean(extraCtx.isMaskClone);
    const isSelectedHere = !onlySelected || insideSelection || selectedIdSet.has(obj.id);
    if (!isSelectedHere && obj.kind !== 'group') return '';
    const preserveMeta = exportMode === 'editable' || exportMode === 'preserve-xml';
    if (obj.kind === 'dimension') {
      const resolved = resolveDimensionGeometry(doc, obj);
      if (!resolved?.ok) return '';
      const dimOutId = allocId(preserveMeta && obj.svgMeta?.xmlId ? obj.svgMeta.xmlId : obj.id, 'dim');
      const dimMarkup = buildDimensionSvgMarkup(resolved, obj.style, {
        offsetX: artboard.x,
        offsetY: artboard.y,
        forExport: true,
      });
      if (!dimMarkup) return '';
      const opVal = obj.opacity ?? 1;
      const opAttr = (exportMode !== 'optimized' || opVal < 0.9999) ? ` opacity="${fmtNum(opVal, 3)}"` : '';
      return `<g id="${dimOutId}" data-dimension-type="${escapeXml(obj.dimensionType || 'linear')}"${opAttr}>${dimMarkup}</g>`;
    }

    const tr = obj.transform || {};
    const relX = (Number(tr.x) || 0) - offsetX;
    const relY = (Number(tr.y) || 0) - offsetY;
    const width = Number(tr.width) || 0;
    const height = Number(tr.height) || 0;
    const rotation = Number(tr.rotation) || 0;
    const skewX = Number(tr.skewX) || 0;
    const skewY = Number(tr.skewY) || 0;
    const sx = Number.isFinite(Number(tr.scaleX)) ? Number(tr.scaleX) : 1;
    const sy = Number.isFinite(Number(tr.scaleY)) ? Number(tr.scaleY) : 1;
    const flipX = Boolean(tr.flipX);
    const flipY = Boolean(tr.flipY);
    const pivotX = Number.isFinite(Number(tr.pivotX)) ? Number(tr.pivotX) : 0.5;
    const pivotY = Number.isFinite(Number(tr.pivotY)) ? Number(tr.pivotY) : 0.5;
    const px = width * pivotX;
    const py = height * pivotY;
    const hasSkew = Math.abs(skewX) > 1e-4 || Math.abs(skewY) > 1e-4;
    const hasScale = Math.abs(sx - 1) > 1e-4 || Math.abs(sy - 1) > 1e-4;

    const transforms = [];
    if (Math.abs(relX) > 1e-4 || Math.abs(relY) > 1e-4 || exportMode === 'editable') {
      transforms.push(`translate(${fmtNum(relX, precision)}, ${fmtNum(relY, precision)})`);
    }
    if (Math.abs(rotation) > 1e-4) {
      transforms.push(`rotate(${fmtNum(rotation, precision)}, ${fmtNum(px, precision)}, ${fmtNum(py, precision)})`);
    }
    if (hasSkew || hasScale) {
      transforms.push(`translate(${fmtNum(px, precision)}, ${fmtNum(py, precision)})`);
      if (Math.abs(skewX) > 1e-4) transforms.push(`skewX(${fmtNum(skewX, precision)})`);
      if (Math.abs(skewY) > 1e-4) transforms.push(`skewY(${fmtNum(skewY, precision)})`);
      if (hasScale) transforms.push(`scale(${fmtNum(sx, precision)}, ${fmtNum(sy, precision)})`);
      transforms.push(`translate(${fmtNum(-px, precision)}, ${fmtNum(-py, precision)})`);
    }
    if (flipX || flipY) {
      const fxScale = flipX ? -1 : 1;
      const fyScale = flipY ? -1 : 1;
      transforms.push(`translate(${flipX ? fmtNum(width, precision) : 0}, ${flipY ? fmtNum(height, precision) : 0}) scale(${fxScale}, ${fyScale})`);
    }

    const objOutId = isMaskClone
      ? allocId(`mask_${obj.id}`, 'mask')
      : allocId(preserveMeta && obj.svgMeta?.xmlId ? obj.svgMeta.xmlId : obj.id, obj.kind || 'obj');
    const fillId = allocId(`fill_${objOutId}`, 'fill');
    const fillInfo = buildFillDef(fillId, obj.fill, doc, obj.bindings?.fillColorVarId, obj, precision, { preview: Boolean(options.preview) });
    if (fillInfo.def) defs.push(fillInfo.def);

    let filterRefAttr = '';
    const effId = allocId(`eff_${objOutId}`, 'eff');
    const effDef = buildEffectsFilter(effId, obj.effects);
    if (effDef) {
      defs.push(effDef);
      filterRefAttr = `filter="url(#${effId})"`;
    } else if (obj.svgMeta?.filterId && doc?.svgDefs?.filters?.[obj.svgMeta.filterId]) {
      const rawFltId = allocId(`rawflt_${objOutId}`, 'flt');
      defs.push(rewriteRootIdInSvgMarkup(doc.svgDefs.filters[obj.svgMeta.filterId], rawFltId));
      filterRefAttr = `filter="url(#${rawFltId})"`;
    }

    const strokeColor = resolveColorWithVars(doc, obj.stroke?.color || '#000000', obj.bindings?.strokeColorVarId);
    const dash = getStrokeDashArray(obj.stroke || { width: 0 });
    const blendStyle = obj.blendMode && obj.blendMode !== 'normal'
      ? `mix-blend-mode:${obj.blendMode};${obj.kind === 'group' ? 'isolation:isolate;' : ''}`
      : (obj.kind === 'group' && (exportMode !== 'optimized' || obj.hasClipMask || obj.hasOpacityMask) ? 'isolation:isolate;' : '');

    const rawAttrStr = preserveMeta && obj.svgMeta?.rawAttrs
      ? Object.entries(obj.svgMeta.rawAttrs)
          .filter(([k]) => !['id', 'transform', 'style', 'opacity', 'fill', 'stroke'].includes(k))
          .map(([k, v]) => `${k}="${escapeXml(v)}"`)
          .join(' ')
      : '';
    const ariaAttrStr = preserveMeta && obj.svgMeta?.ariaAttrs
      ? Object.entries(obj.svgMeta.ariaAttrs)
          .map(([k, v]) => `${k}="${escapeXml(v)}"`)
          .join(' ')
      : '';
    const classAttr = preserveMeta && obj.svgMeta?.xmlClass
      ? `class="${escapeXml(obj.svgMeta.xmlClass)}"`
      : '';
    const accMarkup = preserveMeta && obj.svgMeta?.accessibilityXml ? obj.svgMeta.accessibilityXml : '';

    const opVal = obj.opacity ?? 1;
    const commonAttrs = [
      (exportMode !== 'optimized' || opVal < 0.9999) ? `opacity="${fmtNum(opVal, 3)}"` : '',
      filterRefAttr,
      blendStyle ? `style="${blendStyle}"` : '',
      transforms.length > 0 ? `transform="${transforms.join(' ')}"` : '',
      classAttr,
      ariaAttrStr,
      rawAttrStr,
    ].filter(Boolean).join(' ');

    const effectiveFillOp = obj.fill?.type === 'pattern' && obj.fill?.patternId
      ? (obj.fill?.opacity ?? 1) * (obj.fill?.patternInstance?.opacity ?? 1)
      : (obj.fill?.opacity ?? 1);

    const hasStroke = (obj.stroke?.width || 0) > 0;
    let startMarkerRefAttr = '';
    let endMarkerRefAttr = '';
    if (hasStroke && (obj.kind === 'shape' || obj.kind === 'path')) {
      const mScale = obj.stroke?.markerScale ?? 1;
      const strokeOp = obj.stroke?.opacity ?? 1;
      if (obj.stroke?.startMarker && obj.stroke.startMarker !== 'none') {
        const msId = allocId(`mstart_${objOutId}`, 'mstart');
        const desc = getSvgMarkerDescriptor(obj.stroke.startMarker, 'start', strokeColor, strokeOp, mScale);
        if (desc) {
          defs.push(serializeSvgMarkerDef(msId, desc));
          startMarkerRefAttr = `marker-start="url(#${msId})"`;
        }
      }
      if (obj.stroke?.endMarker && obj.stroke.endMarker !== 'none') {
        const meId = allocId(`mend_${objOutId}`, 'mend');
        const desc = getSvgMarkerDescriptor(obj.stroke.endMarker, 'end', strokeColor, strokeOp, mScale);
        if (desc) {
          defs.push(serializeSvgMarkerDef(meId, desc));
          endMarkerRefAttr = `marker-end="url(#${meId})"`;
        }
      }
    }

    const strokeParts = hasStroke
      ? [
          `stroke="${escapeXml(strokeColor)}"`,
          `stroke-width="${fmtNum(obj.stroke.width, precision)}"`,
          (exportMode !== 'optimized' || (obj.stroke.opacity ?? 1) < 0.9999) ? `stroke-opacity="${fmtNum(obj.stroke.opacity ?? 1, 3)}"` : '',
          `stroke-linecap="${obj.stroke.lineCap || 'round'}"`,
          `stroke-linejoin="${obj.stroke.lineJoin || 'round'}"`,
          obj.stroke.miterLimit && obj.stroke.miterLimit !== 4 ? `stroke-miterlimit="${fmtNum(obj.stroke.miterLimit, precision)}"` : '',
          dash ? `stroke-dasharray="${dash}"` : '',
          obj.stroke.dashOffset ? `stroke-dashoffset="${fmtNum(obj.stroke.dashOffset, precision)}"` : '',
          obj.stroke.scaleMode === 'non-scaling' ? 'vector-effect="non-scaling-stroke"' : '',
          startMarkerRefAttr,
          endMarkerRefAttr,
        ].filter(Boolean).join(' ')
      : (exportMode === 'optimized' && fillInfo.attr !== 'none' ? '' : 'stroke="none"');

    const fillOnlyAttrs = [
      `fill="${fillInfo.attr}"`,
      (exportMode !== 'optimized' || effectiveFillOp < 0.9999) ? `fill-opacity="${fmtNum(effectiveFillOp, 3)}"` : '',
    ].filter(Boolean).join(' ');

    const paintAttrs = [fillOnlyAttrs, strokeParts].filter(Boolean).join(' ');

    const useWaterDrop = !isMaskClone && hasActiveWaterDrop(obj) && !obj.waterDrop?.compareOriginal;
    const useLiquidGlass = !isMaskClone && hasActiveLiquidGlass(obj);
    let lgBackdropForObj = null;
    if (useLiquidGlass || useWaterDrop) {
      const wdSpread = useWaterDrop
        ? Math.ceil(Math.max(48, (obj.waterDrop?.refractionIntensity ?? 0.65) * 40 + (obj.waterDrop?.chromaticAberration ?? 0.78) * 32 + 36))
        : 0;
      const lgSpread = useLiquidGlass
        ? Math.ceil(((obj.liquidGlass?.blur ?? 18) * 2) + (obj.liquidGlass?.refraction ?? 18) + 36)
        : 0;
      const blurMargin = Math.max(wdSpread, lgSpread);
      const myAabb = computeObjectWorldAabb(obj, doc, artboard.x, artboard.y, blurMargin);
      const allPriors = [
        ...priorRootExportEntries,
        ...(extraCtx.siblingPriors || []),
      ];
      lgBackdropForObj = {
        artboards: options.transparent ? [] : [exportArtRect],
        priorEntries: allPriors.filter((p) => !p.aabb || aabbOverlaps(myAabb, p.aabb, 0)),
        lightingStages: exportLightingStages,
        glassZ: lightingExport?.lgMeta?.glassZById?.[obj.id] ?? Infinity,
        rootOffsetX: artboard.x,
        rootOffsetY: artboard.y,
        canvasBgColor: options.transparent ? 'none' : (options.customBackground ?? artboard.background),
      };
    }

    if (useWaterDrop && !glassBorderOnly && (obj.kind === 'shape' || obj.kind === 'path' || obj.kind === 'image' || obj.kind === 'text')) {
      const wdSvg = buildWaterDropExportSvg(obj, objOutId, doc, allocId, defs, {
        commonAttrs,
        strokeColor,
        strokeWidth: hasStroke ? (obj.stroke?.width || 0) : 0,
        strokeOpacity: obj.stroke?.opacity ?? 1,
        dashArrayAttr: dash ? `stroke-dasharray="${escapeXml(dash)}"` : '',
        lgBackdrop: lgBackdropForObj,
      });
      if (wdSvg) {
        if (extraCtx.onRenderedObj) extraCtx.onRenderedObj(objOutId, obj);
        return wdSvg;
      }
    }

    if (useLiquidGlass && (obj.kind === 'shape' || obj.kind === 'path' || obj.kind === 'image' || obj.kind === 'text')) {
      let keepOrigMarkup = '';
      if (obj.liquidGlass?.keepObjectFill) {
        if (obj.kind === 'image') {
          const imgSrc = obj.src || obj.image?.src || '';
          const hrefAttr = exportMode === 'compatible'
            ? `href="${escapeXml(imgSrc)}" xlink:href="${escapeXml(imgSrc)}"`
            : `href="${escapeXml(imgSrc)}"`;
          keepOrigMarkup = `<image ${hrefAttr} width="${fmtNum(width, precision)}" height="${fmtNum(height, precision)}" preserveAspectRatio="none"/>`;
        } else if (obj.kind === 'text') {
          keepOrigMarkup = renderTextObjectToSvgString(obj, allocId(`lgtx_${objOutId}`, 'lgtx'), defs, '', doc, allocId, precision, exportMode);
        }
      }
      const lgSvg = buildLiquidGlassExportSvg(obj, objOutId, doc, allocId, defs, {
        precision,
        lgBackdrop: lgBackdropForObj,
        fillAttr: fillInfo.attr,
        fillOpacityVal: effectiveFillOp,
        strokeColor,
        strokeParts,
        hasStroke,
        commonAttrs,
        accMarkup,
        keepOriginalContentMarkup: keepOrigMarkup,
        borderOnly: glassBorderOnly,
      });
      if (lgSvg) {
        if (extraCtx.onRenderedObj) extraCtx.onRenderedObj(objOutId, obj);
        return lgSvg;
      }
      if (glassBorderOnly) return '';
    }

    if (obj.kind === 'shape' || obj.kind === 'path') {
      const hasPathFx = hasActivePathDistortEffects(obj);
      const fxEval = hasPathFx ? evaluateObjectPathEffects(obj) : null;
      const d = fxEval
        ? fxEval.outlineD
        : (obj.kind === 'shape'
          ? (() => { const { anchors, closed } = shapeToAnchors(obj); return anchorsToSvgPath(anchors, closed); })()
          : pathObjectToSvgPath(obj));
      const effectiveRule = obj.fillRule || (obj.subpaths && obj.subpaths.length > 1 ? 'evenodd' : '');
      const fillRule = effectiveRule && (obj.kind === 'path' || effectiveRule !== 'nonzero') ? ` fill-rule="${effectiveRule}"` : '';

      if (hasStroke && hasActiveWidthProfile(obj)) {
        const ribbonD = buildVariableWidthOutlinePath(fxEval ? { ...obj, kind: 'path', subpaths: fxEval.subpaths } : obj);
        const fillPath = fillInfo.attr !== 'none' && !fxEval?.scribbleD
          ? `<path d="${d}"${fillRule} ${fillOnlyAttrs} stroke="none"/>`
          : '';
        const scribblePath = fxEval?.scribbleD
          ? `<path d="${fxEval.scribbleD}" fill="none" stroke="${escapeXml(fillInfo.attr !== 'none' ? fillInfo.attr : strokeColor)}" stroke-width="${fmtNum(Math.max(1.2, (obj.stroke?.width || 2) * 0.7), precision)}" stroke-linecap="round" stroke-linejoin="round"/>`
          : '';
        const ribbonPath = ribbonD
          ? `<path d="${ribbonD}" fill="${escapeXml(strokeColor)}" fill-opacity="${obj.stroke?.opacity ?? 1}" fill-rule="evenodd" stroke="none"/>`
          : '';
        if (extraCtx.onRenderedObj) extraCtx.onRenderedObj(objOutId, obj);
        return `<g id="${objOutId}" ${commonAttrs}>${accMarkup}${fillPath}${scribblePath}${ribbonPath}</g>`;
      }

      if (hasStroke && hasActiveStrokeTrim(obj.stroke)) {
        const trimmedD = getTrimmedObjectSvgPath(obj);
        if (fillInfo.attr !== 'none') {
          const fillPath = `<path d="${d}"${fillRule} ${fillOnlyAttrs} stroke="none"/>`;
          const strokePath = trimmedD ? `<path d="${trimmedD}" fill="none" ${strokeParts}/>` : '';
          if (extraCtx.onRenderedObj) extraCtx.onRenderedObj(objOutId, obj);
          return `<g id="${objOutId}" ${commonAttrs}>${accMarkup}${fillPath}${strokePath}</g>`;
        }
        if (extraCtx.onRenderedObj) extraCtx.onRenderedObj(objOutId, obj);
        if (accMarkup) {
          return `<path id="${objOutId}" d="${trimmedD || ''}" fill="none" ${trimmedD ? strokeParts : 'stroke="none"'} ${commonAttrs}>${accMarkup}</path>`;
        }
        return `<path id="${objOutId}" d="${trimmedD || ''}" fill="none" ${trimmedD ? strokeParts : 'stroke="none"'} ${commonAttrs}/>`;
      }

      if (fxEval?.scribbleD) {
        const scribblePath = `<path d="${fxEval.scribbleD}" fill="none" stroke="${escapeXml(fillInfo.attr !== 'none' ? fillInfo.attr : strokeColor)}" stroke-width="${fmtNum(Math.max(1.2, (obj.stroke?.width || 2) * 0.8), precision)}" stroke-linecap="round" stroke-linejoin="round"/>`;
        const outlinePath = `<path d="${d}" fill="none" ${hasStroke ? strokeParts : 'stroke="none"'}/>`;
        if (extraCtx.onRenderedObj) extraCtx.onRenderedObj(objOutId, obj);
        return `<g id="${objOutId}" ${commonAttrs}>${accMarkup}${outlinePath}${scribblePath}</g>`;
      }

      if (extraCtx.onRenderedObj) extraCtx.onRenderedObj(objOutId, obj);
      if (accMarkup) {
        return `<path id="${objOutId}" d="${d}"${fillRule} ${paintAttrs} ${commonAttrs}>${accMarkup}</path>`;
      }
      return `<path id="${objOutId}" d="${d}"${fillRule} ${paintAttrs} ${commonAttrs}/>`;
    }

    if (obj.kind === 'image') {
      const imgSrc = obj.src || obj.image?.src || '';
      const crop = obj.crop || { x: 0, y: 0, width: 1, height: 1 };
      const cx = crop.x * width;
      const cy = crop.y * height;
      const cw = crop.width * width;
      const ch = crop.height * height;
      const isCropped = Math.abs(cx) > 0.01 || Math.abs(cy) > 0.01 || Math.abs(cw - width) > 0.01 || Math.abs(ch - height) > 0.01;
      let clipAttr = '';
      if (isCropped || exportMode === 'editable') {
        const cropId = allocId(`crop_${objOutId}`, 'crop');
        defs.push(`<clipPath id="${cropId}"><rect x="${fmtNum(cx, precision)}" y="${fmtNum(cy, precision)}" width="${fmtNum(cw, precision)}" height="${fmtNum(ch, precision)}"/></clipPath>`);
        clipAttr = ` clip-path="url(#${cropId})"`;
      }
      const hrefAttr = exportMode === 'compatible'
        ? `href="${escapeXml(imgSrc)}" xlink:href="${escapeXml(imgSrc)}"`
        : `href="${escapeXml(imgSrc)}"`;
      const strokeRect = hasStroke
        ? `<rect x="${fmtNum(cx, precision)}" y="${fmtNum(cy, precision)}" width="${fmtNum(cw, precision)}" height="${fmtNum(ch, precision)}" fill="none" stroke="${escapeXml(strokeColor)}" stroke-width="${fmtNum(obj.stroke.width, precision)}" stroke-opacity="${obj.stroke.opacity ?? 1}"/>`
        : '';
      if (extraCtx.onRenderedObj) extraCtx.onRenderedObj(objOutId, obj);
      return `<g id="${objOutId}" ${commonAttrs}><image ${hrefAttr} width="${fmtNum(width, precision)}" height="${fmtNum(height, precision)}" preserveAspectRatio="none"${clipAttr}/>${strokeRect}</g>`;
    }

    if (obj.kind === 'text') {
      if (extraCtx.onRenderedObj) extraCtx.onRenderedObj(objOutId, obj);
      return renderTextObjectToSvgString(obj, objOutId, defs, commonAttrs, doc, allocId, precision, exportMode);
    }

    if (obj.kind === 'group') {
      const groupWorldTransformStr = formatSvgMatrix(computeCumulativeWorldMatrix(obj, doc, artboard.x, artboard.y), 5);
      const renderChildrenList = (childIdsArr) => {
        const siblingPriors = [...(extraCtx.siblingPriors || [])];
        return childIdsArr
          .map((cid) => doc.objects[cid])
          .filter((child) => child && (!glassBorderOnly || useLiquidGlass || hasActiveLiquidGlass(child) || child.kind === 'group'))
          .map((child) => {
            let childOutId = null;
            const markup = renderObj(child, obj.transform.x, obj.transform.y, isSelectedHere, {
              isMaskClone,
              siblingPriors,
              onRenderedObj: (idUsed) => { childOutId = idUsed; },
            });
            if (childOutId && !isMaskClone && markup && !glassBorderOnly) {
              const childIsGlass = hasActiveLiquidGlass(child);
              const childIsWd = !childIsGlass && hasActiveWaterDrop(child) && !child.waterDrop?.compareOriginal;
              siblingPriors.push({
                nodeId: childOutId,
                flatNodeId: childIsGlass ? `lgflat_${childOutId}` : (childIsWd ? `wdflat_${childOutId}` : undefined),
                extraTransform: groupWorldTransformStr,
                aabb: computeObjectWorldAabb(child, doc, artboard.x, artboard.y, 24),
              });
            }
            return markup;
          })
          .join('');
      };

      if (glassBorderOnly && useLiquidGlass) {
        const lgSvg = buildLiquidGlassExportSvg(obj, objOutId, doc, allocId, defs, {
          precision,
          lgBackdrop: lgBackdropForObj,
          commonAttrs,
          accMarkup,
          borderOnly: true,
        });
        if (lgSvg) {
          if (extraCtx.onRenderedObj) extraCtx.onRenderedObj(objOutId, obj);
          return lgSvg;
        }
        return '';
      }
      const buildFlatClipPathMarkup = (mObj, offsetX, offsetY, parentMat = [1, 0, 0, 1, 0, 0], out = []) => {
        if (!mObj || mObj.visible === false) return out;
        const m = multiplyAffine(parentMat, buildObjectLocalMatrix(mObj, offsetX, offsetY));
        const txStr = formatSvgMatrix(m, Math.max(4, precision));
        if (mObj.kind === 'group') {
          const subIds = mObj.hasClipMask && mObj.childIds?.length > 1 ? [mObj.childIds[0]] : (mObj.childIds || []);
          subIds.forEach((cid) => {
            const ch = doc.objects?.[cid];
            if (ch) buildFlatClipPathMarkup(ch, mObj.transform?.x || 0, mObj.transform?.y || 0, m, out);
          });
          return out;
        }
        if (mObj.kind === 'shape' || mObj.kind === 'path') {
          const d = pathObjectToSvgPath(mObj);
          if (d) {
            const fillRuleVal = mObj.fillRule || (mObj.subpaths && mObj.subpaths.length > 1 ? 'evenodd' : '');
            const ruleAttr = fillRuleVal ? ` clip-rule="${fillRuleVal}"` : '';
            out.push(`<path d="${escapeXml(d)}" transform="${txStr}"${ruleAttr}/>`);
          }
          return out;
        }
        if (mObj.kind === 'text' && mObj.text) {
          const w = mObj.transform?.width || 100;
          const h = mObj.transform?.height || 40;
          const { lines } = layoutTextBox(mObj.text, w, h);
          lines.forEach((line) => {
            (line.segments || []).forEach((seg) => {
              if (!seg.text) return;
              const sx = (seg.scaleX ?? 100) / 100;
              const sy = (seg.scaleY ?? 100) / 100;
              const sk = seg.skewX || 0;
              const segY = line.y + (seg.baselineDy || 0);
              let segMat = multiplyAffine(m, [1, 0, 0, 1, seg.x, segY]);
              if (Math.abs(sk) > 0.1) segMat = multiplyAffine(segMat, [1, 0, Math.tan((-sk * Math.PI) / 180), 1, 0, 0]);
              if (Math.abs(sx - 1) > 0.001 || Math.abs(sy - 1) > 0.001) segMat = multiplyAffine(segMat, [sx, 0, 0, sy, 0, 0]);
              const ls = (seg.letterSpacing || 0) / Math.max(0.1, sx);
              const ws = (seg.wordSpacing || 0) / Math.max(0.1, sx);
              out.push(
                `<text x="0" y="0" transform="${formatSvgMatrix(segMat, Math.max(4, precision))}" text-anchor="start" xml:space="preserve" ` +
                `font-family="${escapeXml(seg.fontFamily || mObj.text.fontFamily || 'Inter')}" ` +
                `font-size="${fmtNum(seg.effectiveFontSize || mObj.text.fontSize || 24, precision)}" ` +
                `font-weight="${escapeXml(seg.fontWeight || mObj.text.fontWeight || 600)}" ` +
                `font-style="${escapeXml(seg.fontStyle || (seg.italic ? 'italic' : 'normal'))}" ` +
                `letter-spacing="${fmtNum(ls, precision)}" word-spacing="${fmtNum(ws, precision)}">${escapeXml(seg.text)}</text>`
              );
            });
          });
          return out;
        }
        const mw = Math.max(1, mObj.transform?.width || 1);
        const mh = Math.max(1, mObj.transform?.height || 1);
        out.push(`<rect x="0" y="0" width="${fmtNum(mw, precision)}" height="${fmtNum(mh, precision)}" transform="${txStr}"/>`);
        return out;
      };

      if (obj.hasClipMask && obj.childIds.length > 1) {
        const maskObj = doc.objects[obj.childIds[0]];
        if (maskObj) {
          const rest = renderChildrenList(obj.childIds.slice(1));
          if (!rest && glassBorderOnly) return '';
          if (!rest && onlySelected && !isSelectedHere) return '';
          const clipFeather = Math.max(0, Math.min(40, Number(obj.clipMaskConfig?.feather) || 0));
          const opPad = Math.max(4000, (obj.transform?.width || 400) * 4, (obj.transform?.height || 400) * 4);
          let maskAttr = '';
          let wrappedRest = rest;
          if (clipFeather > 0.1) {
            const maskId = allocId(`clipf_${objOutId}`, 'mask');
            const fid = allocId(`clipflt_${objOutId}`, 'flt');
            const fltPad = Math.max(60, Math.ceil(clipFeather * 3.2));
            const flatShapeMarkup = buildFlatClipPathMarkup(maskObj, obj.transform.x, obj.transform.y).join('');
            defs.push(`<filter id="${fid}" x="-${fltPad}%" y="-${fltPad}%" width="${100 + fltPad * 2}%" height="${100 + fltPad * 2}%"><feGaussianBlur in="SourceGraphic" stdDeviation="${fmtNum(clipFeather, precision)}"/></filter>`);
            defs.push(`<mask id="${maskId}" mask-type="alpha" maskUnits="userSpaceOnUse" x="-${opPad}" y="-${opPad}" width="${opPad * 2 + (obj.transform?.width || 0)}" height="${opPad * 2 + (obj.transform?.height || 0)}"><g fill="#FFFFFF" fill-opacity="1" stroke="none" filter="url(#${fid})">${flatShapeMarkup}</g></mask>`);
            maskAttr = `mask="url(#${maskId})"`;
            wrappedRest = `<g mask="url(#${maskId})">${rest}</g>`;
          } else {
            const clipId = allocId(`clip_${objOutId}`, 'clip');
            const clipUnitsAttr = obj.clipMaskConfig?.clipPathUnits ? ` clipPathUnits="${escapeXml(obj.clipMaskConfig.clipPathUnits)}"` : '';
            const flatClipMarkup = buildFlatClipPathMarkup(maskObj, obj.transform.x, obj.transform.y).join('');
            defs.push(`<clipPath id="${clipId}"${clipUnitsAttr}>${flatClipMarkup}</clipPath>`);
            maskAttr = `clip-path="url(#${clipId})"`;
            wrappedRest = `<g clip-path="url(#${clipId})">${rest}</g>`;
          }
          if (useLiquidGlass) {
            const lgSvg = buildLiquidGlassExportSvg(obj, objOutId, doc, allocId, defs, {
              precision,
              lgBackdrop: lgBackdropForObj,
              commonAttrs,
              accMarkup,
              keepOriginalContentMarkup: obj.liquidGlass?.keepObjectFill ? wrappedRest : '',
              borderOnly: glassBorderOnly,
            });
            if (lgSvg) {
              if (extraCtx.onRenderedObj) extraCtx.onRenderedObj(objOutId, obj);
              return lgSvg;
            }
          }
          if (extraCtx.onRenderedObj) extraCtx.onRenderedObj(objOutId, obj);
          return `<g id="${objOutId}" ${maskAttr} ${commonAttrs}>${rest}</g>`;
        }
      }
      if (obj.hasOpacityMask && obj.childIds.length > 1) {
        const maskObj = doc.objects[obj.childIds[0]];
        if (maskObj) {
          const rest = renderChildrenList(obj.childIds.slice(1));
          if (!rest && glassBorderOnly) return '';
          if (!rest && onlySelected && !isSelectedHere) return '';
          const maskId = allocId(`opmask_${objOutId}`, 'mask');
          const cfg = obj.opacityMaskConfig || { inverted: false, intensity: 1, mode: 'luminance', feather: 0 };
          const feather = Math.max(0, Math.min(40, Number(cfg.feather) || 0));
          const maskMarkup = renderObj(maskObj, obj.transform.x, obj.transform.y, true, { isMaskClone: true });
          let fltAttr = '';
          if (cfg.inverted || feather > 0.1) {
            const fid = allocId(`opflt_${objOutId}`, 'opflt');
            const fltPad = Math.max(60, Math.ceil(feather * 3.2));
            const parts = [];
            let fltIn = 'SourceGraphic';
            if (feather > 0.1) {
              parts.push(`<feGaussianBlur in="${fltIn}" stdDeviation="${fmtNum(feather, precision)}" result="m_blur"/>`);
              fltIn = 'm_blur';
            }
            if (cfg.inverted) {
              const matrixVals = cfg.mode === 'alpha'
                ? '0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1 0'
                : '-1 0 0 0 1 0 -1 0 0 1 0 0 -1 0 1 0 0 0 1 0';
              parts.push(`<feColorMatrix in="${fltIn}" type="matrix" values="${matrixVals}"/>`);
            }
            defs.push(`<filter id="${fid}" x="-${fltPad}%" y="-${fltPad}%" width="${100 + fltPad * 2}%" height="${100 + fltPad * 2}%">${parts.join('')}</filter>`);
            fltAttr = ` filter="url(#${fid})"`;
          }
          const opPad = Math.max(4000, (obj.transform?.width || 400) * 4, (obj.transform?.height || 400) * 4);
          const extraMaskAttrs = [
            ` maskUnits="${escapeXml(cfg.maskUnits || 'userSpaceOnUse')}"`,
            cfg.maskContentUnits ? ` maskContentUnits="${escapeXml(cfg.maskContentUnits)}"` : '',
            cfg.x !== undefined ? ` x="${escapeXml(cfg.x)}"` : (!cfg.maskUnits ? ` x="-${opPad}"` : ''),
            cfg.y !== undefined ? ` y="${escapeXml(cfg.y)}"` : (!cfg.maskUnits ? ` y="-${opPad}"` : ''),
            cfg.width !== undefined ? ` width="${escapeXml(cfg.width)}"` : (!cfg.maskUnits ? ` width="${opPad * 2 + (obj.transform?.width || 0)}"` : ''),
            cfg.height !== undefined ? ` height="${escapeXml(cfg.height)}"` : (!cfg.maskUnits ? ` height="${opPad * 2 + (obj.transform?.height || 0)}"` : ''),
          ].join('');
          const invBg = cfg.inverted
            ? `<rect x="-${opPad}" y="-${opPad}" width="${opPad * 2 + (obj.transform?.width || 0)}" height="${opPad * 2 + (obj.transform?.height || 0)}" fill="#FFFFFF"/>`
            : '';
          const effectiveMaskType = cfg.inverted && cfg.mode === 'alpha'
            ? 'luminance'
            : (cfg.mode === 'alpha' ? 'alpha' : 'luminance');
          defs.push(`<mask id="${maskId}" mask-type="${effectiveMaskType}"${extraMaskAttrs}>${invBg}<g opacity="${cfg.intensity ?? 1}"${fltAttr}>${maskMarkup}</g></mask>`);
          if (useLiquidGlass) {
            const lgSvg = buildLiquidGlassExportSvg(obj, objOutId, doc, allocId, defs, {
              precision,
              lgBackdrop: lgBackdropForObj,
              commonAttrs,
              accMarkup,
              keepOriginalContentMarkup: obj.liquidGlass?.keepObjectFill ? `<g mask="url(#${maskId})">${rest}</g>` : '',
              borderOnly: glassBorderOnly,
            });
            if (lgSvg) {
              if (extraCtx.onRenderedObj) extraCtx.onRenderedObj(objOutId, obj);
              return lgSvg;
            }
          }
          if (extraCtx.onRenderedObj) extraCtx.onRenderedObj(objOutId, obj);
          return `<g id="${objOutId}" mask="url(#${maskId})" ${commonAttrs}>${rest}</g>`;
        }
      }
      const children = renderChildrenList(obj.childIds);
      if (glassBorderOnly && !useLiquidGlass && !children) return '';
      if (onlySelected && !isSelectedHere && !children && !useLiquidGlass) return '';
      if (useWaterDrop && !glassBorderOnly) {
        const wdSvg = buildWaterDropExportSvg(obj, objOutId, doc, allocId, defs, {
          commonAttrs,
          strokeColor,
          strokeWidth: hasStroke ? (obj.stroke?.width || 0) : 0,
          strokeOpacity: obj.stroke?.opacity ?? 1,
          dashArrayAttr: dash ? `stroke-dasharray="${escapeXml(dash)}"` : '',
          lgBackdrop: lgBackdropForObj,
        });
        if (wdSvg) {
          if (extraCtx.onRenderedObj) extraCtx.onRenderedObj(objOutId, obj);
          return wdSvg;
        }
      }
      if (useLiquidGlass) {
        const lgSvg = buildLiquidGlassExportSvg(obj, objOutId, doc, allocId, defs, {
          precision,
          lgBackdrop: lgBackdropForObj,
          commonAttrs,
          accMarkup,
          keepOriginalContentMarkup: obj.liquidGlass?.keepObjectFill ? children : '',
          borderOnly: glassBorderOnly,
        });
        if (lgSvg) {
          if (extraCtx.onRenderedObj) extraCtx.onRenderedObj(objOutId, obj);
          return lgSvg;
        }
        if (glassBorderOnly) return '';
      }
      if (extraCtx.onRenderedObj) extraCtx.onRenderedObj(objOutId, obj);
      return `<g id="${objOutId}" ${commonAttrs}>${children}</g>`;
    }

    if (obj.kind === 'symbolInstance') {
      const sym = doc.symbols[obj.symbolId];
      if (!sym) return '';
      const sx = width / Math.max(1, sym.width);
      const sy = height / Math.max(1, sym.height);
      const inner = sym.rootIds.map((rid) => sym.objects[rid]).filter(Boolean).map((o) => renderObj(o, 0, 0, true, { isMaskClone: true })).join('');
      if (extraCtx.onRenderedObj) extraCtx.onRenderedObj(objOutId, obj);
      return `<g id="${objOutId}" ${commonAttrs}><g transform="scale(${fmtNum(sx, 3)}, ${fmtNum(sy, 3)})">${inner}</g></g>`;
    }

    if (obj.kind === 'smartObject') {
      const inner = obj.rootIds.map((rid) => obj.embeddedObjects[rid]).filter(Boolean).map((o) => renderObj(o, 0, 0, true, { isMaskClone: true })).join('');
      if (extraCtx.onRenderedObj) extraCtx.onRenderedObj(objOutId, obj);
      return `<g id="${objOutId}" ${commonAttrs}>${inner}</g>`;
    }

    return '';
  };

  const renderLayerRecursive = (layer) => {
    if (!layer || !layer.visible) return '';
    if (layer.exportable === false && !forPrint) return '';
    if (forPrint && layer.printable === false) return '';
    if (layer.layerRole === 'guide' && options.excludeGuides) return '';
    if (layer.layerRole === 'template') return '';

    const layerOpacity = layer.opacity !== undefined ? layer.opacity : 1;
    const layerBlendMode = layer.blendMode && layer.blendMode !== 'normal' ? layer.blendMode : 'normal';

    const objMarkup = (layer.objectIds || [])
      .map((oid) => doc.objects[oid])
      .filter((o) => o && o.parentId === null && (!onlyRootIds || onlyRootIds.has(o.id)))
      .filter((o) => !glassBorderOnly || hasActiveLiquidGlass(o) || o.kind === 'group')
      .map((o) => {
        let renderedId = null;
        const markup = renderObj(o, artboard.x, artboard.y, false, {
          onRenderedObj: (idUsed) => { renderedId = idUsed; },
        });
        if (renderedId && markup && o.kind !== 'light' && !glassBorderOnly) {
          const isGlass = hasActiveLiquidGlass(o);
          const isWd = !isGlass && hasActiveWaterDrop(o) && !o.waterDrop?.compareOriginal;
          priorRootExportEntries.push({
            nodeId: renderedId,
            flatNodeId: isGlass ? `lgflat_${renderedId}` : (isWd ? `wdflat_${renderedId}` : undefined),
            layerOpacity,
            layerBlendMode,
            aabb: computeObjectWorldAabb(o, doc, artboard.x, artboard.y, 24),
          });
        }
        return markup;
      })
      .join('');

    const subMarkup = (layer.childLayerIds || [])
      .map((cid) => layerMap.get(cid))
      .filter(Boolean)
      .map(renderLayerRecursive)
      .join('');

    if (!objMarkup && !subMarkup && exportMode === 'optimized') return '';

    const lId = allocId(layer.id, 'layer');
    const lOp = layer.opacity !== undefined && layer.opacity !== 1 ? ` opacity="${layer.opacity}"` : '';
    const lBlend = layer.blendMode && layer.blendMode !== 'normal' ? ` style="mix-blend-mode:${layer.blendMode}"` : '';
    const dataLayer = exportMode === 'editable' ? ` data-layer="${escapeXml(layer.name)}"` : '';
    return `<g id="${lId}"${dataLayer}${lOp}${lBlend}>${objMarkup}${subMarkup}</g>`;
  };

  // If preserve-xml mode is active and doc has a structural XML store, run selective XML patching
  if (exportMode === 'preserve-xml' && doc.svgXmlStore?.root && !onlySelected) {
    const patched = patchOriginalSvgXml(
      doc,
      artboard,
      (obj, offX, offY, extDefs, extAlloc) => {
        // Temporarily bridge defs/allocId into patched render pass
        const prevAlloc = defs.length;
        const m = renderObj(obj, offX, offY, true);
        while (defs.length > prevAlloc) {
          extDefs.push(defs.pop());
        }
        void extAlloc;
        return m;
      },
      { minify }
    );
    if (patched) return patched;
  }

  doc.layers
    .filter((l) => !l.parentLayerId && (l.scope === 'global' || l.artboardId === artboard.id))
    .forEach((layer) => {
      const m = renderLayerRecursive(layer);
      if (m) bodies.push(m);
    });

  if (lightingExport?.bodyMarkup) {
    bodies.push(lightingExport.bodyMarkup);
  }

  const bg = options.transparent
    ? ''
    : `<rect width="${fmtNum(artboard.width, precision)}" height="${fmtNum(artboard.height, precision)}" fill="${escapeXml(options.customBackground ?? artboard.background)}"/>`;

  const svgMetaBlock = doc.svgMetadata || {};
  const extraStyles = (exportMode !== 'optimized' && Array.isArray(svgMetaBlock.styleBlocks) && svgMetaBlock.styleBlocks.length > 0)
    ? svgMetaBlock.styleBlocks.map((css) => `<style>${css}</style>`).join('')
    : '';
  const extraMetadata = ((exportMode === 'editable' || exportMode === 'preserve-xml') && Array.isArray(svgMetaBlock.metadataXml) && svgMetaBlock.metadataXml.length > 0)
    ? svgMetaBlock.metadataXml.join('')
    : '';
  const extraDefs = ((exportMode === 'editable' || exportMode === 'preserve-xml') && Array.isArray(svgMetaBlock.preservedDefsRaw) && svgMetaBlock.preservedDefsRaw.length > 0)
    ? svgMetaBlock.preservedDefsRaw.join('')
    : '';

  const allDefsStr = `${defs.join('')}${extraDefs}`;
  const defsBlock = allDefsStr ? `<defs>${allDefsStr}</defs>` : '';

  const outW = unit === 'px' ? fmtNum(artboard.width, precision) : `${fmtNum(convertPxToUnit(artboard.width, unit), precision)}${unit}`;
  const outH = unit === 'px' ? fmtNum(artboard.height, precision) : `${fmtNum(convertPxToUnit(artboard.height, unit), precision)}${unit}`;

  const xmlnsMap = { xmlns: 'http://www.w3.org/2000/svg' };
  if (exportMode !== 'optimized' && svgMetaBlock.xmlnsAttrs) {
    Object.entries(svgMetaBlock.xmlnsAttrs).forEach(([k, v]) => {
      if (k === 'xmlns' || k.startsWith('xmlns:')) xmlnsMap[k] = v;
    });
  }
  if (exportMode === 'compatible' && !xmlnsMap['xmlns:xlink']) {
    xmlnsMap['xmlns:xlink'] = 'http://www.w3.org/1999/xlink';
  }
  const xmlnsStr = Object.entries(xmlnsMap).map(([k, v]) => `${k}="${escapeXml(v)}"`).join(' ');

  const rootOpen = `<svg ${xmlnsStr} width="${outW}" height="${outH}" viewBox="0 0 ${fmtNum(artboard.width, precision)} ${fmtNum(artboard.height, precision)}">`;

  const lpGroups = doc?.livePaintGroups ? Object.values(doc.livePaintGroups) : [];
  if (lpGroups.length > 0) {
    const lpPaths = [];
    lpGroups.forEach((lp) => {
      (lp?.cells || []).forEach((cell) => {
        if (!cell?.d || !cell?.fill || cell.fill.type === 'none') return;
        lpPaths.push(`<path d="${escapeXml(cell.d)}" fill="${escapeXml(cell.fill.color || '#38BDF8')}" fill-opacity="${cell.fill.opacity ?? 1}" fill-rule="evenodd" stroke="none"/>`);
      });
    });
    if (lpPaths.length > 0) {
      bodies.push(`<g data-live-paint-groups="true">${lpPaths.join('')}</g>`);
    }
  }

  if (minify) {
    return `<?xml version="1.0" encoding="UTF-8"?>${rootOpen}${extraMetadata}${extraStyles}${defsBlock}${bg}${bodies.join('')}</svg>`;
  }

  return `<?xml version="1.0" encoding="UTF-8"?>
${rootOpen}
  ${extraMetadata ? `${extraMetadata}\n  ` : ''}${extraStyles ? `${extraStyles}\n  ` : ''}${defsBlock}
  ${bg}
  ${bodies.join('\n  ')}
</svg>`;
}

export async function exportArtboardToSvgzBlob(doc, artboard, options = {}) {
  const svgStr = exportArtboardToSvg(doc, artboard, options);
  return compressSvgToSvgzBlob(svgStr);
}

function renderTextObjectToSvgString(obj, objOutId, defs, commonAttrs, doc, allocId, precision = 2, exportMode = 'editable') {
  const { width, height } = obj.transform;
  const t = obj.text;
  let fillAttr = t.color;
  if (t.fillMode === 'gradient') {
    const gid = allocId(`tgrad_${objOutId}`, 'tgrad');
    const rad = ((t.gradientAngle || 0) * Math.PI) / 180;
    const x1 = 50 - 50 * Math.cos(rad);
    const y1 = 50 - 50 * Math.sin(rad);
    const x2 = 50 + 50 * Math.cos(rad);
    const y2 = 50 + 50 * Math.sin(rad);
    const stops = (t.gradientStops || [])
      .map((s) => `<stop offset="${fmtNum((s.offset ?? 0) * 100, 1)}%" stop-color="${s.color}" stop-opacity="${s.opacity ?? 1}"/>`)
      .join('');
    defs.push(`<linearGradient id="${gid}" x1="${fmtNum(x1, 1)}%" y1="${fmtNum(y1, 1)}%" x2="${fmtNum(x2, 1)}%" y2="${fmtNum(y2, 1)}%">${stops}</linearGradient>`);
    fillAttr = `url(#${gid})`;
  }

  let textFilter = '';
  if (t.shadowEnabled) {
    const sid = allocId(`tsh_${objOutId}`, 'tsh');
    defs.push(`<filter id="${sid}" x="-30%" y="-30%" width="160%" height="160%"><feDropShadow dx="${t.shadowOffsetX}" dy="${t.shadowOffsetY}" stdDeviation="${t.shadowBlur / 2}" flood-color="${t.shadowColor}" flood-opacity="${t.shadowOpacity}"/></filter>`);
    textFilter = `filter="url(#${sid})"`;
  }

  const runGradCache = new Map();
  const runGlowCache = new Map();

  const resolveSegFill = (seg) => {
    if (t.fillMode === 'gradient') return fillAttr;
    if (seg.fillType !== 'gradient') return seg.color;
    const key = `${seg.gradientFrom}|${seg.gradientTo}|${seg.gradientAngle || 0}`;
    let gid = runGradCache.get(key);
    if (!gid) {
      gid = allocId(`trungrad_${objOutId}_${runGradCache.size}`, 'trgrad');
      runGradCache.set(key, gid);
      const rad = ((seg.gradientAngle || 0) * Math.PI) / 180;
      const x1 = 50 - 50 * Math.cos(rad);
      const y1 = 50 - 50 * Math.sin(rad);
      const x2 = 50 + 50 * Math.cos(rad);
      const y2 = 50 + 50 * Math.sin(rad);
      defs.push(
        `<linearGradient id="${gid}" x1="${fmtNum(x1, 1)}%" y1="${fmtNum(y1, 1)}%" x2="${fmtNum(x2, 1)}%" y2="${fmtNum(y2, 1)}%"><stop offset="0%" stop-color="${seg.gradientFrom || '#A78BFA'}" stop-opacity="1"/><stop offset="100%" stop-color="${seg.gradientTo || '#38BDF8'}" stop-opacity="1"/></linearGradient>`
      );
    }
    return `url(#${gid})`;
  };

  const resolveSegGlowAttr = (seg) => {
    if (!(seg.glowBlur > 0)) return '';
    const key = `${seg.glowColor || '#38BDF8'}|${Number(seg.glowBlur).toFixed(1)}`;
    let fid = runGlowCache.get(key);
    if (!fid) {
      fid = allocId(`trunglow_${objOutId}_${runGlowCache.size}`, 'trglow');
      runGlowCache.set(key, fid);
      defs.push(
        `<filter id="${fid}" x="-40%" y="-40%" width="180%" height="180%"><feDropShadow dx="0" dy="0" stdDeviation="${fmtNum(Math.max(0.5, seg.glowBlur / 2), precision)}" flood-color="${seg.glowColor || '#38BDF8'}" flood-opacity="0.9"/></filter>`
      );
    }
    return ` filter="url(#${fid})"`;
  };

  const buildDecoStyleAttr = (seg, hasDeco) => {
    if (!hasDeco) return '';
    const parts = [];
    if (seg.decorationStyle && seg.decorationStyle !== 'solid') parts.push(`text-decoration-style:${seg.decorationStyle}`);
    if (seg.decorationColor) parts.push(`text-decoration-color:${seg.decorationColor}`);
    return parts.length > 0 ? ` style="${parts.join(';')}"` : '';
  };

  const renderRichTspans = (segs, stripNewlines = false, lineForJustify = null) => {
    let prevDy = 0;
    const isJustified = Boolean(lineForJustify?.isJustified);
    return segs.map((seg) => {
      const txt = stripNewlines ? seg.text.replace(/\n+/g, ' ') : seg.text;
      if (!txt) return '';
      const deco = [seg.underline ? 'underline' : '', seg.strikethrough ? 'line-through' : ''].filter(Boolean).join(' ');
      const targetDy = seg.baselineDy || 0;
      const deltaDy = targetDy - prevDy;
      prevDy = targetDy;
      const opAttr = seg.opacity !== undefined && seg.opacity < 1 ? ` fill-opacity="${seg.opacity}"` : '';
      const stAttr = seg.strokeWidth > 0 ? ` stroke="${seg.strokeColor}" stroke-width="${seg.strokeWidth}" paint-order="stroke fill"` : '';
      const posAttr = isJustified
        ? ` x="${fmtNum(seg.x, precision)}" y="${fmtNum(lineForJustify.y + targetDy, precision)}"`
        : Math.abs(deltaDy) > 0.01
        ? ` dy="${fmtNum(deltaDy, precision)}"`
        : '';
      const wsAttr = seg.wordSpacing ? ` word-spacing="${seg.wordSpacing}"` : '';
      const decoStyleAttr = buildDecoStyleAttr(seg, Boolean(deco));
      return `<tspan font-family="${escapeXml(seg.fontFamily)}" font-size="${fmtNum(seg.effectiveFontSize, precision)}" font-weight="${seg.fontWeight}" font-style="${seg.fontStyle || (seg.italic ? 'italic' : 'normal')}" ${seg.smallCaps ? 'font-variant="small-caps"' : ''} ${deco ? `text-decoration="${deco}"` : ''}${decoStyleAttr} letter-spacing="${seg.letterSpacing}"${wsAttr} fill="${resolveSegFill(seg)}"${opAttr}${stAttr}${posAttr}>${escapeXml(txt)}</tspan>`;
    }).join('');
  };

  if (t.textPathId && doc.objects[t.textPathId]) {
    const target = doc.objects[t.textPathId];
    const pathD = pathObjectToSvgPath(target);
    if (pathD) {
      const pid = allocId(`tpath_${objOutId}`, 'tpath');
      const relMat = multiplyAffine(
        invertAffineMatrix(computeCumulativeWorldMatrix(obj, doc, 0, 0)),
        computeCumulativeWorldMatrix(target, doc, 0, 0)
      );
      const tAttr = ` transform="${formatSvgMatrix(relMat, Math.max(4, precision))}"`;
      defs.push(`<path id="${pid}" d="${pathD}"${tAttr}/>`);
      const tspans = renderRichTspans(resolveStyledSegments(t, 1), true);
      const hrefAttr = exportMode === 'compatible' ? `href="#${pid}" xlink:href="#${pid}"` : `href="#${pid}"`;
      return `<g id="${objOutId}" ${commonAttrs} ${textFilter}><text xml:space="preserve" fill="${fillAttr}"><textPath ${hrefAttr} startOffset="${t.textPathOffset}%">${tspans}</textPath></text></g>`;
    }
  }

  if (Math.abs(t.arcAmount) > 1) {
    const pid = allocId(`tarc_${objOutId}`, 'tarc');
    const sag = -(t.arcAmount / 100) * (height * 0.8);
    const cy = height * 0.65;
    defs.push(`<path id="${pid}" d="M 0 ${fmtNum(cy, precision)} Q ${fmtNum(width / 2, precision)} ${fmtNum(cy + sag, precision)} ${fmtNum(width, precision)} ${fmtNum(cy, precision)}"/>`);
    const tspans = renderRichTspans(resolveStyledSegments(t, 1), true);
    const hrefAttr = exportMode === 'compatible' ? `href="#${pid}" xlink:href="#${pid}"` : `href="#${pid}"`;
    return `<g id="${objOutId}" ${commonAttrs} ${textFilter}><text xml:space="preserve" fill="${fillAttr}" text-anchor="middle"><textPath ${hrefAttr} startOffset="50%">${tspans}</textPath></text></g>`;
  }

  const { lines } = layoutTextBox(t, width, height);
  const bgRects = [];
  const lineEls = [];

  lines.forEach((line) => {
    computeLineHighlightRects(line).forEach((hr) => {
      const opAttr = hr.opacity !== undefined && hr.opacity < 1 ? ` fill-opacity="${hr.opacity}"` : '';
      const bgData = exportMode === 'editable' ? ' data-rich-bg="1"' : '';
      bgRects.push(`<rect${bgData} x="${fmtNum(hr.x, precision)}" y="${fmtNum(hr.y, precision)}" width="${fmtNum(hr.width, precision)}" height="${fmtNum(hr.height, precision)}" rx="${fmtNum(hr.rx, precision)}" fill="${hr.fill}"${opAttr}/>`);
    });

    const needsPerSegNode = line.segments.some(
      (s) =>
        Math.abs((s.scaleX ?? 100) - 100) > 0.1 ||
        Math.abs((s.scaleY ?? 100) - 100) > 0.1 ||
        Math.abs(s.skewX || 0) > 0.1 ||
        (s.glowBlur || 0) > 0
    );

    if (!needsPerSegNode) {
      const tspans = renderRichTspans(line.segments, false, line);
      lineEls.push(`<text x="${fmtNum(line.xStart, precision)}" y="${fmtNum(line.y, precision)}" text-anchor="start" xml:space="preserve">${tspans}</text>`);
    } else {
      line.segments.forEach((seg) => {
        if (!seg.text) return;
        const sx = (seg.scaleX ?? 100) / 100;
        const sy = (seg.scaleY ?? 100) / 100;
        const sk = seg.skewX || 0;
        const segY = line.y + (seg.baselineDy || 0);
        const deco = [seg.underline ? 'underline' : '', seg.strikethrough ? 'line-through' : ''].filter(Boolean).join(' ');
        const opAttr = seg.opacity !== undefined && seg.opacity < 1 ? ` fill-opacity="${seg.opacity}"` : '';
        const stAttr = seg.strokeWidth > 0 ? ` stroke="${seg.strokeColor}" stroke-width="${seg.strokeWidth}" paint-order="stroke fill"` : '';
        const wsAttr = seg.wordSpacing ? ` word-spacing="${fmtNum(seg.wordSpacing / Math.max(0.1, sx), precision)}"` : '';
        const txParts = [`translate(${fmtNum(seg.x, precision)}, ${fmtNum(segY, precision)})`];
        if (Math.abs(sk) > 0.1) txParts.push(`skewX(${fmtNum(-sk, 2)})`);
        if (Math.abs(sx - 1) > 0.001 || Math.abs(sy - 1) > 0.001) txParts.push(`scale(${fmtNum(sx, 3)}, ${fmtNum(sy, 3)})`);
        const glowAttr = resolveSegGlowAttr(seg);
        const decoStyleAttr = buildDecoStyleAttr(seg, Boolean(deco));
        lineEls.push(`<text x="0" y="0" transform="${txParts.join(' ')}"${glowAttr} text-anchor="start" xml:space="preserve" font-family="${escapeXml(seg.fontFamily)}" font-size="${fmtNum(seg.effectiveFontSize, precision)}" font-weight="${seg.fontWeight}" font-style="${seg.fontStyle || (seg.italic ? 'italic' : 'normal')}" ${seg.smallCaps ? 'font-variant="small-caps"' : ''} ${deco ? `text-decoration="${deco}"` : ''}${decoStyleAttr} letter-spacing="${fmtNum((seg.letterSpacing || 0) / Math.max(0.1, sx), precision)}"${wsAttr} fill="${resolveSegFill(seg)}"${opAttr}${stAttr}>${escapeXml(seg.text)}</text>`);
      });
    }
  });

  const extraTextStyles = [];
  if (t.writingMode === 'vertical-rl' || t.writingMode === 'vertical-lr') {
    extraTextStyles.push(`writing-mode:${t.writingMode}`);
    extraTextStyles.push(`text-orientation:${t.textOrientation === 'upright' ? 'upright' : 'mixed'}`);
  }
  const otCss = buildFontFeatureSettingsCss(t.openTypeFeatures);
  if (otCss) extraTextStyles.push(`font-feature-settings:${escapeXml(otCss)}`);
  const textStyleAttr = extraTextStyles.length > 0 ? ` style="${extraTextStyles.join(';')}"` : '';
  return `<g id="${objOutId}" ${commonAttrs} ${textFilter}${textStyleAttr}>${bgRects.join('')}${lineEls.join('')}</g>`;
}

export function validateSvgMarkup(svgString) {
  const errors = [];
  const warnings = [];
  const stats = {
    elements: 0,
    paths: 0,
    gradients: 0,
    filters: 0,
    masks: 0,
    clips: 0,
    texts: 0,
    symbols: 0,
    animations: 0,
  };

  if (typeof svgString !== 'string' || !svgString.trim()) {
    return { valid: false, errors: ['Conteúdo SVG vazio.'], warnings, stats };
  }

  const trimmed = svgString.trim();

  if (typeof DOMParser !== 'undefined') {
    const parser = new DOMParser();
    const xmlDoc = parser.parseFromString(trimmed, 'image/svg+xml');
    const errEl = xmlDoc.querySelector('parsererror');
    if (errEl) {
      errors.push(`XML malformado: ${(errEl.textContent || 'erro de sintaxe').split('\n')[0].trim()}`);
      return { valid: false, errors, warnings, stats };
    }
    const root = xmlDoc.documentElement;
    if (!root || root.tagName.toLowerCase() !== 'svg') {
      errors.push('O elemento raiz do documento deve ser <svg>.');
      return { valid: false, errors, warnings, stats };
    }

    if (!root.getAttribute('xmlns')) {
      warnings.push('Namespace xmlns="http://www.w3.org/2000/svg" ausente na raiz <svg>.');
    }

    const vb = root.getAttribute('viewBox');
    if (!vb) {
      warnings.push('Atributo viewBox ausente na raiz <svg>.');
    } else {
      const nums = vb.trim().split(/[\s,]+/).map(Number);
      if (nums.length !== 4 || nums.some((n) => !Number.isFinite(n)) || nums[2] <= 0 || nums[3] <= 0) {
        errors.push(`viewBox inválido: "${vb}".`);
      }
    }

    const ids = new Map();
    const refs = new Set();
    const allEls = [root, ...Array.from(root.querySelectorAll('*'))];
    stats.elements = allEls.length;

    allEls.forEach((node) => {
      const tag = node.tagName.toLowerCase();
      if (tag === 'path') stats.paths++;
      if (tag === 'lineargradient' || tag === 'radialgradient') stats.gradients++;
      if (tag === 'filter') stats.filters++;
      if (tag === 'mask') stats.masks++;
      if (tag === 'clippath') stats.clips++;
      if (tag === 'text') stats.texts++;
      if (tag === 'symbol') stats.symbols++;
      if (tag === 'animate' || tag === 'animatetransform' || tag === 'animatemotion' || tag === 'set') {
        stats.animations++;
      }

      const id = node.getAttribute('id');
      if (id) {
        ids.set(id, (ids.get(id) || 0) + 1);
      }

      if (node.attributes) {
        for (let i = 0; i < node.attributes.length; i++) {
          const val = node.attributes[i].value || '';
          const urlMatches = val.matchAll(/url\(\s*['"]?#([^)'"]+)['"]?\s*\)/g);
          for (const m of urlMatches) refs.add(m[1]);
          if ((node.attributes[i].name === 'href' || node.attributes[i].name === 'xlink:href') && val.startsWith('#')) {
            refs.add(val.slice(1));
          }
        }
      }
    });

    if (stats.animations > 0) {
      warnings.push(`${stats.animations} tag(s) de animação detectada(s): preservadas estaticamente sem execução.`);
    }

    ids.forEach((count, id) => {
      if (count > 1) errors.push(`ID duplicado encontrado no SVG: "${id}" (${count}x).`);
    });
    refs.forEach((refId) => {
      if (!ids.has(refId)) warnings.push(`Referência interna "#${refId}" não encontrada no SVG.`);
    });

    return {
      valid: errors.length === 0,
      errors,
      warnings,
      stats,
    };
  }

  // Pure JS structural XML validation fallback (for non-DOM Node verification)
  if (!/<svg\b[^>]*>/i.test(trimmed) || !/<\/svg>\s*$/i.test(trimmed)) {
    errors.push('Elemento raiz <svg> ausente ou não fechado.');
  }
  const vbMatch = trimmed.match(/<svg\b[^>]*\bviewBox\s*=\s*(['"])([^'"]+)\1/i);
  if (!vbMatch) {
    warnings.push('Atributo viewBox ausente na raiz <svg>.');
  } else {
    const nums = vbMatch[2].trim().split(/[\s,]+/).map(Number);
    if (nums.length !== 4 || nums.some((n) => !Number.isFinite(n)) || nums[2] <= 0 || nums[3] <= 0) {
      errors.push(`viewBox inválido: "${vbMatch[2]}".`);
    }
  }

  const stack = [];
  const tagRe = /<\s*(\/?)\s*([A-Za-z0-9:_-]+)([^>]*?)\s*(\/?)\s*>/g;
  const cleaned = trimmed.replace(/<\?[\s\S]*?\?>/g, '').replace(/<!--[\s\S]*?-->/g, '');
  let m;
  while ((m = tagRe.exec(cleaned)) !== null) {
    const [, isClose, tagName, , selfClose] = m;
    const t = tagName.toLowerCase();
    if (!isClose) {
      stats.elements++;
      if (t === 'path') stats.paths++;
      if (t === 'lineargradient' || t === 'radialgradient') stats.gradients++;
      if (t === 'filter') stats.filters++;
      if (t === 'mask') stats.masks++;
      if (t === 'clippath') stats.clips++;
      if (t === 'text') stats.texts++;
      if (!selfClose) stack.push(t);
    } else {
      const top = stack.pop();
      if (top !== t) {
        errors.push(`Tag XML desbalanceada: esperado </${top || 'none'}>, encontrado </${t}>.`);
        break;
      }
    }
  }
  if (stack.length > 0 && errors.length === 0) {
    errors.push(`Tags XML não fechadas: ${stack.join(', ')}`);
  }

  const ids = new Map();
  const idRe = /\bid\s*=\s*(['"])([^'"]+)\1/g;
  while ((m = idRe.exec(cleaned)) !== null) {
    ids.set(m[2], (ids.get(m[2]) || 0) + 1);
  }
  ids.forEach((count, id) => {
    if (count > 1) errors.push(`ID duplicado encontrado no SVG: "${id}" (${count}x).`);
  });

  const refs = new Set();
  const refRe = /(?:url\(\s*['"]?#([^)'"]+)['"]?\s*\)|(?:href|xlink:href)\s*=\s*['"]#([^'"]+)['"])/g;
  while ((m = refRe.exec(cleaned)) !== null) {
    refs.add(m[1] || m[2]);
  }
  refs.forEach((refId) => {
    if (!ids.has(refId)) warnings.push(`Referência interna "#${refId}" não encontrada no SVG.`);
  });

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    stats,
  };
}

export {
  analyzeDocumentForSvgExport,
  getExportCompatibilityReport,
} from './svgCompatibilityAnalyzer.js';
