import { svgEl } from '../core/dom.js';
import {
  buildGlassLensNormalMapDataUrl,
  buildLiquidGlassFilterSpec,
  collectGroupClipShapes,
  computeCumulativeWorldMatrix,
  computeGlassThermalState,
  computeObjectLocalTightBox,
  computeRefractedBackgroundLights,
  computeSpecularGradientEndpoints,
  formatSvgMatrix,
  generateRainbowSpectrumStops,
  getCachedGlassLensNormalMapDataUrl,
  hasActiveLiquidGlass,
  invertAffineMatrix,
  normalizeLiquidGlassConfig,
} from '../geometry/liquidGlassEngine.js';
import { anchorsToSvgPath, pathObjectToSvgPath, shapeToAnchors } from '../geometry/pathParser.js';
import { getTrimmedObjectSvgPath, hasActiveStrokeTrim } from '../geometry/strokeEndingsEngine.js';
import { layoutTextBox, resolveStyledSegments } from '../typography/textRenderer.js';

function escapeXml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmtAttrVal(v) {
  if (typeof v === 'number') return String(Number(v.toFixed(4)));
  return String(v);
}

function serializeSvgTag(tag, attrs = {}, children = []) {
  const attrParts = [];
  Object.entries(attrs).forEach(([k, v]) => {
    if (v === undefined || v === null || v === false) return;
    attrParts.push(`${k}="${escapeXml(fmtAttrVal(v))}"`);
  });
  const open = attrParts.length > 0 ? `<${tag} ${attrParts.join(' ')}` : `<${tag}`;
  if (!children || children.length === 0) return `${open}/>`;
  return `${open}>${children.join('')}</${tag}>`;
}

function serializeSpecNode(spec) {
  const children = Array.isArray(spec.children) ? spec.children.map(serializeSpecNode) : [];
  return serializeSvgTag(spec.tag, spec.attrs, children);
}

function domSpecNode(spec) {
  const children = Array.isArray(spec.children) ? spec.children.map(domSpecNode) : [];
  return svgEl(spec.tag, spec.attrs || {}, children);
}

/**
 * Extracts flattened <text> clip elements for SVG <clipPath> compatibility
 * (avoiding nested <g> or <defs> inside <clipPath>).
 */
function buildTextClipSpecs(obj, doc) {
  const t = obj.text;
  if (!t) return [];
  const { width, height } = obj.transform || { width: 100, height: 40 };

  if (t.textPathId && doc?.objects?.[t.textPathId]) {
    const segs = resolveStyledSegments(t, 1);
    const fullStr = segs.map((s) => (s.text || '').replace(/\n+/g, ' ')).join('');
    if (!fullStr) return [];
    const lead = segs[0] || {};
    return [
      {
        tag: 'text',
        attrs: {
          x: 0,
          y: lead.effectiveFontSize || t.fontSize || 24,
          'font-family': lead.fontFamily || t.fontFamily || 'Inter',
          'font-size': lead.effectiveFontSize || t.fontSize || 24,
          'font-weight': lead.fontWeight || t.fontWeight || 600,
          'font-style': lead.fontStyle || (lead.italic ? 'italic' : 'normal'),
        },
        textContent: fullStr,
      },
    ];
  }

  const { lines } = layoutTextBox(t, width, height);
  const out = [];
  lines.forEach((line) => {
    line.segments.forEach((seg) => {
      if (!seg.text) return;
      const sx = (seg.scaleX ?? 100) / 100;
      const sy = (seg.scaleY ?? 100) / 100;
      const sk = seg.skewX || 0;
      const segY = line.y + (seg.baselineDy || 0);
      const txParts = [];
      if (Math.abs(sk) > 0.1 || Math.abs(sx - 1) > 0.001 || Math.abs(sy - 1) > 0.001) {
        txParts.push(`translate(${seg.x}, ${segY})`);
        if (Math.abs(sk) > 0.1) txParts.push(`skewX(${-sk})`);
        if (Math.abs(sx - 1) > 0.001 || Math.abs(sy - 1) > 0.001) txParts.push(`scale(${sx}, ${sy})`);
      }
      out.push({
        tag: 'text',
        attrs: {
          x: txParts.length > 0 ? 0 : seg.x,
          y: txParts.length > 0 ? 0 : segY,
          transform: txParts.length > 0 ? txParts.join(' ') : undefined,
          'text-anchor': 'start',
          'xml:space': 'preserve',
          'font-family': seg.fontFamily,
          'font-size': seg.effectiveFontSize,
          'font-weight': seg.fontWeight,
          'font-style': seg.fontStyle || (seg.italic ? 'italic' : 'normal'),
          'font-variant': seg.smallCaps ? 'small-caps' : 'normal',
          'letter-spacing': (seg.letterSpacing || 0) / Math.max(0.1, sx),
          'word-spacing': (seg.wordSpacing || 0) / Math.max(0.1, sx),
        },
        textContent: seg.text,
      });
    });
  });
  return out;
}

function getGeometryDescriptor(obj, doc) {
  const { width = 100, height = 100 } = obj.transform || {};
  if (obj.kind === 'shape' || obj.kind === 'path') {
    const d = obj.kind === 'shape'
      ? (() => { const { anchors, closed } = shapeToAnchors(obj); return anchorsToSvgPath(anchors, closed); })()
      : pathObjectToSvgPath(obj);
    const fillRule = obj.fillRule || (obj.subpaths && obj.subpaths.length > 1 ? 'evenodd' : undefined);
    const shapes = d ? [{ kind: 'path', d, fillRule }] : [];
    return { mode: 'vector', shapes, isOpenStrokeOnly: false };
  }
  if (obj.kind === 'image') {
    const crop = obj.crop || { x: 0, y: 0, width: 1, height: 1 };
    const cx = (crop.x || 0) * width;
    const cy = (crop.y || 0) * height;
    const cw = (crop.width ?? 1) * width;
    const ch = (crop.height ?? 1) * height;
    return {
      mode: 'vector',
      shapes: [{ kind: 'rect', x: cx, y: cy, width: cw, height: ch }],
    };
  }
  if (obj.kind === 'group') {
    const shapes = collectGroupClipShapes(obj, doc);
    if (shapes.length === 0) {
      shapes.push({ kind: 'rect', x: 0, y: 0, width: Math.max(1, width), height: Math.max(1, height) });
    }
    return { mode: 'group', shapes };
  }
  if (obj.kind === 'text') {
    return {
      mode: 'text',
      textSpecs: buildTextClipSpecs(obj, doc),
    };
  }
  return { mode: 'vector', shapes: [] };
}

function renderShapeDom(shape, attrs = {}) {
  if (shape.kind === 'rect') {
    return svgEl('rect', {
      x: shape.x,
      y: shape.y,
      width: shape.width,
      height: shape.height,
      transform: shape.transform,
      ...attrs,
    });
  }
  return svgEl('path', {
    d: shape.d,
    'fill-rule': shape.fillRule,
    transform: shape.transform,
    ...attrs,
  });
}

function renderShapeMarkup(shape, attrs = {}) {
  if (shape.kind === 'rect') {
    return serializeSvgTag('rect', {
      x: shape.x,
      y: shape.y,
      width: shape.width,
      height: shape.height,
      transform: shape.transform,
      ...attrs,
    });
  }
  return serializeSvgTag('path', {
    d: shape.d,
    'fill-rule': shape.fillRule,
    transform: shape.transform,
    ...attrs,
  });
}

function buildShadowFilterSpec(cfg, filterAttrs) {
  const stdDev = Number((cfg.shadowBlur * 0.5).toFixed(2));
  return {
    filterAttrs: {
      ...filterAttrs,
      'color-interpolation-filters': 'sRGB',
    },
    primitives: [
      { tag: 'feOffset', attrs: { in: 'SourceAlpha', dx: 0, dy: cfg.shadowOffsetY, result: 'sh_off' } },
      { tag: 'feGaussianBlur', attrs: { in: 'sh_off', stdDeviation: stdDev, result: 'sh_blur' } },
      { tag: 'feFlood', attrs: { 'flood-color': '#020617', 'flood-opacity': Number(cfg.shadowOpacity.toFixed(3)), result: 'sh_col' } },
      { tag: 'feComposite', attrs: { in: 'sh_col', in2: 'sh_blur', operator: 'in', result: 'sh_drop' } },
      { tag: 'feComposite', attrs: { in: 'sh_drop', in2: 'SourceAlpha', operator: 'out', result: 'sh_outer' } },
    ],
  };
}

function prepareLiquidGlassDescriptors(obj, doc, idBase, options = {}) {
  const cfg = normalizeLiquidGlassConfig(obj.liquidGlass);
  const lowComplexity = Boolean(options.lowComplexity);
  const lgBackdrop = options.lgBackdrop || {};
  const rootOffsetX = lgBackdrop.rootOffsetX || 0;
  const rootOffsetY = lgBackdrop.rootOffsetY || 0;

  const localBox = computeObjectLocalTightBox(obj, doc);
  const padMargin = Math.max(40, Math.ceil(cfg.blur * 2 + cfg.refraction * (1.4 + 0.35 * (cfg.edgeRefraction ?? 1.6)) + cfg.shadowBlur * 2 + Math.abs(cfg.shadowOffsetY) + 32));
  const paddedFilterBox = {
    minX: localBox.minX - padMargin,
    minY: localBox.minY - padMargin,
    width: localBox.width + padMargin * 2,
    height: localBox.height + padMargin * 2,
  };

  const lensMapDataUrl = cfg.refraction > 0.2
    ? (lowComplexity
        ? getCachedGlassLensNormalMapDataUrl(obj, doc, localBox, true)
        : buildGlassLensNormalMapDataUrl(obj, doc, localBox))
    : null;
  const filterSpec = buildLiquidGlassFilterSpec(cfg, localBox, lowComplexity, { lensMapDataUrl });
  const shadowSpec = cfg.shadowOpacity > 0.01
    ? buildShadowFilterSpec(cfg, {
        filterUnits: 'userSpaceOnUse',
        x: paddedFilterBox.minX,
        y: paddedFilterBox.minY,
        width: paddedFilterBox.width,
        height: paddedFilterBox.height,
      })
    : null;

  const specEnds = computeSpecularGradientEndpoints(cfg.specularAngle);
  const rimEnds = computeSpecularGradientEndpoints(cfg.specularAngle);

  const worldMat = lgBackdrop.objectWorldMatrix || computeCumulativeWorldMatrix(obj, doc, rootOffsetX, rootOffsetY);
  const invWorldMat = invertAffineMatrix(worldMat);

  const artboards = Array.isArray(lgBackdrop.artboards) && lgBackdrop.artboards.length > 0
    ? lgBackdrop.artboards
    : (doc?.artboards || []).map((a) => ({
        x: (a.x || 0) - rootOffsetX,
        y: (a.y || 0) - rootOffsetY,
        width: a.width || 800,
        height: a.height || 600,
        background: a.background || '#FFFFFF',
      }));

  const priorEntries = Array.isArray(lgBackdrop.priorEntries) ? lgBackdrop.priorEntries : [];
  const lightingStages = Array.isArray(lgBackdrop.lightingStages)
    ? lgBackdrop.lightingStages
    : (lgBackdrop.lightingStage ? [lgBackdrop.lightingStage] : []);
  const glassZ = Number.isFinite(lgBackdrop.glassZ) ? lgBackdrop.glassZ : Infinity;
  const refractedLights = !lowComplexity && (cfg.lightRefraction ?? 0.85) > 0.02
    ? computeRefractedBackgroundLights(obj, doc, {
        rootOffsetX,
        rootOffsetY,
        localBox,
        worldMat,
        invWorldMat,
        lgBackdrop,
      })
    : { sources: [], lobes: [], causticArcs: [] };

  const geom = getGeometryDescriptor(obj, doc);

  const dispFilterSpec = cfg.dispersion > 0.02 && geom.mode !== 'text'
    ? {
        filterAttrs: {
          filterUnits: 'userSpaceOnUse',
          x: Number((localBox.minX - 24).toFixed(2)),
          y: Number((localBox.minY - 24).toFixed(2)),
          width: Number((localBox.width + 48).toFixed(2)),
          height: Number((localBox.height + 48).toFixed(2)),
          'color-interpolation-filters': 'sRGB',
        },
        primitives: [
          { tag: 'feGaussianBlur', attrs: { in: 'SourceGraphic', stdDeviation: 1.35, result: 'lg_disp_soft' } },
        ],
      }
    : null;

  const zoneMaxTemp = (cfg.heatZones || []).reduce((mx, z) => Math.max(mx, z.temp || 0), cfg.temperature ?? 20);
  const thermalState = computeGlassThermalState(cfg.temperature ?? 20);
  const peakThermalState = computeGlassThermalState(zoneMaxTemp);

  const heatAuraFilterSpec = peakThermalState.glowIntensity > 0.015 && !lowComplexity
    ? {
        filterAttrs: {
          filterUnits: 'userSpaceOnUse',
          x: Number((localBox.minX - peakThermalState.auraBlur * 2.6 - 24).toFixed(2)),
          y: Number((localBox.minY - peakThermalState.auraBlur * 2.6 - 24).toFixed(2)),
          width: Number((localBox.width + peakThermalState.auraBlur * 5.2 + 48).toFixed(2)),
          height: Number((localBox.height + peakThermalState.auraBlur * 5.2 + 48).toFixed(2)),
          'color-interpolation-filters': 'sRGB',
        },
        primitives: [
          { tag: 'feGaussianBlur', attrs: { in: 'SourceGraphic', stdDeviation: peakThermalState.auraBlur, result: 'lg_heat_aura_b' } },
        ],
      }
    : null;

  return {
    cfg,
    lowComplexity,
    localBox,
    filterSpec,
    shadowSpec,
    dispFilterSpec,
    heatAuraFilterSpec,
    thermalState,
    peakThermalState,
    specEnds,
    rimEnds,
    invWorldTransform: formatSvgMatrix(invWorldMat, 5),
    artboards,
    canvasBgColor: lgBackdrop.canvasBgColor || artboards[0]?.background || '#0C0E14',
    priorEntries,
    lightingStages,
    glassZ,
    refractedLights,
    geom,
    ids: {
      clipId: `lgclip_${idBase}`,
      fltId: `lgflt_${idBase}`,
      shFltId: `lgsh_${idBase}`,
      dispFltId: `lgdisp_${idBase}`,
      specGradId: `lgspec_${idBase}`,
      rimGradId: `lgrim_${idBase}`,
      heatAuraFltId: `lghtaura_${idBase}`,
      heatCoreGradId: `lghtcore_${idBase}`,
    },
  };
}

function buildThermalOverlaySpecs(cfg, thermalState, localBox, geom, ids, idBase, allocId = null) {
  const gradSpecs = [];
  const insideSpecs = [];
  const hotZones = (cfg.heatZones || []).filter((z) => (z.temp || 0) >= 505);
  const mkId = (suffix) => (allocId ? allocId(`${idBase}_${suffix}`, 'lght') : `${idBase}_${suffix}`);

  // 1. Uniform molten blackbody glow gradient when whole object is heated >= 505 °C
  if (thermalState.glowIntensity > 0.01) {
    const coreOp = Number(Math.min(0.92, 0.24 + thermalState.glowIntensity * 0.72).toFixed(3));
    const midOp = Number(Math.min(0.84, 0.16 + thermalState.glowIntensity * 0.62).toFixed(3));
    const outerOp = Number(Math.min(0.55, 0.08 + thermalState.glowIntensity * 0.42).toFixed(3));
    gradSpecs.push({
      tag: 'radialGradient',
      attrs: {
        id: ids.heatCoreGradId,
        cx: '50%',
        cy: '50%',
        r: '64%',
      },
      children: [
        { tag: 'stop', attrs: { offset: '0%', 'stop-color': thermalState.coreHex, 'stop-opacity': coreOp } },
        { tag: 'stop', attrs: { offset: '55%', 'stop-color': thermalState.midHex, 'stop-opacity': midOp } },
        { tag: 'stop', attrs: { offset: '100%', 'stop-color': thermalState.outerHex, 'stop-opacity': outerOp } },
      ],
    });

    if (geom.mode === 'vector') {
      geom.shapes.forEach((sh) => {
        insideSpecs.push({
          tag: sh.kind === 'rect' ? 'rect' : 'path',
          attrs: sh.kind === 'rect'
            ? {
                x: sh.x,
                y: sh.y,
                width: sh.width,
                height: sh.height,
                transform: sh.transform,
                fill: `url(#${ids.heatCoreGradId})`,
                stroke: 'none',
              }
            : {
                d: sh.d,
                'fill-rule': sh.fillRule,
                transform: sh.transform,
                fill: `url(#${ids.heatCoreGradId})`,
                stroke: 'none',
              },
        });
      });
      if (thermalState.glowIntensity > 0.08) {
        geom.shapes.forEach((sh) => {
          insideSpecs.push({
            tag: sh.kind === 'rect' ? 'rect' : 'path',
            attrs: sh.kind === 'rect'
              ? {
                  x: sh.x,
                  y: sh.y,
                  width: sh.width,
                  height: sh.height,
                  transform: sh.transform,
                  fill: 'none',
                  stroke: thermalState.coreHex,
                  'stroke-width': Number((3.5 + thermalState.glowIntensity * 8).toFixed(2)),
                  'stroke-opacity': Number(Math.min(0.82, thermalState.glowIntensity * 0.78).toFixed(3)),
                }
              : {
                  d: sh.d,
                  'fill-rule': sh.fillRule,
                  transform: sh.transform,
                  fill: 'none',
                  stroke: thermalState.coreHex,
                  'stroke-width': Number((3.5 + thermalState.glowIntensity * 8).toFixed(2)),
                  'stroke-opacity': Number(Math.min(0.82, thermalState.glowIntensity * 0.78).toFixed(3)),
                },
          });
        });
      }
    } else {
      insideSpecs.push({
        tag: 'rect',
        attrs: {
          x: localBox.minX - 20,
          y: localBox.minY - 20,
          width: localBox.width + 40,
          height: localBox.height + 40,
          fill: `url(#${ids.heatCoreGradId})`,
        },
      });
    }
  }

  // 2. Localized torch-heated radial zones
  const maxDim = Math.max(20, localBox.width, localBox.height);
  hotZones.forEach((zone, idx) => {
    const zState = computeGlassThermalState(zone.temp);
    if (zState.glowIntensity <= 0.01) return;
    const zId = mkId(`hz_${idx}`);
    const zx = Number((localBox.minX + zone.nx * localBox.width).toFixed(2));
    const zy = Number((localBox.minY + zone.ny * localBox.height).toFixed(2));
    const zr = Number(Math.max(12, zone.radiusNorm * maxDim).toFixed(2));
    const zCoreOp = Number(Math.min(0.95, 0.30 + zState.glowIntensity * 0.68).toFixed(3));
    const zMidOp = Number(Math.min(0.75, 0.14 + zState.glowIntensity * 0.56).toFixed(3));

    gradSpecs.push({
      tag: 'radialGradient',
      attrs: {
        id: zId,
        gradientUnits: 'userSpaceOnUse',
        cx: zx,
        cy: zy,
        r: zr,
      },
      children: [
        { tag: 'stop', attrs: { offset: '0%', 'stop-color': zState.coreHex, 'stop-opacity': zCoreOp } },
        { tag: 'stop', attrs: { offset: '42%', 'stop-color': zState.midHex, 'stop-opacity': zMidOp } },
        { tag: 'stop', attrs: { offset: '78%', 'stop-color': zState.outerHex, 'stop-opacity': Number((zMidOp * 0.35).toFixed(3)) } },
        { tag: 'stop', attrs: { offset: '100%', 'stop-color': zState.outerHex, 'stop-opacity': 0 } },
      ],
    });
    insideSpecs.push({
      tag: 'circle',
      attrs: {
        cx: zx,
        cy: zy,
        r: zr,
        fill: `url(#${zId})`,
      },
    });
  });

  return { gradSpecs, insideSpecs };
}

function buildRefractedLightLayerNodes(refractedLights, idBase, allocId = null) {
  const gradSpecs = [];
  const contentSpecs = [];
  if (!refractedLights || (!refractedLights.lobes?.length && !refractedLights.causticArcs?.length)) {
    return { gradSpecs, contentSpecs };
  }

  const mkId = (suffix) => (allocId ? allocId(`${idBase}_${suffix}`, 'lgrl') : `${idBase}_${suffix}`);

  (refractedLights.lobes || []).forEach((lobe, idx) => {
    const gid = mkId(`lobe_${idx}`);
    const rx = Math.max(4, lobe.rx || 24);
    const ry = Math.max(4, lobe.ry || 18);
    const aspectY = Number((ry / rx).toFixed(4));
    gradSpecs.push({
      tag: 'radialGradient',
      attrs: {
        id: gid,
        gradientUnits: 'userSpaceOnUse',
        cx: 0,
        cy: 0,
        fx: Number((rx * 0.14).toFixed(2)),
        fy: 0,
        r: rx,
        'data-lg-dyn-grad': idBase,
      },
      children: [
        { tag: 'stop', attrs: { offset: '0%', 'stop-color': lobe.coreHex || '#FFFFFF', 'stop-opacity': lobe.opacity } },
        { tag: 'stop', attrs: { offset: '44%', 'stop-color': lobe.outerHex || '#FFFFFF', 'stop-opacity': Number((lobe.opacity * 0.48).toFixed(3)) } },
        { tag: 'stop', attrs: { offset: '100%', 'stop-color': lobe.outerHex || '#FFFFFF', 'stop-opacity': 0 } },
      ],
    });
    contentSpecs.push({
      tag: 'g',
      attrs: {
        transform: `translate(${lobe.cx}, ${lobe.cy}) rotate(${lobe.angleDeg || 0}) scale(1, ${aspectY})`,
      },
      children: [
        { tag: 'circle', attrs: { cx: 0, cy: 0, r: rx, fill: `url(#${gid})` } },
      ],
    });
  });

  (refractedLights.causticArcs || []).forEach((arc, idx) => {
    const cid = mkId(`arc_${idx}`);
    const rx = Math.max(4, arc.rx || 22);
    const ry = Math.max(4, arc.ry || 14);
    const aspectY = Number((ry / rx).toFixed(4));
    gradSpecs.push({
      tag: 'radialGradient',
      attrs: {
        id: cid,
        gradientUnits: 'userSpaceOnUse',
        cx: 0,
        cy: 0,
        fx: Number((rx * 0.34).toFixed(2)),
        fy: 0,
        r: rx,
        'data-lg-dyn-grad': idBase,
      },
      children: [
        { tag: 'stop', attrs: { offset: '0%', 'stop-color': arc.colorHex || '#FFFFFF', 'stop-opacity': arc.opacity } },
        { tag: 'stop', attrs: { offset: '54%', 'stop-color': arc.edgeHex || '#FFFFFF', 'stop-opacity': Number((arc.opacity * 0.56).toFixed(3)) } },
        { tag: 'stop', attrs: { offset: '100%', 'stop-color': arc.edgeHex || '#FFFFFF', 'stop-opacity': 0 } },
      ],
    });

    if ((arc.dispersionOpacity || 0) > 0.02 && (arc.dispersionOffset || 0) > 0.25) {
      const angRad = ((arc.angleDeg || 0) * Math.PI) / 180;
      const px = Number((-Math.sin(angRad) * arc.dispersionOffset * 1.25).toFixed(2));
      const py = Number((Math.cos(angRad) * arc.dispersionOffset * 1.25).toFixed(2));
      const cDispId = mkId(`arcc_${idx}`);
      const mDispId = mkId(`arcm_${idx}`);
      gradSpecs.push({
        tag: 'radialGradient',
        attrs: { id: cDispId, gradientUnits: 'userSpaceOnUse', cx: 0, cy: 0, r: rx, 'data-lg-dyn-grad': idBase },
        children: [
          { tag: 'stop', attrs: { offset: '0%', 'stop-color': '#22D3EE', 'stop-opacity': arc.dispersionOpacity } },
          { tag: 'stop', attrs: { offset: '68%', 'stop-color': '#38BDF8', 'stop-opacity': Number((arc.dispersionOpacity * 0.34).toFixed(3)) } },
          { tag: 'stop', attrs: { offset: '100%', 'stop-color': '#38BDF8', 'stop-opacity': 0 } },
        ],
      });
      gradSpecs.push({
        tag: 'radialGradient',
        attrs: { id: mDispId, gradientUnits: 'userSpaceOnUse', cx: 0, cy: 0, r: rx, 'data-lg-dyn-grad': idBase },
        children: [
          { tag: 'stop', attrs: { offset: '0%', 'stop-color': '#F43F5E', 'stop-opacity': Number((arc.dispersionOpacity * 0.94).toFixed(3)) } },
          { tag: 'stop', attrs: { offset: '68%', 'stop-color': '#EC4899', 'stop-opacity': Number((arc.dispersionOpacity * 0.32).toFixed(3)) } },
          { tag: 'stop', attrs: { offset: '100%', 'stop-color': '#F472B6', 'stop-opacity': 0 } },
        ],
      });
      contentSpecs.push({
        tag: 'g',
        attrs: { transform: `translate(${Number((arc.cx - px).toFixed(2))}, ${Number((arc.cy - py).toFixed(2))}) rotate(${arc.angleDeg || 0}) scale(1, ${aspectY})` },
        children: [{ tag: 'circle', attrs: { cx: 0, cy: 0, r: rx, fill: `url(#${cDispId})` } }],
      });
      contentSpecs.push({
        tag: 'g',
        attrs: { transform: `translate(${Number((arc.cx + px).toFixed(2))}, ${Number((arc.cy + py).toFixed(2))}) rotate(${arc.angleDeg || 0}) scale(1, ${aspectY})` },
        children: [{ tag: 'circle', attrs: { cx: 0, cy: 0, r: rx, fill: `url(#${mDispId})` } }],
      });
      if (arc.dispersionOpacity > 0.14) {
        const vDispId = mkId(`arcv_${idx}`);
        gradSpecs.push({
          tag: 'radialGradient',
          attrs: { id: vDispId, gradientUnits: 'userSpaceOnUse', cx: 0, cy: 0, r: rx, 'data-lg-dyn-grad': idBase },
          children: [
            { tag: 'stop', attrs: { offset: '0%', 'stop-color': '#A855F7', 'stop-opacity': Number((arc.dispersionOpacity * 0.72).toFixed(3)) } },
            { tag: 'stop', attrs: { offset: '68%', 'stop-color': '#818CF8', 'stop-opacity': Number((arc.dispersionOpacity * 0.24).toFixed(3)) } },
            { tag: 'stop', attrs: { offset: '100%', 'stop-color': '#818CF8', 'stop-opacity': 0 } },
          ],
        });
        contentSpecs.push({
          tag: 'g',
          attrs: { transform: `translate(${Number((arc.cx - px * 1.45).toFixed(2))}, ${Number((arc.cy - py * 1.45).toFixed(2))}) rotate(${arc.angleDeg || 0}) scale(1, ${aspectY})` },
          children: [{ tag: 'circle', attrs: { cx: 0, cy: 0, r: rx, fill: `url(#${vDispId})` } }],
        });
      }
    }

    contentSpecs.push({
      tag: 'g',
      attrs: {
        transform: `translate(${arc.cx}, ${arc.cy}) rotate(${arc.angleDeg || 0}) scale(1, ${aspectY})`,
      },
      children: [
        { tag: 'circle', attrs: { cx: 0, cy: 0, r: rx, fill: `url(#${cid})` } },
      ],
    });
  });

  return { gradSpecs, contentSpecs };
}

/**
 * Updates only the refracted light lobes & opposite-rim caustic crescents inside an existing
 * Liquid Glass DOM node during live move/rotate/resize dragging without rebuilding PNG normal maps.
 */
export function refreshLiquidGlassLightOverlayDom(hostG, obj, doc, options = {}) {
  if (!hostG || !hasActiveLiquidGlass(obj)) return false;
  const defs = hostG.querySelector('defs');
  const layerG = hostG.querySelector(`[data-lg-light-layer="${obj.id}"]`);
  if (!defs || !layerG) return false;

  const cfg = normalizeLiquidGlassConfig(obj.liquidGlass);
  const rootOffsetX = options.rootOffsetX || 0;
  const rootOffsetY = options.rootOffsetY || 0;
  const refracted = (cfg.lightRefraction ?? 0.85) > 0.02
    ? computeRefractedBackgroundLights(obj, doc, { rootOffsetX, rootOffsetY, ...options })
    : { sources: [], lobes: [], causticArcs: [] };

  const hasNewContent = (refracted.lobes?.length || 0) > 0 || (refracted.causticArcs?.length || 0) > 0;
  if (!hasNewContent && layerG.childNodes.length === 0) {
    return true;
  }

  defs.querySelectorAll(`[data-lg-dyn-grad="${obj.id}"]`).forEach((n) => n.remove());
  if (!hasNewContent) {
    if (typeof layerG.replaceChildren === 'function') {
      layerG.replaceChildren();
    } else {
      layerG.innerHTML = '';
    }
    return true;
  }
  const { gradSpecs, contentSpecs } = buildRefractedLightLayerNodes(refracted, obj.id);
  gradSpecs.forEach((gs) => defs.appendChild(domSpecNode(gs)));
  const domNodes = contentSpecs.map(domSpecNode);
  if (typeof layerG.replaceChildren === 'function') {
    layerG.replaceChildren(...domNodes);
  } else {
    layerG.innerHTML = '';
    domNodes.forEach((n) => layerG.appendChild(n));
  }
  return true;
}

/**
 * Renders an editable Liquid Glass object into live SVG DOM nodes (appended to host <g>).
 */
export function appendLiquidGlassDomNodes(hostG, obj, doc, context = {}) {
  if (!hasActiveLiquidGlass(obj)) return false;
  const {
    lowComplexity = false,
    lgBackdrop = {},
    fillAttr = 'none',
    fillOpacityVal = 1,
    resolvedStrokeColor = '#E2E8F0',
    dashArray,
    startMarkerId,
    endMarkerId,
    renderKeepOriginalContent,
    renderTextShadowedStroke,
  } = context;

  const d = prepareLiquidGlassDescriptors(obj, doc, obj.id, { lowComplexity, lgBackdrop });
  const { cfg, ids, geom, localBox, filterSpec, shadowSpec, dispFilterSpec, heatAuraFilterSpec, thermalState, peakThermalState, specEnds, rimEnds } = d;

  // 1. Defs for Liquid Glass (ClipPath, Optical Filter, Outer Shadow Filter, Dispersion Feather, Specular & Rim Gradients)
  const defs = svgEl('defs');

  // ClipPath
  const clipEl = svgEl('clipPath', { id: ids.clipId });
  if (geom.mode === 'text') {
    geom.textSpecs.forEach((ts) => {
      clipEl.appendChild(svgEl('text', ts.attrs, ts.textContent));
    });
  } else {
    geom.shapes.forEach((sh) => clipEl.appendChild(renderShapeDom(sh)));
  }
  defs.appendChild(clipEl);

  // Backdrop Filter
  const fltEl = svgEl('filter', { id: ids.fltId, ...filterSpec.filterAttrs });
  filterSpec.primitives.forEach((p) => fltEl.appendChild(domSpecNode(p)));
  defs.appendChild(fltEl);

  // Outer-Only Shadow Filter
  if (shadowSpec) {
    const shEl = svgEl('filter', { id: ids.shFltId, ...shadowSpec.filterAttrs });
    shadowSpec.primitives.forEach((p) => shEl.appendChild(domSpecNode(p)));
    defs.appendChild(shEl);
  }

  // Soft Chromatic Edge Dispersion Feather Filter
  if (!lowComplexity && dispFilterSpec) {
    const dispEl = svgEl('filter', { id: ids.dispFltId, ...dispFilterSpec.filterAttrs });
    dispFilterSpec.primitives.forEach((p) => dispEl.appendChild(domSpecNode(p)));
    defs.appendChild(dispEl);
  }

  // Radiative Thermal Heat Aura Filter (525..3000 °C)
  if (heatAuraFilterSpec) {
    const auraEl = svgEl('filter', { id: ids.heatAuraFltId, ...heatAuraFilterSpec.filterAttrs });
    heatAuraFilterSpec.primitives.forEach((p) => auraEl.appendChild(domSpecNode(p)));
    defs.appendChild(auraEl);
  }

  // Directional Specular Gloss Gradient
  const si = cfg.specularIntensity;
  const specGrad = svgEl('linearGradient', { id: ids.specGradId, ...specEnds }, [
    svgEl('stop', { offset: '0%', 'stop-color': '#FFFFFF', 'stop-opacity': Number((0.56 * si).toFixed(3)) }),
    svgEl('stop', { offset: '26%', 'stop-color': '#FFFFFF', 'stop-opacity': Number((0.14 * si).toFixed(3)) }),
    svgEl('stop', { offset: '55%', 'stop-color': '#FFFFFF', 'stop-opacity': 0 }),
    svgEl('stop', { offset: '82%', 'stop-color': '#FFFFFF', 'stop-opacity': Number((0.04 * si).toFixed(3)) }),
    svgEl('stop', { offset: '100%', 'stop-color': '#FFFFFF', 'stop-opacity': Number((0.28 * si).toFixed(3)) }),
  ]);
  defs.appendChild(specGrad);

  // Caustic Inner Rim Gradient
  const rimGrad = svgEl('linearGradient', { id: ids.rimGradId, ...rimEnds }, [
    svgEl('stop', { offset: '0%', 'stop-color': '#FFFFFF', 'stop-opacity': 0.95 }),
    svgEl('stop', { offset: '36%', 'stop-color': '#FFFFFF', 'stop-opacity': 0.25 }),
    svgEl('stop', { offset: '68%', 'stop-color': '#FFFFFF', 'stop-opacity': 0.12 }),
    svgEl('stop', { offset: '100%', 'stop-color': '#FFFFFF', 'stop-opacity': 0.65 }),
  ]);
  defs.appendChild(rimGrad);

  const rainbowGradId = `lgrb_${obj.id}`;
  if (cfg.rainbowEnabled && cfg.dispersion > 0.02) {
    const rbStops = generateRainbowSpectrumStops(cfg);
    const rbGrad = svgEl('linearGradient', {
      id: rainbowGradId,
      x1: '0%', y1: '0%', x2: '100%', y2: '100%',
    }, rbStops.map((s) => svgEl('stop', { offset: `${(s.offset * 100).toFixed(2)}%`, 'stop-color': s.hex })));
    defs.appendChild(rbGrad);
  }

  const refractedLayer = buildRefractedLightLayerNodes(d.refractedLights, obj.id);
  refractedLayer.gradSpecs.forEach((gs) => defs.appendChild(domSpecNode(gs)));

  const thermalOverlay = buildThermalOverlaySpecs(cfg, thermalState, localBox, geom, ids, obj.id);
  thermalOverlay.gradSpecs.forEach((gs) => defs.appendChild(domSpecNode(gs)));

  // Non-filtered flat silhouette in <defs> so subsequent Liquid Glass objects can refract this glass in O(N) linear time instead of O(2^N) recursion
  const flatProxyId = `sc_lgflat_${obj.id}`;
  const flatProxyG = svgEl('g', { id: flatProxyId, style: { pointerEvents: 'none' } });
  const flatTintOp = Number(Math.max(0.14, Math.min(0.65, cfg.tintOpacity + 0.08)).toFixed(3));
  if (geom.mode === 'text') {
    geom.textSpecs.forEach((ts) => {
      flatProxyG.appendChild(svgEl('text', {
        ...ts.attrs,
        fill: cfg.tintColor || '#FFFFFF',
        'fill-opacity': flatTintOp,
        stroke: cfg.edgeColor || '#FFFFFF',
        'stroke-width': Math.max(0.75, cfg.edgeThickness || 1),
        'stroke-opacity': Number((cfg.edgeOpacity * 0.65).toFixed(3)),
      }, ts.textContent));
    });
  } else {
    geom.shapes.forEach((sh) => {
      flatProxyG.appendChild(renderShapeDom(sh, {
        fill: cfg.tintColor || '#FFFFFF',
        'fill-opacity': flatTintOp,
        stroke: cfg.edgeColor || '#FFFFFF',
        'stroke-width': Math.max(0.75, cfg.edgeThickness || 1),
        'stroke-opacity': Number((cfg.edgeOpacity * 0.65).toFixed(3)),
      }));
    });
  }
  defs.appendChild(flatProxyG);

  hostG.appendChild(defs);

  // 2. Outer-only Elevation Drop Shadow (underneath glass)
  if (shadowSpec) {
    const shGroup = svgEl('g', { filter: `url(#${ids.shFltId})`, style: { pointerEvents: 'none' } });
    if (geom.mode === 'text') {
      geom.textSpecs.forEach((ts) => {
        shGroup.appendChild(svgEl('text', { ...ts.attrs, fill: '#000000', stroke: 'none' }, ts.textContent));
      });
    } else {
      geom.shapes.forEach((sh) => {
        shGroup.appendChild(renderShapeDom(sh, {
          fill: '#000000',
          stroke: '#000000',
          'stroke-width': Math.max(1, cfg.edgeThickness),
        }));
      });
    }
    hostG.appendChild(shGroup);
  }

  // 2b. Outer Radiative Blackbody Heat Aura (when heated >= 525 °C)
  if (heatAuraFilterSpec && peakThermalState.glowIntensity > 0.015) {
    const auraGroup = svgEl('g', {
      filter: `url(#${ids.heatAuraFltId})`,
      style: { mixBlendMode: 'screen', pointerEvents: 'none' },
      opacity: peakThermalState.auraOpacity,
    });
    if (geom.mode === 'text') {
      geom.textSpecs.forEach((ts) => {
        auraGroup.appendChild(svgEl('text', { ...ts.attrs, fill: peakThermalState.auraHex, stroke: peakThermalState.auraHex, 'stroke-width': 3 }, ts.textContent));
      });
    } else {
      geom.shapes.forEach((sh) => {
        auraGroup.appendChild(renderShapeDom(sh, {
          fill: peakThermalState.auraHex,
          stroke: peakThermalState.coreHex,
          'stroke-width': Math.max(2, cfg.edgeThickness * 2),
        }));
      });
    }
    hostG.appendChild(auraGroup);
  }

  // 3. Clipped Optical Glass Stack
  const clippedG = svgEl('g', { 'clip-path': `url(#${ids.clipId})`, 'data-lg-clip': obj.id });

  // 3a. Optical Backdrop (Canvas base rect + World Space artboards, prior objects & behind-glass 2D lighting)
  const backdropWorldG = svgEl('g', {
    'data-lg-world': obj.id,
    transform: d.invWorldTransform,
    style: { isolation: 'isolate' },
  });
  d.artboards.forEach((art) => {
    backdropWorldG.appendChild(svgEl('rect', {
      x: art.x,
      y: art.y,
      width: art.width,
      height: art.height,
      fill: art.background || '#FFFFFF',
    }));
  });
  d.priorEntries.forEach((entry) => {
    if (!entry?.nodeId) return;
    // Prevent O(2^N) exponential SVG filter recursion: reference flat non-filtered proxy for prior Liquid Glass objects when supplied
    const targetRefId = entry.flatNodeId || entry.nodeId;
    if (entry.skipInBackdrop) return;
    const useEl = svgEl('use', {
      href: `#${targetRefId}`,
      transform: entry.extraTransform || undefined,
    });
    const needsLayerWrap = (entry.layerOpacity !== undefined && entry.layerOpacity < 0.9999)
      || (entry.layerBlendMode && entry.layerBlendMode !== 'normal');
    if (needsLayerWrap) {
      backdropWorldG.appendChild(svgEl('g', {
        opacity: entry.layerOpacity ?? 1,
        style: entry.layerBlendMode && entry.layerBlendMode !== 'normal' ? { mixBlendMode: entry.layerBlendMode } : undefined,
      }, [useEl]));
    } else {
      backdropWorldG.appendChild(useEl);
    }
  });
  d.lightingStages.forEach((stage) => {
    if (!stage?.artboard) return;
    if ((stage.ambientOpacity || 0) > 0.004 && stage.ambientMaskId) {
      backdropWorldG.appendChild(svgEl('rect', {
        x: stage.artboard.x,
        y: stage.artboard.y,
        width: stage.artboard.width,
        height: stage.artboard.height,
        fill: stage.ambientColor || '#05070E',
        opacity: Number(stage.ambientOpacity.toFixed(3)),
        mask: `url(#${stage.ambientMaskId})`,
      }));
    }
    const behindFields = (stage.fields || []).filter((lf) => (lf.effectiveLightZ ?? 0) < d.glassZ);
    if (behindFields.length > 0) {
      const addScreenG = svgEl('g', { style: { mixBlendMode: 'screen' } });
      behindFields.forEach((lf) => {
        if (lf.additiveDefId) addScreenG.appendChild(svgEl('use', { href: `#${lf.additiveDefId}` }));
      });
      if (addScreenG.childNodes.length > 0) backdropWorldG.appendChild(addScreenG);
    }
  });

  const filterHostG = svgEl('g', { filter: `url(#${ids.fltId})` }, [
    // Always-opaque fallback background in local filter space prevents edge alpha darkening when dragged anywhere
    svgEl('rect', {
      x: filterSpec.worldPadBounds.x,
      y: filterSpec.worldPadBounds.y,
      width: filterSpec.worldPadBounds.width,
      height: filterSpec.worldPadBounds.height,
      fill: d.canvasBgColor,
    }),
    backdropWorldG,
  ]);
  clippedG.appendChild(filterHostG);

  // 3b. Optional Original Object Fill Underneath Surface Sheen
  if (cfg.keepObjectFill) {
    if (typeof renderKeepOriginalContent === 'function') {
      const origNodes = renderKeepOriginalContent();
      if (Array.isArray(origNodes)) origNodes.forEach((n) => n && clippedG.appendChild(n));
      else if (origNodes) clippedG.appendChild(origNodes);
    } else if ((obj.kind === 'shape' || obj.kind === 'path') && fillAttr !== 'none') {
      geom.shapes.forEach((sh) => {
        clippedG.appendChild(renderShapeDom(sh, {
          fill: fillAttr,
          'fill-opacity': fillOpacityVal,
          stroke: 'none',
        }));
      });
    }
  }

  // 3c. Translucent Glass Body Tint + Directional Specular Highlight
  const fullCoverRect = {
    x: localBox.minX - 60,
    y: localBox.minY - 60,
    width: localBox.width + 120,
    height: localBox.height + 120,
  };

  if (cfg.tintOpacity > 0.005) {
    if (geom.mode === 'vector') {
      geom.shapes.forEach((sh) => {
        clippedG.appendChild(renderShapeDom(sh, {
          fill: cfg.tintColor,
          'fill-opacity': cfg.tintOpacity,
          stroke: 'none',
        }));
      });
    } else {
      clippedG.appendChild(svgEl('rect', {
        ...fullCoverRect,
        fill: cfg.tintColor,
        'fill-opacity': cfg.tintOpacity,
      }));
    }
  }

  if (cfg.specularIntensity > 0.01) {
    if (geom.mode === 'vector') {
      geom.shapes.forEach((sh) => {
        clippedG.appendChild(renderShapeDom(sh, {
          fill: `url(#${ids.specGradId})`,
          stroke: 'none',
        }));
      });
    } else {
      clippedG.appendChild(svgEl('rect', {
        ...fullCoverRect,
        fill: `url(#${ids.specGradId})`,
      }));
    }
  }

  // 3d. Chromatic Edge Dispersion (Feathered optical RGB prismatic rim anchored inside edge bevel)
  if (!lowComplexity && dispFilterSpec && cfg.dispersion > 0.02 && geom.mode !== 'text') {
    const dispOpacityA = Number(Math.min(0.56, 0.44 * cfg.dispersion).toFixed(3));
    const dispOpacityB = Number(Math.min(0.48, 0.38 * cfg.dispersion).toFixed(3));
    const dispOpacityC = Number(Math.min(0.36, 0.28 * cfg.dispersion).toFixed(3));
    const dispW = Number(Math.max(2.6, cfg.edgeThickness + 2.2 + cfg.dispersion * 1.2).toFixed(2));
    const rimScale = 1.0 + Math.min(1.6, (cfg.refraction / 50) * 0.65 + cfg.dispersion * 0.45 + ((cfg.edgeRefraction ?? 1.6) - 1) * 0.18);
    const dxRim = Number(Math.min(dispW * 0.42, 0.95 * rimScale).toFixed(2));
    const dyRim = Number(Math.min(dispW * 0.38, 0.80 * rimScale).toFixed(2));
    const vxRim = Number(Math.min(dispW * 0.50, dxRim * 1.22).toFixed(2));
    const vyRim = Number(Math.min(dispW * 0.40, dyRim * 0.65).toFixed(2));
    const dispGroup = svgEl('g', {
      filter: `url(#${ids.dispFltId})`,
      style: { mixBlendMode: 'screen', pointerEvents: 'none' },
    });
    geom.shapes.forEach((sh) => {
      if (cfg.rainbowEnabled) {
        const rbSpread = Math.max(0.2, Math.min(4.0, Number(cfg.rainbowSpread) || 1.8));
        dispGroup.appendChild(renderShapeDom(sh, {
          fill: `url(#${rainbowGradId})`,
          'fill-opacity': Number(Math.min(0.42, (0.10 + rbSpread * 0.06) * cfg.dispersion).toFixed(3)),
          stroke: `url(#${rainbowGradId})`,
          'stroke-width': Number((dispW * (1.6 + rbSpread * 1.45)).toFixed(2)),
          'stroke-opacity': Number(Math.min(0.92, (0.48 + rbSpread * 0.14) * cfg.dispersion).toFixed(3)),
        }));
      } else {
        dispGroup.appendChild(renderShapeDom(sh, {
          fill: 'none',
          stroke: '#22D3EE',
          'stroke-width': dispW,
          'stroke-opacity': dispOpacityA,
          transform: sh.transform ? `translate(${-dxRim}, ${-dyRim}) ${sh.transform}` : `translate(${-dxRim}, ${-dyRim})`,
        }));
        dispGroup.appendChild(renderShapeDom(sh, {
          fill: 'none',
          stroke: '#F43F5E',
          'stroke-width': dispW,
          'stroke-opacity': dispOpacityB,
          transform: sh.transform ? `translate(${dxRim}, ${dyRim}) ${sh.transform}` : `translate(${dxRim}, ${dyRim})`,
        }));
        if (cfg.dispersion > 0.35) {
          dispGroup.appendChild(renderShapeDom(sh, {
            fill: 'none',
            stroke: '#A855F7',
            'stroke-width': Number((dispW * 0.88).toFixed(2)),
            'stroke-opacity': dispOpacityC,
            transform: sh.transform ? `translate(${-vxRim}, ${vyRim}) ${sh.transform}` : `translate(${-vxRim}, ${vyRim})`,
          }));
        }
      }
    });
    clippedG.appendChild(dispGroup);
  }

  // 3e. Inner Caustic Specular Rim Glow (clipped inside perimeter -> crisp glass bevel)
  if (cfg.innerGlow > 0.01 && geom.mode !== 'text') {
    const rimW = Math.max(2, cfg.edgeThickness * 2 + 2.2);
    const rimOp = Number((0.76 * cfg.innerGlow).toFixed(3));
    geom.shapes.forEach((sh) => {
      clippedG.appendChild(renderShapeDom(sh, {
        fill: 'none',
        stroke: `url(#${ids.rimGradId})`,
        'stroke-width': rimW,
        'stroke-opacity': rimOp,
        transform: sh.transform ? `translate(0.7, 0.9) ${sh.transform}` : 'translate(0.7, 0.9)',
      }));
    });
  }

  // 3f. Analytical Refracted Background Light Transmission Lobes & Opposite-Rim Caustic Crescents
  const lgLightOverlayG = svgEl('g', {
    'data-lg-light-layer': obj.id,
    style: { mixBlendMode: 'screen', pointerEvents: 'none' },
  }, refractedLayer.contentSpecs.map(domSpecNode));
  clippedG.appendChild(lgLightOverlayG);

  // 3g. Volumetric Blackbody Thermal Glow & Localized Torch Heat Spots (505..3000 °C)
  if (thermalOverlay.insideSpecs.length > 0) {
    const lgHeatOverlayG = svgEl('g', {
      'data-lg-heat-layer': obj.id,
      style: { mixBlendMode: 'screen', pointerEvents: 'none' },
    }, thermalOverlay.insideSpecs.map(domSpecNode));
    clippedG.appendChild(lgHeatOverlayG);
  }

  hostG.appendChild(clippedG);

  // 4. Outer Crisp Glass Edge Border
  if (cfg.edgeThickness > 0 && cfg.edgeOpacity > 0.005) {
    if (geom.mode === 'text') {
      geom.textSpecs.forEach((ts) => {
        hostG.appendChild(svgEl('text', {
          ...ts.attrs,
          fill: 'none',
          stroke: cfg.edgeColor,
          'stroke-width': cfg.edgeThickness,
          'stroke-opacity': cfg.edgeOpacity,
          'stroke-linejoin': 'round',
        }, ts.textContent));
      });
    } else {
      geom.shapes.forEach((sh) => {
        hostG.appendChild(renderShapeDom(sh, {
          fill: 'none',
          stroke: cfg.edgeColor,
          'stroke-width': cfg.edgeThickness,
          'stroke-opacity': cfg.edgeOpacity,
          'stroke-linejoin': 'round',
          'stroke-linecap': 'round',
        }));
      });
    }
  }

  // 5. Preserve User Custom Stroke & Markers on Top (if > 0)
  if ((obj.stroke?.width || 0) > 0 && (obj.kind === 'shape' || obj.kind === 'path')) {
    const dPath = geom.shapes[0]?.d || '';
    const hasTrim = hasActiveStrokeTrim(obj.stroke);
    const strokePathD = hasTrim ? getTrimmedObjectSvgPath(obj) : dPath;
    if (strokePathD) {
      hostG.appendChild(svgEl('path', {
        d: strokePathD,
        fill: 'none',
        stroke: resolvedStrokeColor,
        'stroke-width': obj.stroke.width,
        'stroke-opacity': obj.stroke.opacity,
        'stroke-dasharray': dashArray,
        'stroke-dashoffset': obj.stroke?.dashOffset ? obj.stroke.dashOffset : undefined,
        'stroke-linecap': obj.stroke?.lineCap || 'round',
        'stroke-linejoin': obj.stroke?.lineJoin || 'round',
        'stroke-miterlimit': obj.stroke?.miterLimit && obj.stroke.miterLimit !== 4 ? obj.stroke.miterLimit : undefined,
        'vector-effect': obj.stroke?.scaleMode === 'non-scaling' ? 'non-scaling-stroke' : undefined,
        'marker-start': startMarkerId ? `url(#${startMarkerId})` : undefined,
        'marker-end': endMarkerId ? `url(#${endMarkerId})` : undefined,
      }));
    }
  } else if ((obj.stroke?.width || 0) > 0 && obj.kind === 'image') {
    const sh = geom.shapes[0];
    if (sh) {
      hostG.appendChild(renderShapeDom(sh, {
        fill: 'none',
        stroke: resolvedStrokeColor,
        'stroke-width': obj.stroke.width,
        'stroke-opacity': obj.stroke.opacity,
        'stroke-dasharray': dashArray,
        'stroke-dashoffset': obj.stroke?.dashOffset ? obj.stroke.dashOffset : undefined,
        'stroke-linecap': obj.stroke?.lineCap || 'round',
        'stroke-linejoin': obj.stroke?.lineJoin || 'round',
      }));
    }
  } else if (typeof renderTextShadowedStroke === 'function' && obj.kind === 'text') {
    renderTextShadowedStroke(hostG);
  }

  // 6. Hit Area Layer (ensures pointer selection works cleanly over clear glass interiors)
  if (geom.mode === 'text') {
    hostG.appendChild(svgEl('rect', {
      x: localBox.minX,
      y: localBox.minY,
      width: localBox.width,
      height: localBox.height,
      fill: 'transparent',
    }));
  } else if (geom.mode === 'vector') {
    geom.shapes.forEach((sh) => {
      hostG.appendChild(renderShapeDom(sh, { fill: 'transparent', stroke: 'none' }));
    });
  } else {
    hostG.appendChild(svgEl('rect', {
      x: localBox.minX,
      y: localBox.minY,
      width: localBox.width,
      height: localBox.height,
      fill: 'transparent',
    }));
  }

  return true;
}

/**
 * Emits a featherweight SVG DOM host for a Liquid Glass object whose optical rendering
 * is handled by the GPU WebGL2 or Canvas 2D compositor. Zero <filter>, zero <use>, zero feImage.
 * Keeps pointer hit-testing, selection, vector edge borders, user strokes, and markers 100% accurate.
 */
export function appendLiquidGlassGpuHostDomNodes(hostG, obj, doc, context = {}) {
  if (!hasActiveLiquidGlass(obj)) return false;
  const {
    resolvedStrokeColor = '#E2E8F0',
    dashArray,
    startMarkerId,
    endMarkerId,
    renderTextShadowedStroke,
  } = context;

  const cfg = normalizeLiquidGlassConfig(obj.liquidGlass);
  const localBox = computeObjectLocalTightBox(obj, doc);
  const geom = getGeometryDescriptor(obj, doc);

  hostG.setAttribute('data-lg-gpu-host', obj.id);

  // Also register a tiny non-filtered flat silhouette inside <defs> for safe SVG references if needed
  const flatTintOp = Number(Math.max(0.14, Math.min(0.65, cfg.tintOpacity + 0.08)).toFixed(3));
  const flatG = svgEl('g', { id: `sc_lgflat_${obj.id}`, style: { pointerEvents: 'none' } });
  if (geom.mode === 'text') {
    geom.textSpecs.forEach((ts) => {
      flatG.appendChild(svgEl('text', {
        ...ts.attrs,
        fill: cfg.tintColor || '#FFFFFF',
        'fill-opacity': flatTintOp,
        stroke: cfg.edgeColor || '#FFFFFF',
        'stroke-width': Math.max(0.75, cfg.edgeThickness || 1),
        'stroke-opacity': Number((cfg.edgeOpacity * 0.65).toFixed(3)),
      }, ts.textContent));
    });
  } else {
    geom.shapes.forEach((sh) => {
      flatG.appendChild(renderShapeDom(sh, {
        fill: cfg.tintColor || '#FFFFFF',
        'fill-opacity': flatTintOp,
        stroke: cfg.edgeColor || '#FFFFFF',
        'stroke-width': Math.max(0.75, cfg.edgeThickness || 1),
        'stroke-opacity': Number((cfg.edgeOpacity * 0.65).toFixed(3)),
      }));
    });
  }
  hostG.appendChild(svgEl('defs', {}, [flatG]));

  // Crisp vector outer glass edge border & user stroke grouped so upperSvg renders them razor-sharp above lgGpuCanvas
  const crispG = svgEl('g', { 'data-lg-crisp-overlay': obj.id, style: { pointerEvents: 'none' } });
  if (cfg.edgeThickness > 0 && cfg.edgeOpacity > 0.005) {
    if (geom.mode === 'text') {
      geom.textSpecs.forEach((ts) => {
        crispG.appendChild(svgEl('text', {
          ...ts.attrs,
          fill: 'none',
          stroke: cfg.edgeColor,
          'stroke-width': cfg.edgeThickness,
          'stroke-opacity': cfg.edgeOpacity,
          'stroke-linejoin': 'round',
          style: { pointerEvents: 'none' },
        }, ts.textContent));
      });
    } else {
      geom.shapes.forEach((sh) => {
        crispG.appendChild(renderShapeDom(sh, {
          fill: 'none',
          stroke: cfg.edgeColor,
          'stroke-width': cfg.edgeThickness,
          'stroke-opacity': cfg.edgeOpacity,
          'stroke-linejoin': 'round',
          'stroke-linecap': 'round',
          style: { pointerEvents: 'none' },
        }));
      });
    }
  }

  // Preserve user custom stroke & markers on top
  if ((obj.stroke?.width || 0) > 0 && (obj.kind === 'shape' || obj.kind === 'path')) {
    const dPath = geom.shapes[0]?.d || '';
    const hasTrim = hasActiveStrokeTrim(obj.stroke);
    const strokePathD = hasTrim ? getTrimmedObjectSvgPath(obj) : dPath;
    if (strokePathD) {
      crispG.appendChild(svgEl('path', {
        d: strokePathD,
        fill: 'none',
        stroke: resolvedStrokeColor,
        'stroke-width': obj.stroke.width,
        'stroke-opacity': obj.stroke.opacity,
        'stroke-dasharray': dashArray,
        'stroke-dashoffset': obj.stroke?.dashOffset ? obj.stroke.dashOffset : undefined,
        'stroke-linecap': obj.stroke?.lineCap || 'round',
        'stroke-linejoin': obj.stroke?.lineJoin || 'round',
        'stroke-miterlimit': obj.stroke?.miterLimit && obj.stroke.miterLimit !== 4 ? obj.stroke.miterLimit : undefined,
        'vector-effect': obj.stroke?.scaleMode === 'non-scaling' ? 'non-scaling-stroke' : undefined,
        'marker-start': startMarkerId ? `url(#${startMarkerId})` : undefined,
        'marker-end': endMarkerId ? `url(#${endMarkerId})` : undefined,
      }));
    }
  } else if ((obj.stroke?.width || 0) > 0 && obj.kind === 'image') {
    const sh = geom.shapes[0];
    if (sh) {
      crispG.appendChild(renderShapeDom(sh, {
        fill: 'none',
        stroke: resolvedStrokeColor,
        'stroke-width': obj.stroke.width,
        'stroke-opacity': obj.stroke.opacity,
        'stroke-dasharray': dashArray,
        'stroke-dashoffset': obj.stroke?.dashOffset ? obj.stroke.dashOffset : undefined,
        'stroke-linecap': obj.stroke?.lineCap || 'round',
        'stroke-linejoin': obj.stroke?.lineJoin || 'round',
      }));
    }
  } else if (typeof renderTextShadowedStroke === 'function' && obj.kind === 'text') {
    renderTextShadowedStroke(crispG);
  }
  if (crispG.childNodes.length > 0) {
    hostG.appendChild(crispG);
  }

  // Transparent pointer hit-area
  if (geom.mode === 'text' || geom.mode === 'group') {
    hostG.appendChild(svgEl('rect', {
      x: localBox.minX,
      y: localBox.minY,
      width: localBox.width,
      height: localBox.height,
      fill: 'transparent',
    }));
  } else if (geom.mode === 'vector') {
    geom.shapes.forEach((sh) => {
      hostG.appendChild(renderShapeDom(sh, { fill: 'transparent', stroke: 'none' }));
    });
  }

  return true;
}

/**
 * Serializes an editable Liquid Glass object for SVG / PNG Export (svgExporter.js + pngExporter.js).
 */
export function buildLiquidGlassExportSvg(obj, objOutId, doc, allocId, defs, context = {}) {
  if (!hasActiveLiquidGlass(obj)) return null;
  const {
    precision = 2,
    lgBackdrop = {},
    fillAttr = 'none',
    fillOpacityVal = 1,
    strokeColor = '#000000',
    strokeParts = '',
    hasStroke = false,
    commonAttrs = '',
    accMarkup = '',
    keepOriginalContentMarkup = '',
    borderOnly = false,
  } = context;

  const uniqueBase = allocId(`lg_${objOutId}`, 'lg');
  const d = prepareLiquidGlassDescriptors(obj, doc, uniqueBase, { lowComplexity: false, lgBackdrop });
  const { cfg, ids, geom, localBox, filterSpec, shadowSpec, dispFilterSpec, heatAuraFilterSpec, thermalState, peakThermalState, specEnds, rimEnds } = d;
  void precision;

  if (borderOnly) {
    const bParts = [];
    if (cfg.edgeThickness > 0 && cfg.edgeOpacity > 0.005) {
      if (geom.mode === 'text') {
        geom.textSpecs.forEach((ts) => {
          bParts.push(serializeSvgTag('text', {
            ...ts.attrs,
            fill: 'none',
            stroke: cfg.edgeColor,
            'stroke-width': cfg.edgeThickness,
            'stroke-opacity': cfg.edgeOpacity,
            'stroke-linejoin': 'round',
          }, [escapeXml(ts.textContent)]));
        });
      } else {
        geom.shapes.forEach((sh) => {
          bParts.push(renderShapeMarkup(sh, {
            fill: 'none',
            stroke: cfg.edgeColor,
            'stroke-width': cfg.edgeThickness,
            'stroke-opacity': cfg.edgeOpacity,
            'stroke-linejoin': 'round',
            'stroke-linecap': 'round',
          }));
        });
      }
    }
    if (hasStroke && (obj.kind === 'shape' || obj.kind === 'path')) {
      const dPath = geom.shapes[0]?.d || '';
      const hasTrim = hasActiveStrokeTrim(obj.stroke);
      const strokePathD = hasTrim ? getTrimmedObjectSvgPath(obj) : dPath;
      if (strokePathD) bParts.push(`<path d="${strokePathD}" fill="none" ${strokeParts}/>`);
    } else if (hasStroke && obj.kind === 'image') {
      const sh = geom.shapes[0];
      if (sh) {
        bParts.push(`<rect x="${sh.x}" y="${sh.y}" width="${sh.width}" height="${sh.height}" fill="none" stroke="${escapeXml(strokeColor)}" stroke-width="${obj.stroke.width}" stroke-opacity="${obj.stroke.opacity ?? 1}"/>`);
      }
    }
    if (bParts.length === 0) return '';
    return `<g id="${objOutId}_edge" ${commonAttrs}>${bParts.join('')}</g>`;
  }

  // Register non-filtered flat silhouette inside <defs> so later glass objects stay O(N) linear (never recursive!)
  const flatId = `lgflat_${objOutId}`;
  const flatTintOp = Number(Math.max(0.14, Math.min(0.65, cfg.tintOpacity + 0.08)).toFixed(3));
  const flatChildren = geom.mode === 'text'
    ? geom.textSpecs.map((ts) => serializeSvgTag('text', {
        ...ts.attrs,
        fill: cfg.tintColor || '#FFFFFF',
        'fill-opacity': flatTintOp,
        stroke: cfg.edgeColor || '#FFFFFF',
        'stroke-width': Math.max(0.75, cfg.edgeThickness || 1),
        'stroke-opacity': Number((cfg.edgeOpacity * 0.65).toFixed(3)),
      }, [escapeXml(ts.textContent)]))
    : geom.shapes.map((sh) => renderShapeMarkup(sh, {
        fill: cfg.tintColor || '#FFFFFF',
        'fill-opacity': flatTintOp,
        stroke: cfg.edgeColor || '#FFFFFF',
        'stroke-width': Math.max(0.75, cfg.edgeThickness || 1),
        'stroke-opacity': Number((cfg.edgeOpacity * 0.65).toFixed(3)),
      }));
  defs.push(`<g id="${flatId}" ${commonAttrs}>${flatChildren.join('')}</g>`);

  // 1. Register <defs>
  const clipChildren = geom.mode === 'text'
    ? geom.textSpecs.map((ts) => serializeSvgTag('text', ts.attrs, [escapeXml(ts.textContent)]))
    : geom.shapes.map((sh) => renderShapeMarkup(sh));
  defs.push(serializeSvgTag('clipPath', { id: ids.clipId }, clipChildren));

  defs.push(serializeSvgTag(
    'filter',
    { id: ids.fltId, ...filterSpec.filterAttrs },
    filterSpec.primitives.map(serializeSpecNode)
  ));

  if (shadowSpec) {
    defs.push(serializeSvgTag(
      'filter',
      { id: ids.shFltId, ...shadowSpec.filterAttrs },
      shadowSpec.primitives.map(serializeSpecNode)
    ));
  }

  if (dispFilterSpec) {
    defs.push(serializeSvgTag(
      'filter',
      { id: ids.dispFltId, ...dispFilterSpec.filterAttrs },
      dispFilterSpec.primitives.map(serializeSpecNode)
    ));
  }

  if (heatAuraFilterSpec) {
    defs.push(serializeSvgTag(
      'filter',
      { id: ids.heatAuraFltId, ...heatAuraFilterSpec.filterAttrs },
      heatAuraFilterSpec.primitives.map(serializeSpecNode)
    ));
  }

  const si = cfg.specularIntensity;
  defs.push(serializeSvgTag('linearGradient', { id: ids.specGradId, ...specEnds }, [
    serializeSvgTag('stop', { offset: '0%', 'stop-color': '#FFFFFF', 'stop-opacity': Number((0.56 * si).toFixed(3)) }),
    serializeSvgTag('stop', { offset: '26%', 'stop-color': '#FFFFFF', 'stop-opacity': Number((0.14 * si).toFixed(3)) }),
    serializeSvgTag('stop', { offset: '55%', 'stop-color': '#FFFFFF', 'stop-opacity': 0 }),
    serializeSvgTag('stop', { offset: '82%', 'stop-color': '#FFFFFF', 'stop-opacity': Number((0.04 * si).toFixed(3)) }),
    serializeSvgTag('stop', { offset: '100%', 'stop-color': '#FFFFFF', 'stop-opacity': Number((0.28 * si).toFixed(3)) }),
  ]));

  defs.push(serializeSvgTag('linearGradient', { id: ids.rimGradId, ...rimEnds }, [
    serializeSvgTag('stop', { offset: '0%', 'stop-color': '#FFFFFF', 'stop-opacity': 0.95 }),
    serializeSvgTag('stop', { offset: '36%', 'stop-color': '#FFFFFF', 'stop-opacity': 0.25 }),
    serializeSvgTag('stop', { offset: '68%', 'stop-color': '#FFFFFF', 'stop-opacity': 0.12 }),
    serializeSvgTag('stop', { offset: '100%', 'stop-color': '#FFFFFF', 'stop-opacity': 0.65 }),
  ]));

  const refractedLayer = buildRefractedLightLayerNodes(d.refractedLights, uniqueBase, allocId);
  refractedLayer.gradSpecs.forEach((gs) => defs.push(serializeSpecNode(gs)));

  const thermalOverlay = buildThermalOverlaySpecs(cfg, thermalState, localBox, geom, ids, uniqueBase, allocId);
  thermalOverlay.gradSpecs.forEach((gs) => defs.push(serializeSpecNode(gs)));

  const parts = [];
  if (accMarkup) parts.push(accMarkup);

  // 2. Outer Shadow
  if (shadowSpec) {
    const shShapes = geom.mode === 'text'
      ? geom.textSpecs.map((ts) => serializeSvgTag('text', { ...ts.attrs, fill: '#000000', stroke: 'none' }, [escapeXml(ts.textContent)]))
      : geom.shapes.map((sh) => renderShapeMarkup(sh, {
          fill: '#000000',
          stroke: '#000000',
          'stroke-width': Math.max(1, cfg.edgeThickness),
        }));
    parts.push(`<g filter="url(#${ids.shFltId})">${shShapes.join('')}</g>`);
  }

  // 2b. Outer Radiative Blackbody Heat Aura
  if (heatAuraFilterSpec && peakThermalState.glowIntensity > 0.015) {
    const auraShapes = geom.mode === 'text'
      ? geom.textSpecs.map((ts) => serializeSvgTag('text', { ...ts.attrs, fill: peakThermalState.auraHex, stroke: peakThermalState.auraHex, 'stroke-width': 3 }, [escapeXml(ts.textContent)]))
      : geom.shapes.map((sh) => renderShapeMarkup(sh, {
          fill: peakThermalState.auraHex,
          stroke: peakThermalState.coreHex,
          'stroke-width': Math.max(2, cfg.edgeThickness * 2),
        }));
    parts.push(`<g filter="url(#${ids.heatAuraFltId})" opacity="${peakThermalState.auraOpacity}" style="mix-blend-mode:screen">${auraShapes.join('')}</g>`);
  }

  // 3. Clipped Optical Glass Group
  const clippedInner = [];
  const artRects = d.artboards.map((art) =>
    serializeSvgTag('rect', {
      x: art.x,
      y: art.y,
      width: art.width,
      height: art.height,
      fill: art.background || '#FFFFFF',
    })
  );
  const useRefs = d.priorEntries
    .filter((entry) => entry?.nodeId && !entry.skipInBackdrop)
    .map((entry) => {
      const targetRefId = entry.flatNodeId || entry.nodeId;
      const useTag = serializeSvgTag('use', {
        href: `#${targetRefId}`,
        transform: entry.extraTransform || undefined,
      });
      if ((entry.layerOpacity !== undefined && entry.layerOpacity < 0.9999) || (entry.layerBlendMode && entry.layerBlendMode !== 'normal')) {
        const styleAttr = entry.layerBlendMode && entry.layerBlendMode !== 'normal' ? `mix-blend-mode:${entry.layerBlendMode}` : undefined;
        return serializeSvgTag('g', { opacity: entry.layerOpacity ?? 1, style: styleAttr }, [useTag]);
      }
      return useTag;
    });
  const lightingStageMarkup = d.lightingStages.map((stage) => {
    if (!stage?.artboard) return '';
    const pieces = [];
    if ((stage.ambientOpacity || 0) > 0.004 && stage.ambientMaskId) {
      pieces.push(serializeSvgTag('rect', {
        x: stage.artboard.x,
        y: stage.artboard.y,
        width: stage.artboard.width,
        height: stage.artboard.height,
        fill: stage.ambientColor || '#05070E',
        opacity: Number(stage.ambientOpacity.toFixed(3)),
        mask: `url(#${stage.ambientMaskId})`,
      }));
    }
    const behindFields = (stage.fields || []).filter((lf) => (lf.effectiveLightZ ?? 0) < d.glassZ);
    if (behindFields.length > 0) {
      const uses = behindFields
        .filter((lf) => lf.additiveDefId)
        .map((lf) => serializeSvgTag('use', { href: `#${lf.additiveDefId}` }))
        .join('');
      if (uses) pieces.push(`<g style="mix-blend-mode:screen">${uses}</g>`);
    }
    return pieces.join('');
  }).join('');

  const basePadRect = serializeSvgTag('rect', {
    x: filterSpec.worldPadBounds.x,
    y: filterSpec.worldPadBounds.y,
    width: filterSpec.worldPadBounds.width,
    height: filterSpec.worldPadBounds.height,
    fill: d.canvasBgColor,
  });

  clippedInner.push(
    `<g filter="url(#${ids.fltId})">${basePadRect}<g transform="${escapeXml(d.invWorldTransform)}" style="isolation:isolate">${artRects.join('')}${useRefs.join('')}${lightingStageMarkup}</g></g>`
  );

  if (cfg.keepObjectFill) {
    if (keepOriginalContentMarkup) {
      clippedInner.push(keepOriginalContentMarkup);
    } else if ((obj.kind === 'shape' || obj.kind === 'path') && fillAttr !== 'none') {
      geom.shapes.forEach((sh) => {
        clippedInner.push(renderShapeMarkup(sh, {
          fill: fillAttr,
          'fill-opacity': fillOpacityVal,
          stroke: 'none',
        }));
      });
    }
  }

  const fullCoverRect = {
    x: localBox.minX - 60,
    y: localBox.minY - 60,
    width: localBox.width + 120,
    height: localBox.height + 120,
  };

  if (cfg.tintOpacity > 0.005) {
    if (geom.mode === 'vector') {
      geom.shapes.forEach((sh) => {
        clippedInner.push(renderShapeMarkup(sh, {
          fill: cfg.tintColor,
          'fill-opacity': cfg.tintOpacity,
          stroke: 'none',
        }));
      });
    } else {
      clippedInner.push(serializeSvgTag('rect', {
        ...fullCoverRect,
        fill: cfg.tintColor,
        'fill-opacity': cfg.tintOpacity,
      }));
    }
  }

  if (cfg.specularIntensity > 0.01) {
    if (geom.mode === 'vector') {
      geom.shapes.forEach((sh) => {
        clippedInner.push(renderShapeMarkup(sh, {
          fill: `url(#${ids.specGradId})`,
          stroke: 'none',
        }));
      });
    } else {
      clippedInner.push(serializeSvgTag('rect', {
        ...fullCoverRect,
        fill: `url(#${ids.specGradId})`,
      }));
    }
  }

  if (dispFilterSpec && cfg.dispersion > 0.02 && geom.mode !== 'text') {
    const dispOpacityA = Number(Math.min(0.56, 0.44 * cfg.dispersion).toFixed(3));
    const dispOpacityB = Number(Math.min(0.48, 0.38 * cfg.dispersion).toFixed(3));
    const dispOpacityC = Number(Math.min(0.36, 0.28 * cfg.dispersion).toFixed(3));
    const dispW = Number(Math.max(2.6, cfg.edgeThickness + 2.2 + cfg.dispersion * 1.2).toFixed(2));
    const rimScale = 1.0 + Math.min(1.6, (cfg.refraction / 50) * 0.65 + cfg.dispersion * 0.45 + ((cfg.edgeRefraction ?? 1.6) - 1) * 0.18);
    const dxRim = Number(Math.min(dispW * 0.42, 0.95 * rimScale).toFixed(2));
    const dyRim = Number(Math.min(dispW * 0.38, 0.80 * rimScale).toFixed(2));
    const vxRim = Number(Math.min(dispW * 0.50, dxRim * 1.22).toFixed(2));
    const vyRim = Number(Math.min(dispW * 0.40, dyRim * 0.65).toFixed(2));
    const rbExportGradId = `lgrb_${uniqueBase}`;
    if (cfg.rainbowEnabled) {
      const rbStops = generateRainbowSpectrumStops(cfg);
      const stopsMarkup = rbStops.map((s) => `<stop offset="${(s.offset * 100).toFixed(2)}%" stop-color="${s.hex}"/>`).join('');
      defs.push(`<linearGradient id="${rbExportGradId}" x1="0%" y1="0%" x2="100%" y2="100%">${stopsMarkup}</linearGradient>`);
    }
    const dispStrokes = [];
    geom.shapes.forEach((sh) => {
      if (cfg.rainbowEnabled) {
        const rbSpread = Math.max(0.2, Math.min(4.0, Number(cfg.rainbowSpread) || 1.8));
        dispStrokes.push(renderShapeMarkup(sh, {
          fill: `url(#${rbExportGradId})`,
          'fill-opacity': Number(Math.min(0.42, (0.10 + rbSpread * 0.06) * cfg.dispersion).toFixed(3)),
          stroke: `url(#${rbExportGradId})`,
          'stroke-width': Number((dispW * (1.6 + rbSpread * 1.45)).toFixed(2)),
          'stroke-opacity': Number(Math.min(0.92, (0.48 + rbSpread * 0.14) * cfg.dispersion).toFixed(3)),
        }));
      } else {
        dispStrokes.push(renderShapeMarkup(sh, {
          fill: 'none',
          stroke: '#22D3EE',
          'stroke-width': dispW,
          'stroke-opacity': dispOpacityA,
          transform: sh.transform ? `translate(${-dxRim}, ${-dyRim}) ${sh.transform}` : `translate(${-dxRim}, ${-dyRim})`,
        }));
        dispStrokes.push(renderShapeMarkup(sh, {
          fill: 'none',
          stroke: '#F43F5E',
          'stroke-width': dispW,
          'stroke-opacity': dispOpacityB,
          transform: sh.transform ? `translate(${dxRim}, ${dyRim}) ${sh.transform}` : `translate(${dxRim}, ${dyRim})`,
        }));
        if (cfg.dispersion > 0.35) {
          dispStrokes.push(renderShapeMarkup(sh, {
            fill: 'none',
            stroke: '#A855F7',
            'stroke-width': Number((dispW * 0.88).toFixed(2)),
            'stroke-opacity': dispOpacityC,
            transform: sh.transform ? `translate(${-vxRim}, ${vyRim}) ${sh.transform}` : `translate(${-vxRim}, ${vyRim})`,
          }));
        }
      }
    });
    clippedInner.push(`<g filter="url(#${ids.dispFltId})" style="mix-blend-mode:screen">${dispStrokes.join('')}</g>`);
  }

  if (cfg.innerGlow > 0.01 && geom.mode !== 'text') {
    const rimW = Math.max(2, cfg.edgeThickness * 2 + 2.2);
    const rimOp = Number((0.76 * cfg.innerGlow).toFixed(3));
    geom.shapes.forEach((sh) => {
      clippedInner.push(renderShapeMarkup(sh, {
        fill: 'none',
        stroke: `url(#${ids.rimGradId})`,
        'stroke-width': rimW,
        'stroke-opacity': rimOp,
        transform: sh.transform ? `translate(0.7, 0.9) ${sh.transform}` : 'translate(0.7, 0.9)',
      }));
    });
  }

  if (refractedLayer.contentSpecs.length > 0) {
    clippedInner.push(
      `<g style="mix-blend-mode:screen">${refractedLayer.contentSpecs.map(serializeSpecNode).join('')}</g>`
    );
  }

  if (thermalOverlay.insideSpecs.length > 0) {
    clippedInner.push(
      `<g style="mix-blend-mode:screen">${thermalOverlay.insideSpecs.map(serializeSpecNode).join('')}</g>`
    );
  }

  parts.push(`<g clip-path="url(#${ids.clipId})">${clippedInner.join('')}</g>`);

  // 4. Outer Crisp Edge
  if (cfg.edgeThickness > 0 && cfg.edgeOpacity > 0.005) {
    if (geom.mode === 'text') {
      geom.textSpecs.forEach((ts) => {
        parts.push(serializeSvgTag('text', {
          ...ts.attrs,
          fill: 'none',
          stroke: cfg.edgeColor,
          'stroke-width': cfg.edgeThickness,
          'stroke-opacity': cfg.edgeOpacity,
          'stroke-linejoin': 'round',
        }, [escapeXml(ts.textContent)]));
      });
    } else {
      geom.shapes.forEach((sh) => {
        parts.push(renderShapeMarkup(sh, {
          fill: 'none',
          stroke: cfg.edgeColor,
          'stroke-width': cfg.edgeThickness,
          'stroke-opacity': cfg.edgeOpacity,
          'stroke-linejoin': 'round',
          'stroke-linecap': 'round',
        }));
      });
    }
  }

  // 5. User Stroke on top
  if (hasStroke && (obj.kind === 'shape' || obj.kind === 'path')) {
    const dPath = geom.shapes[0]?.d || '';
    const hasTrim = hasActiveStrokeTrim(obj.stroke);
    const strokePathD = hasTrim ? getTrimmedObjectSvgPath(obj) : dPath;
    if (strokePathD) {
      parts.push(`<path d="${strokePathD}" fill="none" ${strokeParts}/>`);
    }
  } else if (hasStroke && obj.kind === 'image') {
    const sh = geom.shapes[0];
    if (sh) {
      parts.push(`<rect x="${sh.x}" y="${sh.y}" width="${sh.width}" height="${sh.height}" fill="none" stroke="${escapeXml(strokeColor)}" stroke-width="${obj.stroke.width}" stroke-opacity="${obj.stroke.opacity ?? 1}"/>`);
    }
  }

  return `<g id="${objOutId}" ${commonAttrs}>${parts.join('')}</g>`;
}
