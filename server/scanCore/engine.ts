/**
 * STOQWISE ScanCore — Fast Single-Pass Direct AI Extraction Orchestrator
 *
 * - Normal scans run strictly ONE high-resolution Gemini 3.5 Flash-Lite call
 *   (no wasteful automatic 2nd AI call inside the 10-second budget).
 * - Optional 2nd verification call runs ONLY when the storekeeper explicitly
 *   requests Verify Scan (`forceVerify: true`) AND >= 3.5s remains in budget.
 * - Magic-byte MIME validation, SHA-256 LRU cache (20 min, 200 entries),
 *   and concurrent in-flight request deduplication.
 * - Zero technical error leakage to storekeepers.
 */

import crypto from 'crypto';
import {
  classifyRawExtraction,
  parseNgPhone,
  type ClassificationResult,
} from '../../src/scanCore/fieldClassifier.ts';
import {
  countFilledScanFields,
  type ScanCompanyContext,
  type ScanConfidence,
  type ScanImageCondition,
  type ScanServerResponse,
  type ScanWaybillFields,
} from '../../src/scanCore/types.ts';
import {
  buildPrimaryPrompt,
  buildVerificationPrompt,
  callGeminiFlashLite,
  getScanGeminiClient,
  SCANCORE_MODEL,
} from './geminiClient.ts';

export const MAX_SCANCORE_BYTES = 15 * 1024 * 1024;
const CACHE_TTL_MS = 20 * 60 * 1000;
const CACHE_MAX_ENTRIES = 200;
const TOTAL_SCAN_BUDGET_MS = 10_000;
const MIN_VERIFY_REMAINING_MS = 3_500;

interface CacheEntry {
  expiresAt: number;
  payload: ScanServerResponse;
}

const cache = new Map<string, CacheEntry>();
const inFlight = new Map<string, Promise<ScanEngineOutcome>>();

export type ScanEngineOutcome =
  | { ok: true; payload: ScanServerResponse }
  | { ok: false; status: number; error: string };

export interface ScanEngineRequest {
  companyId: string;
  imageBuffer: Buffer;
  headerMimeType?: string;
  imageCondition?: ScanImageCondition;
  isRotatedPass?: boolean;
  forceVerify?: boolean;
  bypassCache?: boolean;
  companyContext?: ScanCompanyContext;
}

export function prewarmScanCore(): void {
  getScanGeminiClient();
}

export function detectImageMimeFromBytes(buf: Buffer, fallback?: string): string | null {
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') {
    return 'image/webp';
  }
  if (buf.subarray(4, 8).toString('ascii') === 'ftyp') {
    const brand = buf.subarray(8, 12).toString('ascii').toLowerCase();
    if (brand.startsWith('hei') || brand.startsWith('mif') || brand.startsWith('msf')) return 'image/heic';
    if (brand.startsWith('avi')) return 'image/avif';
  }
  const clean = (fallback || '').toLowerCase().split(';')[0].trim();
  if (clean === 'image/jpeg' || clean === 'image/jpg') return 'image/jpeg';
  if (clean === 'image/png' || clean === 'image/webp' || clean === 'image/heic' || clean === 'image/heif') return clean;
  return null;
}

function getCache(key: string): ScanServerResponse | null {
  const hit = cache.get(key);
  if (!hit) return null;
  if (Date.now() >= hit.expiresAt) {
    cache.delete(key);
    return null;
  }
  cache.delete(key);
  cache.set(key, hit);
  return { ...hit.payload, cached: true };
}

function setCache(key: string, payload: ScanServerResponse): void {
  if (cache.size >= CACHE_MAX_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest) cache.delete(oldest);
  }
  cache.set(key, { expiresAt: Date.now() + CACHE_TTL_MS, payload });
}

function reconcilePhone(
  key: 'senderPhone' | 'receiverPhone' | 'driverPhone',
  primary: string,
  verified: string,
  uncertain: Set<string>,
  warnings: string[],
  label: string
): string {
  const p = primary.trim();
  const v = verified.trim();
  if (!p) return v;
  if (!v || p === v) return p;

  const pInfo = parseNgPhone(p);
  const vInfo = parseNgPhone(v);

  if (vInfo.isValid && !pInfo.isValid) return v;
  if (pInfo.isValid && !vInfo.isValid) return p;

  uncertain.add(key);
  warnings.push(`${label} differed on re-check — please verify digits.`);
  return v;
}

function reconcileFields(
  primary: ClassificationResult,
  verified: ClassificationResult
): {
  fields: ScanWaybillFields;
  uncertainFields: string[];
  warnings: string[];
  contaminationRepaired: boolean;
} {
  const p = primary.fields;
  const v = verified.fields;
  const uncertain = new Set<string>([...verified.uncertainFields]);
  const warnings = [...verified.warnings];

  const pickRichLocation = (a: string, b: string) => {
    if (!a) return b;
    if (!b) return a;
    const al = a.toLowerCase();
    const bl = b.toLowerCase();
    if (al === bl) return b.length >= a.length ? b : a;
    if (al.includes(bl) && a.length > b.length) return a;
    if (bl.includes(al) && b.length > a.length) return b;
    return b;
  };

  const pickName = (key: 'senderName' | 'receiverName' | 'driverName', a: string, b: string, label: string) => {
    if (!a) return b;
    if (!b) return a;
    if (a.toLowerCase() === b.toLowerCase()) return b;
    uncertain.add(key);
    warnings.push(`${label} differed on re-check — confirm spelling.`);
    return b;
  };

  const resolveFee = (
    statusA: ScanWaybillFields['waybillPaymentStatus'],
    priceA: string,
    statusB: ScanWaybillFields['waybillPaymentStatus'],
    priceB: string,
    statusKey: 'waybillPaymentStatus' | 'storekeepingPaymentStatus',
    label: string
  ): { status: ScanWaybillFields['waybillPaymentStatus']; price: string } => {
    if (statusA === 'paid' && statusB === 'paid') return { status: 'paid', price: '' };
    if (statusA === 'paid' && statusB === '') return { status: 'paid', price: '' };
    if (statusB === 'paid' && statusA === '') return { status: 'paid', price: '' };
    if (statusA && statusB && statusA !== statusB) {
      uncertain.add(statusKey);
      warnings.push(`${label} payment status differed — verify on the slip.`);
      return statusB === 'paid' ? { status: 'paid', price: '' } : { status: 'not_paid', price: priceB || priceA };
    }
    const status = statusB || statusA;
    if (status === 'paid') return { status: 'paid', price: '' };
    const price = priceB || priceA;
    if (price && !status) return { status: 'not_paid', price };
    return { status, price };
  };

  const wb = resolveFee(
    p.waybillPaymentStatus,
    p.waybillPrice,
    v.waybillPaymentStatus,
    v.waybillPrice,
    'waybillPaymentStatus',
    'Waybill'
  );
  const sk = resolveFee(
    p.storekeepingPaymentStatus,
    p.storekeepingPrice,
    v.storekeepingPaymentStatus,
    v.storekeepingPrice,
    'storekeepingPaymentStatus',
    'Storekeeping'
  );

  const merged: ScanWaybillFields = {
    senderName: pickName('senderName', p.senderName, v.senderName, 'Sender name'),
    senderPhone: reconcilePhone('senderPhone', p.senderPhone, v.senderPhone, uncertain, warnings, 'Sender phone'),
    receiverName: pickName('receiverName', p.receiverName, v.receiverName, 'Receiver name'),
    receiverPhone: reconcilePhone('receiverPhone', p.receiverPhone, v.receiverPhone, uncertain, warnings, 'Receiver phone'),
    fromCity: pickRichLocation(p.fromCity, v.fromCity),
    toCity: pickRichLocation(p.toCity, v.toCity),
    description: v.description || p.description,
    parcelCount: v.parcelCount > 1 ? v.parcelCount : p.parcelCount > 1 ? p.parcelCount : v.parcelCount,
    driverName: v.driverName || p.driverName,
    driverPhone: reconcilePhone('driverPhone', p.driverPhone, v.driverPhone, uncertain, warnings, 'Driver phone'),
    vehicleNumber: v.vehicleNumber || p.vehicleNumber,
    waybillPaymentStatus: wb.status,
    waybillPrice: wb.price,
    storekeepingPaymentStatus: sk.status,
    storekeepingPrice: sk.price,
  };

  return {
    fields: merged,
    uncertainFields: Array.from(uncertain),
    warnings: Array.from(new Set(warnings)).slice(0, 6),
    contaminationRepaired: primary.contaminationRepaired || verified.contaminationRepaired,
  };
}

export async function scanWaybillBuffer(req: ScanEngineRequest): Promise<ScanEngineOutcome> {
  if (!req.imageBuffer || req.imageBuffer.length === 0) {
    return { ok: false, status: 400, error: 'Please select a valid waybill photo.' };
  }
  if (req.imageBuffer.length > MAX_SCANCORE_BYTES) {
    return { ok: false, status: 413, error: 'Photo is too large. Please select a smaller photo.' };
  }
  const mimeType = detectImageMimeFromBytes(req.imageBuffer, req.headerMimeType);
  if (!mimeType) {
    return { ok: false, status: 400, error: 'Unsupported photo format. Please choose a JPG, PNG, or WebP photo.' };
  }
  if (!getScanGeminiClient()) {
    return { ok: false, status: 503, error: 'Waybill scanning is temporarily unavailable. Please enter the details manually.' };
  }

  const imageCondition: ScanImageCondition = req.imageCondition || 'clear';
  const hash = crypto.createHash('sha256').update(req.imageBuffer).digest('hex');
  const cacheKey = `${req.companyId}:${hash}:${req.forceVerify ? 'v' : 's'}`;

  if (!req.bypassCache) {
    const cached = getCache(cacheKey);
    if (cached) return { ok: true, payload: cached };
  }

  const existing = inFlight.get(cacheKey);
  if (existing && !req.bypassCache) return existing;

  const task = (async (): Promise<ScanEngineOutcome> => {
    const serverStartedAt = Date.now();
    const deadlineAt = serverStartedAt + TOTAL_SCAN_BUDGET_MS;
    const deadlineAc = new AbortController();
    const deadlineTimer = setTimeout(() => deadlineAc.abort(), TOTAL_SCAN_BUDGET_MS);
    if (typeof deadlineTimer.unref === 'function') deadlineTimer.unref();

    try {
      const imageBase64 = req.imageBuffer.toString('base64');
      const primaryPrompt = buildPrimaryPrompt(imageCondition, req.companyContext);
      const primaryTimeout = Math.max(1_000, deadlineAt - Date.now());

      let primaryAi = await callGeminiFlashLite({
        imageBase64,
        mimeType,
        prompt: primaryPrompt,
        timeoutMs: primaryTimeout,
        parentSignal: deadlineAc.signal,
      });

      // Single fast retry only on transient upstream 502/503 if ample time remains in the 10s budget.
      if (
        !primaryAi.ok &&
        primaryAi.retryable &&
        (primaryAi.status === 503 || primaryAi.status === 502) &&
        deadlineAt - Date.now() >= 4_500
      ) {
        await new Promise((resolve) => setTimeout(resolve, 300));
        const retryTimeout = Math.max(1_000, deadlineAt - Date.now());
        if (retryTimeout >= 3_500 && !deadlineAc.signal.aborted) {
          primaryAi = await callGeminiFlashLite({
            imageBase64,
            mimeType,
            prompt: primaryPrompt,
            timeoutMs: retryTimeout,
            parentSignal: deadlineAc.signal,
          });
        }
      }

      if (!primaryAi.ok) {
        return {
          ok: false,
          status: primaryAi.status,
          error:
            primaryAi.status === 504
              ? 'Could not finish scanning right now. Please try again or enter the details manually.'
              : primaryAi.message,
        };
      }

      const valStartAt = Date.now();
      let totalAiMs = primaryAi.elapsedMs;
      const primaryClass = classifyRawExtraction(primaryAi.data, req.companyContext);
      const rawConf = primaryAi.data.confidence;
      const primaryConf: ScanConfidence =
        primaryClass.hasSuspectPhone || primaryClass.uncertainFields.length >= 3
          ? 'low'
          : rawConf === 'high' || rawConf === 'medium' || rawConf === 'low'
            ? rawConf
            : primaryClass.uncertainFields.length > 0
              ? 'medium'
              : 'high';

      let finalFields = primaryClass.fields;
      let finalUncertain = primaryClass.uncertainFields;
      let finalWarnings = primaryClass.warnings;
      let finalConf: ScanConfidence = primaryConf;
      let finalContaminationRepaired = primaryClass.contaminationRepaired;
      let verified = false;
      let passesCompleted = 1;
      let validationMs = Date.now() - valStartAt;

      // Second AI call runs ONLY when the storekeeper explicitly clicks Verify Scan
      // and sufficient time remains inside the strict 10-second total budget.
      const remainingMs = deadlineAt - Date.now();
      if (req.forceVerify && remainingMs >= MIN_VERIFY_REMAINING_MS) {
        const reasons = ['explicit verification'];
        if (primaryClass.hasSuspectPhone) reasons.push('verify phone digits');
        if (primaryClass.contaminationRepaired) reasons.push('verify field separation');
        const verifyPrompt = buildVerificationPrompt(primaryClass.fields, reasons, req.companyContext);
        const verifyAi = await callGeminiFlashLite({
          imageBase64,
          mimeType,
          prompt: verifyPrompt,
          timeoutMs: remainingMs - 200,
          parentSignal: deadlineAc.signal,
        });

        if (verifyAi.ok) {
          const recStartAt = Date.now();
          totalAiMs += verifyAi.elapsedMs;
          verified = true;
          passesCompleted = 2;
          const verifyClass = classifyRawExtraction(verifyAi.data, req.companyContext);
          const reconciled = reconcileFields(primaryClass, verifyClass);
          finalFields = reconciled.fields;
          finalUncertain = reconciled.uncertainFields;
          finalWarnings = reconciled.warnings;
          finalContaminationRepaired = reconciled.contaminationRepaired;
          finalConf =
            verifyClass.hasSuspectPhone || finalUncertain.length >= 3
              ? 'low'
              : finalUncertain.length > 0
                ? 'medium'
                : 'high';
          validationMs += Date.now() - recStartAt;
        }
      }

      const populatedCount = countFilledScanFields(finalFields);
      const payload: ScanServerResponse = {
        success: true,
        model: SCANCORE_MODEL,
        verified,
        passesCompleted,
        confidence: finalConf,
        extracted: finalFields,
        populatedCount,
        uncertainFields: Array.from(new Set(finalUncertain)),
        warnings: Array.from(new Set(finalWarnings)).slice(0, 6),
        contaminationRepaired: finalContaminationRepaired,
        cached: false,
        aiMs: totalAiMs,
        validationMs,
        serverTotalMs: Date.now() - serverStartedAt,
      };

      if (populatedCount > 0) {
        setCache(cacheKey, payload);
      }
      return { ok: true, payload };
    } finally {
      clearTimeout(deadlineTimer);
    }
  })();

  if (!req.bypassCache) {
    inFlight.set(cacheKey, task);
  }
  try {
    return await task;
  } finally {
    if (inFlight.get(cacheKey) === task) {
      inFlight.delete(cacheKey);
    }
  }
}
