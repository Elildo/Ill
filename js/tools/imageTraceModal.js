import { el } from '../core/dom.js';
import { createId } from '../core/id.js';
import { mountSanitizedSvg } from '../core/safeSvg.js';
import { triggerDownload } from '../export/zipExporter.js';
import {
  IMAGE_TRACE_PRESETS,
  buildTracedSvgMarkup,
  traceImageDataToPaths,
} from '../geometry/imageTraceEngine.js';
import { icon } from '../ui/icons.js';

function formatSlug(name) {
  return String(name || 'imagem-vetorizada')
    .replace(/\.[^.]+$/, '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'imagem-vetorizada';
}

/**
 * Upgraded Image Trace Studio Modal:
 * - Auto-loads currently selected canvas image OR accepts upload / drag-and-drop
 * - 6 presets, Color / Grayscale / B&W (Otsu auto-threshold + invert)
 * - Live cubic Bezier preview with Before/After split compare, wireframe outlines, zoom, bg toggle
 * - Clickable palette chips to exclude/re-include any color
 * - Direct SVG download, Pen Reference layer insertion, Grouping, and Replace-original option
 */
export function openImageTraceModal({
  initialImage = null,
  artboard = null,
  activeLayerId = null,
  onInsertVectorObjects,
  onInsertReferenceImage,
  onNotify,
}) {
  let loadedImg = null;
  let loadedDataUrl = null;
  let loadedName = initialImage?.name || '';
  let lastResult = null;
  let activePresetId = 'logo-color';
  let viewMode = 'result'; // 'result' | 'compare' | 'wireframe' | 'original'
  let previewBg = 'checker'; // 'checker' | 'light' | 'dark'
  let zoomPct = 100;
  let splitPct = 50;
  let groupOutput = true;
  let replaceOriginal = Boolean(initialImage?.id);
  let debounceTimer = null;
  let excludedColors = new Set();

  const defaultPreset = IMAGE_TRACE_PRESETS[0].options;
  const state = {
    mode: defaultPreset.mode,
    colors: defaultPreset.colors,
    autoThreshold: true,
    threshold: 128,
    invert: false,
    smoothness: defaultPreset.smoothness,
    cornerThresholdDeg: defaultPreset.cornerThresholdDeg,
    minArea: defaultPreset.minArea,
    simplifyTolerance: defaultPreset.simplifyTolerance,
    preBlur: defaultPreset.preBlur,
    despeckle: defaultPreset.despeckle,
    backgroundMode: defaultPreset.backgroundMode,
    whiteThreshold: defaultPreset.whiteThreshold,
    outputMode: defaultPreset.outputMode,
    strokeWidth: 1.5,
    gapFill: defaultPreset.gapFill,
    maxDim: defaultPreset.maxDim,
  };

  // Offscreen cache so slider tweaks don't re-decode or re-draw unless maxDim changes
  let cachedImgDataKey = '';
  let cachedImgData = null;

  const getAnalysisImageData = () => {
    if (!loadedImg) return null;
    const key = `${loadedDataUrl?.length || 0}_${loadedImg.width}x${loadedImg.height}_${state.maxDim}`;
    if (cachedImgData && cachedImgDataKey === key) return cachedImgData;
    const scale = Math.min(1, state.maxDim / Math.max(loadedImg.width, loadedImg.height));
    const w = Math.max(16, Math.round(loadedImg.width * scale));
    const h = Math.max(16, Math.round(loadedImg.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(loadedImg, 0, 0, w, h);
    cachedImgData = ctx.getImageData(0, 0, w, h);
    cachedImgDataKey = key;
    return cachedImgData;
  };

  const computeTargetDimensions = () => {
    if (!loadedImg) return { width: 400, height: 400 };
    if (initialImage?.width && initialImage?.height && loadedDataUrl === initialImage.src) {
      return {
        width: Math.max(16, Math.round(initialImage.width)),
        height: Math.max(16, Math.round(initialImage.height)),
      };
    }
    const maxArt = artboard ? Math.min(artboard.width * 0.8, artboard.height * 0.8, 640) : 520;
    const ratio = Math.min(1, maxArt / Math.max(loadedImg.width, loadedImg.height));
    return {
      width: Math.max(16, Math.round(loadedImg.width * ratio)),
      height: Math.max(16, Math.round(loadedImg.height * ratio)),
    };
  };

  const backdrop = el('div', {
    className: 'modal-backdrop it-backdrop',
    onClick: (e) => { if (e.target === backdrop) close(); },
  });

  const dialog = el('div', {
    className: 'modal-dialog it-dialog',
    onPointerDown: (e) => e.stopPropagation(),
  });

  const previewStage = el('div', {
    className: `it-stage bg-${previewBg}`,
  });

  const fileInput = el('input', {
    type: 'file',
    accept: 'image/png,image/jpeg,image/webp,image/gif,image/bmp',
    style: { display: 'none' },
    onChange: (e) => {
      const file = e.target.files?.[0];
      if (file) loadImageFile(file);
      fileInput.value = '';
    },
  });

  const fileBadge = el('span', { className: 'it-file-badge' }, loadedName || 'Nenhuma imagem carregada');
  const statsBar = el('div', { className: 'it-stats-bar' }, '');
  const paletteStrip = el('div', { className: 'it-palette-strip' });
  const controlsWrap = el('div', { className: 'it-controls-scroll' });
  const viewModeBtns = new Map();
  const bgBtns = new Map();
  const zoomReadout = el('span', { className: 'it-zoom-val font-mono-num' }, '100%');
  const insertBtn = el('button', { type: 'button', className: 'studio-btn primary' }, 'Inserir Vetores');

  const syncInsertLabel = () => {
    insertBtn.textContent = (initialImage?.id && replaceOriginal)
      ? 'Substituir por Vetores'
      : 'Inserir Vetores';
  };

  const renderPaletteStrip = () => {
    paletteStrip.innerHTML = '';
    if (!lastResult || !lastResult.paletteInfo?.length) return;

    const head = el('span', { className: 'it-palette-label' }, 'Cores (clique p/ ocultar):');
    paletteStrip.appendChild(head);

    lastResult.paletteInfo.forEach((info) => {
      const chip = el('button', {
        type: 'button',
        className: `it-pal-chip${info.skipped ? ' is-skipped' : ''}${info.excluded ? ' is-excluded' : ''}${info.isBackground ? ' is-bg' : ''}`,
        title: `${info.hex} · ${info.pixelCount} px${info.isBackground ? ' (fundo)' : info.excluded ? ' (oculta)' : ' — clique para ocultar'}`,
        onClick: () => {
          const upper = info.hex.toUpperCase();
          if (excludedColors.has(upper)) excludedColors.delete(upper);
          else excludedColors.add(upper);
          runPreviewTrace(false);
        },
      }, [
        el('span', { className: 'it-pal-swatch', style: { background: info.hex } }),
        el('span', { className: 'it-pal-hex font-mono-num' }, info.hex),
      ]);
      paletteStrip.appendChild(chip);
    });
  };

  const renderPreviewStage = () => {
    previewStage.className = `it-stage bg-${previewBg}`;
    previewStage.innerHTML = '';

    if (!loadedImg) {
      const empty = el('div', {
        className: 'it-empty',
        onClick: () => fileInput.click(),
      }, [
        icon('image', 28),
        el('div', { className: 'it-empty-title' }, 'Solte uma imagem aqui ou clique para abrir'),
        el('div', { className: 'it-empty-sub' }, 'PNG, JPG, WebP, GIF ou BMP'),
      ]);
      previewStage.appendChild(empty);
      statsBar.textContent = '';
      paletteStrip.innerHTML = '';
      return;
    }

    if (!lastResult || !lastResult.ok) {
      previewStage.appendChild(
        el('div', { className: 'it-empty' }, [
          el('div', { className: 'it-empty-title' }, 'Nenhum contorno detectado'),
          el('div', { className: 'it-empty-sub' }, 'Reduza Área mínima, ajuste o Limiar ou altere o modo de Fundo.'),
        ])
      );
      statsBar.textContent = '0 caminhos gerados';
      renderPaletteStrip();
      return;
    }

    const inner = el('div', {
      className: 'it-stage-inner',
      style: {
        width: `${zoomPct}%`,
        aspectRatio: `${lastResult.width} / ${lastResult.height}`,
      },
    });

    if (viewMode === 'original') {
      inner.appendChild(el('img', {
        src: loadedDataUrl,
        alt: 'Original',
        className: 'it-layer-img',
        draggable: 'false',
      }));
    } else if (viewMode === 'wireframe') {
      const markup = buildTracedSvgMarkup(lastResult, {
        wireframe: true,
        wireframeColor: previewBg === 'light' ? '#0284C7' : '#38BDF8',
      });
      const wrap = el('div', { className: 'it-layer-svg' });
      mountSanitizedSvg(wrap, markup);
      inner.appendChild(wrap);
    } else if (viewMode === 'compare') {
      const baseImg = el('img', {
        src: loadedDataUrl,
        alt: 'Original',
        className: 'it-layer-img',
        draggable: 'false',
      });
      const vecWrap = el('div', {
        className: 'it-layer-svg it-compare-top',
        style: { clipPath: `inset(0 0 0 ${splitPct}%)` },
      });
      mountSanitizedSvg(vecWrap, buildTracedSvgMarkup(lastResult));

      const handle = el('div', {
        className: 'it-compare-handle',
        style: { left: `${splitPct}%` },
      }, [
        el('span', { className: 'it-compare-tag left' }, 'Orig'),
        el('span', { className: 'it-compare-knob' }, '⇆'),
        el('span', { className: 'it-compare-tag right' }, 'Vetor'),
      ]);

      const updateSplit = (clientX) => {
        const rect = inner.getBoundingClientRect();
        if (rect.width <= 0) return;
        splitPct = Math.max(2, Math.min(98, ((clientX - rect.left) / rect.width) * 100));
        vecWrap.style.clipPath = `inset(0 0 0 ${splitPct}%)`;
        handle.style.left = `${splitPct}%`;
      };

      inner.onpointerdown = (e) => {
        e.preventDefault();
        inner.setPointerCapture?.(e.pointerId);
        updateSplit(e.clientX);
        const onMove = (ev) => updateSplit(ev.clientX);
        const onUp = () => {
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
        };
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
      };

      inner.append(baseImg, vecWrap, handle);
    } else {
      const wrap = el('div', { className: 'it-layer-svg' });
      mountSanitizedSvg(wrap, buildTracedSvgMarkup(lastResult));
      inner.appendChild(wrap);
    }

    previewStage.appendChild(inner);

    const bits = [
      `${lastResult.objects.length} cor${lastResult.objects.length !== 1 ? 'es' : ''}`,
      `${lastResult.pathCount} caminho${lastResult.pathCount !== 1 ? 's' : ''}`,
      `${lastResult.anchorCount} nós`,
      `${lastResult.elapsedMs} ms`,
    ];
    if (lastResult.mode === 'bw' && lastResult.autoThresholdUsed != null && state.autoThreshold) {
      bits.push(`Otsu: ${lastResult.autoThresholdUsed}`);
    }
    if (lastResult.detectedBackground && state.backgroundMode === 'auto') {
      bits.push(`Fundo: ${lastResult.detectedBackground}`);
    }
    statsBar.textContent = bits.join('  ·  ');
    renderPaletteStrip();
  };

  const runPreviewTrace = (reRenderControls = false) => {
    if (!loadedImg) {
      renderPreviewStage();
      return;
    }
    const imgData = getAnalysisImageData();
    if (!imgData) return;
    const target = computeTargetDimensions();
    const targetArtId = artboard?.id || 'ab_1';
    const targetLyrId = activeLayerId || 'layer_1';
    const ox = initialImage?.id && replaceOriginal && Number.isFinite(initialImage.x)
      ? initialImage.x
      : (artboard ? artboard.x + Math.round((artboard.width - target.width) * 0.5) : 40);
    const oy = initialImage?.id && replaceOriginal && Number.isFinite(initialImage.y)
      ? initialImage.y
      : (artboard ? artboard.y + Math.round((artboard.height - target.height) * 0.5) : 40);

    lastResult = traceImageDataToPaths(imgData, {
      mode: state.mode,
      colors: state.colors,
      autoThreshold: state.autoThreshold,
      threshold: state.threshold,
      invert: state.invert,
      smoothness: state.smoothness,
      cornerThresholdDeg: state.cornerThresholdDeg,
      minArea: state.minArea,
      simplifyTolerance: state.simplifyTolerance,
      preBlur: state.preBlur,
      despeckle: state.despeckle,
      backgroundMode: state.backgroundMode,
      whiteThreshold: state.whiteThreshold,
      excludedColors: [...excludedColors],
      outputMode: state.outputMode,
      strokeWidth: state.strokeWidth,
      gapFill: state.gapFill,
      targetWidth: target.width,
      targetHeight: target.height,
      artboardId: targetArtId,
      layerId: targetLyrId,
      offsetX: ox,
      offsetY: oy,
    });

    if (reRenderControls) renderControls();
    renderPreviewStage();
  };

  const scheduleTrace = (delay = 65) => {
    if (debounceTimer) window.clearTimeout(debounceTimer);
    debounceTimer = window.setTimeout(() => {
      debounceTimer = null;
      runPreviewTrace(false);
    }, delay);
  };

  const loadDataUrl = (dataUrl, name = 'imagem') => {
    loadedDataUrl = dataUrl;
    loadedName = name;
    fileBadge.textContent = name || 'Imagem carregada';
    cachedImgData = null;
    cachedImgDataKey = '';
    excludedColors.clear();
    const img = new Image();
    img.onload = () => {
      loadedImg = img;
      runPreviewTrace(true);
    };
    img.onerror = () => {
      onNotify?.('Não foi possível abrir esta imagem.', 'error');
    };
    img.src = dataUrl;
  };

  const loadImageFile = (file) => {
    if (!file) return;
    if (!/^image\//i.test(file.type || '') && !/\.(png|jpe?g|webp|gif|bmp)$/i.test(file.name || '')) {
      onNotify?.('Selecione um arquivo de imagem válido (PNG, JPG, WebP, GIF).', 'warning');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => loadDataUrl(String(reader.result || ''), file.name);
    reader.onerror = () => onNotify?.('Falha ao ler arquivo de imagem.', 'error');
    reader.readAsDataURL(file);
  };

  // Drag & Drop support directly on the preview stage
  previewStage.addEventListener('dragover', (e) => {
    e.preventDefault();
    previewStage.classList.add('is-drag');
  });
  previewStage.addEventListener('dragleave', () => previewStage.classList.remove('is-drag'));
  previewStage.addEventListener('drop', (e) => {
    e.preventDefault();
    previewStage.classList.remove('is-drag');
    const file = e.dataTransfer?.files?.[0];
    if (file) loadImageFile(file);
  });

  const makeSegRow = (items, activeVal, onSelect) => el(
    'div',
    { className: 'it-seg-row' },
    items.map((it) => el('button', {
      type: 'button',
      className: `it-seg-btn${activeVal === it.id ? ' is-active' : ''}`,
      title: it.title || '',
      onClick: () => onSelect(it.id),
    }, it.label))
  );

  const makeSliderRow = ({ label, min, max, step, value, formatFn, onChange, immediate = false }) => {
    const out = el('span', { className: 'it-slider-val font-mono-num' }, formatFn ? formatFn(value) : String(value));
    const inp = el('input', {
      type: 'range',
      min: String(min),
      max: String(max),
      step: String(step),
      value: String(value),
      className: 'it-slider',
      onInput: (e) => {
        const v = Number(e.target.value);
        out.textContent = formatFn ? formatFn(v) : String(v);
        onChange(v);
        if (immediate) runPreviewTrace(false);
        else scheduleTrace(65);
      },
      onChange: (e) => {
        const v = Number(e.target.value);
        out.textContent = formatFn ? formatFn(v) : String(v);
        onChange(v);
        if (debounceTimer) { window.clearTimeout(debounceTimer); debounceTimer = null; }
        runPreviewTrace(false);
      },
    });
    return el('div', { className: 'it-slider-row' }, [
      el('div', { className: 'it-slider-head' }, [
        el('span', { className: 'it-slider-label' }, label),
        out,
      ]),
      inp,
    ]);
  };

  const makeCheckRow = (label, checked, onChange) => el('label', { className: 'it-check-row' }, [
    el('input', {
      type: 'checkbox',
      checked,
      onChange: (e) => onChange(Boolean(e.target.checked)),
    }),
    el('span', {}, label),
  ]);

  const applyPreset = (preset) => {
    activePresetId = preset.id;
    Object.assign(state, preset.options);
    if (preset.options.mode === 'bw' && preset.options.autoThreshold === undefined) {
      state.autoThreshold = true;
    }
    excludedColors.clear();
    renderControls();
    runPreviewTrace(false);
  };

  const renderControls = () => {
    controlsWrap.innerHTML = '';

    // Presets
    controlsWrap.appendChild(el('div', { className: 'it-section' }, [
      el('div', { className: 'it-section-title' }, 'Estilos Rápidos'),
      el('div', { className: 'it-preset-grid' }, IMAGE_TRACE_PRESETS.map((p) => el('button', {
        type: 'button',
        className: `it-preset-btn${activePresetId === p.id ? ' is-active' : ''}`,
        title: p.description,
        onClick: () => applyPreset(p),
      }, p.label))),
    ]));

    // Mode & Palette
    const modeChildren = [
      el('div', { className: 'it-section-title' }, 'Modo & Cores'),
      makeSegRow([
        { id: 'color', label: 'Cores' },
        { id: 'grayscale', label: 'Cinza' },
        { id: 'bw', label: 'P&B' },
      ], state.mode, (id) => {
        state.mode = id;
        activePresetId = '';
        if (id === 'bw') state.colors = 2;
        else if (state.colors < 2) state.colors = 6;
        renderControls();
        runPreviewTrace(false);
      }),
    ];

    if (state.mode === 'bw') {
      modeChildren.push(
        makeCheckRow('Limiar automático (Otsu)', state.autoThreshold, (v) => {
          state.autoThreshold = v;
          renderControls();
          runPreviewTrace(false);
        })
      );
      if (!state.autoThreshold) {
        modeChildren.push(makeSliderRow({
          label: 'Limiar preto/branco',
          min: 10, max: 245, step: 1, value: state.threshold,
          onChange: (v) => { state.threshold = v; activePresetId = ''; },
        }));
      }
      modeChildren.push(
        makeCheckRow('Inverter claro / escuro', state.invert, (v) => {
          state.invert = v;
          activePresetId = '';
          runPreviewTrace(false);
        })
      );
    } else {
      const maxC = state.mode === 'grayscale' ? 16 : 24;
      const clampedC = Math.max(2, Math.min(maxC, state.colors));
      state.colors = clampedC;
      modeChildren.push(makeSliderRow({
        label: state.mode === 'grayscale' ? 'Níveis de cinza' : 'Número de cores',
        min: 2, max: maxC, step: 1, value: clampedC,
        onChange: (v) => { state.colors = v; activePresetId = ''; },
      }));
    }
    controlsWrap.appendChild(el('div', { className: 'it-section' }, modeChildren));

    // Geometry & Quality
    controlsWrap.appendChild(el('div', { className: 'it-section' }, [
      el('div', { className: 'it-section-title' }, 'Qualidade & Curvas'),
      makeSegRow([
        { id: 240, label: 'Rápida' },
        { id: 360, label: 'Média' },
        { id: 480, label: 'Alta' },
      ], state.maxDim, (v) => {
        state.maxDim = v;
        activePresetId = '';
        renderControls();
        runPreviewTrace(false);
      }),
      makeSliderRow({
        label: 'Suavização de curvas',
        min: 0, max: 1, step: 0.05, value: state.smoothness,
        formatFn: (v) => `${Math.round(v * 100)}%`,
        onChange: (v) => { state.smoothness = v; activePresetId = ''; },
      }),
      makeSliderRow({
        label: 'Preservar cantos',
        min: 20, max: 140, step: 2, value: state.cornerThresholdDeg,
        formatFn: (v) => `${Math.round(v)}°`,
        onChange: (v) => { state.cornerThresholdDeg = v; activePresetId = ''; },
      }),
      makeSliderRow({
        label: 'Simplificar detalhe',
        min: 0.3, max: 3.5, step: 0.1, value: state.simplifyTolerance,
        formatFn: (v) => Number(v).toFixed(1),
        onChange: (v) => { state.simplifyTolerance = v; activePresetId = ''; },
      }),
      makeSliderRow({
        label: 'Área mínima (ruído)',
        min: 2, max: 140, step: 2, value: state.minArea,
        formatFn: (v) => `${Math.round(v)} px`,
        onChange: (v) => { state.minArea = v; activePresetId = ''; },
      }),
      makeSliderRow({
        label: 'Suavizar serrilhado',
        min: 0, max: 2, step: 1, value: state.preBlur,
        formatFn: (v) => (v === 0 ? 'Desl.' : v === 1 ? 'Leve' : 'Forte'),
        onChange: (v) => { state.preBlur = v; activePresetId = ''; },
      }),
      makeCheckRow('Remover micro-ruído (pixels soltos)', state.despeckle, (v) => {
        state.despeckle = v;
        activePresetId = '';
        runPreviewTrace(false);
      }),
    ]));

    // Background & Output
    const outChildren = [
      el('div', { className: 'it-section-title' }, 'Fundo & Saída'),
      makeSegRow([
        { id: 'auto', label: 'Fundo Auto', title: 'Detecta e remove a cor predominante nas bordas' },
        { id: 'white', label: 'Branco', title: 'Remove tons próximos do branco' },
        { id: 'none', label: 'Manter' },
      ], state.backgroundMode, (v) => {
        state.backgroundMode = v;
        activePresetId = '';
        renderControls();
        runPreviewTrace(false);
      }),
    ];
    if (state.backgroundMode === 'white') {
      outChildren.push(makeSliderRow({
        label: 'Tolerância de branco',
        min: 200, max: 254, step: 1, value: state.whiteThreshold,
        onChange: (v) => { state.whiteThreshold = v; activePresetId = ''; },
      }));
    }
    outChildren.push(makeSegRow([
      { id: 'filled', label: 'Preencher' },
      { id: 'stroked', label: 'Contorno' },
      { id: 'both', label: 'Ambos' },
    ], state.outputMode, (v) => {
      state.outputMode = v;
      activePresetId = '';
      renderControls();
      runPreviewTrace(false);
    }));
    if (state.outputMode === 'stroked' || state.outputMode === 'both') {
      outChildren.push(makeSliderRow({
        label: 'Espessura do traço',
        min: 0.5, max: 8, step: 0.25, value: state.strokeWidth,
        formatFn: (v) => `${Number(v).toFixed(2)} px`,
        onChange: (v) => { state.strokeWidth = v; },
      }));
    }
    if (state.outputMode === 'filled') {
      outChildren.push(makeCheckRow('Fechar frestas entre cores', state.gapFill, (v) => {
        state.gapFill = v;
        runPreviewTrace(false);
      }));
    }
    outChildren.push(makeCheckRow('Agrupar vetores inseridos', groupOutput, (v) => {
      groupOutput = v;
    }));
    if (initialImage?.id) {
      outChildren.push(makeCheckRow('Substituir imagem selecionada', replaceOriginal, (v) => {
        replaceOriginal = v;
        syncInsertLabel();
        runPreviewTrace(false);
      }));
    }
    controlsWrap.appendChild(el('div', { className: 'it-section' }, outChildren));
  };

  // Header
  const header = el('div', { className: 'it-header' }, [
    el('div', { className: 'it-header-left' }, [
      el('h3', { className: 'it-title' }, 'Rastrear Imagem'),
      el('span', { className: 'it-subtitle' }, 'Vetorização Bezier com cantos nítidos e remoção de fundo'),
    ]),
    el('button', { type: 'button', className: 'node-ctx-btn', onClick: () => close(), title: 'Fechar' }, [icon('close', 16)]),
  ]);

  // Stage toolbar
  const viewItems = [
    { id: 'result', label: 'Resultado' },
    { id: 'compare', label: 'Comparar' },
    { id: 'wireframe', label: 'Contornos' },
    { id: 'original', label: 'Original' },
  ];
  const viewGroup = el('div', { className: 'it-mini-group' }, viewItems.map((it) => {
    const b = el('button', {
      type: 'button',
      className: `it-mini-btn${viewMode === it.id ? ' is-active' : ''}`,
      onClick: () => {
        viewMode = it.id;
        viewModeBtns.forEach((btn, k) => btn.classList.toggle('is-active', k === it.id));
        renderPreviewStage();
      },
    }, it.label);
    viewModeBtns.set(it.id, b);
    return b;
  }));

  const bgItems = [
    { id: 'checker', label: 'Xadrez' },
    { id: 'light', label: 'Claro' },
    { id: 'dark', label: 'Escuro' },
  ];
  const bgGroup = el('div', { className: 'it-mini-group' }, bgItems.map((it) => {
    const b = el('button', {
      type: 'button',
      className: `it-mini-btn${previewBg === it.id ? ' is-active' : ''}`,
      onClick: () => {
        previewBg = it.id;
        bgBtns.forEach((btn, k) => btn.classList.toggle('is-active', k === it.id));
        renderPreviewStage();
      },
    }, it.label);
    bgBtns.set(it.id, b);
    return b;
  }));

  const setZoom = (pct) => {
    zoomPct = Math.max(50, Math.min(350, pct));
    zoomReadout.textContent = `${zoomPct}%`;
    const inner = previewStage.querySelector('.it-stage-inner');
    if (inner) inner.style.width = `${zoomPct}%`;
  };

  const zoomGroup = el('div', { className: 'it-mini-group' }, [
    el('button', { type: 'button', className: 'it-mini-btn', onClick: () => setZoom(zoomPct - 25), title: 'Reduzir zoom' }, '−'),
    zoomReadout,
    el('button', { type: 'button', className: 'it-mini-btn', onClick: () => setZoom(zoomPct + 25), title: 'Aumentar zoom' }, '+'),
    el('button', { type: 'button', className: 'it-mini-btn', onClick: () => setZoom(100), title: 'Ajustar à tela' }, '1:1'),
  ]);

  const uploadBar = el('div', { className: 'it-upload-bar' }, [
    fileInput,
    el('button', {
      type: 'button',
      className: 'studio-btn outline',
      onClick: () => fileInput.click(),
    }, [icon('upload', 13), loadedImg ? 'Trocar Imagem' : 'Abrir Imagem']),
    fileBadge,
  ]);

  const stageToolbar = el('div', { className: 'it-stage-toolbar' }, [
    viewGroup,
    bgGroup,
    zoomGroup,
  ]);

  const leftCol = el('div', { className: 'it-left-col' }, [
    uploadBar,
    stageToolbar,
    previewStage,
    paletteStrip,
    statsBar,
  ]);

  const body = el('div', { className: 'it-body' }, [
    leftCol,
    controlsWrap,
  ]);

  insertBtn.addEventListener('click', () => {
    if (!lastResult?.ok) {
      onNotify?.('Nenhum vetor gerado ainda.', 'info');
      return;
    }
    onInsertVectorObjects?.(lastResult.objects, {
      groupOutput,
      replaceSourceId: initialImage?.id && replaceOriginal ? initialImage.id : null,
      sourceName: loadedName || 'Imagem Vetorizada',
    });
    close();
  });

  const footer = el('div', { className: 'it-footer' }, [
    el('div', { className: 'it-footer-left' }, [
      el('button', {
        type: 'button',
        className: 'studio-btn outline',
        onClick: () => {
          if (!loadedDataUrl || !loadedImg) {
            onNotify?.('Carregue uma imagem primeiro.', 'info');
            return;
          }
          const t = computeTargetDimensions();
          const ox = artboard ? artboard.x + Math.round((artboard.width - t.width) * 0.5) : 40;
          const oy = artboard ? artboard.y + Math.round((artboard.height - t.height) * 0.5) : 40;
          onInsertReferenceImage?.({
            id: createId('refimg'),
            src: loadedDataUrl,
            width: t.width,
            height: t.height,
            x: ox,
            y: oy,
          });
          close();
        },
      }, 'Camada de Referência'),
      el('button', {
        type: 'button',
        className: 'studio-btn outline',
        onClick: () => {
          if (!lastResult?.ok) {
            onNotify?.('Nenhum vetor gerado ainda.', 'info');
            return;
          }
          const svg = buildTracedSvgMarkup(lastResult);
          triggerDownload(svg, `${formatSlug(loadedName)}.svg`, 'image/svg+xml;charset=utf-8');
          onNotify?.('SVG vetorizado exportado!', 'success');
        },
      }, [icon('download', 13), 'Baixar SVG']),
    ]),
    el('div', { className: 'it-footer-right' }, [
      el('button', { type: 'button', className: 'studio-btn', onClick: () => close() }, 'Cancelar'),
      insertBtn,
    ]),
  ]);

  function close() {
    if (debounceTimer) window.clearTimeout(debounceTimer);
    window.removeEventListener('keydown', onKey);
    backdrop.remove();
  }
  const onKey = (e) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      close();
    }
  };
  window.addEventListener('keydown', onKey);

  syncInsertLabel();
  renderControls();
  renderPreviewStage();

  dialog.append(header, body, footer);
  backdrop.appendChild(dialog);
  document.body.appendChild(backdrop);

  if (initialImage?.src) {
    loadDataUrl(initialImage.src, initialImage.name || 'Imagem selecionada');
  }
}
