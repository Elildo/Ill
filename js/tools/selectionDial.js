import { el, svgEl } from '../core/dom.js';
import { cloneDeep } from '../core/objectManager.js';
import { clamp } from '../geometry/math.js';
import { icon } from '../ui/icons.js';
import {
  buildSelectionDialPatch,
  formatSelectionDialNumber,
  getSelectionDialPropMeta,
  getSelectedObjectsList,
  normalizeSelectionDialProps,
  readSelectionDialPropertyState,
  resolveActiveSelectionDialProp,
} from './selectionDialEngine.js';

const START_DEG = 104; // bottom-left of semicircle
const END_DEG = 256; // top-left of semicircle
const SPAN_DEG = END_DEG - START_DEG; // 152°

function polarPoint(cx, cy, r, deg) {
  const rad = (deg * Math.PI) / 180;
  return {
    x: cx + r * Math.cos(rad),
    y: cy + r * Math.sin(rad),
  };
}

function describeSvgArc(cx, cy, r, startDeg, endDeg) {
  const s = polarPoint(cx, cy, r, startDeg);
  const e = polarPoint(cx, cy, r, endDeg);
  const sweep = endDeg >= startDeg ? 1 : 0;
  const large = Math.abs(endDeg - startDeg) > 180 ? 1 : 0;
  return `M ${s.x.toFixed(2)} ${s.y.toFixed(2)} A ${r} ${r} 0 ${large} ${sweep} ${e.x.toFixed(2)} ${e.y.toFixed(2)}`;
}

/**
 * Right-edge vertically centered semicircular rotary dial controller for quick property editing
 * in the Selection tool (`select`).
 */
export function createSelectionDialController(callbacks) {
  const root = el('div', {
    className: 'sel-dial-dock hidden',
    'data-selection-dial': 'true',
    onClick: (e) => e.stopPropagation(),
    onPointerdown: (e) => e.stopPropagation(),
  });

  let state = {
    doc: null,
    activeTool: 'select',
    selectedIds: [],
    checkedProps: [],
    activeProp: null,
    isMobile: false,
  };

  let dragSession = null; // { propId, baselineObjs, startValue, currentValue, lastAngle, accumDeg, pointerId, wheelRect, changed }
  let isTypingValue = false;

  function renderVisualDial(propId, propState, liveValueOverride = null) {
    const meta = getSelectionDialPropMeta(propId);
    const val = liveValueOverride !== null ? liveValueOverride : propState.value;
    const isEnabled = propState.hasSelection && propState.supported;
    const w = state.isMobile ? 96 : 108;
    const h = state.isMobile ? 178 : 196;
    const cx = w;
    const cy = h * 0.5;
    const trackR = state.isMobile ? 74 : 84;

    const svg = svgEl('svg', {
      class: 'sel-dial-svg',
      viewBox: `0 0 ${w} ${h}`,
      width: w,
      height: h,
      'aria-hidden': 'true',
    });

    // Subtle outer semicircular rim
    svg.appendChild(
      svgEl('path', {
        d: describeSvgArc(cx, cy, trackR, START_DEG, END_DEG),
        fill: 'none',
        stroke: 'var(--border-strong)',
        'stroke-width': 4,
        'stroke-linecap': 'round',
        opacity: isEnabled ? 0.55 : 0.25,
      })
    );

    // Graduated tick marks along the semicircle
    const tickCount = 19;
    const phaseShift = meta.bounded
      ? 0
      : (((val * (meta.degPerUnit || 1)) % 12) + 12) % 12;

    for (let i = 0; i < tickCount; i++) {
      const baseDeg = START_DEG + (i / (tickCount - 1)) * SPAN_DEG;
      const tickDeg = meta.bounded ? baseDeg : clamp(START_DEG + ((baseDeg - START_DEG + phaseShift) % SPAN_DEG), START_DEG, END_DEG);
      const isMajor = i % 3 === 0;
      const pOuter = polarPoint(cx, cy, trackR - 5, tickDeg);
      const pInner = polarPoint(cx, cy, trackR - (isMajor ? 13 : 9), tickDeg);
      svg.appendChild(
        svgEl('line', {
          x1: pInner.x.toFixed(2),
          y1: pInner.y.toFixed(2),
          x2: pOuter.x.toFixed(2),
          y2: pOuter.y.toFixed(2),
          stroke: isMajor ? 'var(--text-secondary)' : 'var(--text-muted)',
          'stroke-width': isMajor ? 1.5 : 1,
          'stroke-linecap': 'round',
          opacity: isEnabled ? (isMajor ? 0.85 : 0.45) : 0.2,
        })
      );
    }

    // Active progress arc + rotary thumb position
    let knobDeg = 180;
    if (meta.bounded) {
      const denom = Math.max(1e-4, propState.max - propState.min);
      const frac = clamp((val - propState.min) / denom, 0, 1);
      knobDeg = START_DEG + frac * SPAN_DEG;
      if (isEnabled && frac > 0.005) {
        svg.appendChild(
          svgEl('path', {
            d: describeSvgArc(cx, cy, trackR, START_DEG, knobDeg),
            fill: 'none',
            stroke: 'var(--accent-primary)',
            'stroke-width': 4.5,
            'stroke-linecap': 'round',
          })
        );
      }
    } else if (dragSession) {
      const deltaDeg = clamp(dragSession.accumDeg * 0.55, -SPAN_DEG * 0.46, SPAN_DEG * 0.46);
      knobDeg = 180 + deltaDeg;
      const fromDeg = Math.min(180, knobDeg);
      const toDeg = Math.max(180, knobDeg);
      if (isEnabled && Math.abs(toDeg - fromDeg) > 1) {
        svg.appendChild(
          svgEl('path', {
            d: describeSvgArc(cx, cy, trackR, fromDeg, toDeg),
            fill: 'none',
            stroke: 'var(--accent-primary)',
            'stroke-width': 4.5,
            'stroke-linecap': 'round',
          })
        );
      }
    } else if (propId === 'rotation') {
      const norm = ((((val % 180) + 270) % 180) - 90) / 90; // -1..1 feel indicator
      knobDeg = clamp(180 + norm * (SPAN_DEG * 0.4), START_DEG + 6, END_DEG - 6);
    }

    const knobPt = polarPoint(cx, cy, trackR, knobDeg);
    svg.appendChild(
      svgEl('circle', {
        cx: knobPt.x.toFixed(2),
        cy: knobPt.y.toFixed(2),
        r: dragSession ? 7 : 5.5,
        fill: isEnabled ? 'var(--accent-bright)' : 'var(--bg-hover)',
        stroke: 'var(--bg-elevated)',
        'stroke-width': 2,
      })
    );

    return svg;
  }

  function applyLivePatch(propId, targetVal, baselineObjs) {
    const patch = buildSelectionDialPatch(propId, targetVal, baselineObjs);
    if (!patch) return null;
    callbacks.onLivePreview?.(patch);
    return patch;
  }

  function commitValue(propId, rawVal, baselineObjs = null) {
    const base = baselineObjs || getSelectedObjectsList(state.doc, state.selectedIds).map((o) => cloneDeep(o));
    const patch = buildSelectionDialPatch(propId, rawVal, base);
    if (!patch) {
      callbacks.onCancelPreview?.();
      return;
    }
    callbacks.onCommitPatch?.(patch);
  }

  function openNumericEditor(propId, propState) {
    if (!propState.hasSelection || !propState.supported) return;
    isTypingValue = true;
    render();
    const input = root.querySelector('[data-dial-input="true"]');
    if (input) {
      input.focus();
      input.select();
    }
  }

  function render() {
    root.innerHTML = '';
    const checkedAll = normalizeSelectionDialProps(state.checkedProps);
    const objs = getSelectedObjectsList(state.doc, state.selectedIds);
    const checked = checkedAll.filter((pid) => {
      const m = getSelectionDialPropMeta(pid);
      return !m.minSelection || objs.length >= m.minSelection;
    });
    const activeProp = resolveActiveSelectionDialProp(checked, state.activeProp);

    const visible = state.activeTool === 'select' && checked.length > 0 && Boolean(activeProp);
    root.classList.toggle('hidden', !visible);
    if (!visible) return;

    root.classList.toggle('is-mobile', state.isMobile);
    root.classList.toggle('is-dragging', Boolean(dragSession));

    const propState = readSelectionDialPropertyState(activeProp, objs);
    const liveVal = dragSession && dragSession.propId === activeProp ? dragSession.currentValue : null;
    const shownVal = liveVal !== null ? liveVal : propState.value;
    const formattedVal = propState.hasSelection && propState.supported
      ? `${formatSelectionDialNumber(shownVal, propState.meta.decimals)}${propState.unit}`
      : propState.hasSelection
      ? 'N/A'
      : '--';

    // 1. Checked-property quick switcher tabs (vertical strip along the left side of the dial)
    const switcher = el('div', {
      className: 'sel-dial-switcher',
      'data-dial-switcher': 'true',
      role: 'tablist',
      'aria-label': 'Propriedades marcadas',
    });

    checked.forEach((pid) => {
      const m = getSelectionDialPropMeta(pid);
      const active = pid === activeProp;
      switcher.appendChild(
        el(
          'button',
          {
            className: `sel-dial-tab ${state.isMobile ? 'touch-target' : ''}`,
            'data-active': String(active),
            'data-dial-tab': pid,
            role: 'tab',
            'aria-selected': String(active),
            title: m.fullLabel,
            onClick: () => {
              if (dragSession) return;
              isTypingValue = false;
              callbacks.onSelectActiveProp?.(pid);
            },
          },
          m.shortLabel
        )
      );
    });

    root.appendChild(switcher);

    // 2. Semicircular Rotary Wheel anchored on right edge
    const wheel = el('div', {
      className: 'sel-dial-wheel',
      'data-dial-wheel': 'true',
      'data-disabled': String(!propState.hasSelection || !propState.supported),
      title: propState.hasSelection
        ? propState.supported
          ? 'Gire ao longo do arco para editar ao vivo (Shift: precisão fina) · Toque no número para digitar'
          : `${propState.meta.fullLabel} não se aplica ao objeto selecionado`
        : 'Selecione um objeto para editar',
    });

    const svgFace = renderVisualDial(activeProp, propState, liveVal);
    wheel.appendChild(svgFace);

    // Center readout & controls inside semicircle
    const readout = el('div', { className: 'sel-dial-readout' });

    readout.appendChild(
      el('div', { className: 'sel-dial-prop-name' }, propState.meta.label)
    );

    if (isTypingValue && propState.hasSelection && propState.supported) {
      let submitted = false;
      const submitInput = (raw) => {
        if (submitted) return;
        submitted = true;
        isTypingValue = false;
        const normalized = String(raw).replace(',', '.').trim();
        const num = Number(normalized);
        if (normalized !== '' && Number.isFinite(num)) {
          commitValue(activeProp, num);
        } else {
          render();
        }
      };

      const inputEl = el('input', {
        type: 'text',
        inputmode: 'decimal',
        className: 'sel-dial-input font-mono-num',
        'data-dial-input': 'true',
        value: formatSelectionDialNumber(propState.value, propState.meta.decimals),
        onPointerdown: (e) => e.stopPropagation(),
        onKeydown: (e) => {
          e.stopPropagation();
          if (e.key === 'Enter') {
            submitInput(e.target.value);
          } else if (e.key === 'Escape') {
            submitted = true;
            isTypingValue = false;
            render();
          }
        },
        onBlur: (e) => submitInput(e.target.value),
      });
      readout.appendChild(inputEl);
    } else {
      const valueBtn = el(
        'button',
        {
          className: 'sel-dial-value-btn font-mono-num',
          'data-dial-value-btn': 'true',
          disabled: !propState.hasSelection || !propState.supported,
          title: propState.hasSelection && propState.supported ? 'Clique ou toque para digitar valor exato' : '',
          onPointerdown: (e) => e.stopPropagation(),
          onClick: (e) => {
            e.stopPropagation();
            openNumericEditor(activeProp, propState);
          },
        },
        formattedVal
      );
      readout.appendChild(valueBtn);
    }

    // Sub-hint / Reset button row
    const footerRow = el('div', { className: 'sel-dial-subrow' });
    if (!propState.hasSelection) {
      footerRow.appendChild(el('span', { className: 'sel-dial-hint' }, 'Sem seleção'));
    } else if (!propState.supported) {
      footerRow.appendChild(
        el('span', { className: 'sel-dial-hint' }, propState.meta.minSelection === 2 ? 'Sel. ≥ 2' : 'Incompatível')
      );
    } else if (propState.meta.resetValue !== null) {
      footerRow.appendChild(
        el(
          'button',
          {
            className: 'sel-dial-reset-btn',
            'data-dial-reset': 'true',
            title: `Restaurar ${propState.meta.fullLabel} (${propState.meta.resetValue}${propState.unit})`,
            onPointerdown: (e) => e.stopPropagation(),
            onClick: (e) => {
              e.stopPropagation();
              commitValue(activeProp, propState.meta.resetValue);
            },
          },
          [icon('rotateCcw', 11), el('span', {}, String(propState.meta.resetValue) + propState.unit)]
        )
      );
    } else if (propState.mixed) {
      footerRow.appendChild(el('span', { className: 'sel-dial-hint' }, 'Misto'));
    } else {
      footerRow.appendChild(el('span', { className: 'sel-dial-hint' }, state.isMobile ? 'Gire / Toque' : 'Gire ou digite'));
    }
    readout.appendChild(footerRow);

    wheel.appendChild(readout);

    // Rotary drag interaction on the semicircular wheel
    wheel.addEventListener('pointerdown', (e) => {
      if (e.button !== undefined && e.button !== 0) return;
      if (isTypingValue) return;
      if (!propState.hasSelection || !propState.supported) return;

      e.preventDefault();
      e.stopPropagation();
      try {
        wheel.setPointerCapture(e.pointerId);
      } catch {
        // Ignore
      }

      const rect = wheel.getBoundingClientRect();
      const cx = rect.right;
      const cy = rect.top + rect.height * 0.5;
      const startAngle = Math.atan2(e.clientY - cy, e.clientX - cx);
      const baselineObjs = objs.map((o) => cloneDeep(o));

      dragSession = {
        propId: activeProp,
        baselineObjs,
        propState,
        startValue: propState.value,
        currentValue: propState.value,
        lastAngle: startAngle,
        lastClientY: e.clientY,
        accumDeg: 0,
        pointerId: e.pointerId,
        cx,
        cy,
        changed: false,
      };
      root.classList.add('is-dragging');
    });

    wheel.addEventListener('pointermove', (e) => {
      if (!dragSession || dragSession.pointerId !== e.pointerId) return;
      e.preventDefault();
      e.stopPropagation();

      const dx = e.clientX - dragSession.cx;
      const dy = e.clientY - dragSession.cy;
      const radius = Math.hypot(dx, dy);
      const curAngle = Math.atan2(dy, dx);

      let stepDeg = 0;
      if (radius >= 16) {
        let dRad = curAngle - dragSession.lastAngle;
        if (dRad < -Math.PI) dRad += Math.PI * 2;
        if (dRad > Math.PI) dRad -= Math.PI * 2;
        stepDeg = (dRad * 180) / Math.PI;
      } else {
        // Vertical fallback very close to right axis
        stepDeg = (dragSession.lastClientY - e.clientY) * 0.75;
      }

      dragSession.lastAngle = curAngle;
      dragSession.lastClientY = e.clientY;

      const precision = e.shiftKey ? 0.1 : radius < 42 ? 0.45 : 1;
      dragSession.accumDeg += stepDeg * precision;

      const meta = dragSession.propState.meta;
      const rawNext = dragSession.startValue + dragSession.accumDeg / Math.max(0.1, meta.degPerUnit || 1);
      const clampedNext = clamp(rawNext, meta.min, dragSession.propState.max);
      const roundedNext =
        meta.decimals <= 0
          ? Math.round(clampedNext)
          : Math.round(clampedNext * 10 ** meta.decimals) / 10 ** meta.decimals;

      if (Math.abs(roundedNext - dragSession.startValue) > 1e-4) {
        dragSession.changed = true;
      }
      dragSession.currentValue = roundedNext;

      const patch = applyLivePatch(dragSession.propId, roundedNext, dragSession.baselineObjs);
      if (patch) {
        const valBtn = wheel.querySelector('[data-dial-value-btn="true"]');
        if (valBtn) {
          valBtn.textContent = `${formatSelectionDialNumber(patch.appliedValue, meta.decimals)}${dragSession.propState.unit}`;
        }
        const oldSvg = wheel.querySelector('.sel-dial-svg');
        const newSvg = renderVisualDial(dragSession.propId, dragSession.propState, patch.appliedValue);
        if (oldSvg && oldSvg.parentNode === wheel) {
          wheel.replaceChild(newSvg, oldSvg);
        }
      }
    });

    const endDrag = (e, cancelled = false) => {
      if (!dragSession || dragSession.pointerId !== e.pointerId) return;
      try {
        wheel.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore
      }
      const sess = dragSession;
      dragSession = null;
      root.classList.remove('is-dragging');

      if (cancelled || !sess.changed) {
        callbacks.onCancelPreview?.();
        render();
        return;
      }
      commitValue(sess.propId, sess.currentValue, sess.baselineObjs);
    };

    wheel.addEventListener('pointerup', (e) => endDrag(e, false));
    wheel.addEventListener('pointercancel', (e) => endDrag(e, true));

    wheel.addEventListener(
      'wheel',
      (e) => {
        if (isTypingValue || !propState.hasSelection || !propState.supported) return;
        e.preventDefault();
        e.stopPropagation();
        const dir = e.deltaY < 0 ? 1 : -1;
        const mult = e.shiftKey ? 5 : e.altKey ? 0.2 : 1;
        const nextVal = clamp(
          propState.value + dir * propState.meta.step * mult,
          propState.meta.min,
          propState.max
        );
        commitValue(activeProp, nextVal);
      },
      { passive: false }
    );

    root.appendChild(wheel);
  }

  return {
    el: root,
    update(nextState) {
      if (dragSession) return;
      state = { ...state, ...nextState };
      render();
    },
    isInteracting: () => Boolean(dragSession) || isTypingValue,
  };
}
