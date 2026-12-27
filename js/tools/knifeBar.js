import { el } from '../core/dom.js';
import { KNIFE_DRAW_MODES, KNIFE_TARGET_MODES } from './toolManager.js';
import { icon } from '../ui/icons.js';

/**
 * Contextual Knife Tool Bar (Desktop top strip + Mobile thumb-zone strip)
 */
export function buildKnifeContextBar(ctx) {
  const {
    activeTool,
    knifeConfig,
    knifeStatus,
    isMobile,
    onUpdateKnifeConfig,
    onConfirmKnife,
    onCancelKnife,
    onOpenSheet,
  } = ctx;

  if (activeTool !== 'knife') return null;

  const cfg = {
    drawMode: 'free',
    targetMode: 'through',
    ignoreLocked: true,
    showPreview: true,
    multiCutPreview: false,
    ...(knifeConfig || {}),
  };

  const st = {
    hasPendingStrokes: false,
    strokesCount: 0,
    multipointCount: 0,
    intersectionsCount: 0,
    affectedCount: 0,
    ...(knifeStatus || {}),
  };

  const bar = el('div', {
    className: isMobile ? 'node-ctx-bar mobile-thumb' : 'node-ctx-bar desktop-top',
  });

  // 1. Draw modes: Livre / Reto / Multi-pontos
  KNIFE_DRAW_MODES.forEach((m) => {
    bar.appendChild(
      el(
        'button',
        {
          className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
          'data-active': String(cfg.drawMode === m.id),
          title: m.label,
          onClick: () => onUpdateKnifeConfig({ drawMode: m.id }),
        },
        [icon(m.icon, 15), el('span', {}, isMobile ? m.shortLabel : m.label)]
      )
    );
  });

  bar.appendChild(el('span', { className: 'node-ctx-sep' }));

  // 2. Target mode selector
  const targetSel = el(
    'select',
    {
      className: 'studio-input node-ctx-select',
      title: 'Alvos do corte',
      onChange: (e) => onUpdateKnifeConfig({ targetMode: e.target.value }),
    },
    KNIFE_TARGET_MODES.map((t) => el('option', { value: t.id }, t.label))
  );
  targetSel.value = cfg.targetMode;
  bar.appendChild(targetSel);

  bar.appendChild(el('span', { className: 'node-ctx-sep' }));

  // 3. Behavior toggles
  bar.append(
    el(
      'button',
      {
        className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
        'data-active': String(Boolean(cfg.ignoreLocked)),
        title: 'Ignorar objetos e camadas bloqueadas',
        onClick: () => onUpdateKnifeConfig({ ignoreLocked: !cfg.ignoreLocked }),
      },
      [icon('lock', 14), el('span', {}, isMobile ? 'Bloq.' : 'Ignorar bloq.')]
    ),
    el(
      'button',
      {
        className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
        'data-active': String(Boolean(cfg.showPreview)),
        title: 'Mostrar pré-visualização em tempo real do corte',
        onClick: () => onUpdateKnifeConfig({ showPreview: !cfg.showPreview }),
      },
      [icon('eye', 14), el('span', {}, 'Prévia')]
    ),
    el(
      'button',
      {
        className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
        'data-active': String(Boolean(cfg.multiCutPreview)),
        title: 'Acumular múltiplos traços de corte antes de confirmar',
        onClick: () => onUpdateKnifeConfig({ multiCutPreview: !cfg.multiCutPreview }),
      },
      [icon('splitPath', 14), el('span', {}, 'Multi-corte')]
    )
  );

  // 4. Pending status & Confirm/Cancel actions
  const hasAnyWork = st.hasPendingStrokes || st.strokesCount > 0 || st.multipointCount > 0;
  const canConfirm = st.strokesCount > 0 || st.multipointCount >= 2;
  if (hasAnyWork) {
    bar.appendChild(el('span', { className: 'node-ctx-sep' }));
    const countLabel =
      st.intersectionsCount > 0
        ? `${st.strokesCount || 1} traço(s) · ${st.intersectionsCount} corte(s)`
        : `${st.strokesCount || (st.multipointCount > 0 ? 1 : 0)} traço(s)`;
    bar.appendChild(
      el('span', { className: 'knife-status-badge font-mono-num' }, countLabel)
    );
  }

  if (hasAnyWork || cfg.multiCutPreview || cfg.drawMode === 'multipoint') {
    bar.append(
      el(
        'button',
        {
          className: `node-ctx-btn primary ${isMobile ? 'touch-target' : ''}`,
          disabled: !canConfirm,
          title: 'Confirmar corte (Enter)',
          onClick: onConfirmKnife,
        },
        [icon('check', 14), el('span', {}, 'Confirmar Corte')]
      ),
      el(
        'button',
        {
          className: `node-ctx-btn danger ${isMobile ? 'touch-target' : ''}`,
          disabled: !hasAnyWork,
          title: 'Cancelar traços pendentes (Esc)',
          onClick: onCancelKnife,
        },
        [icon('close', 14), el('span', {}, 'Cancelar')]
      )
    );
  }

  if (isMobile) {
    bar.appendChild(
      el(
        'button',
        {
          className: 'node-ctx-btn touch-target',
          title: 'Mais opções do Estilete',
          onClick: () => onOpenSheet?.('propriedades'),
        },
        [icon('sliders', 15), el('span', {}, 'Opções')]
      )
    );
  }

  return bar;
}

/**
 * On-screen floating confirmation bar shown directly over the canvas
 * when cutting in Knife Multi-point (corte por ponto) mode.
 */
export function buildKnifeConfirmOverlay(ctx) {
  const {
    activeTool,
    knifeConfig,
    knifeStatus,
    isMobile,
    onConfirmKnife,
    onUndoKnifePoint,
    onCancelKnife,
  } = ctx;

  if (activeTool !== 'knife' || knifeConfig?.drawMode !== 'multipoint') return null;

  const st = {
    hasPendingStrokes: false,
    strokesCount: 0,
    multipointCount: 0,
    intersectionsCount: 0,
    affectedCount: 0,
    ...(knifeStatus || {}),
  };

  const hasAnyWork = st.hasPendingStrokes || st.strokesCount > 0 || st.multipointCount > 0;
  const canConfirm = st.strokesCount > 0 || st.multipointCount >= 2;
  const canUndoPoint = st.multipointCount > 0;

  let statusText = 'Marque os pontos';
  if (st.multipointCount === 1 && st.intersectionsCount === 0 && st.strokesCount === 0) {
    statusText = '1 pt · próx. ponto';
  } else if (st.intersectionsCount > 0) {
    const baseLabel = st.multipointCount > 0 ? `${st.multipointCount} pts` : `${st.strokesCount} traço(s)`;
    statusText = `${baseLabel} · ${st.intersectionsCount} corte(s)`;
  } else if (st.multipointCount >= 2) {
    statusText = `${st.multipointCount} pts`;
  } else if (st.strokesCount > 0) {
    statusText = `${st.strokesCount} traço(s)`;
  }

  return el(
    'div',
    {
      className: isMobile ? 'knife-confirm-bar is-mobile' : 'knife-confirm-bar',
      role: 'toolbar',
      'aria-label': 'Confirmar corte por ponto',
      'data-knife-confirm-bar': 'true',
      onPointerDown: (e) => e.stopPropagation(),
    },
    [
      el('span', { className: 'knife-confirm-status font-mono-num' }, statusText),
      canUndoPoint
        ? el(
            'button',
            {
              type: 'button',
              className: 'knife-confirm-icon-btn',
              'data-knife-action': 'undo-point',
              title: 'Desfazer último ponto',
              'aria-label': 'Desfazer último ponto',
              onClick: () => onUndoKnifePoint?.(),
            },
            icon('undo', isMobile ? 16 : 14)
          )
        : null,
      el(
        'button',
        {
          type: 'button',
          className: 'knife-confirm-btn',
          'data-knife-action': 'confirm',
          disabled: !canConfirm,
          title: canConfirm ? 'Confirmar corte (Enter)' : 'Marque pelo menos 2 pontos para cortar',
          onClick: () => onConfirmKnife?.(),
        },
        [icon('check', isMobile ? 16 : 14), el('span', {}, 'Confirmar corte')]
      ),
      hasAnyWork
        ? el(
            'button',
            {
              type: 'button',
              className: 'knife-confirm-icon-btn is-danger',
              'data-knife-action': 'cancel',
              title: 'Cancelar corte (Esc)',
              'aria-label': 'Cancelar corte',
              onClick: () => onCancelKnife?.(),
            },
            icon('close', isMobile ? 16 : 14)
          )
        : null,
    ].filter(Boolean)
  );
}
