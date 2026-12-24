import { el } from '../core/dom.js';
import { icon } from '../ui/icons.js';

/**
 * Contextual Path Eraser Bar (brush size slider + hard/soft edge toggle)
 */
export function buildPathEraserContextBar(ctx) {
  const {
    activeTool,
    config,
    isMobile = false,
    onUpdateConfig,
    onExit,
  } = ctx;

  if (activeTool !== 'pathEraser') return null;

  const cfg = {
    radius: 18,
    hardness: 'hard',
    ...(config || {}),
  };

  const bar = el('div', {
    className: isMobile ? 'node-ctx-bar mobile-thumb' : 'node-ctx-bar desktop-top',
  });

  bar.appendChild(
    el('span', { className: 'knife-status-badge font-mono-num' }, `Borracha: ${Math.round(cfg.radius)}px`)
  );

  const slider = el('input', {
    type: 'range',
    min: '4',
    max: '80',
    step: '1',
    value: String(cfg.radius),
    title: 'Tamanho do pincel da borracha de caminho',
    style: { width: isMobile ? '84px' : '110px' },
    onInput: (e) => onUpdateConfig?.({ radius: Number(e.target.value) }),
  });
  bar.appendChild(slider);

  bar.appendChild(el('span', { className: 'node-ctx-sep' }));

  bar.append(
    el('button', {
      className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
      'data-active': String(cfg.hardness === 'hard'),
      title: 'Corte reto e preciso (Hard)',
      onClick: () => onUpdateConfig?.({ hardness: 'hard' }),
    }, [el('span', {}, 'Hard')]),
    el('button', {
      className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
      'data-active': String(cfg.hardness === 'soft'),
      title: 'Corte suavizado nas pontas (Soft)',
      onClick: () => onUpdateConfig?.({ hardness: 'soft' }),
    }, [el('span', {}, 'Soft')])
  );

  bar.appendChild(el('span', { className: 'node-ctx-sep' }));

  bar.appendChild(
    el('button', {
      className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
      title: 'Voltar para Seleção (Esc)',
      onClick: () => onExit?.(),
    }, [icon('close', 14)])
  );

  return bar;
}
