import { el } from '../core/dom.js';
import { icon } from '../ui/icons.js';

/**
 * Contextual Live Paint Bucket Bar (color picker + region count + recompute + close)
 */
export function buildLivePaintContextBar(ctx) {
  const {
    activeTool,
    config,
    cellCount = 0,
    selectedCount = 0,
    isMobile = false,
    onUpdateConfig,
    onRefreshCells,
    onExit,
  } = ctx;

  if (activeTool !== 'livePaint') return null;

  const cfg = {
    fillColor: '#38BDF8',
    ...(config || {}),
  };

  const bar = el('div', {
    className: isMobile ? 'node-ctx-bar mobile-thumb' : 'node-ctx-bar desktop-top',
  });

  bar.appendChild(
    el('span', { className: 'node-ctx-label', style: { fontWeight: '600', fontSize: '12px' } }, 'Balde:')
  );

  const colorInp = el('input', {
    type: 'color',
    value: cfg.fillColor || '#38BDF8',
    title: 'Cor de preenchimento da região clicada',
    style: {
      width: isMobile ? '44px' : '28px',
      height: isMobile ? '44px' : '24px',
      padding: '0',
      border: '1px solid var(--border-strong)',
      borderRadius: '6px',
      background: 'transparent',
      cursor: 'pointer',
      flexShrink: '0',
    },
    onInput: (e) => onUpdateConfig?.({ fillColor: e.target.value }),
  });
  bar.appendChild(colorInp);

  const statusText = selectedCount < 1
    ? (isMobile ? 'Selec. formas' : 'Selecione formas sobrepostas')
    : `${cellCount} cél.`;

  bar.appendChild(
    el('span', { className: 'knife-status-badge font-mono-num' }, statusText)
  );

  bar.appendChild(
    el('button', {
      className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
      title: 'Recalcular regiões de preenchimento',
      onClick: () => onRefreshCells?.(),
    }, [icon('rotateCcw', 13)])
  );

  bar.appendChild(
    el('button', {
      className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
      title: 'Voltar para Seleção (Esc)',
      onClick: () => onExit?.(),
    }, [icon('close', 14)])
  );

  return bar;
}
