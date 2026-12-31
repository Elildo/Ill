import { createId } from '../core/id.js';

const VERSIONS_KEY_PREFIX = 'vecstudio_named_versions_v1_';
const MAX_NAMED_VERSIONS = 25;

function safeStorage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

function versionStorageKey(docId) {
  return `${VERSIONS_KEY_PREFIX}${docId || 'default'}`;
}

function safeCloneMeta(meta) {
  if (!meta) return null;
  try {
    return typeof structuredClone === 'function'
      ? structuredClone(meta)
      : JSON.parse(JSON.stringify(meta));
  } catch {
    try {
      return JSON.parse(JSON.stringify(meta));
    } catch {
      return null;
    }
  }
}

function safeParseSnapshot(snapshot) {
  try {
    return JSON.parse(snapshot);
  } catch {
    return null;
  }
}

export class HistoryManager {
  constructor() {
    this.entries = [];
    this.index = -1;
    this.maxEntries = 80;
    this._autoTimer = null;
  }

  reset(initialDoc, label = 'Documento aberto', meta = null) {
    this.entries = [
      {
        id: createId('hist'),
        label,
        timestamp: Date.now(),
        snapshot: JSON.stringify(initialDoc),
        meta: safeCloneMeta(meta),
      },
    ];
    this.index = 0;
  }

  push(doc, label, meta = null) {
    const serialized = JSON.stringify(doc);
    if (this.index >= 0 && this.entries[this.index]?.snapshot === serialized) return;
    this.entries = this.entries.slice(0, this.index + 1);
    this.entries.push({
      id: createId('hist'),
      label,
      timestamp: Date.now(),
      snapshot: serialized,
      meta: safeCloneMeta(meta),
    });
    if (this.entries.length > this.maxEntries) this.entries.shift();
    this.index = this.entries.length - 1;
  }

  canUndo() {
    return this.index > 0;
  }

  canRedo() {
    return this.index >= 0 && this.index < this.entries.length - 1;
  }

  undo() {
    if (!this.canUndo()) return null;
    const prevIndex = this.index;
    this.index--;
    const parsed = safeParseSnapshot(this.entries[this.index].snapshot);
    if (!parsed) {
      this.index = prevIndex;
      return null;
    }
    return parsed;
  }

  redo() {
    if (!this.canRedo()) return null;
    const prevIndex = this.index;
    this.index++;
    const parsed = safeParseSnapshot(this.entries[this.index].snapshot);
    if (!parsed) {
      this.index = prevIndex;
      return null;
    }
    return parsed;
  }

  jumpTo(idx) {
    if (idx < 0 || idx >= this.entries.length) return null;
    const prevIndex = this.index;
    const parsed = safeParseSnapshot(this.entries[idx].snapshot);
    if (!parsed) {
      this.index = prevIndex;
      return null;
    }
    this.index = idx;
    return parsed;
  }

  getCurrentMeta() {
    return safeCloneMeta(this.entries[this.index]?.meta);
  }

  getState() {
    return { entries: this.entries, index: this.index };
  }

  // --- Named Restore Points (independent of linear undo/redo stack) ---

  listVersions(docId) {
    const store = safeStorage();
    if (!store) return [];
    try {
      const raw = store.getItem(versionStorageKey(docId));
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  _persistVersions(docId, list) {
    const store = safeStorage();
    if (!store) return false;
    const trimmed = [...(list || [])].slice(0, MAX_NAMED_VERSIONS);
    try {
      store.setItem(versionStorageKey(docId), JSON.stringify(trimmed));
      return true;
    } catch {
      // Drop oldest autosave versions if storage quota is tight
      const shorter = trimmed.slice(0, Math.max(5, Math.floor(trimmed.length / 2)));
      try {
        store.setItem(versionStorageKey(docId), JSON.stringify(shorter));
        return true;
      } catch {
        return false;
      }
    }
  }

  saveVersion(doc, name = '', kind = 'manual') {
    if (!doc) return { ok: false, version: null, versions: [] };
    const docId = doc.id || 'default';
    const serialized = JSON.stringify(doc);
    const current = this.listVersions(docId);

    // Avoid saving duplicate consecutive auto-snapshots
    if (kind === 'auto' && current[0]?.snapshot === serialized) {
      return { ok: false, version: null, versions: current, skipped: true };
    }

    const now = Date.now();
    const defaultName = kind === 'auto'
      ? `Auto-save ${new Date(now).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`
      : `Versão ${current.length + 1}`;
    const version = {
      id: createId('ver'),
      name: String(name || defaultName).trim().slice(0, 64) || defaultName,
      kind, // 'manual' | 'auto'
      timestamp: now,
      snapshot: serialized,
    };
    const next = [version, ...current].slice(0, MAX_NAMED_VERSIONS);
    this._persistVersions(docId, next);
    return { ok: true, version, versions: next };
  }

  restoreVersion(docId, versionId) {
    const found = this.listVersions(docId).find((v) => v.id === versionId);
    if (!found?.snapshot) return null;
    try {
      return { version: found, doc: JSON.parse(found.snapshot) };
    } catch {
      return null;
    }
  }

  renameVersion(docId, versionId, newName) {
    const clean = String(newName || '').trim().slice(0, 64);
    if (!clean) return this.listVersions(docId);
    const next = this.listVersions(docId).map((v) =>
      v.id === versionId ? { ...v, name: clean } : v
    );
    this._persistVersions(docId, next);
    return next;
  }

  deleteVersion(docId, versionId) {
    const next = this.listVersions(docId).filter((v) => v.id !== versionId);
    this._persistVersions(docId, next);
    return next;
  }

  startAutoSnapshot(getDocFn, intervalMinutes = 5, onSaved = null) {
    this.stopAutoSnapshot();
    const ms = Math.max(1, Number(intervalMinutes) || 5) * 60 * 1000;
    this._autoTimer = setInterval(() => {
      try {
        const doc = getDocFn?.();
        if (!doc) return;
        const res = this.saveVersion(doc, '', 'auto');
        if (res.ok && onSaved) onSaved(res.version);
      } catch {
        // Never break session on autosave failure
      }
    }, ms);
  }

  stopAutoSnapshot() {
    if (this._autoTimer) {
      clearInterval(this._autoTimer);
      this._autoTimer = null;
    }
  }
}
