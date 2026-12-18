import { createId } from '../core/id.js';

const STORAGE_COLOR_KEY = 'illustra_studio_color_data_v1';

export const BUILTIN_PALETTES = [
  {
    id: 'builtin-basic',
    name: 'Cores Básicas',
    isBuiltIn: true,
    colors: [
      { id: 'b1', name: 'Preto Puro', hex: '#000000' },
      { id: 'b2', name: 'Branco Puro', hex: '#FFFFFF' },
      { id: 'b3', name: 'Vermelho', hex: '#EF4444' },
      { id: 'b4', name: 'Laranja', hex: '#F97316' },
      { id: 'b5', name: 'Amarelo', hex: '#EAB308' },
      { id: 'b6', name: 'Verde', hex: '#22C55E' },
      { id: 'b7', name: 'Ciano', hex: '#06B6D4' },
      { id: 'b8', name: 'Azul', hex: '#3B82F6' },
      { id: 'b9', name: 'Roxo', hex: '#8B5CF6' },
      { id: 'b10', name: 'Magenta', hex: '#EC4899' },
    ],
  },
  {
    id: 'builtin-primary',
    name: 'Cores Primárias',
    isBuiltIn: true,
    colors: [
      { id: 'p1', name: 'Vermelho Primário', hex: '#FF0000' },
      { id: 'p2', name: 'Azul Primário', hex: '#0000FF' },
      { id: 'p3', name: 'Amarelo Primário', hex: '#FFFF00' },
      { id: 'p4', name: 'Ciano CMYK', hex: '#00B4D8' },
      { id: 'p5', name: 'Magenta CMYK', hex: '#E6007E' },
      { id: 'p6', name: 'Amarelo CMYK', hex: '#FFE600' },
      { id: 'p7', name: 'Preto Chave', hex: '#111111' },
      { id: 'p8', name: 'Branco Base', hex: '#FAFAFA' },
    ],
  },
  {
    id: 'builtin-secondary',
    name: 'Cores Secundárias',
    isBuiltIn: true,
    colors: [
      { id: 's1', name: 'Laranja Vivo', hex: '#FF6B00' },
      { id: 's2', name: 'Verde Esmeralda', hex: '#10B981' },
      { id: 's3', name: 'Violeta', hex: '#7C3AED' },
      { id: 's4', name: 'Âmbar', hex: '#F59E0B' },
      { id: 's5', name: 'Turquesa', hex: '#14B8A6' },
      { id: 's6', name: 'Índigo', hex: '#4F46E5' },
      { id: 's7', name: 'Carmim', hex: '#E11D48' },
      { id: 's8', name: 'Lima', hex: '#84CC16' },
    ],
  },
  {
    id: 'builtin-grays',
    name: 'Tons de Cinza',
    isBuiltIn: true,
    colors: [
      { id: 'g1', name: 'Carvão 950', hex: '#09090B' },
      { id: 'g2', name: 'Grafite 900', hex: '#18181B' },
      { id: 'g3', name: 'Chumbo 800', hex: '#27272A' },
      { id: 'g4', name: 'Ardósia 700', hex: '#3F3F46' },
      { id: 'g5', name: 'Cinza 500', hex: '#71717A' },
      { id: 'g6', name: 'Cinza 400', hex: '#A1A1AA' },
      { id: 'g7', name: 'Prata 300', hex: '#D4D4D8' },
      { id: 'g8', name: 'Gelo 100', hex: '#F4F4F5' },
    ],
  },
  {
    id: 'builtin-pastel',
    name: 'Tons Pastéis',
    isBuiltIn: true,
    colors: [
      { id: 'pa1', name: 'Rosa Pétala', hex: '#FBCFE8' },
      { id: 'pa2', name: 'Pêssego Suave', hex: '#FED7AA' },
      { id: 'pa3', name: 'Creme Manteiga', hex: '#FEF08A' },
      { id: 'pa4', name: 'Menta Clara', hex: '#BBF7D0' },
      { id: 'pa5', name: 'Água Marinha', hex: '#A5F3FC' },
      { id: 'pa6', name: 'Azul Céu', hex: '#BAE6FD' },
      { id: 'pa7', name: 'Lavanda', hex: '#DDD6FE' },
      { id: 'pa8', name: 'Lilás Névoa', hex: '#F5D0FE' },
    ],
  },
  {
    id: 'builtin-vibrant',
    name: 'Cores Vibrantes',
    isBuiltIn: true,
    colors: [
      { id: 'v1', name: 'Neon Roxo', hex: '#A855F7' },
      { id: 'v2', name: 'Ciano Elétrico', hex: '#00F5D4' },
      { id: 'v3', name: 'Rosa Choque', hex: '#F72585' },
      { id: 'v4', name: 'Azul Elétrico', hex: '#3A86FF' },
      { id: 'v5', name: 'Amarelo Solar', hex: '#FFBE0B' },
      { id: 'v6', name: 'Laranja Chama', hex: '#FB5607' },
      { id: 'v7', name: 'Verde Limão', hex: '#38B000' },
      { id: 'v8', name: 'Turquesa Neon', hex: '#00BBF9' },
    ],
  },
  {
    id: 'builtin-dark',
    name: 'Tons Escuros',
    isBuiltIn: true,
    colors: [
      { id: 'd1', name: 'Obsidiana', hex: '#0F172A' },
      { id: 'd2', name: 'Marinho Profundo', hex: '#1E1B4B' },
      { id: 'd3', name: 'Floresta Escura', hex: '#064E3B' },
      { id: 'd4', name: 'Vinho Nobre', hex: '#4C0519' },
      { id: 'd5', name: 'Ameixa Sombria', hex: '#3B0764' },
      { id: 'd6', name: 'Café Torrado', hex: '#451A03' },
      { id: 'd7', name: 'Petróleo', hex: '#164E63' },
      { id: 'd8', name: 'Ônix', hex: '#141518' },
    ],
  },
  {
    id: 'builtin-natural',
    name: 'Tons Naturais',
    isBuiltIn: true,
    colors: [
      { id: 'n1', name: 'Terracota', hex: '#C2410C' },
      { id: 'n2', name: 'Ocre Areia', hex: '#D97706' },
      { id: 'n3', name: 'Oliva', hex: '#65A30D' },
      { id: 'n4', name: 'Musgo', hex: '#15803D' },
      { id: 'n5', name: 'Argila', hex: '#A16207' },
      { id: 'n6', name: 'Linho', hex: '#E7E5E4' },
      { id: 'n7', name: 'Madeira Cedro', hex: '#78350F' },
      { id: 'n8', name: 'Mar Profundo', hex: '#0369A1' },
    ],
  },
];

export function clampNum(v, min, max) {
  const n = Number(v);
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, n));
}

export function clampByte(v) {
  return Math.round(clampNum(v, 0, 255));
}

export function clampAlpha(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return 1;
  return Math.round(Math.max(0, Math.min(1, n)) * 1000) / 1000;
}

function byteToHex(n) {
  return clampByte(n).toString(16).padStart(2, '0').toUpperCase();
}

/**
 * Validates and parses HEX color (#RGB, #RGBA, #RRGGBB, #RRGGBBAA, with or without '#').
 */
export function parseHex(raw) {
  if (typeof raw !== 'string') {
    return { ok: false, error: 'Valor HEX inválido.' };
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, error: 'Informe um código HEX (ex: #FF5733 ou #FF573380).' };
  }
  const clean = trimmed.startsWith('#') ? trimmed.slice(1) : trimmed;
  if (!/^[0-9a-fA-F]+$/.test(clean)) {
    return { ok: false, error: 'Código HEX deve conter apenas dígitos de 0–9 e A–F.' };
  }
  if (![3, 4, 6, 8].includes(clean.length)) {
    return { ok: false, error: 'HEX deve ter 3, 4, 6 ou 8 caracteres (ex: #FF5733).' };
  }

  let r, g, b, a = 1;
  if (clean.length === 3 || clean.length === 4) {
    r = parseInt(clean[0] + clean[0], 16);
    g = parseInt(clean[1] + clean[1], 16);
    b = parseInt(clean[2] + clean[2], 16);
    if (clean.length === 4) {
      a = clampAlpha(parseInt(clean[3] + clean[3], 16) / 255);
    }
  } else {
    r = parseInt(clean.slice(0, 2), 16);
    g = parseInt(clean.slice(2, 4), 16);
    b = parseInt(clean.slice(4, 6), 16);
    if (clean.length === 8) {
      a = clampAlpha(parseInt(clean.slice(6, 8), 16) / 255);
    }
  }

  const hex6 = `#${byteToHex(r)}${byteToHex(g)}${byteToHex(b)}`;
  const hex8 = `${hex6}${byteToHex(Math.round(a * 255))}`;
  return { ok: true, r, g, b, a, hex6, hex8, hasAlpha: clean.length === 4 || clean.length === 8 };
}

export function formatHex(rgba, { includeHash = true, includeAlpha = false } = {}) {
  const r = clampByte(rgba?.r ?? 0);
  const g = clampByte(rgba?.g ?? 0);
  const b = clampByte(rgba?.b ?? 0);
  const a = clampAlpha(rgba?.a ?? 1);
  const body = `${byteToHex(r)}${byteToHex(g)}${byteToHex(b)}${includeAlpha ? byteToHex(Math.round(a * 255)) : ''}`;
  return includeHash ? `#${body}` : body;
}

export function rgbToHsl(r, g, b) {
  const rn = clampByte(r) / 255;
  const gn = clampByte(g) / 255;
  const bn = clampByte(b) / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;

  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case rn:
        h = (gn - bn) / d + (gn < bn ? 6 : 0);
        break;
      case gn:
        h = (bn - rn) / d + 2;
        break;
      default:
        h = (rn - gn) / d + 4;
        break;
    }
    h /= 6;
  }

  return {
    h: Math.round(h * 360) % 360,
    s: Math.round(s * 100),
    l: Math.round(l * 100),
  };
}

export function hslToRgb(h, s, l) {
  const hn = (((Number(h) || 0) % 360) + 360) % 360 / 360;
  const sn = clampNum(s, 0, 100) / 100;
  const ln = clampNum(l, 0, 100) / 100;

  if (sn === 0) {
    const v = Math.round(ln * 255);
    return { r: v, g: v, b: v };
  }

  const hue2rgb = (p, q, t) => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };

  const q = ln < 0.5 ? ln * (1 + sn) : ln + sn - ln * sn;
  const p = 2 * ln - q;
  return {
    r: clampByte(hue2rgb(p, q, hn + 1 / 3) * 255),
    g: clampByte(hue2rgb(p, q, hn) * 255),
    b: clampByte(hue2rgb(p, q, hn - 1 / 3) * 255),
  };
}

export function rgbToHsv(r, g, b) {
  const rn = clampByte(r) / 255;
  const gn = clampByte(g) / 255;
  const bn = clampByte(b) / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;
  const v = max;
  const s = max === 0 ? 0 : d / max;
  let h = 0;

  if (d !== 0) {
    switch (max) {
      case rn:
        h = (gn - bn) / d + (gn < bn ? 6 : 0);
        break;
      case gn:
        h = (bn - rn) / d + 2;
        break;
      default:
        h = (rn - gn) / d + 4;
        break;
    }
    h /= 6;
  }

  return {
    h: Math.round(h * 360) % 360,
    s: Math.round(s * 100),
    v: Math.round(v * 100),
  };
}

export function hsvToRgb(h, s, v) {
  const hn = (((Number(h) || 0) % 360) + 360) % 360;
  const sn = clampNum(s, 0, 100) / 100;
  const vn = clampNum(v, 0, 100) / 100;
  const c = vn * sn;
  const x = c * (1 - Math.abs(((hn / 60) % 2) - 1));
  const m = vn - c;

  let rp = 0, gp = 0, bp = 0;
  if (hn < 60) [rp, gp, bp] = [c, x, 0];
  else if (hn < 120) [rp, gp, bp] = [x, c, 0];
  else if (hn < 180) [rp, gp, bp] = [0, c, x];
  else if (hn < 240) [rp, gp, bp] = [0, x, c];
  else if (hn < 300) [rp, gp, bp] = [x, 0, c];
  else [rp, gp, bp] = [c, 0, x];

  return {
    r: clampByte((rp + m) * 255),
    g: clampByte((gp + m) * 255),
    b: clampByte((bp + m) * 255),
  };
}

export function parseColorString(input, fallbackAlpha = 1) {
  if (!input) return { ok: false, error: 'Cor vazia.' };
  if (typeof input === 'object') {
    const r = clampByte(input.r ?? 0);
    const g = clampByte(input.g ?? 0);
    const b = clampByte(input.b ?? 0);
    const a = clampAlpha(input.a ?? fallbackAlpha);
    return { ok: true, r, g, b, a };
  }
  const str = String(input).trim();
  if (str.toLowerCase() === 'transparent') {
    return { ok: true, r: 0, g: 0, b: 0, a: 0 };
  }
  const hexRes = parseHex(str);
  if (hexRes.ok) {
    return {
      ok: true,
      r: hexRes.r,
      g: hexRes.g,
      b: hexRes.b,
      a: hexRes.hasAlpha ? hexRes.a : clampAlpha(fallbackAlpha),
    };
  }
  const rgbMatch = str.match(/^rgba?\(\s*([\d.]+)\s*[,\s]\s*([\d.]+)\s*[,\s]\s*([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/i);
  if (rgbMatch) {
    let a = clampAlpha(fallbackAlpha);
    if (rgbMatch[4] !== undefined) {
      a = rgbMatch[4].endsWith('%') ? clampAlpha(parseFloat(rgbMatch[4]) / 100) : clampAlpha(parseFloat(rgbMatch[4]));
    }
    return {
      ok: true,
      r: clampByte(rgbMatch[1]),
      g: clampByte(rgbMatch[2]),
      b: clampByte(rgbMatch[3]),
      a,
    };
  }
  const hslMatch = str.match(/^hsla?\(\s*([-\d.]+)\s*[,\s]\s*([\d.]+)%?\s*[,\s]\s*([\d.]+)%?(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/i);
  if (hslMatch) {
    const rgb = hslToRgb(hslMatch[1], hslMatch[2], hslMatch[3]);
    let a = clampAlpha(fallbackAlpha);
    if (hslMatch[4] !== undefined) {
      a = hslMatch[4].endsWith('%') ? clampAlpha(parseFloat(hslMatch[4]) / 100) : clampAlpha(parseFloat(hslMatch[4]));
    }
    return { ok: true, ...rgb, a };
  }
  return { ok: false, error: 'Formato de cor não reconhecido.' };
}

export function rgbaToAll(rgba) {
  const r = clampByte(rgba?.r ?? 0);
  const g = clampByte(rgba?.g ?? 0);
  const b = clampByte(rgba?.b ?? 0);
  const a = clampAlpha(rgba?.a ?? 1);
  const hsl = rgbToHsl(r, g, b);
  const hsv = rgbToHsv(r, g, b);
  const hex6 = formatHex({ r, g, b, a }, { includeHash: true, includeAlpha: false });
  const hex8 = formatHex({ r, g, b, a }, { includeHash: true, includeAlpha: true });
  const cssRgba = `rgba(${r}, ${g}, ${b}, ${Number(a.toFixed(2))})`;
  return {
    r,
    g,
    b,
    a,
    hex6,
    hex8,
    hsl: { ...hsl, a },
    hsv: { ...hsv, a },
    cssRgba,
  };
}

export function normalizeSvgColorAndOpacity(colorStr, opacity = 1) {
  const parsed = parseColorString(colorStr, opacity);
  if (!parsed.ok) return { hex: '#8B5CF6', opacity: clampAlpha(opacity), rgba: { r: 139, g: 92, b: 246, a: clampAlpha(opacity) } };
  const hex = formatHex(parsed, { includeHash: true, includeAlpha: false });
  return {
    hex,
    opacity: parsed.a,
    rgba: { r: parsed.r, g: parsed.g, b: parsed.b, a: parsed.a },
  };
}

export function blendRgbaOver(fg, bg) {
  const fa = clampAlpha(fg.a ?? 1);
  const ba = clampAlpha(bg.a ?? 1);
  const outA = fa + ba * (1 - fa);
  if (outA <= 0.0001) return { r: 0, g: 0, b: 0, a: 0 };
  return {
    r: clampByte((fg.r * fa + bg.r * ba * (1 - fa)) / outA),
    g: clampByte((fg.g * fa + bg.g * ba * (1 - fa)) / outA),
    b: clampByte((fg.b * fa + bg.b * ba * (1 - fa)) / outA),
    a: clampAlpha(outA),
  };
}

export function colorDistance(c1, c2) {
  const dr = (c1.r - c2.r);
  const dg = (c1.g - c2.g);
  const db = (c1.b - c2.b);
  const rmean = (c1.r + c2.r) * 0.5;
  return Math.sqrt((2 + rmean / 256) * dr * dr + 4 * dg * dg + (2 + (255 - rmean) / 256) * db * db);
}

/**
 * Extracts predominant deduplicated colors from RGBA samples using weighted clustering.
 */
export function quantizeAndExtractPalette(samples, { maxColors = 8, threshold = 42 } = {}) {
  if (!Array.isArray(samples) || samples.length === 0) return [];

  // Pre-bucket into 5-bit per channel for fast O(N) aggregation
  const buckets = new Map();
  for (const s of samples) {
    if (!s || (s.a !== undefined && s.a < 0.05)) continue;
    const r = clampByte(s.r);
    const g = clampByte(s.g);
    const b = clampByte(s.b);
    const weight = Number.isFinite(s.weight) ? s.weight : 1;
    const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
    let entry = buckets.get(key);
    if (!entry) {
      entry = { sumR: 0, sumG: 0, sumB: 0, count: 0 };
      buckets.set(key, entry);
    }
    entry.sumR += r * weight;
    entry.sumG += g * weight;
    entry.sumB += b * weight;
    entry.count += weight;
  }

  const sorted = Array.from(buckets.values())
    .map((e) => ({
      r: clampByte(e.sumR / e.count),
      g: clampByte(e.sumG / e.count),
      b: clampByte(e.sumB / e.count),
      a: 1,
      weight: e.count,
    }))
    .sort((a, b) => b.weight - a.weight);

  const clusters = [];
  for (const c of sorted) {
    const match = clusters.find((cl) => colorDistance(cl, c) < threshold);
    if (match) {
      const tot = match.weight + c.weight;
      match.r = clampByte((match.r * match.weight + c.r * c.weight) / tot);
      match.g = clampByte((match.g * match.weight + c.g * c.weight) / tot);
      match.b = clampByte((match.b * match.weight + c.b * c.weight) / tot);
      match.weight = tot;
    } else {
      clusters.push({ ...c });
    }
  }

  return clusters
    .sort((a, b) => b.weight - a.weight)
    .slice(0, maxColors)
    .map((cl) => createSwatchEntry({ r: cl.r, g: cl.g, b: cl.b, a: 1 }));
}

export function createSwatchEntry(colorInput, name = '') {
  const parsed = parseColorString(colorInput, 1);
  const rgba = parsed.ok ? { r: parsed.r, g: parsed.g, b: parsed.b, a: parsed.a } : { r: 139, g: 92, b: 246, a: 1 };
  const hex = formatHex(rgba, { includeHash: true, includeAlpha: rgba.a < 0.999 });
  return {
    id: createId('sw'),
    name: name || hex,
    hex,
    rgba,
    createdAt: Date.now(),
  };
}

function hydratePalette(pal) {
  return {
    id: pal.id || createId('pal'),
    name: pal.name || 'Paleta Personalizada',
    isBuiltIn: Boolean(pal.isBuiltIn),
    colors: (pal.colors || []).map((c) => {
      const parsed = parseColorString(c.rgba || c.hex, c.rgba?.a ?? 1);
      const rgba = parsed.ok ? { r: parsed.r, g: parsed.g, b: parsed.b, a: parsed.a } : { r: 139, g: 92, b: 246, a: 1 };
      const hex = formatHex(rgba, { includeHash: true, includeAlpha: rgba.a < 0.999 });
      return {
        id: c.id || createId('sw'),
        name: c.name || hex,
        hex,
        rgba,
        createdAt: c.createdAt || Date.now(),
      };
    }),
  };
}

export function getDefaultColorStore() {
  return {
    palettes: BUILTIN_PALETTES.map(hydratePalette),
    favorites: [],
    history: [],
    activePaletteId: BUILTIN_PALETTES[0].id,
  };
}

export function loadColorStore() {
  try {
    const raw = localStorage.getItem(STORAGE_COLOR_KEY);
    if (!raw) return getDefaultColorStore();
    const parsed = JSON.parse(raw);
    const def = getDefaultColorStore();
    const storedPalettes = Array.isArray(parsed.palettes) ? parsed.palettes.map(hydratePalette) : [];
    // Ensure all built-ins exist unless user customized/kept them
    const byId = new Map(storedPalettes.map((p) => [p.id, p]));
    def.palettes.forEach((bp) => {
      if (!byId.has(bp.id)) storedPalettes.unshift(bp);
    });
    return {
      palettes: storedPalettes.length > 0 ? storedPalettes : def.palettes,
      favorites: Array.isArray(parsed.favorites) ? parsed.favorites.map((c) => createSwatchEntry(c.rgba || c.hex, c.name)) : [],
      history: Array.isArray(parsed.history) ? parsed.history.map((c) => createSwatchEntry(c.rgba || c.hex, c.name)) : [],
      activePaletteId: parsed.activePaletteId || storedPalettes[0]?.id || def.activePaletteId,
    };
  } catch {
    return getDefaultColorStore();
  }
}

export function saveColorStore(store) {
  try {
    localStorage.setItem(STORAGE_COLOR_KEY, JSON.stringify(store));
  } catch {
    // Ignore storage quota errors
  }
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
    window.dispatchEvent(new CustomEvent('illustra:color-store-updated', { detail: { store } }));
  }
}

export function subscribeColorStoreChanges(listener) {
  if (typeof window === 'undefined' || typeof window.addEventListener !== 'function' || typeof listener !== 'function') {
    return () => {};
  }
  const handler = (ev) => {
    listener(ev?.detail?.store || loadColorStore());
  };
  window.addEventListener('illustra:color-store-updated', handler);
  return () => window.removeEventListener('illustra:color-store-updated', handler);
}

export function pushColorHistory(store, colorInput, maxItems = 32) {
  const entry = createSwatchEntry(colorInput);
  const prev = store.history?.[0];
  if (
    prev &&
    prev.hex.toUpperCase() === entry.hex.toUpperCase() &&
    Math.abs((prev.rgba?.a ?? 1) - (entry.rgba?.a ?? 1)) < 0.01
  ) {
    return store;
  }
  const filtered = (store.history || []).filter(
    (item) => !(item.hex.toUpperCase() === entry.hex.toUpperCase() && Math.abs((item.rgba?.a ?? 1) - (entry.rgba?.a ?? 1)) < 0.01)
  );
  const next = {
    ...store,
    history: [entry, ...filtered].slice(0, maxItems),
  };
  saveColorStore(next);
  return next;
}

export function exportPaletteJson(palette) {
  return JSON.stringify(
    {
      format: 'illustra-palette-v1',
      name: palette.name,
      exportedAt: new Date().toISOString(),
      colors: (palette.colors || []).map((c) => ({
        id: c.id,
        name: c.name,
        hex: c.hex,
        rgba: c.rgba,
        createdAt: c.createdAt,
      })),
    },
    null,
    2
  );
}

export function importPaletteData(rawText, fallbackName = 'Paleta Importada') {
  const trimmed = String(rawText || '').trim();
  if (!trimmed) return { ok: false, error: 'Arquivo de paleta vazio.' };

  // Try JSON first
  try {
    const parsed = JSON.parse(trimmed);
    const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.colors) ? parsed.colors : null;
    if (list && list.length > 0) {
      const colors = list
        .map((item) => {
          if (typeof item === 'string') {
            const p = parseColorString(item);
            return p.ok ? createSwatchEntry(p) : null;
          }
          if (item && (item.hex || item.rgba)) {
            return createSwatchEntry(item.rgba || item.hex, item.name);
          }
          return null;
        })
        .filter(Boolean);
      if (colors.length > 0) {
        return {
          ok: true,
          palette: {
            id: createId('pal'),
            name: parsed?.name || fallbackName,
            isBuiltIn: false,
            colors,
          },
        };
      }
    }
  } catch {
    // Fallback to plain HEX / GPL text list
  }

  // Extract any HEX codes from plain text / CSS / GPL
  const hexMatches = trimmed.match(/#?[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?\b/g) || [];
  const colors = [];
  const seen = new Set();
  for (const m of hexMatches) {
    const p = parseHex(m);
    if (p.ok && !seen.has(p.hex8)) {
      seen.add(p.hex8);
      colors.push(createSwatchEntry(p));
    }
  }
  if (colors.length > 0) {
    return {
      ok: true,
      palette: {
        id: createId('pal'),
        name: fallbackName,
        isBuiltIn: false,
        colors,
      },
    };
  }
  return { ok: false, error: 'Nenhuma cor válida encontrada no arquivo importado.' };
}
