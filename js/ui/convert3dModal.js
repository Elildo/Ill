import { el } from '../core/dom.js';
import {
  bake3dResultToDocument,
  build3dMesh,
  build3dPreviewSvgMarkup,
  CAMERA_PRESETS_3D,
  DEFAULT_3D_CONFIG,
  extract2dSceneFor3d,
  extractSceneFromMeta3d,
  MATERIAL_3D_OPTIONS,
  MODE_3D_OPTIONS,
  normalize3dConfig,
  project3dMeshTo2d,
  STYLE_PRESETS_3D,
} from '../geometry/convert3dEngine.js';
import { icon } from './icons.js';
import { bindPanelScrollMemory, preserveScrollDuring } from './scrollMemory.js';

function getMeshCacheKey(cfg) {
  return [
    cfg.mode,
    cfg.depth,
    cfg.taper,
    cfg.bevelSize,
    cfg.bevelSegments,
    cfg.bevelProfile,
    cfg.latheSegments,
    cfg.latheAngle,
    cfg.latheAxis,
    cfg.latheOffset,
    cfg.inflateBulge,
    cfg.inflateSteps,
    cfg.inflateDoubleSided ? 1 : 0,
  ].join('|');
}

function getPresetSwatch(preset) {
  if (preset.swatch) return preset.swatch;
  if (preset.id === 'bevelGold') return 'linear-gradient(135deg,#FDE68A,#D97706)';
  if (preset.id === 'chromeMetal') return 'linear-gradient(135deg,#F8FAFC,#475569)';
  if (preset.id === 'glassCrystal') return 'linear-gradient(135deg,rgba(224,242,254,.95),rgba(56,189,248,.45))';
  if (preset.id === 'celToon') return 'linear-gradient(135deg,#38BDF8 50%,#0F172A 50%)';
  if (preset.id === 'inflatePop') return 'linear-gradient(135deg,#C084FC,#6366F1)';
  if (preset.id === 'latheSculpt') return 'linear-gradient(135deg,#34D399,#059669)';
  return 'linear-gradient(135deg,#A78BFA,#4F46E5)';
}

/**
 * Opens the Pure-JS 2D-to-3D Vector Conversion Studio modal.
 * Supports fresh selection of 2D objects OR non-destructive re-editing of an existing 3D group.
 */
export async function openConvert3dModal({
  doc,
  sourceIds = [],
  editingGroupId = null,
  onConfirm,
  onNotify,
}) {
  const editingObj = editingGroupId ? doc?.objects?.[editingGroupId] : null;
  let sceneData = null;

  if (editingObj?.meta3d) {
    sceneData = await extractSceneFromMeta3d(doc, editingObj);
  } else {
    sceneData = await extract2dSceneFor3d(doc, sourceIds);
  }

  if (!sceneData?.ok || sceneData.shapes.length === 0) {
    onNotify?.('Selecione ao menos uma forma, caminho, grupo ou texto válido para converter em 3D.', 'warning');
    return;
  }

  const isMobileQuery = window.matchMedia?.('(max-width: 780px)');
  const checkMobile = () => Boolean(isMobileQuery?.matches);

  let cfg = normalize3dConfig(editingObj?.meta3d?.config || DEFAULT_3D_CONFIG);
  let activePresetId = null;
  let activeTab = 'geometria';
  let previewZoom = 1;
  let stageExpanded = false;
  let autoSpin = false;
  let spinRaf = 0;
  let renderRaf = 0;
  let cachedMesh = build3dMesh(sceneData, cfg);
  let cachedMeshKey = getMeshCacheKey(cfg);
  let lastScrollKey = `modal:c3d:${activeTab}`;
  const liveSliderRefs = new Map();
  let updateLightPadUi = null;

  const backdrop = el('div', { className: 'modal-backdrop c3d-backdrop' });
  const dialog = el('div', { className: 'modal-dialog studio-card c3d-dialog' });

  const stopSpin = () => {
    if (!autoSpin && !spinRaf) return;
    autoSpin = false;
    spinBtn.dataset.active = 'false';
    if (spinRaf) {
      cancelAnimationFrame(spinRaf);
      spinRaf = 0;
    }
  };

  const close = () => {
    stopSpin();
    if (renderRaf) cancelAnimationFrame(renderRaf);
    window.removeEventListener('keydown', onKeyDown);
    backdrop.remove();
  };

  const onKeyDown = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      close();
    }
  };
  window.addEventListener('keydown', onKeyDown);

  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) close();
  });

  // Header
  const resetAllBtn = el(
    'button',
    {
      className: 'icon-btn c3d-header-action',
      title: 'Restaurar parâmetros padrão',
      'aria-label': 'Restaurar parâmetros padrão',
      onClick: () => {
        stopSpin();
        activePresetId = null;
        previewZoom = 1;
        cfg = normalize3dConfig({ ...DEFAULT_3D_CONFIG, replaceOriginal: cfg.replaceOriginal });
        refreshAll();
      },
    },
    icon('rotateCcw', 15)
  );

  const header = el('div', { className: 'modal-header c3d-header' }, [
    el('div', { className: 'c3d-header-lead' }, [
      el('span', { className: 'c3d-header-icon' }, icon('convert3d', 16)),
      el('div', { className: 'c3d-header-copy' }, [
        el('h2', {}, editingObj ? `Editar 3D · ${editingObj.name}` : 'Converter 2D para 3D'),
        el('span', { className: 'c3d-subtitle' }, `${sceneData.shapes.length} contorno(s) vetorial(is)`),
      ]),
    ]),
    el('div', { className: 'c3d-header-actions' }, [
      resetAllBtn,
      el('button', { className: 'icon-btn c3d-close-btn', title: 'Fechar', 'aria-label': 'Fechar', onClick: close }, icon('close', 17)),
    ]),
  ]);

  // Preset strip
  const presetButtons = new Map();
  const presetRow = el('div', { className: 'c3d-preset-strip', role: 'list', 'aria-label': 'Estilos rápidos 3D' });
  STYLE_PRESETS_3D.forEach((p) => {
    const btn = el(
      'button',
      {
        className: 'c3d-preset-chip',
        title: `Aplicar estilo ${p.label}`,
        'data-active': 'false',
        onClick: () => {
          activePresetId = p.id;
          cfg = normalize3dConfig({ ...cfg, ...p.patch });
          refreshAll();
        },
      },
      [
        el('span', { className: 'c3d-swatch-dot', style: { background: getPresetSwatch(p) } }),
        p.label,
      ]
    );
    presetButtons.set(p.id, btn);
    presetRow.appendChild(btn);
  });

  // Preview Stage
  const stageBox = el('div', { className: 'c3d-stage-canvas', title: 'Arraste para girar · Pinça ou scroll para zoom' });
  const hudLabel = el('span', { className: 'c3d-hud-chip font-mono-num' }, '');
  const hudPolyChip = el('span', { className: 'c3d-hud-chip c3d-hud-poly font-mono-num' }, '');

  const resetCamBtn = el(
    'button',
    {
      className: 'c3d-hud-btn',
      title: 'Centralizar câmera e zoom',
      'aria-label': 'Centralizar câmera e zoom',
      onClick: (e) => {
        e.stopPropagation();
        stopSpin();
        previewZoom = 1;
        cfg = normalize3dConfig({
          ...cfg,
          rotX: DEFAULT_3D_CONFIG.rotX,
          rotY: DEFAULT_3D_CONFIG.rotY,
          rotZ: DEFAULT_3D_CONFIG.rotZ,
          fov: DEFAULT_3D_CONFIG.fov,
        });
        syncLiveCameraControls();
        refreshPreview();
      },
    },
    icon('focus', 13)
  );

  const expandStageBtn = el(
    'button',
    {
      className: 'c3d-hud-btn c3d-expand-btn',
      title: 'Expandir visualização 3D',
      'aria-label': 'Expandir visualização 3D',
      'data-active': 'false',
      onClick: (e) => {
        e.stopPropagation();
        stageExpanded = !stageExpanded;
        dialog.dataset.stageExpanded = String(stageExpanded);
        expandStageBtn.dataset.active = String(stageExpanded);
        expandStageBtn.innerHTML = '';
        expandStageBtn.appendChild(icon(stageExpanded ? 'chevronUp' : 'chevronDown', 14));
      },
    },
    icon('chevronDown', 14)
  );

  const spinBtn = el(
    'button',
    {
      className: 'c3d-cam-btn c3d-spin-btn',
      'data-active': 'false',
      title: 'Alternar rotação automática contínua',
      onClick: () => {
        autoSpin = !autoSpin;
        spinBtn.dataset.active = String(autoSpin);
        if (autoSpin) tickSpin();
        else if (spinRaf) {
          cancelAnimationFrame(spinRaf);
          spinRaf = 0;
        }
      },
    },
    [icon('rotateCcw', 12), 'Girar']
  );

  const camButtons = new Map();
  const camBar = el('div', { className: 'c3d-cam-bar', role: 'list', 'aria-label': 'Ângulos de câmera' }, [
    ...CAMERA_PRESETS_3D.map((cp) => {
      const b = el(
        'button',
        {
          className: 'c3d-cam-btn',
          'data-active': 'false',
          onClick: () => {
            stopSpin();
            cfg = normalize3dConfig({
              ...cfg,
              rotX: cp.rotX,
              rotY: cp.rotY,
              rotZ: cp.rotZ,
              projection: cp.projection,
              fov: cp.fov,
            });
            syncLiveCameraControls();
            refreshPreview();
            if (activeTab === 'camera') renderControls();
          },
        },
        cp.label
      );
      camButtons.set(cp.id, { btn: b, preset: cp });
      return b;
    }),
    el(
      'button',
      {
        className: 'c3d-cam-btn',
        title: 'Girar objeto 90° no eixo Y',
        onClick: () => {
          stopSpin();
          let nextY = cfg.rotY + 90;
          if (nextY > 180) nextY -= 360;
          cfg = { ...cfg, rotY: Math.round(nextY) };
          syncLiveCameraControls();
          refreshPreview();
        },
      },
      '+90°'
    ),
    spinBtn,
  ]);

  const stageFrame = el('div', { className: 'c3d-stage-frame' }, [
    stageBox,
    el('div', { className: 'c3d-hud-top' }, [
      hudPolyChip,
      el('div', { className: 'c3d-hud-actions' }, [resetCamBtn, expandStageBtn]),
    ]),
    el('div', { className: 'c3d-hud-overlay' }, [
      hudLabel,
      el('span', { className: 'c3d-hud-hint' }, checkMobile() ? 'Arraste · Pinça zoom' : 'Arraste p/ orbitar · Scroll zoom'),
    ]),
  ]);

  const viewportPane = el('div', { className: 'c3d-viewport-pane' }, [
    presetRow,
    stageFrame,
    camBar,
  ]);

  // Multi-touch Orbit + Pinch-to-Zoom + Double-tap Reset
  const activePointers = new Map();
  let dragOrbit = null;
  let pinchState = null;
  let lastTapTime = 0;

  const getPinchDist = () => {
    const pts = Array.from(activePointers.values());
    if (pts.length < 2) return 0;
    return Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
  };

  stageBox.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    stopSpin();
    stageBox.setPointerCapture?.(e.pointerId);
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (activePointers.size === 1) {
      const now = performance.now();
      if (now - lastTapTime < 280) {
        previewZoom = 1;
        cfg = normalize3dConfig({
          ...cfg,
          rotX: DEFAULT_3D_CONFIG.rotX,
          rotY: DEFAULT_3D_CONFIG.rotY,
          rotZ: DEFAULT_3D_CONFIG.rotZ,
        });
        syncLiveCameraControls();
        refreshPreview();
        lastTapTime = 0;
        return;
      }
      lastTapTime = now;
      dragOrbit = {
        startX: e.clientX,
        startY: e.clientY,
        origRotY: cfg.rotY,
        origRotX: cfg.rotX,
      };
      pinchState = null;
      stageBox.dataset.dragging = 'true';
    } else if (activePointers.size === 2) {
      dragOrbit = null;
      pinchState = {
        startDist: Math.max(12, getPinchDist()),
        startZoom: previewZoom,
      };
    }
  });

  stageBox.addEventListener('pointermove', (e) => {
    if (!activePointers.has(e.pointerId)) return;
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (activePointers.size >= 2 && pinchState) {
      const dist = getPinchDist();
      previewZoom = Math.max(0.55, Math.min(2.25, pinchState.startZoom * (dist / pinchState.startDist)));
      schedulePreviewRender();
      return;
    }

    if (!dragOrbit) return;
    const dx = e.clientX - dragOrbit.startX;
    const dy = e.clientY - dragOrbit.startY;
    const wrapAngle = (deg) => (((deg + 180) % 360) + 360) % 360 - 180;
    cfg = {
      ...cfg,
      rotY: Math.round(wrapAngle(dragOrbit.origRotY + dx * 0.65)),
      rotX: Math.max(-180, Math.min(180, Math.round(dragOrbit.origRotX + dy * 0.55))),
    };
    syncLiveCameraControls();
    schedulePreviewRender();
  });

  const endPointer = (e) => {
    activePointers.delete(e.pointerId);
    if (activePointers.size < 2) pinchState = null;
    if (activePointers.size === 0) {
      dragOrbit = null;
      delete stageBox.dataset.dragging;
    }
  };
  stageBox.addEventListener('pointerup', endPointer);
  stageBox.addEventListener('pointercancel', endPointer);

  stageBox.addEventListener('wheel', (e) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.09 : 0.92;
    previewZoom = Math.max(0.55, Math.min(2.25, previewZoom * factor));
    schedulePreviewRender();
  }, { passive: false });

  // Controls Pane
  const tabStrip = el('div', { className: 'tab-strip c3d-tabs', role: 'tablist' });
  const controlsScroll = el('div', { className: 'c3d-controls-scroll panel-scroll' });
  bindPanelScrollMemory(controlsScroll, lastScrollKey, { restore: false });

  const controlsPane = el('div', { className: 'c3d-controls-pane' }, [
    tabStrip,
    controlsScroll,
  ]);

  const workspace = el('div', { className: 'c3d-workspace' }, [
    viewportPane,
    controlsPane,
  ]);

  // Footer
  const statsSpan = el('span', { className: 'c3d-footer-stats font-mono-num' }, '');
  const confirmBtn = el(
    'button',
    {
      className: 'studio-btn primary c3d-confirm-btn',
      onClick: () => {
        const result = bake3dResultToDocument(doc, sourceIds, sceneData, cfg, {
          editingGroupId: editingObj ? editingObj.id : null,
        });
        close();
        onConfirm?.(result);
      },
    },
    [
      icon('convert3d', 14),
      el('span', { className: 'c3d-cta-desktop' }, editingObj ? 'Atualizar Objeto 3D' : 'Gerar Objeto 3D Vetorial'),
      el('span', { className: 'c3d-cta-mobile' }, editingObj ? 'Atualizar 3D' : 'Gerar 3D'),
    ]
  );

  const footer = el('div', { className: 'modal-footer c3d-footer' }, [
    statsSpan,
    el('div', { className: 'c3d-footer-btns' }, [
      el('button', { className: 'studio-btn c3d-cancel-btn', onClick: close }, 'Cancelar'),
      confirmBtn,
    ]),
  ]);

  dialog.append(header, workspace, footer);
  backdrop.appendChild(dialog);
  document.body.appendChild(backdrop);

  function ensureMeshFresh() {
    const key = getMeshCacheKey(cfg);
    if (key !== cachedMeshKey) {
      cachedMeshKey = key;
      cachedMesh = build3dMesh(sceneData, cfg);
    }
    return cachedMesh;
  }

  function syncHeaderChips() {
    presetButtons.forEach((btn, id) => {
      btn.dataset.active = String(activePresetId === id);
    });
    camButtons.forEach(({ btn, preset }) => {
      const match =
        Math.abs(cfg.rotX - preset.rotX) < 1.5 &&
        Math.abs(cfg.rotY - preset.rotY) < 1.5 &&
        Math.abs(cfg.rotZ - preset.rotZ) < 1.5 &&
        cfg.projection === preset.projection;
      btn.dataset.active = String(match);
    });
  }

  function syncLiveCameraControls() {
    const rx = liveSliderRefs.get('rotX');
    if (rx) {
      rx.input.value = String(Math.round(cfg.rotX));
      rx.valEl.textContent = `${Math.round(cfg.rotX)}°`;
    }
    const ry = liveSliderRefs.get('rotY');
    if (ry) {
      ry.input.value = String(Math.round(cfg.rotY));
      ry.valEl.textContent = `${Math.round(cfg.rotY)}°`;
    }
    const rz = liveSliderRefs.get('rotZ');
    if (rz) {
      rz.input.value = String(Math.round(cfg.rotZ));
      rz.valEl.textContent = `${Math.round(cfg.rotZ)}°`;
    }
    const az = liveSliderRefs.get('lightAzimuth');
    if (az) {
      az.input.value = String(Math.round(cfg.lightAzimuth));
      az.valEl.textContent = `${Math.round(cfg.lightAzimuth)}°`;
    }
    const elv = liveSliderRefs.get('lightElevation');
    if (elv) {
      elv.input.value = String(Math.round(cfg.lightElevation));
      elv.valEl.textContent = `${Math.round(cfg.lightElevation)}°`;
    }
    updateLightPadUi?.();
  }

  function refreshPreview() {
    const mesh = ensureMeshFresh();
    // Single projection pass shared by both SVG markup and stats HUD
    const proj = project3dMeshTo2d(sceneData, cfg, { mesh });
    stageBox.innerHTML = build3dPreviewSvgMarkup(sceneData, cfg, 560, 380, {
      mesh,
      proj,
      zoom: previewZoom,
    });
    const modeLabel = MODE_3D_OPTIONS.find((m) => m.id === cfg.mode)?.label || cfg.mode;
    const zoomStr = Math.abs(previewZoom - 1) > 0.04 ? ` · ${Math.round(previewZoom * 100)}%` : '';
    hudLabel.textContent = `X ${Math.round(cfg.rotX)}° · Y ${Math.round(cfg.rotY)}°${zoomStr}`;
    hudPolyChip.textContent = `${proj.faces.length} faces`;
    statsSpan.textContent = `${modeLabel} · ${proj.faces.length} faces visíveis · ${mesh.faces.length} polígonos`;
    syncHeaderChips();
  }

  function schedulePreviewRender() {
    if (renderRaf) return;
    renderRaf = requestAnimationFrame(() => {
      renderRaf = 0;
      refreshPreview();
    });
  }

  function tickSpin() {
    if (!autoSpin || !backdrop.isConnected) return;
    let nextY = cfg.rotY + 1.1;
    if (nextY > 180) nextY -= 360;
    cfg = { ...cfg, rotY: nextY };
    syncLiveCameraControls();
    refreshPreview();
    spinRaf = requestAnimationFrame(tickSpin);
  }

  function makeSliderRow(key, label, value, min, max, step, unit, onChangeVal) {
    const formatted = step < 1 ? Number(value).toFixed(2) : String(Math.round(value));
    const valEl = el('span', { className: 'font-mono-num c3d-slider-val' }, `${formatted}${unit}`);
    const input = el('input', {
      type: 'range',
      min: String(min),
      max: String(max),
      step: String(step),
      value: String(value),
      className: 'c3d-range',
      onInput: (e) => {
        const v = Number(e.target.value);
        activePresetId = null;
        valEl.textContent = `${step < 1 ? v.toFixed(2) : Math.round(v)}${unit}`;
        onChangeVal(v);
        if (key === 'lightAzimuth' || key === 'lightElevation') updateLightPadUi?.();
        schedulePreviewRender();
      },
    });
    if (key) {
      liveSliderRefs.set(key, { input, valEl, step, unit });
    }
    return el('div', { className: 'c3d-control-row' }, [
      el('div', { className: 'c3d-control-head' }, [
        el('span', {}, label),
        valEl,
      ]),
      input,
    ]);
  }

  function makeLightDirectionPad() {
    const pad = el('div', { className: 'c3d-light-pad', title: 'Arraste para posicionar a direção da luz 3D' });
    const orb = el('div', { className: 'c3d-light-orb' });
    const readout = el('div', { className: 'c3d-light-readout font-mono-num' }, '');
    pad.append(el('div', { className: 'c3d-light-cross-h' }), el('div', { className: 'c3d-light-cross-v' }), orb, readout);

    const syncOrb = () => {
      // Map azimuth (-180..180) and elevation (5..88) to polar disk coordinates
      const azRad = (cfg.lightAzimuth * Math.PI) / 180;
      const dist = Math.max(0.06, Math.min(1, 1 - (cfg.lightElevation - 5) / 83));
      const xPct = 50 + Math.sin(azRad) * dist * 40;
      const yPct = 50 - Math.cos(azRad) * dist * 40;
      orb.style.left = `${xPct.toFixed(1)}%`;
      orb.style.top = `${yPct.toFixed(1)}%`;
      readout.textContent = `Az ${Math.round(cfg.lightAzimuth)}° · El ${Math.round(cfg.lightElevation)}°`;
    };
    updateLightPadUi = syncOrb;
    syncOrb();

    const applyPointer = (clientX, clientY) => {
      const rect = pad.getBoundingClientRect();
      const nx = (clientX - (rect.left + rect.width * 0.5)) / (rect.width * 0.42);
      const ny = (clientY - (rect.top + rect.height * 0.5)) / (rect.height * 0.42);
      const r = Math.min(1, Math.hypot(nx, ny));
      const az = Math.round((Math.atan2(nx, -ny) * 180) / Math.PI);
      const elev = Math.round(5 + (1 - r) * 83);
      activePresetId = null;
      cfg = {
        ...cfg,
        lightAzimuth: Math.max(-180, Math.min(180, az)),
        lightElevation: Math.max(5, Math.min(88, elev)),
      };
      syncLiveCameraControls();
      schedulePreviewRender();
    };

    let draggingLight = false;
    pad.addEventListener('pointerdown', (e) => {
      draggingLight = true;
      pad.setPointerCapture?.(e.pointerId);
      applyPointer(e.clientX, e.clientY);
    });
    pad.addEventListener('pointermove', (e) => {
      if (!draggingLight) return;
      applyPointer(e.clientX, e.clientY);
    });
    const endLight = () => {
      draggingLight = false;
    };
    pad.addEventListener('pointerup', endLight);
    pad.addEventListener('pointercancel', endLight);

    return el('div', { className: 'c3d-light-widget' }, [
      pad,
      el('div', { className: 'c3d-light-sliders' }, [
        makeSliderRow('lightAzimuth', 'Azimute', Math.round(cfg.lightAzimuth), -180, 180, 2, '°', (v) => {
          cfg = { ...cfg, lightAzimuth: v };
        }),
        makeSliderRow('lightElevation', 'Elevação', Math.round(cfg.lightElevation), 5, 88, 1, '°', (v) => {
          cfg = { ...cfg, lightElevation: v };
        }),
      ]),
    ]);
  }

  function renderTabs() {
    tabStrip.innerHTML = '';
    const defs = [
      ['geometria', 'Geometria', 'convert3d'],
      ['camera', 'Câmera & Luz', 'sun'],
      ['material', 'Material', 'palette'],
    ];
    defs.forEach(([id, label, iconName]) => {
      tabStrip.appendChild(
        el(
          'button',
          {
            className: 'tab-btn c3d-tab-btn',
            role: 'tab',
            'aria-selected': String(activeTab === id),
            'data-active': String(activeTab === id),
            onClick: () => {
              activeTab = id;
              renderTabs();
              renderControls();
            },
          },
          [icon(iconName, 14), el('span', {}, label)]
        )
      );
    });
  }

  function renderControls() {
    const prevKey = lastScrollKey;
    const nextKey = `modal:c3d:${activeTab}`;
    lastScrollKey = nextKey;
    preserveScrollDuring(controlsScroll, nextKey, renderControlsContent, prevKey);
  }

  function renderControlsContent() {
    controlsScroll.innerHTML = '';
    liveSliderRefs.clear();
    updateLightPadUi = null;

    if (activeTab === 'geometria') {
      controlsScroll.appendChild(el('div', { className: 'c3d-section-title' }, 'Modo de Conversão 3D'));
      const modeGrid = el('div', { className: 'c3d-mode-grid' });
      MODE_3D_OPTIONS.forEach((m) => {
        modeGrid.appendChild(
          el(
            'button',
            {
              className: 'c3d-mode-card',
              'data-active': String(cfg.mode === m.id),
              onClick: () => {
                activePresetId = null;
                cfg = normalize3dConfig({ ...cfg, mode: m.id });
                refreshAll();
              },
            },
            [
              el('strong', {}, m.label),
              el('span', {}, m.desc),
            ]
          )
        );
      });
      controlsScroll.appendChild(modeGrid);

      if (cfg.mode === 'extrude') {
        controlsScroll.append(
          makeSliderRow('depth', 'Profundidade 3D', cfg.depth, 4, 360, 2, ' px', (v) => {
            cfg = normalize3dConfig({ ...cfg, depth: v });
          }),
          makeSliderRow('taper', 'Afinação da Base (Taper)', Number(cfg.taper.toFixed(2)), 0.4, 1.4, 0.02, '×', (v) => {
            cfg = normalize3dConfig({ ...cfg, taper: v });
          })
        );
      } else if (cfg.mode === 'bevel') {
        controlsScroll.append(
          makeSliderRow('depth', 'Profundidade Total', cfg.depth, 10, 360, 2, ' px', (v) => {
            cfg = normalize3dConfig({ ...cfg, depth: v });
          }),
          makeSliderRow('bevelSize', 'Tamanho do Chanfro', cfg.bevelSize, 1, 40, 1, ' px', (v) => {
            cfg = normalize3dConfig({ ...cfg, bevelSize: v });
          }),
          makeSliderRow('bevelSegments', 'Subdivisões do Chanfro', cfg.bevelSegments, 1, 5, 1, '', (v) => {
            cfg = normalize3dConfig({ ...cfg, bevelSegments: v });
          }),
          el('div', { className: 'c3d-control-row' }, [
            el('div', { className: 'c3d-control-head' }, el('span', {}, 'Perfil do Chanfro')),
            el('div', { className: 'grid-4' }, [
              ['round', 'Redondo'],
              ['straight', '45°'],
              ['concave', 'Côncavo'],
              ['stepped', 'Degrau'],
            ].map(([pid, plabel]) =>
              el(
                'button',
                {
                  className: `studio-btn c3d-seg-btn ${cfg.bevelProfile === pid ? 'primary' : ''}`,
                  onClick: () => {
                    activePresetId = null;
                    cfg = normalize3dConfig({ ...cfg, bevelProfile: pid });
                    refreshAll();
                  },
                },
                plabel
              )
            )),
          ])
        );
      } else if (cfg.mode === 'lathe') {
        controlsScroll.append(
          makeSliderRow('latheSegments', 'Segmentos Radiais', cfg.latheSegments, 8, 48, 2, '', (v) => {
            cfg = normalize3dConfig({ ...cfg, latheSegments: v });
          }),
          makeSliderRow('latheAngle', 'Ângulo de Revolução', cfg.latheAngle, 45, 360, 5, '°', (v) => {
            cfg = normalize3dConfig({ ...cfg, latheAngle: v });
          }),
          makeSliderRow('latheOffset', 'Afastamento do Eixo (Anel)', cfg.latheOffset, 0, 140, 2, ' px', (v) => {
            cfg = normalize3dConfig({ ...cfg, latheOffset: v });
          }),
          el('div', { className: 'c3d-control-row' }, [
            el('div', { className: 'c3d-control-head' }, el('span', {}, 'Eixo do Torno')),
            el('div', { className: 'grid-3' }, [
              ['left', 'Esquerda'],
              ['center', 'Centro'],
              ['right', 'Direita'],
            ].map(([aid, alabel]) =>
              el(
                'button',
                {
                  className: `studio-btn c3d-seg-btn ${cfg.latheAxis === aid ? 'primary' : ''}`,
                  onClick: () => {
                    activePresetId = null;
                    cfg = normalize3dConfig({ ...cfg, latheAxis: aid });
                    refreshAll();
                  },
                },
                alabel
              )
            )),
          ])
        );
      } else if (cfg.mode === 'inflate') {
        controlsScroll.append(
          makeSliderRow('inflateBulge', 'Volume / Relevo (Bulge)', cfg.inflateBulge, 4, 120, 2, ' px', (v) => {
            cfg = normalize3dConfig({ ...cfg, inflateBulge: v });
          }),
          makeSliderRow('inflateSteps', 'Anéis de Curvatura', cfg.inflateSteps, 2, 6, 1, '', (v) => {
            cfg = normalize3dConfig({ ...cfg, inflateSteps: v });
          }),
          makeSliderRow('depth', 'Borda Lateral', cfg.depth, 4, 120, 2, ' px', (v) => {
            cfg = normalize3dConfig({ ...cfg, depth: v });
          }),
          el('label', { className: 'checkbox-row c3d-checkbox' }, [
            el('input', {
              type: 'checkbox',
              checked: cfg.inflateDoubleSided,
              onChange: (e) => {
                activePresetId = null;
                cfg = { ...cfg, inflateDoubleSided: e.target.checked };
                refreshPreview();
              },
            }),
            'Inflar frente e verso (desmarque para selo/ícone plano atrás)',
          ])
        );
      }

      if (!editingObj) {
        controlsScroll.appendChild(
          el('label', { className: 'checkbox-row c3d-checkbox' }, [
            el('input', {
              type: 'checkbox',
              checked: cfg.replaceOriginal,
              onChange: (e) => {
                cfg = { ...cfg, replaceOriginal: e.target.checked };
              },
            }),
            'Substituir objeto(s) 2D originais no documento',
          ])
        );
      }
    } else if (activeTab === 'camera') {
      controlsScroll.append(
        el('div', { className: 'c3d-section-title' }, 'Projeção & Câmera'),
        el('div', { className: 'grid-2', style: { marginBottom: '2px' } }, [
          el(
            'button',
            {
              className: `studio-btn c3d-seg-btn ${cfg.projection === 'perspective' ? 'primary' : ''}`,
              onClick: () => {
                cfg = normalize3dConfig({ ...cfg, projection: 'perspective' });
                refreshAll();
              },
            },
            'Perspectiva'
          ),
          el(
            'button',
            {
              className: `studio-btn c3d-seg-btn ${cfg.projection === 'ortho' ? 'primary' : ''}`,
              onClick: () => {
                cfg = normalize3dConfig({ ...cfg, projection: 'ortho' });
                refreshAll();
              },
            },
            'Ortográfica / Iso'
          ),
        ]),
        makeSliderRow('rotX', 'Rotação X (Inclinação)', Math.round(cfg.rotX), -180, 180, 1, '°', (v) => {
          cfg = { ...cfg, rotX: v };
        }),
        makeSliderRow('rotY', 'Rotação Y (Giro)', Math.round(cfg.rotY), -180, 180, 1, '°', (v) => {
          cfg = { ...cfg, rotY: v };
        }),
        makeSliderRow('rotZ', 'Rotação Z (Rolagem)', Math.round(cfg.rotZ), -180, 180, 1, '°', (v) => {
          cfg = { ...cfg, rotZ: v };
        })
      );
      if (cfg.projection === 'perspective') {
        controlsScroll.appendChild(
          makeSliderRow('fov', 'Abertura Focal (FOV)', cfg.fov, 18, 95, 1, '°', (v) => {
            cfg = normalize3dConfig({ ...cfg, fov: v });
          })
        );
      }
      controlsScroll.append(
        el('div', { className: 'c3d-section-title', style: { marginTop: '4px' } }, 'Direção da Luz'),
        makeLightDirectionPad(),
        el('div', { className: 'c3d-section-title', style: { marginTop: '4px' } }, 'Intensidades de Estúdio'),
        makeSliderRow('ambient', 'Luz Ambiente', Number(cfg.ambient.toFixed(2)), 0.05, 0.85, 0.02, '', (v) => {
          cfg = { ...cfg, ambient: v };
        }),
        makeSliderRow('diffuse', 'Luz Difusa', Number(cfg.diffuse.toFixed(2)), 0.05, 1.3, 0.05, '', (v) => {
          cfg = { ...cfg, diffuse: v };
        }),
        makeSliderRow('specular', 'Brilho Especular', Number(cfg.specular.toFixed(2)), 0, 1.2, 0.05, '', (v) => {
          cfg = { ...cfg, specular: v };
        }),
        makeSliderRow('shininess', 'Foco do Reflexo', Math.round(cfg.shininess), 4, 96, 2, '', (v) => {
          cfg = { ...cfg, shininess: v };
        }),
        makeSliderRow('rimLight', 'Contraluz (Rim Light)', Number(cfg.rimLight.toFixed(2)), 0, 1, 0.04, '', (v) => {
          cfg = { ...cfg, rimLight: v };
        })
      );
    } else if (activeTab === 'material') {
      controlsScroll.appendChild(el('div', { className: 'c3d-section-title' }, 'Acabamento & Material'));
      const matGrid = el('div', { className: 'c3d-mode-grid c3d-material-grid' });
      MATERIAL_3D_OPTIONS.forEach((mat) => {
        matGrid.appendChild(
          el(
            'button',
            {
              className: 'c3d-mode-card c3d-mat-card',
              'data-active': String(cfg.material === mat.id),
              onClick: () => {
                activePresetId = null;
                cfg = normalize3dConfig({
                  ...cfg,
                  material: mat.id,
                  showEdges: mat.id === 'wireframe' || mat.id === 'cel' ? true : cfg.showEdges,
                });
                refreshAll();
              },
            },
            [
              el('span', { className: 'c3d-mat-swatch', style: { background: mat.swatch } }),
              el('div', { className: 'c3d-mat-copy' }, [
                el('strong', {}, mat.label),
                el('span', {}, mat.desc),
              ]),
            ]
          )
        );
      });
      controlsScroll.appendChild(matGrid);

      const renderColorModeRow = (title, modeKey, customKey, autoLabel) => {
        const isCustom = cfg[modeKey] === 'custom';
        return el('div', { className: 'c3d-color-row' }, [
          el('span', { className: 'c3d-color-label' }, title),
          el('div', { className: 'c3d-color-controls' }, [
            el(
              'button',
              {
                className: `studio-btn c3d-mini-btn ${!isCustom ? 'primary' : ''}`,
                onClick: () => {
                  activePresetId = null;
                  cfg = { ...cfg, [modeKey]: modeKey === 'baseColorMode' ? 'object' : 'auto' };
                  refreshAll();
                },
              },
              autoLabel
            ),
            el(
              'button',
              {
                className: `studio-btn c3d-mini-btn ${isCustom ? 'primary' : ''}`,
                onClick: () => {
                  activePresetId = null;
                  cfg = { ...cfg, [modeKey]: 'custom' };
                  refreshAll();
                },
              },
              'Fixa'
            ),
            isCustom
              ? el('input', {
                  type: 'color',
                  value: cfg[customKey],
                  className: 'c3d-color-swatch',
                  onInput: (e) => {
                    activePresetId = null;
                    cfg = { ...cfg, [customKey]: e.target.value };
                    schedulePreviewRender();
                  },
                })
              : null,
          ].filter(Boolean)),
        ]);
      };

      controlsScroll.append(
        el('div', { className: 'c3d-section-title', style: { marginTop: '4px' } }, 'Cores das Faces'),
        renderColorModeRow('Face Frontal', 'baseColorMode', 'customBaseColor', 'Do Objeto'),
        renderColorModeRow('Laterais 3D', 'sideColorMode', 'customSideColor', 'Auto'),
        (cfg.mode === 'bevel' || cfg.mode === 'inflate')
          ? renderColorModeRow('Chanfro / Borda', 'bevelColorMode', 'customBevelColor', 'Auto')
          : null,
        el('div', { className: 'c3d-section-title', style: { marginTop: '4px' } }, 'Arestas & Sombra'),
        el('label', { className: 'checkbox-row c3d-checkbox' }, [
          el('input', {
            type: 'checkbox',
            checked: cfg.showEdges,
            onChange: (e) => {
              activePresetId = null;
              cfg = { ...cfg, showEdges: e.target.checked };
              refreshAll();
            },
          }),
          'Exibir arestas vetoriais visíveis',
        ]),
        cfg.showEdges
          ? el('div', { className: 'c3d-color-row' }, [
              el('span', { className: 'c3d-color-label' }, 'Cor das Arestas'),
              el('input', {
                type: 'color',
                value: cfg.edgeColor,
                className: 'c3d-color-swatch',
                onInput: (e) => {
                  cfg = { ...cfg, edgeColor: e.target.value };
                  schedulePreviewRender();
                },
              }),
            ])
          : null,
        cfg.showEdges
          ? makeSliderRow('edgeWidth', 'Espessura das Arestas', Number(cfg.edgeWidth.toFixed(1)), 0.4, 3.0, 0.1, ' px', (v) => {
              cfg = { ...cfg, edgeWidth: v };
            })
          : null,
        cfg.showEdges
          ? makeSliderRow('edgeOpacity', 'Opacidade das Arestas', Number(cfg.edgeOpacity.toFixed(2)), 0.05, 1.0, 0.05, '', (v) => {
              cfg = { ...cfg, edgeOpacity: v };
            })
          : null,
        el('label', { className: 'checkbox-row c3d-checkbox' }, [
          el('input', {
            type: 'checkbox',
            checked: cfg.groundShadow,
            onChange: (e) => {
              cfg = { ...cfg, groundShadow: e.target.checked };
              refreshAll();
            },
          }),
          'Incluir sombra suave no solo',
        ]),
        cfg.groundShadow
          ? makeSliderRow('groundShadowOpacity', 'Intensidade da Sombra', Number(cfg.groundShadowOpacity.toFixed(2)), 0.05, 0.68, 0.02, '', (v) => {
              cfg = { ...cfg, groundShadowOpacity: v };
            })
          : null
      );
    }
  }

  function refreshAll() {
    renderTabs();
    renderControls();
    refreshPreview();
  }

  refreshAll();
}
