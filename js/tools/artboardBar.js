import { el } from '../core/dom.js';
import { DIMENSION_PRESETS } from '../document/presets.js';
import { icon } from '../ui/icons.js';

function createCompactNumberField(labelText, value, { min, title, onCommit }) {
  const input = el('input', {
    type: 'number',
    className: 'art-ctx-num font-mono-num',
    value: String(Math.round(Number(value) || 0)),
    title,
    ...(min !== undefined ? { min: String(min) } : {}),
  });
  let committedVal = input.value;
  const commit = () => {
    const raw = input.value.trim();
    if (raw === '' || raw === committedVal) {
      input.value = committedVal;
      return;
    }
    const num = Number(raw);
    if (!Number.isFinite(num)) {
      input.value = committedVal;
      return;
    }
    const finalVal = min !== undefined ? Math.max(min, Math.round(num)) : Math.round(num);
    committedVal = String(finalVal);
    input.value = committedVal;
    onCommit?.(finalVal);
  };
  input.addEventListener('change', commit);
  input.addEventListener('blur', commit);
  input.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') {
      commit();
      input.blur();
    } else if (e.key === 'Escape') {
      input.value = committedVal;
      input.blur();
    }
  });
  return el('label', { className: 'art-ctx-field', title }, [
    el('span', { className: 'art-ctx-lbl' }, labelText),
    input,
  ]);
}

export function buildArtboardContextBar(ctx) {
  const {
    doc,
    activeTool,
    artboardConfig,
    isMobile = false,
    onSelectArtboard,
    onRenameArtboard,
    onMoveArtboard,
    onResizeArtboard,
    onApplyPreset,
    onFlipOrientation,
    onFitToContent,
    onNewArtboard,
    onDuplicateArtboard,
    onDeleteArtboard,
    onArrangeArtboards,
    onZoomArtboard,
    onUpdateConfig,
    onExit,
  } = ctx;

  if (activeTool !== 'artboard' || !doc?.artboards?.length) return null;

  const arts = doc.artboards;
  const activeArt = arts.find((a) => a.id === doc.activeArtboardId) || arts[0];
  const cfg = artboardConfig || {};
  const canDelete = arts.length > 1;
  const touchCls = isMobile ? 'touch-target' : '';

  const bar = el('div', {
    className: isMobile ? 'node-ctx-bar mobile-thumb art-ctx-bar' : 'node-ctx-bar desktop-top art-ctx-bar',
    role: 'toolbar',
    'aria-label': 'Controles da ferramenta Prancheta',
  });

  // Artboard switcher select
  const artSel = el(
    'select',
    {
      className: 'studio-input node-ctx-select art-ctx-select',
      title: 'Selecionar prancheta ativa',
      onChange: (e) => {
        const aid = e.target.value;
        if (aid && aid !== activeArt.id) onSelectArtboard?.(aid);
      },
    },
    arts.map((a, idx) =>
      el(
        'option',
        { value: a.id },
        `${String(idx + 1).padStart(2, '0')} · ${a.name} (${Math.round(a.width)}×${Math.round(a.height)})`
      )
    )
  );
  artSel.value = activeArt.id;
  bar.appendChild(artSel);

  bar.appendChild(
    el(
      'button',
      {
        className: `node-ctx-btn ${touchCls}`,
        title: 'Renomear prancheta ativa (ou clique duplo no rótulo)',
        onClick: () => onRenameArtboard?.(activeArt.id),
      },
      [icon('text', 13), ...(isMobile ? [] : [el('span', {}, 'Nome')])]
    )
  );

  bar.appendChild(el('span', { className: 'node-ctx-sep' }));

  // Geometry inputs
  if (!isMobile) {
    bar.append(
      createCompactNumberField('X', activeArt.x, {
        title: 'Posição horizontal da prancheta (px)',
        onCommit: (x) => onMoveArtboard?.(activeArt.id, x, activeArt.y),
      }),
      createCompactNumberField('Y', activeArt.y, {
        title: 'Posição vertical da prancheta (px)',
        onCommit: (y) => onMoveArtboard?.(activeArt.id, activeArt.x, y),
      })
    );
  }
  bar.append(
    createCompactNumberField('L', activeArt.width, {
      min: 32,
      title: 'Largura da prancheta (px)',
      onCommit: (w) => {
        let h = activeArt.height;
        if (cfg.lockAspectRatio && activeArt.width > 0) {
          h = Math.max(32, Math.round((w * activeArt.height) / activeArt.width));
        }
        onResizeArtboard?.(activeArt.id, { x: activeArt.x, y: activeArt.y, width: w, height: h });
      },
    }),
    el(
      'button',
      {
        className: `node-ctx-btn art-ctx-icon-btn ${touchCls}`,
        'data-active': String(Boolean(cfg.lockAspectRatio)),
        title: cfg.lockAspectRatio ? 'Proporção travada (clique para destravar)' : 'Travar proporção ao redimensionar',
        onClick: () => onUpdateConfig?.({ ...cfg, lockAspectRatio: !cfg.lockAspectRatio }),
      },
      icon(cfg.lockAspectRatio ? 'lock' : 'unlock', 13)
    ),
    createCompactNumberField('A', activeArt.height, {
      min: 32,
      title: 'Altura da prancheta (px)',
      onCommit: (h) => {
        let w = activeArt.width;
        if (cfg.lockAspectRatio && activeArt.height > 0) {
          w = Math.max(32, Math.round((h * activeArt.width) / activeArt.height));
        }
        onResizeArtboard?.(activeArt.id, { x: activeArt.x, y: activeArt.y, width: w, height: h });
      },
    }),
    el(
      'button',
      {
        className: `node-ctx-btn ${touchCls}`,
        title: 'Alternar orientação (Retrato ↔ Paisagem)',
        onClick: () => onFlipOrientation?.(activeArt.id),
      },
      [icon('swap', 13), ...(isMobile ? [] : [el('span', {}, activeArt.width >= activeArt.height ? 'Retrato' : 'Paisagem')])]
    )
  );

  // Preset dropdown grouped by category
  const presetCategories = new Map();
  DIMENSION_PRESETS.forEach((p) => {
    const c = p.category || 'Outros';
    if (!presetCategories.has(c)) presetCategories.set(c, []);
    presetCategories.get(c).push(p);
  });
  const presetSel = el(
    'select',
    {
      className: 'studio-input node-ctx-select art-ctx-preset',
      title: 'Aplicar dimensão predefinida',
      onChange: (e) => {
        const preset = DIMENSION_PRESETS.find((p) => p.id === e.target.value);
        e.target.value = '';
        if (preset) onApplyPreset?.(activeArt.id, preset);
      },
    },
    [
      el('option', { value: '' }, 'Predefinição…'),
      ...Array.from(presetCategories.entries()).map(([catName, items]) =>
        el(
          'optgroup',
          { label: catName },
          items.map((p) => el('option', { value: p.id }, p.label))
        )
      ),
    ]
  );
  presetSel.value = '';
  bar.appendChild(presetSel);

  bar.appendChild(el('span', { className: 'node-ctx-sep' }));

  // Behavior toggles
  bar.append(
    el(
      'button',
      {
        className: `node-ctx-btn ${touchCls}`,
        'data-active': String(cfg.moveObjectsWithArtboard !== false),
        title: 'Mover objetos junto ao arrastar ou reposicionar a prancheta',
        onClick: () => onUpdateConfig?.({ ...cfg, moveObjectsWithArtboard: cfg.moveObjectsWithArtboard === false }),
      },
      [icon('group', 13), el('span', {}, isMobile ? 'Mover' : 'Mover Objetos')]
    ),
    el(
      'button',
      {
        className: `node-ctx-btn ${touchCls}`,
        'data-active': String(Boolean(cfg.scaleObjectsOnResize)),
        title: 'Escalar objetos proporcionalmente ao redimensionar a prancheta',
        onClick: () => onUpdateConfig?.({ ...cfg, scaleObjectsOnResize: !cfg.scaleObjectsOnResize }),
      },
      [icon('sliders', 13), el('span', {}, isMobile ? 'Escalar' : 'Escalar Conteúdo')]
    )
  );

  bar.appendChild(el('span', { className: 'node-ctx-sep' }));

  // Quick actions
  bar.append(
    el(
      'button',
      {
        className: `node-ctx-btn ${touchCls}`,
        title: 'Ajustar tamanho da prancheta ao conteúdo visível',
        onClick: () => onFitToContent?.(activeArt.id),
      },
      [icon('focus', 13), el('span', {}, isMobile ? 'Ajustar' : 'Ajustar ao Conteúdo')]
    ),
    el(
      'button',
      {
        className: `node-ctx-btn ${touchCls}`,
        title: 'Centralizar e ajustar prancheta na tela (Ctrl+0)',
        onClick: () => onZoomArtboard?.(activeArt.id),
      },
      [icon('zoom', 13), ...(isMobile ? [] : [el('span', {}, 'Focar')])]
    ),
    el(
      'button',
      {
        className: `node-ctx-btn primary ${touchCls}`,
        title: 'Criar nova prancheta ao lado',
        onClick: () => onNewArtboard?.(),
      },
      [icon('plus', 13), el('span', {}, 'Nova')]
    ),
    el(
      'button',
      {
        className: `node-ctx-btn ${touchCls}`,
        title: 'Duplicar prancheta ativa (ou Alt + arrastar no canvas)',
        onClick: () => onDuplicateArtboard?.(activeArt.id),
      },
      [icon('copy', 13), ...(isMobile ? [] : [el('span', {}, 'Duplicar')])]
    )
  );

  if (arts.length > 1) {
    bar.appendChild(
      el(
        'button',
        {
          className: `node-ctx-btn ${touchCls}`,
          title: 'Organizar todas as pranchetas em linha ou grade',
          onClick: () => onArrangeArtboards?.('row'),
        },
        [icon('layoutTemplate', 13), ...(isMobile ? [] : [el('span', {}, 'Organizar')])]
      )
    );
  }

  bar.appendChild(
    el(
      'button',
      {
        className: `node-ctx-btn danger ${touchCls}`,
        disabled: !canDelete,
        title: canDelete ? 'Excluir prancheta ativa (Delete)' : 'O documento precisa de pelo menos uma prancheta',
        onClick: () => onDeleteArtboard?.(activeArt.id),
      },
      icon('trash', 13)
    )
  );

  if (!isMobile && onExit) {
    bar.appendChild(
      el(
        'button',
        {
          className: 'node-ctx-btn',
          style: { marginLeft: 'auto' },
          title: 'Voltar para a ferramenta Seleção (Esc / V)',
          onClick: () => onExit(),
        },
        [icon('select', 13), el('span', {}, 'Concluir')]
      )
    );
  }

  return bar;
}
