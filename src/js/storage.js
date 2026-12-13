export const DEFAULT_SETTINGS = Object.freeze({
  candleCounts: { '1d': 1000, '4h': 2000, '1h': 5000, '15m': 10000, '5m': 20000 },
  defaultChartTf: '5m',
  slOffsetPct: 0,
  asiaStart: '20:00',
  asiaEnd: '00:00',
  autoRefresh: true,
  historyLimit: 40,
  updatedAt: null
});

const SETTINGS_KEY = 'prime-ai-pro.settings.v1';
const HISTORY_KEY = 'prime-ai-pro.history.v1';

function parseJSON(value, fallback) {
  try { return value ? JSON.parse(value) : fallback; } catch { return fallback; }
}

export function loadSettings() {
  const saved = parseJSON(localStorage.getItem(SETTINGS_KEY), {});
  return {
    ...DEFAULT_SETTINGS,
    ...saved,
    candleCounts: { ...DEFAULT_SETTINGS.candleCounts, ...(saved.candleCounts || {}) }
  };
}

export function saveSettings(settings) {
  const normalized = {
    ...DEFAULT_SETTINGS,
    ...settings,
    candleCounts: { ...DEFAULT_SETTINGS.candleCounts, ...(settings.candleCounts || {}) },
    updatedAt: new Date().toISOString()
  };
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(normalized));
  return normalized;
}

export function resetSettings() {
  localStorage.removeItem(SETTINGS_KEY);
  return loadSettings();
}

export function getHistory() {
  const list = parseJSON(localStorage.getItem(HISTORY_KEY), []);
  return Array.isArray(list) ? list : [];
}

export function saveAnalysis(record, limit = 40) {
  const current = getHistory().filter(item => item && item.id !== record.id);
  current.unshift(record);
  const trimmed = current.slice(0, Math.max(1, limit));
  localStorage.setItem(HISTORY_KEY, JSON.stringify(trimmed));
  return trimmed;
}

export function removeAnalysis(id) {
  const next = getHistory().filter(item => item.id !== id);
  localStorage.setItem(HISTORY_KEY, JSON.stringify(next));
  return next;
}

export function clearHistory() {
  localStorage.removeItem(HISTORY_KEY);
  return [];
}

const DB_NAME = 'prime-ai-pro-local';
const DB_VERSION = 1;
let dbPromise;

function openDB() {
  if (!('indexedDB' in window)) return Promise.resolve(null);
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('chartSnapshots')) db.createObjectStore('chartSnapshots', { keyPath: 'id' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Não foi possível abrir o IndexedDB.'));
  });
  return dbPromise;
}

export async function saveChartSnapshot(id, timeframe, candles) {
  try {
    const db = await openDB();
    if (!db) return false;
    await new Promise((resolve, reject) => {
      const tx = db.transaction('chartSnapshots', 'readwrite');
      tx.objectStore('chartSnapshots').put({ id: `${id}:${timeframe}`, analysisId: id, timeframe, candles, savedAt: Date.now() });
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error('Transação do IndexedDB cancelada.'));
    });
    return true;
  } catch (error) {
    console.warn('Snapshot de gráfico não foi salvo:', error);
    return false;
  }
}

export async function getChartSnapshot(id, timeframe) {
  try {
    const db = await openDB();
    if (!db) return null;
    return await new Promise((resolve, reject) => {
      const request = db.transaction('chartSnapshots', 'readonly').objectStore('chartSnapshots').get(`${id}:${timeframe}`);
      request.onsuccess = () => resolve(request.result?.candles || null);
      request.onerror = () => reject(request.error);
    });
  } catch { return null; }
}


export async function deleteChartSnapshots(analysisId) {
  try {
    const db = await openDB();
    if (!db) return false;
    await new Promise((resolve, reject) => {
      const tx = db.transaction('chartSnapshots', 'readwrite');
      const store = tx.objectStore('chartSnapshots');
      const request = store.openCursor();
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) return;
        if (cursor.value?.analysisId === analysisId) cursor.delete();
        cursor.continue();
      };
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error('Transação do IndexedDB cancelada.'));
    });
    return true;
  } catch { return false; }
}

export async function clearChartSnapshots() {
  try {
    const db = await openDB();
    if (!db) return false;
    await new Promise((resolve, reject) => {
      const tx = db.transaction('chartSnapshots', 'readwrite');
      tx.objectStore('chartSnapshots').clear();
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error('Transação do IndexedDB cancelada.'));
    });
    return true;
  } catch { return false; }
}
