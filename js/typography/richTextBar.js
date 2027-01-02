import { el } from '../core/dom.js';
import { AVAILABLE_FONTS } from './presets.js';
import { MIXED, inspectRangeStyles, isMixed } from './richTextEngine.js';
import { icon } from '../ui/icons.js';

function mergeTextBarValues(textObjs, isEditing, textEdit) {
  const first = textObjs[0];
  const firstText = first.text;
  const firstLen = (firstText.content || '').length;
  const s = isEditing ? Math.min(textEdit.anchor, textEdit.focus) : 0;
  const e = isEditing ? Math.max(textEdit.anchor, textEdit.focus) : firstLen;
  const baseInspected = inspectRangeStyles(firstText, s, e, isEditing ? textEdit.pendingStyle : null);
  const vals = { ...baseInspected.values };
  let alignVal = firstText.align || 'left';
  let lineHeightVal = Number.isFinite(Number(firstText.lineHeight)) ? Number(firstText.lineHeight) : 1.25;

  if (textObjs.length > 1) {
    const keys = Object.keys(vals);
    for (let i = 1; i < textObjs.length; i++) {
      const ot = textObjs[i].text;
      const oLen = (ot.content || '').length;
      const insp = inspectRangeStyles(ot, 0, oLen, null).values;
      for (const k of keys) {
        if (vals[k] !== MIXED && (insp[k] === MIXED || insp[k] !== vals[k])) {
          vals[k] = MIXED;
        }
      }
      const oAlign = ot.align || 'left';
      if (alignVal !== MIXED && oAlign !== alignVal) alignVal = MIXED;
      const oLh = Number.isFinite(Number(ot.lineHeight)) ? Number(ot.lineHeight) : 1.25;
      if (lineHeightVal !== MIXED && Math.abs(oLh - lineHeightVal) > 0.01) lineHeightVal = MIXED;
    }
  }

  return { vals, alignVal, lineHeightVal, s, e, hasRange: isEditing && e > s };
}

/**
 * Contextual Rich Text Formatting Bar (Desktop top bar + Mobile thumb strip).
 * Supports single inline text editing as well as batch formatting of 1+ selected text objects.
 */
export function buildRichTextContextBar(ctx) {
  const {
    doc,
    activeTool,
    selectedIds,
    textEdit,
    copiedRichStyle,
    isMobile,
    onApplyStylePatch,
    onApplyLineHeight,
    onToggleStyleProp,
    onCycleCase,
    onCycleAlign,
    onClearFormatting,
    onCopyFormatting,
    onPasteFormatting,
    onSelectRunStep,
    onSplitRun,
    onEnterInlineEdit,
    onExitInlineEdit,
    onOpenTextModal,
    onOpenSheet,
    onConvertTextVector,
    onRasterizeText,
  } = ctx;

  if (!doc || activeTool === 'knife' || activeTool === 'direct') return null;

  const isEditing = Boolean(textEdit?.textId && doc.objects[textEdit.textId]?.kind === 'text');
  const textObjs = isEditing
    ? [doc.objects[textEdit.textId]]
    : (Array.isArray(selectedIds) ? selectedIds : [])
        .map((id) => doc.objects[id])
        .filter((o) => o && o.kind === 'text');

  if (textObjs.length === 0) return null;

  const obj = textObjs[0];
  const isMulti = !isEditing && textObjs.length > 1;
  const { vals, alignVal, lineHeightVal, s, e, hasRange } = mergeTextBarValues(textObjs, isEditing, textEdit);

  const bar = el('div', {
    className: isMobile ? 'node-ctx-bar mobile-thumb rich-ctx-bar' : 'node-ctx-bar desktop-top rich-ctx-bar',
    'data-rich-text-bar': 'true',
    onPointerDown: (ev) => {
      // Preserve canvas text selection focus when clicking buttons
      if (!(ev.target instanceof HTMLInputElement) && !(ev.target instanceof HTMLSelectElement)) {
        ev.preventDefault();
      }
    },
  });

  // Scope tag (neutral accent style)
  const scopeLabel = isMulti
    ? `${textObjs.length} textos`
    : !isEditing
    ? 'Texto'
    : hasRange
    ? `${e - s} car.`
    : 'Cursor';
  bar.appendChild(
    el('span', { className: 'rich-scope-tag font-mono-num', title: 'Escopo atual da formatação' }, scopeLabel)
  );

  // Font Family selector
  const fontSel = el(
    'select',
    {
      className: 'studio-input node-ctx-select',
      style: { maxWidth: isMobile ? '104px' : '136px' },
      title: isMulti ? 'Família tipográfica dos textos selecionados' : 'Família tipográfica do trecho',
      onChange: (ev) => {
        if (ev.target.value !== '__MIXED__') {
          onApplyStylePatch({ fontFamily: ev.target.value }, isMulti ? 'Alterar fonte dos textos' : 'Alterar fonte do trecho');
        }
      },
    },
    [
      ...(isMixed(vals.fontFamily) ? [el('option', { value: '__MIXED__' }, 'Misto')] : []),
      ...AVAILABLE_FONTS.map((f) => el('option', { value: f }, f)),
    ]
  );
  fontSel.value = isMixed(vals.fontFamily) ? '__MIXED__' : vals.fontFamily;
  bar.appendChild(fontSel);

  // Font Weight selector
  const weightChoices = [
    [300, 'Light'],
    [400, 'Normal'],
    [500, 'Médio'],
    [600, 'Semi'],
    [700, 'Negrito'],
    [800, 'Extra'],
    [900, 'Black'],
  ];
  const weightMixed = isMixed(vals.fontWeight);
  const weightSel = el(
    'select',
    {
      className: 'studio-input node-ctx-select rich-weight-select',
      title: 'Peso da fonte',
      'aria-label': 'Peso da fonte',
      onChange: (ev) => {
        if (ev.target.value !== '__MIXED__') {
          const w = Number(ev.target.value);
          onApplyStylePatch({ fontWeight: w, bold: w >= 700 }, 'Alterar peso da fonte');
        }
      },
    },
    [
      ...(weightMixed ? [el('option', { value: '__MIXED__' }, 'Misto')] : []),
      ...weightChoices.map(([w, lbl]) => el('option', { value: String(w) }, lbl)),
    ]
  );
  weightSel.value = weightMixed ? '__MIXED__' : String(Math.round(Number(vals.fontWeight) || 600));
  bar.appendChild(weightSel);

  // Font Size stepper
  const sizeMixed = isMixed(vals.fontSize);
  const currentSize = sizeMixed ? 24 : Math.round(vals.fontSize);
  const sizeInput = el('input', {
    type: 'number',
    min: '4',
    max: '10000',
    className: 'studio-input font-mono-num rich-size-input',
    placeholder: sizeMixed ? 'Misto' : '',
    value: sizeMixed ? '' : String(currentSize),
    title: 'Tamanho da fonte (Ctrl+Shift+. / ,)',
    onChange: (ev) => {
      const v = Number(ev.target.value);
      if (v >= 4 && v <= 10000) onApplyStylePatch({ fontSize: v }, 'Alterar tamanho da fonte');
    },
  });
  bar.append(
    el('button', {
      className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
      title: 'Diminuir fonte (Ctrl+Shift+,)',
      onClick: () => onApplyStylePatch({ fontSize: Math.max(4, currentSize - 2) }, 'Diminuir fonte'),
    }, '−'),
    sizeInput,
    el('button', {
      className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
      title: 'Aumentar fonte (Ctrl+Shift+.)',
      onClick: () => onApplyStylePatch({ fontSize: Math.min(10000, currentSize + 2) }, 'Aumentar fonte'),
    }, '+')
  );

  bar.appendChild(el('span', { className: 'node-ctx-sep' }));

  // B / I / U / S toggles
  const makeToggle = (prop, icName, title, isActive, mixed) =>
    el(
      'button',
      {
        className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
        'data-active': String(Boolean(isActive)),
        'data-mixed': String(Boolean(mixed)),
        title: mixed ? `${title} (Misto)` : title,
        onClick: () => onToggleStyleProp(prop),
      },
      icon(icName, 14)
    );

  bar.append(
    makeToggle('bold', 'bold', 'Negrito (Ctrl+B)', !isMixed(vals.bold) && vals.bold, isMixed(vals.bold)),
    makeToggle('italic', 'italic', 'Itálico (Ctrl+I)', !isMixed(vals.italic) && vals.italic, isMixed(vals.italic)),
    makeToggle('underline', 'underline', 'Sublinhado (Ctrl+U)', !isMixed(vals.underline) && vals.underline, isMixed(vals.underline)),
    makeToggle('strikethrough', 'strikethrough', 'Tachado (Ctrl+Shift+X)', !isMixed(vals.strikethrough) && vals.strikethrough, isMixed(vals.strikethrough))
  );

  if (onCycleCase) {
    const caseCur = isMixed(vals.caseTransform) ? 'none' : vals.caseTransform || 'none';
    const caseText = caseCur === 'uppercase' ? 'AA' : caseCur === 'lowercase' ? 'aa' : caseCur === 'capitalize' ? 'Tt' : 'Aa';
    bar.appendChild(
      el('button', {
        className: `node-ctx-btn font-mono-num ${isMobile ? 'touch-target' : ''}`,
        'data-active': String(caseCur !== 'none'),
        style: { fontSize: '11px', fontWeight: '700', minWidth: '28px', justifyContent: 'center' },
        title: 'Alternar caixa (Normal / MAIÚSCULAS / minúsculas / Capitalizar)',
        onClick: onCycleCase,
      }, caseText)
    );
  }

  bar.appendChild(el('span', { className: 'node-ctx-sep' }));

  // Text Color / Gradient + Background Highlight Color
  const colorMixed = isMixed(vals.color);
  const fillTypeMixed = isMixed(vals.fillType);
  const isGradRun = !fillTypeMixed && vals.fillType === 'gradient';
  const dotBg = isGradRun
    ? `linear-gradient(135deg, ${isMixed(vals.gradientFrom) ? '#A78BFA' : vals.gradientFrom}, ${isMixed(vals.gradientTo) ? '#38BDF8' : vals.gradientTo})`
    : colorMixed
    ? 'linear-gradient(135deg,#F8FAFC 50%,#8B5CF6 50%)'
    : vals.color;

  const textColorWrap = el('label', {
    className: `node-ctx-btn rich-color-pill ${isMobile ? 'touch-target' : ''}`,
    title: colorMixed ? 'Cor do texto (Misto)' : 'Cor do texto',
  }, [
    el('span', {
      className: 'rich-color-dot',
      style: { background: dotBg },
    }),
    el('span', {}, 'A'),
    el('input', {
      type: 'color',
      className: 'sr-color-input',
      value: colorMixed ? '#F8FAFC' : vals.color,
      onChange: (ev) => onApplyStylePatch({ fillType: 'solid', color: ev.target.value }, 'Alterar cor do texto'),
    }),
  ]);

  const gradToggleBtn = el('button', {
    className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
    'data-active': String(isGradRun),
    style: { fontSize: '11px', fontWeight: '600', padding: '0 6px' },
    title: 'Alternar gradiente no trecho',
    onClick: () =>
      onApplyStylePatch(
        { fillType: isGradRun ? 'solid' : 'gradient' },
        isGradRun ? 'Cor sólida no trecho' : 'Gradiente no trecho'
      ),
  }, 'Grad.');

  const bgMixed = isMixed(vals.backgroundColor);
  const hasBg = !bgMixed && Boolean(vals.backgroundColor);
  const bgColorWrap = el('label', {
    className: `node-ctx-btn rich-color-pill ${isMobile ? 'touch-target' : ''}`,
    'data-active': String(hasBg),
    title: bgMixed ? 'Cor de fundo do trecho (Misto)' : 'Cor de fundo / destaque do trecho',
  }, [
    icon('highlighter', 14),
    el('span', {
      className: 'rich-color-dot',
      style: {
        background: bgMixed
          ? 'linear-gradient(135deg,#FACC15 50%,#38BDF8 50%)'
          : vals.backgroundColor || 'transparent',
        border: '1px solid var(--border-strong)',
      },
    }),
    el('input', {
      type: 'color',
      className: 'sr-color-input',
      value: !bgMixed && vals.backgroundColor ? vals.backgroundColor : '#FACC15',
      onChange: (ev) => onApplyStylePatch({ backgroundColor: ev.target.value }, 'Aplicar destaque no trecho'),
    }),
  ]);

  bar.append(textColorWrap, gradToggleBtn, bgColorWrap);
  if (hasBg || bgMixed) {
    bar.appendChild(
      el('button', {
        className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
        title: 'Remover fundo do trecho',
        onClick: () => onApplyStylePatch({ backgroundColor: null }, 'Remover destaque do trecho'),
      }, icon('close', 13))
    );
  }

  bar.appendChild(el('span', { className: 'node-ctx-sep' }));

  // Align quick cycler + Line Height + Letter Spacing + Superscript / Subscript
  if (onCycleAlign) {
    const alignIconMap = { left: 'alignLeft', center: 'alignCenter', right: 'alignRight', justify: 'alignJustify' };
    const alignTitleMap = { left: 'Esquerda', center: 'Centro', right: 'Direita', justify: 'Justificado' };
    const curAl = isMixed(alignVal) ? 'left' : alignVal || 'left';
    bar.appendChild(
      el('button', {
        className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
        'data-mixed': String(isMixed(alignVal)),
        title: isMixed(alignVal)
          ? 'Alinhamento (Misto — clique para unificar)'
          : `Alinhamento: ${alignTitleMap[curAl] || 'Esquerda'} (clique para alternar)`,
        onClick: onCycleAlign,
      }, icon(alignIconMap[curAl] || 'alignLeft', 14))
    );
  }

  // Letter spacing (tracking) micro input
  const lsMixed = isMixed(vals.letterSpacing);
  const lsInput = el('input', {
    type: 'number',
    min: '-20',
    max: '200',
    step: '0.5',
    className: 'studio-input font-mono-num rich-micro-input',
    placeholder: lsMixed ? '—' : '0',
    value: lsMixed ? '' : String(Math.round((Number(vals.letterSpacing) || 0) * 10) / 10),
    title: 'Espaçamento entre letras (px)',
    'aria-label': 'Espaçamento entre letras',
    onChange: (ev) => {
      const v = Number(ev.target.value);
      if (Number.isFinite(v) && v >= -20 && v <= 200) {
        onApplyStylePatch({ letterSpacing: v }, 'Ajustar espaçamento entre letras');
      }
    },
  });
  bar.appendChild(
    el('label', { className: 'rich-micro-wrap', title: 'Espaçamento entre letras (px)' }, [
      el('span', { className: 'rich-micro-label' }, 'AV'),
      lsInput,
    ])
  );

  // Line height micro input
  if (onApplyLineHeight) {
    const lhMixed = isMixed(lineHeightVal);
    const lhInput = el('input', {
      type: 'number',
      min: '0.6',
      max: '5',
      step: '0.05',
      className: 'studio-input font-mono-num rich-micro-input',
      placeholder: lhMixed ? '—' : '1.25',
      value: lhMixed ? '' : String(Math.round((Number(lineHeightVal) || 1.25) * 100) / 100),
      title: 'Altura da linha (entrelinha)',
      'aria-label': 'Altura da linha',
      onChange: (ev) => {
        const v = Number(ev.target.value);
        if (Number.isFinite(v) && v >= 0.6 && v <= 5) {
          onApplyLineHeight(v);
        }
      },
    });
    bar.appendChild(
      el('label', { className: 'rich-micro-wrap', title: 'Altura da linha (entrelinha)' }, [
        el('span', { className: 'rich-micro-label' }, 'LH'),
        lhInput,
      ])
    );
  }

  const scriptMixed = isMixed(vals.script);
  bar.append(
    el('button', {
      className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
      'data-active': String(!scriptMixed && vals.script === 'superscript'),
      title: 'Sobrescrito',
      onClick: () =>
        onApplyStylePatch(
          { script: !scriptMixed && vals.script === 'superscript' ? 'normal' : 'superscript' },
          'Sobrescrito'
        ),
    }, icon('superscript', 14)),
    el('button', {
      className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
      'data-active': String(!scriptMixed && vals.script === 'subscript'),
      title: 'Subscrito',
      onClick: () =>
        onApplyStylePatch(
          { script: !scriptMixed && vals.script === 'subscript' ? 'normal' : 'subscript' },
          'Subscrito'
        ),
    }, icon('subscript', 14))
  );

  bar.appendChild(el('span', { className: 'node-ctx-sep' }));

  // Copy / Paste / Clear formatting & Run ops
  bar.append(
    el('button', {
      className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
      title: isMulti ? 'Copiar formatação do 1º texto' : 'Copiar formatação do trecho (Ctrl+Shift+C)',
      onClick: onCopyFormatting,
    }, icon('copy', 14)),
    el('button', {
      className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
      disabled: !copiedRichStyle,
      title: isMulti ? 'Colar formatação em todos os textos' : 'Colar formatação copiada (Ctrl+Shift+V)',
      onClick: onPasteFormatting,
    }, icon('wand', 14)),
    el('button', {
      className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
      title: isMulti ? 'Limpar formatação dos textos' : 'Limpar formatação do trecho (Ctrl+\\)',
      onClick: onClearFormatting,
    }, icon('removeFormatting', 14))
  );

  if (!isMobile && !isMulti) {
    bar.append(
      el('button', {
        className: 'node-ctx-btn',
        title: 'Trecho anterior',
        onClick: () => onSelectRunStep(-1),
      }, icon('chevronLeft', 13)),
      el('button', {
        className: 'node-ctx-btn',
        title: 'Próximo trecho',
        onClick: () => onSelectRunStep(1),
      }, icon('chevronRight', 13)),
      el('button', {
        className: 'node-ctx-btn',
        title: hasRange ? 'Dividir trecho por seleção' : 'Dividir trecho no cursor',
        onClick: onSplitRun,
      }, icon('split', 13))
    );
  }

  bar.appendChild(el('span', { className: 'node-ctx-sep' }));

  if (!isMulti) {
    if (!isEditing) {
      bar.appendChild(
        el('button', {
          className: `node-ctx-btn primary ${isMobile ? 'touch-target' : ''}`,
          title: 'Editar texto diretamente no canvas',
          onClick: () => onEnterInlineEdit(obj.id),
        }, [icon('text', 14), el('span', {}, isMobile ? 'Editar' : 'Editar no Canvas')])
      );
    } else {
      bar.appendChild(
        el('button', {
          className: `node-ctx-btn primary ${isMobile ? 'touch-target' : ''}`,
          title: 'Concluir edição (Esc)',
          onClick: onExitInlineEdit,
        }, [icon('check', 14), el('span', {}, 'Concluir')])
      );
    }

    if (onConvertTextVector) {
      bar.appendChild(
        el('button', {
          className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
          title: 'Converter em objetos vetoriais (curvas editáveis)',
          onClick: () => onConvertTextVector(obj.id),
        }, [icon('pen', 14), ...(isMobile ? [] : [el('span', {}, 'Vetores')])])
      );
    }

    if (onRasterizeText) {
      bar.appendChild(
        el('button', {
          className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
          title: 'Rasterizar texto em PNG transparente',
          onClick: () => onRasterizeText(obj.id),
        }, [icon('image', 14), ...(isMobile ? [] : [el('span', {}, 'Raster')])])
      );
    }
  }

  bar.appendChild(
    el('button', {
      className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
      title: isMobile ? 'Mais opções tipográficas' : isMulti ? 'Abrir propriedades tipográficas' : 'Abrir editor expandido / revisão',
      onClick: () => (isMobile || isMulti ? onOpenSheet?.('propriedades') : onOpenTextModal?.(obj.id)),
    }, [icon('sliders', 14), ...(isMobile || isMulti ? [el('span', {}, 'Mais')] : [])])
  );

  return bar;
}
