/**
 * Sticky Top Live Preview for the Properties Panel.
 * Displays either the isolated selected object(s) or an exact-sized crop of the active artboard
 * showing the object in full real-time visual fidelity: Liquid Glass (full backdrop refraction,
 * dispersion, bevel, specular, Fresnel, thermal glow, refracted 2D lights & caustics),
 * Water Drop, ADGS (including block average & per-block Liquid Glass), 2D lighting, blend modes,
 * SVG filters/effects (blur, shadows, glows), clip/opacity masks, and nested layer transforms.
 * Rewrites all internal SVG IDs/refs with a unique prefix so defs never collide with the main canvas.
 */

import { el, svgEl } from '../core/dom.js';
import {
  aabbOverlaps,
  computeCumulativeWorldMatrix,
  computeObjectWorldAabb,
  formatSvgMatrix,
  hasActiveLiquidGlass,
} from '../geometry/liquidGlassEngine.js';
import { hasActiveWaterDrop } from '../geometry/waterDropEngine.js';
import { buildSvgObjectNode } from '../renderer/svgObjectNode.js';
import { getLightingDomMetaMap, renderArtboardLightingDom } from '../renderer/lightingSvgComposer.js';

const STORAGE_MODE = 'illustra.propsPreview.mode';
const STORAGE_COLLAPSED = 'illustra.propsPreview.collapsed';
const STORAGE_EXACT = 'illustra.propsPreview.exactCrop';

function readPref(key, fallback) {
  try {
    const v = localStorage.getItem(key);
    return v === null ? fallback : v;
  } catch {
    return fallback;
  }
}

function writePref(key, val) {
  try {
    localStorage.setItem(key, String(val));
  } catch {
    // Ignore storage quota / privacy errors
  }
}

const CHECKER_BG =
  'repeating-conic-gradient(rgba(255,255,255,0.08) 0% 25%, rgba(0,0,0,0.12) 0% 50%) 50% / 12px 12px';

function hasLiquidGlassInSubtree(obj, doc) {
  if (!obj) return false;
  if (hasActiveLiquidGlass(obj)) return true;
  if (obj.kind === 'group' && Array.isArray(obj.childIds) && doc?.objects) {
    for (let i = 0; i < obj.childIds.length; i++) {
      if (hasLiquidGlassInSubtree(doc.objects[obj.childIds[i]], doc)) return true;
    }
  }
  return false;
}

function hasWaterDropInSubtree(obj, doc) {
  if (!obj) return false;
  if (hasActiveWaterDrop(obj) && !obj.waterDrop?.compareOriginal) return true;
  if (obj.kind === 'group' && Array.isArray(obj.childIds) && doc?.objects) {
    for (let i = 0; i < obj.childIds.length; i++) {
      if (hasWaterDropInSubtree(doc.objects[obj.childIds[i]], doc)) return true;
    }
  }
  return false;
}

/**
 * Computes the union world AABB of one or more selected objects in world coordinates.
 */
function computeSelectionWorldBox(objs, doc) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (let i = 0; i < objs.length; i++) {
    const o = objs[i];
    if (!o) continue;
    const b = computeObjectWorldAabb(o, doc, 0, 0, 0);
    if (!b || !Number.isFinite(b.width)) continue;
    if (b.minX < minX) minX = b.minX;
    if (b.minY < minY) minY = b.minY;
    if (b.maxX > maxX) maxX = b.maxX;
    if (b.maxY > maxY) maxY = b.maxY;
  }

  if (!Number.isFinite(minX)) {
    return { minX: 0, minY: 0, maxX: 100, maxY: 100, width: 100, height: 100 };
  }
  return {
    minX,
    minY,
    maxX,
    maxY,
    width: Math.max(1, maxX - minX),
    height: Math.max(1, maxY - minY),
  };
}

/**
 * Estimates extra overflow margin needed to display outer drop shadows, glows, blurs, and glass auras
 * cleanly when the user toggles off strict 1:1 crop ("Margem").
 */
function computeEffectOverflowMargin(objs, doc, baseSize) {
  let extra = Math.max(4, baseSize * 0.10);
  const visited = new Set();
  const visit = (o) => {
    if (!o || visited.has(o.id)) return;
    visited.add(o.id);
    if (Array.isArray(o.effects)) {
      for (const fx of o.effects) {
        if (!fx || fx.visible === false) continue;
        if (fx.type === 'dropShadow' || fx.type === 'outerGlow') {
          const pad = Math.max(Math.abs(fx.offsetX || 0), Math.abs(fx.offsetY || 0)) + (fx.blur || 0) * 2.2 + (fx.spread || 0);
          extra = Math.max(extra, pad);
        } else if (fx.type === 'gaussianBlur' || fx.type === 'blur') {
          extra = Math.max(extra, (fx.radius || fx.blur || 0) * 2.2);
        }
      }
    }
    if (hasActiveLiquidGlass(o)) {
      const lg = o.liquidGlass;
      const shPad = Math.max(Math.abs(lg.shadowOffsetX || 0), Math.abs(lg.shadowOffsetY || 0)) + (lg.shadowBlur || 0) * 2.1;
      const tempMax = Math.max(lg.temperature || 20, ...(lg.heatZones || []).map((z) => z?.temp || 0));
      const heatPad = tempMax > 80 ? Math.min(80, (tempMax - 80) * 0.08) : 0;
      extra = Math.max(extra, shPad, heatPad, 16);
    }
    if (hasActiveWaterDrop(o) && !o.waterDrop?.compareOriginal) {
      extra = Math.max(extra, 22);
    }
    if (o.kind === 'group' && Array.isArray(o.childIds) && doc?.objects) {
      o.childIds.forEach((cid) => visit(doc.objects[cid]));
    }
  };
  objs.forEach(visit);
  return Math.min(extra, Math.max(baseSize * 0.85, 96));
}

/**
 * Rewrites every id="..." and local #id reference (including href, xlink:href, url(#...))
 * inside an SVG subtree so it never collides with <defs> living in the main canvas SVG document.
 */
function scopeSvgPreviewIds(rootNode, prefix) {
  if (!rootNode || !rootNode.querySelectorAll) return;
  const idMap = new Map();
  const withIds = [];
  if (rootNode.hasAttribute?.('id')) withIds.push(rootNode);
  rootNode.querySelectorAll('[id]').forEach((node) => withIds.push(node));

  for (let i = 0; i < withIds.length; i++) {
    const node = withIds[i];
    const oldId = node.getAttribute('id');
    if (!oldId) continue;
    const newId = `${prefix}${oldId}`;
    idMap.set(oldId, newId);
    node.setAttribute('id', newId);
  }
  if (idMap.size === 0) return;

  const replaceRefs = (val) => {
    if (!val || typeof val !== 'string') return val;
    if (val.includes('url(#')) {
      return val.replace(/url\(#([^)\s]+)\)/g, (m, refId) => {
        const mapped = idMap.get(refId);
        return mapped ? `url(#${mapped})` : m;
      });
    }
    if (val.startsWith('#')) {
      const mapped = idMap.get(val.slice(1));
      if (mapped) return `#${mapped}`;
    }
    return val;
  };

  const allNodes = [rootNode, ...rootNode.querySelectorAll('*')];
  for (let i = 0; i < allNodes.length; i++) {
    const node = allNodes[i];
    const attrs = node.attributes;
    if (!attrs) continue;
    for (let j = 0; j < attrs.length; j++) {
      const attr = attrs[j];
      const next = replaceRefs(attr.value);
      if (next !== attr.value) {
        if (attr.namespaceURI) {
          node.setAttributeNS(attr.namespaceURI, attr.name, next);
        } else {
          node.setAttribute(attr.name, next);
        }
      }
    }
  }
}

/**
 * Walks the layer tree recursively in exact z-order, honoring visibility, opacity, blend mode,
 * and nested child layers — matching the main canvas renderer.
 */
function collectOrderedArtboardEntries(doc, artboard) {
  const result = [];
  const layerMap = new Map();
  (doc.layers || []).forEach((l) => {
    if (l) layerMap.set(l.id, l);
  });

  const visitLayer = (layer, parentOpacity = 1, parentBlend = 'normal') => {
    if (!layer || layer.visible === false) return;
    if (layer.artboardId && artboard?.id && layer.artboardId !== artboard.id) return;
    const layerOpacity = parentOpacity * (layer.opacity !== undefined ? layer.opacity : 1);
    const layerBlendMode = layer.blendMode && layer.blendMode !== 'normal' ? layer.blendMode : parentBlend;
    const ids = layer.objectIds || [];
    for (let i = 0; i < ids.length; i++) {
      const obj = doc.objects?.[ids[i]];
      if (!obj || obj.visible === false || obj.parentId !== null || obj.kind === 'light') continue;
      if (artboard?.id && obj.artboardId && obj.artboardId !== artboard.id) continue;
      result.push({
        obj,
        layerOpacity,
        layerBlendMode,
      });
    }
    const cids = layer.childLayerIds || [];
    for (let i = 0; i < cids.length; i++) {
      visitLayer(layerMap.get(cids[i]), layerOpacity, layerBlendMode);
    }
  };

  (doc.layers || []).filter((l) => !l?.parentLayerId).forEach((l) => visitLayer(l));
  return result;
}

function buildObjectVisualSig(o, doc, seen = new Set()) {
  if (!o || seen.has(o.id)) return '';
  seen.add(o.id);
  const adgs = o.fill?.adgs;
  const stops = o.fill?.gradientStops || [];
  const subKey = o.subpaths?.length
    ? o.subpaths.map((sp) => (sp.anchors || []).map((a) => `${Math.round(a.x)},${Math.round(a.y)}`).join(';')).join('|')
    : (o.anchors || []).map((a) => `${Math.round(a.x)},${Math.round(a.y)}`).join(';');
  const childSig = o.kind === 'group' && Array.isArray(o.childIds)
    ? o.childIds.map((cid) => buildObjectVisualSig(doc.objects?.[cid], doc, seen)).join('^')
    : '';
  return [
    o.id,
    o.visible ? 1 : 0,
    o.name || '',
    o.opacity ?? 1,
    o.blendMode || 'normal',
    o.fillRule || '',
    o.clipMaskId || '',
    o.opacityMaskId || '',
    o.clipMaskConfig ? JSON.stringify(o.clipMaskConfig) : '',
    o.opacityMaskConfig ? JSON.stringify(o.opacityMaskConfig) : '',
    JSON.stringify(o.transform),
    o.fill?.type || '',
    o.fill?.color || '',
    o.fill?.opacity ?? 1,
    o.fill?.gradientAngle ?? 0,
    stops.map((s) => `${s.color}${s.offset}${s.opacity}`).join(','),
    JSON.stringify(o.stroke),
    adgs ? JSON.stringify({ ...adgs, refAnchors: undefined }) : '',
    o.liquidGlass ? JSON.stringify(o.liquidGlass) : '',
    o.waterDrop ? JSON.stringify(o.waterDrop) : '',
    o.effects?.length ? JSON.stringify(o.effects) : '',
    o.text ? JSON.stringify(o.text) : '',
    o.light ? JSON.stringify(o.light) : '',
    o.svgMeta?.filterId || '',
    subKey,
    childSig,
  ].join('~');
}

function buildLightingContextForObject(targetObj, lightingMetaMap) {
  const stages = [];
  let glassZ = Infinity;
  if (lightingMetaMap && lightingMetaMap.size > 0) {
    lightingMetaMap.forEach((stage, artId) => {
      if (targetObj?.artboardId && artId !== targetObj.artboardId) return;
      stages.push(stage);
      if (stage.glassZById && targetObj?.id && stage.glassZById[targetObj.id] !== undefined) {
        glassZ = stage.glassZById[targetObj.id];
      }
    });
  }
  return { lightingStages: stages, glassZ };
}

function hasVisibleLightsOnArtboard(doc, artboard) {
  if (!doc?.objects) return false;
  for (const id of Object.keys(doc.objects)) {
    const o = doc.objects[id];
    if (o && o.kind === 'light' && o.visible !== false && (!o.artboardId || o.artboardId === artboard?.id)) {
      return true;
    }
  }
  return false;
}

export function createStickyObjectPreview() {
  let mode = readPref(STORAGE_MODE, 'artboard') === 'object' ? 'object' : 'artboard';
  let collapsed = readPref(STORAGE_COLLAPSED, 'false') === 'true';
  let exactCrop = readPref(STORAGE_EXACT, 'true') !== 'false';
  let lastRenderSig = '';
  let renderSeq = 0;
  let lastContext = null;

  const titleLabel = el('span', {
    style: {
      fontSize: '10.5px',
      fontWeight: '600',
      overflow: 'hidden',
      textOverflow: 'ellipsis',
      whiteSpace: 'nowrap',
      flex: '1',
      minWidth: '0',
    },
  }, 'Preview');

  const sizeBadge = el('span', {
    className: 'font-mono-num',
    style: {
      fontSize: '10px',
      opacity: '0.78',
      whiteSpace: 'nowrap',
      flexShrink: '0',
    },
  }, '');

  const btnObj = el('button', {
    type: 'button',
    title: 'Mostrar somente o objeto selecionado com todos os seus efeitos',
    style: {
      fontSize: '10px',
      padding: '2px 6px',
      borderRadius: '4px',
      border: '1px solid transparent',
      cursor: 'pointer',
      background: 'transparent',
      color: 'inherit',
    },
    onClick: () => {
      mode = 'object';
      writePref(STORAGE_MODE, mode);
      lastRenderSig = '';
      if (lastContext) update(lastContext.doc, lastContext.selectedObjs, lastContext.activeArtboardId);
    },
  }, 'Objeto');

  const btnCrop = el('button', {
    type: 'button',
    title: 'Mostrar recorte da prancheta com o tamanho exato do objeto, fundo, luzes e refração',
    style: {
      fontSize: '10px',
      padding: '2px 6px',
      borderRadius: '4px',
      border: '1px solid transparent',
      cursor: 'pointer',
      background: 'transparent',
      color: 'inherit',
    },
    onClick: () => {
      mode = 'artboard';
      writePref(STORAGE_MODE, mode);
      lastRenderSig = '';
      if (lastContext) update(lastContext.doc, lastContext.selectedObjs, lastContext.activeArtboardId);
    },
  }, 'Recorte');

  const btnMargin = el('button', {
    type: 'button',
    title: 'Alternar entre recorte exato (0px) e margem para sombras/brilhos externos',
    style: {
      fontSize: '10px',
      padding: '2px 5px',
      borderRadius: '4px',
      border: '1px solid rgba(255,255,255,0.14)',
      cursor: 'pointer',
      background: 'transparent',
      color: 'inherit',
    },
    onClick: () => {
      exactCrop = !exactCrop;
      writePref(STORAGE_EXACT, exactCrop);
      lastRenderSig = '';
      if (lastContext) update(lastContext.doc, lastContext.selectedObjs, lastContext.activeArtboardId);
    },
  }, 'Exato');

  const btnCollapse = el('button', {
    type: 'button',
    title: 'Minimizar / expandir visualização fixa',
    style: {
      width: '20px',
      height: '20px',
      padding: '0',
      borderRadius: '4px',
      border: 'none',
      background: 'transparent',
      color: 'inherit',
      cursor: 'pointer',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      opacity: '0.85',
    },
    onClick: () => {
      collapsed = !collapsed;
      writePref(STORAGE_COLLAPSED, collapsed);
      syncChrome();
      if (!collapsed && lastContext) {
        lastRenderSig = '';
        update(lastContext.doc, lastContext.selectedObjs, lastContext.activeArtboardId);
      }
    },
  }, '▾');

  const header = el(
    'div',
    {
      style: {
        display: 'flex',
        alignItems: 'center',
        gap: '6px',
        padding: '4px 8px',
        borderBottom: '1px solid rgba(255,255,255,0.08)',
        minHeight: '28px',
      },
    },
    [titleLabel, sizeBadge, btnCollapse]
  );

  const stage = el('div', {
    style: {
      position: 'relative',
      height: '124px',
      width: '100%',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      overflow: 'hidden',
      background: CHECKER_BG,
    },
  });

  const controlsRow = el(
    'div',
    {
      style: {
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '4px',
        padding: '4px 8px',
        borderTop: '1px solid rgba(255,255,255,0.08)',
      },
    },
    [
      el('div', { style: { display: 'flex', gap: '3px' } }, [btnObj, btnCrop]),
      btnMargin,
    ]
  );

  const root = el(
    'div',
    {
      'data-props-sticky-preview': 'true',
      style: {
        display: 'none',
        flexDirection: 'column',
        flexShrink: '0',
        borderBottom: '1px solid rgba(255,255,255,0.12)',
        background: 'var(--bg-panel, #1E2028)',
        zIndex: '4',
      },
    },
    [header, stage, controlsRow]
  );

  function syncChrome() {
    const activeStyle = (isActive) =>
      isActive
        ? { background: 'rgba(135,82,252,0.28)', borderColor: 'rgba(135,82,252,0.65)', color: '#fff', fontWeight: '600' }
        : { background: 'transparent', borderColor: 'rgba(255,255,255,0.1)', color: 'inherit', fontWeight: '400' };
    Object.assign(btnObj.style, activeStyle(mode === 'object'));
    Object.assign(btnCrop.style, activeStyle(mode === 'artboard'));
    btnMargin.textContent = exactCrop ? 'Exato' : 'Margem';
    Object.assign(btnMargin.style, activeStyle(!exactCrop));
    stage.style.display = collapsed ? 'none' : 'flex';
    controlsRow.style.display = collapsed ? 'none' : 'flex';
    btnCollapse.textContent = collapsed ? '▸' : '▾';
  }

  function update(doc, selectedObjs, activeArtboardId = null) {
    lastContext = { doc, selectedObjs, activeArtboardId };
    if (!doc || !Array.isArray(selectedObjs) || selectedObjs.length === 0) {
      root.style.display = 'none';
      lastRenderSig = '';
      return;
    }

    root.style.display = 'flex';
    syncChrome();

    const primary = selectedObjs[0];
    const artboard =
      (doc.artboards || []).find((a) => a.id === (primary?.artboardId || activeArtboardId)) ||
      (doc.artboards || [])[0] ||
      { id: 'ab_fallback', x: 0, y: 0, width: 800, height: 600, background: '#1E2028' };

    const abX = artboard.x || 0;
    const abY = artboard.y || 0;
    const box = computeSelectionWorldBox(selectedObjs, doc);

    titleLabel.textContent =
      selectedObjs.length === 1
        ? primary.name || 'Objeto'
        : `${selectedObjs.length} objetos`;
    sizeBadge.textContent = `${Math.round(box.width)} × ${Math.round(box.height)} px`;

    if (collapsed) return;

    const pad = exactCrop
      ? 0
      : computeEffectOverflowMargin(selectedObjs, doc, Math.max(box.width, box.height));
    const vbX = box.minX - pad;
    const vbY = box.minY - pad;
    const vbW = Math.max(1, box.width + pad * 2);
    const vbH = Math.max(1, box.height + pad * 2);
    const cropAabb = { minX: vbX, minY: vbY, maxX: vbX + vbW, maxY: vbY + vbH, width: vbW, height: vbH };

    const hasLights = hasVisibleLightsOnArtboard(doc, artboard);
    const orderedEntries = mode === 'artboard' ? collectOrderedArtboardEntries(doc, artboard) : [];
    const overlappingEntries = mode === 'artboard'
      ? orderedEntries.filter((entry) => {
          const roBox = computeObjectWorldAabb(entry.obj, doc, 0, 0, 32);
          return aabbOverlaps(roBox, cropAabb, 120);
        })
      : [];

    // Signature covers selected objects, overlapping backdrop objects (for Liquid Glass/Water Drop refraction),
    // and artboard lights so editing ANY related layer updates the preview immediately.
    const selSig = selectedObjs.map((o) => buildObjectVisualSig(o, doc)).join('||');
    const bgSig = mode === 'artboard'
      ? overlappingEntries.map((e) => `${e.layerOpacity}:${e.layerBlendMode}:${buildObjectVisualSig(e.obj, doc)}`).join('##')
      : '';
    const lightSig = hasLights
      ? Object.values(doc.objects || {})
          .filter((o) => o && o.kind === 'light' && o.visible !== false && (!o.artboardId || o.artboardId === artboard.id))
          .map((o) => buildObjectVisualSig(o, doc))
          .join('%%')
      : '';
    const sig = `${mode}|${exactCrop ? 1 : 0}|${artboard.id}:${abX}:${abY}:${artboard.width}:${artboard.height}:${artboard.background}|${selSig}|${bgSig}|${lightSig}`;
    if (sig === lastRenderSig) return;
    lastRenderSig = sig;

    const prefix = `pprev_${++renderSeq}_`;
    const svg = svgEl('svg', {
      xmlns: 'http://www.w3.org/2000/svg',
      viewBox: `${vbX.toFixed(2)} ${vbY.toFixed(2)} ${vbW.toFixed(2)} ${vbH.toFixed(2)}`,
      preserveAspectRatio: 'xMidYMid meet',
      style: {
        width: '100%',
        height: '100%',
        display: 'block',
        maxWidth: '100%',
        maxHeight: '100%',
      },
    });

    // Build real 2D lighting DOM in world coordinates so Liquid Glass & scene receive true lighting & caustics
    let lightingG = null;
    let lightingMetaMap = null;
    if (hasLights) {
      lightingG = svgEl('g', { 'data-preview-lighting': 'true', style: { pointerEvents: 'none' } });
      try {
        renderArtboardLightingDom(lightingG, doc, [artboard]);
        lightingMetaMap = getLightingDomMetaMap(lightingG);
      } catch {
        lightingG = null;
        lightingMetaMap = null;
      }
    }

    stage.style.background = mode === 'artboard' ? 'rgba(0,0,0,0.28)' : CHECKER_BG;

    if (mode === 'artboard') {
      // Exact artboard background in world coordinates
      svg.appendChild(
        svgEl('rect', {
          x: abX,
          y: abY,
          width: artboard.width || 800,
          height: artboard.height || 600,
          fill: artboard.background || '#1E2028',
        })
      );

      // Render every overlapping root object in real z-order with full Liquid Glass / Water Drop backdrop wiring
      const priorEntries = [];
      for (let i = 0; i < overlappingEntries.length; i++) {
        const entry = overlappingEntries[i];
        const ro = entry.obj;
        const usesLg = hasLiquidGlassInSubtree(ro, doc);
        const usesWd = hasWaterDropInSubtree(ro, doc);

        let lgBackdrop = null;
        if (usesLg || usesWd) {
          const { lightingStages, glassZ } = buildLightingContextForObject(ro, lightingMetaMap);
          lgBackdrop = {
            artboards: [artboard],
            priorEntries: priorEntries.slice(),
            lightingStages,
            glassZ,
            rootOffsetX: 0,
            rootOffsetY: 0,
            canvasBgColor: artboard.background || '#1E2028',
          };
        }

        const node = buildSvgObjectNode(ro, doc, {}, {
          offsetX: 0,
          offsetY: 0,
          lowComplexity: false,
          sceneNodeId: `sc_obj_${ro.id}`,
          lgBackdrop,
          lgRenderMode: 'svg',
        });

        if (node) {
          node.style.pointerEvents = 'none';
          const needsLayerWrap = (entry.layerOpacity !== undefined && entry.layerOpacity < 0.9999)
            || (entry.layerBlendMode && entry.layerBlendMode !== 'normal');
          if (needsLayerWrap) {
            svg.appendChild(
              svgEl(
                'g',
                {
                  opacity: entry.layerOpacity ?? 1,
                  style: entry.layerBlendMode && entry.layerBlendMode !== 'normal'
                    ? { mixBlendMode: entry.layerBlendMode, pointerEvents: 'none' }
                    : { pointerEvents: 'none' },
                },
                [node]
              )
            );
          } else {
            svg.appendChild(node);
          }
        }

        // Register prior entry for subsequent Liquid Glass / Water Drop objects using flat proxies to avoid O(2^N) recursion
        const flatNodeId = hasActiveLiquidGlass(ro)
          ? `sc_lgflat_${ro.id}`
          : (hasActiveWaterDrop(ro) && !ro.waterDrop?.compareOriginal ? `sc_wdflat_${ro.id}` : undefined);
        priorEntries.push({
          nodeId: `sc_obj_${ro.id}`,
          flatNodeId,
          layerOpacity: entry.layerOpacity,
          layerBlendMode: entry.layerBlendMode,
        });
      }

      if (lightingG && lightingG.childNodes.length > 0) {
        svg.appendChild(lightingG);
      }
    } else {
      // Isolated object mode: preserve ALL effects (Liquid Glass, Water Drop, ADGS, shadows, glows, blur, masks, blend modes)
      for (let i = 0; i < selectedObjs.length; i++) {
        const so = selectedObjs[i];
        const usesLg = hasLiquidGlassInSubtree(so, doc);
        const usesWd = hasWaterDropInSubtree(so, doc);
        let lgBackdrop = null;
        if (usesLg || usesWd) {
          const { lightingStages, glassZ } = buildLightingContextForObject(so, lightingMetaMap);
          lgBackdrop = {
            artboards: [],
            priorEntries: [],
            lightingStages,
            glassZ,
            rootOffsetX: 0,
            rootOffsetY: 0,
            canvasBgColor: 'rgba(255,255,255,0.08)',
          };
        }

        const node = buildSvgObjectNode(so, doc, {}, {
          offsetX: 0,
          offsetY: 0,
          lowComplexity: false,
          sceneNodeId: `sc_obj_${so.id}`,
          lgBackdrop,
          lgRenderMode: 'svg',
        });

        if (node) {
          node.style.pointerEvents = 'none';
          // If the selected object is a child inside a group, wrap it with its ancestor transform so it aligns with world viewBox
          if (so.parentId && doc.objects?.[so.parentId]) {
            const parentMat = computeCumulativeWorldMatrix(doc.objects[so.parentId], doc, 0, 0);
            svg.appendChild(svgEl('g', { transform: formatSvgMatrix(parentMat, 5), style: { pointerEvents: 'none' } }, [node]));
          } else {
            svg.appendChild(node);
          }
        }
      }

      if (lightingG && lightingG.childNodes.length > 0) {
        // Keep lighting defs available when selected glass refracts 2D lights
        const defsHolder = svgEl('defs', {}, []);
        lightingG.querySelectorAll('defs > *').forEach((child) => defsHolder.appendChild(child.cloneNode(true)));
        if (defsHolder.childNodes.length > 0) svg.appendChild(defsHolder);
      }
    }

    // Always isolate preview <defs>, filters, clipPaths, masks, gradients & <use> IDs from the main canvas SVG
    scopeSvgPreviewIds(svg, prefix);

    // Subtle hairline outline indicating exact object bounds when margin is active
    if (!exactCrop) {
      svg.appendChild(
        svgEl('rect', {
          x: box.minX,
          y: box.minY,
          width: box.width,
          height: box.height,
          fill: 'none',
          stroke: 'rgba(135,82,252,0.55)',
          'stroke-width': Math.max(vbW, vbH) * 0.008,
          'stroke-dasharray': `${(Math.max(vbW, vbH) * 0.025).toFixed(2)} ${(Math.max(vbW, vbH) * 0.018).toFixed(2)}`,
          'pointer-events': 'none',
        })
      );
    }

    stage.innerHTML = '';
    stage.appendChild(svg);
  }

  return {
    el: root,
    update,
    invalidate: () => {
      lastRenderSig = '';
    },
  };
}
