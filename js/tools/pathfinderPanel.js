import { el } from '../core/dom.js';
import {
  PATHFINDER_DEFAULT_CONFIG,
  PATHFINDER_EXTRAS,
  PATHFINDER_OPS,
  PATHFINDER_SHAPE_MODES,
  analyzePathfinderSelection,
} from '../geometry/pathfinderEngine.js';
import { icon } from '../ui/icons.js';
import { bindPanelScrollMemory } from '../ui/scrollMemory.js';

/**
 * Floating control panel for Pathfinder Completo.
 * Responsive for desktop canvas corner and mobile bottom dock.
 */
export function buildPathfinderFloatingPanel(ctx) {
  const {
    visible,
    doc,
    selectedIds = [],
    config,
    isMobile = false,
    onUpdateConfig,
    onExecuteOp,
    onClose,
  } = ctx;

  if (!visible || !doc) return null;

  const cfg = { ...PATHFINDER_DEFAULT_CONFIG, ...(config || {}) };
  const analysis = analyzePathfinderSelection(doc, selectedIds, cfg);

  const panel = el('div', {
    className: `pf-floating-panel studio-card ${isMobile ? 'mobile' : 'desktop'}`,
    'data-pathfinder-panel': 'true',
    onClick: (e) => e.stopPropagation(),
    onPointerdown: (e) => e.stopPropagation(),
  });

  // Header
  panel.appendChild(
    el('div', { className: 'pf-panel-header' }, [
      el('div', { className: 'pf-panel-title' }, [
        icon('pathfinder', 15),
        el('span', {}, 'Pathfinder Completo'),
      ]),
      el(
        'button',
        {
          className: 'icon-btn',
          style: { width: '24px', height: '24px' },
          title: 'Fechar Pathfinder (Esc)',
          onClick: () => onClose?.(),
        },
        icon('close', 14)
      ),
    ])
  );

  // Body
  const body = el('div', { className: 'pf-panel-body' });

  // Selection status card
  let stackText = 'Selecione 2+ formas ou caminhos';
  if (analysis.vectorLeafCount === 1) {
    stackText = 'Selecione mais 1 objeto vetorial';
  } else if (analysis.vectorLeafCount >= 2) {
    stackText = `${analysis.bottomName || 'Base'} → ${analysis.topName || 'Topo'}`;
  }

  body.appendChild(
    el('div', { className: 'pf-info-box' }, [
      el('div', { className: 'pf-info-row' }, [
        el('span', { className: 'pf-info-label' }, 'Seleção'),
        el(
          'span',
          {
            className: 'pf-info-val',
            'data-ok': String(analysis.canRunMultiOp),
          },
          analysis.vectorLeafCount > 0
            ? `${analysis.vectorLeafCount} vetor${analysis.vectorLeafCount > 1 ? 'es' : ''}`
            : `${analysis.selectedCount} selecionado${analysis.selectedCount !== 1 ? 's' : ''}`
        ),
      ]),
      el('div', { className: 'pf-info-row' }, [
        el('span', { className: 'pf-info-label' }, cfg.useLayerOrder ? 'Camada' : 'Ordem'),
        el('span', { className: 'pf-info-val' }, stackText),
      ]),
      analysis.skippedCount > 0
        ? el('div', { className: 'pf-info-row' }, [
            el('span', { className: 'pf-info-label' }, 'Ignorados'),
            el(
              'span',
              { className: 'pf-info-val', 'data-warn': 'true' },
              `${analysis.skippedCount} não vetorial`
            ),
          ])
        : null,
    ])
  );

  // Helper to build button grid
  const makeOpButton = (def, enabled) =>
    el(
      'button',
      {
        className: `studio-btn pf-op-btn ${isMobile ? 'touch-target' : ''}`,
        'data-pf-op': def.id,
        disabled: !enabled,
        title: `${def.label}: ${def.desc}`,
        onClick: () => onExecuteOp?.(def.id),
      },
      [icon(def.icon, 18), el('span', {}, def.shortLabel)]
    );

  // 1. Modos de Forma (Shape Modes)
  body.appendChild(
    el('div', { className: 'pf-section' }, [
      el('div', { className: 'pf-section-label' }, 'Modos de Forma'),
      el(
        'div',
        { className: 'pf-grid-4' },
        PATHFINDER_SHAPE_MODES.map((m) => makeOpButton(m, analysis.canRunMultiOp))
      ),
    ])
  );

  // 2. Pathfinders Clássicos
  body.appendChild(
    el('div', { className: 'pf-section' }, [
      el('div', { className: 'pf-section-label' }, 'Pathfinders'),
      el(
        'div',
        { className: 'pf-grid-3' },
        PATHFINDER_OPS.map((op) => makeOpButton(op, analysis.canRunMultiOp))
      ),
    ])
  );

  // 3. Caminho Composto e Contorno
  body.appendChild(
    el('div', { className: 'pf-section' }, [
      el('div', { className: 'pf-section-label' }, 'Composto e Contorno'),
      el(
        'div',
        { className: 'pf-grid-3' },
        PATHFINDER_EXTRAS.map((ex) => {
          const enabled =
            ex.id === 'makeCompound'
              ? analysis.canMakeCompound
              : ex.id === 'releaseCompound'
              ? analysis.canReleaseCompound
              : analysis.canExpandStroke;
          return makeOpButton(ex, enabled);
        })
      ),
    ])
  );

  // 4. Opções Avançadas
  const toggleRow = (label, checked, onChange, title = '') =>
    el('label', { className: 'oc-toggle-item', title }, [
      el('input', {
        type: 'checkbox',
        checked: Boolean(checked),
        onChange: (e) => onChange(Boolean(e.target.checked)),
      }),
      el('span', {}, label),
    ]);

  body.appendChild(
    el('div', { className: 'pf-section' }, [
      el('div', { className: 'pf-section-label' }, 'Opções'),
      el('div', { className: 'pf-options-card' }, [
        el('div', { className: 'pf-toggle-list' }, [
          toggleRow(
            'Respeitar ordem de camada (Z-order)',
            cfg.useLayerOrder,
            (v) => onUpdateConfig?.({ useLayerOrder: v }),
            'Usa a ordem real de empilhamento (Base → Topo) em vez da ordem de clique'
          ),
          toggleRow(
            'Manter objetos originais',
            cfg.keepOriginals,
            (v) => onUpdateConfig?.({ keepOriginals: v }),
            'Modo não destrutivo: preserva as formas originais após aplicar'
          ),
          toggleRow(
            'Agrupar resultado múltiplo',
            cfg.groupResult,
            (v) => onUpdateConfig?.({ groupResult: v }),
            'Agrupa peças geradas por Dividir, Aparar, Mesclar, Recortar e Contornar'
          ),
          toggleRow(
            'Remover contornos (Aparar/Mesclar)',
            cfg.removeStrokesOnTrimMerge,
            (v) => onUpdateConfig?.({ removeStrokesOnTrimMerge: v }),
            'Remove automaticamente contornos ao Aparar, Mesclar ou Recortar'
          ),
          toggleRow(
            'Usar borda em objetos sem preenchimento',
            cfg.useStrokeForUnfilled,
            (v) => onUpdateConfig?.({ useStrokeForUnfilled: v }),
            'Permite cortar/unir usando a espessura da borda de linhas e traçados abertos'
          ),
        ]),
        el('div', { className: 'pf-inline-row' }, [
          el('span', {}, 'Regra Composto'),
          el(
            'select',
            {
              value: cfg.fillRule || 'evenodd',
              onChange: (e) => onUpdateConfig?.({ fillRule: e.target.value }),
            },
            [
              el('option', { value: 'evenodd' }, 'Even-Odd (Furos)'),
              el('option', { value: 'nonzero' }, 'Non-Zero'),
            ]
          ),
        ]),
        el('div', { className: 'pf-inline-row' }, [
          el('span', {}, 'Área mínima (px²)'),
          el('input', {
            type: 'number',
            min: '0.1',
            max: '500',
            step: '0.5',
            value: String(cfg.minArea ?? 1.5),
            onChange: (e) => {
              const val = Number(e.target.value);
              if (Number.isFinite(val)) {
                onUpdateConfig?.({ minArea: Math.max(0.1, Math.min(500, val)) });
              }
            },
          }),
        ]),
      ]),
    ])
  );

  panel.appendChild(body);
  bindPanelScrollMemory(body, `panel:pathfinder:${isMobile ? 'm' : 'd'}`);

  return panel;
}
