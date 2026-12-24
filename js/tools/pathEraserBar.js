import { el } from '../core/dom.js';
import { icon } from '../ui/icons.js';

/**
 * Contextual Eraser Bar:
 * - Brush radius (− / slider / +)
 * - Mode toggle: Auto (solid boolean carve on filled shapes + segment cut on paths), Caminho (contour only), Área (solid carve)
 * - Edge hardness toggle: Hard / Soft
 * - Split toggle: Dividir peças em objetos independentes
 * - Desktop keyboard shortcut hint (Shift: reta · [ ]: tam.)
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
    mode: 'auto',
    splitIntoObjects: true,
    ...(config || {}),
  };

  const clampRadius = (v) => Math.max(4, Math.min(120, Math.round(v)));

  const bar = el('div', {
    className: isMobile ? 'node-ctx-bar mobile-thumb' : 'node-ctx-bar desktop-top',
  });

  bar.appendChild(
    el('span', { className: 'knife-status-badge font-mono-num' }, `${Math.round(cfg.radius)}px`)
  );

  bar.appendChild(
    el('button', {
      className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
      title: 'Diminuir borracha ([)',
      onClick: () => onUpdateConfig?.({ radius: clampRadius(cfg.radius - (cfg.radius <= 12 ? 2 : 4)) }),
    }, [el('span', {}, '−')])
  );

  const slider = el('input', {
    type: 'range',
    min: '4',
    max: '120',
    step: '1',
    value: String(cfg.radius),
    title: 'Tamanho do pincel da borracha',
    style: { width: isMobile ? '72px' : '96px' },
    onInput: (e) => onUpdateConfig?.({ radius: clampRadius(Number(e.target.value)) }),
  });
  bar.appendChild(slider);

  bar.appendChild(
    el('button', {
      className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
      title: 'Aumentar borracha (])',
      onClick: () => onUpdateConfig?.({ radius: clampRadius(cfg.radius + (cfg.radius < 12 ? 2 : 4)) }),
    }, [el('span', {}, '+')])
  );

  bar.appendChild(el('span', { className: 'node-ctx-sep' }));

  const modes = [
    ['auto', 'Auto', 'Inteligente: esculpe formas fechadas preenchidas e corta segmentos em caminhos'],
    ['area', 'Área', 'Esculpir área sólida (subtração booleana em formas fechadas)'],
    ['segment', 'Caminho', 'Cortar apenas segmentos de contorno'],
  ];

  modes.forEach(([id, label, title]) => {
    bar.appendChild(
      el('button', {
        className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
        'data-active': String((cfg.mode || 'auto') === id),
        title,
        onClick: () => onUpdateConfig?.({ mode: id }),
      }, [el('span', {}, label)])
    );
  });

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
      'data-active': String(cfg.splitIntoObjects !== false),
      title: cfg.splitIntoObjects !== false
        ? 'Dividir peças cortadas em objetos independentes (clique para manter juntas)'
        : 'Manter peças juntas em um único caminho composto (clique para dividir)',
      onClick: () => onUpdateConfig?.({ splitIntoObjects: cfg.splitIntoObjects === false }),
    }, [el('span', {}, 'Dividir')])
  );

  if (!isMobile) {
    bar.appendChild(
      el(
        'span',
        {
          style: {
            fontSize: '10.5px',
            color: 'var(--text-muted)',
            marginLeft: '4px',
            whiteSpace: 'nowrap',
          },
          title: 'Segure Shift para apagar em linha reta (Shift+Alt trava em 45°)',
        },
        'Shift: reta · [ ]: tam.'
      )
    );
  }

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
