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
import { buildSvgObjectNode } from '../renderer/svgObjectNode.js';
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
import {
  computeAnimatedTransformString,
  formatSubpathsToD,
  getObjectPivotPoint,
  objectLocalToWorld,
  worldPointToObjectLocal,
} from './animationEngine.js';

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

function applyAnimatedTransformToNode(node, obj) {
  if (!node || !obj?.transform) return;
  const nextTr = computeAnimatedTransformString(obj, 0, 0);
  if (nextTr) node.setAttribute('transform', nextTr);
}

const PIVOT_SNAP_TARGETS = [0, 0.5, 1];
const PIVOT_SNAP_THRESHOLD = 0.045;
const PIVOT_MIN = -2;
const PIVOT_MAX = 3;

function clampPivotVal(v) {
  return Math.max(PIVOT_MIN, Math.min(PIVOT_MAX, v));
}

function snapPivotValue(val, disableSnap = false) {
  if (disableSnap) return { value: Math.round(val * 100) / 100, snapped: false, anchor: null };
  for (let i = 0; i < PIVOT_SNAP_TARGETS.length; i++) {
    const t = PIVOT_SNAP_TARGETS[i];
    if (Math.abs(val - t) <= PIVOT_SNAP_THRESHOLD) {
      return { value: t, snapped: true, anchor: t };
    }
  }
  return { value: Math.round(val * 100) / 100, snapped: false, anchor: null };
}

export function createAnimationStage({
  onSelectObject,
  onEditPathD,
  onEditPivot,
  onToggleVertexMode,
  onSelectVertex,
  lgRenderMode = 'auto',
  qualityLevel = 'balanced',
  strictWebGL2 = false,
  exportSize = null,
  onBackendChange = null,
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
  let activePivotDrag = null;

  const flushBackdropWaiters = () => {
    if (backdropWaiters.length === 0) return;
    const list = backdropWaiters;
    backdropWaiters = [];
    for (let i = 0; i < list.length; i++) list[i]();
  };

  let currentQualityLevel = qualityLevel || 'balanced';
  let currentLgRenderMode = lgRenderMode || 'auto';
  let lastRenderArgs = null;

  const initLgManager = () => {
    if (lgRendererManager || typeof document === 'undefined') return lgRendererManager;
    try {
      lgRendererManager = new LiquidGlassRendererManager(lgCanvas, () => {
        drawGpuFrameNow(lastLowComplexity);
        flushBackdropWaiters();
      });
      lgRendererManager.onBackendChange = (info) => {
        onBackendChange?.(info);
      };
      lgRendererManager.setMode(currentLgRenderMode, { strict: Boolean(strictWebGL2) });
      lgRendererManager.setQualityLevel(currentQualityLevel);
    } catch {
      lgRendererManager = null;
    }
    return lgRendererManager;
  };

  function drawGpuFrameNow(lowComplexity = false) {
    if (!lgRendererManager || !lastHasGpuGlass || !lastDoc || !lastArtboard) return;
    if (!lgRendererManager.isGpuOrCanvasActive()) return;
    const fixedW = exportSize && Number.isFinite(Number(exportSize.width)) && Number(exportSize.width) > 0
      ? Math.round(Number(exportSize.width))
      : 0;
    const fixedH = exportSize && Number.isFinite(Number(exportSize.height)) && Number(exportSize.height) > 0
      ? Math.round(Number(exportSize.height))
      : 0;
    let vpW = fixedW;
    let vpH = fixedH;
    if (!vpW || !vpH) {
      const rect = stageFrame.getBoundingClientRect();
      vpW = Math.max(1, Math.round(rect.width));
      vpH = Math.max(1, Math.round(rect.height));
    }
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
      lowComplexity: currentQualityLevel === 'export' ? false : lowComplexity,
      canvasBgColor: lastArtboard.background || '#FFFFFF',
    });
  }

  let lastFitKey = '';
  function fitStageFrame() {
    if (!lastArtboard || exportSize) return;
    const availW = root.clientWidth;
    const availH = root.clientHeight;
    if (availW < 2 || availH < 2) return;
    const artW = Math.max(1, Number(lastArtboard.width) || 1080);
    const artH = Math.max(1, Number(lastArtboard.height) || 1080);
    const scale = Math.min(availW / artW, availH / artH);
    const fitW = Math.max(1, Math.floor(artW * scale));
    const fitH = Math.max(1, Math.floor(artH * scale));
    const key = `${fitW}x${fitH}`;
    if (key !== lastFitKey) {
      lastFitKey = key;
      stageFrame.style.width = `${fitW}px`;
      stageFrame.style.height = `${fitH}px`;
    }
  }

  let resizeObserver = null;
  if (typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(() => {
      fitStageFrame();
      if (lastHasGpuGlass) drawGpuFrameNow(false);
    });
    resizeObserver.observe(root);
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

  function endActivePivotDrag(commit = true) {
    if (!activePivotDrag) return;
    const drag = activePivotDrag;
    activePivotDrag = null;
    window.removeEventListener('pointermove', handlePivotPointerMove);
    window.removeEventListener('pointerup', handlePivotPointerUp);
    window.removeEventListener('pointercancel', handlePivotPointerCancel);
    if (commit && drag.moved) {
      onEditPivot?.(drag.objId, drag.lastPivotX, drag.lastPivotY, true, drag.startTransform);
    }
  }

  function handlePivotPointerMove(e) {
    const drag = activePivotDrag;
    if (!drag || e.pointerId !== drag.pointerId) return;
    e.preventDefault();
    const pt = overlaySvg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    const worldPt = drag.invOverlayCtm
      ? pt.matrixTransform(drag.invOverlayCtm)
      : { x: e.clientX, y: e.clientY };

    const local = worldPointToObjectLocal(worldPt.x, worldPt.y, drag.startTransform);
    const ow = Math.max(1, Number(drag.startTransform.width) || 1);
    const oh = Math.max(1, Number(drag.startTransform.height) || 1);
    const rawPx = clampPivotVal(local.x / ow);
    const rawPy = clampPivotVal(local.y / oh);
    const sx = snapPivotValue(rawPx, Boolean(e.shiftKey));
    const sy = snapPivotValue(rawPy, Boolean(e.shiftKey));

    drag.snappedX = sx.snapped;
    drag.snappedY = sy.snapped;
    drag.lastPivotX = sx.value;
    drag.lastPivotY = sy.value;
    drag.moved = true;
    onEditPivot?.(drag.objId, sx.value, sy.value, false, drag.startTransform);
  }

  function handlePivotPointerUp(e) {
    if (!activePivotDrag || e.pointerId !== activePivotDrag.pointerId) return;
    endActivePivotDrag(true);
  }

  function handlePivotPointerCancel(e) {
    if (!activePivotDrag || e.pointerId !== activePivotDrag.pointerId) return;
    endActivePivotDrag(true);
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
    lastRenderArgs = {
      doc,
      artboard,
      selectedObjectId,
      showSelectionOutline,
      isPlaying,
      vertexEditMode,
      activeVertexRef,
    };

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
    fitStageFrame();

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
        applyAnimatedTransformToNode(node, obj);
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
        .map((l) => `${l.id}@${l.transform?.x ?? 0},${l.transform?.y ?? 0},${l.transform?.width ?? 0},${l.transform?.height ?? 0},${l.transform?.rotation ?? 0},${l.transform?.scaleX ?? 1},${l.transform?.scaleY ?? 1}:${JSON.stringify(l.light || null)}`)
        .join('|');
      const plan = mgr.syncScene({
        doc,
        artboards: [artboard],
        layersG: objectsLayer,
        lightingG: lightingLayer,
        lightSig,
        canvasBgColor: artboard.background || '#FFFFFF',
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
      const minDim = Math.min(w, h);
      const sw = Math.max(1.5, minDim * 0.0035);
      const ow = Math.max(2, selObj.transform.width || 0);
      const oh = Math.max(2, selObj.transform.height || 0);
      const { pivotX, pivotY, px, py } = getObjectPivotPoint(selObj.transform);
      const fullTr = computeAnimatedTransformString(selObj, 0, 0);
      const isDraggingPivot = Boolean(activePivotDrag && activePivotDrag.objId === selObj.id);
      const isOffsetPivot = Math.abs(pivotX - 0.5) > 0.005 || Math.abs(pivotY - 0.5) > 0.005;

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

        const unit = Math.max(2.2, minDim * 0.006);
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

        // Show 3×3 anchor snap hints while dragging the pivot marker
        if (isDraggingPivot) {
          PIVOT_SNAP_TARGETS.forEach((tx) => {
            PIVOT_SNAP_TARGETS.forEach((ty) => {
              const wp = objectLocalToWorld(ow * tx, oh * ty, selObj.transform);
              const isMatched =
                Math.abs(pivotX - tx) < 0.005 && Math.abs(pivotY - ty) < 0.005;
              overlayLayer.appendChild(
                svgEl('circle', {
                  cx: wp.x,
                  cy: wp.y,
                  r: sw * (isMatched ? 2.6 : 1.5),
                  fill: isMatched ? '#059669' : '#FFFFFF',
                  stroke: isMatched ? '#FFFFFF' : '#2563EB',
                  'stroke-width': sw * 0.7,
                  'stroke-opacity': isMatched ? '1' : '0.8',
                  'pointer-events': 'none',
                })
              );
            });
          });
        }
      }

      // Always-upright world-space pivot crosshair & target marker
      const worldPivot = {
        x: (Number(selObj.transform.x) || 0) + px,
        y: (Number(selObj.transform.y) || 0) + py,
      };
      const worldCenter = objectLocalToWorld(ow * 0.5, oh * 0.5, selObj.transform);
      const tetherDist = Math.hypot(worldPivot.x - worldCenter.x, worldPivot.y - worldCenter.y);

      const pUnit = Math.max(4, minDim * 0.012);
      const isOffBoard =
        worldPivot.x < artX ||
        worldPivot.x > artX + w ||
        worldPivot.y < artY ||
        worldPivot.y > artY + h;

      // Dashed tether line from object center to pivot when offset
      if (tetherDist > Math.max(2, sw * 1.5)) {
        overlayLayer.appendChild(
          svgEl('line', {
            x1: worldCenter.x,
            y1: worldCenter.y,
            x2: worldPivot.x,
            y2: worldPivot.y,
            stroke: '#FFFFFF',
            'stroke-width': sw * 1.8,
            'stroke-opacity': '0.8',
            'stroke-dasharray': `${sw * 2.5} ${sw * 2}`,
            'pointer-events': 'none',
          })
        );
        overlayLayer.appendChild(
          svgEl('line', {
            x1: worldCenter.x,
            y1: worldCenter.y,
            x2: worldPivot.x,
            y2: worldPivot.y,
            stroke: isDraggingPivot ? '#DC2626' : '#2563EB',
            'stroke-width': sw * 0.9,
            'stroke-opacity': vertexEditMode ? '0.45' : '0.85',
            'stroke-dasharray': `${sw * 2.5} ${sw * 2}`,
            'pointer-events': 'none',
          })
        );
        // Subtle center anchor dot when pivot is offset
        overlayLayer.appendChild(
          svgEl('circle', {
            cx: worldCenter.x,
            cy: worldCenter.y,
            r: sw * 1.35,
            fill: '#FFFFFF',
            stroke: '#64748B',
            'stroke-width': sw * 0.65,
            'pointer-events': 'none',
          })
        );
      }

      const margin = pUnit * 1.8;
      const drawX = isOffBoard
        ? Math.max(artX + margin, Math.min(artX + w - margin, worldPivot.x))
        : worldPivot.x;
      const drawY = isOffBoard
        ? Math.max(artY + margin, Math.min(artY + h - margin, worldPivot.y))
        : worldPivot.y;

      const snappedBoth = Boolean(isDraggingPivot && (activePivotDrag.snappedX || activePivotDrag.snappedY));
      const pivotColor = isDraggingPivot
        ? (snappedBoth ? '#059669' : '#DC2626')
        : '#2563EB';
      const pivotOpacity = vertexEditMode && !isDraggingPivot ? '0.58' : '1';
      const ringR = pUnit * (isDraggingPivot ? 1.25 : 1.0);
      const crossExt = pUnit * (isDraggingPivot ? 2.1 : 1.75);

      const pivotG = svgEl('g', {
        class: `anim-pivot-marker${isDraggingPivot ? ' is-dragging' : ''}`,
        opacity: pivotOpacity,
      });

      // Off-artboard directional arrow pointing straight toward actual pivot coordinates
      if (isOffBoard) {
        const angDeg = (Math.atan2(worldPivot.y - drawY, worldPivot.x - drawX) * 180) / Math.PI;
        const arrowLen = pUnit * 1.7;
        const arrowW = pUnit * 0.9;
        const tipG = svgEl('g', {
          transform: `translate(${drawX}, ${drawY}) rotate(${angDeg})`,
          'pointer-events': 'none',
        });
        tipG.appendChild(
          svgEl('polygon', {
            points: `${arrowLen},0 ${ringR * 0.75},${-arrowW * 0.55} ${ringR * 0.75},${arrowW * 0.55}`,
            fill: pivotColor,
            stroke: '#FFFFFF',
            'stroke-width': sw * 0.7,
            'stroke-linejoin': 'round',
          })
        );
        pivotG.appendChild(tipG);
      }

      // Crosshair outer white halo + colored lines
      const crossLines = [
        [drawX - crossExt, drawY, drawX + crossExt, drawY],
        [drawX, drawY - crossExt, drawX, drawY + crossExt],
      ];
      crossLines.forEach(([x1, y1, x2, y2]) => {
        pivotG.appendChild(
          svgEl('line', {
            x1, y1, x2, y2,
            stroke: '#FFFFFF',
            'stroke-width': sw * 2.2,
            'stroke-linecap': 'round',
            'pointer-events': 'none',
          })
        );
      });
      // Outer ring white halo + main ring
      pivotG.appendChild(
        svgEl('circle', {
          cx: drawX,
          cy: drawY,
          r: ringR,
          fill: 'rgba(255,255,255,0.28)',
          stroke: '#FFFFFF',
          'stroke-width': sw * 2.2,
          'pointer-events': 'none',
        })
      );
      crossLines.forEach(([x1, y1, x2, y2]) => {
        pivotG.appendChild(
          svgEl('line', {
            x1, y1, x2, y2,
            stroke: pivotColor,
            'stroke-width': sw * 1.05,
            'stroke-linecap': 'round',
            'pointer-events': 'none',
          })
        );
      });
      pivotG.appendChild(
        svgEl('circle', {
          cx: drawX,
          cy: drawY,
          r: ringR,
          fill: 'none',
          stroke: pivotColor,
          'stroke-width': sw * 1.15,
          'pointer-events': 'none',
        })
      );
      pivotG.appendChild(
        svgEl('circle', {
          cx: drawX,
          cy: drawY,
          r: Math.max(1.5, sw * 0.95),
          fill: pivotColor,
          stroke: '#FFFFFF',
          'stroke-width': sw * 0.45,
          'pointer-events': 'none',
        })
      );

      // Upright coordinate readout badge when dragging, off-center, or off-artboard
      if (!vertexEditMode && (isDraggingPivot || isOffsetPivot || isOffBoard)) {
        const pctX = Math.round(pivotX * 100);
        const pctY = Math.round(pivotY * 100);
        const label = isOffBoard ? `Pivô fora · ${pctX}%, ${pctY}%` : `${pctX}%, ${pctY}%`;
        const fontSize = Math.max(11, Math.round(minDim * 0.024));
        const charW = fontSize * 0.58;
        const padX = fontSize * 0.55;
        const badgeW = Math.max(fontSize * 3.8, label.length * charW + padX * 2);
        const badgeH = fontSize * 1.55;
        let bx = drawX - badgeW * 0.5;
        let by = drawY - ringR - pUnit * 1.1 - badgeH;
        if (by < artY + 6) by = drawY + ringR + pUnit * 0.9;
        bx = Math.max(artX + 6, Math.min(artX + w - badgeW - 6, bx));
        by = Math.max(artY + 6, Math.min(artY + h - badgeH - 6, by));

        const badgeG = svgEl('g', { 'pointer-events': 'none' });
        badgeG.appendChild(
          svgEl('rect', {
            x: bx,
            y: by,
            width: badgeW,
            height: badgeH,
            rx: badgeH * 0.35,
            fill: isDraggingPivot ? pivotColor : 'rgba(15, 23, 42, 0.86)',
            stroke: 'rgba(255,255,255,0.6)',
            'stroke-width': Math.max(0.8, sw * 0.45),
          })
        );
        const textNode = svgEl('text', {
          x: bx + badgeW * 0.5,
          y: by + badgeH * 0.52,
          fill: '#FFFFFF',
          'font-size': fontSize,
          'font-weight': '700',
          'font-family': 'ui-monospace, SFMono-Regular, Menlo, monospace',
          'text-anchor': 'middle',
          'dominant-baseline': 'central',
        });
        textNode.textContent = label;
        badgeG.appendChild(textNode);
        pivotG.appendChild(badgeG);
      }

      // Generous interactive hit circle to drag pivot directly on the stage
      if (!isPlaying && typeof onEditPivot === 'function') {
        const pHit = svgEl('circle', {
          cx: drawX,
          cy: drawY,
          r: Math.max(pUnit * 2.8, sw * 6.5),
          fill: 'transparent',
          class: 'anim-pivot-hit',
          'pointer-events': 'all',
          'aria-label': `Ponto de pivô (${Math.round(pivotX * 100)}%, ${Math.round(pivotY * 100)}%)`,
        });
        pHit.addEventListener('pointerdown', (e) => {
          e.stopPropagation();
          e.preventDefault();
          const ctm = overlaySvg.getScreenCTM?.();
          const invOverlayCtm = ctm ? ctm.inverse() : null;
          activePivotDrag = {
            pointerId: e.pointerId,
            objId: selObj.id,
            invOverlayCtm,
            startTransform: { ...selObj.transform },
            lastPivotX: pivotX,
            lastPivotY: pivotY,
            snappedX: false,
            snappedY: false,
            moved: false,
          };
          window.addEventListener('pointermove', handlePivotPointerMove);
          window.addEventListener('pointerup', handlePivotPointerUp);
          window.addEventListener('pointercancel', handlePivotPointerCancel);
          renderFrame({
            doc: lastDoc,
            artboard: lastArtboard,
            selectedObjectId,
            showSelectionOutline,
            isPlaying,
            vertexEditMode,
            activeVertexRef,
          });
        });
        pivotG.appendChild(pHit);
      }

      overlayLayer.appendChild(pivotG);
    }
  }

  function awaitBackdropReady(timeoutMs = 3000) {
    if (!lastHasGpuGlass || !lgRendererManager?.isGpuOrCanvasActive()) {
      return Promise.resolve();
    }
    if (lgRendererManager.isBackdropIdle?.()) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        window.clearTimeout(timer);
        window.clearInterval(poll);
        resolve();
      };
      const timer = window.setTimeout(finish, timeoutMs);
      const poll = window.setInterval(() => {
        if (!lgRendererManager || lgRendererManager.isBackdropIdle?.()) {
          finish();
        }
      }, 24);
      backdropWaiters.push(() => {
        if (!lgRendererManager || lgRendererManager.isBackdropIdle?.()) {
          finish();
        }
      });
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
      redrawGpu: () => {
        drawGpuFrameNow(false);
        lgRendererManager?.flushGpu?.();
      },
      awaitBackdropReady,
    };
  }

  function destroy() {
    endActiveVertexDrag(false);
    endActivePivotDrag(false);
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

  function setQualityLevel(nextLevel) {
    const clean = nextLevel || 'balanced';
    currentQualityLevel = clean;
    if (lgRendererManager) {
      const changed = lgRendererManager.setQualityLevel(clean);
      if (changed && lastRenderArgs && lastDoc && lastArtboard) {
        renderFrame({ ...lastRenderArgs, isPlaying: false });
      }
    }
  }

  function getWebGL2Status() {
    if (!lgRendererManager) {
      return { backend: 'idle', webgl2Active: false, contextLost: false };
    }
    return {
      backend: lgRendererManager.getActiveBackend(),
      webgl2Active: Boolean(lgRendererManager.isWebGL2Active?.()),
      contextLost: Boolean(lgRendererManager.isWebGL2ContextLost?.()),
    };
  }

  function reconnectWebGL2() {
    const mgr = initLgManager();
    if (!mgr) {
      return { ok: false, backend: 'svg', contextLost: false, message: 'Não foi possível inicializar o WebGL2.' };
    }
    const preferred = currentLgRenderMode === 'svg' || currentLgRenderMode === 'canvas2d' ? 'webgl2' : currentLgRenderMode;
    const res = mgr.reconnectWebGL2({ preferredMode: preferred });
    mgr.setQualityLevel(currentQualityLevel);
    if (res.ok) {
      currentLgRenderMode = preferred;
    }
    if (lastRenderArgs && lastDoc && lastArtboard) {
      renderFrame({ ...lastRenderArgs, isPlaying: false });
    }
    onBackendChange?.({ backend: res.backend, contextLost: res.contextLost });
    return res;
  }

  return {
    el: root,
    renderFrame,
    getExportSnapshot,
    destroy,
    setQualityLevel,
    getQualityLevel: () => currentQualityLevel,
    getOrderedRootObjectIds,
    getOrderedArtboardObjects,
    getActiveBackend: () => (lastHasGpuGlass ? lgRendererManager?.getActiveBackend?.() || 'svg' : 'svg'),
    getWebGL2Status,
    reconnectWebGL2,
  };
}
