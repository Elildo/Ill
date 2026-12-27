import { el } from '../core/dom.js';
import {
  WATER_DROP_PRESETS,
  canObjectUseWaterDrop,
  createWaterDropFromPreset,
  normalizeWaterDropConfig,
} from '../geometry/waterDropEngine.js';
import { icon } from '../ui/icons.js';

/**
 * Contextual Water Drop Tool Bar (Desktop top strip + Mobile thumb-zone strip).
 */
export function buildWaterDropContextBar(ctx) {
  const {
    doc,
    activeTool,
    selectedIds = [],
    isMobile,
    showHandles = true,
    hasCopiedWaterDrop = false,
    onApplyWaterDropPreset,
    onToggleCompare,
    onToggleHandles,
    onCopyWaterDrop,
    onPasteWaterDrop,
    onRemoveWaterDrop,
    onOpenPanel,
  } = ctx;

  if (activeTool !== 'waterDrop' || !doc) return null;

  const targets = (selectedIds || [])
    .map((id) => doc.objects?.[id])
    .filter((o) => canObjectUseWaterDrop(o));
  const primary = targets.find((o) => o.waterDrop?.enabled) || targets[0] || null;
  const activeWd = primary?.waterDrop?.enabled ? normalizeWaterDropConfig(primary.waterDrop) : null;

  const bar = el('div', {
    className: isMobile ? 'node-ctx-bar mobile-thumb' : 'node-ctx-bar desktop-top',
    'data-water-drop-bar': 'true',
  });

  // Apply / Quick preset button
  bar.appendChild(
    el(
      'button',
      {
        className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
        'data-active': String(Boolean(activeWd)),
        title: targets.length > 0
          ? 'Aplicar Gota de Água nos objetos selecionados'
          : 'Clique em qualquer objeto vetorial na prancheta para transformá-lo em gota',
        onClick: () => {
          if (targets.length > 0) {
            onApplyWaterDropPreset?.(createWaterDropFromPreset(activeWd?.presetId || 'crystal'));
          } else {
            onOpenPanel?.();
          }
        },
      },
      [icon('waterDrop', 15), el('span', {}, targets.length > 1 ? `Aplicar (${targets.length})` : (activeWd ? 'Gota Ativa' : 'Aplicar Gota'))]
    )
  );

  bar.appendChild(el('span', { className: 'node-ctx-sep' }));

  // Material quick selector
  const presetSel = el(
    'select',
    {
      className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`.trim(),
      title: 'Escolher material da gota de água',
      style: { maxWidth: isMobile ? '118px' : '155px', cursor: 'pointer' },
      onChange: (e) => {
        const pid = e.target.value;
        if (pid) {
          onApplyWaterDropPreset?.(createWaterDropFromPreset(pid));
        }
      },
    },
    WATER_DROP_PRESETS.map((p) => {
      const opt = el('option', { value: p.id }, p.name);
      if (activeWd?.presetId === p.id) opt.selected = true;
      return opt;
    })
  );
  bar.appendChild(presetSel);

  // Direct manipulation handles toggle
  bar.appendChild(
    el(
      'button',
      {
        className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
        'data-active': String(Boolean(showHandles)),
        title: 'Mostrar/ocultar alças diretas (altura, largura, curvatura, reflexo, luz e sombra)',
        onClick: () => onToggleHandles?.(!showHandles),
      },
      [icon('sliders', 14), el('span', {}, 'Alças')]
    )
  );

  // Compare original toggle
  if (activeWd) {
    bar.appendChild(
      el(
        'button',
        {
          className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
          'data-active': String(Boolean(activeWd.compareOriginal)),
          title: 'Comparar objeto original com a gota de água',
          onClick: () => onToggleCompare?.(),
        },
        [icon('eye', 14), el('span', {}, activeWd.compareOriginal ? 'Ver Gota' : 'Comparar')]
      )
    );
  }

  if (!isMobile && targets.length > 0) {
    bar.appendChild(el('span', { className: 'node-ctx-sep' }));
    bar.appendChild(
      el(
        'button',
        {
          className: 'node-ctx-btn',
          title: 'Copiar efeito Water Drop',
          disabled: !activeWd,
          onClick: () => onCopyWaterDrop?.(),
        },
        [icon('copy', 13), el('span', {}, 'Copiar')]
      )
    );
    bar.appendChild(
      el(
        'button',
        {
          className: 'node-ctx-btn',
          title: 'Colar efeito Water Drop',
          disabled: !hasCopiedWaterDrop,
          onClick: () => onPasteWaterDrop?.(),
        },
        [icon('paste', 13), el('span', {}, 'Colar')]
      )
    );
    if (activeWd) {
      bar.appendChild(
        el(
          'button',
          {
            className: 'node-ctx-btn',
            title: 'Remover Water Drop e restaurar objeto original',
            onClick: () => onRemoveWaterDrop?.(),
          },
          [icon('trash', 13), el('span', {}, 'Remover')]
        )
      );
    }
  }

  bar.appendChild(
    el(
      'button',
      {
        className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
        title: 'Abrir painel completo Water Drop',
        onClick: () => onOpenPanel?.(),
      },
      [icon('sliders', 14), el('span', {}, isMobile ? 'Painel' : 'Propriedades')]
    )
  );

  return bar;
}
