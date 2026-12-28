import { pathObjectToSvgPath } from '../geometry/pathParser.js';

const MAX_CACHE_ENTRIES = 2500;
const thumbCache = new Map();

function escapeAttr(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function setCached(key, html) {
  if (thumbCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = thumbCache.keys().next().value;
    if (oldestKey !== undefined) thumbCache.delete(oldestKey);
  }
  thumbCache.set(key, html);
  return html;
}

export function clearThumbnailCache() {
  thumbCache.clear();
}

function computeObjectHash(obj) {
  const w = Math.round(obj.transform?.width || 0);
  const h = Math.round(obj.transform?.height || 0);
  const r = Math.round(obj.transform?.rotation || 0);
  const sx = Number(obj.transform?.scaleX ?? 1).toFixed(2);
  const sy = Number(obj.transform?.scaleY ?? 1).toFixed(2);
  const f = `${obj.fill?.type || 'none'}:${obj.fill?.color || ''}:${obj.fill?.opacity ?? 1}`;
  const s = `${obj.stroke?.color || ''}:${obj.stroke?.width || 0}:${obj.stroke?.opacity ?? 1}`;
  const extra =
    obj.kind === 'path'
      ? `a${obj.anchors?.length || 0}:${obj.subpaths?.length || 0}:${obj.closed ? 1 : 0}:${obj.fillRule || ''}`
      : obj.kind === 'group'
      ? `g${(obj.childIds || []).slice(0, 6).join(',')}:${obj.hasClipMask ? 'c' : ''}${obj.hasOpacityMask ? 'o' : ''}`
      : obj.kind === 'text'
      ? `t${(obj.text?.content || '').slice(0, 8)}:${obj.text?.color || ''}`
      : obj.kind === 'light'
      ? `lt:${obj.light?.emitterType || 'point'}:${obj.light?.color || ''}:${Math.round(obj.light?.luminanceNits || 1000)}`
      : obj.shapeKind || obj.kind;
  return `${obj.kind}:${w}x${h}@${r}s${sx}x${sy}:${f}:${s}:${extra}`;
}

function resolvePreviewFill(obj) {
  if (!obj.fill || obj.fill.type === 'none') return 'none';
  if (obj.fill.type === 'solid') return obj.fill.color || '#8B5CF6';
  if ((obj.fill.type === 'linear' || obj.fill.type === 'radial') && obj.fill.gradientStops?.[0]?.color) {
    return obj.fill.gradientStops[0].color;
  }
  return obj.fill.patternColor || '#8B5CF6';
}

function renderMiniShapeSvg(obj, doc) {
  const w = Math.max(4, obj.transform?.width || 24);
  const h = Math.max(4, obj.transform?.height || 24);
  const fill = resolvePreviewFill(obj);
  const stroke = obj.stroke?.width > 0 ? obj.stroke.color || '#FFFFFF' : fill === 'none' ? '#94A3B8' : 'none';
  const strokeW = stroke === 'none' ? 0 : Math.max(1.2, Math.min(2.5, (obj.stroke?.width || 1.5) * (18 / Math.max(w, h))));

  if (obj.kind === 'text') {
    const col = obj.text?.color || fill || '#F8FAFC';
    return `<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><text x="12" y="17.5" text-anchor="middle" font-family="sans-serif" font-weight="800" font-size="16" fill="${escapeAttr(col)}">T</text></svg>`;
  }

  if (obj.kind === 'image') {
    if (obj.src) {
      return `<img src="${escapeAttr(obj.src)}" alt="" style="width:20px;height:20px;object-fit:cover;border-radius:3px;" />`;
    }
    return `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="#38BDF8" stroke-width="1.8"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="m21 15-5-5L5 20"/></svg>`;
  }

  if (obj.kind === 'video') {
    return `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="#F59E0B" stroke-width="1.8"><rect x="3" y="4" width="18" height="16" rx="2"/><polygon points="10 9 16 12 10 15" fill="#F59E0B"/></svg>`;
  }

  if (obj.kind === 'symbolInstance') {
    return `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="#A78BFA" stroke-width="1.8"><polygon points="12 3 21 12 12 21 3 12" fill="rgba(139,92,246,0.28)"/></svg>`;
  }

  if (obj.kind === 'smartObject') {
    return `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="#38BDF8" stroke-width="1.8"><rect x="4" y="4" width="16" height="16" rx="3" fill="rgba(56,189,248,0.2)"/><circle cx="12" cy="12" r="3"/></svg>`;
  }

  if (obj.kind === 'light') {
    const col = obj.light?.color || '#FFE6B8';
    const isSpot = obj.light?.emitterType === 'spot';
    const gid = `lt_${escapeAttr(obj.id).replace(/[^A-Za-z0-9_-]/g, '')}`;
    return isSpot
      ? `<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><defs><radialGradient id="${gid}" cx="25%" cy="50%" r="80%"><stop offset="0%" stop-color="#FFFFFF"/><stop offset="40%" stop-color="${escapeAttr(col)}"/><stop offset="100%" stop-color="${escapeAttr(col)}" stop-opacity="0"/></radialGradient></defs><path d="M5 12 L20 4 L20 20 Z" fill="url(#${gid})"/><circle cx="5" cy="12" r="2.6" fill="#FFFFFF" stroke="${escapeAttr(col)}" stroke-width="1.4"/></svg>`
      : `<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><defs><radialGradient id="${gid}" cx="50%" cy="50%" r="50%"><stop offset="0%" stop-color="#FFFFFF"/><stop offset="45%" stop-color="${escapeAttr(col)}"/><stop offset="100%" stop-color="${escapeAttr(col)}" stop-opacity="0"/></radialGradient></defs><circle cx="12" cy="12" r="9.5" fill="url(#${gid})"/><circle cx="12" cy="12" r="3" fill="#FFFFFF" stroke="${escapeAttr(col)}" stroke-width="1.2"/></svg>`;
  }

  if (obj.kind === 'group') {
    const childColors = (obj.childIds || [])
      .slice(0, 3)
      .map((cid) => doc?.objects?.[cid])
      .filter(Boolean)
      .map((c) => {
        const cf = resolvePreviewFill(c);
        return cf === 'none' ? '#94A3B8' : cf;
      });
    const c1 = childColors[0] || '#8B5CF6';
    const c2 = childColors[1] || '#38BDF8';
    const maskBadge = obj.hasClipMask || obj.hasOpacityMask
      ? `<circle cx="17.5" cy="17.5" r="4" fill="#14161D" stroke="#38BDF8" stroke-width="1.4"/>`
      : '';
    return `<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><rect x="4" y="5" width="11" height="11" rx="2" fill="${escapeAttr(c1)}" opacity="0.85"/><rect x="9" y="8" width="11" height="11" rx="2" fill="${escapeAttr(c2)}" opacity="0.85"/>${maskBadge}</svg>`;
  }

  // Shape or Path
  const d = pathObjectToSvgPath(obj);
  if (!d) {
    return `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="#94A3B8" stroke-width="1.8"><rect x="5" y="5" width="14" height="14" rx="2"/></svg>`;
  }

  const pad = 3;
  const avail = 24 - pad * 2;
  const scale = Math.min(avail / w, avail / h);
  const tx = pad + (avail - w * scale) / 2;
  const ty = pad + (avail - h * scale) / 2;

  return `<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><g transform="translate(${tx.toFixed(2)}, ${ty.toFixed(2)}) scale(${scale.toFixed(4)})"><path d="${escapeAttr(d)}" fill="${escapeAttr(fill)}" stroke="${escapeAttr(stroke)}" stroke-width="${(strokeW / Math.max(0.01, scale)).toFixed(2)}" stroke-linejoin="round"/></g></svg>`;
}

export function getObjectThumbnailHtml(obj, doc) {
  if (!obj) return '';
  const key = `obj:${obj.id}:${computeObjectHash(obj)}`;
  const cached = thumbCache.get(key);
  if (cached) {
    thumbCache.delete(key);
    thumbCache.set(key, cached);
    return cached;
  }
  return setCached(key, renderMiniShapeSvg(obj, doc));
}

export function getLayerThumbnailHtml(layer, doc) {
  if (!layer) return '';
  const childIds = (layer.objectIds || []).slice(-3);
  const childSig = childIds
    .map((id) => {
      const o = doc?.objects?.[id];
      return o ? `${o.id}:${o.fill?.color || ''}:${o.kind}` : id;
    })
    .join('|');
  const key = `lyr:${layer.id}:${layer.color}:${layer.objectIds?.length || 0}:${childSig}`;
  const cached = thumbCache.get(key);
  if (cached) {
    thumbCache.delete(key);
    thumbCache.set(key, cached);
    return cached;
  }

  let html = '';
  if (childIds.length > 0) {
    const topObj = doc?.objects?.[childIds[childIds.length - 1]];
    if (topObj) {
      html = renderMiniShapeSvg(topObj, doc);
    }
  }
  if (!html) {
    const col = layer.color || '#8B5CF6';
    html = `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="${escapeAttr(col)}" stroke-width="1.8"><polygon points="12 4 21 9 12 14 3 9" fill="${escapeAttr(col)}" fill-opacity="0.22"/><polyline points="3 14 12 19 21 14"/></svg>`;
  }
  return setCached(key, html);
}
