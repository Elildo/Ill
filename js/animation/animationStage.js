/**
 * Live interactive SVG Stage for the Animation Studio.
 * Recycles buildSvgObjectNode from js/renderer/svgObjectNode.js and
 * artboard layer traversal to display every object kind with full fidelity.
 */

import { el, svgEl } from '../core/dom.js';
import { icon } from '../ui/icons.js';
import { buildSvgObjectNode, computeObjectTransformString } from '../renderer/svgObjectNode.js';
import { getArtboardObjects } from '../document/artboardEngine.js';

function getOrderedRootObjectIds(doc, artboardId) {
  const seen = new Set();
  const ordered = [];
  const artIds = new Set(getArtboardObjects(doc, artboardId).map((o) => o.id));

  (doc?.layers || []).forEach((layer) => {
    if (layer.visible === false) return;
    (layer.objectIds || []).forEach((oid) => {
      const obj = doc.objects?.[oid];
      if (!obj || obj.parentId || !artIds.has(oid) || seen.has(oid)) return;
      seen.add(oid);
      ordered.push(oid);
    });
  });

  // Fallback for any object on the artboard missing from layer.objectIds
  artIds.forEach((oid) => {
    const obj = doc.objects?.[oid];
    if (!obj || obj.parentId || seen.has(oid)) return;
    seen.add(oid);
    ordered.push(oid);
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

export function createAnimationStage({ onSelectObject }) {
  const root = el('div', { className: 'anim-stage-shell' });
  const stageFrame = el('div', { className: 'anim-stage-frame' });
  const svg = svgEl('svg', {
    class: 'anim-stage-svg',
    preserveAspectRatio: 'xMidYMid meet',
    role: 'img',
    'aria-label': 'Palco de pré-visualização da animação',
  });
  const bgRect = svgEl('rect', { class: 'anim-stage-bg', x: 0, y: 0, width: 1080, height: 1080, fill: '#FFFFFF' });
  const objectsLayer = svgEl('g', { class: 'anim-stage-objects' });
  const overlayLayer = svgEl('g', { class: 'anim-stage-overlay', 'pointer-events': 'none' });
  svg.append(bgRect, objectsLayer, overlayLayer);

  const emptyState = el('div', { className: 'anim-stage-empty', style: { display: 'none' } }, [
    icon('layers', 28),
    el('p', { className: 'anim-stage-empty-title' }, 'Prancheta sem objetos'),
    el('p', { className: 'anim-stage-empty-sub' }, 'Adicione formas, textos ou camadas no editor para animar aqui.'),
  ]);

  stageFrame.append(svg, emptyState);
  root.append(stageFrame);

  function renderFrame({ doc, artboard, selectedObjectId, showSelectionOutline = true }) {
    if (!doc || !artboard) {
      emptyState.style.display = 'flex';
      svg.style.display = 'none';
      return;
    }

    const w = Math.max(1, Number(artboard.width) || 1080);
    const h = Math.max(1, Number(artboard.height) || 1080);
    svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
    bgRect.setAttribute('width', String(w));
    bgRect.setAttribute('height', String(h));
    bgRect.setAttribute('fill', artboard.background || '#FFFFFF');

    // Maintain clean aspect ratio inside stage frame
    stageFrame.style.aspectRatio = `${w} / ${h}`;

    const rootIds = getOrderedRootObjectIds(doc, artboard.id);
    if (rootIds.length === 0) {
      objectsLayer.innerHTML = '';
      overlayLayer.innerHTML = '';
      emptyState.style.display = 'flex';
      svg.style.display = 'none';
      return;
    }

    emptyState.style.display = 'none';
    svg.style.display = 'block';
    objectsLayer.innerHTML = '';
    overlayLayer.innerHTML = '';

    rootIds.forEach((oid) => {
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
          offsetX: artboard.x || 0,
          offsetY: artboard.y || 0,
          lowComplexity: false,
          sceneNodeId: `anim_${oid}`,
        }
      );
      if (!node) return;
      applyAnimatedScaleToNode(node, obj);
      objectsLayer.appendChild(node);
    });

    if (showSelectionOutline && selectedObjectId) {
      const selObj = doc.objects?.[selectedObjectId];
      if (selObj && selObj.artboardId === artboard.id && selObj.transform) {
        const sw = Math.max(1.5, Math.min(w, h) * 0.0035);
        const tr = computeObjectTransformString(selObj, artboard.x || 0, artboard.y || 0);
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

  return {
    el: root,
    renderFrame,
    getOrderedRootObjectIds,
  };
}
