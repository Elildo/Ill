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

  let cfg = normalize3dConfig(editingObj?.meta3d?.config || DEFAULT_3D_CONFIG);
  let activeTab = 'geometria';
  let autoSpin = false;
  let spinRaf = 0;
  let renderRaf = 0;
  let cachedMesh = build3dMesh(sceneData, cfg);
  let cachedMeshKey = `${cfg.mode}|${cfg.depth}|${cfg.bevelSize}|${cfg.bevelSegments}|${cfg.bevelProfile}|${cfg.latheSegments}|${cfg.latheAngle}|${cfg.latheAxis}|${cfg.inflateBulge}|${cfg.inflateSteps}`;
  let lastScrollKey = `modal:c3d:${activeTab}`;

  const backdrop = el('div', { className: 'modal-backdrop' });
  const dialog = el('div', { className: 'modal-dialog studio-card c3d-dialog' });

  const close = () => {
    if (spinRaf) cancelAnimationFrame(spinRaf);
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
  const presetRow = el('div', { className: 'c3d-preset-strip' });
  STYLE_PRESETS_3D.forEach((p) => {
    presetRow.appendChild(
      el(
        'button',
        {
          className: 'c3d-preset-chip',
          title: `Aplicar estilo ${p.label}`,
          onClick: () => {
            cfg = normalize3dConfig({ ...cfg, ...p.patch });
            refreshAll();
          },
        },
        p.label
      )
    );
  });

  const header = el('div', { className: 'modal-header' }, [
    el('div', { style: { display: 'flex', alignItems: 'center', gap: '8px' } }, [
      el('span', { className: 'c3d-header-icon' }, icon('convert3d', 16)),
      el('div', { style: { display: 'flex', flexDirection: 'column', gap: '1px' } }, [
        el('h2', {}, editingObj ? `Editar 3D · ${editingObj.name}` : 'Converter 2D para 3D'),
        el('span', { className: 'c3d-subtitle' }, `${sceneData.shapes.length} contorno(s) vetorial(is) • Motor 3D JavaScript`),
      ]),
    ]),
    el('button', { className: 'icon-btn', title: 'Fechar', onClick: close }, icon('close', 16)),
  ]);

  // Preview Stage
  const stageBox = el('div', { className: 'c3d-stage-canvas', title: 'Arraste para girar o objeto em 3D' });
  const hudLabel = el('span', { className: 'c3d-hud-chip font-mono-num' }, '');
  const spinBtn = el(
    'button',
    {
      className: 'c3d-cam-btn',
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

  const camBar = el('div', { className: 'c3d-cam-bar' }, [
    ...CAMERA_PRESETS_3D.map((cp) =>
      el(
        'button',
        {
          className: 'c3d-cam-btn',
          onClick: () => {
            cfg = normalize3dConfig({
              ...cfg,
              rotX: cp.rotX,
              rotY: cp.rotY,
              rotZ: cp.rotZ,
              projection: cp.projection,
              fov: cp.fov,
            });
            refreshPreview();
            if (activeTab === 'camera') renderControls();
          },
        },
        cp.label
      )
    ),
    spinBtn,
  ]);

  const viewportPane = el('div', { className: 'c3d-viewport-pane' }, [
    presetRow,
    el('div', { className: 'c3d-stage-frame' }, [
      stageBox,
      el('div', { className: 'c3d-hud-overlay' }, [
        hudLabel,
        el('span', { className: 'c3d-hud-hint' }, 'Arraste para orbitar'),
      ]),
    ]),
    camBar,
  ]);

  // Interactive Pointer Orbit on Preview Stage
  let dragOrbit = null;
  stageBox.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    if (autoSpin) {
      autoSpin = false;
      spinBtn.dataset.active = 'false';
      if (spinRaf) {
        cancelAnimationFrame(spinRaf);
        spinRaf = 0;
      }
    }
    stageBox.setPointerCapture?.(e.pointerId);
    dragOrbit = {
      startX: e.clientX,
      startY: e.clientY,
      origRotY: cfg.rotY,
      origRotX: cfg.rotX,
    };
    stageBox.dataset.dragging = 'true';
  });

  stageBox.addEventListener('pointermove', (e) => {
    if (!dragOrbit) return;
    const dx = e.clientX - dragOrbit.startX;
    const dy = e.clientY - dragOrbit.startY;
    const wrapAngle = (deg) => {
      let a = ((deg + 180) % 360 + 360) % 360 - 180;
      return Math.round(a);
    };
    cfg = {
      ...cfg,
      rotY: wrapAngle(dragOrbit.origRotY + dx * 0.65),
      rotX: Math.max(-180, Math.min(180, Math.round(dragOrbit.origRotX + dy * 0.55))),
    };
    schedulePreviewRender();
  });

  const endOrbitDrag = () => {
    if (!dragOrbit) return;
    dragOrbit = null;
    delete stageBox.dataset.dragging;
    if (activeTab === 'camera') renderControls();
  };
  stageBox.addEventListener('pointerup', endOrbitDrag);
  stageBox.addEventListener('pointercancel', endOrbitDrag);

  // Controls Pane
  const tabStrip = el('div', { className: 'tab-strip c3d-tabs' });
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
      className: 'studio-btn primary',
      onClick: () => {
        const result = bake3dResultToDocument(doc, sourceIds, sceneData, cfg, {
          editingGroupId: editingObj ? editingObj.id : null,
        });
        close();
        onConfirm?.(result);
      },
    },
    [icon('convert3d', 14), editingObj ? 'Atualizar Objeto 3D' : 'Gerar Objeto 3D Vetorial']
  );

  const footer = el('div', { className: 'modal-footer c3d-footer' }, [
    statsSpan,
    el('div', { style: { display: 'flex', gap: '8px' } }, [
      el('button', { className: 'studio-btn', onClick: close }, 'Cancelar'),
      confirmBtn,
    ]),
  ]);

  dialog.append(header, workspace, footer);
  backdrop.appendChild(dialog);
  document.body.appendChild(backdrop);

  function ensureMeshFresh() {
    const key = `${cfg.mode}|${cfg.depth}|${cfg.bevelSize}|${cfg.bevelSegments}|${cfg.bevelProfile}|${cfg.latheSegments}|${cfg.latheAngle}|${cfg.latheAxis}|${cfg.inflateBulge}|${cfg.inflateSteps}`;
    if (key !== cachedMeshKey) {
      cachedMeshKey = key;
      cachedMesh = build3dMesh(sceneData, cfg);
    }
    return cachedMesh;
  }

  function refreshPreview() {
    const mesh = ensureMeshFresh();
    const svg = build3dPreviewSvgMarkup(sceneData, cfg, 560, 380);
    stageBox.innerHTML = svg;
    const proj = project3dMeshTo2d(sceneData, cfg, { mesh });
    const modeLabel = MODE_3D_OPTIONS.find((m) => m.id === cfg.mode)?.label || cfg.mode;
    hudLabel.textContent = `X ${Math.round(cfg.rotX)}° · Y ${Math.round(cfg.rotY)}° · Z ${Math.round(cfg.rotZ)}°`;
    statsSpan.textContent = `${modeLabel} · ${proj.faces.length} faces visíveis · ${mesh.faces.length} polígonos`;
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
    refreshPreview();
    spinRaf = requestAnimationFrame(tickSpin);
  }

  function makeSliderRow(label, value, min, max, step, unit, onChangeVal) {
    const valEl = el('span', { className: 'font-mono-num c3d-slider-val' }, `${value}${unit}`);
    const input = el('input', {
      type: 'range',
      min: String(min),
      max: String(max),
      step: String(step),
      value: String(value),
      className: 'c3d-range',
      onInput: (e) => {
        const v = Number(e.target.value);
        valEl.textContent = `${step < 1 ? v.toFixed(2) : Math.round(v)}${unit}`;
        onChangeVal(v);
        schedulePreviewRender();
      },
    });
    return el('div', { className: 'c3d-control-row' }, [
      el('div', { className: 'c3d-control-head' }, [
        el('span', {}, label),
        valEl,
      ]),
      input,
    ]);
  }

  function renderTabs() {
    tabStrip.innerHTML = '';
    const defs = [
      ['geometria', 'Geometria'],
      ['camera', 'Câmera & Luz'],
      ['material', 'Material & Cores'],
    ];
    defs.forEach(([id, label]) => {
      tabStrip.appendChild(
        el(
          'button',
          {
            className: 'tab-btn',
            style: { flex: '1', justifyContent: 'center' },
            'data-active': String(activeTab === id),
            onClick: () => {
              activeTab = id;
              renderTabs();
              renderControls();
            },
          },
          label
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
          makeSliderRow('Profundidade 3D', cfg.depth, 4, 360, 2, ' px', (v) => {
            cfg = normalize3dConfig({ ...cfg, depth: v });
          })
        );
      } else if (cfg.mode === 'bevel') {
        controlsScroll.append(
          makeSliderRow('Profundidade Total', cfg.depth, 10, 360, 2, ' px', (v) => {
            cfg = normalize3dConfig({ ...cfg, depth: v });
          }),
          makeSliderRow('Tamanho do Chanfro', cfg.bevelSize, 1, 40, 1, ' px', (v) => {
            cfg = normalize3dConfig({ ...cfg, bevelSize: v });
          }),
          makeSliderRow('Subdivisões do Chanfro', cfg.bevelSegments, 1, 5, 1, '', (v) => {
            cfg = normalize3dConfig({ ...cfg, bevelSegments: v });
          }),
          el('div', { className: 'c3d-control-row' }, [
            el('div', { className: 'c3d-control-head' }, el('span', {}, 'Perfil do Chanfro')),
            el('div', { className: 'grid-3' }, [
              ['round', 'Redondo'],
              ['straight', 'Reto 45°'],
              ['concave', 'Côncavo'],
            ].map(([pid, plabel]) =>
              el(
                'button',
                {
                  className: `studio-btn ${cfg.bevelProfile === pid ? 'primary' : ''}`,
                  onClick: () => {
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
          makeSliderRow('Segmentos Radiais', cfg.latheSegments, 8, 48, 2, '', (v) => {
            cfg = normalize3dConfig({ ...cfg, latheSegments: v });
          }),
          makeSliderRow('Ângulo de Revolução', cfg.latheAngle, 45, 360, 5, '°', (v) => {
            cfg = normalize3dConfig({ ...cfg, latheAngle: v });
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
                  className: `studio-btn ${cfg.latheAxis === aid ? 'primary' : ''}`,
                  onClick: () => {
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
          makeSliderRow('Volume / Relevo (Bulge)', cfg.inflateBulge, 4, 120, 2, ' px', (v) => {
            cfg = normalize3dConfig({ ...cfg, inflateBulge: v });
          }),
          makeSliderRow('Anéis de Curvatura', cfg.inflateSteps, 2, 6, 1, '', (v) => {
            cfg = normalize3dConfig({ ...cfg, inflateSteps: v });
          }),
          makeSliderRow('Borda Lateral', cfg.depth, 4, 120, 2, ' px', (v) => {
            cfg = normalize3dConfig({ ...cfg, depth: v });
          })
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
        el('div', { className: 'grid-2', style: { marginBottom: '8px' } }, [
          el(
            'button',
            {
              className: `studio-btn ${cfg.projection === 'perspective' ? 'primary' : ''}`,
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
              className: `studio-btn ${cfg.projection === 'ortho' ? 'primary' : ''}`,
              onClick: () => {
                cfg = normalize3dConfig({ ...cfg, projection: 'ortho' });
                refreshAll();
              },
            },
            'Ortográfica / Iso'
          ),
        ]),
        makeSliderRow('Rotação X (Inclinação)', Math.round(cfg.rotX), -180, 180, 1, '°', (v) => {
          cfg = { ...cfg, rotX: v };
        }),
        makeSliderRow('Rotação Y (Giro)', Math.round(cfg.rotY), -180, 180, 1, '°', (v) => {
          cfg = { ...cfg, rotY: v };
        }),
        makeSliderRow('Rotação Z (Rolagem)', Math.round(cfg.rotZ), -180, 180, 1, '°', (v) => {
          cfg = { ...cfg, rotZ: v };
        })
      );
      if (cfg.projection === 'perspective') {
        controlsScroll.appendChild(
          makeSliderRow('Abertura Focal (FOV)', cfg.fov, 18, 95, 1, '°', (v) => {
            cfg = normalize3dConfig({ ...cfg, fov: v });
          })
        );
      }
      controlsScroll.append(
        el('div', { className: 'c3d-section-title', style: { marginTop: '6px' } }, 'Iluminação 3D de Estúdio'),
        makeSliderRow('Azimute da Luz', Math.round(cfg.lightAzimuth), -180, 180, 2, '°', (v) => {
          cfg = { ...cfg, lightAzimuth: v };
        }),
        makeSliderRow('Elevação da Luz', Math.round(cfg.lightElevation), 5, 88, 1, '°', (v) => {
          cfg = { ...cfg, lightElevation: v };
        }),
        makeSliderRow('Luz Ambiente', Number(cfg.ambient.toFixed(2)), 0.05, 0.85, 0.02, '', (v) => {
          cfg = { ...cfg, ambient: v };
        }),
        makeSliderRow('Brilho Especular', Number(cfg.specular.toFixed(2)), 0, 1.2, 0.05, '', (v) => {
          cfg = { ...cfg, specular: v };
        })
      );
    } else if (activeTab === 'material') {
      controlsScroll.appendChild(el('div', { className: 'c3d-section-title' }, 'Acabamento & Material'));
      const matGrid = el('div', { className: 'c3d-mode-grid' });
      MATERIAL_3D_OPTIONS.forEach((mat) => {
        matGrid.appendChild(
          el(
            'button',
            {
              className: 'c3d-mode-card',
              'data-active': String(cfg.material === mat.id),
              onClick: () => {
                cfg = normalize3dConfig({
                  ...cfg,
                  material: mat.id,
                  showEdges: mat.id === 'wireframe' || mat.id === 'cel' ? true : cfg.showEdges,
                });
                refreshAll();
              },
            },
            [
              el('strong', {}, mat.label),
              el('span', {}, mat.desc),
            ]
          )
        );
      });
      controlsScroll.appendChild(matGrid);

      const renderColorModeRow = (title, modeKey, customKey, autoLabel) => {
        const isCustom = cfg[modeKey] === 'custom';
        return el('div', { className: 'c3d-color-row' }, [
          el('span', { className: 'c3d-color-label' }, title),
          el('div', { style: { display: 'flex', alignItems: 'center', gap: '6px' } }, [
            el(
              'button',
              {
                className: `studio-btn ${!isCustom ? 'primary' : ''}`,
                style: { padding: '4px 8px', fontSize: '11px' },
                onClick: () => {
                  cfg = { ...cfg, [modeKey]: modeKey === 'baseColorMode' ? 'object' : 'auto' };
                  refreshAll();
                },
              },
              autoLabel
            ),
            el(
              'button',
              {
                className: `studio-btn ${isCustom ? 'primary' : ''}`,
                style: { padding: '4px 8px', fontSize: '11px' },
                onClick: () => {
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
                    cfg = { ...cfg, [customKey]: e.target.value };
                    schedulePreviewRender();
                  },
                })
              : null,
          ].filter(Boolean)),
        ]);
      };

      controlsScroll.append(
        el('div', { className: 'c3d-section-title', style: { marginTop: '6px' } }, 'Cores das Faces'),
        renderColorModeRow('Face Frontal', 'baseColorMode', 'customBaseColor', 'Do Objeto'),
        renderColorModeRow('Laterais 3D', 'sideColorMode', 'customSideColor', 'Auto'),
        (cfg.mode === 'bevel' || cfg.mode === 'inflate')
          ? renderColorModeRow('Chanfro / Borda', 'bevelColorMode', 'customBevelColor', 'Auto')
          : null,
        el('div', { className: 'c3d-section-title', style: { marginTop: '6px' } }, 'Arestas & Sombra'),
        el('label', { className: 'checkbox-row c3d-checkbox' }, [
          el('input', {
            type: 'checkbox',
            checked: cfg.showEdges,
            onChange: (e) => {
              cfg = { ...cfg, showEdges: e.target.checked };
              refreshAll();
            },
          }),
          'Exibir arestas vetoriais de contorno',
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
          ? makeSliderRow('Espessura das Arestas', Number(cfg.edgeWidth.toFixed(1)), 0.4, 3.0, 0.1, ' px', (v) => {
              cfg = { ...cfg, edgeWidth: v };
            })
          : null,
        el('label', { className: 'checkbox-row c3d-checkbox' }, [
          el('input', {
            type: 'checkbox',
            checked: cfg.groundShadow,
            onChange: (e) => {
              cfg = { ...cfg, groundShadow: e.target.checked };
              refreshPreview();
            },
          }),
          'Incluir sombra suave no solo',
        ])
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
