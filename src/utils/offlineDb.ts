import { Consignment, SyncOperation } from '../types';

const DB_NAME = 'stoqwise_offline_db_v1';
const DB_VERSION = 1;
const STORE_CONSIGNMENTS = 'consignments';
const STORE_QUEUE = 'offlineOps';
const STORE_META = 'meta';

const LEGACY_KEYS = {
  queue: 'stoqwise_offline_ops',
  consignments: 'stoqwise_cache_consignments',
  branches: 'stoqwise_cache_branches',
  drivers: 'stoqwise_cache_drivers',
  vehicles: 'stoqwise_cache_vehicles',
};

let dbPromise: Promise<IDBDatabase | null> | null = null;
const memoryConsignments = new Map<string, Consignment>();
let memoryQueue: SyncOperation[] = [];
const memoryMeta = new Map<string, unknown>();

function openDatabase(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) {
    return Promise.resolve(null);
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve) => {
    try {
      const req = window.indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_CONSIGNMENTS)) {
          db.createObjectStore(STORE_CONSIGNMENTS, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(STORE_QUEUE)) {
          db.createObjectStore(STORE_QUEUE, { keyPath: 'clientOpId' });
        }
        if (!db.objectStoreNames.contains(STORE_META)) {
          db.createObjectStore(STORE_META, { keyPath: 'key' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });

  return dbPromise;
}

async function runTx<T>(
  storeName: string,
  mode: IDBTransactionMode,
  fn: (store: IDBObjectStore) => IDBRequest<T>
): Promise<T | null> {
  const db = await openDatabase();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(storeName, mode);
      const store = tx.objectStore(storeName);
      const req = fn(store);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

let migrationCompleted = false;

export async function migrateLegacyLocalStorageOnce(): Promise<void> {
  if (migrationCompleted || typeof window === 'undefined') return;
  migrationCompleted = true;

  try {
    const alreadyMigrated = await getMetaDataset<boolean>('legacyMigrated');
    if (alreadyMigrated) return;

    const rawQ = window.localStorage.getItem(LEGACY_KEYS.queue);
    if (rawQ) {
      const parsedQ = JSON.parse(rawQ);
      if (Array.isArray(parsedQ) && parsedQ.length > 0) {
        await setOfflineQueue(parsedQ);
      }
      window.localStorage.removeItem(LEGACY_KEYS.queue);
    }

    const rawC = window.localStorage.getItem(LEGACY_KEYS.consignments);
    if (rawC) {
      const parsedC = JSON.parse(rawC);
      if (Array.isArray(parsedC) && parsedC.length > 0) {
        await setCachedConsignments(parsedC);
      }
      window.localStorage.removeItem(LEGACY_KEYS.consignments);
    }

    for (const [metaKey, lsKey] of [
      ['branches', LEGACY_KEYS.branches],
      ['drivers', LEGACY_KEYS.drivers],
      ['vehicles', LEGACY_KEYS.vehicles],
    ] as const) {
      const rawVal = window.localStorage.getItem(lsKey);
      if (rawVal) {
        const parsed = JSON.parse(rawVal);
        await setMetaDataset(metaKey, parsed);
        window.localStorage.removeItem(lsKey);
      }
    }

    await setMetaDataset('legacyMigrated', true);
  } catch {
    // Best-effort migration
  }
}

export async function getCachedConsignments(): Promise<Consignment[]> {
  await migrateLegacyLocalStorageOnce();
  const db = await openDatabase();
  if (!db) {
    return Array.from(memoryConsignments.values()).sort((a, b) =>
      (b.createdAt || b.receivedAt || '').localeCompare(a.createdAt || a.receivedAt || '')
    );
  }
  const items = await runTx<Consignment[]>(STORE_CONSIGNMENTS, 'readonly', (store) => store.getAll());
  if (!Array.isArray(items)) return [];
  return items.sort((a, b) =>
    (b.createdAt || b.receivedAt || '').localeCompare(a.createdAt || a.receivedAt || '')
  );
}

export async function setCachedConsignments(items: Consignment[]): Promise<void> {
  memoryConsignments.clear();
  for (const item of items) {
    if (item?.id) memoryConsignments.set(item.id, item);
  }
  const db = await openDatabase();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_CONSIGNMENTS, 'readwrite');
      const store = tx.objectStore(STORE_CONSIGNMENTS);
      store.clear();
      for (const item of items) {
        if (item?.id) store.put(item);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function upsertCachedConsignment(item: Consignment): Promise<void> {
  if (!item?.id) return;
  memoryConsignments.set(item.id, item);
  await runTx(STORE_CONSIGNMENTS, 'readwrite', (store) => store.put(item));
}

export async function deleteCachedConsignment(id: string): Promise<void> {
  memoryConsignments.delete(id);
  await runTx(STORE_CONSIGNMENTS, 'readwrite', (store) => store.delete(id));
}

export async function getOfflineQueue(): Promise<SyncOperation[]> {
  await migrateLegacyLocalStorageOnce();
  const db = await openDatabase();
  if (!db) return [...memoryQueue];
  const ops = await runTx<SyncOperation[]>(STORE_QUEUE, 'readonly', (store) => store.getAll());
  if (!Array.isArray(ops)) return [];
  return ops.sort((a, b) => (a.timestamp || '').localeCompare(b.timestamp || ''));
}

export async function setOfflineQueue(queue: SyncOperation[]): Promise<void> {
  memoryQueue = [...queue];
  const db = await openDatabase();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_QUEUE, 'readwrite');
      const store = tx.objectStore(STORE_QUEUE);
      store.clear();
      for (const op of queue) {
        if (op?.clientOpId) store.put(op);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function getMetaDataset<T>(key: string): Promise<T | null> {
  const db = await openDatabase();
  if (!db) {
    return (memoryMeta.get(key) as T) ?? null;
  }
  const res = await runTx<{ key: string; value: T } | undefined>(STORE_META, 'readonly', (store) =>
    store.get(key)
  );
  return res ? res.value : null;
}

export async function setMetaDataset<T>(key: string, value: T): Promise<void> {
  memoryMeta.set(key, value);
  await runTx(STORE_META, 'readwrite', (store) => store.put({ key, value }));
}
