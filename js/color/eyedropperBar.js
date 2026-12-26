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

const CAPTURE_SHORT_LABELS = {
  visible: 'Visível',
  pixel: '1×1',
  average: 'Média',
  area: 'Área',
  object: 'Objeto',
};

const TARGET_SHORT_LABELS = {
  fill: 'Preench.',
  stroke: 'Contorno',
  richText: 'Texto',
  gradientStop: 'Gradiente',
};

export function buildEyedropperContextBar(ctx) {
  const {
    activeTool,
    eyedropperConfig,
    lastSample,
    hasSelection = false,
    hexIncludeHash = true,
    isMobile = false,
    onUpdateEyedropperConfig,
    onApplySampleProp,
    onCopyHex,
    onSwapFillStroke,
    onOpenColorPicker,
    onExitEyedropper,
  } = ctx;

  if (activeTool !== 'eyedropper') return null;

  const cfg = eyedropperConfig || {
    captureMode: 'visible',
    sampleSize: 5,
    loupeZoom: 8,
    smartProperty: 'auto',
    applyTarget: 'fill',
  };

  const curMode = cfg.captureMode || 'visible';
  const curTarget = cfg.applyTarget || 'fill';
  const curZoom = cfg.loupeZoom || 8;
  const curSampleSize = cfg.sampleSize || 5;

  const bar = el('div', {
    className: isMobile
      ? 'node-ctx-bar mobile-thumb-bar eyedropper-studio-bar is-mobile'
      : 'node-ctx-bar eyedropper-studio-bar',
    role: 'toolbar',
    'aria-label': 'Controles do Conta-Gotas',
  });

  // ── 1. Live Sample Swatch Capsule (Color preview + HEX + RGB + Copy + Status) ──
  const hasRgba = Boolean(lastSample?.rgba);
  const rgba = hasRgba ? lastSample.rgba : { r: 139, g: 92, b: 246, a: 1 };
  const alphaVal = rgba.a ?? 1;
  const hexDisplay = formatHex(rgba, {
    includeHash: hexIncludeHash,
    includeAlpha: alphaVal < 0.999,
  });
  const rgbText = alphaVal < 0.999
    ? `RGBA ${rgba.r},${rgba.g},${rgba.b} · ${Math.round(alphaVal * 100)}%`
    : `RGB ${rgba.r}, ${rgba.g}, ${rgba.b}`;
  const coordText = lastSample?.worldPt
    ? `${Math.round(lastSample.worldPt.x)}, ${Math.round(lastSample.worldPt.y)}`
    : null;

  const sampleCapsule = el('div', { className: 'ed-top-row' }, [
    el(
      'button',
      {
        type: 'button',
        className: 'ed-swatch-capsule',
        'data-has-sample': String(hasRgba),
        title: hasRgba
          ? `Copiar ${hexDisplay} (${lastSample.sourceLabel || 'Amostra'}${coordText ? ` · ${coordText}` : ''})`
          : 'Toque ou clique no canvas para capturar uma cor',
        onClick: () => {
          if (hasRgba) onCopyHex?.(hexDisplay);
        },
      },
      [
        el('span', { className: 'ed-swatch-checker' }, [
          el('span', {
            className: 'ed-swatch-fill',
            style: { background: hasRgba ? `rgba(${rgba.r}, ${rgba.g}, ${rgba.b}, ${alphaVal})` : 'transparent' },
          }),
        ]),
        el('span', { className: 'ed-swatch-text' }, [
          el('span', { className: 'ed-swatch-hex font-mono-num' }, hasRgba ? hexDisplay : 'Capturar cor'),
          el(
            'span',
            { className: 'ed-swatch-meta font-mono-num' },
            hasRgba ? `${rgbText}${coordText ? ` · ${coordText}` : ''}` : 'Clique ou arraste no canvas'
          ),
        ]),
        hasRgba ? el('span', { className: 'ed-copy-icon' }, icon('copy', 12)) : null,
      ].filter(Boolean)
    ),
    el(
      'span',
      {
        className: 'ed-live-badge',
        'data-active': String(hasSelection),
        title: hasSelection
          ? 'Arraste para pré-visualizar na lupa e solte sobre a cor para aplicar'
          : 'Selecione um objeto para aplicar a cor ao soltar',
      },
      [
        el('span', { className: 'ed-live-dot' }),
        el('span', { className: 'ed-live-label' }, hasSelection ? 'Ao soltar' : 'Sem seleção'),
      ]
    ),
    el('div', { className: 'ed-top-actions' }, [
      el(
        'button',
        {
          type: 'button',
          className: 'ed-icon-btn ed-picker-btn',
          title: 'Abrir Seletor Avançado de Cores',
          onClick: () => onOpenColorPicker?.(),
        },
        [icon('palette', 14), el('span', { className: 'ed-btn-label' }, 'Seletor')]
      ),
      onExitEyedropper
        ? el(
            'button',
            {
              type: 'button',
              className: 'ed-icon-btn ed-close-btn',
              title: 'Sair do Conta-Gotas (Esc)',
              'aria-label': 'Fechar Conta-Gotas',
              onClick: () => onExitEyedropper(),
            },
            icon('close', 14)
          )
        : null,
    ].filter(Boolean)),
  ]);

  bar.appendChild(sampleCapsule);

  // ── 2. Adaptive Controls Strip (Segmented pills that wrap/scroll cleanly) ──
  const controlsRow = el('div', { className: 'ed-controls-row' });

  // Capture mode segmented group
  const modeGroup = el(
    'div',
    { className: 'ed-seg-group', role: 'group', 'aria-label': 'Modo de captura' },
    EYEDROPPER_CAPTURE_MODES.map((m) =>
      el(
        'button',
        {
          type: 'button',
          className: 'ed-seg-btn',
          'data-active': String(curMode === m.id),
          title: m.label,
          onClick: () => onUpdateEyedropperConfig?.({ captureMode: m.id }),
        },
        CAPTURE_SHORT_LABELS[m.id] || m.label
      )
    )
  );
  controlsRow.appendChild(modeGroup);

  // Average sample size pills (only when mode === 'average')
  if (curMode === 'average') {
    controlsRow.appendChild(
      el(
        'div',
        { className: 'ed-seg-group ed-size-group', role: 'group', 'aria-label': 'Tamanho da amostra' },
        EYEDROPPER_SAMPLE_SIZES.map((n) =>
          el(
            'button',
            {
              type: 'button',
              className: 'ed-seg-btn font-mono-num',
              'data-active': String(curSampleSize === n),
              title: `Média ${n}×${n} px`,
              onClick: () => onUpdateEyedropperConfig?.({ sampleSize: n }),
            },
            `${n}×`
          )
        )
      )
    );
  }

  // Apply target segmented group
  const targetGroup = el(
    'div',
    { className: 'ed-seg-group', role: 'group', 'aria-label': 'Onde aplicar a cor' },
    EYEDROPPER_APPLY_TARGETS.map((t) =>
      el(
        'button',
        {
          type: 'button',
          className: 'ed-seg-btn',
          'data-active': String(curTarget === t.id),
          title: `Aplicar cor em: ${t.label}`,
          onClick: () => onUpdateEyedropperConfig?.({ applyTarget: t.id }),
        },
        TARGET_SHORT_LABELS[t.id] || t.label
      )
    )
  );
  controlsRow.appendChild(targetGroup);

  // Loupe Zoom cycle pill
  controlsRow.appendChild(
    el(
      'button',
      {
        type: 'button',
        className: 'ed-chip-btn font-mono-num',
        title: 'Alternar zoom da lupa de precisão',
        onClick: () => {
          const idx = EYEDROPPER_LOUPE_ZOOMS.indexOf(curZoom);
          const nextZoom = EYEDROPPER_LOUPE_ZOOMS[(idx + 1) % EYEDROPPER_LOUPE_ZOOMS.length];
          onUpdateEyedropperConfig?.({ loupeZoom: nextZoom });
        },
      },
      [icon('zoom', 13), `${curZoom}×`]
    )
  );

  // Smart property select pill
  const smartSel = el(
    'select',
    {
      className: 'studio-input ed-select',
      title: 'Propriedade de captura inteligente',
      onChange: (e) => onUpdateEyedropperConfig?.({ smartProperty: e.target.value }),
    },
    EYEDROPPER_SMART_PROPS.map((p) => el('option', { value: p.id }, `Cap: ${p.label}`))
  );
  smartSel.value = cfg.smartProperty || 'auto';
  controlsRow.appendChild(smartSel);

  // Swap fill <-> stroke
  controlsRow.appendChild(
    el(
      'button',
      {
        type: 'button',
        className: 'ed-chip-btn',
        title: 'Inverter Preenchimento e Contorno da seleção',
        onClick: () => onSwapFillStroke?.(),
      },
      [icon('swap', 13), isMobile ? '' : 'Inverter'].filter(Boolean)
    )
  );

  // Contextual multi-property chips from the sampled vector object
  if (hasRgba && Array.isArray(lastSample.vectorProperties) && lastSample.vectorProperties.length > 1) {
    const propsWrap = el('div', { className: 'ed-props-chips' });
    lastSample.vectorProperties.slice(0, 4).forEach((prop) => {
      const pr = prop.rgba;
      propsWrap.appendChild(
        el(
          'button',
          {
            type: 'button',
            className: 'ed-chip-btn ed-prop-chip',
            title: `Aplicar ${prop.label} (${formatHex(pr, { includeHash: true })})`,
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
    controlsRow.appendChild(propsWrap);
  }

  bar.appendChild(controlsRow);
  return bar;
}
