import { el } from '../core/dom.js';
import {
  OOP_ALIGNMENT_MODES,
  OOP_CORNER_MODES,
  OOP_DEFAULT_CONFIG,
  OOP_DISTRIBUTION_MODES,
  OOP_ORIENTATION_MODES,
  OOP_SCALE_CURVES,
  OOP_SPACING_MODES,
} from '../geometry/objectsOnPathEngine.js';
import { icon } from '../ui/icons.js';

let oopPopoverTab = null; // null | 'dist' | 'path' | 'orient' | 'scale'

function buildStepper(label, val, min, max, step, onChange, isMobile) {
  const num = Number(val) || 0;
  return el('div', { className: 'oop-stepper' }, [
    el('span', { className: 'oop-stepper-label' }, label),
    el('button', {
      type: 'button',
      className: `node-ctx-btn oop-step-btn ${isMobile ? 'touch-target' : ''}`,
      'aria-label': `Diminuir ${label}`,
      onClick: () => onChange(Math.max(min, Number((num - step).toFixed(2)))),
    }, '−'),
    el('input', {
      type: 'number',
      className: 'studio-input font-mono-num oop-num-input',
      min: String(min),
      max: String(max),
      step: String(step),
      value: String(num),
      onChange: (e) => {
        const v = Number(e.target.value);
        if (Number.isFinite(v)) onChange(Math.max(min, Math.min(max, v)));
      },
    }),
    el('button', {
      type: 'button',
      className: `node-ctx-btn oop-step-btn ${isMobile ? 'touch-target' : ''}`,
      'aria-label': `Aumentar ${label}`,
      onClick: () => onChange(Math.min(max, Number((num + step).toFixed(2)))),
    }, '+'),
  ]);
}

function buildRangeField(label, val, min, max, step, suffix, onChange) {
  const out = el('span', { className: 'font-mono-num oop-range-val' }, `${val}${suffix}`);
  return el('label', { className: 'oop-range-field' }, [
    el('div', { className: 'oop-range-head' }, [
      el('span', {}, label),
      out,
    ]),
    el('input', {
      type: 'range',
      min: String(min),
      max: String(max),
      step: String(step),
      value: String(val),
      onInput: (e) => {
        const v = Number(e.target.value);
        out.textContent = `${v}${suffix}`;
        onChange(v);
      },
    }),
  ]);
}

/**
 * Mobile-first contextual bar + live tabbed popover for the Objects on Path tool.
 */
export function buildObjectsOnPathContextBar(ctx) {
  const {
    activeTool,
    config = OOP_DEFAULT_CONFIG,
    preview = null,
    selectedCount = 0,
    pathId = null,
    sourceIds = [],
    pathCandidates = [],
    sourceObjects = [],
    editingGroupId = null,
    isMobile = false,
    onUpdateConfig,
    onSelectPath,
    onSetPathMode,
    onApply,
    onCancel,
    onRefresh,
  } = ctx || {};

  if (activeTool !== 'objectsOnPath') return null;

  const d = config.distribution || OOP_DEFAULT_CONFIG.distribution;
  const o = config.orientation || OOP_DEFAULT_CONFIG.orientation;
  const t = config.transform || OOP_DEFAULT_CONFIG.transform;
  const ap = config.appearance || OOP_DEFAULT_CONFIG.appearance;

  const patchDist = (patch) => onUpdateConfig?.({ distribution: patch });
  const patchOrient = (patch) => onUpdateConfig?.({ orientation: patch });
  const patchTrans = (patch) => onUpdateConfig?.({ transform: patch });
  const patchApp = (patch) => onUpdateConfig?.({ appearance: patch });

  const hasReady = Boolean(preview?.ok && preview.placements?.length > 0);
  const statusText = hasReady
    ? `${preview.placements.length}× • ${Math.round(preview.usefulLength)}px${preview.curvatureWarning ? ' ⚠' : ''}`
    : pathId && sourceIds.length > 0
      ? (preview?.reason || 'Ajuste os parâmetros')
      : sourceIds.length > 0
        ? '2. Toque no caminho'
        : selectedCount >= 2
          ? 'Último = caminho'
          : '1. Selecione objeto(s) + caminho';

  const wrap = el('div', {
    className: isMobile ? 'blend-ctx-wrap is-mobile oop-ctx-wrap' : 'blend-ctx-wrap is-desktop oop-ctx-wrap',
  });

  const bar = el('div', {
    className: isMobile
      ? 'node-ctx-bar mobile-thumb blend-ctx-bar oop-ctx-bar'
      : 'node-ctx-bar desktop-top blend-ctx-bar oop-ctx-bar',
    role: 'toolbar',
    'aria-label': 'Objetos no Caminho',
  });

  const modeBtns = OOP_DISTRIBUTION_MODES.map((m) =>
    el('button', {
      type: 'button',
      className: `node-ctx-btn oop-mode-btn ${d.mode === m.id ? 'active' : ''} ${isMobile ? 'touch-target' : ''}`,
      title: `${m.label} — ${m.desc}`,
      'aria-pressed': String(d.mode === m.id),
      onClick: () => patchDist({ mode: m.id }),
    }, [el('span', {}, m.shortLabel)])
  );

  const primaryControl = d.mode === 'spacing'
    ? buildStepper('Esp.', Math.round(d.spacing ?? 56), 4, 500, 4, (v) => patchDist({ spacing: v }), isMobile)
    : d.mode === 'percent'
      ? el('input', {
          type: 'text',
          className: 'studio-input font-mono-num oop-pct-input',
          title: 'Porcentagens separadas por vírgula',
          value: (Array.isArray(d.percentages) ? d.percentages : [0, 25, 50, 75, 100]).join(', '),
          onChange: (e) => {
            const arr = String(e.target.value)
              .split(/[,\s;]+/)
              .map((s) => Number(s))
              .filter((n) => Number.isFinite(n));
            if (arr.length > 0) patchDist({ percentages: arr });
          },
        })
      : buildStepper('Qtd', Math.round(d.count ?? 8), 1, 120, 1, (v) => patchDist({ count: v }), isMobile);

  const reverseBtn = el('button', {
    type: 'button',
    className: `node-ctx-btn ${d.reversePath ? 'active' : ''} ${isMobile ? 'touch-target' : ''}`,
    title: 'Inverter direção do caminho',
    onClick: () => patchDist({ reversePath: !d.reversePath }),
  }, [icon('flipH', 14), el('span', {}, 'Inv.')]);

  const activePathCand = pathCandidates.find((c) => c.id === pathId) || null;
  const hostSelect = pathCandidates.length > 0
    ? el('label', {
        className: 'oop-host-wrap',
        title: 'Escolher qual objeto será o caminho guia que agrupa os demais',
      }, [
        el('span', { className: 'oop-host-lbl' }, 'Guia:'),
        el('select', {
          className: `studio-input oop-host-select ${isMobile ? 'touch-target' : ''}`,
          'aria-label': 'Objeto guia (caminho)',
          value: pathId || '',
          onChange: (e) => {
            const nextId = e.target.value;
            if (nextId) onSelectPath?.(nextId);
          },
        }, [
          !pathId ? el('option', { value: '', selected: true }, 'Escolher...') : null,
          ...pathCandidates.map((c) =>
            el('option', {
              value: c.id,
              selected: c.id === pathId,
            }, `${c.inSelection ? '● ' : ''}${c.name}`)
          ),
        ].filter(Boolean)),
      ])
    : null;

  const pickPathBtn = el('button', {
    type: 'button',
    className: `node-ctx-btn ${oopPopoverTab === 'path' ? 'active' : ''} ${isMobile ? 'touch-target' : ''}`,
    title: activePathCand
      ? `Caminho guia atual: ${activePathCand.name} — clique para escolher outro objeto`
      : 'Escolher qual objeto será o caminho guia',
    onClick: () => {
      if (oopPopoverTab !== 'path') {
        oopPopoverTab = 'path';
        onRefresh?.();
      } else {
        onSetPathMode?.();
      }
    },
  }, [icon('pen', 14), el('span', {}, pathId ? 'Trocar guia' : 'Caminho guia')]);

  const optsBtn = el('button', {
    type: 'button',
    className: `node-ctx-btn ${oopPopoverTab ? 'active' : ''} ${isMobile ? 'touch-target' : ''}`,
    title: 'Opções de distribuição, caminho, orientação e escala',
    onClick: () => {
      oopPopoverTab = oopPopoverTab ? null : 'dist';
      onRefresh?.();
    },
  }, [icon('sliders', 14), el('span', {}, 'Opções')]);

  const applyBtn = el('button', {
    type: 'button',
    className: `node-ctx-btn blend-apply-btn ${isMobile ? 'touch-target' : ''}`,
    disabled: !hasReady,
    onClick: () => {
      oopPopoverTab = null;
      onApply?.();
    },
  }, [icon('check', 14), el('span', {}, editingGroupId ? 'Atualizar' : 'Aplicar')]);

  const cancelBtn = el('button', {
    type: 'button',
    className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
    title: 'Cancelar e sair sem alterar o documento (Esc)',
    onClick: () => {
      oopPopoverTab = null;
      onCancel?.();
    },
  }, [icon('close', 14)]);

  const statusBadge = el('span', {
    className: `oop-status-badge ${preview?.curvatureWarning ? 'is-warn' : hasReady ? 'is-ready' : ''}`,
    title: preview?.curvatureWarning
      ? 'Curvatura acentuada: o offset lateral pode causar sobreposição.'
      : statusText,
  }, statusText);

  if (isMobile) {
    bar.appendChild(el('div', { className: 'blend-ctx-row is-scroll oop-ctx-row' }, [
      hostSelect,
      ...modeBtns,
      primaryControl,
      reverseBtn,
      pickPathBtn,
    ].filter(Boolean)));
    bar.appendChild(el('div', { className: 'blend-ctx-row is-actions' }, [
      statusBadge,
      el('div', { className: 'blend-ctx-actions-group' }, [optsBtn, applyBtn, cancelBtn]),
    ]));
  } else {
    bar.append(
      ...[
        statusBadge,
        hostSelect,
        ...modeBtns,
        primaryControl,
        reverseBtn,
        pickPathBtn,
        optsBtn,
        applyBtn,
        cancelBtn,
      ].filter(Boolean)
    );
  }

  wrap.appendChild(bar);

  // Tabbed compact popover (mobile bottom sheet style / desktop floating card)
  if (oopPopoverTab) {
    const pop = el('div', {
      className: isMobile ? 'sb-options-popover oop-popover is-mobile' : 'sb-options-popover oop-popover is-desktop',
      onPointerDown: (e) => e.stopPropagation(),
    });

    const tabs = [
      { id: 'dist', label: 'Distrib.' },
      { id: 'path', label: 'Caminho' },
      { id: 'orient', label: 'Orient.' },
      { id: 'scale', label: 'Escala' },
    ];

    pop.appendChild(el('div', { className: 'oop-pop-tabs' }, tabs.map((tb) =>
      el('button', {
        type: 'button',
        className: `oop-pop-tab ${oopPopoverTab === tb.id ? 'active' : ''}`,
        onClick: () => { oopPopoverTab = tb.id; onRefresh?.(); },
      }, tb.label)
    )));

    const body = el('div', { className: 'oop-pop-body' });

    if (oopPopoverTab === 'dist') {
      body.appendChild(el('label', { className: 'oop-field' }, [
        el('span', {}, 'Modo de espaçamento'),
        el('select', {
          className: 'studio-input',
          value: d.spacingMode || 'center',
          onChange: (e) => patchDist({ spacingMode: e.target.value }),
        }, OOP_SPACING_MODES.map((m) => el('option', { value: m.id, selected: d.spacingMode === m.id }, m.label))),
      ]));
      body.appendChild(el('div', { className: 'oop-grid-2' }, [
        buildRangeField('Quantidade', Math.round(d.count ?? 8), 1, 80, 1, '×', (v) => patchDist({ count: v })),
        buildRangeField('Espaçamento', Math.round(d.spacing ?? 56), 4, 240, 2, 'px', (v) => patchDist({ spacing: v })),
      ]));
      if (d.mode === 'variable') {
        body.appendChild(el('div', { className: 'oop-grid-2' }, [
          buildRangeField('Var. espaço', Math.round((d.spacingJitter ?? 0.15) * 100), 0, 80, 5, '%', (v) => patchDist({ spacingJitter: v / 100 })),
          buildRangeField('Var. escala', Math.round((d.scaleJitter ?? 0.2) * 100), 0, 80, 5, '%', (v) => patchDist({ scaleJitter: v / 100 })),
          buildRangeField('Var. rotação', Math.round(d.rotationJitter ?? 18), 0, 180, 2, '°', (v) => patchDist({ rotationJitter: v })),
          buildRangeField('Semente', Math.round(d.seed ?? 1337), 1, 9999, 1, '', (v) => patchDist({ seed: v })),
        ]));
      }
      body.appendChild(el('label', { className: 'sb-pop-toggle' }, [
        el('input', {
          type: 'checkbox',
          checked: config.associative !== false,
          onChange: (e) => onUpdateConfig?.({ associative: e.target.checked }),
        }),
        el('span', {}, 'Associativo (atualiza ao editar caminho/objeto)'),
      ]));
    } else if (oopPopoverTab === 'path') {
      const selectedCands = pathCandidates.filter((c) => c.inSelection);
      const otherCands = pathCandidates.filter((c) => !c.inSelection);
      const renderCandChip = (c) => el('button', {
        type: 'button',
        className: `oop-host-chip ${c.id === pathId ? 'is-active' : ''}`,
        'aria-pressed': String(c.id === pathId),
        onClick: () => onSelectPath?.(c.id),
      }, [
        el('span', { className: 'oop-host-dot', style: { background: c.colorHint || '#38bdf8' } }),
        el('span', { className: 'oop-host-chip-name' }, c.name),
        c.id === pathId ? el('span', { className: 'oop-host-chip-tag' }, 'Guia') : null,
      ].filter(Boolean));

      body.appendChild(el('div', { className: 'oop-host-picker-box' }, [
        el('div', { className: 'oop-host-picker-head' }, [
          el('span', {}, 'Qual objeto será o caminho guia?'),
          el('span', { className: 'oop-host-picker-sub' },
            sourceObjects.length > 0
              ? `Agrupando: ${sourceObjects.map((s) => s.name).join(', ')}`
              : 'Os demais objetos seguirão este caminho'),
        ]),
        selectedCands.length > 0
          ? el('div', { className: 'oop-host-group' }, [
              el('span', { className: 'oop-host-group-label' }, 'Selecionados'),
              el('div', { className: 'oop-host-list' }, selectedCands.map(renderCandChip)),
            ])
          : null,
        otherCands.length > 0
          ? el('div', { className: 'oop-host-group' }, [
              el('span', { className: 'oop-host-group-label' }, 'Outros na prancha'),
              el('div', { className: 'oop-host-list' }, otherCands.map(renderCandChip)),
            ])
          : null,
        pathCandidates.length === 0
          ? el('div', { className: 'oop-host-empty' }, 'Nenhum caminho ou forma vetorial disponível.')
          : null,
      ].filter(Boolean)));

      body.appendChild(el('div', { className: 'oop-grid-2' }, [
        buildRangeField('Offset inicial', Math.round(d.startOffset ?? 0), 0, 300, 2, 'px', (v) => patchDist({ startOffset: v })),
        buildRangeField('Offset final', Math.round(d.endOffset ?? 0), 0, 300, 2, 'px', (v) => patchDist({ endOffset: v })),
      ]));
      body.appendChild(buildRangeField('Posição inicial (loop)', Math.round(d.startPosition ?? 0), 0, 100, 1, '%', (v) => patchDist({ startPosition: v })));
      body.appendChild(el('label', { className: 'sb-pop-toggle' }, [
        el('input', {
          type: 'checkbox',
          checked: d.closedLoop !== false,
          onChange: (e) => patchDist({ closedLoop: e.target.checked }),
        }),
        el('span', {}, 'Distribuir em loop (sem sobrepor fechamento)'),
      ]));
      body.appendChild(el('label', { className: 'sb-pop-toggle' }, [
        el('input', {
          type: 'checkbox',
          checked: Boolean(d.reversePath),
          onChange: (e) => patchDist({ reversePath: e.target.checked }),
        }),
        el('span', {}, 'Inverter direção do caminho'),
      ]));
      body.appendChild(el('label', { className: 'sb-pop-toggle' }, [
        el('input', {
          type: 'checkbox',
          checked: Boolean(ap.hideSources),
          onChange: (e) => patchApp({ hideSources: e.target.checked }),
        }),
        el('span', {}, 'Ocultar objeto original (mantém editável)'),
      ]));
    } else if (oopPopoverTab === 'orient') {
      body.appendChild(el('div', { className: 'oop-grid-2' }, [
        el('label', { className: 'oop-field' }, [
          el('span', {}, 'Orientação'),
          el('select', {
            className: 'studio-input',
            value: o.mode || 'followPath',
            onChange: (e) => patchOrient({ mode: e.target.value }),
          }, OOP_ORIENTATION_MODES.map((m) => el('option', { value: m.id, selected: o.mode === m.id }, m.label))),
        ]),
        el('label', { className: 'oop-field' }, [
          el('span', {}, 'Alinhamento'),
          el('select', {
            className: 'studio-input',
            value: o.alignment || 'center',
            onChange: (e) => patchOrient({ alignment: e.target.value }),
          }, OOP_ALIGNMENT_MODES.map((m) => el('option', { value: m.id, selected: o.alignment === m.id }, m.label))),
        ]),
      ]));
      body.appendChild(el('label', { className: 'oop-field' }, [
        el('span', {}, 'Cantos agudos'),
        el('select', {
          className: 'studio-input',
          value: o.cornerMode || 'average',
          onChange: (e) => patchOrient({ cornerMode: e.target.value }),
        }, OOP_CORNER_MODES.map((m) => el('option', { value: m.id, selected: o.cornerMode === m.id }, m.label))),
      ]));
      body.appendChild(buildRangeField('Rotação adicional', Math.round(o.rotationOffset ?? 0), -180, 180, 1, '°', (v) => patchOrient({ rotationOffset: v })));
      if (o.alignment === 'custom') {
        body.appendChild(el('div', { className: 'oop-grid-2' }, [
          buildRangeField('Ref X', Math.round((o.refX ?? 0.5) * 100), 0, 100, 5, '%', (v) => patchOrient({ refX: v / 100 })),
          buildRangeField('Ref Y', Math.round((o.refY ?? 0.5) * 100), 0, 100, 5, '%', (v) => patchOrient({ refY: v / 100 })),
        ]));
      }
      body.appendChild(el('label', { className: 'sb-pop-toggle' }, [
        el('input', {
          type: 'checkbox',
          checked: Boolean(o.reverseOrientation),
          onChange: (e) => patchOrient({ reverseOrientation: e.target.checked }),
        }),
        el('span', {}, 'Inverter orientação (180°)'),
      ]));
    } else if (oopPopoverTab === 'scale') {
      body.appendChild(el('div', { className: 'oop-grid-2' }, [
        buildRangeField('Escala inicial', Number((t.scaleStart ?? 1).toFixed(2)), 0.1, 4, 0.05, '×', (v) => patchTrans({ scaleStart: v })),
        buildRangeField('Escala final', Number((t.scaleEnd ?? 1).toFixed(2)), 0.1, 4, 0.05, '×', (v) => patchTrans({ scaleEnd: v })),
      ]));
      body.appendChild(el('label', { className: 'oop-field' }, [
        el('span', {}, 'Curva de escala'),
        el('select', {
          className: 'studio-input',
          value: t.scaleCurve || 'linear',
          onChange: (e) => patchTrans({ scaleCurve: e.target.value }),
        }, OOP_SCALE_CURVES.map((c) => el('option', { value: c.id, selected: t.scaleCurve === c.id }, c.label))),
      ]));
      body.appendChild(el('div', { className: 'oop-grid-2' }, [
        buildRangeField('Offset lateral (N)', Math.round(t.normalOffset ?? 0), -200, 200, 2, 'px', (v) => patchTrans({ normalOffset: v })),
        buildRangeField('Offset longit. (T)', Math.round(t.tangentOffset ?? 0), -100, 100, 2, 'px', (v) => patchTrans({ tangentOffset: v })),
      ]));
      body.appendChild(el('div', { className: 'oop-grid-2' }, [
        buildRangeField('Escala H', Number((t.scaleX ?? 1).toFixed(2)), 0.2, 3, 0.05, '×', (v) => patchTrans({ scaleX: v })),
        buildRangeField('Escala V', Number((t.scaleY ?? 1).toFixed(2)), 0.2, 3, 0.05, '×', (v) => patchTrans({ scaleY: v })),
      ]));
      if (preview?.curvatureWarning) {
        body.appendChild(el('div', { className: 'oop-warn-note' }, 'Atenção: o offset lateral excede o raio de curvatura em alguns trechos e pode causar sobreposição.'));
      }
    }

    pop.appendChild(body);
    wrap.appendChild(pop);
  }

  return wrap;
}

export function resetObjectsOnPathPopover() {
  oopPopoverTab = null;
}
