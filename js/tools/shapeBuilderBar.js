import { el } from '../core/dom.js';
import { icon } from '../ui/icons.js';

/**
 * Contextual Shape Builder Bar (Desktop top strip + Mobile thumb-zone strip)
 */
export function buildShapeBuilderContextBar(ctx) {
  const {
    activeTool,
    config,
    regionCount = 0,
    selectedCount = 0,
    isMobile = false,
    onUpdateConfig,
    onRefreshRegions,
    onExit,
  } = ctx;

  if (activeTool !== 'shapeBuilder') return null;

  const cfg = {
    mode: 'merge',
    colorSource: 'first',
    customColor: '#7C6EF7',
    ...(config || {}),
  };

  const bar = el('div', {
    className: isMobile ? 'node-ctx-bar mobile-thumb' : 'node-ctx-bar desktop-top',
  });

  // Mode buttons: Merge (+) / Erase (-)
  bar.append(
    el(
      'button',
      {
        className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
        'data-active': String(cfg.mode === 'merge'),
        title: 'Fundir regiões clicadas ou arrastadas (segure Alt para alternar)',
        onClick: () => onUpdateConfig?.({ mode: 'merge' }),
      },
      [icon('plus', 14), el('span', {}, 'Fundir')]
    ),
    el(
      'button',
      {
        className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
        'data-active': String(cfg.mode === 'erase'),
        title: 'Excluir regiões clicadas ou arrastadas (segure Alt para alternar)',
        onClick: () => onUpdateConfig?.({ mode: 'erase' }),
      },
      [icon('trash', 14), el('span', {}, 'Excluir')]
    )
  );

  bar.appendChild(el('span', { className: 'node-ctx-sep' }));

  // Color source picker for Merge mode
  if (cfg.mode === 'merge') {
    const colorSrcSel = el(
      'select',
      {
        className: 'studio-input node-ctx-select',
        title: 'Cor da forma resultante ao fundir regiões',
        onChange: (e) => onUpdateConfig?.({ colorSource: e.target.value }),
      },
      [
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
        value: cfg.customColor || '#7C6EF7',
        title: 'Escolher cor personalizada',
        style: {
          width: '26px',
          height: '24px',
          padding: '0',
          border: '1px solid var(--border-strong)',
          borderRadius: '6px',
          background: 'transparent',
          cursor: 'pointer',
        },
        onInput: (e) => onUpdateConfig?.({ customColor: e.target.value }),
      });
      bar.appendChild(colorInp);
    }

    bar.appendChild(el('span', { className: 'node-ctx-sep' }));
  }

  // Status badge
  const statusText = selectedCount < 2
    ? (isMobile ? 'Selec. 2+ formas' : 'Selecione 2+ formas sobrepostas')
    : regionCount > 0
    ? `${regionCount} reg.`
    : 'Sem interseções';

  bar.appendChild(
    el('span', { className: 'knife-status-badge font-mono-num' }, statusText)
  );

  if (selectedCount >= 2) {
    bar.appendChild(
      el(
        'button',
        {
          className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
          title: 'Recalcular regiões das formas selecionadas',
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
        onClick: () => onExit?.(),
      },
      [icon('check', 14), el('span', {}, 'Concluir')]
    )
  );

  return bar;
}
