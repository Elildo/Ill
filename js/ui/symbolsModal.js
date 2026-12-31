import { el } from '../core/dom.js';
import { cloneDeep } from '../core/objectManager.js';
import { mountSanitizedSvg } from '../core/safeSvg.js';
import {
  countSymbolInstances,
  createSymbolMasterFromSelection,
  deleteSymbolMaster,
  duplicateSymbolMaster,
  insertSymbolInstance,
  renderSymbolThumbnailSvg,
  unlinkSymbolInstance,
  updateSymbolMaster,
} from '../geometry/symbolEngine.js';
import { icon } from './icons.js';

export function openSymbolsModal(options) {
  const {
    doc: initialDoc,
    selectedIds = [],
    initialSymbolId = null,
    onCommitDoc,
    onSelectIds,
    onNotify,
  } = options;

  let currentDoc = cloneDeep(initialDoc);
  let activeSymbolId = initialSymbolId || Object.keys(currentDoc.symbols || {})[0] || null;
  let searchQuery = '';

  const backdrop = el('div', { className: 'modal-backdrop' });
  const modal = el('div', {
    className: 'modal-card',
    style: { width: 'min(92vw, 820px)', maxHeight: '88vh', display: 'flex', flexDirection: 'column' },
  });

  const body = el('div', {
    style: { display: 'grid', gridTemplateColumns: '1fr 300px', gap: '12px', padding: '14px', overflow: 'hidden', flex: '1', minHeight: '380px' },
  });

  const listPane = el('div', { style: { display: 'flex', flexDirection: 'column', gap: '10px', overflowY: 'auto', paddingRight: '4px' } });
  const editorPane = el('div', { className: 'studio-card', style: { padding: '12px', display: 'flex', flexDirection: 'column', gap: '10px', overflowY: 'auto' } });

  const commit = (nextDoc, label, nextSelected = null) => {
    currentDoc = nextDoc;
    onCommitDoc?.(nextDoc, label);
    if (nextSelected) onSelectIds?.(nextSelected);
    render();
  };

  function renderEditor() {
    editorPane.innerHTML = '';
    const sym = activeSymbolId ? currentDoc.symbols?.[activeSymbolId] : null;
    if (!sym) {
      editorPane.appendChild(
        el('div', { style: { color: 'var(--text-muted)', fontSize: '12px', margin: 'auto', textAlign: 'center' } }, [
          'Selecione um símbolo à esquerda para inspecionar e editar a definição mestre (<symbol>).',
        ])
      );
      return;
    }

    const instCount = countSymbolInstances(currentDoc, sym.id);
    const thumbWrap = el('div', {
      style: {
        height: '120px',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: '8px',
        background: 'repeating-conic-gradient(#1b1d25 0% 25%, #232631 0% 50%) 50% / 16px 16px',
        border: '1px solid var(--border-subtle)',
      },
    });
    mountSanitizedSvg(thumbWrap, renderSymbolThumbnailSvg(sym, currentDoc, 96));

    const nameInput = el('input', {
      type: 'text',
      className: 'studio-input',
      value: sym.name || 'Símbolo',
      onChange: (e) => {
        const res = updateSymbolMaster(currentDoc, sym.id, (s) => {
          s.name = e.target.value.trim() || 'Símbolo';
        });
        commit(res.nextDoc, res.label);
      },
    });

    const wInput = el('input', {
      type: 'number',
      min: '4',
      className: 'studio-input font-mono-num',
      value: Math.round(sym.width || 100),
      onChange: (e) => {
        const res = updateSymbolMaster(currentDoc, sym.id, (s) => {
          s.width = Math.max(4, Number(e.target.value) || 100);
        });
        commit(res.nextDoc, res.label);
      },
    });

    const hInput = el('input', {
      type: 'number',
      min: '4',
      className: 'studio-input font-mono-num',
      value: Math.round(sym.height || 100),
      onChange: (e) => {
        const res = updateSymbolMaster(currentDoc, sym.id, (s) => {
          s.height = Math.max(4, Number(e.target.value) || 100);
        });
        commit(res.nextDoc, res.label);
      },
    });

    const parSel = el('select', {
      className: 'studio-input',
      value: sym.preserveAspectRatio || 'xMidYMid meet',
      onChange: (e) => {
        const res = updateSymbolMaster(currentDoc, sym.id, (s) => {
          s.preserveAspectRatio = e.target.value;
        });
        commit(res.nextDoc, res.label);
      },
    }, [
      el('option', { value: 'xMidYMid meet' }, 'xMidYMid meet (Proporcional)'),
      el('option', { value: 'none' }, 'none (Esticar)'),
      el('option', { value: 'xMidYMid slice' }, 'xMidYMid slice (Preencher)'),
    ]);

    editorPane.append(
      el('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center' } }, [
        el('div', { style: { fontWeight: '700', fontSize: '12.5px' } }, 'Editor de Símbolo Mestre'),
        el('span', { className: 'font-mono-num', style: { fontSize: '10.5px', color: 'var(--accent-bright)' } }, `${instCount} inst.`),
      ]),
      thumbWrap,
      el('label', { className: 'field-label' }, ['Nome do símbolo', nameInput]),
      el('div', { className: 'grid-2' }, [
        el('label', { className: 'field-label' }, ['ViewBox L', wInput]),
        el('label', { className: 'field-label' }, ['ViewBox A', hInput]),
      ]),
      el('label', { className: 'field-label' }, ['preserveAspectRatio', parSel])
    );

    // Quick edit master children colors/strokes so editing master updates ALL instances live
    const childList = Object.values(sym.objects || {}).filter((o) => o && (o.kind === 'shape' || o.kind === 'path' || o.kind === 'text'));
    if (childList.length > 0) {
      editorPane.appendChild(el('div', { className: 'panel-title', style: { marginTop: '4px' } }, `Elementos Mestres (${childList.length})`));
      const elemsWrap = el('div', { style: { display: 'flex', flexDirection: 'column', gap: '4px', maxHeight: '140px', overflowY: 'auto' } });
      childList.forEach((ch) => {
        elemsWrap.appendChild(
          el('div', { style: { display: 'flex', alignItems: 'center', gap: '6px', padding: '4px 6px', borderRadius: '6px', background: 'rgba(255,255,255,0.03)' } }, [
            el('input', {
              type: 'color',
              title: 'Cor de preenchimento mestre',
              value: ch.kind === 'text' ? (ch.text?.color || '#ffffff') : (ch.fill?.color || '#8B5CF6'),
              style: { width: '24px', height: '24px', border: 'none', background: 'transparent' },
              onChange: (e) => {
                const res = updateSymbolMaster(currentDoc, sym.id, (s) => {
                  const target = s.objects?.[ch.id];
                  if (!target) return;
                  if (target.kind === 'text' && target.text) target.text.color = e.target.value;
                  else if (target.fill) {
                    target.fill.type = 'solid';
                    target.fill.color = e.target.value;
                  }
                });
                commit(res.nextDoc, res.label);
              },
            }),
            el('span', { style: { fontSize: '11px', flex: '1', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, ch.name || ch.kind),
            el('span', { className: 'font-mono-num', style: { fontSize: '10px', color: 'var(--text-muted)' } }, `${Math.round(ch.transform?.width || 0)}×${Math.round(ch.transform?.height || 0)}`),
          ])
        );
      });
      editorPane.appendChild(elemsWrap);
    }

    editorPane.appendChild(
      el('div', { style: { display: 'flex', flexDirection: 'column', gap: '6px', marginTop: 'auto' } }, [
        el('button', {
          className: 'studio-btn primary',
          style: { width: '100%' },
          onClick: () => {
            const res = insertSymbolInstance(currentDoc, sym.id);
            if (res.instanceId) {
              commit(res.nextDoc, res.label, [res.instanceId]);
              onNotify?.(`Instância de "${sym.name}" inserida no artboard.`, 'success');
            }
          },
        }, [icon('plus', 13), 'Inserir Instância no Artboard']),
        el('div', { className: 'grid-2' }, [
          el('button', {
            className: 'studio-btn',
            onClick: () => {
              const res = duplicateSymbolMaster(currentDoc, sym.id);
              if (res.symbolId) {
                activeSymbolId = res.symbolId;
                commit(res.nextDoc, res.label);
              }
            },
          }, [icon('copy', 12), 'Duplicar']),
          el('button', {
            className: 'studio-btn danger',
            title: 'Remove o símbolo mestre convertendo eventuais instâncias em objetos independentes',
            onClick: () => {
              const res = deleteSymbolMaster(currentDoc, sym.id, { unlinkInstances: true });
              activeSymbolId = Object.keys(res.nextDoc.symbols || {})[0] || null;
              commit(res.nextDoc, res.label);
            },
          }, [icon('trash', 12), 'Excluir']),
        ]),
      ])
    );
  }

  function renderList() {
    listPane.innerHTML = '';
    const symbols = Object.values(currentDoc.symbols || {});
    const filtered = searchQuery.trim()
      ? symbols.filter((s) => (s.name || '').toLowerCase().includes(searchQuery.toLowerCase()))
      : symbols;

    const toolbar = el('div', { style: { display: 'flex', gap: '6px', alignItems: 'center' } }, [
      el('input', {
        type: 'search',
        className: 'studio-input',
        placeholder: 'Filtrar símbolos...',
        value: searchQuery,
        style: { flex: '1', height: '30px' },
        onInput: (e) => {
          searchQuery = e.target.value;
          renderList();
        },
      }),
      el('button', {
        className: 'studio-btn primary',
        style: { height: '30px', fontSize: '11px', whiteSpace: 'nowrap' },
        disabled: selectedIds.length === 0,
        title: selectedIds.length > 0 ? 'Transformar seleção atual em símbolo SVG reutilizável' : 'Selecione objetos no canvas primeiro',
        onClick: () => {
          const res = createSymbolMasterFromSelection(currentDoc, selectedIds, `Símbolo ${symbols.length + 1}`);
          if (res.symbolId) {
            activeSymbolId = res.symbolId;
            commit(res.nextDoc, res.label, [res.instanceId]);
            onNotify?.('Símbolo criado com sucesso!', 'success');
          }
        },
      }, [icon('plus', 13), 'Criar da Seleção']),
    ]);
    listPane.appendChild(toolbar);

    if (filtered.length === 0) {
      listPane.appendChild(
        el('div', { className: 'studio-card', style: { padding: '24px', textAlign: 'center', color: 'var(--text-muted)', fontSize: '12px' } }, [
          symbols.length === 0
            ? 'Nenhum símbolo no documento. Selecione objetos no canvas e clique em "Criar da Seleção" ou importe um SVG com <symbol>.'
            : 'Nenhum símbolo encontrado para a busca.',
        ])
      );
      return;
    }

    const grid = el('div', {
      style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(136px, 1fr))', gap: '8px' },
    });

    filtered.forEach((sym) => {
      const count = countSymbolInstances(currentDoc, sym.id);
      const isSelected = sym.id === activeSymbolId;
      const thumb = el('div', {
        style: {
          height: '72px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: 'rgba(0,0,0,0.22)',
          borderRadius: '6px',
        },
      });
      mountSanitizedSvg(thumb, renderSymbolThumbnailSvg(sym, currentDoc, 56));

      const card = el('div', {
        className: 'studio-card',
        style: {
          padding: '8px',
          display: 'flex',
          flexDirection: 'column',
          gap: '6px',
          cursor: 'pointer',
          borderColor: isSelected ? 'var(--accent-primary)' : undefined,
          background: isSelected ? 'rgba(139, 92, 246, 0.12)' : undefined,
        },
        onClick: () => {
          activeSymbolId = sym.id;
          render();
        },
      }, [
        thumb,
        el('div', { style: { fontWeight: '600', fontSize: '11.5px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, sym.name || 'Símbolo'),
        el('div', { className: 'font-mono-num', style: { fontSize: '10px', color: 'var(--text-secondary)', display: 'flex', justifyContent: 'space-between' } }, [
          `${Math.round(sym.width || 0)}×${Math.round(sym.height || 0)}`,
          `${count}×`,
        ]),
      ]);
      grid.appendChild(card);
    });
    listPane.appendChild(grid);
  }

  function render() {
    renderList();
    renderEditor();
  }

  // Also show quick action to unlink if an instance is currently selected
  const selectedInst = selectedIds.length === 1 ? currentDoc.objects?.[selectedIds[0]] : null;
  const headerActions = [
    ...(selectedInst?.kind === 'symbolInstance'
      ? [
          el('button', {
            className: 'studio-btn outline',
            style: { fontSize: '11px', height: '28px' },
            onClick: () => {
              const res = unlinkSymbolInstance(currentDoc, selectedInst.id);
              commit(res.nextDoc, res.label, res.createdIds);
              onNotify?.('Instância desvinculada em objetos editáveis.', 'success');
            },
          }, [icon('unlink', 12), 'Desvincular Seleção']),
        ]
      : []),
    el('button', { className: 'icon-btn', onClick: () => backdrop.remove() }, icon('close', 16)),
  ];

  modal.append(
    el('div', { className: 'modal-header' }, [
      el('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', fontWeight: '700' } }, [
        icon('layers', 16),
        'Biblioteca & Editor de Símbolos SVG (<symbol>)',
      ]),
      el('div', { style: { display: 'flex', gap: '6px', alignItems: 'center' } }, headerActions),
    ]),
    body
  );
  body.append(listPane, editorPane);
  backdrop.appendChild(modal);
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) backdrop.remove();
  });
  document.body.appendChild(backdrop);
  render();
}
