/**
 * Interactive Liquid Glass Light Cubic Bézier Curve Editor & Presets modal/component.
 * Supports touch/mouse dragging for P1/P2 control handles (with overshoot headroom),
 * one-tap preset curve chips, exact numeric inputs, live motion preview runner, and
 * copyable CSS cubic-bezier(...) output.
 */

import { el, svgEl } from '../core/dom.js';
import { clamp } from '../geometry/math.js';
import { icon } from '../ui/icons.js';
import {
  buildEasingPreviewPath,
  CUBIC_BEZIER_PRESETS,
  DEFAULT_CUSTOM_BEZIER,
  EASING_LIST,
  evaluateEasing,
  formatCssTimingFunction,
  getEasingBezierTuple,
  matchBezierPresetId,
  normalizeCubicBezier,
} from './animationEasings.js';
import {
  copyTextToClipboard,
  safeReleasePointerCapture,
  safeSetPointerCapture,
} from './animationCompat.js';

const GRAPH_SIZE = 220;
const PAD_X = 28;
const UNIT_Y_TOP = 54;   // y = 1.0 (gives headroom above for overshoot up to ~1.7)
const UNIT_Y_BOT = 166;  // y = 0.0 (gives headroom below for anticipation down to ~-0.7)
const UNIT_W = GRAPH_SIZE - PAD_X * 2;
const UNIT_H = UNIT_Y_BOT - UNIT_Y_TOP;

function toSvgX(nx) {
  return PAD_X + nx * UNIT_W;
}

function toSvgY(ny) {
  return UNIT_Y_BOT - ny * UNIT_H;
}

function fromSvgX(sx) {
  return clamp((sx - PAD_X) / UNIT_W, 0, 1);
}

function fromSvgY(sy) {
  return clamp((UNIT_Y_BOT - sy) / UNIT_H, -0.7, 1.7);
}

function round2(v) {
  return Math.round(v * 100) / 100;
}

/**
 * Builds an embeddable interactive Cubic Bézier curve editor panel.
 */
export function createBezierCurveEditor({
  easing = 'easeInOut',
  customBezier = null,
  onChange,
  onNotify,
}) {
  let currentEasing = easing || 'easeInOut';
  let currentBezier = getEasingBezierTuple(currentEasing, customBezier) || [...DEFAULT_CUSTOM_BEZIER];
  let previewRaf = null;
  let previewStartTs = 0;

  const root = el('div', { className: 'anim-bz-editor' });

  // Non-bezier quick mode switcher (e.g., Elástico, Quicar, Degrau)
  const modeSelect = el(
    'select',
    {
      className: 'anim-select anim-bz-mode-select',
      'aria-label': 'Tipo de suavização',
      onChange: () => {
        const nextId = modeSelect.value;
        currentEasing = nextId;
        const tup = getEasingBezierTuple(nextId, currentBezier);
        if (tup) currentBezier = tup;
        syncVisuals();
        emitChange(true);
      },
    },
    EASING_LIST.map((item) => el('option', { value: item.id, selected: item.id === currentEasing }, item.label))
  );
  modeSelect.value = currentEasing;

  // Interactive SVG graph
  const svg = svgEl('svg', {
    viewBox: `0 0 ${GRAPH_SIZE} ${GRAPH_SIZE}`,
    class: 'anim-bz-svg',
    role: 'application',
    'aria-label': 'Gráfico interativo da curva Bézier cúbica',
  });

  // Subtle grid inside [0..1] unit square
  const gridGroup = svgEl('g', { class: 'anim-bz-grid' });
  for (let i = 0; i <= 4; i++) {
    const f = i / 4;
    const gx = toSvgX(f);
    const gy = toSvgY(f);
    gridGroup.appendChild(svgEl('line', { x1: gx, y1: toSvgY(0), x2: gx, y2: toSvgY(1) }));
    gridGroup.appendChild(svgEl('line', { x1: toSvgX(0), y1: gy, x2: toSvgX(1), y2: gy }));
  }
  const unitRect = svgEl('rect', {
    x: toSvgX(0),
    y: toSvgY(1),
    width: UNIT_W,
    height: UNIT_H,
    rx: 4,
    class: 'anim-bz-unit-box',
  });
  const diagLine = svgEl('line', {
    x1: toSvgX(0),
    y1: toSvgY(0),
    x2: toSvgX(1),
    y2: toSvgY(1),
    class: 'anim-bz-diag',
  });

  const handleLine1 = svgEl('line', { class: 'anim-bz-handle-line is-p1' });
  const handleLine2 = svgEl('line', { class: 'anim-bz-handle-line is-p2' });
  const curvePath = svgEl('path', { class: 'anim-bz-curve-path' });

  const endDot0 = svgEl('circle', { cx: toSvgX(0), cy: toSvgY(0), r: 4, class: 'anim-bz-anchor' });
  const endDot1 = svgEl('circle', { cx: toSvgX(1), cy: toSvgY(1), r: 4, class: 'anim-bz-anchor' });

  const handleHit1 = svgEl('circle', { r: 18, class: 'anim-bz-handle-hit', 'data-handle': '1' });
  const handleDot1 = svgEl('circle', { r: 7, class: 'anim-bz-handle is-p1' });
  const handleHit2 = svgEl('circle', { r: 18, class: 'anim-bz-handle-hit', 'data-handle': '2' });
  const handleDot2 = svgEl('circle', { r: 7, class: 'anim-bz-handle is-p2' });

  // Live preview dot riding the curve
  const runnerDot = svgEl('circle', { r: 4.5, class: 'anim-bz-runner-dot' });
  const yAxisTick = svgEl('circle', { r: 3.5, cx: toSvgX(0) - 12, class: 'anim-bz-axis-dot' });

  svg.append(
    gridGroup,
    unitRect,
    diagLine,
    handleLine1,
    handleLine2,
    curvePath,
    endDot0,
    endDot1,
    runnerDot,
    yAxisTick,
    handleDot1,
    handleDot2,
    handleHit1,
    handleHit2
  );

  // Horizontal live preview track below graph
  const motionPuck = el('span', { className: 'anim-bz-motion-puck' });
  const motionPreviewTrack = el('div', { className: 'anim-bz-motion-track', title: 'Prévia de movimento da curva' }, [
    el('span', { className: 'anim-bz-motion-rail' }),
    motionPuck,
  ]);

  const nonBezierNote = el('p', { className: 'anim-bz-nonbz-note' }, 'Curva especial ativa. Arraste ou escolha um preset Bézier abaixo para editar os pontos P1 e P2.');

  // Numeric coordinate inputs
  const coordLabels = ['X1', 'Y1', 'X2', 'Y2'];
  const coordInputs = coordLabels.map((lbl, idx) => {
    const isX = idx === 0 || idx === 2;
    const inp = el('input', {
      type: 'number',
      className: 'anim-bz-num-input',
      min: isX ? '0' : '-1',
      max: isX ? '1' : '2',
      step: '0.01',
      value: currentBezier[idx].toFixed(2),
      'aria-label': `Ponto ${lbl}`,
      onInput: () => {
        const v = Number(inp.value);
        if (!Number.isFinite(v)) return;
        const next = [...currentBezier];
        next[idx] = v;
        currentBezier = normalizeCubicBezier(next);
        currentEasing = matchBezierPresetId(currentBezier) || 'custom';
        syncVisuals(idx);
        emitChange(false);
      },
      onChange: () => {
        const v = Number(inp.value);
        if (!Number.isFinite(v)) return;
        const next = [...currentBezier];
        next[idx] = v;
        currentBezier = normalizeCubicBezier(next);
        currentEasing = matchBezierPresetId(currentBezier) || 'custom';
        syncVisuals();
        emitChange(true);
      },
    });
    return inp;
  });

  const coordsRow = el('div', { className: 'anim-bz-coords-row' },
    coordLabels.map((lbl, idx) =>
      el('label', { className: `anim-bz-coord-field${idx < 2 ? ' is-p1' : ' is-p2'}` }, [
        el('span', { className: 'anim-bz-coord-label' }, lbl),
        coordInputs[idx],
      ])
    )
  );

  // CSS readout + Copy + Reset + Replay row
  const cssCodeEl = el('code', { className: 'anim-bz-css-code' });
  const copyBtn = el(
    'button',
    {
      type: 'button',
      className: 'anim-bz-action-btn',
      title: 'Copiar função CSS',
      onClick: async () => {
        const text = formatCssTimingFunction(currentEasing, currentEasing === 'custom' ? currentBezier : null);
        const ok = await copyTextToClipboard(text);
        if (ok) {
          copyBtn.textContent = 'Copiado!';
          window.setTimeout(() => {
            copyBtn.textContent = 'Copiar';
          }, 1400);
        } else {
          onNotify?.(text, 'info');
        }
      },
    },
    'Copiar'
  );

  const resetBtn = el(
    'button',
    {
      type: 'button',
      className: 'anim-bz-action-btn',
      title: 'Restaurar curva padrão (Suave)',
      onClick: () => {
        currentEasing = 'easeInOut';
        currentBezier = [0.42, 0, 0.58, 1];
        syncVisuals();
        emitChange(true);
        restartPreviewLoop();
      },
    },
    icon('rotateCcw', 13)
  );

  const readoutRow = el('div', { className: 'anim-bz-readout-row' }, [cssCodeEl, copyBtn, resetBtn]);

  // Preset visual curve chips grid
  const presetButtons = new Map();
  const presetsGrid = el('div', { className: 'anim-bz-presets-grid', role: 'list', 'aria-label': 'Presets de curva Bézier' });
  CUBIC_BEZIER_PRESETS.forEach((pr) => {
    const miniSvg = svgEl('svg', { width: 32, height: 22, viewBox: '0 0 32 22', class: 'anim-bz-chip-svg', 'aria-hidden': 'true' });
    miniSvg.appendChild(
      svgEl('path', {
        d: buildEasingPreviewPath(pr.id, pr.bezier, 32, 22, 3),
        fill: 'none',
        stroke: 'currentColor',
        'stroke-width': 2,
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
      })
    );
    const btn = el(
      'button',
      {
        type: 'button',
        className: 'anim-bz-preset-chip',
        title: `${pr.label} — cubic-bezier(${pr.bezier.join(', ')})`,
        onClick: () => {
          currentEasing = pr.id;
          currentBezier = [...pr.bezier];
          syncVisuals();
          emitChange(true);
          restartPreviewLoop();
        },
      },
      [miniSvg, el('span', { className: 'anim-bz-chip-label' }, pr.label)]
    );
    presetButtons.set(pr.id, btn);
    presetsGrid.appendChild(btn);
  });

  // Pointer dragging for P1 / P2 handles
  function getSvgPoint(clientX, clientY) {
    const rect = svg.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return { x: 0, y: 0 };
    return {
      x: ((clientX - rect.left) / rect.width) * GRAPH_SIZE,
      y: ((clientY - rect.top) / rect.height) * GRAPH_SIZE,
    };
  }

  function bindHandleDrag(hitEl, which) {
    let dragging = false;
    hitEl.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      dragging = true;
      safeSetPointerCapture(hitEl, e.pointerId);
      const dot = which === 1 ? handleDot1 : handleDot2;
      dot.classList.add('is-dragging');
      dot.setAttribute('r', '9');
    });
    hitEl.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const pt = getSvgPoint(e.clientX, e.clientY);
      const nx = round2(fromSvgX(pt.x));
      const ny = round2(fromSvgY(pt.y));
      const next = [...currentBezier];
      if (which === 1) {
        next[0] = nx;
        next[1] = ny;
      } else {
        next[2] = nx;
        next[3] = ny;
      }
      currentBezier = normalizeCubicBezier(next);
      currentEasing = 'custom';
      syncVisuals();
      emitChange(false);
    });
    const stop = (e) => {
      if (!dragging) return;
      dragging = false;
      safeReleasePointerCapture(hitEl, e?.pointerId);
      const dot = which === 1 ? handleDot1 : handleDot2;
      dot.classList.remove('is-dragging');
      dot.setAttribute('r', '7');
      const matched = matchBezierPresetId(currentBezier);
      currentEasing = matched || 'custom';
      syncVisuals();
      emitChange(true);
      restartPreviewLoop();
    };
    hitEl.addEventListener('pointerup', stop);
    hitEl.addEventListener('pointercancel', stop);
    hitEl.addEventListener('lostpointercapture', stop);
  }

  bindHandleDrag(handleHit1, 1);
  bindHandleDrag(handleHit2, 2);

  function emitChange(committed) {
    const bezierArg = currentEasing === 'custom' ? [...currentBezier] : (getEasingBezierTuple(currentEasing) ? [...currentBezier] : null);
    onChange?.(currentEasing, currentEasing === 'custom' ? bezierArg : null, committed);
  }

  function syncVisuals(skipInputIdx = -1) {
    const isBezierMode = getEasingBezierTuple(currentEasing, currentBezier) !== null;
    root.classList.toggle('is-non-bezier', !isBezierMode);
    modeSelect.value = currentEasing;

    const [x1, y1, x2, y2] = currentBezier;
    const sx1 = toSvgX(x1);
    const sy1 = toSvgY(y1);
    const sx2 = toSvgX(x2);
    const sy2 = toSvgY(y2);

    handleLine1.setAttribute('x1', String(toSvgX(0)));
    handleLine1.setAttribute('y1', String(toSvgY(0)));
    handleLine1.setAttribute('x2', String(sx1));
    handleLine1.setAttribute('y2', String(sy1));

    handleLine2.setAttribute('x1', String(toSvgX(1)));
    handleLine2.setAttribute('y1', String(toSvgY(1)));
    handleLine2.setAttribute('x2', String(sx2));
    handleLine2.setAttribute('y2', String(sy2));

    handleDot1.setAttribute('cx', String(sx1));
    handleDot1.setAttribute('cy', String(sy1));
    handleHit1.setAttribute('cx', String(sx1));
    handleHit1.setAttribute('cy', String(sy1));

    handleDot2.setAttribute('cx', String(sx2));
    handleDot2.setAttribute('cy', String(sy2));
    handleHit2.setAttribute('cx', String(sx2));
    handleHit2.setAttribute('cy', String(sy2));

    if (isBezierMode) {
      curvePath.setAttribute(
        'd',
        `M ${toSvgX(0).toFixed(1)} ${toSvgY(0).toFixed(1)} C ${sx1.toFixed(1)} ${sy1.toFixed(1)}, ${sx2.toFixed(1)} ${sy2.toFixed(1)}, ${toSvgX(1).toFixed(1)} ${toSvgY(1).toFixed(1)}`
      );
    } else {
      curvePath.setAttribute('d', buildEasingPreviewPath(currentEasing, null, GRAPH_SIZE, GRAPH_SIZE, PAD_X));
    }

    coordInputs.forEach((inp, idx) => {
      if (idx === skipInputIdx) return;
      inp.value = currentBezier[idx].toFixed(2);
    });

    const cssVal = formatCssTimingFunction(currentEasing, currentEasing === 'custom' ? currentBezier : null);
    cssCodeEl.textContent = cssVal;

    const matchedId = isBezierMode ? (matchBezierPresetId(currentBezier) || currentEasing) : null;
    presetButtons.forEach((btn, id) => {
      btn.classList.toggle('is-active', id === matchedId);
    });
  }

  // Animated dot previewing curve velocity smoothly
  function stopPreviewLoop() {
    if (previewRaf !== null) {
      window.cancelAnimationFrame(previewRaf);
      previewRaf = null;
    }
  }

  function stepPreview(ts) {
    if (!root.isConnected) {
      stopPreviewLoop();
      return;
    }
    if (!previewStartTs) previewStartTs = ts;
    const cycleMs = 1700;
    const activeMs = 1150;
    const elapsed = (ts - previewStartTs) % cycleMs;
    const rawT = elapsed <= activeMs ? elapsed / activeMs : 1;
    const eased = evaluateEasing(currentEasing, rawT, currentEasing === 'custom' ? currentBezier : null);

    runnerDot.setAttribute('cx', String(toSvgX(rawT)));
    runnerDot.setAttribute('cy', String(toSvgY(clamp(eased, -0.65, 1.65))));
    yAxisTick.setAttribute('cy', String(toSvgY(clamp(eased, -0.65, 1.65))));
    motionPuck.style.left = `${clamp(eased, -0.1, 1.1) * 100}%`;

    previewRaf = window.requestAnimationFrame(stepPreview);
  }

  function restartPreviewLoop() {
    stopPreviewLoop();
    const reduce = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduce) {
      runnerDot.setAttribute('cx', String(toSvgX(0.5)));
      runnerDot.setAttribute('cy', String(toSvgY(evaluateEasing(currentEasing, 0.5, currentBezier))));
      yAxisTick.setAttribute('cy', String(toSvgY(evaluateEasing(currentEasing, 0.5, currentBezier))));
      motionPuck.style.left = '50%';
      return;
    }
    previewStartTs = 0;
    previewRaf = window.requestAnimationFrame(stepPreview);
  }

  const headerRow = el('div', { className: 'anim-bz-head' }, [
    el('span', { className: 'anim-bz-title' }, 'Curva de Transição'),
    modeSelect,
  ]);

  const graphWrap = el('div', { className: 'anim-bz-graph-wrap' }, [svg, nonBezierNote]);

  root.append(headerRow, graphWrap, motionPreviewTrack, coordsRow, readoutRow, presetsGrid);

  syncVisuals();
  // Defer loop start one tick so root.isConnected is true once mounted
  window.requestAnimationFrame(() => restartPreviewLoop());

  return {
    el: root,
    dispose: stopPreviewLoop,
    update(nextEasing, nextBezier) {
      currentEasing = nextEasing || 'easeInOut';
      const tup = getEasingBezierTuple(currentEasing, nextBezier);
      if (tup) currentBezier = tup;
      syncVisuals();
    },
  };
}

/**
 * Opens a responsive Liquid Glass Light modal/sheet for editing the curve of any selected keyframe.
 */
export function openBezierCurveModal({
  title = 'Curva Bézier',
  easing = 'easeInOut',
  customBezier = null,
  onChange,
  onNotify,
  onClose,
}) {
  const editor = createBezierCurveEditor({
    easing,
    customBezier,
    onChange,
    onNotify,
  });

  function closeModal() {
    editor.dispose();
    backdrop.remove();
    onClose?.();
  }

  const sheet = el('div', { className: 'anim-bz-sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': title }, [
    el('div', { className: 'anim-bz-sheet-head' }, [
      el('h3', { className: 'anim-bz-sheet-title' }, title),
      el(
        'button',
        {
          type: 'button',
          className: 'anim-header-btn',
          'aria-label': 'Fechar editor de curva',
          onClick: closeModal,
        },
        icon('close', 18)
      ),
    ]),
    editor.el,
  ]);

  const backdrop = el(
    'div',
    {
      className: 'anim-bz-backdrop',
      onClick: (e) => {
        if (e.target === backdrop) closeModal();
      },
    },
    [sheet]
  );

  document.body.appendChild(backdrop);

  return {
    close: closeModal,
    el: backdrop,
  };
}
