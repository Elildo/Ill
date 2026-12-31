/**
 * Pixel Studio — Dedicated Pixel-by-Pixel Artboard Editor & Android Vector Drawable Converter.
 * Zero new dependencies, uses Illustra Studio semantic theme tokens and reuses existing
 * Vector Drawable preview/validation engines.
 */

import { el } from '../core/dom.js';
import { sanitizeAndroidResourceName } from '../export/vectorDrawableStyles.js';
import { icon } from '../ui/icons.js';
import {
  applyAlphaAndQuantization,
  applySymmetryCoords,
  buffersEqual,
  clampByte,
  clampGridDim,
  clearPixelBuffer,
  clonePixelBuffer,
  createPixelBuffer,
  drawEllipse,
  drawLine,
  drawRect,
  extractAutoPalette,
  floodFill,
  getEllipseCoords,
  getLineCoords,
  getPixel,
  getRectCoords,
  hexToRgba,
  isBufferEmpty,
  pixelBufferToPngBlob,
  rgbaToHex,
  setPixelWithSymmetry,
} from './pixelEngine.js';
import {
  captureArtboardReferenceCanvas,
  sampleReferenceCanvasToBuffer,
} from './pixelRasterizer.js';
import {
  convertPixelBufferToVectorDrawable,
  formatByteSize,
} from './pixelToVectorDrawable.js';

const MAX_UNDO_STEPS = 40;
const PRESET_RESOLUTIONS = [24, 32, 48, 64];
const QUANTIZE_OPTIONS = [
  { label: 'Exata', value: 0 },
  { label: '8', value: 8 },
  { label: '16', value: 16 },
  { label: '24', value: 24 },
  { label: '32', value: 32 },
];

const TOOL_DEFS = [
  { id: 'pencil', label: 'Lápis', shortcut: 'B', icon: 'pencil' },
  { id: 'eraser', label: 'Borracha', shortcut: 'E', icon: 'pathEraser' },
  { id: 'fill', label: 'Balde', shortcut: 'G', icon: 'livePaint' },
  { id: 'eyedropper', label: 'Conta-gotas', shortcut: 'I', icon: 'eyedropper' },
  { id: 'line', label: 'Linha', shortcut: 'L', icon: 'line' },
  { id: 'rect', label: 'Retângulo', shortcut: 'R', icon: 'rect' },
  { id: 'ellipse', label: 'Elipse', shortcut: 'O', icon: 'circle' },
];

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function highlightAttributes(attrsPart) {
  const attrRe = /(\s+)([a-zA-Z0-9:_-]+)(\s*=\s*)("[^"]*"|'[^']*')/g;
  let result = '';
  let lastIndex = 0;
  let match;
  while ((match = attrRe.exec(attrsPart)) !== null) {
    if (match.index > lastIndex) {
      result += escapeHtml(attrsPart.slice(lastIndex, match.index));
    }
    const [, sp, name, eq, val] = match;
    result += `${escapeHtml(sp)}<span class="xml-tok-attr">${escapeHtml(name)}</span>${escapeHtml(eq)}<span class="xml-tok-val">${escapeHtml(val)}</span>`;
    lastIndex = attrRe.lastIndex;
  }
  if (lastIndex < attrsPart.length) {
    result += escapeHtml(attrsPart.slice(lastIndex));
  }
  return result;
}

function highlightXml(xml) {
  const tokens = String(xml || '').split(/(<\/?[a-zA-Z0-9:_-]+(?:\s+[^<>]*)?\/?>)/g);
  return tokens
    .map((part) => {
      if (!part) return '';
      if (part.startsWith('<')) {
        const m = part.match(/^(<\/?\s*[a-zA-Z0-9:_-]+)([\s\S]*?)(\/?>)$/);
        if (!m) return escapeHtml(part);
        const [, openTag, attrsPart, closeBracket] = m;
        const attrs = highlightAttributes(attrsPart);
        return `<span class="xml-tok-tag">${escapeHtml(openTag)}</span>${attrs}<span class="xml-tok-tag">${escapeHtml(closeBracket)}</span>`;
      }
      return escapeHtml(part);
    })
    .join('');
}

function triggerDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

/**
 * Opens the dedicated Pixel Studio modal for the active artboard.
 */
export function openPixelStudioModal({ doc, artboard, onInsertObjects, onNotify }) {
  const activeArt = artboard || doc?.artboards?.find((a) => a.id === doc.activeArtboardId) || doc?.artboards?.[0];
  if (!doc || !activeArt) {
    onNotify?.('Nenhuma prancha ativa disponível para o Pixel Studio.', 'warning');
    return;
  }

  const notify = (msg, type = 'info') => onNotify?.(msg, type);

  // Core studio session state
  let gridW = 32;
  let gridH = 32;
  let presetMode = '32'; // '24' | '32' | '48' | '64' | 'custom'
  let lockAspect = true;
  const artAspect = Math.max(0.1, (Number(activeArt.width) || 1) / Math.max(1, Number(activeArt.height) || 1));

  let samplingMode = 'area'; // 'area' | 'nearest' | 'threshold'
  let maxColors = 0; // 0 = exact
  let alphaThreshold = 1;

  let refCanvas = null;
  let refEmpty = false;
  let loadState = 'loading'; // 'loading' | 'ready' | 'error'
  let loadErrorMsg = '';

  let originalBuf = createPixelBuffer(gridW, gridH);
  let buf = createPixelBuffer(gridW, gridH);
  let undoStack = [];
  let redoStack = [];
  let hasManualEdits = false;
  let pendingResampleAction = null;

  // Editing tool state
  let activeTool = 'pencil';
  let shapeFilled = false;
  let symH = false;
  let symV = false;
  let showGrid = true;
  let onionOpacity = 0.22; // 0..1
  let activeColor = { r: 135, g: 82, b: 252, a: 255 }; // #8752FC
  let recentColors = [];
  let autoPalette = [];

  // Android Vector Drawable export state
  let resourceName = sanitizeAndroidResourceName(
    activeArt.name && activeArt.name !== 'Prancheta 1' ? `${doc.name}_${activeArt.name}` : doc.name,
    'ic_pixel_art'
  );
  let dpWidth = 32;
  let dpHeight = 32;
  let mergeMode = 'rects'; // 'rects' (anterior) | 'merged' (pixels iguais em um objeto só)
  let vdResult = null;
  let vdConvertTimer = null;
  let xmlExpanded = false;
  let mobileTab = 'edit'; // 'edit' | 'export'
  let copiedFeedback = false;

  // Canvas viewport state
  let zoom = 14; // screen pixels per grid cell
  let panX = 0;
  let panY = 0;
  let spaceHeld = false;
  let hoverCell = null;
  let dragStartCell = null;
  let dragCurrentCell = null;
  let lastDrawCell = null;
  let strokeSnapshot = null;
  let isDrawing = false;
  let isPanning = false;
  let isEyedropperSampling = false;
  let panStartScreen = null;
  let panStartOffset = null;

  // Multi-touch tracking (pinch zoom/pan without zigzag strokes)
  const activePointers = new Map();
  let pinchBlockedUntilZero = false;
  let pinchStartDist = 0;
  let pinchStartZoom = 14;
  let pinchStartCenter = { x: 0, y: 0 };
  let pinchStartPan = { x: 0, y: 0 };

  // Reusable offscreen buffer canvas for crisp nearest-neighbor blitting
  const blitCanvas = document.createElement('canvas');
  blitCanvas.width = gridW;
  blitCanvas.height = gridH;
  const blitCtx = blitCanvas.getContext('2d');

  // Root modal elements
  const backdrop = el('div', { className: 'modal-backdrop px-backdrop' });
  const dialog = el('div', { className: 'modal-dialog px-dialog studio-card', role: 'dialog', 'aria-label': 'Pixel Studio' });

  // Header dynamic refs
  const headerMetaEl = el('span', { className: 'px-header-meta font-mono-num' }, 'Rasterizando...');
  const undoBtn = el('button', { className: 'px-icon-btn', title: 'Desfazer (Ctrl+Z)', disabled: true }, icon('undo', 15));
  const redoBtn = el('button', { className: 'px-icon-btn', title: 'Refazer (Ctrl+Shift+Z)', disabled: true }, icon('redo', 15));
  const restoreBtn = el('button', { className: 'px-icon-btn', title: 'Restaurar rasterização original' }, icon('rotateCcw', 15));
  const clearBtn = el('button', { className: 'px-icon-btn', title: 'Limpar grade' }, icon('trash', 15));
  const closeBtn = el('button', { className: 'px-icon-btn', title: 'Fechar (Esc)' }, icon('close', 16));

  // Main body containers
  const toolRailEl = el('div', { className: 'px-tool-rail' });
  const stageWrapEl = el('div', { className: 'px-stage-wrap' });
  const canvasEl = el('canvas', { className: 'px-canvas' });
  const canvasCtx = canvasEl.getContext('2d');
  const stageOverlayEl = el('div', { className: 'px-stage-overlay' });
  const stageHudEl = el('div', { className: 'px-stage-hud font-mono-num' });
  const inspectorEl = el('aside', { className: 'px-inspector' });
  const mobileTabsEl = el('div', { className: 'px-mobile-tabs' });
  const confirmBarEl = el('div', { className: 'px-confirm-bar', hidden: true });
  const workspaceEl = el('div', { className: 'px-workspace' });

  // Preview/XML refs updated without rebuilding full inspector
  let vdPreviewViewportEl = null;
  let vdStatsLineEl = null;
  let vdValidationEl = null;
  let vdXmlCodeEl = null;
  let paletteHostEl = null;
  let warningHostEl = null;
  let copyXmlBtn = null;
  let zoomLabelEl = null;
  let coordLabelEl = null;
  let customWInput = null;
  let customHInput = null;
  let colorInputEl = null;
  let alphaSliderEl = null;
  let alphaValueEl = null;
  let colorHexLabelEl = null;
  let activeSwatchEl = null;
  let onionSliderEl = null;
  let onionValueEl = null;

  const isClosed = { current: false };

  function pushUndo(snapshot) {
    if (!snapshot) return;
    undoStack.push(clonePixelBuffer(snapshot));
    if (undoStack.length > MAX_UNDO_STEPS) undoStack.shift();
    redoStack = [];
    updateHistoryButtons();
  }

  function updateHistoryButtons() {
    undoBtn.disabled = undoStack.length === 0;
    redoBtn.disabled = redoStack.length === 0;
  }

  function handleUndo() {
    if (undoStack.length === 0) return;
    redoStack.push(clonePixelBuffer(buf));
    buf = undoStack.pop();
    if (buffersEqual(buf, originalBuf)) hasManualEdits = false;
    updateHistoryButtons();
    refreshPalette();
    scheduleVectorConversion();
    renderCanvas();
  }

  function handleRedo() {
    if (redoStack.length === 0) return;
    undoStack.push(clonePixelBuffer(buf));
    buf = redoStack.pop();
    hasManualEdits = !buffersEqual(buf, originalBuf);
    updateHistoryButtons();
    refreshPalette();
    scheduleVectorConversion();
    renderCanvas();
  }

  function rememberColor(rgba) {
    const hex = rgbaToHex(rgba);
    const key = `${hex}:${rgba.a}`;
    recentColors = [
      { ...rgba, hex, key },
      ...recentColors.filter((c) => c.key !== key),
    ].slice(0, 12);
    renderPaletteSection();
  }

  function setActiveColor(rgba, pushRecent = false) {
    activeColor = {
      r: clampByte(rgba.r),
      g: clampByte(rgba.g),
      b: clampByte(rgba.b),
      a: clampByte(rgba.a ?? 255),
    };
    const hex = rgbaToHex(activeColor);
    if (colorInputEl) colorInputEl.value = hex.toLowerCase();
    if (alphaSliderEl) alphaSliderEl.value = String(Math.round((activeColor.a / 255) * 100));
    if (alphaValueEl) alphaValueEl.textContent = `${Math.round((activeColor.a / 255) * 100)}%`;
    if (colorHexLabelEl) colorHexLabelEl.textContent = hex;
    if (activeSwatchEl) {
      activeSwatchEl.style.background = `rgba(${activeColor.r},${activeColor.g},${activeColor.b},${(activeColor.a / 255).toFixed(3)})`;
    }
    if (pushRecent) rememberColor(activeColor);
    renderPaletteSection();
  }

  function fitZoomToStage() {
    const rect = stageWrapEl.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const pad = 48;
    const zx = (rect.width - pad) / Math.max(1, gridW);
    const zy = (rect.height - pad) / Math.max(1, gridH);
    zoom = Math.max(2, Math.min(40, Math.floor(Math.min(zx, zy) * 10) / 10));
    panX = 0;
    panY = 0;
    updateHud();
    renderCanvas();
  }

  function updateHud() {
    if (zoomLabelEl) {
      zoomLabelEl.textContent = `${Math.round(zoom * 100)}%`;
    }
    if (coordLabelEl) {
      if (hoverCell && hoverCell.x >= 0 && hoverCell.y >= 0 && hoverCell.x < gridW && hoverCell.y < gridH) {
        if (activeTool === 'eyedropper') {
          const px = getPixel(buf, hoverCell.x, hoverCell.y);
          const colorInfo = px.a > 0 ? rgbaToHex(px) : 'Transparente';
          coordLabelEl.textContent = `X ${hoverCell.x} · Y ${hoverCell.y} · ${colorInfo}`;
        } else {
          coordLabelEl.textContent = `X ${hoverCell.x} · Y ${hoverCell.y}`;
        }
      } else {
        coordLabelEl.textContent = `${gridW}×${gridH}`;
      }
    }
  }

  function updateHeaderMeta() {
    if (loadState === 'loading') {
      headerMetaEl.textContent = 'Rasterizando prancha...';
      return;
    }
    if (loadState === 'error') {
      headerMetaEl.textContent = 'Erro na rasterização';
      return;
    }
    const s = vdResult?.stats;
    if (s) {
      headerMetaEl.textContent = `${gridW}×${gridH} · ${s.colorCount} cores · ${s.pathCount} paths · ${formatByteSize(s.byteSize)}`;
    } else {
      headerMetaEl.textContent = `${gridW}×${gridH}`;
    }
  }

  function refreshPalette() {
    const res = extractAutoPalette(buf, { alphaThreshold: 1, maxColors: 48 });
    autoPalette = res.colors;
    renderPaletteSection();
    renderWarnings();
  }

  function renderWarnings() {
    if (!warningHostEl) return;
    warningHostEl.innerHTML = '';
    const msgs = [];
    if (Math.max(gridW, gridH) > 64) {
      msgs.push(`Grade ${gridW}×${gridH} acima de 64px pode gerar XML maior.`);
    }
    const uniqueCount = vdResult?.stats?.colorCount ?? autoPalette.length;
    if (uniqueCount > 200) {
      msgs.push(`${uniqueCount} cores detectadas — use Quantização (8–32) para enxugar o XML.`);
    }
    if (msgs.length === 0) {
      warningHostEl.hidden = true;
      return;
    }
    warningHostEl.hidden = false;
    msgs.forEach((m) => {
      warningHostEl.appendChild(
        el('div', { className: 'px-warning-note' }, [icon('alertTriangle', 12), el('span', {}, m)])
      );
    });
  }

  function scheduleVectorConversion(immediate = false) {
    if (vdConvertTimer) {
      clearTimeout(vdConvertTimer);
      vdConvertTimer = null;
    }
    const run = () => {
      if (isClosed.current) return;
      vdResult = convertPixelBufferToVectorDrawable(buf, {
        resourceName,
        dpWidth,
        dpHeight,
        mergeMode,
        alphaThreshold,
        includeNames: true,
        minSdk: 24,
      });
      updateHeaderMeta();
      renderVectorPanelOutputs();
      renderWarnings();
    };
    if (immediate) {
      run();
    } else {
      vdConvertTimer = setTimeout(run, 80);
    }
  }

  function applyResample(nextW, nextH, nextSampling, nextMaxColors, nextAlphaThreshold) {
    gridW = clampGridDim(nextW, gridW);
    gridH = clampGridDim(nextH, gridH);
    samplingMode = nextSampling;
    maxColors = nextMaxColors;
    alphaThreshold = nextAlphaThreshold;

    if (refCanvas && !refEmpty) {
      buf = sampleReferenceCanvasToBuffer(refCanvas, gridW, gridH, {
        samplingMode,
        maxColors,
        alphaThreshold,
      });
    } else {
      buf = createPixelBuffer(gridW, gridH);
    }
    originalBuf = clonePixelBuffer(buf);
    blitCanvas.width = gridW;
    blitCanvas.height = gridH;
    undoStack = [];
    redoStack = [];
    hasManualEdits = false;
    pendingResampleAction = null;
    confirmBarEl.hidden = true;
    dpWidth = gridW;
    dpHeight = gridH;

    if (customWInput) customWInput.value = String(gridW);
    if (customHInput) customHInput.value = String(gridH);

    updateHistoryButtons();
    refreshPalette();
    fitZoomToStage();
    renderInspector();
    scheduleVectorConversion(true);
  }

  function requestResample(label, executeFn) {
    if (hasManualEdits && !isBufferEmpty(buf)) {
      pendingResampleAction = executeFn;
      confirmBarEl.innerHTML = '';
      confirmBarEl.hidden = false;
      confirmBarEl.append(
        el('span', { className: 'px-confirm-text' }, `Reamostrar (${label}) substituirá suas edições manuais.`),
        el('div', { className: 'px-confirm-actions' }, [
          el(
            'button',
            {
              className: 'px-btn px-btn-ghost',
              onClick: () => {
                pendingResampleAction = null;
                confirmBarEl.hidden = true;
                renderInspector();
              },
            },
            'Cancelar'
          ),
          el(
            'button',
            {
              className: 'px-btn px-btn-primary',
              onClick: () => {
                const fn = pendingResampleAction;
                pendingResampleAction = null;
                confirmBarEl.hidden = true;
                fn?.();
              },
            },
            'Aplicar'
          ),
        ])
      );
      return;
    }
    executeFn();
  }

  async function initRasterization() {
    loadState = 'loading';
    loadErrorMsg = '';
    renderStageOverlay();
    updateHeaderMeta();

    try {
      const cap = await captureArtboardReferenceCanvas(doc, activeArt, {
        maxRefDim: 512,
        transparent: true,
      });
      if (isClosed.current) return;
      refCanvas = cap.canvas;
      refEmpty = cap.empty;
      loadState = 'ready';

      buf = refEmpty
        ? createPixelBuffer(gridW, gridH)
        : sampleReferenceCanvasToBuffer(refCanvas, gridW, gridH, {
            samplingMode,
            maxColors,
            alphaThreshold,
          });
      originalBuf = clonePixelBuffer(buf);
      blitCanvas.width = gridW;
      blitCanvas.height = gridH;
      undoStack = [];
      redoStack = [];
      hasManualEdits = false;
      updateHistoryButtons();

      refreshPalette();
      if (autoPalette.length > 0) {
        setActiveColor(autoPalette[0], false);
      } else {
        setActiveColor(activeColor, false);
      }

      renderStageOverlay();
      fitZoomToStage();
      scheduleVectorConversion(true);
    } catch (err) {
      if (isClosed.current) return;
      loadState = 'error';
      loadErrorMsg = err?.message || 'Falha ao rasterizar a prancha ativa.';
      renderStageOverlay();
      updateHeaderMeta();
    }
  }

  function renderStageOverlay() {
    stageOverlayEl.innerHTML = '';
    if (loadState === 'loading') {
      stageOverlayEl.hidden = false;
      stageOverlayEl.append(
        el('div', { className: 'px-overlay-box' }, [
          el('div', { className: 'px-spinner' }),
          el('span', {}, 'Capturando prancha fielmente...'),
        ])
      );
      return;
    }
    if (loadState === 'error') {
      stageOverlayEl.hidden = false;
      stageOverlayEl.append(
        el('div', { className: 'px-overlay-box' }, [
          icon('alertTriangle', 22),
          el('p', { className: 'px-overlay-msg' }, loadErrorMsg),
          el('div', { className: 'px-overlay-actions' }, [
            el('button', { className: 'px-btn px-btn-primary', onClick: () => initRasterization() }, 'Tentar novamente'),
            el(
              'button',
              {
                className: 'px-btn px-btn-ghost',
                onClick: () => {
                  refCanvas = null;
                  refEmpty = true;
                  loadState = 'ready';
                  buf = createPixelBuffer(gridW, gridH);
                  originalBuf = clonePixelBuffer(buf);
                  renderStageOverlay();
                  fitZoomToStage();
                  scheduleVectorConversion(true);
                },
              },
              'Iniciar grade vazia'
            ),
          ]),
        ])
      );
      return;
    }
    stageOverlayEl.hidden = true;
  }

  function screenToGridLayout() {
    const rect = stageWrapEl.getBoundingClientRect();
    const drawW = gridW * zoom;
    const drawH = gridH * zoom;
    const originX = (rect.width - drawW) / 2 + panX;
    const originY = (rect.height - drawH) / 2 + panY;
    return { rect, originX, originY, drawW, drawH };
  }

  function clientToCell(clientX, clientY) {
    const { rect, originX, originY } = screenToGridLayout();
    const lx = clientX - rect.left;
    const ly = clientY - rect.top;
    const x = Math.floor((lx - originX) / zoom);
    const y = Math.floor((ly - originY) / zoom);
    return { x, y, inside: x >= 0 && y >= 0 && x < gridW && y < gridH };
  }

  function getShapePreviewCoords() {
    if (!isDrawing || !dragStartCell || !dragCurrentCell) return null;
    if (activeTool === 'line') {
      return getLineCoords(dragStartCell.x, dragStartCell.y, dragCurrentCell.x, dragCurrentCell.y);
    }
    if (activeTool === 'rect') {
      return getRectCoords(dragStartCell.x, dragStartCell.y, dragCurrentCell.x, dragCurrentCell.y, shapeFilled);
    }
    if (activeTool === 'ellipse') {
      return getEllipseCoords(dragStartCell.x, dragStartCell.y, dragCurrentCell.x, dragCurrentCell.y, shapeFilled);
    }
    return null;
  }

  function renderCanvas() {
    const rect = stageWrapEl.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const targetW = Math.round(rect.width * dpr);
    const targetH = Math.round(rect.height * dpr);
    if (canvasEl.width !== targetW || canvasEl.height !== targetH) {
      canvasEl.width = targetW;
      canvasEl.height = targetH;
      canvasEl.style.width = `${rect.width}px`;
      canvasEl.style.height = `${rect.height}px`;
    }

    canvasCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    canvasCtx.clearRect(0, 0, rect.width, rect.height);

    const { originX, originY, drawW, drawH } = screenToGridLayout();

    // 1. Subtle checkerboard behind the grid (transparency indicator)
    const isLight = document.documentElement.style.colorScheme === 'light' ||
      document.documentElement.classList.contains('theme-liquid-controls-light') ||
      document.documentElement.classList.contains('theme-liquid-glass-light');
    const cA = isLight ? '#f4f6fa' : '#242731';
    const cB = isLight ? '#dfe4ee' : '#1b1d25';
    const cellPx = Math.max(6, Math.min(16, zoom >= 10 ? zoom / 2 : 8));

    canvasCtx.save();
    canvasCtx.beginPath();
    canvasCtx.rect(originX, originY, drawW, drawH);
    canvasCtx.clip();

    const cols = Math.ceil(drawW / cellPx);
    const rows = Math.ceil(drawH / cellPx);
    canvasCtx.fillStyle = cA;
    canvasCtx.fillRect(originX, originY, drawW, drawH);
    canvasCtx.fillStyle = cB;
    for (let r = 0; r < rows; r++) {
      for (let c = (r % 2); c < cols; c += 2) {
        canvasCtx.fillRect(originX + c * cellPx, originY + r * cellPx, cellPx, cellPx);
      }
    }

    // 2. Onion-skin original artboard reference underneath the pixel layer
    if (refCanvas && !refEmpty && onionOpacity > 0.005) {
      canvasCtx.globalAlpha = onionOpacity;
      canvasCtx.imageSmoothingEnabled = true;
      canvasCtx.drawImage(refCanvas, originX, originY, drawW, drawH);
      canvasCtx.globalAlpha = 1;
    }

    // 3. Crisp pixel buffer blit
    if (blitCanvas.width !== gridW || blitCanvas.height !== gridH) {
      blitCanvas.width = gridW;
      blitCanvas.height = gridH;
    }
    const imgData = new ImageData(new Uint8ClampedArray(buf.data), gridW, gridH);
    blitCtx.putImageData(imgData, 0, 0);
    canvasCtx.imageSmoothingEnabled = false;
    canvasCtx.drawImage(blitCanvas, originX, originY, drawW, drawH);

    // 4. Live shape drag preview (with symmetry)
    const previewCoords = getShapePreviewCoords();
    if (previewCoords && previewCoords.length > 0) {
      const fillStyle = `rgba(${activeColor.r},${activeColor.g},${activeColor.b},${(activeColor.a / 255).toFixed(3)})`;
      canvasCtx.fillStyle = fillStyle;
      for (let i = 0; i < previewCoords.length; i++) {
        const p = previewCoords[i];
        const symPts = applySymmetryCoords(p.x, p.y, gridW, gridH, symH, symV);
        for (let j = 0; j < symPts.length; j++) {
          const sp = symPts[j];
          if (sp.x < 0 || sp.y < 0 || sp.x >= gridW || sp.y >= gridH) continue;
          canvasCtx.fillRect(originX + sp.x * zoom, originY + sp.y * zoom, zoom, zoom);
        }
      }
    }

    // 5. Pixel grid lines (only when cell size >= 4px)
    if (showGrid && zoom >= 4) {
      canvasCtx.strokeStyle = isLight ? 'rgba(15, 23, 42, 0.12)' : 'rgba(255, 255, 255, 0.10)';
      canvasCtx.lineWidth = 1;
      canvasCtx.beginPath();
      for (let x = 1; x < gridW; x++) {
        const px = Math.round(originX + x * zoom) + 0.5;
        canvasCtx.moveTo(px, originY);
        canvasCtx.lineTo(px, originY + drawH);
      }
      for (let y = 1; y < gridH; y++) {
        const py = Math.round(originY + y * zoom) + 0.5;
        canvasCtx.moveTo(originX, py);
        canvasCtx.lineTo(originX + drawW, py);
      }
      canvasCtx.stroke();
    }

    // 6. Symmetry axis guides (only when active)
    if (symH) {
      const mx = Math.round(originX + drawW / 2) + 0.5;
      canvasCtx.strokeStyle = 'rgba(135, 82, 252, 0.9)';
      canvasCtx.lineWidth = 1.5;
      canvasCtx.setLineDash([5, 4]);
      canvasCtx.beginPath();
      canvasCtx.moveTo(mx, originY);
      canvasCtx.lineTo(mx, originY + drawH);
      canvasCtx.stroke();
      canvasCtx.setLineDash([]);
    }
    if (symV) {
      const my = Math.round(originY + drawH / 2) + 0.5;
      canvasCtx.strokeStyle = 'rgba(199, 252, 82, 0.9)';
      canvasCtx.lineWidth = 1.5;
      canvasCtx.setLineDash([5, 4]);
      canvasCtx.beginPath();
      canvasCtx.moveTo(originX, my);
      canvasCtx.lineTo(originX + drawW, my);
      canvasCtx.stroke();
      canvasCtx.setLineDash([]);
    }

    // 7. Hover cell highlight (with mirrored symmetry markers)
    if (hoverCell && hoverCell.inside && !isPanning && !spaceHeld) {
      const pts = applySymmetryCoords(hoverCell.x, hoverCell.y, gridW, gridH, symH, symV);
      for (let i = 0; i < pts.length; i++) {
        const p = pts[i];
        const rx = originX + p.x * zoom;
        const ry = originY + p.y * zoom;
        canvasCtx.strokeStyle = i === 0 ? 'rgba(255,255,255,0.95)' : 'rgba(166,125,255,0.85)';
        canvasCtx.lineWidth = i === 0 ? 1.5 : 1;
        canvasCtx.strokeRect(rx + 0.75, ry + 0.75, Math.max(1, zoom - 1.5), Math.max(1, zoom - 1.5));
        if (i === 0) {
          canvasCtx.strokeStyle = 'rgba(0,0,0,0.65)';
          canvasCtx.lineWidth = 1;
          canvasCtx.strokeRect(rx + 2, ry + 2, Math.max(1, zoom - 4), Math.max(1, zoom - 4));
        }
      }
    }

    canvasCtx.restore();

    // 8. Crisp outer border around the pixel artboard
    canvasCtx.strokeStyle = isLight ? 'rgba(15, 23, 42, 0.25)' : 'rgba(255, 255, 255, 0.22)';
    canvasCtx.lineWidth = 1;
    canvasCtx.strokeRect(
      Math.round(originX) - 0.5,
      Math.round(originY) - 0.5,
      Math.round(drawW) + 1,
      Math.round(drawH) + 1
    );
  }

  function renderToolRail() {
    toolRailEl.innerHTML = '';

    for (const tool of TOOL_DEFS) {
      const btn = el(
        'button',
        {
          className: `px-tool-btn${activeTool === tool.id ? ' active' : ''}`,
          title: `${tool.label} (${tool.shortcut})`,
          'aria-label': tool.label,
          onClick: () => {
            activeTool = tool.id;
            renderToolRail();
          },
        },
        [icon(tool.icon, 16)]
      );
      toolRailEl.appendChild(btn);
    }

    toolRailEl.appendChild(el('div', { className: 'px-tool-sep' }));

    // Fill/Outline toggle for rect/ellipse
    const fillToggle = el(
      'button',
      {
        className: `px-tool-btn${shapeFilled ? ' active' : ''}`,
        title: shapeFilled ? 'Forma: Preenchida' : 'Forma: Contorno',
        'aria-label': 'Alternar contorno ou preenchido',
        onClick: () => {
          shapeFilled = !shapeFilled;
          renderToolRail();
        },
      },
      [
        el('span', { className: 'px-shape-glyph', 'data-filled': String(shapeFilled) }),
      ]
    );
    toolRailEl.appendChild(fillToggle);

    toolRailEl.appendChild(el('div', { className: 'px-tool-sep' }));

    // Symmetry H & V toggles
    toolRailEl.append(
      el(
        'button',
        {
          className: `px-tool-btn${symH ? ' active-accent' : ''}`,
          title: 'Simetria Horizontal (H)',
          'aria-label': 'Simetria Horizontal',
          onClick: () => {
            symH = !symH;
            renderToolRail();
            renderCanvas();
          },
        },
        [icon('flipH', 16)]
      ),
      el(
        'button',
        {
          className: `px-tool-btn${symV ? ' active-lime' : ''}`,
          title: 'Simetria Vertical (V)',
          'aria-label': 'Simetria Vertical',
          onClick: () => {
            symV = !symV;
            renderToolRail();
            renderCanvas();
          },
        },
        [icon('flipV', 16)]
      ),
      el('div', { className: 'px-tool-sep' }),
      el(
        'button',
        {
          className: `px-tool-btn${showGrid ? ' active' : ''}`,
          title: 'Mostrar/Ocultar grade de pixels',
          'aria-label': 'Alternar grade',
          onClick: () => {
            showGrid = !showGrid;
            renderToolRail();
            renderCanvas();
          },
        },
        [icon('grid', 16)]
      )
    );
  }

  function renderPaletteSection() {
    if (!paletteHostEl) return;
    paletteHostEl.innerHTML = '';

    const activeHex = rgbaToHex(activeColor);

    if (autoPalette.length > 0) {
      const autoGrid = el('div', { className: 'px-swatch-grid' });
      for (const c of autoPalette.slice(0, 32)) {
        const selected = c.hex === activeHex && c.a === activeColor.a;
        autoGrid.appendChild(
          el('button', {
            className: `px-swatch${selected ? ' selected' : ''}`,
            title: `${c.hex}${c.a < 255 ? ` · α ${Math.round((c.a / 255) * 100)}%` : ''} (${c.count} px)`,
            style: { background: `rgba(${c.r},${c.g},${c.b},${(c.a / 255).toFixed(3)})` },
            onClick: () => setActiveColor(c, true),
          })
        );
      }
      paletteHostEl.append(
        el('div', { className: 'px-sub-label' }, `Paleta da prancha (${autoPalette.length})`),
        autoGrid
      );
    } else {
      paletteHostEl.appendChild(
        el('div', { className: 'px-empty-note' }, 'Grade vazia — desenhe ou escolha uma cor abaixo.')
      );
    }

    if (recentColors.length > 0) {
      const recGrid = el('div', { className: 'px-swatch-grid px-swatch-recent' });
      for (const c of recentColors) {
        recGrid.appendChild(
          el('button', {
            className: 'px-swatch',
            title: `${c.hex}${c.a < 255 ? ` · α ${Math.round((c.a / 255) * 100)}%` : ''}`,
            style: { background: `rgba(${c.r},${c.g},${c.b},${(c.a / 255).toFixed(3)})` },
            onClick: () => setActiveColor(c, false),
          })
        );
      }
      paletteHostEl.append(el('div', { className: 'px-sub-label' }, 'Recentes'), recGrid);
    }
  }

  function renderVectorPanelOutputs() {
    if (!vdResult) return;

    if (vdPreviewViewportEl) {
      vdPreviewViewportEl.innerHTML = vdResult.previewSvg;
      const svgEl = vdPreviewViewportEl.querySelector('svg');
      if (svgEl) {
        svgEl.style.shapeRendering = 'crispEdges';
        svgEl.style.width = '100%';
        svgEl.style.height = '100%';
        svgEl.style.maxWidth = '132px';
        svgEl.style.maxHeight = '132px';
      }
    }

    if (vdStatsLineEl) {
      const s = vdResult.stats;
      vdStatsLineEl.textContent = vdResult.mergeMode === 'merged'
        ? `${s.colorCount} cores · ${s.pathCount} obj. · ${s.contourCount} cont. · -${s.reductionPct}% · ${formatByteSize(s.byteSize)}`
        : `${s.colorCount} cores · ${s.pathCount} paths · ${s.rectCount} ret. · -${s.reductionPct}% · ${formatByteSize(s.byteSize)}`;
    }

    if (vdValidationEl) {
      const v = vdResult.validation;
      if (v.valid) {
        vdValidationEl.className = 'px-validation ok';
        vdValidationEl.innerHTML = '';
        vdValidationEl.append(icon('check', 12), el('span', {}, v.warnings.length ? `XML válido (${v.warnings.length} aviso)` : 'XML válido para Android Studio'));
      } else {
        vdValidationEl.className = 'px-validation err';
        vdValidationEl.innerHTML = '';
        vdValidationEl.append(icon('alertTriangle', 12), el('span', {}, v.errors[0] || 'Erro de validação XML'));
      }
    }

    if (vdXmlCodeEl) {
      vdXmlCodeEl.innerHTML = highlightXml(vdResult.xml);
    }
  }

  function renderInspector() {
    inspectorEl.innerHTML = '';

    // --- Section 1: Resolution & Rasterization ---
    const resSection = el('section', { className: 'px-section' });
    resSection.appendChild(el('div', { className: 'px-section-title' }, 'Grade & Rasterização'));

    const presetRow = el('div', { className: 'px-seg-row' });
    for (const dim of PRESET_RESOLUTIONS) {
      const isAct = presetMode === String(dim);
      presetRow.appendChild(
        el(
          'button',
          {
            className: `px-seg-btn font-mono-num${isAct ? ' active' : ''}`,
            onClick: () => {
              presetMode = String(dim);
              const nextH = lockAspect ? clampGridDim(Math.round(dim / artAspect)) : dim;
              requestResample(`${dim}×${nextH}`, () => applyResample(dim, nextH, samplingMode, maxColors, alphaThreshold));
            },
          },
          `${dim}`
        )
      );
    }
    presetRow.appendChild(
      el(
        'button',
        {
          className: `px-seg-btn${presetMode === 'custom' ? ' active' : ''}`,
          onClick: () => {
            presetMode = 'custom';
            renderInspector();
          },
        },
        'Livre'
      )
    );
    resSection.appendChild(presetRow);

    if (presetMode === 'custom') {
      customWInput = el('input', {
        type: 'number',
        min: 4,
        max: 256,
        className: 'studio-input font-mono-num px-dim-input',
        value: String(gridW),
        onChange: (e) => {
          const nw = clampGridDim(e.target.value, gridW);
          e.target.value = String(nw);
          if (lockAspect && customHInput) {
            const nh = clampGridDim(Math.round(nw / artAspect), gridH);
            customHInput.value = String(nh);
          }
        },
      });
      customHInput = el('input', {
        type: 'number',
        min: 4,
        max: 256,
        className: 'studio-input font-mono-num px-dim-input',
        value: String(gridH),
        onChange: (e) => {
          const nh = clampGridDim(e.target.value, gridH);
          e.target.value = String(nh);
          if (lockAspect && customWInput) {
            const nw = clampGridDim(Math.round(nh * artAspect), gridW);
            customWInput.value = String(nw);
          }
        },
      });

      resSection.appendChild(
        el('div', { className: 'px-custom-dims' }, [
          el('label', { className: 'px-mini-field' }, [el('span', {}, 'L'), customWInput]),
          el(
            'button',
            {
              className: `px-icon-btn${lockAspect ? ' active' : ''}`,
              title: lockAspect ? 'Proporção travada' : 'Proporção livre',
              onClick: () => {
                lockAspect = !lockAspect;
                renderInspector();
              },
            },
            icon(lockAspect ? 'lock' : 'unlock', 13)
          ),
          el('label', { className: 'px-mini-field' }, [el('span', {}, 'A'), customHInput]),
          el(
            'button',
            {
              className: 'px-btn px-btn-secondary',
              onClick: () => {
                const nw = clampGridDim(customWInput.value, gridW);
                const nh = clampGridDim(customHInput.value, gridH);
                requestResample(`${nw}×${nh}`, () => applyResample(nw, nh, samplingMode, maxColors, alphaThreshold));
              },
            },
            'OK'
          ),
        ])
      );
    }

    // Sampling & Quantization compact row
    const samplingSelect = el(
      'select',
      {
        className: 'studio-input px-compact-select',
        onChange: (e) => {
          const nextMode = e.target.value;
          requestResample(nextMode, () => applyResample(gridW, gridH, nextMode, maxColors, alphaThreshold));
        },
      },
      [
        el('option', { value: 'area' }, 'Área (Suave)'),
        el('option', { value: 'nearest' }, 'Nítido (Nearest)'),
        el('option', { value: 'threshold' }, 'Contraste (Limiar)'),
      ]
    );
    samplingSelect.value = samplingMode;

    const quantSelect = el(
      'select',
      {
        className: 'studio-input px-compact-select',
        onChange: (e) => {
          const nextMax = Number(e.target.value) || 0;
          if (hasManualEdits) {
            pushUndo(buf);
            buf = applyAlphaAndQuantization(buf, { alphaThreshold, maxColors: nextMax });
            maxColors = nextMax;
            refreshPalette();
            renderCanvas();
            scheduleVectorConversion(true);
          } else {
            applyResample(gridW, gridH, samplingMode, nextMax, alphaThreshold);
          }
        },
      },
      QUANTIZE_OPTIONS.map((opt) =>
        el('option', { value: String(opt.value) }, opt.value === 0 ? 'Cores: Exata' : `Máx. ${opt.label} cores`)
      )
    );
    quantSelect.value = String(maxColors);

    resSection.appendChild(
      el('div', { className: 'px-two-col' }, [samplingSelect, quantSelect])
    );

    // Onion-skin reference slider
    onionValueEl = el('span', { className: 'font-mono-num px-range-val' }, `${Math.round(onionOpacity * 100)}%`);
    onionSliderEl = el('input', {
      type: 'range',
      min: 0,
      max: 100,
      value: String(Math.round(onionOpacity * 100)),
      className: 'px-range',
      onInput: (e) => {
        onionOpacity = Number(e.target.value) / 100;
        if (onionValueEl) onionValueEl.textContent = `${e.target.value}%`;
        renderCanvas();
      },
    });
    resSection.appendChild(
      el('div', { className: 'px-range-row' }, [
        el('span', { className: 'px-sub-label' }, 'Prancha ao fundo'),
        onionSliderEl,
        onionValueEl,
      ])
    );

    warningHostEl = el('div', { className: 'px-warnings', hidden: true });
    resSection.appendChild(warningHostEl);

    // --- Section 2: Color & Auto Palette ---
    const colorSection = el('section', { className: 'px-section' });
    colorSection.appendChild(el('div', { className: 'px-section-title' }, 'Cor & Paleta'));

    const activeHex = rgbaToHex(activeColor);
    activeSwatchEl = el('span', {
      className: 'px-active-swatch',
      style: { background: `rgba(${activeColor.r},${activeColor.g},${activeColor.b},${(activeColor.a / 255).toFixed(3)})` },
    });
    colorInputEl = el('input', {
      type: 'color',
      className: 'px-color-native',
      value: activeHex.toLowerCase(),
      onInput: (e) => {
        const next = hexToRgba(e.target.value, activeColor.a);
        setActiveColor(next, false);
      },
      onChange: (e) => {
        const next = hexToRgba(e.target.value, activeColor.a);
        setActiveColor(next, true);
      },
    });
    colorHexLabelEl = el('span', { className: 'font-mono-num px-color-hex' }, activeHex);
    alphaValueEl = el('span', { className: 'font-mono-num px-range-val' }, `${Math.round((activeColor.a / 255) * 100)}%`);
    alphaSliderEl = el('input', {
      type: 'range',
      min: 5,
      max: 100,
      value: String(Math.round((activeColor.a / 255) * 100)),
      className: 'px-range',
      onInput: (e) => {
        activeColor = { ...activeColor, a: clampByte((Number(e.target.value) / 100) * 255) };
        if (alphaValueEl) alphaValueEl.textContent = `${e.target.value}%`;
        if (activeSwatchEl) {
          activeSwatchEl.style.background = `rgba(${activeColor.r},${activeColor.g},${activeColor.b},${(activeColor.a / 255).toFixed(3)})`;
        }
      },
    });

    colorSection.append(
      el('div', { className: 'px-color-picker-row' }, [
        el('label', { className: 'px-color-trigger', title: 'Escolher cor livre' }, [activeSwatchEl, colorInputEl]),
        colorHexLabelEl,
        alphaSliderEl,
        alphaValueEl,
      ])
    );

    paletteHostEl = el('div', { className: 'px-palette-host' });
    colorSection.appendChild(paletteHostEl);

    // --- Section 3: Android Vector Drawable Output ---
    const exportSection = el('section', { className: 'px-section px-export-section' });
    exportSection.appendChild(el('div', { className: 'px-section-title' }, 'Android Vector Drawable'));

    const resNameInput = el('input', {
      type: 'text',
      className: 'studio-input font-mono-num px-res-input',
      value: resourceName,
      placeholder: 'ic_pixel_art',
      onInput: (e) => {
        resourceName = sanitizeAndroidResourceName(e.target.value, 'ic_pixel_art');
        scheduleVectorConversion(false);
      },
    });
    const dpWInput = el('input', {
      type: 'number',
      min: 1,
      max: 1024,
      className: 'studio-input font-mono-num px-dim-input',
      value: String(dpWidth),
      onChange: (e) => {
        dpWidth = Math.max(1, Math.min(1024, Math.round(Number(e.target.value) || gridW)));
        e.target.value = String(dpWidth);
        scheduleVectorConversion(true);
      },
    });
    const dpHInput = el('input', {
      type: 'number',
      min: 1,
      max: 1024,
      className: 'studio-input font-mono-num px-dim-input',
      value: String(dpHeight),
      onChange: (e) => {
        dpHeight = Math.max(1, Math.min(1024, Math.round(Number(e.target.value) || gridH)));
        e.target.value = String(dpHeight);
        scheduleVectorConversion(true);
      },
    });

    const mergeModeRow = el('div', { className: 'px-seg-row px-seg-row-2', role: 'radiogroup', 'aria-label': 'Agrupamento de pixels' }, [
      el(
        'button',
        {
          type: 'button',
          className: `px-seg-btn${mergeMode === 'rects' ? ' active' : ''}`,
          role: 'radio',
          'aria-checked': String(mergeMode === 'rects'),
          title: 'Modo anterior: agrupa pixels da mesma cor em retângulos separados',
          onClick: () => {
            if (mergeMode === 'rects') return;
            mergeMode = 'rects';
            renderInspector();
            scheduleVectorConversion(true);
          },
        },
        'Retângulos'
      ),
      el(
        'button',
        {
          type: 'button',
          className: `px-seg-btn${mergeMode === 'merged' ? ' active' : ''}`,
          role: 'radio',
          'aria-checked': String(mergeMode === 'merged'),
          title: 'Novo modo: funde pixels de mesma cor em um único objeto contínuo, sem emendas',
          onClick: () => {
            if (mergeMode === 'merged') return;
            mergeMode = 'merged';
            renderInspector();
            scheduleVectorConversion(true);
          },
        },
        'Unificar cor'
      ),
    ]);

    exportSection.append(
      el('div', { className: 'px-res-row' }, [
        resNameInput,
        el('div', { className: 'px-dp-pair' }, [dpWInput, el('span', { className: 'px-dp-unit' }, '×'), dpHInput, el('span', { className: 'px-dp-unit' }, 'dp')]),
      ]),
      mergeModeRow
    );

    vdPreviewViewportEl = el('div', { className: 'px-vd-preview' });
    vdStatsLineEl = el('div', { className: 'px-vd-stats font-mono-num' }, '—');
    vdValidationEl = el('div', { className: 'px-validation ok' });

    const toggleXmlBtn = el(
      'button',
      {
        className: 'px-link-btn',
        onClick: () => {
          xmlExpanded = !xmlExpanded;
          xmlWrap.hidden = !xmlExpanded;
          toggleXmlBtn.textContent = xmlExpanded ? 'Ocultar código XML' : 'Ver código XML';
        },
      },
      xmlExpanded ? 'Ocultar código XML' : 'Ver código XML'
    );

    vdXmlCodeEl = el('pre', { className: 'px-xml-code font-mono-num' });
    const xmlWrap = el('div', { className: 'px-xml-wrap', hidden: !xmlExpanded }, [vdXmlCodeEl]);

    exportSection.append(
      el('div', { className: 'px-vd-preview-box' }, [
        vdPreviewViewportEl,
        el('div', { className: 'px-vd-meta' }, [
          el('span', { className: 'px-sub-label' }, 'Prévia real do XML'),
          vdStatsLineEl,
          vdValidationEl,
          toggleXmlBtn,
        ]),
      ]),
      xmlWrap
    );

    // Action buttons
    copyXmlBtn = el(
      'button',
      {
        className: 'px-btn px-btn-primary',
        onClick: async () => {
          if (!vdResult?.xml) return;
          try {
            await navigator.clipboard.writeText(vdResult.xml);
            copiedFeedback = true;
            copyXmlBtn.textContent = 'XML copiado!';
            notify('XML Android Vector Drawable copiado!', 'success');
            setTimeout(() => {
              if (!isClosed.current && copyXmlBtn) {
                copiedFeedback = false;
                copyXmlBtn.textContent = 'Copiar XML';
              }
            }, 1600);
          } catch {
            notify('Não foi possível copiar para a área de transferência.', 'warning');
          }
        },
      },
      copiedFeedback ? 'XML copiado!' : 'Copiar XML'
    );

    const downloadXmlBtn = el(
      'button',
      {
        className: 'px-btn px-btn-secondary',
        onClick: () => {
          if (!vdResult?.xml) return;
          const blob = new Blob([vdResult.xml], { type: 'application/xml;charset=utf-8' });
          triggerDownload(blob, `${sanitizeAndroidResourceName(resourceName, 'ic_pixel_art')}.xml`);
          notify(`${sanitizeAndroidResourceName(resourceName)}.xml baixado!`, 'success');
        },
      },
      'Baixar .xml'
    );

    const downloadPngBtn = el(
      'button',
      {
        className: 'px-btn px-btn-ghost',
        onClick: async () => {
          try {
            const scale = Math.max(1, Math.min(16, Math.round(512 / Math.max(gridW, gridH))));
            const blob = await pixelBufferToPngBlob(buf, scale);
            triggerDownload(blob, `${sanitizeAndroidResourceName(resourceName, 'pixel_art')}_${gridW}x${gridH}.png`);
            notify(`PNG pixelado (${gridW * scale}×${gridH * scale}) baixado!`, 'success');
          } catch (err) {
            notify(err?.message || 'Erro ao gerar PNG pixelado.', 'error');
          }
        },
      },
      'Baixar .png'
    );

    const insertBtn = el(
      'button',
      {
        className: 'px-btn px-btn-ghost',
        disabled: !onInsertObjects,
        onClick: () => {
          const totalShapes = (vdResult?.stats?.rectCount || 0) + (vdResult?.stats?.contourCount || 0);
          if (!vdResult || totalShapes === 0) {
            notify('Desenhe ao menos um pixel antes de inserir na prancha.', 'warning');
            return;
          }
          onInsertObjects?.(vdResult, activeArt);
          close();
        },
      },
      'Inserir na prancha'
    );

    exportSection.append(
      el('div', { className: 'px-action-grid' }, [copyXmlBtn, downloadXmlBtn, downloadPngBtn, insertBtn])
    );

    inspectorEl.append(resSection, colorSection, exportSection);
    renderPaletteSection();
    renderVectorPanelOutputs();
    renderWarnings();
  }

  function renderMobileTabs() {
    mobileTabsEl.innerHTML = '';
    mobileTabsEl.append(
      el(
        'button',
        {
          className: `px-mobile-tab${mobileTab === 'edit' ? ' active' : ''}`,
          onClick: () => {
            mobileTab = 'edit';
            workspaceEl.dataset.mobileTab = 'edit';
            renderMobileTabs();
            setTimeout(() => renderCanvas(), 20);
          },
        },
        'Editar'
      ),
      el(
        'button',
        {
          className: `px-mobile-tab${mobileTab === 'export' ? ' active' : ''}`,
          onClick: () => {
            mobileTab = 'export';
            workspaceEl.dataset.mobileTab = 'export';
            renderMobileTabs();
          },
        },
        'Exportar XML'
      )
    );
  }

  // --- Pointer / Touch Interaction (Mouse + Multi-touch Pinch/Pan) ---
  function abortStrokeForPinch() {
    if (isDrawing && strokeSnapshot) {
      buf = clonePixelBuffer(strokeSnapshot);
      renderCanvas();
    }
    isDrawing = false;
    isEyedropperSampling = false;
    strokeSnapshot = null;
    dragStartCell = null;
    dragCurrentCell = null;
    lastDrawCell = null;
  }

  function handlePointerDown(e) {
    if (loadState !== 'ready') return;
    canvasEl.setPointerCapture?.(e.pointerId);
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    // 2+ touches => automatic pinch-zoom / pan gesture, aborting any accidental stroke
    if (activePointers.size >= 2) {
      pinchBlockedUntilZero = true;
      abortStrokeForPinch();
      const pts = Array.from(activePointers.values());
      const dx = pts[1].x - pts[0].x;
      const dy = pts[1].y - pts[0].y;
      pinchStartDist = Math.max(10, Math.hypot(dx, dy));
      pinchStartZoom = zoom;
      pinchStartCenter = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
      pinchStartPan = { x: panX, y: panY };
      return;
    }

    if (pinchBlockedUntilZero) return;

    // Middle mouse or Space => pan
    if (e.button === 1 || spaceHeld) {
      isPanning = true;
      panStartScreen = { x: e.clientX, y: e.clientY };
      panStartOffset = { x: panX, y: panY };
      canvasEl.style.cursor = 'grabbing';
      return;
    }

    if (e.button !== 0 && e.pointerType === 'mouse') return;

    const cell = clientToCell(e.clientX, e.clientY);
    hoverCell = cell;
    updateHud();

    if (activeTool === 'eyedropper') {
      isEyedropperSampling = true;
      renderCanvas();
      return;
    }

    if (activeTool === 'fill') {
      if (cell.inside) {
        const snap = clonePixelBuffer(buf);
        const changed = floodFill(buf, cell.x, cell.y, activeColor, symH, symV);
        if (changed) {
          pushUndo(snap);
          hasManualEdits = true;
          rememberColor(activeColor);
          refreshPalette();
          renderCanvas();
          scheduleVectorConversion();
        }
      }
      return;
    }

    if (!cell.inside) return;

    isDrawing = true;
    strokeSnapshot = clonePixelBuffer(buf);
    dragStartCell = cell;
    dragCurrentCell = cell;
    lastDrawCell = cell;

    if (activeTool === 'pencil' || activeTool === 'eraser') {
      const color = activeTool === 'eraser' ? { r: 0, g: 0, b: 0, a: 0 } : activeColor;
      setPixelWithSymmetry(buf, cell.x, cell.y, color, symH, symV);
      renderCanvas();
    }
  }

  function handlePointerMove(e) {
    if (activePointers.has(e.pointerId)) {
      activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }

    // Pinch zoom + pan
    if (activePointers.size >= 2) {
      const pts = Array.from(activePointers.values());
      const dx = pts[1].x - pts[0].x;
      const dy = pts[1].y - pts[0].y;
      const dist = Math.max(10, Math.hypot(dx, dy));
      const cx = (pts[0].x + pts[1].x) / 2;
      const cy = (pts[0].y + pts[1].y) / 2;
      const nextZoom = Math.max(2, Math.min(48, pinchStartZoom * (dist / pinchStartDist)));
      const ratio = nextZoom / pinchStartZoom;
      const rect = stageWrapEl.getBoundingClientRect();
      const midX = pinchStartCenter.x - rect.left - rect.width / 2;
      const midY = pinchStartCenter.y - rect.top - rect.height / 2;
      zoom = nextZoom;
      panX = (cx - pinchStartCenter.x) + midX - (midX - pinchStartPan.x) * ratio;
      panY = (cy - pinchStartCenter.y) + midY - (midY - pinchStartPan.y) * ratio;
      updateHud();
      renderCanvas();
      return;
    }

    if (pinchBlockedUntilZero) return;

    if (isPanning && panStartScreen && panStartOffset) {
      panX = panStartOffset.x + (e.clientX - panStartScreen.x);
      panY = panStartOffset.y + (e.clientY - panStartScreen.y);
      renderCanvas();
      return;
    }

    const cell = clientToCell(e.clientX, e.clientY);
    hoverCell = cell;
    updateHud();

    if (!isDrawing) {
      renderCanvas();
      return;
    }

    if (activeTool === 'pencil' || activeTool === 'eraser') {
      const color = activeTool === 'eraser' ? { r: 0, g: 0, b: 0, a: 0 } : activeColor;
      const prev = lastDrawCell || cell;
      drawLine(buf, prev.x, prev.y, cell.x, cell.y, color, symH, symV);
      lastDrawCell = cell;
      renderCanvas();
    } else if (activeTool === 'line' || activeTool === 'rect' || activeTool === 'ellipse') {
      dragCurrentCell = cell;
      renderCanvas();
    }
  }

  function handlePointerUp(e) {
    activePointers.delete(e.pointerId);
    if (activePointers.size === 0) {
      pinchBlockedUntilZero = false;
    }

    if (isPanning) {
      isPanning = false;
      panStartScreen = null;
      panStartOffset = null;
      canvasEl.style.cursor = spaceHeld ? 'grab' : 'crosshair';
      return;
    }

    if (isEyedropperSampling) {
      isEyedropperSampling = false;
      const cell = clientToCell(e.clientX, e.clientY);
      hoverCell = cell;
      updateHud();
      if (cell.inside) {
        const picked = getPixel(buf, cell.x, cell.y);
        if (picked.a > 0) {
          setActiveColor(picked, true);
          activeTool = 'pencil';
          renderToolRail();
          notify(`Cor capturada: ${rgbaToHex(picked)}`, 'info');
        }
      }
      renderCanvas();
      return;
    }

    if (!isDrawing) return;

    if (activeTool === 'line' && dragStartCell && dragCurrentCell) {
      drawLine(buf, dragStartCell.x, dragStartCell.y, dragCurrentCell.x, dragCurrentCell.y, activeColor, symH, symV);
    } else if (activeTool === 'rect' && dragStartCell && dragCurrentCell) {
      drawRect(buf, dragStartCell.x, dragStartCell.y, dragCurrentCell.x, dragCurrentCell.y, activeColor, shapeFilled, symH, symV);
    } else if (activeTool === 'ellipse' && dragStartCell && dragCurrentCell) {
      drawEllipse(buf, dragStartCell.x, dragStartCell.y, dragCurrentCell.x, dragCurrentCell.y, activeColor, shapeFilled, symH, symV);
    }

    const changed = strokeSnapshot && !buffersEqual(strokeSnapshot, buf);
    if (changed) {
      pushUndo(strokeSnapshot);
      hasManualEdits = true;
      if (activeTool !== 'eraser') rememberColor(activeColor);
      refreshPalette();
      scheduleVectorConversion();
    }

    isDrawing = false;
    strokeSnapshot = null;
    dragStartCell = null;
    dragCurrentCell = null;
    lastDrawCell = null;
    renderCanvas();
  }

  function handleWheel(e) {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.18 : 1 / 1.18;
    const nextZoom = Math.max(2, Math.min(48, zoom * factor));
    const rect = stageWrapEl.getBoundingClientRect();
    const mx = e.clientX - rect.left - rect.width / 2;
    const my = e.clientY - rect.top - rect.height / 2;
    const ratio = nextZoom / zoom;
    panX = mx - (mx - panX) * ratio;
    panY = my - (my - panY) * ratio;
    zoom = nextZoom;
    updateHud();
    renderCanvas();
  }

  function handleKeyDown(e) {
    if (isClosed.current) return;
    const tag = e.target?.tagName?.toLowerCase();
    const inInput = tag === 'input' || tag === 'textarea' || tag === 'select';

    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close();
      return;
    }

    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      if (inInput) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.shiftKey) handleRedo();
      else handleUndo();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
      if (inInput) return;
      e.preventDefault();
      e.stopPropagation();
      handleRedo();
      return;
    }

    if (inInput) return;

    if (e.code === 'Space') {
      e.preventDefault();
      if (!spaceHeld) {
        spaceHeld = true;
        canvasEl.style.cursor = 'grab';
      }
      return;
    }

    const k = e.key.toLowerCase();
    if (k === 'b' || k === 'p') { activeTool = 'pencil'; renderToolRail(); }
    else if (k === 'e') { activeTool = 'eraser'; renderToolRail(); }
    else if (k === 'g') { activeTool = 'fill'; renderToolRail(); }
    else if (k === 'i') { activeTool = 'eyedropper'; renderToolRail(); }
    else if (k === 'l') { activeTool = 'line'; renderToolRail(); }
    else if (k === 'r') { activeTool = 'rect'; renderToolRail(); }
    else if (k === 'o') { activeTool = 'ellipse'; renderToolRail(); }
    else if (k === 'h') { symH = !symH; renderToolRail(); renderCanvas(); }
    else if (k === 'v') { symV = !symV; renderToolRail(); renderCanvas(); }
  }

  function handleKeyUp(e) {
    if (e.code === 'Space') {
      spaceHeld = false;
      if (!isPanning) canvasEl.style.cursor = 'crosshair';
    }
  }

  const resizeObserver = typeof ResizeObserver !== 'undefined'
    ? new ResizeObserver(() => renderCanvas())
    : null;

  function close() {
    if (isClosed.current) return;
    isClosed.current = true;
    if (vdConvertTimer) clearTimeout(vdConvertTimer);
    window.removeEventListener('keydown', handleKeyDown, true);
    window.removeEventListener('keyup', handleKeyUp, true);
    window.removeEventListener('pointerup', handlePointerUp, true);
    window.removeEventListener('pointercancel', handlePointerCancel, true);
    resizeObserver?.disconnect();
    backdrop.remove();
  }

  // Wire header controls
  undoBtn.addEventListener('click', handleUndo);
  redoBtn.addEventListener('click', handleRedo);
  restoreBtn.addEventListener('click', () => {
    if (buffersEqual(buf, originalBuf)) return;
    pushUndo(buf);
    buf = clonePixelBuffer(originalBuf);
    hasManualEdits = false;
    refreshPalette();
    renderCanvas();
    scheduleVectorConversion(true);
    notify('Rasterização original restaurada.', 'info');
  });
  clearBtn.addEventListener('click', () => {
    if (isBufferEmpty(buf)) return;
    pushUndo(buf);
    clearPixelBuffer(buf);
    hasManualEdits = true;
    refreshPalette();
    renderCanvas();
    scheduleVectorConversion(true);
  });
  closeBtn.addEventListener('click', close);

  // Canvas events
  canvasEl.addEventListener('pointerdown', handlePointerDown);
  canvasEl.addEventListener('pointermove', handlePointerMove);
  canvasEl.addEventListener('pointerleave', () => {
    hoverCell = null;
    updateHud();
    renderCanvas();
  });
  canvasEl.addEventListener('wheel', handleWheel, { passive: false });
  canvasEl.addEventListener('contextmenu', (e) => e.preventDefault());

  function handlePointerCancel(e) {
    activePointers.delete(e.pointerId);
    if (activePointers.size === 0) {
      pinchBlockedUntilZero = false;
    }
    if (isEyedropperSampling) {
      isEyedropperSampling = false;
      hoverCell = null;
      updateHud();
      renderCanvas();
      return;
    }
    if (isPanning) {
      isPanning = false;
      panStartScreen = null;
      panStartOffset = null;
      canvasEl.style.cursor = spaceHeld ? 'grab' : 'crosshair';
      return;
    }
    if (isDrawing) {
      abortStrokeForPinch();
      renderCanvas();
    }
  }

  window.addEventListener('pointerup', handlePointerUp, true);
  window.addEventListener('pointercancel', handlePointerCancel, true);
  window.addEventListener('keydown', handleKeyDown, true);
  window.addEventListener('keyup', handleKeyUp, true);

  // Bottom HUD inside canvas stage (zoom + coordinates)
  coordLabelEl = el('span', { className: 'px-hud-item' }, `${gridW}×${gridH}`);
  zoomLabelEl = el('span', { className: 'px-hud-item' }, `${Math.round(zoom * 100)}%`);
  stageHudEl.append(
    coordLabelEl,
    el('span', { className: 'px-hud-sep' }, '·'),
    el('button', {
      className: 'px-hud-btn',
      title: 'Diminuir zoom',
      onClick: () => {
        zoom = Math.max(2, zoom / 1.25);
        updateHud();
        renderCanvas();
      },
    }, '−'),
    zoomLabelEl,
    el('button', {
      className: 'px-hud-btn',
      title: 'Aumentar zoom',
      onClick: () => {
        zoom = Math.min(48, zoom * 1.25);
        updateHud();
        renderCanvas();
      },
    }, '+'),
    el('button', {
      className: 'px-hud-btn',
      title: 'Ajustar à tela',
      onClick: fitZoomToStage,
    }, 'Ajustar')
  );

  stageWrapEl.append(canvasEl, stageHudEl, stageOverlayEl);

  const header = el('header', { className: 'px-header' }, [
    el('div', { className: 'px-header-left' }, [
      el('div', { className: 'px-title-group' }, [
        el('h2', { className: 'px-title' }, 'Pixel Studio'),
        headerMetaEl,
      ]),
    ]),
    el('div', { className: 'px-header-actions' }, [
      undoBtn,
      redoBtn,
      el('div', { className: 'px-head-sep' }),
      restoreBtn,
      clearBtn,
      el('div', { className: 'px-head-sep' }),
      closeBtn,
    ]),
  ]);

  workspaceEl.dataset.mobileTab = mobileTab;
  workspaceEl.append(toolRailEl, stageWrapEl, inspectorEl);
  dialog.append(header, confirmBarEl, mobileTabsEl, workspaceEl);
  backdrop.appendChild(dialog);
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) close();
  });

  document.body.appendChild(backdrop);

  renderToolRail();
  renderMobileTabs();
  renderInspector();
  resizeObserver?.observe(stageWrapEl);
  initRasterization();
}
