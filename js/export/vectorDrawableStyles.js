import { clampAlpha, clampByte, parseColorString } from '../color/colorEngine.js';
import { formatNum, matApplyPoint } from './vectorDrawableGeometry.js';

const CSS_NAMED_COLORS = {
  black: '#000000',
  white: '#FFFFFF',
  red: '#FF0000',
  green: '#008000',
  blue: '#0000FF',
  yellow: '#FFFF00',
  cyan: '#00FFFF',
  aqua: '#00FFFF',
  magenta: '#FF00FF',
  fuchsia: '#FF00FF',
  gray: '#808080',
  grey: '#808080',
  silver: '#C0C0C0',
  maroon: '#800000',
  olive: '#808000',
  lime: '#00FF00',
  teal: '#008080',
  navy: '#000080',
  purple: '#800080',
  orange: '#FFA500',
  pink: '#FFC0CB',
  brown: '#A52A2A',
  indigo: '#4B0082',
  violet: '#EE82EE',
  gold: '#FFD700',
  coral: '#FF7F50',
  crimson: '#DC143C',
  turquoise: '#40E0D0',
  transparent: '#00000000',
};

function byteHex(v) {
  return clampByte(v).toString(16).padStart(2, '0').toUpperCase();
}

/**
 * Sanitizes any artboard/document name into a valid Android drawable resource identifier:
 * lowercase [a-z0-9_], starting with [a-z_], never empty or numeric-leading.
 */
export function sanitizeAndroidResourceName(name, fallback = 'ic_vector_drawable') {
  const raw = String(name || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\.xml$/i, '')
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '');

  if (!raw) return fallback;
  if (/^[0-9]/.test(raw)) return `ic_${raw}`;
  return raw;
}

export function resolveColorWithVars(doc, color, varId) {
  if (!varId) return color;
  const v = (doc?.variables || []).find((item) => item.id === varId);
  return v ? v.value : color;
}

export function parseCssColorRgba(colorStr, fallbackAlpha = 1) {
  if (!colorStr || typeof colorStr !== 'string') {
    const res = parseColorString(colorStr, fallbackAlpha);
    return res.ok ? res : { ok: false, r: 0, g: 0, b: 0, a: clampAlpha(fallbackAlpha) };
  }
  const trimmed = colorStr.trim();
  const named = CSS_NAMED_COLORS[trimmed.toLowerCase()];
  const normalized = named || trimmed;
  const res = parseColorString(normalized, fallbackAlpha);
  if (res.ok) return res;
  return { ok: false, r: 0, g: 0, b: 0, a: clampAlpha(fallbackAlpha) };
}

/**
 * Converts CSS color (#RGB, #RRGGBB, #RRGGBBAA, rgb(), rgba(), hsl(), named colors)
 * into Android color format (#AARRGGBB or #RRGGBB).
 * Note carefully: CSS HEX8 is #RRGGBBAA, whereas Android HEX8 is #AARRGGBB.
 */
export function toAndroidColor(cssColor, extraAlpha = 1, options = {}) {
  const parsed = parseCssColorRgba(cssColor, 1);
  const baseA = parsed.ok ? parsed.a : 1;
  const totalAlpha = clampAlpha(baseA * clampAlpha(extraAlpha));
  const rgbHex = `${byteHex(parsed.r)}${byteHex(parsed.g)}${byteHex(parsed.b)}`;
  const alphaByte = Math.round(totalAlpha * 255);
  const hex6 = `#${rgbHex}`;
  const argb8 = `#${byteHex(alphaByte)}${rgbHex}`;
  const forceArgb = Boolean(options.forceArgb);
  const separateAlpha = Boolean(options.separateAlpha);

  if (separateAlpha) {
    // Emit #RRGGBB (or #AARRGGBB only if forced) and return alpha separately for fillAlpha/strokeAlpha
    return {
      colorAttr: forceArgb ? argb8 : hex6,
      alpha: totalAlpha,
      hex6,
      argb8,
      valid: parsed.ok,
    };
  }

  return {
    colorAttr: forceArgb || alphaByte < 255 ? argb8 : hex6,
    alpha: totalAlpha,
    hex6,
    argb8,
    valid: parsed.ok,
  };
}

export function mapFillRuleToAndroid(fillRule, subpathCount = 1) {
  const rule = (fillRule || '').toLowerCase();
  if (rule === 'evenodd') return 'evenOdd';
  if (rule === 'nonzero') return 'nonZero';
  if (subpathCount > 1) return 'evenOdd';
  return 'nonZero';
}

export function mapLineCapToAndroid(cap) {
  const c = String(cap || 'butt').toLowerCase();
  if (c === 'round' || c === 'square' || c === 'butt') return c;
  return 'butt';
}

export function mapLineJoinToAndroid(join) {
  const j = String(join || 'miter').toLowerCase();
  if (j === 'round' || j === 'bevel' || j === 'miter') return j;
  return 'miter';
}

/**
 * Computes object local bounding box used for gradient coordinates when no custom bounds are passed.
 */
function getLocalGradientBounds(obj, localBounds) {
  if (localBounds && Number.isFinite(localBounds.minX) && Number.isFinite(localBounds.maxX)) {
    const w = Math.max(1e-3, localBounds.maxX - localBounds.minX);
    const h = Math.max(1e-3, localBounds.maxY - localBounds.minY);
    return { x: localBounds.minX, y: localBounds.minY, width: w, height: h };
  }
  return {
    x: 0,
    y: 0,
    width: Math.max(1, Number(obj?.transform?.width) || 100),
    height: Math.max(1, Number(obj?.transform?.height) || 100),
  };
}

/**
 * Converts an IllustraApp fill definition into Android VectorDrawable fill representation.
 */
export function convertFillToAndroid(fill, doc, obj, options = {}) {
  const inheritedAlpha = options.inheritedAlpha ?? 1;
  const minSdk = Number(options.minSdk) || 24;
  const precision = options.precision ?? 2;
  const objOpacity = obj?.opacity ?? 1;
  const fillOpacity = fill?.opacity ?? 1;
  const combinedAlpha = clampAlpha(inheritedAlpha * objOpacity * fillOpacity);

  if (!fill || fill.type === 'none') {
    return { kind: 'none', warnings: [] };
  }

  if (fill.type === 'solid') {
    const rawColor = resolveColorWithVars(doc, fill.color || '#000000', obj?.bindings?.fillColorVarId);
    const conv = toAndroidColor(rawColor, combinedAlpha, { separateAlpha: true });
    // If fillColor itself had embedded alpha via rgba() / HEX8, separateAlpha returns hex6 + total alpha cleanly in fillAlpha!
    return {
      kind: 'solid',
      fillColor: conv.hex6,
      fillAlpha: conv.alpha,
      warnings: [],
    };
  }

  if (fill.type === 'linear' || fill.type === 'radial') {
    const stops = (fill.gradientStops && fill.gradientStops.length > 0)
      ? fill.gradientStops
      : [{ offset: 0, color: '#000000', opacity: 1 }, { offset: 1, color: '#FFFFFF', opacity: 1 }];

    if (minSdk < 24) {
      const first = stops[0];
      const conv = toAndroidColor(first.color || '#000000', combinedAlpha * (first.opacity ?? 1), { separateAlpha: true });
      return {
        kind: 'solid',
        fillColor: conv.hex6,
        fillAlpha: conv.alpha,
        warnings: [
          {
            code: 'gradient-minsdk-fallback',
            tier: 'lossy',
            objectId: obj?.id,
            objectName: obj?.name,
            message: `Gradiente ${fill.type === 'linear' ? 'linear' : 'radial'} convertido para cor sólida porque minSdk=${minSdk} não suporta <gradient> em VectorDrawable (requer API 24+).`,
          },
        ],
      };
    }

    const bounds = getLocalGradientBounds(obj, options.localBounds);
    const matrix = options.gradientMatrix || null;

    if (fill.type === 'linear') {
      const rad = ((Number(fill.gradientAngle) || 0) * Math.PI) / 180;
      const lx1 = bounds.x + bounds.width * (0.5 - 0.5 * Math.cos(rad));
      const ly1 = bounds.y + bounds.height * (0.5 - 0.5 * Math.sin(rad));
      const lx2 = bounds.x + bounds.width * (0.5 + 0.5 * Math.cos(rad));
      const ly2 = bounds.y + bounds.height * (0.5 + 0.5 * Math.sin(rad));
      const p1 = matrix ? matApplyPoint(matrix, { x: lx1, y: ly1 }) : { x: lx1, y: ly1 };
      const p2 = matrix ? matApplyPoint(matrix, { x: lx2, y: ly2 }) : { x: lx2, y: ly2 };

      const androidStops = stops.map((s) => {
        const stopColor = toAndroidColor(s.color || '#000000', combinedAlpha * (s.opacity ?? 1), { forceArgb: true });
        return {
          offset: Number(clampAlpha(s.offset ?? 0).toFixed(3)),
          color: stopColor.argb8,
        };
      });

      return {
        kind: 'gradient',
        gradient: {
          type: 'linear',
          startX: Number(formatNum(p1.x, precision)),
          startY: Number(formatNum(p1.y, precision)),
          endX: Number(formatNum(p2.x, precision)),
          endY: Number(formatNum(p2.y, precision)),
          stops: androidStops,
        },
        fillAlpha: 1,
        warnings: [],
      };
    }

    // Radial gradient
    const lcx = bounds.x + bounds.width * 0.5;
    const lcy = bounds.y + bounds.height * 0.5;
    const lrx = bounds.x + bounds.width;
    const lry = bounds.y + bounds.height * 0.5;
    const pc = matrix ? matApplyPoint(matrix, { x: lcx, y: lcy }) : { x: lcx, y: lcy };
    const pr = matrix ? matApplyPoint(matrix, { x: lrx, y: lry }) : { x: lrx, y: lry };
    const radius = Math.max(0.1, Math.hypot(pr.x - pc.x, pr.y - pc.y));

    const androidStops = stops.map((s) => {
      const stopColor = toAndroidColor(s.color || '#000000', combinedAlpha * (s.opacity ?? 1), { forceArgb: true });
      return {
        offset: Number(clampAlpha(s.offset ?? 0).toFixed(3)),
        color: stopColor.argb8,
      };
    });

    return {
      kind: 'gradient',
      gradient: {
        type: 'radial',
        centerX: Number(formatNum(pc.x, precision)),
        centerY: Number(formatNum(pc.y, precision)),
        gradientRadius: Number(formatNum(radius, precision)),
        stops: androidStops,
      },
      fillAlpha: 1,
      warnings: [],
    };
  }

  if (fill.type === 'pattern') {
    const policy = options.patternPolicy || 'solidFallback';
    if (policy === 'ignore') {
      return {
        kind: 'none',
        warnings: [
          {
            code: 'pattern-ignored',
            tier: 'unsupported',
            objectId: obj?.id,
            objectName: obj?.name,
            message: 'Preenchimento por padrão (pattern) ignorado: VectorDrawable não suporta <pattern> nativo.',
          },
        ],
      };
    }
    const pat = fill.patternId ? (doc?.patterns?.[fill.patternId] || fill.patternSnapshot) : null;
    const fallbackColor = fill.patternBg || pat?.appearance?.background || fill.patternColor || '#8B5CF6';
    const instAlpha = fill.patternId ? (fill.patternInstance?.opacity ?? 1) : 1;
    const conv = toAndroidColor(fallbackColor, combinedAlpha * instAlpha, { separateAlpha: true });
    return {
      kind: 'solid',
      fillColor: conv.hex6,
      fillAlpha: conv.alpha,
      warnings: [
        {
          code: 'pattern-solid-fallback',
          tier: 'lossy',
          objectId: obj?.id,
          objectName: obj?.name,
          message: 'Padrão vetorial convertido para cor sólida equivalente (VectorDrawable não possui elemento <pattern>).',
        },
      ],
    };
  }

  return { kind: 'none', warnings: [] };
}

/**
 * Converts an IllustraApp stroke definition into Android VectorDrawable stroke attributes.
 */
export function convertStrokeToAndroid(stroke, doc, obj, options = {}) {
  if (!stroke || !(Number(stroke.width) > 0)) {
    return { enabled: false, warnings: [] };
  }
  const inheritedAlpha = options.inheritedAlpha ?? 1;
  const scaleFactor = options.strokeScale ?? 1;
  const precision = options.precision ?? 2;
  const objOpacity = obj?.opacity ?? 1;
  const strokeOpacity = stroke.opacity ?? 1;
  const combinedAlpha = clampAlpha(inheritedAlpha * objOpacity * strokeOpacity);

  const rawColor = resolveColorWithVars(doc, stroke.color || '#000000', obj?.bindings?.strokeColorVarId);
  const conv = toAndroidColor(rawColor, combinedAlpha, { separateAlpha: true });

  const warnings = [];
  if (stroke.dashStyle && stroke.dashStyle !== 'solid') {
    warnings.push({
      code: 'stroke-dash-unsupported',
      tier: 'lossy',
      objectId: obj?.id,
      objectName: obj?.name,
      message: `Traço tracejado ("${stroke.dashStyle}") convertido para linha contínua (VectorDrawable não suporta stroke-dasharray).`,
    });
  }

  const miterLimit = Number(stroke.miterLimit);
  return {
    enabled: true,
    strokeColor: conv.hex6,
    strokeAlpha: conv.alpha,
    strokeWidth: Number(formatNum(Math.max(0, Number(stroke.width) * scaleFactor), precision)),
    strokeLineCap: mapLineCapToAndroid(stroke.lineCap),
    strokeLineJoin: mapLineJoinToAndroid(stroke.lineJoin),
    strokeMiterLimit: Number.isFinite(miterLimit) && miterLimit > 0 ? Number(formatNum(miterLimit, precision)) : 4,
    warnings,
  };
}
