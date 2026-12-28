/**
 * Animador de Objetos — Dedicated Mobile-First Liquid Glass Light Animation Editor Page.
 * Persistent live preview stage + collapsible scrubbable timeline below the stage,
 * Undo/Redo history stack, layer stacking reorder (↑/↓), full parameter inspector,
 * presets, and exporters with hybrid WebGL2/Canvas2D/SVG rendering parity.
 */

import { el } from '../core/dom.js';
import { cloneDeep } from '../core/objectManager.js';
import { reorderStackItem } from '../layers/layerEngine.js';
import { icon } from '../ui/icons.js';
import {
  applyPresetToObject,
  clearObjectAnimation,
  clearTrack,
  deleteKeyframe,
  evaluateArtboardAtTime,
  getAnimationStats,
  getEffectivePropertyValue,
  getKeyframeAtTime,
  moveKeyframe,
  stepPlayheadTime,
  updateKeyframeEasing,
  upsertKeyframe,
} from './animationEngine.js';
import {
  ANIMATION_PRESETS,
  coerceParamValue,
  createEmptyArtboardAnimation,
  findParamDescriptor,
  getObjectParameterGroups,
  getValueAtPath,
  normalizeArtboardAnimation,
} from './animationSchema.js';
import { buildEasingPicker, buildParamControlRow } from './animationControls.js';
import { createAnimationStage, getOrderedArtboardObjects } from './animationStage.js';
import { createAnimationTimeline } from './animationTimeline.js';
import {
  exportAnimationToCss,
  exportAnimationToJson,
  exportAnimationToSmilSnippet,
} from './animationExporter.js';

const MAX_HISTORY = 60;
const TIMELINE_PREF_KEY = 'ill_anim_timeline_open';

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

function downloadTextFile(filename, content, mime = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Determines whether an object can move 'up' (closer to front) or 'down' (closer to back).
 * Moves inside its sibling list (group.childIds or layer.objectIds) first, and crosses to
 * reordering its root layer on the same artboard when already at a layer boundary.
 */
function resolveReorderTarget(doc, obj, dir) {
  if (!doc || !obj) return null;
  if (obj.parentId && doc.objects?.[obj.parentId]?.kind === 'group') {
    const list = doc.objects[obj.parentId].childIds || [];
    const idx = list.indexOf(obj.id);
    if (idx < 0) return null;
    if (dir === 'up' && idx < list.length - 1) return { kind: 'object', id: obj.id };
    if (dir === 'down' && idx > 0) return { kind: 'object', id: obj.id };
    return null;
  }

  const layer = (doc.layers || []).find((l) => l.id === obj.layerId);
  if (!layer) return null;
  const list = layer.objectIds || [];
  const idx = list.indexOf(obj.id);
  if (idx >= 0) {
    if (dir === 'up' && idx < list.length - 1) return { kind: 'object', id: obj.id };
    if (dir === 'down' && idx > 0) return { kind: 'object', id: obj.id };
  }

  if (layer.parentLayerId) {
    const parent = (doc.layers || []).find((l) => l.id === layer.parentLayerId);
    const sList = parent?.childLayerIds || [];
    const sIdx = sList.indexOf(layer.id);
    if (dir === 'up' && sIdx >= 0 && sIdx < sList.length - 1) return { kind: 'layer', id: layer.id };
    if (dir === 'down' && sIdx > 0) return { kind: 'layer', id: layer.id };
    return null;
  }

  const sameArtLayers = (doc.layers || []).filter(
    (l) => !l.parentLayerId && (l.scope === 'global' || l.artboardId === layer.artboardId)
  );
  const posInArt = sameArtLayers.findIndex((l) => l.id === layer.id);
  if (posInArt < 0) return null;
  if (dir === 'up' && posInArt < sameArtLayers.length - 1) return { kind: 'layer', id: layer.id };
  if (dir === 'down' && posInArt > 0) return { kind: 'layer', id: layer.id };
  return null;
}

export function openAnimationEditorPage({
  doc,
  initialArtboardId = null,
  initialObjectId = null,
  lgRenderMode = 'auto',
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

  // Undo / Redo History (snapshots cover animations, layer ordering, and objects)
  function takeSnapshot() {
    return {
      animations: cloneDeep(workingDoc.animations),
      layers: cloneDeep(workingDoc.layers),
      objects: cloneDeep(workingDoc.objects),
      activeArtboardId,
      selectedObjectId,
    };
  }

  function applySnapshot(snap) {
    if (!snap) return;
    workingDoc.animations = cloneDeep(snap.animations);
    workingDoc.layers = cloneDeep(snap.layers);
    workingDoc.objects = cloneDeep(snap.objects);
    if (snap.activeArtboardId && artboards.some((a) => a.id === snap.activeArtboardId)) {
      activeArtboardId = snap.activeArtboardId;
    }
    selectedObjectId = snap.selectedObjectId && workingDoc.objects?.[snap.selectedObjectId]
      ? snap.selectedObjectId
      : (getObjectsForActiveArtboard()[0]?.id || null);
    dirty = true;
    pendingGestureSnapshot = null;
    syncHistoryButtons();
    refreshAll();
  }

  let history = [];
  let historyIndex = -1;
  let pendingGestureSnapshot = null;

  function commitHistoryState() {
    const snap = takeSnapshot();
    if (historyIndex < history.length - 1) {
      history = history.slice(0, historyIndex + 1);
    }
    history.push(snap);
    if (history.length > MAX_HISTORY) {
      history.shift();
    } else {
      historyIndex++;
    }
    syncHistoryButtons();
  }

  function beginGestureEdit() {
    if (!pendingGestureSnapshot) {
      pendingGestureSnapshot = takeSnapshot();
    }
  }

  function endGestureEdit() {
    if (pendingGestureSnapshot) {
      // Ensure baseline snapshot matches start of gesture before pushing new state
      history[historyIndex] = pendingGestureSnapshot;
      pendingGestureSnapshot = null;
    }
    commitHistoryState();
  }

  function undo() {
    if (historyIndex <= 0) return;
    stopPlayback();
    historyIndex--;
    applySnapshot(history[historyIndex]);
  }

  function redo() {
    if (historyIndex >= history.length - 1) return;
    stopPlayback();
    historyIndex++;
    applySnapshot(history[historyIndex]);
  }

  function setAnim(nextAnim, { recordHistory = true } = {}) {
    workingDoc.animations[activeArtboardId] = normalizeArtboardAnimation(nextAnim, activeArtboardId);
    dirty = true;
    if (recordHistory) commitHistoryState();
  }

  // Returns objects in visual Layers panel order (TOP -> BOTTOM)
  function getObjectsForActiveArtboard() {
    return getOrderedArtboardObjects(workingDoc, activeArtboardId)
      .filter((o) => o && o.transform)
      .reverse();
  }

  let dirty = false;
  let playheadMs = 0;
  let isPlaying = false;
  let playDirection = 1;
  let playSpeed = 1;
  let rafId = null;
  let lastTickTs = 0;
  let activeTab = 'params'; // mobile docked tabs: 'layers' | 'params' | 'presets' | 'export'
  let activeCategoryId = 'transform';
  let focusedParamPath = 'transform.x';
  let exportFormat = 'css'; // 'css' | 'json' | 'smil'
  let searchQuery = '';
  let timelineOpen = (() => {
    try {
      return window.localStorage?.getItem(TIMELINE_PREF_KEY) !== '0';
    } catch {
      return true;
    }
  })();

  const initialObjs = getObjectsForActiveArtboard();
  let selectedObjectId =
    initialObjectId && initialObjs.some((o) => o.id === initialObjectId)
      ? initialObjectId
      : (initialObjs[0]?.id || null);

  // Seed initial history baseline
  history = [takeSnapshot()];
  historyIndex = 0;

  function getSelectedObject() {
    if (!selectedObjectId) return null;
    const obj = workingDoc.objects?.[selectedObjectId];
    return obj && obj.artboardId === activeArtboardId ? obj : null;
  }

  function findParamLabel(obj, propPath) {
    const desc = findParamDescriptor(obj, propPath);
    return desc ? desc.label : propPath;
  }

  function toggleTimelineOpen() {
    timelineOpen = !timelineOpen;
    try {
      window.localStorage?.setItem(TIMELINE_PREF_KEY, timelineOpen ? '1' : '0');
    } catch {
      // ignore storage errors
    }
    syncTimelineCardState();
    refreshTimelineOnly();
  }

  function handleReorderObject(obj, dir) {
    const target = resolveReorderTarget(workingDoc, obj, dir);
    if (!target) return;
    stopPlayback();
    const res = reorderStackItem(workingDoc, target, dir);
    if (res?.nextDoc && res.nextDoc !== workingDoc) {
      workingDoc = res.nextDoc;
      if (!workingDoc.animations || typeof workingDoc.animations !== 'object') {
        workingDoc.animations = {};
      }
      dirty = true;
      commitHistoryState();
      refreshAll();
    }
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
      className: 'anim-header-btn',
      'aria-label': 'Desfazer',
      title: 'Desfazer (Ctrl+Z)',
      disabled: true,
      onClick: undo,
    },
    icon('undo', 18)
  );

  const redoBtn = el(
    'button',
    {
      type: 'button',
      className: 'anim-header-btn',
      'aria-label': 'Refazer',
      title: 'Refazer (Ctrl+Shift+Z)',
      disabled: true,
      onClick: redo,
    },
    icon('redo', 18)
  );

  function syncHistoryButtons() {
    undoBtn.disabled = historyIndex <= 0;
    redoBtn.disabled = historyIndex >= history.length - 1;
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
        onCommitDoc?.(cloneDeep(workingDoc), `Salvar animação (${getArtboard().name})`);
        dirty = false;
        onNotify?.('Animação salva no documento!', 'success');
        closePage();
      },
    },
    [icon('check', 16), el('span', {}, 'Salvar')]
  );

  const topbar = el('header', { className: 'anim-topbar' }, [
    el('div', { className: 'anim-topbar-left' }, [
      backBtn,
      el('span', { className: 'anim-brand-title' }, 'Animação'),
    ]),
    el('div', { className: 'anim-topbar-center' }, [artSelect]),
    el('div', { className: 'anim-topbar-right' }, [
      undoBtn,
      redoBtn,
      el('span', { className: 'anim-topbar-divider', 'aria-hidden': 'true' }),
      saveBtn,
    ]),
  ]);

  // Stage & Timeline components
  const stage = createAnimationStage({
    lgRenderMode,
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
      setAnim({ ...a, loop: !a.loop });
      refreshTimelineOnly();
    },
    onTogglePingPong: () => {
      const a = getAnim();
      setAnim({ ...a, pingPong: !a.pingPong });
      refreshTimelineOnly();
    },
    onChangeDuration: (durMs) => {
      const a = getAnim();
      setAnim({ ...a, durationMs: durMs });
      playheadMs = Math.min(playheadMs, durMs);
      refreshAll();
    },
    onChangeFps: (fps) => {
      const a = getAnim();
      setAnim({ ...a, fps });
      refreshTimelineOnly();
    },
    onChangeSpeed: (sp) => {
      playSpeed = sp;
    },
    onSelectObject: (oid) => {
      selectedObjectId = oid;
      refreshAll();
    },
    onFocusTrack: (propPath) => {
      focusedParamPath = propPath;
      refreshParamsOnly();
      refreshTimelineOnly();
    },
    onBeginEdit: () => {
      beginGestureEdit();
    },
    onMoveKeyframe: (objId, propPath, kfId, newMs, committed) => {
      if (!committed) beginGestureEdit();
      setAnim(moveKeyframe(getAnim(), objId, propPath, kfId, newMs), { recordHistory: false });
      playheadMs = newMs;
      renderStageOnly();
      if (committed) {
        endGestureEdit();
        refreshAll();
      }
    },
    onDeleteKeyframe: (objId, propPath, kfId) => {
      setAnim(deleteKeyframe(getAnim(), objId, propPath, kfId));
      refreshAll();
    },
    onToggleExpanded: toggleTimelineOpen,
  });

  // Panels
  const metaLine = el('div', { className: 'anim-meta-line' });
  const objectsListEl = el('div', { className: 'anim-objects-list' });
  const presetsListEl = el('div', { className: 'anim-presets-list' });
  const paramsPanelEl = el('div', { className: 'anim-params-panel' });
  const exportPanelEl = el('div', { className: 'anim-export-panel' });

  const leftLayersSection = el('section', { className: 'anim-left-section anim-left-layers' }, [
    el('div', { className: 'anim-section-head' }, [
      el('h2', { className: 'anim-section-title' }, 'Camadas e Objetos'),
      metaLine,
    ]),
    objectsListEl,
  ]);

  const leftPresetsSection = el('section', { className: 'anim-left-section anim-left-presets' }, [
    el('div', { className: 'anim-section-head anim-presets-desktop-head' }, [
      el('h2', { className: 'anim-section-title' }, 'Presets Rápidos'),
    ]),
    presetsListEl,
  ]);

  const leftCol = el('aside', { className: 'anim-col anim-col-left' }, [
    leftLayersSection,
    leftPresetsSection,
  ]);

  const timelineCard = el('div', { className: 'anim-timeline-card' }, [timeline.el]);
  const centerCol = el('main', { className: 'anim-col anim-col-center' }, [
    el('div', { className: 'anim-stage-card' }, [stage.el]),
    timelineCard,
  ]);

  const rightCol = el('aside', { className: 'anim-col anim-col-right' }, [
    paramsPanelEl,
  ]);

  const mobileSubHost = el('div', { className: 'anim-mobile-subhost' });
  const workspace = el('div', { className: 'anim-workspace' }, [centerCol, leftCol, rightCol, mobileSubHost]);

  function syncTimelineCardState() {
    timelineCard.classList.toggle('is-collapsed', !timelineOpen);
  }

  // Mobile bottom navigation dock (Stage + Timeline ALWAYS stay visible above!)
  const navTabs = [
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
      isPlaying,
    });
  }

  function renderMetaAndObjects() {
    const art = getArtboard();
    const objs = getObjectsForActiveArtboard();
    const anim = getAnim();
    const stats = getAnimationStats(anim);

    metaLine.textContent = `${objs.length} obj · ${stats.keyframeCount} kf · ${(anim.durationMs / 1000).toFixed(1)}s`;
    artSelect.value = art.id;

    objectsListEl.innerHTML = '';
    if (objs.length === 0) {
      objectsListEl.appendChild(el('p', { className: 'anim-empty-hint' }, 'Esta prancheta ainda não possui objetos.'));
      return;
    }

    objs.forEach((obj) => {
      const kCount = Object.values(anim.tracks?.[obj.id] || {}).reduce(
        (sum, tr) => sum + (tr?.keyframes?.length || 0),
        0
      );
      const isSel = obj.id === selectedObjectId;
      const canUp = Boolean(resolveReorderTarget(workingDoc, obj, 'up'));
      const canDown = Boolean(resolveReorderTarget(workingDoc, obj, 'down'));
      const isNested = Boolean(obj.parentId);

      const moveUpBtn = el(
        'button',
        {
          type: 'button',
          className: 'anim-obj-move-btn',
          title: 'Mover para cima (trazer para frente)',
          'aria-label': `Mover ${obj.name || 'objeto'} para cima`,
          disabled: !canUp,
          onClick: (e) => {
            e.stopPropagation();
            handleReorderObject(obj, 'up');
          },
        },
        icon('arrowUp', 14)
      );

      const moveDownBtn = el(
        'button',
        {
          type: 'button',
          className: 'anim-obj-move-btn',
          title: 'Mover para baixo (enviar para trás)',
          'aria-label': `Mover ${obj.name || 'objeto'} para baixo`,
          disabled: !canDown,
          onClick: (e) => {
            e.stopPropagation();
            handleReorderObject(obj, 'down');
          },
        },
        icon('arrowDown', 14)
      );

      const row = el(
        'div',
        {
          className: `anim-obj-item${isSel ? ' is-selected' : ''}${isNested ? ' is-nested' : ''}`,
        },
        [
          el(
            'button',
            {
              type: 'button',
              className: 'anim-obj-select-btn',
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
            ]
          ),
          el('div', { className: 'anim-obj-actions' }, [moveUpBtn, moveDownBtn]),
        ]
      );

      objectsListEl.appendChild(row);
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
              setAnim(applyPresetToObject(getAnim(), selObj, pr.id));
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
              setAnim(clearObjectAnimation(getAnim(), selObj.id));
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
          el('p', { className: 'anim-empty-hint' }, 'Selecione um objeto no palco ou na lista para editar todos os parâmetros.'),
        ])
      );
      return;
    }

    const anim = getAnim();
    const groups = getObjectParameterGroups(selObj);
    if (!groups.some((g) => g.id === activeCategoryId)) {
      activeCategoryId = groups[0]?.id || 'transform';
    }

    // Object quick header + export shortcut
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
          title: 'Exportar código da animação',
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

    // Search filter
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

    // Category tabs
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

    // Focused keyframe easing bar (if playhead sits on a keyframe)
    const activeKf = getKeyframeAtTime(anim, selObj.id, focusedParamPath, playheadMs, 40);
    const easingHost = el('div', { className: 'anim-easing-bar' });
    if (activeKf) {
      easingHost.append(
        el('span', { className: 'anim-easing-label' }, `Curva (${findParamLabel(selObj, focusedParamPath)})`),
        buildEasingPicker({
          value: activeKf.easing || 'easeInOut',
          customBezier: activeKf.bezier,
          onChange: (nextEasing, nextBezier) => {
            setAnim(updateKeyframeEasing(getAnim(), selObj.id, focusedParamPath, activeKf.id, nextEasing, nextBezier));
            refreshParamsOnly();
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
              if (!committed) beginGestureEdit();
              const coerced = coerceParamValue(d, rawVal);
              focusedParamPath = d.path;
              setAnim(
                upsertKeyframe(getAnim(), selObj.id, d.path, playheadMs, coerced, kfAtNow?.easing || 'easeInOut', kfAtNow?.bezier || null),
                { recordHistory: false }
              );
              renderStageOnly();
              if (committed) {
                endGestureEdit();
                refreshTimelineOnly();
                renderMetaAndObjects();
                refreshParamsOnly();
              }
            },
            onToggleKeyframe: (d, currentVal) => {
              focusedParamPath = d.path;
              const existing = getKeyframeAtTime(getAnim(), selObj.id, d.path, playheadMs, 40);
              if (existing) {
                setAnim(deleteKeyframe(getAnim(), selObj.id, d.path, existing.id));
              } else {
                setAnim(upsertKeyframe(getAnim(), selObj.id, d.path, playheadMs, coerceParamValue(d, currentVal), 'easeInOut'));
              }
              refreshAll();
            },
            onReset: (d) => {
              setAnim(clearTrack(getAnim(), selObj.id, d.path));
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

  function renderExportPanel() {
    exportPanelEl.innerHTML = '';
    const art = getArtboard();
    const anim = getAnim();

    const formatTabs = el('div', { className: 'anim-export-tabs' }, [
      ['css', 'CSS @keyframes'],
      ['json', 'JSON'],
      ['smil', 'SVG SMIL'],
    ].map(([id, label]) =>
      el(
        'button',
        {
          type: 'button',
          className: `anim-cat-tab${exportFormat === id ? ' is-active' : ''}`,
          onClick: () => {
            exportFormat = id;
            renderExportPanel();
          },
        },
        label
      )
    ));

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
            try {
              await navigator.clipboard.writeText(code);
              onNotify?.('Código copiado para a área de transferência!', 'success');
            } catch {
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
              activeTab = 'params';
              syncMobileTab();
              renderBottomNav();
            },
          },
          icon('close', 16)
        ),
      ]),
      formatTabs,
      codeArea,
      actions
    );
  }

  function refreshTimelineOnly() {
    timeline.render({
      doc: workingDoc,
      anim: getAnim(),
      playheadMs,
      isPlaying,
      speed: playSpeed,
      selectedObjectId,
      focusedParamPath,
      artboardObjects: getObjectsForActiveArtboard(),
      findParamLabel,
      expanded: timelineOpen,
    });
  }

  function refreshAll() {
    renderMetaAndObjects();
    renderStageOnly();
    refreshTimelineOnly();
    renderPresets();
    refreshParamsOnly();
    syncHistoryButtons();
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
      renderStageOnly();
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
    const isMod = e.ctrlKey || e.metaKey;
    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT')) {
      if (e.key === 'Escape') closePage();
      return;
    }
    if (isMod && e.key.toLowerCase() === 'z' && !e.shiftKey) {
      e.preventDefault();
      undo();
    } else if (isMod && (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))) {
      e.preventDefault();
      redo();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      closePage();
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

  function closePage() {
    stopPlayback();
    window.removeEventListener('keydown', onKeyDown);
    stage.destroy?.();
    if (dirty) {
      onNotify?.('Alterações não salvas descartadas.', 'info');
    }
    overlay.remove();
  }

  overlay.append(topbar, workspace, bottomNav);
  document.body.appendChild(overlay);
  window.addEventListener('keydown', onKeyDown);

  syncTimelineCardState();
  syncMobileTab();
  renderBottomNav();
  refreshAll();

  return {
    close: closePage,
    refresh: refreshAll,
  };
}
