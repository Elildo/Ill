import { el, svgEl } from '../core/dom.js';
import { createId } from '../core/id.js';
import {
  cloneDeep,
  createDefaultFill,
  createDefaultStroke,
  duplicateObjectTree,
  getCollectDescendants,
  getLightOrigin,
  normalizeLightConfig,
} from '../core/objectManager.js';
import { DIMENSION_PRESETS } from '../document/presets.js';
import {
  DEFAULT_ARTBOARD_CONFIG,
  arrangeArtboardsInDoc,
  createArtboardInDoc,
  deleteArtboardInDoc,
  duplicateArtboardInDoc,
  fitArtboardToArtwork,
  flipArtboardOrientation,
  getArtboardObjects,
  getFirstLayerIdForArtboard,
  moveArtboardInDoc,
  renameArtboardInDoc,
  reorderArtboardInDoc,
  resizeArtboardRectInDoc,
} from '../document/artboardEngine.js';
import { clamp, evalCubicBezier } from '../geometry/math.js';
import {
  LIGHT_LUMINANCE_PRESETS,
  LIGHT_STUDIO_PRESETS,
  canObjectBlockLightByDefault,
  computeEffectiveLightRgb,
  convertObjectsToLightEmitters,
  detectHostEmitterForLight,
  extractArtboardObstacles,
  getBoundEmitterLightsForObject,
  getObjectLightingFlags,
  removeLightEmittersForObjects,
  rgbToHex,
} from '../geometry/lighting2dEngine.js';
import {
  PATHFINDER_EXTRAS,
  PATHFINDER_OPS,
  PATHFINDER_SHAPE_MODES,
  analyzePathfinderSelection,
  executePathfinderOperation,
} from '../geometry/pathfinderEngine.js';
import {
  DEFAULT_DIMENSION_MEASUREMENT,
  DEFAULT_DIMENSION_STYLE,
  DIMENSION_ARROW_TYPES,
  DIMENSION_TYPES,
  DIMENSION_UNITS,
  resolveDimensionGeometry,
  syncDimensionBBox,
} from '../geometry/dimensionEngine.js';
import {
  OOP_ALIGNMENT_MODES,
  OOP_CORNER_MODES,
  OOP_DEFAULT_CONFIG,
  OOP_DISTRIBUTION_MODES,
  OOP_ORIENTATION_MODES,
  OOP_SCALE_CURVES,
  OOP_SPACING_MODES,
  expandObjectsOnPathInDoc,
  removeObjectsOnPathInDoc,
  unlinkObjectsOnPathInstance,
  updateObjectsOnPathInDoc,
} from '../geometry/objectsOnPathEngine.js';
import { canObjectBeConverted3d } from '../geometry/convert3dEngine.js';
import {
  DISPERSION_MAX_LINES,
  DISPERSION_MIN_LINES,
  GLASS_MAX_TEMP_C,
  GLASS_MIN_TEMP_C,
  GLASS_THERMAL_PRESETS,
  INCIDENT_MEDIUM_PRESETS,
  LIQUID_GLASS_PRESETS,
  RAINBOW_MAX_COLORS,
  RAINBOW_MIN_COLORS,
  RAINBOW_SPECTRUM_PRESETS,
  REFRACTION_MAP_PROFILES,
  SNELL_MODES,
  buildGlassLensNormalField,
  buildGlassLensNormalMapDataUrl,
  buildRainbowCssGradient,
  canObjectUseLiquidGlass,
  computeGlassThermalState,
  computeObjectLocalTightBox,
  createLiquidGlassFromPreset,
  deleteCustomLiquidGlassPreset,
  evaluateOpticalEquation,
  exportCustomLiquidGlassPresetsJson,
  exportLiquidGlassConfigPresetJson,
  hasActiveLiquidGlass,
  importCustomLiquidGlassPresets,
  loadCustomLiquidGlassPresets,
  normalizeLiquidGlassConfig,
  saveCustomLiquidGlassPreset,
} from '../geometry/liquidGlassEngine.js';
import { triggerDownload } from '../export/zipExporter.js';
import { hasActiveWaterDrop } from '../geometry/waterDropEngine.js';
import { connectObjectsWithVertexSegments } from '../geometry/objectConnectNN.js';
import { performStrokeAwareBooleanOperation, shouldCutWithStroke } from '../geometry/objectCutterEngine.js';
import { localToWorld, reverseSubpaths } from '../geometry/nodeEngine.js';
import {
  applySvgPathDToObject,
  formatPathDReadable,
  getResolvedSubpaths,
  pathObjectToSvgPath,
  shapeToAnchors,
} from '../geometry/pathParser.js';
import { DEFAULT_ADGS_STOPS, normalizeAdgsConfig, normalizeAdgsStops } from '../adgs/adgsColorField.js';
import { captureAdgsReference } from '../adgs/adgsGeometryAdapter.js';
import { renderAdgsFillData } from '../adgs/adgsRenderer.js';
import {
  STROKE_MARKER_TYPES,
  getTrimmedObjectSubpaths,
  hasActiveStrokeMarkers,
  hasActiveStrokeTrim,
} from '../geometry/strokeEndingsEngine.js';
import { applyStrokeToPathInDoc } from '../geometry/strokeToPathEngine.js';
import {
  BLEND_MODES,
  createMaskGroup,
  deleteObjectsByIds,
  groupObjects,
  releaseMaskGroup,
  setMaskObjectFromChild,
  swapMaskAndContent,
  switchMaskMode,
  ungroupObjects,
} from '../layers/layerEngine.js';
import { createColorPickerPanel } from '../color/colorPickerPanel.js';
import { formatHex } from '../color/colorEngine.js';
import { KNIFE_DRAW_MODES, KNIFE_TARGET_MODES, PEN_DRAW_MODES, resolvePenConfig } from '../tools/toolManager.js';
import { PENCIL_BRUSH_MODES, resolveBrushConfig } from '../tools/brushEngine.js';
import { createRichTextPanelController } from '../typography/richTextPanel.js';
import { createDefaultPatternInstance } from '../pattern/patternEngine.js';
import { renderPatternThumbnailSvg } from '../pattern/svgPatternRenderer.js';
import { buildSvgObjectNode, computeObjectTransformString } from '../renderer/svgObjectNode.js';
import { createStickyObjectPreview } from './objectLivePreview.js';
import { LIQUID_GLASS_RENDERER_OPTIONS } from '../renderer/liquidGlassRendererManager.js';
import { icon } from '../ui/icons.js';
import { bindPanelScrollMemory, preserveScrollDuring, restoreElementScroll } from '../ui/scrollMemory.js';
import { createNodeEditorSectionController } from './nodeEditorPanels.js';
import { buildWaterDropPanel } from './waterDropPanel.js';
import { canObjectUseWaterDrop } from '../geometry/waterDropEngine.js';

export function createPropertiesPanel(callbacks) {
  let state = {
    doc: null,
    activeTool: 'select',
    selectedIds: [],
    selectedVertexIds: [],
    activeVertexId: null,
    selectedSegmentKeys: [],
    nodeMode: 'selectVertex',
    removalMode: 'connect',
    endpointTarget: 'end',
    preserveTangent: true,
    knifeConfig: {
      drawMode: 'free',
      targetMode: 'through',
      ignoreLocked: true,
      showPreview: true,
      multiCutPreview: false,
    },
    knifeStatus: {
      hasPendingStrokes: false,
      strokesCount: 0,
      multipointCount: 0,
      intersectionsCount: 0,
      affectedCount: 0,
    },
    textEdit: null,
    copiedRichStyle: null,
    colorTarget: { kind: 'fill', stopIndex: 0 },
    hexIncludeHash: true,
    liquidGlassRenderer: 'auto',
    liquidGlassActiveBackend: 'webgl2',
    waterDropShowHandles: true,
    hasCopiedWaterDrop: false,
    isMobile: false,
  };

  let strokeEndingsExpanded = true;
  let strokePreviewVisible = true;
  let strokePreviewTheme = 'dark';
  let strokePreviewShowGuides = true;
  let strokePreviewZoom = 1;

  let cat = 'tudo';
  let proportionalScale = true;
  let lgActiveTab = 'material'; // 'geometry' | 'material' | 'lighting' | 'advanced' | 'presets'
  let effectsActiveTab = 'liquidGlass'; // 'liquidGlass' | 'waterDrop' | 'shadows' | 'all'
  let refractionMapViewMode = 'normal'; // 'normal' | 'height' | 'edge'
  let lgClipboard = null;
  let scaleObjectsOnArtResize = true;

  function clonePreviewObjectTree(sourceObj, doc, draftStroke) {
    const previewDoc = {
      ...doc,
      objects: { ...(doc?.objects || {}) },
    };
    const cloneWithPrefix = (obj, strokeOverride = null) => {
      if (!obj) return null;
      const pvId = `prop_pv_${obj.id}`;
      const copy = {
        ...obj,
        id: pvId,
        visible: true,
        transform: { ...(obj.transform || { x: 0, y: 0, width: 100, height: 100 }) },
        fill: obj.fill ? { ...obj.fill } : obj.fill,
        stroke: strokeOverride ? { ...(obj.stroke || {}), ...strokeOverride } : (obj.stroke ? { ...obj.stroke } : obj.stroke),
      };
      if (obj.kind === 'group' && Array.isArray(obj.childIds)) {
        copy.childIds = obj.childIds.map((cid) => {
          const childClone = cloneWithPrefix(doc?.objects?.[cid], null);
          return childClone ? childClone.id : cid;
        });
      }
      previewDoc.objects[pvId] = copy;
      return copy;
    };
    const previewObj = cloneWithPrefix(sourceObj, draftStroke);
    return { previewObj, previewDoc };
  }

  function computePreviewWorldBounds(obj, doc) {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    const expandPt = (pt) => {
      if (!pt || !Number.isFinite(pt.x) || !Number.isFinite(pt.y)) return;
      minX = Math.min(minX, pt.x);
      minY = Math.min(minY, pt.y);
      maxX = Math.max(maxX, pt.x);
      maxY = Math.max(maxY, pt.y);
    };

    const collectSubpathBounds = (targetObj) => {
      const subs = targetObj.kind === 'path'
        ? getResolvedSubpaths(targetObj)
        : targetObj.kind === 'shape'
        ? [{ ...shapeToAnchors(targetObj) }]
        : [];
      subs.forEach((sp) => {
        const anchors = sp.anchors || [];
        if (anchors.length === 0) return;
        const segCount = sp.closed ? anchors.length : anchors.length - 1;
        anchors.forEach((a) => expandPt(localToWorld(targetObj, a)));
        for (let i = 0; i < segCount; i++) {
          const a = anchors[i];
          const b = anchors[(i + 1) % anchors.length];
          if (!a.outHandle && !b.inHandle) continue;
          const p0 = { x: a.x, y: a.y };
          const p1 = a.outHandle ? { x: a.outHandle.x, y: a.outHandle.y } : p0;
          const p2 = b.inHandle ? { x: b.inHandle.x, y: b.inHandle.y } : { x: b.x, y: b.y };
          const p3 = { x: b.x, y: b.y };
          for (let s = 1; s < 8; s++) {
            expandPt(localToWorld(targetObj, evalCubicBezier(p0, p1, p2, p3, s / 8)));
          }
        }
      });
    };

    const collectBoxCorners = (targetObj) => {
      const w = targetObj?.transform?.width || 0;
      const h = targetObj?.transform?.height || 0;
      [
        { x: 0, y: 0 },
        { x: w, y: 0 },
        { x: w, y: h },
        { x: 0, y: h },
      ].forEach((corner) => expandPt(localToWorld(targetObj, corner)));
    };

    if (obj.kind === 'shape' || obj.kind === 'path') {
      collectSubpathBounds(obj);
    } else if (obj.kind === 'group' && Array.isArray(obj.childIds)) {
      obj.childIds.forEach((cid) => {
        const child = doc?.objects?.[cid];
        if (!child) return;
        const b = computePreviewWorldBounds(child, doc);
        expandPt({ x: b.baseMinX, y: b.baseMinY });
        expandPt({ x: b.baseMaxX, y: b.baseMaxY });
      });
    }
    if (!Number.isFinite(minX)) {
      collectBoxCorners(obj);
    }
    if (!Number.isFinite(minX)) {
      minX = 0; minY = 0; maxX = 100; maxY = 100;
    }

    const baseMinX = minX;
    const baseMinY = minY;
    const baseMaxX = maxX;
    const baseMaxY = maxY;
    const baseSpan = Math.max(baseMaxX - baseMinX, baseMaxY - baseMinY, 12);
    const sw = Math.max(0, Number(obj.stroke?.width) || 0);
    const markerPadFactor = hasActiveStrokeMarkers(obj.stroke) && sw > 0
      ? Math.max(1, Number(obj.stroke?.markerScale) || 1) * 3.8
      : 0.75;
    const pad = Math.max(baseSpan * 0.14, sw * markerPadFactor + 6, 12);

    return {
      minX: baseMinX - pad,
      minY: baseMinY - pad,
      maxX: baseMaxX + pad,
      maxY: baseMaxY + pad,
      baseMinX,
      baseMinY,
      baseMaxX,
      baseMaxY,
    };
  }

  function buildStrokeObjectPreviewSvg(primary, doc, draftStroke, opts = {}) {
    const { previewObj, previewDoc } = clonePreviewObjectTree(primary, doc, draftStroke);
    const bounds = computePreviewWorldBounds(previewObj, previewDoc);
    let vbW = Math.max(24, bounds.maxX - bounds.minX);
    let vbH = Math.max(24, bounds.maxY - bounds.minY);
    let cx = (bounds.minX + bounds.maxX) / 2;
    let cy = (bounds.minY + bounds.maxY) / 2;

    const zoom = Number(opts.zoom || 1);
    if (zoom > 1.05) {
      vbW /= zoom;
      vbH /= zoom;
    }
    const vbX = cx - vbW / 2;
    const vbY = cy - vbH / 2;
    const vbSpan = Math.max(vbW, vbH, 24);
    const isLight = opts.theme === 'light';

    const svg = svgEl('svg', {
      viewBox: `${vbX.toFixed(2)} ${vbY.toFixed(2)} ${vbW.toFixed(2)} ${vbH.toFixed(2)}`,
      width: '100%',
      height: '100%',
      preserveAspectRatio: 'xMidYMid meet',
      'data-stroke-object-preview-svg': 'true',
      'data-preview-obj-id': previewObj.id,
      style: { pointerEvents: 'none', overflow: 'visible' },
    });

    const isVector = previewObj.kind === 'shape' || previewObj.kind === 'path';
    const hasInvisiblePaint =
      isVector &&
      (previewObj.fill?.type === 'none' || (previewObj.fill?.opacity ?? 1) <= 0.01) &&
      ((previewObj.stroke?.width || 0) <= 0 || (previewObj.stroke?.opacity ?? 1) <= 0.01);

    if (isVector && opts.showGuides && (hasActiveStrokeTrim(previewObj.stroke) || hasInvisiblePaint)) {
      const fullD = pathObjectToSvgPath(previewObj);
      if (fullD) {
        const ghostW = Math.max(vbSpan * 0.006, 0.75);
        svg.appendChild(
          svgEl('g', { transform: computeObjectTransformString(previewObj), opacity: hasInvisiblePaint ? '0.45' : '0.32' }, [
            svgEl('path', {
              d: fullD,
              fill: 'none',
              stroke: isLight ? '#475569' : '#cbd5e1',
              'stroke-width': ghostW.toFixed(2),
              'stroke-dasharray': `${(ghostW * 3).toFixed(2)} ${(ghostW * 2.5).toFixed(2)}`,
              'stroke-linecap': 'round',
            }),
          ])
        );
      }
    }

    const objNode = buildSvgObjectNode(previewObj, previewDoc, {}, { lowComplexity: false });
    if (objNode) {
      objNode.style.pointerEvents = 'none';
      objNode.style.cursor = 'default';
      svg.appendChild(objNode);
    }

    if (isVector && opts.showGuides) {
      const activeSubs = getTrimmedObjectSubpaths(previewObj);
      const firstSp = activeSubs[0];
      const lastSp = activeSubs[activeSubs.length - 1];
      const startLocal = firstSp?.anchors?.[0] || null;
      const endLocal = lastSp?.anchors?.length
        ? (lastSp.closed ? lastSp.anchors[0] : lastSp.anchors[lastSp.anchors.length - 1])
        : null;
      const startPt = startLocal ? localToWorld(previewObj, startLocal) : null;
      const endPt = endLocal ? localToWorld(previewObj, endLocal) : null;
      const pinR = Math.max(vbSpan * 0.022, 1.8);
      const pinStroke = Math.max(vbSpan * 0.008, 0.65);
      const ringFill = isLight ? '#ffffff' : '#0f172a';
      const coincident = Boolean(
        startPt &&
        endPt &&
        Math.hypot(endPt.x - startPt.x, endPt.y - startPt.y) < pinR * 0.65
      );

      if (endPt) {
        svg.appendChild(
          svgEl('circle', {
            cx: endPt.x.toFixed(2),
            cy: endPt.y.toFixed(2),
            r: (coincident ? pinR * 1.45 : pinR).toFixed(2),
            fill: coincident ? 'none' : '#38BDF8',
            stroke: coincident ? '#38BDF8' : ringFill,
            'stroke-width': (coincident ? pinStroke * 1.3 : pinStroke).toFixed(2),
            'data-preview-pin': 'end',
          })
        );
      }
      if (startPt) {
        svg.appendChild(
          svgEl('circle', {
            cx: startPt.x.toFixed(2),
            cy: startPt.y.toFixed(2),
            r: pinR.toFixed(2),
            fill: '#10B981',
            stroke: ringFill,
            'stroke-width': pinStroke.toFixed(2),
            'data-preview-pin': 'start',
          })
        );
      }
    }

    return svg;
  }

  const nodeCtrl = createNodeEditorSectionController({
    ...callbacks,
    onRerender: () => render(),
  });

  const richTextCtrl = createRichTextPanelController({
    ...callbacks,
    onUpdateTextObject: (updater, label) => updateSelected(updater, label),
    onRerender: () => render(),
  });

  const colorPickerCtrl = createColorPickerPanel({
    onApplyColor: (rgba, opts) => callbacks.onApplyColor?.(rgba, opts),
    onChangeColorTarget: (target) => callbacks.onChangeColorTarget?.(target),
    onSwapFillStroke: () => callbacks.onSwapFillStroke?.(),
    onActivateEyedropper: () => callbacks.onActivateEyedropper?.(),
    onToggleHexHash: (v) => callbacks.onToggleHexHash?.(v),
    onExtractPalette: (opts) => callbacks.onExtractPalette?.(opts),
    onOpenColorIdentify: () => callbacks.onOpenColorIdentify?.(),
    onNotify: (msg, kind) => callbacks.onNotify?.(msg, kind),
  });

  const root = el('div', { style: { display: 'flex', flexDirection: 'column', height: '100%', fontSize: '12px' } });
  const catBar = el('div', { className: 'tab-strip' });
  const stickyPreview = createStickyObjectPreview();
  const body = el('div', { className: 'panel-scroll' });
  let lastScrollKey = 'props:doc:base';
  bindPanelScrollMemory(body, lastScrollKey, { restore: false });

  function getBodyScrollKey() {
    if (!state.doc || state.selectedIds.length === 0) {
      const toolKey = state.activeTool === 'pen' || state.activeTool === 'light2d' || state.activeTool === 'knife' || state.activeTool === 'waterDrop' ? state.activeTool : 'base';
      return `props:doc:${toolKey}`;
    }
    return `props:sel:${cat}`;
  }

  function renderWaterDropSection(primaryObj = null) {
    return buildWaterDropPanel({
      obj: primaryObj,
      selectedIds: state.selectedIds,
      doc: state.doc,
      hasCopiedWaterDrop: Boolean(state.hasCopiedWaterDrop),
      showHandles: state.waterDropShowHandles !== false,
      onApplyWaterDrop: (cfg) => callbacks.onApplyWaterDrop?.(cfg),
      onUpdateWaterDrop: (patch, commit = true, label = 'Water Drop') =>
        callbacks.onUpdateWaterDrop?.(patch, commit, label),
      onRemoveWaterDrop: () => callbacks.onRemoveWaterDrop?.(),
      onResetWaterDrop: () => callbacks.onResetWaterDrop?.(),
      onCopyWaterDrop: () => callbacks.onCopyWaterDrop?.(),
      onPasteWaterDrop: () => callbacks.onPasteWaterDrop?.(),
      onDuplicateWaterDrop: () => callbacks.onDuplicateWaterDrop?.(),
      onToggleHandles: (next) => callbacks.onToggleWaterDropHandles?.(next),
      onNotify: callbacks.onNotify,
    });
  }

  root.append(catBar, stickyPreview.el, body);

  function commitEnter(inputEl) {
    inputEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') inputEl.blur();
    });
    return inputEl;
  }

  let pathDWorldCoords = false;

  function updateSelected(updater, label) {
    callbacks.onClearLivePreview?.(false);
    const next = cloneDeep(state.doc);
    state.selectedIds.forEach((id) => {
      const o = next.objects[id];
      if (!o) return;
      if (!o.fill) o.fill = createDefaultFill('#38BDF8', 'none');
      if (!o.stroke) o.stroke = createDefaultStroke('#000000', 0);
      if (!Array.isArray(o.effects)) o.effects = [];
      updater(o);
    });
    callbacks.onCommitDoc(next, label);
  }

  function previewSelected(updater) {
    if (!state.doc || !callbacks.onLivePreview) return;
    const liveObjects = {};
    let any = false;
    state.selectedIds.forEach((id) => {
      const base = state.doc.objects[id];
      if (!base) return;
      const cloned = cloneDeep(base);
      updater(cloned);
      liveObjects[id] = cloned;
      any = true;
    });
    if (any) callbacks.onLivePreview({ liveObjects });
  }

  function getActiveArt() {
    return state.doc.artboards.find((a) => a.id === state.doc.activeArtboardId) ?? state.doc.artboards[0];
  }

  function alignSelection(mode) {
    const selectedObjs = state.selectedIds.map((id) => state.doc.objects[id]).filter(Boolean);
    if (selectedObjs.length === 0) return;
    const activeArt = getActiveArt();
    const next = cloneDeep(state.doc);
    const objs = state.selectedIds.map((id) => next.objects[id]).filter(Boolean);
    const refBox =
      objs.length === 1
        ? {
            minX: activeArt.x,
            maxX: activeArt.x + activeArt.width,
            minY: activeArt.y,
            maxY: activeArt.y + activeArt.height,
          }
        : {
            minX: Math.min(...objs.map((o) => o.transform.x)),
            maxX: Math.max(...objs.map((o) => o.transform.x + o.transform.width)),
            minY: Math.min(...objs.map((o) => o.transform.y)),
            maxY: Math.max(...objs.map((o) => o.transform.y + o.transform.height)),
          };

    objs.forEach((o) => {
      if (mode === 'left') o.transform.x = refBox.minX;
      if (mode === 'centerX') o.transform.x = (refBox.minX + refBox.maxX) / 2 - o.transform.width / 2;
      if (mode === 'right') o.transform.x = refBox.maxX - o.transform.width;
      if (mode === 'top') o.transform.y = refBox.minY;
      if (mode === 'centerY') o.transform.y = (refBox.minY + refBox.maxY) / 2 - o.transform.height / 2;
      if (mode === 'bottom') o.transform.y = refBox.maxY - o.transform.height;
    });
    callbacks.onCommitDoc(next, 'Alinhar objetos');
  }

  function distributeSelection(axis) {
    const selectedObjs = state.selectedIds.map((id) => state.doc.objects[id]).filter(Boolean);
    if (selectedObjs.length < 3) {
      callbacks.onNotify('Selecione 3 ou mais objetos para distribuir.', 'warning');
      return;
    }
    const next = cloneDeep(state.doc);
    const objs = state.selectedIds
      .map((id) => next.objects[id])
      .filter(Boolean)
      .sort((a, b) => (axis === 'x' ? a.transform.x - b.transform.x : a.transform.y - b.transform.y));
    const first = objs[0];
    const last = objs[objs.length - 1];
    const span = axis === 'x' ? last.transform.x - first.transform.x : last.transform.y - first.transform.y;
    objs.forEach((o, i) => {
      const pos = (axis === 'x' ? first.transform.x : first.transform.y) + (span * i) / (objs.length - 1);
      if (axis === 'x') o.transform.x = pos;
      else o.transform.y = pos;
    });
    callbacks.onCommitDoc(next, 'Distribuir objetos');
  }

  function changeOrder(primary, action) {
    const next = cloneDeep(state.doc);
    const layer = next.layers.find((l) => l.id === primary.layerId);
    if (!layer) return;
    const idx = layer.objectIds.indexOf(primary.id);
    if (idx < 0) return;
    layer.objectIds.splice(idx, 1);
    if (action === 'front') layer.objectIds.push(primary.id);
    else if (action === 'back') layer.objectIds.unshift(primary.id);
    else if (action === 'forward') layer.objectIds.splice(Math.min(layer.objectIds.length, idx + 1), 0, primary.id);
    else layer.objectIds.splice(Math.max(0, idx - 1), 0, primary.id);
    callbacks.onCommitDoc(next, 'Alterar ordem de empilhamento');
  }

  function runBoolean(op) {
    const res = executePathfinderOperation(state.doc, state.selectedIds, op, state.pathfinderConfig);
    if (!res.ok) {
      callbacks.onNotify?.(res.message || 'A operação Pathfinder resultou em geometria vazia.', 'warning');
      return;
    }
    callbacks.onCommitDoc(res.nextDoc, `Pathfinder: ${res.label}`);
    if (res.selectedIds && res.selectedIds.length > 0) {
      callbacks.onSelectIds(res.selectedIds);
    }
    if (res.message) callbacks.onNotify?.(res.message, 'success');
  }

  function convertShapeToPath(shape) {
    const next = cloneDeep(state.doc);
    const { anchors, closed } = shapeToAnchors(shape);
    next.objects[shape.id] = {
      ...cloneDeep(shape),
      kind: 'path',
      anchors,
      closed,
    };
    callbacks.onCommitDoc(next, 'Converter forma em caminho');
  }

  function renderKnifeSection() {
    const cfg = state.knifeConfig || {
      drawMode: 'free',
      targetMode: 'through',
      ignoreLocked: true,
      showPreview: true,
      multiCutPreview: false,
    };
    const st = state.knifeStatus || {
      hasPendingStrokes: false,
      strokesCount: 0,
      multipointCount: 0,
      intersectionsCount: 0,
      affectedCount: 0,
    };

    const knifeSec = el('div', { className: 'panel-section' });
    knifeSec.appendChild(
      el('div', { className: 'panel-title' }, [
        el('span', { style: { display: 'inline-flex', alignItems: 'center', gap: '6px' } }, [
          icon('knife', 14),
          'Estilete (Corte Vetorial)',
        ]),
        st.intersectionsCount > 0
          ? el('span', { className: 'knife-status-badge font-mono-num' }, `${st.intersectionsCount} corte(s)`)
          : null,
      ].filter(Boolean))
    );

    knifeSec.appendChild(
      el(
        'div',
        { className: 'grid-3' },
        KNIFE_DRAW_MODES.map((m) =>
          el(
            'button',
            {
              className: `studio-btn ${cfg.drawMode === m.id ? 'active' : 'outline'}`,
              style: { padding: '6px 4px', fontSize: '11px' },
              title: m.label,
              onClick: () => callbacks.onUpdateKnifeConfig?.({ drawMode: m.id }),
            },
            [icon(m.icon, 13), m.shortLabel]
          )
        )
      )
    );

    const targetSel = el(
      'select',
      {
        className: 'studio-input',
        onChange: (e) => callbacks.onUpdateKnifeConfig?.({ targetMode: e.target.value }),
      },
      KNIFE_TARGET_MODES.map((t) => el('option', { value: t.id }, t.label))
    );
    targetSel.value = cfg.targetMode || 'through';
    knifeSec.appendChild(el('label', { className: 'field-label' }, ['Objetos afetados', targetSel]));

    knifeSec.append(
      el('label', { className: 'checkbox-row' }, [
        el('input', {
          type: 'checkbox',
          checked: Boolean(cfg.ignoreLocked),
          onChange: (e) => callbacks.onUpdateKnifeConfig?.({ ignoreLocked: e.target.checked }),
        }),
        'Ignorar bloqueados',
      ]),
      el('label', { className: 'checkbox-row' }, [
        el('input', {
          type: 'checkbox',
          checked: Boolean(cfg.showPreview),
          onChange: (e) => callbacks.onUpdateKnifeConfig?.({ showPreview: e.target.checked }),
        }),
        'Pré-visualizar cortes em tempo real',
      ]),
      el('label', { className: 'checkbox-row' }, [
        el('input', {
          type: 'checkbox',
          checked: Boolean(cfg.multiCutPreview),
          onChange: (e) => callbacks.onUpdateKnifeConfig?.({ multiCutPreview: e.target.checked }),
        }),
        'Modo multi-corte (acumular traços)',
      ])
    );

    const hasAnyWork = st.hasPendingStrokes || st.strokesCount > 0 || st.multipointCount > 0;
    const canConfirm = st.strokesCount > 0 || st.multipointCount >= 2;
    knifeSec.appendChild(
      el('div', { className: 'grid-2', style: { marginTop: '4px' } }, [
        el(
          'button',
          {
            className: 'studio-btn primary',
            disabled: !canConfirm,
            onClick: () => callbacks.onConfirmKnife?.(),
          },
          [icon('check', 14), 'Confirmar Corte']
        ),
        el(
          'button',
          {
            className: 'studio-btn danger',
            disabled: !hasAnyWork,
            onClick: () => callbacks.onCancelKnife?.(),
          },
          [icon('close', 14), 'Cancelar']
        ),
      ])
    );

    return knifeSec;
  }

  function renderArtboardManagerSection() {
    const doc = state.doc;
    const activeArt = getActiveArt();
    const cfg = state.artboardConfig || DEFAULT_ARTBOARD_CONFIG;
    const updateCfg = (patch) => {
      const nextCfg = { ...cfg, ...patch };
      if (callbacks.onArtboardConfigChange) {
        callbacks.onArtboardConfigChange(nextCfg);
      } else {
        state.artboardConfig = nextCfg;
        if (typeof patch.scaleObjectsOnResize === 'boolean') {
          scaleObjectsOnArtResize = patch.scaleObjectsOnResize;
        }
        render();
      }
    };
    const scaleObjs = Boolean(cfg.scaleObjectsOnResize);
    const moveObjs = cfg.moveObjectsWithArtboard !== false;
    const dupWithObjs = cfg.duplicateWithObjects !== false;

    const artSec = el('div', { className: 'panel-section art-panel-section' });
    const artIndex = Math.max(0, doc.artboards.findIndex((a) => a.id === activeArt.id));
    artSec.appendChild(
      el('div', { className: 'panel-title', style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between' } }, [
        el('span', {}, `Prancheta Ativa · ${String(artIndex + 1).padStart(2, '0')}`),
        el('span', { className: 'font-mono-num', style: { fontSize: '10px', color: 'var(--text-tertiary)' } }, `${doc.artboards.length} no doc`),
      ])
    );

    const nameInput = commitEnter(
      el('input', {
        type: 'text',
        className: 'studio-input',
        value: activeArt.name,
        onChange: (e) => {
          const next = renameArtboardInDoc(doc, activeArt.id, e.target.value);
          if (next !== doc) callbacks.onCommitDoc(next, 'Renomear prancheta');
        },
      })
    );
    artSec.appendChild(el('label', { className: 'field-label' }, ['Nome', nameInput]));

    const coordsGrid = el('div', { className: 'grid-2' }, [
      el('label', { className: 'field-label' }, [
        'X',
        commitEnter(
          el('input', {
            type: 'number',
            className: 'studio-input font-mono-num',
            value: Math.round(activeArt.x),
            onChange: (e) => {
              const x = Number(e.target.value) || 0;
              callbacks.onCommitDoc(
                moveArtboardInDoc(doc, activeArt.id, x, activeArt.y, { moveObjects: moveObjs }),
                'Posição prancheta'
              );
            },
          })
        ),
      ]),
      el('label', { className: 'field-label' }, [
        'Y',
        commitEnter(
          el('input', {
            type: 'number',
            className: 'studio-input font-mono-num',
            value: Math.round(activeArt.y),
            onChange: (e) => {
              const y = Number(e.target.value) || 0;
              callbacks.onCommitDoc(
                moveArtboardInDoc(doc, activeArt.id, activeArt.x, y, { moveObjects: moveObjs }),
                'Posição prancheta'
              );
            },
          })
        ),
      ]),
      el('label', { className: 'field-label' }, [
        'Largura',
        commitEnter(
          el('input', {
            type: 'number',
            min: '32',
            className: 'studio-input font-mono-num',
            value: Math.round(activeArt.width),
            onChange: (e) => {
              const w = Math.max(32, Number(e.target.value) || 100);
              const h = cfg.lockAspectRatio && activeArt.width > 0
                ? Math.max(32, Math.round((w * activeArt.height) / activeArt.width))
                : activeArt.height;
              callbacks.onCommitDoc(
                resizeArtboardRectInDoc(doc, activeArt.id, { x: activeArt.x, y: activeArt.y, width: w, height: h }, { scaleObjects: scaleObjs }),
                'Redimensionar prancheta'
              );
            },
          })
        ),
      ]),
      el('label', { className: 'field-label' }, [
        'Altura',
        commitEnter(
          el('input', {
            type: 'number',
            min: '32',
            className: 'studio-input font-mono-num',
            value: Math.round(activeArt.height),
            onChange: (e) => {
              const h = Math.max(32, Number(e.target.value) || 100);
              const w = cfg.lockAspectRatio && activeArt.height > 0
                ? Math.max(32, Math.round((h * activeArt.width) / activeArt.height))
                : activeArt.width;
              callbacks.onCommitDoc(
                resizeArtboardRectInDoc(doc, activeArt.id, { x: activeArt.x, y: activeArt.y, width: w, height: h }, { scaleObjects: scaleObjs }),
                'Redimensionar prancheta'
              );
            },
          })
        ),
      ]),
    ]);
    artSec.appendChild(coordsGrid);

    artSec.appendChild(
      el('div', { style: { display: 'flex', gap: '6px' } }, [
        el(
          'button',
          {
            className: 'studio-btn',
            style: { flex: '1' },
            'data-active': String(Boolean(cfg.lockAspectRatio)),
            title: 'Travar proporção ao alterar largura/altura ou redimensionar no canvas',
            onClick: () => updateCfg({ lockAspectRatio: !cfg.lockAspectRatio }),
          },
          [icon(cfg.lockAspectRatio ? 'lock' : 'unlock', 13), 'Proporção']
        ),
        el(
          'button',
          {
            className: 'studio-btn',
            style: { flex: '1' },
            title: 'Inverter largura e altura (Retrato ↔ Paisagem)',
            onClick: () => {
              callbacks.onCommitDoc(
                flipArtboardOrientation(doc, activeArt.id, { scaleObjects: scaleObjs }),
                'Inverter orientação da prancheta'
              );
            },
          },
          [icon('swap', 13), activeArt.width >= activeArt.height ? 'Retrato' : 'Paisagem']
        ),
      ])
    );

    const presetCats = new Map();
    DIMENSION_PRESETS.forEach((p) => {
      const c = p.category || 'Outros';
      if (!presetCats.has(c)) presetCats.set(c, []);
      presetCats.get(c).push(p);
    });
    const presetSel = el(
      'select',
      {
        className: 'studio-input',
        onChange: (e) => {
          const preset = DIMENSION_PRESETS.find((p) => p.id === e.target.value);
          e.target.value = '';
          if (!preset) return;
          callbacks.onCommitDoc(
            resizeArtboardRectInDoc(
              doc,
              activeArt.id,
              { x: activeArt.x, y: activeArt.y, width: preset.width, height: preset.height },
              { scaleObjects: scaleObjs }
            ),
            `Dimensão: ${preset.label}`
          );
        },
      },
      [
        el('option', { value: '' }, 'Aplicar dimensão predefinida…'),
        ...Array.from(presetCats.entries()).map(([catName, items]) =>
          el(
            'optgroup',
            { label: catName },
            items.map((p) => el('option', { value: p.id }, p.label))
          )
        ),
      ]
    );
    presetSel.value = '';
    artSec.appendChild(el('label', { className: 'field-label' }, ['Predefinição de dimensão', presetSel]));

    const bgSwatches = ['#1E2028', '#FFFFFF', '#0F172A', '#F1F5F9', '#000000'];
    const bgColorInput = el('input', {
      type: 'color',
      value: activeArt.background,
      style: { width: '28px', height: '28px', border: 'none', background: 'transparent', cursor: 'pointer', padding: '0' },
      onChange: (e) => {
        const next = cloneDeep(doc);
        const a = next.artboards.find((i) => i.id === activeArt.id);
        if (a) a.background = e.target.value;
        callbacks.onCommitDoc(next, 'Alterar fundo da prancheta');
      },
    });
    artSec.appendChild(
      el('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' } }, [
        el('span', { style: { fontSize: '12px', color: 'var(--text-secondary)' } }, 'Fundo'),
        el('div', { style: { display: 'flex', alignItems: 'center', gap: '4px' } }, [
          ...bgSwatches.map((hex) =>
            el('button', {
              className: 'art-bg-swatch',
              title: hex,
              'data-active': String((activeArt.background || '').toUpperCase() === hex.toUpperCase()),
              style: { background: hex },
              onClick: () => {
                const next = cloneDeep(doc);
                const a = next.artboards.find((i) => i.id === activeArt.id);
                if (a) a.background = hex;
                callbacks.onCommitDoc(next, 'Alterar fundo da prancheta');
              },
            })
          ),
          bgColorInput,
        ]),
      ])
    );

    // Behavior toggles
    const optsBox = el('div', { className: 'art-panel-toggles' }, [
      el('label', { className: 'checkbox-row' }, [
        el('input', {
          type: 'checkbox',
          checked: moveObjs,
          onChange: (e) => updateCfg({ moveObjectsWithArtboard: e.target.checked }),
        }),
        'Mover objetos junto com a prancheta',
      ]),
      el('label', { className: 'checkbox-row' }, [
        el('input', {
          type: 'checkbox',
          checked: scaleObjs,
          onChange: (e) => updateCfg({ scaleObjectsOnResize: e.target.checked }),
        }),
        'Escalar objetos proporcionalmente',
      ]),
      el('label', { className: 'checkbox-row' }, [
        el('input', {
          type: 'checkbox',
          checked: dupWithObjs,
          onChange: (e) => updateCfg({ duplicateWithObjects: e.target.checked }),
        }),
        'Duplicar prancheta com conteúdo',
      ]),
      el('label', { className: 'checkbox-row' }, [
        el('input', {
          type: 'checkbox',
          checked: cfg.showCenterGuides !== false,
          onChange: (e) => updateCfg({ showCenterGuides: e.target.checked }),
        }),
        'Mostrar guias centrais ao editar',
      ]),
    ]);
    artSec.appendChild(optsBox);

    // Fit to artwork with padding
    const fitPadInput = commitEnter(
      el('input', {
        type: 'number',
        min: '0',
        max: '500',
        className: 'studio-input font-mono-num',
        style: { width: '62px', textAlign: 'center' },
        title: 'Margem interna (px) ao ajustar ao conteúdo',
        value: cfg.fitPadding ?? 40,
        onChange: (e) => updateCfg({ fitPadding: Math.max(0, Math.min(500, Number(e.target.value) || 0)) }),
      })
    );
    artSec.appendChild(
      el('div', { style: { display: 'flex', alignItems: 'center', gap: '6px' } }, [
        el(
          'button',
          {
            className: 'studio-btn',
            style: { flex: '1' },
            title: 'Ajustar limites da prancheta ao redor dos objetos visíveis',
            onClick: () => {
              const fitted = fitArtboardToArtwork(doc, activeArt.id, { padding: cfg.fitPadding ?? 40 });
              if (!fitted) {
                callbacks.onNotify?.('Nenhum objeto visível nesta prancheta para ajustar.', 'info');
                return;
              }
              callbacks.onCommitDoc(fitted, 'Ajustar prancheta ao conteúdo');
            },
          },
          [icon('focus', 14), 'Ajustar ao conteúdo']
        ),
        fitPadInput,
      ])
    );

    // Primary CRUD buttons
    const artBtns = el('div', { style: { display: 'flex', gap: '6px', paddingTop: '2px' } }, [
      el(
        'button',
        {
          className: 'studio-btn primary',
          style: { flex: '1' },
          onClick: () => {
            const res = createArtboardInDoc(doc, { spacing: cfg.arrangeSpacing ?? 100 });
            callbacks.onCommitDoc(res.nextDoc, 'Nova prancheta');
          },
        },
        [icon('plus', 14), 'Nova']
      ),
      el(
        'button',
        {
          className: 'studio-btn',
          style: { flex: '1' },
          onClick: () => {
            const res = duplicateArtboardInDoc(doc, activeArt.id, {
              withObjects: dupWithObjs,
              spacing: cfg.arrangeSpacing ?? 100,
            });
            callbacks.onCommitDoc(res.nextDoc, 'Duplicar prancheta');
          },
        },
        [icon('copy', 14), 'Duplicar']
      ),
    ]);

    if (doc.artboards.length > 1) {
      artBtns.appendChild(
        el(
          'button',
          {
            className: 'studio-btn danger',
            title: 'Excluir prancheta ativa',
            onClick: () => {
              const next = deleteArtboardInDoc(doc, activeArt.id);
              if (next) callbacks.onCommitDoc(next, 'Excluir prancheta');
            },
          },
          icon('trash', 14)
        )
      );
    }
    artSec.appendChild(artBtns);

    // Arrange + Artboards list when multiple artboards exist (or always show list for clarity)
    if (doc.artboards.length > 1) {
      const gapInput = commitEnter(
        el('input', {
          type: 'number',
          min: '0',
          max: '1000',
          className: 'studio-input font-mono-num',
          style: { width: '58px', textAlign: 'center' },
          title: 'Espaçamento entre pranchetas (px)',
          value: cfg.arrangeSpacing ?? 100,
          onChange: (e) => updateCfg({ arrangeSpacing: Math.max(0, Math.min(1000, Number(e.target.value) || 0)) }),
        })
      );
      artSec.appendChild(
        el('div', { className: 'art-arrange-row' }, [
          el('span', { style: { fontSize: '11px', color: 'var(--text-secondary)' } }, 'Organizar'),
          el(
            'button',
            {
              className: 'studio-btn',
              style: { padding: '4px 7px', fontSize: '11px' },
              onClick: () =>
                callbacks.onCommitDoc(
                  arrangeArtboardsInDoc(doc, { layout: 'row', spacing: cfg.arrangeSpacing ?? 100, moveObjects: moveObjs }),
                  'Organizar pranchetas em linha'
                ),
            },
            'Linha'
          ),
          el(
            'button',
            {
              className: 'studio-btn',
              style: { padding: '4px 7px', fontSize: '11px' },
              onClick: () =>
                callbacks.onCommitDoc(
                  arrangeArtboardsInDoc(doc, { layout: 'column', spacing: cfg.arrangeSpacing ?? 100, moveObjects: moveObjs }),
                  'Organizar pranchetas em coluna'
                ),
            },
            'Coluna'
          ),
          el(
            'button',
            {
              className: 'studio-btn',
              style: { padding: '4px 7px', fontSize: '11px' },
              onClick: () =>
                callbacks.onCommitDoc(
                  arrangeArtboardsInDoc(doc, { layout: 'grid', spacing: cfg.arrangeSpacing ?? 100, moveObjects: moveObjs }),
                  'Organizar pranchetas em grade'
                ),
            },
            'Grade'
          ),
          gapInput,
        ])
      );
    }

    // Artboards list
    const listWrap = el('div', { className: 'art-list' });
    doc.artboards.forEach((art, idx) => {
      const isAct = art.id === activeArt.id;
      const objCount = getArtboardObjects(doc, art.id).filter((o) => o.kind !== 'group').length;
      const row = el(
        'div',
        {
          className: 'art-list-row',
          'data-active': String(isAct),
          onClick: () => {
            if (!isAct) {
              const next = cloneDeep(doc);
              next.activeArtboardId = art.id;
              const lyrId = getFirstLayerIdForArtboard(next, art.id);
              if (lyrId) next.activeLayerId = lyrId;
              callbacks.onCommitDoc(next, 'Selecionar prancheta ativa');
            }
          },
        },
        [
          el('span', { className: 'art-list-idx font-mono-num' }, String(idx + 1).padStart(2, '0')),
          el('div', { className: 'art-list-meta' }, [
            el('div', { className: 'art-list-name' }, art.name),
            el('div', { className: 'art-list-sub font-mono-num' }, `${Math.round(art.width)}×${Math.round(art.height)} · ${objCount} obj.`),
          ]),
          el('div', { className: 'art-list-actions' }, [
            el(
              'button',
              {
                className: 'icon-btn',
                title: 'Focar na tela',
                onClick: (e) => {
                  e.stopPropagation();
                  callbacks.onZoomToArtboard?.(art.id);
                },
              },
              icon('focus', 12)
            ),
            doc.artboards.length > 1 && idx > 0
              ? el(
                  'button',
                  {
                    className: 'icon-btn',
                    title: 'Subir ordem',
                    onClick: (e) => {
                      e.stopPropagation();
                      callbacks.onCommitDoc(reorderArtboardInDoc(doc, art.id, 'up'), 'Reordenar pranchetas');
                    },
                  },
                  icon('arrowUp', 12)
                )
              : null,
            doc.artboards.length > 1 && idx < doc.artboards.length - 1
              ? el(
                  'button',
                  {
                    className: 'icon-btn',
                    title: 'Descer ordem',
                    onClick: (e) => {
                      e.stopPropagation();
                      callbacks.onCommitDoc(reorderArtboardInDoc(doc, art.id, 'down'), 'Reordenar pranchetas');
                    },
                  },
                  icon('arrowDown', 12)
                )
              : null,
          ]),
        ]
      );
      listWrap.appendChild(row);
    });
    artSec.appendChild(el('div', { className: 'field-label', style: { gap: '6px' } }, [
      el('span', {}, 'Todas as pranchetas'),
      listWrap,
    ]));

    return artSec;
  }

  function renderNoSelection() {
    catBar.classList.add('hidden');
    body.innerHTML = '';

    if (state.activeTool === 'knife') {
      body.appendChild(renderKnifeSection());
    }
    if (state.activeTool === 'waterDrop') {
      body.appendChild(renderWaterDropSection(null));
    }

    const doc = state.doc;
    body.appendChild(renderArtboardManagerSection());

    if (state.activeTool === 'pen' || state.activeTool === 'segmentPen') {
      const pCfg = resolvePenConfig(doc, state.activeTool);
      const commitPenPatch = (patch, label = 'Configurar Caneta') => {
        const next = cloneDeep(doc);
        next.penConfig = { ...resolvePenConfig(next, state.activeTool), ...patch };
        callbacks.onCommitDoc(next, label);
      };

      const penToolSec = el('div', { className: 'panel-section' });
      penToolSec.appendChild(
        el(
          'div',
          { className: 'panel-title' },
          pCfg.isSegmentTool ? 'Caneta de Segmentos e Contornos' : 'Caneta Vetorial'
        )
      );

      const modeList = pCfg.isSegmentTool
        ? PEN_DRAW_MODES.filter((m) => m.id !== 'bezier')
        : PEN_DRAW_MODES;

      const modeGrid = el('div', {
        style: {
          display: 'grid',
          gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
          gap: '6px',
          marginBottom: '8px',
        },
      });
      modeList.forEach((m) => {
        const active = pCfg.effectiveDrawMode === m.id;
        modeGrid.appendChild(
          el(
            'button',
            {
              className: 'studio-btn',
              'data-pen-panel-mode': m.id,
              'data-active': String(active),
              style: {
                justifyContent: 'flex-start',
                gap: '6px',
                fontSize: '11px',
                padding: '6px 8px',
                borderColor: active ? 'var(--accent-primary)' : undefined,
                background: active ? 'var(--accent-soft)' : undefined,
                color: active ? 'var(--accent-bright)' : undefined,
              },
              onClick: () => {
                if (pCfg.isSegmentTool) {
                  commitPenPatch({ segmentSubMode: m.id }, `Caneta: ${m.label}`);
                } else {
                  commitPenPatch({ drawMode: m.id }, `Caneta: ${m.label}`);
                }
              },
            },
            [icon(m.icon, 14), el('span', {}, m.shortLabel)]
          )
        );
      });
      penToolSec.appendChild(modeGrid);

      const modeDesc =
        pCfg.effectiveDrawMode === 'singleSegment'
          ? 'Desenha segmentos retos independentes de 2 pontos sem curvas nem preenchimento.'
          : pCfg.effectiveDrawMode === 'segments'
          ? 'Liga vértices por segmentos retos (sem alças Bézier) e suporta polilinhas ou contornos fechados.'
          : 'Caneta Bézier clássica: clique para quinas ou arraste para curvas.';
      penToolSec.appendChild(
        el(
          'div',
          {
            style: {
              fontSize: '11px',
              lineHeight: '1.35',
              color: 'var(--text-muted)',
              background: 'var(--bg-input)',
              borderRadius: '6px',
              padding: '6px 8px',
              marginBottom: '8px',
              border: '1px solid var(--border-subtle)',
            },
          },
          modeDesc
        )
      );

      if (!pCfg.isSegmentTool) {
        penToolSec.appendChild(
          el(
            'label',
            {
              style: {
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '8px',
                fontSize: '12px',
                color: 'var(--text-secondary)',
                cursor: 'pointer',
                padding: '4px 0',
              },
            },
            [
              el('span', {}, 'Apenas Contorno (Sem Preenchimento)'),
              el('input', {
                type: 'checkbox',
                checked: Boolean(pCfg.outlineOnly),
                'data-pen-panel-ctrl': 'outlineOnly',
                style: { accentColor: 'var(--accent-primary)' },
                onChange: (e) => commitPenPatch({ outlineOnly: Boolean(e.target.checked) }, 'Modo apenas contorno'),
              }),
            ]
          )
        );
      }

      const colHex = el(
        'span',
        { className: 'font-mono-num', style: { fontSize: '11px', color: 'var(--text-secondary)' } },
        (pCfg.strokeColor || '#A78BFA').toUpperCase()
      );
      penToolSec.appendChild(
        el(
          'div',
          {
            style: {
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '8px',
              margin: '6px 0 8px',
            },
          },
          [
            el('span', { style: { fontSize: '12px', color: 'var(--text-secondary)' } }, 'Cor do Contorno'),
            el('div', { style: { display: 'flex', alignItems: 'center', gap: '8px' } }, [
              colHex,
              el('input', {
                type: 'color',
                value: pCfg.strokeColor || '#A78BFA',
                'data-pen-panel-ctrl': 'strokeColor',
                style: {
                  width: '32px',
                  height: '24px',
                  padding: '1px',
                  borderRadius: '5px',
                  border: '1px solid var(--border-default)',
                  background: 'var(--bg-input)',
                  cursor: 'pointer',
                },
                onInput: (e) => {
                  colHex.textContent = e.target.value.toUpperCase();
                },
                onChange: (e) => commitPenPatch({ strokeColor: e.target.value }, 'Cor do contorno da caneta'),
              }),
            ]),
          ]
        )
      );

      const swVal = el('span', { className: 'font-mono-num' }, `${Number(pCfg.strokeWidth ?? 3)}px`);
      penToolSec.appendChild(
        el('label', { className: 'field-label' }, [
          el('div', { style: { display: 'flex', justifyContent: 'space-between' } }, ['Espessura do Contorno', swVal]),
          el('input', {
            type: 'range',
            min: '0.5',
            max: '48',
            step: '0.5',
            value: String(pCfg.strokeWidth ?? 3),
            'data-pen-panel-ctrl': 'strokeWidth',
            style: { accentColor: 'var(--accent-primary)' },
            onInput: (e) => {
              swVal.textContent = `${e.target.value}px`;
            },
            onChange: (e) => commitPenPatch({ strokeWidth: Number(e.target.value) }, 'Espessura do contorno'),
          }),
        ])
      );

      const capSel = el(
        'select',
        {
          className: 'studio-input',
          onChange: (e) => commitPenPatch({ strokeCap: e.target.value }, 'Extremidade do contorno'),
        },
        [
          el('option', { value: 'round' }, 'Arredondada'),
          el('option', { value: 'butt' }, 'Reta (Butt)'),
          el('option', { value: 'square' }, 'Quadrada'),
        ]
      );
      capSel.value = pCfg.strokeCap || 'round';

      const joinSel = el(
        'select',
        {
          className: 'studio-input',
          onChange: (e) => commitPenPatch({ strokeJoin: e.target.value }, 'Junção dos segmentos'),
        },
        [
          el('option', { value: 'miter' }, 'Aguda (Miter)'),
          el('option', { value: 'round' }, 'Arredondada'),
          el('option', { value: 'bevel' }, 'Biselada (Bevel)'),
        ]
      );
      joinSel.value = pCfg.strokeJoin || 'miter';

      penToolSec.appendChild(
        el('div', { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px', marginTop: '4px' } }, [
          el('label', { className: 'field-label' }, ['Ponta', capSel]),
          el('label', { className: 'field-label' }, ['Junção', joinSel]),
        ])
      );

      penToolSec.appendChild(
        el(
          'label',
          {
            style: {
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '8px',
              fontSize: '12px',
              color: 'var(--text-secondary)',
              cursor: 'pointer',
              padding: '4px 0',
            },
          },
          [
            el('span', {}, 'Travar Ângulos em 45°'),
            el('input', {
              type: 'checkbox',
              checked: Boolean(pCfg.angleLock),
              style: { accentColor: 'var(--accent-primary)' },
              onChange: (e) => commitPenPatch({ angleLock: Boolean(e.target.checked) }, 'Trava de ângulo'),
            }),
          ]
        )
      );

      penToolSec.appendChild(
        el(
          'label',
          {
            style: {
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '8px',
              fontSize: '12px',
              color: 'var(--text-secondary)',
              cursor: 'pointer',
              padding: '4px 0',
            },
          },
          [
            el('span', {}, 'Adaptar às Curvas Atrás'),
            el('input', {
              type: 'checkbox',
              checked: Boolean(pCfg.adaptToCurves),
              'data-pen-panel-ctrl': 'adaptToCurves',
              style: { accentColor: 'var(--accent-primary)' },
              onChange: (e) => commitPenPatch({ adaptToCurves: Boolean(e.target.checked) }, 'Adaptar às curvas atrás'),
            }),
          ]
        )
      );

      if (pCfg.adaptToCurves) {
        penToolSec.appendChild(
          el(
            'div',
            {
              style: {
                fontSize: '10.5px',
                lineHeight: '1.35',
                color: '#7DD3FC',
                background: 'rgba(56, 189, 248, 0.08)',
                borderRadius: '6px',
                padding: '6px 8px',
                margin: '2px 0 6px',
                border: '1px solid rgba(56, 189, 248, 0.25)',
              },
            },
            'Clique próximo aos contornos ou interseções de objetos atrás para seguir suas curvas exatamente. Tab inverte sentido · Alt desativa.'
          )
        );
      }

      penToolSec.appendChild(
        el(
          'label',
          {
            style: {
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '8px',
              fontSize: '12px',
              color: 'var(--text-secondary)',
              cursor: 'pointer',
              padding: '4px 0',
            },
          },
          [
            el('span', {}, 'Mostrar Medidas (px / °)'),
            el('input', {
              type: 'checkbox',
              checked: pCfg.showMeasurements !== false,
              style: { accentColor: 'var(--accent-primary)' },
              onChange: (e) => commitPenPatch({ showMeasurements: Boolean(e.target.checked) }, 'Medidas ao vivo'),
            }),
          ]
        )
      );

      body.appendChild(penToolSec);
    }

    if (state.activeTool === 'pencil') {
      const brushMode = doc.pencilBrushMode || 'free';
      const cfg = resolveBrushConfig(doc);
      const activeModeObj = PENCIL_BRUSH_MODES.find((m) => m.id === brushMode) || PENCIL_BRUSH_MODES[0];

      const commitBrushPatch = (patch, label = 'Ajustar pincel') => {
        const next = cloneDeep(doc);
        next.brushConfig = { ...resolveBrushConfig(next), ...patch };
        callbacks.onCommitDoc(next, label);
      };

      const makeRangeControl = (label, min, max, value, unit, onCommit, ctrlId = '') => {
        const valSpan = el('span', { className: 'font-mono-num' }, `${Math.round(value)}${unit}`);
        return el('label', { className: 'field-label' }, [
          el('div', { style: { display: 'flex', justifyContent: 'space-between' } }, [label, valSpan]),
          el('input', {
            type: 'range',
            min: String(min),
            max: String(max),
            value: String(value),
            'data-brush-ctrl': ctrlId,
            style: { accentColor: 'var(--accent-primary)' },
            onInput: (e) => {
              valSpan.textContent = `${e.target.value}${unit}`;
            },
            onChange: (e) => onCommit(Number(e.target.value)),
          }),
        ]);
      };

      const makeCheckboxControl = (label, checked, onCommit, ctrlId = '') =>
        el(
          'label',
          {
            style: {
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '8px',
              fontSize: '12px',
              color: 'var(--text-secondary)',
              cursor: 'pointer',
              padding: '4px 0',
            },
          },
          [
            el('span', {}, label),
            el('input', {
              type: 'checkbox',
              checked: Boolean(checked),
              'data-brush-ctrl': ctrlId,
              style: { accentColor: 'var(--accent-primary)' },
              onChange: (e) => onCommit(Boolean(e.target.checked)),
            }),
          ]
        );

      const penSec = el('div', { className: 'panel-section' });
      penSec.appendChild(el('div', { className: 'panel-title' }, 'Pincéis e Lápis Livre'));

      // Mode grid selector
      const modeGrid = el('div', {
        style: {
          display: 'grid',
          gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
          gap: '6px',
          marginBottom: '8px',
        },
      });
      PENCIL_BRUSH_MODES.forEach((m) => {
        modeGrid.appendChild(
          el(
            'button',
            {
              className: 'studio-btn',
              'data-brush-panel-mode': m.id,
              'data-active': String(brushMode === m.id),
              title: m.desc,
              style: {
                justifyContent: 'flex-start',
                gap: '6px',
                fontSize: '11px',
                padding: '6px 8px',
                borderColor: brushMode === m.id ? 'var(--accent-primary)' : undefined,
                background: brushMode === m.id ? 'var(--accent-soft)' : undefined,
                color: brushMode === m.id ? 'var(--accent-bright)' : undefined,
              },
              onClick: () => {
                const next = cloneDeep(doc);
                next.pencilBrushMode = m.id;
                callbacks.onCommitDoc(next, `Pincel: ${m.label}`);
              },
            },
            [icon(m.icon, 14), el('span', { style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, m.shortLabel)]
          )
        );
      });
      penSec.appendChild(modeGrid);

      penSec.appendChild(
        el(
          'div',
          {
            style: {
              fontSize: '11px',
              lineHeight: '1.35',
              color: 'var(--text-muted)',
              background: 'var(--bg-input)',
              borderRadius: '6px',
              padding: '6px 8px',
              marginBottom: '8px',
              border: '1px solid var(--border-subtle)',
            },
          },
          activeModeObj.desc
        )
      );

      // Common Color row
      const hexSpan = el('span', { className: 'font-mono-num', style: { fontSize: '11px', color: 'var(--text-secondary)' } }, (cfg.color || '#A78BFA').toUpperCase());
      penSec.appendChild(
        el(
          'div',
          {
            style: {
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '8px',
              marginBottom: '8px',
            },
          },
          [
            el('span', { style: { fontSize: '12px', color: 'var(--text-secondary)' } }, 'Cor do Pincel'),
            el('div', { style: { display: 'flex', alignItems: 'center', gap: '8px' } }, [
              hexSpan,
              el('input', {
                type: 'color',
                value: cfg.color || '#A78BFA',
                'data-brush-ctrl': 'color',
                style: {
                  width: '32px',
                  height: '24px',
                  padding: '1px',
                  borderRadius: '5px',
                  border: '1px solid var(--border-default)',
                  background: 'var(--bg-input)',
                  cursor: 'pointer',
                },
                onInput: (e) => {
                  hexSpan.textContent = e.target.value.toUpperCase();
                },
                onChange: (e) => commitBrushPatch({ color: e.target.value }, 'Alterar cor do pincel'),
              }),
            ]),
          ]
        )
      );

      // Per-brush specific controls
      if (brushMode === 'free') {
        penSec.appendChild(
          makeRangeControl(
            'Espessura do traço',
            1,
            32,
            cfg.strokeWidth ?? 3,
            'px',
            (v) => commitBrushPatch({ strokeWidth: v }, 'Espessura do lápis'),
            'strokeWidth'
          )
        );
        penSec.appendChild(
          makeRangeControl(
            'Suavização',
            0,
            100,
            doc.pencilSmoothing ?? 45,
            '%',
            (v) => {
              const next = cloneDeep(doc);
              next.pencilSmoothing = v;
              callbacks.onCommitDoc(next, 'Ajustar suavização do lápis');
            },
            'pencilSmoothing'
          )
        );
        penSec.appendChild(
          makeRangeControl(
            'Precisão (tolerância)',
            1,
            20,
            doc.pencilPrecision ?? 6,
            'px',
            (v) => {
              const next = cloneDeep(doc);
              next.pencilPrecision = v;
              callbacks.onCommitDoc(next, 'Ajustar precisão do lápis');
            },
            'pencilPrecision'
          )
        );
      } else if (brushMode === 'stabilizer') {
        penSec.appendChild(
          makeRangeControl(
            'Raio do Estabilizador',
            8,
            80,
            cfg.stabilizerRadius,
            'px',
            (v) => commitBrushPatch({ stabilizerRadius: v }, 'Raio do estabilizador'),
            'stabilizerRadius'
          )
        );
        penSec.appendChild(
          makeRangeControl(
            'Força de Amortecimento',
            10,
            96,
            cfg.stabilizerStrength,
            '%',
            (v) => commitBrushPatch({ stabilizerStrength: v }, 'Amortecimento do estabilizador'),
            'stabilizerStrength'
          )
        );
        penSec.appendChild(
          makeRangeControl(
            'Espessura do traço',
            1,
            32,
            cfg.strokeWidth ?? 4,
            'px',
            (v) => commitBrushPatch({ strokeWidth: v }, 'Espessura do traço'),
            'strokeWidth'
          )
        );
        penSec.appendChild(
          makeCheckboxControl(
            'Alcançar ponta ao soltar',
            cfg.stabilizerCatchUp,
            (v) => commitBrushPatch({ stabilizerCatchUp: v }, 'Alcançar ponta ao soltar'),
            'stabilizerCatchUp'
          )
        );
      } else if (brushMode === 'streamline') {
        penSec.appendChild(
          makeRangeControl(
            'Força Streamline',
            10,
            96,
            cfg.streamlineStrength,
            '%',
            (v) => commitBrushPatch({ streamlineStrength: v }, 'Força Streamline'),
            'streamlineStrength'
          )
        );
        penSec.appendChild(
          makeRangeControl(
            'Espessura do traço',
            1,
            32,
            cfg.strokeWidth ?? 4,
            'px',
            (v) => commitBrushPatch({ strokeWidth: v }, 'Espessura do traço'),
            'strokeWidth'
          )
        );
      } else if (brushMode === 'rope') {
        penSec.appendChild(
          makeRangeControl(
            'Comprimento da Corda',
            8,
            120,
            cfg.ropeLength,
            'px',
            (v) => commitBrushPatch({ ropeLength: v }, 'Comprimento da corda'),
            'ropeLength'
          )
        );
        penSec.appendChild(
          makeRangeControl(
            'Espessura do traço',
            1,
            32,
            cfg.strokeWidth ?? 4,
            'px',
            (v) => commitBrushPatch({ strokeWidth: v }, 'Espessura do traço'),
            'strokeWidth'
          )
        );
        penSec.appendChild(
          makeCheckboxControl(
            'Conectar ponta ao soltar',
            cfg.ropeCatchUp,
            (v) => commitBrushPatch({ ropeCatchUp: v }, 'Conectar ponta ao soltar'),
            'ropeCatchUp'
          )
        );
      } else if (brushMode === 'bristle') {
        penSec.appendChild(
          makeRangeControl(
            'Número de Cerdas',
            3,
            18,
            cfg.bristleCount,
            '',
            (v) => commitBrushPatch({ bristleCount: v }, 'Número de cerdas'),
            'bristleCount'
          )
        );
        penSec.appendChild(
          makeRangeControl(
            'Largura do Feixe',
            6,
            64,
            cfg.bristleWidth,
            'px',
            (v) => commitBrushPatch({ bristleWidth: v }, 'Largura do feixe de cerdas'),
            'bristleWidth'
          )
        );
        penSec.appendChild(
          makeRangeControl(
            'Comprimento / Atraso',
            15,
            100,
            cfg.bristleLength,
            '%',
            (v) => commitBrushPatch({ bristleLength: v }, 'Comprimento das cerdas'),
            'bristleLength'
          )
        );
        penSec.appendChild(
          makeRangeControl(
            'Abertura em Curvas',
            0,
            100,
            cfg.bristleSpread,
            '%',
            (v) => commitBrushPatch({ bristleSpread: v }, 'Abertura das cerdas'),
            'bristleSpread'
          )
        );
        penSec.appendChild(
          makeRangeControl(
            'Afilamento da Ponta',
            10,
            100,
            cfg.bristleTaper,
            '%',
            (v) => commitBrushPatch({ bristleTaper: v }, 'Afilamento das cerdas'),
            'bristleTaper'
          )
        );
      } else if (brushMode === 'calligraphy') {
        penSec.appendChild(
          makeRangeControl(
            'Largura da Pena',
            4,
            80,
            cfg.calligraphyWidth,
            'px',
            (v) => commitBrushPatch({ calligraphyWidth: v }, 'Largura da pena caligráfica'),
            'calligraphyWidth'
          )
        );
        penSec.appendChild(
          makeRangeControl(
            'Ângulo da Pena',
            -90,
            90,
            cfg.calligraphyAngle,
            '°',
            (v) => commitBrushPatch({ calligraphyAngle: v }, 'Ângulo da pena caligráfica'),
            'calligraphyAngle'
          )
        );
        penSec.appendChild(
          makeRangeControl(
            'Arredondamento',
            8,
            100,
            cfg.calligraphyRoundness,
            '%',
            (v) => commitBrushPatch({ calligraphyRoundness: v }, 'Arredondamento da pena'),
            'calligraphyRoundness'
          )
        );
        penSec.appendChild(
          makeRangeControl(
            'Suavização Streamline',
            10,
            95,
            cfg.calligraphyStreamline,
            '%',
            (v) => commitBrushPatch({ calligraphyStreamline: v }, 'Streamline caligráfico'),
            'calligraphyStreamline'
          )
        );
        penSec.appendChild(
          makeRangeControl(
            'Afinamento por Velocidade',
            0,
            100,
            cfg.calligraphyVelocity,
            '%',
            (v) => commitBrushPatch({ calligraphyVelocity: v }, 'Resposta à velocidade'),
            'calligraphyVelocity'
          )
        );
      }

      const symSel = el(
        'select',
        {
          className: 'studio-input',
          onChange: (e) => {
            const next = cloneDeep(doc);
            next.symmetryMode = e.target.value;
            callbacks.onCommitDoc(next, 'Modo de simetria');
          },
        },
        [
          el('option', { value: 'none' }, 'Desativada'),
          el('option', { value: 'vertical' }, 'Vertical'),
          el('option', { value: 'horizontal' }, 'Horizontal'),
          el('option', { value: 'quad' }, 'Quatro direções'),
        ]
      );
      symSel.value = doc.symmetryMode || 'none';
      penSec.appendChild(el('label', { className: 'field-label' }, ['Modo de Simetria', symSel]));
      body.appendChild(penSec);
    }

    const colorSec = el('div', { className: 'panel-section' });
    colorSec.appendChild(el('div', { className: 'panel-title' }, 'Cores, Paletas e Extração'));
    colorPickerCtrl.update({
      doc,
      selectedIds: state.selectedIds,
      textEdit: state.textEdit,
      colorTarget: state.colorTarget?.kind === 'artboardBg' ? state.colorTarget : { kind: 'artboardBg', stopIndex: 0 },
      hexIncludeHash: state.hexIncludeHash,
      isMobile: state.isMobile,
      activeTool: state.activeTool,
    });
    colorSec.appendChild(colorPickerCtrl.el);
    body.appendChild(colorSec);
  }

  function renderSelection() {
    const doc = state.doc;
    const selectedObjs = state.selectedIds.map((id) => doc.objects[id]).filter(Boolean);
    if (selectedObjs.length === 0) {
      stickyPreview.update(doc, [], state.activeArtboardId);
      renderNoSelection();
      return;
    }
    stickyPreview.update(doc, selectedObjs, state.activeArtboardId);

    const rawPrimary = selectedObjs.length === 1 ? selectedObjs[0] : null;
    const primary = rawPrimary
      ? {
          ...rawPrimary,
          fill: rawPrimary.fill || createDefaultFill('#38BDF8', 'none'),
          stroke: rawPrimary.stroke || createDefaultStroke('#000000', 0),
          effects: Array.isArray(rawPrimary.effects) ? rawPrimary.effects : [],
        }
      : null;

    catBar.classList.remove('hidden');
    catBar.innerHTML = '';
    const cats = [
      ['tudo', 'Tudo'],
      ['geral', 'Geral'],
      ['transformar', 'Transf.'],
      ['aparencia', 'Aparência'],
      ['cor', 'Cor'],
      ['geometria', 'Geom.'],
    ];
    cats.forEach(([id, label]) => {
      catBar.appendChild(
        el(
          'button',
          {
            className: 'tab-btn',
            'data-active': String(cat === id),
            style: { padding: '5px 8px', fontSize: '11px' },
            onClick: () => {
              cat = id;
              render();
            },
          },
          label
        )
      );
    });

    body.innerHTML = '';

    if (state.activeTool === 'knife') {
      body.appendChild(renderKnifeSection());
    }
    if (state.activeTool === 'waterDrop') {
      body.appendChild(renderWaterDropSection(primary));
    }

    // COR (Advanced Color Picker, Palettes, History & Extraction)
    if (cat === 'cor') {
      const colorSec = el('div', { className: 'panel-section' });
      colorPickerCtrl.update({
        doc,
        selectedIds: state.selectedIds,
        textEdit: state.textEdit,
        colorTarget: state.colorTarget,
        hexIncludeHash: state.hexIncludeHash,
        isMobile: state.isMobile,
        activeTool: state.activeTool,
      });
      colorSec.appendChild(colorPickerCtrl.el);
      body.appendChild(colorSec);
      return;
    }

    // Priority Rich Text Typography Card (Caractere, Avançado, Trechos)
    if (primary?.kind === 'text') {
      richTextCtrl.renderInto(body, {
        doc,
        obj: primary,
        textEdit: state.textEdit,
        copiedRichStyle: state.copiedRichStyle,
      });
    }

    const renderOpticalPropertiesInto = (targetContainer, lightObj) => {
      const cfg = normalizeLightConfig(lightObj?.light);
      const effHex = rgbToHex(computeEffectiveLightRgb(cfg.color, cfg.temperatureK));
      const art =
        (doc?.artboards || []).find((a) => a.id === lightObj?.artboardId) ||
        (doc?.artboards || []).find((a) => a.id === doc?.activeArtboardId) ||
        doc?.artboards?.[0] ||
        null;
      const hostEmitter = art ? detectHostEmitterForLight(lightObj, extractArtboardObstacles(doc, art)) : null;

      const makeLiveSlider = ({ label, min, max, step = 1, value, unit = '', onMutate, commitLabel, barBackground }) => {
        const valSpan = el('span', { className: 'font-mono-num', style: { color: 'var(--text-primary)', fontWeight: '600' } }, `${value}${unit}`);
        const rangeAttrs = {
          type: 'range',
          min: String(min),
          max: String(max),
          step: String(step),
          value: String(value),
          style: {
            width: '100%',
            accentColor: 'var(--accent-primary)',
            cursor: 'pointer',
            ...(barBackground ? { background: barBackground, borderRadius: '6px', height: '6px' } : {}),
          },
          onInput: (e) => {
            const v = Number(e.target.value);
            valSpan.textContent = `${v}${unit}`;
            previewSelected((o) => {
              if (o.kind === 'light') onMutate(o, v);
            });
          },
          onChange: (e) => {
            const v = Number(e.target.value);
            updateSelected((o) => {
              if (o.kind === 'light') onMutate(o, v);
            }, commitLabel);
          },
        };
        return el('div', { style: { display: 'flex', flexDirection: 'column', gap: '4px' } }, [
          el('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: '11px' } }, [
            el('span', { style: { color: 'var(--text-secondary)' } }, label),
            valSpan,
          ]),
          el('input', rangeAttrs),
        ]);
      };

      // 0. CENÁRIOS DE ESTÚDIO & MODO DO EMISSOR
      const studioSec = el('div', { className: 'panel-section' });
      const emitterModeText = hostEmitter
        ? cfg.backlightEdgeOnly
          ? `Bordas atrás: ${hostEmitter.name || 'Objeto'}`
          : `Emissor: ${hostEmitter.name || 'Objeto'}`
        : cfg.backlightEdgeOnly
          ? `${cfg.emitterType === 'spot' ? 'Holofote' : 'Pontual'} · Bordas`
          : cfg.emitterType === 'spot'
            ? 'Holofote'
            : 'Pontual 360°';
      studioSec.appendChild(
        el('div', { className: 'panel-title' }, [
          'Cenários de Estúdio',
          el(
            'span',
            {
              'data-light-prop': 'emitterBadge',
              style: {
                fontSize: '10px',
                fontWeight: '600',
                padding: '2px 6px',
                borderRadius: '4px',
                background: hostEmitter ? 'color-mix(in srgb, var(--accent-primary) 18%, transparent)' : 'var(--bg-elevated)',
                color: hostEmitter ? 'var(--accent-primary)' : 'var(--text-secondary)',
                border: '1px solid var(--border-subtle)',
                maxWidth: '132px',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              },
              title: emitterModeText,
            },
            emitterModeText
          ),
        ])
      );
      studioSec.appendChild(
        el(
          'div',
          { className: 'grid-3' },
          LIGHT_STUDIO_PRESETS.map((preset) =>
            el(
              'button',
              {
                className: 'studio-btn',
                'data-light-studio-preset': preset.id,
                style: { fontSize: '10.5px', padding: '5px 4px', height: 'auto', textAlign: 'center', lineHeight: '1.2' },
                onClick: () => {
                  updateSelected((o) => {
                    if (o.kind !== 'light') return;
                    const cur = normalizeLightConfig(o);
                    const next = normalizeLightConfig({
                      ...cur,
                      ...preset.patch,
                      shadow: { ...cur.shadow, ...(preset.patch.shadow || {}) },
                      reflection: { ...cur.reflection, ...(preset.patch.reflection || {}) },
                    });
                    o.light = next;
                    o.opacity = next.opacity;
                  }, `Preset ${preset.label}`);
                },
              },
              preset.label
            )
          )
        )
      );
      const hostBoundObj = cfg.hostObjectId ? doc.objects?.[cfg.hostObjectId] : null;
      const isBoundHost = Boolean(hostBoundObj);
      const emitterSec = el('div', { className: 'panel-section' });
      emitterSec.appendChild(
        el('div', { className: 'panel-title' }, [
          'Objeto Emissor de Luz',
          el(
            'span',
            {
              style: {
                fontSize: '10px',
                fontWeight: '600',
                padding: '2px 6px',
                borderRadius: '4px',
                background: isBoundHost ? 'color-mix(in srgb, var(--accent-primary) 18%, transparent)' : 'var(--bg-elevated)',
                color: isBoundHost ? 'var(--accent-primary)' : 'var(--text-secondary)',
                border: '1px solid var(--border-subtle)',
              },
            },
            isBoundHost ? 'Vinculado' : hostEmitter ? 'Sobre objeto' : 'Fonte livre'
          ),
        ])
      );

      if (isBoundHost) {
        emitterSec.appendChild(
          el('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px', marginBottom: '6px' } }, [
            el('span', { style: { fontSize: '11px', color: 'var(--text-primary)', fontWeight: '600', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, hostBoundObj.name || 'Objeto'),
            el('div', { style: { display: 'flex', gap: '4px', flexShrink: '0' } }, [
              el(
                'button',
                {
                  className: 'studio-btn',
                  style: { fontSize: '10px', padding: '3px 7px', height: 'auto' },
                  onClick: () => callbacks.onSelectIds?.([hostBoundObj.id]),
                },
                'Selecionar Obj'
              ),
              el(
                'button',
                {
                  className: 'studio-btn',
                  'data-light-prop': 'unlinkHost',
                  style: { fontSize: '10px', padding: '3px 7px', height: 'auto' },
                  onClick: () =>
                    updateSelected((o) => {
                      if (o.kind !== 'light') return;
                      o.light = normalizeLightConfig(o);
                      if (hostEmitter?.bbox) {
                        const cx = (hostEmitter.bbox.minX + hostEmitter.bbox.maxX) * 0.5;
                        const cy = (hostEmitter.bbox.minY + hostEmitter.bbox.maxY) * 0.5;
                        o.transform.x = cx - o.light.radius;
                        o.transform.y = cy - o.light.radius;
                      }
                      o.light.hostObjectId = null;
                    }, 'Desvincular objeto emissor'),
                },
                'Desvincular'
              ),
            ]),
          ])
        );

        const emModes = [
          { id: 'surface', label: 'Superfície' },
          { id: 'contour', label: 'Neon' },
          { id: 'directional', label: 'Direcional' },
        ];
        emitterSec.appendChild(
          el(
            'div',
            { className: 'grid-3', style: { marginBottom: '6px' } },
            emModes.map((em) =>
              el(
                'button',
                {
                  className: `studio-btn ${(cfg.emitterMode || 'surface') === em.id ? 'active' : ''}`,
                  'data-light-emitter-mode': em.id,
                  style: { fontSize: '10.5px', padding: '5px 4px', height: 'auto' },
                  onClick: () =>
                    updateSelected((o) => {
                      if (o.kind !== 'light') return;
                      o.light = normalizeLightConfig(o);
                      o.light.emitterMode = em.id;
                      o.light.emitterType = em.id === 'directional' ? 'spot' : 'point';
                    }, `Modo emissor: ${em.label}`),
                },
                em.label
              )
            )
          )
        );

        emitterSec.appendChild(
          el(
            'label',
            {
              style: {
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '8px',
                padding: '5px 8px',
                borderRadius: '7px',
                background: 'var(--bg-input)',
                border: '1px solid var(--border-subtle)',
                fontSize: '11px',
                color: 'var(--text-primary)',
                cursor: 'pointer',
                marginBottom: '6px',
              },
            },
            [
              el('span', {}, 'Sincronizar cor com o objeto'),
              el('input', {
                type: 'checkbox',
                checked: Boolean(cfg.emitterSyncColor),
                'data-light-prop': 'emitterSyncColor',
                style: { width: '15px', height: '15px', accentColor: 'var(--accent-primary)', cursor: 'pointer' },
                onChange: (e) =>
                  updateSelected((o) => {
                    if (o.kind !== 'light') return;
                    o.light = normalizeLightConfig(o);
                    o.light.emitterSyncColor = Boolean(e.target.checked);
                  }, 'Sincronizar cor do emissor'),
              }),
            ]
          )
        );

        emitterSec.appendChild(
          makeLiveSlider({
            label: 'Incandescência do objeto',
            min: 0,
            max: 100,
            step: 1,
            value: Math.round(cfg.innerGlow ?? 72),
            unit: '%',
            onMutate: (o, v) => {
              o.light = normalizeLightConfig(o);
              o.light.innerGlow = v;
            },
            commitLabel: 'Incandescência do emissor',
          })
        );
      } else {
        const bindBtns = [];
        if (hostEmitter?.id) {
          bindBtns.push(
            el(
              'button',
              {
                className: 'studio-btn active',
                'data-light-prop': 'bindUnderObject',
                style: { fontSize: '11px', padding: '6px 8px', height: 'auto' },
                onClick: () =>
                  updateSelected((o) => {
                    if (o.kind !== 'light') return;
                    o.light = normalizeLightConfig(o);
                    o.light.hostObjectId = hostEmitter.id;
                    o.light.backlightEdgeOnly = false;
                  }, `Vincular luz a ${hostEmitter.name || 'Objeto'}`),
              },
              `Vincular a "${hostEmitter.name || 'Objeto'}"`
            )
          );
        }
        if (typeof callbacks.onStartPickObjectEmitter === 'function') {
          bindBtns.push(
            el(
              'button',
              {
                className: 'studio-btn',
                'data-light-prop': 'pickHostOnCanvas',
                style: { fontSize: '11px', padding: '6px 8px', height: 'auto' },
                onClick: () => callbacks.onStartPickObjectEmitter(),
              },
              'Escolher objeto no canvas'
            )
          );
        }
        if (bindBtns.length > 0) {
          emitterSec.appendChild(
            el('div', { style: { display: 'flex', flexDirection: 'column', gap: '6px' } }, bindBtns)
          );
        }
      }
      targetContainer.appendChild(emitterSec);
      targetContainer.appendChild(studioSec);

      // 1. LUMINÂNCIA (50–5000 nits slider, 10–20000 cd/m² input, presets Monitor / HDR / Luz Solar)
      const lumSec = el('div', { className: 'panel-section' });
      const lumHeaderSpan = el('span', {
        className: 'font-mono-num',
        style: { fontSize: '11px', color: 'var(--text-secondary)' },
      }, `${Math.round(cfg.luminanceCdM2)} cd/m²`);
      lumSec.appendChild(
        el('div', { className: 'panel-title' }, [
          el('span', { style: { display: 'inline-flex', alignItems: 'center', gap: '6px' } }, [
            icon('light2d', 14),
            'Luminância',
          ]),
          lumHeaderSpan,
        ])
      );

      const nitsSlider = el('input', {
        type: 'range',
        min: '50',
        max: '5000',
        step: '10',
        value: String(clamp(Math.round(cfg.luminanceCdM2), 50, 5000)),
        'data-light-prop': 'luminanceSlider',
        style: { flex: '1', accentColor: 'var(--accent-primary)', cursor: 'pointer' },
      });
      const nitsNum = el('input', {
        type: 'number',
        min: '10',
        max: '20000',
        step: '10',
        className: 'studio-input font-mono-num',
        'data-light-prop': 'luminanceCdM2',
        style: { width: '92px' },
        value: String(clamp(Math.round(cfg.luminanceCdM2), 10, 20000)),
      });

      const applyLuminanceLive = (rawVal) => {
        const v = clamp(Math.round(Number(rawVal) || 1000), 10, 20000);
        nitsSlider.value = String(clamp(v, 50, 5000));
        nitsNum.value = String(v);
        lumHeaderSpan.textContent = `${v} cd/m²`;
        previewSelected((o) => {
          if (o.kind !== 'light') return;
          o.light = normalizeLightConfig(o.light);
          o.light.luminanceCdM2 = v;
          o.light.luminanceNits = clamp(v, 50, 5000);
        });
      };
      const commitLuminance = (rawVal) => {
        const v = clamp(Math.round(Number(rawVal) || 1000), 10, 20000);
        updateSelected((o) => {
          if (o.kind !== 'light') return;
          o.light = normalizeLightConfig(o.light);
          o.light.luminanceCdM2 = v;
          o.light.luminanceNits = clamp(v, 50, 5000);
        }, 'Ajustar luminância');
      };

      nitsSlider.addEventListener('input', (e) => applyLuminanceLive(e.target.value));
      nitsSlider.addEventListener('change', (e) => commitLuminance(e.target.value));
      nitsNum.addEventListener('input', (e) => {
        const parsed = Number(e.target.value);
        if (Number.isFinite(parsed) && parsed >= 10) {
          const v = clamp(Math.round(parsed), 10, 20000);
          nitsSlider.value = String(clamp(v, 50, 5000));
          lumHeaderSpan.textContent = `${v} cd/m²`;
          previewSelected((o) => {
            if (o.kind !== 'light') return;
            o.light = normalizeLightConfig(o.light);
            o.light.luminanceCdM2 = v;
            o.light.luminanceNits = clamp(v, 50, 5000);
          });
        }
      });
      nitsNum.addEventListener('change', (e) => commitLuminance(e.target.value));
      commitEnter(nitsNum);

      lumSec.appendChild(
        el('div', { style: { display: 'flex', alignItems: 'center', gap: '8px' } }, [
          nitsSlider,
          el('div', { style: { display: 'flex', alignItems: 'center', gap: '4px' } }, [
            nitsNum,
            el('span', { style: { fontSize: '10px', color: 'var(--text-muted)' } }, 'cd/m²'),
          ]),
        ])
      );

      lumSec.appendChild(
        el(
          'div',
          { className: 'grid-3' },
          LIGHT_LUMINANCE_PRESETS.map((p) =>
            el(
              'button',
              {
                className: `studio-btn ${Math.abs(cfg.luminanceCdM2 - p.nits) <= 15 ? 'active' : ''}`,
                'data-light-preset': p.id,
                style: { flexDirection: 'column', gap: '1px', padding: '5px 4px', height: 'auto' },
                onClick: () => commitLuminance(p.nits),
              },
              [
                el('span', { style: { fontSize: '10.5px', fontWeight: '600' } }, p.label),
                el('span', { className: 'font-mono-num', style: { fontSize: '9.5px', opacity: '0.8' } }, `${p.nits}`),
              ]
            )
          )
        )
      );
      targetContainer.appendChild(lumSec);

      // 2. ILUMINAÇÃO (Tipo, Cor, Temperatura, Intensidade, Alcance, Dispersão, Cone, Opacidade)
      const illSec = el('div', { className: 'panel-section' });
      illSec.appendChild(el('div', { className: 'panel-title' }, 'Iluminação'));
      illSec.appendChild(
        el('div', { className: 'grid-2' }, [
          el(
            'button',
            {
              className: `studio-btn ${cfg.emitterType === 'point' ? 'active' : ''}`,
              onClick: () =>
                updateSelected((o) => {
                  if (o.kind !== 'light') return;
                  o.light = normalizeLightConfig(o);
                  o.light.emitterType = 'point';
                }, 'Modo luz pontual 360°'),
            },
            [icon('pointLight', 14), 'Pontual 360°']
          ),
          el(
            'button',
            {
              className: `studio-btn ${cfg.emitterType === 'spot' ? 'active' : ''}`,
              onClick: () =>
                updateSelected((o) => {
                  if (o.kind !== 'light') return;
                  o.light = normalizeLightConfig(o);
                  o.light.emitterType = 'spot';
                }, 'Modo holofote'),
            },
            [icon('spotLight', 14), 'Holofote']
          ),
        ])
      );

      const effDot = el('span', {
        style: {
          width: '16px',
          height: '16px',
          borderRadius: '4px',
          background: effHex,
          border: '1px solid var(--border-default)',
          display: 'inline-block',
          flexShrink: '0',
        },
      });
      const colorHexLbl = el('span', { className: 'font-mono-num', style: { fontSize: '11px', color: 'var(--text-secondary)' } }, cfg.color.toUpperCase());

      illSec.appendChild(
        el('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' } }, [
          el('span', { style: { fontSize: '11px', color: 'var(--text-secondary)' } }, 'Cor da luz'),
          el('div', { style: { display: 'flex', alignItems: 'center', gap: '6px' } }, [
            effDot,
            colorHexLbl,
            el('input', {
              type: 'color',
              value: cfg.color,
              style: { width: '32px', height: '26px', border: 'none', background: 'transparent', cursor: 'pointer' },
              onInput: (e) => {
                colorHexLbl.textContent = e.target.value.toUpperCase();
                previewSelected((o) => {
                  if (o.kind !== 'light') return;
                  o.light = normalizeLightConfig(o);
                  o.light.color = e.target.value;
                  effDot.style.background = rgbToHex(computeEffectiveLightRgb(o.light.color, o.light.temperatureK));
                });
              },
              onChange: (e) =>
                updateSelected((o) => {
                  if (o.kind !== 'light') return;
                  o.light = normalizeLightConfig(o);
                  o.light.color = e.target.value;
                }, 'Cor da luz'),
            }),
          ]),
        ])
      );

      illSec.appendChild(
        makeLiveSlider({
          label: 'Temperatura de cor',
          min: 1800,
          max: 12000,
          step: 50,
          value: Math.round(cfg.temperatureK),
          unit: ' K',
          barBackground: 'linear-gradient(90deg, #FF9329 0%, #FFE4B5 45%, #FFFFFF 65%, #A6CCFF 100%)',
          onMutate: (o, v) => {
            o.light = normalizeLightConfig(o);
            o.light.temperatureK = v;
            effDot.style.background = rgbToHex(computeEffectiveLightRgb(o.light.color, v));
          },
          commitLabel: 'Temperatura de cor',
        })
      );

      illSec.appendChild(
        makeLiveSlider({
          label: 'Intensidade',
          min: 0,
          max: 300,
          step: 1,
          value: Math.round(cfg.intensity),
          unit: '%',
          onMutate: (o, v) => {
            o.light = normalizeLightConfig(o);
            o.light.intensity = v;
          },
          commitLabel: 'Intensidade da luz',
        })
      );

      illSec.appendChild(
        makeLiveSlider({
          label: 'Alcance (Raio)',
          min: 24,
          max: 2400,
          step: 2,
          value: Math.round(cfg.radius),
          unit: ' px',
          onMutate: (o, v) => {
            o.light = normalizeLightConfig(o);
            const origin = getLightOrigin(o);
            o.light.radius = v;
            o.transform.x = origin.x - v;
            o.transform.y = origin.y - v;
            o.transform.width = v * 2;
            o.transform.height = v * 2;
          },
          commitLabel: 'Alcance da luz',
        })
      );

      illSec.appendChild(
        makeLiveSlider({
          label: 'Dispersão',
          min: 0,
          max: 100,
          step: 1,
          value: Math.round(cfg.dispersion),
          unit: '%',
          onMutate: (o, v) => {
            o.light = normalizeLightConfig(o);
            o.light.dispersion = v;
          },
          commitLabel: 'Dispersão da luz',
        })
      );

      if (cfg.emitterType === 'spot' || (hostEmitter && cfg.emitterMode === 'directional')) {
        illSec.appendChild(
          makeLiveSlider({
            label: 'Ângulo do holofote',
            min: -180,
            max: 180,
            step: 1,
            value: Math.round(cfg.angle),
            unit: '°',
            onMutate: (o, v) => {
              o.light = normalizeLightConfig(o);
              o.light.angle = v;
            },
            commitLabel: 'Direção do holofote',
          })
        );
        illSec.appendChild(
          makeLiveSlider({
            label: 'Abertura do cone',
            min: 10,
            max: 176,
            step: 1,
            value: Math.round(cfg.coneAngle),
            unit: '°',
            onMutate: (o, v) => {
              o.light = normalizeLightConfig(o);
              o.light.coneAngle = v;
            },
            commitLabel: 'Abertura do cone',
          })
        );
      }

      illSec.appendChild(
        makeLiveSlider({
          label: 'Tamanho da fonte (Penumbra)',
          min: 0,
          max: 80,
          step: 1,
          value: Math.round(cfg.sourceSize),
          unit: ' px',
          onMutate: (o, v) => {
            o.light = normalizeLightConfig(o);
            o.light.sourceSize = v;
          },
          commitLabel: 'Tamanho da fonte luminosa',
        })
      );

      illSec.appendChild(
        el('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' } }, [
          el('span', { style: { fontSize: '11px', color: 'var(--text-secondary)' } }, 'Curva de atenuação'),
          el(
            'select',
            {
              className: 'studio-input',
              'data-light-prop': 'falloffType',
              style: { width: '146px', padding: '4px 6px', fontSize: '11px' },
              value: cfg.falloffType || 'natural',
              onChange: (e) =>
                updateSelected((o) => {
                  if (o.kind !== 'light') return;
                  o.light = normalizeLightConfig(o);
                  o.light.falloffType = e.target.value;
                }, 'Curva de atenuação'),
            },
            [
              el('option', { value: 'natural', selected: (cfg.falloffType || 'natural') === 'natural' }, 'Natural'),
              el('option', { value: 'inverseSq', selected: cfg.falloffType === 'inverseSq' }, 'Física (1/r²)'),
              el('option', { value: 'smooth', selected: cfg.falloffType === 'smooth' }, 'Suave'),
              el('option', { value: 'linear', selected: cfg.falloffType === 'linear' }, 'Linear'),
            ]
          ),
        ])
      );

      illSec.appendChild(
        makeLiveSlider({
          label: 'Opacidade da fonte',
          min: 0,
          max: 100,
          step: 1,
          value: Math.round(cfg.opacity * 100),
          unit: '%',
          onMutate: (o, v) => {
            o.light = normalizeLightConfig(o);
            o.light.opacity = v / 100;
            o.opacity = v / 100;
          },
          commitLabel: 'Opacidade da luz',
        })
      );

      illSec.appendChild(
        makeLiveSlider({
          label: 'Sombra ambiente da cena',
          min: 0,
          max: 95,
          step: 1,
          value: Math.round(cfg.ambientDarkness * 100),
          unit: '%',
          onMutate: (o, v) => {
            o.light = normalizeLightConfig(o);
            o.light.ambientDarkness = v / 100;
          },
          commitLabel: 'Sombra ambiente',
        })
      );

      const ambColorLbl = el(
        'span',
        { className: 'font-mono-num', style: { fontSize: '11px', color: 'var(--text-secondary)' } },
        (cfg.ambientColor || '#05070E').toUpperCase()
      );
      illSec.appendChild(
        el('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' } }, [
          el('span', { style: { fontSize: '11px', color: 'var(--text-secondary)' } }, 'Cor do ambiente'),
          el('div', { style: { display: 'flex', alignItems: 'center', gap: '6px' } }, [
            ambColorLbl,
            el('input', {
              type: 'color',
              'data-light-prop': 'ambientColor',
              value: cfg.ambientColor || '#05070E',
              style: { width: '32px', height: '24px', border: 'none', background: 'transparent', cursor: 'pointer' },
              onInput: (e) => {
                ambColorLbl.textContent = e.target.value.toUpperCase();
                previewSelected((o) => {
                  if (o.kind !== 'light') return;
                  o.light = normalizeLightConfig(o);
                  o.light.ambientColor = e.target.value;
                });
              },
              onChange: (e) =>
                updateSelected((o) => {
                  if (o.kind !== 'light') return;
                  o.light = normalizeLightConfig(o);
                  o.light.ambientColor = e.target.value;
                }, 'Cor do ambiente'),
            }),
          ]),
        ])
      );
      illSec.appendChild(
        el(
          'label',
          {
            style: {
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '8px',
              padding: '6px 8px',
              borderRadius: '7px',
              background: 'var(--bg-input)',
              border: '1px solid var(--border-subtle)',
              fontSize: '11px',
              color: 'var(--text-primary)',
              cursor: 'pointer',
            },
            title: 'Quando a fonte luminosa estiver atrás ou abaixo do objeto, mantém o interior escuro e ilumina apenas as bordas',
          },
          [
            el('span', {}, 'Quando atrás do objeto, iluminar só bordas'),
            el('input', {
              type: 'checkbox',
              checked: Boolean(cfg.backlightEdgeOnly),
              'data-light-prop': 'backlightEdgeOnly',
              style: { width: '15px', height: '15px', accentColor: 'var(--accent-primary)', cursor: 'pointer', flexShrink: '0' },
              onChange: (e) => {
                const nextVal = Boolean(e.target.checked);
                updateSelected((o) => {
                  if (o.kind !== 'light') return;
                  o.light = normalizeLightConfig(o);
                  o.light.backlightEdgeOnly = nextVal;
                }, 'Iluminar apenas bordas quando atrás');
              },
            }),
          ]
        )
      );

      if (cfg.backlightEdgeOnly) {
        illSec.appendChild(
          makeLiveSlider({
            label: 'Espessura da borda (atrás)',
            min: 2,
            max: 40,
            step: 1,
            value: Math.round(cfg.backlightEdgeWidth ?? 12),
            unit: ' px',
            onMutate: (o, v) => {
              o.light = normalizeLightConfig(o);
              o.light.backlightEdgeWidth = v;
            },
            commitLabel: 'Espessura da borda (contraluz)',
          })
        );
      }

      targetContainer.appendChild(illSec);

      // 3. SOMBRAS
      const shSec = el('div', { className: 'panel-section' });
      const hasPhysicalPenumbra = (cfg.sourceSize || 0) >= 2 || (cfg.shadow.penumbraReach || 0) > 0 || Boolean(hostEmitter);
      shSec.appendChild(
        el('div', { className: 'panel-title' }, [
          'Sombras (Umbra e Penumbra)',
          hasPhysicalPenumbra
            ? el(
                'span',
                {
                  style: {
                    fontSize: '9.5px',
                    fontWeight: '600',
                    padding: '2px 5px',
                    borderRadius: '4px',
                    background: 'color-mix(in srgb, var(--accent-primary) 14%, transparent)',
                    color: 'var(--accent-primary)',
                    border: '1px solid var(--border-subtle)',
                  },
                },
                'Multi-amostra'
              )
            : null,
        ].filter(Boolean))
      );
      shSec.append(
        makeLiveSlider({
          label: 'Intensidade',
          min: 0,
          max: 100,
          step: 1,
          value: Math.round(cfg.shadow.intensity),
          unit: '%',
          onMutate: (o, v) => {
            o.light = normalizeLightConfig(o);
            o.light.shadow.intensity = v;
          },
          commitLabel: 'Intensidade da sombra',
        }),
        makeLiveSlider({
          label: 'Suavidade das bordas',
          min: 0,
          max: 100,
          step: 1,
          value: Math.round(cfg.shadow.softness),
          unit: '%',
          onMutate: (o, v) => {
            o.light = normalizeLightConfig(o);
            o.light.shadow.softness = v;
          },
          commitLabel: 'Suavidade da sombra',
        }),
        makeLiveSlider({
          label: 'Distância do degradê',
          min: 20,
          max: 100,
          step: 1,
          value: Math.round(cfg.shadow.gradientDistance),
          unit: '%',
          onMutate: (o, v) => {
            o.light = normalizeLightConfig(o);
            o.light.shadow.gradientDistance = v;
          },
          commitLabel: 'Distância do degradê da sombra',
        }),
        makeLiveSlider({
          label: 'Transparência',
          min: 0,
          max: 100,
          step: 1,
          value: Math.round(cfg.shadow.transparency),
          unit: '%',
          onMutate: (o, v) => {
            o.light = normalizeLightConfig(o);
            o.light.shadow.transparency = v;
          },
          commitLabel: 'Transparência da sombra',
        }),
        makeLiveSlider({
          label: 'Alcance da penumbra',
          min: 0,
          max: 100,
          step: 1,
          value: Math.round(cfg.shadow.penumbraReach),
          unit: '%',
          onMutate: (o, v) => {
            o.light = normalizeLightConfig(o);
            o.light.shadow.penumbraReach = v;
          },
          commitLabel: 'Alcance da penumbra',
        })
      );
      const shColorLbl = el(
        'span',
        { className: 'font-mono-num', style: { fontSize: '11px', color: 'var(--text-secondary)' } },
        (cfg.shadow.color || '#05070E').toUpperCase()
      );
      shSec.appendChild(
        el('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' } }, [
          el('span', { style: { fontSize: '11px', color: 'var(--text-secondary)' } }, 'Cor da sombra'),
          el('div', { style: { display: 'flex', alignItems: 'center', gap: '6px' } }, [
            shColorLbl,
            el('input', {
              type: 'color',
              'data-light-prop': 'shadowColor',
              value: cfg.shadow.color || '#05070E',
              style: { width: '32px', height: '24px', border: 'none', background: 'transparent', cursor: 'pointer' },
              onInput: (e) => {
                shColorLbl.textContent = e.target.value.toUpperCase();
                previewSelected((o) => {
                  if (o.kind !== 'light') return;
                  o.light = normalizeLightConfig(o);
                  o.light.shadow.color = e.target.value;
                });
              },
              onChange: (e) =>
                updateSelected((o) => {
                  if (o.kind !== 'light') return;
                  o.light = normalizeLightConfig(o);
                  o.light.shadow.color = e.target.value;
                }, 'Cor da sombra'),
            }),
          ]),
        ])
      );
      targetContainer.appendChild(shSec);

      // 4. REFLEXOS (Luz Refletida)
      const refSec = el('div', { className: 'panel-section' });
      refSec.appendChild(el('div', { className: 'panel-title' }, 'Reflexos (Luz Refletida)'));
      refSec.append(
        makeLiveSlider({
          label: 'Intensidade da luz refletida',
          min: 0,
          max: 100,
          step: 1,
          value: Math.round(cfg.reflection.intensity),
          unit: '%',
          onMutate: (o, v) => {
            o.light = normalizeLightConfig(o.light);
            o.light.reflection.intensity = v;
          },
          commitLabel: 'Intensidade do reflexo',
        }),
        makeLiveSlider({
          label: 'Alcance da iluminação indireta',
          min: 5,
          max: 100,
          step: 1,
          value: Math.round(cfg.reflection.range),
          unit: '%',
          onMutate: (o, v) => {
            o.light = normalizeLightConfig(o.light);
            o.light.reflection.range = v;
          },
          commitLabel: 'Alcance da luz refletida',
        }),
        makeLiveSlider({
          label: 'Influência da cor dos objetos',
          min: 0,
          max: 100,
          step: 1,
          value: Math.round(cfg.reflection.objectColorInfluence),
          unit: '%',
          onMutate: (o, v) => {
            o.light = normalizeLightConfig(o.light);
            o.light.reflection.objectColorInfluence = v;
          },
          commitLabel: 'Influência da cor no reflexo',
        }),
        makeLiveSlider({
          label: 'Brilho de contorno (Rim)',
          min: 0,
          max: 100,
          step: 1,
          value: Math.round(cfg.reflection.rimIntensity),
          unit: '%',
          onMutate: (o, v) => {
            o.light = normalizeLightConfig(o.light);
            o.light.reflection.rimIntensity = v;
          },
          commitLabel: 'Brilho de contorno (Rim)',
        })
      );
      targetContainer.appendChild(refSec);
    };

    if (primary?.kind === 'light' && (cat === 'tudo' || cat === 'aparencia')) {
      renderOpticalPropertiesInto(body, primary);
    }

    if (primary?.kind === 'dimension' && (cat === 'tudo' || cat === 'geral' || cat === 'aparencia' || cat === 'transformar')) {
      const dimSec = el('div', { className: 'panel-section' });
      const resolvedDim = resolveDimensionGeometry(doc, primary);
      const m = { ...DEFAULT_DIMENSION_MEASUREMENT, ...(primary.measurement || {}) };
      const st = { ...DEFAULT_DIMENSION_STYLE, ...(primary.style || {}) };
      const pl = { offset: 32, textOffsetX: 0, textOffsetY: 0, angleMode: 'interior', ...(primary.placement || {}) };

      const updateDim = (mutator, label) => {
        updateSelected((o) => {
          if (o.kind !== 'dimension') return;
          mutator(o);
          syncDimensionBBox(doc, o);
        }, label);
      };

      // Live value & associative reference status banner
      dimSec.appendChild(
        el('div', { className: `dim-prop-banner ${resolvedDim?.invalid ? 'is-broken' : ''}` }, [
          el('div', {}, [
            el('div', { style: { fontSize: '10px', opacity: '0.8' } }, resolvedDim?.invalid ? `⚠ ${resolvedDim.invalidReason || 'Referência inválida'}` : (primary.associative !== false ? 'Cota associativa ativa' : 'Cota estática')),
            el('div', { className: 'dim-prop-val font-mono-num' }, resolvedDim?.formattedText || '—'),
          ]),
          resolvedDim?.invalid
            ? el('button', {
                className: 'mini-btn',
                title: 'Tornar cota fixa para remover alerta ou reconecte usando a ferramenta Cota',
                onClick: () => updateDim((o) => { o.associative = false; }, 'Fixar valor da cota'),
              }, 'Fixar')
            : null,
        ])
      );

      // Type & Unit
      const typeSel = el('select', {
        className: 'studio-input',
        onChange: (e) => updateDim((o) => { o.dimensionType = e.target.value; }, 'Tipo de cota'),
      }, DIMENSION_TYPES.map((t) => el('option', { value: t.id }, t.label)));
      typeSel.value = primary.dimensionType || 'linear';

      const unitSel = el('select', {
        className: 'studio-input',
        onChange: (e) => updateDim((o) => {
          o.measurement = { ...DEFAULT_DIMENSION_MEASUREMENT, ...(o.measurement || {}), unit: e.target.value };
        }, 'Unidade da cota'),
      }, DIMENSION_UNITS.map((u) => el('option', { value: u.id }, u.label)));
      unitSel.value = m.unit;

      dimSec.appendChild(el('div', { className: 'dim-prop-grid' }, [
        el('label', { className: 'field-label' }, ['Tipo', typeSel]),
        el('label', { className: 'field-label' }, ['Unidade', unitSel]),
      ]));

      // Precision, Rounding & Decimal Separator
      const precSel = el('select', {
        className: 'studio-input',
        onChange: (e) => updateDim((o) => {
          o.measurement = { ...DEFAULT_DIMENSION_MEASUREMENT, ...(o.measurement || {}), precision: Number(e.target.value) };
        }, 'Precisão decimal'),
      }, [0, 1, 2, 3, 4].map((p) => el('option', { value: String(p) }, `${p} casas`)));
      precSel.value = String(m.precision ?? 1);

      const sepSel = el('select', {
        className: 'studio-input',
        onChange: (e) => updateDim((o) => {
          o.measurement = { ...DEFAULT_DIMENSION_MEASUREMENT, ...(o.measurement || {}), decimalSeparator: e.target.value };
        }, 'Separador decimal'),
      }, [
        el('option', { value: ',' }, 'Vírgula (,)'),
        el('option', { value: '.' }, 'Ponto (.)'),
      ]);
      sepSel.value = m.decimalSeparator === '.' ? '.' : ',';

      dimSec.appendChild(el('div', { className: 'dim-prop-grid' }, [
        el('label', { className: 'field-label' }, ['Precisão', precSel]),
        el('label', { className: 'field-label' }, ['Separador', sepSel]),
      ]));

      // Rounding & Scale
      const roundSel = el('select', {
        className: 'studio-input',
        onChange: (e) => updateDim((o) => {
          o.measurement = { ...DEFAULT_DIMENSION_MEASUREMENT, ...(o.measurement || {}), rounding: e.target.value };
        }, 'Arredondamento'),
      }, [
        el('option', { value: 'round' }, 'Padrão'),
        el('option', { value: 'floor' }, 'Para baixo'),
        el('option', { value: 'ceil' }, 'Para cima'),
      ]);
      roundSel.value = m.rounding || 'round';

      dimSec.appendChild(el('div', { className: 'dim-prop-grid' }, [
        el('label', { className: 'field-label' }, ['Arredondamento', roundSel]),
        el('label', { className: 'field-label' }, ['Escala', el('input', {
          type: 'number',
          className: 'studio-input font-mono-num',
          step: '0.1',
          min: '0.01',
          value: String(m.scaleFactor ?? 1),
          onChange: (e) => updateDim((o) => {
            o.measurement = { ...DEFAULT_DIMENSION_MEASUREMENT, ...(o.measurement || {}), scaleFactor: Math.max(0.01, Number(e.target.value) || 1) };
          }, 'Escala de medida'),
        })]),
      ]));

      // Prefix / Suffix
      dimSec.appendChild(el('div', { className: 'dim-prop-grid' }, [
        el('label', { className: 'field-label' }, ['Prefixo', el('input', {
          type: 'text',
          className: 'studio-input',
          value: m.prefix || '',
          onChange: (e) => updateDim((o) => {
            o.measurement = { ...DEFAULT_DIMENSION_MEASUREMENT, ...(o.measurement || {}), prefix: e.target.value };
          }, 'Prefixo da cota'),
        })]),
        el('label', { className: 'field-label' }, ['Sufixo', el('input', {
          type: 'text',
          className: 'studio-input',
          value: m.suffix || '',
          onChange: (e) => updateDim((o) => {
            o.measurement = { ...DEFAULT_DIMENSION_MEASUREMENT, ...(o.measurement || {}), suffix: e.target.value };
          }, 'Sufixo da cota'),
        })]),
      ]));

      // Tolerance
      dimSec.appendChild(el('label', { className: 'sb-opt-row' }, [
        el('input', {
          type: 'checkbox',
          className: 'sb-opt-check',
          checked: Boolean(m.showTolerance),
          onChange: (e) => updateDim((o) => {
            o.measurement = { ...DEFAULT_DIMENSION_MEASUREMENT, ...(o.measurement || {}), showTolerance: e.target.checked };
          }, 'Exibir tolerância'),
        }),
        el('span', { className: 'sb-opt-label' }, 'Exibir tolerância (±)'),
      ]));
      if (m.showTolerance) {
        dimSec.appendChild(el('div', { className: 'dim-prop-grid' }, [
          el('label', { className: 'field-label' }, ['Tol. +', el('input', {
            type: 'number',
            className: 'studio-input font-mono-num',
            step: '0.05',
            value: String(m.tolerancePlus ?? 0.1),
            onChange: (e) => updateDim((o) => {
              o.measurement = { ...DEFAULT_DIMENSION_MEASUREMENT, ...(o.measurement || {}), tolerancePlus: Math.abs(Number(e.target.value) || 0) };
            }, 'Tolerância positiva'),
          })]),
          el('label', { className: 'field-label' }, ['Tol. −', el('input', {
            type: 'number',
            className: 'studio-input font-mono-num',
            step: '0.05',
            value: String(m.toleranceMinus ?? 0.1),
            onChange: (e) => updateDim((o) => {
              o.measurement = { ...DEFAULT_DIMENSION_MEASUREMENT, ...(o.measurement || {}), toleranceMinus: Math.abs(Number(e.target.value) || 0) };
            }, 'Tolerância negativa'),
          })]),
        ]));
      }

      // Style: line color, text color, width, font size, arrows
      dimSec.appendChild(el('div', { className: 'dim-prop-grid' }, [
        el('label', { className: 'field-label' }, ['Cor linha', el('input', {
          type: 'color',
          className: 'studio-input',
          value: st.stroke || '#38BDF8',
          onInput: (e) => updateDim((o) => { o.style = { ...DEFAULT_DIMENSION_STYLE, ...(o.style || {}), stroke: e.target.value }; }, 'Cor da linha'),
        })]),
        el('label', { className: 'field-label' }, ['Cor texto', el('input', {
          type: 'color',
          className: 'studio-input',
          value: st.textColor || '#F8FAFC',
          onInput: (e) => updateDim((o) => { o.style = { ...DEFAULT_DIMENSION_STYLE, ...(o.style || {}), textColor: e.target.value }; }, 'Cor do texto'),
        })]),
      ]));

      dimSec.appendChild(el('div', { className: 'dim-prop-grid' }, [
        el('label', { className: 'field-label' }, ['Espessura', el('input', {
          type: 'number',
          className: 'studio-input font-mono-num',
          min: '0.5', max: '12', step: '0.25',
          value: String(st.strokeWidth ?? 1.25),
          onChange: (e) => updateDim((o) => { o.style = { ...DEFAULT_DIMENSION_STYLE, ...(o.style || {}), strokeWidth: Math.max(0.5, Number(e.target.value) || 1) }; }, 'Espessura da cota'),
        })]),
        el('label', { className: 'field-label' }, ['Tam. texto', el('input', {
          type: 'number',
          className: 'studio-input font-mono-num',
          min: '6', max: '72', step: '1',
          value: String(st.fontSize ?? 12),
          onChange: (e) => updateDim((o) => { o.style = { ...DEFAULT_DIMENSION_STYLE, ...(o.style || {}), fontSize: Math.max(6, Number(e.target.value) || 12) }; }, 'Tamanho do texto'),
        })]),
      ]));

      const arrowSel = el('select', {
        className: 'studio-input',
        onChange: (e) => updateDim((o) => { o.style = { ...DEFAULT_DIMENSION_STYLE, ...(o.style || {}), arrowType: e.target.value }; }, 'Tipo de seta'),
      }, DIMENSION_ARROW_TYPES.map((a) => el('option', { value: a.id }, a.label)));
      arrowSel.value = st.arrowType || 'arrow';

      const textPosSel = el('select', {
        className: 'studio-input',
        onChange: (e) => updateDim((o) => { o.style = { ...DEFAULT_DIMENSION_STYLE, ...(o.style || {}), textPosition: e.target.value }; }, 'Posição do texto'),
      }, [
        el('option', { value: 'center' }, 'Centro'),
        el('option', { value: 'above' }, 'Acima'),
        el('option', { value: 'below' }, 'Abaixo'),
      ]);
      textPosSel.value = st.textPosition || 'center';

      dimSec.appendChild(el('div', { className: 'dim-prop-grid' }, [
        el('label', { className: 'field-label' }, ['Seta', arrowSel]),
        el('label', { className: 'field-label' }, ['Texto', textPosSel]),
      ]));

      // Offset, Arrow Size, Extension Length
      dimSec.appendChild(el('div', { className: 'dim-prop-grid' }, [
        el('label', { className: 'field-label' }, ['Afastamento', el('input', {
          type: 'number',
          className: 'studio-input font-mono-num',
          step: '2',
          value: String(Math.round(pl.offset ?? 32)),
          onChange: (e) => updateDim((o) => { o.placement = { ...(o.placement || {}), offset: Number(e.target.value) || 0, linePos: undefined }; }, 'Afastamento da cota'),
        })]),
        el('label', { className: 'field-label' }, ['Tam. seta', el('input', {
          type: 'number',
          className: 'studio-input font-mono-num',
          min: '2', max: '32', step: '1',
          value: String(st.arrowSize ?? 8),
          onChange: (e) => updateDim((o) => { o.style = { ...DEFAULT_DIMENSION_STYLE, ...(o.style || {}), arrowSize: Math.max(2, Number(e.target.value) || 8) }; }, 'Tamanho da seta'),
        })]),
      ]));

      dimSec.appendChild(el('div', { className: 'dim-prop-grid' }, [
        el('label', { className: 'field-label' }, ['Linha aux. (0=auto)', el('input', {
          type: 'number',
          className: 'studio-input font-mono-num',
          min: '0', max: '400', step: '2',
          value: String(st.extensionLength ?? 0),
          onChange: (e) => updateDim((o) => { o.style = { ...DEFAULT_DIMENSION_STYLE, ...(o.style || {}), extensionLength: Math.max(0, Number(e.target.value) || 0) }; }, 'Comprimento linha auxiliar'),
        })]),
        el('label', { className: 'field-label' }, ['Overshoot', el('input', {
          type: 'number',
          className: 'studio-input font-mono-num',
          min: '0', max: '64', step: '1',
          value: String(st.extensionOvershoot ?? 6),
          onChange: (e) => updateDim((o) => { o.style = { ...DEFAULT_DIMENSION_STYLE, ...(o.style || {}), extensionOvershoot: Math.max(0, Number(e.target.value) || 0) }; }, 'Overshoot da linha auxiliar'),
        })]),
      ]));

      // Actions: Flip arrows, Toggle angle mode, Associative
      dimSec.appendChild(el('div', { className: 'dim-prop-grid' }, [
        el('button', {
          className: 'mini-btn',
          onClick: () => updateDim((o) => {
            o.style = { ...DEFAULT_DIMENSION_STYLE, ...(o.style || {}), flipArrows: !(o.style?.flipArrows) };
          }, 'Inverter setas'),
        }, st.flipArrows ? 'Setas: Invertidas' : 'Inverter setas'),
        primary.dimensionType === 'angular'
          ? el('button', {
              className: 'mini-btn',
              onClick: () => updateDim((o) => {
                const cur = o.placement?.angleMode === 'exterior' ? 'interior' : 'exterior';
                o.placement = { ...(o.placement || {}), angleMode: cur };
              }, 'Alternar ângulo interno/externo'),
            }, pl.angleMode === 'exterior' ? 'Ângulo: Externo' : 'Ângulo: Interno')
          : el('label', { className: 'sb-opt-row', style: { margin: '0' } }, [
              el('input', {
                type: 'checkbox',
                className: 'sb-opt-check',
                checked: primary.associative !== false,
                onChange: (e) => updateDim((o) => { o.associative = e.target.checked; }, 'Associatividade da cota'),
              }),
              el('span', { className: 'sb-opt-label' }, 'Associativa'),
            ]),
      ]));

      body.appendChild(dimSec);
    }

    // OBJECTS ON PATH INSPECTOR (group or linked instance)
    const oopGroupId = primary?.objectsOnPathMeta?.live
      ? primary.id
      : (primary?.oopInstanceMeta?.groupId || null);
    const oopGroup = oopGroupId ? doc.objects?.[oopGroupId] : null;
    if (oopGroup?.objectsOnPathMeta?.live && (cat === 'tudo' || cat === 'geral' || cat === 'transformar' || cat === 'aparencia')) {
      const oopSec = el('div', { className: 'panel-section' });
      const meta = oopGroup.objectsOnPathMeta;
      const cfg = meta.config || OOP_DEFAULT_CONFIG;
      const d = { ...OOP_DEFAULT_CONFIG.distribution, ...(cfg.distribution || {}) };
      const o = { ...OOP_DEFAULT_CONFIG.orientation, ...(cfg.orientation || {}) };
      const t = { ...OOP_DEFAULT_CONFIG.transform, ...(cfg.transform || {}) };
      const ap = { ...OOP_DEFAULT_CONFIG.appearance, ...(cfg.appearance || {}) };
      const isBroken = Boolean(meta.brokenReason);
      const isInstanceSel = primary.id !== oopGroup.id && Boolean(primary.oopInstanceMeta);

      const applyOopPatch = (patch, label = 'Atualizar Objetos no Caminho') => {
        const nextDoc = updateObjectsOnPathInDoc(doc, oopGroup.id, patch);
        callbacks.onCommitDoc?.(nextDoc, label);
      };

      oopSec.appendChild(el('div', { className: 'section-header' }, [
        el('span', { className: 'section-title' }, 'Objetos no Caminho'),
        el('span', { className: 'font-mono-num', style: { fontSize: '10.5px', color: isBroken ? '#FCD34D' : '#34D399' } },
          isBroken ? 'Vínculo quebrado' : (meta.associative !== false ? 'Associativo' : 'Pausado')),
      ]));

      oopSec.appendChild(el('div', { className: `dim-prop-banner ${isBroken ? 'is-broken' : ''}` }, [
        el('div', {}, [
          el('div', { className: 'dim-prop-val font-mono-num', style: { color: isBroken ? '#FCD34D' : '#34D399' } },
            isBroken ? meta.brokenReason : `${(oopGroup.childIds || []).length} instâncias`),
          el('div', { style: { fontSize: '10.5px', opacity: '0.85' } },
            `Comp.: ${Math.round(meta.totalLength || 0)}px • Útil: ${Math.round(meta.usefulLength || 0)}px${meta.curvatureWarning ? ' • Curva fechada ⚠' : ''}`),
        ]),
        isInstanceSel
          ? el('button', {
              className: 'mini-btn',
              title: 'Desvincular esta instância sem afetar as demais',
              onClick: () => {
                const nextDoc = unlinkObjectsOnPathInstance(doc, oopGroup.id, primary.id);
                callbacks.onCommitDoc?.(nextDoc, 'Desvincular instância do caminho');
                callbacks.onSelectIds?.([primary.id]);
              },
            }, 'Desvincular')
          : null,
      ].filter(Boolean)));

      const hostOptions = Object.values(doc.objects || {}).filter((cand) => {
        if (!cand || cand.visible === false) return false;
        if (cand.id === oopGroup.id) return false;
        if (cand.oopInstanceMeta?.groupId === oopGroup.id) return false;
        if (oopGroup.artboardId && cand.artboardId && cand.artboardId !== oopGroup.artboardId) return false;
        return cand.kind === 'path' || cand.kind === 'shape';
      });
      if (hostOptions.length > 0) {
        oopSec.appendChild(el('label', { className: 'field-label', style: { marginBottom: '6px' } }, [
          'Objeto guia (caminho)',
          el('select', {
            className: 'studio-input',
            value: meta.pathId || '',
            onChange: (e) => {
              const nextPathId = e.target.value;
              if (!nextPathId || nextPathId === meta.pathId) return;
              const nextDoc = updateObjectsOnPathInDoc(doc, oopGroup.id, {}, { pathId: nextPathId });
              callbacks.onCommitDoc?.(nextDoc, 'Trocar objeto guia (caminho)');
            },
          }, hostOptions.map((cand) =>
            el('option', { value: cand.id, selected: cand.id === meta.pathId },
              cand.name || (cand.kind === 'shape' ? `Forma (${cand.shapeKind || 'shape'})` : 'Caminho'))
          )),
        ]));
      }

      // Distribution mode & primary parameters
      oopSec.appendChild(el('div', { className: 'dim-prop-grid' }, [
        el('label', { className: 'field-label' }, ['Distribuição', el('select', {
          className: 'studio-input',
          value: d.mode,
          onChange: (e) => applyOopPatch({ distribution: { mode: e.target.value } }, 'Modo de distribuição'),
        }, OOP_DISTRIBUTION_MODES.map((m) => el('option', { value: m.id, selected: d.mode === m.id }, m.label)))]),
        el('label', { className: 'field-label' }, ['Espaçamento', el('select', {
          className: 'studio-input',
          value: d.spacingMode,
          onChange: (e) => applyOopPatch({ distribution: { spacingMode: e.target.value } }, 'Modo de espaçamento'),
        }, OOP_SPACING_MODES.map((m) => el('option', { value: m.id, selected: d.spacingMode === m.id }, m.label)))]),
      ]));

      oopSec.appendChild(el('div', { className: 'dim-prop-grid' }, [
        el('label', { className: 'field-label' }, ['Quantidade', el('input', {
          type: 'number', className: 'studio-input font-mono-num', min: '1', max: '240', step: '1',
          value: String(Math.round(d.count ?? 8)),
          onChange: (e) => applyOopPatch({ distribution: { count: Math.max(1, Number(e.target.value) || 1) } }, 'Quantidade no caminho'),
        })]),
        el('label', { className: 'field-label' }, ['Distância (px)', el('input', {
          type: 'number', className: 'studio-input font-mono-num', min: '1', max: '1000', step: '2',
          value: String(Math.round(d.spacing ?? 56)),
          onChange: (e) => applyOopPatch({ distribution: { spacing: Math.max(1, Number(e.target.value) || 40) } }, 'Espaçamento no caminho'),
        })]),
      ]));

      if (d.mode === 'percent') {
        oopSec.appendChild(el('label', { className: 'field-label' }, ['Porcentagens (vírgula)', el('input', {
          type: 'text', className: 'studio-input font-mono-num',
          value: (d.percentages || [0, 25, 50, 75, 100]).join(', '),
          onChange: (e) => {
            const arr = String(e.target.value).split(/[,\s;]+/).map((s) => Number(s)).filter((n) => Number.isFinite(n));
            if (arr.length > 0) applyOopPatch({ distribution: { percentages: arr } }, 'Posições percentuais');
          },
        })]));
      }

      if (d.mode === 'variable') {
        oopSec.appendChild(el('div', { className: 'dim-prop-grid' }, [
          el('label', { className: 'field-label' }, ['Semente', el('input', {
            type: 'number', className: 'studio-input font-mono-num', min: '1', max: '99999',
            value: String(d.seed ?? 1337),
            onChange: (e) => applyOopPatch({ distribution: { seed: Math.max(1, Number(e.target.value) || 1) } }, 'Semente de variação'),
          })]),
          el('label', { className: 'field-label' }, ['Var. espaço %', el('input', {
            type: 'number', className: 'studio-input font-mono-num', min: '0', max: '80', step: '5',
            value: String(Math.round((d.spacingJitter ?? 0.15) * 100)),
            onChange: (e) => applyOopPatch({ distribution: { spacingJitter: Math.max(0, Math.min(80, Number(e.target.value) || 0)) / 100 } }, 'Variação de espaço'),
          })]),
          el('label', { className: 'field-label' }, ['Var. escala %', el('input', {
            type: 'number', className: 'studio-input font-mono-num', min: '0', max: '80', step: '5',
            value: String(Math.round((d.scaleJitter ?? 0.2) * 100)),
            onChange: (e) => applyOopPatch({ distribution: { scaleJitter: Math.max(0, Math.min(80, Number(e.target.value) || 0)) / 100 } }, 'Variação de escala'),
          })]),
          el('label', { className: 'field-label' }, ['Var. rot. (°)', el('input', {
            type: 'number', className: 'studio-input font-mono-num', min: '0', max: '180', step: '2',
            value: String(Math.round(d.rotationJitter ?? 18)),
            onChange: (e) => applyOopPatch({ distribution: { rotationJitter: Math.max(0, Number(e.target.value) || 0) } }, 'Variação de rotação'),
          })]),
        ]));
      }

      // Path offsets & orientation
      oopSec.appendChild(el('div', { className: 'dim-prop-grid' }, [
        el('label', { className: 'field-label' }, ['Offset inicial', el('input', {
          type: 'number', className: 'studio-input font-mono-num', min: '0', max: '2000', step: '2',
          value: String(Math.round(d.startOffset ?? 0)),
          onChange: (e) => applyOopPatch({ distribution: { startOffset: Math.max(0, Number(e.target.value) || 0) } }, 'Offset inicial'),
        })]),
        el('label', { className: 'field-label' }, ['Offset final', el('input', {
          type: 'number', className: 'studio-input font-mono-num', min: '0', max: '2000', step: '2',
          value: String(Math.round(d.endOffset ?? 0)),
          onChange: (e) => applyOopPatch({ distribution: { endOffset: Math.max(0, Number(e.target.value) || 0) } }, 'Offset final'),
        })]),
      ]));

      oopSec.appendChild(el('div', { className: 'dim-prop-grid' }, [
        el('label', { className: 'field-label' }, ['Orientação', el('select', {
          className: 'studio-input',
          value: o.mode,
          onChange: (e) => applyOopPatch({ orientation: { mode: e.target.value } }, 'Orientação no caminho'),
        }, OOP_ORIENTATION_MODES.map((m) => el('option', { value: m.id, selected: o.mode === m.id }, m.label)))]),
        el('label', { className: 'field-label' }, ['Alinhamento', el('select', {
          className: 'studio-input',
          value: o.alignment,
          onChange: (e) => applyOopPatch({ orientation: { alignment: e.target.value } }, 'Alinhamento no caminho'),
        }, OOP_ALIGNMENT_MODES.map((m) => el('option', { value: m.id, selected: o.alignment === m.id }, m.label)))]),
      ]));

      oopSec.appendChild(el('div', { className: 'dim-prop-grid' }, [
        el('label', { className: 'field-label' }, ['Cantos agudos', el('select', {
          className: 'studio-input',
          value: o.cornerMode,
          onChange: (e) => applyOopPatch({ orientation: { cornerMode: e.target.value } }, 'Suavidade em cantos'),
        }, OOP_CORNER_MODES.map((m) => el('option', { value: m.id, selected: o.cornerMode === m.id }, m.label)))]),
        el('label', { className: 'field-label' }, ['Rot. extra (°)', el('input', {
          type: 'number', className: 'studio-input font-mono-num', min: '-360', max: '360', step: '5',
          value: String(Math.round(o.rotationOffset ?? 0)),
          onChange: (e) => applyOopPatch({ orientation: { rotationOffset: Number(e.target.value) || 0 } }, 'Rotação adicional'),
        })]),
      ]));

      // Scale & normal offset
      oopSec.appendChild(el('div', { className: 'dim-prop-grid' }, [
        el('label', { className: 'field-label' }, ['Escala ini.', el('input', {
          type: 'number', className: 'studio-input font-mono-num', min: '0.1', max: '6', step: '0.05',
          value: String(Number((t.scaleStart ?? 1).toFixed(2))),
          onChange: (e) => applyOopPatch({ transform: { scaleStart: Math.max(0.05, Number(e.target.value) || 1) } }, 'Escala inicial'),
        })]),
        el('label', { className: 'field-label' }, ['Escala fim', el('input', {
          type: 'number', className: 'studio-input font-mono-num', min: '0.1', max: '6', step: '0.05',
          value: String(Number((t.scaleEnd ?? 1).toFixed(2))),
          onChange: (e) => applyOopPatch({ transform: { scaleEnd: Math.max(0.05, Number(e.target.value) || 1) } }, 'Escala final'),
        })]),
        el('label', { className: 'field-label' }, ['Offset N (px)', el('input', {
          type: 'number', className: 'studio-input font-mono-num', min: '-500', max: '500', step: '2',
          value: String(Math.round(t.normalOffset ?? 0)),
          onChange: (e) => applyOopPatch({ transform: { normalOffset: Number(e.target.value) || 0 } }, 'Offset lateral'),
        })]),
        el('label', { className: 'field-label' }, ['Curva escala', el('select', {
          className: 'studio-input',
          value: t.scaleCurve || 'linear',
          onChange: (e) => applyOopPatch({ transform: { scaleCurve: e.target.value } }, 'Curva de escala'),
        }, OOP_SCALE_CURVES.map((c) => el('option', { value: c.id, selected: t.scaleCurve === c.id }, c.label)))]),
      ]));

      // Quick toggles
      oopSec.appendChild(el('div', { className: 'dim-prop-grid' }, [
        el('label', { className: 'sb-opt-row', style: { margin: '0' } }, [
          el('input', {
            type: 'checkbox', className: 'sb-opt-check', checked: d.closedLoop !== false,
            onChange: (e) => applyOopPatch({ distribution: { closedLoop: e.target.checked } }, 'Loop em caminho fechado'),
          }),
          el('span', { className: 'sb-opt-label' }, 'Loop fechado'),
        ]),
        el('label', { className: 'sb-opt-row', style: { margin: '0' } }, [
          el('input', {
            type: 'checkbox', className: 'sb-opt-check', checked: Boolean(d.reversePath),
            onChange: (e) => applyOopPatch({ distribution: { reversePath: e.target.checked } }, 'Inverter caminho'),
          }),
          el('span', { className: 'sb-opt-label' }, 'Inverter cam.'),
        ]),
        el('label', { className: 'sb-opt-row', style: { margin: '0' } }, [
          el('input', {
            type: 'checkbox', className: 'sb-opt-check', checked: Boolean(o.reverseOrientation),
            onChange: (e) => applyOopPatch({ orientation: { reverseOrientation: e.target.checked } }, 'Inverter orientação'),
          }),
          el('span', { className: 'sb-opt-label' }, 'Inverter 180°'),
        ]),
        el('label', { className: 'sb-opt-row', style: { margin: '0' } }, [
          el('input', {
            type: 'checkbox', className: 'sb-opt-check', checked: Boolean(ap.hideSources),
            onChange: (e) => applyOopPatch({ appearance: { hideSources: e.target.checked } }, 'Visibilidade dos originais'),
          }),
          el('span', { className: 'sb-opt-label' }, 'Ocultar orig.'),
        ]),
      ]));

      // Actions: Select path, Select source, Expand, Delete
      oopSec.appendChild(el('div', { className: 'dim-prop-grid' }, [
        el('button', {
          className: 'mini-btn',
          onClick: () => { if (doc.objects?.[meta.pathId]) callbacks.onSelectIds?.([meta.pathId]); },
        }, 'Editar caminho'),
        el('button', {
          className: 'mini-btn',
          onClick: () => {
            const alive = (meta.sourceObjectIds || []).filter((id) => doc.objects?.[id]);
            if (alive.length > 0) callbacks.onSelectIds?.(alive);
          },
        }, 'Editar original'),
        el('button', {
          className: 'mini-btn',
          onClick: () => {
            const nextDoc = expandObjectsOnPathInDoc(doc, oopGroup.id);
            callbacks.onCommitDoc?.(nextDoc, 'Expandir Objetos no Caminho');
          },
        }, 'Expandir'),
        el('button', {
          className: 'mini-btn',
          style: { color: '#FCA5A5' },
          onClick: () => {
            const nextDoc = removeObjectsOnPathInDoc(doc, oopGroup.id);
            callbacks.onCommitDoc?.(nextDoc, 'Excluir distribuição no caminho');
            callbacks.onSelectIds?.([]);
          },
        }, 'Excluir'),
      ]));

      body.appendChild(oopSec);
    }

    // GERAL
    if (cat === 'tudo' || cat === 'geral') {
      const sec = el('div', { className: 'panel-section' });
      if (primary) {
        sec.appendChild(
          el('label', { className: 'field-label' }, [
            'Nome do objeto',
            commitEnter(
              el('input', {
                type: 'text',
                className: 'studio-input',
                value: primary.name,
                onChange: (e) => updateSelected((o) => { o.name = e.target.value; }, 'Renomear objeto'),
              })
            ),
          ])
        );
      } else {
        sec.appendChild(el('div', { style: { fontWeight: '700' } }, `${selectedObjs.length} objetos selecionados`));
      }

      sec.appendChild(el('span', { style: { fontSize: '11px', color: 'var(--text-secondary)' } }, 'Alinhar'));
      sec.appendChild(
        el('div', { className: 'grid-6' }, [
          el('button', { className: 'studio-btn', title: 'Esquerda', onClick: () => alignSelection('left') }, icon('alignObjLeft', 14)),
          el('button', { className: 'studio-btn', title: 'Centro Horizontal', onClick: () => alignSelection('centerX') }, icon('alignObjCenterX', 14)),
          el('button', { className: 'studio-btn', title: 'Direita', onClick: () => alignSelection('right') }, icon('alignObjRight', 14)),
          el('button', { className: 'studio-btn', title: 'Topo', onClick: () => alignSelection('top') }, icon('alignObjTop', 14)),
          el('button', { className: 'studio-btn', title: 'Centro Vertical', onClick: () => alignSelection('centerY') }, icon('alignObjCenterY', 14)),
          el('button', { className: 'studio-btn', title: 'Base', onClick: () => alignSelection('bottom') }, icon('alignObjBottom', 14)),
        ])
      );

      if (selectedObjs.length >= 3) {
        sec.appendChild(
          el('div', { className: 'grid-2' }, [
            el('button', { className: 'studio-btn', onClick: () => distributeSelection('x') }, 'Distribuir H'),
            el('button', { className: 'studio-btn', onClick: () => distributeSelection('y') }, 'Distribuir V'),
          ])
        );
      }

      if (primary) {
        sec.appendChild(el('span', { style: { fontSize: '11px', color: 'var(--text-secondary)' } }, 'Ordem'));
        sec.appendChild(
          el('div', { className: 'grid-4' }, [
            el('button', { className: 'studio-btn', title: 'Trazer para frente', onClick: () => changeOrder(primary, 'front') }, icon('arrowUpToLine', 14)),
            el('button', { className: 'studio-btn', onClick: () => changeOrder(primary, 'forward') }, '+1'),
            el('button', { className: 'studio-btn', onClick: () => changeOrder(primary, 'backward') }, '-1'),
            el('button', { className: 'studio-btn', title: 'Enviar para trás', onClick: () => changeOrder(primary, 'back') }, icon('arrowDownToLine', 14)),
          ])
        );
      }

      const pfAnalysis = analyzePathfinderSelection(doc, selectedObjs.map((o) => o.id), state.pathfinderConfig);
      if (pfAnalysis.canRunMultiOp || pfAnalysis.canReleaseCompound) {
        sec.appendChild(
          el('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: '4px' } }, [
            el('span', { style: { fontSize: '11px', color: 'var(--text-secondary)', fontWeight: '600' } }, 'Pathfinder'),
            callbacks.onOpenPathfinder
              ? el(
                  'button',
                  {
                    className: 'studio-btn outline',
                    style: { padding: '2px 7px', fontSize: '10px', height: '22px' },
                    title: 'Abrir painel flutuante do Pathfinder com opções avançadas (B)',
                    onClick: () => callbacks.onOpenPathfinder(),
                  },
                  'Opções'
                )
              : null,
          ])
        );
        if (pfAnalysis.canRunMultiOp) {
          sec.appendChild(
            el(
              'div',
              { className: 'pf-grid-4' },
              PATHFINDER_SHAPE_MODES.map((m) =>
                el(
                  'button',
                  {
                    className: 'studio-btn pf-op-btn compact',
                    title: `${m.label}: ${m.desc}`,
                    onClick: () => runBoolean(m.id),
                  },
                  [icon(m.icon, 15), el('span', {}, m.shortLabel)]
                )
              )
            )
          );
          sec.appendChild(
            el(
              'div',
              { className: 'pf-grid-3' },
              PATHFINDER_OPS.map((op) =>
                el(
                  'button',
                  {
                    className: 'studio-btn pf-op-btn compact',
                    title: `${op.label}: ${op.desc}`,
                    onClick: () => runBoolean(op.id),
                  },
                  [icon(op.icon, 15), el('span', {}, op.shortLabel)]
                )
              )
            )
          );
        }
        sec.appendChild(
          el(
            'div',
            { className: 'pf-grid-3' },
            PATHFINDER_EXTRAS.map((ex) => {
              const enabled =
                ex.id === 'makeCompound'
                  ? pfAnalysis.canMakeCompound
                  : ex.id === 'releaseCompound'
                  ? pfAnalysis.canReleaseCompound
                  : pfAnalysis.canExpandStroke;
              return el(
                'button',
                {
                  className: 'studio-btn pf-op-btn compact',
                  disabled: !enabled,
                  title: `${ex.label}: ${ex.desc}`,
                  onClick: () => runBoolean(ex.id),
                },
                [icon(ex.icon, 15), el('span', {}, ex.shortLabel)]
              );
            })
          )
        );
      }

      if (selectedObjs.length >= 2 && selectedObjs.every((o) => o.kind === 'shape' || o.kind === 'path')) {
        const runVertexConnect = (mode, label) => {
          const res = connectObjectsWithVertexSegments(doc, selectedObjs.map((o) => o.id), { mode });
          if (res.createdIds.length > 0) {
            callbacks.onCommitDoc(res.nextDoc, label);
            callbacks.onSelectIds(res.mergedId ? [res.mergedId] : res.createdIds);
          } else {
            callbacks.onNotify?.('Não foi possível conectar os vértices selecionados.', 'info');
          }
        };

        sec.appendChild(el('span', { style: { fontSize: '11px', color: 'var(--text-secondary)' } }, 'Conexão Neural nos Vértices'));
        sec.appendChild(
          el('div', { className: 'grid-2' }, [
            el(
              'button',
              {
                className: 'studio-btn primary',
                'data-connect-mode': 'single',
                title: 'Conecta os vértices mais favoráveis entre os objetos selecionados sem cruzar o interior',
                onClick: () => runVertexConnect('single', 'Conectar objetos pelos vértices'),
              },
              'Seg. Vértices'
            ),
            el(
              'button',
              {
                className: 'studio-btn',
                'data-connect-mode': 'double',
                title: 'Cria uma ponte com 2 segmentos externos não cruzados entre os vértices',
                onClick: () => runVertexConnect('double', 'Conectar vértices (Ponte Dupla)'),
              },
              'Ponte Dupla'
            ),
            el(
              'button',
              {
                className: 'studio-btn',
                'data-connect-mode': 'smooth',
                title: 'Conecta vértices com curva Bézier alinhada às tangentes dos objetos',
                onClick: () => runVertexConnect('smooth', 'Conectar vértices (Curva)'),
              },
              'Curva Tangente'
            ),
            el(
              'button',
              {
                className: 'studio-btn',
                'data-connect-mode': 'merge',
                title: 'Conecta e funde os objetos e o segmento de ligação em um único caminho',
                onClick: () => runVertexConnect('merge', 'Fundir objetos com conexão'),
              },
              'Fundir + Seg.'
            ),
          ])
        );
      }

      if (selectedObjs.length > 1) {
        const opacities = new Set(selectedObjs.map((o) => Math.round((o.opacity ?? 1) * 100)));
        const blends = new Set(selectedObjs.map((o) => o.blendMode || 'normal'));
        const isMixedOp = opacities.size > 1;
        const isMixedBlend = blends.size > 1;
        const opVal = isMixedOp ? 100 : Array.from(opacities)[0];

        const multiOpLbl = el('span', { style: { color: 'var(--text-secondary)' } }, `Opacidade (${isMixedOp ? 'Misto' : `${opVal}%`})`);
        const multiBlendSel = el(
          'select',
          {
            className: 'studio-input',
            onChange: (e) => {
              if (!e.target.value) return;
              updateSelected((o) => { o.blendMode = e.target.value; }, 'Mesclagem em lote');
            },
          },
          [
            isMixedBlend ? el('option', { value: '' }, 'Mesclagem: Misto') : null,
            ...BLEND_MODES.map((b) => el('option', { value: b.id }, b.label)),
          ].filter(Boolean)
        );
        multiBlendSel.value = isMixedBlend ? '' : Array.from(blends)[0];

        sec.append(
          el('label', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' } }, [
            multiOpLbl,
            el('input', {
              type: 'range',
              min: '0',
              max: '100',
              value: opVal,
              style: { width: '112px', accentColor: 'var(--accent-primary)' },
              onInput: (e) => { multiOpLbl.textContent = `Opacidade (${e.target.value}%)`; },
              onChange: (e) => updateSelected((o) => { o.opacity = Number(e.target.value) / 100; }, 'Opacidade em lote'),
            }),
          ]),
          el('label', { className: 'field-label' }, ['Modo de mesclagem', multiBlendSel]),
          el('div', { className: 'grid-3' }, [
            el('button', {
              className: 'studio-btn',
              onClick: () => {
                const res = groupObjects(doc, state.selectedIds);
                if (res.groupId) {
                  callbacks.onCommitDoc(res.nextDoc, res.label);
                  callbacks.onSelectIds([res.groupId]);
                }
              },
            }, [icon('group', 13), 'Agrupar']),
            el('button', {
              className: 'studio-btn',
              title: 'Criar Máscara de Recorte (objeto do topo recorta os demais)',
              onClick: () => {
                const res = createMaskGroup(doc, state.selectedIds, 'clip', true);
                if (res.groupId) {
                  callbacks.onCommitDoc(res.nextDoc, res.label);
                  callbacks.onSelectIds([res.groupId]);
                }
              },
            }, [icon('mask', 13), 'Recorte']),
            el('button', {
              className: 'studio-btn',
              title: 'Criar Máscara de Opacidade (objeto do topo define transparência)',
              onClick: () => {
                const res = createMaskGroup(doc, state.selectedIds, 'opacity', true);
                if (res.groupId) {
                  callbacks.onCommitDoc(res.nextDoc, res.label);
                  callbacks.onSelectIds([res.groupId]);
                }
              },
            }, [icon('opacityMask', 13), 'Opacidade']),
          ])
        );
      }

      if (primary?.kind === 'group') {
        const isClip = Boolean(primary.hasClipMask);
        const isOp = Boolean(primary.hasOpacityMask);
        const isMasked = isClip || isOp;
        const activeMode = isClip ? 'clip' : isOp ? 'opacity' : 'none';
        const maskChildId = isMasked && primary.childIds?.length > 1 ? primary.childIds[0] : null;
        const maskChildObj = maskChildId ? doc.objects[maskChildId] : null;
        const contentChildIds = isMasked && primary.childIds?.length > 1 ? primary.childIds.slice(1) : [];

        const maskCard = el('div', {
          className: 'studio-card',
          style: { padding: '8px', display: 'flex', flexDirection: 'column', gap: '8px' },
        });

        maskCard.appendChild(
          el('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px' } }, [
            el('span', { style: { fontSize: '11px', fontWeight: '600', color: 'var(--text-primary)', display: 'inline-flex', alignItems: 'center', gap: '5px' } }, [
              icon(isOp ? 'opacityMask' : 'mask', 13),
              'Máscara',
            ]),
            maskChildObj
              ? el('span', {
                  style: {
                    fontSize: '10px',
                    color: 'var(--text-secondary)',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                    maxWidth: '125px',
                  },
                  title: `Objeto máscara: ${maskChildObj.name || maskChildObj.kind}`,
                }, maskChildObj.name || maskChildObj.kind)
              : null,
          ])
        );

        maskCard.appendChild(
          el('div', { className: 'grid-3', style: { gap: '4px' } }, [
            ['none', 'Nenhuma'],
            ['clip', 'Recorte'],
            ['opacity', 'Opacidade'],
          ].map(([mId, mLbl]) =>
            el('button', {
              type: 'button',
              className: activeMode === mId ? 'studio-btn primary' : 'studio-btn outline',
              style: { height: '24px', fontSize: '10px', padding: '0 6px' },
              onClick: () => {
                const res = switchMaskMode(doc, primary.id, mId);
                if (res.label) callbacks.onCommitDoc(res.nextDoc, res.label);
              },
            }, mLbl)
          ))
        );

        if (isMasked && maskChildId) {
          maskCard.appendChild(
            el('div', { className: 'grid-2', style: { gap: '4px' } }, [
              el('button', {
                type: 'button',
                className: 'studio-btn',
                style: { height: '25px', fontSize: '10.5px' },
                title: 'Selecionar diretamente o objeto que define a máscara para mover ou redimensionar',
                onClick: () => callbacks.onSelectIds([maskChildId]),
              }, 'Editar Máscara'),
              el('button', {
                type: 'button',
                className: 'studio-btn',
                style: { height: '25px', fontSize: '10.5px' },
                title: 'Selecionar o conteúdo mascarado dentro do grupo',
                onClick: () => {
                  if (contentChildIds.length > 0) callbacks.onSelectIds(contentChildIds);
                },
              }, 'Editar Conteúdo'),
            ])
          );

          if ((primary.childIds || []).length > 2) {
            const childSel = el('select', {
              className: 'studio-input',
              style: { width: '100%', height: '25px', fontSize: '11px' },
              onChange: (e) => {
                const res = setMaskObjectFromChild(doc, primary.id, e.target.value);
                if (res.label) callbacks.onCommitDoc(res.nextDoc, res.label);
              },
            }, primary.childIds.map((cid) => {
              const co = doc.objects[cid];
              return el('option', { value: cid }, co?.name || co?.kind || cid);
            }));
            childSel.value = maskChildId;
            maskCard.appendChild(
              el('label', { className: 'field-label', style: { fontSize: '10.5px' } }, ['Objeto da Máscara', childSel])
            );
          }

          if (isOp) {
            const cfg = primary.opacityMaskConfig || { inverted: false, intensity: 1, mode: 'luminance', feather: 0 };
            const curMode = cfg.mode === 'alpha' ? 'alpha' : 'luminance';
            const intLbl = el('span', {}, `Intensidade (${Math.round((cfg.intensity ?? 1) * 100)}%)`);
            const fthVal = Math.round(cfg.feather ?? 0);
            const fthLbl = el('span', {}, `Suavização (${fthVal}px)`);

            maskCard.append(
              el('div', { className: 'grid-2', style: { gap: '4px' } }, [
                ['luminance', 'Luminância'],
                ['alpha', 'Alfa'],
              ].map(([modeId, modeLbl]) =>
                el('button', {
                  type: 'button',
                  className: curMode === modeId ? 'studio-btn primary' : 'studio-btn outline',
                  style: { height: '23px', fontSize: '10px' },
                  onClick: () => updateSelected((o) => {
                    if (o.kind === 'group') {
                      o.opacityMaskConfig = { ...cfg, mode: modeId };
                    }
                  }, `Modo da máscara: ${modeLbl}`),
                }, modeLbl)
              )),
              el('label', { className: 'checkbox-row' }, [
                el('input', {
                  type: 'checkbox',
                  checked: Boolean(cfg.inverted),
                  onChange: (e) => updateSelected((o) => {
                    if (o.kind === 'group') o.opacityMaskConfig = { ...cfg, inverted: e.target.checked };
                  }, 'Inverter máscara de opacidade'),
                }),
                'Inverter máscara',
              ]),
              el('label', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', fontSize: '11px' } }, [
                intLbl,
                el('input', {
                  type: 'range',
                  min: '0',
                  max: '1',
                  step: '0.02',
                  value: cfg.intensity ?? 1,
                  style: { width: '96px', accentColor: 'var(--accent-primary)' },
                  onInput: (e) => { intLbl.textContent = `Intensidade (${Math.round(Number(e.target.value) * 100)}%)`; },
                  onChange: (e) => updateSelected((o) => {
                    if (o.kind === 'group') o.opacityMaskConfig = { ...cfg, intensity: Number(e.target.value) };
                  }, 'Intensidade da máscara'),
                }),
              ]),
              el('label', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', fontSize: '11px' } }, [
                fthLbl,
                el('input', {
                  type: 'range',
                  min: '0',
                  max: '40',
                  step: '1',
                  value: fthVal,
                  style: { width: '96px', accentColor: 'var(--accent-primary)' },
                  onInput: (e) => { fthLbl.textContent = `Suavização (${Math.round(Number(e.target.value))}px)`; },
                  onChange: (e) => updateSelected((o) => {
                    if (o.kind === 'group') o.opacityMaskConfig = { ...cfg, feather: Number(e.target.value) };
                  }, 'Suavização da máscara'),
                }),
              ])
            );
          } else {
            const clipCfg = primary.clipMaskConfig || { feather: 0 };
            const fthVal = Math.round(clipCfg.feather ?? 0);
            const fthLbl = el('span', {}, `Suavização (${fthVal}px)`);
            maskCard.appendChild(
              el('label', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', fontSize: '11px' } }, [
                fthLbl,
                el('input', {
                  type: 'range',
                  min: '0',
                  max: '40',
                  step: '1',
                  value: fthVal,
                  style: { width: '96px', accentColor: 'var(--accent-primary)' },
                  onInput: (e) => { fthLbl.textContent = `Suavização (${Math.round(Number(e.target.value))}px)`; },
                  onChange: (e) => updateSelected((o) => {
                    if (o.kind === 'group') o.clipMaskConfig = { ...clipCfg, feather: Number(e.target.value) };
                  }, 'Suavização da máscara de recorte'),
                }),
              ])
            );
          }

          maskCard.appendChild(
            el('label', { className: 'checkbox-row' }, [
              el('input', {
                type: 'checkbox',
                checked: Boolean(primary.showMaskOutline),
                onChange: (e) => updateSelected((o) => {
                  if (o.kind === 'group') o.showMaskOutline = e.target.checked;
                }, 'Mostrar contorno da máscara'),
              }),
              'Exibir contorno da máscara',
            ])
          );

          maskCard.appendChild(
            el('div', { className: 'grid-2', style: { gap: '4px' } }, [
              el('button', {
                className: 'studio-btn',
                onClick: () => {
                  const res = swapMaskAndContent(doc, primary.id);
                  callbacks.onCommitDoc(res.nextDoc, res.label);
                },
              }, 'Inverter Ordem'),
              el('button', {
                className: 'studio-btn outline',
                onClick: () => {
                  const res = releaseMaskGroup(doc, primary.id);
                  callbacks.onCommitDoc(res.nextDoc, res.label || 'Liberar máscara');
                  callbacks.onSelectIds(res.selectedIds || []);
                },
              }, 'Liberar Máscara'),
            ])
          );
        }

        sec.appendChild(maskCard);
        sec.appendChild(
          el(
            'button',
            {
              className: 'studio-btn',
              style: { width: '100%' },
              onClick: () => {
                const res = ungroupObjects(doc, [primary.id]);
                callbacks.onCommitDoc(res.nextDoc, res.label);
                callbacks.onSelectIds(res.selectedIds || []);
              },
            },
            [icon('ungroup', 14), 'Desagrupar Objetos']
          )
        );
      }

      const convertibleSelected = selectedObjs.filter(canObjectBeConverted3d);
      if (convertibleSelected.length > 0 && callbacks.onOpenConvert3d) {
        const isEditingExisting3d = selectedObjs.length === 1 && Boolean(primary?.meta3d);
        sec.appendChild(
          el('div', { style: { fontSize: '11px', color: 'var(--text-secondary)', marginTop: '4px' } }, 'Conversão 3D (JavaScript)')
        );
        sec.appendChild(
          el(
            'button',
            {
              className: 'studio-btn primary',
              style: { width: '100%' },
              'data-prop-convert-3d': 'true',
              onClick: () => callbacks.onOpenConvert3d(convertibleSelected.map((o) => o.id)),
            },
            [
              icon('convert3d', 14),
              isEditingExisting3d ? 'Editar Parâmetros 3D...' : 'Converter 2D → 3D...',
            ]
          )
        );
      }

      if (selectedObjs.length === 1 && callbacks.onOpenColorIdentify) {
        sec.appendChild(
          el(
            'button',
            {
              className: 'studio-btn outline',
              style: { width: '100%', marginTop: '4px' },
              'data-prop-identify-colors': 'true',
              onClick: () => callbacks.onOpenColorIdentify?.(primary.id),
            },
            [
              icon('palette', 14),
              primary?.kind === 'image' ? 'Identificar Cores da Imagem...' : 'Identificar Cores...',
            ]
          )
        );
      }

      if (primary) {
        const lockGrid = el('div', { className: 'grid-2', style: { gap: '4px' } }, [
          el('label', { className: 'checkbox-row', style: { fontSize: '11px' } }, [
            el('input', {
              type: 'checkbox',
              checked: Boolean(primary.lockPosition),
              onChange: (e) => updateSelected((o) => { o.lockPosition = e.target.checked; }, 'Bloquear posição'),
            }),
            'Travar posição',
          ]),
          el('label', { className: 'checkbox-row', style: { fontSize: '11px' } }, [
            el('input', {
              type: 'checkbox',
              checked: Boolean(primary.lockTransform),
              onChange: (e) => updateSelected((o) => { o.lockTransform = e.target.checked; }, 'Bloquear transformação'),
            }),
            'Travar transf.',
          ]),
          el('label', { className: 'checkbox-row', style: { fontSize: '11px' } }, [
            el('input', {
              type: 'checkbox',
              checked: Boolean(primary.lockAppearance),
              onChange: (e) => updateSelected((o) => { o.lockAppearance = e.target.checked; }, 'Bloquear aparência'),
            }),
            'Travar aparência',
          ]),
          el('label', { className: 'checkbox-row', style: { fontSize: '11px' } }, [
            el('input', {
              type: 'checkbox',
              checked: Boolean(primary.lockCanvasSelect),
              onChange: (e) => updateSelected((o) => { o.lockCanvasSelect = e.target.checked; }, 'Bloquear seleção canvas'),
            }),
            'Não selecionar',
          ]),
        ]);
        sec.appendChild(el('div', { style: { fontSize: '11px', color: 'var(--text-secondary)', marginTop: '2px' } }, 'Bloqueios granulares & saída'));
        sec.appendChild(lockGrid);
        sec.appendChild(
          el('div', { className: 'grid-2', style: { gap: '4px' } }, [
            el('label', { className: 'checkbox-row', style: { fontSize: '11px' } }, [
              el('input', {
                type: 'checkbox',
                checked: primary.printable !== false,
                onChange: (e) => updateSelected((o) => { o.printable = e.target.checked; }, 'Configuração de impressão'),
              }),
              'Imprimível',
            ]),
            el('label', { className: 'checkbox-row', style: { fontSize: '11px' } }, [
              el('input', {
                type: 'checkbox',
                checked: primary.exportable !== false,
                onChange: (e) => updateSelected((o) => { o.exportable = e.target.checked; }, 'Configuração de exportação'),
              }),
              'Exportável',
            ]),
          ])
        );

        if (primary.kind !== 'light') {
          const lFlags = getObjectLightingFlags(primary);
          const defaultBlock = canObjectBlockLightByDefault(primary);
          const isWd = hasActiveWaterDrop(primary) && !primary.waterDrop?.compareOriginal;
          const isLg = hasActiveLiquidGlass(primary);
          const hasFx = Array.isArray(primary.effects) && primary.effects.some((ef) => ef && ef.visible !== false);
          const is3d = Boolean(primary.meta3d);
          const tags = [];
          if (isLg) tags.push('Liquid Glass');
          if (isWd) tags.push('Gota d’Água');
          if (is3d) tags.push('3D');
          if (hasFx) tags.push('Efeitos');
          if (primary.kind === 'text') tags.push('Texto');

          sec.appendChild(
            el('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px', marginTop: '4px' } }, [
              el('div', { style: { fontSize: '11px', color: 'var(--text-secondary)' } }, 'Iluminação 2D · Integração'),
              tags.length > 0
                ? el('span', {
                    style: {
                      fontSize: '9.5px',
                      color: 'var(--accent-primary)',
                      fontWeight: '600',
                    },
                  }, tags.join(' · '))
                : null,
            ].filter(Boolean))
          );
          sec.appendChild(
            el('div', { className: 'grid-2', style: { gap: '4px' } }, [
              el('label', {
                className: 'checkbox-row',
                style: { fontSize: '11px' },
                title: defaultBlock
                  ? 'Define se este objeto bloqueia a passagem da luz 2D'
                  : 'Ativar para usar este elemento (texto/imagem) como obstáculo luminoso',
              }, [
                el('input', {
                  type: 'checkbox',
                  'data-lighting-obstacle': 'blockLight',
                  checked: Boolean(lFlags.blockLight),
                  onChange: (e) =>
                    updateSelected((o) => {
                      const prev = getObjectLightingFlags(o);
                      o.lighting = { ...prev, blockLight: e.target.checked };
                    }, 'Bloquear luz 2D'),
                }),
                'Bloquear luz',
              ]),
              el('label', {
                className: 'checkbox-row',
                style: { fontSize: '11px' },
                title: 'Ativa ou desativa a projeção de sombras a partir deste objeto',
              }, [
                el('input', {
                  type: 'checkbox',
                  'data-lighting-obstacle': 'castShadow',
                  checked: Boolean(lFlags.castShadow),
                  disabled: !lFlags.blockLight,
                  onChange: (e) =>
                    updateSelected((o) => {
                      const prev = getObjectLightingFlags(o);
                      o.lighting = { ...prev, castShadow: e.target.checked };
                    }, 'Projetar sombra 2D'),
                }),
                'Projetar sombra',
              ]),
              el('label', {
                className: 'checkbox-row',
                style: { fontSize: '11px' },
                title: 'Define se este objeto recebe reflexos, rim highlight e luz rebatida',
              }, [
                el('input', {
                  type: 'checkbox',
                  'data-lighting-obstacle': 'receiveLight',
                  checked: lFlags.receiveLight !== false,
                  onChange: (e) =>
                    updateSelected((o) => {
                      const prev = getObjectLightingFlags(o);
                      o.lighting = { ...prev, receiveLight: e.target.checked };
                    }, 'Receber luz 2D'),
                }),
                'Receber luz',
              ]),
              el('label', {
                className: 'checkbox-row',
                style: { fontSize: '11px' },
                title: 'Sincroniza blur, brilho externo, relevo e saturação dos efeitos com a iluminação 2D',
              }, [
                el('input', {
                  type: 'checkbox',
                  'data-lighting-obstacle': 'effectResponse',
                  checked: lFlags.effectResponse !== false,
                  onChange: (e) =>
                    updateSelected((o) => {
                      const prev = getObjectLightingFlags(o);
                      o.lighting = { ...prev, effectResponse: e.target.checked };
                    }, 'Integrar efeitos com luz 2D'),
                }),
                'Reagir a efeitos',
              ]),
            ])
          );

          // Object -> Light Emitter card
          const nonLightSelIds = selectedObjs
            .filter((o) => o && o.kind !== 'light')
            .map((o) => o.id);
          const boundLights = getBoundEmitterLightsForObject(doc, primary.id);
          const primaryBoundLight = boundLights[0] || null;
          const boundCfg = primaryBoundLight ? normalizeLightConfig(primaryBoundLight) : null;

          const emitterBox = el('div', {
            style: {
              marginTop: '8px',
              padding: '8px',
              borderRadius: '8px',
              background: primaryBoundLight
                ? 'color-mix(in srgb, var(--accent-primary) 10%, var(--bg-input))'
                : 'var(--bg-input)',
              border: primaryBoundLight
                ? '1px solid color-mix(in srgb, var(--accent-primary) 42%, var(--border-subtle))'
                : '1px solid var(--border-subtle)',
              display: 'flex',
              flexDirection: 'column',
              gap: '6px',
            },
          });

          emitterBox.appendChild(
            el('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px' } }, [
              el('span', { style: { fontSize: '11px', fontWeight: '600', color: 'var(--text-primary)', display: 'inline-flex', alignItems: 'center', gap: '5px' } }, [
                icon('light2d', 13),
                'Emissor de Luz 2D',
              ]),
              primaryBoundLight
                ? el('span', {
                    style: {
                      fontSize: '9.5px',
                      fontWeight: '600',
                      padding: '1px 6px',
                      borderRadius: '4px',
                      background: 'color-mix(in srgb, var(--accent-primary) 20%, transparent)',
                      color: 'var(--accent-primary)',
                    },
                  }, 'Ativo')
                : null,
            ].filter(Boolean))
          );

          if (!primaryBoundLight) {
            emitterBox.appendChild(
              el(
                'button',
                {
                  className: 'studio-btn active',
                  'data-object-action': 'makeLightEmitter',
                  style: { width: '100%', fontSize: '11.5px', padding: '7px 10px', justifyContent: 'center', gap: '6px' },
                  onClick: () => {
                    const res = convertObjectsToLightEmitters(doc, nonLightSelIds, state.lightToolConfig || {});
                    if (res.createdCount > 0 || res.updatedCount > 0) {
                      callbacks.onCommitDoc(res.nextDoc, 'Transformar objeto em emissor de luz');
                      callbacks.onNotify?.('Objeto transformado em emissor de luz 2D!', 'success');
                    }
                  },
                },
                [icon('sparkles', 14), 'Transformar em Emissor de Luz']
              )
            );
          } else {
            const emModes = [
              { id: 'surface', label: 'Superfície' },
              { id: 'contour', label: 'Neon' },
              { id: 'directional', label: 'Direcional' },
            ];
            emitterBox.appendChild(
              el(
                'div',
                { className: 'grid-3', style: { gap: '4px' } },
                emModes.map((em) =>
                  el(
                    'button',
                    {
                      className: `studio-btn ${(boundCfg.emitterMode || 'surface') === em.id ? 'active' : ''}`,
                      'data-obj-emitter-mode': em.id,
                      style: { fontSize: '10px', padding: '4px 3px', height: 'auto' },
                      onClick: () => {
                        const next = cloneDeep(doc);
                        nonLightSelIds.forEach((oid) => {
                          getBoundEmitterLightsForObject(next, oid).forEach((lt) => {
                            lt.light = normalizeLightConfig(lt);
                            lt.light.emitterMode = em.id;
                            lt.light.emitterType = em.id === 'directional' ? 'spot' : 'point';
                          });
                        });
                        callbacks.onCommitDoc(next, `Modo emissor: ${em.label}`);
                      },
                    },
                    em.label
                  )
                )
              )
            );

            // Quick intensity slider for bound emitter
            const curInt = Math.round(boundCfg.intensity ?? 120);
            const intVal = el('span', { className: 'font-mono-num', style: { color: 'var(--text-primary)', fontWeight: '600' } }, `${curInt}%`);
            emitterBox.appendChild(
              el('div', { style: { display: 'flex', flexDirection: 'column', gap: '3px' } }, [
                el('div', { style: { display: 'flex', justifyContent: 'space-between', fontSize: '10.5px', color: 'var(--text-secondary)' } }, [
                  'Intensidade da emissão',
                  intVal,
                ]),
                el('input', {
                  type: 'range',
                  min: '0',
                  max: '300',
                  step: '5',
                  value: String(curInt),
                  style: { width: '100%', accentColor: 'var(--accent-primary)', cursor: 'pointer' },
                  onInput: (e) => {
                    const v = Number(e.target.value);
                    intVal.textContent = `${v}%`;
                    const liveObjs = {};
                    nonLightSelIds.forEach((oid) => {
                      getBoundEmitterLightsForObject(doc, oid).forEach((lt) => {
                        const cl = cloneDeep(lt);
                        cl.light = normalizeLightConfig(cl);
                        cl.light.intensity = v;
                        liveObjs[cl.id] = cl;
                      });
                    });
                    callbacks.onLivePreview?.({ liveObjects: liveObjs });
                  },
                  onChange: (e) => {
                    callbacks.onClearLivePreview?.(false);
                    const v = Number(e.target.value);
                    const next = cloneDeep(doc);
                    nonLightSelIds.forEach((oid) => {
                      getBoundEmitterLightsForObject(next, oid).forEach((lt) => {
                        lt.light = normalizeLightConfig(lt);
                        lt.light.intensity = v;
                      });
                    });
                    callbacks.onCommitDoc(next, 'Intensidade do objeto emissor');
                  },
                }),
              ])
            );

            emitterBox.appendChild(
              el('label', { className: 'checkbox-row', style: { fontSize: '10.5px' } }, [
                el('input', {
                  type: 'checkbox',
                  checked: Boolean(boundCfg.emitterSyncColor),
                  onChange: (e) => {
                    const next = cloneDeep(doc);
                    nonLightSelIds.forEach((oid) => {
                      getBoundEmitterLightsForObject(next, oid).forEach((lt) => {
                        lt.light = normalizeLightConfig(lt);
                        lt.light.emitterSyncColor = Boolean(e.target.checked);
                      });
                    });
                    callbacks.onCommitDoc(next, 'Sincronizar cor do emissor');
                  },
                }),
                'Usar cor do objeto na luz',
              ])
            );

            emitterBox.appendChild(
              el('div', { className: 'grid-2', style: { gap: '4px' } }, [
                el(
                  'button',
                  {
                    className: 'studio-btn',
                    'data-object-action': 'editBoundLight',
                    style: { fontSize: '10.5px', padding: '5px 6px', height: 'auto' },
                    onClick: () => {
                      if (typeof callbacks.onSelectLightForEmitter === 'function') {
                        callbacks.onSelectLightForEmitter(primaryBoundLight.id);
                      } else {
                        callbacks.onSelectIds([primaryBoundLight.id]);
                      }
                    },
                  },
                  'Óptica Completa'
                ),
                el(
                  'button',
                  {
                    className: 'studio-btn danger',
                    'data-object-action': 'removeLightEmitter',
                    style: { fontSize: '10.5px', padding: '5px 6px', height: 'auto' },
                    onClick: () => {
                      const res = removeLightEmittersForObjects(doc, nonLightSelIds);
                      if (res.removedIds.length > 0) {
                        callbacks.onCommitDoc(res.nextDoc, 'Remover emissor de luz');
                        callbacks.onNotify?.('Emissão de luz removida.', 'info');
                      }
                    },
                  },
                  'Remover Luz'
                ),
              ])
            );
          }
          sec.appendChild(emitterBox);
        }
      }

      sec.appendChild(
        el('div', { className: 'grid-2' }, [
          el(
            'button',
            {
              className: 'studio-btn',
              onClick: () => {
                let working = doc;
                const dupIds = [];
                state.selectedIds.forEach((id) => {
                  const res = duplicateObjectTree(working, id, 24);
                  working = res.nextDoc;
                  dupIds.push(res.rootId);
                });
                callbacks.onCommitDoc(working, 'Duplicar seleção');
                callbacks.onSelectIds(dupIds);
              },
            },
            [icon('copy', 13), 'Duplicar']
          ),
          el(
            'button',
            {
              className: 'studio-btn danger',
              onClick: () => {
                const next = deleteObjectsByIds(doc, state.selectedIds);
                callbacks.onSelectIds([]);
                callbacks.onCommitDoc(next, 'Excluir seleção');
              },
            },
            [icon('trash', 13), 'Excluir']
          ),
        ])
      );

      body.appendChild(sec);
    }

    // TRANSFORMAR
    if ((cat === 'tudo' || cat === 'transformar') && primary) {
      const sec = el('div', { className: 'panel-section' });
      sec.appendChild(
        el('div', { className: 'panel-title' }, [
          'Transformação',
          el('label', { className: 'checkbox-row', style: { fontWeight: '400', fontSize: '11px' } }, [
            el('input', {
              type: 'checkbox',
              checked: proportionalScale,
              onChange: (e) => {
                proportionalScale = e.target.checked;
              },
            }),
            'Proporcional',
          ]),
        ])
      );

      sec.appendChild(
        el('div', { className: 'grid-2' }, [
          el('label', { className: 'field-label' }, [
            'X',
            commitEnter(
              el('input', {
                type: 'number',
                className: 'studio-input font-mono-num',
                value: Math.round(primary.transform.x),
                onChange: (e) => updateSelected((o) => { o.transform.x = Number(e.target.value) || 0; }, 'Mover X'),
              })
            ),
          ]),
          el('label', { className: 'field-label' }, [
            'Y',
            commitEnter(
              el('input', {
                type: 'number',
                className: 'studio-input font-mono-num',
                value: Math.round(primary.transform.y),
                onChange: (e) => updateSelected((o) => { o.transform.y = Number(e.target.value) || 0; }, 'Mover Y'),
              })
            ),
          ]),
          el('label', { className: 'field-label' }, [
            'Largura',
            commitEnter(
              el('input', {
                type: 'number',
                min: '2',
                className: 'studio-input font-mono-num',
                value: Math.round(primary.transform.width),
                onChange: (e) => {
                  const nw = Math.max(2, Number(e.target.value) || 2);
                  const ratio = nw / Math.max(1, primary.transform.width);
                  updateSelected((o) => {
                    const prevW = Math.max(1, o.transform.width);
                    const prevH = Math.max(1, o.transform.height);
                    const sx = nw / prevW;
                    o.transform.width = nw;
                    if (proportionalScale) o.transform.height = Math.max(2, prevH * ratio);
                    const sy = proportionalScale ? o.transform.height / prevH : 1;
                    if (o.stroke?.scaleMode === 'scale' && (o.stroke.width || 0) > 0) {
                      const ss = Math.sqrt(Math.max(0.001, Math.abs(sx * sy)));
                      o.stroke.width = Math.max(0.1, Math.round(o.stroke.width * ss * 100) / 100);
                      if (Array.isArray(o.stroke.dashArray)) {
                        o.stroke.dashArray = o.stroke.dashArray.map((v) => Math.max(0, Math.round(v * ss * 100) / 100));
                      }
                      if (typeof o.stroke.dashOffset === 'number' && o.stroke.dashOffset !== 0) {
                        o.stroke.dashOffset = Math.round(o.stroke.dashOffset * ss * 100) / 100;
                      }
                    }
                    if (o.kind === 'light') {
                      o.light = normalizeLightConfig(o);
                      o.light.radius = Math.round(clamp((o.transform.width + o.transform.height) / 4, 24, 3000));
                    }
                  }, 'Alterar largura');
                },
              })
            ),
          ]),
          el('label', { className: 'field-label' }, [
            'Altura',
            commitEnter(
              el('input', {
                type: 'number',
                min: '2',
                className: 'studio-input font-mono-num',
                value: Math.round(primary.transform.height),
                onChange: (e) => {
                  const nh = Math.max(2, Number(e.target.value) || 2);
                  const ratio = nh / Math.max(1, primary.transform.height);
                  updateSelected((o) => {
                    const prevW = Math.max(1, o.transform.width);
                    const prevH = Math.max(1, o.transform.height);
                    const sy = nh / prevH;
                    o.transform.height = nh;
                    if (proportionalScale) o.transform.width = Math.max(2, prevW * ratio);
                    const sx = proportionalScale ? o.transform.width / prevW : 1;
                    if (o.stroke?.scaleMode === 'scale' && (o.stroke.width || 0) > 0) {
                      const ss = Math.sqrt(Math.max(0.001, Math.abs(sx * sy)));
                      o.stroke.width = Math.max(0.1, Math.round(o.stroke.width * ss * 100) / 100);
                      if (Array.isArray(o.stroke.dashArray)) {
                        o.stroke.dashArray = o.stroke.dashArray.map((v) => Math.max(0, Math.round(v * ss * 100) / 100));
                      }
                      if (typeof o.stroke.dashOffset === 'number' && o.stroke.dashOffset !== 0) {
                        o.stroke.dashOffset = Math.round(o.stroke.dashOffset * ss * 100) / 100;
                      }
                    }
                    if (o.kind === 'light') {
                      o.light = normalizeLightConfig(o);
                      o.light.radius = Math.round(clamp((o.transform.width + o.transform.height) / 4, 24, 3000));
                    }
                  }, 'Alterar altura');
                },
              })
            ),
          ]),
          el('label', { className: 'field-label' }, [
            'Rotação (°)',
            el('div', { style: { display: 'flex', gap: '4px' } }, [
              commitEnter(
                el('input', {
                  type: 'number',
                  className: 'studio-input font-mono-num',
                  style: { flex: '1' },
                  value: Math.round(primary.transform.rotation),
                  onChange: (e) => updateSelected((o) => { o.transform.rotation = Number(e.target.value) || 0; }, 'Rotacionar'),
                })
              ),
              el(
                'button',
                {
                  className: 'studio-btn',
                  title: 'Restaurar rotação',
                  onClick: () => updateSelected((o) => { o.transform.rotation = 0; }, 'Restaurar rotação'),
                },
                icon('rotateCcw', 13)
              ),
            ]),
          ]),
          el('div', { className: 'field-label' }, [
            'Espelhar',
            el('div', { style: { display: 'flex', gap: '4px', height: '32px' } }, [
              el(
                'button',
                {
                  className: `studio-btn ${primary.transform.flipX ? 'active' : 'outline'}`,
                  style: { flex: '1' },
                  title: 'Espelhar Horizontal',
                  onClick: () => updateSelected((o) => { o.transform.flipX = !o.transform.flipX; }, 'Espelhar H'),
                },
                icon('flipH', 14)
              ),
              el(
                'button',
                {
                  className: `studio-btn ${primary.transform.flipY ? 'active' : 'outline'}`,
                  style: { flex: '1' },
                  title: 'Espelhar Vertical',
                  onClick: () => updateSelected((o) => { o.transform.flipY = !o.transform.flipY; }, 'Espelhar V'),
                },
                icon('flipV', 14)
              ),
            ]),
          ]),
          el('label', { className: 'field-label' }, [
            'Inclinação X (°)',
            el('div', { style: { display: 'flex', gap: '4px' } }, [
              commitEnter(
                el('input', {
                  type: 'number',
                  className: 'studio-input font-mono-num',
                  style: { flex: '1' },
                  value: Math.round(primary.transform.skewX || 0),
                  onChange: (e) => updateSelected((o) => {
                    const v = Math.max(-75, Math.min(75, Number(e.target.value) || 0));
                    o.transform.skewX = v;
                  }, 'Inclinar X'),
                })
              ),
              el(
                'button',
                {
                  className: 'studio-btn',
                  title: 'Zerar inclinação X',
                  onClick: () => updateSelected((o) => { o.transform.skewX = 0; }, 'Zerar inclinação X'),
                },
                icon('rotateCcw', 13)
              ),
            ]),
          ]),
          el('label', { className: 'field-label' }, [
            'Inclinação Y (°)',
            el('div', { style: { display: 'flex', gap: '4px' } }, [
              commitEnter(
                el('input', {
                  type: 'number',
                  className: 'studio-input font-mono-num',
                  style: { flex: '1' },
                  value: Math.round(primary.transform.skewY || 0),
                  onChange: (e) => updateSelected((o) => {
                    const v = Math.max(-75, Math.min(75, Number(e.target.value) || 0));
                    o.transform.skewY = v;
                  }, 'Inclinar Y'),
                })
              ),
              el(
                'button',
                {
                  className: 'studio-btn',
                  title: 'Zerar inclinação Y',
                  onClick: () => updateSelected((o) => { o.transform.skewY = 0; }, 'Zerar inclinação Y'),
                },
                icon('rotateCcw', 13)
              ),
            ]),
          ]),
        ])
      );

      const opLabel = el('span', { style: { color: 'var(--text-secondary)' } }, `Opacidade (${Math.round(primary.opacity * 100)}%)`);
      const blendSel = el(
        'select',
        {
          className: 'studio-input',
          onChange: (e) => updateSelected((o) => { o.blendMode = e.target.value; }, 'Modo de mesclagem'),
        },
        BLEND_MODES.map((b) => el('option', { value: b.id }, b.label))
      );
      blendSel.value = primary.blendMode || 'normal';

      sec.append(
        el('label', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' } }, [
          opLabel,
          el('input', {
            type: 'range',
            min: '0',
            max: '1',
            step: '0.05',
            value: primary.opacity,
            style: { width: '112px', accentColor: 'var(--accent-primary)' },
            onInput: (e) => {
              opLabel.textContent = `Opacidade (${Math.round(Number(e.target.value) * 100)}%)`;
            },
            onChange: (e) => updateSelected((o) => { o.opacity = Number(e.target.value); }, 'Opacidade'),
          }),
        ]),
        el('label', { className: 'field-label' }, ['Modo de Mesclagem', blendSel])
      );

      body.appendChild(sec);
    }

    // APARÊNCIA
    if ((cat === 'tudo' || cat === 'aparencia') && primary && primary.kind !== 'light') {
      const sec = el('div', { className: 'panel-section' });

      const supportsLg = canObjectUseLiquidGlass(primary);
      const supportsWd = state.activeTool !== 'waterDrop' && (canObjectUseWaterDrop(primary) || state.selectedIds.some((id) => canObjectUseWaterDrop(state.doc?.objects?.[id])));
      const availEffectTabs = [];
      if (supportsLg) {
        availEffectTabs.push({
          id: 'liquidGlass',
          label: 'Liquid Glass',
          active: Boolean(primary.liquidGlass?.enabled),
        });
      }
      if (supportsWd) {
        availEffectTabs.push({
          id: 'waterDrop',
          label: 'Gota',
          active: Boolean(primary.waterDrop?.enabled),
        });
      }
      const effCount = Array.isArray(primary.effects) ? primary.effects.length : 0;
      availEffectTabs.push({
        id: 'shadows',
        label: effCount > 0 ? `Sombras (${effCount})` : 'Sombras',
        active: effCount > 0,
      });
      if (availEffectTabs.length > 1) {
        availEffectTabs.push({ id: 'all', label: 'Todos', active: false });
      }
      if (!availEffectTabs.some((t) => t.id === effectsActiveTab)) {
        effectsActiveTab = availEffectTabs[0].id;
      }

      const showLgTab = supportsLg && (effectsActiveTab === 'liquidGlass' || effectsActiveTab === 'all');
      const showWdTab = supportsWd && (effectsActiveTab === 'waterDrop' || effectsActiveTab === 'all');
      const showShadowsTab = effectsActiveTab === 'shadows' || effectsActiveTab === 'all';

      const fxTabBar = el('div', {
        className: 'studio-card',
        'data-effects-tab-bar': 'true',
        style: {
          display: 'grid',
          gridTemplateColumns: `repeat(${availEffectTabs.length}, minmax(0, 1fr))`,
          gap: '4px',
          padding: '4px',
          marginBottom: '6px',
        },
      }, availEffectTabs.map((t) => {
        const isSelected = effectsActiveTab === t.id;
        return el('button', {
          type: 'button',
          className: 'optical-eq-chip',
          'data-active': String(isSelected),
          'data-effects-tab': t.id,
          style: {
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '5px',
            padding: '5px 4px',
            fontSize: '10.5px',
            fontWeight: isSelected ? '600' : '500',
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            borderColor: isSelected ? 'var(--accent-primary)' : undefined,
          },
          onClick: () => {
            effectsActiveTab = t.id;
            render();
          },
        }, [
          t.active
            ? el('span', {
                style: {
                  width: '6px',
                  height: '6px',
                  borderRadius: '999px',
                  background: isSelected ? '#FFFFFF' : 'var(--accent-bright, #38BDF8)',
                  flexShrink: '0',
                },
              })
            : null,
          el('span', { style: { overflow: 'hidden', textOverflow: 'ellipsis' } }, t.label),
        ].filter(Boolean));
      }));

      const fxContentBox = el('div', {
        style: { display: 'flex', flexDirection: 'column', gap: '8px', marginBottom: '8px' },
      });

      if (availEffectTabs.length > 1) {
        sec.appendChild(el('div', { className: 'panel-title', style: { marginBottom: '4px' } }, 'Efeitos'));
        sec.appendChild(fxTabBar);
      }
      sec.appendChild(fxContentBox);

      if (showLgTab) {
        const lgCfg = normalizeLiquidGlassConfig(primary.liquidGlass);
        const lgCard = el('div', {
          className: 'lg-obj-card',
          'data-active': String(lgCfg.enabled),
          'data-lg-obj-card': 'true',
        });

        const toggleBtn = el(
          'button',
          {
            type: 'button',
            className: 'lg-obj-switch',
            'data-on': String(lgCfg.enabled),
            'data-lg-obj-toggle': 'true',
            title: lgCfg.enabled ? 'Desativar aparência Liquid Glass' : 'Ativar aparência Liquid Glass editável',
            onClick: () => {
              const nextEnabled = !lgCfg.enabled;
              updateSelected((o) => {
                if (!canObjectUseLiquidGlass(o)) return;
                if (nextEnabled) {
                  o.liquidGlass = o.liquidGlass
                    ? normalizeLiquidGlassConfig({ ...o.liquidGlass, enabled: true })
                    : createLiquidGlassFromPreset('crystal');
                } else {
                  o.liquidGlass = normalizeLiquidGlassConfig({ ...(o.liquidGlass || {}), enabled: false });
                }
              }, nextEnabled ? 'Ativar Liquid Glass no objeto' : 'Desativar Liquid Glass no objeto');
            },
          },
          lgCfg.enabled ? 'Ativo' : 'Ativar'
        );

        lgCard.appendChild(
          el('div', { className: 'lg-obj-header' }, [
            el('div', { className: 'lg-obj-title' }, [
              el('span', { className: 'lg-obj-title-badge' }, icon('liquidGlass', 14)),
              el('span', {}, 'Liquid Glass'),
            ]),
            toggleBtn,
          ])
        );

        const activeBackendLabel =
          state.liquidGlassActiveBackend === 'webgl2'
            ? 'WebGL2'
            : state.liquidGlassActiveBackend === 'canvas2d'
            ? 'Canvas 2D'
            : 'SVG';
        const lgRendererSel = el(
          'select',
          {
            className: 'studio-input',
            style: { flex: '1', minWidth: '0', fontSize: '11px', padding: '3px 6px', height: '26px' },
            title: 'Selecionar motor de renderização para objetos Liquid Glass',
            'data-lg-renderer-select': 'true',
            onChange: (e) => {
              callbacks.onChangeLiquidGlassRenderer?.(e.target.value);
            },
          },
          LIQUID_GLASS_RENDERER_OPTIONS.map((opt) => el('option', { value: opt.id }, opt.label))
        );
        lgRendererSel.value = ['auto', 'webgl2', 'canvas2d', 'svg'].includes(state.liquidGlassRenderer)
          ? state.liquidGlassRenderer
          : 'auto';

        lgCard.appendChild(
          el('div', { style: { display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '2px' } }, [
            el('span', { style: { fontSize: '10.5px', color: 'var(--text-secondary)', whiteSpace: 'nowrap' } }, 'Motor:'),
            lgRendererSel,
            el(
              'span',
              {
                className: 'font-mono-num',
                style: {
                  fontSize: '9.5px',
                  fontWeight: '600',
                  color: 'var(--text-secondary)',
                  whiteSpace: 'nowrap',
                  opacity: '0.85',
                },
                title: 'Renderizador ativo no momento',
              },
              activeBackendLabel
            ),
          ])
        );

        // Pré-visualização ao vivo do material óptico
        if (lgCfg.enabled) {
          const previewTint = lgCfg.tintColor || '#FFFFFF';
          const previewLens = el('div', {
            className: 'lg-material-preview-lens',
            style: {
              background: `linear-gradient(${lgCfg.specularAngle}deg, rgba(255,255,255,${Math.min(0.85, lgCfg.specularIntensity * 0.72)}) 0%, ${previewTint}${Math.round(Math.min(1, lgCfg.tintOpacity) * 255).toString(16).padStart(2, '0')} 52%, rgba(0,0,0,${Math.min(0.55, (lgCfg.innerShadowOpacity ?? 0.16) + (lgCfg.absorption ?? 0) * 0.35)}) 100%)`,
              backdropFilter: `blur(${Math.min(18, Math.round(lgCfg.blur * 0.55))}px) saturate(${Math.round(lgCfg.saturation * 100)}%) brightness(${Math.round(lgCfg.brightness * 100)}%)`,
              borderColor: lgCfg.edgeColor || '#FFFFFF',
              borderWidth: `${Math.max(1, Math.min(4, lgCfg.edgeThickness))}px`,
              borderRadius: lgCfg.cornerRadius > 0 ? `${Math.min(40, lgCfg.cornerRadius)}px` : '999px',
            },
          });
          lgCard.appendChild(el('div', { className: 'lg-material-preview', title: 'Pré-visualização do material óptico' }, [previewLens]));
        }

        // Navegação em 5 abas: Geometria | Material | Iluminação | Avançado | Presets
        const lgTabsDef = [
          { id: 'geometry', label: 'Geom.' },
          { id: 'material', label: 'Material' },
          { id: 'lighting', label: 'Luz' },
          { id: 'advanced', label: 'Avanç.' },
          { id: 'presets', label: 'Presets' },
        ];
        lgCard.appendChild(
          el(
            'div',
            { className: 'lg-tabs-row', 'data-lg-tabs': 'true' },
            lgTabsDef.map((tab) =>
              el(
                'button',
                {
                  type: 'button',
                  className: 'lg-tab-btn',
                  'data-active': String(lgActiveTab === tab.id),
                  'data-lg-tab': tab.id,
                  onClick: () => {
                    lgActiveTab = tab.id;
                    render();
                  },
                },
                tab.label
              )
            )
          )
        );

        const makeLgSlider = ({ propKey, label, min, max, step = 1, value, displayFn, parseFn, commitLabel }) => {
          const fmtVal = displayFn ? displayFn(value) : String(value);
          const valSpan = el('span', { className: 'font-mono-num', style: { color: 'var(--text-primary)', fontWeight: '600' } }, fmtVal);
          return el('div', { style: { display: 'flex', flexDirection: 'column', gap: '3px' } }, [
            el('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: '11px' } }, [
              el('span', { style: { color: 'var(--text-secondary)' } }, label),
              valSpan,
            ]),
            el('input', {
              type: 'range',
              min: String(min),
              max: String(max),
              step: String(step),
              value: String(value),
              'data-lg-obj-prop': propKey,
              style: { width: '100%', accentColor: 'var(--accent-primary)', cursor: 'pointer' },
              onInput: (e) => {
                const raw = Number(e.target.value);
                const parsed = parseFn ? parseFn(raw) : raw;
                valSpan.textContent = displayFn ? displayFn(raw) : String(raw);
                previewSelected((o) => {
                  if (!canObjectUseLiquidGlass(o)) return;
                  o.liquidGlass = normalizeLiquidGlassConfig({ ...(o.liquidGlass || lgCfg), enabled: true, [propKey]: parsed });
                });
              },
              onChange: (e) => {
                const raw = Number(e.target.value);
                const parsed = parseFn ? parseFn(raw) : raw;
                updateSelected((o) => {
                  if (!canObjectUseLiquidGlass(o)) return;
                  o.liquidGlass = normalizeLiquidGlassConfig({ ...(o.liquidGlass || lgCfg), enabled: true, [propKey]: parsed });
                }, commitLabel);
              },
            }),
          ]);
        };

        const makeLgColorRow = (propKey, label, currentHex, commitLabel) => {
          const hexLbl = el('span', { className: 'font-mono-num', style: { fontSize: '10.5px', color: 'var(--text-secondary)' } }, String(currentHex || '#FFFFFF').toUpperCase());
          return el('div', { className: 'lg-obj-color-row' }, [
            el('span', {}, label),
            el('div', { className: 'lg-obj-color-pick' }, [
              hexLbl,
              el('input', {
                type: 'color',
                value: currentHex || '#FFFFFF',
                'data-lg-obj-prop': propKey,
                onInput: (e) => {
                  hexLbl.textContent = e.target.value.toUpperCase();
                  previewSelected((o) => {
                    if (!canObjectUseLiquidGlass(o)) return;
                    o.liquidGlass = normalizeLiquidGlassConfig({ ...(o.liquidGlass || lgCfg), enabled: true, [propKey]: e.target.value });
                  });
                },
                onChange: (e) => {
                  updateSelected((o) => {
                    if (!canObjectUseLiquidGlass(o)) return;
                    o.liquidGlass = normalizeLiquidGlassConfig({ ...(o.liquidGlass || lgCfg), enabled: true, [propKey]: e.target.value });
                  }, commitLabel);
                },
              }),
            ]),
          ]);
        };

        // Conteúdo por aba (mantendo controles acessíveis e organizados)
        if (lgActiveTab === 'presets') {
          const customPresets = loadCustomLiquidGlassPresets();
          const allPresets = [...LIQUID_GLASS_PRESETS, ...customPresets];
          const presetGrid = el('div', { className: 'lg-obj-preset-grid' });
          allPresets.forEach((p) => {
            const isCurrent = lgCfg.enabled && lgCfg.presetId === p.id;
            const isCustom = String(p.id).startsWith('custom_');
            presetGrid.appendChild(
              el(
                'button',
                {
                  type: 'button',
                  className: 'lg-obj-preset-btn',
                  'data-active': String(isCurrent),
                  'data-lg-obj-preset': p.id,
                  title: isCustom ? `Preset personalizado: ${p.name} (Alt+clique para remover)` : `Aplicar estilo ${p.name}`,
                  onClick: (e) => {
                    if (isCustom && e.altKey) {
                      deleteCustomLiquidGlassPreset(p.id);
                      callbacks.onNotify?.(`Preset "${p.name}" removido.`, 'info');
                      render();
                      return;
                    }
                    updateSelected((o) => {
                      if (!canObjectUseLiquidGlass(o)) return;
                      if (isCustom) {
                        o.liquidGlass = createLiquidGlassFromPreset(p.id);
                      } else {
                        const keepPrev = Boolean(o.liquidGlass?.keepObjectFill);
                        o.liquidGlass = createLiquidGlassFromPreset(p.id, { keepObjectFill: keepPrev });
                      }
                    }, `Liquid Glass: ${p.name}`);
                  },
                },
                [
                  el('span', { className: 'lg-obj-swatch', style: { background: p.swatch } }),
                  el('span', { style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, p.shortName),
                ]
              )
            );
          });
          lgCard.appendChild(presetGrid);

          // Salvar preset personalizado
          const nameInput = el('input', {
            type: 'text',
            className: 'studio-input',
            placeholder: 'Nome do novo preset...',
          });
          lgCard.appendChild(
            el('div', { className: 'lg-custom-preset-row' }, [
              nameInput,
              el(
                'button',
                {
                  type: 'button',
                  className: 'studio-btn primary',
                  style: { height: '26px', padding: '0 9px', fontSize: '10.5px' },
                  onClick: () => {
                    const nm = nameInput.value.trim();
                    if (!nm) {
                      callbacks.onNotify?.('Digite um nome para salvar o preset.', 'warning');
                      return;
                    }
                    saveCustomLiquidGlassPreset(nm, lgCfg);
                    nameInput.value = '';
                    callbacks.onNotify?.(`Preset "${nm}" salvo!`, 'success');
                    render();
                  },
                },
                'Salvar'
              ),
            ])
          );

          // Exportar / Importar presets em JSON com todos os parâmetros editados
          const exportCurrentLgPreset = () => {
            const matched = allPresets.find((p) => p.id === lgCfg.presetId);
            const presetName = (nameInput.value || '').trim()
              || (matched ? `${matched.name}` : '')
              || (primary?.name ? `Glass ${primary.name}` : 'Liquid Glass Preset');
            const slug = presetName
              .toLowerCase()
              .normalize('NFD')
              .replace(/[\u0300-\u036f]/g, '')
              .replace(/[^a-z0-9]+/g, '-')
              .replace(/^-+|-+$/g, '') || 'liquid-glass-preset';
            const json = exportLiquidGlassConfigPresetJson(presetName, lgCfg);
            triggerDownload(json, `${slug}.json`, 'application/json;charset=utf-8');
            callbacks.onNotify?.(`Preset "${presetName}" exportado com todos os parâmetros (.json)!`, 'success');
          };

          const lgPresetFileInput = el('input', {
            type: 'file',
            accept: '.json,.illg,application/json',
            style: { display: 'none' },
            onChange: (e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              const reader = new FileReader();
              reader.onload = () => {
                const res = importCustomLiquidGlassPresets(String(reader.result || ''));
                if (!res.ok) {
                  callbacks.onNotify?.(res.error || 'Falha ao importar presets Liquid Glass.', 'error');
                  return;
                }
                const firstImported = res.importedPresets?.[0] || null;
                if (firstImported) {
                  updateSelected((o) => {
                    if (!canObjectUseLiquidGlass(o)) return;
                    o.liquidGlass = createLiquidGlassFromPreset(firstImported.id);
                  }, `Liquid Glass: Importar ${firstImported.name}`);
                }
                const parts = [];
                if (res.importedCount > 0) parts.push(`${res.importedCount} importado${res.importedCount > 1 ? 's' : ''}`);
                if (res.updatedCount > 0) parts.push(`${res.updatedCount} atualizado${res.updatedCount > 1 ? 's' : ''}`);
                const appliedNote = firstImported ? ` • "${firstImported.name}" aplicado` : '';
                callbacks.onNotify?.(`Presets Liquid Glass: ${parts.join(', ')}${appliedNote}.`, 'success');
                render();
              };
              reader.onerror = () => {
                callbacks.onNotify?.('Erro ao ler o arquivo selecionado.', 'error');
              };
              reader.readAsText(file);
              lgPresetFileInput.value = '';
            },
          });

          lgCard.appendChild(
            el('div', { className: 'lg-custom-preset-actions' }, [
              lgPresetFileInput,
              el(
                'button',
                {
                  type: 'button',
                  className: 'studio-btn outline',
                  'data-lg-preset-action': 'import',
                  title: 'Importar preset Liquid Glass (.json) e aplicar com todos os parâmetros',
                  onClick: () => lgPresetFileInput.click(),
                },
                [icon('upload', 12), 'Importar']
              ),
              el(
                'button',
                {
                  type: 'button',
                  className: 'studio-btn outline',
                  'data-lg-preset-action': 'export-current',
                  title: 'Exportar todos os parâmetros editados do objeto atual em JSON',
                  onClick: exportCurrentLgPreset,
                },
                [icon('download', 12), 'Exportar Preset']
              ),
              customPresets.length > 0
                ? el(
                    'button',
                    {
                      type: 'button',
                      className: 'studio-btn outline',
                      'data-lg-preset-action': 'export',
                      title: `Exportar todos os ${customPresets.length} preset(s) salvo(s) em um único JSON`,
                      onClick: () => {
                        const json = exportCustomLiquidGlassPresetsJson();
                        triggerDownload(json, 'liquid-glass-presets.json', 'application/json;charset=utf-8');
                        callbacks.onNotify?.(`${customPresets.length} preset${customPresets.length > 1 ? 's' : ''} Liquid Glass exportado${customPresets.length > 1 ? 's' : ''}!`, 'success');
                      },
                    },
                    [icon('download', 12), `Todos (${customPresets.length})`]
                  )
                : null,
            ].filter(Boolean))
          );

          if (customPresets.length > 0) {
            lgCard.appendChild(
              el(
                'div',
                { style: { fontSize: '9.5px', color: 'var(--text-muted)', marginTop: '4px', textAlign: 'center' } },
                `${customPresets.length} preset${customPresets.length > 1 ? 's' : ''} salvo${customPresets.length > 1 ? 's' : ''} • Alt+clique para remover`
              )
            );
          }
        } else if (!lgCfg.enabled) {
          lgCard.appendChild(
            el('div', { style: { fontSize: '11px', color: 'var(--text-muted)', padding: '6px 2px', textAlign: 'center' } }, 'Ative o Liquid Glass ou escolha um preset na aba Presets.')
          );
        } else if (lgActiveTab === 'geometry') {
          lgCard.appendChild(
            el('div', { className: 'lg-obj-group' }, [
              el('div', { className: 'lg-obj-group-title' }, 'Geometria & Volume Óptico'),
              makeLgSlider({ propKey: 'thickness', label: 'Espessura', min: 10, max: 400, step: 5, value: Math.round((lgCfg.thickness ?? 1) * 100), displayFn: (v) => `${(v / 100).toFixed(2)}×`, parseFn: (v) => v / 100, commitLabel: 'Liquid Glass: Espessura' }),
              makeLgSlider({ propKey: 'bevel', label: 'Bisel', min: 0, max: 100, step: 1, value: Math.round((lgCfg.bevel ?? 0.35) * 100), displayFn: (v) => `${Math.round(v)}%`, parseFn: (v) => v / 100, commitLabel: 'Liquid Glass: Bisel' }),
              makeLgSlider({ propKey: 'cornerRadius', label: 'Raio de Curvatura', min: 0, max: 120, step: 1, value: Math.round(lgCfg.cornerRadius ?? 0), displayFn: (v) => `${Math.round(v)} px`, commitLabel: 'Liquid Glass: Raio de Curvatura' }),
              makeLgSlider({ propKey: 'volume', label: 'Volume Aparente', min: 0, max: 200, step: 5, value: Math.round((lgCfg.volume ?? 0.65) * 100), displayFn: (v) => `${Math.round(v)}%`, parseFn: (v) => v / 100, commitLabel: 'Liquid Glass: Volume' }),
              makeLgSlider({ propKey: 'convexity', label: 'Convexidade', min: 0, max: 100, step: 1, value: Math.round((lgCfg.convexity ?? 0.55) * 100), displayFn: (v) => `${Math.round(v)}%`, parseFn: (v) => v / 100, commitLabel: 'Liquid Glass: Convexidade' }),
              makeLgSlider({ propKey: 'concavity', label: 'Concavidade', min: 0, max: 100, step: 1, value: Math.round((lgCfg.concavity ?? 0) * 100), displayFn: (v) => `${Math.round(v)}%`, parseFn: (v) => v / 100, commitLabel: 'Liquid Glass: Concavidade' }),
              makeLgSlider({ propKey: 'asymmetry', label: 'Assimetria', min: -100, max: 100, step: 2, value: Math.round((lgCfg.asymmetry ?? 0) * 100), displayFn: (v) => `${Math.round(v)}%`, parseFn: (v) => v / 100, commitLabel: 'Liquid Glass: Assimetria' }),
              makeLgSlider({ propKey: 'curvature', label: 'Curvatura Independente', min: 0, max: 200, step: 5, value: Math.round((lgCfg.curvature ?? 0.6) * 100), displayFn: (v) => `${Math.round(v)}%`, parseFn: (v) => v / 100, commitLabel: 'Liquid Glass: Curvatura' }),
            ])
          );
        } else if (lgActiveTab === 'material') {
          const eqState = evaluateOpticalEquation(lgCfg);
          const eqModeSel = el(
            'select',
            {
              className: 'studio-input',
              style: { width: '100%', height: '26px', fontSize: '11px' },
              onChange: (e) => {
                updateSelected((o) => {
                  if (!canObjectUseLiquidGlass(o)) return;
                  o.liquidGlass = { ...normalizeLiquidGlassConfig(o.liquidGlass), snellMode: e.target.value };
                }, 'Liquid Glass: Modelo da equação');
              },
            },
            SNELL_MODES.map((m) => el('option', { value: m.id }, m.label))
          );
          eqModeSel.value = eqState.mode;

          lgCard.appendChild(
            el('div', { className: 'lg-obj-group' }, [
              el('div', { className: 'lg-obj-group-title' }, 'Material & Refração'),
              makeLgSlider({ propKey: 'ior', label: 'Meio Refrativo (n₂ / IOR)', min: 0, max: 800, step: 2, value: Math.round((lgCfg.ior ?? 1.52) * 100), displayFn: (v) => `${(v / 100).toFixed(2)} n`, parseFn: (v) => v / 100, commitLabel: 'Liquid Glass: Índice de Refração (n₂)' }),
              makeLgSlider({ propKey: 'refraction', label: 'Intensidade da Refração', min: 0, max: 200, step: 1, value: Math.round(lgCfg.refraction), displayFn: (v) => `${Math.round(v)}`, commitLabel: 'Liquid Glass: Refração' }),
              makeLgSlider({ propKey: 'distortion', label: 'Distorção Óptica', min: 0, max: 250, step: 5, value: Math.round((lgCfg.distortion ?? 0.35) * 100), displayFn: (v) => `${Math.round(v)}%`, parseFn: (v) => v / 100, commitLabel: 'Liquid Glass: Distorção' }),
              makeLgSlider({ propKey: 'dispersion', label: 'Dispersão Cromática', min: 0, max: 250, step: 5, value: Math.round(lgCfg.dispersion * 100), displayFn: (v) => `${Math.round(v)}%`, parseFn: (v) => v / 100, commitLabel: 'Liquid Glass: Dispersão' }),
              makeLgSlider({ propKey: 'dispersionLines', label: 'Linhas Espectrais', min: DISPERSION_MIN_LINES, max: DISPERSION_MAX_LINES, step: 1, value: Math.round(lgCfg.dispersionLines ?? 15), displayFn: (v) => `${Math.round(v)} linhas`, commitLabel: 'Liquid Glass: Linhas Espectrais' }),
              (() => {
                const rbEnabled = Boolean(lgCfg.rainbowEnabled);
                const rbCount = Math.round(lgCfg.rainbowColorCount ?? 7);
                const rbPreset = lgCfg.rainbowPreset || 'solar';
                const rbPhase = Math.round(lgCfg.rainbowPhase ?? 0);
                const rbSat = lgCfg.rainbowSaturation ?? 1.0;
                const rbCustom = Array.isArray(lgCfg.rainbowCustomColors) && lgCfg.rainbowCustomColors.length >= 3
                  ? lgCfg.rainbowCustomColors
                  : ['#FF004C', '#FFD500', '#00E5FF'];

                const rbPreviewBar = el('div', {
                  style: {
                    height: '12px',
                    width: '100%',
                    borderRadius: '6px',
                    border: '1px solid rgba(255,255,255,0.16)',
                    background: buildRainbowCssGradient(lgCfg, 90),
                    opacity: rbEnabled ? '1' : '0.45',
                    transition: 'opacity 120ms ease',
                  },
                  title: `Gama arco-íris com ${rbCount} cores no gradiente`,
                });

                const refreshBar = (patch) => {
                  rbPreviewBar.style.background = buildRainbowCssGradient({ ...lgCfg, ...patch }, 90);
                };

                const countReadout = el('span', { className: 'font-mono-num', style: { color: 'var(--text-primary)', fontWeight: '600' } }, `${rbCount} cores`);
                const countSlider = el('input', {
                  type: 'range',
                  min: String(RAINBOW_MIN_COLORS),
                  max: String(RAINBOW_MAX_COLORS),
                  step: '1',
                  value: String(rbCount),
                  'data-lg-obj-prop': 'rainbowColorCount',
                  style: { width: '100%', accentColor: 'var(--accent-primary)', cursor: 'pointer' },
                  onInput: (e) => {
                    const n = Math.max(RAINBOW_MIN_COLORS, Math.min(RAINBOW_MAX_COLORS, Math.round(Number(e.target.value) || 7)));
                    countReadout.textContent = `${n} cores`;
                    refreshBar({ rainbowColorCount: n });
                    previewSelected((o) => {
                      if (!canObjectUseLiquidGlass(o)) return;
                      o.liquidGlass = normalizeLiquidGlassConfig({ ...(o.liquidGlass || lgCfg), enabled: true, rainbowEnabled: true, rainbowColorCount: n });
                    });
                  },
                  onChange: (e) => {
                    const n = Math.max(RAINBOW_MIN_COLORS, Math.min(RAINBOW_MAX_COLORS, Math.round(Number(e.target.value) || 7)));
                    updateSelected((o) => {
                      if (!canObjectUseLiquidGlass(o)) return;
                      o.liquidGlass = normalizeLiquidGlassConfig({ ...(o.liquidGlass || lgCfg), enabled: true, rainbowEnabled: true, rainbowColorCount: n });
                    }, `Liquid Glass: ${n} cores no arco-íris`);
                  },
                });

                const presetChips = el(
                  'div',
                  { className: 'optical-eq-chips', style: { flexWrap: 'wrap', gap: '4px' } },
                  RAINBOW_SPECTRUM_PRESETS.map((p) =>
                    el(
                      'button',
                      {
                        type: 'button',
                        className: 'optical-eq-chip',
                        'data-active': String(rbPreset === p.id),
                        onClick: () => {
                          updateSelected((o) => {
                            if (!canObjectUseLiquidGlass(o)) return;
                            o.liquidGlass = normalizeLiquidGlassConfig({
                              ...(o.liquidGlass || lgCfg),
                              enabled: true,
                              rainbowEnabled: true,
                              rainbowPreset: p.id,
                            });
                          }, `Liquid Glass: Gama ${p.label}`);
                        },
                      },
                      p.label
                    )
                  )
                );

                const customRow = rbPreset === 'custom'
                  ? el('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '6px', marginTop: '4px' } },
                      ['Início', 'Meio', 'Fim'].map((lbl, idx) => {
                        const colInput = el('input', {
                          type: 'color',
                          value: rbCustom[idx] || '#FFFFFF',
                          style: { width: '100%', height: '24px', borderRadius: '4px', border: '1px solid rgba(255,255,255,0.16)', background: 'transparent', padding: '0', cursor: 'pointer' },
                          onInput: (e) => {
                            const nextColors = [...rbCustom];
                            nextColors[idx] = e.target.value;
                            refreshBar({ rainbowCustomColors: nextColors });
                            previewSelected((o) => {
                              if (!canObjectUseLiquidGlass(o)) return;
                              o.liquidGlass = normalizeLiquidGlassConfig({
                                ...(o.liquidGlass || lgCfg),
                                enabled: true,
                                rainbowEnabled: true,
                                rainbowPreset: 'custom',
                                rainbowCustomColors: nextColors,
                              });
                            });
                          },
                          onChange: (e) => {
                            const nextColors = [...rbCustom];
                            nextColors[idx] = e.target.value;
                            updateSelected((o) => {
                              if (!canObjectUseLiquidGlass(o)) return;
                              o.liquidGlass = normalizeLiquidGlassConfig({
                                ...(o.liquidGlass || lgCfg),
                                enabled: true,
                                rainbowEnabled: true,
                                rainbowPreset: 'custom',
                                rainbowCustomColors: nextColors,
                              });
                            }, `Liquid Glass: Cor ${lbl} do arco-íris`);
                          },
                        });
                        return el('label', { style: { display: 'flex', flexDirection: 'column', gap: '2px', fontSize: '10px', opacity: '0.8' } }, [lbl, colInput]);
                      })
                    )
                  : null;

                const toggleRow = el('label', {
                  className: 'checkbox-row',
                  style: { justifyContent: 'space-between', fontSize: '11px', marginBottom: '2px' },
                }, [
                  el('span', {}, 'Gama Arco-Íris (3–100 cores)'),
                  el('input', {
                    type: 'checkbox',
                    checked: rbEnabled,
                    onChange: (e) => {
                      const nextOn = Boolean(e.target.checked);
                      updateSelected((o) => {
                        if (!canObjectUseLiquidGlass(o)) return;
                        o.liquidGlass = normalizeLiquidGlassConfig({
                          ...o.liquidGlass,
                          rainbowEnabled: nextOn,
                          dispersion: nextOn && (o.liquidGlass?.dispersion ?? 0) < 0.2 ? 0.85 : (o.liquidGlass?.dispersion ?? 0.55),
                        });
                      }, nextOn ? 'Liquid Glass: Ativar gama arco-íris' : 'Liquid Glass: Desativar gama arco-íris');
                    },
                  }),
                ]);

                const children = [
                  toggleRow,
                  rbPreviewBar,
                ];
                if (rbEnabled) {
                  children.push(
                    el('div', { style: { display: 'flex', flexDirection: 'column', gap: '3px' } }, [
                      el('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '10.5px', opacity: '0.88' } }, [
                        el('span', {}, 'Cores no Gradiente'),
                        countReadout,
                      ]),
                      countSlider,
                    ]),
                    presetChips,
                    customRow,
                    makeLgSlider({ propKey: 'rainbowSpread', label: 'Largura do Gradiente', min: 20, max: 400, step: 5, value: Math.round((lgCfg.rainbowSpread ?? 1.8) * 100), displayFn: (v) => `${Math.round(v)}%`, parseFn: (v) => v / 100, commitLabel: 'Liquid Glass: Largura do arco-íris' }),
                    makeLgSlider({ propKey: 'rainbowPhase', label: 'Rotação da Gama', min: 0, max: 360, step: 1, value: rbPhase, displayFn: (v) => `${Math.round(v)}°`, commitLabel: 'Liquid Glass: Rotação do arco-íris' }),
                    makeLgSlider({ propKey: 'rainbowSaturation', label: 'Saturação da Gama', min: 0, max: 200, step: 5, value: Math.round(rbSat * 100), displayFn: (v) => `${Math.round(v)}%`, parseFn: (v) => v / 100, commitLabel: 'Liquid Glass: Saturação do arco-íris' })
                  );
                }

                return el('div', {
                  className: 'optical-eq-card',
                  'data-rainbow-gamut': 'true',
                  style: { display: 'flex', flexDirection: 'column', gap: '6px', marginTop: '4px' },
                }, children.filter(Boolean));
              })(),
              (() => {
                const mapProfile = lgCfg.refractionMapProfile || 'auto';
                const mapRes = Math.round(lgCfg.refractionMapRes ?? 64);
                const mapStrength = lgCfg.refractionMapStrength ?? 1.0;
                const localBox = computeObjectLocalTightBox(primary, state.doc);
                const isGroupShape = primary.kind === 'group';
                const shapeBadgeText =
                  isGroupShape ? 'Grupo composto'
                    : primary.kind === 'path' ? 'Caminho vetorial'
                      : primary.kind === 'shape' ? `Forma (${primary.shapeKind || 'shape'})`
                        : 'Caixa do objeto';

                const previewCanvas = el('canvas', {
                  width: '160',
                  height: '96',
                  'data-refraction-map-canvas': 'true',
                  style: {
                    width: '100%',
                    height: '96px',
                    borderRadius: '8px',
                    border: '1px solid rgba(255,255,255,0.12)',
                    background: '#0f172a',
                    display: 'block',
                    objectFit: 'contain',
                  },
                });
                const resMetaSpan = el(
                  'span',
                  { className: 'font-mono-num', style: { fontSize: '9.5px', opacity: '0.78' } },
                  ''
                );

                const drawRefractionMapPreview = (overridePatch = null) => {
                  const ctx = previewCanvas.getContext('2d');
                  if (!ctx) return;
                  const sampleCfg = overridePatch
                    ? normalizeLiquidGlassConfig({ ...lgCfg, ...overridePatch })
                    : lgCfg;
                  const sampleObj = { ...primary, liquidGlass: sampleCfg };
                  const pvMaxGrid = Math.max(48, Math.min(96, Math.round(sampleCfg.refractionMapRes || 64)));
                  const field = buildGlassLensNormalField(sampleObj, state.doc, localBox, { maxGrid: pvMaxGrid });
                  if (!field) return;

                  const cw = previewCanvas.width;
                  const ch = previewCanvas.height;
                  ctx.fillStyle = '#0f172a';
                  ctx.fillRect(0, 0, cw, ch);

                  const off = document.createElement('canvas');
                  off.width = field.width;
                  off.height = field.height;
                  const octx = off.getContext('2d');
                  const imgData = octx.createImageData(field.width, field.height);
                  const dst = imgData.data;
                  const src = field.rgba;
                  const em = field.edgeMask;
                  const pxCount = field.width * field.height;

                  for (let i = 0; i < pxCount; i++) {
                    const si = i * 4;
                    if (refractionMapViewMode === 'height') {
                      const hVal = src[si + 2];
                      dst[si] = Math.round(hVal * 0.45);
                      dst[si + 1] = Math.round(hVal * 0.85);
                      dst[si + 2] = Math.min(255, Math.round(40 + hVal * 0.85));
                      dst[si + 3] = 255;
                    } else if (refractionMapViewMode === 'edge') {
                      const eVal = em ? em[i] : 0;
                      const inside = src[si + 2] > 0;
                      dst[si] = inside ? eVal : Math.round(eVal * 0.25);
                      dst[si + 1] = inside ? Math.round(eVal * 0.72) : Math.round(eVal * 0.35);
                      dst[si + 2] = inside ? Math.min(255, Math.round(80 + eVal * 0.7)) : Math.round(eVal * 0.5);
                      dst[si + 3] = 255;
                    } else {
                      dst[si] = src[si];
                      dst[si + 1] = src[si + 1];
                      dst[si + 2] = src[si + 2];
                      dst[si + 3] = 255;
                    }
                  }
                  octx.putImageData(imgData, 0, 0);

                  const pad = 6;
                  const availW = cw - pad * 2;
                  const availH = ch - pad * 2;
                  const scale = Math.min(availW / field.width, availH / field.height);
                  const drawW = field.width * scale;
                  const drawH = field.height * scale;
                  const dx = (cw - drawW) * 0.5;
                  const dy = (ch - drawH) * 0.5;
                  ctx.imageSmoothingEnabled = true;
                  ctx.drawImage(off, dx, dy, drawW, drawH);
                  resMetaSpan.textContent = `${field.width}×${field.height}px · ${shapeBadgeText}`;
                };

                drawRefractionMapPreview();

                const viewModes = [
                  { id: 'normal', label: 'Normal (RG)' },
                  { id: 'height', label: 'Altura (SDF)' },
                  { id: 'edge', label: 'Borda' },
                ];
                const viewModeBtns = viewModes.map((vm) =>
                  el('button', {
                    type: 'button',
                    className: 'optical-eq-chip',
                    'data-active': String(refractionMapViewMode === vm.id),
                    'data-refmap-view': vm.id,
                    style: { flex: '1', padding: '3px 4px', fontSize: '9.5px' },
                    onClick: () => {
                      refractionMapViewMode = vm.id;
                      viewModeBtns.forEach((b) => {
                        b.setAttribute('data-active', String(b.getAttribute('data-refmap-view') === vm.id));
                      });
                      drawRefractionMapPreview();
                    },
                  }, vm.label)
                );

                const profileChips = el(
                  'div',
                  { className: 'optical-eq-chips', style: { flexWrap: 'wrap' } },
                  REFRACTION_MAP_PROFILES.map((pf) =>
                    el('button', {
                      type: 'button',
                      className: 'optical-eq-chip',
                      'data-active': String(mapProfile === pf.id),
                      'data-refmap-profile': pf.id,
                      onClick: () => {
                        updateSelected((o) => {
                          if (!canObjectUseLiquidGlass(o)) return;
                          o.liquidGlass = normalizeLiquidGlassConfig({
                            ...(o.liquidGlass || lgCfg),
                            enabled: true,
                            refractionMapProfile: pf.id,
                          });
                        }, `Liquid Glass: Mapa de refração ${pf.shortLabel}`);
                      },
                    }, pf.shortLabel)
                  )
                );

                const strengthVal = el('span', { className: 'font-mono-num', style: { fontSize: '10.5px', color: 'var(--text-secondary)' } }, `${Math.round(mapStrength * 100)}%`);
                const strengthInput = el('input', {
                  type: 'range',
                  min: '0',
                  max: '250',
                  step: '5',
                  value: String(Math.round(mapStrength * 100)),
                  'data-lg-obj-prop': 'refractionMapStrength',
                  style: { width: '100%', accentColor: 'var(--accent-primary)', cursor: 'pointer' },
                  onInput: (e) => {
                    const pct = Number(e.target.value);
                    const val = pct / 100;
                    strengthVal.textContent = `${Math.round(pct)}%`;
                    drawRefractionMapPreview({ refractionMapStrength: val });
                    previewSelected((o) => {
                      if (!canObjectUseLiquidGlass(o)) return;
                      o.liquidGlass = normalizeLiquidGlassConfig({ ...(o.liquidGlass || lgCfg), enabled: true, refractionMapStrength: val });
                    });
                  },
                  onChange: (e) => {
                    const val = Number(e.target.value) / 100;
                    updateSelected((o) => {
                      if (!canObjectUseLiquidGlass(o)) return;
                      o.liquidGlass = normalizeLiquidGlassConfig({ ...(o.liquidGlass || lgCfg), enabled: true, refractionMapStrength: val });
                    }, 'Liquid Glass: Profundidade do mapa');
                  },
                });

                const resVal = el('span', { className: 'font-mono-num', style: { fontSize: '10.5px', color: 'var(--text-secondary)' } }, `${mapRes} px`);
                const resInput = el('input', {
                  type: 'range',
                  min: '48',
                  max: '160',
                  step: '8',
                  value: String(mapRes),
                  'data-lg-obj-prop': 'refractionMapRes',
                  style: { width: '100%', accentColor: 'var(--accent-primary)', cursor: 'pointer' },
                  onInput: (e) => {
                    const r = Math.round(Number(e.target.value));
                    resVal.textContent = `${r} px`;
                    drawRefractionMapPreview({ refractionMapRes: r });
                    previewSelected((o) => {
                      if (!canObjectUseLiquidGlass(o)) return;
                      o.liquidGlass = normalizeLiquidGlassConfig({ ...(o.liquidGlass || lgCfg), enabled: true, refractionMapRes: r });
                    });
                  },
                  onChange: (e) => {
                    const r = Math.round(Number(e.target.value));
                    updateSelected((o) => {
                      if (!canObjectUseLiquidGlass(o)) return;
                      o.liquidGlass = normalizeLiquidGlassConfig({ ...(o.liquidGlass || lgCfg), enabled: true, refractionMapRes: r });
                    }, 'Liquid Glass: Precisão do mapa');
                  },
                });

                const exportMapBtn = el('button', {
                  type: 'button',
                  className: 'optical-eq-chip',
                  'data-refmap-export': 'true',
                  style: { width: '100%', justifyContent: 'center', fontWeight: '600', padding: '5px 8px' },
                  onClick: () => {
                    const pngUrl = buildGlassLensNormalMapDataUrl(primary, state.doc, localBox, { maxGrid: mapRes });
                    if (!pngUrl) return;
                    const a = document.createElement('a');
                    a.href = pngUrl;
                    a.download = `mapa-refracao-${primary.id || 'objeto'}-${mapProfile}.png`;
                    document.body.appendChild(a);
                    a.click();
                    a.remove();
                  },
                }, 'Baixar PNG do Mapa');

                return el('div', {
                  className: 'optical-eq-card',
                  'data-refraction-map-card': 'true',
                  style: { display: 'flex', flexDirection: 'column', gap: '6px', marginTop: '4px' },
                }, [
                  el('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px' } }, [
                    el('span', { style: { fontSize: '11px', fontWeight: '600' } }, 'Mapa de Refração da Forma'),
                    resMetaSpan,
                  ]),
                  previewCanvas,
                  el('div', { style: { display: 'flex', gap: '4px' } }, viewModeBtns),
                  profileChips,
                  el('div', { style: { display: 'flex', flexDirection: 'column', gap: '2px' } }, [
                    el('div', { style: { display: 'flex', justifyContent: 'space-between', fontSize: '10.5px' } }, [
                      el('span', { style: { color: 'var(--text-secondary)' } }, 'Profundidade do Mapa'),
                      strengthVal,
                    ]),
                    strengthInput,
                  ]),
                  el('div', { style: { display: 'flex', flexDirection: 'column', gap: '2px' } }, [
                    el('div', { style: { display: 'flex', justifyContent: 'space-between', fontSize: '10.5px' } }, [
                      el('span', { style: { color: 'var(--text-secondary)' } }, 'Precisão do Mapa'),
                      resVal,
                    ]),
                    resInput,
                  ]),
                  exportMapBtn,
                ]);
              })(),
              el('div', { className: 'optical-eq-card', 'data-optical-eq': 'true' }, [
                el('div', { className: 'optical-eq-formula', 'data-tir': String(eqState.isTir) }, eqState.formulaText),
                el('div', { className: 'optical-eq-metrics' }, [
                  el('div', { className: 'optical-eq-metric' }, [
                    el('span', { className: 'optical-eq-metric-label' }, eqState.criticalDeg !== null ? 'θc crítico' : 'Ganho'),
                    el('span', { className: 'optical-eq-metric-val' }, eqState.criticalDeg !== null ? `${eqState.criticalDeg}°` : `${eqState.snellGain.toFixed(2)}×`),
                  ]),
                  el('div', { className: 'optical-eq-metric' }, [
                    el('span', { className: 'optical-eq-metric-label' }, 'R₀'),
                    el('span', { className: 'optical-eq-metric-val' }, `${(eqState.fresnelR0 * 100).toFixed(1)}%`),
                  ]),
                  el('div', { className: 'optical-eq-metric' }, [
                    el('span', { className: 'optical-eq-metric-label' }, 'R(θ₁)'),
                    el('span', { className: 'optical-eq-metric-val' }, `${(eqState.fresnelAtTheta * 100).toFixed(1)}%`),
                  ]),
                ]),
                eqModeSel,
                el(
                  'div',
                  { className: 'optical-eq-chips' },
                  INCIDENT_MEDIUM_PRESETS.map((p) =>
                    el(
                      'button',
                      {
                        type: 'button',
                        className: 'optical-eq-chip',
                        'data-active': String(Math.abs((lgCfg.iorIncident ?? 1.0) - p.value) < 0.015),
                        onClick: () => {
                          updateSelected((o) => {
                            if (!canObjectUseLiquidGlass(o)) return;
                            o.liquidGlass = { ...normalizeLiquidGlassConfig(o.liquidGlass), iorIncident: p.value };
                          }, `Liquid Glass: Meio incidente ${p.label}`);
                        },
                      },
                      `${p.label} ${p.value.toFixed(2)}`
                    )
                  )
                ),
                makeLgSlider({ propKey: 'iorIncident', label: 'Meio Incidente (n₁)', min: 0, max: 800, step: 2, value: Math.round((lgCfg.iorIncident ?? 1.0) * 100), displayFn: (v) => `${(v / 100).toFixed(2)} n`, parseFn: (v) => v / 100, commitLabel: 'Liquid Glass: Meio Incidente (n₁)' }),
                makeLgSlider({ propKey: 'snellThetaDeg', label: 'Ângulo de Incidência (θ₁)', min: 0, max: 89, step: 1, value: Math.round(lgCfg.snellThetaDeg ?? 44), displayFn: (v) => `${Math.round(v)}°`, commitLabel: 'Liquid Glass: Ângulo θ₁' }),
                makeLgSlider({ propKey: 'snellGainScale', label: 'Multiplicador de Desvio (k)', min: 0, max: 400, step: 5, value: Math.round((lgCfg.snellGainScale ?? 1.0) * 100), displayFn: (v) => `${(v / 100).toFixed(2)}×`, parseFn: (v) => v / 100, commitLabel: 'Liquid Glass: Multiplicador k' }),
                makeLgSlider({ propKey: 'cauchyB', label: 'Cauchy B (B/λ²)', min: 0, max: 250, step: 2, value: Math.round((lgCfg.cauchyB ?? 0.0) * 1000), displayFn: (v) => `${(v / 1000).toFixed(3)} µm²`, parseFn: (v) => v / 1000, commitLabel: 'Liquid Glass: Dispersão de Cauchy (B)' }),
                makeLgSlider({ propKey: 'fresnelPower', label: 'Expoente Fresnel-Schlick (p)', min: 5, max: 120, step: 5, value: Math.round((lgCfg.fresnelPower ?? 5.0) * 10), displayFn: (v) => `${(v / 10).toFixed(1)}`, parseFn: (v) => v / 10, commitLabel: 'Liquid Glass: Expoente Fresnel' }),
                makeLgSlider({ propKey: 'tirStrength', label: 'Reflexão Interna Total (TIR)', min: 0, max: 100, step: 2, value: Math.round((lgCfg.tirStrength ?? 1.0) * 100), displayFn: (v) => `${Math.round(v)}%`, parseFn: (v) => v / 100, commitLabel: 'Liquid Glass: TIR' }),
              ]),
              makeLgSlider({ propKey: 'blur', label: 'Desfoque (Blur)', min: 0, max: 60, step: 1, value: Math.round(lgCfg.blur), displayFn: (v) => `${Math.round(v)} px`, commitLabel: 'Liquid Glass: Desfoque' }),
              makeLgSlider({ propKey: 'absorption', label: 'Absorção', min: 0, max: 100, step: 1, value: Math.round((lgCfg.absorption ?? 0.08) * 100), displayFn: (v) => `${Math.round(v)}%`, parseFn: (v) => v / 100, commitLabel: 'Liquid Glass: Absorção' }),
              makeLgColorRow('tintColor', 'Tonalidade', lgCfg.tintColor, 'Liquid Glass: Tonalidade'),
              makeLgSlider({ propKey: 'tintOpacity', label: 'Opacidade da Cor', min: 0, max: 85, step: 1, value: Math.round(lgCfg.tintOpacity * 100), displayFn: (v) => `${Math.round(v)}%`, parseFn: (v) => v / 100, commitLabel: 'Liquid Glass: Opacidade da Cor' }),
              makeLgSlider({ propKey: 'saturation', label: 'Saturação', min: 40, max: 280, step: 5, value: Math.round(lgCfg.saturation * 100), displayFn: (v) => `${Math.round(v)}%`, parseFn: (v) => v / 100, commitLabel: 'Liquid Glass: Saturação' }),
              makeLgSlider({ propKey: 'brightness', label: 'Luminosidade', min: 50, max: 160, step: 2, value: Math.round(lgCfg.brightness * 100), displayFn: (v) => `${Math.round(v)}%`, parseFn: (v) => v / 100, commitLabel: 'Liquid Glass: Luminosidade' }),
              makeLgSlider({ propKey: 'frostGrain', label: 'Textura Fosca', min: 0, max: 50, step: 1, value: Math.round(lgCfg.frostGrain * 100), displayFn: (v) => `${Math.round(v)}%`, parseFn: (v) => v / 100, commitLabel: 'Liquid Glass: Textura Fosca' }),
              el('div', { style: { display: 'flex', flexDirection: 'column', gap: '6px', marginTop: '6px', paddingTop: '6px', borderTop: '1px solid rgba(255,255,255,0.08)' } }, [
                el('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: '10px', fontWeight: '600', color: 'var(--text-secondary)' } }, [
                  el('span', {}, 'Pixelação do Fundo'),
                  el('span', { className: 'font-mono-num', style: { color: (lgCfg.pixelate ?? 0) >= 2 ? 'var(--accent-primary)' : 'var(--text-muted)' } }, (lgCfg.pixelate ?? 0) >= 2 ? `${Math.round(lgCfg.pixelate)} px` : 'Off'),
                ]),
                el(
                  'div',
                  { style: { display: 'flex', gap: '4px' } },
                  [0, 4, 8, 16, 32].map((sz) => {
                    const active = Math.round(lgCfg.pixelate ?? 0) === sz;
                    return el(
                      'button',
                      {
                        type: 'button',
                        className: 'seg-btn',
                        'data-active': String(active),
                        style: { flex: '1', height: '22px', fontSize: '10px', padding: '0 4px' },
                        onClick: () => {
                          updateSelected((o) => {
                            if (!canObjectUseLiquidGlass(o)) return;
                            o.liquidGlass = normalizeLiquidGlassConfig({ ...(o.liquidGlass || lgCfg), enabled: true, pixelate: sz });
                          }, sz === 0 ? 'Liquid Glass: Desativar pixelação' : `Liquid Glass: Pixelação ${sz}px`);
                        },
                      },
                      sz === 0 ? 'Off' : `${sz}px`
                    );
                  })
                ),
                makeLgSlider({ propKey: 'pixelate', label: 'Tamanho do Pixel', min: 0, max: 64, step: 1, value: Math.round(lgCfg.pixelate ?? 0), displayFn: (v) => (Math.round(v) >= 2 ? `${Math.round(v)} px` : 'Desligado'), commitLabel: 'Liquid Glass: Tamanho do Pixel' }),
                makeLgSlider({ propKey: 'pixelateOpacity', label: 'Intensidade da Pixelação', min: 0, max: 100, step: 1, value: Math.round((lgCfg.pixelateOpacity ?? 1.0) * 100), displayFn: (v) => `${Math.round(v)}%`, parseFn: (v) => v / 100, commitLabel: 'Liquid Glass: Intensidade da Pixelação' }),
              ]),
            ])
          );
        } else if (lgActiveTab === 'lighting') {
          lgCard.appendChild(
            el('div', { className: 'lg-obj-group' }, [
              el('div', { className: 'lg-obj-group-title' }, 'Iluminação, Fresnel & Sombras'),
              makeLgSlider({ propKey: 'specularIntensity', label: 'Luz Principal (Especular)', min: 0, max: 100, step: 1, value: Math.round(lgCfg.specularIntensity * 100), displayFn: (v) => `${Math.round(v)}%`, parseFn: (v) => v / 100, commitLabel: 'Liquid Glass: Brilho Especular' }),
              makeLgSlider({ propKey: 'specularAngle', label: 'Ângulo Luz Principal', min: -180, max: 180, step: 2, value: Math.round(lgCfg.specularAngle), displayFn: (v) => `${Math.round(v)}°`, commitLabel: 'Liquid Glass: Ângulo da Luz' }),
              makeLgSlider({ propKey: 'secondaryLightIntensity', label: 'Luz Secundária', min: 0, max: 100, step: 1, value: Math.round((lgCfg.secondaryLightIntensity ?? 0.32) * 100), displayFn: (v) => `${Math.round(v)}%`, parseFn: (v) => v / 100, commitLabel: 'Liquid Glass: Luz Secundária' }),
              makeLgSlider({ propKey: 'secondaryLightAngle', label: 'Ângulo Luz Secundária', min: -180, max: 180, step: 2, value: Math.round(lgCfg.secondaryLightAngle ?? 138), displayFn: (v) => `${Math.round(v)}°`, commitLabel: 'Liquid Glass: Ângulo Secundário' }),
              makeLgSlider({ propKey: 'fresnel', label: 'Fresnel', min: 0, max: 200, step: 5, value: Math.round((lgCfg.fresnel ?? 0.62) * 100), displayFn: (v) => `${Math.round(v)}%`, parseFn: (v) => v / 100, commitLabel: 'Liquid Glass: Fresnel' }),
              makeLgSlider({ propKey: 'innerGlow', label: 'Brilho Interno (Cáustica)', min: 0, max: 100, step: 1, value: Math.round(lgCfg.innerGlow * 100), displayFn: (v) => `${Math.round(v)}%`, parseFn: (v) => v / 100, commitLabel: 'Liquid Glass: Luz Interna' }),
              makeLgSlider({ propKey: 'transparencyGradient', label: 'Degradê Transparência', min: 0, max: 100, step: 1, value: Math.round((lgCfg.transparencyGradient ?? 0.42) * 100), displayFn: (v) => `${Math.round(v)}%`, parseFn: (v) => v / 100, commitLabel: 'Liquid Glass: Degradê Transparência' }),
              makeLgColorRow('edgeColor', 'Cor da Borda', lgCfg.edgeColor, 'Liquid Glass: Cor da Borda'),
              makeLgSlider({ propKey: 'edgeThickness', label: 'Espessura da Borda', min: 0, max: 10, step: 0.2, value: Number(lgCfg.edgeThickness.toFixed(1)), displayFn: (v) => `${Number(v).toFixed(1)} px`, commitLabel: 'Liquid Glass: Espessura da Borda' }),
              makeLgSlider({ propKey: 'edgeOpacity', label: 'Reflexo na Borda', min: 0, max: 100, step: 1, value: Math.round(lgCfg.edgeOpacity * 100), displayFn: (v) => `${Math.round(v)}%`, parseFn: (v) => v / 100, commitLabel: 'Liquid Glass: Opacidade da Borda' }),
              makeLgSlider({ propKey: 'innerShadowOpacity', label: 'Sombra Interna', min: 0, max: 90, step: 1, value: Math.round((lgCfg.innerShadowOpacity ?? 0.16) * 100), displayFn: (v) => `${Math.round(v)}%`, parseFn: (v) => v / 100, commitLabel: 'Liquid Glass: Sombra Interna' }),
              makeLgSlider({ propKey: 'shadowOpacity', label: 'Sombra Projetada', min: 0, max: 85, step: 1, value: Math.round(lgCfg.shadowOpacity * 100), displayFn: (v) => `${Math.round(v)}%`, parseFn: (v) => v / 100, commitLabel: 'Liquid Glass: Sombra Elevada' }),
              makeLgSlider({ propKey: 'shadowBlur', label: 'Desfoque da Sombra', min: 0, max: 60, step: 1, value: Math.round(lgCfg.shadowBlur), displayFn: (v) => `${Math.round(v)} px`, commitLabel: 'Liquid Glass: Desfoque da Sombra' }),
              makeLgSlider({ propKey: 'shadowOffsetY', label: 'Elevação Y da Sombra', min: -20, max: 40, step: 1, value: Math.round(lgCfg.shadowOffsetY), displayFn: (v) => `${Math.round(v)} px`, commitLabel: 'Liquid Glass: Elevação da Sombra' }),
            ])
          );
        } else if (lgActiveTab === 'advanced') {
          const curTempC = Math.round(lgCfg.temperature ?? 20);
          const thermalNow = computeGlassThermalState(curTempC);
          const zonesCount = (lgCfg.heatZones || []).length;
          const advChildren = [
            el('div', { className: 'lg-obj-group-title' }, 'Avançado & Térmico (0–3000 °C)'),
            makeLgSlider({ propKey: 'edgeRefraction', label: 'Refração na Borda', min: 20, max: 400, step: 10, value: Math.round((lgCfg.edgeRefraction ?? 1.6) * 100), displayFn: (v) => `${Math.round(v)}%`, parseFn: (v) => v / 100, commitLabel: 'Liquid Glass: Refração na Borda' }),
            makeLgSlider({ propKey: 'lightRefraction', label: 'Refração de Luz do Fundo', min: 0, max: 250, step: 5, value: Math.round((lgCfg.lightRefraction ?? 1.45) * 100), displayFn: (v) => `${Math.round(v)}%`, parseFn: (v) => v / 100, commitLabel: 'Liquid Glass: Refração de Luz' }),
            el('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: '4px' } }, [
              el('span', { style: { fontSize: '11px', color: 'var(--text-secondary)' } }, 'Fase térmica'),
              el('span', { className: 'font-mono-num', style: { fontSize: '10px', fontWeight: '700', color: curTempC >= 525 ? thermalNow.coreHex : thermalNow.badgeColor } }, thermalNow.phaseLabel),
            ]),
            makeLgSlider({ propKey: 'temperature', label: 'Temperatura (°C)', min: GLASS_MIN_TEMP_C, max: GLASS_MAX_TEMP_C, step: 10, value: curTempC, displayFn: (v) => `${Math.round(v)} °C`, commitLabel: 'Liquid Glass: Temperatura (°C)' }),
            el(
              'div',
              { style: { display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: '4px', marginTop: '2px' } },
              GLASS_THERMAL_PRESETS.map((tp) =>
                el(
                  'button',
                  {
                    type: 'button',
                    className: 'lg-obj-preset-btn',
                    'data-active': String(Math.abs(curTempC - tp.tempC) <= 15),
                    'data-lg-heat-preset': tp.id,
                    title: `${tp.label}: ${tp.tempC} °C`,
                    style: { padding: '4px 5px', justifyContent: 'space-between' },
                    onClick: () => {
                      updateSelected((o) => {
                        if (!canObjectUseLiquidGlass(o)) return;
                        o.liquidGlass = normalizeLiquidGlassConfig({ ...(o.liquidGlass || lgCfg), enabled: true, temperature: tp.tempC, ...(tp.tempC <= 20 ? { heatZones: [] } : {}) });
                      }, `Vidro: ${tp.label} (${tp.tempC} °C)`);
                    },
                  },
                  [
                    el('span', { style: { width: '9px', height: '9px', borderRadius: '50%', background: tp.swatch, flexShrink: '0' } }),
                    el('span', { style: { fontSize: '10px' } }, tp.shortLabel),
                  ]
                )
              )
            ),
            el('label', { className: 'checkbox-row', style: { marginTop: '4px', fontSize: '11px' } }, [
              el('input', {
                type: 'checkbox',
                checked: Boolean(lgCfg.keepObjectFill),
                'data-lg-obj-prop': 'keepObjectFill',
                onChange: (e) => {
                  const checked = Boolean(e.target.checked);
                  updateSelected((o) => {
                    if (!canObjectUseLiquidGlass(o)) return;
                    o.liquidGlass = normalizeLiquidGlassConfig({ ...(o.liquidGlass || lgCfg), enabled: true, keepObjectFill: checked });
                  }, 'Liquid Glass: Manter preenchimento original');
                },
              }),
              'Manter preenchimento original por baixo',
            ]),
          ];
          if (zonesCount > 0) {
            advChildren.push(
              el('button', {
                type: 'button',
                className: 'lg-obj-preset-btn',
                style: { justifyContent: 'center', marginTop: '2px' },
                onClick: () => {
                  updateSelected((o) => {
                    if (!canObjectUseLiquidGlass(o)) return;
                    o.liquidGlass = normalizeLiquidGlassConfig({ ...(o.liquidGlass || lgCfg), enabled: true, heatZones: [] });
                  }, 'Limpar zonas aquecidas');
                },
              }, `Limpar ${zonesCount} zona${zonesCount > 1 ? 's' : ''} do maçarico`)
            );
          }
          lgCard.appendChild(el('div', { className: 'lg-obj-group' }, advChildren));
        }

        // Ações rápidas do material: Copiar | Colar | Restaurar | Duplicar | Remover
        if (lgCfg.enabled) {
          lgCard.appendChild(
            el('div', { className: 'lg-action-strip' }, [
              el('button', {
                type: 'button',
                className: 'studio-btn',
                title: 'Copiar propriedades do material',
                onClick: () => {
                  lgClipboard = cloneDeep(lgCfg);
                  callbacks.onNotify?.('Material Liquid Glass copiado.', 'info');
                  render();
                },
              }, 'Copiar'),
              el('button', {
                type: 'button',
                className: 'studio-btn',
                disabled: !lgClipboard,
                title: 'Colar propriedades copiadas',
                onClick: () => {
                  if (!lgClipboard) return;
                  updateSelected((o) => {
                    if (!canObjectUseLiquidGlass(o)) return;
                    o.liquidGlass = normalizeLiquidGlassConfig({ ...lgClipboard, enabled: true });
                  }, 'Liquid Glass: Colar material');
                },
              }, 'Colar'),
              el('button', {
                type: 'button',
                className: 'studio-btn',
                title: 'Restaurar parâmetros do preset atual',
                onClick: () => {
                  updateSelected((o) => {
                    if (!canObjectUseLiquidGlass(o)) return;
                    o.liquidGlass = createLiquidGlassFromPreset(lgCfg.presetId || 'crystal');
                  }, 'Liquid Glass: Restaurar parâmetros');
                },
              }, 'Restaurar'),
              el('button', {
                type: 'button',
                className: 'studio-btn',
                title: 'Exportar este preset Liquid Glass com todos os parâmetros em JSON',
                'data-lg-preset-action': 'export-quick',
                onClick: () => {
                  const allLgPresets = [...LIQUID_GLASS_PRESETS, ...loadCustomLiquidGlassPresets()];
                  const matched = allLgPresets.find((p) => p.id === lgCfg.presetId);
                  const presetName = matched?.name || (primary?.name ? `Glass ${primary.name}` : 'Liquid Glass Preset');
                  const slug = presetName
                    .toLowerCase()
                    .normalize('NFD')
                    .replace(/[\u0300-\u036f]/g, '')
                    .replace(/[^a-z0-9]+/g, '-')
                    .replace(/^-+|-+$/g, '') || 'liquid-glass-preset';
                  const json = exportLiquidGlassConfigPresetJson(presetName, lgCfg);
                  triggerDownload(json, `${slug}.json`, 'application/json;charset=utf-8');
                  callbacks.onNotify?.(`Preset "${presetName}" exportado com todos os parâmetros (.json)!`, 'success');
                },
              }, 'JSON'),
              el('button', {
                type: 'button',
                className: 'studio-btn',
                title: 'Duplicar objeto com este material',
                onClick: () => {
                  let working = state.doc;
                  const dupIds = [];
                  state.selectedIds.forEach((oid) => {
                    if (!working.objects[oid]) return;
                    const res = duplicateObjectTree(working, oid, 18);
                    working = res.nextDoc;
                    if (res.rootId) dupIds.push(res.rootId);
                  });
                  if (dupIds.length > 0) {
                    callbacks.onCommitDoc(working, 'Duplicar material Liquid Glass');
                    callbacks.onSelectIds(dupIds);
                  }
                },
              }, 'Duplicar'),
              el('button', {
                type: 'button',
                className: 'studio-btn outline danger',
                style: { gridColumn: 'span 2' },
                title: 'Remover efeito Liquid Glass preservando a geometria original',
                onClick: () => {
                  updateSelected((o) => {
                    delete o.liquidGlass;
                  }, 'Remover efeito Liquid Glass');
                },
              }, 'Remover Efeito'),
            ])
          );
        }

        fxContentBox.appendChild(lgCard);
      }

      if (showWdTab) {
        fxContentBox.appendChild(renderWaterDropSection(primary));
      }

      sec.appendChild(el('div', { className: 'panel-title' }, 'Preenchimento'));

      const fillSel = el(
        'select',
        {
          className: 'studio-input',
          onChange: (e) => {
            const nextType = e.target.value;
            updateSelected((o) => {
              const prevType = o.fill.type;
              if (nextType === 'deformable' && prevType !== 'deformable') {
                const seedStops = Array.isArray(o.fill.gradientStops) && o.fill.gradientStops.length >= 2
                  ? o.fill.gradientStops.map((s) => ({ offset: s.offset, color: s.color, opacity: s.opacity ?? 1 }))
                  : (o.fill.type === 'solid' && o.fill.color
                    ? [
                        { offset: 0, color: o.fill.color, opacity: 1 },
                        { offset: 0.5, color: '#3B82F6', opacity: 1 },
                        { offset: 1, color: '#22C55E', opacity: 1 },
                      ]
                    : DEFAULT_ADGS_STOPS.map((s) => ({ ...s })));
                const ref = captureAdgsReference(o);
                o.fill.adgsPrevType = prevType === 'none' ? 'linear' : prevType;
                o.fill.adgs = normalizeAdgsConfig({
                  ...(o.fill.adgs || {}),
                  enabled: true,
                  baseMode: prevType === 'radial' ? 'radial' : 'linear',
                  angle: Number.isFinite(o.fill.gradientAngle) ? o.fill.gradientAngle : 90,
                  stops: seedStops,
                  ...ref,
                });
              }
              o.fill.type = nextType;
            }, 'Tipo de preenchimento');
          },
        },
        [
          el('option', { value: 'none' }, 'Sem preenchimento'),
          el('option', { value: 'solid' }, 'Cor sólida'),
          el('option', { value: 'linear' }, 'Gradiente linear'),
          el('option', { value: 'radial' }, 'Gradiente radial'),
          el('option', { value: 'deformable' }, 'Gradiente deformável'),
          el('option', { value: 'pattern' }, 'Padrão'),
        ]
      );
      fillSel.value = primary.fill.type;
      sec.appendChild(fillSel);

      if (primary.fill.type === 'solid') {
        sec.appendChild(
          el('div', { style: { display: 'flex', alignItems: 'center', gap: '6px' } }, [
            el('input', {
              type: 'color',
              value: primary.fill.color,
              style: { width: '32px', height: '32px', border: 'none', background: 'transparent', cursor: 'pointer' },
              onChange: (e) => {
                updateSelected((o) => { o.fill.color = e.target.value; }, 'Cor de preenchimento');
                colorPickerCtrl.pushHistoryColor(e.target.value);
              },
            }),
            commitEnter(
              el('input', {
                type: 'text',
                className: 'studio-input font-mono-num',
                style: { flex: '1', minWidth: '0' },
                value: formatHex({ ...{ r: 0, g: 0, b: 0, a: 1 }, ...(primary.fill.color ? {} : {}) }, { includeHash: true }) && primary.fill.color,
                onChange: (e) => updateSelected((o) => { o.fill.color = e.target.value; }, 'Cor de preenchimento'),
              })
            ),
            el(
              'button',
              {
                className: 'icon-btn',
                title: 'Abrir no Seletor Avançado',
                onClick: () => {
                  callbacks.onChangeColorTarget?.({ kind: 'fill', stopIndex: 0 });
                  cat = 'cor';
                  render();
                },
              },
              icon('palette', 15)
            ),
            el(
              'button',
              {
                className: 'icon-btn',
                title: 'Conta-Gotas (I)',
                onClick: () => {
                  callbacks.onChangeColorTarget?.({ kind: 'fill', stopIndex: 0 });
                  callbacks.onActivateEyedropper?.();
                },
              },
              icon('eyedropper', 15)
            ),
          ])
        );
      }

      if (primary.fill.type === 'linear' || primary.fill.type === 'radial') {
        const stops = primary.fill.gradientStops || [];
        const activeStopIdx = Math.max(0, Math.min(stops.length - 1, state.colorTarget?.kind === 'gradientStop' ? (state.colorTarget.stopIndex || 0) : 0));
        const activeStop = stops[activeStopIdx] || stops[0];

        const gradBox = el('div', { className: 'studio-card', style: { padding: '8px', display: 'flex', flexDirection: 'column', gap: '8px' } });
        gradBox.appendChild(
          el('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px' } }, [
            el('span', { style: { fontWeight: '600' } }, `Paradas (${stops.length})`),
            el('div', { style: { display: 'flex', gap: '4px' } }, [
              el(
                'button',
                {
                  className: 'studio-btn outline',
                  style: { padding: '2px 7px', fontSize: '11px' },
                  title: 'Adicionar parada intermediária',
                  onClick: () => {
                    const nextIdx = stops.length;
                    updateSelected((o) => {
                      const cur = o.fill.gradientStops || [];
                      const last = cur[cur.length - 1] || { color: '#38BDF8', offset: 1, opacity: 1 };
                      const prev = cur[Math.max(0, cur.length - 2)] || { color: '#8B5CF6', offset: 0, opacity: 1 };
                      const midOff = cur.length >= 2 ? Number(((prev.offset + last.offset) / 2).toFixed(2)) : 0.5;
                      o.fill.gradientStops.splice(Math.max(1, cur.length - 1), 0, {
                        id: createId('gs'),
                        offset: midOff,
                        color: last.color,
                        opacity: last.opacity ?? 1,
                      });
                    }, 'Adicionar parada gradiente');
                    callbacks.onChangeColorTarget?.({ kind: 'gradientStop', stopIndex: Math.max(1, nextIdx - 1) });
                  },
                },
                '+ Parada'
              ),
              stops.length > 2
                ? el(
                    'button',
                    {
                      className: 'studio-btn outline',
                      style: { padding: '2px 7px', fontSize: '11px', color: 'var(--danger)' },
                      title: 'Remover parada selecionada',
                      onClick: () => {
                        updateSelected((o) => {
                          if ((o.fill.gradientStops?.length || 0) > 2) {
                            o.fill.gradientStops.splice(activeStopIdx, 1);
                          }
                        }, 'Remover parada gradiente');
                        callbacks.onChangeColorTarget?.({ kind: 'gradientStop', stopIndex: Math.max(0, activeStopIdx - 1) });
                      },
                    },
                    '−'
                  )
                : null,
            ]),
          ])
        );

        gradBox.appendChild(
          el(
            'div',
            { style: { display: 'flex', flexWrap: 'wrap', gap: '4px' } },
            stops.map((st, idx) =>
              el(
                'button',
                {
                  className: 'node-ctx-btn font-mono-num',
                  'data-active': String(idx === activeStopIdx),
                  style: { padding: '3px 6px', fontSize: '10.5px', gap: '4px' },
                  onClick: () => callbacks.onChangeColorTarget?.({ kind: 'gradientStop', stopIndex: idx }),
                },
                [
                  el('span', {
                    className: 'color-sample-dot',
                    style: { background: st.color, opacity: st.opacity ?? 1 },
                  }),
                  `${Math.round((st.offset ?? 0) * 100)}%`,
                ]
              )
            )
          )
        );

        if (activeStop) {
          const offPct = Math.round((activeStop.offset ?? 0) * 100);
          gradBox.appendChild(
            el('div', { style: { display: 'flex', alignItems: 'center', gap: '6px' } }, [
              el('input', {
                type: 'color',
                value: activeStop.color,
                style: { width: '28px', height: '28px', border: 'none', background: 'transparent', cursor: 'pointer' },
                onChange: (e) => {
                  updateSelected((o) => {
                    if (o.fill.gradientStops[activeStopIdx]) o.fill.gradientStops[activeStopIdx].color = e.target.value;
                  }, 'Cor parada gradiente');
                  colorPickerCtrl.pushHistoryColor(e.target.value);
                },
              }),
              el('input', {
                type: 'range',
                min: '0',
                max: '100',
                value: String(offPct),
                style: { flex: '1', accentColor: 'var(--accent-primary)' },
                onChange: (e) =>
                  updateSelected((o) => {
                    if (o.fill.gradientStops[activeStopIdx]) o.fill.gradientStops[activeStopIdx].offset = Number(e.target.value) / 100;
                  }, 'Posição parada gradiente'),
              }),
              el(
                'button',
                {
                  className: 'icon-btn',
                  title: 'Editar parada no Seletor Avançado',
                  onClick: () => {
                    callbacks.onChangeColorTarget?.({ kind: 'gradientStop', stopIndex: activeStopIdx });
                    cat = 'cor';
                    render();
                  },
                },
                icon('palette', 14)
              ),
              el(
                'button',
                {
                  className: 'icon-btn',
                  title: 'Capturar cor para esta parada',
                  onClick: () => {
                    callbacks.onChangeColorTarget?.({ kind: 'gradientStop', stopIndex: activeStopIdx });
                    callbacks.onActivateEyedropper?.();
                  },
                },
                icon('eyedropper', 14)
              ),
            ])
          );
        }

        if (primary.fill.type === 'linear') {
          const angLbl = el('span', {}, `Ângulo (${primary.fill.gradientAngle}°)`);
          gradBox.appendChild(
            el('label', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' } }, [
              angLbl,
              el('input', {
                type: 'range',
                min: '0',
                max: '360',
                value: primary.fill.gradientAngle,
                style: { width: '112px', accentColor: 'var(--accent-primary)' },
                onInput: (e) => {
                  angLbl.textContent = `Ângulo (${e.target.value}°)`;
                },
                onChange: (e) => updateSelected((o) => {
                  o.fill.gradientAngle = Number(e.target.value);
                  delete o.fill.gradientCoords;
                }, 'Ângulo gradiente'),
              }),
            ])
          );
        }
        sec.appendChild(gradBox);
      }

      if (primary.fill.type === 'deformable') {
        const adgsCfg = normalizeAdgsConfig(primary.fill.adgs, primary.fill.gradientStops);
        const adgsBox = el('div', { className: 'studio-card', style: { padding: '8px', display: 'flex', flexDirection: 'column', gap: '8px' } });

        const updateAdgs = (mutator, label = 'Gradiente deformável') => {
          updateSelected((o) => {
            if (!o.fill.adgs) {
              o.fill.adgs = normalizeAdgsConfig({ ...captureAdgsReference(o) }, o.fill.gradientStops);
            }
            mutator(o.fill.adgs, o);
          }, label);
        };

        // Preview bar in current stop order
        const gradCss = `linear-gradient(90deg, ${adgsCfg.stops
          .map((s) => {
            const hex = s.color || '#8752FC';
            const op = Number.isFinite(s.opacity) ? s.opacity : 1;
            const r = parseInt(hex.slice(1, 3), 16) || 0;
            const g = parseInt(hex.slice(3, 5), 16) || 0;
            const b = parseInt(hex.slice(5, 7), 16) || 0;
            return `rgba(${r},${g},${b},${op}) ${Math.round((s.offset || 0) * 100)}%`;
          })
          .join(', ')})`;

        adgsBox.appendChild(
          el('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px' } }, [
            el('span', { style: { fontWeight: '600', fontSize: '11.5px', color: 'var(--accent-primary)' } }, 'ADGS · Campo OKLab'),
            el('label', { style: { display: 'flex', alignItems: 'center', gap: '4px', fontSize: '11px', cursor: 'pointer' } }, [
              el('input', {
                type: 'checkbox',
                checked: adgsCfg.enabled,
                onChange: (e) => updateAdgs((cfg) => { cfg.enabled = e.target.checked; }, 'Ativar/Desativar ADGS'),
              }),
              'Ativo',
            ]),
          ])
        );

        // Base mode & group mode
        adgsBox.appendChild(
          el('div', { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px' } }, [
            (() => {
              const s = el('select', {
                className: 'studio-input',
                style: { fontSize: '11px', padding: '4px 6px' },
                onChange: (e) => updateAdgs((cfg) => { cfg.baseMode = e.target.value; }, 'Modo base ADGS'),
              }, [
                el('option', { value: 'linear' }, 'Base Linear'),
                el('option', { value: 'radial' }, 'Base Radial'),
              ]);
              s.value = adgsCfg.baseMode;
              return s;
            })(),
            (() => {
              const s = el('select', {
                className: 'studio-input',
                style: { fontSize: '11px', padding: '4px 6px' },
                onChange: (e) => updateAdgs((cfg) => { cfg.groupMode = e.target.value; }, 'Modo de grupo ADGS'),
              }, [
                el('option', { value: 'individual' }, 'Individual'),
                el('option', { value: 'joint' }, 'Conjunto'),
              ]);
              s.value = adgsCfg.groupMode;
              return s;
            })(),
          ])
        );

        const mkAdgsSlider = (label, value, min, max, step, fmt, key) => {
          const valLbl = el('span', { className: 'font-mono-num', style: { fontSize: '10.5px', opacity: '0.85' } }, fmt(value));
          return el('label', { style: { display: 'flex', flexDirection: 'column', gap: '2px' } }, [
            el('div', { style: { display: 'flex', justifyContent: 'space-between', fontSize: '11px' } }, [
              el('span', {}, label),
              valLbl,
            ]),
            el('input', {
              type: 'range',
              min: String(min),
              max: String(max),
              step: String(step),
              value: String(value),
              style: { width: '100%', accentColor: 'var(--accent-primary)' },
              onInput: (e) => {
                valLbl.textContent = fmt(Number(e.target.value));
              },
              onChange: (e) => updateAdgs((cfg) => { cfg[key] = Number(e.target.value); }, `${label} ADGS`),
            }),
          ]);
        };

        if (adgsCfg.baseMode === 'linear') {
          adgsBox.appendChild(mkAdgsSlider('Ângulo', adgsCfg.angle, -180, 180, 1, (v) => `${Math.round(v)}°`, 'angle'));
        }
        adgsBox.appendChild(mkAdgsSlider('Influência', adgsCfg.influence, 0.05, 1, 0.01, (v) => `${Math.round(v * 100)}%`, 'influence'));
        adgsBox.appendChild(mkAdgsSlider('Elasticidade', adgsCfg.elasticity, 0, 1, 0.01, (v) => `${Math.round(v * 100)}%`, 'elasticity'));
        adgsBox.appendChild(mkAdgsSlider('Suavidade', adgsCfg.smoothness, 0, 1, 0.01, (v) => `${Math.round(v * 100)}%`, 'smoothness'));
        adgsBox.appendChild(mkAdgsSlider('Rigidez', adgsCfg.stiffness, 0, 1, 0.01, (v) => `${Math.round(v * 100)}%`, 'stiffness'));
        adgsBox.appendChild(mkAdgsSlider('Precisão', adgsCfg.precision, 0.1, 1, 0.01, (v) => `${Math.round(v * 100)}%`, 'precision'));
        adgsBox.appendChild(mkAdgsSlider('Propagação', adgsCfg.propagation, 0, 1.5, 0.01, (v) => `${Math.round(v * 100)}%`, 'propagation'));
        adgsBox.appendChild(mkAdgsSlider('Tensão', adgsCfg.tension, 0, 1, 0.01, (v) => `${Math.round(v * 100)}%`, 'tension'));

        // Toggles row
        adgsBox.appendChild(
          el('div', { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '4px', fontSize: '11px' } }, [
            el('label', { style: { display: 'flex', alignItems: 'center', gap: '5px', cursor: 'pointer' } }, [
              el('input', {
                type: 'checkbox',
                checked: adgsCfg.preserveColors,
                onChange: (e) => updateAdgs((cfg) => { cfg.preserveColors = e.target.checked; }, 'Preservar cores ADGS'),
              }),
              'Preservar cores',
            ]),
            el('label', { style: { display: 'flex', alignItems: 'center', gap: '5px', cursor: 'pointer' } }, [
              el('input', {
                type: 'checkbox',
                checked: adgsCfg.showMesh,
                onChange: (e) => updateAdgs((cfg) => { cfg.showMesh = e.target.checked; }, 'Visualizar malha ADGS'),
              }),
              'Visualizar malha',
            ]),
            el('label', { style: { display: 'flex', alignItems: 'center', gap: '5px', cursor: 'pointer', gridColumn: 'span 2' } }, [
              el('input', {
                type: 'checkbox',
                checked: adgsCfg.blockAverage,
                title: 'Preenche cada bloco (triângulo) da malha com a média das cores misturadas nele',
                onChange: (e) => updateAdgs((cfg) => { cfg.blockAverage = e.target.checked; }, 'Cor média por bloco ADGS'),
              }),
              'Cor média por bloco',
            ]),
            el('label', { style: { display: 'flex', alignItems: 'center', gap: '5px', cursor: 'pointer', gridColumn: 'span 2' } }, [
              el('input', {
                type: 'checkbox',
                checked: adgsCfg.blockLiquidGlass,
                title: 'Aplica efeito óptico de vidro líquido (bisel, brilho especular, Fresnel e refração) em cada bloco da malha',
                onChange: (e) => updateAdgs((cfg) => { cfg.blockLiquidGlass = e.target.checked; }, 'Liquid Glass por bloco ADGS'),
              }),
              'Liquid Glass em cada bloco',
            ]),
            ...(adgsCfg.blockLiquidGlass
              ? [
                  el(
                    'div',
                    {
                      style: {
                        gridColumn: 'span 2',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '6px',
                        padding: '7px 8px',
                        margin: '2px 0',
                        borderRadius: '8px',
                        background: 'var(--bg-elevated)',
                        border: '1px solid var(--border-subtle)',
                      },
                    },
                    [
                      mkAdgsSlider('Intensidade do vidro', adgsCfg.blockGlassIntensity, 0, 1, 0.01, (v) => `${Math.round(v * 100)}%`, 'blockGlassIntensity'),
                      mkAdgsSlider('Bisel / Espessura', adgsCfg.blockGlassBevel, 0.05, 0.6, 0.01, (v) => `${Math.round(v * 100)}%`, 'blockGlassBevel'),
                      mkAdgsSlider('Brilho especular', adgsCfg.blockGlassSpecular, 0, 1.5, 0.01, (v) => `${Math.round(v * 100)}%`, 'blockGlassSpecular'),
                      mkAdgsSlider('Refração', adgsCfg.blockGlassRefraction, 0, 1, 0.01, (v) => `${Math.round(v * 100)}%`, 'blockGlassRefraction'),
                      mkAdgsSlider('Ângulo da luz', adgsCfg.blockGlassLightAngle, -180, 180, 1, (v) => `${Math.round(v)}°`, 'blockGlassLightAngle'),
                    ]
                  ),
                ]
              : []),
            el('label', { style: { display: 'flex', alignItems: 'center', gap: '5px', cursor: 'pointer', gridColumn: 'span 2' } }, [
              el('input', {
                type: 'checkbox',
                checked: adgsCfg.locked,
                onChange: (e) => updateAdgs((cfg) => { cfg.locked = e.target.checked; }, 'Bloquear campo cromático'),
              }),
              'Bloquear campo cromático',
            ]),
          ])
        );

        // Export resolution control (4K default applied automatically only on export)
        adgsBox.appendChild(
          el('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px' } }, [
            el('span', { style: { fontSize: '11px' } }, 'Exportação'),
            (() => {
              const s = el('select', {
                className: 'studio-input',
                style: { fontSize: '11px', padding: '3px 6px', width: '132px' },
                title: 'Resolução aplicada apenas na exportação (malha densa + imagem comprimida ou blocos vetoriais infinitos)',
                onChange: (e) => updateAdgs((cfg) => { cfg.exportResolution = e.target.value; }, 'Resolução de exportação ADGS'),
              }, [
                el('option', { value: '1k' }, '1K (1024px)'),
                el('option', { value: '2k' }, '2K (2048px)'),
                el('option', { value: '4k' }, '4K (3840px)'),
                el('option', { value: '8k' }, '8K (7680px)'),
              ]);
              s.value = adgsCfg.exportResolution || '4k';
              return s;
            })(),
          ])
        );

        // Full Stop Editor (never resets vertex deformations!)
        adgsBox.appendChild(el('div', { style: { height: '1px', background: 'rgba(255,255,255,0.08)', margin: '2px 0' } }));
        adgsBox.appendChild(
          el('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '4px' } }, [
            el('span', { style: { fontWeight: '600', fontSize: '11px' } }, `Paradas (${adgsCfg.stops.length})`),
            el('div', { style: { display: 'flex', gap: '3px' } }, [
              el('button', {
                type: 'button',
                className: 'studio-btn outline',
                style: { padding: '2px 6px', fontSize: '10.5px' },
                title: 'Adicionar parada',
                onClick: () => updateAdgs((cfg) => {
                  const arr = normalizeAdgsStops(cfg.stops);
                  const last = arr[arr.length - 1];
                  const prev = arr[Math.max(0, arr.length - 2)];
                  const midOff = Number(((prev.offset + last.offset) * 0.5).toFixed(2));
                  arr.push({ offset: midOff, color: '#38BDF8', opacity: 1 });
                  cfg.stops = normalizeAdgsStops(arr);
                }, 'Adicionar parada ADGS'),
              }, '+ Cor'),
              el('button', {
                type: 'button',
                className: 'studio-btn outline',
                style: { padding: '2px 6px', fontSize: '10.5px' },
                title: 'Inverter ordem das cores',
                onClick: () => updateAdgs((cfg) => {
                  cfg.stops = normalizeAdgsStops(cfg.stops.map((s) => ({ ...s, offset: Number((1 - s.offset).toFixed(3)) })));
                }, 'Inverter paradas ADGS'),
              }, '⇄'),
              el('button', {
                type: 'button',
                className: 'studio-btn outline',
                style: { padding: '2px 6px', fontSize: '10.5px' },
                title: 'Copiar paleta de cores',
                onClick: () => {
                  try { window.__adgsCopiedStops = adgsCfg.stops.map((s) => ({ ...s })); } catch {}
                },
              }, 'Copiar'),
              el('button', {
                type: 'button',
                className: 'studio-btn outline',
                style: { padding: '2px 6px', fontSize: '10.5px' },
                title: 'Colar paleta de cores',
                onClick: () => {
                  const copied = typeof window !== 'undefined' ? window.__adgsCopiedStops : null;
                  if (Array.isArray(copied) && copied.length >= 2) {
                    updateAdgs((cfg) => {
                      cfg.stops = normalizeAdgsStops(copied.map((s) => ({ ...s })));
                    }, 'Colar paradas ADGS');
                  }
                },
              }, 'Colar'),
            ]),
          ])
        );

        adgsBox.appendChild(
          el('div', {
            style: {
              height: '12px',
              borderRadius: '4px',
              border: '1px solid rgba(255,255,255,0.16)',
              background: gradCss,
            },
          })
        );

        adgsCfg.stops.forEach((st, sIdx) => {
          adgsBox.appendChild(
            el('div', { style: { display: 'flex', alignItems: 'center', gap: '4px' } }, [
              el('input', {
                type: 'color',
                value: st.color || '#8752FC',
                style: { width: '24px', height: '24px', border: 'none', background: 'transparent', cursor: 'pointer', flexShrink: '0' },
                onChange: (e) => updateAdgs((cfg) => {
                  if (cfg.stops[sIdx]) cfg.stops[sIdx].color = e.target.value;
                }, 'Cor parada ADGS'),
              }),
              el('input', {
                type: 'range',
                min: '0',
                max: '100',
                title: `Posição ${Math.round(st.offset * 100)}%`,
                value: String(Math.round(st.offset * 100)),
                style: { flex: '1', minWidth: '40px', accentColor: 'var(--accent-primary)' },
                onChange: (e) => updateAdgs((cfg) => {
                  if (cfg.stops[sIdx]) {
                    cfg.stops[sIdx].offset = Number(e.target.value) / 100;
                    cfg.stops = normalizeAdgsStops(cfg.stops);
                  }
                }, 'Posição parada ADGS'),
              }),
              el('input', {
                type: 'number',
                min: '0',
                max: '100',
                title: 'Opacidade (%)',
                value: String(Math.round((st.opacity ?? 1) * 100)),
                className: 'studio-input font-mono-num',
                style: { width: '40px', padding: '2px 3px', fontSize: '10.5px' },
                onChange: (e) => updateAdgs((cfg) => {
                  if (cfg.stops[sIdx]) cfg.stops[sIdx].opacity = clamp(Number(e.target.value) / 100, 0, 1);
                }, 'Opacidade parada ADGS'),
              }),
              el('button', {
                type: 'button',
                className: 'icon-btn',
                disabled: sIdx === 0,
                title: 'Mover parada para esquerda',
                style: { width: '20px', height: '20px', padding: '0' },
                onClick: () => updateAdgs((cfg) => {
                  if (sIdx > 0) {
                    const tmp = cfg.stops[sIdx - 1].color;
                    const tmpOp = cfg.stops[sIdx - 1].opacity;
                    cfg.stops[sIdx - 1].color = cfg.stops[sIdx].color;
                    cfg.stops[sIdx - 1].opacity = cfg.stops[sIdx].opacity;
                    cfg.stops[sIdx].color = tmp;
                    cfg.stops[sIdx].opacity = tmpOp;
                  }
                }, 'Reordenar parada ADGS'),
              }, '←'),
              el('button', {
                type: 'button',
                className: 'icon-btn',
                disabled: adgsCfg.stops.length <= 2,
                title: 'Remover parada',
                style: { width: '20px', height: '20px', padding: '0' },
                onClick: () => updateAdgs((cfg) => {
                  if (cfg.stops.length > 2) cfg.stops.splice(sIdx, 1);
                }, 'Remover parada ADGS'),
              }, '×'),
            ])
          );
        });

        // Action buttons
        adgsBox.appendChild(
          el('div', { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '4px' } }, [
            el('button', {
              type: 'button',
              className: 'studio-btn outline',
              style: { fontSize: '10.5px', padding: '4px 6px' },
              title: 'Define a geometria atual como nova referência (D = 0)',
              onClick: () => updateAdgs((cfg, o) => {
                const ref = captureAdgsReference(o);
                cfg.refAnchors = ref.refAnchors;
                cfg.refBBox = ref.refBBox;
                cfg.refVersion = ref.refVersion;
              }, 'Reinicializar deformação ADGS'),
            }, 'Reinicializar deformação'),
            el('button', {
              type: 'button',
              className: 'studio-btn outline',
              style: { fontSize: '10.5px', padding: '4px 6px' },
              title: 'Volta para gradiente tradicional preservando as cores',
              onClick: () => updateSelected((o) => {
                const stops = normalizeAdgsStops(o.fill.adgs?.stops);
                o.fill.gradientStops = stops.map((s) => ({
                  id: createId('gs'),
                  offset: s.offset,
                  color: s.color,
                  opacity: s.opacity,
                }));
                o.fill.gradientAngle = Number.isFinite(o.fill.adgs?.angle) ? o.fill.adgs.angle : 90;
                o.fill.type = o.fill.adgsPrevType === 'radial' ? 'radial' : 'linear';
              }, 'Restaurar gradiente original'),
            }, 'Restaurar original'),
            el('button', {
              type: 'button',
              className: 'studio-btn outline',
              style: { fontSize: '10.5px', padding: '4px 6px' },
              onClick: () => callbacks.onUndo?.(),
            }, 'Desfazer'),
            el('button', {
              type: 'button',
              className: 'studio-btn outline',
              style: { fontSize: '10.5px', padding: '4px 6px' },
              onClick: () => callbacks.onRedo?.(),
            }, 'Refazer'),
          ])
        );

        // Compact mesh diagnostics when wireframe overlay is enabled
        if (adgsCfg.showMesh) {
          try {
            const info = renderAdgsFillData(primary, adgsCfg);
            const d = info?.diagnostics;
            if (d) {
              adgsBox.appendChild(
                el('div', {
                  className: 'font-mono-num',
                  style: {
                    fontSize: '10px',
                    padding: '4px 6px',
                    borderRadius: '4px',
                    background: 'rgba(135,82,252,0.12)',
                    border: '1px solid rgba(135,82,252,0.28)',
                    lineHeight: '1.4',
                  },
                }, `Malha: ${d.vertexCount}v / ${d.triangleCount}t · ${d.bufferWidth}×${d.bufferHeight} (exp ${d.exportResolutionPreset.toUpperCase()}) · detJ min ${d.minJacobianDet}${d.regularized ? ' (reg.)' : ''} · ${d.totalMs}ms`)
              );
            }
          } catch {
            // Skip stats quietly if object has degenerate contour
          }
        }

        sec.appendChild(adgsBox);
      }

      if (primary.fill.type === 'pattern') {
        const patBox = el('div', { className: 'studio-card', style: { padding: '8px', display: 'flex', flexDirection: 'column', gap: '8px' } });
        const docPatterns = Object.values(doc.patterns || {});
        const activePat = primary.fill.patternId ? (doc.patterns?.[primary.fill.patternId] || primary.fill.patternSnapshot) : null;

        patBox.appendChild(
          el('div', { style: { display: 'flex', gap: '4px', flexWrap: 'wrap' } }, [
            el(
              'button',
              {
                className: 'studio-btn studio-btn-primary',
                style: { flex: '1', fontSize: '11px', height: '30px' },
                onClick: () => callbacks.onOpenPatternLibrary?.('library'),
              },
              [icon('pattern', 13), 'Biblioteca / Gerador']
            ),
            el(
              'button',
              {
                className: 'studio-btn',
                style: { fontSize: '11px', height: '30px' },
                title: 'Criar novo Pattern editável a partir da seleção',
                onClick: () => callbacks.onCreatePatternFromSelection?.({ applyToSelection: true }),
              },
              [icon('plus', 13), 'Criar']
            ),
          ])
        );

        if (docPatterns.length > 0) {
          const docPatSel = el(
            'select',
            {
              className: 'studio-input',
              onChange: (e) => {
                const pid = e.target.value;
                updateSelected((o) => {
                  o.fill.type = 'pattern';
                  o.fill.patternId = pid || null;
                  if (pid && doc.patterns?.[pid]) {
                    o.fill.patternSnapshot = cloneDeep(doc.patterns[pid]);
                    if (!o.fill.patternInstance) o.fill.patternInstance = createDefaultPatternInstance();
                  }
                }, pid ? 'Selecionar Pattern' : 'Usar padrão simples');
              },
            },
            [
              el('option', { value: '' }, 'Padrão simples (básico)'),
              ...docPatterns.map((p) => el('option', { value: p.id }, `${p.name} (${p.repeat?.mode || p.type})`)),
            ]
          );
          docPatSel.value = primary.fill.patternId || '';
          patBox.appendChild(el('label', { className: 'field-label' }, ['Pattern do Documento', docPatSel]));
        }

        if (activePat) {
          const thumbEl = el('div', { className: 'prop-pattern-thumb' });
          thumbEl.innerHTML = renderPatternThumbnailSvg(activePat, 52);
          patBox.appendChild(
            el('div', { className: 'prop-pattern-card' }, [
              thumbEl,
              el('div', { style: { flex: '1', minWidth: '0', display: 'flex', flexDirection: 'column', gap: '4px' } }, [
                el('div', { style: { fontWeight: '600', fontSize: '12px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } }, activePat.name),
                el('div', { style: { fontSize: '10px', color: 'var(--text-muted)' } }, `${activePat.repeat?.mode || activePat.type} · ${activePat.elements?.length || 0} el.`),
                el('div', { style: { display: 'flex', gap: '4px', flexWrap: 'wrap' } }, [
                  el('button', {
                    className: 'studio-btn',
                    style: { height: '24px', padding: '0 8px', fontSize: '11px' },
                    onClick: () => callbacks.onOpenPatternEditor?.(activePat.id),
                  }, [icon('pen', 12), 'Editar Pattern']),
                  el('button', {
                    className: 'studio-btn',
                    style: { height: '24px', padding: '0 8px', fontSize: '11px' },
                    title: 'Desvincular este objeto criando uma cópia independente do Pattern',
                    onClick: () => callbacks.onUnlinkPatternInstance?.(primary.id),
                  }, [icon('unlink', 12), 'Desvincular']),
                ]),
              ]),
            ])
          );

          const inst = primary.fill.patternInstance || createDefaultPatternInstance();
          const instNum = (lbl, val, step, min, max, setter) =>
            el('label', { className: 'field-label' }, [
              lbl,
              commitEnter(
                el('input', {
                  type: 'number',
                  className: 'studio-input font-mono-num',
                  step: String(step),
                  min: String(min),
                  max: String(max),
                  value: String(Math.round((Number(val) ?? 0) * 100) / 100),
                  onChange: (e) => {
                    const num = Number(e.target.value);
                    if (!Number.isFinite(num)) return;
                    updateSelected((o) => {
                      if (!o.fill.patternInstance) o.fill.patternInstance = createDefaultPatternInstance();
                      setter(o.fill.patternInstance, num);
                    }, `Pattern: ${lbl}`);
                  },
                })
              ),
            ]);

          patBox.appendChild(
            el('div', { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px' } }, [
              instNum('Escala X', inst.scaleX ?? 1, 0.05, 0.1, 10, (pi, v) => { pi.scaleX = Math.max(0.05, v); }),
              instNum('Escala Y', inst.scaleY ?? 1, 0.05, 0.1, 10, (pi, v) => { pi.scaleY = Math.max(0.05, v); }),
              instNum('Rotação (°)', inst.rotation ?? 0, 5, -360, 360, (pi, v) => { pi.rotation = v; }),
              instNum('Opacidade %', Math.round((inst.opacity ?? 1) * 100), 5, 5, 100, (pi, v) => { pi.opacity = Math.max(0.05, Math.min(1, v / 100)); }),
              instNum('Desloc. X', inst.offsetX ?? 0, 2, -1000, 1000, (pi, v) => { pi.offsetX = v; }),
              instNum('Desloc. Y', inst.offsetY ?? 0, 2, -1000, 1000, (pi, v) => { pi.offsetY = v; }),
              instNum('Inclinação X (°)', inst.skewX ?? 0, 2, -60, 60, (pi, v) => { pi.skewX = v; }),
              instNum('Inclinação Y (°)', inst.skewY ?? 0, 2, -60, 60, (pi, v) => { pi.skewY = v; }),
            ])
          );

          patBox.appendChild(
            el('button', {
              className: 'studio-btn',
              style: { fontSize: '11px', height: '26px' },
              onClick: () => updateSelected((o) => {
                o.fill.patternInstance = createDefaultPatternInstance();
              }, 'Restaurar instância de Pattern'),
            }, [icon('rotateCcw', 12), 'Restaurar Transformação da Instância'])
          );
        } else {
          const patSel = el(
            'select',
            {
              className: 'studio-input',
              onChange: (e) => updateSelected((o) => { o.fill.patternType = e.target.value; }, 'Tipo de padrão'),
            },
            [
              el('option', { value: 'stripes' }, 'Listras'),
              el('option', { value: 'dots' }, 'Pontos'),
              el('option', { value: 'grid' }, 'Grade'),
              el('option', { value: 'checker' }, 'Xadrez'),
            ]
          );
          patSel.value = primary.fill.patternType;
          patBox.append(
            patSel,
            el('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between' } }, [
              'Cor / Fundo',
              el('div', { style: { display: 'flex', gap: '6px' } }, [
                el('input', {
                  type: 'color',
                  value: primary.fill.patternColor,
                  style: { width: '28px', height: '28px', border: 'none', background: 'transparent' },
                  onChange: (e) => updateSelected((o) => { o.fill.patternColor = e.target.value; }, 'Cor padrão'),
                }),
                el('input', {
                  type: 'color',
                  value: primary.fill.patternBg,
                  style: { width: '28px', height: '28px', border: 'none', background: 'transparent' },
                  onChange: (e) => updateSelected((o) => { o.fill.patternBg = e.target.value; }, 'Fundo padrão'),
                }),
              ]),
            ])
          );
        }
        sec.appendChild(patBox);
      }

      if (primary.kind === 'path' || primary.kind === 'shape') {
        const ruleSel = el(
          'select',
          {
            className: 'studio-input',
            onChange: (e) => updateSelected((o) => { o.fillRule = e.target.value; }, 'Regra de preenchimento'),
          },
          [
            el('option', { value: 'nonzero' }, 'Non-Zero (Padrão SVG)'),
            el('option', { value: 'evenodd' }, 'Even-Odd (Recorte interno)'),
          ]
        );
        ruleSel.value = primary.fillRule || (primary.subpaths?.length > 1 ? 'evenodd' : 'nonzero');
        sec.appendChild(el('label', { className: 'field-label', style: { marginTop: '4px' } }, ['Regra de Preenchimento', ruleSel]));
      }

      // Contorno + Tela de Visualização do Objeto em Edição
      const stStartMarker = primary.stroke.startMarker || 'none';
      const stEndMarker = primary.stroke.endMarker || 'none';
      const stMarkerScale = Number(primary.stroke.markerScale ?? 1) || 1;
      const stTrimStart = Math.max(0, Math.min(100, Number(primary.stroke.trimStart ?? 0)));
      const stTrimEnd = Math.max(0, Math.min(100, Number(primary.stroke.trimEnd ?? 100)));
      const stTrimOffset = Math.max(-100, Math.min(100, Number(primary.stroke.trimOffset ?? 0) || 0));

      const liveStrokeDraft = {
        color: primary.stroke.color,
        width: primary.stroke.width || 0,
        opacity: primary.stroke.opacity ?? 1,
        lineCap: primary.stroke.lineCap || 'round',
        lineJoin: primary.stroke.lineJoin || 'round',
        dashStyle: primary.stroke.dashStyle || 'solid',
        dashArray: Array.isArray(primary.stroke.dashArray) ? [...primary.stroke.dashArray] : undefined,
        dashOffset: primary.stroke.dashOffset || 0,
        miterLimit: primary.stroke.miterLimit ?? 4,
        scaleMode: primary.stroke.scaleMode || 'fixed',
        startMarker: stStartMarker,
        endMarker: stEndMarker,
        markerScale: stMarkerScale,
        trimStart: stTrimStart,
        trimEnd: stTrimEnd,
        trimOffset: stTrimOffset,
      };

      sec.appendChild(el('div', { className: 'panel-title', style: { marginTop: '6px' } }, 'Contorno'));

      const previewStage = el('div', {
        className: `stroke-preview-stage stroke-preview-stage--${strokePreviewTheme}${strokePreviewVisible ? '' : ' is-collapsed'}`,
        'data-stroke-object-preview': 'true',
      });

      const dimMetaText = `${Math.round(primary.transform?.width || 0)}×${Math.round(primary.transform?.height || 0)}px`;
      const strokeMetaEl = el('span', { className: 'font-mono-num' });

      const refreshObjectPreview = () => {
        previewStage.innerHTML = '';
        if (strokePreviewVisible) {
          previewStage.appendChild(
            buildStrokeObjectPreviewSvg(primary, doc, liveStrokeDraft, {
              theme: strokePreviewTheme,
              showGuides: strokePreviewShowGuides,
              zoom: strokePreviewZoom,
            })
          );
        }
        const opPct = Math.round((liveStrokeDraft.opacity ?? 1) * 100);
        strokeMetaEl.textContent = `${Number((liveStrokeDraft.width || 0).toFixed(1))}px · ${opPct}% · ${dimMetaText}`;
      };

      const toggleThemeBtn = el(
        'button',
        {
          type: 'button',
          className: 'stroke-preview-btn',
          title: strokePreviewTheme === 'dark' ? 'Mudar fundo da tela para claro' : 'Mudar fundo da tela para escuro',
          'data-active': String(strokePreviewTheme === 'light'),
          onClick: () => {
            strokePreviewTheme = strokePreviewTheme === 'dark' ? 'light' : 'dark';
            previewStage.className = `stroke-preview-stage stroke-preview-stage--${strokePreviewTheme}${strokePreviewVisible ? '' : ' is-collapsed'}`;
            toggleThemeBtn.setAttribute('data-active', String(strokePreviewTheme === 'light'));
            toggleThemeBtn.title = strokePreviewTheme === 'dark' ? 'Mudar fundo da tela para claro' : 'Mudar fundo da tela para escuro';
            toggleThemeBtn.innerHTML = '';
            toggleThemeBtn.appendChild(icon(strokePreviewTheme === 'dark' ? 'sun' : 'moon', 11));
            refreshObjectPreview();
          },
        },
        icon(strokePreviewTheme === 'dark' ? 'sun' : 'moon', 11)
      );

      const toggleGuidesBtn = el(
        'button',
        {
          type: 'button',
          className: 'stroke-preview-btn',
          title: 'Mostrar/ocultar indicadores de Início e Fim',
          'data-active': String(strokePreviewShowGuides),
          onClick: () => {
            strokePreviewShowGuides = !strokePreviewShowGuides;
            toggleGuidesBtn.setAttribute('data-active', String(strokePreviewShowGuides));
            refreshObjectPreview();
          },
        },
        'Guias'
      );

      const toggleZoomBtn = el(
        'button',
        {
          type: 'button',
          className: 'stroke-preview-btn font-mono-num',
          title: 'Alternar enquadramento da visualização (1× / 1.8×)',
          'data-active': String(strokePreviewZoom > 1),
          onClick: () => {
            strokePreviewZoom = strokePreviewZoom > 1 ? 1 : 1.8;
            toggleZoomBtn.setAttribute('data-active', String(strokePreviewZoom > 1));
            toggleZoomBtn.textContent = strokePreviewZoom > 1 ? '1.8×' : '1×';
            refreshObjectPreview();
          },
        },
        strokePreviewZoom > 1 ? '1.8×' : '1×'
      );

      const toggleVisBtn = el(
        'button',
        {
          type: 'button',
          className: 'stroke-preview-btn',
          title: strokePreviewVisible ? 'Recolher tela de visualização' : 'Expandir tela de visualização',
          'data-active': String(strokePreviewVisible),
          onClick: () => {
            strokePreviewVisible = !strokePreviewVisible;
            previewStage.classList.toggle('is-collapsed', !strokePreviewVisible);
            toggleVisBtn.setAttribute('data-active', String(strokePreviewVisible));
            toggleVisBtn.innerHTML = '';
            toggleVisBtn.appendChild(icon(strokePreviewVisible ? 'chevronDown' : 'chevronRight', 12));
            if (strokePreviewVisible) refreshObjectPreview();
          },
        },
        icon(strokePreviewVisible ? 'chevronDown' : 'chevronRight', 12)
      );

      const previewFooter = el('div', { className: 'stroke-preview-footer' }, [
        el('div', { className: 'stroke-preview-legend' }, [
          el('span', {}, [el('span', { className: 'stroke-preview-dot', style: { background: '#10B981' } }), 'Início']),
          el('span', {}, [el('span', { className: 'stroke-preview-dot', style: { background: '#38BDF8' } }), 'Fim']),
        ]),
        strokeMetaEl,
      ]);

      const previewStickyWrap = el('div', { className: 'stroke-preview-sticky' }, [
        el('div', { className: 'stroke-preview-card' }, [
          el('div', { className: 'stroke-preview-header' }, [
            el('div', { className: 'stroke-preview-title' }, [
              icon('eye', 12),
              el('span', { className: 'stroke-preview-name', title: primary.name || 'Objeto' }, primary.name || 'Objeto em Edição'),
            ]),
            el('div', { className: 'stroke-preview-actions' }, [
              toggleZoomBtn,
              toggleGuidesBtn,
              toggleThemeBtn,
              toggleVisBtn,
            ]),
          ]),
          previewStage,
          previewFooter,
        ]),
      ]);

      refreshObjectPreview();
      sec.appendChild(previewStickyWrap);

      const dashSel = el(
        'select',
        {
          className: 'studio-input',
          title: 'Estilo do traço',
          onChange: (e) => updateSelected((o) => {
            const nextStyle = e.target.value;
            o.stroke.dashStyle = nextStyle;
            if (nextStyle === 'custom') {
              if (!Array.isArray(o.stroke.dashArray) || o.stroke.dashArray.length === 0) {
                const w = Math.max(2, Math.round(o.stroke.width || 2));
                o.stroke.dashArray = [w * 3, w * 1.5, w, w * 1.5];
              }
            } else {
              delete o.stroke.dashArray;
            }
          }, 'Estilo de linha'),
        },
        [
          el('option', { value: 'solid' }, 'Contínua'),
          el('option', { value: 'dashed' }, 'Tracejada'),
          el('option', { value: 'dotted' }, 'Pontilhada'),
          el('option', { value: 'dash-dot' }, 'Traço-ponto'),
          el('option', { value: 'custom' }, 'Personalizado'),
        ]
      );
      const hasCustomDashArr = Array.isArray(primary.stroke.dashArray) && primary.stroke.dashArray.length > 0;
      dashSel.value = hasCustomDashArr ? 'custom' : (primary.stroke.dashStyle || 'solid');

      const capSel = el(
        'select',
        {
          className: 'studio-input',
          title: 'Extremidade do traço',
          onChange: (e) => updateSelected((o) => { o.stroke.lineCap = e.target.value; }, 'Extremidade'),
        },
        [
          el('option', { value: 'butt' }, 'Extrem. Reta'),
          el('option', { value: 'round' }, 'Extrem. Redonda'),
          el('option', { value: 'square' }, 'Extrem. Quadrada'),
        ]
      );
      capSel.value = primary.stroke.lineCap || 'round';

      const joinSel = el(
        'select',
        {
          className: 'studio-input',
          title: 'Junção dos vértices',
          onChange: (e) => updateSelected((o) => { o.stroke.lineJoin = e.target.value; }, 'Junção'),
        },
        [
          el('option', { value: 'miter' }, 'Junção Angular'),
          el('option', { value: 'round' }, 'Junção Redonda'),
          el('option', { value: 'bevel' }, 'Junção Chanfrada'),
        ]
      );
      joinSel.value = primary.stroke.lineJoin || 'round';

      sec.appendChild(
        el('div', { className: 'grid-2' }, [
          el('div', { style: { display: 'flex', alignItems: 'center', gap: '4px' } }, [
            el('input', {
              type: 'color',
              value: primary.stroke.color,
              style: { width: '30px', height: '30px', border: 'none', background: 'transparent' },
              onInput: (e) => {
                liveStrokeDraft.color = e.target.value;
                refreshObjectPreview();
              },
              onChange: (e) => {
                updateSelected((o) => { o.stroke.color = e.target.value; }, 'Cor do contorno');
                colorPickerCtrl.pushHistoryColor(e.target.value);
              },
            }),
            commitEnter(
              el('input', {
                type: 'number',
                min: '0',
                max: '200',
                step: 'any',
                className: 'studio-input font-mono-num',
                value: Number((primary.stroke.width || 0).toFixed(2)),
                onInput: (e) => {
                  const val = Number(e.target.value);
                  if (Number.isFinite(val)) {
                    liveStrokeDraft.width = Math.max(0, val);
                    refreshObjectPreview();
                  }
                },
                onChange: (e) => updateSelected((o) => { o.stroke.width = Math.max(0, Number(e.target.value) || 0); }, 'Espessura'),
              })
            ),
            el(
              'button',
              {
                className: 'icon-btn',
                style: { width: '26px', height: '26px' },
                title: 'Seletor Avançado para Contorno',
                onClick: () => {
                  callbacks.onChangeColorTarget?.({ kind: 'stroke', stopIndex: 0 });
                  cat = 'cor';
                  render();
                },
              },
              icon('palette', 14)
            ),
            el(
              'button',
              {
                className: 'icon-btn',
                style: { width: '26px', height: '26px' },
                title: 'Conta-Gotas para Contorno',
                onClick: () => {
                  callbacks.onChangeColorTarget?.({ kind: 'stroke', stopIndex: 0 });
                  callbacks.onActivateEyedropper?.();
                },
              },
              icon('eyedropper', 14)
            ),
          ]),
          dashSel,
          capSel,
          joinSel,
        ])
      );

      // Opacidade do Contorno
      const strokeOpacityPct = Math.round((primary.stroke.opacity ?? 1) * 100);
      const strokeOpValEl = el('span', { className: 'font-mono-num', style: { fontSize: '11px', color: 'var(--text-secondary)' } }, `${strokeOpacityPct}%`);
      sec.appendChild(
        el('div', { style: { display: 'flex', flexDirection: 'column', gap: '3px', marginTop: '4px' } }, [
          el('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: '11px' } }, [
            el('span', { style: { color: 'var(--text-secondary)' } }, 'Opacidade do Contorno'),
            strokeOpValEl,
          ]),
          el('input', {
            type: 'range',
            min: '0',
            max: '100',
            value: String(strokeOpacityPct),
            style: { width: '100%', accentColor: 'var(--accent-primary)' },
            onInput: (e) => {
              const pct = Number(e.target.value) || 0;
              strokeOpValEl.textContent = `${pct}%`;
              liveStrokeDraft.opacity = Math.max(0, Math.min(1, pct / 100));
              refreshObjectPreview();
            },
            onChange: (e) => updateSelected((o) => {
              o.stroke.opacity = Math.max(0, Math.min(1, Number(e.target.value) / 100));
            }, 'Opacidade do contorno'),
          }),
        ])
      );

      // Padrão personalizado de tracejado
      const dashInputVal = hasCustomDashArr ? primary.stroke.dashArray.join(' ') : '';
      sec.appendChild(
        el('label', { className: 'field-label', style: { marginTop: '4px' } }, [
          'Padrão de Tracejado (ex: 10 4 2 4)',
          commitEnter(
            el('input', {
              type: 'text',
              className: 'studio-input font-mono-num',
              placeholder: 'ex: 10 4 2 4',
              value: dashInputVal,
              onInput: (e) => {
                const raw = String(e.target.value || '').trim();
                if (!raw) {
                  liveStrokeDraft.dashStyle = 'solid';
                  delete liveStrokeDraft.dashArray;
                  refreshObjectPreview();
                  return;
                }
                const parsed = raw
                  .split(/[\s,;]+/)
                  .map((tok) => Number(tok))
                  .filter((num) => Number.isFinite(num) && num >= 0);
                if (parsed.length > 0 && parsed.some((n) => n > 0)) {
                  liveStrokeDraft.dashStyle = 'custom';
                  liveStrokeDraft.dashArray = parsed;
                  refreshObjectPreview();
                }
              },
              onChange: (e) => {
                const raw = String(e.target.value || '').trim();
                if (!raw) {
                  updateSelected((o) => {
                    o.stroke.dashStyle = 'solid';
                    delete o.stroke.dashArray;
                  }, 'Remover padrão tracejado');
                  return;
                }
                const parsed = raw
                  .split(/[\s,;]+/)
                  .map((tok) => Number(tok))
                  .filter((num) => Number.isFinite(num) && num >= 0);
                if (parsed.length > 0 && parsed.some((n) => n > 0)) {
                  updateSelected((o) => {
                    o.stroke.dashStyle = 'custom';
                    o.stroke.dashArray = parsed;
                  }, 'Padrão personalizado de tracejado');
                }
              },
            })
          ),
        ])
      );

      sec.appendChild(
        el('div', { className: 'grid-2', style: { marginTop: '4px' } }, [
          el('label', { className: 'field-label' }, [
            'Desloc. Traço',
            commitEnter(
              el('input', {
                type: 'number',
                step: 'any',
                className: 'studio-input font-mono-num',
                value: primary.stroke.dashOffset || 0,
                onInput: (e) => {
                  const v = Number(e.target.value);
                  if (Number.isFinite(v)) {
                    liveStrokeDraft.dashOffset = v;
                    refreshObjectPreview();
                  }
                },
                onChange: (e) => updateSelected((o) => { o.stroke.dashOffset = Number(e.target.value) || 0; }, 'Deslocamento do traço'),
              })
            ),
          ]),
          el('label', { className: 'field-label' }, [
            'Limite Miter',
            commitEnter(
              el('input', {
                type: 'number',
                min: '1',
                max: '40',
                step: '0.5',
                className: 'studio-input font-mono-num',
                value: primary.stroke.miterLimit ?? 4,
                onInput: (e) => {
                  const v = Number(e.target.value);
                  if (Number.isFinite(v)) {
                    liveStrokeDraft.miterLimit = Math.max(1, v);
                    refreshObjectPreview();
                  }
                },
                onChange: (e) => updateSelected((o) => { o.stroke.miterLimit = Math.max(1, Number(e.target.value) || 4); }, 'Limite miter'),
              })
            ),
          ]),
        ])
      );

      // Escalabilidade do contorno
      const scaleModeSel = el(
        'select',
        {
          className: 'studio-input',
          onChange: (e) => updateSelected((o) => {
            o.stroke.scaleMode = e.target.value;
          }, 'Escalabilidade do contorno'),
        },
        [
          el('option', { value: 'fixed' }, 'Fixo (espessura constante)'),
          el('option', { value: 'scale' }, 'Escalar com o objeto'),
          el('option', { value: 'non-scaling' }, 'Não escalável (SVG vector-effect)'),
        ]
      );
      scaleModeSel.value = primary.stroke.scaleMode || 'fixed';
      sec.appendChild(el('label', { className: 'field-label', style: { marginTop: '4px' } }, ['Escalabilidade do Contorno', scaleModeSel]));

      // Editor de Início e Fim do Contorno (Marcadores/Pontas + Recorte Trim Início/Fim/Desloc.)
      const endingsHeaderBtn = el(
        'button',
        {
          type: 'button',
          className: 'studio-btn',
          style: {
            width: '100%',
            justifyContent: 'space-between',
            marginTop: '6px',
            padding: '0 8px',
            height: '28px',
            fontSize: '11px',
            fontWeight: '600',
          },
          onClick: () => {
            strokeEndingsExpanded = !strokeEndingsExpanded;
            render();
          },
        },
        [
          el('span', {}, 'Editor de Início e Fim do Contorno'),
          el('span', { style: { opacity: '0.75', fontSize: '10px' } }, strokeEndingsExpanded ? '▾' : '▸'),
        ]
      );
      sec.appendChild(endingsHeaderBtn);

      if (strokeEndingsExpanded) {
        const endingsBox = el('div', {
          className: 'stroke-endings-editor',
          style: {
            display: 'flex',
            flexDirection: 'column',
            gap: '6px',
            padding: '8px',
            marginTop: '4px',
            borderRadius: '8px',
            background: 'rgba(255,255,255,0.03)',
            border: '1px solid var(--border-subtle, rgba(255,255,255,0.08))',
          },
        });

        // Pontas de Início e Fim + Botão Trocar
        const buildMarkerSelect = (role, currentVal, labelText) => {
          const sel = el(
            'select',
            {
              className: 'studio-input',
              'data-marker-role': role,
              title: labelText,
              onChange: (e) => updateSelected((o) => {
                if (role === 'start') o.stroke.startMarker = e.target.value;
                else o.stroke.endMarker = e.target.value;
              }, role === 'start' ? 'Ponta inicial do contorno' : 'Ponta final do contorno'),
            },
            STROKE_MARKER_TYPES.map((mt) => el('option', { value: mt.value }, mt.label))
          );
          sel.value = currentVal;
          return sel;
        };

        const startMarkerSel = buildMarkerSelect('start', stStartMarker, 'Ponta inicial do contorno');
        const endMarkerSel = buildMarkerSelect('end', stEndMarker, 'Ponta final do contorno');

        endingsBox.appendChild(
          el('div', { style: { display: 'grid', gridTemplateColumns: '1fr auto 1fr', gap: '4px', alignItems: 'end' } }, [
            el('label', { className: 'field-label' }, ['Ponta Início', startMarkerSel]),
            el(
              'button',
              {
                type: 'button',
                className: 'icon-btn',
                style: { width: '26px', height: '28px', marginBottom: '1px' },
                title: 'Trocar pontas Início ↔ Fim',
                onClick: () => updateSelected((o) => {
                  const prevStart = o.stroke.startMarker || 'none';
                  o.stroke.startMarker = o.stroke.endMarker || 'none';
                  o.stroke.endMarker = prevStart;
                }, 'Trocar pontas de início e fim'),
              },
              icon('swap', 13)
            ),
            el('label', { className: 'field-label' }, ['Ponta Fim', endMarkerSel]),
          ])
        );

        // Escala das Pontas
        const mScaleValEl = el('span', { className: 'font-mono-num', style: { fontSize: '11px', color: 'var(--text-secondary)' } }, `${stMarkerScale.toFixed(1)}×`);
        endingsBox.appendChild(
          el('div', { style: { display: 'flex', flexDirection: 'column', gap: '2px' } }, [
            el('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: '11px' } }, [
              el('span', { style: { color: 'var(--text-secondary)' } }, 'Tamanho das Pontas'),
              mScaleValEl,
            ]),
            el('input', {
              type: 'range',
              min: '0.4',
              max: '3',
              step: '0.1',
              value: String(stMarkerScale),
              style: { width: '100%', accentColor: 'var(--accent-primary)' },
              onInput: (e) => {
                const v = Number(e.target.value) || 1;
                mScaleValEl.textContent = `${v.toFixed(1)}×`;
                liveStrokeDraft.markerScale = v;
                refreshObjectPreview();
              },
              onChange: (e) => updateSelected((o) => {
                o.stroke.markerScale = Math.max(0.25, Math.min(6, Number(e.target.value) || 1));
              }, 'Tamanho das pontas'),
            }),
          ])
        );

        // Sliders de Recorte (Início %, Fim %, Deslocamento %)
        const makeTrimSliderRow = (labelText, roleKey, minVal, maxVal, curVal, commitLabel) => {
          const valBadge = el('span', { className: 'font-mono-num', style: { fontSize: '11px', color: 'var(--text-secondary)' } }, `${Math.round(curVal)}%`);
          const numInp = commitEnter(
            el('input', {
              type: 'number',
              min: String(minVal),
              max: String(maxVal),
              step: '1',
              className: 'studio-input font-mono-num',
              style: { width: '54px', height: '24px', fontSize: '11px', padding: '0 4px' },
              'data-trim-role': roleKey,
              value: Math.round(curVal),
              onInput: (e) => {
                const raw = Number(e.target.value);
                if (Number.isFinite(raw)) {
                  const clamped = Math.max(minVal, Math.min(maxVal, raw));
                  valBadge.textContent = `${Math.round(clamped)}%`;
                  liveStrokeDraft[roleKey] = clamped;
                  refreshObjectPreview();
                }
              },
              onChange: (e) => {
                const v = Math.max(minVal, Math.min(maxVal, Number(e.target.value) || 0));
                updateSelected((o) => { o.stroke[roleKey] = v; }, commitLabel);
              },
            })
          );
          const rangeInp = el('input', {
            type: 'range',
            min: String(minVal),
            max: String(maxVal),
            step: '1',
            value: String(Math.round(curVal)),
            style: { flex: '1', accentColor: 'var(--accent-primary)' },
            onInput: (e) => {
              const v = Number(e.target.value) || 0;
              valBadge.textContent = `${v}%`;
              numInp.value = String(v);
              liveStrokeDraft[roleKey] = v;
              refreshObjectPreview();
            },
            onChange: (e) => {
              const v = Math.max(minVal, Math.min(maxVal, Number(e.target.value) || 0));
              updateSelected((o) => { o.stroke[roleKey] = v; }, commitLabel);
            },
          });
          return el('div', { style: { display: 'flex', flexDirection: 'column', gap: '2px' } }, [
            el('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: '11px' } }, [
              el('span', { style: { color: 'var(--text-secondary)' } }, labelText),
              valBadge,
            ]),
            el('div', { style: { display: 'flex', alignItems: 'center', gap: '6px' } }, [rangeInp, numInp]),
          ]);
        };

        endingsBox.appendChild(makeTrimSliderRow('Recorte Início (%)', 'trimStart', 0, 100, stTrimStart, 'Início do contorno'));
        endingsBox.appendChild(makeTrimSliderRow('Recorte Fim (%)', 'trimEnd', 0, 100, stTrimEnd, 'Fim do contorno'));
        endingsBox.appendChild(makeTrimSliderRow('Deslocamento Início/Fim (%)', 'trimOffset', -100, 100, stTrimOffset, 'Deslocamento início/fim do contorno'));

        // Inverter Direção do Caminho + Restaurar Início/Fim
        const hasPathSelection = selectedObjs.some((o) => o.kind === 'path');
        endingsBox.appendChild(
          el('div', { className: 'grid-2', style: { marginTop: '2px' } }, [
            el(
              'button',
              {
                type: 'button',
                className: 'studio-btn',
                style: { fontSize: '11px', height: '26px' },
                disabled: !hasPathSelection,
                title: hasPathSelection ? 'Inverter direção (troca início e fim do caminho)' : 'Disponível para caminhos vetoriais (Path)',
                onClick: () => {
                  const next = cloneDeep(doc);
                  let changed = 0;
                  state.selectedIds.forEach((id) => {
                    const obj = next.objects[id];
                    if (obj?.kind === 'path') {
                      next.objects[id] = reverseSubpaths(obj);
                      changed++;
                    }
                  });
                  if (changed > 0) callbacks.onCommitDoc(next, 'Inverter direção do caminho');
                },
              },
              [icon('swap', 12), 'Inverter Direção']
            ),
            el(
              'button',
              {
                type: 'button',
                className: 'studio-btn',
                style: { fontSize: '11px', height: '26px' },
                title: 'Restaurar início e fim padrão (0% – 100%, sem pontas)',
                onClick: () => updateSelected((o) => {
                  o.stroke.startMarker = 'none';
                  o.stroke.endMarker = 'none';
                  o.stroke.markerScale = 1;
                  o.stroke.trimStart = 0;
                  o.stroke.trimEnd = 100;
                  o.stroke.trimOffset = 0;
                }, 'Restaurar início e fim do contorno'),
              },
              [icon('rotateCcw', 12), 'Restaurar']
            ),
          ])
        );

        sec.appendChild(endingsBox);
      }

      // Conversão de contorno em caminho
      const canExpandStroke = selectedObjs.some(
        (o) => (o.kind === 'shape' || o.kind === 'path') && (o.stroke?.width || 0) > 0
      );
      sec.appendChild(
        el(
          'button',
          {
            className: 'studio-btn',
            style: { width: '100%', marginTop: '6px' },
            disabled: !canExpandStroke,
            title: canExpandStroke
              ? 'Converter o contorno em objetos vetoriais editáveis (Expandir Traço)'
              : 'Selecione uma forma ou caminho com espessura de contorno maior que 0',
            onClick: () => {
              const res = applyStrokeToPathInDoc(doc, state.selectedIds);
              if (res.count > 0) {
                callbacks.onCommitDoc(res.nextDoc, 'Converter contorno em caminho');
                callbacks.onSelectIds(res.createdIds);
              }
            },
          },
          [icon('pen', 13), 'Converter Contorno em Caminho']
        )
      );

      // Sombras & Efeitos (rendered inside the dedicated Sombras tab or Todos)
      if (showShadowsTab) {
      const effSelect = el(
        'select',
        {
          className: 'studio-input',
          style: { width: 'auto', height: '28px', fontSize: '11px' },
          onChange: (e) => {
            if (!e.target.value) return;
            const type = e.target.value;
            const ef = {
              id: createId('eff'),
              type,
              color: type === 'outer-glow' ? '#8B5CF6' : '#000000',
              opacity: type === 'gaussian-blur' ? 1 : 0.6,
              offsetX: type === 'outer-glow' || type === 'gaussian-blur' ? 0 : 6,
              offsetY: type === 'outer-glow' || type === 'gaussian-blur' ? 0 : 8,
              blur: type === 'gaussian-blur' ? 10 : 14,
              visible: true,
            };
            updateSelected((o) => o.effects.push(ef), 'Adicionar efeito');
          },
        },
        [
          el('option', { value: '' }, '+ Efeito'),
          el('option', { value: 'drop-shadow' }, 'Sombra projetada'),
          el('option', { value: 'inner-shadow' }, 'Sombra interna'),
          el('option', { value: 'long-shadow' }, 'Sombra longa'),
          el('option', { value: 'outer-glow' }, 'Brilho externo'),
          el('option', { value: 'gaussian-blur' }, 'Desfoque gaussiano'),
        ]
      );
      effSelect.value = '';
      fxContentBox.appendChild(el('div', { className: 'panel-title', style: { marginTop: '2px' } }, ['Sombras e Efeitos', effSelect]));

      const effNames = {
        'drop-shadow': 'Sombra Projetada',
        'inner-shadow': 'Sombra Interna',
        'long-shadow': 'Sombra Longa',
        'outer-glow': 'Brilho Externo',
        'gaussian-blur': 'Desfoque Gaussiano',
        'color-matrix': 'Matriz de Cor SVG',
      };

      primary.effects.forEach((ef, idx) => {
        const card = el('div', { className: 'studio-card', style: { padding: '8px', display: 'flex', flexDirection: 'column', gap: '6px' } });
        card.appendChild(
          el('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between' } }, [
            el('label', { className: 'checkbox-row', style: { fontWeight: '600' } }, [
              el('input', {
                type: 'checkbox',
                checked: ef.visible,
                onChange: (e) => updateSelected((o) => { o.effects[idx].visible = e.target.checked; }, 'Visibilidade efeito'),
              }),
              effNames[ef.type] || ef.type,
            ]),
            el('div', { style: { display: 'flex', gap: '4px' } }, [
              el(
                'button',
                {
                  className: 'icon-btn',
                  style: { width: '24px', height: '24px' },
                  title: 'Duplicar',
                  onClick: () => updateSelected((o) => o.effects.push({ ...ef, id: createId('eff') }), 'Duplicar efeito'),
                },
                icon('copy', 12)
              ),
              el(
                'button',
                {
                  className: 'icon-btn',
                  style: { width: '24px', height: '24px', color: 'var(--danger)' },
                  title: 'Remover',
                  onClick: () => updateSelected((o) => o.effects.splice(idx, 1), 'Remover efeito'),
                },
                icon('trash', 12)
              ),
            ]),
          ])
        );
        if (ef.type === 'gaussian-blur') {
          const blurLbl = el('span', { style: { fontSize: '11px', color: 'var(--text-secondary)' } }, `Raio (${ef.blur ?? 0}px)`);
          card.appendChild(
            el('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' } }, [
              blurLbl,
              el('input', {
                type: 'range',
                min: '0',
                max: '60',
                step: '1',
                value: ef.blur ?? 0,
                style: { width: '112px', accentColor: 'var(--accent-primary)' },
                onInput: (e) => { blurLbl.textContent = `Raio (${e.target.value}px)`; },
                onChange: (e) => updateSelected((o) => { o.effects[idx].blur = Number(e.target.value) || 0; }, 'Desfoque gaussiano'),
              }),
            ])
          );
        } else if (ef.type === 'color-matrix') {
          card.appendChild(
            el('div', { style: { fontSize: '10.5px', color: 'var(--text-muted)', wordBreak: 'break-all' } }, `${ef.matrixType || 'matrix'}: ${ef.values || 'padrão'}`)
          );
        } else {
          card.appendChild(
            el('div', { className: 'grid-4' }, [
              el('input', {
                type: 'color',
                value: ef.color || '#000000',
                style: { width: '100%', height: '28px', border: 'none', background: 'transparent' },
                onChange: (e) => updateSelected((o) => { o.effects[idx].color = e.target.value; }, 'Cor efeito'),
              }),
              commitEnter(
                el('input', {
                  type: 'number',
                  className: 'studio-input font-mono-num',
                  style: { height: '28px' },
                  title: 'Desloc X',
                  value: ef.offsetX ?? 0,
                  onChange: (e) => updateSelected((o) => { o.effects[idx].offsetX = Number(e.target.value) || 0; }, 'Efeito X'),
                })
              ),
              commitEnter(
                el('input', {
                  type: 'number',
                  className: 'studio-input font-mono-num',
                  style: { height: '28px' },
                  title: 'Desloc Y',
                  value: ef.offsetY ?? 0,
                  onChange: (e) => updateSelected((o) => { o.effects[idx].offsetY = Number(e.target.value) || 0; }, 'Efeito Y'),
                })
              ),
              commitEnter(
                el('input', {
                  type: 'number',
                  min: '0',
                  className: 'studio-input font-mono-num',
                  style: { height: '28px' },
                  title: 'Desfoque',
                  value: ef.blur ?? 0,
                  onChange: (e) => updateSelected((o) => { o.effects[idx].blur = Number(e.target.value) || 0; }, 'Desfoque'),
                })
              ),
            ])
          );
        }
        fxContentBox.appendChild(card);
      });
      if (primary.effects.length === 0) {
        fxContentBox.appendChild(
          el('div', {
            className: 'studio-card',
            style: { padding: '10px', fontSize: '11px', color: 'var(--text-muted)', textAlign: 'center' },
          }, 'Nenhuma sombra ou filtro aplicado. Use "+ Efeito" acima para adicionar.')
        );
      }
      }

      if (primary.svgMeta) {
        const metaCard = el('div', { className: 'studio-card', style: { padding: '8px', display: 'flex', flexDirection: 'column', gap: '6px', marginTop: '4px' } });
        metaCard.appendChild(el('div', { style: { fontWeight: '600', fontSize: '11px', color: 'var(--accent-bright)' } }, 'Metadados SVG Preservados'));
        metaCard.appendChild(
          el('label', { className: 'field-label' }, [
            'ID XML (exportação Editável)',
            commitEnter(
              el('input', {
                type: 'text',
                className: 'studio-input font-mono-num',
                placeholder: primary.id,
                value: primary.svgMeta.xmlId || '',
                onChange: (e) => updateSelected((o) => {
                  o.svgMeta = o.svgMeta || {};
                  o.svgMeta.xmlId = e.target.value.trim() || undefined;
                }, 'ID XML SVG'),
              })
            ),
          ])
        );
        const badges = [
          primary.svgMeta.originalTag ? `<${primary.svgMeta.originalTag}>` : null,
          primary.svgMeta.xmlClass ? `.${primary.svgMeta.xmlClass}` : null,
          primary.svgMeta.filterId ? `filtro:#${primary.svgMeta.filterId}` : null,
          primary.svgMeta.svgPatternId ? `pattern:#${primary.svgMeta.svgPatternId}` : null,
        ].filter(Boolean);
        if (badges.length > 0) {
          metaCard.appendChild(
            el('div', { className: 'font-mono-num', style: { fontSize: '10px', color: 'var(--text-secondary)', wordBreak: 'break-word' } }, badges.join(' · '))
          );
        }
        sec.appendChild(metaCard);
      }

      body.appendChild(sec);
    }

    // GEOMETRIA & VÉRTICES
    if ((cat === 'tudo' || cat === 'geometria') && primary && primary.kind !== 'light') {
      const sec = el('div', { className: 'panel-section' });

      if (primary.kind === 'shape') {
        sec.appendChild(el('div', { className: 'panel-title' }, 'Forma Geométrica'));
        if (primary.shapeKind === 'polygon') {
          sec.appendChild(
            el('label', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' } }, [
              `Quantidade de lados (${primary.sides})`,
              commitEnter(
                el('input', {
                  type: 'number',
                  min: '3',
                  max: '32',
                  className: 'studio-input font-mono-num',
                  style: { width: '70px' },
                  value: primary.sides,
                  onChange: (e) =>
                    updateSelected((o) => {
                      if (o.kind === 'shape') o.sides = Math.max(3, Math.min(32, Number(e.target.value) || 6));
                    }, 'Lados do polígono'),
                })
              ),
            ])
          );
        }
        if (primary.shapeKind === 'roundedRect') {
          sec.appendChild(
            el('label', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' } }, [
              'Raio da borda',
              commitEnter(
                el('input', {
                  type: 'number',
                  min: '0',
                  max: '300',
                  className: 'studio-input font-mono-num',
                  style: { width: '70px' },
                  value: primary.cornerRadius,
                  onChange: (e) =>
                    updateSelected((o) => {
                      if (o.kind === 'shape') o.cornerRadius = Math.max(0, Number(e.target.value) || 0);
                    }, 'Raio da borda'),
                })
              ),
            ])
          );
        }
        sec.appendChild(
          el(
            'button',
            {
              className: 'studio-btn',
              style: { width: '100%' },
              onClick: () => convertShapeToPath(primary),
            },
            'Converter em Caminho Editável'
          )
        );
      }

      if (primary.kind === 'path') {
        nodeCtrl.renderInto(sec, {
          doc,
          primary,
          selectedVertexIds: state.selectedVertexIds,
          activeVertexId: state.activeVertexId,
          selectedSegmentKeys: state.selectedSegmentKeys,
          nodeMode: state.nodeMode,
          removalMode: state.removalMode,
          endpointTarget: state.endpointTarget,
          preserveTangent: state.preserveTangent,
        });
      }

      if (primary.kind === 'path' || primary.kind === 'shape') {
        const dWrap = el('div', {
          style: {
            display: 'flex',
            flexDirection: 'column',
            gap: '6px',
            marginTop: '10px',
            paddingTop: '10px',
            borderTop: '1px solid var(--border-subtle, rgba(148,163,184,0.22))',
          },
        });

        const dTextarea = el('textarea', {
          className: 'studio-input font-mono-num',
          rows: '5',
          spellcheck: 'false',
          'aria-label': 'Atributo d do path SVG',
          style: {
            width: '100%',
            minHeight: '92px',
            resize: 'vertical',
            fontSize: '11px',
            lineHeight: '1.45',
            padding: '8px',
            wordBreak: 'break-word',
          },
          value: formatPathDReadable(primary, { precision: 2, worldCoords: pathDWorldCoords, multiline: true }),
        });

        const getCountsText = (obj) => {
          const subs = obj.kind === 'shape' ? [shapeToAnchors(obj)] : getResolvedSubpaths(obj);
          const subCount = subs.filter((s) => s?.anchors?.length).length;
          const ptCount = subs.reduce((sum, s) => sum + (s?.anchors?.length || 0), 0);
          return `${subCount} sub · ${ptCount} nós`;
        };

        const dStatus = el('div', {
          style: {
            fontSize: '11px',
            color: 'var(--text-muted, #94a3b8)',
            minHeight: '14px',
          },
        }, getCountsText(primary));

        const setStatus = (msg, isErr = false) => {
          dStatus.textContent = msg;
          dStatus.style.color = isErr ? '#EF4444' : 'var(--text-muted, #94a3b8)';
        };

        const applyPathD = () => {
          const res = applySvgPathDToObject(primary, dTextarea.value, {
            worldCoords: pathDWorldCoords,
            normalizeBounds: true,
          });
          if (!res.ok) {
            setStatus(res.error || 'Path SVG inválido.', true);
            return;
          }
          const next = cloneDeep(state.doc);
          next.objects[primary.id] = res.nextObj;
          callbacks.onCommitDoc(next, 'Editar atributo "d" do path SVG');
        };

        dTextarea.addEventListener('keydown', (e) => {
          if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
            e.preventDefault();
            applyPathD();
          }
          e.stopPropagation();
        });

        const coordToggle = el(
          'button',
          {
            type: 'button',
            className: 'studio-btn',
            style: { fontSize: '10px', padding: '3px 7px', minHeight: '24px' },
            title: 'Alternar entre coordenadas locais do objeto e coordenadas da prancheta',
            onClick: () => {
              pathDWorldCoords = !pathDWorldCoords;
              coordToggle.textContent = pathDWorldCoords ? 'Prancheta' : 'Local';
              dTextarea.value = formatPathDReadable(primary, {
                precision: 2,
                worldCoords: pathDWorldCoords,
                multiline: true,
              });
              setStatus(getCountsText(primary), false);
            },
          },
          pathDWorldCoords ? 'Prancheta' : 'Local'
        );

        const dHeader = el('div', {
          style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' },
        }, [
          el('div', { className: 'panel-title', style: { margin: '0' } }, 'Path SVG (d)'),
          coordToggle,
        ]);

        const dActions = el('div', {
          style: { display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '6px' },
        }, [
          el(
            'button',
            {
              type: 'button',
              className: 'studio-btn studio-btn-primary',
              style: { fontSize: '11px', padding: '6px 8px' },
              title: 'Aplicar alterações no path (Ctrl+Enter)',
              onClick: applyPathD,
            },
            'Aplicar'
          ),
          el(
            'button',
            {
              type: 'button',
              className: 'studio-btn',
              style: { fontSize: '11px', padding: '6px 8px' },
              title: 'Validar e formatar os comandos do path',
              onClick: () => {
                const res = applySvgPathDToObject(primary, dTextarea.value, {
                  worldCoords: pathDWorldCoords,
                  normalizeBounds: false,
                });
                if (!res.ok) {
                  setStatus(res.error || 'Path SVG inválido.', true);
                  return;
                }
                dTextarea.value = formatPathDReadable(res.nextObj, {
                  precision: 2,
                  worldCoords: pathDWorldCoords,
                  multiline: true,
                });
                setStatus(`${res.subpathCount} sub · ${res.anchorCount} nós (formatado)`, false);
              },
            },
            'Formatar'
          ),
          el(
            'button',
            {
              type: 'button',
              className: 'studio-btn',
              style: { fontSize: '11px', padding: '6px 8px' },
              title: 'Copiar atributo d',
              onClick: async () => {
                const compact = dTextarea.value.replace(/\s+/g, ' ').trim();
                try {
                  await navigator.clipboard.writeText(compact);
                  setStatus('Atributo "d" copiado!', false);
                } catch {
                  dTextarea.select();
                  setStatus('Texto selecionado para cópia.', false);
                }
              },
            },
            'Copiar'
          ),
        ]);

        const hint = primary.kind === 'shape'
          ? el('div', { style: { fontSize: '10px', color: 'var(--text-muted, #94a3b8)' } }, 'Ao aplicar, a forma será convertida em caminho editável preservando estilos.')
          : null;

        dWrap.append(dHeader, dTextarea, dStatus, dActions);
        if (hint) dWrap.appendChild(hint);
        sec.appendChild(dWrap);
      }

      if (primary.kind === 'image') {
        sec.appendChild(el('div', { className: 'panel-title' }, 'Recorte Visual da Imagem'));
        const cxLbl = el('span', {}, `Recorte X (${Math.round(primary.crop.x * 100)}%)`);
        const cwLbl = el('span', {}, `Largura (${Math.round(primary.crop.width * 100)}%)`);
        sec.appendChild(
          el('div', { className: 'grid-2' }, [
            el('label', { className: 'field-label' }, [
              cxLbl,
              el('input', {
                type: 'range',
                min: '0',
                max: '0.8',
                step: '0.05',
                value: primary.crop.x,
                style: { accentColor: 'var(--accent-primary)' },
                onInput: (e) => { cxLbl.textContent = `Recorte X (${Math.round(Number(e.target.value) * 100)}%)`; },
                onChange: (e) =>
                  updateSelected((o) => {
                    if (o.kind === 'image') o.crop.x = Number(e.target.value);
                  }, 'Recortar imagem'),
              }),
            ]),
            el('label', { className: 'field-label' }, [
              cwLbl,
              el('input', {
                type: 'range',
                min: '0.2',
                max: '1',
                step: '0.05',
                value: primary.crop.width,
                style: { accentColor: 'var(--accent-primary)' },
                onInput: (e) => { cwLbl.textContent = `Largura (${Math.round(Number(e.target.value) * 100)}%)`; },
                onChange: (e) =>
                  updateSelected((o) => {
                    if (o.kind === 'image') o.crop.width = Number(e.target.value);
                  }, 'Recortar imagem'),
              }),
            ]),
          ])
        );
        if (callbacks.onOpenColorIdentify) {
          sec.appendChild(
            el(
              'button',
              {
                className: 'studio-btn primary',
                style: { width: '100%', marginTop: '6px' },
                onClick: () => callbacks.onOpenColorIdentify?.(primary.id),
              },
              [icon('palette', 14), 'Identificar Cores da Imagem...']
            )
          );
        }
      }

      if (primary.kind === 'video') {
        sec.appendChild(el('div', { className: 'panel-title' }, 'Controle de Vídeo'));
        sec.append(
          el('label', { className: 'checkbox-row' }, [
            el('input', {
              type: 'checkbox',
              checked: primary.playing,
              onChange: (e) =>
                updateSelected((o) => {
                  if (o.kind === 'video') o.playing = e.target.checked;
                }, 'Reprodução de vídeo'),
            }),
            'Reproduzindo',
          ]),
          el('label', { className: 'checkbox-row' }, [
            el('input', {
              type: 'checkbox',
              checked: primary.loop,
              onChange: (e) =>
                updateSelected((o) => {
                  if (o.kind === 'video') o.loop = e.target.checked;
                }, 'Loop de vídeo'),
            }),
            'Repetir em loop',
          ])
        );
      }

      if (sec.children.length > 0) body.appendChild(sec);
    }
  }

  function render() {
    if (!state.doc) return;
    const prevKey = lastScrollKey;
    const nextKey = getBodyScrollKey();
    lastScrollKey = nextKey;
    preserveScrollDuring(
      body,
      nextKey,
      () => {
        if (state.activeTool === 'artboard') {
          catBar.classList.add('hidden');
          body.innerHTML = '';
          stickyPreview.update(state.doc, [], state.activeArtboardId);
          body.appendChild(renderArtboardManagerSection());
        } else if (state.selectedIds.length === 0) {
          stickyPreview.update(state.doc, [], state.activeArtboardId);
          renderNoSelection();
        } else {
          renderSelection();
        }
      },
      prevKey
    );
  }

  return {
    el: root,
    setCategory: (nextCat) => {
      cat = nextCat;
      render();
    },
    restoreScroll: () => restoreElementScroll(body, getBodyScrollKey()),
    pushColorHistory: (rgba) => colorPickerCtrl.pushHistoryColor(rgba),
    reloadColorStore: () => colorPickerCtrl.reloadColorStore(),
    update: (nextState) => {
      state = { ...state, ...nextState };
      render();
    },
  };
}
