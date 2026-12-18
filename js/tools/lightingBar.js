import { el } from '../core/dom.js';
import { normalizeLightConfig } from '../core/objectManager.js';
import { LIGHT_LUMINANCE_PRESETS, LIGHT_STUDIO_PRESETS } from '../geometry/lighting2dEngine.js';
import { icon } from '../ui/icons.js';

/**
 * Contextual 2D Lighting Tool Bar (Desktop top strip + Mobile thumb-zone strip)
 */
export function buildLightingContextBar(ctx) {
  const {
    doc,
    activeTool,
    selectedIds = [],
    lightToolConfig = {},
    isMobile,
    onSelectLightId,
    onUpdateLightToolConfig,
    onUpdateSelectedLights,
    onPreviewSelectedLights,
    onConvertSelectedToEmitters,
    onDuplicateSelectedLights,
    onDeleteSelectedLights,
    onOpenSheet,
  } = ctx;

  if (activeTool !== 'light2d' || !doc) return null;

  const artLights = Object.values(doc.objects || {}).filter(
    (o) => o && o.kind === 'light' && (!doc.activeArtboardId || !o.artboardId || o.artboardId === doc.activeArtboardId)
  );
  const selectedLights = (selectedIds || [])
    .map((id) => doc.objects?.[id])
    .filter((o) => o && o.kind === 'light');
  const selectedNonLights = (selectedIds || [])
    .map((id) => doc.objects?.[id])
    .filter((o) => o && o.kind !== 'light' && o.visible !== false);
  const activeLight = selectedLights[0] || null;
  const activeCfg = activeLight ? normalizeLightConfig(activeLight) : null;
  const activeHostObj = activeCfg?.hostObjectId ? doc.objects?.[activeCfg.hostObjectId] : null;
  const isPickingObjectEmitter = Boolean(lightToolConfig.objectEmitterPick);

  const emitterType = activeCfg?.emitterType || lightToolConfig.emitterType || 'point';
  const curColor = activeCfg?.color || lightToolConfig.color || '#FFE6B8';
  const curNits = Math.round(activeCfg?.luminanceCdM2 ?? activeCfg?.luminanceNits ?? lightToolConfig.luminanceCdM2 ?? lightToolConfig.luminanceNits ?? 1000);
  const curIntensity = Math.round(activeCfg?.intensity ?? lightToolConfig.intensity ?? 110);
  const curAmbientPct = Math.round((activeCfg?.ambientDarkness ?? lightToolConfig.ambientDarkness ?? 0.62) * 100);
  const curAmbientColor = activeCfg?.ambientColor || lightToolConfig.ambientColor || '#05070E';
  const curBacklightEdgeOnly = activeCfg ? Boolean(activeCfg.backlightEdgeOnly) : Boolean(lightToolConfig.backlightEdgeOnly);

  const bar = el('div', {
    className: isMobile ? 'node-ctx-bar mobile-thumb' : 'node-ctx-bar desktop-top',
    'data-lighting-bar': 'true',
  });

  // Artboard light quick switcher when lights exist
  if (artLights.length > 0 && typeof onSelectLightId === 'function') {
    const switcher = el(
      'select',
      {
        className: 'node-ctx-btn',
        'data-light-ctrl': 'switcher',
        title: 'Selecionar fonte de luz da prancheta',
        style: {
          maxWidth: isMobile ? '100px' : '128px',
          paddingRight: '6px',
          cursor: 'pointer',
        },
        onChange: (e) => {
          if (e.target.value) onSelectLightId(e.target.value);
        },
      },
      [
        !activeLight ? el('option', { value: '' }, `Luzes (${artLights.length})`) : null,
        ...artLights.map((lt) =>
          el('option', { value: lt.id }, lt.name || (lt.light?.emitterType === 'spot' ? 'Holofote' : 'Luz Pontual'))
        ),
      ].filter(Boolean)
    );
    switcher.value = activeLight ? activeLight.id : '';
    bar.appendChild(switcher);
    bar.appendChild(el('span', { className: 'node-ctx-sep' }));
  }

  // Emitter type toggles
  const modes = [
    { id: 'point', label: 'Pontual 360°', short: 'Pontual', icon: 'pointLight' },
    { id: 'spot', label: 'Holofote Direcional', short: 'Holofote', icon: 'spotLight' },
  ];
  modes.forEach((m) => {
    const isActive = !isPickingObjectEmitter && !activeHostObj && emitterType === m.id;
    bar.appendChild(
      el(
        'button',
        {
          className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
          'data-light-mode': m.id,
          'data-active': String(isActive),
          title: m.label,
          onClick: () => {
            onUpdateLightToolConfig?.({ emitterType: m.id, objectEmitterPick: false });
            if (selectedLights.length > 0) {
              onUpdateSelectedLights?.({ emitterType: m.id });
            }
          },
        },
        [icon(m.icon, 15), el('span', {}, isMobile ? m.short : m.label)]
      )
    );
  });

  bar.appendChild(
    el(
      'button',
      {
        className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
        'data-light-ctrl': 'objectEmitterPick',
        'data-active': String(isPickingObjectEmitter),
        title: 'Clique em qualquer objeto na prancheta para transformá-lo em emissor de luz',
        onClick: () => {
          onUpdateLightToolConfig?.({ objectEmitterPick: !isPickingObjectEmitter });
        },
      },
      [icon('sparkles', 14), el('span', {}, isMobile ? 'Obj → Luz' : 'Objeto → Luz')]
    )
  );

  if (selectedNonLights.length > 0 && selectedLights.length === 0 && typeof onConvertSelectedToEmitters === 'function') {
    bar.appendChild(
      el(
        'button',
        {
          className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
          'data-light-action': 'convertSelection',
          'data-active': 'true',
          title: 'Transformar seleção atual em emissor de luz',
          onClick: () => onConvertSelectedToEmitters(),
        },
        [icon('light2d', 14), el('span', {}, isMobile ? 'Emitir Luz' : 'Converter Seleção')]
      )
    );
  }

  if (activeHostObj) {
    bar.appendChild(el('span', { className: 'node-ctx-sep' }));
    const emModes = [
      { id: 'surface', label: 'Superfície' },
      { id: 'contour', label: 'Neon' },
      { id: 'directional', label: 'Direcional' },
    ];
    emModes.forEach((em) => {
      const isModeActive = (activeCfg?.emitterMode || 'surface') === em.id;
      bar.appendChild(
        el(
          'button',
          {
            className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
            'data-emitter-mode': em.id,
            'data-active': String(isModeActive),
            title: `Modo de emissão do objeto: ${em.label}`,
            onClick: () => {
              onUpdateLightToolConfig?.({ emitterMode: em.id });
              onUpdateSelectedLights?.({
                emitterMode: em.id,
                emitterType: em.id === 'directional' ? 'spot' : 'point',
              });
            },
          },
          [el('span', {}, em.label)]
        )
      );
    });
    bar.appendChild(
      el(
        'button',
        {
          className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
          'data-light-action': 'unlinkHost',
          title: `Desvincular de ${activeHostObj.name || 'Objeto'}`,
          onClick: () => onUpdateSelectedLights?.({ hostObjectId: null }),
        },
        [el('span', {}, 'Desvincular')]
      )
    );
  }

  bar.appendChild(el('span', { className: 'node-ctx-sep' }));

  // Studio Mood Presets selector
  const studioPresetSel = el(
    'select',
    {
      className: 'node-ctx-btn',
      'data-light-ctrl': 'studioPreset',
      title: 'Cenário de iluminação profissional',
      style: { maxWidth: isMobile ? '96px' : '120px', cursor: 'pointer' },
      onChange: (e) => {
        const chosen = LIGHT_STUDIO_PRESETS.find((p) => p.id === e.target.value);
        if (!chosen) return;
        onUpdateLightToolConfig?.(chosen.patch);
        if (selectedLights.length > 0) {
          onUpdateSelectedLights?.(chosen.patch);
        }
        studioPresetSel.value = '';
      },
    },
    [
      el('option', { value: '' }, 'Cenários ▾'),
      ...LIGHT_STUDIO_PRESETS.map((p) => el('option', { value: p.id }, p.label)),
    ]
  );
  studioPresetSel.value = '';
  bar.appendChild(studioPresetSel);

  if (!isMobile) {
    // Luminance Presets: Monitor (250), HDR (1000), Luz Solar (3500)
    LIGHT_LUMINANCE_PRESETS.forEach((preset) => {
      const isCurrent = Math.abs(curNits - preset.nits) <= 15;
      bar.appendChild(
        el(
          'button',
          {
            className: 'node-ctx-btn',
            'data-light-preset': preset.id,
            'data-active': String(isCurrent),
            title: `${preset.label} (${preset.nits} nits)`,
            onClick: () => {
              onUpdateLightToolConfig?.({ luminanceNits: preset.nits, luminanceCdM2: preset.nits });
              if (selectedLights.length > 0) {
                onUpdateSelectedLights?.({ luminanceNits: preset.nits, luminanceCdM2: preset.nits });
              }
            },
          },
          [el('span', {}, `${preset.label} · ${preset.nits}`)]
        )
      );
    });
  }

  bar.appendChild(el('span', { className: 'node-ctx-sep' }));

  // Color swatch
  bar.appendChild(
    el('input', {
      type: 'color',
      value: curColor,
      'data-light-ctrl': 'color',
      title: 'Cor da luz',
      style: {
        width: '26px',
        height: '26px',
        padding: '1px',
        borderRadius: '6px',
        border: '1px solid var(--border-default)',
        background: 'var(--bg-input)',
        cursor: 'pointer',
        flexShrink: '0',
      },
      onInput: (e) => {
        onUpdateLightToolConfig?.({ color: e.target.value });
        if (selectedLights.length > 0) {
          onPreviewSelectedLights?.({ color: e.target.value });
        }
      },
      onChange: (e) => {
        onUpdateLightToolConfig?.({ color: e.target.value });
        if (selectedLights.length > 0) {
          onUpdateSelectedLights?.({ color: e.target.value });
        }
      },
    })
  );

  // Quick intensity slider (desktop)
  if (!isMobile) {
    const intSpan = el(
      'span',
      {
        className: 'font-mono-num',
        style: { fontSize: '11px', color: 'var(--text-primary)', minWidth: '34px', textAlign: 'right' },
      },
      `${curIntensity}%`
    );
    const intRange = el('input', {
      type: 'range',
      min: '0',
      max: '300',
      step: '5',
      value: String(curIntensity),
      'data-light-ctrl': 'intensity',
      title: 'Intensidade da luz',
      style: { width: '64px', accentColor: 'var(--accent-primary)', cursor: 'pointer' },
      onInput: (e) => {
        const val = Number(e.target.value);
        intSpan.textContent = `${val}%`;
        onUpdateLightToolConfig?.({ intensity: val });
        if (selectedLights.length > 0) {
          onPreviewSelectedLights?.({ intensity: val });
        }
      },
      onChange: (e) => {
        const val = Number(e.target.value);
        onUpdateLightToolConfig?.({ intensity: val });
        if (selectedLights.length > 0) {
          onUpdateSelectedLights?.({ intensity: val });
        }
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
        [el('span', {}, 'Int.'), intRange, intSpan]
      )
    );
  }

  // Ambient darkness quick slider + ambient tint swatch
  const ambSpan = el(
    'span',
    {
      className: 'font-mono-num',
      style: { fontSize: '11px', color: 'var(--text-primary)', minWidth: '30px', textAlign: 'right' },
    },
    `${curAmbientPct}%`
  );
  const ambRange = el('input', {
    type: 'range',
    min: '0',
    max: '95',
    step: '1',
    value: String(curAmbientPct),
    'data-light-ctrl': 'ambientDarkness',
    title: 'Sombra ambiente da cena',
    style: { width: isMobile ? '54px' : '64px', accentColor: 'var(--accent-primary)', cursor: 'pointer' },
    onInput: (e) => {
      const val = Number(e.target.value);
      ambSpan.textContent = `${val}%`;
      const norm = val / 100;
      onUpdateLightToolConfig?.({ ambientDarkness: norm });
      if (selectedLights.length > 0) {
        onPreviewSelectedLights?.({ ambientDarkness: norm });
      }
    },
    onChange: (e) => {
      const norm = Number(e.target.value) / 100;
      onUpdateLightToolConfig?.({ ambientDarkness: norm });
      if (selectedLights.length > 0) {
        onUpdateSelectedLights?.({ ambientDarkness: norm });
      }
    },
  });
  const ambColorSwatch = el('input', {
    type: 'color',
    value: curAmbientColor,
    'data-light-ctrl': 'ambientColor',
    title: 'Tonalidade da sombra ambiente',
    style: {
      width: '18px',
      height: '18px',
      padding: '0',
      borderRadius: '4px',
      border: '1px solid var(--border-subtle)',
      background: 'transparent',
      cursor: 'pointer',
      flexShrink: '0',
    },
    onInput: (e) => {
      onUpdateLightToolConfig?.({ ambientColor: e.target.value });
      if (selectedLights.length > 0) {
        onPreviewSelectedLights?.({ ambientColor: e.target.value });
      }
    },
    onChange: (e) => {
      onUpdateLightToolConfig?.({ ambientColor: e.target.value });
      if (selectedLights.length > 0) {
        onUpdateSelectedLights?.({ ambientColor: e.target.value });
      }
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
      [el('span', {}, 'Amb.'), ambColorSwatch, ambRange, ambSpan]
    )
  );

  bar.appendChild(
    el(
      'button',
      {
        className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
        'data-light-ctrl': 'backlightEdgeOnly',
        'data-active': String(curBacklightEdgeOnly),
        title: 'Quando a luz estiver por trás do objeto, iluminar apenas as bordas do mesmo',
        onClick: () => {
          const nextVal = !curBacklightEdgeOnly;
          onUpdateLightToolConfig?.({ backlightEdgeOnly: nextVal });
          if (selectedLights.length > 0) {
            onUpdateSelectedLights?.({ backlightEdgeOnly: nextVal });
          }
        },
      },
      [el('span', {}, isMobile ? 'Bordas' : 'Bordas atrás')]
    )
  );

  const deferOnMove = lightToolConfig.deferLightingOnMove !== false;
  bar.appendChild(
    el(
      'button',
      {
        className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
        'data-light-ctrl': 'deferMove',
        'data-active': String(deferOnMove),
        title: 'Mover a luz suavemente e aplicar o cálculo óptico somente ao soltar (melhor desempenho)',
        onClick: () => {
          onUpdateLightToolConfig?.({ deferLightingOnMove: !deferOnMove });
        },
      },
      [el('span', {}, isMobile ? 'Ao soltar' : 'Aplicar ao soltar')]
    )
  );

  if (selectedLights.length > 0) {
    bar.appendChild(el('span', { className: 'node-ctx-sep' }));
    bar.appendChild(
      el(
        'button',
        {
          className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
          'data-light-action': 'duplicate',
          title: 'Duplicar luz selecionada',
          onClick: () => onDuplicateSelectedLights?.(),
        },
        [icon('copy', 14), el('span', {}, 'Duplicar')]
      )
    );
    bar.appendChild(
      el(
        'button',
        {
          className: `node-ctx-btn danger ${isMobile ? 'touch-target' : ''}`,
          'data-light-action': 'delete',
          title: 'Excluir luz selecionada',
          onClick: () => onDeleteSelectedLights?.(),
        },
        [icon('trash', 14)]
      )
    );
  } else if (!isMobile && (isPickingObjectEmitter || artLights.length === 0)) {
    bar.appendChild(
      el(
        'span',
        {
          style: {
            fontSize: '11px',
            color: isPickingObjectEmitter ? '#FBBF24' : 'var(--text-muted)',
            padding: '0 6px',
            whiteSpace: 'nowrap',
          },
        },
        isPickingObjectEmitter
          ? 'Clique em qualquer objeto na prancheta para transformá-lo em emissor de luz'
          : 'Clique ou arraste na prancheta para criar luz'
      )
    );
  }

  if (isMobile) {
    bar.appendChild(
      el(
        'button',
        {
          className: 'node-ctx-btn touch-target',
          title: 'Propriedades Ópticas',
          onClick: () => onOpenSheet?.('propriedades'),
        },
        [icon('sliders', 15), el('span', {}, 'Óptica')]
      )
    );
  }

  return bar;
}
