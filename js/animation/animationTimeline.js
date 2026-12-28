/**
 * Touch-friendly Liquid Glass Light Keyframe Timeline & Transport bar.
 * Supports free horizontal dragging of both individual property keyframes and
 * object summary keyframe groups (without mid-drag DOM teardown), explicit
 * keyframe selection, and dedicated Add / Delete keyframe controls.
 */

import { el } from '../core/dom.js';
import { icon } from '../ui/icons.js';
import { ANIM_FPS_OPTIONS } from './animationSchema.js';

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
  onSelectKeyframe,
  onMoveKeyframe,
  onMoveKeyframeGroup,
  onAddKeyframe,
  onDeleteSelectedKeyframe,
  onDeleteKeyframe,
  onBeginEdit,
  onToggleExpanded,
}) {
  const root = el('div', { className: 'anim-timeline' });
  const transportRow = el('div', { className: 'anim-transport' });
  const miniScrubRow = el('div', { className: 'anim-mini-scrub-row' });
  const settingsRow = el('div', { className: 'anim-tl-settings' });
  const lanesWrap = el('div', { className: 'anim-lanes-wrap' });
  root.append(transportRow, miniScrubRow, settingsRow, lanesWrap);

  let activeScrubEl = null;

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

  function render({
    doc,
    anim,
    playheadMs,
    isPlaying,
    speed,
    selectedObjectId,
    selectedKeyframe = null,
    canAddKeyframe = false,
    canDeleteKeyframe = false,
    focusedParamPath,
    artboardObjects,
    findParamLabel,
    expanded = true,
  }) {
    const dur = Math.max(500, anim?.durationMs || 4000);
    const pct = Math.max(0, Math.min(100, (playheadMs / dur) * 100));
    root.classList.toggle('is-collapsed', !expanded);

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

    const transportRight = el('div', { className: 'anim-transport-group' }, [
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
      el(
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
      ),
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
        if (e.target.closest('.anim-kf-diamond')) return;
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
      el('div', { className: 'anim-mini-scrub-fill', style: { width: `${pct}%` } }),
      el('div', { className: 'anim-mini-scrub-thumb', style: { left: `${pct}%` } }),
    ]);
    bindScrub(miniTrack);
    miniScrubRow.append(miniTrack);

    // Compact timing settings row + explicit Add/Delete keyframe action pills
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
          className: 'anim-tl-kf-btn is-danger',
          disabled: !canDeleteKeyframe,
          title: 'Excluir keyframe selecionado (Delete)',
          onClick: () => onDeleteSelectedKeyframe?.(),
        },
        [icon('trash', 13), el('span', {}, 'Excluir')]
      ),
    ]);

    settingsRow.append(
      el('label', { className: 'anim-mini-field' }, [el('span', {}, 'Duração'), durInput, el('span', {}, 's')]),
      el('label', { className: 'anim-mini-field' }, [el('span', {}, 'FPS'), fpsSel]),
      el('label', { className: 'anim-mini-field' }, [el('span', {}, 'Veloc.'), speedSel]),
      kfActionGroup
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

        // Group object keyframes by rounded timestamp so dragging a summary diamond moves the whole group freely!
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
  };
}
