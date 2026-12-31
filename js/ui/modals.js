import { el } from '../core/dom.js';
import { createId } from '../core/id.js';
import { cloneDeep, createEmptyDocument } from '../core/objectManager.js';
import { mountSanitizedSvg } from '../core/safeSvg.js';
import { parseAndValidateIllustraFile, serializeIllustraFile } from '../document/illustraFormat.js';
import { DIMENSION_PRESETS } from '../document/presets.js';
import { getBuiltInTemplates } from '../document/templates.js';
import { exportArtboardsToPdfBlob } from '../export/pdfExporter.js';
import { exportArtboardToPngBlob } from '../export/pngExporter.js';
import { convertDocTextsToPaths, exportArtboardToSvg, validateSvgMarkup } from '../export/svgExporter.js';
import { exportArtboardToVectorDrawable, vectorDrawableXmlToPreviewSvg } from '../export/vectorDrawableExporter.js';
import { sanitizeAndroidResourceName } from '../export/vectorDrawableStyles.js';
import { createZipBlob, triggerDownload } from '../export/zipExporter.js';
import { DEFAULT_SNAP_CONFIG, normalizeGridConfig, normalizeSnapConfig } from '../geometry/snap.js';
import { collectBlendModeWarnings } from '../layers/layerEngine.js';
import { loadColorStore, saveColorStore } from '../color/colorEngine.js';
import { studioDB } from '../storage/indexedDB.js';
import { DEFAULT_PREFERENCES } from '../storage/localStorage.js';
import { LIQUID_GLASS_RENDERER_OPTIONS } from '../renderer/liquidGlassRendererManager.js';
import { RENDER_QUALITY_LEVELS, normalizeRenderQualityLevel } from '../renderer/renderCore.js';
import { probeGpuCapabilities } from '../renderer/rendererBackend.js';
import { PERFORMANCE_LEVELS, normalizePerformanceLevel } from '../core/performanceManager.js';
import { THEME_OPTIONS, normalizeThemeId } from './themeManager.js';
import { icon } from './icons.js';
import {
  bindPanelScrollMemory,
  clearAllPanelScrolls,
  preserveScrollDuring,
  setScrollMemoryEnabled,
} from './scrollMemory.js';

export function openDocumentsModal({ currentDoc, onOpenDoc, onNotify }) {
  let tab = 'novo';
  let docName = 'Novo Projeto';
  let presetId = 'square';
  let customW = 1080;
  let customH = 1080;
  let savedProjects = [];
  let customTemplates = [];
  let tplName = '';

  const builtInTemplates = getBuiltInTemplates();
  const backdrop = el('div', { className: 'modal-backdrop' });
  const dialog = el('div', { className: 'modal-dialog studio-card' });
  const tabStrip = el('div', { className: 'tab-strip' });
  const body = el('div', { className: 'modal-body' });
  let lastDocsScrollKey = `modal:docs:${tab}`;
  bindPanelScrollMemory(body, lastDocsScrollKey, { restore: false });

  const close = () => backdrop.remove();
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) close();
  });

  dialog.append(
    el('div', { className: 'modal-header' }, [
      el('h2', {}, 'Documentos e Modelos'),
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
      ['novo', 'Novo Documento', 'filePlus'],
      ['modelos', 'Biblioteca de Modelos', 'layoutTemplate'],
      ['projetos', 'Projetos Salvos (IndexedDB)', 'folder'],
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
    const prevKey = lastDocsScrollKey;
    const nextKey = `modal:docs:${tab}`;
    lastDocsScrollKey = nextKey;
    preserveScrollDuring(body, nextKey, renderBodyContent, prevKey);
  }

  function renderBodyContent() {
    body.innerHTML = '';

    if (tab === 'novo') {
      const nameInput = el('input', {
        type: 'text',
        className: 'studio-input',
        value: docName,
        onInput: (e) => { docName = e.target.value; },
      });
      body.appendChild(el('label', { className: 'field-label' }, ['Nome do documento', nameInput]));

      const wInput = el('input', {
        type: 'number',
        min: '32',
        className: 'studio-input font-mono-num',
        value: customW,
        onInput: (e) => {
          presetId = 'custom';
          customW = Number(e.target.value) || 800;
        },
      });
      const hInput = el('input', {
        type: 'number',
        min: '32',
        className: 'studio-input font-mono-num',
        value: customH,
        onInput: (e) => {
          presetId = 'custom';
          customH = Number(e.target.value) || 600;
        },
      });

      const presetGrid = el('div', { className: 'grid-3' });
      const renderPresets = () => {
        presetGrid.innerHTML = '';
        DIMENSION_PRESETS.forEach((p) => {
          const active = presetId === p.id;
          presetGrid.appendChild(
            el(
              'button',
              {
                className: `studio-card`,
                style: {
                  padding: '10px',
                  textAlign: 'left',
                  borderColor: active ? 'var(--accent-primary)' : 'var(--border-subtle)',
                  background: active ? 'var(--accent-soft)' : 'var(--bg-surface)',
                },
                onClick: () => {
                  presetId = p.id;
                  customW = p.width;
                  customH = p.height;
                  wInput.value = p.width;
                  hInput.value = p.height;
                  renderPresets();
                },
              },
              [
                el('div', { style: { fontWeight: '600' } }, p.label.split(' ')[0]),
                el('div', { className: 'font-mono-num', style: { fontSize: '11px', color: 'var(--text-secondary)' } }, `${p.width} × ${p.height}`),
              ]
            )
          );
        });
      };
      renderPresets();
      body.appendChild(el('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px' } }, [el('span', { style: { color: 'var(--text-secondary)', fontSize: '11px' } }, 'Dimensões predefinidas'), presetGrid]));

      body.appendChild(
        el('div', { className: 'grid-2' }, [
          el('label', { className: 'field-label' }, ['Largura (px)', wInput]),
          el('label', { className: 'field-label' }, ['Altura (px)', hInput]),
        ])
      );

      const fileInput = el('input', {
        type: 'file',
        accept: '.illustra,.json',
        style: { display: 'none' },
        onChange: (e) => {
          const file = e.target.files?.[0];
          if (!file) return;
          const reader = new FileReader();
          reader.onload = () => {
            const res = parseAndValidateIllustraFile(String(reader.result));
            if (!res.ok) {
              onNotify(res.error, 'error');
              return;
            }
            onOpenDoc(res.document);
            close();
            onNotify(`Arquivo "${res.document.name}" carregado!`, 'success');
          };
          reader.readAsText(file);
          e.target.value = '';
        },
      });

      body.appendChild(
        el('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '8px', paddingTop: '6px' } }, [
          el(
            'button',
            {
              className: 'studio-btn primary',
              style: { flex: '1', padding: '10px 14px' },
              onClick: () => {
                const doc = createEmptyDocument(docName.trim() || 'Sem título', Math.max(32, customW), Math.max(32, customH));
                onOpenDoc(doc);
                close();
                onNotify(`Documento "${doc.name}" criado`, 'success');
              },
            },
            'Criar Documento'
          ),
          el('label', { className: 'studio-btn outline', style: { cursor: 'pointer', padding: '10px 14px' } }, [
            icon('upload', 14),
            'Abrir .illustra / Backup JSON',
            fileInput,
          ]),
        ])
      );
    }

    if (tab === 'modelos') {
      const tplInput = el('input', {
        type: 'text',
        className: 'studio-input',
        placeholder: 'Nome para salvar o documento atual como modelo...',
        value: tplName,
        style: { flex: '1' },
        onInput: (e) => { tplName = e.target.value; },
      });

      body.appendChild(
        el('div', { style: { display: 'flex', gap: '8px' } }, [
          tplInput,
          el(
            'button',
            {
              className: 'studio-btn primary',
              onClick: async () => {
                const name = tplName.trim() || `${currentDoc.name} (Modelo)`;
                const art = currentDoc.artboards[0];
                const tpl = {
                  id: createId('tpl'),
                  name,
                  category: 'Personalizado',
                  width: art.width,
                  height: art.height,
                  isBuiltIn: false,
                  thumbnailSvg: `<svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg"><rect width="120" height="120" fill="${art.background}"/><rect x="16" y="16" width="88" height="88" rx="8" fill="none" stroke="#8B5CF6" stroke-width="3"/></svg>`,
                  documentData: cloneDeep(currentDoc),
                };
                await studioDB.saveTemplate(tpl);
                customTemplates.push(tpl);
                tplName = '';
                renderBody();
                onNotify('Documento salvo como modelo!', 'success');
              },
            },
            [icon('plus', 14), 'Salvar Modelo']
          ),
        ])
      );

      const grid = el('div', { className: 'grid-3', style: { gap: '10px' } });
      [...customTemplates, ...builtInTemplates].forEach((tpl) => {
        const card = el('div', { className: 'studio-card', style: { overflow: 'hidden', display: 'flex', flexDirection: 'column' } });
        const thumb = el('div', {
          style: { height: '108px', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '8px', background: 'var(--bg-canvas)' },
          html: tpl.thumbnailSvg,
        });
        const actions = el('div', { style: { display: 'flex', gap: '6px' } }, [
          el(
            'button',
            {
              className: 'studio-btn active',
              style: { flex: '1' },
              onClick: () => {
                const cloned = cloneDeep(tpl.documentData);
                cloned.id = createId('doc');
                cloned.name = tpl.name;
                cloned.createdAt = Date.now();
                cloned.updatedAt = Date.now();
                onOpenDoc(cloned);
                close();
                onNotify(`Modelo "${tpl.name}" aberto`, 'success');
              },
            },
            'Usar Modelo'
          ),
        ]);
        if (!tpl.isBuiltIn) {
          actions.appendChild(
            el(
              'button',
              {
                className: 'studio-btn danger',
                onClick: async () => {
                  await studioDB.deleteTemplate(tpl.id);
                  customTemplates = customTemplates.filter((t) => t.id !== tpl.id);
                  renderBody();
                },
              },
              icon('trash', 14)
            )
          );
        }
        card.append(
          thumb,
          el('div', { style: { padding: '10px', display: 'flex', flexDirection: 'column', gap: '8px', flex: '1', justifyContent: 'space-between' } }, [
            el('div', {}, [
              el('div', { style: { fontWeight: '600', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, tpl.name),
              el('div', { style: { fontSize: '11px', color: 'var(--text-secondary)' } }, `${tpl.category} · ${tpl.width}×${tpl.height}`),
            ]),
            actions,
          ])
        );
        grid.appendChild(card);
      });
      body.appendChild(grid);
    }

    if (tab === 'projetos') {
      body.appendChild(
        el('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' } }, [
          el('span', { style: { color: 'var(--text-secondary)' } }, 'Projetos armazenados localmente no navegador'),
          el(
            'button',
            {
              className: 'studio-btn',
              onClick: () => triggerDownload(serializeIllustraFile(currentDoc), `${currentDoc.name}.illustra`, 'application/octet-stream'),
            },
            'Exportar Backup JSON/.illustra'
          ),
        ])
      );

      if (savedProjects.length === 0) {
        body.appendChild(
          el(
            'div',
            {
              style: {
                padding: '24px',
                textAlign: 'center',
                color: 'var(--text-muted)',
                border: '1px dashed var(--border-subtle)',
                borderRadius: '10px',
              },
            },
            'Nenhum projeto salvo ainda. Use Salvar na barra superior.'
          )
        );
      } else {
        const list = el('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px' } });
        savedProjects.forEach((proj) => {
          list.appendChild(
            el(
              'div',
              {
                className: 'studio-card',
                style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '10px 12px', gap: '8px' },
              },
              [
                el('div', {}, [
                  el('div', { style: { fontWeight: '600' } }, proj.name),
                  el('div', { style: { fontSize: '11px', color: 'var(--text-secondary)' } }, `${proj.artboards.length} prancheta(s) · Atualizado em ${new Date(proj.updatedAt).toLocaleString('pt-BR')}`),
                ]),
                el('div', { style: { display: 'flex', gap: '6px' } }, [
                  el(
                    'button',
                    {
                      className: 'studio-btn primary',
                      onClick: () => {
                        onOpenDoc(proj);
                        close();
                      },
                    },
                    'Abrir'
                  ),
                  el(
                    'button',
                    {
                      className: 'studio-btn',
                      title: 'Duplicar',
                      onClick: async () => {
                        const dup = cloneDeep(proj);
                        dup.id = createId('doc');
                        dup.name = `${proj.name} (Cópia)`;
                        await studioDB.saveProject(dup);
                        savedProjects.push(dup);
                        renderBody();
                      },
                    },
                    icon('copy', 14)
                  ),
                  el(
                    'button',
                    {
                      className: 'studio-btn danger',
                      title: 'Excluir',
                      onClick: async () => {
                        await studioDB.deleteProject(proj.id);
                        savedProjects = savedProjects.filter((p) => p.id !== proj.id);
                        renderBody();
                      },
                    },
                    icon('trash', 14)
                  ),
                ]),
              ]
            )
          );
        });
        body.appendChild(list);
      }
    }
  }

  renderTabs();
  renderBody();
  studioDB.getAllProjects().then((p) => { savedProjects = p; if (tab === 'projetos') renderBody(); }).catch(() => {});
  studioDB.getAllTemplates().then((t) => { customTemplates = t; if (tab === 'modelos') renderBody(); }).catch(() => {});
}

function buildScopedSvgPreviewDoc(doc, selectedIds) {
  if (!selectedIds || selectedIds.length === 0) return doc;
  const keep = new Set();
  const addTree = (id) => {
    if (!id || keep.has(id)) return;
    keep.add(id);
    const o = doc.objects?.[id];
    if (o?.kind === 'group' && Array.isArray(o.childIds)) o.childIds.forEach(addTree);
  };
  selectedIds.forEach(addTree);
  const filteredObjs = {};
  Object.entries(doc.objects || {}).forEach(([id, obj]) => {
    if (keep.has(id)) filteredObjs[id] = obj;
  });
  return {
    ...doc,
    objects: filteredObjs,
    layers: (doc.layers || []).map((l) => ({
      ...l,
      objectIds: (l.objectIds || []).filter((id) => keep.has(id)),
    })),
  };
}

export function openExportModal({ doc, selectedIds = [], onNotify, onOpenPixelStudio = null }) {
  const activeArt = doc.artboards.find((a) => a.id === doc.activeArtboardId) ?? doc.artboards[0];
  const hasSelection = Array.isArray(selectedIds) && selectedIds.length > 0;

  let format = 'svg';
  let scale = 2;
  let transparent = false;
  let useCustomBg = false;
  let customBg = '#1E2028';
  let excludeGuides = true;
  let scope = 'active';
  let exporting = false;
  let exportAbortCtrl = null;
  let progressWrapEl = null;
  let progressBarFillEl = null;
  let progressTextEl = null;
  let profiles = [];
  let profileName = '';

  // SVG professional export state
  let svgMode = 'editable'; // 'editable' | 'optimized' | 'compatible'
  let svgUnit = 'px'; // 'px' | 'mm' | 'cm' | 'pt'
  let svgPrecision = 2;
  let svgTextToPaths = false;

  // Android Vector Drawable dedicated state
  let vdResourceName = sanitizeAndroidResourceName(doc.name || activeArt?.name || 'ic_vector_drawable');
  let vdTransparent = true;
  let vdMinSdk = 24;
  let vdFitToContent = false;
  let vdPreserveAspectRatio = true;
  let vdViewportW = Math.round(activeArt?.width || 100);
  let vdViewportH = Math.round(activeArt?.height || 100);
  let vdOutputDpW = 24;
  let vdOutputDpH = 24;
  let vdPrecision = 2;
  let vdSimplifyPaths = true;
  let vdConsolidateTransforms = true;
  let vdRemoveEmptyGroups = true;
  let vdStripRedundant = true;
  let vdPreserveNames = true;
  let vdTextPolicy = 'ignoreWithWarning';
  let vdPatternPolicy = 'solidFallback';
  let vdTab = 'compare'; // 'compare' | 'report' | 'xml'
  let vdBackdrop = 'checker'; // 'checker' | 'light' | 'dark'
  let vdZoom = 1;
  let lastVdResult = null;
  let vdPreviewHost = null;

  const backdrop = el('div', { className: 'modal-backdrop' });
  const dialog = el('div', { className: 'modal-dialog sm studio-card' });
  const body = el('div', { className: 'modal-body' });
  let lastExportScrollKey = `modal:export:${format}`;
  bindPanelScrollMemory(body, lastExportScrollKey, { restore: false });
  const footer = el('div', { className: 'modal-footer', style: { justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px' } });

  const updateExportProgress = (ratio, label = '') => {
    const pct = Math.max(0, Math.min(100, Math.round((ratio || 0) * 100)));
    if (progressBarFillEl) progressBarFillEl.style.width = `${pct}%`;
    if (progressTextEl) progressTextEl.textContent = label || `${pct}%`;
  };

  const close = () => {
    if (exportAbortCtrl) {
      exportAbortCtrl.abort();
      exportAbortCtrl = null;
    }
    backdrop.remove();
  };
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) close();
  });

  dialog.append(
    el('div', { className: 'modal-header' }, [
      el('h2', {}, 'Exportar Documento'),
      el('button', { className: 'icon-btn', onClick: close }, icon('close', 16)),
    ]),
    body,
    footer
  );
  backdrop.appendChild(dialog);
  document.body.appendChild(backdrop);

  function buildVdOptions(art, overrideName = null) {
    return {
      resourceName: overrideName || vdResourceName,
      transparent: vdTransparent,
      customBackground: !vdTransparent && useCustomBg ? customBg : undefined,
      excludeGuides,
      onlySelected: scope === 'selection' && hasSelection,
      selectedIds,
      minSdk: vdMinSdk,
      fitToContent: vdFitToContent,
      preserveAspectRatio: vdPreserveAspectRatio,
      viewportWidth: Number(vdViewportW) || art.width,
      viewportHeight: Number(vdViewportH) || art.height,
      outputWidthDp: Number(vdOutputDpW) || 24,
      outputHeightDp: Number(vdOutputDpH) || 24,
      precision: vdPrecision,
      simplifyPaths: vdSimplifyPaths,
      consolidateTransforms: vdConsolidateTransforms,
      removeEmptyGroups: vdRemoveEmptyGroups,
      stripRedundantAttrs: vdStripRedundant,
      preserveNames: vdPreserveNames,
      textPolicy: vdTextPolicy,
      patternPolicy: vdPatternPolicy,
    };
  }

  function computeCurrentVdResult() {
    lastVdResult = exportArtboardToVectorDrawable(doc, activeArt, buildVdOptions(activeArt));
    return lastVdResult;
  }

  async function runExport() {
    exporting = true;
    exportAbortCtrl = new AbortController();
    renderFooter();
    updateExportProgress(0.02, 'Iniciando exportação...');
    try {
      const targetArts = (scope === 'active' || scope === 'selection') ? [activeArt] : doc.artboards;
      const bgOpt = useCustomBg ? customBg : undefined;

      if (format === 'android-xml') {
        if (scope === 'all-zip') {
          const entries = [];
          let blockedCount = 0;
          for (const art of targetArts) {
            const artResName = targetArts.length > 1
              ? sanitizeAndroidResourceName(`${vdResourceName}_${art.name}`)
              : sanitizeAndroidResourceName(vdResourceName);
            const res = exportArtboardToVectorDrawable(doc, art, buildVdOptions(art, artResName));
            if (res.blocked || !res.validation?.valid) {
              blockedCount++;
            } else {
              entries.push({ name: `res/drawable/${res.resourceName}.xml`, data: res.xml });
            }
          }
          if (entries.length === 0) {
            throw new Error('Nenhum Vector Drawable válido pôde ser gerado para o pacote ZIP.');
          }
          entries.push({ name: `${doc.name}.illustra`, data: serializeIllustraFile(doc) });
          triggerDownload(createZipBlob(entries), `${sanitizeAndroidResourceName(doc.name, 'android_drawables')}_drawable.zip`);
          onNotify(
            blockedCount > 0
              ? `ZIP exportado com ${entries.length - 1} XML(s); ${blockedCount} prancheta(s) ignorada(s) por bloqueio.`
              : 'Pacote Android res/drawable ZIP exportado!',
            blockedCount > 0 ? 'warning' : 'success'
          );
          close();
          return;
        }

        for (const art of targetArts) {
          const artResName = targetArts.length > 1
            ? sanitizeAndroidResourceName(`${vdResourceName}_${art.name}`)
            : sanitizeAndroidResourceName(vdResourceName);
          const res = exportArtboardToVectorDrawable(doc, art, buildVdOptions(art, artResName));
          if (res.blocked) {
            throw new Error('Exportação bloqueada: converta textos em curvas ou altere a política de texto.');
          }
          if (!res.validation?.valid) {
            throw new Error(res.validation?.errors?.[0] || 'Falha na validação Android Vector Drawable XML.');
          }
          triggerDownload(res.xml, `${res.resourceName}.xml`, 'application/xml');
        }
        onNotify('Android Vector Drawable (.xml) exportado e validado!', 'success');
        close();
        return;
      }

      if (format === 'pdf') {
        if (scope === 'all-individual') {
          for (const art of targetArts) {
            const pdf = await exportArtboardsToPdfBlob(doc, [art], { transparent, customBackground: bgOpt, excludeGuides });
            triggerDownload(pdf, `${doc.name}_${art.name}.pdf`);
          }
        } else {
          const pdf = await exportArtboardsToPdfBlob(doc, targetArts, { transparent, customBackground: bgOpt, excludeGuides });
          triggerDownload(pdf, `${doc.name}.pdf`);
        }
        onNotify('PDF exportado com sucesso!', 'success');
        close();
        return;
      }

      if (format === 'svg') {
        const svgDoc = svgTextToPaths ? await convertDocTextsToPaths(doc) : doc;
        const svgOpts = {
          transparent,
          customBackground: bgOpt,
          excludeGuides,
          exportMode: svgMode,
          unit: svgUnit,
          precision: svgPrecision,
          minify: svgMode === 'optimized',
        };
        if (scope === 'all-zip') {
          const entries = [];
          for (const art of targetArts) {
            const markup = exportArtboardToSvg(svgDoc, art, svgOpts);
            const val = validateSvgMarkup(markup);
            if (!val.valid) throw new Error(val.errors[0] || `SVG inválido na prancheta ${art.name}`);
            entries.push({ name: `${art.name}.svg`, data: markup });
          }
          entries.push({ name: `${doc.name}.illustra`, data: serializeIllustraFile(doc) });
          triggerDownload(createZipBlob(entries), `${doc.name}_export.zip`);
          onNotify('Pacote ZIP SVG validado e exportado!', 'success');
          close();
          return;
        }
        let warnCount = 0;
        for (const art of targetArts) {
          const markup = exportArtboardToSvg(svgDoc, art, svgOpts);
          const val = validateSvgMarkup(markup);
          if (!val.valid) throw new Error(val.errors[0] || `SVG inválido na prancheta ${art.name}`);
          warnCount += val.warnings.length;
          triggerDownload(markup, `${doc.name}_${art.name}.svg`, 'image/svg+xml');
        }
        onNotify(
          warnCount > 0 ? `SVG exportado (${warnCount} aviso(s) de referência).` : 'SVG exportado e validado com sucesso!',
          warnCount > 0 ? 'warning' : 'success'
        );
        close();
        return;
      }

      if (scope === 'all-zip') {
        const entries = [];
        const total = Math.max(1, targetArts.length);
        for (let i = 0; i < targetArts.length; i++) {
          const art = targetArts[i];
          const png = await exportArtboardToPngBlob(doc, art, {
            scale,
            transparent,
            customBackground: bgOpt,
            excludeGuides,
            signal: exportAbortCtrl.signal,
            onProgress: (info) => {
              const overall = (i + (info?.progress || 0)) / total;
              updateExportProgress(overall, `${art.name}: ${info?.label || ''}`);
            },
          });
          entries.push({ name: `${art.name}_${scale}x.png`, data: new Uint8Array(await png.arrayBuffer()) });
        }
        entries.push({ name: `${doc.name}.illustra`, data: serializeIllustraFile(doc) });
        triggerDownload(createZipBlob(entries), `${doc.name}_export.zip`);
        onNotify('Pacote ZIP exportado!', 'success');
        exportAbortCtrl = null;
        close();
        return;
      }

      const total = Math.max(1, targetArts.length);
      for (let i = 0; i < targetArts.length; i++) {
        const art = targetArts[i];
        const png = await exportArtboardToPngBlob(doc, art, {
          scale,
          transparent,
          customBackground: bgOpt,
          excludeGuides,
          signal: exportAbortCtrl.signal,
          onProgress: (info) => {
            const overall = (i + (info?.progress || 0)) / total;
            updateExportProgress(overall, total > 1 ? `${art.name}: ${info?.label || ''}` : info?.label);
          },
        });
        triggerDownload(png, `${doc.name}_${art.name}_${scale}x.png`);
      }
      onNotify(`Exportação ${format.toUpperCase()} concluída!`, 'success');
      exportAbortCtrl = null;
      close();
    } catch (err) {
      if (err?.name === 'AbortError') {
        onNotify('Exportação cancelada.', 'info');
      } else {
        onNotify(err?.message || 'Erro na exportação.', 'error');
      }
    } finally {
      exportAbortCtrl = null;
      exporting = false;
      renderFooter();
    }
  }

  function renderVdPreviewArea() {
    if (!vdPreviewHost) return;
    vdPreviewHost.innerHTML = '';
    const res = computeCurrentVdResult();
    const { report, validation } = res;
    const stats = validation?.stats || {};

    // Validation & compatibility banner
    let tone = 'ok';
    let bannerIcon = 'check';
    let bannerText = `XML Android válido (${report.compatibilityPercent}% compatível · ${stats.paths || 0} <path>, ${stats.groups || 0} <group>).`;

    if (res.blocked || !validation?.valid) {
      tone = 'error';
      bannerIcon = 'alertTriangle';
      bannerText = validation?.errors?.[0] || 'Existem elementos incompatíveis bloqueando a exportação.';
    } else if (report.isPartialExport || (validation?.warnings?.length || 0) > 0) {
      tone = 'warn';
      bannerIcon = 'alertTriangle';
      const warnTotal = report.findings.filter((f) => f.tier === 'lossy' || f.tier === 'unsupported').length;
      bannerText = `Exportação parcial (${report.compatibilityPercent}% compatível) · ${warnTotal} ajuste(s)/limitação(ões) registrada(s) no relatório.`;
    }

    vdPreviewHost.appendChild(
      el('div', { className: 'vd-status-banner', 'data-tone': tone }, [
        icon(bannerIcon, 15),
        el('div', {}, [
          el('div', { style: { fontWeight: '600' } }, bannerText),
          el('div', { className: 'vd-res-path', style: { marginTop: '2px' } }, `Destino Android: res/drawable/${res.resourceName}.xml`),
        ]),
      ])
    );

    // Tab strip
    const tabRow = el('div', { className: 'tab-strip', style: { padding: '0' } });
    const tabsDef = [
      ['compare', 'Comparação Visual'],
      ['report', `Relatório (${report.findings.length})`],
      ['xml', 'Código XML'],
    ];
    tabsDef.forEach(([id, label]) => {
      tabRow.appendChild(
        el(
          'button',
          {
            className: 'tab-btn',
            'data-active': String(vdTab === id),
            onClick: () => {
              vdTab = id;
              renderVdPreviewArea();
            },
          },
          label
        )
      );
    });
    vdPreviewHost.appendChild(tabRow);

    if (vdTab === 'compare') {
      const toolbar = el('div', { className: 'vd-toolbar' }, [
        el('div', { style: { display: 'flex', gap: '4px', alignItems: 'center' } }, [
          el('span', { style: { fontSize: '11px', color: 'var(--text-secondary)', marginRight: '4px' } }, 'Fundo:'),
          ...[
            ['checker', 'Grade'],
            ['light', 'Claro'],
            ['dark', 'Escuro'],
          ].map(([bgKey, bgLabel]) =>
            el(
              'button',
              {
                className: `studio-btn ${vdBackdrop === bgKey ? 'active' : 'outline'}`,
                style: { padding: '3px 8px', fontSize: '11px' },
                onClick: () => {
                  vdBackdrop = bgKey;
                  renderVdPreviewArea();
                },
              },
              bgLabel
            )
          ),
        ]),
        el('div', { style: { display: 'flex', gap: '4px', alignItems: 'center' } }, [
          el(
            'button',
            {
              className: 'studio-btn outline',
              style: { padding: '3px 8px', fontSize: '11px' },
              onClick: () => {
                vdZoom = Math.max(0.25, Number((vdZoom - 0.25).toFixed(2)));
                renderVdPreviewArea();
              },
            },
            '−'
          ),
          el('span', { className: 'font-mono-num', style: { fontSize: '11px', minWidth: '40px', textAlign: 'center' } }, `${Math.round(vdZoom * 100)}%`),
          el(
            'button',
            {
              className: 'studio-btn outline',
              style: { padding: '3px 8px', fontSize: '11px' },
              onClick: () => {
                vdZoom = Math.min(4, Number((vdZoom + 0.25).toFixed(2)));
                renderVdPreviewArea();
              },
            },
            '+'
          ),
          el(
            'button',
            {
              className: 'studio-btn outline',
              style: { padding: '3px 8px', fontSize: '11px' },
              onClick: () => {
                vdZoom = 1;
                renderVdPreviewArea();
              },
            },
            'Ajustar'
          ),
        ]),
      ]);
      vdPreviewHost.appendChild(toolbar);

      const scopedDoc = (scope === 'selection' && hasSelection) ? buildScopedSvgPreviewDoc(doc, selectedIds) : doc;
      const origSvg = exportArtboardToSvg(scopedDoc, activeArt, {
        transparent: vdTransparent,
        customBackground: !vdTransparent && useCustomBg ? customBg : undefined,
        excludeGuides,
      });
      const androidPreviewSvg = res.blocked
        ? '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 80"><text x="10" y="42" fill="#ef4444" font-size="9">Exportação bloqueada</text></svg>'
        : vectorDrawableXmlToPreviewSvg(res.xml);

      const boxSize = 210;
      const makeStage = (title, meta, svgMarkup) => {
        const canvas = el('div', {
          className: 'vd-stage-canvas',
          style: {
            width: `${boxSize}px`,
            height: `${boxSize}px`,
            transform: `scale(${vdZoom})`,
          },
        });
        const svgElNode = mountSanitizedSvg(canvas, svgMarkup);
        if (svgElNode) {
          svgElNode.removeAttribute('width');
          svgElNode.removeAttribute('height');
          svgElNode.style.maxWidth = '100%';
          svgElNode.style.maxHeight = '100%';
        }
        return el('div', { className: 'vd-stage-pane' }, [
          el('div', { className: 'vd-stage-head' }, [
            el('span', {}, title),
            el('span', { className: 'font-mono-num', style: { fontSize: '10px' } }, meta),
          ]),
          el('div', { className: 'vd-stage-viewport', 'data-backdrop': vdBackdrop }, canvas),
        ]);
      };

      vdPreviewHost.appendChild(
        el('div', { className: 'vd-compare-grid' }, [
          makeStage('Original (SVG)', `${Math.round(activeArt.width)}×${Math.round(activeArt.height)}`, origSvg),
          makeStage(
            'Android Vector Drawable',
            `${res.outputDp?.width || vdOutputDpW}dp · vp ${res.viewport?.width || vdViewportW}×${res.viewport?.height || vdViewportH}`,
            androidPreviewSvg
          ),
        ])
      );
    } else if (vdTab === 'report') {
      const c = report.counts;
      vdPreviewHost.appendChild(
        el('div', { className: 'vd-metrics-row' }, [
          el('div', { className: 'vd-metric-cell' }, [
            el('span', { className: 'vd-metric-val' }, `${report.compatibilityPercent}%`),
            el('span', { className: 'vd-metric-lbl' }, 'Compatibilidade'),
          ]),
          el('div', { className: 'vd-metric-cell' }, [
            el('span', { className: 'vd-metric-val' }, `${c.direct}`),
            el('span', { className: 'vd-metric-lbl' }, 'Suporte Direto'),
          ]),
          el('div', { className: 'vd-metric-cell' }, [
            el('span', { className: 'vd-metric-val' }, `${c.convertible}`),
            el('span', { className: 'vd-metric-lbl' }, 'Convertidos'),
          ]),
          el('div', { className: 'vd-metric-cell' }, [
            el('span', { className: 'vd-metric-val' }, `${c.lossy + c.unsupported}`),
            el('span', { className: 'vd-metric-lbl' }, 'Perda / Ignorado'),
          ]),
        ])
      );

      const list = el('div', { className: 'vd-report-list' });
      const allNotes = [
        ...(validation?.errors || []).map((msg) => ({ tier: 'error', feature: 'Validação XML', message: msg })),
        ...report.findings,
        ...(validation?.warnings || []).map((msg) => ({ tier: 'lossy', feature: 'API Android', message: msg })),
      ];

      if (allNotes.length === 0) {
        list.appendChild(
          el('div', { className: 'vd-report-item' }, [
            icon('check', 14),
            el('span', {}, 'Todos os elementos analisados têm mapeamento vetorial nativo sem perdas para Android Vector Drawable.'),
          ])
        );
      } else {
        allNotes.forEach((item) => {
          const isErr = item.tier === 'error' || item.tier === 'unsupported';
          const isConv = item.tier === 'convertible';
          const icName = isErr ? 'alertTriangle' : isConv ? 'sliders' : 'alertTriangle';
          const icColor = isErr ? 'var(--danger)' : isConv ? 'var(--accent-bright)' : 'var(--warning)';
          list.appendChild(
            el('div', { className: 'vd-report-item' }, [
              el('span', { style: { color: icColor, flexShrink: '0', marginTop: '1px' } }, icon(icName, 14)),
              el('div', {}, [
                el('div', { style: { fontWeight: '600' } }, `${item.feature || 'Conversão'}${item.objectName ? ` · ${item.objectName}` : ''}`),
                el('div', { style: { color: 'var(--text-secondary)' } }, item.message),
                item.suggestion ? el('div', { style: { color: 'var(--text-muted)', marginTop: '2px' } }, `Dica: ${item.suggestion}`) : null,
              ]),
            ])
          );
        });
      }
      vdPreviewHost.appendChild(list);
    } else if (vdTab === 'xml') {
      const byteLen = new Blob([res.xml || '']).size;
      const lineCount = (res.xml || '').split('\n').length;
      vdPreviewHost.appendChild(
        el('div', { className: 'vd-code-box' }, [
          el('div', { className: 'vd-stage-head' }, [
            el('span', { className: 'font-mono-num' }, `${res.resourceName}.xml · ${lineCount} linhas · ${byteLen} bytes`),
            el(
              'button',
              {
                className: 'studio-btn',
                style: { padding: '4px 8px', fontSize: '11px' },
                disabled: res.blocked || !res.xml,
                onClick: async () => {
                  try {
                    await navigator.clipboard.writeText(res.xml);
                    onNotify('Código XML copiado para a área de transferência!', 'success');
                  } catch {
                    onNotify('Não foi possível acessar a área de transferência.', 'error');
                  }
                },
              },
              [icon('copy', 12), 'Copiar XML']
            ),
          ]),
          el('pre', { className: 'vd-code-pre' }, res.xml || '<!-- Exportação bloqueada por texto não convertido em curvas -->'),
        ])
      );
    }
  }

  function renderBody() {
    const prevKey = lastExportScrollKey;
    const nextKey = `modal:export:${format}`;
    lastExportScrollKey = nextKey;
    preserveScrollDuring(body, nextKey, renderBodyContent, prevKey);
  }

  function renderBodyContent() {
    body.innerHTML = '';
    dialog.className = format === 'android-xml'
      ? 'modal-dialog xl studio-card'
      : 'modal-dialog sm studio-card';

    const formatPicker = el('div', { style: { display: 'flex', flexDirection: 'column', gap: '6px' } }, [
      el('span', { style: { color: 'var(--text-secondary)', fontSize: '11px' } }, 'Formato de exportação'),
      el(
        'div',
        { className: 'grid-4' },
        [
          ['svg', 'SVG'],
          ['png', 'PNG'],
          ['pdf', 'PDF'],
          ['android-xml', 'Android XML'],
        ].map(([fmt, label]) =>
          el(
            'button',
            {
              className: `studio-btn ${format === fmt ? 'active' : 'outline'}`,
              style: { fontWeight: '700', padding: '9px 6px', fontSize: '11px' },
              onClick: () => {
                format = fmt;
                renderBody();
                renderFooter();
              },
            },
            label
          )
        )
      ),
    ]);

    if (format === 'android-xml') {
      body.appendChild(formatPicker);

      const settingsCol = el('div', { className: 'vd-settings-col' });
      vdPreviewHost = el('div', { className: 'vd-preview-col' });

      const resPreviewPath = el('span', { className: 'vd-res-path' }, `res/drawable/${sanitizeAndroidResourceName(vdResourceName)}.xml`);
      settingsCol.appendChild(
        el('label', { className: 'field-label' }, [
          'Nome do recurso Android',
          el('input', {
            type: 'text',
            className: 'studio-input font-mono-num',
            value: vdResourceName,
            placeholder: 'ic_meu_icone',
            onInput: (e) => {
              vdResourceName = e.target.value;
              resPreviewPath.textContent = `res/drawable/${sanitizeAndroidResourceName(vdResourceName)}.xml`;
              renderFooter();
            },
          }),
          resPreviewPath,
        ])
      );

      if (typeof onOpenPixelStudio === 'function') {
        settingsCol.appendChild(
          el(
            'button',
            {
              className: 'studio-btn',
              style: { width: '100%', justifyContent: 'center', marginTop: '2px' },
              onClick: () => {
                close();
                onOpenPixelStudio();
              },
            },
            [icon('grid', 14), 'Abrir Pixel Studio (Pixel a Pixel)']
          )
        );
      }

      const scopeOpts = [
        el('option', { value: 'active' }, `Prancheta ativa (${activeArt.name})`),
        ...(hasSelection ? [el('option', { value: 'selection' }, `Apenas seleção (${selectedIds.length} item(ns))`)] : []),
        el('option', { value: 'all-individual' }, 'Todas as pranchetas (.xml individuais)'),
        el('option', { value: 'all-zip' }, 'Pacote ZIP (res/drawable/*.xml + .illustra)'),
      ];
      if (scope === 'selection' && !hasSelection) scope = 'active';
      const scopeSel = el(
        'select',
        {
          className: 'studio-input',
          onChange: (e) => {
            scope = e.target.value;
            renderVdPreviewArea();
            renderFooter();
          },
        },
        scopeOpts
      );
      scopeSel.value = scope;
      settingsCol.appendChild(el('label', { className: 'field-label' }, ['Escopo', scopeSel]));

      const sdkSel = el(
        'select',
        {
          className: 'studio-input',
          onChange: (e) => {
            vdMinSdk = Number(e.target.value);
            renderVdPreviewArea();
            renderFooter();
          },
        },
        [
          el('option', { value: '24' }, 'API 24+ (Gradientes e evenOdd nativos)'),
          el('option', { value: '21' }, 'API 21+ (VectorDrawable clássico, sem gradientes)'),
          el('option', { value: '26' }, 'API 26+ (Android 8.0+)'),
          el('option', { value: '28' }, 'API 28+ (Android 9.0+)'),
        ]
      );
      sdkSel.value = String(vdMinSdk);
      settingsCol.appendChild(el('label', { className: 'field-label' }, ['Versão alvo (minSdk)', sdkSel]));

      // Viewport & DP Dimensions
      const dimSec = el('div', { className: 'vd-section-group' });
      dimSec.appendChild(el('div', { className: 'panel-title' }, 'Dimensões e Viewport'));
      dimSec.appendChild(
        el('div', { className: 'grid-2' }, [
          el('label', { className: 'field-label' }, [
            'Viewport W',
            el('input', {
              type: 'number',
              min: '1',
              className: 'studio-input font-mono-num',
              value: vdViewportW,
              onInput: (e) => {
                vdViewportW = Math.max(1, Number(e.target.value) || 1);
                renderVdPreviewArea();
              },
            }),
          ]),
          el('label', { className: 'field-label' }, [
            'Viewport H',
            el('input', {
              type: 'number',
              min: '1',
              className: 'studio-input font-mono-num',
              value: vdViewportH,
              onInput: (e) => {
                vdViewportH = Math.max(1, Number(e.target.value) || 1);
                renderVdPreviewArea();
              },
            }),
          ]),
          el('label', { className: 'field-label' }, [
            'Largura (dp)',
            el('input', {
              type: 'number',
              min: '1',
              className: 'studio-input font-mono-num',
              value: vdOutputDpW,
              onInput: (e) => {
                vdOutputDpW = Math.max(1, Number(e.target.value) || 1);
                renderVdPreviewArea();
              },
            }),
          ]),
          el('label', { className: 'field-label' }, [
            'Altura (dp)',
            el('input', {
              type: 'number',
              min: '1',
              className: 'studio-input font-mono-num',
              value: vdOutputDpH,
              onInput: (e) => {
                vdOutputDpH = Math.max(1, Number(e.target.value) || 1);
                renderVdPreviewArea();
              },
            }),
          ]),
        ])
      );
      dimSec.appendChild(
        el(
          'div',
          { className: 'grid-4' },
          [
            [24, 24, '24dp'],
            [48, 48, '48dp'],
            [96, 96, '96dp'],
            [Math.round(activeArt.width), Math.round(activeArt.height), '1:1'],
          ].map(([pw, ph, lbl]) =>
            el(
              'button',
              {
                className: `studio-btn font-mono-num ${vdOutputDpW === pw && vdOutputDpH === ph ? 'active' : 'outline'}`,
                style: { padding: '5px', fontSize: '11px' },
                onClick: () => {
                  vdOutputDpW = pw;
                  vdOutputDpH = ph;
                  renderBody();
                },
              },
              lbl
            )
          )
        )
      );
      dimSec.appendChild(
        el('label', { className: 'checkbox-row' }, [
          el('input', {
            type: 'checkbox',
            checked: vdFitToContent,
            onChange: (e) => {
              vdFitToContent = e.target.checked;
              renderVdPreviewArea();
            },
          }),
          'Ajustar viewport ao conteúdo',
        ])
      );
      dimSec.appendChild(
        el('label', { className: 'checkbox-row' }, [
          el('input', {
            type: 'checkbox',
            checked: vdPreserveAspectRatio,
            onChange: (e) => {
              vdPreserveAspectRatio = e.target.checked;
              renderVdPreviewArea();
            },
          }),
          'Manter proporção ao escalar',
        ])
      );
      settingsCol.appendChild(dimSec);

      // Compatibility & Optimization policies
      const optSec = el('div', { className: 'vd-section-group' });
      optSec.appendChild(el('div', { className: 'panel-title' }, 'Otimização e Políticas'));

      const precSel = el(
        'select',
        {
          className: 'studio-input',
          onChange: (e) => {
            vdPrecision = Number(e.target.value);
            renderVdPreviewArea();
          },
        },
        [
          el('option', { value: '1' }, '1 casa decimal (compacto)'),
          el('option', { value: '2' }, '2 casas decimais (padrão)'),
          el('option', { value: '3' }, '3 casas decimais (alta precisão)'),
        ]
      );
      precSel.value = String(vdPrecision);
      optSec.appendChild(el('label', { className: 'field-label' }, ['Precisão numérica', precSel]));

      const txtSel = el(
        'select',
        {
          className: 'studio-input',
          onChange: (e) => {
            vdTextPolicy = e.target.value;
            renderVdPreviewArea();
            renderFooter();
          },
        },
        [
          el('option', { value: 'ignoreWithWarning' }, 'Ignorar textos não convertidos com aviso'),
          el('option', { value: 'block' }, 'Bloquear exportação se houver texto editável'),
        ]
      );
      txtSel.value = vdTextPolicy;
      optSec.appendChild(el('label', { className: 'field-label' }, ['Textos não convertidos em curvas', txtSel]));

      const patSel = el(
        'select',
        {
          className: 'studio-input',
          onChange: (e) => {
            vdPatternPolicy = e.target.value;
            renderVdPreviewArea();
          },
        },
        [
          el('option', { value: 'solidFallback' }, 'Padrões -> cor sólida equivalente'),
          el('option', { value: 'ignore' }, 'Omitir preenchimento por padrão'),
        ]
      );
      patSel.value = vdPatternPolicy;
      optSec.appendChild(el('label', { className: 'field-label' }, ['Padrões vetoriais (Patterns)', patSel]));

      [
        ['Fundo transparente', vdTransparent, (v) => { vdTransparent = v; }],
        ['Simplificar comandos H / V', vdSimplifyPaths, (v) => { vdSimplifyPaths = v; }],
        ['Consolidar grupos redundantes', vdConsolidateTransforms, (v) => { vdConsolidateTransforms = v; }],
        ['Remover grupos vazios', vdRemoveEmptyGroups, (v) => { vdRemoveEmptyGroups = v; }],
        ['Omitir atributos padrão', vdStripRedundant, (v) => { vdStripRedundant = v; }],
        ['Preservar android:name', vdPreserveNames, (v) => { vdPreserveNames = v; }],
        ['Incluir camadas guia', !excludeGuides, (v) => { excludeGuides = !v; }],
      ].forEach(([lbl, val, setter]) => {
        optSec.appendChild(
          el('label', { className: 'checkbox-row' }, [
            el('input', {
              type: 'checkbox',
              checked: val,
              onChange: (e) => {
                setter(e.target.checked);
                renderVdPreviewArea();
                renderFooter();
              },
            }),
            lbl,
          ])
        );
      });
      settingsCol.appendChild(optSec);

      body.appendChild(el('div', { className: 'vd-export-layout' }, [settingsCol, vdPreviewHost]));
      renderVdPreviewArea();
      renderFooter();
      return;
    }

    // Standard SVG / PNG / PDF body
    body.appendChild(formatPicker);

    if (format === 'svg') {
      const modeSel = el(
        'select',
        {
          className: 'studio-input',
          onChange: (e) => { svgMode = e.target.value; renderBody(); },
        },
        [
          el('option', { value: 'editable' }, 'SVG Editável (preserva camadas, IDs e metadados)'),
          el('option', { value: 'optimized' }, 'SVG Otimizado (compacto / minificado)'),
          el('option', { value: 'compatible' }, 'SVG Compatível (xlink / softwares externos)'),
        ]
      );
      modeSel.value = svgMode;

      const unitSel = el(
        'select',
        {
          className: 'studio-input',
          onChange: (e) => { svgUnit = e.target.value; renderBody(); },
        },
        [
          el('option', { value: 'px' }, 'Pixels (px)'),
          el('option', { value: 'mm' }, 'Milímetros (mm)'),
          el('option', { value: 'cm' }, 'Centímetros (cm)'),
          el('option', { value: 'pt' }, 'Pontos (pt)'),
        ]
      );
      unitSel.value = svgUnit;

      const precSel = el(
        'select',
        {
          className: 'studio-input',
          onChange: (e) => { svgPrecision = Number(e.target.value); renderBody(); },
        },
        [
          el('option', { value: '1' }, '1 casa decimal'),
          el('option', { value: '2' }, '2 casas decimais'),
          el('option', { value: '3' }, '3 casas decimais'),
        ]
      );
      precSel.value = String(svgPrecision);

      const previewMarkup = exportArtboardToSvg(doc, activeArt, {
        transparent,
        customBackground: useCustomBg ? customBg : undefined,
        excludeGuides,
        exportMode: svgMode,
        unit: svgUnit,
        precision: svgPrecision,
        minify: svgMode === 'optimized',
      });
      const val = validateSvgMarkup(previewMarkup);
      const valTone = !val.valid ? 'error' : val.warnings.length > 0 ? 'warn' : 'ok';
      const valText = !val.valid
        ? (val.errors[0] || 'SVG inválido')
        : val.warnings.length > 0
          ? `SVG válido com ${val.warnings.length} aviso(s): ${val.warnings[0]}`
          : `SVG válido (${val.stats.elements} elementos · ${val.stats.paths} paths · ${val.stats.gradients} gradientes · ${val.stats.filters} filtros)`;

      body.appendChild(
        el('div', { className: 'studio-card', style: { padding: '10px', display: 'flex', flexDirection: 'column', gap: '8px' } }, [
          el('label', { className: 'field-label' }, ['Modo de Exportação SVG', modeSel]),
          el('div', { className: 'grid-2' }, [
            el('label', { className: 'field-label' }, ['Unidade Física', unitSel]),
            el('label', { className: 'field-label' }, ['Precisão Numérica', precSel]),
          ]),
          el('label', { className: 'checkbox-row' }, [
            el('input', {
              type: 'checkbox',
              checked: svgTextToPaths,
              onChange: (e) => { svgTextToPaths = e.target.checked; renderBody(); },
            }),
            'Converter textos em curvas (paths) ao exportar',
          ]),
          el('div', { className: 'vd-status-banner', 'data-tone': valTone, style: { marginTop: '2px' } }, [
            icon(val.valid && val.warnings.length === 0 ? 'check' : 'alertTriangle', 14),
            el('span', { style: { fontSize: '11px' } }, valText),
          ]),
        ])
      );
    }

    if (format === 'png') {
      body.appendChild(
        el('div', { style: { display: 'flex', flexDirection: 'column', gap: '6px' } }, [
          el('span', { style: { color: 'var(--text-secondary)', fontSize: '11px' } }, 'Escala de rasterização'),
          el(
            'div',
            { className: 'grid-4' },
            [1, 2, 3, 4].map((sc) =>
              el(
                'button',
                {
                  className: `studio-btn font-mono-num ${scale === sc ? 'active' : 'outline'}`,
                  style: { padding: '8px' },
                  onClick: () => { scale = sc; renderBody(); },
                },
                `${sc}×`
              )
            )
          ),
        ])
      );
    }

    const bgWrap = el('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px' } });
    bgWrap.appendChild(
      el('label', { className: 'checkbox-row' }, [
        el('input', {
          type: 'checkbox',
          checked: transparent,
          onChange: (e) => { transparent = e.target.checked; renderBody(); },
        }),
        'Fundo transparente',
      ])
    );
    if (!transparent) {
      const row = el('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between' } }, [
        el('label', { className: 'checkbox-row' }, [
          el('input', {
            type: 'checkbox',
            checked: useCustomBg,
            onChange: (e) => { useCustomBg = e.target.checked; renderBody(); },
          }),
          'Fundo personalizado',
        ]),
      ]);
      if (useCustomBg) {
        row.appendChild(
          el('input', {
            type: 'color',
            value: customBg,
            style: { width: '32px', height: '32px', border: 'none', background: 'transparent' },
            onChange: (e) => { customBg = e.target.value; },
          })
        );
      }
      bgWrap.appendChild(row);
    }
    body.appendChild(bgWrap);

    body.appendChild(
      el('label', { className: 'checkbox-row' }, [
        el('input', {
          type: 'checkbox',
          checked: !excludeGuides,
          onChange: (e) => { excludeGuides = !e.target.checked; },
        }),
        'Incluir camadas guia',
      ])
    );

    const blendWarnings = collectBlendModeWarnings(doc, scope === 'active' ? activeArt.id : null);
    if (blendWarnings.length > 0 && format === 'pdf') {
      body.appendChild(
        el(
          'div',
          {
            style: {
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              padding: '8px 10px',
              borderRadius: '8px',
              background: 'rgba(245, 158, 11, 0.12)',
              border: '1px solid rgba(245, 158, 11, 0.35)',
              color: 'var(--warning)',
              fontSize: '11px',
            },
          },
          [
            icon('alertTriangle', 15),
            `Modos de mesclagem (${blendWarnings.join(', ')}) serão rasterizados para fidelidade visual no PDF.`,
          ]
        )
      );
    }

    const scopeSel = el(
      'select',
      {
        className: 'studio-input',
        onChange: (e) => { scope = e.target.value; },
      },
      [
        el('option', { value: 'active' }, `Prancheta selecionada (${activeArt.name})`),
        el('option', { value: 'all-individual' }, 'Todas as pranchetas (arquivos individuais)'),
        el('option', { value: 'all-zip' }, 'Todas as pranchetas + .illustra em ZIP'),
      ]
    );
    if (scope === 'selection') scope = 'active';
    scopeSel.value = scope;
    body.appendChild(el('label', { className: 'field-label' }, ['Pranchetas', scopeSel]));

    const profBox = el('div', { className: 'studio-card', style: { padding: '10px', display: 'flex', flexDirection: 'column', gap: '8px' } });
    profBox.appendChild(el('div', { className: 'panel-title' }, 'Perfis de Exportação'));
    profBox.appendChild(
      el('div', { style: { display: 'flex', gap: '6px' } }, [
        el('input', {
          type: 'text',
          className: 'studio-input',
          placeholder: 'Nome do perfil...',
          value: profileName,
          style: { flex: '1' },
          onInput: (e) => { profileName = e.target.value; },
        }),
        el(
          'button',
          {
            className: 'studio-btn',
            onClick: async () => {
              const name = profileName.trim() || `Perfil ${format.toUpperCase()} ${scale}x`;
              const prof = {
                id: createId('prof'),
                name,
                format,
                scale,
                transparent,
                background: useCustomBg ? customBg : activeArt.background,
              };
              await studioDB.saveExportProfile(prof);
              profiles.push(prof);
              profileName = '';
              renderBody();
              onNotify('Perfil de exportação salvo!', 'success');
            },
          },
          [icon('plus', 14), 'Salvar']
        ),
      ])
    );

    profiles.forEach((p) => {
      profBox.appendChild(
        el(
          'div',
          {
            className: 'studio-row',
            style: { justifyContent: 'space-between', background: 'var(--bg-surface)' },
          },
          [
            el(
              'button',
              {
                style: { flex: '1', textAlign: 'left' },
                onClick: () => {
                  format = p.format;
                  scale = p.scale;
                  transparent = p.transparent;
                  customBg = p.background;
                  renderBody();
                },
              },
              `${p.name} · ${p.format.toUpperCase()} ${p.format === 'png' ? `${p.scale}×` : ''}`
            ),
            el(
              'button',
              {
                className: 'icon-btn',
                style: { width: '24px', height: '24px', color: 'var(--danger)' },
                onClick: async () => {
                  await studioDB.deleteExportProfile(p.id);
                  profiles = profiles.filter((item) => item.id !== p.id);
                  renderBody();
                },
              },
              icon('trash', 13)
            ),
          ]
        )
      );
    });
    body.appendChild(profBox);
  }

  function renderFooter() {
    footer.innerHTML = '';
    const isVd = format === 'android-xml';
    const vdBlocked = isVd && lastVdResult && (lastVdResult.blocked || !lastVdResult.validation?.valid);
    const cleanResName = sanitizeAndroidResourceName(vdResourceName);

    if (exporting && format === 'png') {
      progressBarFillEl = el('div', {
        style: {
          width: '2%',
          height: '100%',
          background: 'var(--accent)',
          borderRadius: '999px',
          transition: 'width 90ms linear',
        },
      });
      progressTextEl = el('span', {
        style: { fontSize: '11px', color: 'var(--text-secondary)', whiteSpace: 'nowrap' },
      }, 'Preparando...');
      progressWrapEl = el('div', {
        style: { width: '100%', display: 'flex', flexDirection: 'column', gap: '4px', marginBottom: '2px' },
      }, [
        el('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center' } }, [
          progressTextEl,
        ]),
        el('div', {
          style: {
            width: '100%',
            height: '5px',
            borderRadius: '999px',
            background: 'rgba(148, 163, 184, 0.22)',
            overflow: 'hidden',
          },
        }, [progressBarFillEl]),
      ]);
      footer.appendChild(progressWrapEl);
    } else {
      progressWrapEl = null;
      progressBarFillEl = null;
      progressTextEl = null;
    }

    footer.append(
      el(
        'button',
        {
          className: 'studio-btn outline',
          disabled: exporting,
          onClick: () => {
            triggerDownload(serializeIllustraFile(doc), `${doc.name}.illustra`, 'application/octet-stream');
            onNotify('Projeto .illustra exportado!', 'success');
          },
        },
        [icon('save', 14), 'Salvar .illustra']
      ),
      el('div', { style: { display: 'flex', gap: '8px', alignItems: 'center' } }, [
        exporting && exportAbortCtrl
          ? el(
              'button',
              {
                className: 'studio-btn outline',
                onClick: () => exportAbortCtrl?.abort(),
              },
              'Cancelar'
            )
          : null,
        isVd
          ? el(
              'button',
              {
                className: 'studio-btn outline',
                disabled: vdBlocked || !lastVdResult?.xml,
                onClick: async () => {
                  if (!lastVdResult?.xml) return;
                  try {
                    await navigator.clipboard.writeText(lastVdResult.xml);
                    onNotify('XML copiado!', 'success');
                  } catch {
                    onNotify('Erro ao copiar XML.', 'error');
                  }
                },
              },
              [icon('copy', 14), 'Copiar XML']
            )
          : null,
        el(
          'button',
          {
            className: 'studio-btn primary',
            disabled: exporting || vdBlocked,
            style: { padding: '8px 16px' },
            onClick: runExport,
          },
          [
            icon('download', 15),
            exporting
              ? 'Exportando...'
              : isVd
                ? (scope === 'all-zip' ? 'Baixar ZIP Android' : `Baixar ${cleanResName}.xml`)
                : 'Exportar Agora',
          ]
        ),
      ])
    );
  }

  renderBody();
  renderFooter();
  studioDB.getAllExportProfiles().then((list) => { profiles = list; if (format !== 'android-xml') renderBody(); }).catch(() => {});
}

export function openGuidesSnapModal({ getDoc, onCommitDoc }) {
  let newGuideOrientation = 'vertical';
  let newGuidePos = 540;

  const backdrop = el('div', { className: 'modal-backdrop' });
  const dialog = el('div', { className: 'modal-dialog sm studio-card' });
  const body = el('div', { className: 'modal-body' });

  const close = () => backdrop.remove();
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) close();
  });

  dialog.append(
    el('div', { className: 'modal-header' }, [
      el('h2', {}, 'Réguas, Grade, Guias e Snap'),
      el('button', { className: 'icon-btn', onClick: close }, icon('close', 16)),
    ]),
    body
  );
  backdrop.appendChild(dialog);
  document.body.appendChild(backdrop);

  const updateDoc = (fn, label) => {
    const next = cloneDeep(getDoc());
    fn(next);
    onCommitDoc(next, label);
    render();
  };

  function render() {
    preserveScrollDuring(body, 'modal:guidesSnap', renderContent);
  }

  function renderContent() {
    const doc = getDoc();
    const g = normalizeGridConfig(doc.grid);
    body.innerHTML = '';

    const gridSec = el('div', { className: 'panel-section' });
    gridSec.append(
      el('label', { className: 'checkbox-row', style: { justifyContent: 'space-between', fontWeight: '600' } }, [
        'Exibir Réguas',
        el('input', {
          type: 'checkbox',
          checked: doc.showRulers,
          onChange: (e) => updateDoc((d) => { d.showRulers = e.target.checked; }, 'Alternar réguas'),
        }),
      ]),
      el('label', { className: 'checkbox-row', style: { justifyContent: 'space-between', fontWeight: '600' } }, [
        'Exibir Grade',
        el('input', {
          type: 'checkbox',
          checked: Boolean(doc.grid?.visible),
          onChange: (e) => updateDoc((d) => { d.grid.visible = e.target.checked; }, 'Alternar grade'),
        }),
      ]),
      el('label', { className: 'checkbox-row', style: { justifyContent: 'space-between', fontWeight: '600' } }, [
        'Snap na Grade',
        el('input', {
          type: 'checkbox',
          checked: Boolean(doc.snap?.toGrid ?? doc.grid?.snap),
          onChange: (e) =>
            updateDoc((d) => {
              d.grid.snap = e.target.checked;
              if (!d.snap) d.snap = cloneDeep(DEFAULT_SNAP_CONFIG);
              d.snap.toGrid = e.target.checked;
            }, 'Alternar snap na grade'),
        }),
      ])
    );

    const gridTypeSel = el(
      'select',
      {
        className: 'studio-input',
        onChange: (e) => updateDoc((d) => { d.grid.type = e.target.value; }, 'Tipo de grade'),
      },
      [
        el('option', { value: 'square' }, 'Quadrada'),
        el('option', { value: 'rect' }, 'Retangular (X / Y)'),
        el('option', { value: 'isometric' }, 'Isométrica (30°)'),
        el('option', { value: 'triangular' }, 'Triangular (60°)'),
        el('option', { value: 'hexagonal' }, 'Hexagonal'),
        el('option', { value: 'circular' }, 'Circular (Radial)'),
        el('option', { value: 'custom' }, 'Personalizada (Ângulo)'),
      ]
    );
    gridTypeSel.value = g.type;

    const isDualAxis = g.type === 'rect' || g.type === 'custom';
    const primaryFields = [
      el('label', { className: 'field-label' }, ['Tipo de grade', gridTypeSel]),
    ];
    if (isDualAxis) {
      primaryFields.push(
        el('label', { className: 'field-label' }, [
          'Espaço X (px)',
          el('input', {
            type: 'number',
            min: '6',
            max: '400',
            className: 'studio-input font-mono-num',
            value: g.spacingX,
            onChange: (e) =>
              updateDoc((d) => {
                const v = Math.max(6, Number(e.target.value) || 40);
                d.grid.spacingX = v;
                d.grid.spacing = v;
              }, 'Espaçamento X da grade'),
          }),
        ]),
        el('label', { className: 'field-label' }, [
          'Espaço Y (px)',
          el('input', {
            type: 'number',
            min: '6',
            max: '400',
            className: 'studio-input font-mono-num',
            value: g.spacingY,
            onChange: (e) => updateDoc((d) => { d.grid.spacingY = Math.max(6, Number(e.target.value) || 40); }, 'Espaçamento Y da grade'),
          }),
        ])
      );
    } else {
      primaryFields.push(
        el('label', { className: 'field-label' }, [
          'Espaço (px)',
          el('input', {
            type: 'number',
            min: '6',
            max: '400',
            className: 'studio-input font-mono-num',
            value: g.spacing,
            onChange: (e) =>
              updateDoc((d) => {
                const v = Math.max(6, Number(e.target.value) || 40);
                d.grid.spacing = v;
                d.grid.spacingX = v;
                d.grid.spacingY = v;
              }, 'Espaçamento grade'),
          }),
        ]),
        el('label', { className: 'field-label' }, [
          'Subdivisões',
          el('input', {
            type: 'number',
            min: '1',
            max: '16',
            className: 'studio-input font-mono-num',
            value: g.subdivisions,
            onChange: (e) => updateDoc((d) => { d.grid.subdivisions = Math.max(1, Math.min(16, Number(e.target.value) || 4)); }, 'Subdivisões grade'),
          }),
        ])
      );
    }
    gridSec.appendChild(el('div', { className: 'grid-3' }, primaryFields));

    const extraGridFields = [
      el('label', { className: 'field-label' }, [
        'Offset X',
        el('input', {
          type: 'number',
          className: 'studio-input font-mono-num',
          value: g.offsetX,
          onChange: (e) => updateDoc((d) => { d.grid.offsetX = Number(e.target.value) || 0; }, 'Offset X da grade'),
        }),
      ]),
      el('label', { className: 'field-label' }, [
        'Offset Y',
        el('input', {
          type: 'number',
          className: 'studio-input font-mono-num',
          value: g.offsetY,
          onChange: (e) => updateDoc((d) => { d.grid.offsetY = Number(e.target.value) || 0; }, 'Offset Y da grade'),
        }),
      ]),
    ];
    if (g.type === 'custom') {
      extraGridFields.push(
        el('label', { className: 'field-label' }, [
          'Ângulo (°)',
          el('input', {
            type: 'number',
            min: '-180',
            max: '180',
            className: 'studio-input font-mono-num',
            value: g.angle,
            onChange: (e) => updateDoc((d) => { d.grid.angle = Number(e.target.value) || 0; }, 'Ângulo da grade'),
          }),
        ])
      );
    } else if (isDualAxis) {
      extraGridFields.push(
        el('label', { className: 'field-label' }, [
          'Subdivisões',
          el('input', {
            type: 'number',
            min: '1',
            max: '16',
            className: 'studio-input font-mono-num',
            value: g.subdivisions,
            onChange: (e) => updateDoc((d) => { d.grid.subdivisions = Math.max(1, Math.min(16, Number(e.target.value) || 4)); }, 'Subdivisões grade'),
          }),
        ])
      );
    }
    gridSec.appendChild(el('div', { className: extraGridFields.length === 3 ? 'grid-3' : 'grid-2' }, extraGridFields));

    body.appendChild(gridSec);

    const snapSec = el('div', { className: 'panel-section' });
    renderSnapSettingsPanel(snapSec, {
      getDoc,
      onCommitDoc: (next, label) => {
        onCommitDoc(next, label);
        render();
      },
    });
    body.appendChild(snapSec);

    const guidesSec = el('div', { className: 'panel-section' });
    const gHeader = el('div', { className: 'panel-title' }, [`Guias (${doc.guides.length})`]);
    if (doc.guides.length > 0) {
      gHeader.appendChild(
        el(
          'button',
          {
            style: { color: 'var(--danger)', fontSize: '11px' },
            onClick: () => updateDoc((d) => { d.guides = []; }, 'Limpar todas as guias'),
          },
          'Limpar todas'
        )
      );
    }
    guidesSec.appendChild(gHeader);

    const orientSel = el(
      'select',
      {
        className: 'studio-input',
        style: { width: 'auto' },
        onChange: (e) => { newGuideOrientation = e.target.value; },
      },
      [el('option', { value: 'vertical' }, 'Vertical (X)'), el('option', { value: 'horizontal' }, 'Horizontal (Y)')]
    );
    orientSel.value = newGuideOrientation;

    guidesSec.appendChild(
      el('div', { style: { display: 'flex', gap: '6px' } }, [
        orientSel,
        el('input', {
          type: 'number',
          className: 'studio-input font-mono-num',
          style: { flex: '1' },
          value: newGuidePos,
          onInput: (e) => { newGuidePos = Number(e.target.value) || 0; },
        }),
        el(
          'button',
          {
            className: 'studio-btn primary',
            onClick: () =>
              updateDoc((d) => {
                d.guides.push({ id: createId('guide'), orientation: newGuideOrientation, position: newGuidePos });
              }, 'Adicionar guia'),
          },
          [icon('plus', 14), 'Criar']
        ),
      ])
    );

    const gList = el('div', { style: { display: 'flex', flexDirection: 'column', gap: '4px', maxHeight: '130px', overflowY: 'auto' } });
    doc.guides.forEach((g) => {
      gList.appendChild(
        el('div', { className: 'studio-row', style: { justifyContent: 'space-between', background: 'var(--bg-surface)' } }, [
          el('span', {}, [
            g.orientation === 'vertical' ? 'Vertical · ' : 'Horizontal · ',
            el('span', { className: 'font-mono-num' }, `${g.position}px`),
          ]),
          el(
            'button',
            {
              className: 'icon-btn',
              style: { width: '24px', height: '24px', color: 'var(--danger)' },
              onClick: () => updateDoc((d) => { d.guides = d.guides.filter((i) => i.id !== g.id); }, 'Remover guia'),
            },
            icon('trash', 13)
          ),
        ])
      );
    });
    guidesSec.appendChild(gList);
    body.appendChild(guidesSec);
  }

  render();
}

export function openPreferencesModal({ getPrefs, onUpdatePrefs, onClearColorHistory, getRenderDiagnostics, onReconnectWebGL2 }) {
  const backdrop = el('div', { className: 'modal-backdrop' });
  const dialog = el('div', { className: 'modal-dialog sm studio-card' });
  const body = el('div', { className: 'modal-body' });

  const close = () => backdrop.remove();
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) close();
  });

  dialog.append(
    el('div', { className: 'modal-header' }, [
      el('h2', {}, 'Preferências da Interface e Ajuda'),
      el('button', { className: 'icon-btn', onClick: close }, icon('close', 16)),
    ]),
    body
  );
  backdrop.appendChild(dialog);
  document.body.appendChild(backdrop);

  function render() {
    preserveScrollDuring(body, 'modal:prefs', renderContent);
  }

  function renderContent() {
    const prefs = getPrefs();
    body.innerHTML = '';

    const themeSel = el(
      'select',
      {
        className: 'studio-input',
        onChange: (e) => { onUpdatePrefs({ ...prefs, theme: normalizeThemeId(e.target.value) }); render(); },
      },
      THEME_OPTIONS.map((t) => el('option', { value: t.id }, t.label))
    );
    themeSel.value = normalizeThemeId(prefs.theme);

    const perfLevelSel = el(
      'select',
      {
        className: 'studio-input',
        onChange: (e) => { onUpdatePrefs({ ...prefs, performanceLevel: normalizePerformanceLevel(e.target.value) }); render(); },
      },
      PERFORMANCE_LEVELS.map((p) => el('option', { value: p.id, title: p.desc }, p.label))
    );
    perfLevelSel.value = normalizePerformanceLevel(prefs.performanceLevel);

    const densitySel = el(
      'select',
      {
        className: 'studio-input',
        onChange: (e) => { onUpdatePrefs({ ...prefs, density: e.target.value }); render(); },
      },
      [el('option', { value: 'comfortable' }, 'Confortável'), el('option', { value: 'compact' }, 'Compacta')]
    );
    densitySel.value = prefs.density;

    const panelSel = el(
      'select',
      {
        className: 'studio-input',
        onChange: (e) => { onUpdatePrefs({ ...prefs, initialPanel: e.target.value }); render(); },
      },
      [
        el('option', { value: 'properties' }, 'Propriedades'),
        el('option', { value: 'layers' }, 'Camadas'),
        el('option', { value: 'none' }, 'Canvas limpo'),
      ]
    );
    panelSel.value = prefs.initialPanel;

    const dockPosSel = el(
      'select',
      {
        className: 'studio-input',
        onChange: (e) => { onUpdatePrefs({ ...prefs, layersDockPosition: e.target.value }); render(); },
      },
      [
        el('option', { value: 'bottom' }, 'Painel Inferior'),
        el('option', { value: 'left' }, 'Lateral Esquerda'),
        el('option', { value: 'right' }, 'Painel Direito'),
      ]
    );
    dockPosSel.value = prefs.layersDockPosition || 'bottom';

    const diag = typeof getRenderDiagnostics === 'function' ? getRenderDiagnostics() : null;
    const gpuCaps = diag?.gpu || probeGpuCapabilities();

    const lgRendererSel = el(
      'select',
      {
        className: 'studio-input',
        onChange: (e) => { onUpdatePrefs({ ...prefs, liquidGlassRenderer: e.target.value }); render(); },
      },
      LIQUID_GLASS_RENDERER_OPTIONS.map((opt) => {
        const isDisabled =
          (opt.id === 'webgl2' && !gpuCaps.webgl2.available) ||
          (opt.id === 'canvas2d' && !gpuCaps.canvas2d.available);
        const reason =
          opt.id === 'webgl2' ? gpuCaps.webgl2.reason :
          opt.id === 'canvas2d' ? gpuCaps.canvas2d.reason : '';
        return el(
          'option',
          {
            value: opt.id,
            disabled: isDisabled || undefined,
            title: isDisabled ? reason : opt.label,
          },
          isDisabled ? `${opt.label} (Indisponível)` : opt.label
        );
      })
    );
    lgRendererSel.value = ['auto', 'webgl2', 'canvas2d', 'svg'].includes(prefs.liquidGlassRenderer)
      ? prefs.liquidGlassRenderer
      : 'auto';

    const editorQualityLevels = RENDER_QUALITY_LEVELS.filter((q) => q.id !== 'export');
    const qualitySel = el(
      'select',
      {
        className: 'studio-input',
        onChange: (e) => {
          const nextQ = normalizeRenderQualityLevel(e.target.value);
          onUpdatePrefs({ ...prefs, renderQualityLevel: nextQ });
          render();
        },
      },
      editorQualityLevels.map((q) => el('option', { value: q.id, title: q.description }, q.label))
    );
    qualitySel.value = normalizeRenderQualityLevel(prefs.renderQualityLevel);
    if (qualitySel.value === 'export') qualitySel.value = 'high';

    const previewResSel = el(
      'select',
      {
        className: 'studio-input',
        onChange: (e) => {
          const val = Number(e.target.value);
          onUpdatePrefs({ ...prefs, previewResolutionScale: Number.isFinite(val) ? val : 1.0 });
          render();
        },
      },
      [
        el('option', { value: '1' }, '100% (Nativa)'),
        el('option', { value: '0.85' }, '85% (Equilibrada)'),
        el('option', { value: '0.75' }, '75% (Fluida)'),
        el('option', { value: '0.6' }, '60% (Econômica)'),
      ]
    );
    previewResSel.value = String(prefs.previewResolutionScale ?? 1.0);

    const diagItems = [
      ['Backend ativo', diag ? diag.activeBackend.toUpperCase() : (gpuCaps.webgl2.available ? 'WEBGL2' : (gpuCaps.canvas2d.available ? 'CANVAS2D' : 'SVG'))],
      ['WebGL2', gpuCaps.webgl2.available ? `Disponível (máx. ${gpuCaps.webgl2.maxTextureSize}px)` : `Indisponível`],
      ['WebGPU (futuro)', gpuCaps.webgpu.apiDetected ? 'API detectada (experimental)' : 'Não suportado'],
      ['Memória est.', diag?.estimatedMemoryMB != null ? `${diag.estimatedMemoryMB} MB` : '—'],
      ['FPS / Frame', diag ? `${diag.fps || '—'} fps · ${diag.avgFrameMs || 0} ms` : '—'],
      ['Cache vidro/fundo', diag ? `${diag.maskCacheEntries} másc. · ${diag.backdropCacheEntries} fundos` : '—'],
    ];

    const gpuLabel = gpuCaps.webgl2.rendererName || (gpuCaps.platform.isMobile ? 'GPU Mobile' : 'Padrão do navegador');

    const diagCard = el('div', {
      className: 'studio-card',
      style: { padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: '6px', marginTop: '4px' },
    }, [
      el('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '12px', fontWeight: '600' } }, [
        el('span', {}, 'Diagnóstico Gráfico'),
        el('span', { style: { fontSize: '11px', opacity: '0.7', maxWidth: '180px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }, title: gpuLabel }, gpuLabel),
      ]),
      el('div', { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '4px 12px', fontSize: '11px', opacity: '0.88' } },
        diagItems.map(([k, v]) =>
          el('div', { style: { display: 'flex', justifyContent: 'space-between', gap: '6px' } }, [
            el('span', { style: { opacity: '0.7' } }, k),
            el('span', { style: { fontVariantNumeric: 'tabular-nums', textAlign: 'right' } }, v),
          ])
        )
      ),
      diag?.contextLost
        ? el('div', { style: { fontSize: '11px', color: 'var(--danger, #f87171)' } }, 'Contexto WebGL2 perdido — fallback automático ativo.')
        : null,
      typeof onReconnectWebGL2 === 'function'
        ? el(
            'button',
            {
              type: 'button',
              className: 'btn btn-ghost btn-sm',
              style: { alignSelf: 'flex-start', marginTop: '2px', display: 'inline-flex', alignItems: 'center', gap: '6px' },
              onClick: () => {
                onReconnectWebGL2();
                render();
              },
            },
            [icon('rotateCcw', 13), el('span', {}, 'Reconectar WebGL2')]
          )
        : null,
    ].filter(Boolean));

    body.append(
      el('div', { className: 'grid-2' }, [
        el('label', { className: 'field-label' }, ['Tema', themeSel]),
        el('label', { className: 'field-label' }, ['Densidade', densitySel]),
      ]),
      el('div', { className: 'grid-2' }, [
        el('label', { className: 'field-label' }, ['Painel inicial', panelSel]),
        el('label', { className: 'field-label' }, ['Posição de Camadas (Desktop)', dockPosSel]),
      ]),
      el('div', { className: 'grid-2' }, [
        el('label', { className: 'field-label' }, [
          'Nível de Desempenho',
          perfLevelSel,
        ]),
        el('label', { className: 'field-label' }, [
          'Renderizador Liquid Glass',
          lgRendererSel,
        ]),
      ]),
      el('div', { className: 'grid-2' }, [
        el('label', { className: 'field-label' }, [
          'Qualidade de Renderização',
          qualitySel,
        ]),
        el('label', { className: 'field-label' }, [
          'Resolução da Prévia',
          previewResSel,
        ]),
      ]),
      diagCard,
      el('label', { className: 'checkbox-row', style: { justifyContent: 'space-between' } }, [
        'Qualidade adaptativa automática (FPS / interação)',
        el('input', {
          type: 'checkbox',
          checked: prefs.adaptiveQuality !== false,
          onChange: (e) => { onUpdatePrefs({ ...prefs, adaptiveQuality: e.target.checked }); render(); },
        }),
      ]),
      el('label', { className: 'checkbox-row', style: { justifyContent: 'space-between' } }, [
        'Exibir barra de ferramentas',
        el('input', {
          type: 'checkbox',
          checked: prefs.showToolbar,
          onChange: (e) => { onUpdatePrefs({ ...prefs, showToolbar: e.target.checked }); render(); },
        }),
      ]),
      el('label', { className: 'checkbox-row', style: { justifyContent: 'space-between' } }, [
        'Exibir painel inferior',
        el('input', {
          type: 'checkbox',
          checked: prefs.showBottomDock,
          onChange: (e) => { onUpdatePrefs({ ...prefs, showBottomDock: e.target.checked }); render(); },
        }),
      ]),
      el('label', { className: 'checkbox-row', style: { justifyContent: 'space-between' } }, [
        'Exibir miniaturas nas camadas',
        el('input', {
          type: 'checkbox',
          checked: prefs.showLayerThumbnails !== false,
          onChange: (e) => { onUpdatePrefs({ ...prefs, showLayerThumbnails: e.target.checked }); render(); },
        }),
      ]),
      el('label', { className: 'checkbox-row', style: { justifyContent: 'space-between' } }, [
        'Selecionar camada seleciona seus objetos',
        el('input', {
          type: 'checkbox',
          checked: Boolean(prefs.selectLayerSelectsDescendants),
          onChange: (e) => { onUpdatePrefs({ ...prefs, selectLayerSelectsDescendants: e.target.checked }); render(); },
        }),
      ]),
      el('label', { className: 'checkbox-row', style: { justifyContent: 'space-between' } }, [
        'Copiar código HEX com #',
        el('input', {
          type: 'checkbox',
          checked: prefs.hexIncludeHash !== false,
          onChange: (e) => { onUpdatePrefs({ ...prefs, hexIncludeHash: e.target.checked }); render(); },
        }),
      ]),
      el('label', { className: 'checkbox-row', style: { justifyContent: 'space-between' } }, [
        'Lembrar posição de scroll nos painéis',
        el('input', {
          type: 'checkbox',
          checked: prefs.rememberPanelScroll !== false,
          onChange: (e) => {
            setScrollMemoryEnabled(e.target.checked);
            onUpdatePrefs({ ...prefs, rememberPanelScroll: e.target.checked });
            render();
          },
        }),
      ]),
      el('div', { className: 'grid-3' }, [
        el(
          'button',
          {
            className: 'studio-btn outline',
            onClick: () => {
              const st = loadColorStore();
              saveColorStore({ ...st, history: [] });
              onClearColorHistory?.();
            },
          },
          [icon('trash', 14), 'Limpar cores']
        ),
        el(
          'button',
          {
            className: 'studio-btn outline',
            onClick: () => {
              clearAllPanelScrolls();
            },
          },
          [icon('rotateCcw', 14), 'Resetar scroll']
        ),
        el(
          'button',
          {
            className: 'studio-btn outline',
            onClick: () => {
              setScrollMemoryEnabled(DEFAULT_PREFERENCES.rememberPanelScroll !== false);
              onUpdatePrefs({ ...DEFAULT_PREFERENCES, eyedropperConfig: { ...DEFAULT_PREFERENCES.eyedropperConfig } });
              render();
            },
          },
          [icon('rotateCcw', 14), 'Restaurar padrão']
        ),
      ]),
      el(
        'div',
        {
          className: 'studio-card',
          style: { padding: '12px', fontSize: '11px', color: 'var(--text-secondary)', display: 'flex', flexDirection: 'column', gap: '4px' },
        },
        [
          el('div', { style: { fontWeight: '700', color: 'var(--text-primary)', marginBottom: '2px' } }, 'Guia Rápido — Illustra Studio'),
          el('div', {}, '• Seleção (V) e Vértices (A): mova objetos ou edite vértices e alças Bézier.'),
          el('div', {}, '• Caneta (P): clique para pontos retos, arraste para curvas Bézier; Enter finaliza aberto.'),
          el('div', {}, '• Conta-Gotas (I): capture cor de objetos vetoriais, pixels, média ou área com lupa.'),
          el('div', {}, '• Texto (T): clique duplo no objeto de texto ou toque em Editar Texto para abrir o Editor Independente.'),
          el('div', {}, '• Espaço + Arrastar ou dois dedos (touch): mover e ampliar o canvas.'),
          el('div', {}, '• Ctrl/Cmd + Z / Y: desfazer e refazer histórico global.'),
        ]
      )
    );
  }

  render();
}

export function renderSnapSettingsPanel(container, { getDoc, onCommitDoc }) {
  let scopeTool = 'global';

  const SNAP_TYPE_LABELS = [
    ['toVertices', 'Vértices'],
    ['toEndpoints', 'Extremidades'],
    ['toMidpoints', 'Pontos médios'],
    ['toSegments', 'Segmentos'],
    ['toIntersections', 'Interseções'],
    ['toGeometricCenters', 'Centros geométricos'],
    ['toCenter', 'Centro de objetos'],
    ['toEdges', 'Bordas de objetos'],
    ['toCirclePoints', 'Quadrantes de círculo'],
    ['toArtboard', 'Pranchetas'],
    ['toGuides', 'Guias'],
    ['toRulers', 'Réguas'],
    ['toGrid', 'Grade'],
    ['toHorizontalAlign', 'Alinh. horizontal'],
    ['toVerticalAlign', 'Alinh. vertical'],
    ['toDistances', 'Distâncias iguais'],
    ['toDimensions', 'Dimensões iguais (L/A)'],
    ['toAngles', 'Ângulos fixos'],
    ['toRelativeAngles', 'Ângulos de outros objetos'],
    ['toHandles', 'Alças Bézier'],
    ['toTangents', 'Tangentes'],
    ['toPerpendicular', 'Perpendicular'],
    ['toVertexAlign', 'Alinh. entre vértices'],
    ['toSegmentAlign', 'Alinh. entre segmentos'],
  ];

  const FILTER_LABELS = [
    ['snapSelectedVertices', 'Snap em vértices selecionados'],
    ['snapLockedObjects', 'Snap em objetos bloqueados'],
    ['snapHiddenObjects', 'Snap em objetos ocultos'],
    ['snapOtherPaths', 'Snap em outros caminhos'],
    ['snapSamePath', 'Snap no mesmo caminho'],
  ];

  const PRIORITY_NAMES = {
    vertex: 'Vértice',
    endpoint: 'Extremidade',
    intersection: 'Interseção',
    midpoint: 'Ponto Médio',
    segment: 'Segmento',
    equalDist: 'Distâncias Iguais',
    dimensions: 'Dimensões Iguais',
    alignment: 'Alinhamento / Tangente',
    guide: 'Guia / Prancheta',
    grid: 'Grade',
  };

  function renderPanel() {
    const doc = getDoc();
    const cfg = normalizeSnapConfig(doc.snap, scopeTool === 'global' ? null : scopeTool);
    container.innerHTML = '';

    const updateSnap = (updater, label) => {
      const next = cloneDeep(getDoc());
      if (!next.snap) next.snap = cloneDeep(DEFAULT_SNAP_CONFIG);
      if (scopeTool === 'global') {
        updater(next.snap, next);
      } else {
        if (!next.snap.toolOverrides) next.snap.toolOverrides = {};
        if (!next.snap.toolOverrides[scopeTool]) next.snap.toolOverrides[scopeTool] = {};
        updater(next.snap.toolOverrides[scopeTool], next);
      }
      onCommitDoc(next, label);
      renderPanel();
    };

    const scopeSel = el(
      'select',
      {
        className: 'studio-input',
        onChange: (e) => {
          scopeTool = e.target.value;
          renderPanel();
        },
      },
      [
        el('option', { value: 'global' }, 'Configuração Global de Snap'),
        el('option', { value: 'select' }, 'Sobrescrever: Seleção / Movimento (V)'),
        el('option', { value: 'resize' }, 'Sobrescrever: Redimensionamento'),
        el('option', { value: 'rotate' }, 'Sobrescrever: Rotação'),
        el('option', { value: 'draw' }, 'Sobrescrever: Desenho de Formas'),
        el('option', { value: 'pen' }, 'Sobrescrever: Caneta Vetorial (P)'),
        el('option', { value: 'direct' }, 'Sobrescrever: Editor de Vértices (A)'),
        el('option', { value: 'knife' }, 'Sobrescrever: Estilete / Corte (K)'),
        el('option', { value: 'artboard' }, 'Sobrescrever: Pranchetas'),
      ]
    );
    scopeSel.value = scopeTool;

    const topRight = [
      el('label', { className: 'checkbox-row', style: { fontWeight: '600' } }, [
        el('input', {
          type: 'checkbox',
          checked: Boolean(cfg.enabled),
          onChange: (e) => updateSnap((s) => { s.enabled = e.target.checked; }, 'Alternar snap magnético'),
        }),
        'Ativo',
      ]),
    ];
    if (scopeTool === 'global') {
      topRight.unshift(
        el(
          'button',
          {
            className: 'studio-btn outline',
            style: { padding: '3px 8px', fontSize: '11px' },
            title: 'Restaurar configurações padrão do motor de Snap',
            onClick: () => {
              const next = cloneDeep(getDoc());
              next.snap = cloneDeep(DEFAULT_SNAP_CONFIG);
              if (next.grid) next.grid.snap = DEFAULT_SNAP_CONFIG.toGrid;
              onCommitDoc(next, 'Restaurar padrão do Snap');
              renderPanel();
            },
          },
          [icon('rotateCcw', 12), 'Restaurar']
        )
      );
    }

    const topRow = el('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' } }, [
      el('div', { style: { fontWeight: '700', fontSize: '12px' } }, 'Motor Global de Snap Magnético'),
      el('div', { style: { display: 'flex', alignItems: 'center', gap: '8px' } }, topRight),
    ]);
    container.append(topRow);

    const scopeRow = el('div', { style: { display: 'flex', gap: '6px', alignItems: 'center' } }, [
      scopeSel,
      scopeTool !== 'global' && doc.snap?.toolOverrides?.[scopeTool]
        ? el(
            'button',
            {
              className: 'studio-btn outline',
              title: 'Restaurar para configuração global',
              onClick: () => {
                const next = cloneDeep(getDoc());
                if (next.snap?.toolOverrides) delete next.snap.toolOverrides[scopeTool];
                onCommitDoc(next, 'Limpar sobrescrita de snap');
                renderPanel();
              },
            },
            'Padrão'
          )
        : null,
    ]);
    container.appendChild(scopeRow);

    // Distance, Sensitivity, Strength, Angle Step & Interaction options
    const distLbl = el('span', { className: 'font-mono-num' }, `${cfg.distancePx}px`);
    const sensLbl = el('span', { className: 'font-mono-num' }, `${Number(cfg.sensitivity).toFixed(1)}×`);

    const strengthSel = el(
      'select',
      {
        className: 'studio-input',
        onChange: (e) => updateSnap((s) => { s.strength = e.target.value; }, 'Força magnética do snap'),
      },
      [
        el('option', { value: 'soft' }, 'Suave (0.7×)'),
        el('option', { value: 'normal' }, 'Normal (1.0×)'),
        el('option', { value: 'strong' }, 'Forte (1.5×)'),
      ]
    );
    strengthSel.value = cfg.strength || 'normal';

    const angleSel = el(
      'select',
      {
        className: 'studio-input',
        onChange: (e) => updateSnap((s) => { s.angleStep = Number(e.target.value) || 15; }, 'Passo angular do snap'),
      },
      [5, 10, 15, 30, 45].map((deg) => el('option', { value: String(deg) }, `${deg}°`))
    );
    angleSel.value = String(cfg.angleStep || 15);

    const tuningChildren = [
      el('label', { className: 'field-label' }, [
        el('div', { style: { display: 'flex', justifyContent: 'space-between' } }, ['Distância magnética (px na tela)', distLbl]),
        el('input', {
          type: 'range',
          min: '4',
          max: '32',
          step: '1',
          value: cfg.distancePx,
          style: { accentColor: 'var(--accent-primary)' },
          onInput: (e) => { distLbl.textContent = `${e.target.value}px`; },
          onChange: (e) => updateSnap((s) => { s.distancePx = Number(e.target.value); }, 'Distância do snap'),
        }),
      ]),
      el('label', { className: 'field-label' }, [
        el('div', { style: { display: 'flex', justifyContent: 'space-between' } }, ['Sensibilidade', sensLbl]),
        el('input', {
          type: 'range',
          min: '0.4',
          max: '2.0',
          step: '0.1',
          value: cfg.sensitivity,
          style: { accentColor: 'var(--accent-primary)' },
          onInput: (e) => { sensLbl.textContent = `${Number(e.target.value).toFixed(1)}×`; },
          onChange: (e) => updateSnap((s) => { s.sensitivity = Number(e.target.value); }, 'Sensibilidade do snap'),
        }),
      ]),
      el('div', { className: 'grid-2' }, [
        el('label', { className: 'field-label' }, ['Força magnética', strengthSel]),
        el('label', { className: 'field-label' }, ['Passo angular', angleSel]),
      ]),
    ];

    if (scopeTool === 'global') {
      const bypassSel = el(
        'select',
        {
          className: 'studio-input',
          onChange: (e) => updateSnap((s) => { s.bypassKey = e.target.value; }, 'Tecla de pausa do snap'),
        },
        [
          el('option', { value: 'Alt' }, 'Alt / Option'),
          el('option', { value: 'Control' }, 'Ctrl / Cmd'),
          el('option', { value: 'Shift' }, 'Shift'),
          el('option', { value: 'None' }, 'Desativada'),
        ]
      );
      bypassSel.value = cfg.bypassKey || 'Alt';

      const groupModeSel = el(
        'select',
        {
          className: 'studio-input',
          onChange: (e) => updateSnap((s) => { s.snapGroupMode = e.target.value; }, 'Modo de snap em grupos'),
        },
        [
          el('option', { value: 'bounds' }, 'Caixa do grupo'),
          el('option', { value: 'all' }, 'Caixa + internos'),
        ]
      );
      groupModeSel.value = cfg.snapGroupMode || 'bounds';

      tuningChildren.push(
        el('div', { className: 'grid-2' }, [
          el('label', { className: 'field-label' }, ['Pausar snap ao segurar', bypassSel]),
          el('label', { className: 'field-label' }, ['Snap em grupos', groupModeSel]),
        ]),
        el('label', { className: 'field-label' }, [
          'Ângulos personalizados (° separados por vírgula)',
          el('input', {
            type: 'text',
            className: 'studio-input font-mono-num',
            placeholder: 'Ex: 22.5, 60, 120',
            value: (cfg.customAngles || []).join(', '),
            onChange: (e) => {
              const parsed = e.target.value
                .split(',')
                .map((v) => Number(v.trim()))
                .filter((n) => Number.isFinite(n));
              updateSnap((s) => { s.customAngles = parsed; }, 'Ângulos personalizados do snap');
            },
          }),
        ]),
        el('label', { className: 'checkbox-row', style: { fontSize: '11px', justifyContent: 'space-between' } }, [
          'Exibir Guias Inteligentes e indicadores',
          el('input', {
            type: 'checkbox',
            checked: cfg.smartGuides !== false,
            onChange: (e) => updateSnap((s) => { s.smartGuides = e.target.checked; }, 'Guias inteligentes'),
          }),
        ]),
        el('label', { className: 'checkbox-row', style: { fontSize: '11px', justifyContent: 'space-between' } }, [
          'Proximidade neural em tempo real (objetos, segmentos e vértices)',
          el('input', {
            type: 'checkbox',
            checked: cfg.neuralProximity !== false,
            onChange: (e) => updateSnap((s) => { s.neuralProximity = e.target.checked; }, 'Proximidade neural em tempo real'),
          }),
        ]),
        (() => {
          const proxLbl = el('span', { className: 'font-mono-num' }, `${Math.round(cfg.proximityRangePx ?? 96)}px`);
          return el('label', { className: 'field-label' }, [
            el('div', { style: { display: 'flex', justifyContent: 'space-between' } }, ['Alcance da proximidade neural', proxLbl]),
            el('input', {
              type: 'range',
              min: '24',
              max: '220',
              step: '4',
              value: Math.round(cfg.proximityRangePx ?? 96),
              style: { accentColor: 'var(--accent-primary)' },
              onInput: (e) => { proxLbl.textContent = `${e.target.value}px`; },
              onChange: (e) => updateSnap((s) => { s.proximityRangePx = Number(e.target.value); }, 'Alcance da proximidade neural'),
            }),
          ]);
        })(),
        el('label', { className: 'checkbox-row', style: { fontSize: '11px', justifyContent: 'space-between' } }, [
          'Raio magnético proporcional ao zoom',
          el('input', {
            type: 'checkbox',
            checked: cfg.zoomBased !== false,
            onChange: (e) => updateSnap((s) => { s.zoomBased = e.target.checked; }, 'Snap proporcional ao zoom'),
          }),
        ])
      );
    }

    container.appendChild(
      el('div', { className: 'studio-card', style: { padding: '8px', display: 'flex', flexDirection: 'column', gap: '8px' } }, tuningChildren)
    );

    // Snap Categories
    container.appendChild(el('div', { style: { fontWeight: '600', fontSize: '11px', color: 'var(--text-secondary)' } }, `Categorias de Snap (${SNAP_TYPE_LABELS.length})`));
    container.appendChild(
      el(
        'div',
        { className: 'grid-2' },
        SNAP_TYPE_LABELS.map(([key, label]) =>
          el('label', { className: 'checkbox-row', style: { fontSize: '11px' } }, [
            el('input', {
              type: 'checkbox',
              checked: Boolean(cfg[key]),
              onChange: (e) =>
                updateSnap((s, nextDoc) => {
                  s[key] = e.target.checked;
                  if (key === 'toGrid' && scopeTool === 'global' && nextDoc.grid) {
                    nextDoc.grid.snap = e.target.checked;
                  }
                }, `Snap: ${label}`),
            }),
            label,
          ])
        )
      )
    );

    // Filters
    container.appendChild(el('div', { style: { fontWeight: '600', fontSize: '11px', color: 'var(--text-secondary)', marginTop: '4px' } }, 'Filtros de Alvo'));
    container.appendChild(
      el(
        'div',
        { className: 'grid-2' },
        FILTER_LABELS.map(([key, label]) =>
          el('label', { className: 'checkbox-row', style: { fontSize: '11px' } }, [
            el('input', {
              type: 'checkbox',
              checked: Boolean(cfg[key]),
              onChange: (e) => updateSnap((s) => { s[key] = e.target.checked; }, `Filtro snap: ${label}`),
            }),
            label,
          ])
        )
      )
    );

    // Priority Order
    if (scopeTool === 'global') {
      const order = Array.isArray(cfg.priorityOrder) && cfg.priorityOrder.length > 0
        ? cfg.priorityOrder
        : [...DEFAULT_SNAP_CONFIG.priorityOrder];
      const priBox = el('div', { className: 'studio-card', style: { padding: '8px', display: 'flex', flexDirection: 'column', gap: '4px' } });
      priBox.appendChild(el('div', { style: { fontWeight: '600', fontSize: '11px', marginBottom: '2px' } }, 'Ordem de Prioridade do Snap'));
      order.forEach((cat, idx) => {
        priBox.appendChild(
          el('div', { className: 'studio-row', style: { justifyContent: 'space-between', background: 'var(--bg-surface)', fontSize: '11px' } }, [
            el('span', {}, `${idx + 1}. ${PRIORITY_NAMES[cat] || cat}`),
            el('div', { style: { display: 'flex', gap: '4px' } }, [
              el(
                'button',
                {
                  className: 'studio-btn',
                  style: { padding: '2px 6px', fontSize: '10px' },
                  disabled: idx === 0,
                  onClick: () =>
                    updateSnap((s) => {
                      const arr = [...order];
                      [arr[idx - 1], arr[idx]] = [arr[idx], arr[idx - 1]];
                      s.priorityOrder = arr;
                    }, 'Subir prioridade de snap'),
                },
                '↑'
              ),
              el(
                'button',
                {
                  className: 'studio-btn',
                  style: { padding: '2px 6px', fontSize: '10px' },
                  disabled: idx === order.length - 1,
                  onClick: () =>
                    updateSnap((s) => {
                      const arr = [...order];
                      [arr[idx + 1], arr[idx]] = [arr[idx], arr[idx + 1]];
                      s.priorityOrder = arr;
                    }, 'Descer prioridade de snap'),
                },
                '↓'
              ),
            ]),
          ])
        );
      });
      container.appendChild(priBox);
    }
  }

  renderPanel();
}

