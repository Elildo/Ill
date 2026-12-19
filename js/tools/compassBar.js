import { el } from '../core/dom.js';
import {
  COMPASS_ANGLE_SNAPS,
  COMPASS_MODES,
  COMPASS_UNITS,
  normalizeCompassConfig,
} from '../geometry/compassEngine.js';
import { icon } from '../ui/icons.js';

let popoverOpen = false;

/**
 * Contextual toolbar for the Professional Drafting Compass tool
 * (Desktop top strip + Mobile thumb-zone strip).
 */
export function buildCompassContextBar(ctx) {
  const {
    activeTool,
    compassConfig,
    isMobile,
    onCompassConfigChange,
    onCommitCompassDraft,
    onSwapCompassLegs,
    onCenterCompass,
  } = ctx;

  if (activeTool !== 'compass') return null;

  const cfg = normalizeCompassConfig(compassConfig);

  const bar = el('div', {
    className: isMobile ? 'node-ctx-bar mobile-thumb' : 'node-ctx-bar desktop-top',
    'data-compass-bar': 'true',
    style: { position: 'relative' },
  });

  const patch = (partial) => {
    onCompassConfigChange?.(normalizeCompassConfig({ ...cfg, ...partial, initialized: true }));
  };

  // Mode selector
  const modeSel = el(
    'select',
    {
      className: 'node-ctx-btn',
      title: 'Modo de traçado do compasso',
      style: { maxWidth: isMobile ? '104px' : '128px', cursor: 'pointer' },
      onChange: (e) => patch({ mode: e.target.value }),
    },
    COMPASS_MODES.map((m) => {
      const opt = el('option', { value: m.id, title: m.desc }, isMobile ? m.shortLabel : m.label);
      if (cfg.mode === m.id) opt.selected = true;
      return opt;
    })
  );
  bar.appendChild(modeSel);

  // Radius numeric input (always accessible)
  const unitFactor = (COMPASS_UNITS.find((u) => u.id === cfg.unit) || COMPASS_UNITS[0]).factor;
  const rDisplay = Number((cfg.radius * unitFactor).toFixed(cfg.unit === 'cm' ? 2 : 1));
  const rInput = el('input', {
    type: 'number',
    className: 'studio-input font-mono-num',
    value: String(rDisplay),
    step: cfg.unit === 'cm' ? '0.1' : '1',
    min: '1',
    disabled: Boolean(cfg.pinned),
    title: cfg.pinned ? 'Compasso fixado — desafixe para alterar o raio' : `Raio (${cfg.unit})`,
    style: { width: isMobile ? '54px' : '64px', height: '28px', padding: '0 6px', fontSize: '11.5px', opacity: cfg.pinned ? '0.55' : '1' },
    onChange: (e) => {
      const v = Number(e.target.value);
      if (Number.isFinite(v) && v > 0) patch({ radius: v / unitFactor });
    },
  });
  bar.appendChild(
    el('label', { style: { display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '11px', color: 'var(--text-secondary)' } }, [
      el('span', {}, 'r'),
      rInput,
      el('span', { style: { fontSize: '10px', opacity: '0.75' } }, cfg.unit),
    ])
  );

  // Start & sweep angle quick inputs on desktop
  if (!isMobile && cfg.mode !== 'circle') {
    const startInput = el('input', {
      type: 'number',
      className: 'studio-input font-mono-num',
      value: String(Math.round(cfg.startAngle)),
      step: '5',
      title: 'Ângulo inicial (°)',
      style: { width: '50px', height: '28px', padding: '0 5px', fontSize: '11.5px' },
      onChange: (e) => patch({ startAngle: Number(e.target.value) || 0 }),
    });
    const sweepInput = el('input', {
      type: 'number',
      className: 'studio-input font-mono-num',
      value: String(Math.round(cfg.sweepAngle)),
      min: '1',
      max: '360',
      step: '5',
      title: 'Abertura / Varredura (°)',
      style: { width: '50px', height: '28px', padding: '0 5px', fontSize: '11.5px' },
      onChange: (e) => patch({ sweepAngle: Number(e.target.value) || 90 }),
    });
    bar.appendChild(
      el('label', { style: { display: 'inline-flex', alignItems: 'center', gap: '3px', fontSize: '11px', color: 'var(--text-secondary)' } }, [
        el('span', {}, 'θ₀'),
        startInput,
      ])
    );
    bar.appendChild(
      el('label', { style: { display: 'inline-flex', alignItems: 'center', gap: '3px', fontSize: '11px', color: 'var(--text-secondary)' } }, [
        el('span', {}, 'Δ'),
        sweepInput,
      ])
    );
  }

  bar.appendChild(el('span', { className: 'node-ctx-sep' }));

  // Primary action: stamp/draw the current compass arc/circle/sector/ticks immediately
  bar.appendChild(
    el(
      'button',
      {
        className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
        'data-active': 'true',
        title: 'Traçar agora na camada ativa (Enter)',
        onClick: () => onCommitCompassDraft?.(),
      },
      [icon('check', 14), el('span', {}, 'Traçar')]
    )
  );

  // Pin / Fixar compass button (locks pivot & radius, keeps visible across tools!)
  bar.appendChild(
    el(
      'button',
      {
        className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
        'data-active': String(Boolean(cfg.pinned)),
        title: cfg.pinned
          ? 'Compasso fixado no canvas (pivô e raio travados, visível mesmo em outras ferramentas). Clique para desafixar.'
          : 'Fixar compasso no canvas (trava pivô e raio e mantém visível ao trocar de ferramenta)',
        style: cfg.pinned
          ? { color: '#FDE68A', borderColor: 'rgba(245, 158, 11, 0.7)', background: 'rgba(245, 158, 11, 0.16)' }
          : undefined,
        onClick: () => patch({ pinned: !cfg.pinned }),
      },
      [icon('pin', 14), el('span', {}, cfg.pinned ? 'Fixado' : 'Fixar')]
    )
  );

  // Swap needle pivot & lead tip (classic drafting construction move!)
  bar.appendChild(
    el(
      'button',
      {
        className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
        disabled: Boolean(cfg.pinned),
        title: cfg.pinned
          ? 'Compasso fixado — desafixe para trocar as pontas'
          : 'Inverter pontas (mover pivô para a ponta do grafite mantendo o raio)',
        style: cfg.pinned ? { opacity: '0.45', cursor: 'not-allowed' } : undefined,
        onClick: () => onSwapCompassLegs?.(),
      },
      [icon('rotateCw', 14), el('span', {}, isMobile ? 'Inverter' : 'Trocar Pontas')]
    )
  );

  // Drag behavior toggle (Sweep draws arc vs Adjust repositions radius/angle)
  if (!isMobile) {
    bar.appendChild(
      el(
        'button',
        {
          className: 'node-ctx-btn',
          'data-active': String(cfg.dragAction === 'sweep'),
          title: 'Alternar ação ao arrastar a ponta do grafite: Traçar arco ou Ajustar abertura',
          onClick: () => patch({ dragAction: cfg.dragAction === 'sweep' ? 'adjust' : 'sweep' }),
        },
        [icon('compass', 14), el('span', {}, cfg.dragAction === 'sweep' ? 'Arrastar: Traçar' : 'Arrastar: Ajustar')]
      )
    );
  }

  // Angle snap selector
  const snapSel = el(
    'select',
    {
      className: 'node-ctx-btn',
      title: 'Snap angular (ou segure Shift para 15°)',
      style: { maxWidth: '72px', cursor: 'pointer' },
      onChange: (e) => patch({ angleSnapStep: Number(e.target.value) || 0 }),
    },
    COMPASS_ANGLE_SNAPS.map((s) => {
      const opt = el('option', { value: String(s.value) }, s.value === 0 ? 'Livre' : `∠${s.label}`);
      if (cfg.angleSnapStep === s.value) opt.selected = true;
      return opt;
    })
  );
  bar.appendChild(snapSel);

  // Protractor toggle
  bar.appendChild(
    el(
      'button',
      {
        className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
        'data-active': String(cfg.showProtractor),
        title: 'Mostrar/ocultar transferidor 360°',
        onClick: () => patch({ showProtractor: !cfg.showProtractor }),
      },
      [icon('arc', 14), el('span', {}, isMobile ? '°' : 'Transferidor')]
    )
  );

  // Advanced options popover button
  bar.appendChild(
    el(
      'button',
      {
        className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
        'data-active': String(popoverOpen),
        title: 'Opções de traço, concêntricos, divisor e unidades',
        onClick: () => {
          popoverOpen = !popoverOpen;
          onCompassConfigChange?.(cfg);
        },
      },
      [icon('sliders', 14), el('span', {}, isMobile ? '' : 'Opções')]
    )
  );

  if (popoverOpen) {
    const pop = el('div', {
      className: 'studio-card',
      style: {
        position: 'absolute',
        [isMobile ? 'bottom' : 'top']: 'calc(100% + 8px)',
        right: '0',
        zIndex: '60',
        width: isMobile ? 'min(308px, 92vw)' : '316px',
        padding: '12px',
        borderRadius: '10px',
        display: 'flex',
        flexDirection: 'column',
        gap: '10px',
        boxShadow: '0 12px 32px rgba(2, 6, 23, 0.55)',
      },
      onPointerDown: (e) => e.stopPropagation(),
      onClick: (e) => e.stopPropagation(),
    });

    const row = (label, ctrl) =>
      el('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', fontSize: '11.5px', color: 'var(--text-secondary)' } }, [
        el('span', {}, label),
        ctrl,
      ]);

    // Stroke color + width
    pop.appendChild(row('Cor e espessura', el('div', { style: { display: 'flex', alignItems: 'center', gap: '6px' } }, [
      el('input', {
        type: 'color',
        value: cfg.strokeColor,
        style: { width: '28px', height: '26px', border: 'none', background: 'transparent', cursor: 'pointer' },
        onChange: (e) => patch({ strokeColor: e.target.value }),
      }),
      el('input', {
        type: 'number',
        className: 'studio-input font-mono-num',
        value: String(cfg.strokeWidth),
        min: '0.25',
        max: '64',
        step: '0.5',
        style: { width: '58px', height: '26px' },
        onChange: (e) => patch({ strokeWidth: Number(e.target.value) || 2 }),
      }),
      el('span', { style: { fontSize: '10px' } }, 'px'),
    ])));

    // Dash style + Unit
    const dashSel = el('select', {
      className: 'studio-input',
      style: { height: '26px', width: '106px' },
      onChange: (e) => patch({ dashStyle: e.target.value }),
    }, [
      ['solid', 'Contínuo'],
      ['dashed', 'Tracejado'],
      ['dotted', 'Pontilhado'],
    ].map(([val, lbl]) => {
      const o = el('option', { value: val }, lbl);
      if (cfg.dashStyle === val) o.selected = true;
      return o;
    }));
    pop.appendChild(row('Estilo do traço', dashSel));

    const unitSel = el('select', {
      className: 'studio-input',
      style: { height: '26px', width: '80px' },
      onChange: (e) => patch({ unit: e.target.value }),
    }, COMPASS_UNITS.map((u) => {
      const o = el('option', { value: u.id }, u.label);
      if (cfg.unit === u.id) o.selected = true;
      return o;
    }));
    pop.appendChild(row('Unidade de medida', unitSel));

    // Mode-specific controls
    if (cfg.mode === 'concentric') {
      pop.appendChild(row('Quantidade de arcos', el('input', {
        type: 'number',
        className: 'studio-input font-mono-num',
        value: String(cfg.concentricCount),
        min: '2',
        max: '24',
        style: { width: '68px', height: '26px' },
        onChange: (e) => patch({ concentricCount: Number(e.target.value) || 3 }),
      })));
      pop.appendChild(row('Espaçamento (px)', el('input', {
        type: 'number',
        className: 'studio-input font-mono-num',
        value: String(Math.round(cfg.concentricStep)),
        min: '2',
        max: '800',
        style: { width: '68px', height: '26px' },
        onChange: (e) => patch({ concentricStep: Number(e.target.value) || 28 }),
      })));
    }

    if (cfg.mode === 'ticks') {
      pop.appendChild(row('Nº de divisões', el('input', {
        type: 'number',
        className: 'studio-input font-mono-num',
        value: String(cfg.divisionsCount),
        min: '2',
        max: '120',
        style: { width: '68px', height: '26px' },
        onChange: (e) => patch({ divisionsCount: Number(e.target.value) || 12 }),
      })));
      pop.appendChild(row('Comprimento (px)', el('input', {
        type: 'number',
        className: 'studio-input font-mono-num',
        value: String(Math.round(cfg.tickLength)),
        min: '2',
        max: '200',
        style: { width: '68px', height: '26px' },
        onChange: (e) => patch({ tickLength: Number(e.target.value) || 14 }),
      })));
      const alignSel = el('select', {
        className: 'studio-input',
        style: { height: '26px', width: '108px' },
        onChange: (e) => patch({ tickAlign: e.target.value }),
      }, [
        ['cross', 'Cruzar linha'],
        ['in', 'Para dentro'],
        ['out', 'Para fora'],
      ].map(([v, l]) => {
        const o = el('option', { value: v }, l);
        if (cfg.tickAlign === v) o.selected = true;
        return o;
      }));
      pop.appendChild(row('Alinhamento', alignSel));
    }

    if (cfg.mode === 'circle' || cfg.mode === 'sector' || cfg.mode === 'chord') {
      pop.appendChild(row('Preenchimento', el('div', { style: { display: 'flex', alignItems: 'center', gap: '6px' } }, [
        el('input', {
          type: 'checkbox',
          checked: cfg.enableSectorFill,
          onChange: (e) => patch({ enableSectorFill: e.target.checked }),
        }),
        el('input', {
          type: 'color',
          value: cfg.fillSectorColor,
          style: { width: '26px', height: '24px', border: 'none', background: 'transparent' },
          onChange: (e) => patch({ fillSectorColor: e.target.value, enableSectorFill: true }),
        }),
      ])));
    }

    // Toggles
    const makeToggle = (label, checked, onChange) =>
      el('label', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: '11.5px', color: 'var(--text-secondary)', cursor: 'pointer' } }, [
        el('span', {}, label),
        el('input', { type: 'checkbox', checked, onChange: (e) => onChange(e.target.checked) }),
      ]);

    pop.appendChild(makeToggle('Sentido horário', cfg.clockwise, (v) => patch({ clockwise: v })));
    pop.appendChild(makeToggle('Mostrar guias e ângulos', cfg.showGuides, (v) => patch({ showGuides: v })));
    pop.appendChild(makeToggle('Marcar centro no traço', cfg.drawCenterMark, (v) => patch({ drawCenterMark: v })));
    pop.appendChild(makeToggle('Manter compasso após traçar', cfg.keepAfterDraw, (v) => patch({ keepAfterDraw: v })));

    pop.appendChild(el('div', { style: { display: 'flex', gap: '6px', marginTop: '2px' } }, [
      el('button', {
        className: 'studio-btn',
        disabled: Boolean(cfg.pinned),
        title: cfg.pinned ? 'Compasso fixado — desafixe para centralizar' : 'Centralizar na prancheta ativa',
        style: { flex: '1', justifyContent: 'center', fontSize: '11px', opacity: cfg.pinned ? '0.45' : '1' },
        onClick: () => onCenterCompass?.(),
      }, 'Centralizar'),
      el('button', {
        className: 'studio-btn primary',
        style: { flex: '1', justifyContent: 'center', fontSize: '11px' },
        onClick: () => {
          popoverOpen = false;
          onCompassConfigChange?.(cfg);
        },
      }, 'Concluir'),
    ]));

    bar.appendChild(pop);
  }

  return bar;
}
