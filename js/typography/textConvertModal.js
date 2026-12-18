import { el, svgEl } from '../core/dom.js';
import { cloneDeep } from '../core/objectManager.js';
import { buildSvgObjectNode } from '../renderer/svgObjectNode.js';
import { getObjectBBox } from '../geometry/math.js';
import { icon } from '../ui/icons.js';
import { bindPanelScrollMemory, preserveScrollDuring } from '../ui/scrollMemory.js';
import {
  registerCustomFontBuffer,
  requestLocalFontsForFamilies,
} from './fontOutlineEngine.js';
import {
  applyConvertedObjectsToDoc,
  vectorizeTextObject,
} from './textVectorizeEngine.js';
import {
  RASTER_DPI_PRESETS,
  rasterizeTextObject,
} from './textRasterizeEngine.js';

function collectObjectHierarchyIds(doc, rootId, map) {
  const obj = doc.objects?.[rootId];
  if (!obj) return;
  map[obj.id] = obj;
  if (obj.kind === 'group' && Array.isArray(obj.childIds)) {
    obj.childIds.forEach((cid) => collectObjectHierarchyIds(doc, cid, map));
  }
}

function buildPreviewSvgStage(previewDoc, rootIds, viewBox, labelText, badgeText) {
  const card = el('div', {
    className: 'studio-card',
    style: {
      flex: '1',
      minWidth: '220px',
      display: 'flex',
      flexDirection: 'column',
      overflow: 'hidden',
    },
  });

  card.appendChild(
    el('div', {
      style: {
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '6px',
        padding: '8px 10px',
        borderBottom: '1px solid var(--border-subtle)',
        background: 'var(--bg-elevated)',
      },
    }, [
      el('span', { style: { fontWeight: '700', fontSize: '11.5px' } }, labelText),
      badgeText
        ? el('span', { className: 'font-mono-num', style: { fontSize: '10.5px', color: 'var(--text-secondary)' } }, badgeText)
        : null,
    ].filter(Boolean))
  );

  const stage = el('div', {
    style: {
      height: '190px',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      padding: '10px',
      backgroundColor: '#171920',
      backgroundImage:
        'linear-gradient(45deg, rgba(255,255,255,0.04) 25%, transparent 25%), ' +
        'linear-gradient(-45deg, rgba(255,255,255,0.04) 25%, transparent 25%), ' +
        'linear-gradient(45deg, transparent 75%, rgba(255,255,255,0.04) 75%), ' +
        'linear-gradient(-45deg, transparent 75%, rgba(255,255,255,0.04) 75%)',
      backgroundSize: '16px 16px',
      backgroundPosition: '0 0, 0 8px, 8px -8px, -8px 0px',
    },
  });

  const svg = svgEl('svg', {
    width: '100%',
    height: '100%',
    viewBox: `${viewBox.x} ${viewBox.y} ${viewBox.w} ${viewBox.h}`,
    style: { overflow: 'visible', maxWidth: '100%', maxHeight: '100%' },
  });

  rootIds.forEach((rid) => {
    const obj = previewDoc.objects?.[rid];
    if (!obj) return;
    const node = buildSvgObjectNode(obj, previewDoc, {}, { lowComplexity: false });
    if (node) {
      node.style.pointerEvents = 'none';
      svg.appendChild(node);
    }
  });

  stage.appendChild(svg);
  card.appendChild(stage);
  return card;
}

/**
 * Interactive Preview & Confirmation Modal for:
 *  - Converter em objetos vetoriais (Por caractere / Por trecho)
 *  - Rasterizar texto (PNG transparente com seleção de DPI)
 */
export function openTextConvertModal({
  doc,
  textObjectId,
  initialMode = 'vector', // 'vector' | 'raster'
  onConfirm,
  onCancel,
  onNotify,
}) {
  const sourceObj = doc?.objects?.[textObjectId];
  if (!sourceObj || sourceObj.kind !== 'text') return;

  let mode = initialMode === 'raster' ? 'raster' : 'vector';
  let groupMode = 'by-char'; // 'by-char' | 'by-run'
  let dpi = 144;
  let duplicateOriginal = false;
  let isProcessing = true;
  let currentResult = null;
  let renderSeq = 0;

  const backdrop = el('div', { className: 'modal-backdrop' });
  const dialog = el('div', {
    className: 'modal-dialog studio-card',
    style: { maxWidth: '760px', width: '94vw' },
  });
  const body = el('div', { className: 'modal-body', style: { gap: '12px' } });
  let lastConvertScrollKey = `modal:textConvert:${mode}`;
  bindPanelScrollMemory(body, lastConvertScrollKey, { restore: false });
  const footer = el('div', { className: 'modal-footer' });

  const close = () => {
    backdrop.remove();
    onCancel?.();
  };
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) close();
  });

  dialog.append(
    el('div', { className: 'modal-header' }, [
      el('div', { style: { display: 'flex', alignItems: 'center', gap: '8px' } }, [
        icon('text', 17),
        el('h2', {}, `Converter Texto — "${sourceObj.name || 'Texto'}"`),
      ]),
      el('button', { className: 'icon-btn', onClick: close }, icon('close', 16)),
    ]),
    body,
    footer
  );

  backdrop.appendChild(dialog);
  document.body.appendChild(backdrop);

  const customFontInput = el('input', {
    type: 'file',
    accept: '.ttf,.otf,.woff',
    style: { display: 'none' },
  });
  let pendingUploadFamily = '';
  let pendingUploadWeight = 400;
  let pendingUploadStyle = 'normal';
  customFontInput.addEventListener('change', async () => {
    const file = customFontInput.files?.[0];
    customFontInput.value = '';
    if (!file) return;
    try {
      const ab = await file.arrayBuffer();
      const targetFam = pendingUploadFamily || sourceObj.text?.fontFamily || 'Custom';
      await registerCustomFontBuffer(targetFam, pendingUploadWeight, pendingUploadStyle, ab);
      onNotify?.(`Fonte "${targetFam}" carregada de ${file.name}!`, 'success');
      runPreview();
    } catch (err) {
      onNotify?.(err?.message || 'Erro ao ler arquivo de fonte.', 'error');
    }
  });
  backdrop.appendChild(customFontInput);

  async function runPreview() {
    const seq = ++renderSeq;
    isProcessing = true;
    renderUI();

    try {
      if (mode === 'vector') {
        currentResult = await vectorizeTextObject(doc, sourceObj, { groupMode });
      } else {
        currentResult = await rasterizeTextObject(doc, sourceObj, { dpi });
      }
    } catch (err) {
      currentResult = {
        ok: false,
        canVectorize: false,
        warnings: [{ type: 'error', message: err?.message || 'Falha ao processar texto.' }],
        missingFonts: [],
      };
    }

    if (seq !== renderSeq) return;
    isProcessing = false;
    renderUI();
  }

  function renderUI() {
    const prevKey = lastConvertScrollKey;
    const nextKey = `modal:textConvert:${mode}`;
    lastConvertScrollKey = nextKey;
    preserveScrollDuring(body, nextKey, renderUIContent, prevKey);
  }

  function renderUIContent() {
    body.innerHTML = '';
    footer.innerHTML = '';

    // 1. Mode Switcher Tabs
    const tabRow = el('div', { className: 'tab-strip' }, [
      el(
        'button',
        {
          className: 'tab-btn',
          style: { flex: '1', justifyContent: 'center' },
          'data-active': String(mode === 'vector'),
          onClick: () => {
            if (mode !== 'vector') {
              mode = 'vector';
              runPreview();
            }
          },
        },
        [icon('pen', 14), 'Converter em Objetos Vetoriais']
      ),
      el(
        'button',
        {
          className: 'tab-btn',
          style: { flex: '1', justifyContent: 'center' },
          'data-active': String(mode === 'raster'),
          onClick: () => {
            if (mode !== 'raster') {
              mode = 'raster';
              runPreview();
            }
          },
        },
        [icon('image', 14), 'Rasterizar Texto (PNG)']
      ),
    ]);
    body.appendChild(tabRow);

    // 2. Options Card
    const optsCard = el('div', {
      className: 'studio-card',
      style: { padding: '10px 12px', display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '10px' },
    });

    if (mode === 'vector') {
      const grpWrap = el('div', { style: { display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' } }, [
        el('span', { style: { fontSize: '11.5px', fontWeight: '600', color: 'var(--text-secondary)' } }, 'Organização:'),
        el(
          'button',
          {
            className: `studio-btn ${groupMode === 'by-char' ? 'primary' : 'outline'}`,
            style: { padding: '5px 10px', fontSize: '11.5px' },
            onClick: () => {
              if (groupMode !== 'by-char') {
                groupMode = 'by-char';
                runPreview();
              }
            },
          },
          'Agrupar por caractere'
        ),
        el(
          'button',
          {
            className: `studio-btn ${groupMode === 'by-run' ? 'primary' : 'outline'}`,
            style: { padding: '5px 10px', fontSize: '11.5px' },
            onClick: () => {
              if (groupMode !== 'by-run') {
                groupMode = 'by-run';
                runPreview();
              }
            },
          },
          'Agrupar por trecho'
        ),
      ]);
      optsCard.appendChild(grpWrap);
    } else {
      const dpiSel = el(
        'select',
        {
          className: 'studio-input',
          style: { width: 'auto', minWidth: '210px' },
          onChange: (e) => {
            dpi = Number(e.target.value) || 144;
            runPreview();
          },
        },
        RASTER_DPI_PRESETS.map((p) => el('option', { value: String(p.dpi) }, p.label))
      );
      dpiSel.value = String(dpi);
      optsCard.appendChild(
        el('div', { style: { display: 'flex', alignItems: 'center', gap: '8px' } }, [
          el('span', { style: { fontSize: '11.5px', fontWeight: '600', color: 'var(--text-secondary)' } }, 'Resolução:'),
          dpiSel,
        ])
      );
    }

    optsCard.appendChild(
      el('label', { className: 'checkbox-row', style: { fontSize: '11.5px' } }, [
        el('input', {
          type: 'checkbox',
          checked: duplicateOriginal,
          onChange: (e) => {
            duplicateOriginal = e.target.checked;
          },
        }),
        'Duplicar antes de converter (manter texto original)',
      ])
    );
    body.appendChild(optsCard);

    // 3. Side-by-side Preview: Original vs Resultado convertido
    const origDoc = cloneDeep(doc);
    const origMap = {};
    collectObjectHierarchyIds(origDoc, sourceObj.id, origMap);
    const origBox = getObjectBBox(sourceObj);

    const previewRow = el('div', {
      style: { display: 'flex', flexWrap: 'wrap', gap: '10px', alignItems: 'stretch' },
    });

    // Compute unified bounding viewBox enclosing both original and converted result
    let vbMinX = origBox.minX;
    let vbMinY = origBox.minY;
    let vbMaxX = origBox.maxX;
    let vbMaxY = origBox.maxY;

    const resultDoc = cloneDeep(doc);
    let resultRootIds = [];
    let resultBadge = isProcessing ? 'Processando...' : 'Erro';

    if (!isProcessing && currentResult?.ok) {
      if (mode === 'vector') {
        currentResult.objects.forEach((o) => {
          resultDoc.objects[o.id] = o;
        });
        resultRootIds = currentResult.rootIds;
        const pathCount = currentResult.objects.filter((o) => o.kind === 'path').length;
        resultBadge = `${pathCount} caminho(s) vetorial(is)`;
      } else if (currentResult.imageObject) {
        resultDoc.objects[currentResult.imageObject.id] = currentResult.imageObject;
        resultRootIds = [currentResult.imageObject.id];
        const m = currentResult.metrics;
        resultBadge = `${m.pixelWidth}×${m.pixelHeight} px · ${m.dpi} DPI`;
      }

      resultRootIds.forEach((rid) => {
        const ro = resultDoc.objects[rid];
        if (!ro) return;
        const rb = getObjectBBox(ro);
        vbMinX = Math.min(vbMinX, rb.minX);
        vbMinY = Math.min(vbMinY, rb.minY);
        vbMaxX = Math.max(vbMaxX, rb.maxX);
        vbMaxY = Math.max(vbMaxY, rb.maxY);
      });
    }

    const pad = Math.max(18, Math.max(vbMaxX - vbMinX, vbMaxY - vbMinY) * 0.1);
    const viewBox = {
      x: vbMinX - pad,
      y: vbMinY - pad,
      w: Math.max(20, vbMaxX - vbMinX + pad * 2),
      h: Math.max(20, vbMaxY - vbMinY + pad * 2),
    };

    previewRow.appendChild(
      buildPreviewSvgStage(origDoc, [sourceObj.id], viewBox, 'Original (Editável)', `${Math.round(sourceObj.transform.width)}×${Math.round(sourceObj.transform.height)}`)
    );

    if (isProcessing) {
      const loadingCard = el('div', {
        className: 'studio-card',
        style: { flex: '1', minWidth: '220px', display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: '226px', color: 'var(--text-secondary)', fontSize: '12px' },
      }, mode === 'vector' ? 'Extraindo contornos reais dos glifos...' : 'Rasterizando texto em alta resolução...');
      previewRow.appendChild(loadingCard);
    } else if (currentResult?.ok) {
      previewRow.appendChild(
        buildPreviewSvgStage(resultDoc, resultRootIds, viewBox, 'Resultado Convertido', resultBadge)
      );
    } else {
      const errCard = el('div', {
        className: 'studio-card',
        style: {
          flex: '1',
          minWidth: '220px',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: '8px',
          padding: '16px',
          minHeight: '226px',
          borderColor: 'var(--warning)',
          background: 'rgba(245, 158, 11, 0.08)',
          textAlign: 'center',
        },
      }, [
        icon('alertTriangle', 22),
        el('div', { style: { fontWeight: '700', fontSize: '12px' } }, 'Conversão vetorial bloqueada para preservar fidelidade'),
        el('div', { style: { fontSize: '11px', color: 'var(--text-secondary)' } }, 'Veja as orientações abaixo para fornecer a fonte ou use Rasterização.'),
      ]);
      previewRow.appendChild(errCard);
    }

    body.appendChild(previewRow);

    // 4. Warnings & Font Recovery Actions
    const warnings = currentResult?.warnings || [];
    if (!isProcessing && warnings.length > 0) {
      const hasMissingFont = (currentResult?.missingFonts?.length || 0) > 0;
      const warnBox = el('div', {
        className: 'studio-card',
        style: {
          padding: '10px 12px',
          display: 'flex',
          flexDirection: 'column',
          gap: '8px',
          borderColor: hasMissingFont ? 'var(--danger)' : 'var(--warning)',
          background: hasMissingFont ? 'rgba(239, 68, 68, 0.09)' : 'rgba(245, 158, 11, 0.09)',
        },
      });
      warnBox.appendChild(
        el('div', { style: { display: 'flex', alignItems: 'center', gap: '6px', fontWeight: '700', fontSize: '11.5px', color: hasMissingFont ? 'var(--danger)' : 'var(--warning)' } }, [
          icon('alertTriangle', 14),
          hasMissingFont ? 'Fonte(s) indisponível(is) para extração direta' : 'Avisos de Fidelidade Tipográfica',
        ])
      );
      warnings.forEach((wItem) => {
        warnBox.appendChild(
          el('div', { style: { fontSize: '11px', color: 'var(--text-primary)', lineHeight: '1.45' } }, `• ${wItem.message}`)
        );
      });

      if (hasMissingFont) {
        const missingFams = currentResult.missingFonts.map((m) => m.fontFamily);
        const actionRow = el('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '6px', marginTop: '2px' } });
        if (typeof window !== 'undefined' && typeof window.queryLocalFonts === 'function') {
          actionRow.appendChild(
            el(
              'button',
              {
                className: 'studio-btn primary',
                style: { fontSize: '11px', padding: '5px 10px' },
                onClick: async () => {
                  const res = await requestLocalFontsForFamilies(missingFams);
                  if (res.loaded.length > 0) {
                    onNotify?.(`${res.loaded.length} fonte(s) local(is) carregada(s)!`, 'success');
                    runPreview();
                  } else {
                    onNotify?.(res.error || 'Nenhuma fonte local correspondente encontrada.', 'warning');
                  }
                },
              },
              'Permitir Fontes Locais'
            )
          );
        }
        actionRow.appendChild(
          el(
            'button',
            {
              className: 'studio-btn outline',
              style: { fontSize: '11px', padding: '5px 10px' },
              onClick: () => {
                const firstMissing = currentResult.missingFonts[0] || {};
                pendingUploadFamily = firstMissing.fontFamily || '';
                pendingUploadWeight = firstMissing.fontWeight || 400;
                pendingUploadStyle = firstMissing.fontStyle || 'normal';
                customFontInput.click();
              },
            },
            [icon('upload', 12), `Carregar .TTF/.OTF/.WOFF (${missingFams[0]})`]
          )
        );
        actionRow.appendChild(
          el(
            'button',
            {
              className: 'studio-btn outline',
              style: { fontSize: '11px', padding: '5px 10px' },
              onClick: () => {
                mode = 'raster';
                runPreview();
              },
            },
            [icon('image', 12), 'Alternar para Rasterizar']
          )
        );
        warnBox.appendChild(actionRow);
      }

      body.appendChild(warnBox);
    }

    // 5. Footer Confirm / Cancel
    const canConfirm = !isProcessing && Boolean(currentResult?.ok);
    footer.append(
      el('button', { className: 'studio-btn outline', onClick: close }, 'Cancelar'),
      el(
        'button',
        {
          className: 'studio-btn primary',
          disabled: !canConfirm,
          onClick: () => {
            if (!currentResult?.ok) return;
            const newObjs = mode === 'vector'
              ? currentResult.objects
              : [currentResult.imageObject];
            const roots = mode === 'vector'
              ? currentResult.rootIds
              : [currentResult.imageObject.id];
            const label = mode === 'vector'
              ? `Converter "${sourceObj.name || 'Texto'}" em vetores`
              : `Rasterizar "${sourceObj.name || 'Texto'}" (${dpi} DPI)`;
            const applied = applyConvertedObjectsToDoc(doc, sourceObj.id, newObjs, roots, {
              duplicateOriginal,
              label,
            });
            backdrop.remove();
            onConfirm?.(applied);
          },
        },
        mode === 'vector' ? 'Confirmar Vetorização' : 'Confirmar Rasterização'
      )
    );
  }

  runPreview();
}
