import { el } from '../core/dom.js';
import {
  createLiveRepeatGroupInDoc,
  expandLiveRepeatGroup,
  updateLiveRepeatGroup,
} from '../geometry/repeatEngine.js';
import { icon } from '../ui/icons.js';

/**
 * Panel/Modal to create, live-update, or expand Radial & Grid Repeats.
 */
export function openRepeatPanelModal({
  getDoc,
  getSelectedIds,
  onCommitDoc,
  onSelectIds,
  onNotify,
}) {
  const curDoc = getDoc?.();
  const ids = getSelectedIds?.() || [];
  const targetObj = ids.length > 0 ? curDoc?.objects?.[ids[0]] : null;
  if (!targetObj) {
    onNotify?.('Selecione um objeto para repetir.', 'info');
    return;
  }

  let liveGroupId = targetObj.repeatMeta?.live ? targetObj.id : null;
  let mode = targetObj.repeatMeta?.mode || 'radial';
  const state = {
    count: targetObj.repeatMeta?.params?.count ?? 12,
    radius: targetObj.repeatMeta?.params?.radius ?? 110,
    startAngle: targetObj.repeatMeta?.params?.startAngle ?? 0,
    rotateInstances: targetObj.repeatMeta?.params?.rotateInstances !== false,
    rows: targetObj.repeatMeta?.params?.rows ?? 5,
    cols: targetObj.repeatMeta?.params?.cols ?? 5,
    spacingX: targetObj.repeatMeta?.params?.spacingX ?? Math.round((targetObj.transform?.width || 40) + 20),
    spacingY: targetObj.repeatMeta?.params?.spacingY ?? Math.round((targetObj.transform?.height || 40) + 20),
    offsetAlternateRows: Boolean(targetObj.repeatMeta?.params?.offsetAlternateRows),
  };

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
      width: 'min(420px, 100%)', borderRadius: '16px', overflow: 'hidden',
      background: 'var(--bg-surface, #161822)',
      border: '1px solid var(--border-strong, rgba(255,255,255,0.14))',
      boxShadow: '0 22px 60px rgba(0,0,0,0.5)',
    },
    onPointerDown: (e) => e.stopPropagation(),
  });

  const body = el('div', { style: { padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: '12px' } });

  const makeRow = (label, min, max, step, val, onChange) => {
    const out = el('span', { className: 'font-mono-num', style: { fontSize: '12px', minWidth: '40px', textAlign: 'right' } }, String(val));
    const inp = el('input', {
      type: 'range', min: String(min), max: String(max), step: String(step), value: String(val),
      style: { flex: '1' },
      onInput: (e) => {
        const v = Number(e.target.value);
        out.textContent = String(v);
        onChange(v);
      },
    });
    return el('div', { style: { display: 'flex', alignItems: 'center', gap: '10px' } }, [
      el('span', { style: { fontSize: '12px', width: '112px', color: 'var(--text-secondary)' } }, label),
      inp,
      out,
    ]);
  };

  const renderBody = () => {
    body.innerHTML = '';
    body.appendChild(
      el('div', { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px' } }, [
        el('button', {
          className: `studio-btn ${mode === 'radial' ? 'primary' : ''}`,
          onClick: () => { mode = 'radial'; renderBody(); },
        }, 'Radial (Círculo)'),
        el('button', {
          className: `studio-btn ${mode === 'grid' ? 'primary' : ''}`,
          onClick: () => { mode = 'grid'; renderBody(); },
        }, 'Grade (Grid)'),
      ])
    );

    if (mode === 'radial') {
      body.append(
        makeRow('Cópias', 2, 48, 1, state.count, (v) => { state.count = v; }),
        makeRow('Raio (px)', 16, 360, 2, state.radius, (v) => { state.radius = v; }),
        makeRow('Ângulo inicial (°)', 0, 360, 1, state.startAngle, (v) => { state.startAngle = v; }),
        el('label', { style: { display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px' } }, [
          el('input', {
            type: 'checkbox', checked: state.rotateInstances,
            onChange: (e) => { state.rotateInstances = e.target.checked; },
          }),
          el('span', {}, 'Rotacionar cópias ao longo do círculo'),
        ])
      );
    } else {
      body.append(
        makeRow('Linhas', 1, 16, 1, state.rows, (v) => { state.rows = v; }),
        makeRow('Colunas', 1, 16, 1, state.cols, (v) => { state.cols = v; }),
        makeRow('Espaço X (px)', 8, 260, 2, state.spacingX, (v) => { state.spacingX = v; }),
        makeRow('Espaço Y (px)', 8, 260, 2, state.spacingY, (v) => { state.spacingY = v; }),
        el('label', { style: { display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px' } }, [
          el('input', {
            type: 'checkbox', checked: state.offsetAlternateRows,
            onChange: (e) => { state.offsetAlternateRows = e.target.checked; },
          }),
          el('span', {}, 'Deslocar linhas alternadas (efeito tijolo)'),
        ])
      );
    }
  };

  const applyRepeat = () => {
    const latest = getDoc?.();
    if (!latest) return;
    if (liveGroupId && latest.objects[liveGroupId]?.repeatMeta?.live) {
      const next = updateLiveRepeatGroup(latest, liveGroupId, state, mode);
      onCommitDoc?.(next, 'Atualizar repetição ao vivo');
      onNotify?.('Repetição ao vivo atualizada.', 'success');
    } else {
      const res = createLiveRepeatGroupInDoc(latest, targetObj.id, mode, state);
      if (res.ok) {
        liveGroupId = res.groupId;
        onCommitDoc?.(res.nextDoc, `Criar repetição ${mode}`);
        onSelectIds?.([res.groupId]);
        onNotify?.(`Repetição criada (${res.count} cópias vivas).`, 'success');
      }
    }
  };

  const header = el('div', {
    style: {
      display: 'flex', alignItems: 'center', justifyContent: 'space-between',
      padding: '14px 16px', borderBottom: '1px solid var(--border-subtle, rgba(255,255,255,0.08))',
    },
  }, [
    el('div', {}, [
      el('h3', { style: { margin: '0', fontSize: '15px', fontWeight: '700' } }, 'Repetição Radial & Grade'),
      el('div', { style: { fontSize: '11.5px', color: 'var(--text-secondary)' } }, 'Objeto vivo — expanda quando quiser editar cada cópia'),
    ]),
    el('button', { className: 'node-ctx-btn', onClick: () => close() }, [icon('close', 16)]),
  ]);

  const footer = el('div', {
    style: {
      display: 'flex', justifyContent: 'space-between', gap: '8px',
      padding: '12px 16px', borderTop: '1px solid var(--border-subtle, rgba(255,255,255,0.08))',
    },
  }, [
    el('button', {
      className: 'studio-btn',
      disabled: !liveGroupId,
      onClick: () => {
        if (!liveGroupId) return;
        const latest = getDoc?.();
        const next = expandLiveRepeatGroup(latest, liveGroupId);
        onCommitDoc?.(next, 'Expandir repetição em objetos');
        onNotify?.('Repetição expandida em objetos individuais.', 'success');
        close();
      },
    }, 'Expandir em objetos'),
    el('div', { style: { display: 'flex', gap: '8px' } }, [
      el('button', { className: 'studio-btn', onClick: () => close() }, 'Fechar'),
      el('button', {
        className: 'studio-btn primary',
        onClick: () => { applyRepeat(); },
      }, liveGroupId ? 'Atualizar' : 'Aplicar'),
    ]),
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

  renderBody();
}
