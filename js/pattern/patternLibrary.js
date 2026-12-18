import { cloneDeep } from '../core/objectManager.js';
import { studioDB } from '../storage/indexedDB.js';
import { normalizePattern } from './patternEngine.js';
import { getBuiltInLibraryPatterns } from './patternGenerators.js';

const META_STORAGE_KEY = 'illustra_pattern_library_meta_v1';
const USER_PATTERNS_FALLBACK_KEY = 'illustra_user_patterns_fallback_v1';

let memoryUserPatterns = [];
let memoryMeta = {
  favorites: [],
  recents: [],
  customCategories: [],
};

function hasLocalStorage() {
  try {
    return typeof localStorage !== 'undefined';
  } catch {
    return false;
  }
}

function readMeta() {
  if (!hasLocalStorage()) return memoryMeta;
  try {
    const raw = localStorage.getItem(META_STORAGE_KEY);
    if (!raw) return memoryMeta;
    const parsed = JSON.parse(raw);
    memoryMeta = {
      favorites: Array.isArray(parsed.favorites) ? parsed.favorites : [],
      recents: Array.isArray(parsed.recents) ? parsed.recents : [],
      customCategories: Array.isArray(parsed.customCategories) ? parsed.customCategories : [],
    };
    return memoryMeta;
  } catch {
    return memoryMeta;
  }
}

function writeMeta(meta) {
  memoryMeta = {
    favorites: [...new Set(meta.favorites || [])],
    recents: [...new Set(meta.recents || [])].slice(0, 20),
    customCategories: [...new Set((meta.customCategories || []).map((c) => String(c).trim()).filter(Boolean))],
  };
  if (hasLocalStorage()) {
    try {
      localStorage.setItem(META_STORAGE_KEY, JSON.stringify(memoryMeta));
    } catch {
      // ignore storage quota errors
    }
  }
}

function readFallbackUserPatterns() {
  if (!hasLocalStorage()) return memoryUserPatterns;
  try {
    const raw = localStorage.getItem(USER_PATTERNS_FALLBACK_KEY);
    if (!raw) return memoryUserPatterns;
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.map(normalizePattern) : memoryUserPatterns;
  } catch {
    return memoryUserPatterns;
  }
}

function writeFallbackUserPatterns(list) {
  memoryUserPatterns = list.map(normalizePattern);
  if (hasLocalStorage()) {
    try {
      localStorage.setItem(USER_PATTERNS_FALLBACK_KEY, JSON.stringify(memoryUserPatterns));
    } catch {
      // ignore quota errors
    }
  }
}

export async function loadUserPatterns() {
  try {
    if (typeof indexedDB !== 'undefined') {
      const items = await studioDB.getAllPatterns();
      const norm = (items || []).map(normalizePattern).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
      memoryUserPatterns = norm;
      return norm;
    }
  } catch {
    // fallback below
  }
  return readFallbackUserPatterns();
}

export async function saveUserPattern(pattern) {
  const norm = normalizePattern({
    ...cloneDeep(pattern),
    updatedAt: Date.now(),
  });
  const current = await loadUserPatterns();
  const filtered = current.filter((p) => p.id !== norm.id);
  const nextList = [norm, ...filtered];
  writeFallbackUserPatterns(nextList);
  try {
    if (typeof indexedDB !== 'undefined') {
      await studioDB.savePattern(norm);
    }
  } catch {
    // fallback already saved
  }
  return norm;
}

export async function deleteUserPattern(patternId) {
  const current = await loadUserPatterns();
  const nextList = current.filter((p) => p.id !== patternId);
  writeFallbackUserPatterns(nextList);
  try {
    if (typeof indexedDB !== 'undefined') {
      await studioDB.deletePattern(patternId);
    }
  } catch {
    // ignore
  }
  return nextList;
}

export function getFavoritePatternIds() {
  return readMeta().favorites;
}

export function toggleFavoritePattern(patternId) {
  const meta = readMeta();
  const idx = meta.favorites.indexOf(patternId);
  if (idx >= 0) meta.favorites.splice(idx, 1);
  else meta.favorites.unshift(patternId);
  writeMeta(meta);
  return meta.favorites.includes(patternId);
}

export function getRecentPatternIds() {
  return readMeta().recents;
}

export function recordRecentPattern(patternId) {
  if (!patternId) return;
  const meta = readMeta();
  meta.recents = [patternId, ...meta.recents.filter((id) => id !== patternId)].slice(0, 16);
  writeMeta(meta);
}

export function getCustomPatternCategories() {
  return readMeta().customCategories;
}

export function addCustomPatternCategory(name) {
  const clean = String(name || '').trim();
  if (!clean) return getCustomPatternCategories();
  const meta = readMeta();
  if (!meta.customCategories.includes(clean)) {
    meta.customCategories.push(clean);
    writeMeta(meta);
  }
  return meta.customCategories;
}

export function getLibraryEntriesSync(doc, userPatterns = [], filter = {}) {
  const favs = new Set(getFavoritePatternIds());
  const recents = getRecentPatternIds();
  const docPats = Object.values(doc?.patterns || {}).map((p) => ({
    pattern: normalizePattern(p),
    source: 'doc',
  }));
  const userPats = (userPatterns || []).map((p) => ({
    pattern: normalizePattern(p),
    source: 'user',
  }));
  const builtins = getBuiltInLibraryPatterns().map((p) => ({
    pattern: normalizePattern(p),
    source: 'builtin',
  }));

  const seenIds = new Set();
  const merged = [];
  [...docPats, ...userPats, ...builtins].forEach((item) => {
    if (seenIds.has(item.pattern.id)) {
      // Keep source badge if already in document
      return;
    }
    seenIds.add(item.pattern.id);
    merged.push({
      ...item,
      favorite: favs.has(item.pattern.id) || Boolean(item.pattern.favorite),
      recentIndex: recents.indexOf(item.pattern.id),
    });
  });

  const cat = filter.category || 'all';
  const q = String(filter.search || '').trim().toLowerCase();

  return merged.filter((entry) => {
    if (q) {
      const hay = `${entry.pattern.name} ${entry.pattern.category} ${entry.pattern.customCategory || ''} ${entry.pattern.repeat?.mode || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    if (cat === 'all') return true;
    if (cat === 'documento') return entry.source === 'doc';
    if (cat === 'meus') return entry.source === 'user' || entry.source === 'doc';
    if (cat === 'favoritos') return entry.favorite;
    if (cat === 'recentes') return entry.recentIndex >= 0;
    if (cat.startsWith('custom:')) {
      const target = cat.slice(7);
      return (entry.pattern.customCategory || '') === target;
    }
    return entry.pattern.category === cat || entry.pattern.customCategory === cat;
  });
}
