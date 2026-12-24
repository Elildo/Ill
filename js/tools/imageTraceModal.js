import { el } from '../core/dom.js';
import { createId } from '../core/id.js';
import { traceImageDataToPaths } from '../geometry/imageTraceEngine.js';
import { icon } from '../ui/icons.js';

/**
 * Image Trace Modal (auto-vectorize raster PNG/JPG OR load as semi-transparent manual tracing reference layer).
 */
export function openImageTraceModal({
  onInsertVectorObjects,
  onInsertReferenceImage,
  onNotify,
}) {
  let loadedImg = null;
  let loadedDataUrl = null;
  let lastResult = null;
  const state = {
    colors: 4,
    smoothness: 0.65,
    minArea: 28,
    simplifyTolerance: 1.2,
    ignoreWhiteBackground: true,
  };

  const backdrop = el('div', {
    className: 'modal-backdrop',
    style: {
      position: 'fixed', inset: '0', background: 'rgba(6, 10, 18, 0.64)', backdropFilter: 'blur(6px)',
      display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px', zIndex: '210',
    },
    onClick: (e) => { if (e.target === backdrop) close(); },
  });

  const dialog = el('div', {
    className: 'modal-dialog',
    style: {
      width: 'min(580px, 100%)', maxHeight: '88vh', display: 'flex', flexDirection: 'column',
      borderRadius: '16px', overflow: 'hidden', background: 'var(--bg-surface, #161822)',
      border: '1px solid var(--border-strong, rgba(255,255,255,0.14))',
      boxShadow: '0 22px 60px rgba(0,0,0,0.5)',
    },
    onPointerDown: (e) => e.stopPropagation(),
  });

  const previewSvgWrap = el('div', {
    style: {
      minHeight: '190px', maxHeight: '260px', borderRadius: '12px',
      border: '1px dashed var(--border-strong, rgba(255,255,255,0.16))',
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      background: 'rgba(255,255,255,0.03)', overflow: 'hidden', padding: '8px',
    },
  }, [el('span', { style: { fontSize: '12.5px', color: 'var(--text-secondary)' } }, 'Selecione uma imagem PNG/JPG/WebP para vetorizar')]);

  const statusText = el('div', { style: { fontSize: '11.5px', color: 'var(--text-secondary)' } }, '');

  const runPreviewTrace = () => {
    if (!loadedImg) return;
    const maxDim = 220;
    const scale = Math.min(1, maxDim / Math.max(loadedImg.width, loadedImg.height));
    const w = Math.max(16, Math.round(loadedImg.width * scale));
    const h = Math.max(16, Math.round(loadedImg.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(loadedImg, 0, 0, w, h);
    const imgData = ctx.getImageData(0, 0, w, h);
    lastResult = traceImageDataToPaths(imgData, {
      ...state,
      targetWidth: loadedImg.width > 420 ? 420 : loadedImg.width,
      targetHeight: loadedImg.width > 420 ? Math.round((loadedImg.height / loadedImg.width) * 420) : loadedImg.height,
    });

    previewSvgWrap.innerHTML = '';
    if (!lastResult.ok) {
      previewSvgWrap.appendChild(el('span', { style: { fontSize: '12px', color: 'var(--text-secondary)' } }, 'Nenhum contorno detectado. Tente diminuir Área mínima ou desmarcar Ignorar branco.'));
      statusText.textContent = '0 caminhos gerados';
      return;
    }

    const vbW = loadedImg.width > 420 ? 420 : loadedImg.width;
    const vbH = loadedImg.width > 420 ? Math.round((loadedImg.height / loadedImg.width) * 420) : loadedImg.height;
    const pathsMarkup = lastResult.objects.map((o) => {
      const subs = o.subpaths || [{ anchors: o.anchors, closed: o.closed }];
      const ox = o.transform?.x || 0;
      const oy = o.transform?.y || 0;
      const d = subs.map((sp) => {
        if (!sp.anchors?.length) return '';
        const pts = sp.anchors.map((a, i) => `${i === 0 ? 'M' : 'L'} ${(a.x + ox).toFixed(1)} ${(a.y + oy).toFixed(1)}`);
        return `${pts.join(' ')} Z`;
      }).join(' ');
      return `<path d="${d}" fill="${o.fill?.color || '#000'}" fill-rule="evenodd"/>`;
    }).join('');
    previewSvgWrap.innerHTML = `<svg viewBox="0 0 ${vbW} ${vbH}" style="max-width:100%;max-height:240px;background:rgba(255,255,255,0.92);border-radius:8px;">${pathsMarkup}</svg>`;
    statusText.textContent = `${lastResult.objects.length} camada(s) vetorial(is) detectada(s)`;
  };

  const fileInput = el('input', {
    type: 'file',
    accept: 'image/png,image/jpeg,image/webp,image/gif',
    onChange: (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        loadedDataUrl = String(reader.result);
        const img = new Image();
        img.onload = () => {
          loadedImg = img;
          runPreviewTrace();
        };
        img.src = loadedDataUrl;
      };
      reader.readAsDataURL(file);
    },
  });

  const makeSlider = (label, min, max, step, val, onChange) => {
    const out = el('span', { className: 'font-mono-num', style: { fontSize: '12px', minWidth: '34px', textAlign: 'right' } }, String(val));
    const inp = el('input', {
      type: 'range', min: String(min), max: String(max), step: String(step), value: String(val),
      style: { flex: '1' },
      onChange: (e) => {
        const v = Number(e.target.value);
        out.textContent = String(v);
        onChange(v);
        runPreviewTrace();
      },
    });
    return el('div', { style: { display: 'flex', alignItems: 'center', gap: '8px' } }, [
      el('span', { style: { fontSize: '12px', width: '128px', color: 'var(--text-secondary)' } }, label),
      inp,
      out,
    ]);
  };

  const header = el('div', {
    style: {
      display: 'flex', alignItems: 'center', justifyContent: 'space-between',
      padding: '14px 16px', borderBottom: '1px solid var(--border-subtle, rgba(255,255,255,0.08))',
    },
  }, [
    el('div', {}, [
      el('h3', { style: { margin: '0', fontSize: '15px', fontWeight: '700' } }, 'Rastrear Imagem (Image Trace)'),
      el('div', { style: { fontSize: '11.5px', color: 'var(--text-secondary)' } }, 'Vetorize logos automaticamente ou use como camada de referência'),
    ]),
    el('button', { className: 'node-ctx-btn', onClick: () => close() }, [icon('close', 16)]),
  ]);

  const body = el('div', {
    style: { padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: '10px', overflowY: 'auto' },
  }, [
    fileInput,
    previewSvgWrap,
    statusText,
    makeSlider('Número de cores', 2, 12, 1, state.colors, (v) => { state.colors = v; }),
    makeSlider('Suavização de curvas', 0, 1, 0.05, state.smoothness, (v) => { state.smoothness = v; }),
    makeSlider('Área mínima (ruído)', 4, 140, 2, state.minArea, (v) => { state.minArea = v; }),
    makeSlider('Detalhe / Simplificar', 0.4, 4, 0.2, state.simplifyTolerance, (v) => { state.simplifyTolerance = v; }),
    el('label', { style: { display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px' } }, [
      el('input', {
        type: 'checkbox', checked: state.ignoreWhiteBackground,
        onChange: (e) => { state.ignoreWhiteBackground = e.target.checked; runPreviewTrace(); },
      }),
      el('span', {}, 'Ignorar fundo branco'),
    ]),
  ]);

  const footer = el('div', {
    style: {
      display: 'flex', justifyContent: 'space-between', gap: '8px',
      padding: '12px 16px', borderTop: '1px solid var(--border-subtle, rgba(255,255,255,0.08))',
      flexWrap: 'wrap',
    },
  }, [
    el('button', {
      className: 'studio-btn',
      onClick: () => {
        if (!loadedDataUrl || !loadedImg) {
          onNotify?.('Carregue uma imagem primeiro.', 'info');
          return;
        }
        onInsertReferenceImage?.({
          id: createId('refimg'),
          src: loadedDataUrl,
          width: Math.min(480, loadedImg.width),
          height: Math.round((Math.min(480, loadedImg.width) / loadedImg.width) * loadedImg.height),
        });
        close();
      },
    }, 'Usar como Camada de Referência (Caneta)'),
    el('div', { style: { display: 'flex', gap: '8px' } }, [
      el('button', { className: 'studio-btn', onClick: () => close() }, 'Cancelar'),
      el('button', {
        className: 'studio-btn primary',
        onClick: () => {
          if (!lastResult?.ok) {
            onNotify?.('Nenhum vetor gerado ainda.', 'info');
            return;
          }
          onInsertVectorObjects?.(lastResult.objects);
          close();
        },
      }, 'Inserir Vetores'),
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
}
