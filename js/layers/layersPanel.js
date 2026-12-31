import { el } from '../core/dom.js';
import { createId } from '../core/id.js';
import {
  cloneDeep,
  convertToSmartObject,
  createSymbolFromSelection,
  duplicateObjectTree,
  getCollectDescendants,
} from '../core/objectManager.js';
import { applyIllayerImport, parseAndValidateIllayerFile, serializeIllayerFile } from '../document/illustraFormat.js';
import { triggerDownload } from '../export/zipExporter.js';
import { icon } from '../ui/icons.js';
import { getSavedPanelScroll, savePanelScroll } from '../ui/scrollMemory.js';
import {
  addItemsToMaskGroup,
  applyLockPreset,
  applyVisibilityPreset,
  BLEND_MODES,
  captureVisibilitySnapshot,
  collectSelectAllLayerPanelIds,
  computeRangeSelectionIds,
  convertGroupToLayer,
  convertLayerToGroup,
  createMaskGroup,
  createNewLayer,
  deleteLayerSafe,
  deleteObjectsByIds,
  duplicateLayerTree,
  getEffectiveLayerLock,
  getEffectiveObjectLock,
  getLayerDescendantIds,
  getLayerMap,
  getLayerTreeObjectIds,
  getRootLayersForArtboard,
  groupObjects,
  hasSelectedDescendant,
  indentOrOutdentItem,
  isLayerEffectivelyVisible,
  isObjectEffectivelyVisible,
  LAYER_PALETTE_COLORS,
  LAYER_ROLES,
  moveNodeInHierarchy,
  releaseMaskGroup,
  reorderStackItem,
  restoreVisibilitySnapshot,
  selectObjectsByCriteria,
  swapMaskAndContent,
  toggleIdInSelection,
  transferToArtboard,
  copySubtreeToAnotherDocument,
  ungroupObjects,
} from './layerEngine.js';
import {
  openAutoOrgModal,
  openDeleteLayerModal,
  openIllayerImportModal,
  openLayerContextMenu,
  openTransferModal,
} from './layerModals.js';
import { getLayerThumbnailHtml, getObjectThumbnailHtml } from './layerThumbnails.js';

const QUICK_FILTERS = [
  ['all', 'Todos os itens'],
  ['layers', 'Apenas camadas'],
  ['groups', 'Apenas grupos'],
  ['objects', 'Objetos soltos'],
  ['text', 'Textos'],
  ['images', 'Imagens e vídeos'],
  ['paths', 'Caminhos e formas'],
  ['locked', 'Bloqueados'],
  ['hidden', 'Ocultos'],
  ['selected', 'Selecionados'],
  ['masked', 'Com máscara'],
];

export function createLayersPanel(callbacks) {
  let state = {
    doc: null,
    docs: [],
    selectedIds: [],
    isolatedGroupId: null,
    isolatedItem: null,
    dockPosition: 'bottom',
    showThumbnails: true,
    selectLayerSelectsDescendants: false,
    isMobile: false,
  };

  let searchQuery = '';
  let quickFilter = 'all';
  let editingTarget = null; // { kind: 'layer'|'object', id: string }
  let editingName = '';
  let dragSource = null; // { kind: 'layer'|'object', id: string }
  let dropTarget = null; // { kind: 'layer'|'object', id: string, position: 'before'|'after'|'inside' }
  let visibilitySnapshot = null;
  let lastScrollTop = 0;
  let lastScrollContextKey = '';
  let selectionAnchorId = null;
  let currentFlatObjectIds = [];
  let virtualState = null; // { flatRows, rowHeight, selectedIdSet, start, end, inner, win }
  let virtualScrollRaf = null;
  let isRestoringScroll = false;

  const root = el('div', { className: 'layers-panel-root' });
  const isolationBanner = el('div', { className: 'layers-isolation-banner hidden' });
  const headerBar = el('div', { className: 'layers-header-bar' });
  const toolbar = el('div', { className: 'layers-toolbar' });
  const searchRow = el('div', { className: 'layers-search-row' });
  const quickActionsRow = el('div', { className: 'layers-quick-row' });
  const treeViewport = el('div', { className: 'layers-tree-viewport' });
  const batchBar = el('div', { className: 'layers-batch-bar hidden' });
  const propsStrip = el('div', { className: 'layers-props-strip' });

  function getLayerScrollKey() {
    const docId = state.doc?.id || 'default';
    const abId = state.doc?.activeArtboardId || 'ab';
    return `layers:${state.isMobile ? 'mobile' : (state.dockPosition || 'bottom')}:${docId}:${abId}`;
  }

  function paintVirtualSlice(force = false) {
    const vs = virtualState;
    if (!vs || !vs.inner || !vs.win) return;
    const { flatRows, rowHeight, selectedIdSet } = vs;
    const total = flatRows.length;
    const viewH = Math.max(120, treeViewport.clientHeight || 300);
    const maxScroll = Math.max(0, total * rowHeight + 12 - viewH);
    const rawTop = treeViewport.scrollTop;
    const clampedTop = Math.max(0, Math.min(maxScroll, rawTop));
    const overscan = 14;
    const start = Math.max(0, Math.floor(clampedTop / rowHeight) - overscan);
    const visibleCount = Math.ceil(viewH / rowHeight) + overscan * 2;
    const end = Math.min(total, start + visibleCount);

    if (!force && start === vs.start && end === vs.end) return;
    vs.start = start;
    vs.end = end;

    const frag = document.createDocumentFragment();
    for (let i = start; i < end; i++) {
      frag.appendChild(renderTreeRow(flatRows[i], selectedIdSet));
    }
    vs.win.style.transform = `translate3d(0, ${start * rowHeight}px, 0)`;
    vs.win.replaceChildren(frag);
  }

  // Single passive scroll listener — NEVER wipes treeViewport.innerHTML during scroll
  // so touch/wheel momentum and scrollbar position stay rock-solid all the way to the last item.
  treeViewport.addEventListener(
    'scroll',
    () => {
      if (isRestoringScroll) return;
      lastScrollTop = treeViewport.scrollTop;
      savePanelScroll(getLayerScrollKey(), lastScrollTop);
      if (virtualState && virtualScrollRaf === null) {
        virtualScrollRaf = requestAnimationFrame(() => {
          virtualScrollRaf = null;
          paintVirtualSlice(false);
        });
      }
    },
    { passive: true }
  );

  let quickBarOpen = true;

  const searchInput = el('input', {
    type: 'text',
    placeholder: 'Buscar nome, tipo, cor...',
    className: 'layers-search-input',
    onInput: (e) => {
      searchQuery = e.target.value;
      searchClearBtn.style.display = searchQuery ? 'inline-flex' : 'none';
      renderTree();
    },
  });

  const searchClearBtn = el(
    'button',
    {
      type: 'button',
      className: 'layers-search-clear',
      title: 'Limpar busca',
      'aria-label': 'Limpar busca',
      style: { display: 'none' },
      onClick: () => {
        searchQuery = '';
        searchInput.value = '';
        searchClearBtn.style.display = 'none';
        searchInput.focus();
        renderTree();
      },
    },
    icon('close', 12)
  );

  const searchBox = el('div', { className: 'layers-search-box' }, [
    icon('search', 13),
    searchInput,
    searchClearBtn,
  ]);

  const filterSelect = el(
    'select',
    {
      className: 'studio-input layers-filter-select',
      title: 'Filtro rápido',
      onChange: (e) => {
        quickFilter = e.target.value;
        renderTree();
      },
    },
    QUICK_FILTERS.map(([val, label]) => el('option', { value: val }, label))
  );

  const quickToggleBtn = el(
    'button',
    {
      type: 'button',
      className: 'layers-quick-toggle',
      'data-open': String(quickBarOpen),
      title: 'Mostrar/ocultar ações rápidas de seleção, visibilidade e bloqueio',
      'aria-label': 'Ações rápidas',
      onClick: () => {
        quickBarOpen = !quickBarOpen;
        quickToggleBtn.setAttribute('data-open', String(quickBarOpen));
        quickActionsRow.classList.toggle('hidden', !quickBarOpen);
      },
    },
    icon('filter', 13)
  );

  searchRow.append(searchBox, filterSelect, quickToggleBtn);
  root.append(isolationBanner, headerBar, toolbar, searchRow, quickActionsRow, treeViewport, batchBar, propsStrip);

  const illayerInput = el('input', {
    type: 'file',
    accept: '.illayer,.json',
    style: { display: 'none' },
    onChange: (e) => {
      const file = e.target.files?.[0];
      if (!file || !state.doc) return;
      const reader = new FileReader();
      reader.onload = () => {
        const parsed = parseAndValidateIllayerFile(String(reader.result), state.doc.activeArtboardId);
        if (!parsed.ok) {
          callbacks.onNotify?.(parsed.error, 'error');
          return;
        }
        openIllayerImportModal(state.doc, parsed, {
          onConfirm: (mode, targetLayerId) => {
            const res = applyIllayerImport(state.doc, parsed, mode, targetLayerId);
            callbacks.onCommitDoc(res.nextDoc, res.label || `Importar camada "${parsed.layer?.name || 'Camada'}"`);
            callbacks.onNotify?.('Camada .illayer importada!', 'success');
          },
        });
      };
      reader.readAsText(file);
      e.target.value = '';
    },
  });
  root.appendChild(illayerInput);

  function setIsolated(item) {
    if (callbacks.onSetIsolatedItem) {
      callbacks.onSetIsolatedItem(item);
    } else if (callbacks.onEnterGroup) {
      callbacks.onEnterGroup(item?.kind === 'group' || (item?.kind === 'object' && state.doc?.objects[item.id]?.kind === 'group') ? item.id : null);
    }
  }

  function getActiveIsolated() {
    if (state.isolatedItem) return state.isolatedItem;
    if (state.isolatedGroupId) return { kind: 'object', id: state.isolatedGroupId };
    return null;
  }

  function handleDuplicate(target) {
    if (!state.doc) return;
    if (target.kind === 'layer') {
      const res = duplicateLayerTree(state.doc, target.id);
      callbacks.onCommitDoc(res.nextDoc, res.label);
      return;
    }
    const res = duplicateObjectTree(state.doc, target.id, 16);
    callbacks.onCommitDoc(res.nextDoc, 'Duplicar objeto');
    callbacks.onSelectIds([res.rootId]);
  }

  function handleDeleteTarget(target) {
    if (!state.doc) return;
    if (target.kind === 'layer') {
      const artLayers = getRootLayersForArtboard(state.doc, state.doc.activeArtboardId);
      const l = state.doc.layers.find((x) => x.id === target.id);
      if (!l) return;
      if (!l.parentLayerId && artLayers.length <= 1) {
        callbacks.onNotify?.('A prancheta precisa de pelo menos uma camada principal.', 'warning');
        return;
      }
      const hasContent = getLayerTreeObjectIds(state.doc, l.id, true).length > 0 || getLayerDescendantIds(state.doc, l.id, false).length > 0;
      if (!hasContent) {
        const res = deleteLayerSafe(state.doc, l.id, 'delete-all');
        if (res.error) callbacks.onNotify?.(res.error, 'warning');
        else callbacks.onCommitDoc(res.nextDoc, res.label);
        return;
      }
      openDeleteLayerModal(state.doc, l.id, {
        onConfirm: (mode, destLayerId) => {
          const res = deleteLayerSafe(state.doc, l.id, mode, destLayerId);
          if (res.error) {
            callbacks.onNotify?.(res.error, 'warning');
            return;
          }
          callbacks.onSelectIds([]);
          callbacks.onCommitDoc(res.nextDoc, res.label);
        },
      });
      return;
    }

    const next = cloneDeep(state.doc);
    const obj = next.objects[target.id];
    if (!obj) return;
    getCollectDescendants(next, obj.id).forEach((did) => delete next.objects[did]);
    if (obj.parentId && next.objects[obj.parentId]?.kind === 'group') {
      next.objects[obj.parentId].childIds = next.objects[obj.parentId].childIds.filter((c) => c !== obj.id);
    } else {
      next.layers.forEach((l) => { l.objectIds = l.objectIds.filter((oid) => oid !== obj.id); });
    }
    callbacks.onSelectIds(state.selectedIds.filter((sid) => sid !== obj.id));
    callbacks.onCommitDoc(next, `Excluir "${obj.name}"`);
  }

  function handleToggleGranularLock(target, prop) {
    const next = cloneDeep(state.doc);
    if (target.kind === 'layer') {
      const l = next.layers.find((item) => item.id === target.id);
      if (l) l[prop] = !l[prop];
    } else if (next.objects[target.id]) {
      next.objects[target.id][prop] = !next.objects[target.id][prop];
    }
    callbacks.onCommitDoc(next, 'Alterar bloqueio granular');
  }

  function openTargetContextMenu(target, x, y) {
    openLayerContextMenu({
      x,
      y,
      isMobile: state.isMobile,
      target,
      doc: state.doc,
      selectedIds: state.selectedIds,
      isolatedItem: getActiveIsolated(),
      callbacks: {
        onCreateSublayer: (parentLayerId) => {
          const res = createNewLayer(state.doc, { parentLayerId });
          callbacks.onCommitDoc(res.nextDoc, res.label);
        },
        onStartRename: (t) => {
          editingTarget = t;
          editingName = t.kind === 'layer'
            ? (state.doc.layers.find((l) => l.id === t.id)?.name || '')
            : (state.doc.objects[t.id]?.name || '');
          renderTree();
        },
        onDuplicate: handleDuplicate,
        onToggleIsolate: (t) => {
          const activeIso = getActiveIsolated();
          if (activeIso && activeIso.kind === t.kind && activeIso.id === t.id) setIsolated(null);
          else setIsolated(t);
        },
        onGroupSelected: () => {
          const res = groupObjects(state.doc, state.selectedIds);
          if (res.groupId) {
            callbacks.onCommitDoc(res.nextDoc, res.label);
            callbacks.onSelectIds([res.groupId]);
          }
        },
        onUngroup: (gids) => {
          const res = ungroupObjects(state.doc, gids);
          callbacks.onCommitDoc(res.nextDoc, res.label);
          callbacks.onSelectIds(res.selectedIds || []);
        },
        onCreateMask: (maskKind) => {
          const res = createMaskGroup(state.doc, state.selectedIds, maskKind);
          if (res.error) callbacks.onNotify?.(res.error, 'warning');
          else {
            callbacks.onCommitDoc(res.nextDoc, res.label);
            callbacks.onSelectIds([res.groupId]);
          }
        },
        onReleaseMask: (gid) => {
          const res = releaseMaskGroup(state.doc, gid);
          callbacks.onCommitDoc(res.nextDoc, res.label || 'Liberar máscara');
          callbacks.onSelectIds(res.selectedIds || []);
        },
        onSwapMask: (gid) => {
          const res = swapMaskAndContent(state.doc, gid);
          callbacks.onCommitDoc(res.nextDoc, res.label || 'Inverter máscara');
        },
        onConvertGroupToLayer: (gid) => {
          const res = convertGroupToLayer(state.doc, gid, true);
          if (res.error) callbacks.onNotify?.(res.error, 'warning');
          else {
            callbacks.onSelectIds([]);
            callbacks.onCommitDoc(res.nextDoc, res.label);
          }
        },
        onConvertLayerToGroup: (lid) => {
          const res = convertLayerToGroup(state.doc, lid);
          if (res.error) callbacks.onNotify?.(res.error, 'warning');
          else {
            callbacks.onCommitDoc(res.nextDoc, res.label);
            if (res.groupId) callbacks.onSelectIds([res.groupId]);
          }
        },
        onSelectCriteria: (criteria, selIds, lid) => {
          const ids = selectObjectsByCriteria(state.doc, criteria, selIds, lid);
          callbacks.onSelectIds(ids);
          callbacks.onNotify?.(`${ids.length} objeto(s) selecionado(s)`, 'info');
        },
        onReorder: (t, action) => {
          const res = reorderStackItem(state.doc, t, action);
          callbacks.onCommitDoc(res.nextDoc, res.label || 'Reordenar');
        },
        onIndentOutdent: (t, dir) => {
          const res = indentOrOutdentItem(state.doc, t, dir);
          if (res.error) callbacks.onNotify?.(res.error, 'warning');
          else callbacks.onCommitDoc(res.nextDoc, res.label);
        },
        onToggleGranularLock: handleToggleGranularLock,
        onExportIllayer: (lid) => {
          const l = state.doc.layers.find((item) => item.id === lid);
          const content = serializeIllayerFile(state.doc, lid);
          if (content && l) {
            triggerDownload(content, `${l.name}.illayer`, 'application/octet-stream');
            callbacks.onNotify?.(`Camada "${l.name}" exportada (.illayer)`, 'success');
          }
        },
        onOpenTransfer: (t) => {
          openTransferModal(state.doc, state.docs, t, {
            onTransferArtboard: (item, targetArtId, preserveRelative) => {
              const res = transferToArtboard(state.doc, item, targetArtId, preserveRelative);
              if (res.error) callbacks.onNotify?.(res.error, 'warning');
              else callbacks.onCommitDoc(res.nextDoc, res.label);
            },
            onCopyToDoc: (item, targetDocId) => {
              const dstDoc = (state.docs || []).find((d) => d.id === targetDocId);
              if (!dstDoc) return;
              const res = copySubtreeToAnotherDocument(state.doc, dstDoc, item);
              callbacks.onTransferToDoc?.(res.nextDoc, `Copiado para "${dstDoc.name}"`);
            },
          });
        },
        onDelete: handleDeleteTarget,
        onConvertTextVector: (id) => callbacks.onConvertTextVector?.(id),
        onRasterizeText: (id) => callbacks.onRasterizeText?.(id),
      },
    });
  }

  function renderHeaderAndBanner() {
    const doc = state.doc;
    if (!doc) return;

    const activeIso = getActiveIsolated();
    if (activeIso) {
      const isoName = activeIso.kind === 'layer'
        ? (doc.layers.find((l) => l.id === activeIso.id)?.name || 'Camada')
        : (doc.objects[activeIso.id]?.name || 'Item');
      isolationBanner.classList.remove('hidden');
      isolationBanner.innerHTML = '';
      isolationBanner.append(
        el('span', { style: { display: 'inline-flex', alignItems: 'center', gap: '6px', minWidth: '0' } }, [
          icon('isolate', 14),
          el('span', { style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, `Isolado: ${isoName}`),
        ]),
        el(
          'button',
          {
            className: 'studio-btn',
            style: { padding: '2px 8px', fontSize: '11px', flexShrink: '0' },
            onClick: () => setIsolated(null),
          },
          'Sair (Esc)'
        )
      );
    } else {
      isolationBanner.classList.add('hidden');
    }

    const artLayers = doc.layers.filter((l) => l.scope === 'global' || l.artboardId === doc.activeArtboardId);
    const artObjsCount = Object.values(doc.objects || {}).filter((o) => o.artboardId === doc.activeArtboardId).length;

    headerBar.innerHTML = '';
    const titleGroup = el('div', { className: 'layers-header-title' }, [
      el('span', { className: 'layers-header-name' }, 'Camadas'),
      el('span', { className: 'layers-header-count font-mono-num' }, `${artLayers.length} cam · ${artObjsCount} obj`),
    ]);

    const rightBtns = el('div', { className: 'layers-header-actions' }, [
      el(
        'button',
        {
          type: 'button',
          className: `icon-btn ${state.showThumbnails ? 'active' : ''}`,
          title: state.showThumbnails ? 'Ocultar miniaturas' : 'Exibir miniaturas',
          onClick: () => callbacks.onToggleThumbnails?.(),
        },
        icon('image', 14)
      ),
    ]);

    if (!state.isMobile && callbacks.onChangeDockPosition) {
      const nextPos = state.dockPosition === 'bottom' ? 'left' : state.dockPosition === 'left' ? 'right' : 'bottom';
      const posLabels = { bottom: 'Acoplar à Esquerda', left: 'Acoplar à Direita', right: 'Acoplar Abaixo' };
      rightBtns.appendChild(
        el(
          'button',
          {
            type: 'button',
            className: 'icon-btn',
            title: posLabels[state.dockPosition] || 'Alterar posição do painel',
            onClick: () => callbacks.onChangeDockPosition(nextPos),
          },
          icon(state.dockPosition === 'bottom' ? 'panelLeft' : state.dockPosition === 'left' ? 'panelRight' : 'panelBottom', 14)
        )
      );
    }

    rightBtns.appendChild(
      el(
        'button',
        {
          type: 'button',
          className: 'studio-btn primary layers-add-layer-btn',
          title: 'Nova camada principal',
          onClick: () => {
            const res = createNewLayer(doc);
            callbacks.onCommitDoc(res.nextDoc, res.label);
          },
        },
        [icon('plus', 13), 'Camada']
      )
    );

    headerBar.append(titleGroup, rightBtns);
  }

  function renderToolbar() {
    toolbar.innerHTML = '';
    const doc = state.doc;
    if (!doc) return;

    toolbar.append(
      el(
        'button',
        {
          type: 'button',
          className: 'layers-tool-btn',
          title: 'Nova subcamada dentro da camada ativa',
          onClick: () => {
            const res = createNewLayer(doc, { parentLayerId: doc.activeLayerId || doc.layers[0]?.id });
            callbacks.onCommitDoc(res.nextDoc, res.label);
          },
        },
        [icon('sublayer', 13), 'Subcamada']
      ),
      el(
        'button',
        {
          type: 'button',
          className: 'layers-tool-btn',
          title: state.selectedIds.length > 0 ? 'Agrupar seleção (Ctrl+G)' : 'Criar grupo vazio',
          onClick: () => {
            const res = groupObjects(doc, state.selectedIds);
            if (res.groupId) {
              callbacks.onCommitDoc(res.nextDoc, res.label);
              callbacks.onSelectIds([res.groupId]);
            }
          },
        },
        [icon('group', 13), 'Grupo']
      ),
      el(
        'button',
        {
          type: 'button',
          className: 'layers-tool-btn',
          title: 'Criar máscara de recorte (2+ objetos)',
          onClick: () => {
            if (state.selectedIds.length < 2) {
              callbacks.onNotify?.('Selecione 2 ou mais objetos (o 1º será a forma de máscara).', 'warning');
              return;
            }
            const res = createMaskGroup(doc, state.selectedIds, 'clip');
            if (res.error) callbacks.onNotify?.(res.error, 'warning');
            else {
              callbacks.onCommitDoc(res.nextDoc, res.label);
              callbacks.onSelectIds([res.groupId]);
            }
          },
        },
        [icon('mask', 13), 'Máscara']
      ),
      el(
        'button',
        {
          type: 'button',
          className: 'layers-tool-btn',
          title: 'Organização inteligente, ordenação, renomeação em lote e diagnóstico',
          onClick: () => {
            openAutoOrgModal(doc, state.selectedIds, {
              onApply: (nextDoc, label) => callbacks.onCommitDoc(nextDoc, label),
              onNotify: callbacks.onNotify,
            });
          },
        },
        [icon('wand', 13), 'Organizar']
      ),
      el(
        'button',
        {
          type: 'button',
          className: 'layers-tool-btn subtle',
          title: 'Importar arquivo .illayer',
          onClick: () => illayerInput.click(),
        },
        [icon('upload', 12), '.illayer']
      )
    );
  }

  function renderQuickActionsRow() {
    quickActionsRow.innerHTML = '';
    const doc = state.doc;
    if (!doc) return;

    const visSelect = el(
      'select',
      {
        className: 'studio-input layers-mini-select',
        onChange: (e) => {
          const val = e.target.value;
          e.target.value = '';
          if (!val) return;
          if (val === 'restoreSnapshot') {
            if (!visibilitySnapshot) {
              callbacks.onNotify?.('Nenhum estado anterior salvo.', 'info');
              return;
            }
            const res = restoreVisibilitySnapshot(doc, visibilitySnapshot);
            callbacks.onCommitDoc(res.nextDoc, res.label);
            return;
          }
          visibilitySnapshot = captureVisibilitySnapshot(doc);
          const res = applyVisibilityPreset(doc, val, state.selectedIds, doc.activeLayerId);
          callbacks.onCommitDoc(res.nextDoc, res.label);
        },
      },
      [
        el('option', { value: '' }, 'Visibilidade...'),
        el('option', { value: 'showAll' }, 'Mostrar tudo'),
        el('option', { value: 'hideAll' }, 'Ocultar todas camadas'),
        el('option', { value: 'invert' }, 'Inverter camadas'),
        el('option', { value: 'hideSelected' }, 'Ocultar selecionados'),
        el('option', { value: 'showOnlySelected' }, 'Mostrar só seleção'),
        el('option', { value: 'restoreSnapshot' }, 'Restaurar anterior'),
      ]
    );

    const selSelect = el(
      'select',
      {
        className: 'studio-input layers-mini-select',
        onChange: (e) => {
          const val = e.target.value;
          e.target.value = '';
          if (!val) return;
          const ids = selectObjectsByCriteria(doc, val, state.selectedIds, doc.activeLayerId);
          callbacks.onSelectIds(ids);
          callbacks.onNotify?.(`${ids.length} objeto(s) selecionado(s)`, 'info');
        },
      },
      [
        el('option', { value: '' }, 'Selecionar...'),
        el('option', { value: 'allInLayer' }, 'Tudo da camada ativa'),
        el('option', { value: 'descendants' }, 'Descendentes do grupo'),
        el('option', { value: 'visible' }, 'Todos visíveis'),
        el('option', { value: 'unlocked' }, 'Todos desbloqueados'),
        el('option', { value: 'invert' }, 'Inverter seleção'),
        el('option', { value: 'similar' }, 'Aparência semelhante'),
        el('option', { value: 'masked' }, 'Com máscara'),
        el('option', { value: 'text' }, 'Apenas textos'),
        el('option', { value: 'image' }, 'Apenas imagens'),
        el('option', { value: 'path' }, 'Apenas caminhos'),
        el('option', { value: 'shape' }, 'Apenas formas'),
      ]
    );

    const lockSelect = el(
      'select',
      {
        className: 'studio-input layers-mini-select',
        onChange: (e) => {
          const val = e.target.value;
          e.target.value = '';
          if (!val) return;
          const res = applyLockPreset(doc, val, state.selectedIds, doc.activeLayerId);
          callbacks.onCommitDoc(res.nextDoc, res.label);
        },
      },
      [
        el('option', { value: '' }, 'Bloqueio...'),
        el('option', { value: 'unlockAll' }, 'Desbloquear tudo'),
        el('option', { value: 'lockOthers' }, 'Bloquear demais itens'),
      ]
    );

    const hasSel = state.selectedIds.length > 0;
    const selectAllBtn = el(
      'button',
      {
        type: 'button',
        className: 'studio-btn layers-sel-action-btn',
        title: 'Selecionar todos os objetos visíveis na lista ou camada/prancheta ativa',
        onClick: () => {
          const hasFilter = searchQuery.trim().length > 0 || quickFilter !== 'all';
          const ids = collectSelectAllLayerPanelIds(doc, currentFlatObjectIds, hasFilter);
          selectionAnchorId = ids.length > 0 ? ids[ids.length - 1] : null;
          callbacks.onSelectIds(ids);
        },
      },
      [icon('check', 12), 'Selecionar tudo']
    );

    const clearSelBtn = el(
      'button',
      {
        type: 'button',
        className: 'studio-btn layers-sel-action-btn',
        disabled: !hasSel,
        style: { opacity: hasSel ? '1' : '0.45' },
        title: 'Limpar seleção atual',
        onClick: () => {
          selectionAnchorId = null;
          callbacks.onSelectIds([]);
        },
      },
      [icon('close', 12), 'Limpar']
    );

    quickActionsRow.append(selectAllBtn, clearSelBtn, visSelect, selSelect, lockSelect);

    if (state.selectedIds.length >= 1) {
      quickActionsRow.append(
        el(
          'button',
          {
            className: 'studio-btn',
            style: { padding: '3px 7px', fontSize: '11px' },
            title: 'Converter seleção em Símbolo reutilizável',
            onClick: () => {
              const res = createSymbolFromSelection(doc, state.selectedIds, 'Símbolo');
              if (!res) return;
              callbacks.onCommitDoc(res.nextDoc, 'Criar símbolo');
              callbacks.onSelectIds([res.instanceId]);
            },
          },
          icon('sparkles', 13)
        ),
        el(
          'button',
          {
            className: 'studio-btn',
            style: { padding: '3px 7px', fontSize: '11px' },
            title: 'Converter em Objeto Inteligente',
            onClick: () => {
              const res = convertToSmartObject(doc, state.selectedIds, 'Objeto Inteligente');
              if (!res) return;
              callbacks.onCommitDoc(res.nextDoc, 'Objeto Inteligente');
              callbacks.onSelectIds([res.smartId]);
            },
          },
          'Smart'
        )
      );
    }
  }

  function matchesSearchAndFilter(item, kind) {
    const q = searchQuery.trim().toLowerCase();
    const isLayer = kind === 'layer';

    if (quickFilter !== 'all') {
      if (quickFilter === 'layers' && !isLayer) return false;
      if (quickFilter === 'groups' && (isLayer || item.kind !== 'group')) return false;
      if (quickFilter === 'objects' && (isLayer || item.kind === 'group')) return false;
      if (quickFilter === 'text' && (isLayer || item.kind !== 'text')) return false;
      if (quickFilter === 'images' && (isLayer || (item.kind !== 'image' && item.kind !== 'video'))) return false;
      if (quickFilter === 'paths' && (isLayer || (item.kind !== 'path' && item.kind !== 'shape'))) return false;
      if (quickFilter === 'locked') {
        const eff = isLayer ? getEffectiveLayerLock(state.doc, item.id) : getEffectiveObjectLock(state.doc, item.id);
        if (!eff.locked && !eff.lockPosition && !eff.lockTransform && !eff.lockCanvasSelect) return false;
      }
      if (quickFilter === 'hidden') {
        const effVis = isLayer ? isLayerEffectivelyVisible(state.doc, item.id) : isObjectEffectivelyVisible(state.doc, item.id);
        if (effVis) return false;
      }
      if (quickFilter === 'selected') {
        if (isLayer ? item.id !== state.doc.activeLayerId : !state.selectedIds.includes(item.id)) return false;
      }
      if (quickFilter === 'masked') {
        if (isLayer || (!item.hasClipMask && !item.hasOpacityMask)) return false;
      }
    }

    if (!q) return true;
    const hay = [
      item.name || '',
      item.id || '',
      isLayer ? 'camada' : item.kind,
      isLayer ? (item.layerRole || '') : '',
      isLayer ? (item.scope || '') : (item.fill?.color || ''),
      item.locked ? 'bloqueado locked' : '',
      item.visible === false ? 'oculto hidden' : '',
      item.hasClipMask || item.hasOpacityMask ? 'mascara mask' : '',
    ].join(' ').toLowerCase();
    return hay.includes(q);
  }

  function buildFlatRows() {
    const doc = state.doc;
    if (!doc) return [];
    const layerMap = getLayerMap(doc);
    const hasFilter = searchQuery.trim().length > 0 || quickFilter !== 'all';
    const rows = [];

    const walkObject = (obj, depth) => {
      if (!obj) return false;
      const selfMatches = matchesSearchAndFilter(obj, 'object');
      const childRows = [];
      let anyChildMatch = false;

      if (obj.kind === 'group' && (obj.expanded || hasFilter)) {
        const children = [...(obj.childIds || [])].reverse();
        children.forEach((cid) => {
          const cObj = doc.objects[cid];
          if (!cObj) return;
          const startIdx = childRows.length;
          const matched = walkObjectInto(cObj, depth + 1, childRows);
          if (matched) anyChildMatch = true;
          else childRows.splice(startIdx);
        });
      }

      if (!hasFilter || selfMatches || anyChildMatch) {
        rows.push({ kind: 'object', item: obj, depth });
        rows.push(...childRows);
        return true;
      }
      return false;
    };

    const walkObjectInto = (obj, depth, targetArr) => {
      const selfMatches = matchesSearchAndFilter(obj, 'object');
      const nested = [];
      let anyChildMatch = false;
      if (obj.kind === 'group' && (obj.expanded || hasFilter)) {
        [...(obj.childIds || [])].reverse().forEach((cid) => {
          const cObj = doc.objects[cid];
          if (cObj && walkObjectInto(cObj, depth + 1, nested)) anyChildMatch = true;
        });
      }
      if (!hasFilter || selfMatches || anyChildMatch) {
        targetArr.push({ kind: 'object', item: obj, depth });
        targetArr.push(...nested);
        return true;
      }
      return false;
    };

    const walkLayer = (layer, depth, targetArr) => {
      if (!layer) return false;
      const selfMatches = matchesSearchAndFilter(layer, 'layer');
      const innerRows = [];
      let anyInnerMatch = false;

      if (layer.expanded || hasFilter) {
        // Sublayers (topmost first)
        [...(layer.childLayerIds || [])].reverse().forEach((subId) => {
          const sub = layerMap.get(subId);
          if (sub && walkLayer(sub, depth + 1, innerRows)) anyInnerMatch = true;
        });
        // Direct objects (topmost first)
        [...(layer.objectIds || [])].reverse().forEach((oid) => {
          const obj = doc.objects[oid];
          if (obj && walkObjectInto(obj, depth + 1, innerRows)) anyInnerMatch = true;
        });
      }

      if (!hasFilter || selfMatches || anyInnerMatch) {
        targetArr.push({ kind: 'layer', item: layer, depth });
        targetArr.push(...innerRows);
        return true;
      }
      return false;
    };

    const rootLayers = [...getRootLayersForArtboard(doc, doc.activeArtboardId)].reverse();
    rootLayers.forEach((l) => {
      walkLayer(l, 0, rows);
    });

    // If filter disabled subtrees, keep regular walk
    if (!hasFilter) return rows;
    return rows;
  }

  function applyDrop(source, target) {
    if (!source || !target || source.id === target.id) return;
    const res = moveNodeInHierarchy(state.doc, source, target);
    if (res.error) {
      callbacks.onNotify?.(res.error, 'warning');
      return;
    }
    if (res.nextDoc !== state.doc) {
      callbacks.onCommitDoc(res.nextDoc, res.label || 'Mover na hierarquia');
    }
  }

  function renderTreeRow(entry, selectedIdSet = new Set(state.selectedIds || [])) {
    const doc = state.doc;
    const { kind, item, depth } = entry;
    const isLayer = kind === 'layer';
    const isSublayer = isLayer && Boolean(item.parentLayerId);
    const isSelected = isLayer ? item.id === doc.activeLayerId : selectedIdSet.has(item.id);
    const activeIso = getActiveIsolated();
    const isIsolated = activeIso && activeIso.kind === kind && activeIso.id === item.id;

    const effVisible = isLayer ? isLayerEffectivelyVisible(doc, item.id) : isObjectEffectivelyVisible(doc, item.id);
    const effLock = isLayer ? getEffectiveLayerLock(doc, item.id) : getEffectiveObjectLock(doc, item.id);
    const parentHidden = !effVisible && item.visible !== false;
    const parentLocked = effLock.locked && !item.locked;
    const hasGranularLock = effLock.lockPosition || effLock.lockTransform || effLock.lockAppearance || effLock.lockCanvasSelect;

    const hasChildren = isLayer
      ? (item.childLayerIds?.length || 0) > 0 || (item.objectIds?.length || 0) > 0
      : item.kind === 'group' && (item.childIds?.length || 0) > 0;
    const hasDescendantSelection = !item.expanded && hasChildren && hasSelectedDescendant(doc, kind, item.id, selectedIdSet);

    const layerColor = isLayer ? (item.color || '#8B5CF6') : null;
    const row = el('div', {
      className: `layer-tree-row ${isLayer ? (isSublayer ? 'is-layer is-sublayer' : 'is-layer') : 'is-object'} ${state.isMobile ? 'is-mobile' : ''}`,
      draggable: state.isMobile || editingTarget?.id === item.id ? 'false' : 'true',
      'data-kind': kind,
      'data-id': item.id,
      'data-selected': String(isSelected),
      'data-has-selected-descendant': String(hasDescendantSelection),
      'data-dimmed': String(!effVisible),
      style: {
        paddingLeft: `${10 + depth * 14}px`,
        ...(layerColor ? { '--layer-color': layerColor } : {}),
      },
      onDragstart: (e) => {
        dragSource = { kind, id: item.id };
        e.dataTransfer?.setData('text/plain', item.id);
        row.classList.add('is-dragging');
      },
      onDragend: () => {
        dragSource = null;
        dropTarget = null;
        treeViewport.querySelectorAll('.layer-drop-before, .layer-drop-after, .layer-drop-inside, .is-dragging').forEach((n) => {
          n.classList.remove('layer-drop-before', 'layer-drop-after', 'layer-drop-inside', 'is-dragging');
        });
      },
      onDragover: (e) => {
        if (!dragSource || dragSource.id === item.id) return;
        e.preventDefault();
        const rect = row.getBoundingClientRect();
        const relY = (e.clientY - rect.top) / Math.max(1, rect.height);
        const canDropInside = isLayer || item.kind === 'group';
        let pos = 'after';
        if (relY < 0.28) pos = 'before';
        else if (canDropInside && relY < 0.72) pos = 'inside';
        else pos = 'after';
        // Layer cannot be dropped inside an object
        if (dragSource.kind === 'layer' && !isLayer) return;

        dropTarget = { kind, id: item.id, position: pos };
        treeViewport.querySelectorAll('.layer-drop-before, .layer-drop-after, .layer-drop-inside').forEach((n) => {
          if (n !== row) n.classList.remove('layer-drop-before', 'layer-drop-after', 'layer-drop-inside');
        });
        row.classList.toggle('layer-drop-before', pos === 'before');
        row.classList.toggle('layer-drop-after', pos === 'after');
        row.classList.toggle('layer-drop-inside', pos === 'inside');
      },
      onDrop: (e) => {
        e.preventDefault();
        if (dragSource && dropTarget) {
          applyDrop(dragSource, dropTarget);
        }
        dragSource = null;
        dropTarget = null;
      },
      onContextmenu: (e) => {
        e.preventDefault();
        e.stopPropagation();
        openTargetContextMenu({ kind, id: item.id }, e.clientX, e.clientY);
      },
      onClick: (e) => {
        if (isLayer) {
          const next = cloneDeep(doc);
          next.activeLayerId = item.id;
          callbacks.onCommitDoc(next, 'Selecionar camada ativa');
          if (state.selectLayerSelectsDescendants) {
            const descIds = getLayerTreeObjectIds(doc, item.id, true);
            selectionAnchorId = descIds[descIds.length - 1] || null;
            callbacks.onSelectIds(descIds);
          }
          return;
        }
        if (e.shiftKey) {
          const nextIds = computeRangeSelectionIds(
            currentFlatObjectIds,
            selectionAnchorId,
            item.id,
            state.selectedIds,
            e.ctrlKey || e.metaKey
          );
          if (!selectionAnchorId) selectionAnchorId = item.id;
          callbacks.onSelectIds(nextIds);
        } else if (e.ctrlKey || e.metaKey) {
          const nextIds = toggleIdInSelection(state.selectedIds, item.id);
          selectionAnchorId = nextIds.includes(item.id) ? item.id : (nextIds[nextIds.length - 1] || null);
          callbacks.onSelectIds(nextIds);
        } else {
          selectionAnchorId = item.id;
          callbacks.onSelectIds([item.id]);
        }
      },
    });

    // Mobile Long-press for Context Sheet
    let longPressTimer = null;
    let startTouch = null;
    row.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'touch' || e.target.closest('button, input, .layer-drag-handle')) return;
      startTouch = { x: e.clientX, y: e.clientY };
      longPressTimer = setTimeout(() => {
        longPressTimer = null;
        openTargetContextMenu({ kind, id: item.id }, e.clientX, e.clientY);
      }, 480);
    });
    row.addEventListener('pointermove', (e) => {
      if (longPressTimer && startTouch) {
        if (Math.hypot(e.clientX - startTouch.x, e.clientY - startTouch.y) > 8) {
          clearTimeout(longPressTimer);
          longPressTimer = null;
        }
      }
    });
    const cancelLongPress = () => {
      if (longPressTimer) {
        clearTimeout(longPressTimer);
        longPressTimer = null;
      }
    };
    row.addEventListener('pointerup', cancelLongPress);
    row.addEventListener('pointercancel', cancelLongPress);

    // 0. Hierarchy guide lines for nested rows
    if (depth > 0) {
      for (let g = 0; g < depth; g++) {
        row.appendChild(
          el('span', {
            className: 'layer-indent-guide',
            style: { left: `${10 + g * 14 + 7}px` },
          })
        );
      }
    }

    // 1. Expand Chevron
    if (hasChildren || isLayer) {
      row.appendChild(
        el(
          'button',
          {
            type: 'button',
            className: 'layer-chevron-btn',
            style: { opacity: hasChildren ? '1' : '0.2' },
            title: item.expanded ? 'Recolher' : 'Expandir',
            onClick: (e) => {
              e.stopPropagation();
              const next = cloneDeep(doc);
              if (isLayer) {
                const l = next.layers.find((x) => x.id === item.id);
                if (l) l.expanded = !l.expanded;
              } else if (next.objects[item.id]) {
                next.objects[item.id].expanded = !next.objects[item.id].expanded;
              }
              callbacks.onCommitDoc(next, 'Expandir/recolher');
            },
          },
          icon(item.expanded ? 'chevronDown' : 'chevronRight', 13)
        )
      );
    } else {
      row.appendChild(el('span', { style: { width: '17px', flexShrink: '0' } }));
    }

    // 1b. Individual Multi-Selection Checkbox Button (Objects only)
    if (!isLayer) {
      row.appendChild(
        el(
          'button',
          {
            type: 'button',
            className: `layer-select-btn ${state.isMobile ? 'touch-target' : ''}`,
            'data-selected': String(isSelected),
            'aria-pressed': String(isSelected),
            'aria-label': isSelected ? `Remover ${item.name} da seleção` : `Selecionar ${item.name}`,
            title: isSelected
              ? 'Remover da seleção (Shift+clique para intervalo)'
              : 'Adicionar à seleção (Shift+clique para intervalo)',
            onPointerdown: (e) => {
              e.stopPropagation();
            },
            onDragstart: (e) => {
              e.preventDefault();
              e.stopPropagation();
            },
            onClick: (e) => {
              e.stopPropagation();
              let nextIds;
              if (e.shiftKey && selectionAnchorId) {
                nextIds = computeRangeSelectionIds(currentFlatObjectIds, selectionAnchorId, item.id, state.selectedIds, true);
                selectionAnchorId = item.id;
              } else {
                nextIds = toggleIdInSelection(state.selectedIds, item.id);
                selectionAnchorId = nextIds.includes(item.id) ? item.id : (nextIds[nextIds.length - 1] || null);
              }
              callbacks.onSelectIds(nextIds);
            },
          },
          el('span', { className: 'layer-select-box' }, isSelected ? icon('check', state.isMobile ? 13 : 10) : null)
        )
      );
    }

    // 2. Layer color swatch dot (wrapping native color input)
    if (isLayer) {
      const swatchColor = item.color || '#8B5CF6';
      row.appendChild(
        el(
          'label',
          {
            className: 'layer-color-swatch',
            style: { backgroundColor: swatchColor },
            title: 'Cor da camada',
            onClick: (e) => e.stopPropagation(),
          },
          el('input', {
            type: 'color',
            value: swatchColor,
            className: 'layer-color-dot',
            'aria-label': `Cor da camada ${item.name}`,
            onClick: (e) => e.stopPropagation(),
            onChange: (e) => {
              const next = cloneDeep(doc);
              const l = next.layers.find((x) => x.id === item.id);
              if (l) l.color = e.target.value;
              callbacks.onCommitDoc(next, 'Alterar cor da camada');
            },
          })
        )
      );
    }

    // 3. Thumbnail or Icon
    if (state.showThumbnails) {
      const thumbHtml = isLayer ? getLayerThumbnailHtml(item, doc) : getObjectThumbnailHtml(item, doc);
      row.appendChild(el('div', { className: 'layer-thumb', html: thumbHtml }));
    } else {
      const typeIc = isLayer
        ? (isSublayer ? 'sublayer' : 'layers')
        : item.kind === 'group'
        ? (item.hasClipMask ? 'mask' : item.hasOpacityMask ? 'opacityMask' : 'folder')
        : item.kind === 'text'
        ? 'text'
        : item.kind === 'image'
        ? 'image'
        : item.kind === 'video'
        ? 'film'
        : 'rect';
      row.appendChild(el('span', { className: 'layer-type-icon' }, icon(typeIc, 13)));
    }

    // 4. Name & Inline Metadata
    const metaParts = [];
    if (isLayer) {
      if (isSublayer) metaParts.push('Subcamada');
      if (item.scope === 'global') metaParts.push('Global');
      if (item.layerRole && item.layerRole !== 'normal') {
        const roleObj = LAYER_ROLES.find((r) => r.id === item.layerRole);
        if (roleObj) metaParts.push(roleObj.label);
      }
      if (item.blendMode && item.blendMode !== 'normal') metaParts.push(item.blendMode);
      if (item.printable === false) metaParts.push('Não imp.');
      if (item.exportable === false) metaParts.push('Não exp.');
    } else {
      if (item.hasClipMask) metaParts.push('Másc. Recorte');
      if (item.hasOpacityMask) metaParts.push('Másc. Opac.');
      if (item.blendMode && item.blendMode !== 'normal') metaParts.push(item.blendMode);
      if (item.parentId && doc.objects[item.parentId]?.hasClipMask && doc.objects[item.parentId].childIds[0] === item.id) {
        metaParts.push('Forma Máscara');
      }
      if (item.parentId && doc.objects[item.parentId]?.hasOpacityMask && doc.objects[item.parentId].childIds[0] === item.id) {
        metaParts.push('Mapa Opacidade');
      }
    }
    if (hasDescendantSelection) metaParts.push('Contém seleção');
    if (isIsolated) metaParts.push('Isolado');

    const titleCol = el('div', { className: 'layer-title-col' });
    if (editingTarget && editingTarget.kind === kind && editingTarget.id === item.id) {
      const inp = el('input', {
        type: 'text',
        value: editingName,
        className: 'studio-input',
        style: { height: '24px', fontSize: '12px' },
        onClick: (e) => e.stopPropagation(),
        onInput: (e) => { editingName = e.target.value; },
        onBlur: () => {
          const val = editingName.trim();
          editingTarget = null;
          if (val && val !== item.name) {
            const next = cloneDeep(doc);
            if (isLayer) {
              const l = next.layers.find((x) => x.id === item.id);
              if (l) l.name = val;
            } else if (next.objects[item.id]) {
              next.objects[item.id].name = val;
              next.objects[item.id].hasCustomName = true;
            }
            callbacks.onCommitDoc(next, 'Renomear item');
          } else {
            renderTree();
          }
        },
        onKeydown: (e) => {
          if (e.key === 'Enter') e.target.blur();
          if (e.key === 'Escape') {
            editingTarget = null;
            renderTree();
          }
        },
      });
      titleCol.appendChild(inp);
      setTimeout(() => { inp.focus(); inp.select(); }, 0);
    } else {
      titleCol.appendChild(
        el(
          'div',
          {
            className: 'layer-item-name',
            style: { fontWeight: isLayer ? '600' : '500' },
            onDblclick: (e) => {
              e.stopPropagation();
              editingTarget = { kind, id: item.id };
              editingName = item.name;
              renderTree();
            },
          },
          isLayer ? `${item.name}` : item.name
        )
      );
      if (metaParts.length > 0) {
        titleCol.appendChild(el('div', { className: 'layer-item-meta' }, metaParts.join(' · ')));
      }
    }
    row.appendChild(titleCol);

    // 5. Right-side Controls: Eye, Lock, Touch Grip, More
    const controls = el('div', { className: 'layer-row-controls' });

    controls.appendChild(
      el(
        'button',
        {
          type: 'button',
          className: `icon-btn ${state.isMobile ? 'touch-target' : ''}`,
          'data-sticky': String(!effVisible || parentHidden),
          style: {
            width: state.isMobile ? '36px' : '22px',
            height: state.isMobile ? '36px' : '22px',
            opacity: effVisible ? undefined : parentHidden ? '0.45' : '0.82',
            color: !effVisible && !parentHidden ? 'var(--text-muted)' : undefined,
          },
          title: parentHidden ? 'Oculto por camada/grupo pai (visibilidade própria ativa)' : item.visible !== false ? 'Ocultar' : 'Mostrar',
          onClick: (e) => {
            e.stopPropagation();
            const next = cloneDeep(doc);
            if (isLayer) {
              const l = next.layers.find((x) => x.id === item.id);
              if (l) l.visible = !l.visible;
            } else if (next.objects[item.id]) {
              next.objects[item.id].visible = !next.objects[item.id].visible;
            }
            callbacks.onCommitDoc(next, 'Alternar visibilidade');
          },
        },
        icon(item.visible !== false ? 'eye' : 'eyeOff', state.isMobile ? 15 : 13)
      )
    );

    const isAnyLocked = Boolean(effLock.locked || hasGranularLock);
    controls.appendChild(
      el(
        'button',
        {
          type: 'button',
          className: `icon-btn ${state.isMobile ? 'touch-target' : ''}`,
          'data-sticky': String(isAnyLocked),
          style: {
            width: state.isMobile ? '36px' : '22px',
            height: state.isMobile ? '36px' : '22px',
            color: isAnyLocked ? 'var(--warning)' : undefined,
            opacity: isAnyLocked ? (parentLocked ? '0.68' : '1') : undefined,
          },
          title: parentLocked
            ? 'Bloqueado por camada/grupo pai'
            : hasGranularLock && !item.locked
            ? 'Bloqueio granular ativo'
            : item.locked
            ? 'Desbloquear'
            : 'Bloquear',
          onClick: (e) => {
            e.stopPropagation();
            const next = cloneDeep(doc);
            if (isLayer) {
              const l = next.layers.find((x) => x.id === item.id);
              if (l) l.locked = !l.locked;
            } else if (next.objects[item.id]) {
              next.objects[item.id].locked = !next.objects[item.id].locked;
            }
            callbacks.onCommitDoc(next, 'Alternar bloqueio');
          },
        },
        icon(isAnyLocked ? 'lock' : 'unlock', state.isMobile ? 15 : 13)
      )
    );

    if (state.isMobile) {
      const gripBtn = el(
        'button',
        {
          className: 'icon-btn layer-drag-handle touch-target',
          style: { width: '36px', height: '36px', touchAction: 'none', opacity: '0.7' },
          title: 'Arrastar para reordenar',
          onClick: (e) => e.stopPropagation(),
        },
        icon('grip', 15)
      );
      gripBtn.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
        e.preventDefault();
        dragSource = { kind, id: item.id };
        row.classList.add('is-dragging');
        const onMove = (ev) => {
          const hit = document.elementFromPoint(ev.clientX, ev.clientY);
          const targetRow = hit?.closest('.layer-tree-row');
          treeViewport.querySelectorAll('.layer-drop-before, .layer-drop-after, .layer-drop-inside').forEach((n) => {
            if (n !== targetRow) n.classList.remove('layer-drop-before', 'layer-drop-after', 'layer-drop-inside');
          });
          if (!targetRow || targetRow.dataset.id === item.id) {
            dropTarget = null;
            return;
          }
          const tKind = targetRow.dataset.kind;
          const tId = targetRow.dataset.id;
          if (dragSource.kind === 'layer' && tKind !== 'layer') {
            dropTarget = null;
            return;
          }
          const rect = targetRow.getBoundingClientRect();
          const relY = (ev.clientY - rect.top) / Math.max(1, rect.height);
          const tObj = tKind === 'object' ? doc.objects[tId] : null;
          const canInside = tKind === 'layer' || tObj?.kind === 'group';
          const pos = relY < 0.28 ? 'before' : canInside && relY < 0.72 ? 'inside' : 'after';
          dropTarget = { kind: tKind, id: tId, position: pos };
          targetRow.classList.toggle('layer-drop-before', pos === 'before');
          targetRow.classList.toggle('layer-drop-after', pos === 'after');
          targetRow.classList.toggle('layer-drop-inside', pos === 'inside');
        };
        const onUp = () => {
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
          window.removeEventListener('pointercancel', onUp);
          row.classList.remove('is-dragging');
          treeViewport.querySelectorAll('.layer-drop-before, .layer-drop-after, .layer-drop-inside').forEach((n) => {
            n.classList.remove('layer-drop-before', 'layer-drop-after', 'layer-drop-inside');
          });
          if (dragSource && dropTarget) applyDrop(dragSource, dropTarget);
          dragSource = null;
          dropTarget = null;
        };
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
        window.addEventListener('pointercancel', onUp);
      });
      controls.appendChild(gripBtn);
    }

    controls.appendChild(
      el(
        'button',
        {
          type: 'button',
          className: `icon-btn ${state.isMobile ? 'touch-target' : ''}`,
          'data-sticky': 'false',
          style: { width: state.isMobile ? '36px' : '22px', height: state.isMobile ? '36px' : '22px' },
          title: 'Mais opções',
          onClick: (e) => {
            e.stopPropagation();
            const r = e.currentTarget.getBoundingClientRect();
            openTargetContextMenu({ kind, id: item.id }, r.right - 220, r.bottom + 4);
          },
        },
        icon('moreVertical', state.isMobile ? 15 : 13)
      )
    );

    row.appendChild(controls);
    return row;
  }

  function renderTree() {
    if (!state.doc) return;
    if (virtualScrollRaf !== null) {
      cancelAnimationFrame(virtualScrollRaf);
      virtualScrollRaf = null;
    }

    const scrollKey = getLayerScrollKey();
    const isContextSwitch = scrollKey !== lastScrollContextKey;
    if (isContextSwitch) {
      lastScrollContextKey = scrollKey;
      lastScrollTop = getSavedPanelScroll(scrollKey).top || 0;
    } else if (treeViewport.scrollHeight > treeViewport.clientHeight || treeViewport.scrollTop > 0) {
      lastScrollTop = treeViewport.scrollTop;
    }

    const flatRows = buildFlatRows();
    currentFlatObjectIds = flatRows.filter((r) => r.kind === 'object').map((r) => r.item.id);
    const selectedIdSet = new Set(state.selectedIds || []);
    const useVirtual = flatRows.length > 500;
    const rowHeight = state.isMobile ? 46 : 32;

    treeViewport.classList.toggle('is-virtualized', useVirtual);
    treeViewport.setAttribute('data-total-rows', String(flatRows.length));

    if (flatRows.length === 0) {
      virtualState = null;
      treeViewport.innerHTML = '';
      const hasFilter = searchQuery.trim().length > 0 || quickFilter !== 'all';
      treeViewport.appendChild(
        el('div', { className: 'layers-empty-state' }, [
          icon('layers', 24),
          el('div', null, hasFilter ? 'Nenhum item encontrado com este filtro.' : 'Nenhuma camada nesta prancheta.'),
          hasFilter
            ? el(
                'button',
                {
                  type: 'button',
                  className: 'studio-btn',
                  style: { height: '28px', padding: '0 12px', fontSize: '11px' },
                  onClick: () => {
                    searchQuery = '';
                    quickFilter = 'all';
                    searchInput.value = '';
                    filterSelect.value = 'all';
                    searchClearBtn.style.display = 'none';
                    lastScrollTop = 0;
                    renderTree();
                  },
                },
                'Limpar filtro'
              )
            : null,
        ].filter(Boolean))
      );
      return;
    }

    const applySavedScroll = () => {
      const target = Math.max(0, lastScrollTop);
      isRestoringScroll = true;
      treeViewport.scrollTop = target;
      requestAnimationFrame(() => {
        isRestoringScroll = false;
      });
    };

    if (!useVirtual) {
      virtualState = null;
      const frag = document.createDocumentFragment();
      flatRows.forEach((entry) => frag.appendChild(renderTreeRow(entry, selectedIdSet)));
      treeViewport.replaceChildren(frag);
      if (isContextSwitch || lastScrollTop > 0) {
        applySavedScroll();
      }
      return;
    }

    // Persistent GPU-composited virtualizer for massive lists (>500 rows)
    const totalHeight = flatRows.length * rowHeight;
    let inner = virtualState?.inner;
    let win = virtualState?.win;
    if (!inner || !win || inner.parentNode !== treeViewport) {
      inner = el('div', { className: 'layers-virtual-inner' });
      win = el('div', { className: 'layers-virtual-window' });
      inner.appendChild(win);
      treeViewport.replaceChildren(inner);
    }
    inner.style.height = `${totalHeight}px`;

    virtualState = {
      flatRows,
      rowHeight,
      selectedIdSet,
      start: -1,
      end: -1,
      inner,
      win,
    };

    const viewH = Math.max(120, treeViewport.clientHeight || 300);
    const maxScroll = Math.max(0, totalHeight + 12 - viewH);
    lastScrollTop = Math.max(0, Math.min(maxScroll, lastScrollTop));
    if (Math.abs(treeViewport.scrollTop - lastScrollTop) > 1) {
      isRestoringScroll = true;
      treeViewport.scrollTop = lastScrollTop;
      requestAnimationFrame(() => {
        isRestoringScroll = false;
      });
    }
    paintVirtualSlice(true);
  }

  function renderBatchAndProps() {
    const doc = state.doc;
    if (!doc) return;

    // Multi-selection batch bar
    if (state.selectedIds.length >= 2) {
      batchBar.classList.remove('hidden');
      batchBar.innerHTML = '';
      batchBar.append(
        el('span', { className: 'font-mono-num', style: { fontSize: '11px', fontWeight: '700', color: 'var(--accent-bright)' } }, `${state.selectedIds.length} sel.`),
        el(
          'button',
          {
            className: 'studio-btn',
            onClick: () => {
              const res = groupObjects(doc, state.selectedIds);
              if (res.groupId) {
                callbacks.onCommitDoc(res.nextDoc, res.label);
                callbacks.onSelectIds([res.groupId]);
              }
            },
          },
          [icon('group', 13), 'Agrupar']
        ),
        el(
          'button',
          {
            className: 'studio-btn',
            onClick: () => {
              const res = createMaskGroup(doc, state.selectedIds, 'clip');
              if (res.groupId) {
                callbacks.onCommitDoc(res.nextDoc, res.label);
                callbacks.onSelectIds([res.groupId]);
              }
            },
          },
          [icon('mask', 13), 'Máscara']
        ),
        el(
          'button',
          {
            className: 'studio-btn',
            onClick: () => {
              const res = applyVisibilityPreset(doc, 'hideSelected', state.selectedIds, doc.activeLayerId);
              callbacks.onCommitDoc(res.nextDoc, res.label);
            },
          },
          icon('eyeOff', 13)
        ),
        el(
          'button',
          {
            className: 'studio-btn danger',
            onClick: () => {
              const next = deleteObjectsByIds(doc, state.selectedIds);
              selectionAnchorId = null;
              callbacks.onSelectIds([]);
              callbacks.onCommitDoc(next, 'Excluir seleção');
            },
          },
          icon('trash', 13)
        )
      );
    } else {
      batchBar.classList.add('hidden');
    }

    // Inline Properties Strip (selected objects OR active layer)
    propsStrip.innerHTML = '';
    const selectedObjs = state.selectedIds.map((id) => doc.objects[id]).filter(Boolean);
    const activeLayer = doc.layers.find((l) => l.id === doc.activeLayerId);

    if (selectedObjs.length > 0) {
      const opacities = new Set(selectedObjs.map((o) => Math.round((o.opacity ?? 1) * 100)));
      const blends = new Set(selectedObjs.map((o) => o.blendMode || 'normal'));
      const isMixedOp = opacities.size > 1;
      const isMixedBlend = blends.size > 1;
      const opVal = isMixedOp ? 100 : Array.from(opacities)[0];

      const opSpan = el('span', { className: 'font-mono-num layers-props-val' }, isMixedOp ? 'Misto' : `${opVal}%`);
      const opSlider = el('input', {
        type: 'range',
        min: '0',
        max: '100',
        value: opVal,
        className: 'layers-props-slider',
        'aria-label': 'Opacidade da seleção',
        onInput: (e) => { opSpan.textContent = `${e.target.value}%`; },
        onChange: (e) => {
          const next = cloneDeep(doc);
          const v = Number(e.target.value) / 100;
          state.selectedIds.forEach((id) => { if (next.objects[id]) next.objects[id].opacity = v; });
          callbacks.onCommitDoc(next, 'Ajustar opacidade');
        },
      });

      const blendSel = el(
        'select',
        {
          className: 'studio-input layers-mini-select',
          style: { width: '108px', flexShrink: '0' },
          title: 'Modo de mesclagem',
          onChange: (e) => {
            if (!e.target.value) return;
            const next = cloneDeep(doc);
            state.selectedIds.forEach((id) => { if (next.objects[id]) next.objects[id].blendMode = e.target.value; });
            callbacks.onCommitDoc(next, 'Modo de mesclagem');
          },
        },
        [
          isMixedBlend ? el('option', { value: '' }, 'Misto') : null,
          ...BLEND_MODES.map((b) => el('option', { value: b.id }, b.label.split(' ')[0])),
        ].filter(Boolean)
      );
      blendSel.value = isMixedBlend ? '' : Array.from(blends)[0];

      propsStrip.append(
        el('div', { className: 'layers-props-row' }, [
          el('span', { className: 'layers-props-label' }, 'Opac.'),
          opSlider,
          opSpan,
          blendSel,
        ])
      );

      // Single masked group controls
      const primary = selectedObjs.length === 1 ? selectedObjs[0] : null;
      if (primary?.kind === 'group' && (primary.hasClipMask || primary.hasOpacityMask)) {
        const maskRow = el('div', { className: 'layers-props-actions' });
        const maskChildId = primary.childIds?.[0];
        const contentChildIds = (primary.childIds || []).slice(1);
        if (maskChildId) {
          maskRow.appendChild(
            el('button', {
              type: 'button',
              className: 'studio-btn',
              onClick: () => callbacks.onSelectIds([maskChildId]),
            }, 'Editar Másc.')
          );
        }
        if (contentChildIds.length > 0) {
          maskRow.appendChild(
            el('button', {
              type: 'button',
              className: 'studio-btn',
              onClick: () => callbacks.onSelectIds(contentChildIds),
            }, 'Conteúdo')
          );
        }
        maskRow.append(
          el(
            'button',
            {
              type: 'button',
              className: 'studio-btn',
              onClick: () => {
                const res = swapMaskAndContent(doc, primary.id);
                callbacks.onCommitDoc(res.nextDoc, res.label);
              },
            },
            'Inverter Ordem'
          ),
          el(
            'button',
            {
              type: 'button',
              className: 'studio-btn outline',
              onClick: () => {
                const res = releaseMaskGroup(doc, primary.id);
                callbacks.onCommitDoc(res.nextDoc, res.label || 'Liberar máscara');
                callbacks.onSelectIds(res.selectedIds || []);
              },
            },
            'Liberar'
          )
        );
        if (primary.hasOpacityMask) {
          const cfg = primary.opacityMaskConfig || { inverted: false, intensity: 1, mode: 'luminance', feather: 0 };
          maskRow.appendChild(
            el('button', {
              type: 'button',
              className: 'studio-btn outline',
              title: 'Alternar entre modo Luminância e Alfa',
              onClick: () => {
                const next = cloneDeep(doc);
                const g = next.objects[primary.id];
                if (g) {
                  const nextMode = cfg.mode === 'alpha' ? 'luminance' : 'alpha';
                  g.opacityMaskConfig = { ...cfg, mode: nextMode };
                  callbacks.onCommitDoc(next, `Modo da máscara: ${nextMode === 'alpha' ? 'Alfa' : 'Luminância'}`);
                }
              },
            }, cfg.mode === 'alpha' ? 'Alfa' : 'Lum.')
          );
          maskRow.appendChild(
            el('label', { className: 'checkbox-row', style: { fontSize: '11px' } }, [
              el('input', {
                type: 'checkbox',
                checked: Boolean(cfg.inverted),
                onChange: (e) => {
                  const next = cloneDeep(doc);
                  const g = next.objects[primary.id];
                  if (g) {
                    g.opacityMaskConfig = { ...cfg, inverted: e.target.checked };
                    callbacks.onCommitDoc(next, 'Inverter máscara de opacidade');
                  }
                },
              }),
              'Inverter',
            ])
          );
        }
        propsStrip.appendChild(maskRow);
      }

      // Unlink symbol instance
      if (primary?.kind === 'symbolInstance' && doc.symbols?.[primary.symbolId]) {
        const sym = doc.symbols[primary.symbolId];
        propsStrip.appendChild(
          el(
            'button',
            {
              type: 'button',
              className: 'studio-btn outline',
              style: { width: '100%', padding: '5px 8px', fontSize: '11px', borderRadius: '6px' },
              onClick: () => {
                const next = cloneDeep(doc);
                const gid = createId('grp');
                const clonedChildren = [];
                sym.rootIds.forEach((rid) => {
                  const src = sym.objects[rid];
                  if (!src) return;
                  const nid = createId('obj');
                  const copy = cloneDeep(src);
                  copy.id = nid;
                  copy.parentId = gid;
                  copy.layerId = primary.layerId;
                  copy.artboardId = primary.artboardId;
                  copy.transform.x += primary.transform.x;
                  copy.transform.y += primary.transform.y;
                  next.objects[nid] = copy;
                  clonedChildren.push(nid);
                });
                next.objects[gid] = { ...cloneDeep(primary), id: gid, kind: 'group', name: `${sym.name} (Desvinculado)`, childIds: clonedChildren, expanded: true };
                delete next.objects[primary.id];
                next.layers.forEach((l) => { l.objectIds = l.objectIds.map((oid) => (oid === primary.id ? gid : oid)); });
                callbacks.onCommitDoc(next, 'Desvincular instância de símbolo');
                callbacks.onSelectIds([gid]);
              },
            },
            'Desvincular Instância de Símbolo'
          )
        );
      }
      return;
    }

    if (activeLayer) {
      const opPct = Math.round((activeLayer.opacity ?? 1) * 100);
      const opLbl = el('span', { className: 'font-mono-num layers-props-val' }, `${opPct}%`);
      const blendSel = el(
        'select',
        {
          className: 'studio-input layers-mini-select',
          style: { width: '102px', flexShrink: '0' },
          title: 'Modo de mesclagem da camada',
          onChange: (e) => {
            const next = cloneDeep(doc);
            const l = next.layers.find((x) => x.id === activeLayer.id);
            if (l) l.blendMode = e.target.value;
            callbacks.onCommitDoc(next, 'Mesclagem da camada');
          },
        },
        BLEND_MODES.map((b) => el('option', { value: b.id }, b.label.split(' ')[0]))
      );
      blendSel.value = activeLayer.blendMode || 'normal';

      const roleSel = el(
        'select',
        {
          className: 'studio-input layers-mini-select',
          style: { flex: '1', minWidth: '88px' },
          title: 'Tipo da camada',
          onChange: (e) => {
            const next = cloneDeep(doc);
            const l = next.layers.find((x) => x.id === activeLayer.id);
            if (l) l.layerRole = e.target.value;
            callbacks.onCommitDoc(next, 'Tipo de camada');
          },
        },
        LAYER_ROLES.map((r) => el('option', { value: r.id }, r.label))
      );
      roleSel.value = activeLayer.layerRole || 'normal';

      propsStrip.append(
        el('div', { className: 'layers-props-row' }, [
          el('span', { className: 'layers-props-label' }, 'Camada'),
          el('input', {
            type: 'range',
            min: '0',
            max: '100',
            value: opPct,
            className: 'layers-props-slider',
            'aria-label': 'Opacidade da camada ativa',
            onInput: (e) => { opLbl.textContent = `${e.target.value}%`; },
            onChange: (e) => {
              const next = cloneDeep(doc);
              const l = next.layers.find((x) => x.id === activeLayer.id);
              if (l) l.opacity = Number(e.target.value) / 100;
              callbacks.onCommitDoc(next, 'Opacidade da camada');
            },
          }),
          opLbl,
          blendSel,
        ]),
        el('div', { className: 'layers-props-actions' }, [
          roleSel,
          el(
            'button',
            {
              type: 'button',
              className: `studio-btn ${activeLayer.scope === 'global' ? 'active' : ''}`,
              title: 'Camada Global (visível em todas pranchetas)',
              onClick: () => {
                const next = cloneDeep(doc);
                const l = next.layers.find((x) => x.id === activeLayer.id);
                if (l) l.scope = l.scope === 'global' ? 'local' : 'global';
                callbacks.onCommitDoc(next, 'Escopo global da camada');
              },
            },
            [icon('globe', 12), activeLayer.scope === 'global' ? 'Global' : 'Local']
          ),
          el(
            'button',
            {
              type: 'button',
              className: `studio-btn ${activeLayer.printable !== false ? '' : 'danger'}`,
              title: 'Imprimível',
              onClick: () => {
                const next = cloneDeep(doc);
                const l = next.layers.find((x) => x.id === activeLayer.id);
                if (l) l.printable = l.printable === false;
                callbacks.onCommitDoc(next, 'Alternar impressão da camada');
              },
            },
            icon('printer', 12)
          ),
          el(
            'button',
            {
              type: 'button',
              className: `studio-btn ${activeLayer.exportable !== false ? '' : 'danger'}`,
              title: 'Exportável',
              onClick: () => {
                const next = cloneDeep(doc);
                const l = next.layers.find((x) => x.id === activeLayer.id);
                if (l) l.exportable = l.exportable === false;
                callbacks.onCommitDoc(next, 'Alternar exportação da camada');
              },
            },
            icon('download', 12)
          ),
        ])
      );
    }
  }

  return {
    el: root,
    update: (nextState) => {
      state = { ...state, ...nextState };
      if (!state.selectedIds || state.selectedIds.length === 0) {
        selectionAnchorId = null;
      } else if (!selectionAnchorId || !state.doc?.objects?.[selectionAnchorId]) {
        selectionAnchorId = state.selectedIds[state.selectedIds.length - 1] || null;
      }
      renderHeaderAndBanner();
      renderToolbar();
      renderTree();
      renderQuickActionsRow();
      renderBatchAndProps();
    },
  };
}
