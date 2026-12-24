import { el } from '../core/dom.js';
import {
  ENVELOPE_DEFAULT_CONFIG,
  ENVELOPE_MODES,
  ENVELOPE_WARP_PRESETS,
} from '../geometry/envelopeDistortEngine.js';
import { icon } from '../ui/icons.js';

let envelopeOptionsOpen = false;

/**
 * Contextual Envelope Distort Bar (Desktop top strip + Mobile 2-row thumb dock)
 * Supports Preset Warp (14 styles), interactive Mesh grid (1..4 x 1..4),
 * and free 4-Corner perspective warp, with unclipped floating options popover.
 */
export function buildEnvelopeDistortContextBar(ctx) {
  const {
    activeTool,
    config,
    objectCount = 0,
    selectedCount = 0,
    isMobile = false,
    onUpdateConfig,
    onResetHandles,
    onResetConfig,
    onApply,
    onCancel,
  } = ctx;

  if (activeTool !== 'envelopeDistort') return null;

  const cfg = {
    ...ENVELOPE_DEFAULT_CONFIG,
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

  // Mode buttons: Preset / Malha / 4 Cantos
  const modeBtns = ENVELOPE_MODES.map((m) =>
    el('button', {
      className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
      'data-active': String(cfg.mode === m.id),
      title: `Modo: ${m.label}`,
      onClick: () => onUpdateConfig?.({ mode: m.id }),
    }, m.id === 'warp' ? 'Preset' : m.id === 'mesh' ? 'Malha' : '4 Cantos')
  );

  // Mode-specific quick controls
  const modeControls = [];
  if (cfg.mode === 'warp') {
    const presetSel = el(
      'select',
      {
        className: 'studio-input node-ctx-select',
        title: 'Estilo de distorção (Envelope Warp)',
        onChange: (e) => onUpdateConfig?.({ preset: e.target.value }),
      },
      ENVELOPE_WARP_PRESETS.map((p) => el('option', { value: p.id }, p.label))
    );
    presetSel.value = cfg.preset || 'arc';
    modeControls.push(presetSel);

    // Quick bend slider on desktop
    if (!isMobile) {
      modeControls.push(
        el('label', {
          style: { display: 'flex', alignItems: 'center', gap: '4px', fontSize: '11px', color: 'var(--text-secondary)' },
          title: 'Curvatura principal (-100% a +100%)',
        }, [
          'Curva',
          el('input', {
            type: 'range',
            min: -100,
            max: 100,
            step: 1,
            value: String(cfg.bend ?? 35),
            style: { width: '72px' },
            onInput: (e) => onUpdateConfig?.({ bend: Number(e.target.value) }),
          }),
          el('span', { className: 'font-mono-num', style: { minWidth: '34px', fontSize: '10.5px' } }, `${cfg.bend ?? 35}%`),
        ])
      );
    }

    // Quick H/V orientation toggle
    modeControls.push(
      el('button', {
        className: `node-ctx-btn font-mono-num ${isMobile ? 'touch-target' : ''}`,
        'data-active': String(cfg.orientation === 'vertical'),
        title: 'Alternar orientação Horizontal / Vertical',
        onClick: () => onUpdateConfig?.({
          orientation: cfg.orientation === 'vertical' ? 'horizontal' : 'vertical',
        }),
      }, cfg.orientation === 'vertical' ? 'Vert.' : 'Horiz.')
    );
  } else if (cfg.mode === 'mesh') {
    const gridSel = el(
      'select',
      {
        className: 'studio-input node-ctx-select',
        title: 'Resolução da malha (linhas × colunas)',
        onChange: (e) => {
          const [r, c] = e.target.value.split('x').map(Number);
          onUpdateConfig?.({ meshRows: r, meshCols: c, meshPoints: null });
        },
      },
      ['1x1', '2x2', '3x3', '4x4'].map((v) => el('option', { value: v }, `Grade ${v.replace('x', '×')}`))
    );
    gridSel.value = `${cfg.meshRows || 2}x${cfg.meshCols || 2}`;
    modeControls.push(
      gridSel,
      el('button', {
        className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
        title: 'Restaurar todos os pontos da malha',
        onClick: () => onResetHandles?.(),
      }, [icon('rotateCcw', 13), el('span', {}, 'Zerar')])
    );
  } else {
    modeControls.push(
      el('button', {
        className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
        title: 'Restaurar os 4 cantos para a caixa original',
        onClick: () => onResetHandles?.(),
      }, [icon('rotateCcw', 13), el('span', {}, 'Zerar cantos')])
    );
  }

  const optionsBtn = el('button', {
    className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
    'data-active': String(envelopeOptionsOpen),
    title: 'Abrir opções avançadas de distorção',
    onClick: () => {
      envelopeOptionsOpen = !envelopeOptionsOpen;
      onUpdateConfig?.({});
    },
  }, [icon('sliders', 13), el('span', {}, isMobile ? 'Mais' : 'Opções')]);

  const badgeTxt = selectedCount < 1
    ? (isMobile ? 'Selec. 1+' : 'Selecione 1+ objeto')
    : `${objectCount} obj.`;
  const badgeEl = el('span', { className: 'knife-status-badge font-mono-num' }, badgeTxt);

  const applyBtn = el('button', {
    className: `node-ctx-btn blend-apply-btn ${isMobile ? 'touch-target' : ''}`,
    disabled: objectCount === 0,
    'data-active': String(objectCount > 0),
    title: 'Aplicar distorção Envelope Distort (Enter)',
    onClick: () => {
      envelopeOptionsOpen = false;
      onApply?.();
    },
  }, [icon('check', 14), el('span', {}, 'Aplicar')]);

  const cancelBtn = el('button', {
    className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
    title: 'Cancelar e voltar para Seleção (Esc)',
    'aria-label': 'Cancelar Envelope Distort',
    onClick: () => {
      envelopeOptionsOpen = false;
      onCancel?.();
    },
  }, [icon('close', 14)]);

  if (isMobile) {
    const controlsRow = el('div', { className: 'blend-ctx-row is-scroll' }, [
      ...modeBtns,
      el('span', { className: 'node-ctx-sep' }),
      ...modeControls,
    ]);
    const actionsRow = el('div', { className: 'blend-ctx-row is-actions' }, [
      badgeEl,
      el('div', { className: 'blend-ctx-actions-group' }, [optionsBtn, applyBtn, cancelBtn]),
    ]);
    bar.append(controlsRow, actionsRow);
  } else {
    bar.append(
      ...modeBtns,
      el('span', { className: 'node-ctx-sep' }),
      ...modeControls,
      optionsBtn,
      el('span', { className: 'node-ctx-sep' }),
      badgeEl,
      applyBtn,
      cancelBtn
    );
  }

  wrap.appendChild(bar);

  // Floating advanced options popover (sibling of scrollable bar so never clipped)
  if (envelopeOptionsOpen) {
    const rowStyle = {
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: '10px',
      fontSize: '11.5px',
      color: 'var(--text-primary)',
    };
    const labelStyle = {
      color: 'var(--text-secondary)',
      fontSize: '11px',
      minWidth: '72px',
    };
    const sliderRow = (label, valText, min, max, step, value, onInput, onZero = null) =>
      el('div', { style: rowStyle }, [
        el('span', { style: labelStyle }, label),
        el('input', {
          type: 'range',
          min,
          max,
          step,
          value: String(value),
          style: { flex: '1', minWidth: '90px' },
          onInput: (e) => onInput(Number(e.target.value)),
        }),
        el('span', {
          className: 'font-mono-num',
          style: { fontSize: '11px', minWidth: '42px', textAlign: 'right', opacity: '0.85' },
        }, valText),
        ...(onZero
          ? [el('button', {
              className: 'node-ctx-btn',
              style: { padding: '1px 5px', fontSize: '10px' },
              title: 'Zerar valor',
              onClick: onZero,
            }, '0')]
          : []),
      ]);

    const chipToggle = (label, active, onClick, title = '') =>
      el('button', {
        className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
        'data-active': String(Boolean(active)),
        style: { fontSize: '11px', padding: '4px 8px' },
        title,
        onClick,
      }, label);

    const tipText = cfg.mode === 'mesh'
      ? 'Dica: arraste qualquer ponto azul da grade no canvas para esculpir a forma.'
      : cfg.mode === 'corners'
      ? 'Dica: arraste os 4 cantos no canvas para aplicar perspectiva livre.'
      : 'Ajuste curvatura e distorções H/V com prévia ao vivo.';

    const popover = el('div', {
      className: isMobile ? 'blend-ctx-popover is-mobile' : 'blend-ctx-popover is-desktop',
      onPointerDown: (e) => e.stopPropagation(),
    }, [
      el('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between' } }, [
        el('strong', { style: { fontSize: '11.5px', letterSpacing: '0.02em' } }, 'Opções do Envelope Distort'),
        el('div', { style: { display: 'flex', alignItems: 'center', gap: '4px' } }, [
          el('button', {
            className: 'node-ctx-btn',
            style: { fontSize: '10.5px', padding: '2px 7px' },
            onClick: () => onResetConfig?.(),
          }, 'Redefinir'),
          el('button', {
            className: 'node-ctx-btn',
            style: { fontSize: '10.5px', padding: '2px 6px' },
            onClick: () => {
              envelopeOptionsOpen = false;
              onUpdateConfig?.({});
            },
          }, [icon('close', 12)]),
        ]),
      ]),
      el('div', { style: { fontSize: '10.5px', color: 'var(--text-secondary)', marginTop: '-4px' } }, tipText),

      ...(cfg.mode === 'warp'
        ? [
            sliderRow(
              'Curvatura',
              `${(cfg.bend ?? 35) > 0 ? '+' : ''}${cfg.bend ?? 35}%`,
              -100,
              100,
              1,
              cfg.bend ?? 35,
              (v) => onUpdateConfig?.({ bend: v }),
              () => onUpdateConfig?.({ bend: 0 })
            ),
            sliderRow(
              'Dist. Horiz.',
              `${(cfg.hDistort || 0) > 0 ? '+' : ''}${cfg.hDistort || 0}%`,
              -100,
              100,
              1,
              cfg.hDistort || 0,
              (v) => onUpdateConfig?.({ hDistort: v }),
              () => onUpdateConfig?.({ hDistort: 0 })
            ),
            sliderRow(
              'Dist. Vert.',
              `${(cfg.vDistort || 0) > 0 ? '+' : ''}${cfg.vDistort || 0}%`,
              -100,
              100,
              1,
              cfg.vDistort || 0,
              (v) => onUpdateConfig?.({ vDistort: v }),
              () => onUpdateConfig?.({ vDistort: 0 })
            ),
          ]
        : []),

      sliderRow(
        'Precisão',
        `${cfg.subdivisions || 8}×`,
        4,
        16,
        1,
        cfg.subdivisions || 8,
        (v) => onUpdateConfig?.({ subdivisions: v })
      ),

      el('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '5px', paddingTop: '2px' } }, [
        chipToggle('Curvas suaves', cfg.smoothCurves !== false, () => onUpdateConfig?.({ smoothCurves: cfg.smoothCurves === false }), 'Ajustar curvas Bézier suaves automaticamente'),
        chipToggle('Manter original', Boolean(cfg.keepOriginal), () => onUpdateConfig?.({ keepOriginal: !cfg.keepOriginal }), 'Criar uma cópia distorcida mantendo o objeto original'),
      ]),
    ]);

    wrap.appendChild(popover);
  }

  return wrap;
}
