import { el } from '../core/dom.js';
import {
  BLEND_COLOR_SPACE_OPTIONS,
  BLEND_DEFAULT_CONFIG,
  BLEND_EASING_OPTIONS,
  BLEND_SCALE_OPTIONS,
} from '../geometry/blendEngine.js';
import { icon } from '../ui/icons.js';

let blendPopoverMode = null; // null | 'positions' | 'options'

/**
 * Contextual Blend / Interpolate Bar (Desktop top strip + Mobile 2-row thumb dock)
 * Keeps the expandable options popover as a sibling of the scrollable bar inside
 * a relative wrapper so horizontal scrolling never clips the popover or pushes
 * Aplicar / Mais / Fechar off-screen.
 */
export function buildBlendContextBar(ctx) {
  const {
    activeTool,
    config,
    previewCount = 0,
    selectedCount = 0,
    sourceObjects = [],
    isMobile = false,
    onUpdateConfig,
    onResetConfig,
    onMoveSource,
    onAlignSources,
    onSwapSourcePositions,
    onApply,
    onCancel,
  } = ctx;

  if (activeTool !== 'blend') return null;

  const cfg = {
    ...BLEND_DEFAULT_CONFIG,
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

  // Steps vs Distance mode
  const modeSel = el(
    'select',
    {
      className: 'studio-input node-ctx-select',
      title: 'Modo de espaçamento',
      onChange: (e) => onUpdateConfig?.({ mode: e.target.value }),
    },
    [
      el('option', { value: 'steps' }, 'Passos'),
      el('option', { value: 'distance' }, 'Distância'),
    ]
  );
  modeSel.value = cfg.mode;

  const countControls = [];
  if (cfg.mode === 'distance') {
    const distInp = el('input', {
      type: 'number',
      min: 6,
      max: 240,
      step: 2,
      value: String(cfg.distance),
      className: 'studio-input font-mono-num blend-num-input',
      title: 'Espaçamento entre centros (px)',
      style: { width: isMobile ? '48px' : '52px', padding: '2px 5px', fontSize: '11.5px' },
      onInput: (e) => {
        const v = Math.max(6, Math.min(240, Number(e.target.value) || 40));
        onUpdateConfig?.({ distance: v });
      },
    });
    countControls.push(distInp, el('span', { style: { fontSize: '10.5px', opacity: '0.7' } }, 'px'));
  } else {
    countControls.push(
      el('button', {
        className: `node-ctx-btn blend-step-btn ${isMobile ? 'touch-target' : ''}`,
        title: 'Menos passos',
        onClick: () => onUpdateConfig?.({ steps: Math.max(1, (Number(cfg.steps) || 6) - 1) }),
      }, '−'),
      el('input', {
        type: 'number',
        min: 1,
        max: 64,
        value: String(cfg.steps),
        className: 'studio-input font-mono-num blend-num-input',
        title: 'Quantidade de formas intermediárias (1..64)',
        style: { width: isMobile ? '38px' : '42px', padding: '2px 4px', textAlign: 'center', fontSize: '11.5px' },
        onInput: (e) => {
          const v = Math.max(1, Math.min(64, Math.round(Number(e.target.value) || 1)));
          onUpdateConfig?.({ steps: v });
        },
      }),
      el('button', {
        className: `node-ctx-btn blend-step-btn ${isMobile ? 'touch-target' : ''}`,
        title: 'Mais passos',
        onClick: () => onUpdateConfig?.({ steps: Math.min(64, (Number(cfg.steps) || 6) + 1) }),
      }, '+')
    );
  }

  // Easing curve
  const easeShortLabels = {
    linear: 'Linear',
    easeInOut: 'Suave',
    easeIn: 'Acelerar',
    easeOut: 'Frear',
  };
  const easeSel = el(
    'select',
    {
      className: 'studio-input node-ctx-select',
      title: 'Curva de distribuição',
      onChange: (e) => onUpdateConfig?.({ easing: e.target.value }),
    },
    BLEND_EASING_OPTIONS.map((o) =>
      el('option', { value: o.id }, isMobile ? (easeShortLabels[o.id] || o.label) : o.label)
    )
  );
  easeSel.value = cfg.easing;

  // Quick color space toggle (HSL vibrant vs RGB direct)
  const colorSpaceBtn = el('button', {
    className: `node-ctx-btn font-mono-num ${isMobile ? 'touch-target' : ''}`,
    'data-active': String(cfg.colorSpace === 'hsl'),
    title: cfg.colorSpace === 'hsl'
      ? 'Interpolação HSL (vibrante) — clique para alternar para RGB'
      : 'Interpolação RGB (direta) — clique para alternar para HSL',
    onClick: () => onUpdateConfig?.({ colorSpace: cfg.colorSpace === 'hsl' ? 'rgb' : 'hsl' }),
  }, cfg.colorSpace === 'hsl' ? 'HSL' : 'RGB');

  // Quick Reverse Order (A->B <=> B->A)
  const reverseBtn = el('button', {
    className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
    'data-active': String(Boolean(cfg.reverseOrder)),
    title: 'Inverter direção da transição (A → B ⇄ B → A)',
    onClick: () => onUpdateConfig?.({ reverseOrder: !cfg.reverseOrder }),
  }, [icon('rotateCcw', 13), el('span', {}, 'Inverter')]);

  // Adjust A / B positions popover toggle
  const positionsBtn = el('button', {
    className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
    disabled: sourceObjects.length < 2,
    'data-active': String(blendPopoverMode === 'positions'),
    title: 'Ajustar posição exata de Objeto A e B antes de aplicar (ou arraste no canvas)',
    onClick: () => {
      blendPopoverMode = blendPopoverMode === 'positions' ? null : 'positions';
      onUpdateConfig?.({});
    },
  }, [icon('select', 13), el('span', {}, isMobile ? 'A/B' : 'Posição A/B')]);

  // Quick Orient to Path toggle
  const orientBtn = el('button', {
    className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
    'data-active': String(Boolean(cfg.orientToPath)),
    title: 'Rotacionar formas automaticamente seguindo a tangente da curva',
    onClick: () => onUpdateConfig?.({ orientToPath: !cfg.orientToPath }),
  }, [icon('compass', 13), el('span', {}, isMobile ? 'Curva' : 'Seguir curva')]);

  // Expandable options button
  const optionsBtn = el('button', {
    className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
    'data-active': String(blendPopoverMode === 'options'),
    title: 'Abrir opções avançadas de transição (Arco, Giro, Escala, Pilha, Curvas)',
    onClick: () => {
      blendPopoverMode = blendPopoverMode === 'options' ? null : 'options';
      onUpdateConfig?.({});
    },
  }, [icon('sliders', 13), el('span', {}, isMobile ? 'Mais' : 'Opções')]);

  const badgeTxt = selectedCount < 2
    ? (isMobile ? 'Selec. 2+' : 'Clique em 2+ formas')
    : `${previewCount} etapa(s)`;
  const badgeEl = el('span', { className: 'knife-status-badge font-mono-num' }, badgeTxt);

  const applyBtn = el('button', {
    className: `node-ctx-btn blend-apply-btn ${isMobile ? 'touch-target' : ''}`,
    disabled: previewCount === 0,
    'data-active': String(previewCount > 0),
    title: 'Criar formas intermediárias da mescla (Enter)',
    onClick: () => {
      blendPopoverMode = null;
      onApply?.();
    },
  }, [icon('check', 14), el('span', {}, 'Aplicar')]);

  const cancelBtn = el('button', {
    className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
    title: 'Cancelar e voltar para Seleção (Esc)',
    'aria-label': 'Cancelar transição',
    onClick: () => {
      blendPopoverMode = null;
      onCancel?.();
    },
  }, [icon('close', 14)]);

  if (isMobile) {
    // 2-row thumb dock: row 1 scrolls all parameters cleanly, row 2 keeps Mais / Aplicar / Fechar always visible
    const controlsRow = el('div', { className: 'blend-ctx-row is-scroll' }, [
      modeSel,
      ...countControls,
      el('span', { className: 'node-ctx-sep' }),
      positionsBtn,
      reverseBtn,
      easeSel,
      colorSpaceBtn,
      orientBtn,
    ]);
    const actionsRow = el('div', { className: 'blend-ctx-row is-actions' }, [
      badgeEl,
      el('div', { className: 'blend-ctx-actions-group' }, [optionsBtn, applyBtn, cancelBtn]),
    ]);
    bar.append(controlsRow, actionsRow);
  } else {
    bar.append(
      modeSel,
      ...countControls,
      el('span', { className: 'node-ctx-sep' }),
      easeSel,
      colorSpaceBtn,
      reverseBtn,
      positionsBtn,
      orientBtn,
      optionsBtn,
      el('span', { className: 'node-ctx-sep' }),
      badgeEl,
      applyBtn,
      cancelBtn
    );
  }

  wrap.appendChild(bar);

  const buildPositionsSection = () => {
    if (sourceObjects.length < 2) {
      return el('div', { style: { fontSize: '11px', color: 'var(--text-secondary)' } }, 'Selecione pelo menos 2 objetos vetoriais para ajustar as posições de A e B.');
    }
    const items = sourceObjects.map((src, idx) => {
      const label = idx < 26 ? String.fromCharCode(65 + idx) : String(idx + 1);
      const badgeColor = idx === 0 ? '#8B5CF6' : idx === 1 ? '#0EA5E9' : '#A78BFA';
      const coordInput = (axis) => {
        const curVal = Math.round(Number(src[axis]) || 0);
        const inp = el('input', {
          type: 'number',
          step: 1,
          value: String(curVal),
          className: 'studio-input font-mono-num blend-num-input',
          title: `Posição ${axis.toUpperCase()} do Objeto ${label}`,
          style: { width: '58px', padding: '3px 5px', fontSize: '11.5px', textAlign: 'right' },
          onInput: (e) => {
            const v = Number(e.target.value);
            if (!Number.isFinite(v)) return;
            const nx = axis === 'x' ? v : src.x;
            const ny = axis === 'y' ? v : src.y;
            onMoveSource?.(src.id, nx, ny, { commit: false });
          },
          onChange: (e) => {
            const v = Number(e.target.value);
            if (!Number.isFinite(v)) return;
            const nx = axis === 'x' ? v : src.x;
            const ny = axis === 'y' ? v : src.y;
            onMoveSource?.(src.id, nx, ny, { commit: true });
          },
        });
        return el('label', { style: { display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '10.5px', color: 'var(--text-secondary)' } }, [
          el('span', { style: { fontWeight: '700' } }, axis.toUpperCase()),
          inp,
        ]);
      };
      return el('div', {
        style: {
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '8px',
          padding: '5px 7px',
          borderRadius: '8px',
          background: 'rgba(255, 255, 255, 0.03)',
          border: '1px solid var(--border-subtle)',
        },
      }, [
        el('div', { style: { display: 'inline-flex', alignItems: 'center', gap: '6px', minWidth: '0', flex: '1' } }, [
          el('span', {
            style: {
              width: '20px',
              height: '20px',
              borderRadius: '999px',
              background: '#0F172A',
              border: `2px solid ${badgeColor}`,
              color: '#FFFFFF',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: '10.5px',
              fontWeight: '700',
              flexShrink: '0',
            },
          }, label),
          el('span', {
            style: {
              fontSize: '11px',
              color: 'var(--text-primary)',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            },
          }, src.name || `Objeto ${label}`),
        ]),
        el('div', { style: { display: 'inline-flex', alignItems: 'center', gap: '6px', flexShrink: '0' } }, [
          coordInput('x'),
          coordInput('y'),
        ]),
      ]);
    });

    const actions = el('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '5px', paddingTop: '2px' } }, [
      el('button', {
        className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
        style: { fontSize: '11px', padding: '4px 8px' },
        title: 'Alinhar centros horizontalmente (mesmo X)',
        onClick: () => onAlignSources?.('x'),
      }, 'Alinhar X'),
      el('button', {
        className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
        style: { fontSize: '11px', padding: '4px 8px' },
        title: 'Alinhar centros verticalmente (mesmo Y)',
        onClick: () => onAlignSources?.('y'),
      }, 'Alinhar Y'),
      el('button', {
        className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
        style: { fontSize: '11px', padding: '4px 8px' },
        title: 'Trocar fisicamente a posição de A e B',
        onClick: () => onSwapSourcePositions?.(),
      }, 'Trocar pos. A⇄B'),
    ]);

    return el('div', { style: { display: 'flex', flexDirection: 'column', gap: '6px' } }, [
      ...items,
      actions,
    ]);
  };

  // Advanced floating popover rendered OUTSIDE the scrollable bar so it is never clipped
  if (blendPopoverMode === 'positions') {
    const popover = el('div', {
      className: isMobile ? 'blend-ctx-popover is-mobile' : 'blend-ctx-popover is-desktop',
      onPointerDown: (e) => e.stopPropagation(),
    }, [
      el('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between' } }, [
        el('strong', { style: { fontSize: '11.5px', letterSpacing: '0.02em' } }, 'Posição de A e B'),
        el('button', {
          className: 'node-ctx-btn',
          style: { fontSize: '10.5px', padding: '2px 6px' },
          title: 'Fechar posições',
          onClick: () => {
            blendPopoverMode = null;
            onUpdateConfig?.({});
          },
        }, [icon('close', 12)]),
      ]),
      el('div', { style: { fontSize: '10.5px', color: 'var(--text-secondary)', marginTop: '-4px' } }, 'Arraste os objetos A e B (ou seus marcadores) no canvas — segure Shift para travar eixo.'),
      buildPositionsSection(),
    ]);
    wrap.appendChild(popover);
  } else if (blendPopoverMode === 'options') {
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

    const scaleSel = el(
      'select',
      {
        className: 'studio-input node-ctx-select',
        style: { flex: '1' },
        onChange: (e) => onUpdateConfig?.({ scaleMode: e.target.value }),
      },
      BLEND_SCALE_OPTIONS.map((o) => el('option', { value: o.id }, o.label))
    );
    scaleSel.value = cfg.scaleMode || 'none';

    const colorSpaceSel = el(
      'select',
      {
        className: 'studio-input node-ctx-select',
        style: { flex: '1' },
        onChange: (e) => onUpdateConfig?.({ colorSpace: e.target.value }),
      },
      BLEND_COLOR_SPACE_OPTIONS.map((o) => el('option', { value: o.id }, o.label))
    );
    colorSpaceSel.value = cfg.colorSpace || 'hsl';

    const popover = el('div', {
      className: isMobile ? 'blend-ctx-popover is-mobile' : 'blend-ctx-popover is-desktop',
      onPointerDown: (e) => e.stopPropagation(),
    }, [
      el('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between' } }, [
        el('strong', { style: { fontSize: '11.5px', letterSpacing: '0.02em' } }, 'Opções da Transição / Mescla'),
        el('div', { style: { display: 'flex', alignItems: 'center', gap: '4px' } }, [
          el('button', {
            className: 'node-ctx-btn',
            style: { fontSize: '10.5px', padding: '2px 7px' },
            title: 'Voltar para as configurações padrão',
            onClick: () => onResetConfig?.(),
          }, 'Redefinir'),
          el('button', {
            className: 'node-ctx-btn',
            style: { fontSize: '10.5px', padding: '2px 6px' },
            title: 'Fechar opções',
            onClick: () => {
              blendPopoverMode = null;
              onUpdateConfig?.({});
            },
          }, [icon('close', 12)]),
        ]),
      ]),
      el('div', { style: { fontSize: '10.5px', color: 'var(--text-secondary)', marginTop: '-4px' } }, 'Dica: arraste os objetos A e B (ou seus marcadores) para reposicionar e o ponto azul para curvar o arco.'),

      ...(sourceObjects.length >= 2 ? [buildPositionsSection()] : []),

      sliderRow(
        'Arco',
        `${(cfg.arcCurve || 0) > 0 ? '+' : ''}${cfg.arcCurve || 0}px`,
        -320,
        320,
        2,
        cfg.arcCurve || 0,
        (v) => onUpdateConfig?.({ arcCurve: v }),
        () => onUpdateConfig?.({ arcCurve: 0 })
      ),
      sliderRow(
        'Giro',
        `${(cfg.rotationOffset || 0) > 0 ? '+' : ''}${cfg.rotationOffset || 0}°`,
        -360,
        360,
        5,
        cfg.rotationOffset || 0,
        (v) => onUpdateConfig?.({ rotationOffset: v }),
        () => onUpdateConfig?.({ rotationOffset: 0 })
      ),

      el('div', { style: rowStyle }, [
        el('span', { style: labelStyle }, 'Escala'),
        scaleSel,
      ]),
      ...(cfg.scaleMode && cfg.scaleMode !== 'none'
        ? [sliderRow(
            'Intensid.',
            `${Math.round((cfg.scaleAmount ?? 0.45) * 100)}%`,
            0,
            100,
            2,
            Math.round((cfg.scaleAmount ?? 0.45) * 100),
            (v) => onUpdateConfig?.({ scaleAmount: v / 100 })
          )]
        : []),

      el('div', { style: rowStyle }, [
        el('span', { style: labelStyle }, 'Cores'),
        colorSpaceSel,
      ]),

      el('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '5px', paddingTop: '2px' } }, [
        chipToggle('Cor', cfg.interpolateColor, () => onUpdateConfig?.({ interpolateColor: !cfg.interpolateColor }), 'Interpolar cor de preenchimento'),
        chipToggle('Forma', cfg.interpolateShape, () => onUpdateConfig?.({ interpolateShape: !cfg.interpolateShape }), 'Interpolar geometria (morphing)'),
        chipToggle('Contorno', cfg.interpolateStroke, () => onUpdateConfig?.({ interpolateStroke: !cfg.interpolateStroke }), 'Interpolar cor e espessura do contorno'),
        chipToggle('Opacidade', cfg.interpolateOpacity, () => onUpdateConfig?.({ interpolateOpacity: !cfg.interpolateOpacity }), 'Interpolar opacidade'),
        chipToggle('Seguir curva', cfg.orientToPath, () => onUpdateConfig?.({ orientToPath: !cfg.orientToPath }), 'Rotacionar formas seguindo a tangente da curva'),
        chipToggle('Curvas suaves', cfg.smoothCurves !== false, () => onUpdateConfig?.({ smoothCurves: cfg.smoothCurves === false }), 'Ajustar curvas Bézier suaves automaticamente'),
        chipToggle(
          cfg.stackOrder === 'frontToBack' ? 'Pilha: Frente→Trás' : 'Pilha: Trás→Frente',
          cfg.stackOrder === 'frontToBack',
          () => onUpdateConfig?.({ stackOrder: cfg.stackOrder === 'frontToBack' ? 'backToFront' : 'frontToBack' }),
          'Inverter qual forma sobrepõe a próxima'
        ),
        chipToggle('Agrupar', cfg.groupResult !== false, () => onUpdateConfig?.({ groupResult: cfg.groupResult === false }), 'Agrupar as etapas criadas em "Mescla (N passos)"'),
      ]),
    ]);

    wrap.appendChild(popover);
  }

  return wrap;
}
