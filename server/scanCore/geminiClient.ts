/**
 * STOQWISE ScanCore — Dedicated Gemini 3.5 Flash-Lite Vision Client
 *
 * Uses `@google/genai` Interactions API (`ai.interactions.create`) strictly
 * with `gemini-3.5-flash-lite` (no silent substitution to another model).
 * Combines:
 * - High-resolution vision (`resolution: 'high'`)
 * - Strict JSON Schema `response_format` (faster & zero malformed fields)
 * - Instructions placed inside `input` (avoids system_instruction latency penalty)
 * - Default minimal thinking on pass 1 for sub-second-class speed on clean slips
 * - Dedicated targeted verification prompt for selective 2nd pass on conflicts/risks
 */

import { GoogleGenAI } from '@google/genai';
import type {
  ScanCompanyContext,
  ScanConflict,
  ScanImageCondition,
  ScanOcrSignal,
  ScanRawAiExtraction,
  ScanWaybillFields,
} from '../../src/scanCore/types.ts';

export const SCANCORE_MODEL = 'gemini-3.5-flash-lite';

let cachedKey = '';
let cachedClient: GoogleGenAI | null = null;

export function getScanGeminiClient(): GoogleGenAI | null {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) return null;
  if (cachedClient && cachedKey === apiKey) return cachedClient;
  cachedKey = apiKey;
  cachedClient = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
  return cachedClient;
}

const WAYBILL_RESPONSE_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    orientationDegreesCW: { type: 'integer', enum: [0, 90, 180, 270] },
    confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
    detectedHeaderPhones: { type: 'array', items: { type: 'string' } },
    senderName: { type: 'string' },
    senderPhone: { type: 'string' },
    receiverName: { type: 'string' },
    receiverPhone: { type: 'string' },
    originLocation: { type: 'string' },
    destinationLocation: { type: 'string' },
    parcelDescription: { type: 'string' },
    outerPackageCount: { type: 'integer' },
    driverName: { type: 'string' },
    driverPhone: { type: 'string' },
    vehicleNumber: { type: 'string' },
    paymentStamps: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          label: { type: 'string' },
          color: { type: 'string' },
          appliesTo: { type: 'string', enum: ['waybill', 'storekeeping', 'other'] },
        },
        required: ['label', 'color', 'appliesTo'],
      },
    },
    waybillPaymentStatus: { type: 'string', enum: ['paid', 'not_paid', 'unmarked'] },
    waybillAmount: { type: 'string' },
    storekeepingPaymentStatus: { type: 'string', enum: ['paid', 'not_paid', 'unmarked'] },
    storekeepingAmount: { type: 'string' },
    uncertainFields: { type: 'array', items: { type: 'string' } },
  },
  required: [
    'orientationDegreesCW',
    'confidence',
    'senderName',
    'senderPhone',
    'receiverName',
    'receiverPhone',
    'originLocation',
    'destinationLocation',
    'parcelDescription',
    'outerPackageCount',
    'waybillPaymentStatus',
    'waybillAmount',
    'storekeepingPaymentStatus',
    'storekeepingAmount',
    'uncertainFields',
  ],
};

function buildCompanyHint(companyContext?: ScanCompanyContext): string {
  const parts: string[] = [];
  if (companyContext?.companyName) parts.push(`Company: "${companyContext.companyName}"`);
  if (companyContext?.companyPhones?.length) {
    parts.push(`Company hotlines (DO NOT put in sender/receiver/driver phone): ${companyContext.companyPhones.slice(0, 6).join(', ')}`);
  }
  if (companyContext?.branchCities?.length) {
    parts.push(`Branches: ${companyContext.branchCities.slice(0, 12).join(', ')}`);
  }
  return parts.length ? `\nCONTEXT: ${parts.join(' | ')}` : '';
}

function buildConditionNote(condition: ScanImageCondition): string {
  switch (condition) {
    case 'dim':
      return '\nIMAGE: Dim lighting. Copy visible characters verbatim; put unreadable fields in uncertainFields.';
    case 'shadowed':
      return '\nIMAGE: Shadows present. Copy visible characters in shaded areas verbatim; do not guess.';
    case 'blurry':
      return '\nIMAGE: Soft focus. Copy only digits/letters clearly visible; mark doubtful keys in uncertainFields.';
    case 'low_contrast':
      return '\nIMAGE: Faded ink. Copy visible characters verbatim without filling in missing letters.';
    case 'noisy':
      return '\nIMAGE: Grainy texture. Copy exact visible digits without guessing.';
    default:
      return '';
  }
}

export function buildPrimaryPrompt(
  condition: ScanImageCondition,
  companyContext?: ScanCompanyContext,
  isRotatedPass = false
): string {
  return `LITERAL WAYBILL TRANSCRIBER. Return JSON by COPYING text EXACTLY as printed or handwritten, character for character. Do NOT interpret, guess, autocorrect, rewrite, expand, or standardize spellings or names. Use "" if absent or unreadable.
- senderName / receiverName: Copy EXACT name written after S, (S), S/N (when followed by a name), Sender, From OR R, (R), Receiver, Reciever, To. Keep initials verbatim (e.g. "S. Okonkwo"). Exclude only the label itself, phone numbers, cities, and transport company header names.
- senderPhone / receiverPhone / driverPhone: Copy EXACT digits written. Strip label (S/P, R/P, Tel, Phone). Convert leading +234 to 0 only. Ignore company header/hotline/care numbers (list those in detectedHeaderPhones).
- originLocation / destinationLocation: Copy EXACT origin and destination/delivery text written. Do NOT include a person's name (if "John Okoro, Lagos" appears under To, put "John Okoro" in receiverName and "Lagos" in destinationLocation).
- parcelDescription: Copy EXACT goods/items/quantities text written. Do NOT include city, state, park, address, or person name.
- outerPackageCount: Outer package count integer only (never multiply inner counts like "1 carton (24 pcs)" -> 1; default 1 if unstated).
- driverName / driverPhone / vehicleNumber: Copy verbatim only if explicitly written on the slip.
- Payment & stamps (waybill/freight vs storekeeping strictly separate): Emit paymentStamps only when stamps exist. Explicit PAID/SETTLED/CLEARED/P.I.F => status="paid", amount="". Explicit UNPAID/NOT PAID/TO PAY/POD/COD/OWING/DUE => status="not_paid". Amount printed alone (e.g. "N2000") => status="not_paid", copy exact digits. Absent => "unmarked", "".
- orientationDegreesCW: 0 upright, else 90/180/270 clockwise to make upright.${isRotatedPass ? ' Already rotated upright.' : ''}
- uncertainFields: field keys genuinely illegible or smudged.${buildConditionNote(condition)}${buildCompanyHint(companyContext)}`;
}

export function buildVerificationPrompt(
  draft: ScanWaybillFields,
  ocr: ScanOcrSignal | null,
  conflicts: ScanConflict[],
  reasons: string[],
  companyContext?: ScanCompanyContext
): string {
  const conflictLines = conflicts.length
    ? `\nCONFLICTS:\n${conflicts.map((c) => `- ${c.field}: pass1="${c.geminiValue}" vs OCR="${c.ocrValue}"`).join('\n')}`
    : '';
  const ocrLine = ocr?.ok && ocr.text
    ? `\nOCR REF (image pixels win):\n${ocr.text.slice(0, 900)}`
    : '';
  return `RE-READ pixels VERBATIM (${reasons.join(', ')}). Copy exact characters written — do NOT interpret, guess, or autocorrect.
Pass1: ${JSON.stringify({
    s: draft.senderName,
    sp: draft.senderPhone,
    r: draft.receiverName,
    rp: draft.receiverPhone,
    from: draft.fromCity,
    to: draft.toCity,
    desc: draft.description,
    qty: draft.parcelCount,
    drv: draft.driverName,
    dp: draft.driverPhone,
    veh: draft.vehicleNumber,
    wb: `${draft.waybillPaymentStatus || 'unmarked'}:${draft.waybillPrice}`,
    sk: `${draft.storekeepingPaymentStatus || 'unmarked'}:${draft.storekeepingPrice}`,
  })}${conflictLines}${ocrLine}
Verify every digit and letter strictly against the image pixels. Keep S/R names free of cities, locations free of names, description free of addresses, waybill and storekeeping stamps separate (PAID => amount=""; printed amount alone => not_paid). Return corrected literal JSON; mark genuinely illegible keys in uncertainFields.${buildCompanyHint(companyContext)}`;
}

export interface GeminiCallSuccess {
  ok: true;
  data: ScanRawAiExtraction;
  elapsedMs: number;
}

export interface GeminiCallFailure {
  ok: false;
  status: number;
  message: string;
  elapsedMs: number;
  retryable: boolean;
}

export type GeminiCallResult = GeminiCallSuccess | GeminiCallFailure;

function extractOutputText(interaction: any): string {
  if (!interaction) return '';
  if (typeof interaction.output_text === 'string' && interaction.output_text.trim()) {
    return interaction.output_text.trim();
  }
  const outputs = Array.isArray(interaction.outputs) ? interaction.outputs : [];
  for (let i = outputs.length - 1; i >= 0; i--) {
    const out = outputs[i];
    if (typeof out?.text === 'string' && out.text.trim()) return out.text.trim();
    if (Array.isArray(out?.content)) {
      for (const block of out.content) {
        if (typeof block?.text === 'string' && block.text.trim()) return block.text.trim();
      }
    }
  }
  return '';
}

function parseJsonStrict(text: string): ScanRawAiExtraction {
  const cleaned = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  try {
    const parsed = JSON.parse(cleaned);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as ScanRawAiExtraction;
  } catch {
    // Fall back to outer brace slice if stray wrapper characters occurred
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start !== -1 && end > start) {
      const sliced = JSON.parse(cleaned.slice(start, end + 1));
      if (sliced && typeof sliced === 'object' && !Array.isArray(sliced)) return sliced as ScanRawAiExtraction;
    }
  }
  throw new Error('AI returned malformed JSON.');
}

function classifyError(err: unknown): { status: number; message: string; retryable: boolean } {
  const rawMsg = err instanceof Error ? err.message : String(err || 'AI request failed');
  const statusMatch = (err as any)?.status ?? (err as any)?.statusCode ?? null;
  if (statusMatch === 429 || /\b429\b|quota|rate[_\s-]*limit|resource[_\s-]*exhausted/i.test(rawMsg)) {
    return {
      status: 429,
      message: 'AI scanning service is temporarily busy (rate limit reached). Please wait a few seconds and retry.',
      retryable: true,
    };
  }
  if (/timed? out|timeout|aborted/i.test(rawMsg)) {
    return {
      status: 504,
      message: 'Waybill scan took too long to respond. Please check your connection and retry.',
      retryable: true,
    };
  }
  if (statusMatch === 503 || /\b503\b|unavailable|overloaded/i.test(rawMsg)) {
    return {
      status: 503,
      message: 'AI scanning service is momentarily unavailable. Please retry in a moment.',
      retryable: true,
    };
  }
  if (/api[_\s-]*key|unauthorized|permission|401|403/i.test(rawMsg)) {
    return {
      status: 503,
      message: 'AI scanning service credentials are not properly configured on the server.',
      retryable: false,
    };
  }
  return {
    status: 502,
    message: 'Could not read the AI scanner response. Please retry.',
    retryable: true,
  };
}

export async function callGeminiFlashLite(params: {
  imageBase64: string;
  mimeType: string;
  prompt: string;
  timeoutMs: number;
  parentSignal?: AbortSignal;
}): Promise<GeminiCallResult> {
  const startedAt = Date.now();
  const client = getScanGeminiClient();
  if (!client) {
    return {
      ok: false,
      status: 503,
      message: 'AI scanner is not configured on this server (missing GEMINI_API_KEY).',
      elapsedMs: 0,
      retryable: false,
    };
  }
  if (params.parentSignal?.aborted || params.timeoutMs <= 0) {
    return {
      ok: false,
      status: 504,
      message: 'Scan timed out before the AI request could finish.',
      elapsedMs: 0,
      retryable: true,
    };
  }

  const ac = new AbortController();
  let timedOut = false;
  const onParentAbort = () => ac.abort();
  params.parentSignal?.addEventListener('abort', onParentAbort, { once: true });
  const timer = setTimeout(() => {
    timedOut = true;
    ac.abort();
  }, params.timeoutMs);
  if (typeof timer.unref === 'function') timer.unref();

  try {
    const interaction = await client.interactions.create(
      {
        model: SCANCORE_MODEL,
        store: false,
        input: [
          {
            type: 'image',
            mime_type: params.mimeType,
            data: params.imageBase64,
            resolution: 'high',
          },
          {
            type: 'text',
            text: params.prompt,
          },
        ],
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: WAYBILL_RESPONSE_SCHEMA,
        },
      } as any,
      {
        timeout_ms: params.timeoutMs,
        fetch_options: { signal: ac.signal },
        maxRetries: 0,
      } as any
    );

    const text = extractOutputText(interaction);
    if (!text) {
      return {
        ok: false,
        status: 502,
        message: 'AI scanner returned an empty response. Please retry.',
        elapsedMs: Date.now() - startedAt,
        retryable: true,
      };
    }

    const parsed = parseJsonStrict(text);
    return {
      ok: true,
      data: parsed,
      elapsedMs: Date.now() - startedAt,
    };
  } catch (err) {
    const elapsedMs = Date.now() - startedAt;
    if (timedOut) {
      return {
        ok: false,
        status: 504,
        message: 'Waybill scan took too long to respond. Please check your connection and retry.',
        elapsedMs,
        retryable: true,
      };
    }
    const info = classifyError(err);
    return {
      ok: false,
      status: info.status,
      message: info.message,
      elapsedMs,
      retryable: info.retryable,
    };
  } finally {
    clearTimeout(timer);
    params.parentSignal?.removeEventListener('abort', onParentAbort);
  }
}
