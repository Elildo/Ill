import { el } from '../core/dom.js';
import {
  WIDTH_PROFILE_PRESETS,
  buildWidthPresetPreviewPath,
} from '../geometry/widthProfileEngine.js';
import { icon } from '../ui/icons.js';

let widthPopoverMode = null; // null | 'presets' | 'point'

function createPresetMiniSvg(preset) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 64 18');
  svg.setAttribute('width', '64');
  svg.setAttribute('height', '18');
  svg.style.display = 'block';
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', buildWidthPresetPreviewPath(preset, 64, 18));
  path.setAttribute('fill', 'currentColor');
  svg.appendChild(path);
  return svg;
}

/**
 * Professional Contextual Width Tool Bar (Desktop top strip + Mobile 2-row thumb dock)
 * Keeps visual preset picker and selected control-point editor outside the scrollable bar
 * so popovers are never clipped.
 */
export function buildWidthToolContextBar(ctx) {
  const {
    activeTool,
    config,
    hasSelection = false,
    hasProfile = false,
    points = [],
    selectedPointIndex = -1,
    isMobile = false,
    onUpdateConfig,
    onApplyPreset,
    onSelectPoint,
    onUpdatePoint,
    onDuplicatePoint,
    onRemovePoint,
    onFlipProfile,
    onReverseProfile,
    onResetProfile,
    onOutlineStroke,
    onExit,
  } = ctx;

  if (activeTool !== 'widthTool') return null;

  const cfg = {
    side: 'both', // 'both' | 'left' | 'right'
    ...(config || {}),
  };

  const wrap = el('div', {
    className: isMobile ? 'blend-ctx-wrap is-mobile' : 'blend-ctx-wrap is-desktop',
  });

  const bar = el('div', {
    className: isMobile
      ? 'node-ctx-bar mobile-thumb blend-ctx-bar'
      : 'node-ctx-bar desktop-top blend-ctx-bar',
  });

  const sideSel = el('select', {
    className: 'studio-input node-ctx-select',
    title: 'Lado afetado ao arrastar no traço (segure Alt para lado único)',
    onChange: (e) => onUpdateConfig?.({ side: e.target.value }),
  }, [
    el('option', { value: 'both' }, 'Ambos lados'),
    el('option', { value: 'left' }, 'Só esquerda'),
    el('option', { value: 'right' }, 'Só direita'),
  ]);
  sideSel.value = cfg.side || 'both';

  const presetsBtn = el('button', {
    className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
    disabled: !hasSelection,
    'data-active': String(widthPopoverMode === 'presets'),
    title: 'Escolher perfil visual de largura (9 modelos profissionais)',
    onClick: () => {
      widthPopoverMode = widthPopoverMode === 'presets' ? null : 'presets';
      onUpdateConfig?.({});
    },
  }, [icon('sliders', 13), el('span', {}, 'Perfis')]);

  const activePt = selectedPointIndex >= 0 && selectedPointIndex < points.length
    ? points[selectedPointIndex]
    : null;

  const pointBtn = el('button', {
    className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
    disabled: !hasSelection || points.length === 0,
    'data-active': String(widthPopoverMode === 'point'),
    title: 'Editar posição e larguras do ponto selecionado',
    onClick: () => {
      widthPopoverMode = widthPopoverMode === 'point' ? null : 'point';
      onUpdateConfig?.({});
    },
  }, [icon('direct', 13), el('span', {}, activePt ? `Ponto ${Math.round(activePt.t * 100)}%` : 'Pontos')]);

  const flipBtn = el('button', {
    className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
    disabled: !hasProfile,
    title: 'Espelhar lados esquerdo ⇄ direito do perfil',
    onClick: () => onFlipProfile?.(),
  }, [el('span', {}, isMobile ? 'L⇄R' : 'Espelhar')]);

  const reverseBtn = el('button', {
    className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
    disabled: !hasProfile,
    title: 'Inverter direção do perfil (início ⇄ fim)',
    onClick: () => onReverseProfile?.(),
  }, [icon('rotateCcw', 13), el('span', {}, 'Inverter')]);

  const expandBtn = el('button', {
    className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
    disabled: !hasProfile,
    title: 'Expandir perfil variável em geometria vetorial real',
    onClick: () => {
      widthPopoverMode = null;
      onOutlineStroke?.();
    },
  }, [icon('check', 13), el('span', {}, 'Expandir')]);

  const clearBtn = el('button', {
    className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
    disabled: !hasProfile,
    title: 'Remover perfil de largura (voltar para uniforme)',
    onClick: () => {
      widthPopoverMode = null;
      onResetProfile?.();
    },
  }, [el('span', {}, 'Limpar')]);

  const statusText = !hasSelection
    ? (isMobile ? 'Toque em 1 traço' : 'Clique em um traço')
    : activePt
      ? `${(activePt.widthLeft + activePt.widthRight).toFixed(1)}px`
      : (hasProfile ? `${points.length} pts` : 'Arraste no traço');
  const statusBadge = el('span', { className: 'knife-status-badge font-mono-num' }, statusText);

  const closeBtn = el('button', {
    className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
    title: 'Voltar para Seleção (Esc)',
    'aria-label': 'Fechar ferramenta largura de traço',
    onClick: () => {
      widthPopoverMode = null;
      onExit?.();
    },
  }, [icon('close', 14)]);

  if (isMobile) {
    const controlsRow = el('div', { className: 'blend-ctx-row is-scroll' }, [
      sideSel,
      el('span', { className: 'node-ctx-sep' }),
      presetsBtn,
      pointBtn,
      flipBtn,
      reverseBtn,
      expandBtn,
      clearBtn,
    ]);
    const actionsRow = el('div', { className: 'blend-ctx-row is-actions' }, [
      statusBadge,
      el('div', { className: 'blend-ctx-actions-group' }, [closeBtn]),
    ]);
    bar.append(controlsRow, actionsRow);
  } else {
    bar.append(
      sideSel,
      el('span', { className: 'node-ctx-sep' }),
      presetsBtn,
      pointBtn,
      flipBtn,
      reverseBtn,
      el('span', { className: 'node-ctx-sep' }),
      statusBadge,
      expandBtn,
      clearBtn,
      closeBtn
    );
  }

  wrap.appendChild(bar);

  // Visual preset silhouette popover
  if (widthPopoverMode === 'presets') {
    const grid = el('div', {
      style: {
        display: 'grid',
        gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
        gap: '6px',
      },
    }, WIDTH_PROFILE_PRESETS.map((preset) =>
      el('button', {
        className: 'node-ctx-btn',
        style: {
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: '4px',
          padding: '7px 6px',
          height: 'auto',
          color: 'var(--text-primary)',
        },
        title: `Aplicar perfil: ${preset.label}`,
        onClick: () => onApplyPreset?.(preset.id),
      }, [
        createPresetMiniSvg(preset),
        el('span', { style: { fontSize: '10px', opacity: '0.85', whiteSpace: 'nowrap' } }, preset.label),
      ])
    ));

    wrap.appendChild(el('div', {
      className: isMobile ? 'blend-ctx-popover is-mobile' : 'blend-ctx-popover is-desktop',
      onPointerDown: (e) => e.stopPropagation(),
    }, [
      el('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between' } }, [
        el('strong', { style: { fontSize: '11.5px' } }, 'Perfis de Largura'),
        el('button', {
          className: 'node-ctx-btn',
          style: { fontSize: '10.5px', padding: '2px 6px' },
          onClick: () => { widthPopoverMode = null; onUpdateConfig?.({}); },
        }, [icon('close', 12)]),
      ]),
      el('div', { style: { fontSize: '10.5px', color: 'var(--text-secondary)', marginTop: '-4px' } }, 'Dica: arraste as alças no canvas · Alt = lado único · Shift = passo exato.'),
      grid,
    ]));
  } else if (widthPopoverMode === 'point' && points.length > 0) {
    const selIdx = selectedPointIndex >= 0 && selectedPointIndex < points.length ? selectedPointIndex : 0;
    const pt = points[selIdx];

    const pointSelector = el('div', {
      style: { display: 'flex', flexWrap: 'wrap', gap: '4px' },
    }, points.map((p, i) =>
      el('button', {
        className: 'node-ctx-btn font-mono-num',
        'data-active': String(i === selIdx),
        style: { fontSize: '10.5px', padding: '3px 7px' },
        onClick: () => onSelectPoint?.(i),
      }, `${Math.round(p.t * 100)}%`)
    ));

    const numRow = (label, val, min, max, step, unit, onChange) => {
      const inp = el('input', {
        type: 'number',
        min,
        max,
        step,
        value: String(Number(val.toFixed(1))),
        className: 'studio-input font-mono-num blend-num-input',
        style: { width: '58px', padding: '3px 5px', fontSize: '11.5px', textAlign: 'right' },
        onInput: (e) => {
          const n = Number(e.target.value);
          if (Number.isFinite(n)) onChange(n, false);
        },
        onChange: (e) => {
          const n = Number(e.target.value);
          if (Number.isFinite(n)) onChange(n, true);
        },
      });
      const rng = el('input', {
        type: 'range',
        min,
        max,
        step,
        value: String(val),
        style: { flex: '1', minWidth: '80px' },
        onInput: (e) => onChange(Number(e.target.value), false),
        onChange: (e) => onChange(Number(e.target.value), true),
      });
      return el('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', fontSize: '11px' } }, [
        el('span', { style: { color: 'var(--text-secondary)', minWidth: '58px' } }, label),
        rng,
        inp,
        el('span', { style: { fontSize: '10px', opacity: '0.7', minWidth: '16px' } }, unit),
      ]);
    };

    const totalW = pt.widthLeft + pt.widthRight;

    wrap.appendChild(el('div', {
      className: isMobile ? 'blend-ctx-popover is-mobile' : 'blend-ctx-popover is-desktop',
      onPointerDown: (e) => e.stopPropagation(),
    }, [
      el('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between' } }, [
        el('strong', { style: { fontSize: '11.5px' } }, 'Editar Ponto de Largura'),
        el('button', {
          className: 'node-ctx-btn',
          style: { fontSize: '10.5px', padding: '2px 6px' },
          onClick: () => { widthPopoverMode = null; onUpdateConfig?.({}); },
        }, [icon('close', 12)]),
      ]),
      pointSelector,
      numRow('Posição', Math.round(pt.t * 100), 0, 100, 1, '%', (v, commit) => {
        onUpdatePoint?.(selIdx, { t: Math.max(0, Math.min(1, v / 100)) }, commit);
      }),
      numRow('Total', totalW, 0, 160, 0.5, 'px', (v, commit) => {
        const half = Math.max(0, v * 0.5);
        onUpdatePoint?.(selIdx, { widthLeft: half, widthRight: half }, commit);
      }),
      numRow('Esquerda', pt.widthLeft, 0, 100, 0.5, 'px', (v, commit) => {
        onUpdatePoint?.(selIdx, { widthLeft: Math.max(0, v) }, commit);
      }),
      numRow('Direita', pt.widthRight, 0, 100, 0.5, 'px', (v, commit) => {
        onUpdatePoint?.(selIdx, { widthRight: Math.max(0, v) }, commit);
      }),
      el('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '5px', paddingTop: '2px' } }, [
        el('button', {
          className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
          style: { fontSize: '11px', padding: '4px 8px' },
          title: 'Duplicar este ponto de largura ao longo do caminho',
          onClick: () => onDuplicatePoint?.(selIdx),
        }, 'Duplicar'),
        el('button', {
          className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
          disabled: points.length <= 2,
          style: { fontSize: '11px', padding: '4px 8px' },
          title: 'Remover este ponto (Delete)',
          onClick: () => onRemovePoint?.(selIdx),
        }, 'Excluir ponto'),
      ]),
    ]));
  }

  return wrap;
}
