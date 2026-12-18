import { createId } from '../core/id.js';

export class HistoryManager {
  constructor() {
    this.entries = [];
    this.index = -1;
    this.maxEntries = 80;
  }

  reset(initialDoc, label = 'Documento aberto', meta = null) {
    this.entries = [
      {
        id: createId('hist'),
        label,
        timestamp: Date.now(),
        snapshot: JSON.stringify(initialDoc),
        meta: meta ? JSON.parse(JSON.stringify(meta)) : null,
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
      meta: meta ? JSON.parse(JSON.stringify(meta)) : null,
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
    this.index--;
    return JSON.parse(this.entries[this.index].snapshot);
  }

  redo() {
    if (!this.canRedo()) return null;
    this.index++;
    return JSON.parse(this.entries[this.index].snapshot);
  }

  jumpTo(idx) {
    if (idx < 0 || idx >= this.entries.length) return null;
    this.index = idx;
    return JSON.parse(this.entries[this.index].snapshot);
  }

  getCurrentMeta() {
    return this.entries[this.index]?.meta ? JSON.parse(JSON.stringify(this.entries[this.index].meta)) : null;
  }

  getState() {
    return { entries: this.entries, index: this.index };
  }
}
