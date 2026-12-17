/**
 * storage.js
 * Persistencia local de feeds GTFS e rascunhos de recuperacao usando IndexedDB
 */

const FeedStorage = (() => {
  const DB_NAME = 'GTFSStudioDB';
  const DB_VERSION = 2;
  const STORE_NAME = 'feeds';
  const DRAFTS_STORE = 'drafts';

  function openDB() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(DRAFTS_STORE)) {
          db.createObjectStore(DRAFTS_STORE, { keyPath: 'feedId' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function getAllFeeds() {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => {
        const list = req.result || [];
        list.sort((a, b) => new Date(b.updatedAt || 0) - new Date(a.updatedAt || 0));
        resolve(list);
      };
      req.onerror = () => reject(req.error);
    });
  }

  async function getFeed(id) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(id);
      req.onsuccess = () => {
        const f = req.result || null;
        if (f && !Array.isArray(f.calendar_dates)) {
          f.calendar_dates = [];
        }
        resolve(f);
      };
      req.onerror = () => reject(req.error);
    });
  }

  async function saveFeed(feed) {
    feed.updatedAt = new Date().toISOString();
    if (!Array.isArray(feed.calendar_dates)) {
      feed.calendar_dates = [];
    }
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(feed);
      tx.oncomplete = () => resolve(feed);
      tx.onerror = () => reject(tx.error);
    });
  }

  async function deleteFeed(id) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const stores = db.objectStoreNames.contains(DRAFTS_STORE)
        ? [STORE_NAME, DRAFTS_STORE]
        : [STORE_NAME];
      const tx = db.transaction(stores, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      if (db.objectStoreNames.contains(DRAFTS_STORE)) {
        tx.objectStore(DRAFTS_STORE).delete(id);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async function saveDraft(feedId, feedData) {
    if (!feedId || !feedData) return null;
    const record = {
      feedId,
      savedAt: new Date().toISOString(),
      feed: JSON.parse(JSON.stringify(feedData))
    };
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(DRAFTS_STORE, 'readwrite');
      tx.objectStore(DRAFTS_STORE).put(record);
      tx.oncomplete = () => resolve(record);
      tx.onerror = () => reject(tx.error);
    });
  }

  async function getDraft(feedId) {
    if (!feedId) return null;
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(DRAFTS_STORE, 'readonly');
      const req = tx.objectStore(DRAFTS_STORE).get(feedId);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  }

  async function deleteDraft(feedId) {
    if (!feedId) return;
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(DRAFTS_STORE, 'readwrite');
      tx.objectStore(DRAFTS_STORE).delete(feedId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  return {
    getAllFeeds,
    getFeed,
    saveFeed,
    deleteFeed,
    saveDraft,
    getDraft,
    deleteDraft
  };
})();
