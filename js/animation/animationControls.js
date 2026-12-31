/**
 * Reusable Liquid Glass Light parameter control builders for the Animation Studio.
 * Every interactive button/input respects mobile 44px touch targets and tabular numerals.
 */

import { el, svgEl } from '../core/dom.js';
import { icon } from '../ui/icons.js';
import { buildEasingPreviewPath, EASING_LIST } from './animationEasings.js';
import { applySvgPathDToObject, formatPathDReadable, svgPathToSubpaths } from '../geometry/pathParser.js';
import { formatSubpathsToD, resampleSubpathToCount } from './animationEngine.js';
import { applyWidthProfilePreset, WIDTH_PROFILE_PRESETS } from '../geometry/widthProfileEngine.js';

function formatDisplayValue(desc, rawVal) {
  if (desc.type === 'boolean') return rawVal ? 'Ativo' : 'Inativo';
  if (desc.type === 'color') return String(rawVal || '#000000').toUpperCase();
  if (desc.type === 'pathD') {
    const text = String(rawVal ?? '').trim();
    if (!text) return 'vazio';
    const subs = svgPathToSubpaths(text);
    const count = subs.reduce((sum, sp) => sum + (sp.anchors?.length || 0), 0);
    return count > 0 ? `${count} nós` : `${text.length} ch`;
  }
  if (desc.type === 'widthProfile') {
    const arr = Array.isArray(rawVal) ? rawVal : [];
    return arr.length >= 2 ? `${arr.length} pts` : 'Uniforme';
  }
  if (desc.type === 'select') {
    const opt = (desc.options || []).find((o) => o.value === rawVal);
    return opt ? opt.label : String(rawVal ?? '');
  }
  const n = Number(rawVal);
  if (!Number.isFinite(n)) return '0';
  const scaled = desc.scaleDisplay ? n * desc.scaleDisplay : n;
  const step = desc.step || 1;
  const dec = desc.scaleDisplay ? 0 : step >= 1 ? 0 : step >= 0.1 ? 1 : step >= 0.01 ? 2 : 3;
  return `${scaled.toFixed(dec)}${desc.unit || ''}`;
}

export function buildEasingPicker({ value = 'easeInOut', customBezier = null, onChange }) {
  const wrap = el('div', { className: 'anim-easing-picker' });
  const select = el(
    'select',
    {
      className: 'anim-select',
      'aria-label': 'Curva de suavização',
      onChange: () => {
        const nextId = select.value;
        updatePreview(nextId, customBezier);
        onChange?.(nextId, nextId === 'custom' ? (customBezier || [0.25, 0.85, 0.35, 1]) : null);
      },
    },
    EASING_LIST.map((item) => el('option', { value: item.id, selected: item.id === value }, item.label))
  );
  select.value = value;

  const previewSvg = svgEl('svg', {
    width: 34,
    height: 22,
    viewBox: '0 0 34 22',
    class: 'anim-easing-svg',
    'aria-hidden': 'true',
  });
  const previewPath = svgEl('path', {
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': 2,
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
  });
  previewSvg.appendChild(previewPath);

  function updatePreview(id, bz) {
    previewPath.setAttribute('d', buildEasingPreviewPath(id, bz, 34, 22, 3));
  }
  updatePreview(value, customBezier);

  wrap.append(previewSvg, select);
  return wrap;
}

export function buildParamControlRow({
  desc,
  value,
  baseValue,
  strokeWidth = 4,
  hasTrack,
  keyframeAtPlayhead,
  isFocused,
  vertexEditMode = false,
  activeVertexRef = null,
  onToggleVertexMode,
  onSelectVertex,
  onFocus,
  onChange,
  onToggleKeyframe,
  onReset,
}) {
  const isDiffFromBase = desc.type === 'pathD'
    ? String(value ?? '').trim() !== String(baseValue ?? '').trim()
    : desc.type === 'widthProfile'
    ? JSON.stringify(value || []) !== JSON.stringify(baseValue || [])
    : value !== baseValue;
  const row = el('div', {
    className: `anim-param-row${desc.type === 'pathD' || desc.type === 'widthProfile' ? ' is-pathd' : ''}${isFocused ? ' is-focused' : ''}${hasTrack ? ' has-track' : ''}`,
    onClick: () => onFocus?.(desc.path),
  });

  const kfBtn = el(
    'button',
    {
      type: 'button',
      className: `anim-kf-btn${keyframeAtPlayhead ? ' is-active' : hasTrack ? ' has-track' : ''}`,
      title: keyframeAtPlayhead ? 'Remover keyframe neste tempo' : 'Adicionar keyframe neste tempo',
      'aria-label': keyframeAtPlayhead ? `Remover keyframe de ${desc.label}` : `Adicionar keyframe de ${desc.label}`,
      onClick: (e) => {
        e.stopPropagation();
        onToggleKeyframe?.(desc, value);
      },
    },
    icon(keyframeAtPlayhead ? 'diamondFilled' : 'diamond', 14)
  );

  const labelEl = el('div', { className: 'anim-param-label' }, [
    el('span', { className: 'anim-param-name' }, desc.label),
  ]);

  const readoutEl = el('span', { className: 'anim-param-readout' }, formatDisplayValue(desc, value));

  const resetBtn = el(
    'button',
    {
      type: 'button',
      className: 'anim-icon-btn-sm',
      title: 'Voltar ao valor original',
      'aria-label': `Restaurar ${desc.label}`,
      disabled: !isDiffFromBase && !hasTrack,
      onClick: (e) => {
        e.stopPropagation();
        onReset?.(desc, baseValue);
      },
    },
    icon('rotateCcw', 13)
  );

  const header = el('div', { className: 'anim-param-header' }, [
    kfBtn,
    labelEl,
    readoutEl,
    resetBtn,
  ]);

  const controlHost = el('div', { className: 'anim-param-control' });

  if (desc.type === 'number') {
    const min = desc.min ?? 0;
    const max = desc.max ?? 100;
    const step = desc.step ?? 1;
    const numVal = Number.isFinite(Number(value)) ? Number(value) : (desc.defaultVal ?? 0);

    const slider = el('input', {
      type: 'range',
      className: 'anim-slider',
      min: String(min),
      max: String(max),
      step: String(step),
      value: String(numVal),
      'aria-label': desc.label,
      onInput: (e) => {
        e.stopPropagation();
        const v = Number(slider.value);
        numInput.value = String(v);
        readoutEl.textContent = formatDisplayValue(desc, v);
        onChange?.(desc, v, false);
      },
      onChange: (e) => {
        e.stopPropagation();
        onChange?.(desc, Number(slider.value), true);
      },
    });

    const numInput = el('input', {
      type: 'number',
      className: 'anim-num-input',
      min: String(min),
      max: String(max),
      step: String(step),
      value: String(numVal),
      'aria-label': `${desc.label} (valor)`,
      onInput: (e) => {
        e.stopPropagation();
        const v = Number(numInput.value);
        if (!Number.isFinite(v)) return;
        slider.value = String(Math.max(min, Math.min(max, v)));
        readoutEl.textContent = formatDisplayValue(desc, v);
        onChange?.(desc, v, false);
      },
      onChange: (e) => {
        e.stopPropagation();
        const v = Number(numInput.value);
        if (Number.isFinite(v)) onChange?.(desc, v, true);
      },
    });

    controlHost.append(slider, numInput);
  } else if (desc.type === 'color') {
    const safeColor = /^#[0-9a-fA-F]{6}$/.test(String(value || '')) ? String(value) : '#3B82F6';
    const colorInput = el('input', {
      type: 'color',
      className: 'anim-color-input',
      value: safeColor,
      'aria-label': desc.label,
      onInput: (e) => {
        e.stopPropagation();
        hexInput.value = colorInput.value.toUpperCase();
        readoutEl.textContent = colorInput.value.toUpperCase();
        onChange?.(desc, colorInput.value, false);
      },
      onChange: (e) => {
        e.stopPropagation();
        onChange?.(desc, colorInput.value, true);
      },
    });

    const hexInput = el('input', {
      type: 'text',
      className: 'anim-text-input',
      value: String(value || safeColor).toUpperCase(),
      maxLength: 9,
      'aria-label': `${desc.label} (hex)`,
      onInput: (e) => {
        e.stopPropagation();
        const nextHex = hexInput.value.trim();
        if (/^#[0-9a-fA-F]{3,8}$/.test(nextHex)) {
          if (/^#[0-9a-fA-F]{6}$/.test(nextHex)) colorInput.value = nextHex;
          readoutEl.textContent = nextHex.toUpperCase();
          onChange?.(desc, nextHex, false);
        }
      },
      onChange: (e) => {
        e.stopPropagation();
        const nextHex = hexInput.value.trim();
        if (/^#[0-9a-fA-F]{3,8}$/.test(nextHex)) {
          if (/^#[0-9a-fA-F]{6}$/.test(nextHex)) colorInput.value = nextHex;
          readoutEl.textContent = nextHex.toUpperCase();
          onChange?.(desc, nextHex, true);
        }
      },
    });

    controlHost.append(colorInput, hexInput);
  } else if (desc.type === 'boolean') {
    const active = Boolean(value);
    const toggleBtn = el(
      'button',
      {
        type: 'button',
        className: `anim-toggle-btn${active ? ' is-on' : ''}`,
        role: 'switch',
        'aria-checked': String(active),
        onClick: (e) => {
          e.stopPropagation();
          const nextVal = !Boolean(value);
          readoutEl.textContent = formatDisplayValue(desc, nextVal);
          onChange?.(desc, nextVal, true);
        },
      },
      [el('span', { className: 'anim-toggle-thumb' }), el('span', { className: 'anim-toggle-label' }, active ? 'Ativo' : 'Inativo')]
    );
    controlHost.append(toggleBtn);
  } else if (desc.type === 'select') {
    const sel = el(
      'select',
      {
        className: 'anim-select',
        'aria-label': desc.label,
        onChange: (e) => {
          e.stopPropagation();
          readoutEl.textContent = formatDisplayValue(desc, sel.value);
          onChange?.(desc, sel.value, true);
        },
      },
      (desc.options || []).map((opt) => el('option', { value: opt.value, selected: opt.value === value }, opt.label))
    );
    sel.value = value ?? desc.defaultVal ?? '';
    controlHost.append(sel);
  } else if (desc.type === 'pathD') {
    const initialD = String(value ?? '');
    const wrap = el('div', { className: 'anim-pathd-wrap' });
    const statusEl = el('div', { className: 'anim-pathd-status' }, 'Edite o atributo d e aplique (Ctrl+Enter).');

    const setStatus = (msg, isError = false) => {
      statusEl.textContent = msg;
      statusEl.classList.toggle('is-error', Boolean(isError));
    };

    const probeObj = { kind: 'path', transform: { x: 0, y: 0, width: 1, height: 1, rotation: 0 } };

    const textarea = el('textarea', {
      className: 'anim-pathd-input',
      rows: 4,
      spellcheck: 'false',
      placeholder: 'M 0 0 L 120 0 L 120 80 Z',
      'aria-label': 'Editor de Path SVG (d)',
      value: initialD,
      onClick: (e) => e.stopPropagation(),
      onPointerdown: (e) => e.stopPropagation(),
      onInput: (e) => {
        e.stopPropagation();
        const raw = textarea.value.trim();
        readoutEl.textContent = formatDisplayValue(desc, raw);
        if (!raw) return;
        const res = applySvgPathDToObject(probeObj, raw, { worldCoords: false, normalizeBounds: false });
        if (res.ok) {
          const cleanD = formatPathDReadable(res.nextObj, { precision: 2, worldCoords: false, multiline: false });
          setStatus(`${res.anchorCount} nós · prévia ao vivo.`, false);
          onChange?.(desc, cleanD, false);
        } else {
          setStatus(res.error || 'Path SVG inválido.', true);
        }
      },
      onKeydown: (e) => {
        e.stopPropagation();
        if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
          e.preventDefault();
          applyEdit();
        }
      },
    });
    textarea.value = initialD;

    const applyEdit = () => {
      const nextRaw = textarea.value.trim();
      const res = applySvgPathDToObject(probeObj, nextRaw, { worldCoords: false, normalizeBounds: false });
      if (!res.ok) {
        setStatus(res.error || 'Path SVG inválido.', true);
        return;
      }
      const cleanD = formatPathDReadable(res.nextObj, { precision: 2, worldCoords: false, multiline: false });
      textarea.value = cleanD;
      readoutEl.textContent = formatDisplayValue(desc, cleanD);
      setStatus(`${res.anchorCount} nós · ${res.subpathCount} subpath(s) aplicado(s).`, false);
      onChange?.(desc, cleanD, true);
    };

    const applyBtn = el(
      'button',
      {
        type: 'button',
        className: 'anim-pathd-btn is-primary',
        onClick: (e) => {
          e.stopPropagation();
          applyEdit();
        },
      },
      'Aplicar'
    );

    const formatBtn = el(
      'button',
      {
        type: 'button',
        className: 'anim-pathd-btn',
        onClick: (e) => {
          e.stopPropagation();
          const res = applySvgPathDToObject(probeObj, textarea.value.trim(), { worldCoords: false, normalizeBounds: false });
          if (!res.ok) {
            setStatus(res.error || 'Path inválido para formatar.', true);
            return;
          }
          textarea.value = formatPathDReadable(res.nextObj, { precision: 2, worldCoords: false, multiline: true });
          setStatus(`Formatado (${res.anchorCount} nós).`, false);
        },
      },
      'Formatar'
    );

    const copyBtn = el(
      'button',
      {
        type: 'button',
        className: 'anim-pathd-btn',
        onClick: async (e) => {
          e.stopPropagation();
          const txt = textarea.value.trim();
          try {
            if (navigator.clipboard?.writeText) {
              await navigator.clipboard.writeText(txt);
            } else {
              textarea.select();
              document.execCommand?.('copy');
            }
            setStatus('Path copiado!', false);
          } catch {
            setStatus('Não foi possível copiar automaticamente.', true);
          }
        },
      },
      'Copiar'
    );

    const stageToggleBtn = el(
      'button',
      {
        type: 'button',
        className: `anim-pathd-btn anim-pathd-stage-btn${vertexEditMode ? ' is-active' : ''}`,
        onClick: (e) => {
          e.stopPropagation();
          onToggleVertexMode?.();
        },
      },
      [icon('nodeSelect', 13), el('span', {}, vertexEditMode ? 'Concluir vértices' : 'Editar vértices no palco')]
    );

    const parsedSubs = svgPathToSubpaths(initialD).map((sp) => ({
      closed: Boolean(sp.closed),
      anchors: (sp.anchors || []).map((a) => ({
        x: Math.round((Number(a.x) || 0) * 100) / 100,
        y: Math.round((Number(a.y) || 0) * 100) / 100,
        inHandle: a.inHandle ? { x: Number(a.inHandle.x) || 0, y: Number(a.inHandle.y) || 0 } : null,
        outHandle: a.outHandle ? { x: Number(a.outHandle.x) || 0, y: Number(a.outHandle.y) || 0 } : null,
      })),
    }));

    const verticesWrap = el('div', { className: 'anim-pathd-vertices' });
    const verticesHead = el('div', { className: 'anim-pathd-vertices-head' });
    const totalAnchors = parsedSubs.reduce((sum, sp) => sum + sp.anchors.length, 0);

    const addVertexBtn = el(
      'button',
      {
        type: 'button',
        className: 'anim-vertex-mini-btn',
        title: 'Subdividir o maior segmento e adicionar um vértice',
        disabled: parsedSubs.length === 0,
        onClick: (e) => {
          e.stopPropagation();
          if (parsedSubs.length === 0) return;
          const targetIdx = activeVertexRef?.subpathIndex ?? 0;
          const spIdx = Math.max(0, Math.min(parsedSubs.length - 1, targetIdx));
          parsedSubs[spIdx] = resampleSubpathToCount(parsedSubs[spIdx], parsedSubs[spIdx].anchors.length + 1);
          const nextD = formatSubpathsToD(parsedSubs, 2);
          textarea.value = nextD;
          readoutEl.textContent = formatDisplayValue(desc, nextD);
          onChange?.(desc, nextD, true);
        },
      },
      [icon('plus', 12), el('span', {}, 'Vértice')]
    );

    const removeVertexBtn = el(
      'button',
      {
        type: 'button',
        className: 'anim-vertex-mini-btn',
        title: 'Remover o último vértice do subcaminho',
        disabled: parsedSubs.length === 0 || parsedSubs[Math.max(0, Math.min(parsedSubs.length - 1, activeVertexRef?.subpathIndex ?? 0))]?.anchors.length <= 2,
        onClick: (e) => {
          e.stopPropagation();
          if (parsedSubs.length === 0) return;
          const spIdx = Math.max(0, Math.min(parsedSubs.length - 1, activeVertexRef?.subpathIndex ?? 0));
          const sp = parsedSubs[spIdx];
          if (!sp || sp.anchors.length <= 2) return;
          const rmIdx = activeVertexRef && activeVertexRef.subpathIndex === spIdx && activeVertexRef.anchorIndex < sp.anchors.length
            ? activeVertexRef.anchorIndex
            : sp.anchors.length - 1;
          sp.anchors.splice(rmIdx, 1);
          const nextD = formatSubpathsToD(parsedSubs, 2);
          textarea.value = nextD;
          readoutEl.textContent = formatDisplayValue(desc, nextD);
          onSelectVertex?.(null);
          onChange?.(desc, nextD, true);
        },
      },
      [icon('minus', 12), el('span', {}, 'Vértice')]
    );

    verticesHead.append(
      el('span', { className: 'anim-pathd-vertices-title' }, `Vértices (${totalAnchors})`),
      el('div', { className: 'anim-pathd-vertices-tools' }, [addVertexBtn, removeVertexBtn])
    );

    const verticesList = el('div', { className: 'anim-pathd-vertices-list' });
    parsedSubs.forEach((sp, sIdx) => {
      sp.anchors.forEach((anc, aIdx) => {
        const isAct = Boolean(activeVertexRef && activeVertexRef.subpathIndex === sIdx && activeVertexRef.anchorIndex === aIdx);
        const tagText = parsedSubs.length > 1 ? `S${sIdx + 1}·V${aIdx}` : `V${aIdx}`;

        const makeCoordInput = (axis) => {
          const inp = el('input', {
            type: 'number',
            className: 'anim-vertex-num',
            step: '1',
            value: String(Math.round((Number(anc[axis]) || 0) * 10) / 10),
            'aria-label': `${tagText} ${axis.toUpperCase()}`,
            onClick: (e) => e.stopPropagation(),
            onPointerdown: (e) => e.stopPropagation(),
            onFocus: (e) => {
              e.stopPropagation();
              onSelectVertex?.({ subpathIndex: sIdx, anchorIndex: aIdx });
            },
            onKeydown: (e) => {
              e.stopPropagation();
              if (e.key === 'Enter') {
                e.preventDefault();
                inp.blur();
              }
            },
            onInput: (e) => {
              e.stopPropagation();
              const nextVal = Number(inp.value);
              if (!Number.isFinite(nextVal)) return;
              const prevVal = Number(anc[axis]) || 0;
              const delta = nextVal - prevVal;
              anc[axis] = nextVal;
              if (anc.inHandle) anc.inHandle[axis] = Math.round((anc.inHandle[axis] + delta) * 100) / 100;
              if (anc.outHandle) anc.outHandle[axis] = Math.round((anc.outHandle[axis] + delta) * 100) / 100;
              const nextD = formatSubpathsToD(parsedSubs, 2);
              textarea.value = nextD;
              readoutEl.textContent = formatDisplayValue(desc, nextD);
              onChange?.(desc, nextD, false);
            },
            onChange: (e) => {
              e.stopPropagation();
              const nextVal = Number(inp.value);
              if (!Number.isFinite(nextVal)) return;
              const nextD = formatSubpathsToD(parsedSubs, 2);
              textarea.value = nextD;
              readoutEl.textContent = formatDisplayValue(desc, nextD);
              onChange?.(desc, nextD, true);
            },
          });
          inp.value = String(Math.round((Number(anc[axis]) || 0) * 10) / 10);
          return inp;
        };

        const vRow = el(
          'div',
          {
            className: `anim-vertex-row${isAct ? ' is-active' : ''}`,
            onClick: (e) => {
              e.stopPropagation();
              onSelectVertex?.({ subpathIndex: sIdx, anchorIndex: aIdx });
            },
          },
          [
            el('span', { className: 'anim-vertex-tag' }, tagText),
            el('label', { className: 'anim-vertex-field' }, [el('span', {}, 'X'), makeCoordInput('x')]),
            el('label', { className: 'anim-vertex-field' }, [el('span', {}, 'Y'), makeCoordInput('y')]),
          ]
        );
        verticesList.appendChild(vRow);
      });
    });

    if (totalAnchors > 0) {
      verticesWrap.append(verticesHead, verticesList);
    }

    const actions = el('div', { className: 'anim-pathd-actions' }, [applyBtn, formatBtn, copyBtn]);
    wrap.append(stageToggleBtn, verticesWrap, textarea, statusEl, actions);
    controlHost.append(wrap);
  } else if (desc.type === 'widthProfile') {
    const safeStrokeW = Math.max(0.5, Number(strokeWidth) || 4);
    const baseHalf = Math.max(0.5, safeStrokeW * 0.5);
    const normalizePts = (raw) => {
      const src = Array.isArray(raw) && raw.length >= 2
        ? raw
        : [
            { t: 0, widthLeft: Number(baseHalf.toFixed(2)), widthRight: Number(baseHalf.toFixed(2)) },
            { t: 1, widthLeft: Number(baseHalf.toFixed(2)), widthRight: Number(baseHalf.toFixed(2)) },
          ];
      return src
        .map((pt) => ({
          t: Math.max(0, Math.min(1, Number(pt.t) || 0)),
          widthLeft: Math.max(0, Math.min(200, Number(pt.widthLeft ?? baseHalf))),
          widthRight: Math.max(0, Math.min(200, Number(pt.widthRight ?? baseHalf))),
        }))
        .sort((a, b) => a.t - b.t);
    };

    const points = normalizePts(value);
    const wrap = el('div', { className: 'anim-wprof-wrap' });

    // Live SVG taper preview
    const prevW = 240;
    const prevH = 44;
    const prevSvg = svgEl('svg', {
      viewBox: `0 0 ${prevW} ${prevH}`,
      class: 'anim-wprof-preview',
      'aria-hidden': 'true',
    });
    const prevPath = svgEl('path', { fill: 'rgba(37, 99, 235, 0.22)', stroke: '#2563EB', 'stroke-width': 1.5 });
    const prevMid = svgEl('line', { x1: 6, y1: prevH / 2, x2: prevW - 6, y2: prevH / 2, stroke: 'rgba(37, 99, 235, 0.4)', 'stroke-dasharray': '3 3', 'stroke-width': 1 });
    prevSvg.append(prevMid, prevPath);

    const drawPreview = (pts) => {
      const sorted = normalizePts(pts);
      const maxW = Math.max(baseHalf * 1.2, 1.2, ...sorted.map((p) => Math.max(p.widthLeft, p.widthRight)));
      const midY = prevH / 2;
      const scaleY = (prevH * 0.4) / maxW;
      const xOf = (t) => 8 + t * (prevW - 16);
      const top = sorted.map((p) => `${xOf(p.t).toFixed(1)} ${(midY - p.widthLeft * scaleY).toFixed(1)}`);
      const bot = [...sorted].reverse().map((p) => `${xOf(p.t).toFixed(1)} ${(midY + p.widthRight * scaleY).toFixed(1)}`);
      prevPath.setAttribute('d', `M ${top.join(' L ')} L ${bot.join(' L ')} Z`);
    };
    drawPreview(points);

    const presetSel = el(
      'select',
      {
        className: 'anim-select',
        'aria-label': 'Preset de largura variável',
        onClick: (e) => e.stopPropagation(),
        onChange: (e) => {
          e.stopPropagation();
          const pr = WIDTH_PROFILE_PRESETS.find((item) => item.id === presetSel.value);
          if (!pr) return;
          const scaled = pr.id === 'uniform'
            ? []
            : (applyWidthProfilePreset({ stroke: { width: safeStrokeW } }, pr.id) || []).map((pt) => ({
                t: Number(pt.t.toFixed(3)),
                widthLeft: Number(Math.min(200, pt.widthLeft).toFixed(2)),
                widthRight: Number(Math.min(200, pt.widthRight).toFixed(2)),
              }));
          drawPreview(scaled);
          readoutEl.textContent = formatDisplayValue(desc, scaled);
          onChange?.(desc, scaled, true);
        },
      },
      [
        el('option', { value: '' }, 'Escolher preset...'),
        ...WIDTH_PROFILE_PRESETS.map((pr) => el('option', { value: pr.id }, pr.label)),
      ]
    );

    const ptsHead = el('div', { className: 'anim-pathd-vertices-head' });
    const addPtBtn = el(
      'button',
      {
        type: 'button',
        className: 'anim-vertex-mini-btn',
        onClick: (e) => {
          e.stopPropagation();
          const sorted = normalizePts(points);
          let bestIdx = 0;
          let bestGap = -1;
          for (let i = 0; i < sorted.length - 1; i++) {
            const gap = sorted[i + 1].t - sorted[i].t;
            if (gap > bestGap) {
              bestGap = gap;
              bestIdx = i;
            }
          }
          const a = sorted[bestIdx];
          const b = sorted[bestIdx + 1] || a;
          sorted.push({
            t: Number(((a.t + b.t) * 0.5).toFixed(3)),
            widthLeft: Number(((a.widthLeft + b.widthLeft) * 0.5).toFixed(2)),
            widthRight: Number(((a.widthRight + b.widthRight) * 0.5).toFixed(2)),
          });
          sorted.sort((x, y) => x.t - y.t);
          onChange?.(desc, sorted, true);
        },
      },
      [icon('plus', 12), el('span', {}, 'Ponto')]
    );
    const removePtBtn = el(
      'button',
      {
        type: 'button',
        className: 'anim-vertex-mini-btn',
        disabled: points.length <= 2,
        onClick: (e) => {
          e.stopPropagation();
          if (points.length <= 2) return;
          const nextPts = points.slice(0, -1);
          nextPts[nextPts.length - 1] = { ...nextPts[nextPts.length - 1], t: 1 };
          onChange?.(desc, nextPts, true);
        },
      },
      [icon('minus', 12), el('span', {}, 'Ponto')]
    );
    ptsHead.append(
      el('span', { className: 'anim-pathd-vertices-title' }, `Pontos (${points.length})`),
      el('div', { className: 'anim-pathd-vertices-tools' }, [addPtBtn, removePtBtn])
    );

    const ptsList = el('div', { className: 'anim-pathd-vertices-list' });
    points.forEach((pt, idx) => {
      const makeField = (label, key, min, max, step, displayMul = 1) => {
        const inp = el('input', {
          type: 'number',
          className: 'anim-vertex-num',
          min: String(min),
          max: String(max),
          step: String(step),
          value: String(Number((pt[key] * displayMul).toFixed(displayMul === 100 ? 0 : 2))),
          'aria-label': `Ponto ${idx + 1} ${label}`,
          onClick: (e) => e.stopPropagation(),
          onPointerdown: (e) => e.stopPropagation(),
          onKeydown: (e) => {
            e.stopPropagation();
            if (e.key === 'Enter') {
              e.preventDefault();
              inp.blur();
            }
          },
          onInput: (e) => {
            e.stopPropagation();
            const rawNum = Number(inp.value);
            if (!Number.isFinite(rawNum)) return;
            pt[key] = Math.max(min / displayMul, Math.min(max / displayMul, rawNum / displayMul));
            drawPreview(points);
            readoutEl.textContent = formatDisplayValue(desc, points);
            onChange?.(desc, points.map((p) => ({ ...p })), false);
          },
          onChange: (e) => {
            e.stopPropagation();
            const rawNum = Number(inp.value);
            if (!Number.isFinite(rawNum)) return;
            pt[key] = Math.max(min / displayMul, Math.min(max / displayMul, rawNum / displayMul));
            drawPreview(points);
            onChange?.(desc, points.map((p) => ({ ...p })).sort((a, b) => a.t - b.t), true);
          },
        });
        inp.value = String(Number((pt[key] * displayMul).toFixed(displayMul === 100 ? 0 : 2)));
        return el('label', { className: 'anim-vertex-field' }, [el('span', {}, label), inp]);
      };
      ptsList.appendChild(
        el('div', { className: 'anim-vertex-row' }, [
          makeField('%', 't', 0, 100, 1, 100),
          makeField('E', 'widthLeft', 0, 200, 0.5, 1),
          makeField('D', 'widthRight', 0, 200, 0.5, 1),
        ])
      );
    });

    wrap.append(prevSvg, presetSel, ptsHead, ptsList);
    controlHost.append(wrap);
  }

  row.append(header, controlHost);
  return row;
}
