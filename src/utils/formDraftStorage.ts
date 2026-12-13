/**
 * Resilient draft persistence for STOQWISE parcel registration forms.
 * - Text/scalar fields are stored synchronously in sessionStorage so they survive
 *   mobile browser backgrounding, WebView activity recreation, or camera handoff.
 * - Compressed image data URLs are stored in IndexedDB (with sessionStorage fallback)
 *   so large photos never hit the ~5MB sessionStorage quota or drop text fields.
 */

const DB_NAME = 'stoqwise_form_drafts_db';
const DB_VERSION = 1;
const STORE_NAME = 'draft_media';

export const CONSIGNMENT_MODAL_OPEN_KEY = 'stoqwise_register_modal_open_v1';
export const CONSIGNMENT_DRAFT_FIELDS_KEY = 'stoqwise_consignment_draft_fields_v1';
export const CONSIGNMENT_DRAFT_MEDIA_KEY = 'consignment_modal_media';

export const PORTAL_MODAL_OPEN_KEY = 'stoqwise_portal_modal_open_v1';
export const PORTAL_DRAFT_FIELDS_KEY = 'stoqwise_portal_draft_fields_v1';
export const PORTAL_DRAFT_MEDIA_KEY = 'customer_portal_media';

function openMediaDb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const request = window.indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export function readSessionJson<T>(key: string): T | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export function writeSessionJson(key: string, value: unknown): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota / private mode failures gracefully
  }
}

export function removeSessionKey(key: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.removeItem(key);
  } catch {
    // Ignore
  }
}

export async function saveDraftMedia<T>(mediaKey: string, payload: T): Promise<void> {
  if (typeof window === 'undefined') return;
  const fallbackKey = `stoqwise_media_fallback_${mediaKey}`;
  const db = await openMediaDb();
  if (db) {
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).put(payload, mediaKey);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      removeSessionKey(fallbackKey);
      return;
    } catch {
      // Fall through to sessionStorage fallback
    } finally {
      db.close();
    }
  }
  writeSessionJson(fallbackKey, payload);
}

export async function loadDraftMedia<T>(mediaKey: string): Promise<T | null> {
  if (typeof window === 'undefined') return null;
  const fallbackKey = `stoqwise_media_fallback_${mediaKey}`;
  const db = await openMediaDb();
  if (db) {
    try {
      const result = await new Promise<T | null>((resolve) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).get(mediaKey);
        req.onsuccess = () => resolve((req.result as T) ?? null);
        req.onerror = () => resolve(null);
      });
      if (result !== null) return result;
    } catch {
      // Fall through to sessionStorage fallback
    } finally {
      db.close();
    }
  }
  return readSessionJson<T>(fallbackKey);
}

export async function clearDraftMedia(mediaKey: string): Promise<void> {
  if (typeof window === 'undefined') return;
  const fallbackKey = `stoqwise_media_fallback_${mediaKey}`;
  removeSessionKey(fallbackKey);
  const db = await openMediaDb();
  if (db) {
    try {
      await new Promise<void>((resolve) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).delete(mediaKey);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
    } catch {
      // Ignore
    } finally {
      db.close();
    }
  }
}

export function setNativeSwipeRefreshLocked(locked: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    const bridge = (window as unknown as {
      StoqwiseAndroidUi?: { setSwipeRefreshLocked?: (isLocked: boolean) => void };
    }).StoqwiseAndroidUi;
    bridge?.setSwipeRefreshLocked?.(locked);
  } catch {
    // Ignore when running outside Android WebView
  }
}

export function hasActiveFormDrafts(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return Boolean(
      document.querySelector('[role="dialog"]') ||
        window.sessionStorage.getItem(CONSIGNMENT_MODAL_OPEN_KEY) === '1' ||
        window.sessionStorage.getItem(CONSIGNMENT_DRAFT_FIELDS_KEY) ||
        window.sessionStorage.getItem(PORTAL_MODAL_OPEN_KEY) === '1' ||
        window.sessionStorage.getItem(PORTAL_DRAFT_FIELDS_KEY)
    );
  } catch {
    return false;
  }
}
