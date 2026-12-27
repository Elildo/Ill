import { el } from '../core/dom.js';
import { cloneDeep, createDefaultFill, createDefaultStroke, createShapeObject } from '../core/objectManager.js';
import { createDefaultPattern } from '../pattern/patternEngine.js';
import { icon } from '../ui/icons.js';

/**
 * Contextual Live Pattern Bar — lets users draw/update a tiling pattern directly
 * on selected target object(s) in real time without opening the full Pattern Editor modal.
 */
export function buildLivePatternContextBar(ctx) {
  const {
    activeTool,
    patternState,
    hasTarget = false,
    isMobile = false,
    onUpdatePattern,
    onStampPreset,
    onExit,
  } = ctx;

  if (activeTool !== 'livePattern') return null;

  const st = {
    tileSize: 48,
    scale: 1,
    rotation: 0,
    spacing: 0,
    dotColor: '#A78BFA',
    bgColor: '#1E2438',
    shape: 'dots',
    ...(patternState || {}),
  };

  const bar = el('div', {
    className: isMobile ? 'node-ctx-bar mobile-thumb' : 'node-ctx-bar desktop-top',
  });

  const shapeSel = el('select', {
    className: 'studio-input node-ctx-select',
    title: 'Motivo do azulejo ao vivo',
    onChange: (e) => onStampPreset?.(e.target.value),
  }, [
    el('option', { value: 'dots' }, 'Bolinhas'),
    el('option', { value: 'grid' }, 'Grade'),
    el('option', { value: 'stripes' }, 'Listras'),
    el('option', { value: 'checker' }, 'Xadrez'),
  ]);
  shapeSel.value = st.shape;
  bar.appendChild(shapeSel);

  const colorInp = el('input', {
    type: 'color',
    value: st.dotColor,
    title: 'Cor do motivo',
    style: {
      width: isMobile ? '44px' : '26px',
      height: isMobile ? '44px' : '24px',
      padding: '0',
      border: '1px solid var(--border-strong)',
      borderRadius: '6px',
      cursor: 'pointer',
      flexShrink: '0',
    },
    onInput: (e) => onUpdatePattern?.({ dotColor: e.target.value }),
  });
  bar.appendChild(colorInp);

  const scaleLbl = el('span', { className: 'font-mono-num', style: { fontSize: '11px' } }, `${Math.round(st.scale * 100)}%`);
  const scaleInp = el('input', {
    type: 'range',
    min: '0.3',
    max: '3',
    step: '0.1',
    value: String(st.scale),
    title: 'Escala do azulejo em tempo real',
    style: { width: isMobile ? '64px' : '82px' },
    onInput: (e) => {
      const v = Number(e.target.value);
      scaleLbl.textContent = `${Math.round(v * 100)}%`;
      onUpdatePattern?.({ scale: v });
    },
  });
  bar.append(scaleInp, scaleLbl);

  const rotLbl = el('span', { className: 'font-mono-num', style: { fontSize: '11px' } }, `${Math.round(st.rotation)}°`);
  const rotInp = el('input', {
    type: 'range',
    min: '0',
    max: '180',
    step: '5',
    value: String(st.rotation),
    title: 'Rotação do azulejo',
    style: { width: isMobile ? '58px' : '74px' },
    onInput: (e) => {
      const v = Number(e.target.value);
      rotLbl.textContent = `${Math.round(v)}°`;
      onUpdatePattern?.({ rotation: v });
    },
  });
  bar.append(rotInp, rotLbl);

  if (!hasTarget) {
    bar.appendChild(el('span', { className: 'knife-status-badge' }, 'Selecione uma forma'));
  }

  bar.appendChild(
    el('button', {
      className: `node-ctx-btn ${isMobile ? 'touch-target' : ''}`,
      title: 'Fechar Live Pattern (Esc)',
      onClick: () => onExit?.(),
    }, [icon('close', 14)])
  );

  return bar;
}

function buildLivePatternTileElements(shape, tileSize, dotColor) {
  const s = tileSize;
  const elements = [];
  if (shape === 'dots') {
    const d = s * 0.44;
    const dot = createShapeObject('circle', 'pat_art', 'pat_lyr', (s - d) / 2, (s - d) / 2, d, d, 'Ponto');
    dot.fill = createDefaultFill(dotColor, 'solid');
    dot.stroke = createDefaultStroke(dotColor, 0);
    elements.push(dot);
  } else if (shape === 'grid') {
    const lineH = createShapeObject('rect', 'pat_art', 'pat_lyr', 0, 0, s, Math.max(2, s * 0.08), 'Linha H');
    lineH.fill = createDefaultFill(dotColor, 'solid');
    lineH.stroke = createDefaultStroke(dotColor, 0);
    const lineV = createShapeObject('rect', 'pat_art', 'pat_lyr', 0, 0, Math.max(2, s * 0.08), s, 'Linha V');
    lineV.fill = createDefaultFill(dotColor, 'solid');
    lineV.stroke = createDefaultStroke(dotColor, 0);
    elements.push(lineH, lineV);
  } else if (shape === 'stripes') {
    const bar = createShapeObject('rect', 'pat_art', 'pat_lyr', 0, 0, s * 0.45, s, 'Listra');
    bar.fill = createDefaultFill(dotColor, 'solid');
    bar.stroke = createDefaultStroke(dotColor, 0);
    elements.push(bar);
  } else {
    // checker
    const h = s / 2;
    const q1 = createShapeObject('rect', 'pat_art', 'pat_lyr', 0, 0, h, h, 'Xadrez 1');
    q1.fill = createDefaultFill(dotColor, 'solid');
    q1.stroke = createDefaultStroke(dotColor, 0);
    const q2 = createShapeObject('rect', 'pat_art', 'pat_lyr', h, h, h, h, 'Xadrez 2');
    q2.fill = createDefaultFill(dotColor, 'solid');
    q2.stroke = createDefaultStroke(dotColor, 0);
    elements.push(q1, q2);
  }
  return elements;
}

/**
 * Helper connecting live pattern settings directly to patternEngine.js objects inside doc.
 */
export function applyLivePatternToSelection(doc, selectedIds, settings = {}) {
  const nextDoc = cloneDeep(doc);
  const scale = Number(settings.scale) || 1;
  const rotation = Number(settings.rotation) || 0;
  const spacing = Number(settings.spacing) || 0;
  const tileSize = Math.max(12, Math.round(Number(settings.tileSize) || 48));
  const dotColor = settings.dotColor || '#A78BFA';
  const bgColor = settings.bgColor || '#1E2438';
  const shape = settings.shape || 'dots';

  if (!nextDoc.patterns) nextDoc.patterns = {};
  const patId = settings.patternId || 'live_pattern_active';
  const basePat = createDefaultPattern({
    id: patId,
    name: `Live Pattern (${shape})`,
    type: 'grid',
    skipDefaultElement: true,
    tile: {
      width: tileSize,
      height: tileSize,
      background: bgColor,
    },
    elements: buildLivePatternTileElements(shape, tileSize, dotColor),
  });
  basePat.repeat.spacingX = spacing;
  basePat.repeat.spacingY = spacing;
  basePat.liveShape = shape;
  basePat.liveColor = dotColor;
  nextDoc.patterns[patId] = basePat;

  (selectedIds || []).forEach((id) => {
    const obj = nextDoc.objects[id];
    if (!obj || (obj.kind !== 'shape' && obj.kind !== 'path')) return;
    obj.fill = {
      ...(obj.fill || {}),
      type: 'pattern',
      patternId: patId,
      patternSnapshot: cloneDeep(basePat),
      patternType: shape,
      patternScale: Math.max(8, Math.round(tileSize * scale)),
      patternColor: dotColor,
      patternBg: bgColor,
      patternRotation: rotation,
      patternInstance: {
        scaleX: scale,
        scaleY: scale,
        rotation,
        offsetX: 0,
        offsetY: 0,
        skewX: 0,
        skewY: 0,
        originX: 0.5,
        originY: 0.5,
        opacity: 1,
        snapToTile: false,
        linked: true,
      },
      opacity: obj.fill?.opacity ?? 1,
    };
  });

  return nextDoc;
}
