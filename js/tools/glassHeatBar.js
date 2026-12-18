import { el } from '../core/dom.js';
import {
  GLASS_MAX_TEMP_C,
  GLASS_MIN_TEMP_C,
  GLASS_THERMAL_PRESETS,
  canObjectUseLiquidGlass,
  computeGlassThermalState,
  normalizeLiquidGlassConfig,
} from '../geometry/liquidGlassEngine.js';
import { icon } from '../ui/icons.js';

/**
 * Contextual Glass Heating Tool Bar (0 °C – 3000 °C)
 * Desktop top strip + Mobile thumb-zone strip.
 */
export function buildGlassHeatContextBar(ctx) {
  const {
    doc,
    activeTool,
    selectedIds = [],
    glassHeatConfig = {},
    isMobile,
    onUpdateGlassHeatConfig,
    onApplyHeatToSelection,
    onResetGlassThermalSelection,
    onOpenSheet,
  } = ctx;

  if (activeTool !== 'glassHeat' || !doc) return null;

  const mode = glassHeatConfig.mode === 'cool' ? 'cool' : 'heat';
  const applyScope = glassHeatConfig.applyScope === 'whole' ? 'whole' : 'zone';
  const targetTemp = Math.max(
    GLASS_MIN_TEMP_C,
    Math.min(GLASS_MAX_TEMP_C, Math.round(Number(glassHeatConfig.targetTemperature ?? 1450)))
  );
  const brushRadius = Math.max(16, Math.min(240, Math.round(Number(glassHeatConfig.brushRadius ?? 68))));
  const autoEnable = glassHeatConfig.autoEnableGlass !== false;

  const thermal = computeGlassThermalState(mode === 'cool' ? 20 : targetTemp);

  const selectableTargets = (selectedIds || [])
    .map((id) => doc.objects?.[id])
    .filter((o) => o && canObjectUseLiquidGlass(o));
  const primaryGlass = selectableTargets.find((o) => o.liquidGlass?.enabled) || null;
  const primaryTemp = primaryGlass
    ? Math.round(normalizeLiquidGlassConfig(primaryGlass.liquidGlass).temperature ?? 20)
    : null;

  const bar = el('div', {
    className: isMobile ? 'node-ctx-bar mobile-thumb' : 'node-ctx-bar desktop-top',
    'data-glass-heat-bar': 'true',
  });

  // 1. Heat / Cool mode toggles
  bar.appendChild(
    el(
      'button',
      {
        className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
        'data-heat-mode': 'heat',
        'data-active': String(mode === 'heat'),
        title: 'Maçarico Térmico: aquece o vidro até a temperatura alvo (0 a 3000 °C)',
        onClick: () => onUpdateGlassHeatConfig?.({ mode: 'heat' }),
      },
      [icon('glassHeat', 15), el('span', {}, 'Aquecer')]
    )
  );

  bar.appendChild(
    el(
      'button',
      {
        className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
        'data-heat-mode': 'cool',
        'data-active': String(mode === 'cool'),
        title: 'Resfriar / Recozer o vidro de volta para 20 °C',
        onClick: () => onUpdateGlassHeatConfig?.({ mode: 'cool' }),
      },
      [icon('snowCool', 15), el('span', {}, 'Resfriar')]
    )
  );

  bar.appendChild(el('span', { className: 'node-ctx-sep' }));

  // 2. Scope toggle: Zone brush vs Whole object
  bar.appendChild(
    el(
      'button',
      {
        className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
        'data-heat-scope': 'zone',
        'data-active': String(applyScope === 'zone'),
        title: 'Aquecer apenas a região onde o pincel térmico passar',
        onClick: () => onUpdateGlassHeatConfig?.({ applyScope: 'zone' }),
      },
      [el('span', {}, isMobile ? 'Zona' : 'Pincel Local')]
    )
  );

  bar.appendChild(
    el(
      'button',
      {
        className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
        'data-heat-scope': 'whole',
        'data-active': String(applyScope === 'whole'),
        title: 'Aquecer o objeto inteiro uniformemente ao clicar/arrastar',
        onClick: () => onUpdateGlassHeatConfig?.({ applyScope: 'whole' }),
      },
      [el('span', {}, isMobile ? 'Inteiro' : 'Objeto Inteiro')]
    )
  );

  bar.appendChild(el('span', { className: 'node-ctx-sep' }));

  // 3. Temperature Slider (0 °C .. 3000 °C) + numeric readout + phase badge
  const tempBadge = el(
    'span',
    {
      className: 'font-mono-num',
      style: {
        fontSize: '11px',
        fontWeight: '700',
        color: thermal.tempC >= 525 ? thermal.coreHex : 'var(--text-primary)',
        minWidth: '58px',
        textAlign: 'right',
      },
    },
    `${targetTemp} °C`
  );

  const phaseSpan = !isMobile
    ? el(
        'span',
        {
          style: {
            fontSize: '10px',
            fontWeight: '600',
            color: thermal.badgeColor,
            padding: '1px 6px',
            borderRadius: '5px',
            background: 'rgba(15, 23, 42, 0.55)',
            border: `1px solid ${thermal.badgeColor}`,
            whiteSpace: 'nowrap',
          },
        },
        thermal.phaseLabel
      )
    : null;

  const tempRange = el('input', {
    type: 'range',
    min: String(GLASS_MIN_TEMP_C),
    max: String(GLASS_MAX_TEMP_C),
    step: '10',
    value: String(targetTemp),
    'data-heat-ctrl': 'targetTemperature',
    title: 'Temperatura alvo do vidro (0 °C a 3000 °C)',
    style: {
      width: isMobile ? '84px' : '118px',
      accentColor: thermal.tempC >= 525 ? thermal.coreHex : 'var(--accent-primary)',
      cursor: 'pointer',
    },
    onInput: (e) => {
      const val = Number(e.target.value);
      const nextSt = computeGlassThermalState(val);
      tempBadge.textContent = `${val} °C`;
      tempBadge.style.color = val >= 525 ? nextSt.coreHex : 'var(--text-primary)';
      if (phaseSpan) {
        phaseSpan.textContent = nextSt.phaseLabel;
        phaseSpan.style.color = nextSt.badgeColor;
        phaseSpan.style.borderColor = nextSt.badgeColor;
      }
      onUpdateGlassHeatConfig?.({ targetTemperature: val, mode: 'heat' }, false);
    },
    onChange: (e) => {
      onUpdateGlassHeatConfig?.({ targetTemperature: Number(e.target.value), mode: 'heat' }, true);
    },
  });

  bar.appendChild(
    el(
      'label',
      {
        style: {
          display: 'inline-flex',
          alignItems: 'center',
          gap: '6px',
          padding: '2px 8px',
          borderRadius: '7px',
          background: 'var(--bg-input)',
          border: '1px solid var(--border-subtle)',
          fontSize: '11px',
          color: 'var(--text-secondary)',
          flexShrink: '0',
        },
      },
      [
        el('span', {
          style: {
            width: '9px',
            height: '9px',
            borderRadius: '50%',
            background: thermal.coreHex,
            boxShadow: thermal.glowIntensity > 0.1 ? `0 0 8px ${thermal.coreHex}` : 'none',
            flexShrink: '0',
          },
        }),
        tempRange,
        tempBadge,
        phaseSpan,
      ].filter(Boolean)
    )
  );

  // 4. Thermal Quick Stage Presets (desktop)
  if (!isMobile) {
    const presetSel = el(
      'select',
      {
        className: 'node-ctx-btn',
        'data-heat-ctrl': 'tempPreset',
        title: 'Predefinições físicas de temperatura (0–3000 °C)',
        style: { maxWidth: '130px', cursor: 'pointer' },
        onChange: (e) => {
          const val = Number(e.target.value);
          if (Number.isFinite(val)) {
            onUpdateGlassHeatConfig?.({ targetTemperature: val, mode: val <= 20 ? 'cool' : 'heat' }, true);
          }
          presetSel.value = '';
        },
      },
      [
        el('option', { value: '' }, 'Escala °C ▾'),
        ...GLASS_THERMAL_PRESETS.map((p) =>
          el('option', { value: String(p.tempC) }, `${p.label} (${p.tempC} °C)`)
        ),
      ]
    );
    presetSel.value = '';
    bar.appendChild(presetSel);
  }

  // 5. Brush radius slider (when zone mode)
  if (!isMobile && applyScope === 'zone') {
    const radSpan = el(
      'span',
      {
        className: 'font-mono-num',
        style: { fontSize: '11px', color: 'var(--text-primary)', minWidth: '38px', textAlign: 'right' },
      },
      `${brushRadius} px`
    );
    const radRange = el('input', {
      type: 'range',
      min: '16',
      max: '240',
      step: '4',
      value: String(brushRadius),
      'data-heat-ctrl': 'brushRadius',
      title: 'Raio do maçarico térmico',
      style: { width: '64px', accentColor: 'var(--accent-primary)', cursor: 'pointer' },
      onInput: (e) => {
        const val = Number(e.target.value);
        radSpan.textContent = `${val} px`;
        onUpdateGlassHeatConfig?.({ brushRadius: val }, false);
      },
      onChange: (e) => {
        onUpdateGlassHeatConfig?.({ brushRadius: Number(e.target.value) }, true);
      },
    });
    bar.appendChild(
      el(
        'label',
        {
          style: {
            display: 'inline-flex',
            alignItems: 'center',
            gap: '5px',
            padding: '2px 7px',
            borderRadius: '7px',
            background: 'var(--bg-input)',
            border: '1px solid var(--border-subtle)',
            fontSize: '11px',
            color: 'var(--text-secondary)',
            flexShrink: '0',
          },
        },
        [el('span', {}, 'Raio'), radRange, radSpan]
      )
    );
  }

  // 6. Auto-enable glass toggle on click
  if (!isMobile) {
    bar.appendChild(
      el(
        'button',
        {
          className: 'node-ctx-btn',
          'data-heat-ctrl': 'autoEnable',
          'data-active': String(autoEnable),
          title: 'Converter automaticamente formas comuns em Liquid Glass ao aquecer',
          onClick: () => onUpdateGlassHeatConfig?.({ autoEnableGlass: !autoEnable }, true),
        },
        [el('span', {}, 'Auto-Vidro')]
      )
    );
  }

  // 7. Quick Apply / Cool on selected objects
  if (selectableTargets.length > 0) {
    bar.appendChild(el('span', { className: 'node-ctx-sep' }));
    bar.appendChild(
      el(
        'button',
        {
          className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
          'data-heat-action': 'applySelection',
          'data-active': 'true',
          title: `Aplicar ${targetTemp} °C nos objetos selecionados`,
          onClick: () => onApplyHeatToSelection?.(targetTemp),
        },
        [
          icon('glassHeat', 14),
          el('span', {}, primaryTemp !== null ? `Aplicar ${targetTemp}°C (${primaryTemp}°C)` : `Aplicar ${targetTemp}°C`),
        ]
      )
    );
    bar.appendChild(
      el(
        'button',
        {
          className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
          'data-heat-action': 'resetSelection',
          title: 'Resfriar objetos selecionados para 20 °C e limpar zonas térmicas',
          onClick: () => onResetGlassThermalSelection?.(),
        },
        [icon('snowCool', 14), el('span', {}, '20°C')]
      )
    );
  } else if (!isMobile) {
    bar.appendChild(
      el(
        'span',
        {
          style: {
            fontSize: '11px',
            color: 'var(--text-muted)',
            padding: '0 6px',
            whiteSpace: 'nowrap',
          },
        },
        'Clique ou arraste sobre qualquer vidro/forma para aquecer'
      )
    );
  }

  if (isMobile) {
    bar.appendChild(
      el(
        'button',
        {
          className: 'node-ctx-btn touch-target',
          title: 'Propriedades Térmicas do Vidro',
          onClick: () => onOpenSheet?.('propriedades'),
        },
        [icon('sliders', 15), el('span', {}, 'Vidro')]
      )
    );
  }

  return bar;
}
