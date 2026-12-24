import { cloneDeep } from '../core/objectManager.js';
import { formatHex, parseColorString, rgbToHsl } from './colorEngine.js';
import { generateColorHarmony } from './colorHarmonyEngine.js';

function normalizeHex(val) {
  if (!val || val === 'none' || val === 'transparent') return null;
  const parsed = parseColorString(val);
  if (!parsed) return null;
  return formatHex(parsed).toUpperCase();
}

export function isNeutralColor(hex, threshold = 16) {
  const p = parseColorString(hex);
  if (!p) return false;
  const hsl = rgbToHsl(p.r, p.g, p.b);
  return hsl.l <= threshold || hsl.l >= 100 - threshold || hsl.s <= 6;
}

export function toGrayscaleHex(hex) {
  const p = parseColorString(hex);
  if (!p) return hex;
  const lum = Math.round(0.2126 * p.r + 0.7152 * p.g + 0.0722 * p.b);
  return formatHex({ r: lum, g: lum, b: lum }).toUpperCase();
}

export function invertColorHex(hex) {
  const p = parseColorString(hex);
  if (!p) return hex;
  return formatHex({ r: 255 - p.r, g: 255 - p.g, b: 255 - p.b }).toUpperCase();
}

function collectTargetObjects(doc, selectedIds) {
  const result = [];
  const visited = new Set();
  const rootIds = (selectedIds && selectedIds.length > 0)
    ? selectedIds
    : Object.keys(doc?.objects || {});

  const walk = (id) => {
    if (!id || visited.has(id)) return;
    const obj = doc?.objects?.[id];
    if (!obj) return;
    visited.add(id);
    result.push(obj);
    if (obj.kind === 'group' && Array.isArray(obj.childIds)) {
      obj.childIds.forEach(walk);
    }
  };
  rootIds.forEach(walk);
  return result;
}

/**
 * Extracts all unique colors from selected objects (or entire document),
 * counting usages across solid fills, strokes, gradient stops, and rich text.
 */
export function extractArtworkPalette(doc, selectedIds = []) {
  const objects = collectTargetObjects(doc, selectedIds);
  const map = new Map();

  const record = (raw, source) => {
    const hex = normalizeHex(raw);
    if (!hex) return;
    if (!map.has(hex)) {
      map.set(hex, { color: hex, count: 0, sources: new Set() });
    }
    const entry = map.get(hex);
    entry.count += 1;
    entry.sources.add(source);
  };

  for (const obj of objects) {
    if (obj.fill?.type === 'solid' && obj.fill.color) {
      record(obj.fill.color, 'fill');
    }
    if ((obj.fill?.type === 'linear' || obj.fill?.type === 'radial') && Array.isArray(obj.fill.gradientStops)) {
      obj.fill.gradientStops.forEach((s) => record(s.color, 'gradient'));
    }
    if (obj.stroke?.width > 0 && obj.stroke?.color) {
      record(obj.stroke.color, 'stroke');
    }
    if (obj.kind === 'text' && obj.text) {
      if (obj.text.color) record(obj.text.color, 'text');
      (obj.text.styledRuns || []).forEach((run) => {
        if (run?.color) record(run.color, 'text');
      });
    }
  }

  return Array.from(map.values())
    .map((e) => ({ color: e.color, count: e.count, sources: Array.from(e.sources) }))
    .sort((a, b) => b.count - a.count);
}

/**
 * Generates a color replacement map from a color harmony rule.
 */
export function buildHarmonyReplacementMap(paletteEntries, baseHex, ruleId = 'complementary', preserveNeutrals = true) {
  const harmony = generateColorHarmony(baseHex, ruleId);
  const swatches = (harmony?.colors || []).map((s) => s.hex.toUpperCase());
  if (swatches.length === 0) return {};

  const map = {};
  let nonNeutralIdx = 0;
  for (const entry of paletteEntries) {
    const src = entry.color.toUpperCase();
    if (preserveNeutrals && isNeutralColor(src)) {
      map[src] = src;
    } else {
      map[src] = swatches[nonNeutralIdx % swatches.length];
      nonNeutralIdx += 1;
    }
  }
  return map;
}

/**
 * Builds a transform replacement map for grayscale or invert presets.
 */
export function buildPresetReplacementMap(paletteEntries, preset = 'grayscale', preserveNeutrals = true) {
  const map = {};
  for (const entry of paletteEntries) {
    const src = entry.color.toUpperCase();
    if (preserveNeutrals && isNeutralColor(src)) {
      map[src] = src;
      continue;
    }
    if (preset === 'grayscale') {
      map[src] = toGrayscaleHex(src);
    } else if (preset === 'invert') {
      map[src] = invertColorHex(src);
    } else {
      map[src] = src;
    }
  }
  return map;
}

/**
 * Applies a color replacement map cleanly across fills, strokes, gradient stops, and text
 * without altering gradient geometry, stops offsets, or opacities.
 */
export function applyRecolorMapToDoc(doc, selectedIds, replacementMap, options = {}) {
  const nextDoc = cloneDeep(doc);
  const preserveNeutrals = Boolean(options.preserveNeutrals);
  const normalizedMap = {};
  Object.entries(replacementMap || {}).forEach(([from, to]) => {
    const f = normalizeHex(from);
    const t = normalizeHex(to);
    if (f && t) normalizedMap[f] = t;
  });

  const remap = (raw) => {
    const hex = normalizeHex(raw);
    if (!hex) return raw;
    if (preserveNeutrals && isNeutralColor(hex)) return raw;
    return normalizedMap[hex] || raw;
  };

  const objects = collectTargetObjects(nextDoc, selectedIds);
  let replacedCount = 0;

  for (const obj of objects) {
    if (obj.fill?.type === 'solid' && obj.fill.color) {
      const next = remap(obj.fill.color);
      if (next !== obj.fill.color) {
        obj.fill.color = next;
        replacedCount += 1;
      }
    }
    if ((obj.fill?.type === 'linear' || obj.fill?.type === 'radial') && Array.isArray(obj.fill.gradientStops)) {
      obj.fill.gradientStops.forEach((s) => {
        const next = remap(s.color);
        if (next !== s.color) {
          s.color = next;
          replacedCount += 1;
        }
      });
    }
    if (obj.stroke?.width > 0 && obj.stroke?.color) {
      const next = remap(obj.stroke.color);
      if (next !== obj.stroke.color) {
        obj.stroke.color = next;
        replacedCount += 1;
      }
    }
    if (obj.kind === 'text' && obj.text) {
      if (obj.text.color) {
        const next = remap(obj.text.color);
        if (next !== obj.text.color) {
          obj.text.color = next;
          replacedCount += 1;
        }
      }
      (obj.text.styledRuns || []).forEach((run) => {
        if (run?.color) {
          const next = remap(run.color);
          if (next !== run.color) {
            run.color = next;
            replacedCount += 1;
          }
        }
      });
    }
  }

  return { ok: replacedCount > 0, nextDoc, replacedCount };
}
