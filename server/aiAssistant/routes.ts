import crypto from 'crypto';
import type { Express, Request, RequestHandler, Response } from 'express';
import { and, desc, eq, gte, sql } from 'drizzle-orm';
import { db } from '../../src/db/index.ts';
import { aiConversations, aiMessages, aiUsageLogs } from '../../src/db/schema.ts';
import type {
  AiAttachmentMeta,
  AiConversationSummary,
  AiMessageRecord,
  AiSourceCitation,
  AiStatusPayload,
  AiUsageSummary,
  Company,
  User,
} from '../../src/types.ts';
import {
  AI_BURST_LIMIT_PER_MINUTE,
  AI_MAX_ATTACHMENT_BYTES,
  AI_MAX_ATTACHMENTS_PER_MESSAGE,
  AI_MAX_AUDIO_BYTES,
  AI_MAX_MESSAGE_CHARS,
  buildAssistantSystemInstruction,
  checkAiBurstRateLimit,
  getActiveAiProvider,
} from './index.ts';
import {
  STOQWISE_READ_ONLY_TOOL_DECLARATIONS,
  executeStoqwiseReadOnlyTool,
} from './stoqwiseTools.ts';
import { AiIncomingAttachment, AiProviderError, AiReasoningMode } from './types.ts';

const ALLOWED_IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
const ALLOWED_DOCUMENT_MIMES = new Set([
  'application/pdf',
  'text/plain',
  'text/csv',
  'text/markdown',
  'text/tab-separated-values',
  'application/json',
  'application/csv',
]);
const ALLOWED_AUDIO_MIMES = new Set([
  'audio/webm',
  'video/webm',
  'audio/mp4',
  'video/mp4',
  'audio/m4a',
  'audio/x-m4a',
  'audio/mpeg',
  'audio/mp3',
  'audio/x-mp3',
  'audio/wav',
  'audio/x-wav',
  'audio/wave',
  'audio/vnd.wave',
  'audio/ogg',
  'audio/flac',
  'audio/aac',
  'audio/3gpp',
]);

function normalizeIncomingAudioMime(raw: string): string {
  const base = raw.split(';')[0].trim().toLowerCase();
  if (base === 'video/webm') return 'audio/webm';
  if (base === 'audio/x-m4a' || base === 'audio/m4a' || base === 'video/mp4') return 'audio/mp4';
  if (base === 'audio/x-wav' || base === 'audio/wave' || base === 'audio/vnd.wave') return 'audio/wav';
  if (base === 'audio/mp3' || base === 'audio/x-mp3') return 'audio/mpeg';
  return base;
}

function generateId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(12).toString('hex')}`;
}

function stripDataUrlPrefix(raw: string): { mimeFromUrl?: string; base64: string } {
  const trimmed = raw.trim();
  const match = /^data:([^;,]+)(?:;[^,]*)?;base64,(.+)$/is.exec(trimmed);
  if (match) {
    return {
      mimeFromUrl: match[1].trim().toLowerCase(),
      base64: match[2].replace(/\s+/g, ''),
    };
  }
  return { base64: trimmed.replace(/\s+/g, '') };
}

function inferMimeFromFilename(name: string): string {
  const lower = name.toLowerCase();
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.csv')) return 'text/csv';
  if (lower.endsWith('.tsv')) return 'text/tab-separated-values';
  if (lower.endsWith('.json')) return 'application/json';
  if (lower.endsWith('.md') || lower.endsWith('.markdown')) return 'text/markdown';
  if (lower.endsWith('.txt') || lower.endsWith('.log')) return 'text/plain';
  return '';
}

function sanitizeFileName(raw: unknown): string {
  const cleaned = String(raw || 'attachment')
    .replace(/[\r\n\t\0]/g, '')
    .replace(/[/\\]+/g, '_')
    .trim();
  return (cleaned || 'attachment').slice(0, 120);
}

function estimateBase64Bytes(base64: string): number {
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((base64.length * 3) / 4) - padding);
}

function buildConversationTitle(message: string, attachments: AiIncomingAttachment[]): string {
  const cleaned = message.replace(/\s+/g, ' ').trim();
  if (cleaned) {
    return cleaned.length > 58 ? `${cleaned.slice(0, 55).trimEnd()}...` : cleaned;
  }
  if (attachments.length > 0) {
    return `File: ${attachments[0].name}`.slice(0, 58);
  }
  return 'New Conversation';
}

function safeParseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function mapConversationRow(row: typeof aiConversations.$inferSelect): AiConversationSummary {
  return {
    id: row.id,
    title: row.title,
    provider: row.provider,
    model: row.model,
    messageCount: row.messageCount,
    lastMessagePreview: row.lastMessagePreview ?? undefined,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapMessageRow(row: typeof aiMessages.$inferSelect): AiMessageRecord {
  const rawSources = safeParseJson<AiSourceCitation[]>(row.sourcesJson, []);
  const safeSources = Array.isArray(rawSources)
    ? rawSources.filter((s) => {
        if (!s || typeof s.url !== 'string') return false;
        try {
          const parsed = new URL(s.url);
          return parsed.protocol === 'https:' || parsed.protocol === 'http:';
        } catch {
          return false;
        }
      })
    : [];

  return {
    id: row.id,
    conversationId: row.conversationId,
    role: row.role === 'assistant' ? 'assistant' : 'user',
    content: row.content,
    attachments: safeParseJson<AiAttachmentMeta[]>(row.attachmentsJson, []),
    sources: safeSources,
    provider: row.provider ?? undefined,
    model: row.model ?? undefined,
    inputTokens: row.inputTokens ?? undefined,
    outputTokens: row.outputTokens ?? undefined,
    latencyMs: row.latencyMs ?? undefined,
    usedWebSearch: Boolean(row.usedWebSearch),
    createdAt: row.createdAt,
  };
}

function parseAndValidateAttachments(rawAttachments: unknown): AiIncomingAttachment[] {
  if (!Array.isArray(rawAttachments) || rawAttachments.length === 0) return [];
  if (rawAttachments.length > AI_MAX_ATTACHMENTS_PER_MESSAGE) {
    throw new AiProviderError(
      `You can attach up to ${AI_MAX_ATTACHMENTS_PER_MESSAGE} files per message.`,
      400,
      'too_many_attachments',
      false
    );
  }

  const parsedList: AiIncomingAttachment[] = [];
  for (const item of rawAttachments) {
    if (!item || typeof item !== 'object') {
      throw new AiProviderError('Invalid attachment format.', 400, 'invalid_attachment', false);
    }
    const obj = item as Record<string, unknown>;
    const name = sanitizeFileName(obj.name);
    const rawData = typeof obj.data === 'string' ? obj.data : typeof obj.base64Data === 'string' ? obj.base64Data : '';
    if (!rawData) {
      throw new AiProviderError(`Attachment "${name}" is empty.`, 400, 'empty_attachment', false);
    }

    const { mimeFromUrl, base64 } = stripDataUrlPrefix(rawData);
    if (!base64 || !/^[A-Za-z0-9+/=]+$/.test(base64)) {
      throw new AiProviderError(`Attachment "${name}" contains invalid file data.`, 400, 'invalid_base64', false);
    }

    const sizeBytes = estimateBase64Bytes(base64);
    if (sizeBytes <= 0 || sizeBytes > AI_MAX_ATTACHMENT_BYTES) {
      throw new AiProviderError(
        `Attachment "${name}" exceeds the ${Math.round(AI_MAX_ATTACHMENT_BYTES / (1024 * 1024))} MB size limit.`,
        400,
        'attachment_too_large',
        false
      );
    }

    const declaredMime = String(obj.mimeType || mimeFromUrl || '').split(';')[0].trim().toLowerCase();
    const resolvedMime = declaredMime && declaredMime !== 'application/octet-stream'
      ? declaredMime
      : inferMimeFromFilename(name);

    let kind: 'image' | 'document';
    if (ALLOWED_IMAGE_MIMES.has(resolvedMime)) {
      kind = 'image';
    } else if (ALLOWED_DOCUMENT_MIMES.has(resolvedMime)) {
      kind = 'document';
    } else {
      throw new AiProviderError(
        `Unsupported file type for "${name}". Allowed: JPG, PNG, WEBP, GIF, PDF, TXT, CSV, JSON, MD.`,
        400,
        'unsupported_mime',
        false
      );
    }

    const previewDataUrl =
      kind === 'image' && typeof obj.previewDataUrl === 'string' && obj.previewDataUrl.startsWith('data:image/') && obj.previewDataUrl.length < 70_000
        ? obj.previewDataUrl
        : undefined;

    parsedList.push({
      name,
      mimeType: resolvedMime,
      base64Data: base64,
      sizeBytes,
      kind,
      previewDataUrl,
    });
  }

  return parsedList;
}

async function logAiUsage(params: {
  companyId: string;
  userId: string;
  conversationId?: string | null;
  provider: string;
  model: string;
  feature: 'chat' | 'transcribe' | 'tts';
  inputChars: number;
  outputChars: number;
  inputTokens?: number;
  outputTokens?: number;
  attachmentCount?: number;
  usedWebSearch?: boolean;
  status: 'success' | 'error' | 'rate_limited';
  latencyMs: number;
  errorCode?: string | null;
}): Promise<void> {
  try {
    await db.insert(aiUsageLogs).values({
      id: generateId('aiu'),
      companyId: params.companyId,
      userId: params.userId,
      conversationId: params.conversationId || null,
      provider: params.provider,
      model: params.model,
      feature: params.feature,
      inputChars: Math.max(0, Math.round(params.inputChars)),
      outputChars: Math.max(0, Math.round(params.outputChars)),
      inputTokens: params.inputTokens ?? null,
      outputTokens: params.outputTokens ?? null,
      attachmentCount: params.attachmentCount ?? 0,
      usedWebSearch: Boolean(params.usedWebSearch),
      status: params.status,
      latencyMs: Math.max(0, Math.round(params.latencyMs)),
      errorCode: params.errorCode || null,
      createdAt: new Date().toISOString(),
    });
  } catch (err) {
    console.error('[STOQWISE AI] Failed to record usage log:', err);
  }
}

export function registerAiAssistantRoutes(
  app: Express,
  opts: {
    requireAuth: RequestHandler;
    requireNotSuspended: RequestHandler;
  }
): void {
  const { requireAuth, requireNotSuspended } = opts;

  // 1. Provider status & implemented capabilities (never returns API keys)
  app.get('/api/ai/status', requireAuth, requireNotSuspended, (_req: Request, res: Response) => {
    const provider = getActiveAiProvider();
    const payload: AiStatusPayload = {
      available: provider.isConfigured(),
      provider: provider.id,
      providerLabel: provider.label,
      model: provider.defaultModel,
      modelLabel: provider.defaultModelLabel,
      voiceTranscribeModel: provider.transcribeModel,
      voiceTtsModel: provider.ttsModel,
      capabilities: provider.getCapabilities(),
      burstLimitPerMinute: AI_BURST_LIMIT_PER_MINUTE,
      maxAttachmentSizeBytes: AI_MAX_ATTACHMENT_BYTES,
      maxAttachmentsPerMessage: AI_MAX_ATTACHMENTS_PER_MESSAGE,
    };
    return res.json({ success: true, ...payload });
  });

  // 2. List authenticated user's own conversations (strict userId + companyId isolation)
  app.get('/api/ai/conversations', requireAuth, requireNotSuspended, async (req: Request, res: Response) => {
    try {
      const user = (req as any).user as User;
      const rows = await db
        .select()
        .from(aiConversations)
        .where(
          and(
            eq(aiConversations.companyId, user.companyId),
            eq(aiConversations.userId, user.id)
          )
        )
        .orderBy(desc(aiConversations.updatedAt))
        .limit(100);

      return res.json({
        success: true,
        conversations: rows.map(mapConversationRow),
      });
    } catch (err) {
      console.error('[STOQWISE AI] List conversations failed:', err);
      return res.status(500).json({ error: 'Could not load conversation history.' });
    }
  });

  // 3. Create a new conversation
  app.post('/api/ai/conversations', requireAuth, requireNotSuspended, async (req: Request, res: Response) => {
    try {
      const user = (req as any).user as User;
      const provider = getActiveAiProvider();
      const now = new Date().toISOString();
      const rawTitle = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
      const title = rawTitle ? rawTitle.slice(0, 80) : 'New Conversation';

      const [created] = await db
        .insert(aiConversations)
        .values({
          id: generateId('aic'),
          companyId: user.companyId,
          userId: user.id,
          title,
          provider: provider.id,
          model: provider.defaultModel,
          messageCount: 0,
          createdAt: now,
          updatedAt: now,
        })
        .returning();

      return res.status(201).json({
        success: true,
        conversation: mapConversationRow(created),
      });
    } catch (err) {
      console.error('[STOQWISE AI] Create conversation failed:', err);
      return res.status(500).json({ error: 'Could not create a new conversation.' });
    }
  });

  // 4. Fetch one conversation + its messages (strict ownership check)
  app.get('/api/ai/conversations/:id', requireAuth, requireNotSuspended, async (req: Request, res: Response) => {
    try {
      const user = (req as any).user as User;
      const convId = String(req.params.id || '').trim();
      if (!convId) {
        return res.status(400).json({ error: 'Conversation ID is required.' });
      }

      const [conv] = await db
        .select()
        .from(aiConversations)
        .where(
          and(
            eq(aiConversations.id, convId),
            eq(aiConversations.companyId, user.companyId),
            eq(aiConversations.userId, user.id)
          )
        )
        .limit(1);

      if (!conv) {
        return res.status(404).json({ error: 'Conversation not found.' });
      }

      const msgs = await db
        .select()
        .from(aiMessages)
        .where(
          and(
            eq(aiMessages.conversationId, conv.id),
            eq(aiMessages.companyId, user.companyId),
            eq(aiMessages.userId, user.id)
          )
        )
        .orderBy(aiMessages.createdAt);

      return res.json({
        success: true,
        conversation: mapConversationRow(conv),
        messages: msgs.map(mapMessageRow),
      });
    } catch (err) {
      console.error('[STOQWISE AI] Get conversation failed:', err);
      return res.status(500).json({ error: 'Could not load this conversation.' });
    }
  });

  // 5. Delete a conversation (strict ownership check; cascades messages)
  app.delete('/api/ai/conversations/:id', requireAuth, requireNotSuspended, async (req: Request, res: Response) => {
    try {
      const user = (req as any).user as User;
      const convId = String(req.params.id || '').trim();
      if (!convId) {
        return res.status(400).json({ error: 'Conversation ID is required.' });
      }

      const deleted = await db
        .delete(aiConversations)
        .where(
          and(
            eq(aiConversations.id, convId),
            eq(aiConversations.companyId, user.companyId),
            eq(aiConversations.userId, user.id)
          )
        )
        .returning({ id: aiConversations.id });

      if (deleted.length === 0) {
        return res.status(404).json({ error: 'Conversation not found.' });
      }

      return res.json({ success: true, deletedId: convId });
    } catch (err) {
      console.error('[STOQWISE AI] Delete conversation failed:', err);
      return res.status(500).json({ error: 'Could not delete this conversation.' });
    }
  });

  // 6. Send a message (SSE streaming) with image/document attachments + optional web search
  app.post('/api/ai/conversations/:id/messages', requireAuth, requireNotSuspended, async (req: Request, res: Response) => {
    const user = (req as any).user as User;
    const company = (req as any).company as Company | undefined;
    const provider = getActiveAiProvider();
    const convId = String(req.params.id || '').trim();
    const startedAt = Date.now();

    const rateCheck = checkAiBurstRateLimit(user.id);
    if (!rateCheck.allowed) {
      res.setHeader('Retry-After', String(rateCheck.retryAfterSeconds));
      await logAiUsage({
        companyId: user.companyId,
        userId: user.id,
        conversationId: convId || null,
        provider: provider.id,
        model: provider.defaultModel,
        feature: 'chat',
        inputChars: 0,
        outputChars: 0,
        status: 'rate_limited',
        latencyMs: Date.now() - startedAt,
        errorCode: 'burst_rate_limit',
      });
      return res.status(429).json({
        error: `Please slow down slightly and retry in ${rateCheck.retryAfterSeconds}s.`,
      });
    }

    let messageText = '';
    let attachments: AiIncomingAttachment[] = [];
    const enableWebSearch = Boolean(req.body?.webSearch);
    const wantsStream = req.body?.stream !== false;

    try {
      if (!convId) {
        return res.status(400).json({ error: 'Conversation ID is required.' });
      }
      if (!provider.isConfigured()) {
        return res.status(503).json({
          error: 'AI Assistant is not configured on the server yet. Please contact the platform administrator.',
        });
      }

      messageText = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
      if (messageText.length > AI_MAX_MESSAGE_CHARS) {
        return res.status(400).json({
          error: `Message is too long (maximum ${AI_MAX_MESSAGE_CHARS.toLocaleString()} characters per turn).`,
        });
      }

      attachments = parseAndValidateAttachments(req.body?.attachments);
      if (!messageText && attachments.length === 0) {
        return res.status(400).json({ error: 'Please enter a message or attach a file.' });
      }

      const [conv] = await db
        .select()
        .from(aiConversations)
        .where(
          and(
            eq(aiConversations.id, convId),
            eq(aiConversations.companyId, user.companyId),
            eq(aiConversations.userId, user.id)
          )
        )
        .limit(1);

      if (!conv) {
        return res.status(404).json({ error: 'Conversation not found.' });
      }

      // Load prior verified history for context-aware follow-ups
      const priorRows = await db
        .select({
          role: aiMessages.role,
          content: aiMessages.content,
          attachmentsJson: aiMessages.attachmentsJson,
        })
        .from(aiMessages)
        .where(
          and(
            eq(aiMessages.conversationId, conv.id),
            eq(aiMessages.companyId, user.companyId),
            eq(aiMessages.userId, user.id)
          )
        )
        .orderBy(aiMessages.createdAt);

      const history = priorRows.map((r) => {
        const metas = safeParseJson<AiAttachmentMeta[]>(r.attachmentsJson, []);
        return {
          role: (r.role === 'assistant' ? 'assistant' : 'user') as 'user' | 'assistant',
          content: r.content,
          attachmentNames: metas.map((m) => m.name).filter(Boolean),
        };
      });

      const userMsgId = generateId('aim');
      const nowUser = new Date().toISOString();
      const attachmentMetas: AiAttachmentMeta[] = attachments.map((a) => ({
        name: a.name,
        mimeType: a.mimeType,
        sizeBytes: a.sizeBytes,
        kind: a.kind,
        previewDataUrl: a.previewDataUrl,
      }));

      const [savedUserRow] = await db
        .insert(aiMessages)
        .values({
          id: userMsgId,
          conversationId: conv.id,
          companyId: user.companyId,
          userId: user.id,
          role: 'user',
          content: messageText || (attachments.length > 0 ? `Attached ${attachments.length} file(s)` : ''),
          attachmentsJson: attachmentMetas.length > 0 ? JSON.stringify(attachmentMetas) : null,
          sourcesJson: null,
          usedWebSearch: enableWebSearch,
          createdAt: nowUser,
        })
        .returning();

      const nextTitle =
        conv.messageCount === 0 && conv.title === 'New Conversation'
          ? buildConversationTitle(messageText, attachments)
          : conv.title;

      await db
        .update(aiConversations)
        .set({
          title: nextTitle,
          messageCount: conv.messageCount + 1,
          lastMessagePreview: (messageText || attachments[0]?.name || '').slice(0, 120),
          updatedAt: nowUser,
        })
        .where(eq(aiConversations.id, conv.id));

      const abortController = new AbortController();
      res.on('close', () => {
        if (!res.writableEnded) {
          abortController.abort();
        }
      });

      const branchRestricted =
        user.role !== 'admin' &&
        !user.permissions?.canAccessAllBranches &&
        Boolean(user.branchId);

      const systemInstruction = buildAssistantSystemInstruction({
        companyName: company?.name,
        userName: user.fullName,
        userRole: user.role,
        branchRestricted,
      });

      const reasoningMode: AiReasoningMode =
        req.body?.reasoningMode === 'deep' ? 'deep' : 'fast';

      const sendSse = (event: string, payload: Record<string, unknown>) => {
        if (res.writableEnded) return;
        res.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);
      };

      if (wantsStream) {
        res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache, no-transform');
        res.setHeader('Connection', 'keep-alive');
        res.setHeader('X-Accel-Buffering', 'no');
        res.flushHeaders?.();
        sendSse('user_message', {
          message: mapMessageRow(savedUserRow),
          title: nextTitle,
        });
      }

      const result = await provider.streamChat(
        {
          systemInstruction,
          history,
          message: messageText,
          attachments,
          enableWebSearch,
          reasoningMode,
          tools: STOQWISE_READ_ONLY_TOOL_DECLARATIONS,
          onToolCall: (name, args) =>
            executeStoqwiseReadOnlyTool(name, args, {
              user,
              companyName: company?.name,
            }),
          signal: abortController.signal,
        },
        (evt) => {
          if (!wantsStream) return;
          if (evt.type === 'delta' && evt.text) {
            sendSse('delta', { text: evt.text });
          } else if (evt.type === 'sources' && evt.sources) {
            sendSse('sources', { sources: evt.sources });
          } else if (evt.type === 'status' && evt.text) {
            sendSse('status', { text: evt.text });
          }
        }
      );

      const assistantMsgId = generateId('aim');
      const nowAssistant = new Date().toISOString();
      const [savedAssistantRow] = await db
        .insert(aiMessages)
        .values({
          id: assistantMsgId,
          conversationId: conv.id,
          companyId: user.companyId,
          userId: user.id,
          role: 'assistant',
          content: result.text,
          attachmentsJson: null,
          sourcesJson: result.sources.length > 0 ? JSON.stringify(result.sources) : null,
          interactionId: result.interactionId || null,
          provider: result.provider,
          model: result.model,
          inputTokens: result.usage?.inputTokens ?? null,
          outputTokens: result.usage?.outputTokens ?? null,
          latencyMs: result.latencyMs,
          usedWebSearch: result.usedWebSearch,
          createdAt: nowAssistant,
        })
        .returning();

      const [updatedConv] = await db
        .update(aiConversations)
        .set({
          title: nextTitle,
          provider: result.provider,
          model: result.model,
          lastInteractionId: result.interactionId || conv.lastInteractionId || null,
          messageCount: conv.messageCount + 2,
          lastMessagePreview: result.text.replace(/\s+/g, ' ').slice(0, 120),
          updatedAt: nowAssistant,
        })
        .where(eq(aiConversations.id, conv.id))
        .returning();

      await logAiUsage({
        companyId: user.companyId,
        userId: user.id,
        conversationId: conv.id,
        provider: result.provider,
        model: result.model,
        feature: 'chat',
        inputChars: messageText.length,
        outputChars: result.text.length,
        inputTokens: result.usage?.inputTokens,
        outputTokens: result.usage?.outputTokens,
        attachmentCount: attachments.length,
        usedWebSearch: result.usedWebSearch,
        status: 'success',
        latencyMs: result.latencyMs,
      });

      if (wantsStream) {
        sendSse('done', {
          conversation: mapConversationRow(updatedConv),
          userMessage: mapMessageRow(savedUserRow),
          assistantMessage: {
            ...mapMessageRow(savedAssistantRow),
            toolsUsed: result.toolsUsed,
          },
        });
        return res.end();
      }

      return res.json({
        success: true,
        conversation: mapConversationRow(updatedConv),
        userMessage: mapMessageRow(savedUserRow),
        assistantMessage: {
          ...mapMessageRow(savedAssistantRow),
          toolsUsed: result.toolsUsed,
        },
      });
    } catch (err) {
      const providerErr =
        err instanceof AiProviderError
          ? err
          : new AiProviderError('Could not process your request right now. Please try again.', 500, 'internal_error', true);

      await logAiUsage({
        companyId: user.companyId,
        userId: user.id,
        conversationId: convId || null,
        provider: provider.id,
        model: provider.defaultModel,
        feature: 'chat',
        inputChars: messageText.length,
        outputChars: 0,
        attachmentCount: attachments.length,
        usedWebSearch: enableWebSearch,
        status: 'error',
        latencyMs: Date.now() - startedAt,
        errorCode: providerErr.code,
      });

      if (res.headersSent) {
        res.write(`event: error\ndata: ${JSON.stringify({ error: providerErr.message, code: providerErr.code })}\n\n`);
        return res.end();
      }

      return res.status(providerErr.statusCode).json({
        error: providerErr.message,
        code: providerErr.code,
      });
    }
  });

  // 7. Voice Input Transcription (gemini-3.5-transcribe via v1beta audioAi)
  app.post('/api/ai/transcribe', requireAuth, requireNotSuspended, async (req: Request, res: Response) => {
    const user = (req as any).user as User;
    const provider = getActiveAiProvider();
    const startedAt = Date.now();

    const rateCheck = checkAiBurstRateLimit(user.id);
    if (!rateCheck.allowed) {
      res.setHeader('Retry-After', String(rateCheck.retryAfterSeconds));
      return res.status(429).json({
        error: `Please wait ${rateCheck.retryAfterSeconds}s before recording again.`,
      });
    }

    try {
      const rawAudio = typeof req.body?.audio === 'string' ? req.body.audio : '';
      if (!rawAudio) {
        return res.status(400).json({ error: 'Audio recording data is required.' });
      }
      const { mimeFromUrl, base64 } = stripDataUrlPrefix(rawAudio);
      if (!base64 || !/^[A-Za-z0-9+/=]+$/.test(base64)) {
        return res.status(400).json({ error: 'Invalid audio data format.' });
      }
      const bytes = estimateBase64Bytes(base64);
      if (bytes <= 0 || bytes > AI_MAX_AUDIO_BYTES) {
        return res.status(400).json({
          error: `Voice recording exceeds the ${Math.round(AI_MAX_AUDIO_BYTES / (1024 * 1024))} MB limit.`,
        });
      }

      const rawDeclaredMime = String(req.body?.mimeType || mimeFromUrl || 'audio/wav')
        .split(';')[0]
        .trim()
        .toLowerCase();
      if (rawDeclaredMime && !ALLOWED_AUDIO_MIMES.has(rawDeclaredMime)) {
        return res.status(400).json({ error: 'Unsupported audio recording format.' });
      }
      const normalizedMime = normalizeIncomingAudioMime(rawDeclaredMime || 'audio/wav');

      const result = await provider.transcribeAudio({
        base64Data: base64,
        mimeType: normalizedMime,
      });

      await logAiUsage({
        companyId: user.companyId,
        userId: user.id,
        provider: result.provider,
        model: result.model,
        feature: 'transcribe',
        inputChars: bytes,
        outputChars: result.text.length,
        status: 'success',
        latencyMs: result.latencyMs,
      });

      return res.json({
        success: true,
        text: result.text,
        model: result.model,
        latencyMs: result.latencyMs,
      });
    } catch (err) {
      const providerErr =
        err instanceof AiProviderError
          ? err
          : new AiProviderError('Could not transcribe your voice note. Please try again.', 502, 'transcribe_failed', true);

      await logAiUsage({
        companyId: user.companyId,
        userId: user.id,
        provider: provider.id,
        model: provider.transcribeModel,
        feature: 'transcribe',
        inputChars: 0,
        outputChars: 0,
        status: 'error',
        latencyMs: Date.now() - startedAt,
        errorCode: providerErr.code,
      });

      return res.status(providerErr.statusCode).json({ error: providerErr.message });
    }
  });

  // 8. Voice Output / Text-to-Speech (gemini-3.8-flash-lite-tts via v1beta audioAi)
  app.post('/api/ai/speak', requireAuth, requireNotSuspended, async (req: Request, res: Response) => {
    const user = (req as any).user as User;
    const provider = getActiveAiProvider();
    const startedAt = Date.now();

    const rateCheck = checkAiBurstRateLimit(user.id);
    if (!rateCheck.allowed) {
      res.setHeader('Retry-After', String(rateCheck.retryAfterSeconds));
      return res.status(429).json({
        error: `Please wait ${rateCheck.retryAfterSeconds}s before requesting voice playback.`,
      });
    }

    const inputText = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
    const voice = typeof req.body?.voice === 'string' ? req.body.voice.trim() : undefined;

    try {
      if (!inputText) {
        return res.status(400).json({ error: 'Text is required for voice playback.' });
      }

      const result = await provider.synthesizeSpeech({
        text: inputText.slice(0, 4000),
        voice,
      });

      await logAiUsage({
        companyId: user.companyId,
        userId: user.id,
        provider: result.provider,
        model: result.model,
        feature: 'tts',
        inputChars: Math.min(inputText.length, 4000),
        outputChars: result.audioBase64.length,
        status: 'success',
        latencyMs: result.latencyMs,
      });

      return res.json({
        success: true,
        audioBase64: result.audioBase64,
        mimeType: result.mimeType,
        model: result.model,
        latencyMs: result.latencyMs,
      });
    } catch (err) {
      const providerErr =
        err instanceof AiProviderError
          ? err
          : new AiProviderError('Could not generate voice audio right now. Please try again.', 502, 'tts_failed', true);

      await logAiUsage({
        companyId: user.companyId,
        userId: user.id,
        provider: provider.id,
        model: provider.ttsModel,
        feature: 'tts',
        inputChars: inputText.length,
        outputChars: 0,
        status: 'error',
        latencyMs: Date.now() - startedAt,
        errorCode: providerErr.code,
      });

      return res.status(providerErr.statusCode).json({ error: providerErr.message });
    }
  });

  // 9. Usage & cost monitoring summary (scoped to user; company admins can pass ?scope=company)
  app.get('/api/ai/usage', requireAuth, requireNotSuspended, async (req: Request, res: Response) => {
    try {
      const user = (req as any).user as User;
      const isCompanyAdmin = user.role === 'admin' || user.role === 'manager' || user.permissions.canManageSettings;
      const scopeCompany = req.query.scope === 'company' && isCompanyAdmin;
      const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();

      const usageWhere = scopeCompany
        ? eq(aiUsageLogs.companyId, user.companyId)
        : and(eq(aiUsageLogs.companyId, user.companyId), eq(aiUsageLogs.userId, user.id));

      const convWhere = scopeCompany
        ? eq(aiConversations.companyId, user.companyId)
        : and(eq(aiConversations.companyId, user.companyId), eq(aiConversations.userId, user.id));

      const [agg] = await db
        .select({
          totalRequests: sql<number>`count(*)::int`,
          chatRequests: sql<number>`count(*) filter (where ${aiUsageLogs.feature} = 'chat')::int`,
          transcribeRequests: sql<number>`count(*) filter (where ${aiUsageLogs.feature} = 'transcribe')::int`,
          ttsRequests: sql<number>`count(*) filter (where ${aiUsageLogs.feature} = 'tts')::int`,
          webSearchRequests: sql<number>`count(*) filter (where ${aiUsageLogs.usedWebSearch} = true)::int`,
          totalInputTokens: sql<number>`coalesce(sum(${aiUsageLogs.inputTokens}), 0)::int`,
          totalOutputTokens: sql<number>`coalesce(sum(${aiUsageLogs.outputTokens}), 0)::int`,
          failedRequests: sql<number>`count(*) filter (where ${aiUsageLogs.status} = 'error')::int`,
          avgLatencyMs: sql<number>`coalesce(round(avg(${aiUsageLogs.latencyMs}) filter (where ${aiUsageLogs.status} = 'success')), 0)::int`,
        })
        .from(aiUsageLogs)
        .where(usageWhere);

      const [last30] = await db
        .select({
          count: sql<number>`count(*)::int`,
        })
        .from(aiUsageLogs)
        .where(and(usageWhere, gte(aiUsageLogs.createdAt, thirtyDaysAgo)));

      const [convCount] = await db
        .select({
          count: sql<number>`count(*)::int`,
        })
        .from(aiConversations)
        .where(convWhere);

      const summary: AiUsageSummary = {
        totalRequests: agg?.totalRequests ?? 0,
        chatRequests: agg?.chatRequests ?? 0,
        transcribeRequests: agg?.transcribeRequests ?? 0,
        ttsRequests: agg?.ttsRequests ?? 0,
        webSearchRequests: agg?.webSearchRequests ?? 0,
        totalInputTokens: agg?.totalInputTokens ?? 0,
        totalOutputTokens: agg?.totalOutputTokens ?? 0,
        totalConversations: convCount?.count ?? 0,
        failedRequests: agg?.failedRequests ?? 0,
        avgLatencyMs: agg?.avgLatencyMs ?? 0,
        last30DaysRequests: last30?.count ?? 0,
      };

      return res.json({
        success: true,
        scope: scopeCompany ? 'company' : 'user',
        usage: summary,
      });
    } catch (err) {
      console.error('[STOQWISE AI] Usage query failed:', err);
      return res.status(500).json({ error: 'Could not load AI usage summary.' });
    }
  });
}
