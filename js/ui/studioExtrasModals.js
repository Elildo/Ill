import { el } from '../core/dom.js';
import {
  COLOR_HARMONY_RULES,
  computeHarmonyWheelPoints,
  generateColorHarmony,
} from '../color/colorHarmonyEngine.js';
import { renderContinuousWheelBuffer } from '../color/chromaticWheel.js';
import {
  addGraphicStyleFromObject,
  deleteGraphicStyle,
  loadGraphicStyles,
  renameGraphicStyle,
} from '../style/graphicStylesEngine.js';
import {
  ANNOTATION_COLORS,
  createAnnotation,
  deleteAnnotation,
  loadAnnotations,
  toggleAnnotationResolved,
} from '../collab/annotationEngine.js';
import { icon } from './icons.js';

function createModalShell(title, subtitle, onClose) {
  const backdrop = el('div', {
    className: 'modal-backdrop',
    style: {
      position: 'fixed',
      inset: '0',
      background: 'rgba(6, 10, 18, 0.62)',
      backdropFilter: 'blur(6px)',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      padding: '16px',
      zIndex: '200',
    },
    onClick: (e) => {
      if (e.target === backdrop) close();
    },
  });

  const dialog = el('div', {
    className: 'modal-dialog',
    style: {
      width: 'min(520px, 100%)',
      maxHeight: '86vh',
      display: 'flex',
      flexDirection: 'column',
      borderRadius: '16px',
      overflow: 'hidden',
      background: 'var(--bg-surface, #161822)',
      border: '1px solid var(--border-strong, rgba(255,255,255,0.14))',
      boxShadow: '0 22px 60px rgba(0, 0, 0, 0.5)',
    },
    onPointerDown: (e) => e.stopPropagation(),
  });

  const header = el('div', {
    style: {
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      padding: '14px 16px',
      borderBottom: '1px solid var(--border-subtle, rgba(255,255,255,0.08))',
      gap: '10px',
    },
  }, [
    el('div', {}, [
      el('h3', { style: { margin: '0', fontSize: '15px', fontWeight: '700' } }, title),
      subtitle ? el('div', { style: { fontSize: '11.5px', color: 'var(--text-secondary)', marginTop: '2px' } }, subtitle) : null,
    ].filter(Boolean)),
    el('button', {
      className: 'node-ctx-btn',
      title: 'Fechar',
      onClick: () => close(),
    }, [icon('close', 16)]),
  ]);

  const body = el('div', {
    style: {
      padding: '14px 16px',
      overflowY: 'auto',
      display: 'flex',
      flexDirection: 'column',
      gap: '12px',
    },
  });

  dialog.append(header, body);
  backdrop.appendChild(dialog);
  document.body.appendChild(backdrop);

  const onKey = (e) => {
    if (e.key === 'Escape') close();
  };
  window.addEventListener('keydown', onKey);

  function close() {
    window.removeEventListener('keydown', onKey);
    backdrop.remove();
    onClose?.();
  }

  return { body, close };
}

// --- 13. Color Harmony Modal (reuses chromaticWheel.js) ---

export function openColorHarmonyModal({ initialHex = '#7C6EF7', onApplyColor, onNotify } = {}) {
  let baseHex = initialHex || '#7C6EF7';
  let ruleId = 'triadic';
  const { body, close } = createModalShell(
    'Harmonia Cromática',
    'Gere paletas harmônicas a partir da roda cromática (independente do tema da interface).',
    null
  );

  const canvasWrap = el('div', { style: { position: 'relative', width: '176px', height: '176px', margin: '0 auto' } });
  const wheelCanvas = el('canvas', {
    width: '176',
    height: '176',
    style: { width: '176px', height: '176px', borderRadius: '999px', display: 'block' },
  });
  const dotsLayer = el('div', { style: { position: 'absolute', inset: '0', pointerEvents: 'none' } });
  canvasWrap.append(wheelCanvas, dotsLayer);
  try {
    renderContinuousWheelBuffer(wheelCanvas, 176, 100);
  } catch {
    // Headless fallback
  }

  const ruleSel = el(
    'select',
    {
      className: 'studio-input',
      style: { flex: '1' },
      onChange: (e) => {
        ruleId = e.target.value;
        renderPalette();
      },
    },
    COLOR_HARMONY_RULES.map((r) => el('option', { value: r.id }, r.label))
  );
  ruleSel.value = ruleId;

  const baseInput = el('input', {
    type: 'color',
    value: /^#[0-9a-fA-F]{6}$/.test(baseHex) ? baseHex : '#7C6EF7',
    style: { width: '42px', height: '34px', padding: '0', border: '1px solid var(--border-strong)', borderRadius: '8px', background: 'transparent', cursor: 'pointer' },
    onInput: (e) => {
      baseHex = e.target.value;
      renderPalette();
    },
  });

  const swatchesHost = el('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(110px, 1fr))', gap: '8px' } });

  function renderPalette() {
    const harmony = generateColorHarmony(baseHex, ruleId);
    const pts = computeHarmonyWheelPoints(harmony);
    dotsLayer.innerHTML = '';
    pts.forEach((p, idx) => {
      dotsLayer.appendChild(el('div', {
        style: {
          position: 'absolute',
          left: `${88 + p.nx * 74 - (idx === 0 ? 8 : 6)}px`,
          top: `${88 + p.ny * 74 - (idx === 0 ? 8 : 6)}px`,
          width: idx === 0 ? '16px' : '12px',
          height: idx === 0 ? '16px' : '12px',
          borderRadius: '999px',
          background: p.hex,
          border: '2px solid #FFFFFF',
          boxShadow: '0 2px 6px rgba(0,0,0,0.45)',
        },
      }));
    });

    swatchesHost.innerHTML = '';
    harmony.colors.forEach((c) => {
      swatchesHost.appendChild(el('div', {
        style: {
          borderRadius: '10px',
          overflow: 'hidden',
          border: '1px solid var(--border-subtle)',
          background: 'var(--bg-input)',
          display: 'flex',
          flexDirection: 'column',
        },
      }, [
        el('div', {
          style: { height: '54px', background: c.hex, cursor: 'pointer' },
          title: `Aplicar ${c.hex} ao objeto selecionado`,
          onClick: () => {
            onApplyColor?.(c.hex);
            onNotify?.(`Cor ${c.hex} aplicada.`, 'success');
          },
        }),
        el('div', { style: { padding: '6px 8px', fontSize: '10.5px', display: 'flex', flexDirection: 'column', gap: '2px' } }, [
          el('strong', { className: 'font-mono-num' }, c.hex.toUpperCase()),
          el('span', { style: { color: 'var(--text-secondary)' } }, `${c.role} · W:${c.contrastWhite} B:${c.contrastBlack}`),
          el('button', {
            className: 'node-ctx-btn',
            style: { marginTop: '4px', fontSize: '10px', padding: '3px 6px' },
            onClick: () => {
              onApplyColor?.(c.hex);
              onNotify?.(`Cor ${c.hex} aplicada.`, 'success');
            },
          }, 'Aplicar cor'),
        ]),
      ]));
    });
  }

  body.append(
    el('div', { style: { display: 'flex', alignItems: 'center', gap: '10px' } }, [
      baseInput,
      ruleSel,
      el('button', {
        className: 'node-ctx-btn',
        onClick: () => {
          const harmony = generateColorHarmony(baseHex, ruleId);
          navigator.clipboard?.writeText(harmony.colors.map((c) => c.hex).join(', ')).catch(() => {});
          onNotify?.('Paleta copiada para a área de transferência!', 'info');
        },
      }, 'Copiar'),
    ]),
    canvasWrap,
    swatchesHost,
    el('div', { style: { display: 'flex', justifyContent: 'flex-end' } }, [
      el('button', { className: 'node-ctx-btn', onClick: close }, 'Fechar'),
    ])
  );
  renderPalette();
}

// --- 14. Graphic Styles Modal ---

export function openGraphicStylesModal({ getDoc, getSelectedIds, onApplyStyle, onNotify } = {}) {
  const { body, close } = createModalShell(
    'Estilos Gráficos',
    'Salve preenchimento + contorno + efeitos de um objeto e reaplique em 1 clique.',
    null
  );

  const nameInput = el('input', {
    type: 'text',
    className: 'studio-input',
    placeholder: 'Nome do novo estilo (ex.: Cartão Neon)',
    style: { flex: '1' },
  });

  const gridHost = el('div', {
    style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(136px, 1fr))', gap: '10px' },
  });
  let renamingStyleId = null;

  function renderPreviewBg(style) {
    const f = style.fill;
    if (!f || f.type === 'none') return 'transparent';
    if (f.type === 'solid') return f.color || '#7C6EF7';
    if (Array.isArray(f.gradientStops) && f.gradientStops.length >= 2) {
      const ang = f.gradientAngle ?? 135;
      const stops = f.gradientStops.map((s) => `${s.color} ${Math.round((s.offset ?? 0) * 100)}%`).join(', ');
      return `linear-gradient(${ang}deg, ${stops})`;
    }
    return f.color || '#7C6EF7';
  }

  function renderList() {
    const styles = loadGraphicStyles();
    gridHost.innerHTML = '';
    styles.forEach((st) => {
      const borderWidth = Math.min(4, Number(st.stroke?.width || 0));
      const shadowEff = (st.effects || []).find((e) => e.type === 'dropShadow' && e.enabled !== false);
      const boxShadow = shadowEff
        ? `${shadowEff.offsetX || 0}px ${shadowEff.offsetY || 4}px ${shadowEff.blur || 0}px ${shadowEff.color || '#000'}`
        : 'none';

      gridHost.appendChild(el('div', {
        style: {
          borderRadius: '10px',
          border: '1px solid var(--border-subtle)',
          background: 'var(--bg-input)',
          padding: '8px',
          display: 'flex',
          flexDirection: 'column',
          gap: '7px',
        },
      }, [
        el('div', {
          style: {
            height: '52px',
            borderRadius: '8px',
            background: renderPreviewBg(st),
            border: borderWidth > 0 ? `${borderWidth}px solid ${st.stroke?.color || '#fff'}` : '1px dashed var(--border-subtle)',
            boxShadow,
            cursor: 'pointer',
          },
          title: 'Clique para aplicar ao(s) objeto(s) selecionado(s)',
          onClick: () => {
            const ids = getSelectedIds?.() || [];
            if (ids.length === 0) {
              onNotify?.('Selecione pelo menos 1 objeto para aplicar o estilo.', 'warning');
              return;
            }
            onApplyStyle?.(st);
            onNotify?.(`Estilo "${st.name}" aplicado.`, 'success');
          },
        }),
        el('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '4px' } }, [
          ...(renamingStyleId === st.id
            ? [
                (() => {
                  const inp = el('input', {
                    type: 'text',
                    className: 'studio-input',
                    value: st.name,
                    style: { height: '24px', fontSize: '11px', padding: '0 6px', flex: '1', minWidth: '0' },
                    'aria-label': 'Novo nome do estilo',
                  });
                  const commit = () => {
                    const nextName = inp.value.trim();
                    renamingStyleId = null;
                    if (nextName && nextName !== st.name) {
                      renameGraphicStyle(st.id, nextName);
                    }
                    renderList();
                  };
                  inp.addEventListener('keydown', (e) => {
                    if (e.key === 'Enter') { e.preventDefault(); commit(); }
                    else if (e.key === 'Escape') { e.preventDefault(); renamingStyleId = null; renderList(); }
                  });
                  setTimeout(() => { inp.focus(); inp.select(); }, 0);
                  return el('div', { style: { display: 'flex', alignItems: 'center', gap: '3px', width: '100%' } }, [
                    inp,
                    el('button', { className: 'node-ctx-btn', style: { padding: '2px 5px', fontSize: '10px' }, title: 'Salvar nome', onClick: commit }, [icon('check', 11)]),
                    el('button', { className: 'node-ctx-btn', style: { padding: '2px 5px', fontSize: '10px' }, title: 'Cancelar', onClick: () => { renamingStyleId = null; renderList(); } }, [icon('close', 11)]),
                  ]);
                })(),
              ]
            : [
                el('span', { style: { fontSize: '11.5px', fontWeight: '600', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, st.name),
                ...(!st.builtIn
                  ? [
                      el('button', {
                        className: 'node-ctx-btn',
                        style: { padding: '2px 5px', fontSize: '10px' },
                        title: 'Renomear',
                        onClick: () => {
                          renamingStyleId = st.id;
                          renderList();
                        },
                      }, '✎'),
                      el('button', {
                        className: 'node-ctx-btn',
                        style: { padding: '2px 5px', fontSize: '10px' },
                        title: 'Excluir',
                        onClick: () => {
                          deleteGraphicStyle(st.id);
                          renderList();
                        },
                      }, [icon('trash', 11)]),
                    ]
                  : [el('span', { style: { fontSize: '9.5px', opacity: '0.6' } }, 'Padrão')]),
              ]),
        ]),
      ]));
    });
  }

  body.append(
    el('div', { style: { display: 'flex', gap: '6px' } }, [
      nameInput,
      el('button', {
        className: 'node-ctx-btn',
        'data-active': 'true',
        onClick: () => {
          const doc = getDoc?.();
          const ids = getSelectedIds?.() || [];
          const obj = ids.length > 0 ? doc?.objects?.[ids[0]] : null;
          if (!obj) {
            onNotify?.('Selecione um objeto no canvas para capturar o estilo.', 'warning');
            return;
          }
          const res = addGraphicStyleFromObject(obj, nameInput.value || obj.name || 'Estilo salvo');
          if (res.ok) {
            nameInput.value = '';
            renderList();
            onNotify?.(`Estilo "${res.style.name}" salvo na biblioteca!`, 'success');
          }
        },
      }, [icon('plus', 13), el('span', {}, 'Salvar')]),
    ]),
    gridHost,
    el('div', { style: { display: 'flex', justifyContent: 'flex-end' } }, [
      el('button', { className: 'node-ctx-btn', onClick: close }, 'Fechar'),
    ])
  );
  renderList();
}

// --- 15. Collaborative Annotations / Notes Modal ---

export function openAnnotationsModal({
  getDoc,
  getSelectedIds,
  showAnnotations = true,
  onToggleVisibility,
  onChanged,
  onNotify,
} = {}) {
  const doc = getDoc?.();
  const docId = doc?.id || 'default';
  let chosenColor = ANNOTATION_COLORS[0];
  let visible = Boolean(showAnnotations);

  const { body, close } = createModalShell(
    'Comentários / Notas do Canvas',
    'Notas colaborativas anexadas ao objeto/posição (não são exportadas no SVG final).',
    null
  );

  const noteInput = el('textarea', {
    className: 'studio-input',
    rows: '2',
    placeholder: 'Escreva uma nota ou feedback para este objeto...',
    style: { width: '100%', resize: 'vertical', fontSize: '12px' },
  });

  const visBtn = el('button', {
    className: 'node-ctx-btn',
    'data-active': String(visible),
    onClick: () => {
      visible = !visible;
      visBtn.dataset.active = String(visible);
      visBtn.textContent = visible ? 'Marcadores: Visíveis' : 'Marcadores: Ocultos';
      onToggleVisibility?.(visible);
    },
  }, visible ? 'Marcadores: Visíveis' : 'Marcadores: Ocultos');

  const colorRow = el('div', { style: { display: 'flex', gap: '6px', alignItems: 'center' } });
  const paintColors = () => {
    colorRow.innerHTML = '';
    ANNOTATION_COLORS.forEach((hex) => {
      colorRow.appendChild(el('button', {
        style: {
          width: '22px',
          height: '22px',
          borderRadius: '999px',
          background: hex,
          border: chosenColor === hex ? '2px solid #FFFFFF' : '1px solid transparent',
          cursor: 'pointer',
        },
        onClick: () => {
          chosenColor = hex;
          paintColors();
        },
      }));
    });
  };
  paintColors();

  const listHost = el('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px' } });

  function renderNotes() {
    const notes = loadAnnotations(docId);
    listHost.innerHTML = '';
    if (notes.length === 0) {
      listHost.appendChild(el('div', { style: { fontSize: '12px', color: 'var(--text-secondary)', textAlign: 'center', padding: '16px 8px' } }, 'Nenhuma nota ainda. Selecione um objeto ou escreva acima para adicionar.'));
      return;
    }
    const curDoc = getDoc?.();
    notes.forEach((n) => {
      const targetName = n.objectId && curDoc?.objects?.[n.objectId]?.name
        ? curDoc.objects[n.objectId].name
        : 'Posição livre';
      listHost.appendChild(el('div', {
        style: {
          borderRadius: '10px',
          border: `1px solid ${n.color}55`,
          borderLeft: `4px solid ${n.color}`,
          background: 'var(--bg-input)',
          padding: '8px 10px',
          opacity: n.resolved ? '0.62' : '1',
          display: 'flex',
          flexDirection: 'column',
          gap: '4px',
        },
      }, [
        el('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '10.5px', color: 'var(--text-secondary)' } }, [
          el('span', {}, `${n.author} · ${targetName}`),
          el('span', {}, new Date(n.createdAt).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })),
        ]),
        el('div', { style: { fontSize: '12px', textDecoration: n.resolved ? 'line-through' : 'none' } }, n.text),
        el('div', { style: { display: 'flex', gap: '6px', marginTop: '4px' } }, [
          el('button', {
            className: 'node-ctx-btn',
            style: { fontSize: '10.5px', padding: '2px 7px' },
            onClick: () => {
              toggleAnnotationResolved(docId, n.id);
              renderNotes();
              onChanged?.();
            },
          }, n.resolved ? 'Reabrir' : 'Resolver'),
          el('button', {
            className: 'node-ctx-btn',
            style: { fontSize: '10.5px', padding: '2px 7px' },
            onClick: () => {
              deleteAnnotation(docId, n.id);
              renderNotes();
              onChanged?.();
            },
          }, [icon('trash', 11), el('span', {}, 'Excluir')]),
        ]),
      ]));
    });
  }

  body.append(
    el('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' } }, [
      colorRow,
      visBtn,
    ]),
    noteInput,
    el('div', { style: { display: 'flex', justifyContent: 'flex-end' } }, [
      el('button', {
        className: 'node-ctx-btn',
        'data-active': 'true',
        onClick: () => {
          const curDoc = getDoc?.();
          const selIds = getSelectedIds?.() || [];
          const obj = selIds.length > 0 ? curDoc?.objects?.[selIds[0]] : null;
          const art = curDoc?.artboards?.find((a) => a.id === curDoc.activeArtboardId) || curDoc?.artboards?.[0];
          const x = obj?.transform ? obj.transform.x + obj.transform.width : (art ? art.x + art.width * 0.5 : 200);
          const y = obj?.transform ? obj.transform.y : (art ? art.y + art.height * 0.5 : 200);
          const res = createAnnotation(docId, {
            x,
            y,
            objectId: obj?.id || null,
            text: noteInput.value,
            color: chosenColor,
          });
          if (!res.ok) {
            onNotify?.('Escreva o texto da nota antes de salvar.', 'warning');
            return;
          }
          noteInput.value = '';
          renderNotes();
          onChanged?.();
          onNotify?.('Nota adicionada ao canvas.', 'success');
        },
      }, [icon('plus', 13), el('span', {}, 'Adicionar Nota')]),
    ]),
    listHost
  );
  renderNotes();
}

// --- 16. Named Versions Modal ---

export function openNamedVersionsModal({ historyManager, getDoc, onRestoreDoc, onNotify } = {}) {
  const doc = getDoc?.();
  const docId = doc?.id || 'default';
  const { body, close } = createModalShell(
    'Versões Salvas (Pontos de Restauração)',
    'Salve pontos nomeados sem interferir na pilha normal de Desfazer/Refazer.',
    null
  );

  const verInput = el('input', {
    type: 'text',
    className: 'studio-input',
    placeholder: 'Nome da versão (ex.: Logo v2 aprovada)',
    style: { flex: '1' },
  });

  const listHost = el('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px' } });
  let renamingVersionId = null;

  function renderVersions() {
    const versions = historyManager?.listVersions?.(docId) || [];
    listHost.innerHTML = '';
    if (versions.length === 0) {
      listHost.appendChild(el('div', { style: { fontSize: '12px', color: 'var(--text-secondary)', textAlign: 'center', padding: '16px 8px' } }, 'Nenhuma versão nomeada salva ainda.'));
      return;
    }
    versions.forEach((v) => {
      listHost.appendChild(el('div', {
        style: {
          borderRadius: '10px',
          border: '1px solid var(--border-subtle)',
          background: 'var(--bg-input)',
          padding: '9px 11px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '8px',
        },
      }, [
        el('div', { style: { minWidth: '0', flex: '1' } }, [
          ...(renamingVersionId === v.id
            ? [
                (() => {
                  const inp = el('input', {
                    type: 'text',
                    className: 'studio-input',
                    value: v.name,
                    style: { height: '26px', fontSize: '12px', padding: '0 8px', width: '100%' },
                    'aria-label': 'Novo nome da versão',
                  });
                  const commit = () => {
                    const nextName = inp.value.trim();
                    renamingVersionId = null;
                    if (nextName && nextName !== v.name) {
                      historyManager.renameVersion(docId, v.id, nextName);
                    }
                    renderVersions();
                  };
                  inp.addEventListener('keydown', (e) => {
                    if (e.key === 'Enter') { e.preventDefault(); commit(); }
                    else if (e.key === 'Escape') { e.preventDefault(); renamingVersionId = null; renderVersions(); }
                  });
                  setTimeout(() => { inp.focus(); inp.select(); }, 0);
                  return el('div', { style: { display: 'flex', alignItems: 'center', gap: '4px' } }, [
                    inp,
                    el('button', { className: 'node-ctx-btn', style: { fontSize: '11px', padding: '3px 6px' }, title: 'Salvar nome', onClick: commit }, [icon('check', 12)]),
                    el('button', { className: 'node-ctx-btn', style: { fontSize: '11px', padding: '3px 6px' }, title: 'Cancelar', onClick: () => { renamingVersionId = null; renderVersions(); } }, [icon('close', 12)]),
                  ]);
                })(),
              ]
            : [
                el('div', { style: { fontSize: '12.5px', fontWeight: '600', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, `${v.name}${v.kind === 'auto' ? ' (auto)' : ''}`),
              ]),
          el('div', { style: { fontSize: '10.5px', color: 'var(--text-secondary)' } }, new Date(v.timestamp).toLocaleString('pt-BR')),
        ]),
        el('div', { style: { display: 'flex', gap: '4px', flexShrink: '0' } }, [
          el('button', {
            className: 'node-ctx-btn',
            'data-active': 'true',
            style: { fontSize: '11px', padding: '3px 8px' },
            onClick: () => {
              const res = historyManager.restoreVersion(docId, v.id);
              if (res?.doc) {
                onRestoreDoc?.(res.doc, v.name);
                onNotify?.(`Versão "${v.name}" restaurada.`, 'success');
                close();
              }
            },
          }, 'Restaurar'),
          el('button', {
            className: 'node-ctx-btn',
            style: { fontSize: '11px', padding: '3px 6px' },
            title: 'Renomear',
            onClick: () => {
              renamingVersionId = v.id;
              renderVersions();
            },
          }, '✎'),
          el('button', {
            className: 'node-ctx-btn',
            style: { fontSize: '11px', padding: '3px 6px' },
            title: 'Excluir versão',
            onClick: () => {
              historyManager.deleteVersion(docId, v.id);
              renderVersions();
            },
          }, [icon('trash', 12)]),
        ]),
      ]));
    });
  }

  body.append(
    el('div', { style: { display: 'flex', gap: '6px' } }, [
      verInput,
      el('button', {
        className: 'node-ctx-btn',
        'data-active': 'true',
        onClick: () => {
          const curDoc = getDoc?.();
          const res = historyManager?.saveVersion?.(curDoc, verInput.value, 'manual');
          if (res?.ok) {
            verInput.value = '';
            renderVersions();
            onNotify?.(`Versão "${res.version.name}" salva!`, 'success');
          } else {
            onNotify?.('Não foi possível salvar a versão (armazenamento cheio?).', 'warning');
          }
        },
      }, [icon('plus', 13), el('span', {}, 'Marcar Versão')]),
    ]),
    listHost,
    el('div', { style: { display: 'flex', justifyContent: 'flex-end' } }, [
      el('button', { className: 'node-ctx-btn', onClick: close }, 'Fechar'),
    ])
  );
  renderVersions();
}
