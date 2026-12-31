const BLOCKED_TAGS = new Set(['script', 'foreignobject', 'iframe', 'object', 'embed', 'link']);

function isUnsafeUrlValue(val) {
  const cleaned = String(val || '').replace(/[\u0000-\u0020\u007f]+/g, '').toLowerCase();
  return cleaned.startsWith('javascript:') || cleaned.startsWith('vbscript:') || cleaned.startsWith('data:text/html');
}

/**
 * Safely parses SVG markup and mounts a sanitized <svg> element inside `container`.
 * Removes executable tags, inline event handlers, and unsafe URL schemes.
 */
export function mountSanitizedSvg(container, svgMarkup) {
  if (!container) return null;
  container.textContent = '';
  const raw = String(svgMarkup || '').trim();
  if (!raw) return null;

  if (typeof DOMParser === 'undefined') {
    return null;
  }

  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(raw, 'image/svg+xml');
    if (doc.querySelector('parsererror')) return null;
    const svgRoot = doc.documentElement;
    if (!svgRoot || svgRoot.tagName.toLowerCase() !== 'svg') return null;

    const walk = (node) => {
      if (!node || node.nodeType !== 1) return;
      const children = Array.from(node.children || []);
      for (const child of children) {
        if (BLOCKED_TAGS.has(child.tagName.toLowerCase())) {
          child.remove();
          continue;
        }
        walk(child);
      }
      if (node.attributes) {
        for (const attr of Array.from(node.attributes)) {
          const name = attr.name.toLowerCase();
          if (name.startsWith('on')) {
            node.removeAttribute(attr.name);
          } else if ((name === 'href' || name === 'xlink:href' || name === 'src') && isUnsafeUrlValue(attr.value)) {
            node.removeAttribute(attr.name);
          }
        }
      }
    };

    walk(svgRoot);
    const adopted = document.importNode(svgRoot, true);
    container.appendChild(adopted);
    return adopted;
  } catch {
    return null;
  }
}
