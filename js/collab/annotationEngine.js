import { createId } from '../core/id.js';

const STORAGE_PREFIX = 'vecstudio_annotations_v1_';

export const ANNOTATION_COLORS = ['#38BDF8', '#F59E0B', '#EC4899', '#10B981', '#A78BFA'];

function safeStorage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

function keyFor(docId) {
  return `${STORAGE_PREFIX}${docId || 'default'}`;
}

/**
 * Loads collaborative canvas annotations (notes/pins) for a document.
 * Completely separate from XML `<!-- -->` comments and NEVER exported into final SVG.
 */
export function loadAnnotations(docId) {
  const store = safeStorage();
  if (!store) return [];
  try {
    const raw = store.getItem(keyFor(docId));
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveAnnotations(docId, notes) {
  const store = safeStorage();
  if (!store) return;
  try {
    store.setItem(keyFor(docId), JSON.stringify(notes || []));
  } catch {
    // Ignore storage quota issues safely
  }
}

export function createAnnotation(docId, {
  x = 0,
  y = 0,
  objectId = null,
  text = '',
  author = 'Você',
  color = '#38BDF8',
} = {}) {
  const cleanText = String(text || '').trim();
  if (!cleanText) return { ok: false, notes: loadAnnotations(docId), note: null };
  const note = {
    id: createId('note'),
    x: Number(x) || 0,
    y: Number(y) || 0,
    objectId: objectId || null,
    text: cleanText,
    author: String(author || 'Você').trim() || 'Você',
    color: ANNOTATION_COLORS.includes(color) ? color : '#38BDF8',
    resolved: false,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
  const next = [...loadAnnotations(docId), note];
  saveAnnotations(docId, next);
  return { ok: true, notes: next, note };
}

export function updateAnnotation(docId, noteId, patch = {}) {
  const next = loadAnnotations(docId).map((n) =>
    n.id === noteId ? { ...n, ...patch, updatedAt: Date.now() } : n
  );
  saveAnnotations(docId, next);
  return next;
}

export function toggleAnnotationResolved(docId, noteId) {
  const list = loadAnnotations(docId);
  const next = list.map((n) =>
    n.id === noteId ? { ...n, resolved: !n.resolved, updatedAt: Date.now() } : n
  );
  saveAnnotations(docId, next);
  return next;
}

export function deleteAnnotation(docId, noteId) {
  const next = loadAnnotations(docId).filter((n) => n.id !== noteId);
  saveAnnotations(docId, next);
  return next;
}

/**
 * Resolves the live canvas world coordinate of an annotation pin,
 * following its attached object if one was linked and still exists.
 */
export function resolveAnnotationPosition(doc, note) {
  if (!note) return { x: 0, y: 0 };
  if (note.objectId && doc?.objects?.[note.objectId]?.transform) {
    const tr = doc.objects[note.objectId].transform;
    return {
      x: (tr.x || 0) + (tr.width || 0),
      y: tr.y || 0,
    };
  }
  return { x: note.x || 0, y: note.y || 0 };
}
