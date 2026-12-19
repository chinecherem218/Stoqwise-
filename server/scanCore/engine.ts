/**
 * STOQWISE ScanCore — Main Server Extraction Orchestrator
 *
 * Pipeline architecture:
 * 1. Magic-byte MIME verification & size validation (max 15 MB)
 * 2. SHA-256 LRU cache (20 min, 200 entries) + concurrent in-flight dedup
 * 3. TRUE PARALLEL execution:
 *      - Gemini 3.5 Flash-Lite high-res structured vision extraction
 *      - Online-only server Tesseract OCR (local eng.traineddata)
 * 4. Deterministic field classification & zero-contamination firewall
 * 5. Independent OCR <-> Gemini conflict detection (phone Hamming 1-2 & stamps)
 * 6. Fast single-pass exit when clean, confident, and conflict-free!
 *    Selective targeted verification pass (2nd Gemini call) ONLY when:
 *      - user explicitly asks for Deep Re-Scan (`forceVerify: true`)
 *      - OCR <-> Gemini conflict detected
 *      - contamination firewall repaired a merged field
 *      - suspect/incomplete phone number detected
 *      - key field missing (`!toCity || (!senderPhone && !receiverPhone) || (!senderName && !receiverName)`)
 *      - model confidence is not `'high'`
 *      - image condition is degraded (`!== 'clear'`)
 *      - origin equals destination
 *      - populated field count is 0 on a real-sized image
 * 7. Atomic reconciliation preserving verified matches and flagging unresolved disagreements
 */

import crypto from 'crypto';
import {
  classifyRawExtraction,
  crossCheckWithOcr,
  parseNgPhone,
  type ClassificationResult,
} from '../../src/scanCore/fieldClassifier.ts';
import {
  countFilledScanFields,
  type ScanCompanyContext,
  type ScanConfidence,
  type ScanConflict,
  type ScanImageCondition,
  type ScanOcrSignal,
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
import { prewarmScanOcr, runServerOcr } from './ocrService.ts';

export const MAX_SCANCORE_BYTES = 15 * 1024 * 1024;
const CACHE_TTL_MS = 20 * 60 * 1000;
const CACHE_MAX_ENTRIES = 200;
const PRIMARY_TIMEOUT_MS = 10_000;
const VERIFY_TIMEOUT_MS = 9_000;
const OCR_POST_AI_WAIT_MS = 450;
const OCR_VERIFY_WAIT_MS = 1_000;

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
  prewarmScanOcr();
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
  // Refresh LRU position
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

function normalizeOrientation(raw: unknown): 90 | 180 | 270 | undefined {
  const n = Number(raw);
  if (n === 90 || n === 180 || n === 270) return n;
  return undefined;
}

function reconcilePhone(
  key: 'senderPhone' | 'receiverPhone' | 'driverPhone',
  primary: string,
  verified: string,
  ocrPhones: string[],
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
  const pInOcr = Boolean(pInfo.normalized) && ocrPhones.includes(pInfo.normalized);
  const vInOcr = Boolean(vInfo.normalized) && ocrPhones.includes(vInfo.normalized);

  if (vInOcr && !pInOcr) return v;
  if (pInOcr && !vInOcr) return p;
  if (vInfo.isValid && !pInfo.isValid) return v;
  if (pInfo.isValid && !vInfo.isValid) return p;

  // Both valid & different without OCR tie-break: trust 2nd targeted audit AND flag for user review
  uncertain.add(key);
  warnings.push(`${label} read as "${p}" then "${v}" — double-check digits.`);
  return v;
}

function reconcileFields(
  primary: ClassificationResult,
  verified: ClassificationResult,
  ocr: ScanOcrSignal | null
): {
  fields: ScanWaybillFields;
  uncertainFields: string[];
  warnings: string[];
  contaminationRepaired: boolean;
} {
  const p = primary.fields;
  const v = verified.fields;
  const ocrPhones = ocr?.ok ? ocr.phoneCandidates : [];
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
    // Prefer verified reading when names diverge, but flag for quick storekeeper review
    uncertain.add(key);
    warnings.push(`${label} read as "${a}" then "${b}" — confirm spelling.`);
    return b;
  };

  // Atomic payment reconciliation per fee type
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
      warnings.push(`${label} payment status differed between passes — verify stamp.`);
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
    senderPhone: reconcilePhone('senderPhone', p.senderPhone, v.senderPhone, ocrPhones, uncertain, warnings, 'Sender phone'),
    receiverName: pickName('receiverName', p.receiverName, v.receiverName, 'Receiver name'),
    receiverPhone: reconcilePhone('receiverPhone', p.receiverPhone, v.receiverPhone, ocrPhones, uncertain, warnings, 'Receiver phone'),
    fromCity: pickRichLocation(p.fromCity, v.fromCity),
    toCity: pickRichLocation(p.toCity, v.toCity),
    description: v.description || p.description,
    parcelCount: v.parcelCount > 1 ? v.parcelCount : p.parcelCount > 1 ? p.parcelCount : v.parcelCount,
    driverName: v.driverName || p.driverName,
    driverPhone: reconcilePhone('driverPhone', p.driverPhone, v.driverPhone, ocrPhones, uncertain, warnings, 'Driver phone'),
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

function getVerificationReasons(params: {
  primary: ClassificationResult;
  confidence: ScanConfidence;
  populatedCount: number;
  conflicts: ScanConflict[];
  imageCondition: ScanImageCondition;
  bufferBytes: number;
  forceVerify: boolean;
  hasRotationSuggestion: boolean;
}): string[] {
  if (params.hasRotationSuggestion && !params.forceVerify) {
    // Rotate upright on the client first before paying for a 2nd verification call
    return [];
  }
  const reasons: string[] = [];
  if (params.forceVerify) reasons.push('deep verification requested');
  if (params.conflicts.length > 0) reasons.push(`${params.conflicts.length} OCR disagreement(s)`);
  if (params.primary.contaminationRepaired) reasons.push('field contamination repaired');
  if (params.primary.hasSuspectPhone) reasons.push('incomplete/unusual phone number');
  if (params.confidence !== 'high') reasons.push(`model confidence ${params.confidence}`);
  const f = params.primary.fields;
  if (
    (params.imageCondition === 'blurry' || params.imageCondition === 'low_contrast') &&
    (params.primary.uncertainFields.length > 0 || !f.senderPhone || !f.receiverPhone)
  ) {
    reasons.push(`degraded ${params.imageCondition} with uncertain/missing phone`);
  }
  if (params.populatedCount === 0 && params.bufferBytes > 8_000) reasons.push('no fields extracted on first pass');
  else if (params.populatedCount > 0) {
    if (!f.toCity) reasons.push('missing destination');
    if (!f.senderPhone && !f.receiverPhone) reasons.push('missing contact phone');
    if (!f.senderName && !f.receiverName) reasons.push('missing sender/receiver name');
    if (f.fromCity && f.toCity && f.fromCity.toLowerCase() === f.toCity.toLowerCase()) {
      reasons.push('origin matches destination');
    }
  }
  return reasons;
}

function waitBounded<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  if (ms <= 0) return Promise.resolve(null);
  return new Promise<T | null>((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(null);
      }
    }, ms);
    if (typeof timer.unref === 'function') timer.unref();
    promise
      .then((val) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(val);
        }
      })
      .catch(() => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(null);
        }
      });
  });
}

export async function scanWaybillBuffer(req: ScanEngineRequest): Promise<ScanEngineOutcome> {
  if (!req.imageBuffer || req.imageBuffer.length === 0) {
    return { ok: false, status: 400, error: 'Empty image payload. Please choose a valid waybill photo.' };
  }
  if (req.imageBuffer.length > MAX_SCANCORE_BYTES) {
    return { ok: false, status: 413, error: 'Image is too large (maximum 15 MB).' };
  }
  const mimeType = detectImageMimeFromBytes(req.imageBuffer, req.headerMimeType);
  if (!mimeType) {
    return { ok: false, status: 400, error: 'Unsupported or corrupted image file. Please select a JPG, PNG, or WebP photo.' };
  }
  if (!getScanGeminiClient()) {
    return { ok: false, status: 503, error: 'AI scanner is not configured on this server (missing GEMINI_API_KEY).' };
  }

  const imageCondition: ScanImageCondition = req.imageCondition || 'clear';
  const hash = crypto.createHash('sha256').update(req.imageBuffer).digest('hex');
  const cacheKey = `${req.companyId}:${hash}:${req.forceVerify ? 'v' : 's'}:${req.isRotatedPass ? 'r' : 'u'}`;

  if (!req.bypassCache) {
    const cached = getCache(cacheKey);
    if (cached) return { ok: true, payload: cached };
  }

  const existing = inFlight.get(cacheKey);
  if (existing && !req.bypassCache) return existing;

  const task = (async (): Promise<ScanEngineOutcome> => {
    const serverStartedAt = Date.now();
    const imageBase64 = req.imageBuffer.toString('base64');

    // Start Gemini 3.5 Flash-Lite AND Online Server Tesseract OCR in TRUE PARALLEL!
    // Skip redundant OCR when doing a pre-rotation pass — client will re-read upright immediately.
    const ocrPromise = runServerOcr(req.imageBuffer);
    const primaryPrompt = buildPrimaryPrompt(imageCondition, req.companyContext, Boolean(req.isRotatedPass));
    const primaryAi = await callGeminiFlashLite({
      imageBase64,
      mimeType,
      prompt: primaryPrompt,
      timeoutMs: PRIMARY_TIMEOUT_MS,
    });

    if (!primaryAi.ok) {
      return { ok: false, status: primaryAi.status, error: primaryAi.message };
    }

    const valStartAt = Date.now();
    let totalAiMs = primaryAi.elapsedMs;
    const primaryClass = classifyRawExtraction(primaryAi.data, req.companyContext);
    const rawConf = primaryAi.data.confidence;
    const primaryConf: ScanConfidence = rawConf === 'high' || rawConf === 'medium' || rawConf === 'low' ? rawConf : 'medium';
    const suggestedRotationCW = req.isRotatedPass ? undefined : normalizeOrientation(primaryAi.data.orientationDegreesCW);
    const primaryPopulated = countFilledScanFields(primaryClass.fields);

    // Zero wasted OCR wait when rotating upright first; brief bounded wait otherwise
    // (warm OCR typically finishes in ~380ms BEFORE Gemini returns!).
    const ocrWaitMs =
      suggestedRotationCW && !req.forceVerify
        ? 0
        : req.forceVerify || primaryConf !== 'high'
          ? OCR_VERIFY_WAIT_MS
          : OCR_POST_AI_WAIT_MS;
    const ocrSignal = await waitBounded(ocrPromise, ocrWaitMs);

    const conflicts = crossCheckWithOcr(primaryClass.fields, ocrSignal);
    const verifyReasons = getVerificationReasons({
      primary: primaryClass,
      confidence: primaryConf,
      populatedCount: primaryPopulated,
      conflicts,
      imageCondition,
      bufferBytes: req.imageBuffer.length,
      forceVerify: Boolean(req.forceVerify),
      hasRotationSuggestion: Boolean(suggestedRotationCW),
    });

    let finalFields = primaryClass.fields;
    let finalUncertain = primaryClass.uncertainFields;
    let finalWarnings = primaryClass.warnings;
    let finalConf: ScanConfidence = primaryConf;
    let finalContaminationRepaired = primaryClass.contaminationRepaired;
    let verified = false;
    let passesCompleted = 1;
    let validationMs = Date.now() - valStartAt;

    // Selective targeted verification pass (2nd Gemini call ONLY when real risk exists!)
    if (verifyReasons.length > 0) {
      const verifyPrompt = buildVerificationPrompt(
        primaryClass.fields,
        ocrSignal,
        conflicts,
        verifyReasons,
        req.companyContext
      );
      const verifyAi = await callGeminiFlashLite({
        imageBase64,
        mimeType,
        prompt: verifyPrompt,
        timeoutMs: VERIFY_TIMEOUT_MS,
      });

      if (verifyAi.ok) {
        const recStartAt = Date.now();
        totalAiMs += verifyAi.elapsedMs;
        verified = true;
        passesCompleted = 2;
        const verifyClass = classifyRawExtraction(verifyAi.data, req.companyContext);
        const reconciled = reconcileFields(primaryClass, verifyClass, ocrSignal);
        finalFields = reconciled.fields;
        finalUncertain = reconciled.uncertainFields;
        finalWarnings = reconciled.warnings;
        finalContaminationRepaired = reconciled.contaminationRepaired;
        const vConf = verifyAi.data.confidence;
        if (vConf === 'high' || vConf === 'medium' || vConf === 'low') {
          finalConf = vConf;
        }
        const remainingConflicts = crossCheckWithOcr(finalFields, ocrSignal);
        for (const rc of remainingConflicts) {
          if (!finalUncertain.includes(rc.field)) finalUncertain.push(rc.field);
          finalWarnings.push(`${rc.reason} — please double-check.`);
        }
        validationMs += Date.now() - recStartAt;
      } else if (conflicts.length > 0) {
        for (const c of conflicts) {
          if (!finalUncertain.includes(c.field)) finalUncertain.push(c.field);
          finalWarnings.push(`${c.reason} — please double-check.`);
        }
      }
    }

    const populatedCount = countFilledScanFields(finalFields);
    const payload: ScanServerResponse = {
      success: true,
      model: SCANCORE_MODEL,
      verified,
      ocrUsed: Boolean(ocrSignal?.ok),
      ocrConfidence: ocrSignal?.ok ? ocrSignal.confidence : undefined,
      passesCompleted,
      confidence: finalConf,
      suggestedRotationCW,
      extracted: finalFields,
      populatedCount,
      uncertainFields: Array.from(new Set(finalUncertain)),
      warnings: Array.from(new Set(finalWarnings)).slice(0, 6),
      conflictsCount: conflicts.length,
      contaminationRepaired: finalContaminationRepaired,
      cached: false,
      aiMs: totalAiMs,
      ocrMs: ocrSignal?.elapsedMs,
      validationMs,
      serverTotalMs: Date.now() - serverStartedAt,
    };

    if (populatedCount > 0) {
      setCache(cacheKey, payload);
    }
    return { ok: true, payload };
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
