/**
 * STOQWISE ScanCore — Fast Single-Pass Direct AI Browser Client
 *
 * - Single optimized upload inside a strict 10-second total deadline.
 * - Eliminates redundant client rotation re-decode & second upload (Gemini 3.5 Flash-Lite
 *   handles sideways/rotated waybills accurately on pass 1).
 * - Plain, storekeeper-friendly error messages (no technical details or "timeout after 10s").
 * - Caches recent scan results per company/user in sessionStorage.
 */

import { auth } from '../lib/firebase';
import { apiUrl } from '../utils/api';
import { prepareScanImage, validateScanFile } from './imagePipeline';
import type {
  ScanCoreResult,
  ScanProgressEvent,
  ScanServerResponse,
} from './types';

export const SCAN_OFFLINE_ERROR_MESSAGE =
  'Network error. Please check your connection and try again.';

const SCAN_DEADLINE_ERROR_MESSAGE =
  'Could not finish scanning right now. Please try again or enter the details manually.';

const SESSION_CACHE_KEY = 'stoqwise_scancore_cache_v2';
const SESSION_CACHE_MAX = 25;
const SESSION_CACHE_TTL_MS = 30 * 60 * 1000;
const TOTAL_DEADLINE_MS = 10_000;

interface SessionCacheRecord {
  key: string;
  ts: number;
  result: ScanCoreResult;
}

export function isScanOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

function readSessionCache(key: string): ScanCoreResult | null {
  try {
    const raw = sessionStorage.getItem(SESSION_CACHE_KEY);
    if (!raw) return null;
    const list = JSON.parse(raw) as SessionCacheRecord[];
    if (!Array.isArray(list)) return null;
    const now = Date.now();
    const hit = list.find((r) => r.key === key && now - r.ts < SESSION_CACHE_TTL_MS);
    return hit ? { ...hit.result, cached: true, elapsedMs: 0 } : null;
  } catch {
    return null;
  }
}

function writeSessionCache(key: string, result: ScanCoreResult): void {
  try {
    const raw = sessionStorage.getItem(SESSION_CACHE_KEY);
    const list: SessionCacheRecord[] = raw ? JSON.parse(raw) : [];
    const now = Date.now();
    const next = list
      .filter((r) => r.key !== key && now - r.ts < SESSION_CACHE_TTL_MS)
      .slice(-(SESSION_CACHE_MAX - 1));
    next.push({ key, ts: now, result });
    sessionStorage.setItem(SESSION_CACHE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors
  }
}

async function waitForFirebaseAuthReady(maxMs = 300): Promise<void> {
  if (auth.currentUser || typeof auth.authStateReady !== 'function') return;
  try {
    await Promise.race([
      auth.authStateReady(),
      new Promise<void>((resolve) => setTimeout(resolve, maxMs)),
    ]);
  } catch {
    // Continue with current auth state
  }
}

async function resolveScanAuthHeaders(
  userId: string,
  companyId: string,
  userEmail?: string,
  forceRefresh = false
): Promise<{ headers: Record<string, string>; usedFirebaseToken: boolean }> {
  const cleanUserId = (userId || '').trim();
  const cleanCompanyId = (companyId || '').trim();
  const cleanEmail = (userEmail || '').trim().toLowerCase();
  if (!cleanUserId || !cleanCompanyId) {
    const err: UploadError = new Error('Please sign in again to scan waybills.');
    err.status = 401;
    err.retryable = false;
    throw err;
  }

  const headers: Record<string, string> = {
    'x-user-id': cleanUserId,
    'x-company-id': cleanCompanyId,
  };

  let usedFirebaseToken = false;
  await waitForFirebaseAuthReady();
  const currentUser = auth.currentUser;
  const firebaseEmail = (currentUser?.email || '').trim().toLowerCase();
  const emailMatches = !cleanEmail || (Boolean(firebaseEmail) && firebaseEmail === cleanEmail);

  if (currentUser && emailMatches) {
    try {
      const idToken = await currentUser.getIdToken(forceRefresh);
      if (idToken) {
        headers.Authorization = `Bearer ${idToken}`;
        usedFirebaseToken = true;
      }
    } catch {
      if (forceRefresh) {
        const err: UploadError = new Error('Your session has expired. Please sign in again to scan waybills.');
        err.status = 401;
        err.retryable = false;
        throw err;
      }
    }
  }

  return { headers, usedFirebaseToken };
}

interface UploadError extends Error {
  status?: number;
  retryable?: boolean;
  usedFirebaseToken?: boolean;
}

function mapFriendlyHttpError(status: number, serverMessage?: string): string {
  if (status === 401) {
    return 'Your session has expired. Please sign in again to scan waybills.';
  }
  if (status === 403) {
    return serverMessage || 'Waybill scanning is currently unavailable for your account.';
  }
  if (status === 413) {
    return 'Photo is too large. Please choose a smaller waybill photo.';
  }
  if (status === 429) {
    return 'Scanning service is temporarily busy. Please wait a moment and try again.';
  }
  if (status === 503) {
    return 'Scanning service is temporarily unavailable. Please try again in a moment.';
  }
  if (status === 504) {
    return SCAN_DEADLINE_ERROR_MESSAGE;
  }
  if (status === 400 && serverMessage) {
    return serverMessage;
  }
  return 'Could not read this waybill clearly. Please try again with a clearer photo.';
}

function uploadToScanCore(params: {
  blob: Blob;
  mimeType: string;
  imageCondition: string;
  forceVerify: boolean;
  bypassCache: boolean;
  timeoutMs: number;
  authHeaders: Record<string, string>;
  usedFirebaseToken: boolean;
  signal?: AbortSignal;
  onUploadProgress?: (pct: number) => void;
}): Promise<ScanServerResponse> {
  return new Promise((resolve, reject) => {
    if (isScanOffline()) {
      const err: UploadError = new Error(SCAN_OFFLINE_ERROR_MESSAGE);
      err.status = 0;
      err.retryable = false;
      reject(err);
      return;
    }

    const xhr = new XMLHttpRequest();
    xhr.open('POST', apiUrl('/api/waybill-scan/v2'), true);
    xhr.responseType = 'text';
    xhr.timeout = params.timeoutMs;
    xhr.setRequestHeader('Content-Type', params.mimeType || 'image/jpeg');
    xhr.setRequestHeader('X-Scan-Condition', params.imageCondition);
    if (params.forceVerify) xhr.setRequestHeader('X-Scan-Verify', '1');
    if (params.bypassCache) xhr.setRequestHeader('X-Scan-Bypass-Cache', '1');

    for (const [headerName, headerValue] of Object.entries(params.authHeaders)) {
      if (headerValue) xhr.setRequestHeader(headerName, headerValue);
    }

    const onAbort = () => xhr.abort();
    params.signal?.addEventListener('abort', onAbort, { once: true });

    const cleanup = () => {
      params.signal?.removeEventListener('abort', onAbort);
    };

    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable && ev.total > 0) {
        params.onUploadProgress?.(Math.min(100, Math.round((ev.loaded / ev.total) * 100)));
      }
    };

    xhr.onload = () => {
      cleanup();
      let json: any = null;
      try {
        json = xhr.responseText ? JSON.parse(xhr.responseText) : null;
      } catch {
        json = null;
      }
      if (xhr.status >= 200 && xhr.status < 300 && json?.success === true) {
        resolve(json as ScanServerResponse);
        return;
      }
      const err: UploadError = new Error(mapFriendlyHttpError(xhr.status, json?.error));
      err.status = xhr.status;
      err.retryable = xhr.status === 502 || xhr.status === 503;
      err.usedFirebaseToken = params.usedFirebaseToken;
      reject(err);
    };

    xhr.onerror = () => {
      cleanup();
      const err: UploadError = new Error(SCAN_OFFLINE_ERROR_MESSAGE);
      err.status = 0;
      err.retryable = true;
      reject(err);
    };

    xhr.ontimeout = () => {
      cleanup();
      const err: UploadError = new Error(SCAN_DEADLINE_ERROR_MESSAGE);
      err.status = 504;
      err.retryable = true;
      reject(err);
    };

    xhr.onabort = () => {
      cleanup();
      const err = new Error('Scan cancelled.');
      err.name = 'AbortError';
      reject(err);
    };

    xhr.send(params.blob);
  });
}

export interface RunWaybillScanParams {
  file: File;
  userId: string;
  companyId: string;
  userEmail?: string;
  forceVerify?: boolean;
  bypassCache?: boolean;
  signal?: AbortSignal;
  onProgress?: (event: ScanProgressEvent) => void;
}

export async function runWaybillScan(params: RunWaybillScanParams): Promise<ScanCoreResult> {
  const startedAt = Date.now();
  const emit = (stage: ScanProgressEvent['stage'], message: string, percent: number) => {
    params.onProgress?.({ stage, message, percent });
  };

  if (isScanOffline()) {
    throw new Error(SCAN_OFFLINE_ERROR_MESSAGE);
  }

  if (!params.userId?.trim() || !params.companyId?.trim()) {
    throw new Error('Please sign in again to scan waybills.');
  }

  const check = validateScanFile(params.file);
  if (!check.valid) {
    throw new Error(check.error || 'Please select a valid waybill photo.');
  }

  emit('analyzing', 'Preparing waybill photo…', 12);
  let pendingInitialAuth: Promise<{ headers: Record<string, string>; usedFirebaseToken: boolean }> | null =
    resolveScanAuthHeaders(params.userId, params.companyId, params.userEmail, false);
  pendingInitialAuth.catch(() => {});

  const prepared = await prepareScanImage(params.file, { forceEnhance: false });
  if (params.signal?.aborted) {
    const err = new Error('Scan cancelled.');
    err.name = 'AbortError';
    throw err;
  }

  const cacheKey = `${params.companyId}:${params.userId}:${prepared.sha256}:${params.forceVerify ? 'v' : 's'}`;
  if (!params.bypassCache) {
    const hit = readSessionCache(cacheKey);
    if (hit) {
      emit('done', 'Loaded from recent scan', 100);
      return hit;
    }
  }

  const deadlineAt = startedAt + TOTAL_DEADLINE_MS;
  let totalUploadMs = 0;

  let refreshedToken = false;
  let serverRes: ScanServerResponse;

  while (true) {
    const remainingMs = deadlineAt - Date.now();
    if (remainingMs < 1_000) {
      const err: UploadError = new Error(SCAN_DEADLINE_ERROR_MESSAGE);
      err.status = 504;
      err.retryable = true;
      throw err;
    }
    const effectiveTimeoutMs = Math.min(prepared.timeoutMs, remainingMs);
    let authBundle: { headers: Record<string, string>; usedFirebaseToken: boolean };
    if (!refreshedToken && pendingInitialAuth) {
      authBundle = await pendingInitialAuth;
      pendingInitialAuth = null;
    } else {
      authBundle = await resolveScanAuthHeaders(
        params.userId,
        params.companyId,
        params.userEmail,
        refreshedToken
      );
    }
    const { headers: authHeaders, usedFirebaseToken } = authBundle;
    const reqStart = Date.now();
    try {
      emit('uploading', 'Uploading photo…', 24);
      serverRes = await uploadToScanCore({
        blob: prepared.blob,
        mimeType: prepared.mimeType,
        imageCondition: prepared.imageCondition,
        forceVerify: Boolean(params.forceVerify),
        bypassCache: Boolean(params.bypassCache),
        timeoutMs: effectiveTimeoutMs,
        authHeaders,
        usedFirebaseToken,
        signal: params.signal,
        onUploadProgress: (pct) => {
          emit('uploading', 'Uploading photo…', Math.round(24 + pct * 0.28));
          if (pct >= 100) {
            emit(
              params.forceVerify ? 'verifying' : 'scanning',
              params.forceVerify ? 'Double-checking waybill details…' : 'Reading waybill…',
              54
            );
          }
        },
      });
      const rttMs = Date.now() - reqStart;
      const serverMs = typeof serverRes.serverTotalMs === 'number' ? serverRes.serverTotalMs : (serverRes.aiMs ?? 0);
      totalUploadMs += Math.max(0, rttMs - serverMs);
      break;
    } catch (err: any) {
      if (err?.name === 'AbortError' || isScanOffline()) {
        throw err;
      }
      if (err?.status === 401 && !refreshedToken && usedFirebaseToken && auth.currentUser) {
        refreshedToken = true;
        emit('retrying', 'Preparing scan…', 20);
        continue;
      }
      throw err;
    }
  }

  const finalResult: ScanCoreResult = {
    success: true,
    model: serverRes.model,
    verified: serverRes.verified,
    passesCompleted: serverRes.passesCompleted,
    confidence: serverRes.confidence,
    preservedOriginal: prepared.preservedOriginal,
    autoEnhanced: prepared.autoEnhanced,
    autoCropped: prepared.autoCropped,
    perspectiveCorrected: false,
    imageCondition: prepared.imageCondition,
    extracted: serverRes.extracted,
    populatedCount: serverRes.populatedCount,
    uncertainFields: serverRes.uncertainFields,
    warnings: serverRes.warnings,
    contaminationRepaired: serverRes.contaminationRepaired,
    elapsedMs: Date.now() - startedAt,
    cached: serverRes.cached,
    uploadMs: totalUploadMs,
    validationMs: serverRes.validationMs,
    serverTotalMs: serverRes.serverTotalMs,
    serverAiMs: serverRes.aiMs,
  };

  if (finalResult.populatedCount > 0) {
    writeSessionCache(cacheKey, finalResult);
  }
  emit('done', 'Scan complete', 100);
  return finalResult;
}
