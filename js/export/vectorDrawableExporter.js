import { getLayerMap } from '../layers/layerEngine.js';
import { getSubpaths } from '../geometry/pathParser.js';
import { analyzeDocumentForVectorDrawable, hasVectorOutlinesOnText } from './vectorDrawableAnalyzer.js';
import {
  buildObjectAffineMatrix,
  buildObjectPathGeometry,
  computeObjectsWorldBounds,
  extractAndroidGroupTransform,
  extractObjectSubpaths,
  formatNum,
  isIdentityMatrix,
  matIdentity,
  matMultiply,
  matScale,
  matTranslate,
  serializeAndroidPathData,
  subpathsToAndroidCommands,
  transformSubpaths,
} from './vectorDrawableGeometry.js';
import {
  convertFillToAndroid,
  convertStrokeToAndroid,
  mapFillRuleToAndroid,
  parseCssColorRgba,
  sanitizeAndroidResourceName,
  toAndroidColor,
} from './vectorDrawableStyles.js';
import { parseXmlToAst, validateAndroidVectorDrawableXml } from './vectorDrawableValidator.js';

function escapeXmlAttr(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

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

function computeSubpathsBounds(subpaths) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const sp of subpaths || []) {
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
  return { minX, minY, maxX, maxY };
}

function makePathNode({
  name,
  pathData,
  fillResult,
  strokeResult,
  fillRule,
  minSdk,
  precision,
  stripRedundant,
  includeNames,
}) {
  const attrs = {};
  if (includeNames && name) attrs['android:name'] = name;
  attrs['android:pathData'] = pathData;

  const children = [];

  if (fillResult && fillResult.kind === 'solid') {
    attrs['android:fillColor'] = fillResult.fillColor;
    if (!stripRedundant || fillResult.fillAlpha < 0.999) {
      attrs['android:fillAlpha'] = formatNum(fillResult.fillAlpha, 3);
    }
    if (fillRule === 'evenOdd' && (!stripRedundant || minSdk >= 24)) {
      attrs['android:fillType'] = 'evenOdd';
    } else if (!stripRedundant && fillRule) {
      attrs['android:fillType'] = fillRule;
    }
  } else if (fillResult && fillResult.kind === 'gradient') {
    const g = fillResult.gradient;
    const gradAttrs = { 'android:type': g.type };
    if (g.type === 'linear') {
      gradAttrs['android:startX'] = formatNum(g.startX, precision);
      gradAttrs['android:startY'] = formatNum(g.startY, precision);
      gradAttrs['android:endX'] = formatNum(g.endX, precision);
      gradAttrs['android:endY'] = formatNum(g.endY, precision);
    } else {
      gradAttrs['android:centerX'] = formatNum(g.centerX, precision);
      gradAttrs['android:centerY'] = formatNum(g.centerY, precision);
      gradAttrs['android:gradientRadius'] = formatNum(g.gradientRadius, precision);
    }
    const items = g.stops.map((s) => ({
      tag: 'item',
      attrs: {
        'android:color': s.color,
        'android:offset': formatNum(s.offset, 3),
      },
      children: [],
    }));
    children.push({
      tag: 'aapt:attr',
      attrs: { name: 'android:fillColor' },
      children: [{ tag: 'gradient', attrs: gradAttrs, children: items }],
    });
    if (fillRule === 'evenOdd' && (!stripRedundant || minSdk >= 24)) {
      attrs['android:fillType'] = 'evenOdd';
    }
  }

  if (strokeResult && strokeResult.enabled) {
    attrs['android:strokeColor'] = strokeResult.strokeColor;
    attrs['android:strokeWidth'] = formatNum(strokeResult.strokeWidth, precision);
    if (!stripRedundant || strokeResult.strokeAlpha < 0.999) {
      attrs['android:strokeAlpha'] = formatNum(strokeResult.strokeAlpha, 3);
    }
    if (!stripRedundant || strokeResult.strokeLineCap !== 'butt') {
      attrs['android:strokeLineCap'] = strokeResult.strokeLineCap;
    }
    if (!stripRedundant || strokeResult.strokeLineJoin !== 'miter') {
      attrs['android:strokeLineJoin'] = strokeResult.strokeLineJoin;
    }
    if (!stripRedundant || Math.abs(strokeResult.strokeMiterLimit - 4) > 0.01) {
      attrs['android:strokeMiterLimit'] = formatNum(strokeResult.strokeMiterLimit, precision);
    }
  }

  return { tag: 'path', attrs, children };
}

function buildGroupAttrs(gt, name, precision, stripRedundant, includeNames) {
  const attrs = {};
  if (includeNames && name) attrs['android:name'] = name;
  if (!stripRedundant || Math.abs(gt.rotation) > 1e-4) {
    attrs['android:rotation'] = formatNum(gt.rotation, precision);
  }
  const hasRotOrScale = Math.abs(gt.rotation) > 1e-4 || Math.abs(gt.scaleX - 1) > 1e-4 || Math.abs(gt.scaleY - 1) > 1e-4;
  if (!stripRedundant || (hasRotOrScale && Math.abs(gt.pivotX) > 1e-4)) {
    attrs['android:pivotX'] = formatNum(gt.pivotX, precision);
  }
  if (!stripRedundant || (hasRotOrScale && Math.abs(gt.pivotY) > 1e-4)) {
    attrs['android:pivotY'] = formatNum(gt.pivotY, precision);
  }
  if (!stripRedundant || Math.abs(gt.scaleX - 1) > 1e-4) {
    attrs['android:scaleX'] = formatNum(gt.scaleX, 4);
  }
  if (!stripRedundant || Math.abs(gt.scaleY - 1) > 1e-4) {
    attrs['android:scaleY'] = formatNum(gt.scaleY, 4);
  }
  if (!stripRedundant || Math.abs(gt.translateX) > 1e-4) {
    attrs['android:translateX'] = formatNum(gt.translateX, precision);
  }
  if (!stripRedundant || Math.abs(gt.translateY) > 1e-4) {
    attrs['android:translateY'] = formatNum(gt.translateY, precision);
  }
  return attrs;
}

function optimizeAst(node, options) {
  if (!node || !node.children) return node;
  node.children = node.children.map((ch) => optimizeAst(ch, options)).filter(Boolean);

  if (options.removeEmptyGroups !== false) {
    node.children = node.children.filter((ch) => {
      if (ch.tag !== 'group') return true;
      return ch.children.some((gc) => gc.tag === 'path' || gc.tag === 'group');
    });
  }

  // Collapse identity groups (no transform attributes other than android:name)
  if (options.consolidateTransforms !== false) {
    const collapsed = [];
    for (const ch of node.children) {
      if (ch.tag === 'group') {
        const tfKeys = Object.keys(ch.attrs).filter((k) => k !== 'android:name');
        const hasClip = ch.children.some((gc) => gc.tag === 'clip-path');
        if (tfKeys.length === 0 && !hasClip) {
          collapsed.push(...ch.children);
          continue;
        }
      }
      collapsed.push(ch);
    }
    node.children = collapsed;
  }

  return node;
}

function serializeAstToXml(node, indentLevel = 0) {
  const indent = '    '.repeat(indentLevel);
  const attrPairs = Object.entries(node.attrs || {}).map(([k, v]) => `${k}="${escapeXmlAttr(v)}"`);

  if (!node.children || node.children.length === 0) {
    if (attrPairs.length <= 2) {
      return `${indent}<${node.tag}${attrPairs.length ? ' ' + attrPairs.join(' ') : ''}/>`;
    }
    const attrLines = attrPairs.map((p) => `${indent}    ${p}`).join('\n');
    return `${indent}<${node.tag}\n${attrLines}/>`;
  }

  const openHeader = attrPairs.length <= 2
    ? `${indent}<${node.tag}${attrPairs.length ? ' ' + attrPairs.join(' ') : ''}>`
    : `${indent}<${node.tag}\n${attrPairs.map((p) => `${indent}    ${p}`).join('\n')}>`;
  const inner = node.children.map((ch) => serializeAstToXml(ch, indentLevel + 1)).join('\n');
  return `${openHeader}\n${inner}\n${indent}</${node.tag}>`;
}

function astHasTag(node, targetTag) {
  if (!node) return false;
  if (node.tag === targetTag) return true;
  return (node.children || []).some((ch) => astHasTag(ch, targetTag));
}

/**
 * Exports an IllustraApp artboard (or selection) into genuine Android Vector Drawable XML.
 */
export function exportArtboardToVectorDrawable(doc, artboard, options = {}) {
  const precision = Math.min(4, Math.max(0, Number(options.precision ?? 2)));
  const minSdk = Number(options.minSdk) || 24;
  const excludeGuides = options.excludeGuides !== false;
  const onlySelected = Boolean(options.onlySelected);
  const selectedClosure = onlySelected ? collectSelectedClosure(doc, options.selectedIds) : null;
  const stripRedundant = options.stripRedundantAttrs !== false;
  const simplifyPaths = options.simplifyPaths !== false;
  const useSmoothCubic = Boolean(options.useSmoothCubic);
  const includeNames = options.preserveNames !== false;
  const consolidateTransforms = options.consolidateTransforms !== false;
  const removeEmptyGroups = options.removeEmptyGroups !== false;
  const textPolicy = options.textPolicy || 'ignoreWithWarning';
  const patternPolicy = options.patternPolicy || 'solidFallback';

  const resourceName = sanitizeAndroidResourceName(
    options.resourceName || (artboard?.name && artboard.name !== 'Prancheta 1' ? `${doc.name}_${artboard.name}` : doc.name) || 'ic_vector'
  );

  // Step 1: Analyze document compatibility first
  const report = analyzeDocumentForVectorDrawable(doc, artboard, {
    minSdk,
    excludeGuides,
    onlySelected,
    selectedIds: options.selectedIds,
    textPolicy,
    patternPolicy,
  });

  if (report.hasBlockers) {
    return {
      blocked: true,
      resourceName,
      xml: '',
      report,
      validation: { valid: false, errors: ['Exportação cancelada: há texto não convertido em curvas no documento.'], warnings: [], stats: {} },
    };
  }

  // Step 2: Determine viewport & dp dimensions
  let originX = artboard.x;
  let originY = artboard.y;
  let sourceW = Math.max(1, Number(artboard.width) || 100);
  let sourceH = Math.max(1, Number(artboard.height) || 100);

  if (options.fitToContent || (onlySelected && options.fitToContent !== false)) {
    const collectRootObjs = () => {
      if (selectedClosure) {
        return Array.from(selectedClosure).map((id) => doc.objects?.[id]).filter((o) => o && (o.parentId === null || !selectedClosure.has(o.parentId)));
      }
      const list = [];
      const lm = getLayerMap(doc);
      const visitL = (l) => {
        if (!l || !l.visible || l.exportable === false) return;
        if (l.layerRole === 'guide' && excludeGuides) return;
        if (l.layerRole === 'template') return;
        (l.objectIds || []).map((id) => doc.objects?.[id]).filter((o) => o && o.parentId === null).forEach((o) => list.push(o));
        (l.childLayerIds || []).map((cid) => lm.get(cid)).filter(Boolean).forEach(visitL);
      };
      (doc.layers || []).filter((l) => !l.parentLayerId && (l.scope === 'global' || l.artboardId === artboard.id)).forEach(visitL);
      return list;
    };
    const bounds = computeObjectsWorldBounds(doc, collectRootObjs());
    if (bounds) {
      const pad = Math.max(0, Number(options.padding) || 0);
      originX = bounds.x - pad;
      originY = bounds.y - pad;
      sourceW = Math.max(1, bounds.width + pad * 2);
      sourceH = Math.max(1, bounds.height + pad * 2);
    }
  }

  const targetViewportW = Math.max(1, Number(options.viewportWidth) || sourceW);
  const targetViewportH = Math.max(1, Number(options.viewportHeight) || sourceH);
  const scaleDp = Math.max(0.1, Number(options.scale) || 1);
  const outputWidthDp = Math.max(1, Number(options.outputWidthDp) || Math.round(targetViewportW * scaleDp));
  const outputHeightDp = Math.max(1, Number(options.outputHeightDp) || Math.round(targetViewportH * scaleDp));

  const runtimeWarnings = [];

  const convertClipMaskSubpathsToString = (maskObj, maskOffsetX, maskOffsetY, bakedMatrix = null) => {
    if (!maskObj || maskObj.visible === false) return '';
    const collectMaskSubpaths = (node, offX, offY, parentM, out) => {
      if (!node || node.visible === false) return;
      const ownM = buildObjectAffineMatrix(node, offX, offY);
      const totalM = parentM ? matMultiply(parentM, ownM) : ownM;
      if (node.kind === 'shape' || node.kind === 'path') {
        out.push(...transformSubpaths(extractObjectSubpaths(node), totalM));
      } else if (node.kind === 'group') {
        const startIdx = 0;
        const cids = (node.hasClipMask || node.hasOpacityMask) && node.childIds?.length > 1
          ? [node.childIds[0]]
          : (node.childIds || []);
        for (let i = startIdx; i < cids.length; i++) {
          const ch = doc.objects?.[cids[i]];
          if (ch) collectMaskSubpaths(ch, node.transform?.x || 0, node.transform?.y || 0, totalM, out);
        }
      }
    };
    const subpaths = [];
    collectMaskSubpaths(maskObj, maskOffsetX, maskOffsetY, bakedMatrix, subpaths);
    if (subpaths.length === 0) return '';
    const cmds = subpathsToAndroidCommands(subpaths, { precision, simplifyPaths, useSmoothCubic });
    return serializeAndroidPathData(cmds, precision);
  };

  const convertObjectToNodes = (obj, offsetX, offsetY, inheritedAlpha = 1, parentBakedMatrix = null) => {
    if (!obj || obj.visible === false || obj.exportable === false) return [];
    if (selectedClosure && !selectedClosure.has(obj.id)) return [];

    // 1. Unsupported leaf objects
    if (obj.kind === 'image' || obj.kind === 'video') {
      return [];
    }

    // 2. Text
    if (obj.kind === 'text') {
      if (!hasVectorOutlinesOnText(obj)) return [];
      const outlineSubpaths = Array.isArray(obj.outlineSubpaths)
        ? obj.outlineSubpaths
        : (obj.outlinePaths || []).map((d, idx) => ({ id: `to_${idx}`, closed: true, anchors: [] }));

      let subpaths = outlineSubpaths;
      if ((!subpaths.length || !subpaths[0]?.anchors?.length) && Array.isArray(obj.outlinePaths)) {
        // Fallback when outlinePaths contains raw pathData strings
        const ownM = buildObjectAffineMatrix(obj, offsetX, offsetY);
        const totalM = parentBakedMatrix ? matMultiply(parentBakedMatrix, ownM) : ownM;
        const rawD = obj.outlinePaths.join(' ');
        const fillRes = convertFillToAndroid(
          obj.fill || { type: 'solid', color: obj.text?.color || '#000000', opacity: 1 },
          doc,
          obj,
          { inheritedAlpha, minSdk, precision, patternPolicy }
        );
        const strokeRes = convertStrokeToAndroid(obj.stroke, doc, obj, { inheritedAlpha, precision });
        const pathNode = makePathNode({
          name: sanitizeAndroidResourceName(obj.name || obj.id, 'text_outline'),
          pathData: rawD,
          fillResult: fillRes,
          strokeResult: strokeRes,
          fillRule: 'nonZero',
          minSdk,
          precision,
          stripRedundant,
          includeNames,
        });
        if (!isIdentityMatrix(totalM)) {
          const gt = extractAndroidGroupTransform(obj, offsetX, offsetY);
          if (gt && !parentBakedMatrix) {
            return [{
              tag: 'group',
              attrs: buildGroupAttrs(gt, sanitizeAndroidResourceName(obj.name || obj.id, 'text_grp'), precision, stripRedundant, includeNames),
              children: [pathNode],
            }];
          }
        }
        return [pathNode];
      }

      const ownM = buildObjectAffineMatrix(obj, offsetX, offsetY);
      const totalM = parentBakedMatrix ? matMultiply(parentBakedMatrix, ownM) : ownM;
      const transformed = transformSubpaths(subpaths, totalM);
      const cmds = subpathsToAndroidCommands(transformed, { precision, simplifyPaths, useSmoothCubic });
      const pathData = serializeAndroidPathData(cmds, precision);
      if (!pathData) return [];

      const fillRes = convertFillToAndroid(
        obj.fill || { type: 'solid', color: obj.text?.color || '#000000', opacity: 1 },
        doc,
        obj,
        { inheritedAlpha, minSdk, precision, patternPolicy, localBounds: computeSubpathsBounds(subpaths), gradientMatrix: totalM }
      );
      const strokeRes = convertStrokeToAndroid(obj.stroke, doc, obj, { inheritedAlpha, precision });
      return [
        makePathNode({
          name: sanitizeAndroidResourceName(obj.name || obj.id, 'text_outline'),
          pathData,
          fillResult: fillRes,
          strokeResult: strokeRes,
          fillRule: mapFillRuleToAndroid(obj.fillRule, transformed.length),
          minSdk,
          precision,
          stripRedundant,
          includeNames,
        }),
      ];
    }

    // 3. Groups
    if (obj.kind === 'group') {
      const nextAlpha = inheritedAlpha * (obj.opacity ?? 1);
      const children = (obj.childIds || []).map((cid) => doc.objects?.[cid]).filter(Boolean);
      if (children.length === 0) return [];

      const gt = parentBakedMatrix ? null : extractAndroidGroupTransform(obj, offsetX, offsetY);
      const groupLocalOriginX = obj.transform?.x || 0;
      const groupLocalOriginY = obj.transform?.y || 0;

      if (gt) {
        const groupNodes = [];
        let startIdx = 0;
        if ((obj.hasClipMask || obj.hasOpacityMask) && children.length > 1) {
          const clipD = convertClipMaskSubpathsToString(children[0], groupLocalOriginX, groupLocalOriginY, null);
          if (clipD) {
            groupNodes.push({
              tag: 'clip-path',
              attrs: {
                ...(includeNames ? { 'android:name': sanitizeAndroidResourceName(`clip_${obj.name || obj.id}`, 'clip_mask') } : {}),
                'android:pathData': clipD,
              },
              children: [],
            });
            startIdx = 1;
          }
        }
        for (let i = startIdx; i < children.length; i++) {
          groupNodes.push(...convertObjectToNodes(children[i], groupLocalOriginX, groupLocalOriginY, nextAlpha, null));
        }
        if (groupNodes.length === 0) return [];
        return [
          {
            tag: 'group',
            attrs: buildGroupAttrs(gt, sanitizeAndroidResourceName(obj.name || obj.id, 'group'), precision, stripRedundant, includeNames),
            children: groupNodes,
          },
        ];
      }

      // Group has skew / flip+pivot / baked parent -> fold transform into matrix for descendants
      const m = matMultiply(parentBakedMatrix || matIdentity(), buildObjectAffineMatrix(obj, offsetX, offsetY));
      const bakedNodes = [];
      let startIdx = 0;
      if ((obj.hasClipMask || obj.hasOpacityMask) && children.length > 1) {
        const clipD = convertClipMaskSubpathsToString(children[0], groupLocalOriginX, groupLocalOriginY, m);
        if (clipD) {
          bakedNodes.push({
            tag: 'clip-path',
            attrs: {
              ...(includeNames ? { 'android:name': sanitizeAndroidResourceName(`clip_${obj.name || obj.id}`, 'clip_mask') } : {}),
              'android:pathData': clipD,
            },
            children: [],
          });
          startIdx = 1;
        }
      }
      for (let i = startIdx; i < children.length; i++) {
        bakedNodes.push(...convertObjectToNodes(children[i], groupLocalOriginX, groupLocalOriginY, nextAlpha, m));
      }
      if (bakedNodes.some((n) => n.tag === 'clip-path')) {
        return [{
          tag: 'group',
          attrs: includeNames ? { 'android:name': sanitizeAndroidResourceName(obj.name || obj.id, 'clip_group') } : {},
          children: bakedNodes,
        }];
      }
      return bakedNodes;
    }

    // 4. Symbol instances & smart objects
    if (obj.kind === 'symbolInstance') {
      const sym = doc.symbols?.[obj.symbolId];
      if (!sym) return [];
      const sx = (obj.transform?.width || sym.width || 1) / Math.max(1, sym.width || 1);
      const sy = (obj.transform?.height || sym.height || 1) / Math.max(1, sym.height || 1);
      const nextAlpha = inheritedAlpha * (obj.opacity ?? 1);
      const gt = parentBakedMatrix ? null : extractAndroidGroupTransform(obj, offsetX, offsetY);

      if (gt) {
        const symGt = {
          ...gt,
          scaleX: gt.scaleX * sx,
          scaleY: gt.scaleY * sy,
        };
        const symChildren = (sym.rootIds || [])
          .map((rid) => sym.objects?.[rid])
          .filter(Boolean)
          .flatMap((o) => convertObjectToNodes(o, 0, 0, nextAlpha, null));
        if (symChildren.length === 0) return [];
        return [{
          tag: 'group',
          attrs: buildGroupAttrs(symGt, sanitizeAndroidResourceName(obj.name || obj.id, 'symbol'), precision, stripRedundant, includeNames),
          children: symChildren,
        }];
      }
      const m = matMultiply(
        matMultiply(parentBakedMatrix || matIdentity(), buildObjectAffineMatrix(obj, offsetX, offsetY)),
        matScale(sx, sy)
      );
      return (sym.rootIds || [])
        .map((rid) => sym.objects?.[rid])
        .filter(Boolean)
        .flatMap((o) => convertObjectToNodes(o, 0, 0, nextAlpha, m));
    }

    if (obj.kind === 'smartObject') {
      const nextAlpha = inheritedAlpha * (obj.opacity ?? 1);
      const gt = parentBakedMatrix ? null : extractAndroidGroupTransform(obj, offsetX, offsetY);
      if (gt) {
        const inner = (obj.rootIds || [])
          .map((rid) => obj.embeddedObjects?.[rid])
          .filter(Boolean)
          .flatMap((o) => convertObjectToNodes(o, 0, 0, nextAlpha, null));
        if (inner.length === 0) return [];
        return [{
          tag: 'group',
          attrs: buildGroupAttrs(gt, sanitizeAndroidResourceName(obj.name || obj.id, 'smart_object'), precision, stripRedundant, includeNames),
          children: inner,
        }];
      }
      const m = matMultiply(parentBakedMatrix || matIdentity(), buildObjectAffineMatrix(obj, offsetX, offsetY));
      return (obj.rootIds || [])
        .map((rid) => obj.embeddedObjects?.[rid])
        .filter(Boolean)
        .flatMap((o) => convertObjectToNodes(o, 0, 0, nextAlpha, m));
    }

    // 5. Leaf vector objects: shape | path
    if (obj.kind === 'shape' || obj.kind === 'path') {
      const rawSubpaths = extractObjectSubpaths(obj);
      const localBounds = computeSubpathsBounds(rawSubpaths);
      const gt = parentBakedMatrix ? null : extractAndroidGroupTransform(obj, offsetX, offsetY);

      const canKeepGroup = Boolean(
        gt &&
        !options.bakeLeafTransforms &&
        (Math.abs(gt.rotation) > 1e-4 || gt.scaleX !== 1 || gt.scaleY !== 1)
      );

      let pathGeo;
      let gradMatrix = null;

      if (canKeepGroup) {
        // Keep path in local coordinates and wrap in <group> with rotation/flip/translate
        pathGeo = buildObjectPathGeometry(obj, null, { precision, simplifyPaths, useSmoothCubic });
        gradMatrix = null;
      } else {
        // Bake transform matrix cleanly into pathData (no unnecessary wrapper <group>!)
        const ownM = buildObjectAffineMatrix(obj, offsetX, offsetY);
        const totalM = parentBakedMatrix ? matMultiply(parentBakedMatrix, ownM) : ownM;
        pathGeo = buildObjectPathGeometry(obj, totalM, { precision, simplifyPaths, useSmoothCubic });
        gradMatrix = totalM;
      }

      if (!pathGeo.pathData) return [];

      const fillRes = convertFillToAndroid(obj.fill, doc, obj, {
        inheritedAlpha,
        minSdk,
        precision,
        patternPolicy,
        localBounds,
        gradientMatrix: gradMatrix,
      });
      runtimeWarnings.push(...(fillRes.warnings || []));

      // Average scale factor when parentBakedMatrix scaled a stroke uniformly/non-uniformly
      let strokeScale = 1;
      if (gradMatrix) {
        const sxLen = Math.hypot(gradMatrix[0], gradMatrix[1]);
        const syLen = Math.hypot(gradMatrix[2], gradMatrix[3]);
        const avg = (sxLen + syLen) / 2;
        if (Math.abs(avg - 1) > 1e-3 && Number.isFinite(avg) && avg > 0) {
          strokeScale = avg;
        }
      }

      const strokeRes = convertStrokeToAndroid(obj.stroke, doc, obj, {
        inheritedAlpha,
        precision,
        strokeScale,
      });
      runtimeWarnings.push(...(strokeRes.warnings || []));

      const fillRule = obj.kind === 'path'
        ? mapFillRuleToAndroid(obj.fillRule, getSubpaths(obj).length)
        : 'nonZero';

      const pathNode = makePathNode({
        name: sanitizeAndroidResourceName(obj.name || obj.id, 'path'),
        pathData: pathGeo.pathData,
        fillResult: fillRes,
        strokeResult: strokeRes,
        fillRule,
        minSdk,
        precision,
        stripRedundant,
        includeNames,
      });

      if (canKeepGroup) {
        return [
          {
            tag: 'group',
            attrs: buildGroupAttrs(gt, sanitizeAndroidResourceName(`${obj.name || obj.id}_group`, 'group'), precision, stripRedundant, includeNames),
            children: [pathNode],
          },
        ];
      }

      return [pathNode];
    }

    return [];
  };

  // Step 3: Walk artboard layers
  const layerMap = getLayerMap(doc);
  const rootChildren = [];

  if (!options.transparent) {
    const bgColorRaw = options.customBackground ?? artboard.background ?? '#FFFFFF';
    const bgConv = toAndroidColor(bgColorRaw, 1, { separateAlpha: true });
    if (bgConv.alpha > 0.001) {
      rootChildren.push({
        tag: 'path',
        attrs: {
          ...(includeNames ? { 'android:name': 'artboard_background' } : {}),
          'android:pathData': `M0,0 H${formatNum(targetViewportW, precision)} V${formatNum(targetViewportH, precision)} H0 Z`,
          'android:fillColor': bgConv.hex6,
          ...(bgConv.alpha < 0.999 ? { 'android:fillAlpha': formatNum(bgConv.alpha, 3) } : {}),
        },
        children: [],
      });
    }
  }

  // Viewport scale/aspect matrix when targetViewport differs from sourceW/sourceH
  let viewportContentMatrix = null;
  if (Math.abs(targetViewportW - sourceW) > 1e-3 || Math.abs(targetViewportH - sourceH) > 1e-3) {
    if (options.preserveAspectRatio !== false) {
      const s = Math.min(targetViewportW / sourceW, targetViewportH / sourceH);
      const dx = (targetViewportW - sourceW * s) / 2;
      const dy = (targetViewportH - sourceH * s) / 2;
      viewportContentMatrix = matMultiply(matTranslate(dx, dy), matScale(s, s));
    } else {
      viewportContentMatrix = matScale(targetViewportW / sourceW, targetViewportH / sourceH);
    }
  }

  const convertLayer = (layer, parentLayerAlpha = 1) => {
    if (!layer || !layer.visible || layer.exportable === false) return [];
    if (layer.layerRole === 'guide' && excludeGuides) return [];
    if (layer.layerRole === 'template') return [];

    const layerAlpha = parentLayerAlpha * (layer.opacity ?? 1);
    const layerNodes = [];

    (layer.objectIds || [])
      .map((oid) => doc.objects?.[oid])
      .filter((o) => o && o.parentId === null)
      .forEach((o) => {
        layerNodes.push(...convertObjectToNodes(o, originX, originY, layerAlpha, viewportContentMatrix));
      });

    (layer.childLayerIds || [])
      .map((cid) => layerMap.get(cid))
      .filter(Boolean)
      .forEach((sub) => {
        layerNodes.push(...convertLayer(sub, layerAlpha));
      });

    if (layerNodes.length === 0) return [];
    if (includeNames && !consolidateTransforms) {
      return [{
        tag: 'group',
        attrs: { 'android:name': sanitizeAndroidResourceName(layer.name || layer.id, 'layer') },
        children: layerNodes,
      }];
    }
    return layerNodes;
  };

  (doc.layers || [])
    .filter((l) => !l.parentLayerId && (l.scope === 'global' || l.artboardId === artboard.id))
    .forEach((layer) => {
      rootChildren.push(...convertLayer(layer, 1));
    });

  // Step 4: Build & optimize AST
  const rootAst = {
    tag: 'vector',
    attrs: {
      'xmlns:android': 'http://schemas.android.com/apk/res/android',
      'android:width': `${formatNum(outputWidthDp, precision)}dp`,
      'android:height': `${formatNum(outputHeightDp, precision)}dp`,
      'android:viewportWidth': formatNum(targetViewportW, precision),
      'android:viewportHeight': formatNum(targetViewportH, precision),
    },
    children: rootChildren,
  };

  optimizeAst(rootAst, { removeEmptyGroups, consolidateTransforms });

  if (astHasTag(rootAst, 'aapt:attr') || astHasTag(rootAst, 'gradient')) {
    rootAst.attrs = {
      'xmlns:android': 'http://schemas.android.com/apk/res/android',
      'xmlns:aapt': 'http://schemas.android.com/aapt',
      ...Object.fromEntries(Object.entries(rootAst.attrs).filter(([k]) => k !== 'xmlns:android')),
    };
  }

  const xml = `<?xml version="1.0" encoding="utf-8"?>\n${serializeAstToXml(rootAst, 0)}\n`;

  // Step 5: Strict validation on output XML
  const validation = validateAndroidVectorDrawableXml(xml, { minSdk });

  return {
    blocked: false,
    resourceName,
    xml,
    ast: rootAst,
    report,
    runtimeWarnings,
    validation,
    viewport: { width: targetViewportW, height: targetViewportH },
    outputDp: { width: outputWidthDp, height: outputHeightDp },
  };
}

/**
 * Converts Android color (#RGB, #ARGB, #RRGGBB, #AARRGGBB) to CSS rgba() + hex6/opacity.
 */
function androidColorToCss(colorStr, extraAlpha = 1) {
  if (!colorStr || typeof colorStr !== 'string') return { hex: 'none', opacity: 0, css: 'none' };
  const raw = colorStr.trim();
  if (!raw.startsWith('#')) {
    const p = parseCssColorRgba(raw, extraAlpha);
    return {
      hex: raw,
      opacity: p.a,
      css: `rgba(${p.r},${p.g},${p.b},${p.a})`,
    };
  }
  const clean = raw.slice(1);
  let a = 255;
  let r = 0;
  let g = 0;
  let b = 0;
  if (clean.length === 3) {
    r = parseInt(clean[0] + clean[0], 16);
    g = parseInt(clean[1] + clean[1], 16);
    b = parseInt(clean[2] + clean[2], 16);
  } else if (clean.length === 4) {
    a = parseInt(clean[0] + clean[0], 16);
    r = parseInt(clean[1] + clean[1], 16);
    g = parseInt(clean[2] + clean[2], 16);
    b = parseInt(clean[3] + clean[3], 16);
  } else if (clean.length === 6) {
    r = parseInt(clean.slice(0, 2), 16);
    g = parseInt(clean.slice(2, 4), 16);
    b = parseInt(clean.slice(4, 6), 16);
  } else if (clean.length === 8) {
    a = parseInt(clean.slice(0, 2), 16);
    r = parseInt(clean.slice(2, 4), 16);
    g = parseInt(clean.slice(4, 6), 16);
    b = parseInt(clean.slice(6, 8), 16);
  }
  const finalAlpha = Math.max(0, Math.min(1, (a / 255) * Number(extraAlpha ?? 1)));
  const hex = `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
  return {
    hex,
    opacity: Number(finalAlpha.toFixed(4)),
    css: `rgba(${r}, ${g}, ${b}, ${Number(finalAlpha.toFixed(4))})`,
  };
}

/**
 * Renders an Android Vector Drawable XML string back into SVG markup
 * by faithfully interpreting <vector>, <group>, <path>, <clip-path>, and <aapt:attr><gradient>.
 */
export function vectorDrawableXmlToPreviewSvg(xml) {
  let ast;
  try {
    ast = parseXmlToAst(xml);
  } catch (err) {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><text x="8" y="24" fill="#ef4444" font-size="10">XML inválido: ${escapeXmlAttr(err?.message || '')}</text></svg>`;
  }

  if (ast.tag !== 'vector') {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"></svg>`;
  }

  const vw = Number(ast.attrs['android:viewportWidth']) || 100;
  const vh = Number(ast.attrs['android:viewportHeight']) || 100;
  const defs = [];
  let seq = 0;

  const renderNode = (node) => {
    if (node.tag === 'path') {
      const d = node.attrs['android:pathData'] || '';
      const fillAlpha = node.attrs['android:fillAlpha'] !== undefined ? Number(node.attrs['android:fillAlpha']) : 1;
      const strokeAlpha = node.attrs['android:strokeAlpha'] !== undefined ? Number(node.attrs['android:strokeAlpha']) : 1;

      let fillAttr = 'none';
      let fillOpacityAttr = '';

      const aaptFill = (node.children || []).find((c) => c.tag === 'aapt:attr' && c.attrs.name === 'android:fillColor');
      const gradNode = aaptFill?.children?.find((c) => c.tag === 'gradient');
      if (gradNode) {
        const gid = `vdg_${++seq}`;
        const gType = gradNode.attrs['android:type'] || 'linear';
        const items = (gradNode.children || []).filter((c) => c.tag === 'item');
        const stopsMarkup = items
          .map((it) => {
            const off = Number(it.attrs['android:offset'] ?? 0);
            const c = androidColorToCss(it.attrs['android:color'], 1);
            return `<stop offset="${(off * 100).toFixed(2)}%" stop-color="${c.hex}" stop-opacity="${c.opacity}"/>`;
          })
          .join('');
        if (gType === 'radial') {
          const cx = Number(gradNode.attrs['android:centerX'] ?? 0);
          const cy = Number(gradNode.attrs['android:centerY'] ?? 0);
          const r = Number(gradNode.attrs['android:gradientRadius'] ?? 50);
          defs.push(`<radialGradient id="${gid}" gradientUnits="userSpaceOnUse" cx="${cx}" cy="${cy}" r="${r}">${stopsMarkup}</radialGradient>`);
        } else {
          const x1 = Number(gradNode.attrs['android:startX'] ?? 0);
          const y1 = Number(gradNode.attrs['android:startY'] ?? 0);
          const x2 = Number(gradNode.attrs['android:endX'] ?? 100);
          const y2 = Number(gradNode.attrs['android:endY'] ?? 100);
          defs.push(`<linearGradient id="${gid}" gradientUnits="userSpaceOnUse" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}">${stopsMarkup}</linearGradient>`);
        }
        fillAttr = `url(#${gid})`;
        if (fillAlpha < 0.999) fillOpacityAttr = ` fill-opacity="${fillAlpha}"`;
      } else if (node.attrs['android:fillColor']) {
        const fc = androidColorToCss(node.attrs['android:fillColor'], fillAlpha);
        fillAttr = fc.hex;
        fillOpacityAttr = ` fill-opacity="${fc.opacity}"`;
      }

      const fillType = node.attrs['android:fillType'];
      const fillRuleAttr = fillType === 'evenOdd' ? ' fill-rule="evenodd"' : (fillType === 'nonZero' ? ' fill-rule="nonzero"' : '');

      let strokeAttrs = ' stroke="none"';
      if (node.attrs['android:strokeColor'] && Number(node.attrs['android:strokeWidth'] ?? 0) > 0) {
        const sc = androidColorToCss(node.attrs['android:strokeColor'], strokeAlpha);
        const sw = Number(node.attrs['android:strokeWidth']);
        const cap = node.attrs['android:strokeLineCap'] || 'butt';
        const join = node.attrs['android:strokeLineJoin'] || 'miter';
        const miter = node.attrs['android:strokeMiterLimit'] || '4';
        strokeAttrs = ` stroke="${sc.hex}" stroke-width="${sw}" stroke-opacity="${sc.opacity}" stroke-linecap="${cap}" stroke-linejoin="${join}" stroke-miterlimit="${miter}"`;
      }

      return `<path d="${escapeXmlAttr(d)}" fill="${fillAttr}"${fillOpacityAttr}${fillRuleAttr}${strokeAttrs}/>`;
    }

    if (node.tag === 'group') {
      const tx = Number(node.attrs['android:translateX'] ?? 0);
      const ty = Number(node.attrs['android:translateY'] ?? 0);
      const px = Number(node.attrs['android:pivotX'] ?? 0);
      const py = Number(node.attrs['android:pivotY'] ?? 0);
      const rot = Number(node.attrs['android:rotation'] ?? 0);
      const sx = Number(node.attrs['android:scaleX'] ?? 1);
      const sy = Number(node.attrs['android:scaleY'] ?? 1);

      // Android VGroup exact order: T(tx+px, ty+py) * R(rot) * S(sx, sy) * T(-px, -py)
      const tfParts = [];
      if (Math.abs(tx + px) > 1e-4 || Math.abs(ty + py) > 1e-4) {
        tfParts.push(`translate(${tx + px}, ${ty + py})`);
      }
      if (Math.abs(rot) > 1e-4) tfParts.push(`rotate(${rot})`);
      if (Math.abs(sx - 1) > 1e-4 || Math.abs(sy - 1) > 1e-4) tfParts.push(`scale(${sx}, ${sy})`);
      if (Math.abs(px) > 1e-4 || Math.abs(py) > 1e-4) tfParts.push(`translate(${-px}, ${-py})`);

      // Sequential rendering honoring <clip-path> sibling scope inside <group>
      const out = [];
      let currentClipId = null;
      let clipBuffer = [];
      const flushClipBuffer = () => {
        if (clipBuffer.length === 0) return;
        if (currentClipId) {
          out.push(`<g clip-path="url(#${currentClipId})">${clipBuffer.join('')}</g>`);
        } else {
          out.push(...clipBuffer);
        }
        clipBuffer = [];
      };

      for (const ch of node.children || []) {
        if (ch.tag === 'clip-path') {
          flushClipBuffer();
          const cid = `vdclip_${++seq}`;
          defs.push(`<clipPath id="${cid}"><path d="${escapeXmlAttr(ch.attrs['android:pathData'] || '')}"/></clipPath>`);
          currentClipId = cid;
        } else {
          clipBuffer.push(renderNode(ch));
        }
      }
      flushClipBuffer();

      const tfAttr = tfParts.length ? ` transform="${tfParts.join(' ')}"` : '';
      return `<g${tfAttr}>${out.join('')}</g>`;
    }

    return '';
  };

  const body = (ast.children || []).map(renderNode).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${vw} ${vh}" width="100%" height="100%"><defs>${defs.join('')}</defs>${body}</svg>`;
}
