/**
 * storage.js — Persistência local de feeds GTFS usando IndexedDB
 * Suporta dezenas/centenas de MB no navegador sem limite de 5 MB do localStorage.
 */

const FeedStorage = (() => {
  const DB_NAME = 'GTFSStudioDB';
  const DB_VERSION = 1;
  const STORE_NAME = 'feeds';

  function openDB() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'id' });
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
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  }

  async function saveFeed(feed) {
    feed.updatedAt = new Date().toISOString();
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
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async function fetchDefaultFeedJson() {
    const resp = await fetch('data/default_feed.json');
    if (!resp.ok) {
      throw new Error('Não foi possível carregar data/default_feed.json. Verifique se está rodando via servidor HTTP (ex: localhost:8000 ou GitHub Pages).');
    }
    return await resp.json();
  }

  async function ensureDefaultFeedLoaded(forceRestore = false) {
    const existing = await getAllFeeds();
    if (!forceRestore && existing.length > 0) {
      return existing;
    }
    try {
      const defFeed = await fetchDefaultFeedJson();
      defFeed.updatedAt = new Date().toISOString();
      await saveFeed(defFeed);
      return await getAllFeeds();
    } catch (err) {
      console.warn(err.message);
      return existing;
    }
  }

  return {
    getAllFeeds,
    getFeed,
    saveFeed,
    deleteFeed,
    ensureDefaultFeedLoaded,
    fetchDefaultFeedJson
  };
})();
