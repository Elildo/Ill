import { el } from '../core/dom.js';
import { createId } from '../core/id.js';
import { cloneDeep, collectUsedColors } from '../core/objectManager.js';
import { createLayersPanel } from '../layers/layersPanel.js';
import { loadColorStore, subscribeColorStoreChanges } from '../color/colorEngine.js';
import { icon } from './icons.js';
import { bindPanelScrollMemory, captureElementScroll } from './scrollMemory.js';

export function createBottomDock(callbacks, options = {}) {
  const showTabBar = options.showTabBar !== false;
  let state = {
    activeTab: 'camadas',
    doc: null,
    docs: [],
    selectedIds: [],
    isolatedGroupId: null,
    isolatedItem: null,
    dockPosition: 'bottom',
    showThumbnails: true,
    selectLayerSelectsDescendants: false,
    isMobile: false,
    historyEntries: [],
    historyIndex: 0,
  };

  let newPaletteColor = '#8B5CF6';
  let newVarName = '';
  let newVarColor = '#38BDF8';

  const root = el('div', { style: { display: 'flex', flexDirection: 'column', height: '100%', minHeight: '0', flex: '1' } });
  const tabBar = el('div', { className: 'tab-strip' });
  const body = el('div', { style: { flex: '1', overflow: 'hidden', minHeight: '0' } });
  let lastScrollContainer = null;
  let lastScrollKey = '';
  let colorStore = loadColorStore();

  subscribeColorStoreChanges((nextStore) => {
    colorStore = nextStore || loadColorStore();
    if (root.isConnected && state.activeTab === 'variaveis') {
      renderBody();
    }
  });

  const layersPanel = createLayersPanel({
    onSelectIds: callbacks.onSelectIds,
    onEnterGroup: callbacks.onEnterGroup,
    onSetIsolatedItem: callbacks.onSetIsolatedItem,
    onCommitDoc: callbacks.onCommitDoc,
    onTransferToDoc: callbacks.onTransferToDoc,
    onChangeDockPosition: callbacks.onChangeDockPosition,
    onToggleThumbnails: callbacks.onToggleThumbnails,
    onConvertTextVector: callbacks.onConvertTextVector,
    onRasterizeText: callbacks.onRasterizeText,
    onNotify: callbacks.onNotify,
  });

  if (showTabBar) root.appendChild(tabBar);
  root.appendChild(body);

  function applyColorToSelection(color, target) {
    if (state.selectedIds.length === 0) {
      callbacks.onNotify('Selecione ao menos 1 objeto para aplicar a cor.', 'warning');
      return;
    }
    const next = cloneDeep(state.doc);
    state.selectedIds.forEach((id) => {
      const o = next.objects[id];
      if (!o) return;
      if (target === 'fill') {
        o.fill.type = 'solid';
        o.fill.color = color;
        if (o.kind === 'text') o.text.color = color;
      } else {
        o.stroke.color = color;
        if (o.stroke.width === 0) o.stroke.width = 2;
      }
    });
    callbacks.onCommitDoc(next, 'Aplicar cor da paleta');
  }

  function countVarUsages(varId) {
    let count = 0;
    Object.values(state.doc.objects).forEach((o) => {
      if (o.bindings?.fillColorVarId === varId) count++;
      if (o.bindings?.strokeColorVarId === varId) count++;
    });
    return count;
  }

  function bindVarToSelection(varId, target) {
    if (state.selectedIds.length === 0) {
      callbacks.onNotify('Selecione objetos para associar à variável.', 'warning');
      return;
    }
    const v = state.doc.variables.find((item) => item.id === varId);
    if (!v) return;
    const next = cloneDeep(state.doc);
    state.selectedIds.forEach((id) => {
      const o = next.objects[id];
      if (!o) return;
      o.bindings = o.bindings ?? {};
      if (target === 'fill') {
        o.bindings.fillColorVarId = varId;
        o.fill.type = 'solid';
        o.fill.color = v.value;
      } else {
        o.bindings.strokeColorVarId = varId;
        o.stroke.color = v.value;
      }
    });
    callbacks.onCommitDoc(next, `Associar variável "${v.name}"`);
  }

  function renderTabs() {
    if (!showTabBar) return;
    tabBar.innerHTML = '';
    const defs = [
      ['camadas', 'Camadas', 'layers'],
      ['historico', 'Histórico', 'history'],
      ['variaveis', 'Variáveis & Paleta', 'palette'],
      ['inspetor', 'Inspetor de Objetos', 'table'],
    ];
    defs.forEach(([id, label, ic]) => {
      tabBar.appendChild(
        el(
          'button',
          {
            className: 'tab-btn',
            'data-active': String(state.activeTab === id),
            onClick: () => callbacks.onTabChange(id),
          },
          [icon(ic, 14), label]
        )
      );
    });
  }

  function renderBody() {
    if (!state.doc) return;

    if (state.activeTab === 'camadas') {
      if (body.firstChild !== layersPanel.el) {
        body.innerHTML = '';
        body.appendChild(layersPanel.el);
      }
      layersPanel.update({
        doc: state.doc,
        docs: state.docs,
        selectedIds: state.selectedIds,
        isolatedGroupId: state.isolatedGroupId,
        isolatedItem: state.isolatedItem,
        dockPosition: state.dockPosition,
        showThumbnails: state.showThumbnails,
        selectLayerSelectsDescendants: state.selectLayerSelectsDescendants,
        isMobile: state.isMobile,
      });
      return;
    }

    if (lastScrollContainer && lastScrollKey) {
      captureElementScroll(lastScrollContainer, lastScrollKey);
    }
    body.innerHTML = '';

    const tabScrollKey = `dock:${state.isMobile ? 'm' : 'd'}:${state.activeTab}`;

    if (state.activeTab === 'historico') {
      const list = el('div', { className: 'panel-scroll', style: { gap: '4px', padding: '8px', height: '100%' } });
      [...state.historyEntries].reverse().forEach((entry, revIdx) => {
        const realIdx = state.historyEntries.length - 1 - revIdx;
        const isCurrent = realIdx === state.historyIndex;
        const isFuture = realIdx > state.historyIndex;
        list.appendChild(
          el(
            'button',
            {
              className: 'studio-row',
              'data-selected': String(isCurrent),
              style: {
                justifyContent: 'space-between',
                opacity: isFuture ? '0.45' : '1',
                background: isFuture && !isCurrent ? 'var(--bg-elevated)' : undefined,
              },
              onClick: () => callbacks.onJumpHistory(realIdx),
            },
            [
              el('span', { style: { fontWeight: '500', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, `${realIdx + 1}. ${entry.label}`),
              el(
                'span',
                { className: 'font-mono-num', style: { fontSize: '11px', color: 'var(--text-muted)', flexShrink: '0', marginLeft: '8px' } },
                new Date(entry.timestamp).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
              ),
            ]
          )
        );
      });
      body.appendChild(list);
      lastScrollContainer = list;
      lastScrollKey = tabScrollKey;
      bindPanelScrollMemory(list, tabScrollKey);
      return;
    }

    if (state.activeTab === 'variaveis') {
      const grid = el('div', {
        className: 'panel-scroll',
        style: {
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
          gap: '16px',
          height: '100%',
        },
      });

      const palSec = el('div', { style: { display: 'flex', flexDirection: 'column', gap: '10px' } });
      palSec.appendChild(el('div', { className: 'panel-title' }, 'Paleta do Documento'));
      palSec.appendChild(
        el('div', { style: { display: 'flex', alignItems: 'center', gap: '8px' } }, [
          el('input', {
            type: 'color',
            value: newPaletteColor,
            style: { width: '32px', height: '32px', border: 'none', background: 'transparent', cursor: 'pointer' },
            onChange: (e) => { newPaletteColor = e.target.value; },
          }),
          el(
            'button',
            {
              className: 'studio-btn primary',
              onClick: () => {
                const next = cloneDeep(state.doc);
                const upper = newPaletteColor.toUpperCase();
                if (!next.palette.includes(upper)) {
                  next.palette.push(upper);
                  callbacks.onCommitDoc(next, 'Adicionar cor à paleta');
                }
              },
            },
            [icon('plus', 14), 'Adicionar Cor']
          ),
        ])
      );

      const swatches = el('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '6px' } });
      state.doc.palette.forEach((c) => {
        swatches.appendChild(
          el(
            'div',
            {
              className: 'studio-card',
              style: { display: 'flex', alignItems: 'center', gap: '6px', padding: '4px 6px', borderRadius: '8px' },
            },
            [
              el('button', {
                title: `Aplicar ${c} ao preenchimento`,
                style: { width: '20px', height: '20px', borderRadius: '4px', backgroundColor: c, border: '1px solid rgba(255,255,255,0.2)' },
                onClick: () => applyColorToSelection(c, 'fill'),
              }),
              el(
                'button',
                {
                  style: { fontSize: '10px', color: 'var(--text-secondary)' },
                  title: 'Aplicar ao contorno',
                  onClick: () => applyColorToSelection(c, 'stroke'),
                },
                'Borda'
              ),
              el(
                'button',
                {
                  style: { color: 'var(--text-muted)', fontSize: '14px', lineHeight: '1' },
                  onClick: () => {
                    const next = cloneDeep(state.doc);
                    next.palette = next.palette.filter((p) => p !== c);
                    callbacks.onCommitDoc(next, 'Remover cor da paleta');
                  },
                },
                '×'
              ),
            ]
          )
        );
      });
      palSec.appendChild(swatches);

      const usedColors = collectUsedColors(state.doc);
      const usedWrap = el('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '6px', marginTop: '4px' } });
      if (usedColors.length === 0) {
        usedWrap.appendChild(el('span', { style: { color: 'var(--text-muted)', fontSize: '11px' } }, 'Nenhuma cor aplicada ainda'));
      } else {
        usedColors.forEach((uc) => {
          usedWrap.appendChild(
            el('button', {
              title: `${uc} — clique para aplicar`,
              style: { width: '24px', height: '24px', borderRadius: '6px', backgroundColor: uc, border: '1px solid var(--border-strong)' },
              onClick: () => applyColorToSelection(uc, 'fill'),
            })
          );
        });
      }
      palSec.appendChild(el('div', {}, [el('span', { style: { fontSize: '11px', color: 'var(--text-secondary)' } }, 'Cores utilizadas no documento:'), usedWrap]));

      // User-saved palettes (including palettes saved manually from "Identificar Cores")
      const savedPalettes = (colorStore.palettes || []).filter((p) => !p.isBuiltIn);
      const savedSec = el('div', { style: { display: 'flex', flexDirection: 'column', gap: '6px', marginTop: '4px' } });
      savedSec.appendChild(el('div', { className: 'panel-title', style: { margin: '0' } }, `Paletas Salvas (${savedPalettes.length})`));
      if (savedPalettes.length === 0) {
        savedSec.appendChild(
          el('span', { style: { fontSize: '11px', color: 'var(--text-muted)' } }, 'Nenhuma paleta salva ainda.')
        );
      } else {
        savedPalettes.forEach((pal) => {
          const rowSwatches = el('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '4px' } });
          (pal.colors || []).forEach((sw) => {
            const hex = sw.hex || '#8B5CF6';
            rowSwatches.appendChild(
              el('button', {
                type: 'button',
                title: `${pal.name} · ${hex} (clique: preench., Shift+clique: borda)`,
                style: {
                  width: '20px',
                  height: '20px',
                  borderRadius: '4px',
                  backgroundColor: hex,
                  border: '1px solid rgba(255,255,255,0.22)',
                  cursor: 'pointer',
                },
                onClick: (ev) => applyColorToSelection(hex, ev.shiftKey ? 'stroke' : 'fill'),
              })
            );
          });
          savedSec.appendChild(
            el('div', { className: 'studio-card', style: { padding: '6px 8px', display: 'flex', flexDirection: 'column', gap: '5px', borderRadius: '8px' } }, [
              el('span', { style: { fontSize: '11px', fontWeight: '600', color: 'var(--text-primary)' } }, `${pal.name} (${(pal.colors || []).length})`),
              rowSwatches,
            ])
          );
        });
      }
      palSec.appendChild(savedSec);

      // Reusable Variables
      const varSec = el('div', { style: { display: 'flex', flexDirection: 'column', gap: '10px' } });
      varSec.appendChild(el('div', { className: 'panel-title' }, 'Variáveis Reutilizáveis'));
      const varNameInput = el('input', {
        type: 'text',
        className: 'studio-input',
        placeholder: 'Nome da variável...',
        value: newVarName,
        style: { flex: '1' },
        onInput: (e) => { newVarName = e.target.value; },
      });
      varSec.appendChild(
        el('div', { style: { display: 'flex', gap: '6px', alignItems: 'center' } }, [
          el('input', {
            type: 'color',
            value: newVarColor,
            style: { width: '32px', height: '32px', border: 'none', background: 'transparent' },
            onChange: (e) => { newVarColor = e.target.value; },
          }),
          varNameInput,
          el(
            'button',
            {
              className: 'studio-btn primary',
              onClick: () => {
                if (!newVarName.trim()) return;
                const next = cloneDeep(state.doc);
                next.variables.push({
                  id: createId('var'),
                  name: newVarName.trim(),
                  type: 'color',
                  value: newVarColor,
                });
                newVarName = '';
                callbacks.onCommitDoc(next, 'Criar variável');
              },
            },
            'Criar'
          ),
        ])
      );

      const varList = el('div', { style: { display: 'flex', flexDirection: 'column', gap: '6px' } });
      state.doc.variables.forEach((v) => {
        const nameEd = el('input', {
          type: 'text',
          className: 'studio-input',
          style: { flex: '1', height: '28px' },
          value: v.name,
          onChange: (e) => {
            const next = cloneDeep(state.doc);
            const item = next.variables.find((i) => i.id === v.id);
            if (item) item.name = e.target.value;
            callbacks.onCommitDoc(next, 'Renomear variável');
          },
        });
        nameEd.addEventListener('keydown', (e) => { if (e.key === 'Enter') nameEd.blur(); });

        varList.appendChild(
          el(
            'div',
            {
              className: 'studio-card',
              style: { display: 'flex', alignItems: 'center', gap: '8px', padding: '6px 8px', borderRadius: '8px' },
            },
            [
              el('input', {
                type: 'color',
                value: v.value,
                style: { width: '24px', height: '24px', border: 'none', background: 'transparent' },
                onChange: (e) => {
                  const next = cloneDeep(state.doc);
                  const item = next.variables.find((i) => i.id === v.id);
                  if (item) item.value = e.target.value;
                  callbacks.onCommitDoc(next, `Atualizar variável ${v.name}`);
                },
              }),
              nameEd,
              el('span', { className: 'font-mono-num', style: { fontSize: '11px', color: 'var(--text-muted)' } }, `${countVarUsages(v.id)}×`),
              el(
                'button',
                {
                  className: 'studio-btn',
                  style: { padding: '4px 8px' },
                  title: 'Vincular ao preenchimento da seleção',
                  onClick: () => bindVarToSelection(v.id, 'fill'),
                },
                'Preench.'
              ),
              el(
                'button',
                {
                  className: 'icon-btn',
                  style: { width: '24px', height: '24px', color: 'var(--danger)' },
                  onClick: () => {
                    const next = cloneDeep(state.doc);
                    next.variables = next.variables.filter((i) => i.id !== v.id);
                    callbacks.onCommitDoc(next, 'Remover variável');
                  },
                },
                icon('trash', 13)
              ),
            ]
          )
        );
      });
      varSec.appendChild(varList);

      grid.append(palSec, varSec);
      body.appendChild(grid);
      lastScrollContainer = grid;
      lastScrollKey = tabScrollKey;
      bindPanelScrollMemory(grid, tabScrollKey);
      return;
    }

    if (state.activeTab === 'inspetor') {
      const wrap = el('div', { className: 'panel-scroll', style: { padding: '8px', height: '100%' } });
      const table = el('table', { className: 'data-table' });
      table.appendChild(
        el('thead', {}, [
          el('tr', {}, [
            el('th', {}, 'Objeto'),
            el('th', {}, 'Tipo'),
            el('th', { style: { textAlign: 'right' } }, 'X'),
            el('th', { style: { textAlign: 'right' } }, 'Y'),
            el('th', { style: { textAlign: 'right' } }, 'L × A'),
            el('th', { style: { textAlign: 'right' } }, 'Opac.'),
          ]),
        ])
      );
      const tbody = el('tbody');
      Object.values(state.doc.objects).forEach((o) => {
        const isSel = state.selectedIds.includes(o.id);
        tbody.appendChild(
          el(
            'tr',
            {
              className: isSel ? 'selected' : '',
              style: { cursor: 'pointer' },
              onClick: () => callbacks.onSelectIds([o.id]),
            },
            [
              el('td', { style: { fontWeight: '500', maxWidth: '140px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, o.name),
              el('td', { style: { color: 'var(--text-secondary)' } }, o.kind),
              el('td', { className: 'font-mono-num', style: { textAlign: 'right' } }, Math.round(o.transform.x)),
              el('td', { className: 'font-mono-num', style: { textAlign: 'right' } }, Math.round(o.transform.y)),
              el('td', { className: 'font-mono-num', style: { textAlign: 'right' } }, `${Math.round(o.transform.width)}×${Math.round(o.transform.height)}`),
              el('td', { className: 'font-mono-num', style: { textAlign: 'right' } }, `${Math.round(o.opacity * 100)}%`),
            ]
          )
        );
      });
      table.appendChild(tbody);
      wrap.appendChild(table);
      body.appendChild(wrap);
      lastScrollContainer = wrap;
      lastScrollKey = tabScrollKey;
      bindPanelScrollMemory(wrap, tabScrollKey);
    }
  }

  return {
    el: root,
    update: (nextState) => {
      state = { ...state, ...nextState };
      renderTabs();
      renderBody();
    },
  };
}
