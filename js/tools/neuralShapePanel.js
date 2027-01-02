import { el } from '../core/dom.js';
import { icon } from '../ui/icons.js';
import { bindPanelScrollMemory } from '../ui/scrollMemory.js';

/**
 * Shared Formas (Neural Shape Recognition & Similarity) panel builder.
 * Renders identically as a floating desktop panel or inside a mobile bottom sheet.
 */
export function buildNeuralShapePanel(ctx) {
  const {
    visible = true,
    isMobile = false,
    embedded = false,
    analysis = null,
    scan = null,
    minSimilarity = 72,
    scope = 'active',
    activeArtboardName = '',
    artboardCount = 1,
    modelMeta = null,
    isTraining = false,
    focusIndex = 0,
    replaceOptions = { preserveSize: false, preserveRotation: true },
    openActionGroups = null,
    onChangeMinSimilarity,
    onChangeScope,
    onToggleActionGroup,
    onChangeReplaceOptions,
    onFocusPrev,
    onFocusNext,
    onFocusAll,
    onRunAction,
    onSelectIds,
    onSelectReference,
    onClear,
    onScanAll,
    onSelectCategory,
    onRetrain,
    onClose,
  } = ctx;

  if (!visible) return null;

  const root = el('div', {
    className: embedded
      ? `ns-panel-embedded ${isMobile ? 'is-mobile' : ''}`
      : `ns-floating-panel studio-card ${isMobile ? 'mobile' : 'desktop'}`,
    'data-neural-shape-panel': 'true',
    onClick: (e) => e.stopPropagation(),
    onPointerdown: (e) => e.stopPropagation(),
  });

  if (!embedded) {
    root.appendChild(
      el('div', { className: 'ns-panel-header' }, [
        el('div', { className: 'ns-panel-title' }, [
          icon('neuralShape', 15),
          el('span', {}, 'Formas (Rede Neural)'),
        ]),
        el(
          'button',
          {
            className: `icon-btn ${isMobile ? 'touch-target' : ''}`,
            style: isMobile ? { minWidth: '44px', minHeight: '44px' } : { width: '24px', height: '24px' },
            title: 'Fechar Identificador de Formas',
            onClick: () => onClose?.(),
          },
          icon('close', 14)
        ),
      ])
    );
  }

  const body = el('div', { className: 'ns-panel-body' });

  // --- 0. Artboard Scope Selector ---
  const scopeIsAll = scope === 'all';
  const scopeCard = el('div', { className: 'ns-card ns-scope-card' }, [
    el('div', { className: 'ns-section-head' }, [
      el('span', { className: 'ns-section-label' }, 'Buscar em'),
      el('span', { className: 'ns-scope-hint' }, scopeIsAll ? `${artboardCount} ${artboardCount === 1 ? 'prancheta' : 'pranchetas'}` : activeArtboardName || 'Prancheta selecionada'),
    ]),
    el('div', { className: 'ns-scope-toggle', role: 'group', 'aria-label': 'Escopo de busca nas pranchetas' }, [
      el(
        'button',
        {
          type: 'button',
          className: `ns-scope-btn ${!scopeIsAll ? 'is-active' : ''} ${isMobile ? 'ns-touch-btn' : ''}`,
          'data-ns-scope': 'active',
          'aria-pressed': !scopeIsAll ? 'true' : 'false',
          title: activeArtboardName ? `Apenas em ${activeArtboardName}` : 'Apenas na prancheta selecionada',
          onClick: () => {
            if (scopeIsAll) onChangeScope?.('active');
          },
        },
        'Prancheta atual'
      ),
      el(
        'button',
        {
          type: 'button',
          className: `ns-scope-btn ${scopeIsAll ? 'is-active' : ''} ${isMobile ? 'ns-touch-btn' : ''}`,
          'data-ns-scope': 'all',
          'aria-pressed': scopeIsAll ? 'true' : 'false',
          title: 'Buscar em todas as pranchetas do documento',
          onClick: () => {
            if (!scopeIsAll) onChangeScope?.('all');
          },
        },
        artboardCount > 1 ? `Todas (${artboardCount})` : 'Todas'
      ),
    ]),
  ]);
  body.appendChild(scopeCard);

  // --- 1. Reference Object Card ---
  const ref = analysis?.reference || null;
  const matches = analysis?.matches || [];

  if (ref) {
    const confPct = Math.round((ref.confidence || 0) * 100);
    const refCard = el('div', { className: 'ns-card' }, [
      el('div', { className: 'ns-ref-head' }, [
        el('span', { className: 'ns-color-dot', style: { background: ref.color } }),
        el('div', { className: 'ns-ref-title-wrap' }, [
          el('div', { className: 'ns-ref-class' }, ref.label),
          el('div', { className: 'ns-ref-name' }, ref.name || 'Objeto'),
        ]),
        el('span', { className: 'ns-conf-badge font-mono-num', style: { borderColor: ref.color, color: ref.color } }, `${confPct}%`),
      ]),
      el(
        'div',
        { className: 'ns-prob-list' },
        (ref.top4 || []).map((item) => {
          const pct = Math.round((item.probability || 0) * 100);
          return el('div', { className: 'ns-prob-row' }, [
            el('span', { className: 'ns-prob-label' }, item.label),
            el('div', { className: 'ns-prob-track' }, [
              el('div', {
                className: 'ns-prob-fill',
                style: { width: `${Math.max(1, pct)}%`, background: item.color },
              }),
            ]),
            el('span', { className: 'ns-prob-val font-mono-num' }, `${pct}%`),
          ]);
        })
      ),
    ]);
    body.appendChild(refCard);

    // --- 2. Similarity Slider + Actions ---
    const simValLabel = el('span', { className: 'ns-slider-val font-mono-num' }, `${minSimilarity}%`);
    const simSlider = el('input', {
      type: 'range',
      className: 'studio-range ns-slider',
      min: '40',
      max: '98',
      step: '1',
      value: String(minSimilarity),
      'aria-label': 'Similaridade mínima',
      onInput: (e) => {
        const nextVal = Number(e.target.value);
        simValLabel.textContent = `${nextVal}%`;
        onChangeMinSimilarity?.(nextVal);
      },
    });

    const totalSelectIds = [ref.id, ...matches.map((m) => m.id)];
    const simCard = el('div', { className: 'ns-card' }, [
      el('div', { className: 'ns-slider-row' }, [
        el('span', { className: 'ns-section-label' }, 'Similaridade mínima'),
        simValLabel,
      ]),
      simSlider,
      el('div', { className: 'ns-btn-row' }, [
        el(
          'button',
          {
            className: `studio-btn primary ${isMobile ? 'ns-touch-btn' : ''}`,
            'data-ns-select-matches': 'true',
            onClick: () => onSelectIds?.(totalSelectIds),
          },
          [icon('check', 13), el('span', {}, `Selecionar (${totalSelectIds.length})`)]
        ),
        el(
          'button',
          {
            className: `studio-btn ${isMobile ? 'ns-touch-btn' : ''}`,
            'data-ns-clear': 'true',
            onClick: () => onClear?.(),
          },
          [icon('close', 13), el('span', {}, 'Limpar')]
        ),
      ]),
    ]);
    body.appendChild(simCard);

    // --- 3. Matches List ---
    const matchesWrap = el('div', { className: 'ns-card' }, [
      el('div', { className: 'ns-section-head' }, [
        el('span', { className: 'ns-section-label' }, 'Correspondências'),
        el('span', { className: 'ns-count-pill font-mono-num' }, String(matches.length)),
      ]),
    ]);
    if (matches.length === 0) {
      matchesWrap.appendChild(
        el(
          'div',
          { className: 'ns-empty-note' },
          scopeIsAll
            ? 'Nenhuma outra forma atingiu o limiar atual nas pranchetas. Diminua a similaridade mínima para ampliar a busca.'
            : 'Nenhuma outra forma atingiu o limiar na prancheta atual. Diminua o limiar ou busque em todas as pranchetas.'
        )
      );
    } else {
      // Quick Focus & Navigation bar
      const totalNav = matches.length + 1;
      const safeIdx = Math.max(0, Math.min(totalNav - 1, Number(focusIndex) || 0));
      const navRow = el('div', { className: 'ns-nav-row' }, [
        el(
          'button',
          {
            type: 'button',
            className: `studio-btn ns-nav-btn ${isMobile ? 'ns-touch-btn' : ''}`,
            title: 'Forma anterior',
            'data-ns-nav-prev': 'true',
            onClick: () => onFocusPrev?.(),
          },
          [icon('chevronLeft', 13)]
        ),
        el(
          'button',
          {
            type: 'button',
            className: `studio-btn ns-nav-focus ${isMobile ? 'ns-touch-btn' : ''}`,
            title: 'Enquadrar todas as formas encontradas',
            'data-ns-focus-all': 'true',
            onClick: () => onFocusAll?.(),
          },
          [icon('focus', 13), el('span', {}, `Focar (${safeIdx + 1}/${totalNav})`)]
        ),
        el(
          'button',
          {
            type: 'button',
            className: `studio-btn ns-nav-btn ${isMobile ? 'ns-touch-btn' : ''}`,
            title: 'Próxima forma',
            'data-ns-nav-next': 'true',
            onClick: () => onFocusNext?.(),
          },
          [icon('chevronRight', 13)]
        ),
      ]);
      matchesWrap.appendChild(navRow);

      const list = el('div', { className: 'ns-match-list' });
      matches.forEach((m) => {
        const metaParts = [`${m.label} · ${Math.round((m.confidence || 0) * 100)}% conf.`];
        if (scopeIsAll && artboardCount > 1 && m.artboardName) metaParts.push(m.artboardName);
        const row = el(
          'button',
          {
            className: `ns-match-row ${isMobile ? 'ns-touch-row' : ''}`,
            onClick: () => onSelectReference?.(m.id),
          },
          [
            el('span', { className: 'ns-color-dot', style: { background: m.color } }),
            el('div', { className: 'ns-match-info' }, [
              el('div', { className: 'ns-match-name' }, m.name || m.label),
              el('div', { className: 'ns-match-meta' }, metaParts.join(' · ')),
            ]),
            el('span', { className: 'ns-sim-badge font-mono-num' }, `${m.similarity}%`),
          ]
        );
        list.appendChild(row);
      });
      matchesWrap.appendChild(list);
    }
    body.appendChild(matchesWrap);

    // --- 3b. Batch Actions on Similar Shapes ---
    const hasMatches = matches.length > 0;
    const isGroupOpen = (gid, defaultOpen = false) => {
      if (openActionGroups instanceof Set) return openActionGroups.has(gid);
      return defaultOpen;
    };
    const makeActionSection = (gid, title, iconName, contentNodes, defaultOpen = false) => {
      const open = isGroupOpen(gid, defaultOpen);
      const sec = el('div', { className: `ns-action-sec ${open ? 'is-open' : ''}` }, [
        el(
          'button',
          {
            type: 'button',
            className: `ns-action-sec-head ${isMobile ? 'ns-touch-btn' : ''}`,
            'aria-expanded': open ? 'true' : 'false',
            'data-ns-action-group': gid,
            onClick: () => onToggleActionGroup?.(gid),
          },
          [
            el('span', { className: 'ns-action-sec-title' }, [icon(iconName, 13), el('span', {}, title)]),
            icon(open ? 'chevronDown' : 'chevronRight', 13),
          ]
        ),
        open ? el('div', { className: 'ns-action-sec-body' }, contentNodes) : null,
      ]);
      return sec;
    };

    const actionBtn = (label, iconName, actionId, payload = null, opts = {}) =>
      el(
        'button',
        {
          type: 'button',
          className: `studio-btn ns-act-btn ${opts.primary ? 'primary' : ''} ${opts.danger ? 'ns-act-danger' : ''} ${isMobile ? 'ns-touch-btn' : ''}`,
          disabled: Boolean(opts.disabled),
          title: opts.title || label,
          'data-ns-action': actionId,
          onClick: () => onRunAction?.(actionId, payload),
        },
        [iconName ? icon(iconName, 12) : null, el('span', {}, label)]
      );

    // Quick color swatches for unified fill/stroke
    const quickSwatches = ['#38BDF8', '#A78BFA', '#34D399', '#F59E0B', '#F472B6', '#F87171', '#FFFFFF', '#0F172A'];
    const fillPicker = el('input', {
      type: 'color',
      className: 'ns-color-input',
      value: '#38bdf8',
      title: 'Escolher cor de preenchimento',
      'aria-label': 'Cor de preenchimento em lote',
      onChange: (e) => onRunAction?.('quickStyle', { fillColor: e.target.value }),
    });
    const strokePicker = el('input', {
      type: 'color',
      className: 'ns-color-input',
      value: '#0f172a',
      title: 'Escolher cor de contorno',
      'aria-label': 'Cor de contorno em lote',
      onChange: (e) => onRunAction?.('quickStyle', { strokeColor: e.target.value }),
    });

    const preserveSize = Boolean(replaceOptions?.preserveSize);
    const preserveRot = replaceOptions?.preserveRotation !== false;

    const actionsCard = el('div', { className: 'ns-card ns-actions-card' }, [
      el('div', { className: 'ns-section-head' }, [
        el('span', { className: 'ns-section-label' }, 'Ações nas semelhantes'),
        el('span', { className: 'ns-count-pill font-mono-num' }, `${totalSelectIds.length}`),
      ]),

      // 1. Aparência e Estilo
      makeActionSection(
        'style',
        'Aparência e estilo',
        'palette',
        [
          actionBtn('Copiar estilo da referência', 'sparkles', 'copyStyle', null, { primary: true, disabled: !hasMatches }),
          el('div', { className: 'ns-mini-label' }, 'Cor de preenchimento'),
          el('div', { className: 'ns-swatch-row' }, [
            ...quickSwatches.map((hex) =>
              el('button', {
                type: 'button',
                className: 'ns-swatch',
                style: { background: hex },
                title: `Preencher com ${hex}`,
                onClick: () => onRunAction?.('quickStyle', { fillColor: hex }),
              })
            ),
            fillPicker,
          ]),
          el('div', { className: 'ns-inline-ctrl' }, [
            el('span', { className: 'ns-mini-label' }, 'Contorno'),
            strokePicker,
            ...[0, 1, 2, 4, 6].map((w) =>
              el(
                'button',
                {
                  type: 'button',
                  className: `ns-mini-chip ${isMobile ? 'ns-touch-chip' : ''}`,
                  title: w === 0 ? 'Remover contorno' : `Espessura ${w}px`,
                  onClick: () => onRunAction?.('quickStyle', { strokeWidth: w }),
                },
                `${w}`
              )
            ),
          ]),
        ],
        true
      ),

      // 2. Substituir e Padronizar
      makeActionSection(
        'replace',
        'Substituir e padronizar',
        'symbols',
        [
          el('div', { className: 'ns-check-row' }, [
            el('label', { className: 'ns-check-pill' }, [
              el('input', {
                type: 'checkbox',
                checked: preserveSize,
                onChange: (e) => onChangeReplaceOptions?.({ preserveSize: e.target.checked }),
              }),
              el('span', {}, 'Manter tamanho'),
            ]),
            el('label', { className: 'ns-check-pill' }, [
              el('input', {
                type: 'checkbox',
                checked: preserveRot,
                onChange: (e) => onChangeReplaceOptions?.({ preserveRotation: e.target.checked }),
              }),
              el('span', {}, 'Manter rotação'),
            ]),
          ]),
          el('div', { className: 'ns-btn-grid-2' }, [
            actionBtn('Substituir pela ref.', 'copy', 'replaceWithRef', null, { primary: true, disabled: !hasMatches }),
            actionBtn('Virar Símbolo', 'symbols', 'convertToSymbol', null, { disabled: false }),
          ]),
          el('div', { className: 'ns-mini-label' }, 'Normalizar tamanho ao da referência'),
          el('div', { className: 'ns-btn-grid-4' }, [
            actionBtn('W+H', null, 'normalizeSize', 'both', { disabled: !hasMatches, title: 'Igualar largura e altura' }),
            actionBtn('Larg.', null, 'normalizeSize', 'width', { disabled: !hasMatches, title: 'Igualar largura' }),
            actionBtn('Alt.', null, 'normalizeSize', 'height', { disabled: !hasMatches, title: 'Igualar altura' }),
            actionBtn('Prop.', null, 'normalizeSize', 'proportional', { disabled: !hasMatches, title: 'Ajustar proporcionalmente' }),
          ]),
        ],
        true
      ),

      // 3. Organização
      makeActionSection(
        'organize',
        'Organizar (camadas e grupos)',
        'layers',
        [
          el('div', { className: 'ns-btn-grid-2' }, [
            actionBtn('Agrupar', 'group', 'group', null, { disabled: totalSelectIds.length < 2 }),
            actionBtn('Nova camada', 'layers', 'moveToNewLayer', null),
          ]),
          actionBtn('Renomear em sequência (01, 02…)', 'sort', 'renameSeq', null),
          el('div', { className: 'ns-btn-grid-4' }, [
            actionBtn('Ocultar', 'eyeOff', 'hide', null),
            actionBtn('Mostrar', 'eye', 'show', null),
            actionBtn('Travar', 'lock', 'lock', null),
            actionBtn('Destravar', 'unlock', 'unlock', null),
          ]),
        ],
        false
      ),

      // 4. Alinhar, Booleana e Limpeza
      makeActionSection(
        'cleanup',
        'Alinhar, booleana e limpeza',
        'alignObjCenterX',
        [
          actionBtn('Centralizar na prancheta', 'crosshair', 'align', 'centerInArtboard'),
          el('div', { className: 'ns-btn-grid-2' }, [
            actionBtn('Alinhar centro H', 'alignObjCenterX', 'align', 'alignCenterX', { disabled: !hasMatches }),
            actionBtn('Alinhar centro V', 'alignObjCenterY', 'align', 'alignCenterY', { disabled: !hasMatches }),
            actionBtn('Distribuir H', 'distribute', 'align', 'distributeH', { disabled: totalSelectIds.length < 3 }),
            actionBtn('Distribuir V', 'distribute', 'align', 'distributeV', { disabled: totalSelectIds.length < 3 }),
          ]),
          el('div', { className: 'ns-btn-grid-2' }, [
            actionBtn('Unir formas', 'pfUnite', 'boolean', 'unite', { disabled: !hasMatches }),
            actionBtn('Composto', 'pfCompound', 'boolean', 'makeCompound', { disabled: !hasMatches }),
          ]),
          actionBtn('Excluir semelhantes (manter ref.)', 'trash', 'deleteMatches', null, { danger: true, disabled: !hasMatches }),
        ],
        false
      ),

      // 5. Pranchetas e Exportação
      makeActionSection(
        'export',
        'Pranchetas e exportação',
        'download',
        [
          actionBtn(
            'Propagar edição entre pranchetas',
            'artboard',
            'propagateArtboards',
            null,
            { primary: scopeIsAll && artboardCount > 1, disabled: !hasMatches }
          ),
          el('div', { className: 'ns-btn-grid-2' }, [
            actionBtn('Exportar SVG', 'download', 'exportSvg', null),
            actionBtn('Exportar PNG', 'image', 'exportPng', null),
          ]),
        ],
        scopeIsAll && artboardCount > 1
      ),
    ]);
    body.appendChild(actionsCard);
  } else {
    body.appendChild(
      el('div', { className: 'ns-card ns-empty-state' }, [
        icon('neuralShape', 22),
        el('div', { className: 'ns-empty-title' }, 'Clique em qualquer forma no canvas'),
        el('div', { className: 'ns-empty-note' }, 'Com esta ferramenta ativa, até formas dentro de grupos são analisadas diretamente.'),
      ])
    );
  }

  // --- 4. Scan Artboard(s) ---
  const scanCard = el('div', { className: 'ns-card' }, [
    el('div', { className: 'ns-section-head' }, [
      el('span', { className: 'ns-section-label' }, scopeIsAll ? 'Escanear todas as pranchetas' : 'Escanear prancheta atual'),
      scan ? el('span', { className: 'ns-count-pill font-mono-num' }, `${scan.total} formas`) : null,
    ]),
    el('div', { className: 'ns-btn-row' }, [
      el(
        'button',
        {
          className: `studio-btn primary ${isMobile ? 'ns-touch-btn' : ''}`,
          style: { flex: '1' },
          'data-ns-scan-all': 'true',
          onClick: () => onScanAll?.(),
        },
        [icon('search', 13), el('span', {}, 'Identificar todas as formas')]
      ),
      scan && !ref
        ? el(
            'button',
            {
              className: `studio-btn ${isMobile ? 'ns-touch-btn' : ''}`,
              onClick: () => onClear?.(),
            },
            'Limpar'
          )
        : null,
    ]),
  ]);

  if (scan) {
    const activeClasses = (scan.byClass || []).filter((c) => c.count > 0);
    if (activeClasses.length === 0) {
      scanCard.appendChild(
        el(
          'div',
          { className: 'ns-empty-note', style: { marginTop: '6px' } },
          scopeIsAll
            ? 'Nenhuma forma vetorial visível encontrada nas pranchetas.'
            : 'Nenhuma forma vetorial visível encontrada na prancheta atual.'
        )
      );
    } else {
      const grid = el('div', { className: 'ns-cat-grid' });
      activeClasses.forEach((cat) => {
        grid.appendChild(
          el(
            'button',
            {
              className: `ns-cat-chip ${isMobile ? 'ns-touch-btn' : ''}`,
              title: `Selecionar todas as ${cat.count} ${cat.plural.toLowerCase()}`,
              onClick: () => onSelectCategory?.(cat),
            },
            [
              el('span', { className: 'ns-color-dot', style: { background: cat.color } }),
              el('span', { className: 'ns-cat-label' }, cat.plural),
              el('span', { className: 'ns-cat-count font-mono-num' }, String(cat.count)),
            ]
          )
        );
      });
      scanCard.appendChild(grid);
    }
  }
  body.appendChild(scanCard);

  // --- 5. Local Neural Network Summary ---
  const accText = modelMeta?.accuracy != null ? `${(modelMeta.accuracy * 100).toFixed(1)}%` : '—';
  const lossText = modelMeta?.loss != null ? Number(modelMeta.loss).toFixed(4) : '—';
  const modelCard = el('div', { className: 'ns-card ns-model-card' }, [
    el('div', { className: 'ns-section-label' }, 'Rede Neural Local'),
    el('div', { className: 'ns-meta-grid' }, [
      el('div', { className: 'ns-meta-item' }, [
        el('span', { className: 'ns-meta-k' }, 'Arquitetura'),
        el('span', { className: 'ns-meta-v font-mono-num' }, modelMeta?.architecture || '22 → 28 → 18 → 10'),
      ]),
      el('div', { className: 'ns-meta-item' }, [
        el('span', { className: 'ns-meta-k' }, 'Acurácia val.'),
        el('span', { className: 'ns-meta-v font-mono-num ns-good' }, accText),
      ]),
      el('div', { className: 'ns-meta-item' }, [
        el('span', { className: 'ns-meta-k' }, 'Loss final'),
        el('span', { className: 'ns-meta-v font-mono-num' }, lossText),
      ]),
      el('div', { className: 'ns-meta-item' }, [
        el('span', { className: 'ns-meta-k' }, 'Treino'),
        el('span', { className: 'ns-meta-v font-mono-num' }, `${modelMeta?.samples || 800} am. · ${modelMeta?.epochs || 55} ép.`),
      ]),
    ]),
    el(
      'button',
      {
        className: `studio-btn ${isMobile ? 'ns-touch-btn' : ''}`,
        style: { width: '100%' },
        disabled: isTraining,
        'data-ns-retrain': 'true',
        onClick: () => onRetrain?.(),
      },
      [icon('rotateCw', 13), el('span', {}, isTraining ? 'Retreinando...' : 'Retreinar rede neural')]
    ),
  ]);
  body.appendChild(modelCard);

  root.appendChild(body);
  bindPanelScrollMemory(body, `panel:neuralShape:${isMobile ? 'm' : 'd'}`);
  return root;
}
