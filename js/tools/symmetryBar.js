import { el } from '../core/dom.js';
import {
  DEFAULT_SYMMETRY_SESSION,
  SYMMETRY_LINE_MODES,
  countLiveSymmetryPairs,
  hasLinkedSelection,
  normalizeSymmetrySession,
} from '../geometry/symmetryEngine.js';
import { icon } from '../ui/icons.js';

/**
 * Single horizontal scrollable bottom control bar for the rebuilt Live Symmetry Tool.
 * Zero floating popovers — strictly one clean bar docked at the bottom edge.
 */
export function buildSymmetryBottomBar(ctx) {
  const {
    doc = null,
    selectedIds = [],
    onUpdateSession,
    onAlignAxis,
    onConfirmAxis,
    onRepositionAxis,
    onTogglePause,
    onUnlinkSelected,
    onUnlinkAll,
    onExit,
  } = ctx || {};

  const session = normalizeSymmetrySession(doc?.symmetrySession || DEFAULT_SYMMETRY_SESSION, doc);
  if (session.phase === 'idle') return null;

  const isPositioning = session.phase === 'positioning';
  const isActive = session.phase === 'active';
  const pairCount = countLiveSymmetryPairs(doc);
  const canUnlinkSel = hasLinkedSelection(doc, selectedIds);

  const bar = el('div', {
    className: `sym-bottom-bar ${isPositioning ? 'is-positioning' : session.paused ? 'is-paused' : 'is-active'}`,
    role: 'toolbar',
    'aria-label': 'Controles de Simetria em Tempo Real',
  });

  const track = el('div', { className: 'sym-bottom-track' });

  // Quiet inline phase label (no pill enclosure)
  track.appendChild(
    el('span', { className: 'sym-phase-label' },
      isPositioning
        ? 'Eixo de Simetria'
        : session.paused
          ? 'Simetria Pausada'
          : 'Simetria Ativa'
    )
  );

  track.appendChild(el('span', { className: 'sym-divider', 'aria-hidden': 'true' }));

  // Mode segmented control: Vertical | Horizontal | Livre
  const modeGroup = el('div', { className: 'sym-segmented', role: 'group', 'aria-label': 'Orientação da linha' });
  SYMMETRY_LINE_MODES.forEach((m) => {
    const active = session.mode === m.id;
    modeGroup.appendChild(
      el('button', {
        type: 'button',
        className: `sym-btn sym-seg-btn ${active ? 'is-on' : ''}`,
        title: m.desc,
        'aria-pressed': String(active),
        onClick: () => onUpdateSession?.({
          mode: m.id,
          angleDeg: m.id === 'vertical' ? 90 : m.id === 'horizontal' ? 0 : (session.mode === 'custom' ? session.angleDeg : 45),
        }),
      }, m.label)
    );
  });
  track.appendChild(modeGroup);

  if (isPositioning) {
    track.appendChild(el('span', { className: 'sym-divider', 'aria-hidden': 'true' }));

    // Magnetic snap toggle
    track.appendChild(
      el('button', {
        type: 'button',
        className: `sym-btn ${session.magneticSnap ? 'is-on' : ''}`,
        title: 'Encaixar a linha com as regras do snap magnético da prancheta, guias, grade e objetos',
        'aria-pressed': String(session.magneticSnap),
        onClick: () => onUpdateSession?.({ magneticSnap: !session.magneticSnap }),
      }, [icon('magnet', 14), el('span', {}, 'Snap')])
    );

    track.appendChild(el('span', { className: 'sym-divider', 'aria-hidden': 'true' }));

    // Quick horizontal & vertical artboard alignment actions
    const alignItems = [
      ['centerH', 'Centro H', 'Centralizar horizontalmente na prancheta'],
      ['centerV', 'Centro V', 'Centralizar verticalmente na prancheta'],
      ['left', 'Esq', 'Alinhar à borda esquerda da prancheta'],
      ['right', 'Dir', 'Alinhar à borda direita da prancheta'],
      ['top', 'Topo', 'Alinhar ao topo da prancheta'],
      ['bottom', 'Base', 'Alinhar à base da prancheta'],
    ];
    alignItems.forEach(([key, label, title]) => {
      track.appendChild(
        el('button', {
          type: 'button',
          className: 'sym-btn',
          title,
          onClick: () => onAlignAxis?.(key),
        }, label)
      );
    });

    // Free angle inline readout / quick input
    if (session.mode === 'custom') {
      track.appendChild(el('span', { className: 'sym-divider', 'aria-hidden': 'true' }));
      const angInput = el('input', {
        type: 'number',
        className: 'sym-angle-input',
        min: '0',
        max: '180',
        step: session.magneticSnap ? String(session.snapStepDeg || 15) : '1',
        value: String(Number(session.angleDeg.toFixed(1))),
        'aria-label': 'Ângulo do eixo em graus',
        title: 'Ângulo da linha divisória (0° a 180°)',
        onChange: (e) => {
          const v = Number(e.target.value);
          if (Number.isFinite(v)) onUpdateSession?.({ mode: 'custom', angleDeg: v });
        },
      });
      track.appendChild(
        el('label', { className: 'sym-inline-field' }, [
          el('span', { className: 'sym-field-lbl' }, 'Âng.'),
          angInput,
          el('span', { className: 'sym-field-unit' }, '°'),
        ])
      );
    }

    track.appendChild(el('span', { className: 'sym-divider', 'aria-hidden': 'true' }));

    // Quiet tabular coordinate readout
    track.appendChild(
      el('span', { className: 'sym-readout' },
        `X ${Math.round(session.axisX ?? 0)} · Y ${Math.round(session.axisY ?? 0)} · ${Number(session.angleDeg).toFixed(session.angleDeg % 1 === 0 ? 0 : 1)}°`
      )
    );

    track.appendChild(el('span', { className: 'sym-divider', 'aria-hidden': 'true' }));

    // Primary CTA: Confirm axis and begin live runtime drawing
    track.appendChild(
      el('button', {
        type: 'button',
        className: 'sym-btn sym-btn-primary',
        title: 'Confirmar posição do eixo e começar a desenhar com simetria ao vivo (Enter)',
        onClick: () => onConfirmAxis?.(),
      }, [icon('check', 14), el('span', {}, 'Confirmar Eixo')])
    );

    track.appendChild(
      el('button', {
        type: 'button',
        className: 'sym-btn sym-btn-quiet',
        title: 'Cancelar simetria (Esc)',
        onClick: () => onExit?.(),
      }, 'Cancelar')
    );
  }

  if (isActive) {
    track.appendChild(el('span', { className: 'sym-divider', 'aria-hidden': 'true' }));

    track.appendChild(
      el('button', {
        type: 'button',
        className: `sym-btn ${session.paused ? 'is-warn' : 'is-on'}`,
        title: session.paused ? 'Retomar desenho espelhado ao vivo' : 'Pausar temporariamente sem perder a linha',
        onClick: () => onTogglePause?.(),
      }, [icon(session.paused ? 'play' : 'pause', 13), el('span', {}, session.paused ? 'Retomar' : 'Pausar')])
    );

    track.appendChild(
      el('button', {
        type: 'button',
        className: 'sym-btn',
        title: 'Voltar para alinhar e mover a linha de simetria',
        onClick: () => onRepositionAxis?.(),
      }, [icon('sliders', 14), el('span', {}, 'Reposicionar Eixo')])
    );

    track.appendChild(el('span', { className: 'sym-divider', 'aria-hidden': 'true' }));

    track.appendChild(
      el('button', {
        type: 'button',
        className: 'sym-btn',
        disabled: !canUnlinkSel,
        title: canUnlinkSel
          ? 'Separar os objetos selecionados para que possam ser editados independentemente'
          : 'Selecione um objeto vinculado para separar o par',
        onClick: () => onUnlinkSelected?.(),
      }, [icon('unlink', 14), el('span', {}, 'Separar')])
    );

    if (pairCount > 0) {
      track.appendChild(
        el('button', {
          type: 'button',
          className: 'sym-btn sym-btn-quiet',
          title: 'Desvincular todos os pares simétricos mantendo toda a arte intacta',
          onClick: () => onUnlinkAll?.(),
        }, `Separar Todos (${pairCount})`)
      );
    }

    track.appendChild(el('span', { className: 'sym-divider', 'aria-hidden': 'true' }));

    track.appendChild(
      el('span', { className: 'sym-readout' },
        `X ${Math.round(session.axisX ?? 0)} · Y ${Math.round(session.axisY ?? 0)} · ${Number(session.angleDeg).toFixed(session.angleDeg % 1 === 0 ? 0 : 1)}°`
      )
    );

    track.appendChild(
      el('button', {
        type: 'button',
        className: 'sym-btn sym-btn-quiet',
        title: 'Encerrar modo de simetria mantendo os desenhos criados',
        onClick: () => onExit?.(),
      }, [icon('close', 14), el('span', {}, 'Sair')])
    );
  }

  bar.appendChild(track);
  return bar;
}
