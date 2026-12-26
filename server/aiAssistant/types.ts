import type { AiAttachmentKind, AiCapabilities, AiSourceCitation } from '../../src/types.ts';

export type AiReasoningMode = 'fast' | 'deep';

export interface AiIncomingAttachment {
  name: string;
  mimeType: string;
  base64Data: string;
  sizeBytes: number;
  kind: AiAttachmentKind;
  previewDataUrl?: string;
}

export interface AiHistoryTurn {
  role: 'user' | 'assistant';
  content: string;
  attachmentNames?: string[];
}

export interface AiChatRequest {
  systemInstruction: string;
  history: AiHistoryTurn[];
  message: string;
  attachments: AiIncomingAttachment[];
  enableWebSearch: boolean;
  reasoningMode?: AiReasoningMode;
  model?: string;
  tools?: Array<Record<string, unknown>>;
  onToolCall?: (name: string, args: unknown) => Promise<Record<string, unknown>>;
  signal?: AbortSignal;
}

export interface AiUsageMetrics {
  inputTokens?: number;
  outputTokens?: number;
}

export interface AiChatStreamEvent {
  type: 'delta' | 'sources' | 'status' | 'meta';
  text?: string;
  sources?: AiSourceCitation[];
  interactionId?: string;
  usage?: AiUsageMetrics;
  model?: string;
  toolsUsed?: string[];
}

export interface AiChatResult {
  text: string;
  sources: AiSourceCitation[];
  interactionId?: string;
  usage?: AiUsageMetrics;
  provider: string;
  model: string;
  latencyMs: number;
  usedWebSearch: boolean;
  toolsUsed: string[];
}

export interface AiTranscribeResult {
  text: string;
  provider: string;
  model: string;
  latencyMs: number;
}

export interface AiSpeakResult {
  audioBase64: string;
  mimeType: string;
  provider: string;
  model: string;
  latencyMs: number;
}

export class AiProviderError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly retryable: boolean;

  constructor(message: string, statusCode = 502, code = 'provider_error', retryable = true) {
    super(message);
    this.name = 'AiProviderError';
    this.statusCode = statusCode;
    this.code = code;
    this.retryable = retryable;
  }
}

export interface AiProviderAdapter {
  readonly id: string;
  readonly label: string;
  readonly defaultModel: string;
  readonly defaultModelLabel: string;
  readonly transcribeModel: string;
  readonly ttsModel: string;
  isConfigured(): boolean;
  getCapabilities(): AiCapabilities;
  streamChat(
    req: AiChatRequest,
    onEvent: (event: AiChatStreamEvent) => void
  ): Promise<AiChatResult>;
  transcribeAudio(params: {
    base64Data: string;
    mimeType: string;
    signal?: AbortSignal;
  }): Promise<AiTranscribeResult>;
  synthesizeSpeech(params: {
    text: string;
    voice?: string;
    signal?: AbortSignal;
  }): Promise<AiSpeakResult>;
}
