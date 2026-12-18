import { el } from '../core/dom.js';
import {
  EYEDROPPER_APPLY_TARGETS,
  EYEDROPPER_CAPTURE_MODES,
  EYEDROPPER_LOUPE_ZOOMS,
  EYEDROPPER_SAMPLE_SIZES,
  EYEDROPPER_SMART_PROPS,
} from '../tools/toolManager.js';
import { icon } from '../ui/icons.js';
import { formatHex } from './colorEngine.js';

export function buildEyedropperContextBar(ctx) {
  const {
    activeTool,
    eyedropperConfig,
    lastSample,
    hexIncludeHash = true,
    isMobile = false,
    onUpdateEyedropperConfig,
    onApplySampleProp,
    onCopyHex,
    onSwapFillStroke,
    onOpenColorPicker,
  } = ctx;

  if (activeTool !== 'eyedropper') return null;

  const cfg = eyedropperConfig || {
    captureMode: 'visible',
    sampleSize: 5,
    loupeZoom: 8,
    smartProperty: 'auto',
    applyTarget: 'fill',
  };

  const bar = el('div', {
    className: isMobile ? 'node-ctx-bar mobile-thumb-bar color-ctx-bar' : 'node-ctx-bar color-ctx-bar',
  });

  // 1. Capture Mode
  const modeSel = el(
    'select',
    {
      className: 'studio-input node-ctx-select',
      title: 'Modo de captura do Conta-Gotas',
      onChange: (e) => onUpdateEyedropperConfig?.({ captureMode: e.target.value }),
    },
    EYEDROPPER_CAPTURE_MODES.map((m) => el('option', { value: m.id }, m.label))
  );
  modeSel.value = cfg.captureMode || 'visible';
  bar.appendChild(modeSel);

  // 2. Sample Size (for average mode)
  if (cfg.captureMode === 'average') {
    const sizeSel = el(
      'select',
      {
        className: 'studio-input node-ctx-select',
        style: { maxWidth: '78px' },
        title: 'Tamanho da amostra média',
        onChange: (e) => onUpdateEyedropperConfig?.({ sampleSize: Number(e.target.value) }),
      },
      EYEDROPPER_SAMPLE_SIZES.map((n) => el('option', { value: String(n) }, `${n}×${n}`))
    );
    sizeSel.value = String(cfg.sampleSize || 5);
    bar.appendChild(sizeSel);
  }

  // 3. Loupe Zoom toggle
  const curZoom = cfg.loupeZoom || 8;
  bar.appendChild(
    el(
      'button',
      {
        className: 'node-ctx-btn font-mono-num',
        title: 'Ampliar lupa de precisão',
        onClick: () => {
          const idx = EYEDROPPER_LOUPE_ZOOMS.indexOf(curZoom);
          const nextZoom = EYEDROPPER_LOUPE_ZOOMS[(idx + 1) % EYEDROPPER_LOUPE_ZOOMS.length];
          onUpdateEyedropperConfig?.({ loupeZoom: nextZoom });
        },
      },
      [icon('zoom', 13), `${curZoom}×`]
    )
  );

  // 4. Smart Object Property Mode
  const smartSel = el(
    'select',
    {
      className: 'studio-input node-ctx-select',
      title: 'Captura inteligente de propriedades',
      onChange: (e) => onUpdateEyedropperConfig?.({ smartProperty: e.target.value }),
    },
    EYEDROPPER_SMART_PROPS.map((p) => el('option', { value: p.id }, `Cap: ${p.label}`))
  );
  smartSel.value = cfg.smartProperty || 'auto';
  bar.appendChild(smartSel);

  // 5. Apply Target
  const targetSel = el(
    'select',
    {
      className: 'studio-input node-ctx-select',
      title: 'Onde aplicar a cor capturada na seleção atual',
      onChange: (e) => onUpdateEyedropperConfig?.({ applyTarget: e.target.value }),
    },
    EYEDROPPER_APPLY_TARGETS.map((t) => el('option', { value: t.id }, `Aplicar: ${t.label}`))
  );
  targetSel.value = cfg.applyTarget || 'fill';
  bar.appendChild(targetSel);

  // 6. Swap Fill <-> Stroke
  bar.appendChild(
    el(
      'button',
      {
        className: 'node-ctx-btn',
        title: 'Inverter Preenchimento e Contorno da seleção',
        onClick: () => onSwapFillStroke?.(),
      },
      [icon('swap', 13), isMobile ? '' : 'Inverter']
    )
  );

  // 7. Captured sample preview + HEX + contextual property chips
  if (lastSample?.rgba) {
    const { r, g, b, a } = lastSample.rgba;
    const hexDisplay = formatHex(lastSample.rgba, {
      includeHash: hexIncludeHash,
      includeAlpha: (a ?? 1) < 0.999,
    });
    const coordStr = lastSample.worldPt
      ? ` · X ${lastSample.worldPt.x.toFixed(1)}, Y ${lastSample.worldPt.y.toFixed(1)}`
      : '';
    bar.appendChild(
      el(
        'button',
        {
          className: 'node-ctx-btn color-sample-pill',
          title: `Copiar ${hexDisplay} (${lastSample.sourceLabel || 'Amostra'}${coordStr})`,
          onClick: () => onCopyHex?.(hexDisplay),
        },
        [
          el('span', {
            className: 'color-sample-dot',
            style: { background: `rgba(${r}, ${g}, ${b}, ${a ?? 1})` },
          }),
          el('span', { className: 'font-mono-num' }, hexDisplay),
          !isMobile && lastSample.worldPt
            ? el('span', { className: 'font-mono-num', style: { opacity: '0.72', fontSize: '10.5px' } }, `${Math.round(lastSample.worldPt.x)},${Math.round(lastSample.worldPt.y)}`)
            : null,
          icon('copy', 12),
        ].filter(Boolean)
      )
    );

    // Contextual property chips when object has multiple distinct vector properties
    if (Array.isArray(lastSample.vectorProperties) && lastSample.vectorProperties.length > 1) {
      lastSample.vectorProperties.slice(0, 3).forEach((prop) => {
        const pr = prop.rgba;
        bar.appendChild(
          el(
            'button',
            {
              className: 'node-ctx-btn',
              title: `Aplicar ${prop.label} capturado (${formatHex(pr, { includeHash: true })})`,
              onClick: () => onApplySampleProp?.(prop),
            },
            [
              el('span', {
                className: 'color-sample-dot',
                style: { background: `rgba(${pr.r}, ${pr.g}, ${pr.b}, ${pr.a ?? 1})` },
              }),
              prop.label,
            ]
          )
        );
      });
    }
  }

  // 8. Open Color Picker Panel button
  bar.appendChild(
    el(
      'button',
      {
        className: 'node-ctx-btn',
        style: { marginLeft: 'auto', borderColor: 'var(--accent-primary)', color: 'var(--accent-bright)' },
        title: 'Abrir Seletor Avançado de Cores',
        onClick: () => onOpenColorPicker?.(),
      },
      [icon('palette', 14), 'Seletor']
    )
  );

  return bar;
}
