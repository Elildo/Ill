const SCROLL_STORAGE_KEY = 'illustra_studio_panel_scroll_v1';
const MAX_SAVED_KEYS = 240;

let memoryEnabled = true;
const scrollMap = new Map();
let hydrated = false;
let persistTimer = null;

function hasLocalStorage() {
  try {
    return typeof localStorage !== 'undefined' && localStorage !== null;
  } catch {
    return false;
  }
}

function hydrate() {
  if (hydrated) return;
  hydrated = true;
  if (!hasLocalStorage()) return;
  try {
    const raw = localStorage.getItem(SCROLL_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return;
    Object.entries(parsed).forEach(([k, v]) => {
      if (!k || !v || typeof v !== 'object') return;
      const top = Math.max(0, Number(v.top) || 0);
      const left = Math.max(0, Number(v.left) || 0);
      if (top > 0 || left > 0) {
        scrollMap.set(k, { top, left });
      }
    });
  } catch {
    // Ignore storage read errors
  }
}

export function flushPanelScrollStorage() {
  if (persistTimer) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
  if (!hasLocalStorage()) return;
  try {
    const entries = Array.from(scrollMap.entries());
    const trimmed = entries.length > MAX_SAVED_KEYS ? entries.slice(entries.length - MAX_SAVED_KEYS) : entries;
    const obj = {};
    trimmed.forEach(([k, v]) => {
      if (v.top > 0 || v.left > 0) obj[k] = v;
    });
    localStorage.setItem(SCROLL_STORAGE_KEY, JSON.stringify(obj));
  } catch {
    // Ignore storage write errors
  }
}

function schedulePersist() {
  if (!hasLocalStorage()) return;
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    persistTimer = null;
    flushPanelScrollStorage();
  }, 120);
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('pagehide', flushPanelScrollStorage);
  window.addEventListener('beforeunload', flushPanelScrollStorage);
}

export function isScrollMemoryEnabled() {
  return memoryEnabled;
}

export function setScrollMemoryEnabled(enabled) {
  memoryEnabled = enabled !== false;
}

export function getSavedPanelScroll(key) {
  hydrate();
  if (!memoryEnabled || !key) return { top: 0, left: 0 };
  return scrollMap.get(String(key)) || { top: 0, left: 0 };
}

export function savePanelScroll(key, top, left = 0) {
  hydrate();
  if (!memoryEnabled || !key) return;
  const k = String(key);
  const nextTop = Math.max(0, Math.round(Number(top) || 0));
  const nextLeft = Math.max(0, Math.round(Number(left) || 0));
  if (nextTop === 0 && nextLeft === 0) {
    scrollMap.delete(k);
  } else {
    // Re-insert so LRU order stays fresh
    scrollMap.delete(k);
    scrollMap.set(k, { top: nextTop, left: nextLeft });
  }
  schedulePersist();
}

export function clearAllPanelScrolls() {
  scrollMap.clear();
  if (persistTimer) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
  if (hasLocalStorage()) {
    try {
      localStorage.removeItem(SCROLL_STORAGE_KEY);
    } catch {
      // Ignore
    }
  }
}

export function restoreElementScroll(el, key, opts = {}) {
  if (!el || !memoryEnabled || !key) return;
  const saved = getSavedPanelScroll(key);
  const apply = () => {
    if (!el) return;
    el.__scrollRestoring = true;
    el.scrollTop = saved.top;
    el.scrollLeft = saved.left;
    const clearFlag = () => {
      if (el) el.__scrollRestoring = false;
    };
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(clearFlag);
    } else {
      clearFlag();
    }
  };
  apply();
  if (opts.asyncRaf !== false && typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(() => {
      if (!el || !el.isConnected) return;
      el.__scrollRestoring = true;
      el.scrollTop = saved.top;
      el.scrollLeft = saved.left;
      requestAnimationFrame(() => {
        if (el) el.__scrollRestoring = false;
      });
    });
  }
}

export function captureElementScroll(el, key) {
  if (!el || !memoryEnabled || !key) return;
  // Ignore empty/collapsed containers during teardown or innerHTML = '' clears
  if (el.scrollHeight <= 0 && el.clientHeight <= 0 && el.scrollTop === 0) return;
  if (el.scrollTop === 0 && el.scrollLeft === 0 && el.scrollHeight <= el.clientHeight && el.childElementCount === 0) {
    return;
  }
  savePanelScroll(key, el.scrollTop, el.scrollLeft);
}

/**
 * Attaches persistent scroll tracking to a scrollable panel element.
 * Supports changing keys dynamically via el.dataset.scrollKey or re-calling bindPanelScrollMemory.
 */
export function bindPanelScrollMemory(el, key, opts = {}) {
  if (!el || !key) return el;
  const k = String(key);
  el.dataset.scrollKey = k;

  if (!el.__scrollMemoryBound) {
    el.__scrollMemoryBound = true;
    el.addEventListener(
      'scroll',
      () => {
        if (!memoryEnabled || el.__scrollRestoring) return;
        const activeKey = el.dataset.scrollKey;
        if (!activeKey) return;
        // Skip synthetic 0 resets when innerHTML was just emptied
        if (el.scrollTop === 0 && el.scrollLeft === 0 && el.childElementCount === 0) return;
        savePanelScroll(activeKey, el.scrollTop, el.scrollLeft);
      },
      { passive: true }
    );
  }

  if (opts.restore !== false) {
    restoreElementScroll(el, k, opts);
  }
  return el;
}

/**
 * Preserves and restores a container's scroll position around a DOM-replacing render().
 * When `targetKey` differs from `previousKey`, captures under `previousKey` and restores `targetKey`.
 */
export function preserveScrollDuring(el, targetKey, renderFn, previousKey = null) {
  if (!el || !targetKey) {
    return renderFn();
  }
  const activeBefore = previousKey || el.dataset.scrollKey || targetKey;
  if (memoryEnabled && el.childElementCount > 0 && (el.scrollHeight > el.clientHeight || el.scrollTop > 0 || el.scrollLeft > 0)) {
    savePanelScroll(activeBefore, el.scrollTop, el.scrollLeft);
  }
  el.__scrollRestoring = true;
  el.dataset.scrollKey = String(targetKey);
  if (!el.__scrollMemoryBound) {
    bindPanelScrollMemory(el, targetKey, { restore: false });
  }
  try {
    renderFn();
  } finally {
    restoreElementScroll(el, targetKey);
  }
}
