// Pure Vanilla JS SVG Geometry, Affine Matrix, Unit, and CSS Cascade Utilities

export const MAT_IDENTITY = [1, 0, 0, 1, 0, 0];

export function multiplyMat(m1, m2) {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

export function applyMat(m, pt) {
  return {
    x: m[0] * pt.x + m[2] * pt.y + m[4],
    y: m[1] * pt.x + m[3] * pt.y + m[5],
  };
}

export function matTranslate(tx, ty = 0) {
  return [1, 0, 0, 1, tx, ty];
}

export function matScale(sx, sy = sx) {
  return [sx, 0, 0, sy, 0, 0];
}

export function matRotate(deg, cx = 0, cy = 0) {
  const rad = (deg * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  const r = [c, s, -s, c, 0, 0];
  if (cx === 0 && cy === 0) return r;
  return multiplyMat(multiplyMat(matTranslate(cx, cy), r), matTranslate(-cx, -cy));
}

export function matSkewX(deg) {
  return [1, 0, Math.tan((deg * Math.PI) / 180), 1, 0, 0];
}

export function matSkewY(deg) {
  return [1, Math.tan((deg * Math.PI) / 180), 0, 1, 0, 0];
}

export function parseSvgTransformList(attrStr) {
  if (!attrStr || typeof attrStr !== 'string') return [...MAT_IDENTITY];
  let m = [...MAT_IDENTITY];
  const fnRe = /([a-zA-Z]+)\s*\(([^)]*)\)/g;
  let match;
  while ((match = fnRe.exec(attrStr)) !== null) {
    const fn = match[1].toLowerCase();
    const nums = match[2]
      .trim()
      .split(/[\s,]+/)
      .filter(Boolean)
      .map(Number)
      .filter((n) => Number.isFinite(n));
    let next = null;
    if (fn === 'matrix' && nums.length >= 6) {
      next = nums.slice(0, 6);
    } else if (fn === 'translate' && nums.length >= 1) {
      next = matTranslate(nums[0], nums[1] ?? 0);
    } else if (fn === 'scale' && nums.length >= 1) {
      next = matScale(nums[0], nums[1] ?? nums[0]);
    } else if (fn === 'rotate' && nums.length >= 1) {
      next = matRotate(nums[0], nums[1] ?? 0, nums[2] ?? 0);
    } else if (fn === 'skewx' && nums.length >= 1) {
      next = matSkewX(nums[0]);
    } else if (fn === 'skewy' && nums.length >= 1) {
      next = matSkewY(nums[0]);
    }
    if (next) m = multiplyMat(m, next);
  }
  return m;
}

export function decomposeMat(m) {
  const [a, b, c, d, e, f] = m;
  const sx = Math.hypot(a, b);
  const det = a * d - b * c;
  const sy = (Math.hypot(c, d) || 1) * (det < 0 ? -1 : 1);
  const rotRad = Math.atan2(b, a);
  const rotation = (rotRad * 180) / Math.PI;
  const cos = Math.cos(rotRad);
  const sin = Math.sin(rotRad);
  const skewDot = (a * c + b * d) / ((sx || 1) * (Math.abs(sy) || 1));
  const skewAngle = Math.abs(skewDot) > 1e-4 ? (Math.asin(Math.max(-1, Math.min(1, skewDot))) * 180) / Math.PI : 0;
  const hasShear = Math.abs(a * c + b * d) > 1e-3 || Math.abs(sx - Math.abs(sy)) > 1e-3 || det < 0;
  return {
    tx: e,
    ty: f,
    sx,
    sy,
    rotation,
    skewAngle,
    hasShear,
    det,
    cos,
    sin,
  };
}

const UNIT_PX_MAP = {
  px: 1,
  pt: 96 / 72,
  pc: 16,
  mm: 96 / 25.4,
  cm: 96 / 2.54,
  in: 96,
};

export function parseSvgLength(raw, percentBase = 100, fallback = 0) {
  if (raw === null || raw === undefined || raw === '') return fallback;
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : fallback;
  const s = String(raw).trim();
  const match = s.match(/^([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)\s*([a-zA-Z%]*)$/);
  if (!match) return fallback;
  const num = parseFloat(match[1]);
  if (!Number.isFinite(num)) return fallback;
  const unit = (match[2] || 'px').toLowerCase();
  if (unit === '%') return (num / 100) * percentBase;
  if (UNIT_PX_MAP[unit]) return num * UNIT_PX_MAP[unit];
  if (unit === 'em' || unit === 'rem') return num * 16;
  return num;
}

export function detectSvgUnit(raw) {
  if (!raw || typeof raw !== 'string') return 'px';
  const m = raw.trim().match(/(px|pt|pc|mm|cm|in)$/i);
  if (!m) return 'px';
  return m[1].toLowerCase();
}

export function convertPxToSvgUnit(px, unit = 'px') {
  const n = Number(px) || 0;
  const factor = UNIT_PX_MAP[unit] || 1;
  return n / factor;
}

export function parseViewBox(raw) {
  if (!raw || typeof raw !== 'string') return null;
  const nums = raw
    .trim()
    .split(/[\s,]+/)
    .map(Number)
    .filter((n) => Number.isFinite(n));
  if (nums.length < 4 || nums[2] <= 0 || nums[3] <= 0) return null;
  return { minX: nums[0], minY: nums[1], width: nums[2], height: nums[3] };
}

export function parseInlineCss(styleStr) {
  const out = {};
  if (!styleStr || typeof styleStr !== 'string') return out;
  let buf = '';
  let depth = 0;
  let quote = null;
  const parts = [];
  for (let i = 0; i < styleStr.length; i++) {
    const ch = styleStr[i];
    if (quote) {
      if (ch === quote && styleStr[i - 1] !== '\\') quote = null;
      buf += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      buf += ch;
    } else if (ch === '(') {
      depth++;
      buf += ch;
    } else if (ch === ')') {
      depth = Math.max(0, depth - 1);
      buf += ch;
    } else if (ch === ';' && depth === 0) {
      if (buf.trim()) parts.push(buf.trim());
      buf = '';
    } else {
      buf += ch;
    }
  }
  if (buf.trim()) parts.push(buf.trim());

  parts.forEach((decl) => {
    const idx = decl.indexOf(':');
    if (idx <= 0) return;
    const rawProp = decl.slice(0, idx).trim();
    const prop = rawProp.startsWith('--') ? rawProp : rawProp.toLowerCase();
    const val = decl.slice(idx + 1).replace(/!important/gi, '').trim();
    if (prop && val) out[prop] = val;
  });
  return out;
}

function computeSelectorSpecificity(sel) {
  const cleaned = sel
    .replace(/:not\(([^)]*)\)/g, ' $1 ')
    .replace(/\[[^\]]+\]/g, '.attr')
    .replace(/:[a-zA-Z-]+(\([^)]*\))?/g, '.pseudo');
  const ids = (cleaned.match(/#[a-zA-Z0-9_-]+/g) || []).length;
  const classes = (cleaned.match(/\.[a-zA-Z0-9_-]+/g) || []).length;
  const tags = (cleaned.replace(/#[a-zA-Z0-9_-]+|\.[a-zA-Z0-9_-]+/g, ' ').match(/\b[a-zA-Z][a-zA-Z0-9_-]*\b/g) || []).length;
  return ids * 10000 + classes * 100 + tags;
}

export function parseCssRules(cssText) {
  const rules = [];
  if (!cssText || typeof cssText !== 'string') return rules;
  const stripped = cssText.replace(/\/\*[\s\S]*?\*\//g, '');
  let order = 0;

  const parseBody = (text) => {
    let i = 0;
    while (i < text.length) {
      const openIdx = text.indexOf('{', i);
      if (openIdx === -1) break;
      const header = text.slice(i, openIdx).trim();
      let depth = 1;
      let j = openIdx + 1;
      let quote = null;
      while (j < text.length && depth > 0) {
        const ch = text[j];
        if (quote) {
          if (ch === quote && text[j - 1] !== '\\') quote = null;
        } else if (ch === '"' || ch === "'") {
          quote = ch;
        } else if (ch === '{') {
          depth++;
        } else if (ch === '}') {
          depth--;
        }
        j++;
      }
      const body = text.slice(openIdx + 1, Math.max(openIdx + 1, j - 1));
      i = j;

      if (!header) continue;
      if (header.startsWith('@media')) {
        if (/all|screen/i.test(header) || !/print|speech/i.test(header)) {
          parseBody(body);
        }
        continue;
      }
      if (header.startsWith('@')) continue;

      const decls = parseInlineCss(body);
      if (Object.keys(decls).length === 0) continue;
      header.split(',').forEach((selRaw) => {
        const selector = selRaw.trim();
        if (!selector) return;
        rules.push({
          selector,
          specificity: computeSelectorSpecificity(selector),
          order: order++,
          decls,
        });
      });
    }
  };

  parseBody(stripped);
  return rules;
}

function matchAttributeCondition(el, attrExpr) {
  const m = attrExpr.match(/^([a-zA-Z0-9:_-]+)(?:\s*([~|^$*]?=)\s*["']?([^"'\]]*)["']?)?$/);
  if (!m) return false;
  const [, attrName, op, expected] = m;
  const actual = el.getAttribute?.(attrName);
  if (actual === null || actual === undefined) return false;
  if (!op) return true;
  if (op === '=') return actual === expected;
  if (op === '~=') return actual.trim().split(/\s+/).includes(expected);
  if (op === '|=') return actual === expected || actual.startsWith(`${expected}-`);
  if (op === '^=') return expected.length > 0 && actual.startsWith(expected);
  if (op === '$=') return expected.length > 0 && actual.endsWith(expected);
  if (op === '*=') return expected.length > 0 && actual.includes(expected);
  return false;
}

function matchPseudoCondition(el, pseudo) {
  if (!el || !pseudo) return true;
  const notM = pseudo.match(/^:not\((.+)\)$/i);
  if (notM) {
    return !matchSimpleSelector(el, notM[1].trim());
  }
  const p = pseudo.toLowerCase();
  if (p === ':root') {
    return (el.tagName || '').toLowerCase() === 'svg' && (!el.parentElement || (el.parentElement.tagName || '').toLowerCase() !== 'svg');
  }
  if (p === ':first-child') {
    const siblings = el.parentElement ? Array.from(el.parentElement.children) : [];
    return siblings[0] === el;
  }
  if (p === ':last-child') {
    const siblings = el.parentElement ? Array.from(el.parentElement.children) : [];
    return siblings[siblings.length - 1] === el;
  }
  const nthM = p.match(/^:nth-child\((.+)\)$/);
  if (nthM && el.parentElement) {
    const idx = Array.from(el.parentElement.children).indexOf(el) + 1;
    const expr = nthM[1].trim();
    if (expr === 'odd') return idx % 2 === 1;
    if (expr === 'even') return idx % 2 === 0;
    const nNum = parseInt(expr, 10);
    if (Number.isFinite(nNum)) return idx === nNum;
  }
  return true;
}

function matchSimpleSelector(el, token) {
  if (!el || el.nodeType !== 1 || !token) return false;
  if (token === '*') return true;

  let core = token;
  const attrConds = [];
  core = core.replace(/\[([^\]]+)\]/g, (_, inner) => {
    attrConds.push(inner.trim());
    return '';
  });
  for (const ac of attrConds) {
    if (!matchAttributeCondition(el, ac)) return false;
  }

  const pseudoConds = [];
  core = core.replace(/:([a-zA-Z-]+(?:\([^)]*\))?)/g, (full) => {
    pseudoConds.push(full);
    return '';
  });
  for (const pc of pseudoConds) {
    if (!matchPseudoCondition(el, pc)) return false;
  }

  if (!core || core === '*') return true;

  const tagMatch = core.match(/^[a-zA-Z][a-zA-Z0-9_-]*/);
  if (tagMatch && (el.tagName || '').toLowerCase() !== tagMatch[0].toLowerCase()) return false;

  const idMatch = core.match(/#([a-zA-Z0-9_-]+)/g);
  if (idMatch) {
    const elId = el.getAttribute?.('id') || '';
    for (const part of idMatch) {
      if (part.slice(1) !== elId) return false;
    }
  }

  const clsMatch = core.match(/\.([a-zA-Z0-9_-]+)/g);
  if (clsMatch) {
    const rawCls = el.getAttribute?.('class') || '';
    const clsSet = new Set(rawCls.trim().split(/\s+/).filter(Boolean));
    for (const part of clsMatch) {
      if (!clsSet.has(part.slice(1))) return false;
    }
  }
  return true;
}

export function matchCssSelector(el, selector) {
  if (!el || !selector) return false;
  const tokens = selector
    .trim()
    .replace(/\s*([>+~])\s*/g, ' $1 ')
    .split(/\s+/);
  if (tokens.length === 0) return false;
  const last = tokens[tokens.length - 1];
  if (!matchSimpleSelector(el, last)) return false;
  if (tokens.length === 1) return true;

  let cur = el;
  let idx = tokens.length - 2;
  while (idx >= 0) {
    const tok = tokens[idx];
    if (tok === '>') {
      idx--;
      const parentTok = tokens[idx];
      cur = cur?.parentElement;
      if (!cur || !matchSimpleSelector(cur, parentTok)) return false;
      idx--;
    } else if (tok === '+') {
      idx--;
      const prevTok = tokens[idx];
      cur = cur?.previousElementSibling;
      if (!cur || !matchSimpleSelector(cur, prevTok)) return false;
      idx--;
    } else if (tok === '~') {
      idx--;
      const prevTok = tokens[idx];
      cur = cur?.previousElementSibling;
      while (cur && !matchSimpleSelector(cur, prevTok)) {
        cur = cur.previousElementSibling;
      }
      if (!cur) return false;
      idx--;
    } else {
      cur = cur?.parentElement;
      while (cur && !matchSimpleSelector(cur, tok)) {
        cur = cur.parentElement;
      }
      if (!cur) return false;
      idx--;
    }
  }
  return true;
}

export const SVG_INHERITABLE_PROPS = [
  'fill',
  'fill-opacity',
  'fill-rule',
  'stroke',
  'stroke-width',
  'stroke-opacity',
  'stroke-linecap',
  'stroke-linejoin',
  'stroke-dasharray',
  'stroke-dashoffset',
  'stroke-miterlimit',
  'marker-start',
  'marker-end',
  'marker-mid',
  'color',
  'font-family',
  'font-size',
  'font-weight',
  'font-style',
  'font-variant',
  'font-kerning',
  'letter-spacing',
  'word-spacing',
  'text-anchor',
  'dominant-baseline',
  'writing-mode',
  'direction',
  'unicode-bidi',
  'text-rendering',
  'text-decoration',
  'visibility',
  'shape-rendering',
  'image-rendering',
  'color-interpolation-filters',
];

const SVG_DIRECT_STYLE_PROPS = [
  ...SVG_INHERITABLE_PROPS,
  'opacity',
  'display',
  'mix-blend-mode',
  'isolation',
  'vector-effect',
  'clip-path',
  'clip-rule',
  'mask',
  'mask-type',
  'filter',
  'stop-color',
  'stop-opacity',
  'flood-color',
  'flood-opacity',
];

function resolveCssVariablesInValue(val, varMap, depth = 0) {
  if (!val || typeof val !== 'string' || !val.includes('var(') || depth > 6) return val;
  return val.replace(/var\(\s*(--[a-zA-Z0-9_-]+)\s*(?:,\s*([^)]+))?\)/g, (full, varName, fallback) => {
    const resolved = varMap[varName];
    if (resolved !== undefined) {
      return resolveCssVariablesInValue(resolved, varMap, depth + 1);
    }
    if (fallback !== undefined) {
      return resolveCssVariablesInValue(fallback.trim(), varMap, depth + 1);
    }
    return full;
  });
}

export function resolveElementStyles(el, cssRules = [], inherited = {}) {
  const nextInherited = { ...inherited };
  const resolved = {};
  const cssVars = { ...(inherited.__cssVars || {}) };

  // 1. Presentation attributes on element
  SVG_DIRECT_STYLE_PROPS.forEach((prop) => {
    const attrVal = el.getAttribute?.(prop);
    if (attrVal !== null && attrVal !== undefined && attrVal !== '') {
      resolved[prop] = attrVal.trim();
    }
  });

  // 2. Matching <style> rules sorted by (specificity, source order)
  if (cssRules.length > 0) {
    const matching = cssRules
      .filter((r) => matchCssSelector(el, r.selector))
      .sort((a, b) => a.specificity - b.specificity || a.order - b.order);
    matching.forEach((r) => {
      Object.entries(r.decls).forEach(([k, v]) => {
        if (k.startsWith('--')) cssVars[k] = v;
        else resolved[k] = v;
      });
    });
  }

  // 3. Inline style="..." overrides stylesheet rules & presentation attrs
  const inlineStr = el.getAttribute?.('style');
  if (inlineStr) {
    const inline = parseInlineCss(inlineStr);
    Object.entries(inline).forEach(([k, v]) => {
      if (k.startsWith('--')) cssVars[k] = v;
      else resolved[k] = v;
    });
  }

  // 4. Inherit missing inheritable attributes & CSS custom properties
  const merged = { ...nextInherited, ...resolved };
  merged.__cssVars = cssVars;
  nextInherited.__cssVars = cssVars;

  SVG_INHERITABLE_PROPS.forEach((prop) => {
    if (merged[prop] !== undefined && merged[prop] !== 'inherit') {
      nextInherited[prop] = merged[prop];
    } else if (merged[prop] === 'inherit' && inherited[prop] !== undefined) {
      merged[prop] = inherited[prop];
    }
  });

  // Resolve CSS var(--...) across resolved properties
  Object.keys(merged).forEach((k) => {
    if (k !== '__cssVars' && typeof merged[k] === 'string' && merged[k].includes('var(')) {
      merged[k] = resolveCssVariablesInValue(merged[k], cssVars);
    }
  });

  // Resolve currentColor
  const resolvedColor = merged.color || '#000000';
  if (merged.fill && merged.fill.toLowerCase() === 'currentcolor') merged.fill = resolvedColor;
  if (merged.stroke && merged.stroke.toLowerCase() === 'currentcolor') merged.stroke = resolvedColor;

  return { style: merged, nextInherited };
}

export function extractUrlRefId(val) {
  if (!val || typeof val !== 'string') return null;
  const m = val.match(/url\(\s*['"]?#([^)'"]+)['"]?\s*\)/i);
  return m ? m[1].trim() : null;
}

export function parseCssFilter(filterStr) {
  const effects = [];
  if (!filterStr || filterStr === 'none') return effects;
  const blurM = filterStr.match(/blur\(\s*([\d.]+)\s*px\s*\)/i);
  if (blurM) {
    const blurPx = parseFloat(blurM[1]);
    if (Number.isFinite(blurPx) && blurPx > 0) {
      effects.push({
        id: `ef_${Math.random().toString(36).slice(2, 8)}`,
        type: 'gaussian-blur',
        blur: blurPx * 2,
        offsetX: 0,
        offsetY: 0,
        color: '#000000',
        opacity: 1,
        visible: true,
      });
    }
  }
  const dsM = filterStr.match(/drop-shadow\(\s*([-\d.]+)(?:px)?\s+([-\d.]+)(?:px)?(?:\s+([\d.]+)(?:px)?)?(?:\s+([^)]+))?\s*\)/i);
  if (dsM) {
    effects.push({
      id: `ef_${Math.random().toString(36).slice(2, 8)}`,
      type: 'drop-shadow',
      offsetX: parseFloat(dsM[1]) || 0,
      offsetY: parseFloat(dsM[2]) || 0,
      blur: (parseFloat(dsM[3]) || 0) * 2,
      color: (dsM[4] || '#000000').trim(),
      opacity: 0.55,
      visible: true,
    });
  }
  return effects;
}
