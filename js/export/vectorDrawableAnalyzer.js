import { getLayerMap } from '../layers/layerEngine.js';

/**
 * Compatibility tiers matching Android VectorDrawable conversion capabilities:
 *  - direct: 1:1 native Android VectorDrawable mapping
 *  - convertible: preserved faithfully via geometric/structural conversion (e.g. shape->path, bake skew, fold group opacity)
 *  - lossy: exported with partial fidelity loss (e.g. stripped effects/blendMode, dashed->solid stroke, gradient on minSdk<24)
 *  - unsupported: cannot be represented in VectorDrawable (e.g. unconverted text, raster image, video)
 */

function collectSelectedClosure(doc, selectedIds) {
  if (!selectedIds || selectedIds.length === 0) return null;
  const set = new Set();
  const addTree = (id) => {
    if (!id || set.has(id)) return;
    set.add(id);
    const obj = doc.objects?.[id];
    if (obj?.kind === 'group' && Array.isArray(obj.childIds)) {
      obj.childIds.forEach(addTree);
    }
  };
  selectedIds.forEach(addTree);
  return set;
}

function getTextSample(obj) {
  if (!obj?.text) return '';
  if (Array.isArray(obj.text.runs) && obj.text.runs.length > 0) {
    return obj.text.runs.map((r) => r.text || '').join('').trim().slice(0, 36);
  }
  return String(obj.text.content || '').trim().slice(0, 36);
}

function getTextFontFamilies(obj) {
  const families = new Set();
  if (obj?.text?.fontFamily) families.add(obj.text.fontFamily);
  if (Array.isArray(obj?.text?.runs)) {
    obj.text.runs.forEach((r) => {
      if (r?.style?.fontFamily) families.add(r.style.fontFamily);
    });
  }
  return Array.from(families);
}

export function hasVectorOutlinesOnText(obj) {
  return Boolean(
    obj?.kind === 'text' &&
    ((Array.isArray(obj.outlineSubpaths) && obj.outlineSubpaths.length > 0) ||
      (Array.isArray(obj.outlinePaths) && obj.outlinePaths.length > 0))
  );
}

export function analyzeDocumentForVectorDrawable(doc, artboard, options = {}) {
  const minSdk = Number(options.minSdk) || 24;
  const excludeGuides = options.excludeGuides !== false;
  const onlySelected = Boolean(options.onlySelected);
  const selectedClosure = onlySelected ? collectSelectedClosure(doc, options.selectedIds) : null;
  const textPolicy = options.textPolicy || 'ignoreWithWarning'; // 'ignoreWithWarning' | 'block'
  const patternPolicy = options.patternPolicy || 'solidFallback'; // 'solidFallback' | 'ignore'

  const findings = [];
  const counts = {
    totalObjects: 0,
    direct: 0,
    convertible: 0,
    lossy: 0,
    unsupported: 0,
    exportedObjects: 0,
    ignoredObjects: 0,
    unconvertedTextCount: 0,
  };

  const addFinding = (f) => {
    findings.push({
      id: `f_${findings.length + 1}`,
      ...f,
    });
  };

  const inspectObject = (obj, inheritedClip = false) => {
    if (!obj || obj.visible === false || obj.exportable === false) return;
    if (selectedClosure && !selectedClosure.has(obj.id)) return;

    counts.totalObjects++;
    let highestTier = 'direct';
    const escalate = (tier) => {
      const rank = { direct: 0, convertible: 1, lossy: 2, unsupported: 3 };
      if (rank[tier] > rank[highestTier]) highestTier = tier;
    };

    const name = obj.name || obj.kind || obj.id;

    // 1. Object kind check
    if (obj.kind === 'image' || obj.kind === 'video') {
      escalate('unsupported');
      counts.ignoredObjects++;
      addFinding({
        objectId: obj.id,
        objectName: name,
        objectKind: obj.kind,
        tier: 'unsupported',
        code: `unsupported-${obj.kind}`,
        feature: obj.kind === 'image' ? 'Imagem Raster' : 'Vídeo',
        message: `"${name}" é um elemento ${obj.kind === 'image' ? 'raster (imagem)' : 'de vídeo'} e será ignorado; VectorDrawable suporta apenas vetores XML.`,
        suggestion: 'Remova o bitmap ou substitua por geometria vetorial antes de exportar.',
      });
      counts[highestTier]++;
      return;
    }

    if (obj.kind === 'text') {
      if (hasVectorOutlinesOnText(obj)) {
        escalate('convertible');
        counts.exportedObjects++;
        addFinding({
          objectId: obj.id,
          objectName: name,
          objectKind: 'text',
          tier: 'convertible',
          code: 'text-outlines-converted',
          feature: 'Texto em Contornos',
          message: `Texto "${getTextSample(obj) || name}" possui contornos vetoriais e será exportado como <path>.`,
          suggestion: null,
        });
      } else {
        escalate('unsupported');
        counts.ignoredObjects++;
        counts.unconvertedTextCount++;
        const fonts = getTextFontFamilies(obj);
        const sample = getTextSample(obj);
        addFinding({
          objectId: obj.id,
          objectName: name,
          objectKind: 'text',
          tier: 'unsupported',
          code: 'text-not-outlined',
          feature: 'Texto Editável',
          message: `Texto "${sample || name}" (${fonts.join(', ') || 'fonte'}) não está convertido em curvas e não pode ser representado como <path> sem glifos vetoriais.`,
          suggestion: 'Converta o texto em curvas/contornos no editor ou escolha ignorar textos na exportação.',
        });
        counts[highestTier]++;
        return;
      }
    }

    // 2. Transforms requiring baking
    const tr = obj.transform || {};
    if (Math.abs(Number(tr.skewX) || 0) > 1e-4 || Math.abs(Number(tr.skewY) || 0) > 1e-4) {
      escalate('convertible');
      addFinding({
        objectId: obj.id,
        objectName: name,
        objectKind: obj.kind,
        tier: 'convertible',
        code: 'skew-baked',
        feature: 'Inclinação (Skew)',
        message: `Inclinação em "${name}" será aplicada diretamente nas coordenadas do pathData (<group> não possui skew).`,
        suggestion: null,
      });
    } else if ((tr.flipX || tr.flipY) && (Math.abs((tr.pivotX ?? 0.5) - 0.5) > 1e-4 || Math.abs((tr.pivotY ?? 0.5) - 0.5) > 1e-4)) {
      escalate('convertible');
      addFinding({
        objectId: obj.id,
        objectName: name,
        objectKind: obj.kind,
        tier: 'convertible',
        code: 'flip-pivot-baked',
        feature: 'Espelhamento + Pivô',
        message: `Espelhamento com pivô customizado em "${name}" será aplicado na geometria para fidelidade exata.`,
        suggestion: null,
      });
    }

    // 3. Shapes & compound paths
    if (obj.kind === 'shape') {
      if (obj.shapeKind !== 'rect' && obj.shapeKind !== 'line') {
        escalate('convertible');
      }
    }
    if (obj.kind === 'path' && (obj.subpaths?.length > 1 || obj.fillRule === 'evenodd')) {
      if (minSdk < 24) {
        escalate('lossy');
        addFinding({
          objectId: obj.id,
          objectName: name,
          objectKind: obj.kind,
          tier: 'lossy',
          code: 'filltype-minsdk',
          feature: 'Regra evenOdd (API 24+)',
          message: `"${name}" usa android:fillType="${obj.fillRule === 'evenodd' || obj.subpaths?.length > 1 ? 'evenOdd' : 'nonZero'}", que requer Android API 24+.`,
          suggestion: 'Defina minSdk >= 24 para furos compostos com evenOdd.',
        });
      }
    }

    // 4. Opacity on groups
    if (obj.kind === 'group' && (obj.opacity ?? 1) < 0.999) {
      escalate('convertible');
      addFinding({
        objectId: obj.id,
        objectName: name,
        objectKind: 'group',
        tier: 'convertible',
        code: 'group-opacity-propagated',
        feature: 'Opacidade de Grupo',
        message: `Opacidade do grupo "${name}" (${Math.round((obj.opacity ?? 1) * 100)}%) será propagada para fillAlpha/strokeAlpha dos filhos (<group> não tem android:alpha).`,
        suggestion: null,
      });
    }

    // 5. Fill checks
    if (obj.kind !== 'group') {
      const fill = obj.fill;
      if (fill?.type === 'linear' || fill?.type === 'radial') {
        if (minSdk < 24) {
          escalate('lossy');
          addFinding({
            objectId: obj.id,
            objectName: name,
            objectKind: obj.kind,
            tier: 'lossy',
            code: 'gradient-minsdk-fallback',
            feature: `Gradiente ${fill.type === 'linear' ? 'Linear' : 'Radial'}`,
            message: `Gradiente em "${name}" será reduzido a cor sólida pois minSdk=${minSdk} é menor que API 24.`,
            suggestion: 'Altere o alvo para Android API 24+ para usar <aapt:attr><gradient>.',
          });
        }
      } else if (fill?.type === 'pattern') {
        escalate(patternPolicy === 'ignore' ? 'unsupported' : 'lossy');
        addFinding({
          objectId: obj.id,
          objectName: name,
          objectKind: obj.kind,
          tier: patternPolicy === 'ignore' ? 'unsupported' : 'lossy',
          code: patternPolicy === 'ignore' ? 'pattern-ignored' : 'pattern-solid-fallback',
          feature: 'Padrão Vetorial (Pattern)',
          message: `VectorDrawable não suporta <pattern>; "${name}" ${patternPolicy === 'ignore' ? 'terá o preenchimento omitido' : 'usará cor sólida equivalente'}.`,
          suggestion: 'Expanda o padrão em objetos vetoriais no documento caso precise da textura exata.',
        });
      }

      // 6. Stroke dash check
      if ((obj.stroke?.width || 0) > 0 && obj.stroke?.dashStyle && obj.stroke.dashStyle !== 'solid') {
        escalate('lossy');
        addFinding({
          objectId: obj.id,
          objectName: name,
          objectKind: obj.kind,
          tier: 'lossy',
          code: 'stroke-dash-unsupported',
          feature: 'Traço Tracejado',
          message: `Tracejado (${obj.stroke.dashStyle}) em "${name}" será exportado como linha contínua (VectorDrawable não suporta stroke-dasharray).`,
          suggestion: 'Converta o traço em contorno expandido antes de exportar se o tracejado for essencial.',
        });
      }
    }

    // 7. Blend modes
    if (obj.blendMode && obj.blendMode !== 'normal') {
      escalate('lossy');
      addFinding({
        objectId: obj.id,
        objectName: name,
        objectKind: obj.kind,
        tier: 'lossy',
        code: 'blend-mode-unsupported',
        feature: `Mesclagem (${obj.blendMode})`,
        message: `Modo de mesclagem "${obj.blendMode}" em "${name}" não tem equivalente em VectorDrawable e será exportado como normal.`,
        suggestion: null,
      });
    }

    // 8. Effects / filters
    const activeEffects = (obj.effects || []).filter((e) => e && e.visible);
    if (activeEffects.length > 0) {
      escalate('lossy');
      addFinding({
        objectId: obj.id,
        objectName: name,
        objectKind: obj.kind,
        tier: 'lossy',
        code: 'effects-unsupported',
        feature: `Efeitos (${activeEffects.map((e) => e.type).join(', ')})`,
        message: `Filtros/sombras de "${name}" serão ignorados: Android VectorDrawable não suporta filtros SVG (<filter>, blur, drop-shadow).`,
        suggestion: 'Remova sombras ou modele sombras como caminhos vetoriais semitransparentes.',
      });
    }

    // 9. Masks
    if (obj.kind === 'group' && obj.hasOpacityMask) {
      escalate('lossy');
      addFinding({
        objectId: obj.id,
        objectName: name,
        objectKind: 'group',
        tier: 'lossy',
        code: 'opacity-mask-unsupported',
        feature: 'Máscara de Opacidade',
        message: `Máscara de opacidade (luminance/alpha) em "${name}" não existe no VectorDrawable; será convertida em recorte binário <clip-path> ou ignorada.`,
        suggestion: 'Substitua por máscara de recorte vetorial simples (<clip-path>).',
      });
    } else if (obj.kind === 'group' && obj.hasClipMask && !inheritedClip) {
      escalate('direct');
    }

    // 10. Symbols & SmartObjects
    if (obj.kind === 'symbolInstance' || obj.kind === 'smartObject') {
      escalate('convertible');
      counts.exportedObjects++;
      if (obj.kind === 'symbolInstance') {
        const sym = doc.symbols?.[obj.symbolId];
        if (sym) {
          (sym.rootIds || []).map((rid) => sym.objects?.[rid]).filter(Boolean).forEach((o) => inspectObject(o));
        }
      } else {
        (obj.rootIds || []).map((rid) => obj.embeddedObjects?.[rid]).filter(Boolean).forEach((o) => inspectObject(o));
      }
      counts[highestTier]++;
      return;
    }

    if (obj.kind !== 'group' && obj.kind !== 'text') {
      counts.exportedObjects++;
    } else if (obj.kind === 'group') {
      counts.exportedObjects++;
      const children = (obj.childIds || []).map((cid) => doc.objects?.[cid]).filter(Boolean);
      children.forEach((child, idx) => inspectObject(child, Boolean(obj.hasClipMask && idx === 0)));
    }

    counts[highestTier]++;
  };

  const layerMap = getLayerMap(doc);
  const inspectLayer = (layer) => {
    if (!layer || !layer.visible || layer.exportable === false) return;
    if (layer.layerRole === 'guide' && excludeGuides) return;
    if (layer.layerRole === 'template') return;
    if (layer.blendMode && layer.blendMode !== 'normal') {
      addFinding({
        objectId: layer.id,
        objectName: layer.name,
        objectKind: 'layer',
        tier: 'lossy',
        code: 'layer-blend-unsupported',
        feature: `Mesclagem da Camada (${layer.blendMode})`,
        message: `Modo de mesclagem "${layer.blendMode}" da camada "${layer.name}" será exportado como normal.`,
        suggestion: null,
      });
    }
    (layer.objectIds || [])
      .map((oid) => doc.objects?.[oid])
      .filter((o) => o && o.parentId === null)
      .forEach((o) => inspectObject(o));
    (layer.childLayerIds || [])
      .map((cid) => layerMap.get(cid))
      .filter(Boolean)
      .forEach(inspectLayer);
  };

  (doc.layers || [])
    .filter((l) => !l.parentLayerId && (l.scope === 'global' || l.artboardId === artboard.id))
    .forEach(inspectLayer);

  const compatibleWeight = counts.direct + counts.convertible + counts.lossy * 0.5;
  const compatibilityPercent = counts.totalObjects > 0
    ? Math.round((compatibleWeight / counts.totalObjects) * 100)
    : 100;

  const hasUnconvertedText = counts.unconvertedTextCount > 0;
  const hasBlockers = textPolicy === 'block' && hasUnconvertedText;
  const isPartialExport = counts.lossy > 0 || counts.unsupported > 0;
  const isCompleteExport = !isPartialExport && counts.totalObjects >= 0;

  return {
    counts,
    findings,
    compatibilityPercent,
    hasUnconvertedText,
    hasBlockers,
    isCompleteExport,
    isPartialExport,
  };
}
