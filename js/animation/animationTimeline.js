/**
 * Touch-friendly Liquid Glass Light Keyframe Timeline & Transport bar.
 * Features:
 * - Free horizontal dragging of individual property keyframes & object summary groups
 * - Batch keyframe actions: Duplicate, Reverse, Time-Scale
 * - Embedded visual cubic-Bezier curve editor drawer
 * - In/Out work-area range loop markers & toggle
 * - Horizontal zoom (100%..800%, Fit, Ctrl/Cmd+Wheel) with smooth horizontal scrolling
 *   and sticky left track labels
 */

import { el } from '../core/dom.js';
import { icon } from '../ui/icons.js';
import { ANIM_FPS_OPTIONS } from './animationSchema.js';
import { createTimelineBezierEditor } from './animationTimelineBezier.js';

function formatSec(ms) {
  return `${(Math.max(0, Number(ms) || 0) / 1000).toFixed(2)}s`;
}

function clampZoom(z) {
  const n = Number(z);
  if (!Number.isFinite(n)) return 1;
  return Math.max(1, Math.min(8, Math.round(n * 100) / 100));
}

function buildRulerTickFractions(zoom, durMs) {
  const baseCount = zoom >= 6 ? 20 : zoom >= 4 ? 16 : zoom >= 2.5 ? 10 : zoom >= 1.5 ? 8 : 4;
  // Cap ticks sensibly on very short timelines
  const maxByDur = Math.max(2, Math.floor((durMs / 1000) * (zoom >= 3 ? 5 : 2)));
  const segs = Math.max(2, Math.min(baseCount, Math.max(4, maxByDur)));
  const out = [];
  for (let i = 0; i <= segs; i++) out.push(i / segs);
  return out;
}

export function createAnimationTimeline({
  onTogglePlay,
  onSeek,
  onStepFrame,
  onJumpStart,
  onJumpEnd,
  onToggleLoop,
  onTogglePingPong,
  onToggleWorkArea,
  onChangeWorkArea,
  onChangeDuration,
  onChangeFps,
  onChangeSpeed,
  onSelectObject,
  onFocusTrack,
  onSelectKeyframe,
  onMoveKeyframe,
  onMoveKeyframeGroup,
  onAddKeyframe,
  onDeleteSelectedKeyframe,
  onDeleteKeyframe,
  onDuplicateKeyframes,
  onReverseKeyframes,
  onScaleKeyframes,
  onUpdateKeyframeEasing,
  onBeginEdit,
  onToggleExpanded,
}) {
  const root = el('div', { className: 'anim-timeline' });
  const transportRow = el('div', { className: 'anim-transport' });
  const miniScrubRow = el('div', { className: 'anim-mini-scrub-row' });
  const settingsRow = el('div', { className: 'anim-tl-settings' });
  const bezierDrawer = createTimelineBezierEditor({
    onBeginEdit: () => onBeginEdit?.(),
    onChange: (easingId, bezier, committed) => {
      onUpdateKeyframeEasing?.(easingId, bezier, committed);
    },
    onClose: () => {
      bezierOpen = false;
      root.classList.remove('is-bezier-open');
      root.closest?.('.anim-timeline-card')?.classList.remove('is-bezier-open');
      bezierDrawer.el.style.display = 'none';
      const btn = settingsRow.querySelector('.anim-bezier-toggle-btn');
      if (btn) {
        btn.classList.remove('is-active');
        btn.setAttribute('aria-pressed', 'false');
      }
    },
  });
  bezierDrawer.el.style.display = 'none';

  const zoomBar = el('div', { className: 'anim-tl-zoom-bar' });
  const lanesWrap = el('div', { className: 'anim-lanes-wrap' });
  root.append(transportRow, miniScrubRow, settingsRow, bezierDrawer.el, zoomBar, lanesWrap);

  let activeScrubEl = null;
  let timelineZoom = 1;
  let savedScrollLeft = 0;
  let bezierOpen = false;
  let lastRenderCtx = null;

  // Ctrl/Cmd + wheel smooth zoom on timeline lanes
  lanesWrap.addEventListener(
    'wheel',
    (e) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.18 : 1 / 1.18;
      setTimelineZoom(timelineZoom * factor);
    },
    { passive: false }
  );

  lanesWrap.addEventListener('scroll', () => {
    savedScrollLeft = lanesWrap.scrollLeft;
  });

  function setTimelineZoom(nextZ) {
    const clean = clampZoom(nextZ);
    if (Math.abs(clean - timelineZoom) < 0.001) return;
    const prevRatio = lanesWrap.scrollWidth > 0
      ? (lanesWrap.scrollLeft + lanesWrap.clientWidth * 0.5) / lanesWrap.scrollWidth
      : 0;
    timelineZoom = clean;
    if (lastRenderCtx) render(lastRenderCtx);
    window.requestAnimationFrame(() => {
      if (timelineZoom <= 1.01) {
        lanesWrap.scrollLeft = 0;
      } else {
        const target = prevRatio * lanesWrap.scrollWidth - lanesWrap.clientWidth * 0.5;
        lanesWrap.scrollLeft = Math.max(0, target);
      }
      savedScrollLeft = lanesWrap.scrollLeft;
    });
  }

  function isSameEntry(selKf, objId, propPath, kfId) {
    if (!selKf || selKf.objId !== objId) return false;
    if (selKf.propPath) {
      return selKf.propPath === propPath && selKf.kfId === kfId;
    }
    return Array.isArray(selKf.entries) && selKf.entries.some((e) => e.propPath === propPath && e.kfId === kfId);
  }

  function isGroupSelected(selKf, objId, entries) {
    if (!selKf || selKf.objId !== objId || !Array.isArray(entries) || entries.length === 0) return false;
    if (selKf.propPath) {
      return entries.some((e) => e.propPath === selKf.propPath && e.kfId === selKf.kfId);
    }
    return Array.isArray(selKf.entries) && entries.every((e) => selKf.entries.some((s) => s.propPath === e.propPath && s.kfId === e.kfId));
  }

  function attachFreeDrag({ diamond, trackEl, dur, initialMs, onClickOnly, onDragMove, onDragEnd }) {
    let dragging = false;
    let moved = false;
    let startX = 0;
    let activePointerId = null;
    let dragTip = null;
    let latestMs = initialMs;

    const showTip = (pct, ms) => {
      if (!dragTip) {
        dragTip = el('div', { className: 'anim-kf-drag-tip' });
        trackEl.appendChild(dragTip);
      }
      dragTip.textContent = formatSec(ms);
      dragTip.style.left = `${pct}%`;
    };

    const removeTip = () => {
      if (dragTip) {
        dragTip.remove();
        dragTip = null;
      }
    };

    const calcFromEvent = (e) => {
      const rect = trackEl.getBoundingClientRect();
      if (rect.width <= 0) return { ratio: 0, ms: 0 };
      const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      return { ratio, ms: Math.round(ratio * dur) };
    };

    diamond.addEventListener('pointerdown', (e) => {
      if (e.button !== undefined && e.button !== 0) return;
      e.stopPropagation();
      e.preventDefault();
      dragging = true;
      moved = false;
      startX = e.clientX;
      latestMs = initialMs;
      activePointerId = e.pointerId;
      diamond.classList.add('is-dragging');
      try { diamond.setPointerCapture?.(e.pointerId); } catch { /* noop */ }
      onBeginEdit?.();
    });

    diamond.addEventListener('pointermove', (e) => {
      if (!dragging || e.pointerId !== activePointerId) return;
      if (!moved && Math.abs(e.clientX - startX) < 3) return;
      moved = true;
      const { ratio, ms } = calcFromEvent(e);
      latestMs = ms;
      const pct = ratio * 100;
      diamond.style.left = `${pct}%`;
      showTip(pct, ms);
      updatePlayheadFast(ms, dur);
      onDragMove?.(ms);
    });

    const finish = (e) => {
      if (!dragging || e.pointerId !== activePointerId) return;
      dragging = false;
      activePointerId = null;
      diamond.classList.remove('is-dragging');
      removeTip();
      try { diamond.releasePointerCapture?.(e.pointerId); } catch { /* noop */ }
      if (!moved) {
        onClickOnly?.();
      } else {
        const { ms } = calcFromEvent(e);
        latestMs = ms;
        onDragEnd?.(latestMs);
      }
    };

    diamond.addEventListener('pointerup', finish);
    diamond.addEventListener('pointercancel', finish);
  }

  function attachWorkHandleDrag({ handleEl, trackEl, bandEl, which, dur, getBounds, onUpdate }) {
    let dragging = false;
    let pointerId = null;

    const calcMs = (e) => {
      const rect = trackEl.getBoundingClientRect();
      if (rect.width <= 0) return 0;
      const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      return Math.round(ratio * dur);
    };

    const paintBand = (s, e) => {
      const sPct = Math.max(0, Math.min(100, (s / dur) * 100));
      const ePct = Math.max(0, Math.min(100, (e / dur) * 100));
      bandEl.style.left = `${sPct}%`;
      bandEl.style.width = `${Math.max(0, ePct - sPct)}%`;
    };

    handleEl.addEventListener('pointerdown', (e) => {
      if (e.button !== undefined && e.button !== 0) return;
      e.stopPropagation();
      e.preventDefault();
      dragging = true;
      pointerId = e.pointerId;
      handleEl.classList.add('is-dragging');
      try { handleEl.setPointerCapture?.(e.pointerId); } catch { /* noop */ }
      onBeginEdit?.();
    });

    handleEl.addEventListener('pointermove', (e) => {
      if (!dragging || e.pointerId !== pointerId) return;
      const minSpan = Math.min(100, dur);
      const { startMs, endMs } = getBounds();
      const raw = calcMs(e);
      let nextStart = startMs;
      let nextEnd = endMs;
      if (which === 'start') {
        nextStart = Math.max(0, Math.min(endMs - minSpan, raw));
      } else {
        nextEnd = Math.min(dur, Math.max(startMs + minSpan, raw));
      }
      paintBand(nextStart, nextEnd);
      onUpdate?.(nextStart, nextEnd, false);
    });

    const finish = (e) => {
      if (!dragging || e.pointerId !== pointerId) return;
      dragging = false;
      pointerId = null;
      handleEl.classList.remove('is-dragging');
      try { handleEl.releasePointerCapture?.(e.pointerId); } catch { /* noop */ }
      const minSpan = Math.min(100, dur);
      const { startMs, endMs } = getBounds();
      const raw = calcMs(e);
      let nextStart = startMs;
      let nextEnd = endMs;
      if (which === 'start') {
        nextStart = Math.max(0, Math.min(endMs - minSpan, raw));
      } else {
        nextEnd = Math.min(dur, Math.max(startMs + minSpan, raw));
      }
      onUpdate?.(nextStart, nextEnd, true);
    };

    handleEl.addEventListener('pointerup', finish);
    handleEl.addEventListener('pointercancel', finish);
  }

  function render(ctx) {
    lastRenderCtx = ctx;
    const {
      anim,
      playheadMs,
      isPlaying,
      speed,
      selectedObjectId,
      selectedKeyframe = null,
      activeKeyframeMeta = null,
      canAddKeyframe = false,
      canDeleteKeyframe = false,
      canBatchKeyframes = false,
      focusedParamPath,
      artboardObjects,
      findParamLabel,
      expanded = true,
    } = ctx;

    const dur = Math.max(500, anim?.durationMs || 4000);
    const pct = Math.max(0, Math.min(100, (playheadMs / dur) * 100));
    const workEnabled = Boolean(anim?.workAreaEnabled);
    let workStartMs = Math.max(0, Math.min(dur - 100, Number(anim?.workAreaStartMs) || 0));
    let workEndMs = Math.max(workStartMs + Math.min(100, dur), Math.min(dur, Number(anim?.workAreaEndMs ?? dur)));
    const workStartPct = Math.max(0, Math.min(100, (workStartMs / dur) * 100));
    const workEndPct = Math.max(0, Math.min(100, (workEndMs / dur) * 100));
    const zoomTrackPct = `${Math.round(timelineZoom * 100)}%`;

    root.classList.toggle('is-collapsed', !expanded);
    const showBezier = expanded && bezierOpen;
    root.classList.toggle('is-bezier-open', showBezier);
    root.closest?.('.anim-timeline-card')?.classList.toggle('is-bezier-open', showBezier);
    root.style.setProperty('--anim-tl-track-width', zoomTrackPct);

    // Transport buttons
    transportRow.innerHTML = '';
    const transportLeft = el('div', { className: 'anim-transport-group' }, [
      el(
        'button',
        { type: 'button', className: 'anim-tbtn', 'aria-label': 'Início', title: 'Ir para o início', onClick: () => onJumpStart?.() },
        icon('skipBack', 16)
      ),
      el(
        'button',
        { type: 'button', className: 'anim-tbtn', 'aria-label': 'Quadro anterior', title: 'Quadro anterior', onClick: () => onStepFrame?.(-1) },
        icon('chevronLeft', 16)
      ),
      el(
        'button',
        {
          type: 'button',
          className: `anim-tbtn is-play${isPlaying ? ' is-playing' : ''}`,
          'aria-label': isPlaying ? 'Pausar' : 'Reproduzir',
          title: isPlaying ? 'Pausar (Espaço)' : 'Reproduzir (Espaço)',
          onClick: () => onTogglePlay?.(),
        },
        icon(isPlaying ? 'pause' : 'play', 18)
      ),
      el(
        'button',
        { type: 'button', className: 'anim-tbtn', 'aria-label': 'Próximo quadro', title: 'Próximo quadro', onClick: () => onStepFrame?.(1) },
        icon('chevronRight', 16)
      ),
      el(
        'button',
        { type: 'button', className: 'anim-tbtn', 'aria-label': 'Fim', title: 'Ir para o fim', onClick: () => onJumpEnd?.() },
        icon('skipForward', 16)
      ),
    ]);

    const timecodeEl = el('div', { className: 'anim-timecode', 'aria-live': 'off' }, [
      el('span', { className: 'anim-tc-now' }, formatSec(playheadMs)),
      el('span', { className: 'anim-tc-sep' }, ' / '),
      el('span', { className: 'anim-tc-total' }, formatSec(dur)),
    ]);

    const toggleBtn = el(
      'button',
      {
        type: 'button',
        className: `anim-tbtn anim-tl-toggle-btn${expanded ? ' is-active' : ''}`,
        title: expanded ? 'Ocultar timeline' : 'Mostrar timeline',
        'aria-label': expanded ? 'Ocultar timeline' : 'Mostrar timeline',
        'aria-expanded': String(Boolean(expanded)),
        onClick: () => onToggleExpanded?.(),
      },
      icon(expanded ? 'chevronDown' : 'chevronUp', 16)
    );

    const transportModes = el('div', { className: 'anim-transport-group anim-transport-modes' }, [
      el(
        'button',
        {
          type: 'button',
          className: 'anim-tbtn anim-kf-quick-btn',
          title: 'Adicionar keyframe no cursor',
          'aria-label': 'Adicionar keyframe',
          disabled: !canAddKeyframe,
          onClick: () => onAddKeyframe?.(),
        },
        icon('plus', 15)
      ),
      el(
        'button',
        {
          type: 'button',
          className: `anim-tbtn anim-kf-quick-btn is-danger${canDeleteKeyframe ? ' is-ready' : ''}`,
          title: 'Excluir keyframe selecionado (Delete)',
          'aria-label': 'Excluir keyframe selecionado',
          disabled: !canDeleteKeyframe,
          onClick: () => onDeleteSelectedKeyframe?.(),
        },
        icon('trash', 15)
      ),
      el(
        'button',
        {
          type: 'button',
          className: `anim-tbtn anim-workarea-btn${workEnabled ? ' is-active' : ''}`,
          title: workEnabled ? 'Desativar loop do trecho selecionado (In/Out)' : 'Repetir apenas o trecho selecionado (In/Out)',
          'aria-label': 'Loop do trecho selecionado',
          'aria-pressed': String(workEnabled),
          onClick: () => onToggleWorkArea?.(),
        },
        el('span', { className: 'anim-workarea-label' }, 'I/O')
      ),
      el(
        'button',
        {
          type: 'button',
          className: `anim-tbtn${anim?.loop ? ' is-active' : ''}`,
          title: 'Repetir em loop',
          'aria-label': 'Repetir em loop',
          'aria-pressed': String(Boolean(anim?.loop)),
          onClick: () => onToggleLoop?.(),
        },
        icon('repeat', 15)
      ),
      el(
        'button',
        {
          type: 'button',
          className: `anim-tbtn${anim?.pingPong ? ' is-active' : ''}`,
          title: 'Ida e volta (Ping-Pong)',
          'aria-label': 'Ida e volta',
          'aria-pressed': String(Boolean(anim?.pingPong)),
          onClick: () => onTogglePingPong?.(),
        },
        icon('swap', 15)
      ),
    ]);

    const transportRight = el('div', { className: 'anim-transport-right' }, [
      transportModes,
      toggleBtn,
    ]);

    transportRow.append(transportLeft, timecodeEl, transportRight);

    // Reusable scrub binding (used by mini bar, ruler, and lanes)
    const bindScrub = (targetEl) => {
      const calcMs = (clientX) => {
        const rect = targetEl.getBoundingClientRect();
        if (rect.width <= 0) return 0;
        const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
        return Math.round(ratio * dur);
      };
      targetEl.addEventListener('pointerdown', (e) => {
        if (e.target.closest('.anim-kf-diamond') || e.target.closest('.anim-work-handle')) return;
        e.preventDefault();
        activeScrubEl = targetEl;
        try { targetEl.setPointerCapture?.(e.pointerId); } catch { /* noop */ }
        onSeek?.(calcMs(e.clientX));
      });
      targetEl.addEventListener('pointermove', (e) => {
        if (activeScrubEl !== targetEl) return;
        onSeek?.(calcMs(e.clientX));
      });
      const stopScrub = (e) => {
        if (activeScrubEl === targetEl) {
          try { targetEl.releasePointerCapture?.(e.pointerId); } catch { /* noop */ }
          activeScrubEl = null;
        }
      };
      targetEl.addEventListener('pointerup', stopScrub);
      targetEl.addEventListener('pointercancel', stopScrub);
    };

    // Always-visible mini scrub bar (shown when full tracks are collapsed)
    miniScrubRow.innerHTML = '';
    const miniTrack = el('div', {
      className: 'anim-mini-scrub-track',
      role: 'slider',
      'aria-label': 'Cursor da linha do tempo',
      'aria-valuemin': '0',
      'aria-valuemax': String(dur),
      'aria-valuenow': String(Math.round(playheadMs)),
    }, [
      workEnabled
        ? el('div', {
            className: 'anim-mini-work-band',
            style: { left: `${workStartPct}%`, width: `${Math.max(0, workEndPct - workStartPct)}%` },
          })
        : null,
      el('div', { className: 'anim-mini-scrub-fill', style: { width: `${pct}%` } }),
      el('div', { className: 'anim-mini-scrub-thumb', style: { left: `${pct}%` } }),
    ]);
    bindScrub(miniTrack);
    miniScrubRow.append(miniTrack);

    // Compact timing settings row + batch keyframe tools + Bezier drawer trigger
    settingsRow.innerHTML = '';
    const durInput = el('input', {
      type: 'number',
      className: 'anim-mini-input',
      min: '0.5',
      max: '30',
      step: '0.5',
      value: (dur / 1000).toFixed(1),
      'aria-label': 'Duração em segundos',
      onChange: () => {
        const s = Number(durInput.value);
        if (Number.isFinite(s) && s >= 0.5 && s <= 30) {
          onChangeDuration?.(Math.round(s * 1000));
        }
      },
    });
    const fpsSel = el(
      'select',
      {
        className: 'anim-mini-select',
        'aria-label': 'Quadros por segundo',
        onChange: () => onChangeFps?.(Number(fpsSel.value)),
      },
      ANIM_FPS_OPTIONS.map((f) => el('option', { value: String(f), selected: f === (anim?.fps || 30) }, `${f} fps`))
    );
    fpsSel.value = String(anim?.fps || 30);

    const speedSel = el(
      'select',
      {
        className: 'anim-mini-select',
        'aria-label': 'Velocidade de reprodução',
        onChange: () => onChangeSpeed?.(Number(speedSel.value)),
      },
      [0.25, 0.5, 1, 1.5, 2].map((sp) => el('option', { value: String(sp), selected: sp === speed }, `${sp}×`))
    );
    speedSel.value = String(speed || 1);

    const scaleSel = el(
      'select',
      {
        className: 'anim-mini-select anim-tl-scale-select',
        'aria-label': 'Escalar tempo dos keyframes',
        title: 'Escalar intervalo temporal dos keyframes (trilha/seleção/objeto)',
        disabled: !canBatchKeyframes,
        onChange: () => {
          const factor = Number(scaleSel.value);
          scaleSel.value = '';
          if (Number.isFinite(factor) && factor > 0) {
            onScaleKeyframes?.(factor);
          }
        },
      },
      [
        el('option', { value: '' }, 'Tempo ×'),
        el('option', { value: '0.5' }, '0.5× (2× rápido)'),
        el('option', { value: '0.75' }, '0.75×'),
        el('option', { value: '1.25' }, '1.25×'),
        el('option', { value: '1.5' }, '1.5×'),
        el('option', { value: '2' }, '2× (lento)'),
      ]
    );
    scaleSel.value = '';

    const bezierBtn = el(
      'button',
      {
        type: 'button',
        className: `anim-tl-kf-btn anim-bezier-toggle-btn${bezierOpen ? ' is-active' : ''}`,
        title: 'Abrir editor visual de curva Bézier',
        'aria-label': 'Editor de curva Bézier',
        'aria-pressed': String(bezierOpen),
        onClick: () => {
          bezierOpen = !bezierOpen;
          root.classList.toggle('is-bezier-open', bezierOpen);
          root.closest?.('.anim-timeline-card')?.classList.toggle('is-bezier-open', bezierOpen);
          bezierDrawer.el.style.display = bezierOpen ? 'flex' : 'none';
          bezierBtn.classList.toggle('is-active', bezierOpen);
          bezierBtn.setAttribute('aria-pressed', String(bezierOpen));
        },
      },
      [icon('sliders', 13), el('span', {}, 'Bézier')]
    );

    const kfActionGroup = el('div', { className: 'anim-tl-kf-actions' }, [
      el(
        'button',
        {
          type: 'button',
          className: 'anim-tl-kf-btn',
          disabled: !canAddKeyframe,
          title: 'Adicionar keyframe no cursor',
          onClick: () => onAddKeyframe?.(),
        },
        [icon('plus', 13), el('span', {}, 'Key')]
      ),
      el(
        'button',
        {
          type: 'button',
          className: 'anim-tl-kf-btn',
          disabled: !canBatchKeyframes,
          title: 'Duplicar keyframes (seleção, trilha focada ou objeto)',
          onClick: () => onDuplicateKeyframes?.(),
        },
        [icon('copy', 13), el('span', {}, 'Dupl.')]
      ),
      el(
        'button',
        {
          type: 'button',
          className: 'anim-tl-kf-btn',
          disabled: !canBatchKeyframes,
          title: 'Inverter ordem temporal dos keyframes',
          onClick: () => onReverseKeyframes?.(),
        },
        [icon('swap', 13), el('span', {}, 'Inv.')]
      ),
      scaleSel,
      bezierBtn,
      el(
        'button',
        {
          type: 'button',
          className: 'anim-tl-kf-btn is-danger',
          disabled: !canDeleteKeyframe,
          title: 'Excluir keyframe selecionado (Delete)',
          onClick: () => onDeleteSelectedKeyframe?.(),
        },
        [icon('trash', 13), el('span', {}, 'Excluir')]
      ),
    ]);

    const timingGroup = el('div', { className: 'anim-tl-timing-group' }, [
      el('label', { className: 'anim-mini-field' }, [el('span', {}, 'Dur.'), durInput, el('span', {}, 's')]),
      el('label', { className: 'anim-mini-field' }, [el('span', {}, 'FPS'), fpsSel]),
      el('label', { className: 'anim-mini-field' }, [el('span', {}, 'Vel.'), speedSel]),
    ]);

    settingsRow.append(timingGroup, kfActionGroup);

    // Sync embedded visual Bezier editor
    bezierDrawer.el.style.display = showBezier ? 'flex' : 'none';
    bezierDrawer.update({
      easing: activeKeyframeMeta?.easing || 'easeInOut',
      bezier: activeKeyframeMeta?.bezier || null,
      label: activeKeyframeMeta?.label || '',
      enabled: Boolean(activeKeyframeMeta),
    });

    // Horizontal zoom toolbar
    zoomBar.innerHTML = '';
    const zoomReadout = el('span', { className: 'anim-tl-zoom-readout' }, `${Math.round(timelineZoom * 100)}%`);
    const zoomSlider = el('input', {
      type: 'range',
      className: 'anim-tl-zoom-slider',
      min: '1',
      max: '8',
      step: '0.25',
      value: String(timelineZoom),
      'aria-label': 'Zoom horizontal da timeline',
      onInput: () => {
        zoomReadout.textContent = `${Math.round(Number(zoomSlider.value) * 100)}%`;
      },
      onChange: () => {
        setTimelineZoom(Number(zoomSlider.value));
      },
    });
    zoomSlider.value = String(timelineZoom);

    zoomBar.append(
      el('span', { className: 'anim-tl-zoom-label' }, workEnabled ? `Loop ${formatSec(workStartMs)}–${formatSec(workEndMs)}` : 'Timeline'),
      el('div', { className: 'anim-tl-zoom-controls' }, [
        el(
          'button',
          {
            type: 'button',
            className: 'anim-tl-zoom-btn',
            title: 'Reduzir zoom horizontal',
            'aria-label': 'Reduzir zoom',
            disabled: timelineZoom <= 1.01,
            onClick: () => setTimelineZoom(timelineZoom / 1.35),
          },
          icon('minus', 12)
        ),
        zoomSlider,
        el(
          'button',
          {
            type: 'button',
            className: 'anim-tl-zoom-btn',
            title: 'Aumentar zoom horizontal',
            'aria-label': 'Aumentar zoom',
            disabled: timelineZoom >= 7.99,
            onClick: () => setTimelineZoom(timelineZoom * 1.35),
          },
          icon('plus', 12)
        ),
        zoomReadout,
        el(
          'button',
          {
            type: 'button',
            className: 'anim-tl-zoom-fit-btn',
            title: 'Ajustar toda a duração na largura visível',
            disabled: timelineZoom <= 1.01,
            onClick: () => setTimelineZoom(1),
          },
          'Ajustar'
        ),
      ])
    );

    // Ruler & Track Lanes (sticky left labels + horizontally zoomable track canvas)
    const prevScroll = savedScrollLeft;
    lanesWrap.innerHTML = '';
    const ticks = buildRulerTickFractions(timelineZoom, dur);
    const rulerTrack = el('div', { className: 'anim-ruler-track anim-tl-zoomable' });

    ticks.forEach((tk, idx) => {
      const edgeCls = idx === 0 ? ' is-first' : idx === ticks.length - 1 ? ' is-last' : '';
      rulerTrack.appendChild(
        el(
          'span',
          { className: `anim-ruler-tick${edgeCls}`, style: { left: `${tk * 100}%` } },
          `${((tk * dur) / 1000).toFixed(timelineZoom >= 2.5 ? 2 : 1)}s`
        )
      );
    });

    // Work-area In/Out range overlay on ruler
    if (workEnabled) {
      const workBand = el('div', {
        className: 'anim-work-band',
        style: { left: `${workStartPct}%`, width: `${Math.max(0, workEndPct - workStartPct)}%` },
      });
      const inHandle = el('button', {
        type: 'button',
        className: 'anim-work-handle is-in',
        title: `Início do loop: ${formatSec(workStartMs)} (arraste)`,
        'aria-label': 'Início do trecho em loop',
      });
      const outHandle = el('button', {
        type: 'button',
        className: 'anim-work-handle is-out',
        title: `Fim do loop: ${formatSec(workEndMs)} (arraste)`,
        'aria-label': 'Fim do trecho em loop',
      });
      workBand.append(inHandle, outHandle);
      rulerTrack.appendChild(workBand);

      const getBounds = () => ({ startMs: workStartMs, endMs: workEndMs });
      const handleWorkUpdate = (s, e, committed) => {
        workStartMs = s;
        workEndMs = e;
        onChangeWorkArea?.(s, e, committed);
      };
      attachWorkHandleDrag({ handleEl: inHandle, trackEl: rulerTrack, bandEl: workBand, which: 'start', dur, getBounds, onUpdate: handleWorkUpdate });
      attachWorkHandleDrag({ handleEl: outHandle, trackEl: rulerTrack, bandEl: workBand, which: 'end', dur, getBounds, onUpdate: handleWorkUpdate });
    }

    const playheadHead = el('div', { className: 'anim-playhead-line', style: { left: `${pct}%` } }, [
      el('div', { className: 'anim-playhead-knob' }),
    ]);
    rulerTrack.appendChild(playheadHead);
    bindScrub(rulerTrack);

    const rulerRow = el('div', { className: 'anim-lane-row anim-ruler-row' }, [
      el('div', { className: 'anim-lane-label anim-sticky-label' }, 'Tempo'),
      el('div', { className: 'anim-lane-viewport' }, [rulerTrack]),
    ]);

    const innerGrid = el('div', { className: 'anim-lanes-inner' });
    innerGrid.appendChild(rulerRow);

    const trackList = el('div', { className: 'anim-lanes-list' });
    const animatedObjIds = Object.keys(anim?.tracks || {});
    const allShown = [...artboardObjects];

    const appendWorkTint = (laneEl) => {
      if (!workEnabled) return;
      laneEl.appendChild(
        el('div', {
          className: 'anim-lane-work-tint',
          style: { left: `${workStartPct}%`, width: `${Math.max(0, workEndPct - workStartPct)}%` },
          'aria-hidden': 'true',
        })
      );
    };

    if (allShown.length === 0) {
      trackList.appendChild(el('div', { className: 'anim-tl-empty' }, 'Nenhum objeto nesta prancheta.'));
    } else {
      allShown.forEach((obj) => {
        const objTracks = anim?.tracks?.[obj.id] || {};
        const isSel = obj.id === selectedObjectId;
        const propKeys = Object.keys(objTracks);

        const summaryLane = el('div', { className: 'anim-lane-track anim-tl-zoomable' });
        appendWorkTint(summaryLane);
        summaryLane.appendChild(el('div', { className: 'anim-playhead-line is-thin', style: { left: `${pct}%` } }));

        const timeGroups = new Map();
        propKeys.forEach((pp) => {
          (objTracks[pp]?.keyframes || []).forEach((kf) => {
            const bucket = Math.round(kf.timeMs / 15);
            if (!timeGroups.has(bucket)) {
              timeGroups.set(bucket, { timeMs: kf.timeMs, entries: [] });
            }
            timeGroups.get(bucket).entries.push({ propPath: pp, kfId: kf.id });
          });
        });

        timeGroups.forEach((grp) => {
          const leftPct = Math.max(0, Math.min(100, (grp.timeMs / dur) * 100));
          const grpSelected = isGroupSelected(selectedKeyframe, obj.id, grp.entries);
          const isNear = Math.abs(grp.timeMs - playheadMs) <= 40;
          const diamond = el('button', {
            type: 'button',
            className: `anim-kf-diamond is-summary${isNear ? ' is-near' : ''}${grpSelected ? ' is-selected' : ''}`,
            style: { left: `${leftPct}%` },
            title: `${obj.name || 'Objeto'} · ${formatSec(grp.timeMs)} (${grp.entries.length} key${grp.entries.length > 1 ? 's' : ''}) — arraste para mover livremente`,
            'aria-label': `Keyframe de ${obj.name || 'objeto'} em ${formatSec(grp.timeMs)}`,
            'aria-pressed': String(grpSelected),
            onDblClick: (e) => {
              e.stopPropagation();
              onSelectKeyframe?.({ objId: obj.id, propPath: null, entries: grp.entries, timeMs: grp.timeMs });
              onDeleteSelectedKeyframe?.();
            },
          });

          attachFreeDrag({
            diamond,
            trackEl: summaryLane,
            dur,
            initialMs: grp.timeMs,
            onClickOnly: () => {
              onSelectObject?.(obj.id);
              onSelectKeyframe?.({ objId: obj.id, propPath: null, entries: grp.entries, timeMs: grp.timeMs });
              onSeek?.(grp.timeMs);
            },
            onDragMove: (nextMs) => {
              onMoveKeyframeGroup?.(obj.id, grp.entries, nextMs, false);
            },
            onDragEnd: (finalMs) => {
              onMoveKeyframeGroup?.(obj.id, grp.entries, finalMs, true);
            },
          });

          summaryLane.appendChild(diamond);
        });
        bindScrub(summaryLane);

        const objRow = el(
          'div',
          {
            className: `anim-lane-row${isSel ? ' is-selected' : ''}${animatedObjIds.includes(obj.id) ? ' has-kfs' : ''}`,
          },
          [
            el(
              'button',
              {
                type: 'button',
                className: 'anim-lane-label anim-lane-obj-btn anim-sticky-label',
                onClick: () => onSelectObject?.(obj.id),
              },
              [
                el('span', { className: 'anim-lane-obj-name' }, obj.name || 'Objeto'),
                propKeys.length > 0 ? el('span', { className: 'anim-lane-count' }, String(propKeys.length)) : null,
              ]
            ),
            el('div', { className: 'anim-lane-viewport' }, [summaryLane]),
          ]
        );
        trackList.appendChild(objRow);

        if (isSel && propKeys.length > 0) {
          propKeys.forEach((propPath) => {
            const trk = objTracks[propPath];
            const kfs = trk?.keyframes || [];
            const propLane = el('div', { className: 'anim-lane-track is-sub anim-tl-zoomable' });
            appendWorkTint(propLane);
            propLane.appendChild(el('div', { className: 'anim-playhead-line is-thin', style: { left: `${pct}%` } }));

            kfs.forEach((kf) => {
              const leftPct = Math.max(0, Math.min(100, (kf.timeMs / dur) * 100));
              const isNear = Math.abs(kf.timeMs - playheadMs) <= 40;
              const isKfSel = isSameEntry(selectedKeyframe, obj.id, propPath, kf.id);
              const diamond = el('button', {
                type: 'button',
                className: `anim-kf-diamond${isNear ? ' is-near' : ''}${isKfSel ? ' is-selected' : ''}`,
                style: { left: `${leftPct}%` },
                title: `${findParamLabel?.(obj, propPath) || propPath} · ${formatSec(kf.timeMs)} — clique para selecionar, arraste para mover livremente, clique duplo para excluir`,
                'aria-label': `Keyframe de ${findParamLabel?.(obj, propPath) || propPath} em ${formatSec(kf.timeMs)}`,
                'aria-pressed': String(isKfSel),
                onDblClick: (e) => {
                  e.stopPropagation();
                  onDeleteKeyframe?.(obj.id, propPath, kf.id);
                },
              });

              attachFreeDrag({
                diamond,
                trackEl: propLane,
                dur,
                initialMs: kf.timeMs,
                onClickOnly: () => {
                  onSelectKeyframe?.({ objId: obj.id, propPath, kfId: kf.id, timeMs: kf.timeMs });
                  onSeek?.(kf.timeMs);
                },
                onDragMove: (nextMs) => {
                  onMoveKeyframe?.(obj.id, propPath, kf.id, nextMs, false);
                },
                onDragEnd: (finalMs) => {
                  onMoveKeyframe?.(obj.id, propPath, kf.id, finalMs, true);
                },
              });

              propLane.appendChild(diamond);
            });
            bindScrub(propLane);

            const subRow = el(
              'div',
              { className: `anim-lane-row is-sub${focusedParamPath === propPath ? ' is-focused' : ''}` },
              [
                el(
                  'button',
                  {
                    type: 'button',
                    className: 'anim-lane-label anim-lane-sub-btn anim-sticky-label',
                    onClick: () => onFocusTrack?.(propPath),
                  },
                  findParamLabel?.(obj, propPath) || propPath
                ),
                el('div', { className: 'anim-lane-viewport' }, [propLane]),
              ]
            );
            trackList.appendChild(subRow);
          });
        }
      });
    }

    innerGrid.appendChild(trackList);
    lanesWrap.appendChild(innerGrid);
    if (timelineZoom > 1.01 && prevScroll > 0) {
      lanesWrap.scrollLeft = prevScroll;
    }
  }

  function updatePlayheadFast(playheadMs, durationMs) {
    const dur = Math.max(500, durationMs || 4000);
    const pct = `${Math.max(0, Math.min(100, (playheadMs / dur) * 100))}%`;
    const tc = transportRow.querySelector('.anim-tc-now');
    if (tc) tc.textContent = formatSec(playheadMs);
    lanesWrap.querySelectorAll('.anim-playhead-line').forEach((line) => {
      line.style.left = pct;
    });
    const miniFill = miniScrubRow.querySelector('.anim-mini-scrub-fill');
    if (miniFill) miniFill.style.width = pct;
    const miniThumb = miniScrubRow.querySelector('.anim-mini-scrub-thumb');
    if (miniThumb) miniThumb.style.left = pct;
    const miniTrack = miniScrubRow.querySelector('.anim-mini-scrub-track');
    if (miniTrack) miniTrack.setAttribute('aria-valuenow', String(Math.round(playheadMs)));
  }

  return {
    el: root,
    render,
    updatePlayheadFast,
    setZoom: setTimelineZoom,
    getZoom: () => timelineZoom,
  };
}
