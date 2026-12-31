import { el } from '../core/dom.js';
import { createId } from '../core/id.js';
import { cloneDeep } from '../core/objectManager.js';
import { triggerDownload } from '../export/zipExporter.js';
import {
  createDefaultPattern,
  parsePatternFile,
  PATTERN_CATEGORIES,
  serializePatternFile,
} from './patternEngine.js';
import {
  generateVectorPattern,
  PATTERN_GENERATOR_TYPES,
} from './patternGenerators.js';
import {
  addCustomPatternCategory,
  deleteUserPattern,
  getCustomPatternCategories,
  getLibraryEntriesSync,
  loadUserPatterns,
  recordRecentPattern,
  saveUserPattern,
  toggleFavoritePattern,
} from './patternLibrary.js';
import { renderPatternThumbnailSvg } from './svgPatternRenderer.js';
import { icon } from '../ui/icons.js';
import { bindPanelScrollMemory, preserveScrollDuring } from '../ui/scrollMemory.js';

export function openPatternLibraryModal({
  doc,
  initialTab = 'library',
  hasSelection = false,
  onApplyPattern,
  onEditPattern,
  onCreateFromSelection,
  onNotify = () => {},
}) {
  let tab = initialTab;
  let activeCategory = 'all';
  let searchQuery = '';
  let userPatterns = [];
  let showNewCatInput = false;

  // Generator state
  const genParams = {
    type: 'mandala',
    name: 'Pattern Gerado',
    count: 8,
    size: 120,
    spacing: 0,
    rotation: 0,
    symmetryAxes: 8,
    complexity: 3,
    variation: 30,
    seed: 2026,
    colors: ['#8B5CF6', '#38BDF8', '#EC4899', '#F59E0B'],
  };

  const backdrop = el('div', { className: 'modal-backdrop' });
  const dialog = el('div', { className: 'modal-dialog studio-card pattern-lib-dialog' });
  const tabStrip = el('div', { className: 'tab-strip' });
  const body = el('div', { className: 'pattern-lib-body' });
  let lastBodyScrollKey = `patternLib:${tab}`;
  bindPanelScrollMemory(body, lastBodyScrollKey, { restore: false });

  const close = () => backdrop.remove();
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) close();
  });

  dialog.append(
    el('div', { className: 'modal-header' }, [
      el('div', { style: { display: 'flex', alignItems: 'center', gap: '8px' } }, [
        icon('pattern', 18),
        el('h2', {}, 'Biblioteca e Gerador de Patterns'),
      ]),
      el('button', { className: 'icon-btn', onClick: close }, icon('close', 16)),
    ]),
    tabStrip,
    body
  );
  backdrop.appendChild(dialog);
  document.body.appendChild(backdrop);

  function renderTabs() {
    tabStrip.innerHTML = '';
    [
      ['library', 'Biblioteca de Patterns', 'folder'],
      ['generator', 'Gerador Vetorial (15 Algoritmos)', 'wand'],
    ].forEach(([id, label, ic]) => {
      tabStrip.appendChild(el('button', {
        className: 'tab-btn',
        style: { flex: '1', justifyContent: 'center' },
        'data-active': String(tab === id),
        onClick: () => {
          tab = id;
          renderTabs();
          renderBody();
        },
      }, [icon(ic, 14), label]));
    });
  }

  function renderBody() {
    const prevKey = lastBodyScrollKey;
    const nextKey = `patternLib:${tab}`;
    lastBodyScrollKey = nextKey;
    preserveScrollDuring(body, nextKey, renderBodyContent, prevKey);
  }

  function renderBodyContent() {
    body.innerHTML = '';

    if (tab === 'library') {
      const fileInput = el('input', {
        type: 'file',
        accept: '.ilpat,.json',
        className: 'hidden',
        onChange: async (e) => {
          const file = e.target.files?.[0];
          if (!file) return;
          const txt = await file.text();
          const parsed = parsePatternFile(txt);
          if (!parsed.ok) {
            onNotify(parsed.error);
            return;
          }
          parsed.pattern.id = createId('pat');
          await saveUserPattern(parsed.pattern);
          userPatterns = await loadUserPatterns();
          onNotify(`Pattern "${parsed.pattern.name}" importado com sucesso.`);
          renderBody();
        },
      });

      const searchInp = el('input', {
        type: 'search',
        className: 'studio-input',
        placeholder: 'Buscar pattern por nome, estilo ou algoritmo...',
        value: searchQuery,
        style: { flex: '1', minWidth: '160px' },
        onInput: (e) => {
          searchQuery = e.target.value;
          renderCardsGrid();
        },
      });

      const topActions = el('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' } }, [
        searchInp,
        hasSelection
          ? el('button', {
            className: 'studio-btn',
            onClick: () => {
              close();
              onCreateFromSelection?.();
            },
          }, [icon('plus', 13), 'Criar da Seleção'])
          : null,
        el('button', {
          className: 'studio-btn',
          onClick: () => {
            const blank = createDefaultPattern({ name: 'Pattern Personalizado' });
            close();
            onEditPattern?.(blank);
          },
        }, [icon('filePlus', 13), 'Novo em Branco']),
        el('button', {
          className: 'studio-btn',
          onClick: () => fileInput.click(),
        }, [icon('upload', 13), 'Importar .ilpat']),
        fileInput,
      ].filter(Boolean));

      const catStrip = el('div', { className: 'pattern-cat-strip' });
      const customCats = getCustomPatternCategories();
      const allCats = [
        ...PATTERN_CATEGORIES,
        ...customCats.map((c) => ({ id: `custom:${c}`, label: c })),
      ];
      allCats.forEach((cat) => {
        catStrip.appendChild(el('button', {
          className: 'pattern-cat-btn',
          'data-active': String(activeCategory === cat.id),
          onClick: () => {
            activeCategory = cat.id;
            renderBody();
          },
        }, cat.label));
      });
      catStrip.appendChild(el('button', {
        className: 'pattern-cat-btn',
        onClick: () => {
          showNewCatInput = !showNewCatInput;
          renderBody();
        },
      }, '+ Categoria'));

      let newCatRow = null;
      if (showNewCatInput) {
        const catNameInp = el('input', {
          type: 'text',
          className: 'studio-input',
          placeholder: 'Nome da categoria...',
          style: { maxWidth: '220px' },
        });
        newCatRow = el('div', { style: { display: 'flex', gap: '6px', alignItems: 'center' } }, [
          catNameInp,
          el('button', {
            className: 'studio-btn studio-btn-primary',
            onClick: () => {
              if (catNameInp.value.trim()) {
                addCustomPatternCategory(catNameInp.value.trim());
                activeCategory = `custom:${catNameInp.value.trim()}`;
                showNewCatInput = false;
                renderBody();
              }
            },
          }, 'Criar Categoria'),
        ]);
      }

      const cardsGrid = el('div', { className: 'pattern-cards-grid' });

      function renderCardsGrid() {
        cardsGrid.innerHTML = '';
        const entries = getLibraryEntriesSync(doc, userPatterns, {
          category: activeCategory,
          search: searchQuery,
        });

        if (entries.length === 0) {
          cardsGrid.appendChild(el('div', {
            style: { gridColumn: '1 / -1', padding: '24px', textAlign: 'center', color: 'var(--text-muted)' },
          }, 'Nenhum pattern encontrado para este filtro.'));
          return;
        }

        entries.forEach((entry) => {
          const pat = entry.pattern;
          const thumbWrap = el('div', {
            className: 'pattern-card-thumb',
            title: 'Clique para aplicar à seleção',
            onClick: () => {
              recordRecentPattern(pat.id);
              close();
              onApplyPattern?.(cloneDeep(pat));
            },
          });
          thumbWrap.innerHTML = renderPatternThumbnailSvg(pat, 140);

          const favBtn = el('button', {
            className: 'icon-btn',
            title: entry.favorite ? 'Remover dos favoritos' : 'Favoritar',
            style: { color: entry.favorite ? '#F59E0B' : 'var(--text-muted)' },
            onClick: (e) => {
              e.stopPropagation();
              toggleFavoritePattern(pat.id);
              renderCardsGrid();
            },
          }, icon(entry.favorite ? 'starFilled' : 'star', 13));

          const editBtn = el('button', {
            className: 'icon-btn',
            title: 'Editar Pattern no Estúdio',
            onClick: (e) => {
              e.stopPropagation();
              close();
              onEditPattern?.(cloneDeep(pat));
            },
          }, icon('pen', 13));

          const expBtn = el('button', {
            className: 'icon-btn',
            title: 'Exportar .ilpat',
            onClick: (e) => {
              e.stopPropagation();
              const json = serializePatternFile(pat);
              const blob = new Blob([json], { type: 'application/octet-stream' });
              const slug = (pat.name || 'pattern').toLowerCase().replace(/[^a-z0-9]+/g, '-');
              triggerDownload(blob, `${slug}.ilpat`, 'application/octet-stream');
              onNotify(`Arquivo ${slug}.ilpat exportado.`);
            },
          }, icon('download', 13));

          const delBtn = entry.source === 'user'
            ? el('button', {
              className: 'icon-btn',
              title: 'Excluir da Biblioteca',
              onClick: async (e) => {
                e.stopPropagation();
                await deleteUserPattern(pat.id);
                userPatterns = await loadUserPatterns();
                renderCardsGrid();
              },
            }, icon('trash', 13))
            : null;

          const applyBtn = el('button', {
            className: 'studio-btn studio-btn-primary',
            style: { height: '26px', padding: '0 8px', fontSize: '11px', flex: '1' },
            onClick: () => {
              recordRecentPattern(pat.id);
              close();
              onApplyPattern?.(cloneDeep(pat));
            },
          }, hasSelection ? 'Aplicar' : 'Usar');

          cardsGrid.appendChild(el('div', { className: 'pattern-card' }, [
            thumbWrap,
            el('div', { className: 'pattern-card-meta' }, [
              el('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '4px' } }, [
                el('div', { className: 'pattern-card-title', title: pat.name }, pat.name),
                favBtn,
              ]),
              el('div', { style: { fontSize: '10px', color: 'var(--text-muted)' } }, `${pat.repeat?.mode || pat.type} · ${pat.elements?.length || 0} el.`),
              el('div', { className: 'pattern-card-actions' }, [
                applyBtn,
                editBtn,
                expBtn,
                delBtn,
              ].filter(Boolean)),
            ]),
          ]));
        });
      }

      body.append(topActions, catStrip);
      if (newCatRow) body.appendChild(newCatRow);
      body.appendChild(cardsGrid);
      renderCardsGrid();
      return;
    }

    // Tab: Generator (15 vector algorithms)
    const previewBox = el('div', { className: 'pattern-gen-preview-svg' });
    let generatedPattern = generateVectorPattern(genParams.type, genParams);

    const refreshGeneratorPreview = () => {
      generatedPattern = generateVectorPattern(genParams.type, genParams);
      previewBox.innerHTML = renderPatternThumbnailSvg(generatedPattern, 240);
    };

    const sliderField = (label, key, min, max, step = 1) => {
      const valSpan = el('span', { className: 'font-mono-num', style: { fontSize: '11px', color: 'var(--text-secondary)' } }, String(genParams[key]));
      const range = el('input', {
        type: 'range',
        min: String(min),
        max: String(max),
        step: String(step),
        value: String(genParams[key]),
        style: { width: '100%' },
        onInput: (e) => {
          genParams[key] = Number(e.target.value);
          valSpan.textContent = String(genParams[key]);
          refreshGeneratorPreview();
        },
      });
      return el('div', { style: { display: 'flex', flexDirection: 'column', gap: '4px' } }, [
        el('div', { style: { display: 'flex', justifyContent: 'space-between', fontSize: '11px', fontWeight: '600' } }, [label, valSpan]),
        range,
      ]);
    };

    const typeSel = el('select', {
      className: 'studio-input',
      onChange: (e) => {
        genParams.type = e.target.value;
        const found = PATTERN_GENERATOR_TYPES.find((t) => t.id === genParams.type);
        genParams.name = `Pattern ${found?.label || 'Vetorial'}`;
        genNameInp.value = genParams.name;
        refreshGeneratorPreview();
      },
    }, PATTERN_GENERATOR_TYPES.map((t) => el('option', { value: t.id }, t.label)));
    typeSel.value = genParams.type;

    const genNameInp = el('input', {
      type: 'text',
      className: 'studio-input',
      value: genParams.name,
      onInput: (e) => { genParams.name = e.target.value; },
    });

    const colorPickers = el('div', { style: { display: 'flex', gap: '6px', alignItems: 'center' } },
      genParams.colors.map((c, idx) => el('input', {
        type: 'color',
        value: c,
        style: { width: '34px', height: '30px', border: '1px solid var(--border-strong)', borderRadius: '6px', background: 'transparent', padding: '2px', cursor: 'pointer' },
        onInput: (e) => {
          genParams.colors[idx] = e.target.value;
          refreshGeneratorPreview();
        },
      }))
    );

    const leftCol = el('div', { className: 'pattern-gen-preview-box' }, [
      previewBox,
      el('div', { style: { display: 'flex', flexDirection: 'column', gap: '6px', width: '100%' } }, [
        el('button', {
          className: 'studio-btn studio-btn-primary',
          style: { width: '100%', justifyContent: 'center' },
          onClick: () => {
            recordRecentPattern(generatedPattern.id);
            close();
            onApplyPattern?.(cloneDeep(generatedPattern));
          },
        }, [icon('check', 14), hasSelection ? 'Aplicar à Seleção' : 'Usar no Documento']),
        el('button', {
          className: 'studio-btn',
          style: { width: '100%', justifyContent: 'center' },
          onClick: () => {
            close();
            onEditPattern?.(cloneDeep(generatedPattern));
          },
        }, [icon('pen', 14), 'Converter em Pattern Editável']),
        el('button', {
          className: 'studio-btn',
          style: { width: '100%', justifyContent: 'center' },
          onClick: async () => {
            await saveUserPattern(generatedPattern);
            userPatterns = await loadUserPatterns();
            onNotify(`"${generatedPattern.name}" salvo em Meus Patterns.`);
          },
        }, [icon('save', 14), 'Salvar na Biblioteca']),
      ]),
    ]);

    const rightCol = el('div', { className: 'pattern-section', style: { gap: '10px' } }, [
      el('div', { className: 'pattern-grid-2' }, [
        el('label', { className: 'field-label' }, ['Algoritmo Gerador', typeSel]),
        el('label', { className: 'field-label' }, ['Nome', genNameInp]),
      ]),
      el('div', { className: 'pattern-grid-2' }, [
        sliderField('Quantidade', 'count', 2, 20, 1),
        sliderField('Tamanho Célula', 'size', 48, 260, 4),
        sliderField('Espaçamento', 'spacing', -16, 64, 2),
        sliderField('Rotação (°)', 'rotation', -180, 180, 5),
        sliderField('Eixos de Simetria', 'symmetryAxes', 2, 16, 1),
        sliderField('Complexidade', 'complexity', 1, 6, 1),
        sliderField('Variação %', 'variation', 0, 100, 5),
        el('div', { style: { display: 'flex', flexDirection: 'column', gap: '4px' } }, [
          el('span', { className: 'field-label' }, 'Seed'),
          el('div', { style: { display: 'flex', gap: '6px' } }, [
            el('input', {
              type: 'number',
              className: 'studio-input font-mono-num',
              value: String(genParams.seed),
              onInput: (e) => {
                genParams.seed = Number(e.target.value) || 1;
                refreshGeneratorPreview();
              },
            }),
            el('button', {
              className: 'studio-btn',
              title: 'Nova Seed',
              onClick: () => {
                genParams.seed = Math.floor(Math.random() * 90000) + 1000;
                renderBody();
              },
            }, icon('sparkles', 14)),
          ]),
        ]),
      ]),
      el('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' } }, [
        el('span', { className: 'field-label' }, 'Paleta de Cores Vetoriais'),
        colorPickers,
      ]),
    ]);

    body.appendChild(el('div', { className: 'pattern-gen-layout' }, [leftCol, rightCol]));
    refreshGeneratorPreview();
  }

  loadUserPatterns().then((list) => {
    userPatterns = list;
    renderTabs();
    renderBody();
  });
}
