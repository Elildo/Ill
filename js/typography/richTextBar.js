import { el } from '../core/dom.js';
import { AVAILABLE_FONTS } from './presets.js';
import { inspectRangeStyles, isMixed } from './richTextEngine.js';
import { icon } from '../ui/icons.js';

/**
 * Contextual Rich Text Formatting Bar (Desktop top bar + Mobile thumb strip)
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

  const targetId = textEdit?.textId || (selectedIds.length === 1 ? selectedIds[0] : null);
  const obj = targetId ? doc.objects[targetId] : null;
  if (!obj || obj.kind !== 'text') return null;

  const t = obj.text;
  const isEditing = Boolean(textEdit && textEdit.textId === obj.id);
  const len = (t.content || '').length;
  const s = isEditing ? Math.min(textEdit.anchor, textEdit.focus) : 0;
  const e = isEditing ? Math.max(textEdit.anchor, textEdit.focus) : len;
  const hasRange = isEditing && e > s;

  const inspected = inspectRangeStyles(t, s, e, isEditing ? textEdit.pendingStyle : null);
  const vals = inspected.values;

  const bar = el('div', {
    className: isMobile ? 'node-ctx-bar mobile-thumb rich-ctx-bar' : 'node-ctx-bar desktop-top rich-ctx-bar',
    onPointerDown: (ev) => {
      // Preserve canvas text selection focus when clicking buttons
      if (!(ev.target instanceof HTMLInputElement) && !(ev.target instanceof HTMLSelectElement)) {
        ev.preventDefault();
      }
    },
  });

  // Scope tag (neutral accent style)
  const scopeLabel = !isEditing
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
      title: 'Família tipográfica do trecho',
      onChange: (ev) => {
        if (ev.target.value !== '__MIXED__') {
          onApplyStylePatch({ fontFamily: ev.target.value }, 'Alterar fonte do trecho');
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

  // Align quick cycler + Superscript / Subscript
  if (onCycleAlign) {
    const alignIconMap = { left: 'alignLeft', center: 'alignCenter', right: 'alignRight', justify: 'alignJustify' };
    const alignTitleMap = { left: 'Esquerda', center: 'Centro', right: 'Direita', justify: 'Justificado' };
    const curAl = t.align || 'left';
    bar.appendChild(
      el('button', {
        className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
        title: `Alinhamento: ${alignTitleMap[curAl] || 'Esquerda'} (clique para alternar)`,
        onClick: onCycleAlign,
      }, icon(alignIconMap[curAl] || 'alignLeft', 14))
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
      title: 'Copiar formatação do trecho (Ctrl+Shift+C)',
      onClick: onCopyFormatting,
    }, icon('copy', 14)),
    el('button', {
      className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
      disabled: !copiedRichStyle,
      title: 'Colar formatação copiada (Ctrl+Shift+V)',
      onClick: onPasteFormatting,
    }, icon('wand', 14)),
    el('button', {
      className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
      title: 'Limpar formatação do trecho (Ctrl+\\)',
      onClick: onClearFormatting,
    }, icon('removeFormatting', 14))
  );

  if (!isMobile) {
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

  bar.appendChild(
    el('button', {
      className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
      title: isMobile ? 'Mais opções tipográficas' : 'Abrir editor expandido / revisão',
      onClick: () => (isMobile ? onOpenSheet?.('propriedades') : onOpenTextModal?.(obj.id)),
    }, [icon('sliders', 14), ...(isMobile ? [el('span', {}, 'Mais')] : [])])
  );

  return bar;
}
