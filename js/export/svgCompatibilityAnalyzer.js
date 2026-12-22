/**
 * IllustraApp — Smart SVG Compatibility Analyzer & Hybrid Export Report
 *
 * Classifies each visible object into one of three internal strategies:
 *   - 'vector-equivalent': 100% native vector SVG (curves, gradients, masks, transforms, text)
 *   - 'localized-raster':  only this single effect/object needs a localized rasterized patch
 *   - 'hybrid':            vector geometry stays intact while only the incompatible optical
 *                          effect (e.g. Liquid Glass refraction, Water Drop lensing, thermal glow)
 *                          is embedded as a localized raster layer/image
 *
 * Never recommends rasterizing the entire document out of convenience.
 */

import { hasActiveLiquidGlass, normalizeLiquidGlassConfig } from '../geometry/liquidGlassEngine.js';
import { hasActiveWaterDrop } from '../geometry/waterDropEngine.js';
import { getLayerMap } from '../layers/layerEngine.js';
import { analyzeDocumentForVectorDrawable } from './vectorDrawableAnalyzer.js';

function isObjectEffectHeavy(obj) {
  const effects = Array.isArray(obj?.effects) ? obj.effects.filter((e) => e && e.enabled !== false) : [];
  return effects.filter((e) => e.type === 'gaussianBlur' || e.type === 'backdropBlur' || e.type === 'glass' || e.type === 'displacement');
}

function classifySingleObject(obj, doc) {
  const reasons = [];
  let strategy = 'vector-equivalent';

  if (hasActiveLiquidGlass(obj)) {
    const cfg = normalizeLiquidGlassConfig(obj.liquidGlass);
    const hasTrueRefraction = Math.abs(Number(cfg.refraction || 0)) > 0.5 || Math.abs(Number(cfg.dispersion || 0)) > 0.02;
    const hasThermal = Number(cfg.temperatureC ?? 20) >= 400;
    if (hasTrueRefraction || hasThermal) {
      strategy = 'hybrid';
      reasons.push(hasThermal
        ? 'Liquid Glass com incandescência térmica e refração física (geometria vetorial preservada + refração raster localizada).'
        : 'Liquid Glass com refração/dispersão de fundo (SVG não reproduz distorção Snell arbitrária de camadas posteriores).');
    } else {
      strategy = 'vector-equivalent';
      reasons.push('Liquid Glass translúcido sem distorção Snell pesada (aproximação vetorial/filtro compatível).');
    }
  }

  if (hasActiveWaterDrop(obj)) {
    strategy = 'hybrid';
    reasons.push('Gota d\'água óptica com refração de lente 2D (preservar contorno vetorial + rasterizar somente a lente).');
  }

  const hasAdgs = obj.fill?.type === 'adgs' || Boolean(obj.adgs?.enabled);
  if (hasAdgs) {
    const hasBlockLG = Boolean(obj.adgs?.blockLiquidGlass);
    if (hasBlockLG) {
      if (strategy === 'vector-equivalent') strategy = 'hybrid';
      reasons.push('ADGS com Liquid Glass por bloco (geometria vetorial preservada + opção de facetas vetoriais ou patch raster).');
    } else {
      reasons.push('ADGS exportável em blocos vetoriais nativos (ou raster de alta resolução sob demanda).');
    }
  }

  const heavyEffects = isObjectEffectHeavy(obj);
  if (heavyEffects.length > 0) {
    const hasBackdrop = heavyEffects.some((e) => e.type === 'backdropBlur' || e.type === 'glass' || e.type === 'displacement');
    if (hasBackdrop) {
      if (strategy === 'vector-equivalent') strategy = 'localized-raster';
      reasons.push(`Efeito óptico sem equivalente SVG completo (${heavyEffects.map((e) => e.type).join(', ')}).`);
    } else {
      reasons.push(`Filtro SVG compatível (${heavyEffects.map((e) => e.type).join(', ')}).`);
    }
  }

  if (obj.kind === 'image') {
    strategy = 'localized-raster';
    reasons.push('Objeto raster (imagem incorporada).');
  }

  if (obj.kind === 'text' && reasons.length === 0) {
    reasons.push('Texto vetorial preservado.');
  }

  return {
    objectId: obj.id,
    objectName: obj.name || obj.kind || obj.id,
    objectKind: obj.kind,
    strategy,
    reasons,
  };
}

/**
 * Analyzes an entire document/artboard for SVG export compatibility.
 */
export function analyzeDocumentForSvgExport(doc, artboard = null) {
  const items = [];
  const counts = {
    totalObjects: 0,
    vectorEquivalent: 0,
    localizedRaster: 0,
    hybrid: 0,
  };

  if (!doc?.objects) {
    return {
      format: 'svg',
      recommendedStrategy: 'vector-equivalent',
      counts,
      items,
      fullDocumentRasterized: false,
    };
  }

  const abBounds = artboard
    ? {
        minX: artboard.x || 0,
        minY: artboard.y || 0,
        maxX: (artboard.x || 0) + (artboard.width || 0),
        maxY: (artboard.y || 0) + (artboard.height || 0),
      }
    : null;

  const visited = new Set();
  const visitObj = (obj) => {
    if (!obj || !obj.visible || obj.kind === 'light' || visited.has(obj.id)) return;
    visited.add(obj.id);

    if (abBounds && obj.transform && obj.parentId === null) {
      const ox = obj.transform.x || 0;
      const oy = obj.transform.y || 0;
      const ow = obj.transform.width || 0;
      const oh = obj.transform.height || 0;
      const overlaps = !(ox + ow < abBounds.minX || ox > abBounds.maxX || oy + oh < abBounds.minY || oy > abBounds.maxY);
      if (!overlaps && obj.kind !== 'group') return;
    }

    const res = classifySingleObject(obj, doc);
    counts.totalObjects++;
    if (res.strategy === 'hybrid') counts.hybrid++;
    else if (res.strategy === 'localized-raster') counts.localizedRaster++;
    else counts.vectorEquivalent++;
    items.push(res);

    if (obj.kind === 'group' && Array.isArray(obj.childIds)) {
      obj.childIds.forEach((cid) => visitObj(doc.objects[cid]));
    }
  };

  const layerMap = getLayerMap(doc);
  const visitLayer = (layer) => {
    if (!layer || !layer.visible) return;
    (layer.objectIds || []).forEach((oid) => visitObj(doc.objects[oid]));
    (layer.childLayerIds || []).forEach((lid) => visitLayer(layerMap.get(lid)));
  };
  (doc.layers || []).filter((l) => !l.parentLayerId).forEach(visitLayer);

  const recommendedStrategy = counts.hybrid > 0
    ? 'hybrid'
    : (counts.localizedRaster > 0 ? 'localized-raster' : 'vector-equivalent');

  return {
    format: 'svg',
    recommendedStrategy,
    counts,
    items,
    incompatibleItems: items.filter((it) => it.strategy !== 'vector-equivalent'),
    fullDocumentRasterized: false,
  };
}

/**
 * Combined compatibility report for both SVG (vector/hybrid) and Android Vector Drawable.
 */
export function getExportCompatibilityReport(doc, artboard, options = {}) {
  const svgReport = analyzeDocumentForSvgExport(doc, artboard);
  const vdReport = analyzeDocumentForVectorDrawable(doc, artboard, options);
  return {
    svg: svgReport,
    vectorDrawable: vdReport,
  };
}
