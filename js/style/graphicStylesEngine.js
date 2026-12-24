import { createId } from '../core/id.js';
import { cloneDeep } from '../core/objectManager.js';

const STORAGE_KEY = 'vecstudio_graphic_styles_v1';

export const DEFAULT_GRAPHIC_STYLES = [
  {
    id: 'gstyle_aurora_glass',
    name: 'Aurora Violeta',
    builtIn: true,
    createdAt: 0,
    fill: {
      type: 'linear',
      color: '#7C6EF7',
      opacity: 1,
      gradientAngle: 135,
      gradientStops: [
        { offset: 0, color: '#7C6EF7', opacity: 1 },
        { offset: 1, color: '#38BDF8', opacity: 1 },
      ],
    },
    stroke: { color: '#FFFFFF', width: 2, opacity: 0.45, dashArray: '', lineCap: 'round', lineJoin: 'round' },
    opacity: 1,
    blendMode: 'normal',
    effects: [{ id: 'eff_shadow_1', type: 'dropShadow', enabled: true, offsetX: 0, offsetY: 8, blur: 18, color: '#4C1D95', opacity: 0.42 }],
  },
  {
    id: 'gstyle_sunset_badge',
    name: 'Pôr do Sol',
    builtIn: true,
    createdAt: 0,
    fill: {
      type: 'linear',
      color: '#F97316',
      opacity: 1,
      gradientAngle: 45,
      gradientStops: [
        { offset: 0, color: '#F97316', opacity: 1 },
        { offset: 1, color: '#EC4899', opacity: 1 },
      ],
    },
    stroke: { color: '#FFF7ED', width: 2.5, opacity: 0.75, dashArray: '', lineCap: 'round', lineJoin: 'round' },
    opacity: 1,
    blendMode: 'normal',
    effects: [{ id: 'eff_shadow_2', type: 'dropShadow', enabled: true, offsetX: 0, offsetY: 6, blur: 14, color: '#9D174D', opacity: 0.35 }],
  },
  {
    id: 'gstyle_neon_outline',
    name: 'Contorno Neon',
    builtIn: true,
    createdAt: 0,
    fill: { type: 'solid', color: '#0F172A', opacity: 0.92 },
    stroke: { color: '#22D3EE', width: 3, opacity: 1, dashArray: '', lineCap: 'round', lineJoin: 'round' },
    opacity: 1,
    blendMode: 'normal',
    effects: [{ id: 'eff_shadow_3', type: 'dropShadow', enabled: true, offsetX: 0, offsetY: 0, blur: 14, color: '#22D3EE', opacity: 0.75 }],
  },
  {
    id: 'gstyle_editorial_ink',
    name: 'Editorial Tinta',
    builtIn: true,
    createdAt: 0,
    fill: { type: 'solid', color: '#F8FAFC', opacity: 1 },
    stroke: { color: '#0F172A', width: 2.5, opacity: 1, dashArray: '', lineCap: 'square', lineJoin: 'miter' },
    opacity: 1,
    blendMode: 'normal',
    effects: [{ id: 'eff_shadow_4', type: 'dropShadow', enabled: true, offsetX: 4, offsetY: 4, blur: 0, color: '#0F172A', opacity: 0.95 }],
  },
];

function safeStorage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export function loadGraphicStyles() {
  const store = safeStorage();
  let custom = [];
  if (store) {
    try {
      const raw = store.getItem(STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      if (Array.isArray(parsed)) custom = parsed.filter((s) => s && s.id && s.name);
    } catch {
      custom = [];
    }
  }
  return [...custom, ...DEFAULT_GRAPHIC_STYLES];
}

export function saveCustomGraphicStyles(styles) {
  const store = safeStorage();
  if (!store) return;
  const customOnly = (styles || []).filter((s) => s && !s.builtIn);
  try {
    store.setItem(STORAGE_KEY, JSON.stringify(customOnly));
  } catch {
    // Ignore storage quota errors safely
  }
}

/**
 * Captures the complete visual appearance (fill + stroke + opacity + blendMode + effects)
 * of a document object as a reusable Graphic Style preset.
 */
export function captureGraphicStyle(obj, name = 'Estilo salvo') {
  if (!obj) return null;
  const cleanName = String(name || 'Estilo salvo').trim().slice(0, 48) || 'Estilo salvo';
  return {
    id: createId('gstyle'),
    name: cleanName,
    builtIn: false,
    createdAt: Date.now(),
    fill: cloneDeep(obj.fill || { type: 'none', color: '#7C6EF7', opacity: 1 }),
    stroke: cloneDeep(obj.stroke || { color: '#000000', width: 0, opacity: 1 }),
    opacity: typeof obj.opacity === 'number' ? obj.opacity : 1,
    blendMode: obj.blendMode || 'normal',
    effects: Array.isArray(obj.effects) ? cloneDeep(obj.effects) : [],
  };
}

/**
 * Applies a saved Graphic Style non-destructively onto a cloned object.
 */
export function applyGraphicStyleToObject(obj, style) {
  if (!obj || !style) return obj;
  const next = cloneDeep(obj);
  if (style.fill) next.fill = cloneDeep(style.fill);
  if (style.stroke) next.stroke = cloneDeep(style.stroke);
  if (typeof style.opacity === 'number') next.opacity = style.opacity;
  if (style.blendMode) next.blendMode = style.blendMode;
  if (Array.isArray(style.effects)) {
    next.effects = style.effects.map((eff) => ({ ...cloneDeep(eff), id: createId('eff') }));
  }
  return next;
}

export function addGraphicStyleFromObject(obj, name) {
  const created = captureGraphicStyle(obj, name);
  if (!created) return { ok: false, styles: loadGraphicStyles(), style: null };
  const existing = loadGraphicStyles();
  const next = [created, ...existing];
  saveCustomGraphicStyles(next);
  return { ok: true, styles: next, style: created };
}

export function deleteGraphicStyle(styleId) {
  const existing = loadGraphicStyles();
  const next = existing.filter((s) => s.id !== styleId || s.builtIn);
  saveCustomGraphicStyles(next);
  return next;
}

export function renameGraphicStyle(styleId, newName) {
  const clean = String(newName || '').trim().slice(0, 48);
  if (!clean) return loadGraphicStyles();
  const next = loadGraphicStyles().map((s) =>
    s.id === styleId && !s.builtIn ? { ...s, name: clean } : s
  );
  saveCustomGraphicStyles(next);
  return next;
}
