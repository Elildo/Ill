import { el } from '../core/dom.js';
import { PEN_DRAW_MODES, resolvePenConfig } from './toolManager.js';
import { icon } from '../ui/icons.js';

/**
 * Contextual Pen & Segment/Outline Tool Bar (Desktop top strip + Mobile thumb-zone strip)
 */
export function buildPenContextBar(ctx) {
  const {
    doc,
    activeTool,
    penAnchorsCount = 0,
    isMobile,
    onUpdatePenConfig,
    onUndoPenPoint,
    onFinalizePen,
    onCancelPen,
    onOpenSheet,
  } = ctx;

  if ((activeTool !== 'pen' && activeTool !== 'segmentPen') || !doc) return null;

  const cfg = resolvePenConfig(doc, activeTool);

  const bar = el('div', {
    className: isMobile ? 'node-ctx-bar mobile-thumb' : 'node-ctx-bar desktop-top',
    'data-pen-bar': 'true',
  });

  // 1. Mode buttons
  const modes = cfg.isSegmentTool
    ? PEN_DRAW_MODES.filter((m) => m.id !== 'bezier')
    : PEN_DRAW_MODES;

  modes.forEach((m) => {
    const isActive = cfg.effectiveDrawMode === m.id;
    bar.appendChild(
      el(
        'button',
        {
          className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
          'data-pen-mode': m.id,
          'data-active': String(isActive),
          title: m.label,
          onClick: () => {
            if (cfg.isSegmentTool) {
              onUpdatePenConfig?.({ segmentSubMode: m.id });
            } else {
              onUpdatePenConfig?.({ drawMode: m.id });
            }
          },
        },
        [icon(m.icon, 15), el('span', {}, m.shortLabel)]
      )
    );
  });

  bar.appendChild(el('span', { className: 'node-ctx-sep' }));

  // 2. Outline-only toggle ("Apenas Contorno")
  bar.appendChild(
    el(
      'button',
      {
        className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
        'data-pen-outline-toggle': 'true',
        'data-active': String(cfg.effectiveOutlineOnly),
        disabled: cfg.isSegmentTool,
        title: cfg.isSegmentTool
          ? 'Modo exclusivo de contornos (sem preenchimento ao fechar)'
          : 'Desenhar apenas contornos (sem preenchimento ao fechar)',
        onClick: () => {
          if (!cfg.isSegmentTool) {
            onUpdatePenConfig?.({ outlineOnly: !cfg.outlineOnly });
          }
        },
      },
      [icon('ellipse', 14), el('span', {}, isMobile ? 'Contorno' : 'Apenas Contorno')]
    )
  );

  // 3. 45-deg Angle Lock toggle
  bar.appendChild(
    el(
      'button',
      {
        className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
        'data-pen-angle-lock': 'true',
        'data-active': String(Boolean(cfg.angleLock)),
        title: 'Travar ângulos em 45° (ou segure Shift)',
        onClick: () => onUpdatePenConfig?.({ angleLock: !cfg.angleLock }),
      },
      [icon('arc', 14), el('span', {}, '45°')]
    )
  );

  // 3b. Adapt to background curves toggle (Neural Curve Tracing)
  bar.appendChild(
    el(
      'button',
      {
        className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
        'data-pen-adapt-curves': 'true',
        'data-active': String(Boolean(cfg.adaptToCurves)),
        title: 'Rede neural: adaptar exatamente às curvas dos objetos atrás (Tab inverte sentido, Alt desativa temporariamente)',
        onClick: () => onUpdatePenConfig?.({ adaptToCurves: !cfg.adaptToCurves }),
      },
      [icon('nodeSmooth', 14), el('span', {}, isMobile ? 'Curvas' : 'Curvas Neurais')]
    )
  );

  bar.appendChild(el('span', { className: 'node-ctx-sep' }));

  // 4. Stroke Color & Width
  bar.appendChild(
    el('input', {
      type: 'color',
      value: cfg.strokeColor || '#A78BFA',
      'data-pen-ctrl': 'strokeColor',
      title: 'Cor do contorno / segmento',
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
      onChange: (e) => onUpdatePenConfig?.({ strokeColor: e.target.value }),
    })
  );

  const widthSpan = el(
    'span',
    { className: 'font-mono-num', style: { fontSize: '11px', color: 'var(--text-primary)', minWidth: '28px', textAlign: 'right' } },
    `${Number(cfg.strokeWidth || 3)}px`
  );
  const widthRange = el('input', {
    type: 'range',
    min: '0.5',
    max: '32',
    step: '0.5',
    value: String(cfg.strokeWidth ?? 3),
    'data-pen-ctrl': 'strokeWidth',
    style: { width: isMobile ? '66px' : '76px', accentColor: 'var(--accent-primary)', cursor: 'pointer' },
    onInput: (e) => {
      widthSpan.textContent = `${e.target.value}px`;
    },
    onChange: (e) => onUpdatePenConfig?.({ strokeWidth: Number(e.target.value) }),
  });
  bar.appendChild(
    el(
      'label',
      {
        style: {
          display: 'inline-flex',
          alignItems: 'center',
          gap: '6px',
          padding: '2px 7px',
          borderRadius: '7px',
          background: 'var(--bg-input)',
          border: '1px solid var(--border-subtle)',
          fontSize: '11px',
          color: 'var(--text-secondary)',
          flexShrink: '0',
        },
      },
      [el('span', {}, 'Esp.'), widthRange, widthSpan]
    )
  );

  // 5. Active path actions (undo point, finish open, close contour, cancel)
  if (penAnchorsCount > 0) {
    bar.appendChild(el('span', { className: 'node-ctx-sep' }));
    bar.appendChild(
      el(
        'button',
        {
          className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
          'data-pen-action': 'undoPoint',
          title: 'Remover último ponto (Backspace)',
          onClick: () => onUndoPenPoint?.(),
        },
        [icon('undo', 14), el('span', {}, `${penAnchorsCount} pt`)]
      )
    );
    if (penAnchorsCount >= 2) {
      bar.appendChild(
        el(
          'button',
          {
            className: `node-ctx-btn primary ${isMobile ? 'touch-target' : ''}`,
            'data-pen-action': 'finishOpen',
            title: 'Finalizar aberto (Enter)',
            onClick: () => onFinalizePen?.(false),
          },
          [icon('check', 14), el('span', {}, 'Finalizar')]
        )
      );
    }
    if (penAnchorsCount >= 3 && cfg.effectiveDrawMode !== 'singleSegment') {
      bar.appendChild(
        el(
          'button',
          {
            className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
            'data-pen-action': 'finishClose',
            title: 'Fechar contorno',
            onClick: () => onFinalizePen?.(true),
          },
          [icon('connectPaths', 14), el('span', {}, 'Fechar')]
        )
      );
    }
    bar.appendChild(
      el(
        'button',
        {
          className: `node-ctx-btn danger ${isMobile ? 'touch-target' : ''}`,
          'data-pen-action': 'cancel',
          title: 'Cancelar caminho (Esc)',
          onClick: () => onCancelPen?.(),
        },
        [icon('close', 14)]
      )
    );
  }

  if (isMobile) {
    bar.appendChild(
      el(
        'button',
        {
          className: 'node-ctx-btn touch-target',
          title: 'Ajustes da Caneta',
          onClick: () => onOpenSheet?.('propriedades'),
        },
        [icon('sliders', 15), el('span', {}, 'Ajustes')]
      )
    );
  }

  return bar;
}
