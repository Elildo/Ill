import { createId } from '../core/id.js';
import { cloneDeep } from '../core/objectManager.js';
import { studioDB } from '../storage/indexedDB.js';

export const ASSET_CATEGORIES = [
  { id: 'all', label: 'Todos' },
  { id: 'icones', label: 'Ícones' },
  { id: 'texturas', label: 'Texturas' },
  { id: 'patterns', label: 'Patterns' },
  { id: 'simbolos', label: 'Símbolos' },
  { id: 'pinceis', label: 'Pincéis' },
];

const FALLBACK_KEY = 'vecstudio_assets_fallback_v1';

function hasIndexedDB() {
  return typeof indexedDB !== 'undefined' && indexedDB !== null;
}

function readFallback() {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(FALLBACK_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeFallback(items) {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(FALLBACK_KEY, JSON.stringify(items));
  } catch {
    // quota fallback
  }
}

export async function listAssets({ category = 'all', query = '' } = {}) {
  let items = [];
  if (hasIndexedDB()) {
    try {
      items = await studioDB.getAllAssets();
    } catch {
      items = readFallback();
    }
  } else {
    items = readFallback();
  }
  const q = String(query || '').trim().toLowerCase();
  return (items || [])
    .filter((item) => {
      if (category && category !== 'all' && item.category !== category) return false;
      if (!q) return true;
      const inName = String(item.name || '').toLowerCase().includes(q);
      const inTags = (item.tags || []).some((t) => String(t).toLowerCase().includes(q));
      return inName || inTags;
    })
    .sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0));
}

export async function saveAsset(asset) {
  const now = Date.now();
  const record = {
    id: asset.id || createId('asset'),
    name: String(asset.name || 'Novo Ativo').trim(),
    category: asset.category || 'icones',
    tags: Array.isArray(asset.tags)
      ? asset.tags.map((t) => String(t).trim()).filter(Boolean)
      : String(asset.tags || '').split(',').map((t) => t.trim()).filter(Boolean),
    previewSvg: asset.previewSvg || '',
    payload: cloneDeep(asset.payload || null),
    createdAt: asset.createdAt || now,
    updatedAt: now,
  };

  if (hasIndexedDB()) {
    try {
      await studioDB.saveAsset(record);
      return record;
    } catch {
      // fall through
    }
  }
  const all = readFallback();
  const idx = all.findIndex((i) => i.id === record.id);
  if (idx >= 0) all[idx] = record;
  else all.push(record);
  writeFallback(all);
  return record;
}

export async function deleteAsset(id) {
  if (hasIndexedDB()) {
    try {
      await studioDB.deleteAsset(id);
      return true;
    } catch {
      // fall through
    }
  }
  writeFallback(readFallback().filter((i) => i.id !== id));
  return true;
}

export async function exportAssetsAsJsonPack(category = 'all') {
  const assets = await listAssets({ category });
  return JSON.stringify({
    version: 1,
    exportedAt: new Date().toISOString(),
    assets,
  }, null, 2);
}

export async function importAssetsFromJsonPack(jsonString) {
  const parsed = JSON.parse(String(jsonString || '{}'));
  const list = Array.isArray(parsed) ? parsed : (Array.isArray(parsed.assets) ? parsed.assets : []);
  let count = 0;
  for (const item of list) {
    if (!item || !item.name) continue;
    await saveAsset({
      ...item,
      id: createId('asset'),
    });
    count += 1;
  }
  return count;
}

export function buildAssetRecordFromObject(obj, { name, category = 'icones', tags = [] } = {}) {
  const cloned = cloneDeep(obj);
  const w = Math.max(20, Math.round(cloned.transform?.width || 64));
  const h = Math.max(20, Math.round(cloned.transform?.height || 64));
  const fillCol = cloned.fill?.type === 'solid' ? cloned.fill.color : '#7C6EF7';
  const strokeCol = cloned.stroke?.width > 0 ? cloned.stroke.color : 'none';
  const previewSvg = `<svg viewBox="0 0 ${w} ${h}" xmlns="http://www.w3.org/2000/svg"><rect x="4" y="4" width="${Math.max(4, w - 8)}" height="${Math.max(4, h - 8)}" rx="6" fill="${fillCol}" stroke="${strokeCol}" stroke-width="${Math.min(4, cloned.stroke?.width || 0)}"/></svg>`;
  return {
    id: createId('asset'),
    name: name || cloned.name || 'Ativo',
    category,
    tags,
    previewSvg,
    payload: cloned,
  };
}
