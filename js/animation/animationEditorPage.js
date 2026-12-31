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
  computePivotShiftCompensation,
  copyObjectAnimation,
  deleteKeyframe,
  deleteKeyframeGroup,
  duplicateKeyframes,
  evaluateArtboardAtTime,
  getAnimationClipboardSlot,
  getAnimationStats,
  getEffectivePropertyValue,
  getKeyframeAtTime,
  isTextAnimationObject,
  moveKeyframe,
  moveKeyframeGroup,
  pasteObjectAnimation,
  reverseKeyframes,
  scaleKeyframeTimes,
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
  applyAnimationBundleImport,
  exportAnimationToCss,
  exportAnimationToJson,
  exportAnimationToSmilSnippet,
  parseAndValidateAnimationJson,
  summarizeAnimationBundle,
} from './animationExporter.js';
import {
  DEFAULT_BITRATE_MBPS,
  MAX_BITRATE_MBPS,
  MIN_BITRATE_MBPS,
  VIDEO_QUALITY_OPTIONS,
  VIDEO_RESOLUTION_OPTIONS,
  clampBitrateMbps,
  computeExportDimensions,
  exportAnimationToVideo,
  formatBytesCompact,
  getResolutionBadge,
  getResolutionOptionById,
  getSupportedVideoFormats,
  isVideoExportSupported,
  pickVideoFormat,
  recommendedBitrateMbps,
} from './animationVideoExporter.js';
import { RENDER_QUALITY_LEVELS, normalizeRenderQualityLevel } from '../renderer/renderCore.js';
import { detectWebGL2Support } from '../renderer/liquidGlassRendererManager.js';

const MAX_HISTORY = 60;
const TIMELINE_PREF_KEY = 'ill_anim_timeline_open';
const QUALITY_PREF_KEY = 'ill_anim_quality_level';
const FOCUS_TL_PCT_PREF_KEY = 'ill_anim_focus_tl_pct';
const DEFAULT_FOCUS_TL_PCT = 30;
const MIN_FOCUS_TL_PCT = 15;
const MAX_FOCUS_TL_PCT = 75;

function clampFocusTimelinePct(val) {
  const num = Number(val);
  if (!Number.isFinite(num)) return DEFAULT_FOCUS_TL_PCT;
  return Math.max(MIN_FOCUS_TL_PCT, Math.min(MAX_FOCUS_TL_PCT, Math.round(num)));
}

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

function downloadTextFile(filename, content, mime = null) {
  const lower = String(filename || '').toLowerCase();
  const resolvedMime = mime || (
    lower.endsWith('.json') ? 'application/json;charset=utf-8'
      : lower.endsWith('.xml') ? 'application/xml;charset=utf-8'
        : lower.endsWith('.svg') ? 'image/svg+xml;charset=utf-8'
          : lower.endsWith('.html') || lower.endsWith('.htm') ? 'text/html;charset=utf-8'
            : lower.endsWith('.css') ? 'text/css;charset=utf-8'
              : lower.endsWith('.js') ? 'application/javascript;charset=utf-8'
                : 'application/octet-stream'
  );
  const blob = new Blob([content], { type: resolvedMime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.setAttribute('download', filename);
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10000);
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
  let activeTab = 'params'; // tabs: 'layers' | 'params' | 'presets' | 'focus' | 'export'
  let lastNonFocusTab = 'params';
  let activeCategoryId = 'transform';
  let focusedParamPath = 'transform.x';
  let selectedKeyframe = null; // { objId, propPath, kfId, timeMs } | { objId, propPath: null, entries: [{ propPath, kfId }], timeMs }
  let exportFormat = 'video'; // 'video' | 'css' | 'json' | 'smil'
  let searchQuery = '';
  let videoState = {
    resolution: 'fhd',
    fps: 30,
    quality: 'high',
    bitrateMbps: DEFAULT_BITRATE_MBPS,
    formatId: pickVideoFormat()?.id || null,
    cycles: 1,
    transparent: false,
    busy: false,
    progress: null,
    error: '',
    result: null,
    objectUrl: '',
  };
  let jsonState = {
    includeObjects: true,
    importMode: 'merge', // 'merge' | 'replace'
    status: '',
    statusKind: '', // 'success' | 'error' | 'info'
  };
  let activeVideoAbort = null;

  function importAnimationFromJsonText(rawText, mode = jsonState.importMode) {
    const parsed = parseAndValidateAnimationJson(rawText);
    if (!parsed.ok) {
      jsonState.status = parsed.error || 'Falha ao validar JSON de animação.';
      jsonState.statusKind = 'error';
      onNotify?.(jsonState.status, 'warning');
      if (activeTab === 'export') renderExportPanel();
      return false;
    }

    stopPlayback();
    const art = getArtboard();
    const res = applyAnimationBundleImport(workingDoc, art.id, parsed.bundle, { mode });
    workingDoc = res.nextDoc;
    if (!workingDoc.animations || typeof workingDoc.animations !== 'object') {
      workingDoc.animations = {};
    }
    dirty = true;
    playheadMs = 0;
    selectedKeyframe = null;
    if (res.importedObjectIds.length > 0) {
      selectedObjectId = res.importedObjectIds[0];
    } else {
      selectedObjectId = getObjectsForActiveArtboard()[0]?.id || null;
    }
    commitHistoryState();

    const s = res.stats;
    if (res.hasObjects) {
      const actionLabel = mode === 'replace' ? 'Substituído com' : 'Importados';
      jsonState.status = `${actionLabel} ${s.objectCount} ${s.objectCount === 1 ? 'objeto' : 'objetos'} · ${res.matchedTracksCount} ${res.matchedTracksCount === 1 ? 'animação' : 'animações'} (${s.keyframeCount} kf).`;
    } else if (res.matchedTracksCount > 0) {
      const ignoredNote = res.ignoredTracksCount > 0 ? ` (${res.ignoredTracksCount} sem objeto correspondente)` : '';
      jsonState.status = `Animação aplicada em ${res.matchedTracksCount} ${res.matchedTracksCount === 1 ? 'objeto' : 'objetos'}${ignoredNote}.`;
    } else {
      jsonState.status = 'Este JSON não contém objetos e nenhum ID correspondeu à prancheta atual.';
      jsonState.statusKind = 'error';
      onNotify?.(jsonState.status, 'warning');
      refreshAll();
      return false;
    }
    jsonState.statusKind = 'success';
    onNotify?.(jsonState.status, 'success');
    refreshAll();
    return true;
  }

  function triggerJsonFilePicker(mode = jsonState.importMode) {
    const input = el('input', {
      type: 'file',
      accept: '.json,application/json',
      className: 'anim-hidden-input',
      onChange: () => {
        const file = input.files?.[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => {
          importAnimationFromJsonText(String(reader.result || ''), mode);
        };
        reader.onerror = () => {
          jsonState.status = 'Não foi possível ler o arquivo selecionado.';
          jsonState.statusKind = 'error';
          onNotify?.(jsonState.status, 'warning');
          if (activeTab === 'export') renderExportPanel();
        };
        reader.readAsText(file, 'utf-8');
      },
    });
    document.body.appendChild(input);
    input.click();
    window.setTimeout(() => input.remove(), 1000);
  }

  function clearLastVideoResult() {
    if (videoState.objectUrl) {
      try { URL.revokeObjectURL(videoState.objectUrl); } catch { /* noop */ }
      videoState.objectUrl = '';
    }
    videoState.result = null;
  }

  function downloadBlobFile(filename, blob) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  }
  let timelineOpen = (() => {
    try {
      return window.localStorage?.getItem(TIMELINE_PREF_KEY) !== '0';
    } catch {
      return true;
    }
  })();
  let focusTimelinePct = (() => {
    try {
      const saved = window.localStorage?.getItem(FOCUS_TL_PCT_PREF_KEY);
      return saved !== null ? clampFocusTimelinePct(saved) : DEFAULT_FOCUS_TL_PCT;
    } catch {
      return DEFAULT_FOCUS_TL_PCT;
    }
  })();

  const initialObjs = getObjectsForActiveArtboard();
  let selectedObjectId =
    initialObjectId && initialObjs.some((o) => o.id === initialObjectId)
      ? initialObjectId
      : (initialObjs[0]?.id || null);
  let vertexEditMode = false;
  let activeVertexRef = null;
  let keepVisualPivotPosition = true;
  let stageQualityLevel = 'balanced';
  try {
    const savedQ = window.localStorage?.getItem(QUALITY_PREF_KEY);
    if (savedQ) stageQualityLevel = normalizeRenderQualityLevel(savedQ);
  } catch {
    // ignore storage errors
  }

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

  const focusToggleBtn = el(
    'button',
    {
      type: 'button',
      className: 'anim-header-btn anim-focus-toggle-btn',
      'aria-label': 'Modo Palco e Timeline',
      'aria-pressed': 'false',
      title: 'Mostrar apenas prancheta e timeline (70% / 30%)',
      onClick: () => {
        if (activeTab === 'focus') {
          activeTab = lastNonFocusTab || 'params';
        } else {
          lastNonFocusTab = activeTab;
          activeTab = 'focus';
          if (!timelineOpen) {
            timelineOpen = true;
            try { window.localStorage?.setItem(TIMELINE_PREF_KEY, '1'); } catch { /* noop */ }
            syncTimelineCardState();
            refreshTimelineOnly();
          }
        }
        syncMobileTab();
        renderBottomNav();
      },
    },
    icon('panelBottom', 18)
  );

  const qualitySelect = el(
    'select',
    {
      className: 'anim-quality-select',
      'aria-label': 'Qualidade da prévia em tempo real',
      title: 'Qualidade de renderização do palco em tempo real',
      onChange: () => {
        const nextQ = normalizeRenderQualityLevel(qualitySelect.value);
        stageQualityLevel = nextQ;
        try {
          window.localStorage?.setItem(QUALITY_PREF_KEY, nextQ);
        } catch {
          // ignore storage errors
        }
        stage.setQualityLevel?.(nextQ);
        const meta = RENDER_QUALITY_LEVELS.find((q) => q.id === nextQ);
        onNotify?.(`Prévia do palco: ${meta?.label || nextQ}.`, 'info');
      },
    },
    RENDER_QUALITY_LEVELS.map((q) =>
      el('option', { value: q.id, selected: q.id === stageQualityLevel, title: q.description }, q.shortLabel)
    )
  );
  qualitySelect.value = stageQualityLevel;

  const reconnectWebGL2Dot = el('span', { className: 'anim-webgl2-dot', 'aria-hidden': 'true' });
  const reconnectWebGL2Label = el('span', { className: 'anim-webgl2-btn-label' }, 'WebGL2');
  const reconnectWebGL2Btn = el(
    'button',
    {
      type: 'button',
      className: 'anim-header-btn anim-webgl2-btn',
      title: 'Reconectar contexto GPU WebGL2',
      'aria-label': 'Reconectar WebGL2',
      onClick: () => handleReconnectWebGL2(),
    },
    [reconnectWebGL2Dot, icon('rotateCcw', 14), reconnectWebGL2Label]
  );

  const topbar = el('header', { className: 'anim-topbar' }, [
    el('div', { className: 'anim-topbar-left' }, [
      backBtn,
      el('span', { className: 'anim-brand-title' }, 'Animação'),
    ]),
    el('div', { className: 'anim-topbar-center' }, [artSelect]),
    el('div', { className: 'anim-topbar-right' }, [
      reconnectWebGL2Btn,
      qualitySelect,
      focusToggleBtn,
      undoBtn,
      redoBtn,
      el('span', { className: 'anim-topbar-divider', 'aria-hidden': 'true' }),
      saveBtn,
    ]),
  ]);

  // Stage & Timeline components
  function handleStageEditPathD(objId, nextD, committed) {
    stopPlayback();
    if (!objId) return;
    if (selectedObjectId !== objId) selectedObjectId = objId;
    focusedParamPath = 'pathD';
    if (!committed) beginGestureEdit();
    const anim = getAnim();
    const existingKf = getKeyframeAtTime(anim, objId, 'pathD', playheadMs, 40);
    setAnim(
      upsertKeyframe(anim, objId, 'pathD', playheadMs, String(nextD || '').trim(), existingKf?.easing || 'easeInOut', existingKf?.bezier || null),
      { recordHistory: false }
    );
    renderStageOnly();
    if (committed) {
      endGestureEdit();
      const savedKf = getKeyframeAtTime(getAnim(), objId, 'pathD', playheadMs, 40);
      if (savedKf) selectedKeyframe = { objId, propPath: 'pathD', kfId: savedKf.id, timeMs: savedKf.timeMs };
      refreshTimelineOnly();
      renderMetaAndObjects();
      refreshParamsOnly();
    }
  }

  function toggleVertexEditMode() {
    const selObj = getSelectedObject();
    if (!selObj || (selObj.kind !== 'path' && selObj.kind !== 'shape')) return;
    stopPlayback();
    vertexEditMode = !vertexEditMode;
    if (vertexEditMode) {
      focusedParamPath = 'pathD';
      activeCategoryId = 'shape';
    } else {
      activeVertexRef = null;
    }
    renderStageOnly();
    refreshParamsOnly();
  }

  function buildEffectiveTransform(obj) {
    const anim = getAnim();
    const tr = obj?.transform || {};
    return {
      ...tr,
      x: Number(getEffectivePropertyValue(obj, anim, 'transform.x', playheadMs) ?? tr.x ?? 0),
      y: Number(getEffectivePropertyValue(obj, anim, 'transform.y', playheadMs) ?? tr.y ?? 0),
      width: Number(getEffectivePropertyValue(obj, anim, 'transform.width', playheadMs) ?? tr.width ?? 0),
      height: Number(getEffectivePropertyValue(obj, anim, 'transform.height', playheadMs) ?? tr.height ?? 0),
      rotation: Number(getEffectivePropertyValue(obj, anim, 'transform.rotation', playheadMs) ?? tr.rotation ?? 0),
      scaleX: Number(getEffectivePropertyValue(obj, anim, 'transform.scaleX', playheadMs) ?? tr.scaleX ?? 1),
      scaleY: Number(getEffectivePropertyValue(obj, anim, 'transform.scaleY', playheadMs) ?? tr.scaleY ?? 1),
      skewX: Number(getEffectivePropertyValue(obj, anim, 'transform.skewX', playheadMs) ?? tr.skewX ?? 0),
      skewY: Number(getEffectivePropertyValue(obj, anim, 'transform.skewY', playheadMs) ?? tr.skewY ?? 0),
      pivotX: Number(getEffectivePropertyValue(obj, anim, 'transform.pivotX', playheadMs) ?? tr.pivotX ?? 0.5),
      pivotY: Number(getEffectivePropertyValue(obj, anim, 'transform.pivotY', playheadMs) ?? tr.pivotY ?? 0.5),
    };
  }

  function applyPivotUpdate(objId, nextPivotX, nextPivotY, { committed = true, baseTransform = null, compensate = keepVisualPivotPosition } = {}) {
    if (!objId) return;
    const obj = workingDoc.objects?.[objId];
    if (!obj?.transform) return;
    stopPlayback();
    if (selectedObjectId !== objId) selectedObjectId = objId;
    focusedParamPath = 'transform.pivotX';
    if (!committed) beginGestureEdit();

    const px = Math.max(-2, Math.min(3, Math.round(Number(nextPivotX) * 100) / 100));
    const py = Math.max(-2, Math.min(3, Math.round(Number(nextPivotY) * 100) / 100));
    const refTr = baseTransform || buildEffectiveTransform(obj);

    let nextAnim = getAnim();
    const kfPx = getKeyframeAtTime(nextAnim, objId, 'transform.pivotX', playheadMs, 40);
    const kfPy = getKeyframeAtTime(nextAnim, objId, 'transform.pivotY', playheadMs, 40);
    nextAnim = upsertKeyframe(nextAnim, objId, 'transform.pivotX', playheadMs, px, kfPx?.easing || 'easeInOut', kfPx?.bezier || null);
    nextAnim = upsertKeyframe(nextAnim, objId, 'transform.pivotY', playheadMs, py, kfPy?.easing || 'easeInOut', kfPy?.bezier || null);

    if (compensate && refTr) {
      const comp = computePivotShiftCompensation(refTr, px, py);
      if (Math.hypot(comp.dx, comp.dy) > 0.05) {
        const kfX = getKeyframeAtTime(nextAnim, objId, 'transform.x', playheadMs, 40);
        const kfY = getKeyframeAtTime(nextAnim, objId, 'transform.y', playheadMs, 40);
        nextAnim = upsertKeyframe(nextAnim, objId, 'transform.x', playheadMs, Math.round(comp.nextX * 10) / 10, kfX?.easing || 'easeInOut', kfX?.bezier || null);
        nextAnim = upsertKeyframe(nextAnim, objId, 'transform.y', playheadMs, Math.round(comp.nextY * 10) / 10, kfY?.easing || 'easeInOut', kfY?.bezier || null);
      }
    }

    setAnim(nextAnim, { recordHistory: false });
    renderStageOnly();
    if (committed) {
      endGestureEdit();
      const savedKf = getKeyframeAtTime(getAnim(), objId, 'transform.pivotX', playheadMs, 40);
      if (savedKf) selectedKeyframe = { objId, propPath: 'transform.pivotX', kfId: savedKf.id, timeMs: savedKf.timeMs };
      refreshTimelineOnly();
      renderMetaAndObjects();
      refreshParamsOnly();
    }
  }

  function handleStageEditPivot(objId, nextPivotX, nextPivotY, committed, startTransform) {
    applyPivotUpdate(objId, nextPivotX, nextPivotY, {
      committed,
      baseTransform: startTransform,
      compensate: keepVisualPivotPosition,
    });
  }

  const stage = createAnimationStage({
    lgRenderMode,
    qualityLevel: stageQualityLevel,
    onBackendChange: () => {
      syncWebGL2BtnState();
      if (activeTab === 'export') renderExportPanel();
    },
    onSelectObject: (oid) => {
      if (selectedObjectId !== oid) {
        activeVertexRef = null;
        const nextObj = workingDoc.objects?.[oid];
        if (!nextObj || (nextObj.kind !== 'path' && nextObj.kind !== 'shape')) {
          vertexEditMode = false;
        }
      }
      selectedObjectId = oid;
      refreshAll();
    },
    onEditPathD: handleStageEditPathD,
    onEditPivot: handleStageEditPivot,
    onToggleVertexMode: toggleVertexEditMode,
    onSelectVertex: (ref) => {
      activeVertexRef = ref || null;
      renderStageOnly();
    },
  });

  function syncWebGL2BtnState() {
    const status = stage.getWebGL2Status?.() || { backend: 'idle', webgl2Active: false, contextLost: false };
    const isWarn = Boolean(status.contextLost) || (status.backend !== 'webgl2' && status.backend !== 'idle');
    const isOk = Boolean(status.webgl2Active);
    reconnectWebGL2Btn.classList.toggle('is-warn', isWarn);
    reconnectWebGL2Btn.classList.toggle('is-ok', isOk);
    reconnectWebGL2Btn.title = status.contextLost
      ? 'Contexto WebGL2 perdido — toque para reconectar'
      : isOk
      ? 'WebGL2 ativo — toque para reconectar GPU'
      : `Usando ${String(status.backend || 'SVG').toUpperCase()} — toque para reconectar WebGL2`;
  }

  function handleReconnectWebGL2() {
    reconnectWebGL2Btn.classList.add('is-spinning');
    reconnectWebGL2Btn.disabled = true;
    const res = stage.reconnectWebGL2?.();
    syncWebGL2BtnState();
    if (activeTab === 'export') renderExportPanel();
    window.setTimeout(() => {
      reconnectWebGL2Btn.classList.remove('is-spinning');
      reconnectWebGL2Btn.disabled = false;
    }, 380);
    if (res?.ok) {
      onNotify?.(res.message || 'WebGL2 reconectado com sucesso.', 'success');
    } else {
      onNotify?.(res?.message || 'WebGL2 indisponível no momento.', 'warning');
    }
  }

  syncWebGL2BtnState();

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
    onToggleWorkArea: () => {
      const a = getAnim();
      const nextEnabled = !a.workAreaEnabled;
      const startMs = nextEnabled && a.workAreaEndMs <= a.workAreaStartMs ? 0 : a.workAreaStartMs;
      const endMs = nextEnabled && a.workAreaEndMs <= startMs ? a.durationMs : a.workAreaEndMs;
      setAnim({ ...a, workAreaEnabled: nextEnabled, workAreaStartMs: startMs, workAreaEndMs: endMs });
      if (nextEnabled) {
        playheadMs = Math.max(startMs, Math.min(endMs, playheadMs));
        renderStageOnly();
      }
      refreshTimelineOnly();
    },
    onChangeWorkArea: (startMs, endMs, committed) => {
      if (!committed) beginGestureEdit();
      const a = getAnim();
      setAnim({ ...a, workAreaEnabled: true, workAreaStartMs: startMs, workAreaEndMs: endMs }, { recordHistory: false });
      if (committed) {
        endGestureEdit();
        refreshTimelineOnly();
      }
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
      selectedKeyframe = sel || null;
      if (sel?.objId) selectedObjectId = sel.objId;
      if (sel?.propPath) focusedParamPath = sel.propPath;
      if (typeof sel?.timeMs === 'number') {
        playheadMs = Math.max(0, Math.min(getAnim().durationMs, sel.timeMs));
      }
      renderStageOnly();
      refreshTimelineOnly();
      refreshParamsOnly();
    },
    onBeginEdit: () => {
      beginGestureEdit();
    },
    onMoveKeyframe: (objId, propPath, kfId, newMs, committed) => {
      if (!committed) beginGestureEdit();
      setAnim(moveKeyframe(getAnim(), objId, propPath, kfId, newMs), { recordHistory: false });
      playheadMs = newMs;
      selectedKeyframe = { objId, propPath, kfId, timeMs: newMs };
      renderStageOnly();
      if (committed) {
        endGestureEdit();
        refreshAll();
      }
    },
    onMoveKeyframeGroup: (objId, entries, newMs, committed) => {
      if (!committed) beginGestureEdit();
      setAnim(moveKeyframeGroup(getAnim(), objId, entries, newMs), { recordHistory: false });
      playheadMs = newMs;
      selectedKeyframe = { objId, propPath: null, entries, timeMs: newMs };
      renderStageOnly();
      if (committed) {
        endGestureEdit();
        refreshAll();
      }
    },
    onAddKeyframe: () => {
      addKeyframeAtPlayhead();
    },
    onDeleteSelectedKeyframe: () => {
      deleteSelectedKeyframeAction();
    },
    onDeleteKeyframe: (objId, propPath, kfId) => {
      setAnim(deleteKeyframe(getAnim(), objId, propPath, kfId));
      if (selectedKeyframe?.kfId === kfId) selectedKeyframe = null;
      refreshAll();
    },
    onDuplicateKeyframes: () => {
      const target = resolveBatchTarget();
      if (!target) return;
      stopPlayback();
      const res = duplicateKeyframes(getAnim(), target.objId, target);
      if (res.count === 0) return;
      setAnim(res.anim);
      if (res.createdEntries.length > 0) {
        const first = res.createdEntries[0];
        selectedKeyframe = res.createdEntries.length === 1
          ? { objId: target.objId, propPath: first.propPath, kfId: first.kfId, timeMs: first.timeMs }
          : { objId: target.objId, propPath: null, entries: res.createdEntries.map((e) => ({ propPath: e.propPath, kfId: e.kfId })), timeMs: first.timeMs };
        playheadMs = first.timeMs;
      }
      refreshAll();
      onNotify?.(`${res.count} ${res.count === 1 ? 'keyframe duplicado' : 'keyframes duplicados'}.`, 'success');
    },
    onReverseKeyframes: () => {
      const target = resolveBatchTarget();
      if (!target) return;
      stopPlayback();
      const res = reverseKeyframes(getAnim(), target.objId, target);
      if (!res.reversed) {
        onNotify?.('São necessários ao menos 2 keyframes em tempos diferentes para inverter.', 'info');
        return;
      }
      setAnim(res.anim);
      refreshAll();
      onNotify?.(`Ordem temporal invertida (${res.count} keyframes).`, 'success');
    },
    onScaleKeyframes: (factor) => {
      const target = resolveBatchTarget();
      if (!target) return;
      stopPlayback();
      const res = scaleKeyframeTimes(getAnim(), target.objId, factor, target);
      if (!res.scaled) return;
      setAnim(res.anim);
      refreshAll();
      onNotify?.(`Tempo dos keyframes escalado em ${factor}× (${res.count} kf).`, 'success');
    },
    onUpdateKeyframeEasing: (easingId, bezier, committed) => {
      const kfMeta = resolveActiveKeyframeForBezier();
      if (!kfMeta) return;
      if (!committed) beginGestureEdit();
      setAnim(
        updateKeyframeEasing(getAnim(), kfMeta.objId, kfMeta.propPath, kfMeta.kfId, easingId, bezier),
        { recordHistory: false }
      );
      renderStageOnly();
      if (committed) {
        endGestureEdit();
        refreshTimelineOnly();
        refreshParamsOnly();
      }
    },
    onToggleExpanded: toggleTimelineOpen,
  });

  function resolveBatchTarget() {
    const selObj = getSelectedObject();
    const anim = getAnim();
    const validSel = resolveValidSelectedKeyframe();
    if (validSel && !validSel.propPath && Array.isArray(validSel.entries) && validSel.entries.length > 0) {
      return { objId: validSel.objId, propPath: null, entries: validSel.entries };
    }
    if (selObj && focusedParamPath && anim.tracks?.[selObj.id]?.[focusedParamPath]?.keyframes?.length > 0) {
      return { objId: selObj.id, propPath: focusedParamPath };
    }
    if (selObj && anim.tracks?.[selObj.id] && Object.keys(anim.tracks[selObj.id]).length > 0) {
      return { objId: selObj.id, propPath: null };
    }
    return null;
  }

  function resolveActiveKeyframeForBezier() {
    const anim = getAnim();
    const selObj = getSelectedObject();
    const validSel = resolveValidSelectedKeyframe();
    if (validSel?.propPath && validSel?.kfId) {
      const kf = anim.tracks?.[validSel.objId]?.[validSel.propPath]?.keyframes?.find((k) => k.id === validSel.kfId);
      const targetObj = workingDoc.objects?.[validSel.objId];
      if (kf) {
        return {
          objId: validSel.objId,
          propPath: validSel.propPath,
          kfId: kf.id,
          easing: kf.easing || 'easeInOut',
          bezier: kf.bezier || null,
          label: findParamLabel(targetObj, validSel.propPath),
        };
      }
    }
    if (selObj && focusedParamPath) {
      const kf = getKeyframeAtTime(anim, selObj.id, focusedParamPath, playheadMs, 60)
        || anim.tracks?.[selObj.id]?.[focusedParamPath]?.keyframes?.[0];
      if (kf) {
        return {
          objId: selObj.id,
          propPath: focusedParamPath,
          kfId: kf.id,
          easing: kf.easing || 'easeInOut',
          bezier: kf.bezier || null,
          label: findParamLabel(selObj, focusedParamPath),
        };
      }
    }
    return null;
  }

  function resolveValidSelectedKeyframe() {
    const anim = getAnim();
    if (selectedKeyframe) {
      const objTracks = anim.tracks?.[selectedKeyframe.objId];
      if (objTracks) {
        if (selectedKeyframe.propPath) {
          const kf = objTracks[selectedKeyframe.propPath]?.keyframes?.find((k) => k.id === selectedKeyframe.kfId);
          if (kf) return { objId: selectedKeyframe.objId, propPath: selectedKeyframe.propPath, kfId: kf.id, timeMs: kf.timeMs };
        } else if (Array.isArray(selectedKeyframe.entries)) {
          const alive = selectedKeyframe.entries.filter((e) =>
            Boolean(objTracks[e.propPath]?.keyframes?.some((k) => k.id === e.kfId))
          );
          if (alive.length > 0) return { objId: selectedKeyframe.objId, propPath: null, entries: alive, timeMs: selectedKeyframe.timeMs };
        }
      }
    }
    const selObj = getSelectedObject();
    if (selObj && focusedParamPath) {
      const kfAtNow = getKeyframeAtTime(anim, selObj.id, focusedParamPath, playheadMs, 40);
      if (kfAtNow) return { objId: selObj.id, propPath: focusedParamPath, kfId: kfAtNow.id, timeMs: kfAtNow.timeMs };
    }
    return null;
  }

  function addKeyframeAtPlayhead() {
    const selObj = getSelectedObject();
    if (!selObj) return;
    stopPlayback();
    const anim = getAnim();
    let desc = findParamDescriptor(selObj, focusedParamPath);
    if (!desc) {
      const groups = getObjectParameterGroups(selObj);
      desc = groups[0]?.params?.[0] || null;
      if (desc) focusedParamPath = desc.path;
    }
    if (!desc) return;
    const effVal = getEffectivePropertyValue(selObj, anim, desc.path, playheadMs);
    const coerced = coerceParamValue(desc, effVal);
    const existing = getKeyframeAtTime(anim, selObj.id, desc.path, playheadMs, 20);
    const nextAnim = upsertKeyframe(
      anim,
      selObj.id,
      desc.path,
      playheadMs,
      coerced,
      existing?.easing || 'easeInOut',
      existing?.bezier || null
    );
    setAnim(nextAnim);
    const savedKf = getKeyframeAtTime(getAnim(), selObj.id, desc.path, playheadMs, 25);
    selectedKeyframe = savedKf ? { objId: selObj.id, propPath: desc.path, kfId: savedKf.id, timeMs: savedKf.timeMs } : null;
    refreshAll();
    onNotify?.(`Keyframe adicionado em ${desc.label} (${(playheadMs / 1000).toFixed(2)}s).`, 'success');
  }

  function deleteSelectedKeyframeAction() {
    const target = resolveValidSelectedKeyframe();
    if (!target) return;
    stopPlayback();
    if (target.propPath) {
      setAnim(deleteKeyframe(getAnim(), target.objId, target.propPath, target.kfId));
    } else {
      setAnim(deleteKeyframeGroup(getAnim(), target.objId, target.entries));
    }
    selectedKeyframe = null;
    refreshAll();
    onNotify?.('Keyframe removido.', 'info');
  }

  // Separate clipboard slots so Text animations never mix with non-text object animations
  const animClipboard = {
    text: null,
    object: null,
  };

  function getPasteDisabledMessage(obj) {
    const isText = isTextAnimationObject(obj);
    if (isText) {
      return animClipboard.object
        ? 'Nenhuma animação de Texto copiada (a cópia atual é de Objeto comum).'
        : 'Copie a animação de um objeto de Texto primeiro.';
    }
    return animClipboard.text
      ? 'Nenhuma animação de Objeto copiada (a cópia atual é de Texto).'
      : 'Copie a animação de um objeto (não-texto) primeiro.';
  }

  function copyAnimationForObject(obj) {
    if (!obj) return false;
    const clip = copyObjectAnimation(getAnim(), obj);
    if (!clip) {
      onNotify?.('Este objeto ainda não possui animações para copiar.', 'info');
      return false;
    }
    animClipboard[clip.slot] = clip;
    renderMetaAndObjects();
    refreshParamsOnly();
    const kindTag = clip.isText
      ? 'Texto'
      : `Objeto (${OBJECT_KIND_LABELS[clip.sourceKind] || clip.sourceKind})`;
    onNotify?.(
      `Animação de ${kindTag} copiada de "${clip.sourceName}" (${clip.trackCount} ${clip.trackCount === 1 ? 'trilha' : 'trilhas'} · ${clip.keyframeCount} kf).`,
      'success'
    );
    return true;
  }

  function pasteAnimationToObject(obj) {
    if (!obj) return false;
    const slot = getAnimationClipboardSlot(obj);
    const clip = animClipboard[slot];
    if (!clip) {
      onNotify?.(getPasteDisabledMessage(obj), 'warning');
      return false;
    }
    stopPlayback();
    const res = pasteObjectAnimation(getAnim(), obj, clip, {
      replace: true,
      relativePosition: true,
    });
    if (!res.ok) {
      onNotify?.(res.error || 'Não foi possível colar a animação neste objeto.', 'warning');
      return false;
    }
    selectedObjectId = obj.id;
    selectedKeyframe = null;
    setAnim(res.anim);
    refreshAll();
    const skippedNote = res.skippedTracks.length > 0
      ? ` · ${res.skippedTracks.length} incompat.`
      : '';
    const slotLabel = slot === 'text' ? 'Texto' : 'Objeto';
    onNotify?.(
      `Animação de ${slotLabel} colada em "${obj.name || slotLabel}" (${res.appliedTracks} ${res.appliedTracks === 1 ? 'trilha' : 'trilhas'} · ${res.keyframeCount} kf${skippedNote}).`,
      'success'
    );
    return true;
  }

  // Panels
  const metaLine = el('div', { className: 'anim-meta-line' });
  const clipBarEl = el('div', { className: 'anim-clip-bar' });
  const objectsListEl = el('div', { className: 'anim-objects-list' });
  const presetsListEl = el('div', { className: 'anim-presets-list' });
  const paramsPanelEl = el('div', { className: 'anim-params-panel' });
  const exportPanelEl = el('div', { className: 'anim-export-panel' });

  function renderClipboardBar() {
    clipBarEl.innerHTML = '';
    const slots = [
      { key: 'text', label: 'Texto', ic: 'text', cls: 'is-text' },
      { key: 'object', label: 'Objeto', ic: 'diamondFilled', cls: 'is-object' },
    ];
    let hasAny = false;
    slots.forEach(({ key, label, ic, cls }) => {
      const clip = animClipboard[key];
      if (!clip) return;
      hasAny = true;
      clipBarEl.appendChild(
        el('div', { className: `anim-clip-pill ${cls}` }, [
          icon(ic, 12),
          el(
            'span',
            { className: 'anim-clip-pill-text', title: `${label}: ${clip.sourceName} (${clip.trackCount} trilhas · ${clip.keyframeCount} kf)` },
            `${label}: ${clip.sourceName} (${clip.keyframeCount} kf)`
          ),
          el(
            'button',
            {
              type: 'button',
              className: 'anim-clip-clear-btn',
              title: `Limpar cópia de ${label}`,
              'aria-label': `Limpar cópia de ${label}`,
              onClick: () => {
                animClipboard[key] = null;
                renderMetaAndObjects();
                refreshParamsOnly();
              },
            },
            icon('close', 11)
          ),
        ])
      );
    });
    clipBarEl.style.display = hasAny ? 'flex' : 'none';
  }

  const leftLayersSection = el('section', { className: 'anim-left-section anim-left-layers' }, [
    el('div', { className: 'anim-section-head' }, [
      el('h2', { className: 'anim-section-title' }, 'Camadas e Objetos'),
      el('div', { className: 'anim-section-head-right' }, [
        metaLine,
        el(
          'button',
          {
            type: 'button',
            className: 'anim-icon-btn-sm anim-section-import-btn',
            title: 'Importar ou exportar JSON de animação',
            'aria-label': 'Importar JSON de animação',
            onClick: () => {
              exportFormat = 'json';
              activeTab = 'export';
              syncMobileTab();
              renderBottomNav();
            },
          },
          icon('upload', 15)
        ),
      ]),
    ]),
    clipBarEl,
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

  // Resizable splitter bar used in 'focus' tab (70% stage / 30% timeline by default)
  const focusRatioBtn = el(
    'button',
    {
      type: 'button',
      className: 'anim-focus-ratio-btn',
      title: 'Toque para restaurar 70% / 30%',
      'aria-label': 'Proporção prancheta e timeline',
      onPointerDown: (e) => e.stopPropagation(),
      onClick: () => applyFocusSplit(DEFAULT_FOCUS_TL_PCT, true),
    },
    `${100 - focusTimelinePct}% / ${focusTimelinePct}%`
  );

  const focusDecBtn = el(
    'button',
    {
      type: 'button',
      className: 'anim-focus-step-btn',
      title: 'Diminuir altura da timeline',
      'aria-label': 'Diminuir altura da timeline',
      onPointerDown: (e) => e.stopPropagation(),
      onClick: () => applyFocusSplit(focusTimelinePct - 5, true),
    },
    icon('minus', 14)
  );

  const focusIncBtn = el(
    'button',
    {
      type: 'button',
      className: 'anim-focus-step-btn',
      title: 'Aumentar altura da timeline',
      'aria-label': 'Aumentar altura da timeline',
      onPointerDown: (e) => e.stopPropagation(),
      onClick: () => applyFocusSplit(focusTimelinePct + 5, true),
    },
    icon('plus', 14)
  );

  const focusResizer = el(
    'div',
    {
      className: 'anim-focus-resizer',
      role: 'separator',
      'aria-orientation': 'horizontal',
      'aria-label': 'Ajustar altura da timeline',
      'aria-valuemin': String(MIN_FOCUS_TL_PCT),
      'aria-valuemax': String(MAX_FOCUS_TL_PCT),
      'aria-valuenow': String(focusTimelinePct),
      tabindex: '0',
      title: 'Arraste para redimensionar prancheta e timeline',
    },
    [
      focusDecBtn,
      el('div', { className: 'anim-focus-resizer-grip', 'aria-hidden': 'true' }),
      focusRatioBtn,
      focusIncBtn,
    ]
  );

  const timelineCard = el('div', { className: 'anim-timeline-card' }, [timeline.el]);
  const stageCard = el('div', { className: 'anim-stage-card' }, [stage.el]);
  const centerCol = el('main', { className: 'anim-col anim-col-center' }, [
    stageCard,
    focusResizer,
    timelineCard,
  ]);

  function applyFocusSplit(nextPct, persist = false) {
    focusTimelinePct = clampFocusTimelinePct(nextPct);
    const stagePct = 100 - focusTimelinePct;
    centerCol.style.setProperty('--anim-focus-stage-pct', String(stagePct));
    centerCol.style.setProperty('--anim-focus-tl-pct', String(focusTimelinePct));
    focusResizer.setAttribute('aria-valuenow', String(focusTimelinePct));
    focusRatioBtn.textContent = `${stagePct}% / ${focusTimelinePct}%`;
    focusRatioBtn.title =
      focusTimelinePct === DEFAULT_FOCUS_TL_PCT
        ? 'Proporção padrão: 70% prancheta / 30% timeline'
        : 'Toque para restaurar 70% / 30%';
    focusDecBtn.disabled = focusTimelinePct <= MIN_FOCUS_TL_PCT;
    focusIncBtn.disabled = focusTimelinePct >= MAX_FOCUS_TL_PCT;
    if (persist) {
      try {
        window.localStorage?.setItem(FOCUS_TL_PCT_PREF_KEY, String(focusTimelinePct));
      } catch {
        // ignore storage errors
      }
    }
  }

  let activeResizePointerId = null;
  focusResizer.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button')) return;
    if (e.button !== undefined && e.button !== 0) return;
    e.preventDefault();
    activeResizePointerId = e.pointerId;
    centerCol.classList.add('is-resizing');
    try { focusResizer.setPointerCapture?.(e.pointerId); } catch { /* noop */ }
  });
  focusResizer.addEventListener('pointermove', (e) => {
    if (activeResizePointerId === null || e.pointerId !== activeResizePointerId) return;
    e.preventDefault();
    const rect = centerCol.getBoundingClientRect();
    const resizerH = focusResizer.offsetHeight || 30;
    const availH = rect.height - resizerH;
    if (availH <= 0) return;
    const pointerFromBottom = rect.bottom - e.clientY - resizerH / 2;
    const pct = (pointerFromBottom / availH) * 100;
    applyFocusSplit(pct, false);
  });
  const endFocusResize = (e) => {
    if (activeResizePointerId === null || (e && e.pointerId !== activeResizePointerId)) return;
    try { focusResizer.releasePointerCapture?.(activeResizePointerId); } catch { /* noop */ }
    activeResizePointerId = null;
    centerCol.classList.remove('is-resizing');
    applyFocusSplit(focusTimelinePct, true);
  };
  focusResizer.addEventListener('pointerup', endFocusResize);
  focusResizer.addEventListener('pointercancel', endFocusResize);
  focusResizer.addEventListener('dblclick', (e) => {
    if (e.target.closest('button')) return;
    applyFocusSplit(DEFAULT_FOCUS_TL_PCT, true);
  });
  focusResizer.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      applyFocusSplit(focusTimelinePct + 3, true);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      applyFocusSplit(focusTimelinePct - 3, true);
    } else if (e.key === 'Home') {
      e.preventDefault();
      applyFocusSplit(MIN_FOCUS_TL_PCT, true);
    } else if (e.key === 'End') {
      e.preventDefault();
      applyFocusSplit(MAX_FOCUS_TL_PCT, true);
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      applyFocusSplit(DEFAULT_FOCUS_TL_PCT, true);
    }
  });

  const rightCol = el('aside', { className: 'anim-col anim-col-right' }, [
    paramsPanelEl,
  ]);

  const mobileSubHost = el('div', { className: 'anim-mobile-subhost' });
  const workspace = el('div', { className: 'anim-workspace' }, [centerCol, leftCol, rightCol, mobileSubHost]);

  function syncTimelineCardState() {
    timelineCard.classList.toggle('is-collapsed', !timelineOpen);
    centerCol.classList.toggle('is-tl-collapsed', !timelineOpen);
  }

  // Mobile bottom navigation dock (Stage + Timeline ALWAYS stay visible above!)
  const navTabs = [
    { id: 'layers', label: 'Camadas', ic: 'layers' },
    { id: 'params', label: 'Ajustes', ic: 'sliders' },
    { id: 'presets', label: 'Presets', ic: 'sparkles' },
    { id: 'focus', label: 'Palco', ic: 'panelBottom' },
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
              if (tb.id !== 'focus') lastNonFocusTab = tb.id;
              activeTab = tb.id;
              if (tb.id === 'focus' && !timelineOpen) {
                timelineOpen = true;
                try { window.localStorage?.setItem(TIMELINE_PREF_KEY, '1'); } catch { /* noop */ }
                syncTimelineCardState();
                refreshTimelineOnly();
              }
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
    const isFocus = activeTab === 'focus';
    focusToggleBtn.classList.toggle('is-active', isFocus);
    focusToggleBtn.setAttribute('aria-pressed', String(isFocus));
    focusToggleBtn.title = isFocus
      ? 'Voltar ao modo completo do animador'
      : 'Mostrar apenas prancheta e timeline (70% / 30%)';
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
      vertexEditMode: Boolean(vertexEditMode && !isPlaying),
      activeVertexRef,
    });
  }

  function renderMetaAndObjects() {
    const art = getArtboard();
    const objs = getObjectsForActiveArtboard();
    const anim = getAnim();
    const stats = getAnimationStats(anim);

    metaLine.textContent = `${objs.length} obj · ${stats.keyframeCount} kf · ${(anim.durationMs / 1000).toFixed(1)}s`;
    artSelect.value = art.id;
    renderClipboardBar();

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
      const isText = isTextAnimationObject(obj);
      const slot = getAnimationClipboardSlot(obj);
      const compatClip = animClipboard[slot];
      const slotCls = isText ? 'is-text-clip' : 'is-obj-clip';
      const canUp = Boolean(resolveReorderTarget(workingDoc, obj, 'up'));
      const canDown = Boolean(resolveReorderTarget(workingDoc, obj, 'down'));
      const isNested = Boolean(obj.parentId);

      const copyAnimBtn = el(
        'button',
        {
          type: 'button',
          className: `anim-obj-move-btn anim-obj-clip-btn ${slotCls}`,
          title: kCount > 0
            ? `Copiar todas as animações de ${isText ? 'Texto' : 'Objeto'} (${kCount} kf)`
            : 'Este objeto não tem animações para copiar',
          'aria-label': `Copiar animação de ${obj.name || 'objeto'}`,
          disabled: kCount === 0,
          onClick: (e) => {
            e.stopPropagation();
            copyAnimationForObject(obj);
          },
        },
        icon('copy', 13)
      );

      const pasteAnimBtn = el(
        'button',
        {
          type: 'button',
          className: `anim-obj-move-btn anim-obj-clip-btn ${slotCls}${compatClip ? ' is-paste-ready' : ''}`,
          title: compatClip
            ? `Colar animação de ${isText ? 'Texto' : 'Objeto'} ("${compatClip.sourceName}" · ${compatClip.keyframeCount} kf)`
            : getPasteDisabledMessage(obj),
          'aria-label': `Colar animação em ${obj.name || 'objeto'}`,
          disabled: !compatClip,
          onClick: (e) => {
            e.stopPropagation();
            pasteAnimationToObject(obj);
          },
        },
        icon('clipboard', 13)
      );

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
          className: `anim-obj-item${isSel ? ' is-selected' : ''}${isNested ? ' is-nested' : ''}${isText ? ' is-text-obj' : ''}`,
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
          el('div', { className: 'anim-obj-actions' }, [copyAnimBtn, pasteAnimBtn, moveUpBtn, moveDownBtn]),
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
    const visiblePresets = ANIMATION_PRESETS.filter((pr) => {
      if (!pr.onlyFor) return true;
      if (pr.onlyFor === 'objectsOnPath') return Boolean(selObj.objectsOnPathMeta?.live);
      if (pr.onlyFor === 'text') return selObj.kind === 'text';
      return true;
    });
    visiblePresets.forEach((pr) => {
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
    const effFillType = getEffectivePropertyValue(selObj, anim, 'fill.type', playheadMs);
    const groupProbe = effFillType && effFillType !== selObj.fill?.type
      ? { ...selObj, fill: { ...(selObj.fill || {}), type: effFillType } }
      : selObj;
    const groups = getObjectParameterGroups(groupProbe);
    if (!groups.some((g) => g.id === activeCategoryId)) {
      activeCategoryId = groups[0]?.id || 'transform';
    }

    // Object quick header + copy/paste animation & export shortcuts
    const selIsText = isTextAnimationObject(selObj);
    const selSlot = getAnimationClipboardSlot(selObj);
    const selCompatClip = animClipboard[selSlot];
    const selKfCount = Object.values(anim.tracks?.[selObj.id] || {}).reduce(
      (sum, tr) => sum + (tr?.keyframes?.length || 0),
      0
    );
    const selSlotCls = selIsText ? 'is-text-clip' : 'is-obj-clip';

    const head = el('div', { className: 'anim-params-head' }, [
      el('div', { className: 'anim-params-title-wrap' }, [
        el('h2', { className: 'anim-section-title' }, selObj.name || 'Objeto'),
        el('span', { className: 'anim-meta-line' }, `${OBJECT_KIND_LABELS[selObj.kind] || selObj.kind} · ${(playheadMs / 1000).toFixed(2)}s`),
      ]),
      el('div', { className: 'anim-params-head-actions' }, [
        el(
          'button',
          {
            type: 'button',
            className: `anim-icon-btn anim-obj-clip-btn ${selSlotCls}`,
            title: selKfCount > 0
              ? `Copiar todas as animações de ${selIsText ? 'Texto' : 'Objeto'} (Ctrl+Shift+C)`
              : 'Este objeto não possui animações para copiar',
            'aria-label': `Copiar animação de ${selObj.name || 'objeto'}`,
            disabled: selKfCount === 0,
            onClick: () => copyAnimationForObject(selObj),
          },
          icon('copy', 15)
        ),
        el(
          'button',
          {
            type: 'button',
            className: `anim-icon-btn anim-obj-clip-btn ${selSlotCls}${selCompatClip ? ' is-paste-ready' : ''}`,
            title: selCompatClip
              ? `Colar animação de ${selIsText ? 'Texto' : 'Objeto'} ("${selCompatClip.sourceName}" · ${selCompatClip.keyframeCount} kf) (Ctrl+Shift+V)`
              : getPasteDisabledMessage(selObj),
            'aria-label': `Colar animação em ${selObj.name || 'objeto'}`,
            disabled: !selCompatClip,
            onClick: () => pasteAnimationToObject(selObj),
          },
          icon('clipboard', 15)
        ),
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
      ]),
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
      const effStrokeWidth = Number(getEffectivePropertyValue(groupProbe, curAnim, 'stroke.width', playheadMs)) || 4;

      if (!q && activeCategoryId === 'transform' && selObj.transform) {
        const effTr = buildEffectiveTransform(selObj);
        const curPx = Number.isFinite(effTr.pivotX) ? effTr.pivotX : 0.5;
        const curPy = Number.isFinite(effTr.pivotY) ? effTr.pivotY : 0.5;
        const absX = Math.round(effTr.width * curPx);
        const absY = Math.round(effTr.height * curPy);
        const isOutside = curPx < 0 || curPx > 1 || curPy < 0 || curPy > 1;
        const isCentered = Math.abs(curPx - 0.5) < 0.005 && Math.abs(curPy - 0.5) < 0.005;

        const gridEl = el('div', { className: 'anim-pivot-grid', role: 'group', 'aria-label': 'Âncoras rápidas de pivô' });
        const anchorLabels = [
          [0, 0, 'Superior esquerdo'],
          [0.5, 0, 'Superior central'],
          [1, 0, 'Superior direito'],
          [0, 0.5, 'Meio esquerdo'],
          [0.5, 0.5, 'Centro'],
          [1, 0.5, 'Meio direito'],
          [0, 1, 'Inferior esquerdo'],
          [0.5, 1, 'Inferior central'],
          [1, 1, 'Inferior direito'],
        ];
        anchorLabels.forEach(([ax, ay, lbl]) => {
          const isMatch = Math.abs(curPx - ax) < 0.01 && Math.abs(curPy - ay) < 0.01;
          gridEl.appendChild(
            el(
              'button',
              {
                type: 'button',
                className: `anim-pivot-cell${isMatch ? ' is-active' : ''}`,
                title: `${lbl} (${ax * 100}%, ${ay * 100}%)`,
                'aria-label': lbl,
                'aria-pressed': String(isMatch),
                onClick: () => applyPivotUpdate(selObj.id, ax, ay, { committed: true }),
              },
              el('span', { className: 'anim-pivot-dot' })
            )
          );
        });

        const pivotWidget = el('div', { className: 'anim-pivot-widget' }, [
          el('div', { className: 'anim-pivot-head' }, [
            el('span', { className: 'anim-pivot-title' }, 'Ponto de Pivô'),
            isOutside ? el('span', { className: 'anim-pivot-outside-tag' }, 'Fora do objeto') : null,
          ]),
          el('div', { className: 'anim-pivot-body' }, [
            gridEl,
            el('div', { className: 'anim-pivot-info' }, [
              el('div', { className: 'anim-pivot-readout' }, [
                el('span', {}, `X: ${Math.round(curPx * 100)}% (${absX}px)`),
                el('span', {}, `Y: ${Math.round(curPy * 100)}% (${absY}px)`),
              ]),
              el('div', { className: 'anim-pivot-actions' }, [
                el(
                  'button',
                  {
                    type: 'button',
                    className: 'anim-pivot-btn',
                    disabled: isCentered,
                    onClick: () => applyPivotUpdate(selObj.id, 0.5, 0.5, { committed: true }),
                  },
                  'Centralizar'
                ),
                el(
                  'button',
                  {
                    type: 'button',
                    className: `anim-pivot-btn anim-pivot-lock${keepVisualPivotPosition ? ' is-active' : ''}`,
                    'aria-pressed': String(keepVisualPivotPosition),
                    title: 'Mantém o objeto no mesmo lugar ao mover o pivô quando rotacionado ou escalado',
                    onClick: () => {
                      keepVisualPivotPosition = !keepVisualPivotPosition;
                      refreshParamsOnly();
                    },
                  },
                  'Fixar posição'
                ),
              ]),
              el('span', { className: 'anim-pivot-hint' }, 'Arraste a mira no palco (Shift = livre).'),
            ]),
          ]),
        ]);

        rowsHost.appendChild(pivotWidget);
      }

      targetParams.forEach((desc) => {
        const baseVal = getValueAtPath(groupProbe, desc.path, desc.defaultVal);
        const effVal = getEffectivePropertyValue(groupProbe, curAnim, desc.path, playheadMs);
        const track = curAnim.tracks?.[selObj.id]?.[desc.path];
        const kfAtNow = getKeyframeAtTime(curAnim, selObj.id, desc.path, playheadMs, 40);

        rowsHost.appendChild(
          buildParamControlRow({
            desc,
            value: effVal,
            baseValue: baseVal,
            strokeWidth: effStrokeWidth,
            hasTrack: Boolean(track?.keyframes?.length),
            keyframeAtPlayhead: Boolean(kfAtNow),
            isFocused: focusedParamPath === desc.path,
            vertexEditMode: Boolean(vertexEditMode && !isPlaying),
            activeVertexRef,
            onToggleVertexMode: toggleVertexEditMode,
            onSelectVertex: (ref) => {
              activeVertexRef = ref || null;
              renderStageOnly();
            },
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
                if (d.path === 'widthProfile' && Array.isArray(coerced) && coerced.length >= 2) {
                  const sw = Number(getEffectivePropertyValue(selObj, getAnim(), 'stroke.width', playheadMs)) || 0;
                  if (sw <= 0) {
                    onNotify?.('Aumente a Espessura do traço para visualizar o perfil variável.', 'info');
                  }
                }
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
      ['video', 'Vídeo'],
      ['css', 'CSS @keyframes'],
      ['json', 'JSON'],
      ['smil', 'SVG SMIL'],
    ].map(([id, label]) =>
      el(
        'button',
        {
          type: 'button',
          className: `anim-cat-tab${exportFormat === id ? ' is-active' : ''}`,
          disabled: videoState.busy && id !== 'video',
          onClick: () => {
            exportFormat = id;
            renderExportPanel();
          },
        },
        label
      )
    ));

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
              if (activeVideoAbort) {
                activeVideoAbort.abort();
                activeVideoAbort = null;
              }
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

    if (exportFormat === 'video') {
      const supported = isVideoExportSupported();
      const formats = getSupportedVideoFormats();
      if (!videoState.formatId || !formats.some((f) => f.id === videoState.formatId)) {
        videoState.formatId = formats[0]?.id || null;
      }
      const chosenFormat = formats.find((f) => f.id === videoState.formatId) || formats[0];
      const targetFps = [24, 30, 60].includes(videoState.fps) ? videoState.fps : (anim.fps || 30);
      videoState.fps = targetFps;
      const dims = computeExportDimensions(art, videoState.resolution);
      const resBadge = getResolutionBadge(dims.width, dims.height);
      const resOpt = getResolutionOptionById(videoState.resolution);
      videoState.bitrateMbps = clampBitrateMbps(videoState.bitrateMbps);
      const estMbps = videoState.bitrateMbps.toFixed(1);
      const totalPasses = anim.pingPong ? videoState.cycles * 2 : videoState.cycles;
      const durPreviewSecNum = (anim.durationMs * totalPasses) / 1000;
      const durPreviewSec = durPreviewSecNum.toFixed(1);
      const estBytes = (videoState.bitrateMbps * 1_000_000 * durPreviewSecNum) / 8;
      const baseSlug = (art.name || 'animacao').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'animacao';

      if (!supported) {
        exportPanelEl.append(
          el('div', { className: 'anim-empty-card' }, [
            icon('film', 26),
            el('p', { className: 'anim-empty-hint' }, 'Seu navegador não oferece suporte nativo à exportação de vídeo (MediaRecorder / captureStream). Tente Chrome, Edge, Firefox ou Safari atualizado.'),
          ])
        );
        return;
      }

      const fmtSelect = el(
        'select',
        {
          className: 'anim-select',
          disabled: videoState.busy,
          'aria-label': 'Formato do vídeo',
          onChange: () => {
            videoState.formatId = fmtSelect.value;
            const nextFmt = formats.find((f) => f.id === videoState.formatId);
            if (!nextFmt?.supportsAlpha) videoState.transparent = false;
            renderExportPanel();
          },
        },
        formats.map((f) => el('option', { value: f.id, selected: f.id === videoState.formatId }, f.label))
      );
      fmtSelect.value = videoState.formatId || '';

      const scaleSelect = el(
        'select',
        {
          className: 'anim-select',
          disabled: videoState.busy,
          'aria-label': 'Resolução do vídeo',
          onChange: () => {
            videoState.resolution = scaleSelect.value || 'fhd';
            const nextDims = computeExportDimensions(art, videoState.resolution);
            videoState.bitrateMbps = recommendedBitrateMbps(nextDims.width, nextDims.height, videoState.fps, videoState.quality);
            renderExportPanel();
          },
        },
        VIDEO_RESOLUTION_OPTIONS.map((opt) => el('option', { value: opt.id, selected: opt.id === videoState.resolution }, opt.label))
      );
      scaleSelect.value = videoState.resolution;

      const fpsSelect = el(
        'select',
        {
          className: 'anim-select',
          disabled: videoState.busy,
          'aria-label': 'Quadros por segundo',
          onChange: () => {
            videoState.fps = Number(fpsSelect.value) || 30;
            videoState.bitrateMbps = recommendedBitrateMbps(dims.width, dims.height, videoState.fps, videoState.quality);
            renderExportPanel();
          },
        },
        [24, 30, 60].map((v) => el('option', { value: String(v), selected: v === videoState.fps }, `${v} fps`))
      );
      fpsSelect.value = String(videoState.fps);

      const qualSelect = el(
        'select',
        {
          className: 'anim-select',
          disabled: videoState.busy,
          'aria-label': 'Qualidade do vídeo',
          onChange: () => {
            videoState.quality = qualSelect.value;
            videoState.bitrateMbps =
              videoState.quality === 'ultra'
                ? MAX_BITRATE_MBPS
                : recommendedBitrateMbps(dims.width, dims.height, videoState.fps, videoState.quality);
            renderExportPanel();
          },
        },
        VIDEO_QUALITY_OPTIONS.map((q) => el('option', { value: q.id, selected: q.id === videoState.quality }, q.label))
      );
      qualSelect.value = videoState.quality;

      const cyclesSelect = el(
        'select',
        {
          className: 'anim-select',
          disabled: videoState.busy,
          'aria-label': 'Número de ciclos',
          onChange: () => {
            videoState.cycles = Number(cyclesSelect.value) || 1;
            renderExportPanel();
          },
        },
        [1, 2, 3].map((c) => el('option', { value: String(c), selected: c === videoState.cycles }, anim.pingPong ? `${c}× (ida e volta)` : (c === 1 ? '1 ciclo' : `${c} ciclos`)))
      );
      cyclesSelect.value = String(videoState.cycles);

      const summarySizeEl = el('span', {}, `${videoState.fps} fps · ~${durPreviewSec}s · ${estMbps} Mbps · ~${formatBytesCompact(estBytes)}`);
      const bitrateReadoutEl = el('span', { className: 'anim-bitrate-readout' }, `${estMbps} Mbps`);

      const syncBitrateDisplay = (nextMbps) => {
        videoState.bitrateMbps = clampBitrateMbps(nextMbps);
        const label = videoState.bitrateMbps.toFixed(1);
        const nextBytes = (videoState.bitrateMbps * 1_000_000 * durPreviewSecNum) / 8;
        bitrateReadoutEl.textContent = `${label} Mbps`;
        summarySizeEl.textContent = `${videoState.fps} fps · ~${durPreviewSec}s · ${label} Mbps · ~${formatBytesCompact(nextBytes)}`;
      };

      const bitrateSlider = el('input', {
        type: 'range',
        className: 'anim-slider',
        min: String(MIN_BITRATE_MBPS),
        max: String(MAX_BITRATE_MBPS),
        step: '0.5',
        value: String(videoState.bitrateMbps),
        disabled: videoState.busy,
        'aria-label': 'Bitragem do vídeo em Mbps',
        onInput: () => {
          bitrateNumInput.value = String(clampBitrateMbps(bitrateSlider.value));
          syncBitrateDisplay(bitrateSlider.value);
        },
      });
      bitrateSlider.value = String(videoState.bitrateMbps);

      const bitrateNumInput = el('input', {
        type: 'number',
        className: 'anim-num-input anim-bitrate-input',
        min: String(MIN_BITRATE_MBPS),
        max: String(MAX_BITRATE_MBPS),
        step: '0.5',
        value: String(videoState.bitrateMbps),
        disabled: videoState.busy,
        'aria-label': 'Valor da bitragem em Mbps',
        onChange: () => {
          const clamped = clampBitrateMbps(bitrateNumInput.value);
          bitrateNumInput.value = String(clamped);
          bitrateSlider.value = String(clamped);
          syncBitrateDisplay(clamped);
        },
      });
      bitrateNumInput.value = String(videoState.bitrateMbps);

      const alphaInput = el('input', {
        type: 'checkbox',
        checked: Boolean(videoState.transparent && chosenFormat?.supportsAlpha),
        disabled: videoState.busy || !chosenFormat?.supportsAlpha,
        onChange: () => {
          videoState.transparent = alphaInput.checked;
        },
      });

      const bitrateField = el('div', { className: 'anim-bitrate-row' }, [
        el('div', { className: 'anim-bitrate-head' }, [
          el('span', {}, `Bitragem (${MIN_BITRATE_MBPS}–${MAX_BITRATE_MBPS} Mbps)`),
          bitrateReadoutEl,
        ]),
        el('div', { className: 'anim-bitrate-control' }, [bitrateSlider, bitrateNumInput]),
      ]);

      const stageGlStatus = stage.getWebGL2Status?.() || { backend: 'idle', webgl2Active: false, contextLost: false };
      const hasWebGL2 = detectWebGL2Support() && !stageGlStatus.contextLost;
      const inlineReconnectBtn = el(
        'button',
        {
          type: 'button',
          className: 'anim-webgl2-retry-btn',
          title: 'Recriar e reconectar contexto GPU WebGL2',
          onClick: () => handleReconnectWebGL2(),
        },
        [icon('rotateCcw', 12), el('span', {}, 'Reconectar')]
      );
      const webgl2Badge = hasWebGL2
        ? el('div', { className: 'anim-webgl2-status is-ok' }, [
            icon('sparkles', 13),
            el('span', { className: 'anim-webgl2-status-text' }, 'WebGL2 ativo · nitidez máxima e até 256 linhas espectrais preservadas'),
            inlineReconnectBtn,
          ])
        : el('div', { className: 'anim-webgl2-status is-warn' }, [
            icon('alertTriangle', 13),
            el(
              'span',
              { className: 'anim-webgl2-status-text' },
              stageGlStatus.contextLost
                ? 'Contexto WebGL2 perdido. Reconecte para restaurar a nitidez máxima.'
                : 'WebGL2 indisponível neste dispositivo — efeitos com 200+ linhas espectrais podem ser simplificados.'
            ),
            inlineReconnectBtn,
          ]);

      const form = el('div', { className: 'anim-video-form' }, [
        el('div', { className: 'anim-video-summary' }, [
          el('span', {}, `${dims.width} × ${dims.height} px · ${resBadge}`),
          summarySizeEl,
        ]),
        webgl2Badge,
        el('label', { className: 'anim-video-field' }, [el('span', {}, 'Formato'), fmtSelect]),
        el('div', { className: 'anim-video-grid' }, [
          el('label', { className: 'anim-video-field' }, [el('span', {}, 'Resolução'), scaleSelect]),
          el('label', { className: 'anim-video-field' }, [el('span', {}, 'FPS'), fpsSelect]),
          el('label', { className: 'anim-video-field' }, [el('span', {}, 'Qualidade'), qualSelect]),
          el('label', { className: 'anim-video-field' }, [el('span', {}, 'Repetição'), cyclesSelect]),
        ]),
        bitrateField,
        chosenFormat?.supportsAlpha
          ? el('label', { className: 'anim-video-check' }, [alphaInput, el('span', {}, 'Fundo transparente (WebM)')])
          : null,
      ]);

      exportPanelEl.appendChild(form);

      if (videoState.error) {
        exportPanelEl.appendChild(el('p', { className: 'anim-video-error' }, videoState.error));
      }

      if (videoState.busy && videoState.progress) {
        const p = videoState.progress;
        const statusTxt =
          p.phase === 'preparing'
            ? 'Preparando exportação...'
            : p.phase === 'rendering'
            ? `Renderizando quadro ${p.frame} / ${p.totalFrames} (${p.percent}%)`
            : p.phase === 'encoding'
            ? `Codificando quadro ${p.frame} / ${p.totalFrames} (${p.percent}%)`
            : p.phase === 'finalizing'
            ? 'Finalizando arquivo de vídeo...'
            : `Gravando vídeo ${p.frame} / ${p.totalFrames} (${p.percent}%)`;

        exportPanelEl.appendChild(
          el('div', { className: 'anim-video-progress' }, [
            el('div', { className: 'anim-video-progress-bar' }, [
              el('div', { className: 'anim-video-progress-fill', style: { width: `${p.percent}%` } }),
            ]),
            el('div', { className: 'anim-video-progress-meta' }, [el('span', {}, statusTxt)]),
          ])
        );
      }

      const startVideoExport = async () => {
        if (videoState.busy) return;
        stopPlayback();
        clearLastVideoResult();
        videoState.error = '';
        videoState.busy = true;
        videoState.progress = { phase: 'preparing', frame: 0, totalFrames: 1, percent: 0 };
        const controller = new AbortController();
        activeVideoAbort = controller;
        renderExportPanel();

        try {
          const res = await exportAnimationToVideo({
            doc: workingDoc,
            artboard: art,
            anim,
            lgRenderMode,
            resolution: videoState.resolution,
            fps: videoState.fps,
            quality: videoState.quality,
            bitrateMbps: videoState.bitrateMbps,
            formatId: videoState.formatId,
            cycles: anim.pingPong ? videoState.cycles * 2 : videoState.cycles,
            transparent: Boolean(videoState.transparent && chosenFormat?.supportsAlpha),
            signal: controller.signal,
            onProgress: (prog) => {
              videoState.progress = prog;
              const fill = exportPanelEl.querySelector('.anim-video-progress-fill');
              const meta = exportPanelEl.querySelector('.anim-video-progress-meta span');
              if (fill) fill.style.width = `${prog.percent}%`;
              if (meta) {
                meta.textContent =
                  prog.phase === 'preparing'
                    ? 'Preparando exportação...'
                    : prog.phase === 'rendering'
                    ? `Renderizando quadro ${prog.frame} / ${prog.totalFrames} (${prog.percent}%)`
                    : prog.phase === 'encoding'
                    ? `Codificando quadro ${prog.frame} / ${prog.totalFrames} (${prog.percent}%)`
                    : prog.phase === 'finalizing'
                    ? 'Finalizando arquivo de vídeo...'
                    : `Gravando vídeo ${prog.frame} / ${prog.totalFrames} (${prog.percent}%)`;
              }
            },
          });

          videoState.result = res;
          videoState.objectUrl = URL.createObjectURL(res.blob);
          if (res.webgl2Warning) {
            onNotify?.(res.webgl2Warning, 'warning');
          } else {
            onNotify?.(`Vídeo exportado (${res.ext.toUpperCase()} · ${formatBytesCompact(res.sizeBytes)})!`, 'success');
          }
        } catch (err) {
          if (err?.name === 'AbortError') {
            onNotify?.('Exportação de vídeo cancelada.', 'info');
          } else {
            videoState.error = err?.message || 'Não foi possível exportar o vídeo.';
            onNotify?.(videoState.error, 'warning');
          }
        } finally {
          if (activeVideoAbort === controller) activeVideoAbort = null;
          videoState.busy = false;
          videoState.progress = null;
          if (activeTab === 'export') renderExportPanel();
        }
      };

      const actionRow = videoState.busy
        ? el('div', { className: 'anim-export-actions is-single' }, [
            el(
              'button',
              {
                type: 'button',
                className: 'anim-action-btn',
                onClick: () => {
                  activeVideoAbort?.abort();
                },
              },
              [icon('close', 16), el('span', {}, 'Cancelar gravação')]
            ),
          ])
        : el('div', { className: `anim-export-actions${videoState.result ? '' : ' is-single'}` }, [
            el(
              'button',
              {
                type: 'button',
                className: `anim-action-btn${videoState.result ? '' : ' is-primary'}`,
                onClick: startVideoExport,
              },
              [icon('film', 16), el('span', {}, videoState.result ? 'Gravar novo' : 'Exportar Vídeo')]
            ),
            videoState.result
              ? el(
                  'button',
                  {
                    type: 'button',
                    className: 'anim-action-btn is-primary',
                    onClick: () => {
                      const resTag = resOpt?.tag || getResolutionBadge(videoState.result.width, videoState.result.height).toLowerCase().replace(/\s+/g, '-');
                      downloadBlobFile(`${baseSlug}-${resTag}.${videoState.result.ext}`, videoState.result.blob);
                      onNotify?.(`Download iniciado: ${baseSlug}-${resTag}.${videoState.result.ext}`, 'success');
                    },
                  },
                  [icon('download', 16), el('span', {}, `Baixar .${videoState.result.ext}`)]
                )
              : null,
          ]);

      exportPanelEl.appendChild(actionRow);

      if (videoState.result && videoState.objectUrl) {
        const res = videoState.result;
        const videoEl = el('video', {
          className: 'anim-video-preview',
          src: videoState.objectUrl,
          controls: true,
          playsInline: true,
          loop: true,
          muted: true,
        });
        exportPanelEl.appendChild(
          el('div', { className: 'anim-video-result' }, [
            videoEl,
            el('div', { className: 'anim-video-result-meta' }, [
              `${res.ext.toUpperCase()} · ${res.width}×${res.height} (${res.resolutionLabel || getResolutionBadge(res.width, res.height)}) · ${res.fps} fps · ${(res.bitrate / 1_000_000).toFixed(1)} Mbps · ${(res.durationMs / 1000).toFixed(1)}s · ${formatBytesCompact(res.sizeBytes)}`,
            ]),
          ])
        );
      }
      return;
    }

    if (exportFormat === 'json') {
      const code = exportAnimationToJson(workingDoc, art, anim, {
        includeObjects: jsonState.includeObjects,
      });
      const parsedPreview = parseAndValidateAnimationJson(code);
      const summary = parsedPreview.ok
        ? parsedPreview.bundle.stats
        : summarizeAnimationBundle({ animation: anim });
      const sizeKb = (new Blob([code]).size / 1024).toFixed(1);
      const baseName = (art.name || 'animacao')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '') || 'animacao';

      const includeObjectsInput = el('input', {
        type: 'checkbox',
        checked: Boolean(jsonState.includeObjects),
        onChange: () => {
          jsonState.includeObjects = includeObjectsInput.checked;
          renderExportPanel();
        },
      });

      const modeSelect = el(
        'select',
        {
          className: 'anim-select',
          'aria-label': 'Modo de importação do JSON',
          onChange: () => {
            jsonState.importMode = modeSelect.value === 'replace' ? 'replace' : 'merge';
          },
        },
        [
          el('option', { value: 'merge', selected: jsonState.importMode === 'merge' }, 'Adicionar à prancheta (mantém atuais)'),
          el('option', { value: 'replace', selected: jsonState.importMode === 'replace' }, 'Substituir prancheta atual'),
        ]
      );
      modeSelect.value = jsonState.importMode;

      const codeArea = el('textarea', {
        className: 'anim-export-code',
        value: code,
        spellcheck: false,
        'aria-label': 'JSON de animação exportado ou para importação',
      });

      const summaryBar = el('div', { className: 'anim-video-summary' }, [
        el(
          'span',
          {},
          jsonState.includeObjects
            ? `${summary.objectCount} obj · ${summary.layerCount} cam · ${summary.keyframeCount} kf`
            : `${summary.animatedObjectCount} obj anim. · ${summary.keyframeCount} kf`
        ),
        el('span', {}, `${(anim.durationMs / 1000).toFixed(1)}s · ${sizeKb} KB`),
      ]);

      const exportActions = el('div', { className: 'anim-export-actions' }, [
        el(
          'button',
          {
            type: 'button',
            className: 'anim-action-btn',
            onClick: async () => {
              try {
                await navigator.clipboard.writeText(code);
                onNotify?.('JSON copiado para a área de transferência!', 'success');
              } catch {
                codeArea.select();
                onNotify?.('Selecione e copie o JSON manualmente.', 'info');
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
              const suffix = jsonState.includeObjects ? 'animacao-completa' : 'animacao';
              const filename = `${baseName}-${suffix}.json`;
              downloadTextFile(filename, code, 'application/json;charset=utf-8');
              onNotify?.(`Arquivo ${filename} baixado!`, 'success');
            },
          },
          [icon('download', 16), el('span', {}, 'Baixar .json')]
        ),
      ]);

      const importCard = el('div', { className: 'anim-json-import-box' }, [
        el('div', { className: 'anim-json-import-head' }, [
          el('span', { className: 'anim-json-import-title' }, 'Importar JSON de Animação'),
          el('span', { className: 'anim-json-import-sub' }, 'Aceita arquivos completos (objetos + animação) ou somente keyframes.'),
        ]),
        el('label', { className: 'anim-video-field' }, [el('span', {}, 'Ao importar'), modeSelect]),
        el('div', { className: 'anim-export-actions' }, [
          el(
            'button',
            {
              type: 'button',
              className: 'anim-action-btn is-primary',
              onClick: () => triggerJsonFilePicker(jsonState.importMode),
            },
            [icon('upload', 16), el('span', {}, 'Importar .json')]
          ),
          el(
            'button',
            {
              type: 'button',
              className: 'anim-action-btn',
              onClick: () => {
                importAnimationFromJsonText(codeArea.value, jsonState.importMode);
              },
            },
            [icon('check', 16), el('span', {}, 'Aplicar texto')]
          ),
        ]),
        jsonState.status
          ? el(
              'p',
              {
                className: `anim-json-status${jsonState.statusKind === 'error' ? ' is-error' : ' is-success'}`,
              },
              jsonState.status
            )
          : null,
      ]);

      exportPanelEl.append(
        summaryBar,
        el('label', { className: 'anim-video-check' }, [
          includeObjectsInput,
          el('span', {}, 'Incluir objetos, camadas e recursos no JSON'),
        ]),
        exportActions,
        codeArea,
        importCard
      );
      return;
    }

    const code =
      exportFormat === 'css'
        ? exportAnimationToCss(workingDoc, art, anim)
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
            const ext = exportFormat === 'css' ? 'css' : 'svg';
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
    const validSelKf = resolveValidSelectedKeyframe();
    const activeKfMeta = resolveActiveKeyframeForBezier();
    const selObj = getSelectedObject();
    const anim = getAnim();
    const hasBatch = Boolean(selObj && anim.tracks?.[selObj.id] && Object.keys(anim.tracks[selObj.id]).length > 0);
    timeline.render({
      doc: workingDoc,
      anim,
      playheadMs,
      isPlaying,
      speed: playSpeed,
      selectedObjectId,
      selectedKeyframe,
      activeKeyframeMeta: activeKfMeta,
      canAddKeyframe: Boolean(selObj),
      canDeleteKeyframe: Boolean(validSelKf),
      canBatchKeyframes: hasBatch,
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
    const useWork = Boolean(anim.workAreaEnabled);
    const minMs = useWork ? anim.workAreaStartMs : 0;
    const maxMs = useWork ? anim.workAreaEndMs : anim.durationMs;
    const res = stepPlayheadTime(playheadMs, rawDelta * playSpeed, anim.durationMs, {
      loop: useWork ? true : anim.loop,
      pingPong: anim.pingPong,
      direction: playDirection,
      minMs,
      maxMs,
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
      const useWork = Boolean(anim.workAreaEnabled);
      const startBound = useWork ? anim.workAreaStartMs : 0;
      const endBound = useWork ? anim.workAreaEndMs : anim.durationMs;
      if (useWork && (playheadMs < startBound || playheadMs >= endBound)) {
        playheadMs = startBound;
      } else if (!useWork && playheadMs >= anim.durationMs && !anim.pingPong) {
        playheadMs = 0;
      }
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
    } else if (isMod && e.shiftKey && e.key.toLowerCase() === 'c') {
      const selObj = getSelectedObject();
      if (selObj) {
        e.preventDefault();
        copyAnimationForObject(selObj);
      }
    } else if (isMod && e.shiftKey && e.key.toLowerCase() === 'v') {
      const selObj = getSelectedObject();
      if (selObj) {
        e.preventDefault();
        pasteAnimationToObject(selObj);
      }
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
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      if (resolveValidSelectedKeyframe()) {
        e.preventDefault();
        deleteSelectedKeyframeAction();
      }
    }
  }

  function closePage() {
    if (activeVideoAbort) {
      activeVideoAbort.abort();
      activeVideoAbort = null;
    }
    clearLastVideoResult();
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

  applyFocusSplit(focusTimelinePct, false);
  syncTimelineCardState();
  syncMobileTab();
  renderBottomNav();
  refreshAll();

  return {
    close: closePage,
    refresh: refreshAll,
  };
}
