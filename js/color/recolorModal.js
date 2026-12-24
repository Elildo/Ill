import { el } from '../core/dom.js';
import { COLOR_HARMONY_RULES } from './colorHarmonyEngine.js';
import {
  applyRecolorMapToDoc,
  buildHarmonyReplacementMap,
  buildPresetReplacementMap,
  extractArtworkPalette,
} from './recolorEngine.js';
import { icon } from '../ui/icons.js';

/**
 * Interactive "Before / After" Recolor Artwork modal with live canvas preview.
 */
export function openRecolorArtworkModal({
  getDoc,
  getSelectedIds,
  onPreviewDoc,
  onCommitDoc,
  onNotify,
}) {
  const baseDoc = getDoc?.();
  if (!baseDoc) return;
  const selectedIds = getSelectedIds?.() || [];
  const palette = extractArtworkPalette(baseDoc, selectedIds);

  if (palette.length === 0) {
    onNotify?.('Nenhuma cor editável encontrada na seleção/documento.', 'info');
    return;
  }

  const state = {
    preserveNeutrals: true,
    harmonyBase: palette[0].color,
    harmonyRule: 'complementary',
    colorMap: Object.fromEntries(palette.map((p) => [p.color, p.color])),
  };

  const backdrop = el('div', {
    className: 'modal-backdrop',
    style: {
      position: 'fixed',
      inset: '0',
      background: 'rgba(6, 10, 18, 0.62)',
      backdropFilter: 'blur(6px)',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      padding: '16px',
      zIndex: '210',
    },
    onClick: (e) => {
      if (e.target === backdrop) cancel();
    },
  });

  const dialog = el('div', {
    className: 'modal-dialog',
    style: {
      width: 'min(560px, 100%)',
      maxHeight: '86vh',
      display: 'flex',
      flexDirection: 'column',
      borderRadius: '16px',
      overflow: 'hidden',
      background: 'var(--bg-surface, #161822)',
      border: '1px solid var(--border-strong, rgba(255,255,255,0.14))',
      boxShadow: '0 22px 60px rgba(0, 0, 0, 0.5)',
    },
    onPointerDown: (e) => e.stopPropagation(),
  });

  const listContainer = el('div', {
    style: {
      display: 'flex',
      flexDirection: 'column',
      gap: '6px',
      maxHeight: '280px',
      overflowY: 'auto',
      paddingRight: '4px',
    },
  });

  const pushPreview = () => {
    const res = applyRecolorMapToDoc(baseDoc, selectedIds, state.colorMap, {
      preserveNeutrals: state.preserveNeutrals,
    });
    onPreviewDoc?.(res.nextDoc);
  };

  const renderRows = () => {
    listContainer.innerHTML = '';
    palette.forEach((entry) => {
      const currentTarget = state.colorMap[entry.color] || entry.color;
      const swatchPicker = el('input', {
        type: 'color',
        value: currentTarget,
        style: {
          width: '32px',
          height: '26px',
          padding: '0',
          border: '1px solid var(--border-strong)',
          borderRadius: '6px',
          background: 'transparent',
          cursor: 'pointer',
        },
        onInput: (e) => {
          state.colorMap[entry.color] = e.target.value.toUpperCase();
          hexInp.value = e.target.value.toUpperCase();
          pushPreview();
        },
      });
      const hexInp = el('input', {
        className: 'studio-input font-mono-num',
        type: 'text',
        value: currentTarget,
        style: { width: '92px', fontSize: '12px' },
        onChange: (e) => {
          const v = e.target.value.trim().toUpperCase();
          if (/^#[0-9A-F]{6}$/.test(v)) {
            state.colorMap[entry.color] = v;
            swatchPicker.value = v;
            pushPreview();
          }
        },
      });

      const row = el('div', {
        style: {
          display: 'grid',
          gridTemplateColumns: '1fr 24px 1fr',
          alignItems: 'center',
          gap: '8px',
          padding: '6px 10px',
          borderRadius: '10px',
          background: 'rgba(255,255,255,0.03)',
          border: '1px solid var(--border-subtle, rgba(255,255,255,0.06))',
        },
      }, [
        el('div', { style: { display: 'flex', alignItems: 'center', gap: '8px' } }, [
          el('span', {
            style: {
              width: '24px',
              height: '24px',
              borderRadius: '6px',
              background: entry.color,
              border: '1px solid rgba(255,255,255,0.2)',
              flexShrink: '0',
            },
          }),
          el('span', { className: 'font-mono-num', style: { fontSize: '12px' } }, entry.color),
          el('span', { style: { fontSize: '10.5px', color: 'var(--text-secondary)' } }, `×${entry.count}`),
        ]),
        el('span', { style: { textAlign: 'center', color: 'var(--text-secondary)' } }, '→'),
        el('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', justifyContent: 'flex-end' } }, [
          swatchPicker,
          hexInp,
        ]),
      ]);
      listContainer.appendChild(row);
    });
  };

  const ruleSel = el('select', {
    className: 'studio-input',
    style: { flex: '1', fontSize: '12px' },
    onChange: (e) => { state.harmonyRule = e.target.value; },
  }, COLOR_HARMONY_RULES.map((r) => el('option', { value: r.id }, r.label)));

  const basePicker = el('input', {
    type: 'color',
    value: state.harmonyBase,
    style: {
      width: '30px',
      height: '28px',
      padding: '0',
      border: '1px solid var(--border-strong)',
      borderRadius: '6px',
      cursor: 'pointer',
    },
    onInput: (e) => { state.harmonyBase = e.target.value.toUpperCase(); },
  });

  const preserveChk = el('input', {
    type: 'checkbox',
    checked: true,
    onChange: (e) => {
      state.preserveNeutrals = e.target.checked;
      pushPreview();
    },
  });

  const body = el('div', {
    style: {
      padding: '14px 16px',
      display: 'flex',
      flexDirection: 'column',
      gap: '12px',
      overflowY: 'auto',
    },
  }, [
    // Quick presets row
    el('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '6px', alignItems: 'center' } }, [
      el('button', {
        className: 'studio-btn',
        onClick: () => {
          state.colorMap = buildPresetReplacementMap(palette, 'grayscale', state.preserveNeutrals);
          renderRows();
          pushPreview();
        },
      }, 'Escala de cinza'),
      el('button', {
        className: 'studio-btn',
        onClick: () => {
          state.colorMap = buildPresetReplacementMap(palette, 'invert', state.preserveNeutrals);
          renderRows();
          pushPreview();
        },
      }, 'Inverter cores'),
      el('button', {
        className: 'studio-btn',
        onClick: () => {
          state.colorMap = Object.fromEntries(palette.map((p) => [p.color, p.color]));
          renderRows();
          pushPreview();
        },
      }, 'Resetar'),
      el('label', { style: { display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', marginLeft: 'auto' } }, [
        preserveChk,
        el('span', {}, 'Preservar preto/branco'),
      ]),
    ]),
    // Harmony recoloring row
    el('div', { style: { display: 'flex', gap: '8px', alignItems: 'center' } }, [
      basePicker,
      ruleSel,
      el('button', {
        className: 'studio-btn primary',
        onClick: () => {
          state.colorMap = buildHarmonyReplacementMap(palette, state.harmonyBase, state.harmonyRule, state.preserveNeutrals);
          renderRows();
          pushPreview();
        },
      }, 'Aplicar Harmonia'),
    ]),
    // Header label
    el('div', {
      style: {
        display: 'grid',
        gridTemplateColumns: '1fr 24px 1fr',
        fontSize: '11px',
        color: 'var(--text-secondary)',
        padding: '0 10px',
      },
    }, [
      el('span', {}, 'ANTES (Original)'),
      el('span', {}, ''),
      el('span', { style: { textAlign: 'right' } }, 'DEPOIS (Nova cor)'),
    ]),
    listContainer,
  ]);

  const header = el('div', {
    style: {
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      padding: '14px 16px',
      borderBottom: '1px solid var(--border-subtle, rgba(255,255,255,0.08))',
    },
  }, [
    el('div', {}, [
      el('h3', { style: { margin: '0', fontSize: '15px', fontWeight: '700' } }, 'Recolorir Arte (Antes / Depois)'),
      el('div', { style: { fontSize: '11.5px', color: 'var(--text-secondary)' } },
        `${palette.length} cor(es) única(s) — ${selectedIds.length > 0 ? 'na seleção' : 'no documento'}`),
    ]),
    el('button', { className: 'node-ctx-btn', onClick: () => cancel() }, [icon('close', 16)]),
  ]);

  const footer = el('div', {
    style: {
      display: 'flex',
      justifyContent: 'flex-end',
      gap: '8px',
      padding: '12px 16px',
      borderTop: '1px solid var(--border-subtle, rgba(255,255,255,0.08))',
    },
  }, [
    el('button', { className: 'studio-btn', onClick: () => cancel() }, 'Cancelar'),
    el('button', {
      className: 'studio-btn primary',
      onClick: () => {
        const res = applyRecolorMapToDoc(baseDoc, selectedIds, state.colorMap, {
          preserveNeutrals: state.preserveNeutrals,
        });
        cleanup();
        if (res.ok) {
          onCommitDoc?.(res.nextDoc, 'Recolorir arte');
          onNotify?.(`${res.replacedCount} aplicação(ões) de cor atualizadas.`, 'success');
        } else {
          onPreviewDoc?.(baseDoc);
          onNotify?.('Nenhuma alteração de cor foi feita.', 'info');
        }
      },
    }, 'Confirmar Recolor'),
  ]);

  function cleanup() {
    window.removeEventListener('keydown', onKey);
    backdrop.remove();
  }

  function cancel() {
    onPreviewDoc?.(baseDoc);
    cleanup();
  }

  const onKey = (e) => {
    if (e.key === 'Escape') cancel();
  };
  window.addEventListener('keydown', onKey);

  dialog.append(header, body, footer);
  backdrop.appendChild(dialog);
  document.body.appendChild(backdrop);

  renderRows();
}
