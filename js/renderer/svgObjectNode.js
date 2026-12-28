import { svgEl } from '../core/dom.js';
import { getStrokeDashArray, resolveColorWithVars } from '../export/svgExporter.js';
import { buildFontFeatureSettingsCss } from '../typography/fontOutlineEngine.js';
import { anchorsToSvgPath, pathObjectToSvgPath, shapeToAnchors } from '../geometry/pathParser.js';
import { buildVariableWidthOutlinePath, hasActiveWidthProfile } from '../geometry/widthProfileEngine.js';
import { evaluateObjectPathEffects, hasActivePathDistortEffects } from '../geometry/pathDistortEffects.js';
import {
  getSvgMarkerDescriptor,
  getTrimmedObjectSvgPath,
  hasActiveStrokeTrim,
} from '../geometry/strokeEndingsEngine.js';
import { getEffectiveObjectLock } from '../layers/layerEngine.js';
import { buildSvgPatternDefNode } from '../pattern/svgPatternRenderer.js';
import { computeLineHighlightRects, layoutTextBox, resolveStyledSegments } from '../typography/textRenderer.js';
import { buildFilterDomElement } from './svgFilterEngine.js';
import { normalizeLightConfig } from '../core/objectManager.js';
import { computeEffectiveLightRgb, rgbToHex } from '../geometry/lighting2dEngine.js';
import {
  buildObjectLocalMatrix,
  computeCumulativeWorldMatrix,
  formatSvgMatrix,
  hasActiveLiquidGlass,
  invertAffineMatrix,
  multiplyAffine,
} from '../geometry/liquidGlassEngine.js';
import { appendLiquidGlassDomNodes, appendLiquidGlassGpuHostDomNodes } from './liquidGlassSvgComposer.js';
import { hasActiveWaterDrop } from '../geometry/waterDropEngine.js';
import { appendWaterDropDomNodes } from './waterDropSvgComposer.js';
import { buildAdgsMeshOverlaySvgNode, buildAdgsSvgPatternNode } from '../adgs/adgsRenderer.js';
import { resolveDimensionGeometry } from '../geometry/dimensionEngine.js';
import { buildDimensionDomNode } from './dimensionRenderer.js';

export function computeObjectTransformString(obj, offsetX = 0, offsetY = 0) {
  const tr = obj?.transform || {};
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

  const transforms = [`translate(${relX}, ${relY})`];
  if (Math.abs(rotation) > 1e-4) transforms.push(`rotate(${rotation}, ${px}, ${py})`);
  if (hasSkew || hasScale) {
    transforms.push(`translate(${px}, ${py})`);
    if (Math.abs(skewX) > 1e-4) transforms.push(`skewX(${skewX})`);
    if (Math.abs(skewY) > 1e-4) transforms.push(`skewY(${skewY})`);
    if (hasScale) transforms.push(`scale(${sx}, ${sy})`);
    transforms.push(`translate(${-px}, ${-py})`);
  }
  if (flipX || flipY) {
    transforms.push(`translate(${flipX ? width : 0}, ${flipY ? height : 0}) scale(${flipX ? -1 : 1}, ${flipY ? -1 : 1})`);
  }
  return transforms.join(' ');
}

function parseSvgFragmentToNode(markup, newId) {
  if (!markup || typeof DOMParser === 'undefined') return null;
  try {
    const wrapped = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">${markup}</svg>`;
    const parsed = new DOMParser().parseFromString(wrapped, 'image/svg+xml');
    if (parsed.querySelector('parsererror')) return null;
    const node = parsed.documentElement.firstElementChild;
    if (!node) return null;
    const imported = document.importNode(node, true);
    if (newId) imported.setAttribute('id', newId);
    return imported;
  } catch {
    return null;
  }
}

function buildPaintDefs(obj, doc, activeEffects, lowComplexity = false) {
  const fillId = `fill_${obj.id}`;
  const effId = `eff_${obj.id}`;
  const rawFiltId = `rawflt_${obj.id}`;
  const defs = [];
  let adgsRenderData = null;

  if (obj.fill?.type === 'linear') {
    const gc = obj.fill.gradientCoords;
    const rad = ((obj.fill.gradientAngle || 0) * Math.PI) / 180;
    const lgAttrs = {
      id: fillId,
      x1: gc?.x1 ?? `${50 - 50 * Math.cos(rad)}%`,
      y1: gc?.y1 ?? `${50 - 50 * Math.sin(rad)}%`,
      x2: gc?.x2 ?? `${50 + 50 * Math.cos(rad)}%`,
      y2: gc?.y2 ?? `${50 + 50 * Math.sin(rad)}%`,
    };
    if (gc?.gradientUnits) lgAttrs.gradientUnits = gc.gradientUnits;
    if (gc?.gradientTransform) lgAttrs.gradientTransform = gc.gradientTransform;
    if (gc?.spreadMethod) lgAttrs.spreadMethod = gc.spreadMethod;
    const lg = svgEl('linearGradient', lgAttrs);
    (obj.fill.gradientStops || []).forEach((s) => {
      lg.appendChild(svgEl('stop', { offset: `${s.offset * 100}%`, 'stop-color': s.color, 'stop-opacity': s.opacity }));
    });
    defs.push(lg);
  } else if (obj.fill?.type === 'radial') {
    const gc = obj.fill.gradientCoords;
    const rgAttrs = {
      id: fillId,
      cx: gc?.cx ?? '50%',
      cy: gc?.cy ?? '50%',
      r: gc?.r ?? '50%',
    };
    if (gc?.fx !== undefined) rgAttrs.fx = gc.fx;
    if (gc?.fy !== undefined) rgAttrs.fy = gc.fy;
    if (gc?.gradientUnits) rgAttrs.gradientUnits = gc.gradientUnits;
    if (gc?.gradientTransform) rgAttrs.gradientTransform = gc.gradientTransform;
    if (gc?.spreadMethod) rgAttrs.spreadMethod = gc.spreadMethod;
    const rg = svgEl('radialGradient', rgAttrs);
    (obj.fill.gradientStops || []).forEach((s) => {
      rg.appendChild(svgEl('stop', { offset: `${s.offset * 100}%`, 'stop-color': s.color, 'stop-opacity': s.opacity }));
    });
    defs.push(rg);
  } else if (obj.fill?.type === 'deformable') {
    const adgsRes = buildAdgsSvgPatternNode(svgEl, fillId, obj, obj.fill.adgs, {
      maxDim: lowComplexity ? 110 : undefined,
    });
    if (adgsRes?.node) {
      defs.push(adgsRes.node);
      adgsRenderData = adgsRes.data;
    }
  } else if (obj.fill?.type === 'pattern') {
    const rawSvgPat = obj.fill.svgPatternId ? doc?.svgDefs?.patterns?.[obj.fill.svgPatternId] : null;
    const importedSvgPat = rawSvgPat ? parseSvgFragmentToNode(rawSvgPat, fillId) : null;
    if (importedSvgPat) {
      defs.push(importedSvgPat);
    } else {
      const complexPat = obj.fill.patternId ? (doc?.patterns?.[obj.fill.patternId] || obj.fill.patternSnapshot) : null;
      if (complexPat) {
        const patNode = buildSvgPatternDefNode(fillId, complexPat, obj.fill.patternInstance || {}, obj);
        if (patNode) defs.push(patNode);
      } else {
        const s = Math.max(4, obj.fill.patternScale || 16);
        const pat = svgEl('pattern', {
          id: fillId,
          width: s,
          height: s,
          patternUnits: 'userSpaceOnUse',
          patternTransform: `rotate(${Number(obj.fill.patternRotation ?? 45)})`,
        });
        pat.appendChild(svgEl('rect', { width: s, height: s, fill: obj.fill.patternBg }));
        if (obj.fill.patternType === 'stripes') {
          pat.appendChild(svgEl('line', { x1: 0, y1: 0, x2: 0, y2: s, stroke: obj.fill.patternColor, 'stroke-width': s * 0.45 }));
        } else if (obj.fill.patternType === 'dots') {
          pat.appendChild(svgEl('circle', { cx: s / 2, cy: s / 2, r: s * 0.22, fill: obj.fill.patternColor }));
        } else if (obj.fill.patternType === 'grid') {
          pat.appendChild(svgEl('path', { d: `M ${s} 0 L 0 0 0 ${s}`, fill: 'none', stroke: obj.fill.patternColor, 'stroke-width': 1.5 }));
        } else {
          pat.appendChild(svgEl('rect', { width: s / 2, height: s / 2, fill: obj.fill.patternColor }));
          pat.appendChild(svgEl('rect', { x: s / 2, y: s / 2, width: s / 2, height: s / 2, fill: obj.fill.patternColor }));
        }
        defs.push(pat);
      }
    }
  }

  let appliedFilterRef = null;

  if (activeEffects.length > 0) {
    const flt = buildFilterDomElement(svgEl, effId, activeEffects);
    if (flt) {
      defs.push(flt);
      appliedFilterRef = effId;
    }
  } else if (!lowComplexity && obj.svgMeta?.filterId && doc?.svgDefs?.filters?.[obj.svgMeta.filterId]) {
    const rawFltNode = parseSvgFragmentToNode(doc.svgDefs.filters[obj.svgMeta.filterId], rawFiltId);
    if (rawFltNode) {
      defs.push(rawFltNode);
      appliedFilterRef = rawFiltId;
    }
  }

  let startMarkerRef = null;
  let endMarkerRef = null;
  if ((obj.stroke?.width || 0) > 0 && (obj.kind === 'shape' || obj.kind === 'path')) {
    const strokeCol = resolveColorWithVars(doc, obj.stroke?.color || '#E2E8F0', obj.bindings?.strokeColorVarId);
    const strokeOp = obj.stroke?.opacity ?? 1;
    const mScale = obj.stroke?.markerScale ?? 1;

    if (obj.stroke?.startMarker && obj.stroke.startMarker !== 'none') {
      const mId = `mstart_${obj.id}`;
      const desc = getSvgMarkerDescriptor(obj.stroke.startMarker, 'start', strokeCol, strokeOp, mScale);
      if (desc) {
        const mEl = svgEl('marker', {
          id: mId,
          viewBox: desc.viewBox,
          refX: desc.refX,
          refY: desc.refY,
          markerWidth: desc.markerWidth,
          markerHeight: desc.markerHeight,
          orient: desc.orient,
          markerUnits: desc.markerUnits,
        });
        desc.elements.forEach((item) => mEl.appendChild(svgEl(item.tag, item.attrs)));
        defs.push(mEl);
        startMarkerRef = mId;
      }
    }

    if (obj.stroke?.endMarker && obj.stroke.endMarker !== 'none') {
      const mId = `mend_${obj.id}`;
      const desc = getSvgMarkerDescriptor(obj.stroke.endMarker, 'end', strokeCol, strokeOp, mScale);
      if (desc) {
        const mEl = svgEl('marker', {
          id: mId,
          viewBox: desc.viewBox,
          refX: desc.refX,
          refY: desc.refY,
          markerWidth: desc.markerWidth,
          markerHeight: desc.markerHeight,
          orient: desc.orient,
          markerUnits: desc.markerUnits,
        });
        desc.elements.forEach((item) => mEl.appendChild(svgEl(item.tag, item.attrs)));
        defs.push(mEl);
        endMarkerRef = mId;
      }
    }
  }

  return {
    defsNode: defs.length > 0 ? svgEl('defs', {}, defs) : null,
    filterRefId: appliedFilterRef,
    startMarkerId: startMarkerRef,
    endMarkerId: endMarkerRef,
    adgsRenderData,
  };
}

function buildTextContent(obj, doc, lowComplexity) {
  const t = obj.text;
  const { width, height } = obj.transform;
  const gradId = `tgrad_${obj.id}`;
  const shadowId = `tsh_${obj.id}`;
  const fillAttr = t.fillMode === 'gradient' ? `url(#${gradId})` : t.color;
  const filterAttr = !lowComplexity && t.shadowEnabled ? `url(#${shadowId})` : undefined;

  const g = svgEl('g', { filter: filterAttr });
  const defs = svgEl('defs');

  if (t.fillMode === 'gradient') {
    const gradRad = ((t.gradientAngle || 0) * Math.PI) / 180;
    const lg = svgEl('linearGradient', {
      id: gradId,
      x1: `${50 - 50 * Math.cos(gradRad)}%`,
      y1: `${50 - 50 * Math.sin(gradRad)}%`,
      x2: `${50 + 50 * Math.cos(gradRad)}%`,
      y2: `${50 + 50 * Math.sin(gradRad)}%`,
    });
    (t.gradientStops || []).forEach((s) => {
      lg.appendChild(svgEl('stop', { offset: `${s.offset * 100}%`, 'stop-color': s.color, 'stop-opacity': s.opacity }));
    });
    defs.appendChild(lg);
  }

  if (t.shadowEnabled) {
    defs.appendChild(
      svgEl('filter', { id: shadowId, x: '-30%', y: '-30%', width: '160%', height: '160%' }, [
        svgEl('feDropShadow', {
          dx: t.shadowOffsetX,
          dy: t.shadowOffsetY,
          stdDeviation: t.shadowBlur / 2,
          'flood-color': t.shadowColor,
          'flood-opacity': t.shadowOpacity,
        }),
      ])
    );
  }

  const runGradCache = new Map();
  const runGlowCache = new Map();

  const resolveSegFill = (seg) => {
    if (t.fillMode === 'gradient') return fillAttr;
    if (seg.fillType !== 'gradient') return seg.color;
    const key = `${seg.gradientFrom}|${seg.gradientTo}|${seg.gradientAngle || 0}`;
    let gid = runGradCache.get(key);
    if (!gid) {
      gid = `trungrad_${obj.id}_${runGradCache.size}`;
      runGradCache.set(key, gid);
      const rad = ((seg.gradientAngle || 0) * Math.PI) / 180;
      const lg = svgEl('linearGradient', {
        id: gid,
        x1: `${50 - 50 * Math.cos(rad)}%`,
        y1: `${50 - 50 * Math.sin(rad)}%`,
        x2: `${50 + 50 * Math.cos(rad)}%`,
        y2: `${50 + 50 * Math.sin(rad)}%`,
      }, [
        svgEl('stop', { offset: '0%', 'stop-color': seg.gradientFrom || '#A78BFA', 'stop-opacity': 1 }),
        svgEl('stop', { offset: '100%', 'stop-color': seg.gradientTo || '#38BDF8', 'stop-opacity': 1 }),
      ]);
      defs.appendChild(lg);
    }
    return `url(#${gid})`;
  };

  const resolveSegGlowFilter = (seg) => {
    if (lowComplexity || !(seg.glowBlur > 0)) return undefined;
    const key = `${seg.glowColor || '#38BDF8'}|${Number(seg.glowBlur).toFixed(1)}`;
    let fid = runGlowCache.get(key);
    if (!fid) {
      fid = `trunglow_${obj.id}_${runGlowCache.size}`;
      runGlowCache.set(key, fid);
      defs.appendChild(
        svgEl('filter', { id: fid, x: '-40%', y: '-40%', width: '180%', height: '180%' }, [
          svgEl('feDropShadow', {
            dx: 0,
            dy: 0,
            stdDeviation: Math.max(0.5, seg.glowBlur / 2),
            'flood-color': seg.glowColor || '#38BDF8',
            'flood-opacity': 0.9,
          }),
        ])
      );
    }
    return `url(#${fid})`;
  };

  const buildDecoStyle = (seg, hasDeco) => {
    if (!hasDeco) return undefined;
    const st = {};
    if (seg.decorationStyle && seg.decorationStyle !== 'solid') st.textDecorationStyle = seg.decorationStyle;
    if (seg.decorationColor) st.textDecorationColor = seg.decorationColor;
    return Object.keys(st).length > 0 ? st : undefined;
  };

  const appendRichTspans = (parentEl, segs, stripNewlines = false, lineForJustify = null) => {
    let prevDy = 0;
    const isJustified = Boolean(lineForJustify?.isJustified);
    segs.forEach((seg) => {
      const txt = stripNewlines ? seg.text.replace(/\n+/g, ' ') : seg.text;
      if (!txt) return;
      const deco = [seg.underline ? 'underline' : '', seg.strikethrough ? 'line-through' : ''].filter(Boolean).join(' ');
      const targetDy = seg.baselineDy || 0;
      const deltaDy = targetDy - prevDy;
      prevDy = targetDy;
      const attrs = {
        'font-family': seg.fontFamily,
        'font-size': seg.effectiveFontSize,
        'font-weight': seg.fontWeight,
        'font-style': seg.fontStyle || (seg.italic ? 'italic' : 'normal'),
        'font-variant': seg.smallCaps ? 'small-caps' : 'normal',
        'text-decoration': deco || undefined,
        style: buildDecoStyle(seg, Boolean(deco)),
        'letter-spacing': seg.letterSpacing || 0,
        'word-spacing': seg.wordSpacing || 0,
        fill: resolveSegFill(seg),
        'fill-opacity': seg.opacity !== undefined && seg.opacity < 1 ? seg.opacity : undefined,
        stroke: seg.strokeWidth > 0 ? seg.strokeColor : 'none',
        'stroke-width': seg.strokeWidth > 0 ? seg.strokeWidth : 0,
        'paint-order': seg.strokeWidth > 0 ? 'stroke fill' : undefined,
      };
      if (isJustified) {
        attrs.x = seg.x;
        attrs.y = lineForJustify.y + targetDy;
      } else if (Math.abs(deltaDy) > 0.01) {
        attrs.dy = Number(deltaDy.toFixed(2));
      }
      parentEl.appendChild(svgEl('tspan', attrs, txt));
    });
  };

  if (t.textPathId && doc.objects[t.textPathId]) {
    const target = doc.objects[t.textPathId];
    const pathD = pathObjectToSvgPath(target);
    if (pathD) {
      const pid = `tpath_ref_${obj.id}`;
      const relMat = multiplyAffine(
        invertAffineMatrix(computeCumulativeWorldMatrix(obj, doc, 0, 0)),
        computeCumulativeWorldMatrix(target, doc, 0, 0)
      );
      defs.appendChild(svgEl('path', {
        id: pid,
        d: pathD,
        'data-text-path-ref': target.id,
        transform: formatSvgMatrix(relMat, 5),
      }));
      const tp = svgEl('textPath', { href: `#${pid}`, startOffset: `${t.textPathOffset}%` });
      appendRichTspans(tp, resolveStyledSegments(t, 1), true);
      g.appendChild(defs);
      const textNode = svgEl('text', {
        'xml:space': 'preserve',
        fill: fillAttr,
      }, [tp]);
      g.appendChild(textNode);
      return g;
    }
  }

  if (Math.abs(t.arcAmount) > 1) {
    const arcId = `tarc_ref_${obj.id}`;
    const sag = -(t.arcAmount / 100) * (height * 0.8);
    const cy = height * 0.65;
    defs.appendChild(svgEl('path', { id: arcId, d: `M 0 ${cy} Q ${width / 2} ${cy + sag} ${width} ${cy}` }));
    const tp = svgEl('textPath', { href: `#${arcId}`, startOffset: '50%' });
    appendRichTspans(tp, resolveStyledSegments(t, 1), true);
    g.appendChild(defs);
    const textNode = svgEl('text', {
      'xml:space': 'preserve',
      fill: fillAttr,
      'text-anchor': 'middle',
    }, [tp]);
    g.appendChild(textNode);
    return g;
  }

  g.appendChild(defs);
  g.appendChild(svgEl('rect', { width, height, fill: 'transparent' }));

  const { lines } = layoutTextBox(t, width, height);
  const bgGroup = svgEl('g');
  const isVerticalText = t.writingMode === 'vertical-rl' || t.writingMode === 'vertical-lr';
  const otCss = buildFontFeatureSettingsCss(t.openTypeFeatures);
  const textStyleObj = {};
  if (isVerticalText) {
    textStyleObj.writingMode = t.writingMode;
    textStyleObj.textOrientation = t.textOrientation === 'upright' ? 'upright' : 'mixed';
  }
  if (otCss) textStyleObj.fontFeatureSettings = otCss;
  const textGroup = svgEl('g', Object.keys(textStyleObj).length > 0 ? { style: textStyleObj } : {});

  lines.forEach((line) => {
    computeLineHighlightRects(line).forEach((hr) => {
      bgGroup.appendChild(svgEl('rect', {
        'data-rich-bg': '1',
        x: hr.x,
        y: hr.y,
        width: hr.width,
        height: hr.height,
        rx: hr.rx,
        fill: hr.fill,
        'fill-opacity': hr.opacity,
      }));
    });

    const needsPerSegNode = line.segments.some(
      (s) =>
        Math.abs((s.scaleX ?? 100) - 100) > 0.1 ||
        Math.abs((s.scaleY ?? 100) - 100) > 0.1 ||
        Math.abs(s.skewX || 0) > 0.1 ||
        (!lowComplexity && (s.glowBlur || 0) > 0)
    );

    if (!needsPerSegNode) {
      const textNode = svgEl('text', {
        x: line.xStart,
        y: line.y,
        'text-anchor': 'start',
        'xml:space': 'preserve',
      });
      appendRichTspans(textNode, line.segments, false, line);
      textGroup.appendChild(textNode);
    } else {
      line.segments.forEach((seg) => {
        if (!seg.text) return;
        const sx = (seg.scaleX ?? 100) / 100;
        const sy = (seg.scaleY ?? 100) / 100;
        const sk = seg.skewX || 0;
        const segY = line.y + (seg.baselineDy || 0);
        const deco = [seg.underline ? 'underline' : '', seg.strikethrough ? 'line-through' : ''].filter(Boolean).join(' ');
        const txParts = [`translate(${seg.x}, ${segY})`];
        if (Math.abs(sk) > 0.1) txParts.push(`skewX(${-sk})`);
        if (Math.abs(sx - 1) > 0.001 || Math.abs(sy - 1) > 0.001) txParts.push(`scale(${sx}, ${sy})`);

        const textNode = svgEl('text', {
          x: 0,
          y: 0,
          transform: txParts.join(' '),
          filter: resolveSegGlowFilter(seg),
          'text-anchor': 'start',
          'xml:space': 'preserve',
          'font-family': seg.fontFamily,
          'font-size': seg.effectiveFontSize,
          'font-weight': seg.fontWeight,
          'font-style': seg.fontStyle || (seg.italic ? 'italic' : 'normal'),
          'font-variant': seg.smallCaps ? 'small-caps' : 'normal',
          'text-decoration': deco || undefined,
          style: buildDecoStyle(seg, Boolean(deco)),
          'letter-spacing': (seg.letterSpacing || 0) / Math.max(0.1, sx),
          'word-spacing': (seg.wordSpacing || 0) / Math.max(0.1, sx),
          fill: resolveSegFill(seg),
          'fill-opacity': seg.opacity !== undefined && seg.opacity < 1 ? seg.opacity : undefined,
          stroke: seg.strokeWidth > 0 ? seg.strokeColor : 'none',
          'stroke-width': seg.strokeWidth > 0 ? seg.strokeWidth : 0,
          'paint-order': seg.strokeWidth > 0 ? 'stroke fill' : undefined,
        }, seg.text);
        textGroup.appendChild(textNode);
      });
    }
  });

  if (bgGroup.childNodes.length > 0) g.appendChild(bgGroup);
  g.appendChild(textGroup);
  return g;
}

export function buildSvgObjectNode(obj, doc, handlers = {}, options = {}) {
  if (!obj || !obj.visible) return null;
  const {
    offsetX = 0,
    offsetY = 0,
    lowComplexity = false,
    dimmed = false,
    sceneNodeId = null,
    isMaskClone = false,
    lgBackdrop = null,
    lgRenderMode = 'svg',
  } = options;
  const { width, height } = obj.transform;
  const fillId = `fill_${obj.id}`;
  const activeEffects = lowComplexity ? [] : (obj.effects || []).filter((e) => e.visible);

  const resolvedFillColor = resolveColorWithVars(doc, obj.fill?.color || '#8B5CF6', obj.bindings?.fillColorVarId);
  const resolvedStrokeColor = resolveColorWithVars(doc, obj.stroke?.color || '#E2E8F0', obj.bindings?.strokeColorVarId);

  let fillAttr = 'none';
  if (obj.fill?.type === 'solid') fillAttr = resolvedFillColor;
  else if (obj.fill && obj.fill.type !== 'none') fillAttr = `url(#${fillId})`;

  const dashArray = getStrokeDashArray(obj.stroke || { width: 0 });
  const lockState = doc.layers ? getEffectiveObjectLock(doc, obj.id) : { locked: Boolean(obj.locked), lockCanvasSelect: false };
  const isLockedSelect = lockState.locked || lockState.lockCanvasSelect;
  const blendMode = obj.blendMode && obj.blendMode !== 'normal' ? obj.blendMode : undefined;

  const baseOpacity = obj.opacity ?? 1;
  const finalOpacity = dimmed ? Math.min(baseOpacity, 0.16) : baseOpacity;

  const styleObj = {
    cursor: isLockedSelect ? 'not-allowed' : 'pointer',
  };
  if (blendMode) styleObj.mixBlendMode = blendMode;
  if (obj.kind === 'group') styleObj.isolation = 'isolate';
  if (dimmed) styleObj.pointerEvents = 'none';

  const { defsNode: paintDefs, filterRefId, startMarkerId, endMarkerId, adgsRenderData } = buildPaintDefs(obj, doc, activeEffects, lowComplexity);

  const g = svgEl('g', {
    id: !isMaskClone && sceneNodeId ? sceneNodeId : undefined,
    'data-obj-id': obj.id,
    'data-obj-kind': obj.kind,
    opacity: finalOpacity,
    transform: computeObjectTransformString(obj, offsetX, offsetY),
    filter: filterRefId ? `url(#${filterRefId})` : undefined,
    style: styleObj,
  });

  if (!dimmed && handlers.onPointerDown) {
    g.addEventListener('pointerdown', (e) => handlers.onPointerDown(e, obj.id));
  }
  if (!dimmed && handlers.onDoubleClick) {
    g.addEventListener('dblclick', (e) => handlers.onDoubleClick(e, obj.id));
  }

  if (obj.kind === 'dimension') {
    const resolved = resolveDimensionGeometry(doc, obj);
    const dimNode = buildDimensionDomNode(resolved, obj.style, {
      offsetX,
      offsetY,
      forExport: false,
      isSelected: Boolean(options.isSelected),
    });
    const dimG = svgEl('g', {
      id: !isMaskClone && sceneNodeId ? sceneNodeId : undefined,
      'data-obj-id': obj.id,
      'data-obj-kind': 'dimension',
      opacity: finalOpacity,
      style: styleObj,
    });
    if (!dimmed && handlers.onPointerDown) {
      dimG.addEventListener('pointerdown', (e) => handlers.onPointerDown(e, obj.id));
    }
    if (!dimmed && handlers.onDoubleClick) {
      dimG.addEventListener('dblclick', (e) => handlers.onDoubleClick(e, obj.id));
    }
    if (dimNode) dimG.appendChild(dimNode);
    return dimG;
  }

  if (paintDefs) g.appendChild(paintDefs);

  const useLiquidGlass = !isMaskClone && hasActiveLiquidGlass(obj);
  const useWaterDrop = !isMaskClone && hasActiveWaterDrop(obj) && !obj.waterDrop?.compareOriginal;

  if (obj.kind === 'shape' || obj.kind === 'path') {
    const hasPathFx = hasActivePathDistortEffects(obj);
    const fxEval = hasPathFx ? evaluateObjectPathEffects(obj) : null;
    const d = fxEval ? fxEval.outlineD : pathObjectToSvgPath(obj);
    const hasTrim = (obj.stroke?.width || 0) > 0 && hasActiveStrokeTrim(obj.stroke);
    const useWidthProf = !hasTrim && hasActiveWidthProfile(obj);
    const fillOpacityVal = obj.fill?.type === 'pattern' && obj.fill?.patternId
      ? (obj.fill?.opacity ?? 1) * (obj.fill?.patternInstance?.opacity ?? 1)
      : (obj.fill?.opacity ?? 1);
    if (useWaterDrop) {
      const fillRuleVal = obj.fillRule || (obj.subpaths && obj.subpaths.length > 1 ? 'evenodd' : undefined);
      appendWaterDropDomNodes(g, obj, doc, {
        lowComplexity,
        lgBackdrop,
        resolvedStrokeColor,
        dashArray,
        startMarkerId,
        endMarkerId,
        renderOriginalContent: () => svgEl('path', {
          d,
          fill: fillAttr,
          'fill-opacity': fillOpacityVal,
          'fill-rule': fillRuleVal,
          stroke: 'none',
        }),
      });
      return g;
    }
    if (useLiquidGlass) {
      if (lgRenderMode === 'gpu') {
        appendLiquidGlassGpuHostDomNodes(g, obj, doc, {
          resolvedStrokeColor,
          dashArray,
          startMarkerId,
          endMarkerId,
        });
      } else {
        appendLiquidGlassDomNodes(g, obj, doc, {
          lowComplexity,
          lgBackdrop,
          fillAttr,
          fillOpacityVal,
          resolvedStrokeColor,
          dashArray,
          startMarkerId,
          endMarkerId,
        });
      }
      return g;
    }
    const fillRuleVal = obj.fillRule || (obj.subpaths && obj.subpaths.length > 1 ? 'evenodd' : undefined);

    if (useWidthProf) {
      const ribbonD = buildVariableWidthOutlinePath(fxEval ? { ...obj, kind: 'path', subpaths: fxEval.subpaths } : obj);
      if (fillAttr !== 'none') {
        g.appendChild(svgEl('path', {
          d,
          fill: fillAttr,
          'fill-opacity': fillOpacityVal,
          'fill-rule': fillRuleVal,
          stroke: 'none',
        }));
      }
      if (fxEval?.scribbleD) {
        g.appendChild(svgEl('path', {
          d: fxEval.scribbleD,
          fill: 'none',
          stroke: fillAttr !== 'none' ? fillAttr : resolvedStrokeColor,
          'stroke-width': Math.max(1.2, (obj.stroke?.width || 2) * 0.7),
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
        }));
      }
      if (ribbonD) {
        g.appendChild(svgEl('path', {
          d: ribbonD,
          fill: resolvedStrokeColor,
          'fill-opacity': obj.stroke?.opacity ?? 1,
          'fill-rule': 'evenodd',
          stroke: 'none',
        }));
      }
      return g;
    }

    if (hasTrim) {
      if (fillAttr !== 'none') {
        g.appendChild(svgEl('path', {
          d,
          fill: fillAttr,
          'fill-opacity': fillOpacityVal,
          'fill-rule': fillRuleVal,
          stroke: 'none',
        }));
      }
      const trimmedD = getTrimmedObjectSvgPath(obj);
      if (trimmedD) {
        g.appendChild(svgEl('path', {
          d: trimmedD,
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
      } else if (fillAttr === 'none') {
        g.appendChild(svgEl('path', {
          d,
          fill: 'none',
          stroke: 'transparent',
          'stroke-width': 8,
        }));
      }
      return g;
    }

    g.appendChild(svgEl('path', {
      d,
      fill: fxEval?.scribbleD ? 'none' : fillAttr,
      'fill-opacity': fillOpacityVal,
      'fill-rule': fillRuleVal,
      stroke: obj.stroke?.width > 0 ? resolvedStrokeColor : 'transparent',
      'stroke-width': obj.stroke?.width > 0 ? obj.stroke.width : 8,
      'stroke-opacity': obj.stroke?.width > 0 ? obj.stroke.opacity : 0,
      'stroke-dasharray': dashArray,
      'stroke-dashoffset': obj.stroke?.dashOffset ? obj.stroke.dashOffset : undefined,
      'stroke-linecap': obj.stroke?.lineCap || 'round',
      'stroke-linejoin': obj.stroke?.lineJoin || 'round',
      'stroke-miterlimit': obj.stroke?.miterLimit && obj.stroke.miterLimit !== 4 ? obj.stroke.miterLimit : undefined,
      'vector-effect': obj.stroke?.width > 0 && obj.stroke?.scaleMode === 'non-scaling' ? 'non-scaling-stroke' : undefined,
      'marker-start': obj.stroke?.width > 0 && startMarkerId ? `url(#${startMarkerId})` : undefined,
      'marker-end': obj.stroke?.width > 0 && endMarkerId ? `url(#${endMarkerId})` : undefined,
    }));
    if (fxEval?.scribbleD) {
      g.appendChild(svgEl('path', {
        d: fxEval.scribbleD,
        fill: 'none',
        stroke: fillAttr !== 'none' ? fillAttr : resolvedStrokeColor,
        'stroke-width': Math.max(1.2, (obj.stroke?.width || 2) * 0.8),
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
        'stroke-opacity': fillOpacityVal,
      }));
    }
    if (!isMaskClone && !lowComplexity && obj.fill?.type === 'deformable' && obj.fill.adgs?.showMesh && adgsRenderData) {
      const meshOverlay = buildAdgsMeshOverlaySvgNode(svgEl, adgsRenderData);
      if (meshOverlay) g.appendChild(meshOverlay);
    }
    return g;
  }

  if (obj.kind === 'text') {
    if (useWaterDrop) {
      appendWaterDropDomNodes(g, obj, doc, {
        lowComplexity,
        lgBackdrop,
        resolvedStrokeColor,
        dashArray,
        startMarkerId,
        endMarkerId,
        renderOriginalContent: () => buildTextContent(obj, doc, lowComplexity),
      });
      return g;
    }
    if (useLiquidGlass) {
      if (lgRenderMode === 'gpu') {
        appendLiquidGlassGpuHostDomNodes(g, obj, doc, {
          resolvedStrokeColor,
          dashArray,
          startMarkerId,
          endMarkerId,
        });
      } else {
        appendLiquidGlassDomNodes(g, obj, doc, {
          lowComplexity,
          lgBackdrop,
          renderKeepOriginalContent: () => buildTextContent(obj, doc, lowComplexity),
        });
      }
      return g;
    }
    g.appendChild(buildTextContent(obj, doc, lowComplexity));
    return g;
  }

  if (obj.kind === 'image') {
    if (useWaterDrop) {
      appendWaterDropDomNodes(g, obj, doc, {
        lowComplexity,
        lgBackdrop,
        resolvedStrokeColor,
        dashArray,
        renderOriginalContent: () => svgEl('image', {
          href: obj.src,
          width,
          height,
          preserveAspectRatio: 'none',
        }),
      });
      return g;
    }
    if (useLiquidGlass) {
      if (lgRenderMode === 'gpu') {
        appendLiquidGlassGpuHostDomNodes(g, obj, doc, {
          resolvedStrokeColor,
          dashArray,
        });
      } else {
        appendLiquidGlassDomNodes(g, obj, doc, {
          lowComplexity,
          lgBackdrop,
          resolvedStrokeColor,
          dashArray,
          renderKeepOriginalContent: () => svgEl('image', {
            href: obj.src,
            width,
            height,
            preserveAspectRatio: 'none',
          }),
        });
      }
      return g;
    }
    const cropId = `crop_${obj.id}`;
    const cx = obj.crop.x * width;
    const cy = obj.crop.y * height;
    const cw = obj.crop.width * width;
    const ch = obj.crop.height * height;
    g.appendChild(svgEl('defs', {}, [svgEl('clipPath', { id: cropId }, [svgEl('rect', { x: cx, y: cy, width: cw, height: ch })])]));
    g.appendChild(svgEl('image', {
      href: obj.src,
      width,
      height,
      preserveAspectRatio: 'none',
      'clip-path': `url(#${cropId})`,
    }));
    if (obj.stroke?.width > 0) {
      g.appendChild(svgEl('rect', {
        x: cx,
        y: cy,
        width: cw,
        height: ch,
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
      }));
    }
    return g;
  }

  if (obj.kind === 'video') {
    const fo = svgEl('foreignObject', { width, height });
    const vid = document.createElement('video');
    vid.src = obj.src;
    vid.autoplay = !!obj.playing;
    vid.muted = !!obj.muted;
    vid.loop = !!obj.loop;
    vid.playsInline = true;
    Object.assign(vid.style, { width: '100%', height: '100%', objectFit: 'cover', pointerEvents: 'none' });
    fo.appendChild(vid);
    g.appendChild(fo);
    g.appendChild(svgEl('rect', { width, height, fill: 'transparent' }));
    return g;
  }

  if (obj.kind === 'group') {
    const clipId = `gclip_${obj.id}`;
    const opMaskId = `gopmask_${obj.id}`;
    const hasClip = Boolean(obj.hasClipMask && obj.childIds.length > 1);
    const hasOpMask = Boolean(obj.hasOpacityMask && obj.childIds.length > 1);
    const maskObj = (hasClip || hasOpMask) ? doc.objects[obj.childIds[0]] : null;
    const renderIds = maskObj ? obj.childIds.slice(1) : obj.childIds;
    const clipFeather = hasClip ? Math.max(0, Math.min(40, Number(obj.clipMaskConfig?.feather) || 0)) : 0;
    const useFeatheredClipMask = Boolean(hasClip && maskObj && clipFeather > 0.1);
    const opPad = Math.max(4000, (obj.transform?.width || 400) * 4, (obj.transform?.height || 400) * 4);

    const buildFlatClipPathDomNodes = (mObj, offsetX, offsetY, parentMat = [1, 0, 0, 1, 0, 0], out = []) => {
      if (!mObj || mObj.visible === false) return out;
      const m = multiplyAffine(parentMat, buildObjectLocalMatrix(mObj, offsetX, offsetY));
      const txStr = formatSvgMatrix(m, 5);
      if (mObj.kind === 'group') {
        const subIds = mObj.hasClipMask && mObj.childIds?.length > 1 ? [mObj.childIds[0]] : (mObj.childIds || []);
        subIds.forEach((cid) => {
          const ch = doc.objects?.[cid];
          if (ch) buildFlatClipPathDomNodes(ch, mObj.transform?.x || 0, mObj.transform?.y || 0, m, out);
        });
        return out;
      }
      if (mObj.kind === 'shape' || mObj.kind === 'path') {
        const d = pathObjectToSvgPath(mObj);
        if (d) {
          const fillRuleVal = mObj.fillRule || (mObj.subpaths && mObj.subpaths.length > 1 ? 'evenodd' : undefined);
          out.push(
            svgEl('path', {
              d,
              transform: txStr,
              'clip-rule': fillRuleVal,
              'data-mask-for': mObj.id,
            })
          );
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
            out.push(
              svgEl('text', {
                x: 0,
                y: 0,
                transform: formatSvgMatrix(segMat, 5),
                'text-anchor': 'start',
                'xml:space': 'preserve',
                'font-family': seg.fontFamily || mObj.text.fontFamily || 'Inter',
                'font-size': seg.effectiveFontSize || mObj.text.fontSize || 24,
                'font-weight': seg.fontWeight || mObj.text.fontWeight || 600,
                'font-style': seg.fontStyle || (seg.italic ? 'italic' : 'normal'),
                'font-variant': seg.smallCaps ? 'small-caps' : 'normal',
                'letter-spacing': (seg.letterSpacing || 0) / Math.max(0.1, sx),
                'word-spacing': (seg.wordSpacing || 0) / Math.max(0.1, sx),
                'data-mask-for': mObj.id,
              }, seg.text)
            );
          });
        });
        return out;
      }
      const mw = Math.max(1, mObj.transform?.width || 1);
      const mh = Math.max(1, mObj.transform?.height || 1);
      out.push(
        svgEl('rect', {
          x: 0,
          y: 0,
          width: mw,
          height: mh,
          transform: txStr,
          'data-mask-for': mObj.id,
        })
      );
      return out;
    };

    if (hasClip && maskObj && !useFeatheredClipMask) {
      const clipCfg = obj.clipMaskConfig || {};
      const clipChildren = buildFlatClipPathDomNodes(maskObj, obj.transform.x, obj.transform.y);
      if (clipChildren.length > 0) {
        const clipAttrs = { id: clipId };
        if (clipCfg.clipPathUnits) clipAttrs.clipPathUnits = clipCfg.clipPathUnits;
        g.appendChild(svgEl('defs', {}, [svgEl('clipPath', clipAttrs, clipChildren)]));
      }
    } else if ((hasOpMask || useFeatheredClipMask) && maskObj) {
      const cfg = useFeatheredClipMask
        ? { inverted: false, intensity: 1, mode: 'alpha', feather: clipFeather }
        : (obj.opacityMaskConfig || { inverted: false, intensity: 1, mode: 'luminance', feather: 0 });
      const feather = Math.max(0, Math.min(40, Number(cfg.feather) || 0));
      const maskNode = buildSvgObjectNode(maskObj, doc, {}, {
        offsetX: obj.transform.x,
        offsetY: obj.transform.y,
        lowComplexity: true,
        isMaskClone: true,
      });
      if (maskNode) {
        if (useFeatheredClipMask) {
          const forceOpaqueFill = (node) => {
            const tag = node.tagName?.toLowerCase();
            if (['path', 'rect', 'circle', 'ellipse', 'polygon', 'polyline', 'text'].includes(tag)) {
              node.setAttribute('fill', '#FFFFFF');
              node.setAttribute('fill-opacity', '1');
              node.setAttribute('stroke', 'none');
            }
            if (node.children) Array.from(node.children).forEach(forceOpaqueFill);
          };
          forceOpaqueFill(maskNode);
        }
        maskNode.setAttribute('data-mask-for', maskObj.id);
        const defs = svgEl('defs');
        const fltId = `opflt_${obj.id}`;
        const needFilter = Boolean(cfg.inverted || feather > 0.1);
        if (needFilter) {
          const fltPad = Math.max(60, Math.ceil(feather * 3.2));
          const fltChildren = [];
          let fltIn = 'SourceGraphic';
          if (feather > 0.1) {
            fltChildren.push(svgEl('feGaussianBlur', { in: fltIn, stdDeviation: feather, result: 'm_blur' }));
            fltIn = 'm_blur';
          }
          if (cfg.inverted) {
            const matrixVals = cfg.mode === 'alpha'
              ? '0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0'
              : '-1 0 0 0 1  0 -1 0 0 1  0 0 -1 0 1  0 0 0 1 0';
            fltChildren.push(svgEl('feColorMatrix', { in: fltIn, type: 'matrix', values: matrixVals }));
          }
          defs.appendChild(
            svgEl('filter', {
              id: fltId,
              x: `-${fltPad}%`,
              y: `-${fltPad}%`,
              width: `${100 + fltPad * 2}%`,
              height: `${100 + fltPad * 2}%`,
            }, fltChildren)
          );
        }
        const maskContentG = svgEl('g', {
          opacity: cfg.intensity ?? 1,
          filter: needFilter ? `url(#${fltId})` : undefined,
        }, [maskNode]);
        const effectiveMaskType = cfg.inverted && cfg.mode === 'alpha'
          ? 'luminance'
          : (cfg.mode === 'alpha' ? 'alpha' : 'luminance');
        const maskAttrs = {
          id: opMaskId,
          'mask-type': effectiveMaskType,
          maskUnits: cfg.maskUnits || 'userSpaceOnUse',
        };
        if (cfg.maskContentUnits) maskAttrs.maskContentUnits = cfg.maskContentUnits;
        if (cfg.x !== undefined) maskAttrs.x = cfg.x;
        else if (!cfg.maskUnits) maskAttrs.x = -opPad;
        if (cfg.y !== undefined) maskAttrs.y = cfg.y;
        else if (!cfg.maskUnits) maskAttrs.y = -opPad;
        if (cfg.width !== undefined) maskAttrs.width = cfg.width;
        else if (!cfg.maskUnits) maskAttrs.width = opPad * 2 + (obj.transform?.width || 0);
        if (cfg.height !== undefined) maskAttrs.height = cfg.height;
        else if (!cfg.maskUnits) maskAttrs.height = opPad * 2 + (obj.transform?.height || 0);
        const maskEl = svgEl('mask', maskAttrs, cfg.inverted
          ? [svgEl('rect', { x: -opPad, y: -opPad, width: opPad * 2 + (obj.transform?.width || 0), height: opPad * 2 + (obj.transform?.height || 0), fill: '#FFFFFF' }), maskContentG]
          : [maskContentG]
        );
        defs.appendChild(maskEl);
        g.appendChild(defs);
      }
    }

    const renderGroupChildren = () => {
      const contentG = svgEl('g', {
        'clip-path': hasClip && maskObj && !useFeatheredClipMask ? `url(#${clipId})` : undefined,
        mask: (hasOpMask || useFeatheredClipMask) && maskObj ? `url(#${opMaskId})` : undefined,
      });
      const groupWorldMat = computeCumulativeWorldMatrix(
        obj,
        doc,
        lgBackdrop?.rootOffsetX || 0,
        lgBackdrop?.rootOffsetY || 0
      );
      const groupWorldTransformStr = formatSvgMatrix(groupWorldMat, 5);
      const siblingPriorEntries = [];
      renderIds.forEach((cid) => {
        const child = doc.objects[cid];
        if (!child || !child.visible) return;
        const childSceneId = !isMaskClone && sceneNodeId ? `sc_obj_${child.id}` : null;
        const childLgBackdrop = lgBackdrop
          ? {
              ...lgBackdrop,
              priorEntries: [...(lgBackdrop.priorEntries || []), ...siblingPriorEntries],
            }
          : null;
        const node = buildSvgObjectNode(child, doc, handlers, {
          offsetX: obj.transform.x,
          offsetY: obj.transform.y,
          lowComplexity,
          dimmed,
          sceneNodeId: childSceneId,
          isMaskClone,
          lgBackdrop: childLgBackdrop,
        });
        if (node) contentG.appendChild(node);
        if (childSceneId && child.kind !== 'light') {
          siblingPriorEntries.push({
            nodeId: childSceneId,
            extraTransform: groupWorldTransformStr,
          });
        }
      });
      return contentG;
    };

    if (useWaterDrop) {
      appendWaterDropDomNodes(g, obj, doc, {
        lowComplexity,
        lgBackdrop,
        resolvedStrokeColor,
        dashArray,
        renderOriginalContent: renderGroupChildren,
      });
      return g;
    }

    if (useLiquidGlass) {
      if (lgRenderMode === 'gpu') {
        appendLiquidGlassGpuHostDomNodes(g, obj, doc, {
          resolvedStrokeColor,
          dashArray,
        });
      } else {
        appendLiquidGlassDomNodes(g, obj, doc, {
          lowComplexity,
          lgBackdrop,
          renderKeepOriginalContent: renderGroupChildren,
        });
      }
      return g;
    }

    g.appendChild(renderGroupChildren());
    if (!isMaskClone && (hasClip || hasOpMask) && maskObj && obj.showMaskOutline) {
      const outlineNode = buildSvgObjectNode(maskObj, doc, {}, {
        offsetX: obj.transform.x,
        offsetY: obj.transform.y,
        lowComplexity: true,
        isMaskClone: true,
      });
      if (outlineNode) {
        outlineNode.setAttribute('data-mask-outline', 'true');
        outlineNode.setAttribute('pointer-events', 'none');
        const applyOutlineStyle = (node) => {
          const tag = node.tagName?.toLowerCase();
          if (['path', 'rect', 'circle', 'ellipse', 'polygon', 'polyline', 'text'].includes(tag)) {
            node.setAttribute('fill', 'none');
            node.setAttribute('stroke', '#38BDF8');
            node.setAttribute('stroke-width', '1.5');
            node.setAttribute('stroke-dasharray', '5 3');
            node.setAttribute('vector-effect', 'non-scaling-stroke');
            node.setAttribute('opacity', '0.9');
          }
          if (node.children) Array.from(node.children).forEach(applyOutlineStyle);
        };
        applyOutlineStyle(outlineNode);
        g.appendChild(outlineNode);
      }
    }
    if (obj.livePaint?.enabled && Array.isArray(obj.livePaint.cells)) {
      const lpG = svgEl('g', {
        'data-live-paint-overlay': obj.id,
        style: { pointerEvents: 'none' },
      });
      const gx = obj.transform?.x || 0;
      const gy = obj.transform?.y || 0;
      obj.livePaint.cells.forEach((cell) => {
        if (!cell?.d || !cell?.fill || cell.fill.type === 'none') return;
        lpG.appendChild(svgEl('path', {
          d: cell.d,
          transform: `translate(${-gx}, ${-gy})`,
          fill: cell.fill.color || '#38BDF8',
          'fill-opacity': cell.fill.opacity ?? 1,
          'fill-rule': 'evenodd',
          stroke: 'none',
        }));
      });
      g.insertBefore(lpG, g.firstChild);
    }
    return g;
  }

  if (obj.kind === 'symbolInstance') {
    const sym = doc.symbols?.[obj.symbolId];
    if (!sym) return g;
    const sx = width / Math.max(1, sym.width);
    const sy = height / Math.max(1, sym.height);
    const symDoc = { ...doc, objects: sym.objects };
    const innerG = svgEl('g', { transform: `scale(${sx}, ${sy})` });
    sym.rootIds.forEach((rid) => {
      const child = sym.objects[rid];
      if (!child) return;
      const node = buildSvgObjectNode(child, symDoc, {}, { lowComplexity, dimmed });
      if (node) innerG.appendChild(node);
    });
    g.appendChild(innerG);
    return g;
  }

  if (obj.kind === 'smartObject') {
    const smartDoc = { ...doc, objects: obj.embeddedObjects };
    obj.rootIds.forEach((rid) => {
      const child = obj.embeddedObjects[rid];
      if (!child) return;
      const node = buildSvgObjectNode(child, smartDoc, {}, { lowComplexity, dimmed });
      if (node) g.appendChild(node);
    });
    return g;
  }

  if (obj.kind === 'light') {
    const cfg = normalizeLightConfig(obj);
    const effHex = rgbToHex(computeEffectiveLightRgb(cfg.color, cfg.temperatureK));
    const cx = width / 2;
    const cy = height / 2;
    const emblem = svgEl('g', {
      'data-light-emblem': obj.id,
      style: { pointerEvents: dimmed ? 'none' : 'all' },
    });
    emblem.appendChild(svgEl('circle', {
      cx,
      cy,
      r: 18,
      fill: effHex,
      'fill-opacity': 0.16,
      stroke: effHex,
      'stroke-width': 1.25,
      'stroke-opacity': 0.55,
      'stroke-dasharray': '3 3',
    }));
    emblem.appendChild(svgEl('circle', {
      cx,
      cy,
      r: 7,
      fill: '#FFFFFF',
      'fill-opacity': 0.92,
      stroke: effHex,
      'stroke-width': 2.2,
    }));
    if (cfg.emitterType === 'spot') {
      const rad = ((cfg.angle || 0) * Math.PI) / 180;
      const hx = cx + Math.cos(rad) * 20;
      const hy = cy + Math.sin(rad) * 20;
      emblem.appendChild(svgEl('line', {
        x1: cx,
        y1: cy,
        x2: hx,
        y2: hy,
        stroke: effHex,
        'stroke-width': 2,
        'stroke-linecap': 'round',
      }));
      emblem.appendChild(svgEl('circle', {
        cx: hx,
        cy: hy,
        r: 2.8,
        fill: effHex,
      }));
    }
    g.style.pointerEvents = 'none';
    g.appendChild(emblem);
    return g;
  }

  return g;
}
