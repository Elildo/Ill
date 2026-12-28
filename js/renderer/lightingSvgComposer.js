import { svgEl } from '../core/dom.js';
import { clamp } from '../geometry/math.js';
import {
  computeLightField2D,
  extractArtboardObstacles,
  isLightVisibleInTree,
  mixRgb,
  parseHexRgb,
  rgbToHex,
  sampleFalloffCurve,
} from '../geometry/lighting2dEngine.js';

function fmt(val, p = 2) {
  const n = Number(val);
  if (!Number.isFinite(n)) return '0';
  return Number(n.toFixed(p)).toString();
}

const FALLOFF_STOP_POSITIONS = [0, 0.14, 0.32, 0.54, 0.78, 1];

function buildMaskFalloffStops(cfg, maskRevealStrength) {
  return FALLOFF_STOP_POSITIONS.map((t) => {
    const atten = t === 0 ? 1 : t === 1 ? 0 : sampleFalloffCurve(cfg.falloffType, cfg.dispersion, t);
    const op = maskRevealStrength * atten;
    const gray = Math.round(255 * clamp(1 - atten * 0.85, 0, 1));
    return {
      offset: `${Math.round(t * 100)}%`,
      color: t === 0 || t === 1 ? '#000000' : rgbToHex({ r: gray, g: gray, b: gray }),
      opacity: fmt(op, 3),
    };
  });
}

function buildBeamFalloffStops(cfg, coreTint, effHex, beamStrength) {
  const dispNorm = clamp(cfg.dispersion / 100, 0, 1);
  const peakOp = clamp(beamStrength * 0.58, 0.04, 0.94);
  const peakRgb = parseHexRgb(coreTint);
  const edgeRgb = parseHexRgb(effHex);
  return FALLOFF_STOP_POSITIONS.map((t) => {
    const atten = t === 0 ? 1 : t === 1 ? 0 : sampleFalloffCurve(cfg.falloffType, cfg.dispersion, t);
    const tintBlend = clamp(t / (0.35 + dispNorm * 0.25), 0, 1);
    const col = t === 0 ? coreTint : t >= 0.5 ? effHex : rgbToHex(mixRgb(peakRgb, edgeRgb, tintBlend));
    return {
      offset: `${Math.round(t * 100)}%`,
      color: col,
      opacity: fmt(peakOp * atten, 3),
    };
  });
}

function calibratedSampleOpacity(totalTargetOp, sampleCount) {
  if (sampleCount <= 1) return clamp(totalTargetOp, 0, 1);
  const target = clamp(totalTargetOp, 0.02, 0.985);
  return clamp(1 - Math.pow(1 - target, 1 / sampleCount), 0.03, 0.94);
}

function ptsToPathD(pts, p = 2) {
  if (!pts || pts.length < 3) return '';
  let d = `M ${fmt(pts[0].x, p)} ${fmt(pts[0].y, p)}`;
  for (let i = 1; i < pts.length; i++) {
    d += ` L ${fmt(pts[i].x, p)} ${fmt(pts[i].y, p)}`;
  }
  return d + ' Z';
}

function polysToPathD(polys, shiftX = 0, shiftY = 0, p = 2) {
  if (!polys || polys.length === 0) return '';
  const parts = [];
  for (const poly of polys) {
    const pts = poly?.pts;
    if (!pts || pts.length < 2) continue;
    let d = `M ${fmt(pts[0].x - shiftX, p)} ${fmt(pts[0].y - shiftY, p)}`;
    for (let i = 1; i < pts.length; i++) {
      d += ` L ${fmt(pts[i].x - shiftX, p)} ${fmt(pts[i].y - shiftY, p)}`;
    }
    if (poly.closed && pts.length >= 3) d += ' Z';
    parts.push(d);
  }
  return parts.join(' ');
}

function rimPtsToPathD(pts, closed = false, shiftX = 0, shiftY = 0, p = 2) {
  if (!pts || pts.length < 2) return '';
  let d = `M ${fmt(pts[0].x - shiftX, p)} ${fmt(pts[0].y - shiftY, p)}`;
  for (let i = 1; i < pts.length; i++) {
    d += ` L ${fmt(pts[i].x - shiftX, p)} ${fmt(pts[i].y - shiftY, p)}`;
  }
  if (closed && pts.length >= 3) d += ' Z';
  return d;
}

function ptsToPolygonAttr(pts, p = 2) {
  if (!pts || pts.length < 3) return '';
  return pts.map((pt) => `${fmt(pt.x, p)},${fmt(pt.y, p)}`).join(' ');
}

export function getVisibleLightsForArtboard(doc, artboard, overridesMap = null) {
  if (!doc || !artboard) return [];
  const layerMap = new Map((doc.layers || []).map((l) => [l.id, l]));
  const lights = [];

  const scanLayer = (layer) => {
    if (!layer || layer.visible === false) return;
    for (const oid of layer.objectIds || []) {
      const base = doc.objects?.[oid];
      const obj = overridesMap?.get?.(oid) || base;
      if (!obj || obj.kind !== 'light') continue;
      if (obj.artboardId && obj.artboardId !== artboard.id) continue;
      if (!isLightVisibleInTree(doc, obj, layerMap)) continue;
      lights.push(obj);
    }
    for (const cid of layer.childLayerIds || []) {
      const sub = layerMap.get(cid);
      if (sub) scanLayer(sub);
    }
  };

  for (const l of doc.layers || []) {
    if (!l.parentLayerId) scanLayer(l);
  }
  return lights;
}

const lightFieldCacheByObstacles = new WeakMap();

function getCachedLightField(obstacles, lightObj, artboard, artSig) {
  let fieldMap = lightFieldCacheByObstacles.get(obstacles);
  if (!fieldMap) {
    fieldMap = new Map();
    lightFieldCacheByObstacles.set(obstacles, fieldMap);
  }
  const lightZ = obstacles._lightZMap?.get?.(lightObj.id) ?? Infinity;
  const cached = fieldMap.get(lightObj.id);
  if (cached && cached.lightObjRef === lightObj && cached.lightZ === lightZ && cached.artSig === artSig) {
    return cached.field;
  }
  const lightSig = JSON.stringify([lightObj.transform, lightObj.light, lightZ, artSig]);
  if (cached && cached.lightSig === lightSig) {
    cached.lightObjRef = lightObj;
    return cached.field;
  }
  const field = computeLightField2D(lightObj, obstacles, artboard);
  if (fieldMap.size > 64) fieldMap.clear();
  fieldMap.set(lightObj.id, {
    lightObjRef: lightObj,
    lightZ,
    artSig,
    lightSig,
    field,
  });
  return field;
}

/**
 * Computes all light fields and shared ambient parameters for an artboard.
 */
export function computeArtboardLightingModel(doc, artboard, opts = {}) {
  const overridesMap = opts.overridesMap || null;
  const lights = getVisibleLightsForArtboard(doc, artboard, overridesMap);
  if (lights.length === 0) return null;

  const obstacles = opts.cachedObstacles || extractArtboardObstacles(doc, artboard, { overridesMap });
  const sceneItems = obstacles._sceneItems || [];
  const glassItems = sceneItems.filter(
    (it) => ((it.isLiquidGlass && it.isTransparentLiquidGlass) || it.isWaterDrop) && it.polys?.length
  );
  const emissiveEffectItems = sceneItems.filter(
    (it) => it.effectsProfile && it.effectsProfile.emissiveOpacity > 0.05 && it.effectsProfile.emissiveColor && it.polys?.length
  );
  const artSig = `${artboard.x}|${artboard.y}|${artboard.width}|${artboard.height}`;
  const fields = lights.map((lightObj) => getCachedLightField(obstacles, lightObj, artboard, artSig));

  // Ambient shadow veil darkness & weighted color tint aggregates active lights cleanly
  let maxAmbient = 0;
  let avgShadowTransp = 0;
  let sumW = 0;
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  for (const f of fields) {
    maxAmbient = Math.max(maxAmbient, f.cfg.ambientDarkness);
    avgShadowTransp += f.cfg.shadow.transparency / 100;
    const w = Math.max(0.02, f.cfg.ambientDarkness * f.cfg.opacity);
    const ac = parseHexRgb(f.cfg.ambientColor || '#05070E');
    sumW += w;
    sumR += ac.r * w;
    sumG += ac.g * w;
    sumB += ac.b * w;
  }
  avgShadowTransp /= Math.max(1, fields.length);
  const ambientOpacity = maxAmbient <= 0.004
    ? 0
    : clamp(maxAmbient * (1 - avgShadowTransp * 0.28), 0.02, 0.94);
  const ambientColor = sumW > 0
    ? rgbToHex({ r: sumR / sumW, g: sumG / sumW, b: sumB / sumW })
    : '#05070E';

  return {
    artboard,
    fields,
    glassItems,
    emissiveEffectItems,
    ambientOpacity,
    ambientColor,
  };
}

export function getLightingDomMetaMap(lightingRootG) {
  const map = new Map();
  if (!lightingRootG) return map;
  lightingRootG.querySelectorAll('[data-lighting-artboard]').forEach((el) => {
    if (el._illLgMeta) map.set(el._illLgMeta.artboardId, el._illLgMeta);
  });
  return map;
}

/**
 * Updates live SVG DOM inside `lightingRootG` with artboard group reuse.
 */
export function renderArtboardLightingDom(lightingRootG, doc, artboards, opts = {}) {
  if (!lightingRootG || !doc) return;
  const artList = artboards || doc.artboards || [];
  const overridesMap = opts.overridesMap || null;
  const obstacleCache = opts.obstacleCache || null;
  const activeArtIds = new Set();

  for (const art of artList) {
    const lights = getVisibleLightsForArtboard(doc, art, overridesMap);
    const existingGroup = lightingRootG.querySelector(`[data-lighting-artboard="${art.id}"]`);
    if (lights.length === 0) {
      if (existingGroup) existingGroup.remove();
      continue;
    }

    activeArtIds.add(art.id);
    let cachedObstacles = null;
    if (obstacleCache) {
      cachedObstacles = obstacleCache.get(art.id, doc, art, overridesMap);
    }
    const model = computeArtboardLightingModel(doc, art, {
      overridesMap,
      cachedObstacles,
    });
    if (!model) {
      if (existingGroup) existingGroup.remove();
      continue;
    }

    const artSig = `${art.x}|${art.y}|${art.width}|${art.height}`;
    const ambSig = `${fmt(model.ambientOpacity, 3)}|${model.ambientColor || '#05070E'}`;
    const glassSig = (model.glassItems || [])
      .map((g) => `${g.id}@${Math.round(g.bbox?.minX || 0)},${Math.round(g.bbox?.minY || 0)},${Math.round(g.bbox?.maxX || 0)},${Math.round(g.bbox?.maxY || 0)}:${g.zIndex}:${g.isWaterDrop ? 'wd' : 'lg'}`)
      .join('|')
      + '||'
      + (model.emissiveEffectItems || [])
          .map((em) => `${em.id}:${em.effectsProfile?.emissiveColor || ''}:${em.effectsProfile?.emissiveOpacity || 0}:${em.effectsProfile?.emissiveBlur || 0}`)
          .join('|');
    if (
      existingGroup &&
      existingGroup._illArtSig === artSig &&
      existingGroup._illAmbSig === ambSig &&
      existingGroup._illGlassSig === glassSig &&
      Array.isArray(existingGroup._illFields) &&
      existingGroup._illFields.length === model.fields.length &&
      model.fields.every((f, idx) => f === existingGroup._illFields[idx])
    ) {
      continue;
    }

    const hostG = existingGroup || svgEl('g', {
      'data-lighting-artboard': art.id,
      style: { pointerEvents: 'none' },
    });
    if (!existingGroup) lightingRootG.appendChild(hostG);
    hostG._illArtSig = artSig;
    hostG._illAmbSig = ambSig;
    hostG._illGlassSig = glassSig;
    hostG._illFields = model.fields;

    const clipId = `ill_lclip_${art.id}`;
    const maskId = `ill_lmask_${art.id}`;
    const defs = svgEl('defs');

    defs.appendChild(
      svgEl('clipPath', { id: clipId }, [
        svgEl('rect', { x: art.x, y: art.y, width: art.width, height: art.height }),
      ])
    );

    const maskEl = svgEl('mask', {
      id: maskId,
      maskUnits: 'userSpaceOnUse',
      x: art.x,
      y: art.y,
      width: art.width,
      height: art.height,
    });
    maskEl.appendChild(
      svgEl('rect', {
        x: art.x,
        y: art.y,
        width: art.width,
        height: art.height,
        fill: '#FFFFFF',
      })
    );

    const shadowLayerG = svgEl('g', {
      style: { mixBlendMode: 'multiply' },
    });
    const additiveLayerG = svgEl('g', {
      style: { mixBlendMode: 'screen' },
    });

    const itemClipCache = new Map();
    const ensureItemClipId = (item) => {
      if (itemClipCache.has(item.id)) return itemClipCache.get(item.id);
      const cid = `ill_liclip_${art.id}_${item.id}`;
      const itemD = polysToPathD(item.polys, 0, 0, 2);
      if (!itemD) return null;
      defs.appendChild(
        svgEl('clipPath', { id: cid }, [
          svgEl('path', { d: itemD, 'clip-rule': 'evenodd', 'fill-rule': 'evenodd' }),
        ])
      );
      itemClipCache.set(item.id, cid);
      return cid;
    };

    const upperMaskCache = new Map();
    let upperMaskSeq = 0;
    const ensureUpperMaskAttr = (maskKey, upperItems) => {
      if (!upperItems || upperItems.length === 0) return undefined;
      const key = maskKey || upperItems.map((it) => it.id).join('|');
      if (upperMaskCache.has(key)) return upperMaskCache.get(key);
      const umId = `ill_lupmask_${art.id}_${upperMaskSeq++}`;
      const umEl = svgEl('mask', {
        id: umId,
        maskUnits: 'userSpaceOnUse',
        x: art.x,
        y: art.y,
        width: art.width,
        height: art.height,
      });
      umEl.appendChild(
        svgEl('rect', {
          x: art.x,
          y: art.y,
          width: art.width,
          height: art.height,
          fill: '#FFFFFF',
        })
      );
      for (const up of upperItems) {
        const upD = polysToPathD(up.polys, 0, 0, 2);
        if (!upD) continue;
        const opVal = up.surfaceOpacity ?? 1;
        const isOpaque = opVal >= 0.99;
        const hasStroke = (up.strokeWidth || 0) > 0;
        const attrs = {
          d: upD,
          fill: up.hasFill ? '#000000' : 'none',
          ...(up.hasFill ? { 'fill-rule': 'evenodd' } : {}),
          ...(hasStroke
            ? {
                stroke: '#000000',
                'stroke-width': fmt(up.strokeWidth, 2),
                'stroke-linecap': 'round',
                'stroke-linejoin': 'round',
              }
            : {}),
        };
        if (isOpaque) {
          umEl.appendChild(svgEl('path', attrs));
        } else {
          umEl.appendChild(svgEl('g', { opacity: fmt(opVal, 3) }, [svgEl('path', attrs)]));
        }
      }
      defs.appendChild(umEl);
      const attr = `url(#${umId})`;
      upperMaskCache.set(key, attr);
      return attr;
    };

    const glassExclMaskCache = new Map();
    let glassMaskSeq = 0;
    const ensureGlassExclMaskAttr = (keyPrefix, glassItems) => {
      if (!glassItems || glassItems.length === 0) return undefined;
      const cacheKey = `${keyPrefix}:${glassItems.map((g) => g.id).join('|')}`;
      if (glassExclMaskCache.has(cacheKey)) return glassExclMaskCache.get(cacheKey);
      const gmId = `ill_lgmask_${art.id}_${glassMaskSeq++}`;
      const gmEl = svgEl('mask', {
        id: gmId,
        maskUnits: 'userSpaceOnUse',
        x: art.x,
        y: art.y,
        width: art.width,
        height: art.height,
      });
      gmEl.appendChild(
        svgEl('rect', {
          x: art.x,
          y: art.y,
          width: art.width,
          height: art.height,
          fill: '#FFFFFF',
        })
      );
      for (const gItem of glassItems) {
        const gD = polysToPathD(gItem.polys, 0, 0, 2);
        if (!gD) continue;
        gmEl.appendChild(
          svgEl('path', {
            d: gD,
            fill: '#000000',
            'fill-rule': 'evenodd',
          })
        );
      }
      defs.appendChild(gmEl);
      const attr = `url(#${gmId})`;
      glassExclMaskCache.set(cacheKey, attr);
      return attr;
    };

    const domFieldsMeta = [];

    for (const f of model.fields) {
      const visD = ptsToPathD(f.visibilityPts, 2);
      if (!visD) continue;

      const addDefId = `ill_lg_add_${art.id}_${f.id}`;
      const fieldAddG = svgEl('g', { id: addDefId });

      const { ox, oy } = { ox: f.origin.x, oy: f.origin.y };
      const r = f.radius;
      const dispNorm = clamp(f.cfg.dispersion / 100, 0, 1);
      const midStopPct = Math.round(28 + dispNorm * 46);
      const beamStrength = clamp((f.cfg.intensity / 100) * f.lumGain * f.cfg.opacity, 0, 1.85);
      const maskRevealStrength = clamp(0.45 + beamStrength * 0.52, 0.2, 1);

      // Soft edge penumbra blur filter if softness > 3 or penumbraReach > 6
      const blurStd = Number(((f.cfg.shadow.softness / 100) * 11).toFixed(2));
      const penumbraFeatherStd = Number(
        clamp(blurStd + (f.visSamples?.length > 1 ? 1.6 + (f.cfg.shadow.penumbraReach / 100) * 3.4 : 0), 0, 14).toFixed(2)
      );
      let blurAttr = undefined;
      let penumbraBlurAttr = undefined;
      if (blurStd > 0.35) {
        const fltId = `ill_lblur_${art.id}_${f.id}`;
        defs.appendChild(
          svgEl('filter', {
            id: fltId,
            filterUnits: 'userSpaceOnUse',
            x: art.x - 40,
            y: art.y - 40,
            width: art.width + 80,
            height: art.height + 80,
          }, [svgEl('feGaussianBlur', { stdDeviation: blurStd })])
        );
        blurAttr = `url(#${fltId})`;
      }
      if (penumbraFeatherStd > 0.35) {
        if (Math.abs(penumbraFeatherStd - blurStd) < 0.25 && blurAttr) {
          penumbraBlurAttr = blurAttr;
        } else {
          const pFltId = `ill_lpblur_${art.id}_${f.id}`;
          defs.appendChild(
            svgEl('filter', {
              id: pFltId,
              filterUnits: 'userSpaceOnUse',
              x: art.x - 48,
              y: art.y - 48,
              width: art.width + 96,
              height: art.height + 96,
            }, [svgEl('feGaussianBlur', { stdDeviation: penumbraFeatherStd })])
          );
          penumbraBlurAttr = `url(#${pFltId})`;
        }
      }

      const emitterD = f.hostEmitter?.polys?.length
        ? polysToPathD(f.hostEmitter.polys, 0, 0, 2)
        : '';
      const hasHostEmitter = Boolean(f.hostEmitter && emitterD);
      const emitterMode = f.hostEmitter?.emitterMode || f.cfg.emitterMode || 'surface';
      const innerGlowNorm = clamp((f.hostEmitter?.innerGlow ?? f.cfg.innerGlow ?? 72) / 100, 0, 1.35);
      const isContourEmitter = hasHostEmitter && emitterMode === 'contour';
      const isDirectionalEmitter = hasHostEmitter && emitterMode === 'directional';
      const hostShowFill = hasHostEmitter && f.hostEmitter.hasFill && !isContourEmitter;
      const visSamples = Array.isArray(f.visSamples) && f.visSamples.length > 0 ? f.visSamples : [f.visibilityPts];
      const hasMultiPenumbra = visSamples.length > 1;

      const hasUpperRecoveries = Array.isArray(f.upperRecoveries) && f.upperRecoveries.length > 0;
      const hasBacklitEdges = Array.isArray(f.backlitEdgeItems) && f.backlitEdgeItems.length > 0;
      let baseExcludeMaskAttr = undefined;
      if (hasUpperRecoveries || hasBacklitEdges) {
        const exId = `ill_lexcl_${art.id}_${f.id}`;
        const exMask = svgEl('mask', {
          id: exId,
          maskUnits: 'userSpaceOnUse',
          x: art.x,
          y: art.y,
          width: art.width,
          height: art.height,
        });
        exMask.appendChild(
          svgEl('rect', {
            x: art.x,
            y: art.y,
            width: art.width,
            height: art.height,
            fill: '#FFFFFF',
          })
        );
        for (const rec of f.upperRecoveries || []) {
          const itemD = polysToPathD(rec.item.polys, 0, 0, 2);
          if (!itemD) continue;
          exMask.appendChild(
            svgEl('path', {
              d: itemD,
              fill: '#000000',
              'fill-rule': 'evenodd',
              'fill-opacity': fmt(rec.item.surfaceOpacity, 3),
            })
          );
        }
        for (const be of f.backlitEdgeItems || []) {
          const itemD = polysToPathD(be.item.polys, 0, 0, 2);
          if (!itemD || !be.item.hasFill) continue;
          exMask.appendChild(
            svgEl('path', {
              d: itemD,
              fill: '#000000',
              'fill-rule': 'evenodd',
              'fill-opacity': fmt(be.shieldOpacity ?? 1, 3),
            })
          );
        }
        defs.appendChild(exMask);
        baseExcludeMaskAttr = `url(#${exId})`;
      }

      // Visibility clip for emitter halo, bounce lobes & beam containment (union of sample fans for object emitters / penumbras)
      const visClipId = `ill_lvclip_${art.id}_${f.id}`;
      const emitterVisPolys = visSamples;
      const visClipPaths = emitterVisPolys
        .map((poly) => ptsToPathD(poly, 2))
        .filter(Boolean)
        .map((d) => svgEl('path', { d }));
      defs.appendChild(svgEl('clipPath', { id: visClipId }, visClipPaths));

      // Multi-sample area-light penumbra mask for object-emitter aura (black = umbra, gray = penumbra, white = full light)
      let hostPenumbraMaskAttr = undefined;
      if (hasHostEmitter && hasMultiPenumbra) {
        const hpId = `ill_lhpmask_${art.id}_${f.id}`;
        const hpMask = svgEl('mask', {
          id: hpId,
          maskUnits: 'userSpaceOnUse',
          x: art.x,
          y: art.y,
          width: art.width,
          height: art.height,
        });
        hpMask.appendChild(
          svgEl('rect', {
            x: art.x,
            y: art.y,
            width: art.width,
            height: art.height,
            fill: '#000000',
          })
        );
        const perSampleWhiteOp = calibratedSampleOpacity(0.985, visSamples.length);
        const hpGroup = svgEl('g', penumbraBlurAttr ? { filter: penumbraBlurAttr } : {});
        for (const poly of visSamples) {
          const pd = ptsToPathD(poly, 2);
          if (!pd) continue;
          hpGroup.appendChild(
            svgEl('path', {
              d: pd,
              fill: '#FFFFFF',
              'fill-opacity': fmt(perSampleWhiteOp, 3),
            })
          );
        }
        hpMask.appendChild(hpGroup);
        defs.appendChild(hpMask);
        hostPenumbraMaskAttr = `url(#${hpId})`;
      }

      // 1. Visibility cutout inside the ambient shadow mask (6-stop physical attenuation + multi-sample penumbra)
      let mGradId = null;
      if (!hasHostEmitter || isDirectionalEmitter || hasUpperRecoveries || hasBacklitEdges) {
        mGradId = `ill_lmgrad_${art.id}_${f.id}`;
        const sampleReveal = hasMultiPenumbra && !hasHostEmitter
          ? calibratedSampleOpacity(maskRevealStrength, visSamples.length)
          : maskRevealStrength;
        const maskStops = buildMaskFalloffStops(f.cfg, sampleReveal).map((st) =>
          svgEl('stop', { offset: st.offset, 'stop-color': st.color, 'stop-opacity': st.opacity })
        );
        defs.appendChild(
          svgEl('radialGradient', {
            id: mGradId,
            gradientUnits: 'userSpaceOnUse',
            cx: fmt(ox),
            cy: fmt(oy),
            r: fmt(r),
          }, maskStops)
        );
      }

      let auraAttr = undefined;
      const baseStrokeW = hasHostEmitter
        ? Math.max(f.hostEmitter.strokeWidth || 0, isContourEmitter ? 4 : (f.hostEmitter.hasFill ? 0 : 2))
        : 0;
      if (hasHostEmitter) {
        const auraBlurStd = Number(clamp(r * (0.06 + dispNorm * 0.11) + (f.cfg.shadow.softness / 100) * 6, 4, 42).toFixed(2));
        const auraPad = Math.max(96, Math.ceil(auraBlurStd * 3.2));
        const auraFltId = `ill_laura_${art.id}_${f.id}`;
        defs.appendChild(
          svgEl('filter', {
            id: auraFltId,
            filterUnits: 'userSpaceOnUse',
            x: art.x - auraPad,
            y: art.y - auraPad,
            width: art.width + auraPad * 2,
            height: art.height + auraPad * 2,
          }, [svgEl('feGaussianBlur', { stdDeviation: auraBlurStd })])
        );
        auraAttr = `url(#${auraFltId})`;

        const maskOuterOp = clamp(maskRevealStrength * (0.28 + dispNorm * 0.2), 0.1, 0.72);
        const maskMidOp = clamp(maskRevealStrength * 0.56, 0.15, 0.88);
        const maskInnerOp = clamp(maskRevealStrength * 0.86, 0.25, 0.98);
        const emitterFill = hostShowFill ? '#000000' : 'none';
        const auraMaskGroup = svgEl('g', { filter: auraAttr }, [
          svgEl('path', {
            d: emitterD,
            fill: 'none',
            stroke: '#000000',
            'stroke-width': fmt(r * 1.85 + baseStrokeW, 2),
            'stroke-opacity': fmt(maskOuterOp, 3),
            'stroke-linecap': 'round',
            'stroke-linejoin': 'round',
          }),
          svgEl('path', {
            d: emitterD,
            fill: emitterFill,
            ...(hostShowFill ? { 'fill-rule': 'evenodd', 'fill-opacity': fmt(maskMidOp, 3) } : {}),
            stroke: '#000000',
            'stroke-width': fmt(r * 1.0 + baseStrokeW, 2),
            'stroke-opacity': fmt(maskMidOp, 3),
            'stroke-linecap': 'round',
            'stroke-linejoin': 'round',
          }),
          svgEl('path', {
            d: emitterD,
            fill: emitterFill,
            ...(hostShowFill ? { 'fill-rule': 'evenodd', 'fill-opacity': fmt(maskInnerOp, 3) } : {}),
            stroke: '#000000',
            'stroke-width': fmt(r * 0.42 + baseStrokeW, 2),
            'stroke-opacity': fmt(maskInnerOp, 3),
            'stroke-linecap': 'round',
            'stroke-linejoin': 'round',
          }),
        ]);
        const clippedHalo = hostPenumbraMaskAttr
          ? svgEl('g', { mask: hostPenumbraMaskAttr }, [auraMaskGroup])
          : svgEl('g', { 'clip-path': `url(#${visClipId})` }, [auraMaskGroup]);
        if (baseExcludeMaskAttr) {
          maskEl.appendChild(svgEl('g', { mask: baseExcludeMaskAttr }, [clippedHalo]));
        } else {
          maskEl.appendChild(clippedHalo);
        }

        if (isDirectionalEmitter && mGradId) {
          const dirMaskNode = svgEl('path', {
            d: visD,
            fill: `url(#${mGradId})`,
            filter: penumbraBlurAttr,
          });
          maskEl.appendChild(
            baseExcludeMaskAttr ? svgEl('g', { mask: baseExcludeMaskAttr }, [dirMaskNode]) : dirMaskNode
          );
        }

        // Core emitter surface is always brightly revealed out of the ambient shadow veil (masked against upper objects)
        const hostUpperMaskAttr = ensureUpperMaskAttr(
          f.hostEmitter.upperMaskKey,
          f.hostEmitter.upperMaskItems
        );
        const coreMaskReveal = clamp(maskRevealStrength * (0.68 + innerGlowNorm * 0.34), 0.2, 1);
        const hostCoreMaskNode = svgEl('path', {
          d: emitterD,
          fill: emitterFill,
          ...(hostShowFill ? { 'fill-rule': 'evenodd', 'fill-opacity': fmt(coreMaskReveal, 3) } : {}),
          ...(!hostShowFill || baseStrokeW > 0
            ? {
                stroke: '#000000',
                'stroke-width': fmt(Math.max(isContourEmitter ? 6 : 4, baseStrokeW + 4), 2),
                'stroke-opacity': fmt(coreMaskReveal, 3),
                'stroke-linecap': 'round',
                'stroke-linejoin': 'round',
              }
            : {}),
        });
        maskEl.appendChild(
          hostUpperMaskAttr
            ? svgEl('g', { mask: hostUpperMaskAttr }, [hostCoreMaskNode])
            : hostCoreMaskNode
        );
      } else if (hasMultiPenumbra) {
        const multiMaskG = svgEl('g', penumbraBlurAttr ? { filter: penumbraBlurAttr } : {});
        for (const poly of visSamples) {
          const pd = ptsToPathD(poly, 2);
          if (!pd) continue;
          multiMaskG.appendChild(
            svgEl('path', {
              d: pd,
              fill: `url(#${mGradId})`,
            })
          );
        }
        if (baseExcludeMaskAttr) {
          maskEl.appendChild(svgEl('g', { mask: baseExcludeMaskAttr }, [multiMaskG]));
        } else {
          maskEl.appendChild(multiMaskG);
        }
      } else {
        const baseMaskPath = svgEl('path', {
          d: visD,
          fill: `url(#${mGradId})`,
          filter: blurAttr,
        });
        if (baseExcludeMaskAttr) {
          maskEl.appendChild(svgEl('g', { mask: baseExcludeMaskAttr }, [baseMaskPath]));
        } else {
          maskEl.appendChild(baseMaskPath);
        }
      }

      if (hasUpperRecoveries) {
        for (const rec of f.upperRecoveries) {
          const recD = ptsToPathD(rec.visibilityPts, 2);
          const itemClipId = ensureItemClipId(rec.item);
          if (!recD || !itemClipId) continue;
          maskEl.appendChild(
            svgEl('g', { 'clip-path': `url(#${itemClipId})` }, [
              svgEl('path', {
                d: recD,
                fill: `url(#${mGradId})`,
                filter: blurAttr,
              }),
            ])
          );
        }
      }

      if (hasBacklitEdges) {
        for (const be of f.backlitEdgeItems) {
          const itemD = polysToPathD(be.item.polys, 0, 0, 2);
          if (!itemD) continue;
          const edgeW = clamp(be.edgeWidth ?? f.cfg.backlightEdgeWidth ?? 12, 2, 40);
          const beUpperMaskAttr = ensureUpperMaskAttr(be.upperMaskKey, be.upperMaskItems);
          let beMaskNode = null;
          if (be.item.hasFill) {
            const itemClipId = ensureItemClipId(be.item);
            if (!itemClipId) continue;
            beMaskNode = svgEl('g', { 'clip-path': `url(#${itemClipId})` }, [
              svgEl('path', {
                d: itemD,
                fill: 'none',
                stroke: `url(#${mGradId})`,
                'stroke-width': fmt(edgeW * 2.1, 2),
                'stroke-opacity': '0.52',
                'stroke-linecap': 'round',
                'stroke-linejoin': 'round',
              }),
              svgEl('path', {
                d: itemD,
                fill: 'none',
                stroke: `url(#${mGradId})`,
                'stroke-width': fmt(edgeW * 1.05, 2),
                'stroke-opacity': '0.94',
                'stroke-linecap': 'round',
                'stroke-linejoin': 'round',
              }),
            ]);
          } else {
            const sw = Math.max(be.item.strokeWidth || 2, edgeW * 0.85);
            beMaskNode = svgEl('path', {
              d: itemD,
              fill: 'none',
              stroke: `url(#${mGradId})`,
              'stroke-width': fmt(sw, 2),
              'stroke-linecap': 'round',
              'stroke-linejoin': 'round',
            });
          }
          maskEl.appendChild(
            beUpperMaskAttr ? svgEl('g', { mask: beUpperMaskAttr }, [beMaskNode]) : beMaskNode
          );
        }
      }

      // 2. Progressive transparency gradient shadows + cross-gradient penumbras behind obstacles (masked against upper objects)
      const shadowGroups = Array.isArray(f.shadowGroups) && f.shadowGroups.length > 0
        ? f.shadowGroups
        : (f.shadowWedges.length > 0 ? [{ maskKey: '', upperMaskItems: [], wedges: f.shadowWedges }] : []);
      let shIdx = 0;
      shadowGroups.forEach((grp) => {
        if (!grp.wedges || grp.wedges.length === 0) return;
        let outerHost = shadowLayerG;
        const shUpperMaskAttr = ensureUpperMaskAttr(grp.maskKey, grp.upperMaskItems);
        if (shUpperMaskAttr) {
          outerHost = svgEl('g', { mask: shUpperMaskAttr });
          shadowLayerG.appendChild(outerHost);
        }

        let wedgeHost = outerHost;
        if (blurAttr) {
          wedgeHost = svgEl('g', { filter: blurAttr });
          outerHost.appendChild(wedgeHost);
        }

        const shBaseHex = f.cfg.shadow.color || '#05070E';
        const shMidHex = rgbToHex(mixRgb(parseHexRgb(shBaseHex), { r: 12, g: 18, b: 36 }, 0.22));
        for (const w of grp.wedges) {
          const ptsAttr = ptsToPolygonAttr(w.pts, 2);
          if (!ptsAttr) continue;
          const sgId = `ill_lsh_${art.id}_${f.id}_${shIdx++}`;
          const wStartHex = w.tintColor ? rgbToHex(mixRgb(parseHexRgb(shBaseHex), parseHexRgb(w.tintColor), 0.58)) : shBaseHex;
          const wMidHex = w.tintColor ? rgbToHex(mixRgb(parseHexRgb(shMidHex), parseHexRgb(w.tintColor), 0.72)) : shMidHex;
          const endOp = Number.isFinite(w.endOpacity) ? w.endOpacity : 0;
          const stops = w.penumbraMode === 'cross'
            ? [
                svgEl('stop', { offset: '0%', 'stop-color': wStartHex, 'stop-opacity': fmt(w.peakOpacity, 3) }),
                svgEl('stop', { offset: '28%', 'stop-color': wStartHex, 'stop-opacity': fmt(w.peakOpacity * 0.66, 3) }),
                svgEl('stop', { offset: '66%', 'stop-color': wMidHex, 'stop-opacity': fmt(w.peakOpacity * 0.22, 3) }),
                svgEl('stop', { offset: '100%', 'stop-color': wMidHex, 'stop-opacity': '0' }),
              ]
            : [
                svgEl('stop', { offset: '0%', 'stop-color': wStartHex, 'stop-opacity': fmt(w.peakOpacity, 3) }),
                svgEl('stop', { offset: '24%', 'stop-color': wStartHex, 'stop-opacity': fmt(w.peakOpacity * 0.72 + endOp * 0.28, 3) }),
                svgEl('stop', { offset: '60%', 'stop-color': wMidHex, 'stop-opacity': fmt(w.peakOpacity * 0.26 + endOp * 0.74, 3) }),
                svgEl('stop', { offset: '100%', 'stop-color': wMidHex, 'stop-opacity': fmt(endOp, 3) }),
              ];
          defs.appendChild(
            svgEl('linearGradient', {
              id: sgId,
              gradientUnits: 'userSpaceOnUse',
              x1: fmt(w.nearPt.x),
              y1: fmt(w.nearPt.y),
              x2: fmt(w.farPt.x),
              y2: fmt(w.farPt.y),
            }, stops)
          );
          wedgeHost.appendChild(
            svgEl('polygon', {
              points: ptsAttr,
              fill: `url(#${sgId})`,
            })
          );
        }
      });

      // 3 & 4. Additive light beam (with multi-sample penumbras) or shaped object-emitter glow
      const coreTint = rgbToHex(mixRgb(f.effRgb, { r: 255, g: 255, b: 255 }, 0.45));
      let bGradId = null;
      let bSampleGradId = null;
      if (!hasHostEmitter || isDirectionalEmitter || hasUpperRecoveries || hasBacklitEdges) {
        bGradId = `ill_lbeam_${art.id}_${f.id}`;
        const beamStops = buildBeamFalloffStops(f.cfg, coreTint, f.effHex, beamStrength).map((st) =>
          svgEl('stop', { offset: st.offset, 'stop-color': st.color, 'stop-opacity': st.opacity })
        );
        defs.appendChild(
          svgEl('radialGradient', {
            id: bGradId,
            gradientUnits: 'userSpaceOnUse',
            cx: fmt(ox),
            cy: fmt(oy),
            r: fmt(r),
          }, beamStops)
        );
        if (hasMultiPenumbra && !hasHostEmitter) {
          bSampleGradId = `ill_lsbeam_${art.id}_${f.id}`;
          const rawPeak = clamp(beamStrength * 0.58, 0.04, 0.94);
          const calPeak = calibratedSampleOpacity(rawPeak, visSamples.length);
          const sampleRatio = calPeak / Math.max(0.001, rawPeak);
          const sStops = buildBeamFalloffStops(f.cfg, coreTint, f.effHex, beamStrength * sampleRatio).map((st) =>
            svgEl('stop', { offset: st.offset, 'stop-color': st.color, 'stop-opacity': st.opacity })
          );
          defs.appendChild(
            svgEl('radialGradient', {
              id: bSampleGradId,
              gradientUnits: 'userSpaceOnUse',
              cx: fmt(ox),
              cy: fmt(oy),
              r: fmt(r),
            }, sStops)
          );
        }
      }

      if (hasHostEmitter) {
        const glowGain = clamp(0.45 + innerGlowNorm * 0.72, 0.25, 1.45);
        const outerGlowOp = clamp(beamStrength * (0.14 + dispNorm * 0.12) * glowGain, 0.02, 0.62);
        const midGlowOp = clamp(beamStrength * (0.28 + dispNorm * 0.14) * glowGain, 0.04, 0.8);
        const innerGlowOp = clamp(beamStrength * 0.48 * glowGain, 0.06, 0.92);
        const coreSurfaceOp = clamp(beamStrength * 0.62 * glowGain, 0.12, 0.96);

        const auraGlowGroup = svgEl('g', { filter: auraAttr }, [
          svgEl('path', {
            d: emitterD,
            fill: 'none',
            stroke: f.effHex,
            'stroke-width': fmt(r * 1.85 + baseStrokeW, 2),
            'stroke-opacity': fmt(outerGlowOp, 3),
            'stroke-linecap': 'round',
            'stroke-linejoin': 'round',
          }),
          svgEl('path', {
            d: emitterD,
            fill: hostShowFill ? f.effHex : 'none',
            ...(hostShowFill ? { 'fill-rule': 'evenodd', 'fill-opacity': fmt(midGlowOp, 3) } : {}),
            stroke: f.effHex,
            'stroke-width': fmt(r * 1.0 + baseStrokeW, 2),
            'stroke-opacity': fmt(midGlowOp, 3),
            'stroke-linecap': 'round',
            'stroke-linejoin': 'round',
          }),
          svgEl('path', {
            d: emitterD,
            fill: hostShowFill ? coreTint : 'none',
            ...(hostShowFill ? { 'fill-rule': 'evenodd', 'fill-opacity': fmt(innerGlowOp, 3) } : {}),
            stroke: coreTint,
            'stroke-width': fmt(r * 0.36 + baseStrokeW, 2),
            'stroke-opacity': fmt(innerGlowOp, 3),
            'stroke-linecap': 'round',
            'stroke-linejoin': 'round',
          }),
        ]);
        const clippedGlow = hostPenumbraMaskAttr
          ? svgEl('g', { mask: hostPenumbraMaskAttr }, [auraGlowGroup])
          : svgEl('g', { 'clip-path': `url(#${visClipId})` }, [auraGlowGroup]);
        if (baseExcludeMaskAttr) {
          fieldAddG.appendChild(svgEl('g', { mask: baseExcludeMaskAttr }, [clippedGlow]));
        } else {
          fieldAddG.appendChild(clippedGlow);
        }

        if (isDirectionalEmitter && bGradId) {
          const dirBeamPath = svgEl('path', {
            d: visD,
            fill: `url(#${bGradId})`,
            filter: penumbraBlurAttr,
          });
          const wrappedDirBeam = hostPenumbraMaskAttr
            ? svgEl('g', { mask: hostPenumbraMaskAttr }, [dirBeamPath])
            : dirBeamPath;
          fieldAddG.appendChild(
            baseExcludeMaskAttr ? svgEl('g', { mask: baseExcludeMaskAttr }, [wrappedDirBeam]) : wrappedDirBeam
          );
        }

        // Crisp emissive highlight directly on the emitting object's geometry (masked against upper objects)
        const hostCoreUpperMaskAttr = ensureUpperMaskAttr(
          f.hostEmitter.upperMaskKey,
          f.hostEmitter.upperMaskItems
        );
        const hostCoreNode = svgEl('path', {
          d: emitterD,
          fill: hostShowFill ? coreTint : 'none',
          ...(hostShowFill ? { 'fill-rule': 'evenodd', 'fill-opacity': fmt(coreSurfaceOp, 3) } : {}),
          ...(!hostShowFill || baseStrokeW > 0
            ? {
                stroke: coreTint,
                'stroke-width': fmt(Math.max(isContourEmitter ? 3.5 : 2, baseStrokeW), 2),
                'stroke-opacity': fmt(clamp(coreSurfaceOp * (isContourEmitter ? 1.15 : 1), 0.14, 0.98), 3),
                'stroke-linecap': 'round',
                'stroke-linejoin': 'round',
              }
            : {}),
        });
        fieldAddG.appendChild(
          hostCoreUpperMaskAttr ? svgEl('g', { mask: hostCoreUpperMaskAttr }, [hostCoreNode]) : hostCoreNode
        );
      } else {
        if (hasMultiPenumbra && bSampleGradId) {
          const multiBeamG = svgEl('g', penumbraBlurAttr ? { filter: penumbraBlurAttr } : {});
          for (const poly of visSamples) {
            const pd = ptsToPathD(poly, 2);
            if (!pd) continue;
            multiBeamG.appendChild(
              svgEl('path', {
                d: pd,
                fill: `url(#${bSampleGradId})`,
              })
            );
          }
          if (baseExcludeMaskAttr) {
            fieldAddG.appendChild(svgEl('g', { mask: baseExcludeMaskAttr }, [multiBeamG]));
          } else {
            fieldAddG.appendChild(multiBeamG);
          }
        } else {
          const baseBeamPath = svgEl('path', {
            d: visD,
            fill: `url(#${bGradId})`,
            filter: blurAttr,
          });
          if (baseExcludeMaskAttr) {
            fieldAddG.appendChild(svgEl('g', { mask: baseExcludeMaskAttr }, [baseBeamPath]));
          } else {
            fieldAddG.appendChild(baseBeamPath);
          }
        }

        // Volumetric spotlight inner axial core cone
        if (f.isSpot && f.innerSpotVisibilityPts?.length >= 3) {
          const innerSpotD = ptsToPathD(f.innerSpotVisibilityPts, 2);
          if (innerSpotD) {
            const spotBlurStd = Number(clamp(4 + (f.cfg.shadow.softness / 100) * 10 + dispNorm * 6, 4, 22).toFixed(2));
            const spotFltId = `ill_lspotc_${art.id}_${f.id}`;
            defs.appendChild(
              svgEl('filter', {
                id: spotFltId,
                filterUnits: 'userSpaceOnUse',
                x: art.x - 60,
                y: art.y - 60,
                width: art.width + 120,
                height: art.height + 120,
              }, [svgEl('feGaussianBlur', { stdDeviation: spotBlurStd })])
            );
            const innerBeamPath = svgEl('path', {
              d: innerSpotD,
              fill: `url(#${bGradId})`,
              opacity: fmt(clamp(0.42 + beamStrength * 0.24, 0.25, 0.72), 3),
              filter: `url(#${spotFltId})`,
            });
            const clippedInner = svgEl('g', { 'clip-path': `url(#${visClipId})` }, [innerBeamPath]);
            if (baseExcludeMaskAttr) {
              fieldAddG.appendChild(svgEl('g', { mask: baseExcludeMaskAttr }, [clippedInner]));
            } else {
              fieldAddG.appendChild(clippedInner);
            }
          }
        }

        // Physical emitter source bloom disc when sourceSize >= 2
        if ((f.cfg.sourceSize || 0) >= 2 && beamStrength > 0.03) {
          const srcGlowR = clamp(f.cfg.sourceSize * 2.2, 6, Math.min(180, r * 0.55));
          const srcGId = `ill_lsrc_${art.id}_${f.id}`;
          const srcOp = clamp(beamStrength * 0.58, 0.1, 0.9);
          defs.appendChild(
            svgEl('radialGradient', {
              id: srcGId,
              gradientUnits: 'userSpaceOnUse',
              cx: fmt(ox),
              cy: fmt(oy),
              r: fmt(srcGlowR),
            }, [
              svgEl('stop', { offset: '0%', 'stop-color': '#FFFFFF', 'stop-opacity': fmt(srcOp, 3) }),
              svgEl('stop', { offset: '36%', 'stop-color': coreTint, 'stop-opacity': fmt(srcOp * 0.52, 3) }),
              svgEl('stop', { offset: '100%', 'stop-color': f.effHex, 'stop-opacity': '0' }),
            ])
          );
          const discNode = svgEl('circle', {
            cx: fmt(ox),
            cy: fmt(oy),
            r: fmt(srcGlowR),
            fill: `url(#${srcGId})`,
          });
          if (baseExcludeMaskAttr) {
            fieldAddG.appendChild(svgEl('g', { mask: baseExcludeMaskAttr }, [discNode]));
          } else {
            fieldAddG.appendChild(discNode);
          }
        }
      }

      if (hasUpperRecoveries) {
        for (const rec of f.upperRecoveries) {
          const recD = ptsToPathD(rec.visibilityPts, 2);
          const itemClipId = ensureItemClipId(rec.item);
          if (!recD || !itemClipId) continue;
          fieldAddG.appendChild(
            svgEl('g', { 'clip-path': `url(#${itemClipId})` }, [
              svgEl('path', {
                d: recD,
                fill: `url(#${bGradId})`,
                filter: blurAttr,
              }),
            ])
          );
        }
      }

      if (hasBacklitEdges) {
        const edgeGradId = `ill_lbegrad_${art.id}_${f.id}`;
        const edgeStops = buildBeamFalloffStops(
          f.cfg,
          coreTint,
          f.effHex,
          clamp(beamStrength * 1.28, 0.35, 1.85)
        ).map((st) =>
          svgEl('stop', { offset: st.offset, 'stop-color': st.color, 'stop-opacity': st.opacity })
        );
        defs.appendChild(
          svgEl('radialGradient', {
            id: edgeGradId,
            gradientUnits: 'userSpaceOnUse',
            cx: fmt(ox),
            cy: fmt(oy),
            r: fmt(Math.max(r * 1.15, 24)),
          }, edgeStops)
        );
        for (const be of f.backlitEdgeItems) {
          const itemD = polysToPathD(be.item.polys, 0, 0, 2);
          if (!itemD) continue;
          const edgeW = clamp(be.edgeWidth ?? f.cfg.backlightEdgeWidth ?? 12, 2, 40);
          const opScale = be.opacityScale ?? 1;
          const beUpperMaskAttr = ensureUpperMaskAttr(be.upperMaskKey, be.upperMaskItems);
          let beAddNode = null;
          if (be.item.hasFill) {
            const itemClipId = ensureItemClipId(be.item);
            if (!itemClipId) continue;
            beAddNode = svgEl('g', { 'clip-path': `url(#${itemClipId})`, 'data-backlight-edge': be.item.id }, [
              svgEl('path', {
                d: itemD,
                fill: 'none',
                stroke: `url(#${edgeGradId})`,
                'stroke-width': fmt(edgeW * 2.15, 2),
                'stroke-opacity': fmt(clamp(0.44 * opScale, 0.14, 0.72), 3),
                'stroke-linecap': 'round',
                'stroke-linejoin': 'round',
                ...(blurAttr ? { filter: blurAttr } : {}),
              }),
              svgEl('path', {
                d: itemD,
                fill: 'none',
                stroke: `url(#${edgeGradId})`,
                'stroke-width': fmt(edgeW * 0.95, 2),
                'stroke-opacity': fmt(clamp(0.92 * opScale, 0.32, 0.98), 3),
                'stroke-linecap': 'round',
                'stroke-linejoin': 'round',
              }),
            ]);
          } else {
            const sw = Math.max(be.item.strokeWidth || 2, edgeW * 0.75);
            beAddNode = svgEl('path', {
              d: itemD,
              fill: 'none',
              'data-backlight-edge': be.item.id,
              stroke: `url(#${edgeGradId})`,
              'stroke-width': fmt(sw, 2),
              'stroke-opacity': fmt(clamp(0.9 * opScale, 0.3, 0.96), 3),
              'stroke-linecap': 'round',
              'stroke-linejoin': 'round',
            });
          }
          fieldAddG.appendChild(
            beUpperMaskAttr ? svgEl('g', { mask: beUpperMaskAttr }, [beAddNode]) : beAddNode
          );
        }
      }

      // 5. Reflected / bounce elliptical lobes + Liquid Glass exit caustics + optical specular rim highlights
      const hasBounce = f.bounceLobes.length > 0;
      const hasCaustics = Array.isArray(f.causticLobes) && f.causticLobes.length > 0;
      const hasRimPaths = Array.isArray(f.rimPaths) && f.rimPaths.length > 0;
      const hasRims = hasRimPaths || (Array.isArray(f.rimSegments) && f.rimSegments.length > 0);
      if (hasBounce || hasCaustics || hasRims) {
        const zBounceClips = new Map();
        const getBounceClipId = (ownerZ) => {
          const customPts = f.bounceClipMap?.get?.(ownerZ);
          if (!customPts) return visClipId;
          if (zBounceClips.has(ownerZ)) return zBounceClips.get(ownerZ);
          const customD = ptsToPathD(customPts, 2);
          if (!customD) return visClipId;
          const cid = `ill_lbclip_${art.id}_${f.id}_${ownerZ}`;
          defs.appendChild(svgEl('clipPath', { id: cid }, [svgEl('path', { d: customD })]));
          zBounceClips.set(ownerZ, cid);
          return cid;
        };

        const bounceHosts = new Map();
        const ensureBounceHost = (ownerZ) => {
          const z = ownerZ ?? 0;
          const cid = getBounceClipId(z);
          const upperRec = f.edgeUpperMaskMap?.get?.(z);
          const umAttr = upperRec ? ensureUpperMaskAttr(upperRec.maskKey, upperRec.items) : undefined;
          const bucketKey = `${cid}::${umAttr || ''}`;
          let h = bounceHosts.get(bucketKey);
          if (!h) {
            h = svgEl('g', {
              'clip-path': `url(#${cid})`,
              ...(umAttr ? { mask: umAttr } : {}),
            });
            bounceHosts.set(bucketKey, h);
            fieldAddG.appendChild(h);
          }
          return h;
        };

        f.bounceLobes.forEach((b, idx) => {
          const bounceHost = ensureBounceHost(b.ownerZ);
          const brId = `ill_lbounce_${art.id}_${f.id}_${idx}`;
          const rx = Math.max(4, b.rx || b.r);
          const ry = Math.max(4, b.ry || b.r);
          const aspectY = ry / rx;
          defs.appendChild(
            svgEl('radialGradient', {
              id: brId,
              gradientUnits: 'userSpaceOnUse',
              cx: '0',
              cy: '0',
              fx: '0',
              fy: '0',
              r: fmt(rx),
            }, [
              svgEl('stop', { offset: '0%', 'stop-color': b.colorHex, 'stop-opacity': fmt(b.opacity, 3) }),
              svgEl('stop', { offset: '42%', 'stop-color': b.colorHex, 'stop-opacity': fmt(b.opacity * 0.42, 3) }),
              svgEl('stop', { offset: '100%', 'stop-color': b.colorHex, 'stop-opacity': '0' }),
            ])
          );
          bounceHost.appendChild(
            svgEl('g', {
              transform: `translate(${fmt(b.cx)}, ${fmt(b.cy)}) rotate(${fmt(b.angleDeg || 0, 1)}) scale(1, ${fmt(aspectY, 3)})`,
            }, [
              svgEl('circle', {
                cx: '0',
                cy: '0',
                r: fmt(rx),
                fill: `url(#${brId})`,
              }),
            ])
          );
        });

        (f.causticLobes || []).forEach((c, idx) => {
          const causticHost = ensureBounceHost(c.ownerZ);
          const crId = `ill_lcaus_${art.id}_${f.id}_${idx}`;
          const rx = Math.max(4, c.rx || 16);
          const ry = Math.max(4, c.ry || 10);
          const aspectY = ry / rx;
          defs.appendChild(
            svgEl('radialGradient', {
              id: crId,
              gradientUnits: 'userSpaceOnUse',
              cx: '0',
              cy: '0',
              fx: fmt(rx * 0.16),
              fy: '0',
              r: fmt(rx),
            }, [
              svgEl('stop', { offset: '0%', 'stop-color': c.coreHex || '#FFFFFF', 'stop-opacity': fmt(clamp(c.opacity * 1.15, 0.05, 0.92), 3) }),
              svgEl('stop', { offset: '34%', 'stop-color': c.colorHex, 'stop-opacity': fmt(clamp(c.opacity * 0.72, 0.04, 0.72), 3) }),
              svgEl('stop', { offset: '74%', 'stop-color': c.colorHex, 'stop-opacity': fmt(clamp(c.opacity * 0.22, 0.01, 0.28), 3) }),
              svgEl('stop', { offset: '100%', 'stop-color': c.colorHex, 'stop-opacity': '0' }),
            ])
          );
          if ((c.dispersionOpacity || 0) > 0.02 && (c.dispersionShift || 0) > 0.2) {
            const px = -c.uy * c.dispersionShift;
            const py = c.ux * c.dispersionShift;
            const dispCyanId = `ill_lcaus_c_${art.id}_${f.id}_${idx}`;
            const dispMagId = `ill_lcaus_m_${art.id}_${f.id}_${idx}`;
            defs.appendChild(
              svgEl('radialGradient', { id: dispCyanId, gradientUnits: 'userSpaceOnUse', cx: '0', cy: '0', r: fmt(rx) }, [
                svgEl('stop', { offset: '0%', 'stop-color': '#38BDF8', 'stop-opacity': fmt(c.dispersionOpacity, 3) }),
                svgEl('stop', { offset: '65%', 'stop-color': '#38BDF8', 'stop-opacity': fmt(c.dispersionOpacity * 0.28, 3) }),
                svgEl('stop', { offset: '100%', 'stop-color': '#38BDF8', 'stop-opacity': '0' }),
              ])
            );
            defs.appendChild(
              svgEl('radialGradient', { id: dispMagId, gradientUnits: 'userSpaceOnUse', cx: '0', cy: '0', r: fmt(rx) }, [
                svgEl('stop', { offset: '0%', 'stop-color': '#F472B6', 'stop-opacity': fmt(c.dispersionOpacity * 0.92, 3) }),
                svgEl('stop', { offset: '65%', 'stop-color': '#F472B6', 'stop-opacity': fmt(c.dispersionOpacity * 0.26, 3) }),
                svgEl('stop', { offset: '100%', 'stop-color': '#F472B6', 'stop-opacity': '0' }),
              ])
            );
            causticHost.appendChild(
              svgEl('g', {
                transform: `translate(${fmt(c.cx - px)}, ${fmt(c.cy - py)}) rotate(${fmt(c.angleDeg || 0, 1)}) scale(1, ${fmt(aspectY, 3)})`,
              }, [svgEl('circle', { cx: '0', cy: '0', r: fmt(rx), fill: `url(#${dispCyanId})` })])
            );
            causticHost.appendChild(
              svgEl('g', {
                transform: `translate(${fmt(c.cx + px)}, ${fmt(c.cy + py)}) rotate(${fmt(c.angleDeg || 0, 1)}) scale(1, ${fmt(aspectY, 3)})`,
              }, [svgEl('circle', { cx: '0', cy: '0', r: fmt(rx), fill: `url(#${dispMagId})` })])
            );
          }
          causticHost.appendChild(
            svgEl('g', {
              transform: `translate(${fmt(c.cx)}, ${fmt(c.cy)}) rotate(${fmt(c.angleDeg || 0, 1)}) scale(1, ${fmt(aspectY, 3)})`,
            }, [
              svgEl('circle', { cx: '0', cy: '0', r: fmt(rx), fill: `url(#${crId})` }),
            ])
          );
        });

        if (hasRimPaths) {
          f.rimPaths.forEach((rp) => {
            const rimHost = ensureBounceHost(rp.ownerZ);
            if (rp.pts.length === 2 && !rp.closed) {
              rimHost.appendChild(
                svgEl('line', {
                  x1: fmt(rp.pts[0].x),
                  y1: fmt(rp.pts[0].y),
                  x2: fmt(rp.pts[1].x),
                  y2: fmt(rp.pts[1].y),
                  stroke: rp.colorHex,
                  'stroke-width': fmt(rp.width * 2.2, 2),
                  'stroke-opacity': fmt(rp.opacity * 0.34, 3),
                  'stroke-linecap': 'round',
                })
              );
              rimHost.appendChild(
                svgEl('line', {
                  x1: fmt(rp.pts[0].x),
                  y1: fmt(rp.pts[0].y),
                  x2: fmt(rp.pts[1].x),
                  y2: fmt(rp.pts[1].y),
                  stroke: rp.colorHex,
                  'stroke-width': fmt(rp.width, 2),
                  'stroke-opacity': fmt(rp.opacity, 3),
                  'stroke-linecap': 'round',
                })
              );
            } else {
              const d = rimPtsToPathD(rp.pts, rp.closed, 0, 0, 2);
              if (!d) return;
              rimHost.appendChild(
                svgEl('path', {
                  d,
                  fill: 'none',
                  stroke: rp.colorHex,
                  'stroke-width': fmt(rp.width * 2.2, 2),
                  'stroke-opacity': fmt(rp.opacity * 0.34, 3),
                  'stroke-linecap': 'round',
                  'stroke-linejoin': 'round',
                })
              );
              rimHost.appendChild(
                svgEl('path', {
                  d,
                  fill: 'none',
                  stroke: rp.colorHex,
                  'stroke-width': fmt(rp.width, 2),
                  'stroke-opacity': fmt(rp.opacity, 3),
                  'stroke-linecap': 'round',
                  'stroke-linejoin': 'round',
                })
              );
            }
          });
        } else if (hasRims) {
          f.rimSegments.forEach((rm) => {
            const rimHost = ensureBounceHost(rm.ownerZ);
            rimHost.appendChild(
              svgEl('line', {
                x1: fmt(rm.x1),
                y1: fmt(rm.y1),
                x2: fmt(rm.x2),
                y2: fmt(rm.y2),
                stroke: rm.colorHex,
                'stroke-width': fmt(rm.width * 2.2, 2),
                'stroke-opacity': fmt(rm.opacity * 0.34, 3),
                'stroke-linecap': 'round',
              })
            );
            rimHost.appendChild(
              svgEl('line', {
                x1: fmt(rm.x1),
                y1: fmt(rm.y1),
                x2: fmt(rm.x2),
                y2: fmt(rm.y2),
                stroke: rm.colorHex,
                'stroke-width': fmt(rm.width, 2),
                'stroke-opacity': fmt(rm.opacity, 3),
                'stroke-linecap': 'round',
              })
            );
          });
        }
      }

      defs.appendChild(fieldAddG);
      const glassAboveMaskAttr = f.glassAboveItems?.length > 0
        ? ensureGlassExclMaskAttr(`field_${f.id}:${f.glassAboveMaskKey}`, f.glassAboveItems)
        : undefined;
      const fieldUse = svgEl('use', { href: `#${addDefId}` });
      additiveLayerG.appendChild(glassAboveMaskAttr ? svgEl('g', { mask: glassAboveMaskAttr }, [fieldUse]) : fieldUse);

      domFieldsMeta.push({
        lightId: f.id,
        effectiveLightZ: f.effectiveLightZ ?? f.lightZ ?? 0,
        additiveDefId: addDefId,
        aabb: {
          minX: f.boundsRect.x,
          minY: f.boundsRect.y,
          maxX: f.boundsRect.x + f.boundsRect.width,
          maxY: f.boundsRect.y + f.boundsRect.height,
        },
      });
    }

    defs.appendChild(maskEl);
    const artGlassExclAttr = model.glassItems?.length > 0
      ? ensureGlassExclMaskAttr('art_glass', model.glassItems)
      : undefined;

    const clippedStage = svgEl('g', {
      'clip-path': `url(#${clipId})`,
      'data-lighting-stage': art.id,
    });

    // Ambient shadow veil darkened via mask (skipped over transparent Liquid Glass objects which refract it internally)
    if (model.ambientOpacity > 0.004) {
      const veilRect = svgEl('rect', {
        x: art.x,
        y: art.y,
        width: art.width,
        height: art.height,
        fill: model.ambientColor || '#05070E',
        opacity: fmt(model.ambientOpacity, 3),
        mask: `url(#${maskId})`,
      });
      clippedStage.appendChild(artGlassExclAttr ? svgEl('g', { mask: artGlassExclAttr }, [veilRect]) : veilRect);
    }

    if (model.emissiveEffectItems?.length > 0 && model.ambientOpacity > 0.02) {
      model.emissiveEffectItems.forEach((em, idx) => {
        const ep = em.effectsProfile;
        const glowD = polysToPathD(em.polys, 0, 0, 2);
        if (!glowD) return;
        const glowR = clamp(Math.max(12, ep.emissiveBlur * 2.4), 12, 92);
        const glowOp = clamp(ep.emissiveOpacity * (0.22 + model.ambientOpacity * 0.42), 0.04, 0.55);
        const fltId = `ill_leffglow_${art.id}_${idx}`;
        defs.appendChild(
          svgEl('filter', {
            id: fltId,
            filterUnits: 'userSpaceOnUse',
            x: fmt(em.bbox.minX - glowR * 2, 1),
            y: fmt(em.bbox.minY - glowR * 2, 1),
            width: fmt(em.bbox.maxX - em.bbox.minX + glowR * 4, 1),
            height: fmt(em.bbox.maxY - em.bbox.minY + glowR * 4, 1),
          }, [svgEl('feGaussianBlur', { stdDeviation: fmt(glowR * 0.45, 2) })])
        );
        additiveLayerG.appendChild(
          svgEl('path', {
            d: glowD,
            fill: 'none',
            stroke: ep.emissiveColor,
            'stroke-width': fmt(glowR * 0.58, 2),
            'stroke-opacity': fmt(glowOp, 3),
            'stroke-linecap': 'round',
            'stroke-linejoin': 'round',
            filter: `url(#${fltId})`,
            'data-lighting-effect-glow': em.id,
          })
        );
        maskEl.appendChild(
          svgEl('path', {
            d: glowD,
            fill: em.hasFill ? '#000000' : 'none',
            stroke: '#000000',
            'stroke-width': fmt(glowR * 0.72, 2),
            'stroke-opacity': fmt(clamp(glowOp * 1.15, 0.08, 0.78), 3),
            filter: `url(#${fltId})`,
          })
        );
      });
    }

    if (shadowLayerG.childNodes.length > 0) clippedStage.appendChild(shadowLayerG);
    if (additiveLayerG.childNodes.length > 0) clippedStage.appendChild(additiveLayerG);

    const glassZById = {};
    (model.glassItems || []).forEach((g) => {
      glassZById[g.id] = g.zIndex ?? 0;
    });

    hostG._illLgMeta = {
      artboardId: art.id,
      artboard: { x: art.x, y: art.y, width: art.width, height: art.height },
      ambientOpacity: model.ambientOpacity,
      ambientColor: model.ambientColor || '#05070E',
      ambientMaskId: maskId,
      glassZById,
      fields: domFieldsMeta,
    };

    if (typeof document !== 'undefined' && typeof hostG.replaceChildren === 'function') {
      const frag = document.createDocumentFragment();
      frag.appendChild(defs);
      frag.appendChild(clippedStage);
      hostG.replaceChildren(frag);
    } else {
      hostG.innerHTML = '';
      hostG.appendChild(defs);
      hostG.appendChild(clippedStage);
    }
  }

  // Remove stale artboard groups if deleted
  Array.from(lightingRootG.querySelectorAll('[data-lighting-artboard]')).forEach((elNode) => {
    const aid = elNode.getAttribute('data-lighting-artboard');
    if (aid && !activeArtIds.has(aid)) elNode.remove();
  });
}

/**
 * Serializes per-artboard 2D lighting composition for standalone SVG export.
 * Coordinates are relative to artboard origin (0, 0) matching `exportArtboardToSvg`.
 */
export function buildArtboardLightingExportSvg(doc, artboard, allocId, precision = 2) {
  const model = computeArtboardLightingModel(doc, artboard);
  if (!model || model.fields.length === 0) {
    return { defsMarkup: '', bodyMarkup: '', lgMeta: null };
  }

  const ax = artboard.x || 0;
  const ay = artboard.y || 0;
  const aw = artboard.width || 100;
  const ah = artboard.height || 100;
  const shiftPts = (pts) => pts.map((pt) => ({ x: pt.x - ax, y: pt.y - ay }));

  const defs = [];
  const maskInner = [`<rect x="0" y="0" width="${fmt(aw, precision)}" height="${fmt(ah, precision)}" fill="#FFFFFF"/>`];
  const shadowEls = [];
  const additiveEls = [];
  const exportFieldsMeta = [];

  const clipId = allocId(`lclip_${artboard.id}`, 'lclip');
  const maskId = allocId(`lmask_${artboard.id}`, 'lmask');
  defs.push(`<clipPath id="${clipId}"><rect x="0" y="0" width="${fmt(aw, precision)}" height="${fmt(ah, precision)}"/></clipPath>`);

  const itemClipCache = new Map();
  const ensureExportItemClipId = (item) => {
    if (itemClipCache.has(item.id)) return itemClipCache.get(item.id);
    const cid = allocId(`liclip_${item.id}`, 'liclip');
    const itemD = polysToPathD(item.polys, ax, ay, precision);
    if (!itemD) return null;
    defs.push(`<clipPath id="${cid}"><path d="${itemD}" clip-rule="evenodd" fill-rule="evenodd"/></clipPath>`);
    itemClipCache.set(item.id, cid);
    return cid;
  };

  const upperMaskCache = new Map();
  let upperMaskSeq = 0;
  const ensureExportUpperMaskAttr = (maskKey, upperItems) => {
    if (!upperItems || upperItems.length === 0) return '';
    const key = maskKey || upperItems.map((it) => it.id).join('|');
    if (upperMaskCache.has(key)) return upperMaskCache.get(key);
    const umId = allocId(`lupmask_${upperMaskSeq++}`, 'lupmask');
    const umShapes = [`<rect x="0" y="0" width="${fmt(aw, precision)}" height="${fmt(ah, precision)}" fill="#FFFFFF"/>`];
    for (const up of upperItems) {
      const upD = polysToPathD(up.polys, ax, ay, precision);
      if (!upD) continue;
      const opVal = up.surfaceOpacity ?? 1;
      const isOpaque = opVal >= 0.99;
      const hasStroke = (up.strokeWidth || 0) > 0;
      const fillAttr = up.hasFill ? ' fill="#000000" fill-rule="evenodd"' : ' fill="none"';
      const strokeAttr = hasStroke
        ? ` stroke="#000000" stroke-width="${fmt(up.strokeWidth, precision)}" stroke-linecap="round" stroke-linejoin="round"`
        : '';
      const pathMarkup = `<path d="${upD}"${fillAttr}${strokeAttr}/>`;
      umShapes.push(isOpaque ? pathMarkup : `<g opacity="${fmt(opVal, 3)}">${pathMarkup}</g>`);
    }
    defs.push(`<mask id="${umId}" maskUnits="userSpaceOnUse" x="0" y="0" width="${fmt(aw, precision)}" height="${fmt(ah, precision)}">${umShapes.join('')}</mask>`);
    const attr = ` mask="url(#${umId})"`;
    upperMaskCache.set(key, attr);
    return attr;
  };

  const glassExclMaskCache = new Map();
  let glassMaskSeq = 0;
  const ensureExportGlassExclMaskAttr = (keyPrefix, glassItems) => {
    if (!glassItems || glassItems.length === 0) return '';
    const cacheKey = `${keyPrefix}:${glassItems.map((g) => g.id).join('|')}`;
    if (glassExclMaskCache.has(cacheKey)) return glassExclMaskCache.get(cacheKey);
    const gmId = allocId(`lgmask_${glassMaskSeq++}`, 'lgmask');
    const shapes = [`<rect x="0" y="0" width="${fmt(aw, precision)}" height="${fmt(ah, precision)}" fill="#FFFFFF"/>`];
    for (const gItem of glassItems) {
      const gD = polysToPathD(gItem.polys, ax, ay, precision);
      if (!gD) continue;
      shapes.push(`<path d="${gD}" fill="#000000" fill-rule="evenodd"/>`);
    }
    defs.push(`<mask id="${gmId}" maskUnits="userSpaceOnUse" x="0" y="0" width="${fmt(aw, precision)}" height="${fmt(ah, precision)}">${shapes.join('')}</mask>`);
    const attr = ` mask="url(#${gmId})"`;
    glassExclMaskCache.set(cacheKey, attr);
    return attr;
  };

  for (const f of model.fields) {
    const visLocalPts = shiftPts(f.visibilityPts);
    const visD = ptsToPathD(visLocalPts, precision);
    if (!visD) continue;
    const fieldAddEls = [];
    const addDefId = allocId(`lg_add_${f.id}`, 'lg_add');

    const ox = f.origin.x - ax;
    const oy = f.origin.y - ay;
    const r = f.radius;
    const dispNorm = clamp(f.cfg.dispersion / 100, 0, 1);
    const midStopPct = Math.round(28 + dispNorm * 46);
    const beamStrength = clamp((f.cfg.intensity / 100) * f.lumGain * f.cfg.opacity, 0, 1.85);
    const maskRevealStrength = clamp(0.45 + beamStrength * 0.52, 0.2, 1);

    const blurStd = Number(((f.cfg.shadow.softness / 100) * 11).toFixed(2));
    const penumbraFeatherStd = Number(
      clamp(blurStd + (f.visSamples?.length > 1 ? 1.6 + (f.cfg.shadow.penumbraReach / 100) * 3.4 : 0), 0, 14).toFixed(2)
    );
    let blurAttr = '';
    let penumbraBlurAttr = '';
    if (blurStd > 0.35) {
      const fltId = allocId(`lblur_${f.id}`, 'lblur');
      defs.push(`<filter id="${fltId}" filterUnits="userSpaceOnUse" x="-40" y="-40" width="${fmt(aw + 80, precision)}" height="${fmt(ah + 80, precision)}"><feGaussianBlur stdDeviation="${blurStd}"/></filter>`);
      blurAttr = ` filter="url(#${fltId})"`;
    }
    if (penumbraFeatherStd > 0.35) {
      if (Math.abs(penumbraFeatherStd - blurStd) < 0.25 && blurAttr) {
        penumbraBlurAttr = blurAttr;
      } else {
        const pFltId = allocId(`lpblur_${f.id}`, 'lpblur');
        defs.push(`<filter id="${pFltId}" filterUnits="userSpaceOnUse" x="-48" y="-48" width="${fmt(aw + 96, precision)}" height="${fmt(ah + 96, precision)}"><feGaussianBlur stdDeviation="${penumbraFeatherStd}"/></filter>`);
        penumbraBlurAttr = ` filter="url(#${pFltId})"`;
      }
    }

    const emitterLocalD = f.hostEmitter?.polys?.length
      ? polysToPathD(f.hostEmitter.polys, ax, ay, precision)
      : '';
    const hasHostEmitter = Boolean(f.hostEmitter && emitterLocalD);
    const emitterMode = f.hostEmitter?.emitterMode || f.cfg.emitterMode || 'surface';
    const innerGlowNorm = clamp((f.hostEmitter?.innerGlow ?? f.cfg.innerGlow ?? 72) / 100, 0, 1.35);
    const isContourEmitter = hasHostEmitter && emitterMode === 'contour';
    const isDirectionalEmitter = hasHostEmitter && emitterMode === 'directional';
    const hostShowFill = hasHostEmitter && f.hostEmitter.hasFill && !isContourEmitter;
    const visSamples = Array.isArray(f.visSamples) && f.visSamples.length > 0 ? f.visSamples : [f.visibilityPts];
    const hasMultiPenumbra = visSamples.length > 1;

    const hasUpperRecoveries = Array.isArray(f.upperRecoveries) && f.upperRecoveries.length > 0;
    const hasBacklitEdges = Array.isArray(f.backlitEdgeItems) && f.backlitEdgeItems.length > 0;
    let baseExcludeAttr = '';
    if (hasUpperRecoveries || hasBacklitEdges) {
      const exId = allocId(`lexcl_${f.id}`, 'lexcl');
      const exShapes = [`<rect x="0" y="0" width="${fmt(aw, precision)}" height="${fmt(ah, precision)}" fill="#FFFFFF"/>`];
      for (const rec of f.upperRecoveries || []) {
        const itemD = polysToPathD(rec.item.polys, ax, ay, precision);
        if (!itemD) continue;
        exShapes.push(`<path d="${itemD}" fill="#000000" fill-rule="evenodd" fill-opacity="${fmt(rec.item.surfaceOpacity, 3)}"/>`);
      }
      for (const be of f.backlitEdgeItems || []) {
        const itemD = polysToPathD(be.item.polys, ax, ay, precision);
        if (!itemD || !be.item.hasFill) continue;
        exShapes.push(`<path d="${itemD}" fill="#000000" fill-rule="evenodd" fill-opacity="${fmt(be.shieldOpacity ?? 1, 3)}"/>`);
      }
      defs.push(`<mask id="${exId}" maskUnits="userSpaceOnUse" x="0" y="0" width="${fmt(aw, precision)}" height="${fmt(ah, precision)}">${exShapes.join('')}</mask>`);
      baseExcludeAttr = ` mask="url(#${exId})"`;
    }

    const visClipId = allocId(`lvclip_${f.id}`, 'lvclip');
    const emitterVisPolys = visSamples;
    const visClipInner = emitterVisPolys
      .map((poly) => ptsToPathD(shiftPts(poly), precision))
      .filter(Boolean)
      .map((d) => `<path d="${d}"/>`)
      .join('');
    defs.push(`<clipPath id="${visClipId}">${visClipInner}</clipPath>`);

    let hostPenumbraMaskAttr = '';
    if (hasHostEmitter && hasMultiPenumbra) {
      const hpId = allocId(`lhpmask_${f.id}`, 'lhpmask');
      const perSampleWhiteOp = calibratedSampleOpacity(0.985, visSamples.length);
      const polyMarkup = visSamples
        .map((poly) => ptsToPathD(shiftPts(poly), precision))
        .filter(Boolean)
        .map((d) => `<path d="${d}" fill="#FFFFFF" fill-opacity="${fmt(perSampleWhiteOp, 3)}"/>`)
        .join('');
      const innerGroup = penumbraBlurAttr ? `<g${penumbraBlurAttr}>${polyMarkup}</g>` : polyMarkup;
      defs.push(
        `<mask id="${hpId}" maskUnits="userSpaceOnUse" x="0" y="0" width="${fmt(aw, precision)}" height="${fmt(ah, precision)}">` +
        `<rect x="0" y="0" width="${fmt(aw, precision)}" height="${fmt(ah, precision)}" fill="#000000"/>${innerGroup}</mask>`
      );
      hostPenumbraMaskAttr = ` mask="url(#${hpId})"`;
    }

    let mGradId = '';
    if (!hasHostEmitter || isDirectionalEmitter || hasUpperRecoveries || hasBacklitEdges) {
      mGradId = allocId(`lmgrad_${f.id}`, 'lmgrad');
      const sampleReveal = hasMultiPenumbra && !hasHostEmitter
        ? calibratedSampleOpacity(maskRevealStrength, visSamples.length)
        : maskRevealStrength;
      const maskStopMarkup = buildMaskFalloffStops(f.cfg, sampleReveal)
        .map((st) => `<stop offset="${st.offset}" stop-color="${st.color}" stop-opacity="${st.opacity}"/>`)
        .join('');
      defs.push(
        `<radialGradient id="${mGradId}" gradientUnits="userSpaceOnUse" cx="${fmt(ox, precision)}" cy="${fmt(oy, precision)}" r="${fmt(r, precision)}">${maskStopMarkup}</radialGradient>`
      );
    }

    let auraAttr = '';
    const baseStrokeW = hasHostEmitter
      ? Math.max(f.hostEmitter.strokeWidth || 0, isContourEmitter ? 4 : (f.hostEmitter.hasFill ? 0 : 2))
      : 0;
    if (hasHostEmitter) {
      const auraBlurStd = Number(clamp(r * (0.06 + dispNorm * 0.11) + (f.cfg.shadow.softness / 100) * 6, 4, 42).toFixed(2));
      const auraPad = Math.max(96, Math.ceil(auraBlurStd * 3.2));
      const auraFltId = allocId(`laura_${f.id}`, 'laura');
      defs.push(`<filter id="${auraFltId}" filterUnits="userSpaceOnUse" x="${fmt(-auraPad, precision)}" y="${fmt(-auraPad, precision)}" width="${fmt(aw + auraPad * 2, precision)}" height="${fmt(ah + auraPad * 2, precision)}"><feGaussianBlur stdDeviation="${auraBlurStd}"/></filter>`);
      auraAttr = ` filter="url(#${auraFltId})"`;

      const maskOuterOp = clamp(maskRevealStrength * (0.28 + dispNorm * 0.2), 0.1, 0.72);
      const maskMidOp = clamp(maskRevealStrength * 0.56, 0.15, 0.88);
      const maskInnerOp = clamp(maskRevealStrength * 0.86, 0.25, 0.98);
      const emitterFillAttr = hostShowFill ? ' fill="#000000" fill-rule="evenodd"' : ' fill="none"';
      const auraMaskInner =
        `<g${auraAttr}>` +
        `<path d="${emitterLocalD}" fill="none" stroke="#000000" stroke-width="${fmt(r * 1.85 + baseStrokeW, precision)}" stroke-opacity="${fmt(maskOuterOp, 3)}" stroke-linecap="round" stroke-linejoin="round"/>` +
        `<path d="${emitterLocalD}"${emitterFillAttr}${hostShowFill ? ` fill-opacity="${fmt(maskMidOp, 3)}"` : ''} stroke="#000000" stroke-width="${fmt(r * 1.0 + baseStrokeW, precision)}" stroke-opacity="${fmt(maskMidOp, 3)}" stroke-linecap="round" stroke-linejoin="round"/>` +
        `<path d="${emitterLocalD}"${emitterFillAttr}${hostShowFill ? ` fill-opacity="${fmt(maskInnerOp, 3)}"` : ''} stroke="#000000" stroke-width="${fmt(r * 0.42 + baseStrokeW, precision)}" stroke-opacity="${fmt(maskInnerOp, 3)}" stroke-linecap="round" stroke-linejoin="round"/>` +
        `</g>`;
      const auraMaskMarkup = hostPenumbraMaskAttr
        ? `<g${hostPenumbraMaskAttr}>${auraMaskInner}</g>`
        : `<g clip-path="url(#${visClipId})">${auraMaskInner}</g>`;
      maskInner.push(baseExcludeAttr ? `<g${baseExcludeAttr}>${auraMaskMarkup}</g>` : auraMaskMarkup);

      if (isDirectionalEmitter && mGradId) {
        const dirMaskMarkup = `<path d="${visD}" fill="url(#${mGradId})"${penumbraBlurAttr}/>`;
        maskInner.push(baseExcludeAttr ? `<g${baseExcludeAttr}>${dirMaskMarkup}</g>` : dirMaskMarkup);
      }

      const coreMaskReveal = clamp(maskRevealStrength * (0.68 + innerGlowNorm * 0.34), 0.2, 1);
      const coreStrokeMarkup = (!hostShowFill || baseStrokeW > 0)
        ? ` stroke="#000000" stroke-width="${fmt(Math.max(isContourEmitter ? 6 : 4, baseStrokeW + 4), precision)}" stroke-opacity="${fmt(coreMaskReveal, 3)}" stroke-linecap="round" stroke-linejoin="round"`
        : '';
      const hostUpperMaskAttr = ensureExportUpperMaskAttr(
        f.hostEmitter.upperMaskKey,
        f.hostEmitter.upperMaskItems
      );
      const hostCoreMaskMarkup = `<path d="${emitterLocalD}"${emitterFillAttr}${hostShowFill ? ` fill-opacity="${fmt(coreMaskReveal, 3)}"` : ''}${coreStrokeMarkup}/>`;
      maskInner.push(hostUpperMaskAttr ? `<g${hostUpperMaskAttr}>${hostCoreMaskMarkup}</g>` : hostCoreMaskMarkup);
    } else if (hasMultiPenumbra) {
      const samplePaths = visSamples
        .map((poly) => ptsToPathD(shiftPts(poly), precision))
        .filter(Boolean)
        .map((d) => `<path d="${d}" fill="url(#${mGradId})"/>`)
        .join('');
      const multiMaskMarkup = penumbraBlurAttr ? `<g${penumbraBlurAttr}>${samplePaths}</g>` : samplePaths;
      maskInner.push(baseExcludeAttr ? `<g${baseExcludeAttr}>${multiMaskMarkup}</g>` : multiMaskMarkup);
    } else {
      const baseMaskPathMarkup = `<path d="${visD}" fill="url(#${mGradId})"${blurAttr}/>`;
      maskInner.push(baseExcludeAttr ? `<g${baseExcludeAttr}>${baseMaskPathMarkup}</g>` : baseMaskPathMarkup);
    }

    if (hasUpperRecoveries) {
      for (const rec of f.upperRecoveries) {
        const recD = ptsToPathD(shiftPts(rec.visibilityPts), precision);
        const itemClipId = ensureExportItemClipId(rec.item);
        if (!recD || !itemClipId) continue;
        maskInner.push(`<g clip-path="url(#${itemClipId})"><path d="${recD}" fill="url(#${mGradId})"${blurAttr}/></g>`);
      }
    }

    if (hasBacklitEdges) {
      for (const be of f.backlitEdgeItems) {
        const itemD = polysToPathD(be.item.polys, ax, ay, precision);
        if (!itemD) continue;
        const edgeW = clamp(be.edgeWidth ?? f.cfg.backlightEdgeWidth ?? 12, 2, 40);
        const beUpperMaskAttr = ensureExportUpperMaskAttr(be.upperMaskKey, be.upperMaskItems);
        let beMaskMarkup = '';
        if (be.item.hasFill) {
          const itemClipId = ensureExportItemClipId(be.item);
          if (!itemClipId) continue;
          beMaskMarkup =
            `<g clip-path="url(#${itemClipId})">` +
            `<path d="${itemD}" fill="none" stroke="url(#${mGradId})" stroke-width="${fmt(edgeW * 2.1, precision)}" stroke-opacity="0.52" stroke-linecap="round" stroke-linejoin="round"/>` +
            `<path d="${itemD}" fill="none" stroke="url(#${mGradId})" stroke-width="${fmt(edgeW * 1.05, precision)}" stroke-opacity="0.94" stroke-linecap="round" stroke-linejoin="round"/>` +
            `</g>`;
        } else {
          const sw = Math.max(be.item.strokeWidth || 2, edgeW * 0.85);
          beMaskMarkup = `<path d="${itemD}" fill="none" stroke="url(#${mGradId})" stroke-width="${fmt(sw, precision)}" stroke-linecap="round" stroke-linejoin="round"/>`;
        }
        maskInner.push(beUpperMaskAttr ? `<g${beUpperMaskAttr}>${beMaskMarkup}</g>` : beMaskMarkup);
      }
    }

    const shadowGroups = Array.isArray(f.shadowGroups) && f.shadowGroups.length > 0
      ? f.shadowGroups
      : (f.shadowWedges.length > 0 ? [{ maskKey: '', upperMaskItems: [], wedges: f.shadowWedges }] : []);
    let shIdx = 0;
    shadowGroups.forEach((grp) => {
      if (!grp.wedges || grp.wedges.length === 0) return;
      const grpPolys = [];
      const shBaseHex = f.cfg.shadow.color || '#05070E';
      const shMidHex = rgbToHex(mixRgb(parseHexRgb(shBaseHex), { r: 12, g: 18, b: 36 }, 0.22));
      for (const w of grp.wedges) {
        const localPts = shiftPts(w.pts);
        const ptsAttr = ptsToPolygonAttr(localPts, precision);
        if (!ptsAttr) continue;
        const sgId = allocId(`lsh_${f.id}_${shIdx++}`, 'lsh');
        const wStartHex = w.tintColor ? rgbToHex(mixRgb(parseHexRgb(shBaseHex), parseHexRgb(w.tintColor), 0.58)) : shBaseHex;
        const wMidHex = w.tintColor ? rgbToHex(mixRgb(parseHexRgb(shMidHex), parseHexRgb(w.tintColor), 0.72)) : shMidHex;
        const endOp = Number.isFinite(w.endOpacity) ? w.endOpacity : 0;
        const stopMarkup = w.penumbraMode === 'cross'
          ? `<stop offset="0%" stop-color="${wStartHex}" stop-opacity="${fmt(w.peakOpacity, 3)}"/>` +
            `<stop offset="28%" stop-color="${wStartHex}" stop-opacity="${fmt(w.peakOpacity * 0.66, 3)}"/>` +
            `<stop offset="66%" stop-color="${wMidHex}" stop-opacity="${fmt(w.peakOpacity * 0.22, 3)}"/>` +
            `<stop offset="100%" stop-color="${wMidHex}" stop-opacity="0"/>`
          : `<stop offset="0%" stop-color="${wStartHex}" stop-opacity="${fmt(w.peakOpacity, 3)}"/>` +
            `<stop offset="24%" stop-color="${wStartHex}" stop-opacity="${fmt(w.peakOpacity * 0.72 + endOp * 0.28, 3)}"/>` +
            `<stop offset="60%" stop-color="${wMidHex}" stop-opacity="${fmt(w.peakOpacity * 0.26 + endOp * 0.74, 3)}"/>` +
            `<stop offset="100%" stop-color="${wMidHex}" stop-opacity="${fmt(endOp, 3)}"/>`;
        defs.push(
          `<linearGradient id="${sgId}" gradientUnits="userSpaceOnUse" x1="${fmt(w.nearPt.x - ax, precision)}" y1="${fmt(w.nearPt.y - ay, precision)}" x2="${fmt(w.farPt.x - ax, precision)}" y2="${fmt(w.farPt.y - ay, precision)}">` +
          stopMarkup +
          `</linearGradient>`
        );
        grpPolys.push(`<polygon points="${ptsAttr}" fill="url(#${sgId})"/>`);
      }
      if (grpPolys.length === 0) return;
      const innerShadowMarkup = blurAttr ? `<g${blurAttr}>${grpPolys.join('')}</g>` : grpPolys.join('');
      const shUpperMaskAttr = ensureExportUpperMaskAttr(grp.maskKey, grp.upperMaskItems);
      shadowEls.push(shUpperMaskAttr ? `<g${shUpperMaskAttr}>${innerShadowMarkup}</g>` : innerShadowMarkup);
    });

    const coreTint = rgbToHex(mixRgb(f.effRgb, { r: 255, g: 255, b: 255 }, 0.45));
    let bGradId = '';
    let bSampleGradId = '';
    if (!hasHostEmitter || isDirectionalEmitter || hasUpperRecoveries || hasBacklitEdges) {
      bGradId = allocId(`lbeam_${f.id}`, 'lbeam');
      const beamStopMarkup = buildBeamFalloffStops(f.cfg, coreTint, f.effHex, beamStrength)
        .map((st) => `<stop offset="${st.offset}" stop-color="${st.color}" stop-opacity="${st.opacity}"/>`)
        .join('');
      defs.push(
        `<radialGradient id="${bGradId}" gradientUnits="userSpaceOnUse" cx="${fmt(ox, precision)}" cy="${fmt(oy, precision)}" r="${fmt(r, precision)}">${beamStopMarkup}</radialGradient>`
      );
      if (hasMultiPenumbra && !hasHostEmitter) {
        bSampleGradId = allocId(`lsbeam_${f.id}`, 'lsbeam');
        const rawPeak = clamp(beamStrength * 0.58, 0.04, 0.94);
        const calPeak = calibratedSampleOpacity(rawPeak, visSamples.length);
        const sampleRatio = calPeak / Math.max(0.001, rawPeak);
        const sStopMarkup = buildBeamFalloffStops(f.cfg, coreTint, f.effHex, beamStrength * sampleRatio)
          .map((st) => `<stop offset="${st.offset}" stop-color="${st.color}" stop-opacity="${st.opacity}"/>`)
          .join('');
        defs.push(
          `<radialGradient id="${bSampleGradId}" gradientUnits="userSpaceOnUse" cx="${fmt(ox, precision)}" cy="${fmt(oy, precision)}" r="${fmt(r, precision)}">${sStopMarkup}</radialGradient>`
        );
      }
    }

    if (hasHostEmitter) {
      const glowGain = clamp(0.45 + innerGlowNorm * 0.72, 0.25, 1.45);
      const outerGlowOp = clamp(beamStrength * (0.14 + dispNorm * 0.12) * glowGain, 0.02, 0.62);
      const midGlowOp = clamp(beamStrength * (0.28 + dispNorm * 0.14) * glowGain, 0.04, 0.8);
      const innerGlowOp = clamp(beamStrength * 0.48 * glowGain, 0.06, 0.92);
      const coreSurfaceOp = clamp(beamStrength * 0.62 * glowGain, 0.12, 0.96);

      const auraGlowInner =
        `<g${auraAttr}>` +
        `<path d="${emitterLocalD}" fill="none" stroke="${f.effHex}" stroke-width="${fmt(r * 1.85 + baseStrokeW, precision)}" stroke-opacity="${fmt(outerGlowOp, 3)}" stroke-linecap="round" stroke-linejoin="round"/>` +
        `<path d="${emitterLocalD}"${hostShowFill ? ` fill="${f.effHex}" fill-rule="evenodd" fill-opacity="${fmt(midGlowOp, 3)}"` : ' fill="none"'} stroke="${f.effHex}" stroke-width="${fmt(r * 1.0 + baseStrokeW, precision)}" stroke-opacity="${fmt(midGlowOp, 3)}" stroke-linecap="round" stroke-linejoin="round"/>` +
        `<path d="${emitterLocalD}"${hostShowFill ? ` fill="${coreTint}" fill-rule="evenodd" fill-opacity="${fmt(innerGlowOp, 3)}"` : ' fill="none"'} stroke="${coreTint}" stroke-width="${fmt(r * 0.36 + baseStrokeW, precision)}" stroke-opacity="${fmt(innerGlowOp, 3)}" stroke-linecap="round" stroke-linejoin="round"/>` +
        `</g>`;
      const auraGlowMarkup = hostPenumbraMaskAttr
        ? `<g${hostPenumbraMaskAttr}>${auraGlowInner}</g>`
        : `<g clip-path="url(#${visClipId})">${auraGlowInner}</g>`;
      fieldAddEls.push(baseExcludeAttr ? `<g${baseExcludeAttr}>${auraGlowMarkup}</g>` : auraGlowMarkup);

      if (isDirectionalEmitter && bGradId) {
        const dirBeamMarkup = `<path d="${visD}" fill="url(#${bGradId})"${penumbraBlurAttr}/>`;
        const wrappedDirBeam = hostPenumbraMaskAttr ? `<g${hostPenumbraMaskAttr}>${dirBeamMarkup}</g>` : dirBeamMarkup;
        fieldAddEls.push(baseExcludeAttr ? `<g${baseExcludeAttr}>${wrappedDirBeam}</g>` : wrappedDirBeam);
      }

      const surfaceStrokeMarkup = (!hostShowFill || baseStrokeW > 0)
        ? ` stroke="${coreTint}" stroke-width="${fmt(Math.max(isContourEmitter ? 3.5 : 2, baseStrokeW), precision)}" stroke-opacity="${fmt(clamp(coreSurfaceOp * (isContourEmitter ? 1.15 : 1), 0.14, 0.98), 3)}" stroke-linecap="round" stroke-linejoin="round"`
        : '';
      const hostCoreUpperMaskAttr = ensureExportUpperMaskAttr(
        f.hostEmitter.upperMaskKey,
        f.hostEmitter.upperMaskItems
      );
      const hostCoreMarkup = `<path d="${emitterLocalD}"${hostShowFill ? ` fill="${coreTint}" fill-rule="evenodd" fill-opacity="${fmt(coreSurfaceOp, 3)}"` : ' fill="none"'}${surfaceStrokeMarkup}/>`;
      fieldAddEls.push(hostCoreUpperMaskAttr ? `<g${hostCoreUpperMaskAttr}>${hostCoreMarkup}</g>` : hostCoreMarkup);
    } else {
      if (hasMultiPenumbra && bSampleGradId) {
        const beamSamplePaths = visSamples
          .map((poly) => ptsToPathD(shiftPts(poly), precision))
          .filter(Boolean)
          .map((d) => `<path d="${d}" fill="url(#${bSampleGradId})"/>`)
          .join('');
        const multiBeamMarkup = penumbraBlurAttr ? `<g${penumbraBlurAttr}>${beamSamplePaths}</g>` : beamSamplePaths;
        fieldAddEls.push(baseExcludeAttr ? `<g${baseExcludeAttr}>${multiBeamMarkup}</g>` : multiBeamMarkup);
      } else {
        const baseBeamMarkup = `<path d="${visD}" fill="url(#${bGradId})"${blurAttr}/>`;
        fieldAddEls.push(baseExcludeAttr ? `<g${baseExcludeAttr}>${baseBeamMarkup}</g>` : baseBeamMarkup);
      }

      if (f.isSpot && f.innerSpotVisibilityPts?.length >= 3) {
        const innerSpotD = ptsToPathD(shiftPts(f.innerSpotVisibilityPts), precision);
        if (innerSpotD) {
          const spotBlurStd = Number(clamp(4 + (f.cfg.shadow.softness / 100) * 10 + dispNorm * 6, 4, 22).toFixed(2));
          const spotFltId = allocId(`lspotc_${f.id}`, 'lspotc');
          defs.push(`<filter id="${spotFltId}" filterUnits="userSpaceOnUse" x="-60" y="-60" width="${fmt(aw + 120, precision)}" height="${fmt(ah + 120, precision)}"><feGaussianBlur stdDeviation="${spotBlurStd}"/></filter>`);
          const innerMarkup = `<g clip-path="url(#${visClipId})"><path d="${innerSpotD}" fill="url(#${bGradId})" opacity="${fmt(clamp(0.42 + beamStrength * 0.24, 0.25, 0.72), 3)}" filter="url(#${spotFltId})"/></g>`;
          fieldAddEls.push(baseExcludeAttr ? `<g${baseExcludeAttr}>${innerMarkup}</g>` : innerMarkup);
        }
      }

      if ((f.cfg.sourceSize || 0) >= 2 && beamStrength > 0.03) {
        const srcGlowR = clamp(f.cfg.sourceSize * 2.2, 6, Math.min(180, r * 0.55));
        const srcGId = allocId(`lsrc_${f.id}`, 'lsrc');
        const srcOp = clamp(beamStrength * 0.58, 0.1, 0.9);
        defs.push(
          `<radialGradient id="${srcGId}" gradientUnits="userSpaceOnUse" cx="${fmt(ox, precision)}" cy="${fmt(oy, precision)}" r="${fmt(srcGlowR, precision)}">` +
          `<stop offset="0%" stop-color="#FFFFFF" stop-opacity="${fmt(srcOp, 3)}"/>` +
          `<stop offset="36%" stop-color="${coreTint}" stop-opacity="${fmt(srcOp * 0.52, 3)}"/>` +
          `<stop offset="100%" stop-color="${f.effHex}" stop-opacity="0"/>` +
          `</radialGradient>`
        );
        const discMarkup = `<circle cx="${fmt(ox, precision)}" cy="${fmt(oy, precision)}" r="${fmt(srcGlowR, precision)}" fill="url(#${srcGId})"/>`;
        fieldAddEls.push(baseExcludeAttr ? `<g${baseExcludeAttr}>${discMarkup}</g>` : discMarkup);
      }
    }

    if (hasUpperRecoveries) {
      for (const rec of f.upperRecoveries) {
        const recD = ptsToPathD(shiftPts(rec.visibilityPts), precision);
        const itemClipId = ensureExportItemClipId(rec.item);
        if (!recD || !itemClipId) continue;
        fieldAddEls.push(`<g clip-path="url(#${itemClipId})"><path d="${recD}" fill="url(#${bGradId})"${blurAttr}/></g>`);
      }
    }

    if (hasBacklitEdges) {
      const edgeGradId = allocId(`lbegrad_${f.id}`, 'lbegrad');
      const edgeStopMarkup = buildBeamFalloffStops(
        f.cfg,
        coreTint,
        f.effHex,
        clamp(beamStrength * 1.28, 0.35, 1.85)
      )
        .map((st) => `<stop offset="${st.offset}" stop-color="${st.color}" stop-opacity="${st.opacity}"/>`)
        .join('');
      defs.push(
        `<radialGradient id="${edgeGradId}" gradientUnits="userSpaceOnUse" cx="${fmt(ox, precision)}" cy="${fmt(oy, precision)}" r="${fmt(Math.max(r * 1.15, 24), precision)}">${edgeStopMarkup}</radialGradient>`
      );
      for (const be of f.backlitEdgeItems) {
        const itemD = polysToPathD(be.item.polys, ax, ay, precision);
        if (!itemD) continue;
        const edgeW = clamp(be.edgeWidth ?? f.cfg.backlightEdgeWidth ?? 12, 2, 40);
        const opScale = be.opacityScale ?? 1;
        const beUpperMaskAttr = ensureExportUpperMaskAttr(be.upperMaskKey, be.upperMaskItems);
        let beAddMarkup = '';
        if (be.item.hasFill) {
          const itemClipId = ensureExportItemClipId(be.item);
          if (!itemClipId) continue;
          beAddMarkup =
            `<g clip-path="url(#${itemClipId})" data-backlight-edge="${be.item.id}">` +
            `<path d="${itemD}" fill="none" stroke="url(#${edgeGradId})" stroke-width="${fmt(edgeW * 2.15, precision)}" stroke-opacity="${fmt(clamp(0.44 * opScale, 0.14, 0.72), 3)}" stroke-linecap="round" stroke-linejoin="round"${blurAttr}/>` +
            `<path d="${itemD}" fill="none" stroke="url(#${edgeGradId})" stroke-width="${fmt(edgeW * 0.95, precision)}" stroke-opacity="${fmt(clamp(0.92 * opScale, 0.32, 0.98), 3)}" stroke-linecap="round" stroke-linejoin="round"/>` +
            `</g>`;
        } else {
          const sw = Math.max(be.item.strokeWidth || 2, edgeW * 0.75);
          beAddMarkup = `<path d="${itemD}" fill="none" data-backlight-edge="${be.item.id}" stroke="url(#${edgeGradId})" stroke-width="${fmt(sw, precision)}" stroke-opacity="${fmt(clamp(0.9 * opScale, 0.3, 0.96), 3)}" stroke-linecap="round" stroke-linejoin="round"/>`;
        }
        fieldAddEls.push(beUpperMaskAttr ? `<g${beUpperMaskAttr}>${beAddMarkup}</g>` : beAddMarkup);
      }
    }

    const hasBounce = f.bounceLobes.length > 0;
    const hasCaustics = Array.isArray(f.causticLobes) && f.causticLobes.length > 0;
    const hasRimPaths = Array.isArray(f.rimPaths) && f.rimPaths.length > 0;
    const hasRims = hasRimPaths || (Array.isArray(f.rimSegments) && f.rimSegments.length > 0);
    if (hasBounce || hasCaustics || hasRims) {
      const zBounceClips = new Map();
      const getExportBounceClipId = (ownerZ) => {
        const customPts = f.bounceClipMap?.get?.(ownerZ);
        if (!customPts) return visClipId;
        if (zBounceClips.has(ownerZ)) return zBounceClips.get(ownerZ);
        const customD = ptsToPathD(shiftPts(customPts), precision);
        if (!customD) return visClipId;
        const cid = allocId(`lbclip_${f.id}_${ownerZ}`, 'lbclip');
        defs.push(`<clipPath id="${cid}"><path d="${customD}"/></clipPath>`);
        zBounceClips.set(ownerZ, cid);
        return cid;
      };

      const bounceBuckets = new Map();
      const pushToBucket = (ownerZ, markup) => {
        const z = ownerZ ?? 0;
        const cid = getExportBounceClipId(z);
        const upperRec = f.edgeUpperMaskMap?.get?.(z);
        const umAttr = upperRec ? ensureExportUpperMaskAttr(upperRec.maskKey, upperRec.items) : '';
        const bucketKey = `${cid}::${umAttr}`;
        if (!bounceBuckets.has(bucketKey)) bounceBuckets.set(bucketKey, { cid, umAttr, items: [] });
        bounceBuckets.get(bucketKey).items.push(markup);
      };

      f.bounceLobes.forEach((b, idx) => {
        const brId = allocId(`lbounce_${f.id}_${idx}`, 'lbounce');
        const rx = Math.max(4, b.rx || b.r);
        const ry = Math.max(4, b.ry || b.r);
        const aspectY = ry / rx;
        defs.push(
          `<radialGradient id="${brId}" gradientUnits="userSpaceOnUse" cx="0" cy="0" fx="0" fy="0" r="${fmt(rx, precision)}">` +
          `<stop offset="0%" stop-color="${b.colorHex}" stop-opacity="${fmt(b.opacity, 3)}"/>` +
          `<stop offset="42%" stop-color="${b.colorHex}" stop-opacity="${fmt(b.opacity * 0.42, 3)}"/>` +
          `<stop offset="100%" stop-color="${b.colorHex}" stop-opacity="0"/>` +
          `</radialGradient>`
        );
        pushToBucket(
          b.ownerZ,
          `<g transform="translate(${fmt(b.cx - ax, precision)}, ${fmt(b.cy - ay, precision)}) rotate(${fmt(b.angleDeg || 0, 1)}) scale(1, ${fmt(aspectY, 3)})"><circle cx="0" cy="0" r="${fmt(rx, precision)}" fill="url(#${brId})"/></g>`
        );
      });

      (f.causticLobes || []).forEach((c, idx) => {
        const crId = allocId(`lcaus_${f.id}_${idx}`, 'lcaus');
        const rx = Math.max(4, c.rx || 16);
        const ry = Math.max(4, c.ry || 10);
        const aspectY = ry / rx;
        defs.push(
          `<radialGradient id="${crId}" gradientUnits="userSpaceOnUse" cx="0" cy="0" fx="${fmt(rx * 0.16, precision)}" fy="0" r="${fmt(rx, precision)}">` +
          `<stop offset="0%" stop-color="${c.coreHex || '#FFFFFF'}" stop-opacity="${fmt(clamp(c.opacity * 1.15, 0.05, 0.92), 3)}"/>` +
          `<stop offset="34%" stop-color="${c.colorHex}" stop-opacity="${fmt(clamp(c.opacity * 0.72, 0.04, 0.72), 3)}"/>` +
          `<stop offset="74%" stop-color="${c.colorHex}" stop-opacity="${fmt(clamp(c.opacity * 0.22, 0.01, 0.28), 3)}"/>` +
          `<stop offset="100%" stop-color="${c.colorHex}" stop-opacity="0"/>` +
          `</radialGradient>`
        );
        if ((c.dispersionOpacity || 0) > 0.02 && (c.dispersionShift || 0) > 0.2) {
          const px = -c.uy * c.dispersionShift;
          const py = c.ux * c.dispersionShift;
          const dcId = allocId(`lcaus_c_${f.id}_${idx}`, 'lcaus_c');
          const dmId = allocId(`lcaus_m_${f.id}_${idx}`, 'lcaus_m');
          defs.push(
            `<radialGradient id="${dcId}" gradientUnits="userSpaceOnUse" cx="0" cy="0" r="${fmt(rx, precision)}">` +
            `<stop offset="0%" stop-color="#38BDF8" stop-opacity="${fmt(c.dispersionOpacity, 3)}"/>` +
            `<stop offset="65%" stop-color="#38BDF8" stop-opacity="${fmt(c.dispersionOpacity * 0.28, 3)}"/>` +
            `<stop offset="100%" stop-color="#38BDF8" stop-opacity="0"/>` +
            `</radialGradient>`
          );
          defs.push(
            `<radialGradient id="${dmId}" gradientUnits="userSpaceOnUse" cx="0" cy="0" r="${fmt(rx, precision)}">` +
            `<stop offset="0%" stop-color="#F472B6" stop-opacity="${fmt(c.dispersionOpacity * 0.92, 3)}"/>` +
            `<stop offset="65%" stop-color="#F472B6" stop-opacity="${fmt(c.dispersionOpacity * 0.26, 3)}"/>` +
            `<stop offset="100%" stop-color="#F472B6" stop-opacity="0"/>` +
            `</radialGradient>`
          );
          pushToBucket(
            c.ownerZ,
            `<g transform="translate(${fmt(c.cx - px - ax, precision)}, ${fmt(c.cy - py - ay, precision)}) rotate(${fmt(c.angleDeg || 0, 1)}) scale(1, ${fmt(aspectY, 3)})"><circle cx="0" cy="0" r="${fmt(rx, precision)}" fill="url(#${dcId})"/></g>` +
            `<g transform="translate(${fmt(c.cx + px - ax, precision)}, ${fmt(c.cy + py - ay, precision)}) rotate(${fmt(c.angleDeg || 0, 1)}) scale(1, ${fmt(aspectY, 3)})"><circle cx="0" cy="0" r="${fmt(rx, precision)}" fill="url(#${dmId})"/></g>`
          );
        }
        pushToBucket(
          c.ownerZ,
          `<g transform="translate(${fmt(c.cx - ax, precision)}, ${fmt(c.cy - ay, precision)}) rotate(${fmt(c.angleDeg || 0, 1)}) scale(1, ${fmt(aspectY, 3)})"><circle cx="0" cy="0" r="${fmt(rx, precision)}" fill="url(#${crId})"/></g>`
        );
      });

      if (hasRimPaths) {
        f.rimPaths.forEach((rp) => {
          if (rp.pts.length === 2 && !rp.closed) {
            const x1 = fmt(rp.pts[0].x - ax, precision);
            const y1 = fmt(rp.pts[0].y - ay, precision);
            const x2 = fmt(rp.pts[1].x - ax, precision);
            const y2 = fmt(rp.pts[1].y - ay, precision);
            pushToBucket(
              rp.ownerZ,
              `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${rp.colorHex}" stroke-width="${fmt(rp.width * 2.2, precision)}" stroke-opacity="${fmt(rp.opacity * 0.34, 3)}" stroke-linecap="round"/>` +
              `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${rp.colorHex}" stroke-width="${fmt(rp.width, precision)}" stroke-opacity="${fmt(rp.opacity, 3)}" stroke-linecap="round"/>`
            );
          } else {
            const d = rimPtsToPathD(rp.pts, rp.closed, ax, ay, precision);
            if (!d) return;
            pushToBucket(
              rp.ownerZ,
              `<path d="${d}" fill="none" stroke="${rp.colorHex}" stroke-width="${fmt(rp.width * 2.2, precision)}" stroke-opacity="${fmt(rp.opacity * 0.34, 3)}" stroke-linecap="round" stroke-linejoin="round"/>` +
              `<path d="${d}" fill="none" stroke="${rp.colorHex}" stroke-width="${fmt(rp.width, precision)}" stroke-opacity="${fmt(rp.opacity, 3)}" stroke-linecap="round" stroke-linejoin="round"/>`
            );
          }
        });
      } else if (hasRims) {
        f.rimSegments.forEach((rm) => {
          const x1 = fmt(rm.x1 - ax, precision);
          const y1 = fmt(rm.y1 - ay, precision);
          const x2 = fmt(rm.x2 - ax, precision);
          const y2 = fmt(rm.y2 - ay, precision);
          pushToBucket(
            rm.ownerZ,
            `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${rm.colorHex}" stroke-width="${fmt(rm.width * 2.2, precision)}" stroke-opacity="${fmt(rm.opacity * 0.34, 3)}" stroke-linecap="round"/>` +
            `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${rm.colorHex}" stroke-width="${fmt(rm.width, precision)}" stroke-opacity="${fmt(rm.opacity, 3)}" stroke-linecap="round"/>`
          );
        });
      }

      for (const bucket of bounceBuckets.values()) {
        fieldAddEls.push(`<g clip-path="url(#${bucket.cid})"${bucket.umAttr}>${bucket.items.join('')}</g>`);
      }
    }

    defs.push(`<g id="${addDefId}">${fieldAddEls.join('')}</g>`);
    const glassAboveMaskAttr = f.glassAboveItems?.length > 0
      ? ensureExportGlassExclMaskAttr(`field_${f.id}:${f.glassAboveMaskKey}`, f.glassAboveItems)
      : '';
    const fieldUseMarkup = `<use href="#${addDefId}"/>`;
    additiveEls.push(glassAboveMaskAttr ? `<g${glassAboveMaskAttr}>${fieldUseMarkup}</g>` : fieldUseMarkup);

    exportFieldsMeta.push({
      lightId: f.id,
      effectiveLightZ: f.effectiveLightZ ?? f.lightZ ?? 0,
      additiveDefId: addDefId,
      aabb: {
        minX: f.boundsRect.x - ax,
        minY: f.boundsRect.y - ay,
        maxX: f.boundsRect.x + f.boundsRect.width - ax,
        maxY: f.boundsRect.y + f.boundsRect.height - ay,
      },
    });
  }

  if (model.emissiveEffectItems?.length > 0 && model.ambientOpacity > 0.02) {
    model.emissiveEffectItems.forEach((em, idx) => {
      const ep = em.effectsProfile;
      const glowD = polysToPathD(em.polys, ax, ay, precision);
      if (!glowD) return;
      const glowR = clamp(Math.max(12, ep.emissiveBlur * 2.4), 12, 92);
      const glowOp = clamp(ep.emissiveOpacity * (0.22 + model.ambientOpacity * 0.42), 0.04, 0.55);
      const fltId = allocId(`leffglow_${artboard.id}_${idx}`, 'leffglow');
      defs.push(
        `<filter id="${fltId}" filterUnits="userSpaceOnUse" x="${fmt(em.bbox.minX - ax - glowR * 2, precision)}" y="${fmt(em.bbox.minY - ay - glowR * 2, precision)}" width="${fmt(em.bbox.maxX - em.bbox.minX + glowR * 4, precision)}" height="${fmt(em.bbox.maxY - em.bbox.minY + glowR * 4, precision)}"><feGaussianBlur stdDeviation="${fmt(glowR * 0.45, 2)}"/></filter>`
      );
      additiveEls.push(
        `<path d="${glowD}" fill="none" stroke="${ep.emissiveColor}" stroke-width="${fmt(glowR * 0.58, 2)}" stroke-opacity="${fmt(glowOp, 3)}" stroke-linecap="round" stroke-linejoin="round" filter="url(#${fltId})" data-lighting-effect-glow="${em.id}"/>`
      );
      maskInner.push(
        `<path d="${glowD}" fill="${em.hasFill ? '#000000' : 'none'}" stroke="#000000" stroke-width="${fmt(glowR * 0.72, 2)}" stroke-opacity="${fmt(clamp(glowOp * 1.15, 0.08, 0.78), 3)}" filter="url(#${fltId})"/>`
      );
    });
  }

  defs.push(`<mask id="${maskId}" maskUnits="userSpaceOnUse" x="0" y="0" width="${fmt(aw, precision)}" height="${fmt(ah, precision)}">${maskInner.join('')}</mask>`);

  const artGlassExclAttr = model.glassItems?.length > 0
    ? ensureExportGlassExclMaskAttr('art_glass', model.glassItems)
    : '';
  const shadowMarkup = shadowEls.length > 0 ? `<g style="mix-blend-mode:multiply">${shadowEls.join('')}</g>` : '';
  const additiveMarkup = additiveEls.length > 0 ? `<g style="mix-blend-mode:screen">${additiveEls.join('')}</g>` : '';
  const ambientVeilRect = model.ambientOpacity > 0.004
    ? `<rect x="0" y="0" width="${fmt(aw, precision)}" height="${fmt(ah, precision)}" fill="${model.ambientColor || '#05070E'}" opacity="${fmt(model.ambientOpacity, 3)}" mask="url(#${maskId})"/>`
    : '';
  const ambientVeilMarkup = ambientVeilRect && artGlassExclAttr
    ? `<g${artGlassExclAttr}>${ambientVeilRect}</g>`
    : ambientVeilRect;
  const bodyMarkup =
    `<g data-lighting-stage="export" clip-path="url(#${clipId})">` +
    `${ambientVeilMarkup}${shadowMarkup}${additiveMarkup}` +
    `</g>`;

  const glassZById = {};
  (model.glassItems || []).forEach((g) => {
    glassZById[g.id] = g.zIndex ?? 0;
  });

  return {
    defsMarkup: defs.join(''),
    bodyMarkup,
    lgMeta: {
      artboardId: artboard.id,
      ambientOpacity: model.ambientOpacity,
      ambientColor: model.ambientColor || '#05070E',
      ambientMaskId: maskId,
      glassZById,
      fields: exportFieldsMeta,
    },
  };
}
