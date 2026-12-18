import { el } from '../core/dom.js';
import { icon } from '../ui/icons.js';

export function buildZoomContextBar(ctx) {
  const {
    activeTool,
    zoom = 1,
    zoomMode = 'in',
    hasSelection = false,
    canReturnZoom = false,
    isMobile = false,
    onSetZoomMode,
    onZoomSelection,
    onZoomAll,
    onZoomArtboard,
    onZoom100,
    onZoomStep,
    onReturnPreviousZoom,
  } = ctx;

  if (activeTool !== 'zoom') return null;

  const bar = el('div', {
    className: isMobile ? 'node-ctx-bar mobile-thumb' : 'node-ctx-bar desktop-top',
  });

  bar.append(
    el(
      'button',
      {
        className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
        'data-active': String(zoomMode !== 'out'),
        title: 'Modo Aproximar (clique ou arraste para ampliar área)',
        onClick: () => onSetZoomMode?.('in'),
      },
      [icon('zoom', 14), el('span', {}, 'Zoom +')]
    ),
    el(
      'button',
      {
        className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
        'data-active': String(zoomMode === 'out'),
        title: 'Modo Afastar (ou segure Alt ao clicar)',
        onClick: () => onSetZoomMode?.('out'),
      },
      [icon('zoom', 14), el('span', {}, 'Zoom −')]
    ),
    el('span', { className: 'node-ctx-sep' }),
    el(
      'button',
      {
        className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
        disabled: !hasSelection,
        title: 'Centralizar e ajustar objeto selecionado na tela (Ctrl+2)',
        onClick: () => onZoomSelection?.(),
      },
      [icon('focus', 14), el('span', {}, isMobile ? 'Seleção' : 'Zoom na Seleção')]
    ),
    el(
      'button',
      {
        className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
        title: 'Enquadrar todos os objetos (Ctrl+3)',
        onClick: () => onZoomAll?.(),
      },
      [el('span', {}, 'Ver Tudo')]
    ),
    el(
      'button',
      {
        className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
        title: 'Ajustar prancheta na tela (Ctrl+0)',
        onClick: () => onZoomArtboard?.(),
      },
      [el('span', {}, 'Prancheta')]
    ),
    el(
      'button',
      {
        className: `node-ctx-btn font-mono-num ${isMobile ? 'touch-target' : ''}`,
        title: 'Zoom 100% (Ctrl+1)',
        onClick: () => onZoom100?.(),
      },
      [el('span', {}, '100%')]
    ),
    el('span', { className: 'node-ctx-sep' }),
    el(
      'button',
      {
        className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
        disabled: !canReturnZoom,
        title: 'Retornar ao zoom anterior (Shift+Z)',
        onClick: () => onReturnPreviousZoom?.(),
      },
      [icon('rotateCcw', 13), el('span', {}, isMobile ? 'Anterior' : 'Voltar Zoom')]
    ),
    el(
      'div',
      {
        className: 'font-mono-num',
        style: {
          marginLeft: 'auto',
          display: 'inline-flex',
          alignItems: 'center',
          gap: '4px',
          fontSize: '11px',
          color: 'var(--text-secondary)',
          flexShrink: '0',
        },
      },
      [
        el(
          'button',
          {
            className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
            title: 'Reduzir zoom',
            onClick: () => onZoomStep?.(0.75),
          },
          '−'
        ),
        el('span', { style: { minWidth: '42px', textAlign: 'center', fontWeight: '600', color: 'var(--text-primary)' } }, `${Math.round(zoom * 100)}%`),
        el(
          'button',
          {
            className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
            title: 'Ampliar zoom',
            onClick: () => onZoomStep?.(1.3333),
          },
          '+'
        ),
      ]
    )
  );

  return bar;
}
