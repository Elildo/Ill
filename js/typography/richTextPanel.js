import { el } from '../core/dom.js';
import { AVAILABLE_FONTS, BUILT_IN_TYPOGRAPHIC_PRESETS } from './presets.js';
import { getRunBounds, inspectRangeStyles, isMixed } from './richTextEngine.js';
import { OPENTYPE_FEATURES, getCachedOpenTypeFeatures } from './fontOutlineEngine.js';
import { icon } from '../ui/icons.js';

const HL_ALIGN_X_OPTIONS = [
  ['left', 'Esq', 'Esquerda'],
  ['center', 'Centro', 'Centro'],
  ['right', 'Dir', 'Direita'],
];
const HL_ALIGN_Y_OPTIONS = [
  ['top', 'Topo', 'Topo'],
  ['middle', 'Meio', 'Meio'],
  ['bottom', 'Baixo', 'Baixo'],
];

const HL_ALIGN_X_LABEL = { left: 'Esquerda', center: 'Centro', right: 'Direita' };
const HL_ALIGN_Y_LABEL = { top: 'Topo', middle: 'Meio', bottom: 'Baixo' };

function formatHighlightAlignLabel(ax, ay) {
  if (isMixed(ax) || isMixed(ay)) return 'Misto';
  const vx = ax === 'left' || ax === 'right' ? ax : 'center';
  const vy = ay === 'top' || ay === 'bottom' ? ay : 'middle';
  if (vx === 'center' && vy === 'middle') return 'Centro';
  return `${HL_ALIGN_Y_LABEL[vy]} · ${HL_ALIGN_X_LABEL[vx]}`;
}

export function buildHighlightSettingsControl(vals, onPatch) {
  const padMixed = isMixed(vals.backgroundPadding);
  const padVal = padMixed ? 3 : Math.max(0, Math.min(1000, Number(vals.backgroundPadding ?? 3)));
  const radMixed = isMixed(vals.backgroundRadius);
  const radVal = radMixed ? 3 : Math.max(0, Math.min(20, Number(vals.backgroundRadius ?? 3)));
  const axVal = isMixed(vals.backgroundAlignX)
    ? vals.backgroundAlignX
    : (vals.backgroundAlignX === 'left' || vals.backgroundAlignX === 'right' ? vals.backgroundAlignX : 'center');
  const ayVal = isMixed(vals.backgroundAlignY)
    ? vals.backgroundAlignY
    : (vals.backgroundAlignY === 'top' || vals.backgroundAlignY === 'bottom' ? vals.backgroundAlignY : 'middle');

  const padNumInput = el('input', {
    type: 'number',
    min: '0',
    max: '1000',
    step: '1',
    className: 'studio-input font-mono-num',
    placeholder: padMixed ? 'Misto' : '3',
    value: padMixed ? '' : String(padVal),
    onChange: (ev) => {
      const next = Math.max(0, Math.min(1000, Number(ev.target.value) || 0));
      onPatch({ backgroundPadding: next }, 'Margem do destaque');
    },
  });

  const padRangeInput = el('input', {
    type: 'range',
    min: '0',
    max: '1000',
    step: '1',
    value: String(Math.round(padVal)),
    style: { width: '100%', accentColor: 'var(--accent-primary)' },
    title: 'Ajustar margem do destaque (0–1000 px)',
    onInput: (ev) => {
      padNumInput.value = ev.target.value;
    },
    onChange: (ev) => {
      const next = Math.max(0, Math.min(1000, Number(ev.target.value) || 0));
      onPatch({ backgroundPadding: next }, 'Margem do destaque');
    },
  });

  const gridEl = el('div', {
    className: 'rich-hl-align-grid',
    role: 'group',
    'aria-label': 'Alinhamento do texto dentro do destaque',
  });

  for (const [vy, , yTitle] of HL_ALIGN_Y_OPTIONS) {
    for (const [vx, , xTitle] of HL_ALIGN_X_OPTIONS) {
      const active = !isMixed(axVal) && !isMixed(ayVal) && axVal === vx && ayVal === vy;
      const cellTitle = vx === 'center' && vy === 'middle' ? 'Centro' : `${yTitle} · ${xTitle}`;
      gridEl.appendChild(
        el(
          'button',
          {
            type: 'button',
            className: 'rich-hl-align-cell',
            'data-active': String(active),
            'data-hl-align': `${vy}-${vx}`,
            title: cellTitle,
            'aria-label': `Alinhar texto: ${cellTitle}`,
            onClick: () =>
              onPatch(
                { backgroundAlignX: vx, backgroundAlignY: vy },
                `Alinhamento do destaque (${cellTitle})`
              ),
          },
          [el('span', { className: 'rich-hl-align-dot' })]
        )
      );
    }
  }

  const xRow = el('div', { className: 'rich-hl-axis-row', role: 'group', 'aria-label': 'Alinhamento horizontal no destaque' });
  for (const [vx, shortLbl, fullLbl] of HL_ALIGN_X_OPTIONS) {
    xRow.appendChild(
      el(
        'button',
        {
          type: 'button',
          className: 'rich-hl-axis-btn',
          'data-active': String(!isMixed(axVal) && axVal === vx),
          title: `Horizontal: ${fullLbl}`,
          onClick: () => onPatch({ backgroundAlignX: vx }, `Destaque horizontal (${fullLbl})`),
        },
        shortLbl
      )
    );
  }

  const yRow = el('div', { className: 'rich-hl-axis-row', role: 'group', 'aria-label': 'Alinhamento vertical no destaque' });
  for (const [vy, shortLbl, fullLbl] of HL_ALIGN_Y_OPTIONS) {
    yRow.appendChild(
      el(
        'button',
        {
          type: 'button',
          className: 'rich-hl-axis-btn',
          'data-active': String(!isMixed(ayVal) && ayVal === vy),
          title: `Vertical: ${fullLbl}`,
          onClick: () => onPatch({ backgroundAlignY: vy }, `Destaque vertical (${fullLbl})`),
        },
        shortLbl
      )
    );
  }

  return el('div', { className: 'rich-hl-settings' }, [
    el('div', { className: 'grid-2' }, [
      el('label', { className: 'field-label' }, ['Pad. destaque (px)', padNumInput]),
      el('label', { className: 'field-label' }, [
        'Raio destaque (px)',
        el('input', {
          type: 'number',
          min: '0',
          max: '20',
          step: '1',
          className: 'studio-input font-mono-num',
          placeholder: radMixed ? 'Misto' : '3',
          value: radMixed ? '' : String(radVal),
          onChange: (ev) => onPatch({ backgroundRadius: Math.max(0, Math.min(20, Number(ev.target.value) || 0)) }, 'Arredondamento do destaque'),
        }),
      ]),
    ]),
    padRangeInput,
    el('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '10.5px', color: 'var(--text-secondary)' } }, [
      el('span', {}, 'Alinhamento no destaque'),
      el('span', { style: { fontWeight: '600', color: 'var(--text-primary)' } }, formatHighlightAlignLabel(axVal, ayVal)),
    ]),
    el('div', { className: 'rich-hl-align-box' }, [
      gridEl,
      el('div', { className: 'rich-hl-align-axes' }, [xRow, yRow]),
    ]),
  ]);
}

export function createRichTextPanelController(callbacks) {
  let subTab = 'caractere'; // 'caractere' | 'avancado' | 'trechos'

  function renderInto(container, ctx) {
    const { doc, obj, textEdit, copiedRichStyle } = ctx;
    if (!obj || obj.kind !== 'text') return;

    const t = obj.text;
    const isEditing = Boolean(textEdit && textEdit.textId === obj.id);
    const len = (t.content || '').length;
    const s = isEditing ? Math.min(textEdit.anchor, textEdit.focus) : 0;
    const e = isEditing ? Math.max(textEdit.anchor, textEdit.focus) : len;
    const hasRange = isEditing && e > s;

    const inspected = inspectRangeStyles(t, s, e, isEditing ? textEdit.pendingStyle : null);
    const vals = inspected.values;
    const bounds = getRunBounds(t);

    const card = el('div', {
      className: 'studio-card rich-inspector-card',
      style: {
        padding: '10px',
        display: 'flex',
        flexDirection: 'column',
        gap: '8px',
      },
    });

    // Header + quick canvas/modal triggers
    const scopeText = !isEditing
      ? `Objeto inteiro (${bounds.length} ${bounds.length === 1 ? 'trecho' : 'trechos'})`
      : hasRange
      ? `Trecho selecionado (${s}–${e})`
      : `Cursor na pos. ${s}`;

    card.appendChild(
      el('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '6px' } }, [
        el('div', {}, [
          el('div', { style: { fontWeight: '700', fontSize: '12px' } }, 'Tipografia & Rich Text'),
          el('div', { style: { fontSize: '10.5px', color: 'var(--text-secondary)' } }, scopeText),
        ]),
        el('div', { style: { display: 'flex', gap: '4px' } }, [
          el(
            'button',
            {
              className: isEditing ? 'studio-btn primary' : 'studio-btn outline',
              style: { padding: '5px 8px', fontSize: '11px' },
              title: isEditing ? 'Concluir edição direta' : 'Editar texto diretamente no canvas',
              onClick: () => (isEditing ? callbacks.onExitInlineEdit() : callbacks.onEnterInlineEdit(obj.id)),
            },
            isEditing ? 'Concluir' : 'No Canvas'
          ),
          el(
            'button',
            {
              className: 'studio-btn outline',
              style: { padding: '5px 8px', fontSize: '11px' },
              title: 'Abrir modal completo (ortografia, presets, parágrafo)',
              onClick: () => callbacks.onOpenTextEditor(obj.id),
            },
            'Modal'
          ),
        ]),
      ])
    );

    // 3 Sub-tabs: Caractere / Avançado / Trechos
    const tabRow = el('div', { className: 'rich-subtabs' });
    [
      ['caractere', 'Caractere'],
      ['avancado', 'Avançado'],
      ['trechos', `Trechos (${bounds.length})`],
    ].forEach(([id, label]) => {
      tabRow.appendChild(
        el(
          'button',
          {
            className: 'tab-btn',
            'data-active': String(subTab === id),
            style: { flex: '1', padding: '5px 6px', fontSize: '11px' },
            onClick: () => {
              subTab = id;
              callbacks.onRerender?.();
            },
          },
          label
        )
      );
    });
    card.appendChild(tabRow);

    const applyPatch = (patch, label) => callbacks.onApplyStylePatch(patch, label);

    if (subTab === 'caractere') {
      // Font Family + Size
      const fontSel = el(
        'select',
        {
          className: 'studio-input',
          onChange: (ev) => {
            if (ev.target.value !== '__MIXED__') applyPatch({ fontFamily: ev.target.value }, 'Família tipográfica');
          },
        },
        [
          ...(isMixed(vals.fontFamily) ? [el('option', { value: '__MIXED__' }, 'Misto')] : []),
          ...AVAILABLE_FONTS.map((f) => el('option', { value: f }, f)),
        ]
      );
      fontSel.value = isMixed(vals.fontFamily) ? '__MIXED__' : vals.fontFamily;
      card.appendChild(el('label', { className: 'field-label' }, ['Família da fonte', fontSel]));

      const sizeMixed = isMixed(vals.fontSize);
      const sizeVal = sizeMixed ? 24 : Math.round(vals.fontSize);
      const weightSel = el(
        'select',
        {
          className: 'studio-input',
          onChange: (ev) => {
            if (ev.target.value !== '__MIXED__') {
              const w = Number(ev.target.value);
              applyPatch({ fontWeight: w, bold: w >= 700 }, 'Peso da fonte');
            }
          },
        },
        [
          ...(isMixed(vals.fontWeight) ? [el('option', { value: '__MIXED__' }, 'Misto')] : []),
          ...[300, 400, 500, 600, 700, 800].map((w) => el('option', { value: String(w) }, String(w))),
        ]
      );
      weightSel.value = isMixed(vals.fontWeight) ? '__MIXED__' : String(vals.fontWeight);

      card.appendChild(
        el('div', { className: 'grid-2' }, [
          el('label', { className: 'field-label' }, [
            'Tamanho (px)',
            el('div', { style: { display: 'flex', gap: '4px', alignItems: 'center' } }, [
              el('button', { className: 'studio-btn outline', style: { padding: '4px 8px' }, onClick: () => applyPatch({ fontSize: Math.max(4, sizeVal - 2) }, 'Diminuir fonte') }, '−'),
              el('input', {
                type: 'number',
                min: '4',
                max: '10000',
                className: 'studio-input font-mono-num',
                placeholder: sizeMixed ? 'Misto' : '',
                value: sizeMixed ? '' : String(sizeVal),
                onChange: (ev) => {
                  const v = Number(ev.target.value);
                  if (v >= 4 && v <= 10000) applyPatch({ fontSize: v }, 'Tamanho da fonte');
                },
              }),
              el('button', { className: 'studio-btn outline', style: { padding: '4px 8px' }, onClick: () => applyPatch({ fontSize: Math.min(10000, sizeVal + 2) }, 'Aumentar fonte') }, '+'),
            ]),
          ]),
          el('label', { className: 'field-label' }, ['Peso', weightSel]),
        ])
      );

      // Font Style (Normal / Itálico / Oblíquo) + Case transform
      const styleSel = el(
        'select',
        {
          className: 'studio-input',
          onChange: (ev) => {
            if (ev.target.value !== '__MIXED__') {
              const fs = ev.target.value;
              applyPatch({ fontStyle: fs, italic: fs === 'italic' }, 'Estilo tipográfico');
            }
          },
        },
        [
          ...(isMixed(vals.fontStyle) ? [el('option', { value: '__MIXED__' }, 'Misto')] : []),
          el('option', { value: 'normal' }, 'Normal'),
          el('option', { value: 'italic' }, 'Itálico'),
          el('option', { value: 'oblique' }, 'Oblíquo'),
        ]
      );
      styleSel.value = isMixed(vals.fontStyle) ? '__MIXED__' : vals.fontStyle;

      const caseSel = el(
        'select',
        {
          className: 'studio-input',
          onChange: (ev) => {
            if (ev.target.value !== '__MIXED__') applyPatch({ caseTransform: ev.target.value }, 'Caixa do trecho');
          },
        },
        [
          ...(isMixed(vals.caseTransform) ? [el('option', { value: '__MIXED__' }, 'Misto')] : []),
          el('option', { value: 'none' }, 'Normal'),
          el('option', { value: 'uppercase' }, 'MAIÚSCULAS'),
          el('option', { value: 'lowercase' }, 'minúsculas'),
          el('option', { value: 'capitalize' }, 'Capitalizar'),
        ]
      );
      caseSel.value = isMixed(vals.caseTransform) ? '__MIXED__' : vals.caseTransform;
      card.appendChild(el('div', { className: 'grid-2' }, [
        el('label', { className: 'field-label' }, ['Estilo', styleSel]),
        el('label', { className: 'field-label' }, ['Caixa', caseSel]),
      ]));

      // Toggles row: B I U S Sup Sub SmallCaps
      const mkBtn = (labelEl, title, active, mixed, onClick) =>
        el(
          'button',
          {
            className: 'node-ctx-btn',
            'data-active': String(Boolean(active)),
            'data-mixed': String(Boolean(mixed)),
            title: mixed ? `${title} (Misto)` : title,
            style: { flex: '1', justifyContent: 'center', minHeight: '30px' },
            onClick,
          },
          labelEl
        );

      card.appendChild(
        el('div', { style: { display: 'flex', gap: '4px' } }, [
          mkBtn(icon('bold', 14), 'Negrito', !isMixed(vals.bold) && vals.bold, isMixed(vals.bold), () => callbacks.onToggleStyleProp('bold')),
          mkBtn(icon('italic', 14), 'Itálico', !isMixed(vals.italic) && vals.italic, isMixed(vals.italic), () => callbacks.onToggleStyleProp('italic')),
          mkBtn(icon('underline', 14), 'Sublinhado', !isMixed(vals.underline) && vals.underline, isMixed(vals.underline), () => callbacks.onToggleStyleProp('underline')),
          mkBtn(icon('strikethrough', 14), 'Tachado', !isMixed(vals.strikethrough) && vals.strikethrough, isMixed(vals.strikethrough), () => callbacks.onToggleStyleProp('strikethrough')),
          mkBtn(icon('superscript', 14), 'Sobrescrito', !isMixed(vals.script) && vals.script === 'superscript', isMixed(vals.script), () =>
            applyPatch({ script: !isMixed(vals.script) && vals.script === 'superscript' ? 'normal' : 'superscript' }, 'Sobrescrito')
          ),
          mkBtn(icon('subscript', 14), 'Subscrito', !isMixed(vals.script) && vals.script === 'subscript', isMixed(vals.script), () =>
            applyPatch({ script: !isMixed(vals.script) && vals.script === 'subscript' ? 'normal' : 'subscript' }, 'Subscrito')
          ),
          mkBtn('SC', 'Versalete', !isMixed(vals.smallCaps) && vals.smallCaps, isMixed(vals.smallCaps), () => callbacks.onToggleStyleProp('smallCaps')),
        ])
      );

      // Colors: Solid / Gradient per run + Background Highlight
      const textMixed = isMixed(vals.color);
      const bgMixed = isMixed(vals.backgroundColor);
      const fillMixed = isMixed(vals.fillType);
      const isGrad = !fillMixed && vals.fillType === 'gradient';

      card.appendChild(
        el('div', { style: { display: 'flex', gap: '4px', alignItems: 'center' } }, [
          el('span', { style: { fontSize: '11px', color: 'var(--text-secondary)', marginRight: 'auto' } }, 'Preenchimento trecho'),
          el('button', {
            className: `node-ctx-btn`,
            'data-active': String(!fillMixed && !isGrad),
            style: { padding: '3px 8px', fontSize: '11px' },
            onClick: () => applyPatch({ fillType: 'solid' }, 'Preenchimento sólido no trecho'),
          }, 'Sólido'),
          el('button', {
            className: `node-ctx-btn`,
            'data-active': String(isGrad),
            style: { padding: '3px 8px', fontSize: '11px' },
            onClick: () => applyPatch({ fillType: 'gradient' }, 'Gradiente no trecho'),
          }, 'Gradiente'),
        ])
      );

      if (isGrad) {
        const gFrom = isMixed(vals.gradientFrom) ? '#A78BFA' : vals.gradientFrom;
        const gTo = isMixed(vals.gradientTo) ? '#38BDF8' : vals.gradientTo;
        const gAng = isMixed(vals.gradientAngle) ? 0 : Math.round(vals.gradientAngle || 0);
        card.appendChild(
          el('div', { className: 'grid-3' }, [
            el('label', { className: 'field-label' }, [
              'Cor Inicial',
              el('input', {
                type: 'color',
                value: gFrom,
                style: { width: '100%', height: '28px', padding: '0', border: 'none', background: 'none' },
                onChange: (ev) => applyPatch({ gradientFrom: ev.target.value }, 'Cor inicial do gradiente'),
              }),
            ]),
            el('label', { className: 'field-label' }, [
              'Cor Final',
              el('input', {
                type: 'color',
                value: gTo,
                style: { width: '100%', height: '28px', padding: '0', border: 'none', background: 'none' },
                onChange: (ev) => applyPatch({ gradientTo: ev.target.value }, 'Cor final do gradiente'),
              }),
            ]),
            el('label', { className: 'field-label' }, [
              'Ângulo (°)',
              el('input', {
                type: 'number',
                min: '0',
                max: '360',
                className: 'studio-input font-mono-num',
                value: String(gAng),
                onChange: (ev) => applyPatch({ gradientAngle: Number(ev.target.value) || 0 }, 'Ângulo do gradiente'),
              }),
            ]),
          ])
        );
      }

      card.appendChild(
        el('div', { className: 'grid-2' }, [
          el('label', { className: 'field-label' }, [
            textMixed ? 'Cor (Misto)' : 'Cor sólida',
            el('div', { style: { display: 'flex', gap: '4px', alignItems: 'center' } }, [
              el('input', {
                type: 'color',
                value: textMixed ? '#F8FAFC' : vals.color,
                style: { width: '28px', height: '28px', padding: '0', border: 'none', background: 'none' },
                onChange: (ev) => applyPatch({ fillType: 'solid', color: ev.target.value }, 'Cor do trecho'),
              }),
              el('span', { className: 'font-mono-num', style: { fontSize: '10.5px', flex: '1', overflow: 'hidden', textOverflow: 'ellipsis' } }, textMixed ? 'Misto' : vals.color),
              callbacks.onActivateEyedropper
                ? el(
                    'button',
                    {
                      className: 'icon-btn',
                      style: { width: '24px', height: '24px' },
                      title: 'Conta-Gotas para cor do trecho',
                      onClick: () => {
                        callbacks.onChangeColorTarget?.({ kind: 'richText', stopIndex: 0 });
                        callbacks.onActivateEyedropper?.();
                      },
                    },
                    icon('eyedropper', 12)
                  )
                : null,
            ]),
          ]),
          el('label', { className: 'field-label' }, [
            bgMixed ? 'Fundo (Misto)' : 'Cor de fundo',
            el('div', { style: { display: 'flex', gap: '4px', alignItems: 'center' } }, [
              el('input', {
                type: 'color',
                value: !bgMixed && vals.backgroundColor ? vals.backgroundColor : '#FACC15',
                style: { width: '28px', height: '28px', padding: '0', border: 'none', background: 'none' },
                onChange: (ev) => applyPatch({ backgroundColor: ev.target.value }, 'Fundo do trecho'),
              }),
              el('span', { className: 'font-mono-num', style: { fontSize: '10px', flex: '1', overflow: 'hidden', textOverflow: 'ellipsis' } }, bgMixed ? 'Misto' : vals.backgroundColor || 'Sem'),
              !bgMixed && vals.backgroundColor
                ? el('button', { className: 'icon-btn', style: { width: '22px', height: '22px' }, title: 'Remover fundo', onClick: () => applyPatch({ backgroundColor: null }, 'Remover fundo') }, icon('close', 12))
                : null,
            ]),
          ]),
        ])
      );

      // Highlight Padding (0..1000), Radius & Alignment inside fill when highlight color is set
      if (!bgMixed && vals.backgroundColor) {
        card.appendChild(buildHighlightSettingsControl(vals, applyPatch));
      }

      // Decoration style & color when underline or strikethrough is active
      const hasDeco = (!isMixed(vals.underline) && vals.underline) || (!isMixed(vals.strikethrough) && vals.strikethrough);
      if (hasDeco) {
        const decoStyleSel = el(
          'select',
          {
            className: 'studio-input',
            onChange: (ev) => {
              if (ev.target.value !== '__MIXED__') applyPatch({ decorationStyle: ev.target.value }, 'Estilo da linha');
            },
          },
          [
            ...(isMixed(vals.decorationStyle) ? [el('option', { value: '__MIXED__' }, 'Misto')] : []),
            el('option', { value: 'solid' }, 'Sólida'),
            el('option', { value: 'double' }, 'Dupla'),
            el('option', { value: 'dashed' }, 'Tracejada'),
            el('option', { value: 'dotted' }, 'Pontilhada'),
            el('option', { value: 'wavy' }, 'Ondulada'),
          ]
        );
        decoStyleSel.value = isMixed(vals.decorationStyle) ? '__MIXED__' : vals.decorationStyle || 'solid';
        const dcMixed = isMixed(vals.decorationColor);
        card.appendChild(
          el('div', { className: 'grid-2' }, [
            el('label', { className: 'field-label' }, ['Estilo linha', decoStyleSel]),
            el('label', { className: 'field-label' }, [
              'Cor linha',
              el('div', { style: { display: 'flex', gap: '4px', alignItems: 'center' } }, [
                el('input', {
                  type: 'color',
                  value: !dcMixed && vals.decorationColor ? vals.decorationColor : (textMixed ? '#38BDF8' : vals.color),
                  style: { width: '28px', height: '28px', padding: '0', border: 'none', background: 'none' },
                  onChange: (ev) => applyPatch({ decorationColor: ev.target.value }, 'Cor da decoração'),
                }),
                el('span', { className: 'font-mono-num', style: { fontSize: '10px', flex: '1' } }, dcMixed ? 'Misto' : vals.decorationColor || 'Texto'),
                !dcMixed && vals.decorationColor
                  ? el('button', { className: 'icon-btn', style: { width: '22px', height: '22px' }, title: 'Usar cor do texto', onClick: () => applyPatch({ decorationColor: null }, 'Resetar cor da decoração') }, icon('close', 12))
                  : null,
              ]),
            ]),
          ])
        );
      }
    }

    if (subTab === 'avancado') {
      const numField = (label, key, min, max, step = 1, unit = '') => {
        const mixed = isMixed(vals[key]);
        return el('label', { className: 'field-label' }, [
          label,
          el('input', {
            type: 'number',
            min: String(min),
            max: String(max),
            step: String(step),
            className: 'studio-input font-mono-num',
            placeholder: mixed ? 'Misto' : unit,
            value: mixed ? '' : String(Math.round((Number(vals[key]) || 0) * 100) / 100),
            onChange: (ev) => {
              const v = Number(ev.target.value);
              if (Number.isFinite(v)) applyPatch({ [key]: v }, label);
            },
          }),
        ]);
      };

      card.appendChild(
        el('div', { className: 'grid-2' }, [
          numField('Tracking (px)', 'letterSpacing', -20, 120, 0.5),
          numField('Esp. palavras (px)', 'wordSpacing', -20, 120, 0.5),
          numField('Escala Horiz. (%)', 'scaleX', 20, 300, 5),
          numField('Escala Vert. (%)', 'scaleY', 20, 300, 5),
          numField('Inclinação (°)', 'skewX', -35, 35, 1),
          numField('Linha de base (px)', 'baselineShift', -100, 100, 1),
          numField('Brilho trecho (px)', 'glowBlur', 0, 24, 1),
          el('label', { className: 'field-label' }, [
            'Opacidade trecho (%)',
            el('input', {
              type: 'number',
              min: '0',
              max: '100',
              step: '5',
              className: 'studio-input font-mono-num',
              placeholder: isMixed(vals.opacity) ? 'Misto' : '100',
              value: isMixed(vals.opacity) ? '' : String(Math.round((vals.opacity ?? 1) * 100)),
              onChange: (ev) => {
                const v = Math.max(0, Math.min(100, Number(ev.target.value) || 0));
                applyPatch({ opacity: v / 100 }, 'Opacidade do trecho');
              },
            }),
          ]),
        ])
      );

      // Kerning + Stroke + Glow color per run
      const kernSel = el(
        'select',
        {
          className: 'studio-input',
          onChange: (ev) => {
            if (ev.target.value !== '__MIXED__') applyPatch({ kerning: ev.target.value }, 'Kerning');
          },
        },
        [
          ...(isMixed(vals.kerning) ? [el('option', { value: '__MIXED__' }, 'Misto')] : []),
          el('option', { value: 'auto' }, 'Automático (Métrico)'),
          el('option', { value: 'none' }, 'Desativado (0)'),
        ]
      );
      kernSel.value = isMixed(vals.kerning) ? '__MIXED__' : vals.kerning;

      const scMixed = isMixed(vals.strokeColor);
      const glMixed = isMixed(vals.glowColor);
      card.appendChild(
        el('div', { className: 'grid-2' }, [
          el('label', { className: 'field-label' }, ['Kerning', kernSel]),
          numField('Contorno trecho (px)', 'strokeWidth', 0, 30, 0.5),
        ])
      );
      card.appendChild(
        el('div', { className: 'grid-2' }, [
          el('label', { className: 'field-label' }, [
            'Cor contorno',
            el('input', {
              type: 'color',
              value: scMixed ? '#000000' : vals.strokeColor,
              onChange: (ev) => applyPatch({ strokeColor: ev.target.value }, 'Cor do contorno do trecho'),
            }),
          ]),
          el('label', { className: 'field-label' }, [
            'Cor do brilho',
            el('input', {
              type: 'color',
              value: glMixed ? '#38BDF8' : vals.glowColor || '#38BDF8',
              onChange: (ev) => applyPatch({ glowColor: ev.target.value }, 'Cor do brilho no trecho'),
            }),
          ]),
        ])
      );

      // Object-level paragraph / alignment / lineHeight quick controls
      card.appendChild(el('div', { className: 'panel-title', style: { marginTop: '4px' } }, 'Parágrafo & Caixa (Objeto)'));
      const alignRow = el('div', { style: { display: 'flex', gap: '4px' } });
      [
        ['left', 'alignLeft', 'Esquerda'],
        ['center', 'alignCenter', 'Centro'],
        ['right', 'alignRight', 'Direita'],
        ['justify', 'alignJustify', 'Justificado'],
      ].forEach(([al, ic, lbl]) => {
        alignRow.appendChild(
          el(
            'button',
            {
              className: 'node-ctx-btn',
              'data-active': String(t.align === al),
              style: { flex: '1', justifyContent: 'center' },
              title: lbl,
              onClick: () => callbacks.onUpdateTextObject((o) => { o.text.align = al; }, `Alinhar texto (${lbl})`),
            },
            icon(ic, 14)
          )
        );
      });
      card.appendChild(alignRow);

      // Vertical Text (writing-mode: vertical-rl) & Glyph Orientation (Item 11)
      const isVert = t.writingMode === 'vertical-rl' || t.writingMode === 'vertical-lr';
      const orientVal = t.textOrientation === 'upright' ? 'upright' : 'mixed';
      card.appendChild(
        el('div', { style: { display: 'flex', gap: '4px', marginTop: '4px', alignItems: 'center' } }, [
          el('button', {
            className: 'node-ctx-btn',
            'data-active': String(isVert),
            style: { flex: '1', justifyContent: 'center', fontSize: '11px' },
            title: 'Alternar Texto Vertical (writing-mode: vertical-rl)',
            onClick: () => callbacks.onUpdateTextObject((o) => {
              o.text.writingMode = (o.text.writingMode === 'vertical-rl' ? 'horizontal-tb' : 'vertical-rl');
              if (o.text.writingMode === 'vertical-rl' && !o.text.textOrientation) o.text.textOrientation = 'mixed';
            }, isVert ? 'Voltar texto horizontal' : 'Ativar texto vertical'),
          }, isVert ? '↕ Texto Vertical: ON' : '→ Texto Vertical: OFF'),
          ...(isVert
            ? [el('select', {
                className: 'studio-input',
                style: { width: '108px', fontSize: '11px' },
                title: 'Orientação dos glifos no texto vertical',
                onChange: (ev) => callbacks.onUpdateTextObject((o) => {
                  o.text.textOrientation = ev.target.value;
                }, 'Orientação de glifos'),
              }, [
                el('option', { value: 'mixed', selected: orientVal === 'mixed' }, 'Misto (mixed)'),
                el('option', { value: 'upright', selected: orientVal === 'upright' }, 'Vertical (upright)'),
              ])]
            : []),
        ])
      );

      // OpenType Features Toggles (Item 12)
      const activeFamily = isMixed(vals.fontFamily) ? (t.fontFamily || 'Inter') : (vals.fontFamily || t.fontFamily || 'Inter');
      const otSupport = getCachedOpenTypeFeatures(activeFamily);
      const supportedTags = new Set(otSupport.tags || []);
      const visibleFeats = OPENTYPE_FEATURES.filter((f) => supportedTags.size === 0 || supportedTags.has(f.tag));
      if (visibleFeats.length > 0) {
        const otMap = t.openTypeFeatures || {};
        card.appendChild(el('div', {
          className: 'panel-title',
          style: { marginTop: '8px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' },
        }, [
          el('span', {}, 'Recursos OpenType'),
          el('span', { style: { fontSize: '9.5px', opacity: '0.68', fontWeight: '500' } }, otSupport.verified ? 'Detectado (GSUB/GPOS)' : 'Padrão CSS'),
        ]));
        const otGrid = el('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '4px' } });
        visibleFeats.forEach((feat) => {
          const isOn = otMap[feat.tag] === true;
          otGrid.appendChild(
            el('button', {
              className: 'node-ctx-btn',
              'data-active': String(isOn),
              style: { fontSize: '10.5px', padding: '3px 7px' },
              title: `${feat.label} ("${feat.tag}")`,
              onClick: () => callbacks.onUpdateTextObject((o) => {
                if (!o.text.openTypeFeatures) o.text.openTypeFeatures = {};
                if (o.text.openTypeFeatures[feat.tag] === true) delete o.text.openTypeFeatures[feat.tag];
                else o.text.openTypeFeatures[feat.tag] = true;
              }, `OpenType: ${feat.label}`),
            }, `${feat.label} (${feat.tag})`)
          );
        });
        card.appendChild(otGrid);
      }

      // List & Hyphenation quick row
      card.appendChild(
        el('div', { style: { display: 'flex', gap: '4px' } }, [
          el('button', {
            className: 'node-ctx-btn',
            'data-active': String(t.listType === 'bullet'),
            style: { flex: '1', justifyContent: 'center', fontSize: '11px' },
            onClick: () => callbacks.onUpdateTextObject((o) => { o.text.listType = o.text.listType === 'bullet' ? 'none' : 'bullet'; }, 'Alternar marcadores'),
          }, '• Lista'),
          el('button', {
            className: 'node-ctx-btn',
            'data-active': String(t.listType === 'numbered' || t.listType === 'number'),
            style: { flex: '1', justifyContent: 'center', fontSize: '11px' },
            onClick: () => callbacks.onUpdateTextObject((o) => { o.text.listType = (o.text.listType === 'numbered' || o.text.listType === 'number') ? 'none' : 'numbered'; }, 'Alternar numeração'),
          }, '1. Num.'),
          el('button', {
            className: 'node-ctx-btn',
            'data-active': String(Boolean(t.hyphenation)),
            style: { flex: '1', justifyContent: 'center', fontSize: '11px' },
            onClick: () => callbacks.onUpdateTextObject((o) => { o.text.hyphenation = !o.text.hyphenation; }, 'Alternar hifenização'),
          }, 'Hífen'),
        ])
      );

      card.appendChild(
        el('div', { className: 'grid-2' }, [
          el('label', { className: 'field-label' }, [
            'Entrelinha',
            el('input', {
              type: 'number',
              min: '0.7',
              max: '4',
              step: '0.05',
              className: 'studio-input font-mono-num',
              value: String(t.lineHeight || 1.3),
              onChange: (ev) => {
                const v = Math.max(0.7, Math.min(4, Number(ev.target.value) || 1.3));
                callbacks.onUpdateTextObject((o) => { o.text.lineHeight = v; }, 'Ajustar entrelinha');
              },
            }),
          ]),
          el('label', { className: 'field-label' }, [
            'Escala Sup/Sub',
            el('input', {
              type: 'number',
              min: '0.35',
              max: '0.95',
              step: '0.02',
              className: 'studio-input font-mono-num',
              value: String(t.subScale ?? 0.68),
              onChange: (ev) => {
                const v = Math.max(0.35, Math.min(0.95, Number(ev.target.value) || 0.68));
                callbacks.onUpdateTextObject((o) => { o.text.subScale = v; }, 'Ajustar escala de sub/sobrescrito');
              },
            }),
          ]),
        ])
      );
    }

    if (subTab === 'trechos') {
      // Run operations toolbar
      card.appendChild(
        el('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '4px' } }, [
          el('button', { className: 'studio-btn outline', style: { padding: '4px 7px', fontSize: '11px' }, title: 'Trecho anterior', onClick: () => callbacks.onSelectRunStep(-1) }, [icon('chevronLeft', 12), 'Ant.']),
          el('button', { className: 'studio-btn outline', style: { padding: '4px 7px', fontSize: '11px' }, title: 'Próximo trecho', onClick: () => callbacks.onSelectRunStep(1) }, ['Próx.', icon('chevronRight', 12)]),
          el('button', { className: 'studio-btn outline', style: { padding: '4px 7px', fontSize: '11px' }, title: hasRange ? 'Dividir por seleção' : 'Dividir no cursor', onClick: callbacks.onSplitRun }, [icon('split', 12), 'Dividir']),
          el('button', { className: 'studio-btn outline', style: { padding: '4px 7px', fontSize: '11px' }, title: 'Mesclar trechos adjacentes com mesmo estilo', onClick: callbacks.onMergeCompatibleRuns }, [icon('merge', 12), 'Mesclar']),
        ])
      );
      card.appendChild(
        el('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '4px' } }, [
          el('button', { className: 'studio-btn outline', style: { padding: '4px 7px', fontSize: '11px' }, onClick: callbacks.onCopyFormatting }, [icon('copy', 12), 'Copiar estilo']),
          el('button', { className: 'studio-btn outline', disabled: !copiedRichStyle, style: { padding: '4px 7px', fontSize: '11px' }, onClick: callbacks.onPasteFormatting }, [icon('wand', 12), 'Colar estilo']),
          el('button', { className: 'studio-btn outline', style: { padding: '4px 7px', fontSize: '11px' }, onClick: callbacks.onClearFormatting }, [icon('removeFormatting', 12), 'Limpar']),
        ])
      );

      // Quick typographic preset scoped to active selection or whole text
      const presetSel = el(
        'select',
        {
          className: 'studio-input',
          style: { fontSize: '11px' },
          onChange: (ev) => {
            const p = BUILT_IN_TYPOGRAPHIC_PRESETS.find((item) => item.id === ev.target.value);
            if (p) {
              applyPatch({ ...p.config, fillType: 'solid' }, `Preset "${p.name}" no trecho`);
              ev.target.value = '';
            }
          },
        },
        [
          el('option', { value: '' }, hasRange ? 'Aplicar preset na seleção...' : 'Aplicar preset tipográfico...'),
          ...BUILT_IN_TYPOGRAPHIC_PRESETS.map((p) => el('option', { value: p.id }, p.name)),
        ]
      );
      card.appendChild(presetSel);

      // Styled Run list
      const list = el('div', { className: 'rich-runs-list' });
      bounds.forEach((b) => {
        const isCurrent = isEditing && ((hasRange && b.end > s && b.start < e) || (!hasRange && s >= b.start && s <= b.end));
        const st = b.resolvedStyle;
        const badges = [];
        if (st.bold) badges.push('B');
        if (st.italic) badges.push('I');
        if (st.underline) badges.push('U');
        if (st.strikethrough) badges.push('S');
        if (st.fillType === 'gradient') badges.push('Grad');
        if (st.glowBlur > 0) badges.push('Glow');
        if (Math.abs(st.skewX || 0) > 0.5) badges.push(`${st.skewX}°`);
        if (st.script === 'superscript') badges.push('x²');
        if (st.script === 'subscript') badges.push('x₂');
        if ((st.scaleX ?? 100) !== 100 || (st.scaleY ?? 100) !== 100) badges.push(`${st.scaleX}%×${st.scaleY}%`);
        if (st.baselineShift) badges.push(`BL:${st.baselineShift > 0 ? '+' : ''}${st.baselineShift}`);

        const dotStyle =
          st.fillType === 'gradient'
            ? { background: `linear-gradient(135deg, ${st.gradientFrom || '#A78BFA'}, ${st.gradientTo || '#38BDF8'})`, flexShrink: '0' }
            : { background: st.color, flexShrink: '0' };

        const snippetStyle = {
          fontFamily: st.fontFamily,
          fontWeight: String(st.fontWeight || 400),
          fontStyle: st.fontStyle || (st.italic ? 'italic' : 'normal'),
          textDecoration: [st.underline ? 'underline' : '', st.strikethrough ? 'line-through' : ''].filter(Boolean).join(' ') || undefined,
          backgroundColor: st.backgroundColor || undefined,
          color: st.backgroundColor ? undefined : st.fillType === 'gradient' ? (st.gradientFrom || '#A78BFA') : undefined,
        };

        list.appendChild(
          el(
            'button',
            {
              className: 'rich-run-row',
              'data-active': String(Boolean(isCurrent)),
              onClick: () => callbacks.onSelectTextRange(obj.id, b.start, b.end),
            },
            [
              el('span', { className: 'font-mono-num', style: { fontSize: '10px', opacity: '0.7', minWidth: '20px' } }, `#${b.index + 1}`),
              el('span', {
                className: 'rich-color-dot',
                style: dotStyle,
              }),
              el('span', { className: 'rich-run-snippet', style: snippetStyle }, b.text.replace(/\n/g, '↵') || '(vazio)'),
              el('span', { className: 'font-mono-num', style: { fontSize: '10px', color: 'var(--text-secondary)', marginLeft: 'auto', whiteSpace: 'nowrap' } }, `${Math.round(st.fontSize)}px${badges.length ? ' · ' + badges.join(' ') : ''}`),
            ]
          )
        );
      });
      card.appendChild(list);
    }

    // Text on path quick controls preserved if attached
    if (t.textPathId) {
      const offsetLbl = el('span', {}, `Desloc. no caminho (${t.textPathOffset}%)`);
      card.appendChild(
        el('label', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' } }, [
          offsetLbl,
          el('input', {
            type: 'range',
            min: '0',
            max: '100',
            value: t.textPathOffset,
            style: { width: '96px', accentColor: 'var(--accent-primary)' },
            onInput: (ev) => {
              offsetLbl.textContent = `Desloc. no caminho (${ev.target.value}%)`;
            },
            onChange: (ev) =>
              callbacks.onUpdateTextObject((o) => {
                if (o.kind === 'text') o.text.textPathOffset = Number(ev.target.value);
              }, 'Deslocar texto no caminho'),
          }),
        ])
      );
      card.appendChild(
        el(
          'button',
          {
            className: 'studio-btn outline',
            style: { width: '100%' },
            onClick: () =>
              callbacks.onUpdateTextObject((o) => {
                if (o.kind === 'text') o.text.textPathId = null;
              }, 'Desassociar texto do caminho'),
          },
          [icon('unlink', 13), 'Remover associação ao caminho']
        )
      );
    }

    card.appendChild(
      el('div', { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px', paddingTop: '6px', borderTop: '1px solid var(--border-subtle)' } }, [
        el(
          'button',
          {
            className: 'studio-btn outline',
            style: { padding: '6px 8px', fontSize: '11px' },
            title: 'Converter caracteres em caminhos vetoriais editáveis',
            onClick: () => callbacks.onConvertTextVector?.(obj.id),
          },
          [icon('pen', 13), 'Em Vetores']
        ),
        el(
          'button',
          {
            className: 'studio-btn outline',
            style: { padding: '6px 8px', fontSize: '11px' },
            title: 'Rasterizar texto em imagem PNG com transparência',
            onClick: () => callbacks.onRasterizeText?.(obj.id),
          },
          [icon('image', 13), 'Rasterizar']
        ),
      ])
    );

    container.appendChild(card);
  }

  return { renderInto };
}
