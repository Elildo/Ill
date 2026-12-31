/**
 * Interactive visual cubic-Bezier curve editor embedded directly in the timeline.
 * Allows dragging P1 and P2 control points with real-time stage feedback, preset pills,
 * overshoot support (y outside 0..1), and formatted CSS cubic-bezier(...) readout.
 */

import { el, svgEl } from '../core/dom.js';
import { clamp } from '../geometry/math.js';
import { icon } from '../ui/icons.js';
import { formatCssTimingFunction, getEasingMeta } from './animationEasings.js';

const BEZIER_PRESETS = [
  { id: 'linear', label: 'Linear', bezier: [0, 0, 1, 1] },
  { id: 'easeInOut', label: 'Suave', bezier: [0.42, 0, 0.58, 1] },
  { id: 'easeOut', label: 'Desacel.', bezier: [0, 0, 0.58, 1] },
  { id: 'easeIn', label: 'Aceler.', bezier: [0.42, 0, 1, 1] },
  { id: 'easeOutCubic', label: 'Cúbica', bezier: [0.33, 1, 0.68, 1] },
  { id: 'easeOutBack', label: 'Recuo', bezier: [0.34, 1.56, 0.64, 1] },
];

export function resolveBezierValues(easingId, customBezier) {
  if (easingId === 'custom' && Array.isArray(customBezier) && customBezier.length === 4) {
    return [
      clamp(Number(customBezier[0]) || 0, 0, 1),
      clamp(Number(customBezier[1]) || 0, -0.6, 1.6),
      clamp(Number(customBezier[2]) || 1, 0, 1),
      clamp(Number(customBezier[3]) || 1, -0.6, 1.6),
    ];
  }
  const meta = getEasingMeta(easingId);
  if (Array.isArray(meta?.bezier) && meta.bezier.length === 4) {
    return [...meta.bezier];
  }
  return [0.42, 0, 0.58, 1];
}

function round2(n) {
  return Math.round(n * 100) / 100;
}

export function createTimelineBezierEditor({ onChange, onClose, onBeginEdit }) {
  const root = el('div', { className: 'anim-bezier-drawer', role: 'region', 'aria-label': 'Editor visual de curva Bézier' });

  // Coordinate space: inner box [0..1] x [0..1] inside padded SVG with vertical room for overshoot
  const W = 180;
  const H = 148;
  const PAD_X = 20;
  const PAD_TOP = 30;
  const PAD_BOT = 30;
  const INNER_W = W - PAD_X * 2;
  const INNER_H = H - PAD_TOP - PAD_BOT;

  const toSvgX = (u) => PAD_X + clamp(u, 0, 1) * INNER_W;
  const toSvgY = (v) => PAD_TOP + (1 - v) * INNER_H;
  const fromSvgX = (sx) => clamp((sx - PAD_X) / INNER_W, 0, 1);
  const fromSvgY = (sy) => clamp(1 - (sy - PAD_TOP) / INNER_H, -0.5, 1.5);

  let currentBezier = [0.42, 0, 0.58, 1];
  let currentEasing = 'easeInOut';
  let currentLabel = '';
  let activeHandle = null;
  let activePointerId = null;

  const titleEl = el('span', { className: 'anim-bezier-title' }, 'Curva Bézier');
  const codeEl = el('code', { className: 'anim-bezier-code' }, 'cubic-bezier(0.42, 0, 0.58, 1)');
  const closeBtn = el(
    'button',
    {
      type: 'button',
      className: 'anim-icon-btn-sm',
      title: 'Fechar editor Bézier',
      'aria-label': 'Fechar editor Bézier',
      onClick: () => onClose?.(),
    },
    icon('close', 14)
  );

  const head = el('div', { className: 'anim-bezier-head' }, [
    el('div', { className: 'anim-bezier-title-group' }, [titleEl, codeEl]),
    closeBtn,
  ]);

  const svg = svgEl('svg', {
    viewBox: `0 0 ${W} ${H}`,
    class: 'anim-bezier-svg',
    role: 'application',
    'aria-label': 'Gráfico interativo da curva Bézier',
  });

  // Subtle background grid box for [0..1]
  svg.appendChild(
    svgEl('rect', {
      x: PAD_X,
      y: PAD_TOP,
      width: INNER_W,
      height: INNER_H,
      rx: 6,
      class: 'anim-bezier-box',
    })
  );

  [0.25, 0.5, 0.75].forEach((f) => {
    svg.appendChild(svgEl('line', { x1: toSvgX(f), y1: PAD_TOP, x2: toSvgX(f), y2: PAD_TOP + INNER_H, class: 'anim-bezier-grid' }));
    svg.appendChild(svgEl('line', { x1: PAD_X, y1: toSvgY(f), x2: PAD_X + INNER_W, y2: toSvgY(f), class: 'anim-bezier-grid' }));
  });

  // Linear reference diagonal
  svg.appendChild(
    svgEl('line', {
      x1: toSvgX(0),
      y1: toSvgY(0),
      x2: toSvgX(1),
      y2: toSvgY(1),
      class: 'anim-bezier-diag',
    })
  );

  const handleLine1 = svgEl('line', { class: 'anim-bezier-arm' });
  const handleLine2 = svgEl('line', { class: 'anim-bezier-arm' });
  const curvePath = svgEl('path', { class: 'anim-bezier-curve' });
  const anchor0 = svgEl('circle', { cx: toSvgX(0), cy: toSvgY(0), r: 3.5, class: 'anim-bezier-anchor' });
  const anchor1 = svgEl('circle', { cx: toSvgX(1), cy: toSvgY(1), r: 3.5, class: 'anim-bezier-anchor' });
  const p1Dot = svgEl('circle', { r: 7, class: 'anim-bezier-handle is-p1', tabindex: '0', 'aria-label': 'Ponto de controle P1' });
  const p2Dot = svgEl('circle', { r: 7, class: 'anim-bezier-handle is-p2', tabindex: '0', 'aria-label': 'Ponto de controle P2' });

  svg.append(handleLine1, handleLine2, curvePath, anchor0, anchor1, p1Dot, p2Dot);

  const presetsWrap = el('div', { className: 'anim-bezier-presets' });
  const presetButtons = BEZIER_PRESETS.map((pr) => {
    const btn = el(
      'button',
      {
        type: 'button',
        className: 'anim-bezier-preset-btn',
        onClick: () => {
          currentEasing = pr.id;
          currentBezier = [...pr.bezier];
          paint();
          onChange?.(pr.id, pr.id === 'custom' ? [...pr.bezier] : null, true);
        },
      },
      pr.label
    );
    btn.dataset.presetId = pr.id;
    return btn;
  });
  presetsWrap.append(...presetButtons);

  const hintEl = el('p', { className: 'anim-bezier-hint' }, 'Arraste os pontos azuis para moldar a aceleração em tempo real.');
  const sideCol = el('div', { className: 'anim-bezier-side' }, [presetsWrap, hintEl]);
  const body = el('div', { className: 'anim-bezier-body' }, [svg, sideCol]);
  root.append(head, body);

  function paint() {
    const [x1, y1, x2, y2] = currentBezier;
    const s0x = toSvgX(0);
    const s0y = toSvgY(0);
    const s1x = toSvgX(x1);
    const s1y = toSvgY(y1);
    const s2x = toSvgX(x2);
    const s2y = toSvgY(y2);
    const s3x = toSvgX(1);
    const s3y = toSvgY(1);

    handleLine1.setAttribute('x1', s0x);
    handleLine1.setAttribute('y1', s0y);
    handleLine1.setAttribute('x2', s1x);
    handleLine1.setAttribute('y2', s1y);
    handleLine2.setAttribute('x1', s3x);
    handleLine2.setAttribute('y1', s3y);
    handleLine2.setAttribute('x2', s2x);
    handleLine2.setAttribute('y2', s2y);
    curvePath.setAttribute('d', `M ${s0x} ${s0y} C ${s1x} ${s1y}, ${s2x} ${s2y}, ${s3x} ${s3y}`);
    p1Dot.setAttribute('cx', s1x);
    p1Dot.setAttribute('cy', s1y);
    p2Dot.setAttribute('cx', s2x);
    p2Dot.setAttribute('cy', s2y);

    codeEl.textContent = formatCssTimingFunction(currentEasing, currentBezier);
    titleEl.textContent = currentLabel ? `Curva · ${currentLabel}` : 'Curva Bézier';
    presetButtons.forEach((b) => {
      b.classList.toggle('is-active', b.dataset.presetId === currentEasing);
    });
  }

  function pointerToSvgCoords(e) {
    const rect = svg.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return { sx: PAD_X, sy: PAD_TOP };
    return {
      sx: ((e.clientX - rect.left) / rect.width) * W,
      sy: ((e.clientY - rect.top) / rect.height) * H,
    };
  }

  function bindHandle(dot, which) {
    dot.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      e.preventDefault();
      activeHandle = which;
      activePointerId = e.pointerId;
      dot.classList.add('is-dragging');
      try { dot.setPointerCapture?.(e.pointerId); } catch { /* noop */ }
      onBeginEdit?.();
    });

    dot.addEventListener('pointermove', (e) => {
      if (activeHandle !== which || e.pointerId !== activePointerId) return;
      const { sx, sy } = pointerToSvgCoords(e);
      const nx = round2(fromSvgX(sx));
      const ny = round2(fromSvgY(sy));
      if (which === 'p1') {
        currentBezier = [nx, ny, currentBezier[2], currentBezier[3]];
      } else {
        currentBezier = [currentBezier[0], currentBezier[1], nx, ny];
      }
      currentEasing = 'custom';
      paint();
      onChange?.('custom', [...currentBezier], false);
    });

    const finish = (e) => {
      if (activeHandle !== which || e.pointerId !== activePointerId) return;
      activeHandle = null;
      activePointerId = null;
      dot.classList.remove('is-dragging');
      try { dot.releasePointerCapture?.(e.pointerId); } catch { /* noop */ }
      onChange?.('custom', [...currentBezier], true);
    };

    dot.addEventListener('pointerup', finish);
    dot.addEventListener('pointercancel', finish);
  }

  bindHandle(p1Dot, 'p1');
  bindHandle(p2Dot, 'p2');

  function update({ easing = 'easeInOut', bezier = null, label = '', enabled = true } = {}) {
    currentEasing = easing || 'easeInOut';
    currentBezier = resolveBezierValues(currentEasing, bezier);
    currentLabel = label || '';
    root.classList.toggle('is-disabled', !enabled);
    hintEl.textContent = enabled
      ? 'Arraste os pontos azuis para moldar a aceleração em tempo real.'
      : 'Selecione um keyframe na timeline para editar sua curva.';
    paint();
  }

  paint();

  return { el: root, update };
}
