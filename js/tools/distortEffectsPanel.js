import { el } from '../core/dom.js';
import { cloneDeep } from '../core/objectManager.js';
import { expandPathEffectsOnObject } from '../geometry/pathDistortEffects.js';
import { icon } from '../ui/icons.js';

/**
 * Modal/Panel with tabs for Roughen, Zigzag, and Scribble non-destructive path effects.
 */
export function openDistortEffectsModal({
  getDoc,
  getSelectedIds,
  onCommitDoc,
  onNotify,
}) {
  const curDoc = getDoc?.();
  const ids = getSelectedIds?.() || [];
  const obj = ids.length > 0 ? curDoc?.objects?.[ids[0]] : null;
  if (!obj || (obj.kind !== 'path' && obj.kind !== 'shape')) {
    onNotify?.('Selecione uma forma ou caminho vetorial primeiro.', 'info');
    return;
  }

  let activeTab = 'roughen';
  const existing = Array.isArray(obj.pathEffects) ? obj.pathEffects : [];
  const findParams = (type, defaults) => {
    const f = existing.find((e) => e.type === type);
    return f ? { enabled: f.enabled !== false, ...defaults, ...(f.params || {}) } : { enabled: false, ...defaults };
  };

  const state = {
    roughen: findParams('roughen', { size: 6, detail: 4, smooth: true, seed: 1337 }),
    zigzag: findParams('zigzag', { size: 8, ridgesPerSegment: 4, smooth: false }),
    scribble: findParams('scribble', { angle: 35, lineSpacing: 8, variation: 2.5, loopiness: 0.25, seed: 777 }),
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
      zIndex: '205',
    },
    onClick: (e) => { if (e.target === backdrop) close(); },
  });

  const dialog = el('div', {
    className: 'modal-dialog',
    style: {
      width: 'min(440px, 100%)',
      display: 'flex',
      flexDirection: 'column',
      borderRadius: '16px',
      overflow: 'hidden',
      background: 'var(--bg-surface, #161822)',
      border: '1px solid var(--border-strong, rgba(255,255,255,0.14))',
      boxShadow: '0 22px 60px rgba(0,0,0,0.5)',
    },
    onPointerDown: (e) => e.stopPropagation(),
  });

  const body = el('div', { style: { padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: '12px' } });

  const makeSliderRow = (label, min, max, step, val, onChange) => {
    const numEl = el('span', { className: 'font-mono-num', style: { fontSize: '12px', minWidth: '38px', textAlign: 'right' } }, String(val));
    const inp = el('input', {
      type: 'range', min: String(min), max: String(max), step: String(step), value: String(val),
      style: { flex: '1' },
      onInput: (e) => {
        const v = Number(e.target.value);
        numEl.textContent = String(v);
        onChange(v);
      },
    });
    return el('div', { style: { display: 'flex', alignItems: 'center', gap: '10px' } }, [
      el('span', { style: { fontSize: '12px', width: '115px', color: 'var(--text-secondary)' } }, label),
      inp,
      numEl,
    ]);
  };

  const applyLiveEffectsToDoc = (label) => {
    const latest = getDoc?.();
    if (!latest) return;
    const next = cloneDeep(latest);
    const effectsArr = [];
    ['roughen', 'zigzag', 'scribble'].forEach((type) => {
      if (state[type].enabled) {
        const { enabled, ...params } = state[type];
        effectsArr.push({ type, enabled: true, params });
      }
    });
    ids.forEach((id) => {
      const o = next.objects[id];
      if (!o || (o.kind !== 'path' && o.kind !== 'shape')) return;
      if (effectsArr.length > 0) o.pathEffects = cloneDeep(effectsArr);
      else delete o.pathEffects;
    });
    onCommitDoc?.(next, label || 'Aplicar efeito de distorção');
  };

  const renderContent = () => {
    body.innerHTML = '';
    // Tabs
    const tabs = el('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '6px' } },
      [
        ['roughen', 'Roughen'],
        ['zigzag', 'Zigzag'],
        ['scribble', 'Scribble'],
      ].map(([id, lbl]) => el('button', {
        className: `studio-btn ${activeTab === id ? 'primary' : ''}`,
        onClick: () => { activeTab = id; renderContent(); },
      }, `${lbl}${state[id].enabled ? ' •' : ''}`))
    );
    body.appendChild(tabs);

    const cfg = state[activeTab];
    const enableChk = el('input', {
      type: 'checkbox',
      checked: cfg.enabled,
      onChange: (e) => {
        cfg.enabled = e.target.checked;
        renderContent();
      },
    });
    body.appendChild(el('label', { style: { display: 'flex', alignItems: 'center', gap: '8px', fontSize: '13px', fontWeight: '600' } }, [
      enableChk,
      el('span', {}, `Ativar ${activeTab === 'roughen' ? 'Roughen (Irregular)' : activeTab === 'zigzag' ? 'Zigzag (Dentes)' : 'Scribble (Hachura/Rabisco)'}`),
    ]));

    if (activeTab === 'roughen') {
      body.append(
        makeSliderRow('Tamanho (px)', 0, 36, 0.5, cfg.size, (v) => { cfg.size = v; }),
        makeSliderRow('Detalhe / Densidade', 1, 16, 1, cfg.detail, (v) => { cfg.detail = v; }),
        el('label', { style: { display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px' } }, [
          el('input', {
            type: 'checkbox', checked: cfg.smooth,
            onChange: (e) => { cfg.smooth = e.target.checked; },
          }),
          el('span', {}, 'Cantos suavizados (curvas)'),
        ])
      );
    } else if (activeTab === 'zigzag') {
      body.append(
        makeSliderRow('Altura (px)', 0, 36, 0.5, cfg.size, (v) => { cfg.size = v; }),
        makeSliderRow('Picos por seg.', 1, 12, 1, cfg.ridgesPerSegment, (v) => { cfg.ridgesPerSegment = v; }),
        el('label', { style: { display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px' } }, [
          el('input', {
            type: 'checkbox', checked: cfg.smooth,
            onChange: (e) => { cfg.smooth = e.target.checked; },
          }),
          el('span', {}, 'Ondulado (smooth) em vez de dentes retos'),
        ])
      );
    } else {
      body.append(
        makeSliderRow('Ângulo (°)', -90, 90, 1, cfg.angle, (v) => { cfg.angle = v; }),
        makeSliderRow('Espaçamento', 3, 28, 1, cfg.lineSpacing, (v) => { cfg.lineSpacing = v; }),
        makeSliderRow('Variação', 0, 12, 0.5, cfg.variation, (v) => { cfg.variation = v; }),
        makeSliderRow('Curvatura', 0, 1, 0.05, cfg.loopiness, (v) => { cfg.loopiness = v; })
      );
    }
  };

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
      el('h3', { style: { margin: '0', fontSize: '15px', fontWeight: '700' } }, 'Efeitos de Distorção'),
      el('div', { style: { fontSize: '11.5px', color: 'var(--text-secondary)' } }, 'Não destrutivos — podem ser expandidos quando quiser'),
    ]),
    el('button', { className: 'node-ctx-btn', onClick: () => close() }, [icon('close', 16)]),
  ]);

  const footer = el('div', {
    style: {
      display: 'flex',
      justifyContent: 'space-between',
      gap: '8px',
      padding: '12px 16px',
      borderTop: '1px solid var(--border-subtle, rgba(255,255,255,0.08))',
    },
  }, [
    el('button', {
      className: 'studio-btn',
      onClick: () => {
        applyLiveEffectsToDoc('Aplicar efeitos para expandir');
        const latest = getDoc?.();
        const next = cloneDeep(latest);
        ids.forEach((id) => {
          if (next.objects[id]) next.objects[id] = expandPathEffectsOnObject(next.objects[id]);
        });
        onCommitDoc?.(next, 'Expandir efeitos de distorção');
        onNotify?.('Efeitos expandidos em geometria vetorial real.', 'success');
        close();
      },
    }, 'Expandir Geometria'),
    el('div', { style: { display: 'flex', gap: '8px' } }, [
      el('button', { className: 'studio-btn', onClick: () => close() }, 'Fechar'),
      el('button', {
        className: 'studio-btn primary',
        onClick: () => {
          applyLiveEffectsToDoc('Aplicar distorção não destrutiva');
          onNotify?.('Efeitos atualizados!', 'success');
          close();
        },
      }, 'Aplicar'),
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

  renderContent();
}
