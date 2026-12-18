import { el } from '../core/dom.js';
import { createId } from '../core/id.js';
import { icon } from '../ui/icons.js';
import { createSwatchEntry, loadColorStore, saveColorStore } from './colorEngine.js';
import { computeIdentifySettings, identifyColorsFromTarget } from './colorIdentifyEngine.js';

/**
 * Dedicated "Identificar Cores" window for the currently selected image or object.
 * - Automated non-blocking chunked analysis with animated scan preview
 * - Unified precision controller (1..100) + max colors + near-transparent filter
 * - Manual-only palette saving (NEVER auto-saves!) synced across all color selectors
 */
export function openColorIdentifyModal({
  doc,
  targetObj,
  hexIncludeHash = true,
  onApplyColor,
  onSavedPalette,
  onNotify,
}) {
  if (!doc || !targetObj) {
    onNotify?.('Selecione uma imagem ou objeto para identificar as cores.', 'warning');
    return null;
  }

  let precision = 62;
  let maxColors = 10;
  let ignoreNearTransparent = true;
  let isAnalyzing = false;
  let abortCtrl = null;
  let reanalyzeTimer = null;
  let results = [];
  let selectedKeys = new Set();
  let lastStats = null;
  let lastSourceType = '';
  let previewCanvasSource = null;
  let savedConfirmed = false;
  let paletteName = `Paleta — ${targetObj.name || (targetObj.kind === 'image' ? 'Imagem' : 'Objeto')}`;

  const backdrop = el('div', { className: 'modal-backdrop', 'data-color-identify-modal': 'true' });
  const card = el('div', { className: 'modal-card cid-modal', role: 'dialog', 'aria-label': 'Identificar Cores' });

  const formatDisplayHex = (hex) => (hexIncludeHash ? hex : String(hex || '').replace(/^#/, ''));

  const copyHex = async (hex) => {
    const text = formatDisplayHex(hex);
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        onNotify?.(`Cor copiada: ${text}`, 'success');
        return;
      }
    } catch {
      // Fallback below
    }
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
      onNotify?.(`Cor copiada: ${text}`, 'success');
    } catch {
      onNotify?.(`Cor: ${text}`, 'info');
    }
  };

  function close() {
    clearTimeout(reanalyzeTimer);
    if (abortCtrl) {
      abortCtrl.abort();
      abortCtrl = null;
    }
    document.removeEventListener('keydown', onEsc);
    backdrop.remove();
  }

  const onEsc = (e) => {
    if (e.key === 'Escape') close();
  };
  document.addEventListener('keydown', onEsc);
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) close();
  });

  // Dynamic UI refs
  const previewCanvasEl = el('canvas', { className: 'cid-preview-canvas' });
  const previewEmptyEl = el('div', { className: 'cid-preview-empty' }, 'Preparando visualização...');
  const scanBandEl = el('div', { className: 'cid-scan-band hidden' });
  const statsLineEl = el('div', { className: 'cid-stats-line font-mono-num' }, 'Aguardando análise...');

  const progressFillEl = el('div', { className: 'cid-progress-fill', style: { width: '0%' } });
  const progressTextEl = el('span', { className: 'cid-progress-label' }, 'Pronto para identificar');
  const progressWrapEl = el('div', { className: 'cid-progress-box' }, [
    el('div', { className: 'cid-progress-track' }, [progressFillEl]),
    progressTextEl,
  ]);

  const precisionBadgeEl = el('span', { className: 'cid-precision-badge font-mono-num' });
  const precisionMetaEl = el('div', { className: 'cid-precision-meta font-mono-num' });
  const swatchesHostEl = el('div', { className: 'cid-swatch-list' });
  const resultsHeaderEl = el('div', { className: 'cid-results-head' });

  const nameInputEl = el('input', {
    type: 'text',
    className: 'studio-input',
    value: paletteName,
    placeholder: 'Nome da paleta...',
    'aria-label': 'Nome da paleta',
    style: { flex: '1', minWidth: '0' },
    onInput: (e) => {
      paletteName = e.target.value;
      savedConfirmed = false;
      updateSaveBarState();
    },
  });

  const saveHintEl = el('div', { className: 'cid-save-hint' }, 'Não salva automaticamente — clique para salvar.');
  const saveBtnEl = el(
    'button',
    {
      type: 'button',
      className: 'studio-btn primary cid-save-btn',
      'data-cid-save-palette': 'true',
      disabled: true,
      onClick: handleSavePalette,
    },
    [icon('save', 14), el('span', {}, 'Salvar paleta')]
  );

  const runBtnEl = el(
    'button',
    {
      type: 'button',
      className: 'studio-btn outline',
      onClick: () => runAnalysis(),
    },
    [icon('rotateCcw', 13), el('span', {}, 'Analisar')]
  );

  const cancelBtnEl = el(
    'button',
    {
      type: 'button',
      className: 'studio-btn outline hidden',
      onClick: () => {
        if (abortCtrl) abortCtrl.abort();
      },
    },
    [icon('close', 13), el('span', {}, 'Parar')]
  );

  function syncPrecisionLabels() {
    const s = computeIdentifySettings(precision, { maxColors, ignoreNearTransparent });
    precisionBadgeEl.textContent = `${s.precision}% · ${s.tierLabel}`;
    precisionMetaEl.textContent = `Res. máx. ${s.maxSide}px · Passo ${s.pixelStep}px · Tolerância ΔE≈${s.threshold} · ${s.bucketBits} bits`;
  }

  function paintPreviewCanvas(srcCanvas) {
    previewCanvasSource = srcCanvas || null;
    if (!srcCanvas) {
      previewCanvasEl.classList.add('hidden');
      previewEmptyEl.classList.remove('hidden');
      previewEmptyEl.textContent = 'Visualização vetorial direta (sem bitmap)';
      return;
    }
    const maxW = 300;
    const maxH = 220;
    const scale = Math.min(1, maxW / Math.max(1, srcCanvas.width), maxH / Math.max(1, srcCanvas.height));
    const dw = Math.max(16, Math.round(srcCanvas.width * scale));
    const dh = Math.max(16, Math.round(srcCanvas.height * scale));
    previewCanvasEl.width = dw;
    previewCanvasEl.height = dh;
    const ctx = previewCanvasEl.getContext('2d');
    ctx.clearRect(0, 0, dw, dh);
    ctx.drawImage(srcCanvas, 0, 0, dw, dh);
    previewCanvasEl.classList.remove('hidden');
    previewEmptyEl.classList.add('hidden');
  }

  function updateScanOverlay(info) {
    if (!info || info.stage === 'done' || !previewCanvasSource) {
      scanBandEl.classList.add('hidden');
      return;
    }
    if (info.stage === 'chunks' && info.height > 0) {
      const topPct = Math.max(0, Math.min(100, (info.yStart / info.height) * 100));
      const hPct = Math.max(6, Math.min(100 - topPct, ((info.yEnd - info.yStart) / info.height) * 100));
      scanBandEl.style.top = `${topPct.toFixed(1)}%`;
      scanBandEl.style.height = `${hPct.toFixed(1)}%`;
      scanBandEl.classList.remove('hidden');
    } else {
      scanBandEl.classList.add('hidden');
    }
  }

  function updateSaveBarState() {
    const selectedCount = selectedKeys.size;
    saveBtnEl.disabled = isAnalyzing || selectedCount === 0;
    const labelSpan = saveBtnEl.querySelector('span');
    if (savedConfirmed) {
      if (labelSpan) labelSpan.textContent = 'Salva!';
      saveHintEl.textContent = 'Paleta salva e disponível em todos os seletores de cor.';
      saveHintEl.setAttribute('data-tone', 'ok');
    } else if (selectedCount > 0) {
      if (labelSpan) labelSpan.textContent = `Salvar paleta (${selectedCount})`;
      saveHintEl.textContent = 'Não salva automaticamente — clique para salvar.';
      saveHintEl.setAttribute('data-tone', 'idle');
    } else {
      if (labelSpan) labelSpan.textContent = 'Salvar paleta';
      saveHintEl.textContent = isAnalyzing ? 'Analisando blocos...' : 'Selecione ao menos 1 cor para salvar.';
      saveHintEl.setAttribute('data-tone', 'idle');
    }
  }

  function handleSavePalette() {
    const chosen = results.filter((c) => selectedKeys.has(c.hex));
    if (chosen.length === 0) return;
    const store = loadColorStore();
    const cleanName = String(paletteName || '').trim() || `Paleta ${store.palettes.filter((p) => !p.isBuiltIn).length + 1}`;
    const created = {
      id: createId('pal'),
      name: cleanName,
      isBuiltIn: false,
      source: 'color-identify',
      createdAt: Date.now(),
      colors: chosen.map((sw) => createSwatchEntry(sw.rgba || sw.hex, sw.hex)),
    };
    const nextStore = {
      ...store,
      palettes: [...store.palettes, created],
      activePaletteId: created.id,
    };
    saveColorStore(nextStore);
    savedConfirmed = true;
    updateSaveBarState();
    onSavedPalette?.(created, nextStore);
    onNotify?.(`Paleta "${created.name}" salva com ${created.colors.length} cores! Disponível em todos os seletores.`, 'success');
  }

  function renderResults() {
    resultsHeaderEl.innerHTML = '';
    swatchesHostEl.innerHTML = '';

    const allChecked = results.length > 0 && selectedKeys.size === results.length;
    resultsHeaderEl.appendChild(
      el('div', { style: { display: 'flex', alignItems: 'center', gap: '8px' } }, [
        el('span', { className: 'panel-title', style: { margin: '0' } }, `Cores Identificadas (${results.length})`),
        lastSourceType === 'vector-fallback'
          ? el('span', { className: 'cid-source-chip' }, 'Metadados vetoriais')
          : lastSourceType === 'image'
            ? el('span', { className: 'cid-source-chip' }, 'Pixels da imagem')
            : lastSourceType === 'object-svg'
              ? el('span', { className: 'cid-source-chip' }, 'Objeto rasterizado')
              : null,
      ])
    );

    if (results.length > 0) {
      resultsHeaderEl.appendChild(
        el(
          'button',
          {
            type: 'button',
            className: 'studio-btn outline',
            style: { padding: '3px 8px', fontSize: '10.5px' },
            onClick: () => {
              if (allChecked) selectedKeys.clear();
              else selectedKeys = new Set(results.map((r) => r.hex));
              savedConfirmed = false;
              renderResults();
              updateSaveBarState();
            },
          },
          allChecked ? 'Desmarcar' : 'Marcar todas'
        )
      );
    }

    if (results.length === 0) {
      swatchesHostEl.appendChild(
        el('div', { className: 'cid-empty-results' }, isAnalyzing ? 'Identificando cores por blocos...' : 'Nenhuma cor detectada com os filtros atuais.')
      );
      return;
    }

    results.forEach((sw) => {
      const checked = selectedKeys.has(sw.hex);
      const dispHex = formatDisplayHex(sw.hex);
      const cb = el('input', {
        type: 'checkbox',
        checked,
        'aria-label': `Incluir ${dispHex} ao salvar`,
        style: { accentColor: 'var(--accent-primary)', cursor: 'pointer', flexShrink: '0' },
        onChange: () => {
          if (cb.checked) selectedKeys.add(sw.hex);
          else selectedKeys.delete(sw.hex);
          savedConfirmed = false;
          updateSaveBarState();
        },
      });

      const pct = Number.isFinite(sw.sharePct) ? sw.sharePct : 0;
      const barWidth = Math.max(4, Math.min(100, Number.isFinite(sw.relativePct) ? sw.relativePct : pct));

      swatchesHostEl.appendChild(
        el('div', { className: 'cid-swatch-row', 'data-checked': String(checked) }, [
          cb,
          el('button', {
            type: 'button',
            className: 'cid-swatch-chip',
            title: `Copiar ${dispHex}`,
            style: { background: `rgba(${sw.rgba.r}, ${sw.rgba.g}, ${sw.rgba.b}, ${sw.rgba.a ?? 1})` },
            onClick: () => copyHex(sw.hex),
          }),
          el('div', { className: 'cid-swatch-info' }, [
            el('div', { className: 'cid-swatch-top' }, [
              el('span', { className: 'cid-swatch-hex font-mono-num' }, dispHex),
              el('span', { className: 'cid-swatch-pct font-mono-num' }, `${pct.toFixed(1)}%`),
            ]),
            el('div', { className: 'cid-swatch-bar-track' }, [
              el('div', {
                className: 'cid-swatch-bar-fill',
                style: { width: `${barWidth}%`, background: sw.hex },
              }),
            ]),
          ]),
          el('div', { className: 'cid-swatch-actions' }, [
            onApplyColor
              ? el(
                  'button',
                  {
                    type: 'button',
                    className: 'icon-btn cid-mini-btn',
                    title: 'Aplicar ao preenchimento da seleção',
                    onClick: () => onApplyColor(sw.rgba, 'fill'),
                  },
                  'F'
                )
              : null,
            onApplyColor
              ? el(
                  'button',
                  {
                    type: 'button',
                    className: 'icon-btn cid-mini-btn',
                    title: 'Aplicar ao contorno da seleção',
                    onClick: () => onApplyColor(sw.rgba, 'stroke'),
                  },
                  'B'
                )
              : null,
            el(
              'button',
              {
                type: 'button',
                className: 'icon-btn cid-mini-btn',
                title: `Copiar ${dispHex}`,
                onClick: () => copyHex(sw.hex),
              },
              icon('copy', 12)
            ),
          ]),
        ])
      );
    });
  }

  async function runAnalysis() {
    clearTimeout(reanalyzeTimer);
    if (abortCtrl) {
      abortCtrl.abort();
      abortCtrl = null;
    }
    const ctrl = new AbortController();
    abortCtrl = ctrl;
    isAnalyzing = true;
    savedConfirmed = false;
    runBtnEl.disabled = true;
    cancelBtnEl.classList.remove('hidden');
    progressFillEl.style.width = '4%';
    progressTextEl.textContent = 'Iniciando análise por blocos...';
    updateSaveBarState();

    try {
      const out = await identifyColorsFromTarget(doc, targetObj, {
        precision,
        maxColors,
        ignoreNearTransparent,
        signal: ctrl.signal,
        onPreviewReady: (canvas) => {
          paintPreviewCanvas(canvas);
        },
        onProgress: (info) => {
          if (ctrl.signal.aborted) return;
          const pct = Math.max(2, Math.min(100, Math.round((info.progress || 0) * 100)));
          progressFillEl.style.width = `${pct}%`;
          progressTextEl.textContent = info.label || `Analisando... ${pct}%`;
          updateScanOverlay(info);
        },
      });

      if (ctrl.signal.aborted) return;
      results = out.colors || [];
      selectedKeys = new Set(results.map((r) => r.hex));
      lastStats = out.stats;
      lastSourceType = out.sourceType;
      paintPreviewCanvas(out.previewCanvas);
      updateScanOverlay(null);
      if (lastStats) {
        statsLineEl.textContent = lastStats.analyzedPixels > 0
          ? `${lastStats.analyzedPixels.toLocaleString('pt-BR')} px · ${lastStats.chunksProcessed} bloco(s) · ${lastStats.elapsedMs} ms · ${lastStats.width}×${lastStats.height}`
          : `${results.length} cor(es) lida(s) dos metadados vetoriais`;
      }
      progressFillEl.style.width = '100%';
      progressTextEl.textContent = `Concluído: ${results.length} cor(es) identificada(s).`;
    } catch (err) {
      if (err?.name === 'AbortError') {
        progressTextEl.textContent = 'Análise interrompida.';
        updateScanOverlay(null);
      } else {
        progressTextEl.textContent = err?.message || 'Erro ao analisar cores.';
        onNotify?.(err?.message || 'Falha na identificação de cores.', 'error');
      }
    } finally {
      if (abortCtrl === ctrl) {
        abortCtrl = null;
        isAnalyzing = false;
        runBtnEl.disabled = false;
        cancelBtnEl.classList.add('hidden');
        renderResults();
        updateSaveBarState();
      }
    }
  }

  function scheduleAutoReanalyze() {
    clearTimeout(reanalyzeTimer);
    reanalyzeTimer = setTimeout(() => {
      runAnalysis();
    }, 220);
  }

  const precisionSlider = el('input', {
    type: 'range',
    min: '1',
    max: '100',
    value: String(precision),
    className: 'cid-precision-slider',
    'data-cid-precision': 'true',
    onInput: (e) => {
      precision = Number(e.target.value);
      syncPrecisionLabels();
      scheduleAutoReanalyze();
    },
  });

  const maxColorsSel = el(
    'select',
    {
      className: 'studio-input',
      style: { width: '92px', height: '28px', fontSize: '11px' },
      onChange: (e) => {
        maxColors = Number(e.target.value) || 10;
        scheduleAutoReanalyze();
      },
    },
    [4, 6, 8, 10, 12, 16, 24].map((n) => el('option', { value: String(n) }, `${n} cores`))
  );
  maxColorsSel.value = String(maxColors);

  const alphaCheck = el('input', {
    type: 'checkbox',
    checked: ignoreNearTransparent,
    style: { accentColor: 'var(--accent-primary)', cursor: 'pointer' },
    onChange: () => {
      ignoreNearTransparent = alphaCheck.checked;
      scheduleAutoReanalyze();
    },
  });

  syncPrecisionLabels();

  const targetKindLbl = targetObj.kind === 'image' ? 'Imagem' : targetObj.kind === 'text' ? 'Texto' : targetObj.kind === 'group' ? 'Grupo' : 'Objeto';
  const targetNameLbl = targetObj.name || targetKindLbl;

  card.appendChild(
    el('div', { className: 'cid-header' }, [
      el('div', { className: 'cid-title-wrap' }, [
        icon('palette', 18),
        el('div', {}, [
          el('div', { className: 'cid-title' }, 'Identificar Cores'),
          el('div', { className: 'cid-subtitle' }, `${targetKindLbl} selecionado · ${targetNameLbl}`),
        ]),
      ]),
      el(
        'button',
        {
          type: 'button',
          className: 'icon-btn',
          'aria-label': 'Fechar janela',
          onClick: close,
        },
        icon('close', 16)
      ),
    ])
  );

  const leftCol = el('div', { className: 'cid-col-left' }, [
    el('div', { className: 'cid-preview-wrap' }, [
      previewCanvasEl,
      previewEmptyEl,
      scanBandEl,
    ]),
    statsLineEl,
    el('div', { className: 'studio-card cid-precision-card' }, [
      el('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' } }, [
        el('span', { style: { fontWeight: '700', fontSize: '12px' } }, 'Controlador de Precisão'),
        precisionBadgeEl,
      ]),
      precisionSlider,
      el('div', { className: 'cid-precision-ticks' }, [
        el('span', {}, 'Rápida'),
        el('span', {}, 'Balanceada'),
        el('span', {}, 'Ultra fina'),
      ]),
      precisionMetaEl,
      el('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', marginTop: '4px' } }, [
        el('label', { className: 'cid-alpha-check' }, [alphaCheck, el('span', {}, 'Ignorar transparência')]),
        maxColorsSel,
      ]),
      el('div', { style: { display: 'flex', gap: '6px', marginTop: '4px' } }, [runBtnEl, cancelBtnEl]),
    ]),
  ]);

  const rightCol = el('div', { className: 'cid-col-right' }, [
    progressWrapEl,
    resultsHeaderEl,
    swatchesHostEl,
    el('div', { className: 'studio-card cid-save-bar' }, [
      el('div', { style: { display: 'flex', gap: '6px', alignItems: 'center' } }, [nameInputEl, saveBtnEl]),
      saveHintEl,
    ]),
  ]);

  card.appendChild(el('div', { className: 'cid-body' }, [leftCol, rightCol]));
  backdrop.appendChild(card);
  document.body.appendChild(backdrop);

  renderResults();
  updateSaveBarState();
  // Start automated chunked identification immediately when the window opens
  runAnalysis();

  return { close };
}
