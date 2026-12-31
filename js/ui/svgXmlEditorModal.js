import { el } from '../core/dom.js';
import { cloneDeep } from '../core/objectManager.js';
import { exportArtboardToSvg, validateSvgMarkup } from '../export/svgExporter.js';
import { importSvgString } from '../import/svgImporter.js';
import { formatSvgXml } from '../import/svgXmlStore.js';
import { icon } from './icons.js';

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function highlightAttributes(attrsPart) {
  const attrRe = /(\s+)([a-zA-Z0-9:_-]+)(\s*=\s*)("[^"]*"|'[^']*')/g;
  let result = '';
  let lastIndex = 0;
  let match;
  while ((match = attrRe.exec(attrsPart)) !== null) {
    if (match.index > lastIndex) {
      result += escapeHtml(attrsPart.slice(lastIndex, match.index));
    }
    const [, sp, attrName, eq, attrVal] = match;
    result += `${escapeHtml(sp)}<span class="xml-tok-attr">${escapeHtml(attrName)}</span>${escapeHtml(eq)}<span class="xml-tok-val">${escapeHtml(attrVal)}</span>`;
    lastIndex = attrRe.lastIndex;
  }
  if (lastIndex < attrsPart.length) {
    result += escapeHtml(attrsPart.slice(lastIndex));
  }
  return result;
}

function highlightSvgXml(xml) {
  const tokens = String(xml || '').split(/(<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<\/?[a-zA-Z0-9:_-]+(?:\s+[^<>]*)?\/?>)/g);
  return tokens
    .map((part) => {
      if (!part) return '';
      if (part.startsWith('<!--')) {
        return `<span class="xml-tok-comment">${escapeHtml(part)}</span>`;
      }
      if (part.startsWith('<?')) {
        return `<span class="xml-tok-pi">${escapeHtml(part)}</span>`;
      }
      if (part.startsWith('<')) {
        const m = part.match(/^(<\/?\s*[a-zA-Z0-9:_-]+)([\s\S]*?)(\/?>)$/);
        if (!m) return escapeHtml(part);
        const [, openTag, attrsPart, closeBracket] = m;
        const highlightedAttrs = highlightAttributes(attrsPart);
        return `<span class="xml-tok-tag">${escapeHtml(openTag)}</span>${highlightedAttrs}<span class="xml-tok-tag">${escapeHtml(closeBracket)}</span>`;
      }
      return escapeHtml(part);
    })
    .join('');
}

export function openSvgXmlEditorModal({ doc, onApplySvgDoc, onNotify }) {
  const art = doc.artboards.find((a) => a.id === doc.activeArtboardId) ?? doc.artboards[0];
  let sourceMode = doc.svgXmlStore?.root ? 'preserve-xml' : 'editable';
  let currentXml = exportArtboardToSvg(doc, art, { exportMode: sourceMode, precision: 2 });
  let searchQuery = '';
  let searchMatchIndices = [];
  let searchCursor = -1;

  const backdrop = el('div', { className: 'modal-backdrop' });
  const dialog = el('div', { className: 'modal-dialog xl studio-card' });

  const close = () => backdrop.remove();
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) close();
  });

  const modeSelect = el(
    'select',
    {
      className: 'studio-input',
      style: { width: 'auto', height: '28px', fontSize: '11px' },
    },
    [
      ...(doc.svgXmlStore?.root ? [el('option', { value: 'preserve-xml' }, 'Modo: Preservar XML Original')] : []),
      el('option', { value: 'editable' }, 'Modo: SVG Editável Completo'),
      el('option', { value: 'optimized' }, 'Modo: SVG Otimizado'),
      el('option', { value: 'compatible' }, 'Modo: Compatível (xlink)'),
    ]
  );
  modeSelect.value = sourceMode;

  const searchInput = el('input', {
    type: 'text',
    className: 'studio-input',
    style: { width: '170px', height: '28px', fontSize: '11px' },
    placeholder: 'Buscar tag, #id ou atributo...',
  });
  const searchCountLabel = el('span', { className: 'font-mono-num', style: { fontSize: '11px', color: 'var(--text-muted)' } }, '0/0');

  const gutterEl = el('div', { className: 'xml-editor-gutter' });
  const highlightEl = el('pre', { className: 'xml-editor-highlight', 'aria-hidden': 'true' });
  const textareaEl = el('textarea', {
    className: 'xml-editor-textarea',
    spellcheck: false,
    autocomplete: 'off',
    autocapitalize: 'off',
  });
  textareaEl.value = currentXml;

  const statusBox = el('div', { className: 'xml-editor-status' });
  const applyBtn = el('button', { className: 'studio-btn primary' }, [icon('check', 14), 'Aplicar no Documento']);

  function syncGutterAndHighlight() {
    const val = textareaEl.value;
    const lines = val.split('\n').length;
    const nums = [];
    for (let i = 1; i <= lines; i++) nums.push(i);
    gutterEl.textContent = nums.join('\n');
    highlightEl.innerHTML = `${highlightSvgXml(val)}\n`;
    gutterEl.scrollTop = textareaEl.scrollTop;
    highlightEl.scrollTop = textareaEl.scrollTop;
    highlightEl.scrollLeft = textareaEl.scrollLeft;
  }

  function runValidation() {
    const report = validateSvgMarkup(textareaEl.value);
    statusBox.innerHTML = '';

    const s = report.stats;
    const summary = `Elementos: ${s.elements} · Paths: ${s.paths} · Gradientes: ${s.gradients} · Filtros: ${s.filters} · Máscaras/Clips: ${s.masks + s.clips} · Símbolos: ${s.symbols} · Textos: ${s.texts}`;
    statusBox.appendChild(
      el('div', { style: { display: 'flex', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' } }, [
        el('span', { className: report.valid ? 'xml-status-ok' : 'xml-status-err' },
          report.valid ? 'XML SVG válido estruturalmente' : `XML inválido (${report.errors.length} erro(s))`
        ),
        el('span', { className: 'font-mono-num', style: { color: 'var(--text-muted)' } }, summary),
      ])
    );

    report.errors.forEach((err) => {
      statusBox.appendChild(el('div', { className: 'xml-status-err' }, `• Erro: ${err}`));
    });
    report.warnings.forEach((w) => {
      statusBox.appendChild(el('div', { className: 'xml-status-warn' }, `• Aviso: ${w}`));
    });
    applyBtn.disabled = !report.valid;
    return report;
  }

  function updateSearchMatches(jumpToFirst = false) {
    searchQuery = searchInput.value.trim();
    searchMatchIndices = [];
    searchCursor = -1;
    if (searchQuery) {
      const hay = textareaEl.value.toLowerCase();
      const needle = searchQuery.toLowerCase();
      let pos = 0;
      while (pos < hay.length) {
        const idx = hay.indexOf(needle, pos);
        if (idx === -1) break;
        searchMatchIndices.push(idx);
        pos = idx + Math.max(1, needle.length);
      }
      if (jumpToFirst && searchMatchIndices.length > 0) {
        jumpToMatch(0);
        return;
      }
    }
    searchCountLabel.textContent = searchMatchIndices.length > 0 ? `1/${searchMatchIndices.length}` : '0/0';
  }

  function jumpToMatch(targetIdx) {
    if (searchMatchIndices.length === 0) return;
    searchCursor = ((targetIdx % searchMatchIndices.length) + searchMatchIndices.length) % searchMatchIndices.length;
    const pos = searchMatchIndices[searchCursor];
    const end = pos + searchQuery.length;
    const lineBefore = textareaEl.value.slice(0, pos).split('\n').length - 1;
    textareaEl.focus();
    textareaEl.setSelectionRange(pos, end);
    textareaEl.scrollTop = Math.max(0, lineBefore * 18.6 - 80);
    syncGutterAndHighlight();
    searchCountLabel.textContent = `${searchCursor + 1}/${searchMatchIndices.length}`;
  }

  textareaEl.addEventListener('scroll', () => {
    gutterEl.scrollTop = textareaEl.scrollTop;
    highlightEl.scrollTop = textareaEl.scrollTop;
    highlightEl.scrollLeft = textareaEl.scrollLeft;
  });

  textareaEl.addEventListener('input', () => {
    syncGutterAndHighlight();
    runValidation();
    if (searchQuery) updateSearchMatches(false);
  });

  textareaEl.addEventListener('keydown', (e) => {
    if (e.key === 'Tab') {
      e.preventDefault();
      const start = textareaEl.selectionStart;
      const end = textareaEl.selectionEnd;
      textareaEl.value = `${textareaEl.value.slice(0, start)}  ${textareaEl.value.slice(end)}`;
      textareaEl.selectionStart = textareaEl.selectionEnd = start + 2;
      syncGutterAndHighlight();
    }
  });

  searchInput.addEventListener('input', () => updateSearchMatches(true));
  searchInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      jumpToMatch(searchCursor + (e.shiftKey ? -1 : 1));
    }
  });

  modeSelect.addEventListener('change', () => {
    sourceMode = modeSelect.value;
    textareaEl.value = exportArtboardToSvg(doc, art, { exportMode: sourceMode, precision: 2 });
    syncGutterAndHighlight();
    runValidation();
    updateSearchMatches(false);
  });

  applyBtn.addEventListener('click', () => {
    const report = runValidation();
    if (!report.valid) {
      onNotify?.('Corrija os erros XML antes de aplicar no documento.', 'error');
      return;
    }
    try {
      const imported = importSvgString(textareaEl.value, art.id, doc.activeLayerId, art.x, art.y);
      const next = cloneDeep(doc);
      // Replace artboard layer objects with re-parsed XML document objects cleanly
      const artboardObjIds = new Set(
        Object.values(next.objects)
          .filter((o) => o && o.artboardId === art.id)
          .map((o) => o.id)
      );
      artboardObjIds.forEach((oid) => delete next.objects[oid]);
      next.layers.forEach((l) => {
        if (l.artboardId === art.id || l.scope === 'global') {
          l.objectIds = l.objectIds.filter((oid) => !artboardObjIds.has(oid));
        }
      });

      Object.assign(next.objects, imported.objects);
      next.svgDefs = imported.svgDefs;
      next.svgMetadata = imported.svgDocMeta;
      next.svgXmlStore = imported.svgXmlStore;
      if (imported.symbols && Object.keys(imported.symbols).length > 0) {
        next.symbols = { ...(next.symbols || {}), ...imported.symbols };
      }

      const targetLayer = next.layers.find((l) => l.id === next.activeLayerId) ?? next.layers[0];
      imported.rootIds.forEach((rid) => targetLayer.objectIds.push(rid));

      onApplySvgDoc(next, imported.rootIds, imported.warnings);
      close();
    } catch (err) {
      onNotify?.(err?.message || 'Não foi possível sincronizar o SVG XML com o documento.', 'error');
    }
  });

  const toolbar = el('div', { className: 'xml-editor-toolbar' }, [
    el('div', { className: 'xml-editor-group' }, [
      modeSelect,
      el('button', {
        className: 'studio-btn',
        title: 'Recarregar XML atual do documento',
        onClick: () => {
          textareaEl.value = exportArtboardToSvg(doc, art, { exportMode: modeSelect.value, precision: 2 });
          syncGutterAndHighlight();
          runValidation();
        },
      }, [icon('rotateCcw', 13), 'Sincronizar']),
      el('button', {
        className: 'studio-btn',
        title: 'Auto-formatar indentação XML',
        onClick: () => {
          textareaEl.value = formatSvgXml(textareaEl.value);
          syncGutterAndHighlight();
          runValidation();
        },
      }, 'Formatar'),
      el('button', {
        className: 'studio-btn',
        title: 'Copiar XML SVG',
        onClick: async () => {
          try {
            await navigator.clipboard.writeText(textareaEl.value);
            onNotify?.('Código XML SVG copiado!', 'success');
          } catch {
            onNotify?.('Não foi possível copiar para a área de transferência.', 'warning');
          }
        },
      }, [icon('copy', 13), 'Copiar']),
    ]),
    el('div', { className: 'xml-editor-group' }, [
      searchInput,
      searchCountLabel,
      el('button', { className: 'icon-btn', title: 'Anterior', onClick: () => jumpToMatch(searchCursor - 1) }, icon('chevronUp', 14)),
      el('button', { className: 'icon-btn', title: 'Próximo', onClick: () => jumpToMatch(searchCursor + 1) }, icon('chevronDown', 14)),
    ]),
  ]);

  const editorMain = el('div', { className: 'xml-editor-main' }, [
    gutterEl,
    el('div', { className: 'xml-editor-code-wrap' }, [highlightEl, textareaEl]),
  ]);

  dialog.append(
    el('div', { className: 'modal-header' }, [
      el('div', { style: { display: 'flex', alignItems: 'center', gap: '8px' } }, [
        icon('code', 16),
        el('h2', {}, `Editor XML SVG — ${art.name}`),
      ]),
      el('button', { className: 'icon-btn', onClick: close }, icon('close', 16)),
    ]),
    el('div', { className: 'modal-body' }, [
      el('div', { className: 'xml-editor-shell' }, [toolbar, editorMain, statusBox]),
    ]),
    el('div', { className: 'modal-footer' }, [
      el('button', { className: 'studio-btn outline', onClick: close }, 'Fechar'),
      applyBtn,
    ])
  );

  backdrop.appendChild(dialog);
  document.body.appendChild(backdrop);

  syncGutterAndHighlight();
  runValidation();
}
