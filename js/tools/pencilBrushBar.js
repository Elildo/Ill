import { el } from '../core/dom.js';
import { PENCIL_BRUSH_MODES, resolveBrushConfig } from './brushEngine.js';
import { icon } from '../ui/icons.js';

/**
 * Contextual Pencil & Brush Bar (Desktop top strip + Mobile thumb-zone strip)
 */
export function buildPencilBrushContextBar(ctx) {
  const {
    doc,
    activeTool,
    isMobile,
    onSetBrushMode,
    onUpdateBrushConfig,
    onUpdateFreeConfig,
    onSetSymmetryMode,
    onOpenSheet,
  } = ctx;

  if (activeTool !== 'pencil' || !doc) return null;

  const mode = doc.pencilBrushMode || 'free';
  const cfg = resolveBrushConfig(doc);

  const bar = el('div', {
    className: isMobile ? 'node-ctx-bar mobile-thumb' : 'node-ctx-bar desktop-top',
    'data-pencil-brush-bar': 'true',
  });

  // 1. Mode buttons (Livre + 5 brushes)
  PENCIL_BRUSH_MODES.forEach((m) => {
    bar.appendChild(
      el(
        'button',
        {
          className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
          'data-brush-mode': m.id,
          'data-active': String(mode === m.id),
          title: `${m.label} — ${m.desc}`,
          onClick: () => onSetBrushMode?.(m.id),
        },
        [icon(m.icon, 15), el('span', {}, m.shortLabel)]
      )
    );
  });

  bar.appendChild(el('span', { className: 'node-ctx-sep' }));

  // 2. Color picker swatch + inline stroke/nib color preview
  const colorInput = el('input', {
    type: 'color',
    value: cfg.color || '#A78BFA',
    title: 'Cor do traço / pincel',
    style: {
      width: isMobile ? '40px' : '26px',
      height: isMobile ? '40px' : '26px',
      padding: '1px',
      borderRadius: '6px',
      border: '1px solid var(--border-default)',
      background: 'var(--bg-input)',
      cursor: 'pointer',
      flexShrink: '0',
    },
    onChange: (e) => onUpdateBrushConfig?.({ color: e.target.value }),
  });
  bar.appendChild(colorInput);

  // Helper for inline compact slider
  const makeInlineSlider = (labelText, min, max, value, unit, onCommit) => {
    const valSpan = el('span', { className: 'font-mono-num', style: { fontSize: '11px', color: 'var(--text-primary)', minWidth: '30px', textAlign: 'right' } }, `${Math.round(value)}${unit}`);
    const range = el('input', {
      type: 'range',
      min: String(min),
      max: String(max),
      value: String(value),
      style: { width: isMobile ? '68px' : '78px', accentColor: 'var(--accent-primary)', cursor: 'pointer' },
      onInput: (e) => {
        valSpan.textContent = `${e.target.value}${unit}`;
      },
      onChange: (e) => onCommit(Number(e.target.value)),
    });
    return el(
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
      [el('span', {}, labelText), range, valSpan]
    );
  };

  bar.appendChild(el('span', { className: 'node-ctx-sep' }));

  // 3. Primary parameters tailored per active brush mode
  if (mode === 'free') {
    bar.appendChild(
      makeInlineSlider('Esp.', 1, 32, cfg.strokeWidth || 3, 'px', (v) =>
        onUpdateBrushConfig?.({ strokeWidth: v })
      )
    );
    bar.appendChild(
      makeInlineSlider('Suav.', 0, 100, doc.pencilSmoothing ?? 45, '%', (v) =>
        onUpdateFreeConfig?.({ pencilSmoothing: v })
      )
    );
  } else if (mode === 'stabilizer') {
    bar.appendChild(
      makeInlineSlider('Raio', 8, 80, cfg.stabilizerRadius, 'px', (v) =>
        onUpdateBrushConfig?.({ stabilizerRadius: v })
      )
    );
    bar.appendChild(
      makeInlineSlider('Força', 10, 96, cfg.stabilizerStrength, '%', (v) =>
        onUpdateBrushConfig?.({ stabilizerStrength: v })
      )
    );
  } else if (mode === 'streamline') {
    bar.appendChild(
      makeInlineSlider('Fluxo', 10, 96, cfg.streamlineStrength, '%', (v) =>
        onUpdateBrushConfig?.({ streamlineStrength: v })
      )
    );
    bar.appendChild(
      makeInlineSlider('Esp.', 1, 32, cfg.strokeWidth || 4, 'px', (v) =>
        onUpdateBrushConfig?.({ strokeWidth: v })
      )
    );
  } else if (mode === 'rope') {
    bar.appendChild(
      makeInlineSlider('Corda', 8, 120, cfg.ropeLength, 'px', (v) =>
        onUpdateBrushConfig?.({ ropeLength: v })
      )
    );
    bar.appendChild(
      makeInlineSlider('Esp.', 1, 32, cfg.strokeWidth || 4, 'px', (v) =>
        onUpdateBrushConfig?.({ strokeWidth: v })
      )
    );
  } else if (mode === 'bristle') {
    bar.appendChild(
      makeInlineSlider('Cerdas', 3, 18, cfg.bristleCount, '', (v) =>
        onUpdateBrushConfig?.({ bristleCount: v })
      )
    );
    bar.appendChild(
      makeInlineSlider('Larg.', 6, 64, cfg.bristleWidth, 'px', (v) =>
        onUpdateBrushConfig?.({ bristleWidth: v })
      )
    );
  } else if (mode === 'calligraphy') {
    bar.appendChild(
      makeInlineSlider('Larg.', 4, 80, cfg.calligraphyWidth, 'px', (v) =>
        onUpdateBrushConfig?.({ calligraphyWidth: v })
      )
    );
    bar.appendChild(
      makeInlineSlider('Âng.', -90, 90, cfg.calligraphyAngle, '°', (v) =>
        onUpdateBrushConfig?.({ calligraphyAngle: v })
      )
    );
  }

  bar.appendChild(el('span', { className: 'node-ctx-sep' }));

  // 4. Quick Symmetry selector
  const symSel = el(
    'select',
    {
      className: `studio-input node-ctx-select ${isMobile ? 'touch-target' : ''}`.trim(),
      title: 'Modo de Simetria',
      onChange: (e) => onSetSymmetryMode?.(e.target.value),
    },
    [
      el('option', { value: 'none' }, 'Simetria: Off'),
      el('option', { value: 'vertical' }, 'Simetria: Vert.'),
      el('option', { value: 'horizontal' }, 'Simetria: Horiz.'),
      el('option', { value: 'quad' }, 'Simetria: 4x'),
    ]
  );
  symSel.value = doc.symmetryMode || 'none';
  bar.appendChild(symSel);

  if (isMobile) {
    bar.appendChild(
      el(
        'button',
        {
          className: 'node-ctx-btn touch-target',
          title: 'Mais opções de Pincel',
          onClick: () => onOpenSheet?.('propriedades'),
        },
        [icon('sliders', 15), el('span', {}, 'Ajustes')]
      )
    );
  }

  return bar;
}
