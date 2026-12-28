import { svgEl } from '../core/dom.js';
import { clamp } from '../geometry/math.js';
import {
  buildWaterDropLensMapDataUrl,
  computeWaterDropGeometryTransform,
  normalizeWaterDropConfig,
  solveWaterDropOptics,
} from '../geometry/waterDropEngine.js';
import {
  computeCumulativeWorldMatrix,
  computeObjectLocalTightBox,
  formatSvgMatrix,
  invertAffineMatrix,
} from '../geometry/liquidGlassEngine.js';
import { computeSceneLightHintForObject } from '../geometry/lighting2dEngine.js';
import { anchorsToSvgPath, pathObjectToSvgPath, shapeToAnchors } from '../geometry/pathParser.js';
import { layoutTextBox, resolveStyledSegments } from '../typography/textRenderer.js';

function escapeXml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmt(n, digits = 3) {
  return Number((Number(n) || 0).toFixed(digits));
}

function getDropGeometryShapes(obj, doc) {
  const { width = 100, height = 100 } = obj.transform || {};
  if (obj.kind === 'shape') {
    const { anchors, closed } = shapeToAnchors(obj);
    const d = anchorsToSvgPath(anchors, closed);
    return d ? [{ kind: 'path', d, fillRule: obj.fillRule }] : [];
  }
  if (obj.kind === 'path') {
    const d = pathObjectToSvgPath(obj);
    const fillRule = obj.fillRule || (obj.subpaths && obj.subpaths.length > 1 ? 'evenodd' : undefined);
    return d ? [{ kind: 'path', d, fillRule }] : [];
  }
  if (obj.kind === 'image') {
    const crop = obj.crop || { x: 0, y: 0, width: 1, height: 1 };
    return [{
      kind: 'rect',
      x: (crop.x || 0) * width,
      y: (crop.y || 0) * height,
      width: (crop.width ?? 1) * width,
      height: (crop.height ?? 1) * height,
    }];
  }
  if (obj.kind === 'group') {
    const shapes = [];
    const visit = (gObj, offX = 0, offY = 0) => {
      (gObj.childIds || []).forEach((cid) => {
        const child = doc?.objects?.[cid];
        if (!child || !child.visible) return;
        const t = child.transform || {};
        if (child.kind === 'shape') {
          const { anchors, closed } = shapeToAnchors(child);
          const d = anchorsToSvgPath(anchors, closed);
          if (d) {
            shapes.push({
              kind: 'path',
              d,
              transform: `translate(${fmt(t.x - offX)}, ${fmt(t.y - offY)})`,
            });
          }
        } else if (child.kind === 'path') {
          const d = pathObjectToSvgPath(child);
          if (d) {
            shapes.push({
              kind: 'path',
              d,
              fillRule: child.fillRule,
              transform: `translate(${fmt(t.x - offX)}, ${fmt(t.y - offY)})`,
            });
          }
        } else if (child.kind === 'group') {
          visit(child, t.x || 0, t.y || 0);
        }
      });
    };
    visit(obj, obj.transform?.x || 0, obj.transform?.y || 0);
    if (shapes.length === 0) {
      shapes.push({ kind: 'rect', x: 0, y: 0, width: Math.max(1, width), height: Math.max(1, height) });
    }
    return shapes;
  }
  if (obj.kind === 'text' && obj.text) {
    const { lines } = layoutTextBox(obj.text, width, height);
    const out = [];
    if (obj.text.textPathId && doc?.objects?.[obj.text.textPathId]) {
      const segs = resolveStyledSegments(obj.text, 1);
      const str = segs.map((s) => (s.text || '').replace(/\n+/g, ' ')).join('');
      if (str) {
        const lead = segs[0] || {};
        out.push({
          kind: 'text',
          attrs: {
            x: 0,
            y: lead.effectiveFontSize || obj.text.fontSize || 24,
            'font-family': lead.fontFamily || obj.text.fontFamily || 'Inter',
            'font-size': lead.effectiveFontSize || obj.text.fontSize || 24,
            'font-weight': lead.fontWeight || obj.text.fontWeight || 600,
          },
          textContent: str,
        });
      }
      return out;
    }
    lines.forEach((line) => {
      line.segments.forEach((seg) => {
        if (!seg.text) return;
        out.push({
          kind: 'text',
          attrs: {
            x: seg.x,
            y: line.y + (seg.baselineDy || 0),
            'text-anchor': 'start',
            'xml:space': 'preserve',
            'font-family': seg.fontFamily,
            'font-size': seg.effectiveFontSize,
            'font-weight': seg.fontWeight,
            'font-style': seg.fontStyle || (seg.italic ? 'italic' : 'normal'),
            'letter-spacing': seg.letterSpacing || 0,
          },
          textContent: seg.text,
        });
      });
    });
    return out;
  }
  return [{ kind: 'rect', x: 0, y: 0, width: Math.max(1, width), height: Math.max(1, height) }];
}

function shapeToDom(shape, attrs = {}) {
  if (shape.kind === 'text') {
    const t = svgEl('text', { ...shape.attrs, ...attrs });
    t.textContent = shape.textContent || '';
    return t;
  }
  if (shape.kind === 'rect') {
    return svgEl('rect', {
      x: shape.x,
      y: shape.y,
      width: shape.width,
      height: shape.height,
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

function shapeToMarkup(shape, extraAttrs = '') {
  if (shape.kind === 'text') {
    const base = Object.entries(shape.attrs || {})
      .map(([k, v]) => `${k}="${escapeXml(v)}"`)
      .join(' ');
    return `<text ${base}${extraAttrs ? ` ${extraAttrs}` : ''}>${escapeXml(shape.textContent || '')}</text>`;
  }
  if (shape.kind === 'rect') {
    return `<rect x="${fmt(shape.x)}" y="${fmt(shape.y)}" width="${fmt(shape.width)}" height="${fmt(shape.height)}"${extraAttrs ? ` ${extraAttrs}` : ''}/>`;
  }
  const fr = shape.fillRule ? ` fill-rule="${escapeXml(shape.fillRule)}"` : '';
  const tx = shape.transform ? ` transform="${escapeXml(shape.transform)}"` : '';
  return `<path d="${escapeXml(shape.d)}"${fr}${tx}${extraAttrs ? ` ${extraAttrs}` : ''}/>`;
}

/**
 * Renders a realistic, resolution-independent vector Water Drop into the live SVG canvas DOM
 * without destroying or altering the source object's geometry, outline, or editability.
 */
export function appendWaterDropDomNodes(hostG, obj, doc, options = {}) {
  const {
    lowComplexity = false,
    resolvedStrokeColor = null,
    dashArray = undefined,
    startMarkerId = null,
    endMarkerId = null,
    lgBackdrop = null,
    renderOriginalContent = null,
  } = options;

  const baseCfg = normalizeWaterDropConfig(obj.waterDrop);
  const sceneLightHint = baseCfg.followSceneLight !== false
    ? computeSceneLightHintForObject(obj, doc, lgBackdrop?.artboards?.[0] || null)
    : null;
  const cfg = sceneLightHint
    ? {
        ...baseCfg,
        lightAngle: sceneLightHint.lightAngle,
        lightX: sceneLightHint.lightX,
        lightY: sceneLightHint.lightY,
        shadowDirection: baseCfg.shadowFollowLight !== false ? sceneLightHint.shadowDirection : baseCfg.shadowDirection,
        reflectionIntensity: clamp(baseCfg.reflectionIntensity * (0.85 + sceneLightHint.intensityWeight * 0.28), 0, 2.2),
        highlightIntensity: clamp(baseCfg.highlightIntensity * (0.85 + sceneLightHint.intensityWeight * 0.28), 0, 2.2),
      }
    : baseCfg;
  const localBox = computeObjectLocalTightBox(obj, doc) || {
    minX: 0,
    minY: 0,
    width: Math.max(12, obj.transform?.width || 100),
    height: Math.max(12, obj.transform?.height || 100),
  };
  const gTx = computeWaterDropGeometryTransform(cfg, localBox);
  const optics = solveWaterDropOptics(cfg, localBox);
  const shapes = getDropGeometryShapes(obj, doc);
  const uid = `wd_${obj.id}`;

  const defs = svgEl('defs');
  const clipId = `${uid}_clip`;
  const bodyGradId = `${uid}_body`;
  const shGradId = `${uid}_shgrad`;
  const causticGradId = `${uid}_caustic`;
  const specGradId = `${uid}_spec`;
  const bounceGradId = `${uid}_bounce`;
  const shBlurId = `${uid}_shblur`;
  const specBlurId = `${uid}_spblur`;
  const rimBlurId = `${uid}_rmblur`;
  const softBlurId = `${uid}_sfblur`;
  const refractId = `${uid}_refract`;
  const meniscusMaskId = `${uid}_menmask`;
  const chromaGradId = `${uid}_chgrad`;
  const chromaMaskId = `${uid}_chmask`;
  const chromaBlurId = `${uid}_chblur`;
  const backdropDefId = `${uid}_bdrop`;
  const isoRId = `${uid}_isor`;
  const isoGId = `${uid}_isog`;
  const isoBId = `${uid}_isob`;
  const chroma = optics.chromatic;

  const selfSceneId = `sc_obj_${obj.id}`;
  const backdropPriorEntries = Array.isArray(lgBackdrop?.priorEntries)
    ? lgBackdrop.priorEntries.filter((e) => e?.nodeId && !e.skipInBackdrop && e.nodeId !== selfSceneId && e.nodeId !== obj.id)
    : [];
  const backdropArtboards = Array.isArray(lgBackdrop?.artboards) ? lgBackdrop.artboards : [];
  const hasRealBackdrop = Boolean(lgBackdrop && (backdropPriorEntries.length > 0 || backdropArtboards.length > 0));
  const worldMat = hasRealBackdrop
    ? (lgBackdrop.objectWorldMatrix || computeCumulativeWorldMatrix(obj, doc, lgBackdrop.rootOffsetX || 0, lgBackdrop.rootOffsetY || 0))
    : null;
  const invWorldMat = worldMat ? invertAffineMatrix(worldMat) : null;
  const invWorldTransform = invWorldMat ? formatSvgMatrix(invWorldMat, 5) : null;

  // Non-filtered flat proxy inside <defs> so overlapping water drops refract each other in O(N) time
  const flatProxyG = svgEl('g', { id: `sc_wdflat_${obj.id}`, style: { pointerEvents: 'none' } });
  shapes.forEach((s) => {
    flatProxyG.appendChild(shapeToDom(s, {
      fill: cfg.tintColor,
      'fill-opacity': fmt(Math.max(0.16, Math.min(0.58, optics.bodyBaseOpacity * 0.65))),
      stroke: optics.meniscusHex,
      'stroke-opacity': 0.35,
      'stroke-width': 1,
    }));
  });
  defs.appendChild(flatProxyG);

  // Clip path preserving the exact source vector geometry
  defs.appendChild(
    svgEl('clipPath', { id: clipId }, shapes.map((s) => shapeToDom(s)))
  );

  // 1. Progressive drop shadow gradient (smooth light scatter falloff on flat surface)
  defs.appendChild(
    svgEl('radialGradient', { id: shGradId, cx: '50%', cy: '50%', r: '50%' }, [
      svgEl('stop', { offset: '0%', 'stop-color': '#020617', 'stop-opacity': optics.shadow.opacity }),
      svgEl('stop', { offset: `${Math.round(32 + cfg.shadowGradient * 18)}%`, 'stop-color': '#061224', 'stop-opacity': fmt(optics.shadow.opacity * (0.68 - cfg.shadowGradient * 0.22)) }),
      svgEl('stop', { offset: `${Math.round(68 + cfg.shadowGradient * 14)}%`, 'stop-color': '#0F172A', 'stop-opacity': fmt(optics.shadow.opacity * 0.22) }),
      svgEl('stop', { offset: '100%', 'stop-color': '#0F172A', 'stop-opacity': 0 }),
    ])
  );

  // 2. Transmitted lens caustic focus gradient inside the shadow
  defs.appendChild(
    svgEl('radialGradient', { id: causticGradId, cx: '50%', cy: '50%', r: '50%' }, [
      svgEl('stop', { offset: '0%', 'stop-color': '#FFFFFF', 'stop-opacity': optics.caustic.opacity }),
      svgEl('stop', { offset: '42%', 'stop-color': optics.caustic.colorHex, 'stop-opacity': fmt(optics.caustic.opacity * 0.62) }),
      svgEl('stop', { offset: '78%', 'stop-color': cfg.tintColor, 'stop-opacity': fmt(optics.caustic.opacity * 0.16) }),
      svgEl('stop', { offset: '100%', 'stop-color': cfg.tintColor, 'stop-opacity': 0 }),
    ])
  );

  // 3. Water volume body gradient (clearer center when real backdrop sits behind the drop)
  const bodyStopMid = fmt(0.42 + cfg.depth * 0.14);
  const bodyOpMul = hasRealBackdrop ? 0.58 : 1.0;
  defs.appendChild(
    svgEl('linearGradient', { id: bodyGradId, ...optics.gradCoords }, [
      svgEl('stop', { offset: '0%', 'stop-color': '#FFFFFF', 'stop-opacity': fmt((0.26 + cfg.reflectionIntensity * 0.16) * (hasRealBackdrop ? 0.72 : 1)) }),
      svgEl('stop', { offset: `${Math.round(Math.min(0.65, bodyStopMid) * 100)}%`, 'stop-color': cfg.tintColor, 'stop-opacity': fmt(optics.bodyBaseOpacity * 0.42 * bodyOpMul) }),
      svgEl('stop', { offset: '84%', 'stop-color': optics.deepWaterHex, 'stop-opacity': fmt(optics.bodyBaseOpacity * 0.68 * bodyOpMul) }),
      svgEl('stop', { offset: '100%', 'stop-color': optics.meniscusHex, 'stop-opacity': fmt(Math.min(0.88, optics.bodyBaseOpacity * 0.84 * (hasRealBackdrop ? 0.76 : 1))) }),
    ])
  );

  // 4. Primary curved specular reflection gradient
  defs.appendChild(
    svgEl('linearGradient', { id: specGradId, x1: '0%', y1: '0%', x2: '0%', y2: '100%' }, [
      svgEl('stop', { offset: '0%', 'stop-color': '#FFFFFF', 'stop-opacity': optics.primarySpec.opacity }),
      svgEl('stop', { offset: '58%', 'stop-color': '#FFFFFF', 'stop-opacity': fmt(optics.primarySpec.opacity * 0.46) }),
      svgEl('stop', { offset: '100%', 'stop-color': cfg.tintColor, 'stop-opacity': 0 }),
    ])
  );

  // 5. Opposite-rim internal bounce crescent gradient
  defs.appendChild(
    svgEl('radialGradient', { id: bounceGradId, cx: '50%', cy: '50%', r: '50%' }, [
      svgEl('stop', { offset: '0%', 'stop-color': '#FFFFFF', 'stop-opacity': optics.bounceRim.opacity }),
      svgEl('stop', { offset: '52%', 'stop-color': optics.bounceHex, 'stop-opacity': fmt(optics.bounceRim.opacity * 0.58) }),
      svgEl('stop', { offset: '100%', 'stop-color': cfg.tintColor, 'stop-opacity': 0 }),
    ])
  );

  // Filters: shadow blur, specular gloss blur, bounce blur, optical sharpness blur, Snell refraction map
  if (!lowComplexity && optics.shadow.blur > 0.2) {
    defs.appendChild(
      svgEl('filter', { id: shBlurId, x: '-65%', y: '-65%', width: '230%', height: '230%' }, [
        svgEl('feGaussianBlur', { stdDeviation: fmt(optics.shadow.blur * 0.52) }),
      ])
    );
  }
  if (!lowComplexity && optics.primarySpec.glossBlur > 0.2) {
    defs.appendChild(
      svgEl('filter', { id: specBlurId, x: '-45%', y: '-45%', width: '190%', height: '190%' }, [
        svgEl('feGaussianBlur', { stdDeviation: optics.primarySpec.glossBlur }),
      ])
    );
  }
  if (!lowComplexity && optics.bounceRim.blur > 0.2) {
    defs.appendChild(
      svgEl('filter', { id: rimBlurId, x: '-55%', y: '-55%', width: '210%', height: '210%' }, [
        svgEl('feGaussianBlur', { stdDeviation: optics.bounceRim.blur }),
      ])
    );
  }
  if (!lowComplexity && optics.edgeBlur > 0.2) {
    defs.appendChild(
      svgEl('filter', { id: softBlurId, x: '-35%', y: '-35%', width: '170%', height: '170%' }, [
        svgEl('feGaussianBlur', { stdDeviation: fmt(optics.edgeBlur * 0.55) }),
      ])
    );
  }

  // Shared world-aligned backdrop of real objects behind the water drop (stored once in <defs>)
  if (hasRealBackdrop && invWorldTransform) {
    const pad = Math.max(48, Math.ceil(optics.minR * 0.35 + (chroma?.shiftPx || 0) * 2 + 24));
    const bdropWrap = svgEl('g', { id: backdropDefId });
    bdropWrap.appendChild(
      svgEl('rect', {
        x: fmt(localBox.minX - pad),
        y: fmt(localBox.minY - pad),
        width: fmt(localBox.width + pad * 2),
        height: fmt(localBox.height + pad * 2),
        fill: lgBackdrop?.canvasBgColor || backdropArtboards[0]?.background || 'none',
        'fill-opacity': lgBackdrop?.canvasBgColor === 'none' ? 0 : 1,
      })
    );
    const worldG = svgEl('g', {
      'data-lg-world': obj.id,
      transform: invWorldTransform,
      style: { isolation: 'isolate' },
    });
    backdropArtboards.forEach((art) => {
      worldG.appendChild(svgEl('rect', {
        x: art.x,
        y: art.y,
        width: art.width,
        height: art.height,
        fill: art.background || '#FFFFFF',
      }));
    });
    backdropPriorEntries.forEach((entry) => {
      const refId = entry.flatNodeId || entry.nodeId;
      const useEl = svgEl('use', {
        href: `#${refId}`,
        transform: entry.extraTransform || undefined,
      });
      const needsWrap = (entry.layerOpacity !== undefined && entry.layerOpacity < 0.9999)
        || (entry.layerBlendMode && entry.layerBlendMode !== 'normal');
      if (needsWrap) {
        worldG.appendChild(svgEl('g', {
          opacity: entry.layerOpacity ?? 1,
          style: entry.layerBlendMode && entry.layerBlendMode !== 'normal' ? { mixBlendMode: entry.layerBlendMode } : undefined,
        }, [useEl]));
      } else {
        worldG.appendChild(useEl);
      }
    });
    bdropWrap.appendChild(worldG);
    defs.appendChild(bdropWrap);
  }

  // Real Snell refraction + 3-channel Cauchy R/G/B chromatic aberration filter applied to objects behind
  const shouldRefractBackdrop = !lowComplexity && hasRealBackdrop && invWorldTransform && (optics.refractionScale > 0.4 || (chroma?.enabled && chroma.intensity > 0.02));
  const shouldRefractOriginal = !lowComplexity && optics.refractionScale > 0.5 && typeof renderOriginalContent === 'function' && cfg.keepOriginalFillUnder;
  const useRefractFilter = shouldRefractBackdrop || shouldRefractOriginal;
  if (useRefractFilter) {
    const lensUrl = buildWaterDropLensMapDataUrl(cfg, localBox);
    if (lensUrl) {
      const prims = [
        svgEl('feImage', {
          href: lensUrl,
          x: fmt(localBox.minX),
          y: fmt(localBox.minY),
          width: fmt(localBox.width),
          height: fmt(localBox.height),
          preserveAspectRatio: 'none',
          result: 'wd_lens',
        }),
      ];
      let curResult = 'wd_disp';
      if (chroma?.enabled && chroma.intensity > 0.02) {
        // Split the REAL source pixels into Red, Green, and Blue displaced at distinct Snell angles
        prims.push(
          svgEl('feDisplacementMap', {
            in: 'SourceGraphic',
            in2: 'wd_lens',
            scale: chroma.filterScaleR,
            xChannelSelector: 'R',
            yChannelSelector: 'G',
            result: 'wd_disp_r',
          }),
          svgEl('feColorMatrix', {
            in: 'wd_disp_r',
            type: 'matrix',
            values: '1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0',
            result: 'wd_ch_r',
          }),
          svgEl('feDisplacementMap', {
            in: 'SourceGraphic',
            in2: 'wd_lens',
            scale: chroma.filterScaleG,
            xChannelSelector: 'R',
            yChannelSelector: 'G',
            result: 'wd_disp_g',
          }),
          svgEl('feColorMatrix', {
            in: 'wd_disp_g',
            type: 'matrix',
            values: '0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0',
            result: 'wd_ch_g',
          }),
          svgEl('feDisplacementMap', {
            in: 'SourceGraphic',
            in2: 'wd_lens',
            scale: chroma.filterScaleB,
            xChannelSelector: 'R',
            yChannelSelector: 'G',
            result: 'wd_disp_b',
          }),
          svgEl('feColorMatrix', {
            in: 'wd_disp_b',
            type: 'matrix',
            values: '0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0',
            result: 'wd_ch_b',
          }),
          svgEl('feBlend', { in: 'wd_ch_r', in2: 'wd_ch_g', mode: 'screen', result: 'wd_ch_rg' }),
          svgEl('feBlend', { in: 'wd_ch_rg', in2: 'wd_ch_b', mode: 'screen', result: 'wd_disp' })
        );
      } else {
        prims.push(
          svgEl('feDisplacementMap', {
            in: 'SourceGraphic',
            in2: 'wd_lens',
            scale: optics.refractionScale,
            xChannelSelector: 'R',
            yChannelSelector: 'G',
            result: 'wd_disp',
          })
        );
      }
      if (optics.internalBlur > 0.2) {
        prims.push(svgEl('feGaussianBlur', { in: curResult, stdDeviation: optics.internalBlur, result: 'wd_sharp' }));
        curResult = 'wd_sharp';
      }
      if (Math.abs(cfg.saturation - 1) > 0.02) {
        prims.push(svgEl('feColorMatrix', {
          in: curResult,
          type: 'saturate',
          values: fmt(cfg.saturation),
        }));
      }
      defs.appendChild(
        svgEl('filter', {
          id: refractId,
          filterUnits: 'userSpaceOnUse',
          'color-interpolation-filters': 'sRGB',
          x: fmt(localBox.minX - 48),
          y: fmt(localBox.minY - 48),
          width: fmt(localBox.width + 96),
          height: fmt(localBox.height + 96),
        }, prims)
      );
    }
  }

  // Channel-isolation filters & radial edge mask for shape-conforming R/G/B aberration on background objects
  if (!lowComplexity && hasRealBackdrop && invWorldTransform && chroma?.enabled) {
    const fBox = {
      filterUnits: 'userSpaceOnUse',
      'color-interpolation-filters': 'sRGB',
      x: fmt(localBox.minX - 60),
      y: fmt(localBox.minY - 60),
      width: fmt(localBox.width + 120),
      height: fmt(localBox.height + 120),
    };
    defs.appendChild(
      svgEl('filter', { id: isoRId, ...fBox }, [
        svgEl('feColorMatrix', { type: 'matrix', values: '1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0' }),
      ])
    );
    defs.appendChild(
      svgEl('filter', { id: isoGId, ...fBox }, [
        svgEl('feColorMatrix', { type: 'matrix', values: '0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0' }),
      ])
    );
    defs.appendChild(
      svgEl('filter', { id: isoBId, ...fBox }, [
        svgEl('feColorMatrix', { type: 'matrix', values: '0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0' }),
      ])
    );
    defs.appendChild(
      svgEl('radialGradient', {
        id: chromaGradId,
        gradientUnits: 'userSpaceOnUse',
        cx: chroma.maskCx,
        cy: chroma.maskCy,
        r: chroma.maskR,
      }, [
        svgEl('stop', { offset: '0%', 'stop-color': '#000000' }),
        svgEl('stop', { offset: `${chroma.innerStopPct}%`, 'stop-color': '#181818' }),
        svgEl('stop', { offset: `${chroma.midStopPct}%`, 'stop-color': '#9E9E9E' }),
        svgEl('stop', { offset: '100%', 'stop-color': '#FFFFFF' }),
      ])
    );
    defs.appendChild(
      svgEl('mask', {
        id: chromaMaskId,
        maskUnits: 'userSpaceOnUse',
        x: localBox.minX - 60,
        y: localBox.minY - 60,
        width: localBox.width + 120,
        height: localBox.height + 120,
      }, [
        svgEl('rect', {
          x: localBox.minX - 60,
          y: localBox.minY - 60,
          width: localBox.width + 120,
          height: localBox.height + 120,
          fill: `url(#${chromaGradId})`,
        }),
      ])
    );
    if (chroma.blur > 0.25) {
      defs.appendChild(
        svgEl('filter', { id: chromaBlurId, ...fBox }, [
          svgEl('feGaussianBlur', { stdDeviation: fmt(chroma.blur * 0.55) }),
        ])
      );
    }
  }

  // Inner meniscus mask to keep surface tension rim strictly inside the contour
  defs.appendChild(
    svgEl('mask', {
      id: meniscusMaskId,
      maskUnits: 'userSpaceOnUse',
      x: localBox.minX - 40,
      y: localBox.minY - 40,
      width: localBox.width + 80,
      height: localBox.height + 80,
    }, [
      svgEl('rect', { x: localBox.minX - 40, y: localBox.minY - 40, width: localBox.width + 80, height: localBox.height + 80, fill: '#000000' }),
      ...shapes.map((s) => shapeToDom(s, { fill: '#FFFFFF', stroke: 'none' })),
    ])
  );

  hostG.appendChild(defs);

  // Wrapper carrying non-destructive geometry shape transform
  const dropG = svgEl('g', {
    class: 'water-drop-layer',
    'data-water-drop': obj.id,
    transform: gTx.svgTransform,
  });

  // LAYER 1: Progressive Ground Shadow + Transmitted Lens Caustic Focus
  if (optics.shadow.opacity > 0.01) {
    const shGroup = svgEl('g', {
      opacity: 1,
      filter: !lowComplexity && optics.shadow.blur > 0.2 ? `url(#${shBlurId})` : undefined,
      transform: `translate(${fmt(optics.shadow.dx)}, ${fmt(optics.shadow.dy)}) translate(${fmt(optics.cx)}, ${fmt(optics.cy)}) scale(${optics.shadow.scale}) translate(${fmt(-optics.cx)}, ${fmt(-optics.cy)})`,
    });
    shapes.forEach((s) => {
      shGroup.appendChild(shapeToDom(s, { fill: `url(#${shGradId})`, stroke: 'none' }));
    });
    dropG.appendChild(shGroup);

    // Real water drop caustic: bright sunlight focused through curved water into the shadow!
    if (optics.caustic.opacity > 0.03) {
      dropG.appendChild(svgEl('ellipse', {
        cx: optics.caustic.cx,
        cy: optics.caustic.cy,
        rx: optics.caustic.rx,
        ry: optics.caustic.ry,
        fill: `url(#${causticGradId})`,
        transform: `rotate(${optics.caustic.angleDeg} ${optics.caustic.cx} ${optics.caustic.cy})`,
        filter: !lowComplexity && optics.shadow.blur > 0.2 ? `url(#${shBlurId})` : undefined,
        style: { mixBlendMode: 'screen' },
      }));
    }
  }

  // LAYER 2: Clipped Water Interior (Volume + Optional Refracted Original Fill + Internal Bounce + Speculars)
  const innerG = svgEl('g', {
    'clip-path': `url(#${clipId})`,
  });

  // LAYER 2A: Real Backdrop Objects Refracted with 3-Channel Cauchy Chromatic Aberration (R, G, B)
  if (hasRealBackdrop && invWorldTransform) {
    const bdropUse = svgEl('use', { href: `#${backdropDefId}` });
    innerG.appendChild(
      svgEl('g', {
        'data-wd-backdrop': obj.id,
        opacity: fmt(clamp(0.45 + cfg.transparency * 0.55, 0.2, 1)),
        filter: shouldRefractBackdrop ? `url(#${refractId})` : undefined,
      }, [bdropUse])
    );

    // Shape-conforming radial R/G/B split of the REAL objects behind the drop (zero fake neon paint!)
    if (!lowComplexity && chroma?.enabled && (chroma.opacityR > 0.02 || chroma.opacityB > 0.02)) {
      const chromaWrap = svgEl('g', {
        'data-wd-chroma': 'radial-rgb-backdrop',
        mask: `url(#${chromaMaskId})`,
        opacity: fmt(clamp(0.45 + chroma.intensity * 0.34, 0.25, 0.96)),
        filter: chroma.blur > 0.25 ? `url(#${chromaBlurId})` : undefined,
        style: { isolation: 'isolate' },
      });
      const makeRealChannel = (isoId, tx) =>
        svgEl('g', {
          transform: tx,
          style: { mixBlendMode: 'screen' },
        }, [
          svgEl('use', {
            href: `#${backdropDefId}`,
            filter: `url(#${isoId})`,
          }),
        ]);
      chromaWrap.appendChild(makeRealChannel(isoRId, chroma.transformR));
      chromaWrap.appendChild(makeRealChannel(isoGId, chroma.transformG));
      chromaWrap.appendChild(makeRealChannel(isoBId, chroma.transformB));
      innerG.appendChild(chromaWrap);
    }
  }

  // Optional underlying original content refracted via Snell normal map
  if (cfg.keepOriginalFillUnder && typeof renderOriginalContent === 'function') {
    const under = renderOriginalContent();
    if (under) {
      innerG.appendChild(
        svgEl('g', {
          opacity: fmt(clamp(0.32 + cfg.transparency * 0.58, 0.2, 0.96)),
          filter: useRefractFilter ? `url(#${refractId})` : undefined,
        }, [under])
      );
    }
  }

  // Main water translucent volume fill
  const bodyG = svgEl('g', {
    filter: !lowComplexity && optics.edgeBlur > 0.2 ? `url(#${softBlurId})` : undefined,
  });
  shapes.forEach((s) => {
    bodyG.appendChild(shapeToDom(s, { fill: `url(#${bodyGradId})`, stroke: 'none' }));
  });
  innerG.appendChild(bodyG);

  // Opposite-rim internal refracted bounce glow (makes drop pop with 3D glass-like volume!)
  if (optics.bounceRim.opacity > 0.02) {
    innerG.appendChild(svgEl('ellipse', {
      cx: optics.bounceRim.cx,
      cy: optics.bounceRim.cy,
      rx: optics.bounceRim.rx,
      ry: optics.bounceRim.ry,
      fill: `url(#${bounceGradId})`,
      transform: `rotate(${optics.bounceRim.angleDeg} ${optics.bounceRim.cx} ${optics.bounceRim.cy})`,
      filter: !lowComplexity && optics.bounceRim.blur > 0.2 ? `url(#${rimBlurId})` : undefined,
      style: { mixBlendMode: 'screen' },
    }));
  }

  // Surface tension dark meniscus rim strictly inside contour
  const meniscusRimW = Math.max(1.2, optics.minR * (0.08 + cfg.surfaceTension * 0.06));
  const meniscusG = svgEl('g', {
    mask: `url(#${meniscusMaskId})`,
    opacity: optics.meniscusOp,
    filter: !lowComplexity && optics.edgeBlur > 0.2 ? `url(#${softBlurId})` : undefined,
  });
  shapes.forEach((s) => {
    meniscusG.appendChild(shapeToDom(s, {
      fill: 'none',
      stroke: optics.meniscusHex,
      'stroke-width': fmt(meniscusRimW),
    }));
  });
  innerG.appendChild(meniscusG);

  // Subtle light-side Fresnel edge rim reflection
  if (optics.edgeSpecOp > 0.02) {
    const edgeHiG = svgEl('g', {
      mask: `url(#${meniscusMaskId})`,
      opacity: optics.edgeSpecOp,
      transform: `translate(${fmt(optics.lx * -1.4)}, ${fmt(optics.ly * -1.4)})`,
      style: { mixBlendMode: 'screen' },
    });
    shapes.forEach((s) => {
      edgeHiG.appendChild(shapeToDom(s, {
        fill: 'none',
        stroke: '#FFFFFF',
        'stroke-width': fmt(Math.max(1.2, meniscusRimW * 0.42)),
      }));
    });
    innerG.appendChild(edgeHiG);
  }

  // Primary glossy curved specular reflection crescent
  if (optics.primarySpec.opacity > 0.02) {
    innerG.appendChild(svgEl('ellipse', {
      cx: optics.primarySpec.cx,
      cy: optics.primarySpec.cy,
      rx: optics.primarySpec.rx,
      ry: optics.primarySpec.ry,
      fill: `url(#${specGradId})`,
      transform: `rotate(${optics.primarySpec.angleDeg} ${optics.primarySpec.cx} ${optics.primarySpec.cy})`,
      filter: !lowComplexity && optics.primarySpec.glossBlur > 0.2 ? `url(#${specBlurId})` : undefined,
    }));
  }

  // Crisp pinpoint highlight glints
  if (optics.pinGlint.opacity > 0.02) {
    innerG.appendChild(svgEl('circle', {
      cx: optics.pinGlint.cx,
      cy: optics.pinGlint.cy,
      r: optics.pinGlint.r,
      fill: '#FFFFFF',
      opacity: optics.pinGlint.opacity,
    }));
    innerG.appendChild(svgEl('circle', {
      cx: optics.secGlint.cx,
      cy: optics.secGlint.cy,
      r: optics.secGlint.r,
      fill: '#FFFFFF',
      opacity: optics.secGlint.opacity,
    }));
  }

  dropG.appendChild(innerG);

  // Subtle crisp outer rim definition (water surface boundary sheen)
  const rimStrokeG = svgEl('g', {
    opacity: fmt(clamp(0.18 + cfg.edgeReflection * 0.22, 0.08, 0.54)),
  });
  shapes.forEach((s) => {
    rimStrokeG.appendChild(shapeToDom(s, {
      fill: 'none',
      stroke: optics.meniscusHex,
      'stroke-width': 0.85,
    }));
  });
  dropG.appendChild(rimStrokeG);

  // LAYER 3: Preserved Original Vector Outline (if enabled and stroke exists)
  if (cfg.preserveOutline !== false && obj.stroke?.width > 0 && resolvedStrokeColor) {
    shapes.forEach((s) => {
      if (s.kind === 'text') return;
      dropG.appendChild(shapeToDom(s, {
        fill: 'none',
        stroke: resolvedStrokeColor,
        'stroke-width': obj.stroke.width,
        'stroke-opacity': obj.stroke.opacity ?? 1,
        'stroke-dasharray': dashArray,
        'stroke-dashoffset': obj.stroke?.dashOffset ? obj.stroke.dashOffset : undefined,
        'stroke-linecap': obj.stroke?.lineCap || 'round',
        'stroke-linejoin': obj.stroke?.lineJoin || 'round',
        'marker-start': startMarkerId ? `url(#${startMarkerId})` : undefined,
        'marker-end': endMarkerId ? `url(#${endMarkerId})` : undefined,
      }));
    });
  }

  hostG.appendChild(dropG);
}

/**
 * Generates clean, self-contained, resolution-independent SVG markup for Water Drop export.
 */
export function buildWaterDropExportSvg(obj, objOutId, doc, allocId, defsArr, options = {}) {
  const {
    commonAttrs = '',
    strokeColor = null,
    strokeWidth = 0,
    strokeOpacity = 1,
    dashArrayAttr = '',
    lgBackdrop = null,
  } = options;

  const baseCfg = normalizeWaterDropConfig(obj.waterDrop);
  const sceneLightHint = baseCfg.followSceneLight !== false
    ? computeSceneLightHintForObject(obj, doc, lgBackdrop?.artboards?.[0] || null)
    : null;
  const cfg = sceneLightHint
    ? {
        ...baseCfg,
        lightAngle: sceneLightHint.lightAngle,
        lightX: sceneLightHint.lightX,
        lightY: sceneLightHint.lightY,
        shadowDirection: baseCfg.shadowFollowLight !== false ? sceneLightHint.shadowDirection : baseCfg.shadowDirection,
        reflectionIntensity: clamp(baseCfg.reflectionIntensity * (0.85 + sceneLightHint.intensityWeight * 0.28), 0, 2.2),
        highlightIntensity: clamp(baseCfg.highlightIntensity * (0.85 + sceneLightHint.intensityWeight * 0.28), 0, 2.2),
      }
    : baseCfg;
  const localBox = computeObjectLocalTightBox(obj, doc) || {
    minX: 0,
    minY: 0,
    width: Math.max(12, obj.transform?.width || 100),
    height: Math.max(12, obj.transform?.height || 100),
  };
  const gTx = computeWaterDropGeometryTransform(cfg, localBox);
  const optics = solveWaterDropOptics(cfg, localBox);
  const shapes = getDropGeometryShapes(obj, doc);

  const clipId = allocId(`wdclip_${objOutId}`, 'wdclip');
  const bodyGradId = allocId(`wdbody_${objOutId}`, 'wdbody');
  const shGradId = allocId(`wdshg_${objOutId}`, 'wdshg');
  const causticGradId = allocId(`wdcaus_${objOutId}`, 'wdcaus');
  const specGradId = allocId(`wdspec_${objOutId}`, 'wdspec');
  const bounceGradId = allocId(`wdbnc_${objOutId}`, 'wdbnc');
  const shBlurId = allocId(`wdshb_${objOutId}`, 'wdshb');
  const specBlurId = allocId(`wdspb_${objOutId}`, 'wdspb');
  const rimBlurId = allocId(`wdrmb_${objOutId}`, 'wdrmb');
  const maskId = allocId(`wdmsk_${objOutId}`, 'wdmsk');
  const chroma = optics.chromatic;

  // Flat proxy inside <defs> for safe O(N) references by later Water Drop objects
  const flatId = `wdflat_${objOutId}`;
  defsArr.push(
    `<g id="${flatId}" style="pointer-events:none">` +
    shapes.map((s) => shapeToMarkup(s, `fill="${escapeXml(cfg.tintColor)}" fill-opacity="${fmt(Math.max(0.16, Math.min(0.58, optics.bodyBaseOpacity * 0.65)))}" stroke="${escapeXml(optics.meniscusHex)}" stroke-opacity="0.35" stroke-width="1"`)).join('') +
    `</g>`
  );

  const backdropPriorEntries = Array.isArray(lgBackdrop?.priorEntries)
    ? lgBackdrop.priorEntries.filter((e) => e?.nodeId && !e.skipInBackdrop && e.nodeId !== objOutId && e.nodeId !== obj.id)
    : [];
  const backdropArtboards = Array.isArray(lgBackdrop?.artboards) ? lgBackdrop.artboards : [];
  const hasRealBackdrop = Boolean(lgBackdrop && (backdropPriorEntries.length > 0 || backdropArtboards.length > 0));
  const worldMat = hasRealBackdrop
    ? (lgBackdrop.objectWorldMatrix || computeCumulativeWorldMatrix(obj, doc, lgBackdrop.rootOffsetX || 0, lgBackdrop.rootOffsetY || 0))
    : null;
  const invWorldMat = worldMat ? invertAffineMatrix(worldMat) : null;
  const invWorldTransform = invWorldMat ? formatSvgMatrix(invWorldMat, 5) : null;

  defsArr.push(`<clipPath id="${clipId}">${shapes.map((s) => shapeToMarkup(s)).join('')}</clipPath>`);
  defsArr.push(
    `<radialGradient id="${shGradId}" cx="50%" cy="50%" r="50%">` +
    `<stop offset="0%" stop-color="#020617" stop-opacity="${optics.shadow.opacity}"/>` +
    `<stop offset="${Math.round(32 + cfg.shadowGradient * 18)}%" stop-color="#061224" stop-opacity="${fmt(optics.shadow.opacity * (0.68 - cfg.shadowGradient * 0.22))}"/>` +
    `<stop offset="${Math.round(68 + cfg.shadowGradient * 14)}%" stop-color="#0F172A" stop-opacity="${fmt(optics.shadow.opacity * 0.22)}"/>` +
    `<stop offset="100%" stop-color="#0F172A" stop-opacity="0"/>` +
    `</radialGradient>`
  );
  defsArr.push(
    `<radialGradient id="${causticGradId}" cx="50%" cy="50%" r="50%">` +
    `<stop offset="0%" stop-color="#FFFFFF" stop-opacity="${optics.caustic.opacity}"/>` +
    `<stop offset="42%" stop-color="${escapeXml(optics.caustic.colorHex)}" stop-opacity="${fmt(optics.caustic.opacity * 0.62)}"/>` +
    `<stop offset="100%" stop-color="${escapeXml(cfg.tintColor)}" stop-opacity="0"/>` +
    `</radialGradient>`
  );
  const bodyStopMid = Math.round(Math.min(0.65, 0.42 + cfg.depth * 0.14) * 100);
  const bodyOpMul = hasRealBackdrop ? 0.58 : 1.0;
  defsArr.push(
    `<linearGradient id="${bodyGradId}" x1="${optics.gradCoords.x1}" y1="${optics.gradCoords.y1}" x2="${optics.gradCoords.x2}" y2="${optics.gradCoords.y2}">` +
    `<stop offset="0%" stop-color="#FFFFFF" stop-opacity="${fmt((0.26 + cfg.reflectionIntensity * 0.16) * (hasRealBackdrop ? 0.72 : 1))}"/>` +
    `<stop offset="${bodyStopMid}%" stop-color="${escapeXml(cfg.tintColor)}" stop-opacity="${fmt(optics.bodyBaseOpacity * 0.42 * bodyOpMul)}"/>` +
    `<stop offset="84%" stop-color="${escapeXml(optics.deepWaterHex)}" stop-opacity="${fmt(optics.bodyBaseOpacity * 0.68 * bodyOpMul)}"/>` +
    `<stop offset="100%" stop-color="${escapeXml(optics.meniscusHex)}" stop-opacity="${fmt(Math.min(0.88, optics.bodyBaseOpacity * 0.84 * (hasRealBackdrop ? 0.76 : 1)))}"/>` +
    `</linearGradient>`
  );
  defsArr.push(
    `<linearGradient id="${specGradId}" x1="0%" y1="0%" x2="0%" y2="100%">` +
    `<stop offset="0%" stop-color="#FFFFFF" stop-opacity="${optics.primarySpec.opacity}"/>` +
    `<stop offset="58%" stop-color="#FFFFFF" stop-opacity="${fmt(optics.primarySpec.opacity * 0.46)}"/>` +
    `<stop offset="100%" stop-color="${escapeXml(cfg.tintColor)}" stop-opacity="0"/>` +
    `</linearGradient>`
  );
  defsArr.push(
    `<radialGradient id="${bounceGradId}" cx="50%" cy="50%" r="50%">` +
    `<stop offset="0%" stop-color="#FFFFFF" stop-opacity="${optics.bounceRim.opacity}"/>` +
    `<stop offset="52%" stop-color="${escapeXml(optics.bounceHex)}" stop-opacity="${fmt(optics.bounceRim.opacity * 0.58)}"/>` +
    `<stop offset="100%" stop-color="${escapeXml(cfg.tintColor)}" stop-opacity="0"/>` +
    `</radialGradient>`
  );
  defsArr.push(`<filter id="${shBlurId}" x="-65%" y="-65%" width="230%" height="230%"><feGaussianBlur stdDeviation="${fmt(optics.shadow.blur * 0.52)}"/></filter>`);
  defsArr.push(`<filter id="${specBlurId}" x="-45%" y="-45%" width="190%" height="190%"><feGaussianBlur stdDeviation="${optics.primarySpec.glossBlur}"/></filter>`);
  defsArr.push(`<filter id="${rimBlurId}" x="-55%" y="-55%" width="210%" height="210%"><feGaussianBlur stdDeviation="${optics.bounceRim.blur}"/></filter>`);
  defsArr.push(
    `<mask id="${maskId}" maskUnits="userSpaceOnUse" x="${fmt(localBox.minX - 40)}" y="${fmt(localBox.minY - 40)}" width="${fmt(localBox.width + 80)}" height="${fmt(localBox.height + 80)}"><rect x="${fmt(localBox.minX - 40)}" y="${fmt(localBox.minY - 40)}" width="${fmt(localBox.width + 80)}" height="${fmt(localBox.height + 80)}" fill="#000000"/>` +
    shapes.map((s) => shapeToMarkup(s, 'fill="#FFFFFF" stroke="none"')).join('') +
    `</mask>`
  );

  // Real backdrop & radial RGB chromatic aberration on the actual objects behind the drop
  let backdropMarkup = '';
  let chromaMarkup = '';
  if (hasRealBackdrop && invWorldTransform) {
    const backdropDefId = allocId(`wdbd_${objOutId}`, 'wdbd');
    const pad = Math.max(48, Math.ceil(optics.minR * 0.35 + (chroma?.shiftPx || 0) * 2 + 24));
    const artRects = backdropArtboards
      .map((art) => `<rect x="${fmt(art.x)}" y="${fmt(art.y)}" width="${fmt(art.width)}" height="${fmt(art.height)}" fill="${escapeXml(art.background || '#FFFFFF')}"/>`)
      .join('');
    const useRefs = backdropPriorEntries
      .map((entry) => {
        const refId = entry.flatNodeId || entry.nodeId;
        const txAttr = entry.extraTransform ? ` transform="${escapeXml(entry.extraTransform)}"` : '';
        const useStr = `<use href="#${escapeXml(refId)}"${txAttr}/>`;
        const needsWrap = (entry.layerOpacity !== undefined && entry.layerOpacity < 0.9999)
          || (entry.layerBlendMode && entry.layerBlendMode !== 'normal');
        if (!needsWrap) return useStr;
        const blendStyle = entry.layerBlendMode && entry.layerBlendMode !== 'normal'
          ? ` style="mix-blend-mode:${escapeXml(entry.layerBlendMode)}"`
          : '';
        return `<g opacity="${fmt(entry.layerOpacity ?? 1)}"${blendStyle}>${useStr}</g>`;
      })
      .join('');
    const bgFill = lgBackdrop?.canvasBgColor === 'none'
      ? 'fill="none"'
      : `fill="${escapeXml(lgBackdrop?.canvasBgColor || backdropArtboards[0]?.background || 'none')}"`;
    defsArr.push(
      `<g id="${backdropDefId}">` +
      `<rect x="${fmt(localBox.minX - pad)}" y="${fmt(localBox.minY - pad)}" width="${fmt(localBox.width + pad * 2)}" height="${fmt(localBox.height + pad * 2)}" ${bgFill}/>` +
      `<g transform="${escapeXml(invWorldTransform)}" style="isolation:isolate">${artRects}${useRefs}</g>` +
      `</g>`
    );

    let filterAttr = '';
    if (optics.refractionScale > 0.4 || (chroma?.enabled && chroma.intensity > 0.02)) {
      const lensUrl = buildWaterDropLensMapDataUrl(cfg, localBox);
      if (lensUrl) {
        const refractId = allocId(`wdref_${objOutId}`, 'wdref');
        let core = `<feImage href="${escapeXml(lensUrl)}" x="${fmt(localBox.minX)}" y="${fmt(localBox.minY)}" width="${fmt(localBox.width)}" height="${fmt(localBox.height)}" preserveAspectRatio="none" result="wd_lens"/>`;
        let curRes = 'wd_disp';
        if (chroma?.enabled && chroma.intensity > 0.02) {
          core +=
            `<feDisplacementMap in="SourceGraphic" in2="wd_lens" scale="${chroma.filterScaleR}" xChannelSelector="R" yChannelSelector="G" result="wd_dr"/>` +
            `<feColorMatrix in="wd_dr" type="matrix" values="1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0" result="wd_cr"/>` +
            `<feDisplacementMap in="SourceGraphic" in2="wd_lens" scale="${chroma.filterScaleG}" xChannelSelector="R" yChannelSelector="G" result="wd_dg"/>` +
            `<feColorMatrix in="wd_dg" type="matrix" values="0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0" result="wd_cg"/>` +
            `<feDisplacementMap in="SourceGraphic" in2="wd_lens" scale="${chroma.filterScaleB}" xChannelSelector="R" yChannelSelector="G" result="wd_db"/>` +
            `<feColorMatrix in="wd_db" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0" result="wd_cb"/>` +
            `<feBlend in="wd_cr" in2="wd_cg" mode="screen" result="wd_crg"/>` +
            `<feBlend in="wd_crg" in2="wd_cb" mode="screen" result="wd_disp"/>`;
        } else {
          core += `<feDisplacementMap in="SourceGraphic" in2="wd_lens" scale="${optics.refractionScale}" xChannelSelector="R" yChannelSelector="G" result="wd_disp"/>`;
        }
        if (optics.internalBlur > 0.2) {
          core += `<feGaussianBlur in="${curRes}" stdDeviation="${optics.internalBlur}" result="wd_sharp"/>`;
          curRes = 'wd_sharp';
        }
        if (Math.abs(cfg.saturation - 1) > 0.02) {
          core += `<feColorMatrix in="${curRes}" type="saturate" values="${fmt(cfg.saturation)}"/>`;
        }
        defsArr.push(
          `<filter id="${refractId}" filterUnits="userSpaceOnUse" color-interpolation-filters="sRGB" x="${fmt(localBox.minX - 48)}" y="${fmt(localBox.minY - 48)}" width="${fmt(localBox.width + 96)}" height="${fmt(localBox.height + 96)}">${core}</filter>`
        );
        filterAttr = ` filter="url(#${refractId})"`;
      }
    }

    backdropMarkup = `<g data-wd-backdrop="${escapeXml(obj.id)}" opacity="${fmt(clamp(0.45 + cfg.transparency * 0.55, 0.2, 1))}"${filterAttr}><use href="#${backdropDefId}"/></g>`;

    if (chroma?.enabled && (chroma.opacityR > 0.02 || chroma.opacityB > 0.02)) {
      const isoRId = allocId(`wdir_${objOutId}`, 'wdir');
      const isoGId = allocId(`wdig_${objOutId}`, 'wdig');
      const isoBId = allocId(`wdib_${objOutId}`, 'wdib');
      const chromaGradId = allocId(`wdchg_${objOutId}`, 'wdchg');
      const chromaMaskId = allocId(`wdchm_${objOutId}`, 'wdchm');
      const fCoords = `filterUnits="userSpaceOnUse" color-interpolation-filters="sRGB" x="${fmt(localBox.minX - 60)}" y="${fmt(localBox.minY - 60)}" width="${fmt(localBox.width + 120)}" height="${fmt(localBox.height + 120)}"`;
      defsArr.push(`<filter id="${isoRId}" ${fCoords}><feColorMatrix type="matrix" values="1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0"/></filter>`);
      defsArr.push(`<filter id="${isoGId}" ${fCoords}><feColorMatrix type="matrix" values="0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0"/></filter>`);
      defsArr.push(`<filter id="${isoBId}" ${fCoords}><feColorMatrix type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0"/></filter>`);
      defsArr.push(
        `<radialGradient id="${chromaGradId}" gradientUnits="userSpaceOnUse" cx="${chroma.maskCx}" cy="${chroma.maskCy}" r="${chroma.maskR}">` +
        `<stop offset="0%" stop-color="#000000"/>` +
        `<stop offset="${chroma.innerStopPct}%" stop-color="#181818"/>` +
        `<stop offset="${chroma.midStopPct}%" stop-color="#9E9E9E"/>` +
        `<stop offset="100%" stop-color="#FFFFFF"/>` +
        `</radialGradient>`
      );
      defsArr.push(
        `<mask id="${chromaMaskId}" maskUnits="userSpaceOnUse" x="${fmt(localBox.minX - 60)}" y="${fmt(localBox.minY - 60)}" width="${fmt(localBox.width + 120)}" height="${fmt(localBox.height + 120)}"><rect x="${fmt(localBox.minX - 60)}" y="${fmt(localBox.minY - 60)}" width="${fmt(localBox.width + 120)}" height="${fmt(localBox.height + 120)}" fill="url(#${chromaGradId})"/></mask>`
      );
      let blurAttr = '';
      if (chroma.blur > 0.25) {
        const chromaBlurId = allocId(`wdchb_${objOutId}`, 'wdchb');
        defsArr.push(`<filter id="${chromaBlurId}" ${fCoords}><feGaussianBlur stdDeviation="${fmt(chroma.blur * 0.55)}"/></filter>`);
        blurAttr = ` filter="url(#${chromaBlurId})"`;
      }
      chromaMarkup =
        `<g data-wd-chroma="radial-rgb-backdrop" mask="url(#${chromaMaskId})" opacity="${fmt(clamp(0.45 + chroma.intensity * 0.34, 0.25, 0.96))}"${blurAttr} style="isolation:isolate">` +
        `<g transform="${escapeXml(chroma.transformR)}" style="mix-blend-mode:screen"><use href="#${backdropDefId}" filter="url(#${isoRId})"/></g>` +
        `<g transform="${escapeXml(chroma.transformG)}" style="mix-blend-mode:screen"><use href="#${backdropDefId}" filter="url(#${isoGId})"/></g>` +
        `<g transform="${escapeXml(chroma.transformB)}" style="mix-blend-mode:screen"><use href="#${backdropDefId}" filter="url(#${isoBId})"/></g>` +
        `</g>`;
    }
  }

  const meniscusRimW = fmt(Math.max(1.2, optics.minR * (0.08 + cfg.surfaceTension * 0.06)));
  const shMarkup = optics.shadow.opacity > 0.01
    ? `<g filter="url(#${shBlurId})" transform="translate(${fmt(optics.shadow.dx)}, ${fmt(optics.shadow.dy)}) translate(${fmt(optics.cx)}, ${fmt(optics.cy)}) scale(${optics.shadow.scale}) translate(${fmt(-optics.cx)}, ${fmt(-optics.cy)})">${shapes.map((s) => shapeToMarkup(s, `fill="url(#${shGradId})" stroke="none"`)).join('')}</g>` +
      (optics.caustic.opacity > 0.03
        ? `<ellipse cx="${optics.caustic.cx}" cy="${optics.caustic.cy}" rx="${optics.caustic.rx}" ry="${optics.caustic.ry}" fill="url(#${causticGradId})" transform="rotate(${optics.caustic.angleDeg} ${optics.caustic.cx} ${optics.caustic.cy})" filter="url(#${shBlurId})"/>`
        : '')
    : '';

  const outlineMarkup = cfg.preserveOutline !== false && strokeWidth > 0 && strokeColor
    ? shapes
        .filter((s) => s.kind !== 'text')
        .map((s) => shapeToMarkup(s, `fill="none" stroke="${escapeXml(strokeColor)}" stroke-width="${fmt(strokeWidth)}" stroke-opacity="${fmt(strokeOpacity)}"${dashArrayAttr ? ` ${dashArrayAttr}` : ''}`))
        .join('')
    : '';

  return (
    `<g id="${objOutId}" ${commonAttrs}>` +
    `<g transform="${escapeXml(gTx.svgTransform)}" data-water-drop="${escapeXml(obj.id)}">` +
    shMarkup +
    `<g clip-path="url(#${clipId})">` +
    backdropMarkup +
    chromaMarkup +
    shapes.map((s) => shapeToMarkup(s, `fill="url(#${bodyGradId})" stroke="none"`)).join('') +
    (optics.bounceRim.opacity > 0.02
      ? `<ellipse cx="${optics.bounceRim.cx}" cy="${optics.bounceRim.cy}" rx="${optics.bounceRim.rx}" ry="${optics.bounceRim.ry}" fill="url(#${bounceGradId})" transform="rotate(${optics.bounceRim.angleDeg} ${optics.bounceRim.cx} ${optics.bounceRim.cy})" filter="url(#${rimBlurId})"/>`
      : '') +
    `<g mask="url(#${maskId})" opacity="${optics.meniscusOp}">${shapes.map((s) => shapeToMarkup(s, `fill="none" stroke="${escapeXml(optics.meniscusHex)}" stroke-width="${meniscusRimW}"`)).join('')}</g>` +
    (optics.edgeSpecOp > 0.02
      ? `<g mask="url(#${maskId})" opacity="${optics.edgeSpecOp}" transform="translate(${fmt(optics.lx * -1.4)}, ${fmt(optics.ly * -1.4)})">${shapes.map((s) => shapeToMarkup(s, `fill="none" stroke="#FFFFFF" stroke-width="${fmt(Math.max(1.2, Number(meniscusRimW) * 0.42))}"`)).join('')}</g>`
      : '') +
    (optics.primarySpec.opacity > 0.02
      ? `<ellipse cx="${optics.primarySpec.cx}" cy="${optics.primarySpec.cy}" rx="${optics.primarySpec.rx}" ry="${optics.primarySpec.ry}" fill="url(#${specGradId})" transform="rotate(${optics.primarySpec.angleDeg} ${optics.primarySpec.cx} ${optics.primarySpec.cy})" filter="url(#${specBlurId})"/>`
      : '') +
    (optics.pinGlint.opacity > 0.02
      ? `<circle cx="${optics.pinGlint.cx}" cy="${optics.pinGlint.cy}" r="${optics.pinGlint.r}" fill="#FFFFFF" opacity="${optics.pinGlint.opacity}"/>` +
        `<circle cx="${optics.secGlint.cx}" cy="${optics.secGlint.cy}" r="${optics.secGlint.r}" fill="#FFFFFF" opacity="${optics.secGlint.opacity}"/>`
      : '') +
    `</g>` +
    `<g opacity="${fmt(Math.min(0.54, 0.18 + cfg.edgeReflection * 0.22))}">${shapes.map((s) => shapeToMarkup(s, `fill="none" stroke="${escapeXml(optics.meniscusHex)}" stroke-width="0.85"`)).join('')}</g>` +
    outlineMarkup +
    `</g></g>`
  );
}
