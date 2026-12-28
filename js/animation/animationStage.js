/**
 * Live WebGL2-accelerated Animation Stage with exact visual parity to the main editor.
 * Mirrors the 3-layer compositing architecture of js/renderer/svgCanvas.js:
 *   1. baseSvg      — artboard background + hierarchical layers + 2D lighting
 *   2. lgGpuCanvas  — LiquidGlassRendererManager (WebGL2 GPU primary, Canvas 2D fallback)
 *   3. upperSvg     — crisp Liquid Glass borders, occlusion masks, and top non-glass vectors
 *   4. overlaySvg   — interactive selection outline (hidden during playback)
 */

import { el, svgEl } from '../core/dom.js';
import { icon } from '../ui/icons.js';
import { buildSvgObjectNode, computeObjectTransformString } from '../renderer/svgObjectNode.js';
import { getLayerMap } from '../layers/layerEngine.js';
import { getVisibleLightsForArtboard, renderArtboardLightingDom } from '../renderer/lightingSvgComposer.js';
import { LiquidGlassRendererManager } from '../renderer/liquidGlassRendererManager.js';
import { computeGlassBorderOccluderMap } from '../renderer/liquidGlassSharedBackdrop.js';
import { computeCumulativeWorldMatrix, formatSvgMatrix, hasActiveLiquidGlass } from '../geometry/liquidGlassEngine.js';
import { getArtboardPainterOrderRootIds } from './animationHistory.js';
import { setElementChildren, supportsCssAspectRatio } from './animationCompat.js';

export function createAnimationStage({ onSelectObject }) {
  const root = el('div', { className: 'anim-stage-shell' });
  const stageFrame = el('div', { className: 'anim-stage-frame' });

  // Layer 1: Base vector SVG (artboard + layers + 2D lighting)
  const baseSvg = svgEl('svg', {
    class: 'anim-stage-layer anim-stage-base-svg',
    preserveAspectRatio: 'xMidYMid meet',
    role: 'img',
    'aria-label': 'Palco de pré-visualização WebGL2 da animação',
  });
  const artboardsG = svgEl('g', { class: 'anim-stage-artboards' });
  const layersG = svgEl('g', { class: 'anim-stage-layers' });
  const lightingG = svgEl('g', { 'data-lighting-root': 'true', style: { pointerEvents: 'none' } });
  baseSvg.append(artboardsG, layersG, lightingG);

  // Layer 2: WebGL2 Liquid Glass compositing canvas (transparent outside glass shapes)
  const gpuCanvas = document.createElement('canvas');
  gpuCanvas.className = 'anim-stage-layer anim-stage-gpu-canvas';
  gpuCanvas.style.cssText = 'display:none;pointer-events:none;z-index:2;';

  // Layer 3: Upper crisp vector SVG (glass borders + occlusion masks + top non-glass vectors)
  const upperSvg = svgEl('svg', {
    class: 'anim-stage-layer anim-stage-upper-svg',
    preserveAspectRatio: 'xMidYMid meet',
    style: { pointerEvents: 'none', zIndex: '3' },
  });
  const upperDefs = svgEl('defs');
  const upperLayersG = svgEl('g');
  upperSvg.append(upperDefs, upperLayersG);

  // Layer 4: Crisp selection outline overlay
  const overlaySvg = svgEl('svg', {
    class: 'anim-stage-layer anim-stage-overlay-svg',
    preserveAspectRatio: 'xMidYMid meet',
    style: { pointerEvents: 'none', zIndex: '4' },
  });
  const overlayG = svgEl('g');
  overlaySvg.appendChild(overlayG);

  const emptyState = el('div', { className: 'anim-stage-empty', style: { display: 'none' } }, [
    icon('layers', 28),
    el('p', { className: 'anim-stage-empty-title' }, 'Prancheta sem objetos'),
    el('p', { className: 'anim-stage-empty-sub' }, 'Adicione formas, textos ou camadas no editor para animar aqui.'),
  ]);

  stageFrame.append(baseSvg, gpuCanvas, upperSvg, overlaySvg, emptyState);
  root.append(stageFrame);

  // Track rendered root nodes so occlusion masks & upper mirror mirror exact DOM geometry
  const renderedNodes = new Map();
  let lastRenderState = null;
  let lastHasGlass = false;

  const lgRendererManager = new LiquidGlassRendererManager(gpuCanvas, () => {
    if (lastRenderState && lastHasGlass) {
      drawGpuLayer(lastRenderState.doc, lastRenderState.artboard, lastRenderState.lowComplexity);
    }
  });
  // Prefer WebGL2 GPU explicitly (falls back cleanly to Canvas 2D -> SVG if unavailable)
  lgRendererManager.setMode('webgl2');

  const hasAspectRatioCss = supportsCssAspectRatio();

  function fitStageFrameFallback(artboard) {
    if (hasAspectRatioCss || !artboard) return;
    const shellRect = root.getBoundingClientRect();
    const cw = Math.max(1, shellRect.width || 300);
    const ch = Math.max(1, shellRect.height || 200);
    const aw = Math.max(1, Number(artboard.width) || 1080);
    const ah = Math.max(1, Number(artboard.height) || 1080);
    const scale = Math.min(cw / aw, ch / ah);
    stageFrame.style.width = `${Math.max(1, Math.floor(aw * scale))}px`;
    stageFrame.style.height = `${Math.max(1, Math.floor(ah * scale))}px`;
  }

  // Re-fit WebGL2 backing canvas & fallback frame dimensions whenever stage resizes
  let resizeObserver = null;
  const onStageResize = () => {
    if (lastRenderState) {
      fitStageFrameFallback(lastRenderState.artboard);
      if (lastHasGlass) {
        drawGpuLayer(lastRenderState.doc, lastRenderState.artboard, false);
      }
    }
  };
  if (typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(onStageResize);
    resizeObserver.observe(stageFrame);
    resizeObserver.observe(root);
  } else if (typeof window !== 'undefined') {
    window.addEventListener('resize', onStageResize);
  }

  function getStageViewport(artboard) {
    const rect = stageFrame.getBoundingClientRect();
    const w = Math.max(1, Number(artboard?.width) || 1080);
    const h = Math.max(1, Number(artboard?.height) || 1080);
    const cssW = Math.max(1, rect.width || w);
    const cssH = Math.max(1, rect.height || h);
    const zoom = Math.min(cssW / w, cssH / h);
    const artX = artboard?.x || 0;
    const artY = artboard?.y || 0;
    const offsetX = (cssW - w * zoom) * 0.5;
    const offsetY = (cssH - h * zoom) * 0.5;
    return {
      width: cssW,
      height: cssH,
      zoom,
      pan: { x: offsetX - artX * zoom, y: offsetY - artY * zoom },
    };
  }

  function drawGpuLayer(doc, artboard, lowComplexity = false) {
    if (!lgRendererManager.isGpuOrCanvasActive() || !lastHasGlass || !doc || !artboard) return;
    const vp = getStageViewport(artboard);
    const activeCanvas = lgRendererManager.getCanvasElement();
    if (activeCanvas) {
      activeCanvas.style.display = 'block';
    }
    lgRendererManager.drawFrame({
      doc,
      viewportW: vp.width,
      viewportH: vp.height,
      pan: vp.pan,
      zoom: vp.zoom,
      lowComplexity,
      canvasBgColor: artboard.background || '#FFFFFF',
    });
  }

  function forceBlackSilhouette(elCur, isGlass = true) {
    if (!elCur || elCur.nodeType !== 1) return;
    const tag = (elCur.tagName || '').toLowerCase();
    if (tag === 'defs') {
      elCur.remove();
      return;
    }
    elCur.removeAttribute('id');
    elCur.removeAttribute('data-obj-id');
    elCur.removeAttribute('filter');
    elCur.removeAttribute('data-lg-crisp-overlay');
    if (['path', 'rect', 'circle', 'ellipse', 'polygon', 'polyline', 'text', 'image'].includes(tag)) {
      const origFill = elCur.getAttribute('fill');
      const origStroke = elCur.getAttribute('stroke');
      if (isGlass || tag === 'image' || origFill !== 'none') {
        elCur.setAttribute('fill', '#000000');
        elCur.setAttribute('fill-opacity', '1');
      }
      if (isGlass) {
        elCur.setAttribute('stroke', 'none');
      } else if (origStroke && origStroke !== 'none') {
        elCur.setAttribute('stroke', '#000000');
        elCur.setAttribute('stroke-opacity', '1');
      }
      elCur.setAttribute('opacity', '1');
      elCur.style.visibility = 'visible';
      elCur.style.filter = 'none';
    } else {
      elCur.setAttribute('opacity', '1');
    }
    for (let i = elCur.childNodes.length - 1; i >= 0; i--) {
      forceBlackSilhouette(elCur.childNodes[i], isGlass);
    }
  }

  function syncUpperObjectsMirror(plan, doc, artboard) {
    layersG.querySelectorAll('[data-lg-crisp-overlay]').forEach((n) => {
      n.style.visibility = '';
    });
    setElementChildren(upperDefs);
    if (!plan || !plan.hasGlass || !lgRendererManager.isGpuOrCanvasActive()) {
      setElementChildren(upperLayersG);
      return;
    }
    const topIds = plan.topIds || new Set();
    const glassIds = plan.glassIds || new Set();
    if (topIds.size === 0 && glassIds.size === 0) {
      setElementChildren(upperLayersG);
      return;
    }

    const { occMap } = computeGlassBorderOccluderMap(plan, doc);
    const maskBounds = {
      x: (artboard.x || 0) - 2000,
      y: (artboard.y || 0) - 2000,
      width: (artboard.width || 1080) + 4000,
      height: (artboard.height || 1080) + 4000,
    };
    const defsFrag = document.createDocumentFragment();

    const buildOccluderMaskDef = (maskId, occluders) => {
      const maskEl = svgEl('mask', {
        id: maskId,
        maskUnits: 'userSpaceOnUse',
        x: maskBounds.x,
        y: maskBounds.y,
        width: maskBounds.width,
        height: maskBounds.height,
        style: { maskType: 'luminance' },
      });
      maskEl.appendChild(
        svgEl('rect', {
          x: maskBounds.x,
          y: maskBounds.y,
          width: maskBounds.width,
          height: maskBounds.height,
          fill: '#FFFFFF',
        })
      );

      occluders.forEach(({ id: occId, kind }) => {
        const occObj = doc.objects?.[occId];
        const occDomNode = renderedNodes.get(occId)?.node;
        if (!occObj || !occDomNode) return;
        if (kind === 'glass') {
          const directFlat = layersG.querySelector(`#sc_lgflat_${occId}`);
          const flatCandidates = directFlat
            ? [{ flatEl: directFlat, targetObj: occObj }]
            : Array.from(occDomNode.querySelectorAll('[id^="sc_lgflat_"]'))
                .map((fEl) => {
                  const subId = fEl.getAttribute('id').replace(/^sc_lgflat_/, '');
                  return { flatEl: fEl, targetObj: doc.objects?.[subId] || null };
                })
                .filter((item) => item.targetObj);
          flatCandidates.forEach(({ flatEl, targetObj }) => {
            const worldMat = computeCumulativeWorldMatrix(targetObj, doc, 0, 0);
            const occWrap = svgEl('g', { transform: formatSvgMatrix(worldMat, 4), fill: '#000000' });
            const flatClone = flatEl.cloneNode(true);
            flatClone.removeAttribute('transform');
            forceBlackSilhouette(flatClone, true);
            occWrap.appendChild(flatClone);
            maskEl.appendChild(occWrap);
          });
        } else {
          const worldMat = computeCumulativeWorldMatrix(occObj, doc, 0, 0);
          const occWrap = svgEl('g', { transform: formatSvgMatrix(worldMat, 4), fill: '#000000' });
          const clone = occDomNode.cloneNode(true);
          clone.removeAttribute('transform');
          forceBlackSilhouette(clone, false);
          occWrap.appendChild(clone);
          maskEl.appendChild(occWrap);
        }
      });
      defsFrag.appendChild(maskEl);
    };

    const extractCrispOverlayClone = (node, rootId) => {
      const overlayList = node.querySelectorAll('[data-lg-crisp-overlay]');
      if (!overlayList || overlayList.length === 0) return null;
      const mirrorRoot = svgEl('g', {
        'data-anim-mirror-for': rootId,
        transform: node.getAttribute('transform') || undefined,
        opacity: node.getAttribute('opacity') || undefined,
        style: { pointerEvents: 'none' },
      });
      const cloneNode = node.cloneNode(true);
      const pruneToOverlays = (elCur) => {
        if (!elCur || elCur.nodeType !== 1) return false;
        if (elCur.hasAttribute('data-lg-crisp-overlay')) {
          elCur.style.visibility = 'visible';
          return true;
        }
        elCur.removeAttribute('id');
        elCur.removeAttribute('data-obj-id');
        let keep = false;
        for (let i = elCur.childNodes.length - 1; i >= 0; i--) {
          const ch = elCur.childNodes[i];
          if (!pruneToOverlays(ch)) elCur.removeChild(ch);
          else keep = true;
        }
        return keep;
      };
      if (!pruneToOverlays(cloneNode)) return null;
      overlayList.forEach((ov) => {
        ov.style.visibility = 'hidden';
      });
      cloneNode.removeAttribute('transform');
      cloneNode.removeAttribute('opacity');
      while (cloneNode.firstChild) mirrorRoot.appendChild(cloneNode.firstChild);
      return mirrorRoot;
    };

    const layerMap = getLayerMap(doc);
    const frag = document.createDocumentFragment();
    const visit = (layer) => {
      if (!layer || layer.visible === false) return null;
      const g = svgEl('g', {
        opacity: layer.layerRole === 'template' ? Math.min(layer.opacity ?? 1, 0.5) : (layer.opacity ?? 1),
        style:
          layer.blendMode && layer.blendMode !== 'normal'
            ? { mixBlendMode: layer.blendMode, pointerEvents: 'none' }
            : { pointerEvents: 'none' },
      });
      let hasChild = false;
      (layer.objectIds || []).forEach((oid) => {
        const entry = renderedNodes.get(oid);
        if (!entry?.node) return;
        if (topIds.has(oid)) {
          const clone = entry.node.cloneNode(true);
          clone.removeAttribute('id');
          clone.querySelectorAll?.('[id]').forEach((elWithId) => {
            const idVal = elWithId.getAttribute('id');
            if (idVal && (idVal.startsWith('anim_sc_obj_') || idVal.startsWith('sc_lgflat_'))) {
              elWithId.removeAttribute('id');
            }
          });
          g.appendChild(clone);
          hasChild = true;
        } else if (glassIds.has(oid)) {
          const crispMirror = extractCrispOverlayClone(entry.node, oid);
          if (crispMirror) {
            const occluders = occMap.get(oid);
            if (occluders && occluders.length > 0) {
              const maskId = `anim_lg_occ_${oid}`;
              buildOccluderMaskDef(maskId, occluders);
              const maskedWrap = svgEl('g', { mask: `url(#${maskId})`, style: { pointerEvents: 'none' } });
              maskedWrap.appendChild(crispMirror);
              g.appendChild(maskedWrap);
            } else {
              g.appendChild(crispMirror);
            }
            hasChild = true;
          }
        }
      });
      (layer.childLayerIds || []).forEach((cid) => {
        const sub = visit(layerMap.get(cid));
        if (sub) {
          g.appendChild(sub);
          hasChild = true;
        }
      });
      return hasChild ? g : null;
    };
    (doc.layers || []).filter((l) => !l.parentLayerId).forEach((l) => {
      const node = visit(l);
      if (node) frag.appendChild(node);
    });
    if (defsFrag.childNodes.length > 0) upperDefs.appendChild(defsFrag);
    setElementChildren(upperLayersG, frag);
  }

  function renderFrame({ doc, artboard, selectedObjectId, showSelectionOutline = true, lowComplexity = false }) {
    if (!doc || !artboard) {
      emptyState.style.display = 'flex';
      baseSvg.style.display = 'none';
      upperSvg.style.display = 'none';
      overlaySvg.style.display = 'none';
      gpuCanvas.style.display = 'none';
      lastRenderState = null;
      return;
    }

    const artX = artboard.x || 0;
    const artY = artboard.y || 0;
    const w = Math.max(1, Number(artboard.width) || 1080);
    const h = Math.max(1, Number(artboard.height) || 1080);
    const vb = `${artX} ${artY} ${w} ${h}`;

    baseSvg.setAttribute('viewBox', vb);
    upperSvg.setAttribute('viewBox', vb);
    overlaySvg.setAttribute('viewBox', vb);
    if (hasAspectRatioCss) {
      stageFrame.style.aspectRatio = `${w} / ${h}`;
    } else {
      fitStageFrameFallback(artboard);
    }

    const rootIds = getArtboardPainterOrderRootIds(doc, artboard.id, { includeHidden: false });
    if (rootIds.length === 0) {
      setElementChildren(artboardsG);
      setElementChildren(layersG);
      setElementChildren(lightingG);
      setElementChildren(upperLayersG);
      setElementChildren(overlayG);
      emptyState.style.display = 'flex';
      baseSvg.style.display = 'none';
      upperSvg.style.display = 'none';
      overlaySvg.style.display = 'none';
      const activeCanvas = lgRendererManager.getCanvasElement();
      if (activeCanvas) activeCanvas.style.display = 'none';
      lastHasGlass = false;
      lastRenderState = null;
      return;
    }

    emptyState.style.display = 'none';
    baseSvg.style.display = 'block';
    upperSvg.style.display = 'block';
    overlaySvg.style.display = 'block';

    // 1. Artboard rect in world space (matching main editor serialization)
    setElementChildren(
      artboardsG,
      svgEl('rect', {
        'data-artboard-id': artboard.id,
        x: artX,
        y: artY,
        width: w,
        height: h,
        fill: artboard.background || '#FFFFFF',
      })
    );

    // Check if any visible object on this artboard uses Liquid Glass
    const rootIdSet = new Set(rootIds);
    let artHasGlass = false;
    for (const oid of rootIds) {
      const o = doc.objects?.[oid];
      if (!o) continue;
      if (hasActiveLiquidGlass(o)) {
        artHasGlass = true;
        break;
      }
      if (o.kind === 'group' && Array.isArray(o.childIds)) {
        if (o.childIds.some((cid) => doc.objects?.[cid] && hasActiveLiquidGlass(doc.objects[cid]))) {
          artHasGlass = true;
          break;
        }
      }
    }

    const useGpuLg = lgRendererManager.isGpuOrCanvasActive();
    const lgRenderMode = useGpuLg ? 'gpu' : 'svg';

    // 2. Render exact layer tree recursively preserving opacity, blendMode, and template dimming
    renderedNodes.clear();
    const layerMap = getLayerMap(doc);
    const renderedSet = new Set();

    const buildLayerNode = (layer, parentDimmed = false) => {
      if (!layer || layer.visible === false) return null;
      const layerOpacity = layer.layerRole === 'template' ? Math.min(layer.opacity ?? 1, 0.5) : (layer.opacity ?? 1);
      const layerBlend = layer.blendMode && layer.blendMode !== 'normal' ? layer.blendMode : 'normal';
      const lgEl = svgEl('g', {
        'data-layer-id': layer.id,
        opacity: layerOpacity,
        style: layerBlend !== 'normal' ? { mixBlendMode: layerBlend } : undefined,
      });

      let hasAny = false;
      (layer.objectIds || []).forEach((oid) => {
        if (!rootIdSet.has(oid) || renderedSet.has(oid)) return;
        const obj = doc.objects?.[oid];
        if (!obj || obj.visible === false) return;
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
            lowComplexity: false,
            dimmed: parentDimmed || layer.layerRole === 'template',
            sceneNodeId: obj.kind !== 'light' ? `anim_sc_obj_${obj.id}` : null,
            lgRenderMode,
          }
        );
        if (!node) return;
        renderedSet.add(oid);
        renderedNodes.set(oid, { node });
        lgEl.appendChild(node);
        hasAny = true;
      });

      (layer.childLayerIds || []).forEach((cid) => {
        const sub = buildLayerNode(layerMap.get(cid), parentDimmed || layer.layerRole === 'template');
        if (sub) {
          lgEl.appendChild(sub);
          hasAny = true;
        }
      });

      return hasAny ? lgEl : null;
    };

    const layersFrag = document.createDocumentFragment();
    (doc.layers || []).filter((l) => !l.parentLayerId).forEach((l) => {
      const node = buildLayerNode(l, false);
      if (node) layersFrag.appendChild(node);
    });

    // Fallback for any object missing from layers
    rootIds.forEach((oid) => {
      if (renderedSet.has(oid)) return;
      const obj = doc.objects?.[oid];
      if (!obj || obj.visible === false) return;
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
          lowComplexity: false,
          sceneNodeId: obj.kind !== 'light' ? `anim_sc_obj_${obj.id}` : null,
          lgRenderMode,
        }
      );
      if (!node) return;
      renderedSet.add(oid);
      renderedNodes.set(oid, { node });
      layersFrag.appendChild(node);
    });

    setElementChildren(layersG, layersFrag);

    // 3. Render 2D lighting identically to main editor
    renderArtboardLightingDom(lightingG, doc, [artboard]);

    // 4. Sync WebGL2 Liquid Glass & crisp upper mirror
    const lightSig = getVisibleLightsForArtboard(doc, artboard)
      .map((l) => `${l.id}@${l.transform?.x ?? 0},${l.transform?.y ?? 0},${l.transform?.width ?? 0},${l.transform?.height ?? 0},${l.transform?.rotation ?? 0}:${JSON.stringify(l.light || null)}`)
      .join('|');

    lastRenderState = { doc, artboard, lowComplexity };
    lastHasGlass = artHasGlass && useGpuLg;

    if (lastHasGlass) {
      const plan = lgRendererManager.syncScene({
        doc,
        artboards: [artboard],
        layersG,
        lightingG,
        lightSig,
      });
      syncUpperObjectsMirror(plan, doc, artboard);
      drawGpuLayer(doc, artboard, lowComplexity);
    } else {
      const activeCanvas = lgRendererManager.getCanvasElement();
      if (activeCanvas) activeCanvas.style.display = 'none';
      setElementChildren(upperDefs);
      setElementChildren(upperLayersG);
    }

    // 5. Crisp selection outline
    setElementChildren(overlayG);
    if (showSelectionOutline && selectedObjectId) {
      const selObj = doc.objects?.[selectedObjectId];
      if (selObj && selObj.artboardId === artboard.id && selObj.transform) {
        const sw = Math.max(1.5, Math.min(w, h) * 0.0035);
        const tr = computeObjectTransformString(selObj, 0, 0);
        const ow = Math.max(2, selObj.transform.width || 0);
        const oh = Math.max(2, selObj.transform.height || 0);
        overlayG.appendChild(
          svgEl('rect', {
            x: 0,
            y: 0,
            width: ow,
            height: oh,
            rx: 2,
            fill: 'none',
            stroke: '#2563EB',
            'stroke-width': sw,
            'stroke-dasharray': `${sw * 3.5} ${sw * 2.2}`,
            transform: tr,
          })
        );
      }
    }
  }

  function getActiveBackend() {
    return lgRendererManager.getActiveBackend();
  }

  function dispose() {
    if (resizeObserver) {
      resizeObserver.disconnect();
      resizeObserver = null;
    } else if (typeof window !== 'undefined') {
      window.removeEventListener('resize', onStageResize);
    }
    lgRendererManager.destroy();
    renderedNodes.clear();
    lastRenderState = null;
  }

  return {
    el: root,
    renderFrame,
    getActiveBackend,
    dispose,
  };
}
