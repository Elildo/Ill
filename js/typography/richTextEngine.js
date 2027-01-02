import { createId } from '../core/id.js';

export const MIXED = '__MIXED__';

export function isMixed(val) {
  return val === MIXED;
}

export const RUN_STYLE_KEYS = [
  'fontFamily',
  'fontSize',
  'fontWeight',
  'fontStyle',
  'bold',
  'italic',
  'underline',
  'strikethrough',
  'decorationStyle',
  'decorationColor',
  'color',
  'fillType',
  'gradientFrom',
  'gradientTo',
  'gradientAngle',
  'backgroundColor',
  'backgroundPadding',
  'backgroundRadius',
  'backgroundAlignX',
  'backgroundAlignY',
  'letterSpacing',
  'wordSpacing',
  'kerning',
  'scaleX',
  'scaleY',
  'skewX',
  'baselineShift',
  'opacity',
  'strokeColor',
  'strokeWidth',
  'glowColor',
  'glowBlur',
  'script',
  'caseTransform',
  'smallCaps',
  'link',
];

export const DEFAULT_RICH_STYLE = {
  fontFamily: 'Plus Jakarta Sans',
  fontSize: 36,
  fontWeight: 600,
  fontStyle: 'normal',
  bold: false,
  italic: false,
  underline: false,
  strikethrough: false,
  decorationStyle: 'solid',
  decorationColor: null,
  color: '#F8FAFC',
  fillType: 'solid',
  gradientFrom: '#A78BFA',
  gradientTo: '#38BDF8',
  gradientAngle: 0,
  backgroundColor: null,
  backgroundPadding: 3,
  backgroundRadius: 3,
  backgroundAlignX: 'center',
  backgroundAlignY: 'middle',
  letterSpacing: 0,
  wordSpacing: 0,
  kerning: 'auto',
  scaleX: 100,
  scaleY: 100,
  skewX: 0,
  baselineShift: 0,
  opacity: 1,
  strokeColor: '#000000',
  strokeWidth: 0,
  glowColor: '#38BDF8',
  glowBlur: 0,
  script: 'normal',
  caseTransform: 'none',
  smallCaps: false,
  link: '',
};

const VALID_DECO_STYLES = new Set(['solid', 'double', 'dotted', 'dashed', 'wavy']);
const VALID_BG_ALIGN_X = new Set(['left', 'center', 'right']);
const VALID_BG_ALIGN_Y = new Set(['top', 'middle', 'bottom']);

export function getBaseTextStyle(text = {}) {
  const fontWeight = Number.isFinite(Number(text.fontWeight))
    ? Number(text.fontWeight)
    : text.bold
    ? 700
    : DEFAULT_RICH_STYLE.fontWeight;
  const bold = text.bold !== undefined ? Boolean(text.bold) : fontWeight >= 700;
  const fontStyle =
    text.fontStyle === 'italic' || text.fontStyle === 'oblique' || text.fontStyle === 'normal'
      ? text.fontStyle
      : text.italic
      ? 'italic'
      : 'normal';
  const italic = fontStyle === 'italic' || Boolean(text.italic && fontStyle !== 'oblique');

  return {
    fontFamily: text.fontFamily ?? DEFAULT_RICH_STYLE.fontFamily,
    fontSize: Number.isFinite(Number(text.fontSize)) ? Number(text.fontSize) : DEFAULT_RICH_STYLE.fontSize,
    fontWeight,
    fontStyle,
    bold,
    italic,
    underline: Boolean(text.underline),
    strikethrough: Boolean(text.strikethrough),
    decorationStyle: VALID_DECO_STYLES.has(text.decorationStyle) ? text.decorationStyle : 'solid',
    decorationColor: text.decorationColor ?? null,
    color: text.color ?? DEFAULT_RICH_STYLE.color,
    fillType: text.fillType === 'gradient' ? 'gradient' : 'solid',
    gradientFrom: text.gradientFrom ?? DEFAULT_RICH_STYLE.gradientFrom,
    gradientTo: text.gradientTo ?? DEFAULT_RICH_STYLE.gradientTo,
    gradientAngle: Number.isFinite(Number(text.gradientAngle)) ? Number(text.gradientAngle) : 0,
    backgroundColor: text.backgroundColor ?? null,
    backgroundPadding: Number.isFinite(Number(text.backgroundPadding)) ? Math.max(0, Math.min(1000, Number(text.backgroundPadding))) : DEFAULT_RICH_STYLE.backgroundPadding,
    backgroundRadius: Number.isFinite(Number(text.backgroundRadius)) ? Math.max(0, Math.min(20, Number(text.backgroundRadius))) : DEFAULT_RICH_STYLE.backgroundRadius,
    backgroundAlignX: VALID_BG_ALIGN_X.has(text.backgroundAlignX) ? text.backgroundAlignX : DEFAULT_RICH_STYLE.backgroundAlignX,
    backgroundAlignY: VALID_BG_ALIGN_Y.has(text.backgroundAlignY) ? text.backgroundAlignY : DEFAULT_RICH_STYLE.backgroundAlignY,
    letterSpacing: Number.isFinite(Number(text.letterSpacing)) ? Number(text.letterSpacing) : 0,
    wordSpacing: Number.isFinite(Number(text.wordSpacing)) ? Number(text.wordSpacing) : 0,
    kerning: text.kerning ?? 'auto',
    scaleX: Number.isFinite(Number(text.scaleX)) ? Number(text.scaleX) : 100,
    scaleY: Number.isFinite(Number(text.scaleY)) ? Number(text.scaleY) : 100,
    skewX: Number.isFinite(Number(text.skewX)) ? Math.max(-35, Math.min(35, Number(text.skewX))) : 0,
    baselineShift: Number.isFinite(Number(text.baselineShift)) ? Number(text.baselineShift) : 0,
    opacity: Number.isFinite(Number(text.opacity)) ? Math.max(0, Math.min(1, Number(text.opacity))) : 1,
    strokeColor: text.strokeColor ?? DEFAULT_RICH_STYLE.strokeColor,
    strokeWidth: Number.isFinite(Number(text.strokeWidth)) ? Math.max(0, Number(text.strokeWidth)) : 0,
    glowColor: text.glowColor ?? DEFAULT_RICH_STYLE.glowColor,
    glowBlur: Number.isFinite(Number(text.glowBlur)) ? Math.max(0, Math.min(24, Number(text.glowBlur))) : 0,
    script: text.script ?? 'normal',
    caseTransform: text.caseTransform ?? 'none',
    smallCaps: Boolean(text.smallCaps),
    link: text.link ?? '',
  };
}

export function normalizeStylePatch(patch = {}) {
  const out = {};
  for (const key of RUN_STYLE_KEYS) {
    if (patch[key] !== undefined) {
      out[key] = patch[key];
    }
  }
  if (out.bold !== undefined && out.fontWeight === undefined) {
    out.fontWeight = out.bold ? 700 : 400;
  } else if (out.fontWeight !== undefined && out.bold === undefined) {
    out.fontWeight = Number(out.fontWeight);
    out.bold = out.fontWeight >= 700;
  }
  if (out.fontStyle !== undefined && out.italic === undefined) {
    out.italic = out.fontStyle === 'italic';
  } else if (out.italic !== undefined && out.fontStyle === undefined) {
    out.fontStyle = out.italic ? 'italic' : 'normal';
  }
  if (out.fontSize !== undefined) {
    out.fontSize = Math.max(4, Math.min(10000, Number(out.fontSize) || 12));
  }
  if (out.scaleX !== undefined) {
    out.scaleX = Math.max(20, Math.min(300, Number(out.scaleX) || 100));
  }
  if (out.scaleY !== undefined) {
    out.scaleY = Math.max(20, Math.min(300, Number(out.scaleY) || 100));
  }
  if (out.skewX !== undefined) {
    out.skewX = Math.max(-35, Math.min(35, Number(out.skewX) || 0));
  }
  if (out.opacity !== undefined) {
    out.opacity = Math.max(0, Math.min(1, Number(out.opacity)));
  }
  if (out.strokeWidth !== undefined) {
    out.strokeWidth = Math.max(0, Number(out.strokeWidth) || 0);
  }
  if (out.glowBlur !== undefined) {
    out.glowBlur = Math.max(0, Math.min(24, Number(out.glowBlur) || 0));
  }
  if (out.fillType !== undefined) {
    out.fillType = out.fillType === 'gradient' ? 'gradient' : 'solid';
  }
  if (out.gradientAngle !== undefined) {
    out.gradientAngle = ((Number(out.gradientAngle) || 0) % 360 + 360) % 360;
  }
  if (out.decorationStyle !== undefined) {
    out.decorationStyle = VALID_DECO_STYLES.has(out.decorationStyle) ? out.decorationStyle : 'solid';
  }
  if (out.decorationColor === '' || out.decorationColor === 'none' || out.decorationColor === 'transparent') {
    out.decorationColor = null;
  }
  if (out.backgroundColor === '' || out.backgroundColor === 'none' || out.backgroundColor === 'transparent') {
    out.backgroundColor = null;
  }
  if (out.backgroundPadding !== undefined) {
    out.backgroundPadding = Math.max(0, Math.min(1000, Number(out.backgroundPadding) || 0));
  }
  if (out.backgroundRadius !== undefined) {
    out.backgroundRadius = Math.max(0, Math.min(20, Number(out.backgroundRadius) || 0));
  }
  if (out.backgroundAlignX !== undefined) {
    out.backgroundAlignX = VALID_BG_ALIGN_X.has(out.backgroundAlignX) ? out.backgroundAlignX : 'center';
  }
  if (out.backgroundAlignY !== undefined) {
    out.backgroundAlignY = VALID_BG_ALIGN_Y.has(out.backgroundAlignY) ? out.backgroundAlignY : 'middle';
  }
  return out;
}

export function resolveRunStyle(baseText, run) {
  const base = getBaseTextStyle(baseText);
  const ov = run?.style || {};
  const merged = { ...base };
  for (const key of RUN_STYLE_KEYS) {
    if (ov[key] !== undefined) {
      merged[key] = ov[key];
    }
  }
  // Keep paired weight/style consistent if only one side was stored
  if (ov.bold !== undefined && ov.fontWeight === undefined) {
    merged.fontWeight = ov.bold ? Math.max(700, base.fontWeight) : base.fontWeight >= 700 ? 400 : base.fontWeight;
  } else if (ov.fontWeight !== undefined && ov.bold === undefined) {
    merged.bold = Number(ov.fontWeight) >= 700;
  }
  if (ov.fontStyle !== undefined && ov.italic === undefined) {
    merged.italic = ov.fontStyle === 'italic';
  } else if (ov.italic !== undefined && ov.fontStyle === undefined) {
    merged.fontStyle = ov.italic ? 'italic' : 'normal';
  }
  return merged;
}

export function areRunStylesEqual(a = {}, b = {}, baseText = null) {
  if (baseText) {
    const ra = resolveRunStyle(baseText, { style: a });
    const rb = resolveRunStyle(baseText, { style: b });
    for (const k of RUN_STYLE_KEYS) {
      if ((ra[k] ?? null) !== (rb[k] ?? null)) return false;
    }
    return true;
  }
  for (const k of RUN_STYLE_KEYS) {
    if ((a[k] ?? undefined) !== (b[k] ?? undefined)) return false;
  }
  return true;
}

/**
 * Migrates legacy `{ content, spans }` into `{ runs }`.
 */
export function buildRunsFromLegacySpans(content = '', spans = []) {
  const str = String(content ?? '');
  if (str.length === 0) {
    return [{ id: createId('run'), text: '', style: {} }];
  }
  if (!Array.isArray(spans) || spans.length === 0) {
    return [{ id: createId('run'), text: str, style: {} }];
  }

  const pts = new Set([0, str.length]);
  spans.forEach((sp) => {
    const s = Math.max(0, Math.min(str.length, Number(sp.start) || 0));
    const e = Math.max(0, Math.min(str.length, Number(sp.end) || 0));
    if (e > s) {
      pts.add(s);
      pts.add(e);
    }
  });

  const sorted = Array.from(pts).sort((a, b) => a - b);
  const runs = [];
  for (let i = 0; i < sorted.length - 1; i++) {
    const start = sorted[i];
    const end = sorted[i + 1];
    if (end <= start) continue;
    const style = {};
    let explicitId = null;
    spans.forEach((sp) => {
      const s = Number(sp.start) || 0;
      const e = Number(sp.end) || 0;
      if (s <= start && e >= end) {
        for (const k of RUN_STYLE_KEYS) {
          if (sp[k] !== undefined) style[k] = sp[k];
        }
        if (sp.style && typeof sp.style === 'object') {
          for (const k of RUN_STYLE_KEYS) {
            if (sp.style[k] !== undefined) style[k] = sp.style[k];
          }
        }
        if (s === start && e === end && sp.id) explicitId = sp.id;
      }
    });
    runs.push({
      id: explicitId || createId('run'),
      text: str.slice(start, end),
      style: normalizeStylePatch(style),
    });
  }
  return runs.length > 0 ? runs : [{ id: createId('run'), text: str, style: {} }];
}

/**
 * Ensures `text.runs` is normalized, non-empty, and `text.content` stays synced.
 */
export function normalizeRuns(runs, baseText = {}, options = {}) {
  const { mergeAdjacent = true } = options;
  const cleaned = [];
  for (const r of Array.isArray(runs) ? runs : []) {
    if (!r) continue;
    const str = String(r.text ?? '');
    if (str.length === 0) continue;
    const st = normalizeStylePatch(r.style || {});
    const prev = cleaned[cleaned.length - 1];
    if (
      mergeAdjacent &&
      prev &&
      !prev._splitPin &&
      !r._splitPin &&
      areRunStylesEqual(prev.style, st, baseText)
    ) {
      prev.text += str;
    } else {
      const entry = {
        id: r.id || createId('run'),
        text: str,
        style: st,
      };
      if (r._splitPin) entry._splitPin = true;
      cleaned.push(entry);
    }
  }
  if (cleaned.length === 0) {
    const firstStyle = Array.isArray(runs) && runs[0]?.style ? normalizeStylePatch(runs[0].style) : {};
    return [{ id: (Array.isArray(runs) && runs[0]?.id) || createId('run'), text: '', style: firstStyle }];
  }
  return cleaned;
}

export function normalizeTextConfig(text, options = {}) {
  if (!text || typeof text !== 'object') return text;
  if (text.subScale === undefined) text.subScale = 0.68;
  if (text.supOffset === undefined) text.supOffset = -0.35;
  if (text.subOffset === undefined) text.subOffset = 0.25;
  if (text.fontStyle === undefined) text.fontStyle = text.italic ? 'italic' : 'normal';
  if (text.backgroundColor === undefined) text.backgroundColor = null;
  if (text.wordSpacing === undefined) text.wordSpacing = 0;
  if (text.kerning === undefined) text.kerning = 'auto';
  if (text.scaleX === undefined) text.scaleX = 100;
  if (text.scaleY === undefined) text.scaleY = 100;
  if (text.baselineShift === undefined) text.baselineShift = 0;
  if (text.opacity === undefined) text.opacity = 1;

  if (!Array.isArray(text.runs) || text.runs.length === 0) {
    text.runs = buildRunsFromLegacySpans(text.content ?? '', text.spans ?? []);
  }
  text.runs = normalizeRuns(text.runs, text, options);
  text.content = text.runs.map((r) => r.text).join('');
  return text;
}

export function getTextLength(text) {
  normalizeTextConfig(text);
  return text.content.length;
}

export function getRunBounds(text) {
  normalizeTextConfig(text);
  const bounds = [];
  let cursor = 0;
  text.runs.forEach((run, index) => {
    const start = cursor;
    const end = cursor + run.text.length;
    bounds.push({
      id: run.id,
      index,
      start,
      end,
      text: run.text,
      style: run.style || {},
      resolvedStyle: resolveRunStyle(text, run),
    });
    cursor = end;
  });
  return bounds;
}

export function getRunAtOffset(text, offset, preferPrevAtBoundary = true) {
  const bounds = getRunBounds(text);
  if (bounds.length === 0) return null;
  const len = text.content.length;
  const pos = Math.max(0, Math.min(len, offset));
  if (pos === 0) return bounds[0];
  if (pos === len) return bounds[bounds.length - 1];
  for (let i = 0; i < bounds.length; i++) {
    const b = bounds[i];
    if (preferPrevAtBoundary) {
      if (pos > b.start && pos <= b.end) return b;
    } else {
      if (pos >= b.start && pos < b.end) return b;
    }
  }
  return bounds[bounds.length - 1];
}

/**
 * Splits runs cleanly at `[start, end]` boundaries without changing styles.
 * Returns { runs, selectedIndices }.
 */
export function partitionRunsByRange(runs, start, end) {
  const s = Math.max(0, start);
  const e = Math.max(s, end);
  const out = [];
  const selectedIndices = [];
  let pos = 0;

  for (const run of runs) {
    const rLen = run.text.length;
    const rStart = pos;
    const rEnd = pos + rLen;
    pos = rEnd;

    if (rLen === 0) {
      out.push({ id: run.id, text: '', style: { ...(run.style || {}) } });
      continue;
    }

    if (rEnd <= s || rStart >= e) {
      out.push({ id: run.id, text: run.text, style: { ...(run.style || {}) }, _splitPin: run._splitPin });
      continue;
    }

    const cutA = Math.max(0, s - rStart);
    const cutB = Math.min(rLen, e - rStart);

    if (cutA > 0) {
      out.push({
        id: createId('run'),
        text: run.text.slice(0, cutA),
        style: { ...(run.style || {}) },
      });
    }

    const midIdx = out.length;
    selectedIndices.push(midIdx);
    out.push({
      id: cutA === 0 && cutB === rLen ? run.id : createId('run'),
      text: run.text.slice(cutA, cutB),
      style: { ...(run.style || {}) },
      _splitPin: cutA === 0 && cutB === rLen ? run._splitPin : undefined,
    });

    if (cutB < rLen) {
      out.push({
        id: createId('run'),
        text: run.text.slice(cutB),
        style: { ...(run.style || {}) },
      });
    }
  }

  return { runs: out, selectedIndices };
}

/**
 * Applies a partial style patch strictly to `[start, end]` without overwriting other runs or other properties.
 */
export function applyStyleToRange(text, start, end, rawPatch) {
  normalizeTextConfig(text);
  const totalLen = text.content.length;
  const s = Math.max(0, Math.min(totalLen, start));
  const e = Math.max(s, Math.min(totalLen, end));
  const patch = normalizeStylePatch(rawPatch);

  // If applying to entire object and text is uniform or whole range selected:
  if (s === 0 && e === totalLen) {
    // Update base props for changed keys when whole text is selected so base stays coherent
    for (const [k, v] of Object.entries(patch)) {
      text[k] = v;
    }
    text.runs = text.runs.map((r) => {
      const nextStyle = { ...(r.style || {}) };
      for (const k of Object.keys(patch)) {
        delete nextStyle[k];
      }
      if (patch.bold !== undefined) delete nextStyle.fontWeight;
      if (patch.fontWeight !== undefined) delete nextStyle.bold;
      if (patch.italic !== undefined) delete nextStyle.fontStyle;
      if (patch.fontStyle !== undefined) delete nextStyle.italic;
      return { ...r, _splitPin: false, style: nextStyle };
    });
    text.runs = normalizeRuns(text.runs, text, { mergeAdjacent: true });
    text.content = text.runs.map((r) => r.text).join('');
    return text;
  }

  if (e <= s) return text;

  const { runs, selectedIndices } = partitionRunsByRange(text.runs, s, e);
  const selSet = new Set(selectedIndices);

  const updated = runs.map((r, idx) => {
    if (!selSet.has(idx)) return r;
    const baseResolved = resolveRunStyle(text, r);
    const nextStyle = { ...(r.style || {}) };
    for (const [k, v] of Object.entries(patch)) {
      nextStyle[k] = v;
    }
    if (patch.bold !== undefined && patch.fontWeight === undefined) {
      nextStyle.fontWeight = patch.bold ? Math.max(700, baseResolved.fontWeight) : baseResolved.fontWeight >= 700 ? 400 : baseResolved.fontWeight;
    }
    if (patch.fontStyle !== undefined && patch.italic === undefined) {
      nextStyle.italic = patch.fontStyle === 'italic';
    }
    if (patch.italic !== undefined && patch.fontStyle === undefined) {
      nextStyle.fontStyle = patch.italic ? 'italic' : 'normal';
    }
    return { ...r, _splitPin: false, style: nextStyle };
  });

  text.runs = normalizeRuns(updated, text, { mergeAdjacent: true });
  text.content = text.runs.map((r) => r.text).join('');
  return text;
}

/**
 * Inspects resolved style across `[start, end]`, returning `MIXED` where runs differ.
 */
export function inspectRangeStyles(text, start, end, pendingStyle = null) {
  normalizeTextConfig(text);
  const totalLen = text.content.length;
  const s = Math.max(0, Math.min(totalLen, start ?? 0));
  const e = Math.max(s, Math.min(totalLen, end ?? totalLen));
  const bounds = getRunBounds(text);

  let targetRuns = [];
  if (e === s) {
    const at = getRunAtOffset(text, s, true);
    if (at) targetRuns = [at];
  } else {
    targetRuns = bounds.filter((b) => b.end > s && b.start < e);
  }

  if (targetRuns.length === 0) {
    targetRuns = [{ resolvedStyle: getBaseTextStyle(text), id: bounds[0]?.id, index: 0 }];
  }

  const values = {};
  const mixedKeys = [];
  const firstStyle =
    e === s && pendingStyle
      ? resolveRunStyle(text, { style: { ...(targetRuns[0].style || {}), ...pendingStyle } })
      : targetRuns[0].resolvedStyle;

  for (const key of RUN_STYLE_KEYS) {
    if (targetRuns.length === 1 || e === s) {
      values[key] = firstStyle[key];
      continue;
    }
    const baseVal = firstStyle[key] ?? null;
    let allSame = true;
    for (let i = 1; i < targetRuns.length; i++) {
      const otherVal = targetRuns[i].resolvedStyle[key] ?? null;
      if (otherVal !== baseVal) {
        allSame = false;
        break;
      }
    }
    if (allSame) {
      values[key] = firstStyle[key];
    } else {
      values[key] = MIXED;
      mixedKeys.push(key);
    }
  }

  return {
    values,
    mixedKeys,
    uniform: mixedKeys.length === 0,
    activeRuns: targetRuns,
    start: s,
    end: e,
    isRange: e > s,
  };
}

export function clearFormattingInRange(text, start, end) {
  normalizeTextConfig(text);
  const totalLen = text.content.length;
  const s = Math.max(0, Math.min(totalLen, start));
  const e = Math.max(s, Math.min(totalLen, end));
  if (e <= s) return text;

  if (s === 0 && e === totalLen) {
    const defaults = {
      fontFamily: text.fontFamily,
      fontSize: text.fontSize,
      fontWeight: 400,
      fontStyle: 'normal',
      bold: false,
      italic: false,
      underline: false,
      strikethrough: false,
      decorationStyle: 'solid',
      decorationColor: null,
      color: text.color,
      fillType: 'solid',
      gradientFrom: '#A78BFA',
      gradientTo: '#38BDF8',
      gradientAngle: 0,
      backgroundColor: null,
      backgroundPadding: 3,
      backgroundRadius: 3,
      backgroundAlignX: 'center',
      backgroundAlignY: 'middle',
      letterSpacing: 0,
      wordSpacing: 0,
      kerning: 'auto',
      scaleX: 100,
      scaleY: 100,
      skewX: 0,
      baselineShift: 0,
      opacity: 1,
      strokeColor: '#000000',
      strokeWidth: 0,
      glowColor: '#38BDF8',
      glowBlur: 0,
      script: 'normal',
      caseTransform: 'none',
      smallCaps: false,
      link: '',
    };
    Object.assign(text, defaults);
    text.runs = [{ id: text.runs[0]?.id || createId('run'), text: text.content, style: {} }];
    return text;
  }

  const { runs, selectedIndices } = partitionRunsByRange(text.runs, s, e);
  const selSet = new Set(selectedIndices);
  const cleared = runs.map((r, idx) => (selSet.has(idx) ? { ...r, _splitPin: false, style: {} } : r));
  text.runs = normalizeRuns(cleared, text, { mergeAdjacent: true });
  text.content = text.runs.map((r) => r.text).join('');
  return text;
}

export function copyStyleFromRange(text, start, end, pendingStyle = null) {
  const inspected = inspectRangeStyles(text, start, end, pendingStyle);
  const style = {};
  for (const k of RUN_STYLE_KEYS) {
    if (!isMixed(inspected.values[k])) {
      style[k] = inspected.values[k];
    }
  }
  return style;
}

export function pasteStyleToRange(text, start, end, copiedStyle) {
  if (!copiedStyle || typeof copiedStyle !== 'object') return text;
  return applyStyleToRange(text, start, end, copiedStyle);
}

/**
 * Splits the run at `offset` cleanly into two editable runs (kept split via `_splitPin`).
 */
export function splitRunAtOffset(text, offset) {
  normalizeTextConfig(text);
  const len = text.content.length;
  const pos = Math.max(0, Math.min(len, offset));
  let cursor = 0;
  const out = [];
  let createdId = null;

  for (const run of text.runs) {
    const rLen = run.text.length;
    const rStart = cursor;
    const rEnd = cursor + rLen;
    cursor = rEnd;
    if (pos > rStart && pos < rEnd) {
      const cut = pos - rStart;
      const rightId = createId('run');
      createdId = rightId;
      out.push({ id: run.id, text: run.text.slice(0, cut), style: { ...(run.style || {}) }, _splitPin: true });
      out.push({ id: rightId, text: run.text.slice(cut), style: { ...(run.style || {}) }, _splitPin: true });
    } else {
      out.push({ ...run, style: { ...(run.style || {}) } });
    }
  }
  text.runs = normalizeRuns(out, text, { mergeAdjacent: false });
  text.content = text.runs.map((r) => r.text).join('');
  return { text, splitRunId: createdId };
}

export function splitRunByRange(text, start, end) {
  normalizeTextConfig(text);
  const len = text.content.length;
  const s = Math.max(0, Math.min(len, start));
  const e = Math.max(s, Math.min(len, end));
  if (e <= s) return { text, selectedIds: [] };
  const { runs, selectedIndices } = partitionRunsByRange(text.runs, s, e);
  const selSet = new Set(selectedIndices);
  const pinned = runs.map((r) => ({ ...r, _splitPin: true }));
  text.runs = normalizeRuns(pinned, text, { mergeAdjacent: false });
  text.content = text.runs.map((r) => r.text).join('');
  const selectedIds = runs.filter((_, i) => selSet.has(i)).map((r) => r.id);
  return { text, selectedIds };
}

export function mergeCompatibleRuns(text) {
  normalizeTextConfig(text);
  const unpinned = text.runs.map((r) => ({ id: r.id, text: r.text, style: r.style || {} }));
  text.runs = normalizeRuns(unpinned, text, { mergeAdjacent: true });
  text.content = text.runs.map((r) => r.text).join('');
  return text;
}

/**
 * Inserts plain string at `pos`, inheriting preceding/active style or optional `overrideStyle`.
 */
export function insertTextInRuns(text, pos, str, overrideStyle = null) {
  normalizeTextConfig(text);
  const insertStr = String(str ?? '');
  if (!insertStr) return { text, caret: pos };
  const totalLen = text.content.length;
  const p = Math.max(0, Math.min(totalLen, pos));

  if (totalLen === 0) {
    const st = overrideStyle ? normalizeStylePatch(overrideStyle) : { ...(text.runs[0]?.style || {}) };
    text.runs = normalizeRuns([{ id: text.runs[0]?.id || createId('run'), text: insertStr, style: st }], text);
    text.content = text.runs.map((r) => r.text).join('');
    return { text, caret: insertStr.length };
  }

  let cursor = 0;
  const out = [];
  let inserted = false;

  for (let i = 0; i < text.runs.length; i++) {
    const run = text.runs[i];
    const rLen = run.text.length;
    const rStart = cursor;
    const rEnd = cursor + rLen;
    cursor = rEnd;

    if (!inserted && ((p >= rStart && p <= rEnd) || i === text.runs.length - 1)) {
      // At exact boundary `p === rStart` for `i > 0`, normally prefer preceding run unless overrideStyle is set
      if (p === rStart && i > 0 && !overrideStyle) {
        out.push(run);
        continue;
      }
      const localOffset = Math.max(0, Math.min(rLen, p - rStart));
      if (overrideStyle) {
        const ovNorm = normalizeStylePatch(overrideStyle);
        const mergedTargetStyle = { ...(run.style || {}), ...ovNorm };
        if (localOffset > 0) {
          out.push({ id: run.id, text: run.text.slice(0, localOffset), style: { ...(run.style || {}) }, _splitPin: run._splitPin });
        }
        out.push({ id: createId('run'), text: insertStr, style: mergedTargetStyle });
        if (localOffset < rLen) {
          out.push({ id: createId('run'), text: run.text.slice(localOffset), style: { ...(run.style || {}) } });
        }
      } else {
        out.push({
          ...run,
          text: run.text.slice(0, localOffset) + insertStr + run.text.slice(localOffset),
        });
      }
      inserted = true;
    } else {
      out.push(run);
    }
  }

  if (!inserted) {
    const last = text.runs[text.runs.length - 1];
    out.push({
      id: createId('run'),
      text: insertStr,
      style: overrideStyle ? normalizeStylePatch(overrideStyle) : { ...(last?.style || {}) },
    });
  }

  text.runs = normalizeRuns(out, text, { mergeAdjacent: true });
  text.content = text.runs.map((r) => r.text).join('');
  return { text, caret: p + insertStr.length };
}

/**
 * Deletes `[start, end]` across runs cleanly while preserving styles of surviving runs.
 */
export function deleteRangeInRuns(text, start, end) {
  normalizeTextConfig(text);
  const totalLen = text.content.length;
  const s = Math.max(0, Math.min(totalLen, start));
  const e = Math.max(s, Math.min(totalLen, end));
  if (e <= s) return { text, caret: s };

  let cursor = 0;
  const out = [];
  for (const run of text.runs) {
    const rLen = run.text.length;
    const rStart = cursor;
    const rEnd = cursor + rLen;
    cursor = rEnd;

    if (rEnd <= s || rStart >= e) {
      out.push({ ...run, style: { ...(run.style || {}) } });
      continue;
    }
    const left = s > rStart ? run.text.slice(0, s - rStart) : '';
    const right = e < rEnd ? run.text.slice(e - rStart) : '';
    const kept = left + right;
    if (kept.length > 0) {
      out.push({ id: run.id, text: kept, style: { ...(run.style || {}) }, _splitPin: run._splitPin });
    }
  }

  text.runs = normalizeRuns(out, text, { mergeAdjacent: true });
  text.content = text.runs.map((r) => r.text).join('');
  return { text, caret: s };
}

/**
 * Extracts a Rich Text slice `runs[]` (with resolved styles) for clipboard Copy/Cut.
 */
export function extractRunsSlice(text, start, end) {
  normalizeTextConfig(text);
  const totalLen = text.content.length;
  const s = Math.max(0, Math.min(totalLen, start));
  const e = Math.max(s, Math.min(totalLen, end));
  if (e <= s) return [];
  const bounds = getRunBounds(text);
  const slice = [];
  for (const b of bounds) {
    if (b.end <= s || b.start >= e) continue;
    const a = Math.max(0, s - b.start);
    const z = Math.min(b.text.length, e - b.start);
    const sub = b.text.slice(a, z);
    if (sub.length > 0) {
      slice.push({
        id: createId('run'),
        text: sub,
        style: { ...b.resolvedStyle },
      });
    }
  }
  return slice;
}

/**
 * Replaces `[start, end]` with either plain string or Rich Text `runs[]`.
 */
export function replaceRangeInRuns(text, start, end, payload, overrideStyle = null) {
  normalizeTextConfig(text);
  const totalLen = text.content.length;
  const s = Math.max(0, Math.min(totalLen, start));
  const e = Math.max(s, Math.min(totalLen, end));

  const inheritFromRun = !overrideStyle ? getRunAtOffset(text, Math.max(s, e > s ? s + 1 : s), true)?.style : null;
  if (e > s) {
    deleteRangeInRuns(text, s, e);
  }

  if (Array.isArray(payload)) {
    const pastedLen = payload.reduce((acc, r) => acc + String(r.text ?? '').length, 0);
    if (pastedLen === 0) return { text, caret: s };
    let pos = s;
    for (const pr of payload) {
      const pText = String(pr.text ?? '');
      if (!pText) continue;
      insertTextInRuns(text, pos, pText, pr.style || {});
      pos += pText.length;
    }
    return { text, caret: pos };
  }

  const str = String(payload ?? '');
  if (!str) return { text, caret: s };
  return insertTextInRuns(text, s, str, overrideStyle || inheritFromRun);
}

/**
 * Direct textual case conversion on `[start, end]`.
 */
export function transformTextCaseInRange(text, start, end, mode) {
  normalizeTextConfig(text);
  const totalLen = text.content.length;
  const s = Math.max(0, Math.min(totalLen, start));
  const e = Math.max(s, Math.min(totalLen, end));
  if (e <= s) return text;
  const { runs, selectedIndices } = partitionRunsByRange(text.runs, s, e);
  const selSet = new Set(selectedIndices);
  const transform = (str) => {
    if (mode === 'uppercase') return str.toUpperCase();
    if (mode === 'lowercase') return str.toLowerCase();
    if (mode === 'capitalize') {
      return str.replace(/\b\p{L}/gu, (c) => c.toUpperCase());
    }
    return str;
  };
  const updated = runs.map((r, idx) => (selSet.has(idx) ? { ...r, text: transform(r.text) } : r));
  text.runs = normalizeRuns(updated, text, { mergeAdjacent: true });
  text.content = text.runs.map((r) => r.text).join('');
  return text;
}
