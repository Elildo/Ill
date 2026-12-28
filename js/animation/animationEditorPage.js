/**
 * Animador de Objetos — Dedicated Mobile-First Liquid Glass Light Animation Editor Page.
 * Modular orchestrator connecting artboard selection, live SVG preview stage,
 * scrubbable keyframe timeline, full object parameter inspector, presets, and exporters.
 */

import { el } from '../core/dom.js';
import { cloneDeep } from '../core/objectManager.js';
import { getArtboardObjects } from '../document/artboardEngine.js';
import { icon } from '../ui/icons.js';
import {
  applyPresetToObject,
  clearObjectAnimation,
  clearTrack,
  deleteKeyframe,
  evaluateArtboardAtTime,
  getAnimationStats,
  getEffectivePropertyValue,
  getKeyframeAtTime,
  moveKeyframe,
  stepPlayheadTime,
  updateKeyframeEasing,
  upsertKeyframe,
} from './animationEngine.js';
import {
  ANIMATION_PRESETS,
  coerceParamValue,
  createEmptyArtboardAnimation,
  findParamDescriptor,
  getObjectParameterGroups,
  getValueAtPath,
  normalizeArtboardAnimation,
} from './animationSchema.js';
import { buildEasingPicker, buildParamControlRow } from './animationControls.js';
import { createAnimationStage } from './animationStage.js';
import { createAnimationTimeline } from './animationTimeline.js';
import {
  exportAnimationToCss,
  exportAnimationToJson,
  exportAnimationToSmilSnippet,
} from './animationExporter.js';

const OBJECT_KIND_LABELS = {
  shape: 'Forma',
  path: 'Caminho',
  text: 'Texto',
  image: 'Imagem',
  video: 'Vídeo',
  group: 'Grupo',
  light: 'Luz 2D',
  symbolInstance: 'Símbolo',
  smartObject: 'Inteligente',
  dimension: 'Cota',
};

function downloadTextFile(filename, content, mime = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function openAnimationEditorPage({
  doc,
  initialArtboardId = null,
  initialObjectId = null,
  onCommitDoc,
  onNotify,
}) {
  const workingDoc = cloneDeep(doc);
  if (!workingDoc.animations || typeof workingDoc.animations !== 'object') {
    workingDoc.animations = {};
  }

  const artboards = Array.isArray(workingDoc.artboards) ? workingDoc.artboards : [];
  if (artboards.length === 0) {
    onNotify?.('Nenhuma prancheta disponível para animar.', 'warning');
    return null;
  }

  let activeArtboardId =
    initialArtboardId && artboards.some((a) => a.id === initialArtboardId)
      ? initialArtboardId
      : (workingDoc.activeArtboardId && artboards.some((a) => a.id === workingDoc.activeArtboardId)
          ? workingDoc.activeArtboardId
          : artboards[0].id);

  function getArtboard() {
    return artboards.find((a) => a.id === activeArtboardId) || artboards[0];
  }

  function getAnim(artId = activeArtboardId) {
    if (!workingDoc.animations[artId]) {
      workingDoc.animations[artId] = createEmptyArtboardAnimation(artId);
    } else {
      workingDoc.animations[artId] = normalizeArtboardAnimation(workingDoc.animations[artId], artId);
    }
    return workingDoc.animations[artId];
  }

  function setAnim(nextAnim) {
    workingDoc.animations[activeArtboardId] = normalizeArtboardAnimation(nextAnim, activeArtboardId);
    dirty = true;
  }

  function getObjectsForActiveArtboard() {
    return getArtboardObjects(workingDoc, activeArtboardId).filter((o) => o && o.transform);
  }

  let dirty = false;
  let playheadMs = 0;
  let isPlaying = false;
  let playDirection = 1;
  let playSpeed = 1;
  let rafId = null;
  let lastTickTs = 0;
  let activeTab = 'stage'; // mobile tabs: 'stage' | 'params' | 'presets' | 'export'
  let activeCategoryId = 'transform';
  let focusedParamPath = 'transform.x';
  let exportFormat = 'css'; // 'css' | 'json' | 'smil'
  let searchQuery = '';

  const initialObjs = getObjectsForActiveArtboard();
  let selectedObjectId =
    initialObjectId && initialObjs.some((o) => o.id === initialObjectId)
      ? initialObjectId
      : (initialObjs[0]?.id || null);

  function getSelectedObject() {
    if (!selectedObjectId) return null;
    const obj = workingDoc.objects?.[selectedObjectId];
    return obj && obj.artboardId === activeArtboardId ? obj : null;
  }

  function findParamLabel(obj, propPath) {
    const desc = findParamDescriptor(obj, propPath);
    return desc ? desc.label : propPath;
  }

  // Root overlay container (Liquid Glass Light isolated theme)
  const overlay = el('div', {
    className: 'anim-page-overlay',
    role: 'dialog',
    'aria-modal': 'true',
    'aria-label': 'Animador de Objetos',
  });

  // Top Header (compact <= 56px, 3 clean zones)
  const backBtn = el(
    'button',
    {
      type: 'button',
      className: 'anim-header-btn',
      'aria-label': 'Voltar ao editor',
      title: 'Fechar (Esc)',
      onClick: closePage,
    },
    icon('chevronLeft', 20)
  );

  const artSelect = el(
    'select',
    {
      className: 'anim-artboard-select',
      'aria-label': 'Escolher prancheta',
      onChange: () => {
        stopPlayback();
        activeArtboardId = artSelect.value;
        playheadMs = 0;
        const objs = getObjectsForActiveArtboard();
        selectedObjectId = objs[0]?.id || null;
        activeCategoryId = 'transform';
        refreshAll();
      },
    },
    artboards.map((a) => el('option', { value: a.id, selected: a.id === activeArtboardId }, a.name || 'Prancheta'))
  );

  const saveBtn = el(
    'button',
    {
      type: 'button',
      className: 'anim-save-btn',
      onClick: () => {
        stopPlayback();
        onCommitDoc?.(cloneDeep(workingDoc), `Salvar animação (${getArtboard().name})`);
        dirty = false;
        onNotify?.('Animação salva no documento!', 'success');
        closePage();
      },
    },
    [icon('check', 16), el('span', {}, 'Salvar')]
  );

  const topbar = el('header', { className: 'anim-topbar' }, [
    el('div', { className: 'anim-topbar-left' }, [backBtn, el('span', { className: 'anim-brand-title' }, 'Animação')]),
    el('div', { className: 'anim-topbar-center' }, [artSelect]),
    el('div', { className: 'anim-topbar-right' }, [saveBtn]),
  ]);

  // Stage & Timeline components
  const stage = createAnimationStage({
    onSelectObject: (oid) => {
      selectedObjectId = oid;
      refreshAll();
    },
  });

  const timeline = createAnimationTimeline({
    onTogglePlay: togglePlayback,
    onSeek: (ms) => {
      playheadMs = Math.max(0, Math.min(getAnim().durationMs, ms));
      renderStageOnly();
      timeline.updatePlayheadFast(playheadMs, getAnim().durationMs);
      refreshParamsOnly();
    },
    onStepFrame: (dir) => {
      stopPlayback();
      const anim = getAnim();
      const stepMs = 1000 / Math.max(1, anim.fps || 30);
      playheadMs = Math.max(0, Math.min(anim.durationMs, Math.round((playheadMs + dir * stepMs) * 10) / 10));
      refreshAll();
    },
    onJumpStart: () => {
      stopPlayback();
      playheadMs = 0;
      refreshAll();
    },
    onJumpEnd: () => {
      stopPlayback();
      playheadMs = getAnim().durationMs;
      refreshAll();
    },
    onToggleLoop: () => {
      const a = getAnim();
      setAnim({ ...a, loop: !a.loop });
      refreshTimelineOnly();
    },
    onTogglePingPong: () => {
      const a = getAnim();
      setAnim({ ...a, pingPong: !a.pingPong });
      refreshTimelineOnly();
    },
    onChangeDuration: (durMs) => {
      const a = getAnim();
      setAnim({ ...a, durationMs: durMs });
      playheadMs = Math.min(playheadMs, durMs);
      refreshAll();
    },
    onChangeFps: (fps) => {
      const a = getAnim();
      setAnim({ ...a, fps });
      refreshTimelineOnly();
    },
    onChangeSpeed: (sp) => {
      playSpeed = sp;
    },
    onSelectObject: (oid) => {
      selectedObjectId = oid;
      refreshAll();
    },
    onFocusTrack: (propPath) => {
      focusedParamPath = propPath;
      refreshParamsOnly();
      refreshTimelineOnly();
    },
    onMoveKeyframe: (objId, propPath, kfId, newMs, committed) => {
      setAnim(moveKeyframe(getAnim(), objId, propPath, kfId, newMs));
      playheadMs = newMs;
      renderStageOnly();
      if (committed) refreshAll();
    },
    onDeleteKeyframe: (objId, propPath, kfId) => {
      setAnim(deleteKeyframe(getAnim(), objId, propPath, kfId));
      refreshAll();
    },
  });

  // Panels
  const metaLine = el('div', { className: 'anim-meta-line' });
  const objectsListEl = el('div', { className: 'anim-objects-list' });
  const presetsListEl = el('div', { className: 'anim-presets-list' });
  const paramsPanelEl = el('div', { className: 'anim-params-panel' });
  const exportPanelEl = el('div', { className: 'anim-export-panel' });

  const leftCol = el('aside', { className: 'anim-col anim-col-left' }, [
    el('div', { className: 'anim-section-head' }, [
      el('h2', { className: 'anim-section-title' }, 'Objetos da Prancheta'),
      metaLine,
    ]),
    objectsListEl,
    el('div', { className: 'anim-section-head anim-presets-desktop-head' }, [
      el('h2', { className: 'anim-section-title' }, 'Presets Rápidos'),
    ]),
    presetsListEl,
  ]);

  const centerCol = el('main', { className: 'anim-col anim-col-center' }, [
    el('div', { className: 'anim-stage-card' }, [stage.el]),
    el('div', { className: 'anim-timeline-card' }, [timeline.el]),
  ]);

  const rightCol = el('aside', { className: 'anim-col anim-col-right' }, [
    paramsPanelEl,
  ]);

  const mobileSubHost = el('div', { className: 'anim-mobile-subhost' });
  const workspace = el('div', { className: 'anim-workspace' }, [leftCol, centerCol, rightCol, mobileSubHost]);

  // Mobile bottom navigation dock (44px+ touch targets)
  const navTabs = [
    { id: 'stage', label: 'Palco', ic: 'film' },
    { id: 'params', label: 'Parâmetros', ic: 'sliders' },
    { id: 'presets', label: 'Presets', ic: 'sparkles' },
    { id: 'export', label: 'Exportar', ic: 'download' },
  ];
  const bottomNav = el('nav', { className: 'anim-bottom-nav', 'aria-label': 'Seções da animação' });

  function renderBottomNav() {
    bottomNav.innerHTML = '';
    navTabs.forEach((tb) => {
      bottomNav.appendChild(
        el(
          'button',
          {
            type: 'button',
            className: `anim-nav-tab${activeTab === tb.id ? ' is-active' : ''}`,
            'aria-pressed': String(activeTab === tb.id),
            onClick: () => {
              activeTab = tb.id;
              syncMobileTab();
              renderBottomNav();
            },
          },
          [icon(tb.ic, 20), el('span', {}, tb.label)]
        )
      );
    });
  }

  function syncMobileTab() {
    overlay.dataset.tab = activeTab;
    mobileSubHost.innerHTML = '';
    if (activeTab === 'export') {
      renderExportPanel();
      mobileSubHost.appendChild(exportPanelEl);
    }
  }

  // Renderers
  function renderStageOnly() {
    const art = getArtboard();
    const evaluatedDoc = evaluateArtboardAtTime(workingDoc, art.id, getAnim(), playheadMs);
    stage.renderFrame({
      doc: evaluatedDoc,
      artboard: art,
      selectedObjectId,
      showSelectionOutline: !isPlaying,
    });
  }

  function renderMetaAndObjects() {
    const art = getArtboard();
    const objs = getObjectsForActiveArtboard();
    const anim = getAnim();
    const stats = getAnimationStats(anim);

    metaLine.textContent = `${objs.length} obj · ${stats.keyframeCount} kf · ${(anim.durationMs / 1000).toFixed(1)}s`;
    artSelect.value = art.id;

    objectsListEl.innerHTML = '';
    if (objs.length === 0) {
      objectsListEl.appendChild(el('p', { className: 'anim-empty-hint' }, 'Esta prancheta ainda não possui objetos.'));
      return;
    }

    objs.forEach((obj) => {
      const kCount = Object.values(anim.tracks?.[obj.id] || {}).reduce(
        (sum, tr) => sum + (tr?.keyframes?.length || 0),
        0
      );
      const isSel = obj.id === selectedObjectId;
      objectsListEl.appendChild(
        el(
          'button',
          {
            type: 'button',
            className: `anim-obj-item${isSel ? ' is-selected' : ''}`,
            onClick: () => {
              selectedObjectId = obj.id;
              refreshAll();
            },
          },
          [
            el('div', { className: 'anim-obj-item-main' }, [
              el('span', { className: 'anim-obj-name' }, obj.name || 'Objeto'),
              el('span', { className: 'anim-obj-meta' }, [
                OBJECT_KIND_LABELS[obj.kind] || obj.kind,
                kCount > 0 ? ` · ${kCount} kf` : '',
              ].join('')),
            ]),
            kCount > 0 ? icon('diamondFilled', 13) : icon('chevronRight', 15),
          ]
        )
      );
    });
  }

  function renderPresets() {
    presetsListEl.innerHTML = '';
    const selObj = getSelectedObject();
    if (!selObj) {
      presetsListEl.appendChild(el('p', { className: 'anim-empty-hint' }, 'Selecione um objeto para aplicar presets.'));
      return;
    }

    const grid = el('div', { className: 'anim-presets-grid' });
    ANIMATION_PRESETS.forEach((pr) => {
      grid.appendChild(
        el(
          'button',
          {
            type: 'button',
            className: 'anim-preset-card',
            onClick: () => {
              stopPlayback();
              setAnim(applyPresetToObject(getAnim(), selObj, pr.id));
              refreshAll();
              onNotify?.(`Preset "${pr.name}" aplicado em ${selObj.name}.`, 'success');
            },
          },
          [
            el('span', { className: 'anim-preset-name' }, pr.name),
            el('span', { className: 'anim-preset-desc' }, pr.description),
          ]
        )
      );
    });
    presetsListEl.appendChild(grid);

    const hasObjAnim = Boolean(getAnim().tracks?.[selObj.id]);
    if (hasObjAnim) {
      presetsListEl.appendChild(
        el(
          'button',
          {
            type: 'button',
            className: 'anim-clear-btn',
            onClick: () => {
              stopPlayback();
              setAnim(clearObjectAnimation(getAnim(), selObj.id));
              refreshAll();
              onNotify?.(`Animação de "${selObj.name}" removida.`, 'info');
            },
          },
          [icon('trash', 15), el('span', {}, 'Limpar animação deste objeto')]
        )
      );
    }
  }

  function refreshParamsOnly() {
    paramsPanelEl.innerHTML = '';
    const selObj = getSelectedObject();
    if (!selObj) {
      paramsPanelEl.appendChild(
        el('div', { className: 'anim-empty-card' }, [
          icon('sliders', 24),
          el('p', { className: 'anim-empty-hint' }, 'Selecione um objeto no palco ou na lista para editar todos os parâmetros.'),
        ])
      );
      return;
    }

    const anim = getAnim();
    const groups = getObjectParameterGroups(selObj);
    if (!groups.some((g) => g.id === activeCategoryId)) {
      activeCategoryId = groups[0]?.id || 'transform';
    }

    // Object quick header + export shortcut on desktop
    const head = el('div', { className: 'anim-params-head' }, [
      el('div', { className: 'anim-params-title-wrap' }, [
        el('h2', { className: 'anim-section-title' }, selObj.name || 'Objeto'),
        el('span', { className: 'anim-meta-line' }, `${OBJECT_KIND_LABELS[selObj.kind] || selObj.kind} · ${(playheadMs / 1000).toFixed(2)}s`),
      ]),
      el(
        'button',
        {
          type: 'button',
          className: 'anim-icon-btn',
          title: 'Exportar código da animação',
          'aria-label': 'Exportar animação',
          onClick: () => {
            activeTab = 'export';
            syncMobileTab();
            renderBottomNav();
          },
        },
        icon('download', 16)
      ),
    ]);

    // Search filter
    const searchInput = el('input', {
      type: 'search',
      className: 'anim-search-input',
      placeholder: 'Buscar parâmetro...',
      value: searchQuery,
      'aria-label': 'Buscar parâmetro',
      onInput: () => {
        searchQuery = searchInput.value;
        renderParamRows();
      },
    });

    // Category tabs
    const catBar = el('div', { className: 'anim-cat-bar', role: 'tablist', 'aria-label': 'Categorias de parâmetros' });
    groups.forEach((g) => {
      const hasAnyKf = g.params.some((pr) => Boolean(anim.tracks?.[selObj.id]?.[pr.path]?.keyframes?.length));
      catBar.appendChild(
        el(
          'button',
          {
            type: 'button',
            role: 'tab',
            'aria-selected': String(g.id === activeCategoryId),
            className: `anim-cat-tab${g.id === activeCategoryId ? ' is-active' : ''}${hasAnyKf ? ' has-kf' : ''}`,
            onClick: () => {
              activeCategoryId = g.id;
              searchQuery = '';
              refreshParamsOnly();
            },
          },
          g.shortLabel || g.label
        )
      );
    });

    // Focused keyframe easing bar (if playhead sits on a keyframe)
    const activeKf = getKeyframeAtTime(anim, selObj.id, focusedParamPath, playheadMs, 40);
    const easingHost = el('div', { className: 'anim-easing-bar' });
    if (activeKf) {
      easingHost.append(
        el('span', { className: 'anim-easing-label' }, `Curva (${findParamLabel(selObj, focusedParamPath)})`),
        buildEasingPicker({
          value: activeKf.easing || 'easeInOut',
          customBezier: activeKf.bezier,
          onChange: (nextEasing, nextBezier) => {
            setAnim(updateKeyframeEasing(getAnim(), selObj.id, focusedParamPath, activeKf.id, nextEasing, nextBezier));
            refreshParamsOnly();
          },
        })
      );
    }

    const rowsHost = el('div', { className: 'anim-params-rows' });

    function renderParamRows() {
      rowsHost.innerHTML = '';
      const q = searchQuery.trim().toLowerCase();
      const targetParams = q
        ? groups.flatMap((g) => g.params).filter((pr) => pr.label.toLowerCase().includes(q) || pr.path.toLowerCase().includes(q))
        : (groups.find((g) => g.id === activeCategoryId)?.params || []);

      if (targetParams.length === 0) {
        rowsHost.appendChild(el('p', { className: 'anim-empty-hint' }, 'Nenhum parâmetro encontrado.'));
        return;
      }

      const curAnim = getAnim();
      targetParams.forEach((desc) => {
        const baseVal = getValueAtPath(selObj, desc.path, desc.defaultVal);
        const effVal = getEffectivePropertyValue(selObj, curAnim, desc.path, playheadMs);
        const track = curAnim.tracks?.[selObj.id]?.[desc.path];
        const kfAtNow = getKeyframeAtTime(curAnim, selObj.id, desc.path, playheadMs, 40);

        rowsHost.appendChild(
          buildParamControlRow({
            desc,
            value: effVal,
            baseValue: baseVal,
            hasTrack: Boolean(track?.keyframes?.length),
            keyframeAtPlayhead: Boolean(kfAtNow),
            isFocused: focusedParamPath === desc.path,
            onFocus: (path) => {
              if (focusedParamPath === path) return;
              focusedParamPath = path;
              refreshParamsOnly();
            },
            onChange: (d, rawVal, committed) => {
              const coerced = coerceParamValue(d, rawVal);
              focusedParamPath = d.path;
              setAnim(upsertKeyframe(getAnim(), selObj.id, d.path, playheadMs, coerced, kfAtNow?.easing || 'easeInOut', kfAtNow?.bezier || null));
              renderStageOnly();
              if (committed) {
                refreshTimelineOnly();
                renderMetaAndObjects();
                refreshParamsOnly();
              }
            },
            onToggleKeyframe: (d, currentVal) => {
              focusedParamPath = d.path;
              const existing = getKeyframeAtTime(getAnim(), selObj.id, d.path, playheadMs, 40);
              if (existing) {
                setAnim(deleteKeyframe(getAnim(), selObj.id, d.path, existing.id));
              } else {
                setAnim(upsertKeyframe(getAnim(), selObj.id, d.path, playheadMs, coerceParamValue(d, currentVal), 'easeInOut'));
              }
              refreshAll();
            },
            onReset: (d) => {
              setAnim(clearTrack(getAnim(), selObj.id, d.path));
              refreshAll();
            },
          })
        );
      });
    }

    renderParamRows();
    paramsPanelEl.append(head, searchInput, catBar);
    if (activeKf) paramsPanelEl.append(easingHost);
    paramsPanelEl.append(rowsHost);
  }

  function renderExportPanel() {
    exportPanelEl.innerHTML = '';
    const art = getArtboard();
    const anim = getAnim();

    const formatTabs = el('div', { className: 'anim-export-tabs' }, [
      ['css', 'CSS @keyframes'],
      ['json', 'JSON'],
      ['smil', 'SVG SMIL'],
    ].map(([id, label]) =>
      el(
        'button',
        {
          type: 'button',
          className: `anim-cat-tab${exportFormat === id ? ' is-active' : ''}`,
          onClick: () => {
            exportFormat = id;
            renderExportPanel();
          },
        },
        label
      )
    ));

    const code =
      exportFormat === 'css'
        ? exportAnimationToCss(workingDoc, art, anim)
        : exportFormat === 'json'
        ? exportAnimationToJson(workingDoc, art, anim)
        : exportAnimationToSmilSnippet(workingDoc, art, anim);

    const codeArea = el('textarea', {
      className: 'anim-export-code',
      readOnly: true,
      value: code,
      'aria-label': 'Código exportado da animação',
    });

    const actions = el('div', { className: 'anim-export-actions' }, [
      el(
        'button',
        {
          type: 'button',
          className: 'anim-action-btn',
          onClick: async () => {
            try {
              await navigator.clipboard.writeText(code);
              onNotify?.('Código copiado para a área de transferência!', 'success');
            } catch {
              codeArea.select();
              onNotify?.('Selecione e copie o código manualmente.', 'info');
            }
          },
        },
        [icon('copy', 16), el('span', {}, 'Copiar')]
      ),
      el(
        'button',
        {
          type: 'button',
          className: 'anim-action-btn is-primary',
          onClick: () => {
            const ext = exportFormat === 'css' ? 'css' : exportFormat === 'json' ? 'json' : 'svg';
            const baseName = (art.name || 'animacao').toLowerCase().replace(/[^a-z0-9]+/g, '-');
            downloadTextFile(`${baseName}-animacao.${ext}`, code);
            onNotify?.(`Arquivo ${baseName}-animacao.${ext} baixado!`, 'success');
          },
        },
        [icon('download', 16), el('span', {}, 'Baixar')]
      ),
    ]);

    exportPanelEl.append(
      el('div', { className: 'anim-section-head' }, [
        el('h2', { className: 'anim-section-title' }, 'Exportar Animação'),
        el(
          'button',
          {
            type: 'button',
            className: 'anim-icon-btn',
            'aria-label': 'Fechar exportação',
            onClick: () => {
              activeTab = 'params';
              syncMobileTab();
              renderBottomNav();
            },
          },
          icon('close', 16)
        ),
      ]),
      formatTabs,
      codeArea,
      actions
    );
  }

  function refreshTimelineOnly() {
    timeline.render({
      doc: workingDoc,
      anim: getAnim(),
      playheadMs,
      isPlaying,
      speed: playSpeed,
      selectedObjectId,
      focusedParamPath,
      artboardObjects: getObjectsForActiveArtboard(),
      findParamLabel,
    });
  }

  function refreshAll() {
    renderMetaAndObjects();
    renderStageOnly();
    refreshTimelineOnly();
    renderPresets();
    refreshParamsOnly();
    if (activeTab === 'export') renderExportPanel();
  }

  // Real-time playback loop
  function tick(ts) {
    if (!isPlaying) return;
    if (!lastTickTs) lastTickTs = ts;
    const rawDelta = Math.min(100, ts - lastTickTs);
    lastTickTs = ts;
    const anim = getAnim();
    const res = stepPlayheadTime(playheadMs, rawDelta * playSpeed, anim.durationMs, {
      loop: anim.loop,
      pingPong: anim.pingPong,
      direction: playDirection,
    });
    playheadMs = res.timeMs;
    playDirection = res.direction;
    renderStageOnly();
    timeline.updatePlayheadFast(playheadMs, anim.durationMs);
    if (res.ended) {
      stopPlayback();
      refreshTimelineOnly();
      refreshParamsOnly();
      return;
    }
    rafId = window.requestAnimationFrame(tick);
  }

  function togglePlayback() {
    if (isPlaying) {
      stopPlayback();
      refreshTimelineOnly();
      renderStageOnly();
      refreshParamsOnly();
    } else {
      const anim = getAnim();
      if (playheadMs >= anim.durationMs && !anim.pingPong) playheadMs = 0;
      isPlaying = true;
      lastTickTs = 0;
      refreshTimelineOnly();
      rafId = window.requestAnimationFrame(tick);
    }
  }

  function stopPlayback() {
    isPlaying = false;
    if (rafId !== null) {
      window.cancelAnimationFrame(rafId);
      rafId = null;
    }
    lastTickTs = 0;
  }

  function onKeyDown(e) {
    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT')) {
      if (e.key === 'Escape') closePage();
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      closePage();
    } else if (e.key === ' ') {
      e.preventDefault();
      togglePlayback();
    } else if (e.key === 'Home') {
      e.preventDefault();
      stopPlayback();
      playheadMs = 0;
      refreshAll();
    } else if (e.key === 'End') {
      e.preventDefault();
      stopPlayback();
      playheadMs = getAnim().durationMs;
      refreshAll();
    }
  }

  function closePage() {
    stopPlayback();
    window.removeEventListener('keydown', onKeyDown);
    if (dirty) {
      onNotify?.('Alterações não salvas descartadas.', 'info');
    }
    overlay.remove();
  }

  overlay.append(topbar, workspace, bottomNav);
  document.body.appendChild(overlay);
  window.addEventListener('keydown', onKeyDown);

  syncMobileTab();
  renderBottomNav();
  refreshAll();

  return {
    close: closePage,
    refresh: refreshAll,
  };
}
