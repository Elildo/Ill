import { el } from '../core/dom.js';
import {
  DEFAULT_WATER_DROP_CONFIG,
  WATER_DROP_CATEGORIES,
  WATER_DROP_PRESETS,
  canObjectUseWaterDrop,
  createWaterDropFromPreset,
  normalizeWaterDropConfig,
} from '../geometry/waterDropEngine.js';
import {
  INCIDENT_MEDIUM_PRESETS,
  SNELL_MODES,
  evaluateOpticalEquation,
} from '../geometry/liquidGlassEngine.js';
import { icon } from '../ui/icons.js';

const CUSTOM_PRESETS_KEY = 'illustra_water_drop_presets_v1';

export function loadCustomWaterDropPresets() {
  try {
    const raw = localStorage.getItem(CUSTOM_PRESETS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((p) => p && typeof p.id === 'string' && typeof p.name === 'string' && p.config)
      : [];
  } catch {
    return [];
  }
}

export function saveCustomWaterDropPresets(list) {
  try {
    localStorage.setItem(CUSTOM_PRESETS_KEY, JSON.stringify((list || []).slice(0, 24)));
  } catch {
    // Ignore storage errors
  }
}

// Persistent collapse state across re-renders
const categoryOpenState = {
  geometry: true,
  optics: true,
  lighting: true,
  shadows: false,
};

/**
 * Builds the dedicated, collapsible, touch-friendly Water Drop properties panel.
 */
export function buildWaterDropPanel(ctx) {
  const {
    obj,
    selectedIds = [],
    doc,
    hasCopiedWaterDrop = false,
    showHandles = true,
    onApplyWaterDrop,
    onUpdateWaterDrop,
    onRemoveWaterDrop,
    onResetWaterDrop,
    onCopyWaterDrop,
    onPasteWaterDrop,
    onDuplicateWaterDrop,
    onToggleHandles,
    onNotify,
  } = ctx;

  const validTargets = (selectedIds || [])
    .map((id) => doc?.objects?.[id])
    .filter((o) => canObjectUseWaterDrop(o));
  const targetObj = obj && canObjectUseWaterDrop(obj) ? obj : (validTargets[0] || null);
  const card = el('section', { className: 'prop-section wd-panel', 'data-water-drop-panel': 'true' });

  const header = el('div', { className: 'wd-header' }, [
    el('div', { className: 'wd-title-row' }, [
      el('span', { className: 'wd-badge-icon' }, icon('waterDrop', 14)),
      el('span', { className: 'prop-section-title' }, 'Water Drop — Gota de Água'),
    ]),
    targetObj?.waterDrop?.enabled
      ? el(
          'button',
          {
            className: 'mini-chip-btn',
            'data-active': String(Boolean(targetObj.waterDrop.compareOriginal)),
            title: 'Alternar entre objeto original e efeito de gota de água',
            onClick: () =>
              onUpdateWaterDrop?.(
                { compareOriginal: !targetObj.waterDrop.compareOriginal },
                true,
                'Water Drop: Comparar original'
              ),
          },
          [icon('eye', 12), el('span', {}, targetObj.waterDrop.compareOriginal ? 'Original' : 'Comparar')]
        )
      : null,
  ].filter(Boolean));
  card.appendChild(header);

  if (!targetObj) {
    card.appendChild(
      el('p', { className: 'wd-empty-hint' }, 'Selecione uma forma, caminho, texto, imagem ou grupo para transformar em gota de água realista.')
    );
    return card;
  }

  const rawWd = targetObj.waterDrop;
  const isEnabled = Boolean(rawWd?.enabled);
  const wdCfg = normalizeWaterDropConfig(rawWd || { ...DEFAULT_WATER_DROP_CONFIG, enabled: false });
  const multiLabel = validTargets.length > 1 ? ` (${validTargets.length})` : '';

  // Primary action bar (Enable/Apply, Toggle, Copy, Paste, Reset, Remove)
  const primaryActions = el('div', { className: 'wd-actions-row' });
  if (!isEnabled) {
    primaryActions.appendChild(
      el(
        'button',
        {
          className: 'studio-btn primary sm wd-flex-1',
          'data-wd-action': 'enable',
          onClick: () => onApplyWaterDrop?.(createWaterDropFromPreset(wdCfg.presetId || 'crystal')),
        },
        [icon('waterDrop', 13), el('span', {}, `Transformar em Gota${multiLabel}`)]
      )
    );
  } else {
    primaryActions.appendChild(
      el(
        'button',
        {
          className: 'studio-btn outline sm wd-flex-1',
          'data-wd-action': 'toggle',
          title: 'Desativar temporariamente mantendo todos os parâmetros',
          onClick: () => onUpdateWaterDrop?.({ enabled: false }, true, 'Desativar Water Drop'),
        },
        [icon('eyeOff', 12), el('span', {}, 'Desativar')]
      )
    );
    primaryActions.appendChild(
      el(
        'button',
        {
          className: 'studio-btn outline sm',
          'data-wd-action': 'duplicate',
          title: 'Duplicar gota de água',
          onClick: () => onDuplicateWaterDrop?.(),
        },
        icon('copy', 12)
      )
    );
    primaryActions.appendChild(
      el(
        'button',
        {
          className: 'studio-btn outline sm',
          'data-wd-action': 'reset',
          title: 'Redefinir todos os parâmetros',
          onClick: () => onResetWaterDrop?.(),
        },
        icon('rotateCcw', 12)
      )
    );
    primaryActions.appendChild(
      el(
        'button',
        {
          className: 'studio-btn outline sm wd-danger-btn',
          'data-wd-action': 'remove',
          title: 'Remover efeito e restaurar objeto original',
          onClick: () => onRemoveWaterDrop?.(),
        },
        icon('trash', 12)
      )
    );
  }
  card.appendChild(primaryActions);

  // Copy / Paste + Direct Handles row
  const utilityRow = el('div', { className: 'wd-utility-row' });
  utilityRow.appendChild(
    el(
      'button',
      {
        className: 'mini-chip-btn',
        disabled: !rawWd,
        title: 'Copiar parâmetros de Water Drop deste objeto',
        onClick: () => onCopyWaterDrop?.(),
      },
      [icon('copy', 11), el('span', {}, 'Copiar Efeito')]
    )
  );
  utilityRow.appendChild(
    el(
      'button',
      {
        className: 'mini-chip-btn',
        disabled: !hasCopiedWaterDrop,
        title: 'Colar parâmetros de Water Drop nos objetos selecionados',
        onClick: () => onPasteWaterDrop?.(),
      },
      [icon('paste', 11), el('span', {}, `Colar${multiLabel}`)]
    )
  );
  utilityRow.appendChild(
    el(
      'button',
      {
        className: 'mini-chip-btn',
        'data-active': String(Boolean(showHandles)),
        title: 'Exibir ou ocultar alças interativas diretamente sobre a gota',
        onClick: () => onToggleHandles?.(!showHandles),
      },
      [icon('sliders', 11), el('span', {}, 'Alças')]
    )
  );
  card.appendChild(utilityRow);

  // Material Presets Grid (8 built-in)
  const presetsWrap = el('div', { className: 'wd-presets-wrap' }, [
    el('div', { className: 'wd-subtitle' }, 'Materiais e Predefinições'),
  ]);
  const presetGrid = el('div', { className: 'wd-preset-grid' });
  WATER_DROP_PRESETS.forEach((p) => {
    const active = isEnabled && wdCfg.presetId === p.id;
    presetGrid.appendChild(
      el(
        'button',
        {
          className: 'wd-preset-card',
          'data-active': String(active),
          title: p.name,
          onClick: () => onApplyWaterDrop?.(createWaterDropFromPreset(p.id, {
            heightScale: wdCfg.heightScale,
            widthScale: wdCfg.widthScale,
            lightX: wdCfg.lightX,
            lightY: wdCfg.lightY,
            lightAngle: wdCfg.lightAngle,
            lightElevation: wdCfg.lightElevation,
            specularOffsetX: wdCfg.specularOffsetX,
            specularOffsetY: wdCfg.specularOffsetY,
            shadowDirection: wdCfg.shadowDirection,
            shadowFollowLight: wdCfg.shadowFollowLight,
          })),
        },
        [
          el('span', { className: 'wd-preset-swatch', style: { background: p.swatch } }),
          el('span', { className: 'wd-preset-name' }, p.shortName),
        ]
      )
    );
  });
  presetsWrap.appendChild(presetGrid);

  // Custom saved presets bar
  let customPresets = loadCustomWaterDropPresets();
  const customListEl = el('div', { className: 'wd-custom-presets' });
  const renderCustomPresets = () => {
    customListEl.innerHTML = '';
    customPresets.forEach((cp) => {
      const chip = el('div', { className: 'wd-custom-chip' }, [
        el(
          'button',
          {
            className: 'wd-custom-chip-apply',
            title: `Aplicar "${cp.name}"`,
            onClick: () => onApplyWaterDrop?.(normalizeWaterDropConfig({ ...cp.config, enabled: true, compareOriginal: false })),
          },
          cp.name
        ),
        el(
          'button',
          {
            className: 'wd-custom-chip-del',
            title: `Excluir "${cp.name}"`,
            onClick: () => {
              customPresets = customPresets.filter((item) => item.id !== cp.id);
              saveCustomWaterDropPresets(customPresets);
              renderCustomPresets();
            },
          },
          '×'
        ),
      ]);
      customListEl.appendChild(chip);
    });
  };
  renderCustomPresets();

  const saveRow = el('div', { className: 'wd-save-preset-row' });
  const presetNameInput = el('input', {
    type: 'text',
    className: 'studio-input wd-preset-input',
    placeholder: 'Nome da predefinição...',
    maxLength: 28,
  });
  const saveBtn = el(
    'button',
    {
      className: 'mini-chip-btn',
      title: 'Salvar configuração atual como predefinição',
      onClick: () => {
        const name = (presetNameInput.value || '').trim() || `Gota ${customPresets.length + 1}`;
        const nextPreset = {
          id: `wdp_${Date.now().toString(36)}`,
          name,
          config: { ...wdCfg, enabled: true, compareOriginal: false },
        };
        customPresets = [nextPreset, ...customPresets].slice(0, 24);
        saveCustomWaterDropPresets(customPresets);
        presetNameInput.value = '';
        renderCustomPresets();
        onNotify?.(`Predefinição "${name}" salva!`, 'success');
      },
    },
    'Salvar'
  );
  saveRow.append(presetNameInput, saveBtn);
  presetsWrap.append(saveRow, customListEl);
  card.appendChild(presetsWrap);

  // If disabled (but previously configured), show a quick re-enable note before controls
  if (!isEnabled && rawWd) {
    card.appendChild(
      el('div', { className: 'wd-disabled-banner' }, [
        el('span', {}, 'Efeito desativado temporariamente.'),
        el(
          'button',
          {
            className: 'mini-chip-btn',
            onClick: () => onUpdateWaterDrop?.({ enabled: true }, true, 'Reativar Water Drop'),
          },
          'Reativar'
        ),
      ])
    );
  }

  // Non-destructive base options
  const togglesRow = el('div', { className: 'wd-toggles-row' }, [
    el('label', { className: 'wd-check-label' }, [
      el('input', {
        type: 'checkbox',
        checked: wdCfg.preserveOutline !== false,
        onChange: (e) => onUpdateWaterDrop?.({ preserveOutline: e.target.checked }, true, 'Water Drop: Preservar contorno'),
      }),
      el('span', {}, 'Preservar contorno'),
    ]),
    el('label', { className: 'wd-check-label' }, [
      el('input', {
        type: 'checkbox',
        checked: Boolean(wdCfg.keepOriginalFillUnder),
        onChange: (e) => onUpdateWaterDrop?.({ keepOriginalFillUnder: e.target.checked }, true, 'Water Drop: Refratar preenchimento'),
      }),
      el('span', {}, 'Refratar preenchimento'),
    ]),
  ]);
  card.appendChild(togglesRow);

  // Interactive 2D Light Source Position Pad helper
  const buildLightPad = () => {
    const pad = el('div', {
      className: 'wd-light-pad',
      title: 'Arraste para posicionar a fonte de luz 2D',
    });
    const dot = el('div', { className: 'wd-light-pad-dot' });
    const dropPreview = el('div', { className: 'wd-light-pad-drop' });
    pad.append(dropPreview, dot);

    const syncDot = (lx, ly) => {
      const px = Math.max(6, Math.min(94, 50 + (lx / 1.35) * 44));
      const py = Math.max(6, Math.min(94, 50 + (ly / 1.35) * 44));
      dot.style.left = `${px}%`;
      dot.style.top = `${py}%`;
    };
    syncDot(wdCfg.lightX, wdCfg.lightY);

    let dragging = false;
    const applyPointer = (ev, commit) => {
      const rect = pad.getBoundingClientRect();
      if (rect.width < 4 || rect.height < 4) return;
      const nx = ((ev.clientX - rect.left) / rect.width - 0.5) * 2;
      const ny = ((ev.clientY - rect.top) / rect.height - 0.5) * 2;
      const lx = Math.max(-1.4, Math.min(1.4, nx * 1.2));
      const ly = Math.max(-1.4, Math.min(1.4, ny * 1.2));
      const angle = (Math.atan2(ly, lx) * 180) / Math.PI;
      const elev = Math.max(0.15, Math.min(1.0, 1.05 - Math.hypot(lx, ly) * 0.45));
      syncDot(lx, ly);
      const patch = {
        lightX: Number(lx.toFixed(3)),
        lightY: Number(ly.toFixed(3)),
        lightAngle: Number(angle.toFixed(1)),
        lightElevation: Number(elev.toFixed(2)),
      };
      if (wdCfg.shadowFollowLight) {
        patch.shadowDirection = Number((((angle + 180 + 180) % 360) - 180).toFixed(1));
      }
      onUpdateWaterDrop?.(patch, commit, 'Water Drop: Posição da luz');
    };

    pad.addEventListener('pointerdown', (ev) => {
      dragging = true;
      pad.setPointerCapture?.(ev.pointerId);
      applyPointer(ev, false);
    });
    pad.addEventListener('pointermove', (ev) => {
      if (!dragging) return;
      applyPointer(ev, false);
    });
    const endDrag = (ev) => {
      if (!dragging) return;
      dragging = false;
      applyPointer(ev, true);
    };
    pad.addEventListener('pointerup', endDrag);
    pad.addEventListener('pointercancel', endDrag);

    return el('div', { className: 'wd-light-pad-wrap' }, [
      pad,
      el('div', { className: 'wd-light-pad-meta' }, [
        el('span', { className: 'wd-subtitle' }, 'Posição da fonte de luz 2D'),
        el('span', { className: 'font-mono-num wd-light-readout' }, `${Math.round(wdCfg.lightAngle)}° · X ${wdCfg.lightX.toFixed(2)} Y ${wdCfg.lightY.toFixed(2)}`),
        el('span', { className: 'wd-light-tip' }, 'Atualiza reflexos, bordas, refração, cáustica e sombra de forma coerente.'),
      ]),
    ]);
  };

  // Collapsible Categories (all 4 requested groups)
  WATER_DROP_CATEGORIES.forEach((cat) => {
    const isOpen = Boolean(categoryOpenState[cat.id]);
    const bodyEl = el('div', { className: `wd-cat-body ${isOpen ? '' : 'hidden'}` });
    const chev = el('span', { className: 'wd-cat-chev' }, isOpen ? '▾' : '▸');

    const headBtn = el(
      'button',
      {
        className: 'wd-cat-header',
        'aria-expanded': String(isOpen),
        onClick: () => {
          const nextOpen = !categoryOpenState[cat.id];
          categoryOpenState[cat.id] = nextOpen;
          bodyEl.classList.toggle('hidden', !nextOpen);
          chev.textContent = nextOpen ? '▾' : '▸';
          headBtn.setAttribute('aria-expanded', String(nextOpen));
        },
      },
      [el('span', {}, cat.title), chev]
    );

    if (cat.hasLightPad) {
      bodyEl.appendChild(buildLightPad());
    }

    if (cat.hasFollowLightToggle) {
      bodyEl.appendChild(
        el('label', { className: 'wd-check-label wd-follow-light' }, [
          el('input', {
            type: 'checkbox',
            checked: wdCfg.shadowFollowLight !== false,
            onChange: (e) => {
              const follow = e.target.checked;
              const patch = { shadowFollowLight: follow };
              if (follow) {
                patch.shadowDirection = Number((((wdCfg.lightAngle + 180 + 180) % 360) - 180).toFixed(1));
              }
              onUpdateWaterDrop?.(patch, true, 'Water Drop: Sombra seguir luz');
            },
          }),
          el('span', {}, 'Sombra acompanhar direção da luz'),
        ])
      );
      bodyEl.appendChild(
        el('label', { className: 'wd-check-label wd-follow-light' }, [
          el('input', {
            type: 'checkbox',
            checked: wdCfg.followSceneLight !== false,
            onChange: (e) => {
              onUpdateWaterDrop?.({ followSceneLight: e.target.checked }, true, 'Water Drop: Sincronizar com luz 2D');
            },
          }),
          el('span', {}, 'Sincronizar com luzes 2D da prancheta'),
        ])
      );
    }

    if (cat.id === 'optics') {
      const wdEq = evaluateOpticalEquation(wdCfg);
      const wdModeSel = el(
        'select',
        {
          className: 'studio-input',
          style: { width: '100%', height: '26px', fontSize: '11px' },
          onChange: (e) => onUpdateWaterDrop?.({ snellMode: e.target.value }, true, 'Water Drop: Modelo da equação'),
        },
        SNELL_MODES.map((m) => el('option', { value: m.id }, m.label))
      );
      wdModeSel.value = wdEq.mode;

      bodyEl.appendChild(
        el('div', { className: 'optical-eq-card', 'data-wd-optical-eq': 'true' }, [
          el('div', { className: 'optical-eq-formula', 'data-tir': String(wdEq.isTir) }, wdEq.formulaText),
          el('div', { className: 'optical-eq-metrics' }, [
            el('div', { className: 'optical-eq-metric' }, [
              el('span', { className: 'optical-eq-metric-label' }, wdEq.criticalDeg !== null ? 'θc crítico' : 'Ganho'),
              el('span', { className: 'optical-eq-metric-val' }, wdEq.criticalDeg !== null ? `${wdEq.criticalDeg}°` : `${wdEq.snellGain.toFixed(2)}×`),
            ]),
            el('div', { className: 'optical-eq-metric' }, [
              el('span', { className: 'optical-eq-metric-label' }, 'R₀'),
              el('span', { className: 'optical-eq-metric-val' }, `${(wdEq.fresnelR0 * 100).toFixed(1)}%`),
            ]),
            el('div', { className: 'optical-eq-metric' }, [
              el('span', { className: 'optical-eq-metric-label' }, 'R(θ₁)'),
              el('span', { className: 'optical-eq-metric-val' }, `${(wdEq.fresnelAtTheta * 100).toFixed(1)}%`),
            ]),
          ]),
          wdModeSel,
          el(
            'div',
            { className: 'optical-eq-chips' },
            INCIDENT_MEDIUM_PRESETS.map((p) =>
              el(
                'button',
                {
                  type: 'button',
                  className: 'optical-eq-chip',
                  'data-active': String(Math.abs((wdCfg.iorIncident ?? 1.0) - p.value) < 0.015),
                  onClick: () => onUpdateWaterDrop?.({ iorIncident: p.value }, true, `Water Drop: Meio incidente ${p.label}`),
                },
                `${p.label} ${p.value.toFixed(2)}`
              )
            )
          ),
        ])
      );
    }

    cat.controls.forEach((ctrl) => {
      if (ctrl.type === 'color') {
        const hexLabel = el('span', { className: 'font-mono-num wd-val' }, (wdCfg[ctrl.key] || '#E0F6FF').toUpperCase());
        const input = el('input', {
          type: 'color',
          value: wdCfg[ctrl.key] || '#E0F6FF',
          className: 'wd-color-input',
          onInput: (e) => {
            hexLabel.textContent = e.target.value.toUpperCase();
            onUpdateWaterDrop?.({ [ctrl.key]: e.target.value }, false, `Water Drop: ${ctrl.label}`);
          },
          onChange: (e) => {
            onUpdateWaterDrop?.({ [ctrl.key]: e.target.value }, true, `Water Drop: ${ctrl.label}`);
          },
        });
        bodyEl.appendChild(
          el('div', { className: 'wd-slider-row wd-color-row' }, [
            el('span', { className: 'wd-label' }, ctrl.label),
            el('div', { className: 'wd-color-right' }, [hexLabel, input]),
          ])
        );
        return;
      }

      const rawVal = Math.round((Number(wdCfg[ctrl.key]) || 0) * ctrl.scale);
      const formatVal = (sliderVal) => {
        if (ctrl.decimals) return `${(sliderVal / ctrl.scale).toFixed(ctrl.decimals)} ${ctrl.unit}`;
        return `${Math.round(sliderVal)}${ctrl.unit === '°' || ctrl.unit === '%' ? ctrl.unit : ` ${ctrl.unit}`}`;
      };
      const valEl = el('span', { className: 'font-mono-num wd-val' }, formatVal(rawVal));

      const buildPatch = (sliderVal) => {
        const realVal = sliderVal / ctrl.scale;
        const patch = { [ctrl.key]: realVal };
        if (ctrl.syncLightPos) {
          const rad = (realVal * Math.PI) / 180;
          const r = Math.max(0.42, Math.min(1.15, Math.hypot(wdCfg.lightX, wdCfg.lightY) || 0.72));
          patch.lightX = Number((Math.cos(rad) * r).toFixed(3));
          patch.lightY = Number((Math.sin(rad) * r).toFixed(3));
          if (wdCfg.shadowFollowLight) {
            patch.shadowDirection = Number((((realVal + 180 + 180) % 360) - 180).toFixed(1));
          }
        }
        if (ctrl.disablesFollowLight) {
          patch.shadowFollowLight = false;
        }
        return patch;
      };

      const range = el('input', {
        type: 'range',
        min: String(ctrl.min),
        max: String(ctrl.max),
        step: String(ctrl.step),
        value: String(rawVal),
        'data-wd-ctrl': ctrl.key,
        className: 'wd-range',
        onInput: (e) => {
          const v = Number(e.target.value);
          valEl.textContent = formatVal(v);
          onUpdateWaterDrop?.(buildPatch(v), false, `Water Drop: ${ctrl.label}`);
        },
        onChange: (e) => {
          onUpdateWaterDrop?.(buildPatch(Number(e.target.value)), true, `Water Drop: ${ctrl.label}`);
        },
      });

      bodyEl.appendChild(
        el('div', { className: 'wd-slider-row' }, [
          el('div', { className: 'wd-slider-head' }, [
            el('span', { className: 'wd-label' }, ctrl.label),
            valEl,
          ]),
          range,
        ])
      );
    });

    card.appendChild(el('div', { className: 'wd-category' }, [headBtn, bodyEl]));
  });

  return card;
}
