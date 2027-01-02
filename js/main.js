import { el } from './core/dom.js';
import { eventBus } from './core/eventBus.js';
import { createId } from './core/id.js';
import {
  cloneDeep,
  createEmptyDocument,
  createShapeObject,
  createTextObject,
  duplicateObjectTree,
  getCollectDescendants,
  normalizeLightConfig,
  syncTextObjectAutoName,
} from './core/objectManager.js';
import { getBuiltInTemplates } from './document/templates.js';
import { getMultiSelectionBBox, getObjectBBox } from './geometry/math.js';
import {
  alignVerticesAdvanced,
  convertVerticesType,
  cycleVertexType,
  insertVertexOnSegment,
  nudgeVerticesWorld,
  openPathAtVertex,
  parseSegKey,
  removeVertices,
  splitPathAtSegment,
  togglePathClosedAtSelection,
  transformSegment,
} from './geometry/nodeEngine.js';
import { DEFAULT_SNAP_CONFIG } from './geometry/snap.js';
import {
  computeAllObjectsWorldBBox,
  computeArtboardWorldBBox,
  computeSelectionWorldBBox,
  computeSmartFitViewport,
  computeZoomAroundPoint,
  createZoomHistoryStack,
  MAX_ZOOM,
  MIN_ZOOM,
} from './geometry/zoomEngine.js';
import { HistoryManager } from './history/historyManager.js';
import { importImageFile, importVideoFile } from './import/mediaImporter.js';
import { importSvgString } from './import/svgImporter.js';
import { decompressSvgzBuffer } from './import/svgXmlStore.js';
import { openSvgXmlEditorModal } from './ui/svgXmlEditorModal.js';
import { openPixelStudioModal } from './pixel/pixelEditorModal.js';
import { buildVectorObjectsFromPixelResult } from './pixel/pixelToVectorDrawable.js';
import { openAnimationEditorPage } from './animation/animationEditorPage.js';
import {
  createMaskGroup,
  deleteObjectsByIds,
  getEffectiveObjectLock,
  groupObjects,
  isObjectCanvasSelectable,
  normalizeLayerTree,
  releaseMaskGroup,
  reorderStackItem,
  ungroupObjects,
} from './layers/layerEngine.js';
import { createLayersPanel } from './layers/layersPanel.js';
import { buildNodeContextBar, createNodeEditorSectionController } from './properties/nodeEditorPanels.js';
import { createPropertiesPanel } from './properties/propertiesPanel.js';
import { createSvgCanvas } from './renderer/svgCanvas.js';
import { studioDB } from './storage/indexedDB.js';
import { loadPreferences, savePreferences } from './storage/localStorage.js';
import { formatHex, normalizeSvgColorAndOpacity } from './color/colorEngine.js';
import { createColorPickerPanel } from './color/colorPickerPanel.js';
import { buildEyedropperContextBar } from './color/eyedropperBar.js';
import { extractDominantColors } from './color/eyedropperEngine.js';
import {
  DEFAULT_GLASS_HEAT_TOOL_CONFIG,
  DEFAULT_LIGHT_TOOL_CONFIG,
  SHORTCUT_TO_TOOL,
  STUDIO_TOOLS,
  resolvePenConfig,
} from './tools/toolManager.js';
import {
  convertObjectsToLightEmitters,
  getBoundEmitterLightsForObject,
  isLightingExemptObject,
  removeLightEmittersForObjects,
} from './geometry/lighting2dEngine.js';
import { buildGlassHeatContextBar } from './tools/glassHeatBar.js';
import { buildWaterDropContextBar } from './tools/waterDropBar.js';
import { buildCompassContextBar } from './tools/compassBar.js';
import {
  DEFAULT_COMPASS_CONFIG,
  normalizeCompassConfig,
  swapCompassPivotAndLead,
} from './geometry/compassEngine.js';
import { buildKnifeConfirmOverlay, buildKnifeContextBar } from './tools/knifeBar.js';
import { buildLightingContextBar } from './tools/lightingBar.js';
import { buildPenContextBar } from './tools/penBar.js';
import { buildPencilBrushContextBar } from './tools/pencilBrushBar.js';
import { resolveBrushConfig } from './tools/brushEngine.js';
import { buildLassoContextBar } from './tools/lassoBar.js';
import {
  LASSO_DEFAULT_CONFIG,
  getScopedSelectableObjects,
  invertObjectSelection,
} from './tools/lassoEngine.js';
import { buildZoomContextBar } from './tools/zoomBar.js';
import { buildArtboardContextBar } from './tools/artboardBar.js';
import {
  arrangeArtboardsInDoc,
  createArtboardInDoc,
  deleteArtboardInDoc,
  duplicateArtboardInDoc,
  fitArtboardToArtwork,
  flipArtboardOrientation,
  getFirstLayerIdForArtboard,
  moveArtboardInDoc,
  normalizeArtboardConfig,
  renameArtboardInDoc,
  resizeArtboardRectInDoc,
} from './document/artboardEngine.js';
import {
  OBJECT_CUTTER_DEFAULT_CONFIG,
  canBeCutterObject,
  executeObjectCutterCommit,
} from './geometry/objectCutterEngine.js';
import { canObjectBeConverted3d } from './geometry/convert3dEngine.js';
import {
  canObjectUseLiquidGlass,
  createLiquidGlassFromPreset,
  hasActiveLiquidGlass,
  normalizeLiquidGlassConfig,
} from './geometry/liquidGlassEngine.js';
import {
  canObjectUseWaterDrop,
  createWaterDropFromPreset,
  hasActiveWaterDrop,
  normalizeWaterDropConfig,
} from './geometry/waterDropEngine.js';
import { openConvert3dModal } from './ui/convert3dModal.js';
import { openColorIdentifyModal } from './color/colorIdentifyModal.js';
import { installUniversalColorPaletteAccess } from './color/savedPalettePopover.js';
import { buildObjectCutterFloatingPanel } from './tools/objectCutterPanel.js';
import { buildPathfinderFloatingPanel } from './tools/pathfinderPanel.js';
import {
  PATHFINDER_DEFAULT_CONFIG,
  executePathfinderOperation,
} from './geometry/pathfinderEngine.js';
import {
  SHAPE_BUILDER_DEFAULT_CONFIG,
  computeShapeBuilderRegions,
} from './geometry/shapeBuilderEngine.js';
import {
  BLEND_DEFAULT_CONFIG,
  computeBlendPreview,
  executeBlendInDoc,
} from './geometry/blendEngine.js';
import { buildShapeBuilderContextBar } from './tools/shapeBuilderBar.js';
import {
  DEFAULT_DIMENSION_TOOL_CONFIG,
  syncDimensionBBox,
} from './geometry/dimensionEngine.js';
import { buildDimensionContextBar } from './tools/dimensionBar.js';
import {
  OOP_DEFAULT_CONFIG,
  canDistributeOnPath,
  canUseAsTargetPath,
  computeObjectsOnPathPreview,
  createObjectsOnPathInDoc,
  mergeOopConfig,
  syncAllObjectsOnPathInDoc,
  updateObjectsOnPathInDoc,
} from './geometry/objectsOnPathEngine.js';
import {
  buildObjectsOnPathContextBar,
  resetObjectsOnPathPopover,
} from './tools/objectsOnPathBar.js';
import {
  DEFAULT_SYMMETRY_SESSION,
  alignAxisToArtboard,
  computeSymmetryAxisAngleSnap,
  computeSymmetryAxisPositionSnap,
  distanceToAxis,
  getActiveSymmetryAxis,
  getSymmetryHandlesWorld,
  normalizeSymmetrySession,
  syncLiveSymmetryPairsInDoc,
  unlinkAllSymmetryPairsInDoc,
  unlinkSymmetryPairsInDoc,
} from './geometry/symmetryEngine.js';
import { buildSymmetryBottomBar } from './tools/symmetryBar.js';
import { buildBlendContextBar } from './tools/blendBar.js';
import {
  ENVELOPE_DEFAULT_CONFIG,
  computeEnvelopePreview,
  executeEnvelopeDistortInDoc,
} from './geometry/envelopeDistortEngine.js';
import { buildEnvelopeDistortContextBar } from './tools/envelopeDistortBar.js';
import { applyGraphicStyleToObject } from './style/graphicStylesEngine.js';
import { loadAnnotations } from './collab/annotationEngine.js';
import {
  openAnnotationsModal,
  openColorHarmonyModal,
  openGraphicStylesModal,
  openNamedVersionsModal,
} from './ui/studioExtrasModals.js';
import { openSymbolsModal } from './ui/symbolsModal.js';
import {
  collectDocumentContours,
  ensureNeuralModel,
  findSimilarShapes,
  retrainNeuralModel,
  scanAllShapes,
} from './geometry/neuralShape.js';
import { buildNeuralShapePanel } from './tools/neuralShapePanel.js';
import {
  alignOrDistributeSimilar,
  applyQuickBatchStyle,
  booleanCombineSimilar,
  computeObjectsCombinedBBox,
  convertSimilarToSymbol,
  copyStyleFromReference,
  deleteSimilarKeepReference,
  exportSimilarObjects,
  groupSimilarShapes,
  moveSimilarToNewLayer,
  normalizeSizeToReference,
  propagateReferenceEdit,
  renameSimilarSequentially,
  replaceWithReference,
  setBatchLocked,
  setBatchVisibility,
} from './geometry/neuralShapeActions.js';
import {
  PATH_ERASER_DEFAULT_CONFIG,
  applyPathEraserToDoc,
  findEraserAffectedIds,
  snapEraserLinePoint,
} from './geometry/pathEraserEngine.js';
import { buildPathEraserContextBar } from './tools/pathEraserBar.js';
import {
  LIVE_PAINT_DEFAULT_CONFIG,
  applyLivePaintFillToDoc,
  computeLivePaintCells,
  findLivePaintCellAtPoint,
  refreshAllLivePaintGroups,
} from './geometry/livePaintEngine.js';
import { buildLivePaintContextBar } from './tools/livePaintBar.js';
import { openRecolorArtworkModal } from './color/recolorModal.js';
import {
  applyWidthProfilePreset,
  duplicateWidthProfilePoint,
  ensureWidthProfilePoints,
  findClosestStrokeObjectAtWorld,
  flipWidthProfile,
  getWidthProfileHandlesWorld,
  hasActiveWidthProfile,
  moveWidthProfilePoint,
  projectPointOntoPathStroke,
  projectWorldPointOntoStroke,
  removeWidthProfilePoint,
  reverseWidthProfile,
  sampleObjectSpineWorld,
  updateWidthProfilePointAtIndex,
  upsertWidthProfilePoint,
} from './geometry/widthProfileEngine.js';
import { worldToLocal } from './geometry/nodeEngine.js';
import { buildWidthToolContextBar } from './tools/widthToolBar.js';
import { applyStrokeToPathInDoc } from './geometry/strokeToPathEngine.js';
import { openRepeatPanelModal } from './tools/repeatPanel.js';
import { applyLivePatternToSelection, buildLivePatternContextBar } from './tools/livePatternBar.js';
import { openDistortEffectsModal } from './tools/distortEffectsPanel.js';
import { importPdfOrEpsBuffer } from './import/pdfImporter.js';
import { openImageTraceModal } from './tools/imageTraceModal.js';
import { openAssetLibraryModal } from './library/assetLibraryModal.js';
import { buildSelectionContextBar } from './tools/selectionBar.js';
import { createSelectionDialController } from './tools/selectionDial.js';
import {
  normalizeSelectionDialProps,
  resolveActiveSelectionDialProp,
} from './tools/selectionDialEngine.js';
import { buildRichTextContextBar } from './typography/richTextBar.js';
import {
  applyStyleToRange,
  clearFormattingInRange,
  copyStyleFromRange,
  getRunBounds,
  inspectRangeStyles,
  isMixed,
  mergeCompatibleRuns,
  normalizeStylePatch,
  normalizeTextConfig,
  pasteStyleToRange,
  splitRunAtOffset,
  splitRunByRange,
} from './typography/richTextEngine.js';
import { fitTextObjectBounds, layoutTextBox } from './typography/textRenderer.js';
import { openTextEditorModal } from './typography/textEditor.js';
import { openTextConvertModal } from './typography/textConvertModal.js';
import {
  createDefaultPattern,
  createDefaultPatternInstance,
  createPatternFromObjects,
  normalizePattern,
} from './pattern/patternEngine.js';
import { openPatternEditorModal } from './pattern/patternEditorModal.js';
import { openPatternLibraryModal } from './pattern/patternLibraryModal.js';
import { createBottomDock } from './ui/bottomDock.js';
import { brandLogo, icon } from './ui/icons.js';
import {
  openDocumentsModal,
  openExportModal,
  openGuidesSnapModal,
  openPreferencesModal,
  renderSnapSettingsPanel,
} from './ui/modals.js';
import { bindPanelScrollMemory, setScrollMemoryEnabled } from './ui/scrollMemory.js';
import {
  THEME_OPTIONS,
  applyThemeToDocument,
  cycleThemeId,
  getThemeDefinition,
  getThemeLabel,
  normalizeThemeId,
} from './ui/themeManager.js';
import {
  createPerformanceController,
  normalizePerformanceLevel,
} from './core/performanceManager.js';

function detectDeviceProfile(width) {
  if (width < 768) return 'mobile';
  if (width < 1200) return 'tablet';
  return 'desktop';
}

function bootstrapStudio() {
  const mount = document.getElementById('app');
  if (!mount) return;

  let prefs = loadPreferences();
  prefs.theme = normalizeThemeId(prefs.theme);
  prefs.performanceLevel = normalizePerformanceLevel(prefs.performanceLevel);
  const perfController = createPerformanceController({
    initialLevel: prefs.performanceLevel,
    adaptiveEnabled: prefs.adaptiveQuality !== false,
    isPerformanceTheme: getThemeDefinition(prefs.theme).isPerformance,
  });
  let device = detectDeviceProfile(window.innerWidth);

  const starter = normalizeLayerTree(cloneDeep(getBuiltInTemplates()[0].documentData));
  let docs = [starter];
  let activeDocId = docs[0].id;
  const histories = new Map();

  let activeTool = 'select';
  let nodeMode = 'selectVertex';
  let removalMode = 'connect';
  let endpointTarget = 'end';
  let preserveTangent = true;
  let cornerStyle = 'round';
  let cornerRadius = 14;
  let cornerMultiSelect = false;
  let zoomMode = 'in';
  let optPreviewObj = null;
  let selectedIds = [];
  let selectedVertexIds = [];
  let activeVertexId = null;
  let selectedSegmentKeys = [];
  let isolatedGroupId = null;
  let isolatedItem = null;
  let textEdit = null; // { textId, anchor, focus, pendingStyle }
  let copiedRichStyle = null;
  let clipboard = [];
  let knifeConfig = {
    drawMode: 'free',
    targetMode: 'through',
    ignoreLocked: true,
    showPreview: true,
    multiCutPreview: false,
  };
  let knifeStatus = {
    hasPendingStrokes: false,
    strokesCount: 0,
    multipointCount: 0,
    intersectionsCount: 0,
    affectedCount: 0,
  };
  let objectCutterConfig = { ...OBJECT_CUTTER_DEFAULT_CONFIG };
  let objectCutterSession = null;
  let objectCutterAnalysis = null;
  let eyedropperConfig = {
    captureMode: 'visible',
    sampleSize: 5,
    loupeZoom: 8,
    smartProperty: 'auto',
    applyTarget: 'fill',
    ...(prefs.eyedropperConfig || {}),
  };
  let lassoConfig = { ...LASSO_DEFAULT_CONFIG };
  let lightToolConfig = { ...DEFAULT_LIGHT_TOOL_CONFIG };
  let glassHeatConfig = { ...DEFAULT_GLASS_HEAT_TOOL_CONFIG };
  let compassConfig = { ...DEFAULT_COMPASS_CONFIG };
  let artboardConfig = normalizeArtboardConfig(prefs.artboardConfig);
  let pathfinderConfig = { ...PATHFINDER_DEFAULT_CONFIG };
  let neuralMinSimilarity = 72;
  let neuralScope = 'active'; // 'active' | 'all'
  let neuralRefId = null;
  let neuralAnalysis = null;
  let neuralScan = null;
  let neuralModelMeta = null;
  let neuralIsTraining = false;
  let neuralFocusIndex = 0;
  let neuralReplaceOptions = { preserveSize: false, preserveRotation: true };
  const neuralOpenActionGroups = new Set(['style', 'replace']);
  let shapeBuilderConfig = { ...SHAPE_BUILDER_DEFAULT_CONFIG };
  let shapeBuilderAnalysis = null;
  let shapeBuilderKey = '';
  let shapeBuilderDocRef = null;
  let dimensionConfig = {
    ...DEFAULT_DIMENSION_TOOL_CONFIG,
    measurement: { ...DEFAULT_DIMENSION_TOOL_CONFIG.measurement },
    style: { ...DEFAULT_DIMENSION_TOOL_CONFIG.style },
  };
  let dimensionStepHint = 'Toque no 1º ponto';
  let dimensionHasPending = false;
  let oopConfig = mergeOopConfig(OOP_DEFAULT_CONFIG);
  let oopPathId = null;
  let oopEditingGroupId = null;
  let oopPreview = null;
  let oopKey = '';
  let oopDocRef = null;
  let symmetryActiveHandle = null;
  let blendConfig = { ...BLEND_DEFAULT_CONFIG };
  let blendPreview = null;
  let blendKey = '';
  let blendDocRef = null;
  let envelopeConfig = { ...ENVELOPE_DEFAULT_CONFIG };
  let envelopePreview = null;
  let envelopeKey = '';
  let envelopeSelKey = '';
  let envelopeDocRef = null;
  let showAnnotations = true;
  let pathEraserConfig = { ...PATH_ERASER_DEFAULT_CONFIG };
  let livePaintConfig = { ...LIVE_PAINT_DEFAULT_CONFIG };
  let livePaintCells = [];
  let widthToolConfig = { side: 'both' };
  let widthToolSelectedPointIdx = -1;
  let widthToolHoverPt = null;
  let livePatternState = { tileSize: 48, scale: 1, rotation: 0, spacing: 0, dotColor: '#A78BFA', bgColor: '#1E2438', shape: 'dots' };
  let waterDropClipboard = null;
  let lastCapturedSample = null;
  let colorTarget = { kind: 'fill', stopIndex: 0 };

  let zoom = window.innerWidth < 768 ? 0.32 : 0.55;
  let pan = window.innerWidth < 768 ? { x: 24, y: 72 } : { x: 140, y: 50 };
  const zoomHistory = createZoomHistoryStack(32);

  let rightWidth = 296;
  let bottomHeight = 236;
  let bottomTab = 'camadas';
  let rightInspectorTab = 'layers';
  const MOBILE_PROPS_SHEET_VH_KEY = 'illustra_mobile_props_sheet_vh_v1';
  const PROPS_FLOATING_POS_KEY = 'illustra_props_floating_pos_v1';
  function clampMobilePropsVh(v) {
    const n = Number(v);
    if (!Number.isFinite(n)) return 72;
    return Math.max(32, Math.min(100, Math.round(n * 10) / 10));
  }
  function loadMobilePropsSheetVh() {
    try {
      const raw = window.localStorage.getItem(MOBILE_PROPS_SHEET_VH_KEY);
      return raw != null ? clampMobilePropsVh(raw) : 72;
    } catch {
      return 72;
    }
  }
  function saveMobilePropsSheetVh(vh) {
    try {
      window.localStorage.setItem(MOBILE_PROPS_SHEET_VH_KEY, String(clampMobilePropsVh(vh)));
    } catch {
      /* ignore storage errors */
    }
  }
  function loadPropsFloatingPos() {
    try {
      const raw = window.localStorage.getItem(PROPS_FLOATING_POS_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return null;
      const left = Number(parsed.left);
      const top = Number(parsed.top);
      const height = parsed.height != null ? Number(parsed.height) : null;
      if (!Number.isFinite(left) || !Number.isFinite(top)) return null;
      return {
        left,
        top,
        height: Number.isFinite(height) && height > 120 ? height : null,
        fullTop: Boolean(parsed.fullTop),
      };
    } catch {
      return null;
    }
  }
  function savePropsFloatingPos(pos) {
    try {
      if (!pos) window.localStorage.removeItem(PROPS_FLOATING_POS_KEY);
      else window.localStorage.setItem(PROPS_FLOATING_POS_KEY, JSON.stringify(pos));
    } catch {
      /* ignore storage errors */
    }
  }
  function getViewportHeightPx() {
    return window.visualViewport?.height || window.innerHeight || 800;
  }
  function getSheetHeightUnit() {
    return typeof CSS !== 'undefined' && CSS.supports?.('height', '100dvh') ? 'dvh' : 'vh';
  }

  let propertiesFloatingOpen = false;
  let propsFloatingPos = loadPropsFloatingPos();
  let propsFloatingPrevPos = null;
  let mobilePropsSheetHeightVh = loadMobilePropsSheetVh();
  let mobileSheet = null;
  let mobileToolsVisible = true;
  let openMenu = null;
  let saveState = 'salvo';
  let autosaveTimer = null;
  let toastTimer = null;

  function getActiveDoc() {
    return docs.find((d) => d.id === activeDocId) ?? docs[0];
  }

  function getHistory(doc) {
    let h = histories.get(doc.id);
    if (!h) {
      h = new HistoryManager();
      h.reset(doc, 'Documento iniciado');
      histories.set(doc.id, h);
    }
    return h;
  }

  function applyThemeAndDensity() {
    setScrollMemoryEnabled(prefs.rememberPanelScroll !== false);
    const themeDef = applyThemeToDocument(prefs.theme);
    perfController.setConfig({
      performanceLevel: prefs.performanceLevel,
      adaptiveEnabled: prefs.adaptiveQuality !== false,
      isPerformanceTheme: themeDef.isPerformance,
    });
    const nextShellCls = `studio-shell ${prefs.density === 'compact' ? 'density-compact' : 'density-comfortable'}`;
    if (shell.className !== nextShellCls) {
      shell.className = nextShellCls;
    }
    savePreferences(prefs);
  }

  function setTheme(nextTheme) {
    const normalized = normalizeThemeId(nextTheme);
    if (prefs.theme === normalized) return;
    prefs = { ...prefs, theme: normalized };
    applyThemeAndDensity();
    // Only refresh menu active state — zero canvas redraw or full layout rebuild
    renderTopbar();
  }

  function handleUpdatePrefs(next) {
    const prev = prefs;
    const prevRenderer = prev.liquidGlassRenderer;
    const normalized = {
      ...next,
      theme: normalizeThemeId(next.theme),
      performanceLevel: normalizePerformanceLevel(next.performanceLevel),
    };
    const needsLayoutSync =
      prev.density !== normalized.density ||
      prev.showToolbar !== normalized.showToolbar ||
      prev.showBottomDock !== normalized.showBottomDock ||
      prev.layersDockPosition !== normalized.layersDockPosition ||
      prev.showLayerThumbnails !== normalized.showLayerThumbnails ||
      prev.leftCollapsed !== normalized.leftCollapsed ||
      prev.rightCollapsed !== normalized.rightCollapsed ||
      prev.bottomCollapsed !== normalized.bottomCollapsed;
    prefs = normalized;
    applyThemeAndDensity();
    if (needsLayoutSync) syncLayoutShell();
    else renderTopbar();
    if (
      prevRenderer !== prefs.liquidGlassRenderer ||
      prev.waterDropShowHandles !== prefs.waterDropShowHandles ||
      prev.renderQualityLevel !== prefs.renderQualityLevel ||
      prev.previewResolutionScale !== prefs.previewResolutionScale
    ) {
      syncCanvasAndPanels();
    }
  }

  // Hidden file inputs
  const svgInput = el('input', { type: 'file', accept: '.svg,.svgz,image/svg+xml', className: 'hidden' });
  const imgInput = el('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', className: 'hidden' });
  const vidInput = el('input', { type: 'file', accept: 'video/mp4,video/webm,video/ogg', className: 'hidden' });

  // Root shell + toast
  const shell = el('div', { className: 'studio-shell density-comfortable' });
  const topbarHost = el('div', { style: { display: 'contents' } });
  const workspace = el('div', { className: 'studio-workspace' });
  const railHost = el('aside', { className: 'studio-rail' });
  const leftLayersHost = el('aside', { className: 'studio-layers-side hidden' });
  const centerCol = el('div', { className: 'studio-center-col' });
  const canvasHost = el('main', { className: 'studio-canvas-host' });
  const resizerY = el('div', { className: 'studio-resizer-y' });
  const dockHost = el('section', { className: 'studio-dock' });
  const resizerX = el('div', { className: 'studio-resizer-x' });
  const inspectorHost = el('aside', { className: 'studio-inspector' });
  const nodeCtxHost = el('div', { style: { display: 'contents' } });
  const symBottomBarHost = el('div', { className: 'sym-bottom-bar-host' });
  const mobileBarHost = el('div', { style: { display: 'contents' } });
  const mobileSheetHost = el('div', { style: { display: 'contents' } });
  const mobileTextPillHost = el('div', { style: { display: 'contents' } });
  const ocPanelHost = el('div', { style: { display: 'contents' } });
  const pfPanelHost = el('div', { style: { display: 'contents' } });
  const neuralPanelHost = el('div', { style: { display: 'contents' } });
  const knifeConfirmHost = el('div', { style: { display: 'contents' } });
  const propsFloatingHost = el('div', { style: { display: 'contents' } });
  const rectFabHost = el('div', { style: { display: 'contents' } });
  const mobileHistoryFabHost = el('div', { style: { display: 'contents' } });
  const toastEl = el('div', { className: 'studio-toast hidden' });

  function notify(message, kind = 'info') {
    toastEl.textContent = message;
    toastEl.dataset.kind = kind;
    toastEl.classList.remove('hidden');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastEl.classList.add('hidden');
    }, 2800);
    eventBus.emit('toast:show', { message, kind });
  }

  const toolToastEl = el('div', { className: 'tool-selection-toast hidden', role: 'status', 'aria-live': 'polite' });
  let toolToastTimer = null;
  let toolToastRaf = null;
  let lastSeenActiveTool = activeTool;

  function showSelectedToolToast(toolId) {
    const toolMeta = STUDIO_TOOLS.find((t) => t.id === toolId);
    if (!toolMeta) return;
    if (toolToastRaf !== null) {
      window.cancelAnimationFrame(toolToastRaf);
      toolToastRaf = null;
    }
    if (toolToastTimer) {
      window.clearTimeout(toolToastTimer);
      toolToastTimer = null;
    }

    toolToastEl.innerHTML = '';
    toolToastEl.appendChild(el('span', {}, toolMeta.label));
    if (toolMeta.shortcut) {
      toolToastEl.appendChild(el('span', { className: 'tool-toast-kbd' }, toolMeta.shortcut));
    }

    toolToastEl.classList.remove('hidden');
    // Restart entrance animation cleanly when switching tools quickly
    toolToastEl.style.animation = 'none';
    // Force reflow so animation replays
    void toolToastEl.offsetWidth;
    toolToastEl.style.animation = '';

    toolToastRaf = window.requestAnimationFrame(() => {
      toolToastRaf = null;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const margin = 8;
      const toastRect = toolToastEl.getBoundingClientRect();
      const activeBtn = railHost.querySelector('.studio-tool-btn[data-active="true"]');
      const railRect = railHost.getBoundingClientRect();

      let placed = false;
      if (activeBtn) {
        const btnRect = activeBtn.getBoundingClientRect();
        const isVisibleInRail = btnRect.width > 0
          && btnRect.height > 0
          && btnRect.bottom > railRect.top + 4
          && btnRect.top < railRect.bottom - 4;

        if (isVisibleInRail) {
          const btnCenterX = btnRect.left + btnRect.width * 0.5;
          let left = btnCenterX - toastRect.width * 0.5;
          left = Math.max(margin, Math.min(vw - toastRect.width - margin, left));
          const arrowX = Math.max(12, Math.min(toastRect.width - 12, btnCenterX - left));
          toolToastEl.style.setProperty('--toast-arrow-x', `${arrowX}px`);

          const aboveTop = btnRect.top - toastRect.height - 9;
          const belowTop = btnRect.bottom + 9;
          if (aboveTop >= margin) {
            toolToastEl.dataset.placement = 'above';
            toolToastEl.style.left = `${left}px`;
            toolToastEl.style.top = `${aboveTop}px`;
          } else if (belowTop + toastRect.height <= vh - margin) {
            toolToastEl.dataset.placement = 'below';
            toolToastEl.style.left = `${left}px`;
            toolToastEl.style.top = `${belowTop}px`;
          } else {
            toolToastEl.dataset.placement = 'side';
            toolToastEl.style.left = `${Math.min(vw - toastRect.width - margin, btnRect.right + 10)}px`;
            toolToastEl.style.top = `${Math.max(margin, Math.min(vh - toastRect.height - margin, btnRect.top + (btnRect.height - toastRect.height) * 0.5))}px`;
          }
          placed = true;
        }
      }

      if (!placed) {
        // Fallback if the active button is scrolled out of view in the rail
        toolToastEl.dataset.placement = 'side';
        const left = Math.max(margin, (vw - toastRect.width) * 0.5);
        const top = device === 'mobile' ? Math.max(margin, vh - 126) : 56;
        toolToastEl.style.left = `${left}px`;
        toolToastEl.style.top = `${Math.min(vh - toastRect.height - margin, top)}px`;
      }
    });

    toolToastTimer = window.setTimeout(() => {
      toolToastEl.classList.add('hidden');
      toolToastTimer = null;
    }, 1800);
  }

  function scheduleAutosave() {
    saveState = 'salvando';
    renderTopbar();
    if (autosaveTimer) clearTimeout(autosaveTimer);
    autosaveTimer = setTimeout(() => {
      studioDB
        .saveRecovery(docs, activeDocId)
        .then(() => {
          saveState = 'salvo';
          renderTopbar();
        })
        .catch(() => {
          saveState = 'salvo';
          renderTopbar();
        });
    }, 800);
  }

  async function saveManual() {
    const activeDoc = getActiveDoc();
    saveState = 'salvando';
    renderTopbar();
    try {
      await studioDB.saveProject(activeDoc);
      await studioDB.saveRecovery(docs, activeDocId);
      saveState = 'salvo';
      renderTopbar();
      notify(`Projeto "${activeDoc.name}" salvo localmente!`, 'success');
    } catch {
      saveState = 'salvo';
      renderTopbar();
      notify('Erro ao salvar projeto localmente.', 'error');
    }
  }

  function toggleSnapEnabled() {
    const doc = getActiveDoc();
    const next = cloneDeep(doc);
    if (!next.snap) next.snap = cloneDeep(DEFAULT_SNAP_CONFIG);
    const enabled = next.snap.enabled === false;
    next.snap.enabled = enabled;
    commitDoc(next, enabled ? 'Ativar snap magnético' : 'Desativar snap magnético');
    notify(enabled ? 'Snap Magnético: Ativado' : 'Snap Magnético: Desativado', 'info');
  }

  function openRenameDialog() {
    const doc = getActiveDoc();
    const backdrop = el('div', { className: 'modal-backdrop' });
    const dialog = el('div', { className: 'modal-dialog sm studio-card' });
    const input = el('input', {
      type: 'text',
      className: 'studio-input',
      value: doc.name,
      placeholder: 'Nome do documento...',
    });
    const close = () => backdrop.remove();
    const confirm = () => {
      const val = input.value.trim();
      if (val) {
        const next = cloneDeep(doc);
        next.name = val;
        commitDoc(next, 'Renomear documento');
      }
      close();
    };
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') confirm();
      if (e.key === 'Escape') close();
    });
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) close();
    });
    dialog.append(
      el('div', { className: 'modal-header' }, [
        el('h2', {}, 'Renomear Documento'),
        el('button', { className: 'icon-btn', onClick: close }, icon('close', 16)),
      ]),
      el('div', { className: 'modal-body' }, [
        el('label', { className: 'field-label' }, ['Novo nome', input]),
      ]),
      el('div', { className: 'modal-footer' }, [
        el('button', { className: 'studio-btn outline', onClick: close }, 'Cancelar'),
        el('button', { className: 'studio-btn primary', onClick: confirm }, 'Salvar Nome'),
      ])
    );
    backdrop.appendChild(dialog);
    document.body.appendChild(backdrop);
    setTimeout(() => {
      input.focus();
      input.select();
    }, 0);
  }

  function commitDoc(nextDoc, label, meta = null) {
    const prevDoc = docs.find((d) => d.id === nextDoc.id) || null;
    nextDoc.updatedAt = Date.now();
    if (prevDoc) {
      syncLiveSymmetryPairsInDoc(prevDoc, nextDoc, selectedIds);
    }
    refreshAllLivePaintGroups(nextDoc);
    Object.values(nextDoc.objects || {}).forEach((obj) => {
      if (obj?.kind === 'dimension') syncDimensionBBox(nextDoc, obj);
    });
    syncAllObjectsOnPathInDoc(nextDoc);
    optPreviewObj = null;
    const hm = getHistory(nextDoc);
    hm.push(nextDoc, label, meta);
    docs = docs.map((d) => (d.id === nextDoc.id ? nextDoc : d));
    scheduleAutosave();
    eventBus.emit('document:changed', { reason: label });
    syncAllViews();
  }

  function liveDoc(nextDoc, fastTransformOnly = false) {
    docs = docs.map((d) => (d.id === nextDoc.id ? nextDoc : d));
    svgCanvas.update({ doc: getActiveDoc(), textEdit }, fastTransformOnly);
    if (!fastTransformOnly && textEdit) {
      const doc = getActiveDoc();
      const dockPos = prefs.layersDockPosition || 'bottom';
      if (device !== 'mobile' && (dockPos === 'left' || dockPos === 'right')) {
        sideLayersPanel.update({
          doc,
          docs,
          selectedIds,
          isolatedGroupId,
          isolatedItem,
          dockPosition: dockPos,
          showThumbnails: prefs.showLayerThumbnails !== false,
          selectLayerSelectsDescendants: Boolean(prefs.selectLayerSelectsDescendants),
          isMobile: false,
        });
      }
      bottomDock.update({
        activeTab: bottomTab,
        doc,
        docs,
        selectedIds,
        isolatedGroupId,
        isolatedItem,
        dockPosition: dockPos,
        showThumbnails: prefs.showLayerThumbnails !== false,
        selectLayerSelectsDescendants: Boolean(prefs.selectLayerSelectsDescendants),
        isMobile: false,
        historyEntries: getHistory(doc).getState().entries,
        historyIndex: getHistory(doc).getState().index,
      });
    }
  }

  function restoreHistoryState(restored, hm, wasEditing) {
    docs = docs.map((d) => (d.id === restored.id ? restored : d));
    selectedVertexIds = [];
    activeVertexId = null;
    selectedSegmentKeys = [];
    optPreviewObj = null;
    const meta = hm.getCurrentMeta?.();
    if (wasEditing && meta?.textEdit && restored.objects[meta.textEdit.textId]?.kind === 'text') {
      const tObj = restored.objects[meta.textEdit.textId];
      normalizeTextConfig(tObj.text);
      const len = (tObj.text.content || '').length;
      textEdit = {
        textId: meta.textEdit.textId,
        anchor: Math.max(0, Math.min(len, meta.textEdit.anchor ?? len)),
        focus: Math.max(0, Math.min(len, meta.textEdit.focus ?? len)),
        pendingStyle: meta.textEdit.pendingStyle ?? null,
      };
      selectedIds = [textEdit.textId];
    } else {
      textEdit = null;
      selectedIds = [];
    }
    scheduleAutosave();
    syncAllViews();
    if (textEdit) {
      setTimeout(() => svgCanvas.focusTextInput(), 0);
    }
  }

  function handleUndo() {
    const wasEditing = Boolean(textEdit);
    svgCanvas.flushTypingCommit();
    const activeDoc = getActiveDoc();
    const hm = getHistory(activeDoc);
    const prev = hm.undo();
    if (!prev) return;
    restoreHistoryState(prev, hm, wasEditing);
  }

  function handleRedo() {
    const wasEditing = Boolean(textEdit);
    svgCanvas.flushTypingCommit();
    const activeDoc = getActiveDoc();
    const hm = getHistory(activeDoc);
    const next = hm.redo();
    if (!next) return;
    restoreHistoryState(next, hm, wasEditing);
  }

  function handleJumpHistory(idx) {
    const wasEditing = Boolean(textEdit);
    svgCanvas.flushTypingCommit();
    const activeDoc = getActiveDoc();
    const hm = getHistory(activeDoc);
    const snap = hm.jumpTo(idx);
    if (!snap) return;
    restoreHistoryState(snap, hm, wasEditing);
  }

  function openDocumentInTab(rawDoc) {
    svgCanvas.flushTypingCommit();
    textEdit = null;
    const newDoc = normalizeLayerTree(cloneDeep(rawDoc));
    const exists = docs.some((d) => d.id === newDoc.id);
    if (!exists) docs = [...docs, newDoc];
    else docs = docs.map((d) => (d.id === newDoc.id ? newDoc : d));
    const hm = new HistoryManager();
    hm.reset(newDoc, 'Documento aberto');
    histories.set(newDoc.id, hm);
    activeDocId = newDoc.id;
    selectedIds = [];
    selectedVertexIds = [];
    activeVertexId = null;
    selectedSegmentKeys = [];
    optPreviewObj = null;
    isolatedGroupId = null;
    isolatedItem = null;
    if (activeTool === 'objectCutter') {
      objectCutterSession = null;
      objectCutterAnalysis = null;
      activeTool = 'select';
    }
    clearNeuralShapeState(false);
    scheduleAutosave();
    syncAllViews();
  }

  function closeDocTab(id) {
    svgCanvas.flushTypingCommit();
    textEdit = null;
    if (docs.length <= 1) {
      const fresh = createEmptyDocument('Sem título');
      docs = [fresh];
      const hm = new HistoryManager();
      hm.reset(fresh, 'Novo documento');
      histories.set(fresh.id, hm);
      activeDocId = fresh.id;
      selectedIds = [];
      selectedVertexIds = [];
      activeVertexId = null;
      selectedSegmentKeys = [];
      optPreviewObj = null;
      isolatedGroupId = null;
      isolatedItem = null;
      scheduleAutosave();
      syncAllViews();
      return;
    }
    docs = docs.filter((d) => d.id !== id);
    if (activeDocId === id) {
      activeDocId = docs[0].id;
      selectedIds = [];
      selectedVertexIds = [];
      activeVertexId = null;
      selectedSegmentKeys = [];
      optPreviewObj = null;
      isolatedGroupId = null;
      isolatedItem = null;
      if (activeTool === 'objectCutter') {
        objectCutterSession = null;
        objectCutterAnalysis = null;
        activeTool = 'select';
      }
      clearNeuralShapeState(false);
    }
    scheduleAutosave();
    syncAllViews();
  }

  function getViewportDimensions() {
    if (svgCanvas?.getViewportSize) {
      return svgCanvas.getViewportSize();
    }
    const vw = window.innerWidth - (device === 'desktop' ? rightWidth + 80 : 48);
    const vh = window.innerHeight - (device === 'desktop' ? bottomHeight + 90 : 140);
    return { width: Math.max(160, vw), height: Math.max(160, vh) };
  }

  function applyViewportWithHistory(nextVp, { recordHistory = true } = {}) {
    if (!nextVp || !Number.isFinite(nextVp.zoom) || !nextVp.pan) return;
    if (recordHistory) {
      zoomHistory.pushSnapshot({ zoom, pan });
    }
    zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, nextVp.zoom));
    pan = { x: nextVp.pan.x, y: nextVp.pan.y };
    svgCanvas.update({ zoom, pan });
    const pctBtn = topbarHost?.querySelector?.('.zoom-pct-btn');
    if (pctBtn) {
      pctBtn.textContent = `${Math.round(zoom * 100)}%`;
    } else {
      renderTopbar();
    }
    syncSelectionDial();
    if (activeTool === 'zoom') renderNodeContextBar();
  }

  function stepZoom(factor, recordHistory = true) {
    const vp = getViewportDimensions();
    const anchor = { x: vp.width / 2, y: vp.height / 2 };
    const nextVp = computeZoomAroundPoint({ zoom, pan }, zoom * factor, anchor);
    applyViewportWithHistory(nextVp, { recordHistory });
  }

  function zoomToActualSize() {
    const vp = getViewportDimensions();
    const anchor = { x: vp.width / 2, y: vp.height / 2 };
    const nextVp = computeZoomAroundPoint({ zoom, pan }, 1, anchor);
    applyViewportWithHistory(nextVp, { recordHistory: true });
  }

  function centerArtboardInView(targetArtboardId = null) {
    const doc = getActiveDoc();
    const bbox = computeArtboardWorldBBox(doc, targetArtboardId);
    if (!bbox) return;
    const vp = getViewportDimensions();
    const fitVp = computeSmartFitViewport({
      bbox,
      viewportWidth: vp.width,
      viewportHeight: vp.height,
      padding: device === 'mobile' ? 28 : 56,
      minZoom: MIN_ZOOM,
      maxZoom: 4,
    });
    applyViewportWithHistory(fitVp, { recordHistory: true });
  }

  function openRenameArtboardDialog(artboardId) {
    const doc = getActiveDoc();
    const art = doc.artboards.find((a) => a.id === artboardId) || doc.artboards[0];
    if (!art) return;
    const backdrop = el('div', { className: 'modal-backdrop' });
    const dialog = el('div', { className: 'modal-dialog sm studio-card' });
    const input = el('input', {
      type: 'text',
      className: 'studio-input',
      value: art.name,
      placeholder: 'Nome da prancheta...',
    });
    const close = () => backdrop.remove();
    const confirm = () => {
      const val = input.value.trim();
      if (val) {
        const next = renameArtboardInDoc(getActiveDoc(), art.id, val);
        commitDoc(next, 'Renomear prancheta');
      }
      close();
    };
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') confirm();
      if (e.key === 'Escape') close();
    });
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) close();
    });
    dialog.append(
      el('div', { className: 'modal-header' }, [
        el('h2', {}, 'Renomear Prancheta'),
        el('button', { className: 'icon-btn', onClick: close }, icon('close', 16)),
      ]),
      el('div', { className: 'modal-body' }, [
        el('label', { className: 'field-label' }, ['Novo nome', input]),
      ]),
      el('div', { className: 'modal-footer' }, [
        el('button', { className: 'studio-btn outline', onClick: close }, 'Cancelar'),
        el('button', { className: 'studio-btn primary', onClick: confirm }, 'Salvar Nome'),
      ])
    );
    backdrop.appendChild(dialog);
    document.body.appendChild(backdrop);
    setTimeout(() => {
      input.focus();
      input.select();
    }, 0);
  }

  function updateArtboardConfig(nextCfg) {
    artboardConfig = normalizeArtboardConfig(nextCfg);
    prefs = { ...prefs, artboardConfig };
    savePreferences(prefs);
    syncCanvasAndPanels();
    renderNodeContextBar();
  }

  function zoomToSelection() {
    const doc = getActiveDoc();
    const bbox = computeSelectionWorldBBox(doc, selectedIds);
    if (!bbox) {
      notify('Selecione um objeto ou vértice para usar Zoom na Seleção.', 'info');
      return;
    }
    const vp = getViewportDimensions();
    const fitVp = computeSmartFitViewport({
      bbox,
      viewportWidth: vp.width,
      viewportHeight: vp.height,
      padding: device === 'mobile' ? 42 : 76,
      minZoom: MIN_ZOOM,
      maxZoom: MAX_ZOOM,
    });
    applyViewportWithHistory(fitVp, { recordHistory: true });
  }

  function zoomToAllObjects() {
    const doc = getActiveDoc();
    const bbox = computeAllObjectsWorldBBox(doc) || computeArtboardWorldBBox(doc);
    if (!bbox) return;
    const vp = getViewportDimensions();
    const fitVp = computeSmartFitViewport({
      bbox,
      viewportWidth: vp.width,
      viewportHeight: vp.height,
      padding: device === 'mobile' ? 32 : 64,
      minZoom: MIN_ZOOM,
      maxZoom: MAX_ZOOM,
    });
    applyViewportWithHistory(fitVp, { recordHistory: true });
  }

  function returnToPreviousZoom() {
    const prev = zoomHistory.popPrevious({ zoom, pan });
    if (!prev) {
      notify('Nenhum nível de zoom anterior para restaurar.', 'info');
      return;
    }
    zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, prev.zoom));
    pan = { x: prev.pan.x, y: prev.pan.y };
    syncCanvasAndTopbar();
    if (activeTool === 'zoom') renderNodeContextBar();
  }

  function openTextEditorForId(tid) {
    const doc = getActiveDoc();
    const target = doc.objects[tid];
    if (!target || target.kind !== 'text') return;
    openTextEditorModal({
      textObject: target,
      onCancel: () => {},
      onApply: (updatedText, width, height) => {
        const next = cloneDeep(getActiveDoc());
        const t = next.objects[tid];
        if (t && t.kind === 'text') {
          const prevContent = t.text?.content ?? '';
          t.text = updatedText;
          syncTextObjectAutoName(t, prevContent);
          t.transform.width = width;
          t.transform.height = height;
          fitTextObjectBounds(t);
          t.fill.color = updatedText.color;
          commitDoc(next, 'Editar texto (Editor Independente)');
          notify('Alterações tipográficas aplicadas!', 'success');
        }
      },
    });
  }

  function openTextConversionForId(tid, initialMode = 'vector') {
    svgCanvas.flushTypingCommit();
    textEdit = null;
    const doc = getActiveDoc();
    const target = doc.objects[tid];
    if (!target || target.kind !== 'text') return;
    openTextConvertModal({
      doc,
      textObjectId: tid,
      initialMode,
      onNotify: notify,
      onCancel: () => {},
      onConfirm: (res) => {
        if (!res?.nextDoc) return;
        commitDoc(res.nextDoc, res.label);
        selectedIds = res.selectedIds || [];
        syncAllViews();
        notify(
          initialMode === 'raster'
            ? 'Texto rasterizado com sucesso!'
            : 'Texto convertido em objetos vetoriais editáveis!',
          'success'
        );
      },
    });
  }

  function openConvert3dForIds(targetIds = selectedIds) {
    svgCanvas.flushTypingCommit();
    textEdit = null;
    const doc = getActiveDoc();
    const validIds = (targetIds || []).filter((id) => canObjectBeConverted3d(doc.objects[id]));
    if (validIds.length === 0) {
      notify('Selecione ao menos uma forma, caminho, grupo ou texto para converter em 3D.', 'warning');
      return;
    }
    const isEditingExisting3d = validIds.length === 1 && Boolean(doc.objects[validIds[0]]?.meta3d);
    openConvert3dModal({
      doc,
      sourceIds: validIds,
      editingGroupId: isEditingExisting3d ? validIds[0] : null,
      onNotify: notify,
      onConfirm: (res) => {
        if (!res?.groupId) return;
        commitDoc(res.nextDoc, res.label || 'Converter em 3D');
        selectedIds = [res.groupId];
        activeTool = 'select';
        syncAllViews();
        notify(
          isEditingExisting3d
            ? 'Objeto 3D atualizado com sucesso!'
            : 'Objeto convertido em 3D vetorial editável!',
          'success'
        );
      },
    });
  }

  function activateConvert3dTool() {
    const doc = getActiveDoc();
    const convertible = selectedIds.filter((id) => canObjectBeConverted3d(doc.objects[id]));
    if (convertible.length > 0) {
      openConvert3dForIds(convertible);
      return;
    }
    if (activeTool === 'objectCutter') {
      objectCutterSession = null;
      objectCutterAnalysis = null;
    }
    activeTool = 'convert3d';
    renderToolRail();
    syncCanvasAndPanels();
    notify('Conversor 3D ativo: clique em qualquer objeto na prancheta para convertê-lo em 3D.', 'info');
  }

  function openMobileSheet(sheetId) {
    mobileSheet = mobileSheet === sheetId ? null : sheetId;
    renderMobileSheet();
    renderMobileBar();
    renderTopbar();
    renderPropertiesFloating();
  }

  function openOrToggleLiquidGlassForIds(targetIds = selectedIds, { disable = false, focusInspector = true } = {}) {
    const doc = getActiveDoc();
    const validIds = (targetIds || []).filter((id) => canObjectUseLiquidGlass(doc.objects[id]));
    if (validIds.length === 0) {
      notify('Selecione uma forma, caminho, texto, imagem ou grupo para aplicar Liquid Glass.', 'info');
      return;
    }

    const next = cloneDeep(doc);
    let changed = 0;
    validIds.forEach((id) => {
      const o = next.objects[id];
      if (!o) return;
      if (disable) {
        if (o.liquidGlass?.enabled) {
          o.liquidGlass = normalizeLiquidGlassConfig({ ...o.liquidGlass, enabled: false });
          changed++;
        }
      } else if (!o.liquidGlass?.enabled) {
        o.liquidGlass = o.liquidGlass
          ? normalizeLiquidGlassConfig({ ...o.liquidGlass, enabled: true })
          : createLiquidGlassFromPreset('crystal');
        changed++;
      }
    });

    if (changed > 0) {
      commitDoc(next, disable ? 'Remover Liquid Glass do objeto' : 'Aplicar Liquid Glass ao objeto');
      notify(
        disable ? 'Liquid Glass removido do objeto.' : 'Liquid Glass aplicado! Ajuste os parâmetros ópticos em Aparência.',
        'success'
      );
    }

    if (!disable && focusInspector) {
      propertiesPanel.setCategory('aparencia');
      if (device === 'mobile') {
        if (mobileSheet !== 'propriedades') {
          openMobileSheet('propriedades');
        } else {
          renderMobileSheet();
          renderMobileBar();
          renderTopbar();
          renderPropertiesFloating();
        }
      } else {
        prefs = { ...prefs, rightCollapsed: false, showRightDock: true };
        savePreferences(prefs);
        syncLayoutShell();
        syncCanvasAndPanels();
      }
    }
  }

  function quickCreateObject(kind) {
    const doc = getActiveDoc();
    const art = doc.artboards.find((a) => a.id === doc.activeArtboardId) ?? doc.artboards[0];
    const cx = art.x + art.width / 2 - 120;
    const cy = art.y + art.height / 2 - 80;
    const next = cloneDeep(doc);
    const layer = next.layers.find((l) => l.id === next.activeLayerId) ?? next.layers[0];
    const obj =
      kind === 'text'
        ? createTextObject(art.id, layer.id, cx, cy, 'Novo Texto', 320, 80)
        : createShapeObject(kind, art.id, layer.id, cx, cy, 240, 240);
    if (obj.kind === 'text') fitTextObjectBounds(obj);
    next.objects[obj.id] = obj;
    layer.objectIds.push(obj.id);
    commitDoc(next, `Adicionar ${obj.name}`);
    selectedIds = [obj.id];
    activeTool = 'select';
    mobileSheet = null;
    syncAllViews();
  }

  function toggleRectToolShortcut() {
    if (textEdit) {
      svgCanvas.flushTypingCommit();
      textEdit = null;
    }
    const nextTool = activeTool === 'rect' ? 'select' : 'rect';
    if (activeTool === 'objectCutter') {
      objectCutterSession = null;
      objectCutterAnalysis = null;
    }
    if (activeTool === 'shapeBuilder') {
      shapeBuilderAnalysis = null;
      shapeBuilderKey = '';
      shapeBuilderDocRef = null;
    }
    if (activeTool === 'blend') {
      blendPreview = null;
      blendKey = '';
      blendDocRef = null;
    }
    if (activeTool === 'objectsOnPath') {
      oopPreview = null;
      oopKey = '';
      oopDocRef = null;
      oopEditingGroupId = null;
      oopPathId = null;
      resetObjectsOnPathPopover();
    }
    if (activeTool === 'symmetry') {
      symmetryActiveHandle = null;
      svgCanvas.setSymmetrySnapGuides([], []);
    }
    if (activeTool === 'envelopeDistort') {
      envelopePreview = null;
      envelopeKey = '';
      envelopeSelKey = '';
      envelopeDocRef = null;
    }
    if (activeTool === 'pathEraser') {
      eraserLastCursorPt = null;
      svgCanvas.setPathEraserOverlay(null);
    }
    if (activeTool === 'livePaint') {
      svgCanvas.setLivePaintPreviewCells([]);
    }
    if (activeTool === 'widthTool') {
      widthToolHoverPt = null;
      widthToolSelectedPointIdx = -1;
      svgCanvas.setWidthToolOverlay(null);
    }
    activeTool = nextTool;
    mobileSheet = null;
    renderToolRail();
    renderMobileBar();
    syncCanvasAndPanels();
    showSelectedToolToast(nextTool);
  }

  function renderRectQuickFab() {
    rectFabHost.innerHTML = '';
    const isMobile = device === 'mobile';
    if (isMobile && (mobileSheet || activeTool === 'objectCutter' || activeTool === 'pathfinder')) {
      return;
    }
    const isRectActive = activeTool === 'rect';

    const btn = el(
      'button',
      {
        type: 'button',
        className: isMobile ? 'rect-fab-shortcut is-mobile' : 'rect-fab-shortcut',
        'data-active': String(isRectActive),
        'aria-pressed': String(isRectActive),
        'aria-label': 'Ferramenta Retângulo',
        title: isRectActive
          ? 'Retângulo ativo — arraste no canvas (Shift para quadrado) · clique para voltar à Seleção'
          : 'Atalho da ferramenta Retângulo (M) — arraste no canvas (Shift para quadrado)',
        onClick: toggleRectToolShortcut,
      },
      [
        icon('rect', isMobile ? 19 : 16),
        ...(isMobile ? [] : [el('span', {}, 'Retângulo')]),
      ]
    );

    rectFabHost.appendChild(btn);
  }

  function applyPatternToSelection(pattern, { forceCreateRect = false, label = null } = {}) {
    const pat = normalizePattern(cloneDeep(pattern));
    const doc = getActiveDoc();
    const next = cloneDeep(doc);
    if (!next.patterns) next.patterns = {};
    next.patterns[pat.id] = pat;

    let appliedCount = 0;
    if (!forceCreateRect && selectedIds.length > 0) {
      selectedIds.forEach((oid) => {
        const obj = next.objects[oid];
        if (!obj || obj.kind === 'group') return;
        if (!obj.fill) return;
        obj.fill.type = 'pattern';
        obj.fill.patternId = pat.id;
        obj.fill.patternSnapshot = cloneDeep(pat);
        if (!obj.fill.patternInstance) obj.fill.patternInstance = createDefaultPatternInstance();
        appliedCount++;
      });
    }

    if (appliedCount === 0) {
      const art = next.artboards.find((a) => a.id === next.activeArtboardId) ?? next.artboards[0];
      const layer = next.layers.find((l) => l.id === next.activeLayerId) ?? next.layers[0];
      const rect = createShapeObject('rect', art.id, layer.id, art.x + art.width / 2 - 160, art.y + art.height / 2 - 160, 320, 320, `Pattern: ${pat.name}`);
      rect.fill.type = 'pattern';
      rect.fill.patternId = pat.id;
      rect.fill.patternSnapshot = cloneDeep(pat);
      rect.fill.patternInstance = createDefaultPatternInstance();
      next.objects[rect.id] = rect;
      layer.objectIds.push(rect.id);
      selectedIds = [rect.id];
    }

    commitDoc(next, label || `Aplicar Pattern "${pat.name}"`);
    notify(`Pattern "${pat.name}" aplicado!`, 'success');
  }

  function saveEditedPatternToDoc(editedPat, { applyToSelection = false, createSampleIfNoTarget = false } = {}) {
    const pat = normalizePattern(cloneDeep(editedPat));
    const doc = getActiveDoc();
    const next = cloneDeep(doc);
    if (!next.patterns) next.patterns = {};
    next.patterns[pat.id] = pat;

    let linkedCount = 0;
    Object.values(next.objects).forEach((obj) => {
      if (obj.fill?.type === 'pattern' && obj.fill.patternId === pat.id) {
        obj.fill.patternSnapshot = cloneDeep(pat);
        linkedCount++;
      }
    });

    if (applyToSelection && selectedIds.length > 0) {
      selectedIds.forEach((oid) => {
        const obj = next.objects[oid];
        if (!obj || obj.kind === 'group' || !obj.fill) return;
        obj.fill.type = 'pattern';
        obj.fill.patternId = pat.id;
        obj.fill.patternSnapshot = cloneDeep(pat);
        if (!obj.fill.patternInstance) obj.fill.patternInstance = createDefaultPatternInstance();
        linkedCount++;
      });
    } else if (createSampleIfNoTarget && linkedCount === 0) {
      const art = next.artboards.find((a) => a.id === next.activeArtboardId) ?? next.artboards[0];
      const layer = next.layers.find((l) => l.id === next.activeLayerId) ?? next.layers[0];
      const rect = createShapeObject('rect', art.id, layer.id, art.x + art.width / 2 - 170, art.y + art.height / 2 - 170, 340, 340, `Pattern: ${pat.name}`);
      rect.fill.type = 'pattern';
      rect.fill.patternId = pat.id;
      rect.fill.patternSnapshot = cloneDeep(pat);
      rect.fill.patternInstance = createDefaultPatternInstance();
      next.objects[rect.id] = rect;
      layer.objectIds.push(rect.id);
      selectedIds = [rect.id];
    }

    commitDoc(next, `Editar Pattern "${pat.name}"`);
    notify(`Pattern "${pat.name}" atualizado em todas as instâncias!`, 'success');
  }

  function openPatternEditorById(patternId) {
    const doc = getActiveDoc();
    const existing = doc.patterns?.[patternId];
    const targetPat = existing ? cloneDeep(existing) : createDefaultPattern({ id: patternId || createId('pat'), name: 'Pattern Personalizado' });
    openPatternEditorModal({
      pattern: targetPat,
      onNotify: (msg) => notify(msg, 'info'),
      onApply: (edited) => saveEditedPatternToDoc(edited, { applyToSelection: !existing && selectedIds.length > 0, createSampleIfNoTarget: true }),
    });
  }

  function openPatternEditorForSelection({ applyToSelection = false } = {}) {
    const doc = getActiveDoc();
    const pat = selectedIds.length > 0
      ? createPatternFromObjects(doc, selectedIds, 'Pattern da Seleção')
      : createDefaultPattern({ name: 'Novo Pattern' });
    openPatternEditorModal({
      pattern: pat,
      onNotify: (msg) => notify(msg, 'info'),
      onApply: (edited) => saveEditedPatternToDoc(edited, {
        applyToSelection,
        createSampleIfNoTarget: !applyToSelection,
      }),
    });
  }

  function openPatternLibrary(initialTab = 'library') {
    const doc = getActiveDoc();
    openPatternLibraryModal({
      doc,
      initialTab,
      hasSelection: selectedIds.length > 0,
      onNotify: (msg) => notify(msg, 'info'),
      onApplyPattern: (pat) => applyPatternToSelection(pat),
      onEditPattern: (pat) => {
        openPatternEditorModal({
          pattern: pat,
          onNotify: (msg) => notify(msg, 'info'),
          onApply: (edited) => saveEditedPatternToDoc(edited, {
            applyToSelection: selectedIds.length > 0,
            createSampleIfNoTarget: true,
          }),
        });
      },
      onCreateFromSelection: () => openPatternEditorForSelection({ applyToSelection: false }),
    });
  }

  function unlinkPatternInstance(objectId) {
    const doc = getActiveDoc();
    const obj = doc.objects[objectId];
    if (!obj || obj.fill?.type !== 'pattern' || !obj.fill.patternId) return;
    const orig = doc.patterns?.[obj.fill.patternId] || obj.fill.patternSnapshot;
    if (!orig) return;
    const next = cloneDeep(doc);
    if (!next.patterns) next.patterns = {};
    const copyPat = normalizePattern(cloneDeep(orig));
    copyPat.id = createId('pat');
    copyPat.name = `${orig.name || 'Pattern'} (Cópia)`;
    next.patterns[copyPat.id] = copyPat;
    const target = next.objects[objectId];
    target.fill.patternId = copyPat.id;
    target.fill.patternSnapshot = cloneDeep(copyPat);
    if (!target.fill.patternInstance) target.fill.patternInstance = createDefaultPatternInstance();
    target.fill.patternInstance.linked = false;
    commitDoc(next, 'Desvincular cópia de Pattern');
    notify(`Cópia independente "${copyPat.name}" criada!`, 'success');
  }

  function resolveRichEditTarget() {
    const doc = getActiveDoc();
    if (textEdit?.textId && doc.objects[textEdit.textId]?.kind === 'text') {
      const obj = doc.objects[textEdit.textId];
      const len = (obj.text.content || '').length;
      const s = Math.min(textEdit.anchor, textEdit.focus);
      const e = Math.max(textEdit.anchor, textEdit.focus);
      return { doc, obj, objs: [obj], isEditing: true, s, e, hasRange: e > s };
    }
    const textObjs = (Array.isArray(selectedIds) ? selectedIds : [])
      .map((id) => doc.objects[id])
      .filter((o) => o && o.kind === 'text');
    if (textObjs.length === 0) return null;
    const obj = textObjs[0];
    const len = (obj.text.content || '').length;
    return { doc, obj, objs: textObjs, isEditing: false, s: 0, e: len, hasRange: false };
  }

  function enterTextEdit(textId, anchor = null, focus = null) {
    const doc = getActiveDoc();
    const obj = doc.objects[textId];
    if (!obj || obj.kind !== 'text') return;
    if (textEdit && textEdit.textId !== textId) {
      svgCanvas.flushTypingCommit();
    }
    normalizeTextConfig(obj.text);
    const len = (obj.text.content || '').length;
    const a = anchor == null ? 0 : Math.max(0, Math.min(len, anchor));
    const f = focus == null ? len : Math.max(0, Math.min(len, focus));
    selectedIds = [textId];
    selectedVertexIds = [];
    activeVertexId = null;
    selectedSegmentKeys = [];
    textEdit = { textId, anchor: a, focus: f, pendingStyle: null };
    syncAllViews();
    setTimeout(() => svgCanvas.focusTextInput(), 0);
  }

  function exitTextEdit(flush = true) {
    if (!textEdit) return;
    if (flush) svgCanvas.flushTypingCommit();
    textEdit = null;
    syncAllViews();
  }

  function applyRichStylePatch(patch, label = 'Formatar texto') {
    svgCanvas.flushTypingCommit();
    const target = resolveRichEditTarget();
    if (!target) return;
    const { doc, objs, isEditing, s, e, hasRange } = target;
    if (isEditing && !hasRange) {
      textEdit = {
        ...textEdit,
        pendingStyle: { ...(textEdit.pendingStyle || {}), ...normalizeStylePatch(patch) },
      };
      syncCanvasAndPanels();
      setTimeout(() => svgCanvas.focusTextInput(), 0);
      return;
    }
    const next = cloneDeep(doc);
    objs.forEach((srcObj) => {
      const tObj = next.objects[srcObj.id];
      if (!tObj || tObj.kind !== 'text') return;
      const start = isEditing ? s : 0;
      const end = isEditing ? e : (tObj.text.content || '').length;
      applyStyleToRange(tObj.text, start, end, patch);
      fitTextObjectBounds(tObj);
    });
    commitDoc(next, label, isEditing ? { textEdit: { ...textEdit } } : null);
    if (isEditing) setTimeout(() => svgCanvas.focusTextInput(), 0);
  }

  function applyRichLineHeight(lineHeight) {
    svgCanvas.flushTypingCommit();
    const target = resolveRichEditTarget();
    if (!target) return;
    const val = Math.max(0.6, Math.min(5, Number(lineHeight) || 1.25));
    const next = cloneDeep(target.doc);
    target.objs.forEach((srcObj) => {
      const tObj = next.objects[srcObj.id];
      if (!tObj || tObj.kind !== 'text') return;
      tObj.text.lineHeight = val;
      fitTextObjectBounds(tObj);
    });
    commitDoc(next, 'Ajustar altura da linha', target.isEditing ? { textEdit: { ...textEdit } } : null);
    if (target.isEditing) setTimeout(() => svgCanvas.focusTextInput(), 0);
  }

  function toggleRichStyleProp(prop) {
    const target = resolveRichEditTarget();
    if (!target) return;
    let cur = inspectRangeStyles(target.obj.text, target.s, target.e, target.isEditing ? textEdit.pendingStyle : null).values[prop];
    if (!target.isEditing && target.objs.length > 1) {
      for (let i = 1; i < target.objs.length; i++) {
        const ot = target.objs[i].text;
        const v = inspectRangeStyles(ot, 0, (ot.content || '').length, null).values[prop];
        if (isMixed(v) || Boolean(v) !== Boolean(cur)) {
          cur = '__MIXED__';
          break;
        }
      }
    }
    const nextVal = isMixed(cur) ? true : !Boolean(cur);
    const labels = {
      bold: 'Negrito',
      italic: 'Itálico',
      underline: 'Sublinhado',
      strikethrough: 'Tachado',
      smallCaps: 'Versalete',
    };
    const patch = { [prop]: nextVal };
    if (prop === 'bold') patch.fontWeight = nextVal ? 700 : 400;
    if (prop === 'italic') patch.fontStyle = nextVal ? 'italic' : 'normal';
    applyRichStylePatch(patch, labels[prop] || 'Formatar texto');
  }

  function stepRichFontSize(delta) {
    const target = resolveRichEditTarget();
    if (!target) return;
    const inspected = inspectRangeStyles(target.obj.text, target.s, target.e, target.isEditing ? textEdit.pendingStyle : null);
    const base = isMixed(inspected.values.fontSize) ? (target.obj.text.fontSize || 36) : Number(inspected.values.fontSize || 36);
    const nextSize = Math.max(4, Math.min(10000, Math.round(base + delta)));
    applyRichStylePatch({ fontSize: nextSize }, delta >= 0 ? 'Aumentar fonte' : 'Diminuir fonte');
  }

  function nudgeRichBaseline(delta) {
    const target = resolveRichEditTarget();
    if (!target) return;
    const inspected = inspectRangeStyles(target.obj.text, target.s, target.e, target.isEditing ? textEdit.pendingStyle : null);
    const base = isMixed(inspected.values.baselineShift) ? 0 : Number(inspected.values.baselineShift || 0);
    const nextVal = Math.max(-120, Math.min(120, base + delta));
    applyRichStylePatch({ baselineShift: nextVal }, 'Ajustar linha de base');
  }

  function cycleRichCaseTransform() {
    const target = resolveRichEditTarget();
    if (!target) return;
    const inspected = inspectRangeStyles(target.obj.text, target.s, target.e, target.isEditing ? textEdit.pendingStyle : null);
    const order = ['none', 'uppercase', 'lowercase', 'capitalize'];
    const cur = isMixed(inspected.values.caseTransform) ? 'none' : inspected.values.caseTransform || 'none';
    const nextCase = order[(order.indexOf(cur) + 1) % order.length];
    applyRichStylePatch({ caseTransform: nextCase }, 'Alternar caixa do texto');
  }

  function cycleRichTextAlign() {
    const target = resolveRichEditTarget();
    if (!target) return;
    const order = ['left', 'center', 'right', 'justify'];
    const cur = target.obj.text.align || 'left';
    const nextAlign = order[(order.indexOf(cur) + 1) % order.length];
    const next = cloneDeep(target.doc);
    target.objs.forEach((srcObj) => {
      if (next.objects[srcObj.id]?.kind === 'text') {
        next.objects[srcObj.id].text.align = nextAlign;
      }
    });
    commitDoc(next, 'Alternar alinhamento do texto', target.isEditing ? { textEdit: { ...textEdit } } : null);
    if (target.isEditing) setTimeout(() => svgCanvas.focusTextInput(), 0);
  }

  function clearRichFormatting() {
    svgCanvas.flushTypingCommit();
    const target = resolveRichEditTarget();
    if (!target) return;
    if (target.isEditing && !target.hasRange) {
      textEdit = { ...textEdit, pendingStyle: null };
      syncCanvasAndPanels();
      setTimeout(() => svgCanvas.focusTextInput(), 0);
      return;
    }
    const next = cloneDeep(target.doc);
    target.objs.forEach((srcObj) => {
      const tObj = next.objects[srcObj.id];
      if (!tObj || tObj.kind !== 'text') return;
      const start = target.isEditing ? target.s : 0;
      const end = target.isEditing ? target.e : (tObj.text.content || '').length;
      clearFormattingInRange(tObj.text, start, end);
      fitTextObjectBounds(tObj);
    });
    commitDoc(next, 'Limpar formatação', target.isEditing ? { textEdit: { ...textEdit } } : null);
    if (target.isEditing) setTimeout(() => svgCanvas.focusTextInput(), 0);
  }

  function copyRichFormatting() {
    const target = resolveRichEditTarget();
    if (!target) return;
    copiedRichStyle = copyStyleFromRange(target.obj.text, target.s, target.e, target.isEditing ? textEdit.pendingStyle : null);
    notify('Formatação copiada!', 'success');
    syncCanvasAndPanels();
    if (target.isEditing) setTimeout(() => svgCanvas.focusTextInput(), 0);
  }

  function pasteRichFormatting() {
    if (!copiedRichStyle) return;
    svgCanvas.flushTypingCommit();
    const target = resolveRichEditTarget();
    if (!target) return;
    if (target.isEditing && !target.hasRange) {
      textEdit = { ...textEdit, pendingStyle: { ...copiedRichStyle } };
      syncCanvasAndPanels();
      setTimeout(() => svgCanvas.focusTextInput(), 0);
      return;
    }
    const next = cloneDeep(target.doc);
    target.objs.forEach((srcObj) => {
      const tObj = next.objects[srcObj.id];
      if (!tObj || tObj.kind !== 'text') return;
      const start = target.isEditing ? target.s : 0;
      const end = target.isEditing ? target.e : (tObj.text.content || '').length;
      pasteStyleToRange(tObj.text, start, end, copiedRichStyle);
      fitTextObjectBounds(tObj);
    });
    commitDoc(next, 'Colar estilo nos textos', target.isEditing ? { textEdit: { ...textEdit } } : null);
    if (target.isEditing) setTimeout(() => svgCanvas.focusTextInput(), 0);
  }

  function selectRunStep(dir) {
    const target = resolveRichEditTarget();
    if (!target) return;
    const bounds = getRunBounds(target.obj.text);
    if (bounds.length === 0) return;
    let idx = bounds.findIndex((b) => b.start === target.s && b.end === target.e);
    if (idx < 0) idx = bounds.findIndex((b) => target.s >= b.start && target.s < b.end);
    if (idx < 0) idx = dir >= 0 ? -1 : 0;
    const nextIdx = (idx + dir + bounds.length) % bounds.length;
    const b = bounds[nextIdx];
    enterTextEdit(target.obj.id, b.start, b.end);
  }

  function splitActiveRun() {
    svgCanvas.flushTypingCommit();
    const target = resolveRichEditTarget();
    if (!target) return;
    const next = cloneDeep(target.doc);
    const tObj = next.objects[target.obj.id];
    if (target.hasRange) splitRunByRange(tObj.text, target.s, target.e);
    else if (target.isEditing) splitRunAtOffset(tObj.text, target.s);
    else return;
    commitDoc(next, 'Dividir trecho', target.isEditing ? { textEdit: { ...textEdit } } : null);
    if (target.isEditing) setTimeout(() => svgCanvas.focusTextInput(), 0);
  }

  function mergeActiveRuns() {
    svgCanvas.flushTypingCommit();
    const target = resolveRichEditTarget();
    if (!target) return;
    const next = cloneDeep(target.doc);
    mergeCompatibleRuns(next.objects[target.obj.id].text);
    commitDoc(next, 'Mesclar trechos compatíveis', target.isEditing ? { textEdit: { ...textEdit } } : null);
    if (target.isEditing) setTimeout(() => svgCanvas.focusTextInput(), 0);
  }

  function expandColorTargetIds(doc, rawIds) {
    const out = [];
    const seen = new Set();
    (rawIds || []).forEach((oid) => {
      const rootObj = doc?.objects?.[oid];
      if (!rootObj) return;
      if (rootObj.kind === 'group') {
        getCollectDescendants(doc, oid).forEach((did) => {
          const child = doc.objects[did];
          if (child && child.kind !== 'group' && !seen.has(did)) {
            seen.add(did);
            out.push(did);
          }
        });
      } else if (!seen.has(oid)) {
        seen.add(oid);
        out.push(oid);
      }
    });
    return out;
  }

  function applyColorToTarget(rgbaInput, { target = colorTarget, commit = true, label = 'Aplicar cor', fromEyedropper = false } = {}) {
    const doc = getActiveDoc();
    const { hex, opacity } = normalizeSvgColorAndOpacity(rgbaInput, rgbaInput?.a ?? 1);
    const tKind = target?.kind || 'fill';
    const stopIdx = Math.max(0, Number(target?.stopIndex) || 0);

    if (tKind === 'artboardBg') {
      const next = cloneDeep(doc);
      const art = next.artboards.find((a) => a.id === next.activeArtboardId) ?? next.artboards[0];
      if (!art) return false;
      art.background = hex;
      if (commit) commitDoc(next, 'Cor de fundo da prancheta');
      else liveDoc(next, false);
      return true;
    }

    const rawIds = textEdit?.textId ? [textEdit.textId] : selectedIds;
    if (!rawIds || rawIds.length === 0) return false;

    const next = cloneDeep(doc);
    const ids = expandColorTargetIds(next, rawIds);
    let touched = false;

    ids.forEach((oid) => {
      const obj = next.objects[oid];
      if (!obj) return;

      if (obj.kind === 'text') {
        normalizeTextConfig(obj.text);
        const isEditingThis = Boolean(textEdit && textEdit.textId === obj.id);
        const len = (obj.text.content || '').length;
        const s = isEditingThis ? Math.min(textEdit.anchor, textEdit.focus) : 0;
        const e = isEditingThis ? Math.max(textEdit.anchor, textEdit.focus) : len;

        if (tKind === 'stroke') {
          if (!obj.stroke) obj.stroke = { color: hex, opacity, width: 2 };
          else {
            obj.stroke.color = hex;
            obj.stroke.opacity = opacity;
            if ((obj.stroke.width || 0) <= 0) obj.stroke.width = 2;
          }
          if (fromEyedropper && obj.bindings) obj.bindings.strokeColorVarId = null;
          if (isEditingThis && e > s) applyStyleToRange(obj.text, s, e, { strokeColor: hex });
          touched = true;
          return;
        }
        if (tKind === 'richTextBg') {
          if (isEditingThis && e <= s) {
            textEdit = { ...textEdit, pendingStyle: { ...(textEdit.pendingStyle || {}), backgroundColor: hex } };
          } else {
            applyStyleToRange(obj.text, s, e, { backgroundColor: hex });
          }
          touched = true;
          return;
        }
        if (tKind === 'gradientStop' && obj.text.fillMode === 'gradient' && obj.text.gradientStops?.length) {
          const idx = Math.min(stopIdx, obj.text.gradientStops.length - 1);
          obj.text.gradientStops[idx].color = hex;
          obj.text.gradientStops[idx].opacity = opacity;
          touched = true;
          return;
        }
        if (isEditingThis && e <= s) {
          textEdit = { ...textEdit, pendingStyle: { ...(textEdit.pendingStyle || {}), color: hex, opacity } };
        } else {
          const fullText = !isEditingThis || (s === 0 && e === len);
          if (fromEyedropper && fullText && obj.text.fillMode === 'gradient') {
            obj.text.fillMode = 'solid';
          }
          applyStyleToRange(obj.text, s, e, { color: hex, opacity });
          if (fullText) {
            obj.text.color = hex;
            if (obj.fill) {
              if (fromEyedropper) obj.fill.type = 'solid';
              obj.fill.color = hex;
              obj.fill.opacity = opacity;
            }
            if (fromEyedropper && obj.bindings) obj.bindings.fillColorVarId = null;
          }
        }
        touched = true;
        return;
      }

      if (tKind === 'stroke') {
        if (!obj.stroke) obj.stroke = { color: hex, opacity, width: 2 };
        else {
          obj.stroke.color = hex;
          obj.stroke.opacity = opacity;
          if ((obj.stroke.width || 0) <= 0) obj.stroke.width = 2;
        }
        if (fromEyedropper && obj.bindings) obj.bindings.strokeColorVarId = null;
        touched = true;
      } else if (tKind === 'gradientStop' && obj.fill?.gradientStops?.length) {
        const idx = Math.min(stopIdx, obj.fill.gradientStops.length - 1);
        obj.fill.gradientStops[idx].color = hex;
        obj.fill.gradientStops[idx].opacity = opacity;
        touched = true;
      } else if (tKind === 'patternColor' && obj.fill) {
        obj.fill.patternColor = hex;
        obj.fill.opacity = opacity;
        touched = true;
      } else if (tKind === 'patternBg' && obj.fill) {
        obj.fill.patternBg = hex;
        obj.fill.opacity = opacity;
        touched = true;
      } else if (obj.fill) {
        if (fromEyedropper) {
          obj.fill.type = 'solid';
          obj.fill.color = hex;
          obj.fill.opacity = opacity;
          if (obj.bindings) obj.bindings.fillColorVarId = null;
        } else {
          if (obj.fill.type === 'none') obj.fill.type = 'solid';
          if (obj.fill.type === 'linear' || obj.fill.type === 'radial') {
            if (obj.fill.gradientStops?.length) {
              const idx = Math.min(stopIdx, obj.fill.gradientStops.length - 1);
              obj.fill.gradientStops[idx].color = hex;
              obj.fill.gradientStops[idx].opacity = opacity;
            }
          } else if (obj.fill.type === 'pattern') {
            obj.fill.patternColor = hex;
            obj.fill.opacity = opacity;
          } else {
            obj.fill.color = hex;
            obj.fill.opacity = opacity;
          }
        }
        touched = true;
      }
    });

    if (!touched) return false;
    if (commit) {
      commitDoc(next, label, textEdit ? { textEdit: { ...textEdit } } : null);
      if (textEdit) setTimeout(() => svgCanvas.focusTextInput(), 0);
    } else {
      liveDoc(next, false);
    }
    return true;
  }

  function swapFillStroke() {
    const doc = getActiveDoc();
    if (selectedIds.length === 0) {
      notify('Selecione um objeto para inverter preenchimento e contorno.', 'info');
      return;
    }
    const next = cloneDeep(doc);
    let swapped = false;
    selectedIds.forEach((oid) => {
      const obj = next.objects[oid];
      if (!obj || !obj.fill || !obj.stroke) return;
      const prevFillColor = obj.fill.color || '#8B5CF6';
      const prevFillOp = obj.fill.opacity ?? 1;
      const prevStrokeColor = obj.stroke.color || '#FFFFFF';
      const prevStrokeOp = obj.stroke.opacity ?? 1;
      if (obj.fill.type === 'none') obj.fill.type = 'solid';
      obj.fill.color = prevStrokeColor;
      obj.fill.opacity = prevStrokeOp;
      obj.stroke.color = prevFillColor;
      obj.stroke.opacity = prevFillOp;
      if ((obj.stroke.width || 0) <= 0) obj.stroke.width = 2;
      if (obj.kind === 'text') {
        normalizeTextConfig(obj.text);
        obj.text.color = prevStrokeColor;
        applyStyleToRange(obj.text, 0, (obj.text.content || '').length, { color: prevStrokeColor, strokeColor: prevFillColor });
      }
      swapped = true;
    });
    if (swapped) {
      commitDoc(next, 'Inverter preenchimento e contorno');
    }
  }

  function updateEyedropperConfig(patch) {
    eyedropperConfig = { ...eyedropperConfig, ...patch };
    prefs = { ...prefs, eyedropperConfig };
    savePreferences(prefs);
    svgCanvas.update({ eyedropperConfig });
    renderNodeContextBar();
  }

  function handleEyedropperSample(sample, commit = false) {
    if (!sample?.rgba) return;
    lastCapturedSample = sample;

    const hexDisp = formatHex(sample.rgba, {
      includeHash: prefs.hexIncludeHash !== false,
      includeAlpha: (sample.rgba.a ?? 1) < 0.999,
    });

    const recordHistory = () => {
      if (!commit) return;
      propertiesPanel.pushColorHistory(sample.rgba);
      mobileColorPicker.pushHistoryColor(sample.rgba);
    };

    if (
      eyedropperConfig.smartProperty === 'both' &&
      sample.fillProp &&
      sample.strokeProp &&
      selectedIds.length > 0
    ) {
      const next = cloneDeep(getActiveDoc());
      const ids = expandColorTargetIds(next, selectedIds);
      const fNorm = normalizeSvgColorAndOpacity(sample.fillProp.rgba, sample.fillProp.rgba.a ?? 1);
      const sNorm = normalizeSvgColorAndOpacity(sample.strokeProp.rgba, sample.strokeProp.rgba.a ?? 1);
      let touched = false;
      ids.forEach((oid) => {
        const obj = next.objects[oid];
        if (!obj) return;
        if (obj.fill) {
          obj.fill.type = 'solid';
          obj.fill.color = fNorm.hex;
          obj.fill.opacity = fNorm.opacity;
          if (obj.bindings) obj.bindings.fillColorVarId = null;
          touched = true;
        }
        if (obj.stroke) {
          obj.stroke.color = sNorm.hex;
          obj.stroke.opacity = sNorm.opacity;
          if ((obj.stroke.width || 0) <= 0) obj.stroke.width = 2;
          if (obj.bindings) obj.bindings.strokeColorVarId = null;
          touched = true;
        }
        if (obj.kind === 'text') {
          normalizeTextConfig(obj.text);
          if (obj.text.fillMode === 'gradient') obj.text.fillMode = 'solid';
          obj.text.color = fNorm.hex;
          applyStyleToRange(obj.text, 0, (obj.text.content || '').length, { color: fNorm.hex, strokeColor: sNorm.hex });
          touched = true;
        }
      });
      if (commit) {
        if (touched) {
          commitDoc(next, 'Capturar preenchimento e contorno');
          notify(`Preenchimento e contorno capturados de ${sample.objectName || 'objeto'}!`, 'success');
        } else {
          notify(`Cor ${hexDisp} capturada (objeto selecionado não aceita cor).`, 'info');
        }
        recordHistory();
      } else {
        if (touched) liveDoc(next, false);
        renderNodeContextBar();
      }
      return;
    }

    const applyTargetKind =
      eyedropperConfig.applyTarget === 'gradientStop'
        ? 'gradientStop'
        : eyedropperConfig.applyTarget || colorTarget.kind || 'fill';
    const nextTarget = {
      kind: applyTargetKind,
      stopIndex: colorTarget.stopIndex || 0,
    };

    if (selectedIds.length > 0 || textEdit || nextTarget.kind === 'artboardBg') {
      colorTarget = nextTarget;
      const applied = applyColorToTarget(sample.rgba, {
        target: nextTarget,
        commit,
        label: `Conta-Gotas (${hexDisp})`,
        fromEyedropper: true,
      });
      if (commit) {
        recordHistory();
        if (applied) {
          notify(`Cor ${hexDisp} capturada e aplicada!`, 'success');
        } else {
          notify(`Cor ${hexDisp} capturada (objeto selecionado não aceita cor).`, 'info');
        }
      } else {
        renderNodeContextBar();
      }
    } else if (commit) {
      recordHistory();
      notify(`Cor ${hexDisp} capturada (${sample.sourceLabel || 'Conta-Gotas'}).`, 'info');
      renderNodeContextBar();
      renderPropertiesFloating();
    } else {
      renderNodeContextBar();
    }
  }

  function handleExtractPalette(opts) {
    return extractDominantColors(getActiveDoc(), {
      ...opts,
      selectedIds,
      compositeSampler: svgCanvas.getCompositeSampler?.(),
    });
  }

  function openColorIdentifyForSelection(targetId = null) {
    const doc = getActiveDoc();
    const id = targetId || selectedIds[0];
    const targetObj = id ? doc?.objects?.[id] : null;
    if (!targetObj) {
      notify('Selecione uma imagem ou objeto para identificar as cores.', 'warning');
      return;
    }
    openColorIdentifyModal({
      doc,
      targetObj,
      hexIncludeHash: prefs.hexIncludeHash !== false,
      onApplyColor: (rgba, kind) => {
        applyColorToTarget(rgba, {
          target: { kind: kind === 'stroke' ? 'stroke' : 'fill', stopIndex: 0 },
          commit: true,
          label: `Aplicar cor identificada (${kind === 'stroke' ? 'Contorno' : 'Preenchimento'})`,
        });
      },
      onSavedPalette: () => {
        propertiesPanel.reloadColorStore?.();
        mobileColorPicker.reloadColorStore?.();
      },
      onNotify: notify,
    });
  }

  function renderObjectCutterFloatingPanel() {
    ocPanelHost.innerHTML = '';
    if (activeTool !== 'objectCutter') return;
    const panel = buildObjectCutterFloatingPanel({
      activeTool,
      session: objectCutterSession,
      config: objectCutterConfig,
      analysis: objectCutterAnalysis,
      isMobile: device === 'mobile',
      onUpdateConfig: (patch) => {
        objectCutterConfig = { ...objectCutterConfig, ...patch };
        svgCanvas.update({ objectCutterConfig, objectCutterSession });
        renderObjectCutterFloatingPanel();
      },
      onRequestPickCutter: (enablePick) => {
        if (!objectCutterSession) {
          objectCutterSession = { cutterId: null, pickMode: true, liveOverrides: { transforms: {}, objects: {} } };
        } else {
          const nextPick = objectCutterSession.cutterId ? Boolean(enablePick) : true;
          objectCutterSession = { ...objectCutterSession, pickMode: nextPick };
        }
        svgCanvas.update({ objectCutterSession });
        renderObjectCutterFloatingPanel();
      },
      onConfirm: () => confirmObjectCutter(),
      onCancel: () => cancelObjectCutter(),
    });
    if (panel) ocPanelHost.appendChild(panel);
  }

  function runPathfinderAction(op) {
    const activeDoc = getActiveDoc();
    const res = executePathfinderOperation(activeDoc, selectedIds, op, pathfinderConfig);
    if (!res.ok) {
      notify(res.message || 'Não foi possível executar o Pathfinder.', 'warning');
      return;
    }
    commitDoc(res.nextDoc, `Pathfinder: ${res.label}`);
    if (res.selectedIds && res.selectedIds.length > 0) {
      selectedIds = res.selectedIds;
    }
    syncAllViews();
    if (res.message) notify(res.message, 'success');
  }

  function openPathfinderTool() {
    if (textEdit) {
      svgCanvas.flushTypingCommit();
      textEdit = null;
    }
    if (activeTool === 'objectCutter') {
      objectCutterSession = null;
      objectCutterAnalysis = null;
    }
    activeTool = 'pathfinder';
    if (device === 'mobile') mobileSheet = null;
    syncAllViews();
  }

  function renderPathfinderFloatingPanel() {
    pfPanelHost.innerHTML = '';
    if (activeTool !== 'pathfinder') return;
    const panel = buildPathfinderFloatingPanel({
      visible: true,
      doc: getActiveDoc(),
      selectedIds,
      config: pathfinderConfig,
      isMobile: device === 'mobile',
      onUpdateConfig: (patch) => {
        pathfinderConfig = { ...pathfinderConfig, ...patch };
        renderPathfinderFloatingPanel();
        propertiesPanel.update({ pathfinderConfig });
      },
      onExecuteOp: (op) => runPathfinderAction(op),
      onClose: () => {
        activeTool = 'select';
        syncAllViews();
      },
    });
    if (panel) pfPanelHost.appendChild(panel);
  }

  function syncNeuralShapeOverlay() {
    if (neuralAnalysis?.reference) {
      svgCanvas.setNeuralShapeOverlay({
        mode: 'similarity',
        reference: neuralAnalysis.reference,
        matches: neuralAnalysis.matches || [],
      });
    } else if (neuralScan?.items?.length) {
      svgCanvas.setNeuralShapeOverlay({
        mode: 'scan',
        items: neuralScan.items,
      });
    } else {
      svgCanvas.setNeuralShapeOverlay(null);
    }
  }

  function ensureNeuralReady() {
    if (!neuralModelMeta) {
      const m = ensureNeuralModel();
      neuralModelMeta = { ...m.meta };
    }
    return neuralModelMeta;
  }

  function clearNeuralShapeState(rerender = true) {
    neuralRefId = null;
    neuralAnalysis = null;
    neuralScan = null;
    svgCanvas?.setNeuralShapeOverlay?.(null);
    if (rerender) {
      renderNeuralShapeFloatingPanel();
      if (device === 'mobile' && mobileSheet === 'formas') renderMobileSheet();
    }
  }

  function getNeuralScopeArtboardId(doc) {
    if (neuralScope === 'all') return null;
    return doc?.activeArtboardId || doc?.artboards?.[0]?.id || null;
  }

  function enrichNeuralAnalysis(doc, res) {
    if (!res) return res;
    const artNameMap = new Map((doc?.artboards || []).map((a) => [a.id, a.name || a.id]));
    const matches = (res.matches || []).map((m) => ({
      ...m,
      artboardName: m.artboardId ? artNameMap.get(m.artboardId) || '' : '',
    }));
    return { ...res, matches };
  }

  function refreshNeuralResults(rerender = true) {
    const doc = getActiveDoc();
    const artboardId = getNeuralScopeArtboardId(doc);
    if (neuralRefId) {
      neuralAnalysis = enrichNeuralAnalysis(
        doc,
        findSimilarShapes(doc, neuralRefId, { minSimilarity: neuralMinSimilarity, artboardId })
      );
    }
    if (neuralScan) {
      neuralScan = scanAllShapes(doc, { artboardId });
    }
    syncNeuralShapeOverlay();
    if (rerender) {
      renderNeuralShapeFloatingPanel();
      if (device === 'mobile' && mobileSheet === 'formas') renderMobileSheet();
    }
  }

  function analyzeNeuralReference(objId) {
    if (!objId) return;
    ensureNeuralReady();
    const doc = getActiveDoc();
    let targetId = objId;
    const obj = doc?.objects?.[targetId];
    if (obj?.kind === 'group') {
      const contours = collectDocumentContours(doc);
      const child = contours.find((c) => c.parentGroupId === obj.id);
      if (child) targetId = child.id;
    }
    const artboardId = getNeuralScopeArtboardId(doc);
    const res = enrichNeuralAnalysis(
      doc,
      findSimilarShapes(doc, targetId, { minSimilarity: neuralMinSimilarity, artboardId })
    );
    if (!res.reference) {
      notify('Selecione uma forma ou caminho vetorial válido.', 'info');
      return;
    }
    neuralRefId = targetId;
    neuralAnalysis = res;
    syncNeuralShapeOverlay();
    renderNeuralShapeFloatingPanel();
    if (device === 'mobile' && mobileSheet === 'formas') renderMobileSheet();
  }

  function runNeuralScanAll() {
    ensureNeuralReady();
    const doc = getActiveDoc();
    const artboardId = getNeuralScopeArtboardId(doc);
    neuralRefId = null;
    neuralAnalysis = null;
    neuralScan = scanAllShapes(doc, { artboardId });
    syncNeuralShapeOverlay();
    renderNeuralShapeFloatingPanel();
    if (device === 'mobile' && mobileSheet === 'formas') renderMobileSheet();
    if (neuralScan.total === 0) {
      notify(
        neuralScope === 'all'
          ? 'Nenhuma forma vetorial visível encontrada nas pranchetas.'
          : 'Nenhuma forma vetorial visível encontrada na prancheta atual.',
        'info'
      );
    } else {
      const where = neuralScope === 'all' ? 'em todas as pranchetas' : 'na prancheta atual';
      notify(`${neuralScan.total} forma${neuralScan.total > 1 ? 's' : ''} identificada${neuralScan.total > 1 ? 's' : ''} ${where}.`, 'success');
    }
  }

  function runNeuralRetrain() {
    if (neuralIsTraining) return;
    neuralIsTraining = true;
    renderNeuralShapeFloatingPanel();
    if (device === 'mobile' && mobileSheet === 'formas') renderMobileSheet();
    window.setTimeout(() => {
      try {
        neuralModelMeta = retrainNeuralModel();
        refreshNeuralResults(false);
        notify(`Rede retreinada! Acurácia: ${(neuralModelMeta.accuracy * 100).toFixed(1)}%`, 'success');
      } finally {
        neuralIsTraining = false;
        renderNeuralShapeFloatingPanel();
        if (device === 'mobile' && mobileSheet === 'formas') renderMobileSheet();
      }
    }, 30);
  }

  function focusNeuralObjects(ids, pad = null) {
    const doc = getActiveDoc();
    const bbox = computeObjectsCombinedBBox(doc, ids);
    if (!bbox) return;
    const vp = getViewportDimensions();
    const fitVp = computeSmartFitViewport({
      bbox,
      viewportWidth: vp.width,
      viewportHeight: vp.height,
      padding: pad ?? (device === 'mobile' ? 42 : 76),
      minZoom: MIN_ZOOM,
      maxZoom: 4,
    });
    applyViewportWithHistory(fitVp, { recordHistory: true });
  }

  function stepNeuralFocus(delta) {
    const ref = neuralAnalysis?.reference;
    if (!ref) return;
    const navIds = [ref.id, ...(neuralAnalysis.matches || []).map((m) => m.id)];
    if (!navIds.length) return;
    neuralFocusIndex = (neuralFocusIndex + delta + navIds.length) % navIds.length;
    const targetId = navIds[neuralFocusIndex];
    selectedIds = [targetId];
    focusNeuralObjects([targetId], device === 'mobile' ? 68 : 110);
    renderNeuralShapeFloatingPanel();
    if (device === 'mobile' && mobileSheet === 'formas') renderMobileSheet();
    syncCanvasAndPanels();
  }

  function handleNeuralBatchAction(actionId, payload = null) {
    const doc = getActiveDoc();
    const ref = neuralAnalysis?.reference;
    if (!doc || !ref) return;
    const refId = ref.id;
    const matchIds = (neuralAnalysis.matches || []).map((m) => m.id);
    const allIds = [refId, ...matchIds];
    const baseName = ref.label || 'Forma';
    const pluralName = ref.plural || 'Formas Semelhantes';

    const applyResult = (res, { clearAnalysis = false, updateRefId = null, refresh = true } = {}) => {
      if (!res?.ok) {
        if (res?.message) notify(res.message, 'info');
        return;
      }
      if (res.nextDoc) {
        commitDoc(res.nextDoc, res.label || 'Ação em formas semelhantes');
      }
      if (Array.isArray(res.selectedIds)) {
        selectedIds = res.selectedIds;
      }
      if (clearAnalysis) {
        clearNeuralShapeState(false);
      } else if (updateRefId) {
        neuralRefId = updateRefId;
      }
      if (refresh && !clearAnalysis && neuralRefId) {
        refreshNeuralResults(false);
      }
      syncAllViews();
      if (res.message) notify(res.message, 'success');
    };

    if (actionId === 'copyStyle') {
      applyResult(copyStyleFromReference(doc, refId, matchIds));
      return;
    }
    if (actionId === 'quickStyle') {
      applyResult(applyQuickBatchStyle(doc, allIds, payload || {}));
      return;
    }
    if (actionId === 'replaceWithRef') {
      const res = replaceWithReference(doc, refId, matchIds, neuralReplaceOptions);
      applyResult(res);
      return;
    }
    if (actionId === 'convertToSymbol') {
      const res = convertSimilarToSymbol(doc, refId, matchIds, baseName);
      applyResult(res, { clearAnalysis: true });
      return;
    }
    if (actionId === 'normalizeSize') {
      applyResult(normalizeSizeToReference(doc, refId, matchIds, payload || 'both'));
      return;
    }
    if (actionId === 'group') {
      const res = groupSimilarShapes(doc, allIds, `${pluralName} (${allIds.length})`);
      applyResult(res, { refresh: true });
      return;
    }
    if (actionId === 'moveToNewLayer') {
      const res = moveSimilarToNewLayer(doc, allIds, `${pluralName} (${allIds.length})`, ref.color || '#38BDF8');
      applyResult(res, { refresh: true });
      return;
    }
    if (actionId === 'renameSeq') {
      applyResult(renameSimilarSequentially(doc, allIds, baseName));
      return;
    }
    if (actionId === 'hide') {
      applyResult(setBatchVisibility(doc, allIds, false), { clearAnalysis: true });
      return;
    }
    if (actionId === 'show') {
      applyResult(setBatchVisibility(doc, allIds, true));
      return;
    }
    if (actionId === 'lock') {
      applyResult(setBatchLocked(doc, allIds, true));
      return;
    }
    if (actionId === 'unlock') {
      applyResult(setBatchLocked(doc, allIds, false));
      return;
    }
    if (actionId === 'align') {
      applyResult(alignOrDistributeSimilar(doc, allIds, payload, refId));
      return;
    }
    if (actionId === 'boolean') {
      const res = booleanCombineSimilar(doc, allIds, payload || 'unite');
      applyResult(res, { clearAnalysis: true });
      return;
    }
    if (actionId === 'deleteMatches') {
      const res = deleteSimilarKeepReference(doc, matchIds);
      selectedIds = [refId];
      applyResult(res, { refresh: true });
      return;
    }
    if (actionId === 'propagateArtboards') {
      applyResult(propagateReferenceEdit(doc, refId, matchIds));
      return;
    }
    if (actionId === 'exportSvg' || actionId === 'exportPng') {
      const fmt = actionId === 'exportPng' ? 'png' : 'svg';
      notify(`Exportando ${allIds.length} forma${allIds.length !== 1 ? 's' : ''} em ${fmt.toUpperCase()}...`, 'info');
      exportSimilarObjects(doc, allIds, fmt, baseName.toLowerCase())
        .then((res) => {
          if (res?.message) notify(res.message, res.ok ? 'success' : 'error');
        })
        .catch(() => {
          notify('Não foi possível exportar as formas selecionadas.', 'error');
        });
    }
  }

  function buildNeuralPanelElement(embedded = false) {
    const doc = getActiveDoc();
    const arts = Array.isArray(doc?.artboards) ? doc.artboards : [];
    const activeArt = arts.find((a) => a.id === doc?.activeArtboardId) || arts[0] || null;
    return buildNeuralShapePanel({
      visible: true,
      embedded,
      isMobile: device === 'mobile',
      analysis: neuralAnalysis,
      scan: neuralScan,
      minSimilarity: neuralMinSimilarity,
      scope: neuralScope,
      activeArtboardName: activeArt?.name || '',
      artboardCount: Math.max(1, arts.length),
      modelMeta: neuralModelMeta,
      isTraining: neuralIsTraining,
      focusIndex: neuralFocusIndex,
      replaceOptions: neuralReplaceOptions,
      openActionGroups: neuralOpenActionGroups,
      onToggleActionGroup: (gid) => {
        if (neuralOpenActionGroups.has(gid)) neuralOpenActionGroups.delete(gid);
        else neuralOpenActionGroups.add(gid);
        renderNeuralShapeFloatingPanel();
        if (device === 'mobile' && mobileSheet === 'formas') renderMobileSheet();
      },
      onChangeReplaceOptions: (patch) => {
        neuralReplaceOptions = { ...neuralReplaceOptions, ...(patch || {}) };
        renderNeuralShapeFloatingPanel();
        if (device === 'mobile' && mobileSheet === 'formas') renderMobileSheet();
      },
      onFocusPrev: () => stepNeuralFocus(-1),
      onFocusNext: () => stepNeuralFocus(1),
      onFocusAll: () => {
        const ref = neuralAnalysis?.reference;
        if (!ref) return;
        const allIds = [ref.id, ...(neuralAnalysis.matches || []).map((m) => m.id)];
        focusNeuralObjects(allIds);
      },
      onRunAction: (actionId, payload) => handleNeuralBatchAction(actionId, payload),
      onChangeScope: (nextScope) => {
        if (nextScope !== 'active' && nextScope !== 'all') return;
        if (neuralScope === nextScope) return;
        neuralScope = nextScope;
        neuralFocusIndex = 0;
        if (neuralRefId || neuralScan) {
          refreshNeuralResults(true);
        } else {
          renderNeuralShapeFloatingPanel();
          if (device === 'mobile' && mobileSheet === 'formas') renderMobileSheet();
        }
      },
      onChangeMinSimilarity: (val) => {
        neuralMinSimilarity = val;
        neuralFocusIndex = 0;
        if (neuralRefId) {
          const curDoc = getActiveDoc();
          neuralAnalysis = enrichNeuralAnalysis(
            curDoc,
            findSimilarShapes(curDoc, neuralRefId, {
              minSimilarity: neuralMinSimilarity,
              artboardId: getNeuralScopeArtboardId(curDoc),
            })
          );
          syncNeuralShapeOverlay();
          renderNeuralShapeFloatingPanel();
          if (device === 'mobile' && mobileSheet === 'formas') renderMobileSheet();
        }
      },
      onSelectIds: (ids) => {
        applySelectedIds(ids);
        notify(`${ids.length} forma${ids.length !== 1 ? 's' : ''} selecionada${ids.length !== 1 ? 's' : ''}.`, 'success');
      },
      onSelectReference: (id) => {
        selectedIds = [id];
        neuralFocusIndex = 0;
        analyzeNeuralReference(id);
        syncCanvasAndPanels();
      },
      onClear: () => {
        neuralFocusIndex = 0;
        clearNeuralShapeState(true);
      },
      onScanAll: () => runNeuralScanAll(),
      onSelectCategory: (cat) => {
        if (!cat?.ids?.length) return;
        applySelectedIds(cat.ids);
        notify(`${cat.count} ${cat.plural.toLowerCase()} selecionada${cat.count !== 1 ? 's' : ''}.`, 'success');
      },
      onRetrain: () => runNeuralRetrain(),
      onClose: () => {
        neuralFocusIndex = 0;
        clearNeuralShapeState(false);
        activeTool = 'select';
        if (device === 'mobile' && mobileSheet === 'formas') mobileSheet = null;
        syncAllViews();
      },
    });
  }

  function activateNeuralShapeTool(preferredObjId = null) {
    ensureNeuralReady();
    if (textEdit) {
      svgCanvas.flushTypingCommit();
      textEdit = null;
    }
    if (activeTool === 'objectCutter') {
      objectCutterSession = null;
      objectCutterAnalysis = null;
    }
    activeTool = 'neuralShape';
    const targetId = preferredObjId || (selectedIds.length === 1 ? selectedIds[0] : null);
    if (targetId) {
      analyzeNeuralReference(targetId);
    } else {
      syncNeuralShapeOverlay();
    }
    if (device === 'mobile') mobileSheet = 'formas';
    syncAllViews();
  }

  function renderNeuralShapeFloatingPanel() {
    neuralPanelHost.innerHTML = '';
    if (device === 'mobile') return;
    if (activeTool !== 'neuralShape' && !neuralAnalysis && !neuralScan) return;
    const panel = buildNeuralPanelElement(false);
    if (panel) neuralPanelHost.appendChild(panel);
  }

  function renderPropertiesFloating() {
    propsFloatingHost.innerHTML = '';
    const isMobile = device === 'mobile';
    if (isMobile && (activeTool === 'objectCutter' || activeTool === 'pathfinder' || activeTool === 'neuralShape')) {
      rectFabHost.innerHTML = '';
      return;
    }

    const isOpen = isMobile ? mobileSheet === 'propriedades' : propertiesFloatingOpen;

    if (!isMobile && isOpen) {
      const selBadgeText = selectedIds.length > 0 ? ` (${selectedIds.length})` : '';
      const vw = window.innerWidth || 1280;
      const vh = getViewportHeightPx();
      const applyDesktopPos = (panelEl, pos) => {
        if (!pos) {
          panelEl.classList.remove('is-moved', 'is-at-top', 'is-full-top');
          panelEl.style.left = '';
          panelEl.style.top = '';
          panelEl.style.height = '';
          return;
        }
        const maxLeft = Math.max(0, vw - Math.min(324, vw - 12));
        const clampedLeft = Math.max(0, Math.min(maxLeft, Math.round(pos.left)));
        const clampedTop = pos.fullTop ? 0 : Math.max(0, Math.min(Math.max(0, vh - 56), Math.round(pos.top)));
        panelEl.classList.add('is-moved');
        panelEl.style.left = `${clampedLeft}px`;
        panelEl.style.top = `${clampedTop}px`;
        if (pos.fullTop) {
          panelEl.classList.add('is-full-top', 'is-at-top');
          panelEl.style.height = '';
        } else {
          panelEl.classList.remove('is-full-top');
          panelEl.classList.toggle('is-at-top', clampedTop <= 2);
          if (pos.height) {
            panelEl.style.height = `${Math.max(240, Math.min(vh - clampedTop, Math.round(pos.height)))}px`;
          } else {
            panelEl.style.height = `${Math.max(240, Math.min(vh - clampedTop, 568))}px`;
          }
        }
      };

      const expandBtn = el(
        'button',
        {
          className: 'icon-btn',
          style: { width: '24px', height: '24px' },
          title: propsFloatingPos?.fullTop ? 'Restaurar tamanho' : 'Expandir até o topo',
          'aria-label': propsFloatingPos?.fullTop ? 'Restaurar tamanho' : 'Expandir até o topo',
          onClick: (e) => {
            e.stopPropagation();
            toggleFullTop();
          },
        },
        icon(propsFloatingPos?.fullTop ? 'chevronDown' : 'arrowUpToLine', 13)
      );

      const header = el(
        'div',
        {
          className: 'props-floating-header',
          title: 'Arraste até o topo da tela • Duplo clique para expandir/restaurar',
        },
        [
          el('div', { className: 'props-floating-grip', 'aria-hidden': 'true' }),
          el('div', { className: 'props-floating-title' }, [
            icon('sliders', 14),
            el('span', {}, `Propriedades${selBadgeText}`),
          ]),
          el('div', { className: 'props-floating-actions' }, [
            expandBtn,
            el(
              'button',
              {
                className: 'icon-btn',
                style: { width: '24px', height: '24px' },
                title: 'Fechar propriedades',
                'aria-label': 'Fechar propriedades',
                onClick: () => {
                  propertiesFloatingOpen = false;
                  syncLayoutShell();
                  syncCanvasAndPanels();
                },
              },
              icon('close', 15)
            ),
          ]),
        ]
      );

      const panel = el('div', { className: 'props-floating-panel', 'data-properties-panel': 'true' }, [
        header,
        el('div', { className: 'props-floating-body' }, propertiesPanel.el),
      ]);

      const syncExpandBtn = () => {
        const isFull = Boolean(propsFloatingPos?.fullTop);
        expandBtn.title = isFull ? 'Restaurar tamanho' : 'Expandir até o topo';
        expandBtn.setAttribute('aria-label', expandBtn.title);
        expandBtn.innerHTML = '';
        expandBtn.appendChild(icon(isFull ? 'chevronDown' : 'arrowUpToLine', 13));
      };

      const toggleFullTop = () => {
        const curRect = panel.getBoundingClientRect();
        if (propsFloatingPos?.fullTop) {
          propsFloatingPos = propsFloatingPrevPos || null;
          propsFloatingPrevPos = null;
        } else {
          propsFloatingPrevPos = propsFloatingPos ? { ...propsFloatingPos } : null;
          propsFloatingPos = {
            left: Math.max(0, Math.min(window.innerWidth - curRect.width, curRect.left)),
            top: 0,
            height: curRect.height,
            fullTop: true,
          };
        }
        savePropsFloatingPos(propsFloatingPos);
        applyDesktopPos(panel, propsFloatingPos);
        syncExpandBtn();
      };

      header.addEventListener('dblclick', (e) => {
        if (e.target.closest('button')) return;
        toggleFullTop();
      });

      let dragState = null;
      header.addEventListener('pointerdown', (e) => {
        if (e.button !== 0 || e.target.closest('button')) return;
        const rect = panel.getBoundingClientRect();
        dragState = {
          pointerId: e.pointerId,
          startX: e.clientX,
          startY: e.clientY,
          originLeft: rect.left,
          originTop: rect.top,
          width: rect.width,
          height: rect.height,
          moved: false,
        };
        try {
          header.setPointerCapture(e.pointerId);
        } catch {
          /* ignore */
        }
        panel.classList.add('is-dragging');
        if (propsFloatingPos?.fullTop) {
          panel.classList.remove('is-full-top');
        }
      });
      header.addEventListener('pointermove', (e) => {
        if (!dragState || e.pointerId !== dragState.pointerId) return;
        const dx = e.clientX - dragState.startX;
        const dy = e.clientY - dragState.startY;
        if (!dragState.moved && Math.hypot(dx, dy) < 3) return;
        dragState.moved = true;
        const curVw = window.innerWidth || 1280;
        const curVh = getViewportHeightPx();
        const nextLeft = Math.max(0, Math.min(Math.max(0, curVw - dragState.width), dragState.originLeft + dx));
        const nextTop = Math.max(0, Math.min(Math.max(0, curVh - 44), dragState.originTop + dy));
        const nextHeight = propsFloatingPos?.fullTop
          ? Math.min(568, Math.max(280, curVh - 86))
          : dragState.height;
        panel.classList.add('is-moved');
        panel.classList.toggle('is-at-top', nextTop <= 14);
        panel.style.left = `${Math.round(nextLeft)}px`;
        panel.style.top = `${Math.round(nextTop)}px`;
        panel.style.height = `${Math.round(Math.min(curVh - nextTop, nextHeight))}px`;
        dragState.lastLeft = nextLeft;
        dragState.lastTop = nextTop;
        dragState.lastHeight = nextHeight;
      });
      const finishDesktopDrag = (e) => {
        if (!dragState || (e && e.pointerId !== dragState.pointerId)) return;
        const st = dragState;
        dragState = null;
        try {
          header.releasePointerCapture(st.pointerId);
        } catch {
          /* ignore */
        }
        panel.classList.remove('is-dragging');
        if (!st.moved) {
          if (propsFloatingPos?.fullTop) panel.classList.add('is-full-top');
          return;
        }
        const curVh = getViewportHeightPx();
        const snappedTop = st.lastTop <= 18 ? 0 : Math.round(st.lastTop);
        propsFloatingPos = {
          left: Math.round(st.lastLeft),
          top: snappedTop,
          height: Math.round(Math.max(240, Math.min(curVh - snappedTop, st.lastHeight))),
          fullTop: false,
        };
        savePropsFloatingPos(propsFloatingPos);
        applyDesktopPos(panel, propsFloatingPos);
        syncExpandBtn();
      };
      header.addEventListener('pointerup', finishDesktopDrag);
      header.addEventListener('pointercancel', finishDesktopDrag);

      applyDesktopPos(panel, propsFloatingPos);
      propsFloatingHost.appendChild(panel);
      propertiesPanel.restoreScroll?.();
    }

    const hasSel = selectedIds.length > 0;
    const isEyedropperActive = activeTool === 'eyedropper';
    const sampleRgba = lastCapturedSample?.rgba;

    const quickGroup = el(
      'div',
      {
        className: isMobile ? 'quick-fab-group is-mobile' : 'quick-fab-group',
        role: 'toolbar',
        'aria-label': 'Ações rápidas',
      },
      [
        el(
          'button',
          {
            type: 'button',
            className: 'quick-fab-btn',
            'data-quick-action': 'eyedropper',
            'data-active': String(isEyedropperActive),
            title: isEyedropperActive ? 'Sair do Conta-Gotas' : 'Conta-Gotas (I) — aplica ao soltar',
            'aria-label': 'Conta-Gotas',
            'aria-pressed': String(isEyedropperActive),
            onClick: () => {
              if (textEdit) {
                svgCanvas.flushTypingCommit();
                textEdit = null;
              }
              activeTool = isEyedropperActive ? 'select' : 'eyedropper';
              renderToolRail();
              renderMobileBar();
              syncCanvasAndPanels();
            },
          },
          [
            icon('eyedropper', isMobile ? 17 : 15),
            sampleRgba
              ? el('span', {
                  className: 'quick-fab-color-dot',
                  style: { background: `rgba(${sampleRgba.r}, ${sampleRgba.g}, ${sampleRgba.b}, ${sampleRgba.a ?? 1})` },
                })
              : null,
          ].filter(Boolean)
        ),
        el(
          'button',
          {
            type: 'button',
            className: 'quick-fab-btn',
            'data-quick-action': 'duplicate',
            disabled: !hasSel,
            title: hasSel ? 'Duplicar objeto selecionado (Ctrl+D)' : 'Selecione um objeto para duplicar',
            'aria-label': 'Duplicar',
            onClick: () => {
              if (selectedIds.length === 0) return;
              const doc = getActiveDoc();
              let working = doc;
              const dupIds = [];
              selectedIds.forEach((id) => {
                const res = duplicateObjectTree(working, id, 24);
                working = res.nextDoc;
                if (res.rootId) dupIds.push(res.rootId);
              });
              if (dupIds.length === 0) return;
              selectedIds = dupIds;
              selectedVertexIds = [];
              activeVertexId = null;
              selectedSegmentKeys = [];
              commitDoc(working, 'Duplicar objetos');
              notify(dupIds.length > 1 ? `${dupIds.length} objetos duplicados!` : 'Objeto duplicado!', 'success');
            },
          },
          icon('copy', isMobile ? 17 : 15)
        ),
        el(
          'button',
          {
            type: 'button',
            className: 'quick-fab-btn is-danger',
            'data-quick-action': 'delete',
            disabled: !hasSel,
            title: hasSel ? 'Excluir objeto selecionado (Delete)' : 'Selecione um objeto para excluir',
            'aria-label': 'Excluir',
            onClick: () => {
              if (selectedIds.length === 0) return;
              const count = selectedIds.length;
              const next = deleteObjectsByIds(getActiveDoc(), selectedIds);
              selectedIds = [];
              selectedVertexIds = [];
              activeVertexId = null;
              selectedSegmentKeys = [];
              commitDoc(next, 'Excluir objetos');
              notify(count > 1 ? `${count} objetos excluídos.` : 'Objeto excluído.', 'info');
            },
          },
          icon('trash', isMobile ? 17 : 15)
        ),
      ]
    );

    const fab = el(
      'button',
      {
        className: isMobile ? 'props-fab-btn is-mobile' : 'props-fab-btn',
        'data-properties-fab': 'true',
        'data-open': String(isOpen),
        'aria-label': 'Propriedades',
        'aria-expanded': String(isOpen),
        title: isOpen ? 'Ocultar Propriedades' : 'Abrir Propriedades',
        onClick: () => {
          if (isMobile) {
            mobileSheet = mobileSheet === 'propriedades' ? null : 'propriedades';
            renderMobileSheet();
            renderMobileBar();
            renderTopbar();
            renderPropertiesFloating();
          } else {
            propertiesFloatingOpen = !propertiesFloatingOpen;
            syncLayoutShell();
            syncCanvasAndPanels();
          }
        },
      },
      [
        icon('sliders', isMobile ? 19 : 16),
        ...(isMobile ? [] : [el('span', {}, 'Propriedades')]),
        ...(selectedIds.length > 0 ? [el('span', { className: 'props-fab-badge' }, String(selectedIds.length))] : []),
      ]
    );

    const fabDock = el(
      'div',
      { className: isMobile ? 'canvas-fab-dock is-mobile' : 'canvas-fab-dock' },
      []
    );

    const activeDoc = getActiveDoc();
    const richTarget = resolveRichEditTarget();
    const selectedTextObjs = richTarget
      ? [richTarget.obj]
      : (selectedIds.length > 0 && selectedIds.every((id) => activeDoc?.objects?.[id]?.kind === 'text')
          ? selectedIds.map((id) => activeDoc.objects[id]).filter(Boolean)
          : []);

    let textFontGroup = null;
    if (selectedTextObjs.length > 0) {
      let displaySize = '';
      let isMixedSize = false;
      let numericSize = null;
      let canDec = true;
      let canInc = true;

      if (richTarget) {
        const inspected = inspectRangeStyles(
          richTarget.obj.text,
          richTarget.s,
          richTarget.e,
          richTarget.isEditing ? textEdit.pendingStyle : null
        );
        const rawFs = inspected.values.fontSize;
        if (isMixed(rawFs)) {
          isMixedSize = true;
          displaySize = '—';
        } else {
          numericSize = Math.round(Number(rawFs ?? richTarget.obj.text.fontSize ?? 36));
          displaySize = `${numericSize}`;
          canDec = numericSize > 4;
          canInc = numericSize < 400;
        }
      } else {
        const sizes = selectedTextObjs.map((o) => Math.round(Number(o.text?.fontSize ?? 36)));
        const first = sizes[0];
        if (sizes.every((s) => s === first)) {
          numericSize = first;
          displaySize = `${first}`;
          canDec = first > 4;
          canInc = first < 400;
        } else {
          isMixedSize = true;
          displaySize = '—';
          canDec = sizes.some((s) => s > 4);
          canInc = sizes.some((s) => s < 400);
        }
      }

      const applyFontStep = (direction, large = false) => {
        if (richTarget) {
          const inspected = inspectRangeStyles(
            richTarget.obj.text,
            richTarget.s,
            richTarget.e,
            richTarget.isEditing ? textEdit.pendingStyle : null
          );
          const base = isMixed(inspected.values.fontSize)
            ? Number(richTarget.obj.text.fontSize || 36)
            : Number(inspected.values.fontSize || 36);
          const stepMag = large ? 10 : (direction < 0 ? (base <= 12 ? 1 : 2) : (base < 12 ? 1 : 2));
          stepRichFontSize(direction * stepMag);
          return;
        }
        const doc = getActiveDoc();
        const next = cloneDeep(doc);
        let changed = false;
        selectedTextObjs.forEach((orig) => {
          const tObj = next.objects[orig.id];
          if (!tObj || tObj.kind !== 'text') return;
          const base = Number(tObj.text?.fontSize || 36);
          const stepMag = large ? 10 : (direction < 0 ? (base <= 12 ? 1 : 2) : (base < 12 ? 1 : 2));
          const nextSize = Math.max(4, Math.min(10000, Math.round(base + direction * stepMag)));
          if (nextSize === Math.round(base)) return;
          const len = (tObj.text?.content || '').length;
          applyStyleToRange(tObj.text, 0, len, { fontSize: nextSize });
          fitTextObjectBounds(tObj);
          changed = true;
        });
        if (changed) {
          commitDoc(next, direction > 0 ? 'Aumentar fonte' : 'Diminuir fonte');
        }
      };

      const keepTextFocus = (e) => {
        if (textEdit) e.preventDefault();
      };

      textFontGroup = el(
        'div',
        {
          className: isMobile ? 'quick-fab-group quick-fab-font-group is-mobile' : 'quick-fab-group quick-fab-font-group',
          role: 'group',
          'aria-label': 'Tamanho da fonte',
        },
        [
          el(
            'button',
            {
              type: 'button',
              className: 'quick-fab-btn',
              'data-quick-action': 'font-decrease',
              disabled: !canDec,
              title: 'Diminuir tamanho da fonte (Shift: -10)',
              'aria-label': 'Diminuir tamanho da fonte',
              onPointerDown: keepTextFocus,
              onClick: (e) => applyFontStep(-1, Boolean(e.shiftKey)),
            },
            icon('minus', isMobile ? 16 : 14)
          ),
          el(
            'span',
            {
              className: 'quick-fab-font-size font-mono-num',
              title: isMixedSize ? 'Tamanhos mistos' : `Tamanho da fonte: ${numericSize}px`,
            },
            displaySize
          ),
          el(
            'button',
            {
              type: 'button',
              className: 'quick-fab-btn',
              'data-quick-action': 'font-increase',
              disabled: !canInc,
              title: 'Aumentar tamanho da fonte (Shift: +10)',
              'aria-label': 'Aumentar tamanho da fonte',
              onPointerDown: keepTextFocus,
              onClick: (e) => applyFontStep(1, Boolean(e.shiftKey)),
            },
            icon('plus', isMobile ? 16 : 14)
          ),
        ]
      );
    }

    if (isMobile && textFontGroup) {
      fabDock.classList.add('has-text-shortcut');
      fabDock.append(
        textFontGroup,
        el('div', { className: 'canvas-fab-row' }, [quickGroup, fab])
      );
    } else {
      if (textFontGroup) fabDock.appendChild(textFontGroup);
      fabDock.append(quickGroup, fab);
    }

    propsFloatingHost.appendChild(fabDock);
    renderRectQuickFab();
  }

  function activateObjectCutterTool() {
    if (textEdit) {
      svgCanvas.flushTypingCommit();
      textEdit = null;
    }
    const doc = getActiveDoc();
    if (selectedIds.length === 1 && canBeCutterObject(doc, selectedIds[0])) {
      objectCutterSession = {
        cutterId: selectedIds[0],
        pickMode: false,
        liveOverrides: { transforms: {}, objects: {} },
      };
      selectedIds = [selectedIds[0]];
      notify(`Lâmina "${doc.objects[selectedIds[0]]?.name || 'Cortador'}" selecionada. Posicione sobre o objeto alvo.`, 'info');
    } else {
      objectCutterSession = {
        cutterId: null,
        pickMode: true,
        liveOverrides: { transforms: {}, objects: {} },
      };
      notify('Selecione uma forma, caminho ou grupo vetorial no canvas para usar como lâmina.', 'info');
    }
    objectCutterAnalysis = null;
    activeTool = 'objectCutter';
    mobileSheet = null;
    syncAllViews();
  }

  function confirmObjectCutter() {
    if (activeTool !== 'objectCutter' || !objectCutterSession?.cutterId) return;
    const doc = getActiveDoc();
    const iso = isolatedItem || (isolatedGroupId ? { kind: 'group', id: isolatedGroupId } : null);
    const res = executeObjectCutterCommit(doc, objectCutterSession, objectCutterConfig, iso);
    if (!res || res.affectedCount === 0) {
      notify('Posicione o objeto cortador sobre um objeto vetorial compatível para confirmar o corte.', 'warning');
      return;
    }
    objectCutterSession = null;
    objectCutterAnalysis = null;
    activeTool = 'select';
    selectedIds = res.createdIds || [];
    selectedVertexIds = [];
    activeVertexId = null;
    selectedSegmentKeys = [];
    commitDoc(res.nextDoc, res.label || 'Corte com Estilete por Objeto');
    notify(`Corte aplicado em ${res.affectedCount} objeto(s) (${res.createdIds.length} peça(s)).`, 'success');
  }

  function cancelObjectCutter() {
    if (activeTool !== 'objectCutter') return;
    objectCutterSession = null;
    objectCutterAnalysis = null;
    activeTool = 'select';
    syncAllViews();
    notify('Operação do Estilete por Objeto cancelada.', 'info');
  }

  // Instantiate Persistent Modules
  const svgCanvas = createSvgCanvas({
    onZoomChange: (z) => {
      zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, z));
      syncCanvasAndTopbar();
    },
    onPanChange: (p) => {
      pan = p;
      svgCanvas.update({ zoom, pan });
    },
    onViewportChange: (vp, recordHistory = false) => {
      applyViewportWithHistory(vp, { recordHistory });
    },
    onInteractionStart: (tag) => perfController.beginInteraction(tag),
    onInteractionEnd: (tag) => perfController.endInteraction(tag),
    onInteractionPulse: (tag) => perfController.pulseInteraction(tag),
    onZoomToolMarquee: (worldBox, zoomOut = false) => {
      if (zoomOut) {
        stepZoom(1 / 1.5, true);
        return;
      }
      const vp = getViewportDimensions();
      const fitVp = computeSmartFitViewport({
        bbox: worldBox,
        viewportWidth: vp.width,
        viewportHeight: vp.height,
        padding: 16,
        minZoom: MIN_ZOOM,
        maxZoom: MAX_ZOOM,
      });
      applyViewportWithHistory(fitVp, { recordHistory: true });
    },
    onSelectIds: (ids) => applySelectedIds(ids),
    onSelectVertices: (vids) => {
      selectedVertexIds = vids;
      if (vids.length === 0) activeVertexId = null;
      else if (!activeVertexId || !vids.includes(activeVertexId)) activeVertexId = vids[0];
      syncAllViews();
    },
    onActiveVertexChange: (vid) => {
      activeVertexId = vid;
      syncCanvasAndPanels();
    },
    onSelectSegments: (keys) => {
      selectedSegmentKeys = keys;
      syncCanvasAndPanels();
    },
    onEnterGroup: (gid) => {
      isolatedGroupId = gid;
      isolatedItem = gid ? { kind: 'group', id: gid } : null;
      syncAllViews();
    },
    onCommitDoc: commitDoc,
    onLiveDoc: liveDoc,
    onSelectArtboard: (aid) => {
      const next = cloneDeep(getActiveDoc());
      next.activeArtboardId = aid;
      const firstLyr = getFirstLayerIdForArtboard(next, aid);
      if (firstLyr) next.activeLayerId = firstLyr;
      commitDoc(next, 'Selecionar prancheta ativa');
      if (neuralScope === 'active' && (neuralRefId || neuralScan)) {
        refreshNeuralResults(true);
      }
    },
    onRenameArtboard: openRenameArtboardDialog,
    onOpenTextEditor: openTextEditorForId,
    onEnterTextEdit: (tid, anchor, focus) => enterTextEdit(tid, anchor, focus),
    onExitTextEdit: () => exitTextEdit(true),
    onTextSelectionChange: (anchor, focus, pendingStyle = null) => {
      if (!textEdit) return;
      textEdit = {
        ...textEdit,
        anchor,
        focus,
        pendingStyle: pendingStyle === undefined ? textEdit.pendingStyle : pendingStyle,
      };
      syncCanvasAndPanels();
    },
    onToggleTextStyle: (prop) => toggleRichStyleProp(prop),
    onClearTextFormatting: clearRichFormatting,
    onCopyRichFormatting: copyRichFormatting,
    onPasteRichFormatting: pasteRichFormatting,
    onStepTextFontSize: stepRichFontSize,
    onNudgeTextBaseline: nudgeRichBaseline,
    onUndo: handleUndo,
    onRedo: handleRedo,
    onKnifeStateChange: (status) => {
      knifeStatus = status;
      renderNodeContextBar();
      if (activeTool === 'knife' && (device !== 'mobile' || mobileSheet === 'propriedades')) {
        propertiesPanel.update({ knifeConfig, knifeStatus });
      }
    },
    onPenStateChange: () => {
      if (activeTool === 'pen' || activeTool === 'segmentPen') {
        renderNodeContextBar();
      }
    },
    onEyedropperHover: (sample) => {
      lastCapturedSample = sample;
      renderNodeContextBar();
    },
    onEyedropperSample: handleEyedropperSample,
    onSelectCutter: (cutterId) => {
      objectCutterSession = {
        cutterId,
        pickMode: false,
        liveOverrides: { transforms: {}, objects: {} },
      };
      objectCutterAnalysis = null;
      selectedIds = [cutterId];
      syncAllViews();
    },
    onCutterTransformChange: (liveOverrides) => {
      if (objectCutterSession) {
        objectCutterSession = { ...objectCutterSession, liveOverrides };
        renderObjectCutterFloatingPanel();
      }
    },
    onObjectCutterAnalysis: (analysis) => {
      objectCutterAnalysis = analysis;
      renderObjectCutterFloatingPanel();
    },
    onConvertObjectToEmitter: (targetId) => {
      if (!targetId) return;
      convertObjectsToEmittersAndSelect([targetId], { selectLight: true, focusLightTool: true });
    },
    onOpenConvert3dForId: (targetId) => {
      if (!targetId) return;
      openConvert3dForIds([targetId]);
    },
    onApplyWaterDropAtObj: (targetId, wdCfg) => {
      if (!targetId) return;
      applyWaterDropToIds([targetId], wdCfg, 'Aplicar Water Drop');
    },
    onWaterDropLiveChange: () => {
      // Visual updates are already pushed through svgCanvas liveObjects
    },
    onCompassConfigChange: (nextCfg) => {
      compassConfig = normalizeCompassConfig(nextCfg);
      renderNodeContextBar();
    },
    onCompassExit: () => {
      activeTool = 'select';
      renderToolRail();
      syncCanvasAndPanels();
    },
    onNeuralShapePick: (rawId) => {
      selectedIds = [rawId];
      analyzeNeuralReference(rawId);
      if (device === 'mobile') mobileSheet = 'formas';
      syncAllViews();
    },
    onShapeBuilderCommit: (res) => {
      if (!res?.ok || !res.nextDoc) return;
      commitDoc(res.nextDoc, res.label || 'Construtor de Formas');
      selectedIds = Array.isArray(res.selectedIds) ? res.selectedIds : [];
      refreshShapeBuilderAnalysis(true);
      syncAllViews();
      if (res.message) notify(res.message, 'success');
    },
    onDimensionStepChange: ({ hint, hasPending }) => {
      dimensionStepHint = hint || '';
      dimensionHasPending = Boolean(hasPending);
      renderNodeContextBar();
    },
    onBlendConfigChange: (patch) => {
      if (!patch || typeof patch !== 'object') return;
      blendConfig = { ...blendConfig, ...patch };
      refreshBlendPreview(true);
      svgCanvas.update({ blendConfig, blendPreview });
      renderNodeContextBar();
    },
    onEnvelopeConfigChange: (patch) => {
      if (!patch || typeof patch !== 'object') return;
      envelopeConfig = { ...envelopeConfig, ...patch };
      refreshEnvelopePreview(true);
      svgCanvas.update({ envelopeConfig, envelopePreview });
    },
    onNotify: notify,
  });

  function refreshShapeBuilderAnalysis(force = false) {
    if (activeTool !== 'shapeBuilder') return;
    const doc = getActiveDoc();
    if (!doc || selectedIds.length < 2) {
      shapeBuilderAnalysis = null;
      shapeBuilderKey = '';
      shapeBuilderDocRef = doc || null;
      return;
    }
    const cfgKey = [
      shapeBuilderConfig.gapDetection ? 1 : 0,
      Number(shapeBuilderConfig.gapTolerance ?? 4),
      Number(shapeBuilderConfig.minArea ?? 0.5),
    ].join(':');
    const key = `${doc.id}:${selectedIds.join(',')}:${cfgKey}`;
    if (!force && doc === shapeBuilderDocRef && key === shapeBuilderKey && shapeBuilderAnalysis) {
      return;
    }
    shapeBuilderDocRef = doc;
    shapeBuilderKey = key;
    shapeBuilderAnalysis = computeShapeBuilderRegions(doc, selectedIds, shapeBuilderConfig);
  }

  function resolveOopSourcesAndPath(doc) {
    if (!doc) return { sourceIds: [], pathId: null };
    if (oopEditingGroupId && doc.objects?.[oopEditingGroupId]?.objectsOnPathMeta?.live) {
      const m = doc.objects[oopEditingGroupId].objectsOnPathMeta;
      const pId = oopPathId && canUseAsTargetPath(doc.objects?.[oopPathId]) ? oopPathId : m.pathId;
      let srcIds = (m.sourceObjectIds || []).filter((id) => id !== pId && doc.objects?.[id]);
      if (srcIds.length === 0 && m.pathId && m.pathId !== pId && canDistributeOnPath(doc.objects?.[m.pathId])) {
        srcIds = [m.pathId];
      }
      return { sourceIds: srcIds, pathId: pId };
    }
    const sel = selectedIds.filter((id) => doc.objects?.[id]);
    let pId = oopPathId && canUseAsTargetPath(doc.objects?.[oopPathId]) ? oopPathId : null;
    if (!pId && sel.length >= 2) {
      for (let i = sel.length - 1; i >= 0; i--) {
        if (canUseAsTargetPath(doc.objects[sel[i]])) {
          pId = sel[i];
          break;
        }
      }
    }
    const sourceIds = sel.filter((id) => id !== pId && canDistributeOnPath(doc.objects?.[id]));
    return { sourceIds, pathId: pId };
  }

  function refreshOopPreview(force = false) {
    if (activeTool !== 'objectsOnPath') return;
    const doc = getActiveDoc();
    if (!doc) {
      oopPreview = null;
      return;
    }
    const { sourceIds, pathId } = resolveOopSourcesAndPath(doc);
    const key = `${doc.updatedAt || 0}:${sourceIds.join(',')}|${pathId || ''}|${JSON.stringify(oopConfig)}`;
    if (!force && oopDocRef === doc && oopKey === key) return;
    oopDocRef = doc;
    oopKey = key;
    if (!pathId || sourceIds.length === 0) {
      oopPreview = null;
      return;
    }
    oopPreview = computeObjectsOnPathPreview(doc, sourceIds, pathId, oopConfig);
  }

  function activateObjectsOnPathTool() {
    const doc = getActiveDoc();
    activeTool = 'objectsOnPath';
    oopEditingGroupId = null;
    oopPathId = null;
    oopPreview = null;
    oopKey = '';
    if (doc && selectedIds.length === 1) {
      const selObj = doc.objects?.[selectedIds[0]];
      const gid = selObj?.objectsOnPathMeta?.live ? selObj.id : selObj?.oopInstanceMeta?.groupId;
      const g = gid ? doc.objects?.[gid] : null;
      if (g?.objectsOnPathMeta?.live) {
        oopEditingGroupId = g.id;
        oopPathId = g.objectsOnPathMeta.pathId;
        oopConfig = mergeOopConfig(OOP_DEFAULT_CONFIG, g.objectsOnPathMeta.config || {});
      }
    }
    refreshOopPreview(true);
    syncAllViews();
  }

  function updateDocSymmetrySession(patch, { liveOnly = false, label = 'Ajustar eixo de simetria' } = {}) {
    const doc = getActiveDoc();
    if (!doc) return;
    const cur = normalizeSymmetrySession(doc.symmetrySession || DEFAULT_SYMMETRY_SESSION, doc);
    const merged = normalizeSymmetrySession({ ...cur, ...patch }, doc);
    if (liveOnly) {
      const next = { ...doc, symmetrySession: merged };
      docs = docs.map((d) => (d.id === next.id ? next : d));
      svgCanvas.update({ doc: next, symmetryActiveHandle });
      svgCanvas.refreshGuidesLayer();
      renderSymmetryBottomBar();
    } else {
      const next = cloneDeep(doc);
      next.symmetrySession = merged;
      commitDoc(next, label);
    }
  }

  function activateSymmetryTool() {
    const doc = getActiveDoc();
    if (!doc) return;
    const cur = normalizeSymmetrySession(doc.symmetrySession || DEFAULT_SYMMETRY_SESSION, doc);
    const nextSession = {
      ...cur,
      phase: 'positioning',
      paused: false,
    };
    activeTool = 'symmetry';
    symmetryActiveHandle = null;
    const next = cloneDeep(doc);
    next.symmetrySession = nextSession;
    docs = docs.map((d) => (d.id === next.id ? next : d));
    svgCanvas.setSymmetrySnapGuides([], []);
    syncAllViews();
    notify('Alinhe a linha com snap magnético e clique em Confirmar Eixo.', 'info');
  }

  function confirmSymmetryAxis() {
    const doc = getActiveDoc();
    if (!doc) return;
    const cur = normalizeSymmetrySession(doc.symmetrySession || DEFAULT_SYMMETRY_SESSION, doc);
    const next = cloneDeep(doc);
    next.symmetrySession = { ...cur, phase: 'active', paused: false };
    symmetryActiveHandle = null;
    svgCanvas.setSymmetrySnapGuides([], []);
    activeTool = 'pencil';
    commitDoc(next, 'Confirmar eixo de simetria');
    notify('Simetria ativa! Desenhe com Lápis, Caneta ou Formas — os dois lados renderizam juntos.', 'success');
  }

  function exitSymmetrySession() {
    const doc = getActiveDoc();
    symmetryActiveHandle = null;
    svgCanvas.setSymmetrySnapGuides([], []);
    if (activeTool === 'symmetry') activeTool = 'select';
    if (doc?.symmetrySession?.phase && doc.symmetrySession.phase !== 'idle') {
      const next = cloneDeep(doc);
      next.symmetrySession = { ...normalizeSymmetrySession(doc.symmetrySession, doc), phase: 'idle', paused: false };
      commitDoc(next, 'Encerrar modo de simetria');
    } else {
      syncAllViews();
    }
  }

  function syncSymmetryBarLayout() {
    const active = symBottomBarHost.childElementCount > 0;
    canvasHost.classList.toggle('has-symmetry-bar', active);
    document.body.classList.toggle('has-symmetry-bar', active);
    if (!active) {
      canvasHost.style.removeProperty('--sym-bar-offset');
      document.body.style.removeProperty('--sym-bar-offset');
      return;
    }
    const measure = () => {
      const h = Math.ceil(symBottomBarHost.getBoundingClientRect().height || (device === 'mobile' ? 64 : 60));
      const val = `${h}px`;
      canvasHost.style.setProperty('--sym-bar-offset', val);
      document.body.style.setProperty('--sym-bar-offset', val);
    };
    measure();
    requestAnimationFrame(measure);
  }

  function renderSymmetryBottomBar() {
    const doc = getActiveDoc();
    symBottomBarHost.className = `sym-bottom-bar-host ${device === 'mobile' ? 'is-mobile' : ''}`;
    symBottomBarHost.innerHTML = '';
    if (!doc?.symmetrySession || doc.symmetrySession.phase === 'idle') {
      syncSymmetryBarLayout();
      return;
    }
    const bar = buildSymmetryBottomBar({
      doc,
      selectedIds,
      onUpdateSession: (patch) => updateDocSymmetrySession(patch, { liveOnly: true }),
      onAlignAxis: (preset) => {
        const d = getActiveDoc();
        if (!d) return;
        const aligned = alignAxisToArtboard(d, d.symmetrySession, preset);
        updateDocSymmetrySession(aligned, { label: 'Alinhar eixo de simetria' });
      },
      onConfirmAxis: () => confirmSymmetryAxis(),
      onRepositionAxis: () => activateSymmetryTool(),
      onTogglePause: () => {
        const d = getActiveDoc();
        if (!d) return;
        const cur = normalizeSymmetrySession(d.symmetrySession, d);
        updateDocSymmetrySession({ paused: !cur.paused }, { liveOnly: true });
      },
      onUnlinkSelected: () => {
        const d = getActiveDoc();
        if (!d) return;
        const res = unlinkSymmetryPairsInDoc(d, selectedIds);
        if (res.unlinkedPairs > 0) {
          commitDoc(res.nextDoc, 'Separar par simétrico');
          notify(`${res.unlinkedPairs} ${res.unlinkedPairs === 1 ? 'par separado' : 'pares separados'}.`, 'info');
        }
      },
      onUnlinkAll: () => {
        const d = getActiveDoc();
        if (!d) return;
        const res = unlinkAllSymmetryPairsInDoc(d);
        if (res.unlinkedPairs > 0) {
          commitDoc(res.nextDoc, 'Separar todos os pares simétricos');
          notify(`${res.unlinkedPairs} ${res.unlinkedPairs === 1 ? 'par separado' : 'pares separados'}.`, 'info');
        }
      },
      onExit: () => exitSymmetrySession(),
    });
    if (bar) symBottomBarHost.appendChild(bar);
    syncSymmetryBarLayout();
  }

  function refreshBlendPreview(force = false) {
    if (activeTool !== 'blend') return;
    const doc = getActiveDoc();
    if (!doc || selectedIds.length < 2) {
      blendPreview = null;
      blendKey = '';
      blendDocRef = doc || null;
      return;
    }
    const cfgKey = [
      blendConfig.mode,
      blendConfig.steps,
      blendConfig.distance,
      blendConfig.easing,
      blendConfig.colorSpace || 'hsl',
      blendConfig.interpolateColor ? 1 : 0,
      blendConfig.interpolateShape ? 1 : 0,
      blendConfig.interpolateStroke ? 1 : 0,
      blendConfig.interpolateOpacity ? 1 : 0,
      blendConfig.smoothCurves !== false ? 1 : 0,
      blendConfig.orientToPath ? 1 : 0,
      blendConfig.scaleMode || 'none',
      blendConfig.scaleAmount ?? 0.45,
      blendConfig.arcCurve || 0,
      blendConfig.rotationOffset || 0,
      blendConfig.stackOrder || 'backToFront',
      blendConfig.reverseOrder ? 1 : 0,
    ].join(':');
    const key = `${doc.id}:${selectedIds.join(',')}:${cfgKey}`;
    if (!force && doc === blendDocRef && key === blendKey && blendPreview) {
      return;
    }
    blendDocRef = doc;
    blendKey = key;
    blendPreview = computeBlendPreview(doc, selectedIds, blendConfig);
  }

  function applyBlendAction() {
    const doc = getActiveDoc();
    if (!doc || selectedIds.length < 2) {
      notify('Selecione 2 ou mais formas vetoriais para mesclar.', 'warning');
      return;
    }
    const res = executeBlendInDoc(doc, selectedIds, blendConfig);
    if (!res?.ok) {
      notify(res?.message || 'Não foi possível criar a transição entre as formas.', 'warning');
      return;
    }
    commitDoc(res.nextDoc, res.label || 'Mesclar / Transição Vetorial');
    selectedIds = res.selectedIds?.length ? res.selectedIds : (res.createdIds?.length ? res.createdIds : selectedIds);
    activeTool = 'select';
    blendPreview = null;
    blendKey = '';
    blendDocRef = null;
    syncAllViews();
    notify(res.message || 'Transição vetorial criada.', 'success');
  }

  function refreshEnvelopePreview(force = false) {
    if (activeTool !== 'envelopeDistort') return;
    const doc = getActiveDoc();
    if (!doc || selectedIds.length === 0) {
      envelopePreview = null;
      envelopeKey = '';
      envelopeSelKey = '';
      envelopeDocRef = doc || null;
      return;
    }
    const selKey = `${doc.id}:${selectedIds.join(',')}`;
    // Reset custom cage points when selection changes so new objects get a fresh fitted grid
    if (envelopeSelKey && envelopeSelKey !== selKey) {
      envelopeConfig = { ...envelopeConfig, meshPoints: null, cornerPoints: null };
    }
    envelopeSelKey = selKey;
    const ptsKey = envelopeConfig.mode === 'mesh' && envelopeConfig.meshPoints
      ? envelopeConfig.meshPoints.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(';')
      : envelopeConfig.mode === 'corners' && envelopeConfig.cornerPoints
      ? envelopeConfig.cornerPoints.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(';')
      : 'auto';
    const cfgKey = [
      envelopeConfig.mode,
      envelopeConfig.preset,
      envelopeConfig.orientation,
      envelopeConfig.bend,
      envelopeConfig.hDistort,
      envelopeConfig.vDistort,
      envelopeConfig.meshRows,
      envelopeConfig.meshCols,
      envelopeConfig.subdivisions,
      envelopeConfig.smoothCurves !== false ? 1 : 0,
      ptsKey,
    ].join(':');
    const key = `${selKey}:${cfgKey}`;
    if (!force && doc === envelopeDocRef && key === envelopeKey && envelopePreview) {
      return;
    }
    envelopeDocRef = doc;
    envelopeKey = key;
    envelopePreview = computeEnvelopePreview(doc, selectedIds, envelopeConfig);
  }

  function applyEnvelopeDistortAction() {
    const doc = getActiveDoc();
    if (!doc || selectedIds.length === 0) {
      notify('Selecione 1 ou mais objetos vetoriais para distorcer.', 'warning');
      return;
    }
    const res = executeEnvelopeDistortInDoc(doc, selectedIds, envelopeConfig);
    if (!res?.ok) {
      notify(res?.message || 'Não foi possível aplicar Envelope Distort.', 'warning');
      return;
    }
    commitDoc(res.nextDoc, res.label || 'Envelope Distort');
    selectedIds = res.selectedIds?.length ? res.selectedIds : selectedIds;
    activeTool = 'select';
    envelopePreview = null;
    envelopeKey = '';
    envelopeSelKey = '';
    envelopeDocRef = null;
    envelopeConfig = { ...envelopeConfig, meshPoints: null, cornerPoints: null };
    syncAllViews();
    notify(res.message || 'Envelope Distort aplicado.', 'success');
  }

  function applyWaterDropToIds(targetIds, cfgInput, label = 'Aplicar Water Drop') {
    const doc = getActiveDoc();
    if (!doc) return;
    const validIds = (targetIds || []).filter((id) => canObjectUseWaterDrop(doc.objects?.[id]));
    if (validIds.length === 0) {
      notify('Selecione uma forma, caminho, texto, imagem ou grupo compatível.', 'info');
      return;
    }
    const next = cloneDeep(doc);
    let changed = false;
    validIds.forEach((id) => {
      const o = next.objects[id];
      if (!o || !canObjectUseWaterDrop(o)) return;
      const base = cfgInput ? normalizeWaterDropConfig({ ...cfgInput, enabled: true }) : createWaterDropFromPreset('crystal');
      o.waterDrop = base;
      changed = true;
    });
    if (changed) {
      commitDoc(next, validIds.length > 1 ? `${label} (${validIds.length})` : label);
      renderNodeContextBar();
    }
  }

  function updateWaterDropForIds(targetIds, patch, commit = true, label = 'Water Drop') {
    const doc = getActiveDoc();
    if (!doc) return;
    const validIds = (targetIds || []).filter((id) => canObjectUseWaterDrop(doc.objects?.[id]));
    if (validIds.length === 0) return;

    if (!commit) {
      const liveObjects = {};
      validIds.forEach((id) => {
        const base = doc.objects[id];
        if (!base) return;
        const cloned = cloneDeep(base);
        cloned.waterDrop = normalizeWaterDropConfig({
          ...(cloned.waterDrop || createWaterDropFromPreset('crystal')),
          ...patch,
        });
        liveObjects[id] = cloned;
      });
      svgCanvas.setLiveSelectionOverrides({ liveObjects });
      return;
    }

    svgCanvas.clearLiveSelectionOverrides(false);
    const next = cloneDeep(doc);
    let changed = false;
    validIds.forEach((id) => {
      const o = next.objects[id];
      if (!o || !canObjectUseWaterDrop(o)) return;
      o.waterDrop = normalizeWaterDropConfig({
        ...(o.waterDrop || createWaterDropFromPreset('crystal')),
        ...patch,
      });
      changed = true;
    });
    if (changed) {
      commitDoc(next, label);
      renderNodeContextBar();
    }
  }

  function removeWaterDropForIds(targetIds) {
    const doc = getActiveDoc();
    if (!doc) return;
    const validIds = (targetIds || []).filter((id) => doc.objects?.[id]?.waterDrop);
    if (validIds.length === 0) return;
    const next = cloneDeep(doc);
    validIds.forEach((id) => {
      if (next.objects[id]) delete next.objects[id].waterDrop;
    });
    commitDoc(next, validIds.length > 1 ? `Remover Water Drop (${validIds.length})` : 'Remover Water Drop');
    notify('Efeito Water Drop removido. Objeto original preservado.', 'info');
    renderNodeContextBar();
  }

  function resetWaterDropForIds(targetIds) {
    const doc = getActiveDoc();
    if (!doc) return;
    const validIds = (targetIds || []).filter((id) => canObjectUseWaterDrop(doc.objects?.[id]));
    if (validIds.length === 0) return;
    const next = cloneDeep(doc);
    validIds.forEach((id) => {
      const o = next.objects[id];
      if (!o) return;
      const presetId = o.waterDrop?.presetId || 'crystal';
      o.waterDrop = createWaterDropFromPreset(presetId);
    });
    commitDoc(next, 'Redefinir parâmetros Water Drop');
    renderNodeContextBar();
  }

  function copyWaterDropFromSelection() {
    const doc = getActiveDoc();
    if (!doc) return;
    const src = selectedIds.map((id) => doc.objects?.[id]).find((o) => o && hasActiveWaterDrop(o));
    if (!src) {
      notify('Selecione um objeto com Water Drop ativo para copiar.', 'info');
      return;
    }
    waterDropClipboard = normalizeWaterDropConfig({ ...cloneDeep(src.waterDrop), enabled: true, compareOriginal: false });
    notify('Configuração Water Drop copiada.', 'success');
    syncCanvasAndPanels();
    renderNodeContextBar();
  }

  function pasteWaterDropToSelection() {
    if (!waterDropClipboard) {
      notify('Nenhuma configuração Water Drop copiada.', 'info');
      return;
    }
    applyWaterDropToIds(selectedIds, cloneDeep(waterDropClipboard), 'Colar Water Drop');
  }

  function duplicateWaterDropSelection() {
    const doc = getActiveDoc();
    if (!doc || selectedIds.length === 0) return;
    let working = cloneDeep(doc);
    const createdIds = [];
    selectedIds.forEach((id) => {
      if (!working.objects?.[id]) return;
      const res = duplicateObjectTree(working, id, 28);
      if (res?.nextDoc && res?.rootId) {
        working = res.nextDoc;
        createdIds.push(res.rootId);
      }
    });
    if (createdIds.length > 0) {
      selectedIds = createdIds;
      commitDoc(working, createdIds.length > 1 ? `Duplicar gotas (${createdIds.length})` : 'Duplicar gota');
      renderNodeContextBar();
    }
  }

  function toggleWaterDropCompare() {
    const doc = getActiveDoc();
    if (!doc) return;
    const src = selectedIds.map((id) => doc.objects?.[id]).find((o) => o && o.waterDrop?.enabled);
    if (!src) return;
    updateWaterDropForIds(selectedIds, { compareOriginal: !src.waterDrop.compareOriginal }, true, 'Water Drop: Comparar original');
  }

  function toggleWaterDropHandles(nextVal) {
    const enabled = typeof nextVal === 'boolean' ? nextVal : prefs.waterDropShowHandles === false;
    prefs = { ...prefs, waterDropShowHandles: enabled };
    savePreferences(prefs);
    syncCanvasAndPanels();
    renderNodeContextBar();
  }

  function convertObjectsToEmittersAndSelect(targetIds, opts = {}) {
    const doc = getActiveDoc();
    if (!doc) return;
    const validIds = (targetIds || []).filter((id) => {
      const obj = doc.objects?.[id];
      return obj && obj.kind !== 'light' && obj.visible !== false && !isLightingExemptObject(obj);
    });
    if (validIds.length === 0) {
      notify('Selecione um objeto válido (forma, texto, imagem ou grupo) para emitir luz.', 'warning');
      return;
    }
    const res = convertObjectsToLightEmitters(doc, validIds, lightToolConfig, opts);
    lightToolConfig = { ...lightToolConfig, objectEmitterPick: false };
    if (res.createdCount > 0 || res.updatedCount > 0) {
      commitDoc(res.nextDoc, res.createdCount > 0 ? 'Transformar objeto em emissor de luz' : 'Selecionar emissor do objeto');
      if (opts.focusLightTool !== false) activeTool = 'light2d';
      if (opts.selectLight !== false && res.lightIds.length > 0) {
        selectedIds = [res.lightIds[0]];
      }
      syncAllViews();
      notify(
        res.createdCount > 0
          ? validIds.length > 1
            ? `${res.createdCount} objetos transformados em emissores de luz!`
            : 'Objeto transformado em emissor de luz 2D!'
          : 'Emissor de luz do objeto selecionado.',
        'success'
      );
    } else if (res.lightIds.length > 0) {
      if (opts.focusLightTool !== false) activeTool = 'light2d';
      if (opts.selectLight !== false) selectedIds = [res.lightIds[0]];
      syncAllViews();
      notify('Este objeto já é um emissor de luz.', 'info');
    }
  }

  function applySelectedIds(ids) {
    const nextIds = Array.isArray(ids) ? Array.from(new Set(ids)) : [];
    if (textEdit && !nextIds.includes(textEdit.textId)) {
      svgCanvas.flushTypingCommit();
      textEdit = null;
    }
    if (nextIds.join(',') !== selectedIds.join(',')) {
      selectedVertexIds = [];
      activeVertexId = null;
      selectedSegmentKeys = [];
      optPreviewObj = null;
    }
    selectedIds = nextIds;
    syncAllViews();
  }

  function handleLassoAction(actionId) {
    const doc = getActiveDoc();
    const activeIso = isolatedItem || (isolatedGroupId ? { kind: 'group', id: isolatedGroupId } : null);
    const primary = selectedIds.length === 1 ? doc.objects[selectedIds[0]] : null;
    const isSinglePath = primary?.kind === 'path';

    if (actionId === 'clearSelection') {
      if (isSinglePath && (selectedVertexIds.length > 0 || selectedSegmentKeys.length > 0)) {
        selectedVertexIds = [];
        activeVertexId = null;
        selectedSegmentKeys = [];
        syncAllViews();
      } else {
        applySelectedIds([]);
      }
      return;
    }

    if (actionId === 'selectAll') {
      const allIds = getScopedSelectableObjects(doc, activeIso).map((o) => o.id);
      applySelectedIds(allIds);
      return;
    }

    if (actionId === 'invertSelection') {
      applySelectedIds(invertObjectSelection(doc, selectedIds, activeIso));
      return;
    }

    if (isSinglePath && selectedVertexIds.length > 0) {
      const lock = getEffectiveObjectLock(doc, primary.id);
      if (lock.locked || lock.lockContent) {
        notify('Este caminho está bloqueado para edição.', 'warning');
        return;
      }
      if (actionId === 'smoothVertices') {
        const next = cloneDeep(doc);
        next.objects[primary.id] = convertVerticesType(next.objects[primary.id], selectedVertexIds, 'smooth');
        commitDoc(next, 'Suavizar vértices (Laço)');
        return;
      }
      if (actionId === 'cornerVertices') {
        const next = cloneDeep(doc);
        next.objects[primary.id] = convertVerticesType(next.objects[primary.id], selectedVertexIds, 'corner');
        commitDoc(next, 'Converter vértices em canto (Laço)');
        return;
      }
      if (actionId === 'alignVerticesH' || actionId === 'alignVerticesV') {
        if (selectedVertexIds.length < 2) return;
        const next = cloneDeep(doc);
        next.objects[primary.id] = alignVerticesAdvanced(
          next.objects[primary.id],
          selectedVertexIds,
          actionId === 'alignVerticesH' ? 'centerY' : 'centerX',
          { activeVertexId }
        );
        commitDoc(
          next,
          actionId === 'alignVerticesH'
            ? 'Alinhar vértices horizontalmente'
            : 'Alinhar vértices verticalmente'
        );
        return;
      }
      if (actionId === 'openAtVertex') {
        const next = cloneDeep(doc);
        const vid = activeVertexId || selectedVertexIds[0];
        next.objects[primary.id] = openPathAtVertex(next.objects[primary.id], vid);
        selectedVertexIds = [];
        activeVertexId = null;
        commitDoc(next, 'Abrir/dividir caminho no vértice');
        return;
      }
      if (actionId === 'deleteVertices') {
        const next = cloneDeep(doc);
        const res = removeVertices(next.objects[primary.id], selectedVertexIds, removalMode);
        if (res.removedCount > 0) {
          next.objects[primary.id] = res.obj;
          selectedVertexIds = [];
          activeVertexId = null;
          commitDoc(next, 'Remover vértices (Laço)');
        } else {
          notify('Número mínimo de vértices atingido neste contorno.', 'warning');
        }
        return;
      }
    }

    if (isSinglePath && selectedSegmentKeys.length > 0) {
      const lock = getEffectiveObjectLock(doc, primary.id);
      if (lock.locked || lock.lockContent) {
        notify('Este caminho está bloqueado para edição.', 'warning');
        return;
      }
      if (actionId === 'subdivideSegments') {
        const next = cloneDeep(doc);
        let working = next.objects[primary.id];
        const sorted = [...selectedSegmentKeys].sort((a, b) => {
          const pa = parseSegKey(a);
          const pb = parseSegKey(b);
          return pb.subIdx - pa.subIdx || pb.segIdx - pa.segIdx;
        });
        const newIds = [];
        sorted.forEach((sk) => {
          const { subIdx, segIdx } = parseSegKey(sk);
          const res = insertVertexOnSegment(working, subIdx, segIdx, 0.5);
          working = res.obj;
          if (res.newVertexId) newIds.push(res.newVertexId);
        });
        next.objects[primary.id] = working;
        selectedSegmentKeys = [];
        selectedVertexIds = newIds;
        activeVertexId = newIds[0] || null;
        commitDoc(next, 'Subdividir segmentos (Laço)');
        return;
      }
      if (actionId === 'segmentsToCurve' || actionId === 'segmentsToLine') {
        const next = cloneDeep(doc);
        let working = next.objects[primary.id];
        const op = actionId === 'segmentsToCurve' ? 'toCurve' : 'toLine';
        selectedSegmentKeys.forEach((sk) => {
          working = transformSegment(working, sk, op);
        });
        next.objects[primary.id] = working;
        commitDoc(
          next,
          actionId === 'segmentsToCurve'
            ? 'Converter segmentos em curva'
            : 'Converter segmentos em reta'
        );
        return;
      }
      if (actionId === 'splitAtSegment') {
        const next = cloneDeep(doc);
        let working = next.objects[primary.id];
        const sorted = [...selectedSegmentKeys].sort((a, b) => {
          const pa = parseSegKey(a);
          const pb = parseSegKey(b);
          return pb.subIdx - pa.subIdx || pb.segIdx - pa.segIdx;
        });
        sorted.forEach((sk) => {
          const { subIdx, segIdx } = parseSegKey(sk);
          working = splitPathAtSegment(working, subIdx, segIdx, 0.5);
        });
        next.objects[primary.id] = working;
        selectedSegmentKeys = [];
        commitDoc(next, 'Dividir caminho no segmento');
        return;
      }
    }

    if (selectedIds.length === 0) return;

    if (actionId === 'group' && selectedIds.length >= 2) {
      const res = groupObjects(doc, selectedIds, 'Grupo');
      selectedIds = res.groupId ? [res.groupId] : [];
      selectedVertexIds = [];
      activeVertexId = null;
      selectedSegmentKeys = [];
      commitDoc(res.nextDoc, 'Agrupar objetos (Laço)');
      return;
    }

    if (actionId === 'ungroup') {
      const groupIds = selectedIds.filter((id) => doc.objects[id]?.kind === 'group');
      if (groupIds.length === 0) return;
      const res = ungroupObjects(doc, groupIds);
      selectedIds = res.selectedIds || [];
      selectedVertexIds = [];
      activeVertexId = null;
      selectedSegmentKeys = [];
      commitDoc(res.nextDoc, 'Desagrupar objetos (Laço)');
      return;
    }

    if (actionId === 'centerArtboard') {
      const next = cloneDeep(doc);
      const art = next.artboards.find((a) => a.id === next.activeArtboardId) || next.artboards[0];
      const objs = selectedIds.map((id) => next.objects[id]).filter(Boolean);
      const bbox = getMultiSelectionBBox(objs);
      if (!art || !bbox) return;
      const dx = art.x + art.width / 2 - bbox.cx;
      const dy = art.y + art.height / 2 - bbox.cy;
      const movedIds = new Set();
      selectedIds.forEach((oid) => {
        const lock = getEffectiveObjectLock(next, oid);
        if (lock.locked || lock.lockPosition) return;
        getCollectDescendants(next, oid).forEach((did) => {
          if (movedIds.has(did)) return;
          movedIds.add(did);
          const dObj = next.objects[did];
          if (dObj?.transform) {
            dObj.transform.x += dx;
            dObj.transform.y += dy;
          }
        });
      });
      if (movedIds.size > 0) {
        commitDoc(next, 'Centralizar seleção na prancheta');
      }
      return;
    }

    if (actionId === 'duplicate') {
      let working = doc;
      const dupIds = [];
      selectedIds.forEach((id) => {
        const res = duplicateObjectTree(working, id, 24);
        working = res.nextDoc;
        if (res.rootId) dupIds.push(res.rootId);
      });
      selectedIds = dupIds;
      selectedVertexIds = [];
      activeVertexId = null;
      selectedSegmentKeys = [];
      commitDoc(working, 'Duplicar objetos (Laço)');
      return;
    }

    if (actionId === 'deleteObjects') {
      const next = deleteObjectsByIds(doc, selectedIds);
      selectedIds = [];
      selectedVertexIds = [];
      activeVertexId = null;
      selectedSegmentKeys = [];
      commitDoc(next, 'Excluir objetos (Laço)');
    }
  }

  const nodeCallbacks = {
    onSelectIds: (ids) => applySelectedIds(ids),
    onSelectVertices: (vids) => {
      selectedVertexIds = vids;
      if (vids.length === 0) activeVertexId = null;
      else if (!activeVertexId || !vids.includes(activeVertexId)) activeVertexId = vids[0];
      syncAllViews();
    },
    onActiveVertexChange: (vid) => {
      activeVertexId = vid;
      syncCanvasAndPanels();
    },
    onSelectSegments: (keys) => {
      selectedSegmentKeys = keys;
      syncCanvasAndPanels();
    },
    onSetNodeMode: (m) => {
      nodeMode = m;
      syncAllViews();
    },
    onSetRemovalMode: (m) => {
      removalMode = m;
      syncAllViews();
    },
    onSetEndpointTarget: (t) => {
      endpointTarget = t;
      syncCanvasAndPanels();
    },
    onSetPreserveTangent: (val) => {
      preserveTangent = val;
      syncCanvasAndPanels();
    },
    onCornerStyleChange: (st) => {
      cornerStyle = st;
      syncCanvasAndPanels();
    },
    onOptPreview: (obj) => {
      optPreviewObj = obj;
      svgCanvas.update({ optPreviewObj });
    },
    onCommitDoc: commitDoc,
    onOpenTextEditor: openTextEditorForId,
    onUpdateKnifeConfig: (patch) => {
      knifeConfig = { ...knifeConfig, ...patch };
      svgCanvas.update({ knifeConfig });
      propertiesPanel.update({ knifeConfig, knifeStatus });
      renderNodeContextBar();
    },
    onConfirmKnife: () => svgCanvas.confirmKnife(),
    onUndoKnifePoint: () => svgCanvas.undoKnifePoint(),
    onCancelKnife: () => svgCanvas.cancelKnife(),
    onApplyStylePatch: applyRichStylePatch,
    onToggleStyleProp: toggleRichStyleProp,
    onClearFormatting: clearRichFormatting,
    onCopyFormatting: copyRichFormatting,
    onPasteFormatting: pasteRichFormatting,
    onSelectRunStep: selectRunStep,
    onSplitRun: splitActiveRun,
    onMergeCompatibleRuns: mergeActiveRuns,
    onSelectTextRange: (tid, s, e) => enterTextEdit(tid, s, e),
    onEnterInlineEdit: (tid) => enterTextEdit(tid),
    onExitInlineEdit: () => exitTextEdit(true),
    onApplyColor: (rgba, opts) => {
      applyColorToTarget(rgba, opts);
    },
    onChangeColorTarget: (nextTarget) => {
      colorTarget = nextTarget;
      if (['fill', 'stroke', 'richText', 'gradientStop'].includes(nextTarget.kind)) {
        updateEyedropperConfig({ applyTarget: nextTarget.kind });
      }
      syncCanvasAndPanels();
    },
    onSwapFillStroke: swapFillStroke,
    onActivateEyedropper: () => {
      activeTool = 'eyedropper';
      if (device === 'mobile') mobileSheet = null;
      syncAllViews();
      notify('Conta-Gotas ativo: toque no canvas para capturar uma cor.', 'info');
    },
    onToggleHexHash: (val) => {
      prefs = { ...prefs, hexIncludeHash: Boolean(val) };
      savePreferences(prefs);
      renderNodeContextBar();
    },
    onExtractPalette: handleExtractPalette,
    onOpenColorIdentify: (id) => openColorIdentifyForSelection(id),
    onOpenPatternLibrary: openPatternLibrary,
    onOpenPatternEditor: openPatternEditorById,
    onCreatePatternFromSelection: openPatternEditorForSelection,
    onUnlinkPatternInstance: unlinkPatternInstance,
    onConvertTextVector: (tid) => openTextConversionForId(tid, 'vector'),
    onRasterizeText: (tid) => openTextConversionForId(tid, 'raster'),
    onOpenConvert3d: (ids) => openConvert3dForIds(ids),
    onStartPickObjectEmitter: () => {
      activeTool = 'light2d';
      lightToolConfig = { ...lightToolConfig, objectEmitterPick: true };
      if (device === 'mobile') mobileSheet = null;
      syncAllViews();
      notify('Clique sobre qualquer objeto na prancheta para torná-lo emissor de luz.', 'info');
    },
    onSelectLightForEmitter: (lightId) => {
      if (!lightId) return;
      activeTool = 'light2d';
      lightToolConfig = { ...lightToolConfig, objectEmitterPick: false };
      selectedIds = [lightId];
      syncAllViews();
    },
    onLivePreview: (patch) => svgCanvas.setLiveSelectionOverrides(patch),
    onClearLivePreview: (restore = false) => svgCanvas.clearLiveSelectionOverrides(restore),
    onChangeLiquidGlassRenderer: (nextMode) => {
      const normalized = ['auto', 'webgl2', 'canvas2d', 'svg'].includes(nextMode) ? nextMode : 'auto';
      prefs = { ...prefs, liquidGlassRenderer: normalized };
      savePreferences(prefs);
      syncCanvasAndPanels();
    },
    onApplyWaterDrop: (cfg) => applyWaterDropToIds(selectedIds, cfg, 'Aplicar Water Drop'),
    onUpdateWaterDrop: (patch, commit = true, label = 'Water Drop') => updateWaterDropForIds(selectedIds, patch, commit, label),
    onRemoveWaterDrop: () => removeWaterDropForIds(selectedIds),
    onResetWaterDrop: () => resetWaterDropForIds(selectedIds),
    onCopyWaterDrop: copyWaterDropFromSelection,
    onPasteWaterDrop: pasteWaterDropToSelection,
    onDuplicateWaterDrop: duplicateWaterDropSelection,
    onToggleWaterDropHandles: toggleWaterDropHandles,
    onOpenPathfinder: openPathfinderTool,
    onArtboardConfigChange: updateArtboardConfig,
    onZoomToArtboard: (aid) => {
      if (aid && aid !== getActiveDoc().activeArtboardId) {
        const next = cloneDeep(getActiveDoc());
        next.activeArtboardId = aid;
        const lyrId = getFirstLayerIdForArtboard(next, aid);
        if (lyrId) next.activeLayerId = lyrId;
        commitDoc(next, 'Selecionar prancheta ativa');
        if (neuralScope === 'active' && (neuralRefId || neuralScan)) {
          refreshNeuralResults(true);
        }
      }
      centerArtboardInView(aid);
    },
    onNotify: notify,
  };

  const propertiesPanel = createPropertiesPanel(nodeCallbacks);
  const mobileColorPicker = createColorPickerPanel({
    onApplyColor: nodeCallbacks.onApplyColor,
    onChangeColorTarget: nodeCallbacks.onChangeColorTarget,
    onSwapFillStroke: nodeCallbacks.onSwapFillStroke,
    onActivateEyedropper: nodeCallbacks.onActivateEyedropper,
    onToggleHexHash: nodeCallbacks.onToggleHexHash,
    onExtractPalette: nodeCallbacks.onExtractPalette,
    onOpenColorIdentify: () => openColorIdentifyForSelection(),
    onNotify: notify,
  });
  const mobileAlignCtrl = createNodeEditorSectionController({
    ...nodeCallbacks,
    onRerender: () => renderMobileSheet(),
  });

  function toggleSelectionDialProp(propId) {
    const current = normalizeSelectionDialProps(prefs.selectionDialProps);
    let nextProps;
    let nextActive = prefs.selectionDialActiveProp;
    if (current.includes(propId)) {
      nextProps = current.filter((id) => id !== propId);
      nextActive = resolveActiveSelectionDialProp(nextProps, nextActive);
    } else {
      nextProps = [...current, propId];
      nextActive = propId;
    }
    prefs = {
      ...prefs,
      selectionDialProps: nextProps,
      selectionDialActiveProp: nextActive || 'rotation',
    };
    savePreferences(prefs);
    renderNodeContextBar();
    syncSelectionDial();
  }

  function clearSelectionDialProps() {
    prefs = { ...prefs, selectionDialProps: [] };
    savePreferences(prefs);
    svgCanvas.clearLiveSelectionOverrides(true);
    renderNodeContextBar();
    syncSelectionDial();
  }

  function selectActiveDialProp(propId) {
    prefs = { ...prefs, selectionDialActiveProp: propId };
    savePreferences(prefs);
    renderNodeContextBar();
    syncSelectionDial();
  }

  function commitSelectionDialPatch(patch) {
    svgCanvas.clearLiveSelectionOverrides(false);
    const next = cloneDeep(getActiveDoc());
    let anyApplied = false;
    if (patch?.liveTransforms) {
      Object.entries(patch.liveTransforms).forEach(([id, tr]) => {
        if (next.objects[id]) {
          next.objects[id].transform = cloneDeep(tr);
          anyApplied = true;
        }
      });
    }
    if (patch?.liveObjects) {
      Object.entries(patch.liveObjects).forEach(([id, obj]) => {
        if (next.objects[id]) {
          next.objects[id] = cloneDeep(obj);
          anyApplied = true;
        }
      });
    }
    if (!anyApplied) return;
    commitDoc(next, patch.commitLabel || 'Ajustar propriedade');
  }

  const selectionDialCtrl = createSelectionDialController({
    onSelectActiveProp: selectActiveDialProp,
    onLivePreview: (patch) => svgCanvas.setLiveSelectionOverrides(patch),
    onCancelPreview: () => svgCanvas.clearLiveSelectionOverrides(true),
    onCommitPatch: commitSelectionDialPatch,
  });

  function syncSelectionDial() {
    const checked = normalizeSelectionDialProps(prefs.selectionDialProps);
    const activeProp = resolveActiveSelectionDialProp(checked, prefs.selectionDialActiveProp);
    selectionDialCtrl.update({
      doc: getActiveDoc(),
      activeTool,
      selectedIds,
      checkedProps: checked,
      activeProp,
      isMobile: device === 'mobile',
    });
  }

  const setIsolatedItem = (item) => {
    isolatedItem = item;
    const activeDoc = getActiveDoc();
    isolatedGroupId = item && (item.kind === 'group' || (item.kind === 'object' && activeDoc.objects[item.id]?.kind === 'group'))
      ? item.id
      : null;
    syncAllViews();
  };

  const transferToDoc = (updatedDstDoc, message) => {
    docs = docs.map((d) => (d.id === updatedDstDoc.id ? updatedDstDoc : d));
    const hm = getHistory(updatedDstDoc);
    hm.push(updatedDstDoc, message || 'Transferir entre documentos');
    scheduleAutosave();
    notify(message || 'Copiado para outro documento!', 'success');
    syncAllViews();
  };

  const changeLayersDockPosition = (pos) => {
    prefs = { ...prefs, layersDockPosition: pos };
    if (pos === 'right') {
      prefs.rightCollapsed = false;
      rightInspectorTab = 'layers';
      if (bottomTab === 'camadas') bottomTab = 'historico';
    } else if (pos === 'left') {
      if (bottomTab === 'camadas') bottomTab = 'historico';
    } else {
      prefs.bottomCollapsed = false;
      bottomTab = 'camadas';
      rightInspectorTab = 'layers';
    }
    savePreferences(prefs);
    syncLayoutShell();
    syncAllViews();
  };

  const toggleLayerThumbnails = () => {
    prefs = { ...prefs, showLayerThumbnails: prefs.showLayerThumbnails === false };
    savePreferences(prefs);
    syncCanvasAndPanels();
  };

  const sideLayersPanel = createLayersPanel({
    onSelectIds: (ids) => applySelectedIds(ids),
    onEnterGroup: (gid) => setIsolatedItem(gid ? { kind: 'group', id: gid } : null),
    onSetIsolatedItem: setIsolatedItem,
    onCommitDoc: commitDoc,
    onTransferToDoc: transferToDoc,
    onChangeDockPosition: changeLayersDockPosition,
    onToggleThumbnails: toggleLayerThumbnails,
    onConvertTextVector: (tid) => openTextConversionForId(tid, 'vector'),
    onRasterizeText: (tid) => openTextConversionForId(tid, 'raster'),
    onNotify: notify,
  });

  const dockCommonCallbacks = {
    onSelectIds: (ids) => applySelectedIds(ids),
    onEnterGroup: (gid) => setIsolatedItem(gid ? { kind: 'group', id: gid } : null),
    onSetIsolatedItem: setIsolatedItem,
    onCommitDoc: commitDoc,
    onTransferToDoc: transferToDoc,
    onChangeDockPosition: changeLayersDockPosition,
    onToggleThumbnails: toggleLayerThumbnails,
    onConvertTextVector: (tid) => openTextConversionForId(tid, 'vector'),
    onRasterizeText: (tid) => openTextConversionForId(tid, 'raster'),
    onJumpHistory: handleJumpHistory,
    onNotify: notify,
  };

  const bottomDock = createBottomDock({
    ...dockCommonCallbacks,
    onTabChange: (t) => {
      bottomTab = t;
      syncAllViews();
    },
  });

  const mobileSheetDock = createBottomDock(
    {
      ...dockCommonCallbacks,
      onTabChange: () => {},
    },
    { showTabBar: false }
  );

  // Resource Upload Listeners
  svgInput.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      let svgText = '';
      const isSvgz = /\.svgz$/i.test(file.name) || file.type === 'application/x-gzip';
      if (isSvgz) {
        const buf = await file.arrayBuffer();
        const decomp = await decompressSvgzBuffer(buf);
        svgText = decomp.svgText;
      } else {
        const buf = await file.arrayBuffer();
        const decomp = await decompressSvgzBuffer(buf);
        svgText = decomp.svgText;
      }
      const doc = getActiveDoc();
      const art = doc.artboards.find((a) => a.id === doc.activeArtboardId) ?? doc.artboards[0];
      const res = importSvgString(svgText, art.id, doc.activeLayerId, art.x + 60, art.y + 60);
      const next = cloneDeep(doc);
      Object.assign(next.objects, res.objects);
      if (res.svgDefs) {
        next.svgDefs = {
          filters: { ...(next.svgDefs?.filters || {}), ...(res.svgDefs.filters || {}) },
          patterns: { ...(next.svgDefs?.patterns || {}), ...(res.svgDefs.patterns || {}) },
        };
      }
      if (res.svgDocMeta) {
        next.svgMetadata = {
          ...(next.svgMetadata || {}),
          ...res.svgDocMeta,
          styleBlocks: [...(next.svgMetadata?.styleBlocks || []), ...(res.svgDocMeta.styleBlocks || [])],
          metadataXml: [...(next.svgMetadata?.metadataXml || []), ...(res.svgDocMeta.metadataXml || [])],
          preservedDefsRaw: [...(next.svgMetadata?.preservedDefsRaw || []), ...(res.svgDocMeta.preservedDefsRaw || [])],
        };
      }
      if (res.svgXmlStore) {
        next.svgXmlStore = res.svgXmlStore;
      }
      if (res.symbols && Object.keys(res.symbols).length > 0) {
        next.symbols = { ...(next.symbols || {}), ...res.symbols };
      }
      const layer = next.layers.find((l) => l.id === next.activeLayerId) ?? next.layers[0];
      res.rootIds.forEach((rid) => layer.objectIds.push(rid));
      selectedIds = res.rootIds;
      commitDoc(next, `Importar SVG (${file.name})`);
      if (res.warnings.length > 0) notify(`SVG importado com ${res.warnings.length} aviso(s).`, 'warning');
      else notify(isSvgz ? 'SVGZ descomprimido e importado como objetos editáveis!' : 'SVG importado como objetos editáveis!', 'success');
    } catch (err) {
      notify(err?.message || 'Erro ao importar SVG/SVGZ.', 'error');
    }
    e.target.value = '';
  });

  imgInput.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const doc = getActiveDoc();
      const art = doc.artboards.find((a) => a.id === doc.activeArtboardId) ?? doc.artboards[0];
      const imgObj = await importImageFile(file, art.id, doc.activeLayerId, art.x + 80, art.y + 80);
      const next = cloneDeep(doc);
      next.objects[imgObj.id] = imgObj;
      const layer = next.layers.find((l) => l.id === next.activeLayerId) ?? next.layers[0];
      layer.objectIds.push(imgObj.id);
      selectedIds = [imgObj.id];
      commitDoc(next, `Inserir imagem (${imgObj.name})`);
      notify('Imagem importada!', 'success');
    } catch {
      notify('Erro ao importar imagem.', 'error');
    }
    e.target.value = '';
  });

  vidInput.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const doc = getActiveDoc();
      const art = doc.artboards.find((a) => a.id === doc.activeArtboardId) ?? doc.artboards[0];
      const vidObj = await importVideoFile(file, art.id, doc.activeLayerId, art.x + 80, art.y + 80);
      const next = cloneDeep(doc);
      next.objects[vidObj.id] = vidObj;
      const layer = next.layers.find((l) => l.id === next.activeLayerId) ?? next.layers[0];
      layer.objectIds.push(vidObj.id);
      selectedIds = [vidObj.id];
      commitDoc(next, `Inserir vídeo (${vidObj.name})`);
      notify('Vídeo inserido no documento!', 'success');
    } catch {
      notify('Erro ao importar vídeo.', 'error');
    }
    e.target.value = '';
  });

  function launchPixelStudio() {
    const doc = getActiveDoc();
    const art = doc?.artboards?.find((a) => a.id === doc.activeArtboardId) ?? doc?.artboards?.[0];
    if (!doc || !art) {
      notify('Nenhuma prancha ativa disponível.', 'warning');
      return;
    }
    openPixelStudioModal({
      doc,
      artboard: art,
      onInsertObjects: (vdResult, targetArt) => {
        const curDoc = getActiveDoc();
        const activeLayer = curDoc.layers.find((l) => l.id === curDoc.activeLayerId) ?? curDoc.layers[0];
        if (!activeLayer) return;
        const objs = buildVectorObjectsFromPixelResult(vdResult, targetArt || art, activeLayer.id);
        if (!objs || objs.length === 0) return;

        let next = cloneDeep(curDoc);
        const targetLayer = next.layers.find((l) => l.id === activeLayer.id) ?? next.layers[0];
        const newIds = [];
        for (const obj of objs) {
          next.objects[obj.id] = obj;
          targetLayer.objectIds.push(obj.id);
          newIds.push(obj.id);
        }
        if (newIds.length > 1) {
          const grouped = groupObjects(next, newIds, `Pixel ${vdResult.resourceName || 'Art'}`);
          next = grouped.nextDoc;
          selectedIds = grouped.groupId ? [grouped.groupId] : newIds;
        } else {
          selectedIds = newIds;
        }
        commitDoc(next, `Inserir Pixel Studio (${vdResult.width}×${vdResult.height})`);
        notify(`Vetor pixelado (${vdResult.stats.pathCount} paths) inserido na prancha!`, 'success');
      },
      onNotify: notify,
    });
  }

  function launchAnimationEditor() {
    const doc = getActiveDoc();
    if (!doc?.artboards?.length) {
      notify('Nenhuma prancha ativa disponível.', 'warning');
      return;
    }
    openAnimationEditorPage({
      doc,
      initialArtboardId: doc.activeArtboardId || doc.artboards[0].id,
      initialObjectId: selectedIds[0] || null,
      lgRenderMode: prefs?.liquidGlassRenderer || 'auto',
      onCommitDoc: (nextDoc, label) => {
        commitDoc(nextDoc, label || 'Editar animação');
      },
      onNotify: notify,
    });
  }

  // Renderers
  function buildMenuItem(label, action, extraClass = '') {
    return el(
      'button',
      {
        className: `menu-action ${extraClass}`,
        onClick: (e) => {
          e.stopPropagation();
          openMenu = null;
          renderTopbar();
          action();
        },
      },
      label
    );
  }

  function renderTopbar() {
    topbarHost.innerHTML = '';
    const activeDoc = getActiveDoc();
    const histState = getHistory(activeDoc).getState();
    const canUndo = histState.index > 0;
    const canRedo = histState.index < histState.entries.length - 1;
    const isMobile = device === 'mobile';

    if (isMobile) {
      const header = el('header', { className: 'mobile-topbar' });
      const left = el('div', { style: { display: 'flex', alignItems: 'center', gap: '4px', minWidth: '0' } }, [
        el(
          'button',
          {
            className: 'touch-target',
            'aria-label': 'Menu',
            onClick: (e) => {
              e.stopPropagation();
              openMenu = openMenu === 'mobile-menu' ? null : 'mobile-menu';
              renderTopbar();
            },
          },
          icon('menu', 20)
        ),
        el(
          'button',
          {
            className: 'mobile-doc-btn',
            onClick: () => openDocumentsModal({ currentDoc: activeDoc, onOpenDoc: openDocumentInTab, onNotify: notify }),
          },
          [
            el('span', { style: { width: '10px', height: '10px', borderRadius: '3px', background: 'var(--accent-primary)', flexShrink: '0' } }),
            el('span', { className: 'mobile-doc-title' }, activeDoc.name),
            icon('chevronDown', 14),
          ]
        ),
      ]);

      const right = el('div', { style: { display: 'flex', alignItems: 'center', gap: '2px', flexShrink: '0' } }, [
        el('button', { className: 'touch-target', disabled: !canUndo, 'aria-label': 'Desfazer', onClick: handleUndo }, icon('undo', 17)),
        el('button', { className: 'touch-target', disabled: !canRedo, 'aria-label': 'Refazer', onClick: handleRedo }, icon('redo', 17)),
        el(
          'button',
          {
            className: 'touch-target',
            'aria-label': 'Cores',
            style: mobileSheet === 'cores' ? { background: 'var(--accent-soft)', color: 'var(--accent-bright)', borderRadius: '8px' } : {},
            onClick: () => {
              mobileSheet = mobileSheet === 'cores' ? null : 'cores';
              renderMobileSheet();
              renderTopbar();
              renderMobileBar();
              renderPropertiesFloating();
            },
          },
          icon('palette', 17)
        ),
        el(
          'button',
          {
            className: 'touch-target',
            'aria-label': 'Salvar',
            style: { color: 'var(--accent-bright)' },
            onClick: saveManual,
          },
          icon('save', 17)
        ),
      ]);

      header.append(left, right);

      if (openMenu === 'mobile-menu') {
        const dd = el(
          'div',
          {
            className: 'menu-dropdown',
            style: { top: 'calc(54px + var(--safe-top))', left: '8px' },
            onClick: (e) => e.stopPropagation(),
          },
          [
            buildMenuItem('Documentos e Modelos', () => openDocumentsModal({ currentDoc: activeDoc, onOpenDoc: openDocumentInTab, onNotify: notify })),
            buildMenuItem('Renomear Documento', openRenameDialog),
            el('div', { className: 'menu-sep' }),
            buildMenuItem('Importar SVG / SVGZ...', () => svgInput.click()),
            buildMenuItem('Editor XML SVG...', () => openSvgXmlEditorModal({
              doc: activeDoc,
              onApplySvgDoc: (next, rootIds, warns) => {
                selectedIds = rootIds;
                commitDoc(next, 'Atualizar SVG via Editor XML');
                notify(warns?.length ? `SVG aplicado (${warns.length} aviso(s)).` : 'Documento atualizado a partir do XML SVG!', warns?.length ? 'warning' : 'success');
              },
              onNotify: notify,
            })),
            buildMenuItem('Pixel Studio (Vector Drawable)...', () => launchPixelStudio(), 'accent'),
            buildMenuItem('Animador de Objetos...', () => launchAnimationEditor(), 'accent'),
            buildMenuItem('Importar Imagem', () => imgInput.click()),
            buildMenuItem('Importar Vídeo', () => vidInput.click()),
            el('div', { className: 'menu-sep' }),
            buildMenuItem(
              activeDoc.snap?.enabled !== false ? 'Snap Magnético: Ativado' : 'Snap Magnético: Desativado',
              () => {
                toggleSnapEnabled();
                openMenu = null;
                renderTopbar();
              },
              activeDoc.snap?.enabled !== false ? 'accent' : ''
            ),
            buildMenuItem('Painel de Snap Magnético...', () => {
              openMenu = null;
              mobileSheet = 'snap';
              renderMobileSheet();
              renderTopbar();
            }),
            buildMenuItem('Réguas, Grade e Guias...', () => openGuidesSnapModal({ getDoc: getActiveDoc, onCommitDoc: commitDoc })),
            buildMenuItem('Zoom na Seleção (Ctrl+3)', zoomToSelection),
            buildMenuItem('Ver Todos os Objetos (Ctrl+0)', zoomToAllObjects),
            buildMenuItem('Ajustar Prancheta (Ctrl+2)', centerArtboardInView),
            buildMenuItem('Zoom 100% (Ctrl+1)', zoomToActualSize),
            buildMenuItem('Voltar Zoom Anterior', returnToPreviousZoom),
            buildMenuItem(mobileToolsVisible ? 'Ocultar Ferramentas' : 'Mostrar Ferramentas', () => {
              mobileToolsVisible = !mobileToolsVisible;
              syncLayoutShell();
            }),
            buildMenuItem('Harmonia Cromática...', () => {
              const curDoc = getActiveDoc();
              const obj = selectedIds.length > 0 ? curDoc?.objects?.[selectedIds[0]] : null;
              openColorHarmonyModal({
                initialHex: obj?.fill?.type === 'solid' ? obj.fill.color : '#7C6EF7',
                onApplyColor: (hex) => {
                  if (selectedIds.length === 0) {
                    notify('Selecione um objeto para aplicar a cor.', 'info');
                    return;
                  }
                  const next = cloneDeep(curDoc);
                  selectedIds.forEach((id) => {
                    const o = next.objects[id];
                    if (o?.fill) {
                      o.fill.type = 'solid';
                      o.fill.color = hex;
                    }
                  });
                  commitDoc(next, 'Aplicar cor harmônica');
                },
                onNotify: notify,
              });
            }),
            buildMenuItem('Estilos Gráficos...', () => openGraphicStylesModal({
              getDoc: getActiveDoc,
              getSelectedIds: () => selectedIds,
              onApplyStyle: (st) => {
                const curDoc = getActiveDoc();
                if (!curDoc || selectedIds.length === 0) return;
                const next = cloneDeep(curDoc);
                selectedIds.forEach((id) => {
                  if (next.objects[id]) next.objects[id] = applyGraphicStyleToObject(next.objects[id], st);
                });
                commitDoc(next, `Aplicar estilo "${st.name}"`);
              },
              onNotify: notify,
            })),
            buildMenuItem('Notas / Comentários...', () => openAnnotationsModal({
              getDoc: getActiveDoc,
              getSelectedIds: () => selectedIds,
              showAnnotations,
              onToggleVisibility: (v) => { showAnnotations = v; syncCanvasAndTopbar(); },
              onChanged: () => syncCanvasAndTopbar(),
              onNotify: notify,
            })),
            buildMenuItem('Versões Salvas...', () => openNamedVersionsModal({
              historyManager: getHistory(activeDoc),
              getDoc: getActiveDoc,
              onRestoreDoc: (restored, verName) => commitDoc(restored, `Restaurar "${verName}"`),
              onNotify: notify,
            })),
            el('div', { className: 'menu-sep' }),
            buildMenuItem('Borracha de Caminho', () => {
              activeTool = 'pathEraser';
              openMenu = null;
              syncAllViews();
            }),
            buildMenuItem('Live Paint (Balde de Regiões)', () => {
              activeTool = 'livePaint';
              const res = computeLivePaintCells(getActiveDoc(), selectedIds, livePaintConfig);
              livePaintCells = res.ok ? res.cells : [];
              svgCanvas.setLivePaintPreviewCells(livePaintCells);
              notify(res.message, res.ok ? 'success' : 'info');
              openMenu = null;
              syncAllViews();
            }),
            buildMenuItem('Largura de Traço (Width Tool)', () => {
              activeTool = 'widthTool';
              openMenu = null;
              syncAllViews();
            }),
            buildMenuItem('Pattern ao Vivo', () => {
              activeTool = 'livePattern';
              openMenu = null;
              syncAllViews();
            }),
            buildMenuItem('Recolorir Arte (Antes/Depois)...', () => openRecolorArtworkModal({
              getDoc: getActiveDoc,
              getSelectedIds: () => selectedIds,
              onPreviewDoc: (previewDoc) => liveDoc(previewDoc),
              onCommitDoc: commitDoc,
              onNotify: notify,
            })),
            buildMenuItem('Efeitos de Distorção (Roughen/Zigzag/Scribble)...', () => openDistortEffectsModal({
              getDoc: getActiveDoc,
              getSelectedIds: () => selectedIds,
              onCommitDoc: commitDoc,
              onNotify: notify,
            })),
            buildMenuItem('Repetição Radial / Grade...', () => openRepeatPanelModal({
              getDoc: getActiveDoc,
              getSelectedIds: () => selectedIds,
              onCommitDoc: commitDoc,
              onSelectIds: (nextIds) => { selectedIds = nextIds; syncAllViews(); },
              onNotify: notify,
            })),
            buildMenuItem('Objetos no Caminho...', () => activateObjectsOnPathTool()),
            buildMenuItem('Simetria / Espelho...', () => activateSymmetryTool()),
            buildMenuItem('Importar PDF / EPS Vetorial...', () => {
              const inp = document.createElement('input');
              inp.type = 'file';
              inp.accept = '.pdf,.eps,.ps,application/pdf,application/postscript';
              inp.onchange = async () => {
                const f = inp.files?.[0];
                if (!f) return;
                const buf = await f.arrayBuffer();
                const res = await importPdfOrEpsBuffer(buf, f.name);
                if (!res.ok) {
                  notify(res.message, 'error');
                  return;
                }
                const next = cloneDeep(getActiveDoc());
                const layer = next.layers?.[0];
                const newIds = [];
                res.objects.forEach((o) => {
                  next.objects[o.id] = o;
                  if (layer) layer.objectIds.push(o.id);
                  newIds.push(o.id);
                });
                selectedIds = newIds;
                commitDoc(next, `Importar ${res.format.toUpperCase()}`);
                notify(res.message, 'success');
              };
              inp.click();
            }),
            buildMenuItem('Rastrear Imagem (Image Trace)...', () => {
              const curDoc = getActiveDoc();
              const activeArt = curDoc.artboards?.find((a) => a.id === curDoc.activeArtboardId) || curDoc.artboards?.[0] || null;
              const activeLayer = curDoc.layers?.find((l) => l.id === curDoc.activeLayerId) || curDoc.layers?.[0] || null;
              const selObj = selectedIds.length === 1 ? curDoc.objects?.[selectedIds[0]] : null;
              const initialImage = selObj && selObj.kind === 'image' && selObj.src
                ? {
                    id: selObj.id,
                    name: selObj.name || 'Imagem selecionada',
                    src: selObj.src,
                    x: selObj.transform?.x || 0,
                    y: selObj.transform?.y || 0,
                    width: selObj.transform?.width || 320,
                    height: selObj.transform?.height || 320,
                  }
                : null;
              openImageTraceModal({
                initialImage,
                artboard: activeArt,
                activeLayerId: activeLayer?.id || null,
                onInsertVectorObjects: (objs, opts = {}) => {
                  let next = cloneDeep(getActiveDoc());
                  const layer = next.layers?.find((l) => l.id === next.activeLayerId) || next.layers?.[0];
                  const artId = next.activeArtboardId || next.artboards?.[0]?.id || 'ab_1';
                  const lyrId = layer?.id || 'layer_1';
                  let insertSlot = layer ? layer.objectIds.length : 0;

                  if (opts.replaceSourceId && next.objects?.[opts.replaceSourceId]) {
                    const srcObj = next.objects[opts.replaceSourceId];
                    const srcLayer = next.layers?.find((l) => l.id === srcObj.layerId) || layer;
                    const idx = srcLayer ? srcLayer.objectIds.indexOf(opts.replaceSourceId) : -1;
                    if (idx >= 0) {
                      srcLayer.objectIds.splice(idx, 1);
                      insertSlot = idx;
                    }
                    delete next.objects[opts.replaceSourceId];
                  }

                  const newIds = [];
                  objs.forEach((o, i) => {
                    next.objects[o.id] = { ...o, artboardId: artId, layerId: lyrId };
                    if (layer) layer.objectIds.splice(insertSlot + i, 0, o.id);
                    newIds.push(o.id);
                  });
                  if (opts.groupOutput && newIds.length > 1) {
                    const grouped = groupObjects(next, newIds, `Vetor: ${opts.sourceName || 'Imagem'}`);
                    next = grouped.nextDoc;
                    selectedIds = grouped.groupId ? [grouped.groupId] : newIds;
                  } else {
                    selectedIds = newIds;
                  }
                  commitDoc(next, 'Vetorizar imagem (Image Trace)');
                  notify(
                    opts.replaceSourceId
                      ? `Imagem substituída por ${objs.length} forma(s) vetorial(is)!`
                      : `${objs.length} forma(s) vetorizada(s)!`,
                    'success'
                  );
                },
                onInsertReferenceImage: ({ id, src, width, height, x, y }) => {
                  const next = cloneDeep(getActiveDoc());
                  const layer = next.layers?.find((l) => l.id === next.activeLayerId) || next.layers?.[0];
                  const artId = next.activeArtboardId || next.artboards?.[0]?.id || 'ab_1';
                  next.objects[id] = {
                    id,
                    kind: 'image',
                    name: 'Referência (Template)',
                    artboardId: artId,
                    layerId: layer?.id || 'layer_1',
                    visible: true,
                    locked: true,
                    opacity: 0.4,
                    blendMode: 'normal',
                    parentId: null,
                    src,
                    crop: { x: 0, y: 0, width: 1, height: 1 },
                    transform: { x: x ?? 40, y: y ?? 40, width, height, rotation: 0, skewX: 0, skewY: 0, flipX: false, flipY: false, pivotX: 0.5, pivotY: 0.5 },
                    fill: { type: 'none' },
                    stroke: { width: 0 },
                    effects: [],
                  };
                  if (layer) layer.objectIds.unshift(id);
                  activeTool = 'pen';
                  commitDoc(next, 'Inserir camada de referência');
                  notify('Imagem inserida como camada de referência — use a Caneta!', 'info');
                },
                onNotify: notify,
              });
            }),
            buildMenuItem('Biblioteca de Ativos...', () => openAssetLibraryModal({
              getDoc: getActiveDoc,
              getSelectedIds: () => selectedIds,
              onInsertAsset: (asset) => {
                if (!asset?.payload) return;
                const next = cloneDeep(getActiveDoc());
                const copy = cloneDeep(asset.payload);
                copy.id = createId('obj');
                copy.parentId = null;
                copy.transform = { ...copy.transform, x: (copy.transform?.x || 40) + 20, y: (copy.transform?.y || 40) + 20 };
                next.objects[copy.id] = copy;
                next.layers?.[0]?.objectIds.push(copy.id);
                selectedIds = [copy.id];
                commitDoc(next, `Inserir ativo "${asset.name}"`);
              },
              onNotify: notify,
            })),
            buildMenuItem('Símbolos SVG...', () => openSymbolsModal({
              doc: getActiveDoc(),
              selectedIds: [...selectedIds],
              onCommitDoc: (nextDoc, label) => commitDoc(nextDoc, label),
              onSelectIds: (ids) => {
                selectedIds = Array.isArray(ids) ? [...ids] : [];
                syncAllViews();
              },
              onNotify: notify,
            })),
            buildMenuItem(
              `Tema da interface: ${getThemeLabel(prefs.theme)}`,
              () => {
                setTheme(cycleThemeId(prefs.theme));
              },
              getThemeDefinition(prefs.theme).isGlass ? 'accent' : ''
            ),
            buildMenuItem('Preferências e Ajuda', () =>
              openPreferencesModal({
                getPrefs: () => prefs,
                onUpdatePrefs: handleUpdatePrefs,
                getRenderDiagnostics: () => svgCanvas.getRenderDiagnostics(),
                onReconnectWebGL2: () => {
                  const res = svgCanvas.reconnectWebGL2?.();
                  notify(res?.message || 'Tentativa de reconexão WebGL2 concluída.', res?.ok ? 'success' : 'warning');
                },
                onClearColorHistory: () => {
                  propertiesPanel.reloadColorStore();
                  mobileColorPicker.reloadColorStore();
                  notify('Histórico de cores limpo.', 'info');
                },
              })
            ),
          ]
        );
        header.appendChild(dd);
      }

      topbarHost.appendChild(header);
      return;
    }

    // Desktop / Tablet Topbar
    const header = el('header', { className: 'studio-topbar' });
    const left = el('div', { className: 'topbar-left' });

    left.appendChild(
      el('div', { className: 'brand-lockup' }, [
        brandLogo(24),
        el('span', { className: 'brand-name' }, 'Illustra Studio'),
      ])
    );
    left.appendChild(el('div', { className: 'topbar-divider' }));

    // Menubar
    const menubar = el('nav', { className: 'menubar' });
    const menuDefs = [
      ['arquivo', 'Arquivo'],
      ['editar', 'Editar'],
      ['exibir', 'Exibir'],
      ['objeto', 'Objeto'],
      ['historico', 'Histórico'],
    ];

    menuDefs.forEach(([id, label]) => {
      const wrap = el('div', { className: 'menu-item-wrap' });
      wrap.appendChild(
        el(
          'button',
          {
            className: 'menu-trigger',
            'data-open': String(openMenu === id),
            onClick: (e) => {
              e.stopPropagation();
              openMenu = openMenu === id ? null : id;
              renderTopbar();
            },
          },
          label
        )
      );

      if (openMenu === id) {
        const dd = el('div', { className: 'menu-dropdown', onClick: (e) => e.stopPropagation() });
        if (id === 'arquivo') {
          dd.append(
            buildMenuItem('Novo / Abrir / Modelos...', () => openDocumentsModal({ currentDoc: activeDoc, onOpenDoc: openDocumentInTab, onNotify: notify })),
            buildMenuItem('Salvar Projeto (Ctrl+S)', saveManual),
            buildMenuItem('Versões Salvas (Restauração)...', () => openNamedVersionsModal({
              historyManager: getHistory(activeDoc),
              getDoc: getActiveDoc,
              onRestoreDoc: (restored, verName) => commitDoc(restored, `Restaurar "${verName}"`),
              onNotify: notify,
            })),
            buildMenuItem('Notas / Comentários no Canvas...', () => openAnnotationsModal({
              getDoc: getActiveDoc,
              getSelectedIds: () => selectedIds,
              showAnnotations,
              onToggleVisibility: (v) => { showAnnotations = v; syncCanvasAndTopbar(); },
              onChanged: () => syncCanvasAndTopbar(),
              onNotify: notify,
            })),
            buildMenuItem('Harmonia Cromática...', () => {
              const curDoc = getActiveDoc();
              const obj = selectedIds.length > 0 ? curDoc?.objects?.[selectedIds[0]] : null;
              openColorHarmonyModal({
                initialHex: obj?.fill?.type === 'solid' ? obj.fill.color : '#7C6EF7',
                onApplyColor: (hex) => {
                  if (selectedIds.length === 0) {
                    notify('Selecione um objeto para aplicar a cor.', 'info');
                    return;
                  }
                  const next = cloneDeep(curDoc);
                  selectedIds.forEach((id) => {
                    const o = next.objects[id];
                    if (o?.fill) {
                      o.fill.type = 'solid';
                      o.fill.color = hex;
                    }
                  });
                  commitDoc(next, 'Aplicar cor harmônica');
                },
                onNotify: notify,
              });
            }),
            buildMenuItem('Estilos Gráficos...', () => openGraphicStylesModal({
              getDoc: getActiveDoc,
              getSelectedIds: () => selectedIds,
              onApplyStyle: (st) => {
                const curDoc = getActiveDoc();
                if (!curDoc || selectedIds.length === 0) return;
                const next = cloneDeep(curDoc);
                selectedIds.forEach((id) => {
                  if (next.objects[id]) next.objects[id] = applyGraphicStyleToObject(next.objects[id], st);
                });
                commitDoc(next, `Aplicar estilo "${st.name}"`);
              },
              onNotify: notify,
            })),
            buildMenuItem('Biblioteca de Ativos...', () => openAssetLibraryModal({
              getDoc: getActiveDoc,
              getSelectedIds: () => selectedIds,
              onInsertAsset: (asset) => {
                if (!asset?.payload) return;
                const next = cloneDeep(getActiveDoc());
                const copy = cloneDeep(asset.payload);
                copy.id = createId('obj');
                copy.parentId = null;
                copy.transform = { ...copy.transform, x: (copy.transform?.x || 40) + 20, y: (copy.transform?.y || 40) + 20 };
                next.objects[copy.id] = copy;
                next.layers?.[0]?.objectIds.push(copy.id);
                selectedIds = [copy.id];
                commitDoc(next, `Inserir ativo "${asset.name}"`);
              },
              onNotify: notify,
            })),
            buildMenuItem('Símbolos SVG...', () => openSymbolsModal({
              doc: getActiveDoc(),
              selectedIds: [...selectedIds],
              onCommitDoc: (nextDoc, label) => commitDoc(nextDoc, label),
              onSelectIds: (ids) => {
                selectedIds = Array.isArray(ids) ? [...ids] : [];
                syncAllViews();
              },
              onNotify: notify,
            })),
            buildMenuItem('Recolorir Arte (Antes/Depois)...', () => openRecolorArtworkModal({
              getDoc: getActiveDoc,
              getSelectedIds: () => selectedIds,
              onPreviewDoc: (previewDoc) => liveDoc(previewDoc),
              onCommitDoc: commitDoc,
              onNotify: notify,
            })),
            buildMenuItem('Efeitos de Distorção (Roughen/Zigzag/Scribble)...', () => openDistortEffectsModal({
              getDoc: getActiveDoc,
              getSelectedIds: () => selectedIds,
              onCommitDoc: commitDoc,
              onNotify: notify,
            })),
            buildMenuItem('Repetição Radial / Grade...', () => openRepeatPanelModal({
              getDoc: getActiveDoc,
              getSelectedIds: () => selectedIds,
              onCommitDoc: commitDoc,
              onSelectIds: (nextIds) => { selectedIds = nextIds; syncAllViews(); },
              onNotify: notify,
            })),
            buildMenuItem('Objetos no Caminho...', () => activateObjectsOnPathTool()),
            buildMenuItem('Simetria / Espelho...', () => activateSymmetryTool()),
            buildMenuItem('Importar PDF / EPS Vetorial...', () => {
              const inp = document.createElement('input');
              inp.type = 'file';
              inp.accept = '.pdf,.eps,.ps,application/pdf,application/postscript';
              inp.onchange = async () => {
                const f = inp.files?.[0];
                if (!f) return;
                const buf = await f.arrayBuffer();
                const res = await importPdfOrEpsBuffer(buf, f.name);
                if (!res.ok) {
                  notify(res.message, 'error');
                  return;
                }
                const next = cloneDeep(getActiveDoc());
                const layer = next.layers?.[0];
                const newIds = [];
                res.objects.forEach((o) => {
                  next.objects[o.id] = o;
                  if (layer) layer.objectIds.push(o.id);
                  newIds.push(o.id);
                });
                selectedIds = newIds;
                commitDoc(next, `Importar ${res.format.toUpperCase()}`);
                notify(res.message, 'success');
              };
              inp.click();
            }),
            buildMenuItem('Rastrear Imagem (Image Trace)...', () => {
              const curDoc = getActiveDoc();
              const activeArt = curDoc.artboards?.find((a) => a.id === curDoc.activeArtboardId) || curDoc.artboards?.[0] || null;
              const activeLayer = curDoc.layers?.find((l) => l.id === curDoc.activeLayerId) || curDoc.layers?.[0] || null;
              const selObj = selectedIds.length === 1 ? curDoc.objects?.[selectedIds[0]] : null;
              const initialImage = selObj && selObj.kind === 'image' && selObj.src
                ? {
                    id: selObj.id,
                    name: selObj.name || 'Imagem selecionada',
                    src: selObj.src,
                    x: selObj.transform?.x || 0,
                    y: selObj.transform?.y || 0,
                    width: selObj.transform?.width || 320,
                    height: selObj.transform?.height || 320,
                  }
                : null;
              openImageTraceModal({
                initialImage,
                artboard: activeArt,
                activeLayerId: activeLayer?.id || null,
                onInsertVectorObjects: (objs, opts = {}) => {
                  let next = cloneDeep(getActiveDoc());
                  const layer = next.layers?.find((l) => l.id === next.activeLayerId) || next.layers?.[0];
                  const artId = next.activeArtboardId || next.artboards?.[0]?.id || 'ab_1';
                  const lyrId = layer?.id || 'layer_1';
                  let insertSlot = layer ? layer.objectIds.length : 0;

                  if (opts.replaceSourceId && next.objects?.[opts.replaceSourceId]) {
                    const srcObj = next.objects[opts.replaceSourceId];
                    const srcLayer = next.layers?.find((l) => l.id === srcObj.layerId) || layer;
                    const idx = srcLayer ? srcLayer.objectIds.indexOf(opts.replaceSourceId) : -1;
                    if (idx >= 0) {
                      srcLayer.objectIds.splice(idx, 1);
                      insertSlot = idx;
                    }
                    delete next.objects[opts.replaceSourceId];
                  }

                  const newIds = [];
                  objs.forEach((o, i) => {
                    next.objects[o.id] = { ...o, artboardId: artId, layerId: lyrId };
                    if (layer) layer.objectIds.splice(insertSlot + i, 0, o.id);
                    newIds.push(o.id);
                  });
                  if (opts.groupOutput && newIds.length > 1) {
                    const grouped = groupObjects(next, newIds, `Vetor: ${opts.sourceName || 'Imagem'}`);
                    next = grouped.nextDoc;
                    selectedIds = grouped.groupId ? [grouped.groupId] : newIds;
                  } else {
                    selectedIds = newIds;
                  }
                  commitDoc(next, 'Vetorizar imagem (Image Trace)');
                  notify(
                    opts.replaceSourceId
                      ? `Imagem substituída por ${objs.length} forma(s) vetorial(is)!`
                      : `${objs.length} forma(s) vetorizada(s)!`,
                    'success'
                  );
                },
                onInsertReferenceImage: ({ id, src, width, height, x, y }) => {
                  const next = cloneDeep(getActiveDoc());
                  const layer = next.layers?.find((l) => l.id === next.activeLayerId) || next.layers?.[0];
                  const artId = next.activeArtboardId || next.artboards?.[0]?.id || 'ab_1';
                  next.objects[id] = {
                    id,
                    kind: 'image',
                    name: 'Referência (Template)',
                    artboardId: artId,
                    layerId: layer?.id || 'layer_1',
                    visible: true,
                    locked: true,
                    opacity: 0.4,
                    blendMode: 'normal',
                    parentId: null,
                    src,
                    crop: { x: 0, y: 0, width: 1, height: 1 },
                    transform: { x: x ?? 40, y: y ?? 40, width, height, rotation: 0, skewX: 0, skewY: 0, flipX: false, flipY: false, pivotX: 0.5, pivotY: 0.5 },
                    fill: { type: 'none' },
                    stroke: { width: 0 },
                    effects: [],
                  };
                  if (layer) layer.objectIds.unshift(id);
                  activeTool = 'pen';
                  commitDoc(next, 'Inserir camada de referência');
                  notify('Imagem inserida como camada de referência — use a Caneta!', 'info');
                },
                onNotify: notify,
              });
            }),
            buildMenuItem('Borracha (Shift+E)', () => { activeTool = 'pathEraser'; openMenu = null; syncAllViews(); }),
            buildMenuItem('Live Paint (Balde de Regiões)', () => {
              activeTool = 'livePaint';
              const res = computeLivePaintCells(getActiveDoc(), selectedIds, livePaintConfig);
              livePaintCells = res.ok ? res.cells : [];
              svgCanvas.setLivePaintPreviewCells(livePaintCells);
              notify(res.message, res.ok ? 'success' : 'info');
              openMenu = null;
              syncAllViews();
            }),
            buildMenuItem('Largura de Traço (Width Tool)', () => { activeTool = 'widthTool'; openMenu = null; syncAllViews(); }),
            buildMenuItem('Pattern ao Vivo', () => { activeTool = 'livePattern'; openMenu = null; syncAllViews(); }),
            buildMenuItem('Renomear Documento...', openRenameDialog),
            buildMenuItem('Duplicar Documento', () => {
              const dup = cloneDeep(activeDoc);
              dup.id = createId('doc');
              dup.name = `${activeDoc.name} (Cópia)`;
              openDocumentInTab(dup);
            }),
            el('div', { className: 'menu-sep' }),
            buildMenuItem('Importar SVG / SVGZ Editável...', () => svgInput.click()),
            buildMenuItem('Editor XML SVG (Código & Validação)...', () => openSvgXmlEditorModal({
              doc: activeDoc,
              onApplySvgDoc: (next, rootIds, warns) => {
                selectedIds = rootIds;
                commitDoc(next, 'Atualizar SVG via Editor XML');
                notify(warns?.length ? `SVG aplicado (${warns.length} aviso(s)).` : 'Documento atualizado a partir do XML SVG!', warns?.length ? 'warning' : 'success');
              },
              onNotify: notify,
            })),
            buildMenuItem('Importar Imagem (PNG/JPG/WebP)...', () => imgInput.click()),
            buildMenuItem('Importar Vídeo...', () => vidInput.click()),
            el('div', { className: 'menu-sep' }),
            buildMenuItem('Pixel Studio (Pixel → Vector Drawable)...', () => launchPixelStudio(), 'accent'),
            buildMenuItem('Animador de Objetos (Timeline)...', () => launchAnimationEditor(), 'accent'),
            buildMenuItem('Exportar (SVG / SVGZ / PNG / JPG / WebP / PDF)...', () => openExportModal({ doc: activeDoc, selectedIds, onNotify: notify, onOpenPixelStudio: launchPixelStudio }), 'accent')
          );
        } else if (id === 'editar') {
          dd.append(
            buildMenuItem('Desfazer (Ctrl+Z)', handleUndo),
            buildMenuItem('Refazer (Ctrl+Y)', handleRedo),
            el('div', { className: 'menu-sep' }),
            buildMenuItem('Selecionar Tudo (Ctrl+A)', () => {
              selectedIds = Object.values(activeDoc.objects)
                .filter((o) => o.artboardId === activeDoc.activeArtboardId && o.parentId === null && isObjectCanvasSelectable(activeDoc, o.id))
                .map((o) => o.id);
              syncAllViews();
            }),
            buildMenuItem('Desselecionar', () => {
              selectedIds = [];
              syncAllViews();
            }),
            el('div', { className: 'menu-sep' }),
            buildMenuItem('Preferências da Interface...', () =>
              openPreferencesModal({
                getPrefs: () => prefs,
                onUpdatePrefs: handleUpdatePrefs,
                getRenderDiagnostics: () => svgCanvas.getRenderDiagnostics(),
                onReconnectWebGL2: () => {
                  const res = svgCanvas.reconnectWebGL2?.();
                  notify(res?.message || 'Tentativa de reconexão WebGL2 concluída.', res?.ok ? 'success' : 'warning');
                },
                onClearColorHistory: () => {
                  propertiesPanel.reloadColorStore();
                  mobileColorPicker.reloadColorStore();
                  notify('Histórico de cores limpo.', 'info');
                },
              })
            )
          );
        } else if (id === 'exibir') {
          const snapOn = activeDoc.snap?.enabled !== false;
          dd.append(
            buildMenuItem('Zoom na Seleção (Ctrl+3)', zoomToSelection),
            buildMenuItem('Ver Todos os Objetos (Ctrl+0)', zoomToAllObjects),
            buildMenuItem('Ajustar Prancheta na Tela (Ctrl+2)', centerArtboardInView),
            buildMenuItem('Zoom 100% (Ctrl+1)', zoomToActualSize),
            buildMenuItem('Voltar Zoom Anterior', returnToPreviousZoom),
            el('div', { className: 'menu-sep' }),
            buildMenuItem(
              snapOn ? 'Snap Magnético: Ativado (Shift+S)' : 'Snap Magnético: Desativado (Shift+S)',
              () => {
                openMenu = null;
                toggleSnapEnabled();
              },
              snapOn ? 'accent' : ''
            ),
            buildMenuItem('Réguas, Grade, Guias e Snap...', () => openGuidesSnapModal({ getDoc: getActiveDoc, onCommitDoc: commitDoc })),
            el('div', { className: 'menu-sep' }),
            buildMenuItem('Alternar Barra de Ferramentas', () => {
              prefs = { ...prefs, leftCollapsed: !prefs.leftCollapsed };
              savePreferences(prefs);
              syncLayoutShell();
            }),
            buildMenuItem('Alternar Painel de Propriedades', () => {
              if (device === 'mobile') {
                mobileSheet = mobileSheet === 'propriedades' ? null : 'propriedades';
                renderMobileSheet();
                renderMobileBar();
                renderTopbar();
                renderPropertiesFloating();
              } else {
                propertiesFloatingOpen = !propertiesFloatingOpen;
                syncLayoutShell();
                syncCanvasAndPanels();
              }
            }),
            ...((prefs.layersDockPosition || 'bottom') === 'right'
              ? [
                  buildMenuItem('Alternar Painel Direito (Camadas)', () => {
                    prefs = { ...prefs, rightCollapsed: !prefs.rightCollapsed };
                    savePreferences(prefs);
                    syncLayoutShell();
                  }),
                ]
              : []),
            buildMenuItem('Alternar Painel Inferior', () => {
              prefs = { ...prefs, bottomCollapsed: !prefs.bottomCollapsed };
              savePreferences(prefs);
              syncLayoutShell();
            }),
            el('div', { className: 'menu-sep' }),
            ...THEME_OPTIONS.map((t) =>
              buildMenuItem(
                `Tema da interface: ${t.label}`,
                () => setTheme(t.id),
                normalizeThemeId(prefs.theme) === t.id ? 'accent' : ''
              )
            )
          );
        } else if (id === 'objeto') {
          dd.append(
            buildMenuItem('Adicionar Retângulo', () => quickCreateObject('rect')),
            buildMenuItem('Adicionar Círculo', () => quickCreateObject('circle')),
            buildMenuItem('Adicionar Polígono', () => quickCreateObject('polygon')),
            buildMenuItem('Adicionar Texto', () => quickCreateObject('text')),
            el('div', { className: 'menu-sep' }),
            buildMenuItem('Agrupar Seleção (Ctrl+G)', () => {
              if (selectedIds.length < 1) return;
              const res = groupObjects(activeDoc, selectedIds);
              if (res.groupId) {
                commitDoc(res.nextDoc, res.label);
                selectedIds = [res.groupId];
                syncAllViews();
              }
            }),
            buildMenuItem('Desagrupar (Ctrl+Shift+G)', () => {
              const gids = selectedIds.filter((oid) => activeDoc.objects[oid]?.kind === 'group');
              if (gids.length === 0) return;
              const res = ungroupObjects(activeDoc, gids);
              selectedIds = res.selectedIds || [];
              commitDoc(res.nextDoc, res.label);
            }),
            buildMenuItem('Máscara de Recorte (Ctrl+7)', () => {
              const res = createMaskGroup(activeDoc, selectedIds, 'clip', true);
              if (res.error) notify(res.error, 'warning');
              else {
                selectedIds = [res.groupId];
                commitDoc(res.nextDoc, res.label);
              }
            }),
            el('div', { className: 'menu-sep' }),
            buildMenuItem('Estilete por Objeto (X)', () => activateObjectCutterTool(), 'accent'),
            el('div', { className: 'menu-sep' }),
            buildMenuItem('Criar Pattern da Seleção...', () => openPatternEditorForSelection({ applyToSelection: false })),
            buildMenuItem('Biblioteca e Gerador de Patterns...', () => openPatternLibrary('library'), 'accent')
          );
          const selNonLights = selectedIds.filter((oid) => {
            const o = activeDoc.objects?.[oid];
            return o && o.kind !== 'light' && o.visible !== false && !isLightingExemptObject(o);
          });
          if (selNonLights.length > 0) {
            const hasBoundEmitter = selNonLights.some((oid) => getBoundEmitterLightsForObject(activeDoc, oid).length > 0);
            dd.appendChild(el('div', { className: 'menu-sep' }));
            dd.appendChild(
              buildMenuItem('Transformar em Emissor de Luz 2D', () => {
                convertObjectsToEmittersAndSelect(selNonLights, { selectLight: true, focusLightTool: true });
              }, 'accent')
            );
            if (hasBoundEmitter) {
              dd.appendChild(
                buildMenuItem('Remover Emissão de Luz 2D', () => {
                  const res = removeLightEmittersForObjects(activeDoc, selNonLights);
                  if (res.removedIds.length > 0) {
                    commitDoc(res.nextDoc, 'Remover emissor de luz');
                    notify('Emissão de luz removida.', 'info');
                  }
                })
              );
            }
          }
          const selLgIds = selectedIds.filter((oid) => canObjectUseLiquidGlass(activeDoc.objects[oid]));
          if (selLgIds.length > 0) {
            const anyLgOn = selLgIds.some((oid) => hasActiveLiquidGlass(activeDoc.objects[oid]));
            dd.appendChild(el('div', { className: 'menu-sep' }));
            dd.appendChild(
              buildMenuItem(
                anyLgOn ? 'Editar Liquid Glass do Objeto...' : 'Aplicar Liquid Glass Editável...',
                () => openOrToggleLiquidGlassForIds(selLgIds, { disable: false, focusInspector: true }),
                'accent'
              )
            );
            if (anyLgOn) {
              dd.appendChild(
                buildMenuItem(
                  'Remover Liquid Glass do Objeto',
                  () => openOrToggleLiquidGlassForIds(selLgIds, { disable: true, focusInspector: false })
                )
              );
            }
          }
          const sel3dIds = selectedIds.filter((oid) => canObjectBeConverted3d(activeDoc.objects[oid]));
          if (sel3dIds.length > 0) {
            const isEditingExisting3d = sel3dIds.length === 1 && Boolean(activeDoc.objects[sel3dIds[0]]?.meta3d);
            dd.appendChild(el('div', { className: 'menu-sep' }));
            dd.appendChild(
              buildMenuItem(
                isEditingExisting3d ? 'Editar Objeto 3D...' : 'Converter 2D em 3D (JavaScript)...',
                () => openConvert3dForIds(sel3dIds),
                'accent'
              )
            );
          }
          if (selectedIds.length === 1 && activeDoc.objects[selectedIds[0]]?.kind === 'text') {
            dd.appendChild(el('div', { className: 'menu-sep' }));
            dd.appendChild(buildMenuItem('Abrir Editor de Texto...', () => openTextEditorForId(selectedIds[0]), 'accent'));
            dd.appendChild(buildMenuItem('Converter Texto em Objetos Vetoriais...', () => openTextConversionForId(selectedIds[0], 'vector')));
            dd.appendChild(buildMenuItem('Rasterizar Texto (PNG)...', () => openTextConversionForId(selectedIds[0], 'raster')));
          }
        } else if (id === 'historico') {
          dd.append(
            buildMenuItem(`Desfazer: ${histState.entries[histState.index]?.label ?? '—'}`, handleUndo),
            buildMenuItem('Refazer', handleRedo),
            buildMenuItem('Ver Histórico Completo', () => {
              prefs = { ...prefs, bottomCollapsed: false, showBottomDock: true };
              bottomTab = 'historico';
              savePreferences(prefs);
              syncLayoutShell();
              syncAllViews();
            })
          );
        }
        wrap.appendChild(dd);
      }
      menubar.appendChild(wrap);
    });
    left.appendChild(menubar);

    // Document Tabs (desktop)
    const docTabs = el('div', { className: 'doc-tabs' });
    docs.forEach((d) => {
      const isActive = d.id === activeDoc.id;
      const tabEl = el(
        'div',
        {
          className: 'doc-tab',
          'data-active': String(isActive),
          onClick: () => {
            if (isActive) openRenameDialog();
            else {
              svgCanvas.flushTypingCommit();
              textEdit = null;
              activeDocId = d.id;
              selectedIds = [];
              selectedVertexIds = [];
              isolatedGroupId = null;
              if (activeTool === 'objectCutter') {
                objectCutterSession = null;
                objectCutterAnalysis = null;
                activeTool = 'select';
              }
              clearNeuralShapeState(false);
              syncAllViews();
            }
          },
          title: isActive ? 'Clique para renomear documento' : d.name,
        },
        [
          el('span', { style: { maxWidth: '110px', overflow: 'hidden', textOverflow: 'ellipsis' } }, d.name),
          el(
            'button',
            {
              className: 'doc-tab-close',
              title: 'Fechar documento',
              onClick: (e) => {
                e.stopPropagation();
                closeDocTab(d.id);
              },
            },
            '×'
          ),
        ]
      );
      docTabs.appendChild(tabEl);
    });
    docTabs.appendChild(
      el(
        'button',
        {
          className: 'icon-btn',
          style: { width: '26px', height: '26px', flexShrink: '0' },
          title: 'Novo ou Abrir Documento',
          onClick: () => openDocumentsModal({ currentDoc: activeDoc, onOpenDoc: openDocumentInTab, onNotify: notify }),
        },
        icon('plus', 14)
      )
    );
    left.appendChild(docTabs);

    // Right actions
    const right = el('div', { className: 'topbar-right' });
    right.append(
      el('button', { className: 'icon-btn', disabled: !canUndo, title: 'Desfazer (Ctrl+Z)', onClick: handleUndo }, icon('undo', 16)),
      el('button', { className: 'icon-btn', disabled: !canRedo, title: 'Refazer (Ctrl+Y)', onClick: handleRedo }, icon('redo', 16)),
      el('div', { className: 'zoom-pill font-mono-num' }, [
        el('button', { title: 'Reduzir zoom (Ctrl+-)', onClick: () => stepZoom(1 / 1.25) }, '−'),
        el('button', {
          className: 'zoom-pct-btn',
          style: { padding: '0 4px' },
          title: selectedIds.length > 0 ? 'Clique: Ajustar prancheta · Alt+Clique: Zoom na seleção' : 'Ajustar prancheta na tela (Ctrl+2)',
          onClick: (e) => {
            if (e.altKey && selectedIds.length > 0) zoomToSelection();
            else centerArtboardInView();
          },
        }, `${Math.round(zoom * 100)}%`),
        el('button', { title: 'Ampliar zoom (Ctrl++)', onClick: () => stepZoom(1.25) }, '+'),
      ]),
      el(
        'button',
        {
          className: 'icon-btn',
          'aria-pressed': String(activeDoc.snap?.enabled !== false),
          title: activeDoc.snap?.enabled !== false ? 'Snap Magnético Ativo (Shift+S)' : 'Snap Magnético Desativado (Shift+S)',
          style:
            activeDoc.snap?.enabled !== false
              ? { background: 'var(--accent-soft)', color: 'var(--accent-bright)' }
              : { opacity: '0.65' },
          onClick: toggleSnapEnabled,
        },
        icon('magnet', 16)
      ),
      el(
        'button',
        {
          className: 'icon-btn',
          title: 'Grade, Réguas e Guias',
          onClick: () => openGuidesSnapModal({ getDoc: getActiveDoc, onCommitDoc: commitDoc }),
        },
        icon('grid', 16)
      ),
      el(
        'button',
        {
          className: 'icon-btn',
          title: 'Alternar barra esquerda',
          style: !prefs.leftCollapsed ? { color: 'var(--accent-bright)' } : {},
          onClick: () => {
            prefs = { ...prefs, leftCollapsed: !prefs.leftCollapsed };
            savePreferences(prefs);
            syncLayoutShell();
          },
        },
        icon('panelLeft', 16)
      ),
      el(
        'button',
        {
          className: 'icon-btn',
          title: 'Alternar painel de propriedades',
          style: propertiesFloatingOpen ? { color: 'var(--accent-bright)' } : {},
          onClick: () => {
            propertiesFloatingOpen = !propertiesFloatingOpen;
            syncLayoutShell();
            syncCanvasAndPanels();
          },
        },
        icon('sliders', 16)
      ),
      ...((prefs.layersDockPosition || 'bottom') === 'right'
        ? [
            el(
              'button',
              {
                className: 'icon-btn',
                title: 'Alternar painel direito (Camadas)',
                style: !prefs.rightCollapsed ? { color: 'var(--accent-bright)' } : {},
                onClick: () => {
                  prefs = { ...prefs, rightCollapsed: !prefs.rightCollapsed };
                  savePreferences(prefs);
                  syncLayoutShell();
                },
              },
              icon('panelRight', 16)
            ),
          ]
        : []),
      el(
        'button',
        {
          className: 'icon-btn',
          title: 'Alternar painel inferior',
          style: !prefs.bottomCollapsed ? { color: 'var(--accent-bright)' } : {},
          onClick: () => {
            prefs = { ...prefs, bottomCollapsed: !prefs.bottomCollapsed };
            savePreferences(prefs);
            syncLayoutShell();
          },
        },
        icon('panelBottom', 16)
      ),
      el(
        'button',
        {
          className: 'icon-btn',
          title: 'Preferências e Ajuda',
          onClick: () =>
            openPreferencesModal({
              getPrefs: () => prefs,
              onUpdatePrefs: handleUpdatePrefs,
              getRenderDiagnostics: () => svgCanvas.getRenderDiagnostics(),
              onReconnectWebGL2: () => {
                const res = svgCanvas.reconnectWebGL2?.();
                notify(res?.message || 'Tentativa de reconexão WebGL2 concluída.', res?.ok ? 'success' : 'warning');
              },
              onClearColorHistory: () => {
                propertiesPanel.reloadColorStore();
                mobileColorPicker.reloadColorStore();
                notify('Histórico de cores limpo.', 'info');
              },
            }),
        },
        icon('settings', 16)
      ),
      el(
        'button',
        { className: 'studio-btn', onClick: saveManual },
        [icon('save', 14), saveState === 'salvando' ? 'Salvando...' : 'Salvar']
      ),
      el(
        'button',
        {
          className: 'studio-btn primary',
          onClick: () => openExportModal({ doc: activeDoc, selectedIds, onNotify: notify, onOpenPixelStudio: launchPixelStudio }),
        },
        [icon('download', 14), 'Exportar']
      )
    );

    header.append(left, right);
    topbarHost.appendChild(header);
  }

  function renderToolRail() {
    railHost.innerHTML = '';
    const isMobile = device === 'mobile';
    const list = el('div', {
      className: 'tool-rail-list',
      style: { width: isMobile ? '48px' : '54px' },
    });

    let prevCategory = null;
    STUDIO_TOOLS.forEach((t) => {
      if (prevCategory !== null && t.category !== prevCategory) {
        list.appendChild(el('div', { className: 'tool-rail-sep', 'aria-hidden': 'true' }));
      }
      prevCategory = t.category;
      const btn = el(
        'button',
        {
          className: `studio-tool-btn ${isMobile ? 'touch-target' : ''}`,
          'data-active': String(activeTool === t.id),
          title: t.shortcut ? `${t.label} (${t.shortcut})` : t.label,
          'aria-label': t.label,
          onClick: () => {
            if (textEdit && t.id !== 'text') {
              svgCanvas.flushTypingCommit();
              textEdit = null;
            }
            if (t.id === 'objectCutter') {
              activateObjectCutterTool();
              return;
            }
            if (t.id === 'convert3d') {
              activateConvert3dTool();
              return;
            }
            if (t.id === 'neuralShape') {
              activateNeuralShapeTool();
              return;
            }
            if (activeTool === 'objectCutter') {
              objectCutterSession = null;
              objectCutterAnalysis = null;
            }
            if (activeTool === 'shapeBuilder' && t.id !== 'shapeBuilder') {
              shapeBuilderAnalysis = null;
              shapeBuilderKey = '';
              shapeBuilderDocRef = null;
            }
            if (activeTool === 'blend' && t.id !== 'blend') {
              blendPreview = null;
              blendKey = '';
              blendDocRef = null;
            }
            if (activeTool === 'objectsOnPath' && t.id !== 'objectsOnPath') {
              oopPreview = null;
              oopKey = '';
              oopDocRef = null;
              oopEditingGroupId = null;
              oopPathId = null;
              resetObjectsOnPathPopover();
            }
            if (activeTool === 'symmetry' && t.id !== 'symmetry') {
              symmetryActiveHandle = null;
              svgCanvas.setSymmetrySnapGuides([], []);
            }
            if (activeTool === 'envelopeDistort' && t.id !== 'envelopeDistort') {
              envelopePreview = null;
              envelopeKey = '';
              envelopeSelKey = '';
              envelopeDocRef = null;
            }
            if (activeTool === 'pathEraser' && t.id !== 'pathEraser') {
              eraserLastCursorPt = null;
              svgCanvas.setPathEraserOverlay(null);
            }
            if (activeTool === 'livePaint' && t.id !== 'livePaint') {
              svgCanvas.setLivePaintPreviewCells([]);
            }
            if (activeTool === 'widthTool' && t.id !== 'widthTool') {
              widthToolHoverPt = null;
              widthToolSelectedPointIdx = -1;
              svgCanvas.setWidthToolOverlay(null);
            }
            activeTool = t.id;
            if (t.id === 'livePaint') {
              const res = computeLivePaintCells(getActiveDoc(), selectedIds, livePaintConfig);
              livePaintCells = res.ok ? res.cells : [];
              svgCanvas.setLivePaintPreviewCells(livePaintCells);
            } else if (t.id === 'shapeBuilder') {
              refreshShapeBuilderAnalysis(true);
            } else if (t.id === 'blend') {
              refreshBlendPreview(true);
            } else if (t.id === 'objectsOnPath') {
              activateObjectsOnPathTool();
              return;
            } else if (t.id === 'symmetry') {
              activateSymmetryTool();
              return;
            } else if (t.id === 'envelopeDistort') {
              refreshEnvelopePreview(true);
            }
            renderToolRail();
            syncCanvasAndPanels();
            showSelectedToolToast(t.id);
          },
        },
        icon(t.id, 16)
      );
      list.appendChild(btn);
    });
    renderRectQuickFab();
    list.appendChild(el('div', { className: 'rail-sep', style: { width: '20px', height: '1px', background: 'var(--border-subtle)', margin: '4px auto' } }));
    list.appendChild(
      el(
        'button',
        {
          className: 'tool-btn',
          'data-tool': 'pixelStudio',
          title: 'Pixel Studio (Pixel → Android Vector Drawable)',
          'aria-label': 'Abrir Pixel Studio',
          onClick: () => launchPixelStudio(),
        },
        icon('grid', 16)
      )
    );
    list.appendChild(
      el(
        'button',
        {
          className: 'tool-btn',
          'data-tool': 'animationEditor',
          title: 'Animador de Objetos (Timeline)',
          'aria-label': 'Abrir Animador de Objetos',
          onClick: () => launchAnimationEditor(),
        },
        icon('film', 16)
      )
    );
    railHost.appendChild(list);

    if (!isMobile) {
      railHost.appendChild(
        el(
          'button',
          {
            style: {
              padding: '8px',
              display: 'flex',
              justifyContent: 'center',
              color: 'var(--text-muted)',
              borderTop: '1px solid var(--border-subtle)',
            },
            title: 'Recolher barra',
            onClick: () => {
              prefs = { ...prefs, leftCollapsed: true };
              savePreferences(prefs);
              syncLayoutShell();
            },
          },
          icon('chevronLeft', 16)
        )
      );
    }
  }

  function renderMobileBar() {
    mobileBarHost.innerHTML = '';
    mobileHistoryFabHost.innerHTML = '';
    if (device !== 'mobile') return;

    const activeDoc = getActiveDoc();
    const hasRulers = Boolean(activeDoc?.showRulers);
    const historyBtn = el(
      'button',
      {
        className: 'mobile-history-fab',
        'data-active': String(mobileSheet === 'historico'),
        'data-has-rulers': String(hasRulers),
        title: 'Histórico',
        'aria-label': 'Histórico',
        onClick: (e) => {
          e.stopPropagation();
          mobileSheet = mobileSheet === 'historico' ? null : 'historico';
          renderMobileSheet();
          renderMobileBar();
        },
      },
      icon('history', 16)
    );
    mobileHistoryFabHost.appendChild(historyBtn);

    const bar = el('nav', { className: 'mobile-bottom-bar' }, [
      el(
        'button',
        {
          className: 'mobile-shortcut-btn',
          'data-active': String(mobileSheet === 'camadas'),
          onClick: () => {
            mobileSheet = mobileSheet === 'camadas' ? null : 'camadas';
            renderMobileSheet();
            renderMobileBar();
          },
        },
        [icon('layers', 20), el('span', {}, 'Camadas')]
      ),
      el(
        'button',
        {
          className: 'mobile-shortcut-btn',
          'data-active': String(mobileSheet === 'formas'),
          onClick: () => {
            if (mobileSheet === 'formas') {
              mobileSheet = null;
              renderMobileSheet();
              renderMobileBar();
            } else {
              activateNeuralShapeTool();
            }
          },
        },
        [icon('neuralShape', 20), el('span', {}, 'Formas')]
      ),
      el(
        'button',
        {
          className: 'mobile-shortcut-btn',
          'aria-label': 'Adicionar',
          onClick: () => {
            mobileSheet = mobileSheet === 'adicionar' ? null : 'adicionar';
            renderMobileSheet();
            renderMobileBar();
          },
        },
        el('span', { className: 'mobile-add-fab' }, icon('plus', 20))
      ),
      el(
        'button',
        {
          className: 'mobile-shortcut-btn',
          onClick: () => openGuidesSnapModal({ getDoc: getActiveDoc, onCommitDoc: commitDoc }),
        },
        [icon('grid', 20), el('span', {}, 'Guias')]
      ),
      el(
        'button',
        {
          className: 'mobile-shortcut-btn',
          onClick: () => openExportModal({ doc: getActiveDoc(), selectedIds, onNotify: notify, onOpenPixelStudio: launchPixelStudio }),
        },
        [icon('download', 20), el('span', {}, 'Exportar')]
      ),
    ]);
    mobileBarHost.appendChild(bar);
  }

  function renderMobileTextPill() {
    mobileTextPillHost.innerHTML = '';
    if (device !== 'mobile') return;
    // Contextual Rich Text thumb bar already replaces standalone floating pill
  }

  function renderKnifeConfirmBar() {
    knifeConfirmHost.innerHTML = '';
    const overlay = buildKnifeConfirmOverlay({
      activeTool,
      knifeConfig,
      knifeStatus,
      isMobile: device === 'mobile',
      onConfirmKnife: nodeCallbacks.onConfirmKnife,
      onUndoKnifePoint: nodeCallbacks.onUndoKnifePoint,
      onCancelKnife: nodeCallbacks.onCancelKnife,
    });
    if (overlay) knifeConfirmHost.appendChild(overlay);
  }

  function renderNodeContextBar() {
    nodeCtxHost.innerHTML = '';
    renderKnifeConfirmBar();
    const bar =
      activeTool === 'eyedropper'
        ? buildEyedropperContextBar({
            activeTool,
            eyedropperConfig,
            lastSample: lastCapturedSample,
            hasSelection: selectedIds.length > 0 || Boolean(textEdit) || eyedropperConfig.applyTarget === 'artboardBg',
            hexIncludeHash: prefs.hexIncludeHash !== false,
            isMobile: device === 'mobile',
            onUpdateEyedropperConfig: updateEyedropperConfig,
            onApplySampleProp: (prop) => {
              const tKind = prop.propKind === 'stroke' ? 'stroke' : prop.propKind === 'richTextBg' ? 'richTextBg' : 'fill';
              if (selectedIds.length === 0 && !textEdit) {
                notify(`Cor ${prop.label} salva no histórico. Selecione um objeto para aplicar.`, 'info');
              } else {
                applyColorToTarget(prop.rgba, { target: { kind: tKind, stopIndex: 0 }, commit: true, label: `Aplicar ${prop.label}`, fromEyedropper: true });
              }
              propertiesPanel.pushColorHistory(prop.rgba);
              mobileColorPicker.pushHistoryColor(prop.rgba);
            },
            onCopyHex: async (hexText) => {
              try {
                await navigator.clipboard?.writeText(hexText);
                notify(`Código ${hexText} copiado!`, 'success');
              } catch {
                notify(`HEX capturado: ${hexText}`, 'info');
              }
            },
            onSwapFillStroke: swapFillStroke,
            onOpenColorPicker: () => {
              if (device === 'mobile') {
                mobileSheet = 'cores';
                renderMobileSheet();
                renderTopbar();
                renderPropertiesFloating();
              } else {
                propertiesFloatingOpen = true;
                syncLayoutShell();
                syncCanvasAndPanels();
                propertiesPanel.setCategory('cor');
              }
            },
            onExitEyedropper: () => {
              activeTool = 'select';
              renderToolRail();
              renderMobileBar();
              syncCanvasAndPanels();
            },
          })
        : activeTool === 'pen' || activeTool === 'segmentPen'
        ? buildPenContextBar({
            doc: getActiveDoc(),
            activeTool,
            penAnchorsCount: svgCanvas.getPenAnchorsCount(),
            isMobile: device === 'mobile',
            onUpdatePenConfig: (patch) => {
              const next = cloneDeep(getActiveDoc());
              next.penConfig = { ...resolvePenConfig(next, activeTool), ...patch };
              commitDoc(next, 'Configurar Caneta');
            },
            onUndoPenPoint: () => svgCanvas.undoLastPenPoint(),
            onFinalizePen: (closed) => svgCanvas.finalizePenPath(closed),
            onCancelPen: () => svgCanvas.cancelPenPath(),
            onOpenSheet: openMobileSheet,
          })
        : activeTool === 'pencil'
        ? buildPencilBrushContextBar({
            doc: getActiveDoc(),
            activeTool,
            isMobile: device === 'mobile',
            onSetBrushMode: (modeId) => {
              const next = cloneDeep(getActiveDoc());
              next.pencilBrushMode = modeId;
              commitDoc(next, `Pincel: ${modeId}`);
            },
            onUpdateBrushConfig: (patch) => {
              const next = cloneDeep(getActiveDoc());
              next.brushConfig = { ...resolveBrushConfig(next), ...patch };
              commitDoc(next, 'Ajustar pincel');
            },
            onUpdateFreeConfig: (patch) => {
              const next = cloneDeep(getActiveDoc());
              Object.assign(next, patch);
              commitDoc(next, 'Ajustar lápis');
            },
            onSetSymmetryMode: (symMode) => {
              const next = cloneDeep(getActiveDoc());
              next.symmetryMode = symMode;
              commitDoc(next, 'Modo de simetria');
            },
            onOpenSheet: openMobileSheet,
          })
        : activeTool === 'knife'
        ? buildKnifeContextBar({
            activeTool,
            knifeConfig,
            knifeStatus,
            isMobile: device === 'mobile',
            onUpdateKnifeConfig: nodeCallbacks.onUpdateKnifeConfig,
            onConfirmKnife: nodeCallbacks.onConfirmKnife,
            onCancelKnife: nodeCallbacks.onCancelKnife,
            onOpenSheet: openMobileSheet,
          })
        : activeTool === 'lasso'
        ? buildLassoContextBar({
            doc: getActiveDoc(),
            activeTool,
            lassoConfig,
            selectedIds,
            selectedVertexIds,
            selectedSegmentKeys,
            isMobile: device === 'mobile',
            onUpdateLassoConfig: (patch) => {
              lassoConfig = { ...lassoConfig, ...patch };
              syncCanvasAndTopbar();
              renderNodeContextBar();
            },
            onLassoAction: handleLassoAction,
          })
        : activeTool === 'light2d'
        ? buildLightingContextBar({
            doc: getActiveDoc(),
            activeTool,
            selectedIds,
            lightToolConfig,
            isMobile: device === 'mobile',
            onSelectLightId: (lid) => {
              if (!lid) return;
              selectedIds = [lid];
              syncAllViews();
            },
            onUpdateLightToolConfig: (patch) => {
              const prevShadow = lightToolConfig.shadow || {};
              const prevRefl = lightToolConfig.reflection || {};
              lightToolConfig = {
                ...lightToolConfig,
                ...patch,
                ...(patch.shadow ? { shadow: { ...prevShadow, ...patch.shadow } } : {}),
                ...(patch.reflection ? { reflection: { ...prevRefl, ...patch.reflection } } : {}),
              };
              syncCanvasAndTopbar();
              renderNodeContextBar();
            },
            onPreviewSelectedLights: (patch) => {
              const doc = getActiveDoc();
              const liveObjects = {};
              let any = false;
              selectedIds.forEach((id) => {
                const o = doc.objects[id];
                if (!o || o.kind !== 'light') return;
                const cloned = cloneDeep(o);
                const cur = normalizeLightConfig(cloned);
                cloned.light = normalizeLightConfig({
                  ...cur,
                  ...patch,
                  shadow: { ...cur.shadow, ...(patch.shadow || {}) },
                  reflection: { ...cur.reflection, ...(patch.reflection || {}) },
                });
                if (patch.opacity !== undefined) cloned.opacity = cloned.light.opacity;
                liveObjects[id] = cloned;
                any = true;
              });
              if (any) svgCanvas.setLiveSelectionOverrides({ liveObjects });
            },
            onUpdateSelectedLights: (patch) => {
              svgCanvas.clearLiveSelectionOverrides(false);
              const next = cloneDeep(getActiveDoc());
              let changed = false;
              selectedIds.forEach((id) => {
                const o = next.objects[id];
                if (!o || o.kind !== 'light') return;
                const cur = normalizeLightConfig(o);
                o.light = normalizeLightConfig({
                  ...cur,
                  ...patch,
                  shadow: { ...cur.shadow, ...(patch.shadow || {}) },
                  reflection: { ...cur.reflection, ...(patch.reflection || {}) },
                });
                if (patch.opacity !== undefined) o.opacity = o.light.opacity;
                changed = true;
              });
              if (changed) commitDoc(next, 'Configurar Iluminação 2D');
            },
            onDuplicateSelectedLights: () => {
              let working = getActiveDoc();
              const dupIds = [];
              selectedIds.forEach((id) => {
                if (working.objects[id]?.kind !== 'light') return;
                const res = duplicateObjectTree(working, id, 28);
                working = res.nextDoc;
                dupIds.push(res.rootId);
              });
              if (dupIds.length > 0) {
                commitDoc(working, 'Duplicar luz 2D');
                selectedIds = dupIds;
                syncAllViews();
              }
            },
            onConvertSelectedToEmitters: () => {
              convertObjectsToEmittersAndSelect(selectedIds, { selectLight: true, focusLightTool: true });
            },
            onDeleteSelectedLights: () => {
              const lightIds = selectedIds.filter((id) => getActiveDoc().objects[id]?.kind === 'light');
              if (lightIds.length === 0) return;
              const next = deleteObjectsByIds(getActiveDoc(), lightIds);
              selectedIds = selectedIds.filter((id) => !lightIds.includes(id));
              commitDoc(next, 'Excluir luz 2D');
            },
            onOpenSheet: openMobileSheet,
          })
        : activeTool === 'glassHeat'
        ? buildGlassHeatContextBar({
            doc: getActiveDoc(),
            activeTool,
            selectedIds,
            glassHeatConfig,
            isMobile: device === 'mobile',
            onUpdateGlassHeatConfig: (patch, refreshBar = true) => {
              glassHeatConfig = { ...glassHeatConfig, ...patch };
              syncCanvasAndTopbar();
              if (refreshBar) renderNodeContextBar();
            },
            onApplyHeatToSelection: (tempC) => {
              const next = cloneDeep(getActiveDoc());
              let changed = false;
              selectedIds.forEach((id) => {
                const o = next.objects[id];
                if (!o || !canObjectUseLiquidGlass(o)) return;
                if (!o.liquidGlass?.enabled) {
                  o.liquidGlass = createLiquidGlassFromPreset('crystal', {
                    keepObjectFill: true,
                    temperature: tempC,
                  });
                } else {
                  o.liquidGlass = normalizeLiquidGlassConfig({
                    ...o.liquidGlass,
                    enabled: true,
                    temperature: tempC,
                  });
                }
                changed = true;
              });
              if (changed) {
                commitDoc(next, `Aquecer vidro (${Math.round(tempC)} °C)`);
              } else {
                notify('Selecione um objeto compatível com Liquid Glass primeiro.', 'info');
              }
            },
            onResetGlassThermalSelection: () => {
              const next = cloneDeep(getActiveDoc());
              let changed = false;
              selectedIds.forEach((id) => {
                const o = next.objects[id];
                if (!o || !hasActiveLiquidGlass(o)) return;
                o.liquidGlass = normalizeLiquidGlassConfig({
                  ...o.liquidGlass,
                  temperature: 20,
                  heatZones: [],
                });
                changed = true;
              });
              if (changed) {
                commitDoc(next, 'Resfriar vidro para 20 °C');
              }
            },
            onOpenSheet: openMobileSheet,
          })
        : activeTool === 'waterDrop'
        ? buildWaterDropContextBar({
            doc: getActiveDoc(),
            activeTool,
            selectedIds,
            isMobile: device === 'mobile',
            showHandles: prefs.waterDropShowHandles !== false,
            hasCopiedWaterDrop: Boolean(waterDropClipboard),
            onApplyWaterDropPreset: (cfg) => applyWaterDropToIds(selectedIds, cfg, 'Water Drop: Material'),
            onToggleCompare: toggleWaterDropCompare,
            onToggleHandles: toggleWaterDropHandles,
            onCopyWaterDrop: copyWaterDropFromSelection,
            onPasteWaterDrop: pasteWaterDropToSelection,
            onRemoveWaterDrop: () => removeWaterDropForIds(selectedIds),
            onOpenPanel: () => {
              if (device === 'mobile') openMobileSheet('propriedades');
              else {
                propertiesPanel.setCategory('aparencia');
                syncCanvasAndPanels();
              }
            },
          })
        : activeTool === 'shapeBuilder'
        ? buildShapeBuilderContextBar({
            activeTool,
            config: shapeBuilderConfig,
            regionCount: shapeBuilderAnalysis?.ok ? (shapeBuilderAnalysis.regions?.length || 0) : 0,
            gapCount: shapeBuilderAnalysis?.gapCount || 0,
            selectedCount: selectedIds.length,
            isMobile: device === 'mobile',
            onUpdateConfig: (patch) => {
              const prevGap = `${shapeBuilderConfig.gapDetection ? 1 : 0}:${shapeBuilderConfig.gapTolerance}:${shapeBuilderConfig.minArea}`;
              if (patch && Object.keys(patch).length > 0) {
                shapeBuilderConfig = { ...shapeBuilderConfig, ...patch };
              }
              const nextGap = `${shapeBuilderConfig.gapDetection ? 1 : 0}:${shapeBuilderConfig.gapTolerance}:${shapeBuilderConfig.minArea}`;
              if (prevGap !== nextGap) {
                refreshShapeBuilderAnalysis(true);
              }
              syncCanvasAndPanels();
              renderNodeContextBar();
            },
            onRefreshRegions: () => {
              refreshShapeBuilderAnalysis(true);
              syncCanvasAndPanels();
              renderNodeContextBar();
              if (shapeBuilderAnalysis?.ok && shapeBuilderAnalysis.regions?.length > 0) {
                notify(`${shapeBuilderAnalysis.regions.length} região(ões) detectada(s).`, 'info');
              } else {
                notify(shapeBuilderAnalysis?.message || 'Nenhuma interseção encontrada.', 'warning');
              }
            },
            onExit: () => {
              shapeBuilderAnalysis = null;
              shapeBuilderKey = '';
              shapeBuilderDocRef = null;
              activeTool = 'select';
              syncAllViews();
            },
          })
        : activeTool === 'dimension'
        ? buildDimensionContextBar({
            activeTool,
            config: dimensionConfig,
            stepHint: dimensionStepHint,
            hasPending: dimensionHasPending,
            isMobile: device === 'mobile',
            onUpdateConfig: (patch) => {
              if (patch && Object.keys(patch).length > 0) {
                const prevMode = dimensionConfig.dimensionType;
                dimensionConfig = {
                  ...dimensionConfig,
                  ...patch,
                  measurement: patch.measurement ? { ...dimensionConfig.measurement, ...patch.measurement } : dimensionConfig.measurement,
                  style: patch.style ? { ...dimensionConfig.style, ...patch.style } : dimensionConfig.style,
                };
                if (patch.dimensionType && patch.dimensionType !== prevMode) {
                  svgCanvas.cancelDimensionPending?.();
                  const m = patch.dimensionType;
                  dimensionStepHint = m === 'radius'
                    ? 'Toque em um círculo/arco'
                    : m === 'diameter'
                    ? 'Toque em um círculo/elipse'
                    : m === 'pathLength'
                    ? 'Toque em um caminho ou forma'
                    : m === 'angular'
                    ? 'Toque no vértice ou 1º segmento'
                    : 'Toque no 1º ponto';
                }
              }
              syncCanvasAndPanels();
              renderNodeContextBar();
            },
            onCancelStep: () => {
              svgCanvas.cancelDimensionPending?.();
              renderNodeContextBar();
            },
            onExit: () => {
              svgCanvas.cancelDimensionPending?.();
              activeTool = 'select';
              syncAllViews();
            },
          })
        : activeTool === 'objectsOnPath'
        ? (() => {
            const curDoc = getActiveDoc();
            refreshOopPreview(false);
            const { sourceIds, pathId } = resolveOopSourcesAndPath(curDoc);
            const activeArtId = curDoc?.activeArtboardId || curDoc?.artboards?.[0]?.id || null;
            const selSet = new Set(selectedIds);
            const labelOf = (obj) => {
              if (!obj) return 'Objeto';
              if (obj.name && String(obj.name).trim()) return String(obj.name).trim();
              if (obj.kind === 'shape') return obj.shapeKind ? `Forma (${obj.shapeKind})` : 'Forma';
              if (obj.kind === 'path') return 'Caminho';
              return obj.kind || 'Objeto';
            };
            const colorOf = (obj) => {
              if (obj?.fill?.type === 'solid' && obj.fill.color) return obj.fill.color;
              if (obj?.stroke?.color && (obj.stroke.width || 0) > 0) return obj.stroke.color;
              return '#38bdf8';
            };
            const pathCandidates = [];
            if (curDoc?.objects) {
              const seen = new Set();
              const pushCand = (obj, inSel) => {
                if (!obj || seen.has(obj.id)) return;
                if (obj.id === oopEditingGroupId) return;
                if (obj.oopInstanceMeta?.groupId === oopEditingGroupId && oopEditingGroupId) return;
                if (!canUseAsTargetPath(obj)) return;
                seen.add(obj.id);
                pathCandidates.push({
                  id: obj.id,
                  name: labelOf(obj),
                  kind: obj.kind,
                  shapeKind: obj.shapeKind || '',
                  inSelection: inSel,
                  colorHint: colorOf(obj),
                });
              };
              selectedIds.forEach((id) => pushCand(curDoc.objects[id], true));
              if (pathId && curDoc.objects[pathId]) pushCand(curDoc.objects[pathId], selSet.has(pathId));
              Object.values(curDoc.objects).forEach((o) => {
                if (activeArtId && o.artboardId && o.artboardId !== activeArtId) return;
                pushCand(o, selSet.has(o.id));
              });
            }
            const sourceObjects = sourceIds
              .map((id) => curDoc?.objects?.[id])
              .filter(Boolean)
              .map((o) => ({ id: o.id, name: labelOf(o) }));

            const selectHostPath = (newId) => {
              const d = getActiveDoc();
              const obj = d?.objects?.[newId];
              if (!obj || !canUseAsTargetPath(obj)) return;
              oopPathId = newId;
              refreshOopPreview(true);
              syncCanvasAndPanels();
              renderNodeContextBar();
              notify(`Objeto guia definido: ${labelOf(obj)}.`, 'info');
            };

            return buildObjectsOnPathContextBar({
              activeTool,
              config: oopConfig,
              preview: oopPreview,
              selectedCount: selectedIds.length,
              pathId,
              sourceIds,
              pathCandidates,
              sourceObjects,
              editingGroupId: oopEditingGroupId,
              isMobile: device === 'mobile',
              onUpdateConfig: (patch) => {
                oopConfig = mergeOopConfig(oopConfig, patch);
                refreshOopPreview(true);
                syncCanvasAndPanels();
                renderNodeContextBar();
              },
              onSelectPath: selectHostPath,
              onSetPathMode: () => {
                const cyclePool = pathCandidates.filter((c) => c.inSelection).length >= 2
                  ? pathCandidates.filter((c) => c.inSelection)
                  : pathCandidates;
                if (cyclePool.length === 0) {
                  notify('Selecione um caminho ou forma vetorial para usar como guia.', 'warning');
                  return;
                }
                const curIdx = cyclePool.findIndex((c) => c.id === pathId);
                const nextCand = cyclePool[(curIdx + 1) % cyclePool.length];
                if (nextCand) selectHostPath(nextCand.id);
              },
              onApply: () => {
                const d = getActiveDoc();
                if (!d) return;
                if (oopEditingGroupId && d.objects?.[oopEditingGroupId]?.objectsOnPathMeta?.live) {
                  const nextDoc = updateObjectsOnPathInDoc(d, oopEditingGroupId, oopConfig, { pathId });
                  commitDoc(nextDoc, 'Atualizar Objetos no Caminho');
                  selectedIds = [oopEditingGroupId];
                  oopPreview = null;
                  oopEditingGroupId = null;
                  oopPathId = null;
                  activeTool = 'select';
                  syncAllViews();
                  notify('Distribuição atualizada.', 'success');
                  return;
                }
                const res = createObjectsOnPathInDoc(d, sourceIds, pathId, oopConfig);
                if (!res.ok) {
                  notify(res.reason || 'Não foi possível criar a distribuição.', 'warning');
                  return;
                }
                commitDoc(res.nextDoc, `Objetos no Caminho (${res.count}×)`);
                selectedIds = [res.groupId];
                oopPreview = null;
                oopPathId = null;
                activeTool = 'select';
                syncAllViews();
                notify(`Distribuição criada com ${res.count} instâncias associativas.`, 'success');
              },
              onCancel: () => {
                oopPreview = null;
                oopKey = '';
                oopDocRef = null;
                oopEditingGroupId = null;
                oopPathId = null;
                activeTool = 'select';
                syncAllViews();
              },
              onRefresh: () => renderNodeContextBar(),
            });
          })()
        : activeTool === 'blend'
        ? buildBlendContextBar({
            activeTool,
            config: blendConfig,
            previewCount: blendPreview?.ok ? (blendPreview.items?.length || 0) : 0,
            selectedCount: selectedIds.length,
            sourceObjects: (() => {
              const curDoc = getActiveDoc();
              if (!curDoc) return [];
              let list = selectedIds
                .map((id) => curDoc.objects?.[id])
                .filter((o) => o && (o.kind === 'shape' || o.kind === 'path') && o.visible !== false);
              if (blendConfig.reverseOrder && list.length >= 2) list = [...list].reverse();
              return list.map((o) => ({
                id: o.id,
                name: o.name || '',
                x: o.transform?.x ?? 0,
                y: o.transform?.y ?? 0,
                width: o.transform?.width ?? 0,
                height: o.transform?.height ?? 0,
              }));
            })(),
            isMobile: device === 'mobile',
            onUpdateConfig: (patch) => {
              blendConfig = { ...blendConfig, ...patch };
              refreshBlendPreview(true);
              syncCanvasAndPanels();
              renderNodeContextBar();
            },
            onResetConfig: () => {
              blendConfig = { ...BLEND_DEFAULT_CONFIG };
              refreshBlendPreview(true);
              syncCanvasAndPanels();
              renderNodeContextBar();
              notify('Opções de transição redefinidas.', 'info');
            },
            onMoveSource: (objId, nextX, nextY, { commit = true } = {}) => {
              const curDoc = getActiveDoc();
              if (!curDoc?.objects?.[objId]) return;
              const nextDoc = cloneDeep(curDoc);
              const target = nextDoc.objects[objId];
              target.transform = {
                ...target.transform,
                x: nextX,
                y: nextY,
              };
              if (commit) {
                commitDoc(nextDoc, 'Reposicionar objeto da mescla');
              } else {
                liveDoc(nextDoc);
                refreshBlendPreview(true);
                svgCanvas.update({ blendConfig, blendPreview });
              }
            },
            onAlignSources: (axis) => {
              const curDoc = getActiveDoc();
              if (!curDoc) return;
              const ids = selectedIds.filter((id) => curDoc.objects?.[id]);
              if (ids.length < 2) return;
              const nextDoc = cloneDeep(curDoc);
              const centers = ids.map((id) => {
                const t = nextDoc.objects[id].transform || {};
                return (axis === 'x' ? (t.x || 0) + (t.width || 0) * 0.5 : (t.y || 0) + (t.height || 0) * 0.5);
              });
              const avg = centers.reduce((a, b) => a + b, 0) / centers.length;
              ids.forEach((id) => {
                const obj = nextDoc.objects[id];
                const t = obj.transform || {};
                if (axis === 'x') {
                  obj.transform = { ...t, x: avg - (t.width || 0) * 0.5 };
                } else {
                  obj.transform = { ...t, y: avg - (t.height || 0) * 0.5 };
                }
              });
              commitDoc(nextDoc, axis === 'x' ? 'Alinhar A e B em X' : 'Alinhar A e B em Y');
            },
            onSwapSourcePositions: () => {
              const curDoc = getActiveDoc();
              if (!curDoc) return;
              const objs = selectedIds
                .map((id) => curDoc.objects?.[id])
                .filter((o) => o && (o.kind === 'shape' || o.kind === 'path') && o.visible !== false);
              if (objs.length < 2) return;
              const first = objs[0];
              const last = objs[objs.length - 1];
              const nextDoc = cloneDeep(curDoc);
              const a = nextDoc.objects[first.id];
              const b = nextDoc.objects[last.id];
              const aCx = (a.transform.x || 0) + (a.transform.width || 0) * 0.5;
              const aCy = (a.transform.y || 0) + (a.transform.height || 0) * 0.5;
              const bCx = (b.transform.x || 0) + (b.transform.width || 0) * 0.5;
              const bCy = (b.transform.y || 0) + (b.transform.height || 0) * 0.5;
              a.transform = { ...a.transform, x: bCx - (a.transform.width || 0) * 0.5, y: bCy - (a.transform.height || 0) * 0.5 };
              b.transform = { ...b.transform, x: aCx - (b.transform.width || 0) * 0.5, y: aCy - (b.transform.height || 0) * 0.5 };
              commitDoc(nextDoc, 'Trocar posições de A e B');
            },
            onApply: applyBlendAction,
            onCancel: () => {
              blendPreview = null;
              blendKey = '';
              blendDocRef = null;
              activeTool = 'select';
              syncAllViews();
            },
          })
        : activeTool === 'envelopeDistort'
        ? buildEnvelopeDistortContextBar({
            activeTool,
            config: envelopeConfig,
            objectCount: envelopePreview?.ok ? (envelopePreview.items?.length || 0) : 0,
            selectedCount: selectedIds.length,
            isMobile: device === 'mobile',
            onUpdateConfig: (patch) => {
              envelopeConfig = { ...envelopeConfig, ...patch };
              refreshEnvelopePreview(true);
              syncCanvasAndPanels();
              renderNodeContextBar();
            },
            onResetHandles: () => {
              envelopeConfig = { ...envelopeConfig, meshPoints: null, cornerPoints: null };
              refreshEnvelopePreview(true);
              syncCanvasAndPanels();
              renderNodeContextBar();
              notify('Pontos do envelope restaurados.', 'info');
            },
            onResetConfig: () => {
              envelopeConfig = { ...ENVELOPE_DEFAULT_CONFIG };
              refreshEnvelopePreview(true);
              syncCanvasAndPanels();
              renderNodeContextBar();
              notify('Opções do Envelope Distort redefinidas.', 'info');
            },
            onApply: applyEnvelopeDistortAction,
            onCancel: () => {
              envelopePreview = null;
              envelopeKey = '';
              envelopeSelKey = '';
              envelopeDocRef = null;
              envelopeConfig = { ...envelopeConfig, meshPoints: null, cornerPoints: null };
              activeTool = 'select';
              syncAllViews();
            },
          })
        : activeTool === 'pathEraser'
        ? buildPathEraserContextBar({
            activeTool,
            config: pathEraserConfig,
            isMobile: device === 'mobile',
            onUpdateConfig: (patch) => {
              pathEraserConfig = { ...pathEraserConfig, ...patch };
              renderNodeContextBar();
              if (eraserLastCursorPt) {
                svgCanvas.setPathEraserOverlay({
                  cursorPt: eraserLastCursorPt,
                  points: toolGesture?.kind === 'pathEraser' ? toolGesture.points : [],
                  radius: pathEraserConfig.radius,
                  hardness: pathEraserConfig.hardness,
                  mode: pathEraserConfig.mode,
                  affectedIds: toolGesture?.kind === 'pathEraser'
                    ? findEraserAffectedIds(getActiveDoc(), selectedIds, toolGesture.points, pathEraserConfig)
                    : [],
                  isDragging: toolGesture?.kind === 'pathEraser',
                });
              }
            },
            onExit: () => {
              eraserLastCursorPt = null;
              svgCanvas.setPathEraserOverlay(null);
              activeTool = 'select';
              syncAllViews();
            },
          })
        : activeTool === 'livePaint'
        ? buildLivePaintContextBar({
            activeTool,
            config: livePaintConfig,
            cellCount: livePaintCells.length,
            selectedCount: selectedIds.length,
            isMobile: device === 'mobile',
            onUpdateConfig: (patch) => {
              livePaintConfig = { ...livePaintConfig, ...patch };
              renderNodeContextBar();
            },
            onRefreshCells: () => {
              const res = computeLivePaintCells(getActiveDoc(), selectedIds, livePaintConfig);
              livePaintCells = res.ok ? res.cells : [];
              svgCanvas.setLivePaintPreviewCells(livePaintCells);
              notify(res.message, res.ok ? 'success' : 'info');
              renderNodeContextBar();
            },
            onExit: () => {
              svgCanvas.setLivePaintPreviewCells([]);
              activeTool = 'select';
              syncAllViews();
            },
          })
        : activeTool === 'widthTool'
        ? (() => {
            const wtDoc = getActiveDoc();
            const wtTargetId = getWidthToolTargetId(wtDoc);
            const wtObj = wtTargetId ? wtDoc?.objects?.[wtTargetId] : null;
            const wtHasProfile = Boolean(wtObj && hasActiveWidthProfile(wtObj));
            const wtPoints = wtObj ? ensureWidthProfilePoints(wtObj) : [];
            if (wtPoints.length === 0) {
              widthToolSelectedPointIdx = -1;
            } else if (widthToolSelectedPointIdx >= wtPoints.length) {
              widthToolSelectedPointIdx = wtPoints.length - 1;
            }
            return buildWidthToolContextBar({
              activeTool,
              config: widthToolConfig,
              hasSelection: Boolean(wtObj),
              hasProfile: wtHasProfile,
              points: wtPoints,
              selectedPointIndex: widthToolSelectedPointIdx,
              isMobile: device === 'mobile',
              onUpdateConfig: (patch) => {
                widthToolConfig = { ...widthToolConfig, ...patch };
                syncWidthToolOverlay();
                renderNodeContextBar();
              },
              onApplyPreset: (presetId) => {
                const next = cloneDeep(getActiveDoc());
                const targets = selectedIds.filter((id) => {
                  const o = next.objects[id];
                  return o && (o.kind === 'path' || o.kind === 'shape');
                });
                targets.forEach((id) => {
                  const o = next.objects[id];
                  if (!o.stroke || o.stroke.width <= 0) o.stroke = { ...(o.stroke || {}), width: 8, color: '#E2E8F0', opacity: 1 };
                  const prof = applyWidthProfilePreset(o, presetId);
                  if (prof) o.widthProfile = prof;
                  else delete o.widthProfile;
                });
                widthToolSelectedPointIdx = presetId === 'uniform' ? -1 : 0;
                commitDoc(next, 'Aplicar perfil de largura');
              },
              onSelectPoint: (idx) => {
                widthToolSelectedPointIdx = idx;
                syncWidthToolOverlay();
                renderNodeContextBar();
              },
              onUpdatePoint: (idx, patch, commit = true) => {
                const curDoc = getActiveDoc();
                const tid = getWidthToolTargetId(curDoc);
                if (!tid) return;
                const next = cloneDeep(curDoc);
                const o = next.objects[tid];
                if (!o.stroke || o.stroke.width <= 0) o.stroke = { ...(o.stroke || {}), width: 4, color: '#E2E8F0', opacity: 1 };
                const res = updateWidthProfilePointAtIndex(o, idx, patch);
                o.widthProfile = res.profile;
                widthToolSelectedPointIdx = res.index;
                if (commit) {
                  commitDoc(next, 'Editar ponto de largura');
                } else {
                  liveDoc(next);
                  syncWidthToolOverlay();
                }
              },
              onDuplicatePoint: (idx) => {
                const curDoc = getActiveDoc();
                const tid = getWidthToolTargetId(curDoc);
                if (!tid) return;
                const next = cloneDeep(curDoc);
                const o = next.objects[tid];
                const res = duplicateWidthProfilePoint(o, idx);
                o.widthProfile = res.profile;
                widthToolSelectedPointIdx = res.index;
                commitDoc(next, 'Duplicar ponto de largura');
              },
              onRemovePoint: (idx) => {
                const curDoc = getActiveDoc();
                const tid = getWidthToolTargetId(curDoc);
                if (!tid) return;
                const next = cloneDeep(curDoc);
                const o = next.objects[tid];
                const res = removeWidthProfilePoint(o, idx);
                if (res) {
                  o.widthProfile = res;
                  widthToolSelectedPointIdx = Math.min(idx, res.length - 1);
                } else {
                  delete o.widthProfile;
                  widthToolSelectedPointIdx = -1;
                }
                commitDoc(next, 'Remover ponto de largura');
              },
              onFlipProfile: () => {
                const curDoc = getActiveDoc();
                const tid = getWidthToolTargetId(curDoc);
                if (!tid) return;
                const next = cloneDeep(curDoc);
                const o = next.objects[tid];
                if (!o?.widthProfile) return;
                o.widthProfile = flipWidthProfile(o.widthProfile);
                commitDoc(next, 'Espelhar perfil de largura');
              },
              onReverseProfile: () => {
                const curDoc = getActiveDoc();
                const tid = getWidthToolTargetId(curDoc);
                if (!tid) return;
                const next = cloneDeep(curDoc);
                const o = next.objects[tid];
                if (!o?.widthProfile) return;
                o.widthProfile = reverseWidthProfile(o.widthProfile);
                widthToolSelectedPointIdx = widthToolSelectedPointIdx >= 0
                  ? Math.max(0, o.widthProfile.length - 1 - widthToolSelectedPointIdx)
                  : -1;
                commitDoc(next, 'Inverter perfil de largura');
              },
              onResetProfile: () => {
                const next = cloneDeep(getActiveDoc());
                selectedIds.forEach((id) => {
                  if (next.objects[id]) delete next.objects[id].widthProfile;
                });
                widthToolSelectedPointIdx = -1;
                commitDoc(next, 'Remover perfil de largura');
              },
              onOutlineStroke: () => {
                const res = applyStrokeToPathInDoc(getActiveDoc(), selectedIds);
                if (res?.ok && res.nextDoc) {
                  selectedIds = res.selectedIds || selectedIds;
                  widthToolSelectedPointIdx = -1;
                  commitDoc(res.nextDoc, 'Expandir traço variável');
                  notify('Perfil de largura convertido em geometria real.', 'success');
                }
              },
              onExit: () => {
                widthToolHoverPt = null;
                widthToolSelectedPointIdx = -1;
                svgCanvas.setWidthToolOverlay(null);
                activeTool = 'select';
                syncAllViews();
              },
            });
          })()
        : activeTool === 'livePattern'
        ? buildLivePatternContextBar({
            activeTool,
            patternState: livePatternState,
            hasTarget: selectedIds.length > 0,
            isMobile: device === 'mobile',
            onUpdatePattern: (patch) => {
              livePatternState = { ...livePatternState, ...patch };
              if (selectedIds.length > 0) {
                const next = applyLivePatternToSelection(getActiveDoc(), selectedIds, livePatternState);
                commitDoc(next, 'Atualizar pattern ao vivo');
              } else {
                renderNodeContextBar();
              }
            },
            onStampPreset: (shape) => {
              livePatternState = { ...livePatternState, shape };
              if (selectedIds.length > 0) {
                const next = applyLivePatternToSelection(getActiveDoc(), selectedIds, livePatternState);
                commitDoc(next, `Pattern ao vivo: ${shape}`);
              } else {
                renderNodeContextBar();
              }
            },
            onExit: () => { activeTool = 'select'; syncAllViews(); },
          })
        : activeTool === 'compass'
        ? buildCompassContextBar({
            activeTool,
            compassConfig,
            isMobile: device === 'mobile',
            onCompassConfigChange: (nextCfg) => {
              compassConfig = normalizeCompassConfig(nextCfg);
              syncCanvasAndPanels();
              renderNodeContextBar();
            },
            onCommitCompassDraft: () => {
              svgCanvas.commitCompassDraft(compassConfig);
            },
            onSwapCompassLegs: () => {
              compassConfig = swapCompassPivotAndLead(compassConfig);
              syncCanvasAndPanels();
              renderNodeContextBar();
              notify('Pontas invertidas — pivô movido para a ponta do grafite.', 'info');
            },
            onCenterCompass: () => {
              const doc = getActiveDoc();
              const art = doc?.artboards?.find((a) => a.id === doc.activeArtboardId) || doc?.artboards?.[0];
              if (art) {
                compassConfig = normalizeCompassConfig({
                  ...compassConfig,
                  centerX: art.x + art.width * 0.5,
                  centerY: art.y + art.height * 0.5,
                  initialized: true,
                });
                syncCanvasAndPanels();
                renderNodeContextBar();
              }
            },
          })
        : activeTool === 'artboard'
        ? buildArtboardContextBar({
            doc: getActiveDoc(),
            activeTool,
            artboardConfig,
            isMobile: device === 'mobile',
            onSelectArtboard: (aid) => {
              const next = cloneDeep(getActiveDoc());
              next.activeArtboardId = aid;
              const lyrId = getFirstLayerIdForArtboard(next, aid);
              if (lyrId) next.activeLayerId = lyrId;
              commitDoc(next, 'Selecionar prancheta ativa');
              if (neuralScope === 'active' && (neuralRefId || neuralScan)) {
                refreshNeuralResults(true);
              }
            },
            onRenameArtboard: openRenameArtboardDialog,
            onMoveArtboard: (aid, x, y) => {
              commitDoc(
                moveArtboardInDoc(getActiveDoc(), aid, x, y, { moveObjects: artboardConfig.moveObjectsWithArtboard !== false }),
                'Posição prancheta'
              );
            },
            onResizeArtboard: (aid, rect) => {
              commitDoc(
                resizeArtboardRectInDoc(getActiveDoc(), aid, rect, { scaleObjects: Boolean(artboardConfig.scaleObjectsOnResize) }),
                'Redimensionar prancheta'
              );
            },
            onApplyPreset: (aid, preset) => {
              const curDoc = getActiveDoc();
              const art = curDoc.artboards.find((a) => a.id === aid);
              if (!art) return;
              commitDoc(
                resizeArtboardRectInDoc(
                  curDoc,
                  aid,
                  { x: art.x, y: art.y, width: preset.width, height: preset.height },
                  { scaleObjects: Boolean(artboardConfig.scaleObjectsOnResize) }
                ),
                `Dimensão: ${preset.label}`
              );
            },
            onFlipOrientation: (aid) => {
              commitDoc(
                flipArtboardOrientation(getActiveDoc(), aid, { scaleObjects: Boolean(artboardConfig.scaleObjectsOnResize) }),
                'Inverter orientação da prancheta'
              );
            },
            onFitToContent: (aid) => {
              const fitted = fitArtboardToArtwork(getActiveDoc(), aid, { padding: artboardConfig.fitPadding ?? 40 });
              if (!fitted) {
                notify('Nenhum objeto visível nesta prancheta para ajustar.', 'info');
                return;
              }
              commitDoc(fitted, 'Ajustar prancheta ao conteúdo');
              notify('Prancheta ajustada ao conteúdo!', 'success');
            },
            onNewArtboard: () => {
              const res = createArtboardInDoc(getActiveDoc(), { spacing: artboardConfig.arrangeSpacing ?? 100 });
              commitDoc(res.nextDoc, 'Nova prancheta');
              centerArtboardInView(res.artboardId);
            },
            onDuplicateArtboard: (aid) => {
              const res = duplicateArtboardInDoc(getActiveDoc(), aid, {
                withObjects: artboardConfig.duplicateWithObjects !== false,
                spacing: artboardConfig.arrangeSpacing ?? 100,
              });
              commitDoc(res.nextDoc, 'Duplicar prancheta');
              if (res.artboardId) centerArtboardInView(res.artboardId);
            },
            onDeleteArtboard: (aid) => {
              const next = deleteArtboardInDoc(getActiveDoc(), aid);
              if (next) {
                commitDoc(next, 'Excluir prancheta');
                notify('Prancheta excluída.', 'info');
              }
            },
            onArrangeArtboards: (layout) => {
              commitDoc(
                arrangeArtboardsInDoc(getActiveDoc(), {
                  layout,
                  spacing: artboardConfig.arrangeSpacing ?? 100,
                  moveObjects: artboardConfig.moveObjectsWithArtboard !== false,
                }),
                'Organizar pranchetas'
              );
              zoomToAllObjects();
            },
            onZoomArtboard: (aid) => centerArtboardInView(aid),
            onUpdateConfig: updateArtboardConfig,
            onExit: () => {
              activeTool = 'select';
              syncAllViews();
            },
          })
        : activeTool === 'zoom'
        ? buildZoomContextBar({
            activeTool,
            zoom,
            zoomMode,
            canReturnZoom: zoomHistory.canGoBack(),
            hasSelection: selectedIds.length > 0,
            isMobile: device === 'mobile',
            onSetZoomMode: (m) => {
              zoomMode = m;
              syncCanvasAndTopbar();
              renderNodeContextBar();
            },
            onZoomStep: (factor) => stepZoom(factor),
            onZoomSelection: zoomToSelection,
            onZoomAll: zoomToAllObjects,
            onZoomArtboard: () => centerArtboardInView(),
            onZoom100: zoomToActualSize,
            onReturnPreviousZoom: returnToPreviousZoom,
          })
        : buildNodeContextBar({
            doc: getActiveDoc(),
            activeTool,
            nodeMode,
            removalMode,
            selectedIds,
            selectedVertexIds,
            selectedSegmentKeys,
            cornerMultiSelect,
            cornerRadius,
            cornerStyle,
            isMobile: device === 'mobile',
            onSetNodeMode: nodeCallbacks.onSetNodeMode,
            onSetRemovalMode: nodeCallbacks.onSetRemovalMode,
            onToggleCornerMultiSelect: () => {
              cornerMultiSelect = !cornerMultiSelect;
              syncCanvasAndTopbar();
              renderNodeContextBar();
            },
            onCornerRadiusChange: (r) => {
              cornerRadius = r;
            },
            onCommitDoc: commitDoc,
            onSelectIds: nodeCallbacks.onSelectIds,
            onSelectVertices: nodeCallbacks.onSelectVertices,
            onActiveVertexChange: nodeCallbacks.onActiveVertexChange,
            onSelectSegments: nodeCallbacks.onSelectSegments,
            onOpenSheet: openMobileSheet,
            onOpenSnapModal: () => openGuidesSnapModal({ getDoc: getActiveDoc, onCommitDoc: commitDoc }),
            onNotify: notify,
          }) ||
          buildRichTextContextBar({
            doc: getActiveDoc(),
            activeTool,
            selectedIds,
            textEdit,
            copiedRichStyle,
            isMobile: device === 'mobile',
            onApplyStylePatch: applyRichStylePatch,
            onApplyLineHeight: applyRichLineHeight,
            onToggleStyleProp: toggleRichStyleProp,
            onCycleCase: cycleRichCaseTransform,
            onCycleAlign: cycleRichTextAlign,
            onClearFormatting: clearRichFormatting,
            onCopyFormatting: copyRichFormatting,
            onPasteFormatting: pasteRichFormatting,
            onSelectRunStep: selectRunStep,
            onSplitRun: splitActiveRun,
            onEnterInlineEdit: (tid) => enterTextEdit(tid),
            onExitInlineEdit: () => exitTextEdit(true),
            onOpenTextModal: openTextEditorForId,
            onOpenSheet: openMobileSheet,
            onConvertTextVector: (tid) => openTextConversionForId(tid, 'vector'),
            onRasterizeText: (tid) => openTextConversionForId(tid, 'raster'),
          });
    if (activeTool === 'select' && !textEdit) {
      const activeDoc = getActiveDoc();
      const convertible3dIds = selectedIds.filter((oid) => canObjectBeConverted3d(activeDoc.objects[oid]));
      const lgIds = selectedIds.filter((oid) => canObjectUseLiquidGlass(activeDoc.objects[oid]));
      const isLgOn = lgIds.some((oid) => hasActiveLiquidGlass(activeDoc.objects[oid]));
      const checked = normalizeSelectionDialProps(prefs.selectionDialProps);
      const activeProp = resolveActiveSelectionDialProp(checked, prefs.selectionDialActiveProp);
      const selBar = buildSelectionContextBar({
        activeTool,
        checkedProps: checked,
        activeProp,
        canConvert3d: convertible3dIds.length > 0,
        isEditing3d: convertible3dIds.length === 1 && Boolean(activeDoc.objects[convertible3dIds[0]]?.meta3d),
        canLiquidGlass: lgIds.length > 0,
        isLiquidGlassActive: isLgOn,
        canIdentifyColors: selectedIds.length === 1,
        canFindSimilar: selectedIds.length === 1 && ['shape', 'path', 'group'].includes(activeDoc.objects[selectedIds[0]]?.kind),
        canPathfinder: selectedIds.length >= 2 || selectedIds.some((oid) => {
          const o = activeDoc.objects[oid];
          return o?.kind === 'path' && Array.isArray(o.subpaths) && o.subpaths.length > 1;
        }),
        canCreateMask: selectedIds.length >= 2,
        isMaskGroup: selectedIds.length === 1 && Boolean(activeDoc.objects[selectedIds[0]]?.hasClipMask || activeDoc.objects[selectedIds[0]]?.hasOpacityMask),
        selectionCount: selectedIds.length,
        isMobile: device === 'mobile',
        onToggleProp: toggleSelectionDialProp,
        onClearProps: clearSelectionDialProps,
        onOpenConvert3d: () => openConvert3dForIds(convertible3dIds),
        onOpenIdentifyColors: () => openColorIdentifyForSelection(),
        onFindSimilar: () => activateNeuralShapeTool(selectedIds[0]),
        onOpenPathfinder: openPathfinderTool,
        onMaskAction: (altPressed) => {
          const docNow = getActiveDoc();
          const primaryNow = selectedIds.length === 1 ? docNow.objects[selectedIds[0]] : null;
          if (primaryNow?.kind === 'group' && (primaryNow.hasClipMask || primaryNow.hasOpacityMask)) {
            if (altPressed) {
              const res = releaseMaskGroup(docNow, primaryNow.id);
              commitDoc(res.nextDoc, res.label || 'Liberar máscara');
              selectedIds = res.selectedIds || [];
              syncCanvasAndPanels();
              notify('Máscara liberada.', 'info');
            } else if (primaryNow.childIds?.[0]) {
              selectedIds = [primaryNow.childIds[0]];
              syncCanvasAndPanels();
              notify('Editando objeto máscara.', 'info');
            }
          } else if (selectedIds.length >= 2) {
            const res = createMaskGroup(docNow, selectedIds, 'clip', true);
            if (res.groupId) {
              commitDoc(res.nextDoc, res.label);
              selectedIds = [res.groupId];
              syncCanvasAndPanels();
              notify('Máscara de recorte criada com o objeto do topo.', 'success');
            }
          }
        },
        onToggleLiquidGlass: (altPressed) =>
          openOrToggleLiquidGlassForIds(lgIds, {
            disable: altPressed && isLgOn,
            focusInspector: !(altPressed && isLgOn),
          }),
      });
      if (bar) nodeCtxHost.appendChild(bar);
      if (selBar) nodeCtxHost.appendChild(selBar);
    } else if (bar) {
      nodeCtxHost.appendChild(bar);
    }
  }

  function renderMobileSheet() {
    mobileSheetHost.innerHTML = '';
    if (device !== 'mobile' || !mobileSheet) return;

    const titles = {
      camadas: 'Camadas',
      historico: 'Histórico',
      adicionar: 'Adicionar ao Documento',
      propriedades: 'Propriedades',
      cores: 'Cores, Paletas e Conta-Gotas',
      alinhamento: 'Alinhar e Distribuir Vértices',
      snap: 'Snap Magnético',
      formas: 'Identificar Formas (RN)',
    };

    const backdrop = el('div', {
      className: 'mobile-sheet-backdrop',
      onClick: () => {
        mobileSheet = null;
        renderMobileSheet();
        renderMobileBar();
        renderTopbar();
        renderPropertiesFloating();
      },
    });

    const isPropsSheet = mobileSheet === 'propriedades';
    const sheetUnit = getSheetHeightUnit();
    const sheet = el('div', {
      className: isPropsSheet ? 'mobile-sheet is-properties-sheet' : 'mobile-sheet',
      'data-at-top': isPropsSheet ? String(mobilePropsSheetHeightVh >= 96) : undefined,
      style: isPropsSheet ? { height: `${mobilePropsSheetHeightVh}${sheetUnit}` } : undefined,
      onClick: (e) => e.stopPropagation(),
    });

    const closeSheet = () => {
      mobileSheet = null;
      renderMobileSheet();
      renderMobileBar();
      renderTopbar();
      renderPropertiesFloating();
    };

    const sheetExpandBtn = isPropsSheet
      ? el(
          'button',
          {
            className: 'icon-btn',
            title: mobilePropsSheetHeightVh >= 96 ? 'Restaurar altura' : 'Expandir até o topo',
            'aria-label': mobilePropsSheetHeightVh >= 96 ? 'Restaurar altura' : 'Expandir até o topo',
            onClick: (e) => {
              e.stopPropagation();
              mobilePropsSheetHeightVh = mobilePropsSheetHeightVh >= 96 ? 72 : 100;
              saveMobilePropsSheetVh(mobilePropsSheetHeightVh);
              applyMobileSheetHeight(mobilePropsSheetHeightVh);
            },
          },
          icon(mobilePropsSheetHeightVh >= 96 ? 'chevronDown' : 'arrowUpToLine', 15)
        )
      : null;

    const applyMobileSheetHeight = (vh) => {
      const clamped = clampMobilePropsVh(vh);
      const atTop = clamped >= 96;
      sheet.style.height = `${clamped}${sheetUnit}`;
      sheet.setAttribute('data-at-top', String(atTop));
      if (sheetExpandBtn) {
        sheetExpandBtn.title = atTop ? 'Restaurar altura' : 'Expandir até o topo';
        sheetExpandBtn.setAttribute('aria-label', sheetExpandBtn.title);
        sheetExpandBtn.innerHTML = '';
        sheetExpandBtn.appendChild(icon(atTop ? 'chevronDown' : 'arrowUpToLine', 15));
      }
    };

    const sheetHeader = el('div', { className: 'mobile-sheet-header' }, [
      el('div', { className: 'mobile-sheet-handle' }),
      el('span', { style: { fontSize: '12px', fontWeight: '700', textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--text-secondary)' } }, titles[mobileSheet] || ''),
      el('div', { style: { display: 'inline-flex', alignItems: 'center', gap: '2px' } }, [
        ...(sheetExpandBtn ? [sheetExpandBtn] : []),
        el(
          'button',
          {
            className: 'icon-btn',
            onClick: closeSheet,
          },
          icon('close', 16)
        ),
      ]),
    ]);

    if (isPropsSheet) {
      let dragState = null;
      let lastTapTime = 0;
      sheetHeader.addEventListener('pointerdown', (e) => {
        if (e.target.closest('button')) return;
        const rect = sheet.getBoundingClientRect();
        const now = performance.now();
        dragState = {
          pointerId: e.pointerId,
          startY: e.clientY,
          startHeight: rect.height,
          lastY: e.clientY,
          lastTime: now,
          velocityY: 0,
          moved: false,
        };
        try {
          sheetHeader.setPointerCapture(e.pointerId);
        } catch {
          /* ignore */
        }
        sheet.classList.add('is-dragging');
      });
      sheetHeader.addEventListener('pointermove', (e) => {
        if (!dragState || e.pointerId !== dragState.pointerId) return;
        const dy = e.clientY - dragState.startY;
        if (!dragState.moved && Math.abs(dy) < 3) return;
        dragState.moved = true;
        const vpH = getViewportHeightPx();
        const now = performance.now();
        const dt = Math.max(1, now - dragState.lastTime);
        dragState.velocityY = (e.clientY - dragState.lastY) / dt;
        dragState.lastY = e.clientY;
        dragState.lastTime = now;
        const nextHeightPx = Math.max(140, Math.min(vpH, dragState.startHeight - dy));
        const pct = (nextHeightPx / vpH) * 100;
        sheet.style.height = `${Math.round(nextHeightPx)}px`;
        sheet.setAttribute('data-at-top', String(pct >= 96));
      });
      const finishMobileDrag = (e) => {
        if (!dragState || (e && e.pointerId !== dragState.pointerId)) return;
        const st = dragState;
        dragState = null;
        try {
          sheetHeader.releasePointerCapture(st.pointerId);
        } catch {
          /* ignore */
        }
        sheet.classList.remove('is-dragging');
        if (!st.moved) {
          const now = performance.now();
          if (now - lastTapTime < 300) {
            mobilePropsSheetHeightVh = mobilePropsSheetHeightVh >= 96 ? 72 : 100;
            saveMobilePropsSheetVh(mobilePropsSheetHeightVh);
            applyMobileSheetHeight(mobilePropsSheetHeightVh);
            lastTapTime = 0;
          } else {
            lastTapTime = now;
          }
          return;
        }
        const vpH = getViewportHeightPx();
        const currentPx = sheet.getBoundingClientRect().height;
        const pct = (currentPx / vpH) * 100;
        if (st.velocityY > 0.65 || pct < 28) {
          closeSheet();
          return;
        }
        if (st.velocityY < -0.55 || pct >= 82) {
          mobilePropsSheetHeightVh = 100;
        } else {
          mobilePropsSheetHeightVh = clampMobilePropsVh(pct);
        }
        saveMobilePropsSheetVh(mobilePropsSheetHeightVh);
        applyMobileSheetHeight(mobilePropsSheetHeightVh);
      };
      sheetHeader.addEventListener('pointerup', finishMobileDrag);
      sheetHeader.addEventListener('pointercancel', finishMobileDrag);
    }

    sheet.appendChild(sheetHeader);

    const sheetBody = el('div', { className: 'mobile-sheet-body' });
    const doc = getActiveDoc();
    const histState = getHistory(doc).getState();

    if (mobileSheet === 'camadas' || mobileSheet === 'historico') {
      sheetBody.classList.add('is-dock-sheet');
      mobileSheetDock.update({
        activeTab: mobileSheet,
        doc,
        docs,
        selectedIds,
        isolatedGroupId,
        isolatedItem,
        dockPosition: 'bottom',
        showThumbnails: prefs.showLayerThumbnails !== false,
        selectLayerSelectsDescendants: Boolean(prefs.selectLayerSelectsDescendants),
        isMobile: true,
        historyEntries: histState.entries,
        historyIndex: histState.index,
      });
      sheetBody.appendChild(mobileSheetDock.el);
    } else if (mobileSheet === 'cores') {
      const wrap = el('div', { className: 'panel-scroll', style: { padding: '10px' } });
      mobileColorPicker.update({
        doc,
        selectedIds,
        textEdit,
        colorTarget: selectedIds.length === 0 && !textEdit ? { kind: 'artboardBg', stopIndex: 0 } : colorTarget,
        hexIncludeHash: prefs.hexIncludeHash !== false,
        isMobile: true,
        activeTool,
        externalColor: lastCapturedSample?.rgba,
      });
      wrap.appendChild(mobileColorPicker.el);
      sheetBody.appendChild(wrap);
    } else if (mobileSheet === 'propriedades') {
      propertiesPanel.update({
        doc,
        activeTool,
        selectedIds,
        selectedVertexIds,
        activeVertexId,
        selectedSegmentKeys,
        nodeMode,
        removalMode,
        endpointTarget,
        preserveTangent,
        knifeConfig,
        knifeStatus,
        textEdit,
        copiedRichStyle,
        colorTarget,
        hexIncludeHash: prefs.hexIncludeHash !== false,
        waterDropShowHandles: prefs.waterDropShowHandles !== false,
        hasCopiedWaterDrop: Boolean(waterDropClipboard),
        pathfinderConfig,
        isMobile: true,
      });
      sheetBody.appendChild(propertiesPanel.el);
    } else if (mobileSheet === 'alinhamento') {
      const wrap = el('div', { className: 'panel-scroll' });
      const primary = selectedIds.length === 1 ? doc.objects[selectedIds[0]] : null;
      if (primary?.kind === 'path') {
        mobileAlignCtrl.setSubTab('alinhar');
        mobileAlignCtrl.renderInto(wrap, {
          doc,
          primary,
          selectedVertexIds,
          activeVertexId,
          selectedSegmentKeys,
          nodeMode,
          removalMode,
          endpointTarget,
          preserveTangent,
        });
      } else {
        wrap.appendChild(
          el(
            'div',
            { style: { padding: '20px 12px', textAlign: 'center', color: 'var(--text-secondary)', fontSize: '12px' } },
            'Selecione um caminho vetorial para alinhar ou distribuir vértices.'
          )
        );
      }
      sheetBody.appendChild(wrap);
    } else if (mobileSheet === 'snap') {
      const wrap = el('div', { className: 'panel-scroll' });
      renderSnapSettingsPanel(wrap, {
        getDoc: getActiveDoc,
        onCommitDoc: commitDoc,
      });
      sheetBody.appendChild(wrap);
    } else if (mobileSheet === 'formas') {
      ensureNeuralReady();
      sheetBody.appendChild(buildNeuralPanelElement(true));
    } else if (mobileSheet === 'adicionar') {
      const addCards = [
        ['Retângulo', 'rect', () => quickCreateObject('rect')],
        ['Círculo', 'circle', () => quickCreateObject('circle')],
        ['Polígono', 'polygon', () => quickCreateObject('polygon')],
        ['Texto', 'text', () => quickCreateObject('text')],
        ['Caneta Vetorial', 'pen', () => { activeTool = 'pen'; mobileSheet = null; syncAllViews(); }],
        ['Caneta Segmentos', 'segmentPen', () => { activeTool = 'segmentPen'; mobileSheet = null; syncAllViews(); }],
        ['Editar Vértices', 'direct', () => { activeTool = 'direct'; mobileSheet = null; syncAllViews(); }],
        ['Laço de Seleção', 'lasso', () => { activeTool = 'lasso'; mobileSheet = null; syncAllViews(); }],
        ['Lápis Livre', 'pencil', () => { activeTool = 'pencil'; mobileSheet = null; syncAllViews(); }],
        ['Estilete (Corte)', 'knife', () => { activeTool = 'knife'; mobileSheet = null; syncAllViews(); }],
        ['Estilete p/ Objeto', 'objectCutter', () => { mobileSheet = null; activateObjectCutterTool(); }],
        ['Construtor de Formas', 'shapeBuilder', () => { activeTool = 'shapeBuilder'; mobileSheet = null; refreshShapeBuilderAnalysis(true); syncAllViews(); }],
        ['Cota Técnica (Dimension)', 'dimension', () => { activeTool = 'dimension'; mobileSheet = null; dimensionStepHint = 'Toque no 1º ponto'; syncAllViews(); }],
        ['Objetos no Caminho', 'objectsOnPath', () => { mobileSheet = null; activateObjectsOnPathTool(); }],
        ['Simetria / Espelho', 'symmetry', () => { mobileSheet = null; activateSymmetryTool(); }],
        ['Mesclar / Transição', 'blend', () => { activeTool = 'blend'; mobileSheet = null; refreshBlendPreview(true); syncAllViews(); }],
        ['Envelope Distort', 'envelopeDistort', () => { activeTool = 'envelopeDistort'; mobileSheet = null; refreshEnvelopePreview(true); syncAllViews(); }],
        ['Iluminação 2D', 'light2d', () => { activeTool = 'light2d'; mobileSheet = null; syncAllViews(); }],
        ['Aquecer Vidro', 'glassHeat', () => { activeTool = 'glassHeat'; mobileSheet = null; syncAllViews(); }],
        ['Converter 2D → 3D', 'convert3d', () => { mobileSheet = null; renderMobileSheet(); activateConvert3dTool(); }],
        ['Imagem', 'image', () => { imgInput.click(); mobileSheet = null; renderMobileSheet(); }],
        ['Importar SVG', 'upload', () => { svgInput.click(); mobileSheet = null; renderMobileSheet(); }],
        ['Vídeo', 'film', () => { vidInput.click(); mobileSheet = null; renderMobileSheet(); }],
        ['Patterns / Gerador', 'pattern', () => {
          mobileSheet = null;
          renderMobileSheet();
          openPatternLibrary('library');
        }],
        ['Criar Pattern', 'wand', () => {
          mobileSheet = null;
          renderMobileSheet();
          openPatternEditorForSelection({ applyToSelection: false });
        }],
        ['Novo / Modelo', 'filePlus', () => {
          mobileSheet = null;
          renderMobileSheet();
          openDocumentsModal({ currentDoc: doc, onOpenDoc: openDocumentInTab, onNotify: notify });
        }],
      ];
      sheetBody.appendChild(
        el(
          'div',
          { className: 'mobile-add-grid' },
          addCards.map(([label, ic, fn]) =>
            el('button', { className: 'mobile-add-card', onClick: fn }, [icon(ic, 18), label])
          )
        )
      );
    }

    sheet.appendChild(sheetBody);
    backdrop.appendChild(sheet);
    mobileSheetHost.appendChild(backdrop);
    bindPanelScrollMemory(sheetBody, `mobileSheet:body:${mobileSheet}`);
    if (mobileSheet === 'propriedades') {
      propertiesPanel.restoreScroll?.();
    } else {
      const innerScroll = sheetBody.querySelector(':scope > .panel-scroll');
      if (innerScroll) bindPanelScrollMemory(innerScroll, `mobileSheet:inner:${mobileSheet}`);
    }
  }

  function renderInspectorHeaderAndBody() {
    inspectorHeader.innerHTML = '';
    const dockPos = prefs.layersDockPosition || 'bottom';
    if (device !== 'mobile' && dockPos === 'right') {
      inspectorHeader.appendChild(el('span', {}, 'Camadas'));
      inspectorHeader.appendChild(
        el(
          'button',
          {
            className: 'icon-btn',
            style: { width: '24px', height: '24px' },
            title: 'Recolher painel direito',
            onClick: () => {
              prefs = { ...prefs, rightCollapsed: true };
              savePreferences(prefs);
              syncLayoutShell();
            },
          },
          icon('chevronRight', 15)
        )
      );

      if (inspectorBody.firstChild !== sideLayersPanel.el) {
        inspectorBody.innerHTML = '';
        inspectorBody.appendChild(sideLayersPanel.el);
      }
    } else if (inspectorBody.firstChild) {
      inspectorBody.innerHTML = '';
    }
  }

  function syncLayoutShell() {
    const isMobile = device === 'mobile';
    const dockPos = prefs.layersDockPosition || 'bottom';
    railHost.classList.toggle('hidden', !(prefs.showToolbar && (!isMobile ? !prefs.leftCollapsed : mobileToolsVisible)));

    const showLeftLayers = !isMobile && dockPos === 'left';
    leftLayersHost.classList.toggle('hidden', !showLeftLayers);
    if (showLeftLayers && leftLayersHost.firstChild !== sideLayersPanel.el) {
      leftLayersHost.innerHTML = '';
      leftLayersHost.appendChild(sideLayersPanel.el);
    }

    const showBottom = !isMobile && prefs.showBottomDock && !prefs.bottomCollapsed;
    resizerY.classList.toggle('hidden', !showBottom);
    dockHost.classList.toggle('hidden', !showBottom);
    dockHost.style.height = `${bottomHeight}px`;

    const showRight = !isMobile && dockPos === 'right' && !prefs.rightCollapsed;
    resizerX.classList.toggle('hidden', !showRight);
    inspectorHost.classList.toggle('hidden', !showRight);
    inspectorHost.style.width = `${rightWidth}px`;

    // Position contextual node editing bar: top of canvas column on desktop, above bottom bar on mobile
    if (isMobile) {
      if (nodeCtxHost.parentNode !== shell || nodeCtxHost.nextSibling !== mobileBarHost) {
        shell.insertBefore(nodeCtxHost, mobileBarHost);
      }
    } else if (nodeCtxHost.parentNode !== centerCol || nodeCtxHost.nextSibling !== canvasHost) {
      centerCol.insertBefore(nodeCtxHost, canvasHost);
    }

    renderInspectorHeaderAndBody();
    renderTopbar();
    renderToolRail();
    renderNodeContextBar();
    renderMobileBar();
    renderMobileSheet();
    renderPropertiesFloating();
  }

  function syncCanvasAndTopbar() {
    svgCanvas.update({
      doc: getActiveDoc(),
      activeTool,
      nodeMode,
      removalMode,
      endpointTarget,
      preserveTangent,
      cornerStyle,
      cornerRadius,
      cornerMultiSelect,
      zoomMode,
      optPreviewObj,
      selectedIds,
      selectedVertexIds,
      activeVertexId,
      selectedSegmentKeys,
      isolatedGroupId,
      isolatedItem,
      zoom,
      pan,
      isTouchLayout: device !== 'desktop',
      textEdit,
      knifeConfig,
      eyedropperConfig,
      lassoConfig,
      lightToolConfig,
      glassHeatConfig,
      objectCutterConfig,
      objectCutterSession,
      shapeBuilderConfig,
      shapeBuilderAnalysis,
      blendConfig,
      blendPreview,
      envelopeConfig,
      envelopePreview,
      annotations: loadAnnotations(getActiveDoc()?.id),
      showAnnotations,
      liquidGlassRenderer: prefs.liquidGlassRenderer || 'auto',
      renderQualityLevel: prefs.renderQualityLevel || 'balanced',
      previewResolutionScale: prefs.previewResolutionScale ?? 1.0,
      artboardConfig,
      dimensionConfig,
      oopPreview,
      symmetryActiveHandle,
    });
    renderSymmetryBottomBar();
    renderTopbar();
    syncSelectionDial();
  }

  function syncCanvasAndPanels() {
    const doc = getActiveDoc();
    const histState = getHistory(doc).getState();
    const dockPos = prefs.layersDockPosition || 'bottom';
    const vp = getViewportDimensions();
    perfController.updateDocumentComplexity(doc, vp.width, vp.height);
    if (activeTool === 'shapeBuilder') refreshShapeBuilderAnalysis(false);
    else if (activeTool === 'blend') refreshBlendPreview(false);
    else if (activeTool === 'objectsOnPath') refreshOopPreview(false);
    else if (activeTool === 'envelopeDistort') refreshEnvelopePreview(false);

    svgCanvas.update({
      doc,
      activeTool,
      nodeMode,
      removalMode,
      endpointTarget,
      preserveTangent,
      cornerStyle,
      cornerRadius,
      cornerMultiSelect,
      zoomMode,
      optPreviewObj,
      selectedIds,
      selectedVertexIds,
      activeVertexId,
      selectedSegmentKeys,
      isolatedGroupId,
      isolatedItem,
      zoom,
      pan,
      isTouchLayout: device !== 'desktop',
      textEdit,
      knifeConfig,
      eyedropperConfig,
      lassoConfig,
      lightToolConfig,
      glassHeatConfig,
      objectCutterConfig,
      objectCutterSession,
      shapeBuilderConfig,
      shapeBuilderAnalysis,
      blendConfig,
      blendPreview,
      envelopeConfig,
      envelopePreview,
      annotations: loadAnnotations(getActiveDoc()?.id),
      showAnnotations,
      liquidGlassRenderer: prefs.liquidGlassRenderer || 'auto',
      renderQualityLevel: prefs.renderQualityLevel || 'balanced',
      previewResolutionScale: prefs.previewResolutionScale ?? 1.0,
      waterDropShowHandles: prefs.waterDropShowHandles !== false,
      compassConfig,
      dimensionConfig,
      oopPreview,
      symmetryActiveHandle,
      artboardConfig,
    });
    renderSymmetryBottomBar();

    propertiesPanel.update({
      doc,
      activeTool,
      selectedIds,
      selectedVertexIds,
      activeVertexId,
      selectedSegmentKeys,
      nodeMode,
      removalMode,
      endpointTarget,
      preserveTangent,
      knifeConfig,
      knifeStatus,
      lightToolConfig,
      textEdit,
      copiedRichStyle,
      colorTarget,
      hexIncludeHash: prefs.hexIncludeHash !== false,
      liquidGlassRenderer: prefs.liquidGlassRenderer || 'auto',
      liquidGlassActiveBackend: svgCanvas.getLiquidGlassBackend(),
      waterDropShowHandles: prefs.waterDropShowHandles !== false,
      hasCopiedWaterDrop: Boolean(waterDropClipboard),
      pathfinderConfig,
      artboardConfig,
      isMobile: device === 'mobile',
    });

    if (device === 'mobile' && mobileSheet === 'cores') {
      mobileColorPicker.update({
        doc,
        selectedIds,
        textEdit,
        colorTarget: selectedIds.length === 0 && !textEdit ? { kind: 'artboardBg', stopIndex: 0 } : colorTarget,
        hexIncludeHash: prefs.hexIncludeHash !== false,
        isMobile: true,
        activeTool,
      });
    }

    if (device !== 'mobile' && (dockPos === 'left' || dockPos === 'right')) {
      sideLayersPanel.update({
        doc,
        docs,
        selectedIds,
        isolatedGroupId,
        isolatedItem,
        dockPosition: dockPos,
        showThumbnails: prefs.showLayerThumbnails !== false,
        selectLayerSelectsDescendants: Boolean(prefs.selectLayerSelectsDescendants),
        isMobile: false,
      });
    }

    bottomDock.update({
      activeTab: bottomTab,
      doc,
      docs,
      selectedIds,
      isolatedGroupId,
      isolatedItem,
      dockPosition: dockPos,
      showThumbnails: prefs.showLayerThumbnails !== false,
      selectLayerSelectsDescendants: Boolean(prefs.selectLayerSelectsDescendants),
      isMobile: false,
      historyEntries: histState.entries,
      historyIndex: histState.index,
    });

    if (device === 'mobile') {
      if (mobileSheet === 'camadas' || mobileSheet === 'historico') {
        mobileSheetDock.update({
          activeTab: mobileSheet,
          doc,
          docs,
          selectedIds,
          isolatedGroupId,
          isolatedItem,
          dockPosition: 'bottom',
          showThumbnails: prefs.showLayerThumbnails !== false,
          selectLayerSelectsDescendants: Boolean(prefs.selectLayerSelectsDescendants),
          isMobile: true,
          historyEntries: histState.entries,
          historyIndex: histState.index,
        });
      } else if (mobileSheet === 'alinhamento') {
        renderMobileSheet();
      }
    }
    renderNodeContextBar();
    renderObjectCutterFloatingPanel();
    renderPathfinderFloatingPanel();
    renderNeuralShapeFloatingPanel();
    syncSelectionDial();
    renderMobileTextPill();
    renderPropertiesFloating();
    if (activeTool === 'widthTool') {
      syncWidthToolOverlay();
    } else {
      widthToolHoverPt = null;
      svgCanvas.setWidthToolOverlay(null);
    }
    if (activeTool !== lastSeenActiveTool) {
      lastSeenActiveTool = activeTool;
      showSelectedToolToast(activeTool);
    }
  }

  function syncAllViews() {
    renderTopbar();
    renderToolRail();
    syncCanvasAndPanels();
    renderMobileBar();
  }

  // Static structural wiring
  const inspectorHeader = el('div', { className: 'panel-header' }, [
    el('span', {}, 'Camadas'),
    el(
      'button',
      {
        className: 'icon-btn',
        style: { width: '24px', height: '24px' },
        title: 'Recolher painel direito',
        onClick: () => {
          prefs = { ...prefs, rightCollapsed: true };
          savePreferences(prefs);
          syncLayoutShell();
        },
      },
      icon('chevronRight', 15)
    ),
  ]);
  const inspectorBody = el('div', { style: { flex: '1', overflow: 'hidden', minHeight: '0' } });
  inspectorHost.append(inspectorHeader, inspectorBody);

  dockHost.append(
    el(
      'button',
      {
        className: 'icon-btn',
        style: { position: 'absolute', right: '8px', top: '4px', zIndex: '10', width: '26px', height: '26px' },
        title: 'Recolher painel inferior',
        onClick: () => {
          prefs = { ...prefs, bottomCollapsed: true };
          savePreferences(prefs);
          syncLayoutShell();
        },
      },
      icon('chevronDown', 15)
    ),
    bottomDock.el
  );

  canvasHost.append(svgCanvas.el, ocPanelHost, pfPanelHost, neuralPanelHost, knifeConfirmHost, selectionDialCtrl.el, mobileTextPillHost, rectFabHost, propsFloatingHost, mobileHistoryFabHost, symBottomBarHost);
  centerCol.append(canvasHost, resizerY, dockHost);
  workspace.append(railHost, leftLayersHost, centerCol, resizerX, inspectorHost);
  shell.append(svgInput, imgInput, vidInput, topbarHost, workspace, mobileBarHost, mobileSheetHost, toastEl, toolToastEl);
  mount.innerHTML = '';
  mount.appendChild(shell);

  // Close menus on outside click
  shell.addEventListener('click', () => {
    if (openMenu) {
      openMenu = null;
      renderTopbar();
    }
  });

  // Helper: convert client pointer position to document world coords using live canvas CTM
  const clientToWorld = (clientX, clientY) => {
    if (typeof svgCanvas.clientToWorld === 'function') {
      return svgCanvas.clientToWorld(clientX, clientY);
    }
    const svgNode = svgCanvas.el.querySelector('svg');
    const rect = (svgNode || svgCanvas.el).getBoundingClientRect();
    const z = Math.max(0.05, Number(zoom) || 1);
    return {
      x: (clientX - rect.left - (pan?.x || 0)) / z,
      y: (clientY - rect.top - (pan?.y || 0)) / z,
    };
  };

  // Interactive handlers for Path Eraser, Live Paint, and Width Tool
  // Automatic multi-touch recognition: tracks all simultaneous active pointers
  // so 2+ finger gestures immediately abort tool drawing and hand off to native pinch-to-zoom/pan.
  const activeToolPointers = new Map(); // pointerId -> { x, y, type }
  let pinchBlockedUntilZero = false;
  let toolGesture = null;
  let eraserLastCursorPt = null;
  const syncEraserOverlay = (cursorPt, points = [], isDragging = false) => {
    const affectedIds = (isDragging && points.length > 0)
      ? findEraserAffectedIds(getActiveDoc(), selectedIds, points, pathEraserConfig)
      : [];
    svgCanvas.setPathEraserOverlay({
      cursorPt,
      points,
      radius: pathEraserConfig.radius,
      hardness: pathEraserConfig.hardness,
      mode: pathEraserConfig.mode,
      affectedIds,
      isDragging,
    });
  };

  const releaseToolPointerCapture = (pointerId) => {
    if (pointerId == null) return;
    try { svgCanvas.el.releasePointerCapture(pointerId); } catch {}
  };

  const getWidthToolTargetId = (doc) => {
    if (!doc?.objects) return null;
    return selectedIds.find((id) => {
      const o = doc.objects[id];
      return o && (o.kind === 'path' || o.kind === 'shape') && o.visible !== false;
    }) || null;
  };

  const syncWidthToolOverlay = ({ docOverride = null, activeIndex = -1, dragKind = null, readOut = null } = {}) => {
    if (activeTool !== 'widthTool') {
      svgCanvas.setWidthToolOverlay(null);
      return;
    }
    const doc = docOverride || getActiveDoc();
    const tid = getWidthToolTargetId(doc);
    const obj = tid ? doc?.objects?.[tid] : null;
    if (!obj) {
      svgCanvas.setWidthToolOverlay(widthToolHoverPt ? {
        spineD: '',
        handles: [],
        hoverPoint: widthToolHoverPt,
        selectedIndex: -1,
        activeIndex: -1,
        dragKind: null,
        readOut: null,
      } : null);
      return;
    }
    const spine = sampleObjectSpineWorld(doc, obj, 18);
    const handles = getWidthProfileHandlesWorld(doc, obj);
    svgCanvas.setWidthToolOverlay({
      spineD: spine?.svgD || '',
      handles,
      hoverPoint: dragKind ? null : widthToolHoverPt,
      selectedIndex: widthToolSelectedPointIdx,
      activeIndex,
      dragKind,
      readOut,
    });
  };

  const abortToolGestureForPinch = () => {
    if (toolGesture) {
      const g = toolGesture;
      toolGesture = null;
      releaseToolPointerCapture(g.pointerId);
      if (g.kind === 'pathEraser') {
        eraserLastCursorPt = null;
        svgCanvas.setPathEraserOverlay(null);
      } else if (g.kind === 'widthTool' && g.baseDoc) {
        liveDoc(g.baseDoc);
        syncWidthToolOverlay({ docOverride: g.baseDoc });
      }
    } else if (activeTool === 'pathEraser') {
      eraserLastCursorPt = null;
      svgCanvas.setPathEraserOverlay(null);
    } else if (activeTool === 'widthTool') {
      widthToolHoverPt = null;
      syncWidthToolOverlay();
    }
  };

  const resetAllToolPointers = () => {
    activeToolPointers.clear();
    pinchBlockedUntilZero = false;
    abortToolGestureForPinch();
  };

  const applyLivePaintAtPoint = (pt) => {
    const curDoc = getActiveDoc();
    if (livePaintCells.length === 0 && selectedIds.length > 0) {
      const res = computeLivePaintCells(curDoc, selectedIds, livePaintConfig);
      livePaintCells = res.ok ? res.cells : [];
      svgCanvas.setLivePaintPreviewCells(livePaintCells);
    }
    const cell = findLivePaintCellAtPoint(livePaintCells, pt);
    if (cell) {
      const targetRef = selectedIds.length === 1 && curDoc.objects[selectedIds[0]]?.kind === 'group'
        ? selectedIds[0]
        : selectedIds;
      const nextDoc = applyLivePaintFillToDoc(curDoc, targetRef, cell.id, livePaintCells, livePaintConfig.fillColor);
      cell.fill = { type: 'solid', color: livePaintConfig.fillColor, opacity: 1 };
      svgCanvas.setLivePaintPreviewCells(livePaintCells);
      commitDoc(nextDoc, 'Preencher região (Live Paint)');
      notify('Região preenchida!', 'success');
    } else {
      notify('Clique dentro de uma região fechada dos objetos selecionados.', 'info');
    }
  };

  svgCanvas.el.addEventListener('pointerleave', (e) => {
    if (e.pointerType !== 'touch' && activeTool === 'pathEraser' && !toolGesture) {
      eraserLastCursorPt = null;
      svgCanvas.setPathEraserOverlay(null);
    }
  });

  // Track every simultaneous pointer entering the canvas stage so pointer count is always exact
  svgCanvas.el.addEventListener('pointerdown', (e) => {
    const svgNode = svgCanvas.el.querySelector('svg');
    if (svgNode && !svgNode.contains(e.target)) return;

    activeToolPointers.set(e.pointerId, { x: e.clientX, y: e.clientY, type: e.pointerType });

    // Do NOT call e.stopPropagation() here so svgCanvas.js's capture-phase listener
    // always receives every finger and can run native 2-finger pinch-to-zoom/pan.
    if (activeToolPointers.size >= 2) {
      pinchBlockedUntilZero = true;
      abortToolGestureForPinch();
      return;
    }

    if (pinchBlockedUntilZero) return;
    if (activeTool !== 'pathEraser' && activeTool !== 'livePaint' && activeTool !== 'widthTool' && activeTool !== 'symmetry') return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;

    const pt = clientToWorld(e.clientX, e.clientY);

    if (activeTool === 'livePaint') {
      e.preventDefault();
      if (e.pointerType === 'touch') {
        // Defer touch Live Paint tap until clean single-finger pointerup so a 2-finger pinch never fills accidentally
        toolGesture = {
          kind: 'livePaint',
          pointerId: e.pointerId,
          startClient: { x: e.clientX, y: e.clientY },
          startPt: pt,
          moved: false,
        };
        try { svgCanvas.el.setPointerCapture(e.pointerId); } catch {}
      } else {
        applyLivePaintAtPoint(pt);
      }
      return;
    }

    if (activeTool === 'pathEraser') {
      e.preventDefault();
      eraserLastCursorPt = pt;
      toolGesture = {
        kind: 'pathEraser',
        pointerId: e.pointerId,
        startPt: pt,
        points: [pt],
      };
      syncEraserOverlay(pt, toolGesture.points, true);
      try { svgCanvas.el.setPointerCapture(e.pointerId); } catch {}
      return;
    }

    if (activeTool === 'widthTool') {
      const curDoc = getActiveDoc();
      const hitRad = (device === 'mobile' || e.pointerType === 'touch' ? 22 : 12) / Math.max(0.15, Number(zoom) || 1);
      let targetId = getWidthToolTargetId(curDoc);
      let obj = targetId ? curDoc.objects[targetId] : null;

      // 1) First check existing width control handles on the active object
      if (obj) {
        const handles = getWidthProfileHandlesWorld(curDoc, obj);
        for (const h of handles) {
          const dLeft = Math.hypot(pt.x - h.leftPt.x, pt.y - h.leftPt.y);
          const dRight = Math.hypot(pt.x - h.rightPt.x, pt.y - h.rightPt.y);
          const dCenter = Math.hypot(pt.x - h.center.x, pt.y - h.center.y);
          let hitKind = null;
          if (dLeft <= hitRad && dLeft <= dRight && dLeft <= dCenter + 2 / Math.max(0.25, zoom)) hitKind = 'left';
          else if (dRight <= hitRad && dRight <= dCenter + 2 / Math.max(0.25, zoom)) hitKind = 'right';
          else if (dCenter <= hitRad) hitKind = 'center';

          if (hitKind) {
            e.preventDefault();
            widthToolSelectedPointIdx = h.index;
            widthToolHoverPt = null;
            const startProj = (pt.x - h.center.x) * h.normal.x + (pt.y - h.center.y) * h.normal.y;
            toolGesture = {
              kind: 'widthTool',
              subKind: hitKind, // 'left' | 'right' | 'center'
              pointerId: e.pointerId,
              targetId,
              pointIndex: h.index,
              t: h.t,
              anchorCenter: h.center,
              worldNormal: h.normal,
              startProj,
              origWidthLeft: h.widthLeft,
              origWidthRight: h.widthRight,
              baseDoc: cloneDeep(curDoc),
            };
            syncWidthToolOverlay({
              docOverride: curDoc,
              activeIndex: h.index,
              dragKind: hitKind,
            });
            try { svgCanvas.el.setPointerCapture(e.pointerId); } catch {}
            renderNodeContextBar();
            return;
          }
        }
      }

      // 2) Otherwise project onto the active object's stroke — or auto-pick any clicked stroke!
      let proj = obj ? projectWorldPointOntoStroke(curDoc, obj, pt) : null;
      const strokeHitTol = Math.max(hitRad * 1.4, (obj?.stroke?.width || 6) * 0.7);
      if (!proj || proj.worldDist > strokeHitTol) {
        const picked = findClosestStrokeObjectAtWorld(curDoc, pt, hitRad * 1.7);
        if (picked) {
          targetId = picked.objectId;
          obj = picked.obj;
          proj = picked.proj;
          selectedIds = [targetId];
          widthToolSelectedPointIdx = -1;
          syncCanvasAndPanels();
        }
      }

      if (!obj || !proj) {
        notify('Clique em um caminho ou forma vetorial para ajustar a largura do traço.', 'info');
        return;
      }

      e.preventDefault();
      widthToolHoverPt = null;
      const startSigned = (pt.x - proj.center.x) * proj.worldNormal.x + (pt.y - proj.center.y) * proj.worldNormal.y;
      const nextProf = upsertWidthProfilePoint(obj, proj.t, proj.widthLeft, proj.widthRight);
      const insertedIdx = nextProf.findIndex((p) => Math.abs(p.t - proj.t) < 0.002);
      const activeIdx = insertedIdx >= 0 ? insertedIdx : 0;
      widthToolSelectedPointIdx = activeIdx;

      const baseDoc = cloneDeep(curDoc);
      const bo = baseDoc.objects[targetId];
      if (!bo.stroke || bo.stroke.width <= 0) bo.stroke = { ...(bo.stroke || {}), width: 4, color: '#E2E8F0', opacity: 1 };
      bo.widthProfile = nextProf;

      toolGesture = {
        kind: 'widthTool',
        subKind: 'insert',
        pointerId: e.pointerId,
        targetId,
        pointIndex: activeIdx,
        t: proj.t,
        anchorCenter: proj.center,
        worldNormal: proj.worldNormal,
        startProj: startSigned,
        origWidthLeft: proj.widthLeft,
        origWidthRight: proj.widthRight,
        baseDoc,
        latestDoc: baseDoc,
      };
      liveDoc(baseDoc);
      syncWidthToolOverlay({
        docOverride: baseDoc,
        activeIndex: activeIdx,
        dragKind: startSigned >= 0 ? 'left' : 'right',
        readOut: {
          pt: proj.center,
          text: `${(proj.widthLeft + proj.widthRight).toFixed(1)} px`,
        },
      });
      try { svgCanvas.el.setPointerCapture(e.pointerId); } catch {}
      return;
    }

    if (activeTool === 'symmetry') {
      const curDoc = getActiveDoc();
      if (!curDoc || curDoc.symmetrySession?.phase !== 'positioning') return;
      const sym = normalizeSymmetrySession(curDoc.symmetrySession, curDoc);
      const axis = getActiveSymmetryAxis(curDoc);
      const handles = getSymmetryHandlesWorld(axis, zoom);
      const z = Math.max(0.15, Number(zoom) || 1);
      const isTouch = device === 'mobile' || e.pointerType === 'touch';
      const handleHitR = (isTouch ? 26 : 16) / z;
      const lineHitR = (isTouch ? 22 : 12) / z;

      const dRotPos = sym.mode === 'custom' ? Math.hypot(pt.x - handles.rotPos.x, pt.y - handles.rotPos.y) : Infinity;
      const dRotNeg = sym.mode === 'custom' ? Math.hypot(pt.x - handles.rotNeg.x, pt.y - handles.rotNeg.y) : Infinity;
      const dCenter = Math.hypot(pt.x - handles.center.x, pt.y - handles.center.y);
      const dLine = distanceToAxis(pt, axis);

      let subKind = null;
      let hitHandle = null;
      if (dRotPos <= handleHitR) {
        subKind = 'rotate';
        hitHandle = 'rotPos';
      } else if (dRotNeg <= handleHitR) {
        subKind = 'rotate';
        hitHandle = 'rotNeg';
      } else if (dCenter <= handleHitR || dLine <= lineHitR) {
        subKind = 'move';
        hitHandle = 'move';
      }

      if (subKind) {
        e.preventDefault();
        symmetryActiveHandle = hitHandle;
        toolGesture = {
          kind: 'symmetry',
          subKind,
          hitHandle,
          pointerId: e.pointerId,
          startPt: pt,
          startAxisX: axis.x,
          startAxisY: axis.y,
          startNormal: { x: axis.nx, y: axis.ny },
        };
        svgCanvas.update({ symmetryActiveHandle });
        svgCanvas.refreshGuidesLayer();
        try { svgCanvas.el.setPointerCapture(e.pointerId); } catch {}
      }
      return;
    }
  }, true);

  svgCanvas.el.addEventListener('pointermove', (e) => {
    if (activeToolPointers.has(e.pointerId)) {
      activeToolPointers.set(e.pointerId, { x: e.clientX, y: e.clientY, type: e.pointerType });
    }

    // Two or more simultaneous pointers, or waiting for remaining fingers to lift after a pinch:
    // keep letting events pass to svgCanvas.js for smooth pinch-zoom/pan.
    if (activeToolPointers.size >= 2 || pinchBlockedUntilZero) {
      if (toolGesture) abortToolGestureForPinch();
      return;
    }

    if (!toolGesture) {
      if (activeTool === 'pathEraser' && e.pointerType !== 'touch') {
        const pt = clientToWorld(e.clientX, e.clientY);
        eraserLastCursorPt = pt;
        syncEraserOverlay(pt, [], false);
      } else if (activeTool === 'widthTool' && e.pointerType !== 'touch') {
        const pt = clientToWorld(e.clientX, e.clientY);
        const curDoc = getActiveDoc();
        const tid = getWidthToolTargetId(curDoc);
        const obj = tid ? curDoc.objects[tid] : null;
        if (obj) {
          const proj = projectWorldPointOntoStroke(curDoc, obj, pt);
          const hoverTol = Math.max(20 / Math.max(0.25, zoom), (obj.stroke?.width || 4) * 0.85);
          widthToolHoverPt = proj && proj.worldDist <= hoverTol ? {
            center: proj.center,
            leftPt: proj.leftPt,
            rightPt: proj.rightPt,
            t: proj.t,
          } : null;
        } else {
          widthToolHoverPt = null;
        }
        syncWidthToolOverlay();
      } else if (activeTool === 'symmetry' && e.pointerType !== 'touch') {
        const curDoc = getActiveDoc();
        if (curDoc?.symmetrySession?.phase === 'positioning') {
          const pt = clientToWorld(e.clientX, e.clientY);
          const sym = normalizeSymmetrySession(curDoc.symmetrySession, curDoc);
          const axis = getActiveSymmetryAxis(curDoc);
          const handles = getSymmetryHandlesWorld(axis, zoom);
          const z = Math.max(0.15, Number(zoom) || 1);
          const handleHitR = 16 / z;
          const lineHitR = 11 / z;
          let nextH = null;
          if (sym.mode === 'custom' && Math.hypot(pt.x - handles.rotPos.x, pt.y - handles.rotPos.y) <= handleHitR) nextH = 'rotPos';
          else if (sym.mode === 'custom' && Math.hypot(pt.x - handles.rotNeg.x, pt.y - handles.rotNeg.y) <= handleHitR) nextH = 'rotNeg';
          else if (Math.hypot(pt.x - handles.center.x, pt.y - handles.center.y) <= handleHitR || distanceToAxis(pt, axis) <= lineHitR) nextH = 'move';
          if (nextH !== symmetryActiveHandle) {
            symmetryActiveHandle = nextH;
            svgCanvas.update({ symmetryActiveHandle });
            svgCanvas.refreshGuidesLayer();
          }
        }
      }
      return;
    }

    // Strictly ignore move events from any other pointerId to prevent zigzag jumps
    if (e.pointerId !== toolGesture.pointerId) return;
    if (activeTool !== toolGesture.kind) {
      abortToolGestureForPinch();
      return;
    }

    const rawPt = clientToWorld(e.clientX, e.clientY);
    if (toolGesture.kind === 'livePaint') {
      if (Math.hypot(e.clientX - toolGesture.startClient.x, e.clientY - toolGesture.startClient.y) > 10) {
        toolGesture.moved = true;
      }
    } else if (toolGesture.kind === 'pathEraser') {
      if (e.shiftKey && toolGesture.startPt) {
        const snapped = snapEraserLinePoint(toolGesture.startPt, rawPt, Boolean(e.altKey));
        toolGesture.points = [toolGesture.startPt, snapped];
        eraserLastCursorPt = snapped;
        syncEraserOverlay(snapped, toolGesture.points, true);
      } else {
        const minStep = Math.max(1.2, Math.min(4, (pathEraserConfig.radius || 18) * 0.14));
        const last = toolGesture.points[toolGesture.points.length - 1];
        if (!last || Math.hypot(rawPt.x - last.x, rawPt.y - last.y) >= minStep) {
          toolGesture.points.push(rawPt);
        }
        eraserLastCursorPt = rawPt;
        syncEraserOverlay(rawPt, toolGesture.points, true);
      }
    } else if (toolGesture.kind === 'widthTool') {
      const previewDoc = cloneDeep(toolGesture.baseDoc);
      const po = previewDoc.objects[toolGesture.targetId];
      if (!po) return;
      if (!po.stroke || po.stroke.width <= 0) po.stroke = { ...(po.stroke || {}), width: 4, color: '#E2E8F0', opacity: 1 };

      if (toolGesture.subKind === 'center') {
        const proj = projectWorldPointOntoStroke(previewDoc, po, rawPt);
        if (!proj) return;
        let nextT = proj.t;
        if (e.shiftKey) nextT = Math.round(nextT * 20) / 20;
        const moved = moveWidthProfilePoint(po, toolGesture.pointIndex, nextT);
        po.widthProfile = moved.profile;
        toolGesture.pointIndex = moved.index;
        widthToolSelectedPointIdx = moved.index;
        toolGesture.latestDoc = previewDoc;
        liveDoc(previewDoc);
        const hList = getWidthProfileHandlesWorld(previewDoc, po);
        const ah = hList[moved.index];
        syncWidthToolOverlay({
          docOverride: previewDoc,
          activeIndex: moved.index,
          dragKind: 'center',
          readOut: ah ? { pt: ah.center, text: `Pos: ${Math.round(ah.t * 100)}%` } : null,
        });
      } else {
        // Project strictly onto the fixed world normal at the anchor point (zero segment-jump glitches!)
        const curProj = (rawPt.x - toolGesture.anchorCenter.x) * toolGesture.worldNormal.x +
          (rawPt.y - toolGesture.anchorCenter.y) * toolGesture.worldNormal.y;
        const deltaMag = Math.abs(curProj) - Math.abs(toolGesture.startProj);
        const snapVal = (v) => (e.shiftKey ? Math.round(v) : Math.max(0, v));

        const singleSide = e.altKey || widthToolConfig.side === 'left' || widthToolConfig.side === 'right';
        let wL = toolGesture.origWidthLeft;
        let wR = toolGesture.origWidthRight;

        if (toolGesture.subKind === 'left') {
          const nextL = snapVal(Math.max(0, toolGesture.origWidthLeft + (curProj - toolGesture.startProj)));
          wL = nextL;
          if (!singleSide) wR = snapVal(Math.max(0, toolGesture.origWidthRight + (curProj - toolGesture.startProj)));
        } else if (toolGesture.subKind === 'right') {
          const nextR = snapVal(Math.max(0, toolGesture.origWidthRight - (curProj - toolGesture.startProj)));
          wR = nextR;
          if (!singleSide) wL = snapVal(Math.max(0, toolGesture.origWidthLeft - (curProj - toolGesture.startProj)));
        } else {
          // Insert drag: symmetric outward drag unless Alt or side mode specifies a single side
          const effSide = widthToolConfig.side;
          if (effSide === 'left' || (e.altKey && toolGesture.startProj >= 0)) {
            wL = snapVal(Math.max(0.25, toolGesture.origWidthLeft + deltaMag));
          } else if (effSide === 'right' || (e.altKey && toolGesture.startProj < 0)) {
            wR = snapVal(Math.max(0.25, toolGesture.origWidthRight + deltaMag));
          } else {
            wL = snapVal(Math.max(0.25, toolGesture.origWidthLeft + deltaMag));
            wR = snapVal(Math.max(0.25, toolGesture.origWidthRight + deltaMag));
          }
        }

        const updated = updateWidthProfilePointAtIndex(po, toolGesture.pointIndex, { widthLeft: wL, widthRight: wR });
        po.widthProfile = updated.profile;
        toolGesture.pointIndex = updated.index;
        widthToolSelectedPointIdx = updated.index;
        toolGesture.latestDoc = previewDoc;
        liveDoc(previewDoc);

        const hList = getWidthProfileHandlesWorld(previewDoc, po);
        const ah = hList[updated.index];
        const isAsym = Math.abs(wL - wR) > 0.2;
        const text = isAsym
          ? `E:${wL.toFixed(1)} · D:${wR.toFixed(1)}`
          : `${(wL + wR).toFixed(1)} px`;
        syncWidthToolOverlay({
          docOverride: previewDoc,
          activeIndex: updated.index,
          dragKind: toolGesture.subKind === 'insert' ? (curProj >= 0 ? 'left' : 'right') : toolGesture.subKind,
          readOut: ah ? { pt: ah.center, text } : null,
        });
      }
    } else if (toolGesture.kind === 'symmetry') {
      const curDoc = getActiveDoc();
      if (!curDoc) return;
      const sym = normalizeSymmetrySession(curDoc.symmetrySession, curDoc);
      if (toolGesture.subKind === 'move') {
        const rawX = toolGesture.startAxisX + (rawPt.x - toolGesture.startPt.x);
        const rawY = toolGesture.startAxisY + (rawPt.y - toolGesture.startPt.y);
        const snapRes = computeSymmetryAxisPositionSnap(curDoc, rawX, rawY, sym, {
          zoom,
          isTouchLayout: device !== 'desktop',
          forceBypass: e.altKey,
          shiftLockNormal: e.shiftKey ? toolGesture.startNormal : null,
          startX: toolGesture.startAxisX,
          startY: toolGesture.startAxisY,
        });
        svgCanvas.setSymmetrySnapGuides(snapRes.guides, snapRes.indicators);
        updateDocSymmetrySession({ axisX: snapRes.x, axisY: snapRes.y }, { liveOnly: true });
      } else if (toolGesture.subKind === 'rotate') {
        const dx = rawPt.x - toolGesture.startAxisX;
        const dy = rawPt.y - toolGesture.startAxisY;
        if (Math.hypot(dx, dy) > 4) {
          const rawDeg = (Math.atan2(dy, dx) * 180) / Math.PI;
          const rotSnap = computeSymmetryAxisAngleSnap(curDoc, rawDeg, sym, { forceSnap: e.shiftKey });
          svgCanvas.setSymmetrySnapGuides([], []);
          updateDocSymmetrySession({ mode: 'custom', angleDeg: rotSnap.angleDeg }, { liveOnly: true });
        }
      }
    }
  }, true);

  const finishToolGesture = (e, cancelled = false) => {
    const wasMultiOrBlocked = pinchBlockedUntilZero || activeToolPointers.size >= 2;
    activeToolPointers.delete(e.pointerId);
    const shouldReleasePinchLock = activeToolPointers.size === 0;

    if (!toolGesture) {
      if (shouldReleasePinchLock) pinchBlockedUntilZero = false;
      return;
    }

    if (e.pointerId !== toolGesture.pointerId) {
      if (shouldReleasePinchLock) pinchBlockedUntilZero = false;
      return;
    }

    const g = toolGesture;
    toolGesture = null;
    releaseToolPointerCapture(e.pointerId);
    if (shouldReleasePinchLock) pinchBlockedUntilZero = false;

    const aborted = cancelled || wasMultiOrBlocked || activeTool !== g.kind;

    if (g.kind === 'livePaint') {
      if (!aborted && !g.moved && g.startPt) {
        applyLivePaintAtPoint(g.startPt);
      }
    } else if (g.kind === 'pathEraser') {
      const hoverPt = !aborted && e.pointerType !== 'touch' ? eraserLastCursorPt : null;
      if (hoverPt) syncEraserOverlay(hoverPt, [], false);
      else svgCanvas.setPathEraserOverlay(null);
      if (!aborted && g.points.length >= 1) {
        const res = applyPathEraserToDoc(getActiveDoc(), selectedIds, g.points, pathEraserConfig);
        if (res.ok) {
          selectedIds = res.selectedIds;
          commitDoc(res.nextDoc, pathEraserConfig.mode === 'segment' ? 'Apagar segmentos de caminho' : 'Apagar com borracha');
          const msg = res.erasedCount > 0 && res.modifiedCount > 0
            ? `${res.erasedCount} objeto(s) apagado(s), ${res.modifiedCount} editado(s).`
            : res.erasedCount > 0
              ? `${res.erasedCount} objeto(s) apagado(s).`
              : `${res.modifiedCount} objeto(s) editado(s).`;
          notify(msg, 'success');
        }
      }
    } else if (g.kind === 'widthTool') {
      if (!aborted && g.latestDoc) {
        commitDoc(g.latestDoc, g.subKind === 'center' ? 'Mover ponto de largura' : 'Ajustar largura do traço');
      } else if (aborted && g.baseDoc) {
        liveDoc(g.baseDoc);
        syncWidthToolOverlay({ docOverride: g.baseDoc });
      } else {
        syncWidthToolOverlay();
      }
    } else if (g.kind === 'symmetry') {
      symmetryActiveHandle = null;
      svgCanvas.setSymmetrySnapGuides([], []);
      svgCanvas.update({ symmetryActiveHandle });
      svgCanvas.refreshGuidesLayer();
      renderSymmetryBottomBar();
    }
  };

  window.addEventListener('pointerup', (e) => finishToolGesture(e, false), true);
  window.addEventListener('pointercancel', (e) => finishToolGesture(e, true), true);
  window.addEventListener('blur', resetAllToolPointers);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) resetAllToolPointers();
  });

  // Drag-and-drop Asset Library insertion directly onto canvas
  canvasHost.addEventListener('dragover', (e) => {
    if (e.dataTransfer?.types?.includes('application/x-vecstudio-asset')) {
      e.preventDefault();
    }
  });
  canvasHost.addEventListener('drop', (e) => {
    const raw = e.dataTransfer?.getData('application/x-vecstudio-asset');
    if (!raw) return;
    e.preventDefault();
    try {
      const asset = JSON.parse(raw);
      if (!asset?.payload) return;
      const pt = clientToWorld(e.clientX, e.clientY);
      const next = cloneDeep(getActiveDoc());
      const copy = cloneDeep(asset.payload);
      copy.id = createId('obj');
      copy.parentId = null;
      copy.transform = {
        ...copy.transform,
        x: pt.x - (copy.transform?.width || 40) * 0.5,
        y: pt.y - (copy.transform?.height || 40) * 0.5,
      };
      next.objects[copy.id] = copy;
      next.layers?.[0]?.objectIds.push(copy.id);
      selectedIds = [copy.id];
      commitDoc(next, `Inserir ativo "${asset.name}"`);
      notify(`Ativo "${asset.name}" solto no canvas.`, 'success');
    } catch {
      // ignore invalid drag payload
    }
  });

  // Resizers (desktop)
  resizerX.addEventListener('pointerdown', (e) => {
    const startX = e.clientX;
    const startW = rightWidth;
    const onMove = (ev) => {
      rightWidth = Math.max(240, Math.min(480, startW + (startX - ev.clientX)));
      inspectorHost.style.width = `${rightWidth}px`;
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  });

  resizerY.addEventListener('pointerdown', (e) => {
    const startY = e.clientY;
    const startH = bottomHeight;
    const onMove = (ev) => {
      bottomHeight = Math.max(140, Math.min(440, startH + (startY - ev.clientY)));
      dockHost.style.height = `${bottomHeight}px`;
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  });

  // Responsive listener + mobile virtual keyboard inset
  window.addEventListener('resize', () => {
    const nextDevice = detectDeviceProfile(window.innerWidth);
    if (nextDevice !== device) {
      device = nextDevice;
      mobileSheet = null;
      syncLayoutShell();
      syncCanvasAndPanels();
    } else if (symBottomBarHost.childElementCount > 0) {
      syncSymmetryBarLayout();
    }
  });
  if (window.visualViewport) {
    const syncVkbInset = () => {
      const vv = window.visualViewport;
      const inset = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
      shell.style.setProperty('--vkb-inset', `${inset}px`);
    };
    window.visualViewport.addEventListener('resize', syncVkbInset);
    window.visualViewport.addEventListener('scroll', syncVkbInset);
  }

  // Global keyboard shortcuts
  window.addEventListener('keydown', (e) => {
    if (
      typeof e.key !== 'string' ||
      e.target instanceof HTMLInputElement ||
      e.target instanceof HTMLTextAreaElement ||
      e.target instanceof HTMLSelectElement ||
      document.querySelector('.text-editor-overlay') ||
      document.querySelector('.modal-backdrop')
    ) {
      return;
    }

    const activeDoc = getActiveDoc();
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
    if (mod && e.key.toLowerCase() === 's') {
      e.preventDefault();
      saveManual();
      return;
    }
    if (activeTool === 'objectCutter' && e.key === 'Enter') {
      e.preventDefault();
      confirmObjectCutter();
      return;
    }
    if (activeTool === 'objectCutter' && e.key === 'Escape') {
      e.preventDefault();
      cancelObjectCutter();
      return;
    }
    if (activeTool === 'knife' && e.key === 'Enter') {
      e.preventDefault();
      svgCanvas.confirmKnife();
      return;
    }
    if (activeTool === 'knife' && e.key === 'Escape' && (knifeStatus.hasPendingStrokes || knifeStatus.strokesCount > 0 || knifeStatus.multipointCount > 0)) {
      e.preventDefault();
      svgCanvas.cancelKnife();
      return;
    }
    if (activeTool === 'compass' && e.key === 'Enter') {
      e.preventDefault();
      svgCanvas.commitCompassDraft(compassConfig);
      return;
    }
    if (activeTool === 'pathfinder' && e.key === 'Escape') {
      e.preventDefault();
      activeTool = 'select';
      syncAllViews();
      return;
    }
    if (activeTool === 'shapeBuilder' && e.key === 'Escape') {
      e.preventDefault();
      shapeBuilderAnalysis = null;
      shapeBuilderKey = '';
      shapeBuilderDocRef = null;
      activeTool = 'select';
      syncAllViews();
      return;
    }
    if (activeTool === 'dimension' && e.key === 'Escape') {
      e.preventDefault();
      if (svgCanvas.hasDimensionPending?.()) {
        svgCanvas.cancelDimensionPending?.();
      } else {
        activeTool = 'select';
        syncAllViews();
      }
      return;
    }
    if (activeTool === 'blend' && e.key === 'Enter') {
      e.preventDefault();
      applyBlendAction();
      return;
    }
    if (activeTool === 'blend' && e.key === 'Escape') {
      e.preventDefault();
      blendPreview = null;
      blendKey = '';
      blendDocRef = null;
      activeTool = 'select';
      syncAllViews();
      return;
    }
    if (activeTool === 'symmetry' && e.key === 'Enter') {
      e.preventDefault();
      confirmSymmetryAxis();
      return;
    }
    if (activeTool === 'symmetry' && e.key === 'Escape') {
      e.preventDefault();
      exitSymmetrySession();
      return;
    }
    if (activeTool === 'envelopeDistort' && e.key === 'Enter') {
      e.preventDefault();
      applyEnvelopeDistortAction();
      return;
    }
    if (activeTool === 'envelopeDistort' && e.key === 'Escape') {
      e.preventDefault();
      envelopePreview = null;
      envelopeKey = '';
      envelopeSelKey = '';
      envelopeDocRef = null;
      envelopeConfig = { ...envelopeConfig, meshPoints: null, cornerPoints: null };
      activeTool = 'select';
      syncAllViews();
      return;
    }
    if (activeTool === 'pathEraser' && e.key === 'Escape') {
      e.preventDefault();
      eraserLastCursorPt = null;
      svgCanvas.setPathEraserOverlay(null);
      activeTool = 'select';
      syncAllViews();
      return;
    }
    if (activeTool === 'artboard') {
      if (e.key === 'Escape') {
        if (e.defaultPrevented) return;
        e.preventDefault();
        activeTool = 'select';
        syncAllViews();
        return;
      }
      if (!mod && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
        const curDoc = getActiveDoc();
        const art = curDoc.artboards.find((a) => a.id === curDoc.activeArtboardId) || curDoc.artboards[0];
        if (art) {
          e.preventDefault();
          const step = e.shiftKey ? 10 : 1;
          const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
          const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
          commitDoc(
            moveArtboardInDoc(curDoc, art.id, art.x + dx, art.y + dy, {
              moveObjects: artboardConfig.moveObjectsWithArtboard !== false,
            }),
            `Mover prancheta (${step}px)`
          );
          return;
        }
      }
      if (!mod && (e.key === 'Delete' || e.key === 'Backspace')) {
        const curDoc = getActiveDoc();
        if (curDoc.artboards.length > 1) {
          e.preventDefault();
          const next = deleteArtboardInDoc(curDoc, curDoc.activeArtboardId);
          if (next) {
            commitDoc(next, 'Excluir prancheta');
            notify('Prancheta excluída.', 'info');
          }
          return;
        }
      }
      if (mod && e.key.toLowerCase() === 'd') {
        e.preventDefault();
        const curDoc = getActiveDoc();
        const res = duplicateArtboardInDoc(curDoc, curDoc.activeArtboardId, {
          withObjects: artboardConfig.duplicateWithObjects !== false,
          spacing: artboardConfig.arrangeSpacing ?? 100,
        });
        commitDoc(res.nextDoc, 'Duplicar prancheta');
        if (res.artboardId) centerArtboardInView(res.artboardId);
        return;
      }
    }
    if ((activeTool === 'livePaint' || activeTool === 'widthTool' || activeTool === 'livePattern' || activeTool === 'textOnPath') && e.key === 'Escape') {
      e.preventDefault();
      if (activeTool === 'livePaint') svgCanvas.setLivePaintPreviewCells([]);
      if (activeTool === 'widthTool') {
        widthToolHoverPt = null;
        widthToolSelectedPointIdx = -1;
        svgCanvas.setWidthToolOverlay(null);
      }
      activeTool = 'select';
      syncAllViews();
      return;
    }
    if (activeTool === 'widthTool' && !mod && (e.key === 'Delete' || e.key === 'Backspace') && widthToolSelectedPointIdx >= 0) {
      e.preventDefault();
      const curDoc = getActiveDoc();
      const tid = getWidthToolTargetId(curDoc);
      if (tid) {
        const next = cloneDeep(curDoc);
        const o = next.objects[tid];
        if (o?.widthProfile) {
          const res = removeWidthProfilePoint(o, widthToolSelectedPointIdx);
          if (res) {
            o.widthProfile = res;
            widthToolSelectedPointIdx = Math.min(widthToolSelectedPointIdx, res.length - 1);
          } else {
            delete o.widthProfile;
            widthToolSelectedPointIdx = -1;
          }
          commitDoc(next, 'Remover ponto de largura');
        }
      }
      return;
    }
    if (activeTool === 'widthTool' && !mod && (e.key === '[' || e.key === ']') && widthToolSelectedPointIdx >= 0) {
      e.preventDefault();
      const curDoc = getActiveDoc();
      const tid = getWidthToolTargetId(curDoc);
      if (tid) {
        const next = cloneDeep(curDoc);
        const o = next.objects[tid];
        const pts = ensureWidthProfilePoints(o);
        const pt = pts[widthToolSelectedPointIdx];
        if (pt) {
          const step = e.shiftKey ? 2 : 0.5;
          const delta = e.key === ']' ? step : -step;
          const res = updateWidthProfilePointAtIndex(o, widthToolSelectedPointIdx, {
            widthLeft: Math.max(0, pt.widthLeft + delta),
            widthRight: Math.max(0, pt.widthRight + delta),
          });
          o.widthProfile = res.profile;
          widthToolSelectedPointIdx = res.index;
          commitDoc(next, 'Ajustar largura do ponto');
        }
      }
      return;
    }
    if (activeTool === 'pathEraser' && !mod && (e.key === '[' || e.key === ']')) {
      e.preventDefault();
      const step = pathEraserConfig.radius <= 12 ? 2 : 4;
      const nextRadius = e.key === ']'
        ? Math.min(120, Math.round(pathEraserConfig.radius + step))
        : Math.max(4, Math.round(pathEraserConfig.radius - step));
      pathEraserConfig = { ...pathEraserConfig, radius: nextRadius };
      renderNodeContextBar();
      if (eraserLastCursorPt) {
        syncEraserOverlay(eraserLastCursorPt, toolGesture?.kind === 'pathEraser' ? toolGesture.points : [], toolGesture?.kind === 'pathEraser');
      }
      return;
    }
    if (!mod && e.shiftKey && !e.altKey && e.key.toLowerCase() === 'e') {
      e.preventDefault();
      if (textEdit) {
        svgCanvas.flushTypingCommit();
        textEdit = null;
      }
      activeTool = 'pathEraser';
      renderToolRail();
      syncCanvasAndPanels();
      return;
    }
    if (!mod && e.shiftKey && !e.altKey && e.key.toLowerCase() === 'w') {
      e.preventDefault();
      if (textEdit) {
        svgCanvas.flushTypingCommit();
        textEdit = null;
      }
      activeTool = 'widthTool';
      renderToolRail();
      syncCanvasAndPanels();
      return;
    }
    if (e.key === 'Escape' && (isolatedItem || isolatedGroupId)) {
      e.preventDefault();
      setIsolatedItem(null);
      return;
    }
    if (mod && e.key.toLowerCase() === 'a') {
      e.preventDefault();
      selectedIds = Object.values(activeDoc.objects)
        .filter((o) => o.artboardId === activeDoc.activeArtboardId && o.parentId === null && isObjectCanvasSelectable(activeDoc, o.id))
        .map((o) => o.id);
      syncAllViews();
      return;
    }
    if (mod && e.key.toLowerCase() === 'g') {
      e.preventDefault();
      if (e.shiftKey) {
        const gids = selectedIds.filter((oid) => activeDoc.objects[oid]?.kind === 'group');
        if (gids.length > 0) {
          const res = ungroupObjects(activeDoc, gids);
          selectedIds = res.selectedIds || [];
          commitDoc(res.nextDoc, res.label);
        }
      } else if (selectedIds.length >= 1) {
        const res = groupObjects(activeDoc, selectedIds);
        if (res.groupId) {
          selectedIds = [res.groupId];
          commitDoc(res.nextDoc, res.label);
        }
      }
      return;
    }
    if (mod && (e.key === ']' || e.key === '[')) {
      if (selectedIds.length === 1) {
        e.preventDefault();
        const act = e.key === ']' ? (e.shiftKey ? 'top' : 'up') : (e.shiftKey ? 'bottom' : 'down');
        const res = reorderStackItem(activeDoc, { kind: 'object', id: selectedIds[0] }, act);
        commitDoc(res.nextDoc, res.label || 'Reordenar objeto');
      }
      return;
    }
    if (mod && e.key === '7') {
      e.preventDefault();
      if (e.altKey) {
        if (selectedIds.length === 1 && (activeDoc.objects[selectedIds[0]]?.hasClipMask || activeDoc.objects[selectedIds[0]]?.hasOpacityMask)) {
          const res = releaseMaskGroup(activeDoc, selectedIds[0]);
          selectedIds = res.selectedIds || [];
          commitDoc(res.nextDoc, res.label || 'Liberar máscara');
        }
      } else if (selectedIds.length >= 2) {
        const res = createMaskGroup(activeDoc, selectedIds, 'clip', true);
        if (res.groupId) {
          selectedIds = [res.groupId];
          commitDoc(res.nextDoc, res.label);
        }
      }
      return;
    }
    if (mod && e.key.toLowerCase() === 'l') {
      e.preventDefault();
      if (selectedIds.length > 0) {
        const next = cloneDeep(activeDoc);
        const allLocked = selectedIds.every((id) => next.objects[id]?.locked);
        selectedIds.forEach((id) => { if (next.objects[id]) next.objects[id].locked = !allLocked; });
        commitDoc(next, allLocked ? 'Desbloquear seleção' : 'Bloquear seleção');
      }
      return;
    }
    if (mod && e.key === ';') {
      e.preventDefault();
      if (selectedIds.length > 0) {
        const next = cloneDeep(activeDoc);
        const anyVisible = selectedIds.some((id) => next.objects[id]?.visible !== false);
        selectedIds.forEach((id) => { if (next.objects[id]) next.objects[id].visible = !anyVisible; });
        commitDoc(next, 'Alternar visibilidade da seleção');
      }
      return;
    }
    if (mod && e.key.toLowerCase() === 'c') {
      e.preventDefault();
      const items = selectedIds.map((id) => activeDoc.objects[id]).filter(Boolean);
      clipboard = cloneDeep(items);
      notify(`${items.length} objeto(s) copiado(s)`);
      return;
    }
    if (mod && e.key.toLowerCase() === 'x') {
      e.preventDefault();
      if (selectedIds.length === 0) return;
      clipboard = cloneDeep(selectedIds.map((id) => activeDoc.objects[id]).filter(Boolean));
      const next = deleteObjectsByIds(activeDoc, selectedIds);
      selectedIds = [];
      commitDoc(next, 'Recortar objetos');
      return;
    }
    if (mod && e.key.toLowerCase() === 'v') {
      e.preventDefault();
      if (clipboard.length === 0) return;
      const next = cloneDeep(activeDoc);
      const layer = next.layers.find((l) => l.id === next.activeLayerId) ?? next.layers[0];
      const pastedIds = [];
      clipboard.forEach((orig) => {
        const nid = createId('obj');
        const cloned = cloneDeep(orig);
        cloned.id = nid;
        cloned.artboardId = next.activeArtboardId;
        cloned.layerId = layer.id;
        cloned.parentId = null;
        cloned.transform.x += 24;
        cloned.transform.y += 24;
        next.objects[nid] = cloned;
        layer.objectIds.push(nid);
        pastedIds.push(nid);
      });
      selectedIds = pastedIds;
      commitDoc(next, 'Colar objetos');
      return;
    }
    if (mod && e.key.toLowerCase() === 'd') {
      e.preventDefault();
      if (selectedIds.length === 0) return;
      let working = activeDoc;
      const dupIds = [];
      selectedIds.forEach((id) => {
        const res = duplicateObjectTree(working, id, 24);
        working = res.nextDoc;
        dupIds.push(res.rootId);
      });
      selectedIds = dupIds;
      commitDoc(working, 'Duplicar objetos');
      return;
    }
    if (e.key === 'Delete' || e.key === 'Backspace') {
      if ((activeTool === 'pen' || activeTool === 'segmentPen') && svgCanvas.getPenAnchorsCount() > 0) {
        return;
      }
      if ((activeTool === 'direct' || activeTool === 'lasso') && selectedIds.length === 1 && selectedVertexIds.length > 0) {
        const target = activeDoc.objects[selectedIds[0]];
        if (target?.kind === 'path') {
          e.preventDefault();
          const next = cloneDeep(activeDoc);
          const res = removeVertices(next.objects[target.id], selectedVertexIds, removalMode);
          if (res.removedCount > 0) {
            next.objects[target.id] = res.obj;
            selectedVertexIds = [];
            activeVertexId = null;
            commitDoc(next, 'Remover vértices');
          } else {
            notify('Número mínimo de vértices atingido neste contorno.', 'warning');
          }
          return;
        }
      }
      if (selectedIds.length === 0) return;
      const next = deleteObjectsByIds(activeDoc, selectedIds);
      selectedIds = [];
      selectedVertexIds = [];
      activeVertexId = null;
      selectedSegmentKeys = [];
      commitDoc(next, 'Excluir objetos');
      return;
    }

    if (
      ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key) &&
      !mod &&
      (activeTool === 'direct' || activeTool === 'lasso') &&
      selectedIds.length === 1 &&
      selectedVertexIds.length > 0
    ) {
      const target = activeDoc.objects[selectedIds[0]];
      if (target?.kind === 'path') {
        e.preventDefault();
        const step = e.shiftKey ? 10 : 1;
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
        const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
        const next = cloneDeep(activeDoc);
        next.objects[target.id] = nudgeVerticesWorld(next.objects[target.id], selectedVertexIds, dx, dy);
        commitDoc(next, `Mover vértice(s) (${step}px)`);
        return;
      }
    }

    if (activeTool === 'direct' && !mod && e.shiftKey && e.key.toLowerCase() === 'c' && selectedIds.length === 1 && selectedVertexIds.length > 0) {
      const target = activeDoc.objects[selectedIds[0]];
      if (target?.kind === 'path') {
        e.preventDefault();
        const next = cloneDeep(activeDoc);
        const res = cycleVertexType(next.objects[target.id], selectedVertexIds);
        next.objects[target.id] = res.obj;
        commitDoc(next, `Alternar vértice (${res.nextType || 'corner'})`);
        return;
      }
    }

    if (activeTool === 'direct' && !mod && e.shiftKey && e.key.toLowerCase() === 'o' && selectedIds.length === 1) {
      const target = activeDoc.objects[selectedIds[0]];
      if (target?.kind === 'path') {
        e.preventDefault();
        const next = cloneDeep(activeDoc);
        const res = togglePathClosedAtSelection(next.objects[target.id], selectedVertexIds);
        next.objects[target.id] = res.obj;
        commitDoc(next, res.action === 'opened' ? 'Abrir caminho' : 'Fechar caminho');
        return;
      }
    }

    if (e.shiftKey && !mod && e.key.toLowerCase() === 's') {
      e.preventDefault();
      toggleSnapEnabled();
      return;
    }

    if (e.shiftKey && !mod && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (selectedIds.length > 0) zoomToSelection();
      else centerArtboardInView();
      return;
    }

    if (mod && (e.key === '=' || e.key === '+')) {
      e.preventDefault();
      stepZoom(1.25);
      return;
    }
    if (mod && e.key === '-') {
      e.preventDefault();
      stepZoom(1 / 1.25);
      return;
    }
    if (mod && e.key === '1') {
      e.preventDefault();
      zoomToActualSize();
      return;
    }
    if (mod && e.key === '0') {
      e.preventDefault();
      zoomToAllObjects();
      return;
    }
    if (mod && e.key === '2') {
      e.preventDefault();
      centerArtboardInView();
      return;
    }
    if (mod && e.key === '3') {
      e.preventDefault();
      zoomToSelection();
      return;
    }

    if (e.key.toLowerCase() === 'd' && e.shiftKey && !mod && !e.altKey) {
      e.preventDefault();
      activeTool = 'dimension';
      dimensionStepHint = 'Toque no 1º ponto';
      renderToolRail();
      syncCanvasAndPanels();
      renderNodeContextBar();
      return;
    }

    if (e.key.toLowerCase() === 'o' && e.shiftKey && !mod && !e.altKey) {
      e.preventDefault();
      activateObjectsOnPathTool();
      return;
    }

    if (e.key.toLowerCase() === 'y' && e.shiftKey && !mod && !e.altKey) {
      e.preventDefault();
      activateSymmetryTool();
      return;
    }

    if (e.key.toLowerCase() === 'n' && e.shiftKey && !mod && !e.altKey) {
      e.preventDefault();
      activeTool = 'pencil';
      renderToolRail();
      syncCanvasAndPanels();
      renderNodeContextBar();
      return;
    }

    const mapped = SHORTCUT_TO_TOOL[e.key.toLowerCase()];
    if (mapped && !mod && !e.shiftKey && !e.altKey) {
      if (textEdit && mapped !== 'text') {
        svgCanvas.flushTypingCommit();
        textEdit = null;
      }
      if (mapped === 'objectCutter') {
        activateObjectCutterTool();
        return;
      }
      if (mapped === 'convert3d') {
        activateConvert3dTool();
        return;
      }
      if (mapped === 'neuralShape') {
        activateNeuralShapeTool();
        return;
      }
      if (activeTool === 'objectCutter') {
        objectCutterSession = null;
        objectCutterAnalysis = null;
      }
      if (activeTool === 'shapeBuilder' && mapped !== 'shapeBuilder') {
        shapeBuilderAnalysis = null;
        shapeBuilderKey = '';
        shapeBuilderDocRef = null;
      }
      if (activeTool === 'blend' && mapped !== 'blend') {
        blendPreview = null;
        blendKey = '';
        blendDocRef = null;
      }
      if (activeTool === 'symmetry' && mapped !== 'symmetry') {
        symmetryActiveHandle = null;
        svgCanvas.setSymmetrySnapGuides([], []);
      }
      if (activeTool === 'envelopeDistort' && mapped !== 'envelopeDistort') {
        envelopePreview = null;
        envelopeKey = '';
        envelopeSelKey = '';
        envelopeDocRef = null;
      }
      if (activeTool === 'pathEraser' && mapped !== 'pathEraser') {
        eraserLastCursorPt = null;
        svgCanvas.setPathEraserOverlay(null);
      }
      if (activeTool === 'livePaint' && mapped !== 'livePaint') {
        svgCanvas.setLivePaintPreviewCells([]);
      }
      activeTool = mapped;
      if (mapped === 'shapeBuilder') {
        refreshShapeBuilderAnalysis(true);
      } else if (mapped === 'blend') {
        refreshBlendPreview(true);
      } else if (mapped === 'envelopeDistort') {
        refreshEnvelopePreview(true);
      }
      renderToolRail();
      syncCanvasAndPanels();
    }
  });

  // Initial theme, layout, universal saved-palette popover, and IndexedDB recovery load
  applyThemeAndDensity();
  installUniversalColorPaletteAccess({ onNotify: notify });
  getHistory(docs[0]);
  syncLayoutShell();
  syncAllViews();

  studioDB
    .getRecovery()
    .then((rec) => {
      if (rec && Array.isArray(rec.docs) && rec.docs.length > 0) {
        docs = rec.docs.map((d) => normalizeLayerTree(d));
        activeDocId = rec.activeDocId || rec.docs[0].id;
        docs.forEach((d) => {
          const hm = new HistoryManager();
          hm.reset(d, 'Sessão recuperada');
          histories.set(d.id, hm);
        });
        syncAllViews();
      }
    })
    .catch(() => {});
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bootstrapStudio);
} else {
  bootstrapStudio();
}
