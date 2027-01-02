import { el } from '../core/dom.js';
import { icon } from '../ui/icons.js';
import { SELECTION_DIAL_PROPS } from './selectionDialEngine.js';

/**
 * Contextual top strip (desktop) / thumb strip (mobile) for the Selection tool (`select`),
 * offering quick checkboxes to show/pin properties onto the right-side semicircular rotary dial.
 */
export function buildSelectionContextBar(ctx) {
  const {
    activeTool,
    checkedProps = [],
    activeProp = null,
    canConvert3d = false,
    isEditing3d = false,
    canLiquidGlass = false,
    isLiquidGlassActive = false,
    canIdentifyColors = false,
    canFindSimilar = false,
    canPathfinder = false,
    canCreateMask = false,
    isMaskGroup = false,
    selectionCount = 0,
    isMobile = false,
    onToggleProp,
    onClearProps,
    onOpenConvert3d,
    onToggleLiquidGlass,
    onOpenIdentifyColors,
    onFindSimilar,
    onOpenPathfinder,
    onMaskAction,
  } = ctx;

  if (activeTool !== 'select') return null;

  const checkedSet = new Set(checkedProps);

  const bar = el('div', {
    className: isMobile ? 'node-ctx-bar mobile-thumb sel-ctx-bar' : 'node-ctx-bar desktop-top sel-ctx-bar',
    'data-selection-bar': 'true',
  });

  bar.appendChild(
    el('span', { className: 'sel-ctx-title', title: 'Marque propriedades para editar no dial semicircular direito' }, [
      icon('sliders', 13),
      el('span', {}, isMobile ? 'Dial' : 'Dial Rápido'),
    ])
  );

  bar.appendChild(el('span', { className: 'node-ctx-sep' }));

  SELECTION_DIAL_PROPS.filter((prop) => !prop.minSelection || selectionCount >= prop.minSelection).forEach((prop) => {
    const isChecked = checkedSet.has(prop.id);
    const isActive = isChecked && activeProp === prop.id;

    const checkbox = el('input', {
      type: 'checkbox',
      className: 'sel-check-input',
      checked: isChecked,
      'data-sel-prop-check': prop.id,
      onChange: () => onToggleProp?.(prop.id),
    });

    const item = el(
      'label',
      {
        className: `sel-check-item ${isMobile ? 'touch-target' : ''}`,
        'data-checked': String(isChecked),
        'data-active-prop': String(isActive),
        'data-sel-prop-item': prop.id,
        title: `${prop.fullLabel} — marcar para editar no botão giratório`,
      },
      [
        checkbox,
        el('span', { className: 'sel-check-label' }, isMobile ? prop.shortLabel : prop.label),
      ]
    );

    bar.appendChild(item);
  });

  if (checkedSet.size > 0) {
    bar.appendChild(el('span', { className: 'node-ctx-sep' }));
    bar.appendChild(
      el(
        'button',
        {
          className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
          'data-sel-clear-props': 'true',
          title: 'Desmarcar todas as propriedades e ocultar o dial',
          onClick: () => onClearProps?.(),
        },
        [icon('close', 12), el('span', {}, isMobile ? 'Limpar' : 'Limpar')]
      )
    );
  }

  if (canIdentifyColors && onOpenIdentifyColors) {
    bar.appendChild(el('span', { className: 'node-ctx-sep' }));
    bar.appendChild(
      el(
        'button',
        {
          className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
          'data-sel-identify-colors': 'true',
          title: 'Abrir janela de identificação automática de cores por blocos',
          onClick: () => onOpenIdentifyColors(),
        },
        [icon('palette', 12), el('span', {}, isMobile ? 'Cores' : 'Identificar cor')]
      )
    );
  }

  if (canFindSimilar && onFindSimilar) {
    bar.appendChild(el('span', { className: 'node-ctx-sep' }));
    bar.appendChild(
      el(
        'button',
        {
          className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
          'data-sel-find-similar': 'true',
          title: 'Identificar forma com Rede Neural e buscar semelhantes (N)',
          onClick: () => onFindSimilar(),
        },
        [icon('neuralShape', 12), el('span', {}, 'Semelhantes')]
      )
    );
  }

  if (canLiquidGlass && onToggleLiquidGlass) {
    bar.appendChild(el('span', { className: 'node-ctx-sep' }));
    bar.appendChild(
      el(
        'button',
        {
          className: `node-ctx-btn ${isLiquidGlassActive ? 'primary' : ''} ${isMobile ? 'touch-target' : ''}`,
          'data-sel-liquid-glass': 'true',
          'data-active': String(Boolean(isLiquidGlassActive)),
          title: isLiquidGlassActive
            ? 'Abrir edição de Liquid Glass (ou clique com Alt para desativar)'
            : 'Aplicar aparência Liquid Glass editável ao objeto selecionado',
          onClick: (e) => onToggleLiquidGlass(Boolean(e.altKey)),
        },
        [icon('liquidGlass', 12), el('span', {}, isLiquidGlassActive ? 'Vidro On' : 'Vidro')]
      )
    );
  }

  if (canConvert3d && onOpenConvert3d) {
    bar.appendChild(el('span', { className: 'node-ctx-sep' }));
    bar.appendChild(
      el(
        'button',
        {
          className: `node-ctx-btn primary ${isMobile ? 'touch-target' : ''}`,
          'data-sel-convert-3d': 'true',
          title: isEditing3d
            ? 'Editar parâmetros 3D deste objeto convertido'
            : 'Converter seleção 2D em objeto vetorial 3D por JavaScript',
          onClick: () => onOpenConvert3d(),
        },
        [icon('convert3d', 12), el('span', {}, isEditing3d ? 'Editar 3D' : '3D')]
      )
    );
  }

  if (canPathfinder && onOpenPathfinder) {
    bar.appendChild(el('span', { className: 'node-ctx-sep' }));
    bar.appendChild(
      el(
        'button',
        {
          className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
          'data-sel-pathfinder': 'true',
          title: 'Abrir Pathfinder Completo (B) para unir, subtrair, dividir, aparar, mesclar e recortar',
          onClick: () => onOpenPathfinder(),
        },
        [icon('pathfinder', 12), el('span', {}, isMobile ? 'Pathf.' : 'Pathfinder')]
      )
    );
  }

  if ((canCreateMask || isMaskGroup) && onMaskAction) {
    bar.appendChild(el('span', { className: 'node-ctx-sep' }));
    bar.appendChild(
      el(
        'button',
        {
          className: `node-ctx-btn ${isMaskGroup ? 'primary' : ''} ${isMobile ? 'touch-target' : ''}`,
          'data-sel-mask-action': 'true',
          title: isMaskGroup
            ? 'Editar o objeto máscara (ou Alt+clique para liberar a máscara)'
            : 'Criar Máscara de Recorte usando o objeto do topo',
          onClick: (e) => onMaskAction(Boolean(e.altKey)),
        },
        [icon('mask', 12), el('span', {}, isMaskGroup ? (isMobile ? 'Másc.' : 'Editar Máscara') : 'Máscara')]
      )
    );
  }

  return bar;
}
