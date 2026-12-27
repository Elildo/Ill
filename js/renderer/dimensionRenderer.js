import { DEFAULT_DIMENSION_STYLE } from '../geometry/dimensionEngine.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

function escapeXml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmt(n, digits = 2) {
  return Number.isFinite(n) ? Number(n).toFixed(digits) : '0';
}

function buildMarkerShape(tip, dirX, dirY, arrowType, arrowSize) {
  const s = Math.max(2, Number(arrowSize) || 8);
  const w = s * 0.42;
  const nx = -dirY;
  const ny = dirX;
  const bx = tip.x - dirX * s;
  const by = tip.y - dirY * s;

  if (arrowType === 'arrow') {
    return {
      kind: 'polygon',
      points: `${fmt(tip.x)},${fmt(tip.y)} ${fmt(bx + nx * w)},${fmt(by + ny * w)} ${fmt(bx - nx * w)},${fmt(by - ny * w)}`,
    };
  }
  if (arrowType === 'openArrow') {
    return {
      kind: 'polyline',
      points: `${fmt(bx + nx * w)},${fmt(by + ny * w)} ${fmt(tip.x)},${fmt(tip.y)} ${fmt(bx - nx * w)},${fmt(by - ny * w)}`,
    };
  }
  if (arrowType === 'tick') {
    const t = s * 0.52;
    // 45-degree architectural slash relative to direction
    const cos45 = 0.70710678;
    const tx = dirX * cos45 - dirY * cos45;
    const ty = dirX * cos45 + dirY * cos45;
    return {
      kind: 'line',
      x1: tip.x - tx * t,
      y1: tip.y - ty * t,
      x2: tip.x + tx * t,
      y2: tip.y + ty * t,
    };
  }
  if (arrowType === 'dot') {
    return { kind: 'circle', cx: tip.x, cy: tip.y, r: Math.max(1.5, s * 0.28) };
  }
  return null;
}

/**
 * Single source of truth computing vector primitives for BOTH live SVG canvas
 * AND SVG export, eliminating any visual divergence between editor and exported artwork.
 */
export function computeDimensionDrawSpecs(resolved, styleInput = {}, opts = {}) {
  if (!resolved?.ok) return null;
  const style = { ...DEFAULT_DIMENSION_STYLE, ...(styleInput || {}) };
  const isSelected = Boolean(opts.isSelected);
  const forExport = Boolean(opts.forExport);
  const showWarning = !forExport && Boolean(resolved.invalid);
  const strokeColor = showWarning ? '#F59E0B' : (style.stroke || '#38BDF8');
  const extColor = showWarning ? 'rgba(245, 158, 11, 0.85)' : (style.extensionColor || strokeColor);
  const strokeWidth = Math.max(0.5, Number(style.strokeWidth ?? 1.25));
  const fontSize = Math.max(6, Number(style.fontSize ?? 12));
  const fontFamily = style.fontFamily || 'Inter, system-ui, sans-serif';
  const arrowType = style.arrowType || 'arrow';
  const arrowSize = Math.max(2, Number(style.arrowSize ?? 8));
  const flip = Boolean(style.flipArrows);
  const textColor = showWarning ? '#FEF3C7' : (style.textColor || '#F8FAFC');
  const textBg = showWarning ? 'rgba(120, 53, 15, 0.92)' : (style.textBg || 'rgba(15, 23, 42, 0.86)');

  const lines = [];
  const paths = [];
  const markers = [];

  // Extension lines
  (resolved.extLines || []).forEach((el) => {
    lines.push({
      x1: el.p0.x,
      y1: el.p0.y,
      x2: el.p1.x,
      y2: el.p1.y,
      stroke: extColor,
      strokeWidth: Math.max(0.5, strokeWidth * 0.82),
      opacity: resolved.dimensionType === 'pathLength' ? 0.9 : 0.78,
      dasharray: showWarning ? '4 3' : '',
    });
  });

  // Main dimension geometry + arrowheads
  if (resolved.dimensionType === 'angular' && resolved.arcData) {
    paths.push({
      d: resolved.arcData.pathD,
      stroke: strokeColor,
      strokeWidth,
      dasharray: showWarning ? '4 3' : '',
    });
    if (arrowType !== 'none') {
      const r = resolved.arcData.radius;
      const sRad = resolved.arcData.startRad;
      const eRad = resolved.arcData.endRad;
      // Tangent directions at arc endpoints pointing outward along arc
      const sTx = Math.sin(sRad), sTy = -Math.cos(sRad);
      const eTx = -Math.sin(eRad), eTy = Math.cos(eRad);
      const m1 = buildMarkerShape(resolved.d1, flip ? -sTx : sTx, flip ? -sTy : sTy, arrowType, arrowSize);
      const m2 = buildMarkerShape(resolved.d2, flip ? -eTx : eTx, flip ? -eTy : eTy, arrowType, arrowSize);
      if (m1) markers.push(m1);
      if (m2) markers.push(m2);
      // Small vertex center mark
      if (r > 12 && resolved.vertex) {
        markers.push({ kind: 'circle', cx: resolved.vertex.x, cy: resolved.vertex.y, r: Math.max(1.5, strokeWidth * 1.4) });
      }
    }
  } else if (resolved.dimensionType === 'pathLength') {
    if (resolved.p1) {
      markers.push({ kind: 'circle', cx: resolved.p1.x, cy: resolved.p1.y, r: Math.max(2.2, strokeWidth * 1.8) });
    }
  } else if (resolved.d1 && resolved.d2) {
    lines.push({
      x1: resolved.d1.x,
      y1: resolved.d1.y,
      x2: resolved.d2.x,
      y2: resolved.d2.y,
      stroke: strokeColor,
      strokeWidth,
      opacity: 1,
      dasharray: showWarning ? '4 3' : '',
    });
    const dx = resolved.d2.x - resolved.d1.x;
    const dy = resolved.d2.y - resolved.d1.y;
    const len = Math.hypot(dx, dy);
    if (len > 1e-4 && arrowType !== 'none') {
      const ux = dx / len;
      const uy = dy / len;
      if (resolved.dimensionType === 'radius') {
        // Radius shows arrow at rim (d2) and dot at center (d1)
        const mRim = buildMarkerShape(resolved.d2, flip ? -ux : ux, flip ? -uy : uy, arrowType, arrowSize);
        if (mRim) markers.push(mRim);
        markers.push({ kind: 'circle', cx: resolved.d1.x, cy: resolved.d1.y, r: Math.max(1.8, strokeWidth * 1.4) });
      } else {
        const m1 = buildMarkerShape(resolved.d1, flip ? ux : -ux, flip ? uy : -uy, arrowType, arrowSize);
        const m2 = buildMarkerShape(resolved.d2, flip ? -ux : ux, flip ? -uy : uy, arrowType, arrowSize);
        if (m1) markers.push(m1);
        if (m2) markers.push(m2);
      }
    }
  }

  // Label text box dimensions (estimated accurately for crisp vector pill halo)
  const displayLabel = showWarning ? `⚠ ${resolved.formattedText} (REF?)` : resolved.formattedText;
  const estWidth = Math.max(24, displayLabel.length * fontSize * 0.62 + 12);
  const estHeight = Math.max(16, fontSize * 1.52);
  let textOffsetPerp = 0;
  if (style.textPosition === 'above' && resolved.dimensionType !== 'angular') textOffsetPerp = -(fontSize * 0.92 + 2);
  else if (style.textPosition === 'below' && resolved.dimensionType !== 'angular') textOffsetPerp = fontSize * 0.92 + 2;

  return {
    strokeColor,
    extColor,
    strokeWidth,
    fontSize,
    fontFamily,
    textColor,
    textBg,
    showTextBg: style.showTextBg !== false,
    isSelected,
    forExport,
    showWarning,
    lines,
    paths,
    markers,
    text: {
      value: displayLabel,
      x: resolved.textPos?.x ?? 0,
      y: resolved.textPos?.y ?? 0,
      angleDeg: resolved.textAngleDeg || 0,
      offsetY: textOffsetPerp,
      boxWidth: estWidth,
      boxHeight: estHeight,
    },
  };
}

/**
 * Creates a live SVG DOM `<g>` node for a dimension (used in `svgObjectNode.js` and drag preview).
 */
export function buildDimensionDomNode(resolved, styleInput = {}, opts = {}) {
  const specs = computeDimensionDrawSpecs(resolved, styleInput, opts);
  if (!specs) return null;

  const mk = (tag, attrs = {}) => {
    const el = document.createElementNS(SVG_NS, tag);
    Object.entries(attrs).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== '') el.setAttribute(k, String(v));
    });
    return el;
  };

  const g = mk('g', {
    class: 'dimension-vector-group',
    transform: opts.offsetX || opts.offsetY ? `translate(${fmt(-(opts.offsetX || 0))}, ${fmt(-(opts.offsetY || 0))})` : undefined,
  });

  // Invisible wider hit area for comfortable mobile touch selection
  if (!specs.forExport && resolved.d1 && resolved.d2) {
    g.appendChild(mk('line', {
      x1: fmt(resolved.d1.x),
      y1: fmt(resolved.d1.y),
      x2: fmt(resolved.d2.x),
      y2: fmt(resolved.d2.y),
      stroke: 'transparent',
      'stroke-width': 20,
      'stroke-linecap': 'round',
    }));
  }

  // Selection highlight halo (editor-only, never exported)
  if (specs.isSelected && !specs.forExport) {
    specs.lines.forEach((l) => {
      g.appendChild(mk('line', {
        x1: fmt(l.x1), y1: fmt(l.y1), x2: fmt(l.x2), y2: fmt(l.y2),
        stroke: 'rgba(124, 110, 247, 0.35)',
        'stroke-width': fmt(l.strokeWidth + 4),
        'stroke-linecap': 'round',
      }));
    });
  }

  specs.lines.forEach((l) => {
    g.appendChild(mk('line', {
      x1: fmt(l.x1),
      y1: fmt(l.y1),
      x2: fmt(l.x2),
      y2: fmt(l.y2),
      stroke: l.stroke,
      'stroke-width': fmt(l.strokeWidth),
      'stroke-opacity': fmt(l.opacity),
      'stroke-dasharray': l.dasharray || undefined,
      'stroke-linecap': 'round',
    }));
  });

  specs.paths.forEach((p) => {
    g.appendChild(mk('path', {
      d: p.d,
      fill: 'none',
      stroke: p.stroke,
      'stroke-width': fmt(p.strokeWidth),
      'stroke-dasharray': p.dasharray || undefined,
      'stroke-linecap': 'round',
    }));
  });

  specs.markers.forEach((m) => {
    if (m.kind === 'polygon') {
      g.appendChild(mk('polygon', { points: m.points, fill: specs.strokeColor }));
    } else if (m.kind === 'polyline') {
      g.appendChild(mk('polyline', {
        points: m.points,
        fill: 'none',
        stroke: specs.strokeColor,
        'stroke-width': fmt(Math.max(1, specs.strokeWidth * 1.1)),
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
      }));
    } else if (m.kind === 'line') {
      g.appendChild(mk('line', {
        x1: fmt(m.x1), y1: fmt(m.y1), x2: fmt(m.x2), y2: fmt(m.y2),
        stroke: specs.strokeColor,
        'stroke-width': fmt(Math.max(1.2, specs.strokeWidth * 1.2)),
        'stroke-linecap': 'round',
      }));
    } else if (m.kind === 'circle') {
      g.appendChild(mk('circle', {
        cx: fmt(m.cx), cy: fmt(m.cy), r: fmt(m.r),
        fill: specs.strokeColor,
      }));
    }
  });

  // Text group
  const tG = mk('g', {
    transform: `translate(${fmt(specs.text.x)}, ${fmt(specs.text.y)})${Math.abs(specs.text.angleDeg) > 0.1 ? ` rotate(${fmt(specs.text.angleDeg, 1)})` : ''}`,
  });

  if (specs.showTextBg) {
    tG.appendChild(mk('rect', {
      x: fmt(-specs.text.boxWidth * 0.5),
      y: fmt(specs.text.offsetY - specs.text.boxHeight * 0.5),
      width: fmt(specs.text.boxWidth),
      height: fmt(specs.text.boxHeight),
      rx: 4,
      ry: 4,
      fill: specs.textBg,
      stroke: specs.showWarning ? '#F59E0B' : (specs.isSelected ? '#A78BFA' : 'none'),
      'stroke-width': specs.showWarning || specs.isSelected ? 1 : 0,
    }));
  }

  const textEl = mk('text', {
    x: 0,
    y: fmt(specs.text.offsetY),
    'text-anchor': 'middle',
    'dominant-baseline': 'central',
    fill: specs.textColor,
    'font-family': specs.fontFamily,
    'font-size': fmt(specs.fontSize, 1),
    'font-weight': '600',
    'font-variant-numeric': 'tabular-nums',
  });
  textEl.textContent = specs.text.value;
  tG.appendChild(textEl);
  g.appendChild(tG);

  return g;
}

/**
 * Generates pure vector SVG markup string for a dimension (used in `svgExporter.js`).
 */
export function buildDimensionSvgMarkup(resolved, styleInput = {}, opts = {}) {
  const specs = computeDimensionDrawSpecs(resolved, styleInput, { ...opts, forExport: true, isSelected: false });
  if (!specs) return '';

  const out = [];
  const offX = opts.offsetX || 0;
  const offY = opts.offsetY || 0;
  const trAttr = offX || offY ? ` transform="translate(${fmt(-offX)}, ${fmt(-offY)})"` : '';
  out.push(`<g${trAttr}>`);

  specs.lines.forEach((l) => {
    const dash = l.dasharray ? ` stroke-dasharray="${l.dasharray}"` : '';
    out.push(`<line x1="${fmt(l.x1)}" y1="${fmt(l.y1)}" x2="${fmt(l.x2)}" y2="${fmt(l.y2)}" stroke="${escapeXml(l.stroke)}" stroke-width="${fmt(l.strokeWidth)}" stroke-opacity="${fmt(l.opacity)}" stroke-linecap="round"${dash}/>`);
  });

  specs.paths.forEach((p) => {
    const dash = p.dasharray ? ` stroke-dasharray="${p.dasharray}"` : '';
    out.push(`<path d="${escapeXml(p.d)}" fill="none" stroke="${escapeXml(p.stroke)}" stroke-width="${fmt(p.strokeWidth)}" stroke-linecap="round"${dash}/>`);
  });

  specs.markers.forEach((m) => {
    if (m.kind === 'polygon') {
      out.push(`<polygon points="${m.points}" fill="${escapeXml(specs.strokeColor)}"/>`);
    } else if (m.kind === 'polyline') {
      out.push(`<polyline points="${m.points}" fill="none" stroke="${escapeXml(specs.strokeColor)}" stroke-width="${fmt(Math.max(1, specs.strokeWidth * 1.1))}" stroke-linecap="round" stroke-linejoin="round"/>`);
    } else if (m.kind === 'line') {
      out.push(`<line x1="${fmt(m.x1)}" y1="${fmt(m.y1)}" x2="${fmt(m.x2)}" y2="${fmt(m.y2)}" stroke="${escapeXml(specs.strokeColor)}" stroke-width="${fmt(Math.max(1.2, specs.strokeWidth * 1.2))}" stroke-linecap="round"/>`);
    } else if (m.kind === 'circle') {
      out.push(`<circle cx="${fmt(m.cx)}" cy="${fmt(m.cy)}" r="${fmt(m.r)}" fill="${escapeXml(specs.strokeColor)}"/>`);
    }
  });

  const rot = Math.abs(specs.text.angleDeg) > 0.1 ? ` rotate(${fmt(specs.text.angleDeg, 1)})` : '';
  out.push(`<g transform="translate(${fmt(specs.text.x)}, ${fmt(specs.text.y)})${rot}">`);
  if (specs.showTextBg) {
    out.push(`<rect x="${fmt(-specs.text.boxWidth * 0.5)}" y="${fmt(specs.text.offsetY - specs.text.boxHeight * 0.5)}" width="${fmt(specs.text.boxWidth)}" height="${fmt(specs.text.boxHeight)}" rx="4" ry="4" fill="${escapeXml(specs.textBg)}"/>`);
  }
  out.push(`<text x="0" y="${fmt(specs.text.offsetY)}" text-anchor="middle" dominant-baseline="central" fill="${escapeXml(specs.textColor)}" font-family="${escapeXml(specs.fontFamily)}" font-size="${fmt(specs.fontSize, 1)}" font-weight="600">${escapeXml(specs.text.value)}</text>`);
  out.push(`</g>`);
  out.push(`</g>`);

  return out.join('');
}
