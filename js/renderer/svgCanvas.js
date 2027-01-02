import { el, svgEl } from '../core/dom.js';
import { createId } from '../core/id.js';
import {
  cloneDeep,
  createCompoundPathObject,
  createDefaultFill,
  createDefaultStroke,
  createLayerObject,
  createLightObject,
  createPathObject,
  createShapeObject,
  createTextObject,
  getCollectDescendants,
  getLightOrigin,
  normalizeLightConfig,
  syncTextObjectAutoName,
} from '../core/objectManager.js';
import {
  getEffectiveObjectLock,
  getLayerDescendantIds,
  getLayerMap,
  isObjectCanvasSelectable,
} from '../layers/layerEngine.js';
import { analyzeKnifeOperation, executeKnifeCut } from '../geometry/knifeEngine.js';
import {
  analyzeObjectCutterOperation,
  canBeCutterObject,
  extractCutterWorldShape,
  OBJECT_CUTTER_DEFAULT_CONFIG,
  worldLoopsToSvgPath,
} from '../geometry/objectCutterEngine.js';
import {
  SHAPE_BUILDER_DEFAULT_CONFIG,
  applyShapeBuilderAction,
  collectRegionsAlongStroke,
  findShapeBuilderRegionAtPoint,
} from '../geometry/shapeBuilderEngine.js';
import {
  BLEND_DEFAULT_CONFIG,
  canObjectBeBlended,
  computeBlendPreview,
  projectPointOntoSpineArc,
} from '../geometry/blendEngine.js';
import {
  attachLiveSymmetryPair,
  computeLivePartnerTransformEntries,
  getActiveSymmetryAxis,
  getSymmetryHandlesWorld,
  getSymmetryReflectionSvgTransform,
  isLiveSymmetryDrawingActive,
  isSymmetryVisible,
  normalizeSymmetrySession,
  syncLiveSymmetryPairsInDoc,
} from '../geometry/symmetryEngine.js';
import {
  ENVELOPE_DEFAULT_CONFIG,
  canObjectBeEnveloped,
  createDefaultCornerPoints,
  createDefaultMeshPoints,
} from '../geometry/envelopeDistortEngine.js';
import { resolveAnnotationPosition } from '../collab/annotationEngine.js';
import { clamp, getMultiSelectionBBox, getObjectBBox } from '../geometry/math.js';
import {
  applyAffineToPoint,
  canObjectUseLiquidGlass,
  computeCumulativeWorldMatrix,
  computeGlassThermalState,
  computeObjectLocalTightBox,
  createLiquidGlassFromPreset,
  formatSvgMatrix,
  hasActiveLiquidGlass,
  invertAffineMatrix,
  multiplyAffine,
  normalizeLiquidGlassConfig,
} from '../geometry/liquidGlassEngine.js';
import {
  applyWaterDropHandleDrag,
  canObjectUseWaterDrop,
  computeWaterDropHandles,
  createWaterDropFromPreset,
  hasActiveWaterDrop,
} from '../geometry/waterDropEngine.js';
import {
  DEFAULT_COMPASS_CONFIG,
  buildCompassDraftObjects,
  hitTestCompassPart,
  normalizeAngleDeg,
  normalizeCompassConfig,
  snapCompassAngle,
} from '../geometry/compassEngine.js';
import { renderCompassOverlay } from './compassOverlay.js';
import {
  DEFAULT_DIMENSION_TOOL_CONFIG,
  createDimensionObject,
  extractCircleOrArcInfo,
  findClosestDimensionReference,
  findClosestVectorSegment,
  resolveDimensionGeometry,
} from '../geometry/dimensionEngine.js';
import { buildDimensionDomNode } from './dimensionRenderer.js';
import { analyzeLassoSelection, LASSO_DEFAULT_CONFIG, lassoClickSelect } from '../tools/lassoEngine.js';
import {
  DEFAULT_ARTBOARD_CONFIG,
  createArtboardInDoc,
  duplicateArtboardInDoc,
  resizeArtboardRectInDoc,
} from '../document/artboardEngine.js';
import {
  addVertexAtEndpoints,
  applyCornerStyle,
  bendSegmentAtPointWorld,
  cycleVertexType,
  getSelectedCornerAnchorIds,
  inspectPathCorners,
  insertVertexOnSegment,
  localToWorld,
  moveSegmentsWorld,
  moveVertexHandleWorld,
  normalizePathObjectWorld,
  removeVertices,
  resolveCornerIdSet,
  revertCornersToOriginal,
  transformSegment,
  worldToLocal,
} from '../geometry/nodeEngine.js';
import {
  computePinchTransform,
  computeZoomAroundPoint,
  MAX_ZOOM,
  MIN_ZOOM,
} from '../geometry/zoomEngine.js';
import { simplifyAnchors } from '../geometry/pathOps.js';
import { anchorsToSvgPath, applySubpathsToObject, getSubpaths, pathObjectToSvgPath, shapeToAnchors, subpathsToSvgPath } from '../geometry/pathParser.js';
import {
  buildBristleSubpaths,
  buildCalligraphyOutlineAnchors,
  buildVectorResultFromBrushSession,
  createBrushSession,
  mirrorBrushSubpaths,
  resolveBrushConfig,
} from '../tools/brushEngine.js';
import {
  computeArtboardSnap,
  computeMagneticPointSnap,
  computeObjectMoveSnap,
  computeResizeSnap,
  computeRotateSnap,
  normalizeGridConfig,
  normalizeSnapConfig,
  SpatialSnapCache,
} from '../geometry/snap.js';
import {
  deleteRangeInRuns,
  extractRunsSlice,
  normalizeTextConfig,
  replaceRangeInRuns,
} from '../typography/richTextEngine.js';
import { fitTextObjectBounds, getSelectionGeometry, hitTestTextPosition, layoutTextBox, scaleTextObjectMetrics } from '../typography/textRenderer.js';
import {
  createCompositeSampler,
  createPrecisionLoupeOverlay,
  findTopObjectAtWorldPoint,
  inspectVectorObjectAtClientPoint,
  normalizeSampleKernel,
} from '../color/eyedropperEngine.js';
import { formatHex } from '../color/colorEngine.js';
import { projectCursorOntoSegment, renderNodeEditingOverlay, renderSnapVisuals } from './nodeOverlay.js';
import { buildSvgObjectNode, computeObjectTransformString } from './svgObjectNode.js';
import { DEFAULT_GLASS_HEAT_TOOL_CONFIG, DEFAULT_LIGHT_TOOL_CONFIG, resolvePenConfig } from '../tools/toolManager.js';
import {
  computeEffectiveLightRgb,
  detectHostEmitterForLight,
  extractArtboardObstacles,
  isLightingExemptObject,
  rgbToHex,
} from '../geometry/lighting2dEngine.js';
import { getLightingDomMetaMap, getVisibleLightsForArtboard, renderArtboardLightingDom } from './lightingSvgComposer.js';
import { refreshLiquidGlassLightOverlayDom } from './liquidGlassSvgComposer.js';
import { LiquidGlassRendererManager } from './liquidGlassRendererManager.js';
import { computeGlassBorderOccluderMap } from './liquidGlassSharedBackdrop.js';
import {
  extractWorldContours,
  findClosestContourHit,
  traceContourBetweenHits,
} from '../geometry/curveAdaptEngine.js';
import { findLivePenVertexConnectionTarget } from '../geometry/objectConnectNN.js';

export function createSvgCanvas(callbacks) {
  let state = {
    doc: null,
    activeTool: 'select',
    nodeMode: 'selectVertex',
    removalMode: 'connect',
    endpointTarget: 'end',
    preserveTangent: true,
    cornerStyle: 'round',
    cornerRadius: 14,
    cornerMultiSelect: false,
    zoomMode: 'in',
    optPreviewObj: null,
    selectedIds: [],
    selectedVertexIds: [],
    activeVertexId: null,
    selectedSegmentKeys: [],
    isolatedGroupId: null,
    isolatedItem: null,
    zoom: 1,
    pan: { x: 40, y: 40 },
    isTouchLayout: false,
    textEdit: null, // { textId, anchor, focus, pendingStyle }
    knifeConfig: {
      drawMode: 'free', // 'free' | 'straight' | 'multipoint'
      targetMode: 'through', // 'selected' | 'visibleFront' | 'topmost' | 'through'
      ignoreLocked: true,
      showPreview: true,
      multiCutPreview: false,
    },
    objectCutterConfig: { ...OBJECT_CUTTER_DEFAULT_CONFIG },
    objectCutterSession: null, // { cutterId, pickMode, liveOverrides: { transforms, objects } }
    shapeBuilderConfig: { ...SHAPE_BUILDER_DEFAULT_CONFIG },
    shapeBuilderAnalysis: null,
    blendConfig: { ...BLEND_DEFAULT_CONFIG },
    blendPreview: null,
    envelopeConfig: { ...ENVELOPE_DEFAULT_CONFIG },
    envelopePreview: null,
    annotations: [],
    showAnnotations: true,
    eyedropperConfig: {
      captureMode: 'visible',
      sampleSize: 5,
      loupeZoom: 8,
      smartProperty: 'auto',
      applyTarget: 'fill',
    },
    lassoConfig: { ...LASSO_DEFAULT_CONFIG },
    lightToolConfig: { ...DEFAULT_LIGHT_TOOL_CONFIG },
    glassHeatConfig: { ...DEFAULT_GLASS_HEAT_TOOL_CONFIG },
    liquidGlassRenderer: 'auto',
    waterDropShowHandles: true,
    compassConfig: { ...DEFAULT_COMPASS_CONFIG },
    dimensionConfig: { ...DEFAULT_DIMENSION_TOOL_CONFIG },
    oopPreview: null,
    symmetryActiveHandle: null,
    artboardConfig: { ...DEFAULT_ARTBOARD_CONFIG },
  };

  const PASSTHROUGH_TOOLS = new Set([
    'hand',
    'zoom',
    'knife',
    'eyedropper',
    'light2d',
    'glassHeat',
    'lasso',
    'pen',
    'segmentPen',
    'pencil',
    'rect',
    'roundedRect',
    'ellipse',
    'circle',
    'polygon',
    'star',
    'line',
    'compass',
    'artboard',
    'pathEraser',
    'livePaint',
    'widthTool',
    'dimension',
    'symmetry',
  ]);

  let drag = { kind: 'none' };
  let activeInteractionTag = null;
  let snapGuides = [];
  let snapIndicators = [];
  let lastMagneticSnap = null;
  let lastBoxSnap = null;
  let snappedVertexId = null;
  let hoverSegmentInfo = null;
  let hoverEmitterCandidateId = null;
  let glassHeatCursor = null; // { worldPt, hoverObjId, currentTemp }
  let pathEraserOverlay = null; // { cursorPt, points, radius, hardness, mode, affectedIds, isDragging }
  let livePaintPreviewCells = []; // [{ id, d, fill, cx, cy }]
  let widthToolOverlay = null; // { spineD, handles, hoverPoint, selectedIndex, activeIndex, dragKind, readOut }
  let neuralShapeOverlay = null; // { mode: 'similarity'|'scan', reference, matches, items }
  let compassHoverPart = null;
  let compassSweepPreview = null;
  let dimPending = null; // { mode, stage, startRef, endRef, vertexRef, segA }
  let dimHoverWorld = null;
  let dimHoverSnap = null;
  let endpointDragPreview = null;
  let cornerDragInfo = null;
  let spacePressed = false;
  let penAnchors = [];
  let penCursor = null;
  let penHoverContourHit = null;
  let penHoverVertexBridge = null;
  let penFlipArc = false;
  let penDraggingHandle = false;
  let penRepositionLast = false;
  let penSegmentDragActive = false;
  let pendingPenTouch = null;
  let penPreGestureSnapshot = null;
  let pinchCooldownUntil = 0;
  let wheelZoomUntil = 0;
  let pinchUsedInSequence = false;
  let pencilCursorWorld = null;
  let cachedContoursDoc = null;
  let cachedContoursList = [];
  const activePointers = new Map();
  let pinchStart = null;
  let ignoreSinglePointerUntilZero = false;

  // Knife Tool interactive state
  let knifeStagedStrokes = [];
  let knifeActiveStroke = [];
  let knifeCursorWorld = null;
  let knifeLastAnalysis = null;

  // Object Cutter real-time preview cache
  let objectCutterLastAnalysis = null;
  let objectCutterPreviewAt = 0;

  // Shape Builder hover/drag state
  let sbHoverRegionId = null;
  let sbDragRegionIds = [];
  let sbDragStroke = [];
  let sbDragAlt = false;

  // Eyedropper precision state
  let eyedropperCursor = null; // { clientX, clientY, worldPt, isTouch, cellWorldSize, centerWorld, altKey }
  let lassoLiveAnalysis = null;

  // Selective SVG node cache + full DOM node index (including nested group children)
  const objectCache = new Map();
  const renderedNodes = new Map(); // objId -> { node, parentId, dimmed }
  const snapCache = new SpatialSnapCache(140);
  let cachedDocRef = null;
  let lastRulerKey = '';
  let lastLayerRenderKey = null;
  let lastArtboardRenderKey = null;
  let lastGridRenderKey = null;
  let layersForceDirty = true;
  let zoomSettleTimer = null;
  let wheelRafId = null;
  let pendingWheelZoomFactor = 1;
  let pendingWheelZoomPt = null;
  let pendingWheelPanDx = 0;
  let pendingWheelPanDy = 0;

  // Real-time RAF coalescing state (never mutates or deep-clones doc per pointermove)
  const liveTransforms = new Map(); // objId -> transform override
  const liveObjects = new Map(); // objId -> full object override
  let liveArtboards = null; // temporary artboards array during artboard drag/resize
  let rafId = null;
  let pendingMoveEvent = null;

  const root = el('div', { className: 'canvas-stage' });
  const compositeSampler = createCompositeSampler();
  const loupeOverlay = createPrecisionLoupeOverlay(root);
  const rulerH = el('div', { className: 'ruler-h' });
  const rulerV = el('div', { className: 'ruler-v' });
  const rulerCorner = el('div', { className: 'ruler-corner font-mono-num' }, 'px');
  const floatingArea = el('div');

  const svg = svgEl('svg', {
    style: { position: 'absolute', display: 'block', touchAction: 'none', zIndex: '1' },
  });
  const worldG = svgEl('g');
  const artboardsG = svgEl('g');
  const layersG = svgEl('g');
  const livePaintG = svgEl('g', { 'data-live-paint-root': 'true', style: { pointerEvents: 'none' } });
  const lightingG = svgEl('g', { 'data-lighting-root': 'true', style: { pointerEvents: 'none' } });

  // Multi-backend Liquid Glass GPU/Canvas2D compositing layer (transparent outside glass shapes)
  const lgGpuCanvasInit = document.createElement('canvas');
  lgGpuCanvasInit.className = 'lg-gpu-canvas';
  lgGpuCanvasInit.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;display:none;pointer-events:none;z-index:2;';

  // Upper crisp vector plane for non-glass objects stacked strictly ABOVE the highest Liquid Glass object
  const upperSvg = svgEl('svg', {
    style: { position: 'absolute', display: 'block', pointerEvents: 'none', zIndex: '3' },
  });
  const upperDefs = svgEl('defs');
  const upperWorldG = svgEl('g');
  const upperLayersG = svgEl('g');
  upperWorldG.appendChild(upperLayersG);
  upperSvg.appendChild(upperDefs);
  upperSvg.appendChild(upperWorldG);

  // Interactive overlay plane kept crisp above GPU glass & upper vectors; empty regions pass through to svg
  const overlaySvg = svgEl('svg', {
    style: { position: 'absolute', display: 'block', pointerEvents: 'none', zIndex: '4' },
  });
  const overlayWorldG = svgEl('g');
  const gridG = svgEl('g', { style: { pointerEvents: 'none' } });
  const symmetryG = svgEl('g', { style: { pointerEvents: 'none' } });
  const guidesG = svgEl('g');
  const snapG = svgEl('g', { style: { pointerEvents: 'none' } });
  const previewG = svgEl('g', { style: { pointerEvents: 'none' } });
  const overlayG = svgEl('g', { style: { pointerEvents: 'auto' } });

  let lastGpuLightSig = '';
  let lastGpuLayerBox = { left: '0px', top: '0px', width: '100%', height: '100%' };
  let lastGpuHasGlass = false;
  let lastUpperOccSig = '';
  let backdropLiveRafId = null;
  let pendingBackdropLive = null;

  const lgRendererManager = new LiquidGlassRendererManager(lgGpuCanvasInit, () => {
    const isInteractive = Boolean(drag.kind && ['move', 'resize', 'rotate', 'skew', 'lightOrigin'].includes(drag.kind));
    drawGlassLayerNow(resolveLiveLowComplexity(isInteractive));
  });

  function resolveLiveLowComplexity(requestedLow) {
    if (!requestedLow) return false;
    if (lgRendererManager.getActiveBackend() === 'webgl2') {
      // Single-pass WebGL2 fragment shader keeps full blur, dispersion, frost, thermal glow, and caustics at 60 FPS!
      return (lgRendererManager.lastPlan?.glassEntries?.length || 0) > 20;
    }
    return true;
  }

  function cancelBackdropLiveRefresh() {
    if (backdropLiveRafId !== null) {
      window.cancelAnimationFrame(backdropLiveRafId);
      backdropLiveRafId = null;
    }
    pendingBackdropLive = null;
  }

  function scheduleBackdropLiveRefresh({ docProxy, includeBottom = true, includeBands = true, touchedRootIds = null }) {
    if (!lgRendererManager.isGpuOrCanvasActive() || !lastGpuHasGlass) return;
    if (!pendingBackdropLive) {
      pendingBackdropLive = {
        docProxy,
        includeBottom,
        includeBands,
        touchedRootIds: touchedRootIds ? new Set(touchedRootIds) : null,
      };
    } else {
      pendingBackdropLive.docProxy = docProxy;
      pendingBackdropLive.includeBottom = pendingBackdropLive.includeBottom || includeBottom;
      pendingBackdropLive.includeBands = pendingBackdropLive.includeBands || includeBands;
      if (touchedRootIds === null || pendingBackdropLive.touchedRootIds === null) {
        pendingBackdropLive.touchedRootIds = null;
      } else {
        touchedRootIds.forEach((id) => pendingBackdropLive.touchedRootIds.add(id));
      }
    }
    if (backdropLiveRafId !== null) return;
    backdropLiveRafId = window.requestAnimationFrame(() => {
      backdropLiveRafId = null;
      const req = pendingBackdropLive;
      pendingBackdropLive = null;
      if (!req || !lgRendererManager.isGpuOrCanvasActive() || !lastGpuHasGlass) return;
      const base = req.docProxy || (state.doc ? buildLiveDocProxy(state.doc) : null);
      if (!base) return;
      const artboardsList = liveArtboards || base.artboards || [];
      lgRendererManager.refreshBackdropLive({
        doc: base,
        artboards: artboardsList,
        layersG,
        lightingG,
        touchedRootIds: req.touchedRootIds,
        includeBottom: req.includeBottom,
        includeBands: req.includeBands,
      });
    });
  }

  function applyLayerBoxToEl(node, box) {
    if (!node) return;
    node.style.left = box.left;
    node.style.top = box.top;
    node.style.width = box.width;
    node.style.height = box.height;
  }

  function syncLayerBoxGeometry(left, top, width, height) {
    lastGpuLayerBox = { left, top, width, height };
    applyLayerBoxToEl(svg, lastGpuLayerBox);
    applyLayerBoxToEl(lgRendererManager.getCanvasElement(), lastGpuLayerBox);
    applyLayerBoxToEl(upperSvg, lastGpuLayerBox);
    applyLayerBoxToEl(overlaySvg, lastGpuLayerBox);
  }

  function syncWorldLayerTransforms() {
    const tr = `translate(${state.pan.x}, ${state.pan.y}) scale(${state.zoom})`;
    worldG.setAttribute('transform', tr);
    upperWorldG.setAttribute('transform', tr);
    overlayWorldG.setAttribute('transform', tr);
  }

  function syncUpperObjectsMirror(plan, doc) {
    // Restore any previously hidden inline crisp overlays in layersG before rebuilding mirror
    layersG.querySelectorAll('[data-lg-crisp-overlay]').forEach((elNode) => {
      elNode.style.visibility = '';
    });
    if (upperDefs.childNodes.length > 0) upperDefs.replaceChildren();
    if (!plan || !plan.hasGlass || !lgRendererManager.isGpuOrCanvasActive()) {
      lastUpperOccSig = '';
      if (upperLayersG.childNodes.length > 0) upperLayersG.replaceChildren();
      return;
    }
    const topIds = plan.topIds || new Set();
    const glassIds = plan.glassIds || new Set();
    if (topIds.size === 0 && glassIds.size === 0) {
      lastUpperOccSig = '';
      if (upperLayersG.childNodes.length > 0) upperLayersG.replaceChildren();
      return;
    }

    const { occMap, sig: occSig } = computeGlassBorderOccluderMap(plan, doc);
    lastUpperOccSig = occSig;

    // Generous world-space mask bounds so moving back glass never clips against mask edges
    const computeSceneMaskBounds = () => {
      let minX = -2000;
      let minY = -2000;
      let maxX = 4000;
      let maxY = 4000;
      (doc.artboards || []).forEach((a) => {
        minX = Math.min(minX, (a.x || 0) - 2000);
        minY = Math.min(minY, (a.y || 0) - 2000);
        maxX = Math.max(maxX, (a.x || 0) + (a.width || 800) + 2000);
        maxY = Math.max(maxY, (a.y || 0) + (a.height || 600) + 2000);
      });
      (plan.glassEntries || []).forEach((ge) => {
        if (!ge?.worldBounds) return;
        minX = Math.min(minX, ge.worldBounds.minX - 2000);
        minY = Math.min(minY, ge.worldBounds.minY - 2000);
        maxX = Math.max(maxX, ge.worldBounds.maxX + 2000);
        maxY = Math.max(maxY, ge.worldBounds.maxY + 2000);
      });
      return { x: minX, y: minY, width: Math.max(1000, maxX - minX), height: Math.max(1000, maxY - minY) };
    };

    const forceBlackSilhouette = (elCur, isGlass = true) => {
      if (!elCur || elCur.nodeType !== 1) return;
      const tag = (elCur.tagName || '').toLowerCase();
      if (tag === 'defs') {
        elCur.remove();
        return;
      }
      elCur.removeAttribute('id');
      elCur.removeAttribute('data-obj-id');
      elCur.removeAttribute('filter');
      elCur.removeAttribute('data-lg-crisp-overlay');
      if (['path', 'rect', 'circle', 'ellipse', 'polygon', 'polyline', 'text', 'image'].includes(tag)) {
        const origFill = elCur.getAttribute('fill');
        const origStroke = elCur.getAttribute('stroke');
        if (isGlass || tag === 'image' || origFill !== 'none') {
          elCur.setAttribute('fill', '#000000');
          elCur.setAttribute('fill-opacity', '1');
        }
        if (isGlass) {
          elCur.setAttribute('stroke', 'none');
        } else if (origStroke && origStroke !== 'none') {
          elCur.setAttribute('stroke', '#000000');
          elCur.setAttribute('stroke-opacity', '1');
        }
        elCur.setAttribute('opacity', '1');
        elCur.style.visibility = 'visible';
        elCur.style.filter = 'none';
      } else {
        elCur.setAttribute('opacity', '1');
      }
      for (let i = elCur.childNodes.length - 1; i >= 0; i--) {
        forceBlackSilhouette(elCur.childNodes[i], isGlass);
      }
    };

    const maskBounds = occMap.size > 0 ? computeSceneMaskBounds() : null;
    const defsFrag = document.createDocumentFragment();

    const buildOccluderMaskDef = (maskId, occluders) => {
      const maskEl = svgEl('mask', {
        id: maskId,
        maskUnits: 'userSpaceOnUse',
        x: maskBounds.x,
        y: maskBounds.y,
        width: maskBounds.width,
        height: maskBounds.height,
        style: { maskType: 'luminance' },
      });
      maskEl.appendChild(svgEl('rect', {
        x: maskBounds.x,
        y: maskBounds.y,
        width: maskBounds.width,
        height: maskBounds.height,
        fill: '#FFFFFF',
      }));

      occluders.forEach(({ id: occId, kind }) => {
        const occObj = doc.objects?.[occId];
        const occDomNode = renderedNodes.get(occId)?.node;
        if (!occObj || !occDomNode) return;

        if (kind === 'glass') {
          const directFlat = layersG.querySelector(`#sc_lgflat_${occId}`);
          const flatCandidates = directFlat
            ? [{ flatEl: directFlat, targetObj: occObj }]
            : Array.from(occDomNode.querySelectorAll('[id^="sc_lgflat_"]')).map((fEl) => {
                const subId = fEl.getAttribute('id').replace(/^sc_lgflat_/, '');
                return { flatEl: fEl, targetObj: doc.objects?.[subId] || null };
              }).filter((item) => item.targetObj);

          flatCandidates.forEach(({ flatEl, targetObj }) => {
            const worldMat = computeCumulativeWorldMatrix(targetObj, doc, 0, 0);
            const occWrap = svgEl('g', {
              'data-lg-world-occ-for': targetObj.id,
              transform: formatSvgMatrix(worldMat, 4),
              fill: '#000000',
            });
            const flatClone = flatEl.cloneNode(true);
            flatClone.removeAttribute('transform');
            forceBlackSilhouette(flatClone);
            occWrap.appendChild(flatClone);
            maskEl.appendChild(occWrap);
          });
        } else {
          const worldMat = computeCumulativeWorldMatrix(occObj, doc, 0, 0);
          const occWrap = svgEl('g', {
            'data-lg-world-occ-for': occObj.id,
            transform: formatSvgMatrix(worldMat, 4),
            fill: '#000000',
          });
          const clone = occDomNode.cloneNode(true);
          clone.removeAttribute('transform');
          forceBlackSilhouette(clone, false);
          occWrap.appendChild(clone);
          maskEl.appendChild(occWrap);
        }
      });

      defsFrag.appendChild(maskEl);
    };

    const extractCrispOverlayClone = (node, rootId) => {
      const overlayList = node.querySelectorAll('[data-lg-crisp-overlay]');
      if (!overlayList || overlayList.length === 0) return null;
      const mirrorRoot = svgEl('g', {
        'data-lg-mirror-for': rootId,
        transform: node.getAttribute('transform') || undefined,
        opacity: node.getAttribute('opacity') || undefined,
        style: { pointerEvents: 'none' },
      });
      const cloneNode = node.cloneNode(true);
      const pruneToOverlays = (elCur) => {
        if (!elCur || elCur.nodeType !== 1) return false;
        if (elCur.hasAttribute('data-lg-crisp-overlay')) {
          elCur.style.visibility = 'visible';
          return true;
        }
        elCur.removeAttribute('id');
        elCur.removeAttribute('data-obj-id');
        let keep = false;
        for (let i = elCur.childNodes.length - 1; i >= 0; i--) {
          const ch = elCur.childNodes[i];
          if (!pruneToOverlays(ch)) {
            elCur.removeChild(ch);
          } else {
            keep = true;
          }
        }
        return keep;
      };
      if (!pruneToOverlays(cloneNode)) return null;
      // Hide inline copies in layersG so borders/strokes never double-render underneath lgGpuCanvas
      overlayList.forEach((ov) => {
        ov.style.visibility = 'hidden';
      });
      cloneNode.removeAttribute('transform');
      cloneNode.removeAttribute('opacity');
      while (cloneNode.firstChild) mirrorRoot.appendChild(cloneNode.firstChild);
      return mirrorRoot;
    };

    const layerMap = getLayerMap(doc);
    const frag = document.createDocumentFragment();
    const visit = (layer) => {
      if (!layer || !layer.visible) return null;
      const g = svgEl('g', {
        opacity: layer.layerRole === 'template' ? Math.min(layer.opacity ?? 1, 0.5) : (layer.opacity ?? 1),
        style: layer.blendMode && layer.blendMode !== 'normal' ? { mixBlendMode: layer.blendMode, pointerEvents: 'none' } : { pointerEvents: 'none' },
      });
      let hasChild = false;
      (layer.objectIds || []).forEach((oid) => {
        const entry = renderedNodes.get(oid);
        if (!entry?.node) return;
        if (topIds.has(oid)) {
          const clone = entry.node.cloneNode(true);
          clone.setAttribute('data-lg-mirror-for', oid);
          clone.removeAttribute('id');
          clone.querySelectorAll?.('[id]').forEach((elWithId) => {
            const idVal = elWithId.getAttribute('id');
            if (idVal && (idVal.startsWith('sc_obj_') || idVal.startsWith('sc_lgflat_'))) {
              elWithId.removeAttribute('id');
            }
          });
          g.appendChild(clone);
          hasChild = true;
        } else if (glassIds.has(oid)) {
          const crispMirror = extractCrispOverlayClone(entry.node, oid);
          if (crispMirror) {
            const occluders = occMap.get(oid);
            if (occluders && occluders.length > 0) {
              const maskId = `lg_occ_${oid}`;
              buildOccluderMaskDef(maskId, occluders);
              // Keep mask wrapper untransformed in world space so moving back glass slides cleanly under front cutout!
              const maskedWrap = svgEl('g', {
                mask: `url(#${maskId})`,
                style: { pointerEvents: 'none' },
              });
              maskedWrap.appendChild(crispMirror);
              g.appendChild(maskedWrap);
            } else {
              g.appendChild(crispMirror);
            }
            hasChild = true;
          }
        }
      });
      (layer.childLayerIds || []).forEach((cid) => {
        const sub = visit(layerMap.get(cid));
        if (sub) {
          g.appendChild(sub);
          hasChild = true;
        }
      });
      return hasChild ? g : null;
    };
    (doc.layers || []).filter((l) => !l.parentLayerId).forEach((l) => {
      const node = visit(l);
      if (node) frag.appendChild(node);
    });
    if (defsFrag.childNodes.length > 0) upperDefs.appendChild(defsFrag);
    upperLayersG.replaceChildren(frag);
  }

  function drawGlassLayerNow(lowComplexity = false) {
    if (!lgRendererManager.isGpuOrCanvasActive() || !lastGpuHasGlass || !state.doc) return;
    const docForDraw =
      liveTransforms.size > 0 || liveObjects.size > 0 || liveArtboards
        ? buildLiveDocProxy(state.doc)
        : state.doc;
    const vp = getViewportSize();
    const activeCanvas = lgRendererManager.getCanvasElement();
    if (activeCanvas) {
      applyLayerBoxToEl(activeCanvas, lastGpuLayerBox);
    }
    lgRendererManager.drawFrame({
      doc: docForDraw,
      viewportW: vp.width,
      viewportH: vp.height,
      pan: state.pan,
      zoom: state.zoom,
      lowComplexity: resolveLiveLowComplexity(lowComplexity),
      canvasBgColor: '#0C0E14',
    });
  }

  function refreshGpuGlassAfterLiveChange(docProxy, changedIds = null, lowComplexity = true) {
    if (!lgRendererManager.isGpuOrCanvasActive() || !lastGpuHasGlass) return;
    if (!docProxy) return;
    const prevPlan = lgRendererManager.lastPlan;
    const artboardsList = liveArtboards || docProxy.artboards || [];
    lgRendererManager.updateLivePlan(docProxy, artboardsList);
    const nextPlan = lgRendererManager.lastPlan;

    // Only rebuild upperLayersG DOM mirror if Z-layer membership changed (pure transform moves are already mirrored by applyLiveNodeTransform!)
    const setsEqual = (a, b) => {
      if (a === b) return true;
      if (!a || !b || a.size !== b.size) return false;
      for (const v of a) if (!b.has(v)) return false;
      return true;
    };
    const { sig: nextOccSig } = computeGlassBorderOccluderMap(nextPlan, docProxy);
    const mirrorChanged =
      !setsEqual(prevPlan?.topIds, nextPlan?.topIds) ||
      !setsEqual(prevPlan?.glassIds, nextPlan?.glassIds) ||
      nextOccSig !== lastUpperOccSig;
    if (mirrorChanged) {
      syncUpperObjectsMirror(nextPlan, docProxy);
    }

    if (changedIds && changedIds.size > 0 && nextPlan?.hasGlass) {
      let includeBottom = false;
      let includeBands = false;
      const bandTouchedRoots = new Set();
      changedIds.forEach((id) => {
        const o = docProxy.objects?.[id];
        if (!o) return;
        const rootId = getRootAncestorId(id, docProxy);
        if (o.kind === 'light') {
          if (!isDeferredLightMoveDrag(drag, docProxy)) {
            includeBottom = true;
          }
          return;
        }
        if (hasLiquidGlassInSubtree(docProxy.objects?.[rootId] || o, docProxy)) return;
        if (nextPlan.bottomIds?.has(rootId) || prevPlan?.bottomIds?.has(rootId)) {
          includeBottom = true;
        }
        if (nextPlan.middleNonGlassIds?.has(rootId) || prevPlan?.middleNonGlassIds?.has(rootId)) {
          includeBands = true;
          bandTouchedRoots.add(rootId);
        }
      });
      if (includeBottom || includeBands) {
        scheduleBackdropLiveRefresh({
          docProxy,
          includeBottom,
          includeBands,
          touchedRootIds: bandTouchedRoots.size > 0 ? bandTouchedRoots : null,
        });
      }
    }

    drawGlassLayerNow(lowComplexity);
  }

  // Direct Canvas Inline Text Editing bridge
  let typingDirty = false;
  let typingUndoTimer = null;
  let lastSyncedTextVal = '';
  let syncingTextarea = false;
  let richClipboardRuns = null;
  let richClipboardPlain = '';

  const textInputEl = el('textarea', {
    className: 'canvas-inline-text-input',
    'aria-label': 'Edição direta de texto no canvas',
    autocomplete: 'off',
    autocorrect: 'off',
    autocapitalize: 'sentences',
    spellcheck: 'false',
    style: {
      position: 'absolute',
      left: '0px',
      top: '0px',
      width: '2px',
      height: '24px',
      fontSize: '16px',
      lineHeight: '1.2',
      opacity: '0',
      pointerEvents: 'none',
      border: 'none',
      outline: 'none',
      padding: '0',
      margin: '0',
      resize: 'none',
      overflow: 'hidden',
      background: 'transparent',
      color: 'transparent',
      caretColor: 'transparent',
      zIndex: '5',
    },
  });

  worldG.append(artboardsG, layersG, livePaintG, lightingG);
  svg.appendChild(worldG);
  overlayWorldG.append(gridG, symmetryG, guidesG, snapG, previewG, overlayG);
  overlaySvg.appendChild(overlayWorldG);
  root.append(rulerH, rulerV, rulerCorner, floatingArea, textInputEl, svg, lgGpuCanvasInit, upperSvg, overlaySvg);

  function findWordBoundsAt(str, offset) {
    const len = str.length;
    if (len === 0) return { start: 0, end: 0 };
    let idx = Math.max(0, Math.min(len - 1, offset));
    const isWord = (ch) => /[\p{L}\p{N}_-]/u.test(ch);
    if (!isWord(str[idx]) && idx > 0 && isWord(str[idx - 1])) idx--;
    if (!isWord(str[idx])) return { start: idx, end: Math.min(len, idx + 1) };
    let s = idx;
    while (s > 0 && isWord(str[s - 1])) s--;
    let e = idx + 1;
    while (e < len && isWord(str[e])) e++;
    return { start: s, end: e };
  }

  function computeTextDiff(oldStr, newStr) {
    if (oldStr === newStr) return null;
    let prefix = 0;
    const minLen = Math.min(oldStr.length, newStr.length);
    while (prefix < minLen && oldStr[prefix] === newStr[prefix]) prefix++;
    let suffix = 0;
    while (
      suffix < oldStr.length - prefix &&
      suffix < newStr.length - prefix &&
      oldStr[oldStr.length - 1 - suffix] === newStr[newStr.length - 1 - suffix]
    ) {
      suffix++;
    }
    return {
      start: prefix,
      deleteCount: oldStr.length - prefix - suffix,
      insertStr: newStr.slice(prefix, newStr.length - suffix),
    };
  }

  function syncTextInputFromState() {
    if (!state.textEdit || !state.doc) return;
    const obj = state.doc.objects[state.textEdit.textId];
    if (!obj || obj.kind !== 'text') return;
    normalizeTextConfig(obj.text);
    const content = obj.text.content;
    const s = Math.max(0, Math.min(content.length, Math.min(state.textEdit.anchor, state.textEdit.focus)));
    const e = Math.max(0, Math.min(content.length, Math.max(state.textEdit.anchor, state.textEdit.focus)));
    syncingTextarea = true;
    try {
      if (textInputEl.value !== content) textInputEl.value = content;
      lastSyncedTextVal = content;
      if (textInputEl.selectionStart !== s || textInputEl.selectionEnd !== e) {
        textInputEl.setSelectionRange(s, e);
      }
      // Position textarea near caret so mobile keyboard / IME anchors nicely
      const geom = getSelectionGeometry(obj.text, obj.transform.width, obj.transform.height, s, state.textEdit.focus);
      const worldCaret = localToWorld(obj, { x: geom.caret.x, y: geom.caret.top });
      const rs = getRulerSize();
      const sx = clamp(worldCaret.x * state.zoom + state.pan.x + rs, 8, Math.max(20, root.clientWidth - 20));
      const sy = clamp(worldCaret.y * state.zoom + state.pan.y + rs, 8, Math.max(20, root.clientHeight - 36));
      textInputEl.style.left = `${sx}px`;
      textInputEl.style.top = `${sy}px`;
    } finally {
      syncingTextarea = false;
    }
  }

  function focusTextInput() {
    if (!state.textEdit) return;
    syncTextInputFromState();
    try {
      textInputEl.focus({ preventScroll: true });
    } catch {
      textInputEl.focus();
    }
  }

  function flushTypingCommit() {
    if (typingUndoTimer) {
      window.clearTimeout(typingUndoTimer);
      typingUndoTimer = null;
    }
    if (typingDirty && state.doc && state.textEdit) {
      typingDirty = false;
      callbacks.onCommitDoc(cloneDeep(state.doc), 'Editar texto no canvas', {
        textEdit: { ...state.textEdit },
      });
    }
  }

  function applyRichTextEditMutation(mutator, label, commitImmediately = false) {
    if (!state.textEdit || !state.doc) return;
    const te = state.textEdit;
    const obj = state.doc.objects[te.textId];
    if (!obj || obj.kind !== 'text') return;
    const next = cloneDeep(state.doc);
    const target = next.objects[te.textId];
    const prevContent = target.text?.content ?? '';
    const nextSel = mutator(target) || { anchor: te.anchor, focus: te.focus, pendingStyle: te.pendingStyle ?? null };
    normalizeTextConfig(target.text);
    syncTextObjectAutoName(target, prevContent);
    fitTextObjectBounds(target);
    state.doc = next;
    state.textEdit = {
      textId: te.textId,
      anchor: nextSel.anchor,
      focus: nextSel.focus,
      pendingStyle: nextSel.pendingStyle ?? null,
    };
    syncTextInputFromState();
    if (commitImmediately) {
      typingDirty = false;
      if (typingUndoTimer) {
        window.clearTimeout(typingUndoTimer);
        typingUndoTimer = null;
      }
      callbacks.onTextSelectionChange?.(state.textEdit.anchor, state.textEdit.focus, state.textEdit.pendingStyle);
      callbacks.onCommitDoc(next, label, { textEdit: { ...state.textEdit } });
    } else {
      typingDirty = true;
      callbacks.onLiveDoc(next, false);
      callbacks.onTextSelectionChange?.(state.textEdit.anchor, state.textEdit.focus, state.textEdit.pendingStyle);
      if (typingUndoTimer) window.clearTimeout(typingUndoTimer);
      typingUndoTimer = window.setTimeout(() => flushTypingCommit(), 650);
    }
  }

  textInputEl.addEventListener('input', (e) => {
    if (syncingTextarea || !state.textEdit || !state.doc) return;
    if (e.isComposing) return;
    const obj = state.doc.objects[state.textEdit.textId];
    if (!obj || obj.kind !== 'text') return;
    const oldVal = lastSyncedTextVal;
    const newVal = textInputEl.value;
    const diff = computeTextDiff(oldVal, newVal);
    if (!diff) return;

    const pending = state.textEdit.pendingStyle || null;
    applyRichTextEditMutation((target) => {
      const res = replaceRangeInRuns(
        target.text,
        diff.start,
        diff.start + diff.deleteCount,
        diff.insertStr,
        diff.insertStr.length > 0 ? pending : null
      );
      const caret = res.caret;
      return { anchor: caret, focus: caret, pendingStyle: null };
    }, 'Editar texto no canvas', false);
  });

  textInputEl.addEventListener('compositionend', () => {
    if (syncingTextarea || !state.textEdit || !state.doc) return;
    const oldVal = lastSyncedTextVal;
    const newVal = textInputEl.value;
    const diff = computeTextDiff(oldVal, newVal);
    if (!diff) return;
    const pending = state.textEdit.pendingStyle || null;
    applyRichTextEditMutation((target) => {
      const res = replaceRangeInRuns(
        target.text,
        diff.start,
        diff.start + diff.deleteCount,
        diff.insertStr,
        diff.insertStr.length > 0 ? pending : null
      );
      return { anchor: res.caret, focus: res.caret, pendingStyle: null };
    }, 'Editar texto no canvas', false);
  });

  textInputEl.addEventListener('copy', (e) => {
    if (!state.textEdit || !state.doc) return;
    const obj = state.doc.objects[state.textEdit.textId];
    if (!obj || obj.kind !== 'text') return;
    const s = Math.min(state.textEdit.anchor, state.textEdit.focus);
    const eIdx = Math.max(state.textEdit.anchor, state.textEdit.focus);
    if (eIdx <= s) return;
    richClipboardRuns = extractRunsSlice(obj.text, s, eIdx);
    richClipboardPlain = obj.text.content.slice(s, eIdx);
    if (e.clipboardData) {
      e.preventDefault();
      e.clipboardData.setData('text/plain', richClipboardPlain);
    }
  });

  textInputEl.addEventListener('cut', (e) => {
    if (!state.textEdit || !state.doc) return;
    const obj = state.doc.objects[state.textEdit.textId];
    if (!obj || obj.kind !== 'text') return;
    const s = Math.min(state.textEdit.anchor, state.textEdit.focus);
    const eIdx = Math.max(state.textEdit.anchor, state.textEdit.focus);
    if (eIdx <= s) return;
    richClipboardRuns = extractRunsSlice(obj.text, s, eIdx);
    richClipboardPlain = obj.text.content.slice(s, eIdx);
    if (e.clipboardData) {
      e.preventDefault();
      e.clipboardData.setData('text/plain', richClipboardPlain);
    }
    flushTypingCommit();
    applyRichTextEditMutation((target) => {
      const res = deleteRangeInRuns(target.text, s, eIdx);
      return { anchor: res.caret, focus: res.caret, pendingStyle: null };
    }, 'Recortar trecho de texto', true);
  });

  textInputEl.addEventListener('paste', (e) => {
    if (!state.textEdit || !state.doc) return;
    const plain = e.clipboardData?.getData('text/plain') ?? '';
    if (!plain && (!richClipboardRuns || richClipboardRuns.length === 0)) return;
    e.preventDefault();
    flushTypingCommit();
    const s = Math.min(state.textEdit.anchor, state.textEdit.focus);
    const eIdx = Math.max(state.textEdit.anchor, state.textEdit.focus);
    const payload = richClipboardRuns && plain === richClipboardPlain ? richClipboardRuns : plain;
    const pending = state.textEdit.pendingStyle || null;
    applyRichTextEditMutation((target) => {
      const res = replaceRangeInRuns(target.text, s, eIdx, payload, Array.isArray(payload) ? null : pending);
      return { anchor: res.caret, focus: res.caret, pendingStyle: null };
    }, 'Colar texto', true);
  });

  textInputEl.addEventListener('keydown', (e) => {
    if (!state.textEdit || !state.doc || typeof e.key !== 'string') return;
    const mod = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();

    if (e.key === 'Escape') {
      e.preventDefault();
      flushTypingCommit();
      callbacks.onExitTextEdit?.();
      return;
    }
    if (mod && key === 'z') {
      e.preventDefault();
      flushTypingCommit();
      if (e.shiftKey) callbacks.onRedo?.();
      else callbacks.onUndo?.();
      return;
    }
    if (mod && key === 'y') {
      e.preventDefault();
      flushTypingCommit();
      callbacks.onRedo?.();
      return;
    }
    if (mod && e.shiftKey && key === 'x') {
      e.preventDefault();
      flushTypingCommit();
      callbacks.onToggleTextStyle?.('strikethrough');
      return;
    }
    if (mod && e.shiftKey && key === 'c') {
      e.preventDefault();
      flushTypingCommit();
      callbacks.onCopyRichFormatting?.();
      return;
    }
    if (mod && e.shiftKey && key === 'v') {
      e.preventDefault();
      flushTypingCommit();
      callbacks.onPasteRichFormatting?.();
      return;
    }
    if (mod && (e.key === '\\' || e.code === 'Backslash')) {
      e.preventDefault();
      flushTypingCommit();
      callbacks.onClearTextFormatting?.();
      return;
    }
    if (mod && e.shiftKey && (e.key === '>' || e.key === '.' || e.code === 'Period')) {
      e.preventDefault();
      flushTypingCommit();
      callbacks.onStepTextFontSize?.(2);
      return;
    }
    if (mod && e.shiftKey && (e.key === '<' || e.key === ',' || e.code === 'Comma')) {
      e.preventDefault();
      flushTypingCommit();
      callbacks.onStepTextFontSize?.(-2);
      return;
    }
    if (e.altKey && !mod && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault();
      flushTypingCommit();
      callbacks.onNudgeTextBaseline?.(e.key === 'ArrowUp' ? 1 : -1);
      return;
    }
    if (mod && key === 'b') {
      e.preventDefault();
      flushTypingCommit();
      callbacks.onToggleTextStyle?.('bold');
      return;
    }
    if (mod && key === 'i') {
      e.preventDefault();
      flushTypingCommit();
      callbacks.onToggleTextStyle?.('italic');
      return;
    }
    if (mod && key === 'u') {
      e.preventDefault();
      flushTypingCommit();
      callbacks.onToggleTextStyle?.('underline');
      return;
    }
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      const obj = state.doc.objects[state.textEdit.textId];
      if (!obj || obj.kind !== 'text') return;
      e.preventDefault();
      const geom = getSelectionGeometry(obj.text, obj.transform.width, obj.transform.height, state.textEdit.anchor, state.textEdit.focus);
      const curLine = geom.lines[geom.caret.lineIndex];
      const targetLineIdx = e.key === 'ArrowUp' ? geom.caret.lineIndex - 1 : geom.caret.lineIndex + 1;
      let nextOffset = state.textEdit.focus;
      if (targetLineIdx >= 0 && targetLineIdx < geom.lines.length) {
        const targetLine = geom.lines[targetLineIdx];
        const hit = hitTestTextPosition(obj.text, obj.transform.width, obj.transform.height, geom.caret.x, targetLine.y);
        nextOffset = hit.offset;
      } else if (curLine) {
        nextOffset = e.key === 'ArrowUp' ? 0 : obj.text.content.length;
      }
      const nextAnchor = e.shiftKey ? state.textEdit.anchor : nextOffset;
      callbacks.onTextSelectionChange?.(nextAnchor, nextOffset, null);
      return;
    }

    if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key) || (mod && key === 'a')) {
      window.setTimeout(() => {
        if (!state.textEdit) return;
        const s = textInputEl.selectionStart ?? 0;
        const eIdx = textInputEl.selectionEnd ?? s;
        const dirForward = e.key === 'ArrowRight' || e.key === 'End' || (mod && key === 'a');
        let anchor = s;
        let focus = eIdx;
        if (e.shiftKey && state.textEdit) {
          anchor = state.textEdit.anchor;
          focus = anchor === s ? eIdx : s;
        } else if (!dirForward) {
          anchor = s;
          focus = s;
        }
        callbacks.onTextSelectionChange?.(anchor, focus, null);
      }, 0);
    }
  });

  function capturePointer(e) {
    try {
      if (e && typeof e.pointerId === 'number' && svg.setPointerCapture) {
        svg.setPointerCapture(e.pointerId);
      }
    } catch {
      // Ignore synthetic events without active pointer
    }
  }

  function releasePointer(e) {
    try {
      if (e && typeof e.pointerId === 'number' && svg.hasPointerCapture?.(e.pointerId)) {
        svg.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore
    }
  }

  function getEffectiveObj(id, doc = state.doc) {
    if (liveObjects.has(id)) return liveObjects.get(id);
    const base = doc?.objects?.[id];
    if (!base) return null;
    if (liveTransforms.has(id)) {
      return { ...base, transform: liveTransforms.get(id) };
    }
    return base;
  }

  function getSnapCache(doc = state.doc, toolId = state.activeTool) {
    if (!doc) return null;
    const cfg = normalizeSnapConfig(doc.snap, toolId);
    snapCache.ensureBuilt(doc, cfg);
    return snapCache;
  }

  function getSpatialIndex(doc = state.doc, toolId = state.activeTool) {
    return getSnapCache(doc, toolId)?.nodeIndex || null;
  }

  function getRulerSize() {
    if (!state.doc?.showRulers) return 0;
    return state.isTouchLayout ? 18 : 22;
  }

  function clientToSvgScreen(clientX, clientY) {
    const rect = svg.getBoundingClientRect();
    return {
      x: clientX - rect.left,
      y: clientY - rect.top,
    };
  }

  function getViewportSize() {
    const rect = svg.getBoundingClientRect();
    return {
      width: Math.max(120, rect.width || svg.clientWidth || root.clientWidth || 800),
      height: Math.max(120, rect.height || svg.clientHeight || root.clientHeight || 600),
    };
  }

  function clientToWorld(clientX, clientY) {
    try {
      const ctm = worldG.getScreenCTM?.();
      if (ctm && typeof DOMPoint !== 'undefined' && Math.abs(ctm.a * ctm.d - ctm.b * ctm.c) > 1e-6) {
        const pt = new DOMPoint(clientX, clientY).matrixTransform(ctm.inverse());
        if (Number.isFinite(pt.x) && Number.isFinite(pt.y)) {
          return { x: pt.x, y: pt.y };
        }
      }
    } catch {
      // Fallback to manual formula
    }
    const rect = root.getBoundingClientRect();
    const rs = getRulerSize();
    const sx = clientX - rect.left - rs;
    const sy = clientY - rect.top - rs;
    return {
      x: (sx - state.pan.x) / state.zoom,
      y: (sy - state.pan.y) / state.zoom,
    };
  }

  function worldToClient(worldPt) {
    try {
      const ctm = worldG.getScreenCTM?.();
      if (ctm && typeof DOMPoint !== 'undefined') {
        const pt = new DOMPoint(worldPt.x, worldPt.y).matrixTransform(ctm);
        if (Number.isFinite(pt.x) && Number.isFinite(pt.y)) {
          return { clientX: pt.x, clientY: pt.y };
        }
      }
    } catch {
      // Fallback below
    }
    const rect = root.getBoundingClientRect();
    const rs = getRulerSize();
    return {
      clientX: rect.left + rs + worldPt.x * state.zoom + state.pan.x,
      clientY: rect.top + rs + worldPt.y * state.zoom + state.pan.y,
    };
  }

  function getActiveIsolatedItem() {
    if (state.isolatedItem) return state.isolatedItem;
    if (state.isolatedGroupId) return { kind: 'group', id: state.isolatedGroupId };
    return null;
  }

  function resolveSelectableId(id) {
    const iso = getActiveIsolatedItem();
    let curr = state.doc.objects[id];
    while (curr && curr.parentId) {
      if (iso && iso.kind === 'group' && curr.parentId === iso.id) return curr.id;
      if (iso && iso.kind === 'object' && curr.id === iso.id) return curr.id;
      curr = state.doc.objects[curr.parentId];
    }
    return curr?.id ?? id;
  }

  function getRootAncestorId(id, doc = state.doc) {
    let curr = doc.objects[id];
    while (curr && curr.parentId && doc.objects[curr.parentId]) {
      curr = doc.objects[curr.parentId];
    }
    return curr?.id ?? id;
  }

  function indexRenderedNodesTree() {
    renderedNodes.clear();
    const doc = state.doc;
    if (!doc) return;
    const allEls = layersG.querySelectorAll('[data-obj-id]');
    allEls.forEach((node) => {
      if (node.hasAttribute('data-mask-for')) return;
      const id = node.getAttribute('data-obj-id');
      if (!id) return;
      const obj = doc.objects[id];
      const opAttr = node.getAttribute('opacity');
      const dimmed = opAttr !== null && Number(opAttr) <= 0.17 && (obj?.opacity ?? 1) > 0.2;
      renderedNodes.set(id, {
        node,
        parentId: obj?.parentId ?? null,
        dimmed,
      });
    });
  }

  function buildLiveDocProxy(baseDoc) {
    if (liveObjects.size === 0 && liveTransforms.size === 0) return baseDoc;
    const proxyObjects = { ...baseDoc.objects };
    liveTransforms.forEach((tr, id) => {
      if (proxyObjects[id]) proxyObjects[id] = { ...proxyObjects[id], transform: tr };
    });
    liveObjects.forEach((obj, id) => {
      proxyObjects[id] = obj;
    });
    return { ...baseDoc, objects: proxyObjects };
  }

  let lightingRafId = null;
  let lgLightRefreshRafId = null;
  const pendingLgLightIds = new Set();
  let pendingLgLightBaseDoc = null;

  let proceduralGen = 0;
  let proceduralRafId = null;
  let proceduralNeedsLighting = false;
  let proceduralLgQueue = [];
  let proceduralQueueDoc = null;
  let proceduralSkipOverlayIds = null;

  let liveOverrideRafId = null;
  let pendingLiveOverridePatch = null;

  function cancelLiveSelectionOverridesRaf() {
    if (liveOverrideRafId !== null) {
      window.cancelAnimationFrame(liveOverrideRafId);
      liveOverrideRafId = null;
    }
    pendingLiveOverridePatch = null;
  }

  function cancelProceduralRefinement() {
    proceduralGen++;
    if (proceduralRafId !== null) {
      window.cancelAnimationFrame(proceduralRafId);
      proceduralRafId = null;
    }
    proceduralNeedsLighting = false;
    proceduralLgQueue = [];
    proceduralQueueDoc = null;
    proceduralSkipOverlayIds = null;
  }

  function cancelLgLightRefresh() {
    if (lgLightRefreshRafId !== null) {
      window.cancelAnimationFrame(lgLightRefreshRafId);
      lgLightRefreshRafId = null;
    }
    pendingLgLightIds.clear();
    pendingLgLightBaseDoc = null;
  }

  function flushLgLightRefresh() {
    lgLightRefreshRafId = null;
    const baseDoc = pendingLgLightBaseDoc || drag.baseDoc || state.doc;
    if (!baseDoc || pendingLgLightIds.size === 0) {
      pendingLgLightIds.clear();
      pendingLgLightBaseDoc = null;
      return;
    }
    const ids = new Set(pendingLgLightIds);
    pendingLgLightIds.clear();
    pendingLgLightBaseDoc = null;
    refreshAffectedLiquidGlassNodes(ids, baseDoc);
  }

  function scheduleLgLightRefresh(changedIds, baseDoc) {
    if (!changedIds || !baseDoc) return;
    changedIds.forEach((id) => pendingLgLightIds.add(id));
    pendingLgLightBaseDoc = baseDoc;
    if (lgLightRefreshRafId !== null) return;
    lgLightRefreshRafId = window.requestAnimationFrame(flushLgLightRefresh);
  }

  const lightingObstacleCache = {
    map: new Map(),
    get(artId, docRef, art, overridesMap) {
      const parts = [art.x, art.y, art.width, art.height];
      const ovKeys = [];
      if (overridesMap) {
        overridesMap.forEach((o, id) => {
          if (o && o.kind !== 'light') ovKeys.push(id);
        });
      }
      const isStaticDoc = ovKeys.length === 0;
      const prev = this.map.get(artId);
      if (isStaticDoc && prev && prev.docRef === docRef && prev.artSig === parts.join(':')) {
        return prev.obstacles;
      }
      let sig = parts.join(':');
      if (!isStaticDoc) {
        const ovSig = ovKeys
          .map((id) => {
            const o = overridesMap.get(id);
            const t = o?.transform || {};
            return `${id}@${t.x},${t.y},${t.width},${t.height},${t.rotation || 0}|${JSON.stringify(o?.liquidGlass || null)}|${JSON.stringify(o?.fill || null)}`;
          })
          .join('|');
        sig += `|ov:${ovSig}`;
      }
      if (prev && prev.docRef === docRef && prev.sig === sig) {
        return prev.obstacles;
      }
      const obstacles = extractArtboardObstacles(docRef, art, { overridesMap });
      this.map.set(artId, { docRef, artSig: parts.join(':'), sig, obstacles });
      return obstacles;
    },
    invalidate() {
      this.map.clear();
    },
  };

  function buildLightingOverridesMap(baseDoc) {
    if (!baseDoc) return null;
    if (liveTransforms.size === 0 && liveObjects.size === 0) return null;
    const map = new Map();
    liveTransforms.forEach((tr, id) => {
      const baseObj = baseDoc.objects?.[id];
      if (!baseObj) return;
      map.set(id, { ...baseObj, transform: tr });
    });
    liveObjects.forEach((obj, id) => {
      map.set(id, obj);
    });
    return map;
  }

  function shouldDeferLightingOnMove() {
    return state.lightToolConfig?.deferLightingOnMove !== false;
  }

  function isDeferredLightMoveDrag(d = drag, docRef = d?.baseDoc || state.doc) {
    if (!shouldDeferLightingOnMove() || !d) return false;
    if (d.kind === 'lightOrigin') return true;
    if (d.kind === 'move' && d.origTransforms && docRef?.objects) {
      return Object.keys(d.origTransforms).some((id) => docRef.objects[id]?.kind === 'light');
    }
    return false;
  }

  function renderArtboardLightingNow(opts = {}) {
    lightingRafId = null;
    const baseDoc = drag.baseDoc || state.doc;
    if (!baseDoc) return;
    let renderDoc = baseDoc;
    if (drag.kind === 'lightCreate' && drag.lightObj) {
      renderDoc = {
        ...baseDoc,
        objects: { ...baseDoc.objects, [drag.lightObj.id]: drag.lightObj },
        layers: (baseDoc.layers || []).map((l) =>
          l.id === drag.lightObj.layerId
            ? { ...l, objectIds: [...(l.objectIds || []), drag.lightObj.id] }
            : l
        ),
      };
    }
    const overridesMap = buildLightingOverridesMap(renderDoc);
    renderArtboardLightingDom(lightingG, renderDoc, liveArtboards || renderDoc.artboards, {
      overridesMap,
      obstacleCache: lightingObstacleCache,
    });
    if (!opts?.skipLgOverlayRefresh && (liveTransforms.size > 0 || liveObjects.size > 0 || pendingLgLightIds.size > 0)) {
      const touched = new Set([...pendingLgLightIds, ...liveTransforms.keys(), ...liveObjects.keys()]);
      cancelLgLightRefresh();
      if (lgRendererManager.isGpuOrCanvasActive() && lastGpuHasGlass) {
        const docForLive =
          liveTransforms.size > 0 || liveObjects.size > 0
            ? buildLiveDocProxy(renderDoc)
            : renderDoc;
        const artboardsList = liveArtboards || docForLive.artboards || [];
        const combinedLightSig = artboardsList
          .map((art) =>
            getVisibleLightsForArtboard(docForLive, art)
              .map((l) => `${l.id}@${l.transform?.x ?? 0},${l.transform?.y ?? 0},${l.transform?.width ?? 0},${l.transform?.height ?? 0},${l.transform?.rotation ?? 0}:${JSON.stringify(l.light || null)}`)
              .join('|')
          )
          .join('||');
        lastGpuLightSig = combinedLightSig;
        lgRendererManager.syncScene({
          doc: docForLive,
          artboards: artboardsList,
          layersG,
          lightingG,
          lightSig: combinedLightSig,
          focusArtboardId: artboardsList.length > 1 ? (docForLive.activeArtboardId || null) : null,
        });
        drawGlassLayerNow(false);
      } else {
        refreshAffectedLiquidGlassNodes(touched, baseDoc, null, opts?.skipOverlayIds || null);
      }
    }
  }

  function scheduleLightingRefresh(immediate = false) {
    if (!immediate && isDeferredLightMoveDrag()) {
      if (lightingRafId !== null) {
        window.cancelAnimationFrame(lightingRafId);
        lightingRafId = null;
      }
      return;
    }
    if (immediate) {
      if (lightingRafId !== null) {
        window.cancelAnimationFrame(lightingRafId);
        lightingRafId = null;
      }
      renderArtboardLightingNow();
      return;
    }
    if (lightingRafId !== null) return;
    lightingRafId = window.requestAnimationFrame(renderArtboardLightingNow);
  }

  function applyDeferredLightingEffect() {
    scheduleLightingRefresh(true);
  }

  function moveLightTo(lightId, cx, cy, { applyEffect = false, commit = false } = {}) {
    const baseDoc = state.doc;
    const obj = baseDoc?.objects?.[lightId];
    if (!obj || obj.kind !== 'light') return false;
    const w = obj.transform?.width || 0;
    const h = obj.transform?.height || 0;
    const nextTr = {
      ...obj.transform,
      x: cx - w * 0.5,
      y: cy - h * 0.5,
    };
    liveTransforms.set(lightId, nextTr);
    const docProxy = buildLiveDocProxy(baseDoc);
    applyLiveNodeTransform(lightId, baseDoc, docProxy);
    scheduleLgLightRefresh([lightId], baseDoc);
    renderSelectionOverlay();
    if (applyEffect) {
      if (commit) {
        const next = commitLiveToDoc(baseDoc);
        callbacks.onCommitDoc?.(next, 'Mover luz 2D');
      }
      applyDeferredLightingEffect();
    }
    return true;
  }

  function hasLiquidGlassInSubtree(obj, doc) {
    if (!obj) return false;
    if (hasActiveLiquidGlass(obj)) return true;
    if (obj.kind === 'group' && Array.isArray(obj.childIds) && doc?.objects) {
      for (let i = 0; i < obj.childIds.length; i++) {
        if (hasLiquidGlassInSubtree(doc.objects[obj.childIds[i]], doc)) return true;
      }
    }
    return false;
  }

  function hasWaterDropInSubtree(obj, doc) {
    if (!obj) return false;
    if (hasActiveWaterDrop(obj) && !obj.waterDrop?.compareOriginal) return true;
    if (obj.kind === 'group' && Array.isArray(obj.childIds) && doc?.objects) {
      for (let i = 0; i < obj.childIds.length; i++) {
        if (hasWaterDropInSubtree(doc.objects[obj.childIds[i]], doc)) return true;
      }
    }
    return false;
  }

  function buildLightingStageContextForObj(targetObj, doc, lightingMetaMap = null) {
    const metaMap = lightingMetaMap || getLightingDomMetaMap(lightingG);
    const stages = [];
    let glassZ = Infinity;
    if (metaMap && metaMap.size > 0) {
      metaMap.forEach((stage, artId) => {
        if (targetObj?.artboardId && artId !== targetObj.artboardId) return;
        stages.push(stage);
        if (stage.glassZById && targetObj?.id && stage.glassZById[targetObj.id] !== undefined) {
          glassZ = stage.glassZById[targetObj.id];
        }
      });
    }
    return { lightingStages: stages, glassZ };
  }

  function refreshAffectedLiquidGlassNodes(changedIds, baseDoc, docProxyOverride = null, skipOverlayIds = null) {
    if (!changedIds || changedIds.size === 0 || !baseDoc) return;
    const lightOverlays = layersG.querySelectorAll('[data-lg-light-layer]');
    if (!lightOverlays || lightOverlays.length === 0) return;
    const docProxy = docProxyOverride || buildLiveDocProxy(baseDoc);
    const touchedArtIds = new Set();
    let touchesAnyGlobal = false;
    changedIds.forEach((id) => {
      const o = docProxy.objects?.[id];
      if (!o) return;
      if (o.artboardId) touchedArtIds.add(o.artboardId);
      else touchesAnyGlobal = true;
    });
    const lightingMetaMap = getLightingDomMetaMap(lightingG);
    lightOverlays.forEach((layerEl) => {
      const lgId = layerEl.getAttribute('data-lg-light-layer');
      if (skipOverlayIds && lgId && skipOverlayIds.has(lgId)) return;
      const lgObj = lgId ? docProxy.objects?.[lgId] : null;
      if (!lgObj || !hasActiveLiquidGlass(lgObj)) return;
      if (!touchesAnyGlobal && lgObj.artboardId && touchedArtIds.size > 0 && !touchedArtIds.has(lgObj.artboardId)) {
        return;
      }
      const hostG = layerEl.closest(`[data-obj-id="${lgId}"]`) || layerEl.closest('[data-obj-id]');
      if (!hostG) return;
      const { lightingStages, glassZ } = buildLightingStageContextForObj(lgObj, docProxy, lightingMetaMap);
      refreshLiquidGlassLightOverlayDom(hostG, lgObj, docProxy, {
        rootOffsetX: 0,
        rootOffsetY: 0,
        lgBackdrop: { lightingStages, glassZ },
      });
    });
  }

  function buildLgBackdropForRoot(targetRootId, doc) {
    const targetObj = doc?.objects?.[targetRootId];
    const targetUsesLg = hasLiquidGlassInSubtree(targetObj, doc);
    const targetUsesWd = hasWaterDropInSubtree(targetObj, doc);
    if (!targetObj || (!targetUsesLg && !targetUsesWd)) return null;
    const layerMap = getLayerMap(doc);
    const priorEntries = [];
    let found = false;
    const visitLayer = (layer) => {
      if (!layer || !layer.visible || found) return;
      const layerOpacity = layer.opacity !== undefined ? layer.opacity : 1;
      const layerBlendMode = layer.blendMode && layer.blendMode !== 'normal' ? layer.blendMode : 'normal';
      const oids = layer.objectIds || [];
      for (let i = 0; i < oids.length; i++) {
        const oid = oids[i];
        if (oid === targetRootId) {
          found = true;
          return;
        }
        const o = doc.objects[oid];
        if (!o || o.parentId !== null || !o.visible || o.kind === 'light') continue;
        if (!targetObj.artboardId || !o.artboardId || o.artboardId === targetObj.artboardId) {
          const priorUsesLg = hasLiquidGlassInSubtree(o, doc);
          const priorUsesWd = !priorUsesLg && hasWaterDropInSubtree(o, doc);
          const flatNodeId = priorUsesLg
            ? `sc_lgflat_${o.id}`
            : (priorUsesWd && hasActiveWaterDrop(o) && !o.waterDrop?.compareOriginal ? `sc_wdflat_${o.id}` : undefined);
          priorEntries.push({
            nodeId: `sc_obj_${o.id}`,
            flatNodeId,
            layerOpacity,
            layerBlendMode,
          });
        }
      }
      const cids = layer.childLayerIds || [];
      for (let i = 0; i < cids.length; i++) {
        visitLayer(layerMap.get(cids[i]));
        if (found) return;
      }
    };
    (doc.layers || []).filter((l) => !l.parentLayerId).forEach(visitLayer);
    const { lightingStages, glassZ } = buildLightingStageContextForObj(targetObj, doc);
    return {
      artboards: liveArtboards || doc.artboards || [],
      priorEntries,
      lightingStages,
      glassZ,
      rootOffsetX: 0,
      rootOffsetY: 0,
      canvasBgColor: '#0C0E14',
    };
  }

  function applyLiveNodeTransform(id, baseDoc, docProxyOverride = null) {
    const docProxy = docProxyOverride || buildLiveDocProxy(baseDoc);
    const obj = docProxy?.objects?.[id] || getEffectiveObj(id, baseDoc);
    if (!obj) return;
    const parent = obj.parentId ? (docProxy?.objects?.[obj.parentId] || getEffectiveObj(obj.parentId, baseDoc)) : null;
    const offsetX = parent ? parent.transform.x : 0;
    const offsetY = parent ? parent.transform.y : 0;
    const trStr = computeObjectTransformString(obj, offsetX, offsetY);

    const entry = renderedNodes.get(id);
    if (entry?.node) {
      entry.node.setAttribute('transform', trStr);
      // Keep any Liquid Glass optical backdrop inside this object or its descendants anchored to world coordinates
      const lgWorldNodes = entry.node.querySelectorAll('[data-lg-world]');
      lgWorldNodes.forEach((wNode) => {
        const targetId = wNode.getAttribute('data-lg-world');
        const targetObj = targetId ? docProxy?.objects?.[targetId] : null;
        if (!targetObj) return;
        const invMat = invertAffineMatrix(computeCumulativeWorldMatrix(targetObj, docProxy, 0, 0));
        wNode.setAttribute('transform', formatSvgMatrix(invMat, 5));
      });
    }

    // Also update any clip/opacity mask clone referencing this object inside parent group
    const maskClones = layersG.querySelectorAll(`[data-mask-for="${id}"]`);
    maskClones.forEach((mNode) => {
      mNode.setAttribute('transform', trStr);
    });

    // Keep upperSvg mirrored objects & crisp Liquid Glass border/stroke overlays locked to live drag transforms
    const mirrorNodes = upperLayersG.querySelectorAll(`[data-lg-mirror-for="${id}"]`);
    mirrorNodes.forEach((mNode) => {
      mNode.setAttribute('transform', trStr);
    });

    // Keep world-space occluder mask cutouts synchronized in real time while dragging front/back objects
    const occNodes = upperDefs.querySelectorAll(`[data-lg-world-occ-for="${id}"]`);
    if (occNodes.length > 0) {
      const wmStr = formatSvgMatrix(computeCumulativeWorldMatrix(obj, docProxy, 0, 0), 4);
      occNodes.forEach((oNode) => {
        oNode.setAttribute('transform', wmStr);
      });
    }
    if (obj.kind === 'group' && Array.isArray(obj.childIds) && upperDefs.childNodes.length > 0) {
      const updateDescOcc = (grp) => {
        (grp.childIds || []).forEach((cid) => {
          const ch = docProxy?.objects?.[cid];
          if (!ch) return;
          const subOcc = upperDefs.querySelectorAll(`[data-lg-world-occ-for="${cid}"]`);
          if (subOcc.length > 0) {
            const subWm = formatSvgMatrix(computeCumulativeWorldMatrix(ch, docProxy, 0, 0), 4);
            subOcc.forEach((oNode) => oNode.setAttribute('transform', subWm));
          }
          if (ch.kind === 'group') updateDescOcc(ch);
        });
      };
      updateDescOcc(obj);
    }
  }

  function syncDependentTextPaths(changedIds, baseDoc, docProxyOverride = null) {
    if (!changedIds || changedIds.size === 0) return;
    const docProxy = docProxyOverride || buildLiveDocProxy(baseDoc);
    const expandedIds = new Set();
    const expandSubtree = (oid) => {
      if (!oid || expandedIds.has(oid)) return;
      expandedIds.add(oid);
      const o = getEffectiveObj(oid, docProxy);
      if (o?.kind === 'group' && Array.isArray(o.childIds)) {
        o.childIds.forEach(expandSubtree);
      }
    };
    changedIds.forEach(expandSubtree);

    const updatedTexts = new Set();
    const updateTextPathRef = (textObjId, targetId, refPathEl) => {
      if (!textObjId || !targetId || !refPathEl || updatedTexts.has(textObjId)) return;
      updatedTexts.add(textObjId);
      const targetObj = getEffectiveObj(targetId, docProxy);
      const textObj = getEffectiveObj(textObjId, docProxy);
      if (!targetObj || !textObj) return;
      const relMat = multiplyAffine(
        invertAffineMatrix(computeCumulativeWorldMatrix(textObj, docProxy, 0, 0)),
        computeCumulativeWorldMatrix(targetObj, docProxy, 0, 0)
      );
      refPathEl.setAttribute('d', pathObjectToSvgPath(targetObj));
      refPathEl.setAttribute('transform', formatSvgMatrix(relMat, 5));
    };

    expandedIds.forEach((cid) => {
      const refs = layersG.querySelectorAll(`[data-text-path-ref="${cid}"]`);
      refs.forEach((refPathEl) => {
        const hostGroup = refPathEl.closest('[data-obj-id]');
        const textObjId = hostGroup?.getAttribute('data-obj-id');
        updateTextPathRef(textObjId, cid, refPathEl);
      });

      const movedObj = getEffectiveObj(cid, docProxy);
      if (movedObj?.kind === 'text' && movedObj.text?.textPathId) {
        const refPathEl = layersG.querySelector(`#tpath_ref_${cid}`);
        if (refPathEl) {
          updateTextPathRef(cid, movedObj.text.textPathId, refPathEl);
        }
      }
    });
  }

  function replaceLiveObjectNode(id, baseDoc, lowComplexity = true, docProxyOverride = null) {
    const rootId = getRootAncestorId(id, baseDoc);
    const entry = renderedNodes.get(rootId);
    const docProxy = docProxyOverride || buildLiveDocProxy(baseDoc);
    const rootObj = docProxy.objects[rootId];
    if (!rootObj) return;

    const useGpuLg = lgRendererManager.isGpuOrCanvasActive();
    const usesLg = hasLiquidGlassInSubtree(rootObj, docProxy);
    const usesWd = hasWaterDropInSubtree(rootObj, docProxy);
    const lgBackdrop = (usesWd || (usesLg && !useGpuLg)) ? buildLgBackdropForRoot(rootId, docProxy) : null;
    const newNode = buildSvgObjectNode(
      rootObj,
      docProxy,
      { onPointerDown: onObjectPointerDown, onDoubleClick: onObjectDoubleClick },
      {
        lowComplexity,
        dimmed: entry?.dimmed || false,
        sceneNodeId: rootObj.kind !== 'light' ? `sc_obj_${rootObj.id}` : null,
        lgBackdrop,
        lgRenderMode: useGpuLg ? 'gpu' : 'svg',
      }
    );
    if (!newNode) return;

    if (entry?.node?.parentNode) {
      entry.node.parentNode.replaceChild(newNode, entry.node);
    }
    const cacheKey = `${rootId}:${entry?.dimmed ? 1 : 0}`;
    objectCache.delete(cacheKey);
    indexRenderedNodesTree();
    if (useGpuLg && lastGpuHasGlass) {
      lgRendererManager.updateLivePlan(docProxy, liveArtboards || docProxy.artboards || []);
      syncUpperObjectsMirror(lgRendererManager.lastPlan, docProxy);
    }
  }

  function restoreDomFromBaseDoc(baseDoc) {
    if (!baseDoc) return;
    cancelProceduralRefinement();
    cancelLiveSelectionOverridesRaf();
    cancelLgLightRefresh();
    cancelBackdropLiveRefresh();
    const touchedIds = new Set([...liveTransforms.keys(), ...liveObjects.keys()]);
    liveTransforms.clear();
    liveObjects.clear();
    liveArtboards = null;

    touchedIds.forEach((id) => {
      const orig = baseDoc.objects[id];
      if (!orig) return;
      const entry = renderedNodes.get(id);
      if (entry?.node) {
        const parent = orig.parentId ? baseDoc.objects[orig.parentId] : null;
        entry.node.setAttribute(
          'transform',
          computeObjectTransformString(orig, parent ? parent.transform.x : 0, parent ? parent.transform.y : 0)
        );
      }
    });
    renderArtboards();
    renderLayersSelective(false);
    renderSelectionOverlay();
    scheduleLightingRefresh();
  }

  function applyLiveSelectionOverridesNow(patch) {
    const baseDoc = state.doc;
    if (!baseDoc || !patch) return;

    liveTransforms.clear();
    liveObjects.clear();

    const changedIds = new Set();
    if (patch.liveTransforms) {
      Object.entries(patch.liveTransforms).forEach(([id, tr]) => {
        liveTransforms.set(id, tr);
        changedIds.add(id);
      });
    }
    if (patch.liveObjects) {
      Object.entries(patch.liveObjects).forEach(([id, obj]) => {
        liveObjects.set(id, obj);
        changedIds.add(id);
      });
    }

    if (changedIds.size === 0) return;

    const docProxy = buildLiveDocProxy(baseDoc);
    if (patch.transformOnly && Object.keys(patch.liveObjects || {}).length === 0) {
      changedIds.forEach((id) => applyLiveNodeTransform(id, baseDoc, docProxy));
    } else {
      const rebuiltRoots = new Set();
      changedIds.forEach((id) => {
        const top = getRootAncestorId(id, baseDoc);
        if (!rebuiltRoots.has(top)) {
          rebuiltRoots.add(top);
          replaceLiveObjectNode(top, baseDoc, true, docProxy);
        }
      });
    }

    syncDependentTextPaths(changedIds, baseDoc, docProxy);
    refreshGpuGlassAfterLiveChange(docProxy, changedIds, true);
    renderSelectionOverlay();
    scheduleLightingRefresh();
    scheduleLgLightRefresh(changedIds, baseDoc);
  }

  function flushLiveSelectionOverrides() {
    liveOverrideRafId = null;
    const patch = pendingLiveOverridePatch;
    pendingLiveOverridePatch = null;
    if (!patch) return;
    applyLiveSelectionOverridesNow(patch);
  }

  function setLiveSelectionOverrides(patch) {
    if (!state.doc || !patch) return;
    cancelProceduralRefinement();
    if (!pendingLiveOverridePatch) {
      pendingLiveOverridePatch = {
        transformOnly: Boolean(patch.transformOnly),
        liveTransforms: patch.liveTransforms ? { ...patch.liveTransforms } : undefined,
        liveObjects: patch.liveObjects ? { ...patch.liveObjects } : undefined,
      };
    } else {
      pendingLiveOverridePatch.transformOnly = Boolean(pendingLiveOverridePatch.transformOnly && patch.transformOnly);
      if (patch.liveTransforms) {
        pendingLiveOverridePatch.liveTransforms = {
          ...(pendingLiveOverridePatch.liveTransforms || {}),
          ...patch.liveTransforms,
        };
      }
      if (patch.liveObjects) {
        pendingLiveOverridePatch.liveObjects = {
          ...(pendingLiveOverridePatch.liveObjects || {}),
          ...patch.liveObjects,
        };
      }
    }
    if (liveOverrideRafId === null) {
      liveOverrideRafId = window.requestAnimationFrame(flushLiveSelectionOverrides);
    }
  }

  function clearLiveSelectionOverrides(restoreDom = false) {
    cancelLiveSelectionOverridesRaf();
    cancelProceduralRefinement();
    if (restoreDom && state.doc) {
      restoreDomFromBaseDoc(state.doc);
      return;
    }
    cancelLgLightRefresh();
    if (state.doc) {
      const invalidateId = (id) => {
        objectCache.delete(`${id}:0`);
        objectCache.delete(`${id}:1`);
        const rootId = getRootAncestorId(id, state.doc);
        if (rootId && rootId !== id) {
          objectCache.delete(`${rootId}:0`);
          objectCache.delete(`${rootId}:1`);
        }
      };
      liveTransforms.forEach((_tr, id) => invalidateId(id));
      liveObjects.forEach((_obj, id) => invalidateId(id));
    } else {
      objectCache.clear();
    }
    liveTransforms.clear();
    liveObjects.clear();
    layersForceDirty = true;
    scheduleLightingRefresh();
  }

  // Knife helpers
  function getPreviewKnifeStrokes() {
    const list = [...knifeStagedStrokes];
    if (knifeActiveStroke.length >= 2) {
      list.push(knifeActiveStroke);
    } else if (state.knifeConfig.drawMode === 'multipoint' && knifeActiveStroke.length === 1 && knifeCursorWorld) {
      list.push([knifeActiveStroke[0], knifeCursorWorld]);
    }
    return list;
  }

  function notifyKnifeStatus() {
    if (!callbacks.onKnifeStateChange) return;
    const allStrokes = getPreviewKnifeStrokes();
    callbacks.onKnifeStateChange({
      hasPendingStrokes: allStrokes.length > 0 || knifeActiveStroke.length > 0,
      strokesCount: knifeStagedStrokes.length + (knifeActiveStroke.length >= 2 ? 1 : 0),
      multipointCount: state.knifeConfig.drawMode === 'multipoint' ? knifeActiveStroke.length : 0,
      intersectionsCount: knifeLastAnalysis?.intersections?.length || 0,
      affectedCount: knifeLastAnalysis?.affectedObjectIds?.length || 0,
    });
  }

  function updateKnifePreview() {
    if (!state.doc || state.activeTool !== 'knife') {
      knifeLastAnalysis = null;
      return;
    }
    const strokes = getPreviewKnifeStrokes();
    if (strokes.length === 0) {
      knifeLastAnalysis = null;
    } else {
      knifeLastAnalysis = analyzeKnifeOperation(state.doc, strokes, {
        targetMode: state.knifeConfig.targetMode,
        ignoreLocked: state.knifeConfig.ignoreLocked,
        selectedIds: state.selectedIds,
        isolatedItem: getActiveIsolatedItem(),
        zoom: state.zoom,
      });
    }
    renderPreviewAndOverlays();
    notifyKnifeStatus();
  }

  function executeKnifeStrokes(strokes) {
    if (!state.doc || !strokes || strokes.length === 0) return;
    const res = executeKnifeCut(state.doc, strokes, {
      targetMode: state.knifeConfig.targetMode,
      ignoreLocked: state.knifeConfig.ignoreLocked,
      selectedIds: state.selectedIds,
      isolatedItem: getActiveIsolatedItem(),
      zoom: state.zoom,
    });
    knifeStagedStrokes = [];
    knifeActiveStroke = [];
    knifeCursorWorld = null;
    knifeLastAnalysis = null;

    if (res.objectCount > 0) {
      state.doc = res.nextDoc;
      snapCache.invalidate();
      callbacks.onCommitDoc(res.nextDoc, `Estilete: ${res.objectCount} obj., ${res.cutCount} corte(s)`);
      if (res.createdIds.length > 0) {
        callbacks.onSelectIds(res.createdIds);
      }
      const textPieces = res.createdIds.filter((id) => res.nextDoc.objects[id]?.kind === 'text').length;
      const vectorPieces = res.createdIds.length - textPieces;
      let msg = `Corte concluído: ${res.createdIds.length} peça(s) vetorial(is).`;
      if (textPieces > 0 && vectorPieces === 0) {
        msg = `Texto dividido em ${textPieces} caixa(s) de texto.`;
      } else if (textPieces > 0 && vectorPieces > 0) {
        msg = `Corte concluído: ${vectorPieces} peça(s) vetorial(is) e ${textPieces} caixa(s) de texto.`;
      }
      callbacks.onNotify?.(msg, 'success');
    } else {
      callbacks.onNotify?.('Nenhuma interseção válida para cortar com as opções atuais.', 'warning');
      renderPreviewAndOverlays();
    }
    notifyKnifeStatus();
  }

  function confirmKnife() {
    const strokes = [...knifeStagedStrokes];
    if (knifeActiveStroke.length >= 2) strokes.push([...knifeActiveStroke]);
    if (strokes.length === 0) {
      callbacks.onNotify?.('Desenhe pelo menos um traço de corte antes de confirmar.', 'info');
      return;
    }
    executeKnifeStrokes(strokes);
  }

  function undoKnifePoint() {
    if (knifeActiveStroke.length === 0) return;
    knifeActiveStroke.pop();
    knifeCursorWorld = knifeActiveStroke.length > 0 ? knifeActiveStroke[knifeActiveStroke.length - 1] : null;
    updateKnifePreview();
  }

  function cancelKnife() {
    const hadAny = knifeStagedStrokes.length > 0 || knifeActiveStroke.length > 0 || knifeLastAnalysis;
    knifeStagedStrokes = [];
    knifeActiveStroke = [];
    knifeCursorWorld = null;
    knifeLastAnalysis = null;
    if (drag.kind === 'knifeFree' || drag.kind === 'knifeStraight') {
      drag = { kind: 'none' };
    }
    renderPreviewAndOverlays();
    notifyKnifeStatus();
    if (hadAny) callbacks.onNotify?.('Traço de corte cancelado.', 'info');
  }

  function buildSessionOverridesFromLive() {
    const transforms = {};
    const objects = {};
    liveTransforms.forEach((tr, id) => {
      transforms[id] = cloneDeep(tr);
    });
    liveObjects.forEach((obj, id) => {
      objects[id] = cloneDeep(obj);
    });
    return { transforms, objects };
  }

  function syncLiveMapsFromCutterSession(session) {
    liveTransforms.clear();
    liveObjects.clear();
    const ov = session?.liveOverrides;
    if (!ov) return;
    if (ov.transforms) {
      Object.entries(ov.transforms).forEach(([id, tr]) => liveTransforms.set(id, cloneDeep(tr)));
    }
    if (ov.objects) {
      Object.entries(ov.objects).forEach(([id, obj]) => liveObjects.set(id, cloneDeep(obj)));
    }
  }

  function updateObjectCutterPreview(force = false) {
    if (!state.doc || state.activeTool !== 'objectCutter' || !state.objectCutterSession?.cutterId || state.objectCutterSession.pickMode) {
      objectCutterLastAnalysis = null;
      return null;
    }
    const now = performance.now();
    if (!force && now - objectCutterPreviewAt < 28) {
      return objectCutterLastAnalysis;
    }
    objectCutterPreviewAt = now;
    const sessionForAnalysis = {
      ...state.objectCutterSession,
      liveOverrides: buildSessionOverridesFromLive(),
    };
    objectCutterLastAnalysis = analyzeObjectCutterOperation(
      state.doc,
      sessionForAnalysis,
      state.objectCutterConfig,
      getActiveIsolatedItem()
    );
    if (force) {
      callbacks.onObjectCutterAnalysis?.(objectCutterLastAnalysis);
    }
    return objectCutterLastAnalysis;
  }

  const isPenToolActive = (toolId = state.activeTool) => toolId === 'pen' || toolId === 'segmentPen';

  function getBackgroundContours(doc = state.doc) {
    if (!doc) return [];
    if (cachedContoursDoc !== doc) {
      cachedContoursList = extractWorldContours(doc, { includeLocked: true });
      cachedContoursDoc = doc;
    }
    return cachedContoursList;
  }

  function applyPenAngleConstraint(origin, pt, pCfg, shiftKey) {
    if (!origin || (!pCfg.angleLock && !shiftKey)) return pt;
    const dx = pt.x - origin.x;
    const dy = pt.y - origin.y;
    const r = Math.hypot(dx, dy);
    if (r < 1e-4) return pt;
    const step = Math.PI / 4;
    const ang = Math.round(Math.atan2(dy, dx) / step) * step;
    return { x: origin.x + Math.cos(ang) * r, y: origin.y + Math.sin(ang) * r };
  }

  function resolvePenPointWithAdaptation(doc, rawWorld, pCfg, refAnchor, zoom, ev) {
    const snapRes = computeMagneticPointSnap(doc, rawWorld, {
      zoom,
      toolId: 'pen',
      referenceAnchorWorld: refAnchor,
      snapCache: getSnapCache(doc, 'pen'),
      lastSnap: lastMagneticSnap,
      isTouchLayout: state.isTouchLayout,
      event: ev,
    });
    lastMagneticSnap = snapRes.target;
    snapIndicators = snapRes.indicators;
    let pt = snapRes.snapped ? { x: snapRes.x, y: snapRes.y } : rawWorld;
    if (!snapRes.snapped && refAnchor && pCfg.isSegmentOnly && !pCfg.adaptToCurves) {
      pt = applyPenAngleConstraint(refAnchor, pt, pCfg, ev?.shiftKey);
    }

    let hit = null;
    let vertexBridge = null;
    if (!ev?.altKey) {
      const adaptRadius = (state.isTouchLayout ? 24 : 18) / Math.max(0.1, zoom);
      if (pCfg.adaptToCurves) {
        const contours = getBackgroundContours(doc);
        const preferredContourKey = refAnchor?._contourHit?.contourKey || null;
        const prevTangent = refAnchor?._exitTangent || refAnchor?._contourHit?.tangent || null;
        hit = findClosestContourHit(contours, pt, adaptRadius, {
          preferredContourKey,
          prevHit: refAnchor?._contourHit || null,
          prevTangent,
          zoom,
        });
        if (hit) {
          pt = { x: hit.pt.x, y: hit.pt.y };
        }
      }

      if (pCfg.neuralVertexBridge !== false && refAnchor) {
        const bridge = findLivePenVertexConnectionTarget(doc, refAnchor, rawWorld, adaptRadius * 1.1, {
          startObjId: refAnchor._contourHit?.objId || null,
        });
        if (bridge) {
          vertexBridge = bridge;
          // Prioritize exact vertex bridge snap when touching another object's vertex
          if (!hit || hit.contourKey !== refAnchor._contourHit?.contourKey) {
            pt = { x: bridge.pt.x, y: bridge.pt.y };
          }
        }
      }
    }
    return { pt, hit, vertexBridge };
  }

  function appendPenPointOrTrace(pt, hit, pCfg, vertexBridge = null) {
    const last = penAnchors.length > 0 ? penAnchors[penAnchors.length - 1] : null;
    if (pCfg.adaptToCurves && last?._contourHit && hit) {
      const contours = getBackgroundContours(state.doc);
      const prevTangent = last._exitTangent || last._contourHit?.tangent || null;
      const trace = traceContourBetweenHits(contours, last._contourHit, hit, {
        flipDirection: penFlipArc,
        prevTangent,
      });
      if (trace) {
        last.outHandle = trace.startOutHandle;
        if (last.inHandle && last.outHandle) last.type = 'cusp';
        trace.middleAnchors.forEach((ma) => {
          penAnchors.push({ ...ma, _isIntermediate: true });
        });
        penAnchors.push({
          id: createId('vtx'),
          x: pt.x,
          y: pt.y,
          inHandle: trace.endInHandle,
          outHandle: null,
          type: trace.endInHandle ? 'cusp' : 'corner',
          _contourHit: hit,
          _exitTangent: trace.exitTangent || hit.tangent || null,
          _spanCount: 1 + trace.middleAnchors.length,
          _adaptedFromPrev: Boolean(trace.startOutHandle || trace.middleAnchors.length > 0),
        });
        penFlipArc = false;
        return;
      }
    }

    // Apply smooth vertex bridge handles only when in Bezier mode and neuron strongly recommends curve continuity
    if (vertexBridge && !pCfg.isSegmentOnly && vertexBridge.handles && vertexBridge.curvePreference >= 0.68 && last) {
      last.outHandle = vertexBridge.handles.outHandleA;
      if (last.inHandle && last.outHandle) last.type = 'cusp';
      penAnchors.push({
        id: createId('vtx'),
        x: pt.x,
        y: pt.y,
        inHandle: vertexBridge.handles.inHandleB,
        outHandle: null,
        type: 'cusp',
        _contourHit: hit || null,
        _vertexBridge: vertexBridge,
        _spanCount: 1,
        _adaptedFromPrev: true,
      });
      penFlipArc = false;
      return;
    }

    penAnchors.push({
      id: createId('vtx'),
      x: pt.x,
      y: pt.y,
      inHandle: null,
      outHandle: null,
      type: 'corner',
      _contourHit: hit || null,
      _exitTangent: hit?.tangent || null,
      _vertexBridge: vertexBridge || null,
      _spanCount: 1,
      _adaptedFromPrev: false,
    });
    penFlipArc = false;
  }

  function savePenGestureSnapshot() {
    penPreGestureSnapshot = {
      anchors: cloneDeep(penAnchors),
      cursor: penCursor ? { ...penCursor } : null,
      hoverContourHit: penHoverContourHit ? cloneDeep(penHoverContourHit) : null,
      hoverVertexBridge: penHoverVertexBridge ? cloneDeep(penHoverVertexBridge) : null,
      flipArc: penFlipArc,
    };
  }

  function restorePenGestureSnapshot() {
    if (!penPreGestureSnapshot) return false;
    penAnchors = penPreGestureSnapshot.anchors;
    penCursor = penPreGestureSnapshot.cursor;
    penHoverContourHit = penPreGestureSnapshot.hoverContourHit;
    penHoverVertexBridge = penPreGestureSnapshot.hoverVertexBridge;
    penFlipArc = penPreGestureSnapshot.flipArc;
    penPreGestureSnapshot = null;
    callbacks.onPenStateChange?.(penAnchors.length);
    renderFloatingBanners();
    return true;
  }

  function executePenPointPlacement(worldPt, toolId, ev, { isTouchTap = false } = {}) {
    const pCfg = resolvePenConfig(state.doc, toolId);
    const refPrev = penAnchors.length > 0 ? penAnchors[penAnchors.length - 1] : null;
    const { pt, hit, vertexBridge } = resolvePenPointWithAdaptation(state.doc, worldPt, pCfg, refPrev, state.zoom, ev);
    penHoverContourHit = hit;
    penHoverVertexBridge = vertexBridge;
    renderSnapGuides();

    if (pCfg.effectiveDrawMode === 'singleSegment') {
      if (penAnchors.length === 0) {
        appendPenPointOrTrace(pt, hit, pCfg, vertexBridge);
        penCursor = pt;
        penSegmentDragActive = !isTouchTap;
        penDraggingHandle = false;
        penRepositionLast = false;
        callbacks.onPenStateChange?.(penAnchors.length);
        renderFloatingBanners();
        renderPreviewAndOverlays();
      } else {
        appendPenPointOrTrace(pt, hit, pCfg, vertexBridge);
        penSegmentDragActive = false;
        penPreGestureSnapshot = null;
        finalizePenPath(false);
      }
      return;
    }

    if (penAnchors.length >= 3) {
      const first = penAnchors[0];
      if (Math.hypot(pt.x - first.x, pt.y - first.y) < 14 / state.zoom) {
        penPreGestureSnapshot = null;
        finalizePenPath(true);
        return;
      }
    }
    appendPenPointOrTrace(pt, hit, pCfg, vertexBridge);
    if (isTouchTap) {
      penDraggingHandle = false;
      penRepositionLast = false;
    } else if (pCfg.isSegmentOnly) {
      penDraggingHandle = false;
      penRepositionLast = !pCfg.adaptToCurves;
    } else {
      penDraggingHandle = true;
      penRepositionLast = false;
    }
    callbacks.onPenStateChange?.(penAnchors.length);
    renderFloatingBanners();
    renderPreviewAndOverlays();
  }

  function finalizePenPath(closed) {
    pendingPenTouch = null;
    penPreGestureSnapshot = null;
    if (penAnchors.length < 2) {
      penAnchors = [];
      penHoverContourHit = null;
      penHoverVertexBridge = null;
      penFlipArc = false;
      penDraggingHandle = false;
      penRepositionLast = false;
      penSegmentDragActive = false;
      callbacks.onPenStateChange?.(0);
      renderFloatingBanners();
      renderPreviewAndOverlays();
      return;
    }
    const pCfg = resolvePenConfig(state.doc, state.activeTool);

    // If closing onto anchor 0 while curve adaptation is active, trace closing arc (supports intersecting contours too)
    if (closed && pCfg.adaptToCurves && penAnchors.length >= 2) {
      const last = penAnchors[penAnchors.length - 1];
      const first = penAnchors[0];
      if (last?._contourHit && first?._contourHit) {
        const contours = getBackgroundContours(state.doc);
        const closeTrace = traceContourBetweenHits(contours, last._contourHit, first._contourHit, {
          flipDirection: penFlipArc,
          prevTangent: last._exitTangent || last._contourHit?.tangent || null,
        });
        if (closeTrace) {
          last.outHandle = closeTrace.startOutHandle;
          if (last.inHandle && last.outHandle) last.type = 'cusp';
          closeTrace.middleAnchors.forEach((ma) => {
            penAnchors.push({ ...ma, _isIntermediate: true });
          });
          first.inHandle = closeTrace.endInHandle;
          if (first.inHandle && first.outHandle) first.type = 'cusp';
        }
      }
    }

    const preparedAnchors = penAnchors.map(({ _contourHit, _exitTangent, _vertexBridge, _spanCount, _isIntermediate, _adaptedFromPrev, ...clean }) =>
      pCfg.isSegmentOnly && !pCfg.adaptToCurves
        ? { ...clean, inHandle: null, outHandle: null, type: 'corner' }
        : clean
    );
    const next = cloneDeep(state.doc);
    const label = pCfg.isSegmentOnly
      ? pCfg.adaptToCurves
        ? closed
          ? 'Contorno Adaptado'
          : 'Segmento Adaptado'
        : closed
        ? 'Contorno Poligonal'
        : 'Segmento Caneta'
      : pCfg.effectiveOutlineOnly
      ? 'Contorno Caneta'
      : 'Caminho Caneta';
    const newPath = createPathObject(preparedAnchors, closed, next.activeArtboardId, next.activeLayerId, label);
    const strokeCol = pCfg.strokeColor || '#A78BFA';
    const strokeW = Math.max(0.5, Number(pCfg.strokeWidth) || 3);

    if (pCfg.effectiveOutlineOnly) {
      newPath.fill = createDefaultFill(strokeCol, 'none');
      newPath.stroke = createDefaultStroke(strokeCol, strokeW);
      newPath.stroke.lineCap = pCfg.strokeCap || 'round';
      newPath.stroke.lineJoin = pCfg.strokeJoin || 'miter';
    } else if (!closed) {
      newPath.stroke = createDefaultStroke(strokeCol, strokeW);
      newPath.stroke.lineCap = pCfg.strokeCap || 'round';
      newPath.stroke.lineJoin = pCfg.strokeJoin || 'miter';
    }

    next.objects[newPath.id] = newPath;
    const layer = next.layers.find((l) => l.id === next.activeLayerId) ?? next.layers[0];
    if (layer) layer.objectIds.push(newPath.id);
    if (isLiveSymmetryDrawingActive(next)) {
      attachLiveSymmetryPair(next, newPath.id);
    }
    penAnchors = [];
    penCursor = null;
    penHoverContourHit = null;
    penHoverVertexBridge = null;
    penFlipArc = false;
    penDraggingHandle = false;
    penRepositionLast = false;
    penSegmentDragActive = false;
    snapIndicators = [];
    renderSnapGuides();
    callbacks.onPenStateChange?.(0);
    callbacks.onCommitDoc(
      next,
      pCfg.effectiveOutlineOnly
        ? closed
          ? 'Contorno fechado (Caneta)'
          : 'Segmento/contorno (Caneta)'
        : closed
        ? 'Caminho fechado (Caneta)'
        : 'Caminho aberto (Caneta)'
    );
    callbacks.onSelectIds([newPath.id]);
  }

  function undoLastPenPoint() {
    if (penAnchors.length === 0) return;
    const removed = penAnchors[penAnchors.length - 1];
    const span = Math.max(1, removed?._spanCount || 1);
    penAnchors.splice(Math.max(0, penAnchors.length - span), span);
    if (penAnchors.length > 0 && removed?._adaptedFromPrev) {
      penAnchors[penAnchors.length - 1].outHandle = null;
    }
    penFlipArc = false;
    penDraggingHandle = false;
    penRepositionLast = false;
    penSegmentDragActive = false;
    pendingPenTouch = null;
    penPreGestureSnapshot = null;
    callbacks.onPenStateChange?.(penAnchors.length);
    renderFloatingBanners();
    renderPreviewAndOverlays();
  }

  function cancelPenPath() {
    penAnchors = [];
    penCursor = null;
    penHoverContourHit = null;
    penHoverVertexBridge = null;
    penFlipArc = false;
    penDraggingHandle = false;
    penRepositionLast = false;
    penSegmentDragActive = false;
    pendingPenTouch = null;
    penPreGestureSnapshot = null;
    snapIndicators = [];
    renderSnapGuides();
    callbacks.onPenStateChange?.(0);
    renderFloatingBanners();
    renderPreviewAndOverlays();
  }

  function collectMoveSnapshot(doc, selectedIds) {
    const origTransforms = {};
    const movedRoots = [];
    const seen = new Set();

    selectedIds.forEach((id) => {
      const o = doc.objects[id];
      const lck = getEffectiveObjectLock(doc, id);
      if (!o || lck.locked || lck.lockPosition) return;
      movedRoots.push(id);
      const descendants = getCollectDescendants(doc, id);
      descendants.forEach((did) => {
        if (seen.has(did)) return;
        const descObj = doc.objects[did];
        if (!descObj) return;
        seen.add(did);
        origTransforms[did] = {
          ...descObj.transform,
        };
      });
    });

    return { origTransforms, movedRoots };
  }

  function collectResizeSnapshot(doc, selectedIds) {
    const origTransforms = {};
    const roots = [];
    selectedIds.forEach((id) => {
      const o = doc.objects[id];
      const lck = getEffectiveObjectLock(doc, id);
      if (!o || lck.locked || lck.lockTransform) return;
      roots.push(id);
      getCollectDescendants(doc, id).forEach((did) => {
        const descObj = doc.objects[did];
        if (!descObj) return;
        origTransforms[did] = {
          x: descObj.transform.x,
          y: descObj.transform.y,
          width: descObj.transform.width,
          height: descObj.transform.height,
          rotation: descObj.transform.rotation || 0,
          scaleX: Number.isFinite(Number(descObj.transform.scaleX)) ? Number(descObj.transform.scaleX) : 1,
          scaleY: Number.isFinite(Number(descObj.transform.scaleY)) ? Number(descObj.transform.scaleY) : 1,
          skewX: descObj.transform.skewX || 0,
          skewY: descObj.transform.skewY || 0,
          flipX: Boolean(descObj.transform.flipX),
          flipY: Boolean(descObj.transform.flipY),
          pivotX: descObj.transform.pivotX ?? 0.5,
          pivotY: descObj.transform.pivotY ?? 0.5,
          subpaths: descObj.kind === 'path' ? cloneDeep(getSubpaths(descObj)) : null,
          ...(descObj.kind === 'text' && descObj.text
            ? {
                textFontSize: Number(descObj.text.fontSize) || 36,
                textParagraphSpacing: descObj.text.paragraphSpacing ?? 8,
                textLetterSpacing: descObj.text.letterSpacing ?? 0,
                textBaselineShift: descObj.text.baselineShift ?? 0,
                textStrokeWidth: descObj.text.strokeWidth ?? 0,
                textRuns: Array.isArray(descObj.text.runs) ? cloneDeep(descObj.text.runs) : null,
              }
            : {}),
        };
      });
    });
    return { origTransforms, roots };
  }

  function resolveEmitterCandidateId(rawId, doc = state.doc) {
    if (!doc || !rawId) return null;
    const resolved = resolveSelectableId(rawId);
    const tryIds = resolved && resolved !== rawId ? [resolved, rawId] : [rawId];
    for (const cid of tryIds) {
      const cand = doc.objects?.[cid];
      if (!cand || cand.kind === 'light' || !cand.visible) continue;
      if (isLightingExemptObject(cand)) continue;
      if (!isObjectCanvasSelectable(doc, cid)) continue;
      return cid;
    }
    return null;
  }

  function getEffectiveLightOriginForGizmo(lightObj, docRef = state.doc) {
    const rawOrigin = getLightOrigin(lightObj);
    const cfg = normalizeLightConfig(lightObj?.light);
    if (!cfg.hostObjectId || !docRef) return rawOrigin;
    const artMap = new Map((docRef.artboards || []).map((a) => [a.id, a]));
    const artObj = artMap.get(lightObj.artboardId) || (docRef.artboards || [])[0];
    if (!artObj) return rawOrigin;
    const obsForArt = lightingObstacleCache.get(artObj.id, docRef, artObj, buildLightingOverridesMap(docRef));
    const hostInfo = obsForArt ? detectHostEmitterForLight(lightObj, obsForArt) : null;
    if (hostInfo?.bbox) {
      return {
        x: (hostInfo.bbox.minX + hostInfo.bbox.maxX) * 0.5,
        y: (hostInfo.bbox.minY + hostInfo.bbox.maxY) * 0.5,
      };
    }
    return rawOrigin;
  }

  function emitDimensionStep() {
    const mode = state.dimensionConfig?.dimensionType || 'linear';
    let hint = '';
    if (mode === 'radius') hint = 'Toque em um círculo/arco';
    else if (mode === 'diameter') hint = 'Toque em um círculo/elipse';
    else if (mode === 'pathLength') hint = 'Toque em um caminho ou forma';
    else if (mode === 'angular') {
      if (!dimPending) hint = 'Toque no vértice ou 1º segmento';
      else if (dimPending.segA) hint = 'Toque no 2º segmento';
      else if (!dimPending.startRef) hint = 'Toque no 1º ponto do ângulo';
      else hint = 'Toque no 2º ponto do ângulo';
    } else {
      if (!dimPending) hint = 'Toque no 1º ponto';
      else if (dimPending.stage === 1) hint = 'Toque no 2º ponto';
      else hint = 'Toque para posicionar a cota';
    }
    callbacks.onDimensionStepChange?.({ hint, hasPending: Boolean(dimPending) });
  }

  function commitNewDimensionObject(doc, dimObj, label) {
    if (!doc || !dimObj) return;
    const next = cloneDeep(doc);
    const layerId = dimObj.layerId || next.activeLayerId || next.layers?.[0]?.id;
    dimObj.layerId = layerId;
    dimObj.artboardId = dimObj.artboardId || next.activeArtboardId;
    next.objects[dimObj.id] = dimObj;
    const layer = next.layers.find((l) => l.id === layerId) || next.layers[0];
    if (layer && !layer.objectIds.includes(dimObj.id)) layer.objectIds.push(dimObj.id);
    dimPending = null;
    emitDimensionStep();
    callbacks.onCommitDoc?.(next, label);
    callbacks.onSelectIds?.([dimObj.id]);
    renderPreviewAndOverlays();
  }

  function handleDimensionTap(doc, world, hitObjId, isTouch = false) {
    if (!doc || !world) return;
    const cfg = state.dimensionConfig || DEFAULT_DIMENSION_TOOL_CONFIG;
    const mode = cfg.dimensionType || 'linear';
    const snapRad = (isTouch ? 26 : 16) / Math.max(0.1, state.zoom || 1);
    const artId = doc.activeArtboardId;
    const layerId = doc.activeLayerId || doc.layers?.[0]?.id;

    // 1-tap object-based dimensions: Radius, Diameter, Path Length
    if (mode === 'radius' || mode === 'diameter' || mode === 'pathLength') {
      const targetObj = hitObjId ? doc.objects?.[hitObjId] : null;
      if (!targetObj || (targetObj.kind !== 'shape' && targetObj.kind !== 'path')) {
        callbacks.onNotify?.(
          mode === 'pathLength'
            ? 'Toque diretamente em um caminho ou forma vetorial.'
            : 'Toque diretamente em um círculo, elipse ou arco.',
          'warning'
        );
        return;
      }

      if (mode === 'pathLength') {
        const dimObj = createDimensionObject({
          dimensionType: 'pathLength',
          references: {
            object: {
              kind: 'object',
              objectId: targetObj.id,
              subpathIdx: 0,
              fallbackCenter: { x: world.x, y: world.y },
            },
          },
          placement: { offset: 36 },
          measurement: cfg.measurement,
          style: cfg.style,
          associative: cfg.associative !== false,
          artboardId: artId,
          layerId,
          doc,
        });
        commitNewDimensionObject(doc, dimObj, 'Criar cota de comprimento');
        return;
      }

      const cInfo = extractCircleOrArcInfo(doc, targetObj, 0);
      if (!cInfo?.ok) {
        callbacks.onNotify?.('Objeto selecionado não é um círculo, elipse ou arco circular.', 'warning');
        return;
      }
      const angRad = Math.atan2(world.y - cInfo.center.y, world.x - cInfo.center.x);
      const dimObj = createDimensionObject({
        dimensionType: mode,
        references: {
          object: {
            kind: 'object',
            objectId: targetObj.id,
            subpathIdx: 0,
            fallbackCircle: {
              center: cInfo.center,
              radius: cInfo.radius,
              rx: cInfo.rx,
              ry: cInfo.ry,
              diameter: cInfo.diameter,
              axisAng: cInfo.axisAng,
              isCircle: cInfo.isCircle,
              isEllipse: cInfo.isEllipse,
            },
          },
        },
        placement: { offset: 28, angleRad: angRad },
        measurement: cfg.measurement,
        style: cfg.style,
        associative: cfg.associative !== false,
        artboardId: artId,
        layerId,
        doc,
      });
      commitNewDimensionObject(doc, dimObj, mode === 'diameter' ? 'Criar cota de diâmetro' : 'Criar cota de raio');
      return;
    }

    // Angular dimension (2 segments OR vertex + 2 points)
    if (mode === 'angular') {
      const segHit = findClosestVectorSegment(doc, world, snapRad);
      if (!dimPending) {
        if (segHit) {
          dimPending = { mode: 'angular', stage: 1, segA: segHit.ref };
          emitDimensionStep();
          renderPreviewAndOverlays();
          return;
        }
        const vRef = findClosestDimensionReference(doc, world, snapRad, { artboardId: artId });
        dimPending = { mode: 'angular', stage: 1, vertexRef: vRef };
        emitDimensionStep();
        renderPreviewAndOverlays();
        return;
      }

      if (dimPending.segA) {
        if (!segHit) {
          callbacks.onNotify?.('Toque no 2º segmento reto para medir o ângulo.', 'warning');
          return;
        }
        const dimObj = createDimensionObject({
          dimensionType: 'angular',
          references: { segA: dimPending.segA, segB: segHit.ref },
          placement: { offset: 46, angleMode: cfg.angleMode || 'interior' },
          measurement: cfg.measurement,
          style: cfg.style,
          associative: cfg.associative !== false,
          artboardId: artId,
          layerId,
          doc,
        });
        commitNewDimensionObject(doc, dimObj, 'Criar cota angular');
        return;
      }

      const ptRef = findClosestDimensionReference(doc, world, snapRad, { artboardId: artId });
      if (!dimPending.startRef) {
        dimPending.startRef = ptRef;
        dimPending.stage = 2;
        emitDimensionStep();
        renderPreviewAndOverlays();
        return;
      }
      const vPt = dimPending.vertexRef.fallback || dimPending.vertexRef;
      const rad = Math.max(24, Math.hypot(world.x - vPt.x, world.y - vPt.y) * 0.6);
      const dimObj = createDimensionObject({
        dimensionType: 'angular',
        references: { vertex: dimPending.vertexRef, start: dimPending.startRef, end: ptRef },
        placement: { offset: rad, angleMode: cfg.angleMode || 'interior' },
        measurement: cfg.measurement,
        style: cfg.style,
        associative: cfg.associative !== false,
        artboardId: artId,
        layerId,
        doc,
      });
      commitNewDimensionObject(doc, dimObj, 'Criar cota angular');
      return;
    }

    // Linear / Horizontal / Vertical / Aligned (3 taps: start -> end -> offset position)
    const refPt = findClosestDimensionReference(doc, world, snapRad, { artboardId: artId });
    if (!dimPending || dimPending.mode !== mode) {
      dimPending = { mode, stage: 1, startRef: refPt, endRef: null };
      emitDimensionStep();
      renderPreviewAndOverlays();
      return;
    }
    if (dimPending.stage === 1) {
      dimPending.endRef = refPt;
      dimPending.stage = 2;
      emitDimensionStep();
      renderPreviewAndOverlays();
      return;
    }
    const p1 = dimPending.startRef.fallback || dimPending.startRef;
    const p2 = dimPending.endRef.fallback || dimPending.endRef;
    const dx = p2.x - p1.x;
    const dy = p2.y - p1.y;
    const len = Math.hypot(dx, dy) || 1;
    let offset = 32;
    let orientation;
    let linePos;
    if (mode === 'horizontal') {
      offset = Math.min(p1.y, p2.y) - world.y;
      linePos = world.y;
    } else if (mode === 'vertical') {
      offset = Math.min(p1.x, p2.x) - world.x;
      linePos = world.x;
    } else {
      if (mode === 'linear') {
        orientation = Math.abs(dx) > Math.abs(dy) * 2.2
          ? 'horizontal'
          : Math.abs(dy) > Math.abs(dx) * 2.2
          ? 'vertical'
          : 'aligned';
      }
      if (orientation === 'horizontal') {
        offset = Math.min(p1.y, p2.y) - world.y;
        linePos = world.y;
      } else if (orientation === 'vertical') {
        offset = Math.min(p1.x, p2.x) - world.x;
        linePos = world.x;
      } else {
        offset = (world.x - p1.x) * (dy / len) + (world.y - p1.y) * (-dx / len);
      }
    }

    const dimObj = createDimensionObject({
      dimensionType: mode,
      references: { start: dimPending.startRef, end: dimPending.endRef },
      placement: { offset, orientation, linePos },
      measurement: cfg.measurement,
      style: cfg.style,
      associative: cfg.associative !== false,
      artboardId: artId,
      layerId,
      doc,
    });
    commitNewDimensionObject(doc, dimObj, 'Criar cota técnica');
  }

  function onObjectPointerDown(e, rawId) {
    if (spacePressed || PASSTHROUGH_TOOLS.has(state.activeTool)) return;

    const doc = state.doc;
    if (state.activeTool === 'light2d' && state.lightToolConfig?.objectEmitterPick) {
      e.stopPropagation();
      capturePointer(e);
      const targetId = resolveEmitterCandidateId(rawId, doc);
      if (!targetId) {
        callbacks.onNotify?.('Selecione uma forma, caminho, texto, imagem ou grupo válido para emitir luz.', 'warning');
        return;
      }
      hoverEmitterCandidateId = null;
      callbacks.onConvertObjectToEmitter?.(targetId);
      return;
    }

    if (state.activeTool === 'textOnPath') {
      e.stopPropagation();
      capturePointer(e);
      const target = doc.objects[rawId];
      if (target && (target.kind === 'path' || target.kind === 'shape')) {
        const next = cloneDeep(doc);
        const txtObj = createTextObject(
          target.artboardId,
          target.layerId,
          target.transform.x,
          target.transform.y,
          'Texto no Caminho',
          target.transform.width,
          60
        );
        txtObj.text.textPathId = target.id;
        next.objects[txtObj.id] = txtObj;
        const layer = next.layers.find((l) => l.id === target.layerId);
        if (layer) layer.objectIds.push(txtObj.id);
        callbacks.onCommitDoc(next, 'Criar texto no caminho');
        callbacks.onSelectIds([txtObj.id]);
        callbacks.onNotify('Texto associado ao caminho!', 'success');
      } else {
        callbacks.onNotify?.('Clique em um caminho ou forma vetorial para associar o texto.', 'info');
      }
      return;
    }

    if (state.activeTool === 'text') {
      const targetId = resolveSelectableId(rawId);
      const targetObj = doc.objects[targetId];
      if (targetObj?.kind === 'text' && isObjectCanvasSelectable(doc, targetId)) {
        e.stopPropagation();
        capturePointer(e);
        const world = clientToWorld(e.clientX, e.clientY);
        const localPt = worldToLocal(targetObj, world);
        const hit = hitTestTextPosition(targetObj.text, targetObj.transform.width, targetObj.transform.height, localPt.x, localPt.y);
        callbacks.onSelectIds([targetId]);
        callbacks.onEnterTextEdit?.(targetId, hit.offset, hit.offset);
        focusTextInput();
      }
      return;
    }

    if (state.activeTool === 'objectCutter') {
      e.stopPropagation();
      capturePointer(e);
      const sess = state.objectCutterSession;
      if (!sess?.cutterId || sess.pickMode) {
        const pickedRootId = resolveSelectableId(rawId);
        const pickId = canBeCutterObject(doc, pickedRootId) ? pickedRootId : rawId;
        if (!canBeCutterObject(doc, pickId)) {
          callbacks.onNotify?.('Selecione uma forma, caminho ou grupo vetorial válido como cortador.', 'warning');
          return;
        }
        if (!isObjectCanvasSelectable(doc, pickId)) {
          callbacks.onNotify?.('Este objeto está bloqueado ou protegido.', 'warning');
          return;
        }
        callbacks.onSelectCutter?.(pickId);
        return;
      }

      const cutterDescendants = new Set(getCollectDescendants(doc, sess.cutterId));
      if (cutterDescendants.has(rawId)) {
        const lck = getEffectiveObjectLock(doc, sess.cutterId);
        if (lck.locked || lck.lockPosition) {
          callbacks.onNotify?.('O cortador está com posição bloqueada.', 'info');
          return;
        }
        const effectiveDoc = buildLiveDocProxy(doc);
        const world = clientToWorld(e.clientX, e.clientY);
        const { origTransforms, movedRoots } = collectMoveSnapshot(effectiveDoc, [sess.cutterId]);
        if (Object.keys(origTransforms).length > 0) {
          const rootObjs = movedRoots.map((id) => effectiveDoc.objects[id]).filter(Boolean);
          drag = {
            kind: 'move',
            isCutterDrag: true,
            baseDoc: doc,
            startWorld: world,
            movedRoots,
            origMultiBox: getMultiSelectionBBox(rootObjs),
            origTransforms,
            moved: false,
          };
        }
      }
      return;
    }

    if (state.activeTool === 'convert3d') {
      e.stopPropagation();
      const pickedId = resolveSelectableId(rawId);
      const targetObj = doc.objects[pickedId];
      if (!targetObj || !isObjectCanvasSelectable(doc, pickedId)) {
        callbacks.onNotify?.('Objeto bloqueado ou protegido.', 'warning');
        return;
      }
      callbacks.onSelectIds?.([pickedId]);
      callbacks.onOpenConvert3dForId?.(pickedId);
      return;
    }

    if (state.activeTool === 'waterDrop') {
      e.stopPropagation();
      const pickedId = resolveSelectableId(rawId);
      const targetObj = doc.objects[pickedId];
      if (!targetObj || !isObjectCanvasSelectable(doc, pickedId)) {
        callbacks.onNotify?.('Objeto bloqueado ou protegido.', 'warning');
        return;
      }
      callbacks.onSelectIds?.([pickedId]);
      if (canObjectUseWaterDrop(targetObj) && !targetObj.waterDrop?.enabled) {
        callbacks.onApplyWaterDropAtObj?.(pickedId, createWaterDropFromPreset(targetObj.waterDrop?.presetId || 'crystal'));
      }
      return;
    }

    if (state.activeTool === 'shapeBuilder') {
      const sbReady = Boolean(state.shapeBuilderAnalysis?.ok && state.shapeBuilderAnalysis.regions?.length > 0);
      if (sbReady && !e.shiftKey) {
        const world = clientToWorld(e.clientX, e.clientY);
        const hitReg = findShapeBuilderRegionAtPoint(state.shapeBuilderAnalysis.regions, world);
        if (hitReg) {
          e.stopPropagation();
          capturePointer(e);
          sbDragAlt = Boolean(e.altKey);
          sbDragRegionIds = [hitReg.id];
          sbDragStroke = [world];
          sbHoverRegionId = hitReg.id;
          drag = { kind: 'shapeBuilder', baseDoc: doc, startWorld: world };
          renderPreviewAndOverlays();
          return;
        }
      }
      e.stopPropagation();
      const pickedId = resolveSelectableId(rawId);
      const targetObj = doc.objects[pickedId];
      if (!targetObj || !isObjectCanvasSelectable(doc, pickedId)) {
        callbacks.onNotify?.('Objeto bloqueado ou protegido.', 'warning');
        return;
      }
      if (e.shiftKey) {
        const nextIds = state.selectedIds.includes(pickedId)
          ? state.selectedIds.filter((id) => id !== pickedId)
          : [...state.selectedIds, pickedId];
        callbacks.onSelectIds?.(nextIds);
      } else if (!state.selectedIds.includes(pickedId)) {
        const nextIds = state.selectedIds.length === 1 ? [...state.selectedIds, pickedId] : [pickedId];
        callbacks.onSelectIds?.(nextIds);
      }
      return;
    }

    if (state.activeTool === 'blend') {
      e.stopPropagation();
      const spineHandles = state.blendPreview?.ok ? (state.blendPreview.spineHandles || []) : [];
      const world = clientToWorld(e.clientX, e.clientY);
      const hitRad = (state.isTouchLayout || e.pointerType === 'touch' ? 24 : 15) / Math.max(0.1, state.zoom || 1);
      const hitSpine = spineHandles.find((h) => Math.hypot(world.x - h.mid.x, world.y - h.mid.y) <= hitRad);
      if (hitSpine) {
        capturePointer(e);
        drag = { kind: 'blendSpine', spineHandle: hitSpine, lastArc: hitSpine.arcCurve };
        svg.style.cursor = 'grabbing';
        renderPreviewAndOverlays();
        return;
      }
      const sourceCenters = state.blendPreview?.ok ? (state.blendPreview.sourceCenters || []) : [];
      const hitCenter = sourceCenters.find((sc) => Math.hypot(world.x - sc.x, world.y - sc.y) <= hitRad);
      if (hitCenter) {
        const badgeObj = doc.objects[hitCenter.id];
        if (badgeObj && isObjectCanvasSelectable(doc, hitCenter.id)) {
          capturePointer(e);
          drag = {
            kind: 'blendMove',
            objectId: hitCenter.id,
            sourceIndex: hitCenter.index,
            baseDoc: doc,
            startWorld: world,
            origTransform: { ...badgeObj.transform },
            moved: false,
            fromBadge: true,
          };
          svg.style.cursor = 'grabbing';
          renderPreviewAndOverlays();
          return;
        }
      }
      const pickedId = resolveSelectableId(rawId);
      const targetObj = doc.objects[pickedId];
      if (!targetObj || !canObjectBeBlended(targetObj)) {
        callbacks.onNotify?.('Selecione formas ou caminhos vetoriais para mesclar.', 'warning');
        return;
      }
      if (!isObjectCanvasSelectable(doc, pickedId)) {
        callbacks.onNotify?.('Objeto bloqueado ou protegido.', 'warning');
        return;
      }
      if (state.selectedIds.includes(pickedId)) {
        // Allow dragging already-selected A/B objects directly on canvas to adjust positions before applying;
        // a clean click without dragging still toggles/deselects it on pointerup.
        capturePointer(e);
        const srcIdx = Math.max(1, state.selectedIds.indexOf(pickedId) + 1);
        drag = {
          kind: 'blendMove',
          objectId: pickedId,
          sourceIndex: srcIdx,
          baseDoc: doc,
          startWorld: world,
          origTransform: { ...targetObj.transform },
          moved: false,
          fromBadge: false,
        };
        svg.style.cursor = 'grabbing';
        renderPreviewAndOverlays();
        return;
      }
      callbacks.onSelectIds?.([...state.selectedIds, pickedId]);
      return;
    }

    if (state.activeTool === 'envelopeDistort') {
      e.stopPropagation();
      const envHandles = state.envelopePreview?.ok ? (state.envelopePreview.handles || []) : [];
      const world = clientToWorld(e.clientX, e.clientY);
      const hitRad = (state.isTouchLayout || e.pointerType === 'touch' ? 24 : 15) / Math.max(0.1, state.zoom || 1);
      const hitH = envHandles.find((h) => Math.hypot(world.x - h.x, world.y - h.y) <= hitRad);
      if (hitH) {
        capturePointer(e);
        const basePts = hitH.kind === 'mesh'
          ? (state.envelopePreview.gridPts || createDefaultMeshPoints(state.envelopePreview.bounds, state.envelopePreview.meshRows, state.envelopePreview.meshCols)).map((p) => ({ ...p }))
          : (state.envelopePreview.cornerPts || createDefaultCornerPoints(state.envelopePreview.bounds)).map((p) => ({ ...p }));
        drag = { kind: 'envelopeHandle', handleKind: hitH.kind, handleIndex: hitH.index, pts: basePts };
        svg.style.cursor = 'grabbing';
        renderPreviewAndOverlays();
        return;
      }
      const pickedId = resolveSelectableId(rawId);
      const targetObj = doc.objects[pickedId];
      if (!targetObj || !canObjectBeEnveloped(targetObj)) {
        callbacks.onNotify?.('Selecione formas, caminhos ou grupos vetoriais.', 'warning');
        return;
      }
      if (!isObjectCanvasSelectable(doc, pickedId)) {
        callbacks.onNotify?.('Objeto bloqueado ou protegido.', 'warning');
        return;
      }
      if (e.shiftKey) {
        const nextIds = state.selectedIds.includes(pickedId)
          ? state.selectedIds.filter((id) => id !== pickedId)
          : [...state.selectedIds, pickedId];
        callbacks.onSelectIds?.(nextIds);
      } else {
        callbacks.onSelectIds?.([pickedId]);
      }
      return;
    }

    if (state.activeTool === 'neuralShape') {
      e.stopPropagation();
      const clickedObj = doc.objects[rawId];
      if (!clickedObj || clickedObj.kind === 'text' || clickedObj.kind === 'image' || clickedObj.kind === 'video') {
        callbacks.onNotify?.('Clique em uma forma ou caminho vetorial para identificar.', 'info');
        return;
      }
      if (clickedObj.kind === 'group') {
        callbacks.onNotify?.('Clique diretamente em uma forma dentro do grupo.', 'info');
        return;
      }
      callbacks.onNeuralShapePick?.(rawId);
      return;
    }

    if (state.activeTool !== 'select' && state.activeTool !== 'pathfinder' && state.activeTool !== 'direct') return;
    e.stopPropagation();
    capturePointer(e);

    const resolvedId = state.activeTool === 'direct' ? rawId : resolveSelectableId(rawId);
    const targetId = (state.activeTool === 'select' || state.activeTool === 'pathfinder') && !e.shiftKey && state.selectedIds.includes(rawId)
      ? rawId
      : resolvedId;
    const obj = doc.objects[targetId];
    if (!obj || !isObjectCanvasSelectable(doc, targetId)) {
      callbacks.onNotify?.('Item bloqueado ou em camada protegida.', 'warning');
      return;
    }

    // Direct canvas character/word selection when already editing this text object
    if (obj.kind === 'text' && state.textEdit?.textId === targetId) {
      flushTypingCommit();
      const world = clientToWorld(e.clientX, e.clientY);
      const localPt = worldToLocal(obj, world);
      const hit = hitTestTextPosition(obj.text, obj.transform.width, obj.transform.height, localPt.x, localPt.y);
      let nextAnchor = hit.offset;
      let nextFocus = hit.offset;
      if (e.detail === 2) {
        const wb = findWordBoundsAt(obj.text.content, hit.offset);
        nextAnchor = wb.start;
        nextFocus = wb.end;
      } else if (e.detail >= 3) {
        nextAnchor = 0;
        nextFocus = obj.text.content.length;
      } else if (e.shiftKey) {
        nextAnchor = state.textEdit.anchor;
        nextFocus = hit.offset;
      }
      callbacks.onTextSelectionChange?.(nextAnchor, nextFocus, null);
      drag = { kind: 'textSelect', textObj: obj, anchor: nextAnchor };
      focusTextInput();
      return;
    }

    if (state.textEdit && state.textEdit.textId !== targetId) {
      flushTypingCommit();
      callbacks.onExitTextEdit?.();
    }

    if (state.activeTool === 'direct') {
      if (obj.kind === 'shape') {
        const next = cloneDeep(doc);
        const { anchors, closed } = shapeToAnchors(obj);
        next.objects[obj.id] = { ...cloneDeep(obj), kind: 'path', anchors, closed };
        callbacks.onSelectIds([obj.id]);
        callbacks.onCommitDoc(next, 'Converter forma em caminho editável');
        return;
      }
      if (state.selectedIds.includes(targetId)) {
        const world = clientToWorld(e.clientX, e.clientY);
        drag = { kind: 'marquee', startWorld: world, currentWorld: world };
        renderPreviewAndOverlays();
        return;
      }
      callbacks.onSelectIds([targetId]);
      return;
    }

    let nextSelected = state.selectedIds;
    if (e.shiftKey) {
      nextSelected = state.selectedIds.includes(targetId)
        ? state.selectedIds.filter((id) => id !== targetId)
        : [...state.selectedIds, targetId];
    } else if (!state.selectedIds.includes(targetId)) {
      nextSelected = [targetId];
    }
    callbacks.onSelectIds(nextSelected);

    const effLock = getEffectiveObjectLock(doc, targetId);
    if (effLock.lockPosition) {
      callbacks.onNotify?.('Posição bloqueada para este objeto.', 'info');
      return;
    }

    const world = clientToWorld(e.clientX, e.clientY);
    const { origTransforms, movedRoots } = collectMoveSnapshot(doc, nextSelected);
    if (Object.keys(origTransforms).length > 0) {
      const rootObjs = movedRoots.map((id) => doc.objects[id]).filter(Boolean);
      const origMultiBox = getMultiSelectionBBox(rootObjs);
      drag = {
        kind: 'move',
        baseDoc: doc,
        startWorld: world,
        movedRoots,
        origMultiBox,
        origTransforms,
        moved: false,
      };
    }
  }

  function onObjectDoubleClick(e, rawId) {
    if (spacePressed || PASSTHROUGH_TOOLS.has(state.activeTool)) return;
    if (state.activeTool !== 'select' && state.activeTool !== 'direct' && state.activeTool !== 'text') return;
    e.stopPropagation();
    const targetId = resolveSelectableId(rawId);
    const obj = state.doc.objects[targetId];
    if (!obj) return;
    if (obj.kind === 'text') {
      const world = clientToWorld(e.clientX, e.clientY);
      const localPt = worldToLocal(obj, world);
      const hit = hitTestTextPosition(obj.text, obj.transform.width, obj.transform.height, localPt.x, localPt.y);
      if (state.textEdit?.textId === obj.id) {
        const wb = findWordBoundsAt(obj.text.content, hit.offset);
        callbacks.onTextSelectionChange?.(wb.start, wb.end, null);
      } else {
        callbacks.onSelectIds([obj.id]);
        const isPlaceholder = obj.text.content === 'Novo Texto';
        callbacks.onEnterTextEdit?.(obj.id, isPlaceholder ? 0 : hit.offset, isPlaceholder ? obj.text.content.length : hit.offset);
      }
      window.setTimeout(() => focusTextInput(), 0);
    } else if (obj.kind === 'group') {
      callbacks.onEnterGroup(obj.id);
      callbacks.onNotify(`Editando grupo: ${obj.name}`, 'info');
    }
  }

  rulerH.addEventListener('pointerdown', (e) => {
    capturePointer(e);
    const w = clientToWorld(e.clientX, e.clientY);
    drag = { kind: 'dragGuide', orientation: 'horizontal', guideId: null, pos: w.y };
    renderPreviewAndOverlays();
  });

  rulerV.addEventListener('pointerdown', (e) => {
    capturePointer(e);
    const w = clientToWorld(e.clientX, e.clientY);
    drag = { kind: 'dragGuide', orientation: 'vertical', guideId: null, pos: w.x };
    renderPreviewAndOverlays();
  });

  function abortActiveDragForPinch() {
    if (rafId !== null) {
      window.cancelAnimationFrame(rafId);
      rafId = null;
    }
    pendingMoveEvent = null;
    const active = drag;
    drag = { kind: 'none' };
    snapGuides = [];
    snapIndicators = [];
    lastMagneticSnap = null;
    lastBoxSnap = null;
    snappedVertexId = null;
    endpointDragPreview = null;
    cornerDragInfo = null;
    penDraggingHandle = false;
    penRepositionLast = false;
    penSegmentDragActive = false;
    pendingPenTouch = null;
    restorePenGestureSnapshot();
    if (active.kind === 'pencil') {
      pencilCursorWorld = null;
    }
    if (active.kind === 'knifeFree' || active.kind === 'knifeStraight') {
      knifeActiveStroke = [];
    }
    if (active.kind === 'shapeBuilder') {
      sbDragRegionIds = [];
      sbDragStroke = [];
      sbDragAlt = false;
    }
    if (active.kind === 'eyedropperPoint' || active.kind === 'eyedropperArea') {
      eyedropperCursor = null;
      loupeOverlay.hide();
    }
    if (active.kind === 'lasso') {
      lassoLiveAnalysis = null;
    }
    if (active.baseDoc) {
      restoreDomFromBaseDoc(active.baseDoc);
      if (active.kind === 'blendMove' && state.activeTool === 'blend') {
        state.blendPreview = computeBlendPreview(active.baseDoc, state.selectedIds, state.blendConfig);
      }
    }
    renderSnapGuides();
    renderPreviewAndOverlays();
  }

  // Capture-phase listener so 2-finger pinch works even when 1st finger started on an object or handle
  svg.addEventListener('pointerdown', (e) => {
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (activePointers.size >= 2) {
      e.stopPropagation();
      e.preventDefault();
      pinchUsedInSequence = true;
      abortActiveDragForPinch();
      ignoreSinglePointerUntilZero = true;
      if (activePointers.size === 2) {
        const pts = Array.from(activePointers.values());
        const ptsSvg = pts.map((p) => clientToSvgScreen(p.x, p.y));
        const midSvg = { x: (ptsSvg[0].x + ptsSvg[1].x) / 2, y: (ptsSvg[0].y + ptsSvg[1].y) / 2 };
        const d = Math.max(8, Math.hypot(ptsSvg[1].x - ptsSvg[0].x, ptsSvg[1].y - ptsSvg[0].y));
        const worldMid = {
          x: (midSvg.x - state.pan.x) / Math.max(MIN_ZOOM, state.zoom),
          y: (midSvg.y - state.pan.y) / Math.max(MIN_ZOOM, state.zoom),
        };
        pinchStart = {
          dist: d,
          zoom: state.zoom,
          pan: { ...state.pan },
          midSvg,
          worldMid,
        };
      }
    }
  }, { capture: true });

  svg.addEventListener('pointerdown', (e) => {
    if (activePointers.size >= 2 || ignoreSinglePointerUntilZero) return;
    if (
      (state.activeTool === 'pathEraser' || state.activeTool === 'livePaint' || state.activeTool === 'widthTool') &&
      e.button !== 1 &&
      !spacePressed
    ) {
      return;
    }

    capturePointer(e);

    if (e.button === 1 || state.activeTool === 'hand' || spacePressed) {
      drag = { kind: 'pan', startClient: { x: e.clientX, y: e.clientY }, startPan: { ...state.pan } };
      return;
    }

    if (state.activeTool === 'zoom') {
      const worldPt = clientToWorld(e.clientX, e.clientY);
      drag = {
        kind: 'zoomMarquee',
        startClient: { x: e.clientX, y: e.clientY },
        startWorld: worldPt,
        currentWorld: worldPt,
        zoomOut: Boolean(e.altKey || state.zoomMode === 'out'),
      };
      return;
    }

    const world = clientToWorld(e.clientX, e.clientY);
    const tool = state.activeTool;

    if (tool === 'eyedropper') {
      const cfg = state.eyedropperConfig || {};
      const isTouch = state.isTouchLayout || e.pointerType === 'touch';
      const activeArt = state.doc?.artboards?.find((a) => a.id === state.doc.activeArtboardId) || state.doc?.artboards?.[0];
      if (activeArt) compositeSampler.ensureArtboardRaster(state.doc, activeArt, { zoom: state.zoom, onReady: handleEyedropperRasterReady });
      if (cfg.captureMode === 'area') {
        drag = { kind: 'eyedropperArea', startWorld: world, currentWorld: world, isTouch };
        updateEyedropperLoupe(e.clientX, e.clientY, world, false, e.altKey, isTouch);
        renderPreviewAndOverlays();
        return;
      }
      drag = { kind: 'eyedropperPoint', isTouch };
      updateEyedropperLoupe(e.clientX, e.clientY, world, true, e.altKey, isTouch);
      return;
    }

    if (tool === 'dimension') {
      const hitEl = e.target?.closest?.('[data-obj-id]');
      const hitId = hitEl ? hitEl.getAttribute('data-obj-id') : null;
      handleDimensionTap(state.doc, world, hitId, e.pointerType === 'touch' || state.isTouchLayout);
      return;
    }

    if (tool === 'shapeBuilder' && state.shapeBuilderAnalysis?.ok && state.shapeBuilderAnalysis.regions?.length > 0 && !e.shiftKey) {
      const hitReg = findShapeBuilderRegionAtPoint(state.shapeBuilderAnalysis.regions, world);
      if (hitReg) {
        sbDragAlt = Boolean(e.altKey);
        sbDragRegionIds = [hitReg.id];
        sbDragStroke = [world];
        sbHoverRegionId = hitReg.id;
        drag = { kind: 'shapeBuilder', baseDoc: state.doc, startWorld: world };
        renderPreviewAndOverlays();
        return;
      }
    }

    if (tool === 'blend' && state.blendPreview?.ok) {
      const spineHandles = state.blendPreview.spineHandles || [];
      const hitRad = (state.isTouchLayout || e.pointerType === 'touch' ? 24 : 15) / Math.max(0.1, state.zoom || 1);
      const hitSpine = spineHandles.find((h) => Math.hypot(world.x - h.mid.x, world.y - h.mid.y) <= hitRad);
      if (hitSpine) {
        drag = { kind: 'blendSpine', spineHandle: hitSpine, lastArc: hitSpine.arcCurve };
        svg.style.cursor = 'grabbing';
        renderPreviewAndOverlays();
        return;
      }
      const sourceCenters = state.blendPreview.sourceCenters || [];
      const hitCenter = sourceCenters.find((sc) => Math.hypot(world.x - sc.x, world.y - sc.y) <= hitRad);
      if (hitCenter) {
        const badgeObj = state.doc?.objects?.[hitCenter.id];
        if (badgeObj && isObjectCanvasSelectable(state.doc, hitCenter.id)) {
          drag = {
            kind: 'blendMove',
            objectId: hitCenter.id,
            sourceIndex: hitCenter.index,
            baseDoc: state.doc,
            startWorld: world,
            origTransform: { ...badgeObj.transform },
            moved: false,
            fromBadge: true,
          };
          svg.style.cursor = 'grabbing';
          renderPreviewAndOverlays();
          return;
        }
      }
    }

    if (tool === 'envelopeDistort' && state.envelopePreview?.ok) {
      const envHandles = state.envelopePreview.handles || [];
      const hitRad = (state.isTouchLayout || e.pointerType === 'touch' ? 24 : 15) / Math.max(0.1, state.zoom || 1);
      const hitH = envHandles.find((h) => Math.hypot(world.x - h.x, world.y - h.y) <= hitRad);
      if (hitH) {
        const basePts = hitH.kind === 'mesh'
          ? (state.envelopePreview.gridPts || createDefaultMeshPoints(state.envelopePreview.bounds, state.envelopePreview.meshRows, state.envelopePreview.meshCols)).map((p) => ({ ...p }))
          : (state.envelopePreview.cornerPts || createDefaultCornerPoints(state.envelopePreview.bounds)).map((p) => ({ ...p }));
        drag = { kind: 'envelopeHandle', handleKind: hitH.kind, handleIndex: hitH.index, pts: basePts };
        svg.style.cursor = 'grabbing';
        renderPreviewAndOverlays();
        return;
      }
    }

    if (tool === 'compass') {
      const cfg = normalizeCompassConfig(state.compassConfig);
      const hitPart = hitTestCompassPart(cfg, world, state.zoom);
      if (hitPart === 'pivot') {
        if (cfg.pinned) {
          callbacks.onNotify?.('Compasso fixado — clique em "Fixado" para mover o pivô.', 'info');
          return;
        }
        drag = {
          kind: 'compassPivot',
          baseCfg: cfg,
          currentCfg: cfg,
        };
        compassHoverPart = 'pivot';
        renderPreviewAndOverlays();
        return;
      }
      if (hitPart === 'hinge') {
        if (cfg.pinned) {
          callbacks.onNotify?.('Compasso fixado — clique em "Fixado" para reposicionar.', 'info');
          return;
        }
        drag = {
          kind: 'compassMoveAll',
          startWorld: world,
          baseCfg: cfg,
          currentCfg: cfg,
        };
        compassHoverPart = 'hinge';
        renderPreviewAndOverlays();
        return;
      }
      if (hitPart === 'radius') {
        if (cfg.pinned) {
          callbacks.onNotify?.('Compasso fixado — clique em "Fixado" para alterar o raio.', 'info');
          return;
        }
        drag = {
          kind: 'compassRadius',
          baseCfg: cfg,
          currentCfg: cfg,
        };
        compassHoverPart = 'radius';
        renderPreviewAndOverlays();
        return;
      }
      if (hitPart === 'end') {
        drag = {
          kind: 'compassEndAngle',
          baseCfg: cfg,
          currentCfg: cfg,
        };
        compassHoverPart = 'end';
        renderPreviewAndOverlays();
        return;
      }
      if (hitPart === 'lead') {
        if (cfg.dragAction === 'sweep') {
          const startPointerDeg = normalizeAngleDeg((Math.atan2(world.y - cfg.centerY, world.x - cfg.centerX) * 180) / Math.PI);
          drag = {
            kind: 'compassSweep',
            baseCfg: cfg,
            currentCfg: cfg,
            lastPointerDeg: startPointerDeg,
            accumulatedSweep: 0,
          };
          compassSweepPreview = 1;
          compassHoverPart = 'lead';
        } else {
          if (cfg.pinned) {
            callbacks.onNotify?.('Compasso fixado — desafixe para ajustar abertura/ângulo ou mude para "Arrastar: Traçar".', 'info');
            return;
          }
          drag = {
            kind: 'compassLeadAdjust',
            baseCfg: cfg,
            currentCfg: cfg,
          };
          compassHoverPart = 'lead';
        }
        renderPreviewAndOverlays();
        return;
      }
      if (cfg.pinned) {
        return;
      }
      // Empty canvas click: reposition pivot magnetically and drag outward to set opening radius
      const snapRes = computeMagneticPointSnap(state.doc, world, {
        zoom: state.zoom,
        toolId: 'compass',
        snapCache: getSnapCache(state.doc, 'compass'),
        lastSnap: lastMagneticSnap,
        isTouchLayout: state.isTouchLayout,
        event: e,
      });
      lastMagneticSnap = snapRes.target;
      snapIndicators = snapRes.indicators;
      const pivotPt = snapRes.snapped ? { x: snapRes.x, y: snapRes.y } : world;
      const placed = normalizeCompassConfig({
        ...cfg,
        centerX: pivotPt.x,
        centerY: pivotPt.y,
        initialized: true,
      });
      state.compassConfig = placed;
      drag = {
        kind: 'compassPlaceRadius',
        startPivot: pivotPt,
        baseCfg: placed,
        currentCfg: placed,
        moved: false,
      };
      renderSnapGuides();
      renderPreviewAndOverlays();
      return;
    }

    if (tool === 'knife') {
      const mode = state.knifeConfig?.drawMode || 'free';
      const snapRes = computeMagneticPointSnap(state.doc, world, {
        zoom: state.zoom,
        toolId: 'knife',
        referenceAnchorWorld: mode === 'multipoint' && knifeActiveStroke.length > 0 ? knifeActiveStroke[knifeActiveStroke.length - 1] : null,
        snapCache: getSnapCache(state.doc, 'knife'),
        lastSnap: lastMagneticSnap,
        isTouchLayout: state.isTouchLayout,
        event: e,
      });
      lastMagneticSnap = snapRes.target;
      snapIndicators = snapRes.indicators;
      const kPt = snapRes.snapped ? { x: snapRes.x, y: snapRes.y } : world;
      renderSnapGuides();

      if (mode === 'straight') {
        knifeActiveStroke = [kPt, kPt];
        drag = { kind: 'knifeStraight', startWorld: kPt };
        updateKnifePreview();
        return;
      }
      if (mode === 'multipoint') {
        let pt = kPt;
        if (e.shiftKey && knifeActiveStroke.length > 0 && !snapRes.snapped) {
          const last = knifeActiveStroke[knifeActiveStroke.length - 1];
          const ang = Math.round((Math.atan2(world.y - last.y, world.x - last.x) * 180) / Math.PI / 15) * 15;
          const len = Math.hypot(world.x - last.x, world.y - last.y);
          const rad = (ang * Math.PI) / 180;
          pt = { x: last.x + Math.cos(rad) * len, y: last.y + Math.sin(rad) * len };
        }
        if (e.detail >= 2 && knifeActiveStroke.length >= 2) {
          confirmKnife();
          return;
        }
        knifeActiveStroke.push(pt);
        knifeCursorWorld = pt;
        updateKnifePreview();
        return;
      }
      // 'free' mode
      knifeActiveStroke = [kPt];
      drag = { kind: 'knifeFree', startWorld: kPt };
      updateKnifePreview();
      return;
    }

    if (state.textEdit) {
      flushTypingCommit();
      callbacks.onExitTextEdit?.();
    }

    if (tool === 'select' || tool === 'pathfinder') {
      if (!e.shiftKey) callbacks.onSelectIds([]);
      if (getActiveIsolatedItem()) callbacks.onEnterGroup(null);
      drag = { kind: 'marquee', startWorld: world, currentWorld: world };
      renderPreviewAndOverlays();
      return;
    }

    if (tool === 'direct') {
      if (!e.shiftKey) {
        callbacks.onSelectVertices([]);
        callbacks.onSelectSegments?.([]);
      }
      drag = { kind: 'marquee', startWorld: world, currentWorld: world };
      renderPreviewAndOverlays();
      return;
    }

    if (tool === 'lasso') {
      lassoLiveAnalysis = null;
      drag = {
        kind: 'lasso',
        points: [world],
        startWorld: world,
        startClient: { x: e.clientX, y: e.clientY },
        currentClient: { x: e.clientX, y: e.clientY },
        shiftKey: Boolean(e.shiftKey),
        altKey: Boolean(e.altKey),
      };
      renderPreviewAndOverlays();
      return;
    }

    if (isPenToolActive(tool)) {
      const now = performance.now();
      if (now < wheelZoomUntil) return;
      if (e.pointerType === 'touch') {
        if (now < pinchCooldownUntil) return;
        // Defer placing the anchor until either a clean single-finger release
        // or a confirmed single-finger drag, so 2-finger pinch-to-zoom never drops stray points.
        pendingPenTouch = {
          pointerId: e.pointerId,
          toolId: tool,
          startClient: { x: e.clientX, y: e.clientY },
          startWorld: world,
          ev: {
            shiftKey: Boolean(e.shiftKey),
            altKey: Boolean(e.altKey),
            ctrlKey: Boolean(e.ctrlKey),
            metaKey: Boolean(e.metaKey),
          },
        };
        penCursor = world;
        renderPreviewAndOverlays();
        return;
      }
      savePenGestureSnapshot();
      executePenPointPlacement(world, tool, e, { isTouchTap: false });
      return;
    }

    if (tool === 'pencil') {
      const now = performance.now();
      if (now < wheelZoomUntil || (e.pointerType === 'touch' && now < pinchCooldownUntil)) return;
      const brushMode = state.doc.pencilBrushMode || 'free';
      let pt = world;
      if (brushMode === 'free') {
        const snapRes = computeMagneticPointSnap(state.doc, world, {
          zoom: state.zoom,
          toolId: 'draw',
          snapCache: getSnapCache(state.doc, 'draw'),
          isTouchLayout: state.isTouchLayout,
          event: e,
        });
        pt = snapRes.snapped ? { x: snapRes.x, y: snapRes.y } : world;
        snapIndicators = snapRes.indicators;
      } else {
        snapIndicators = [];
      }
      renderSnapGuides();
      const session = createBrushSession(brushMode, state.doc, pt, state.zoom);
      pencilCursorWorld = pt;
      drag = {
        kind: 'pencil',
        brushMode,
        session,
        brushCfg: resolveBrushConfig(state.doc),
      };
      renderPreviewAndOverlays();
      return;
    }

    if (['rect', 'roundedRect', 'ellipse', 'circle', 'polygon', 'star', 'line'].includes(tool)) {
      const snapRes = computeMagneticPointSnap(state.doc, world, {
        zoom: state.zoom,
        toolId: 'draw',
        snapCache: getSnapCache(state.doc, 'draw'),
        isTouchLayout: state.isTouchLayout,
        event: e,
      });
      const pt = snapRes.snapped ? { x: snapRes.x, y: snapRes.y } : world;
      snapIndicators = snapRes.indicators;
      renderSnapGuides();
      drag = { kind: 'drawShape', shapeKind: tool, startWorld: pt, currentWorld: pt, shiftKey: Boolean(e.shiftKey) };
      renderPreviewAndOverlays();
      return;
    }

    if (tool === 'artboard') {
      const artList = liveArtboards || state.doc?.artboards || [];
      // Hit test existing artboards (active first, then reverse paint order)
      const hitArt =
        artList.find((a) => a.id === state.doc?.activeArtboardId && world.x >= a.x && world.x <= a.x + a.width && world.y >= a.y && world.y <= a.y + a.height) ||
        [...artList].reverse().find((a) => world.x >= a.x && world.x <= a.x + a.width && world.y >= a.y && world.y <= a.y + a.height);

      if (hitArt) {
        if (hitArt.id !== state.doc.activeArtboardId) callbacks.onSelectArtboard?.(hitArt.id);
        const origObjTransforms = new Map();
        const moveObjects = state.artboardConfig?.moveObjectsWithArtboard !== false;
        if (moveObjects) {
          Object.values(state.doc.objects || {}).forEach((o) => {
            if (o && o.artboardId === hitArt.id && o.transform) {
              origObjTransforms.set(o.id, { ...o.transform });
            }
          });
        }
        capturePointer(e);
        drag = {
          kind: 'moveArtboard',
          baseDoc: state.doc,
          artId: hitArt.id,
          startWorld: world,
          origArt: { ...hitArt },
          currentRect: { x: hitArt.x, y: hitArt.y, width: hitArt.width, height: hitArt.height },
          moveObjects,
          altDuplicate: Boolean(e.altKey),
          origObjTransforms,
        };
        renderPreviewAndOverlays();
        renderSelectionOverlay();
        return;
      }

      const snapRes = computeMagneticPointSnap(state.doc, world, {
        zoom: state.zoom,
        toolId: 'artboard',
        snapCache: getSnapCache(state.doc, 'artboard'),
        isTouchLayout: state.isTouchLayout,
        event: e,
      });
      const pt = snapRes.snapped ? { x: snapRes.x, y: snapRes.y } : world;
      capturePointer(e);
      drag = {
        kind: 'drawArtboard',
        startWorld: pt,
        currentWorld: pt,
        shiftKey: Boolean(e.shiftKey),
        altKey: Boolean(e.altKey),
      };
      renderPreviewAndOverlays();
      return;
    }

    if (tool === 'light2d') {
      const doc = state.doc;
      if (!doc) return;
      if (state.lightToolConfig?.objectEmitterPick) {
        hoverEmitterCandidateId = null;
        renderPreviewAndOverlays();
        callbacks.onNotify?.('Clique sobre um objeto da prancheta para transformá-lo em emissor de luz.', 'info');
        return;
      }
      const snapRes = computeMagneticPointSnap(doc, world, {
        zoom: state.zoom,
        toolId: 'draw',
        snapCache: getSnapCache(doc, 'draw'),
        isTouchLayout: state.isTouchLayout,
        event: e,
      });
      const pt = snapRes.snapped ? { x: snapRes.x, y: snapRes.y } : world;
      snapIndicators = snapRes.indicators;
      renderSnapGuides();

      const artboards = doc.artboards || [];
      const containingArt =
        artboards.find((a) => pt.x >= a.x && pt.x <= a.x + a.width && pt.y >= a.y && pt.y <= a.y + a.height) ||
        artboards.find((a) => a.id === doc.activeArtboardId) ||
        artboards[0];
      if (!containingArt) return;

      const artLayer =
        doc.layers.find((l) => l.id === doc.activeLayerId && (l.scope === 'global' || l.artboardId === containingArt.id)) ||
        doc.layers.find((l) => l.artboardId === containingArt.id) ||
        doc.layers[0];
      const lightToolCfg = state.lightToolConfig || DEFAULT_LIGHT_TOOL_CONFIG;
      const newLight = createLightObject(containingArt.id, artLayer?.id || doc.activeLayerId, pt.x, pt.y, {
        ...lightToolCfg,
        radius: 140,
      });
      drag = {
        kind: 'lightCreate',
        baseDoc: doc,
        artboardId: containingArt.id,
        layerId: artLayer?.id || doc.activeLayerId,
        startWorld: pt,
        currentWorld: pt,
        lightObj: newLight,
        moved: false,
      };
      scheduleLightingRefresh();
      renderPreviewAndOverlays();
      return;
    }

    if (tool === 'glassHeat') {
      const doc = state.doc;
      if (!doc) return;
      const heatDrag = {
        kind: 'glassHeat',
        baseDoc: doc,
        workingObjects: new Map(),
        touchedIds: new Set(),
        lastStampPt: null,
        lastTouchTime: 0,
        moved: false,
      };
      drag = heatDrag;
      applyGlassHeatStamp(heatDrag, world, true);
      renderPreviewAndOverlays();
      return;
    }

    if (tool === 'text') {
      const next = cloneDeep(state.doc);
      const txtObj = createTextObject(next.activeArtboardId, next.activeLayerId, world.x, world.y, 'Novo Texto', 340, 80);
      fitTextObjectBounds(txtObj);
      next.objects[txtObj.id] = txtObj;
      const layer = next.layers.find((l) => l.id === next.activeLayerId) ?? next.layers[0];
      if (layer) layer.objectIds.push(txtObj.id);
      callbacks.onCommitDoc(next, 'Inserir texto');
      callbacks.onSelectIds([txtObj.id]);
      callbacks.onEnterTextEdit?.(txtObj.id, 0, txtObj.text.content.length);
      window.setTimeout(() => focusTextInput(), 0);
    }
  });

  function resolveGlassHeatTargetAtWorld(doc, worldPt) {
    if (!doc) return null;
    const hit = findTopObjectAtWorldPoint(doc, worldPt, { getEffectiveObj });
    if (hit?.obj && canObjectUseLiquidGlass(hit.obj)) {
      const lock = getEffectiveObjectLock(doc, hit.obj.id);
      if (!lock?.locked && !lock?.lockContent) return hit.obj;
    }
    return null;
  }

  function applyGlassHeatStamp(heatDrag, worldPt, isInitial = false) {
    const doc = heatDrag.baseDoc || state.doc;
    if (!doc || !worldPt) return false;
    if (!isInitial && heatDrag.lastStampPt && Math.hypot(worldPt.x - heatDrag.lastStampPt.x, worldPt.y - heatDrag.lastStampPt.y) < 7 / Math.max(0.25, state.zoom)) {
      return false;
    }
    heatDrag.lastStampPt = { x: worldPt.x, y: worldPt.y };

    const cfg = { ...DEFAULT_GLASS_HEAT_TOOL_CONFIG, ...(state.glassHeatConfig || {}) };
    const hitObj = resolveGlassHeatTargetAtWorld(doc, worldPt);
    if (!hitObj) {
      if (isInitial) {
        callbacks.onNotify?.('Clique ou arraste sobre uma forma, texto ou objeto Liquid Glass para aquecer.', 'info');
      }
      return false;
    }

    const baseEffective = heatDrag.workingObjects.get(hitObj.id) || getEffectiveObj(hitObj.id, doc) || hitObj;
    if (!hasActiveLiquidGlass(baseEffective) && !cfg.autoEnableGlass) {
      if (isInitial) {
        callbacks.onNotify?.('Ative o Liquid Glass no objeto ou habilite Auto-Vidro na barra.', 'info');
      }
      return false;
    }

    const working = heatDrag.workingObjects.has(hitObj.id)
      ? heatDrag.workingObjects.get(hitObj.id)
      : cloneDeep(baseEffective);

    if (!working.liquidGlass?.enabled) {
      working.liquidGlass = createLiquidGlassFromPreset('crystal', {
        keepObjectFill: true,
        temperature: 20,
      });
    } else {
      working.liquidGlass = normalizeLiquidGlassConfig(working.liquidGlass);
    }

    const targetTemp = cfg.mode === 'cool' ? 20 : clamp(Number(cfg.targetTemperature ?? 1450), 0, 3000);
    const prevTemp = Number(working.liquidGlass.temperature ?? 20);
    const localBox = computeObjectLocalTightBox(working, doc);
    const localPt = worldToLocal(working, worldPt);
    const maxDim = Math.max(24, localBox.width, localBox.height);
    const radiusNorm = clamp((cfg.brushRadius || 68) / maxDim, 0.08, 1.15);
    const nx = clamp((localPt.x - localBox.minX) / Math.max(1, localBox.width), -0.05, 1.05);
    const ny = clamp((localPt.y - localBox.minY) / Math.max(1, localBox.height), -0.05, 1.05);

    if (cfg.applyScope === 'whole') {
      const alpha = isInitial ? 0.65 : 0.35;
      const nextT = Math.abs(targetTemp - prevTemp) <= 35 ? targetTemp : Math.round(prevTemp + (targetTemp - prevTemp) * alpha);
      working.liquidGlass.temperature = clamp(nextT, 0, 3000);
      if (cfg.mode === 'cool') {
        working.liquidGlass.heatZones = (working.liquidGlass.heatZones || [])
          .map((z) => ({ ...z, temp: Math.round(20 + (z.temp - 20) * 0.45) }))
          .filter((z) => z.temp > 45);
      }
    } else {
      const zones = Array.isArray(working.liquidGlass.heatZones) ? [...working.liquidGlass.heatZones] : [];
      if (cfg.mode === 'cool') {
        const cooled = zones
          .map((z) => {
            const dist = Math.hypot((z.nx - nx) * localBox.width, (z.ny - ny) * localBox.height);
            if (dist <= (cfg.brushRadius || 68) * 1.35) {
              return { ...z, temp: Math.round(20 + (z.temp - 20) * 0.35) };
            }
            return z;
          })
          .filter((z) => z.temp > 45);
        working.liquidGlass.heatZones = cooled;
        working.liquidGlass.temperature = Math.round(20 + (prevTemp - 20) * 0.72);
      } else {
        const matchIdx = zones.findIndex(
          (z) => Math.hypot(z.nx - nx, z.ny - ny) <= radiusNorm * 0.36
        );
        if (matchIdx >= 0) {
          const curZ = zones[matchIdx];
          const nextZTemp = Math.abs(targetTemp - curZ.temp) <= 40
            ? targetTemp
            : Math.round(curZ.temp + (targetTemp - curZ.temp) * (isInitial ? 0.7 : 0.45));
          zones[matchIdx] = {
            nx: Number(((curZ.nx + nx) * 0.5).toFixed(4)),
            ny: Number(((curZ.ny + ny) * 0.5).toFixed(4)),
            radiusNorm: Number(Math.max(curZ.radiusNorm, radiusNorm).toFixed(3)),
            temp: clamp(nextZTemp, 0, 3000),
          };
        } else {
          if (zones.length >= 24) zones.shift();
          const startZTemp = Math.round(prevTemp + (targetTemp - prevTemp) * (isInitial ? 0.85 : 0.72));
          zones.push({
            nx: Number(nx.toFixed(4)),
            ny: Number(ny.toFixed(4)),
            radiusNorm: Number(radiusNorm.toFixed(3)),
            temp: clamp(startZTemp, 0, 3000),
          });
        }
        working.liquidGlass.heatZones = zones;
        // Gently elevate base glass temperature as heat diffuses
        const bulkTarget = targetTemp > prevTemp ? Math.min(targetTemp, Math.round(prevTemp + (targetTemp - prevTemp) * 0.14)) : prevTemp;
        working.liquidGlass.temperature = clamp(bulkTarget, 0, 3000);
      }
    }

    working.liquidGlass = normalizeLiquidGlassConfig(working.liquidGlass);
    heatDrag.workingObjects.set(working.id, working);
    heatDrag.touchedIds.add(working.id);
    heatDrag.moved = true;

    const livePatch = {};
    heatDrag.workingObjects.forEach((objVal, oid) => {
      livePatch[oid] = objVal;
    });
    applyLiveSelectionOverridesNow({ liveObjects: livePatch });

    const curMaxT = (working.liquidGlass.heatZones || []).reduce(
      (mx, z) => Math.max(mx, z.temp || 0),
      working.liquidGlass.temperature ?? 20
    );
    glassHeatCursor = {
      worldPt,
      hoverObjId: working.id,
      currentTemp: Math.round(curMaxT),
    };
    return true;
  }

  function handleEyedropperRasterReady() {
    if (state.activeTool !== 'eyedropper' || !eyedropperCursor || !state.doc) return;
    updateEyedropperLoupe(
      eyedropperCursor.clientX,
      eyedropperCursor.clientY,
      eyedropperCursor.worldPt,
      drag.kind !== 'eyedropperArea',
      eyedropperCursor.altKey,
      eyedropperCursor.isTouch
    );
  }

  function sampleEyedropperAt(clientX, clientY, worldPt, altKey = false) {
    const cfg = state.eyedropperConfig || {};
    const mode = altKey && cfg.captureMode === 'object' ? 'visible' : (cfg.captureMode || 'visible');
    const smartProp = altKey ? 'visual' : (cfg.smartProperty || 'auto');
    const sampleSize = cfg.sampleSize || 5;

    let vectorInfo = null;
    if (mode === 'object' || smartProp !== 'visual') {
      const prevLayersPE = layersG.style.pointerEvents;
      const prevUpperPE = upperLayersG.style.pointerEvents;
      try {
        if (prevLayersPE === 'none') layersG.style.pointerEvents = 'auto';
        if (prevUpperPE === 'none') upperLayersG.style.pointerEvents = 'auto';
        vectorInfo = inspectVectorObjectAtClientPoint(state.doc, clientX, clientY, worldPt, getEffectiveObj);
      } finally {
        layersG.style.pointerEvents = prevLayersPE;
        upperLayersG.style.pointerEvents = prevUpperPE;
      }
    }

    const visualSample = compositeSampler.sampleCanvasPoint(state.doc, worldPt, {
      mode: mode === 'object' ? 'visible' : mode,
      sampleSize,
      zoom: state.zoom,
      preserveAlpha: smartProp !== 'visual',
      onReady: handleEyedropperRasterReady,
    });

    if ((mode === 'object' || (smartProp !== 'visual' && smartProp !== 'auto')) && vectorInfo) {
      let chosen = vectorInfo.primaryProp;
      if (smartProp === 'stroke' && vectorInfo.strokeProp) chosen = vectorInfo.strokeProp;
      else if (smartProp === 'fill' && vectorInfo.fillProp) chosen = vectorInfo.fillProp;

      if (chosen) {
        return {
          rgba: chosen.rgba,
          hex: formatHex(chosen.rgba, { includeHash: true, includeAlpha: (chosen.rgba.a ?? 1) < 0.999 }),
          mode,
          smartProperty: smartProp,
          sourceKind: chosen.sourceKind,
          sourceLabel: `${vectorInfo.obj.name || 'Objeto'} · ${chosen.label}`,
          objectId: vectorInfo.obj.id,
          objectName: vectorInfo.obj.name,
          vectorProperties: vectorInfo.properties,
          fillProp: vectorInfo.fillProp,
          strokeProp: vectorInfo.strokeProp,
          worldPt,
          centerWorld: visualSample.centerWorld || worldPt,
          cellWorldSize: visualSample.cellWorldSize || 1,
        };
      }
    }

    if (vectorInfo) {
      return {
        ...visualSample,
        worldPt,
        objectId: vectorInfo.obj.id,
        objectName: vectorInfo.obj.name,
        vectorProperties: vectorInfo.properties,
        fillProp: vectorInfo.fillProp,
        strokeProp: vectorInfo.strokeProp,
        smartProperty: smartProp,
      };
    }

    return { ...visualSample, worldPt, smartProperty: smartProp };
  }

  function updateEyedropperLoupe(clientX, clientY, worldPt, emitHover = false, altKey = false, isTouch = state.isTouchLayout) {
    if (!state.doc || state.activeTool !== 'eyedropper') {
      eyedropperCursor = null;
      loupeOverlay.hide();
      return null;
    }
    const cfg = state.eyedropperConfig || {};
    const sample = sampleEyedropperAt(clientX, clientY, worldPt, altKey);
    const gridData = compositeSampler.readPixelGrid(state.doc, worldPt, 12, {
      zoom: state.zoom,
      onReady: handleEyedropperRasterReady,
    });
    eyedropperCursor = {
      clientX,
      clientY,
      worldPt,
      isTouch: Boolean(isTouch),
      cellWorldSize: gridData.cellWorldSize || 1,
      centerWorld: gridData.centerWorld || worldPt,
      altKey: Boolean(altKey),
    };
    loupeOverlay.show({
      clientX,
      clientY,
      worldPt,
      isTouch: Boolean(isTouch),
      isSampling: drag.kind === 'eyedropperPoint' || drag.kind === 'eyedropperArea',
      loupeZoom: cfg.loupeZoom || 8,
      captureMode: cfg.captureMode || 'visible',
      sampleSize: cfg.sampleSize || 5,
      gridData,
      sample,
    });
    renderPreviewAndOverlays();
    if (emitHover && sample) {
      callbacks.onEyedropperHover?.(sample);
    }
    return sample;
  }

  function processDragFrame(ev) {
    const world = clientToWorld(ev.clientX, ev.clientY);

    if (state.activeTool === 'eyedropper' && drag.kind === 'none') {
      updateEyedropperLoupe(ev.clientX, ev.clientY, world, true, ev.altKey, ev.isTouch);
      return;
    }

    if (state.activeTool === 'glassHeat' && drag.kind === 'none') {
      const hitObj = resolveGlassHeatTargetAtWorld(state.doc, world);
      const curTemp = hitObj && hasActiveLiquidGlass(hitObj)
        ? Math.round((hitObj.liquidGlass.heatZones || []).reduce((mx, z) => Math.max(mx, z.temp || 0), hitObj.liquidGlass.temperature ?? 20))
        : null;
      glassHeatCursor = {
        worldPt: world,
        hoverObjId: hitObj ? hitObj.id : null,
        currentTemp: curTemp,
      };
      renderPreviewAndOverlays();
      return;
    }

    if (drag.kind === 'glassHeat') {
      glassHeatCursor = {
        worldPt: world,
        hoverObjId: glassHeatCursor?.hoverObjId || null,
        currentTemp: glassHeatCursor?.currentTemp ?? null,
      };
      applyGlassHeatStamp(drag, world, false);
      renderPreviewAndOverlays();
      return;
    }

    if (state.activeTool === 'compass' && drag.kind === 'none') {
      const cfg = normalizeCompassConfig(state.compassConfig);
      const nextHover = hitTestCompassPart(cfg, world, state.zoom);
      if (nextHover !== compassHoverPart) {
        compassHoverPart = nextHover;
        svg.style.cursor = nextHover === 'pivot' || nextHover === 'hinge'
          ? (cfg.pinned ? 'not-allowed' : 'grab')
          : nextHover === 'radius'
          ? (cfg.pinned ? 'not-allowed' : 'ew-resize')
          : nextHover === 'lead' || nextHover === 'end'
          ? 'crosshair'
          : 'crosshair';
        renderPreviewAndOverlays();
      }
      return;
    }

    if (state.activeTool === 'dimension' && drag.kind === 'none') {
      dimHoverWorld = world;
      const snapRad = (state.isTouchLayout ? 24 : 16) / Math.max(0.1, state.zoom || 1);
      const dimMode = state.dimensionConfig?.dimensionType || 'linear';
      dimHoverSnap = (dimMode === 'radius' || dimMode === 'diameter' || dimMode === 'pathLength')
        ? null
        : findClosestDimensionReference(state.doc, world, snapRad, { artboardId: state.doc?.activeArtboardId });
      svg.style.cursor = 'crosshair';
      renderPreviewAndOverlays();
      return;
    }

    if (state.activeTool === 'shapeBuilder' && drag.kind === 'none') {
      const regions = state.shapeBuilderAnalysis?.ok ? state.shapeBuilderAnalysis.regions : null;
      const hit = regions ? findShapeBuilderRegionAtPoint(regions, world) : null;
      const nextId = hit ? hit.id : null;
      if (nextId !== sbHoverRegionId) {
        sbHoverRegionId = nextId;
        svg.style.cursor = nextId ? 'crosshair' : 'default';
        renderPreviewAndOverlays();
      }
      return;
    }

    if (drag.kind === 'shapeBuilder') {
      sbDragAlt = Boolean(ev.altKey);
      sbDragStroke.push(world);
      const regions = state.shapeBuilderAnalysis?.ok ? state.shapeBuilderAnalysis.regions : [];
      sbDragRegionIds = collectRegionsAlongStroke(regions, sbDragStroke);
      sbHoverRegionId = sbDragRegionIds[sbDragRegionIds.length - 1] || null;
      renderPreviewAndOverlays();
      return;
    }

    if (drag.kind === 'blendSpine') {
      const nextArc = projectPointOntoSpineArc(drag.spineHandle, world, 8 / Math.max(0.25, state.zoom || 1));
      if (nextArc !== drag.lastArc) {
        drag.lastArc = nextArc;
        callbacks.onBlendConfigChange?.({ arcCurve: nextArc });
      }
      return;
    }

    if (drag.kind === 'blendMove') {
      let dx = world.x - drag.startWorld.x;
      let dy = world.y - drag.startWorld.y;
      if (Math.hypot(dx, dy) > 1.5 / Math.max(0.25, state.zoom || 1)) {
        drag.moved = true;
      }
      if (ev?.shiftKey) {
        if (Math.abs(dx) >= Math.abs(dy)) dy = 0;
        else dx = 0;
      }
      const nextX = drag.origTransform.x + dx;
      const nextY = drag.origTransform.y + dy;
      drag.currentPos = { x: nextX, y: nextY };
      liveTransforms.set(drag.objectId, {
        ...drag.origTransform,
        x: nextX,
        y: nextY,
      });
      const blendBaseDoc = drag.baseDoc || state.doc;
      const docProxy = buildLiveDocProxy(blendBaseDoc);
      applyLiveNodeTransform(drag.objectId, blendBaseDoc, docProxy);
      if (state.selectedIds.length >= 2) {
        state.blendPreview = computeBlendPreview(docProxy, state.selectedIds, state.blendConfig);
      }
      renderPreviewAndOverlays();
      return;
    }

    if (drag.kind === 'envelopeHandle') {
      drag.pts[drag.handleIndex] = { x: world.x, y: world.y };
      const cloned = drag.pts.map((p) => ({ x: p.x, y: p.y }));
      if (drag.handleKind === 'mesh') {
        callbacks.onEnvelopeConfigChange?.({ meshPoints: cloned });
      } else {
        callbacks.onEnvelopeConfigChange?.({ cornerPoints: cloned });
      }
      return;
    }

    if (drag.kind === 'compassPivot') {
      const snapRes = computeMagneticPointSnap(state.doc, world, {
        zoom: state.zoom,
        toolId: 'compass',
        snapCache: getSnapCache(state.doc, 'compass'),
        lastSnap: lastMagneticSnap,
        isTouchLayout: state.isTouchLayout,
        event: ev,
      });
      lastMagneticSnap = snapRes.target;
      snapIndicators = snapRes.indicators;
      const px = snapRes.snapped ? snapRes.x : world.x;
      const py = snapRes.snapped ? snapRes.y : world.y;
      const nextCfg = normalizeCompassConfig({ ...drag.baseCfg, centerX: px, centerY: py, initialized: true });
      drag.currentCfg = nextCfg;
      state.compassConfig = nextCfg;
      renderSnapGuides();
      renderPreviewAndOverlays();
      return;
    }

    if (drag.kind === 'compassMoveAll') {
      const dx = world.x - drag.startWorld.x;
      const dy = world.y - drag.startWorld.y;
      const nextCfg = normalizeCompassConfig({
        ...drag.baseCfg,
        centerX: drag.baseCfg.centerX + dx,
        centerY: drag.baseCfg.centerY + dy,
        initialized: true,
      });
      drag.currentCfg = nextCfg;
      state.compassConfig = nextCfg;
      renderPreviewAndOverlays();
      return;
    }

    if (drag.kind === 'compassRadius' || drag.kind === 'compassPlaceRadius') {
      const snapRes = computeMagneticPointSnap(state.doc, world, {
        zoom: state.zoom,
        toolId: 'compass',
        snapCache: getSnapCache(state.doc, 'compass'),
        lastSnap: lastMagneticSnap,
        isTouchLayout: state.isTouchLayout,
        event: ev,
      });
      lastMagneticSnap = snapRes.target;
      snapIndicators = snapRes.indicators;
      const pt = snapRes.snapped ? { x: snapRes.x, y: snapRes.y } : world;
      const dx = pt.x - drag.baseCfg.centerX;
      const dy = pt.y - drag.baseCfg.centerY;
      const dist = Math.hypot(dx, dy);
      if (drag.kind === 'compassPlaceRadius' && dist < 8 / Math.max(0.1, state.zoom)) {
        renderSnapGuides();
        renderPreviewAndOverlays();
        return;
      }
      if (drag.kind === 'compassPlaceRadius') drag.moved = true;
      const rawAng = (Math.atan2(dy, dx) * 180) / Math.PI;
      const nextR = drag.kind === 'compassRadius' ? Math.max(6, dist * 2) : Math.max(6, dist);
      const nextCfg = normalizeCompassConfig({
        ...drag.baseCfg,
        radius: nextR,
        ...(drag.kind === 'compassPlaceRadius'
          ? { startAngle: snapCompassAngle(rawAng, drag.baseCfg.angleSnapStep, ev.shiftKey) }
          : {}),
        initialized: true,
      });
      drag.currentCfg = nextCfg;
      state.compassConfig = nextCfg;
      renderSnapGuides();
      renderPreviewAndOverlays();
      return;
    }

    if (drag.kind === 'compassLeadAdjust') {
      const snapRes = computeMagneticPointSnap(state.doc, world, {
        zoom: state.zoom,
        toolId: 'compass',
        snapCache: getSnapCache(state.doc, 'compass'),
        lastSnap: lastMagneticSnap,
        isTouchLayout: state.isTouchLayout,
        event: ev,
      });
      lastMagneticSnap = snapRes.target;
      snapIndicators = snapRes.indicators;
      const pt = snapRes.snapped ? { x: snapRes.x, y: snapRes.y } : world;
      const dx = pt.x - drag.baseCfg.centerX;
      const dy = pt.y - drag.baseCfg.centerY;
      const dist = Math.max(6, Math.hypot(dx, dy));
      const ang = snapCompassAngle((Math.atan2(dy, dx) * 180) / Math.PI, drag.baseCfg.angleSnapStep, ev.shiftKey);
      const nextCfg = normalizeCompassConfig({
        ...drag.baseCfg,
        radius: dist,
        startAngle: ang,
        initialized: true,
      });
      drag.currentCfg = nextCfg;
      state.compassConfig = nextCfg;
      renderSnapGuides();
      renderPreviewAndOverlays();
      return;
    }

    if (drag.kind === 'compassEndAngle') {
      const dx = world.x - drag.baseCfg.centerX;
      const dy = world.y - drag.baseCfg.centerY;
      const ptrAng = snapCompassAngle((Math.atan2(dy, dx) * 180) / Math.PI, drag.baseCfg.angleSnapStep, ev.shiftKey);
      let delta = drag.baseCfg.clockwise
        ? ptrAng - drag.baseCfg.startAngle
        : drag.baseCfg.startAngle - ptrAng;
      if (delta <= 0) delta += 360;
      const nextCfg = normalizeCompassConfig({
        ...drag.baseCfg,
        sweepAngle: Math.max(1, Math.min(360, delta)),
        initialized: true,
      });
      drag.currentCfg = nextCfg;
      state.compassConfig = nextCfg;
      renderPreviewAndOverlays();
      return;
    }

    if (drag.kind === 'compassSweep') {
      const dx = world.x - drag.baseCfg.centerX;
      const dy = world.y - drag.baseCfg.centerY;
      const ptrDeg = normalizeAngleDeg((Math.atan2(dy, dx) * 180) / Math.PI);
      let stepDelta = ptrDeg - drag.lastPointerDeg;
      if (stepDelta > 180) stepDelta -= 360;
      if (stepDelta < -180) stepDelta += 360;
      drag.lastPointerDeg = ptrDeg;
      drag.accumulatedSweep = (drag.accumulatedSweep || 0) + stepDelta;

      const absRaw = Math.abs(drag.accumulatedSweep);
      const clockwise = drag.accumulatedSweep >= 0;
      const effectiveStep = ev.shiftKey ? 15 : (Number(drag.baseCfg.angleSnapStep) || 0);
      const snappedSweep = effectiveStep > 0
        ? Math.max(effectiveStep, Math.min(360, Math.round(absRaw / effectiveStep) * effectiveStep))
        : Math.max(1, Math.min(360, absRaw));
      compassSweepPreview = snappedSweep;
      const nextCfg = normalizeCompassConfig({
        ...drag.baseCfg,
        clockwise,
        sweepAngle: snappedSweep,
        initialized: true,
      });
      drag.currentCfg = nextCfg;
      state.compassConfig = nextCfg;
      renderPreviewAndOverlays();
      return;
    }

    if (state.activeTool === 'light2d' && state.lightToolConfig?.objectEmitterPick && drag.kind === 'none') {
      const hitEl = document.elementFromPoint(ev.clientX, ev.clientY);
      const objNode = hitEl?.closest?.('[data-obj-id]');
      const rawId = objNode && layersG.contains(objNode) ? objNode.getAttribute('data-obj-id') : null;
      const nextCandId = rawId ? resolveEmitterCandidateId(rawId, state.doc) : null;
      if (nextCandId !== hoverEmitterCandidateId) {
        hoverEmitterCandidateId = nextCandId;
        renderPreviewAndOverlays();
      }
      return;
    }

    if (state.activeTool === 'knife' && drag.kind === 'none' && state.knifeConfig?.drawMode === 'multipoint' && knifeActiveStroke.length >= 1) {
      const snapRes = computeMagneticPointSnap(state.doc, world, {
        zoom: state.zoom,
        toolId: 'knife',
        referenceAnchorWorld: knifeActiveStroke[knifeActiveStroke.length - 1],
        snapCache: getSnapCache(state.doc, 'knife'),
        lastSnap: lastMagneticSnap,
        isTouchLayout: state.isTouchLayout,
        event: ev,
      });
      lastMagneticSnap = snapRes.target;
      snapIndicators = snapRes.indicators;
      let pt = snapRes.snapped ? { x: snapRes.x, y: snapRes.y } : world;
      if (ev.shiftKey && !snapRes.snapped) {
        const last = knifeActiveStroke[knifeActiveStroke.length - 1];
        const ang = Math.round((Math.atan2(world.y - last.y, world.x - last.x) * 180) / Math.PI / 15) * 15;
        const len = Math.hypot(world.x - last.x, world.y - last.y);
        const rad = (ang * Math.PI) / 180;
        pt = { x: last.x + Math.cos(rad) * len, y: last.y + Math.sin(rad) * len };
      }
      knifeCursorWorld = pt;
      renderSnapGuides();
      updateKnifePreview();
      return;
    }

    if (isPenToolActive() && drag.kind === 'none') {
      if (pendingPenTouch) {
        const distPx = Math.hypot(ev.clientX - pendingPenTouch.startClient.x, ev.clientY - pendingPenTouch.startClient.y);
        const pendingCfg = resolvePenConfig(state.doc, pendingPenTouch.toolId);
        const wouldFinalizeSingle = pendingCfg.effectiveDrawMode === 'singleSegment' && penAnchors.length >= 1;
        const wouldClosePath = penAnchors.length >= 3 && Math.hypot(pendingPenTouch.startWorld.x - penAnchors[0].x, pendingPenTouch.startWorld.y - penAnchors[0].y) < 14 / state.zoom;
        if (!wouldFinalizeSingle && !wouldClosePath && activePointers.size === 1 && !ignoreSinglePointerUntilZero && distPx >= 10 && performance.now() >= wheelZoomUntil) {
          const p = pendingPenTouch;
          pendingPenTouch = null;
          savePenGestureSnapshot();
          executePenPointPlacement(p.startWorld, p.toolId, p.ev, { isTouchTap: false });
        } else {
          penCursor = world;
          renderPreviewAndOverlays();
          return;
        }
      }
      const pCfg = resolvePenConfig(state.doc, state.activeTool);
      const refAnchor = penRepositionLast && penAnchors.length >= 2
        ? penAnchors[penAnchors.length - 2]
        : penAnchors.length > 0
        ? penAnchors[penAnchors.length - 1]
        : null;
      const { pt, hit, vertexBridge } = resolvePenPointWithAdaptation(state.doc, world, pCfg, refAnchor, state.zoom, ev);
      penCursor = pt;
      penHoverContourHit = hit;
      penHoverVertexBridge = vertexBridge;
      if (penDraggingHandle && !pCfg.isSegmentOnly && penAnchors.length > 0) {
        const last = penAnchors[penAnchors.length - 1];
        const dx = pt.x - last.x;
        const dy = pt.y - last.y;
        if (Math.hypot(dx, dy) > 4 / state.zoom) {
          last.type = 'symmetric';
          last.outHandle = { x: pt.x, y: pt.y };
          last.inHandle = { x: last.x - dx, y: last.y - dy };
        }
      } else if (penRepositionLast && pCfg.isSegmentOnly && !pCfg.adaptToCurves && penAnchors.length > 0) {
        const last = penAnchors[penAnchors.length - 1];
        last.x = pt.x;
        last.y = pt.y;
        last.inHandle = null;
        last.outHandle = null;
        last.type = 'corner';
      }
      renderSnapGuides();
      if (penAnchors.length > 0 || penDraggingHandle || penRepositionLast || pCfg.adaptToCurves) {
        renderPreviewAndOverlays();
      }
      return;
    }

    if (state.activeTool === 'pencil' && drag.kind === 'none') {
      pencilCursorWorld = world;
      renderPreviewAndOverlays();
      return;
    }

    if (drag.kind === 'none') return;
    if (!activeInteractionTag) {
      activeInteractionTag = drag.kind === 'pan' ? 'pan' : 'drag';
      callbacks.onInteractionStart?.(activeInteractionTag);
    }
    cancelProceduralRefinement();
    const baseDoc = drag.baseDoc || state.doc;

    if (drag.kind === 'pan') {
      const nextPan = {
        x: drag.startPan.x + (ev.clientX - drag.startClient.x),
        y: drag.startPan.y + (ev.clientY - drag.startClient.y),
      };
      if (callbacks.onViewportChange) {
        callbacks.onViewportChange({ zoom: state.zoom, pan: nextPan }, false);
      } else {
        callbacks.onPanChange(nextPan);
      }
      return;
    }

    if (drag.kind === 'zoomMarquee') {
      drag.currentWorld = world;
      renderPreviewAndOverlays();
      return;
    }

    if (drag.kind === 'knifeFree') {
      const snapRes = computeMagneticPointSnap(baseDoc, world, {
        zoom: state.zoom,
        toolId: 'knife',
        snapCache: getSnapCache(baseDoc, 'knife'),
        isTouchLayout: state.isTouchLayout,
        event: ev,
      });
      snapIndicators = snapRes.indicators;
      const kPt = snapRes.snapped ? { x: snapRes.x, y: snapRes.y } : world;
      if (ev.shiftKey) {
        knifeActiveStroke = [drag.startWorld, kPt];
      } else {
        const last = knifeActiveStroke[knifeActiveStroke.length - 1];
        if (!last || Math.hypot(kPt.x - last.x, kPt.y - last.y) >= 2.2 / state.zoom) {
          knifeActiveStroke.push(kPt);
        }
      }
      renderSnapGuides();
      updateKnifePreview();
      return;
    }

    if (drag.kind === 'knifeStraight') {
      const snapRes = computeMagneticPointSnap(baseDoc, world, {
        zoom: state.zoom,
        toolId: 'knife',
        referenceAnchorWorld: drag.startWorld,
        snapCache: getSnapCache(baseDoc, 'knife'),
        lastSnap: lastMagneticSnap,
        isTouchLayout: state.isTouchLayout,
        event: ev,
      });
      lastMagneticSnap = snapRes.target;
      snapIndicators = snapRes.indicators;
      let endPt = snapRes.snapped ? { x: snapRes.x, y: snapRes.y } : world;
      if (ev.shiftKey && !snapRes.snapped) {
        const ang = Math.round((Math.atan2(world.y - drag.startWorld.y, world.x - drag.startWorld.x) * 180) / Math.PI / 15) * 15;
        const len = Math.hypot(world.x - drag.startWorld.x, world.y - drag.startWorld.y);
        const rad = (ang * Math.PI) / 180;
        endPt = { x: drag.startWorld.x + Math.cos(rad) * len, y: drag.startWorld.y + Math.sin(rad) * len };
      }
      knifeActiveStroke = [drag.startWorld, endPt];
      renderSnapGuides();
      updateKnifePreview();
      return;
    }

    if (drag.kind === 'move') {
      const dx = world.x - drag.startWorld.x;
      const dy = world.y - drag.startWorld.y;
      if (Math.hypot(dx, dy) > 0.5 / state.zoom) drag.moved = true;

      const movingSet = new Set(Object.keys(drag.origTransforms));
      const refBox = drag.origMultiBox || (() => {
        const firstId = drag.movedRoots?.[0] || Object.keys(drag.origTransforms)[0];
        return drag.origTransforms[firstId];
      })();
      let snapDx = dx;
      let snapDy = dy;

      if (refBox) {
        const res = computeObjectMoveSnap(
          baseDoc,
          movingSet,
          refBox.x + dx,
          refBox.y + dy,
          refBox.width,
          refBox.height,
          {
            zoom: state.zoom,
            toolId: 'select',
            isTouchLayout: state.isTouchLayout,
            event: ev,
            snapCache: getSnapCache(baseDoc, 'select'),
            lastSnap: lastBoxSnap,
          }
        );
        snapDx = res.x - refBox.x;
        snapDy = res.y - refBox.y;
        snapGuides = res.guides;
        snapIndicators = res.indicators;
        lastBoxSnap = res.target;
      }

      const changedIds = new Set();
      Object.entries(drag.origTransforms).forEach(([id, orig]) => {
        liveTransforms.set(id, {
          ...orig,
          x: orig.x + snapDx,
          y: orig.y + snapDy,
        });
        changedIds.add(id);
      });

      const docProxy = buildLiveDocProxy(baseDoc);
      changedIds.forEach((id) => applyLiveNodeTransform(id, baseDoc, docProxy));
      syncDependentTextPaths(changedIds, baseDoc, docProxy);
      refreshGpuGlassAfterLiveChange(docProxy, changedIds, true);
      renderSnapGuides();
      if (!isDeferredLightMoveDrag(drag, baseDoc)) {
        scheduleLightingRefresh();
      }
      scheduleLgLightRefresh(changedIds, baseDoc);
      if (drag.isCutterDrag) {
        updateObjectCutterPreview(false);
        renderPreviewAndOverlays();
      } else {
        renderSelectionOverlay();
      }
      return;
    }

    if (drag.kind === 'rotate') {
      const ang = (Math.atan2(world.y - drag.center.y, world.x - drag.center.x) * 180) / Math.PI;
      const rawDelta = ang - drag.startAngle;
      const singleMode = drag.rootIds.length === 1;
      const primaryOrig = drag.origTransforms[drag.rootIds[0]];
      const baseRot = singleMode && primaryOrig ? (primaryOrig.rotation || 0) : 0;
      const snapRot = computeRotateSnap(baseDoc, new Set(Object.keys(drag.origTransforms)), baseRot + rawDelta, {
        center: drag.center,
        handleRadius: Math.hypot(world.x - drag.center.x, world.y - drag.center.y),
        zoom: state.zoom,
        toolId: 'rotate',
        event: ev,
        forceStep: Boolean(ev.shiftKey),
        snapCache: getSnapCache(baseDoc, 'rotate'),
      });
      const delta = snapRot.angle - baseRot;
      snapGuides = [];
      snapIndicators = snapRot.indicators || [];
      const rad = (delta * Math.PI) / 180;
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);

      const changedIds = new Set();

      Object.entries(drag.origTransforms).forEach(([id, orig]) => {
        const nextTr = {
          ...orig,
          rotation: Math.round(((orig.rotation || 0) + delta) * 10) / 10,
        };
        if (!singleMode) {
          const cx = orig.x + orig.width * 0.5;
          const cy = orig.y + orig.height * 0.5;
          const rx = cx - drag.center.x;
          const ry = cy - drag.center.y;
          const ncx = drag.center.x + rx * cos - ry * sin;
          const ncy = drag.center.y + rx * sin + ry * cos;
          nextTr.x = ncx - orig.width * 0.5;
          nextTr.y = ncy - orig.height * 0.5;
        }
        liveTransforms.set(id, nextTr);
        changedIds.add(id);
      });

      const docProxy = buildLiveDocProxy(baseDoc);
      changedIds.forEach((id) => applyLiveNodeTransform(id, baseDoc, docProxy));
      syncDependentTextPaths(changedIds, baseDoc, docProxy);
      refreshGpuGlassAfterLiveChange(docProxy, changedIds, true);
      renderSnapGuides();
      scheduleLightingRefresh();
      scheduleLgLightRefresh(changedIds, baseDoc);
      if (drag.isCutterDrag) {
        updateObjectCutterPreview(false);
        renderPreviewAndOverlays();
      } else {
        renderSelectionOverlay();
      }
      return;
    }

    if (drag.kind === 'skew') {
      const dx = world.x - drag.startWorld.x;
      const dy = world.y - drag.startWorld.y;
      const refH = Math.max(20, drag.origBox.height * 0.5);
      const refW = Math.max(20, drag.origBox.width * 0.5);
      const sign = (drag.handle === 'n' || drag.handle === 'w') ? -1 : 1;
      const isHoriz = drag.handle === 'n' || drag.handle === 's';
      const deltaDeg = clamp((Math.atan2(isHoriz ? dx * sign : dy * sign, isHoriz ? refH : refW) * 180) / Math.PI, -75, 75);

      const changedIds = new Set();
      Object.entries(drag.origTransforms).forEach(([id, orig]) => {
        liveTransforms.set(id, {
          ...orig,
          skewX: isHoriz ? Math.round(((orig.skewX || 0) + deltaDeg) * 10) / 10 : (orig.skewX || 0),
          skewY: !isHoriz ? Math.round(((orig.skewY || 0) + deltaDeg) * 10) / 10 : (orig.skewY || 0),
        });
        changedIds.add(id);
      });
      const docProxy = buildLiveDocProxy(baseDoc);
      changedIds.forEach((id) => applyLiveNodeTransform(id, baseDoc, docProxy));
      syncDependentTextPaths(changedIds, baseDoc, docProxy);
      refreshGpuGlassAfterLiveChange(docProxy, changedIds, true);
      scheduleLightingRefresh();
      scheduleLgLightRefresh(changedIds, baseDoc);
      if (drag.isCutterDrag) {
        updateObjectCutterPreview(false);
        renderPreviewAndOverlays();
      } else {
        renderSelectionOverlay();
      }
      return;
    }

    if (drag.kind === 'resize') {
      const dx = world.x - drag.startWorld.x;
      const dy = world.y - drag.startWorld.y;
      const b = drag.origBox;
      let nx = b.x, ny = b.y, nw = b.width, nh = b.height;
      if (drag.handle.includes('e')) nw = Math.max(4, b.width + dx);
      if (drag.handle.includes('s')) nh = Math.max(4, b.height + dy);
      if (drag.handle.includes('w')) { nw = Math.max(4, b.width - dx); nx = b.x + (b.width - nw); }
      if (drag.handle.includes('n')) { nh = Math.max(4, b.height - dy); ny = b.y + (b.height - nh); }
      const snapIds = Object.keys(drag.origTransforms);
      const singleTextObj = snapIds.length === 1 && baseDoc.objects[snapIds[0]]?.kind === 'text'
        ? baseDoc.objects[snapIds[0]]
        : null;
      const singleFreeText = Boolean(
        singleTextObj &&
        (singleTextObj.text?.boxMode || 'free') === 'free' &&
        !singleTextObj.text?.textPathId &&
        Math.abs(singleTextObj.text?.arcAmount || 0) <= 1
      );
      const isCornerHandle = drag.handle.length === 2;
      const preserveAspect = Boolean((ev.shiftKey || singleFreeText) && isCornerHandle);
      if (preserveAspect) {
        const aspect = b.width / Math.max(1, b.height);
        if (singleFreeText) {
          const rx = nw / Math.max(1, b.width);
          const ry = nh / Math.max(1, b.height);
          const s = Math.abs(rx - 1) >= Math.abs(ry - 1) ? rx : ry;
          nw = Math.max(8, b.width * s);
          nh = Math.max(8, b.height * s);
          if (drag.handle.includes('w')) nx = b.x + (b.width - nw);
          if (drag.handle.includes('n')) ny = b.y + (b.height - nh);
        } else {
          nh = nw / aspect;
          if (drag.handle.includes('n')) ny = b.y + (b.height - nh);
        }
      }

      const movingSet = new Set(Object.keys(drag.origTransforms));
      const snapRes = computeResizeSnap(
        baseDoc,
        movingSet,
        drag.handle,
        { x: nx, y: ny, width: nw, height: nh },
        {
          zoom: state.zoom,
          toolId: 'resize',
          isTouchLayout: state.isTouchLayout,
          event: ev,
          snapCache: getSnapCache(baseDoc, 'resize'),
          preserveAspect,
          origBox: b,
        }
      );
      nx = snapRes.x;
      ny = snapRes.y;
      nw = snapRes.width;
      nh = snapRes.height;
      snapGuides = snapRes.guides || [];
      snapIndicators = snapRes.indicators || [];

      const sx = nw / Math.max(1, b.width);
      const sy = nh / Math.max(1, b.height);

      const changedIds = new Set();
      Object.entries(drag.origTransforms).forEach(([id, orig]) => {
        const baseObj = baseDoc.objects[id];
        if (!baseObj) return;
        let scaled = {
          ...baseObj,
          transform: {
            ...baseObj.transform,
            x: nx + (orig.x - b.x) * sx,
            y: ny + (orig.y - b.y) * sy,
            width: Math.max(2, orig.width * sx),
            height: Math.max(2, orig.height * sy),
          },
        };
        if (scaled.kind === 'path' && orig.subpaths) {
          const scaledSubs = orig.subpaths.map((sp) => ({
            ...sp,
            anchors: sp.anchors.map((a) => ({
              ...a,
              x: a.x * sx,
              y: a.y * sy,
              inHandle: a.inHandle ? { x: a.inHandle.x * sx, y: a.inHandle.y * sy } : null,
              outHandle: a.outHandle ? { x: a.outHandle.x * sx, y: a.outHandle.y * sy } : null,
            })),
          }));
          scaled = applySubpathsToObject(scaled, scaledSubs);
        }
        if (baseObj.stroke?.scaleMode === 'scale' && (baseObj.stroke.width || 0) > 0) {
          const strokeScale = Math.sqrt(Math.max(0.001, Math.abs(sx * sy)));
          const nextStroke = {
            ...baseObj.stroke,
            width: Math.max(0.1, Math.round(baseObj.stroke.width * strokeScale * 100) / 100),
          };
          if (Array.isArray(baseObj.stroke.dashArray)) {
            nextStroke.dashArray = baseObj.stroke.dashArray.map((v) => Math.max(0, Math.round(v * strokeScale * 100) / 100));
          }
          if (typeof baseObj.stroke.dashOffset === 'number' && baseObj.stroke.dashOffset !== 0) {
            nextStroke.dashOffset = Math.round(baseObj.stroke.dashOffset * strokeScale * 100) / 100;
          }
          scaled.stroke = nextStroke;
        }
        if (scaled.kind === 'light') {
          const nextR = Math.round(clamp((scaled.transform.width + scaled.transform.height) / 4, 24, 3000));
          scaled.light = { ...normalizeLightConfig(scaled), radius: nextR };
        }
        if (scaled.kind === 'text' && orig.textFontSize != null) {
          const fontScale = (drag.handle === 'n' || drag.handle === 's')
            ? sy
            : (drag.handle === 'e' || drag.handle === 'w')
            ? sx
            : Math.sqrt(Math.max(0.001, Math.abs(sx * sy)));
          scaleTextObjectMetrics(scaled, orig, fontScale);
          if ((scaled.text?.boxMode || 'free') === 'free' && !scaled.text?.textPathId && Math.abs(scaled.text?.arcAmount || 0) <= 1) {
            if (singleFreeText) {
              fitTextObjectBounds(scaled);
              if (drag.handle.includes('w')) scaled.transform.x = b.x + b.width - scaled.transform.width;
              else if (drag.handle.includes('e')) scaled.transform.x = b.x;
              else if (scaled.text?.align === 'center') scaled.transform.x = b.x + (b.width - scaled.transform.width) * 0.5;
              else if (scaled.text?.align === 'right') scaled.transform.x = b.x + b.width - scaled.transform.width;
              else scaled.transform.x = nx;
              if (drag.handle.includes('n')) scaled.transform.y = b.y + b.height - scaled.transform.height;
              else if (drag.handle.includes('s')) scaled.transform.y = b.y;
              else scaled.transform.y = ny;
            }
          } else if (scaled.text?.boxMode === 'fixed-width' && !scaled.text?.textPathId && Math.abs(scaled.text?.arcAmount || 0) <= 1) {
            fitTextObjectBounds(scaled);
            if (drag.handle.includes('n')) scaled.transform.y = b.y + b.height - scaled.transform.height;
          }
        }
        liveObjects.set(id, scaled);
        changedIds.add(id);
      });

      const docProxy = buildLiveDocProxy(baseDoc);
      const rebuiltRoots = new Set();
      (drag.roots || []).forEach((rid) => {
        const top = getRootAncestorId(rid, baseDoc);
        if (!rebuiltRoots.has(top)) {
          rebuiltRoots.add(top);
          replaceLiveObjectNode(top, baseDoc, true, docProxy);
        }
      });
      syncDependentTextPaths(changedIds, baseDoc, docProxy);
      refreshGpuGlassAfterLiveChange(docProxy, changedIds, true);
      renderSnapGuides();
      scheduleLightingRefresh();
      scheduleLgLightRefresh(changedIds, baseDoc);
      if (drag.isCutterDrag) {
        updateObjectCutterPreview(false);
        renderPreviewAndOverlays();
      } else {
        renderSelectionOverlay();
      }
      return;
    }

    if (drag.kind === 'pivot') {
      const o = getEffectiveObj(drag.objId, baseDoc);
      if (o) {
        liveTransforms.set(o.id, {
          ...o.transform,
          pivotX: clamp((world.x - o.transform.x) / Math.max(1, o.transform.width), 0, 1),
          pivotY: clamp((world.y - o.transform.y) / Math.max(1, o.transform.height), 0, 1),
        });
        applyLiveNodeTransform(o.id, baseDoc);
        renderSelectionOverlay();
      }
      return;
    }

    if (drag.kind === 'moveArtboard') {
      const dx = Math.round(world.x - drag.startWorld.x);
      const dy = Math.round(world.y - drag.startWorld.y);
      const snapRes = computeArtboardSnap(
        baseDoc,
        drag.artId,
        'move',
        { x: drag.origArt.x + dx, y: drag.origArt.y + dy, width: drag.origArt.width, height: drag.origArt.height },
        { zoom: state.zoom, event: ev }
      );
      snapGuides = snapRes.guides;
      snapIndicators = snapRes.indicators;
      drag.altDuplicate = Boolean(ev.altKey) || drag.altDuplicate;
      drag.currentRect = { x: snapRes.x, y: snapRes.y, width: drag.origArt.width, height: drag.origArt.height };

      if (drag.altDuplicate) {
        liveArtboards = null;
        if (liveTransforms.size > 0) {
          drag.origObjTransforms?.forEach((origTr, id) => {
            liveTransforms.set(id, { ...origTr });
            applyLiveNodeTransform(id, baseDoc);
          });
          liveTransforms.clear();
        }
      } else {
        const sdx = snapRes.x - drag.origArt.x;
        const sdy = snapRes.y - drag.origArt.y;
        liveArtboards = baseDoc.artboards.map((a) =>
          a.id === drag.artId ? { ...a, x: snapRes.x, y: snapRes.y } : a
        );
        if (drag.moveObjects && drag.origObjTransforms) {
          drag.origObjTransforms.forEach((origTr, id) => {
            liveTransforms.set(id, {
              ...origTr,
              x: origTr.x + sdx,
              y: origTr.y + sdy,
            });
            applyLiveNodeTransform(id, baseDoc);
          });
        }
      }
      renderArtboards();
      renderSnapGuides();
      scheduleLightingRefresh();
      renderSelectionOverlay();
      renderPreviewAndOverlays();
      return;
    }

    if (drag.kind === 'resizeArtboard') {
      const dx = world.x - drag.startWorld.x;
      const dy = world.y - drag.startWorld.y;
      const b = drag.origArt;
      const h = drag.handle;
      const fromCenter = Boolean(ev.altKey);
      const lockAspect = Boolean(ev.shiftKey) || Boolean(state.artboardConfig?.lockAspectRatio);
      const ratio = Math.max(0.05, b.width / Math.max(1, b.height));

      let nx = b.x;
      let ny = b.y;
      let nw = b.width;
      let nh = b.height;

      const factor = fromCenter ? 2 : 1;
      if (h.includes('e')) nw = Math.max(32, b.width + dx * factor);
      if (h.includes('w')) nw = Math.max(32, b.width - dx * factor);
      if (h.includes('s')) nh = Math.max(32, b.height + dy * factor);
      if (h.includes('n')) nh = Math.max(32, b.height - dy * factor);

      if (lockAspect) {
        const isCorner = (h.includes('n') || h.includes('s')) && (h.includes('e') || h.includes('w'));
        if (isCorner) {
          const scaleW = nw / Math.max(1, b.width);
          const scaleH = nh / Math.max(1, b.height);
          if (Math.abs(scaleW - 1) >= Math.abs(scaleH - 1)) {
            nh = Math.max(32, nw / ratio);
          } else {
            nw = Math.max(32, nh * ratio);
          }
        } else if (h.includes('e') || h.includes('w')) {
          nh = Math.max(32, nw / ratio);
        } else {
          nw = Math.max(32, nh * ratio);
        }
      }

      if (fromCenter) {
        nx = b.x + (b.width - nw) * 0.5;
        ny = b.y + (b.height - nh) * 0.5;
      } else {
        if (h.includes('w')) nx = b.x + (b.width - nw);
        if (h.includes('n')) ny = b.y + (b.height - nh);
        if (lockAspect && !(h.includes('e') || h.includes('w'))) {
          nx = b.x + (b.width - nw) * 0.5;
        }
        if (lockAspect && !(h.includes('n') || h.includes('s'))) {
          ny = b.y + (b.height - nh) * 0.5;
        }
      }

      let finalX = Math.round(nx);
      let finalY = Math.round(ny);
      let finalW = Math.max(32, Math.round(nw));
      let finalH = Math.max(32, Math.round(nh));

      if (!fromCenter && !lockAspect) {
        const snapRes = computeArtboardSnap(
          baseDoc,
          drag.artId,
          'resize',
          { x: finalX, y: finalY, width: finalW, height: finalH },
          { zoom: state.zoom, handle: h, event: ev }
        );
        snapGuides = snapRes.guides;
        snapIndicators = snapRes.indicators;
        finalX = snapRes.x;
        finalY = snapRes.y;
        finalW = Math.max(32, snapRes.width);
        finalH = Math.max(32, snapRes.height);
      } else {
        snapGuides = [];
        snapIndicators = [];
      }

      drag.currentRect = { x: finalX, y: finalY, width: finalW, height: finalH };
      liveArtboards = baseDoc.artboards.map((a) =>
        a.id === drag.artId ? { ...a, x: finalX, y: finalY, width: finalW, height: finalH } : a
      );

      if (state.artboardConfig?.scaleObjectsOnResize && drag.origObjTransforms) {
        const sx = finalW / Math.max(1, b.width);
        const sy = finalH / Math.max(1, b.height);
        drag.origObjTransforms.forEach((origTr, id) => {
          const relX = origTr.x - b.x;
          const relY = origTr.y - b.y;
          liveTransforms.set(id, {
            ...origTr,
            x: finalX + relX * sx,
            y: finalY + relY * sy,
            width: Math.max(0.5, origTr.width * sx),
            height: Math.max(0.5, origTr.height * sy),
          });
          applyLiveNodeTransform(id, baseDoc);
        });
      }

      renderArtboards();
      renderSnapGuides();
      scheduleLightingRefresh();
      renderSelectionOverlay();
      renderPreviewAndOverlays();
      return;
    }

    if (drag.kind === 'marquee') {
      drag.currentWorld = world;
      renderPreviewAndOverlays();
      return;
    }

    if (drag.kind === 'drawShape' || drag.kind === 'drawArtboard') {
      const toolId = drag.kind === 'drawArtboard' ? 'artboard' : 'draw';
      const snapRes = computeMagneticPointSnap(baseDoc, world, {
        zoom: state.zoom,
        toolId,
        referenceAnchorWorld: drag.startWorld,
        snapCache: getSnapCache(baseDoc, toolId),
        lastSnap: lastMagneticSnap,
        isTouchLayout: state.isTouchLayout,
        event: ev,
      });
      lastMagneticSnap = snapRes.target;
      snapIndicators = snapRes.indicators;
      drag.currentWorld = snapRes.snapped ? { x: snapRes.x, y: snapRes.y } : world;
      drag.shiftKey = Boolean(ev.shiftKey);
      drag.altKey = Boolean(ev.altKey);
      renderSnapGuides();
      renderPreviewAndOverlays();
      return;
    }

    if (drag.kind === 'lasso') {
      drag.currentClient = { x: ev.clientX, y: ev.clientY };
      drag.shiftKey = Boolean(ev.shiftKey);
      drag.altKey = Boolean(ev.altKey);
      const last = drag.points[drag.points.length - 1];
      if (!last || Math.hypot(world.x - last.x, world.y - last.y) > 4 / state.zoom) {
        drag.points.push(world);
        if (drag.points.length >= 3) {
          lassoLiveAnalysis = analyzeLassoSelection(baseDoc, drag.points, state.lassoConfig, {
            selectedIds: state.selectedIds,
            selectedVertexIds: state.selectedVertexIds,
            selectedSegmentKeys: state.selectedSegmentKeys,
            isolatedItem: getActiveIsolatedItem(),
            shiftKey: drag.shiftKey,
            altKey: drag.altKey,
          });
        }
        renderPreviewAndOverlays();
      }
      return;
    }

    if (drag.kind === 'pencil') {
      let pt = world;
      if (drag.brushMode === 'free') {
        const snapRes = computeMagneticPointSnap(baseDoc, world, {
          zoom: state.zoom,
          toolId: 'draw',
          snapCache: getSnapCache(baseDoc, 'draw'),
          isTouchLayout: state.isTouchLayout,
          event: ev,
        });
        snapIndicators = snapRes.indicators;
        pt = snapRes.snapped ? { x: snapRes.x, y: snapRes.y } : world;
        renderSnapGuides();
      }
      drag.session?.step(pt, typeof performance !== 'undefined' ? performance.now() : Date.now(), state.zoom);
      pencilCursorWorld = pt;
      renderPreviewAndOverlays();
      return;
    }

    const snapAngle45 = (origin, pt) => {
      const dx = pt.x - origin.x;
      const dy = pt.y - origin.y;
      const r = Math.hypot(dx, dy);
      if (r < 1e-4) return pt;
      const ang = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
      return { x: origin.x + Math.cos(ang) * r, y: origin.y + Math.sin(ang) * r };
    };

    if (drag.kind === 'moveVertex') {
      const origObj = drag.origObj;
      let rawTargetWorld = {
        x: drag.anchorWorldStart.x + (world.x - drag.startWorld.x),
        y: drag.anchorWorldStart.y + (world.y - drag.startWorld.y),
      };

      if (drag.constraint === 'horizontal') {
        rawTargetWorld.y = drag.anchorWorldStart.y;
      } else if (drag.constraint === 'vertical') {
        rawTargetWorld.x = drag.anchorWorldStart.x;
      } else if (ev.shiftKey) {
        rawTargetWorld = snapAngle45(drag.anchorWorldStart, rawTargetWorld);
      }

      const snapRes = computeMagneticPointSnap(baseDoc, rawTargetWorld, {
        zoom: state.zoom,
        toolId: 'direct',
        activeObjId: origObj.id,
        movingVertexIds: drag.movingSet,
        referenceAnchorWorld: drag.neighborWorld,
        snapCache: getSnapCache(baseDoc, 'direct'),
        lastSnap: lastMagneticSnap,
        isTouchLayout: state.isTouchLayout,
        event: ev,
      });
      lastMagneticSnap = snapRes.target;
      snapIndicators = snapRes.indicators;
      snappedVertexId = snapRes.target?.vtxId || null;

      let snappedWorld = snapRes.snapped ? { x: snapRes.x, y: snapRes.y } : rawTargetWorld;
      if (drag.constraint === 'horizontal') snappedWorld.y = drag.anchorWorldStart.y;
      if (drag.constraint === 'vertical') snappedWorld.x = drag.anchorWorldStart.x;

      const worldDx = snappedWorld.x - drag.anchorWorldStart.x;
      const worldDy = snappedWorld.y - drag.anchorWorldStart.y;
      const p0Local = worldToLocal(origObj, drag.anchorWorldStart);
      const p1Local = worldToLocal(origObj, { x: drag.anchorWorldStart.x + worldDx, y: drag.anchorWorldStart.y + worldDy });
      const dlx = p1Local.x - p0Local.x;
      const dly = p1Local.y - p0Local.y;

      const origSubs = getSubpaths(origObj);
      const nextSubs = origSubs.map((sp) => ({
        ...sp,
        anchors: sp.anchors.map((a) => {
          if (!drag.movingSet.has(a.id) || a.locked) return a;
          const ax = a.constraint === 'vertical' ? a.x : a.x + dlx;
          const ay = a.constraint === 'horizontal' ? a.y : a.y + dly;
          const adx = ax - a.x;
          const ady = ay - a.y;
          return {
            ...a,
            x: ax,
            y: ay,
            inHandle: a.inHandle ? { x: a.inHandle.x + adx, y: a.inHandle.y + ady } : null,
            outHandle: a.outHandle ? { x: a.outHandle.x + adx, y: a.outHandle.y + ady } : null,
          };
        }),
      }));

      const nextObj = applySubpathsToObject(cloneDeep(origObj), nextSubs);
      liveObjects.set(origObj.id, nextObj);
      replaceLiveObjectNode(origObj.id, baseDoc, false);
      syncDependentTextPaths(new Set([origObj.id]), baseDoc);
      renderSnapGuides();
      scheduleLightingRefresh();
      renderSelectionOverlay();
      return;
    }

    if (drag.kind === 'moveHandle') {
      const constrainedWorld = ev.shiftKey ? snapAngle45(drag.anchorWorld, world) : world;
      const snapRes = computeMagneticPointSnap(baseDoc, constrainedWorld, {
        zoom: state.zoom,
        toolId: 'direct',
        activeObjId: drag.origObj.id,
        referenceAnchorWorld: drag.anchorWorld,
        sourceType: 'handle',
        snapCache: getSnapCache(baseDoc, 'direct'),
        lastSnap: lastMagneticSnap,
        isTouchLayout: state.isTouchLayout,
        event: ev,
      });
      lastMagneticSnap = snapRes.target;
      snapIndicators = snapRes.indicators;
      const targetWorld = snapRes.snapped ? { x: snapRes.x, y: snapRes.y } : constrainedWorld;
      const nextObj = moveVertexHandleWorld(
        cloneDeep(drag.origObj),
        drag.subIdx,
        drag.vtxIdx,
        drag.which,
        targetWorld,
        Boolean(ev.altKey || drag.origType === 'cusp')
      );
      liveObjects.set(drag.origObj.id, nextObj);
      replaceLiveObjectNode(drag.origObj.id, baseDoc, false);
      syncDependentTextPaths(new Set([drag.origObj.id]), baseDoc);
      renderSnapGuides();
      scheduleLightingRefresh();
      renderSelectionOverlay();
      return;
    }

    if (drag.kind === 'bendSegment') {
      const rawPt = {
        x: drag.anchorPointStart.x + (world.x - drag.startWorld.x),
        y: drag.anchorPointStart.y + (world.y - drag.startWorld.y),
      };
      const snapRes = computeMagneticPointSnap(baseDoc, rawPt, {
        zoom: state.zoom,
        toolId: 'direct',
        activeObjId: drag.origObj.id,
        sourceType: 'segment',
        snapCache: getSnapCache(baseDoc, 'direct'),
        lastSnap: lastMagneticSnap,
        isTouchLayout: state.isTouchLayout,
        event: ev,
      });
      lastMagneticSnap = snapRes.target;
      snapIndicators = snapRes.indicators;
      const targetWorld = snapRes.snapped ? { x: snapRes.x, y: snapRes.y } : rawPt;
      const nextObj = bendSegmentAtPointWorld(
        cloneDeep(drag.origObj),
        drag.subIdx,
        drag.segIdx,
        drag.t,
        targetWorld,
        { breakContinuity: Boolean(ev.altKey) }
      );
      liveObjects.set(drag.origObj.id, nextObj);
      replaceLiveObjectNode(drag.origObj.id, baseDoc, false);
      syncDependentTextPaths(new Set([drag.origObj.id]), baseDoc);
      renderSnapGuides();
      scheduleLightingRefresh();
      renderSelectionOverlay();
      return;
    }

    if (drag.kind === 'moveSegment') {
      const dx = world.x - drag.startWorld.x;
      const dy = world.y - drag.startWorld.y;
      const rawPt = { x: drag.refWorld.x + dx, y: drag.refWorld.y + dy };
      const movingSegs = [];
      const origSubs = getSubpaths(drag.origObj);
      (drag.segKeys || []).slice(0, 6).forEach((sk) => {
        const [sIdxStr, iIdxStr] = sk.split(':');
        const sp = origSubs[Number(sIdxStr)];
        if (!sp || !sp.anchors?.length) return;
        const i = Number(iIdxStr);
        const a = sp.anchors[i];
        const b = sp.anchors[(i + 1) % sp.anchors.length];
        if (!a || !b) return;
        const p0 = localToWorld(drag.origObj, a);
        const p3 = localToWorld(drag.origObj, b);
        const p1 = a.outHandle ? localToWorld(drag.origObj, a.outHandle) : p0;
        const p2 = b.inHandle ? localToWorld(drag.origObj, b.inHandle) : p3;
        movingSegs.push({
          p0: { x: p0.x + dx, y: p0.y + dy },
          p1: { x: p1.x + dx, y: p1.y + dy },
          p2: { x: p2.x + dx, y: p2.y + dy },
          p3: { x: p3.x + dx, y: p3.y + dy },
          isCurved: Boolean(a.outHandle || b.inHandle),
        });
      });
      const snapRes = computeMagneticPointSnap(baseDoc, rawPt, {
        zoom: state.zoom,
        toolId: 'direct',
        activeObjId: drag.origObj.id,
        movingVertexIds: drag.movingVertexIds,
        movingSegments: movingSegs,
        sourceType: 'segment',
        snapCache: getSnapCache(baseDoc, 'direct'),
        lastSnap: lastMagneticSnap,
        isTouchLayout: state.isTouchLayout,
        event: ev,
      });
      lastMagneticSnap = snapRes.target;
      snapIndicators = snapRes.indicators;
      const snappedPt = snapRes.snapped ? { x: snapRes.x, y: snapRes.y } : rawPt;
      const sdx = snappedPt.x - drag.refWorld.x;
      const sdy = snappedPt.y - drag.refWorld.y;
      const nextObj = moveSegmentsWorld(cloneDeep(drag.origObj), drag.segKeys, sdx, sdy);
      liveObjects.set(drag.origObj.id, nextObj);
      replaceLiveObjectNode(drag.origObj.id, baseDoc, false);
      syncDependentTextPaths(new Set([drag.origObj.id]), baseDoc);
      renderSnapGuides();
      scheduleLightingRefresh();
      renderSelectionOverlay();
      return;
    }

    if (drag.kind === 'addEndpointDrag') {
      drag.moved = Math.hypot(world.x - drag.startWorld.x, world.y - drag.startWorld.y) > 5 / state.zoom;
      const snapRes = computeMagneticPointSnap(baseDoc, world, {
        zoom: state.zoom,
        toolId: 'direct',
        activeObjId: drag.objId,
        referenceAnchorWorld: drag.startWorld,
        referenceTangent: drag.tangent,
        snapCache: getSnapCache(baseDoc, 'direct'),
        lastSnap: lastMagneticSnap,
        isTouchLayout: state.isTouchLayout,
        event: ev,
      });
      lastMagneticSnap = snapRes.target;
      snapIndicators = snapRes.indicators;
      const targetWorld = snapRes.snapped ? { x: snapRes.x, y: snapRes.y } : world;
      drag.currentWorld = targetWorld;
      const isCurved = Boolean(state.preserveTangent && drag.hasCurve);
      if (isCurved && drag.tangent) {
        const d = Math.hypot(targetWorld.x - drag.startWorld.x, targetWorld.y - drag.startWorld.y) * 0.35;
        endpointDragPreview = {
          fromWorld: drag.startWorld,
          toWorld: targetWorld,
          isCurved: true,
          ctrl1World: { x: drag.startWorld.x + drag.tangent.x * d, y: drag.startWorld.y + drag.tangent.y * d },
          ctrl2World: { x: targetWorld.x - drag.tangent.x * d * 0.65, y: targetWorld.y - drag.tangent.y * d * 0.65 },
        };
      } else {
        endpointDragPreview = { fromWorld: drag.startWorld, toWorld: targetWorld, isCurved: false };
      }
      renderSnapGuides();
      renderSelectionOverlay();
      return;
    }

    if (drag.kind === 'cornerRoundDrag') {
      const ci = drag.cornerInfo;
      const deltaWorld =
        (world.x - drag.startWorld.x) * ci.bisector.x +
        (world.y - drag.startWorld.y) * ci.bisector.y;
      const deltaLocal = deltaWorld / Math.max(0.05, ci.edgeScale || 1);
      const rawRad = drag.startRadius + deltaLocal;
      const rad = Math.max(0, Math.round(rawRad * 10) / 10);
      drag.lastRadius = rad;
      cornerDragInfo = {
        anchorWorld: ci.originWorld,
        radius: rad,
        count: drag.targetCornerIds.length,
      };
      let nextObj;
      if (rad < 0.5) {
        nextObj = revertCornersToOriginal(cloneDeep(drag.origObj), drag.targetCornerIds);
      } else {
        nextObj = applyCornerStyle(cloneDeep(drag.origObj), drag.targetCornerIds, {
          radius: rad,
          style: state.cornerStyle || 'round',
        });
      }
      liveObjects.set(drag.origObj.id, nextObj);
      drag.liveSelIds = getSelectedCornerAnchorIds(nextObj, drag.targetCornerIds);
      state.selectedVertexIds = drag.liveSelIds;
      replaceLiveObjectNode(drag.origObj.id, baseDoc, false);
      scheduleLightingRefresh();
      renderSelectionOverlay();
      return;
    }

    if (drag.kind === 'lightCreate') {
      const dx = world.x - drag.startWorld.x;
      const dy = world.y - drag.startWorld.y;
      const d = Math.hypot(dx, dy);
      if (d > 8 / state.zoom) drag.moved = true;
      drag.currentWorld = world;
      const r = drag.moved ? Math.round(clamp(d, 40, 2400)) : 140;
      const cfg = normalizeLightConfig(drag.lightObj);
      const nextAngle = cfg.emitterType === 'spot' && d > 8 / state.zoom
        ? Math.round((Math.atan2(dy, dx) * 180) / Math.PI)
        : cfg.angle;
      drag.lightObj = {
        ...drag.lightObj,
        transform: {
          ...drag.lightObj.transform,
          x: drag.startWorld.x - r,
          y: drag.startWorld.y - r,
          width: r * 2,
          height: r * 2,
        },
        light: {
          ...cfg,
          radius: r,
          angle: nextAngle,
        },
      };
      scheduleLightingRefresh();
      renderPreviewAndOverlays();
      return;
    }

    if (drag.kind === 'lightOrigin') {
      const dx = world.x - drag.startWorld.x;
      const dy = world.y - drag.startWorld.y;
      if (Math.hypot(dx, dy) > 2 / state.zoom) drag.moved = true;
      const rawCenter = { x: drag.origOrigin.x + dx, y: drag.origOrigin.y + dy };
      const snapRes = computeMagneticPointSnap(baseDoc, rawCenter, {
        zoom: state.zoom,
        toolId: 'select',
        activeObjId: drag.objId,
        snapCache: getSnapCache(baseDoc, 'select'),
        lastSnap: lastMagneticSnap,
        isTouchLayout: state.isTouchLayout,
        event: ev,
      });
      lastMagneticSnap = snapRes.target;
      snapIndicators = snapRes.indicators;
      const c = snapRes.snapped ? { x: snapRes.x, y: snapRes.y } : rawCenter;
      const baseObj = baseDoc.objects[drag.objId];
      if (baseObj) {
        const w = baseObj.transform.width;
        const h = baseObj.transform.height;
        liveTransforms.set(drag.objId, {
          ...baseObj.transform,
          x: c.x - w / 2,
          y: c.y - h / 2,
        });
        applyLiveNodeTransform(drag.objId, baseDoc);
        refreshGpuGlassAfterLiveChange(buildLiveDocProxy(baseDoc), new Set([drag.objId]), true);
        renderSnapGuides();
        if (!isDeferredLightMoveDrag(drag, baseDoc)) {
          scheduleLightingRefresh();
        }
        scheduleLgLightRefresh([drag.objId], baseDoc);
        renderSelectionOverlay();
      }
      return;
    }

    if (drag.kind === 'lightRadius') {
      const baseObj = baseDoc.objects[drag.objId];
      if (!baseObj) return;
      const origin = getEffectiveLightOriginForGizmo(baseObj, baseDoc);
      let nextR = Math.round(clamp(Math.hypot(world.x - origin.x, world.y - origin.y), 24, 3000));
      if (ev.altKey) nextR = Math.max(24, Math.round(nextR / 10) * 10);
      const cfg = normalizeLightConfig(baseObj);
      const nextObj = {
        ...cloneDeep(baseObj),
        transform: {
          ...baseObj.transform,
          x: origin.x - nextR,
          y: origin.y - nextR,
          width: nextR * 2,
          height: nextR * 2,
        },
        light: { ...cfg, radius: nextR },
      };
      liveObjects.set(drag.objId, nextObj);
      replaceLiveObjectNode(drag.objId, baseDoc, true);
      scheduleLightingRefresh();
      scheduleLgLightRefresh([drag.objId], baseDoc);
      renderSelectionOverlay();
      return;
    }

    if (drag.kind === 'lightDirection') {
      const baseObj = baseDoc.objects[drag.objId];
      if (!baseObj) return;
      const origin = getEffectiveLightOriginForGizmo(baseObj, baseDoc);
      const dx = world.x - origin.x;
      const dy = world.y - origin.y;
      let deg = (Math.atan2(dy, dx) * 180) / Math.PI;
      if (ev.shiftKey) deg = Math.round(deg / 15) * 15;
      const cfg = normalizeLightConfig(baseObj);
      const d = Math.hypot(dx, dy);
      const nextR = ev.altKey ? cfg.radius : Math.round(clamp(d / 0.75, 40, 3000));
      const nextObj = {
        ...cloneDeep(baseObj),
        transform: {
          ...baseObj.transform,
          x: origin.x - nextR,
          y: origin.y - nextR,
          width: nextR * 2,
          height: nextR * 2,
        },
        light: {
          ...cfg,
          angle: Math.round(deg * 10) / 10,
          radius: nextR,
        },
      };
      liveObjects.set(drag.objId, nextObj);
      replaceLiveObjectNode(drag.objId, baseDoc, true);
      scheduleLightingRefresh();
      scheduleLgLightRefresh([drag.objId], baseDoc);
      renderSelectionOverlay();
      return;
    }

    if (drag.kind === 'lightCone') {
      const baseObj = baseDoc.objects[drag.objId];
      if (!baseObj) return;
      const origin = getEffectiveLightOriginForGizmo(baseObj, baseDoc);
      const cfg = normalizeLightConfig(baseObj);
      const pointerAng = (Math.atan2(world.y - origin.y, world.x - origin.x) * 180) / Math.PI;
      let diff = pointerAng - (cfg.angle || 0);
      while (diff > 180) diff -= 360;
      while (diff < -180) diff += 360;
      const nextCone = Math.round(clamp(Math.abs(diff) * 2, 10, 176));
      const nextObj = {
        ...cloneDeep(baseObj),
        light: {
          ...cfg,
          coneAngle: nextCone,
        },
      };
      liveObjects.set(drag.objId, nextObj);
      replaceLiveObjectNode(drag.objId, baseDoc, true);
      scheduleLightingRefresh();
      scheduleLgLightRefresh([drag.objId], baseDoc);
      renderSelectionOverlay();
      return;
    }

    if (drag.kind === 'waterDropHandle') {
      const baseObj = baseDoc.objects[drag.objId];
      if (!baseObj) return;
      const localPt = applyAffineToPoint(drag.invWorldMat, world);
      const nextWd = applyWaterDropHandleDrag(drag.baseCfg, drag.handleId, localPt, drag.localBox);
      const nextObj = {
        ...cloneDeep(baseObj),
        waterDrop: nextWd,
      };
      drag.currentCfg = nextWd;
      liveObjects.set(drag.objId, nextObj);
      replaceLiveObjectNode(drag.objId, baseDoc, false);
      callbacks.onWaterDropLiveChange?.(drag.objId, nextWd);
      renderSelectionOverlay();
      return;
    }

    if (drag.kind === 'textSelect') {
      const localPt = worldToLocal(drag.textObj, world);
      const hit = hitTestTextPosition(drag.textObj.text, drag.textObj.transform.width, drag.textObj.transform.height, localPt.x, localPt.y);
      callbacks.onTextSelectionChange?.(drag.anchor, hit.offset, null);
      return;
    }

    if (drag.kind === 'eyedropperPoint') {
      updateEyedropperLoupe(ev.clientX, ev.clientY, world, true, ev.altKey, drag.isTouch || ev.isTouch);
      return;
    }

    if (drag.kind === 'eyedropperArea') {
      drag.currentWorld = world;
      updateEyedropperLoupe(ev.clientX, ev.clientY, world, false, ev.altKey, drag.isTouch || ev.isTouch);
      renderPreviewAndOverlays();
      return;
    }

    if (drag.kind === 'dragGuide') {
      const snapRes = computeMagneticPointSnap(baseDoc, world, {
        zoom: state.zoom,
        toolId: 'guide',
        snapCache: getSnapCache(baseDoc, 'guide'),
        isTouchLayout: state.isTouchLayout,
        event: ev,
      });
      snapIndicators = snapRes.indicators;
      const pt = snapRes.snapped ? { x: snapRes.x, y: snapRes.y } : world;
      drag.pos = drag.orientation === 'vertical' ? pt.x : pt.y;
      renderSnapGuides();
      renderPreviewAndOverlays();
    }
  }

  function flushDragFrame() {
    rafId = null;
    if (!pendingMoveEvent) return;
    const ev = pendingMoveEvent;
    pendingMoveEvent = null;
    processDragFrame(ev);
  }

  function scheduleDragFrame() {
    if (rafId !== null) return;
    rafId = window.requestAnimationFrame(flushDragFrame);
  }

  const handlePointerMove = (e) => {
    if (activePointers.has(e.pointerId)) {
      activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }

    if (activePointers.size >= 2 && pinchStart) {
      pendingPenTouch = null;
      const pts = Array.from(activePointers.values());
      const ptsSvg = pts.map((p) => clientToSvgScreen(p.x, p.y));
      const nextVp = computePinchTransform(pinchStart, ptsSvg);
      if (nextVp) {
        state.zoom = nextVp.zoom;
        state.pan = nextVp.pan;
        syncWorldLayerTransforms();
        renderRulers();
        drawGlassLayerNow(true);
        if (callbacks.onViewportChange) {
          callbacks.onViewportChange(nextVp, false);
        } else {
          callbacks.onZoomChange(nextVp.zoom);
          callbacks.onPanChange(nextVp.pan);
        }
      }
      return;
    }

    if (ignoreSinglePointerUntilZero) return;

    const shouldProcessMultipointMove =
      state.activeTool === 'knife' && state.knifeConfig?.drawMode === 'multipoint' && knifeActiveStroke.length >= 1;
    const isTouchPointer = state.isTouchLayout || e.pointerType === 'touch';
    const shouldProcessPenMove = isPenToolActive() && (penAnchors.length > 0 || penDraggingHandle || penRepositionLast || penSegmentDragActive || Boolean(pendingPenTouch) || !isTouchPointer);
    const shouldProcessEyedropperHover = state.activeTool === 'eyedropper' && !isTouchPointer;
    const shouldProcessPencilHover = state.activeTool === 'pencil' && !isTouchPointer;
    const shouldProcessGlassHeatHover = state.activeTool === 'glassHeat' && !isTouchPointer;
    const shouldProcessCompassHover = state.activeTool === 'compass' && !isTouchPointer;
    const shouldProcessShapeBuilderHover = state.activeTool === 'shapeBuilder' && !isTouchPointer;
    const shouldProcessDimensionHover = state.activeTool === 'dimension' && !isTouchPointer;
    const shouldProcessLightEmitterHover =
      state.activeTool === 'light2d' && Boolean(state.lightToolConfig?.objectEmitterPick) && !isTouchPointer;

    if ((state.activeTool === 'eyedropper' || state.activeTool === 'pencil' || shouldProcessGlassHeatHover || shouldProcessLightEmitterHover) && drag.kind === 'none') {
      const rect = root.getBoundingClientRect();
      if (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom) {
        if (state.activeTool === 'eyedropper') {
          eyedropperCursor = null;
          loupeOverlay.hide();
        }
        if (state.activeTool === 'pencil') {
          pencilCursorWorld = null;
        }
        if (shouldProcessGlassHeatHover) {
          glassHeatCursor = null;
        }
        if (shouldProcessLightEmitterHover) {
          hoverEmitterCandidateId = null;
        }
        renderPreviewAndOverlays();
        return;
      }
    }

    if (drag.kind === 'none' && !shouldProcessPenMove && !shouldProcessMultipointMove && !shouldProcessEyedropperHover && !shouldProcessPencilHover && !shouldProcessGlassHeatHover && !shouldProcessCompassHover && !shouldProcessShapeBuilderHover && !shouldProcessDimensionHover && !shouldProcessLightEmitterHover) return;

    pendingMoveEvent = {
      clientX: e.clientX,
      clientY: e.clientY,
      shiftKey: e.shiftKey,
      altKey: e.altKey,
      ctrlKey: e.ctrlKey,
      metaKey: e.metaKey,
      isTouch: isTouchPointer,
    };
    scheduleDragFrame();
  };

  function commitLiveToDoc(baseDoc, postProcessObj = null) {
    const next = cloneDeep(baseDoc);
    liveTransforms.forEach((tr, id) => {
      if (next.objects[id]) next.objects[id].transform = cloneDeep(tr);
    });
    liveObjects.forEach((obj, id) => {
      next.objects[id] = cloneDeep(obj);
    });
    if (liveArtboards) {
      next.artboards = cloneDeep(liveArtboards);
    }
    if (postProcessObj) {
      postProcessObj(next);
    }
    syncLiveSymmetryPairsInDoc(baseDoc, next, state.selectedIds);
    cancelProceduralRefinement();
    cancelLiveSelectionOverridesRaf();
    cancelLgLightRefresh();
    liveTransforms.clear();
    liveObjects.clear();
    liveArtboards = null;
    state.doc = next;
    snapCache.invalidate();
    return next;
  }

  const handlePointerUp = (e) => {
    activePointers.delete(e.pointerId);
    if (activePointers.size < 2) pinchStart = null;
    releasePointer(e);

    if (ignoreSinglePointerUntilZero) {
      pendingPenTouch = null;
      if (activePointers.size === 0) {
        ignoreSinglePointerUntilZero = false;
        if (pinchUsedInSequence) {
          pinchCooldownUntil = performance.now() + 260;
          pinchUsedInSequence = false;
        }
      }
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      pendingMoveEvent = null;
      drag = { kind: 'none' };
      return;
    }

    if (rafId !== null) {
      window.cancelAnimationFrame(rafId);
      rafId = null;
    }
    if (pendingMoveEvent) {
      const ev = pendingMoveEvent;
      pendingMoveEvent = null;
      processDragFrame(ev);
    }

    if (isPenToolActive() && pendingPenTouch && pendingPenTouch.pointerId === e.pointerId) {
      const pending = pendingPenTouch;
      pendingPenTouch = null;
      const now = performance.now();
      if (activePointers.size === 0 && !pinchUsedInSequence && now >= pinchCooldownUntil && now >= wheelZoomUntil) {
        savePenGestureSnapshot();
        executePenPointPlacement(pending.startWorld, pending.toolId, pending.ev, { isTouchTap: true });
        penPreGestureSnapshot = null;
      }
      return;
    }

    if (isPenToolActive() && penDraggingHandle) {
      penDraggingHandle = false;
      penPreGestureSnapshot = null;
      return;
    }
    if (isPenToolActive() && penRepositionLast) {
      penRepositionLast = false;
      penPreGestureSnapshot = null;
      return;
    }
    if (isPenToolActive() && penSegmentDragActive) {
      penSegmentDragActive = false;
      penPreGestureSnapshot = null;
      if (penAnchors.length === 1 && penCursor && Math.hypot(penCursor.x - penAnchors[0].x, penCursor.y - penAnchors[0].y) >= 6 / state.zoom) {
        const pCfg = resolvePenConfig(state.doc, state.activeTool);
        appendPenPointOrTrace(penCursor, penHoverContourHit, pCfg, penHoverVertexBridge);
        finalizePenPath(false);
      }
      return;
    }

    snapGuides = [];
    snapIndicators = [];
    lastMagneticSnap = null;
    lastBoxSnap = null;
    snappedVertexId = null;
    endpointDragPreview = null;
    cornerDragInfo = null;

    if (drag.kind === 'none') {
      renderSnapGuides();
      return;
    }

    const finishedDrag = drag;
    drag = { kind: 'none' };
    if (activeInteractionTag) {
      callbacks.onInteractionEnd?.(activeInteractionTag);
      activeInteractionTag = null;
    }
    const doc = finishedDrag.baseDoc || state.doc;

    if (finishedDrag.kind === 'zoomMarquee') {
      const screenMove = Math.hypot(e.clientX - finishedDrag.startClient.x, e.clientY - finishedDrag.startClient.y);
      if (screenMove < 6) {
        const screenPt = clientToSvgScreen(e.clientX, e.clientY);
        const factor = finishedDrag.zoomOut ? 1 / 1.35 : 1.35;
        const nextVp = computeZoomAroundPoint({ zoom: state.zoom, pan: state.pan }, state.zoom * factor, screenPt);
        if (callbacks.onViewportChange) {
          callbacks.onViewportChange(nextVp, true);
        } else {
          callbacks.onPanChange(nextVp.pan);
          callbacks.onZoomChange(nextVp.zoom);
        }
      } else {
        const x = Math.min(finishedDrag.startWorld.x, finishedDrag.currentWorld.x);
        const y = Math.min(finishedDrag.startWorld.y, finishedDrag.currentWorld.y);
        const width = Math.max(4, Math.abs(finishedDrag.currentWorld.x - finishedDrag.startWorld.x));
        const height = Math.max(4, Math.abs(finishedDrag.currentWorld.y - finishedDrag.startWorld.y));
        callbacks.onZoomToolMarquee?.(
          { x, y, width, height, right: x + width, bottom: y + height, cx: x + width / 2, cy: y + height / 2 },
          finishedDrag.zoomOut
        );
      }
      renderSnapGuides();
      renderPreviewAndOverlays();
      return;
    }

    if (
      finishedDrag.kind === 'compassPivot' ||
      finishedDrag.kind === 'compassMoveAll' ||
      finishedDrag.kind === 'compassRadius' ||
      finishedDrag.kind === 'compassLeadAdjust' ||
      finishedDrag.kind === 'compassEndAngle' ||
      finishedDrag.kind === 'compassPlaceRadius'
    ) {
      const finalCfg = normalizeCompassConfig(finishedDrag.currentCfg || state.compassConfig);
      state.compassConfig = finalCfg;
      callbacks.onCompassConfigChange?.(finalCfg);
      renderSnapGuides();
      renderPreviewAndOverlays();
      return;
    }

    if (finishedDrag.kind === 'compassSweep') {
      const finalSweep = compassSweepPreview;
      compassSweepPreview = null;
      const finalCfg = normalizeCompassConfig(finishedDrag.currentCfg || state.compassConfig);
      state.compassConfig = finalCfg;
      callbacks.onCompassConfigChange?.(finalCfg);
      if (finalSweep && finalSweep >= 4) {
        commitCompassDraft(finalCfg, finalSweep);
      }
      renderSnapGuides();
      renderPreviewAndOverlays();
      return;
    }

    if (finishedDrag.kind === 'eyedropperPoint') {
      const rect = root.getBoundingClientRect();
      const insideCanvas =
        e.clientX >= rect.left && e.clientX <= rect.right && e.clientY >= rect.top && e.clientY <= rect.bottom;
      let sample = null;
      if (insideCanvas) {
        const world = clientToWorld(e.clientX, e.clientY);
        sample = sampleEyedropperAt(e.clientX, e.clientY, world, e.altKey);
      } else if (eyedropperCursor?.worldPt) {
        sample = sampleEyedropperAt(
          eyedropperCursor.clientX,
          eyedropperCursor.clientY,
          eyedropperCursor.worldPt,
          eyedropperCursor.altKey
        );
      }
      if (sample) callbacks.onEyedropperSample?.(sample, true);
      if (finishedDrag.isTouch || state.isTouchLayout || e.pointerType === 'touch' || !insideCanvas) {
        eyedropperCursor = null;
        loupeOverlay.hide();
      }
      renderSnapGuides();
      renderPreviewAndOverlays();
      return;
    }

    if (finishedDrag.kind === 'eyedropperArea') {
      const rect = root.getBoundingClientRect();
      const insideCanvas =
        e.clientX >= rect.left && e.clientX <= rect.right && e.clientY >= rect.top && e.clientY <= rect.bottom;
      const startPt = finishedDrag.startWorld;
      const endPt = finishedDrag.currentWorld || startPt;
      if (startPt && endPt) {
        const x1 = Math.min(startPt.x, endPt.x);
        const y1 = Math.min(startPt.y, endPt.y);
        const x2 = Math.max(startPt.x, endPt.x);
        const y2 = Math.max(startPt.y, endPt.y);
        let sample = null;
        if (x2 - x1 < 4 / state.zoom && y2 - y1 < 4 / state.zoom) {
          if (insideCanvas) {
            sample = sampleEyedropperAt(e.clientX, e.clientY, endPt, e.altKey);
          } else if (eyedropperCursor?.worldPt) {
            sample = sampleEyedropperAt(
              eyedropperCursor.clientX,
              eyedropperCursor.clientY,
              eyedropperCursor.worldPt,
              eyedropperCursor.altKey
            );
          }
        } else {
          sample = compositeSampler.sampleCanvasArea(doc, { x1, y1, x2, y2 }, { zoom: state.zoom });
        }
        if (sample) callbacks.onEyedropperSample?.(sample, true);
      }
      if (finishedDrag.isTouch || state.isTouchLayout || e.pointerType === 'touch' || !insideCanvas) {
        eyedropperCursor = null;
        loupeOverlay.hide();
      }
      renderSnapGuides();
      renderPreviewAndOverlays();
      return;
    }

    if (finishedDrag.kind === 'textSelect') {
      focusTextInput();
      renderSnapGuides();
      return;
    }

    if (finishedDrag.kind === 'knifeFree' || finishedDrag.kind === 'knifeStraight') {
      const pts = [...knifeActiveStroke];
      let totalLen = 0;
      for (let i = 1; i < pts.length; i++) {
        totalLen += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
      }
      if (pts.length >= 2 && totalLen >= 4 / state.zoom) {
        if (state.knifeConfig.multiCutPreview) {
          knifeStagedStrokes.push(pts);
          knifeActiveStroke = [];
          updateKnifePreview();
        } else {
          executeKnifeStrokes([pts]);
        }
      } else {
        knifeActiveStroke = [];
        updateKnifePreview();
      }
      renderSnapGuides();
      return;
    }

    if (finishedDrag.isCutterDrag) {
      const overrides = buildSessionOverridesFromLive();
      updateObjectCutterPreview(true);
      renderSnapGuides();
      renderPreviewAndOverlays();
      callbacks.onCutterTransformChange?.(overrides);
      return;
    }

    const wasDeferredLightDrag = isDeferredLightMoveDrag(finishedDrag, doc);

    if (finishedDrag.kind === 'move') {
      if (liveTransforms.size > 0 && finishedDrag.moved) {
        const next = commitLiveToDoc(doc);
        callbacks.onCommitDoc(next, 'Mover objeto');
      } else {
        liveTransforms.clear();
      }
    } else if (finishedDrag.kind === 'resize') {
      if (liveObjects.size > 0) {
        const next = commitLiveToDoc(doc);
        callbacks.onCommitDoc(next, 'Redimensionar objeto');
      }
    } else if (finishedDrag.kind === 'rotate') {
      if (liveTransforms.size > 0) {
        const next = commitLiveToDoc(doc);
        callbacks.onCommitDoc(next, 'Rotacionar objeto');
      }
    } else if (finishedDrag.kind === 'skew') {
      if (liveTransforms.size > 0) {
        const next = commitLiveToDoc(doc);
        callbacks.onCommitDoc(next, 'Inclinar objeto (Skew)');
      }
    } else if (finishedDrag.kind === 'pivot') {
      if (liveTransforms.size > 0) {
        const next = commitLiveToDoc(doc);
        callbacks.onCommitDoc(next, 'Ajustar pivô de rotação');
      }
    } else if (finishedDrag.kind === 'moveArtboard') {
      const rect = finishedDrag.currentRect;
      const moved = rect && (Math.abs(rect.x - finishedDrag.origArt.x) > 0 || Math.abs(rect.y - finishedDrag.origArt.y) > 0);
      if (finishedDrag.altDuplicate && moved) {
        liveArtboards = null;
        liveTransforms.clear();
        snapCache.invalidate();
        const res = duplicateArtboardInDoc(doc, finishedDrag.artId, {
          withObjects: state.artboardConfig?.duplicateWithObjects !== false,
          x: rect.x,
          y: rect.y,
        });
        callbacks.onCommitDoc(res.nextDoc, 'Duplicar prancheta (Alt + arrastar)');
      } else if (liveArtboards && moved) {
        const next = commitLiveToDoc(doc);
        callbacks.onCommitDoc(next, 'Mover prancheta');
      } else {
        liveArtboards = null;
        liveTransforms.clear();
        renderArtboards();
      }
    } else if (finishedDrag.kind === 'resizeArtboard') {
      const rect = finishedDrag.currentRect;
      const changed =
        rect &&
        (rect.x !== finishedDrag.origArt.x ||
          rect.y !== finishedDrag.origArt.y ||
          rect.width !== finishedDrag.origArt.width ||
          rect.height !== finishedDrag.origArt.height);
      cancelProceduralRefinement();
      cancelLiveSelectionOverridesRaf();
      cancelLgLightRefresh();
      liveArtboards = null;
      liveTransforms.clear();
      snapCache.invalidate();
      if (changed) {
        const next = resizeArtboardRectInDoc(doc, finishedDrag.artId, rect, {
          scaleObjects: Boolean(state.artboardConfig?.scaleObjectsOnResize),
        });
        state.doc = next;
        callbacks.onCommitDoc(next, 'Redimensionar prancheta');
      } else {
        renderArtboards();
      }
    } else if (finishedDrag.kind === 'moveVertex') {
      const next = commitLiveToDoc(doc, (d) => {
        const o = d.objects[finishedDrag.origObj.id];
        if (o && o.kind === 'path') d.objects[o.id] = normalizePathObjectWorld(o);
      });
      callbacks.onCommitDoc(next, 'Mover vértice(s)');
    } else if (finishedDrag.kind === 'moveHandle') {
      const next = commitLiveToDoc(doc, (d) => {
        const o = d.objects[finishedDrag.origObj.id];
        if (o && o.kind === 'path') d.objects[o.id] = normalizePathObjectWorld(o);
      });
      callbacks.onCommitDoc(next, 'Editar alça Bézier');
    } else if (finishedDrag.kind === 'bendSegment') {
      const next = commitLiveToDoc(doc, (d) => {
        const o = d.objects[finishedDrag.origObj.id];
        if (o && o.kind === 'path') d.objects[o.id] = normalizePathObjectWorld(o);
      });
      callbacks.onCommitDoc(next, 'Curvar segmento');
    } else if (finishedDrag.kind === 'moveSegment') {
      const next = commitLiveToDoc(doc, (d) => {
        const o = d.objects[finishedDrag.origObj.id];
        if (o && o.kind === 'path') d.objects[o.id] = normalizePathObjectWorld(o);
      });
      callbacks.onCommitDoc(next, 'Mover segmento(s)');
    } else if (finishedDrag.kind === 'cornerRoundDrag') {
      const next = commitLiveToDoc(doc);
      const finalObj = next.objects[finishedDrag.origObj.id];
      const finalSel = getSelectedCornerAnchorIds(finalObj, finishedDrag.targetCornerIds);
      const count = finishedDrag.targetCornerIds?.length || 1;
      callbacks.onCommitDoc(
        next,
        (finishedDrag.lastRadius || 0) < 0.5
          ? `Reverter ${count > 1 ? `${count} cantos` : 'canto'}`
          : `Arredondar ${count > 1 ? `${count} cantos` : 'canto'} (${finishedDrag.lastRadius}px)`
      );
      if (finalSel.length > 0) {
        callbacks.onSelectVertices(finalSel);
        callbacks.onActiveVertexChange?.(finalSel[0]);
      }
    } else if (finishedDrag.kind === 'addEndpointDrag') {
      const next = cloneDeep(doc);
      const target = next.objects[finishedDrag.objId];
      if (target && target.kind === 'path') {
        const res = addVertexAtEndpoints(target, {
          subIdx: finishedDrag.subIdx,
          end: finishedDrag.endKind,
          distance: 60,
          targetWorld: finishedDrag.moved ? finishedDrag.currentWorld : null,
          preserveTangent: state.preserveTangent !== false,
        });
        next.objects[target.id] = res.obj;
        callbacks.onCommitDoc(next, 'Adicionar vértice na ponta');
        if (res.addedIds.length > 0) {
          callbacks.onSelectVertices(res.addedIds);
          callbacks.onActiveVertexChange?.(res.addedIds[0]);
        }
      }
    } else if (finishedDrag.kind === 'marquee') {
      const x1 = Math.min(finishedDrag.startWorld.x, finishedDrag.currentWorld.x);
      const y1 = Math.min(finishedDrag.startWorld.y, finishedDrag.currentWorld.y);
      const x2 = Math.max(finishedDrag.startWorld.x, finishedDrag.currentWorld.x);
      const y2 = Math.max(finishedDrag.startWorld.y, finishedDrag.currentWorld.y);
      if (x2 - x1 > 4 / state.zoom && y2 - y1 > 4 / state.zoom) {
        if (state.activeTool === 'direct' && state.selectedIds.length === 1 && doc.objects[state.selectedIds[0]]?.kind === 'path') {
          const p = doc.objects[state.selectedIds[0]];
          const subs = getSubpaths(p);
          if (state.nodeMode === 'selectSegment') {
            const hitSegs = e.shiftKey ? new Set(state.selectedSegmentKeys) : new Set();
            subs.forEach((sp, subIdx) => {
              const n = sp.anchors.length;
              const cnt = sp.closed ? n : n - 1;
              for (let i = 0; i < cnt; i++) {
                const pa = localToWorld(p, sp.anchors[i]);
                const pb = localToWorld(p, sp.anchors[(i + 1) % n]);
                const mx = (pa.x + pb.x) / 2, my = (pa.y + pb.y) / 2;
                if (mx >= x1 && mx <= x2 && my >= y1 && my <= y2) hitSegs.add(`${subIdx}:${i}`);
              }
            });
            callbacks.onSelectSegments?.(Array.from(hitSegs));
          } else {
            const hitVerts = (e.shiftKey || state.cornerMultiSelect) ? new Set(state.selectedVertexIds) : new Set();
            subs.forEach((sp) => {
              sp.anchors.forEach((a) => {
                const wp = localToWorld(p, a);
                if (wp.x >= x1 && wp.x <= x2 && wp.y >= y1 && wp.y <= y2) hitVerts.add(a.id);
              });
            });
            inspectPathCorners(p).forEach((corner) => {
              const origW = corner.originWorld;
              const origInside = origW && origW.x >= x1 && origW.x <= x2 && origW.y >= y1 && origW.y <= y2;
              const anyAnchorInside = corner.anchorIds.some((id) => hitVerts.has(id));
              if (origInside || anyAnchorInside) {
                corner.anchorIds.forEach((id) => hitVerts.add(id));
              }
            });
            const nextList = Array.from(hitVerts);
            callbacks.onSelectVertices(nextList);
            if (nextList.length > 0) callbacks.onActiveVertexChange?.(nextList[0]);
          }
        } else {
          const hitIds = [];
          Object.values(doc.objects).forEach((o) => {
            if (o.parentId !== null || !isObjectCanvasSelectable(doc, o.id)) return;
            const b = getObjectBBox(o);
            if (b.x < x2 && b.right > x1 && b.y < y2 && b.bottom > y1) hitIds.push(o.id);
          });
          callbacks.onSelectIds(hitIds);
        }
      }
    } else if (finishedDrag.kind === 'shapeBuilder') {
      const analysis = state.shapeBuilderAnalysis;
      const cfg = state.shapeBuilderConfig || SHAPE_BUILDER_DEFAULT_CONFIG;
      const pickedIds = [...sbDragRegionIds];
      const useAlt = Boolean(e.altKey || sbDragAlt);
      sbDragRegionIds = [];
      sbDragStroke = [];
      sbDragAlt = false;
      if (analysis?.ok && pickedIds.length > 0) {
        const baseMode = cfg.mode === 'erase' ? 'erase' : cfg.mode === 'extract' ? 'extract' : 'merge';
        const effectiveAction = useAlt
          ? (baseMode === 'erase' ? 'merge' : 'erase')
          : baseMode;
        const res = applyShapeBuilderAction(doc, analysis, pickedIds, effectiveAction, cfg);
        if (res.ok) {
          callbacks.onShapeBuilderCommit?.(res);
        } else if (res.message) {
          callbacks.onNotify?.(res.message, 'warning');
        }
      }
      renderPreviewAndOverlays();
    } else if (finishedDrag.kind === 'blendSpine') {
      svg.style.cursor = '';
      renderPreviewAndOverlays();
    } else if (finishedDrag.kind === 'blendMove') {
      svg.style.cursor = '';
      if (finishedDrag.moved && liveTransforms.size > 0) {
        const next = commitLiveToDoc(doc);
        callbacks.onCommitDoc(next, 'Reposicionar objeto da mescla');
      } else {
        liveTransforms.clear();
        if (!finishedDrag.fromBadge && state.selectedIds.includes(finishedDrag.objectId)) {
          callbacks.onSelectIds?.(state.selectedIds.filter((id) => id !== finishedDrag.objectId));
        }
        renderPreviewAndOverlays();
      }
    } else if (finishedDrag.kind === 'envelopeHandle') {
      svg.style.cursor = '';
      renderPreviewAndOverlays();
    } else if (finishedDrag.kind === 'lasso') {
      lassoLiveAnalysis = null;
      const movedPx = finishedDrag.startClient
        ? Math.hypot((e.clientX || 0) - finishedDrag.startClient.x, (e.clientY || 0) - finishedDrag.startClient.y)
        : 999;
      const shift = Boolean(e.shiftKey || finishedDrag.shiftKey);
      const alt = Boolean(e.altKey || finishedDrag.altKey);

      let res;
      if (finishedDrag.points.length >= 3 && movedPx >= 6) {
        res = analyzeLassoSelection(doc, finishedDrag.points, state.lassoConfig, {
          selectedIds: state.selectedIds,
          selectedVertexIds: state.selectedVertexIds,
          selectedSegmentKeys: state.selectedSegmentKeys,
          isolatedItem: getActiveIsolatedItem(),
          shiftKey: shift,
          altKey: alt,
        });
      } else {
        const clickWorld = clientToWorld(e.clientX, e.clientY);
        res = lassoClickSelect(doc, clickWorld, 8 / Math.max(0.1, state.zoom), state.lassoConfig, {
          selectedIds: state.selectedIds,
          selectedVertexIds: state.selectedVertexIds,
          selectedSegmentKeys: state.selectedSegmentKeys,
          isolatedItem: getActiveIsolatedItem(),
          shiftKey: shift,
          altKey: alt,
        });
      }

      const idsChanged = res.objectIds.join(',') !== state.selectedIds.join(',');
      if (idsChanged) {
        callbacks.onSelectIds(res.objectIds);
      }

      if (res.resolvedMode === 'vertices') {
        if (state.selectedSegmentKeys.length > 0) callbacks.onSelectSegments?.([]);
        callbacks.onSelectVertices?.(res.vertexIds);
        if (res.vertexIds.length > 0) callbacks.onActiveVertexChange?.(res.vertexIds[0]);
        else callbacks.onActiveVertexChange?.(null);
      } else if (res.resolvedMode === 'segments') {
        if (state.selectedVertexIds.length > 0) callbacks.onSelectVertices?.([]);
        callbacks.onActiveVertexChange?.(null);
        callbacks.onSelectSegments?.(res.segmentKeys);
      } else {
        if (!idsChanged && (state.selectedVertexIds.length > 0 || state.selectedSegmentKeys.length > 0)) {
          callbacks.onSelectVertices?.([]);
          callbacks.onActiveVertexChange?.(null);
          callbacks.onSelectSegments?.([]);
        }
      }
    } else if (finishedDrag.kind === 'drawShape') {
      let x = Math.min(finishedDrag.startWorld.x, finishedDrag.currentWorld.x);
      let y = Math.min(finishedDrag.startWorld.y, finishedDrag.currentWorld.y);
      let w = Math.abs(finishedDrag.currentWorld.x - finishedDrag.startWorld.x);
      let h = Math.abs(finishedDrag.currentWorld.y - finishedDrag.startWorld.y);
      const clickThresh = 6 / Math.max(0.1, state.zoom);
      const isClick = w < clickThresh && h < clickThresh;
      if (isClick) {
        w = 140;
        h = finishedDrag.shapeKind === 'line' ? 0 : 140;
      } else {
        if (finishedDrag.shapeKind === 'circle' || (e.shiftKey && finishedDrag.shapeKind !== 'line')) {
          const size = Math.max(w, h);
          if (finishedDrag.currentWorld.x < finishedDrag.startWorld.x) {
            x = finishedDrag.startWorld.x - size;
          }
          if (finishedDrag.currentWorld.y < finishedDrag.startWorld.y) {
            y = finishedDrag.startWorld.y - size;
          }
          w = size;
          h = size;
        }
        if (finishedDrag.shapeKind !== 'line') {
          w = Math.max(2, w);
          h = Math.max(2, h);
        }
      }
      const next = cloneDeep(doc);
      const shape = createShapeObject(finishedDrag.shapeKind, next.activeArtboardId, next.activeLayerId, x, y, w, h);
      if (finishedDrag.shapeKind === 'line') {
        const dx = finishedDrag.currentWorld.x - finishedDrag.startWorld.x;
        const dy = finishedDrag.currentWorld.y - finishedDrag.startWorld.y;
        if (isClick) {
          shape.transform.x = finishedDrag.startWorld.x;
          shape.transform.y = finishedDrag.startWorld.y;
          shape.transform.width = 140;
          shape.transform.height = 0;
        } else if (dx >= 0) {
          shape.transform.x = finishedDrag.startWorld.x;
          shape.transform.y = finishedDrag.startWorld.y;
          shape.transform.width = Math.max(2, dx);
          shape.transform.height = dy;
        } else {
          shape.transform.x = finishedDrag.currentWorld.x;
          shape.transform.y = finishedDrag.currentWorld.y;
          shape.transform.width = Math.max(2, -dx);
          shape.transform.height = -dy;
        }
      }
      next.objects[shape.id] = shape;
      const layer = next.layers.find((l) => l.id === next.activeLayerId) ?? next.layers[0];
      if (layer) layer.objectIds.push(shape.id);
      if (isLiveSymmetryDrawingActive(next)) {
        attachLiveSymmetryPair(next, shape.id);
      }
      callbacks.onCommitDoc(next, `Criar ${shape.name}`);
      callbacks.onSelectIds([shape.id]);
    } else if (finishedDrag.kind === 'drawArtboard') {
      const sx = finishedDrag.startWorld.x;
      const sy = finishedDrag.startWorld.y;
      const cx = finishedDrag.currentWorld.x;
      const cy = finishedDrag.currentWorld.y;
      let pw = Math.abs(cx - sx);
      let ph = Math.abs(cy - sy);
      if (finishedDrag.altKey) {
        pw *= 2;
        ph *= 2;
      }
      if (pw >= 16 || ph >= 16) {
        if (finishedDrag.shiftKey) {
          const size = Math.max(pw, ph);
          pw = size;
          ph = size;
        }
        let x;
        let y;
        if (finishedDrag.altKey) {
          x = sx - pw * 0.5;
          y = sy - ph * 0.5;
        } else {
          x = cx < sx ? sx - pw : sx;
          y = cy < sy ? sy - ph : sy;
        }
        const activeRef = doc.artboards.find((a) => a.id === doc.activeArtboardId) || doc.artboards[0];
        const res = createArtboardInDoc(doc, {
          x: Math.round(x),
          y: Math.round(y),
          width: Math.max(64, Math.round(pw)),
          height: Math.max(64, Math.round(ph)),
          background: activeRef?.background || '#1E2028',
        });
        callbacks.onCommitDoc(res.nextDoc, 'Criar prancheta');
      }
    } else if (finishedDrag.kind === 'pencil' && finishedDrag.session) {
      const sessionRes = finishedDrag.session.finish();
      const built = buildVectorResultFromBrushSession(sessionRes);
      if (built && built.subpaths && built.subpaths.length > 0) {
        const next = cloneDeep(doc);
        const layer = next.layers.find((l) => l.id === next.activeLayerId) ?? next.layers[0];
        const isStroke = built.kind === 'stroke';
        const createStrokeObj = (spList, objName) => {
          const pathObj = createCompoundPathObject(
            spList,
            next.activeArtboardId,
            next.activeLayerId,
            objName,
            isStroke
              ? {
                  closed: false,
                  fillType: 'none',
                  strokeColor: built.strokeColor,
                  strokeWidth: built.strokeWidth,
                }
              : {
                  closed: true,
                  fillType: 'solid',
                  fillColor: built.fillColor,
                  strokeColor: '#E2E8F0',
                  strokeWidth: 0,
                }
          );
          if (isStroke && pathObj.stroke) {
            pathObj.stroke.lineCap = 'round';
            pathObj.stroke.lineJoin = 'round';
          }
          next.objects[pathObj.id] = pathObj;
          if (layer) layer.objectIds.push(pathObj.id);
          return pathObj;
        };

        const createdIds = [];
        if (isLiveSymmetryDrawingActive(next)) {
          const primaryObj = createStrokeObj(built.subpaths, built.label);
          createdIds.push(primaryObj.id);
          attachLiveSymmetryPair(next, primaryObj.id);
        } else {
          const activeArt = next.artboards.find((a) => a.id === next.activeArtboardId) ?? next.artboards[0];
          const cx = activeArt ? activeArt.x + activeArt.width / 2 : 0;
          const cy = activeArt ? activeArt.y + activeArt.height / 2 : 0;
          const subpathVariants = [built.subpaths];
          if (doc.symmetryMode === 'horizontal' || doc.symmetryMode === 'quad') {
            subpathVariants.push(mirrorBrushSubpaths(built.subpaths, cx, cy, true, false));
          }
          if (doc.symmetryMode === 'vertical' || doc.symmetryMode === 'quad') {
            subpathVariants.push(mirrorBrushSubpaths(built.subpaths, cx, cy, false, true));
          }
          if (doc.symmetryMode === 'quad') {
            subpathVariants.push(mirrorBrushSubpaths(built.subpaths, cx, cy, true, true));
          }
          subpathVariants.forEach((spList, idx) => {
            const pObj = createStrokeObj(spList, idx === 0 ? built.label : `${built.label} Simétrico ${idx}`);
            createdIds.push(pObj.id);
          });
        }
        callbacks.onCommitDoc(next, built.label);
        callbacks.onSelectIds(createdIds);
      }
    } else if (finishedDrag.kind === 'dragGuide') {
      const next = cloneDeep(doc);
      if (finishedDrag.guideId) {
        const g = next.guides.find((item) => item.id === finishedDrag.guideId);
        if (g) g.position = Math.round(finishedDrag.pos);
      } else {
        next.guides.push({ id: createId('guide'), orientation: finishedDrag.orientation, position: Math.round(finishedDrag.pos) });
      }
      callbacks.onCommitDoc(next, 'Adicionar/mover guia');
    } else if (finishedDrag.kind === 'lightCreate') {
      const defaultRadius = state.lightToolConfig?.radius || 360;
      const finalLight = cloneDeep(finishedDrag.lightObj);
      if (!finishedDrag.moved) {
        const ox = finishedDrag.startWorld.x;
        const oy = finishedDrag.startWorld.y;
        finalLight.light.radius = defaultRadius;
        finalLight.transform.x = ox - defaultRadius;
        finalLight.transform.y = oy - defaultRadius;
        finalLight.transform.width = defaultRadius * 2;
        finalLight.transform.height = defaultRadius * 2;
      }
      const next = cloneDeep(doc);
      next.objects[finalLight.id] = finalLight;
      next.activeArtboardId = finishedDrag.artboardId;
      const layer = next.layers.find((l) => l.id === finishedDrag.layerId) || next.layers[0];
      if (layer) layer.objectIds.push(finalLight.id);
      callbacks.onCommitDoc(next, 'Adicionar luz 2D');
      callbacks.onSelectIds([finalLight.id]);
    } else if (finishedDrag.kind === 'lightOrigin') {
      if (liveTransforms.size > 0 && finishedDrag.moved) {
        const next = commitLiveToDoc(doc);
        callbacks.onCommitDoc(next, 'Mover origem da luz');
      } else {
        liveTransforms.clear();
      }
    } else if (finishedDrag.kind === 'lightRadius') {
      if (liveObjects.size > 0) {
        const next = commitLiveToDoc(doc);
        callbacks.onCommitDoc(next, 'Ajustar raio da luz');
      }
    } else if (finishedDrag.kind === 'lightDirection') {
      if (liveObjects.size > 0) {
        const next = commitLiveToDoc(doc);
        callbacks.onCommitDoc(next, 'Ajustar direção do holofote');
      }
    } else if (finishedDrag.kind === 'lightCone') {
      if (liveObjects.size > 0) {
        const next = commitLiveToDoc(doc);
        callbacks.onCommitDoc(next, 'Ajustar abertura do cone');
      }
    } else if (finishedDrag.kind === 'glassHeat') {
      if (liveObjects.size > 0) {
        const touchedList = Array.from(finishedDrag.touchedIds || []);
        const isCool = state.glassHeatConfig?.mode === 'cool';
        const next = commitLiveToDoc(doc);
        callbacks.onCommitDoc(next, isCool ? 'Resfriar vidro' : 'Aquecer vidro');
        if (touchedList.length > 0) {
          callbacks.onSelectIds?.(touchedList);
        }
      } else {
        liveObjects.clear();
      }
    } else if (finishedDrag.kind === 'waterDropHandle') {
      if (liveObjects.size > 0) {
        const labelMap = {
          height: 'Water Drop: Ajustar altura',
          width: 'Water Drop: Ajustar largura',
          curvature: 'Water Drop: Ajustar curvatura',
          specular: 'Water Drop: Posicionar reflexo',
          light: 'Water Drop: Direção da luz',
          shadow: 'Water Drop: Expansão da sombra',
        };
        const next = commitLiveToDoc(doc);
        callbacks.onCommitDoc(next, labelMap[finishedDrag.handleId] || 'Water Drop: Ajustar alça');
      } else {
        liveObjects.clear();
      }
    }

    if (wasDeferredLightDrag) {
      applyDeferredLightingEffect();
    } else {
      scheduleLightingRefresh();
    }
    renderSnapGuides();
    renderPreviewAndOverlays();
  };

  const handlePointerCancel = (e) => {
    activePointers.delete(e.pointerId);
    if (activePointers.size < 2) pinchStart = null;
    if (activePointers.size === 0) {
      ignoreSinglePointerUntilZero = false;
      if (pinchUsedInSequence) {
        pinchCooldownUntil = performance.now() + 260;
        pinchUsedInSequence = false;
      }
    }
    releasePointer(e);

    if (rafId !== null) {
      window.cancelAnimationFrame(rafId);
      rafId = null;
    }
    cancelProceduralRefinement();
    cancelLiveSelectionOverridesRaf();
    cancelLgLightRefresh();
    pendingMoveEvent = null;

    const cancelled = drag;
    drag = { kind: 'none' };
    if (activeInteractionTag) {
      callbacks.onInteractionEnd?.(activeInteractionTag);
      activeInteractionTag = null;
    }
    snapGuides = [];
    snapIndicators = [];
    lastMagneticSnap = null;
    lastBoxSnap = null;
    snappedVertexId = null;
    endpointDragPreview = null;
    cornerDragInfo = null;
    penDraggingHandle = false;
    penRepositionLast = false;
    penSegmentDragActive = false;
    pendingPenTouch = null;
    restorePenGestureSnapshot();

    if (cancelled.kind === 'knifeFree' || cancelled.kind === 'knifeStraight') {
      knifeActiveStroke = [];
      updateKnifePreview();
    } else if (cancelled.kind === 'eyedropperPoint' || cancelled.kind === 'eyedropperArea') {
      eyedropperCursor = null;
      loupeOverlay.hide();
    } else if (cancelled.baseDoc) {
      restoreDomFromBaseDoc(cancelled.baseDoc);
    }
    renderSnapGuides();
    renderPreviewAndOverlays();
  };

  const handleWindowBlur = () => {
    activePointers.clear();
    pinchStart = null;
    ignoreSinglePointerUntilZero = false;
    pinchUsedInSequence = false;
    penDraggingHandle = false;
    penRepositionLast = false;
    penSegmentDragActive = false;
    pendingPenTouch = null;
    restorePenGestureSnapshot();
    if (rafId !== null) {
      window.cancelAnimationFrame(rafId);
      rafId = null;
    }
    pendingMoveEvent = null;
    if (drag.kind === 'eyedropperPoint' || drag.kind === 'eyedropperArea') {
      eyedropperCursor = null;
      loupeOverlay.hide();
    } else if (drag.baseDoc) {
      restoreDomFromBaseDoc(drag.baseDoc);
    }
    drag = { kind: 'none' };
    if (activeInteractionTag) {
      callbacks.onInteractionEnd?.(activeInteractionTag);
      activeInteractionTag = null;
    }
    renderPreviewAndOverlays();
  };

  window.addEventListener('pointermove', handlePointerMove);
  window.addEventListener('pointerup', handlePointerUp);
  window.addEventListener('pointercancel', handlePointerCancel);
  window.addEventListener('blur', handleWindowBlur);

  const flushWheelFrame = () => {
    wheelRafId = null;
    if (pendingWheelZoomPt && Math.abs(pendingWheelZoomFactor - 1) > 1e-6) {
      const factor = pendingWheelZoomFactor;
      const screenPt = pendingWheelZoomPt;
      pendingWheelZoomFactor = 1;
      pendingWheelZoomPt = null;
      const nextVp = computeZoomAroundPoint({ zoom: state.zoom, pan: state.pan }, state.zoom * factor, screenPt);
      if (callbacks.onViewportChange) {
        callbacks.onViewportChange(nextVp, false);
      } else {
        callbacks.onPanChange(nextVp.pan);
        callbacks.onZoomChange(nextVp.zoom);
      }
      return;
    }
    if (pendingWheelPanDx !== 0 || pendingWheelPanDy !== 0) {
      const dx = pendingWheelPanDx;
      const dy = pendingWheelPanDy;
      pendingWheelPanDx = 0;
      pendingWheelPanDy = 0;
      const nextPan = { x: state.pan.x - dx, y: state.pan.y - dy };
      if (callbacks.onViewportChange) {
        callbacks.onViewportChange({ zoom: state.zoom, pan: nextPan }, false);
      } else {
        callbacks.onPanChange(nextPan);
      }
    }
  };

  root.addEventListener('wheel', (e) => {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      wheelZoomUntil = performance.now() + 200;
      pendingPenTouch = null;
      callbacks.onInteractionPulse?.('zoom');
      pendingWheelZoomFactor *= e.deltaY < 0 ? 1.12 : 1 / 1.12;
      pendingWheelZoomPt = clientToSvgScreen(e.clientX, e.clientY);
    } else {
      callbacks.onInteractionPulse?.('pan');
      pendingWheelPanDx += e.deltaX;
      pendingWheelPanDy += e.deltaY;
    }
    if (wheelRafId === null) {
      wheelRafId = window.requestAnimationFrame(flushWheelFrame);
    }
  }, { passive: false });

  const handleKeyDown = (e) => {
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target?.tagName)) return;
    if (e.code === 'Space') {
      spacePressed = true;
      updateSvgCursor();
    }
    if (e.key === 'Tab' && isPenToolActive() && resolvePenConfig(state.doc, state.activeTool).adaptToCurves && penAnchors.length > 0) {
      e.preventDefault();
      penFlipArc = !penFlipArc;
      renderPreviewAndOverlays();
      return;
    }
    if (e.key === 'Enter' && isPenToolActive() && penAnchors.length >= 2) {
      finalizePenPath(false);
    }
    if ((e.key === 'Backspace' || e.key === 'Delete') && isPenToolActive() && penAnchors.length > 0) {
      e.preventDefault();
      undoLastPenPoint();
    }
    if (e.key === 'Escape' && isPenToolActive() && penAnchors.length > 0) {
      cancelPenPath();
    }
    if (e.key === 'Escape' && (drag.kind === 'moveArtboard' || drag.kind === 'resizeArtboard' || drag.kind === 'drawArtboard')) {
      e.preventDefault();
      if (drag.origObjTransforms && drag.baseDoc) {
        drag.origObjTransforms.forEach((origTr, id) => {
          liveTransforms.set(id, { ...origTr });
          applyLiveNodeTransform(id, drag.baseDoc);
        });
      }
      liveTransforms.clear();
      liveArtboards = null;
      snapGuides = [];
      snapIndicators = [];
      drag = { kind: 'none' };
      renderArtboards();
      renderSnapGuides();
      renderSelectionOverlay();
      renderPreviewAndOverlays();
      return;
    }
    if (state.activeTool === 'eyedropper' && state.doc) {
      if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
        e.preventDefault();
        const step = (e.shiftKey ? 0.25 : 1) / Math.max(0.1, state.zoom);
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
        const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
        const activeArt = state.doc.artboards.find((a) => a.id === state.doc.activeArtboardId) || state.doc.artboards[0];
        const basePt = eyedropperCursor?.worldPt || (activeArt
          ? { x: activeArt.x + activeArt.width / 2, y: activeArt.y + activeArt.height / 2 }
          : { x: 200, y: 200 });
        const nextWorld = { x: basePt.x + dx, y: basePt.y + dy };
        const { clientX, clientY } = worldToClient(nextWorld);
        updateEyedropperLoupe(clientX, clientY, nextWorld, true, e.altKey, false);
      } else if (e.key === 'Enter' && eyedropperCursor) {
        e.preventDefault();
        const sample = sampleEyedropperAt(eyedropperCursor.clientX, eyedropperCursor.clientY, eyedropperCursor.worldPt, e.altKey);
        if (sample) callbacks.onEyedropperSample?.(sample, true);
      } else if (e.key === 'Escape') {
        drag = { kind: 'none' };
        eyedropperCursor = null;
        loupeOverlay.hide();
        renderPreviewAndOverlays();
      } else if (e.key === 'Alt' && eyedropperCursor) {
        updateEyedropperLoupe(eyedropperCursor.clientX, eyedropperCursor.clientY, eyedropperCursor.worldPt, true, true, eyedropperCursor.isTouch);
      }
    }
  };

  const handleKeyUp = (e) => {
    if (e.code === 'Space') {
      spacePressed = false;
      updateSvgCursor();
    }
    if (e.key === 'Alt' && state.activeTool === 'eyedropper' && eyedropperCursor) {
      updateEyedropperLoupe(eyedropperCursor.clientX, eyedropperCursor.clientY, eyedropperCursor.worldPt, true, false, eyedropperCursor.isTouch);
    }
  };

  window.addEventListener('keydown', handleKeyDown);
  window.addEventListener('keyup', handleKeyUp);

  const EYEDROPPER_CURSOR_URI = `url("data:image/svg+xml,${encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><g fill="none" stroke-linecap="round"><circle cx="12" cy="12" r="4.5" stroke="#000" stroke-width="2.2"/><circle cx="12" cy="12" r="4.5" stroke="#FFF" stroke-width="1.2"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4" stroke="#000" stroke-width="2.4"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4" stroke="#FFF" stroke-width="1.2"/></g></svg>'
  )}") 12 12, crosshair`;

  function updateSvgCursor() {
    root.setAttribute('data-tool', state.activeTool || 'select');
    const isPassThrough = spacePressed || PASSTHROUGH_TOOLS.has(state.activeTool);
    layersG.style.pointerEvents = isPassThrough ? 'none' : '';
    guidesG.style.pointerEvents = spacePressed || (state.activeTool !== 'select' && state.activeTool !== 'direct') ? 'none' : 'auto';

    svg.style.cursor = spacePressed || state.activeTool === 'hand'
      ? 'grab'
      : state.activeTool === 'zoom'
      ? state.zoomMode === 'out'
        ? 'zoom-out'
        : 'zoom-in'
      : state.activeTool === 'eyedropper'
      ? EYEDROPPER_CURSOR_URI
      : state.activeTool === 'select' || state.activeTool === 'pathfinder' || state.activeTool === 'waterDrop'
      ? 'default'
      : 'crosshair';
  }

  function renderRulers() {
    const rs = getRulerSize();
    const rulerKey = rs
      ? `${rs}|${Math.round(state.zoom * 1000)}|${Math.round(state.pan.x * 2)}|${Math.round(state.pan.y * 2)}`
      : '0';
    if (lastRulerKey === rulerKey) return;
    lastRulerKey = rulerKey;

    if (!rs) {
      rulerH.style.display = 'none';
      rulerV.style.display = 'none';
      rulerCorner.style.display = 'none';
      syncLayerBoxGeometry('0px', '0px', '100%', '100%');
      return;
    }
    rulerH.style.display = 'block';
    rulerV.style.display = 'block';
    rulerCorner.style.display = 'flex';
    rulerH.style.left = `${rs}px`;
    rulerH.style.height = `${rs}px`;
    rulerV.style.top = `${rs}px`;
    rulerV.style.width = `${rs}px`;
    rulerCorner.style.width = `${rs}px`;
    rulerCorner.style.height = `${rs}px`;
    syncLayerBoxGeometry(`${rs}px`, `${rs}px`, `calc(100% - ${rs}px)`, `calc(100% - ${rs}px)`);

    const zoom = Math.max(0.01, state.zoom);
    const vp = getViewportSize();
    const maxScreenX = Math.max(200, vp.width + 60);
    const maxScreenY = Math.max(200, vp.height + 60);
    const step = zoom < 0.2 ? 400 : zoom < 0.35 ? 200 : zoom < 0.8 ? 100 : zoom < 3 ? 50 : zoom < 8 ? 20 : 10;

    const minWorldX = Math.floor(((-40 - state.pan.x) / zoom) / step) * step;
    const maxWorldX = Math.ceil(((maxScreenX - state.pan.x) / zoom) / step) * step;
    const stepX = (maxWorldX - minWorldX) / step > 100 ? step * Math.ceil(((maxWorldX - minWorldX) / step) / 100) : step;
    const fragH = document.createDocumentFragment();
    for (let x = minWorldX; x <= maxWorldX; x += stepX) {
      const sx = x * zoom + state.pan.x;
      if (sx < -40 || sx > maxScreenX) continue;
      fragH.appendChild(el('div', {
        style: { position: 'absolute', bottom: '0', left: `${sx}px`, borderLeft: '1px solid var(--ruler-tick)', height: '7px' },
      }, el('span', { className: 'font-mono-num', style: { fontSize: '9px', paddingLeft: '3px', position: 'relative', top: '-11px', opacity: '0.75' } }, x)));
    }
    rulerH.replaceChildren(fragH);

    const minWorldY = Math.floor(((-40 - state.pan.y) / zoom) / step) * step;
    const maxWorldY = Math.ceil(((maxScreenY - state.pan.y) / zoom) / step) * step;
    const stepY = (maxWorldY - minWorldY) / step > 100 ? step * Math.ceil(((maxWorldY - minWorldY) / step) / 100) : step;
    const fragV = document.createDocumentFragment();
    for (let y = minWorldY; y <= maxWorldY; y += stepY) {
      const sy = y * zoom + state.pan.y;
      if (sy < -40 || sy > maxScreenY) continue;
      fragV.appendChild(el('div', {
        style: { position: 'absolute', right: '0', top: `${sy}px`, borderTop: '1px solid var(--ruler-tick)', width: '7px' },
      }, el('span', { className: 'font-mono-num', style: { fontSize: '9px', display: 'inline-block', transform: 'rotate(-90deg)', transformOrigin: 'left top', marginLeft: '2px', marginTop: '18px', opacity: '0.75' } }, y)));
    }
    rulerV.replaceChildren(fragV);
  }

  function renderFloatingBanners() {
    floatingArea.innerHTML = '';
    const rs = getRulerSize();
    if (isPenToolActive() && penAnchors.length >= 1) {
      const pCfg = resolvePenConfig(state.doc, state.activeTool);
      floatingArea.appendChild(
        el('div', { className: 'floating-pill', style: { top: `${rs + 12}px`, left: '50%', transform: 'translateX(-50%)', fontSize: '12px' } }, [
          el('span', { style: { color: 'var(--text-secondary)' } }, `${penAnchors.length} ${penAnchors.length === 1 ? 'ponto' : 'pontos'}`),
          penAnchors.length >= 2
            ? el('button', { className: 'studio-btn primary', style: { padding: '4px 10px' }, onClick: () => finalizePenPath(false) }, pCfg.effectiveOutlineOnly ? 'Finalizar Contorno' : 'Finalizar Aberto')
            : null,
          penAnchors.length >= 3 && pCfg.effectiveDrawMode !== 'singleSegment'
            ? el('button', { className: 'studio-btn outline', style: { padding: '4px 10px' }, onClick: () => finalizePenPath(true) }, pCfg.effectiveOutlineOnly ? 'Fechar Contorno' : 'Fechar')
            : null,
          el('button', { className: 'studio-btn', style: { padding: '4px 8px' }, onClick: () => undoLastPenPoint() }, 'Desfazer Pt'),
        ])
      );
    }
    const iso = getActiveIsolatedItem();
    if (iso) {
      let isoLabel = null;
      if (iso.kind === 'layer') {
        const l = state.doc.layers.find((item) => item.id === iso.id);
        if (l) isoLabel = `Camada isolada: ${l.name}`;
      } else {
        const o = state.doc.objects[iso.id];
        if (o) isoLabel = `${o.kind === 'group' ? 'Grupo isolado' : 'Objeto isolado'}: ${o.name}`;
      }
      if (isoLabel) {
        floatingArea.appendChild(
          el('div', { className: 'floating-pill', style: { top: `${rs + 12}px`, left: `${rs + 16}px`, borderColor: 'var(--accent-primary)', fontSize: '12px' } }, [
            el('span', { style: { fontWeight: '600' } }, isoLabel),
            el('button', { className: 'studio-btn', style: { padding: '3px 8px', color: 'var(--accent-bright)' }, onClick: () => callbacks.onEnterGroup(null) }, 'Sair do isolamento'),
          ])
        );
      }
    }
  }

  function renderArtboards() {
    artboardsG.innerHTML = '';
    const doc = state.doc;
    const zoom = state.zoom;
    const artList = liveArtboards || doc.artboards;
    const isArtTool = state.activeTool === 'artboard';

    artList.forEach((art, idx) => {
      const isActive = art.id === doc.activeArtboardId;
      const idxText = String(idx + 1).padStart(2, '0');
      const labelText = isArtTool
        ? `${idxText}  ${art.name} · ${Math.round(art.width)}×${Math.round(art.height)}`
        : `${art.name} · ${Math.round(art.width)}×${Math.round(art.height)}`;

      const labelGroup = svgEl('g', {
        style: {
          cursor: isArtTool ? 'move' : state.activeTool === 'select' ? 'pointer' : 'inherit',
          pointerEvents: isArtTool || state.activeTool === 'select' ? 'auto' : 'none',
        },
      });

      const fs = (isArtTool ? 11.5 : 12) / zoom;
      const padX = 7 / zoom;
      const pillH = 20 / zoom;
      const pillY = art.y - (isArtTool ? 27 : 22) / zoom;
      const estW = Math.max(60 / zoom, labelText.length * (fs * 0.62) + padX * 2);

      if (isArtTool) {
        labelGroup.appendChild(svgEl('rect', {
          x: art.x,
          y: pillY,
          width: estW,
          height: pillH,
          rx: 5 / zoom,
          fill: isActive ? '#7C3AED' : 'rgba(24, 27, 36, 0.9)',
          stroke: isActive ? '#C4B5FD' : 'rgba(148, 163, 184, 0.3)',
          'stroke-width': 1 / zoom,
        }));
      }

      const label = svgEl('text', {
        x: isArtTool ? art.x + padX : art.x,
        y: isArtTool ? pillY + pillH * 0.68 : art.y - 10 / zoom,
        'font-size': fs,
        'font-weight': isActive ? 700 : 500,
        'font-family': 'var(--font-ui, sans-serif)',
        fill: isArtTool ? (isActive ? '#FFFFFF' : '#CBD5E1') : (isActive ? '#A78BFA' : '#70778A'),
      }, labelText);
      labelGroup.appendChild(label);

      labelGroup.addEventListener('pointerdown', (e) => {
        if (spacePressed || (!isArtTool && state.activeTool !== 'select')) return;
        e.stopPropagation();
        capturePointer(e);
        if (art.id !== doc.activeArtboardId) callbacks.onSelectArtboard?.(art.id);
        if (isArtTool) {
          const origObjTransforms = new Map();
          const moveObjects = state.artboardConfig?.moveObjectsWithArtboard !== false;
          if (moveObjects) {
            Object.values(doc.objects || {}).forEach((o) => {
              if (o && o.artboardId === art.id && o.transform) {
                origObjTransforms.set(o.id, { ...o.transform });
              }
            });
          }
          drag = {
            kind: 'moveArtboard',
            baseDoc: doc,
            artId: art.id,
            startWorld: clientToWorld(e.clientX, e.clientY),
            origArt: { ...art },
            currentRect: { x: art.x, y: art.y, width: art.width, height: art.height },
            moveObjects,
            altDuplicate: Boolean(e.altKey),
            origObjTransforms,
          };
        }
      });

      labelGroup.addEventListener('dblclick', (e) => {
        if (!isArtTool && state.activeTool !== 'select') return;
        e.stopPropagation();
        if (art.id !== doc.activeArtboardId) callbacks.onSelectArtboard?.(art.id);
        callbacks.onRenameArtboard?.(art.id);
      });

      const rect = svgEl('rect', {
        x: art.x,
        y: art.y,
        width: art.width,
        height: art.height,
        fill: art.background,
        stroke: isActive ? '#8B5CF6' : (isArtTool ? '#5B6275' : '#3B3F4D'),
        'stroke-width': (isActive ? 2 : isArtTool ? 1.5 : 1) / zoom,
        'stroke-dasharray': isArtTool && !isActive ? `${5 / zoom} ${4 / zoom}` : undefined,
      });
      artboardsG.append(labelGroup, rect);
    });
  }

  function collectGroupDescendantRefs(groupObj, doc) {
    if (!groupObj || groupObj.kind !== 'group' || !Array.isArray(groupObj.childIds)) return null;
    const refs = [];
    const seen = new Set();
    const stack = [...groupObj.childIds];
    while (stack.length > 0) {
      const cid = stack.pop();
      if (!cid || seen.has(cid)) continue;
      seen.add(cid);
      const c = doc.objects[cid];
      refs.push(c || null);
      if (c?.kind === 'group' && Array.isArray(c.childIds)) {
        for (let i = 0; i < c.childIds.length; i++) stack.push(c.childIds[i]);
      }
    }
    return refs;
  }

  function computeObjectSignature(obj, doc, lowComplexity, dimmed, descendantRefs = null) {
    const base = [
      obj,
      lowComplexity ? 1 : 0,
      dimmed ? 1 : 0,
      doc.variables,
      obj.kind === 'symbolInstance' ? doc.symbols?.[obj.symbolId] : null,
      descendantRefs || (obj.kind === 'group' ? obj.childIds.map((cid) => doc.objects[cid]) : null),
      obj.kind === 'text' && obj.text?.textPathId ? doc.objects[obj.text.textPathId] : null,
      obj.kind === 'dimension' ? resolveDimensionGeometry(doc, obj)?.formattedText + ':' + JSON.stringify(resolveDimensionGeometry(doc, obj)?.bbox || null) : null,
    ];
    return JSON.stringify(base);
  }

  function processProceduralStep(expectedGen) {
    proceduralRafId = null;
    if (expectedGen !== proceduralGen || !proceduralQueueDoc || proceduralQueueDoc !== state.doc) return;
    if (drag.kind !== 'none') return;

    const frameStart = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const nowMs = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
    const doc = proceduralQueueDoc;

    if (proceduralNeedsLighting) {
      proceduralNeedsLighting = false;
      renderArtboardLightingNow({
        skipLgOverlayRefresh: true,
        skipOverlayIds: proceduralSkipOverlayIds,
      });
      if (proceduralLgQueue.length > 0 && nowMs() - frameStart >= 6) {
        proceduralRafId = window.requestAnimationFrame(() => processProceduralStep(expectedGen));
        return;
      }
    }

    const lightingMetaMap = proceduralLgQueue.length > 0 ? getLightingDomMetaMap(lightingG) : null;
    const artboardsList = liveArtboards || doc.artboards || [];
    const lightsSigByArt = new Map();
    if (proceduralLgQueue.length > 0) {
      artboardsList.forEach((art) => {
        const artLights = getVisibleLightsForArtboard(doc, art);
        lightsSigByArt.set(
          art.id,
          artLights
            .map((l) => `${l.id}@${l.transform?.x ?? 0},${l.transform?.y ?? 0},${l.transform?.width ?? 0},${l.transform?.height ?? 0},${l.transform?.rotation ?? 0}:${JSON.stringify(l.light || null)}`)
            .join('|')
        );
      });
    }

    let processedCount = 0;
    while (proceduralLgQueue.length > 0) {
      const task = proceduralLgQueue.shift();
      if (!task) continue;
      const entry = renderedNodes.get(task.oid);
      if (!entry?.node?.parentNode) continue;

      const obj = task.obj;
      const lgStageCtx = buildLightingStageContextForObj(obj, doc, lightingMetaMap);
      const lgLightSig = (
        obj.artboardId
          ? (lightsSigByArt.get(obj.artboardId) || '')
          : artboardsList.map((a) => lightsSigByArt.get(a.id) || '').join('||')
      ) + `|gz:${lgStageCtx.glassZ}|amb:${lgStageCtx.lightingStages.map((s) => `${s.ambientMaskId}:${s.ambientOpacity}`).join(',')}`;

      const sig = computeObjectSignature(obj, doc, false, task.objDimmed, task.childRefs);
      const sigWithLg = `${sig}|lg:${task.artboardsSig}|lt:${lgLightSig}|${task.relevantPriors.map((e) => `${e.nodeId}:${e.layerOpacity}:${e.layerBlendMode}:${e.sigHash}`).join(',')}`;

      const cached = objectCache.get(task.cacheKey);
      if (cached && !cached.lowComplexity && cached.sig === sigWithLg) {
        if (cached.node !== entry.node) {
          entry.node.parentNode.replaceChild(cached.node, entry.node);
          renderedNodes.set(task.oid, { ...entry, node: cached.node });
        }
        continue;
      }

      const lgBackdrop = {
        artboards: artboardsList,
        priorEntries: task.relevantPriors.map((e) => ({
          nodeId: e.nodeId,
          flatNodeId: e.flatNodeId,
          layerOpacity: e.layerOpacity,
          layerBlendMode: e.layerBlendMode,
        })),
        lightingStages: lgStageCtx.lightingStages,
        glassZ: lgStageCtx.glassZ,
        rootOffsetX: 0,
        rootOffsetY: 0,
        canvasBgColor: '#0C0E14',
      };

      const fullNode = buildSvgObjectNode(
        obj,
        doc,
        { onPointerDown: onObjectPointerDown, onDoubleClick: onObjectDoubleClick },
        {
          lowComplexity: false,
          dimmed: task.objDimmed,
          sceneNodeId: task.sceneNodeId,
          lgBackdrop,
          lgRenderMode: 'svg',
        }
      );
      if (fullNode) {
        entry.node.parentNode.replaceChild(fullNode, entry.node);
        objectCache.set(task.cacheKey, {
          sig: sigWithLg,
          node: fullNode,
          objRef: obj,
          lowComplexity: false,
          dimmed: task.objDimmed,
          varsRef: task.varsRef,
          symRef: task.symRef,
          textPathRef: task.textPathRef,
          childRefs: task.childRefs,
          usesLg: true,
          lgArtSig: task.artboardsSig,
          lgLightSig,
          lgPriorSnapshot: task.relevantPriors,
        });
        const updateRenderedEntry = (el) => {
          if (!el || el.hasAttribute?.('data-mask-for')) return;
          const eid = el.getAttribute?.('data-obj-id');
          if (!eid) return;
          const eo = doc.objects?.[eid];
          const opAttr = el.getAttribute('opacity');
          const isDim = opAttr !== null && Number(opAttr) <= 0.17 && (eo?.opacity ?? 1) > 0.2;
          renderedNodes.set(eid, { node: el, parentId: eo?.parentId ?? null, dimmed: isDim });
        };
        updateRenderedEntry(fullNode);
        if (obj.kind === 'group') {
          fullNode.querySelectorAll('[data-obj-id]').forEach(updateRenderedEntry);
        }
      }

      processedCount++;
      if (proceduralLgQueue.length > 0 && processedCount >= 1 && nowMs() - frameStart >= 6) {
        proceduralRafId = window.requestAnimationFrame(() => processProceduralStep(expectedGen));
        return;
      }
    }

    proceduralQueueDoc = null;
    proceduralSkipOverlayIds = null;
  }

  function scheduleProceduralRefinement() {
    if (!proceduralNeedsLighting && proceduralLgQueue.length === 0) return;
    if (proceduralRafId !== null) return;
    const gen = proceduralGen;
    proceduralRafId = window.requestAnimationFrame(() => processProceduralStep(gen));
  }

  function renderLivePaintGroups(doc) {
    livePaintG.innerHTML = '';
    const groups = doc?.livePaintGroups ? Object.values(doc.livePaintGroups) : [];
    if (groups.length === 0) return;
    groups.forEach((lp) => {
      (lp?.cells || []).forEach((cell) => {
        if (!cell?.d || !cell?.fill || cell.fill.type === 'none') return;
        livePaintG.appendChild(svgEl('path', {
          d: cell.d,
          fill: cell.fill.color || '#38BDF8',
          'fill-opacity': cell.fill.opacity ?? 1,
          'fill-rule': 'evenodd',
          stroke: 'none',
        }));
      });
    });
  }

  function renderLayersSelective(lowComplexity = false) {
    cancelProceduralRefinement();
    const doc = state.activeTool === 'objectCutter' ? buildLiveDocProxy(state.doc) : state.doc;
    renderLivePaintGroups(doc);
    const seenIds = new Set();
    const layersFrag = document.createDocumentFragment();

    const layerMap = getLayerMap(doc);
    const iso = getActiveIsolatedItem();
    let isoLayerSet = null;
    let isoObjSet = null;
    if (iso) {
      if (iso.kind === 'layer') {
        isoLayerSet = new Set(getLayerDescendantIds(doc, iso.id, true));
      } else if (iso.kind === 'group' || iso.kind === 'object') {
        isoObjSet = new Set([iso.id]);
        if (doc.objects[iso.id]?.kind === 'group') {
          const walk = (gid) => {
            const g = doc.objects[gid];
            if (!g) return;
            isoObjSet.add(gid);
            (g.childIds || []).forEach((cid) => {
              isoObjSet.add(cid);
              if (doc.objects[cid]?.kind === 'group') walk(cid);
            });
          };
          walk(iso.id);
        }
      }
    }

    const artboardsList = liveArtboards || doc.artboards || [];
    const artboardsSig = JSON.stringify(artboardsList.map((a) => [a.id, a.x, a.y, a.width, a.height, a.background]));
    let hasVisibleGlassDoc = false;
    let hasVisibleLightsDoc = false;
    const allObjs = doc.objects || {};
    for (const k in allObjs) {
      const o = allObjs[k];
      if (!o || !o.visible) continue;
      if (!hasVisibleGlassDoc && hasActiveLiquidGlass(o)) hasVisibleGlassDoc = true;
      if (!hasVisibleLightsDoc && o.kind === 'light') hasVisibleLightsDoc = true;
      if (hasVisibleGlassDoc && hasVisibleLightsDoc) break;
    }

    const useGpuLg = lgRendererManager.isGpuOrCanvasActive();
    const lgRenderMode = useGpuLg ? 'gpu' : 'svg';
    const focusArtId =
      useGpuLg && artboardsList.length > 1 && doc.activeArtboardId && artboardsList.some((a) => a && a.id === doc.activeArtboardId)
        ? doc.activeArtboardId
        : null;
    const useProceduralPipeline = hasVisibleGlassDoc && !lowComplexity && !useGpuLg;
    const proceduralTasks = [];
    const selectedIdSet = useProceduralPipeline ? new Set(state.selectedIds || []) : null;

    if (hasVisibleGlassDoc && hasVisibleLightsDoc && !useProceduralPipeline) {
      renderArtboardLightingNow({ skipLgOverlayRefresh: useGpuLg });
    }
    const lightingMetaMap = hasVisibleGlassDoc && !useGpuLg ? getLightingDomMetaMap(lightingG) : null;
    const lightsSigByArt = new Map();
    if (hasVisibleGlassDoc && hasVisibleLightsDoc) {
      artboardsList.forEach((art) => {
        const artLights = getVisibleLightsForArtboard(doc, art);
        lightsSigByArt.set(
          art.id,
          artLights
            .map((l) => `${l.id}@${l.transform?.x ?? 0},${l.transform?.y ?? 0},${l.transform?.width ?? 0},${l.transform?.height ?? 0},${l.transform?.rotation ?? 0}:${JSON.stringify(l.light || null)}`)
            .join('|')
        );
      });
    }
    const priorRootEntries = [];

    const renderLayerRecursive = (layer, parentDimmed = false) => {
      if (!layer || !layer.visible) return null;
      const isLayerIsolated = isoLayerSet ? isoLayerSet.has(layer.id) : false;
      const layerDimmed = Boolean((isoLayerSet && !isLayerIsolated && !parentDimmed) || (layer.layerRole === 'template'));
      const layerOpacity = layer.opacity !== undefined ? layer.opacity : 1;
      const layerBlendMode = layer.blendMode && layer.blendMode !== 'normal' ? layer.blendMode : 'normal';
      const blendStyle = layer.blendMode && layer.blendMode !== 'normal' ? { mixBlendMode: layer.blendMode } : {};
      const lg = svgEl('g', {
        'data-layer-id': layer.id,
        opacity: layer.layerRole === 'template' ? Math.min(layerOpacity, 0.5) : layerOpacity,
        style: blendStyle,
      });

      (layer.objectIds || []).forEach((oid) => {
        const obj = doc.objects[oid];
        if (!obj || obj.parentId !== null || !obj.visible) return;
        const objDimmed = Boolean(
          (isoLayerSet && !isLayerIsolated) ||
          (isoObjSet && !isoObjSet.has(oid)) ||
          layer.layerRole === 'template'
        );
        const cacheKey = `${oid}:${objDimmed ? 1 : 0}`;
        seenIds.add(cacheKey);
        const cached = objectCache.get(cacheKey);
        const varsRef = doc.variables;
        const symRef = obj.kind === 'symbolInstance' ? doc.symbols?.[obj.symbolId] || null : null;
        const textPathRef = obj.kind === 'text' && obj.text?.textPathId ? doc.objects[obj.text.textPathId] || null : null;
        const childRefs = obj.kind === 'group' ? collectGroupDescendantRefs(obj, doc) : null;
        const sceneNodeId = obj.kind !== 'light' ? `sc_obj_${obj.id}` : null;
        const usesLg = hasLiquidGlassInSubtree(obj, doc);
        const usesWd = hasWaterDropInSubtree(obj, doc);
        const needsBackdrop = usesLg || usesWd;
        const relevantPriors = needsBackdrop
          ? priorRootEntries.filter((e) => !obj.artboardId || !e.artboardId || e.artboardId === obj.artboardId)
          : null;
        const lgStageCtx = needsBackdrop ? buildLightingStageContextForObj(obj, doc, lightingMetaMap) : null;
        const lgLightSig = needsBackdrop
          ? (
              obj.artboardId
                ? (lightsSigByArt.get(obj.artboardId) || '')
                : artboardsList.map((a) => lightsSigByArt.get(a.id) || '').join('||')
            ) + `|gz:${lgStageCtx.glassZ}|amb:${lgStageCtx.lightingStages.map((s) => `${s.ambientMaskId}:${s.ambientOpacity}`).join(',')}`
          : '';
        const objUsesGpuLg = Boolean(useGpuLg && (!focusArtId || !obj.artboardId || obj.artboardId === focusArtId));
        const objLgMode = usesLg ? (objUsesGpuLg ? 'gpu' : 'svg') : 'svg';
        const objLowComplexity = Boolean(lowComplexity || (usesLg && useGpuLg && !objUsesGpuLg));
        const lgPriorCheckOk = !needsBackdrop
          ? (!cached?.usesLg && !cached?.usesWd)
          : Boolean(
              Boolean(cached?.usesLg) === usesLg &&
              Boolean(cached?.usesWd) === usesWd &&
              cached.lgArtSig === artboardsSig &&
              cached.lgLightSig === lgLightSig &&
              cached.lgObjMode === objLgMode &&
              Array.isArray(cached.lgPriorSnapshot) &&
              cached.lgPriorSnapshot.length === relevantPriors.length &&
              cached.lgPriorSnapshot.every((snap, idx) => {
                const cur = relevantPriors[idx];
                return snap.objRef === cur.objRef &&
                  snap.layerOpacity === cur.layerOpacity &&
                  snap.layerBlendMode === cur.layerBlendMode &&
                  (
                    (!snap.childRefs && !cur.childRefs) ||
                    (snap.childRefs && cur.childRefs && snap.childRefs.length === cur.childRefs.length && snap.childRefs.every((c, j) => c === cur.childRefs[j]))
                  );
              })
            );

        const sameCoreRefs = Boolean(
          cached &&
          cached.objRef === obj &&
          cached.dimmed === objDimmed &&
          cached.varsRef === varsRef &&
          cached.symRef === symRef &&
          cached.textPathRef === textPathRef &&
          (
            (!cached.childRefs && !childRefs) ||
            (cached.childRefs && childRefs && cached.childRefs.length === childRefs.length && cached.childRefs.every((c, idx) => c === childRefs[idx]))
          )
        );

        const canFastHit = Boolean(
          sameCoreRefs &&
          obj.kind !== 'dimension' &&
          lgPriorCheckOk &&
          cached.lowComplexity === objLowComplexity
        );
        let node;
        if (canFastHit) {
          node = cached.node;
        } else {
          const lgBackdrop = (usesWd || (usesLg && !objUsesGpuLg))
            ? {
                artboards: artboardsList,
                priorEntries: relevantPriors.map((e) => ({
                  nodeId: e.nodeId,
                  flatNodeId: e.flatNodeId,
                  layerOpacity: e.layerOpacity,
                  layerBlendMode: e.layerBlendMode,
                })),
                lightingStages: lgStageCtx ? lgStageCtx.lightingStages : [],
                glassZ: lgStageCtx ? lgStageCtx.glassZ : Infinity,
                rootOffsetX: 0,
                rootOffsetY: 0,
                canvasBgColor: '#0C0E14',
              }
            : null;
          const sig = computeObjectSignature(obj, doc, objLowComplexity, objDimmed, childRefs);
          const sigWithLg = needsBackdrop
            ? `${sig}|lgr:${objLgMode}|wd:${usesWd ? 1 : 0}|lg:${artboardsSig}|lt:${lgLightSig}|${relevantPriors.map((e) => `${e.nodeId}:${e.layerOpacity}:${e.layerBlendMode}:${e.sigHash}`).join(',')}`
            : sig;

          if (cached && cached.sig === sigWithLg) {
            node = cached.node;
            cached.objRef = obj;
            cached.lowComplexity = objLowComplexity;
            cached.dimmed = objDimmed;
            cached.varsRef = varsRef;
            cached.symRef = symRef;
            cached.textPathRef = textPathRef;
            cached.childRefs = childRefs;
            cached.usesLg = usesLg;
            cached.usesWd = usesWd;
            cached.lgObjMode = objLgMode;
            cached.lgArtSig = artboardsSig;
            cached.lgLightSig = lgLightSig;
            cached.lgPriorSnapshot = relevantPriors;
          } else if (usesLg && useProceduralPipeline) {
            const isPlacementOnly = Boolean(
              cached &&
              !cached.lowComplexity &&
              cached.dimmed === objDimmed &&
              cached.varsRef === varsRef &&
              cached.symRef === symRef &&
              cached.textPathRef === textPathRef &&
              (
                (!cached.childRefs && !childRefs) ||
                (cached.childRefs && childRefs && cached.childRefs.length === childRefs.length && cached.childRefs.every((c, idx) => c === childRefs[idx]))
              ) &&
              cached.objRef &&
              cached.objRef !== obj &&
              cached.objRef.kind === obj.kind &&
              cached.objRef.parentId === obj.parentId &&
              cached.objRef.artboardId === obj.artboardId &&
              cached.objRef.visible === obj.visible &&
              cached.objRef.opacity === obj.opacity &&
              cached.objRef.blendMode === obj.blendMode &&
              cached.objRef.liquidGlass === obj.liquidGlass &&
              cached.objRef.waterDrop === obj.waterDrop &&
              cached.objRef.fill === obj.fill &&
              cached.objRef.stroke === obj.stroke &&
              cached.objRef.effects === obj.effects &&
              cached.objRef.shapeKind === obj.shapeKind &&
              cached.objRef.cornerRadius === obj.cornerRadius &&
              cached.objRef.pointsCount === obj.pointsCount &&
              cached.objRef.innerRadiusRatio === obj.innerRadiusRatio &&
              cached.objRef.anchors === obj.anchors &&
              cached.objRef.subpaths === obj.subpaths &&
              cached.objRef.fillRule === obj.fillRule &&
              cached.objRef.text === obj.text &&
              cached.objRef.childIds === obj.childIds &&
              (cached.objRef.transform?.width === obj.transform?.width) &&
              (cached.objRef.transform?.height === obj.transform?.height) &&
              (cached.objRef.transform?.scaleX === obj.transform?.scaleX) &&
              (cached.objRef.transform?.scaleY === obj.transform?.scaleY)
            );
            if (sameCoreRefs && !cached.lowComplexity) {
              // Object itself did not change (only backdrop/lighting changed): keep full-quality node on Frame 0 and refine procedurally
              node = cached.node;
            } else if (isPlacementOnly) {
              // Only placement/rotation changed: keep existing full-quality node & sync world backdrop on Frame 0 without proxy flash
              node = cached.node;
              const parentObj = obj.parentId ? doc.objects[obj.parentId] : null;
              node.setAttribute(
                'transform',
                computeObjectTransformString(obj, parentObj ? parentObj.transform.x : 0, parentObj ? parentObj.transform.y : 0)
              );
              node.querySelectorAll('[data-lg-world]').forEach((wNode) => {
                const targetId = wNode.getAttribute('data-lg-world');
                const targetObj = targetId ? doc.objects?.[targetId] : null;
                if (!targetObj) return;
                const invMat = invertAffineMatrix(computeCumulativeWorldMatrix(targetObj, doc, 0, 0));
                wNode.setAttribute('transform', formatSvgMatrix(invMat, 5));
              });
            } else {
              // Edited or newly created Liquid Glass object: show fast lightweight proxy immediately, refine full optics procedurally
              node = buildSvgObjectNode(
                obj,
                doc,
                { onPointerDown: onObjectPointerDown, onDoubleClick: onObjectDoubleClick },
                {
                  lowComplexity: true,
                  dimmed: objDimmed,
                  sceneNodeId,
                  lgBackdrop,
                  lgRenderMode,
                }
              );
              if (node) {
                objectCache.set(cacheKey, {
                  sig: `${sigWithLg}:fast`,
                  node,
                  objRef: obj,
                  lowComplexity: true,
                  dimmed: objDimmed,
                  varsRef,
                  symRef,
                  textPathRef,
                  childRefs,
                  usesLg,
                  usesWd,
                  lgArtSig: artboardsSig,
                  lgLightSig,
                  lgPriorSnapshot: relevantPriors,
                });
              }
            }
            proceduralTasks.push({
              cacheKey,
              oid,
              obj,
              doc,
              objDimmed,
              sceneNodeId,
              varsRef,
              symRef,
              textPathRef,
              childRefs,
              artboardsSig,
              relevantPriors,
              priority: selectedIdSet?.has(oid) ? 0 : 1,
            });
          } else {
            node = buildSvgObjectNode(
              obj,
              doc,
              { onPointerDown: onObjectPointerDown, onDoubleClick: onObjectDoubleClick },
              {
                lowComplexity: objLowComplexity,
                dimmed: objDimmed,
                sceneNodeId,
                lgBackdrop,
                lgRenderMode: objLgMode,
              }
            );
            if (node) {
              objectCache.set(cacheKey, {
                sig: sigWithLg,
                node,
                objRef: obj,
                lowComplexity: objLowComplexity,
                dimmed: objDimmed,
                varsRef,
                symRef,
                textPathRef,
                childRefs,
                usesLg,
                usesWd,
                lgObjMode: objLgMode,
                lgArtSig: artboardsSig,
                lgLightSig,
                lgPriorSnapshot: relevantPriors,
              });
            }
          }
        }
        if (node) lg.appendChild(node);
        if (sceneNodeId && obj.kind !== 'light') {
          const directWdFlat = !usesLg && hasActiveWaterDrop(obj) && !obj.waterDrop?.compareOriginal;
          priorRootEntries.push({
            objRef: obj,
            childRefs,
            nodeId: sceneNodeId,
            flatNodeId: usesLg ? `sc_lgflat_${obj.id}` : (directWdFlat ? `sc_wdflat_${obj.id}` : undefined),
            artboardId: obj.artboardId || null,
            layerOpacity,
            layerBlendMode,
            sigHash: `${obj.transform?.x ?? 0},${obj.transform?.y ?? 0},${obj.transform?.width ?? 0},${obj.transform?.height ?? 0},${obj.transform?.rotation ?? 0},${obj.opacity ?? 1}`,
          });
        }
      });

      (layer.childLayerIds || []).forEach((cid) => {
        const sub = layerMap.get(cid);
        const subG = renderLayerRecursive(sub, layerDimmed);
        if (subG) lg.appendChild(subG);
      });

      return lg;
    };

    (doc.layers || [])
      .filter((l) => !l.parentLayerId)
      .forEach((layer) => {
        const node = renderLayerRecursive(layer, false);
        if (node) layersFrag.appendChild(node);
      });

    layersG.replaceChildren(layersFrag);

    for (const key of objectCache.keys()) {
      if (!seenIds.has(key)) objectCache.delete(key);
    }

    indexRenderedNodesTree();
    lastGpuHasGlass = Boolean(useGpuLg && hasVisibleGlassDoc);
    if (useGpuLg && hasVisibleGlassDoc) {
      const combinedLightSig = artboardsList.map((a) => lightsSigByArt.get(a.id) || '').join('||');
      lastGpuLightSig = combinedLightSig;
      const plan = lgRendererManager.syncScene({
        doc,
        artboards: artboardsList,
        layersG,
        lightingG,
        lightSig: combinedLightSig,
        focusArtboardId: focusArtId,
      });
      syncUpperObjectsMirror(plan, doc);
      drawGlassLayerNow(lowComplexity);
    } else {
      if (upperLayersG.childNodes.length > 0) upperLayersG.replaceChildren();
      const gpuCanvas = lgRendererManager.getCanvasElement();
      if (gpuCanvas) gpuCanvas.style.display = 'none';
    }
    if (useProceduralPipeline && (hasVisibleLightsDoc || proceduralTasks.length > 0)) {
      proceduralTasks.sort((a, b) => a.priority - b.priority);
      proceduralLgQueue = proceduralTasks;
      proceduralNeedsLighting = hasVisibleLightsDoc;
      proceduralQueueDoc = doc;
      proceduralSkipOverlayIds = new Set(proceduralTasks.map((t) => t.oid));
      scheduleProceduralRefinement();
    } else {
      scheduleLightingRefresh();
    }
  }

  function renderGridAndSymmetry() {
    gridG.innerHTML = '';
    symmetryG.innerHTML = '';
    const doc = state.doc;
    const zoom = state.zoom;
    const activeArt = doc.artboards.find((a) => a.id === doc.activeArtboardId) ?? doc.artboards[0];

    if (doc.grid?.visible) {
      const g = normalizeGridConfig(doc.grid);
      const ox = g.originX + g.offsetX;
      const oy = g.originY + g.offsetY;
      const sw = 1 / zoom;
      const subSw = 0.7 / zoom;
      const strokeMain = 'rgba(139,92,246,0.24)';
      const strokeSub = 'rgba(139,92,246,0.11)';

      if (g.type === 'square' || g.type === 'rect') {
        const gid = 'studio_rect_grid';
        const w = g.type === 'square' ? g.spacing : g.spacingX;
        const h = g.type === 'square' ? g.spacing : g.spacingY;
        const subPaths = [];
        if (g.subdivisions > 1) {
          for (let i = 1; i < g.subdivisions; i++) {
            const sx = (w * i) / g.subdivisions;
            const sy = (h * i) / g.subdivisions;
            subPaths.push(`M ${sx} 0 L ${sx} ${h} M 0 ${sy} L ${w} ${sy}`);
          }
        }
        gridG.appendChild(svgEl('defs', {}, [
          svgEl('pattern', { id: gid, width: w, height: h, x: ox, y: oy, patternUnits: 'userSpaceOnUse' }, [
            subPaths.length > 0 ? svgEl('path', { d: subPaths.join(' '), fill: 'none', stroke: strokeSub, 'stroke-width': 0.7, 'vector-effect': 'non-scaling-stroke' }) : null,
            svgEl('path', { d: `M ${w} 0 L 0 0 0 ${h}`, fill: 'none', stroke: strokeMain, 'stroke-width': 1, 'vector-effect': 'non-scaling-stroke' }),
          ]),
        ]));
        gridG.appendChild(svgEl('rect', { x: activeArt.x, y: activeArt.y, width: activeArt.width, height: activeArt.height, fill: `url(#${gid})`, 'pointer-events': 'none' }));
      } else if (g.type === 'custom') {
        const gid = 'studio_custom_grid';
        const w = g.spacingX;
        const h = g.spacingY;
        gridG.appendChild(svgEl('defs', {}, [
          svgEl('pattern', { id: gid, width: w, height: h, patternUnits: 'userSpaceOnUse', patternTransform: `translate(${ox}, ${oy}) rotate(${g.angle})` }, [
            svgEl('path', { d: `M ${w} 0 L 0 0 0 ${h}`, fill: 'none', stroke: strokeMain, 'stroke-width': 1, 'vector-effect': 'non-scaling-stroke' }),
          ]),
        ]));
        gridG.appendChild(svgEl('rect', { x: activeArt.x, y: activeArt.y, width: activeArt.width, height: activeArt.height, fill: `url(#${gid})`, 'pointer-events': 'none' }));
      } else if (g.type === 'isometric') {
        const gid = 'studio_iso_grid';
        const step = g.spacing;
        const dx = step * Math.cos(Math.PI / 6);
        const dy = step * 0.5;
        const pw = dx * 2;
        const ph = dy * 2;
        gridG.appendChild(svgEl('defs', {}, [
          svgEl('pattern', { id: gid, width: pw, height: ph, x: ox, y: oy, patternUnits: 'userSpaceOnUse' }, [
            svgEl('path', {
              d: `M 0 0 L ${pw} ${ph} M ${pw} 0 L 0 ${ph} M ${dx} 0 L ${dx} ${ph} M 0 ${dy} L ${dx} 0 L ${pw} ${dy} L ${dx} ${ph} Z`,
              fill: 'none',
              stroke: strokeMain,
              'stroke-width': 1,
              'vector-effect': 'non-scaling-stroke',
            }),
          ]),
        ]));
        gridG.appendChild(svgEl('rect', { x: activeArt.x, y: activeArt.y, width: activeArt.width, height: activeArt.height, fill: `url(#${gid})`, 'pointer-events': 'none' }));
      } else if (g.type === 'hexagonal') {
        const gid = 'studio_hex_grid';
        const s = g.spacing * 0.6;
        const w = Math.sqrt(3) * s;
        const h = s * 3;
        gridG.appendChild(svgEl('defs', {}, [
          svgEl('pattern', { id: gid, width: w, height: h, x: ox, y: oy, patternUnits: 'userSpaceOnUse' }, [
            svgEl('path', {
              d: `M ${w / 2} 0 L ${w / 2} ${s * 0.5} L ${w} ${s} L ${w} ${s * 2} L ${w / 2} ${s * 2.5} L ${w / 2} ${h} M ${w / 2} ${s * 0.5} L 0 ${s} L 0 ${s * 2} L ${w / 2} ${s * 2.5}`,
              fill: 'none',
              stroke: strokeMain,
              'stroke-width': 1,
              'vector-effect': 'non-scaling-stroke',
            }),
          ]),
        ]));
        gridG.appendChild(svgEl('rect', { x: activeArt.x, y: activeArt.y, width: activeArt.width, height: activeArt.height, fill: `url(#${gid})`, 'pointer-events': 'none' }));
      } else if (g.type === 'circular') {
        const cx = activeArt.x + activeArt.width / 2 + g.offsetX;
        const cy = activeArt.y + activeArt.height / 2 + g.offsetY;
        const maxR = Math.hypot(activeArt.width, activeArt.height) / 2;
        const cg = svgEl('g', { 'pointer-events': 'none', opacity: 0.32 });
        for (let r = g.spacing; r <= maxR; r += g.spacing) {
          cg.appendChild(svgEl('circle', { cx, cy, r, fill: 'none', stroke: '#8B5CF6', 'stroke-width': 1, 'vector-effect': 'non-scaling-stroke' }));
        }
        for (let i = 0; i < 12; i++) {
          const ang = (i / 12) * Math.PI * 2;
          cg.appendChild(svgEl('line', { x1: cx, y1: cy, x2: cx + Math.cos(ang) * maxR, y2: cy + Math.sin(ang) * maxR, stroke: '#8B5CF6', 'stroke-width': 1, 'vector-effect': 'non-scaling-stroke' }));
        }
        gridG.appendChild(cg);
      } else {
        const gid = 'studio_tri_grid';
        const sp = g.spacing;
        const h = sp * Math.sin(Math.PI / 3);
        gridG.appendChild(svgEl('defs', {}, [
          svgEl('pattern', { id: gid, width: sp, height: h * 2, x: ox, y: oy, patternUnits: 'userSpaceOnUse' }, [
            svgEl('path', {
              d: `M 0 0 L ${sp} 0 M 0 ${h} L ${sp} ${h} M 0 0 L ${sp / 2} ${h} L ${sp} 0 M ${sp / 2} ${h} L 0 ${h * 2} M ${sp / 2} ${h} L ${sp} ${h * 2}`,
              fill: 'none',
              stroke: strokeMain,
              'stroke-width': 1,
              'vector-effect': 'non-scaling-stroke',
            }),
          ]),
        ]));
        gridG.appendChild(svgEl('rect', { x: activeArt.x, y: activeArt.y, width: activeArt.width, height: activeArt.height, fill: `url(#${gid})`, 'pointer-events': 'none' }));
      }
    }

    if (isSymmetryVisible(doc)) {
      const sym = normalizeSymmetrySession(doc.symmetrySession, doc);
      const axis = getActiveSymmetryAxis(doc);
      const isPos = sym.phase === 'positioning';
      const isPaused = sym.phase === 'active' && sym.paused;
      const accent = isPaused ? '#F59E0B' : '#38BDF8';
      const span = 22000 / Math.min(1, zoom);
      const x1 = axis.x - axis.tx * span;
      const y1 = axis.y - axis.ty * span;
      const x2 = axis.x + axis.tx * span;
      const y2 = axis.y + axis.ty * span;

      // Subtle contrast casing so line stays crisp on both light and dark artboards
      symmetryG.appendChild(svgEl('line', {
        x1, y1, x2, y2,
        stroke: isPos ? 'rgba(9, 13, 24, 0.56)' : 'rgba(9, 13, 24, 0.34)',
        'stroke-width': (isPos ? 4.4 : 2.8) / zoom,
        'pointer-events': 'none',
      }));
      // Primary dividing line
      symmetryG.appendChild(svgEl('line', {
        x1, y1, x2, y2,
        stroke: accent,
        'stroke-width': (isPos ? 2.1 : 1.45) / zoom,
        'stroke-dasharray': isPos ? `${10 / zoom} ${5 / zoom}` : isPaused ? `${5 / zoom} ${7 / zoom}` : `${8 / zoom} ${5 / zoom}`,
        opacity: isPos ? 0.96 : isPaused ? 0.55 : 0.72,
        'pointer-events': 'none',
      }));

      // Center grip & free-angle handles shown ONLY during Phase 1 (positioning)
      if (isPos) {
        const handles = getSymmetryHandlesWorld(axis, zoom);
        const activeH = state.symmetryActiveHandle || null;
        const moveAct = activeH === 'move';
        if (sym.mode === 'custom') {
          symmetryG.appendChild(svgEl('line', {
            x1: handles.rotNeg.x, y1: handles.rotNeg.y,
            x2: handles.rotPos.x, y2: handles.rotPos.y,
            stroke: accent, 'stroke-width': 2.4 / zoom, opacity: 0.9, 'pointer-events': 'none',
          }));
          [['rotNeg', handles.rotNeg], ['rotPos', handles.rotPos]].forEach(([key, pt]) => {
            const act = activeH === key;
            symmetryG.appendChild(svgEl('circle', {
              cx: pt.x, cy: pt.y, r: (act ? 12 : 9.5) / zoom,
              fill: act ? 'rgba(56, 189, 248, 0.28)' : 'rgba(15, 23, 42, 0.55)',
              'pointer-events': 'none',
            }));
            symmetryG.appendChild(svgEl('circle', {
              cx: pt.x, cy: pt.y, r: (act ? 7.5 : 6.2) / zoom,
              fill: act ? accent : '#0F172A',
              stroke: '#FFFFFF', 'stroke-width': 1.8 / zoom,
              'pointer-events': 'none',
            }));
          });
        }
        // Center draggable move handle
        symmetryG.appendChild(svgEl('circle', {
          cx: handles.center.x, cy: handles.center.y, r: (moveAct ? 17 : 13.5) / zoom,
          fill: moveAct ? 'rgba(56, 189, 248, 0.28)' : 'rgba(15, 23, 42, 0.55)',
          'pointer-events': 'none',
        }));
        symmetryG.appendChild(svgEl('circle', {
          cx: handles.center.x, cy: handles.center.y, r: (moveAct ? 10.5 : 9) / zoom,
          fill: moveAct ? accent : '#0F172A',
          stroke: accent, 'stroke-width': 2 / zoom,
          'pointer-events': 'none',
        }));
        const cr = 4.2 / zoom;
        const cc = moveAct ? '#0F172A' : '#FFFFFF';
        symmetryG.appendChild(svgEl('line', {
          x1: handles.center.x - cr, y1: handles.center.y,
          x2: handles.center.x + cr, y2: handles.center.y,
          stroke: cc, 'stroke-width': 1.6 / zoom, 'stroke-linecap': 'round', 'pointer-events': 'none',
        }));
        symmetryG.appendChild(svgEl('line', {
          x1: handles.center.x, y1: handles.center.y - cr,
          x2: handles.center.x, y2: handles.center.y + cr,
          stroke: cc, 'stroke-width': 1.6 / zoom, 'stroke-linecap': 'round', 'pointer-events': 'none',
        }));
      }
    } else if (state.activeTool === 'pencil' && doc.symmetryMode !== 'none') {
      const cx = activeArt.x + activeArt.width / 2;
      const cy = activeArt.y + activeArt.height / 2;
      if (doc.symmetryMode === 'horizontal' || doc.symmetryMode === 'quad') {
        symmetryG.appendChild(svgEl('line', { x1: cx, y1: activeArt.y, x2: cx, y2: activeArt.y + activeArt.height, stroke: '#A78BFA', 'stroke-dasharray': `${6 / zoom} ${4 / zoom}`, 'stroke-width': 1.5 / zoom, opacity: 0.45, 'pointer-events': 'none' }));
      }
      if (doc.symmetryMode === 'vertical' || doc.symmetryMode === 'quad') {
        symmetryG.appendChild(svgEl('line', { x1: activeArt.x, y1: cy, x2: activeArt.x + activeArt.width, y2: cy, stroke: '#A78BFA', 'stroke-dasharray': `${6 / zoom} ${4 / zoom}`, 'stroke-width': 1.5 / zoom, opacity: 0.45, 'pointer-events': 'none' }));
      }
    }

    guidesG.innerHTML = '';
    doc.guides.forEach((g) => {
      const line = g.orientation === 'vertical'
        ? svgEl('line', { x1: g.position, y1: -5000, x2: g.position, y2: 5000, stroke: '#38BDF8', 'stroke-width': 1.2 / zoom, 'stroke-dasharray': `${5 / zoom} ${4 / zoom}`, style: { cursor: 'col-resize' } })
        : svgEl('line', { x1: -5000, y1: g.position, x2: 5000, y2: g.position, stroke: '#38BDF8', 'stroke-width': 1.2 / zoom, 'stroke-dasharray': `${5 / zoom} ${4 / zoom}`, style: { cursor: 'row-resize' } });
      line.addEventListener('pointerdown', (e) => {
        if (spacePressed || (state.activeTool !== 'select' && state.activeTool !== 'direct')) return;
        e.stopPropagation();
        capturePointer(e);
        drag = { kind: 'dragGuide', orientation: g.orientation, guideId: g.id, pos: g.position };
      });
      guidesG.appendChild(line);
    });
  }

  function renderSnapGuides() {
    renderSnapVisuals(snapG, snapGuides, snapIndicators, state.zoom, state.isTouchLayout);
  }

  function renderSelectionOverlay() {
    const doc = state.doc;
    const zoom = state.zoom;
    const isDirectPath =
      state.activeTool === 'direct' &&
      state.selectedIds.length === 1 &&
      getEffectiveObj(state.selectedIds[0], doc)?.kind === 'path';
    const lassoSingle =
      state.activeTool === 'lasso' && state.selectedIds.length === 1
        ? getEffectiveObj(state.selectedIds[0], doc)
        : null;
    const isLassoNode = Boolean(
      lassoSingle?.kind === 'path' &&
      (state.selectedVertexIds.length > 0 ||
        state.selectedSegmentKeys.length > 0 ||
        state.lassoConfig?.targetMode === 'vertices' ||
        state.lassoConfig?.targetMode === 'segments')
    );
    if (!isDirectPath && !isLassoNode) {
      overlayG.innerHTML = '';
      overlayG.__nodeCache = null;
    }

    if (state.activeTool === 'artboard') {
      const artList = liveArtboards || doc.artboards;
      const activeArt = artList.find((a) => a.id === doc.activeArtboardId);
      if (activeArt) {
        const ax = activeArt.x;
        const ay = activeArt.y;
        const aw = activeArt.width;
        const ah = activeArt.height;

        // Active artboard crisp outline + subtle corner crop marks
        overlayG.appendChild(svgEl('rect', {
          x: ax,
          y: ay,
          width: aw,
          height: ah,
          fill: 'none',
          stroke: '#A78BFA',
          'stroke-width': 2 / zoom,
          'pointer-events': 'none',
        }));

        const markLen = 14 / zoom;
        const markOff = 6 / zoom;
        const marksD = [
          `M ${ax - markOff - markLen} ${ay} L ${ax - markOff} ${ay}`,
          `M ${ax} ${ay - markOff - markLen} L ${ax} ${ay - markOff}`,
          `M ${ax + aw + markOff} ${ay} L ${ax + aw + markOff + markLen} ${ay}`,
          `M ${ax + aw} ${ay - markOff - markLen} L ${ax + aw} ${ay - markOff}`,
          `M ${ax - markOff - markLen} ${ay + ah} L ${ax - markOff} ${ay + ah}`,
          `M ${ax} ${ay + ah + markOff} L ${ax} ${ay + ah + markOff + markLen}`,
          `M ${ax + aw + markOff} ${ay + ah} L ${ax + aw + markOff + markLen} ${ay + ah}`,
          `M ${ax + aw} ${ay + ah + markOff} L ${ax + aw} ${ay + ah + markOff + markLen}`,
        ].join(' ');
        overlayG.appendChild(svgEl('path', {
          d: marksD,
          fill: 'none',
          stroke: '#C4B5FD',
          'stroke-width': 1.2 / zoom,
          opacity: '0.65',
          'pointer-events': 'none',
        }));

        // Center crosshair guides when moving/resizing
        const isArtDragging = drag.kind === 'moveArtboard' || drag.kind === 'resizeArtboard';
        if (isArtDragging && state.artboardConfig?.showCenterGuides !== false) {
          const cx = ax + aw * 0.5;
          const cy = ay + ah * 0.5;
          overlayG.appendChild(svgEl('line', {
            x1: cx, y1: ay, x2: cx, y2: ay + ah,
            stroke: 'rgba(167, 139, 250, 0.5)',
            'stroke-width': 1 / zoom,
            'stroke-dasharray': `${5 / zoom} ${4 / zoom}`,
            'pointer-events': 'none',
          }));
          overlayG.appendChild(svgEl('line', {
            x1: ax, y1: cy, x2: ax + aw, y2: cy,
            stroke: 'rgba(167, 139, 250, 0.5)',
            'stroke-width': 1 / zoom,
            'stroke-dasharray': `${5 / zoom} ${4 / zoom}`,
            'pointer-events': 'none',
          }));
          overlayG.appendChild(svgEl('circle', {
            cx, cy, r: 4 / zoom,
            fill: 'rgba(139, 92, 246, 0.2)',
            stroke: '#C4B5FD',
            'stroke-width': 1.2 / zoom,
            'pointer-events': 'none',
          }));
        }

        // 8 resize handles (4 corners + 4 edge midpoints)
        const isTouch = Boolean(state.isTouchLayout);
        const cornerSize = (isTouch ? 14 : 9) / zoom;
        const edgeLong = (isTouch ? 28 : 20) / zoom;
        const edgeThick = (isTouch ? 9 : 6) / zoom;
        const hitPad = (isTouch ? 14 : 6) / zoom;

        const handles = [
          { id: 'nw', hx: ax, hy: ay, w: cornerSize, h: cornerSize, cursor: 'nwse-resize', corner: true },
          { id: 'n', hx: ax + aw * 0.5, hy: ay, w: edgeLong, h: edgeThick, cursor: 'ns-resize', corner: false },
          { id: 'ne', hx: ax + aw, hy: ay, w: cornerSize, h: cornerSize, cursor: 'nesw-resize', corner: true },
          { id: 'e', hx: ax + aw, hy: ay + ah * 0.5, w: edgeThick, h: edgeLong, cursor: 'ew-resize', corner: false },
          { id: 'se', hx: ax + aw, hy: ay + ah, w: cornerSize, h: cornerSize, cursor: 'nwse-resize', corner: true },
          { id: 's', hx: ax + aw * 0.5, hy: ay + ah, w: edgeLong, h: edgeThick, cursor: 'ns-resize', corner: false },
          { id: 'sw', hx: ax, hy: ay + ah, w: cornerSize, h: cornerSize, cursor: 'nesw-resize', corner: true },
          { id: 'w', hx: ax, hy: ay + ah * 0.5, w: edgeThick, h: edgeLong, cursor: 'ew-resize', corner: false },
        ];

        handles.forEach((h) => {
          const hg = svgEl('g', { style: { cursor: h.cursor } });
          hg.appendChild(svgEl('rect', {
            x: h.hx - h.w / 2 - hitPad,
            y: h.hy - h.h / 2 - hitPad,
            width: h.w + hitPad * 2,
            height: h.h + hitPad * 2,
            fill: 'transparent',
          }));
          hg.appendChild(svgEl('rect', {
            x: h.hx - h.w / 2,
            y: h.hy - h.h / 2,
            width: h.w,
            height: h.h,
            rx: (h.corner ? 2.5 : 4) / zoom,
            fill: h.corner ? '#8B5CF6' : '#FFFFFF',
            stroke: h.corner ? '#FFFFFF' : '#7C3AED',
            'stroke-width': 1.5 / zoom,
          }));
          hg.addEventListener('pointerdown', (e) => {
            e.stopPropagation();
            capturePointer(e);
            const origObjTransforms = new Map();
            if (state.artboardConfig?.scaleObjectsOnResize) {
              Object.values(doc.objects || {}).forEach((o) => {
                if (o && o.artboardId === activeArt.id && o.transform) {
                  origObjTransforms.set(o.id, { ...o.transform });
                }
              });
            }
            drag = {
              kind: 'resizeArtboard',
              baseDoc: doc,
              artId: activeArt.id,
              handle: h.id,
              startWorld: clientToWorld(e.clientX, e.clientY),
              origArt: { ...activeArt },
              currentRect: { x: activeArt.x, y: activeArt.y, width: activeArt.width, height: activeArt.height },
              origObjTransforms,
            };
          });
          overlayG.appendChild(hg);
        });

        // Live dimension HUD badge during move / resize
        if (isArtDragging && drag.currentRect) {
          const r = drag.currentRect;
          const badgeText =
            drag.kind === 'resizeArtboard'
              ? `${Math.round(r.width)} × ${Math.round(r.height)} px`
              : drag.altDuplicate
              ? `Duplicar · X ${Math.round(r.x)}, Y ${Math.round(r.y)}`
              : `X ${Math.round(r.x)}, Y ${Math.round(r.y)}`;
          const bFs = 11 / zoom;
          const bw = Math.max(92 / zoom, badgeText.length * (bFs * 0.62) + 18 / zoom);
          const bh = 22 / zoom;
          const bx = r.x + r.width * 0.5 - bw * 0.5;
          const by = r.y + r.height + 10 / zoom;
          overlayG.appendChild(svgEl('rect', {
            x: bx, y: by, width: bw, height: bh,
            rx: 5 / zoom,
            fill: 'rgba(15, 23, 42, 0.92)',
            stroke: '#8B5CF6',
            'stroke-width': 1 / zoom,
            'pointer-events': 'none',
          }));
          overlayG.appendChild(svgEl('text', {
            x: bx + bw * 0.5, y: by + bh * 0.69,
            'text-anchor': 'middle',
            'font-size': bFs,
            'font-weight': 600,
            'font-family': 'var(--font-mono, monospace)',
            fill: '#F8FAFC',
            'pointer-events': 'none',
          }, badgeText));
        }
      }
      return;
    }

    if (state.textEdit?.textId) {
      const editObj = getEffectiveObj(state.textEdit.textId, doc);
      if (editObj && editObj.kind === 'text') {
        const te = state.textEdit;
        const { width: ew, height: eh } = editObj.transform;
        const eg = svgEl('g', {
          transform: formatSvgMatrix(computeCumulativeWorldMatrix(editObj, doc, 0, 0), 5),
          'pointer-events': 'none',
        });
        eg.appendChild(svgEl('rect', {
          x: 0,
          y: 0,
          width: ew,
          height: eh,
          fill: 'none',
          stroke: '#38BDF8',
          'stroke-width': 1.6 / zoom,
          'stroke-dasharray': `${5 / zoom} ${3 / zoom}`,
        }));

        const geom = getSelectionGeometry(editObj.text, ew, eh, te.anchor, te.focus);
        geom.rects.forEach((r) => {
          eg.appendChild(svgEl('rect', {
            x: r.x,
            y: r.y,
            width: Math.max(2, r.width),
            height: r.height,
            fill: 'rgba(56, 189, 248, 0.34)',
            rx: 1.5,
          }));
        });

        if (te.anchor === te.focus) {
          eg.appendChild(svgEl('line', {
            class: 'text-caret-pulse',
            x1: geom.caret.x,
            y1: geom.caret.top,
            x2: geom.caret.x,
            y2: geom.caret.bottom,
            stroke: '#38BDF8',
            'stroke-width': Math.max(1.8, 2 / zoom),
            'stroke-linecap': 'round',
          }));
        }
        overlayG.appendChild(eg);
        return;
      }
    }

    const renderTransformHandlesForIds = (targetIds, options = {}) => {
      const { isCutterDrag = false, accentColor = '#8B5CF6', badgeLabel = null } = options;
      const effectiveDoc = buildLiveDocProxy(doc);
      const selectedObjects = targetIds.map((id) => getEffectiveObj(id, effectiveDoc)).filter(Boolean);
      const box = getMultiSelectionBBox(selectedObjects);
      if (!box) return;
      const { x, y, width, height } = box;
      const hs = (state.isTouchLayout ? 12 : 8) / zoom;
      const rotY = y - 28 / zoom;
      const singleObj = selectedObjects.length === 1 ? selectedObjects[0] : null;
      const singleLock = singleObj ? getEffectiveObjectLock(effectiveDoc, singleObj.id) : null;
      const canTransform = selectedObjects.some((o) => {
        const l = getEffectiveObjectLock(effectiveDoc, o.id);
        return !l.locked && !l.lockTransform;
      });
      const pivotX = singleObj ? singleObj.transform.x + singleObj.transform.width * (singleObj.transform.pivotX ?? 0.5) : x + width / 2;
      const pivotY = singleObj ? singleObj.transform.y + singleObj.transform.height * (singleObj.transform.pivotY ?? 0.5) : y + height / 2;

      if (!isCutterDrag && singleObj?.parentId && doc.objects[singleObj.parentId]) {
        const pGrp = doc.objects[singleObj.parentId];
        if ((pGrp.hasClipMask || pGrp.hasOpacityMask) && pGrp.childIds[0]) {
          const maskNode = getEffectiveObj(pGrp.childIds[0], doc);
          if (maskNode) {
            const mb = getObjectBBox(maskNode);
            overlayG.appendChild(svgEl('rect', {
              x: mb.x,
              y: mb.y,
              width: mb.width,
              height: mb.height,
              fill: 'none',
              stroke: '#38BDF8',
              'stroke-width': 1.2 / zoom,
              'stroke-dasharray': `${5 / zoom} ${3 / zoom}`,
              'pointer-events': 'none',
            }));
          }
        }
      }

      if (singleObj && (
        singleObj.transform.rotation ||
        singleObj.transform.skewX ||
        singleObj.transform.skewY ||
        Math.abs((singleObj.transform.scaleX ?? 1) - 1) > 1e-4 ||
        Math.abs((singleObj.transform.scaleY ?? 1) - 1) > 1e-4
      )) {
        const w = singleObj.transform.width;
        const h = singleObj.transform.height;
        const corners = [
          localToWorld(singleObj, { x: 0, y: 0 }),
          localToWorld(singleObj, { x: w, y: 0 }),
          localToWorld(singleObj, { x: w, y: h }),
          localToWorld(singleObj, { x: 0, y: h }),
        ];
        overlayG.appendChild(svgEl('polygon', {
          points: corners.map((c) => `${c.x},${c.y}`).join(' '),
          fill: 'none',
          stroke: isCutterDrag ? 'rgba(251, 113, 133, 0.78)' : 'rgba(167,139,250,0.65)',
          'stroke-width': 1 / zoom,
          'stroke-dasharray': `${4 / zoom} ${3 / zoom}`,
          'pointer-events': 'none',
        }));
      }

      if (isCutterDrag) {
        // Transparent move hit-box over the blade so hollow/thin blades drag effortlessly
        const moveHit = svgEl('rect', {
          x,
          y,
          width,
          height,
          fill: 'transparent',
          style: { cursor: 'move' },
        });
        moveHit.addEventListener('pointerdown', (e) => {
          e.stopPropagation();
          capturePointer(e);
          const { origTransforms, movedRoots } = collectMoveSnapshot(effectiveDoc, targetIds);
          if (Object.keys(origTransforms).length > 0) {
            const rootObjs = movedRoots.map((id) => effectiveDoc.objects[id]).filter(Boolean);
            drag = {
              kind: 'move',
              isCutterDrag: true,
              baseDoc: doc,
              startWorld: clientToWorld(e.clientX, e.clientY),
              movedRoots,
              origMultiBox: getMultiSelectionBBox(rootObjs),
              origTransforms,
              moved: false,
            };
          }
        });
        overlayG.appendChild(moveHit);
      }

      overlayG.appendChild(svgEl('rect', {
        x,
        y,
        width,
        height,
        fill: 'none',
        stroke: singleLock?.locked ? '#F59E0B' : accentColor,
        'stroke-width': 1.5 / zoom,
        'stroke-dasharray': isCutterDrag ? `${5 / zoom} ${3 / zoom}` : undefined,
        'pointer-events': 'none',
      }));

      if (badgeLabel) {
        const bw = 60 / zoom;
        const bh = 16 / zoom;
        const bx = x;
        const by = y - bh - 6 / zoom;
        overlayG.appendChild(svgEl('rect', { x: bx, y: by, width: bw, height: bh, rx: 4 / zoom, fill: accentColor, 'pointer-events': 'none' }));
        overlayG.appendChild(svgEl('text', {
          x: bx + bw / 2,
          y: by + bh * 0.72,
          'text-anchor': 'middle',
          'font-size': 9.5 / zoom,
          'font-weight': 700,
          fill: '#FFFFFF',
          'pointer-events': 'none',
        }, badgeLabel));
      }

      if (!canTransform) return;

      overlayG.appendChild(svgEl('line', { x1: x + width / 2, y1: y, x2: x + width / 2, y2: rotY, stroke: accentColor, 'stroke-width': 1.2 / zoom }));

      const rotHandle = svgEl('circle', { cx: x + width / 2, cy: rotY, r: hs * 0.65, fill: accentColor, stroke: '#FFFFFF', 'stroke-width': 1.5 / zoom, style: { cursor: 'grab' } });
      rotHandle.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
        capturePointer(e);
        const world = clientToWorld(e.clientX, e.clientY);
        const center = { x: pivotX, y: pivotY };
        const startAngle = (Math.atan2(world.y - center.y, world.x - center.x) * 180) / Math.PI;
        const origTransforms = {};
        const rootIds = [];
        selectedObjects.forEach((o) => {
          const lck = getEffectiveObjectLock(effectiveDoc, o.id);
          if (lck.locked || lck.lockTransform) return;
          rootIds.push(o.id);
          getCollectDescendants(effectiveDoc, o.id).forEach((did) => {
            const dObj = effectiveDoc.objects[did];
            if (dObj) origTransforms[did] = { ...dObj.transform };
          });
        });
        drag = { kind: 'rotate', isCutterDrag, baseDoc: doc, center, startAngle, rootIds, origTransforms };
      });
      overlayG.appendChild(rotHandle);

      if (singleObj) {
        const piv = svgEl('circle', { cx: pivotX, cy: pivotY, r: 5 / zoom, fill: 'rgba(139,92,246,0.25)', stroke: accentColor, 'stroke-width': 1.2 / zoom, style: { cursor: 'move' } });
        piv.addEventListener('pointerdown', (e) => {
          e.stopPropagation();
          capturePointer(e);
          drag = { kind: 'pivot', isCutterDrag, baseDoc: doc, objId: singleObj.id };
        });
        overlayG.appendChild(piv);
      }

      // Unified Free Transform edge skew strips (drag along top/bottom for skewX, left/right for skewY — no Alt needed)
      const skewBand = Math.max(8 / zoom, hs * 0.9);
      const skewInset = hs * 0.85;
      const skewEdges = [];
      if (width > skewInset * 2.5) {
        skewEdges.push(
          { id: 'n', sx: x + skewInset, sy: y - skewBand * 0.55, sw: width - skewInset * 2, sh: skewBand, cursor: 'ew-resize', dx: x + width * 0.25, dy: y, title: 'Arraste lateralmente para inclinar (Skew X)' },
          { id: 's', sx: x + skewInset, sy: y + height - skewBand * 0.45, sw: width - skewInset * 2, sh: skewBand, cursor: 'ew-resize', dx: x + width * 0.75, dy: y + height, title: 'Arraste lateralmente para inclinar (Skew X)' }
        );
      }
      if (height > skewInset * 2.5) {
        skewEdges.push(
          { id: 'e', sx: x + width - skewBand * 0.45, sy: y + skewInset, sw: skewBand, sh: height - skewInset * 2, cursor: 'ns-resize', dx: x + width, dy: y + height * 0.25, title: 'Arraste verticalmente para inclinar (Skew Y)' },
          { id: 'w', sx: x - skewBand * 0.55, sy: y + skewInset, sw: skewBand, sh: height - skewInset * 2, cursor: 'ns-resize', dx: x, dy: y + height * 0.75, title: 'Arraste verticalmente para inclinar (Skew Y)' }
        );
      }
      skewEdges.forEach((se) => {
        const strip = svgEl('rect', {
          x: se.sx,
          y: se.sy,
          width: se.sw,
          height: se.sh,
          fill: 'transparent',
          style: { cursor: se.cursor },
        });
        const titleEl = document.createElementNS('http://www.w3.org/2000/svg', 'title');
        titleEl.textContent = se.title;
        strip.appendChild(titleEl);
        strip.addEventListener('pointerdown', (e) => {
          e.stopPropagation();
          capturePointer(e);
          const { origTransforms, roots } = collectResizeSnapshot(effectiveDoc, selectedObjects.map((o) => o.id));
          drag = {
            kind: 'skew',
            isCutterDrag,
            baseDoc: doc,
            handle: se.id,
            startWorld: clientToWorld(e.clientX, e.clientY),
            origBox: { x, y, width, height },
            origTransforms,
            roots,
          };
        });
        overlayG.appendChild(strip);

        // Subtle diamond cue marking the skew zone on each edge
        const dr = 2.6 / zoom;
        overlayG.appendChild(svgEl('polygon', {
          points: `${se.dx},${se.dy - dr} ${se.dx + dr},${se.dy} ${se.dx},${se.dy + dr} ${se.dx - dr},${se.dy}`,
          fill: 'rgba(56, 189, 248, 0.85)',
          stroke: '#FFFFFF',
          'stroke-width': 0.8 / zoom,
          'pointer-events': 'none',
        }));
      });

      [
        { id: 'nw', hx: x, hy: y, cursor: 'nwse-resize' },
        { id: 'n', hx: x + width / 2, hy: y, cursor: 'ns-resize' },
        { id: 'ne', hx: x + width, hy: y, cursor: 'nesw-resize' },
        { id: 'e', hx: x + width, hy: y + height / 2, cursor: 'ew-resize' },
        { id: 'se', hx: x + width, hy: y + height, cursor: 'nwse-resize' },
        { id: 's', hx: x + width / 2, hy: y + height, cursor: 'ns-resize' },
        { id: 'sw', hx: x, hy: y + height, cursor: 'nesw-resize' },
        { id: 'w', hx: x, hy: y + height / 2, cursor: 'ew-resize' },
      ].forEach((h) => {
        const r = svgEl('rect', { x: h.hx - hs / 2, y: h.hy - hs / 2, width: hs, height: hs, rx: 1.5 / zoom, fill: '#FFFFFF', stroke: accentColor, 'stroke-width': 1.5 / zoom, style: { cursor: h.cursor } });
        r.addEventListener('pointerdown', (e) => {
          e.stopPropagation();
          capturePointer(e);
          const isEdge = h.id.length === 1;
          if (e.altKey && isEdge) {
            const { origTransforms, roots } = collectResizeSnapshot(effectiveDoc, selectedObjects.map((o) => o.id));
            drag = {
              kind: 'skew',
              isCutterDrag,
              baseDoc: doc,
              handle: h.id,
              startWorld: clientToWorld(e.clientX, e.clientY),
              origBox: { x, y, width, height },
              origTransforms,
              roots,
            };
            return;
          }
          const { origTransforms, roots } = collectResizeSnapshot(effectiveDoc, selectedObjects.map((o) => o.id));
          drag = {
            kind: 'resize',
            isCutterDrag,
            baseDoc: doc,
            handle: h.id,
            startWorld: clientToWorld(e.clientX, e.clientY),
            origBox: { x, y, width, height },
            origTransforms,
            roots,
          };
        });
        overlayG.appendChild(r);
      });
    };

    const appendLightHudPill = (parentG, hx, hy, text, accentHex = '#FFE6B8') => {
      if (!text) return;
      const padX = 7 / zoom;
      const pillH = 19 / zoom;
      const fontSize = 10.5 / zoom;
      const approxW = (text.length * 6.1 + 14) / zoom;
      const pillG = svgEl('g', {
        transform: `translate(${hx - approxW / 2}, ${hy - pillH - 12 / zoom})`,
        'pointer-events': 'none',
      });
      pillG.appendChild(svgEl('rect', {
        x: 0,
        y: 0,
        width: approxW,
        height: pillH,
        rx: 6 / zoom,
        fill: 'rgba(13, 16, 24, 0.92)',
        stroke: accentHex,
        'stroke-opacity': 0.72,
        'stroke-width': 1.1 / zoom,
      }));
      const txtEl = svgEl('text', {
        x: approxW / 2,
        y: pillH * 0.68,
        'text-anchor': 'middle',
        fill: '#F8FAFC',
        'font-family': 'Inter, system-ui, sans-serif',
        'font-size': fontSize,
        'font-weight': '600',
      });
      txtEl.textContent = text;
      pillG.appendChild(txtEl);
      parentG.appendChild(pillG);
    };

    const renderLightGizmos = (effectiveDoc, lightIds, opts = {}) => {
      const { showInactive = false } = opts;
      const seen = new Set();
      const overridesForGizmo = buildLightingOverridesMap(effectiveDoc);
      const artMap = new Map((effectiveDoc.artboards || []).map((a) => [a.id, a]));
      (lightIds || []).forEach((lid) => {
        if (seen.has(lid)) return;
        seen.add(lid);
        const obj = getEffectiveObj(lid, effectiveDoc);
        if (!obj || obj.kind !== 'light' || !obj.visible) return;
        const isSel = state.selectedIds.includes(lid);
        if (!isSel && !showInactive) return;

        const cfg = normalizeLightConfig(obj);
        const rawOrigin = getLightOrigin(obj);
        const r = cfg.radius;
        const lck = getEffectiveObjectLock(effectiveDoc, lid);
        const canEdit = !lck.locked && !lck.lockTransform;

        const artObj = artMap.get(obj.artboardId) || (effectiveDoc.artboards || [])[0];
        const obsForArt = artObj ? lightingObstacleCache.get(artObj.id, effectiveDoc, artObj, overridesForGizmo) : null;
        const underObjInfo = obsForArt ? detectHostEmitterForLight(obj, obsForArt) : null;
        const isBoundHost = Boolean(cfg.hostObjectId && underObjInfo);
        const hostInfo = !cfg.backlightEdgeOnly || isBoundHost ? underObjInfo : null;
        const isHostActive = Boolean(hostInfo);
        const isBacklitUnderObj = Boolean(cfg.backlightEdgeOnly && underObjInfo && !isBoundHost);
        const origin = isBoundHost && hostInfo?.bbox
          ? {
              x: (hostInfo.bbox.minX + hostInfo.bbox.maxX) * 0.5,
              y: (hostInfo.bbox.minY + hostInfo.bbox.maxY) * 0.5,
            }
          : rawOrigin;
        const baseCol = isBoundHost && cfg.emitterSyncColor && hostInfo?.colorHex ? hostInfo.colorHex : cfg.color;
        const effHex = rgbToHex(computeEffectiveLightRgb(baseCol, cfg.temperatureK));
        const effectiveSpot = isHostActive ? cfg.emitterMode === 'directional' : cfg.emitterType === 'spot';

        const lg = svgEl('g', { 'data-light-gizmo': lid });

        if (isSel) {
          // Highlight emitting object's contour when light rests over or is bound to an object
          if (hostInfo?.polys?.length) {
            const hostD = hostInfo.polys
              .map((poly) => {
                if (!poly?.pts?.length) return '';
                const seg = poly.pts.map((pt, i) => `${i === 0 ? 'M' : 'L'} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`).join(' ');
                return poly.closed ? `${seg} Z` : seg;
              })
              .filter(Boolean)
              .join(' ');
            if (hostD) {
              lg.appendChild(svgEl('path', {
                d: hostD,
                fill: 'none',
                stroke: effHex,
                'stroke-opacity': 0.88,
                'stroke-width': 2.2 / zoom,
                'stroke-dasharray': isBoundHost ? undefined : `${5 / zoom} ${3 / zoom}`,
                'pointer-events': 'none',
              }));
            }
            // Subtle outer reach ring so user can also see light reach & radius handle
            lg.appendChild(svgEl('circle', {
              cx: origin.x,
              cy: origin.y,
              r,
              fill: 'none',
              stroke: effHex,
              'stroke-opacity': 0.34,
              'stroke-width': 1.15 / zoom,
              'stroke-dasharray': `${6 / zoom} ${4 / zoom}`,
              'pointer-events': 'none',
            }));
          } else {
            // Outer radius circle
            lg.appendChild(svgEl('circle', {
              cx: origin.x,
              cy: origin.y,
              r,
              fill: 'none',
              stroke: effHex,
              'stroke-opacity': 0.55,
              'stroke-width': 1.35 / zoom,
              'stroke-dasharray': `${6 / zoom} ${4 / zoom}`,
              'pointer-events': 'none',
            }));

            // Physical sourceSize aperture circle
            if ((cfg.sourceSize || 0) >= 2) {
              lg.appendChild(svgEl('circle', {
                cx: origin.x,
                cy: origin.y,
                r: cfg.sourceSize,
                fill: effHex,
                'fill-opacity': 0.08,
                stroke: effHex,
                'stroke-opacity': 0.45,
                'stroke-width': 1 / zoom,
                'stroke-dasharray': `${2.5 / zoom} ${2.5 / zoom}`,
                'pointer-events': 'none',
              }));
            }
          }

          if (effectiveSpot) {
            const halfRad = (clamp(cfg.coneAngle, 8, 178) * 0.5 * Math.PI) / 180;
            const baseRad = ((cfg.angle || 0) * Math.PI) / 180;
            const a1 = baseRad - halfRad;
            const a2 = baseRad + halfRad;
            const p1x = origin.x + Math.cos(a1) * r;
            const p1y = origin.y + Math.sin(a1) * r;
            const p2x = origin.x + Math.cos(a2) * r;
            const p2y = origin.y + Math.sin(a2) * r;
            lg.appendChild(svgEl('path', {
              d: `M ${p1x} ${p1y} L ${origin.x} ${origin.y} L ${p2x} ${p2y}`,
              fill: 'none',
              stroke: effHex,
              'stroke-opacity': 0.72,
              'stroke-width': 1.5 / zoom,
              'stroke-dasharray': `${4 / zoom} ${3 / zoom}`,
              'pointer-events': 'none',
            }));
            // Cone spread arc gauge
            const arcR = Math.max(36 / zoom, r * 0.55);
            const ax1 = origin.x + Math.cos(a1) * arcR;
            const ay1 = origin.y + Math.sin(a1) * arcR;
            const ax2 = origin.x + Math.cos(a2) * arcR;
            const ay2 = origin.y + Math.sin(a2) * arcR;
            const largeArc = cfg.coneAngle > 180 ? 1 : 0;
            lg.appendChild(svgEl('path', {
              d: `M ${ax1} ${ay1} A ${arcR} ${arcR} 0 ${largeArc} 1 ${ax2} ${ay2}`,
              fill: 'none',
              stroke: '#F59E0B',
              'stroke-opacity': 0.52,
              'stroke-width': 1.2 / zoom,
              'stroke-dasharray': `${3 / zoom} ${3 / zoom}`,
              'pointer-events': 'none',
            }));
          }
        }

        // Clickable / draggable center origin node
        const originRing = svgEl('circle', {
          cx: origin.x,
          cy: origin.y,
          r: (isSel ? 9 : 7) / zoom,
          fill: isSel ? effHex : 'rgba(20, 22, 29, 0.85)',
          'fill-opacity': isSel ? 0.92 : 0.85,
          stroke: isBoundHost ? '#FBBF24' : '#FFFFFF',
          'stroke-width': 1.8 / zoom,
          style: { cursor: isBoundHost ? 'pointer' : (lck.locked || lck.lockPosition ? 'not-allowed' : 'move') },
        });
        originRing.addEventListener('pointerdown', (e) => {
          e.stopPropagation();
          capturePointer(e);
          if (!state.selectedIds.includes(lid)) {
            callbacks.onSelectIds(e.shiftKey ? [...state.selectedIds, lid] : [lid]);
          }
          if (isBoundHost || lck.locked || lck.lockPosition) return;
          drag = {
            kind: 'lightOrigin',
            baseDoc: doc,
            objId: lid,
            startWorld: clientToWorld(e.clientX, e.clientY),
            origOrigin: { ...origin },
            moved: false,
          };
        });
        lg.appendChild(originRing);

        if (isSel && canEdit) {
          const hsR = (state.isTouchLayout ? 7.5 : 5.5) / zoom;
          // Radius handle (on East side or along spotlight rim)
          const rAngRad = effectiveSpot ? ((cfg.angle || 0) * Math.PI) / 180 : 0;
          const rx = origin.x + Math.cos(rAngRad) * r;
          const ry = origin.y + Math.sin(rAngRad) * r;
          const rHandle = svgEl('circle', {
            cx: rx,
            cy: ry,
            r: hsR,
            fill: '#FFFFFF',
            stroke: effHex,
            'stroke-width': 2 / zoom,
            style: { cursor: 'nesw-resize' },
          });
          rHandle.addEventListener('pointerdown', (e) => {
            e.stopPropagation();
            capturePointer(e);
            drag = { kind: 'lightRadius', baseDoc: doc, objId: lid };
          });
          lg.appendChild(rHandle);

          if (effectiveSpot) {
            const baseRad = ((cfg.angle || 0) * Math.PI) / 180;
            const halfRad = (clamp(cfg.coneAngle, 8, 178) * 0.5 * Math.PI) / 180;
            // Direction + reach handle
            const dirDist = Math.max(42 / zoom, r * 0.75);
            const dx = origin.x + Math.cos(baseRad) * dirDist;
            const dy = origin.y + Math.sin(baseRad) * dirDist;
            lg.appendChild(svgEl('line', {
              x1: origin.x,
              y1: origin.y,
              x2: dx,
              y2: dy,
              stroke: effHex,
              'stroke-width': 1.8 / zoom,
              'pointer-events': 'none',
            }));
            const dirHandle = svgEl('circle', {
              cx: dx,
              cy: dy,
              r: hsR * 1.15,
              fill: '#38BDF8',
              stroke: '#FFFFFF',
              'stroke-width': 1.6 / zoom,
              style: { cursor: 'grab' },
            });
            dirHandle.addEventListener('pointerdown', (e) => {
              e.stopPropagation();
              capturePointer(e);
              drag = { kind: 'lightDirection', baseDoc: doc, objId: lid };
            });
            lg.appendChild(dirHandle);

            // Dual symmetric cone aperture handles (+halfRad and -halfRad)
            const coneDist = Math.max(36 / zoom, r * 0.55);
            const cSize = hsR * 1.55;
            [baseRad + halfRad, baseRad - halfRad].forEach((cAng) => {
              const cxPos = origin.x + Math.cos(cAng) * coneDist;
              const cyPos = origin.y + Math.sin(cAng) * coneDist;
              const coneHandle = svgEl('rect', {
                x: cxPos - cSize / 2,
                y: cyPos - cSize / 2,
                width: cSize,
                height: cSize,
                rx: 1.5 / zoom,
                transform: `rotate(45 ${cxPos} ${cyPos})`,
                fill: '#F59E0B',
                stroke: '#FFFFFF',
                'stroke-width': 1.4 / zoom,
                style: { cursor: 'pointer' },
              });
              coneHandle.addEventListener('pointerdown', (e) => {
                e.stopPropagation();
                capturePointer(e);
                drag = { kind: 'lightCone', baseDoc: doc, objId: lid };
              });
              lg.appendChild(coneHandle);
            });
          }

          // Live HUD readout badge for active drag or active hostEmitter
          const isMovingLightNow =
            (drag.kind === 'lightOrigin' && drag.objId === lid) ||
            (drag.kind === 'move' && drag.origTransforms?.[lid]);
          const isDraggingThis = isMovingLightNow || (drag.objId === lid && ['lightRadius', 'lightDirection', 'lightCone'].includes(drag.kind));
          if (isDraggingThis || isHostActive || isBacklitUnderObj) {
            let hudText = '';
            let hudX = origin.x;
            let hudY = origin.y;
            const deferSuffix = isMovingLightNow && isDeferredLightMoveDrag(drag, effectiveDoc) ? ' · Solte p/ aplicar' : '';
            const modeTag = cfg.emitterMode === 'contour' ? 'Neon' : cfg.emitterMode === 'directional' ? 'Direcional' : 'Superfície';
            if (isHostActive && (!isDraggingThis || isMovingLightNow)) {
              hudText = isBoundHost
                ? `Emissor (${modeTag}): ${hostInfo.name || 'Objeto'} · ${Math.round(r)} px`
                : `Emissor: ${hostInfo.name || 'Objeto'} · ${Math.round(r)} px${deferSuffix}`;
            } else if (isBacklitUnderObj && (!isDraggingThis || isMovingLightNow)) {
              hudText = `Bordas atrás: ${underObjInfo.name || 'Objeto'} · ${Math.round(r)} px${deferSuffix}`;
            } else if (drag.kind === 'lightRadius') {
              hudText = `Raio: ${Math.round(r)} px`;
              hudX = rx;
              hudY = ry;
            } else if (drag.kind === 'lightDirection') {
              hudText = `${Math.round(cfg.angle)}° · ${Math.round(r)} px`;
              hudX = origin.x + Math.cos(((cfg.angle || 0) * Math.PI) / 180) * Math.max(42 / zoom, r * 0.75);
              hudY = origin.y + Math.sin(((cfg.angle || 0) * Math.PI) / 180) * Math.max(42 / zoom, r * 0.75);
            } else if (drag.kind === 'lightCone') {
              hudText = `Cone: ${Math.round(cfg.coneAngle)}°`;
            } else if (isMovingLightNow) {
              hudText = `${Math.round(origin.x)}, ${Math.round(origin.y)}${deferSuffix}`;
            }
            if (hudText) appendLightHudPill(lg, hudX, hudY, hudText, effHex);
          }
        }

        overlayG.appendChild(lg);
      });
    };

    const renderWaterDropHandlesForSelected = (effectiveDoc) => {
      if (state.activeTool !== 'waterDrop' && state.waterDropShowHandles === false) return;
      if (state.selectedIds.length !== 1) return;
      const obj = effectiveDoc.objects[state.selectedIds[0]];
      if (!obj || !hasActiveWaterDrop(obj) || obj.waterDrop?.compareOriginal) return;

      const worldMat = computeCumulativeWorldMatrix(obj, effectiveDoc, 0, 0);
      const invWorldMat = invertAffineMatrix(worldMat);
      if (!invWorldMat) return;
      const localBox = computeObjectLocalTightBox(obj, effectiveDoc);
      if (!localBox) return;

      const handles = computeWaterDropHandles(obj, effectiveDoc, localBox);
      if (!handles || handles.length === 0) return;

      const isTouch = state.isTouchLayout;
      const rVis = (isTouch ? 7.5 : 5.5) / zoom;
      const rHit = (isTouch ? 20 : 12) / zoom;
      const wdGroup = svgEl('g', { 'data-wd-overlay': obj.id });

      // Guide lines first (orbit for light, projection vector for shadow)
      handles.forEach((h) => {
        if (typeof h.anchorX === 'number' && typeof h.anchorY === 'number') {
          const a = applyAffineToPoint(worldMat, { x: h.anchorX, y: h.anchorY });
          const p = applyAffineToPoint(worldMat, { x: h.x, y: h.y });
          wdGroup.appendChild(
            svgEl('line', {
              x1: a.x,
              y1: a.y,
              x2: p.x,
              y2: p.y,
              stroke: h.color,
              'stroke-width': 1.25 / zoom,
              'stroke-dasharray': `${4 / zoom} ${3 / zoom}`,
              opacity: h.id === 'light' ? 0.8 : 0.65,
              'pointer-events': 'none',
            })
          );
        }
      });

      // Interactive handle nodes
      handles.forEach((h) => {
        const p = applyAffineToPoint(worldMat, { x: h.x, y: h.y });
        const isActiveDrag = drag.kind === 'waterDropHandle' && drag.objId === obj.id && drag.handleId === h.id;
        const hg = svgEl('g', {
          'data-wd-handle': h.id,
          style: { cursor: h.id === 'width' ? 'ew-resize' : h.id === 'height' ? 'ns-resize' : 'grab' },
        });
        hg.appendChild(
          svgEl('circle', {
            cx: p.x,
            cy: p.y,
            r: rHit,
            fill: 'rgba(0,0,0,0.001)',
          })
        );
        hg.appendChild(
          svgEl('circle', {
            cx: p.x,
            cy: p.y,
            r: isActiveDrag ? rVis * 1.35 : rVis,
            fill: h.id === 'specular' ? '#FFFFFF' : h.color,
            stroke: '#0F172A',
            'stroke-width': 1.8 / zoom,
          })
        );
        if (h.id === 'light') {
          hg.appendChild(
            svgEl('circle', {
              cx: p.x,
              cy: p.y,
              r: rVis * 1.75,
              fill: 'none',
              stroke: '#FDE047',
              'stroke-width': 1.1 / zoom,
              opacity: isActiveDrag ? 0.95 : 0.55,
              'pointer-events': 'none',
            })
          );
        }
        if (state.activeTool === 'waterDrop' || isActiveDrag) {
          const pillTxt = h.label;
          const tw = (pillTxt.length * 5.8 + 10) / zoom;
          const th = 16 / zoom;
          const lx = p.x - tw * 0.5;
          const ly = p.y - rVis - th - 5 / zoom;
          hg.appendChild(
            svgEl('rect', {
              x: lx,
              y: ly,
              width: tw,
              height: th,
              rx: 4 / zoom,
              fill: 'rgba(13, 16, 24, 0.88)',
              stroke: h.color,
              'stroke-width': 0.9 / zoom,
              'pointer-events': 'none',
            })
          );
          const lbl = svgEl('text', {
            x: p.x,
            y: ly + th * 0.72,
            'text-anchor': 'middle',
            fill: '#F8FAFC',
            'font-family': 'Inter, system-ui, sans-serif',
            'font-size': 9.5 / zoom,
            'font-weight': '600',
            'pointer-events': 'none',
          });
          lbl.textContent = pillTxt;
          hg.appendChild(lbl);
        }
        hg.addEventListener('pointerdown', (e) => {
          e.stopPropagation();
          e.preventDefault();
          capturePointer(e);
          drag = {
            kind: 'waterDropHandle',
            objId: obj.id,
            handleId: h.id,
            baseDoc: state.doc,
            baseCfg: cloneDeep(obj.waterDrop),
            currentCfg: cloneDeep(obj.waterDrop),
            localBox,
            invWorldMat,
            moved: false,
          };
          renderSelectionOverlay();
        });
        wdGroup.appendChild(hg);
      });

      overlayG.appendChild(wdGroup);
    };

    if (state.activeTool === 'select' || state.activeTool === 'pathfinder') {
      const effectiveDoc = buildLiveDocProxy(doc);
      const selectedLights = state.selectedIds.filter((id) => effectiveDoc.objects[id]?.kind === 'light');
      const nonLightSelected = state.selectedIds.filter((id) => effectiveDoc.objects[id]?.kind !== 'light');
      if (nonLightSelected.length > 0) {
        renderTransformHandlesForIds(state.selectedIds, { isCutterDrag: false, accentColor: '#8B5CF6' });
      }
      if (selectedLights.length > 0) {
        renderLightGizmos(effectiveDoc, selectedLights, { showInactive: false });
      }
      renderWaterDropHandlesForSelected(effectiveDoc);
      return;
    }

    if (state.activeTool === 'waterDrop') {
      const effectiveDoc = buildLiveDocProxy(doc);
      if (state.selectedIds.length > 0) {
        renderTransformHandlesForIds(state.selectedIds, { isCutterDrag: false, accentColor: '#38BDF8' });
      }
      renderWaterDropHandlesForSelected(effectiveDoc);
      return;
    }

    if (state.activeTool === 'light2d') {
      const effectiveDoc = buildLiveDocProxy(doc);
      const allLights = (effectiveDoc.artboards || []).flatMap((art) =>
        getVisibleLightsForArtboard(effectiveDoc, art).map((l) => l.id)
      );
      renderLightGizmos(effectiveDoc, allLights, { showInactive: true });
      return;
    }

    if (state.activeTool === 'objectCutter' && state.objectCutterSession?.cutterId && !state.objectCutterSession.pickMode) {
      renderTransformHandlesForIds([state.objectCutterSession.cutterId], {
        isCutterDrag: true,
        accentColor: '#F43F5E',
        badgeLabel: 'LÂMINA',
      });
      return;
    }

    const renderPathNodeEditing = (obj) => {
      if (!obj || obj.kind !== 'path') return;

      renderNodeEditingOverlay(overlayG, {
        doc: buildLiveDocProxy(doc),
        obj,
        zoom,
        isTouchLayout: state.isTouchLayout,
        nodeMode: state.nodeMode,
        selectedVertexIds: state.selectedVertexIds,
        activeVertexId: state.activeVertexId,
        selectedSegmentKeys: state.selectedSegmentKeys,
        hoverSegmentInfo,
        endpointDragPreview,
        snappedVertexId,
        optPreviewObj: state.optPreviewObj,
        cornerStyle: state.cornerStyle,
        cornerRadius: state.cornerRadius,
        cornerDragInfo,

        onSegmentHover: (e, subIdx, segIdx, segWorld) => {
          if (state.nodeMode !== 'addVertex') return;
          const world = clientToWorld(e.clientX, e.clientY);
          const snapRes = computeMagneticPointSnap(doc, world, {
            zoom: state.zoom,
            toolId: 'direct',
            snapCache: getSnapCache(doc, 'direct'),
            isTouchLayout: state.isTouchLayout,
            event: e,
          });
          const cursor = snapRes.snapped ? { x: snapRes.x, y: snapRes.y } : world;
          const proj = projectCursorOntoSegment(segWorld, cursor);
          hoverSegmentInfo = { subIdx, segIdx, ...proj };
          snapIndicators = snapRes.snapped && (snapRes.kind === 'midpoint' || snapRes.kind === 'intersection') ? snapRes.indicators : [];
          renderSnapGuides();
          renderSelectionOverlay();
        },

        onSegmentDoubleClick: (_e, subIdx, segIdx) => {
          const next = cloneDeep(doc);
          const target = next.objects[obj.id];
          if (!target || target.kind !== 'path') return;
          next.objects[obj.id] = transformSegment(target, `${subIdx}:${segIdx}`, 'toggleCurve');
          callbacks.onCommitDoc(next, 'Alternar segmento reto/curvo');
        },

        onVertexDoubleClick: (_e, _subIdx, _vtxIdx, anchor) => {
          const next = cloneDeep(doc);
          const target = next.objects[obj.id];
          if (!target || target.kind !== 'path') return;
          const res = cycleVertexType(target, [anchor.id]);
          next.objects[obj.id] = res.obj;
          callbacks.onCommitDoc(next, `Alternar vértice (${res.nextType || 'corner'})`);
        },

        onSegmentPointerDown: (e, subIdx, segIdx, segWorld) => {
          capturePointer(e);
          const world = clientToWorld(e.clientX, e.clientY);
          if (state.nodeMode === 'addVertex') {
            const snapRes = computeMagneticPointSnap(doc, world, {
              zoom: state.zoom,
              toolId: 'direct',
              snapCache: getSnapCache(doc, 'direct'),
              isTouchLayout: state.isTouchLayout,
              event: e,
            });
            const cursor = snapRes.snapped && (snapRes.kind === 'midpoint' || snapRes.kind === 'intersection')
              ? { x: snapRes.x, y: snapRes.y }
              : world;
            const proj = projectCursorOntoSegment(segWorld, cursor);
            const next = cloneDeep(doc);
            const target = next.objects[obj.id];
            const res = insertVertexOnSegment(target, subIdx, segIdx, proj.t);
            next.objects[obj.id] = res.obj;
            hoverSegmentInfo = null;
            callbacks.onCommitDoc(next, 'Adicionar vértice no segmento');
            if (res.newVertexId) {
              callbacks.onSelectVertices([res.newVertexId]);
              callbacks.onActiveVertexChange?.(res.newVertexId);
            }
            return;
          }

          const segKey = `${subIdx}:${segIdx}`;
          let nextSegKeys;
          if (e.shiftKey) {
            nextSegKeys = state.selectedSegmentKeys.includes(segKey)
              ? state.selectedSegmentKeys.filter((k) => k !== segKey)
              : [...state.selectedSegmentKeys, segKey];
          } else {
            nextSegKeys = state.selectedSegmentKeys.includes(segKey) ? state.selectedSegmentKeys : [segKey];
          }
          callbacks.onSelectSegments?.(nextSegKeys);

          // Direct segment bending when dragging curve/line body in selectVertex mode (unless Shift held or selectSegment mode)
          if (state.nodeMode !== 'selectSegment' && !e.shiftKey && nextSegKeys.length === 1) {
            const proj = projectCursorOntoSegment(segWorld, world);
            drag = {
              kind: 'bendSegment',
              baseDoc: doc,
              origObj: cloneDeep(obj),
              subIdx,
              segIdx,
              t: proj.t,
              startWorld: world,
              anchorPointStart: proj.pt || world,
            };
            return;
          }

          const subs = getSubpaths(obj);
          const movingVtxIds = new Set();
          nextSegKeys.forEach((sk) => {
            const [sIdxStr, iIdxStr] = sk.split(':');
            const sp = subs[Number(sIdxStr)];
            if (!sp) return;
            const i = Number(iIdxStr);
            const a = sp.anchors[i];
            const b = sp.anchors[(i + 1) % sp.anchors.length];
            if (a) movingVtxIds.add(a.id);
            if (b) movingVtxIds.add(b.id);
          });

          drag = {
            kind: 'moveSegment',
            baseDoc: doc,
            origObj: cloneDeep(obj),
            segKeys: nextSegKeys,
            startWorld: world,
            refWorld: segWorld.p0,
            movingVertexIds: movingVtxIds,
          };
        },

        onVertexPointerDown: (e, subIdx, vtxIdx, anchor) => {
          capturePointer(e);
          if (state.nodeMode === 'removeVertex') {
            const next = cloneDeep(doc);
            const res = removeVertices(next.objects[obj.id], [anchor.id], state.removalMode || 'connect');
            if (res.removedCount > 0) {
              next.objects[obj.id] = res.obj;
              callbacks.onCommitDoc(next, 'Remover vértice');
              callbacks.onSelectVertices(state.selectedVertexIds.filter((id) => id !== anchor.id));
            } else {
              callbacks.onNotify('Número mínimo de vértices atingido neste contorno.', 'warning');
            }
            return;
          }

          const corners = inspectPathCorners(obj);
          const ownerCorner = corners.find((c) => c.cornerId === anchor.id || (c.anchorIds || []).includes(anchor.id));
          const toggleIds = state.nodeMode === 'cornerRound' && ownerCorner ? ownerCorner.anchorIds : [anchor.id];

          let nextSel;
          if (e.shiftKey || (state.nodeMode === 'cornerRound' && state.cornerMultiSelect)) {
            const curSet = new Set(state.selectedVertexIds);
            const allIn = toggleIds.every((id) => curSet.has(id));
            if (allIn) toggleIds.forEach((id) => curSet.delete(id));
            else toggleIds.forEach((id) => curSet.add(id));
            nextSel = Array.from(curSet);
          } else {
            const alreadySelected = toggleIds.some((id) => state.selectedVertexIds.includes(id));
            nextSel = alreadySelected ? state.selectedVertexIds : [...toggleIds];
          }
          callbacks.onSelectVertices(nextSel);
          callbacks.onActiveVertexChange?.(nextSel.includes(anchor.id) ? anchor.id : (nextSel[0] || null));

          // In cornerRound mode, tapping vertices selects corners cleanly without moving anchors
          if (state.nodeMode === 'cornerRound') return;

          if (anchor.locked) {
            callbacks.onNotify('Vértice bloqueado para edição.', 'warning');
            return;
          }

          const subs = getSubpaths(obj);
          const sp = subs[subIdx];
          const n = sp.anchors.length;
          const prevIdx = sp.closed || vtxIdx > 0 ? (vtxIdx - 1 + n) % n : -1;
          const neighborWorld = prevIdx >= 0 ? localToWorld(obj, sp.anchors[prevIdx]) : null;
          const anchorWorldStart = localToWorld(obj, anchor);

          drag = {
            kind: 'moveVertex',
            baseDoc: doc,
            origObj: cloneDeep(obj),
            startWorld: clientToWorld(e.clientX, e.clientY),
            anchorWorldStart,
            neighborWorld,
            constraint: anchor.constraint || 'free',
            movingSet: new Set(nextSel),
          };
        },

        onHandlePointerDown: (e, subIdx, vtxIdx, which, anchor) => {
          capturePointer(e);
          drag = {
            kind: 'moveHandle',
            baseDoc: doc,
            origObj: cloneDeep(obj),
            subIdx,
            vtxIdx,
            which,
            origType: anchor.type || 'corner',
            anchorWorld: localToWorld(obj, anchor),
          };
        },

        onEndpointPointerDown: (e, subIdx, endKind, worldPt) => {
          capturePointer(e);
          const subs = getSubpaths(obj);
          const sp = subs[subIdx];
          let tangent = null;
          let hasCurve = false;
          if (sp && sp.anchors.length >= 1) {
            if (endKind === 'start') {
              const first = sp.anchors[0];
              if (first.outHandle) {
                hasCurve = true;
                const ohW = localToWorld(obj, first.outHandle);
                const dx = worldPt.x - ohW.x, dy = worldPt.y - ohW.y;
                const l = Math.hypot(dx, dy) || 1;
                tangent = { x: dx / l, y: dy / l };
              } else if (sp.anchors.length > 1) {
                const secW = localToWorld(obj, sp.anchors[1]);
                const dx = worldPt.x - secW.x, dy = worldPt.y - secW.y;
                const l = Math.hypot(dx, dy) || 1;
                tangent = { x: dx / l, y: dy / l };
              }
            } else {
              const last = sp.anchors[sp.anchors.length - 1];
              if (last.inHandle) {
                hasCurve = true;
                const ihW = localToWorld(obj, last.inHandle);
                const dx = worldPt.x - ihW.x, dy = worldPt.y - ihW.y;
                const l = Math.hypot(dx, dy) || 1;
                tangent = { x: dx / l, y: dy / l };
              } else if (sp.anchors.length > 1) {
                const prevW = localToWorld(obj, sp.anchors[sp.anchors.length - 2]);
                const dx = worldPt.x - prevW.x, dy = worldPt.y - prevW.y;
                const l = Math.hypot(dx, dy) || 1;
                tangent = { x: dx / l, y: dy / l };
              }
            }
          }

          drag = {
            kind: 'addEndpointDrag',
            baseDoc: doc,
            objId: obj.id,
            subIdx,
            endKind,
            startWorld: worldPt,
            currentWorld: worldPt,
            tangent,
            hasCurve,
            moved: false,
          };
        },

        onCornerHandlePointerDown: (e, _subIdx, _vtxIdx, cornerInfo) => {
          capturePointer(e);
          const selectedCornerIds = Array.from(resolveCornerIdSet(obj, state.selectedVertexIds));
          const clickedIsSelected = selectedCornerIds.includes(cornerInfo.cornerId);
          let targetCornerIds;
          if (clickedIsSelected && selectedCornerIds.length >= 1) {
            targetCornerIds = selectedCornerIds;
          } else if ((state.cornerMultiSelect || e.shiftKey) && selectedCornerIds.length > 0) {
            targetCornerIds = Array.from(new Set([...selectedCornerIds, cornerInfo.cornerId]));
            const nextSel = getSelectedCornerAnchorIds(obj, targetCornerIds);
            callbacks.onSelectVertices(nextSel);
          } else {
            targetCornerIds = [cornerInfo.cornerId];
            callbacks.onSelectVertices(cornerInfo.anchorIds || [cornerInfo.cornerId]);
          }

          const startRadius = cornerInfo.initialRadius || 0;
          cornerDragInfo = {
            anchorWorld: cornerInfo.originWorld,
            radius: startRadius,
            count: targetCornerIds.length,
          };
          drag = {
            kind: 'cornerRoundDrag',
            baseDoc: doc,
            origObj: cloneDeep(obj),
            targetCornerIds,
            cornerInfo,
            startWorld: clientToWorld(e.clientX, e.clientY),
            startRadius,
            lastRadius: startRadius,
            liveSelIds: state.selectedVertexIds,
          };
        },

        onCornerRevertPointerDown: (e, corner) => {
          e.stopPropagation();
          const next = cloneDeep(doc);
          const target = next.objects[obj.id];
          if (!target || target.kind !== 'path') return;
          const prevSel = new Set(state.selectedVertexIds);
          const cornerAnchors = new Set(corner.anchorIds || [corner.cornerId]);
          const wasCornerSel = prevSel.has(corner.cornerId) || (corner.anchorIds || []).some((id) => prevSel.has(id));
          const updated = revertCornersToOriginal(target, [corner.cornerId]);
          next.objects[obj.id] = updated;
          callbacks.onCommitDoc(next, 'Reverter canto para vértice original');

          cornerAnchors.forEach((id) => prevSel.delete(id));
          if (wasCornerSel) prevSel.add(corner.cornerId);
          const nextSel = Array.from(prevSel);
          callbacks.onSelectVertices(nextSel);
          callbacks.onActiveVertexChange?.(nextSel[0] || corner.cornerId);
          callbacks.onNotify?.('Canto revertido ao vértice original.', 'info');
        },
      });
    };

    if (state.activeTool === 'direct' && state.selectedIds.length === 1) {
      const obj = getEffectiveObj(state.selectedIds[0], doc);
      if (obj?.kind === 'path') renderPathNodeEditing(obj);
      return;
    }

    if (state.activeTool === 'lasso') {
      if (state.selectedIds.length === 1) {
        const obj = getEffectiveObj(state.selectedIds[0], doc);
        const wantNodeOverlay =
          obj?.kind === 'path' &&
          (state.selectedVertexIds.length > 0 ||
            state.selectedSegmentKeys.length > 0 ||
            state.lassoConfig?.targetMode === 'vertices' ||
            state.lassoConfig?.targetMode === 'segments');
        if (wantNodeOverlay) {
          renderPathNodeEditing(obj);
          return;
        }
      }
      renderTransformHandlesForIds(state.selectedIds, { isCutterDrag: false, accentColor: '#8B5CF6' });
      return;
    }
  }

  function renderKnifeOverlay(zoom) {
    const kg = svgEl('g', { 'pointer-events': 'none' });
    const showPreview = state.knifeConfig?.showPreview !== false;

    if (showPreview && knifeLastAnalysis) {
      // 1. Highlight affected object outlines
      knifeLastAnalysis.affectedObjectIds.forEach((oid) => {
        const obj = state.doc.objects[oid];
        if (!obj) return;
        const tr = computeObjectTransformString(obj);
        if (obj.kind === 'text') {
          kg.appendChild(svgEl('rect', {
            x: 0,
            y: 0,
            width: Math.max(1, obj.transform?.width || 1),
            height: Math.max(1, obj.transform?.height || 1),
            rx: 2 / zoom,
            transform: tr,
            fill: 'rgba(245, 158, 11, 0.08)',
            stroke: '#F59E0B',
            'stroke-width': 1.4 / zoom,
            'stroke-dasharray': `${5 / zoom} ${3 / zoom}`,
          }));
          return;
        }
        const d = pathObjectToSvgPath(obj);
        if (d) {
          kg.appendChild(svgEl('path', {
            d,
            transform: tr,
            fill: 'rgba(245, 158, 11, 0.08)',
            stroke: '#F59E0B',
            'stroke-width': 1.4 / zoom,
            'stroke-dasharray': `${5 / zoom} ${3 / zoom}`,
          }));
        }
      });

      // 2. Highlight preview split pieces subtly
      knifeLastAnalysis.previewObjects.forEach((po) => {
        if (po.kind === 'text') {
          kg.appendChild(svgEl('rect', {
            x: 0,
            y: 0,
            width: Math.max(1, po.transform?.width || 1),
            height: Math.max(1, po.transform?.height || 1),
            rx: 2 / zoom,
            transform: computeObjectTransformString(po),
            fill: 'rgba(34, 197, 94, 0.10)',
            stroke: '#22C55E',
            'stroke-width': 1.3 / zoom,
            'stroke-dasharray': `${4 / zoom} ${3 / zoom}`,
            opacity: 0.95,
          }));
          return;
        }
        const d = pathObjectToSvgPath(po);
        if (!d) return;
        kg.appendChild(svgEl('path', {
          d,
          transform: computeObjectTransformString(po),
          fill: 'rgba(34, 197, 94, 0.08)',
          stroke: '#22C55E',
          'stroke-width': 1.2 / zoom,
          'stroke-dasharray': `${4 / zoom} ${3 / zoom}`,
          opacity: 0.9,
        }));
      });

      // 3. Highlight affected segments in cyan
      knifeLastAnalysis.affectedSegments.forEach((seg) => {
        const d = seg.isCurved
          ? `M ${seg.p0.x} ${seg.p0.y} C ${seg.p1.x} ${seg.p1.y}, ${seg.p2.x} ${seg.p2.y}, ${seg.p3.x} ${seg.p3.y}`
          : `M ${seg.p0.x} ${seg.p0.y} L ${seg.p3.x} ${seg.p3.y}`;
        kg.appendChild(svgEl('path', {
          d,
          fill: 'none',
          stroke: '#38BDF8',
          'stroke-width': 2.8 / zoom,
          'stroke-linecap': 'round',
          opacity: 0.9,
        }));
      });
    }

    // 4. Staged knife strokes
    knifeStagedStrokes.forEach((stroke) => {
      if (stroke.length < 2) return;
      kg.appendChild(svgEl('polyline', {
        points: stroke.map((p) => `${p.x},${p.y}`).join(' '),
        fill: 'none',
        stroke: '#FB7185',
        'stroke-width': 2.2 / zoom,
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
      }));
    });

    // 5. Active knife stroke / rubber band
    if (knifeActiveStroke.length >= 2) {
      kg.appendChild(svgEl('polyline', {
        points: knifeActiveStroke.map((p) => `${p.x},${p.y}`).join(' '),
        fill: 'none',
        stroke: 'rgba(244, 63, 94, 0.35)',
        'stroke-width': 6 / zoom,
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
      }));
      kg.appendChild(svgEl('polyline', {
        points: knifeActiveStroke.map((p) => `${p.x},${p.y}`).join(' '),
        fill: 'none',
        stroke: '#F43F5E',
        'stroke-width': 2 / zoom,
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
      }));
    }

    if (state.knifeConfig?.drawMode === 'multipoint' && knifeActiveStroke.length >= 1) {
      const last = knifeActiveStroke[knifeActiveStroke.length - 1];
      if (knifeCursorWorld) {
        kg.appendChild(svgEl('line', {
          x1: last.x,
          y1: last.y,
          x2: knifeCursorWorld.x,
          y2: knifeCursorWorld.y,
          stroke: '#FB7185',
          'stroke-width': 1.6 / zoom,
          'stroke-dasharray': `${5 / zoom} ${4 / zoom}`,
        }));
      }
      knifeActiveStroke.forEach((p, idx) => {
        kg.appendChild(svgEl('circle', {
          cx: p.x,
          cy: p.y,
          r: (idx === 0 ? 5 : 4) / zoom,
          fill: '#FFFFFF',
          stroke: '#F43F5E',
          'stroke-width': 1.6 / zoom,
        }));
      });
    }

    // 6. Exact intersection cut vertex markers
    if (showPreview && knifeLastAnalysis) {
      const r = (state.isTouchLayout ? 6 : 4.5) / zoom;
      knifeLastAnalysis.intersections.forEach((pt) => {
        kg.appendChild(svgEl('circle', {
          cx: pt.x,
          cy: pt.y,
          r: r * 1.45,
          fill: 'rgba(244, 63, 94, 0.24)',
        }));
        kg.appendChild(svgEl('circle', {
          cx: pt.x,
          cy: pt.y,
          r,
          fill: '#FFFFFF',
          stroke: '#EF4444',
          'stroke-width': 1.8 / zoom,
        }));
      });
    }

    previewG.appendChild(kg);
  }

  function renderPreviewAndOverlays() {
    previewG.innerHTML = '';
    const zoom = state.zoom;

    if (drag.kind === 'dragGuide') {
      previewG.appendChild(svgEl('line', {
        x1: drag.orientation === 'vertical' ? drag.pos : -5000,
        y1: drag.orientation === 'horizontal' ? drag.pos : -5000,
        x2: drag.orientation === 'vertical' ? drag.pos : 5000,
        y2: drag.orientation === 'horizontal' ? drag.pos : 5000,
        stroke: '#38BDF8',
        'stroke-width': 1.5 / zoom,
      }));
    }

    if (drag.kind === 'marquee' || drag.kind === 'eyedropperArea' || drag.kind === 'zoomMarquee') {
      const isArea = drag.kind === 'eyedropperArea';
      const isZoomBox = drag.kind === 'zoomMarquee';
      previewG.appendChild(svgEl('rect', {
        x: Math.min(drag.startWorld.x, drag.currentWorld.x),
        y: Math.min(drag.startWorld.y, drag.currentWorld.y),
        width: Math.abs(drag.currentWorld.x - drag.startWorld.x),
        height: Math.abs(drag.currentWorld.y - drag.startWorld.y),
        fill: isArea
          ? 'rgba(56, 189, 248, 0.14)'
          : isZoomBox
          ? 'rgba(34, 211, 238, 0.14)'
          : 'rgba(139,92,246,0.14)',
        stroke: isArea || isZoomBox ? '#22D3EE' : '#8B5CF6',
        'stroke-width': 1.4 / zoom,
        'stroke-dasharray': `${4 / zoom} ${3 / zoom}`,
      }));
    }

    if (drag.kind === 'lasso' && drag.points.length > 1) {
      const lg = svgEl('g', { 'pointer-events': 'none' });
      const op = drag.shiftKey ? 'add' : drag.altKey ? 'subtract' : (state.lassoConfig?.op || 'replace');
      const strokeCol = op === 'add' ? '#22C55E' : op === 'subtract' ? '#F43F5E' : '#A78BFA';
      const fillCol = op === 'add' ? 'rgba(34, 197, 94, 0.14)' : op === 'subtract' ? 'rgba(244, 63, 94, 0.14)' : 'rgba(139, 92, 246, 0.14)';

      // Live candidate highlights
      if (lassoLiveAnalysis && state.doc) {
        if (lassoLiveAnalysis.resolvedMode === 'objects') {
          lassoLiveAnalysis.rawHitObjectIds.forEach((oid) => {
            const o = state.doc.objects[oid];
            if (!o) return;
            const d = pathObjectToSvgPath(o);
            if (d) {
              lg.appendChild(svgEl('path', {
                d,
                transform: computeObjectTransformString(o),
                fill: 'none',
                stroke: strokeCol,
                'stroke-width': 2.2 / zoom,
                'stroke-dasharray': `${4 / zoom} ${2.5 / zoom}`,
                opacity: 0.9,
              }));
            } else {
              const b = getObjectBBox(o);
              lg.appendChild(svgEl('rect', {
                x: b.x,
                y: b.y,
                width: b.width,
                height: b.height,
                transform: o.transform.rotation
                  ? `rotate(${o.transform.rotation} ${b.x + b.width * (o.transform.pivotX ?? 0.5)} ${b.y + b.height * (o.transform.pivotY ?? 0.5)})`
                  : undefined,
                fill: 'none',
                stroke: strokeCol,
                'stroke-width': 2 / zoom,
                'stroke-dasharray': `${4 / zoom} ${2.5 / zoom}`,
                opacity: 0.9,
              }));
            }
          });
        } else if (lassoLiveAnalysis.resolvedMode === 'vertices' && lassoLiveAnalysis.targetObjId) {
          const targetObj = state.doc.objects[lassoLiveAnalysis.targetObjId];
          if (targetObj?.kind === 'path') {
            const hitSet = new Set(lassoLiveAnalysis.rawHitVertexIds);
            getSubpaths(targetObj).forEach((sp) => {
              sp.anchors.forEach((a) => {
                if (!hitSet.has(a.id)) return;
                const wp = localToWorld(targetObj, a);
                lg.appendChild(svgEl('circle', {
                  cx: wp.x,
                  cy: wp.y,
                  r: 7 / zoom,
                  fill: fillCol,
                  stroke: strokeCol,
                  'stroke-width': 2 / zoom,
                }));
              });
            });
          }
        } else if (lassoLiveAnalysis.resolvedMode === 'segments' && lassoLiveAnalysis.targetObjId) {
          const targetObj = state.doc.objects[lassoLiveAnalysis.targetObjId];
          if (targetObj?.kind === 'path') {
            const subs = getSubpaths(targetObj);
            lassoLiveAnalysis.rawHitSegmentKeys.forEach((sk) => {
              const [subIdxStr, segIdxStr] = sk.split(':');
              const sp = subs[Number(subIdxStr)];
              if (!sp) return;
              const segIdx = Number(segIdxStr);
              const n = sp.anchors.length;
              const a = sp.anchors[segIdx];
              const b = sp.anchors[(segIdx + 1) % n];
              if (!a || !b) return;
              const p0 = localToWorld(targetObj, a);
              const p3 = localToWorld(targetObj, b);
              const p1 = a.outHandle ? localToWorld(targetObj, a.outHandle) : p0;
              const p2 = b.inHandle ? localToWorld(targetObj, b.inHandle) : p3;
              const d = a.outHandle || b.inHandle
                ? `M ${p0.x} ${p0.y} C ${p1.x} ${p1.y}, ${p2.x} ${p2.y}, ${p3.x} ${p3.y}`
                : `M ${p0.x} ${p0.y} L ${p3.x} ${p3.y}`;
              lg.appendChild(svgEl('path', {
                d,
                fill: 'none',
                stroke: strokeCol,
                'stroke-width': 4.5 / zoom,
                'stroke-linecap': 'round',
                opacity: 0.8,
              }));
            });
          }
        }
      }

      if (drag.points.length >= 3) {
        lg.appendChild(svgEl('polygon', {
          points: drag.points.map((p) => `${p.x},${p.y}`).join(' '),
          fill: fillCol,
          stroke: 'none',
        }));
      }

      lg.appendChild(svgEl('polyline', {
        points: drag.points.map((p) => `${p.x},${p.y}`).join(' '),
        fill: 'none',
        stroke: strokeCol,
        'stroke-width': 1.7 / zoom,
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
        'stroke-dasharray': `${5 / zoom} ${3 / zoom}`,
      }));

      const firstPt = drag.points[0];
      const lastPt = drag.points[drag.points.length - 1];
      if (drag.points.length >= 2) {
        lg.appendChild(svgEl('line', {
          x1: lastPt.x,
          y1: lastPt.y,
          x2: firstPt.x,
          y2: firstPt.y,
          stroke: strokeCol,
          'stroke-width': 1.2 / zoom,
          'stroke-dasharray': `${3 / zoom} ${3 / zoom}`,
          opacity: 0.65,
        }));
      }

      // Live floating counter pill near cursor
      let badgeText = op === 'add' ? '+ Add' : op === 'subtract' ? '− Sub' : 'Laço';
      if (lassoLiveAnalysis) {
        if (lassoLiveAnalysis.resolvedMode === 'vertices') {
          badgeText = `${lassoLiveAnalysis.rawHitVertexIds.length} nós`;
        } else if (lassoLiveAnalysis.resolvedMode === 'segments') {
          badgeText = `${lassoLiveAnalysis.rawHitSegmentKeys.length} segs`;
        } else {
          badgeText = `${lassoLiveAnalysis.rawHitObjectIds.length} obj`;
        }
        if (op === 'add') badgeText = `+ ${badgeText}`;
        else if (op === 'subtract') badgeText = `− ${badgeText}`;
      }

      const bw = Math.max(46, badgeText.length * 6.5 + 14) / zoom;
      const bh = 18 / zoom;
      const bx = lastPt.x + 12 / zoom;
      const by = lastPt.y + 12 / zoom;
      lg.appendChild(svgEl('rect', {
        x: bx,
        y: by,
        width: bw,
        height: bh,
        rx: 5 / zoom,
        fill: 'rgba(15, 17, 23, 0.9)',
        stroke: strokeCol,
        'stroke-width': 1 / zoom,
      }));
      lg.appendChild(svgEl('text', {
        x: bx + bw / 2,
        y: by + bh * 0.7,
        'text-anchor': 'middle',
        'font-size': 10 / zoom,
        'font-weight': 700,
        fill: '#F8FAFC',
      }, badgeText));

      previewG.appendChild(lg);
    }

    if (drag.kind === 'moveArtboard' && drag.altDuplicate && drag.currentRect) {
      const r = drag.currentRect;
      previewG.appendChild(svgEl('rect', {
        x: r.x,
        y: r.y,
        width: r.width,
        height: r.height,
        fill: 'rgba(139, 92, 246, 0.14)',
        stroke: '#C4B5FD',
        'stroke-width': 2 / zoom,
        'stroke-dasharray': `${7 / zoom} ${4 / zoom}`,
        'pointer-events': 'none',
      }));
    }

    if (drag.kind === 'drawShape' || drag.kind === 'drawArtboard') {
      if (drag.kind === 'drawShape' && drag.shapeKind === 'line') {
        previewG.appendChild(svgEl('line', {
          x1: drag.startWorld.x,
          y1: drag.startWorld.y,
          x2: drag.currentWorld.x,
          y2: drag.currentWorld.y,
          stroke: '#A78BFA',
          'stroke-width': 2 / zoom,
          'stroke-linecap': 'round',
        }));
      } else {
        const sx = drag.startWorld.x;
        const sy = drag.startWorld.y;
        const cx = drag.currentWorld.x;
        const cy = drag.currentWorld.y;
        let px = Math.min(sx, cx);
        let py = Math.min(sy, cy);
        let pw = Math.abs(cx - sx);
        let ph = Math.abs(cy - sy);
        if (drag.kind === 'drawArtboard' && drag.altKey) {
          pw *= 2;
          ph *= 2;
        }
        if ((drag.kind === 'drawShape' && (drag.shapeKind === 'circle' || drag.shiftKey)) || (drag.kind === 'drawArtboard' && drag.shiftKey)) {
          const size = Math.max(pw, ph);
          pw = size;
          ph = size;
        }
        if (drag.kind === 'drawArtboard' && drag.altKey) {
          px = sx - pw * 0.5;
          py = sy - ph * 0.5;
        } else {
          px = cx < sx ? sx - pw : sx;
          py = cy < sy ? sy - ph : sy;
        }
        if (drag.kind === 'drawShape' && (drag.shapeKind === 'ellipse' || drag.shapeKind === 'circle')) {
          previewG.appendChild(svgEl('ellipse', {
            cx: px + pw / 2,
            cy: py + ph / 2,
            rx: pw / 2,
            ry: ph / 2,
            fill: 'rgba(139,92,246,0.18)',
            stroke: '#A78BFA',
            'stroke-width': 1.5 / zoom,
          }));
        } else {
          previewG.appendChild(svgEl('rect', {
            x: px,
            y: py,
            width: pw,
            height: ph,
            fill: drag.kind === 'drawArtboard' ? 'rgba(139,92,246,0.14)' : 'rgba(139,92,246,0.18)',
            stroke: '#A78BFA',
            'stroke-width': (drag.kind === 'drawArtboard' ? 2 : 1.5) / zoom,
            'stroke-dasharray': drag.kind === 'drawArtboard' ? `${6 / zoom} ${4 / zoom}` : undefined,
          }));
          if (drag.kind === 'drawArtboard' && (pw >= 16 || ph >= 16)) {
            const labelText = `Nova Prancheta · ${Math.round(pw)} × ${Math.round(ph)}`;
            const bFs = 11 / zoom;
            const bw = Math.max(120 / zoom, labelText.length * (bFs * 0.62) + 18 / zoom);
            const bh = 22 / zoom;
            const bx = px + pw * 0.5 - bw * 0.5;
            const by = py + ph + 10 / zoom;
            previewG.appendChild(svgEl('rect', {
              x: bx, y: by, width: bw, height: bh,
              rx: 5 / zoom,
              fill: 'rgba(15, 23, 42, 0.92)',
              stroke: '#8B5CF6',
              'stroke-width': 1 / zoom,
              'pointer-events': 'none',
            }));
            previewG.appendChild(svgEl('text', {
              x: bx + bw * 0.5, y: by + bh * 0.69,
              'text-anchor': 'middle',
              'font-size': bFs,
              'font-weight': 600,
              'font-family': 'var(--font-mono, monospace)',
              fill: '#F8FAFC',
              'pointer-events': 'none',
            }, labelText));
          }
        }
      }
      // Real-time mirrored shape preview while drawing in active Symmetry Mode
      if (drag.kind === 'drawShape' && isLiveSymmetryDrawingActive(state.doc)) {
        const axis = getActiveSymmetryAxis(state.doc);
        const mG = svgEl('g', {
          transform: getSymmetryReflectionSvgTransform(axis),
          opacity: 0.85,
          'pointer-events': 'none',
        });
        if (drag.shapeKind === 'line') {
          mG.appendChild(svgEl('line', {
            x1: drag.startWorld.x,
            y1: drag.startWorld.y,
            x2: drag.currentWorld.x,
            y2: drag.currentWorld.y,
            stroke: '#38BDF8',
            'stroke-width': 2 / zoom,
            'stroke-linecap': 'round',
          }));
        } else {
          const sx = drag.startWorld.x;
          const sy = drag.startWorld.y;
          const cx = drag.currentWorld.x;
          const cy = drag.currentWorld.y;
          let pw = Math.abs(cx - sx);
          let ph = Math.abs(cy - sy);
          if (drag.shapeKind === 'circle' || drag.shiftKey) {
            const sz = Math.max(pw, ph);
            pw = sz; ph = sz;
          }
          const px = cx < sx ? sx - pw : sx;
          const py = cy < sy ? sy - ph : sy;
          if (drag.shapeKind === 'ellipse' || drag.shapeKind === 'circle') {
            mG.appendChild(svgEl('ellipse', {
              cx: px + pw / 2, cy: py + ph / 2, rx: pw / 2, ry: ph / 2,
              fill: 'rgba(56,189,248,0.18)', stroke: '#38BDF8', 'stroke-width': 1.5 / zoom,
            }));
          } else {
            mG.appendChild(svgEl('rect', {
              x: px, y: py, width: pw, height: ph,
              fill: 'rgba(56,189,248,0.18)', stroke: '#38BDF8', 'stroke-width': 1.5 / zoom,
            }));
          }
        }
        previewG.appendChild(mG);
      }
    }

    if (state.activeTool === 'pencil') {
      const pBg = svgEl('g', { 'pointer-events': 'none', 'data-brush-overlay': 'true' });
      const drawCalligraphyReticle = (cx, cy, cfg, strokeCol = '#38BDF8', fillOpacity = 0.16) => {
        const rx = Math.max(2, Number(cfg.calligraphyWidth) || 26) * 0.5;
        const ry = rx * clamp((Number(cfg.calligraphyRoundness) || 24) / 100, 0.08, 1);
        const ang = Number(cfg.calligraphyAngle) || 0;
        pBg.appendChild(
          svgEl('ellipse', {
            cx,
            cy,
            rx,
            ry,
            transform: `rotate(${ang} ${cx} ${cy})`,
            fill: cfg.color || '#A78BFA',
            'fill-opacity': fillOpacity,
            stroke: strokeCol,
            'stroke-width': 1.35 / zoom,
          })
        );
      };

      if (drag.kind === 'pencil' && drag.session) {
        const gs = drag.session.getGuideState(zoom);
        const cfg = gs.cfg;
        const brushColor = cfg.color || '#A78BFA';

        // 1. Live stroke / silhouette preview
        if (gs.mode === 'calligraphy') {
          if (gs.strokePoints.length >= 1) {
            const liveCalAnchors = buildCalligraphyOutlineAnchors(gs.strokePoints, cfg);
            const liveD = anchorsToSvgPath(liveCalAnchors, true);
            if (liveD) {
              pBg.appendChild(
                svgEl('path', {
                  d: liveD,
                  fill: brushColor,
                  'fill-opacity': 0.78,
                  stroke: brushColor,
                  'stroke-width': 1 / zoom,
                })
              );
            }
          }
          if (gs.strokePoints.length > 1) {
            pBg.appendChild(
              svgEl('polyline', {
                points: gs.strokePoints.map((p) => `${p.x},${p.y}`).join(' '),
                fill: 'none',
                stroke: '#FFFFFF',
                'stroke-width': 1 / zoom,
                opacity: 0.35,
              })
            );
          }
        } else if (gs.mode === 'bristle') {
          const liveSubs = buildBristleSubpaths(gs.bristles, cfg);
          if (liveSubs.length > 0) {
            pBg.appendChild(
              svgEl('path', {
                d: subpathsToSvgPath(liveSubs),
                fill: brushColor,
                'fill-opacity': 0.84,
              })
            );
          } else {
            gs.bristles.forEach((b) => {
              if (b.points.length > 1) {
                pBg.appendChild(
                  svgEl('polyline', {
                    points: b.points.map((p) => `${p.x},${p.y}`).join(' '),
                    fill: 'none',
                    stroke: brushColor,
                    'stroke-width': 1.5 / zoom,
                    'stroke-linecap': 'round',
                    opacity: 0.8,
                  })
                );
              }
            });
          }
        } else if (gs.strokePoints.length > 1) {
          pBg.appendChild(
            svgEl('polyline', {
              points: gs.strokePoints.map((p) => `${p.x},${p.y}`).join(' '),
              fill: 'none',
              stroke: brushColor,
              'stroke-width': Math.max(0.8, Number(cfg.strokeWidth) || 3),
              'stroke-linecap': 'round',
              'stroke-linejoin': 'round',
              opacity: 0.9,
            })
          );
        }

        // Real-time mirrored stroke preview for ALL brush/pencil modes in active Symmetry Mode
        if (isLiveSymmetryDrawingActive(state.doc)) {
          const axis = getActiveSymmetryAxis(state.doc);
          const mStrokeG = svgEl('g', {
            transform: getSymmetryReflectionSvgTransform(axis),
            opacity: 0.88,
            'pointer-events': 'none',
          });
          if (gs.mode === 'calligraphy' && gs.strokePoints.length >= 1) {
            const liveCalAnchors = buildCalligraphyOutlineAnchors(gs.strokePoints, cfg);
            const liveD = anchorsToSvgPath(liveCalAnchors, true);
            if (liveD) {
              mStrokeG.appendChild(svgEl('path', {
                d: liveD, fill: brushColor, 'fill-opacity': 0.72, stroke: '#38BDF8', 'stroke-width': 0.9 / zoom,
              }));
            }
          } else if (gs.mode === 'bristle') {
            const liveSubs = buildBristleSubpaths(gs.bristles, cfg);
            if (liveSubs.length > 0) {
              mStrokeG.appendChild(svgEl('path', {
                d: subpathsToSvgPath(liveSubs), fill: brushColor, 'fill-opacity': 0.78,
              }));
            } else {
              gs.bristles.forEach((b) => {
                if (b.points.length > 1) {
                  mStrokeG.appendChild(svgEl('polyline', {
                    points: b.points.map((p) => `${p.x},${p.y}`).join(' '),
                    fill: 'none', stroke: brushColor, 'stroke-width': 1.5 / zoom, 'stroke-linecap': 'round', opacity: 0.78,
                  }));
                }
              });
            }
          } else if (gs.strokePoints.length > 1) {
            mStrokeG.appendChild(svgEl('polyline', {
              points: gs.strokePoints.map((p) => `${p.x},${p.y}`).join(' '),
              fill: 'none',
              stroke: brushColor,
              'stroke-width': Math.max(0.8, Number(cfg.strokeWidth) || 3),
              'stroke-linecap': 'round',
              'stroke-linejoin': 'round',
              opacity: 0.85,
            }));
          }
          if (mStrokeG.childNodes.length > 0) {
            pBg.appendChild(mStrokeG);
          }
        }

        // 2. Live tool mechanism guides (circle, tether, rope cord, nib reticle, bristles)
        if (gs.mode === 'stabilizer') {
          pBg.appendChild(
            svgEl('circle', {
              cx: gs.pointer.x,
              cy: gs.pointer.y,
              r: gs.radiusWorld,
              fill: 'rgba(56,189,248,0.06)',
              stroke: '#38BDF8',
              'stroke-width': 1.35 / zoom,
              'stroke-dasharray': `${5 / zoom} ${3.5 / zoom}`,
            })
          );
          pBg.appendChild(
            svgEl('line', {
              x1: gs.nib.x,
              y1: gs.nib.y,
              x2: gs.pointer.x,
              y2: gs.pointer.y,
              stroke: '#38BDF8',
              'stroke-width': 1.4 / zoom,
              'stroke-dasharray': `${3 / zoom} ${3 / zoom}`,
            })
          );
          pBg.appendChild(svgEl('circle', { cx: gs.pointer.x, cy: gs.pointer.y, r: 3 / zoom, fill: '#FFFFFF', stroke: '#38BDF8', 'stroke-width': 1.2 / zoom }));
          pBg.appendChild(svgEl('circle', { cx: gs.nib.x, cy: gs.nib.y, r: 4 / zoom, fill: brushColor, stroke: '#FFFFFF', 'stroke-width': 1.3 / zoom }));
        } else if (gs.mode === 'streamline') {
          pBg.appendChild(
            svgEl('line', {
              x1: gs.nib.x,
              y1: gs.nib.y,
              x2: gs.pointer.x,
              y2: gs.pointer.y,
              stroke: '#A78BFA',
              'stroke-width': 1.5 / zoom,
              'stroke-dasharray': `${4 / zoom} ${3 / zoom}`,
            })
          );
          pBg.appendChild(svgEl('circle', { cx: gs.pointer.x, cy: gs.pointer.y, r: 4.5 / zoom, fill: 'none', stroke: '#A78BFA', 'stroke-width': 1.3 / zoom }));
          pBg.appendChild(svgEl('circle', { cx: gs.nib.x, cy: gs.nib.y, r: 3.5 / zoom, fill: brushColor, stroke: '#FFFFFF', 'stroke-width': 1.2 / zoom }));
        } else if (gs.mode === 'rope') {
          // Rope slack boundary centered at anchor nib + taut cord to pointer
          pBg.appendChild(
            svgEl('circle', {
              cx: gs.nib.x,
              cy: gs.nib.y,
              r: gs.radiusWorld,
              fill: 'rgba(245,158,11,0.05)',
              stroke: '#F59E0B',
              'stroke-width': 1.2 / zoom,
              'stroke-dasharray': `${4 / zoom} ${4 / zoom}`,
              opacity: 0.72,
            })
          );
          pBg.appendChild(
            svgEl('line', {
              x1: gs.nib.x,
              y1: gs.nib.y,
              x2: gs.pointer.x,
              y2: gs.pointer.y,
              stroke: '#F59E0B',
              'stroke-width': 2 / zoom,
              'stroke-linecap': 'round',
            })
          );
          pBg.appendChild(svgEl('circle', { cx: gs.pointer.x, cy: gs.pointer.y, r: 4 / zoom, fill: '#FFFFFF', stroke: '#F59E0B', 'stroke-width': 1.4 / zoom }));
          pBg.appendChild(svgEl('circle', { cx: gs.nib.x, cy: gs.nib.y, r: 4.2 / zoom, fill: brushColor, stroke: '#FFFFFF', 'stroke-width': 1.4 / zoom }));
        } else if (gs.mode === 'calligraphy') {
          pBg.appendChild(
            svgEl('line', {
              x1: gs.nib.x,
              y1: gs.nib.y,
              x2: gs.pointer.x,
              y2: gs.pointer.y,
              stroke: '#38BDF8',
              'stroke-width': 1.2 / zoom,
              'stroke-dasharray': `${3 / zoom} ${3 / zoom}`,
              opacity: 0.7,
            })
          );
          drawCalligraphyReticle(gs.nib.x, gs.nib.y, cfg, '#FFFFFF', 0.28);
        } else if (gs.mode === 'bristle') {
          pBg.appendChild(
            svgEl('circle', {
              cx: gs.nib.x,
              cy: gs.nib.y,
              r: gs.radiusWorld,
              fill: 'none',
              stroke: '#38BDF8',
              'stroke-width': 1.1 / zoom,
              'stroke-dasharray': `${3 / zoom} ${3 / zoom}`,
              opacity: 0.65,
            })
          );
          gs.bristles.forEach((b) => {
            pBg.appendChild(
              svgEl('circle', {
                cx: b.x,
                cy: b.y,
                r: 2.2 / zoom,
                fill: '#FFFFFF',
                stroke: brushColor,
                'stroke-width': 1 / zoom,
              })
            );
          });
        }
      } else if (drag.kind === 'none' && pencilCursorWorld && state.doc) {
        // Subtle idle cursor reticle showing active brush geometry before mousedown
        const brushMode = state.doc.pencilBrushMode || 'free';
        const cfg = resolveBrushConfig(state.doc);
        if (brushMode === 'stabilizer') {
          const rW = Math.max(4, Number(cfg.stabilizerRadius) || 24) / zoom;
          pBg.appendChild(
            svgEl('circle', {
              cx: pencilCursorWorld.x,
              cy: pencilCursorWorld.y,
              r: rW,
              fill: 'none',
              stroke: '#38BDF8',
              'stroke-width': 1.2 / zoom,
              'stroke-dasharray': `${4 / zoom} ${3.5 / zoom}`,
              opacity: 0.7,
            })
          );
          pBg.appendChild(svgEl('circle', { cx: pencilCursorWorld.x, cy: pencilCursorWorld.y, r: 2.5 / zoom, fill: '#38BDF8', opacity: 0.85 }));
        } else if (brushMode === 'rope') {
          const rW = Math.max(4, Number(cfg.ropeLength) || 36) / zoom;
          pBg.appendChild(
            svgEl('circle', {
              cx: pencilCursorWorld.x,
              cy: pencilCursorWorld.y,
              r: rW,
              fill: 'none',
              stroke: '#F59E0B',
              'stroke-width': 1.2 / zoom,
              'stroke-dasharray': `${4 / zoom} ${4 / zoom}`,
              opacity: 0.6,
            })
          );
          pBg.appendChild(svgEl('circle', { cx: pencilCursorWorld.x, cy: pencilCursorWorld.y, r: 3 / zoom, fill: '#F59E0B', opacity: 0.85 }));
        } else if (brushMode === 'streamline') {
          pBg.appendChild(
            svgEl('circle', {
              cx: pencilCursorWorld.x,
              cy: pencilCursorWorld.y,
              r: 8 / zoom,
              fill: 'none',
              stroke: '#A78BFA',
              'stroke-width': 1.2 / zoom,
              opacity: 0.75,
            })
          );
          pBg.appendChild(svgEl('circle', { cx: pencilCursorWorld.x, cy: pencilCursorWorld.y, r: 2.5 / zoom, fill: cfg.color || '#A78BFA' }));
        } else if (brushMode === 'bristle') {
          const rW = Math.max(2, Number(cfg.bristleWidth) || 20) * 0.5;
          pBg.appendChild(
            svgEl('circle', {
              cx: pencilCursorWorld.x,
              cy: pencilCursorWorld.y,
              r: rW,
              fill: 'rgba(167,139,250,0.08)',
              stroke: cfg.color || '#A78BFA',
              'stroke-width': 1.2 / zoom,
              'stroke-dasharray': `${3 / zoom} ${3 / zoom}`,
              opacity: 0.75,
            })
          );
        } else if (brushMode === 'calligraphy') {
          drawCalligraphyReticle(pencilCursorWorld.x, pencilCursorWorld.y, cfg, '#38BDF8', 0.22);
        }
      }

      if (pBg.childNodes.length > 0) {
        previewG.appendChild(pBg);
      }
    }

    if (isPenToolActive() && state.doc) {
      const pCfg = resolvePenConfig(state.doc, state.activeTool);
      const previewStroke = pCfg.strokeColor || '#A78BFA';
      const previewWidth = pCfg.effectiveOutlineOnly || pCfg.isSegmentOnly
        ? Math.max(0.8, Number(pCfg.strokeWidth) || 3)
        : 2 / zoom;
      const pg = svgEl('g', { 'pointer-events': 'none', 'data-pen-overlay': 'true' });

      // Background hovered contour curve highlight when Adaptar Curvas is enabled
      if (pCfg.adaptToCurves && penHoverContourHit?.seg) {
        const hs = penHoverContourHit.seg;
        const hd = hs.isCurved
          ? `M ${hs.p0.x} ${hs.p0.y} C ${hs.p1.x} ${hs.p1.y}, ${hs.p2.x} ${hs.p2.y}, ${hs.p3.x} ${hs.p3.y}`
          : `M ${hs.p0.x} ${hs.p0.y} L ${hs.p3.x} ${hs.p3.y}`;
        pg.appendChild(
          svgEl('path', {
            d: hd,
            fill: 'none',
            stroke: '#38BDF8',
            'stroke-width': 3 / zoom,
            opacity: 0.45,
          })
        );
        pg.appendChild(
          svgEl('circle', {
            cx: penHoverContourHit.pt.x,
            cy: penHoverContourHit.pt.y,
            r: 4.5 / zoom,
            fill: '#38BDF8',
            stroke: '#FFFFFF',
            'stroke-width': 1.2 / zoom,
          })
        );
      }

      if (penAnchors.length >= 2) {
        pg.appendChild(
          svgEl('path', {
            d: anchorsToSvgPath(penAnchors, false),
            fill: 'none',
            stroke: previewStroke,
            'stroke-width': previewWidth,
            'stroke-linecap': pCfg.strokeCap || 'round',
            'stroke-linejoin': pCfg.strokeJoin || 'miter',
            opacity: 0.92,
          })
        );
      }

      if (penAnchors.length > 0 && penCursor) {
        const last = penAnchors[penAnchors.length - 1];
        const snapClose =
          penAnchors.length >= 3 &&
          pCfg.effectiveDrawMode !== 'singleSegment' &&
          Math.hypot(penCursor.x - penAnchors[0].x, penCursor.y - penAnchors[0].y) < 14 / zoom;

        // Check if active segment adapts to a background curve contour (single OR intersecting cross-contour)
        let liveTrace = null;
        let liveTraceClosedContour = false;
        let liveTargetPt = snapClose ? { x: penAnchors[0].x, y: penAnchors[0].y } : penCursor;
        if (pCfg.adaptToCurves && last._contourHit) {
          const targetHit = snapClose ? penAnchors[0]._contourHit : penHoverContourHit;
          if (targetHit) {
            const contours = getBackgroundContours(state.doc);
            liveTrace = traceContourBetweenHits(contours, last._contourHit, targetHit, {
              flipDirection: penFlipArc,
              prevTangent: last._exitTangent || last._contourHit?.tangent || null,
            });
            const contour = contours.find((c) => c.contourKey === targetHit.contourKey);
            liveTraceClosedContour = Boolean(contour?.closed && !liveTrace?.crossContour);
          }
        }

        if (liveTrace) {
          const tempAnchors = [
            { id: 'prev', x: last.x, y: last.y, inHandle: null, outHandle: liveTrace.startOutHandle, type: 'cusp' },
            ...liveTrace.middleAnchors,
            { id: 'next', x: liveTargetPt.x, y: liveTargetPt.y, inHandle: liveTrace.endInHandle, outHandle: null, type: 'cusp' },
          ];
          pg.appendChild(
            svgEl('path', {
              d: anchorsToSvgPath(tempAnchors, false),
              fill: 'none',
              stroke: snapClose ? '#22C55E' : '#38BDF8',
              'stroke-width': Math.max(1.6 / zoom, previewWidth * 0.9),
              'stroke-linecap': pCfg.strokeCap || 'round',
              'stroke-linejoin': pCfg.strokeJoin || 'miter',
              'data-pen-adapted-preview': 'true',
              opacity: 0.92,
            })
          );
          if (liveTrace.intersectionPt) {
            pg.appendChild(
              svgEl('circle', {
                cx: liveTrace.intersectionPt.x,
                cy: liveTrace.intersectionPt.y,
                r: 4.5 / zoom,
                fill: '#F59E0B',
                stroke: '#FFFFFF',
                'stroke-width': 1.2 / zoom,
              })
            );
          }
        } else if (penHoverVertexBridge && !pCfg.isSegmentOnly && penHoverVertexBridge.handles && penHoverVertexBridge.curvePreference >= 0.68) {
          const vb = penHoverVertexBridge;
          const vbAnchors = [
            { id: 'vA', x: last.x, y: last.y, inHandle: null, outHandle: vb.handles.outHandleA, type: 'cusp' },
            { id: 'vB', x: vb.pt.x, y: vb.pt.y, inHandle: vb.handles.inHandleB, outHandle: null, type: 'cusp' },
          ];
          pg.appendChild(
            svgEl('path', {
              d: anchorsToSvgPath(vbAnchors, false),
              fill: 'none',
              stroke: '#34D399',
              'stroke-width': Math.max(1.6 / zoom, previewWidth * 0.9),
              'stroke-dasharray': `${5 / zoom} ${3 / zoom}`,
              'data-pen-vertex-bridge': 'true',
              opacity: 0.95,
            })
          );
        } else {
          pg.appendChild(
            svgEl('line', {
              x1: last.x,
              y1: last.y,
              x2: penCursor.x,
              y2: penCursor.y,
              stroke: snapClose ? '#22C55E' : penHoverVertexBridge ? '#34D399' : previewStroke,
              'stroke-width': pCfg.isSegmentOnly ? Math.max(1.2 / zoom, previewWidth * 0.75) : 1.3 / zoom,
              'stroke-dasharray': pCfg.isSegmentOnly ? `${6 / zoom} ${3.5 / zoom}` : `${4 / zoom} ${4 / zoom}`,
              opacity: 0.85,
            })
          );
        }

        if (penHoverVertexBridge) {
          pg.appendChild(
            svgEl('circle', {
              cx: penHoverVertexBridge.pt.x,
              cy: penHoverVertexBridge.pt.y,
              r: 6.5 / zoom,
              fill: 'rgba(52, 211, 153, 0.22)',
              stroke: '#34D399',
              'stroke-width': 1.6 / zoom,
            })
          );
        }

        if (snapClose) {
          pg.appendChild(
            svgEl('circle', {
              cx: penAnchors[0].x,
              cy: penAnchors[0].y,
              r: 10 / zoom,
              fill: 'rgba(34, 197, 94, 0.16)',
              stroke: '#22C55E',
              'stroke-width': 1.5 / zoom,
            })
          );
        }

        if (pCfg.showMeasurements !== false && (pCfg.isSegmentOnly || liveTrace)) {
          const segDx = liveTargetPt.x - last.x;
          const segDy = liveTargetPt.y - last.y;
          const segLen = liveTrace ? liveTrace.arcLength : Math.hypot(segDx, segDy);
          if (segLen >= 8 / zoom) {
            const deg = Math.round(((Math.atan2(segDy, segDx) * 180) / Math.PI) * 10) / 10;
            const mx = (last.x + liveTargetPt.x) * 0.5;
            const my = (last.y + liveTargetPt.y) * 0.5 - 12 / zoom;
            const labelTxt = liveTrace
              ? `${Math.round(segLen)}px · ${liveTrace.crossContour ? 'Interseção' : 'Curva'}${liveTraceClosedContour ? ' (Tab)' : ''}`
              : penHoverVertexBridge
              ? `${Math.round(segLen)}px · Vértices`
              : `${Math.round(segLen)}px · ${deg}°`;
            const pillW = (labelTxt.length * 6.5 + 12) / zoom;
            const pillH = 18 / zoom;
            pg.appendChild(
              svgEl('rect', {
                x: mx - pillW / 2,
                y: my - pillH / 2,
                width: pillW,
                height: pillH,
                rx: 4 / zoom,
                fill: 'rgba(15, 23, 42, 0.88)',
                stroke: '#38BDF8',
                'stroke-width': 1 / zoom,
              })
            );
            pg.appendChild(
              svgEl(
                'text',
                {
                  x: mx,
                  y: my + 3.5 / zoom,
                  'text-anchor': 'middle',
                  fill: '#E2E8F0',
                  'font-size': 10 / zoom,
                  'font-family': 'monospace',
                },
                labelTxt
              )
            );
          }
        }
      }

      penAnchors.forEach((a, idx) => {
        if (!pCfg.isSegmentOnly) {
          if (a.outHandle) pg.appendChild(svgEl('line', { x1: a.x, y1: a.y, x2: a.outHandle.x, y2: a.outHandle.y, stroke: '#38BDF8', 'stroke-width': 1 / zoom }));
          if (a.inHandle) pg.appendChild(svgEl('line', { x1: a.x, y1: a.y, x2: a.inHandle.x, y2: a.inHandle.y, stroke: '#38BDF8', 'stroke-width': 1 / zoom }));
          pg.appendChild(svgEl('circle', { cx: a.x, cy: a.y, r: (idx === 0 ? 6 : 4.5) / zoom, fill: idx === 0 ? '#A78BFA' : '#FFFFFF', stroke: '#8B5CF6', 'stroke-width': 1.5 / zoom }));
        } else {
          const sz = (idx === 0 ? 8 : 6.5) / zoom;
          pg.appendChild(
            svgEl('rect', {
              x: a.x - sz * 0.5,
              y: a.y - sz * 0.5,
              width: sz,
              height: sz,
              fill: a._contourHit ? '#38BDF8' : idx === 0 ? '#38BDF8' : '#FFFFFF',
              stroke: previewStroke,
              'stroke-width': 1.5 / zoom,
            })
          );
        }
      });
      if (pg.childNodes.length > 0) {
        previewG.appendChild(pg);
        if (isLiveSymmetryDrawingActive(state.doc)) {
          const axis = getActiveSymmetryAxis(state.doc);
          const mPenG = pg.cloneNode(true);
          mPenG.setAttribute('transform', getSymmetryReflectionSvgTransform(axis));
          mPenG.setAttribute('opacity', '0.82');
          mPenG.setAttribute('pointer-events', 'none');
          previewG.appendChild(mPenG);
        }
      }
    }

    if (state.activeTool === 'knife') {
      renderKnifeOverlay(zoom);
    }

    if (state.activeTool === 'pathEraser' && pathEraserOverlay) {
      const eg = svgEl('g', { 'pointer-events': 'none' });
      const radius = Math.max(2, Number(pathEraserOverlay.radius) || 18);
      const isSoft = pathEraserOverlay.hardness === 'soft';
      const effRadius = isSoft ? radius * 1.1 : radius;
      const mode = pathEraserOverlay.mode || 'auto';
      const strokeColor = mode === 'segment' ? '#F59E0B' : '#F43F5E';
      const trailColor = mode === 'segment' ? 'rgba(245, 158, 11, 0.24)' : 'rgba(244, 63, 94, 0.22)';
      const outlineColor = mode === 'segment' ? '#F59E0B' : '#FB7185';

      // Highlight objects currently intersected by the eraser stroke
      (pathEraserOverlay.affectedIds || []).forEach((oid) => {
        const obj = state.doc.objects[oid];
        if (!obj) return;
        const d = pathObjectToSvgPath(obj);
        if (!d) return;
        eg.appendChild(svgEl('path', {
          d,
          transform: computeObjectTransformString(obj),
          fill: mode === 'segment' ? 'none' : 'rgba(244, 63, 94, 0.08)',
          stroke: outlineColor,
          'stroke-width': 1.8 / zoom,
          'stroke-dasharray': `${5 / zoom} ${3 / zoom}`,
          opacity: 0.92,
        }));
      });

      // Live swept eraser stroke trail while dragging
      const pts = pathEraserOverlay.points || [];
      if (pts.length >= 2) {
        const polyStr = pts.map((p) => `${p.x},${p.y}`).join(' ');
        eg.appendChild(svgEl('polyline', {
          points: polyStr,
          fill: 'none',
          stroke: trailColor,
          'stroke-width': effRadius * 2,
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
        }));
        eg.appendChild(svgEl('polyline', {
          points: polyStr,
          fill: 'none',
          stroke: strokeColor,
          'stroke-width': 1.4 / zoom,
          'stroke-dasharray': `${4 / zoom} ${3 / zoom}`,
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
          opacity: 0.85,
        }));
      } else if (pts.length === 1 && pathEraserOverlay.isDragging) {
        eg.appendChild(svgEl('circle', {
          cx: pts[0].x,
          cy: pts[0].y,
          r: effRadius,
          fill: trailColor,
        }));
      }

      // Live brush cursor ring
      const cur = pathEraserOverlay.cursorPt;
      if (cur && Number.isFinite(cur.x) && Number.isFinite(cur.y)) {
        eg.appendChild(svgEl('circle', {
          cx: cur.x,
          cy: cur.y,
          r: effRadius,
          fill: pathEraserOverlay.isDragging ? 'rgba(244, 63, 94, 0.14)' : 'rgba(255, 255, 255, 0.06)',
          stroke: '#FFFFFF',
          'stroke-width': 2.6 / zoom,
          opacity: 0.85,
        }));
        eg.appendChild(svgEl('circle', {
          cx: cur.x,
          cy: cur.y,
          r: effRadius,
          fill: 'none',
          stroke: strokeColor,
          'stroke-width': 1.5 / zoom,
          'stroke-dasharray': mode === 'segment' ? `${4 / zoom} ${3 / zoom}` : 'none',
        }));
        if (isSoft) {
          eg.appendChild(svgEl('circle', {
            cx: cur.x,
            cy: cur.y,
            r: radius * 0.72,
            fill: 'none',
            stroke: strokeColor,
            'stroke-width': 1 / zoom,
            'stroke-dasharray': `${2 / zoom} ${3 / zoom}`,
            opacity: 0.65,
          }));
        }
        // Center crosshair dot
        const arm = Math.min(effRadius * 0.35, 6 / zoom);
        eg.appendChild(svgEl('line', {
          x1: cur.x - arm,
          y1: cur.y,
          x2: cur.x + arm,
          y2: cur.y,
          stroke: strokeColor,
          'stroke-width': 1.2 / zoom,
          opacity: 0.9,
        }));
        eg.appendChild(svgEl('line', {
          x1: cur.x,
          y1: cur.y - arm,
          x2: cur.x,
          y2: cur.y + arm,
          stroke: strokeColor,
          'stroke-width': 1.2 / zoom,
          opacity: 0.9,
        }));
      }

      previewG.appendChild(eg);
    }

    if (state.activeTool === 'livePaint' && livePaintPreviewCells.length > 0) {
      const lpg = svgEl('g', { 'pointer-events': 'none' });
      livePaintPreviewCells.forEach((cell) => {
        if (!cell?.d) return;
        lpg.appendChild(svgEl('path', {
          d: cell.d,
          fill: cell.fill?.color || 'rgba(56, 189, 248, 0.08)',
          'fill-opacity': cell.fill?.color ? 0.25 : 1,
          'fill-rule': 'evenodd',
          stroke: '#38BDF8',
          'stroke-width': 1.25 / zoom,
          'stroke-dasharray': `${4 / zoom} ${3 / zoom}`,
          opacity: 0.9,
        }));
      });
      previewG.appendChild(lpg);
    }

    if (state.activeTool === 'widthTool' && widthToolOverlay) {
      const wg = svgEl('g', { 'pointer-events': 'none' });
      const { spineD, handles = [], hoverPoint = null, selectedIndex = -1, activeIndex = -1, dragKind = null, readOut = null } = widthToolOverlay;

      if (spineD) {
        wg.appendChild(svgEl('path', {
          d: spineD,
          fill: 'none',
          stroke: 'rgba(167, 139, 250, 0.85)',
          'stroke-width': 1.25 / zoom,
          'stroke-dasharray': `${4 / zoom} ${3 / zoom}`,
        }));
      }

      if (hoverPoint && !dragKind) {
        wg.appendChild(svgEl('line', {
          x1: hoverPoint.leftPt.x,
          y1: hoverPoint.leftPt.y,
          x2: hoverPoint.rightPt.x,
          y2: hoverPoint.rightPt.y,
          stroke: 'rgba(56, 189, 248, 0.72)',
          'stroke-width': 1.2 / zoom,
          'stroke-dasharray': `${2.5 / zoom} ${2 / zoom}`,
        }));
        wg.appendChild(svgEl('circle', {
          cx: hoverPoint.center.x,
          cy: hoverPoint.center.y,
          r: 4 / zoom,
          fill: 'rgba(56, 189, 248, 0.25)',
          stroke: '#38BDF8',
          'stroke-width': 1.4 / zoom,
        }));
        wg.appendChild(svgEl('circle', {
          cx: hoverPoint.leftPt.x,
          cy: hoverPoint.leftPt.y,
          r: 3.1 / zoom,
          fill: '#0F172A',
          stroke: '#38BDF8',
          'stroke-width': 1.2 / zoom,
          opacity: 0.85,
        }));
        wg.appendChild(svgEl('circle', {
          cx: hoverPoint.rightPt.x,
          cy: hoverPoint.rightPt.y,
          r: 3.1 / zoom,
          fill: '#0F172A',
          stroke: '#38BDF8',
          'stroke-width': 1.2 / zoom,
          opacity: 0.85,
        }));
      }

      handles.forEach((h) => {
        const isSel = h.index === selectedIndex;
        const isActive = h.index === activeIndex;
        const lineCol = isActive ? '#38BDF8' : isSel ? '#A78BFA' : 'rgba(226, 232, 240, 0.78)';
        wg.appendChild(svgEl('line', {
          x1: h.leftPt.x,
          y1: h.leftPt.y,
          x2: h.rightPt.x,
          y2: h.rightPt.y,
          stroke: lineCol,
          'stroke-width': (isActive || isSel ? 1.8 : 1.15) / zoom,
        }));

        const sideR = (isActive ? 5.2 : isSel ? 4.6 : 3.8) / zoom;
        if (isActive || isSel) {
          wg.appendChild(svgEl('circle', {
            cx: h.leftPt.x,
            cy: h.leftPt.y,
            r: (isActive ? 9 : 7.5) / zoom,
            fill: isActive ? 'rgba(56, 189, 248, 0.22)' : 'rgba(167, 139, 250, 0.16)',
          }));
          wg.appendChild(svgEl('circle', {
            cx: h.rightPt.x,
            cy: h.rightPt.y,
            r: (isActive ? 9 : 7.5) / zoom,
            fill: isActive ? 'rgba(56, 189, 248, 0.22)' : 'rgba(167, 139, 250, 0.16)',
          }));
        }
        wg.appendChild(svgEl('circle', {
          cx: h.leftPt.x,
          cy: h.leftPt.y,
          r: sideR,
          fill: isActive && dragKind === 'left' ? '#38BDF8' : '#0F172A',
          stroke: isActive ? '#38BDF8' : isSel ? '#A78BFA' : '#E2E8F0',
          'stroke-width': 1.6 / zoom,
        }));
        wg.appendChild(svgEl('circle', {
          cx: h.rightPt.x,
          cy: h.rightPt.y,
          r: sideR,
          fill: isActive && dragKind === 'right' ? '#38BDF8' : '#0F172A',
          stroke: isActive ? '#38BDF8' : isSel ? '#A78BFA' : '#E2E8F0',
          'stroke-width': 1.6 / zoom,
        }));
        wg.appendChild(svgEl('circle', {
          cx: h.center.x,
          cy: h.center.y,
          r: (isActive || isSel ? 4.8 : 3.9) / zoom,
          fill: isActive ? '#38BDF8' : isSel ? '#8B5CF6' : '#FFFFFF',
          stroke: '#0F172A',
          'stroke-width': 1.5 / zoom,
        }));
      });

      if (readOut && readOut.pt && readOut.text) {
        const lbl = svgEl('text', {
          x: readOut.pt.x,
          y: readOut.pt.y - 14 / zoom,
          'text-anchor': 'middle',
          fill: '#FFFFFF',
          'font-family': 'JetBrains Mono, monospace',
          'font-size': 10.5 / zoom,
          'font-weight': '700',
          stroke: 'rgba(15, 23, 42, 0.9)',
          'stroke-width': 3.2 / zoom,
          'paint-order': 'stroke',
        });
        lbl.textContent = readOut.text;
        wg.appendChild(lbl);
      }

      previewG.appendChild(wg);
    }

    if (neuralShapeOverlay) {
      const nsg = svgEl('g', { 'pointer-events': 'none', 'data-neural-overlay': 'true' });
      const ptsToD = (pts, closed) => {
        if (!Array.isArray(pts) || pts.length < 2) return '';
        const parts = [`M ${pts[0].x.toFixed(2)} ${pts[0].y.toFixed(2)}`];
        for (let i = 1; i < pts.length; i++) {
          parts.push(`L ${pts[i].x.toFixed(2)} ${pts[i].y.toFixed(2)}`);
        }
        if (closed) parts.push('Z');
        return parts.join(' ');
      };
      const drawBadge = (cx, topY, text, color, compact = false) => {
        const fontSize = (compact ? 9.5 : 10.5) / zoom;
        const padX = (compact ? 6 : 7.5) / zoom;
        const h = (compact ? 16 : 19) / zoom;
        const w = Math.max(h * 1.4, text.length * fontSize * 0.62 + padX * 2);
        const bx = cx - w / 2;
        const by = topY - h - 6 / zoom;
        const bg = svgEl('g', {});
        bg.appendChild(svgEl('rect', {
          x: bx,
          y: by,
          width: w,
          height: h,
          rx: h / 2,
          fill: 'rgba(15, 23, 42, 0.92)',
          stroke: color,
          'stroke-width': 1.25 / zoom,
        }));
        const tx = svgEl('text', {
          x: cx,
          y: by + h * 0.5 + fontSize * 0.34,
          'text-anchor': 'middle',
          fill: '#F8FAFC',
          'font-family': 'Plus Jakarta Sans, sans-serif',
          'font-size': fontSize,
          'font-weight': '700',
        });
        tx.textContent = text;
        bg.appendChild(tx);
        nsg.appendChild(bg);
      };

      const { mode, reference, matches = [], items = [] } = neuralShapeOverlay;
      if (mode === 'similarity' && reference) {
        matches.forEach((m) => {
          const d = ptsToD(m.pts, m.closed);
          if (d) {
            nsg.appendChild(svgEl('path', {
              d,
              fill: m.closed ? m.color : 'none',
              'fill-opacity': m.closed ? 0.09 : 0,
              stroke: m.color,
              'stroke-width': 2 / zoom,
              'stroke-dasharray': `${6 / zoom} ${4 / zoom}`,
              'stroke-linejoin': 'round',
              'stroke-linecap': 'round',
            }));
          }
          if (m.bounds) {
            drawBadge(m.bounds.cx, m.bounds.y, `${m.similarity}%`, m.color, false);
          }
        });
        const refD = ptsToD(reference.pts, reference.closed);
        if (refD) {
          nsg.appendChild(svgEl('path', {
            d: refD,
            fill: reference.closed ? reference.color : 'none',
            'fill-opacity': reference.closed ? 0.14 : 0,
            stroke: reference.color,
            'stroke-width': 2.6 / zoom,
            'stroke-linejoin': 'round',
            'stroke-linecap': 'round',
          }));
        }
        if (reference.bounds) {
          drawBadge(
            reference.bounds.cx,
            reference.bounds.y,
            `${reference.label} · ${Math.round((reference.confidence || 0) * 100)}%`,
            reference.color,
            false
          );
        }
      } else if (mode === 'scan' && items.length > 0) {
        items.forEach((it) => {
          const d = ptsToD(it.pts, it.closed);
          if (d) {
            nsg.appendChild(svgEl('path', {
              d,
              fill: 'none',
              stroke: it.color,
              'stroke-width': 1.4 / zoom,
              'stroke-dasharray': `${4 / zoom} ${3 / zoom}`,
              opacity: 0.72,
            }));
          }
          if (it.bounds) {
            drawBadge(
              it.bounds.cx,
              it.bounds.y,
              `${it.label} · ${Math.round((it.confidence || 0) * 100)}%`,
              it.color,
              true
            );
          }
        });
      }
      previewG.appendChild(nsg);
    }

    if (state.activeTool === 'objectCutter' && state.objectCutterSession?.cutterId && !state.objectCutterSession.pickMode) {
      const ocg = svgEl('g', { 'pointer-events': 'none' });
      const analysis = objectCutterLastAnalysis;
      const cfg = state.objectCutterConfig || OBJECT_CUTTER_DEFAULT_CONFIG;
      const showPrev = cfg.showPreview !== false;

      if (showPrev && analysis?.hasIntersection) {
        // Highlight target bounds & original shapes
        analysis.targetIds.forEach((tid) => {
          const tobj = state.doc.objects[tid];
          if (!tobj) return;
          const d = pathObjectToSvgPath(tobj);
          if (d) {
            ocg.appendChild(svgEl('path', {
              d,
              transform: computeObjectTransformString(tobj),
              fill: 'none',
              stroke: '#F59E0B',
              'stroke-width': 1.4 / zoom,
              'stroke-dasharray': `${5 / zoom} ${3 / zoom}`,
              opacity: 0.75,
            }));
          }
        });

        // Removed regions (crimson overlay)
        if (analysis.removedLoopsPreview.length > 0) {
          const remD = analysis.removedLoopsPreview.map((grp) => worldLoopsToSvgPath(grp)).filter(Boolean).join(' ');
          if (remD) {
            ocg.appendChild(svgEl('path', {
              d: remD,
              fill: 'rgba(244, 63, 94, 0.28)',
              'fill-rule': 'evenodd',
              stroke: '#FB7185',
              'stroke-width': 1.6 / zoom,
              'stroke-dasharray': `${4 / zoom} ${3 / zoom}`,
            }));
          }
        }

        // Kept / resulting pieces preview
        const dividePalette = ['#22C55E', '#38BDF8', '#A78BFA', '#FBBF24', '#EC4899', '#2DD4BF'];
        analysis.keptLoopsPreview.forEach((grp, idx) => {
          const d = worldLoopsToSvgPath(grp);
          if (!d) return;
          const strokeCol = cfg.mode === 'divide'
            ? dividePalette[idx % dividePalette.length]
            : cfg.mode === 'intersect'
            ? '#38BDF8'
            : '#22C55E';
          const fillCol = cfg.mode === 'divide'
            ? `${strokeCol}2E`
            : cfg.mode === 'intersect'
            ? 'rgba(56, 189, 248, 0.24)'
            : 'rgba(34, 197, 94, 0.18)';
          ocg.appendChild(svgEl('path', {
            d,
            fill: fillCol,
            'fill-rule': 'evenodd',
            stroke: strokeCol,
            'stroke-width': 2 / zoom,
            'stroke-dasharray': `${6 / zoom} ${3 / zoom}`,
          }));
        });
      }

      // Distinct highlight contour for the cutting blade itself
      const overridesMap = {};
      liveTransforms.forEach((tr, id) => {
        if (state.doc.objects[id]) overridesMap[id] = { ...state.doc.objects[id], transform: tr };
      });
      liveObjects.forEach((obj, id) => { overridesMap[id] = obj; });
      const cutterShape = analysis?.cutterShape || extractCutterWorldShape(state.doc, state.objectCutterSession.cutterId, overridesMap);
      if (cutterShape?.loops?.length > 0) {
        const cutterD = worldLoopsToSvgPath(cutterShape.loops);
        if (cutterD) {
          ocg.appendChild(svgEl('path', {
            d: cutterD,
            fill: 'none',
            stroke: 'rgba(244, 63, 94, 0.35)',
            'stroke-width': 5 / zoom,
            'fill-rule': 'evenodd',
          }));
          ocg.appendChild(svgEl('path', {
            d: cutterD,
            fill: 'none',
            stroke: '#F43F5E',
            'stroke-width': 1.8 / zoom,
            'stroke-dasharray': `${5 / zoom} ${3 / zoom}`,
            'fill-rule': 'evenodd',
          }));
        }
      }

      previewG.appendChild(ocg);
    }

    if (state.activeTool === 'eyedropper' && eyedropperCursor?.worldPt) {
      const cfg = state.eyedropperConfig || {};
      const pt = eyedropperCursor.centerWorld || eyedropperCursor.worldPt;
      const cellW = eyedropperCursor.cellWorldSize || 1;
      const isAvg = cfg.captureMode === 'average';
      const kernel = isAvg ? normalizeSampleKernel(cfg.sampleSize || 5) : 1;
      const boxWorld = kernel * cellW;
      const halfBox = boxWorld / 2;
      const gap = Math.max(halfBox + 2 / zoom, 5 / zoom);
      const arm = Math.max(gap + 8 / zoom, 15 / zoom);
      const eg = svgEl('g', { 'pointer-events': 'none' });

      // Crosshair arms with open center gap
      const arms = [
        [pt.x, pt.y - arm, pt.x, pt.y - gap],
        [pt.x, pt.y + gap, pt.x, pt.y + arm],
        [pt.x - arm, pt.y, pt.x - gap, pt.y],
        [pt.x + gap, pt.y, pt.x + arm, pt.y],
      ];
      arms.forEach(([x1, y1, x2, y2]) => {
        eg.appendChild(svgEl('line', { x1, y1, x2, y2, stroke: 'rgba(0,0,0,0.72)', 'stroke-width': 2.6 / zoom, 'stroke-linecap': 'round' }));
        eg.appendChild(svgEl('line', { x1, y1, x2, y2, stroke: '#FFFFFF', 'stroke-width': 1.2 / zoom, 'stroke-linecap': 'round' }));
      });

      // Exact pixel / NxN footprint box when zoomed enough to be distinguishable (or in average mode)
      if (isAvg || boxWorld * zoom >= 2.5) {
        eg.appendChild(svgEl('rect', {
          x: pt.x - halfBox,
          y: pt.y - halfBox,
          width: boxWorld,
          height: boxWorld,
          fill: 'none',
          stroke: 'rgba(0,0,0,0.85)',
          'stroke-width': 2.4 / zoom,
        }));
        eg.appendChild(svgEl('rect', {
          x: pt.x - halfBox,
          y: pt.y - halfBox,
          width: boxWorld,
          height: boxWorld,
          fill: 'none',
          stroke: isAvg ? '#38BDF8' : '#FFFFFF',
          'stroke-width': 1.2 / zoom,
        }));
      }
      previewG.appendChild(eg);
    }

    if (drag.kind === 'lightCreate' && drag.lightObj) {
      const cfg = normalizeLightConfig(drag.lightObj);
      const origin = getLightOrigin(drag.lightObj);
      const effHex = rgbToHex(computeEffectiveLightRgb(cfg.color, cfg.temperatureK));
      previewG.appendChild(svgEl('circle', {
        cx: origin.x,
        cy: origin.y,
        r: cfg.radius,
        fill: 'none',
        stroke: effHex,
        'stroke-width': 1.6 / zoom,
        'stroke-dasharray': `${6 / zoom} ${4 / zoom}`,
        'pointer-events': 'none',
      }));
      if (cfg.emitterType === 'spot') {
        const halfRad = (clamp(cfg.coneAngle, 8, 178) * 0.5 * Math.PI) / 180;
        const baseRad = ((cfg.angle || 0) * Math.PI) / 180;
        const p1x = origin.x + Math.cos(baseRad - halfRad) * cfg.radius;
        const p1y = origin.y + Math.sin(baseRad - halfRad) * cfg.radius;
        const p2x = origin.x + Math.cos(baseRad + halfRad) * cfg.radius;
        const p2y = origin.y + Math.sin(baseRad + halfRad) * cfg.radius;
        previewG.appendChild(svgEl('path', {
          d: `M ${p1x} ${p1y} L ${origin.x} ${origin.y} L ${p2x} ${p2y}`,
          fill: 'none',
          stroke: effHex,
          'stroke-opacity': 0.78,
          'stroke-width': 1.4 / zoom,
          'stroke-dasharray': `${4 / zoom} ${3 / zoom}`,
          'pointer-events': 'none',
        }));
      }
      previewG.appendChild(svgEl('circle', {
        cx: origin.x,
        cy: origin.y,
        r: 7 / zoom,
        fill: effHex,
        stroke: '#FFFFFF',
        'stroke-width': 1.6 / zoom,
        'pointer-events': 'none',
      }));
      const pillText = cfg.emitterType === 'spot'
        ? `Holofote · ${Math.round(cfg.radius)} px · ${Math.round(cfg.angle)}°`
        : `Raio: ${Math.round(cfg.radius)} px`;
      const pillW = (pillText.length * 6.1 + 14) / zoom;
      const pillH = 19 / zoom;
      const pillG = svgEl('g', {
        transform: `translate(${origin.x - pillW / 2}, ${origin.y - pillH - 14 / zoom})`,
        'pointer-events': 'none',
      });
      pillG.appendChild(svgEl('rect', {
        x: 0,
        y: 0,
        width: pillW,
        height: pillH,
        rx: 6 / zoom,
        fill: 'rgba(13, 16, 24, 0.92)',
        stroke: effHex,
        'stroke-width': 1.1 / zoom,
      }));
      const txtEl = svgEl('text', {
        x: pillW / 2,
        y: pillH * 0.68,
        'text-anchor': 'middle',
        fill: '#F8FAFC',
        'font-family': 'Inter, system-ui, sans-serif',
        'font-size': 10.5 / zoom,
        'font-weight': '600',
      });
      txtEl.textContent = pillText;
      pillG.appendChild(txtEl);
      previewG.appendChild(pillG);
    }

    if (state.activeTool === 'light2d' && state.lightToolConfig?.objectEmitterPick && hoverEmitterCandidateId && state.doc?.objects?.[hoverEmitterCandidateId]) {
      const candObj = state.doc.objects[hoverEmitterCandidateId];
      const b = getObjectBBox(candObj);
      const hg = svgEl('g', { 'pointer-events': 'none' });
      const d = (candObj.kind === 'path' || candObj.kind === 'shape') ? pathObjectToSvgPath(candObj) : '';
      if (d) {
        hg.appendChild(svgEl('path', {
          d,
          transform: computeObjectTransformString(candObj),
          fill: 'rgba(251, 191, 36, 0.14)',
          stroke: '#FBBF24',
          'stroke-width': 2.5 / zoom,
        }));
      } else {
        hg.appendChild(svgEl('rect', {
          x: b.x,
          y: b.y,
          width: b.width,
          height: b.height,
          fill: 'rgba(251, 191, 36, 0.14)',
          stroke: '#FBBF24',
          'stroke-width': 2.5 / zoom,
          rx: 3 / zoom,
        }));
      }
      const alreadyBound = Object.values(state.doc.objects || {}).some(
        (o) => o?.kind === 'light' && o.light?.hostObjectId === hoverEmitterCandidateId
      );
      const pillTxt = alreadyBound
        ? `Editar emissor: ${candObj.name || 'Objeto'}`
        : `Transformar em Emissor: ${candObj.name || 'Objeto'}`;
      const pillW = (pillTxt.length * 6.2 + 16) / zoom;
      const pillH = 20 / zoom;
      const px = b.x + b.width * 0.5 - pillW * 0.5;
      const py = b.y - pillH - 10 / zoom;
      const pillG = svgEl('g', { transform: `translate(${px}, ${py})` });
      pillG.appendChild(svgEl('rect', {
        x: 0,
        y: 0,
        width: pillW,
        height: pillH,
        rx: 6 / zoom,
        fill: 'rgba(13, 16, 24, 0.94)',
        stroke: '#FBBF24',
        'stroke-width': 1.2 / zoom,
      }));
      const txtEl = svgEl('text', {
        x: pillW / 2,
        y: pillH * 0.68,
        'text-anchor': 'middle',
        fill: '#FEF3C7',
        'font-family': 'Inter, system-ui, sans-serif',
        'font-size': 10.5 / zoom,
        'font-weight': '600',
      });
      txtEl.textContent = pillTxt;
      pillG.appendChild(txtEl);
      hg.appendChild(pillG);
      previewG.appendChild(hg);
    }

    if (state.compassConfig && (state.activeTool === 'compass' || (state.compassConfig.pinned && state.compassConfig.initialized))) {
      const isCompassTool = state.activeTool === 'compass';
      const activePart = !isCompassTool
        ? null
        : drag.kind === 'compassPivot'
        ? 'pivot'
        : drag.kind === 'compassMoveAll'
        ? 'hinge'
        : drag.kind === 'compassRadius' || drag.kind === 'compassPlaceRadius'
        ? 'radius'
        : drag.kind === 'compassLeadAdjust'
        ? 'lead'
        : drag.kind === 'compassEndAngle'
        ? 'end'
        : drag.kind === 'compassSweep'
        ? 'sweep'
        : null;
      renderCompassOverlay(previewG, state.compassConfig, {
        zoom: state.zoom,
        activePart,
        hoverPart: isCompassTool ? compassHoverPart : null,
        sweepPreview: isCompassTool ? compassSweepPreview : null,
        isTouchLayout: state.isTouchLayout,
        isPinnedOverlay: !isCompassTool,
      });
    }

    if (state.activeTool === 'shapeBuilder' && state.shapeBuilderAnalysis) {
      const sbAnalysis = state.shapeBuilderAnalysis;
      const regions = sbAnalysis.ok ? (sbAnalysis.regions || []) : [];
      const gapSegments = Array.isArray(sbAnalysis.gapSegments) ? sbAnalysis.gapSegments : [];
      const cfg = state.shapeBuilderConfig || SHAPE_BUILDER_DEFAULT_CONFIG;
      const dragSet = new Set(sbDragRegionIds);
      const baseMode = cfg.mode === 'erase' ? 'erase' : cfg.mode === 'extract' ? 'extract' : 'merge';
      const effectiveAction = sbDragAlt
        ? (baseMode === 'erase' ? 'merge' : 'erase')
        : baseMode;
      const isErase = effectiveAction === 'erase';
      const isExtract = effectiveAction === 'extract';
      const activeFill = isErase
        ? 'rgba(244, 63, 94, 0.36)'
        : isExtract
        ? 'rgba(16, 185, 129, 0.36)'
        : 'rgba(124, 110, 247, 0.34)';
      const activeStroke = isErase ? '#FB7185' : isExtract ? '#34D399' : '#A78BFA';
      const hoverFill = isErase
        ? 'rgba(244, 63, 94, 0.22)'
        : isExtract
        ? 'rgba(16, 185, 129, 0.24)'
        : 'rgba(56, 189, 248, 0.22)';
      const hoverStroke = isErase ? '#FDA4AF' : isExtract ? '#6EE7B7' : '#38BDF8';
      const glyph = isErase ? '−' : isExtract ? '↗' : '+';

      if (regions.length > 0 || gapSegments.length > 0) {
        const sbG = svgEl('g', { 'pointer-events': 'none' });

        regions.forEach((reg) => {
          const isDragged = dragSet.has(reg.id);
          const isHovered = reg.id === sbHoverRegionId && !isDragged;
          sbG.appendChild(
            svgEl('path', {
              d: reg.svgD,
              fill: isDragged ? activeFill : isHovered ? hoverFill : 'rgba(124, 110, 247, 0.04)',
              stroke: isDragged ? activeStroke : isHovered ? hoverStroke : 'rgba(167, 139, 250, 0.55)',
              'stroke-width': (isDragged ? 2.4 : isHovered ? 2.0 : 1.0) / zoom,
              'stroke-dasharray': isDragged || isHovered ? 'none' : `${4 / zoom} ${3 / zoom}`,
              'fill-rule': reg.fillRule || 'evenodd',
            })
          );
          if (isDragged || isHovered) {
            const pt = reg.labelPoint || reg.centroid;
            const lbl = svgEl('text', {
              x: pt.x,
              y: pt.y + 4 / zoom,
              'text-anchor': 'middle',
              fill: '#FFFFFF',
              'font-family': 'Inter, sans-serif',
              'font-size': (isExtract ? 15 : 14) / zoom,
              'font-weight': '800',
              stroke: 'rgba(15, 23, 42, 0.82)',
              'stroke-width': 3 / zoom,
              'paint-order': 'stroke',
            });
            lbl.textContent = glyph;
            sbG.appendChild(lbl);
          }
        });

        // Visual Gap Detection bridge indicators (never modifies source shapes)
        if (gapSegments.length > 0) {
          gapSegments.forEach((gs) => {
            sbG.appendChild(
              svgEl('line', {
                x1: gs.p0.x,
                y1: gs.p0.y,
                x2: gs.p1.x,
                y2: gs.p1.y,
                stroke: cfg.gapDetection ? '#F59E0B' : 'rgba(245, 158, 11, 0.65)',
                'stroke-width': 2.0 / zoom,
                'stroke-dasharray': `${3 / zoom} ${3 / zoom}`,
                'stroke-linecap': 'round',
              })
            );
            [gs.p0, gs.p1].forEach((ep) => {
              sbG.appendChild(
                svgEl('circle', {
                  cx: ep.x,
                  cy: ep.y,
                  r: 3.2 / zoom,
                  fill: cfg.gapDetection ? '#FBBF24' : 'rgba(251, 191, 36, 0.7)',
                  stroke: 'rgba(15, 23, 42, 0.85)',
                  'stroke-width': 1.2 / zoom,
                })
              );
            });
          });
        }

        if (sbDragStroke.length >= 2) {
          const dTrail = sbDragStroke
            .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
            .join(' ');
          sbG.appendChild(
            svgEl('path', {
              d: dTrail,
              fill: 'none',
              stroke: activeStroke,
              'stroke-width': 2.6 / zoom,
              'stroke-linecap': 'round',
              'stroke-linejoin': 'round',
              opacity: 0.9,
            })
          );
        }
        previewG.appendChild(sbG);
      }
    }

    if (state.activeTool === 'dimension' && state.doc) {
      const dimCfg = state.dimensionConfig || DEFAULT_DIMENSION_TOOL_CONFIG;
      const dG = svgEl('g', { 'pointer-events': 'none' });
      if (dimHoverSnap && dimHoverSnap.snapType !== 'free') {
        const pt = dimHoverSnap.snapPt;
        dG.appendChild(svgEl('circle', {
          cx: pt.x,
          cy: pt.y,
          r: 6 / zoom,
          fill: 'rgba(56, 189, 248, 0.25)',
          stroke: '#38BDF8',
          'stroke-width': 1.8 / zoom,
        }));
      }
      if (dimPending?.startRef) {
        const pS = dimPending.startRef.fallback || dimPending.startRef;
        dG.appendChild(svgEl('circle', { cx: pS.x, cy: pS.y, r: 4.5 / zoom, fill: '#38BDF8', stroke: '#0F172A', 'stroke-width': 1.5 / zoom }));
      }
      if (dimPending?.vertexRef) {
        const pV = dimPending.vertexRef.fallback || dimPending.vertexRef;
        dG.appendChild(svgEl('circle', { cx: pV.x, cy: pV.y, r: 5 / zoom, fill: '#F59E0B', stroke: '#0F172A', 'stroke-width': 1.5 / zoom }));
      }
      if (dimPending?.endRef) {
        const pE = dimPending.endRef.fallback || dimPending.endRef;
        dG.appendChild(svgEl('circle', { cx: pE.x, cy: pE.y, r: 4.5 / zoom, fill: '#38BDF8', stroke: '#0F172A', 'stroke-width': 1.5 / zoom }));
      }
      // Live preview dimension while placing
      if (dimPending && dimHoverWorld) {
        let tempDim = null;
        const mType = dimPending.mode || dimCfg.dimensionType || 'linear';
        if ((mType === 'linear' || mType === 'horizontal' || mType === 'vertical' || mType === 'aligned') && dimPending.startRef) {
          const endR = dimPending.endRef || (dimHoverSnap || { kind: 'point', x: dimHoverWorld.x, y: dimHoverWorld.y, fallback: dimHoverWorld });
          const p1 = dimPending.startRef.fallback || dimPending.startRef;
          const p2 = endR.fallback || endR;
          let off = 32;
          let orient;
          if (dimPending.stage === 2) {
            const dx = p2.x - p1.x, dy = p2.y - p1.y;
            const l = Math.hypot(dx, dy) || 1;
            if (mType === 'horizontal') off = Math.min(p1.y, p2.y) - dimHoverWorld.y;
            else if (mType === 'vertical') off = Math.min(p1.x, p2.x) - dimHoverWorld.x;
            else {
              off = (dimHoverWorld.x - p1.x) * (dy / l) + (dimHoverWorld.y - p1.y) * (-dx / l);
              if (mType === 'linear') orient = Math.abs(dx) > Math.abs(dy) * 2.2 ? 'horizontal' : Math.abs(dy) > Math.abs(dx) * 2.2 ? 'vertical' : 'aligned';
            }
          }
          tempDim = createDimensionObject({
            dimensionType: mType,
            references: { start: dimPending.startRef, end: endR },
            placement: { offset: off, orientation: orient },
            measurement: dimCfg.measurement,
            style: { ...dimCfg.style, stroke: '#7DD3FC' },
            associative: dimCfg.associative,
          });
        } else if (mType === 'angular' && dimPending.vertexRef && dimPending.startRef) {
          const endR = dimHoverSnap || { kind: 'point', x: dimHoverWorld.x, y: dimHoverWorld.y, fallback: dimHoverWorld };
          tempDim = createDimensionObject({
            dimensionType: 'angular',
            references: { vertex: dimPending.vertexRef, start: dimPending.startRef, end: endR },
            placement: { offset: Math.max(24, Math.hypot(dimHoverWorld.x - (dimPending.vertexRef.fallback?.x || 0), dimHoverWorld.y - (dimPending.vertexRef.fallback?.y || 0)) * 0.6), angleMode: dimCfg.angleMode || 'interior' },
            measurement: dimCfg.measurement,
            style: { ...dimCfg.style, stroke: '#7DD3FC' },
            associative: dimCfg.associative,
          });
        }
        if (tempDim) {
          const res = resolveDimensionGeometry(state.doc, tempDim);
          const node = buildDimensionDomNode(res, tempDim.style, { forExport: false });
          if (node) dG.appendChild(node);
        }
      }
      previewG.appendChild(dG);
    }

    if (state.activeTool === 'objectsOnPath' && state.oopPreview?.ok) {
      const pv = state.oopPreview;
      const oG = svgEl('g', { 'pointer-events': 'none' });
      // Highlight target path samples with crisp dashed guide + direction chevrons
      const samples = pv.table?.samples || [];
      if (samples.length >= 2) {
        const dStr = samples.map((s, idx) => `${idx === 0 ? 'M' : 'L'} ${s.x.toFixed(1)} ${s.y.toFixed(1)}`).join(' ')
          + (pv.closed ? ' Z' : '');
        oG.appendChild(svgEl('path', {
          d: dStr,
          fill: 'none',
          stroke: '#10B981',
          'stroke-width': 2.2 / zoom,
          'stroke-dasharray': `${6 / zoom} ${4 / zoom}`,
          opacity: 0.9,
        }));
        // Direction chevron arrows at 25% and 75% along table
        [0.25, 0.75].forEach((frac) => {
          const sp = samples[Math.min(samples.length - 1, Math.floor(samples.length * frac))];
          if (!sp) return;
          const ang = (Math.atan2(sp.ty, sp.tx) * 180) / Math.PI;
          const sz = 7 / zoom;
          oG.appendChild(svgEl('polyline', {
            points: `${-sz},${-sz * 0.65} ${sz * 0.4},0 ${-sz},${sz * 0.65}`,
            fill: 'none',
            stroke: '#34D399',
            'stroke-width': 2 / zoom,
            'stroke-linecap': 'round',
            'stroke-linejoin': 'round',
            transform: `translate(${sp.x.toFixed(2)}, ${sp.y.toFixed(2)}) rotate(${ang.toFixed(2)})`,
          }));
        });
      }
      // Oriented ghost bounding boxes + normal offset tethers
      (pv.placements || []).forEach((pl) => {
        const col = pl.tightBend ? '#F59E0B' : '#10B981';
        const fillCol = pl.tightBend ? 'rgba(245, 158, 11, 0.16)' : 'rgba(16, 185, 129, 0.14)';
        if (Math.abs(pl.normalOffset) > 1 && pl.pathPoint) {
          oG.appendChild(svgEl('line', {
            x1: pl.pathPoint.x,
            y1: pl.pathPoint.y,
            x2: pl.point.x,
            y2: pl.point.y,
            stroke: col,
            'stroke-width': 1.1 / zoom,
            'stroke-dasharray': `${3 / zoom} ${2 / zoom}`,
            opacity: 0.75,
          }));
        }
        const px = pl.width * pl.pivotX;
        const py = pl.height * pl.pivotY;
        const gItem = svgEl('g', {
          transform: `translate(${pl.transform.x.toFixed(2)}, ${pl.transform.y.toFixed(2)}) rotate(${pl.angleDeg.toFixed(2)}, ${px.toFixed(2)}, ${py.toFixed(2)})`,
        });
        gItem.appendChild(svgEl('rect', {
          x: 0,
          y: 0,
          width: pl.width,
          height: pl.height,
          rx: Math.min(4, pl.width * 0.1),
          fill: fillCol,
          stroke: col,
          'stroke-width': 1.3 / zoom,
        }));
        gItem.appendChild(svgEl('circle', {
          cx: px,
          cy: py,
          r: 2.8 / zoom,
          fill: col,
        }));
        oG.appendChild(gItem);
      });
      previewG.appendChild(oG);
    }

    // Live twin object preview during move / resize / rotate / skew / vertex editing
    if (drag.kind !== 'none' && (liveTransforms.size > 0 || liveObjects.size > 0) && state.doc?.objects) {
      const { outTransforms, outObjects } = computeLivePartnerTransformEntries(state.doc, liveTransforms, liveObjects);
      if (outTransforms.size > 0 || outObjects.size > 0) {
        const twinG = svgEl('g', { 'pointer-events': 'none', opacity: 0.85 });
        outTransforms.forEach((tr, pid) => {
          const obj = outObjects.get(pid) || state.doc.objects[pid];
          if (!obj) return;
          if (obj.kind === 'path') {
            const subs = getSubpaths(obj);
            if (subs.length > 0) {
              const worldSubs = subs.map((sp) => ({
                closed: sp.closed,
                anchors: sp.anchors.map((a) => ({
                  x: tr.x + a.x,
                  y: tr.y + a.y,
                  inHandle: a.inHandle ? { x: tr.x + a.inHandle.x, y: tr.y + a.inHandle.y } : null,
                  outHandle: a.outHandle ? { x: tr.x + a.outHandle.x, y: tr.y + a.outHandle.y } : null,
                })),
              }));
              twinG.appendChild(svgEl('path', {
                d: subpathsToSvgPath(worldSubs),
                fill: obj.fill?.type === 'none' ? 'none' : (obj.fill?.color || '#38BDF8'),
                'fill-opacity': 0.35,
                stroke: '#38BDF8',
                'stroke-width': 1.6 / zoom,
                'stroke-dasharray': `${5 / zoom} ${3 / zoom}`,
              }));
              return;
            }
          }
          const w = Number(tr.width) || 0;
          const h = Number(tr.height) || 0;
          const px = w * (Number.isFinite(Number(tr.pivotX)) ? Number(tr.pivotX) : 0.5);
          const py = h * (Number.isFinite(Number(tr.pivotY)) ? Number(tr.pivotY) : 0.5);
          const gItem = svgEl('g', {
            transform: `translate(${tr.x.toFixed(2)}, ${tr.y.toFixed(2)}) rotate(${(Number(tr.rotation) || 0).toFixed(2)}, ${px.toFixed(2)}, ${py.toFixed(2)})`,
          });
          gItem.appendChild(svgEl('rect', {
            x: 0, y: 0, width: Math.max(1, w), height: Math.max(1, h),
            fill: 'rgba(56, 189, 248, 0.16)',
            stroke: '#38BDF8',
            'stroke-width': 1.5 / zoom,
            'stroke-dasharray': `${5 / zoom} ${3 / zoom}`,
          }));
          twinG.appendChild(gItem);
        });
        previewG.appendChild(twinG);
      }
    }

    if (state.activeTool === 'blend' && state.blendPreview?.ok) {
      const blG = svgEl('g', { 'pointer-events': 'none' });
      (state.blendPreview.items || []).forEach((it) => {
        blG.appendChild(
          svgEl('path', {
            d: it.svgD,
            fill: it.fillColor === 'none' || it.fillOpacity <= 0.001 ? 'none' : it.fillColor,
            'fill-opacity': it.fillOpacity * it.opacity,
            stroke: it.strokeWidth > 0.05 ? it.strokeColor : 'rgba(124, 110, 247, 0.55)',
            'stroke-width': it.strokeWidth > 0.05 ? it.strokeWidth : 0.85 / zoom,
            'stroke-opacity': it.strokeWidth > 0.05 ? it.strokeOpacity * it.opacity : 0.75,
          })
        );
      });
      (state.blendPreview.spines || []).forEach((spD) => {
        blG.appendChild(
          svgEl('path', {
            d: spD,
            fill: 'none',
            stroke: '#38BDF8',
            'stroke-width': 1.8 / zoom,
            'stroke-dasharray': `${5 / zoom} ${4 / zoom}`,
            opacity: 0.92,
          })
        );
      });
      // Draggable spine arc midpoint handles
      const isDraggingSpine = drag.kind === 'blendSpine';
      (state.blendPreview.spineHandles || []).forEach((sh) => {
        const active = isDraggingSpine && drag.spineHandle?.pairIndex === sh.pairIndex;
        // Subtle tether guide to straight midpoint when curved
        if (Math.abs(sh.arcCurve) >= 2) {
          const sx = (sh.start.x + sh.end.x) * 0.5;
          const sy = (sh.start.y + sh.end.y) * 0.5;
          blG.appendChild(
            svgEl('line', {
              x1: sx,
              y1: sy,
              x2: sh.mid.x,
              y2: sh.mid.y,
              stroke: 'rgba(56, 189, 248, 0.5)',
              'stroke-width': 1 / zoom,
              'stroke-dasharray': `${3 / zoom} ${3 / zoom}`,
            })
          );
        }
        blG.appendChild(
          svgEl('circle', {
            cx: sh.mid.x,
            cy: sh.mid.y,
            r: (active ? 11 : 9) / zoom,
            fill: active ? 'rgba(56, 189, 248, 0.35)' : 'rgba(56, 189, 248, 0.18)',
          })
        );
        blG.appendChild(
          svgEl('circle', {
            cx: sh.mid.x,
            cy: sh.mid.y,
            r: (active ? 6.2 : 5.2) / zoom,
            fill: '#0EA5E9',
            stroke: '#FFFFFF',
            'stroke-width': 2 / zoom,
          })
        );
        if (active || Math.abs(sh.arcCurve) >= 2) {
          const arcLbl = svgEl('text', {
            x: sh.mid.x,
            y: sh.mid.y - 13 / zoom,
            'text-anchor': 'middle',
            fill: '#FFFFFF',
            'font-family': 'Inter, sans-serif',
            'font-size': 10.5 / zoom,
            'font-weight': '700',
            stroke: 'rgba(15, 23, 42, 0.85)',
            'stroke-width': 3 / zoom,
            'paint-order': 'stroke',
          });
          arcLbl.textContent = `Arco ${sh.arcCurve > 0 ? '+' : ''}${sh.arcCurve}`;
          blG.appendChild(arcLbl);
        }
      });
      // Draggable A / B source position badges
      const isDraggingBlendMove = drag.kind === 'blendMove';
      (state.blendPreview.sourceCenters || []).forEach((sc) => {
        const isActiveSrc = isDraggingBlendMove && drag.objectId === sc.id;
        const badgeLabel = sc.index <= 26 ? String.fromCharCode(64 + sc.index) : String(sc.index);
        const badgeColor = sc.index === 1 ? '#8B5CF6' : sc.index === 2 ? '#0EA5E9' : '#A78BFA';
        blG.appendChild(
          svgEl('circle', {
            cx: sc.x,
            cy: sc.y,
            r: (isActiveSrc ? 15 : 13) / zoom,
            fill: isActiveSrc ? 'rgba(139, 92, 246, 0.28)' : 'rgba(15, 23, 42, 0.14)',
            stroke: badgeColor,
            'stroke-width': 1 / zoom,
            'stroke-dasharray': isActiveSrc ? 'none' : `${2.5 / zoom} ${2.5 / zoom}`,
            opacity: isActiveSrc ? 0.95 : 0.72,
          })
        );
        blG.appendChild(
          svgEl('circle', {
            cx: sc.x,
            cy: sc.y,
            r: (isActiveSrc ? 10.5 : 9.5) / zoom,
            fill: '#0F172A',
            stroke: badgeColor,
            'stroke-width': (isActiveSrc ? 2.4 : 1.9) / zoom,
            opacity: 0.96,
          })
        );
        const idxTxt = svgEl('text', {
          x: sc.x,
          y: sc.y + 3.5 / zoom,
          'text-anchor': 'middle',
          fill: '#FFFFFF',
          'font-family': 'Inter, sans-serif',
          'font-size': 10 / zoom,
          'font-weight': '700',
        });
        idxTxt.textContent = badgeLabel;
        blG.appendChild(idxTxt);
        if (isActiveSrc && drag.currentPos) {
          const coordTxt = svgEl('text', {
            x: sc.x,
            y: sc.y - 18 / zoom,
            'text-anchor': 'middle',
            fill: '#FFFFFF',
            'font-family': 'JetBrains Mono, monospace',
            'font-size': 10 / zoom,
            'font-weight': '700',
            stroke: 'rgba(15, 23, 42, 0.88)',
            'stroke-width': 3 / zoom,
            'paint-order': 'stroke',
          });
          coordTxt.textContent = `${badgeLabel}: ${Math.round(drag.currentPos.x)}, ${Math.round(drag.currentPos.y)}`;
          blG.appendChild(coordTxt);
        }
      });
      previewG.appendChild(blG);
    }

    if (state.activeTool === 'envelopeDistort' && state.envelopePreview?.ok) {
      const envG = svgEl('g', { 'pointer-events': 'none' });
      // Subtle dimmed original bounds frame
      const b = state.envelopePreview.bounds;
      if (b) {
        envG.appendChild(
          svgEl('rect', {
            x: b.x,
            y: b.y,
            width: b.width,
            height: b.height,
            fill: 'none',
            stroke: 'rgba(148, 163, 184, 0.45)',
            'stroke-width': 1 / zoom,
            'stroke-dasharray': `${4 / zoom} ${4 / zoom}`,
          })
        );
      }
      // Live warped vector preview paths
      (state.envelopePreview.items || []).forEach((it) => {
        envG.appendChild(
          svgEl('path', {
            d: it.svgD,
            fill: it.fillColor === 'none' || it.fillOpacity <= 0.001 ? 'none' : it.fillColor,
            'fill-opacity': it.fillOpacity * it.opacity * 0.92,
            stroke: it.strokeWidth > 0.05 ? it.strokeColor : '#A78BFA',
            'stroke-width': it.strokeWidth > 0.05 ? it.strokeWidth : 1 / zoom,
            'stroke-opacity': it.strokeWidth > 0.05 ? it.strokeOpacity * it.opacity : 0.72,
          })
        );
      });
      // Wireframe cage grid
      (state.envelopePreview.wireframePaths || []).forEach((wd) => {
        envG.appendChild(
          svgEl('path', {
            d: wd,
            fill: 'none',
            stroke: '#38BDF8',
            'stroke-width': 1.4 / zoom,
            'stroke-dasharray': `${5 / zoom} ${3.5 / zoom}`,
            opacity: 0.9,
          })
        );
      });
      // Draggable Mesh / Corner control handles
      const draggingEnv = drag.kind === 'envelopeHandle';
      (state.envelopePreview.handles || []).forEach((h) => {
        const active = draggingEnv && drag.handleKind === h.kind && drag.handleIndex === h.index;
        envG.appendChild(
          svgEl('circle', {
            cx: h.x,
            cy: h.y,
            r: (active ? 11.5 : 9) / zoom,
            fill: active ? 'rgba(56, 189, 248, 0.35)' : 'rgba(56, 189, 248, 0.16)',
          })
        );
        envG.appendChild(
          svgEl('circle', {
            cx: h.x,
            cy: h.y,
            r: (active ? 6.2 : 5) / zoom,
            fill: h.kind === 'corner' ? '#8B5CF6' : '#0EA5E9',
            stroke: '#FFFFFF',
            'stroke-width': 1.9 / zoom,
          })
        );
      });
      previewG.appendChild(envG);
    }

    // Collaborative annotation pins (Item 15 — overlay only, NEVER exported to SVG)
    if (state.showAnnotations !== false && Array.isArray(state.annotations) && state.annotations.length > 0 && state.doc) {
      const annG = svgEl('g', { 'pointer-events': 'none' });
      state.annotations.forEach((note, idx) => {
        if (note.resolved) return;
        const pos = resolveAnnotationPosition(state.doc, note);
        annG.appendChild(svgEl('circle', {
          cx: pos.x,
          cy: pos.y,
          r: 10 / zoom,
          fill: note.color || '#38BDF8',
          stroke: '#FFFFFF',
          'stroke-width': 2 / zoom,
          opacity: 0.94,
        }));
        const lbl = svgEl('text', {
          x: pos.x,
          y: pos.y + 3.5 / zoom,
          'text-anchor': 'middle',
          fill: '#0F172A',
          'font-family': 'Inter, sans-serif',
          'font-size': 10 / zoom,
          'font-weight': '800',
        });
        lbl.textContent = String(idx + 1);
        annG.appendChild(lbl);
      });
      previewG.appendChild(annG);
    }

    if (state.activeTool === 'glassHeat' && glassHeatCursor?.worldPt) {
      const pt = glassHeatCursor.worldPt;
      const gCfg = { ...DEFAULT_GLASS_HEAT_TOOL_CONFIG, ...(state.glassHeatConfig || {}) };
      const isCool = gCfg.mode === 'cool';
      const targetTemp = isCool ? 20 : clamp(Number(gCfg.targetTemperature ?? 1450), 0, 3000);
      const th = computeGlassThermalState(targetTemp);
      const ringColor = isCool ? '#38BDF8' : (targetTemp >= 525 ? th.coreHex : '#F59E0B');
      const rWorld = gCfg.applyScope === 'zone' ? Math.max(12, Number(gCfg.brushRadius ?? 68)) : 18 / zoom;

      const hg = svgEl('g', { 'pointer-events': 'none' });
      if (gCfg.applyScope === 'zone') {
        hg.appendChild(svgEl('circle', {
          cx: pt.x,
          cy: pt.y,
          r: rWorld,
          fill: isCool ? 'rgba(56, 189, 248, 0.08)' : (targetTemp >= 525 ? `${th.coreHex}1F` : 'rgba(245, 158, 11, 0.10)'),
          stroke: 'rgba(0,0,0,0.65)',
          'stroke-width': 3.2 / zoom,
        }));
        hg.appendChild(svgEl('circle', {
          cx: pt.x,
          cy: pt.y,
          r: rWorld,
          fill: 'none',
          stroke: ringColor,
          'stroke-width': 1.6 / zoom,
          'stroke-dasharray': `${6 / zoom} ${4 / zoom}`,
        }));
      }
      // Precision torch crosshair
      const arm = 7 / zoom;
      hg.appendChild(svgEl('circle', { cx: pt.x, cy: pt.y, r: 2.5 / zoom, fill: ringColor, stroke: '#0F172A', 'stroke-width': 1 / zoom }));
      hg.appendChild(svgEl('line', { x1: pt.x - arm, y1: pt.y, x2: pt.x + arm, y2: pt.y, stroke: ringColor, 'stroke-width': 1.3 / zoom }));
      hg.appendChild(svgEl('line', { x1: pt.x, y1: pt.y - arm, x2: pt.x, y2: pt.y + arm, stroke: ringColor, 'stroke-width': 1.3 / zoom }));

      const curObjT = glassHeatCursor.currentTemp;
      const hudLabel = curObjT !== null
        ? `${isCool ? 'Resfriar' : `${targetTemp} °C`} · Vidro: ${curObjT} °C`
        : `${isCool ? 'Resfriar → 20 °C' : `Maçarico: ${targetTemp} °C · ${th.phaseLabel}`}`;
      const pillW = (hudLabel.length * 6.0 + 16) / zoom;
      const pillH = 20 / zoom;
      const px = pt.x - pillW * 0.5;
      const py = pt.y - rWorld - pillH - 8 / zoom;
      const pillG = svgEl('g', { transform: `translate(${px}, ${py})` });
      pillG.appendChild(svgEl('rect', {
        x: 0,
        y: 0,
        width: pillW,
        height: pillH,
        rx: 6 / zoom,
        fill: 'rgba(13, 16, 24, 0.94)',
        stroke: ringColor,
        'stroke-width': 1.2 / zoom,
      }));
      const txtEl = svgEl('text', {
        x: pillW * 0.5,
        y: pillH * 0.68,
        'text-anchor': 'middle',
        fill: '#F8FAFC',
        'font-family': 'Inter, system-ui, sans-serif',
        'font-size': 10.5 / zoom,
        'font-weight': '600',
      });
      txtEl.textContent = hudLabel;
      pillG.appendChild(txtEl);
      hg.appendChild(pillG);
      previewG.appendChild(hg);
    }

    renderSelectionOverlay();
  }

  function update(nextState, fastTransformOnly = false) {
    const prevState = state;
    const prevMode = state.nodeMode;
    const prevTool = state.activeTool;
    const prevKnifeCfg = state.knifeConfig;
    const prevEyedropperCfg = state.eyedropperConfig;
    const prevDoc = state.doc;
    const prevLgRenderer = state.liquidGlassRenderer;
    const prevQualityLevel = state.renderQualityLevel;
    const prevPreviewScale = state.previewResolutionScale;
    state = { ...state, ...nextState };
    if (state.liquidGlassRenderer !== prevLgRenderer) {
      const changedBackend = lgRendererManager.setMode(state.liquidGlassRenderer || 'auto');
      if (changedBackend) {
        objectCache.clear();
        layersForceDirty = true;
        applyLayerBoxToEl(lgRendererManager.getCanvasElement(), lastGpuLayerBox);
      }
    }
    if (state.renderQualityLevel !== prevQualityLevel) {
      if (lgRendererManager.setQualityLevel(state.renderQualityLevel || 'balanced')) {
        layersForceDirty = true;
      }
    }
    if (state.previewResolutionScale !== prevPreviewScale) {
      if (lgRendererManager.setPreviewResolutionScale(state.previewResolutionScale ?? 1.0)) {
        layersForceDirty = true;
      }
    }
    if (prevDoc !== state.doc) {
      snapCache.invalidate();
      cachedDocRef = state.doc;
      layersForceDirty = true;
    }
    if (prevMode !== state.nodeMode && state.nodeMode !== 'addVertex') {
      hoverSegmentInfo = null;
    }
    if (state.activeTool !== 'light2d' || !state.lightToolConfig?.objectEmitterPick) {
      hoverEmitterCandidateId = null;
    }
    if (prevTool === 'knife' && state.activeTool !== 'knife') {
      knifeStagedStrokes = [];
      knifeActiveStroke = [];
      knifeCursorWorld = null;
      knifeLastAnalysis = null;
      notifyKnifeStatus();
    }
    if (prevTool === 'objectCutter' && state.activeTool !== 'objectCutter') {
      liveTransforms.clear();
      liveObjects.clear();
      objectCutterLastAnalysis = null;
      objectCache.clear();
      layersForceDirty = true;
    } else if (state.activeTool === 'objectCutter' && drag.kind === 'none') {
      syncLiveMapsFromCutterSession(state.objectCutterSession);
    }
    if (!state.doc) return;

    syncWorldLayerTransforms();
    renderRulers();

    const isViewportOnly =
      !fastTransformOnly &&
      !layersForceDirty &&
      layersG.childNodes.length > 0 &&
      state.doc === prevState.doc &&
      state.activeTool === prevState.activeTool &&
      state.nodeMode === prevState.nodeMode &&
      state.selectedIds === prevState.selectedIds &&
      state.selectedVertexIds === prevState.selectedVertexIds &&
      state.activeVertexId === prevState.activeVertexId &&
      state.selectedSegmentKeys === prevState.selectedSegmentKeys &&
      state.isolatedGroupId === prevState.isolatedGroupId &&
      state.isolatedItem === prevState.isolatedItem &&
      state.optPreviewObj === prevState.optPreviewObj &&
      state.textEdit === prevState.textEdit &&
      state.isTouchLayout === prevState.isTouchLayout &&
      state.knifeConfig === prevState.knifeConfig &&
      state.eyedropperConfig === prevState.eyedropperConfig &&
      state.lassoConfig === prevState.lassoConfig &&
      state.lightToolConfig === prevState.lightToolConfig &&
      state.glassHeatConfig === prevState.glassHeatConfig &&
      state.objectCutterConfig === prevState.objectCutterConfig &&
      state.objectCutterSession === prevState.objectCutterSession &&
      state.cornerRadius === prevState.cornerRadius &&
      state.cornerStyle === prevState.cornerStyle &&
      state.cornerMultiSelect === prevState.cornerMultiSelect &&
      state.zoomMode === prevState.zoomMode &&
      state.removalMode === prevState.removalMode &&
      state.endpointTarget === prevState.endpointTarget &&
      state.preserveTangent === prevState.preserveTangent &&
      state.liquidGlassRenderer === prevState.liquidGlassRenderer &&
      state.waterDropShowHandles === prevState.waterDropShowHandles;

    if (isViewportOnly && state.zoom === prevState.zoom) {
      drawGlassLayerNow(false);
      if (state.textEdit) syncTextInputFromState();
      return;
    }

    if (isViewportOnly && state.zoom !== prevState.zoom) {
      drawGlassLayerNow(true);
      if (state.textEdit) syncTextInputFromState();
      if (zoomSettleTimer !== null) window.clearTimeout(zoomSettleTimer);
      zoomSettleTimer = window.setTimeout(() => {
        zoomSettleTimer = null;
        if (!state.doc) return;
        const artMode = state.activeTool === 'artboard' ? 2 : state.activeTool === 'select' ? 1 : 0;
        renderArtboards();
        lastArtboardRenderKey = {
          doc: state.doc,
          zoom: state.zoom,
          artToolMode: artMode,
          liveArtboards,
        };
        const hasDashedGridOverlay =
          (state.doc.guides && state.doc.guides.length > 0) ||
          (state.activeTool === 'pencil' && state.doc.symmetryMode !== 'none');
        if (hasDashedGridOverlay) {
          renderGridAndSymmetry();
          lastGridRenderKey = {
            doc: state.doc,
            zoom: state.zoom,
            isPencil: state.activeTool === 'pencil',
          };
        }
        if (snapGuides.length > 0 || snapIndicators.length > 0 || snapG.childNodes.length > 0) {
          renderSnapGuides();
        }
        if (state.activeTool === 'eyedropper') {
          const activeArt = state.doc.artboards.find((a) => a.id === state.doc.activeArtboardId) || state.doc.artboards[0];
          if (activeArt) compositeSampler.ensureArtboardRaster(state.doc, activeArt, { zoom: state.zoom, onReady: handleEyedropperRasterReady });
        }
        renderPreviewAndOverlays();
        drawGlassLayerNow(false);
      }, 110);
      return;
    }

    if (zoomSettleTimer !== null) {
      window.clearTimeout(zoomSettleTimer);
      zoomSettleTimer = null;
    }

    updateSvgCursor();

    if (fastTransformOnly) {
      drawGlassLayerNow(true);
      renderSelectionOverlay();
      return;
    }

    const lowComplexity = ['move', 'resize', 'rotate', 'skew'].includes(drag.kind);
    renderFloatingBanners();

    const artToolMode = state.activeTool === 'artboard' ? 2 : state.activeTool === 'select' ? 1 : 0;
    if (
      artboardsG.childNodes.length === 0 ||
      !lastArtboardRenderKey ||
      lastArtboardRenderKey.doc !== state.doc ||
      lastArtboardRenderKey.zoom !== state.zoom ||
      lastArtboardRenderKey.artToolMode !== artToolMode ||
      lastArtboardRenderKey.liveArtboards !== liveArtboards
    ) {
      renderArtboards();
      lastArtboardRenderKey = {
        doc: state.doc,
        zoom: state.zoom,
        artToolMode,
        liveArtboards,
      };
    }

    const isCutterTool = state.activeTool === 'objectCutter';
    const needsLayers =
      layersForceDirty ||
      layersG.childNodes.length === 0 ||
      !lastLayerRenderKey ||
      lastLayerRenderKey.doc !== state.doc ||
      lastLayerRenderKey.lowComplexity !== lowComplexity ||
      lastLayerRenderKey.isoGroup !== state.isolatedGroupId ||
      lastLayerRenderKey.isoItem !== state.isolatedItem ||
      lastLayerRenderKey.optPreviewObj !== state.optPreviewObj ||
      lastLayerRenderKey.isCutter !== isCutterTool ||
      (isCutterTool && lastLayerRenderKey.cutterSession !== state.objectCutterSession);

    if (needsLayers) {
      layersForceDirty = false;
      renderLayersSelective(lowComplexity);
      lastLayerRenderKey = {
        doc: state.doc,
        lowComplexity,
        isoGroup: state.isolatedGroupId,
        isoItem: state.isolatedItem,
        optPreviewObj: state.optPreviewObj,
        isCutter: isCutterTool,
        cutterSession: isCutterTool ? state.objectCutterSession : null,
      };
    }

    const isPencilTool = state.activeTool === 'pencil';
    const hasZoomDependentGridOverlay =
      (state.doc.guides && state.doc.guides.length > 0) ||
      (isPencilTool && state.doc.symmetryMode !== 'none');
    if (
      !lastGridRenderKey ||
      lastGridRenderKey.doc !== state.doc ||
      lastGridRenderKey.isPencil !== isPencilTool ||
      (hasZoomDependentGridOverlay && lastGridRenderKey.zoom !== state.zoom)
    ) {
      renderGridAndSymmetry();
      lastGridRenderKey = {
        doc: state.doc,
        zoom: state.zoom,
        isPencil: isPencilTool,
      };
    }

    if (snapGuides.length > 0 || snapIndicators.length > 0 || snapG.childNodes.length > 0) {
      renderSnapGuides();
    }

    if (state.textEdit) {
      syncTextInputFromState();
    }
    if (prevTool === 'eyedropper' && state.activeTool !== 'eyedropper') {
      eyedropperCursor = null;
      loupeOverlay.hide();
    }
    if (prevTool === 'lasso' && state.activeTool !== 'lasso') {
      lassoLiveAnalysis = null;
    }
    if (prevTool === 'pencil' && state.activeTool !== 'pencil') {
      pencilCursorWorld = null;
    }
    if (prevTool === 'glassHeat' && state.activeTool !== 'glassHeat') {
      glassHeatCursor = null;
    }
    if (prevTool === 'compass' && state.activeTool !== 'compass') {
      compassHoverPart = null;
      compassSweepPreview = null;
    }
    if (prevTool === 'shapeBuilder' && state.activeTool !== 'shapeBuilder') {
      sbHoverRegionId = null;
      sbDragRegionIds = [];
      sbDragStroke = [];
      sbDragAlt = false;
    }
    if (prevTool === 'dimension' && state.activeTool !== 'dimension') {
      dimPending = null;
      dimHoverWorld = null;
      dimHoverSnap = null;
    }
    if (state.activeTool === 'compass' && state.doc && (!state.compassConfig || !state.compassConfig.initialized)) {
      const activeArt = state.doc.artboards.find((a) => a.id === state.doc.activeArtboardId) || state.doc.artboards[0];
      const cx = activeArt ? activeArt.x + activeArt.width * 0.5 : 400;
      const cy = activeArt ? activeArt.y + activeArt.height * 0.5 : 300;
      const initR = activeArt ? Math.max(40, Math.min(220, Math.round(Math.min(activeArt.width, activeArt.height) * 0.24))) : 120;
      const nextCfg = normalizeCompassConfig({
        ...DEFAULT_COMPASS_CONFIG,
        ...(state.compassConfig || {}),
        centerX: cx,
        centerY: cy,
        radius: initR,
        initialized: true,
      });
      state.compassConfig = nextCfg;
      callbacks.onCompassConfigChange?.(nextCfg);
    }
    if (isPenToolActive(prevTool) && !isPenToolActive(state.activeTool)) {
      penAnchors = [];
      penCursor = null;
      penHoverContourHit = null;
      penHoverVertexBridge = null;
      penFlipArc = false;
      penDraggingHandle = false;
      penRepositionLast = false;
      penSegmentDragActive = false;
      pendingPenTouch = null;
      penPreGestureSnapshot = null;
      callbacks.onPenStateChange?.(0);
    }
    if (state.activeTool === 'eyedropper' && state.doc) {
      const activeArt = state.doc.artboards.find((a) => a.id === state.doc.activeArtboardId) || state.doc.artboards[0];
      if (activeArt) compositeSampler.ensureArtboardRaster(state.doc, activeArt, { zoom: state.zoom, onReady: handleEyedropperRasterReady });
      if (prevEyedropperCfg !== state.eyedropperConfig && eyedropperCursor) {
        updateEyedropperLoupe(
          eyedropperCursor.clientX,
          eyedropperCursor.clientY,
          eyedropperCursor.worldPt,
          drag.kind !== 'eyedropperArea',
          eyedropperCursor.altKey,
          eyedropperCursor.isTouch
        );
      }
    }
    if (state.activeTool === 'objectCutter') {
      updateObjectCutterPreview(true);
    }
    if (state.activeTool === 'knife' && prevKnifeCfg !== state.knifeConfig && (knifeStagedStrokes.length > 0 || knifeActiveStroke.length > 0)) {
      updateKnifePreview();
    } else {
      renderPreviewAndOverlays();
    }
  }

  function commitCompassDraft(cfgOverride = null, sweepOverride = null) {
    const baseDoc = state.doc;
    if (!baseDoc) return null;
    const cfg = normalizeCompassConfig(cfgOverride || state.compassConfig);
    const built = buildCompassDraftObjects(baseDoc, cfg, sweepOverride);
    const next = cloneDeep(baseDoc);
    built.objects.forEach((o) => {
      next.objects[o.id] = o;
    });
    const layer = next.layers.find((l) => l.id === next.activeLayerId) ?? next.layers[0];
    if (layer && built.rootObject) {
      layer.objectIds.push(built.rootObject.id);
    }
    state.doc = next;
    snapCache.invalidate();
    callbacks.onCommitDoc?.(next, built.label, { selectIds: built.selectedIds });
    callbacks.onSelectIds?.(built.selectedIds);
    if (!cfg.keepAfterDraw) {
      callbacks.onCompassExit?.();
    }
    return built;
  }

  return {
    el: root,
    update,
    confirmKnife,
    undoKnifePoint,
    cancelKnife,
    commitCompassDraft,
    finalizePenPath,
    undoLastPenPoint,
    cancelPenPath,
    getPenAnchorsCount: () => penAnchors.length,
    setLiveSelectionOverrides,
    clearLiveSelectionOverrides,
    moveLightTo,
    applyDeferredLightingEffect,
    focusTextInput,
    flushTypingCommit,
    getViewportSize,
    clientToWorld,
    worldToClient,
    setPathEraserOverlay: (nextOverlay) => {
      pathEraserOverlay = nextOverlay || null;
      renderPreviewAndOverlays();
    },
    setLivePaintPreviewCells: (cells) => {
      livePaintPreviewCells = Array.isArray(cells) ? cells : [];
      renderPreviewAndOverlays();
    },
    setWidthToolOverlay: (nextOverlay) => {
      widthToolOverlay = nextOverlay || null;
      renderPreviewAndOverlays();
    },
    setNeuralShapeOverlay: (nextOverlay) => {
      neuralShapeOverlay = nextOverlay || null;
      renderPreviewAndOverlays();
    },
    setSymmetrySnapGuides: (guides, indicators = []) => {
      snapGuides = Array.isArray(guides) ? guides : [];
      snapIndicators = Array.isArray(indicators) ? indicators : [];
      renderSnapGuides();
    },
    refreshGuidesLayer: () => {
      renderGridAndSymmetry();
      renderPreviewAndOverlays();
    },
    cancelDimensionPending: () => {
      dimPending = null;
      emitDimensionStep();
      renderPreviewAndOverlays();
    },
    hasDimensionPending: () => Boolean(dimPending),
    getCompositeSampler: () => compositeSampler,
    getLiquidGlassBackend: () => lgRendererManager.getActiveBackend(),
    getRenderDiagnostics: () => {
      const vp = getViewportSize();
      return lgRendererManager.getDiagnostics(state.doc, vp.width, vp.height);
    },
    reconnectWebGL2: () => {
      const res = lgRendererManager.reconnectWebGL2({ preferredMode: state.liquidGlassRenderer === 'auto' ? 'auto' : 'webgl2' });
      const activeCanvas = lgRendererManager.getCanvasElement();
      if (activeCanvas) {
        applyLayerBoxToEl(activeCanvas, lastGpuLayerBox);
      }
      if (typeof objectCache?.clear === 'function') objectCache.clear();
      renderPreviewAndOverlays();
      return res;
    },
    setRenderSuspended: (flag) => lgRendererManager.setSuspended(flag),
    destroy: () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      if (lightingRafId !== null) window.cancelAnimationFrame(lightingRafId);
      cancelProceduralRefinement();
      cancelLiveSelectionOverridesRaf();
      cancelLgLightRefresh();
      cancelBackdropLiveRefresh();
      lgRendererManager.destroy();
      if (typingUndoTimer) window.clearTimeout(typingUndoTimer);
      loupeOverlay.destroy();
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerCancel);
      window.removeEventListener('blur', handleWindowBlur);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
    },
  };
}
