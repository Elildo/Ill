import { el, svgEl } from '../core/dom.js';
import { createId } from '../core/id.js';
import { cloneDeep } from '../core/objectManager.js';
import { studioDB } from '../storage/indexedDB.js';
import { icon } from '../ui/icons.js';
import { bindPanelScrollMemory, preserveScrollDuring } from '../ui/scrollMemory.js';
import { AVAILABLE_FONTS, BUILT_IN_TYPOGRAPHIC_PRESETS } from './presets.js';
import {
  applyStyleToRange,
  clearFormattingInRange,
  inspectRangeStyles,
  isMixed,
  normalizeTextConfig,
  replaceRangeInRuns,
} from './richTextEngine.js';
import { checkPortugueseSpelling } from './spellcheckPt.js';
import { buildHighlightSettingsControl } from './richTextPanel.js';
import { computeLineHighlightRects, layoutTextBox, resolveStyledSegments } from './textRenderer.js';

export function openTextEditorModal({ textObject, onApply, onCancel }) {
  let draft = normalizeTextConfig(cloneDeep(textObject.text));
  let lastContent = draft.content;
  let boxWidth = textObject.transform.width;
  let boxHeight = textObject.transform.height;
  let activeTab = 'caractere';
  let selRange = { start: 0, end: 0 };
  let findQuery = '';
  let replaceQuery = '';
  let ignoredWords = [];
  let savedStyles = [];
  let newStyleName = '';
  let showLinkInput = false;
  let linkUrlDraft = 'https://';

  const overlay = el('div', { className: 'text-editor-overlay' });

  const previewSvgWrap = el('div', { className: 'text-preview-box' });
  const rangeLabel = el('span');
  const statsLabel = el('span', { className: 'text-editor-stats' });
  const clearSpansBtn = el('button', {
    className: 'studio-btn',
    style: { padding: '2px 8px', fontSize: '11px', color: 'var(--accent-bright)' },
    onClick: () => {
      const s = hasRangeSelection() ? selRange.start : 0;
      const e = hasRangeSelection() ? selRange.end : draft.content.length;
      clearFormattingInRange(draft, s, e);
      renderPreviewAndInputState();
      renderTabBody();
    },
  });

  const textarea = el('textarea', {
    className: 'studio-input',
    rows: '3',
    lang: 'pt-BR',
    placeholder: 'Digite o conteúdo do texto...',
    style: { resize: 'none', width: '100%' },
  });
  textarea.value = draft.content;
  textarea.spellcheck = !!draft.spellcheckEnabled;

  const computeDiff = (oldStr, newStr) => {
    let p = 0;
    const m = Math.min(oldStr.length, newStr.length);
    while (p < m && oldStr[p] === newStr[p]) p++;
    let s = 0;
    while (s < oldStr.length - p && s < newStr.length - p && oldStr[oldStr.length - 1 - s] === newStr[newStr.length - 1 - s]) s++;
    return { start: p, delCount: oldStr.length - p - s, ins: newStr.slice(p, newStr.length - s) };
  };

  const syncSelection = () => {
    selRange = { start: textarea.selectionStart ?? 0, end: textarea.selectionEnd ?? 0 };
    renderSelectionInfo();
    if (activeTab === 'caractere') renderTabBody();
  };

  textarea.addEventListener('input', () => {
    const newVal = textarea.value;
    if (newVal !== lastContent) {
      const d = computeDiff(lastContent, newVal);
      replaceRangeInRuns(draft, d.start, d.start + d.delCount, d.ins);
      lastContent = draft.content;
    }
    selRange = { start: textarea.selectionStart ?? 0, end: textarea.selectionEnd ?? 0 };
    renderSelectionInfo();
    renderPreview();
    renderSpellcheck();
  });
  textarea.addEventListener('select', syncSelection);
  textarea.addEventListener('keyup', syncSelection);
  textarea.addEventListener('mouseup', syncSelection);

  const spellStrip = el('div', {
    style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px', marginTop: '8px', fontSize: '11px' },
  });

  const tabsRow = el('div', { className: 'text-tabs-grid' });
  const tabBody = el('div', { className: 'panel-scroll' });
  let lastTabScrollKey = `textEditor:tab:${activeTab}`;
  bindPanelScrollMemory(tabBody, lastTabScrollKey, { restore: false });

  const hasRangeSelection = () => selRange.end > selRange.start;

  const applyRichOrGlobal = (spanPatch, globalPatch) => {
    const patch = Object.keys(spanPatch || {}).length > 0 ? spanPatch : globalPatch;
    const s = hasRangeSelection() ? selRange.start : 0;
    const e = hasRangeSelection() ? selRange.end : draft.content.length;
    applyStyleToRange(draft, s, e, patch);
    renderPreviewAndInputState();
    renderTabBody();
  };

  function renderSelectionInfo() {
    const textStr = draft.content || '';
    const chars = textStr.length;
    const words = textStr.trim() ? textStr.trim().split(/\s+/).length : 0;
    const runCount = (draft.runs || []).length;
    statsLabel.textContent = `${chars} car. · ${words} pal. · ${runCount} ${runCount === 1 ? 'trecho' : 'trechos'}`;
    rangeLabel.textContent = hasRangeSelection()
      ? `Seleção (${selRange.start}–${selRange.end}): aplicando apenas ao trecho`
      : `Texto completo — selecione parte do texto para Rich Text`;
    if (runCount > 1 || hasRangeSelection()) {
      clearSpansBtn.style.display = 'inline-flex';
      clearSpansBtn.textContent = hasRangeSelection() ? 'Limpar seleção' : `Limpar trechos (${runCount})`;
    } else {
      clearSpansBtn.style.display = 'none';
    }
  }

  function renderSpellcheck() {
    spellStrip.innerHTML = '';
    if (!draft.spellcheckEnabled) return;
    const issues = checkPortugueseSpelling(draft.content, ignoredWords);
    if (issues.length === 0) return;

    spellStrip.appendChild(el('span', { style: { color: 'var(--warning)', fontWeight: '600' } }, 'Ortografia PT:'));
    issues.slice(0, 4).forEach((issue) => {
      const chip = el('div', { className: 'spellcheck-chip' }, [
        el('span', { className: 'spellcheck-error-word' }, issue.word),
        ...issue.suggestions.slice(0, 2).map((sug) =>
          el('button', {
            className: 'studio-btn',
            style: { padding: '2px 6px', fontSize: '11px', background: 'var(--accent-soft)', color: 'var(--accent-bright)' },
            onClick: () => {
              replaceRangeInRuns(draft, issue.start, issue.end, sug);
              lastContent = draft.content;
              textarea.value = draft.content;
              renderPreview();
              renderSpellcheck();
            },
          }, sug)
        ),
        el('button', {
          style: { color: 'var(--text-muted)', fontSize: '11px' },
          onClick: () => {
            ignoredWords.push(issue.word.toLowerCase());
            renderSpellcheck();
          },
        }, 'Ignorar'),
      ]);
      spellStrip.appendChild(chip);
    });
  }

  function renderPreview() {
    previewSvgWrap.innerHTML = '';
    const previewW = Math.max(240, boxWidth);
    const previewH = Math.max(110, boxHeight);
    const gradRad = ((draft.gradientAngle || 0) * Math.PI) / 180;
    const gx1 = 50 - 50 * Math.cos(gradRad);
    const gy1 = 50 - 50 * Math.sin(gradRad);
    const gx2 = 50 + 50 * Math.cos(gradRad);
    const gy2 = 50 + 50 * Math.sin(gradRad);

    const defs = svgEl('defs');
    if (draft.fillMode === 'gradient') {
      const lg = svgEl('linearGradient', {
        id: 'preview_tgrad',
        x1: `${gx1}%`,
        y1: `${gy1}%`,
        x2: `${gx2}%`,
        y2: `${gy2}%`,
      });
      draft.gradientStops.forEach((s) => {
        lg.appendChild(svgEl('stop', { offset: `${s.offset * 100}%`, 'stop-color': s.color, 'stop-opacity': s.opacity }));
      });
      defs.appendChild(lg);
    }
    if (draft.shadowEnabled) {
      const flt = svgEl('filter', { id: 'preview_tsh', x: '-30%', y: '-30%', width: '160%', height: '160%' }, [
        svgEl('feDropShadow', {
          dx: draft.shadowOffsetX,
          dy: draft.shadowOffsetY,
          stdDeviation: draft.shadowBlur / 2,
          'flood-color': draft.shadowColor,
          'flood-opacity': draft.shadowOpacity,
        }),
      ]);
      defs.appendChild(flt);
    }
    if (Math.abs(draft.arcAmount) > 1) {
      defs.appendChild(
        svgEl('path', {
          id: 'preview_tarc',
          d: `M 0 ${previewH * 0.65} Q ${previewW / 2} ${previewH * 0.65 - (draft.arcAmount / 100) * (previewH * 0.8)} ${previewW} ${previewH * 0.65}`,
        })
      );
    }

    const runGradCache = new Map();
    const runGlowCache = new Map();
    const resolveSegFill = (seg) => {
      if (draft.fillMode === 'gradient') return 'url(#preview_tgrad)';
      if (seg.fillType !== 'gradient') return seg.color;
      const key = `${seg.gradientFrom}|${seg.gradientTo}|${seg.gradientAngle || 0}`;
      let gid = runGradCache.get(key);
      if (!gid) {
        gid = `preview_trungrad_${runGradCache.size}`;
        runGradCache.set(key, gid);
        const rad = ((seg.gradientAngle || 0) * Math.PI) / 180;
        defs.appendChild(
          svgEl('linearGradient', {
            id: gid,
            x1: `${50 - 50 * Math.cos(rad)}%`,
            y1: `${50 - 50 * Math.sin(rad)}%`,
            x2: `${50 + 50 * Math.cos(rad)}%`,
            y2: `${50 + 50 * Math.sin(rad)}%`,
          }, [
            svgEl('stop', { offset: '0%', 'stop-color': seg.gradientFrom || '#A78BFA', 'stop-opacity': 1 }),
            svgEl('stop', { offset: '100%', 'stop-color': seg.gradientTo || '#38BDF8', 'stop-opacity': 1 }),
          ])
        );
      }
      return `url(#${gid})`;
    };

    const resolveSegGlowFilter = (seg) => {
      if (!(seg.glowBlur > 0)) return undefined;
      const key = `${seg.glowColor || '#38BDF8'}|${Number(seg.glowBlur).toFixed(1)}`;
      let fid = runGlowCache.get(key);
      if (!fid) {
        fid = `preview_trunglow_${runGlowCache.size}`;
        runGlowCache.set(key, fid);
        defs.appendChild(
          svgEl('filter', { id: fid, x: '-40%', y: '-40%', width: '180%', height: '180%' }, [
            svgEl('feDropShadow', {
              dx: 0,
              dy: 0,
              stdDeviation: Math.max(0.5, seg.glowBlur / 2),
              'flood-color': seg.glowColor || '#38BDF8',
              'flood-opacity': 0.9,
            }),
          ])
        );
      }
      return `url(#${fid})`;
    };

    const buildDecoStyle = (seg, hasDeco) => {
      if (!hasDeco) return undefined;
      const st = {};
      if (seg.decorationStyle && seg.decorationStyle !== 'solid') st.textDecorationStyle = seg.decorationStyle;
      if (seg.decorationColor) st.textDecorationColor = seg.decorationColor;
      return Object.keys(st).length > 0 ? st : undefined;
    };

    const g = svgEl('g', { filter: draft.shadowEnabled ? 'url(#preview_tsh)' : undefined });
    const appendPreviewTspans = (parent, segs, stripNewlines = false, lineForJustify = null) => {
      let prevDy = 0;
      const isJustified = Boolean(lineForJustify?.isJustified);
      segs.forEach((seg) => {
        const txt = stripNewlines ? seg.text.replace(/\n+/g, ' ') : seg.text;
        if (!txt) return;
        const deco = [seg.underline ? 'underline' : '', seg.strikethrough ? 'line-through' : ''].filter(Boolean).join(' ');
        const targetDy = seg.baselineDy || 0;
        const deltaDy = targetDy - prevDy;
        prevDy = targetDy;
        const attrs = {
          'font-family': seg.fontFamily,
          'font-size': seg.effectiveFontSize,
          'font-weight': seg.fontWeight,
          'font-style': seg.fontStyle || (seg.italic ? 'italic' : 'normal'),
          'font-variant': seg.smallCaps ? 'small-caps' : 'normal',
          'text-decoration': deco || undefined,
          style: buildDecoStyle(seg, Boolean(deco)),
          'letter-spacing': seg.letterSpacing,
          'word-spacing': seg.wordSpacing || 0,
          fill: resolveSegFill(seg),
          'fill-opacity': seg.opacity !== undefined && seg.opacity < 1 ? seg.opacity : undefined,
          stroke: seg.strokeWidth > 0 ? seg.strokeColor : 'none',
          'stroke-width': seg.strokeWidth > 0 ? seg.strokeWidth : 0,
          'paint-order': seg.strokeWidth > 0 ? 'stroke fill' : undefined,
        };
        if (isJustified) {
          attrs.x = seg.x;
          attrs.y = lineForJustify.y + targetDy;
        } else if (Math.abs(deltaDy) > 0.01) {
          attrs.dy = Number(deltaDy.toFixed(2));
        }
        parent.appendChild(svgEl('tspan', attrs, txt));
      });
    };

    if (Math.abs(draft.arcAmount) > 1) {
      const tp = svgEl('textPath', { href: '#preview_tarc', startOffset: '50%' });
      appendPreviewTspans(tp, resolveStyledSegments(draft, 1), true);
      const tEl = svgEl('text', {
        'xml:space': 'preserve',
        fill: draft.fillMode === 'gradient' ? 'url(#preview_tgrad)' : draft.color,
        'text-anchor': 'middle',
      }, [tp]);
      g.appendChild(tEl);
    } else {
      const { lines } = layoutTextBox(draft, boxWidth, boxHeight);
      lines.forEach((line) => {
        computeLineHighlightRects(line).forEach((hr) => {
          g.appendChild(svgEl('rect', {
            x: hr.x,
            y: hr.y,
            width: hr.width,
            height: hr.height,
            rx: hr.rx,
            fill: hr.fill,
            'fill-opacity': hr.opacity,
          }));
        });
        const needsPerSeg = line.segments.some(
          (s) =>
            Math.abs((s.scaleX ?? 100) - 100) > 0.1 ||
            Math.abs((s.scaleY ?? 100) - 100) > 0.1 ||
            Math.abs(s.skewX || 0) > 0.1 ||
            (s.glowBlur || 0) > 0
        );
        if (!needsPerSeg) {
          const tEl = svgEl('text', {
            x: line.xStart,
            y: line.y,
            'text-anchor': 'start',
            'xml:space': 'preserve',
          });
          appendPreviewTspans(tEl, line.segments, false, line);
          g.appendChild(tEl);
        } else {
          line.segments.forEach((seg) => {
            if (!seg.text) return;
            const sx = (seg.scaleX ?? 100) / 100;
            const sy = (seg.scaleY ?? 100) / 100;
            const sk = seg.skewX || 0;
            const segY = line.y + (seg.baselineDy || 0);
            const deco = [seg.underline ? 'underline' : '', seg.strikethrough ? 'line-through' : ''].filter(Boolean).join(' ');
            const txParts = [`translate(${seg.x}, ${segY})`];
            if (Math.abs(sk) > 0.1) txParts.push(`skewX(${-sk})`);
            if (Math.abs(sx - 1) > 0.001 || Math.abs(sy - 1) > 0.001) txParts.push(`scale(${sx}, ${sy})`);
            g.appendChild(svgEl('text', {
              x: 0,
              y: 0,
              transform: txParts.join(' '),
              filter: resolveSegGlowFilter(seg),
              'text-anchor': 'start',
              'xml:space': 'preserve',
              'font-family': seg.fontFamily,
              'font-size': seg.effectiveFontSize,
              'font-weight': seg.fontWeight,
              'font-style': seg.fontStyle || (seg.italic ? 'italic' : 'normal'),
              'font-variant': seg.smallCaps ? 'small-caps' : 'normal',
              'text-decoration': deco || undefined,
              style: buildDecoStyle(seg, Boolean(deco)),
              'letter-spacing': (seg.letterSpacing || 0) / Math.max(0.1, sx),
              'word-spacing': (seg.wordSpacing || 0) / Math.max(0.1, sx),
              fill: resolveSegFill(seg),
              'fill-opacity': seg.opacity !== undefined && seg.opacity < 1 ? seg.opacity : undefined,
              stroke: seg.strokeWidth > 0 ? seg.strokeColor : 'none',
              'stroke-width': seg.strokeWidth > 0 ? seg.strokeWidth : 0,
              'paint-order': seg.strokeWidth > 0 ? 'stroke fill' : undefined,
            }, seg.text));
          });
        }
      });
    }

    const svg = svgEl('svg', {
      width: Math.min(680, previewW),
      height: Math.min(340, previewH),
      viewBox: `0 0 ${previewW} ${previewH}`,
      style: { display: 'block' },
    }, [defs, g]);

    previewSvgWrap.appendChild(svg);
  }

  function renderPreviewAndInputState() {
    textarea.spellcheck = !!draft.spellcheckEnabled;
    renderSelectionInfo();
    renderPreview();
    renderSpellcheck();
  }

  function renderTabs() {
    tabsRow.innerHTML = '';
    [
      ['caractere', 'Caractere'],
      ['paragrafo', 'Parágrafo'],
      ['avancado', 'Avançado'],
      ['aparencia', 'Aparência'],
    ].forEach(([id, label]) => {
      tabsRow.appendChild(
        el('button', {
          className: 'text-tab-btn',
          'data-active': String(activeTab === id),
          onClick: () => {
            activeTab = id;
            renderTabs();
            renderTabBody();
          },
        }, label)
      );
    });
  }

  function renderTabBody() {
    const prevKey = lastTabScrollKey;
    const nextKey = `textEditor:tab:${activeTab}`;
    lastTabScrollKey = nextKey;
    preserveScrollDuring(tabBody, nextKey, renderTabBodyContent, prevKey);
  }

  function renderTabBodyContent() {
    tabBody.innerHTML = '';

    if (activeTab === 'caractere') {
      const s = hasRangeSelection() ? selRange.start : 0;
      const e = hasRangeSelection() ? selRange.end : draft.content.length;
      const vals = inspectRangeStyles(draft, s, e).values;

      const fontSelect = el('select', {
        className: 'studio-input',
        onChange: (ev) => {
          if (ev.target.value !== '__MIXED__') applyRichOrGlobal({ fontFamily: ev.target.value }, {});
        },
      }, [
        ...(isMixed(vals.fontFamily) ? [el('option', { value: '__MIXED__' }, 'Misto')] : []),
        ...AVAILABLE_FONTS.map((f) => el('option', { value: f, style: { fontFamily: f } }, f)),
      ]);
      fontSelect.value = isMixed(vals.fontFamily) ? '__MIXED__' : vals.fontFamily;

      const sizeMixed = isMixed(vals.fontSize);
      const sizeInput = el('input', {
        type: 'number',
        min: '6',
        max: '10000',
        placeholder: sizeMixed ? 'Misto' : '',
        value: sizeMixed ? '' : String(Math.round(vals.fontSize)),
        className: 'studio-input font-mono-num',
        onChange: (ev) => {
          const v = Math.max(6, Math.min(10000, Number(ev.target.value) || 12));
          applyRichOrGlobal({ fontSize: v }, {});
        },
      });

      const weightSelect = el('select', {
        className: 'studio-input',
        onChange: (ev) => {
          if (ev.target.value !== '__MIXED__') {
            const v = Number(ev.target.value);
            applyRichOrGlobal({ fontWeight: v, bold: v >= 700 }, {});
          }
        },
      }, [
        ...(isMixed(vals.fontWeight) ? [el('option', { value: '__MIXED__' }, 'Misto')] : []),
        el('option', { value: '400' }, 'Regular (400)'),
        el('option', { value: '500' }, 'Médio (500)'),
        el('option', { value: '600' }, 'Semi-Negrito (600)'),
        el('option', { value: '700' }, 'Negrito (700)'),
      ]);
      weightSelect.value = isMixed(vals.fontWeight) ? '__MIXED__' : String(vals.fontWeight);

      const topGrid = el('div', { className: 'grid-2' }, [
        el('label', { className: 'field-label', style: { gridColumn: 'span 2' } }, ['Família tipográfica', fontSelect]),
        el('label', { className: 'field-label' }, ['Tamanho (px)', sizeInput]),
        el('label', { className: 'field-label' }, ['Peso', weightSelect]),
      ]);

      const bActive = !isMixed(vals.bold) && vals.bold;
      const iActive = !isMixed(vals.italic) && vals.italic;
      const uActive = !isMixed(vals.underline) && vals.underline;
      const sActive = !isMixed(vals.strikethrough) && vals.strikethrough;
      const inlineRow = el('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '6px' } }, [
        el('button', {
          className: `studio-btn touch-target ${bActive ? 'active' : 'outline'}`,
          'data-mixed': String(isMixed(vals.bold)),
          title: 'Negrito',
          onClick: () => applyRichOrGlobal({ bold: !bActive }, {}),
        }, icon('bold', 15)),
        el('button', {
          className: `studio-btn touch-target ${iActive ? 'active' : 'outline'}`,
          'data-mixed': String(isMixed(vals.italic)),
          title: 'Itálico',
          onClick: () => applyRichOrGlobal({ italic: !iActive, fontStyle: !iActive ? 'italic' : 'normal' }, {}),
        }, icon('italic', 15)),
        el('button', {
          className: `studio-btn touch-target ${uActive ? 'active' : 'outline'}`,
          'data-mixed': String(isMixed(vals.underline)),
          title: 'Sublinhado',
          onClick: () => applyRichOrGlobal({ underline: !uActive }, {}),
        }, icon('underline', 15)),
        el('button', {
          className: `studio-btn touch-target ${sActive ? 'active' : 'outline'}`,
          'data-mixed': String(isMixed(vals.strikethrough)),
          title: 'Tachado',
          onClick: () => applyRichOrGlobal({ strikethrough: !sActive }, {}),
        }, icon('strikethrough', 15)),
        el('button', {
          className: `studio-btn touch-target ${!isMixed(vals.script) && vals.script === 'superscript' ? 'active' : 'outline'}`,
          title: 'Sobrescrito',
          onClick: () => applyRichOrGlobal({ script: !isMixed(vals.script) && vals.script === 'superscript' ? 'normal' : 'superscript' }, {}),
        }, 'X²'),
        el('button', {
          className: `studio-btn touch-target ${!isMixed(vals.script) && vals.script === 'subscript' ? 'active' : 'outline'}`,
          title: 'Subscrito',
          onClick: () => applyRichOrGlobal({ script: !isMixed(vals.script) && vals.script === 'subscript' ? 'normal' : 'subscript' }, {}),
        }, 'X₂'),
      ]);

      const colMixed = isMixed(vals.color);
      const colorPicker = el('input', {
        type: 'color',
        value: colMixed ? '#F8FAFC' : vals.color,
        style: { width: '36px', height: '32px', border: 'none', background: 'transparent', cursor: 'pointer' },
        onChange: (ev) => applyRichOrGlobal({ color: ev.target.value }, {}),
      });
      const colorHex = el('input', {
        type: 'text',
        placeholder: colMixed ? 'Misto' : '',
        value: colMixed ? '' : vals.color,
        className: 'studio-input font-mono-num',
        onChange: (ev) => applyRichOrGlobal({ color: ev.target.value }, {}),
      });

      const bgMixed = isMixed(vals.backgroundColor);
      const bgPicker = el('input', {
        type: 'color',
        value: !bgMixed && vals.backgroundColor ? vals.backgroundColor : '#FACC15',
        style: { width: '32px', height: '30px', border: 'none', background: 'transparent', cursor: 'pointer' },
        onChange: (ev) => applyRichOrGlobal({ backgroundColor: ev.target.value }, {}),
      });

      const caseSelect = el('select', {
        className: 'studio-input',
        onChange: (ev) => {
          if (ev.target.value !== '__MIXED__') applyRichOrGlobal({ caseTransform: ev.target.value }, {});
        },
      }, [
        ...(isMixed(vals.caseTransform) ? [el('option', { value: '__MIXED__' }, 'Misto')] : []),
        el('option', { value: 'none' }, 'Normal'),
        el('option', { value: 'uppercase' }, 'MAIÚSCULAS'),
        el('option', { value: 'lowercase' }, 'minúsculas'),
        el('option', { value: 'capitalize' }, 'Capitalizar'),
      ]);
      caseSelect.value = isMixed(vals.caseTransform) ? '__MIXED__' : vals.caseTransform;

      const fillMixed = isMixed(vals.fillType);
      const isGradRun = !fillMixed && vals.fillType === 'gradient';
      const fillModeRow = el('div', { style: { display: 'flex', gap: '6px', alignItems: 'center' } }, [
        el('span', { style: { fontSize: '11px', color: 'var(--text-secondary)', marginRight: 'auto' } }, 'Preenchimento do trecho'),
        el('button', {
          className: `studio-btn ${!fillMixed && !isGradRun ? 'active' : 'outline'}`,
          style: { padding: '4px 10px', fontSize: '11px' },
          onClick: () => applyRichOrGlobal({ fillType: 'solid' }, {}),
        }, 'Sólido'),
        el('button', {
          className: `studio-btn ${isGradRun ? 'active' : 'outline'}`,
          style: { padding: '4px 10px', fontSize: '11px' },
          onClick: () => applyRichOrGlobal({ fillType: 'gradient' }, {}),
        }, 'Gradiente'),
      ]);

      const gradRunCard = isGradRun
        ? el('div', { className: 'grid-3' }, [
            el('label', { className: 'field-label' }, [
              'Cor Inicial',
              el('input', {
                type: 'color',
                value: isMixed(vals.gradientFrom) ? '#A78BFA' : vals.gradientFrom,
                style: { width: '100%', height: '30px', border: 'none', background: 'transparent', cursor: 'pointer' },
                onChange: (ev) => applyRichOrGlobal({ gradientFrom: ev.target.value }, {}),
              }),
            ]),
            el('label', { className: 'field-label' }, [
              'Cor Final',
              el('input', {
                type: 'color',
                value: isMixed(vals.gradientTo) ? '#38BDF8' : vals.gradientTo,
                style: { width: '100%', height: '30px', border: 'none', background: 'transparent', cursor: 'pointer' },
                onChange: (ev) => applyRichOrGlobal({ gradientTo: ev.target.value }, {}),
              }),
            ]),
            el('label', { className: 'field-label' }, [
              'Ângulo (°)',
              el('input', {
                type: 'number',
                min: '0',
                max: '360',
                value: isMixed(vals.gradientAngle) ? '' : String(Math.round(vals.gradientAngle || 0)),
                className: 'studio-input font-mono-num',
                onChange: (ev) => applyRichOrGlobal({ gradientAngle: Number(ev.target.value) || 0 }, {}),
              }),
            ]),
          ])
        : null;

      const bottomGrid = el('div', { className: 'grid-2' }, [
        el('label', { className: 'field-label' }, [colMixed ? 'Cor (Misto)' : 'Cor do texto', el('div', { style: { display: 'flex', gap: '6px', alignItems: 'center' } }, [colorPicker, colorHex])]),
        el('label', { className: 'field-label' }, [
          bgMixed ? 'Fundo (Misto)' : 'Fundo do trecho',
          el('div', { style: { display: 'flex', gap: '6px', alignItems: 'center' } }, [
            bgPicker,
            el('span', { className: 'font-mono-num', style: { fontSize: '11px', flex: '1' } }, bgMixed ? 'Misto' : vals.backgroundColor || 'Nenhum'),
            !bgMixed && vals.backgroundColor ? el('button', { className: 'icon-btn', onClick: () => applyRichOrGlobal({ backgroundColor: null }, {}) }, icon('close', 12)) : null,
          ]),
        ]),
        el('label', { className: 'field-label' }, [
          'Tracking (px)',
          el('input', {
            type: 'number',
            step: '0.5',
            placeholder: isMixed(vals.letterSpacing) ? 'Misto' : '0',
            value: isMixed(vals.letterSpacing) ? '' : String(vals.letterSpacing),
            className: 'studio-input font-mono-num',
            onChange: (ev) => applyRichOrGlobal({ letterSpacing: Number(ev.target.value) || 0 }, {}),
          }),
        ]),
        el('label', { className: 'field-label' }, [
          'Baseline (px)',
          el('input', {
            type: 'number',
            step: '1',
            placeholder: isMixed(vals.baselineShift) ? 'Misto' : '0',
            value: isMixed(vals.baselineShift) ? '' : String(vals.baselineShift || 0),
            className: 'studio-input font-mono-num',
            onChange: (ev) => applyRichOrGlobal({ baselineShift: Number(ev.target.value) || 0 }, {}),
          }),
        ]),
        el('label', { className: 'field-label' }, [
          'Inclinação (°)',
          el('input', {
            type: 'number',
            min: '-35',
            max: '35',
            step: '1',
            placeholder: isMixed(vals.skewX) ? 'Misto' : '0',
            value: isMixed(vals.skewX) ? '' : String(vals.skewX || 0),
            className: 'studio-input font-mono-num',
            onChange: (ev) => applyRichOrGlobal({ skewX: Number(ev.target.value) || 0 }, {}),
          }),
        ]),
        el('label', { className: 'field-label' }, [
          'Brilho trecho (px)',
          el('div', { style: { display: 'flex', gap: '4px', alignItems: 'center' } }, [
            el('input', {
              type: 'number',
              min: '0',
              max: '24',
              step: '1',
              placeholder: isMixed(vals.glowBlur) ? 'Misto' : '0',
              value: isMixed(vals.glowBlur) ? '' : String(vals.glowBlur || 0),
              className: 'studio-input font-mono-num',
              onChange: (ev) => applyRichOrGlobal({ glowBlur: Math.max(0, Number(ev.target.value) || 0) }, {}),
            }),
            el('input', {
              type: 'color',
              value: isMixed(vals.glowColor) ? '#38BDF8' : vals.glowColor || '#38BDF8',
              style: { width: '30px', height: '30px', border: 'none', background: 'transparent', cursor: 'pointer' },
              onChange: (ev) => applyRichOrGlobal({ glowColor: ev.target.value }, {}),
            }),
          ]),
        ]),
        el('label', { className: 'field-label' }, ['Caixa do texto', caseSelect]),
        el('label', { className: 'checkbox-row', style: { paddingTop: '18px' } }, [
          el('input', {
            type: 'checkbox',
            checked: !isMixed(vals.smallCaps) && !!vals.smallCaps,
            onChange: (ev) => applyRichOrGlobal({ smallCaps: ev.target.checked }, {}),
          }),
          'Versalete (Small Caps)',
        ]),
      ]);

      const hlSettingsCard = !bgMixed && vals.backgroundColor
        ? buildHighlightSettingsControl(vals, (patch) => applyRichOrGlobal(patch, {}))
        : null;

      tabBody.append(topGrid, inlineRow, fillModeRow, ...(gradRunCard ? [gradRunCard] : []), bottomGrid, ...(hlSettingsCard ? [hlSettingsCard] : []));
    }

    if (activeTab === 'paragrafo') {
      const alignGrid = el('div', { className: 'grid-4' }, [
        ['left', 'alignLeft', 'Esquerda'],
        ['center', 'alignCenter', 'Centro'],
        ['right', 'alignRight', 'Direita'],
        ['justify', 'alignJustify', 'Justificado'],
      ].map(([al, ic, lbl]) =>
        el('button', {
          className: `studio-btn touch-target ${draft.align === al ? 'active' : 'outline'}`,
          title: lbl,
          onClick: () => {
            draft.align = al;
            renderPreview();
            renderTabBody();
          },
        }, icon(ic, 15))
      ));

      const metricsGrid = el('div', { className: 'grid-2' }, [
        el('label', { className: 'field-label' }, [
          'Entrelinha',
          el('input', {
            type: 'number',
            step: '0.05',
            min: '0.8',
            max: '3',
            value: String(draft.lineHeight),
            className: 'studio-input font-mono-num',
            onChange: (e) => {
              draft.lineHeight = Number(e.target.value) || 1.2;
              renderPreview();
            },
          }),
        ]),
        el('label', { className: 'field-label' }, [
          'Espaço parágrafos (px)',
          el('input', {
            type: 'number',
            min: '0',
            max: '100',
            value: String(draft.paragraphSpacing),
            className: 'studio-input font-mono-num',
            onChange: (e) => {
              draft.paragraphSpacing = Number(e.target.value) || 0;
              renderPreview();
            },
          }),
        ]),
        el('label', { className: 'field-label' }, [
          'Recuo 1ª linha (px)',
          el('input', {
            type: 'number',
            min: '0',
            max: '200',
            value: String(draft.firstLineIndent),
            className: 'studio-input font-mono-num',
            onChange: (e) => {
              draft.firstLineIndent = Number(e.target.value) || 0;
              renderPreview();
            },
          }),
        ]),
        el('div', { className: 'field-label' }, [
          'Listas',
          el('div', { style: { display: 'flex', gap: '6px' } }, [
            el('button', {
              className: `studio-btn ${draft.listType === 'bullet' ? 'active' : 'outline'}`,
              style: { flex: '1' },
              onClick: () => {
                draft.listType = draft.listType === 'bullet' ? 'none' : 'bullet';
                renderPreview();
                renderTabBody();
              },
            }, '• Lista'),
            el('button', {
              className: `studio-btn ${draft.listType === 'numbered' ? 'active' : 'outline'}`,
              style: { flex: '1' },
              onClick: () => {
                draft.listType = draft.listType === 'numbered' ? 'none' : 'numbered';
                renderPreview();
                renderTabBody();
              },
            }, '1. Num.'),
          ]),
        ]),
      ]);

      const hyphRow = el('label', { className: 'checkbox-row' }, [
        el('input', {
          type: 'checkbox',
          checked: !!draft.hyphenation,
          onChange: (e) => {
            draft.hyphenation = e.target.checked;
            renderPreview();
          },
        }),
        'Ativar hifenização automática em português',
      ]);

      tabBody.append(el('div', { className: 'field-label' }, ['Alinhamento', alignGrid]), metricsGrid, hyphRow);
    }

    if (activeTab === 'avancado') {
      const richCard = el('div', { className: 'studio-card', style: { padding: '10px', display: 'flex', flexDirection: 'column', gap: '8px' } }, [
        el('div', { style: { fontWeight: '600', fontSize: '12px' } }, 'Formatação Rich Text'),
        el('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '6px' } }, [
          el('button', {
            className: 'studio-btn',
            onClick: () => {
              const txt = draft.content;
              let s = selRange.start, e = selRange.start;
              while (s > 0 && /\S/.test(txt[s - 1])) s--;
              while (e < txt.length && /\S/.test(txt[e])) e++;
              selRange = { start: s, end: e };
              textarea.focus();
              textarea.setSelectionRange(s, e);
              renderSelectionInfo();
            },
          }, 'Selecionar Palavra'),
          el('button', {
            className: 'studio-btn',
            onClick: () => {
              const s = selRange.start;
              const e = Math.min(draft.content.length, s + 1);
              selRange = { start: s, end: e };
              textarea.focus();
              textarea.setSelectionRange(s, e);
              renderSelectionInfo();
            },
          }, 'Selecionar Caractere'),
          el('button', {
            className: `studio-btn ${showLinkInput ? 'active' : ''}`,
            onClick: () => {
              showLinkInput = !showLinkInput;
              renderTabBody();
            },
          }, 'Hiperlink'),
          el('button', {
            className: 'studio-btn danger',
            onClick: () => {
              const s = hasRangeSelection() ? selRange.start : 0;
              const e = hasRangeSelection() ? selRange.end : draft.content.length;
              clearFormattingInRange(draft, s, e);
              renderPreviewAndInputState();
              renderTabBody();
            },
          }, 'Remover Formatação'),
        ]),
      ]);

      if (showLinkInput) {
        richCard.appendChild(
          el('div', { style: { display: 'flex', gap: '6px' } }, [
            el('input', {
              type: 'url',
              value: linkUrlDraft,
              placeholder: 'https://...',
              className: 'studio-input',
              onInput: (e) => { linkUrlDraft = e.target.value; },
            }),
            el('button', {
              className: 'studio-btn primary',
              onClick: () => {
                if (linkUrlDraft.trim()) {
                  applyRichOrGlobal({ link: linkUrlDraft.trim(), underline: true, color: '#38BDF8' }, {});
                  showLinkInput = false;
                  renderTabBody();
                }
              },
            }, 'Aplicar Link'),
          ])
        );
      }

      const boxModeSel = el('select', {
        className: 'studio-input',
        onChange: (e) => {
          draft.boxMode = e.target.value;
          renderPreview();
        },
      }, [
        el('option', { value: 'free' }, 'Modo Livre'),
        el('option', { value: 'fixed-width' }, 'Largura fixa com quebra automática'),
        el('option', { value: 'fixed-box' }, 'Largura e altura fixas (redução automática)'),
      ]);
      boxModeSel.value = draft.boxMode;

      const colsSel = el('select', {
        className: 'studio-input',
        onChange: (e) => {
          draft.columns = Number(e.target.value);
          renderPreview();
        },
      }, [
        el('option', { value: '1' }, '1 Coluna'),
        el('option', { value: '2' }, '2 Colunas'),
        el('option', { value: '3' }, '3 Colunas'),
      ]);
      colsSel.value = String(draft.columns);

      const boxCard = el('div', { className: 'studio-card', style: { padding: '10px', display: 'flex', flexDirection: 'column', gap: '8px' } }, [
        el('div', { style: { fontWeight: '600', fontSize: '12px' } }, 'Caixa de Texto e Colunas'),
        boxModeSel,
        el('div', { className: 'grid-3' }, [
          el('label', { className: 'field-label' }, [
            'Largura',
            el('input', {
              type: 'number',
              min: '60',
              value: String(Math.round(boxWidth)),
              className: 'studio-input font-mono-num',
              onChange: (e) => { boxWidth = Math.max(60, Number(e.target.value) || 200); renderPreview(); },
            }),
          ]),
          el('label', { className: 'field-label' }, [
            'Altura',
            el('input', {
              type: 'number',
              min: '30',
              value: String(Math.round(boxHeight)),
              className: 'studio-input font-mono-num',
              onChange: (e) => { boxHeight = Math.max(30, Number(e.target.value) || 80); renderPreview(); },
            }),
          ]),
          el('label', { className: 'field-label' }, [
            'Fonte mín.',
            el('input', {
              type: 'number',
              min: '6',
              max: '72',
              value: String(draft.minFontSize),
              className: 'studio-input font-mono-num',
              onChange: (e) => { draft.minFontSize = Math.max(6, Number(e.target.value) || 10); renderPreview(); },
            }),
          ]),
        ]),
        el('div', { className: 'grid-2' }, [
          el('label', { className: 'field-label' }, ['Colunas', colsSel]),
          el('label', { className: 'field-label' }, [
            'Espaço colunas',
            el('input', {
              type: 'number',
              min: '0',
              max: '120',
              value: String(draft.columnGap),
              className: 'studio-input font-mono-num',
              onChange: (e) => { draft.columnGap = Number(e.target.value) || 0; renderPreview(); },
            }),
          ]),
        ]),
      ]);

      const findCard = el('div', { className: 'studio-card', style: { padding: '10px', display: 'flex', flexDirection: 'column', gap: '8px' } }, [
        el('div', { style: { fontWeight: '600', fontSize: '12px', display: 'flex', alignItems: 'center', gap: '6px' } }, [icon('search', 14), 'Localizar e Substituir']),
        el('div', { className: 'grid-2' }, [
          el('input', { type: 'text', value: findQuery, placeholder: 'Localizar...', className: 'studio-input', onInput: (e) => { findQuery = e.target.value; } }),
          el('input', { type: 'text', value: replaceQuery, placeholder: 'Substituir por...', className: 'studio-input', onInput: (e) => { replaceQuery = e.target.value; } }),
        ]),
        el('button', {
          className: 'studio-btn',
          onClick: () => {
            if (!findQuery) return;
            let idx = draft.content.indexOf(findQuery);
            while (idx !== -1) {
              replaceRangeInRuns(draft, idx, idx + findQuery.length, replaceQuery);
              idx = draft.content.indexOf(findQuery, idx + replaceQuery.length);
            }
            lastContent = draft.content;
            textarea.value = draft.content;
            renderPreviewAndInputState();
          },
        }, 'Substituir Tudo'),
      ]);

      const spellToggle = el('label', { className: 'checkbox-row' }, [
        el('input', {
          type: 'checkbox',
          checked: !!draft.spellcheckEnabled,
          onChange: (e) => {
            draft.spellcheckEnabled = e.target.checked;
            renderPreviewAndInputState();
          },
        }),
        'Verificação ortográfica em português',
      ]);

      const styleInput = el('input', {
        type: 'text',
        value: newStyleName,
        placeholder: 'Nome do novo estilo...',
        className: 'studio-input',
        onInput: (e) => { newStyleName = e.target.value; },
      });

      const stylesList = el('div', { style: { display: 'flex', flexDirection: 'column', gap: '6px' } },
        [...BUILT_IN_TYPOGRAPHIC_PRESETS, ...savedStyles].map((st) =>
          el('div', {
            className: 'studio-card',
            style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '6px 10px' },
          }, [
            el('button', {
              style: { flex: '1', textAlign: 'left', fontFamily: st.config.fontFamily, color: 'var(--text-primary)' },
              onClick: () => {
                const cfg = cloneDeep(st.config);
                if (hasRangeSelection()) {
                  applyStyleToRange(draft, selRange.start, selRange.end, { ...cfg, fillType: 'solid' });
                } else {
                  applyStyleToRange(draft, 0, draft.content.length, { ...cfg, fillType: 'solid' });
                  Object.assign(draft, cfg);
                }
                normalizeTextConfig(draft);
                renderPreviewAndInputState();
                renderTabBody();
              },
            }, st.name),
            !st.id.startsWith('preset_')
              ? el('button', {
                  className: 'icon-btn',
                  style: { color: 'var(--danger)' },
                  onClick: async () => {
                    await studioDB.deleteTextStyle(st.id);
                    savedStyles = savedStyles.filter((s) => s.id !== st.id);
                    renderTabBody();
                  },
                }, icon('trash', 14))
              : null,
          ])
        )
      );

      const libSection = el('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px' } }, [
        el('div', { style: { fontWeight: '600', fontSize: '12px', display: 'flex', alignItems: 'center', gap: '6px' } }, [icon('sparkles', 14), 'Biblioteca Tipográfica']),
        el('div', { style: { display: 'flex', gap: '6px' } }, [
          styleInput,
          el('button', {
            className: 'studio-btn primary',
            onClick: async () => {
              const name = newStyleName.trim();
              if (!name) return;
              const style = {
                id: createId('tstyle'),
                name,
                config: {
                  fontFamily: draft.fontFamily,
                  fontSize: draft.fontSize,
                  fontWeight: draft.fontWeight,
                  bold: draft.bold,
                  italic: draft.italic,
                  color: draft.color,
                  letterSpacing: draft.letterSpacing,
                  lineHeight: draft.lineHeight,
                  caseTransform: draft.caseTransform,
                  smallCaps: draft.smallCaps,
                },
              };
              await studioDB.saveTextStyle(style);
              savedStyles.push(style);
              newStyleName = '';
              renderTabBody();
            },
          }, [icon('plus', 14), 'Salvar']),
        ]),
        stylesList,
      ]);

      tabBody.append(richCard, boxCard, findCard, spellToggle, libSection);
    }

    if (activeTab === 'aparencia') {
      const modeBtns = el('div', { className: 'grid-2' }, [
        el('button', {
          className: `studio-btn ${draft.fillMode === 'solid' ? 'active' : 'outline'}`,
          onClick: () => { draft.fillMode = 'solid'; renderPreview(); renderTabBody(); },
        }, 'Cor Sólida'),
        el('button', {
          className: `studio-btn ${draft.fillMode === 'gradient' ? 'active' : 'outline'}`,
          onClick: () => { draft.fillMode = 'gradient'; renderPreview(); renderTabBody(); },
        }, 'Gradiente'),
      ]);

      tabBody.appendChild(el('div', { className: 'field-label' }, ['Preenchimento', modeBtns]));

      if (draft.fillMode === 'gradient') {
        tabBody.appendChild(
          el('div', { className: 'studio-card', style: { padding: '10px', display: 'flex', flexDirection: 'column', gap: '8px' } }, [
            el('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center' } }, [
              'Cor Inicial / Final',
              el('div', { style: { display: 'flex', gap: '8px' } }, [
                el('input', {
                  type: 'color',
                  value: draft.gradientStops[0]?.color ?? '#A78BFA',
                  onInput: (e) => { draft.gradientStops[0].color = e.target.value; renderPreview(); },
                }),
                el('input', {
                  type: 'color',
                  value: draft.gradientStops[1]?.color ?? '#38BDF8',
                  onInput: (e) => { draft.gradientStops[1].color = e.target.value; renderPreview(); },
                }),
              ]),
            ]),
            el('label', { style: { display: 'flex', alignItems: 'center', gap: '8px' } }, [
              `Ângulo (${draft.gradientAngle}°)`,
              el('input', {
                type: 'range',
                min: '0',
                max: '360',
                value: String(draft.gradientAngle),
                style: { flex: '1', accentColor: 'var(--accent-primary)' },
                onInput: (e) => { draft.gradientAngle = Number(e.target.value); renderPreview(); },
              }),
            ]),
          ])
        );
      }

      tabBody.appendChild(
        el('div', { className: 'grid-2' }, [
          el('label', { className: 'field-label' }, [
            'Cor do Contorno',
            el('input', {
              type: 'color',
              value: draft.strokeColor,
              className: 'studio-input',
              style: { padding: '2px' },
              onInput: (e) => { draft.strokeColor = e.target.value; renderPreview(); },
            }),
          ]),
          el('label', { className: 'field-label' }, [
            'Espessura contorno',
            el('input', {
              type: 'number',
              min: '0',
              max: '24',
              step: '0.5',
              value: String(draft.strokeWidth),
              className: 'studio-input font-mono-num',
              onChange: (e) => { draft.strokeWidth = Math.max(0, Number(e.target.value) || 0); renderPreview(); },
            }),
          ]),
        ])
      );

      const shadowBox = el('div', { className: 'studio-card', style: { padding: '10px', display: 'flex', flexDirection: 'column', gap: '8px' } }, [
        el('label', { className: 'checkbox-row', style: { justifyContent: 'space-between', fontWeight: '600' } }, [
          'Sombra',
          el('input', {
            type: 'checkbox',
            checked: !!draft.shadowEnabled,
            onChange: (e) => { draft.shadowEnabled = e.target.checked; renderPreview(); renderTabBody(); },
          }),
        ]),
      ]);

      if (draft.shadowEnabled) {
        shadowBox.appendChild(
          el('div', { className: 'grid-2' }, [
            el('label', { className: 'field-label' }, [
              'Cor',
              el('input', {
                type: 'color',
                value: draft.shadowColor,
                className: 'studio-input',
                style: { padding: '2px' },
                onInput: (e) => { draft.shadowColor = e.target.value; renderPreview(); },
              }),
            ]),
            el('label', { className: 'field-label' }, [
              'Desfoque',
              el('input', {
                type: 'number',
                min: '0',
                max: '60',
                value: String(draft.shadowBlur),
                className: 'studio-input font-mono-num',
                onChange: (e) => { draft.shadowBlur = Number(e.target.value) || 0; renderPreview(); },
              }),
            ]),
            el('label', { className: 'field-label' }, [
              'Desloc. X',
              el('input', {
                type: 'number',
                value: String(draft.shadowOffsetX),
                className: 'studio-input font-mono-num',
                onChange: (e) => { draft.shadowOffsetX = Number(e.target.value) || 0; renderPreview(); },
              }),
            ]),
            el('label', { className: 'field-label' }, [
              'Desloc. Y',
              el('input', {
                type: 'number',
                value: String(draft.shadowOffsetY),
                className: 'studio-input font-mono-num',
                onChange: (e) => { draft.shadowOffsetY = Number(e.target.value) || 0; renderPreview(); },
              }),
            ]),
            el('label', { className: 'field-label', style: { gridColumn: 'span 2' } }, [
              `Opacidade (${Math.round(draft.shadowOpacity * 100)}%)`,
              el('input', {
                type: 'range',
                min: '0',
                max: '1',
                step: '0.05',
                value: String(draft.shadowOpacity),
                style: { accentColor: 'var(--accent-primary)' },
                onInput: (e) => { draft.shadowOpacity = Number(e.target.value); renderPreview(); },
              }),
            ]),
          ])
        );
      }

      const arcLabel = el('span', { className: 'font-mono-num' }, `${draft.arcAmount}%`);
      const arcBox = el('label', { className: 'field-label' }, [
        el('div', { style: { display: 'flex', justifyContent: 'space-between' } }, ['Texto em Arco', arcLabel]),
        el('input', {
          type: 'range',
          min: '-100',
          max: '100',
          value: String(draft.arcAmount),
          style: { accentColor: 'var(--accent-primary)' },
          onInput: (e) => {
            draft.arcAmount = Number(e.target.value);
            arcLabel.textContent = `${draft.arcAmount}%`;
            renderPreview();
          },
        }),
      ]);

      tabBody.append(shadowBox, arcBox);
    }
  }

  const header = el('header', { className: 'text-editor-header' }, [
    el('button', { className: 'studio-btn touch-target', onClick: () => close(false) }, [icon('chevronLeft', 16), 'Voltar']),
    el('h1', { style: { margin: 0, fontSize: '15px', fontWeight: '700', fontFamily: 'Plus Jakarta Sans, sans-serif' } }, 'Editar Texto'),
    el('button', { className: 'icon-btn', 'aria-label': 'Fechar', onClick: () => close(false) }, icon('close', 18)),
  ]);

  const inputStrip = el('div', { style: { padding: '12px', borderTop: '1px solid var(--border-subtle)', background: 'var(--bg-surface)' } }, [
    el('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', marginBottom: '6px', fontSize: '11px', color: 'var(--text-secondary)' } }, [
      rangeLabel,
      el('div', { style: { display: 'flex', alignItems: 'center', gap: '10px', marginLeft: 'auto' } }, [
        statsLabel,
        clearSpansBtn,
      ]),
    ]),
    textarea,
    spellStrip,
  ]);

  const leftCol = el('div', { className: 'text-editor-left' }, [
    el('div', { className: 'text-preview-stage' }, previewSvgWrap),
    inputStrip,
  ]);
  bindPanelScrollMemory(leftCol, 'textEditor:left');

  const main = el('div', { className: 'text-editor-main' }, [
    leftCol,
    el('div', { className: 'text-editor-tools' }, [tabsRow, tabBody]),
  ]);

  const footer = el('footer', { className: 'text-editor-footer' }, [
    el('button', { className: 'studio-btn outline touch-target', onClick: () => close(false) }, 'Cancelar'),
    el('button', { className: 'studio-btn primary touch-target', onClick: () => close(true) }, [icon('check', 16), 'Aplicar']),
  ]);

  overlay.append(header, main, footer);
  document.body.appendChild(overlay);

  function close(apply) {
    overlay.remove();
    if (apply) {
      onApply(draft, boxWidth, boxHeight);
    } else {
      onCancel?.();
    }
  }

  renderPreviewAndInputState();
  renderTabs();
  renderTabBody();

  studioDB.getAllTextStyles().then((list) => {
    savedStyles = list;
    if (activeTab === 'avancado') renderTabBody();
  }).catch(() => {});

  return () => overlay.remove();
}
