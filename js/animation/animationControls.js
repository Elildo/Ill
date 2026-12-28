/**
 * Reusable Liquid Glass Light parameter control builders for the Animation Studio.
 * Every interactive button/input respects mobile 44px touch targets and tabular numerals.
 */

import { el, svgEl } from '../core/dom.js';
import { icon } from '../ui/icons.js';
import { buildEasingPreviewPath, EASING_LIST } from './animationEasings.js';

function formatDisplayValue(desc, rawVal) {
  if (desc.type === 'boolean') return rawVal ? 'Ativo' : 'Inativo';
  if (desc.type === 'color') return String(rawVal || '#000000').toUpperCase();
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

export function buildEasingPicker({ value = 'easeInOut', customBezier = null, onChange, onOpenEditor }) {
  const wrap = el('div', { className: 'anim-easing-picker' });
  const select = el(
    'select',
    {
      className: 'anim-select',
      'aria-label': 'Curva de suavização',
      onChange: () => {
        const nextId = select.value;
        const nextBezier = nextId === 'custom' ? (customBezier || [0.25, 0.85, 0.35, 1]) : null;
        updatePreview(nextId, nextBezier);
        onChange?.(nextId, nextBezier);
        if (nextId === 'custom' && onOpenEditor) {
          onOpenEditor(nextId, nextBezier);
        }
      },
    },
    EASING_LIST.map((item) => el('option', { value: item.id, selected: item.id === value }, item.label))
  );
  select.value = value;

  const previewSvg = svgEl('svg', {
    width: 30,
    height: 20,
    viewBox: '0 0 30 20',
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
    previewPath.setAttribute('d', buildEasingPreviewPath(id, bz, 30, 20, 3));
  }
  updatePreview(value, customBezier);

  const editBtn = el(
    'button',
    {
      type: 'button',
      className: `anim-easing-edit-btn${value === 'custom' ? ' is-custom' : ''}`,
      title: 'Editar curva Bézier cúbica',
      'aria-label': 'Editar curva Bézier cúbica',
      onClick: (e) => {
        e.stopPropagation();
        onOpenEditor?.(value, customBezier);
      },
    },
    [previewSvg]
  );

  wrap.append(editBtn, select);
  return wrap;
}

export function buildParamControlRow({
  desc,
  value,
  baseValue,
  hasTrack,
  keyframeAtPlayhead,
  isFocused,
  onFocus,
  onChange,
  onToggleKeyframe,
  onReset,
}) {
  const isDiffFromBase = value !== baseValue;
  const row = el('div', {
    className: `anim-param-row${isFocused ? ' is-focused' : ''}${hasTrack ? ' has-track' : ''}`,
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
  }

  row.append(header, controlHost);
  return row;
}
