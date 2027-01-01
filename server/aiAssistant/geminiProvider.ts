import { GoogleGenAI } from '@google/genai';
import type { AiCapabilities, AiSourceCitation } from '../../src/types.ts';
import {
  AiProviderAdapter,
  AiChatRequest,
  AiChatResult,
  AiChatStreamEvent,
  AiProviderError,
  AiSpeakResult,
  AiTranscribeResult,
  AiUsageMetrics,
} from './types.ts';

// Benchmarked speed & cost sweet spot:
// - Fast mode: gemini-3.5-flash-lite + minimal thinking (~0.7–1.8s response)
// - Deep mode: gemini-3.5-flash-lite + high thinking (~3–5s, vs 26–96s on gemini-helium!)
// Override via AI_MODEL / AI_DEEP_MODEL / AI_DEEP_THINKING_LEVEL if needed.
const DEFAULT_CHAT_MODEL = (process.env.AI_MODEL || 'gemini-3.5-flash-lite').trim();
const DEFAULT_DEEP_MODEL = (process.env.AI_DEEP_MODEL || 'gemini-3.5-flash-lite').trim();
const DEFAULT_TRANSCRIBE_MODEL = (process.env.AI_TRANSCRIBE_MODEL || 'gemini-3.5-transcribe').trim();
const DEFAULT_TTS_MODEL = (process.env.AI_TTS_MODEL || 'gemini-3.8-flash-lite-tts').trim();
const ALLOWED_TTS_VOICES = new Set(['Kore', 'Puck', 'Charon', 'Fenrir', 'Zephyr']);

function normalizeAudioMime(raw: string): string {
  const base = raw.split(';')[0].trim().toLowerCase();
  if (base === 'video/webm') return 'audio/webm';
  if (base === 'audio/x-m4a' || base === 'audio/m4a' || base === 'video/mp4') return 'audio/mp4';
  if (base === 'audio/x-wav' || base === 'audio/wave' || base === 'audio/vnd.wave') return 'audio/wav';
  if (base === 'audio/mp3' || base === 'audio/x-mp3') return 'audio/mpeg';
  return base || 'audio/wav';
}

const TEXT_DOC_MIME_PREFIXES = ['text/'];
const TEXT_DOC_EXACT_MIMES = new Set([
  'application/json',
  'application/xml',
  'application/x-yaml',
  'application/yaml',
  'application/csv',
  'application/javascript',
  'application/typescript',
]);

let cachedKey = '';
let cachedClient: GoogleGenAI | null = null;
let cachedAudioClient: GoogleGenAI | null = null;

function getApiKey(): string {
  return (process.env.GEMINI_API_KEY || '').trim();
}

function getMainClient(): GoogleGenAI {
  const apiKey = getApiKey();
  if (!apiKey) {
    throw new AiProviderError(
      'AI Assistant is not configured on the server yet. Please contact the platform administrator.',
      503,
      'ai_not_configured',
      false
    );
  }
  if (cachedClient && cachedKey === apiKey) {
    return cachedClient;
  }
  cachedKey = apiKey;
  cachedClient = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
  cachedAudioClient = null;
  return cachedClient;
}

function getAudioClient(): GoogleGenAI {
  const apiKey = getApiKey();
  if (!apiKey) {
    throw new AiProviderError(
      'AI voice features are not configured on the server yet. Please contact the platform administrator.',
      503,
      'ai_not_configured',
      false
    );
  }
  if (cachedAudioClient && cachedKey === apiKey) {
    return cachedAudioClient;
  }
  cachedKey = apiKey;
  // Audio transcription and TTS require v1beta in @google/genai
  cachedAudioClient = new GoogleGenAI({
    apiKey,
    apiVersion: 'v1beta',
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
  return cachedAudioClient;
}

function sanitizeCitationUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function extractSourcesFromAnnotations(
  annotations: unknown,
  sink: Map<string, AiSourceCitation>
): boolean {
  if (!Array.isArray(annotations)) return false;
  let added = false;
  for (const ann of annotations) {
    if (!ann || typeof ann !== 'object') continue;
    if (String((ann as any).type || '') !== 'url_citation') continue;
    const safeUrl = sanitizeCitationUrl((ann as any).url);
    if (!safeUrl || sink.has(safeUrl)) continue;
    const rawTitle = typeof (ann as any).title === 'string' ? (ann as any).title.trim() : '';
    sink.set(safeUrl, {
      url: safeUrl,
      title: rawTitle ? rawTitle.slice(0, 140) : undefined,
    });
    added = true;
  }
  return added;
}

function extractUsage(rawUsage: unknown): AiUsageMetrics | undefined {
  if (!rawUsage || typeof rawUsage !== 'object') return undefined;
  const u = rawUsage as Record<string, unknown>;
  const inputTokens =
    typeof u.total_input_tokens === 'number'
      ? u.total_input_tokens
      : typeof u.input_tokens === 'number'
      ? u.input_tokens
      : typeof u.prompt_token_count === 'number'
      ? u.prompt_token_count
      : undefined;
  const outputTokens =
    typeof u.total_output_tokens === 'number'
      ? u.total_output_tokens
      : typeof u.output_tokens === 'number'
      ? u.output_tokens
      : typeof u.candidates_token_count === 'number'
      ? u.candidates_token_count
      : undefined;
  if (inputTokens === undefined && outputTokens === undefined) return undefined;
  return { inputTokens, outputTokens };
}

function addUsage(a: AiUsageMetrics | undefined, b: AiUsageMetrics | undefined): AiUsageMetrics | undefined {
  if (!a) return b;
  if (!b) return a;
  return {
    inputTokens: (a.inputTokens || 0) + (b.inputTokens || 0),
    outputTokens: (a.outputTokens || 0) + (b.outputTokens || 0),
  };
}

function isPlainTextDocumentMime(mimeType: string): boolean {
  const lower = mimeType.toLowerCase();
  if (TEXT_DOC_EXACT_MIMES.has(lower)) return true;
  return TEXT_DOC_MIME_PREFIXES.some((prefix) => lower.startsWith(prefix));
}

function classifyProviderError(err: unknown, contextLabel: string): AiProviderError {
  if (err instanceof AiProviderError) return err;
  const statusRaw = (err as any)?.status ?? (err as any)?.statusCode ?? null;
  const msg = err instanceof Error ? err.message : String(err || '');

  if (statusRaw === 429 || /\b429\b|resource[_\s-]*exhausted|rate[_\s-]*limit|quota/i.test(msg)) {
    return new AiProviderError(
      'The AI service is currently busy or at its temporary rate limit. Please wait a few seconds and try again.',
      429,
      'rate_limited',
      true
    );
  }
  if (/aborted|timeout|timed? out/i.test(msg)) {
    return new AiProviderError(
      `${contextLabel} timed out before completing. Please try again with a shorter prompt or fewer attachments.`,
      504,
      'timeout',
      true
    );
  }
  if (statusRaw === 401 || statusRaw === 403 || /api[_\s-]*key|unauthenticated|permission denied/i.test(msg)) {
    return new AiProviderError(
      'AI service authentication failed on the server. Please contact the platform administrator.',
      503,
      'auth_error',
      false
    );
  }
  if (statusRaw === 400 || /invalid[_\s-]*argument|unsupported|too large/i.test(msg)) {
    return new AiProviderError(
      'The request could not be processed with the selected attachment or input format. Please check your file and try again.',
      400,
      'invalid_request',
      false
    );
  }
  if (statusRaw === 503 || /\b503\b|overloaded|unavailable/i.test(msg)) {
    return new AiProviderError(
      'The AI service is temporarily unavailable. Please try again in a moment.',
      503,
      'service_unavailable',
      true
    );
  }
  return new AiProviderError(
    `${contextLabel} encountered a temporary error. Please try again.`,
    502,
    'provider_error',
    true
  );
}

function buildConversationInput(req: AiChatRequest): Array<Record<string, unknown>> {
  const steps: Array<Record<string, unknown>> = [];

  // Keep efficient recent history window for fast context-aware follow-ups
  const recentHistory = req.history.slice(-18);
  for (const turn of recentHistory) {
    const attachmentSuffix =
      turn.attachmentNames && turn.attachmentNames.length > 0
        ? `\n[Attached previously: ${turn.attachmentNames.join(', ')}]`
        : '';
    const text = `${turn.content || ''}${attachmentSuffix}`.trim();
    if (!text) continue;
    steps.push({
      type: turn.role === 'user' ? 'user_input' : 'model_output',
      content: [{ type: 'text', text }],
    });
  }

  const currentContent: Array<Record<string, unknown>> = [];
  for (const att of req.attachments) {
    if (att.kind === 'image') {
      currentContent.push({
        type: 'image',
        mime_type: att.mimeType,
        data: att.base64Data,
      });
    } else if (att.mimeType === 'application/pdf') {
      currentContent.push({
        type: 'document',
        mime_type: 'application/pdf',
        data: att.base64Data,
      });
    } else if (isPlainTextDocumentMime(att.mimeType)) {
      const decoded = Buffer.from(att.base64Data, 'base64').toString('utf8');
      const capped =
        decoded.length > 100_000
          ? `${decoded.slice(0, 100_000)}\n[...document truncated...]`
          : decoded;
      currentContent.push({
        type: 'text',
        text: `--- Document: ${att.name} (${att.mimeType}) ---\n${capped}\n--- End Document ---`,
      });
    } else {
      currentContent.push({
        type: 'document',
        mime_type: att.mimeType,
        data: att.base64Data,
      });
    }
  }

  const trimmedMsg = req.message.trim();
  if (trimmedMsg) {
    currentContent.push({ type: 'text', text: trimmedMsg });
  } else if (req.attachments.length > 0) {
    currentContent.push({
      type: 'text',
      text: 'Please analyze the attached file(s) clearly and provide helpful insights.',
    });
  }

  steps.push({
    type: 'user_input',
    content: currentContent,
  });

  return steps;
}

export function formatAiModelDisplayName(modelId: string): string {
  const lower = String(modelId || '').toLowerCase();
  if (lower.includes('helium')) return 'STOQWISE AI 2.5';
  if (lower.includes('3.5-flash-lite') || lower.includes('flash-lite')) return 'STOQWISE AI 3.5';
  if (lower.includes('transcribe')) return 'STOQWISE AI Voice';
  if (lower.includes('tts')) return 'STOQWISE AI Speech';
  return 'STOQWISE AI';
}

function getFriendlyModelLabel(modelId: string): string {
  return formatAiModelDisplayName(modelId);
}

function getFriendlyToolStatus(toolName: string): string {
  switch (toolName) {
    case 'get_business_summary':
      return 'Checking your STOQWISE business summary...';
    case 'search_waybills':
      return 'Searching your STOQWISE waybills...';
    case 'get_collections':
      return 'Checking collection records...';
    case 'lookup_driver_or_vehicle':
      return 'Looking up drivers & vehicles...';
    case 'get_branches_and_store_stats':
      return 'Checking branch store counts...';
    case 'get_damage_and_missing_reports':
      return 'Checking damage & missing parcel reports...';
    default:
      return 'Retrieving authorized STOQWISE records...';
  }
}

function stripMarkdownForSpeech(input: string): string {
  return input
    .replace(/```[\s\S]*?```/g, ' Code block omitted. ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/[*_~>]/g, '')
    .replace(/\n{2,}/g, '. ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 3500);
}

export class GeminiAiProvider implements AiProviderAdapter {
  public readonly id = 'gemini';
  public readonly label = 'STOQWISE AI';
  public readonly defaultModel = DEFAULT_CHAT_MODEL;
  public readonly defaultModelLabel = getFriendlyModelLabel(DEFAULT_CHAT_MODEL);
  public readonly transcribeModel = DEFAULT_TRANSCRIBE_MODEL;
  public readonly ttsModel = DEFAULT_TTS_MODEL;

  isConfigured(): boolean {
    return Boolean(getApiKey());
  }

  getCapabilities(): AiCapabilities {
    return {
      textChat: true,
      streaming: true,
      conversationHistory: true,
      imageUnderstanding: true,
      documentAnalysis: true,
      webSearch: true,
      voiceInput: true,
      voiceOutput: true,
    };
  }

  async streamChat(
    req: AiChatRequest,
    onEvent: (event: AiChatStreamEvent) => void
  ): Promise<AiChatResult> {
    const startedAt = Date.now();
    const client = getMainClient();

    const isDeep = req.reasoningMode === 'deep';
    const activeModel = (req.model || (isDeep ? DEFAULT_DEEP_MODEL : this.defaultModel)).trim();
    const thinkingLevel = isDeep
      ? (process.env.AI_DEEP_THINKING_LEVEL || 'high').trim().toLowerCase()
      : (process.env.AI_THINKING_LEVEL || 'minimal').trim().toLowerCase();

    const tools: Array<Record<string, unknown>> = [];
    if (req.tools && req.tools.length > 0) {
      tools.push(...req.tools);
    }
    if (req.enableWebSearch) {
      tools.push({ type: 'google_search' });
    }

    let conversationSteps = buildConversationInput(req);
    const sourcesMap = new Map<string, AiSourceCitation>();
    const toolsUsedSet = new Set<string>();
    let fullText = '';
    let interactionId: string | undefined;
    let totalUsage: AiUsageMetrics | undefined;

    const maxRounds = req.onToolCall && req.tools && req.tools.length > 0 ? 4 : 1;

    try {
      for (let round = 0; round < maxRounds; round++) {
        const requestBody: Record<string, unknown> = {
          model: activeModel,
          system_instruction: req.systemInstruction,
          input: conversationSteps,
          store: false,
          stream: true,
        };

        if (
          thinkingLevel === 'minimal' ||
          thinkingLevel === 'low' ||
          thinkingLevel === 'medium' ||
          thinkingLevel === 'high'
        ) {
          requestBody.generation_config = { thinking_level: thinkingLevel };
        }

        if (tools.length > 0) {
          requestBody.tools = tools;
        }

        const requestOptions: Record<string, unknown> = {
          maxRetries: req.enableWebSearch ? 0 : 1,
          timeout: req.enableWebSearch ? 18_000 : 35_000,
        };
        if (req.signal) {
          requestOptions.fetch_options = { signal: req.signal };
        }
        const stream = (await client.interactions.create(
          requestBody as any,
          requestOptions as any
        )) as unknown as AsyncIterable<any>;

        const collectedSteps: Array<Record<string, unknown>> = [];
        const pendingFunctionCalls: Array<{ id?: string; name: string; arguments: unknown }> = [];
        const stepsByIndex = new Map<
          number,
          { step: Record<string, unknown>; argBuffer: string; hasArgDelta: boolean }
        >();
        let roundText = '';
        let roundUsage: AiUsageMetrics | undefined;

        for await (const event of stream) {
          if (!event || typeof event !== 'object') continue;

          if (event.interaction?.id) {
            interactionId = String(event.interaction.id);
          }
          if (event.metadata?.total_usage) {
            roundUsage = extractUsage(event.metadata.total_usage) || roundUsage;
          }
          if (event.total_usage) {
            roundUsage = extractUsage(event.total_usage) || roundUsage;
          }

          if (event.event_type === 'step.start' && event.step && typeof event.index === 'number') {
            stepsByIndex.set(event.index, {
              step: { ...event.step },
              argBuffer: '',
              hasArgDelta: false,
            });
          } else if (event.event_type === 'step.delta' && event.delta) {
            const delta = event.delta;
            const entry =
              typeof event.index === 'number' ? stepsByIndex.get(event.index) : undefined;

            if (delta.type === 'text' && typeof delta.text === 'string' && delta.text.length > 0) {
              roundText += delta.text;
              fullText += delta.text;
              onEvent({ type: 'delta', text: delta.text });
            } else if (delta.type === 'thought_signature' && typeof delta.signature === 'string') {
              if (entry) {
                entry.step.signature = delta.signature;
              }
            } else if (delta.type === 'arguments_delta' && typeof delta.arguments === 'string') {
              if (entry) {
                entry.argBuffer += delta.arguments;
                entry.hasArgDelta = true;
              }
            } else if (delta.type === 'text_annotation' && delta.annotation) {
              if (extractSourcesFromAnnotations([delta.annotation], sourcesMap)) {
                onEvent({ type: 'sources', sources: Array.from(sourcesMap.values()) });
              }
            } else if (delta.type === 'google_search_result' && Array.isArray(delta.result)) {
              let changed = false;
              for (const item of delta.result) {
                const safeUrl = sanitizeCitationUrl(item?.url || item?.uri);
                if (safeUrl && !sourcesMap.has(safeUrl)) {
                  sourcesMap.set(safeUrl, {
                    url: safeUrl,
                    title: typeof item?.title === 'string' ? item.title.trim().slice(0, 140) : undefined,
                  });
                  changed = true;
                }
              }
              if (changed) {
                onEvent({ type: 'sources', sources: Array.from(sourcesMap.values()) });
              }
            }
          } else if (event.event_type === 'step.stop') {
            const tracked =
              typeof event.index === 'number' ? stepsByIndex.get(event.index) : undefined;
            const finalStep: Record<string, unknown> | undefined = event.step
              ? { ...event.step }
              : tracked?.step;

            if (finalStep) {
              if (finalStep.type === 'function_call' && tracked?.hasArgDelta) {
                try {
                  finalStep.arguments = JSON.parse(tracked.argBuffer);
                } catch {
                  finalStep.arguments = {};
                }
              }
              collectedSteps.push(finalStep);
              if (finalStep.type === 'function_call' && finalStep.name) {
                const callId = typeof finalStep.id === 'string' ? finalStep.id : undefined;
                const callName = String(finalStep.name);
                const callArgs = finalStep.arguments ?? {};
                const alreadyQueued = pendingFunctionCalls.some((c) =>
                  c.id && callId
                    ? c.id === callId
                    : c.name === callName && JSON.stringify(c.arguments) === JSON.stringify(callArgs)
                );
                if (!alreadyQueued) {
                  pendingFunctionCalls.push({
                    id: callId,
                    name: callName,
                    arguments: callArgs,
                  });
                }
              } else if (finalStep.type === 'model_output' && Array.isArray(finalStep.content)) {
                for (const block of finalStep.content) {
                  if (block?.type === 'text') {
                    if (extractSourcesFromAnnotations(block.annotations, sourcesMap)) {
                      onEvent({ type: 'sources', sources: Array.from(sourcesMap.values()) });
                    }
                  }
                }
              }
            }
          } else if (
            (event.event_type === 'interaction.completed' || event.event_type === 'interaction.complete') &&
            event.interaction
          ) {
            if (event.interaction.id) {
              interactionId = String(event.interaction.id);
            }
            roundUsage = extractUsage(event.interaction.usage) || roundUsage;

            if (Array.isArray(event.interaction.steps)) {
              if (collectedSteps.length === 0) {
                collectedSteps.push(...event.interaction.steps);
              }
              for (const step of event.interaction.steps) {
                if (step?.type === 'function_call' && step.name) {
                  const alreadyQueued = pendingFunctionCalls.some((c) =>
                    c.id && step.id
                      ? c.id === step.id
                      : c.name === step.name && JSON.stringify(c.arguments) === JSON.stringify(step.arguments)
                  );
                  if (!alreadyQueued) {
                    pendingFunctionCalls.push({
                      id: step.id,
                      name: String(step.name),
                      arguments: step.arguments ?? {},
                    });
                  }
                } else if (step?.type === 'model_output' && Array.isArray(step.content)) {
                  for (const block of step.content) {
                    if (block?.type === 'text') {
                      extractSourcesFromAnnotations(block.annotations, sourcesMap);
                      if (!roundText && typeof block.text === 'string' && block.text) {
                        roundText += block.text;
                        fullText += block.text;
                        onEvent({ type: 'delta', text: block.text });
                      }
                    }
                  }
                }
              }
            }
          }
        }

        totalUsage = addUsage(totalUsage, roundUsage);

        // If the model requested read-only STOQWISE DB tools, execute them securely and continue!
        if (pendingFunctionCalls.length > 0 && req.onToolCall && round < maxRounds - 1) {
          const resultSteps: Array<Record<string, unknown>> = [];
          for (const call of pendingFunctionCalls) {
            toolsUsedSet.add(call.name);
            onEvent({ type: 'status', text: getFriendlyToolStatus(call.name) });
            const output = await req.onToolCall(call.name, call.arguments);
            resultSteps.push({
              type: 'function_result',
              call_id: call.id,
              name: call.name,
              result: JSON.stringify(output),
            });
          }

          // Preserve all steps (including thought signatures & function_call steps) for stateless store:false replay
          conversationSteps = [...conversationSteps, ...collectedSteps, ...resultSteps];
          continue;
        }

        break;
      }

      const sources = Array.from(sourcesMap.values());
      const toolsUsed = Array.from(toolsUsedSet);
      if (sources.length > 0) {
        onEvent({ type: 'sources', sources });
      }
      onEvent({ type: 'meta', interactionId, usage: totalUsage, model: activeModel, toolsUsed });

      if (!fullText.trim()) {
        throw new AiProviderError(
          'The AI Assistant returned an empty response. Please try rephrasing your question.',
          502,
          'empty_response',
          true
        );
      }

      return {
        text: fullText,
        sources,
        interactionId,
        usage: totalUsage,
        provider: this.id,
        model: activeModel,
        latencyMs: Date.now() - startedAt,
        usedWebSearch: req.enableWebSearch,
        toolsUsed,
      };
    } catch (err) {
      const classified = classifyProviderError(err, 'AI Assistant');
      if (req.enableWebSearch && classified.code === 'rate_limited') {
        throw new AiProviderError(
          'Live web search is temporarily unavailable because the server search quota is currently exhausted. Turn off Web Search to ask STOQWISE AI directly, or try again once search quota is restored.',
          429,
          'web_search_quota_exceeded',
          false
        );
      }
      throw classified;
    }
  }

  async transcribeAudio(params: {
    base64Data: string;
    mimeType: string;
    signal?: AbortSignal;
  }): Promise<AiTranscribeResult> {
    const startedAt = Date.now();
    const audioAi = getAudioClient();
    const cleanMime = normalizeAudioMime(params.mimeType || 'audio/wav');
    const reqOptions: Record<string, unknown> = {
      maxRetries: 0,
      timeout: 20_000,
    };
    if (params.signal) {
      reqOptions.fetch_options = { signal: params.signal };
    }

    const runTranscription = async (
      client: GoogleGenAI,
      model: string,
      withMinimalThinking: boolean
    ): Promise<string> => {
      const body: Record<string, unknown> = {
        model,
        input: [
          {
            type: 'audio',
            data: params.base64Data,
            mime_type: cleanMime,
          },
          {
            type: 'text',
            text: 'Transcribe this speech accurately into plain text. Output only the spoken transcript with no extra commentary.',
          },
        ],
        store: false,
      };
      if (withMinimalThinking) {
        body.generation_config = { thinking_level: 'minimal' };
      }
      const interaction = await client.interactions.create(body as any, reqOptions as any);
      return String((interaction as any)?.output_text || '').trim();
    };

    try {
      let text = '';
      let usedModel = this.transcribeModel;

      try {
        text = await runTranscription(audioAi, this.transcribeModel, false);
      } catch (primaryErr) {
        const classified = classifyProviderError(primaryErr, 'Voice transcription');
        // Fail fast on auth/quota issues; fall back to flash-lite for model/codec issues
        if (classified.statusCode === 401 || classified.statusCode === 403 || classified.statusCode === 429) {
          throw classified;
        }
        const fallbackClient = getMainClient();
        usedModel = DEFAULT_CHAT_MODEL;
        text = await runTranscription(fallbackClient, DEFAULT_CHAT_MODEL, true);
      }

      if (!text) {
        // Retry once with flash-lite multimodal audio if transcribe model returned empty text
        try {
          const fallbackClient = getMainClient();
          const fallbackText = await runTranscription(fallbackClient, DEFAULT_CHAT_MODEL, true);
          if (fallbackText) {
            text = fallbackText;
            usedModel = DEFAULT_CHAT_MODEL;
          }
        } catch {
          // Preserve empty_transcript error below
        }
      }

      if (!text) {
        throw new AiProviderError(
          'No clear speech was detected in your recording. Please try speaking closer to the microphone.',
          422,
          'empty_transcript',
          true
        );
      }

      return {
        text,
        provider: this.id,
        model: usedModel,
        latencyMs: Date.now() - startedAt,
      };
    } catch (err) {
      throw classifyProviderError(err, 'Voice transcription');
    }
  }

  async synthesizeSpeech(params: {
    text: string;
    voice?: string;
    signal?: AbortSignal;
  }): Promise<AiSpeakResult> {
    const startedAt = Date.now();
    const audioAi = getAudioClient();
    const cleanText = stripMarkdownForSpeech(params.text);
    if (!cleanText) {
      throw new AiProviderError(
        'There is no readable text to play aloud.',
        400,
        'empty_tts_text',
        false
      );
    }

    const chosenVoice =
      params.voice && ALLOWED_TTS_VOICES.has(params.voice) ? params.voice : 'Kore';

    try {
      const interaction = await audioAi.interactions.create(
        {
          model: this.ttsModel,
          input: [
            {
              type: 'text',
              text: cleanText,
              annotations: [
                {
                  type: 'speech_metadata',
                  style: 'Clear, natural, friendly assistant',
                },
              ],
            },
          ],
          response_format: { type: 'audio' },
          generation_config: {
            speech_config: [
              {
                language: 'en-US',
                voice: chosenVoice,
              },
            ],
          },
          store: false,
        } as any,
        params.signal ? ({ fetch_options: { signal: params.signal } } as any) : undefined
      );

      const outputAudio = (interaction as any)?.output_audio;
      if (!outputAudio?.data || typeof outputAudio.data !== 'string') {
        throw new AiProviderError(
          'Voice playback audio could not be generated for this message.',
          502,
          'empty_audio',
          true
        );
      }

      return {
        audioBase64: outputAudio.data,
        mimeType: 'audio/wav',
        provider: this.id,
        model: this.ttsModel,
        latencyMs: Date.now() - startedAt,
      };
    } catch (err) {
      throw classifyProviderError(err, 'Voice synthesis');
    }
  }
}
