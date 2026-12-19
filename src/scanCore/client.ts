/**
 * STOQWISE ScanCore — Online-Only Browser Client Runner
 *
 * - Strictly online-only: refuses to pretend success or fall back to offline OCR.
 * - Uses original-first `prepareScanImage()` (zero unnecessary compression).
 * - Posts raw bytes via XMLHttpRequest for real upload progress tracking and
 *   automatically routes through `apiUrl()` for live custom-domain deployments.
 * - Re-scans once upright if the server detects a 90/180/270 degree sideways slip.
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
  'Internet connection required to scan waybills. Reconnect to the internet and tap Retry, or fill the fields manually.';

const SESSION_CACHE_KEY = 'stoqwise_scancore_cache_v1';
const SESSION_CACHE_MAX = 25;
const SESSION_CACHE_TTL_MS = 30 * 60 * 1000;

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

async function waitForFirebaseAuthReady(maxMs = 800): Promise<void> {
  if (typeof auth.authStateReady !== 'function') return;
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
    const err: UploadError = new Error('Authentication required. Please log in.');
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

function uploadToScanCore(params: {
  blob: Blob;
  mimeType: string;
  imageCondition: string;
  forceVerify: boolean;
  isRotatedPass: boolean;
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
    const endpoint = apiUrl('/api/waybill-scan/v2');
    xhr.open('POST', endpoint, true);
    xhr.responseType = 'text';
    xhr.timeout = params.timeoutMs;
    xhr.setRequestHeader('Content-Type', params.mimeType || 'image/jpeg');
    xhr.setRequestHeader('X-Scan-Condition', params.imageCondition);
    if (params.forceVerify) xhr.setRequestHeader('X-Scan-Verify', '1');
    if (params.isRotatedPass) xhr.setRequestHeader('X-Scan-Pass', 'rotated');
    if (params.bypassCache) xhr.setRequestHeader('X-Scan-Bypass-Cache', '1');

    for (const [headerName, headerValue] of Object.entries(params.authHeaders)) {
      if (headerValue) {
        xhr.setRequestHeader(headerName, headerValue);
      }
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
      const err: UploadError = new Error(
        json?.error ||
          (xhr.status === 401
            ? 'Your session has expired. Please sign in again to scan waybills.'
            : xhr.status === 429
              ? 'AI scanning service is temporarily busy. Please wait a few seconds and retry.'
              : 'Unable to scan this waybill right now. Please try again.')
      );
      err.status = xhr.status;
      err.retryable = xhr.status === 502 || xhr.status === 503;
      err.usedFirebaseToken = params.usedFirebaseToken;
      reject(err);
    };

    xhr.onerror = () => {
      cleanup();
      const err: UploadError = new Error(
        isScanOffline()
          ? SCAN_OFFLINE_ERROR_MESSAGE
          : 'Network error while uploading the waybill. Check your internet connection and retry.'
      );
      err.status = 0;
      err.retryable = !isScanOffline();
      reject(err);
    };

    xhr.ontimeout = () => {
      cleanup();
      const err: UploadError = new Error('Waybill scan timed out. Please check your internet connection and retry.');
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
    throw new Error('Authentication required. Please log in.');
  }

  const check = validateScanFile(params.file);
  if (!check.valid) {
    throw new Error(check.error || 'Invalid image file.');
  }

  emit('analyzing', 'Checking image clarity & preserving original quality…', 10);
  // Kick off auth header resolution in parallel with image analysis & hashing
  let pendingInitialAuth: Promise<{ headers: Record<string, string>; usedFirebaseToken: boolean }> | null =
    resolveScanAuthHeaders(params.userId, params.companyId, params.userEmail, false);
  pendingInitialAuth.catch(() => {
    // Handled when consumed in executeUpload if not returned from cache
  });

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

  let totalUploadMs = 0;

  const executeUpload = async (
    blob: Blob,
    mimeType: string,
    imageCondition: string,
    isRotatedPass: boolean,
    timeoutMs: number
  ): Promise<ScanServerResponse> => {
    let attempt = 0;
    let refreshedToken = false;
    while (true) {
      attempt++;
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
        const res = await uploadToScanCore({
          blob,
          mimeType,
          imageCondition,
          forceVerify: Boolean(params.forceVerify),
          isRotatedPass,
          bypassCache: Boolean(params.bypassCache),
          timeoutMs,
          authHeaders,
          usedFirebaseToken,
          signal: params.signal,
          onUploadProgress: (pct) => {
            const scaled = Math.round(18 + pct * 0.27);
            emit('uploading', 'Uploading waybill securely…', scaled);
            if (pct >= 100) {
              emit(
                params.forceVerify ? 'verifying' : 'scanning',
                params.forceVerify
                  ? 'Running 2-pass AI & OCR verification…'
                  : 'Reading waybill with AI & OCR…',
                48
              );
            }
          },
        });
        const rttMs = Date.now() - reqStart;
        const serverMs = typeof res.serverTotalMs === 'number' ? res.serverTotalMs : (res.aiMs ?? 0);
        totalUploadMs += Math.max(0, rttMs - serverMs);
        return res;
      } catch (err: any) {
        if (err?.name === 'AbortError' || isScanOffline()) {
          throw err;
        }
        // If Firebase ID token expired mid-session, force-refresh once and retry seamlessly
        if (err?.status === 401 && !refreshedToken && usedFirebaseToken && auth.currentUser) {
          refreshedToken = true;
          emit('retrying', 'Refreshing authentication session…', 30);
          continue;
        }
        if (!err?.retryable || attempt >= 2) {
          throw err;
        }
        emit('retrying', 'Reconnecting to scanning service…', 35);
        await new Promise((r) => setTimeout(r, 700));
      }
    }
  };

  emit('uploading', 'Uploading waybill securely…', 18);
  let serverRes = await executeUpload(
    prepared.blob,
    prepared.mimeType,
    prepared.imageCondition,
    false,
    prepared.timeoutMs
  );

  let rotatedDegrees = 0;
  let finalPrepared = prepared;

  // Automatic upright rotation pass if the AI detects a sideways or upside-down waybill
  if (serverRes.suggestedRotationCW && !params.signal?.aborted) {
    rotatedDegrees = serverRes.suggestedRotationCW;
    emit('rotating', 'Straightening rotated waybill & re-reading…', 65);
    const rotated = await prepareScanImage(params.file, { extraRotationCW: serverRes.suggestedRotationCW });
    if (!params.signal?.aborted) {
      try {
        const rotatedRes = await executeUpload(
          rotated.blob,
          rotated.mimeType,
          rotated.imageCondition,
          true,
          rotated.timeoutMs
        );
        if (rotatedRes.populatedCount >= serverRes.populatedCount) {
          serverRes = rotatedRes;
          finalPrepared = rotated;
        }
      } catch {
        // Keep initial reading if rotation re-upload fails
      }
    }
  }

  const finalResult: ScanCoreResult = {
    success: true,
    model: serverRes.model,
    verified: serverRes.verified,
    ocrUsed: serverRes.ocrUsed,
    ocrConfidence: serverRes.ocrConfidence,
    passesCompleted: serverRes.passesCompleted,
    confidence: serverRes.confidence,
    preservedOriginal: finalPrepared.preservedOriginal,
    autoEnhanced: finalPrepared.autoEnhanced,
    autoCropped: finalPrepared.autoCropped,
    perspectiveCorrected: finalPrepared.perspectiveCorrected,
    deskewDegrees: finalPrepared.deskewDegrees || undefined,
    rotatedDegrees: rotatedDegrees || undefined,
    suggestedRotationCW: serverRes.suggestedRotationCW,
    imageCondition: finalPrepared.imageCondition,
    extracted: serverRes.extracted,
    populatedCount: serverRes.populatedCount,
    uncertainFields: serverRes.uncertainFields,
    warnings: serverRes.warnings,
    conflictsCount: serverRes.conflictsCount,
    contaminationRepaired: serverRes.contaminationRepaired,
    elapsedMs: Date.now() - startedAt,
    cached: serverRes.cached,
    uploadMs: totalUploadMs,
    validationMs: serverRes.validationMs,
    serverTotalMs: serverRes.serverTotalMs,
    serverAiMs: serverRes.aiMs,
    serverOcrMs: serverRes.ocrMs,
  };

  if (finalResult.populatedCount > 0) {
    writeSessionCache(cacheKey, finalResult);
  }
  emit('done', 'Extraction complete', 100);
  return finalResult;
}
