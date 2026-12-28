/**
 * Touch-friendly Liquid Glass Light Keyframe Timeline & Transport bar.
 */

import { el, svgEl } from '../core/dom.js';
import { icon } from '../ui/icons.js';
import { buildEasingPreviewPath } from './animationEasings.js';
import { ANIM_FPS_OPTIONS } from './animationSchema.js';
import { safeReleasePointerCapture, safeSetPointerCapture } from './animationCompat.js';

function formatSec(ms) {
  return `${(Math.max(0, Number(ms) || 0) / 1000).toFixed(2)}s`;
}

export function createAnimationTimeline({
  onTogglePlay,
  onSeek,
  onStepFrame,
  onJumpStart,
  onJumpEnd,
  onToggleLoop,
  onTogglePingPong,
  onChangeDuration,
  onChangeFps,
  onChangeSpeed,
  onSelectObject,
  onFocusTrack,
  onMoveKeyframe,
  onMoveKeyframesBatch,
  onDeleteKeyframe,
  onDeleteKeyframesBatch,
  onSelectKeyframe,
  onEditKeyframeEasing,
  onToggleOpen,
}) {
  const root = el('div', { className: 'anim-timeline' });
  const compactBar = el('div', { className: 'anim-tl-compact-bar', role: 'group', 'aria-label': 'Cursor da timeline' });
  const transportRow = el('div', { className: 'anim-transport' });
  const kfActionBar = el('div', { className: 'anim-kf-action-bar', role: 'region', 'aria-label': 'Ações do keyframe selecionado' });
  const settingsRow = el('div', { className: 'anim-tl-settings' });
  const lanesWrap = el('div', { className: 'anim-lanes-wrap' });
  root.append(compactBar, transportRow, kfActionBar, settingsRow, lanesWrap);

  let activeScrubEl = null;

  function isSameSelectionItem(selectedKeyframe, objId, propPath, kfId) {
    if (!selectedKeyframe || selectedKeyframe.objId !== objId) return false;
    if (selectedKeyframe.kind === 'single') {
      return selectedKeyframe.propPath === propPath && selectedKeyframe.kfId === kfId;
    }
    if (selectedKeyframe.kind === 'group' && Array.isArray(selectedKeyframe.items)) {
      return selectedKeyframe.items.some((it) => it.propPath === propPath && it.kfId === kfId);
    }
    return false;
  }

  function isGroupSelected(selectedKeyframe, objId, groupItems) {
    if (!selectedKeyframe || selectedKeyframe.objId !== objId || !Array.isArray(groupItems) || groupItems.length === 0) return false;
    if (selectedKeyframe.kind === 'group' && Array.isArray(selectedKeyframe.items)) {
      return groupItems.some((g) => selectedKeyframe.items.some((it) => it.propPath === g.propPath && it.kfId === g.kfId));
    }
    if (selectedKeyframe.kind === 'single') {
      return groupItems.some((g) => g.propPath === selectedKeyframe.propPath && g.kfId === selectedKeyframe.kfId);
    }
    return false;
  }

  function attachKeyframeDrag({
    handleEl,
    trackEl,
    dur,
    initialTimeMs,
    onStart,
    onDrag,
    onCommit,
    onTap,
  }) {
    let dragging = false;
    let moved = false;
    let startX = 0;
    let lastMs = initialTimeMs;
    let tipEl = null;

    const showTip = (ratio, ms) => {
      if (!tipEl) {
        tipEl = el('span', { className: 'anim-kf-drag-tip' });
        trackEl.appendChild(tipEl);
      }
      tipEl.style.left = `${Math.max(4, Math.min(96, ratio * 100))}%`;
      tipEl.textContent = formatSec(ms);
    };

    const removeTip = () => {
      if (tipEl) {
        tipEl.remove();
        tipEl = null;
      }
    };

    const calcRatio = (clientX) => {
      const rect = trackEl.getBoundingClientRect();
      if (rect.width <= 0) return 0;
      return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    };

    handleEl.addEventListener('pointerdown', (e) => {
      if (e.button !== undefined && e.button !== 0) return;
      e.stopPropagation();
      e.preventDefault();
      dragging = true;
      moved = false;
      startX = e.clientX;
      lastMs = initialTimeMs;
      safeSetPointerCapture(handleEl, e.pointerId);
      handleEl.classList.add('is-dragging');
      onStart?.();
    });

    handleEl.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      if (!moved && Math.abs(e.clientX - startX) < 4) return;
      moved = true;
      const ratio = calcRatio(e.clientX);
      const nextMs = Math.round(ratio * dur);
      lastMs = nextMs;
      handleEl.style.left = `${ratio * 100}%`;
      showTip(ratio, nextMs);
      onDrag?.(nextMs);
    });

    const finishDrag = (e) => {
      if (!dragging) return;
      dragging = false;
      handleEl.classList.remove('is-dragging');
      safeReleasePointerCapture(handleEl, e?.pointerId);
      removeTip();
      if (!moved) {
        onTap?.();
      } else {
        const ratio = typeof e?.clientX === 'number' ? calcRatio(e.clientX) : lastMs / dur;
        const finalMs = Math.round(ratio * dur);
        onCommit?.(Number.isFinite(finalMs) ? finalMs : lastMs);
      }
    };

    handleEl.addEventListener('pointerup', finishDrag);
    handleEl.addEventListener('pointercancel', finishDrag);
    handleEl.addEventListener('lostpointercapture', finishDrag);
  }

  function render({
    doc,
    anim,
    playheadMs,
    isPlaying,
    speed,
    selectedObjectId,
    selectedKeyframe = null,
    focusedParamPath,
    artboardObjects,
    findParamLabel,
    isOpen = true,
  }) {
    const dur = Math.max(500, anim?.durationMs || 4000);
    const pct = Math.max(0, Math.min(100, (playheadMs / dur) * 100));
    root.classList.toggle('is-collapsed', !isOpen);
    root.classList.toggle('has-kf-bar', Boolean(selectedKeyframe));

    const bindScrub = (targetEl) => {
      const calcMs = (clientX) => {
        const rect = targetEl.getBoundingClientRect();
        if (rect.width <= 0) return 0;
        const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
        return Math.round(ratio * dur);
      };
      targetEl.addEventListener('pointerdown', (e) => {
        if (e.target.closest('.anim-kf-diamond, .anim-scrub-kf')) return;
        e.preventDefault();
        activeScrubEl = targetEl;
        safeSetPointerCapture(targetEl, e.pointerId);
        onSeek?.(calcMs(e.clientX));
      });
      targetEl.addEventListener('pointermove', (e) => {
        if (activeScrubEl !== targetEl) return;
        onSeek?.(calcMs(e.clientX));
      });
      const stopScrub = (e) => {
        if (activeScrubEl === targetEl) {
          safeReleasePointerCapture(targetEl, e?.pointerId);
          activeScrubEl = null;
        }
      };
      targetEl.addEventListener('pointerup', stopScrub);
      targetEl.addEventListener('pointercancel', stopScrub);
      targetEl.addEventListener('lostpointercapture', stopScrub);
    };

    // Compact always-visible scrub bar (shown when full timeline is hidden)
    compactBar.innerHTML = '';
    const compactPlayBtn = el(
      'button',
      {
        type: 'button',
        className: `anim-tbtn is-play is-compact${isPlaying ? ' is-playing' : ''}`,
        'aria-label': isPlaying ? 'Pausar' : 'Reproduzir',
        title: isPlaying ? 'Pausar (Espaço)' : 'Reproduzir (Espaço)',
        onClick: () => onTogglePlay?.(),
      },
      icon(isPlaying ? 'pause' : 'play', 14)
    );

    const scrubMarkers = el('div', { className: 'anim-scrub-markers' });
    const scrubFill = el('div', { className: 'anim-scrub-fill', style: { width: `${pct}%` } });
    const scrubThumb = el('div', { className: 'anim-scrub-thumb', style: { left: `${pct}%` } });
    const scrubTrack = el(
      'div',
      {
        className: 'anim-scrub-track',
        role: 'slider',
        'aria-label': 'Posição na timeline',
        'aria-valuemin': '0',
        'aria-valuemax': String(dur),
        'aria-valuenow': String(Math.round(playheadMs)),
        'aria-valuetext': formatSec(playheadMs),
        tabIndex: 0,
      },
      [el('div', { className: 'anim-scrub-rail' }), scrubFill, scrubMarkers, scrubThumb]
    );
    bindScrub(scrubTrack);

    const markerBuckets = new Map();
    const markerSourceIds =
      selectedObjectId && anim?.tracks?.[selectedObjectId]
        ? [selectedObjectId]
        : Object.keys(anim?.tracks || {});
    markerSourceIds.forEach((oid) => {
      const objTracks = anim?.tracks?.[oid] || {};
      Object.keys(objTracks).forEach((pp) => {
        (objTracks[pp]?.keyframes || []).forEach((kf) => {
          const bucket = Math.round(kf.timeMs / 25);
          const key = `${oid}:${bucket}`;
          if (!markerBuckets.has(key)) {
            markerBuckets.set(key, { objId: oid, timeMs: kf.timeMs, items: [] });
          }
          markerBuckets.get(key).items.push({ propPath: pp, kfId: kf.id });
        });
      });
    });

    markerBuckets.forEach((grp) => {
      const leftPct = Math.max(0, Math.min(100, (grp.timeMs / dur) * 100));
      const isGrpSel = isGroupSelected(selectedKeyframe, grp.objId, grp.items);
      const markerBtn = el('button', {
        type: 'button',
        className: `anim-scrub-kf${isGrpSel ? ' is-selected' : ''}`,
        style: { left: `${leftPct}%` },
        title: `Keyframe ${formatSec(grp.timeMs)} (arraste para mover)`,
        'aria-label': `Keyframe em ${formatSec(grp.timeMs)}`,
      });
      attachKeyframeDrag({
        handleEl: markerBtn,
        trackEl: scrubTrack,
        dur,
        initialTimeMs: grp.timeMs,
        onDrag: (nextMs) => {
          const moves = grp.items.map((it) => ({ objId: grp.objId, propPath: it.propPath, kfId: it.kfId, timeMs: nextMs }));
          onMoveKeyframesBatch?.(moves, false);
        },
        onCommit: (finalMs) => {
          const moves = grp.items.map((it) => ({ objId: grp.objId, propPath: it.propPath, kfId: it.kfId, timeMs: finalMs }));
          onMoveKeyframesBatch?.(moves, true);
          onSelectKeyframe?.({ kind: 'group', objId: grp.objId, items: grp.items, timeMs: finalMs });
        },
        onTap: () => {
          onSelectObject?.(grp.objId);
          onSelectKeyframe?.({ kind: 'group', objId: grp.objId, items: grp.items, timeMs: grp.timeMs });
          onSeek?.(grp.timeMs);
        },
      });
      scrubMarkers.appendChild(markerBtn);
    });

    const compactTc = el('span', { className: 'anim-tc-now anim-tc-compact' }, formatSec(playheadMs));
    const showTimelineBtn = el(
      'button',
      {
        type: 'button',
        className: 'anim-tl-toggle-btn is-show',
        'aria-expanded': 'false',
        'aria-label': 'Mostrar timeline',
        title: 'Mostrar timeline completa',
        onClick: () => onToggleOpen?.(),
      },
      [icon('chevronUp', 14), el('span', { className: 'anim-tl-toggle-label' }, 'Timeline')]
    );
    compactBar.append(compactPlayBtn, scrubTrack, compactTc, showTimelineBtn);

    // Transport buttons (full timeline open state)
    transportRow.innerHTML = '';
    const transportLeft = el('div', { className: 'anim-transport-group' }, [
      el(
        'button',
        { type: 'button', className: 'anim-tbtn', 'aria-label': 'Início', title: 'Ir para o início', onClick: () => onJumpStart?.() },
        icon('skipBack', 15)
      ),
      el(
        'button',
        { type: 'button', className: 'anim-tbtn', 'aria-label': 'Quadro anterior', title: 'Quadro anterior', onClick: () => onStepFrame?.(-1) },
        icon('chevronLeft', 15)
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
        icon(isPlaying ? 'pause' : 'play', 17)
      ),
      el(
        'button',
        { type: 'button', className: 'anim-tbtn', 'aria-label': 'Próximo quadro', title: 'Próximo quadro', onClick: () => onStepFrame?.(1) },
        icon('chevronRight', 15)
      ),
      el(
        'button',
        { type: 'button', className: 'anim-tbtn', 'aria-label': 'Fim', title: 'Ir para o fim', onClick: () => onJumpEnd?.() },
        icon('skipForward', 15)
      ),
    ]);

    const timecodeEl = el('div', { className: 'anim-timecode', 'aria-live': 'off' }, [
      el('span', { className: 'anim-tc-now' }, formatSec(playheadMs)),
      el('span', { className: 'anim-tc-sep' }, ' / '),
      el('span', { className: 'anim-tc-total' }, formatSec(dur)),
    ]);

    const transportRight = el('div', { className: 'anim-transport-group' }, [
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
        icon('repeat', 14)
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
        icon('swap', 14)
      ),
      el(
        'button',
        {
          type: 'button',
          className: 'anim-tl-toggle-btn is-hide',
          'aria-expanded': 'true',
          'aria-label': 'Ocultar timeline',
          title: 'Ocultar timeline',
          onClick: () => onToggleOpen?.(),
        },
        [icon('chevronDown', 15)]
      ),
    ]);

    transportRow.append(transportLeft, timecodeEl, transportRight);

    // Keyframe action bar (shown whenever a keyframe or group is selected)
    kfActionBar.innerHTML = '';
    if (selectedKeyframe) {
      const selObj = doc?.objects?.[selectedKeyframe.objId] || artboardObjects.find((o) => o.id === selectedKeyframe.objId);
      const isSingle = selectedKeyframe.kind === 'single';
      const selLabel = isSingle
        ? (findParamLabel?.(selObj, selectedKeyframe.propPath) || selectedKeyframe.propPath)
        : `${selectedKeyframe.items?.length || 1} kf`;
      const currentMs = Math.max(0, Math.min(dur, Math.round(selectedKeyframe.timeMs || 0)));

      const applyNewTime = (nextMs) => {
        const clamped = Math.max(0, Math.min(dur, Math.round(nextMs)));
        if (isSingle) {
          onMoveKeyframe?.(selectedKeyframe.objId, selectedKeyframe.propPath, selectedKeyframe.kfId, clamped, true);
          onSelectKeyframe?.({ ...selectedKeyframe, timeMs: clamped });
        } else {
          const moves = (selectedKeyframe.items || []).map((it) => ({
            objId: selectedKeyframe.objId,
            propPath: it.propPath,
            kfId: it.kfId,
            timeMs: clamped,
          }));
          onMoveKeyframesBatch?.(moves, true);
          onSelectKeyframe?.({ ...selectedKeyframe, timeMs: clamped });
        }
      };

      const timeInput = el('input', {
        type: 'number',
        className: 'anim-kf-time-input',
        min: '0',
        max: (dur / 1000).toFixed(2),
        step: '0.05',
        value: (currentMs / 1000).toFixed(2),
        'aria-label': 'Tempo do keyframe em segundos',
        onChange: () => {
          const sec = Number(timeInput.value);
          if (Number.isFinite(sec)) applyNewTime(sec * 1000);
        },
      });

      const handleDelete = () => {
        if (isSingle) {
          onDeleteKeyframe?.(selectedKeyframe.objId, selectedKeyframe.propPath, selectedKeyframe.kfId);
        } else {
          const batch = (selectedKeyframe.items || []).map((it) => ({
            objId: selectedKeyframe.objId,
            propPath: it.propPath,
            kfId: it.kfId,
          }));
          onDeleteKeyframesBatch?.(batch);
        }
      };

      const refKf = isSingle
        ? anim?.tracks?.[selectedKeyframe.objId]?.[selectedKeyframe.propPath]?.keyframes?.find((k) => k.id === selectedKeyframe.kfId)
        : (() => {
            const firstItem = selectedKeyframe.items?.[0];
            if (!firstItem) return null;
            return anim?.tracks?.[selectedKeyframe.objId]?.[firstItem.propPath]?.keyframes?.find((k) => k.id === firstItem.kfId);
          })();
      const kfEasing = refKf?.easing || 'easeInOut';
      const kfBezier = refKf?.bezier || null;
      const miniCurveSvg = svgEl('svg', { width: 20, height: 14, viewBox: '0 0 20 14', class: 'anim-kf-curve-svg', 'aria-hidden': 'true' });
      miniCurveSvg.appendChild(
        svgEl('path', {
          d: buildEasingPreviewPath(kfEasing, kfBezier, 20, 14, 2),
          fill: 'none',
          stroke: 'currentColor',
          'stroke-width': 1.8,
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
        })
      );

      kfActionBar.append(
        el('div', { className: 'anim-kf-bar-info' }, [
          el('span', { className: 'anim-kf-bar-dot' }),
          el('span', { className: 'anim-kf-bar-label', title: selLabel }, selLabel),
        ]),
        el('div', { className: 'anim-kf-bar-controls' }, [
          el(
            'button',
            {
              type: 'button',
              className: 'anim-kf-nudge-btn',
              title: 'Recuar 0,10s',
              'aria-label': 'Recuar keyframe 0,10 segundos',
              onClick: () => applyNewTime(currentMs - 100),
            },
            '−'
          ),
          el('div', { className: 'anim-kf-time-wrap' }, [timeInput, el('span', { className: 'anim-kf-unit' }, 's')]),
          el(
            'button',
            {
              type: 'button',
              className: 'anim-kf-nudge-btn',
              title: 'Avançar 0,10s',
              'aria-label': 'Avançar keyframe 0,10 segundos',
              onClick: () => applyNewTime(currentMs + 100),
            },
            '+'
          ),
          el(
            'button',
            {
              type: 'button',
              className: `anim-kf-curve-btn${kfEasing === 'custom' ? ' is-custom' : ''}`,
              title: 'Editar curva Bézier cúbica',
              'aria-label': 'Editar curva de suavização',
              onClick: () => onEditKeyframeEasing?.(selectedKeyframe, kfEasing, kfBezier),
            },
            [miniCurveSvg, el('span', { className: 'anim-kf-curve-label' }, 'Curva')]
          ),
          el(
            'button',
            {
              type: 'button',
              className: 'anim-kf-del-btn',
              title: 'Apagar keyframe (Delete)',
              'aria-label': 'Apagar keyframe',
              onClick: handleDelete,
            },
            [icon('trash', 13), el('span', { className: 'anim-kf-del-label' }, 'Apagar')]
          ),
          el(
            'button',
            {
              type: 'button',
              className: 'anim-kf-close-btn',
              title: 'Fechar',
              'aria-label': 'Fechar barra de keyframe',
              onClick: () => onSelectKeyframe?.(null),
            },
            icon('close', 13)
          ),
        ])
      );
    }

    // Compact timing settings row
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

    settingsRow.append(
      el('label', { className: 'anim-mini-field' }, [el('span', {}, 'Duração'), durInput, el('span', {}, 's')]),
      el('label', { className: 'anim-mini-field' }, [el('span', {}, 'FPS'), fpsSel]),
      el('label', { className: 'anim-mini-field' }, [el('span', {}, 'Veloc.'), speedSel])
    );

    // Ruler & Track Lanes
    lanesWrap.innerHTML = '';
    const ticks = [0, 0.25, 0.5, 0.75, 1];
    const rulerTrack = el('div', { className: 'anim-ruler-track' });

    ticks.forEach((tk) => {
      rulerTrack.appendChild(
        el(
          'span',
          { className: 'anim-ruler-tick', style: { left: `${tk * 100}%` } },
          `${((tk * dur) / 1000).toFixed(1)}s`
        )
      );
    });
    const playheadHead = el('div', { className: 'anim-playhead-line', style: { left: `${pct}%` } }, [
      el('div', { className: 'anim-playhead-knob' }),
    ]);
    rulerTrack.appendChild(playheadHead);
    bindScrub(rulerTrack);

    const rulerRow = el('div', { className: 'anim-lane-row anim-ruler-row' }, [
      el('div', { className: 'anim-lane-label' }, 'Tempo'),
      rulerTrack,
    ]);
    lanesWrap.appendChild(rulerRow);

    const trackList = el('div', { className: 'anim-lanes-list' });
    const animatedObjIds = Object.keys(anim?.tracks || {});
    const allShown = [...artboardObjects];

    if (allShown.length === 0) {
      trackList.appendChild(el('div', { className: 'anim-tl-empty' }, 'Nenhum objeto nesta prancheta.'));
    } else {
      allShown.forEach((obj) => {
        const objTracks = anim?.tracks?.[obj.id] || {};
        const isSel = obj.id === selectedObjectId;
        const propKeys = Object.keys(objTracks);

        const summaryLane = el('div', { className: 'anim-lane-track' });
        summaryLane.appendChild(el('div', { className: 'anim-playhead-line is-thin', style: { left: `${pct}%` } }));

        // Aggregated keyframe diamonds on the object lane (freely draggable as a group!)
        const summaryBuckets = new Map();
        propKeys.forEach((pp) => {
          (objTracks[pp]?.keyframes || []).forEach((kf) => {
            const bucket = Math.round(kf.timeMs / 10);
            if (!summaryBuckets.has(bucket)) {
              summaryBuckets.set(bucket, { timeMs: kf.timeMs, items: [] });
            }
            summaryBuckets.get(bucket).items.push({ propPath: pp, kfId: kf.id });
          });
        });

        summaryBuckets.forEach((grp) => {
          const leftPct = Math.max(0, Math.min(100, (grp.timeMs / dur) * 100));
          const isGrpSel = isGroupSelected(selectedKeyframe, obj.id, grp.items);
          const countTxt = grp.items.length > 1 ? ` (${grp.items.length} kf)` : '';
          const sumDiamond = el('button', {
            type: 'button',
            className: `anim-kf-diamond is-summary${isGrpSel ? ' is-selected' : ''}`,
            style: { left: `${leftPct}%` },
            title: `${obj.name} · ${formatSec(grp.timeMs)}${countTxt} (arraste para mover, toque para editar/apagar)`,
            'aria-label': `Keyframe em ${formatSec(grp.timeMs)}${countTxt}`,
          });
          attachKeyframeDrag({
            handleEl: sumDiamond,
            trackEl: summaryLane,
            dur,
            initialTimeMs: grp.timeMs,
            onStart: () => {
              if (obj.id !== selectedObjectId) onSelectObject?.(obj.id);
            },
            onDrag: (nextMs) => {
              const moves = grp.items.map((it) => ({ objId: obj.id, propPath: it.propPath, kfId: it.kfId, timeMs: nextMs }));
              onMoveKeyframesBatch?.(moves, false);
            },
            onCommit: (finalMs) => {
              const moves = grp.items.map((it) => ({ objId: obj.id, propPath: it.propPath, kfId: it.kfId, timeMs: finalMs }));
              onMoveKeyframesBatch?.(moves, true);
              onSelectKeyframe?.({ kind: 'group', objId: obj.id, items: grp.items, timeMs: finalMs });
            },
            onTap: () => {
              onSelectObject?.(obj.id);
              onSelectKeyframe?.({ kind: 'group', objId: obj.id, items: grp.items, timeMs: grp.timeMs });
              onSeek?.(grp.timeMs);
            },
          });
          summaryLane.appendChild(sumDiamond);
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
                className: 'anim-lane-label anim-lane-obj-btn',
                onClick: () => onSelectObject?.(obj.id),
              },
              [
                el('span', { className: 'anim-lane-obj-name' }, obj.name || 'Objeto'),
                propKeys.length > 0 ? el('span', { className: 'anim-lane-count' }, String(propKeys.length)) : null,
              ]
            ),
            summaryLane,
          ]
        );
        trackList.appendChild(objRow);

        // Expand individual property tracks for the selected object
        if (isSel && propKeys.length > 0) {
          propKeys.forEach((propPath) => {
            const trk = objTracks[propPath];
            const kfs = trk?.keyframes || [];
            const propLane = el('div', { className: 'anim-lane-track is-sub' });
            propLane.appendChild(el('div', { className: 'anim-playhead-line is-thin', style: { left: `${pct}%` } }));

            kfs.forEach((kf) => {
              const leftPct = Math.max(0, Math.min(100, (kf.timeMs / dur) * 100));
              const isNear = Math.abs(kf.timeMs - playheadMs) <= 40;
              const isKfSel = isSameSelectionItem(selectedKeyframe, obj.id, propPath, kf.id);
              const diamond = el('button', {
                type: 'button',
                className: `anim-kf-diamond${isNear ? ' is-active' : ''}${isKfSel ? ' is-selected' : ''}`,
                style: { left: `${leftPct}%` },
                title: `${findParamLabel?.(obj, propPath) || propPath} · ${formatSec(kf.timeMs)} (arraste para mover, toque para editar/apagar)`,
                'aria-label': `Keyframe em ${formatSec(kf.timeMs)}`,
                onDblClick: (e) => {
                  e.stopPropagation();
                  onDeleteKeyframe?.(obj.id, propPath, kf.id);
                },
              });

              attachKeyframeDrag({
                handleEl: diamond,
                trackEl: propLane,
                dur,
                initialTimeMs: kf.timeMs,
                onStart: () => {
                  if (focusedParamPath !== propPath) onFocusTrack?.(propPath);
                },
                onDrag: (nextMs) => {
                  onMoveKeyframe?.(obj.id, propPath, kf.id, nextMs, false);
                },
                onCommit: (finalMs) => {
                  onMoveKeyframe?.(obj.id, propPath, kf.id, finalMs, true);
                  onSelectKeyframe?.({ kind: 'single', objId: obj.id, propPath, kfId: kf.id, timeMs: finalMs });
                },
                onTap: () => {
                  onFocusTrack?.(propPath);
                  onSelectKeyframe?.({ kind: 'single', objId: obj.id, propPath, kfId: kf.id, timeMs: kf.timeMs });
                  onSeek?.(kf.timeMs);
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
                    className: 'anim-lane-label anim-lane-sub-btn',
                    onClick: () => onFocusTrack?.(propPath),
                  },
                  findParamLabel?.(obj, propPath) || propPath
                ),
                propLane,
              ]
            );
            trackList.appendChild(subRow);
          });
        }
      });
    }

    lanesWrap.appendChild(trackList);
  }

  function updatePlayheadFast(playheadMs, durationMs) {
    const dur = Math.max(500, durationMs || 4000);
    const pct = `${Math.max(0, Math.min(100, (playheadMs / dur) * 100))}%`;
    const tcText = formatSec(playheadMs);
    root.querySelectorAll('.anim-tc-now').forEach((tc) => {
      tc.textContent = tcText;
    });
    const fill = compactBar.querySelector('.anim-scrub-fill');
    if (fill) fill.style.width = pct;
    const thumb = compactBar.querySelector('.anim-scrub-thumb');
    if (thumb) thumb.style.left = pct;
    const slider = compactBar.querySelector('.anim-scrub-track');
    if (slider) {
      slider.setAttribute('aria-valuenow', String(Math.round(playheadMs)));
      slider.setAttribute('aria-valuetext', tcText);
    }
    const kfInput = kfActionBar.querySelector('.anim-kf-time-input');
    if (kfInput && document.activeElement !== kfInput) {
      kfInput.value = (Math.max(0, Math.min(dur, playheadMs)) / 1000).toFixed(2);
    }
    lanesWrap.querySelectorAll('.anim-playhead-line').forEach((line) => {
      line.style.left = pct;
    });
  }

  return {
    el: root,
    render,
    updatePlayheadFast,
  };
}
