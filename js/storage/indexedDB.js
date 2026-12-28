const DB_NAME = 'illustra_studio_db';
const DB_VERSION = 3;
const STORES = ['projects', 'templates', 'recovery', 'textStyles', 'exportProfiles', 'patterns', 'assets'];

function openDB() {
  return new Promise((resolve, reject) => {
    try {
      if (typeof indexedDB === 'undefined' || !indexedDB || typeof indexedDB.open !== 'function') {
        reject(new Error('IndexedDB indisponível neste WebView.'));
        return;
      }
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        STORES.forEach((store) => {
          if (!db.objectStoreNames.contains(store)) {
            db.createObjectStore(store, { keyPath: 'id' });
          }
        });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('Erro ao abrir IndexedDB'));
      req.onblocked = () => reject(new Error('Abertura do IndexedDB bloqueada por outra aba/instância.'));
    } catch (err) {
      reject(err || new Error('Acesso ao IndexedDB bloqueado neste WebView.'));
    }
  });
}

async function putItem(store, item) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readwrite');
    tx.objectStore(store).put(item);
    tx.oncomplete = () => { db.close(); resolve(); };
    tx.onerror = () => { db.close(); reject(tx.error); };
  });
}

async function getAllItems(store) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readonly');
    const req = tx.objectStore(store).getAll();
    req.onsuccess = () => { db.close(); resolve(req.result); };
    req.onerror = () => { db.close(); reject(req.error); };
  });
}

async function deleteItem(store, id) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readwrite');
    tx.objectStore(store).delete(id);
    tx.oncomplete = () => { db.close(); resolve(); };
    tx.onerror = () => { db.close(); reject(tx.error); };
  });
}

export const studioDB = {
  saveProject: (doc) => putItem('projects', doc),
  getAllProjects: () => getAllItems('projects'),
  deleteProject: (id) => deleteItem('projects', id),
  saveRecovery: (docs, activeDocId) =>
    putItem('recovery', { id: 'autosave_session', docs, activeDocId, updatedAt: Date.now() }),
  getRecovery: async () => {
    const items = await getAllItems('recovery');
    return items.find((i) => i.id === 'autosave_session') || null;
  },
  saveTemplate: (tpl) => putItem('templates', tpl),
  getAllTemplates: () => getAllItems('templates'),
  deleteTemplate: (id) => deleteItem('templates', id),
  saveTextStyle: (style) => putItem('textStyles', style),
  getAllTextStyles: () => getAllItems('textStyles'),
  deleteTextStyle: (id) => deleteItem('textStyles', id),
  saveExportProfile: (profile) => putItem('exportProfiles', profile),
  getAllExportProfiles: () => getAllItems('exportProfiles'),
  deleteExportProfile: (id) => deleteItem('exportProfiles', id),
  savePattern: (pat) => putItem('patterns', pat),
  getAllPatterns: () => getAllItems('patterns'),
  deletePattern: (id) => deleteItem('patterns', id),
  saveAsset: (asset) => putItem('assets', asset),
  getAllAssets: () => getAllItems('assets'),
  deleteAsset: (id) => deleteItem('assets', id),
};
