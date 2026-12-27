import { el } from '../core/dom.js';
import { icon } from '../ui/icons.js';

let sbOptionsOpen = false;

/**
 * Contextual Shape Builder Bar (Desktop top strip + Mobile thumb-zone strip)
 * Supports Merge (+), Erase (−), Extract (↗), color source, and an Options popover
 * for Gap Detection, preserve-originals, and custom stroke.
 */
export function buildShapeBuilderContextBar(ctx) {
  const {
    activeTool,
    config,
    regionCount = 0,
    gapCount = 0,
    selectedCount = 0,
    isMobile = false,
    onUpdateConfig,
    onRefreshRegions,
    onExit,
  } = ctx;

  if (activeTool !== 'shapeBuilder') {
    sbOptionsOpen = false;
    return null;
  }

  const cfg = {
    mode: 'merge',
    colorSource: 'first',
    customColor: '#7C6EF7',
    customStrokeEnabled: false,
    customStrokeColor: '#E2E8F0',
    customStrokeWidth: 2,
    gapDetection: false,
    gapTolerance: 4,
    preserveOriginals: true,
    ...(config || {}),
  };

  const wrap = el('div', {
    className: isMobile ? 'sb-ctx-wrap is-mobile' : 'sb-ctx-wrap',
  });

  const bar = el('div', {
    className: isMobile ? 'node-ctx-bar mobile-thumb sb-ctx-bar' : 'node-ctx-bar desktop-top sb-ctx-bar',
  });

  // Mode buttons: Merge (+), Erase (−), Extract (↗)
  bar.append(
    el(
      'button',
      {
        className: `node-ctx-btn sb-mode-merge ${isMobile ? 'touch-target' : ''}`,
        'data-active': String(cfg.mode === 'merge'),
        title: 'Fundir regiões clicadas ou arrastadas (Alt alterna para Excluir)',
        onClick: () => onUpdateConfig?.({ mode: 'merge' }),
      },
      [icon('plus', 14), el('span', {}, 'Fundir')]
    ),
    el(
      'button',
      {
        className: `node-ctx-btn sb-mode-erase ${isMobile ? 'touch-target' : ''}`,
        'data-active': String(cfg.mode === 'erase'),
        title: 'Excluir regiões clicadas ou arrastadas (Alt alterna para Fundir)',
        onClick: () => onUpdateConfig?.({ mode: 'erase' }),
      },
      [icon('minus', 14), el('span', {}, 'Excluir')]
    ),
    el(
      'button',
      {
        className: `node-ctx-btn sb-mode-extract ${isMobile ? 'touch-target' : ''}`,
        'data-active': String(cfg.mode === 'extract'),
        title: 'Extrair região(ões) como novo objeto vetorial independente',
        onClick: () => onUpdateConfig?.({ mode: 'extract' }),
      },
      [icon('copy', 14), el('span', {}, 'Extrair')]
    )
  );

  bar.appendChild(el('span', { className: 'node-ctx-sep' }));

  // Color source picker for Merge & Extract modes
  if (cfg.mode !== 'erase') {
    const colorSrcSel = el(
      'select',
      {
        className: 'studio-input node-ctx-select',
        title: 'Origem do preenchimento da forma resultante',
        onChange: (e) => onUpdateConfig?.({ colorSource: e.target.value }),
      },
      [
        el('option', { value: 'original' }, isMobile ? 'Original' : 'Cor: Original'),
        el('option', { value: 'first' }, isMobile ? '1ª cor' : 'Cor: 1ª região'),
        el('option', { value: 'last' }, isMobile ? 'Última' : 'Cor: Última região'),
        el('option', { value: 'custom' }, isMobile ? 'Livre' : 'Cor personalizada'),
      ]
    );
    colorSrcSel.value = cfg.colorSource || 'first';
    bar.appendChild(colorSrcSel);

    if (cfg.colorSource === 'custom') {
      const colorInp = el('input', {
        type: 'color',
        className: 'sb-color-input',
        value: cfg.customColor || '#7C6EF7',
        title: 'Escolher cor personalizada',
        onInput: (e) => onUpdateConfig?.({ customColor: e.target.value }),
      });
      bar.appendChild(colorInp);
    }

    bar.appendChild(el('span', { className: 'node-ctx-sep' }));
  }

  // Status badge (regions + optional gaps count)
  let statusText = selectedCount < 2
    ? (isMobile ? 'Selec. 2+ formas' : 'Selecione 2+ formas sobrepostas')
    : regionCount > 0
    ? `${regionCount} reg.`
    : 'Sem regiões';
  if (selectedCount >= 2 && gapCount > 0) {
    statusText += ` · ${gapCount} lac.`;
  }
  bar.appendChild(
    el('span', { className: 'knife-status-badge font-mono-num' }, statusText)
  );

  // Options popover toggle
  const hasActiveOpt = Boolean(cfg.gapDetection || cfg.customStrokeEnabled || (cfg.mode === 'extract' && cfg.preserveOriginals === false));
  const optsBtn = el(
    'button',
    {
      className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
      'data-active': String(sbOptionsOpen || hasActiveOpt),
      title: 'Opções de lacunas, extração e contorno',
      onClick: () => {
        sbOptionsOpen = !sbOptionsOpen;
        // Trigger clean re-render using existing config update hook
        onUpdateConfig?.({});
      },
    },
    [icon('sliders', 14), el('span', {}, isMobile ? 'Opç.' : 'Opções')]
  );
  bar.appendChild(optsBtn);

  if (selectedCount >= 2) {
    bar.appendChild(
      el(
        'button',
        {
          className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
          title: 'Recalcular regiões das formas selecionadas',
          'aria-label': 'Recalcular regiões',
          onClick: () => onRefreshRegions?.(),
        },
        [icon('rotateCcw', 13)]
      )
    );
  }

  bar.appendChild(
    el(
      'button',
      {
        className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
        title: 'Voltar para a ferramenta Seleção (Esc)',
        onClick: () => {
          sbOptionsOpen = false;
          onExit?.();
        },
      },
      [icon('check', 14), el('span', {}, 'Concluir')]
    )
  );

  wrap.appendChild(bar);

  // Compact Options Popover
  if (sbOptionsOpen) {
    const pop = el('div', {
      className: isMobile ? 'sb-options-popover is-mobile' : 'sb-options-popover',
    });

    // Gap Detection section
    const gapToggleRow = el('label', { className: 'sb-opt-row' }, [
      el('input', {
        type: 'checkbox',
        className: 'sb-opt-check',
        checked: Boolean(cfg.gapDetection),
        onChange: (e) => onUpdateConfig?.({ gapDetection: e.target.checked }),
      }),
      el('span', { className: 'sb-opt-label' }, 'Detectar lacunas (Gap Detection)'),
      gapCount > 0
        ? el('span', { className: 'sb-gap-pill font-mono-num' }, `${gapCount}`)
        : null,
    ]);
    pop.appendChild(gapToggleRow);

    if (cfg.gapDetection) {
      const tolVal = Math.max(1, Math.min(24, Number(cfg.gapTolerance) || 4));
      const presetsRow = el('div', { className: 'sb-opt-subrow' }, [
        el('span', { className: 'sb-opt-caption' }, `Tolerância: ${tolVal}px`),
        el('div', { className: 'sb-preset-group' }, [2, 6, 12].map((px) =>
          el(
            'button',
            {
              className: `node-ctx-btn sb-preset-btn ${isMobile ? 'touch-target' : ''}`,
              'data-active': String(tolVal === px),
              onClick: () => onUpdateConfig?.({ gapTolerance: px }),
            },
            `${px}px`
          )
        )),
      ]);
      const slider = el('input', {
        type: 'range',
        className: 'sb-opt-range',
        min: '1',
        max: '24',
        step: '1',
        value: String(tolVal),
        onInput: (e) => onUpdateConfig?.({ gapTolerance: Number(e.target.value) }),
      });
      pop.appendChild(presetsRow);
      pop.appendChild(slider);
    }

    pop.appendChild(el('div', { className: 'sb-opt-divider' }));

    // Extract preserveOriginals toggle
    const preserveRow = el('label', { className: 'sb-opt-row' }, [
      el('input', {
        type: 'checkbox',
        className: 'sb-opt-check',
        checked: cfg.preserveOriginals !== false,
        onChange: (e) => onUpdateConfig?.({ preserveOriginals: e.target.checked }),
      }),
      el('span', { className: 'sb-opt-label' }, 'Preservar originais ao extrair'),
    ]);
    pop.appendChild(preserveRow);

    pop.appendChild(el('div', { className: 'sb-opt-divider' }));

    // Custom Stroke section
    const strokeToggleRow = el('label', { className: 'sb-opt-row' }, [
      el('input', {
        type: 'checkbox',
        className: 'sb-opt-check',
        checked: Boolean(cfg.customStrokeEnabled),
        onChange: (e) => onUpdateConfig?.({ customStrokeEnabled: e.target.checked }),
      }),
      el('span', { className: 'sb-opt-label' }, 'Contorno personalizado'),
    ]);
    pop.appendChild(strokeToggleRow);

    if (cfg.customStrokeEnabled) {
      const strokeControls = el('div', { className: 'sb-opt-subrow' }, [
        el('input', {
          type: 'color',
          className: 'sb-color-input',
          value: cfg.customStrokeColor || '#E2E8F0',
          title: 'Cor do contorno',
          onInput: (e) => onUpdateConfig?.({ customStrokeColor: e.target.value }),
        }),
        el('input', {
          type: 'number',
          className: 'studio-input sb-stroke-num font-mono-num',
          min: '0',
          max: '64',
          step: '0.5',
          value: String(cfg.customStrokeWidth ?? 2),
          title: 'Espessura do contorno (px)',
          onChange: (e) => onUpdateConfig?.({ customStrokeWidth: Math.max(0, Math.min(64, Number(e.target.value) || 0)) }),
        }),
        el('span', { className: 'sb-opt-caption' }, 'px'),
      ]);
      pop.appendChild(strokeControls);
    }

    // Hint line
    pop.appendChild(
      el(
        'div',
        { className: 'sb-opt-hint' },
        isMobile
          ? 'Toque ou arraste sobre as regiões. Dois dedos fazem zoom.'
          : 'Clique ou arraste sobre as regiões. Alt alterna Excluir/Fundir.'
      )
    );

    wrap.appendChild(pop);
  }

  return wrap;
}
