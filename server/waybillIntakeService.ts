/**
 * STOQWISE Server-Side Waybill Intake Service (v4 — Fast, Low-Mistake & Online-Only)
 *
 * 1. Online-only AI extraction via `@google/genai` Interactions API (no OCR-only
 *    fallback — when AI is unavailable, returns a clear error so the storekeeper
 *    can retry or enter details manually).
 * 2. Concise, omit-empty minified JSON prompt with strict anti-mistake rules
 *    (declared value vs freight, itemized vs total, shared payment status,
 *    checkboxes/crossed-out marks, weights/inner-pack counts, TO-before-FROM,
 *    dual phones, letterhead separation, fill-everything-for-double-check).
 * 3. Real HTTP AbortController cancellation + `maxRetries: 0` on every SDK call
 *    so timed-out or losing hedged requests abort cleanly instead of lingering
 *    or consuming quota.
 * 4. Strict per-request wall-clock deadline (`11s` balanced, `9s` rotated pass,
 *    `14s` deep) and instant fail-over hedging (fires at `3.0s` on stalls OR
 *    immediately if the primary call fails with a retryable error; never retries
 *    or hedges on `429`/auth/config errors).
 * 5. Lazy auxiliary-only Tesseract OCR: never spawned on boot, never blocks a
 *    Gemini call behind a cold worker spawn, and auto-terminates after 5 min idle.
 * 6. Full candidate reconciliation (upgrades suspect phones to valid phones and
 *    re-runs cross-field sanitization) + concurrent in-flight dedup + 20-min LRU cache.
 */

import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import { GoogleGenAI } from '@google/genai';
import { createWorker, type Worker } from 'tesseract.js';
import {
  countPopulatedDraftFields,
  inspectNigerianPhone,
  sanitizeExtractedDraft,
  type ExtractedWaybillDraft,
  type ExtractionMode,
  type ImageQualityFlag,
  type SanitizeResult,
  type WaybillCompanyContext,
} from '../src/utils/waybillIntakeEngine.ts';

const FAST_MODEL = 'gemini-3.5-flash-lite';
const DEEP_MODEL = 'gemini-4-hydrogen';

const BALANCED_DEADLINE_MS = 11_000;
const ROTATED_DEADLINE_MS = 9_000;
const DEEP_DEADLINE_MS = 14_000;

const FAST_CALL_TIMEOUT_MS = 7_500;
const DEEP_CALL_TIMEOUT_MS = 9_500;
const FAST_HEDGE_DELAY_MS = 2_400;
const DEEP_HEDGE_DELAY_MS = 2_600;
const SUSPECT_VERIFY_TIMEOUT_MS = 4_800;
const MIN_ESCALATION_BUDGET_MS = 3_200;

const OCR_TIMEOUT_MS = 6_000;
const WARM_OCR_PEEK_MS = 220;
const SUSPECT_OCR_PEEK_MS = 1_400;
const OCR_IDLE_TERMINATE_MS = 5 * 60 * 1000;

const CACHE_TTL_MS = 20 * 60 * 1000;
const CACHE_MAX_ENTRIES = 160;
export const MAX_SERVER_WAYBILL_BYTES = 12 * 1024 * 1024;

// ==========================================
// LAZY, AUXILIARY-ONLY TESSERACT RUNNER
// ==========================================

interface OcrRunResult {
  ok: boolean;
  text: string;
  confidence: number;
  elapsedMs: number;
  error?: string;
}

let ocrWorker: Worker | null = null;
let ocrQueue: Promise<unknown> = Promise.resolve();
let ocrIdleTimer: NodeJS.Timeout | null = null;

function clearOcrIdleTimer(): void {
  if (ocrIdleTimer) {
    clearTimeout(ocrIdleTimer);
    ocrIdleTimer = null;
  }
}

function scheduleOcrIdleTerminate(): void {
  clearOcrIdleTimer();
  if (!ocrWorker) return;
  const target = ocrWorker;
  ocrIdleTimer = setTimeout(() => {
    ocrIdleTimer = null;
    if (ocrWorker === target) {
      void destroyOcrWorker(target);
    }
  }, OCR_IDLE_TERMINATE_MS);
  if (typeof ocrIdleTimer.unref === 'function') {
    ocrIdleTimer.unref();
  }
}

async function spawnOcrWorker(): Promise<Worker> {
  const rootTrained = path.resolve(process.cwd(), 'eng.traineddata');
  const hasLocalLang = fs.existsSync(rootTrained);
  return createWorker(
    'eng',
    1,
    hasLocalLang
      ? {
          langPath: process.cwd(),
          cachePath: process.cwd(),
          gzip: false,
          logger: () => {},
        }
      : {
          logger: () => {},
        }
  );
}

async function destroyOcrWorker(target: Worker | null): Promise<void> {
  clearOcrIdleTimer();
  if (!target) return;
  if (ocrWorker === target) ocrWorker = null;
  try {
    await Promise.race([
      target.terminate(),
      new Promise<void>((resolve) => setTimeout(resolve, 2500)),
    ]);
  } catch {
    // ignore termination errors
  }
}

/**
 * Warms only the Gemini client on server startup. Tesseract remains strictly
 * lazy and is never loaded unless an individual scan requests auxiliary OCR.
 */
export function prewarmIntakeOcr(): void {
  getGeminiClient();
}

function runAuxiliaryTesseractOcr(imageBuffer: Buffer, timeoutMs = OCR_TIMEOUT_MS): Promise<OcrRunResult> {
  const task = async (): Promise<OcrRunResult> => {
    const startedAt = Date.now();
    let activeWorker: Worker | null = null;
    clearOcrIdleTimer();
    try {
      if (!ocrWorker) {
        ocrWorker = await spawnOcrWorker();
      }
      activeWorker = ocrWorker;

      let timer: NodeJS.Timeout | undefined;
      const timeoutPromise = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`OCR timed out after ${timeoutMs}ms`)), timeoutMs);
        if (typeof timer.unref === 'function') timer.unref();
      });

      const rec = await Promise.race([activeWorker.recognize(imageBuffer), timeoutPromise]);
      if (timer) clearTimeout(timer);
      scheduleOcrIdleTerminate();

      return {
        ok: true,
        text: String(rec?.data?.text || '').trim(),
        confidence: typeof rec?.data?.confidence === 'number' ? Math.round(rec.data.confidence) : 0,
        elapsedMs: Date.now() - startedAt,
      };
    } catch (err) {
      await destroyOcrWorker(activeWorker);
      return {
        ok: false,
        text: '',
        confidence: 0,
        elapsedMs: Date.now() - startedAt,
        error: err instanceof Error ? err.message : 'OCR failed',
      };
    }
  };

  const queued = ocrQueue.then(task, task);
  ocrQueue = queued.catch(() => {});
  return queued;
}

// ==========================================
// GEMINI INTERACTIONS API CLIENT & CONTRACT
// ==========================================

let cachedGeminiKey = '';
let cachedGeminiClient: GoogleGenAI | null = null;

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) return null;
  if (cachedGeminiClient && cachedGeminiKey === apiKey) {
    return cachedGeminiClient;
  }
  cachedGeminiKey = apiKey;
  cachedGeminiClient = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
  return cachedGeminiClient;
}

const COMPACT_JSON_SPEC = [
  'Return ONLY one minified JSON object (no markdown fences, no commentary). OMIT any key that is empty, absent, or default (omit orientationDegreesCW if 0, parcelCount if 1, uncertainFields if empty, detectedHeaderPhones if empty).',
  'Allowed keys:',
  'orientationDegreesCW (90|180|270 clockwise degrees to make text upright),',
  'confidence ("high"|"medium"|"low"),',
  'detectedCompanyName (printed carrier letterhead name),',
  'detectedHeaderPhones (string[] of letterhead/enquiry/booking/footer hotline phones),',
  'senderName, senderPhone, receiverName, receiverPhone,',
  'fromCity (origin city/state/park), toCity (destination city/state/park),',
  'description (concise visible goods & notes like fragile),',
  'parcelCount (integer outer packages),',
  'driverName, driverPhone,',
  'vehicleNumber (plate or bus code ONLY, no adjacent labels),',
  'waybillPaymentStatus ("paid"|"not_paid"), waybillPrice (digits only, no NGN/₦/commas),',
  'storekeepingPaymentStatus ("paid"|"not_paid"), storekeepingPrice (digits only, no NGN/₦/commas),',
  'uncertainFields (string[] of keys above that ARE visible yet unclear/ambiguous).',
].join('\n');

function buildSystemInstruction(companyContext?: WaybillCompanyContext): string {
  const lines = [
    'You are an expert Nigerian transport waybill extractor reading printed, carbon-copy, thermal-receipt, carton-label, and handwritten waybill photos of any layout.',
    COMPACT_JSON_SPEC,
    'RULES:',
    '1. FILL EVERYTHING VISIBLE: Never skip a field because handwriting is messy, ink is faint, a phone has 9-12 digits, a sender/receiver is a business/shop, a bus code is short (e.g. "B12"), or the same person/phone appears for both sender and receiver. Put your best reading and list that key in uncertainFields. Never invent text that is not in the photo.',
    '2. SENDER VS RECEIVER: Strictly follow labels even when TO appears above or left of FROM. Consignor/Shipper/Depositor/S/Name/Sent by -> sender; Consignee/Recipient/Attn/C/O/R/Name/Collect by -> receiver; Dep/Loading/Origin -> fromCity; Dest/Offload/Bound for -> toCity. On single-party carton labels (only TO shown), leave sender omitted — never copy receiver into sender. Keep driverName/driverPhone separate from customer fields.',
    '3. LETTERHEAD VS CUSTOMER: Put printed carrier letterhead/enquiry/booking/footer names & hotlines in detectedCompanyName/detectedHeaderPhones; put real customer details in sender/receiver. If a company name is explicitly written as sender/receiver (e.g. "Sender: Chisco Motors Ltd"), include it there and add the key to uncertainFields.',
    '4. PRICES & TOTALS: Ignore serial/waybill/receipt numbers, dates, times, weights/volumes (kg/g/L/ml), and Declared/Goods/Insured Value for waybillPrice and parcelCount. When both freight/waybill and storekeeping/handling are itemized alongside a combined TOTAL, put freight in waybillPrice and storekeeping in storekeepingPrice (do NOT put the combined total in waybillPrice). Output digits only (e.g. "4500", "12500").',
    '5. PAYMENT STATUS (ALWAYS CHECK CAREFULLY): Scan the whole slip (including lines like "PAYMENT:", "STATUS:", stamps, and the bottom below TOTAL) for TO PAY/POD/UNPAID/NOT PAID/BALANCE/BALANCE DUE/OWING/COD/PAY ON COLLECTION -> "not_paid", and PAID/P.I.F/SETTLED/CLEARED -> "paid". Read ticked [X]/[✓]/circled boxes as selected and crossed-out/struck-through text as NOT selected. If one shared payment line follows the combined total (with no separate per-line statuses), apply it to BOTH waybillPaymentStatus and storekeepingPaymentStatus. Only omit status when NO payment word/mark exists.',
    '6. QUANTITY: Count outer packages (cartons/ctns, bags, sacks, bales, drums, rolls, crates, bundles, GMG). Ignore inner counts like "(24 pcs)" inside "1 ctn (24 pcs)" and weights like "18kg". Expand abbreviations only naturally in description.',
    '7. PHONES: Read every digit carefully (watch 0/6/8/9, 1/7/4, 3/8/5 and repeated digits like 111/000/777). Nigerian mobiles are 11 digits starting with 070/080/081/090/091 (or +234 + 10 digits). Output exact visible digits if short/long (e.g. 10 digits) and add to uncertainFields. If one person has two phones, separate them with " / ".',
    '8. PLACES & VEHICLE: Put cities, states, and motor parks (e.g. Jibowu, Utako, Ariaria, Iwo Road, Upper Iweka, Control Post) in fromCity/toCity, not names. Keep vehicleNumber strictly to the plate/bus code (e.g. "B12", "ANR-214-KJA", "PMT 047").',
    '9. ROTATION & UNCERTAINTY: Still read sideways or upside-down text and report clockwise rotation needed to make it upright (90, 180, or 270). List ONLY visible-yet-unclear keys in uncertainFields — never absent fields. Set confidence to "low" only if blank or mostly unreadable.',
  ];

  if (companyContext?.companyName) {
    lines.push(`Context carrier: "${companyContext.companyName.slice(0, 80)}".`);
  }
  if (companyContext?.companyPhones && companyContext.companyPhones.length > 0) {
    lines.push(`Known carrier hotlines (put in detectedHeaderPhones if seen): ${companyContext.companyPhones.slice(0, 8).join(', ')}.`);
  }
  if (companyContext?.branchCities && companyContext.branchCities.length > 0) {
    lines.push(`Branch spelling reference ONLY (never copy unless written on the slip): ${companyContext.branchCities.slice(0, 12).join(', ')}.`);
  }

  return lines.join('\n');
}

function classifyAiError(err: unknown): { status: number; message: string } {
  const msg = err instanceof Error ? err.message : String(err || '');
  if (/API_KEY_INVALID|PERMISSION_DENIED|\b401\b|\b403\b/i.test(msg)) {
    return { status: 502, message: 'AI scanner authentication failed on the server.' };
  }
  if (/NOT_FOUND|\b404\b/i.test(msg)) {
    return { status: 502, message: 'The configured AI scanner model is currently unavailable.' };
  }
  if (/RESOURCE_EXHAUSTED|\b429\b|quota|rate limit/i.test(msg)) {
    return { status: 429, message: 'AI scanner is temporarily busy due to rate limits. Please retry shortly.' };
  }
  if (/timed out|timeout|aborted/i.test(msg)) {
    return { status: 504, message: 'AI extraction timed out while reading this waybill.' };
  }
  return { status: 502, message: 'AI extraction service encountered a temporary error.' };
}

function isNonRetryableAiError(status: number, message: string): boolean {
  return (
    status === 429 ||
    status === 503 ||
    status === 401 ||
    status === 403 ||
    /authentication failed|rate limit|quota|not configured/i.test(message)
  );
}

function extractJsonTextFromInteraction(interaction: any): string {
  if (typeof interaction?.output_text === 'string' && interaction.output_text.trim()) {
    return interaction.output_text.trim();
  }
  if (Array.isArray(interaction?.outputs)) {
    for (const out of interaction.outputs) {
      if (out?.type === 'text' && typeof out.text === 'string' && out.text.trim()) {
        return out.text.trim();
      }
    }
  }
  if (Array.isArray(interaction?.steps)) {
    for (let i = interaction.steps.length - 1; i >= 0; i--) {
      const step = interaction.steps[i];
      if (step?.type === 'model_output' && typeof step.text === 'string' && step.text.trim()) {
        return step.text.trim();
      }
    }
  }
  return '';
}

class InvalidJsonOutputError extends Error {
  constructor(message = 'INVALID_JSON_OUTPUT') {
    super(message);
    this.name = 'InvalidJsonOutputError';
  }
}

function parseJsonObjectSafely(rawText: string): Record<string, unknown> {
  const trimmed = rawText.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  try {
    const parsed = JSON.parse(trimmed);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    const firstBrace = trimmed.indexOf('{');
    const lastBrace = trimmed.lastIndexOf('}');
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      try {
        const sliced = JSON.parse(trimmed.slice(firstBrace, lastBrace + 1));
        if (sliced && typeof sliced === 'object' && !Array.isArray(sliced)) {
          return sliced as Record<string, unknown>;
        }
      } catch {
        // fall through to InvalidJsonOutputError
      }
    }
  }
  throw new InvalidJsonOutputError('AI returned unreadable JSON output.');
}

type ModelTier = 'fast' | 'deep';

type ModelCallOutcome =
  | { ok: true; data: Record<string, unknown>; elapsedMs: number; tier: ModelTier; ocrAssisted: boolean }
  | { ok: false; status: number; message: string; elapsedMs: number; tier: ModelTier; ocrAssisted: boolean; cancelled?: boolean };

function buildQualityPromptNote(qualityFlag: ImageQualityFlag): string {
  if (qualityFlag === 'dim') return ' Photo is dim/shadowed — read faint strokes carefully and flag uncertain digits.';
  if (qualityFlag === 'soft') return ' Photo is slightly blurry — verify every digit carefully and flag uncertain fields.';
  if (qualityFlag === 'low_contrast') return ' Low-contrast/carbon-copy slip — read faint ink carefully and flag uncertain fields.';
  return '';
}

async function runGeminiModel(params: {
  tier: ModelTier;
  imageBase64: string;
  mimeType: string;
  systemInstruction: string;
  timeoutMs: number;
  qualityFlag: ImageQualityFlag;
  ocrHint?: string;
  verifyNote?: string;
  highResolution?: boolean;
  signal?: AbortSignal;
}): Promise<ModelCallOutcome> {
  const {
    tier,
    imageBase64,
    mimeType,
    systemInstruction,
    timeoutMs,
    qualityFlag,
    ocrHint,
    verifyNote,
    highResolution = false,
    signal: parentSignal,
  } = params;
  const startedAt = Date.now();
  const ocrAssisted = Boolean(ocrHint && ocrHint.trim().length > 0);

  if (parentSignal?.aborted || timeoutMs <= 0) {
    return {
      ok: false,
      status: 504,
      message: 'aborted',
      elapsedMs: 0,
      tier,
      ocrAssisted,
      cancelled: Boolean(parentSignal?.aborted),
    };
  }

  const ai = getGeminiClient();
  if (!ai) {
    return {
      ok: false,
      status: 503,
      message: 'AI scanner is not configured on this server (missing GEMINI_API_KEY).',
      elapsedMs: 0,
      tier,
      ocrAssisted,
    };
  }

  const model = tier === 'deep' ? DEEP_MODEL : FAST_MODEL;
  const qualityNote = buildQualityPromptNote(qualityFlag);
  const extraVerify = verifyNote ? `\n${verifyNote}` : '';
  const promptText = ocrAssisted
    ? `Extract all visible waybill fields into the minified JSON object.${qualityNote}${extraVerify}\nAuxiliary OCR (may have typos — trust image pixels first, use OCR to confirm exact phone digits and repeated digits):\n${ocrHint!.slice(0, 1200)}`
    : `Extract all visible waybill fields into the minified JSON object.${qualityNote}${extraVerify}`;

  const invoke = async (forceJsonMime: boolean, remainingMs: number): Promise<Record<string, unknown>> => {
    if (parentSignal?.aborted) {
      throw new Error('aborted');
    }

    const imageBlock: Record<string, unknown> = {
      type: 'image',
      mime_type: mimeType,
      data: imageBase64,
    };
    if (highResolution || qualityFlag !== 'ok') {
      imageBlock.resolution = 'high';
    }

    const request: Record<string, unknown> = {
      model,
      store: false,
      system_instruction: systemInstruction,
      input: [imageBlock, { type: 'text', text: promptText }],
    };

    // Empirically verified latency rules:
    // - gemini-3.5-flash-lite: omit generation_config and response_format on first pass
    //   (thinking_level: 'low', temperature: 0, and default JSON MIME add major latency).
    // - gemini-4-hydrogen: pass thinking_level: 'low' with NO temperature or max_output_tokens.
    if (tier === 'deep') {
      request.generation_config = { thinking_level: 'low' };
    }
    if (forceJsonMime) {
      request.response_format = { type: 'text', mime_type: 'application/json' };
    }

    const callAc = new AbortController();
    let timedOut = false;
    const onParentAbort = () => callAc.abort();
    parentSignal?.addEventListener('abort', onParentAbort, { once: true });

    const timer = setTimeout(() => {
      timedOut = true;
      callAc.abort();
    }, remainingMs);
    if (typeof timer.unref === 'function') timer.unref();

    try {
      const interaction = await ai.interactions.create(
        request as any,
        {
          timeout_ms: remainingMs,
          fetch_options: { signal: callAc.signal },
          maxRetries: 0,
        } as any
      );
      const text = extractJsonTextFromInteraction(interaction);
      if (!text) throw new InvalidJsonOutputError('AI returned an empty response.');
      return parseJsonObjectSafely(text);
    } catch (err) {
      if (parentSignal?.aborted) throw new Error('aborted');
      if (timedOut) throw new Error(`${model} timed out after ${remainingMs}ms`);
      throw err;
    } finally {
      clearTimeout(timer);
      parentSignal?.removeEventListener('abort', onParentAbort);
    }
  };

  try {
    const parsed = await invoke(false, timeoutMs);
    return { ok: true, data: parsed, elapsedMs: Date.now() - startedAt, tier, ocrAssisted };
  } catch (err) {
    const elapsed = Date.now() - startedAt;
    if (parentSignal?.aborted) {
      return { ok: false, status: 504, message: 'aborted', elapsedMs: elapsed, tier, ocrAssisted, cancelled: true };
    }

    const remaining = timeoutMs - elapsed;
    if (err instanceof InvalidJsonOutputError && remaining >= 2_200) {
      try {
        const retried = await invoke(true, remaining);
        return { ok: true, data: retried, elapsedMs: Date.now() - startedAt, tier, ocrAssisted };
      } catch (retryErr) {
        if (parentSignal?.aborted) {
          return { ok: false, status: 504, message: 'aborted', elapsedMs: Date.now() - startedAt, tier, ocrAssisted, cancelled: true };
        }
        const classified = classifyAiError(retryErr);
        console.warn(`[WaybillIntake] ${model} JSON-retry error:`, retryErr instanceof Error ? retryErr.message : String(retryErr));
        return {
          ok: false,
          status: classified.status,
          message: classified.message,
          elapsedMs: Date.now() - startedAt,
          tier,
          ocrAssisted,
        };
      }
    }

    const classified = classifyAiError(err);
    console.warn(`[WaybillIntake] ${model} error:`, err instanceof Error ? err.message : String(err));
    return {
      ok: false,
      status: classified.status,
      message: classified.message,
      elapsedMs: elapsed,
      tier,
      ocrAssisted,
    };
  }
}

/**
 * Resolves with the first outcome where `ok === true`, calling `onWin` so callers
 * can abort losing requests immediately. If all fail, resolves with the most
 * informative failure (preferring non-cancelled errors).
 */
function firstSuccessfulOutcome(
  promises: Array<Promise<ModelCallOutcome>>,
  onWin?: () => void
): Promise<ModelCallOutcome> {
  return new Promise((resolve) => {
    let settled = false;
    let remaining = promises.length;
    let bestFailure: Extract<ModelCallOutcome, { ok: false }> | null = null;

    if (remaining === 0) {
      resolve({
        ok: false,
        status: 502,
        message: 'AI extraction did not execute.',
        elapsedMs: 0,
        tier: 'fast',
        ocrAssisted: false,
      });
      return;
    }

    for (const p of promises) {
      p.then((outcome) => {
        if (settled) return;
        if (outcome.ok) {
          settled = true;
          onWin?.();
          resolve(outcome);
          return;
        }
        if (!bestFailure || (bestFailure.cancelled && !outcome.cancelled) || (!outcome.cancelled && outcome.status > 0)) {
          bestFailure = outcome;
        }
        remaining -= 1;
        if (remaining === 0) {
          settled = true;
          resolve(bestFailure!);
        }
      });
    }
  });
}

/**
 * Runs a primary AI call and triggers a hedged backup call either after
 * `hedgeDelayMs` OR immediately if the primary fails with a retryable error.
 * Aborts whichever request loses the race, and short-circuits immediately on
 * non-retryable errors (429 / auth / config).
 */
function raceWithHedge(params: {
  startPrimary: (signal: AbortSignal) => Promise<ModelCallOutcome>;
  startHedge: (signal: AbortSignal) => Promise<ModelCallOutcome>;
  hedgeDelayMs: number;
  getRemainingMs: () => number;
}): Promise<ModelCallOutcome> {
  const { startPrimary, startHedge, hedgeDelayMs, getRemainingMs } = params;

  return new Promise((resolve) => {
    const raceAc = new AbortController();
    let settled = false;
    let hedgeStarted = false;
    let primaryDone = false;
    let hedgeDone = false;
    let lastFailure: ModelCallOutcome | null = null;
    let hedgeTimer: NodeJS.Timeout | undefined;

    const finish = (outcome: ModelCallOutcome) => {
      if (settled) return;
      settled = true;
      if (hedgeTimer) {
        clearTimeout(hedgeTimer);
        hedgeTimer = undefined;
      }
      raceAc.abort();
      resolve(outcome);
    };

    const launchHedge = () => {
      if (settled || hedgeStarted) return;
      if (hedgeTimer) {
        clearTimeout(hedgeTimer);
        hedgeTimer = undefined;
      }
      if (getRemainingMs() < 1_500) {
        hedgeStarted = true;
        hedgeDone = true;
        if (primaryDone && lastFailure) finish(lastFailure);
        return;
      }
      hedgeStarted = true;
      startHedge(raceAc.signal).then((outcome) => {
        hedgeDone = true;
        if (settled) return;
        if (outcome.ok) {
          finish(outcome);
          return;
        }
        if (!outcome.cancelled) lastFailure = outcome;
        if (primaryDone) {
          finish(lastFailure || outcome);
        }
      });
    };

    startPrimary(raceAc.signal).then((outcome) => {
      primaryDone = true;
      if (settled) return;
      if (outcome.ok) {
        finish(outcome);
        return;
      }
      if (!outcome.cancelled) lastFailure = outcome;
      if (isNonRetryableAiError(outcome.status, outcome.message)) {
        finish(outcome);
        return;
      }
      if (!hedgeStarted) {
        // Primary failed early with a retryable error -> fire hedge immediately!
        launchHedge();
      } else if (hedgeDone) {
        finish(lastFailure || outcome);
      }
    });

    if (getRemainingMs() > hedgeDelayMs + 1_200) {
      hedgeTimer = setTimeout(launchHedge, hedgeDelayMs);
      if (typeof hedgeTimer.unref === 'function') hedgeTimer.unref();
    }
  });
}

// ==========================================
// IMAGE VALIDATION & MAGIC BYTES
// ==========================================

export function detectImageMimeFromBuffer(buf: Buffer, headerMime?: string): string | null {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a
  ) {
    return 'image/png';
  }
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') {
    return 'image/webp';
  }
  if (buf.subarray(4, 8).toString('ascii') === 'ftyp') {
    const brand = buf.subarray(8, 12).toString('ascii').toLowerCase();
    if (['heic', 'heix', 'hevc', 'mif1', 'msf1', 'heif'].includes(brand)) {
      return headerMime?.toLowerCase().includes('heif') ? 'image/heif' : 'image/heic';
    }
  }
  return null;
}

// ==========================================
// SERVER LRU CACHE, DEDUP & ORCHESTRATOR
// ==========================================

export interface ServerIntakeSuccess {
  ok: true;
  payload: {
    success: true;
    mode: ExtractionMode;
    confidence: 'high' | 'medium' | 'low';
    aiAvailable: true;
    sanitized: true;
    ocrAssisted: boolean;
    deepVerified: boolean;
    suggestedRotationCW?: 90 | 180 | 270;
    extracted: ExtractedWaybillDraft;
    populatedCount: number;
    uncertainFields: string[];
    warnings: string[];
    serverOcrConfidence?: number;
    aiMs?: number;
    ocrMs?: number;
    cached: boolean;
  };
}

export interface ServerIntakeFailure {
  ok: false;
  status: number;
  error: string;
}

const serverCache = new Map<string, { expiresAt: number; payload: ServerIntakeSuccess['payload'] }>();
const inFlightServerScans = new Map<string, Promise<ServerIntakeSuccess | ServerIntakeFailure>>();

function getCachedServerResult(key: string): ServerIntakeSuccess['payload'] | null {
  const hit = serverCache.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    serverCache.delete(key);
    return null;
  }
  serverCache.delete(key);
  serverCache.set(key, hit);
  return { ...hit.payload, cached: true };
}

function setCachedServerResult(key: string, payload: ServerIntakeSuccess['payload']): void {
  if (serverCache.size >= CACHE_MAX_ENTRIES) {
    const oldest = serverCache.keys().next().value;
    if (oldest) serverCache.delete(oldest);
  }
  serverCache.set(key, { expiresAt: Date.now() + CACHE_TTL_MS, payload: { ...payload, cached: false } });
}

function normalizeConfidence(raw: unknown): 'high' | 'medium' | 'low' {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    const score = raw > 1 ? raw / 100 : raw;
    if (score >= 0.85) return 'high';
    if (score >= 0.55) return 'medium';
    return 'low';
  }
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'high' || s === 'medium' || s === 'low') return s;
  const parsed = Number(s);
  if (s && Number.isFinite(parsed)) {
    const score = parsed > 1 ? parsed / 100 : parsed;
    if (score >= 0.85) return 'high';
    if (score >= 0.55) return 'medium';
    return 'low';
  }
  return 'medium';
}

function normalizeRotation(raw: unknown): 0 | 90 | 180 | 270 {
  const n = Number(raw);
  if (n === 90 || n === 180 || n === 270) return n;
  return 0;
}

function isValidCustomerPhone(phone: string): boolean {
  if (!phone) return false;
  const info = inspectNigerianPhone(phone);
  return info.isValidMobile || info.isValidLandline;
}

interface EvaluatedCandidate {
  raw: Record<string, unknown>;
  sanitized: SanitizeResult;
  confidence: 'high' | 'medium' | 'low';
  rotation: 0 | 90 | 180 | 270;
  tier: ModelTier;
  ocrAssisted: boolean;
  score: number;
  populated: number;
}

function scoreCandidate(
  sanitized: SanitizeResult,
  confidence: 'high' | 'medium' | 'low',
  tier: ModelTier,
  ocrAssisted: boolean
): number {
  const d = sanitized.draft;
  let score = countPopulatedDraftFields(d) * 10;
  if (d.senderPhone) score += isValidCustomerPhone(d.senderPhone) ? 13 : 3;
  if (d.receiverPhone) score += isValidCustomerPhone(d.receiverPhone) ? 13 : 3;
  if (d.driverPhone) score += isValidCustomerPhone(d.driverPhone) ? 5 : 1;
  if (d.senderName) score += 4;
  if (d.receiverName) score += 4;
  if (d.toCity) score += 5;
  if (d.fromCity) score += 4;
  if (d.fromCity && d.toCity && d.fromCity.toLowerCase() === d.toCity.toLowerCase()) score -= 10;
  if (d.waybillPrice) score += 3;
  if (sanitized.warnings.some((w) => /hotline/i.test(w))) score -= 6;
  score -= sanitized.uncertainFields.length * 3;
  if (sanitized.hasSuspectPhone) score -= 5;
  if (confidence === 'high') score += 8;
  else if (confidence === 'medium') score += 3;
  if (tier === 'deep') score += 5;
  if (ocrAssisted) score += 2;
  return score;
}

/**
 * Reconciles two AI-extracted candidates: supplements missing fields from
 * `secondary`, upgrades invalid/suspect phones to valid phones when `secondary`
 * read a clean number, drops redundant AI-only uncertainty on identical or
 * upgraded fields, and re-runs `sanitizeExtractedDraft` so every cross-field
 * warning and invariant (duplicate phones, price-without-status, same city) stays intact.
 */
function reconcileAiCandidates(
  primary: EvaluatedCandidate,
  secondary: EvaluatedCandidate,
  companyContext?: WaybillCompanyContext
): EvaluatedCandidate {
  const p = primary.sanitized.draft;
  const s = secondary.sanitized.draft;
  const merged: ExtractedWaybillDraft = { ...p };
  const upgradedKeys = new Set<string>();
  const agreedKeys = new Set<string>();

  const phoneKeys: Array<'senderPhone' | 'receiverPhone' | 'driverPhone'> = [
    'senderPhone',
    'receiverPhone',
    'driverPhone',
  ];
  for (const key of phoneKeys) {
    const pv = p[key].trim();
    const sv = s[key].trim();
    if (!pv && sv) {
      merged[key] = sv;
    } else if (pv && sv && pv === sv && isValidCustomerPhone(pv)) {
      agreedKeys.add(key);
    } else if (pv && sv && !isValidCustomerPhone(pv) && isValidCustomerPhone(sv) && !/^(0700|0800)/.test(sv)) {
      merged[key] = sv;
      upgradedKeys.add(key);
    }
  }

  const textKeys: Array<keyof ExtractedWaybillDraft> = [
    'senderName',
    'receiverName',
    'fromCity',
    'toCity',
    'description',
    'driverName',
    'vehicleNumber',
    'waybillPrice',
    'storekeepingPrice',
  ];
  for (const key of textKeys) {
    const pv = String(p[key] || '').trim();
    const sv = String(s[key] || '').trim();
    if (!pv && sv) {
      (merged as any)[key] = sv;
    } else if (pv && sv && pv.toLowerCase() === sv.toLowerCase()) {
      agreedKeys.add(key);
    }
  }

  if (!merged.waybillPaymentStatus && s.waybillPaymentStatus) {
    merged.waybillPaymentStatus = s.waybillPaymentStatus;
  }
  if (!merged.storekeepingPaymentStatus && s.storekeepingPaymentStatus) {
    merged.storekeepingPaymentStatus = s.storekeepingPaymentStatus;
  }
  if (merged.parcelCount <= 1 && s.parcelCount > 1) {
    merged.parcelCount = s.parcelCount;
  }

  const headerPhones = Array.from(
    new Set([
      ...(Array.isArray(primary.raw.detectedHeaderPhones) ? primary.raw.detectedHeaderPhones : []),
      ...(Array.isArray(secondary.raw.detectedHeaderPhones) ? secondary.raw.detectedHeaderPhones : []),
    ])
  );
  const detectedCompanyName =
    (typeof primary.raw.detectedCompanyName === 'string' && primary.raw.detectedCompanyName.trim()) ||
    (typeof secondary.raw.detectedCompanyName === 'string' && secondary.raw.detectedCompanyName.trim()) ||
    '';

  const rawAiUncertain = new Set<string>();
  const pAiUnc = Array.isArray(primary.raw.uncertainFields) ? primary.raw.uncertainFields.map(String) : [];
  const sAiUnc = Array.isArray(secondary.raw.uncertainFields) ? secondary.raw.uncertainFields.map(String) : [];
  for (const k of pAiUnc) {
    if (!upgradedKeys.has(k) && !agreedKeys.has(k)) rawAiUncertain.add(k);
  }
  for (const k of sAiUnc) {
    // Only carry secondary AI uncertainty for fields taken from secondary (not ones primary already read cleanly)
    const pVal = String((p as any)[k] || '').trim();
    if ((!pVal || upgradedKeys.has(k)) && !agreedKeys.has(k)) rawAiUncertain.add(k);
  }

  const resanitized = sanitizeExtractedDraft(
    {
      ...merged,
      detectedCompanyName,
      detectedHeaderPhones: headerPhones,
      uncertainFields: Array.from(rawAiUncertain),
    },
    [],
    companyContext
  );

  const ocrAssisted = primary.ocrAssisted || secondary.ocrAssisted;
  const tier: ModelTier = primary.tier === 'deep' || secondary.tier === 'deep' ? 'deep' : 'fast';
  const confidence: 'high' | 'medium' | 'low' =
    primary.confidence === 'high' || (primary.confidence === 'medium' && secondary.confidence === 'high')
      ? 'high'
      : primary.confidence;
  const rotation = primary.rotation || secondary.rotation;

  return {
    raw: primary.raw,
    sanitized: resanitized,
    confidence,
    rotation,
    tier,
    ocrAssisted,
    score: scoreCandidate(resanitized, confidence, tier, ocrAssisted),
    populated: countPopulatedDraftFields(resanitized.draft),
  };
}

export async function extractWaybillFromBuffer(params: {
  companyId: string;
  imageBuffer: Buffer;
  headerMimeType?: string;
  accuracyMode?: 'balanced' | 'deep';
  qualityFlag?: ImageQualityFlag;
  isRotatedPass?: boolean;
  companyContext?: WaybillCompanyContext;
  forceAiFailureForTest?: boolean;
}): Promise<ServerIntakeSuccess | ServerIntakeFailure> {
  const {
    companyId,
    imageBuffer,
    headerMimeType,
    accuracyMode = 'balanced',
    qualityFlag = 'ok',
    isRotatedPass = false,
    companyContext,
    forceAiFailureForTest = false,
  } = params;

  if (!Buffer.isBuffer(imageBuffer) || imageBuffer.length === 0) {
    return { ok: false, status: 400, error: 'No image data was received. Please select a waybill photo and try again.' };
  }
  if (imageBuffer.length > MAX_SERVER_WAYBILL_BYTES) {
    return { ok: false, status: 413, error: 'Waybill image exceeds the 12 MB upload limit.' };
  }

  const detectedMime = detectImageMimeFromBuffer(imageBuffer, headerMimeType);
  if (!detectedMime) {
    return {
      ok: false,
      status: 400,
      error: 'Unsupported or corrupted image file. Please select a JPG, PNG, or WebP waybill photograph.',
    };
  }

  if (forceAiFailureForTest) {
    return {
      ok: false,
      status: 503,
      error: 'AI waybill scanner is temporarily unavailable. Please try again shortly or enter details manually.',
    };
  }

  const digest = crypto.createHash('sha256').update(imageBuffer).digest('hex');
  const cacheKey = `${companyId}:${accuracyMode}:${isRotatedPass ? 'r' : 'i'}:${digest}`;

  const cached = getCachedServerResult(cacheKey);
  if (cached) {
    return { ok: true, payload: cached };
  }

  const existingInFlight = inFlightServerScans.get(cacheKey);
  if (existingInFlight) {
    const shared = await existingInFlight;
    if (shared.ok) {
      return { ok: true, payload: { ...shared.payload, cached: true } };
    }
    return shared;
  }

  const runPromise = runExtractionPipeline({
    companyId,
    digest,
    cacheKey,
    imageBuffer,
    detectedMime,
    accuracyMode,
    qualityFlag,
    isRotatedPass,
    companyContext,
  });

  inFlightServerScans.set(cacheKey, runPromise);
  try {
    return await runPromise;
  } finally {
    if (inFlightServerScans.get(cacheKey) === runPromise) {
      inFlightServerScans.delete(cacheKey);
    }
  }
}

async function runExtractionPipeline(params: {
  companyId: string;
  digest: string;
  cacheKey: string;
  imageBuffer: Buffer;
  detectedMime: string;
  accuracyMode: 'balanced' | 'deep';
  qualityFlag: ImageQualityFlag;
  isRotatedPass: boolean;
  companyContext?: WaybillCompanyContext;
}): Promise<ServerIntakeSuccess | ServerIntakeFailure> {
  const {
    companyId,
    digest,
    cacheKey,
    imageBuffer,
    detectedMime,
    accuracyMode,
    qualityFlag,
    isRotatedPass,
    companyContext,
  } = params;

  const totalAiStart = Date.now();
  const totalDeadlineMs =
    accuracyMode === 'deep'
      ? DEEP_DEADLINE_MS
      : isRotatedPass
        ? ROTATED_DEADLINE_MS
        : BALANCED_DEADLINE_MS;
  const deadlineAt = totalAiStart + totalDeadlineMs;
  const remainingMs = () => Math.max(0, deadlineAt - Date.now());

  const imageBase64 = imageBuffer.toString('base64');
  const systemInstruction = buildSystemInstruction(companyContext);
  const canRunTesseract = detectedMime !== 'image/heic' && detectedMime !== 'image/heif';

  let ocrPromise: Promise<OcrRunResult> | null = null;
  let lastOcrResult: OcrRunResult | null = null;
  const ensureOcrStarted = (): Promise<OcrRunResult> => {
    if (!ocrPromise) {
      ocrPromise = canRunTesseract
        ? runAuxiliaryTesseractOcr(imageBuffer, OCR_TIMEOUT_MS).then((res) => {
            lastOcrResult = res;
            return res;
          })
        : Promise.resolve({ ok: false, text: '', confidence: 0, elapsedMs: 0, error: 'HEIC skipped by OCR' });
    }
    return ocrPromise;
  };

  /**
   * Returns OCR text when already finished or within `maxWaitMs`. By default,
   * never stalls a Gemini call waiting for a cold Tesseract spawn unless
   * `allowColdWait` is true (used only when verifying a suspect phone length).
   */
  const peekOcrText = async (maxWaitMs = WARM_OCR_PEEK_MS, allowColdWait = false): Promise<string | undefined> => {
    if (!canRunTesseract) return undefined;
    const settledNow = lastOcrResult as OcrRunResult | null;
    if (settledNow) return settledNow.ok && settledNow.text ? settledNow.text : undefined;
    const active = ocrPromise;
    if (!active) return undefined;
    if (!allowColdWait && !ocrWorker && maxWaitMs > 0) return undefined;
    const settled = await Promise.race<OcrRunResult | null>([
      active,
      new Promise<null>((resolve) => {
        const t = setTimeout(() => resolve(null), maxWaitMs);
        if (typeof t.unref === 'function') t.unref();
      }),
    ]);
    return settled && settled.ok && settled.text ? settled.text : undefined;
  };

  const evaluate = (
    data: Record<string, unknown>,
    tier: ModelTier,
    ocrAssisted: boolean
  ): EvaluatedCandidate => {
    const sanitized = sanitizeExtractedDraft(data, [], companyContext);
    const confidence = normalizeConfidence(data.confidence);
    const rotation = normalizeRotation(data.orientationDegreesCW);
    const populated = countPopulatedDraftFields(sanitized.draft);
    return {
      raw: data,
      sanitized,
      confidence,
      rotation,
      tier,
      ocrAssisted,
      score: scoreCandidate(sanitized, confidence, tier, ocrAssisted),
      populated,
    };
  };

  let lastAiError = { status: 502, message: 'AI extraction service encountered a temporary error.' };
  let best: EvaluatedCandidate | null = null;

  if (accuracyMode === 'deep') {
    // Explicit Deep Re-Scan: run gemini-4-hydrogen + parallel lazy OCR;
    // hedge with high-res OCR-assisted gemini-3.5-flash-lite at 3.0s (or immediately on failure).
    if (canRunTesseract) ensureOcrStarted();

    const winner = await raceWithHedge({
      hedgeDelayMs: DEEP_HEDGE_DELAY_MS,
      getRemainingMs: remainingMs,
      startPrimary: (signal) =>
        runGeminiModel({
          tier: 'deep',
          imageBase64,
          mimeType: detectedMime,
          systemInstruction,
          timeoutMs: Math.min(DEEP_CALL_TIMEOUT_MS, remainingMs()),
          qualityFlag,
          highResolution: true,
          signal,
        }),
      startHedge: async (signal) => {
        const ocrHint = await peekOcrText(WARM_OCR_PEEK_MS);
        return runGeminiModel({
          tier: 'fast',
          imageBase64,
          mimeType: detectedMime,
          systemInstruction,
          timeoutMs: Math.min(FAST_CALL_TIMEOUT_MS, remainingMs()),
          qualityFlag,
          highResolution: true,
          ocrHint,
          signal,
        });
      },
    });

    if (winner.ok) {
      best = evaluate(winner.data, winner.tier, winner.ocrAssisted);
    } else {
      lastAiError = { status: winner.status || 502, message: winner.message || lastAiError.message };
    }
  } else {
    // Balanced mode: fast gemini-3.5-flash-lite with high-res vision enabled
    // (empirically identical ~1.2s latency at <=1024px and sharper on repeated digits)
    // and NO eager OCR. Hedges at 2.4s on stalls OR immediately on early retryable failure.
    const first = await raceWithHedge({
      hedgeDelayMs: FAST_HEDGE_DELAY_MS,
      getRemainingMs: remainingMs,
      startPrimary: (signal) =>
        runGeminiModel({
          tier: 'fast',
          imageBase64,
          mimeType: detectedMime,
          systemInstruction,
          timeoutMs: Math.min(FAST_CALL_TIMEOUT_MS, remainingMs()),
          qualityFlag,
          highResolution: true,
          signal,
        }),
      startHedge: async (signal) => {
        const ocrHint = ocrWorker && canRunTesseract ? await (ensureOcrStarted(), peekOcrText(WARM_OCR_PEEK_MS)) : undefined;
        return runGeminiModel({
          tier: 'fast',
          imageBase64,
          mimeType: detectedMime,
          systemInstruction,
          timeoutMs: Math.min(FAST_CALL_TIMEOUT_MS, remainingMs()),
          qualityFlag,
          highResolution: true,
          ocrHint,
          signal,
        });
      },
    });

    let shouldEscalate = false;
    let isLightVerifyOnly = false;
    let verifyNote: string | undefined;

    if (first.ok) {
      const eval1 = evaluate(first.data, first.tier, first.ocrAssisted);
      best = eval1;

      const d1 = eval1.sanitized.draft;
      const isTinyBlankImage = imageBuffer.length < 1_500 && eval1.populated === 0;
      // Never waste time escalating a sideways/upside-down image — let the client rotate upright first
      const willRotateFirst = !isRotatedPass && eval1.rotation !== 0 && eval1.populated >= 1;
      const missingBothPhones = !d1.senderPhone && !d1.receiverPhone && eval1.populated >= 1;
      const suspiciousZero = eval1.populated === 0 && imageBuffer.length >= 6_000;
      const sameOriginDest =
        Boolean(d1.fromCity) && Boolean(d1.toCity) && d1.fromCity.toLowerCase() === d1.toCity.toLowerCase();
      const suspectDegradedPhone = eval1.sanitized.hasSuspectPhone && qualityFlag !== 'ok' && eval1.populated >= 2;
      const suspectCrispPhoneWithHeadroom =
        eval1.sanitized.hasSuspectPhone && qualityFlag === 'ok' && eval1.populated >= 3 && remainingMs() >= 6_000;

      if (!isTinyBlankImage && !willRotateFirst && remainingMs() >= MIN_ESCALATION_BUDGET_MS) {
        if (suspiciousZero || eval1.confidence === 'low' || missingBothPhones || sameOriginDest) {
          shouldEscalate = true;
          if (sameOriginDest) {
            verifyNote = `VERIFICATION: First pass gave identical origin and destination ("${d1.fromCity}"). Re-check FROM/Origin vs TO/Destination labels carefully.`;
          } else if (missingBothPhones) {
            verifyNote = 'VERIFICATION: First pass missed both sender and receiver phone numbers. Inspect every line carefully for any 10-11 digit phone numbers.';
          }
        } else if (suspectDegradedPhone || suspectCrispPhoneWithHeadroom) {
          shouldEscalate = true;
          isLightVerifyOnly = true;
          const suspectList = (['senderPhone', 'receiverPhone', 'driverPhone'] as const)
            .filter((k) => {
              const v = d1[k];
              return v && !isValidCustomerPhone(v);
            })
            .map((k) => `${k}="${d1[k]}" (${d1[k].replace(/\D/g, '').length} digits)`);
          if (suspectList.length > 0) {
            verifyNote = `VERIFICATION: First pass read suspect phone(s): ${suspectList.join(', ')}. Re-read each digit pixel-by-pixel and count all digits carefully — watch closely for dropped or doubled repeated digits (e.g. 00, 11, 22, 33, 44, 55, 66, 77, 88, 99). Only change a number if the image actually shows a different digit; if genuinely 10 digits, keep the exact 10 digits.`;
          }
        }
      }
    } else {
      lastAiError = { status: first.status || 502, message: first.message || lastAiError.message };
      if (!isNonRetryableAiError(first.status, first.message) && remainingMs() >= MIN_ESCALATION_BUDGET_MS) {
        shouldEscalate = true;
      }
    }

    if (shouldEscalate) {
      if (canRunTesseract) ensureOcrStarted();
      // For suspect-phone verification, allow a bounded OCR wait so an independent digit reading assists Gemini
      const ocrWaitMs =
        isLightVerifyOnly && remainingMs() >= 4_500 ? SUSPECT_OCR_PEEK_MS : WARM_OCR_PEEK_MS;
      const ocrHint = await peekOcrText(ocrWaitMs, isLightVerifyOnly && remainingMs() >= 4_500);
      const escBudget = Math.min(
        isLightVerifyOnly ? SUSPECT_VERIFY_TIMEOUT_MS : DEEP_CALL_TIMEOUT_MS,
        remainingMs()
      );
      const escAc = new AbortController();

      const candidates: Array<Promise<ModelCallOutcome>> = [
        runGeminiModel({
          tier: 'deep',
          imageBase64,
          mimeType: detectedMime,
          systemInstruction,
          timeoutMs: escBudget,
          qualityFlag,
          highResolution: true,
          ocrHint,
          verifyNote,
          signal: escAc.signal,
        }),
        runGeminiModel({
          tier: 'fast',
          imageBase64,
          mimeType: detectedMime,
          systemInstruction,
          timeoutMs: Math.min(FAST_CALL_TIMEOUT_MS, escBudget),
          qualityFlag,
          highResolution: true,
          ocrHint,
          verifyNote,
          signal: escAc.signal,
        }),
      ];

      const second = await firstSuccessfulOutcome(candidates, () => escAc.abort());
      escAc.abort();

      if (second.ok) {
        const eval2 = evaluate(second.data, second.tier, second.ocrAssisted);
        if (!best) {
          best = eval2;
        } else if (eval2.score >= best.score) {
          best = best.populated > 0 ? reconcileAiCandidates(eval2, best, companyContext) : eval2;
        } else if (eval2.populated > 0) {
          best = reconcileAiCandidates(best, eval2, companyContext);
        }
      } else if (!best) {
        lastAiError = { status: second.status || lastAiError.status, message: second.message || lastAiError.message };
      }
    }
  }

  if (!best) {
    return {
      ok: false,
      status: lastAiError.status,
      error: `${lastAiError.message} Please try again or enter details manually.`,
    };
  }

  const finalDraft = best.sanitized.draft;
  const populatedCount = countPopulatedDraftFields(finalDraft);
  const deepVerified = best.tier === 'deep';
  const ocrAssisted = best.ocrAssisted;
  const uncertain = best.sanitized.uncertainFields;

  // Suggest upright rotation re-scan if sideways/upside-down and accuracy can benefit
  // (always suggest for 180° upside-down photos where repeated 6/8/9 digits are easily swapped)
  const suggestedRotationCW: 90 | 180 | 270 | undefined =
    !isRotatedPass &&
    best.rotation !== 0 &&
    (best.rotation === 180 ||
      best.confidence !== 'high' ||
      best.sanitized.hasSuspectPhone ||
      uncertain.length > 0 ||
      populatedCount < 5)
      ? best.rotation
      : undefined;

  const mode: ExtractionMode = deepVerified
    ? 'ai_verified'
    : ocrAssisted
      ? 'ai_vision_ocr'
      : 'ai_fast';

  const settledOcr = lastOcrResult as OcrRunResult | null;

  const payload: ServerIntakeSuccess['payload'] = {
    success: true,
    mode,
    confidence: best.confidence,
    aiAvailable: true,
    sanitized: true,
    ocrAssisted,
    deepVerified,
    suggestedRotationCW,
    extracted: finalDraft,
    populatedCount,
    uncertainFields: uncertain,
    warnings: best.sanitized.warnings,
    serverOcrConfidence: ocrAssisted && settledOcr?.ok ? settledOcr.confidence : undefined,
    aiMs: Date.now() - totalAiStart,
    ocrMs: ocrAssisted && settledOcr ? settledOcr.elapsedMs : undefined,
    cached: false,
  };

  if (populatedCount > 0) {
    setCachedServerResult(cacheKey, payload);
    if (accuracyMode === 'deep' && !isRotatedPass) {
      setCachedServerResult(`${companyId}:balanced:i:${digest}`, payload);
    }
  }

  return { ok: true, payload };
}
