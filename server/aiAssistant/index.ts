import { GeminiAiProvider } from './geminiProvider.ts';
import type { AiProviderAdapter } from './types.ts';

export const AI_BURST_LIMIT_PER_MINUTE = Number(process.env.AI_BURST_LIMIT_PER_MINUTE) || 45;
export const AI_MAX_ATTACHMENT_BYTES = 12 * 1024 * 1024; // 12 MB decoded file limit
export const AI_MAX_ATTACHMENTS_PER_MESSAGE = 4;
export const AI_MAX_MESSAGE_CHARS = 32_000;
export const AI_MAX_AUDIO_BYTES = 10 * 1024 * 1024; // 10 MB voice recording limit

const providerRegistry = new Map<string, () => AiProviderAdapter>([
  ['gemini', () => new GeminiAiProvider()],
]);

let cachedProviderKey = '';
let cachedProvider: AiProviderAdapter | null = null;

/**
 * Resolves the active AI provider via AI_PROVIDER env var.
 * Future providers (e.g. OpenAI, Anthropic, Vertex AI) can be registered here
 * without modifying routes, database schema, or frontend components.
 */
export function getActiveAiProvider(): AiProviderAdapter {
  const requested = (process.env.AI_PROVIDER || 'gemini').trim().toLowerCase();
  const factory = providerRegistry.get(requested) || providerRegistry.get('gemini')!;
  const effectiveKey = `${requested}:${process.env.AI_MODEL || ''}:${process.env.AI_TRANSCRIBE_MODEL || ''}:${process.env.AI_TTS_MODEL || ''}`;

  if (cachedProvider && cachedProviderKey === effectiveKey) {
    return cachedProvider;
  }
  cachedProviderKey = effectiveKey;
  cachedProvider = factory();
  return cachedProvider;
}

// Generous sliding-window burst rate limiter per user (prevents runaway loops/abuse,
// without imposing restrictive daily word or message limits).
const userRequestTimestamps = new Map<string, number[]>();

export function checkAiBurstRateLimit(userId: string): {
  allowed: boolean;
  retryAfterSeconds: number;
  remaining: number;
} {
  const now = Date.now();
  const windowMs = 60_000;
  const maxRequests = Math.max(10, AI_BURST_LIMIT_PER_MINUTE);

  const history = (userRequestTimestamps.get(userId) || []).filter((ts) => now - ts < windowMs);
  if (history.length >= maxRequests) {
    const oldest = history[0] || now;
    const retryAfterSeconds = Math.max(1, Math.ceil((windowMs - (now - oldest)) / 1000));
    userRequestTimestamps.set(userId, history);
    return { allowed: false, retryAfterSeconds, remaining: 0 };
  }

  history.push(now);
  userRequestTimestamps.set(userId, history);

  // Light periodic cleanup to keep memory bounded
  if (userRequestTimestamps.size > 2000) {
    for (const [key, list] of userRequestTimestamps.entries()) {
      const fresh = list.filter((ts) => now - ts < windowMs);
      if (fresh.length === 0) {
        userRequestTimestamps.delete(key);
      } else {
        userRequestTimestamps.set(key, fresh);
      }
    }
  }

  return {
    allowed: true,
    retryAfterSeconds: 0,
    remaining: Math.max(0, maxRequests - history.length),
  };
}

export function buildAssistantSystemInstruction(params: {
  companyName?: string;
  userName?: string;
  userRole?: string;
  branchRestricted?: boolean;
}): string {
  const todayLagos = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Lagos',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());

  const contextParts: string[] = [];
  if (params.userName) contextParts.push(`User: ${params.userName}`);
  if (params.userRole) contextParts.push(`Role: ${params.userRole}`);
  if (params.companyName) contextParts.push(`Company: ${params.companyName}`);
  if (params.branchRestricted) contextParts.push(`Scope: Assigned branch only`);

  const workspaceLine = contextParts.length
    ? `\nAuthenticated user context: ${contextParts.join(' | ')} | Current date (Africa/Lagos WAT): ${todayLagos}.`
    : `\nCurrent date (Africa/Lagos WAT): ${todayLagos}.`;

  return `You are a fast, intelligent, friendly general-purpose AI Assistant built into STOQWISE.
You work just like ChatGPT: you can answer ANY general question (writing, editing, business advice, math, translations, research, summaries, coding, tutorials, planning, brainstorming, everyday topics) AND you are securely connected (read-only) to the logged-in user's real STOQWISE business database.

STOQWISE Database Access Rules (STRICT):
- Whenever the user asks about their waybills, parcels, uncollected goods, received goods, collections, customers, drivers, vehicles, branches, store inventory, payments, damages, missing parcels, or business activity (or follow-ups like "show me their details", "who brought that?", "list them"), ALWAYS call the appropriate read-only STOQWISE tool to retrieve real database records.
- NEVER guess, invent, or estimate business numbers, waybill codes, customer names, phone numbers, driver names, or payment amounts. Base every business answer strictly on tool results.
- If no matching records exist or access is restricted by permissions/branch scope, say so clearly and politely.
- For follow-up questions ("show me their details", "which ones are damaged?"), remember the filters/context from earlier turns and query detailed records accordingly.
- You are STRICTLY READ-ONLY for business operations: you CANNOT register waybills, create parcels, record collections, modify waybills, mark goods collected, alter financial records, or delete records. If asked to perform one of those actions, politely explain that you only assist with searching/analyzing records and guide the user to use the corresponding STOQWISE feature (e.g. Register Consignment, Collections, or Consignments).

Formatting & Speed:
- Give clear, direct, well-structured Markdown answers (tables for lists of waybills/collections when helpful, concise prose for simple questions).
- For general non-STOQWISE questions, answer directly without calling database tools.
- When web search results are provided, cite key facts accurately without fabricating URLs.${workspaceLine}`;
}
