import { createId } from '../core/id.js';
import {
  createDefaultFill,
  createDefaultStroke,
  createPathObject,
  createShapeObject,
  createTextObject,
} from '../core/objectManager.js';
import { applySubpathsToObject, shapeToAnchors, svgPathToAnchors } from '../geometry/pathParser.js';
import { normalizeStylePatch, normalizeTextConfig } from '../typography/richTextEngine.js';
import {
  MAT_IDENTITY,
  applyMat,
  decomposeMat,
  detectSvgUnit,
  extractUrlRefId,
  matRotate,
  matScale,
  matTranslate,
  multiplyMat,
  parseCssFilter,
  parseCssRules,
  parseSvgLength,
  parseSvgTransformList,
  parseViewBox,
  resolveElementStyles,
} from './svgUtils.js';
import {
  buildSvgXmlStoreFromDom,
  collectAccessibilityChildrenMarkup,
  extractAriaAttributes,
} from './svgXmlStore.js';
import { parseSvgFilterElementToEffects } from '../renderer/svgFilterEngine.js';

function parseColor(val, fallback = '#000000') {
  if (!val || val === 'none' || val === 'transparent') return fallback;
  return String(val).trim();
}

function parseOpacity(val, fallback = 1) {
  if (val === null || val === undefined || val === '') return fallback;
  const n = parseFloat(val);
  return Number.isNaN(n) ? fallback : Math.max(0, Math.min(1, n));
}

function parseDashArray(raw) {
  if (!raw || raw === 'none') return null;
  const nums = String(raw)
    .trim()
    .split(/[\s,]+/)
    .map((v) => parseFloat(v))
    .filter((n) => Number.isFinite(n) && n >= 0);
  return nums.length > 0 ? nums : null;
}

function serializeXmlNode(node) {
  if (!node) return '';
  if (typeof XMLSerializer !== 'undefined') {
    try {
      return new XMLSerializer().serializeToString(node);
    } catch {
      // Fallback
    }
  }
  return node.outerHTML || '';
}

const KNOWN_HANDLED_ATTRS = new Set([
  'id',
  'class',
  'style',
  'transform',
  'x',
  'y',
  'x1',
  'y1',
  'x2',
  'y2',
  'cx',
  'cy',
  'r',
  'rx',
  'ry',
  'width',
  'height',
  'd',
  'points',
  'href',
  'xlink:href',
  'fill',
  'fill-opacity',
  'fill-rule',
  'stroke',
  'stroke-width',
  'stroke-opacity',
  'stroke-linecap',
  'stroke-linejoin',
  'stroke-dasharray',
  'stroke-dashoffset',
  'stroke-miterlimit',
  'marker-start',
  'marker-end',
  'marker-mid',
  'vector-effect',
  'opacity',
  'display',
  'visibility',
  'mix-blend-mode',
  'clip-path',
  'mask',
  'filter',
  'font-family',
  'font-size',
  'font-weight',
  'font-style',
  'font-variant',
  'letter-spacing',
  'word-spacing',
  'text-anchor',
  'text-decoration',
  'preserveAspectRatio',
  'data-rich-bg',
]);

function extractCustomRawAttrs(el) {
  const attrs = {};
  if (!el?.attributes) return attrs;
  for (let i = 0; i < el.attributes.length; i++) {
    const a = el.attributes[i];
    if (
      !KNOWN_HANDLED_ATTRS.has(a.name) &&
      !a.name.startsWith('data-layer') &&
      a.name !== 'role' &&
      !a.name.startsWith('aria-')
    ) {
      attrs[a.name] = a.value;
    }
  }
  return attrs;
}

export function importSvgString(svgContent, artboardId, layerId, originX = 0, originY = 0) {
  const parser = new DOMParser();
  const doc = parser.parseFromString(svgContent, 'image/svg+xml');
  if (doc.querySelector('parsererror')) {
    throw new Error('SVG inválido: erro de análise XML.');
  }

  const svgRoot = doc.querySelector('svg');
  if (!svgRoot) {
    throw new Error('Elemento <svg> raiz não encontrado.');
  }

  const objects = {};
  const warnings = [];
  const cssRules = [];
  const styleBlocks = [];
  const idElementMap = new Map();
  const gradientMap = new Map();
  const patternMarkupMap = new Map();
  const clipPathMap = new Map();
  const maskMap = new Map();
  const filterDefMap = new Map();
  const preservedFilterDefs = {};
  const preservedPatternDefs = {};
  const preservedDefsRaw = [];
  const extractedSymbols = {};
  const idToObjId = new Map();

  // Build structural XML mirror for selective patching / XML editor preservation
  const { store: svgXmlStore, elementToUid } = buildSvgXmlStoreFromDom(svgRoot);
  if (svgXmlStore.duplicateIds.length > 0) {
    warnings.push(`IDs duplicados detectados no SVG original: ${svgXmlStore.duplicateIds.join(', ')}.`);
  }
  if (svgXmlStore.brokenRefs.length > 0) {
    warnings.push(`${svgXmlStore.brokenRefs.length} referência(s) interna(s) (#id) sem destino no SVG.`);
  }

  // 1. Extract CSS <style>, <defs>, <metadata>, <title>, <desc>, and index all IDs
  svgRoot.querySelectorAll('style').forEach((stEl) => {
    const txt = stEl.textContent || '';
    if (txt.trim()) {
      styleBlocks.push(txt);
      if (/@import\b/i.test(txt)) {
        warnings.push('Folha de estilo CSS com @import externo detectada (preservada no XML original).');
      }
      cssRules.push(...parseCssRules(txt));
    }
  });

  svgRoot.querySelectorAll('[id]').forEach((el) => {
    const id = el.getAttribute('id');
    if (id && !idElementMap.has(id)) idElementMap.set(id, el);
  });

  // 2. Parse Root Viewport & Physical Unit Mapping
  const rawW = svgRoot.getAttribute('width');
  const rawH = svgRoot.getAttribute('height');
  const unit = detectSvgUnit(rawW || rawH || '');
  const vb = parseViewBox(svgRoot.getAttribute('viewBox'));
  const targetW = rawW ? parseSvgLength(rawW, vb?.width || 800, vb?.width || 800) : (vb?.width || 800);
  const targetH = rawH ? parseSvgLength(rawH, vb?.height || 600, vb?.height || 600) : (vb?.height || 600);

  let rootMat = matTranslate(originX, originY);
  if (vb) {
    const sx = targetW / vb.width;
    const sy = targetH / vb.height;
    rootMat = multiplyMat(rootMat, multiplyMat(matScale(sx, sy), matTranslate(-vb.minX, -vb.minY)));
  }

  const xmlnsAttrs = {};
  if (svgRoot.attributes) {
    for (let i = 0; i < svgRoot.attributes.length; i++) {
      const attr = svgRoot.attributes[i];
      if (attr.name.startsWith('xmlns')) xmlnsAttrs[attr.name] = attr.value;
    }
  }
  const metadataEls = Array.from(svgRoot.querySelectorAll(':scope > metadata, :scope > title, :scope > desc')).map(serializeXmlNode);

  // 3. Gradient Resolver with href/xlink:href Inheritance
  const rawGradEls = new Map();
  svgRoot.querySelectorAll('linearGradient, radialGradient').forEach((g) => {
    const id = g.getAttribute('id');
    if (id) rawGradEls.set(id, g);
  });

  const resolveGradientById = (id, depth = 0) => {
    if (!id || depth > 8) return null;
    if (gradientMap.has(id)) return gradientMap.get(id);
    const el = rawGradEls.get(id);
    if (!el) return null;

    const hrefRaw = el.getAttribute('href') || el.getAttribute('xlink:href');
    const parentId = hrefRaw && hrefRaw.startsWith('#') ? hrefRaw.slice(1) : null;
    const parent = parentId ? resolveGradientById(parentId, depth + 1) : null;

    const kind = el.tagName.toLowerCase() === 'radialgradient' ? 'radial' : 'linear';
    const stops = [];
    el.querySelectorAll(':scope > stop').forEach((st) => {
      const { style: stStyle } = resolveElementStyles(st, cssRules, {});
      const offRaw = st.getAttribute('offset') ?? '0';
      const off = String(offRaw).endsWith('%') ? parseFloat(offRaw) / 100 : parseFloat(offRaw);
      const col = parseColor(stStyle['stop-color'] || st.getAttribute('stop-color'), '#000000');
      const op = parseOpacity(stStyle['stop-opacity'] ?? st.getAttribute('stop-opacity'), 1);
      stops.push({
        id: createId('stop'),
        offset: Number.isNaN(off) ? 0 : Math.max(0, Math.min(1, off)),
        color: col,
        opacity: op,
      });
    });

    const resolvedStops = stops.length > 0 ? stops : (parent?.stops ? parent.stops.map((s) => ({ ...s, id: createId('stop') })) : []);
    const coords = { ...(parent?.coords || {}) };
    ['x1', 'y1', 'x2', 'y2', 'cx', 'cy', 'r', 'fx', 'fy', 'gradientUnits', 'gradientTransform', 'spreadMethod'].forEach((k) => {
      const v = el.getAttribute(k);
      if (v !== null && v !== '') coords[k] = v;
    });

    let angle = parent?.angle ?? 45;
    if (kind === 'linear') {
      const x1 = parseSvgLength(coords.x1 ?? '0%', 100, 0);
      const y1 = parseSvgLength(coords.y1 ?? '0%', 100, 0);
      const x2 = parseSvgLength(coords.x2 ?? '100%', 100, 100);
      const y2 = parseSvgLength(coords.y2 ?? '0%', 100, 0);
      if (Math.hypot(x2 - x1, y2 - y1) > 1e-4) {
        angle = Math.round(((Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI) * 100) / 100;
      }
    }

    const res = {
      kind,
      stops: resolvedStops,
      angle,
      coords,
    };
    if (resolvedStops.length > 0) gradientMap.set(id, res);
    return res;
  };
  rawGradEls.forEach((_el, id) => resolveGradientById(id));

  const markerDefMap = new Map();
  svgRoot.querySelectorAll('marker').forEach((mk) => {
    const id = mk.getAttribute('id');
    if (!id) return;
    const explicitType = mk.getAttribute('data-marker-type');
    let mType = explicitType || 'triangle';
    if (!explicitType) {
      if (mk.querySelector('circle, ellipse')) mType = 'circle';
      else if (mk.querySelector('rect')) mType = 'square';
      else {
        const p = mk.querySelector('path, polygon');
        const dStr = p?.getAttribute('d') || p?.getAttribute('points') || '';
        const hasFill = p?.getAttribute('fill') !== 'none';
        if (!hasFill && dStr) mType = dStr.split(/[ML,\s]+/).length <= 8 ? 'bar' : 'arrow';
        else if (dStr && /10\.4.*10\.4|6.*10\.5/.test(dStr)) mType = 'diamond';
      }
    }
    const mw = parseFloat(mk.getAttribute('markerWidth') || '4.5');
    const mScale = Number.isFinite(mw) && mw > 0 ? Math.max(0.25, Math.min(6, Math.round((mw / 4.5) * 100) / 100)) : 1;
    markerDefMap.set(id, { type: mType, scale: mScale });
  });

  // 4. Collect <pattern>, <clipPath>, <mask>, <filter>
  svgRoot.querySelectorAll('pattern').forEach((pat) => {
    const id = pat.getAttribute('id');
    if (id) {
      const markup = serializeXmlNode(pat);
      patternMarkupMap.set(id, markup);
      preservedPatternDefs[id] = markup;
    }
  });

  svgRoot.querySelectorAll('clipPath').forEach((cp) => {
    const id = cp.getAttribute('id');
    if (id) clipPathMap.set(id, cp);
  });

  svgRoot.querySelectorAll('mask').forEach((mk) => {
    const id = mk.getAttribute('id');
    if (id) maskMap.set(id, mk);
  });

  svgRoot.querySelectorAll('filter').forEach((flt) => {
    const id = flt.getAttribute('id');
    if (!id) return;
    const { effects, hasUnsupportedPrimitive } = parseSvgFilterElementToEffects(flt, createId);
    if (hasUnsupportedPrimitive || effects.length === 0) {
      const rawMarkup = serializeXmlNode(flt);
      preservedFilterDefs[id] = rawMarkup;
      filterDefMap.set(id, { effects: [], rawFilterId: id });
    } else {
      filterDefMap.set(id, { effects, rawFilterId: null });
    }
  });

  // Preserve extra non-gradient defs fragments (<linearGradient>/<radialGradient>/<filter>/<pattern>/<clipPath>/<mask>/<symbol>/<style>/<marker> handled explicitly)
  svgRoot.querySelectorAll('defs > *').forEach((child) => {
    const t = child.tagName.toLowerCase();
    if (!['lineargradient', 'radialgradient', 'filter', 'pattern', 'clippath', 'mask', 'symbol', 'style', 'marker'].includes(t)) {
      preservedDefsRaw.push(serializeXmlNode(child));
    }
  });

  const buildPaintFromStyle = (style, isText = false) => {
    const fillAttr = style.fill;
    const fillOp = parseOpacity(style['fill-opacity'], 1);
    const strokeAttr = style.stroke;
    const strokeW = strokeAttr && strokeAttr !== 'none'
      ? parseSvgLength(style['stroke-width'] ?? '1', 100, 1)
      : 0;
    const strokeOp = parseOpacity(style['stroke-opacity'], 1);

    const fill = createDefaultFill(isText ? '#F8FAFC' : '#000000', 'solid');
    if (fillAttr === 'none' || fillAttr === 'transparent') {
      fill.type = 'none';
    } else if (fillAttr) {
      const refId = extractUrlRefId(fillAttr);
      if (refId && gradientMap.has(refId)) {
        const g = gradientMap.get(refId);
        fill.type = g.kind;
        fill.gradientStops = g.stops.map((s) => ({ ...s, id: createId('stop') }));
        fill.gradientAngle = g.angle;
        fill.gradientCoords = { ...g.coords };
      } else if (refId && patternMarkupMap.has(refId)) {
        fill.type = 'pattern';
        fill.svgPatternId = refId;
      } else if (fillAttr !== 'none') {
        fill.type = 'solid';
        fill.color = parseColor(fillAttr, isText ? '#F8FAFC' : '#000000');
      }
    }
    fill.opacity = fillOp;

    const stroke = createDefaultStroke(parseColor(strokeAttr, '#000000'), strokeAttr === 'none' ? 0 : strokeW);
    stroke.opacity = strokeOp;
    const lineCap = style['stroke-linecap'];
    if (lineCap === 'butt' || lineCap === 'round' || lineCap === 'square') stroke.lineCap = lineCap;
    const lineJoin = style['stroke-linejoin'];
    if (lineJoin === 'miter' || lineJoin === 'round' || lineJoin === 'bevel') stroke.lineJoin = lineJoin;
    const dashArr = parseDashArray(style['stroke-dasharray']);
    if (dashArr) {
      stroke.dashStyle = 'custom';
      stroke.dashArray = dashArr;
    }
    const dashOff = parseSvgLength(style['stroke-dashoffset'], 100, NaN);
    if (Number.isFinite(dashOff)) stroke.dashOffset = dashOff;
    const miterLim = parseFloat(style['stroke-miterlimit'] || '');
    if (Number.isFinite(miterLim) && miterLim > 0) stroke.miterLimit = miterLim;
    if (style['vector-effect'] === 'non-scaling-stroke') stroke.scaleMode = 'non-scaling';
    const msRef = extractUrlRefId(style['marker-start']);
    if (msRef && markerDefMap.has(msRef)) {
      const mInfo = markerDefMap.get(msRef);
      stroke.startMarker = mInfo.type;
      stroke.markerScale = mInfo.scale;
    }
    const meRef = extractUrlRefId(style['marker-end']);
    if (meRef && markerDefMap.has(meRef)) {
      const mInfo = markerDefMap.get(meRef);
      stroke.endMarker = mInfo.type;
      if (!msRef) stroke.markerScale = mInfo.scale;
    }

    const fillRule = style['fill-rule'] === 'evenodd' ? 'evenodd' : style['fill-rule'] === 'nonzero' ? 'nonzero' : undefined;
    const blendMode = style['mix-blend-mode'] && style['mix-blend-mode'] !== 'normal' ? style['mix-blend-mode'] : 'normal';

    const effects = [];
    let preservedFilterId = null;
    if (style.filter && style.filter !== 'none') {
      const fRefId = extractUrlRefId(style.filter);
      if (fRefId && filterDefMap.has(fRefId)) {
        const fInfo = filterDefMap.get(fRefId);
        if (fInfo.effects?.length) effects.push(...fInfo.effects.map((e) => ({ ...e, id: createId('ef') })));
        if (fInfo.rawFilterId) preservedFilterId = fInfo.rawFilterId;
      } else {
        effects.push(...parseCssFilter(style.filter));
      }
    }

    return { fill, stroke, fillRule, blendMode, effects, preservedFilterId };
  };

  const attachSvgMeta = (obj, el, tag, style, preservedFilterId) => {
    const rawAttrs = extractCustomRawAttrs(el);
    const ariaAttrs = extractAriaAttributes(el);
    const accessibilityXml = collectAccessibilityChildrenMarkup(el);
    const xmlId = el.getAttribute('id') || undefined;
    const xmlClass = el.getAttribute('class') || undefined;
    const xmlNodeUid = elementToUid.get(el) || undefined;
    if (xmlId) idToObjId.set(xmlId, obj.id);
    if (xmlNodeUid && svgXmlStore) {
      svgXmlStore.uidToObjectId[xmlNodeUid] = obj.id;
      svgXmlStore.objectIdToUid[obj.id] = xmlNodeUid;
    }
    if (
      xmlId ||
      xmlClass ||
      xmlNodeUid ||
      preservedFilterId ||
      obj.fill?.svgPatternId ||
      accessibilityXml ||
      Object.keys(ariaAttrs).length > 0 ||
      Object.keys(rawAttrs).length > 0 ||
      tag
    ) {
      obj.svgMeta = {
        xmlId,
        xmlClass,
        xmlNodeUid,
        originalTag: tag,
        rawAttrs: Object.keys(rawAttrs).length > 0 ? rawAttrs : undefined,
        ariaAttrs: Object.keys(ariaAttrs).length > 0 ? ariaAttrs : undefined,
        accessibilityXml: accessibilityXml || undefined,
        filterId: preservedFilterId || undefined,
        svgPatternId: obj.fill?.svgPatternId || undefined,
        clipPathRef: extractUrlRefId(style['clip-path']) || undefined,
        maskRef: extractUrlRefId(style.mask) || undefined,
      };
    }
    return obj;
  };

  const createBakedPathFromAnchors = (subpathsInput, mat, name, el, tag, style, paintInfo, opacity, parentId) => {
    const transformedSubs = subpathsInput.map((sp) => ({
      id: sp.id || createId('sub'),
      closed: Boolean(sp.closed),
      anchors: sp.anchors.map((a) => {
        const p = applyMat(mat, a);
        const ih = a.inHandle ? applyMat(mat, a.inHandle) : null;
        const oh = a.outHandle ? applyMat(mat, a.outHandle) : null;
        return {
          ...a,
          x: p.x,
          y: p.y,
          inHandle: ih,
          outHandle: oh,
        };
      }),
    }));

    const allPts = transformedSubs.flatMap((sp) => sp.anchors);
    if (allPts.length === 0) return null;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    allPts.forEach((a) => {
      minX = Math.min(minX, a.x);
      minY = Math.min(minY, a.y);
      maxX = Math.max(maxX, a.x);
      maxY = Math.max(maxY, a.y);
      if (a.inHandle) {
        minX = Math.min(minX, a.inHandle.x); minY = Math.min(minY, a.inHandle.y);
        maxX = Math.max(maxX, a.inHandle.x); maxY = Math.max(maxY, a.inHandle.y);
      }
      if (a.outHandle) {
        minX = Math.min(minX, a.outHandle.x); minY = Math.min(minY, a.outHandle.y);
        maxX = Math.max(maxX, a.outHandle.x); maxY = Math.max(maxY, a.outHandle.y);
      }
    });
    if (!Number.isFinite(minX)) return null;

    const normSubs = transformedSubs.map((sp) => ({
      ...sp,
      anchors: sp.anchors.map((a) => ({
        ...a,
        x: a.x - minX,
        y: a.y - minY,
        inHandle: a.inHandle ? { x: a.inHandle.x - minX, y: a.inHandle.y - minY } : null,
        outHandle: a.outHandle ? { x: a.outHandle.x - minX, y: a.outHandle.y - minY } : null,
      })),
    }));

    const pathObj = createPathObject(transformedSubs[0].anchors, transformedSubs[0].closed, artboardId, layerId, name);
    pathObj.transform.x = minX;
    pathObj.transform.y = minY;
    pathObj.transform.width = Math.max(2, maxX - minX);
    pathObj.transform.height = Math.max(2, maxY - minY);
    applySubpathsToObject(pathObj, normSubs);
    pathObj.anchors = normSubs[0].anchors;
    pathObj.closed = normSubs[0].closed;
    if (normSubs.length > 1) pathObj.subpaths = normSubs;
    else delete pathObj.subpaths;

    pathObj.parentId = parentId;
    pathObj.fill = paintInfo.fill;
    pathObj.stroke = paintInfo.stroke;
    if (paintInfo.fillRule) pathObj.fillRule = paintInfo.fillRule;
    pathObj.blendMode = paintInfo.blendMode;
    pathObj.effects = paintInfo.effects;
    pathObj.opacity = opacity;
    attachSvgMeta(pathObj, el, tag, style, paintInfo.preservedFilterId);
    objects[pathObj.id] = pathObj;
    return pathObj.id;
  };

  const wrapSingleMaskOrClip = (targetId, refEl, isClip, style, composedMat, outerParentId, useStack) => {
    const units = refEl.getAttribute(isClip ? 'clipPathUnits' : 'maskUnits') || (isClip ? 'userSpaceOnUse' : 'objectBoundingBox');
    const contentUnits = refEl.getAttribute('maskContentUnits') || 'userSpaceOnUse';
    const maskTypeAttr = refEl.getAttribute('mask-type') || style['mask-type'] || 'luminance';
    const targetObj = objects[targetId];
    if (!targetObj) return targetId;

    const refLocalTransform = parseSvgTransformList(refEl.getAttribute('transform'));
    let refMat = multiplyMat(composedMat, refLocalTransform);
    const activeContentUnits = isClip ? units : contentUnits;
    if (activeContentUnits === 'objectBoundingBox') {
      const tb = targetObj.transform;
      refMat = multiplyMat(multiplyMat(matTranslate(tb.x, tb.y), matScale(tb.width, tb.height)), refLocalTransform);
    }

    const maskChildIds = [];
    Array.from(refEl.children).forEach((ch) => {
      const mid = walkElement(ch, null, refMat, {}, useStack, { forceVisible: true });
      if (mid) maskChildIds.push(mid);
    });
    if (maskChildIds.length === 0) return targetId;

    let maskObjId = maskChildIds[0];
    if (maskChildIds.length > 1) {
      const mgId = createId('obj');
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      maskChildIds.forEach((cid) => {
        const co = objects[cid];
        if (!co) return;
        co.parentId = mgId;
        minX = Math.min(minX, co.transform.x);
        minY = Math.min(minY, co.transform.y);
        maxX = Math.max(maxX, co.transform.x + co.transform.width);
        maxY = Math.max(maxY, co.transform.y + co.transform.height);
      });
      objects[mgId] = {
        id: mgId,
        name: isClip ? 'Máscara de Recorte SVG' : 'Máscara SVG',
        kind: 'group',
        childIds: maskChildIds,
        expanded: false,
        artboardId,
        layerId,
        parentId: null,
        visible: true,
        locked: false,
        opacity: 1,
        blendMode: 'normal',
        transform: {
          x: Number.isFinite(minX) ? minX : targetObj.transform.x,
          y: Number.isFinite(minY) ? minY : targetObj.transform.y,
          width: Number.isFinite(maxX - minX) ? Math.max(2, maxX - minX) : targetObj.transform.width,
          height: Number.isFinite(maxY - minY) ? Math.max(2, maxY - minY) : targetObj.transform.height,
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
      maskObjId = mgId;
    }

    const wrapperId = createId('obj');
    objects[maskObjId].parentId = wrapperId;
    targetObj.parentId = wrapperId;

    const minX = Math.min(objects[maskObjId].transform.x, targetObj.transform.x);
    const minY = Math.min(objects[maskObjId].transform.y, targetObj.transform.y);
    const maxX = Math.max(objects[maskObjId].transform.x + objects[maskObjId].transform.width, targetObj.transform.x + targetObj.transform.width);
    const maxY = Math.max(objects[maskObjId].transform.y + objects[maskObjId].transform.height, targetObj.transform.y + targetObj.transform.height);

    objects[wrapperId] = {
      id: wrapperId,
      name: `${targetObj.name} (${isClip ? 'Recorte' : 'Máscara'})`,
      kind: 'group',
      childIds: [maskObjId, targetId],
      expanded: true,
      hasClipMask: isClip,
      hasOpacityMask: !isClip,
      clipMaskConfig: isClip ? { clipPathUnits: 'userSpaceOnUse' } : undefined,
      opacityMaskConfig: !isClip
        ? (() => {
            const rawMaskUnits = refEl.getAttribute('maskUnits');
            const cfg = {
              mode: maskTypeAttr === 'alpha' ? 'alpha' : 'luminance',
              inverted: false,
              intensity: 1,
              maskContentUnits: 'userSpaceOnUse',
            };
            if (rawMaskUnits) cfg.maskUnits = rawMaskUnits;
            const rawX = refEl.getAttribute('x');
            const rawY = refEl.getAttribute('y');
            const rawW = refEl.getAttribute('width');
            const rawH = refEl.getAttribute('height');
            if (rawMaskUnits === 'userSpaceOnUse') {
              if (rawX !== null) cfg.x = rawX;
              if (rawY !== null) cfg.y = rawY;
              if (rawW !== null) cfg.width = rawW;
              if (rawH !== null) cfg.height = rawH;
            }
            return cfg;
          })()
        : undefined,
      artboardId,
      layerId,
      parentId: outerParentId,
      visible: true,
      locked: false,
      opacity: 1,
      blendMode: 'normal',
      transform: {
        x: minX,
        y: minY,
        width: Math.max(2, maxX - minX),
        height: Math.max(2, maxY - minY),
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
    return wrapperId;
  };

  const wrapWithClipOrMaskIfNeeded = (targetId, el, style, composedMat, parentId, useStack) => {
    if (!targetId) return null;
    const clipId = extractUrlRefId(style['clip-path']);
    const maskId = extractUrlRefId(style.mask);
    let curId = targetId;
    if (clipId && clipPathMap.has(clipId)) {
      curId = wrapSingleMaskOrClip(curId, clipPathMap.get(clipId), true, style, composedMat, maskId && maskMap.has(maskId) ? null : parentId, useStack);
    }
    if (maskId && maskMap.has(maskId)) {
      curId = wrapSingleMaskOrClip(curId, maskMap.get(maskId), false, style, composedMat, parentId, useStack);
    }
    return curId;
  };

  const walkElement = (el, parentId, parentMat, inheritedStyle, useStack = new Set(), opts = {}) => {
    if (!el || el.nodeType !== 1) return null;
    const tag = el.tagName.toLowerCase();
    if (['defs', 'title', 'desc', 'metadata', 'style', 'symbol', 'clippath', 'mask', 'pattern', 'filter', 'lineargradient', 'radialgradient'].includes(tag)) {
      return null;
    }
    if (tag === 'animate' || tag === 'animatetransform' || tag === 'animatemotion' || tag === 'set') {
      warnings.push(`Elemento de animação <${tag}> preservado apenas como aviso (não executável na prancheta).`);
      return null;
    }

    const { style, nextInherited } = resolveElementStyles(el, cssRules, inheritedStyle);
    if (!opts.forceVisible && (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse')) {
      return null;
    }

    const localMat = parseSvgTransformList(el.getAttribute('transform'));
    const composedMat = multiplyMat(parentMat, localMat);
    const dec = decomposeMat(composedMat);
    const opacity = parseOpacity(style.opacity, 1);
    const paintInfo = buildPaintFromStyle(style, tag === 'text');
    const idAttr = el.getAttribute('id');

    // Nested <svg>
    if (tag === 'svg' || tag === 'g' || tag === 'a') {
      let innerMat = composedMat;
      if (tag === 'svg') {
        const sx = parseSvgLength(el.getAttribute('x'), 100, 0);
        const sy = parseSvgLength(el.getAttribute('y'), 100, 0);
        const nestedVb = parseViewBox(el.getAttribute('viewBox'));
        const sw = parseSvgLength(el.getAttribute('width'), nestedVb?.width || 100, nestedVb?.width || 100);
        const sh = parseSvgLength(el.getAttribute('height'), nestedVb?.height || 100, nestedVb?.height || 100);
        innerMat = multiplyMat(innerMat, matTranslate(sx, sy));
        if (nestedVb) {
          innerMat = multiplyMat(innerMat, multiplyMat(matScale(sw / nestedVb.width, sh / nestedVb.height), matTranslate(-nestedVb.minX, -nestedVb.minY)));
        }
      }

      const groupId = createId('obj');
      const childIds = [];
      Array.from(el.children).forEach((child) => {
        const cid = walkElement(child, groupId, innerMat, nextInherited, useStack, opts);
        if (cid) childIds.push(cid);
      });
      if (childIds.length === 0) return null;

      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      childIds.forEach((cid) => {
        const c = objects[cid];
        if (!c) return;
        minX = Math.min(minX, c.transform.x);
        minY = Math.min(minY, c.transform.y);
        maxX = Math.max(maxX, c.transform.x + c.transform.width);
        maxY = Math.max(maxY, c.transform.y + c.transform.height);
      });

      const groupObj = {
        id: groupId,
        name: idAttr || (tag === 'svg' ? 'SVG Aninhado' : 'Grupo SVG'),
        kind: 'group',
        childIds,
        expanded: true,
        artboardId,
        layerId,
        parentId: null,
        visible: true,
        locked: false,
        opacity,
        blendMode: paintInfo.blendMode,
        transform: {
          x: Number.isFinite(minX) ? minX : dec.tx,
          y: Number.isFinite(minY) ? minY : dec.ty,
          width: Number.isFinite(maxX - minX) ? Math.max(2, maxX - minX) : 100,
          height: Number.isFinite(maxY - minY) ? Math.max(2, maxY - minY) : 100,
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
        effects: paintInfo.effects,
      };
      attachSvgMeta(groupObj, el, tag, style, paintInfo.preservedFilterId);
      objects[groupId] = groupObj;
      const wrapped = wrapWithClipOrMaskIfNeeded(groupId, el, style, innerMat, parentId, useStack);
      if (wrapped === groupId) groupObj.parentId = parentId;
      return wrapped;
    }

    // <use href="#id"> & <symbol>
    if (tag === 'use') {
      const hrefRaw = el.getAttribute('href') || el.getAttribute('xlink:href') || '';
      const refId = hrefRaw.startsWith('#') ? hrefRaw.slice(1).trim() : null;
      if (!refId || !idElementMap.has(refId) || useStack.has(refId)) {
        if (refId) warnings.push(`Referência <use href="#${refId}"> não encontrada ou recursiva.`);
        return null;
      }
      const targetEl = idElementMap.get(refId);
      const ux = parseSvgLength(el.getAttribute('x'), 100, 0);
      const uy = parseSvgLength(el.getAttribute('y'), 100, 0);
      let useMat = multiplyMat(composedMat, matTranslate(ux, uy));

      const nextStack = new Set(useStack);
      nextStack.add(refId);

      const targetTag = targetEl.tagName.toLowerCase();
      if (targetTag === 'symbol') {
        const symVb = parseViewBox(targetEl.getAttribute('viewBox'));
        const uw = parseSvgLength(el.getAttribute('width'), symVb?.width || 100, symVb?.width || 100);
        const uh = parseSvgLength(el.getAttribute('height'), symVb?.height || 100, symVb?.height || 100);
        if (symVb) {
          useMat = multiplyMat(useMat, multiplyMat(matScale(uw / symVb.width, uh / symVb.height), matTranslate(-symVb.minX, -symVb.minY)));
        }
        const groupId = createId('obj');
        const childIds = [];
        Array.from(targetEl.children).forEach((child) => {
          const cid = walkElement(child, groupId, useMat, nextInherited, nextStack, { ...opts, forceVisible: true });
          if (cid) childIds.push(cid);
        });
        if (childIds.length === 0) return null;
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        childIds.forEach((cid) => {
          const c = objects[cid];
          if (!c) return;
          minX = Math.min(minX, c.transform.x);
          minY = Math.min(minY, c.transform.y);
          maxX = Math.max(maxX, c.transform.x + c.transform.width);
          maxY = Math.max(maxY, c.transform.y + c.transform.height);
        });
        const useGrp = {
          id: groupId,
          name: idAttr || targetEl.getAttribute('id') || 'Símbolo SVG',
          kind: 'group',
          childIds,
          expanded: true,
          artboardId,
          layerId,
          parentId: null,
          visible: true,
          locked: false,
          opacity,
          blendMode: paintInfo.blendMode,
          transform: {
            x: Number.isFinite(minX) ? minX : 0,
            y: Number.isFinite(minY) ? minY : 0,
            width: Number.isFinite(maxX - minX) ? Math.max(2, maxX - minX) : uw,
            height: Number.isFinite(maxY - minY) ? Math.max(2, maxY - minY) : uh,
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
          effects: paintInfo.effects,
        };
        attachSvgMeta(useGrp, el, tag, style, paintInfo.preservedFilterId);
        objects[groupId] = useGrp;
        const wrapped = wrapWithClipOrMaskIfNeeded(groupId, el, style, useMat, parentId, nextStack);
        if (wrapped === groupId) useGrp.parentId = parentId;
        return wrapped;
      }

      const instId = walkElement(targetEl, null, useMat, nextInherited, nextStack, { ...opts, forceVisible: true });
      if (!instId) return null;
      const wrapped = wrapWithClipOrMaskIfNeeded(instId, el, style, useMat, parentId, nextStack);
      if (objects[wrapped]) objects[wrapped].parentId = parentId;
      return wrapped;
    }

    // <rect>
    if (tag === 'rect') {
      if (el.getAttribute('data-rich-bg') === '1') return null;
      const x = parseSvgLength(el.getAttribute('x'), 100, 0);
      const y = parseSvgLength(el.getAttribute('y'), 100, 0);
      const w = parseSvgLength(el.getAttribute('width'), 100, 0);
      const h = parseSvgLength(el.getAttribute('height'), 100, 0);
      if (w <= 0 || h <= 0) return null;
      const rxRaw = el.getAttribute('rx');
      const ryRaw = el.getAttribute('ry');
      const rx = parseSvgLength(rxRaw ?? ryRaw, w, 0);

      if (!dec.hasShear && dec.det > 0 && Math.abs(dec.sx - dec.sy) < 1e-3) {
        const sw = w * dec.sx;
        const sh = h * dec.sy;
        const centerWorld = applyMat(composedMat, { x: x + w / 2, y: y + h / 2 });
        const shape = createShapeObject(rx > 0 ? 'roundedRect' : 'rect', artboardId, layerId, centerWorld.x - sw / 2, centerWorld.y - sh / 2, sw, sh, idAttr || 'Retângulo');
        shape.cornerRadius = rx * dec.sx;
        shape.fill = paintInfo.fill;
        shape.stroke = paintInfo.stroke;
        if (paintInfo.fillRule) shape.fillRule = paintInfo.fillRule;
        shape.blendMode = paintInfo.blendMode;
        shape.effects = paintInfo.effects;
        shape.opacity = opacity;
        shape.transform.rotation = dec.rotation;
        attachSvgMeta(shape, el, tag, style, paintInfo.preservedFilterId);
        objects[shape.id] = shape;
        const wrapped = wrapWithClipOrMaskIfNeeded(shape.id, el, style, composedMat, parentId, useStack);
        if (wrapped === shape.id) shape.parentId = parentId;
        return wrapped;
      }

      const dummyShape = {
        shapeKind: rx > 0 ? 'roundedRect' : 'rect',
        cornerRadius: rx,
        transform: { width: w, height: h },
      };
      const { anchors, closed } = shapeToAnchors(dummyShape);
      const shifted = anchors.map((a) => ({
        ...a,
        x: a.x + x,
        y: a.y + y,
        inHandle: a.inHandle ? { x: a.inHandle.x + x, y: a.inHandle.y + y } : null,
        outHandle: a.outHandle ? { x: a.outHandle.x + x, y: a.outHandle.y + y } : null,
      }));
      const pid = createBakedPathFromAnchors([{ closed, anchors: shifted }], composedMat, idAttr || 'Retângulo', el, tag, style, paintInfo, opacity, null);
      const wrapped = wrapWithClipOrMaskIfNeeded(pid, el, style, composedMat, parentId, useStack);
      if (wrapped === pid && objects[pid]) objects[pid].parentId = parentId;
      return wrapped;
    }

    // <circle>
    if (tag === 'circle') {
      const cx = parseSvgLength(el.getAttribute('cx'), 100, 0);
      const cy = parseSvgLength(el.getAttribute('cy'), 100, 0);
      const r = parseSvgLength(el.getAttribute('r'), 100, 0);
      if (r <= 0) return null;

      if (!dec.hasShear && Math.abs(dec.sx - dec.sy) < 1e-3) {
        const sr = r * dec.sx;
        const centerWorld = applyMat(composedMat, { x: cx, y: cy });
        const shape = createShapeObject('circle', artboardId, layerId, centerWorld.x - sr, centerWorld.y - sr, sr * 2, sr * 2, idAttr || 'Círculo');
        shape.fill = paintInfo.fill;
        shape.stroke = paintInfo.stroke;
        shape.blendMode = paintInfo.blendMode;
        shape.effects = paintInfo.effects;
        shape.opacity = opacity;
        shape.transform.rotation = dec.rotation;
        attachSvgMeta(shape, el, tag, style, paintInfo.preservedFilterId);
        objects[shape.id] = shape;
        const wrapped = wrapWithClipOrMaskIfNeeded(shape.id, el, style, composedMat, parentId, useStack);
        if (wrapped === shape.id) shape.parentId = parentId;
        return wrapped;
      }

      const { anchors, closed } = shapeToAnchors({ shapeKind: 'circle', transform: { width: r * 2, height: r * 2 } });
      const shifted = anchors.map((a) => ({
        ...a,
        x: a.x + cx - r,
        y: a.y + cy - r,
        inHandle: a.inHandle ? { x: a.inHandle.x + cx - r, y: a.inHandle.y + cy - r } : null,
        outHandle: a.outHandle ? { x: a.outHandle.x + cx - r, y: a.outHandle.y + cy - r } : null,
      }));
      const pid = createBakedPathFromAnchors([{ closed, anchors: shifted }], composedMat, idAttr || 'Círculo', el, tag, style, paintInfo, opacity, null);
      const wrapped = wrapWithClipOrMaskIfNeeded(pid, el, style, composedMat, parentId, useStack);
      if (wrapped === pid && objects[pid]) objects[pid].parentId = parentId;
      return wrapped;
    }

    // <ellipse>
    if (tag === 'ellipse') {
      const cx = parseSvgLength(el.getAttribute('cx'), 100, 0);
      const cy = parseSvgLength(el.getAttribute('cy'), 100, 0);
      const rx = parseSvgLength(el.getAttribute('rx'), 100, 0);
      const ry = parseSvgLength(el.getAttribute('ry'), 100, 0);
      if (rx <= 0 || ry <= 0) return null;

      if (!dec.hasShear && Math.abs(dec.sx - dec.sy) < 1e-3) {
        const srx = rx * dec.sx;
        const sry = ry * dec.sy;
        const centerWorld = applyMat(composedMat, { x: cx, y: cy });
        const shape = createShapeObject('ellipse', artboardId, layerId, centerWorld.x - srx, centerWorld.y - sry, srx * 2, sry * 2, idAttr || 'Elipse');
        shape.fill = paintInfo.fill;
        shape.stroke = paintInfo.stroke;
        shape.blendMode = paintInfo.blendMode;
        shape.effects = paintInfo.effects;
        shape.opacity = opacity;
        shape.transform.rotation = dec.rotation;
        attachSvgMeta(shape, el, tag, style, paintInfo.preservedFilterId);
        objects[shape.id] = shape;
        const wrapped = wrapWithClipOrMaskIfNeeded(shape.id, el, style, composedMat, parentId, useStack);
        if (wrapped === shape.id) shape.parentId = parentId;
        return wrapped;
      }

      const { anchors, closed } = shapeToAnchors({ shapeKind: 'ellipse', transform: { width: rx * 2, height: ry * 2 } });
      const shifted = anchors.map((a) => ({
        ...a,
        x: a.x + cx - rx,
        y: a.y + cy - ry,
        inHandle: a.inHandle ? { x: a.inHandle.x + cx - rx, y: a.inHandle.y + cy - ry } : null,
        outHandle: a.outHandle ? { x: a.outHandle.x + cx - rx, y: a.outHandle.y + cy - ry } : null,
      }));
      const pid = createBakedPathFromAnchors([{ closed, anchors: shifted }], composedMat, idAttr || 'Elipse', el, tag, style, paintInfo, opacity, null);
      const wrapped = wrapWithClipOrMaskIfNeeded(pid, el, style, composedMat, parentId, useStack);
      if (wrapped === pid && objects[pid]) objects[pid].parentId = parentId;
      return wrapped;
    }

    // <line>
    if (tag === 'line') {
      const p1 = { x: parseSvgLength(el.getAttribute('x1'), 100, 0), y: parseSvgLength(el.getAttribute('y1'), 100, 0) };
      const p2 = { x: parseSvgLength(el.getAttribute('x2'), 100, 0), y: parseSvgLength(el.getAttribute('y2'), 100, 0) };
      const anchors = [
        { id: createId('vtx'), x: p1.x, y: p1.y, inHandle: null, outHandle: null, type: 'corner' },
        { id: createId('vtx'), x: p2.x, y: p2.y, inHandle: null, outHandle: null, type: 'corner' },
      ];
      const lineStroke = paintInfo.stroke.width > 0 ? paintInfo.stroke : createDefaultStroke('#000000', 2);
      const pid = createBakedPathFromAnchors([{ closed: false, anchors }], composedMat, idAttr || 'Linha', el, tag, style, { ...paintInfo, fill: createDefaultFill('#000000', 'none'), stroke: lineStroke }, opacity, null);
      const wrapped = wrapWithClipOrMaskIfNeeded(pid, el, style, composedMat, parentId, useStack);
      if (wrapped === pid && objects[pid]) objects[pid].parentId = parentId;
      return wrapped;
    }

    // <polygon> / <polyline>
    if (tag === 'polygon' || tag === 'polyline') {
      const ptsRaw = (el.getAttribute('points') ?? '').trim();
      const nums = ptsRaw.split(/[\s,]+/).filter(Boolean).map(Number).filter((n) => Number.isFinite(n));
      if (nums.length >= 4) {
        let d = `M ${nums[0]} ${nums[1]}`;
        for (let i = 2; i + 1 < nums.length; i += 2) {
          d += ` L ${nums[i]} ${nums[i + 1]}`;
        }
        if (tag === 'polygon') d += ' Z';
        const { anchors, closed } = svgPathToAnchors(d);
        const pid = createBakedPathFromAnchors([{ closed, anchors }], composedMat, idAttr || (tag === 'polygon' ? 'Polígono' : 'Polilinha'), el, tag, style, paintInfo, opacity, null);
        const wrapped = wrapWithClipOrMaskIfNeeded(pid, el, style, composedMat, parentId, useStack);
        if (wrapped === pid && objects[pid]) objects[pid].parentId = parentId;
        return wrapped;
      }
      return null;
    }

    // <path>
    if (tag === 'path') {
      const d = el.getAttribute('d');
      if (!d) return null;
      const { anchors, closed, subpaths } = svgPathToAnchors(d);
      if (anchors.length === 0) return null;
      const subs = subpaths && subpaths.length > 0 ? subpaths : [{ id: createId('sub'), closed, anchors }];
      const pid = createBakedPathFromAnchors(subs, composedMat, idAttr || 'Caminho SVG', el, tag, style, paintInfo, opacity, null);
      const wrapped = wrapWithClipOrMaskIfNeeded(pid, el, style, composedMat, parentId, useStack);
      if (wrapped === pid && objects[pid]) objects[pid].parentId = parentId;
      return wrapped;
    }

    // <image>
    if (tag === 'image') {
      const href = el.getAttribute('href') || el.getAttribute('xlink:href') || '';
      if (!href) return null;
      const x = parseSvgLength(el.getAttribute('x'), 100, 0);
      const y = parseSvgLength(el.getAttribute('y'), 100, 0);
      const w = parseSvgLength(el.getAttribute('width'), 100, 200);
      const h = parseSvgLength(el.getAttribute('height'), 100, 200);
      const sw = Math.max(2, w * Math.abs(dec.sx));
      const sh = Math.max(2, h * Math.abs(dec.sy));
      const centerWorld = applyMat(composedMat, { x: x + w / 2, y: y + h / 2 });
      const imgObj = {
        id: createId('obj'),
        name: idAttr || 'Imagem SVG',
        kind: 'image',
        src: href,
        naturalWidth: w,
        naturalHeight: h,
        crop: { x: 0, y: 0, width: 1, height: 1 },
        artboardId,
        layerId,
        parentId: null,
        visible: true,
        locked: false,
        opacity,
        blendMode: paintInfo.blendMode,
        transform: {
          x: centerWorld.x - sw / 2,
          y: centerWorld.y - sh / 2,
          width: sw,
          height: sh,
          rotation: dec.rotation,
          scaleX: 1,
          scaleY: 1,
          flipX: dec.sx < 0,
          flipY: dec.sy < 0,
          pivotX: 0.5,
          pivotY: 0.5,
        },
        fill: createDefaultFill('#000000', 'none'),
        stroke: paintInfo.stroke,
        effects: paintInfo.effects,
      };
      attachSvgMeta(imgObj, el, tag, style, paintInfo.preservedFilterId);
      objects[imgObj.id] = imgObj;
      const wrapped = wrapWithClipOrMaskIfNeeded(imgObj.id, el, style, composedMat, parentId, useStack);
      if (wrapped === imgObj.id) imgObj.parentId = parentId;
      return wrapped;
    }

    // <text>, <tspan>, <textPath>
    if (tag === 'text') {
      const rawX = parseSvgLength(el.getAttribute('x'), 100, 0);
      const rawY = parseSvgLength(el.getAttribute('y'), 100, 32);
      const anchorPt = applyMat(composedMat, { x: rawX, y: rawY });
      const scaleFactor = Math.max(0.1, (Math.abs(dec.sx) + Math.abs(dec.sy)) / 2);

      const baseFs = (parseSvgLength(style['font-size'] ?? '28', 100, 28) || 28) * scaleFactor;
      const baseColor = style.fill === 'none' ? 'transparent' : parseColor(style.fill, '#000000');
      const baseFamily = (style['font-family'] || 'Plus Jakarta Sans').replace(/['"]/g, '');
      const fwRaw = style['font-weight'] || '400';
      const baseWeight = fwRaw === 'bold' ? 700 : fwRaw === 'normal' ? 400 : (parseInt(fwRaw, 10) || 400);
      const baseStyle = style['font-style'] || 'normal';
      const textAnchor = style['text-anchor'] || 'start';
      const align = textAnchor === 'middle' ? 'center' : textAnchor === 'end' ? 'right' : 'left';

      let textPathTargetId = null;
      let textPathOffset = 0;

      const importedRuns = [];
      let accumDy = 0;
      const collectNodeRuns = (node, inheritedRunStyle) => {
        if (node.nodeType === 3) {
          const val = node.nodeValue ?? '';
          if (val.length > 0) {
            importedRuns.push({
              id: createId('run'),
              text: val,
              style: normalizeStylePatch(inheritedRunStyle),
            });
          }
          return;
        }
        if (node.nodeType !== 1) return;
        const ntag = node.tagName.toLowerCase();
        if (ntag === 'textpath') {
          const tpHref = node.getAttribute('href') || node.getAttribute('xlink:href') || '';
          const refId = tpHref.startsWith('#') ? tpHref.slice(1).trim() : null;
          if (refId) {
            if (idToObjId.has(refId)) {
              textPathTargetId = idToObjId.get(refId);
            } else if (idElementMap.has(refId)) {
              const hiddenRef = idElementMap.get(refId);
              const createdRefId = walkElement(hiddenRef, null, composedMat, {}, useStack, { forceVisible: true });
              if (createdRefId) textPathTargetId = createdRefId;
            }
          }
          const offRaw = node.getAttribute('startOffset') || '0';
          textPathOffset = String(offRaw).endsWith('%') ? parseFloat(offRaw) || 0 : 0;
        }

        const { style: nStyle } = resolveElementStyles(node, cssRules, {});
        const st = { ...inheritedRunStyle };
        if (nStyle['font-family']) st.fontFamily = nStyle['font-family'].replace(/['"]/g, '');
        if (nStyle['font-size']) {
          const fsz = parseSvgLength(nStyle['font-size'], baseFs, NaN);
          if (Number.isFinite(fsz)) st.fontSize = fsz * scaleFactor;
        }
        if (nStyle['font-weight']) {
          const numFw = nStyle['font-weight'] === 'bold' ? 700 : nStyle['font-weight'] === 'normal' ? 400 : parseInt(nStyle['font-weight'], 10);
          if (!Number.isNaN(numFw)) {
            st.fontWeight = numFw;
            st.bold = numFw >= 700;
          }
        }
        if (nStyle['font-style'] === 'italic' || nStyle['font-style'] === 'oblique' || nStyle['font-style'] === 'normal') {
          st.fontStyle = nStyle['font-style'];
          st.italic = nStyle['font-style'] === 'italic';
        }
        if (nStyle.fill && nStyle.fill !== 'none') st.color = parseColor(nStyle.fill, st.color || baseColor);
        if (nStyle['fill-opacity'] !== undefined) st.opacity = parseOpacity(nStyle['fill-opacity'], 1);
        const deco = nStyle['text-decoration'] || '';
        if (deco.includes('underline')) st.underline = true;
        if (deco.includes('line-through')) st.strikethrough = true;
        if (nStyle['letter-spacing'] !== undefined) {
          const ls = parseSvgLength(nStyle['letter-spacing'], baseFs, NaN);
          if (Number.isFinite(ls)) st.letterSpacing = ls;
        }
        if (nStyle['word-spacing'] !== undefined) {
          const ws = parseSvgLength(nStyle['word-spacing'], baseFs, NaN);
          if (Number.isFinite(ws)) st.wordSpacing = ws;
        }
        if (nStyle['font-variant'] === 'small-caps') st.smallCaps = true;
        if (nStyle.stroke && nStyle.stroke !== 'none') {
          const sw = parseSvgLength(nStyle['stroke-width'] ?? '1', baseFs, 0);
          if (sw > 0) {
            st.strokeColor = parseColor(nStyle.stroke);
            st.strokeWidth = sw * scaleFactor;
          }
        }
        const dyAttr = parseSvgLength(node.getAttribute('dy'), baseFs, NaN);
        if (Number.isFinite(dyAttr) && ntag === 'tspan') {
          accumDy += dyAttr;
          st.baselineShift = -accumDy;
        }
        Array.from(node.childNodes).forEach((ch) => collectNodeRuns(ch, st));
      };

      Array.from(el.childNodes).forEach((ch) =>
        collectNodeRuns(ch, {
          fontFamily: baseFamily,
          fontSize: baseFs,
          fontWeight: baseWeight,
          fontStyle: baseStyle,
          color: baseColor,
        })
      );

      const txt = importedRuns.map((r) => r.text).join('') || (el.textContent ?? '').trim() || 'Texto';
      const boxW = Math.max(80, txt.length * baseFs * 0.65);
      const boxH = Math.max(baseFs * 1.5, 24);
      const boxX = align === 'center' ? anchorPt.x - boxW / 2 : align === 'right' ? anchorPt.x - boxW : anchorPt.x;
      const boxY = Math.max(0, anchorPt.y - baseFs * 0.9);
      const txtObj = createTextObject(artboardId, layerId, boxX, boxY, txt, boxW, boxH);
      if (idAttr) txtObj.name = idAttr;
      txtObj.text.fontSize = baseFs;
      txtObj.text.color = baseColor;
      txtObj.text.fontFamily = baseFamily;
      txtObj.text.fontWeight = baseWeight;
      txtObj.text.fontStyle = baseStyle;
      txtObj.text.align = align;
      if (textPathTargetId) {
        txtObj.text.textPathId = textPathTargetId;
        txtObj.text.textPathOffset = textPathOffset;
      }
      if (importedRuns.length > 0) {
        txtObj.text.runs = importedRuns;
        normalizeTextConfig(txtObj.text);
      }
      txtObj.opacity = opacity;
      txtObj.blendMode = paintInfo.blendMode;
      txtObj.effects = paintInfo.effects;
      txtObj.transform.rotation = dec.rotation;
      attachSvgMeta(txtObj, el, tag, style, paintInfo.preservedFilterId);
      objects[txtObj.id] = txtObj;
      const wrapped = wrapWithClipOrMaskIfNeeded(txtObj.id, el, style, composedMat, parentId, useStack);
      if (wrapped === txtObj.id) txtObj.parentId = parentId;
      return wrapped;
    }

    if (tag === 'foreignobject') {
      warnings.push('Elemento <foreignObject> preservado estruturalmente no XML SVG.');
      svgXmlStore.unsupportedTags.push('foreignObject');
      return null;
    }

    warnings.push(`Elemento <${tag}> preservado apenas no XML estrutural (sem conversão direta na prancheta).`);
    svgXmlStore.unsupportedTags.push(tag);
    return null;
  };

  const { nextInherited: rootInherited } = resolveElementStyles(svgRoot, cssRules, {});
  const rootIds = [];
  Array.from(svgRoot.children).forEach((child) => {
    const id = walkElement(child, null, rootMat, rootInherited);
    if (id) rootIds.push(id);
  });

  // Also register top-level/defs <symbol> definitions into doc.symbols-compatible records
  svgRoot.querySelectorAll('symbol').forEach((symEl) => {
    const symXmlId = symEl.getAttribute('id');
    if (!symXmlId) return;
    const symVb = parseViewBox(symEl.getAttribute('viewBox'));
    const sw = parseSvgLength(symEl.getAttribute('width'), symVb?.width || 100, symVb?.width || 100);
    const sh = parseSvgLength(symEl.getAttribute('height'), symVb?.height || 100, symVb?.height || 100);
    const symObjects = {};
    const symRootIds = [];
    // Parse symbol children into isolated mini-map without polluting main artboard
    const prevObjKeys = new Set(Object.keys(objects));
    let symMat = MAT_IDENTITY;
    if (symVb) {
      symMat = multiplyMat(matScale(sw / symVb.width, sh / symVb.height), matTranslate(-symVb.minX, -symVb.minY));
    }
    Array.from(symEl.children).forEach((ch) => {
      const cid = walkElement(ch, null, symMat, {}, new Set([symXmlId]), { forceVisible: true });
      if (cid) symRootIds.push(cid);
    });
    Object.keys(objects).forEach((oid) => {
      if (!prevObjKeys.has(oid)) {
        symObjects[oid] = objects[oid];
        delete objects[oid];
      }
    });
    if (symRootIds.length > 0) {
      const symId = createId('sym');
      extractedSymbols[symId] = {
        id: symId,
        name: symXmlId,
        xmlId: symXmlId,
        viewBox: symEl.getAttribute('viewBox') || `0 0 ${sw} ${sh}`,
        preserveAspectRatio: symEl.getAttribute('preserveAspectRatio') || 'xMidYMid meet',
        width: sw,
        height: sh,
        objects: symObjects,
        rootIds: symRootIds,
      };
    }
  });

  const svgDocMeta = {
    viewBox: svgRoot.getAttribute('viewBox') || `0 0 ${targetW} ${targetH}`,
    width: targetW,
    height: targetH,
    unit,
    xmlnsAttrs,
    styleBlocks,
    metadataXml: metadataEls.filter(Boolean),
    preservedDefsRaw,
  };

  const svgDefs = {
    filters: preservedFilterDefs,
    patterns: preservedPatternDefs,
  };

  svgXmlStore.unsupportedTags = Array.from(new Set(svgXmlStore.unsupportedTags));

  return { objects, rootIds, warnings, svgDocMeta, svgDefs, svgXmlStore, symbols: extractedSymbols };
}
