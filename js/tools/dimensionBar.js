import { el } from '../core/dom.js';
import {
  DEFAULT_DIMENSION_MEASUREMENT,
  DEFAULT_DIMENSION_STYLE,
  DIMENSION_ARROW_TYPES,
  DIMENSION_TYPES,
  DIMENSION_UNITS,
} from '../geometry/dimensionEngine.js';
import { icon } from '../ui/icons.js';

let dimOptsOpen = false;

/**
 * Contextual Dimension Tool Bar (Desktop top strip + Mobile thumb-zone strip).
 */
export function buildDimensionContextBar(ctx) {
  const {
    activeTool,
    config,
    stepHint = '',
    isMobile = false,
    hasPending = false,
    onUpdateConfig,
    onCancelStep,
    onExit,
  } = ctx;

  if (activeTool !== 'dimension') {
    dimOptsOpen = false;
    return null;
  }

  const cfg = {
    dimensionType: 'linear',
    associative: true,
    angleMode: 'interior',
    ...(config || {}),
    measurement: { ...DEFAULT_DIMENSION_MEASUREMENT, ...(config?.measurement || {}) },
    style: { ...DEFAULT_DIMENSION_STYLE, ...(config?.style || {}) },
  };

  const wrap = el('div', { className: isMobile ? 'dim-ctx-wrap is-mobile' : 'dim-ctx-wrap' });
  const bar = el('div', {
    className: isMobile ? 'node-ctx-bar mobile-thumb dim-ctx-bar' : 'node-ctx-bar desktop-top dim-ctx-bar',
  });

  // Type selector dropdown (compact on mobile, fast switching)
  const typeSel = el(
    'select',
    {
      className: 'studio-input node-ctx-select',
      title: 'Tipo de cota técnica',
      onChange: (e) => onUpdateConfig?.({ dimensionType: e.target.value }),
    },
    DIMENSION_TYPES.map((t) =>
      el('option', { value: t.id }, isMobile ? t.shortLabel : `${t.label} (${t.hint})`)
    )
  );
  typeSel.value = cfg.dimensionType;
  bar.appendChild(typeSel);

  // Quick unit selector
  const unitSel = el(
    'select',
    {
      className: 'studio-input node-ctx-select dim-unit-select',
      title: 'Unidade de exibição',
      onChange: (e) => onUpdateConfig?.({ measurement: { ...cfg.measurement, unit: e.target.value } }),
    },
    DIMENSION_UNITS.map((u) => el('option', { value: u.id }, u.label))
  );
  unitSel.value = cfg.measurement.unit || 'px';
  bar.appendChild(unitSel);

  // Angle interior/exterior toggle when angular mode
  if (cfg.dimensionType === 'angular') {
    bar.appendChild(
      el(
        'button',
        {
          className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
          'data-active': String(cfg.angleMode === 'exterior'),
          title: 'Alternar ângulo interno / externo',
          onClick: () => onUpdateConfig?.({ angleMode: cfg.angleMode === 'exterior' ? 'interior' : 'exterior' }),
        },
        [el('span', {}, cfg.angleMode === 'exterior' ? 'Ext.' : 'Int.')]
      )
    );
  }

  bar.appendChild(el('span', { className: 'node-ctx-sep' }));

  // Step status hint
  if (stepHint) {
    bar.appendChild(el('span', { className: 'knife-status-badge dim-step-badge' }, stepHint));
  }

  // Options toggle
  bar.appendChild(
    el(
      'button',
      {
        className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
        'data-active': String(dimOptsOpen),
        title: 'Opções de cota (precisão, seta, escala, tolerância)',
        onClick: () => {
          dimOptsOpen = !dimOptsOpen;
          onUpdateConfig?.({});
        },
      },
      [icon('sliders', 14), el('span', {}, isMobile ? 'Opç.' : 'Opções')]
    )
  );

  if (hasPending) {
    bar.appendChild(
      el(
        'button',
        {
          className: `node-ctx-btn danger ${isMobile ? 'touch-target' : ''}`,
          title: 'Cancelar marcação atual (Esc)',
          onClick: () => onCancelStep?.(),
        },
        [icon('close', 13)]
      )
    );
  }

  bar.appendChild(
    el(
      'button',
      {
        className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
        title: 'Concluir e voltar à Seleção',
        onClick: () => {
          dimOptsOpen = false;
          onExit?.();
        },
      },
      [icon('check', 14), el('span', {}, 'Concluir')]
    )
  );

  wrap.appendChild(bar);

  // Compact Options Popover
  if (dimOptsOpen) {
    const pop = el('div', {
      className: isMobile ? 'sb-options-popover is-mobile dim-options-popover' : 'sb-options-popover dim-options-popover',
    });

    // Associative toggle
    pop.appendChild(
      el('label', { className: 'sb-opt-row' }, [
        el('input', {
          type: 'checkbox',
          className: 'sb-opt-check',
          checked: cfg.associative !== false,
          onChange: (e) => onUpdateConfig?.({ associative: e.target.checked }),
        }),
        el('span', { className: 'sb-opt-label' }, 'Cota associativa (acompanha objeto)'),
      ])
    );

    pop.appendChild(el('div', { className: 'sb-opt-divider' }));

    // Precision & decimal separator
    const precSel = el(
      'select',
      {
        className: 'studio-input dim-pop-select',
        onChange: (e) => onUpdateConfig?.({ measurement: { ...cfg.measurement, precision: Number(e.target.value) } }),
      },
      [0, 1, 2, 3, 4].map((p) => el('option', { value: String(p) }, `${p} dec.`))
    );
    precSel.value = String(cfg.measurement.precision ?? 1);

    const sepSel = el(
      'select',
      {
        className: 'studio-input dim-pop-select',
        onChange: (e) => onUpdateConfig?.({ measurement: { ...cfg.measurement, decimalSeparator: e.target.value } }),
      },
      [
        el('option', { value: ',' }, 'Vírgula (,)'),
        el('option', { value: '.' }, 'Ponto (.)'),
      ]
    );
    sepSel.value = cfg.measurement.decimalSeparator === '.' ? '.' : ',';

    pop.appendChild(
      el('div', { className: 'sb-opt-subrow' }, [
        el('span', { className: 'sb-opt-caption' }, 'Precisão'),
        el('div', { className: 'sb-preset-group' }, [precSel, sepSel]),
      ])
    );

    // Drawing scale
    const scaleInp = el('input', {
      type: 'number',
      className: 'studio-input sb-stroke-num font-mono-num',
      min: '0.01',
      max: '1000',
      step: '0.1',
      value: String(cfg.measurement.scaleFactor ?? 1),
      title: 'Escala (ex: 10 para 1:10)',
      onChange: (e) => onUpdateConfig?.({ measurement: { ...cfg.measurement, scaleFactor: Math.max(0.01, Number(e.target.value) || 1) } }),
    });
    pop.appendChild(
      el('div', { className: 'sb-opt-subrow' }, [
        el('span', { className: 'sb-opt-caption' }, 'Escala de medida'),
        scaleInp,
      ])
    );

    // Arrow style & stroke color
    const arrowSel = el(
      'select',
      {
        className: 'studio-input dim-pop-select',
        onChange: (e) => onUpdateConfig?.({ style: { ...cfg.style, arrowType: e.target.value } }),
      },
      DIMENSION_ARROW_TYPES.map((a) => el('option', { value: a.id }, a.label))
    );
    arrowSel.value = cfg.style.arrowType || 'arrow';

    const colorInp = el('input', {
      type: 'color',
      className: 'sb-color-input',
      value: cfg.style.stroke || '#38BDF8',
      title: 'Cor da linha de cota',
      onInput: (e) => onUpdateConfig?.({ style: { ...cfg.style, stroke: e.target.value } }),
    });

    pop.appendChild(
      el('div', { className: 'sb-opt-subrow' }, [
        el('span', { className: 'sb-opt-caption' }, 'Seta e cor'),
        el('div', { className: 'sb-preset-group' }, [arrowSel, colorInp]),
      ])
    );

    // Tolerance
    pop.appendChild(
      el('label', { className: 'sb-opt-row' }, [
        el('input', {
          type: 'checkbox',
          className: 'sb-opt-check',
          checked: Boolean(cfg.measurement.showTolerance),
          onChange: (e) => onUpdateConfig?.({ measurement: { ...cfg.measurement, showTolerance: e.target.checked } }),
        }),
        el('span', { className: 'sb-opt-label' }, 'Exibir tolerância (±)'),
      ])
    );

    if (cfg.measurement.showTolerance) {
      pop.appendChild(
        el('div', { className: 'sb-opt-subrow' }, [
          el('span', { className: 'sb-opt-caption' }, '+ / −'),
          el('div', { className: 'sb-preset-group' }, [
            el('input', {
              type: 'number',
              className: 'studio-input sb-stroke-num font-mono-num',
              step: '0.05',
              value: String(cfg.measurement.tolerancePlus ?? 0.1),
              onChange: (e) => onUpdateConfig?.({ measurement: { ...cfg.measurement, tolerancePlus: Math.abs(Number(e.target.value) || 0) } }),
            }),
            el('input', {
              type: 'number',
              className: 'studio-input sb-stroke-num font-mono-num',
              step: '0.05',
              value: String(cfg.measurement.toleranceMinus ?? 0.1),
              onChange: (e) => onUpdateConfig?.({ measurement: { ...cfg.measurement, toleranceMinus: Math.abs(Number(e.target.value) || 0) } }),
            }),
          ]),
        ])
      );
    }

    wrap.appendChild(pop);
  }

  return wrap;
}
