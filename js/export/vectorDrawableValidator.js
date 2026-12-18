import { parseAndroidPathDataTokens } from './vectorDrawableGeometry.js';

const TAG_WHITELIST = new Set([
  'vector',
  'group',
  'path',
  'clip-path',
  'aapt:attr',
  'gradient',
  'item',
]);

const ALLOWED_CHILDREN = {
  vector: new Set(['group', 'path', 'clip-path']),
  group: new Set(['group', 'path', 'clip-path']),
  path: new Set(['aapt:attr']),
  'clip-path': new Set(),
  'aapt:attr': new Set(['gradient']),
  gradient: new Set(['item']),
  item: new Set(),
};

const ALLOWED_ATTRS = {
  vector: new Set([
    'xmlns:android',
    'xmlns:aapt',
    'android:name',
    'android:width',
    'android:height',
    'android:viewportWidth',
    'android:viewportHeight',
    'android:alpha',
    'android:autoMirrored',
    'android:tint',
    'android:tintMode',
    'android:opticalInsetLeft',
    'android:opticalInsetTop',
    'android:opticalInsetRight',
    'android:opticalInsetBottom',
  ]),
  group: new Set([
    'android:name',
    'android:rotation',
    'android:pivotX',
    'android:pivotY',
    'android:scaleX',
    'android:scaleY',
    'android:translateX',
    'android:translateY',
  ]),
  path: new Set([
    'android:name',
    'android:pathData',
    'android:fillColor',
    'android:fillAlpha',
    'android:fillType',
    'android:strokeColor',
    'android:strokeWidth',
    'android:strokeAlpha',
    'android:strokeLineCap',
    'android:strokeLineJoin',
    'android:strokeMiterLimit',
    'android:trimPathStart',
    'android:trimPathEnd',
    'android:trimPathOffset',
  ]),
  'clip-path': new Set(['android:name', 'android:pathData']),
  'aapt:attr': new Set(['name']),
  gradient: new Set([
    'android:type',
    'android:startX',
    'android:startY',
    'android:endX',
    'android:endY',
    'android:centerX',
    'android:centerY',
    'android:gradientRadius',
    'android:startColor',
    'android:centerColor',
    'android:endColor',
    'android:tileMode',
    'android:angle',
  ]),
  item: new Set(['android:color', 'android:offset']),
};

const SVG_FORBIDDEN_ATTRS = new Set([
  'd',
  'fill',
  'fill-opacity',
  'fill-rule',
  'stroke',
  'stroke-width',
  'stroke-opacity',
  'stroke-linecap',
  'stroke-linejoin',
  'stroke-dasharray',
  'transform',
  'viewBox',
  'opacity',
  'clip-path',
  'style',
  'x',
  'y',
  'rx',
  'ry',
  'cx',
  'cy',
  'r',
  'width',
  'height',
]);

const COLOR_REGEX = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const RESOURCE_COLOR_REGEX = /^(@(android:)?color\/[a-zA-Z0-9_]+|\?(android:)?attr\/[a-zA-Z0-9_]+)$/;
const DIMEN_REGEX = /^([+-]?(?:\d*\.\d+|\d+))(dp|dip|px|sp|pt|in|mm)$/;
const FLOAT_REGEX = /^[+-]?(?:\d*\.\d+|\d+)(?:[eE][+-]?\d+)?$/;

function decodeXmlEntities(str) {
  return String(str)
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

/**
 * Pure-JS strict XML parser producing a structured AST for validation and preview rendering.
 */
export function parseXmlToAst(xml) {
  if (typeof xml !== 'string' || !xml.trim()) {
    throw new Error('Conteúdo XML vazio.');
  }

  let src = xml.trim();
  let pos = 0;

  // Strip UTF-8 BOM if present
  if (src.charCodeAt(0) === 0xfeff) src = src.slice(1);

  const skipWs = () => {
    while (pos < src.length && /\s/.test(src[pos])) pos++;
  };

  // Optional XML declaration
  skipWs();
  if (src.startsWith('<?xml', pos)) {
    const endDecl = src.indexOf('?>', pos + 5);
    if (endDecl === -1) throw new Error('Declaração <?xml não foi fechada com ?>.');
    pos = endDecl + 2;
  }

  const stack = [];
  let root = null;

  while (pos < src.length) {
    skipWs();
    if (pos >= src.length) break;

    if (src[pos] !== '<') {
      const nextLt = src.indexOf('<', pos);
      const textChunk = (nextLt === -1 ? src.slice(pos) : src.slice(pos, nextLt)).trim();
      if (textChunk && stack.length === 0) {
        throw new Error(`Texto inesperado fora do elemento raiz: "${textChunk.slice(0, 30)}"`);
      }
      if (textChunk) {
        throw new Error(`Conteúdo textual inesperado dentro de <${stack[stack.length - 1].tag}>: "${textChunk.slice(0, 30)}"`);
      }
      if (nextLt === -1) break;
      pos = nextLt;
      continue;
    }

    // Comment
    if (src.startsWith('<!--', pos)) {
      const endCom = src.indexOf('-->', pos + 4);
      if (endCom === -1) throw new Error('Comentário XML <!-- não fechado.');
      pos = endCom + 3;
      continue;
    }

    // Stray processing instruction after root
    if (src.startsWith('<?', pos)) {
      throw new Error('Instrução de processamento XML em posição inválida.');
    }

    // Closing tag
    if (src.startsWith('</', pos)) {
      const closeEnd = src.indexOf('>', pos + 2);
      if (closeEnd === -1) throw new Error('Tag de fechamento XML malformada.');
      const closeTag = src.slice(pos + 2, closeEnd).trim();
      if (stack.length === 0) {
        throw new Error(`Tag de fechamento sem abertura: </${closeTag}>`);
      }
      const top = stack.pop();
      if (top.tag !== closeTag) {
        throw new Error(`Tag de fechamento incompatível: esperado </${top.tag}>, encontrado </${closeTag}>.`);
      }
      pos = closeEnd + 1;
      continue;
    }

    // Opening tag
    pos++; // skip '<'
    const tagMatch = src.slice(pos).match(/^([a-zA-Z_:][\w:.-]*)/);
    if (!tagMatch) {
      throw new Error(`Nome de tag XML inválido na posição ${pos}.`);
    }
    const tag = tagMatch[1];
    pos += tag.length;

    const attrs = {};
    let selfClosing = false;

    while (pos < src.length) {
      skipWs();
      if (pos >= src.length) throw new Error(`Tag <${tag}> não foi fechada.`);
      if (src.startsWith('/>', pos)) {
        selfClosing = true;
        pos += 2;
        break;
      }
      if (src[pos] === '>') {
        pos += 1;
        break;
      }
      const attrMatch = src.slice(pos).match(/^([a-zA-Z_:][\w:.-]*)\s*=\s*/);
      if (!attrMatch) {
        throw new Error(`Atributo XML malformado dentro de <${tag}> próximo a "${src.slice(pos, pos + 24)}".`);
      }
      const attrName = attrMatch[1];
      if (Object.prototype.hasOwnProperty.call(attrs, attrName)) {
        throw new Error(`Atributo duplicado "${attrName}" em <${tag}>.`);
      }
      pos += attrMatch[0].length;
      const quote = src[pos];
      if (quote !== '"' && quote !== "'") {
        throw new Error(`Valor do atributo "${attrName}" em <${tag}> precisa estar entre aspas.`);
      }
      pos++;
      const endQuote = src.indexOf(quote, pos);
      if (endQuote === -1) {
        throw new Error(`Aspas não fechadas no atributo "${attrName}" de <${tag}>.`);
      }
      const rawVal = src.slice(pos, endQuote);
      if (rawVal.includes('<')) {
        throw new Error(`Caractere '<' não escapado no atributo "${attrName}" de <${tag}>.`);
      }
      attrs[attrName] = decodeXmlEntities(rawVal);
      pos = endQuote + 1;
    }

    const node = { tag, attrs, children: [] };
    if (stack.length === 0) {
      if (root) {
        throw new Error(`Múltiplos elementos raiz encontrados (<${root.tag}> e <${tag}>).`);
      }
      root = node;
    } else {
      stack[stack.length - 1].children.push(node);
    }

    if (!selfClosing) {
      stack.push(node);
    }
  }

  if (stack.length > 0) {
    throw new Error(`Tag <${stack[stack.length - 1].tag}> não foi fechada antes do fim do documento.`);
  }
  if (!root) {
    throw new Error('Nenhum elemento XML raiz encontrado.');
  }
  return root;
}

function isValidColorValue(val) {
  return COLOR_REGEX.test(val) || RESOURCE_COLOR_REGEX.test(val);
}

function isValidFloat(val) {
  if (!FLOAT_REGEX.test(val)) return false;
  return Number.isFinite(Number(val));
}

/**
 * Validates an Android Vector Drawable XML string against XML well-formedness,
 * Android schema attributes, tag hierarchy, pathData grammar, colors, and API requirements.
 */
export function validateAndroidVectorDrawableXml(xml, options = {}) {
  const errors = [];
  const warnings = [];
  const stats = {
    groups: 0,
    paths: 0,
    clipPaths: 0,
    gradients: 0,
    gradientItems: 0,
    pathCommands: 0,
    hasAaptNamespace: false,
    usesAaptAttr: false,
    usesFillType: false,
  };

  let ast = null;
  try {
    ast = parseXmlToAst(xml);
  } catch (err) {
    errors.push(err?.message || 'Erro de sintaxe XML.');
    return { valid: false, errors, warnings, stats, ast: null };
  }

  if (ast.tag !== 'vector') {
    errors.push(`Elemento raiz deve ser <vector>, encontrado <${ast.tag}>.`);
    return { valid: false, errors, warnings, stats, ast };
  }

  // Validate root namespaces & dimensions
  const xmlnsAndroid = ast.attrs['xmlns:android'];
  if (xmlnsAndroid !== 'http://schemas.android.com/apk/res/android') {
    errors.push('Namespace obrigatório ausente ou inválido: xmlns:android="http://schemas.android.com/apk/res/android".');
  }
  stats.hasAaptNamespace = ast.attrs['xmlns:aapt'] === 'http://schemas.android.com/aapt';

  for (const dimAttr of ['android:width', 'android:height']) {
    const val = ast.attrs[dimAttr];
    if (!val) {
      errors.push(`Atributo obrigatório ausente em <vector>: ${dimAttr}.`);
    } else {
      const m = val.match(DIMEN_REGEX);
      if (!m || !(Number(m[1]) > 0)) {
        errors.push(`Dimensão inválida em ${dimAttr}="${val}". Use unidade positiva (ex: 24dp).`);
      }
    }
  }

  for (const vpAttr of ['android:viewportWidth', 'android:viewportHeight']) {
    const val = ast.attrs[vpAttr];
    if (!val) {
      errors.push(`Atributo obrigatório ausente em <vector>: ${vpAttr}.`);
    } else if (!isValidFloat(val) || !(Number(val) > 0)) {
      errors.push(`Viewport inválido em ${vpAttr}="${val}". Deve ser um número positivo > 0.`);
    }
  }

  const walk = (node, parentTag) => {
    if (!TAG_WHITELIST.has(node.tag)) {
      errors.push(`Tag não suportada pelo Android VectorDrawable: <${node.tag}>.`);
      return;
    }

    if (parentTag) {
      const allowedSet = ALLOWED_CHILDREN[parentTag];
      if (!allowedSet || !allowedSet.has(node.tag)) {
        errors.push(`Tag <${node.tag}> não é permitida dentro de <${parentTag}>.`);
      }
    }

    const allowedAttrs = ALLOWED_ATTRS[node.tag];
    for (const [attr, val] of Object.entries(node.attrs)) {
      if (SVG_FORBIDDEN_ATTRS.has(attr)) {
        errors.push(`Atributo SVG não compatível "${attr}" encontrado em <${node.tag}>.`);
        continue;
      }
      if (!allowedAttrs.has(attr)) {
        if (node.tag === 'group' && attr === 'android:alpha') {
          errors.push('Tag <group> no Android VectorDrawable não suporta android:alpha (aplique em fillAlpha/strokeAlpha dos filhos).');
        } else {
          errors.push(`Atributo desconhecido ou não suportado "${attr}" em <${node.tag}>.`);
        }
        continue;
      }

      // Per-attribute value validation
      if (attr === 'android:pathData') {
        if (!val.trim()) {
          errors.push(`android:pathData vazio em <${node.tag}>.`);
        } else {
          try {
            const cmds = parseAndroidPathDataTokens(val);
            if (cmds.length === 0) {
              errors.push(`android:pathData sem comandos válidos em <${node.tag}>.`);
            } else if (cmds[0].type !== 'M' && cmds[0].type !== 'm') {
              errors.push(`android:pathData deve começar com comando M ou m (encontrado "${cmds[0].type}").`);
            }
            stats.pathCommands += cmds.length;
          } catch (pathErr) {
            errors.push(`pathData inválido em <${node.tag}>: ${pathErr.message}`);
          }
        }
      } else if (
        attr === 'android:fillColor' ||
        attr === 'android:strokeColor' ||
        attr === 'android:color' ||
        attr === 'android:startColor' ||
        attr === 'android:centerColor' ||
        attr === 'android:endColor' ||
        attr === 'android:tint'
      ) {
        if (!isValidColorValue(val)) {
          errors.push(`Cor inválida em ${attr}="${val}" no elemento <${node.tag}>.`);
        }
      } else if (
        attr === 'android:fillAlpha' ||
        attr === 'android:strokeAlpha' ||
        attr === 'android:alpha' ||
        attr === 'android:offset' ||
        attr === 'android:trimPathStart' ||
        attr === 'android:trimPathEnd' ||
        attr === 'android:trimPathOffset'
      ) {
        if (!isValidFloat(val) || Number(val) < 0 || Number(val) > 1) {
          errors.push(`Valor fora de [0, 1] em ${attr}="${val}" no elemento <${node.tag}>.`);
        }
      } else if (attr === 'android:strokeWidth' || attr === 'android:strokeMiterLimit' || attr === 'android:gradientRadius') {
        if (!isValidFloat(val) || Number(val) < 0) {
          errors.push(`Valor numérico negativo ou inválido em ${attr}="${val}" no elemento <${node.tag}>.`);
        }
      } else if (
        attr === 'android:rotation' ||
        attr === 'android:pivotX' ||
        attr === 'android:pivotY' ||
        attr === 'android:scaleX' ||
        attr === 'android:scaleY' ||
        attr === 'android:translateX' ||
        attr === 'android:translateY' ||
        attr === 'android:startX' ||
        attr === 'android:startY' ||
        attr === 'android:endX' ||
        attr === 'android:endY' ||
        attr === 'android:centerX' ||
        attr === 'android:centerY' ||
        attr === 'android:viewportWidth' ||
        attr === 'android:viewportHeight'
      ) {
        if (!isValidFloat(val)) {
          errors.push(`Número inválido em ${attr}="${val}" no elemento <${node.tag}>.`);
        }
      } else if (attr === 'android:fillType') {
        stats.usesFillType = true;
        if (val !== 'nonZero' && val !== 'evenOdd') {
          errors.push(`android:fillType="${val}" inválido. Use "nonZero" ou "evenOdd" (camelCase).`);
        }
      } else if (attr === 'android:strokeLineCap') {
        if (val !== 'butt' && val !== 'round' && val !== 'square') {
          errors.push(`android:strokeLineCap="${val}" inválido. Use butt, round ou square.`);
        }
      } else if (attr === 'android:strokeLineJoin') {
        if (val !== 'miter' && val !== 'round' && val !== 'bevel') {
          errors.push(`android:strokeLineJoin="${val}" inválido. Use miter, round ou bevel.`);
        }
      } else if (attr === 'android:type' && node.tag === 'gradient') {
        if (val !== 'linear' && val !== 'radial' && val !== 'sweep') {
          errors.push(`Tipo de gradiente inválido "${val}". Use linear, radial ou sweep.`);
        }
      }
    }

    if (node.tag === 'group') stats.groups++;
    if (node.tag === 'path') {
      stats.paths++;
      if (!node.attrs['android:pathData']) {
        errors.push('<path> obrigatório possuir android:pathData.');
      }
    }
    if (node.tag === 'clip-path') {
      stats.clipPaths++;
      if (!node.attrs['android:pathData']) {
        errors.push('<clip-path> obrigatório possuir android:pathData.');
      }
    }
    if (node.tag === 'aapt:attr') {
      stats.usesAaptAttr = true;
      const attrTarget = node.attrs.name;
      if (attrTarget !== 'android:fillColor' && attrTarget !== 'android:strokeColor') {
        errors.push(`<aapt:attr name="${attrTarget || ''}"> não suportado; use android:fillColor ou android:strokeColor.`);
      }
      if (!node.children.some((c) => c.tag === 'gradient')) {
        errors.push('<aapt:attr> deve conter um elemento <gradient>.');
      }
    }
    if (node.tag === 'gradient') {
      stats.gradients++;
      const gType = node.attrs['android:type'] || 'linear';
      if (gType === 'linear') {
        for (const req of ['android:startX', 'android:startY', 'android:endX', 'android:endY']) {
          if (node.attrs[req] === undefined) {
            warnings.push(`Gradiente linear sem ${req} explícito.`);
          }
        }
      } else if (gType === 'radial') {
        for (const req of ['android:centerX', 'android:centerY', 'android:gradientRadius']) {
          if (node.attrs[req] === undefined) {
            errors.push(`Gradiente radial requer ${req}.`);
          }
        }
      }
      if (node.children.length < 2 && node.attrs['android:startColor'] === undefined) {
        errors.push('<gradient> deve possuir pelo menos 2 elementos <item> (ou startColor/endColor).');
      }
    }
    if (node.tag === 'item') {
      stats.gradientItems++;
      if (!node.attrs['android:color']) errors.push('<item> em <gradient> exige android:color.');
      if (node.attrs['android:offset'] === undefined) errors.push('<item> em <gradient> exige android:offset.');
    }

    node.children.forEach((child) => walk(child, node.tag));
  };

  walk(ast, null);

  if (stats.usesAaptAttr && !stats.hasAaptNamespace) {
    errors.push('Gradientes com <aapt:attr> exigem xmlns:aapt="http://schemas.android.com/aapt" no elemento raiz <vector>.');
  }

  const minSdk = Number(options.minSdk) || 24;
  if (minSdk < 24) {
    if (stats.gradients > 0) {
      warnings.push('Gradientes em VectorDrawable (<aapt:attr><gradient>) exigem API 24+ (ou AndroidX VectorDrawableCompat com app:aaptAttr).');
    }
    if (stats.usesFillType) {
      warnings.push('android:fillType="evenOdd/nonZero" exige Android API 24+.');
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    stats,
    ast,
  };
}
