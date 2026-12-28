/**
 * Live interactive Hybrid SVG + WebGL2/Canvas2D Stage for the Animation Studio.
 * Uses the exact same rendering pipeline as the main editor (svgCanvas.js):
 * - Recursive layer traversal with opacity, blendMode, template dimming & nested visibility
 * - 2D Lighting DOM composer (renderArtboardLightingDom + getLightingDomMetaMap)
 * - Per-object lgBackdrop (priorEntries, lightingStages, glassZ) for Water Drops & SVG Liquid Glass
 * - Hybrid LiquidGlassRendererManager (WebGL2 GPU / Canvas 2D / SVG) overlay + upper objects mirror
 * - Namespaced SVG IDs inside the stage so <use>/url(#...) never collide with the hidden main editor
 */

import { el, svgEl } from '../core/dom.js';
import { icon } from '../ui/icons.js';
import { buildSvgObjectNode, computeObjectTransformString } from '../renderer/svgObjectNode.js';
import { getArtboardObjects } from '../document/artboardEngine.js';
import { hasActiveLiquidGlass } from '../geometry/liquidGlassEngine.js';
import { hasActiveWaterDrop } from '../geometry/waterDropEngine.js';
import {
  getLightingDomMetaMap,
  getVisibleLightsForArtboard,
  renderArtboardLightingDom,
} from '../renderer/lightingSvgComposer.js';
import { LiquidGlassRendererManager } from '../renderer/liquidGlassRendererManager.js';
import { formatPathDReadable, svgPathToSubpaths } from '../geometry/pathParser.js';
import { formatSubpathsToD } from './animationEngine.js';

const STAGE_ID_PREFIX = 'animst_';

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

function buildLightingStageContextForObj(targetObj, lightingMetaMap) {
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

/**
 * Prefixes IDs and internal url(#...) / href="#..." references inside a detached/isolated
 * SVG subtree so the Animator stage never collides with the hidden main editor SVG in document order.
 */
function namespaceSvgSubtreeIds(rootEl, prefix = STAGE_ID_PREFIX, externalIdMap = null) {
  if (!rootEl || typeof rootEl.querySelectorAll !== 'function') return new Map();
  const idMap = new Map(externalIdMap || []);
  const withIds = rootEl.querySelectorAll('[id]');
  for (let i = 0; i < withIds.length; i++) {
    const node = withIds[i];
    const oldId = node.getAttribute('id');
    if (!oldId || oldId.startsWith(prefix)) continue;
    const newId = `${prefix}${oldId}`;
    idMap.set(oldId, newId);
    node.setAttribute('id', newId);
  }
  if (idMap.size === 0) return idMap;

  const rewriteRefStr = (val) => {
    if (!val || (!val.includes('url(#') && !val.startsWith('#'))) return val;
    if (val.startsWith('#')) {
      const target = val.slice(1);
      return idMap.has(target) ? `#${idMap.get(target)}` : val;
    }
    return val.replace(/url\(#([^)]+)\)/g, (m, refId) => (idMap.has(refId) ? `url(#${idMap.get(refId)})` : m));
  };

  const allNodes = [rootEl, ...rootEl.querySelectorAll('*')];
  const refAttrs = ['fill', 'stroke', 'filter', 'clip-path', 'mask', 'marker-start', 'marker-mid', 'marker-end', 'href', 'xlink:href'];
  for (let i = 0; i < allNodes.length; i++) {
    const node = allNodes[i];
    for (let j = 0; j < refAttrs.length; j++) {
      const attr = refAttrs[j];
      const v = node.getAttribute?.(attr);
      if (v) {
        const nextV = rewriteRefStr(v);
        if (nextV !== v) node.setAttribute(attr, nextV);
      }
    }
    const styleVal = node.getAttribute?.('style');
    if (styleVal && styleVal.includes('url(#')) {
      const nextStyle = rewriteRefStr(styleVal);
      if (nextStyle !== styleVal) node.setAttribute('style', nextStyle);
    }
  }
  return idMap;
}

/**
 * Returns object IDs belonging to `artboardId` in real visual render order (bottom -> top),
 * walking root layers & nested child layers recursively.
 */
export function getOrderedRootObjectIds(doc, artboardId, { includeHiddenLayers = false } = {}) {
  const seen = new Set();
  const ordered = [];
  const artIds = new Set(getArtboardObjects(doc, artboardId).map((o) => o.id));
  const layerMap = new Map((doc?.layers || []).map((l) => [l.id, l]));

  const visitLayer = (layer) => {
    if (!layer) return;
    if (!includeHiddenLayers && layer.visible === false) return;
    (layer.objectIds || []).forEach((oid) => {
      const obj = doc.objects?.[oid];
      if (!obj || obj.parentId || !artIds.has(oid) || seen.has(oid)) return;
      seen.add(oid);
      ordered.push(oid);
    });
    (layer.childLayerIds || []).forEach((cid) => visitLayer(layerMap.get(cid)));
  };

  (doc?.layers || [])
    .filter((l) => !l.parentLayerId)
    .forEach((l) => visitLayer(l));

  // Fallback for any object on the artboard missing from layer.objectIds
  artIds.forEach((oid) => {
    const obj = doc.objects?.[oid];
    if (!obj || obj.parentId || seen.has(oid)) return;
    seen.add(oid);
    ordered.push(oid);
  });

  return ordered;
}

/**
 * Returns ALL objects on the artboard (root + grouped children) in visual render order (bottom -> top).
 */
export function getOrderedArtboardObjects(doc, artboardId) {
  const seen = new Set();
  const ordered = [];
  const artIds = new Set(getArtboardObjects(doc, artboardId).map((o) => o.id));
  const layerMap = new Map((doc?.layers || []).map((l) => [l.id, l]));

  const pushObjAndChildren = (obj) => {
    if (!obj || !artIds.has(obj.id) || seen.has(obj.id)) return;
    seen.add(obj.id);
    if (obj.kind === 'group' && Array.isArray(obj.childIds)) {
      obj.childIds.forEach((cid) => pushObjAndChildren(doc.objects?.[cid]));
    }
    ordered.push(obj);
  };

  const visitLayer = (layer) => {
    if (!layer) return;
    (layer.objectIds || []).forEach((oid) => {
      const obj = doc.objects?.[oid];
      if (!obj || obj.parentId) return;
      pushObjAndChildren(obj);
    });
    (layer.childLayerIds || []).forEach((cid) => visitLayer(layerMap.get(cid)));
  };

  (doc?.layers || [])
    .filter((l) => !l.parentLayerId)
    .forEach((l) => visitLayer(l));

  // Fallback for any remaining objects
  artIds.forEach((oid) => {
    if (!seen.has(oid) && doc.objects?.[oid]) ordered.push(doc.objects[oid]);
  });

  return ordered;
}

function applyAnimatedScaleToNode(node, obj) {
  if (!node || !obj?.transform) return;
  const sx = Number(obj.transform.scaleX ?? 1);
  const sy = Number(obj.transform.scaleY ?? 1);
  if (Math.abs(sx - 1) < 1e-4 && Math.abs(sy - 1) < 1e-4) return;
  const w = obj.transform.width || 0;
  const h = obj.transform.height || 0;
  const px = w * (obj.transform.pivotX ?? 0.5);
  const py = h * (obj.transform.pivotY ?? 0.5);
  const cur = node.getAttribute('transform') || '';
  node.setAttribute('transform', `${cur} translate(${px}, ${py}) scale(${sx}, ${sy}) translate(${-px}, ${-py})`.trim());
}

export function createAnimationStage({
  onSelectObject,
  onEditPathD,
  onToggleVertexMode,
  onSelectVertex,
  lgRenderMode = 'auto',
}) {
  const root = el('div', { className: 'anim-stage-shell' });
  const stageFrame = el('div', { className: 'anim-stage-frame' });

  const svg = svgEl('svg', {
    class: 'anim-stage-svg',
    preserveAspectRatio: 'xMidYMid meet',
    role: 'img',
    'aria-label': 'Palco de pré-visualização da animação',
  });
  const stageDefs = svgEl('defs', {});
  const bgRect = svgEl('rect', { class: 'anim-stage-bg', x: 0, y: 0, width: 1080, height: 1080, fill: '#FFFFFF' });
  const objectsLayer = svgEl('g', { class: 'anim-stage-objects' });
  const lightingLayer = svgEl('g', { class: 'anim-stage-lighting', 'pointer-events': 'none' });
  svg.append(stageDefs, bgRect, objectsLayer, lightingLayer);

  const lgCanvas = el('canvas', {
    className: 'anim-stage-lg-canvas',
    style: { display: 'none' },
  });

  const upperSvg = svgEl('svg', {
    class: 'anim-stage-upper-svg',
    preserveAspectRatio: 'xMidYMid meet',
    'aria-hidden': 'true',
    style: { display: 'none' },
  });
  const upperLayersG = svgEl('g', { class: 'anim-stage-upper-layers' });
  upperSvg.append(upperLayersG);

  const overlaySvg = svgEl('svg', {
    class: 'anim-stage-overlay-svg',
    preserveAspectRatio: 'xMidYMid meet',
    'aria-hidden': 'true',
  });
  const overlayLayer = svgEl('g', { class: 'anim-stage-overlay', 'pointer-events': 'none' });
  overlaySvg.append(overlayLayer);

  const emptyState = el('div', { class: 'anim-stage-empty', style: { display: 'none' } }, [
    icon('layers', 28),
    el('p', { className: 'anim-stage-empty-title' }, 'Prancheta sem objetos'),
    el('p', { className: 'anim-stage-empty-sub' }, 'Adicione formas, textos ou camadas no editor para animar aqui.'),
  ]);

  const vertexToggleBtn = el(
    'button',
    {
      type: 'button',
      className: 'anim-stage-vertex-toggle',
      'aria-pressed': 'false',
      title: 'Arraste vértices e alças diretamente no palco para animar o path (d)',
      style: { display: 'none' },
      onPointerDown: (e) => e.stopPropagation(),
      onClick: (e) => {
        e.stopPropagation();
        onToggleVertexMode?.();
      },
    },
    [icon('nodeSelect', 14), el('span', {}, 'Vértices')]
  );

  stageFrame.append(svg, lgCanvas, upperSvg, overlaySvg, vertexToggleBtn, emptyState);
  root.append(stageFrame);

  let lgRendererManager = null;
  let lastDoc = null;
  let lastArtboard = null;
  let lastLowComplexity = false;
  let lastHasGpuGlass = false;
  let backdropWaiters = [];
  let activeVertexDrag = null;

  const flushBackdropWaiters = () => {
    if (backdropWaiters.length === 0) return;
    const list = backdropWaiters;
    backdropWaiters = [];
    for (let i = 0; i < list.length; i++) list[i]();
  };

  const initLgManager = () => {
    if (lgRendererManager || typeof document === 'undefined') return lgRendererManager;
    try {
      lgRendererManager = new LiquidGlassRendererManager(lgCanvas, () => {
        drawGpuFrameNow(lastLowComplexity);
        flushBackdropWaiters();
      });
      lgRendererManager.setMode(lgRenderMode || 'auto');
    } catch {
      lgRendererManager = null;
    }
    return lgRendererManager;
  };

  function drawGpuFrameNow(lowComplexity = false) {
    if (!lgRendererManager || !lastHasGpuGlass || !lastDoc || !lastArtboard) return;
    if (!lgRendererManager.isGpuOrCanvasActive()) return;
    const rect = stageFrame.getBoundingClientRect();
    const vpW = Math.max(1, Math.round(rect.width));
    const vpH = Math.max(1, Math.round(rect.height));
    const artW = Math.max(1, Number(lastArtboard.width) || 1080);
    const artX = Number(lastArtboard.x) || 0;
    const artY = Number(lastArtboard.y) || 0;
    const zoom = vpW / artW;
    const pan = { x: -artX * zoom, y: -artY * zoom };
    lgRendererManager.drawFrame({
      doc: lastDoc,
      viewportW: vpW,
      viewportH: vpH,
      pan,
      zoom,
      lowComplexity,
      canvasBgColor: lastArtboard.background || '#FFFFFF',
    });
  }

  let resizeObserver = null;
  if (typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(() => {
      if (lastHasGpuGlass) drawGpuFrameNow(false);
    });
    resizeObserver.observe(stageFrame);
  }

  function syncUpperObjectsMirror(plan, doc, artboard) {
    upperLayersG.replaceChildren();
    if (!plan || !plan.hasGlass || !lgRendererManager?.isGpuOrCanvasActive()) {
      upperSvg.style.display = 'none';
      return;
    }
    const topIds = plan.topIds || new Set();
    if (topIds.size === 0) {
      upperSvg.style.display = 'none';
      return;
    }

    const artX = Number(artboard.x) || 0;
    const artY = Number(artboard.y) || 0;
    const w = Math.max(1, Number(artboard.width) || 1080);
    const h = Math.max(1, Number(artboard.height) || 1080);
    upperSvg.setAttribute('viewBox', `${artX} ${artY} ${w} ${h}`);

    let hasAny = false;
    const orderedIds = getOrderedRootObjectIds(doc, artboard.id);
    orderedIds.forEach((oid) => {
      if (!topIds.has(oid)) return;
      const srcNode = objectsLayer.querySelector(`[data-anim-oid="${oid}"]`);
      if (!srcNode) return;
      const clone = srcNode.cloneNode(true);
      clone.removeAttribute('id');
      upperLayersG.appendChild(clone);
      hasAny = true;
    });

    upperSvg.style.display = hasAny ? 'block' : 'none';
  }

  function endActiveVertexDrag(commit = true) {
    if (!activeVertexDrag) return;
    const drag = activeVertexDrag;
    activeVertexDrag = null;
    window.removeEventListener('pointermove', handleVertexPointerMove);
    window.removeEventListener('pointerup', handleVertexPointerUp);
    window.removeEventListener('pointercancel', handleVertexPointerCancel);
    if (commit && drag.moved && drag.lastD) {
      onEditPathD?.(drag.objId, drag.lastD, true);
    }
  }

  function handleVertexPointerMove(e) {
    const drag = activeVertexDrag;
    if (!drag || e.pointerId !== drag.pointerId) return;
    e.preventDefault();
    const pt = overlaySvg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    const local = drag.invCtm ? pt.matrixTransform(drag.invCtm) : { x: e.clientX, y: e.clientY };
    const nx = Math.round(local.x * 10) / 10;
    const ny = Math.round(local.y * 10) / 10;
    const sp = drag.subpaths[drag.subpathIndex];
    const anc = sp?.anchors?.[drag.anchorIndex];
    if (!anc) return;

    if (drag.kind === 'anchor') {
      const dx = nx - anc.x;
      const dy = ny - anc.y;
      if (Math.abs(dx) < 1e-4 && Math.abs(dy) < 1e-4) return;
      anc.x = nx;
      anc.y = ny;
      if (anc.inHandle) {
        anc.inHandle.x = Math.round((anc.inHandle.x + dx) * 10) / 10;
        anc.inHandle.y = Math.round((anc.inHandle.y + dy) * 10) / 10;
      }
      if (anc.outHandle) {
        anc.outHandle.x = Math.round((anc.outHandle.x + dx) * 10) / 10;
        anc.outHandle.y = Math.round((anc.outHandle.y + dy) * 10) / 10;
      }
    } else if (drag.kind === 'inHandle' && anc.inHandle) {
      anc.inHandle.x = nx;
      anc.inHandle.y = ny;
    } else if (drag.kind === 'outHandle' && anc.outHandle) {
      anc.outHandle.x = nx;
      anc.outHandle.y = ny;
    } else {
      return;
    }

    drag.moved = true;
    const nextD = formatSubpathsToD(drag.subpaths, 2);
    drag.lastD = nextD;
    onEditPathD?.(drag.objId, nextD, false);
  }

  function handleVertexPointerUp(e) {
    if (!activeVertexDrag || e.pointerId !== activeVertexDrag.pointerId) return;
    endActiveVertexDrag(true);
  }

  function handleVertexPointerCancel(e) {
    if (!activeVertexDrag || e.pointerId !== activeVertexDrag.pointerId) return;
    endActiveVertexDrag(true);
  }

  function renderFrame({
    doc,
    artboard,
    selectedObjectId,
    showSelectionOutline = true,
    isPlaying = false,
    vertexEditMode = false,
    activeVertexRef = null,
  }) {
    if (!doc || !artboard) {
      lastDoc = null;
      lastArtboard = null;
      lastHasGpuGlass = false;
      emptyState.style.display = 'flex';
      svg.style.display = 'none';
      lgCanvas.style.display = 'none';
      upperSvg.style.display = 'none';
      overlaySvg.style.display = 'none';
      vertexToggleBtn.style.display = 'none';
      return;
    }

    lastDoc = doc;
    lastArtboard = artboard;
    lastLowComplexity = Boolean(isPlaying);

    const artX = Number(artboard.x) || 0;
    const artY = Number(artboard.y) || 0;
    const w = Math.max(1, Number(artboard.width) || 1080);
    const h = Math.max(1, Number(artboard.height) || 1080);
    const vb = `${artX} ${artY} ${w} ${h}`;
    svg.setAttribute('viewBox', vb);
    upperSvg.setAttribute('viewBox', vb);
    overlaySvg.setAttribute('viewBox', vb);

    bgRect.setAttribute('x', String(artX));
    bgRect.setAttribute('y', String(artY));
    bgRect.setAttribute('width', String(w));
    bgRect.setAttribute('height', String(h));
    bgRect.setAttribute('fill', artboard.background || '#FFFFFF');

    stageFrame.style.aspectRatio = `${w} / ${h}`;

    // Clip objects to artboard bounds to match main editor export / artboard framing
    const clipId = `${STAGE_ID_PREFIX}artclip_${artboard.id}`;
    stageDefs.replaceChildren(
      svgEl('clipPath', { id: clipId }, [
        svgEl('rect', { x: artX, y: artY, width: w, height: h }),
      ])
    );
    objectsLayer.setAttribute('clip-path', `url(#${clipId})`);

    const artObjs = getArtboardObjects(doc, artboard.id);
    const rootIds = getOrderedRootObjectIds(doc, artboard.id);
    if (rootIds.length === 0) {
      objectsLayer.replaceChildren();
      lightingLayer.replaceChildren();
      upperLayersG.replaceChildren();
      overlayLayer.replaceChildren();
      lgCanvas.style.display = 'none';
      upperSvg.style.display = 'none';
      emptyState.style.display = 'flex';
      svg.style.display = 'none';
      overlaySvg.style.display = 'none';
      lastHasGpuGlass = false;
      return;
    }

    emptyState.style.display = 'none';
    svg.style.display = 'block';
    overlaySvg.style.display = 'block';

    // Detect Liquid Glass, Water Drops & 2D Lights on this artboard
    let hasVisibleGlass = false;
    let hasVisibleLights = false;
    let hasVisibleWaterDrop = false;
    for (let i = 0; i < artObjs.length; i++) {
      const o = artObjs[i];
      if (!o || o.visible === false) continue;
      if (!hasVisibleGlass && hasActiveLiquidGlass(o)) hasVisibleGlass = true;
      if (!hasVisibleLights && o.kind === 'light') hasVisibleLights = true;
      if (!hasVisibleWaterDrop && hasActiveWaterDrop(o) && !o.waterDrop?.compareOriginal) hasVisibleWaterDrop = true;
    }

    const mgr = hasVisibleGlass ? initLgManager() : lgRendererManager;
    const useGpuLg = Boolean(hasVisibleGlass && mgr && mgr.isGpuOrCanvasActive());
    const activeLgMode = useGpuLg ? 'gpu' : 'svg';

    // Render 2D lighting BEFORE glass nodes so glass refraction can sample lightingMetaMap
    let lightingIdMap = null;
    if (hasVisibleLights) {
      renderArtboardLightingDom(lightingLayer, doc, [artboard]);
      const lHost = lightingLayer.querySelector(`[data-lighting-artboard="${artboard.id}"]`);
      if (lHost) {
        const freshMap = namespaceSvgSubtreeIds(lightingLayer, STAGE_ID_PREFIX);
        if (freshMap.size > 0) {
          lHost._illAnimIdMap = freshMap;
          if (lHost._illLgMeta && lHost._illLgMeta.ambientMaskId && freshMap.has(lHost._illLgMeta.ambientMaskId)) {
            lHost._illLgMeta.ambientMaskId = freshMap.get(lHost._illLgMeta.ambientMaskId);
          }
        }
        lightingIdMap = lHost._illAnimIdMap || null;
      }
    } else if (lightingLayer.childNodes.length > 0) {
      lightingLayer.replaceChildren();
    }

    const lightingMetaMap = (hasVisibleGlass || hasVisibleWaterDrop) && hasVisibleLights && !useGpuLg
      ? getLightingDomMetaMap(lightingLayer)
      : null;

    const artIds = new Set(artObjs.map((o) => o.id));
    const layerMap = new Map((doc.layers || []).map((l) => [l.id, l]));
    const priorRootEntries = [];
    const seenRendered = new Set();
    const layersFrag = typeof document !== 'undefined' ? document.createDocumentFragment() : null;
    const renderedLayerEls = [];

    const appendLayerNode = (node) => {
      if (!node) return;
      if (layersFrag) layersFrag.appendChild(node);
      else renderedLayerEls.push(node);
    };

    const buildObjectEntry = (obj, layerOpacity, layerBlendMode) => {
      const oid = obj.id;
      const usesLg = hasLiquidGlassInSubtree(obj, doc);
      const usesWd = hasWaterDropInSubtree(obj, doc);
      const needsBackdrop = usesLg || usesWd;
      const sceneNodeId = obj.kind !== 'light' ? `sc_obj_${oid}` : null;
      const lgStageCtx = needsBackdrop ? buildLightingStageContextForObj(obj, lightingMetaMap) : null;
      const lgBackdrop = (usesWd || (usesLg && !useGpuLg))
        ? {
            artboards: [artboard],
            priorEntries: priorRootEntries.map((e) => ({
              nodeId: e.nodeId,
              flatNodeId: e.flatNodeId,
              layerOpacity: e.layerOpacity,
              layerBlendMode: e.layerBlendMode,
            })),
            lightingStages: lgStageCtx ? lgStageCtx.lightingStages : [],
            glassZ: lgStageCtx ? lgStageCtx.glassZ : Infinity,
            rootOffsetX: 0,
            rootOffsetY: 0,
            canvasBgColor: artboard.background || '#FFFFFF',
          }
        : null;

      const node = buildSvgObjectNode(
        obj,
        doc,
        {
          onPointerDown: (e, clickedId) => {
            e.stopPropagation();
            onSelectObject?.(clickedId);
          },
        },
        {
          offsetX: 0,
          offsetY: 0,
          lowComplexity: Boolean(isPlaying && usesLg && !useGpuLg),
          sceneNodeId,
          lgBackdrop,
          lgRenderMode: usesLg ? activeLgMode : 'svg',
        }
      );

      if (node) {
        node.setAttribute('data-anim-oid', oid);
        applyAnimatedScaleToNode(node, obj);
      }

      if (sceneNodeId && obj.kind !== 'light') {
        const directWdFlat = !usesLg && hasActiveWaterDrop(obj) && !obj.waterDrop?.compareOriginal;
        priorRootEntries.push({
          nodeId: sceneNodeId,
          flatNodeId: usesLg ? `sc_lgflat_${oid}` : (directWdFlat ? `sc_wdflat_${oid}` : undefined),
          layerOpacity,
          layerBlendMode,
        });
      }

      return node;
    };

    const renderLayerRecursive = (layer) => {
      if (!layer || layer.visible === false) return null;
      const layerOpacity = layer.opacity !== undefined ? layer.opacity : 1;
      const layerBlendMode = layer.blendMode && layer.blendMode !== 'normal' ? layer.blendMode : 'normal';
      const blendStyle = layerBlendMode !== 'normal' ? { mixBlendMode: layerBlendMode } : {};
      const lg = svgEl('g', {
        'data-layer-id': layer.id,
        opacity: layer.layerRole === 'template' ? Math.min(layerOpacity, 0.5) : layerOpacity,
        style: blendStyle,
      });

      let hasContent = false;
      (layer.objectIds || []).forEach((oid) => {
        const obj = doc.objects?.[oid];
        if (!obj || obj.parentId || obj.visible === false || !artIds.has(oid) || seenRendered.has(oid)) return;
        seenRendered.add(oid);
        const node = buildObjectEntry(obj, layerOpacity, layerBlendMode);
        if (node) {
          lg.appendChild(node);
          hasContent = true;
        }
      });

      (layer.childLayerIds || []).forEach((cid) => {
        const subG = renderLayerRecursive(layerMap.get(cid));
        if (subG) {
          lg.appendChild(subG);
          hasContent = true;
        }
      });

      return hasContent ? lg : null;
    };

    (doc.layers || [])
      .filter((l) => !l.parentLayerId)
      .forEach((layer) => appendLayerNode(renderLayerRecursive(layer)));

    // Render any orphan artboard objects missing from layer.objectIds
    artIds.forEach((oid) => {
      if (seenRendered.has(oid)) return;
      const obj = doc.objects?.[oid];
      if (!obj || obj.parentId || obj.visible === false) return;
      seenRendered.add(oid);
      appendLayerNode(buildObjectEntry(obj, 1, 'normal'));
    });

    if (layersFrag) {
      objectsLayer.replaceChildren(layersFrag);
    } else {
      objectsLayer.replaceChildren(...renderedLayerEls);
    }

    // Namespace all IDs inside the Animator SVG before syncScene so nothing collides with main editor
    const hasLightOrGlassSvg = hasVisibleLights || hasVisibleGlass || hasVisibleWaterDrop;
    if (hasLightOrGlassSvg) {
      namespaceSvgSubtreeIds(objectsLayer, STAGE_ID_PREFIX, lightingIdMap);
    }

    // Hybrid GPU/Canvas2D Liquid Glass sync & draw (identical to main editor)
    lastHasGpuGlass = Boolean(useGpuLg && mgr);
    if (lastHasGpuGlass) {
      const artLights = hasVisibleLights ? getVisibleLightsForArtboard(doc, artboard) : [];
      const lightSig = artLights
        .map((l) => `${l.id}@${l.transform?.x ?? 0},${l.transform?.y ?? 0},${l.transform?.width ?? 0},${l.transform?.height ?? 0},${l.transform?.rotation ?? 0}:${JSON.stringify(l.light || null)}`)
        .join('|');
      const plan = mgr.syncScene({
        doc,
        artboards: [artboard],
        layersG: objectsLayer,
        lightingG: lightingLayer,
        lightSig,
      });
      syncUpperObjectsMirror(plan, doc, artboard);
      const canvasEl = mgr.getCanvasElement();
      if (canvasEl) canvasEl.style.display = 'block';
      drawGpuFrameNow(Boolean(isPlaying));
    } else {
      upperLayersG.replaceChildren();
      upperSvg.style.display = 'none';
      const canvasEl = mgr?.getCanvasElement?.() || lgCanvas;
      if (canvasEl) canvasEl.style.display = 'none';
    }

    // Selection outline & interactive vertex editing overlay (always visible above objects, lights & GPU glass)
    overlayLayer.replaceChildren();
    const selObj = selectedObjectId ? doc.objects?.[selectedObjectId] : null;
    const canEditVertices = Boolean(!isPlaying && selObj && selObj.artboardId === artboard.id && (selObj.kind === 'path' || selObj.kind === 'shape'));
    vertexToggleBtn.style.display = canEditVertices ? 'inline-flex' : 'none';
    vertexToggleBtn.classList.toggle('is-active', Boolean(canEditVertices && vertexEditMode));
    vertexToggleBtn.setAttribute('aria-pressed', String(Boolean(canEditVertices && vertexEditMode)));

    if (showSelectionOutline && selObj && selObj.artboardId === artboard.id && selObj.transform) {
      const sw = Math.max(1.5, Math.min(w, h) * 0.0035);
      const tr = computeObjectTransformString(selObj, 0, 0);
      const sx = Number(selObj.transform.scaleX ?? 1);
      const sy = Number(selObj.transform.scaleY ?? 1);
      const ow = Math.max(2, selObj.transform.width || 0);
      const oh = Math.max(2, selObj.transform.height || 0);
      const px = ow * (selObj.transform.pivotX ?? 0.5);
      const py = oh * (selObj.transform.pivotY ?? 0.5);
      const fullTr =
        Math.abs(sx - 1) > 1e-4 || Math.abs(sy - 1) > 1e-4
          ? `${tr} translate(${px}, ${py}) scale(${sx}, ${sy}) translate(${-px}, ${-py})`
          : tr;

      if (canEditVertices && vertexEditMode) {
        const dStr = formatPathDReadable(selObj, { precision: 2, worldCoords: false, multiline: false });
        const subpaths = svgPathToSubpaths(dStr).map((sp) => ({
          closed: Boolean(sp.closed),
          anchors: (sp.anchors || []).map((a) => ({
            x: Number(a.x) || 0,
            y: Number(a.y) || 0,
            inHandle: a.inHandle ? { x: Number(a.inHandle.x) || 0, y: Number(a.inHandle.y) || 0 } : null,
            outHandle: a.outHandle ? { x: Number(a.outHandle.x) || 0, y: Number(a.outHandle.y) || 0 } : null,
          })),
        }));

        const vertexGroup = svgEl('g', {
          class: 'anim-vertex-group',
          transform: fullTr,
        });

        const unit = Math.max(2.2, Math.min(w, h) * 0.006);
        const startDrag = (e, kind, subpathIndex, anchorIndex) => {
          e.stopPropagation();
          e.preventDefault();
          const ctm = vertexGroup.getScreenCTM?.();
          const invCtm = ctm ? ctm.inverse() : null;
          onSelectVertex?.({ subpathIndex, anchorIndex });
          activeVertexDrag = {
            pointerId: e.pointerId,
            objId: selObj.id,
            kind,
            subpathIndex,
            anchorIndex,
            invCtm,
            subpaths: subpaths.map((sp) => ({
              closed: sp.closed,
              anchors: sp.anchors.map((a) => ({
                x: a.x,
                y: a.y,
                inHandle: a.inHandle ? { ...a.inHandle } : null,
                outHandle: a.outHandle ? { ...a.outHandle } : null,
              })),
            })),
            moved: false,
            lastD: dStr,
          };
          window.addEventListener('pointermove', handleVertexPointerMove);
          window.addEventListener('pointerup', handleVertexPointerUp);
          window.addEventListener('pointercancel', handleVertexPointerCancel);
        };

        // Crisp live contour outline
        vertexGroup.appendChild(
          svgEl('path', {
            d: dStr,
            fill: 'none',
            stroke: '#2563EB',
            'stroke-width': unit * 0.45,
            'stroke-opacity': '0.82',
            'pointer-events': 'none',
          })
        );

        // Render Bezier handles first so anchor vertices stay on top
        subpaths.forEach((sp, sIdx) => {
          sp.anchors.forEach((anc, aIdx) => {
            ['inHandle', 'outHandle'].forEach((hKey) => {
              const hp = anc[hKey];
              if (!hp) return;
              vertexGroup.appendChild(
                svgEl('line', {
                  x1: anc.x,
                  y1: anc.y,
                  x2: hp.x,
                  y2: hp.y,
                  stroke: '#60A5FA',
                  'stroke-width': unit * 0.35,
                  'pointer-events': 'none',
                })
              );
              const hDot = svgEl('circle', {
                cx: hp.x,
                cy: hp.y,
                r: unit * 0.95,
                fill: '#FFFFFF',
                stroke: '#3B82F6',
                'stroke-width': unit * 0.38,
                class: 'anim-vertex-handle',
                'pointer-events': 'none',
              });
              const hHit = svgEl('circle', {
                cx: hp.x,
                cy: hp.y,
                r: unit * 3.1,
                fill: 'transparent',
                class: 'anim-vertex-hit',
                'pointer-events': 'all',
              });
              hHit.addEventListener('pointerdown', (e) => startDrag(e, hKey, sIdx, aIdx));
              vertexGroup.append(hDot, hHit);
            });
          });
        });

        // Render draggable anchor vertices
        subpaths.forEach((sp, sIdx) => {
          sp.anchors.forEach((anc, aIdx) => {
            const isAct =
              (activeVertexDrag && activeVertexDrag.subpathIndex === sIdx && activeVertexDrag.anchorIndex === aIdx) ||
              (activeVertexRef && activeVertexRef.subpathIndex === sIdx && activeVertexRef.anchorIndex === aIdx);

            const vDot = svgEl('circle', {
              cx: anc.x,
              cy: anc.y,
              r: unit * (isAct ? 1.55 : 1.35),
              fill: isAct ? '#2563EB' : '#FFFFFF',
              stroke: isAct ? '#FFFFFF' : '#2563EB',
              'stroke-width': unit * (isAct ? 0.52 : 0.48),
              class: `anim-vertex-anchor${isAct ? ' is-active' : ''}`,
              'pointer-events': 'none',
            });
            const vHit = svgEl('circle', {
              cx: anc.x,
              cy: anc.y,
              r: unit * 3.6,
              fill: 'transparent',
              class: 'anim-vertex-hit',
              'pointer-events': 'all',
              'aria-label': `Vértice ${aIdx}`,
            });
            vHit.addEventListener('pointerdown', (e) => startDrag(e, 'anchor', sIdx, aIdx));
            vertexGroup.append(vDot, vHit);
          });
        });

        overlayLayer.appendChild(vertexGroup);
      } else {
        const rect = svgEl('rect', {
          x: 0,
          y: 0,
          width: ow,
          height: oh,
          rx: 2,
          fill: 'none',
          stroke: '#2563EB',
          'stroke-width': sw,
          'stroke-dasharray': `${sw * 3.5} ${sw * 2.2}`,
          transform: fullTr,
        });
        overlayLayer.appendChild(rect);
      }
    }
  }

  function awaitBackdropReady(timeoutMs = 160) {
    if (!lastHasGpuGlass || !lgRendererManager?.isGpuOrCanvasActive()) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        window.clearTimeout(timer);
        resolve();
      };
      const timer = window.setTimeout(finish, timeoutMs);
      backdropWaiters.push(finish);
    });
  }

  function getExportSnapshot() {
    const activeGpuCanvas = lgRendererManager?.getCanvasElement?.() || lgCanvas;
    const hasUpperObjects = upperSvg.style.display !== 'none' && upperLayersG.childNodes.length > 0;
    return {
      svg,
      upperSvg: hasUpperObjects ? upperSvg : null,
      hasGpuGlass: lastHasGpuGlass,
      gpuCanvas: lastHasGpuGlass ? activeGpuCanvas : null,
      redrawGpu: () => drawGpuFrameNow(false),
      awaitBackdropReady,
    };
  }

  function destroy() {
    endActiveVertexDrag(false);
    flushBackdropWaiters();
    if (resizeObserver) {
      resizeObserver.disconnect();
      resizeObserver = null;
    }
    if (lgRendererManager) {
      lgRendererManager.destroy();
      lgRendererManager = null;
    }
    lastDoc = null;
    lastArtboard = null;
    lastHasGpuGlass = false;
  }

  return {
    el: root,
    renderFrame,
    getExportSnapshot,
    destroy,
    getOrderedRootObjectIds,
    getOrderedArtboardObjects,
    getActiveBackend: () => (lastHasGpuGlass ? lgRendererManager?.getActiveBackend?.() || 'svg' : 'svg'),
  };
}
