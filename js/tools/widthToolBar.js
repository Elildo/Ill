import { el } from '../core/dom.js';
import { WIDTH_PROFILE_PRESETS } from '../geometry/widthProfileEngine.js';
import { icon } from '../ui/icons.js';

/**
 * Contextual Width Tool Bar (side selector, presets, clear profile, expand to outline)
 */
export function buildWidthToolContextBar(ctx) {
  const {
    activeTool,
    config,
    hasSelection = false,
    hasProfile = false,
    isMobile = false,
    onUpdateConfig,
    onApplyPreset,
    onResetProfile,
    onOutlineStroke,
    onExit,
  } = ctx;

  if (activeTool !== 'widthTool') return null;

  const cfg = {
    side: 'both', // 'both' | 'left' | 'right'
    ...(config || {}),
  };

  const bar = el('div', {
    className: isMobile ? 'node-ctx-bar mobile-thumb' : 'node-ctx-bar desktop-top',
  });

  const sideSel = el('select', {
    className: 'studio-input node-ctx-select',
    title: 'Lado afetado ao arrastar no traço',
    onChange: (e) => onUpdateConfig?.({ side: e.target.value }),
  }, [
    el('option', { value: 'both' }, 'Ambos lados'),
    el('option', { value: 'left' }, 'Só esquerda'),
    el('option', { value: 'right' }, 'Só direita'),
  ]);
  sideSel.value = cfg.side || 'both';
  bar.appendChild(sideSel);

  const presetSel = el('select', {
    className: 'studio-input node-ctx-select',
    title: 'Aplicar perfil de espessura pronto',
    disabled: !hasSelection,
    onChange: (e) => {
      if (e.target.value) onApplyPreset?.(e.target.value);
      e.target.value = '';
    },
  }, [
    el('option', { value: '' }, 'Perfis...'),
    ...WIDTH_PROFILE_PRESETS.map((p) => el('option', { value: p.id }, p.label)),
  ]);
  bar.appendChild(presetSel);

  if (hasProfile) {
    bar.append(
      el('button', {
        className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
        title: 'Contornar traço (converter perfil variável em geometria real)',
        onClick: () => onOutlineStroke?.(),
      }, [el('span', {}, 'Expandir')]),
      el('button', {
        className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
        title: 'Remover perfil de largura',
        onClick: () => onResetProfile?.(),
      }, [el('span', {}, 'Limpar')])
    );
  } else {
    bar.appendChild(
      el('span', { className: 'knife-status-badge' }, isMobile ? 'Arraste no traço' : 'Arraste perpendicular no traço')
    );
  }

  bar.appendChild(
    el('button', {
      className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
      title: 'Voltar para Seleção (Esc)',
      onClick: () => onExit?.(),
    }, [icon('close', 14)])
  );

  return bar;
}
