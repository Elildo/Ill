import { svgEl } from '../core/dom.js';
import { pathObjectToSvgPath } from '../geometry/pathParser.js';
import { layoutTextBox } from '../typography/textRenderer.js';
import {
  buildCellSymmetryTransforms,
  buildPatternInstances,
  getPatternLatticeMetrics,
  shiftColorHue,
} from './patternEngine.js';

function escapeXml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function getDashArray(stroke) {
  if (!stroke || !stroke.width) return undefined;
  const w = Math.max(1, stroke.width);
  if (stroke.dashStyle === 'dashed') return `${w * 3} ${w * 2}`;
  if (stroke.dashStyle === 'dotted') return `${w} ${w * 1.8}`;
  if (stroke.dashStyle === 'dash-dot') return `${w * 3.5} ${w * 1.5} ${w} ${w * 1.5}`;
  return undefined;
}

export function computeCellElementTransform(elObj) {
  const t = elObj.transform || {};
  const x = Number(t.x) || 0;
  const y = Number(t.y) || 0;
  const w = Number(t.width) || 0;
  const h = Number(t.height) || 0;
  const pivotX = Number.isFinite(Number(t.pivotX)) ? Number(t.pivotX) : 0.5;
  const pivotY = Number.isFinite(Number(t.pivotY)) ? Number(t.pivotY) : 0.5;
  const px = w * pivotX;
  const py = h * pivotY;
  const rot = Number(t.rotation) || 0;
  const skx = Number(t.skewX) || 0;
  const sky = Number(t.skewY) || 0;
  const sx = Number.isFinite(Number(t.scaleX)) ? Number(t.scaleX) : 1;
  const sy = Number.isFinite(Number(t.scaleY)) ? Number(t.scaleY) : 1;
  const hasSkew = Math.abs(skx) > 1e-4 || Math.abs(sky) > 1e-4;
  const hasScale = Math.abs(sx - 1) > 1e-4 || Math.abs(sy - 1) > 1e-4;
  const parts = [`translate(${x.toFixed(2)}, ${y.toFixed(2)})`];
  if (Math.abs(rot) > 1e-4) parts.push(`rotate(${rot.toFixed(2)}, ${px.toFixed(2)}, ${py.toFixed(2)})`);
  if (hasSkew || hasScale) {
    parts.push(`translate(${px.toFixed(2)}, ${py.toFixed(2)})`);
    if (Math.abs(skx) > 1e-4) parts.push(`skewX(${skx.toFixed(2)})`);
    if (Math.abs(sky) > 1e-4) parts.push(`skewY(${sky.toFixed(2)})`);
    if (hasScale) parts.push(`scale(${sx.toFixed(4)}, ${sy.toFixed(4)})`);
    parts.push(`translate(${(-px).toFixed(2)}, ${(-py).toFixed(2)})`);
  }
  if (t.flipX || t.flipY) {
    parts.push(`translate(${t.flipX ? w : 0}, ${t.flipY ? h : 0}) scale(${t.flipX ? -1 : 1}, ${t.flipY ? -1 : 1})`);
  }
  return parts.join(' ');
}

function resolveColor(color, colorOverride, hueShift) {
  let c = colorOverride || color || '#8B5CF6';
  if (hueShift && Math.abs(hueShift) > 0.5) {
    c = shiftColorHue(c, hueShift);
  }
  return c;
}

export function computePatternTransformString(pattern, instanceCfg = {}, obj = null) {
  const pt = pattern?.transform || {};
  const inst = instanceCfg || {};
  const parts = [];

  const objW = Number(obj?.transform?.width) || Number(pattern?.tile?.width) || 120;
  const objH = Number(obj?.transform?.height) || Number(pattern?.tile?.height) || 120;
  const ox = objW * (inst.originX ?? 0.5);
  const oy = objH * (inst.originY ?? 0.5);

  const offsetX = (Number(pattern?.tile?.offsetX) || 0) + (Number(inst.offsetX) || 0);
  const offsetY = (Number(pattern?.tile?.offsetY) || 0) + (Number(inst.offsetY) || 0);
  const rotation = (Number(pt.rotation) || 0) + (Number(inst.rotation) || 0);
  const scaleX = (Number(pt.scaleX) || 1) * (Number(inst.scaleX) || 1) * (pt.mirrorX ? -1 : 1);
  const scaleY = (Number(pt.scaleY) || 1) * (Number(inst.scaleY) || 1) * (pt.mirrorY ? -1 : 1);
  const skewX = (Number(pt.skewX) || 0) + (Number(inst.skewX) || 0);
  const skewY = (Number(pt.skewY) || 0) + (Number(inst.skewY) || 0);

  if (Math.abs(offsetX) > 0.01 || Math.abs(offsetY) > 0.01) {
    parts.push(`translate(${offsetX.toFixed(2)}, ${offsetY.toFixed(2)})`);
  }
  const hasOriginOp =
    Math.abs(rotation) > 0.01 ||
    Math.abs(scaleX - 1) > 0.001 ||
    Math.abs(scaleY - 1) > 0.001 ||
    Math.abs(skewX) > 0.01 ||
    Math.abs(skewY) > 0.01;

  if (hasOriginOp) {
    if (Math.abs(ox) > 0.01 || Math.abs(oy) > 0.01) {
      parts.push(`translate(${ox.toFixed(2)}, ${oy.toFixed(2)})`);
    }
    if (Math.abs(rotation) > 0.01) parts.push(`rotate(${rotation.toFixed(2)})`);
    if (Math.abs(skewX) > 0.01) parts.push(`skewX(${skewX.toFixed(2)})`);
    if (Math.abs(skewY) > 0.01) parts.push(`skewY(${skewY.toFixed(2)})`);
    if (Math.abs(scaleX - 1) > 0.001 || Math.abs(scaleY - 1) > 0.001) {
      parts.push(`scale(${scaleX.toFixed(4)}, ${scaleY.toFixed(4)})`);
    }
    if (Math.abs(ox) > 0.01 || Math.abs(oy) > 0.01) {
      parts.push(`translate(${(-ox).toFixed(2)}, ${(-oy).toFixed(2)})`);
    }
  }
  return parts.join(' ');
}

/**
 * Renders one cell element into crisp SVG markup + any inner gradient defs.
 */
export function renderCellElementMarkup(elObj, options = {}) {
  if (!elObj || elObj.visible === false) return { markup: '', defs: '' };
  const idPrefix = options.idPrefix || 'pce';
  const colorOverride = options.colorOverride || null;
  const hueShift = Number(options.hueShift) || 0;
  const tf = computeCellElementTransform(elObj);
  const op = elObj.opacity ?? 1;
  const defs = [];

  if (elObj.kind === 'text' && elObj.text) {
    const w = elObj.transform?.width || 120;
    const h = elObj.transform?.height || 40;
    const { lines } = layoutTextBox(elObj.text, w, h);
    const lineMarkup = lines.map((line) => {
      const tspans = line.segments.map((seg) => {
        if (!seg.text) return '';
        const col = resolveColor(seg.color || elObj.text.color, colorOverride, hueShift);
        return `<tspan font-family="${escapeXml(seg.fontFamily)}" font-size="${seg.effectiveFontSize.toFixed(2)}" font-weight="${seg.fontWeight}" font-style="${seg.fontStyle || 'normal'}" fill="${col}">${escapeXml(seg.text)}</tspan>`;
      }).join('');
      return `<text x="${line.xStart.toFixed(2)}" y="${line.y.toFixed(2)}" text-anchor="start" xml:space="preserve">${tspans}</text>`;
    }).join('');
    return {
      defs: '',
      markup: `<g transform="${tf}" opacity="${op}">${lineMarkup}</g>`,
    };
  }

  if (elObj.kind === 'shape' || elObj.kind === 'path') {
    const d = pathObjectToSvgPath(elObj);
    if (!d) return { markup: '', defs: '' };
    let fillAttr = 'none';
    const fill = elObj.fill || {};
    if (fill.type === 'solid') {
      fillAttr = resolveColor(fill.color, colorOverride, hueShift);
    } else if (fill.type === 'linear') {
      const gid = `${idPrefix}_lg_${elObj.id}`;
      const rad = ((fill.gradientAngle || 0) * Math.PI) / 180;
      const x1 = 50 - 50 * Math.cos(rad);
      const y1 = 50 - 50 * Math.sin(rad);
      const x2 = 50 + 50 * Math.cos(rad);
      const y2 = 50 + 50 * Math.sin(rad);
      const stops = (fill.gradientStops || []).map((s) => `<stop offset="${(s.offset * 100).toFixed(1)}%" stop-color="${resolveColor(s.color, colorOverride, hueShift)}" stop-opacity="${s.opacity ?? 1}"/>`).join('');
      defs.push(`<linearGradient id="${gid}" x1="${x1.toFixed(1)}%" y1="${y1.toFixed(1)}%" x2="${x2.toFixed(1)}%" y2="${y2.toFixed(1)}%">${stops}</linearGradient>`);
      fillAttr = `url(#${gid})`;
    } else if (fill.type === 'radial') {
      const gid = `${idPrefix}_rg_${elObj.id}`;
      const stops = (fill.gradientStops || []).map((s) => `<stop offset="${(s.offset * 100).toFixed(1)}%" stop-color="${resolveColor(s.color, colorOverride, hueShift)}" stop-opacity="${s.opacity ?? 1}"/>`).join('');
      defs.push(`<radialGradient id="${gid}" cx="50%" cy="50%" r="50%">${stops}</radialGradient>`);
      fillAttr = `url(#${gid})`;
    }

    const st = elObj.stroke || {};
    const hasStroke = (st.width || 0) > 0;
    const strokeCol = hasStroke ? resolveColor(st.color || '#FFFFFF', colorOverride, hueShift) : 'none';
    const dash = getDashArray(st);
    const fillRule = elObj.fillRule || (elObj.subpaths && elObj.subpaths.length > 1 ? 'evenodd' : '');

    return {
      defs: defs.join(''),
      markup: `<path d="${d}" transform="${tf}" opacity="${op}" fill="${fillAttr}" fill-opacity="${fill.opacity ?? 1}" ${fillRule ? `fill-rule="${fillRule}"` : ''} stroke="${strokeCol}" ${hasStroke ? `stroke-width="${st.width}" stroke-opacity="${st.opacity ?? 1}" stroke-linecap="${st.lineCap || 'round'}" stroke-linejoin="${st.lineJoin || 'round'}"` : ''} ${dash ? `stroke-dasharray="${dash}"` : ''}/>`,
    };
  }

  return { markup: '', defs: '' };
}

/**
 * Renders one cell element into a live SVG DOM element + gradient defs.
 */
export function renderCellElementNode(elObj, options = {}) {
  if (!elObj || elObj.visible === false) return { node: null, defs: [] };
  const idPrefix = options.idPrefix || 'pcn';
  const colorOverride = options.colorOverride || null;
  const hueShift = Number(options.hueShift) || 0;
  const tf = computeCellElementTransform(elObj);
  const op = elObj.opacity ?? 1;
  const defs = [];

  if (elObj.kind === 'text' && elObj.text) {
    const w = elObj.transform?.width || 120;
    const h = elObj.transform?.height || 40;
    const g = svgEl('g', {
      transform: tf,
      opacity: op,
      'data-cell-el-id': options.interactive ? elObj.id : undefined,
      style: options.interactive ? { cursor: 'move' } : undefined,
    });
    const { lines } = layoutTextBox(elObj.text, w, h);
    lines.forEach((line) => {
      const tNode = svgEl('text', { x: line.xStart, y: line.y, 'text-anchor': 'start', 'xml:space': 'preserve' });
      line.segments.forEach((seg) => {
        if (!seg.text) return;
        const col = resolveColor(seg.color || elObj.text.color, colorOverride, hueShift);
        tNode.appendChild(svgEl('tspan', {
          'font-family': seg.fontFamily,
          'font-size': seg.effectiveFontSize,
          'font-weight': seg.fontWeight,
          'font-style': seg.fontStyle || 'normal',
          fill: col,
        }, seg.text));
      });
      g.appendChild(tNode);
    });
    if (options.interactive && options.onPointerDown) {
      g.addEventListener('pointerdown', (e) => options.onPointerDown(e, elObj.id));
    }
    return { node: g, defs };
  }

  if (elObj.kind === 'shape' || elObj.kind === 'path') {
    const d = pathObjectToSvgPath(elObj);
    if (!d) return { node: null, defs: [] };
    let fillAttr = 'none';
    const fill = elObj.fill || {};
    if (fill.type === 'solid') {
      fillAttr = resolveColor(fill.color, colorOverride, hueShift);
    } else if (fill.type === 'linear') {
      const gid = `${idPrefix}_lg_${elObj.id}`;
      const rad = ((fill.gradientAngle || 0) * Math.PI) / 180;
      const lg = svgEl('linearGradient', {
        id: gid,
        x1: `${50 - 50 * Math.cos(rad)}%`,
        y1: `${50 - 50 * Math.sin(rad)}%`,
        x2: `${50 + 50 * Math.cos(rad)}%`,
        y2: `${50 + 50 * Math.sin(rad)}%`,
      });
      (fill.gradientStops || []).forEach((s) => {
        lg.appendChild(svgEl('stop', { offset: `${s.offset * 100}%`, 'stop-color': resolveColor(s.color, colorOverride, hueShift), 'stop-opacity': s.opacity ?? 1 }));
      });
      defs.push(lg);
      fillAttr = `url(#${gid})`;
    } else if (fill.type === 'radial') {
      const gid = `${idPrefix}_rg_${elObj.id}`;
      const rg = svgEl('radialGradient', { id: gid, cx: '50%', cy: '50%', r: '50%' });
      (fill.gradientStops || []).forEach((s) => {
        rg.appendChild(svgEl('stop', { offset: `${s.offset * 100}%`, 'stop-color': resolveColor(s.color, colorOverride, hueShift), 'stop-opacity': s.opacity ?? 1 }));
      });
      defs.push(rg);
      fillAttr = `url(#${gid})`;
    }

    const st = elObj.stroke || {};
    const hasStroke = (st.width || 0) > 0;
    const strokeCol = hasStroke ? resolveColor(st.color || '#FFFFFF', colorOverride, hueShift) : 'none';
    const dash = getDashArray(st);
    const fillRule = elObj.fillRule || (elObj.subpaths && elObj.subpaths.length > 1 ? 'evenodd' : undefined);

    const node = svgEl('path', {
      d,
      transform: tf,
      opacity: op,
      fill: fillAttr,
      'fill-opacity': fill.opacity ?? 1,
      'fill-rule': fillRule,
      stroke: strokeCol,
      'stroke-width': hasStroke ? st.width : 0,
      'stroke-opacity': hasStroke ? st.opacity ?? 1 : 0,
      'stroke-dasharray': dash,
      'stroke-linecap': st.lineCap || 'round',
      'stroke-linejoin': st.lineJoin || 'round',
      'data-cell-el-id': options.interactive ? elObj.id : undefined,
      style: options.interactive ? { cursor: 'move' } : undefined,
    });
    if (options.interactive && options.onPointerDown) {
      node.addEventListener('pointerdown', (e) => options.onPointerDown(e, elObj.id));
    }
    return { node, defs };
  }

  return { node: null, defs: [] };
}

function buildSymmetryWrapperTransform(symOp, tileW, tileH) {
  const parts = [];
  const cx = symOp.cx ?? tileW / 2;
  const cy = symOp.cy ?? tileH / 2;
  if (Math.abs(symOp.tx || 0) > 0.01 || Math.abs(symOp.ty || 0) > 0.01) {
    parts.push(`translate(${Number(symOp.tx || 0).toFixed(2)}, ${Number(symOp.ty || 0).toFixed(2)})`);
  }
  if (Math.abs(symOp.rot || 0) > 0.01 || symOp.sx !== 1 || symOp.sy !== 1) {
    parts.push(`translate(${cx.toFixed(2)}, ${cy.toFixed(2)})`);
    if (Math.abs(symOp.rot || 0) > 0.01) parts.push(`rotate(${Number(symOp.rot).toFixed(2)})`);
    if (symOp.sx !== 1 || symOp.sy !== 1) parts.push(`scale(${symOp.sx}, ${symOp.sy})`);
    parts.push(`translate(${(-cx).toFixed(2)}, ${(-cy).toFixed(2)})`);
  }
  return parts.join(' ');
}

function buildInstanceMatrixTransform(inst, tileW, tileH) {
  const cx = tileW / 2;
  const cy = tileH / 2;
  const parts = [`translate(${inst.x.toFixed(2)}, ${inst.y.toFixed(2)})`];
  if (Math.abs(inst.rotation || 0) > 0.01 || inst.scaleX !== 1 || inst.scaleY !== 1) {
    parts.push(`translate(${cx.toFixed(2)}, ${cy.toFixed(2)})`);
    if (Math.abs(inst.rotation || 0) > 0.01) parts.push(`rotate(${Number(inst.rotation).toFixed(2)})`);
    if (Math.abs(inst.scaleX - 1) > 0.001 || Math.abs(inst.scaleY - 1) > 0.001) {
      parts.push(`scale(${Number(inst.scaleX).toFixed(4)}, ${Number(inst.scaleY).toFixed(4)})`);
    }
    parts.push(`translate(${(-cx).toFixed(2)}, ${(-cy).toFixed(2)})`);
  }
  return parts.join(' ');
}

function computeTileCoverageInstances(pattern, obj = null) {
  const w = Math.max(12, Number(pattern.tile?.width) || 120);
  const h = Math.max(12, Number(pattern.tile?.height) || 120);
  const lattice = getPatternLatticeMetrics(pattern);
  const prog = pattern.progressive || {};
  const hasProg =
    Math.abs(prog.scaleStepPct || 0) > 0.01 ||
    Math.abs(prog.rotateStepDeg || 0) > 0.01 ||
    Math.abs(prog.opacityStepPct || 0) > 0.01 ||
    Math.abs(prog.offsetStepX || 0) > 0.01 ||
    Math.abs(prog.offsetStepY || 0) > 0.01 ||
    Math.abs(prog.hueShiftStepDeg || 0) > 0.01 ||
    (Array.isArray(prog.alternateColors) && prog.alternateColors.length > 0);

  const mode = pattern.repeat?.mode || pattern.type || 'grid';

  if (lattice.periodic && !hasProg) {
    const patW = Math.max(12, lattice.superW);
    const patH = Math.max(12, lattice.superH);
    const pad = Math.max(w, h) * 1.1;
    const raw = buildPatternInstances(
      pattern,
      { x: -pad, y: -pad, width: patW + pad * 2, height: patH + pad * 2 },
      { maxInstances: 480 }
    );
    return { patW, patH, instances: raw, periodic: true };
  }

  // Non-periodic (radial, concentric, spiral, procedural) or progressive
  const patW = Math.max(lattice.superW, Number(obj?.transform?.width) || 280);
  const patH = Math.max(lattice.superH, Number(obj?.transform?.height) || 280);
  const raw = buildPatternInstances(
    pattern,
    { x: 0, y: 0, width: patW, height: patH },
    { maxInstances: 420 }
  );

  // Center radial/concentric/spiral compositions neatly inside tile
  const centerShiftX = (mode === 'radial' || mode === 'concentric' || mode === 'spiral') ? (patW - w) / 2 : 0;
  const centerShiftY = (mode === 'radial' || mode === 'concentric' || mode === 'spiral') ? (patH - h) / 2 : 0;

  const shifted = raw.map((inst) => ({
    ...inst,
    x: inst.x + centerShiftX,
    y: inst.y + centerShiftY,
  }));

  return { patW, patH, instances: shifted, periodic: false };
}

/**
 * Builds an SVG `<pattern>` string definition (100% vector, zero rasterization) for export / thumbnails.
 */
export function buildSvgPatternDefMarkup(defId, pattern, instanceCfg = {}, obj = null) {
  if (!pattern) return '';
  const w = Math.max(12, Number(pattern.tile?.width) || 120);
  const h = Math.max(12, Number(pattern.tile?.height) || 120);
  const { patW, patH, instances } = computeTileCoverageInstances(pattern, obj);
  const symOps = buildCellSymmetryTransforms(pattern);
  const patTf = computePatternTransformString(pattern, instanceCfg, obj);
  const isClip = pattern.tile?.overflowMode === 'clip';

  const bgMarkup = pattern.tile?.background
    ? `<rect width="${patW.toFixed(2)}" height="${patH.toFixed(2)}" fill="${pattern.tile.background}"/>`
    : '';

  const clipId = `${defId}_clip`;
  const innerDefs = [];
  if (isClip) {
    innerDefs.push(`<clipPath id="${clipId}"><rect x="0" y="0" width="${w.toFixed(2)}" height="${h.toFixed(2)}"/></clipPath>`);
  }

  // Build reusable base cell group for fast <use> instancing when color isn't overridden
  const protoId = `${defId}_cell`;
  const baseParts = [];
  (pattern.elements || []).forEach((elObj) => {
    const res = renderCellElementMarkup(elObj, { idPrefix: `${defId}_b` });
    if (res.defs) innerDefs.push(res.defs);
    if (res.markup) baseParts.push(res.markup);
  });

  const cellContent = symOps.map((sym) => {
    const stf = buildSymmetryWrapperTransform(sym, w, h);
    return stf ? `<g transform="${stf}">${baseParts.join('')}</g>` : baseParts.join('');
  }).join('');
  innerDefs.push(`<g id="${protoId}"${isClip ? ` clip-path="url(#${clipId})"` : ''}>${cellContent}</g>`);

  const instMarkup = instances.map((inst, idx) => {
    const mtf = buildInstanceMatrixTransform(inst, w, h);
    const opAttr = inst.opacity !== undefined && inst.opacity < 0.999 ? ` opacity="${inst.opacity.toFixed(3)}"` : '';
    const needsCustomColor = Boolean(inst.colorOverride) || Math.abs(inst.hueShift || 0) > 1;
    if (!needsCustomColor) {
      return `<use href="#${protoId}" transform="${mtf}"${opAttr}/>`;
    }
    const parts = [];
    (pattern.elements || []).forEach((elObj) => {
      const res = renderCellElementMarkup(elObj, {
        idPrefix: `${defId}_i${idx}`,
        colorOverride: inst.colorOverride,
        hueShift: inst.hueShift,
      });
      if (res.defs) innerDefs.push(res.defs);
      if (res.markup) parts.push(res.markup);
    });
    const symWrapped = symOps.map((sym) => {
      const stf = buildSymmetryWrapperTransform(sym, w, h);
      return stf ? `<g transform="${stf}">${parts.join('')}</g>` : parts.join('');
    }).join('');
    return `<g transform="${mtf}"${opAttr}${isClip ? ` clip-path="url(#${clipId})"` : ''}>${symWrapped}</g>`;
  }).join('');

  return `<pattern id="${defId}" width="${patW.toFixed(2)}" height="${patH.toFixed(2)}" patternUnits="userSpaceOnUse" patternContentUnits="userSpaceOnUse"${patTf ? ` patternTransform="${patTf}"` : ''}><defs>${innerDefs.join('')}</defs>${bgMarkup}${instMarkup}</pattern>`;
}

/**
 * Builds a live DOM SVG `<pattern>` element matching `buildSvgPatternDefMarkup`.
 */
export function buildSvgPatternDefNode(defId, pattern, instanceCfg = {}, obj = null) {
  if (!pattern) return null;
  const w = Math.max(12, Number(pattern.tile?.width) || 120);
  const h = Math.max(12, Number(pattern.tile?.height) || 120);
  const { patW, patH, instances } = computeTileCoverageInstances(pattern, obj);
  const symOps = buildCellSymmetryTransforms(pattern);
  const patTf = computePatternTransformString(pattern, instanceCfg, obj);
  const isClip = pattern.tile?.overflowMode === 'clip';

  const patEl = svgEl('pattern', {
    id: defId,
    width: patW.toFixed(2),
    height: patH.toFixed(2),
    patternUnits: 'userSpaceOnUse',
    patternContentUnits: 'userSpaceOnUse',
    patternTransform: patTf || undefined,
  });

  const defsEl = svgEl('defs');
  const clipId = `${defId}_clip`;
  if (isClip) {
    defsEl.appendChild(svgEl('clipPath', { id: clipId }, [svgEl('rect', { x: 0, y: 0, width: w, height: h })]));
  }

  const protoId = `${defId}_cell`;
  const protoG = svgEl('g', {
    id: protoId,
    'clip-path': isClip ? `url(#${clipId})` : undefined,
  });

  symOps.forEach((sym) => {
    const stf = buildSymmetryWrapperTransform(sym, w, h);
    const symG = svgEl('g', { transform: stf || undefined });
    (pattern.elements || []).forEach((elObj) => {
      const res = renderCellElementNode(elObj, { idPrefix: `${defId}_b` });
      res.defs.forEach((d) => defsEl.appendChild(d));
      if (res.node) symG.appendChild(res.node);
    });
    protoG.appendChild(symG);
  });
  defsEl.appendChild(protoG);
  patEl.appendChild(defsEl);

  if (pattern.tile?.background) {
    patEl.appendChild(svgEl('rect', { width: patW, height: patH, fill: pattern.tile.background }));
  }

  instances.forEach((inst, idx) => {
    const mtf = buildInstanceMatrixTransform(inst, w, h);
    const opAttr = inst.opacity !== undefined && inst.opacity < 0.999 ? Number(inst.opacity.toFixed(3)) : undefined;
    const needsCustomColor = Boolean(inst.colorOverride) || Math.abs(inst.hueShift || 0) > 1;
    if (!needsCustomColor) {
      patEl.appendChild(svgEl('use', {
        href: `#${protoId}`,
        transform: mtf,
        opacity: opAttr,
      }));
    } else {
      const instG = svgEl('g', {
        transform: mtf,
        opacity: opAttr,
        'clip-path': isClip ? `url(#${clipId})` : undefined,
      });
      symOps.forEach((sym) => {
        const stf = buildSymmetryWrapperTransform(sym, w, h);
        const symG = svgEl('g', { transform: stf || undefined });
        (pattern.elements || []).forEach((elObj) => {
          const res = renderCellElementNode(elObj, {
            idPrefix: `${defId}_i${idx}`,
            colorOverride: inst.colorOverride,
            hueShift: inst.hueShift,
          });
          res.defs.forEach((d) => defsEl.appendChild(d));
          if (res.node) symG.appendChild(res.node);
        });
        instG.appendChild(symG);
      });
      patEl.appendChild(instG);
    }
  });

  return patEl;
}

/**
 * Renders interactive live preview inside the Pattern Editor SVG viewport.
 * Primary cell elements remain interactive while copies render cleanly via `<use>`.
 */
export function renderPatternEditorPreview(containerG, defsEl, pattern, boundsRect, options = {}) {
  while (containerG.firstChild) containerG.removeChild(containerG.firstChild);
  while (defsEl.firstChild) defsEl.removeChild(defsEl.firstChild);

  const w = Math.max(12, Number(pattern.tile?.width) || 120);
  const h = Math.max(12, Number(pattern.tile?.height) || 120);
  const viewMode = options.viewMode || pattern.view?.previewMode || 'grid';
  const symOps = buildCellSymmetryTransforms(pattern);
  const isClip = pattern.tile?.overflowMode === 'clip';
  const clipId = 'pe_cell_clip';
  if (isClip) {
    defsEl.appendChild(svgEl('clipPath', { id: clipId }, [svgEl('rect', { x: 0, y: 0, width: w, height: h })]));
  }

  // Prototype group for virtual instances
  const protoId = 'pe_cell_proto';
  const protoG = svgEl('g', { id: protoId, 'clip-path': isClip ? `url(#${clipId})` : undefined });
  if (pattern.tile?.background) {
    protoG.appendChild(svgEl('rect', { width: w, height: h, fill: pattern.tile.background }));
  }
  symOps.forEach((sym) => {
    const stf = buildSymmetryWrapperTransform(sym, w, h);
    const symG = svgEl('g', { transform: stf || undefined });
    (pattern.elements || []).forEach((elObj) => {
      const res = renderCellElementNode(elObj, { idPrefix: 'pe_proto' });
      res.defs.forEach((d) => defsEl.appendChild(d));
      if (res.node) symG.appendChild(res.node);
    });
    protoG.appendChild(symG);
  });
  defsEl.appendChild(protoG);

  const instances = viewMode === 'cellOnly'
    ? [{ index: 0, row: 0, col: 0, x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, opacity: 1, hueShift: 0 }]
    : buildPatternInstances(pattern, boundsRect, {
      fixedColsRows: viewMode === 'around',
      cull: viewMode !== 'around',
      maxInstances: options.maxInstances || 1500,
    });

  // Dim other instances slightly when editing cell unless resultOnly
  const dimCopyOp = viewMode === 'around' ? 0.55 : viewMode === 'grid' ? 0.72 : 1;

  // Render background virtual instances first
  const copiesG = svgEl('g', { 'pointer-events': 'none' });
  let hasPrimaryInInstances = false;
  instances.forEach((inst, idx) => {
    const isPrimary = inst.row === 0 && inst.col === 0 && !inst.opIndex && (pattern.repeat?.mode !== 'radial' && pattern.repeat?.mode !== 'concentric' && pattern.repeat?.mode !== 'spiral' && pattern.repeat?.mode !== 'procedural');
    if (isPrimary && viewMode !== 'resultOnly') {
      hasPrimaryInInstances = true;
      return;
    }
    const mtf = buildInstanceMatrixTransform(inst, w, h);
    const finalOp = (inst.opacity ?? 1) * (viewMode === 'resultOnly' ? 1 : dimCopyOp);
    const needsCustomColor = Boolean(inst.colorOverride) || Math.abs(inst.hueShift || 0) > 1;
    if (!needsCustomColor) {
      copiesG.appendChild(svgEl('use', {
        href: `#${protoId}`,
        transform: mtf,
        opacity: finalOp < 0.999 ? finalOp.toFixed(3) : undefined,
      }));
    } else {
      const instG = svgEl('g', {
        transform: mtf,
        opacity: finalOp < 0.999 ? finalOp.toFixed(3) : undefined,
        'clip-path': isClip ? `url(#${clipId})` : undefined,
      });
      symOps.forEach((sym) => {
        const stf = buildSymmetryWrapperTransform(sym, w, h);
        const symG = svgEl('g', { transform: stf || undefined });
        (pattern.elements || []).forEach((elObj) => {
          const res = renderCellElementNode(elObj, {
            idPrefix: `pe_i${idx}`,
            colorOverride: inst.colorOverride,
            hueShift: inst.hueShift,
          });
          res.defs.forEach((d) => defsEl.appendChild(d));
          if (res.node) symG.appendChild(res.node);
        });
        instG.appendChild(symG);
      });
      copiesG.appendChild(instG);
    }
  });
  containerG.appendChild(copiesG);

  // Render editable primary cell directly on top (when not pure resultOnly)
  if (viewMode !== 'resultOnly' || !hasPrimaryInInstances) {
    const primaryG = svgEl('g', {
      'data-primary-cell': '1',
      'clip-path': isClip ? `url(#${clipId})` : undefined,
    });
    if (pattern.tile?.background) {
      primaryG.appendChild(svgEl('rect', { width: w, height: h, fill: pattern.tile.background, 'pointer-events': 'none' }));
    }
    symOps.forEach((sym, sIdx) => {
      const stf = buildSymmetryWrapperTransform(sym, w, h);
      const isBaseSym = sIdx === 0;
      const symG = svgEl('g', {
        transform: stf || undefined,
        'pointer-events': isBaseSym ? 'auto' : 'none',
        opacity: isBaseSym ? 1 : 0.78,
      });
      (pattern.elements || []).forEach((elObj) => {
        const res = renderCellElementNode(elObj, {
          idPrefix: `pe_pri_${sIdx}`,
          interactive: isBaseSym && viewMode !== 'resultOnly',
          onPointerDown: options.onElementPointerDown,
        });
        res.defs.forEach((d) => defsEl.appendChild(d));
        if (res.node) symG.appendChild(res.node);
      });
      primaryG.appendChild(symG);
    });
    containerG.appendChild(primaryG);
  }

  return instances.length;
}

let thumbSeq = 0;

/**
 * Generates a crisp standalone SVG thumbnail string for a Pattern.
 */
export function renderPatternThumbnailSvg(pattern, size = 72) {
  if (!pattern) return '';
  thumbSeq = (thumbSeq + 1) % 100000;
  const defId = `pth_${thumbSeq}_${String(pattern.id || 'p').replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const w = Math.max(12, Number(pattern.tile?.width) || 120);
  const scaleFit = Math.min(1, (size * 0.6) / w);
  const previewPat = {
    ...pattern,
    transform: {
      ...(pattern.transform || {}),
      scaleX: (pattern.transform?.scaleX || 1) * scaleFit,
      scaleY: (pattern.transform?.scaleY || 1) * scaleFit,
    },
  };
  const patDef = buildSvgPatternDefMarkup(defId, previewPat, {}, { transform: { width: size, height: size } });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}"><defs>${patDef}</defs><rect width="${size}" height="${size}" fill="#131620"/><rect width="${size}" height="${size}" fill="url(#${defId})"/></svg>`;
}
