import { el } from '../core/dom.js';
import {
  applyAutoGroupByType,
  applySplitLayerByType,
  batchRenameItems,
  cleanupLayerIssues,
  detectLayerIssues,
  getEffectiveLayerLock,
  getEffectiveObjectLock,
  getLayerDescendantIds,
  getLayerTreeObjectIds,
  previewAutoGroupByType,
  sortItemsInContainer,
} from './layerEngine.js';
import { icon } from '../ui/icons.js';
import { bindPanelScrollMemory, preserveScrollDuring } from '../ui/scrollMemory.js';

/**
 * Safe Non-Empty Layer Deletion Modal (4 explicit choices)
 */
export function openDeleteLayerModal(doc, layerId, { onConfirm, onCancel }) {
  const target = doc.layers.find((l) => l.id === layerId);
  if (!target) return;

  const otherLayers = doc.layers.filter((l) => l.id !== layerId && !getLayerDescendantIds(doc, layerId, true).includes(l.id));
  const objCount = getLayerTreeObjectIds(doc, layerId, true).length;
  const subCount = getLayerDescendantIds(doc, layerId, false).length;

  let mode = 'move-up';
  let destLayerId = target.parentLayerId && otherLayers.some((l) => l.id === target.parentLayerId)
    ? target.parentLayerId
    : otherLayers[0]?.id || '';

  const backdrop = el('div', { className: 'modal-backdrop' });
  const dialog = el('div', { className: 'modal-dialog sm studio-card' });
  const body = el('div', { className: 'modal-body' });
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
      el('h2', {}, `Excluir "${target.name}"`),
      el('button', { className: 'icon-btn', onClick: close }, icon('close', 16)),
    ]),
    body,
    footer
  );
  backdrop.appendChild(dialog);
  document.body.appendChild(backdrop);

  function render() {
    preserveScrollDuring(body, 'modal:layerDelete', () => {
      body.innerHTML = '';
    body.appendChild(
      el(
        'div',
        { style: { fontSize: '12px', color: 'var(--text-secondary)', lineHeight: '1.5' } },
        `Esta camada contém ${objCount} objeto(s)${subCount > 0 ? ` e ${subCount} subcamada(s)` : ''}. Escolha como proceder:`
      )
    );

    const destSelect = el(
      'select',
      {
        className: 'studio-input',
        disabled: mode !== 'transfer',
        onChange: (e) => { destLayerId = e.target.value; },
      },
      otherLayers.map((l) => el('option', { value: l.id }, l.name))
    );
    if (destLayerId) destSelect.value = destLayerId;

    const options = [
      {
        id: 'move-up',
        title: target.parentLayerId ? 'Mover conteúdo para a camada pai' : 'Mover conteúdo para outra camada da prancheta',
        desc: 'Preserva objetos e subcamadas sem perder nada.',
        disabled: otherLayers.length === 0,
      },
      {
        id: 'transfer',
        title: 'Transferir conteúdo para camada específica',
        desc: 'Escolha exatamente qual camada receberá os objetos e subcamadas.',
        disabled: otherLayers.length === 0,
        extra: destSelect,
      },
      {
        id: 'delete-all',
        title: 'Excluir camada e todo o conteúdo',
        desc: 'Remove permanentemente a camada, subcamadas e todos os objetos filhos (desfazível via Ctrl+Z).',
        danger: true,
      },
    ];

    options.forEach((opt) => {
      const card = el(
        'label',
        {
          className: 'studio-card',
          style: {
            padding: '10px 12px',
            display: 'flex',
            flexDirection: 'column',
            gap: '6px',
            cursor: opt.disabled ? 'not-allowed' : 'pointer',
            opacity: opt.disabled ? '0.45' : '1',
            borderColor: mode === opt.id ? (opt.danger ? 'var(--danger)' : 'var(--accent-primary)') : 'var(--border-subtle)',
            background: mode === opt.id ? (opt.danger ? 'rgba(239,68,68,0.1)' : 'var(--accent-soft)') : 'var(--bg-surface)',
          },
        },
        [
          el('div', { style: { display: 'flex', alignItems: 'center', gap: '8px' } }, [
            el('input', {
              type: 'radio',
              name: 'delete-layer-mode',
              checked: mode === opt.id,
              disabled: opt.disabled,
              style: { accentColor: opt.danger ? 'var(--danger)' : 'var(--accent-primary)' },
              onChange: () => {
                mode = opt.id;
                render();
              },
            }),
            el('span', { style: { fontWeight: '600', fontSize: '12px', color: opt.danger ? 'var(--danger)' : 'var(--text-primary)' } }, opt.title),
          ]),
          el('div', { style: { fontSize: '11px', color: 'var(--text-secondary)', paddingLeft: '22px' } }, opt.desc),
        ]
      );
      if (opt.extra) {
        card.appendChild(el('div', { style: { paddingLeft: '22px' } }, opt.extra));
      }
      body.appendChild(card);
    });
    });
  }

  footer.append(
    el('button', { className: 'studio-btn outline', onClick: close }, 'Cancelar'),
    el(
      'button',
      {
        className: 'studio-btn primary',
        onClick: () => {
          backdrop.remove();
          onConfirm?.(mode, destLayerId);
        },
      },
      'Confirmar Exclusão'
    )
  );

  render();
}

/**
 * .illayer Import Mode Modal (append / merge / replace)
 */
export function openIllayerImportModal(doc, parsed, { onConfirm, onCancel }) {
  let mode = 'append';
  const artLayers = doc.layers.filter((l) => l.artboardId === doc.activeArtboardId);
  let targetLayerId = doc.activeLayerId || artLayers[0]?.id || '';

  const backdrop = el('div', { className: 'modal-backdrop' });
  const dialog = el('div', { className: 'modal-dialog sm studio-card' });
  const body = el('div', { className: 'modal-body' });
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
      el('h2', {}, `Importar "${parsed.layer?.name || 'Camada'}" (.illayer)`),
      el('button', { className: 'icon-btn', onClick: close }, icon('close', 16)),
    ]),
    body,
    footer
  );
  backdrop.appendChild(dialog);
  document.body.appendChild(backdrop);

  function render() {
    preserveScrollDuring(body, 'modal:layerImport', () => {
      body.innerHTML = '';
    const objCount = Object.keys(parsed.objects || {}).length;
    const subCount = Math.max(0, (parsed.layers?.length || 1) - 1);
    body.appendChild(
      el(
        'div',
        { style: { fontSize: '12px', color: 'var(--text-secondary)' } },
        `Arquivo válido com ${objCount} objeto(s)${subCount > 0 ? ` e ${subCount} subcamada(s)` : ''}. Escolha como integrar:`
      )
    );

    const mergeSel = el(
      'select',
      {
        className: 'studio-input',
        disabled: mode !== 'merge',
        onChange: (e) => { targetLayerId = e.target.value; },
      },
      artLayers.map((l) => el('option', { value: l.id }, l.name))
    );
    if (targetLayerId) mergeSel.value = targetLayerId;

    const defs = [
      { id: 'append', title: 'Adicionar como nova camada', desc: 'Preserva todas as camadas atuais e adiciona a camada importada no topo.' },
      { id: 'merge', title: 'Mesclar na camada selecionada', desc: 'Insere os objetos e subcamadas importadas dentro de uma camada existente.', extra: mergeSel },
      { id: 'replace', title: 'Substituir camadas da prancheta ativa', desc: 'Substitui as camadas desta prancheta pela árvore importada.', danger: true },
    ];

    defs.forEach((opt) => {
      const card = el(
        'label',
        {
          className: 'studio-card',
          style: {
            padding: '10px 12px',
            display: 'flex',
            flexDirection: 'column',
            gap: '6px',
            cursor: 'pointer',
            borderColor: mode === opt.id ? (opt.danger ? 'var(--danger)' : 'var(--accent-primary)') : 'var(--border-subtle)',
            background: mode === opt.id ? (opt.danger ? 'rgba(239,68,68,0.1)' : 'var(--accent-soft)') : 'var(--bg-surface)',
          },
        },
        [
          el('div', { style: { display: 'flex', alignItems: 'center', gap: '8px' } }, [
            el('input', {
              type: 'radio',
              name: 'illayer-import-mode',
              checked: mode === opt.id,
              style: { accentColor: opt.danger ? 'var(--danger)' : 'var(--accent-primary)' },
              onChange: () => {
                mode = opt.id;
                render();
              },
            }),
            el('span', { style: { fontWeight: '600', fontSize: '12px' } }, opt.title),
          ]),
          el('div', { style: { fontSize: '11px', color: 'var(--text-secondary)', paddingLeft: '22px' } }, opt.desc),
        ]
      );
      if (opt.extra) card.appendChild(el('div', { style: { paddingLeft: '22px' } }, opt.extra));
      body.appendChild(card);
    });
    });
  }

  footer.append(
    el('button', { className: 'studio-btn outline', onClick: close }, 'Cancelar'),
    el(
      'button',
      {
        className: 'studio-btn primary',
        onClick: () => {
          backdrop.remove();
          onConfirm?.(mode, targetLayerId);
        },
      },
      'Importar Camada'
    )
  );
  render();
}

/**
 * Smart Auto-Organization, Sorting, Batch Rename & Tree Diagnostics Modal
 */
export function openAutoOrgModal(doc, selectedIds, { onApply, onNotify }) {
  let tab = 'auto';
  let prefix = '';
  let suffix = '';
  let baseName = '';
  let startNum = 1;
  let deduplicate = true;
  let renameScope = selectedIds.length > 0 ? 'selected' : 'activeLayer';
  let sortMode = 'alpha-asc';
  let sortTargetLayerId = doc.activeLayerId || doc.layers[0]?.id || '';

  const backdrop = el('div', { className: 'modal-backdrop' });
  const dialog = el('div', { className: 'modal-dialog studio-card' });
  const tabStrip = el('div', { className: 'tab-strip' });
  const body = el('div', { className: 'modal-body' });
  let lastAutoOrgKey = `modal:layerAutoOrg:${tab}`;
  bindPanelScrollMemory(body, lastAutoOrgKey, { restore: false });

  const close = () => backdrop.remove();
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) close();
  });

  dialog.append(
    el('div', { className: 'modal-header' }, [
      el('h2', {}, 'Organização Inteligente e Diagnóstico'),
      el('button', { className: 'icon-btn', onClick: close }, icon('close', 16)),
    ]),
    tabStrip,
    body
  );
  backdrop.appendChild(dialog);
  document.body.appendChild(backdrop);

  function renderTabs() {
    tabStrip.innerHTML = '';
    const defs = [
      ['auto', 'Agrupar & Separar', 'wand'],
      ['sort', 'Ordenar Itens', 'sort'],
      ['rename', 'Renomear em Lote', 'edit'],
      ['diag', 'Diagnóstico', 'alertTriangle'],
    ];
    defs.forEach(([id, label, ic]) => {
      tabStrip.appendChild(
        el(
          'button',
          {
            className: 'tab-btn',
            style: { flex: '1', justifyContent: 'center' },
            'data-active': String(tab === id),
            onClick: () => {
              tab = id;
              renderTabs();
              renderBody();
            },
          },
          [icon(ic, 14), label]
        )
      );
    });
  }

  function renderBody() {
    const prevKey = lastAutoOrgKey;
    const nextKey = `modal:layerAutoOrg:${tab}`;
    lastAutoOrgKey = nextKey;
    preserveScrollDuring(body, nextKey, renderBodyContent, prevKey);
  }

  function renderBodyContent() {
    body.innerHTML = '';

    if (tab === 'auto') {
      const layerSel = el(
        'select',
        {
          className: 'studio-input',
          onChange: (e) => {
            sortTargetLayerId = e.target.value;
            renderBody();
          },
        },
        doc.layers.map((l) => el('option', { value: l.id }, l.name))
      );
      if (sortTargetLayerId) layerSel.value = sortTargetLayerId;
      body.appendChild(el('label', { className: 'field-label' }, ['Camada alvo', layerSel]));

      const preview = previewAutoGroupByType(doc, sortTargetLayerId);
      const prevCard = el('div', { className: 'studio-card', style: { padding: '12px', display: 'flex', flexDirection: 'column', gap: '8px' } });
      prevCard.appendChild(el('div', { className: 'panel-title' }, 'Pré-visualização: Agrupar por Tipo'));
      if (preview.length === 0) {
        prevCard.appendChild(el('div', { style: { fontSize: '12px', color: 'var(--text-muted)' } }, 'Nenhum grupo sugerido (necessário 2+ objetos soltos do mesmo tipo na camada).'));
      } else {
        preview.forEach((p) => {
          prevCard.appendChild(
            el('div', { style: { display: 'flex', justifyContent: 'space-between', fontSize: '12px' } }, [
              el('span', { style: { fontWeight: '600' } }, p.groupName),
              el('span', { className: 'font-mono-num', style: { color: 'var(--text-secondary)' } }, `${p.objectIds.length} objetos`),
            ])
          );
        });
      }
      prevCard.appendChild(
        el('div', { className: 'grid-2', style: { marginTop: '4px' } }, [
          el(
            'button',
            {
              className: 'studio-btn primary',
              disabled: preview.length === 0,
              onClick: () => {
                const res = applyAutoGroupByType(doc, sortTargetLayerId);
                if (res.count > 0) {
                  onApply(res.nextDoc, res.label);
                  close();
                } else {
                  onNotify?.('Nada para agrupar nesta camada.', 'info');
                }
              },
            },
            'Agrupar por Tipo'
          ),
          el(
            'button',
            {
              className: 'studio-btn outline',
              onClick: () => {
                const res = applySplitLayerByType(doc, sortTargetLayerId);
                if (res.created > 0) {
                  onApply(res.nextDoc, res.label);
                  close();
                } else {
                  onNotify?.('A camada precisa de objetos de 2+ tipos para separar.', 'info');
                }
              },
            },
            [icon('split', 14), 'Separar em Camadas']
          ),
        ])
      );
      body.appendChild(prevCard);
      return;
    }

    if (tab === 'sort') {
      const targetSel = el(
        'select',
        {
          className: 'studio-input',
          onChange: (e) => { sortTargetLayerId = e.target.value; },
        },
        doc.layers.map((l) => el('option', { value: l.id }, `${l.name} (${l.objectIds.length} itens)`))
      );
      if (sortTargetLayerId) targetSel.value = sortTargetLayerId;

      const modeSel = el(
        'select',
        {
          className: 'studio-input',
          onChange: (e) => { sortMode = e.target.value; },
        },
        [
          el('option', { value: 'alpha-asc' }, 'Alfabética (A → Z)'),
          el('option', { value: 'alpha-desc' }, 'Alfabética (Z → A)'),
          el('option', { value: 'type' }, 'Por tipo de objeto'),
          el('option', { value: 'position' }, 'Por posição no canvas (Y / X)'),
        ]
      );
      modeSel.value = sortMode;

      body.append(
        el('label', { className: 'field-label' }, ['Camada a ordenar', targetSel]),
        el('label', { className: 'field-label' }, ['Critério de ordenação', modeSel]),
        el(
          'button',
          {
            className: 'studio-btn primary',
            onClick: () => {
              const res = sortItemsInContainer(doc, { kind: 'layer', id: sortTargetLayerId }, sortMode);
              onApply(res.nextDoc, res.label);
              close();
            },
          },
          [icon('sort', 14), 'Aplicar Ordenação']
        )
      );
      return;
    }

    if (tab === 'rename') {
      const scopeSel = el(
        'select',
        {
          className: 'studio-input',
          onChange: (e) => { renameScope = e.target.value; },
        },
        [
          el('option', { value: 'selected' }, `Objetos selecionados (${selectedIds.length})`),
          el('option', { value: 'activeLayer' }, 'Objetos da camada ativa'),
          el('option', { value: 'layers' }, 'Todas as camadas da prancheta'),
        ]
      );
      scopeSel.value = renameScope;

      body.append(
        el('label', { className: 'field-label' }, ['Escopo da renomeação', scopeSel]),
        el('label', { className: 'field-label' }, [
          'Nome base sequencial (opcional, ex: "Card")',
          el('input', {
            type: 'text',
            className: 'studio-input',
            value: baseName,
            placeholder: 'Deixe vazio para usar prefixo/sufixo...',
            onInput: (e) => { baseName = e.target.value; },
          }),
        ]),
        el('div', { className: 'grid-3' }, [
          el('label', { className: 'field-label' }, [
            'Prefixo',
            el('input', { type: 'text', className: 'studio-input', value: prefix, onInput: (e) => { prefix = e.target.value; } }),
          ]),
          el('label', { className: 'field-label' }, [
            'Sufixo',
            el('input', { type: 'text', className: 'studio-input', value: suffix, onInput: (e) => { suffix = e.target.value; } }),
          ]),
          el('label', { className: 'field-label' }, [
            'Início nº',
            el('input', { type: 'number', min: '0', className: 'studio-input font-mono-num', value: startNum, onInput: (e) => { startNum = Number(e.target.value) || 1; } }),
          ]),
        ]),
        el('label', { className: 'checkbox-row' }, [
          el('input', {
            type: 'checkbox',
            checked: deduplicate,
            onChange: (e) => { deduplicate = e.target.checked; },
          }),
          'Evitar nomes duplicados automaticamente',
        ]),
        el(
          'button',
          {
            className: 'studio-btn primary',
            onClick: () => {
              let objectIds = [];
              let layerIds = [];
              if (renameScope === 'selected') objectIds = [...selectedIds];
              else if (renameScope === 'activeLayer') {
                const l = doc.layers.find((item) => item.id === doc.activeLayerId);
                objectIds = l ? [...l.objectIds] : [];
              } else {
                layerIds = doc.layers.filter((l) => l.artboardId === doc.activeArtboardId).map((l) => l.id);
              }
              if (objectIds.length === 0 && layerIds.length === 0) {
                onNotify?.('Nenhum item correspondente ao escopo.', 'warning');
                return;
              }
              const res = batchRenameItems(doc, { objectIds, layerIds }, { prefix, suffix, baseName, startNum, deduplicate });
              onApply(res.nextDoc, res.label);
              close();
            },
          },
          'Aplicar Renomeação em Lote'
        )
      );
      return;
    }

    if (tab === 'diag') {
      const issues = detectLayerIssues(doc);
      const card = el('div', { className: 'studio-card', style: { padding: '12px', display: 'flex', flexDirection: 'column', gap: '8px' } });
      card.appendChild(el('div', { className: 'panel-title' }, `Resumo da Estrutura (${issues.totalCount} alerta(s))`));
      const rows = [
        ['Camadas vazias', issues.emptyLayers.length],
        ['Grupos vazios', issues.emptyGroups.length],
        ['Grupos redundantes (1 filho)', issues.redundantGroups.length],
        ['Itens sem nome descritivo', issues.unnamedItems.length],
      ];
      rows.forEach(([lbl, cnt]) => {
        card.appendChild(
          el('div', { style: { display: 'flex', justifyContent: 'space-between', fontSize: '12px' } }, [
            el('span', {}, lbl),
            el('span', { className: 'font-mono-num', style: { fontWeight: '700', color: cnt > 0 ? 'var(--warning)' : 'var(--text-muted)' } }, String(cnt)),
          ])
        );
      });
      body.appendChild(card);

      body.appendChild(
        el(
          'button',
          {
            className: 'studio-btn primary',
            disabled: issues.emptyLayers.length + issues.emptyGroups.length + issues.redundantGroups.length === 0,
            onClick: () => {
              const res = cleanupLayerIssues(doc);
              onApply(res.nextDoc, res.label);
              close();
            },
          },
          'Limpar Camadas/Grupos Vazios e Redundantes'
        )
      );
    }
  }

  renderTabs();
  renderBody();
}

/**
 * Transfer Across Artboards or Open Documents Modal
 */
export function openTransferModal(doc, allDocs, item, { onTransferArtboard, onCopyToDoc }) {
  const otherArtboards = doc.artboards.filter((a) => {
    if (item.kind === 'layer') {
      const l = doc.layers.find((x) => x.id === item.id);
      return a.id !== l?.artboardId;
    }
    return a.id !== doc.objects[item.id]?.artboardId;
  });
  const otherDocs = (allDocs || []).filter((d) => d.id !== doc.id);

  let targetArtId = otherArtboards[0]?.id || doc.artboards[0]?.id || '';
  let preserveRelative = true;
  let targetDocId = otherDocs[0]?.id || '';

  const backdrop = el('div', { className: 'modal-backdrop' });
  const dialog = el('div', { className: 'modal-dialog sm studio-card' });
  const body = el('div', { className: 'modal-body' });
  bindPanelScrollMemory(body, 'modal:layerTransfer');

  const close = () => backdrop.remove();
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) close();
  });

  dialog.append(
    el('div', { className: 'modal-header' }, [
      el('h2', {}, 'Transferir Entre Pranchetas / Documentos'),
      el('button', { className: 'icon-btn', onClick: close }, icon('close', 16)),
    ]),
    body
  );
  backdrop.appendChild(dialog);
  document.body.appendChild(backdrop);

  const artCard = el('div', { className: 'studio-card', style: { padding: '12px', display: 'flex', flexDirection: 'column', gap: '8px' } });
  artCard.appendChild(el('div', { className: 'panel-title' }, 'Mover para outra Prancheta'));
  if (doc.artboards.length <= 1) {
    artCard.appendChild(el('div', { style: { fontSize: '12px', color: 'var(--text-muted)' } }, 'Este documento possui apenas 1 prancheta.'));
  } else {
    const artSel = el(
      'select',
      {
        className: 'studio-input',
        onChange: (e) => { targetArtId = e.target.value; },
      },
      doc.artboards.map((a) => el('option', { value: a.id }, `${a.name} (${a.width}×${a.height})`))
    );
    artSel.value = targetArtId;
    artCard.append(
      artSel,
      el('label', { className: 'checkbox-row' }, [
        el('input', {
          type: 'checkbox',
          checked: preserveRelative,
          onChange: (e) => { preserveRelative = e.target.checked; },
        }),
        'Preservar posição relativa à prancheta',
      ]),
      el(
        'button',
        {
          className: 'studio-btn primary',
          onClick: () => {
            onTransferArtboard(item, targetArtId, preserveRelative);
            close();
          },
        },
        'Mover para Prancheta'
      )
    );
  }
  body.appendChild(artCard);

  const docCard = el('div', { className: 'studio-card', style: { padding: '12px', display: 'flex', flexDirection: 'column', gap: '8px' } });
  docCard.appendChild(el('div', { className: 'panel-title' }, 'Copiar para outro Documento aberto'));
  if (otherDocs.length === 0) {
    docCard.appendChild(el('div', { style: { fontSize: '12px', color: 'var(--text-muted)' } }, 'Abra ou crie um segundo documento na barra superior para copiar entre documentos.'));
  } else {
    const docSel = el(
      'select',
      {
        className: 'studio-input',
        onChange: (e) => { targetDocId = e.target.value; },
      },
      otherDocs.map((d) => el('option', { value: d.id }, d.name))
    );
    docSel.value = targetDocId;
    docCard.append(
      docSel,
      el(
        'button',
        {
          className: 'studio-btn outline',
          onClick: () => {
            onCopyToDoc(item, targetDocId);
            close();
          },
        },
        'Copiar para Documento'
      )
    );
  }
  body.appendChild(docCard);
}

/**
 * Floating Context Menu (Desktop right-click) & Bottom Action Sheet (Mobile long-press / '...' button)
 */
export function openLayerContextMenu({ x, y, isMobile, target, doc, selectedIds, isolatedItem, callbacks }) {
  // Remove any previously open context menu
  document.querySelectorAll('.layer-ctx-backdrop').forEach((n) => n.remove());

  const isLayer = target.kind === 'layer';
  const layer = isLayer ? doc.layers.find((l) => l.id === target.id) : null;
  const obj = !isLayer ? doc.objects[target.id] : null;
  if (isLayer && !layer) return;
  if (!isLayer && !obj) return;

  const isIsolated = isolatedItem && isolatedItem.kind === target.kind && isolatedItem.id === target.id;
  const effLock = isLayer ? getEffectiveLayerLock(doc, layer.id) : getEffectiveObjectLock(doc, obj.id);

  const backdrop = el('div', {
    className: 'layer-ctx-backdrop',
    onClick: () => backdrop.remove(),
    onContextmenu: (e) => {
      e.preventDefault();
      backdrop.remove();
    },
  });

  const menu = el('div', {
    className: isMobile ? 'layer-ctx-sheet studio-card' : 'layer-ctx-menu studio-card',
    onClick: (e) => e.stopPropagation(),
  });

  const addBtn = (label, ic, fn, opts = {}) => {
    menu.appendChild(
      el(
        'button',
        {
          className: `layer-ctx-item ${isMobile ? 'touch-target' : ''} ${opts.danger ? 'danger' : ''}`,
          disabled: Boolean(opts.disabled),
          onClick: () => {
            backdrop.remove();
            fn();
          },
        },
        [
          icon(ic, isMobile ? 17 : 14),
          el('span', { style: { flex: '1', textAlign: 'left' } }, label),
          opts.active ? el('span', { style: { color: 'var(--accent-bright)', fontWeight: '700' } }, '✓') : null,
        ]
      )
    );
  };

  const addSep = () => menu.appendChild(el('div', { className: 'menu-sep' }));

  if (isMobile) {
    menu.appendChild(
      el('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '4px 6px 8px', borderBottom: '1px solid var(--border-subtle)' } }, [
        el('span', { style: { fontWeight: '700', fontSize: '13px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, isLayer ? layer.name : obj.name),
        el('button', { className: 'icon-btn', onClick: () => backdrop.remove() }, icon('close', 16)),
      ])
    );
  }

  // Creation & Rename
  if (isLayer) {
    addBtn('Nova Subcamada', 'sublayer', () => callbacks.onCreateSublayer(layer.id));
  }
  addBtn('Renomear', 'edit', () => callbacks.onStartRename(target));
  addBtn('Duplicar', 'copy', () => callbacks.onDuplicate(target));
  addBtn(isIsolated ? 'Sair do Isolamento (Esc)' : 'Isolar Item', 'isolate', () => callbacks.onToggleIsolate(target), { active: isIsolated });

  addSep();

  // Grouping, Hierarchy & Conversions
  if (!isLayer && selectedIds.length >= 2) {
    addBtn('Agrupar Seleção (Ctrl+G)', 'group', () => callbacks.onGroupSelected());
    addBtn('Máscara de Recorte (Ctrl+7)', 'mask', () => callbacks.onCreateMask('clip'));
    addBtn('Máscara de Opacidade', 'opacityMask', () => callbacks.onCreateMask('opacity'));
  }
  if (!isLayer && obj.kind === 'group') {
    if (obj.hasClipMask || obj.hasOpacityMask) {
      addBtn('Liberar Máscara', 'ungroup', () => callbacks.onReleaseMask(obj.id));
      addBtn('Inverter Máscara / Conteúdo', 'sort', () => callbacks.onSwapMask(obj.id));
    } else {
      addBtn('Desagrupar (Ctrl+Shift+G)', 'ungroup', () => callbacks.onUngroup([obj.id]));
    }
    addBtn('Selecionar Conteúdo do Grupo', 'select', () => callbacks.onSelectCriteria('groupContents', [obj.id]));
    addBtn('Converter Grupo em Subcamada', 'sublayer', () => callbacks.onConvertGroupToLayer(obj.id));
  }
  if (!isLayer && obj.kind === 'text') {
    addBtn('Converter em objetos vetoriais...', 'pen', () => callbacks.onConvertTextVector?.(obj.id));
    addBtn('Rasterizar texto...', 'image', () => callbacks.onRasterizeText?.(obj.id));
  }
  if (isLayer) {
    addBtn('Selecionar Objetos da Camada', 'select', () => callbacks.onSelectCriteria('allInLayer', [], layer.id));
    addBtn('Converter Camada em Grupo', 'group', () => callbacks.onConvertLayerToGroup(layer.id));
  }

  addSep();

  // Reorder & Indent/Outdent
  addBtn('Trazer para o Topo', 'arrowUpToLine', () => callbacks.onReorder(target, 'top'));
  addBtn('Subir na Pilha (+1)', 'arrowUp', () => callbacks.onReorder(target, 'up'));
  addBtn('Descer na Pilha (-1)', 'arrowDown', () => callbacks.onReorder(target, 'down'));
  addBtn('Enviar para a Base', 'arrowDownToLine', () => callbacks.onReorder(target, 'bottom'));
  addBtn('Recuar Nível (Aninhar)', 'indent', () => callbacks.onIndentOutdent(target, 'indent'));
  addBtn('Promover Nível', 'outdent', () => callbacks.onIndentOutdent(target, 'outdent'));

  addSep();

  // Granular Locks
  addBtn('Bloquear Posição', 'lock', () => callbacks.onToggleGranularLock(target, 'lockPosition'), { active: effLock.lockPosition });
  addBtn('Bloquear Transformação', 'lock', () => callbacks.onToggleGranularLock(target, 'lockTransform'), { active: effLock.lockTransform });
  addBtn('Bloquear Aparência', 'lock', () => callbacks.onToggleGranularLock(target, 'lockAppearance'), { active: effLock.lockAppearance });
  addBtn('Bloquear Seleção no Canvas', 'lock', () => callbacks.onToggleGranularLock(target, 'lockCanvasSelect'), { active: effLock.lockCanvasSelect });

  addSep();

  // Export & Transfer & Delete
  if (isLayer) {
    addBtn('Exportar Camada (.illayer)', 'download', () => callbacks.onExportIllayer(layer.id));
  }
  addBtn('Transferir Prancheta / Doc...', 'globe', () => callbacks.onOpenTransfer(target));
  addBtn('Excluir...', 'trash', () => callbacks.onDelete(target), { danger: true });

  backdrop.appendChild(menu);
  document.body.appendChild(backdrop);

  if (!isMobile) {
    const rect = menu.getBoundingClientRect();
    const left = Math.min(window.innerWidth - rect.width - 8, Math.max(8, x));
    const top = Math.min(window.innerHeight - rect.height - 8, Math.max(8, y));
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;
  }
}
