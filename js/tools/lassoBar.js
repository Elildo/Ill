import { el } from '../core/dom.js';
import { icon } from '../ui/icons.js';
import { LASSO_DEFAULT_CONFIG } from './lassoEngine.js';

const TARGET_MODES = [
  { id: 'auto', label: 'Auto', shortLabel: 'Auto', icon: 'wand', title: 'Detecção automática: objetos ou vértices/segmentos parciais' },
  { id: 'objects', label: 'Objetos', shortLabel: 'Obj', icon: 'layers', title: 'Selecionar objetos por contorno livre' },
  { id: 'vertices', label: 'Vértices', shortLabel: 'Nós', icon: 'nodeSelect', title: 'Laçar vértices/nós de caminhos' },
  { id: 'segments', label: 'Segmentos', shortLabel: 'Segs', icon: 'segmentSelect', title: 'Laçar segmentos de caminhos' },
];

const CONTAINMENT_MODES = [
  { id: 'intersect', label: 'Tocar', title: 'Seleciona ao tocar qualquer parte do objeto/segmento' },
  { id: 'contain', label: 'Englobar', title: 'Seleciona apenas elementos 100% dentro do laço' },
];

const OP_MODES = [
  { id: 'replace', label: 'Nova', title: 'Substituir seleção atual' },
  { id: 'add', label: '+ Add', title: 'Adicionar à seleção (ou segure Shift)' },
  { id: 'subtract', label: '− Sub', title: 'Remover da seleção (ou segure Alt)' },
];

export function buildLassoContextBar(ctx) {
  const {
    doc,
    activeTool,
    lassoConfig,
    selectedIds = [],
    selectedVertexIds = [],
    selectedSegmentKeys = [],
    isMobile = false,
    onUpdateLassoConfig,
    onLassoAction,
  } = ctx;

  if (activeTool !== 'lasso') return null;

  const cfg = { ...LASSO_DEFAULT_CONFIG, ...(lassoConfig || {}) };
  const primary = selectedIds.length === 1 ? doc?.objects?.[selectedIds[0]] : null;
  const isSinglePath = primary?.kind === 'path';
  const hasVertices = Boolean(isSinglePath && selectedVertexIds.length > 0);
  const hasSegments = Boolean(isSinglePath && selectedSegmentKeys.length > 0);
  const hasObjects = selectedIds.length > 0;
  const hasGroup = selectedIds.some((id) => doc?.objects?.[id]?.kind === 'group');

  const bar = el('div', {
    className: isMobile ? 'node-ctx-bar mobile-thumb' : 'node-ctx-bar desktop-top',
  });

  const btn = (label, iconName, opts = {}) => {
    const children = [];
    if (iconName) children.push(icon(iconName, 14));
    if (label) children.push(el('span', {}, label));
    return el(
      'button',
      {
        className: `node-ctx-btn ${opts.variant || ''} ${isMobile ? 'touch-target' : ''}`.trim(),
        'data-active': opts.active !== undefined ? String(Boolean(opts.active)) : undefined,
        disabled: Boolean(opts.disabled),
        title: opts.title || label,
        onClick: opts.onClick,
      },
      children
    );
  };

  // 1. Target Mode
  TARGET_MODES.forEach((m) => {
    bar.appendChild(
      btn(isMobile ? m.shortLabel : m.label, m.icon, {
        active: cfg.targetMode === m.id,
        title: m.title,
        onClick: () => onUpdateLassoConfig?.({ targetMode: m.id }),
      })
    );
  });

  bar.appendChild(el('span', { className: 'node-ctx-sep' }));

  // 2. Containment Mode
  CONTAINMENT_MODES.forEach((c) => {
    bar.appendChild(
      btn(c.label, null, {
        active: cfg.containment === c.id,
        title: c.title,
        onClick: () => onUpdateLassoConfig?.({ containment: c.id }),
      })
    );
  });

  bar.appendChild(el('span', { className: 'node-ctx-sep' }));

  // 3. Set Operation Mode
  OP_MODES.forEach((o) => {
    bar.appendChild(
      btn(o.label, null, {
        active: cfg.op === o.id,
        title: o.title,
        onClick: () => onUpdateLassoConfig?.({ op: o.id }),
      })
    );
  });

  bar.appendChild(el('span', { className: 'node-ctx-sep' }));

  // 4. Status Pill
  let statusText = 'Pronto';
  if (hasVertices) statusText = `${selectedVertexIds.length} vértice(s)`;
  else if (hasSegments) statusText = `${selectedSegmentKeys.length} seg(s)`;
  else if (hasObjects) statusText = `${selectedIds.length} objeto(s)`;

  bar.appendChild(el('span', { className: 'knife-status-badge font-mono-num' }, statusText));

  bar.appendChild(el('span', { className: 'node-ctx-sep' }));

  // 5. Real Contextual Actions
  if (hasVertices) {
    bar.append(
      btn('Suavizar', 'nodeSmooth', {
        title: 'Converter vértices laçados em suaves',
        onClick: () => onLassoAction?.('smoothVertices'),
      }),
      btn('Canto', 'nodeCorner', {
        title: 'Converter vértices laçados em canto vivo',
        onClick: () => onLassoAction?.('cornerVertices'),
      }),
      btn('Alinhar H', 'alignObjCenterY', {
        disabled: selectedVertexIds.length < 2,
        title: 'Alinhar vértices horizontalmente (mesmo Y)',
        onClick: () => onLassoAction?.('alignVerticesH'),
      }),
      btn('Alinhar V', 'alignObjCenterX', {
        disabled: selectedVertexIds.length < 2,
        title: 'Alinhar vértices verticalmente (mesmo X)',
        onClick: () => onLassoAction?.('alignVerticesV'),
      }),
      btn('Abrir', 'splitPath', {
        title: 'Abrir ou dividir o caminho no vértice selecionado',
        onClick: () => onLassoAction?.('openAtVertex'),
      }),
      btn(isMobile ? 'Rem. Nós' : 'Remover Nós', 'nodeRemove', {
        variant: 'danger',
        title: 'Remover vértices selecionados (Delete)',
        onClick: () => onLassoAction?.('deleteVertices'),
      }),
      btn('Limpar', 'close', {
        title: 'Limpar seleção de vértices',
        onClick: () => onLassoAction?.('clearSelection'),
      })
    );
  } else if (hasSegments) {
    bar.append(
      btn('Subdividir', 'nodeAdd', {
        title: 'Inserir vértice no meio de cada segmento laçado',
        onClick: () => onLassoAction?.('subdivideSegments'),
      }),
      btn('Curva', 'nodeSmooth', {
        title: 'Converter segmentos laçados em curva Bezier',
        onClick: () => onLassoAction?.('segmentsToCurve'),
      }),
      btn('Reta', 'line', {
        title: 'Converter segmentos laçados em linha reta',
        onClick: () => onLassoAction?.('segmentsToLine'),
      }),
      btn('Dividir', 'splitPath', {
        title: 'Dividir caminho nos segmentos selecionados',
        onClick: () => onLassoAction?.('splitAtSegment'),
      }),
      btn('Limpar', 'close', {
        title: 'Limpar seleção de segmentos',
        onClick: () => onLassoAction?.('clearSelection'),
      })
    );
  } else if (hasObjects) {
    if (selectedIds.length >= 2) {
      bar.appendChild(
        btn('Agrupar', 'group', {
          title: 'Agrupar objetos selecionados (Ctrl+G)',
          onClick: () => onLassoAction?.('group'),
        })
      );
    }
    if (hasGroup) {
      bar.appendChild(
        btn('Desagrupar', 'ungroup', {
          title: 'Desagrupar grupos selecionados',
          onClick: () => onLassoAction?.('ungroup'),
        })
      );
    }
    bar.append(
      btn('Centralizar', 'focus', {
        title: 'Centralizar seleção na prancheta ativa',
        onClick: () => onLassoAction?.('centerArtboard'),
      }),
      btn('Duplicar', 'copy', {
        title: 'Duplicar objetos selecionados (Ctrl+D)',
        onClick: () => onLassoAction?.('duplicate'),
      }),
      btn('Inverter', 'swap', {
        title: 'Inverter seleção no escopo atual',
        onClick: () => onLassoAction?.('invertSelection'),
      }),
      btn('Excluir', 'trash', {
        variant: 'danger',
        title: 'Excluir objetos selecionados (Delete)',
        onClick: () => onLassoAction?.('deleteObjects'),
      }),
      btn('Limpar', 'close', {
        title: 'Limpar seleção',
        onClick: () => onLassoAction?.('clearSelection'),
      })
    );
  } else {
    bar.append(
      btn('Sel. Tudo', 'layers', {
        title: 'Selecionar todos os objetos visíveis do escopo',
        onClick: () => onLassoAction?.('selectAll'),
      }),
      btn('Inverter', 'swap', {
        title: 'Inverter seleção (selecionar tudo quando vazio)',
        onClick: () => onLassoAction?.('invertSelection'),
      })
    );
  }

  return bar;
}
