import { el } from '../core/dom.js';
import { OBJECT_CUTTER_MODES } from './toolManager.js';
import { icon } from '../ui/icons.js';
import { bindPanelScrollMemory } from '../ui/scrollMemory.js';

/**
 * Floating control panel for Estilete por Objeto (Object Cutter).
 * Compact & responsive for both desktop canvas corner and mobile bottom dock.
 */
export function buildObjectCutterFloatingPanel(ctx) {
  const {
    activeTool,
    session,
    config,
    analysis,
    isMobile,
    onUpdateConfig,
    onRequestPickCutter,
    onConfirm,
    onCancel,
  } = ctx;

  if (activeTool !== 'objectCutter') return null;

  const cfg = {
    mode: 'subtract',
    keepCutter: false,
    cutBelow: false,
    invertCut: false,
    showPreview: true,
    ...(config || {}),
  };

  const hasCutter = Boolean(session?.cutterId);
  const pickMode = Boolean(session?.pickMode) || !hasCutter;
  const hasIntersection = Boolean(analysis?.hasIntersection);

  const cutterName = analysis?.cutterName || (hasCutter ? 'Cortador' : 'Nenhum selecionado');
  let targetSummary = 'Posicione sobre um objeto alvo';
  if (pickMode) {
    targetSummary = 'Clique em uma forma, caminho ou grupo no canvas';
  } else if (hasIntersection) {
    const count = analysis.targetIds.length;
    targetSummary =
      count === 1
        ? `${analysis.targetNames[0]} (${analysis.allResultCount} peça${analysis.allResultCount > 1 ? 's' : ''})`
        : `${count} objetos (${analysis.allResultCount} peças)`;
  }

  const panel = el('div', {
    className: `oc-floating-panel studio-card ${isMobile ? 'mobile' : 'desktop'}`,
    onClick: (e) => e.stopPropagation(),
    onPointerdown: (e) => e.stopPropagation(),
  });

  // Header
  const header = el('div', { className: 'oc-panel-header' }, [
    el('div', { className: 'oc-panel-title' }, [
      icon('objectCutter', 15),
      el('span', {}, 'Estilete por Objeto'),
    ]),
    el(
      'button',
      {
        className: 'icon-btn',
        style: { width: '24px', height: '24px' },
        title: 'Cancelar e sair (Esc)',
        onClick: onCancel,
      },
      icon('close', 14)
    ),
  ]);
  panel.appendChild(header);

  // Body
  const body = el('div', { className: 'oc-panel-body' });

  // Blade & Target info rows
  const infoBox = el('div', { className: 'oc-info-box' }, [
    el('div', { className: 'oc-info-row' }, [
      el('span', { className: 'oc-info-label' }, 'Cortador'),
      el('span', { className: 'oc-info-val', 'data-empty': String(!hasCutter) }, pickMode && hasCutter ? 'Escolhendo...' : cutterName),
      el(
        'button',
        {
          className: `studio-btn ${pickMode ? 'active' : ''}`,
          style: { padding: '2px 7px', fontSize: '10px', height: '22px' },
          title: 'Escolher outro objeto vetorial como lâmina sem sair da ferramenta',
          onClick: () => onRequestPickCutter(!pickMode),
        },
        pickMode && hasCutter ? 'Cancelar troca' : 'Trocar'
      ),
    ]),
    hasCutter && !pickMode && analysis?.cutterUsesStroke
      ? el('div', { className: 'oc-info-row' }, [
          el('span', { className: 'oc-info-label' }, 'Lâmina'),
          el(
            'span',
            {
              className: 'oc-info-val',
              style: { color: 'var(--accent-primary)', fontWeight: '500' },
              title: 'Objeto sem preenchimento corta usando a espessura exata da borda',
            },
            'Espessura da borda'
          ),
        ])
      : null,
    el('div', { className: 'oc-info-row' }, [
      el('span', { className: 'oc-info-label' }, 'Alvo(s)'),
      el(
        'span',
        {
          className: 'oc-info-val',
          'data-hit': String(hasIntersection),
        },
        targetSummary
      ),
    ]),
  ]);
  body.appendChild(infoBox);

  if (hasCutter && !pickMode) {
    // Operation modes: Subtração | Divisão | Interseção
    const modesRow = el(
      'div',
      { className: 'oc-modes-grid' },
      OBJECT_CUTTER_MODES.map((m) =>
        el(
          'button',
          {
            className: `studio-btn oc-mode-btn ${cfg.mode === m.id ? 'active' : ''}`,
            title: m.desc,
            onClick: () => onUpdateConfig({ mode: m.id }),
          },
          m.label
        )
      )
    );
    body.appendChild(modesRow);

    // Toggles
    const togglesGrid = el('div', { className: 'oc-toggles-grid' }, [
      el('label', { className: 'oc-toggle-item' }, [
        el('input', {
          type: 'checkbox',
          checked: Boolean(cfg.keepCutter),
          onChange: (e) => onUpdateConfig({ keepCutter: Boolean(e.target.checked) }),
        }),
        el('span', {}, 'Manter cortador'),
      ]),
      el('label', { className: 'oc-toggle-item' }, [
        el('input', {
          type: 'checkbox',
          checked: Boolean(cfg.cutBelow),
          onChange: (e) => onUpdateConfig({ cutBelow: Boolean(e.target.checked) }),
        }),
        el('span', {}, 'Cortar objetos abaixo'),
      ]),
      el('label', { className: 'oc-toggle-item' }, [
        el('input', {
          type: 'checkbox',
          checked: Boolean(cfg.invertCut),
          onChange: (e) => onUpdateConfig({ invertCut: Boolean(e.target.checked) }),
        }),
        el('span', {}, 'Inverter corte'),
      ]),
      el('label', { className: 'oc-toggle-item' }, [
        el('input', {
          type: 'checkbox',
          checked: cfg.showPreview !== false,
          onChange: (e) => onUpdateConfig({ showPreview: Boolean(e.target.checked) }),
        }),
        el('span', {}, 'Pré-visualização'),
      ]),
    ]);
    body.appendChild(togglesGrid);
  } else {
    body.appendChild(
      el(
        'div',
        { className: 'oc-pick-hint' },
        'Toque ou clique em qualquer forma, caminho ou grupo vetorial no canvas para usá-lo como lâmina.'
      )
    );
  }

  panel.appendChild(body);
  bindPanelScrollMemory(body, `panel:objectCutter:${isMobile ? 'm' : 'd'}`);

  // Footer actions
  const footer = el('div', { className: 'oc-panel-footer' }, [
    el(
      'button',
      {
        className: `studio-btn outline danger ${isMobile ? 'touch-target' : ''}`,
        onClick: onCancel,
        title: 'Cancelar operação e restaurar estado original (Esc)',
      },
      [icon('close', 13), 'Cancelar']
    ),
    el(
      'button',
      {
        className: `studio-btn primary ${isMobile ? 'touch-target' : ''}`,
        disabled: !hasCutter || pickMode || !hasIntersection,
        onClick: onConfirm,
        title: hasIntersection ? 'Aplicar corte vetorial definitivo (Enter)' : 'Posicione o cortador sobre um objeto alvo',
      },
      [icon('check', 13), 'Confirmar Corte']
    ),
  ]);
  panel.appendChild(footer);

  return panel;
}
