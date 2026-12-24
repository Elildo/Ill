import { el } from '../core/dom.js';
import {
  ASSET_CATEGORIES,
  buildAssetRecordFromObject,
  deleteAsset,
  exportAssetsAsJsonPack,
  importAssetsFromJsonPack,
  listAssets,
  saveAsset,
} from './assetLibraryEngine.js';
import { icon } from '../ui/icons.js';

/**
 * Asset Library Modal with categories, tag search, grid preview, save selected object,
 * drag-and-drop / click insert to canvas, and JSON pack import/export.
 */
export function openAssetLibraryModal({
  getDoc,
  getSelectedIds,
  onInsertAsset,
  onNotify,
}) {
  let activeCategory = 'all';
  let searchQuery = '';

  const backdrop = el('div', {
    className: 'modal-backdrop',
    style: {
      position: 'fixed', inset: '0', background: 'rgba(6, 10, 18, 0.62)', backdropFilter: 'blur(6px)',
      display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px', zIndex: '205',
    },
    onClick: (e) => { if (e.target === backdrop) close(); },
  });

  const dialog = el('div', {
    className: 'modal-dialog',
    style: {
      width: 'min(620px, 100%)', maxHeight: '86vh', display: 'flex', flexDirection: 'column',
      borderRadius: '16px', overflow: 'hidden', background: 'var(--bg-surface, #161822)',
      border: '1px solid var(--border-strong, rgba(255,255,255,0.14))',
      boxShadow: '0 22px 60px rgba(0,0,0,0.5)',
    },
    onPointerDown: (e) => e.stopPropagation(),
  });

  const grid = el('div', {
    style: {
      display: 'grid',
      gridTemplateColumns: 'repeat(auto-fill, minmax(120px, 1fr))',
      gap: '10px',
      minHeight: '140px',
    },
  });

  const nameInp = el('input', {
    className: 'studio-input',
    type: 'text',
    placeholder: 'Nome do ativo...',
    style: { flex: '1', fontSize: '12px' },
  });

  const tagsInp = el('input', {
    className: 'studio-input',
    type: 'text',
    placeholder: 'Tags (ex: logo, ícone)',
    style: { width: '150px', fontSize: '12px' },
  });

  const catSaveSel = el('select', {
    className: 'studio-input',
    style: { width: '115px', fontSize: '12px' },
  }, ASSET_CATEGORIES.filter((c) => c.id !== 'all').map((c) => el('option', { value: c.id }, c.label)));

  const refresh = async () => {
    const items = await listAssets({ category: activeCategory, query: searchQuery });
    grid.innerHTML = '';
    if (items.length === 0) {
      grid.appendChild(el('div', {
        style: { gridColumn: '1 / -1', textAlign: 'center', color: 'var(--text-secondary)', fontSize: '12.5px', padding: '30px 10px' },
      }, 'Nenhum ativo encontrado. Selecione um objeto no canvas e salve na biblioteca!'));
      return;
    }

    items.forEach((asset) => {
      const card = el('div', {
        draggable: 'true',
        style: {
          borderRadius: '12px',
          border: '1px solid var(--border-subtle, rgba(255,255,255,0.08))',
          background: 'rgba(255,255,255,0.03)',
          padding: '8px',
          display: 'flex',
          flexDirection: 'column',
          gap: '6px',
          cursor: 'grab',
        },
        onDragStart: (e) => {
          e.dataTransfer?.setData('application/x-vecstudio-asset', JSON.stringify(asset));
        },
      }, [
        el('div', {
          style: {
            height: '62px',
            borderRadius: '8px',
            background: 'rgba(255,255,255,0.05)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            overflow: 'hidden',
          },
          innerHTML: asset.previewSvg || '',
        }),
        el('div', {
          style: { fontSize: '11.5px', fontWeight: '600', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' },
        }, asset.name),
        el('div', { style: { display: 'flex', gap: '4px' } }, [
          el('button', {
            className: 'studio-btn primary',
            style: { flex: '1', padding: '3px 6px', fontSize: '11px' },
            onClick: () => {
              onInsertAsset?.(asset);
              onNotify?.(`Ativo "${asset.name}" inserido.`, 'success');
            },
          }, 'Inserir'),
          el('button', {
            className: 'node-ctx-btn',
            style: { padding: '3px 5px' },
            title: 'Excluir ativo',
            onClick: async () => {
              await deleteAsset(asset.id);
              refresh();
            },
          }, [icon('trash', 12)]),
        ]),
      ]);
      grid.appendChild(card);
    });
  };

  const tabsRow = el('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '6px' } },
    ASSET_CATEGORIES.map((c) => {
      const btn = el('button', {
        className: `studio-btn ${activeCategory === c.id ? 'primary' : ''}`,
        style: { padding: '4px 10px', fontSize: '11.5px' },
        onClick: () => {
          activeCategory = c.id;
          Array.from(tabsRow.children).forEach((ch, idx) => {
            ch.className = `studio-btn ${ASSET_CATEGORIES[idx].id === activeCategory ? 'primary' : ''}`;
          });
          refresh();
        },
      }, c.label);
      return btn;
    })
  );

  const searchInp = el('input', {
    className: 'studio-input',
    type: 'search',
    placeholder: 'Buscar por nome ou tag...',
    style: { width: '100%', fontSize: '12px' },
    onInput: (e) => { searchQuery = e.target.value; refresh(); },
  });

  const importInp = el('input', {
    type: 'file',
    accept: '.json,application/json',
    style: { display: 'none' },
    onChange: async (e) => {
      const f = e.target.files?.[0];
      if (!f) return;
      try {
        const txt = await f.text();
        const count = await importAssetsFromJsonPack(txt);
        onNotify?.(`${count} ativo(s) importado(s)!`, 'success');
        refresh();
      } catch {
        onNotify?.('Arquivo JSON inválido.', 'error');
      }
      e.target.value = '';
    },
  });

  const header = el('div', {
    style: {
      display: 'flex', alignItems: 'center', justifyContent: 'space-between',
      padding: '14px 16px', borderBottom: '1px solid var(--border-subtle, rgba(255,255,255,0.08))',
    },
  }, [
    el('div', {}, [
      el('h3', { style: { margin: '0', fontSize: '15px', fontWeight: '700' } }, 'Biblioteca de Ativos'),
      el('div', { style: { fontSize: '11.5px', color: 'var(--text-secondary)' } }, 'Salvo localmente (IndexedDB) — Ícones, Texturas, Patterns, Símbolos e Pincéis'),
    ]),
    el('button', { className: 'node-ctx-btn', onClick: () => close() }, [icon('close', 16)]),
  ]);

  const body = el('div', {
    style: { padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: '10px', overflowY: 'auto' },
  }, [
    // Save current selection row
    el('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap' } }, [
      nameInp,
      catSaveSel,
      tagsInp,
      el('button', {
        className: 'studio-btn primary',
        onClick: async () => {
          const doc = getDoc?.();
          const ids = getSelectedIds?.() || [];
          const obj = ids.length > 0 ? doc?.objects?.[ids[0]] : null;
          if (!obj) {
            onNotify?.('Selecione um objeto no canvas para salvar.', 'info');
            return;
          }
          const rec = buildAssetRecordFromObject(obj, {
            name: nameInp.value.trim() || obj.name || 'Ativo',
            category: catSaveSel.value,
            tags: tagsInp.value,
          });
          await saveAsset(rec);
          nameInp.value = '';
          tagsInp.value = '';
          onNotify?.(`"${rec.name}" salvo na biblioteca.`, 'success');
          refresh();
        },
      }, 'Salvar Seleção'),
    ]),
    tabsRow,
    searchInp,
    grid,
    importInp,
  ]);

  const footer = el('div', {
    style: {
      display: 'flex', justifyContent: 'space-between', gap: '8px',
      padding: '12px 16px', borderTop: '1px solid var(--border-subtle, rgba(255,255,255,0.08))',
    },
  }, [
    el('div', { style: { display: 'flex', gap: '6px' } }, [
      el('button', { className: 'studio-btn', onClick: () => importInp.click() }, 'Importar JSON'),
      el('button', {
        className: 'studio-btn',
        onClick: async () => {
          const json = await exportAssetsAsJsonPack(activeCategory);
          const blob = new Blob([json], { type: 'application/json' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = `ativos_${activeCategory}.json`;
          a.click();
          URL.revokeObjectURL(url);
          onNotify?.('Pacote JSON exportado.', 'success');
        },
      }, 'Exportar JSON'),
    ]),
    el('button', { className: 'studio-btn', onClick: () => close() }, 'Fechar'),
  ]);

  function close() {
    window.removeEventListener('keydown', onKey);
    backdrop.remove();
  }
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  window.addEventListener('keydown', onKey);

  dialog.append(header, body, footer);
  backdrop.appendChild(dialog);
  document.body.appendChild(backdrop);

  refresh();
}
