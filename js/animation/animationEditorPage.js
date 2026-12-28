/**
 * Animador de Objetos — Dedicated Mobile-First Liquid Glass Light Animation Editor Page.
 * Modular orchestrator connecting artboard selection, WebGL2-accelerated stage with
 * main-editor visual parity, Undo/Redo history, layer reordering, scrubbable keyframe
 * timeline, full object parameter inspector, presets, and MP4/CSS/JSON/SMIL exporters.
 */

import { el } from '../core/dom.js';
import { cloneDeep } from '../core/objectManager.js';
import { icon } from '../ui/icons.js';
import {
  applyPresetToObject,
  clearObjectAnimation,
  clearTrack,
  deleteKeyframe,
  deleteKeyframesBatch,
  evaluateArtboardAtTime,
  getAnimationStats,
  getEffectivePropertyValue,
  getKeyframeAtTime,
  moveKeyframe,
  moveKeyframesBatch,
  stepPlayheadTime,
  updateKeyframeEasing,
  updateKeyframesEasingBatch,
  upsertKeyframe,
} from './animationEngine.js';
import {
  ANIMATION_PRESETS,
  ANIM_FPS_OPTIONS,
  coerceParamValue,
  createEmptyArtboardAnimation,
  findParamDescriptor,
  getObjectParameterGroups,
  getValueAtPath,
  normalizeArtboardAnimation,
} from './animationSchema.js';
import { openBezierCurveModal } from './animationBezierEditor.js';
import {
  copyTextToClipboard,
  createSafeAbortController,
  detectVideoExportSupport,
  downloadBlobCompat,
} from './animationCompat.js';
import { buildEasingPicker, buildParamControlRow } from './animationControls.js';
import { createAnimationStage } from './animationStage.js';
import { createAnimationTimeline } from './animationTimeline.js';
import {
  createAnimationHistory,
  getArtboardPainterOrderRootIds,
  moveArtboardObjectOrder,
} from './animationHistory.js';
import {
  exportAnimationToCss,
  exportAnimationToJson,
  exportAnimationToSmilSnippet,
} from './animationExporter.js';
import {
  computeMp4OutputDimensions,
  exportAnimationToMp4,
  MP4_QUALITY_OPTIONS,
  MP4_RESOLUTION_OPTIONS,
} from './animationMp4Exporter.js';

const OBJECT_KIND_LABELS = {
  shape: 'Forma',
  path: 'Caminho',
  text: 'Texto',
  image: 'Imagem',
  video: 'Vídeo',
  group: 'Grupo',
  light: 'Luz 2D',
  symbolInstance: 'Símbolo',
  smartObject: 'Inteligente',
  dimension: 'Cota',
};

function downloadBlobFile(filename, blob) {
  downloadBlobCompat(filename, blob);
}

function downloadTextFile(filename, content, mime = 'text/plain;charset=utf-8') {
  downloadBlobFile(filename, new Blob([content], { type: mime }));
}

export function openAnimationEditorPage({
  doc,
  initialArtboardId = null,
  initialObjectId = null,
  onCommitDoc,
  onNotify,
}) {
  let workingDoc = cloneDeep(doc);
  if (!workingDoc.animations || typeof workingDoc.animations !== 'object') {
    workingDoc.animations = {};
  }

  const artboards = Array.isArray(workingDoc.artboards) ? workingDoc.artboards : [];
  if (artboards.length === 0) {
    onNotify?.('Nenhuma prancheta disponível para animar.', 'warning');
    return null;
  }

  const history = createAnimationHistory({ maxSteps: 80 });

  let activeArtboardId =
    initialArtboardId && artboards.some((a) => a.id === initialArtboardId)
      ? initialArtboardId
      : (workingDoc.activeArtboardId && artboards.some((a) => a.id === workingDoc.activeArtboardId)
          ? workingDoc.activeArtboardId
          : artboards[0].id);

  function getArtboard() {
    return artboards.find((a) => a.id === activeArtboardId) || artboards[0];
  }

  function getAnim(artId = activeArtboardId) {
    if (!workingDoc.animations[artId]) {
      workingDoc.animations[artId] = createEmptyArtboardAnimation(artId);
    } else {
      workingDoc.animations[artId] = normalizeArtboardAnimation(workingDoc.animations[artId], artId);
    }
    return workingDoc.animations[artId];
  }

  function recordUndo(label, coalesceKey = null) {
    history.pushSnapshot(workingDoc, label, { coalesceKey });
    syncUndoRedoButtons();
  }

  function setAnim(nextAnim, { undoLabel = 'Editar animação', coalesceKey = null } = {}) {
    if (undoLabel) recordUndo(undoLabel, coalesceKey);
    workingDoc.animations[activeArtboardId] = normalizeArtboardAnimation(nextAnim, activeArtboardId);
    dirty = true;
  }

  function getObjectsForActiveArtboard() {
    const orderedIds = getArtboardPainterOrderRootIds(workingDoc, activeArtboardId, { includeHidden: true });
    // Reverse for UI list: frontmost (top layer) first, backmost last
    const uiObjs = [];
    for (let i = orderedIds.length - 1; i >= 0; i--) {
      const obj = workingDoc.objects?.[orderedIds[i]];
      if (obj && obj.transform) uiObjs.push(obj);
    }
    return uiObjs;
  }

  let dirty = false;
  let playheadMs = 0;
  let isPlaying = false;
  let playDirection = 1;
  let playSpeed = 1;
  let rafId = null;
  let lastTickTs = 0;
  let activeTab = 'stage'; // mobile tabs: 'stage' | 'layers' | 'params' | 'presets' | 'export'
  let stageExpanded = false;
  let timelineOpen = true;
  let activeCategoryId = 'transform';
  let focusedParamPath = 'transform.x';
  let exportFormat = 'mp4'; // 'mp4' | 'css' | 'json' | 'smil'
  let mp4Resolution = '1080p';
  let mp4Fps = getAnim().fps || 30;
  let mp4Quality = 'high';
  let mp4Exporting = false;
  let mp4Progress = 0;
  let mp4StatusLabel = '';
  let mp4AbortController = null;
  let searchQuery = '';

  const initialObjs = getObjectsForActiveArtboard();
  let selectedObjectId =
    initialObjectId && initialObjs.some((o) => o.id === initialObjectId)
      ? initialObjectId
      : (initialObjs[0]?.id || null);
  let selectedKeyframe = null; // null | { kind: 'single'|'group', objId, propPath?, kfId?, items?, timeMs }
  let activeBezierModal = null;

  function openKeyframeCurveEditor(targetSel, initialEasing, initialBezier) {
    if (activeBezierModal) {
      activeBezierModal.close();
      activeBezierModal = null;
    }
    if (!targetSel) return;
    const isSingle = targetSel.kind === 'single';
    const selObj = workingDoc.objects?.[targetSel.objId];
    const title = isSingle
      ? `Curva · ${findParamLabel(selObj, targetSel.propPath)}`
      : `Curva · ${targetSel.items?.length || 1} keyframes`;

    activeBezierModal = openBezierCurveModal({
      title,
      easing: initialEasing || 'easeInOut',
      customBezier: initialBezier || null,
      onNotify,
      onChange: (nextEasing, nextBezier, committed) => {
        if (isSingle) {
          setAnim(
            updateKeyframeEasing(getAnim(), targetSel.objId, targetSel.propPath, targetSel.kfId, nextEasing, nextBezier),
            { undoLabel: 'Alterar curva', coalesceKey: `bezier:${targetSel.kfId}` }
          );
        } else {
          const items = targetSel.items || [];
          const coalesceKey = `beziergrp:${targetSel.objId}:${items.map((it) => it.kfId).sort().join(',')}`;
          setAnim(updateKeyframesEasingBatch(getAnim(), items, nextEasing, nextBezier), {
            undoLabel: 'Alterar curva',
            coalesceKey,
          });
        }
        renderStageOnly();
        if (committed) {
          history.resetCoalesce();
          refreshTimelineOnly();
          refreshParamsOnly();
        }
      },
      onClose: () => {
        activeBezierModal = null;
        refreshTimelineOnly();
        refreshParamsOnly();
      },
    });
  }

  function validateSelectedKeyframe() {
    if (!selectedKeyframe) return;
    const anim = getAnim();
    const objTracks = anim?.tracks?.[selectedKeyframe.objId];
    if (!objTracks || selectedKeyframe.objId !== selectedObjectId) {
      selectedKeyframe = null;
      return;
    }
    if (selectedKeyframe.kind === 'single') {
      const found = objTracks[selectedKeyframe.propPath]?.keyframes?.find((k) => k.id === selectedKeyframe.kfId);
      if (!found) {
        selectedKeyframe = null;
      } else {
        selectedKeyframe = { ...selectedKeyframe, timeMs: found.timeMs };
      }
    } else if (selectedKeyframe.kind === 'group') {
      const nextItems = [];
      let nextTime = selectedKeyframe.timeMs;
      (selectedKeyframe.items || []).forEach((it) => {
        const found = objTracks[it.propPath]?.keyframes?.find((k) => k.id === it.kfId);
        if (found) {
          nextItems.push(it);
          nextTime = found.timeMs;
        }
      });
      if (nextItems.length === 0) {
        selectedKeyframe = null;
      } else {
        selectedKeyframe = { ...selectedKeyframe, items: nextItems, timeMs: nextTime };
      }
    }
  }

  function getSelectedObject() {
    if (!selectedObjectId) return null;
    const obj = workingDoc.objects?.[selectedObjectId];
    return obj && obj.artboardId === activeArtboardId ? obj : null;
  }

  function findParamLabel(obj, propPath) {
    const desc = findParamDescriptor(obj, propPath);
    return desc ? desc.label : propPath;
  }

  function handleUndo() {
    const res = history.undo(workingDoc);
    if (!res) return;
    stopPlayback();
    workingDoc = res.doc;
    if (!workingDoc.animations || typeof workingDoc.animations !== 'object') workingDoc.animations = {};
    const objs = getObjectsForActiveArtboard();
    if (selectedObjectId && !objs.some((o) => o.id === selectedObjectId)) {
      selectedObjectId = objs[0]?.id || null;
    }
    dirty = true;
    playheadMs = Math.min(playheadMs, getAnim().durationMs);
    syncUndoRedoButtons();
    refreshAll();
    onNotify?.(`Desfeito: ${res.label}`, 'info');
  }

  function handleRedo() {
    const res = history.redo(workingDoc);
    if (!res) return;
    stopPlayback();
    workingDoc = res.doc;
    if (!workingDoc.animations || typeof workingDoc.animations !== 'object') workingDoc.animations = {};
    const objs = getObjectsForActiveArtboard();
    if (selectedObjectId && !objs.some((o) => o.id === selectedObjectId)) {
      selectedObjectId = objs[0]?.id || null;
    }
    dirty = true;
    playheadMs = Math.min(playheadMs, getAnim().durationMs);
    syncUndoRedoButtons();
    refreshAll();
    onNotify?.(`Refeito: ${res.label}`, 'info');
  }

  function handleReorderObject(objectId, action) {
    stopPlayback();
    const res = moveArtboardObjectOrder(workingDoc, activeArtboardId, objectId, action);
    if (!res.moved) return;
    recordUndo(res.label || 'Organizar camada');
    workingDoc = res.nextDoc;
    dirty = true;
    refreshAll();
  }

  // Root overlay container (Liquid Glass Light isolated theme)
  const overlay = el('div', {
    className: 'anim-page-overlay',
    role: 'dialog',
    'aria-modal': 'true',
    'aria-label': 'Animador de Objetos',
  });

  // Top Header (compact <= 54px, 3 clean zones with Undo/Redo)
  const backBtn = el(
    'button',
    {
      type: 'button',
      className: 'anim-header-btn',
      'aria-label': 'Voltar ao editor',
      title: 'Fechar (Esc)',
      onClick: closePage,
    },
    icon('chevronLeft', 20)
  );

  const undoBtn = el(
    'button',
    {
      type: 'button',
      className: 'anim-header-btn anim-ur-btn',
      'aria-label': 'Desfazer',
      title: 'Desfazer (Ctrl+Z)',
      disabled: true,
      onClick: handleUndo,
    },
    icon('undo', 17)
  );

  const redoBtn = el(
    'button',
    {
      type: 'button',
      className: 'anim-header-btn anim-ur-btn',
      'aria-label': 'Refazer',
      title: 'Refazer (Ctrl+Shift+Z)',
      disabled: true,
      onClick: handleRedo,
    },
    icon('redo', 17)
  );

  function syncUndoRedoButtons() {
    const st = history.getState();
    undoBtn.disabled = !st.canUndo;
    redoBtn.disabled = !st.canRedo;
    undoBtn.title = st.canUndo ? `Desfazer: ${st.undoLabel} (Ctrl+Z)` : 'Nada para desfazer';
    redoBtn.title = st.canRedo ? `Refazer: ${st.redoLabel} (Ctrl+Shift+Z)` : 'Nada para refazer';
  }

  const artSelect = el(
    'select',
    {
      className: 'anim-artboard-select',
      'aria-label': 'Escolher prancheta',
      onChange: () => {
        stopPlayback();
        activeArtboardId = artSelect.value;
        playheadMs = 0;
        const objs = getObjectsForActiveArtboard();
        selectedObjectId = objs[0]?.id || null;
        activeCategoryId = 'transform';
        mp4Fps = getAnim().fps || 30;
        refreshAll();
      },
    },
    artboards.map((a) => el('option', { value: a.id, selected: a.id === activeArtboardId }, a.name || 'Prancheta'))
  );

  const saveBtn = el(
    'button',
    {
      type: 'button',
      className: 'anim-save-btn',
      onClick: () => {
        stopPlayback();
        onCommitDoc?.(cloneDeep(workingDoc), `Salvar animação e camadas (${getArtboard().name})`);
        dirty = false;
        onNotify?.('Animação e ordem das camadas salvas!', 'success');
        closePage();
      },
    },
    [icon('check', 16), el('span', { className: 'anim-save-label' }, 'Salvar')]
  );

  const topbar = el('header', { className: 'anim-topbar' }, [
    el('div', { className: 'anim-topbar-left' }, [backBtn, el('span', { className: 'anim-brand-title' }, 'Animação')]),
    el('div', { className: 'anim-topbar-center' }, [artSelect]),
    el('div', { className: 'anim-topbar-right' }, [undoBtn, redoBtn, saveBtn]),
  ]);

  // Stage & Timeline components
  const stage = createAnimationStage({
    onSelectObject: (oid) => {
      selectedObjectId = oid;
      refreshAll();
    },
  });

  const timeline = createAnimationTimeline({
    onTogglePlay: togglePlayback,
    onSeek: (ms) => {
      playheadMs = Math.max(0, Math.min(getAnim().durationMs, ms));
      renderStageOnly();
      timeline.updatePlayheadFast(playheadMs, getAnim().durationMs);
      refreshParamsOnly();
    },
    onStepFrame: (dir) => {
      stopPlayback();
      const anim = getAnim();
      const stepMs = 1000 / Math.max(1, anim.fps || 30);
      playheadMs = Math.max(0, Math.min(anim.durationMs, Math.round((playheadMs + dir * stepMs) * 10) / 10));
      refreshAll();
    },
    onJumpStart: () => {
      stopPlayback();
      playheadMs = 0;
      refreshAll();
    },
    onJumpEnd: () => {
      stopPlayback();
      playheadMs = getAnim().durationMs;
      refreshAll();
    },
    onToggleLoop: () => {
      const a = getAnim();
      setAnim({ ...a, loop: !a.loop }, { undoLabel: 'Alternar loop' });
      refreshTimelineOnly();
    },
    onTogglePingPong: () => {
      const a = getAnim();
      setAnim({ ...a, pingPong: !a.pingPong }, { undoLabel: 'Alternar vai e volta' });
      refreshTimelineOnly();
    },
    onChangeDuration: (durMs) => {
      const a = getAnim();
      setAnim({ ...a, durationMs: durMs }, { undoLabel: 'Alterar duração' });
      playheadMs = Math.min(playheadMs, durMs);
      refreshAll();
    },
    onChangeFps: (fps) => {
      const a = getAnim();
      setAnim({ ...a, fps }, { undoLabel: 'Alterar FPS' });
      mp4Fps = fps;
      refreshTimelineOnly();
    },
    onChangeSpeed: (sp) => {
      playSpeed = sp;
    },
    onSelectObject: (oid) => {
      if (selectedObjectId !== oid) selectedKeyframe = null;
      selectedObjectId = oid;
      refreshAll();
    },
    onFocusTrack: (propPath) => {
      focusedParamPath = propPath;
      refreshParamsOnly();
      refreshTimelineOnly();
    },
    onSelectKeyframe: (sel) => {
      selectedKeyframe = sel;
      refreshTimelineOnly();
    },
    onMoveKeyframe: (objId, propPath, kfId, newMs, committed) => {
      setAnim(moveKeyframe(getAnim(), objId, propPath, kfId, newMs), {
        undoLabel: 'Mover keyframe',
        coalesceKey: `kfmove:${kfId}`,
      });
      playheadMs = newMs;
      if (selectedKeyframe?.kind === 'single' && selectedKeyframe.kfId === kfId) {
        selectedKeyframe = { ...selectedKeyframe, timeMs: newMs };
      }
      renderStageOnly();
      timeline.updatePlayheadFast(playheadMs, getAnim().durationMs);
      if (committed) {
        history.resetCoalesce();
        refreshAll();
      }
    },
    onMoveKeyframesBatch: (moves, committed) => {
      if (!Array.isArray(moves) || moves.length === 0) return;
      const first = moves[0];
      const coalesceKey = `kfbmove:${first.objId}:${moves.map((m) => m.kfId).sort().join(',')}`;
      setAnim(moveKeyframesBatch(getAnim(), moves), {
        undoLabel: moves.length > 1 ? `Mover ${moves.length} keyframes` : 'Mover keyframe',
        coalesceKey,
      });
      playheadMs = first.timeMs;
      if (selectedKeyframe?.kind === 'group') {
        selectedKeyframe = { ...selectedKeyframe, timeMs: first.timeMs };
      }
      renderStageOnly();
      timeline.updatePlayheadFast(playheadMs, getAnim().durationMs);
      if (committed) {
        history.resetCoalesce();
        refreshAll();
      }
    },
    onDeleteKeyframe: (objId, propPath, kfId) => {
      setAnim(deleteKeyframe(getAnim(), objId, propPath, kfId), { undoLabel: 'Remover keyframe' });
      if (selectedKeyframe?.kind === 'single' && selectedKeyframe.kfId === kfId) {
        selectedKeyframe = null;
      }
      onNotify?.('Keyframe apagado.', 'info');
      refreshAll();
    },
    onDeleteKeyframesBatch: (items) => {
      if (!Array.isArray(items) || items.length === 0) return;
      setAnim(deleteKeyframesBatch(getAnim(), items), {
        undoLabel: items.length > 1 ? `Remover ${items.length} keyframes` : 'Remover keyframe',
      });
      selectedKeyframe = null;
      onNotify?.(items.length > 1 ? `${items.length} keyframes apagados.` : 'Keyframe apagado.', 'info');
      refreshAll();
    },
    onEditKeyframeEasing: (kfSel, kfEasing, kfBezier) => {
      openKeyframeCurveEditor(kfSel, kfEasing, kfBezier);
    },
    onToggleOpen: () => {
      timelineOpen = !timelineOpen;
      overlay.dataset.timelineOpen = String(timelineOpen);
      refreshTimelineOnly();
    },
  });

  // Panels
  const metaLine = el('div', { className: 'anim-meta-line' });
  const layerActionsBar = el('div', { className: 'anim-layer-actions' });
  const objectsListEl = el('div', { className: 'anim-objects-list' });
  const presetsListEl = el('div', { className: 'anim-presets-list' });
  const paramsPanelEl = el('div', { className: 'anim-params-panel' });
  const exportPanelEl = el('div', { className: 'anim-export-panel' });

  const leftCol = el('aside', { className: 'anim-col anim-col-left' }, [
    el('div', { className: 'anim-layers-section' }, [
      el('div', { className: 'anim-section-head' }, [
        el('h2', { className: 'anim-section-title' }, 'Camadas e Objetos'),
        metaLine,
      ]),
      layerActionsBar,
      objectsListEl,
    ]),
    el('div', { className: 'anim-presets-section' }, [
      el('div', { className: 'anim-section-head anim-presets-desktop-head' }, [
        el('h2', { className: 'anim-section-title' }, 'Presets Rápidos'),
      ]),
      presetsListEl,
    ]),
  ]);

  // Corner expand/collapse button inside stageCard on mobile edit tabs (play/timecode/scrub live in the always-visible timeline right below)
  const stageExpandBtn = el(
    'button',
    {
      type: 'button',
      className: 'anim-stage-expand-btn',
      'aria-label': 'Expandir visualização',
      'aria-pressed': 'false',
      title: 'Expandir visualização',
      onClick: () => {
        stageExpanded = !stageExpanded;
        syncStageExpandState();
      },
    },
    icon('chevronDown', 15)
  );

  function syncStageExpandState() {
    overlay.dataset.stageExpanded = String(stageExpanded);
    stageExpandBtn.setAttribute('aria-pressed', String(stageExpanded));
    stageExpandBtn.setAttribute('aria-label', stageExpanded ? 'Reduzir visualização' : 'Expandir visualização');
    stageExpandBtn.title = stageExpanded ? 'Reduzir visualização' : 'Expandir visualização';
    stageExpandBtn.innerHTML = '';
    stageExpandBtn.appendChild(icon(stageExpanded ? 'chevronUp' : 'chevronDown', 15));
  }

  const stageCard = el('div', { className: 'anim-stage-card' }, [stage.el, stageExpandBtn]);
  const timelineCard = el('div', { className: 'anim-timeline-card' }, [timeline.el]);

  const rightCol = el('aside', { className: 'anim-col anim-col-right' }, [
    paramsPanelEl,
  ]);

  const mobileSubHost = el('div', { className: 'anim-mobile-subhost' });
  const workspace = el('div', { className: 'anim-workspace' }, [
    leftCol,
    stageCard,
    timelineCard,
    rightCol,
    mobileSubHost,
  ]);

  // Mobile bottom navigation dock (5 clean thumb-zone tabs, >=48px target height)
  const navTabs = [
    { id: 'stage', label: 'Palco', ic: 'film' },
    { id: 'layers', label: 'Camadas', ic: 'layers' },
    { id: 'params', label: 'Ajustes', ic: 'sliders' },
    { id: 'presets', label: 'Presets', ic: 'sparkles' },
    { id: 'export', label: 'Exportar', ic: 'download' },
  ];
  const bottomNav = el('nav', { className: 'anim-bottom-nav', 'aria-label': 'Seções da animação' });

  function renderBottomNav() {
    bottomNav.innerHTML = '';
    navTabs.forEach((tb) => {
      bottomNav.appendChild(
        el(
          'button',
          {
            type: 'button',
            className: `anim-nav-tab${activeTab === tb.id ? ' is-active' : ''}`,
            'aria-pressed': String(activeTab === tb.id),
            onClick: () => {
              activeTab = tb.id;
              syncMobileTab();
              renderBottomNav();
            },
          },
          [icon(tb.ic, 19), el('span', {}, tb.label)]
        )
      );
    });
  }

  function syncMobileTab() {
    overlay.dataset.tab = activeTab;
    overlay.dataset.stageExpanded = String(stageExpanded);
    overlay.dataset.timelineOpen = String(timelineOpen);
    overlay.dataset.kfSelected = String(Boolean(selectedKeyframe));
    mobileSubHost.innerHTML = '';
    if (activeTab === 'export') {
      renderExportPanel();
      mobileSubHost.appendChild(exportPanelEl);
    }
  }

  // Renderers
  function renderStageOnly() {
    const art = getArtboard();
    const evaluatedDoc = evaluateArtboardAtTime(workingDoc, art.id, getAnim(), playheadMs);
    stage.renderFrame({
      doc: evaluatedDoc,
      artboard: art,
      selectedObjectId,
      showSelectionOutline: !isPlaying,
      lowComplexity: false,
    });
  }

  function renderMetaAndObjects() {
    const art = getArtboard();
    const objs = getObjectsForActiveArtboard(); // frontmost first
    const anim = getAnim();
    const stats = getAnimationStats(anim);

    metaLine.textContent = `${objs.length} obj · ${stats.keyframeCount} kf · ${(anim.durationMs / 1000).toFixed(1)}s`;
    artSelect.value = art.id;

    // Quick layer stack bar for selected object
    layerActionsBar.innerHTML = '';
    const selIdx = objs.findIndex((o) => o.id === selectedObjectId);
    const canMoveUp = selIdx > 0;
    const canMoveDown = selIdx >= 0 && selIdx < objs.length - 1;

    if (objs.length > 1 && selectedObjectId) {
      const btnSpecs = [
        { act: 'top', label: 'Frente', ic: 'arrowUpToLine', enabled: canMoveUp },
        { act: 'up', label: 'Subir', ic: 'arrowUp', enabled: canMoveUp },
        { act: 'down', label: 'Descer', ic: 'arrowDown', enabled: canMoveDown },
        { act: 'bottom', label: 'Fundo', ic: 'arrowDownToLine', enabled: canMoveDown },
      ];
      btnSpecs.forEach((b) => {
        layerActionsBar.appendChild(
          el(
            'button',
            {
              type: 'button',
              className: 'anim-layer-act-btn',
              disabled: !b.enabled,
              title: b.label,
              'aria-label': b.label,
              onClick: () => handleReorderObject(selectedObjectId, b.act),
            },
            [icon(b.ic, 14), el('span', {}, b.label)]
          )
        );
      });
    }

    objectsListEl.innerHTML = '';
    if (objs.length === 0) {
      objectsListEl.appendChild(el('p', { className: 'anim-empty-hint' }, 'Esta prancheta ainda não possui objetos.'));
      return;
    }

    objs.forEach((obj, idx) => {
      const kCount = Object.values(anim.tracks?.[obj.id] || {}).reduce(
        (sum, tr) => sum + (tr?.keyframes?.length || 0),
        0
      );
      const isSel = obj.id === selectedObjectId;
      const isFirst = idx === 0; // frontmost
      const isLast = idx === objs.length - 1; // backmost

      const selectBtn = el(
        'button',
        {
          type: 'button',
          className: 'anim-obj-select-area',
          onClick: () => {
            selectedObjectId = obj.id;
            refreshAll();
          },
        },
        [
          el('div', { className: 'anim-obj-item-main' }, [
            el('span', { className: 'anim-obj-name' }, obj.name || 'Objeto'),
            el('span', { className: 'anim-obj-meta' }, [
              OBJECT_KIND_LABELS[obj.kind] || obj.kind,
              kCount > 0 ? ` · ${kCount} kf` : '',
            ].join('')),
          ]),
          kCount > 0 ? icon('diamondFilled', 12) : null,
        ].filter(Boolean)
      );

      const moveBtns = el('div', { className: 'anim-obj-move-btns' }, [
        el(
          'button',
          {
            type: 'button',
            className: 'anim-obj-move-btn',
            disabled: isFirst,
            title: 'Mover camada para cima',
            'aria-label': `Mover ${obj.name || 'objeto'} para cima`,
            onClick: (e) => {
              e.stopPropagation();
              handleReorderObject(obj.id, 'up');
            },
          },
          icon('chevronUp', 15)
        ),
        el(
          'button',
          {
            type: 'button',
            className: 'anim-obj-move-btn',
            disabled: isLast,
            title: 'Mover camada para baixo',
            'aria-label': `Mover ${obj.name || 'objeto'} para baixo`,
            onClick: (e) => {
              e.stopPropagation();
              handleReorderObject(obj.id, 'down');
            },
          },
          icon('chevronDown', 15)
        ),
      ]);

      objectsListEl.appendChild(
        el(
          'div',
          {
            className: `anim-obj-item${isSel ? ' is-selected' : ''}`,
          },
          [selectBtn, moveBtns]
        )
      );
    });
  }

  function renderPresets() {
    presetsListEl.innerHTML = '';
    const selObj = getSelectedObject();
    if (!selObj) {
      presetsListEl.appendChild(el('p', { className: 'anim-empty-hint' }, 'Selecione um objeto para aplicar presets.'));
      return;
    }

    const grid = el('div', { className: 'anim-presets-grid' });
    ANIMATION_PRESETS.forEach((pr) => {
      grid.appendChild(
        el(
          'button',
          {
            type: 'button',
            className: 'anim-preset-card',
            onClick: () => {
              stopPlayback();
              setAnim(applyPresetToObject(getAnim(), selObj, pr.id), { undoLabel: `Preset ${pr.name}` });
              refreshAll();
              onNotify?.(`Preset "${pr.name}" aplicado em ${selObj.name}.`, 'success');
            },
          },
          [
            el('span', { className: 'anim-preset-name' }, pr.name),
            el('span', { className: 'anim-preset-desc' }, pr.description),
          ]
        )
      );
    });
    presetsListEl.appendChild(grid);

    const hasObjAnim = Boolean(getAnim().tracks?.[selObj.id]);
    if (hasObjAnim) {
      presetsListEl.appendChild(
        el(
          'button',
          {
            type: 'button',
            className: 'anim-clear-btn',
            onClick: () => {
              stopPlayback();
              setAnim(clearObjectAnimation(getAnim(), selObj.id), { undoLabel: `Limpar ${selObj.name}` });
              refreshAll();
              onNotify?.(`Animação de "${selObj.name}" removida.`, 'info');
            },
          },
          [icon('trash', 15), el('span', {}, 'Limpar animação deste objeto')]
        )
      );
    }
  }

  function refreshParamsOnly() {
    paramsPanelEl.innerHTML = '';
    const selObj = getSelectedObject();
    if (!selObj) {
      paramsPanelEl.appendChild(
        el('div', { className: 'anim-empty-card' }, [
          icon('sliders', 24),
          el('p', { className: 'anim-empty-hint' }, 'Selecione um objeto no palco ou nas camadas para editar todos os parâmetros.'),
        ])
      );
      return;
    }

    const anim = getAnim();
    const groups = getObjectParameterGroups(selObj);
    if (!groups.some((g) => g.id === activeCategoryId)) {
      activeCategoryId = groups[0]?.id || 'transform';
    }

    const head = el('div', { className: 'anim-params-head' }, [
      el('div', { className: 'anim-params-title-wrap' }, [
        el('h2', { className: 'anim-section-title' }, selObj.name || 'Objeto'),
        el('span', { className: 'anim-meta-line' }, `${OBJECT_KIND_LABELS[selObj.kind] || selObj.kind} · ${(playheadMs / 1000).toFixed(2)}s`),
      ]),
      el(
        'button',
        {
          type: 'button',
          className: 'anim-icon-btn',
          title: 'Exportar MP4 ou código',
          'aria-label': 'Exportar animação',
          onClick: () => {
            activeTab = 'export';
            syncMobileTab();
            renderBottomNav();
          },
        },
        icon('download', 16)
      ),
    ]);

    const searchInput = el('input', {
      type: 'search',
      className: 'anim-search-input',
      placeholder: 'Buscar parâmetro...',
      value: searchQuery,
      'aria-label': 'Buscar parâmetro',
      onInput: () => {
        searchQuery = searchInput.value;
        renderParamRows();
      },
    });

    const catBar = el('div', { className: 'anim-cat-bar', role: 'tablist', 'aria-label': 'Categorias de parâmetros' });
    groups.forEach((g) => {
      const hasAnyKf = g.params.some((pr) => Boolean(anim.tracks?.[selObj.id]?.[pr.path]?.keyframes?.length));
      catBar.appendChild(
        el(
          'button',
          {
            type: 'button',
            role: 'tab',
            'aria-selected': String(g.id === activeCategoryId),
            className: `anim-cat-tab${g.id === activeCategoryId ? ' is-active' : ''}${hasAnyKf ? ' has-kf' : ''}`,
            onClick: () => {
              activeCategoryId = g.id;
              searchQuery = '';
              refreshParamsOnly();
            },
          },
          g.shortLabel || g.label
        )
      );
    });

    const activeKf = getKeyframeAtTime(anim, selObj.id, focusedParamPath, playheadMs, 40);
    const easingHost = el('div', { className: 'anim-easing-bar' });
    if (activeKf) {
      easingHost.append(
        el('span', { className: 'anim-easing-label' }, `Curva (${findParamLabel(selObj, focusedParamPath)})`),
        buildEasingPicker({
          value: activeKf.easing || 'easeInOut',
          customBezier: activeKf.bezier,
          onChange: (nextEasing, nextBezier) => {
            setAnim(updateKeyframeEasing(getAnim(), selObj.id, focusedParamPath, activeKf.id, nextEasing, nextBezier), {
              undoLabel: 'Alterar curva',
            });
            refreshTimelineOnly();
            refreshParamsOnly();
          },
          onOpenEditor: (curEasing, curBezier) => {
            openKeyframeCurveEditor(
              { kind: 'single', objId: selObj.id, propPath: focusedParamPath, kfId: activeKf.id, timeMs: activeKf.timeMs },
              curEasing,
              curBezier
            );
          },
        })
      );
    }

    const rowsHost = el('div', { className: 'anim-params-rows' });

    function renderParamRows() {
      rowsHost.innerHTML = '';
      const q = searchQuery.trim().toLowerCase();
      const targetParams = q
        ? groups.flatMap((g) => g.params).filter((pr) => pr.label.toLowerCase().includes(q) || pr.path.toLowerCase().includes(q))
        : (groups.find((g) => g.id === activeCategoryId)?.params || []);

      if (targetParams.length === 0) {
        rowsHost.appendChild(el('p', { className: 'anim-empty-hint' }, 'Nenhum parâmetro encontrado.'));
        return;
      }

      const curAnim = getAnim();
      targetParams.forEach((desc) => {
        const baseVal = getValueAtPath(selObj, desc.path, desc.defaultVal);
        const effVal = getEffectivePropertyValue(selObj, curAnim, desc.path, playheadMs);
        const track = curAnim.tracks?.[selObj.id]?.[desc.path];
        const kfAtNow = getKeyframeAtTime(curAnim, selObj.id, desc.path, playheadMs, 40);

        rowsHost.appendChild(
          buildParamControlRow({
            desc,
            value: effVal,
            baseValue: baseVal,
            hasTrack: Boolean(track?.keyframes?.length),
            keyframeAtPlayhead: Boolean(kfAtNow),
            isFocused: focusedParamPath === desc.path,
            onFocus: (path) => {
              if (focusedParamPath === path) return;
              focusedParamPath = path;
              refreshParamsOnly();
            },
            onChange: (d, rawVal, committed) => {
              const coerced = coerceParamValue(d, rawVal);
              focusedParamPath = d.path;
              setAnim(
                upsertKeyframe(getAnim(), selObj.id, d.path, playheadMs, coerced, kfAtNow?.easing || 'easeInOut', kfAtNow?.bezier || null),
                { undoLabel: d.label, coalesceKey: `param:${selObj.id}:${d.path}:${Math.round(playheadMs)}` }
              );
              renderStageOnly();
              if (committed) {
                history.resetCoalesce();
                refreshTimelineOnly();
                renderMetaAndObjects();
                refreshParamsOnly();
              }
            },
            onToggleKeyframe: (d, currentVal) => {
              focusedParamPath = d.path;
              const existing = getKeyframeAtTime(getAnim(), selObj.id, d.path, playheadMs, 40);
              if (existing) {
                setAnim(deleteKeyframe(getAnim(), selObj.id, d.path, existing.id), { undoLabel: `Remover kf ${d.label}` });
              } else {
                setAnim(upsertKeyframe(getAnim(), selObj.id, d.path, playheadMs, coerceParamValue(d, currentVal), 'easeInOut'), {
                  undoLabel: `Adicionar kf ${d.label}`,
                });
              }
              refreshAll();
            },
            onReset: (d) => {
              setAnim(clearTrack(getAnim(), selObj.id, d.path), { undoLabel: `Restaurar ${d.label}` });
              refreshAll();
            },
          })
        );
      });
    }

    renderParamRows();
    paramsPanelEl.append(head, searchInput, catBar);
    if (activeKf) paramsPanelEl.append(easingHost);
    paramsPanelEl.append(rowsHost);
  }

  async function runMp4Export() {
    if (mp4Exporting) return;
    stopPlayback();
    const art = getArtboard();
    const anim = getAnim();
    mp4Exporting = true;
    mp4Progress = 0;
    mp4StatusLabel = 'Iniciando renderização...';
    mp4AbortController = createSafeAbortController();
    renderExportPanel();

    try {
      const result = await exportAnimationToMp4(workingDoc, art, anim, {
        resolutionId: mp4Resolution,
        fps: mp4Fps,
        qualityId: mp4Quality,
        signal: mp4AbortController.signal,
        onProgress: ({ progress, label }) => {
          mp4Progress = Math.max(0, Math.min(1, progress));
          mp4StatusLabel = label || '';
          const fillEl = exportPanelEl.querySelector('.anim-progress-fill');
          const txtEl = exportPanelEl.querySelector('.anim-progress-label');
          if (fillEl) fillEl.style.width = `${Math.round(mp4Progress * 100)}%`;
          if (txtEl) txtEl.textContent = `${mp4StatusLabel} (${Math.round(mp4Progress * 100)}%)`;
        },
      });
      downloadBlobFile(result.filename, result.blob);
      onNotify?.(
        `Vídeo ${result.format.toUpperCase()} (${result.width}×${result.height}, ${result.fps}fps) exportado!`,
        'success'
      );
    } catch (err) {
      if (err?.name === 'AbortError') {
        onNotify?.('Exportação MP4 cancelada.', 'info');
      } else {
        onNotify?.(`Erro ao exportar vídeo: ${err?.message || 'falha desconhecida.'}`, 'error');
      }
    } finally {
      mp4Exporting = false;
      mp4AbortController = null;
      renderExportPanel();
    }
  }

  function renderExportPanel() {
    exportPanelEl.innerHTML = '';
    const art = getArtboard();
    const anim = getAnim();

    const formatTabs = el(
      'div',
      { className: 'anim-export-tabs' },
      [
        ['mp4', 'MP4 (Vídeo)'],
        ['css', 'CSS @keyframes'],
        ['json', 'JSON'],
        ['smil', 'SVG SMIL'],
      ].map(([id, label]) =>
        el(
          'button',
          {
            type: 'button',
            className: `anim-cat-tab${exportFormat === id ? ' is-active' : ''}`,
            disabled: mp4Exporting && id !== 'mp4',
            onClick: () => {
              exportFormat = id;
              renderExportPanel();
            },
          },
          label
        )
      )
    );

    exportPanelEl.append(
      el('div', { className: 'anim-section-head' }, [
        el('h2', { className: 'anim-section-title' }, 'Exportar Animação'),
        el(
          'button',
          {
            type: 'button',
            className: 'anim-icon-btn',
            'aria-label': 'Fechar exportação',
            onClick: () => {
              if (mp4Exporting) mp4AbortController?.abort();
              activeTab = 'params';
              syncMobileTab();
              renderBottomNav();
            },
          },
          icon('close', 16)
        ),
      ]),
      formatTabs
    );

    if (exportFormat === 'mp4') {
      const dims = computeMp4OutputDimensions(art, mp4Resolution);
      const totalFrames = Math.max(2, Math.ceil((anim.durationMs / 1000) * mp4Fps));

      const resSel = el(
        'select',
        {
          className: 'anim-select',
          disabled: mp4Exporting,
          'aria-label': 'Resolução do vídeo',
          onChange: () => {
            mp4Resolution = resSel.value;
            renderExportPanel();
          },
        },
        MP4_RESOLUTION_OPTIONS.map((o) => el('option', { value: o.id, selected: o.id === mp4Resolution }, o.label))
      );

      const fpsSel = el(
        'select',
        {
          className: 'anim-select',
          disabled: mp4Exporting,
          'aria-label': 'Taxa de quadros do vídeo',
          onChange: () => {
            mp4Fps = Number(fpsSel.value) || 30;
            renderExportPanel();
          },
        },
        ANIM_FPS_OPTIONS.map((f) => el('option', { value: String(f), selected: f === mp4Fps }, `${f} fps`))
      );

      const qualSel = el(
        'select',
        {
          className: 'anim-select',
          disabled: mp4Exporting,
          'aria-label': 'Qualidade de compressão',
          onChange: () => {
            mp4Quality = qualSel.value;
            renderExportPanel();
          },
        },
        MP4_QUALITY_OPTIONS.map((q) => el('option', { value: q.id, selected: q.id === mp4Quality }, q.label))
      );

      const settingsGrid = el('div', { className: 'anim-mp4-grid' }, [
        el('label', { className: 'anim-mp4-field' }, [el('span', {}, 'Resolução'), resSel]),
        el('label', { className: 'anim-mp4-field' }, [el('span', {}, 'Quadros'), fpsSel]),
        el('label', { className: 'anim-mp4-field' }, [el('span', {}, 'Qualidade'), qualSel]),
      ]);

      const videoSupport = detectVideoExportSupport();
      const encoderLabel = videoSupport.hasWebCodecs
        ? 'WebGL2 + H.264'
        : videoSupport.hasMediaRecorder
        ? 'WebGL2 + MediaRecorder'
        : 'Indisponível neste WebView';

      const summary = el(
        'p',
        { className: 'anim-mp4-summary' },
        `Saída: ${dims.width} × ${dims.height} px · ${(anim.durationMs / 1000).toFixed(1)}s · ${totalFrames} quadros (${encoderLabel})`
      );

      exportPanelEl.append(settingsGrid, summary);

      if (!videoSupport.canExportVideo) {
        exportPanelEl.append(
          el(
            'p',
            { className: 'anim-mp4-warn' },
            'Este aparelho ou WebView não suporta codificação de vídeo (WebCodecs / MediaRecorder). Use as abas CSS @keyframes, JSON ou SVG SMIL.'
          )
        );
      }

      if (mp4Exporting) {
        const bar = el('div', { className: 'anim-progress-wrap' }, [
          el('div', { className: 'anim-progress-track' }, [
            el('div', { className: 'anim-progress-fill', style: { width: `${Math.round(mp4Progress * 100)}%` } }),
          ]),
          el('span', { className: 'anim-progress-label' }, `${mp4StatusLabel} (${Math.round(mp4Progress * 100)}%)`),
        ]);
        const cancelBtn = el(
          'button',
          {
            type: 'button',
            className: 'anim-clear-btn',
            onClick: () => mp4AbortController?.abort(),
          },
          [icon('close', 15), el('span', {}, 'Cancelar exportação')]
        );
        exportPanelEl.append(bar, cancelBtn);
      } else {
        exportPanelEl.append(
          el(
            'button',
            {
              type: 'button',
              className: 'anim-action-btn is-primary anim-mp4-go-btn',
              disabled: !videoSupport.canExportVideo,
              onClick: runMp4Export,
            },
            [icon('film', 17), el('span', {}, 'Exportar vídeo MP4')]
          )
        );
      }
      return;
    }

    const code =
      exportFormat === 'css'
        ? exportAnimationToCss(workingDoc, art, anim)
        : exportFormat === 'json'
        ? exportAnimationToJson(workingDoc, art, anim)
        : exportAnimationToSmilSnippet(workingDoc, art, anim);

    const codeArea = el('textarea', {
      className: 'anim-export-code',
      readOnly: true,
      value: code,
      'aria-label': 'Código exportado da animação',
    });

    const actions = el('div', { className: 'anim-export-actions' }, [
      el(
        'button',
        {
          type: 'button',
          className: 'anim-action-btn',
          onClick: async () => {
            const copied = await copyTextToClipboard(code);
            if (copied) {
              onNotify?.('Código copiado para a área de transferência!', 'success');
            } else {
              codeArea.select();
              onNotify?.('Selecione e copie o código manualmente.', 'info');
            }
          },
        },
        [icon('copy', 16), el('span', {}, 'Copiar')]
      ),
      el(
        'button',
        {
          type: 'button',
          className: 'anim-action-btn is-primary',
          onClick: () => {
            const ext = exportFormat === 'css' ? 'css' : exportFormat === 'json' ? 'json' : 'svg';
            const baseName = (art.name || 'animacao').toLowerCase().replace(/[^a-z0-9]+/g, '-');
            downloadTextFile(`${baseName}-animacao.${ext}`, code);
            onNotify?.(`Arquivo ${baseName}-animacao.${ext} baixado!`, 'success');
          },
        },
        [icon('download', 16), el('span', {}, 'Baixar')]
      ),
    ]);

    exportPanelEl.append(codeArea, actions);
  }

  function refreshTimelineOnly() {
    validateSelectedKeyframe();
    overlay.dataset.kfSelected = String(Boolean(selectedKeyframe));
    timeline.render({
      doc: workingDoc,
      anim: getAnim(),
      playheadMs,
      isPlaying,
      speed: playSpeed,
      selectedObjectId,
      selectedKeyframe,
      focusedParamPath,
      artboardObjects: getObjectsForActiveArtboard(),
      findParamLabel,
      isOpen: timelineOpen,
    });
  }

  function refreshAll() {
    syncUndoRedoButtons();
    renderMetaAndObjects();
    renderStageOnly();
    refreshTimelineOnly();
    renderPresets();
    refreshParamsOnly();
    if (activeTab === 'export') renderExportPanel();
  }

  // Real-time playback loop
  function tick(ts) {
    if (!isPlaying) return;
    if (!lastTickTs) lastTickTs = ts;
    const rawDelta = Math.min(100, ts - lastTickTs);
    lastTickTs = ts;
    const anim = getAnim();
    const res = stepPlayheadTime(playheadMs, rawDelta * playSpeed, anim.durationMs, {
      loop: anim.loop,
      pingPong: anim.pingPong,
      direction: playDirection,
    });
    playheadMs = res.timeMs;
    playDirection = res.direction;
    renderStageOnly();
    timeline.updatePlayheadFast(playheadMs, anim.durationMs);
    if (res.ended) {
      stopPlayback();
      refreshTimelineOnly();
      refreshParamsOnly();
      return;
    }
    rafId = window.requestAnimationFrame(tick);
  }

  function togglePlayback() {
    if (isPlaying) {
      stopPlayback();
      refreshTimelineOnly();
      renderStageOnly();
      refreshParamsOnly();
    } else {
      const anim = getAnim();
      if (playheadMs >= anim.durationMs && !anim.pingPong) playheadMs = 0;
      isPlaying = true;
      lastTickTs = 0;
      refreshTimelineOnly();
      rafId = window.requestAnimationFrame(tick);
    }
  }

  function stopPlayback() {
    isPlaying = false;
    if (rafId !== null) {
      window.cancelAnimationFrame(rafId);
      rafId = null;
    }
    lastTickTs = 0;
  }

  function onKeyDown(e) {
    const isInput = e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT');
    if (isInput) {
      if (e.key === 'Escape') closePage();
      return;
    }

    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) handleRedo();
      else handleUndo();
      return;
    }
    if (mod && e.key.toLowerCase() === 'y') {
      e.preventDefault();
      handleRedo();
      return;
    }

    if (e.key === 'Delete' || e.key === 'Backspace') {
      if (selectedKeyframe) {
        e.preventDefault();
        if (selectedKeyframe.kind === 'single') {
          setAnim(
            deleteKeyframe(getAnim(), selectedKeyframe.objId, selectedKeyframe.propPath, selectedKeyframe.kfId),
            { undoLabel: 'Remover keyframe' }
          );
          onNotify?.('Keyframe apagado.', 'info');
        } else {
          const items = selectedKeyframe.items || [];
          setAnim(deleteKeyframesBatch(getAnim(), items), {
            undoLabel: items.length > 1 ? `Remover ${items.length} keyframes` : 'Remover keyframe',
          });
          onNotify?.(items.length > 1 ? `${items.length} keyframes apagados.` : 'Keyframe apagado.', 'info');
        }
        selectedKeyframe = null;
        refreshAll();
      }
      return;
    }

    if (e.key === 'Escape') {
      e.preventDefault();
      if (activeBezierModal) {
        activeBezierModal.close();
        activeBezierModal = null;
      } else if (selectedKeyframe) {
        selectedKeyframe = null;
        refreshTimelineOnly();
      } else {
        closePage();
      }
    } else if (e.key === ' ') {
      e.preventDefault();
      togglePlayback();
    } else if (e.key === 'Home') {
      e.preventDefault();
      stopPlayback();
      playheadMs = 0;
      refreshAll();
    } else if (e.key === 'End') {
      e.preventDefault();
      stopPlayback();
      playheadMs = getAnim().durationMs;
      refreshAll();
    }
  }

  function onVisibilityChange() {
    if (document.hidden && isPlaying) {
      stopPlayback();
      refreshTimelineOnly();
      refreshParamsOnly();
    }
  }

  function closePage() {
    if (activeBezierModal) {
      activeBezierModal.close();
      activeBezierModal = null;
    }
    if (mp4AbortController) {
      mp4AbortController.abort();
      mp4AbortController = null;
    }
    stopPlayback();
    window.removeEventListener('keydown', onKeyDown);
    document.removeEventListener('visibilitychange', onVisibilityChange);
    stage.dispose();
    if (dirty) {
      onNotify?.('Alterações não salvas descartadas.', 'info');
    }
    overlay.remove();
  }

  overlay.append(topbar, workspace, bottomNav);
  document.body.appendChild(overlay);
  window.addEventListener('keydown', onKeyDown);
  document.addEventListener('visibilitychange', onVisibilityChange);

  syncMobileTab();
  renderBottomNav();
  refreshAll();

  return {
    close: closePage,
    refresh: refreshAll,
  };
}
