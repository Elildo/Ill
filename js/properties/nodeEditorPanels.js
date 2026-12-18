import { el } from '../core/dom.js';
import { cloneDeep } from '../core/objectManager.js';
import { computePathStats, getObjectBBox } from '../geometry/math.js';
import {
  addVertexAtEndpoints,
  alignVerticesAdvanced,
  applyCornerStyle,
  bakeCornersToAnchors,
  cleanupRedundantVertices,
  connectEndpointsWithinPath,
  convertVerticesType,
  diagnosePath,
  distributeVerticesAdvanced,
  getSegmentMetrics,
  getSelectedCornerAnchorIds,
  getVertexContext,
  insertVertexAtWorldPoint,
  insertVertexOnSegment,
  insertVerticesAtIntersections,
  inspectPathCorners,
  invertVertexHandles,
  joinPathObjects,
  localToWorld,
  moveSegmentsWorld,
  normalizePathObjectWorld,
  openPathAtVertex,
  optimizePathAdvanced,
  parseSegKey,
  removeVertexHandles,
  removeVertices,
  resolveCornerIdSet,
  reverseSubpaths,
  revertCornersToOriginal,
  selectSegmentsByMode,
  selectVerticesByMode,
  separateSubpaths,
  setVertexHandleNumeric,
  splitPathAtSegment,
  splitPathAtVertex,
  togglePathClosedAtSelection,
  transformSegment,
  worldToLocal,
} from '../geometry/nodeEngine.js';
import { applySubpathsToObject, getSubpaths } from '../geometry/pathParser.js';
import { connectObjectsWithVertexSegments } from '../geometry/objectConnectNN.js';
import { NODE_MODES } from '../tools/toolManager.js';
import { icon } from '../ui/icons.js';

const UNIT_FACTORS = {
  px: 1,
  pt: 96 / 72,
  mm: 96 / 25.4,
  cm: 96 / 2.54,
};

function pxToUnit(px, unit) {
  const f = UNIT_FACTORS[unit] || 1;
  return Number((px / f).toFixed(unit === 'px' ? 2 : 3));
}

function unitToPx(val, unit) {
  const f = UNIT_FACTORS[unit] || 1;
  return Number(val) * f;
}

function commitEnter(inputEl) {
  inputEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') inputEl.blur();
  });
  return inputEl;
}

/**
 * Contextual Vertex & Segment Action Bar (Desktop top bar + Mobile thumb-zone strip)
 */
export function buildNodeContextBar(ctx) {
  const {
    doc,
    activeTool,
    nodeMode,
    removalMode,
    selectedIds,
    selectedVertexIds,
    selectedSegmentKeys,
    cornerMultiSelect = false,
    cornerRadius = 14,
    cornerStyle = 'round',
    isMobile,
    onSetNodeMode,
    onSetRemovalMode,
    onToggleCornerMultiSelect,
    onCornerRadiusChange,
    onCommitDoc,
    onSelectIds,
    onSelectVertices,
    onActiveVertexChange,
    onSelectSegments,
    onOpenSheet,
    onOpenSnapModal,
    onNotify,
  } = ctx;

  if (activeTool !== 'direct') return null;
  const primary = selectedIds.length === 1 ? doc.objects[selectedIds[0]] : null;
  const isPath = primary?.kind === 'path';

  const bar = el('div', {
    className: isMobile ? 'node-ctx-bar mobile-thumb' : 'node-ctx-bar desktop-top',
  });

  // 1. Primary Node Sub-Modes
  NODE_MODES.forEach((m) => {
    bar.appendChild(
      el(
        'button',
        {
          className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
          'data-active': String(nodeMode === m.id),
          title: m.label,
          onClick: () => onSetNodeMode(m.id),
        },
        [icon(m.icon, 15), el('span', {}, isMobile ? m.shortLabel : m.label)]
      )
    );
  });

  // Quick Removal Mode pill when removeVertex is active
  if (nodeMode === 'removeVertex') {
    const rSel = el(
      'select',
      {
        className: 'studio-input node-ctx-select',
        title: 'Modo de remoção',
        onChange: (e) => onSetRemovalMode(e.target.value),
      },
      [
        el('option', { value: 'connect' }, 'Rem: Conectar'),
        el('option', { value: 'smooth' }, 'Rem: Suavizar'),
        el('option', { value: 'preserve' }, 'Rem: Preservar'),
      ]
    );
    rSel.value = removalMode || 'connect';
    bar.appendChild(rSel);
  }

  bar.appendChild(el('span', { className: 'node-ctx-sep' }));

  // 2. Quick Actions when a path is selected
  if (isPath) {
    const runPathOp = (fn, label) => {
      const next = cloneDeep(doc);
      const target = next.objects[primary.id];
      if (!target) return;
      next.objects[primary.id] = fn(target);
      onCommitDoc(next, label);
    };

    bar.append(
      el(
        'button',
        {
          className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
          disabled: selectedVertexIds.length === 0,
          title: 'Converter em canto',
          onClick: () => runPathOp((p) => convertVerticesType(p, selectedVertexIds, 'corner'), 'Converter vértice em canto'),
        },
        [icon('nodeCorner', 15), el('span', {}, 'Canto')]
      ),
      el(
        'button',
        {
          className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
          disabled: selectedVertexIds.length === 0,
          title: 'Suavizar vértice',
          onClick: () => runPathOp((p) => convertVerticesType(p, selectedVertexIds, 'smooth'), 'Suavizar vértice'),
        },
        [icon('nodeSmooth', 15), el('span', {}, 'Suavizar')]
      ),
      el(
        'button',
        {
          className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
          disabled: selectedVertexIds.length === 0,
          title: 'Vértice simétrico',
          onClick: () => runPathOp((p) => convertVerticesType(p, selectedVertexIds, 'symmetric'), 'Vértice simétrico'),
        },
        [icon('nodeSymmetric', 15), el('span', {}, 'Simétrico')]
      ),
      el(
        'button',
        {
          className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
          disabled: selectedVertexIds.length < 2,
          title: 'Conectar extremidades selecionadas',
          onClick: () => {
            if (selectedVertexIds.length < 2) return;
            runPathOp((p) => connectEndpointsWithinPath(p, selectedVertexIds[0], selectedVertexIds[1]), 'Conectar caminhos');
          },
        },
        [icon('connectPaths', 15), el('span', {}, 'Conectar')]
      ),
      el(
        'button',
        {
          className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
          disabled: selectedVertexIds.length === 0 && selectedSegmentKeys.length === 0,
          title: 'Dividir caminho no vértice/segmento selecionado',
          onClick: () => {
            if (selectedVertexIds.length > 0) {
              runPathOp((p) => splitPathAtVertex(p, selectedVertexIds[0]), 'Dividir caminho no vértice');
            } else if (selectedSegmentKeys.length > 0) {
              const { subIdx, segIdx } = parseSegKey(selectedSegmentKeys[0]);
              runPathOp((p) => splitPathAtSegment(p, subIdx, segIdx, 0.5), 'Dividir caminho no segmento');
            }
          },
        },
        [icon('splitPath', 15), el('span', {}, 'Dividir')]
      ),
      el(
        'button',
        {
          className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
          title: 'Abrir ou fechar contorno atual (Shift+O)',
          onClick: () => {
            const next = cloneDeep(doc);
            const target = next.objects[primary.id];
            if (!target) return;
            const res = togglePathClosedAtSelection(target, selectedVertexIds);
            next.objects[primary.id] = res.obj;
            onCommitDoc(next, res.action === 'opened' ? 'Abrir caminho' : 'Fechar caminho');
          },
        },
        [icon('openPath', 15), el('span', {}, getSubpaths(primary)[0]?.closed ? 'Abrir' : 'Fechar')]
      )
    );

    // Multi-corner rounding & independent revert controls in context bar
    const allCorners = inspectPathCorners(primary);
    const selCornerSet = resolveCornerIdSet(primary, selectedVertexIds);
    const selectedCorners = allCorners.filter((c) => selCornerSet.has(c.cornerId));
    const roundedCorners = allCorners.filter((c) => c.isRounded);
    const selectedRounded = selectedCorners.filter((c) => c.isRounded);

    if (allCorners.length > 0 && (nodeMode === 'cornerRound' || selCornerSet.size > 0 || roundedCorners.length > 0)) {
      bar.appendChild(el('span', { className: 'node-ctx-sep' }));
      if (nodeMode === 'cornerRound') {
        bar.appendChild(
          el(
            'button',
            {
              className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
              'data-active': String(Boolean(cornerMultiSelect)),
              title: 'Selecionar múltiplos cantos tocando sequencialmente (ideal para touch)',
              onClick: () => onToggleCornerMultiSelect?.(),
            },
            [icon('select', 14), el('span', {}, cornerMultiSelect ? 'Multi: ON' : 'Multi')]
          )
        );
        bar.appendChild(
          el(
            'button',
            {
              className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
              title: 'Selecionar todos os cantos deste caminho',
              onClick: () => {
                const allAnchors = allCorners.flatMap((c) => c.anchorIds);
                onSelectVertices(allAnchors);
                if (allAnchors.length > 0) onActiveVertexChange?.(allAnchors[0]);
              },
            },
            [el('span', {}, `Todos (${allCorners.length})`)]
          )
        );
      }

      const radii = selectedCorners.map((c) => Math.round((c.radius || 0) * 10) / 10);
      const uniqueRadii = new Set(radii);
      const displayRad = uniqueRadii.size === 1 ? radii[0] : (selectedCorners.length === 0 ? cornerRadius : '');
      const radInput = el('input', {
        type: 'number',
        min: '0',
        step: '1',
        className: 'studio-input font-mono-num',
        style: { width: isMobile ? '62px' : '58px', height: isMobile ? '34px' : '28px', padding: '0 6px' },
        value: displayRad === '' ? '' : String(displayRad),
        placeholder: uniqueRadii.size > 1 ? 'Misto' : 'Raio',
        title: selectedCorners.length > 0
          ? `Raio simultâneo para ${selectedCorners.length} canto(s) selecionado(s)`
          : 'Raio simultâneo para todos os cantos',
      });
      const applyCtxCornerRadius = () => {
        const val = Math.max(0, Number(radInput.value));
        if (!Number.isFinite(val)) return;
        const targetIds = selectedCorners.length > 0 ? selectedCorners.map((c) => c.cornerId) : null;
        onCornerRadiusChange?.(val);
        const next = cloneDeep(doc);
        const target = next.objects[primary.id];
        if (!target) return;
        const updated = val < 0.5
          ? revertCornersToOriginal(target, targetIds)
          : applyCornerStyle(target, targetIds, { radius: val, style: cornerStyle || 'round' });
        next.objects[primary.id] = updated;
        onCommitDoc(
          next,
          val < 0.5
            ? 'Reverter cantos selecionados'
            : `Arredondar ${targetIds ? `${targetIds.length} canto(s)` : 'todos os cantos'} (${val}px)`
        );
        if (targetIds) {
          const nextSel = getSelectedCornerAnchorIds(updated, targetIds);
          onSelectVertices(nextSel);
          if (nextSel.length > 0) onActiveVertexChange?.(nextSel[0]);
        }
      };
      radInput.addEventListener('change', applyCtxCornerRadius);
      commitEnter(radInput);
      bar.appendChild(radInput);

      if (roundedCorners.length > 0) {
        const revertIds = selectedRounded.length > 0
          ? selectedRounded.map((c) => c.cornerId)
          : roundedCorners.map((c) => c.cornerId);
        bar.appendChild(
          el(
            'button',
            {
              className: `node-ctx-btn danger ${isMobile ? 'touch-target' : ''}`,
              title: selectedRounded.length > 0
                ? 'Reverter apenas os cantos arredondados selecionados para o vértice original'
                : 'Reverter todos os cantos arredondados deste objeto para o vértice original',
              onClick: () => {
                const next = cloneDeep(doc);
                const target = next.objects[primary.id];
                if (!target) return;
                const prevSel = new Set(selectedVertexIds);
                selectedRounded.forEach((c) => c.anchorIds.forEach((id) => prevSel.delete(id)));
                const updated = revertCornersToOriginal(target, revertIds);
                next.objects[primary.id] = updated;
                onCommitDoc(next, `Reverter ${revertIds.length} canto(s)`);
                if (selectedRounded.length > 0) {
                  revertIds.forEach((id) => prevSel.add(id));
                  const nextSel = Array.from(prevSel);
                  onSelectVertices(nextSel);
                  if (nextSel.length > 0) onActiveVertexChange?.(nextSel[0]);
                }
              },
            },
            [icon('undo', 14), el('span', {}, `Reverter (${revertIds.length})`)]
          )
        );
      }
    }

    if (selectedVertexIds.length > 0) {
      bar.appendChild(
        el(
          'button',
          {
            className: `node-ctx-btn danger ${isMobile ? 'touch-target' : ''}`,
            title: 'Remover vértices selecionados',
            onClick: () => {
              const next = cloneDeep(doc);
              const res = removeVertices(next.objects[primary.id], selectedVertexIds, removalMode || 'connect');
              if (res.removedCount > 0) {
                next.objects[primary.id] = res.obj;
                onCommitDoc(next, 'Remover vértices');
                onSelectVertices([]);
              } else {
                onNotify('Mínimo de vértices necessário no contorno.', 'warning');
              }
            },
          },
          [icon('trash', 14), el('span', {}, `Excluir (${selectedVertexIds.length})`)]
        )
      );
    }
  }

  bar.appendChild(el('span', { className: 'node-ctx-sep' }));

  // 3. Snap toggle + Align/Panel triggers
  bar.appendChild(
    el(
      'button',
      {
        className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
        'data-active': String(Boolean(doc.snap?.enabled)),
        title: 'Alternar Snap Magnético',
        onClick: () => {
          const next = cloneDeep(doc);
          next.snap.enabled = !next.snap.enabled;
          onCommitDoc(next, next.snap.enabled ? 'Ativar snap magnético' : 'Desativar snap magnético');
        },
      },
      [icon('magnet', 15), el('span', {}, 'Snap')]
    )
  );

  if (isMobile) {
    bar.append(
      el(
        'button',
        {
          className: 'node-ctx-btn touch-target',
          onClick: () => onOpenSheet('alinhamento'),
        },
        [icon('alignObjCenterX', 15), el('span', {}, 'Alinhar')]
      ),
      el(
        'button',
        {
          className: 'node-ctx-btn touch-target',
          onClick: () => onOpenSheet('snap'),
        },
        [icon('sliders', 15), el('span', {}, 'Config Snap')]
      ),
      el(
        'button',
        {
          className: 'node-ctx-btn touch-target',
          onClick: () => onOpenSheet('propriedades'),
        },
        [icon('wand', 15), el('span', {}, 'Painel Nós')]
      )
    );
  } else {
    bar.appendChild(
      el(
        'button',
        {
          className: 'node-ctx-btn',
          title: 'Configurar Snap Magnético',
          onClick: onOpenSnapModal,
        },
        [icon('sliders', 14), el('span', {}, 'Config Snap')]
      )
    );
  }

  return bar;
}

/**
 * Full Inspector Section for Path Geometry, Node Numeric Controls, Endpoints,
 * Segments, 16 Alignments + 8 Distributions, Corners, Diagnostics & Optimization.
 */
export function createNodeEditorSectionController(callbacks) {
  let subTab = 'nos'; // 'nos' | 'segm' | 'alinhar' | 'otim'
  let unit = 'px';
  let addPercent = 50;
  let addCoordX = 0;
  let addCoordY = 0;
  let endpointDist = 60;
  let endpointCoordX = 0;
  let endpointCoordY = 0;
  let alignAngle = 45;
  let alignExactVal = 0;
  let distSpacing = 0;
  let segDeltaX = 0;
  let segDeltaY = 0;
  let segTargetLen = 100;
  let segTargetAngle = 0;
  let segTargetSlope = 0;
  let segParallelDist = 24;
  let cornerStyle = 'round';
  let cornerRadius = 16;
  let cornerRadius2 = 8;
  let cornersOnly = false;
  let optSimplify = 2;
  let optSmooth = 25;
  let optStraighten = 2;
  let optRegularize = false;
  let optCleanZero = true;
  let optCleanDup = true;
  let optPreviewActive = false;

  function renderInto(container, state) {
    const {
      doc,
      primary,
      selectedVertexIds = [],
      activeVertexId = null,
      selectedSegmentKeys = [],
      nodeMode = 'selectVertex',
      removalMode = 'connect',
      endpointTarget = 'end',
      preserveTangent = true,
    } = state;

    if (!primary || primary.kind !== 'path') return;
    const subs = getSubpaths(primary);
    const totalVerts = subs.reduce((s, sp) => s + sp.anchors.length, 0);

    const applyOp = (fn, label) => {
      const next = cloneDeep(doc);
      const target = next.objects[primary.id];
      if (!target) return;
      next.objects[primary.id] = fn(target);
      optPreviewActive = false;
      callbacks.onOptPreview?.(null);
      callbacks.onCommitDoc(next, label);
    };

    container.appendChild(
      el('div', { className: 'panel-title' }, [
        'Editor Profissional de Nós',
        el(
          'span',
          { className: 'font-mono-num', style: { fontSize: '11px', fontWeight: '400', color: 'var(--text-secondary)' } },
          `${subs.length} sub · ${totalVerts} vtx · ${selectedVertexIds.length} sel`
        ),
      ])
    );

    // Sub-tab bar
    const tabs = [
      ['nos', 'Nós'],
      ['segm', 'Segm.'],
      ['alinhar', 'Alinhar'],
      ['otim', 'Cantos & Otim.'],
    ];
    const tabStrip = el(
      'div',
      { className: 'tab-strip', style: { padding: '2px 0', marginBottom: '4px' } },
      tabs.map(([id, label]) =>
        el(
          'button',
          {
            className: 'tab-btn',
            'data-active': String(subTab === id),
            style: { padding: '5px 7px', fontSize: '11px' },
            onClick: () => {
              subTab = id;
              callbacks.onRerender();
            },
          },
          label
        )
      )
    );
    container.appendChild(tabStrip);

    // =========================================================================
    // TAB 1: NÓS (Selection 15, Add, Add at Endpoints, Remove 3 modes, Numeric)
    // =========================================================================
    if (subTab === 'nos') {
      // Quick mode switcher
      const modeGrid = el('div', { className: 'grid-3' });
      NODE_MODES.slice(0, 6).forEach((m) => {
        modeGrid.appendChild(
          el(
            'button',
            {
              className: `studio-btn ${nodeMode === m.id ? 'active' : 'outline'}`,
              style: { fontSize: '11px', padding: '6px 4px' },
              onClick: () => callbacks.onSetNodeMode(m.id),
            },
            [icon(m.icon, 13), m.shortLabel]
          )
        );
      });
      container.appendChild(modeGrid);

      // Selection modes (15 modes)
      const selBox = el('div', { className: 'studio-card', style: { padding: '8px', display: 'flex', flexDirection: 'column', gap: '6px' } });
      selBox.appendChild(el('div', { style: { fontWeight: '700', fontSize: '11px' } }, 'Seleção de Vértices'));
      const selModeSelect = el(
        'select',
        {
          className: 'studio-input',
          onChange: (e) => {
            const m = e.target.value;
            if (!m) return;
            const nextIds = selectVerticesByMode(primary, selectedVertexIds, m, {
              activeVertexId,
              selectedSegmentKeys,
            });
            callbacks.onSelectVertices(nextIds);
            if (nextIds.length > 0) callbacks.onActiveVertexChange?.(nextIds[0]);
            e.target.value = '';
          },
        },
        [
          el('option', { value: '' }, 'Selecionar por critério...'),
          el('option', { value: 'all' }, 'Todos os vértices do objeto'),
          el('option', { value: 'subpath' }, 'Todos do subcaminho atual'),
          el('option', { value: 'adjacent' }, 'Expandir para adjacentes'),
          el('option', { value: 'consecutive' }, 'Vértices consecutivos (entre sel.)'),
          el('option', { value: 'alternating' }, 'Vértices alternados'),
          el('option', { value: 'invert' }, 'Inverter seleção'),
          el('option', { value: 'endpoints' }, 'Apenas extremidades'),
          el('option', { value: 'corners' }, 'Apenas vértices de canto'),
          el('option', { value: 'smooth' }, 'Apenas vértices suaves'),
          el('option', { value: 'coincident' }, 'Sobrepostos / coincidentes'),
          el('option', { value: 'bySegments' }, 'Pelos segmentos selecionados'),
          el('option', { value: 'none' }, 'Limpar seleção'),
        ]
      );
      selBox.appendChild(selModeSelect);
      container.appendChild(selBox);

      // Numeric Vertex & Handle Control
      const targetVtxId = activeVertexId || selectedVertexIds[0];
      const vCtx = targetVtxId ? getVertexContext(primary, targetVtxId) : null;
      if (vCtx) {
        const { anchor } = vCtx;
        const nBox = el('div', { className: 'studio-card', style: { padding: '8px', display: 'flex', flexDirection: 'column', gap: '8px' } });

        const unitSel = el(
          'select',
          {
            className: 'studio-input',
            style: { width: '64px', height: '26px', fontSize: '11px' },
            onChange: (e) => {
              unit = e.target.value;
              callbacks.onRerender();
            },
          },
          ['px', 'mm', 'cm', 'pt'].map((u) => el('option', { value: u }, u))
        );
        unitSel.value = unit;

        nBox.appendChild(
          el('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between' } }, [
            el('span', { style: { fontWeight: '700' } }, `Vértice #${vCtx.vtxIdx + 1} (${vCtx.isEndpoint ? 'Ponta' : anchor.type || 'corner'})`),
            unitSel,
          ])
        );

        nBox.appendChild(
          el('div', { className: 'grid-2' }, [
            el('label', { className: 'field-label' }, [
              `X (${unit})`,
              commitEnter(
                el('input', {
                  type: 'number',
                  step: unit === 'px' ? '1' : '0.1',
                  className: 'studio-input font-mono-num',
                  value: pxToUnit(vCtx.worldPos.x, unit),
                  onChange: (e) => {
                    const wx = unitToPx(e.target.value, unit);
                    applyOp((p) => {
                      const loc = worldToLocal(p, { x: wx, y: vCtx.worldPos.y });
                      const nextSubs = getSubpaths(p).map((sp, sIdx) =>
                        sIdx !== vCtx.subIdx
                          ? sp
                          : {
                              ...sp,
                              anchors: sp.anchors.map((a, i) => {
                                if (i !== vCtx.vtxIdx || a.locked) return a;
                                const dx = loc.x - a.x, dy = loc.y - a.y;
                                return {
                                  ...a,
                                  x: loc.x,
                                  y: loc.y,
                                  inHandle: a.inHandle ? { x: a.inHandle.x + dx, y: a.inHandle.y + dy } : null,
                                  outHandle: a.outHandle ? { x: a.outHandle.x + dx, y: a.outHandle.y + dy } : null,
                                };
                              }),
                            }
                      );
                      return normalizePathObjectWorld(applySubpathsToObject(p, nextSubs));
                    }, 'Mover vértice X (numérico)');
                  },
                })
              ),
            ]),
            el('label', { className: 'field-label' }, [
              `Y (${unit})`,
              commitEnter(
                el('input', {
                  type: 'number',
                  step: unit === 'px' ? '1' : '0.1',
                  className: 'studio-input font-mono-num',
                  value: pxToUnit(vCtx.worldPos.y, unit),
                  onChange: (e) => {
                    const wy = unitToPx(e.target.value, unit);
                    applyOp((p) => {
                      const loc = worldToLocal(p, { x: vCtx.worldPos.x, y: wy });
                      const nextSubs = getSubpaths(p).map((sp, sIdx) =>
                        sIdx !== vCtx.subIdx
                          ? sp
                          : {
                              ...sp,
                              anchors: sp.anchors.map((a, i) => {
                                if (i !== vCtx.vtxIdx || a.locked) return a;
                                const dx = loc.x - a.x, dy = loc.y - a.y;
                                return {
                                  ...a,
                                  x: loc.x,
                                  y: loc.y,
                                  inHandle: a.inHandle ? { x: a.inHandle.x + dx, y: a.inHandle.y + dy } : null,
                                  outHandle: a.outHandle ? { x: a.outHandle.x + dx, y: a.outHandle.y + dy } : null,
                                };
                              }),
                            }
                      );
                      return normalizePathObjectWorld(applySubpathsToObject(p, nextSubs));
                    }, 'Mover vértice Y (numérico)');
                  },
                })
              ),
            ]),
          ])
        );

        const typeSel = el(
          'select',
          {
            className: 'studio-input',
            onChange: (e) => applyOp((p) => convertVerticesType(p, selectedVertexIds.length ? selectedVertexIds : [anchor.id], e.target.value), 'Tipo de vértice'),
          },
          [
            el('option', { value: 'corner' }, 'Tipo: Canto (Reto)'),
            el('option', { value: 'smooth' }, 'Tipo: Suave (Contínuo G1)'),
            el('option', { value: 'symmetric' }, 'Tipo: Simétrico (C1)'),
            el('option', { value: 'cusp' }, 'Tipo: Cúspide (Alças Quebradas)'),
            el('option', { value: 'auto' }, 'Tipo: Automático'),
          ]
        );
        typeSel.value = anchor.type || 'corner';

        const constraintSel = el(
          'select',
          {
            className: 'studio-input',
            onChange: (e) =>
              applyOp((p) => {
                const nextSubs = getSubpaths(p).map((sp) => ({
                  ...sp,
                  anchors: sp.anchors.map((a) => (selectedVertexIds.includes(a.id) || a.id === anchor.id ? { ...a, constraint: e.target.value } : a)),
                }));
                return applySubpathsToObject(p, nextSubs);
              }, 'Restrição de movimento'),
          },
          [
            el('option', { value: 'free' }, 'Movimento: Livre'),
            el('option', { value: 'horizontal' }, 'Movimento: Apenas H'),
            el('option', { value: 'vertical' }, 'Movimento: Apenas V'),
          ]
        );
        constraintSel.value = anchor.constraint || 'free';

        nBox.appendChild(el('div', { className: 'grid-2' }, [typeSel, constraintSel]));

        nBox.appendChild(
          el('label', { className: 'checkbox-row' }, [
            el('input', {
              type: 'checkbox',
              checked: Boolean(anchor.locked),
              onChange: (e) =>
                applyOp((p) => {
                  const nextSubs = getSubpaths(p).map((sp) => ({
                    ...sp,
                    anchors: sp.anchors.map((a) => (selectedVertexIds.includes(a.id) || a.id === anchor.id ? { ...a, locked: e.target.checked } : a)),
                  }));
                  return applySubpathsToObject(p, nextSubs);
                }, e.target.checked ? 'Bloquear vértice' : 'Desbloquear vértice'),
            }),
            'Bloquear vértice(s)',
          ])
        );

        // Bezier Handles Numeric Controls
        nBox.appendChild(el('div', { style: { fontWeight: '600', fontSize: '11px', color: 'var(--text-secondary)' } }, 'Alças Bézier (Entrada / Saída)'));
        nBox.appendChild(
          el('div', { className: 'grid-4' }, [
            el('label', { className: 'field-label' }, [
              'Ent. Comp.',
              commitEnter(
                el('input', {
                  type: 'number',
                  min: '0',
                  className: 'studio-input font-mono-num',
                  value: pxToUnit(vCtx.inHandleLen, unit),
                  onChange: (e) =>
                    applyOp(
                      (p) => setVertexHandleNumeric(p, anchor.id, 'in', { length: unitToPx(e.target.value, unit), angleDeg: vCtx.inAngle }),
                      'Comprimento alça entrada'
                    ),
                })
              ),
            ]),
            el('label', { className: 'field-label' }, [
              'Ent. Âng.°',
              commitEnter(
                el('input', {
                  type: 'number',
                  className: 'studio-input font-mono-num',
                  value: Math.round(vCtx.inAngle),
                  onChange: (e) =>
                    applyOp(
                      (p) => setVertexHandleNumeric(p, anchor.id, 'in', { length: Math.max(12, vCtx.inHandleLen), angleDeg: Number(e.target.value) || 0 }),
                      'Ângulo alça entrada'
                    ),
                })
              ),
            ]),
            el('label', { className: 'field-label' }, [
              'Saí. Comp.',
              commitEnter(
                el('input', {
                  type: 'number',
                  min: '0',
                  className: 'studio-input font-mono-num',
                  value: pxToUnit(vCtx.outHandleLen, unit),
                  onChange: (e) =>
                    applyOp(
                      (p) => setVertexHandleNumeric(p, anchor.id, 'out', { length: unitToPx(e.target.value, unit), angleDeg: vCtx.outAngle }),
                      'Comprimento alça saída'
                    ),
                })
              ),
            ]),
            el('label', { className: 'field-label' }, [
              'Saí. Âng.°',
              commitEnter(
                el('input', {
                  type: 'number',
                  className: 'studio-input font-mono-num',
                  value: Math.round(vCtx.outAngle),
                  onChange: (e) =>
                    applyOp(
                      (p) => setVertexHandleNumeric(p, anchor.id, 'out', { length: Math.max(12, vCtx.outHandleLen), angleDeg: Number(e.target.value) || 0 }),
                      'Ângulo alça saída'
                    ),
                })
              ),
            ]),
          ])
        );

        nBox.appendChild(
          el('div', { className: 'grid-3' }, [
            el(
              'button',
              {
                className: 'studio-btn',
                style: { fontSize: '11px' },
                onClick: () => applyOp((p) => convertVerticesType(p, [anchor.id], anchor.type === 'cusp' ? 'smooth' : 'cusp'), 'Alternar continuidade'),
              },
              anchor.type === 'cusp' ? 'Restaurar Cont.' : 'Quebrar Alças'
            ),
            el(
              'button',
              {
                className: 'studio-btn',
                style: { fontSize: '11px' },
                onClick: () => applyOp((p) => invertVertexHandles(p, selectedVertexIds.length ? selectedVertexIds : [anchor.id]), 'Inverter alças'),
              },
              'Inverter Alças'
            ),
            el(
              'button',
              {
                className: 'studio-btn danger',
                style: { fontSize: '11px' },
                onClick: () => applyOp((p) => removeVertexHandles(p, selectedVertexIds.length ? selectedVertexIds : [anchor.id]), 'Remover alças'),
              },
              'Zerar Alças'
            ),
          ])
        );

        const contText = anchor.type === 'symmetric' ? 'C1 (Simétrica)' : anchor.type === 'smooth' || anchor.type === 'auto' ? 'G1 (Suave)' : 'Quebrada';
        nBox.appendChild(
          el('div', { className: 'grid-2 font-mono-num', style: { fontSize: '10px', color: 'var(--text-secondary)', paddingTop: '2px' } }, [
            el('span', {}, `Seg Ent: ${pxToUnit(vCtx.inSegLen, unit)}${unit}`),
            el('span', {}, `Seg Saí: ${pxToUnit(vCtx.outSegLen, unit)}${unit}`),
            el('span', {}, `Dist Ant: ${pxToUnit(vCtx.prevDist, unit)}${unit}`),
            el('span', {}, `Cont: ${contText}`),
          ])
        );

        container.appendChild(nBox);
      }

      // Add Vertices (Click, Midpoint, %, Coords, Intersections)
      const addBox = el('div', { className: 'studio-card', style: { padding: '8px', display: 'flex', flexDirection: 'column', gap: '6px' } });
      addBox.appendChild(
        el('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center' } }, [
          el('span', { style: { fontWeight: '700' } }, 'Adicionar Vértice'),
          el(
            'button',
            {
              className: `studio-btn ${nodeMode === 'addVertex' ? 'active' : 'primary'}`,
              style: { padding: '4px 8px', fontSize: '11px' },
              onClick: () => callbacks.onSetNodeMode(nodeMode === 'addVertex' ? 'selectVertex' : 'addVertex'),
            },
            'Adicionar vértice'
          ),
        ])
      );

      addBox.appendChild(
        el('div', { style: { display: 'flex', gap: '4px', alignItems: 'center' } }, [
          el('input', {
            type: 'number',
            min: '1',
            max: '99',
            className: 'studio-input font-mono-num',
            style: { width: '58px', height: '28px' },
            value: addPercent,
            title: 'Percentual (%) no segmento',
            onInput: (e) => { addPercent = Math.max(1, Math.min(99, Number(e.target.value) || 50)); },
          }),
          el(
            'button',
            {
              className: 'studio-btn',
              style: { flex: '1', fontSize: '11px' },
              onClick: () => {
                const seg = selectedSegmentKeys[0] ? parseSegKey(selectedSegmentKeys[0]) : { subIdx: 0, segIdx: 0 };
                applyOp((p) => {
                  const res = insertVertexOnSegment(p, seg.subIdx, seg.segIdx, addPercent / 100);
                  if (res.newVertexId) callbacks.onSelectVertices([res.newVertexId]);
                  return res.obj;
                }, `Adicionar vértice em ${addPercent}%`);
              },
            },
            '% do Seg.'
          ),
          el(
            'button',
            {
              className: 'studio-btn',
              style: { flex: '1', fontSize: '11px' },
              onClick: () => {
                const seg = selectedSegmentKeys[0] ? parseSegKey(selectedSegmentKeys[0]) : { subIdx: 0, segIdx: 0 };
                applyOp((p) => {
                  const res = insertVertexOnSegment(p, seg.subIdx, seg.segIdx, 0.5);
                  if (res.newVertexId) callbacks.onSelectVertices([res.newVertexId]);
                  return res.obj;
                }, 'Adicionar vértice no ponto médio');
              },
            },
            'Ponto Médio'
          ),
        ])
      );

      addBox.appendChild(
        el('div', { style: { display: 'flex', gap: '4px', alignItems: 'center' } }, [
          el('input', {
            type: 'number',
            placeholder: 'X',
            className: 'studio-input font-mono-num',
            style: { height: '28px' },
            value: addCoordX,
            onInput: (e) => { addCoordX = Number(e.target.value) || 0; },
          }),
          el('input', {
            type: 'number',
            placeholder: 'Y',
            className: 'studio-input font-mono-num',
            style: { height: '28px' },
            value: addCoordY,
            onInput: (e) => { addCoordY = Number(e.target.value) || 0; },
          }),
          el(
            'button',
            {
              className: 'studio-btn',
              style: { fontSize: '11px' },
              onClick: () =>
                applyOp((p) => {
                  const res = insertVertexAtWorldPoint(p, addCoordX, addCoordY, Infinity);
                  if (res.newVertexId) callbacks.onSelectVertices([res.newVertexId]);
                  return res.obj;
                }, 'Inserir vértice por coordenada'),
            },
            'Inserir XY'
          ),
        ])
      );

      addBox.appendChild(
        el('div', { className: 'grid-2' }, [
          el(
            'button',
            {
              className: 'studio-btn',
              style: { fontSize: '11px' },
              onClick: () => {
                const res = insertVerticesAtIntersections(primary, null);
                if (res.inserted === 0) {
                  callbacks.onNotify('Nenhuma auto-interseção encontrada.', 'info');
                  return;
                }
                applyOp(() => res.obj, `Inserir ${res.inserted} vértice(s) em interseções`);
              },
            },
            'Auto-interseções'
          ),
          el(
            'button',
            {
              className: 'studio-btn',
              style: { fontSize: '11px' },
              onClick: () => {
                let working = primary;
                let total = 0;
                Object.values(doc.objects).forEach((other) => {
                  if (other.id !== primary.id && other.visible && (other.kind === 'path' || other.kind === 'shape')) {
                    const res = insertVerticesAtIntersections(working, other);
                    working = res.obj;
                    total += res.inserted;
                  }
                });
                if (total === 0) {
                  callbacks.onNotify('Nenhuma interseção com outros objetos.', 'info');
                  return;
                }
                applyOp(() => working, `Inserir ${total} vértice(s) nas interseções`);
              },
            },
            'Inters. Objetos'
          ),
        ])
      );
      container.appendChild(addBox);

      // Special Mode: Adicionar vértice nas pontas
      const epBox = el('div', { className: 'studio-card', style: { padding: '8px', display: 'flex', flexDirection: 'column', gap: '6px', borderColor: nodeMode === 'addEndpoint' ? '#10B981' : 'var(--border-subtle)' } });
      const openSubs = subs.filter((sp) => !sp.closed);
      epBox.appendChild(
        el('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center' } }, [
          el('span', { style: { fontWeight: '700' } }, 'Adicionar vértice nas pontas'),
          el(
            'button',
            {
              className: `studio-btn ${nodeMode === 'addEndpoint' ? 'active' : 'outline'}`,
              style: { padding: '4px 8px', fontSize: '11px' },
              onClick: () => callbacks.onSetNodeMode(nodeMode === 'addEndpoint' ? 'selectVertex' : 'addEndpoint'),
            },
            nodeMode === 'addEndpoint' ? 'Ativo' : 'Ativar no Canvas'
          ),
        ])
      );

      if (openSubs.length === 0) {
        epBox.appendChild(el('span', { style: { fontSize: '11px', color: 'var(--text-muted)' } }, 'Caminho fechado. Abra um ponto para estender as pontas.'));
      } else {
        const epTargetSel = el(
          'select',
          {
            className: 'studio-input',
            onChange: (e) => callbacks.onSetEndpointTarget?.(e.target.value),
          },
          [
            el('option', { value: 'start' }, 'Antes do vértice inicial'),
            el('option', { value: 'end' }, 'Após o vértice final'),
            el('option', { value: 'both' }, 'Ambas as extremidades'),
          ]
        );
        epTargetSel.value = endpointTarget;

        epBox.append(
          el('div', { className: 'grid-2' }, [
            epTargetSel,
            el('input', {
              type: 'number',
              min: '4',
              className: 'studio-input font-mono-num',
              value: endpointDist,
              title: 'Distância da extensão (px)',
              onInput: (e) => { endpointDist = Math.max(4, Number(e.target.value) || 40); },
            }),
          ]),
          el('label', { className: 'checkbox-row', style: { fontSize: '11px' } }, [
            el('input', {
              type: 'checkbox',
              checked: preserveTangent,
              onChange: (e) => callbacks.onSetPreserveTangent?.(e.target.checked),
            }),
            'Preservar direção / tangente da curva',
          ]),
          el('div', { className: 'grid-3' }, [
            el('input', {
              type: 'number',
              placeholder: 'X exato',
              className: 'studio-input font-mono-num',
              style: { height: '28px' },
              value: endpointCoordX,
              onInput: (e) => { endpointCoordX = Number(e.target.value) || 0; },
            }),
            el('input', {
              type: 'number',
              placeholder: 'Y exato',
              className: 'studio-input font-mono-num',
              style: { height: '28px' },
              value: endpointCoordY,
              onInput: (e) => { endpointCoordY = Number(e.target.value) || 0; },
            }),
            el(
              'button',
              {
                className: 'studio-btn',
                style: { fontSize: '11px' },
                onClick: () =>
                  applyOp((p) => {
                    const res = addVertexAtEndpoints(p, {
                      end: endpointTarget === 'both' ? 'end' : endpointTarget,
                      targetWorld: { x: endpointCoordX, y: endpointCoordY },
                      preserveTangent,
                    });
                    if (res.addedIds.length > 0) callbacks.onSelectVertices(res.addedIds);
                    return res.obj;
                  }, 'Adicionar vértice na ponta (XY)'),
              },
              'Por XY'
            ),
          ]),
          el(
            'button',
            {
              className: 'studio-btn primary',
              style: { width: '100%' },
              onClick: () =>
                applyOp((p) => {
                  const res = addVertexAtEndpoints(p, {
                    end: endpointTarget,
                    distance: endpointDist,
                    preserveTangent,
                  });
                  if (res.addedIds.length > 0) callbacks.onSelectVertices(res.addedIds);
                  return res.obj;
                }, 'Estender extremidade(s)'),
            },
            [icon('nodeEndpoint', 14), 'Estender Ponta(s) (+1)']
          )
        );
      }
      container.appendChild(epBox);

      // Remove Vertices & Cleanup
      const remBox = el('div', { className: 'studio-card', style: { padding: '8px', display: 'flex', flexDirection: 'column', gap: '6px' } });
      remBox.appendChild(el('div', { style: { fontWeight: '700' } }, 'Remover Vértices e Limpeza'));
      const remModeSel = el(
        'select',
        {
          className: 'studio-input',
          onChange: (e) => callbacks.onSetRemovalMode(e.target.value),
        },
        [
          el('option', { value: 'connect' }, 'Modo 1: Conectar vizinhos diretamente'),
          el('option', { value: 'smooth' }, 'Modo 2: Suavizar curva resultante'),
          el('option', { value: 'preserve' }, 'Modo 3: Preservar forma aproximada'),
        ]
      );
      remModeSel.value = removalMode;
      remBox.append(
        remModeSel,
        el('div', { className: 'grid-2' }, [
          el(
            'button',
            {
              className: 'studio-btn danger',
              disabled: selectedVertexIds.length === 0,
              onClick: () => {
                applyOp((p) => removeVertices(p, selectedVertexIds, removalMode).obj, 'Remover vértices selecionados');
                callbacks.onSelectVertices([]);
              },
            },
            `Remover Sel. (${selectedVertexIds.length})`
          ),
          el(
            'button',
            {
              className: 'studio-btn',
              onClick: () => {
                const res = cleanupRedundantVertices(primary, { minDistance: 3, collinearTol: 0.75, removeDuplicates: true });
                if (res.removed === 0) {
                  callbacks.onNotify('Nenhum vértice redundante encontrado.', 'info');
                  return;
                }
                applyOp(() => res.obj, `Limpar ${res.removed} vértice(s) redundantes`);
              },
            },
            'Limpar Redundantes'
          ),
        ])
      );
      container.appendChild(remBox);
    }

    // =========================================================================
    // TAB 2: SEGMENTOS
    // =========================================================================
    if (subTab === 'segm') {
      const sSelBox = el('div', { className: 'studio-card', style: { padding: '8px', display: 'flex', flexDirection: 'column', gap: '6px' } });
      sSelBox.appendChild(el('div', { style: { fontWeight: '700' } }, `Seleção de Segmentos (${selectedSegmentKeys.length})`));
      const segModeSel = el(
        'select',
        {
          className: 'studio-input',
          onChange: (e) => {
            if (!e.target.value) return;
            const nextKeys = selectSegmentsByMode(primary, selectedSegmentKeys, e.target.value, selectedVertexIds);
            callbacks.onSelectSegments?.(nextKeys);
            e.target.value = '';
          },
        },
        [
          el('option', { value: '' }, 'Selecionar segmentos...'),
          el('option', { value: 'all' }, 'Todos os segmentos'),
          el('option', { value: 'straight' }, 'Apenas segmentos retos'),
          el('option', { value: 'curved' }, 'Apenas segmentos curvos'),
          el('option', { value: 'adjacentToVertices' }, 'Adjacentes aos vértices selecionados'),
          el('option', { value: 'consecutive' }, 'Segmentos consecutivos'),
          el('option', { value: 'invert' }, 'Inverter seleção'),
          el('option', { value: 'none' }, 'Limpar seleção'),
        ]
      );
      sSelBox.append(
        segModeSel,
        el(
          'button',
          {
            className: 'studio-btn',
            onClick: () => callbacks.onSelectVertices(selectVerticesByMode(primary, selectedVertexIds, 'bySegments', { selectedSegmentKeys })),
          },
          'Selecionar vértices dos segmentos'
        )
      );
      container.appendChild(sSelBox);

      const activeSegKey = selectedSegmentKeys[0] || '0:0';
      const metrics = getSegmentMetrics(primary, activeSegKey);
      if (metrics) {
        segTargetLen = Math.round(metrics.length * 10) / 10;
        segTargetAngle = Math.round(metrics.angleDeg * 10) / 10;
        segTargetSlope = isFinite(metrics.slope) ? Number(metrics.slope.toFixed(2)) : 999;

        const mBox = el('div', { className: 'studio-card', style: { padding: '8px', display: 'flex', flexDirection: 'column', gap: '8px' } });
        mBox.appendChild(el('div', { style: { fontWeight: '700' } }, `Segmento ${activeSegKey} (${metrics.isCurved ? 'Curva' : 'Reta'})`));
        mBox.appendChild(
          el('div', { className: 'grid-2 font-mono-num', style: { fontSize: '11px', color: 'var(--text-secondary)' } }, [
            el('span', {}, `Comp: ${metrics.length.toFixed(1)} px`),
            el('span', {}, `Âng: ${metrics.angleDeg.toFixed(1)}°`),
            el('span', {}, `ΔX: ${metrics.dx.toFixed(1)}`),
            el('span', {}, `ΔY: ${metrics.dy.toFixed(1)}`),
          ])
        );

        mBox.appendChild(
          el('div', { style: { display: 'flex', gap: '4px', alignItems: 'center' } }, [
            el('input', { type: 'number', className: 'studio-input font-mono-num', style: { height: '28px' }, value: segDeltaX, placeholder: 'ΔX', onInput: (e) => { segDeltaX = Number(e.target.value) || 0; } }),
            el('input', { type: 'number', className: 'studio-input font-mono-num', style: { height: '28px' }, value: segDeltaY, placeholder: 'ΔY', onInput: (e) => { segDeltaY = Number(e.target.value) || 0; } }),
            el('button', {
              className: 'studio-btn',
              onClick: () => applyOp((p) => normalizePathObjectWorld(moveSegmentsWorld(p, selectedSegmentKeys.length ? selectedSegmentKeys : [activeSegKey], segDeltaX, segDeltaY)), 'Mover segmento'),
            }, 'Mover Δ'),
          ])
        );

        mBox.appendChild(
          el('div', { style: { display: 'flex', gap: '4px', alignItems: 'center' } }, [
            el('input', { type: 'number', min: '2', className: 'studio-input font-mono-num', style: { height: '28px' }, value: segTargetLen, onInput: (e) => { segTargetLen = Number(e.target.value) || 20; } }),
            el('button', { className: 'studio-btn', onClick: () => applyOp((p) => transformSegment(p, activeSegKey, 'setLength', { length: segTargetLen }), 'Definir comprimento') }, 'Comp.'),
            el('button', { className: 'studio-btn', onClick: () => applyOp((p) => transformSegment(p, activeSegKey, 'extend', { delta: 20 }), 'Estender segmento') }, '+20'),
            el('button', { className: 'studio-btn', onClick: () => applyOp((p) => transformSegment(p, activeSegKey, 'shorten', { delta: 20 }), 'Encurtar segmento') }, '-20'),
          ])
        );

        mBox.appendChild(
          el('div', { style: { display: 'flex', gap: '4px', alignItems: 'center' } }, [
            el('input', { type: 'number', className: 'studio-input font-mono-num', style: { height: '28px' }, value: segTargetAngle, onInput: (e) => { segTargetAngle = Number(e.target.value) || 0; } }),
            el('button', { className: 'studio-btn', onClick: () => applyOp((p) => transformSegment(p, activeSegKey, 'setAngle', { angleDeg: segTargetAngle }), 'Definir ângulo') }, 'Âng.°'),
            el('button', { className: 'studio-btn', onClick: () => applyOp((p) => transformSegment(p, activeSegKey, 'rotate', { deltaDeg: 15 }), 'Rotacionar +15°') }, '+15°'),
            el('button', { className: 'studio-btn', onClick: () => applyOp((p) => transformSegment(p, activeSegKey, 'setSlope', { slope: segTargetSlope }), 'Inclinação') }, 'Incl.'),
          ])
        );

        mBox.appendChild(
          el('div', { className: 'grid-3' }, [
            el('button', { className: 'studio-btn', onClick: () => applyOp((p) => transformSegment(p, activeSegKey, 'toggleCurve'), 'Alternar reta/curva') }, 'Reta ↔ Curva'),
            el('button', { className: 'studio-btn', onClick: () => applyOp((p) => transformSegment(p, activeSegKey, 'mirror', { axis: 'chord' }), 'Espelhar curva') }, 'Esp. Curva'),
            el('button', { className: 'studio-btn', onClick: () => applyOp((p) => transformSegment(p, activeSegKey, 'joinNext'), 'Unir segmentos') }, 'Unir Próx.'),
          ])
        );

        mBox.appendChild(
          el('div', { className: 'grid-3' }, [
            el('button', { className: 'studio-btn', onClick: () => applyOp((p) => transformSegment(p, activeSegKey, 'parallel', { distance: segParallelDist }), 'Criar segmento paralelo') }, 'Paralelo'),
            el('button', { className: 'studio-btn', onClick: () => applyOp((p) => transformSegment(p, activeSegKey, 'perpendicular', { length: 60 }), 'Criar perpendicular') }, 'Perpend.'),
            el('button', { className: 'studio-btn', onClick: () => applyOp((p) => splitPathAtSegment(p, metrics.subIdx, metrics.segIdx, 0.5), 'Dividir no segmento') }, 'Dividir'),
          ])
        );

        container.appendChild(mBox);
      }

      container.appendChild(
        el('div', { className: 'grid-2' }, [
          el('button', { className: 'studio-btn', onClick: () => applyOp((p) => reverseSubpaths(p), 'Inverter direção do caminho') }, 'Inverter Direção'),
          el(
            'button',
            {
              className: 'studio-btn',
              onClick: () =>
                applyOp((p) => {
                  const nextSubs = getSubpaths(p).map((sp, i) => (i === 0 ? { ...sp, closed: !sp.closed } : sp));
                  return applySubpathsToObject(p, nextSubs);
                }, subs[0]?.closed ? 'Abrir caminho' : 'Fechar caminho'),
            },
            subs[0]?.closed ? 'Abrir Caminho' : 'Fechar Caminho'
          ),
        ])
      );
    }

    // =========================================================================
    // TAB 3: ALINHAMENTO & DISTRIBUIÇÃO (16 + 8)
    // =========================================================================
    if (subTab === 'alinhar') {
      const aBox = el('div', { className: 'studio-card', style: { padding: '8px', display: 'flex', flexDirection: 'column', gap: '8px' } });
      aBox.appendChild(el('div', { style: { fontWeight: '700' } }, 'Alinhamento de Vértices (16 modos)'));
      const runAlign = (mode, opts = {}) =>
        applyOp((p) => alignVerticesAdvanced(p, selectedVertexIds, mode, { activeVertexId, ...opts }), `Alinhar vértices (${mode})`);

      aBox.appendChild(
        el('div', { className: 'grid-3' }, [
          el('button', { className: 'studio-btn', onClick: () => runAlign('left') }, 'Esquerda'),
          el('button', { className: 'studio-btn', onClick: () => runAlign('centerX') }, 'Centro H'),
          el('button', { className: 'studio-btn', onClick: () => runAlign('right') }, 'Direita'),
          el('button', { className: 'studio-btn', onClick: () => runAlign('top') }, 'Topo'),
          el('button', { className: 'studio-btn', onClick: () => runAlign('centerY') }, 'Centro V'),
          el('button', { className: 'studio-btn', onClick: () => runAlign('bottom') }, 'Base'),
          el('button', { className: 'studio-btn', onClick: () => runAlign('firstSelected', { axis: 'x' }) }, '1º Sel (X)'),
          el('button', { className: 'studio-btn', onClick: () => runAlign('lastSelected', { axis: 'x' }) }, 'Últ. Sel (X)'),
          el('button', { className: 'studio-btn', onClick: () => runAlign('activeVertex', { axis: 'y' }) }, 'Ativo (Y)'),
          el('button', { className: 'studio-btn', onClick: () => runAlign('outermost', { axis: 'x' }) }, 'Extremo'),
          el('button', { className: 'studio-btn', onClick: () => runAlign('average', { axis: 'x' }) }, 'Média X'),
          el('button', { className: 'studio-btn', onClick: () => runAlign('average', { axis: 'y' }) }, 'Média Y'),
        ])
      );

      aBox.appendChild(
        el('div', { style: { display: 'flex', gap: '4px', alignItems: 'center' } }, [
          el('input', { type: 'number', className: 'studio-input font-mono-num', style: { height: '28px' }, value: alignExactVal, placeholder: 'Valor', onInput: (e) => { alignExactVal = Number(e.target.value) || 0; } }),
          el('button', { className: 'studio-btn', onClick: () => runAlign('exactX', { x: alignExactVal }) }, 'X Exato'),
          el('button', { className: 'studio-btn', onClick: () => runAlign('exactY', { y: alignExactVal }) }, 'Y Exato'),
        ])
      );

      aBox.appendChild(
        el('div', { style: { display: 'flex', gap: '4px', alignItems: 'center' } }, [
          el('input', { type: 'number', className: 'studio-input font-mono-num', style: { width: '64px', height: '28px' }, value: alignAngle, onInput: (e) => { alignAngle = Number(e.target.value) || 0; } }),
          el('button', { className: 'studio-btn', style: { flex: '1' }, onClick: () => runAlign('angledLine', { angleDeg: alignAngle }) }, 'Linha Inclinada (°)'),
        ])
      );

      aBox.appendChild(
        el('div', { className: 'grid-2' }, [
          el(
            'button',
            {
              className: 'studio-btn',
              disabled: (doc.guides || []).length === 0,
              onClick: () => {
                if (doc.guides?.length > 0) runAlign('toGuide', { guide: doc.guides[0] });
              },
            },
            'À Guia Ativa'
          ),
          el(
            'button',
            {
              className: 'studio-btn',
              onClick: () => {
                const other = Object.values(doc.objects).find((o) => o.id !== primary.id && o.visible);
                if (other) runAlign('toObject', { targetBBox: getObjectBBox(other), axis: 'x' });
                else callbacks.onNotify('Crie outro objeto de referência para alinhar.', 'info');
              },
            },
            'A Outro Objeto'
          ),
        ])
      );
      container.appendChild(aBox);

      const dBox = el('div', { className: 'studio-card', style: { padding: '8px', display: 'flex', flexDirection: 'column', gap: '8px' } });
      dBox.appendChild(el('div', { style: { fontWeight: '700' } }, 'Distribuição de Vértices (8 modos)'));
      dBox.appendChild(
        el('label', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' } }, [
          el('span', { style: { fontSize: '11px', color: 'var(--text-secondary)' } }, 'Espaço fixo (0 = auto):'),
          el('input', { type: 'number', min: '0', className: 'studio-input font-mono-num', style: { width: '76px', height: '28px' }, value: distSpacing, onInput: (e) => { distSpacing = Math.max(0, Number(e.target.value) || 0); } }),
        ])
      );
      const runDist = (mode) =>
        applyOp((p) => distributeVerticesAdvanced(p, selectedVertexIds, mode, { spacing: distSpacing }), `Distribuir vértices (${mode})`);

      dBox.appendChild(
        el('div', { className: 'grid-2' }, [
          el('button', { className: 'studio-btn', onClick: () => runDist('horizontal') }, 'Horizontal'),
          el('button', { className: 'studio-btn', onClick: () => runDist('vertical') }, 'Vertical'),
          el('button', { className: 'studio-btn', onClick: () => runDist('uniformSpacing') }, 'Espaço Uniforme'),
          el('button', { className: 'studio-btn', onClick: () => runDist('centerDistance') }, 'Dist. Centros'),
          el('button', { className: 'studio-btn', onClick: () => runDist('endpointDistance') }, 'Entre Pontas'),
          el('button', { className: 'studio-btn', onClick: () => runDist('alongLine') }, 'Ao Longo Linha'),
          el('button', { className: 'studio-btn', onClick: () => runDist('alongCurve') }, 'Ao Longo Curva'),
          el('button', { className: 'studio-btn', onClick: () => runDist('alongSegment') }, 'Ao Longo Segm.'),
        ])
      );
      container.appendChild(dBox);
    }

    // =========================================================================
    // TAB 4: CANTOS, CONEXÃO, DIAGNÓSTICO & OTIMIZAÇÃO
    // =========================================================================
    if (subTab === 'otim') {
      // Corners
      const allCorners = inspectPathCorners(primary);
      const selCornerSet = resolveCornerIdSet(primary, selectedVertexIds);
      const selCorners = allCorners.filter((c) => selCornerSet.has(c.cornerId));
      const roundedCorners = allCorners.filter((c) => c.isRounded);
      const selRounded = selCorners.filter((c) => c.isRounded);
      const selRadii = new Set(selCorners.map((c) => Math.round((c.radius || 0) * 10) / 10));
      const syncedRadVal = selRadii.size === 1 ? Array.from(selRadii)[0] : cornerRadius;

      const cBox = el('div', { className: 'studio-card', style: { padding: '8px', display: 'flex', flexDirection: 'column', gap: '6px' } });
      cBox.appendChild(
        el('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '6px' } }, [
          el('span', { style: { fontWeight: '700' } }, 'Arredondamento de Cantos'),
          el('span', { className: 'font-mono-num', style: { fontSize: '10px', color: 'var(--text-secondary)' } }, `${selCorners.length} sel · ${roundedCorners.length}/${allCorners.length} arred.`),
        ])
      );
      const cStyleSel = el(
        'select',
        {
          className: 'studio-input',
          onChange: (e) => {
            cornerStyle = e.target.value;
            callbacks.onCornerStyleChange?.(cornerStyle);
            callbacks.onRerender();
          },
        },
        [
          el('option', { value: 'round' }, 'Arco circular exato'),
          el('option', { value: 'chamfer' }, 'Chanfro reto'),
          el('option', { value: 'concave' }, 'Canto côncavo'),
          el('option', { value: 'convex' }, 'Canto convexo'),
          el('option', { value: 'asymmetric' }, 'Canto assimétrico'),
        ]
      );
      cStyleSel.value = cornerStyle;
      cBox.append(
        cStyleSel,
        el('div', { className: cornerStyle === 'asymmetric' ? 'grid-3' : 'grid-2' }, [
          el('input', {
            type: 'number',
            min: '0',
            className: 'studio-input font-mono-num',
            value: syncedRadVal,
            placeholder: selRadii.size > 1 ? 'Misto' : 'Raio',
            title: 'Raio 1 (px)',
            onInput: (e) => {
              cornerRadius = Math.max(0, Number(e.target.value) || 0);
            },
          }),
          cornerStyle === 'asymmetric'
            ? el('input', { type: 'number', min: '0', className: 'studio-input font-mono-num', value: cornerRadius2, title: 'Raio 2', onInput: (e) => { cornerRadius2 = Math.max(0, Number(e.target.value) || 0); } })
            : null,
          el(
            'button',
            {
              className: 'studio-btn primary',
              onClick: () => {
                const targetIds = selCorners.length > 0 ? selCorners.map((c) => c.cornerId) : null;
                applyOp((p) => {
                  const updated = cornerRadius < 0.5
                    ? revertCornersToOriginal(p, targetIds)
                    : applyCornerStyle(p, targetIds, { radius: cornerRadius, radius2: cornerRadius2, style: cornerStyle, cornersOnly });
                  if (targetIds) {
                    const nextSel = getSelectedCornerAnchorIds(updated, targetIds);
                    window.setTimeout(() => callbacks.onSelectVertices?.(nextSel), 0);
                  }
                  return updated;
                }, `Aplicar canto (${cornerStyle})`);
              },
            },
            selCorners.length > 0 ? `Aplicar (${selCorners.length})` : 'Aplicar Todos'
          ),
        ]),
        el('div', { className: 'grid-2' }, [
          el(
            'button',
            {
              className: 'studio-btn',
              disabled: selRounded.length === 0,
              onClick: () => {
                const revertIds = selRounded.map((c) => c.cornerId);
                applyOp((p) => {
                  const updated = revertCornersToOriginal(p, revertIds);
                  window.setTimeout(() => callbacks.onSelectVertices?.(revertIds), 0);
                  return updated;
                }, `Reverter ${revertIds.length} canto(s)`);
              },
            },
            `Reverter Sel. (${selRounded.length})`
          ),
          el(
            'button',
            {
              className: 'studio-btn',
              disabled: roundedCorners.length === 0,
              onClick: () => applyOp((p) => revertCornersToOriginal(p, null), 'Reverter todos os cantos'),
            },
            `Reverter Todos (${roundedCorners.length})`
          ),
        ]),
        el(
          'button',
          {
            className: 'studio-btn',
            disabled: roundedCorners.length === 0,
            title: 'Expandir cantos paramétricos em vértices e alças Bézier editáveis manualmente',
            onClick: () => {
              const bakeIds = selRounded.length > 0 ? selRounded.map((c) => c.cornerId) : null;
              applyOp((p) => {
                const updated = bakeCornersToAnchors(p, bakeIds);
                window.setTimeout(() => callbacks.onSelectVertices?.([]), 0);
                return updated;
              }, 'Converter cantos em nós Bézier');
            },
          },
          selRounded.length > 0 ? `Converter em nós (${selRounded.length})` : 'Converter cantos em nós'
        ),
        el('label', { className: 'checkbox-row', style: { fontSize: '11px' } }, [
          el('input', { type: 'checkbox', checked: cornersOnly, onChange: (e) => { cornersOnly = e.target.checked; } }),
          'Apenas vértices de canto',
        ])
      );
      container.appendChild(cBox);

      // Connect / Join / Split
      const jBox = el('div', { className: 'studio-card', style: { padding: '8px', display: 'flex', flexDirection: 'column', gap: '6px' } });
      jBox.appendChild(el('div', { style: { fontWeight: '700' } }, 'Conexão e Divisão de Caminhos'));
      jBox.appendChild(
        el('div', { className: 'grid-2' }, [
          el('button', {
            className: 'studio-btn',
            disabled: selectedVertexIds.length < 2,
            onClick: () => applyOp((p) => connectEndpointsWithinPath(p, selectedVertexIds[0], selectedVertexIds[1]), 'Conectar extremidades'),
          }, 'Conectar Pontas'),
          el('button', {
            className: 'studio-btn',
            disabled: selectedVertexIds.length === 0,
            onClick: () => applyOp((p) => openPathAtVertex(p, selectedVertexIds[0]), 'Abrir caminho no vértice'),
          }, 'Abrir no Vértice'),
          el('button', {
            className: 'studio-btn',
            onClick: () => {
              const other = Object.values(doc.objects).find((o) => o.id !== primary.id && o.kind === 'path' && o.visible);
              if (!other) {
                callbacks.onNotify('Nenhum outro caminho para unir.', 'info');
                return;
              }
              const joined = joinPathObjects(primary, other, { alignEndpoints: false });
              const next = cloneDeep(doc);
              next.objects[primary.id] = { ...joined, id: primary.id };
              delete next.objects[other.id];
              next.layers.forEach((l) => { l.objectIds = l.objectIds.filter((id) => id !== other.id); });
              callbacks.onCommitDoc(next, 'Unir caminhos');
            },
          }, 'Unir Caminhos'),
          el('button', {
            className: 'studio-btn',
            disabled: subs.length <= 1,
            onClick: () => {
              const parts = separateSubpaths(primary);
              if (parts.length <= 1) return;
              const next = cloneDeep(doc);
              delete next.objects[primary.id];
              const layer = next.layers.find((l) => l.id === primary.layerId) ?? next.layers[0];
              if (layer) layer.objectIds = layer.objectIds.filter((id) => id !== primary.id);
              const created = [];
              parts.forEach((pt) => {
                next.objects[pt.id] = pt;
                if (layer) layer.objectIds.push(pt.id);
                created.push(pt.id);
              });
              callbacks.onSelectIds(created);
              callbacks.onCommitDoc(next, 'Separar subcaminhos');
            },
          }, `Separar Sub (${subs.length})`),
        ])
      );
      const runNeighborConnect = (mode, label) => {
        const pBox = getObjectBBox(primary);
        let nearest = null;
        let bestDist = Infinity;
        Object.values(doc.objects).forEach((o) => {
          if (!o || o.id === primary.id || !o.visible) return;
          if (o.kind !== 'shape' && o.kind !== 'path') return;
          const b = getObjectBBox(o);
          const d = Math.hypot(b.cx - pBox.cx, b.cy - pBox.cy);
          if (d < bestDist) {
            bestDist = d;
            nearest = o;
          }
        });
        if (!nearest) {
          callbacks.onNotify('Nenhum outro objeto vetorial visível para conectar.', 'info');
          return;
        }
        const res = connectObjectsWithVertexSegments(doc, [primary.id, nearest.id], { mode });
        if (res.createdIds.length > 0) {
          callbacks.onCommitDoc(res.nextDoc, label);
          callbacks.onSelectIds(res.createdIds);
        }
      };
      jBox.appendChild(
        el('div', { className: 'grid-2' }, [
          el('button', {
            className: 'studio-btn',
            title: 'Conecta este caminho ao objeto vetorial mais próximo usando o neurônio de vértices',
            onClick: () => runNeighborConnect('single', 'Conectar vértices ao objeto vizinho'),
          }, 'Conectar Vizinho'),
          el('button', {
            className: 'studio-btn',
            title: 'Cria ponte dupla entre os vértices deste caminho e o objeto mais próximo',
            onClick: () => runNeighborConnect('double', 'Ponte dupla ao objeto vizinho'),
          }, 'Ponte Dupla Viz.'),
        ])
      );
      container.appendChild(jBox);

      // Diagnostics & Non-Destructive Optimization Preview
      const diag = diagnosePath(primary);
      const oBox = el('div', { className: 'studio-card', style: { padding: '8px', display: 'flex', flexDirection: 'column', gap: '6px' } });
      oBox.appendChild(el('div', { style: { fontWeight: '700' } }, 'Diagnóstico e Otimização'));
      oBox.appendChild(
        el('div', { className: 'grid-2 font-mono-num', style: { fontSize: '10px', color: 'var(--text-secondary)' } }, [
          el('span', {}, `Auto-inters: ${diag.selfIntersections.length}`),
          el('span', {}, `Sobrepostos: ${diag.overlappingSegments.length}`),
          el('span', {}, `Seg. Zero: ${diag.zeroLengthSegments}`),
          el('span', {}, `Vtx Dupl.: ${diag.duplicateVertices}`),
        ])
      );

      oBox.append(
        el('div', { className: 'grid-3' }, [
          el('label', { className: 'field-label' }, ['Simplif.', el('input', { type: 'number', min: '0', step: '0.5', className: 'studio-input font-mono-num', value: optSimplify, onInput: (e) => { optSimplify = Math.max(0, Number(e.target.value) || 0); } })]),
          el('label', { className: 'field-label' }, ['Suav.%', el('input', { type: 'number', min: '0', max: '100', className: 'studio-input font-mono-num', value: optSmooth, onInput: (e) => { optSmooth = Math.max(0, Number(e.target.value) || 0); } })]),
          el('label', { className: 'field-label' }, ['Retificar', el('input', { type: 'number', min: '0', step: '0.5', className: 'studio-input font-mono-num', value: optStraighten, onInput: (e) => { optStraighten = Math.max(0, Number(e.target.value) || 0); } })]),
        ]),
        el('label', { className: 'checkbox-row', style: { fontSize: '11px' } }, [
          el('input', { type: 'checkbox', checked: optRegularize, onChange: (e) => { optRegularize = e.target.checked; } }),
          'Regularizar curvas simétricas',
        ]),
        el('div', { className: 'grid-2' }, [
          el(
            'button',
            {
              className: `studio-btn ${optPreviewActive ? 'active' : 'outline'}`,
              onClick: () => {
                optPreviewActive = !optPreviewActive;
                if (optPreviewActive) {
                  const preview = optimizePathAdvanced(primary, {
                    simplifyTol: optSimplify,
                    smoothIntensity: optSmooth,
                    straightenLinearTol: optStraighten,
                    regularizeCurves: optRegularize,
                    removeZeroLength: optCleanZero,
                    removeDuplicates: optCleanDup,
                  });
                  callbacks.onOptPreview?.(preview);
                } else {
                  callbacks.onOptPreview?.(null);
                }
                callbacks.onRerender();
              },
            },
            optPreviewActive ? 'Ocultar Prévia' : 'Pré-visualizar'
          ),
          el(
            'button',
            {
              className: 'studio-btn primary',
              onClick: () =>
                applyOp(
                  (p) =>
                    optimizePathAdvanced(p, {
                      simplifyTol: optSimplify,
                      smoothIntensity: optSmooth,
                      straightenLinearTol: optStraighten,
                      regularizeCurves: optRegularize,
                      removeZeroLength: optCleanZero,
                      removeDuplicates: optCleanDup,
                    }),
                  'Otimizar geometria do caminho'
                ),
            },
            'Aplicar Otim.'
          ),
        ])
      );
      container.appendChild(oBox);
    }

    const stats = computePathStats(subs[0]?.anchors || [], subs[0]?.closed);
    container.appendChild(
      el('div', { className: 'studio-card grid-2', style: { padding: '8px', fontSize: '11px' } }, [
        el('span', { style: { color: 'var(--text-secondary)' } }, 'Comprimento:'),
        el('span', { className: 'font-mono-num', style: { textAlign: 'right' } }, `${stats.length.toFixed(1)} px`),
        el('span', { style: { color: 'var(--text-secondary)' } }, 'Área:'),
        el('span', { className: 'font-mono-num', style: { textAlign: 'right' } }, `${stats.area.toFixed(0)} px²`),
        el('span', { style: { color: 'var(--text-secondary)' } }, 'Centroide:'),
        el(
          'span',
          { className: 'font-mono-num', style: { textAlign: 'right' } },
          `${Math.round(localToWorld(primary, stats.centroid).x)}, ${Math.round(localToWorld(primary, stats.centroid).y)}`
        ),
      ])
    );
  }

  return {
    renderInto,
    setSubTab: (t) => { subTab = t; },
    getCornerStyle: () => cornerStyle,
  };
}
