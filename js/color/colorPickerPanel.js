import { el } from '../core/dom.js';
import { createId } from '../core/id.js';
import { collectUsedColors } from '../core/objectManager.js';
import { icon } from '../ui/icons.js';
import { bindPanelScrollMemory, captureElementScroll } from '../ui/scrollMemory.js';
import {
  clampAlpha,
  clampByte,
  clampNum,
  createSwatchEntry,
  exportPaletteJson,
  formatHex,
  hslToRgb,
  hsvToRgb,
  importPaletteData,
  loadColorStore,
  parseColorString,
  parseHex,
  pushColorHistory,
  rgbToHsv,
  rgbaToAll,
  saveColorStore,
  subscribeColorStoreChanges,
} from './colorEngine.js';
import {
  buildColorSample,
  computeSymmetricPairCoords,
  dragHandleToPolar,
  normalizeAngleRad,
  paintChromaticWheelOverlay,
  polarFromRgba,
  renderContinuousWheelBuffer,
  sampleWheelBufferColor,
} from './chromaticWheel.js';

function rgbaEquals(a, b) {
  if (!a || !b) return false;
  return (
    Math.round(a.r) === Math.round(b.r) &&
    Math.round(a.g) === Math.round(b.g) &&
    Math.round(a.b) === Math.round(b.b) &&
    Math.abs((a.a ?? 1) - (b.a ?? 1)) < 0.005
  );
}

export function createColorPickerPanel(callbacks) {
  let colorStore = loadColorStore();
  let subTab = 'seletor'; // 'seletor' | 'disco' | 'paletas' | 'historico' | 'extrair'
  let modelTab = 'rgba'; // 'rgba' | 'hsl' | 'hsv'

  let currentRgba = { r: 139, g: 92, b: 246, a: 1 };
  let originalRgba = { r: 139, g: 92, b: 246, a: 1 };
  let currentHsv = rgbToHsv(currentRgba.r, currentRgba.g, currentRgba.b);
  let hexDraft = '#8B5CF6';
  let hexError = '';
  let lastExternalSig = '';

  // Symmetric 180° Chromatic Wheel (Disco A <-> B) state
  let wheelAngleRad = normalizeAngleRad((currentHsv.h * Math.PI) / 180);
  let wheelRadiusNorm = clampNum(currentHsv.s > 0 ? currentHsv.s / 100 : 0.78, 0, 1);
  let wheelBrightness = clampNum(currentHsv.v >= 25 ? currentHsv.v : 100, 15, 100);
  let wheelSwapped = false;
  let wheelActiveRole = 'A';
  let wheelLivePreview = false;
  let wheelRafId = 0;
  let wheelOffscreenCanvas = null;
  let wheelBufferMeta = null;
  let wheelBufferKey = '';

  let filterFavorites = false;
  let newSwatchName = '';
  let clusterThreshold = 40;
  let maxExtractColors = 8;
  let extractedSwatches = [];
  let isExtracting = false;

  let ctxState = {
    doc: null,
    selectedIds: [],
    textEdit: null,
    colorTarget: { kind: 'fill', stopIndex: 0 },
    hexIncludeHash: true,
    isMobile: false,
    activeTool: 'select',
  };

  const root = el('div', { className: 'color-picker-panel' });
  let lastTabBody = null;
  let lastTabScrollKey = 'color:d:seletor';

  subscribeColorStoreChanges((nextStore) => {
    colorStore = nextStore || loadColorStore();
    if (root.isConnected && (subTab === 'paletas' || subTab === 'seletor' || subTab === 'historico')) {
      render();
    }
  });

  function cancelWheelRaf() {
    if (wheelRafId) {
      cancelAnimationFrame(wheelRafId);
      wheelRafId = 0;
    }
  }

  async function copyColorText(text, label = 'Cor') {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        callbacks.onNotify?.(`${label} copiado: ${text}`, 'success');
        return true;
      }
    } catch {
      // Fallback below for offline/sandboxed environments
    }
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      ta.style.pointerEvents = 'none';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      if (ok) {
        callbacks.onNotify?.(`${label} copiado: ${text}`, 'success');
        return true;
      }
    } catch {
      // Ignore fallback errors
    }
    callbacks.onNotify?.(`${label}: ${text}`, 'info');
    return false;
  }

  // Hidden file input for palette import
  const paletteFileInput = el('input', {
    type: 'file',
    accept: '.json,.txt,.gpl,.hex',
    className: 'hidden',
  });
  paletteFileInput.addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const baseName = file.name.replace(/\.[^.]+$/, '') || 'Paleta Importada';
      const res = importPaletteData(String(reader.result || ''), baseName);
      if (!res.ok) {
        callbacks.onNotify?.(res.error, 'warning');
        return;
      }
      colorStore = {
        ...colorStore,
        palettes: [...colorStore.palettes, res.palette],
        activePaletteId: res.palette.id,
      };
      saveColorStore(colorStore);
      callbacks.onNotify?.(`Paleta "${res.palette.name}" importada (${res.palette.colors.length} cores)!`, 'success');
      render();
    };
    reader.readAsText(file);
    e.target.value = '';
  });

  function syncHexFromRgba() {
    const hasAlpha = (currentRgba.a ?? 1) < 0.999;
    hexDraft = formatHex(currentRgba, {
      includeHash: ctxState.hexIncludeHash !== false,
      includeAlpha: hasAlpha,
    });
    hexError = '';
  }

  function setEditedRgba(nextRgba, { updateHsv = true, syncHex = true } = {}) {
    currentRgba = {
      r: clampByte(nextRgba.r),
      g: clampByte(nextRgba.g),
      b: clampByte(nextRgba.b),
      a: clampAlpha(nextRgba.a ?? 1),
    };
    if (updateHsv) {
      const nextHsv = rgbToHsv(currentRgba.r, currentRgba.g, currentRgba.b);
      // Preserve hue when saturation or brightness hits 0 so picker crosshair stays intuitive
      currentHsv = {
        h: nextHsv.s === 0 ? currentHsv.h : nextHsv.h,
        s: nextHsv.s,
        v: nextHsv.v,
      };
    }
    if (syncHex) syncHexFromRgba();
  }

  function resolveInitialColorFromContext() {
    const { doc, selectedIds, colorTarget, textEdit } = ctxState;
    if (!doc) return null;
    const targetKind = colorTarget?.kind || 'fill';
    if (targetKind === 'artboardBg') {
      const art = doc.artboards.find((a) => a.id === doc.activeArtboardId) || doc.artboards[0];
      if (art?.background) {
        const p = parseColorString(art.background, 1);
        if (p.ok) return p;
      }
      return null;
    }

    const obj = selectedIds?.[0] ? doc.objects?.[selectedIds[0]] : null;
    if (!obj) return null;

    if (obj.kind === 'text') {
      if (targetKind === 'richTextBg') {
        const run = obj.text?.runs?.[0];
        if (run?.style?.backgroundColor) {
          const p = parseColorString(run.style.backgroundColor, 1);
          if (p.ok) return p;
        }
      }
      if (targetKind === 'gradientStop' && obj.text?.gradientStops?.length) {
        const st = obj.text.gradientStops[colorTarget.stopIndex || 0] || obj.text.gradientStops[0];
        const p = parseColorString(st.color, st.opacity ?? 1);
        if (p.ok) return p;
      }
      if (textEdit && textEdit.textId === obj.id) {
        const s = Math.min(textEdit.anchor, textEdit.focus);
        let cursor = 0;
        for (const r of obj.text?.runs || []) {
          const end = cursor + (r.text || '').length;
          if (s >= cursor && s <= end) {
            const p = parseColorString(r.style?.color || obj.text.color, r.style?.opacity ?? 1);
            if (p.ok) return p;
          }
          cursor = end;
        }
      }
      const p = parseColorString(obj.text?.color || obj.fill?.color || '#FFFFFF', obj.fill?.opacity ?? 1);
      if (p.ok) return p;
    }

    if (targetKind === 'stroke') {
      const p = parseColorString(obj.stroke?.color || '#FFFFFF', obj.stroke?.opacity ?? 1);
      if (p.ok) return p;
    } else if (targetKind === 'patternColor') {
      const p = parseColorString(obj.fill?.patternColor || '#A78BFA', obj.fill?.opacity ?? 1);
      if (p.ok) return p;
    } else if (targetKind === 'patternBg') {
      const p = parseColorString(obj.fill?.patternBg || '#18181B', obj.fill?.opacity ?? 1);
      if (p.ok) return p;
    } else if (targetKind === 'gradientStop' && obj.fill?.gradientStops?.length) {
      const st = obj.fill.gradientStops[colorTarget.stopIndex || 0] || obj.fill.gradientStops[0];
      const p = parseColorString(st.color, st.opacity ?? 1);
      if (p.ok) return p;
    } else if (obj.fill?.color) {
      const p = parseColorString(obj.fill.color, obj.fill.opacity ?? 1);
      if (p.ok) return p;
    }
    return null;
  }

  function recordColorInHistory(rgba) {
    colorStore = pushColorHistory(colorStore, rgba);
  }

  function applyColor(rgba, { commit = true, recordHistory = true, label = 'Aplicar cor' } = {}) {
    if (recordHistory && commit) {
      recordColorInHistory(rgba);
    }
    callbacks.onApplyColor?.(rgba, {
      target: ctxState.colorTarget,
      commit,
      label,
    });
  }

  function handleApplyButton(rgba = currentRgba, label = 'Aplicar cor') {
    originalRgba = { ...rgba };
    applyColor(rgba, { commit: true, recordHistory: true, label });
    render();
  }

  function handleSwatchPick(entry) {
    const parsed = parseColorString(entry.rgba || entry.hex, entry.rgba?.a ?? 1);
    if (!parsed.ok) return;
    setEditedRgba(parsed);
    originalRgba = { ...currentRgba };
    applyColor(currentRgba, { commit: true, recordHistory: true, label: `Aplicar cor ${entry.name || entry.hex}` });
    render();
  }

  function isFavorite(hex) {
    const norm = hex.toUpperCase();
    return (colorStore.favorites || []).some((f) => f.hex.toUpperCase() === norm);
  }

  function toggleFavorite(entry) {
    const norm = entry.hex.toUpperCase();
    const exists = (colorStore.favorites || []).some((f) => f.hex.toUpperCase() === norm);
    const nextFavs = exists
      ? colorStore.favorites.filter((f) => f.hex.toUpperCase() !== norm)
      : [createSwatchEntry(entry.rgba || entry.hex, entry.name), ...(colorStore.favorites || [])];
    colorStore = { ...colorStore, favorites: nextFavs };
    saveColorStore(colorStore);
    render();
  }

  function update(nextCtx) {
    ctxState = { ...ctxState, ...nextCtx };
    if (nextCtx.externalColor) {
      const p = parseColorString(nextCtx.externalColor, nextCtx.externalColor.a ?? 1);
      if (p.ok) {
        setEditedRgba(p);
        originalRgba = { ...currentRgba };
        recordColorInHistory(currentRgba);
        render();
        return;
      }
    }

    const sig = JSON.stringify([
      ctxState.selectedIds,
      ctxState.colorTarget,
      ctxState.doc?.activeArtboardId,
      resolveInitialColorFromContext(),
    ]);
    if (sig !== lastExternalSig) {
      lastExternalSig = sig;
      const ext = resolveInitialColorFromContext();
      if (ext) {
        setEditedRgba(ext);
        originalRgba = { ...currentRgba };
      } else {
        syncHexFromRgba();
      }
    }
    render();
  }

  function renderHeaderStrip() {
    const doc = ctxState.doc;
    const primary = ctxState.selectedIds?.[0] ? doc?.objects?.[ctxState.selectedIds[0]] : null;
    const curTarget = ctxState.colorTarget || { kind: 'fill', stopIndex: 0 };

    const targetOptions = [
      ['fill', 'Preenchimento'],
      ['stroke', 'Contorno'],
    ];
    if (primary?.kind === 'text') {
      targetOptions.push(['richText', 'Texto / Trecho']);
      targetOptions.push(['richTextBg', 'Fundo do Trecho']);
    }
    if (
      (primary?.fill?.type === 'linear' || primary?.fill?.type === 'radial') ||
      (primary?.kind === 'text' && primary?.text?.fillMode === 'gradient')
    ) {
      targetOptions.push(['gradientStop', `Parada #${(curTarget.stopIndex ?? 0) + 1}`]);
    }
    if (primary?.fill?.type === 'pattern') {
      targetOptions.push(['patternColor', 'Padrão (Cor)']);
      targetOptions.push(['patternBg', 'Padrão (Fundo)']);
    }
    targetOptions.push(['artboardBg', 'Fundo da Prancheta']);

    const targetSel = el(
      'select',
      {
        className: 'studio-input',
        style: { flex: '1', minWidth: '0', height: '30px', fontSize: '11px' },
        title: 'Alvo da cor aplicada',
        onChange: (e) => {
          callbacks.onChangeColorTarget?.({ ...curTarget, kind: e.target.value });
        },
      },
      targetOptions.map(([val, lbl]) => el('option', { value: val }, lbl))
    );
    targetSel.value = targetOptions.some(([v]) => v === curTarget.kind) ? curTarget.kind : 'fill';

    return el('div', { className: 'color-target-strip' }, [
      targetSel,
      el(
        'button',
        {
          className: 'studio-btn outline',
          style: { padding: '0 8px', height: '30px' },
          title: 'Inverter Preenchimento e Contorno',
          onClick: () => callbacks.onSwapFillStroke?.(),
        },
        icon('swap', 14)
      ),
      el(
        'button',
        {
          className: ctxState.activeTool === 'eyedropper' ? 'studio-btn primary' : 'studio-btn outline',
          style: { padding: '0 9px', height: '30px' },
          title: 'Ativar Conta-Gotas (I)',
          onClick: () => callbacks.onActivateEyedropper?.(),
        },
        [icon('eyedropper', 14), ctxState.isMobile ? '' : 'Gotas']
      ),
    ]);
  }

  function renderSubTabs() {
    const strip = el('div', { className: 'rich-subtabs color-subtabs' });
    [
      ['seletor', 'Seletor'],
      ['disco', 'Disco A↔B'],
      ['paletas', 'Paletas'],
      ['historico', 'Histórico'],
      ['extrair', 'Extrair'],
    ].forEach(([id, label]) => {
      strip.appendChild(
        el(
          'button',
          {
            className: 'tab-btn',
            'data-active': String(subTab === id),
            style: { flex: '1 0 auto', padding: '5px 5px', fontSize: '10.5px' },
            onClick: () => {
              subTab = id;
              render();
            },
          },
          label
        )
      );
    });
    return strip;
  }

  function renderSeletorTab(host) {
    const all = rgbaToAll(currentRgba);

    // 1. 2D Saturation × Brightness Canvas + Cursor Dot
    const svWrap = el('div', { className: 'color-sv-wrap' });
    const svCanvas = el('canvas', { width: '240', height: '138', className: 'color-sv-canvas' });
    const svCursor = el('div', { className: 'color-sv-cursor' });
    svWrap.append(svCanvas, svCursor);

    const hueTrack = el('div', { className: 'color-slider-track color-hue-track' });
    const hueThumb = el('div', { className: 'color-slider-thumb' });
    hueTrack.appendChild(hueThumb);

    const alphaTrack = el('div', { className: 'color-slider-track color-alpha-track' });
    const alphaFill = el('div', { className: 'color-alpha-gradient' });
    const alphaThumb = el('div', { className: 'color-slider-thumb' });
    alphaTrack.append(alphaFill, alphaThumb);

    // Preview split: Original vs Current + Numeric/HEX refreshers
    const origSwatch = el('button', {
      className: 'color-split-half',
      title: 'Clique para restaurar a cor original',
      style: {
        background: `rgba(${originalRgba.r}, ${originalRgba.g}, ${originalRgba.b}, ${originalRgba.a ?? 1})`,
      },
    });
    const curSwatch = el('div', {
      className: 'color-split-half',
      style: {
        background: `rgba(${currentRgba.r}, ${currentRgba.g}, ${currentRgba.b}, ${currentRgba.a ?? 1})`,
      },
    });

    const hexInput = el('input', {
      type: 'text',
      className: 'studio-input font-mono-num color-hex-input',
      value: hexDraft,
      placeholder: '#RRGGBB ou #RRGGBBAA',
      'aria-label': 'Código HEX',
    });
    const hexErrorEl = el('div', { className: `color-hex-error ${hexError ? '' : 'hidden'}` }, hexError);

    // Model numeric inputs references for smooth live slider drag updates
    const modelHost = el('div', { className: 'color-models-box' });

    const drawSvCanvas = () => {
      const ctx = svCanvas.getContext('2d');
      if (!ctx) return;
      const w = svCanvas.width;
      const h = svCanvas.height;
      const hueRgb = hsvToRgb(currentHsv.h, 100, 100);
      ctx.fillStyle = `rgb(${hueRgb.r}, ${hueRgb.g}, ${hueRgb.b})`;
      ctx.fillRect(0, 0, w, h);

      const whiteGrad = ctx.createLinearGradient(0, 0, w, 0);
      whiteGrad.addColorStop(0, 'rgba(255,255,255,1)');
      whiteGrad.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = whiteGrad;
      ctx.fillRect(0, 0, w, h);

      const blackGrad = ctx.createLinearGradient(0, 0, 0, h);
      blackGrad.addColorStop(0, 'rgba(0,0,0,0)');
      blackGrad.addColorStop(1, 'rgba(0,0,0,1)');
      ctx.fillStyle = blackGrad;
      ctx.fillRect(0, 0, w, h);
    };

    const refreshVisualControls = () => {
      svCursor.style.left = `${clampNum(currentHsv.s, 0, 100)}%`;
      svCursor.style.top = `${100 - clampNum(currentHsv.v, 0, 100)}%`;
      svCursor.style.borderColor = currentHsv.v < 55 ? '#FFFFFF' : '#111827';
      svCursor.style.background = `rgb(${currentRgba.r}, ${currentRgba.g}, ${currentRgba.b})`;

      const huePct = clampNum((currentHsv.h / 360) * 100, 0, 100);
      hueThumb.style.left = `${huePct}%`;
      const hueRgb = hsvToRgb(currentHsv.h, 100, 100);
      hueThumb.style.background = `rgb(${hueRgb.r}, ${hueRgb.g}, ${hueRgb.b})`;

      const aPct = clampNum((currentRgba.a ?? 1) * 100, 0, 100);
      alphaFill.style.background = `linear-gradient(90deg, rgba(${currentRgba.r}, ${currentRgba.g}, ${currentRgba.b}, 0), rgb(${currentRgba.r}, ${currentRgba.g}, ${currentRgba.b}))`;
      alphaThumb.style.left = `${aPct}%`;

      curSwatch.style.background = `rgba(${currentRgba.r}, ${currentRgba.g}, ${currentRgba.b}, ${currentRgba.a ?? 1})`;
      if (document.activeElement !== hexInput) {
        hexInput.value = hexDraft;
      }
      hexErrorEl.textContent = hexError;
      hexErrorEl.classList.toggle('hidden', !hexError);
      syncModelInputs();
    };

    origSwatch.addEventListener('click', () => {
      setEditedRgba(originalRgba);
      drawSvCanvas();
      refreshVisualControls();
      applyColor(currentRgba, { commit: true, recordHistory: false, label: 'Restaurar cor original' });
    });

    // Pointer interaction on 2D SV field
    const bindPointerSlider = (targetEl, onMoveRatio, onRelease) => {
      const updateFromEvent = (ev) => {
        const rect = targetEl.getBoundingClientRect();
        const rx = clampNum((ev.clientX - rect.left) / Math.max(1, rect.width), 0, 1);
        const ry = clampNum((ev.clientY - rect.top) / Math.max(1, rect.height), 0, 1);
        onMoveRatio(rx, ry);
      };
      targetEl.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        try { targetEl.setPointerCapture(e.pointerId); } catch {}
        updateFromEvent(e);
        const onMove = (ev) => updateFromEvent(ev);
        const onUp = () => {
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
          window.removeEventListener('pointercancel', onUp);
          onRelease?.();
        };
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
        window.addEventListener('pointercancel', onUp);
      });
    };

    bindPointerSlider(
      svWrap,
      (rx, ry) => {
        currentHsv = { ...currentHsv, s: Math.round(rx * 100), v: Math.round((1 - ry) * 100) };
        const rgb = hsvToRgb(currentHsv.h, currentHsv.s, currentHsv.v);
        setEditedRgba({ ...rgb, a: currentRgba.a }, { updateHsv: false });
        refreshVisualControls();
        applyColor(currentRgba, { commit: false, recordHistory: false });
      },
      () => {
        originalRgba = { ...currentRgba };
        applyColor(currentRgba, { commit: true, recordHistory: true, label: 'Ajustar cor' });
        render();
      }
    );

    bindPointerSlider(
      hueTrack,
      (rx) => {
        currentHsv = { ...currentHsv, h: Math.round(rx * 360) % 360 };
        const rgb = hsvToRgb(currentHsv.h, currentHsv.s, currentHsv.v);
        setEditedRgba({ ...rgb, a: currentRgba.a }, { updateHsv: false });
        drawSvCanvas();
        refreshVisualControls();
        applyColor(currentRgba, { commit: false, recordHistory: false });
      },
      () => {
        originalRgba = { ...currentRgba };
        applyColor(currentRgba, { commit: true, recordHistory: true, label: 'Ajustar matiz' });
        render();
      }
    );

    bindPointerSlider(
      alphaTrack,
      (rx) => {
        setEditedRgba({ ...currentRgba, a: Math.round(rx * 100) / 100 }, { updateHsv: false });
        refreshVisualControls();
        applyColor(currentRgba, { commit: false, recordHistory: false });
      },
      () => {
        originalRgba = { ...currentRgba };
        applyColor(currentRgba, { commit: true, recordHistory: true, label: 'Ajustar transparência' });
        render();
      }
    );

    // Split preview bar + quick labels
    const splitBox = el('div', { className: 'color-split-box' }, [
      el('div', { className: 'color-split-checker' }, [origSwatch, curSwatch]),
      el('div', { className: 'color-split-labels' }, [
        el('span', {}, 'Original'),
        el('span', {}, 'Atual'),
      ]),
    ]);

    // Dedicated HEX section
    const commitHexDraft = (andApply = true) => {
      const parsed = parseHex(hexDraft);
      if (!parsed.ok) {
        hexError = parsed.error;
        hexErrorEl.textContent = hexError;
        hexErrorEl.classList.remove('hidden');
        return false;
      }
      hexError = '';
      setEditedRgba({
        r: parsed.r,
        g: parsed.g,
        b: parsed.b,
        a: parsed.hasAlpha ? parsed.a : currentRgba.a,
      });
      drawSvCanvas();
      refreshVisualControls();
      if (andApply) {
        handleApplyButton(currentRgba, `Aplicar cor ${parsed.hex6}`);
      }
      return true;
    };

    hexInput.addEventListener('input', (e) => {
      hexDraft = e.target.value;
      const parsed = parseHex(hexDraft);
      if (parsed.ok) {
        hexError = '';
        setEditedRgba(
          {
            r: parsed.r,
            g: parsed.g,
            b: parsed.b,
            a: parsed.hasAlpha ? parsed.a : currentRgba.a,
          },
          { syncHex: false }
        );
        drawSvCanvas();
        refreshVisualControls();
        applyColor(currentRgba, { commit: false, recordHistory: false });
      } else {
        hexError = parsed.error;
        hexErrorEl.textContent = hexError;
        hexErrorEl.classList.remove('hidden');
      }
    });

    hexInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        commitHexDraft(true);
      }
    });

    const copyBtn = el(
      'button',
      {
        className: 'studio-btn outline',
        title: 'Copiar código HEX',
        onClick: async () => {
          const text = formatHex(currentRgba, {
            includeHash: ctxState.hexIncludeHash !== false,
            includeAlpha: (currentRgba.a ?? 1) < 0.999,
          });
          try {
            await navigator.clipboard?.writeText(text);
            callbacks.onNotify?.(`Cor ${text} copiada!`, 'success');
          } catch {
            hexInput.select();
            callbacks.onNotify?.(`HEX pronto para copiar: ${text}`, 'info');
          }
        },
      },
      [icon('copy', 13), 'Copiar']
    );

    const pasteBtn = el(
      'button',
      {
        className: 'studio-btn outline',
        title: 'Colar cor da área de transferência',
        onClick: async () => {
          try {
            const txt = await navigator.clipboard?.readText();
            if (!txt) {
              callbacks.onNotify?.('Área de transferência vazia.', 'warning');
              return;
            }
            const parsed = parseColorString(txt, currentRgba.a);
            if (!parsed.ok) {
              callbacks.onNotify?.('Texto colado não é uma cor válida.', 'warning');
              return;
            }
            setEditedRgba(parsed);
            handleApplyButton(currentRgba, 'Colar cor');
            callbacks.onNotify?.('Cor colada e aplicada!', 'success');
          } catch {
            hexInput.focus();
            hexInput.select();
            callbacks.onNotify?.('Use Ctrl+V no campo HEX para colar.', 'info');
          }
        },
      },
      [icon('clipboard', 13), 'Colar']
    );

    const applyBtn = el(
      'button',
      {
        className: 'studio-btn primary',
        title: 'Confirmar e aplicar cor selecionada',
        onClick: () => commitHexDraft(true),
      },
      [icon('check', 13), 'Aplicar']
    );

    const favActive = isFavorite(all.hex6);
    const favBtn = el(
      'button',
      {
        className: 'icon-btn',
        title: favActive ? 'Remover dos favoritos' : 'Salvar nos favoritos',
        style: favActive ? { color: '#FACC15' } : {},
        onClick: () => toggleFavorite(createSwatchEntry(currentRgba)),
      },
      icon(favActive ? 'starFilled' : 'star', 15)
    );

    const hashCheck = el('label', { className: 'checkbox-row', style: { fontSize: '11px' } }, [
      el('input', {
        type: 'checkbox',
        checked: ctxState.hexIncludeHash !== false,
        onChange: (e) => {
          ctxState.hexIncludeHash = e.target.checked;
          callbacks.onToggleHexHash?.(e.target.checked);
          syncHexFromRgba();
          refreshVisualControls();
        },
      }),
      'Incluir #',
    ]);

    const hexSection = el('div', { className: 'color-hex-box studio-card' }, [
      el('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px' } }, [
        el('span', { className: 'panel-title', style: { margin: '0' } }, 'Código HEX'),
        el('div', { style: { display: 'flex', alignItems: 'center', gap: '8px' } }, [hashCheck, favBtn]),
      ]),
      el('div', { style: { display: 'flex', gap: '6px', alignItems: 'center' } }, [splitBox, hexInput]),
      hexErrorEl,
      el('div', { className: 'color-hex-actions' }, [copyBtn, pasteBtn, applyBtn]),
    ]);

    // Numeric Models section (RGBA / HSL / HSB)
    const modelTabs = el('div', { className: 'rich-subtabs', style: { marginTop: '2px' } });
    [
      ['rgba', 'RGB / RGBA'],
      ['hsl', 'HSL'],
      ['hsv', 'HSB / HSV'],
    ].forEach(([id, label]) => {
      modelTabs.appendChild(
        el(
          'button',
          {
            className: 'tab-btn',
            'data-active': String(modelTab === id),
            style: { flex: '1', padding: '4px', fontSize: '10.5px' },
            onClick: () => {
              modelTab = id;
              renderModelFields();
              Array.from(modelTabs.children).forEach((ch, idx) => {
                const tid = ['rgba', 'hsl', 'hsv'][idx];
                ch.dataset.active = String(tid === modelTab);
              });
            },
          },
          label
        )
      );
    });

    let numericInputs = {};
    function syncModelInputs() {
      const aNow = rgbaToAll(currentRgba);
      if (modelTab === 'rgba') {
        if (numericInputs.r && document.activeElement !== numericInputs.r) numericInputs.r.value = String(aNow.r);
        if (numericInputs.g && document.activeElement !== numericInputs.g) numericInputs.g.value = String(aNow.g);
        if (numericInputs.b && document.activeElement !== numericInputs.b) numericInputs.b.value = String(aNow.b);
        if (numericInputs.a && document.activeElement !== numericInputs.a) numericInputs.a.value = String(Math.round(aNow.a * 100));
      } else if (modelTab === 'hsl') {
        if (numericInputs.h && document.activeElement !== numericInputs.h) numericInputs.h.value = String(aNow.hsl.h);
        if (numericInputs.s && document.activeElement !== numericInputs.s) numericInputs.s.value = String(aNow.hsl.s);
        if (numericInputs.l && document.activeElement !== numericInputs.l) numericInputs.l.value = String(aNow.hsl.l);
        if (numericInputs.a && document.activeElement !== numericInputs.a) numericInputs.a.value = String(Math.round(aNow.a * 100));
      } else {
        if (numericInputs.h && document.activeElement !== numericInputs.h) numericInputs.h.value = String(Math.round(currentHsv.h));
        if (numericInputs.s && document.activeElement !== numericInputs.s) numericInputs.s.value = String(Math.round(currentHsv.s));
        if (numericInputs.v && document.activeElement !== numericInputs.v) numericInputs.v.value = String(Math.round(currentHsv.v));
        if (numericInputs.a && document.activeElement !== numericInputs.a) numericInputs.a.value = String(Math.round(aNow.a * 100));
      }
    }

    function mkNumField(label, val, min, max, onLive, onCommit) {
      const inp = el('input', {
        type: 'number',
        min: String(min),
        max: String(max),
        value: String(val),
        className: 'studio-input font-mono-num',
        style: { padding: '4px 6px', fontSize: '11px', textAlign: 'center' },
      });
      inp.addEventListener('input', () => {
        const n = Number(inp.value);
        if (Number.isFinite(n)) onLive(clampNum(n, min, max));
      });
      inp.addEventListener('change', () => {
        const n = clampNum(Number(inp.value) || 0, min, max);
        inp.value = String(n);
        onCommit(n);
      });
      return { inp, wrap: el('label', { className: 'field-label', style: { gap: '2px', fontSize: '10px', textAlign: 'center' } }, [label, inp]) };
    }

    function renderModelFields() {
      modelHost.innerHTML = '';
      numericInputs = {};
      const aNow = rgbaToAll(currentRgba);
      const grid = el('div', { className: 'color-models-grid' });

      if (modelTab === 'rgba') {
        const applyRgbChannel = (key, v, commit) => {
          setEditedRgba({ ...currentRgba, [key]: key === 'a' ? v / 100 : v });
          drawSvCanvas();
          refreshVisualControls();
          if (commit) handleApplyButton(currentRgba, 'Editar RGBA');
          else applyColor(currentRgba, { commit: false, recordHistory: false });
        };
        const fR = mkNumField('R', aNow.r, 0, 255, (v) => applyRgbChannel('r', v, false), (v) => applyRgbChannel('r', v, true));
        const fG = mkNumField('G', aNow.g, 0, 255, (v) => applyRgbChannel('g', v, false), (v) => applyRgbChannel('g', v, true));
        const fB = mkNumField('B', aNow.b, 0, 255, (v) => applyRgbChannel('b', v, false), (v) => applyRgbChannel('b', v, true));
        const fA = mkNumField('A%', Math.round(aNow.a * 100), 0, 100, (v) => applyRgbChannel('a', v, false), (v) => applyRgbChannel('a', v, true));
        numericInputs = { r: fR.inp, g: fG.inp, b: fB.inp, a: fA.inp };
        grid.append(fR.wrap, fG.wrap, fB.wrap, fA.wrap);
      } else if (modelTab === 'hsl') {
        let hsl = { ...aNow.hsl };
        const applyHsl = (key, v, commit) => {
          hsl = { ...rgbaToAll(currentRgba).hsl, [key]: v };
          const rgb = hslToRgb(hsl.h, hsl.s, hsl.l);
          setEditedRgba({ ...rgb, a: key === 'a' ? v / 100 : currentRgba.a });
          drawSvCanvas();
          refreshVisualControls();
          if (commit) handleApplyButton(currentRgba, 'Editar HSL');
          else applyColor(currentRgba, { commit: false, recordHistory: false });
        };
        const fH = mkNumField('H°', hsl.h, 0, 360, (v) => applyHsl('h', v, false), (v) => applyHsl('h', v, true));
        const fS = mkNumField('S%', hsl.s, 0, 100, (v) => applyHsl('s', v, false), (v) => applyHsl('s', v, true));
        const fL = mkNumField('L%', hsl.l, 0, 100, (v) => applyHsl('l', v, false), (v) => applyHsl('l', v, true));
        const fA = mkNumField('A%', Math.round(aNow.a * 100), 0, 100, (v) => applyHsl('a', v, false), (v) => applyHsl('a', v, true));
        numericInputs = { h: fH.inp, s: fS.inp, l: fL.inp, a: fA.inp };
        grid.append(fH.wrap, fS.wrap, fL.wrap, fA.wrap);
      } else {
        const applyHsv = (key, v, commit) => {
          if (key === 'a') {
            setEditedRgba({ ...currentRgba, a: v / 100 }, { updateHsv: false });
          } else {
            currentHsv = { ...currentHsv, [key]: v };
            const rgb = hsvToRgb(currentHsv.h, currentHsv.s, currentHsv.v);
            setEditedRgba({ ...rgb, a: currentRgba.a }, { updateHsv: false });
          }
          drawSvCanvas();
          refreshVisualControls();
          if (commit) handleApplyButton(currentRgba, 'Editar HSB/HSV');
          else applyColor(currentRgba, { commit: false, recordHistory: false });
        };
        const fH = mkNumField('H°', Math.round(currentHsv.h), 0, 360, (v) => applyHsv('h', v, false), (v) => applyHsv('h', v, true));
        const fS = mkNumField('S%', Math.round(currentHsv.s), 0, 100, (v) => applyHsv('s', v, false), (v) => applyHsv('s', v, true));
        const fV = mkNumField('B%', Math.round(currentHsv.v), 0, 100, (v) => applyHsv('v', v, false), (v) => applyHsv('v', v, true));
        const fA = mkNumField('A%', Math.round(aNow.a * 100), 0, 100, (v) => applyHsv('a', v, false), (v) => applyHsv('a', v, true));
        numericInputs = { h: fH.inp, s: fS.inp, v: fV.inp, a: fA.inp };
        grid.append(fH.wrap, fS.wrap, fV.wrap, fA.wrap);
      }
      modelHost.appendChild(grid);
    }

    // Inline quick-access strip for manually saved palettes right inside the Seletor tab
    const savedPalettes = (colorStore.palettes || []).filter((p) => !p.isBuiltIn);
    const savedQuickCard = el('div', { className: 'studio-card color-saved-quick' });
    const quickHeader = el('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px' } }, [
      el('span', { className: 'panel-title', style: { margin: '0' } }, `Paletas Salvas (${savedPalettes.length})`),
      el(
        'button',
        {
          type: 'button',
          className: 'studio-btn outline',
          style: { padding: '2px 7px', fontSize: '10px', height: '22px' },
          onClick: () => {
            subTab = 'paletas';
            render();
          },
        },
        'Gerenciar'
      ),
    ]);
    savedQuickCard.appendChild(quickHeader);
    if (savedPalettes.length === 0) {
      savedQuickCard.appendChild(
        el(
          'div',
          { style: { fontSize: '10.5px', color: 'var(--text-muted)', lineHeight: '1.35' } },
          'Nenhuma paleta salva ainda. Use "Identificar Cores" e clique em "Salvar paleta".'
        )
      );
    } else {
      const quickActive =
        savedPalettes.find((p) => p.id === colorStore.activePaletteId) || savedPalettes[savedPalettes.length - 1];
      const quickSel = el(
        'select',
        {
          className: 'studio-input',
          style: { width: '100%', height: '26px', fontSize: '10.5px' },
          'aria-label': 'Selecionar paleta salva',
          onChange: (e) => {
            colorStore = { ...colorStore, activePaletteId: e.target.value };
            saveColorStore(colorStore);
            render();
          },
        },
        savedPalettes.map((p) => el('option', { value: p.id }, `${p.name} (${(p.colors || []).length})`))
      );
      if (quickActive) quickSel.value = quickActive.id;
      const quickGrid = el('div', { className: 'color-saved-quick-grid' });
      (quickActive?.colors || []).forEach((sw) => {
        quickGrid.appendChild(
          el('button', {
            type: 'button',
            className: 'color-saved-quick-swatch',
            title: `${quickActive.name} · ${sw.hex} — clique para aplicar`,
            style: { background: `rgba(${sw.rgba.r}, ${sw.rgba.g}, ${sw.rgba.b}, ${sw.rgba.a ?? 1})` },
            onClick: () => handleSwatchPick(sw),
          })
        );
      });
      savedQuickCard.append(quickSel, quickGrid);
    }

    host.append(
      svWrap,
      el('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px' } }, [hueTrack, alphaTrack]),
      hexSection,
      savedQuickCard,
      el('div', { className: 'studio-card', style: { padding: '8px', display: 'flex', flexDirection: 'column', gap: '6px' } }, [
        modelTabs,
        modelHost,
      ])
    );

    drawSvCanvas();
    renderModelFields();
    refreshVisualControls();
  }

  function renderDiscoTab(host) {
    const cssSize = ctxState.isMobile ? 236 : 212;
    const dpr = Math.min(2, Math.max(1, (typeof window !== 'undefined' ? window.devicePixelRatio : 1) || 1));
    const backingSize = Math.round(cssSize * dpr);
    const cx = cssSize / 2;
    const cy = cssSize / 2;
    const outerRadius = cssSize / 2 - 4;
    const includeHash = ctxState.hexIncludeHash !== false;
    const hasSelection = (ctxState.selectedIds?.length || 0) > 0 || Boolean(ctxState.textEdit?.textId);

    const ensureWheelBuffer = () => {
      if (!wheelOffscreenCanvas) {
        wheelOffscreenCanvas = document.createElement('canvas');
      }
      const nextKey = `${backingSize}:${Math.round(wheelBrightness)}`;
      if (wheelBufferKey !== nextKey || !wheelBufferMeta) {
        wheelBufferMeta = renderContinuousWheelBuffer(wheelOffscreenCanvas, backingSize, wheelBrightness);
        wheelBufferKey = nextKey;
      }
    };

    ensureWheelBuffer();

    const metaRow = el('div', { className: 'color-wheel-meta-row' });
    const polarMetaText = el('span', { className: 'font-mono-num color-wheel-meta-text' }, '');
    const captureBtn = el(
      'button',
      {
        className: 'studio-btn outline',
        style: { padding: '3px 7px', fontSize: '10.5px', height: '24px' },
        title: 'Sincronizar indicador A com a cor do objeto selecionado',
        onClick: () => {
          const ext = resolveInitialColorFromContext() || currentRgba;
          const p = polarFromRgba(ext);
          wheelAngleRad = p.angleRad;
          wheelRadiusNorm = p.radiusNorm;
          wheelBrightness = p.brightnessPct;
          wheelSwapped = false;
          wheelActiveRole = 'A';
          brightSlider.value = String(Math.round(wheelBrightness));
          brightLbl.textContent = `${Math.round(wheelBrightness)}%`;
          ensureWheelBuffer();
          syncWheelFrame(false);
        },
      },
      [icon('focus', 12), 'Capturar']
    );
    metaRow.append(polarMetaText, captureBtn);

    const wheelStage = el('div', { className: 'color-wheel-stage' });
    const canvas = el('canvas', {
      width: String(backingSize),
      height: String(backingSize),
      className: 'color-wheel-canvas',
      style: { width: `${cssSize}px`, height: `${cssSize}px` },
      'aria-label': 'Disco cromático contínuo com dois indicadores simétricos A e B',
    });
    wheelStage.appendChild(canvas);

    const brightValPct = Math.round(wheelBrightness);
    const brightLbl = el('span', { className: 'font-mono-num', style: { fontSize: '10.5px', color: 'var(--text-secondary)', minWidth: '34px', textAlign: 'right' } }, `${brightValPct}%`);
    const brightSlider = el('input', {
      type: 'range',
      min: '15',
      max: '100',
      value: String(brightValPct),
      className: 'color-wheel-bright-range',
      title: 'Ajustar luminosidade do disco cromático',
      onInput: (e) => {
        wheelBrightness = clampNum(Number(e.target.value) || 100, 15, 100);
        brightLbl.textContent = `${Math.round(wheelBrightness)}%`;
        ensureWheelBuffer();
        syncWheelFrame(false);
      },
      onChange: () => {
        if (wheelLivePreview && hasSelection) {
          const activeSample = wheelActiveRole === 'A' ? sampleA : sampleB;
          if (activeSample) {
            applyColor(activeSample.rgba, { commit: true, recordHistory: true, label: `Disco ${wheelActiveRole} (${activeSample.hex6})` });
          }
        }
      },
    });

    const brightRow = el('div', { className: 'color-wheel-bright-row' }, [
      el('span', { style: { fontSize: '11px', color: 'var(--text-secondary)', whiteSpace: 'nowrap' } }, 'Luminosidade'),
      brightSlider,
      brightLbl,
    ]);

    const swapRolesBtn = el(
      'button',
      {
        className: 'studio-btn outline color-wheel-swap-btn',
        title: 'Inverter as cores entre A e B mantendo os indicadores nas mesmas posições do disco',
        onClick: () => {
          wheelSwapped = !wheelSwapped;
          syncWheelFrame(false);
          callbacks.onNotify?.('Funções A ↔ B invertidas sem alterar a geometria dos indicadores.', 'info');
        },
      },
      [icon('swap', 14), el('span', {}, 'Trocar funções (A ↔ B)')]
    );

    const liveToggle = el('label', { className: 'checkbox-row', style: { fontSize: '10.5px', color: 'var(--text-secondary)' } }, [
      el('input', {
        type: 'checkbox',
        checked: wheelLivePreview,
        onChange: (e) => {
          wheelLivePreview = e.target.checked;
        },
      }),
      'Prévia ao vivo no alvo',
    ]);

    const controlsRow = el('div', { className: 'color-wheel-controls-row' }, [
      swapRolesBtn,
      liveToggle,
    ]);

    let sampleA = buildColorSample(currentRgba, includeHash);
    let sampleB = buildColorSample(currentRgba, includeHash);

    const applyRoleToTarget = (role, targetKind) => {
      if (!hasSelection) {
        callbacks.onNotify?.(
          `Selecione um objeto na prancheta para aplicar ao ${targetKind === 'stroke' ? 'contorno' : 'preenchimento'}.`,
          'info'
        );
        return;
      }
      const chosen = role === 'A' ? sampleA : sampleB;
      if (!chosen) return;
      wheelActiveRole = role;
      setEditedRgba(chosen.rgba);
      originalRgba = { ...chosen.rgba };
      recordColorInHistory(chosen.rgba);
      callbacks.onApplyColor?.(chosen.rgba, {
        target: { kind: targetKind, stopIndex: 0 },
        commit: true,
        label: `Disco ${role} → ${targetKind === 'stroke' ? 'Contorno' : 'Preenchimento'} (${chosen.hex6})`,
      });
      callbacks.onNotify?.(
        `Cor ${role} (${chosen.hex6}) aplicada ao ${targetKind === 'stroke' ? 'contorno' : 'preenchimento'}.`,
        'success'
      );
    };

    const createRoleCard = (role) => {
      const card = el('div', {
        className: 'studio-card color-ab-card',
        'data-active': String(wheelActiveRole === role),
      });
      const badge = el('span', { className: 'color-ab-badge' }, role);
      const swatch = el('span', { className: 'color-ab-swatch' });
      const titleAngle = el('span', { className: 'font-mono-num color-ab-angle' }, '');
      const copyBtn = el(
        'button',
        {
          className: 'studio-btn outline color-ab-copy-btn',
          title: `Copiar código HEX da Cor ${role}`,
          onClick: (e) => {
            e.stopPropagation();
            const s = role === 'A' ? sampleA : sampleB;
            copyColorText(s.hex, `HEX ${role}`);
          },
        },
        [icon('copy', 12), 'Copiar']
      );

      const hexValBtn = el(
        'button',
        {
          className: 'color-ab-readout-btn font-mono-num',
          title: `Copiar HEX da Cor ${role}`,
          onClick: (e) => {
            e.stopPropagation();
            const s = role === 'A' ? sampleA : sampleB;
            copyColorText(s.hex, `HEX ${role}`);
          },
        },
        ''
      );
      const rgbValBtn = el(
        'button',
        {
          className: 'color-ab-readout-btn font-mono-num',
          title: `Copiar RGB da Cor ${role}`,
          onClick: (e) => {
            e.stopPropagation();
            const s = role === 'A' ? sampleA : sampleB;
            copyColorText(s.rgbString, `RGB ${role}`);
          },
        },
        ''
      );
      const hslValBtn = el(
        'button',
        {
          className: 'color-ab-readout-btn font-mono-num',
          title: `Copiar HSL da Cor ${role}`,
          onClick: (e) => {
            e.stopPropagation();
            const s = role === 'A' ? sampleA : sampleB;
            copyColorText(s.hslString, `HSL ${role}`);
          },
        },
        ''
      );

      const fillBtn = el(
        'button',
        {
          className: 'studio-btn primary color-ab-apply-btn',
          title: `Aplicar Cor ${role} ao preenchimento da seleção`,
          onClick: (e) => {
            e.stopPropagation();
            applyRoleToTarget(role, 'fill');
          },
        },
        'Preenchimento'
      );

      const strokeBtn = el(
        'button',
        {
          className: 'studio-btn outline color-ab-apply-btn',
          title: `Aplicar Cor ${role} ao contorno da seleção`,
          onClick: (e) => {
            e.stopPropagation();
            applyRoleToTarget(role, 'stroke');
          },
        },
        'Contorno'
      );

      card.addEventListener('click', () => {
        if (wheelActiveRole !== role) {
          wheelActiveRole = role;
          syncWheelFrame(false);
        }
      });

      card.append(
        el('div', { className: 'color-ab-card-head' }, [
          el('div', { style: { display: 'flex', alignItems: 'center', gap: '6px', minWidth: '0' } }, [
            badge,
            swatch,
            el('div', { style: { display: 'flex', flexDirection: 'column', minWidth: '0' } }, [
              el('span', { style: { fontWeight: '700', fontSize: '11.5px', lineHeight: '1.1' } }, `Cor ${role}`),
              titleAngle,
            ]),
          ]),
          copyBtn,
        ]),
        el('div', { className: 'color-ab-readouts' }, [
          el('div', { className: 'color-ab-readout-row' }, [el('span', { className: 'color-ab-model-lbl' }, 'HEX'), hexValBtn]),
          el('div', { className: 'color-ab-readout-row' }, [el('span', { className: 'color-ab-model-lbl' }, 'RGB'), rgbValBtn]),
          el('div', { className: 'color-ab-readout-row' }, [el('span', { className: 'color-ab-model-lbl' }, 'HSL'), hslValBtn]),
        ]),
        el('div', { className: 'color-ab-actions' }, [fillBtn, strokeBtn])
      );

      return { card, badge, swatch, titleAngle, hexValBtn, rgbValBtn, hslValBtn };
    };

    const cardA = createRoleCard('A');
    const cardB = createRoleCard('B');

    const updateCardUi = (cardObj, sample, angleDeg, isActive) => {
      cardObj.card.dataset.active = String(isActive);
      cardObj.swatch.style.background = sample.hex6;
      cardObj.titleAngle.textContent = `${angleDeg}° · ${Math.round(wheelRadiusNorm * 100)}%`;
      cardObj.hexValBtn.textContent = sample.hex;
      cardObj.rgbValBtn.textContent = sample.rgbString;
      cardObj.hslValBtn.textContent = sample.hslString;
    };

    const syncWheelFrame = (liveApply = false) => {
      const coords = computeSymmetricPairCoords({
        angleRad: wheelAngleRad,
        radiusNorm: wheelRadiusNorm,
        cx,
        cy,
        radius: outerRadius,
        swapped: wheelSwapped,
      });

      sampleA = sampleWheelBufferColor(wheelBufferMeta, coords.pointA.x * dpr, coords.pointA.y * dpr, { includeHash });
      sampleB = sampleWheelBufferColor(wheelBufferMeta, coords.pointB.x * dpr, coords.pointB.y * dpr, { includeHash });

      const ctx = canvas.getContext('2d');
      paintChromaticWheelOverlay(ctx, cssSize, dpr, wheelOffscreenCanvas, coords, sampleA, sampleB, wheelActiveRole);

      polarMetaText.textContent = `180° simétrico · Raio ${Math.round(coords.radiusNorm * 100)}% · A ${coords.angleDegA}° / B ${coords.angleDegB}°`;
      updateCardUi(cardA, sampleA, coords.angleDegA, wheelActiveRole === 'A');
      updateCardUi(cardB, sampleB, coords.angleDegB, wheelActiveRole === 'B');

      if (liveApply && wheelLivePreview && hasSelection) {
        const activeSample = wheelActiveRole === 'A' ? sampleA : sampleB;
        setEditedRgba(activeSample.rgba);
        applyColor(activeSample.rgba, { commit: false, recordHistory: false });
      }
    };

    // Pointer Events + Touch + requestAnimationFrame interaction loop
    let activePointerId = null;
    let draggedPointKey = 'p1';
    let pendingClient = null;

    const clientToCanvasPt = (clientX, clientY) => {
      const rect = canvas.getBoundingClientRect();
      return {
        x: ((clientX - rect.left) / Math.max(1, rect.width)) * cssSize,
        y: ((clientY - rect.top) / Math.max(1, rect.height)) * cssSize,
      };
    };

    const applyPointerCoords = (clientX, clientY, liveApply) => {
      const pt = clientToCanvasPt(clientX, clientY);
      const nextPolar = dragHandleToPolar({
        px: pt.x,
        py: pt.y,
        cx,
        cy,
        radius: outerRadius,
        draggedPointKey,
      });
      wheelAngleRad = nextPolar.angleRad;
      wheelRadiusNorm = nextPolar.radiusNorm;
      syncWheelFrame(liveApply);
    };

    const scheduleWheelRaf = () => {
      if (wheelRafId) return;
      wheelRafId = requestAnimationFrame(() => {
        wheelRafId = 0;
        if (pendingClient) {
          const { x, y } = pendingClient;
          pendingClient = null;
          applyPointerCoords(x, y, true);
        }
      });
    };

    canvas.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      e.preventDefault();
      activePointerId = e.pointerId;
      try {
        canvas.setPointerCapture(e.pointerId);
      } catch {
        // Ignore if pointer capture is unavailable
      }

      const pt = clientToCanvasPt(e.clientX, e.clientY);
      const coords = computeSymmetricPairCoords({
        angleRad: wheelAngleRad,
        radiusNorm: wheelRadiusNorm,
        cx,
        cy,
        radius: outerRadius,
        swapped: wheelSwapped,
      });
      const hitR = ctxState.isMobile || e.pointerType === 'touch' ? 28 : 20;
      const d1 = Math.hypot(pt.x - coords.p1.x, pt.y - coords.p1.y);
      const d2 = Math.hypot(pt.x - coords.p2.x, pt.y - coords.p2.y);

      if (d1 <= hitR || d2 <= hitR) {
        draggedPointKey = d1 <= d2 ? 'p1' : 'p2';
        wheelActiveRole = draggedPointKey === 'p1' ? (wheelSwapped ? 'B' : 'A') : (wheelSwapped ? 'A' : 'B');
      } else {
        draggedPointKey = wheelActiveRole === 'A' ? (wheelSwapped ? 'p2' : 'p1') : (wheelSwapped ? 'p1' : 'p2');
      }

      pendingClient = { x: e.clientX, y: e.clientY };
      scheduleWheelRaf();
    });

    canvas.addEventListener('pointermove', (e) => {
      if (activePointerId !== e.pointerId) return;
      e.preventDefault();
      pendingClient = { x: e.clientX, y: e.clientY };
      scheduleWheelRaf();
    });

    const finishWheelPointer = (e) => {
      if (activePointerId !== e.pointerId) return;
      activePointerId = null;
      cancelWheelRaf();
      try {
        if (canvas.hasPointerCapture(e.pointerId)) {
          canvas.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore release errors
      }
      if (pendingClient) {
        const { x, y } = pendingClient;
        pendingClient = null;
        applyPointerCoords(x, y, false);
      }
      if (wheelLivePreview && hasSelection) {
        const activeSample = wheelActiveRole === 'A' ? sampleA : sampleB;
        setEditedRgba(activeSample.rgba);
        originalRgba = { ...activeSample.rgba };
        applyColor(activeSample.rgba, { commit: true, recordHistory: true, label: `Disco ${wheelActiveRole} (${activeSample.hex6})` });
      }
    };

    canvas.addEventListener('pointerup', finishWheelPointer);
    canvas.addEventListener('pointercancel', finishWheelPointer);

    host.append(
      metaRow,
      wheelStage,
      brightRow,
      controlsRow,
      el('div', { className: 'color-ab-pair-grid' }, [cardA.card, cardB.card])
    );

    syncWheelFrame(false);
  }

  function renderPaletasTab(host) {
    const activePal =
      colorStore.palettes.find((p) => p.id === colorStore.activePaletteId) || colorStore.palettes[0];

    const palSel = el(
      'select',
      {
        className: 'studio-input',
        style: { flex: '1', minWidth: '0' },
        onChange: (e) => {
          colorStore = { ...colorStore, activePaletteId: e.target.value };
          saveColorStore(colorStore);
          render();
        },
      },
      colorStore.palettes.map((p) =>
        el('option', { value: p.id }, `${p.name} (${p.colors.length})${p.isBuiltIn ? '' : ' ★'}`)
      )
    );
    if (activePal) palSel.value = activePal.id;

    // Palette CRUD Actions
    const actionsRow = el('div', { className: 'color-pal-actions' }, [
      el(
        'button',
        {
          className: 'studio-btn outline',
          title: 'Nova paleta personalizada',
          onClick: () => {
            const count = colorStore.palettes.filter((p) => !p.isBuiltIn).length + 1;
            const created = {
              id: createId('pal'),
              name: `Minha Paleta ${count}`,
              isBuiltIn: false,
              colors: [createSwatchEntry(currentRgba, 'Cor Inicial')],
            };
            colorStore = {
              ...colorStore,
              palettes: [...colorStore.palettes, created],
              activePaletteId: created.id,
            };
            saveColorStore(colorStore);
            callbacks.onNotify?.(`Paleta "${created.name}" criada!`, 'success');
            render();
          },
        },
        [icon('plus', 13), 'Nova']
      ),
      el(
        'button',
        {
          className: 'studio-btn outline',
          title: 'Duplicar paleta atual como personalizada',
          onClick: () => {
            if (!activePal) return;
            const dup = {
              id: createId('pal'),
              name: `${activePal.name} (Cópia)`,
              isBuiltIn: false,
              colors: activePal.colors.map((c) => createSwatchEntry(c.rgba || c.hex, c.name)),
            };
            colorStore = {
              ...colorStore,
              palettes: [...colorStore.palettes, dup],
              activePaletteId: dup.id,
            };
            saveColorStore(colorStore);
            callbacks.onNotify?.('Paleta duplicada!', 'success');
            render();
          },
        },
        [icon('copy', 13), 'Duplicar']
      ),
      el(
        'button',
        {
          className: 'studio-btn outline',
          title: 'Importar paleta (.json, .hex, .gpl)',
          onClick: () => paletteFileInput.click(),
        },
        [icon('upload', 13), 'Importar']
      ),
      el(
        'button',
        {
          className: 'studio-btn outline',
          title: 'Exportar paleta em JSON',
          onClick: () => {
            if (!activePal) return;
            const json = exportPaletteJson(activePal);
            const blob = new Blob([json], { type: 'application/json' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `${activePal.name.toLowerCase().replace(/\s+/g, '-')}.json`;
            a.click();
            URL.revokeObjectURL(url);
            callbacks.onNotify?.('Paleta exportada em JSON!', 'success');
          },
        },
        [icon('download', 13), 'Exportar']
      ),
    ]);

    host.append(el('div', { style: { display: 'flex', gap: '6px', alignItems: 'center' } }, [palSel]), actionsRow);

    // Custom palette rename / delete controls
    if (activePal && !activePal.isBuiltIn) {
      const renameInput = el('input', {
        type: 'text',
        className: 'studio-input',
        value: activePal.name,
        style: { flex: '1', height: '28px', fontSize: '11px' },
        onChange: (e) => {
          const val = e.target.value.trim();
          if (!val) return;
          colorStore = {
            ...colorStore,
            palettes: colorStore.palettes.map((p) => (p.id === activePal.id ? { ...p, name: val } : p)),
          };
          saveColorStore(colorStore);
          render();
        },
      });
      host.appendChild(
        el('div', { style: { display: 'flex', gap: '6px', alignItems: 'center' } }, [
          renameInput,
          el(
            'button',
            {
              className: 'icon-btn',
              title: 'Excluir paleta personalizada',
              style: { color: 'var(--danger)' },
              onClick: () => {
                const rest = colorStore.palettes.filter((p) => p.id !== activePal.id);
                colorStore = {
                  ...colorStore,
                  palettes: rest,
                  activePaletteId: rest[0]?.id,
                };
                saveColorStore(colorStore);
                callbacks.onNotify?.('Paleta excluída.', 'info');
                render();
              },
            },
            icon('trash', 14)
          ),
        ])
      );
    }

    // Add current color to active (or auto-cloned custom) palette + Favorite filter
    const nameInput = el('input', {
      type: 'text',
      className: 'studio-input',
      placeholder: 'Nome da cor (opcional)',
      value: newSwatchName,
      style: { flex: '1', height: '28px', fontSize: '11px' },
      onInput: (e) => {
        newSwatchName = e.target.value;
      },
    });

    host.appendChild(
      el('div', { style: { display: 'flex', gap: '6px', alignItems: 'center' } }, [
        nameInput,
        el(
          'button',
          {
            className: 'studio-btn primary',
            style: { padding: '0 9px', height: '28px', fontSize: '11px' },
            title: 'Salvar cor atual na paleta',
            onClick: () => {
              let targetPal = activePal;
              let palettes = [...colorStore.palettes];
              if (!targetPal || targetPal.isBuiltIn) {
                targetPal = {
                  id: createId('pal'),
                  name: `${activePal?.name || 'Custom'} (Editada)`,
                  isBuiltIn: false,
                  colors: [...(activePal?.colors || [])],
                };
                palettes.push(targetPal);
              }
              const entry = createSwatchEntry(currentRgba, newSwatchName.trim());
              palettes = palettes.map((p) =>
                p.id === targetPal.id ? { ...p, colors: [...p.colors, entry] } : p
              );
              newSwatchName = '';
              colorStore = { ...colorStore, palettes, activePaletteId: targetPal.id };
              saveColorStore(colorStore);
              callbacks.onNotify?.(`Cor adicionada à paleta "${targetPal.name}"!`, 'success');
              render();
            },
          },
          [icon('plus', 13), 'Salvar Cor']
        ),
        el(
          'button',
          {
            className: filterFavorites ? 'studio-btn primary' : 'studio-btn outline',
            style: { padding: '0 8px', height: '28px' },
            title: 'Filtrar somente cores favoritas',
            onClick: () => {
              filterFavorites = !filterFavorites;
              render();
            },
          },
          icon(filterFavorites ? 'starFilled' : 'star', 14)
        ),
      ])
    );

    // Swatch list
    const listItems = filterFavorites ? (colorStore.favorites || []) : (activePal?.colors || []);
    if (listItems.length === 0) {
      host.appendChild(
        el(
          'div',
          { style: { padding: '16px', textAlign: 'center', color: 'var(--text-secondary)', fontSize: '11.5px' } },
          filterFavorites ? 'Nenhuma cor favoritada ainda.' : 'Paleta vazia. Salve uma cor acima.'
        )
      );
      return;
    }

    const listWrap = el('div', { className: 'color-swatch-list' });
    listItems.forEach((sw, idx) => {
      const fav = isFavorite(sw.hex);
      const isSelectedColor = rgbaEquals(sw.rgba, currentRgba);
      const row = el('div', {
        className: 'color-swatch-row',
        'data-active': String(isSelectedColor),
      });

      const pickBtn = el(
        'button',
        {
          className: 'color-swatch-pick',
          onClick: () => handleSwatchPick(sw),
        },
        [
          el('span', {
            className: 'color-swatch-chip',
            style: { background: `rgba(${sw.rgba.r}, ${sw.rgba.g}, ${sw.rgba.b}, ${sw.rgba.a ?? 1})` },
          }),
          el('div', { style: { minWidth: '0', textAlign: 'left', flex: '1' } }, [
            el('div', { className: 'color-swatch-name' }, sw.name || sw.hex),
            el('div', { className: 'color-swatch-hex font-mono-num' }, sw.hex),
          ]),
        ]
      );

      const tools = el('div', { style: { display: 'flex', alignItems: 'center', gap: '2px' } }, [
        el(
          'button',
          {
            className: 'icon-btn',
            style: { width: '24px', height: '24px', color: fav ? '#FACC15' : 'var(--text-muted)' },
            title: fav ? 'Remover favorito' : 'Favoritar cor',
            onClick: () => toggleFavorite(sw),
          },
          icon(fav ? 'starFilled' : 'star', 13)
        ),
      ]);

      if (!filterFavorites && activePal && !activePal.isBuiltIn) {
        if (idx > 0) {
          tools.appendChild(
            el(
              'button',
              {
                className: 'icon-btn',
                style: { width: '22px', height: '22px' },
                title: 'Mover acima',
                onClick: () => {
                  const cols = [...activePal.colors];
                  [cols[idx - 1], cols[idx]] = [cols[idx], cols[idx - 1]];
                  colorStore = {
                    ...colorStore,
                    palettes: colorStore.palettes.map((p) => (p.id === activePal.id ? { ...p, colors: cols } : p)),
                  };
                  saveColorStore(colorStore);
                  render();
                },
              },
              icon('chevronUp', 12)
            )
          );
        }
        tools.appendChild(
          el(
            'button',
            {
              className: 'icon-btn',
              style: { width: '22px', height: '22px', color: 'var(--danger)' },
              title: 'Remover da paleta',
              onClick: () => {
                colorStore = {
                  ...colorStore,
                  palettes: colorStore.palettes.map((p) =>
                    p.id === activePal.id ? { ...p, colors: p.colors.filter((c) => c.id !== sw.id) } : p
                  ),
                };
                saveColorStore(colorStore);
                render();
              },
            },
            icon('close', 12)
          )
        );
      }

      row.append(pickBtn, tools);
      listWrap.appendChild(row);
    });
    host.appendChild(listWrap);
  }

  function renderHistoricoTab(host) {
    const hist = colorStore.history || [];
    host.appendChild(
      el('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center' } }, [
        el('span', { className: 'panel-title', style: { margin: '0' } }, `Cores Recentes (${hist.length})`),
        hist.length > 0
          ? el(
              'button',
              {
                className: 'studio-btn outline',
                style: { padding: '3px 8px', fontSize: '11px', color: 'var(--danger)' },
                onClick: () => {
                  colorStore = { ...colorStore, history: [] };
                  saveColorStore(colorStore);
                  render();
                },
              },
              'Limpar'
            )
          : null,
      ])
    );

    if (hist.length === 0) {
      host.appendChild(
        el(
          'div',
          { className: 'studio-card', style: { padding: '14px', textAlign: 'center', color: 'var(--text-secondary)', fontSize: '11.5px' } },
          'Aplique ou capture cores no canvas para registrar seu histórico recente.'
        )
      );
    } else {
      const grid = el('div', { className: 'color-history-grid' });
      hist.forEach((sw) => {
        grid.appendChild(
          el(
            'button',
            {
              className: 'color-grid-swatch',
              title: `${sw.hex} — Clique para aplicar`,
              onClick: () => handleSwatchPick(sw),
            },
            [
              el('span', {
                className: 'color-grid-swatch-fill',
                style: { background: `rgba(${sw.rgba.r}, ${sw.rgba.g}, ${sw.rgba.b}, ${sw.rgba.a ?? 1})` },
              }),
              el('span', { className: 'font-mono-num', style: { fontSize: '9.5px' } }, sw.hex),
            ]
          )
        );
      });
      host.appendChild(grid);
    }

    // Document used colors
    if (ctxState.doc) {
      const docColors = collectUsedColors(ctxState.doc);
      if (docColors.length > 0) {
        host.appendChild(el('div', { className: 'panel-title', style: { marginTop: '6px' } }, 'Cores em Uso no Documento'));
        const docGrid = el('div', { className: 'color-history-grid' });
        docColors.forEach((hex) => {
          const entry = createSwatchEntry(hex);
          docGrid.appendChild(
            el(
              'button',
              {
                className: 'color-grid-swatch',
                title: `${entry.hex} — Aplicar`,
                onClick: () => handleSwatchPick(entry),
              },
              [
                el('span', { className: 'color-grid-swatch-fill', style: { background: entry.hex } }),
                el('span', { className: 'font-mono-num', style: { fontSize: '9.5px' } }, entry.hex),
              ]
            )
          );
        });
        host.appendChild(docGrid);
      }
    }
  }

  function renderExtrairTab(host) {
    const runExtraction = async (scope) => {
      if (!callbacks.onExtractPalette) return;
      isExtracting = true;
      render();
      try {
        const res = await callbacks.onExtractPalette({
          scope,
          maxColors: maxExtractColors,
          threshold: clusterThreshold,
        });
        extractedSwatches = res || [];
        if (extractedSwatches.length === 0) {
          callbacks.onNotify?.('Nenhuma cor encontrada para o escopo selecionado.', 'warning');
        }
      } finally {
        isExtracting = false;
        render();
      }
    };

    const threshLbl = el('span', {}, `Agrupamento (${clusterThreshold})`);
    const maxSel = el(
      'select',
      {
        className: 'studio-input',
        style: { width: '74px', height: '28px', fontSize: '11px' },
        onChange: (e) => {
          maxExtractColors = Number(e.target.value) || 8;
        },
      },
      [4, 6, 8, 12].map((n) => el('option', { value: String(n) }, `${n} cores`))
    );
    maxSel.value = String(maxExtractColors);

    const hasSingleSel = (ctxState.selectedIds?.length || 0) === 1;
    if (callbacks.onOpenColorIdentify) {
      host.appendChild(
        el(
          'button',
          {
            type: 'button',
            className: 'studio-btn primary',
            style: { width: '100%', justifyContent: 'center', gap: '6px' },
            disabled: !hasSingleSel,
            title: hasSingleSel
              ? 'Abrir janela dedicada de identificação automática de cores por blocos'
              : 'Selecione exatamente 1 imagem ou objeto',
            onClick: () => callbacks.onOpenColorIdentify?.(),
          },
          [icon('palette', 14), el('span', {}, 'Identificar Cores (por blocos)...')]
        )
      );
    }

    host.appendChild(
      el('div', { className: 'studio-card', style: { padding: '8px', display: 'flex', flexDirection: 'column', gap: '8px' } }, [
        el('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' } }, [
          threshLbl,
          maxSel,
        ]),
        el('input', {
          type: 'range',
          min: '18',
          max: '72',
          value: String(clusterThreshold),
          style: { width: '100%', accentColor: 'var(--accent-primary)' },
          onInput: (e) => {
            clusterThreshold = Number(e.target.value);
            threshLbl.textContent = `Agrupamento (${clusterThreshold})`;
          },
        }),
        el('div', { className: 'color-extract-btns' }, [
          el(
            'button',
            {
              className: 'studio-btn outline',
              disabled: isExtracting || (ctxState.selectedIds?.length || 0) === 0,
              onClick: () => runExtraction('object'),
            },
            'Objeto Atual'
          ),
          el(
            'button',
            {
              className: 'studio-btn outline',
              disabled: isExtracting || (ctxState.selectedIds?.length || 0) === 0,
              onClick: () => runExtraction('selection'),
            },
            'Seleção'
          ),
          el(
            'button',
            {
              className: 'studio-btn primary',
              disabled: isExtracting,
              onClick: () => runExtraction('artboard'),
            },
            isExtracting ? 'Extraindo...' : 'Prancheta'
          ),
        ]),
      ])
    );

    if (extractedSwatches.length > 0) {
      host.appendChild(
        el('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center' } }, [
          el('span', { className: 'panel-title', style: { margin: '0' } }, `Paleta Extraída (${extractedSwatches.length})`),
          el(
            'button',
            {
              className: 'studio-btn primary',
              style: { padding: '4px 8px', fontSize: '11px' },
              onClick: () => {
                const count = colorStore.palettes.filter((p) => !p.isBuiltIn).length + 1;
                const created = {
                  id: createId('pal'),
                  name: `Extraída ${count}`,
                  isBuiltIn: false,
                  colors: extractedSwatches.map((s) => createSwatchEntry(s.rgba || s.hex, s.hex)),
                };
                colorStore = {
                  ...colorStore,
                  palettes: [...colorStore.palettes, created],
                  activePaletteId: created.id,
                };
                saveColorStore(colorStore);
                callbacks.onNotify?.(`Paleta "${created.name}" salva!`, 'success');
                subTab = 'paletas';
                render();
              },
            },
            [icon('plus', 12), 'Salvar Paleta']
          ),
        ])
      );

      const list = el('div', { className: 'color-swatch-list' });
      extractedSwatches.forEach((sw) => {
        list.appendChild(
          el('div', { className: 'color-swatch-row' }, [
            el(
              'button',
              {
                className: 'color-swatch-pick',
                onClick: () => handleSwatchPick(sw),
              },
              [
                el('span', {
                  className: 'color-swatch-chip',
                  style: { background: `rgba(${sw.rgba.r}, ${sw.rgba.g}, ${sw.rgba.b}, ${sw.rgba.a ?? 1})` },
                }),
                el('span', { className: 'font-mono-num', style: { fontSize: '11px' } }, sw.hex),
              ]
            ),
            el(
              'button',
              {
                className: 'icon-btn',
                style: { width: '24px', height: '24px' },
                title: 'Copiar HEX',
                onClick: async () => {
                  try {
                    await navigator.clipboard?.writeText(sw.hex);
                    callbacks.onNotify?.(`${sw.hex} copiado!`, 'success');
                  } catch {
                    // ignore
                  }
                },
              },
              icon('copy', 12)
            ),
          ])
        );
      });
      host.appendChild(list);
    }
  }

  function render() {
    cancelWheelRaf();
    if (lastTabBody) captureElementScroll(lastTabBody, lastTabScrollKey);
    root.innerHTML = '';
    root.appendChild(paletteFileInput);
    root.appendChild(renderHeaderStrip());
    root.appendChild(renderSubTabs());
    const tabBody = el('div', { className: 'color-tab-body' });
    if (subTab === 'seletor') renderSeletorTab(tabBody);
    else if (subTab === 'disco') renderDiscoTab(tabBody);
    else if (subTab === 'paletas') renderPaletasTab(tabBody);
    else if (subTab === 'historico') renderHistoricoTab(tabBody);
    else renderExtrairTab(tabBody);
    root.appendChild(tabBody);
    const key = `color:${ctxState.isMobile ? 'm' : 'd'}:${subTab}`;
    lastTabBody = tabBody;
    lastTabScrollKey = key;
    bindPanelScrollMemory(tabBody, key);
  }

  return {
    el: root,
    update,
    setSubTab: (tab) => {
      subTab = tab;
      render();
    },
    pushHistoryColor: (rgba) => {
      recordColorInHistory(rgba);
      if (subTab === 'historico') render();
    },
    getColorStore: () => colorStore,
    reloadColorStore: () => {
      colorStore = loadColorStore();
      render();
    },
  };
}
