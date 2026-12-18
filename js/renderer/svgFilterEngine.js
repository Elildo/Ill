// Unified SVG Filter Pipeline Engine (Importer + Live SVG Renderer + SVG Exporter + Filter Presets)

const FILTER_PRESETS_STORAGE_KEY = 'illustra_filter_presets_v1';

export const BUILTIN_FILTER_PRESETS = [
  {
    id: 'preset_soft_shadow',
    name: 'Sombra Suave',
    effects: [
      { type: 'drop-shadow', offsetX: 0, offsetY: 10, blur: 20, color: '#000000', opacity: 0.35, visible: true },
    ],
  },
  {
    id: 'preset_neon_glow',
    name: 'Brilho Neon',
    effects: [
      { type: 'outer-glow', offsetX: 0, offsetY: 0, blur: 18, color: '#8B5CF6', opacity: 0.85, visible: true },
      { type: 'component-transfer', brightness: 1.08, contrast: 1.15, gamma: 1, visible: true },
    ],
  },
  {
    id: 'preset_vintage_bw',
    name: 'Preto & Branco Contraste',
    effects: [
      { type: 'color-matrix', matrixType: 'saturate', values: '0', visible: true },
      { type: 'component-transfer', brightness: 1.02, contrast: 1.35, gamma: 0.95, visible: true },
    ],
  },
  {
    id: 'preset_sharpen_emboss',
    name: 'Nitidez Profissional',
    effects: [
      { type: 'convolve-matrix', preset: 'sharpen', order: '3', kernelMatrix: '0 -1 0 -1 5 -1 0 -1 0', divisor: 1, bias: 0, visible: true },
    ],
  },
  {
    id: 'preset_glass_blur',
    name: 'Vidro Fosco',
    effects: [
      { type: 'gaussian-blur', blur: 12, visible: true },
      { type: 'turbulence', turbulenceType: 'fractalNoise', baseFrequency: '0.04', numOctaves: 2, seed: 3, visible: true },
      { type: 'displacement-map', scale: 8, xChannelSelector: 'R', yChannelSelector: 'G', visible: true },
    ],
  },
  {
    id: 'preset_3d_relief',
    name: 'Relevo Iluminado',
    effects: [
      { type: 'diffuse-lighting', surfaceScale: 3, diffuseConstant: 1.2, lightingColor: '#ffffff', azimuth: 45, elevation: 55, visible: true },
    ],
  },
];

export const EFFECT_TYPE_LABELS = {
  'drop-shadow': 'Sombra Projetada',
  'inner-shadow': 'Sombra Interna',
  'long-shadow': 'Sombra Longa',
  'outer-glow': 'Brilho Externo',
  'gaussian-blur': 'Desfoque Gaussiano',
  'color-matrix': 'Matriz de Cor (ColorMatrix)',
  'component-transfer': 'Brilho / Contraste / Gama',
  'morphology': 'Morfologia (Engrossar/Afinar)',
  'turbulence': 'Ruído / Turbulência',
  'displacement-map': 'Mapa de Deslocamento',
  'convolve-matrix': 'Convolução (Nitidez/Bordas)',
  'diffuse-lighting': 'Iluminação Difusa',
  'specular-lighting': 'Iluminação Especular',
  'blend': 'Mesclagem (feBlend)',
  'composite': 'Composição (feComposite)',
  'offset': 'Deslocamento (feOffset)',
  'flood': 'Preenchimento (feFlood)',
  'tile': 'Ladrilho (feTile)',
  'image': 'Imagem SVG (feImage)',
  'merge': 'Mesclar Camadas (feMerge)',
};

export const CONVOLVE_PRESETS = {
  sharpen: { label: 'Nitidez', order: '3', kernelMatrix: '0 -1 0 -1 5 -1 0 -1 0', divisor: 1, bias: 0 },
  edge: { label: 'Detectar Bordas', order: '3', kernelMatrix: '-1 -1 -1 -1 8 -1 -1 -1 -1', divisor: 1, bias: 0 },
  emboss: { label: 'Relevo', order: '3', kernelMatrix: '-2 -1 0 -1 1 1 0 1 2', divisor: 1, bias: 0 },
  boxBlur: { label: 'Suavização 3×3', order: '3', kernelMatrix: '1 1 1 1 1 1 1 1 1', divisor: 9, bias: 0 },
};

export function loadUserFilterPresets() {
  try {
    const raw = localStorage.getItem(FILTER_PRESETS_STORAGE_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

export function saveUserFilterPreset(name, effects) {
  const cleanName = String(name || '').trim() || `Preset ${new Date().toLocaleTimeString()}`;
  const current = loadUserFilterPresets();
  const next = [
    ...current,
    {
      id: `ufp_${Date.now().toString(36)}`,
      name: cleanName,
      effects: JSON.parse(JSON.stringify(effects || [])),
    },
  ];
  try {
    localStorage.setItem(FILTER_PRESETS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore quota errors
  }
  return next;
}

export function deleteUserFilterPreset(presetId) {
  const current = loadUserFilterPresets().filter((p) => p.id !== presetId);
  try {
    localStorage.setItem(FILTER_PRESETS_STORAGE_KEY, JSON.stringify(current));
  } catch {}
  return current;
}

export function createDefaultEffectByType(type, createIdFn) {
  const id = createIdFn ? createIdFn('eff') : `eff_${Math.random().toString(36).slice(2, 9)}`;
  switch (type) {
    case 'outer-glow':
      return { id, type, color: '#8B5CF6', opacity: 0.75, offsetX: 0, offsetY: 0, blur: 14, visible: true };
    case 'gaussian-blur':
      return { id, type, blur: 10, offsetX: 0, offsetY: 0, color: '#000000', opacity: 1, visible: true };
    case 'color-matrix':
      return { id, type, matrixType: 'saturate', values: '0.35', visible: true };
    case 'component-transfer':
      return { id, type, brightness: 1.1, contrast: 1.15, gamma: 1.0, visible: true };
    case 'morphology':
      return { id, type, operator: 'dilate', radiusX: 2, radiusY: 2, visible: true };
    case 'turbulence':
      return { id, type, turbulenceType: 'fractalNoise', baseFrequency: '0.03', numOctaves: 3, seed: 1, visible: true };
    case 'displacement-map':
      return { id, type, scale: 16, xChannelSelector: 'R', yChannelSelector: 'G', autoTurbulence: true, baseFrequency: '0.03', numOctaves: 2, visible: true };
    case 'convolve-matrix':
      return { id, type, preset: 'sharpen', order: '3', kernelMatrix: '0 -1 0 -1 5 -1 0 -1 0', divisor: 1, bias: 0, visible: true };
    case 'diffuse-lighting':
      return { id, type, surfaceScale: 3, diffuseConstant: 1.1, lightingColor: '#ffffff', azimuth: 45, elevation: 55, visible: true };
    case 'specular-lighting':
      return { id, type, surfaceScale: 3, specularConstant: 1.2, specularExponent: 22, lightingColor: '#ffffff', azimuth: 45, elevation: 60, visible: true };
    case 'blend':
      return { id, type, mode: 'multiply', visible: true };
    case 'composite':
      return { id, type, operator: 'in', k1: 0, k2: 1, k3: 1, k4: 0, visible: true };
    case 'offset':
      return { id, type, offsetX: 8, offsetY: 8, visible: true };
    case 'flood':
      return { id, type, color: '#8B5CF6', opacity: 0.4, visible: true };
    case 'tile':
      return { id, type, x: 0, y: 0, width: 64, height: 64, visible: true };
    case 'image':
      return { id, type, href: '', preserveAspectRatio: 'xMidYMid slice', visible: true };
    case 'merge':
      return { id, type, mergeSourceGraphic: true, visible: true };
    case 'inner-shadow':
    case 'long-shadow':
    case 'drop-shadow':
    default:
      return { id, type: type || 'drop-shadow', color: '#000000', opacity: 0.55, offsetX: 6, offsetY: 8, blur: 12, visible: true };
  }
}

function escapeAttr(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function buildFilterPrimitivesList(effects) {
  const active = (effects || []).filter((e) => e && e.visible !== false);
  if (active.length === 0) return [];
  const primitives = [];
  let prevRes = 'SourceGraphic';

  active.forEach((ef, idx) => {
    const tag = `ef_${idx}`;
    const out = `res_${idx}`;

    if (ef.type === 'drop-shadow') {
      primitives.push({
        tag: 'feDropShadow',
        attrs: {
          in: prevRes,
          dx: ef.offsetX ?? 0,
          dy: ef.offsetY ?? 0,
          stdDeviation: Math.max(0, (ef.blur ?? 0) / 2),
          'flood-color': ef.color || '#000000',
          'flood-opacity': ef.opacity ?? 0.5,
          result: out,
        },
      });
      prevRes = out;
    } else if (ef.type === 'outer-glow') {
      primitives.push({
        tag: 'feDropShadow',
        attrs: {
          in: prevRes,
          dx: 0,
          dy: 0,
          stdDeviation: Math.max(1, (ef.blur ?? 8) / 2),
          'flood-color': ef.color || '#8B5CF6',
          'flood-opacity': ef.opacity ?? 0.75,
          result: out,
        },
      });
      prevRes = out;
    } else if (ef.type === 'long-shadow') {
      primitives.push({
        tag: 'feDropShadow',
        attrs: {
          in: prevRes,
          dx: (ef.offsetX ?? 6) * 2,
          dy: (ef.offsetY ?? 6) * 2,
          stdDeviation: Math.max(0.5, (ef.blur ?? 4) / 4),
          'flood-color': ef.color || '#000000',
          'flood-opacity': ef.opacity ?? 0.5,
          result: out,
        },
      });
      prevRes = out;
    } else if (ef.type === 'inner-shadow') {
      primitives.push({ tag: 'feOffset', attrs: { dx: ef.offsetX ?? 4, dy: ef.offsetY ?? 4, in: 'SourceAlpha', result: `${tag}_off` } });
      primitives.push({ tag: 'feGaussianBlur', attrs: { stdDeviation: Math.max(0, (ef.blur ?? 8) / 2), in: `${tag}_off`, result: `${tag}_blur` } });
      primitives.push({ tag: 'feComposite', attrs: { in: `${tag}_blur`, in2: 'SourceAlpha', operator: 'arithmetic', k2: '-1', k3: '1', result: `${tag}_in` } });
      primitives.push({ tag: 'feFlood', attrs: { 'flood-color': ef.color || '#000000', 'flood-opacity': ef.opacity ?? 0.5, result: `${tag}_fl` } });
      primitives.push({ tag: 'feComposite', attrs: { in: `${tag}_fl`, in2: `${tag}_in`, operator: 'in', result: `${tag}_sh` } });
      primitives.push({
        tag: 'feMerge',
        attrs: { result: out },
        children: [
          { tag: 'feMergeNode', attrs: { in: prevRes } },
          { tag: 'feMergeNode', attrs: { in: `${tag}_sh` } },
        ],
      });
      prevRes = out;
    } else if (ef.type === 'gaussian-blur') {
      primitives.push({
        tag: 'feGaussianBlur',
        attrs: { in: prevRes, stdDeviation: Math.max(0, (ef.blur ?? 0) / 2), result: out },
      });
      prevRes = out;
    } else if (ef.type === 'color-matrix') {
      const cmAttrs = { in: prevRes, type: ef.matrixType || 'matrix', result: out };
      if (ef.values !== undefined && ef.values !== '') cmAttrs.values = ef.values;
      primitives.push({ tag: 'feColorMatrix', attrs: cmAttrs });
      prevRes = out;
    } else if (ef.type === 'component-transfer') {
      const b = Number(ef.brightness ?? 1);
      const c = Number(ef.contrast ?? 1);
      const g = Math.max(0.05, Number(ef.gamma ?? 1));
      const intercept = (1 - c) * 0.5 + (b - 1) * 0.5;
      const slope = c;
      const children = ['feFuncR', 'feFuncG', 'feFuncB'].map((fn) => ({
        tag: fn,
        attrs: Math.abs(g - 1) > 0.01
          ? { type: 'gamma', amplitude: slope.toFixed(3), exponent: (1 / g).toFixed(3), offset: intercept.toFixed(3) }
          : { type: 'linear', slope: slope.toFixed(3), intercept: intercept.toFixed(3) },
      }));
      primitives.push({ tag: 'feComponentTransfer', attrs: { in: prevRes, result: out }, children });
      prevRes = out;
    } else if (ef.type === 'morphology') {
      const rx = Math.max(0, Number(ef.radiusX ?? 2));
      const ry = Math.max(0, Number(ef.radiusY ?? rx));
      primitives.push({
        tag: 'feMorphology',
        attrs: {
          in: prevRes,
          operator: ef.operator === 'erode' ? 'erode' : 'dilate',
          radius: rx === ry ? `${rx}` : `${rx} ${ry}`,
          result: out,
        },
      });
      prevRes = out;
    } else if (ef.type === 'turbulence') {
      primitives.push({
        tag: 'feTurbulence',
        attrs: {
          type: ef.turbulenceType === 'turbulence' ? 'turbulence' : 'fractalNoise',
          baseFrequency: ef.baseFrequency || '0.03',
          numOctaves: Math.max(1, Math.min(8, parseInt(ef.numOctaves ?? 3, 10) || 3)),
          seed: parseInt(ef.seed ?? 1, 10) || 1,
          result: `${tag}_noise`,
        },
      });
      primitives.push({
        tag: 'feBlend',
        attrs: { in: prevRes, in2: `${tag}_noise`, mode: 'soft-light', result: `${tag}_blend` },
      });
      primitives.push({
        tag: 'feComposite',
        attrs: { in: `${tag}_blend`, in2: prevRes, operator: 'in', result: out },
      });
      prevRes = out;
    } else if (ef.type === 'displacement-map') {
      let in2Ref = `${tag}_noise`;
      if (ef.autoTurbulence !== false) {
        primitives.push({
          tag: 'feTurbulence',
          attrs: {
            type: 'fractalNoise',
            baseFrequency: ef.baseFrequency || '0.03',
            numOctaves: Math.max(1, Math.min(8, parseInt(ef.numOctaves ?? 2, 10) || 2)),
            result: in2Ref,
          },
        });
      } else {
        in2Ref = prevRes;
      }
      primitives.push({
        tag: 'feDisplacementMap',
        attrs: {
          in: prevRes,
          in2: in2Ref,
          scale: ef.scale ?? 12,
          xChannelSelector: ef.xChannelSelector || 'R',
          yChannelSelector: ef.yChannelSelector || 'G',
          result: out,
        },
      });
      prevRes = out;
    } else if (ef.type === 'convolve-matrix') {
      primitives.push({
        tag: 'feConvolveMatrix',
        attrs: {
          in: prevRes,
          order: ef.order || '3',
          kernelMatrix: ef.kernelMatrix || '0 -1 0 -1 5 -1 0 -1 0',
          divisor: ef.divisor ?? 1,
          bias: ef.bias ?? 0,
          edgeMode: 'duplicate',
          result: out,
        },
      });
      prevRes = out;
    } else if (ef.type === 'diffuse-lighting') {
      primitives.push({
        tag: 'feDiffuseLighting',
        attrs: {
          in: prevRes,
          surfaceScale: ef.surfaceScale ?? 3,
          diffuseConstant: ef.diffuseConstant ?? 1.1,
          'lighting-color': ef.lightingColor || '#ffffff',
          result: `${tag}_light`,
        },
        children: [{ tag: 'feDistantLight', attrs: { azimuth: ef.azimuth ?? 45, elevation: ef.elevation ?? 55 } }],
      });
      primitives.push({
        tag: 'feComposite',
        attrs: { in: prevRes, in2: `${tag}_light`, operator: 'arithmetic', k1: 1, k2: 0.25, k3: 0, k4: 0, result: out },
      });
      prevRes = out;
    } else if (ef.type === 'specular-lighting') {
      primitives.push({
        tag: 'feSpecularLighting',
        attrs: {
          in: prevRes,
          surfaceScale: ef.surfaceScale ?? 3,
          specularConstant: ef.specularConstant ?? 1.2,
          specularExponent: ef.specularExponent ?? 22,
          'lighting-color': ef.lightingColor || '#ffffff',
          result: `${tag}_spec`,
        },
        children: [{ tag: 'feDistantLight', attrs: { azimuth: ef.azimuth ?? 45, elevation: ef.elevation ?? 60 } }],
      });
      primitives.push({
        tag: 'feComposite',
        attrs: { in: `${tag}_spec`, in2: prevRes, operator: 'in', result: `${tag}_spec_masked` },
      });
      primitives.push({
        tag: 'feComposite',
        attrs: { in: prevRes, in2: `${tag}_spec_masked`, operator: 'arithmetic', k1: 0, k2: 1, k3: 1, k4: 0, result: out },
      });
      prevRes = out;
    } else if (ef.type === 'blend') {
      primitives.push({
        tag: 'feBlend',
        attrs: { in: prevRes, in2: 'SourceGraphic', mode: ef.mode || 'multiply', result: out },
      });
      prevRes = out;
    } else if (ef.type === 'composite') {
      const attrs = { in: prevRes, in2: 'SourceGraphic', operator: ef.operator || 'in', result: out };
      if (attrs.operator === 'arithmetic') {
        attrs.k1 = ef.k1 ?? 0;
        attrs.k2 = ef.k2 ?? 1;
        attrs.k3 = ef.k3 ?? 1;
        attrs.k4 = ef.k4 ?? 0;
      }
      primitives.push({ tag: 'feComposite', attrs });
      prevRes = out;
    } else if (ef.type === 'offset') {
      primitives.push({
        tag: 'feOffset',
        attrs: { in: prevRes, dx: ef.offsetX ?? 0, dy: ef.offsetY ?? 0, result: out },
      });
      prevRes = out;
    } else if (ef.type === 'flood') {
      primitives.push({
        tag: 'feFlood',
        attrs: { 'flood-color': ef.color || '#8B5CF6', 'flood-opacity': ef.opacity ?? 0.5, result: out },
      });
      prevRes = out;
    } else if (ef.type === 'tile') {
      primitives.push({
        tag: 'feTile',
        attrs: { in: prevRes, x: ef.x ?? 0, y: ef.y ?? 0, width: ef.width ?? 64, height: ef.height ?? 64, result: out },
      });
      prevRes = out;
    } else if (ef.type === 'image' && ef.href) {
      primitives.push({
        tag: 'feImage',
        attrs: { href: ef.href, preserveAspectRatio: ef.preserveAspectRatio || 'xMidYMid slice', result: out },
      });
      prevRes = out;
    } else if (ef.type === 'merge') {
      const nodes = [{ tag: 'feMergeNode', attrs: { in: prevRes } }];
      if (ef.mergeSourceGraphic !== false) nodes.push({ tag: 'feMergeNode', attrs: { in: 'SourceGraphic' } });
      primitives.push({ tag: 'feMerge', attrs: { result: out }, children: nodes });
      prevRes = out;
    }
  });

  return primitives;
}

export function serializeFilterDefMarkup(id, effects) {
  const prims = buildFilterPrimitivesList(effects);
  if (prims.length === 0) return '';
  const ser = (node) => {
    const attrStr = Object.entries(node.attrs || {})
      .filter(([, v]) => v !== undefined && v !== null)
      .map(([k, v]) => ` ${k}="${escapeAttr(v)}"`)
      .join('');
    if (!node.children || node.children.length === 0) return `<${node.tag}${attrStr}/>`;
    return `<${node.tag}${attrStr}>${node.children.map(ser).join('')}</${node.tag}>`;
  };
  return `<filter id="${escapeAttr(id)}" x="-40%" y="-40%" width="180%" height="180%">${prims.map(ser).join('')}</filter>`;
}

export function buildFilterDomElement(svgElFn, id, effects) {
  const prims = buildFilterPrimitivesList(effects);
  if (prims.length === 0) return null;
  const toDom = (node) => svgElFn(
    node.tag,
    node.attrs || {},
    (node.children || []).map(toDom)
  );
  return svgElFn(
    'filter',
    { id, x: '-40%', y: '-40%', width: '180%', height: '180%' },
    prims.map(toDom)
  );
}

export function parseSvgFilterElementToEffects(fltEl, createIdFn) {
  const children = Array.from(fltEl?.children || []);
  const effects = [];
  let hasUnsupportedPrimitive = false;
  const mkId = () => (createIdFn ? createIdFn('ef') : `ef_${Math.random().toString(36).slice(2, 9)}`);

  children.forEach((ch) => {
    const ctag = ch.tagName.toLowerCase();
    if (ctag === 'fegaussianblur') {
      const std = parseFloat(ch.getAttribute('stdDeviation') || '0');
      if (std > 0) {
        effects.push({ id: mkId(), type: 'gaussian-blur', blur: std * 2, offsetX: 0, offsetY: 0, color: '#000000', opacity: 1, visible: true });
      }
    } else if (ctag === 'fedropshadow') {
      const dx = parseFloat(ch.getAttribute('dx') || '0') || 0;
      const dy = parseFloat(ch.getAttribute('dy') || '0') || 0;
      const std = parseFloat(ch.getAttribute('stdDeviation') || '0') || 0;
      const fc = ch.getAttribute('flood-color') || '#000000';
      const fo = parseFloat(ch.getAttribute('flood-opacity') ?? '0.5');
      effects.push({ id: mkId(), type: 'drop-shadow', offsetX: dx, offsetY: dy, blur: std * 2, color: fc, opacity: Number.isFinite(fo) ? fo : 0.5, visible: true });
    } else if (ctag === 'fecolormatrix') {
      effects.push({ id: mkId(), type: 'color-matrix', matrixType: ch.getAttribute('type') || 'matrix', values: ch.getAttribute('values') || '', visible: true });
    } else if (ctag === 'femorphology') {
      const radParts = (ch.getAttribute('radius') || '1').trim().split(/[\s,]+/).map(Number);
      effects.push({ id: mkId(), type: 'morphology', operator: ch.getAttribute('operator') || 'dilate', radiusX: radParts[0] || 1, radiusY: radParts[1] ?? radParts[0] ?? 1, visible: true });
    } else if (ctag === 'feconvolvematrix') {
      effects.push({
        id: mkId(),
        type: 'convolve-matrix',
        preset: 'custom',
        order: ch.getAttribute('order') || '3',
        kernelMatrix: ch.getAttribute('kernelMatrix') || '0 -1 0 -1 5 -1 0 -1 0',
        divisor: parseFloat(ch.getAttribute('divisor') || '1') || 1,
        bias: parseFloat(ch.getAttribute('bias') || '0') || 0,
        visible: true,
      });
    } else if (ctag === 'feoffset') {
      effects.push({ id: mkId(), type: 'offset', offsetX: parseFloat(ch.getAttribute('dx') || '0') || 0, offsetY: parseFloat(ch.getAttribute('dy') || '0') || 0, visible: true });
    } else if (ctag === 'feflood') {
      const fo = parseFloat(ch.getAttribute('flood-opacity') ?? '1');
      effects.push({ id: mkId(), type: 'flood', color: ch.getAttribute('flood-color') || '#000000', opacity: Number.isFinite(fo) ? fo : 1, visible: true });
    } else if (ctag === 'feblend') {
      effects.push({ id: mkId(), type: 'blend', mode: ch.getAttribute('mode') || 'normal', visible: true });
    } else if (ctag === 'fecomposite') {
      effects.push({
        id: mkId(),
        type: 'composite',
        operator: ch.getAttribute('operator') || 'over',
        k1: parseFloat(ch.getAttribute('k1') || '0') || 0,
        k2: parseFloat(ch.getAttribute('k2') || '1') || 1,
        k3: parseFloat(ch.getAttribute('k3') || '1') || 1,
        k4: parseFloat(ch.getAttribute('k4') || '0') || 0,
        visible: true,
      });
    } else if (ctag === 'feturbulence') {
      effects.push({
        id: mkId(),
        type: 'turbulence',
        turbulenceType: ch.getAttribute('type') || 'fractalNoise',
        baseFrequency: ch.getAttribute('baseFrequency') || '0.03',
        numOctaves: parseInt(ch.getAttribute('numOctaves') || '2', 10) || 2,
        seed: parseInt(ch.getAttribute('seed') || '1', 10) || 1,
        visible: true,
      });
    } else if (ctag === 'fedisplacementmap') {
      effects.push({
        id: mkId(),
        type: 'displacement-map',
        scale: parseFloat(ch.getAttribute('scale') || '10') || 10,
        xChannelSelector: ch.getAttribute('xChannelSelector') || 'R',
        yChannelSelector: ch.getAttribute('yChannelSelector') || 'G',
        autoTurbulence: false,
        visible: true,
      });
    } else if (ctag === 'fecomponenttransfer') {
      const fnR = ch.querySelector('feFuncR');
      const slope = parseFloat(fnR?.getAttribute('slope') || fnR?.getAttribute('amplitude') || '1') || 1;
      const intercept = parseFloat(fnR?.getAttribute('intercept') || fnR?.getAttribute('offset') || '0') || 0;
      const exp = parseFloat(fnR?.getAttribute('exponent') || '1') || 1;
      const brightness = Math.max(0.1, Math.min(3, Math.round((1 + (intercept - (1 - slope) * 0.5) * 2) * 100) / 100));
      effects.push({
        id: mkId(),
        type: 'component-transfer',
        brightness,
        contrast: slope,
        gamma: exp > 0 ? Math.round((1 / exp) * 100) / 100 : 1,
        visible: true,
      });
    } else if (ctag === 'fediffuselighting') {
      const dl = ch.querySelector('feDistantLight');
      effects.push({
        id: mkId(),
        type: 'diffuse-lighting',
        surfaceScale: parseFloat(ch.getAttribute('surfaceScale') || '1') || 1,
        diffuseConstant: parseFloat(ch.getAttribute('diffuseConstant') || '1') || 1,
        lightingColor: ch.getAttribute('lighting-color') || '#ffffff',
        azimuth: parseFloat(dl?.getAttribute('azimuth') || '45') || 45,
        elevation: parseFloat(dl?.getAttribute('elevation') || '55') || 55,
        visible: true,
      });
    } else if (ctag === 'fespecularlighting') {
      const dl = ch.querySelector('feDistantLight');
      effects.push({
        id: mkId(),
        type: 'specular-lighting',
        surfaceScale: parseFloat(ch.getAttribute('surfaceScale') || '1') || 1,
        specularConstant: parseFloat(ch.getAttribute('specularConstant') || '1') || 1,
        specularExponent: parseFloat(ch.getAttribute('specularExponent') || '20') || 20,
        lightingColor: ch.getAttribute('lighting-color') || '#ffffff',
        azimuth: parseFloat(dl?.getAttribute('azimuth') || '45') || 45,
        elevation: parseFloat(dl?.getAttribute('elevation') || '60') || 60,
        visible: true,
      });
    } else if (ctag === 'fetile') {
      effects.push({
        id: mkId(),
        type: 'tile',
        x: parseFloat(ch.getAttribute('x') || '0') || 0,
        y: parseFloat(ch.getAttribute('y') || '0') || 0,
        width: parseFloat(ch.getAttribute('width') || '64') || 64,
        height: parseFloat(ch.getAttribute('height') || '64') || 64,
        visible: true,
      });
    } else if (ctag === 'feimage') {
      effects.push({
        id: mkId(),
        type: 'image',
        href: ch.getAttribute('href') || ch.getAttribute('xlink:href') || '',
        preserveAspectRatio: ch.getAttribute('preserveAspectRatio') || 'xMidYMid slice',
        visible: true,
      });
    } else if (ctag === 'femerge') {
      effects.push({ id: mkId(), type: 'merge', mergeSourceGraphic: true, visible: true });
    } else {
      hasUnsupportedPrimitive = true;
    }
  });

  // Allow standard sequential filter chains (where `in` matches SourceGraphic, SourceAlpha, or previous primitive's `result`).
  // Only flag complex multi-branch graphs where a primitive references a non-sequential intermediate buffer.
  let lastResult = 'SourceGraphic';
  let hasExplicitWiring = false;
  for (const ch of children) {
    const inA = ch.getAttribute('in');
    if (inA && inA !== 'SourceGraphic' && inA !== 'SourceAlpha' && inA !== lastResult) {
      hasExplicitWiring = true;
      break;
    }
    const resA = ch.getAttribute('result');
    if (resA) lastResult = resA;
  }

  return { effects, hasUnsupportedPrimitive: hasUnsupportedPrimitive || hasExplicitWiring };
}
