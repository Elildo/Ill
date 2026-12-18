import { el, svgEl } from '../core/dom.js';
import { createId } from '../core/id.js';
import {
  cloneDeep,
  createDefaultFill,
  createDefaultStroke,
  createPathObject,
  createShapeObject,
  createTextObject,
} from '../core/objectManager.js';
import { getObjectBBox } from '../geometry/math.js';
import { shapeToAnchors } from '../geometry/pathParser.js';
import {
  applyPaletteToPattern,
  getPatternLatticeMetrics,
  getPatternColors,
  normalizePattern,
  PATTERN_REPEAT_MODES,
  PROCEDURAL_DISTRIBUTIONS,
  replacePatternColor,
  snapPatternElementsToBorders,
  SYMMETRY_MODES,
  TESSELLATION_SHAPES,
  validatePatternContinuity,
  WALLPAPER_GROUPS,
} from './patternEngine.js';
import { saveUserPattern } from './patternLibrary.js';
import { renderPatternEditorPreview } from './svgPatternRenderer.js';
import { icon } from '../ui/icons.js';
import { bindPanelScrollMemory, preserveScrollDuring } from '../ui/scrollMemory.js';

const QUICK_PALETTES = [
  { name: 'Studio Violeta', colors: ['#8B5CF6', '#38BDF8', '#EC4899', '#F8FAFC'] },
  { name: 'Botânico', colors: ['#10B981', '#34D399', '#FBBF24', '#064E3B'] },
  { name: 'Solar Quente', colors: ['#F59E0B', '#EF4444', '#EC4899', '#FEF3C7'] },
  { name: 'Cyber Neon', colors: ['#22D3EE', '#A855F7', '#F43F5E', '#0F172A'] },
  { name: 'Monocromo', colors: ['#F8FAFC', '#94A3B8', '#475569', '#1E293B'] },
];

export function openPatternEditorModal({
  pattern,
  onApply,
  onNotify = () => {},
}) {
  let draft = normalizePattern(cloneDeep(pattern));
  let activeTab = 'celula';
  let editTool = 'select'; // 'select' | 'node' | 'pan'
  let selectedElId = draft.elements[0]?.id || null;
  let zoom = 1.15;
  let panX = 0;
  let panY = 0;
  let pointerState = null;

  const backdrop = el('div', { className: 'pattern-studio-backdrop' });
  const shell = el('div', { className: 'pattern-studio-shell' });

  const nameInput = el('input', {
    type: 'text',
    className: 'studio-input pattern-name-input',
    value: draft.name,
    onInput: (e) => {
      draft.name = e.target.value;
    },
  });

  const viewSelect = el('select', {
    className: 'studio-input',
    style: { width: 'auto', height: '30px', fontSize: '11px', padding: '0 8px' },
    onChange: (e) => {
      draft.view.previewMode = e.target.value;
      refreshCanvasOnly();
    },
  }, [
    el('option', { value: 'cellOnly' }, 'Somente célula'),
    el('option', { value: 'around' }, 'Célula + ao redor'),
    el('option', { value: 'grid' }, 'Grade completa'),
    el('option', { value: 'infinite' }, 'Visualização infinita'),
    el('option', { value: 'resultOnly' }, 'Somente resultado'),
  ]);
  viewSelect.value = draft.view?.previewMode || 'grid';

  const close = () => backdrop.remove();

  const header = el('div', { className: 'pattern-studio-header' }, [
    el('div', { className: 'pattern-studio-title-group' }, [
      icon('pattern', 18),
      el('span', { style: { fontWeight: '700', fontSize: '13px', whiteSpace: 'nowrap' } }, 'Editor de Pattern'),
      nameInput,
    ]),
    el('div', { className: 'pattern-studio-actions' }, [
      el('button', {
        className: 'studio-btn',
        onClick: async () => {
          await saveUserPattern(draft);
          onNotify(`"${draft.name}" salvo na biblioteca de Patterns.`);
        },
      }, [icon('save', 14), el('span', { className: 'hide-sm' }, 'Salvar Biblioteca')]),
      el('button', { className: 'studio-btn', onClick: close }, 'Cancelar'),
      el('button', {
        className: 'studio-btn studio-btn-primary',
        onClick: () => {
          draft.updatedAt = Date.now();
          draft.type = draft.repeat?.mode || draft.type;
          close();
          onApply?.(normalizePattern(draft));
        },
      }, [icon('check', 14), 'Aplicar']),
    ]),
  ]);

  const stage = el('div', { className: 'pattern-canvas-stage' });
  const svg = svgEl('svg', { class: 'pattern-canvas-svg' });
  const defsEl = svgEl('defs');
  const worldG = svgEl('g');
  const previewG = svgEl('g');
  const guideG = svgEl('g');
  const handlesG = svgEl('g');
  worldG.append(previewG, guideG, handlesG);
  svg.append(defsEl, worldG);

  const toolbarLeft = el('div', { className: 'pattern-canvas-toolbar' });
  const toolbarRight = el('div', { className: 'pattern-canvas-toolbar' });
  const hud = el('div', { className: 'pattern-canvas-hud' }, [toolbarLeft, toolbarRight]);

  const statusChip = el('div', { className: 'pattern-status-chip' });
  const bottomRightBar = el('div', { className: 'pattern-canvas-toolbar' });
  const bottomHud = el('div', { className: 'pattern-canvas-bottom-hud' }, [statusChip, bottomRightBar]);

  stage.append(svg, hud, bottomHud);

  const inspector = el('div', { className: 'pattern-inspector' });
  const tabsBar = el('div', { className: 'pattern-inspector-tabs' });
  const inspectorScroll = el('div', { className: 'pattern-inspector-scroll' });
  let lastInspectorScrollKey = `patternEditor:${activeTab}`;
  bindPanelScrollMemory(inspectorScroll, lastInspectorScrollKey, { restore: false });
  inspector.append(tabsBar, inspectorScroll);

  const body = el('div', { className: 'pattern-studio-body' }, [stage, inspector]);
  shell.append(header, body);
  backdrop.appendChild(shell);
  document.body.appendChild(backdrop);

  function getSelectedEl() {
    return draft.elements.find((e) => e.id === selectedElId) || null;
  }

  function centerViewport() {
    const rect = stage.getBoundingClientRect();
    const sw = Math.max(320, rect.width || 640);
    const sh = Math.max(220, rect.height || 480);
    const tw = Math.max(12, draft.tile.width);
    const th = Math.max(12, draft.tile.height);
    panX = sw / 2 - (tw * zoom) / 2;
    panY = sh / 2 - (th * zoom) / 2;
  }

  function clientToWorld(clientX, clientY) {
    const rect = svg.getBoundingClientRect();
    return {
      x: (clientX - rect.left - panX) / zoom,
      y: (clientY - rect.top - panY) / zoom,
    };
  }

  function addCellElement(kind) {
    const tw = draft.tile.width;
    const th = draft.tile.height;
    const sz = Math.min(tw, th) * 0.42;
    let obj;
    if (kind === 'text') {
      obj = createTextObject('pat_art', 'pat_lyr', tw * 0.15, th * 0.35, 'Pattern', Math.max(60, tw * 0.7), 32);
      obj.text.fontSize = Math.max(12, Math.round(th * 0.18));
      obj.text.color = '#F8FAFC';
    } else if (kind === 'curve') {
      obj = createPathObject([
        { id: createId('vtx'), x: tw * 0.15, y: th * 0.5, type: 'smooth', inHandle: null, outHandle: { x: tw * 0.35, y: th * 0.1 } },
        { id: createId('vtx'), x: tw * 0.85, y: th * 0.5, type: 'smooth', inHandle: { x: tw * 0.65, y: th * 0.9 }, outHandle: null },
      ], false, 'pat_art', 'pat_lyr', 'Curva Bézier');
      obj.stroke = createDefaultStroke('#38BDF8', 3);
      obj.fill = createDefaultFill('#8B5CF6', 'none');
    } else {
      obj = createShapeObject(kind, 'pat_art', 'pat_lyr', (tw - sz) / 2, (th - sz) / 2, sz, sz);
      obj.fill = createDefaultFill(kind === 'line' ? '#8B5CF6' : '#8B5CF6', kind === 'line' ? 'none' : 'solid');
      if (kind === 'line') obj.stroke = createDefaultStroke('#38BDF8', 3);
    }
    draft.elements.push(obj);
    selectedElId = obj.id;
    refreshAll();
  }

  function renderToolbars() {
    toolbarLeft.innerHTML = '';
    const tools = [
      ['select', 'Mover / Editar', 'select'],
      ['node', 'Vértices', 'direct'],
      ['pan', 'Pan', 'hand'],
    ];
    tools.forEach(([id, title, ic]) => {
      toolbarLeft.appendChild(el('button', {
        className: 'pattern-tool-btn',
        title,
        'data-active': String(editTool === id),
        onClick: () => {
          editTool = id;
          renderToolbars();
          refreshCanvasOnly();
        },
      }, [icon(ic, 14), el('span', {}, title.split(' ')[0])]));
    });

    toolbarLeft.appendChild(viewSelect);

    toolbarRight.innerHTML = '';
    const addBtns = [
      ['rect', '+ Ret', 'rect'],
      ['circle', '+ Círc', 'circle'],
      ['polygon', '+ Poli', 'polygon'],
      ['curve', '+ Curva', 'pen'],
      ['text', '+ Texto', 'text'],
    ];
    addBtns.forEach(([kind, label, ic]) => {
      toolbarRight.appendChild(el('button', {
        className: 'pattern-tool-btn',
        title: `Adicionar ${label}`,
        onClick: () => addCellElement(kind),
      }, [icon(ic, 13), el('span', {}, label)]));
    });

    bottomRightBar.innerHTML = '';
    bottomRightBar.append(
      el('button', {
        className: 'pattern-tool-btn',
        onClick: () => {
          zoom = Math.max(0.25, zoom * 0.82);
          centerViewport();
          refreshCanvasOnly();
        },
      }, '−'),
      el('span', { className: 'font-mono-num', style: { fontSize: '11px', padding: '0 4px' } }, `${Math.round(zoom * 100)}%`),
      el('button', {
        className: 'pattern-tool-btn',
        onClick: () => {
          zoom = Math.min(4, zoom * 1.22);
          centerViewport();
          refreshCanvasOnly();
        },
      }, '+'),
      el('button', {
        className: 'pattern-tool-btn',
        onClick: () => {
          zoom = 1.15;
          centerViewport();
          refreshCanvasOnly();
        },
      }, 'Centralizar')
    );
  }

  function refreshCanvasOnly() {
    const rect = stage.getBoundingClientRect();
    const sw = Math.max(320, rect.width || 640);
    const sh = Math.max(220, rect.height || 480);

    worldG.setAttribute('transform', `translate(${panX.toFixed(2)}, ${panY.toFixed(2)}) scale(${zoom.toFixed(4)})`);

    const worldView = {
      x: -panX / zoom,
      y: -panY / zoom,
      width: sw / zoom,
      height: sh / zoom,
    };

    const instCount = renderPatternEditorPreview(previewG, defsEl, draft, worldView, {
      viewMode: draft.view?.previewMode || 'grid',
      onElementPointerDown: (e, elId) => {
        if (editTool === 'pan') return;
        e.stopPropagation();
        selectedElId = elId;
        const target = getSelectedEl();
        if (target) {
          const wpt = clientToWorld(e.clientX, e.clientY);
          pointerState = {
            kind: 'moveEl',
            elId,
            startWorld: wpt,
            origX: target.transform.x,
            origY: target.transform.y,
          };
        }
        renderInspector();
        refreshGuidesAndHandles();
      },
    });

    refreshGuidesAndHandles(instCount);
  }

  function refreshGuidesAndHandles(instCount = null) {
    while (guideG.firstChild) guideG.removeChild(guideG.firstChild);
    while (handlesG.firstChild) handlesG.removeChild(handlesG.firstChild);

    const w = Math.max(12, draft.tile.width);
    const h = Math.max(12, draft.tile.height);

    // Tile bounds + resize corner handle
    if (draft.view?.showTileBounds !== false) {
      guideG.appendChild(svgEl('rect', {
        x: 0,
        y: 0,
        width: w,
        height: h,
        fill: 'none',
        stroke: '#38BDF8',
        'stroke-width': 1.5 / zoom,
        'stroke-dasharray': `${5 / zoom} ${3 / zoom}`,
        'pointer-events': 'none',
      }));

      // Lattice vector visualization when custom or tessellation
      if (draft.repeat?.mode === 'custom') {
        const lat = getPatternLatticeMetrics(draft);
        guideG.appendChild(svgEl('line', {
          x1: 0, y1: 0, x2: lat.ax, y2: lat.ay,
          stroke: '#F59E0B', 'stroke-width': 1.4 / zoom, 'pointer-events': 'none',
        }));
        guideG.appendChild(svgEl('line', {
          x1: 0, y1: 0, x2: lat.bx, y2: lat.by,
          stroke: '#EC4899', 'stroke-width': 1.4 / zoom, 'pointer-events': 'none',
        }));
      }

      // Tile bottom-right resize handle
      const rHandle = svgEl('rect', {
        x: w - 5 / zoom,
        y: h - 5 / zoom,
        width: 10 / zoom,
        height: 10 / zoom,
        rx: 2 / zoom,
        fill: '#38BDF8',
        stroke: '#0F172A',
        'stroke-width': 1.5 / zoom,
        style: { cursor: 'nwse-resize' },
      });
      rHandle.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
        pointerState = {
          kind: 'resizeTile',
          startWorld: clientToWorld(e.clientX, e.clientY),
          origW: w,
          origH: h,
        };
      });
      handlesG.appendChild(rHandle);
    }

    // Symmetry axes visualization
    if (draft.symmetry?.mode && draft.symmetry.mode !== 'none') {
      const cx = w / 2;
      const cy = h / 2;
      const axes = draft.symmetry.mode === 'horizontal' || draft.symmetry.mode === 'vertical'
        ? 1
        : Math.max(2, draft.symmetry.axes || 4);
      const startDeg = draft.symmetry.mode === 'vertical' ? 0 : draft.symmetry.mode === 'horizontal' ? 90 : (draft.symmetry.startAngle || 0);
      for (let i = 0; i < axes; i++) {
        const ang = ((startDeg + (180 / axes) * i) * Math.PI) / 180;
        const len = Math.max(w, h) * 0.75;
        guideG.appendChild(svgEl('line', {
          x1: cx - Math.cos(ang) * len,
          y1: cy - Math.sin(ang) * len,
          x2: cx + Math.cos(ang) * len,
          y2: cy + Math.sin(ang) * len,
          stroke: '#A855F7',
          'stroke-width': 1 / zoom,
          'stroke-dasharray': `${3 / zoom} ${3 / zoom}`,
          opacity: 0.75,
          'pointer-events': 'none',
        }));
      }
    }

    // Selected cell element controls
    const sel = getSelectedEl();
    if (sel && editTool !== 'pan') {
      const b = getObjectBBox(sel);
      handlesG.appendChild(svgEl('rect', {
        x: b.x,
        y: b.y,
        width: b.width,
        height: b.height,
        fill: 'none',
        stroke: '#A78BFA',
        'stroke-width': 1.5 / zoom,
        'pointer-events': 'none',
      }));

      if (editTool === 'node') {
        if (sel.kind === 'shape') {
          // Convert shape to editable path lazily when clicking node handles
        }
        const anchors = sel.kind === 'path' ? (sel.anchors || []) : shapeToAnchors(sel).anchors;
        anchors.forEach((a, idx) => {
          const ax = sel.transform.x + a.x;
          const ay = sel.transform.y + a.y;
          const nodePt = svgEl('circle', {
            cx: ax,
            cy: ay,
            r: 5 / zoom,
            fill: '#FFFFFF',
            stroke: '#8B5CF6',
            'stroke-width': 2 / zoom,
            style: { cursor: 'grab' },
          });
          nodePt.addEventListener('pointerdown', (e) => {
            e.stopPropagation();
            if (sel.kind === 'shape') {
              const conv = shapeToAnchors(sel);
              sel.kind = 'path';
              sel.anchors = conv.anchors.map((anc) => ({ ...anc, id: createId('vtx') }));
              sel.closed = conv.closed;
            }
            pointerState = {
              kind: 'moveNode',
              elId: sel.id,
              anchorIndex: idx,
              startWorld: clientToWorld(e.clientX, e.clientY),
              origAnchorX: sel.anchors[idx].x,
              origAnchorY: sel.anchors[idx].y,
            };
          });
          handlesG.appendChild(nodePt);
        });
      } else {
        // Resize corner + Rotate handle
        const resizeCorner = svgEl('rect', {
          x: b.right - 4.5 / zoom,
          y: b.bottom - 4.5 / zoom,
          width: 9 / zoom,
          height: 9 / zoom,
          fill: '#FFFFFF',
          stroke: '#8B5CF6',
          'stroke-width': 1.8 / zoom,
          style: { cursor: 'nwse-resize' },
        });
        resizeCorner.addEventListener('pointerdown', (e) => {
          e.stopPropagation();
          pointerState = {
            kind: 'resizeEl',
            elId: sel.id,
            startWorld: clientToWorld(e.clientX, e.clientY),
            origW: sel.transform.width,
            origH: sel.transform.height,
          };
        });
        handlesG.appendChild(resizeCorner);

        const rotHandle = svgEl('circle', {
          cx: b.cx,
          cy: b.y - 16 / zoom,
          r: 5 / zoom,
          fill: '#8B5CF6',
          stroke: '#FFFFFF',
          'stroke-width': 1.5 / zoom,
          style: { cursor: 'grab' },
        });
        rotHandle.addEventListener('pointerdown', (e) => {
          e.stopPropagation();
          pointerState = {
            kind: 'rotateEl',
            elId: sel.id,
            cx: b.cx,
            cy: b.cy,
          };
        });
        handlesG.appendChild(rotHandle);
      }
    }

    // Update seamless continuity chip
    const diag = validatePatternContinuity(draft);
    statusChip.setAttribute('data-valid', String(diag.isSeamlessValid));
    const countLabel = instCount !== null ? ` · ${instCount} inst.` : '';
    statusChip.textContent = diag.isSeamlessValid
      ? `Seamless OK (${Math.round(w)}×${Math.round(h)}px)${countLabel}`
      : `${diag.issues[0]?.message || 'Ajustar encaixe'}${countLabel}`;
  }

  // Pointer interactions on stage
  svg.addEventListener('pointerdown', (e) => {
    if (e.button === 1 || editTool === 'pan' || e.target === svg) {
      pointerState = {
        kind: 'pan',
        startX: e.clientX,
        startY: e.clientY,
        origPanX: panX,
        origPanY: panY,
      };
    }
  });

  const onWindowMove = (e) => {
    if (!pointerState) return;
    if (pointerState.kind === 'pan') {
      panX = pointerState.origPanX + (e.clientX - pointerState.startX);
      panY = pointerState.origPanY + (e.clientY - pointerState.startY);
      refreshCanvasOnly();
      return;
    }
    const wpt = clientToWorld(e.clientX, e.clientY);
    if (pointerState.kind === 'resizeTile') {
      const dx = wpt.x - pointerState.startWorld.x;
      const dy = wpt.y - pointerState.startWorld.y;
      draft.tile.width = Math.max(16, Math.round(pointerState.origW + dx));
      draft.tile.height = Math.max(16, Math.round(pointerState.origH + dy));
      refreshCanvasOnly();
      return;
    }
    const target = draft.elements.find((elItem) => elItem.id === pointerState.elId);
    if (!target) return;

    if (pointerState.kind === 'moveEl') {
      target.transform.x = Math.round((pointerState.origX + (wpt.x - pointerState.startWorld.x)) * 10) / 10;
      target.transform.y = Math.round((pointerState.origY + (wpt.y - pointerState.startWorld.y)) * 10) / 10;
      refreshCanvasOnly();
    } else if (pointerState.kind === 'resizeEl') {
      target.transform.width = Math.max(4, Math.round(pointerState.origW + (wpt.x - pointerState.startWorld.x)));
      target.transform.height = Math.max(4, Math.round(pointerState.origH + (wpt.y - pointerState.startWorld.y)));
      refreshCanvasOnly();
    } else if (pointerState.kind === 'rotateEl') {
      const ang = (Math.atan2(wpt.y - pointerState.cy, wpt.x - pointerState.cx) * 180) / Math.PI + 90;
      target.transform.rotation = Math.round(ang);
      refreshCanvasOnly();
    } else if (pointerState.kind === 'moveNode') {
      const anc = target.anchors?.[pointerState.anchorIndex];
      if (anc) {
        const dx = wpt.x - pointerState.startWorld.x;
        const dy = wpt.y - pointerState.startWorld.y;
        const prevX = anc.x;
        const prevY = anc.y;
        anc.x = pointerState.origAnchorX + dx;
        anc.y = pointerState.origAnchorY + dy;
        const deltaX = anc.x - prevX;
        const deltaY = anc.y - prevY;
        if (anc.inHandle) { anc.inHandle.x += deltaX; anc.inHandle.y += deltaY; }
        if (anc.outHandle) { anc.outHandle.x += deltaX; anc.outHandle.y += deltaY; }
        refreshCanvasOnly();
      }
    }
  };

  const onWindowUp = () => {
    if (pointerState) {
      pointerState = null;
      renderInspector();
    }
  };

  window.addEventListener('pointermove', onWindowMove);
  window.addEventListener('pointerup', onWindowUp);

  svg.addEventListener('wheel', (e) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.12 : 0.89;
    const prevZoom = zoom;
    zoom = Math.max(0.25, Math.min(5, zoom * factor));
    const rect = svg.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    panX = mx - ((mx - panX) / prevZoom) * zoom;
    panY = my - ((my - panY) / prevZoom) * zoom;
    renderToolbars();
    refreshCanvasOnly();
  }, { passive: false });

  function numField(label, value, step, min, max, onChange) {
    const inp = el('input', {
      type: 'number',
      className: 'studio-input font-mono-num',
      value: String(Math.round((Number(value) || 0) * 100) / 100),
      step: String(step),
      min: min !== undefined ? String(min) : undefined,
      max: max !== undefined ? String(max) : undefined,
      onInput: (e) => {
        const v = Number(e.target.value);
        if (Number.isFinite(v)) {
          onChange(v);
          refreshCanvasOnly();
        }
      },
    });
    return el('label', { className: 'field-label' }, [label, inp]);
  }

  function renderTabs() {
    tabsBar.innerHTML = '';
    const defs = [
      ['celula', 'Célula'],
      ['repeticao', 'Repetição'],
      ['simetria', 'Simetria'],
      ['cores', 'Cores'],
    ];
    defs.forEach(([id, label]) => {
      tabsBar.appendChild(el('button', {
        className: 'pattern-inspector-tab',
        'data-active': String(activeTab === id),
        onClick: () => {
          activeTab = id;
          renderTabs();
          renderInspector();
        },
      }, label));
    });
  }

  function renderInspector() {
    const prevKey = lastInspectorScrollKey;
    const nextKey = `patternEditor:${activeTab}`;
    lastInspectorScrollKey = nextKey;
    preserveScrollDuring(inspectorScroll, nextKey, renderInspectorContent, prevKey);
  }

  function renderInspectorContent() {
    inspectorScroll.innerHTML = '';

    if (activeTab === 'celula') {
      // Tile geometry section
      const overflowSel = el('select', {
        className: 'studio-input',
        onChange: (e) => {
          draft.tile.overflowMode = e.target.value;
          refreshCanvasOnly();
        },
      }, [
        el('option', { value: 'wrap' }, 'Seamless (Replicar bordas)'),
        el('option', { value: 'visible' }, 'Transbordo Visível'),
        el('option', { value: 'clip' }, 'Recortar na Célula'),
      ]);
      overflowSel.value = draft.tile.overflowMode || 'wrap';

      const bgInp = el('input', {
        type: 'color',
        className: 'studio-input',
        style: { height: '32px', padding: '2px' },
        value: draft.tile.background || '#131620',
        onInput: (e) => {
          draft.tile.background = e.target.value;
          refreshCanvasOnly();
        },
      });

      inspectorScroll.appendChild(el('div', { className: 'pattern-section' }, [
        el('div', { className: 'pattern-section-title' }, 'Dimensões da Célula'),
        el('div', { className: 'pattern-grid-2' }, [
          numField('Largura (px)', draft.tile.width, 2, 12, 1024, (v) => { draft.tile.width = Math.max(12, v); }),
          numField('Altura (px)', draft.tile.height, 2, 12, 1024, (v) => { draft.tile.height = Math.max(12, v); }),
          numField('Offset X', draft.tile.offsetX, 2, -500, 500, (v) => { draft.tile.offsetX = v; }),
          numField('Offset Y', draft.tile.offsetY, 2, -500, 500, (v) => { draft.tile.offsetY = v; }),
        ]),
        el('label', { className: 'field-label' }, ['Bordas da Célula', overflowSel]),
        el('div', { className: 'pattern-grid-2' }, [
          el('label', { className: 'field-label' }, ['Cor de Fundo', bgInp]),
          el('div', { style: { display: 'flex', alignItems: 'flex-end', gap: '6px' } }, [
            el('button', {
              className: 'studio-btn',
              style: { width: '100%' },
              onClick: () => {
                draft.tile.background = null;
                refreshAll();
              },
            }, 'Sem Fundo'),
          ]),
        ]),
      ]));

      // Elements inside cell
      const elList = el('div', { style: { display: 'flex', flexDirection: 'column', gap: '6px' } });
      draft.elements.forEach((elItem, idx) => {
        elList.appendChild(el('div', {
          className: 'pattern-el-row',
          'data-selected': String(elItem.id === selectedElId),
          onClick: () => {
            selectedElId = elItem.id;
            renderInspector();
            refreshGuidesAndHandles();
          },
        }, [
          el('span', { style: { fontSize: '12px', fontWeight: '600', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, elItem.name || `Elemento ${idx + 1}`),
          el('div', { style: { display: 'flex', gap: '4px' } }, [
            el('button', {
              className: 'icon-btn',
              title: 'Duplicar',
              onClick: (ev) => {
                ev.stopPropagation();
                const cp = cloneDeep(elItem);
                cp.id = createId('obj');
                cp.name = `${elItem.name || 'El'} (Cópia)`;
                cp.transform.x += 12;
                cp.transform.y += 12;
                draft.elements.push(cp);
                selectedElId = cp.id;
                refreshAll();
              },
            }, icon('copy', 12)),
            el('button', {
              className: 'icon-btn',
              title: 'Remover',
              onClick: (ev) => {
                ev.stopPropagation();
                draft.elements = draft.elements.filter((x) => x.id !== elItem.id);
                if (selectedElId === elItem.id) selectedElId = draft.elements[0]?.id || null;
                refreshAll();
              },
            }, icon('trash', 12)),
          ]),
        ]));
      });

      inspectorScroll.appendChild(el('div', { className: 'pattern-section' }, [
        el('div', { className: 'pattern-section-title' }, [
          `Elementos (${draft.elements.length})`,
          el('button', {
            className: 'studio-btn',
            style: { height: '24px', padding: '0 8px', fontSize: '11px' },
            onClick: () => addCellElement('polygon'),
          }, '+ Novo'),
        ]),
        elList,
      ]));

      const sel = getSelectedEl();
      if (sel) {
        const fillColInp = el('input', {
          type: 'color',
          className: 'studio-input',
          style: { height: '32px', padding: '2px' },
          value: sel.fill?.color || '#8B5CF6',
          onInput: (e) => {
            if (!sel.fill || sel.fill.type === 'none') sel.fill = createDefaultFill(e.target.value, 'solid');
            else {
              sel.fill.type = 'solid';
              sel.fill.color = e.target.value;
            }
            refreshCanvasOnly();
          },
        });
        const strokeColInp = el('input', {
          type: 'color',
          className: 'studio-input',
          style: { height: '32px', padding: '2px' },
          value: sel.stroke?.color || '#E2E8F0',
          onInput: (e) => {
            if (!sel.stroke) sel.stroke = createDefaultStroke(e.target.value, 2);
            else sel.stroke.color = e.target.value;
            refreshCanvasOnly();
          },
        });

        inspectorScroll.appendChild(el('div', { className: 'pattern-section' }, [
          el('div', { className: 'pattern-section-title' }, `Editar: ${sel.name}`),
          el('div', { className: 'pattern-grid-2' }, [
            numField('X', sel.transform.x, 1, -2000, 2000, (v) => { sel.transform.x = v; }),
            numField('Y', sel.transform.y, 1, -2000, 2000, (v) => { sel.transform.y = v; }),
            numField('Largura', sel.transform.width, 1, 2, 1024, (v) => { sel.transform.width = Math.max(2, v); }),
            numField('Altura', sel.transform.height, 1, 2, 1024, (v) => { sel.transform.height = Math.max(2, v); }),
            numField('Rotação (°)', sel.transform.rotation, 5, -360, 360, (v) => { sel.transform.rotation = v; }),
            numField('Opacidade %', (sel.opacity ?? 1) * 100, 5, 5, 100, (v) => { sel.opacity = Math.max(0.05, Math.min(1, v / 100)); }),
          ]),
          el('div', { className: 'pattern-grid-3' }, [
            el('label', { className: 'field-label' }, ['Preench.', fillColInp]),
            el('label', { className: 'field-label' }, ['Contorno', strokeColInp]),
            numField('Espessura', sel.stroke?.width || 0, 0.5, 0, 40, (v) => {
              if (!sel.stroke) sel.stroke = createDefaultStroke('#FFFFFF', v);
              else sel.stroke.width = Math.max(0, v);
            }),
          ]),
        ]));
      }
    }

    if (activeTab === 'repeticao') {
      const rep = draft.repeat;
      const modeSel = el('select', {
        className: 'studio-input',
        onChange: (e) => {
          rep.mode = e.target.value;
          draft.type = e.target.value;
          renderInspector();
          refreshCanvasOnly();
        },
      }, PATTERN_REPEAT_MODES.map((m) => el('option', { value: m.id }, m.label)));
      modeSel.value = rep.mode || 'grid';

      const sec = el('div', { className: 'pattern-section' }, [
        el('div', { className: 'pattern-section-title' }, 'Algoritmo de Repetição'),
        el('label', { className: 'field-label' }, ['Tipo de Padrão', modeSel]),
        el('div', { className: 'pattern-grid-2' }, [
          numField('Espaço X (px)', rep.spacingX, 2, -200, 400, (v) => { rep.spacingX = v; }),
          numField('Espaço Y (px)', rep.spacingY, 2, -200, 400, (v) => { rep.spacingY = v; }),
        ]),
      ]);

      if (rep.mode === 'brick') {
        const axisSel = el('select', {
          className: 'studio-input',
          onChange: (e) => { rep.brickAxis = e.target.value; refreshCanvasOnly(); },
        }, [
          el('option', { value: 'row' }, 'Linhas intercaladas'),
          el('option', { value: 'col' }, 'Colunas intercaladas'),
        ]);
        axisSel.value = rep.brickAxis || 'row';
        sec.appendChild(el('div', { className: 'pattern-grid-2' }, [
          numField('Fator Tijolo', rep.brickRatio ?? 0.5, 0.05, 0, 1, (v) => { rep.brickRatio = v; }),
          el('label', { className: 'field-label' }, ['Eixo', axisSel]),
        ]));
      } else if (rep.mode === 'halfDrop') {
        sec.appendChild(numField('Fator Meia Queda', rep.dropRatio ?? 0.5, 0.05, 0, 1, (v) => { rep.dropRatio = v; }));
      } else if (rep.mode === 'mirror') {
        const mSel = el('select', {
          className: 'studio-input',
          onChange: (e) => { rep.mirrorMode = e.target.value; refreshCanvasOnly(); },
        }, [
          el('option', { value: 'alternate' }, 'Alternado (X e Y)'),
          el('option', { value: 'horizontal' }, 'Horizontal'),
          el('option', { value: 'vertical' }, 'Vertical'),
          el('option', { value: 'both' }, 'Quadrante Espelhado'),
        ]);
        mSel.value = rep.mirrorMode || 'alternate';
        sec.appendChild(el('label', { className: 'field-label' }, ['Modo Espelhamento', mSel]));
      } else if (rep.mode === 'hexagonal') {
        const oriSel = el('select', {
          className: 'studio-input',
          onChange: (e) => { rep.hex.orientation = e.target.value; refreshCanvasOnly(); },
        }, [
          el('option', { value: 'pointy' }, 'Ponta para cima'),
          el('option', { value: 'flat' }, 'Topo plano'),
        ]);
        oriSel.value = rep.hex.orientation || 'pointy';
        sec.appendChild(el('div', { className: 'pattern-grid-2' }, [
          numField('Raio Hex', rep.hex.radius, 2, 16, 400, (v) => { rep.hex.radius = v; }),
          el('label', { className: 'field-label' }, ['Orientação', oriSel]),
        ]));
      } else if (rep.mode === 'radial') {
        sec.appendChild(el('div', { className: 'pattern-grid-2' }, [
          numField('Repetições', rep.radial.count, 1, 2, 120, (v) => { rep.radial.count = Math.round(v); }),
          numField('Raio (px)', rep.radial.radius, 4, 0, 500, (v) => { rep.radial.radius = v; }),
          numField('Ângulo Total (°)', rep.radial.totalAngle, 15, 30, 360, (v) => { rep.radial.totalAngle = v; }),
          numField('Ângulo Inicial (°)', rep.radial.startAngle, 5, -360, 360, (v) => { rep.radial.startAngle = v; }),
        ]));
      } else if (rep.mode === 'concentric') {
        sec.appendChild(el('div', { className: 'pattern-grid-2' }, [
          numField('Anéis', rep.concentric.rings, 1, 1, 20, (v) => { rep.concentric.rings = Math.round(v); }),
          numField('Base / Anel', rep.concentric.perRing, 1, 2, 48, (v) => { rep.concentric.perRing = Math.round(v); }),
          numField('Distância Anéis', rep.concentric.ringGap, 4, 12, 300, (v) => { rep.concentric.ringGap = v; }),
          numField('Rotação / Anel', rep.concentric.ringRotationStep, 5, -180, 180, (v) => { rep.concentric.ringRotationStep = v; }),
        ]));
      } else if (rep.mode === 'spiral') {
        sec.appendChild(el('div', { className: 'pattern-grid-2' }, [
          numField('Elementos', rep.spiral.count, 2, 4, 240, (v) => { rep.spiral.count = Math.round(v); }),
          numField('Passo Raio', rep.spiral.radiusStep, 1, 1, 60, (v) => { rep.spiral.radiusStep = v; }),
          numField('Passo Ângulo (°)', rep.spiral.angleStep, 2, 4, 120, (v) => { rep.spiral.angleStep = v; }),
          numField('Escala Prog. %', rep.spiral.progressiveScale, 1, -10, 30, (v) => { rep.spiral.progressiveScale = v; }),
        ]));
      } else if (rep.mode === 'tessellation') {
        const tSel = el('select', {
          className: 'studio-input',
          onChange: (e) => { rep.tessellation.shape = e.target.value; refreshCanvasOnly(); },
        }, TESSELLATION_SHAPES.map((s) => el('option', { value: s.id }, s.label)));
        tSel.value = rep.tessellation.shape || 'hexagon';
        sec.appendChild(el('label', { className: 'field-label' }, ['Forma de Ladrilho', tSel]));
      } else if (rep.mode === 'wallpaper') {
        const wpSel = el('select', {
          className: 'studio-input',
          onChange: (e) => { rep.wallpaperGroup = e.target.value; renderInspector(); refreshCanvasOnly(); },
        }, WALLPAPER_GROUPS.map((g) => el('option', { value: g.id }, g.label)));
        wpSel.value = rep.wallpaperGroup || 'p4m';
        const gMeta = WALLPAPER_GROUPS.find((g) => g.id === wpSel.value);
        sec.appendChild(el('label', { className: 'field-label' }, ['Grupo Cristalográfico', wpSel]));
        if (gMeta) sec.appendChild(el('div', { style: { fontSize: '11px', color: 'var(--text-muted)' } }, gMeta.desc));
      } else if (rep.mode === 'procedural') {
        const p = rep.procedural;
        const dSel = el('select', {
          className: 'studio-input',
          onChange: (e) => { p.distribution = e.target.value; refreshCanvasOnly(); },
        }, PROCEDURAL_DISTRIBUTIONS.map((d) => el('option', { value: d.id }, d.label)));
        dSel.value = p.distribution || 'pseudo';
        sec.append(
          el('label', { className: 'field-label' }, ['Distribuição', dSel]),
          el('div', { className: 'pattern-grid-2' }, [
            numField('Seed', p.seed, 1, 1, 999999, (v) => { p.seed = Math.round(v); }),
            numField('Quantidade', p.count, 2, 2, 300, (v) => { p.count = Math.round(v); }),
            numField('Dist. Mínima', p.minDistance, 2, 4, 200, (v) => { p.minDistance = v; }),
            numField('Variação Pos.', p.variationPos, 2, 0, 150, (v) => { p.variationPos = v; }),
            numField('Variação Rot. °', p.variationRot, 5, 0, 180, (v) => { p.variationRot = v; }),
            numField('Variação Cor °', p.variationColor, 5, 0, 180, (v) => { p.variationColor = v; }),
          ]),
          el('button', {
            className: 'studio-btn',
            onClick: () => {
              p.seed = Math.floor(Math.random() * 90000) + 1000;
              renderInspector();
              refreshCanvasOnly();
            },
          }, [icon('sparkles', 13), 'Nova Seed Determinística'])
        );
      } else if (rep.mode === 'custom') {
        sec.appendChild(el('div', { className: 'pattern-grid-2' }, [
          numField('Vetor A X', rep.customVectors.ax, 4, -500, 500, (v) => { rep.customVectors.ax = v; }),
          numField('Vetor A Y', rep.customVectors.ay, 4, -500, 500, (v) => { rep.customVectors.ay = v; }),
          numField('Vetor B X', rep.customVectors.bx, 4, -500, 500, (v) => { rep.customVectors.bx = v; }),
          numField('Vetor B Y', rep.customVectors.by, 4, -500, 500, (v) => { rep.customVectors.by = v; }),
        ]));
      }

      inspectorScroll.appendChild(sec);
    }

    if (activeTab === 'simetria') {
      const sym = draft.symmetry;
      const symSel = el('select', {
        className: 'studio-input',
        onChange: (e) => {
          sym.mode = e.target.value;
          refreshCanvasOnly();
        },
      }, SYMMETRY_MODES.map((m) => el('option', { value: m.id }, m.label)));
      symSel.value = sym.mode || 'none';

      inspectorScroll.appendChild(el('div', { className: 'pattern-section' }, [
        el('div', { className: 'pattern-section-title' }, 'Simetria da Célula'),
        el('label', { className: 'field-label' }, ['Modo de Simetria', symSel]),
        el('div', { className: 'pattern-grid-2' }, [
          numField('Eixos / Repetições', sym.axes, 1, 2, 24, (v) => { sym.axes = Math.round(v); }),
          numField('Ângulo Inicial (°)', sym.startAngle, 5, -360, 360, (v) => { sym.startAngle = v; }),
        ]),
      ]));

      const tf = draft.transform;
      inspectorScroll.appendChild(el('div', { className: 'pattern-section' }, [
        el('div', { className: 'pattern-section-title' }, 'Transformação Global do Pattern'),
        el('div', { className: 'pattern-grid-2' }, [
          numField('Rotação (°)', tf.rotation, 5, -360, 360, (v) => { tf.rotation = v; }),
          numField('Escala X', tf.scaleX, 0.05, 0.1, 10, (v) => { tf.scaleX = v; }),
          numField('Escala Y', tf.scaleY, 0.05, 0.1, 10, (v) => { tf.scaleY = v; }),
          numField('Inclinação X (°)', tf.skewX, 2, -60, 60, (v) => { tf.skewX = v; }),
        ]),
      ]));

      const prog = draft.progressive;
      inspectorScroll.appendChild(el('div', { className: 'pattern-section' }, [
        el('div', { className: 'pattern-section-title' }, 'Progressão e Alternância'),
        el('div', { className: 'pattern-grid-2' }, [
          numField('Escala Passo %', prog.scaleStepPct, 1, -25, 50, (v) => { prog.scaleStepPct = v; }),
          numField('Rotação Passo °', prog.rotateStepDeg, 2, -90, 90, (v) => { prog.rotateStepDeg = v; }),
          numField('Matiz Passo °', prog.hueShiftStepDeg, 5, -180, 180, (v) => { prog.hueShiftStepDeg = v; }),
          numField('Opac. Passo %', prog.opacityStepPct, 1, -20, 20, (v) => { prog.opacityStepPct = v; }),
          numField('Escala Alternada', prog.alternateScale, 0.05, 0.2, 3, (v) => { prog.alternateScale = v; }),
          numField('Rotação Alternada °', prog.alternateRotate, 5, -180, 180, (v) => { prog.alternateRotate = v; }),
        ]),
      ]));
    }

    if (activeTab === 'cores') {
      const colors = getPatternColors(draft);
      const chipsWrap = el('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '6px' } });
      colors.forEach((hex) => {
        const picker = el('input', {
          type: 'color',
          value: hex,
          style: { width: '22px', height: '22px', border: 'none', padding: '0', background: 'transparent', cursor: 'pointer' },
          onChange: (e) => {
            draft = replacePatternColor(draft, hex, e.target.value);
            refreshAll();
          },
        });
        chipsWrap.appendChild(el('div', { className: 'pattern-color-chip' }, [
          picker,
          el('span', { className: 'font-mono-num' }, hex),
        ]));
      });

      inspectorScroll.appendChild(el('div', { className: 'pattern-section' }, [
        el('div', { className: 'pattern-section-title' }, 'Substituição Global de Cores'),
        colors.length > 0
          ? chipsWrap
          : el('div', { style: { fontSize: '12px', color: 'var(--text-muted)' } }, 'Nenhuma cor detectada.'),
      ]));

      const palGrid = el('div', { style: { display: 'flex', flexDirection: 'column', gap: '6px' } });
      QUICK_PALETTES.forEach((pal) => {
        palGrid.appendChild(el('button', {
          className: 'pattern-el-row',
          onClick: () => {
            draft = applyPaletteToPattern(draft, pal.colors);
            refreshAll();
          },
        }, [
          el('span', { style: { fontSize: '12px', fontWeight: '600' } }, pal.name),
          el('div', { style: { display: 'flex', gap: '4px' } }, pal.colors.map((c) => el('span', {
            className: 'pattern-color-swatch',
            style: { background: c, width: '14px', height: '14px' },
          }))),
        ]));
      });
      inspectorScroll.appendChild(el('div', { className: 'pattern-section' }, [
        el('div', { className: 'pattern-section-title' }, 'Aplicar Paleta Automática'),
        palGrid,
      ]));

      const diag = validatePatternContinuity(draft);
      inspectorScroll.appendChild(el('div', { className: 'pattern-section' }, [
        el('div', { className: 'pattern-section-title' }, 'Encaixe e Continuidade'),
        el('div', { style: { fontSize: '12px', color: diag.isSeamlessValid ? '#4ade80' : '#fbbf24' } },
          diag.isSeamlessValid
            ? 'Todas as emendas e repetições estão contínuas dentro da tolerância geométrica.'
            : diag.issues.map((i) => i.message).join(' ')
        ),
        el('button', {
          className: 'studio-btn',
          onClick: () => {
            const snapped = snapPatternElementsToBorders(draft, 8);
            draft = snapped.pattern;
            onNotify(`${snapped.snappedCount} alinhamento(s) de borda aplicado(s).`);
            refreshAll();
          },
        }, [icon('magnet', 14), 'Ajustar Elementos às Bordas (Snap)']),
      ]));
    }
  }

  function refreshAll() {
    renderToolbars();
    renderTabs();
    renderInspector();
    refreshCanvasOnly();
  }

  // Cleanup window listeners when closed
  const origRemove = backdrop.remove.bind(backdrop);
  backdrop.remove = () => {
    window.removeEventListener('pointermove', onWindowMove);
    window.removeEventListener('pointerup', onWindowUp);
    origRemove();
  };
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) backdrop.remove();
  });

  requestAnimationFrame(() => {
    centerViewport();
    refreshAll();
  });
}
