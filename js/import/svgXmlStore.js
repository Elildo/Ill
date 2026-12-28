// Structural SVG XML Preservation, Dependency Integrity, SVGZ (with fflate fallback) & Selective Patching Engine
import { gunzipSync, gzipSync } from 'fflate';

function escapeXmlAttr(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function escapeXmlText(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function isGzipBytes(bytes) {
  return bytes && bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
}

export async function decompressSvgzBuffer(bufferOrBytes) {
  const bytes = bufferOrBytes instanceof Uint8Array
    ? bufferOrBytes
    : new Uint8Array(bufferOrBytes);

  if (bytes.length === 0) {
    throw new Error('Arquivo SVG/SVGZ vazio.');
  }

  // Some files named .svgz are plain UTF-8 SVG XML
  if (!isGzipBytes(bytes)) {
    const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    if (text.includes('<svg')) {
      return { svgText: text, wasGzipped: false };
    }
    throw new Error('Arquivo .svgz inválido: assinatura gzip ou XML <svg> não encontrada.');
  }

  let decompressedBytes = null;
  if (typeof DecompressionStream !== 'undefined') {
    try {
      const ds = new DecompressionStream('gzip');
      const stream = new Blob([bytes]).stream().pipeThrough(ds);
      decompressedBytes = new Uint8Array(await new Response(stream).arrayBuffer());
    } catch {
      decompressedBytes = null;
    }
  }
  if (!decompressedBytes) {
    decompressedBytes = gunzipSync(bytes);
  }
  const svgText = new TextDecoder('utf-8', { fatal: false }).decode(decompressedBytes);
  if (!svgText.includes('<svg')) {
    throw new Error('Conteúdo descomprimido do .svgz não é um documento SVG válido.');
  }
  return { svgText, wasGzipped: true };
}

export async function compressSvgToSvgzBytes(svgString) {
  const rawBytes = new TextEncoder().encode(String(svgString || ''));
  if (typeof CompressionStream !== 'undefined') {
    try {
      const cs = new CompressionStream('gzip');
      const stream = new Blob([rawBytes]).stream().pipeThrough(cs);
      const buf = await new Response(stream).arrayBuffer();
      return new Uint8Array(buf);
    } catch {
      /* Fall back to fflate below */
    }
  }
  return gzipSync(rawBytes);
}

export async function compressSvgToSvgzBlob(svgString) {
  const bytes = await compressSvgToSvgzBytes(svgString);
  return new Blob([bytes], { type: 'image/svg+xml' });
}

const ANIMATION_TAGS = new Set(['animate', 'animatetransform', 'animatemotion', 'set', 'mpath']);
const PASSIVE_META_TAGS = new Set(['title', 'desc', 'metadata']);

export function buildSvgXmlStoreFromDom(svgRoot) {
  const uidToElement = new Map();
  const elementToUid = new Map();
  const idNodes = {};
  const duplicateIds = [];
  const edges = [];
  const unsupportedTags = new Set();
  const animationTags = [];
  let seq = 1;

  const extractRefsFromAttrVal = (val) => {
    const out = [];
    if (!val) return out;
    const urlMatches = String(val).matchAll(/url\(\s*['"]?#([^)'"]+)['"]?\s*\)/g);
    for (const m of urlMatches) out.push(m[1].trim());
    return out;
  };

  const walk = (domNode) => {
    if (!domNode) return null;
    if (domNode.nodeType === 3) {
      const val = domNode.nodeValue ?? '';
      if (!val) return null;
      return { type: 'text', text: val };
    }
    if (domNode.nodeType === 8) {
      return { type: 'comment', text: domNode.nodeValue ?? '' };
    }
    if (domNode.nodeType === 4) {
      return { type: 'cdata', text: domNode.nodeValue ?? '' };
    }
    if (domNode.nodeType !== 1) return null;

    const uid = `xnode_${seq++}`;
    const tag = domNode.tagName;
    const tagLower = tag.toLowerCase();
    uidToElement.set(uid, domNode);
    elementToUid.set(domNode, uid);

    const attrs = {};
    if (domNode.attributes) {
      for (let i = 0; i < domNode.attributes.length; i++) {
        const a = domNode.attributes[i];
        attrs[a.name] = a.value;
        extractRefsFromAttrVal(a.value).forEach((refId) => {
          edges.push({ fromUid: uid, attr: a.name, refId });
        });
        if ((a.name === 'href' || a.name === 'xlink:href') && String(a.value).startsWith('#')) {
          edges.push({ fromUid: uid, attr: a.name, refId: String(a.value).slice(1).trim() });
        }
      }
    }

    if (attrs.id) {
      if (idNodes[attrs.id]) {
        duplicateIds.push(attrs.id);
      } else {
        idNodes[attrs.id] = { uid, tag: tagLower };
      }
    }

    if (ANIMATION_TAGS.has(tagLower)) {
      animationTags.push(tagLower);
    }

    const children = [];
    Array.from(domNode.childNodes || []).forEach((ch) => {
      const childAst = walk(ch);
      if (childAst) children.push(childAst);
    });

    return {
      type: 'element',
      uid,
      tag,
      tagLower,
      attrs,
      children,
      hasAnimation: ANIMATION_TAGS.has(tagLower),
      isAccessibility: PASSIVE_META_TAGS.has(tagLower),
    };
  };

  const root = walk(svgRoot);
  const brokenRefs = edges.filter((e) => e.refId && !idNodes[e.refId]);

  return {
    store: {
      version: 1,
      root,
      idNodes,
      duplicateIds: Array.from(new Set(duplicateIds)),
      edges,
      brokenRefs,
      animationTags: Array.from(new Set(animationTags)),
      unsupportedTags: Array.from(unsupportedTags),
      uidToObjectId: {},
      objectIdToUid: {},
    },
    uidToElement,
    elementToUid,
  };
}

export function collectAccessibilityChildrenMarkup(el) {
  if (!el || !el.children) return '';
  const parts = [];
  Array.from(el.children).forEach((ch) => {
    const t = ch.tagName?.toLowerCase();
    if (t === 'title' || t === 'desc') {
      parts.push(`<${t}>${escapeXmlText(ch.textContent || '')}</${t}>`);
    }
  });
  return parts.join('');
}

export function extractAriaAttributes(el) {
  const out = {};
  if (!el?.attributes) return out;
  for (let i = 0; i < el.attributes.length; i++) {
    const a = el.attributes[i];
    if (a.name === 'role' || a.name.startsWith('aria-')) {
      out[a.name] = a.value;
    }
  }
  return out;
}

export function serializeAstNode(node) {
  if (!node) return '';
  if (node.type === 'text') return escapeXmlText(node.text);
  if (node.type === 'comment') return `<!--${node.text}-->`;
  if (node.type === 'cdata') return `<![CDATA[${node.text}]]>`;
  if (node.type !== 'element') return '';

  const attrStr = Object.entries(node.attrs || {})
    .filter(([, v]) => v !== undefined && v !== null)
    .map(([k, v]) => ` ${k}="${escapeXmlAttr(v)}"`)
    .join('');

  if (!node.children || node.children.length === 0) {
    return `<${node.tag}${attrStr}/>`;
  }
  const inner = node.children.map(serializeAstNode).join('');
  return `<${node.tag}${attrStr}>${inner}</${node.tag}>`;
}

function splitTopLevelXmlFragment(markup) {
  if (!markup || typeof DOMParser === 'undefined') return null;
  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(
      `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">${markup}</svg>`,
      'image/svg+xml'
    );
    if (doc.querySelector('parsererror')) return null;
    return doc.documentElement.firstElementChild;
  } catch {
    return null;
  }
}

function mergePreservedNodeWithRenderedElement(astNode, renderedMarkup) {
  const renderedEl = splitTopLevelXmlFragment(renderedMarkup);
  if (!renderedEl) return renderedMarkup;

  // Keep original attrs that rendered markup didn't emit (e.g. custom data-*, aria-*, role, class, etc.)
  const mergedAttrs = { ...(astNode.attrs || {}) };
  for (let i = 0; i < renderedEl.attributes.length; i++) {
    const a = renderedEl.attributes[i];
    mergedAttrs[a.name] = a.value;
  }
  if (astNode.attrs?.id && !renderedEl.getAttribute('id')) {
    mergedAttrs.id = astNode.attrs.id;
  }

  // Keep passive metadata (<title>, <desc>, <animate*>, comments) originally inside this element
  const passiveChildren = (astNode.children || []).filter(
    (ch) => ch.type === 'comment' || ch.hasAnimation || ch.isAccessibility
  );
  const passiveMarkup = passiveChildren.map(serializeAstNode).join('');

  const attrStr = Object.entries(mergedAttrs)
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => ` ${k}="${escapeXmlAttr(v)}"`)
    .join('');

  let innerMarkup = renderedEl.innerHTML || '';
  if (passiveMarkup && !innerMarkup.includes(passiveMarkup)) {
    innerMarkup = `${passiveMarkup}${innerMarkup}`;
  }
  const outTag = renderedEl.tagName || astNode.tag;
  if (!innerMarkup) return `<${outTag}${attrStr}/>`;
  return `<${outTag}${attrStr}>${innerMarkup}</${outTag}>`;
}

/**
 * Selectively patches the imported SVG XML AST preserving untouched nodes, comments,
 * <title>/<desc>/<metadata>, <foreignObject>, passive <animate*> tags, original <style>/<defs>,
 * while updating modified objects, removing deleted ones, and appending new objects.
 */
export function patchOriginalSvgXml(doc, artboard, renderObjFn, options = {}) {
  const store = doc.svgXmlStore;
  if (!store?.root) return null;

  const defs = [];
  const usedIds = new Set(Object.keys(store.idNodes || {}));
  const allocId = (preferred, fallbackPrefix = 'el') => {
    const base = String(preferred || fallbackPrefix)
      .trim()
      .replace(/[^A-Za-z0-9_:-]/g, '_')
      .replace(/^[^A-Za-z_]/, (m) => `_${m}`);
    let candidate = base || `${fallbackPrefix}_1`;
    let i = 2;
    while (usedIds.has(candidate)) {
      candidate = `${base}_${i++}`;
    }
    usedIds.add(candidate);
    return candidate;
  };

  const uidToObjectId = store.uidToObjectId || {};
  const handledObjectIds = new Set();

  const patchAstNode = (astNode, parentOffsetX, parentOffsetY) => {
    if (!astNode) return '';
    if (astNode.type !== 'element') return serializeAstNode(astNode);

    const mappedObjId = uidToObjectId[astNode.uid];
    if (mappedObjId) {
      const obj = doc.objects[mappedObjId];
      // Object was deleted from the document -> remove from XML
      if (!obj) return '';
      handledObjectIds.add(mappedObjId);
      if (!obj.visible) {
        // Preserve hidden element cleanly with display="none"
        const cloneHidden = {
          ...astNode,
          attrs: { ...(astNode.attrs || {}), display: 'none' },
        };
        return serializeAstNode(cloneHidden);
      }
      if (obj.kind !== 'group') {
        const rendered = renderObjFn(obj, parentOffsetX, parentOffsetY, defs, allocId);
        return mergePreservedNodeWithRenderedElement(astNode, rendered);
      }

      // Group: keep untouched children / passive tags / comments in order and patch mapped children
      const renderedGroup = renderObjFn(obj, parentOffsetX, parentOffsetY, defs, allocId);
      const renderedGroupEl = splitTopLevelXmlFragment(renderedGroup);
      if (astNode.tagLower === 'use' || (renderedGroupEl && (obj.hasClipMask || obj.hasOpacityMask))) {
        return renderedGroup;
      }

      const childMarkup = [];
      const seenGroupChildren = new Set();
      (astNode.children || []).forEach((ch) => {
        if (ch.type === 'element' && uidToObjectId[ch.uid]) {
          seenGroupChildren.add(uidToObjectId[ch.uid]);
        }
        const m = patchAstNode(ch, obj.transform.x, obj.transform.y);
        if (m) childMarkup.push(m);
      });
      // Append newly added children inside this group
      (obj.childIds || []).forEach((cid) => {
        if (seenGroupChildren.has(cid)) return;
        const cObj = doc.objects[cid];
        if (!cObj) return;
        handledObjectIds.add(cid);
        const m = renderObjFn(cObj, obj.transform.x, obj.transform.y, defs, allocId);
        if (m) childMarkup.push(m);
      });

      const attrs = { ...(astNode.attrs || {}) };
      if (renderedGroupEl) {
        for (let i = 0; i < renderedGroupEl.attributes.length; i++) {
          const a = renderedGroupEl.attributes[i];
          attrs[a.name] = a.value;
        }
      }
      const attrStr = Object.entries(attrs)
        .filter(([, v]) => v !== undefined && v !== null && v !== '')
        .map(([k, v]) => ` ${k}="${escapeXmlAttr(v)}"`)
        .join('');
      return `<${astNode.tag}${attrStr}>${childMarkup.join('')}</${astNode.tag}>`;
    }

    // Untouched element (defs, style, metadata, title, desc, foreignObject, animate, custom tags, etc.)
    const tagL = astNode.tagLower;
    if (tagL === 'defs') {
      const inner = (astNode.children || []).map(serializeAstNode).join('');
      return `<defs${Object.entries(astNode.attrs || {}).map(([k, v]) => ` ${k}="${escapeXmlAttr(v)}"`).join('')}>${inner}${defs.join('')}</defs>`;
    }

    const inner = (astNode.children || []).map((ch) => patchAstNode(ch, parentOffsetX, parentOffsetY)).join('');
    const attrStr = Object.entries(astNode.attrs || {})
      .filter(([, v]) => v !== undefined && v !== null)
      .map(([k, v]) => ` ${k}="${escapeXmlAttr(v)}"`)
      .join('');
    if (!inner && (astNode.children || []).length === 0) {
      return `<${astNode.tag}${attrStr}/>`;
    }
    return `<${astNode.tag}${attrStr}>${inner}</${astNode.tag}>`;
  };

  // Mark descendants of handled root objects so we don't emit duplicates
  const markDescendantsHandled = (id) => {
    const o = doc.objects[id];
    if (!o) return;
    handledObjectIds.add(id);
    if (o.kind === 'group') (o.childIds || []).forEach(markDescendantsHandled);
  };
  Array.from(handledObjectIds).forEach(markDescendantsHandled);

  // First pass: patch root children (except <defs>, which we emit after collecting new defs)
  const rootAst = store.root;
  const nonDefsParts = [];
  let hasOriginalDefs = false;
  (rootAst.children || []).forEach((ch) => {
    if (ch.type === 'element' && ch.tagLower === 'defs') {
      hasOriginalDefs = true;
      return;
    }
    const part = patchAstNode(ch, artboard.x, artboard.y);
    if (part) nonDefsParts.push(part);
  });

  // Collect newly created objects belonging to this artboard that were not in original XML
  const extraObjectParts = [];
  doc.layers
    .filter((l) => l.artboardId === artboard.id || l.scope === 'global')
    .forEach((layer) => {
      (layer.objectIds || []).forEach((oid) => {
        if (handledObjectIds.has(oid)) return;
        const obj = doc.objects[oid];
        if (!obj || obj.parentId !== null) return;
        const rendered = renderObjFn(obj, artboard.x, artboard.y, defs, allocId);
        if (rendered) extraObjectParts.push(rendered);
      });
    });

  let defsPart = '';
  if (hasOriginalDefs) {
    const origDefsNode = (rootAst.children || []).find((ch) => ch.type === 'element' && ch.tagLower === 'defs');
    const origInner = (origDefsNode?.children || []).map(serializeAstNode).join('');
    const attrStr = Object.entries(origDefsNode?.attrs || {})
      .map(([k, v]) => ` ${k}="${escapeXmlAttr(v)}"`)
      .join('');
    if (origInner || defs.length > 0) {
      defsPart = `<defs${attrStr}>${origInner}${defs.join('')}</defs>`;
    }
  } else if (defs.length > 0) {
    defsPart = `<defs>${defs.join('')}</defs>`;
  }

  const rootAttrs = { ...(rootAst.attrs || {}) };
  if (!rootAttrs.xmlns) rootAttrs.xmlns = 'http://www.w3.org/2000/svg';
  const rootAttrStr = Object.entries(rootAttrs)
    .filter(([, v]) => v !== undefined && v !== null)
    .map(([k, v]) => ` ${k}="${escapeXmlAttr(v)}"`)
    .join('');

  const body = `${defsPart}${nonDefsParts.join('')}${extraObjectParts.join('')}`;
  return options.minify
    ? `<?xml version="1.0" encoding="UTF-8"?><svg${rootAttrStr}>${body}</svg>`
    : `<?xml version="1.0" encoding="UTF-8"?>\n<svg${rootAttrStr}>\n  ${body}\n</svg>`;
}

export function formatSvgXml(xmlStr) {
  if (!xmlStr || typeof xmlStr !== 'string') return '';
  const trimmed = xmlStr.trim();
  const tokens = trimmed.replace(/>\s+</g, '><').split(/(<[^>]+>)/g).filter(Boolean);
  let indent = 0;
  const out = [];
  const preserveDepthTags = new Set(['text', 'tspan', 'textpath', 'style', 'title', 'desc']);
  let inlineDepth = 0;

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (tok.startsWith('<?') || tok.startsWith('<!')) {
      out.push(`${'  '.repeat(indent)}${tok}`);
      continue;
    }
    if (tok.startsWith('</')) {
      const tag = tok.slice(2, -1).trim().toLowerCase();
      indent = Math.max(0, indent - 1);
      if (inlineDepth > 0) {
        out[out.length - 1] += tok;
        if (preserveDepthTags.has(tag)) inlineDepth = Math.max(0, inlineDepth - 1);
      } else {
        out.push(`${'  '.repeat(indent)}${tok}`);
      }
      continue;
    }
    if (tok.startsWith('<')) {
      const isSelfClose = tok.endsWith('/>');
      const tagM = tok.match(/^<\s*([a-zA-Z0-9:_-]+)/);
      const tag = tagM ? tagM[1].toLowerCase() : '';
      if (inlineDepth > 0) {
        out[out.length - 1] += tok;
        if (!isSelfClose && preserveDepthTags.has(tag)) inlineDepth++;
      } else {
        out.push(`${'  '.repeat(indent)}${tok}`);
        if (!isSelfClose) {
          if (preserveDepthTags.has(tag)) inlineDepth++;
          indent++;
        }
      }
      continue;
    }
    // Text node
    if (inlineDepth > 0) {
      out[out.length - 1] += tok;
    } else if (tok.trim()) {
      out.push(`${'  '.repeat(indent)}${tok.trim()}`);
    }
  }
  return out.join('\n');
}
