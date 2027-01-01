import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BarChart2,
  BookOpen,
  Bot,
  Briefcase,
  Check,
  Code2,
  Copy,
  ExternalLink,
  FileText,
  Globe,
  Image as ImageIcon,
  Loader2,
  Menu,
  MessageSquare,
  Mic,
  Paperclip,
  Plus,
  Send,
  Sparkles,
  Square,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import type {
  AiConversationSummary,
  AiMessageRecord,
  AiSourceCitation,
  AiStatusPayload,
  AiUsageSummary,
} from '../types';
import { AiMarkdownMessage } from './AiMarkdownMessage';

interface PendingAttachment {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  kind: 'image' | 'document';
  base64Data: string;
  previewDataUrl?: string;
}

const STARTER_PROMPTS = [
  {
    icon: Briefcase,
    title: 'Uncollected waybills',
    prompt: 'How many waybills have not been collected this week?',
  },
  {
    icon: BarChart2,
    title: 'Business summary',
    prompt: 'Give me a summary of my business activities this week and how many goods are currently in my store.',
  },
  {
    icon: Globe,
    title: 'Research current info',
    prompt: 'What are the latest trends in logistics technology and fuel efficiency in West Africa?',
    webSearch: true,
  },
  {
    icon: Code2,
    title: 'Write, edit or code',
    prompt: 'Draft a polite customer email apologizing for a delayed parcel delivery and offering clear next steps.',
  },
];

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatRelativeTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const diffMs = Date.now() - date.getTime();
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 7) return `${days}d ago`;
  return date.toLocaleDateString('en-NG', { month: 'short', day: 'numeric' });
}

function safeCitationHref(url: string): string | null {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.href;
    }
    return null;
  } catch {
    return null;
  }
}

async function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(new Error(`Could not read ${file.name}.`));
    reader.readAsDataURL(file);
  });
}

async function createImageThumbnail(file: File): Promise<string | undefined> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const maxDim = 220;
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(undefined);
          return;
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.72);
        resolve(dataUrl.length < 68_000 ? dataUrl : undefined);
      } catch {
        resolve(undefined);
      } finally {
        URL.revokeObjectURL(url);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(undefined);
    };
    img.src = url;
  });
}

function inferClientMime(file: File): string {
  if (file.type && file.type !== 'application/octet-stream') return file.type.toLowerCase();
  const lower = file.name.toLowerCase();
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
  return file.type || 'application/octet-stream';
}

function encodeMonoWav16k(chunks: Float32Array[], inputSampleRate: number): Blob {
  const totalLength = chunks.reduce((sum, c) => sum + c.length, 0);
  const merged = new Float32Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }

  const targetRate = 16000;
  const sampleRate = Math.min(inputSampleRate, targetRate);
  let samples = merged;
  if (inputSampleRate > targetRate) {
    const ratio = inputSampleRate / targetRate;
    const newLength = Math.max(1, Math.round(merged.length / ratio));
    samples = new Float32Array(newLength);
    for (let i = 0; i < newLength; i++) {
      const start = Math.floor(i * ratio);
      const end = Math.min(merged.length, Math.floor((i + 1) * ratio));
      let acc = 0;
      let count = 0;
      for (let j = start; j < end; j++) {
        acc += merged[j];
        count++;
      }
      samples[i] = count > 0 ? acc / count : merged[start] || 0;
    }
  }

  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const writeString = (pos: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(pos + i, str.charCodeAt(i));
    }
  };
  writeString(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  writeString(8, 'WAVE');
  writeString(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeString(36, 'data');
  view.setUint32(40, samples.length * 2, true);
  let dataOffset = 44;
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(dataOffset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    dataOffset += 2;
  }
  return new Blob([buffer], { type: 'audio/wav' });
}

function getMicErrorMessage(err: any): string {
  const name = String(err?.name || '');
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return 'Microphone access was denied. Please allow microphone permission in your browser settings and try again.';
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return 'No microphone was found on this device. Please connect a microphone and try again.';
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return 'Your microphone is currently in use by another app. Close it and try again.';
  }
  return 'Could not start voice recording on this device. Please try again.';
}

export const AiAssistantView: React.FC = () => {
  const { user } = useAuth();

  const authHeaders = useMemo(
    () => ({
      'Content-Type': 'application/json',
      'x-user-id': user?.id || '',
      'x-company-id': user?.companyId || '',
    }),
    [user?.id, user?.companyId]
  );

  const [status, setStatus] = useState<AiStatusPayload | null>(null);
  const [conversations, setConversations] = useState<AiConversationSummary[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<AiMessageRecord[]>([]);
  const [loadingInit, setLoadingInit] = useState(true);
  const [loadingMessages, setLoadingMessages] = useState(false);

  const [input, setInput] = useState('');
  const [attachments, setAttachments] = useState<PendingAttachment[]>([]);
  const [webSearchEnabled, setWebSearchEnabled] = useState(false);
  const [reasoningMode, setReasoningMode] = useState<'fast' | 'deep'>('fast');
  const [sending, setSending] = useState(false);
  const [streamingText, setStreamingText] = useState('');
  const [streamingStatus, setStreamingStatus] = useState<string>('');
  const [streamingSources, setStreamingSources] = useState<AiSourceCitation[]>([]);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const [sidebarOpenMobile, setSidebarOpenMobile] = useState(false);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // Voice recording state
  const [isRecording, setIsRecording] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordingChunksRef = useRef<Blob[]>([]);
  const wavCleanupRef = useRef<(() => Promise<Blob | null>) | null>(null);
  const activeStreamRef = useRef<MediaStream | null>(null);

  // Text-to-speech playback state
  const [speakingMessageId, setSpeakingMessageId] = useState<string | null>(null);
  const [loadingSpeakId, setLoadingSpeakId] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  // Copy state
  const [copiedMessageId, setCopiedMessageId] = useState<string | null>(null);

  // Optional usage stats popover
  const [usageOpen, setUsageOpen] = useState(false);
  const [usageSummary, setUsageSummary] = useState<AiUsageSummary | null>(null);

  const streamAbortRef = useRef<AbortController | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const messagesContainerRef = useRef<HTMLDivElement | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  const stopAudioPlayback = useCallback(() => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.src = '';
      audioRef.current = null;
    }
    setSpeakingMessageId(null);
    setLoadingSpeakId(null);
  }, []);

  useEffect(() => {
    return () => {
      streamAbortRef.current?.abort();
      stopAudioPlayback();
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
      }
      if (activeStreamRef.current) {
        activeStreamRef.current.getTracks().forEach((t) => t.stop());
        activeStreamRef.current = null;
      }
    };
  }, [stopAudioPlayback]);

  useEffect(() => {
    const el = messagesContainerRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    // Scroll only inside the chat message container (never the outer page/footer)
    // and avoid pulling users down if they scrolled up to read earlier messages.
    if (distanceFromBottom < 160) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages.length, streamingText, sending]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [input]);

  const loadConversationMessages = useCallback(
    async (convId: string) => {
      setLoadingMessages(true);
      setErrorBanner(null);
      try {
        const res = await fetch(`/api/ai/conversations/${encodeURIComponent(convId)}`, {
          headers: authHeaders,
        });
        const data = await res.json();
        if (!res.ok) {
          setErrorBanner(data.error || 'Could not load this conversation.');
          return;
        }
        setActiveConversationId(convId);
        setMessages(Array.isArray(data.messages) ? data.messages : []);
        setSidebarOpenMobile(false);
      } catch {
        setErrorBanner('Network error while loading conversation.');
      } finally {
        setLoadingMessages(false);
      }
    },
    [authHeaders]
  );

  const refreshInit = useCallback(async () => {
    if (!user) return;
    setLoadingInit(true);
    try {
      const [statusRes, convRes] = await Promise.all([
        fetch('/api/ai/status', { headers: authHeaders }),
        fetch('/api/ai/conversations', { headers: authHeaders }),
      ]);
      if (statusRes.ok) {
        const statusData = await statusRes.json();
        setStatus(statusData);
      }
      if (convRes.ok) {
        const convData = await convRes.json();
        const list = Array.isArray(convData.conversations) ? convData.conversations : [];
        setConversations(list);
      }
    } catch {
      setErrorBanner('Could not connect to AI Assistant service.');
    } finally {
      setLoadingInit(false);
    }
  }, [user, authHeaders]);

  useEffect(() => {
    void refreshInit();
  }, [refreshInit]);

  const loadUsage = useCallback(async () => {
    try {
      const res = await fetch('/api/ai/usage', { headers: authHeaders });
      if (res.ok) {
        const data = await res.json();
        setUsageSummary(data.usage || null);
      }
    } catch {
      // Non-blocking
    }
  }, [authHeaders]);

  const handleNewChat = () => {
    if (sending) {
      streamAbortRef.current?.abort();
    }
    stopAudioPlayback();
    setActiveConversationId(null);
    setMessages([]);
    setStreamingText('');
    setStreamingSources([]);
    setErrorBanner(null);
    setAttachments([]);
    setSidebarOpenMobile(false);
    textareaRef.current?.focus();
  };

  const handleDeleteConversation = async (convId: string) => {
    setDeletingId(convId);
    setErrorBanner(null);
    try {
      const res = await fetch(`/api/ai/conversations/${encodeURIComponent(convId)}`, {
        method: 'DELETE',
        headers: authHeaders,
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setErrorBanner(data.error || 'Could not delete conversation.');
        return;
      }
      setConversations((prev) => prev.filter((c) => c.id !== convId));
      setPendingDeleteId(null);
      if (activeConversationId === convId) {
        handleNewChat();
      }
    } catch {
      setErrorBanner('Network error while deleting conversation.');
    } finally {
      setDeletingId(null);
    }
  };

  const handleFilesSelected = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setErrorBanner(null);
    const maxCount = status?.maxAttachmentsPerMessage ?? 4;
    const maxBytes = status?.maxAttachmentSizeBytes ?? 12 * 1024 * 1024;
    const remainingSlots = Math.max(0, maxCount - attachments.length);
    if (remainingSlots === 0) {
      setErrorBanner(`You can attach up to ${maxCount} files per message.`);
      return;
    }

    const chosen = Array.from(files).slice(0, remainingSlots);
    const next: PendingAttachment[] = [];

    for (const file of chosen) {
      if (file.size > maxBytes) {
        setErrorBanner(`"${file.name}" exceeds the ${Math.round(maxBytes / (1024 * 1024))} MB limit.`);
        continue;
      }
      const mimeType = inferClientMime(file);
      const isImage = mimeType.startsWith('image/');
      const allowedImage = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(mimeType);
      const allowedDoc = [
        'application/pdf',
        'text/plain',
        'text/csv',
        'text/markdown',
        'text/tab-separated-values',
        'application/json',
        'application/csv',
      ].includes(mimeType);

      if (!allowedImage && !allowedDoc) {
        setErrorBanner(`"${file.name}" is not a supported format. Use JPG, PNG, WEBP, GIF, PDF, TXT, CSV, JSON, or MD.`);
        continue;
      }

      try {
        const base64Data = await readFileAsBase64(file);
        const previewDataUrl = isImage ? await createImageThumbnail(file) : undefined;
        next.push({
          id: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
          name: file.name,
          mimeType,
          sizeBytes: file.size,
          kind: isImage ? 'image' : 'document',
          base64Data,
          previewDataUrl,
        });
      } catch {
        setErrorBanner(`Could not read "${file.name}".`);
      }
    }

    if (next.length > 0) {
      setAttachments((prev) => [...prev, ...next]);
    }
  };

  const submitVoiceBlob = async (blob: Blob) => {
    if (!blob || blob.size < 200) {
      setErrorBanner('Recording was too short or silent. Please tap the mic, speak clearly, then tap again to stop.');
      return;
    }

    setIsTranscribing(true);
    try {
      const base64Audio = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const s = String(reader.result || '');
          const idx = s.indexOf(',');
          resolve(idx >= 0 ? s.slice(idx + 1) : s);
        };
        reader.onerror = () => reject(new Error('Failed to encode audio.'));
        reader.readAsDataURL(blob);
      });

      const res = await fetch('/api/ai/transcribe', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          audio: base64Audio,
          mimeType: (blob.type || 'audio/wav').split(';')[0],
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success || !data.text) {
        setErrorBanner(data.error || 'Could not transcribe your voice message. Please try again.');
        return;
      }
      setInput((prev) => (prev.trim() ? `${prev.trim()} ${data.text}` : data.text));
      textareaRef.current?.focus();
    } catch {
      setErrorBanner('Network error while transcribing voice input.');
    } finally {
      setIsTranscribing(false);
    }
  };

  const handleToggleRecording = async () => {
    if (isTranscribing) return;
    if (isRecording) {
      setIsRecording(false);
      if (wavCleanupRef.current) {
        const stopWav = wavCleanupRef.current;
        wavCleanupRef.current = null;
        const wavBlob = await stopWav();
        if (wavBlob) {
          await submitVoiceBlob(wavBlob);
        } else {
          setErrorBanner('Recording was too short or silent. Please try again.');
        }
        return;
      }
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
      }
      return;
    }
    setErrorBanner(null);

    if (!navigator.mediaDevices?.getUserMedia) {
      setErrorBanner('Voice recording is not supported in this browser.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      activeStreamRef.current = stream;

      // Prefer clean 16kHz mono PCM WAV capture (universally accepted across Chrome, Safari, Firefox & Android WebView)
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (AudioCtx) {
        try {
          const ctx = new AudioCtx();
          if (ctx.state === 'suspended') {
            await ctx.resume().catch(() => {});
          }
          const source = ctx.createMediaStreamSource(stream);
          const processor = ctx.createScriptProcessor(4096, 1, 1);
          const pcmChunks: Float32Array[] = [];
          const inputSampleRate = ctx.sampleRate || 44100;

          processor.onaudioprocess = (evt) => {
            const channel = evt.inputBuffer.getChannelData(0);
            pcmChunks.push(new Float32Array(channel));
          };

          source.connect(processor);
          processor.connect(ctx.destination);

          wavCleanupRef.current = async () => {
            try {
              processor.disconnect();
              source.disconnect();
            } catch {
              // Ignore disconnect errors
            }
            stream.getTracks().forEach((t) => t.stop());
            activeStreamRef.current = null;
            try {
              await ctx.close();
            } catch {
              // Ignore close errors
            }
            if (pcmChunks.length === 0) return null;
            return encodeMonoWav16k(pcmChunks, inputSampleRate);
          };

          setIsRecording(true);
          return;
        } catch {
          // Fall back to MediaRecorder below
        }
      }

      if (typeof MediaRecorder === 'undefined') {
        stream.getTracks().forEach((t) => t.stop());
        activeStreamRef.current = null;
        setErrorBanner('Voice recording is not supported in this browser.');
        return;
      }

      const preferredMime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/webm')
        ? 'audio/webm'
        : MediaRecorder.isTypeSupported('audio/mp4')
        ? 'audio/mp4'
        : '';
      const recorder = preferredMime
        ? new MediaRecorder(stream, { mimeType: preferredMime })
        : new MediaRecorder(stream);

      recordingChunksRef.current = [];
      recorder.ondataavailable = (evt) => {
        if (evt.data && evt.data.size > 0) {
          recordingChunksRef.current.push(evt.data);
        }
      };

      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        activeStreamRef.current = null;
        const blob = new Blob(recordingChunksRef.current, {
          type: recorder.mimeType || 'audio/webm',
        });
        await submitVoiceBlob(blob);
      };

      mediaRecorderRef.current = recorder;
      recorder.start(250);
      setIsRecording(true);
    } catch (err) {
      setErrorBanner(getMicErrorMessage(err));
    }
  };

  const handleSpeakMessage = async (msg: AiMessageRecord) => {
    if (speakingMessageId === msg.id || loadingSpeakId === msg.id) {
      stopAudioPlayback();
      return;
    }
    stopAudioPlayback();
    setLoadingSpeakId(msg.id);
    setErrorBanner(null);

    try {
      const res = await fetch('/api/ai/speak', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ text: msg.content }),
      });
      const data = await res.json();
      if (!res.ok || !data.success || !data.audioBase64) {
        setErrorBanner(data.error || 'Could not generate voice playback.');
        setLoadingSpeakId(null);
        return;
      }

      const audio = new Audio(`data:${data.mimeType || 'audio/wav'};base64,${data.audioBase64}`);
      audioRef.current = audio;
      setLoadingSpeakId(null);
      setSpeakingMessageId(msg.id);

      audio.onended = () => {
        if (audioRef.current === audio) {
          audioRef.current = null;
          setSpeakingMessageId(null);
        }
      };
      audio.onerror = () => {
        if (audioRef.current === audio) {
          audioRef.current = null;
          setSpeakingMessageId(null);
          setErrorBanner('Browser could not play the generated voice audio.');
        }
      };
      await audio.play();
    } catch {
      setErrorBanner('Could not play voice response right now.');
      setLoadingSpeakId(null);
      setSpeakingMessageId(null);
    }
  };

  const handleCopyMessage = async (msg: AiMessageRecord) => {
    try {
      await navigator.clipboard.writeText(msg.content);
      setCopiedMessageId(msg.id);
      window.setTimeout(() => setCopiedMessageId(null), 1600);
    } catch {
      // Ignore clipboard failures
    }
  };

  const sendMessage = async (overrideText?: string, overrideWebSearch?: boolean) => {
    if (sending) return;
    const text = (overrideText ?? input).trim();
    const currentAttachments = overrideText !== undefined ? [] : attachments;
    const useSearch = overrideWebSearch ?? webSearchEnabled;

    if (!text && currentAttachments.length === 0) return;

    setErrorBanner(null);
    setSending(true);
    setStreamingText('');
    setStreamingStatus('');
    setStreamingSources([]);
    if (overrideText === undefined) {
      setInput('');
      setAttachments([]);
    }

    const canStream = typeof TextDecoder !== 'undefined' && typeof ReadableStream !== 'undefined';
    const abortController = typeof AbortController !== 'undefined' ? new AbortController() : null;
    streamAbortRef.current = abortController;

    let convId = activeConversationId;
    try {
      // Create conversation lazily on first message
      if (!convId) {
        const createRes = await fetch('/api/ai/conversations', {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify({}),
          ...(abortController ? { signal: abortController.signal } : {}),
        });
        const createData = await createRes.json();
        if (!createRes.ok || !createData.conversation?.id) {
          throw new Error(createData.error || 'Could not start a new conversation.');
        }
        convId = createData.conversation.id as string;
        setActiveConversationId(convId);
        setConversations((prev) => [createData.conversation, ...prev]);
      }

      // Optimistic user bubble
      const tempUserId = `temp_u_${Date.now()}`;
      const optimisticUser: AiMessageRecord = {
        id: tempUserId,
        conversationId: convId,
        role: 'user',
        content: text || `Attached ${currentAttachments.length} file(s)`,
        attachments: currentAttachments.map((a) => ({
          name: a.name,
          mimeType: a.mimeType,
          sizeBytes: a.sizeBytes,
          kind: a.kind,
          previewDataUrl: a.previewDataUrl,
        })),
        usedWebSearch: useSearch,
        createdAt: new Date().toISOString(),
      };
      setMessages((prev) => [...prev, optimisticUser]);

      const response = await fetch(`/api/ai/conversations/${encodeURIComponent(convId)}/messages`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          message: text,
          webSearch: useSearch,
          reasoningMode,
          stream: canStream,
          attachments: currentAttachments.map((a) => ({
            name: a.name,
            mimeType: a.mimeType,
            data: a.base64Data,
            previewDataUrl: a.previewDataUrl,
          })),
        }),
        ...(abortController ? { signal: abortController.signal } : {}),
      });

      if (!response.ok) {
        const errJson = await response.json().catch(() => ({}));
        setMessages((prev) => prev.filter((m) => m.id !== tempUserId));
        throw new Error(errJson.error || 'AI Assistant could not respond right now.');
      }

      const contentType = response.headers.get('content-type') || '';
      if (
        canStream &&
        contentType.includes('text/event-stream') &&
        response.body &&
        typeof response.body.getReader === 'function'
      ) {
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        const processBlock = (block: string) => {
          const lines = block.split('\n');
          let eventName = 'message';
          const dataLines: string[] = [];
          for (const line of lines) {
            if (line.startsWith('event:')) {
              eventName = line.slice(6).trim();
            } else if (line.startsWith('data:')) {
              dataLines.push(line.slice(5).trim());
            }
          }
          if (dataLines.length === 0) return;
          let payload: any;
          try {
            payload = JSON.parse(dataLines.join('\n'));
          } catch {
            return;
          }

          if (eventName === 'user_message' && payload.message) {
            setMessages((prev) =>
              prev.map((m) => (m.id === tempUserId ? (payload.message as AiMessageRecord) : m))
            );
            if (payload.title) {
              setConversations((prev) =>
                prev.map((c) => (c.id === convId ? { ...c, title: payload.title } : c))
              );
            }
          } else if (eventName === 'delta' && typeof payload.text === 'string') {
            setStreamingStatus('');
            setStreamingText((prev) => prev + payload.text);
          } else if (eventName === 'status' && typeof payload.text === 'string') {
            setStreamingStatus(payload.text);
          } else if (eventName === 'sources' && Array.isArray(payload.sources)) {
            setStreamingSources(payload.sources);
          } else if (eventName === 'done') {
            const assistantMsg = payload.assistantMessage as AiMessageRecord | undefined;
            const userMsg = payload.userMessage as AiMessageRecord | undefined;
            const updatedConv = payload.conversation as AiConversationSummary | undefined;

            setMessages((prev) => {
              const next = prev.map((m) => (m.id === tempUserId && userMsg ? userMsg : m));
              if (assistantMsg) next.push(assistantMsg);
              return next;
            });
            setStreamingText('');
            setStreamingSources([]);
            if (updatedConv) {
              setConversations((prev) => [
                updatedConv,
                ...prev.filter((c) => c.id !== updatedConv.id),
              ]);
            }
          } else if (eventName === 'error') {
            throw new Error(payload.error || 'AI response interrupted.');
          }
        };

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const parts = buffer.split('\n\n');
          buffer = parts.pop() || '';
          for (const part of parts) {
            if (part.trim()) processBlock(part);
          }
        }
        if (buffer.trim()) {
          processBlock(buffer);
        }
      } else {
        const data = await response.json();
        setMessages((prev) => {
          const next = prev.map((m) => (m.id === tempUserId && data.userMessage ? data.userMessage : m));
          if (data.assistantMessage) next.push(data.assistantMessage);
          return next;
        });
        if (data.conversation) {
          setConversations((prev) => [
            data.conversation,
            ...prev.filter((c) => c.id !== data.conversation.id),
          ]);
        }
      }
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        setErrorBanner('Generation stopped.');
      } else {
        setErrorBanner(err?.message || 'Unable to get a response right now. Please try again.');
      }
      setStreamingText('');
      setStreamingStatus('');
      setStreamingSources([]);
    } finally {
      setSending(false);
      streamAbortRef.current = null;
    }
  };

  const activeConversation = useMemo(
    () => conversations.find((c) => c.id === activeConversationId) || null,
    [conversations, activeConversationId]
  );

  return (
    <div className="bg-white rounded-3xl border border-slate-200 shadow-xs overflow-hidden flex h-[calc(100vh-148px)] min-h-[600px] max-h-[860px] relative">
      {/* Mobile Drawer Backdrop */}
      {sidebarOpenMobile && (
        <div
          onClick={() => setSidebarOpenMobile(false)}
          className="fixed inset-0 bg-[#101C36]/50 z-30 lg:hidden backdrop-blur-[1px]"
        />
      )}

      {/* Left Conversation History Sidebar */}
      <aside
        className={`fixed lg:relative inset-y-0 left-0 z-40 lg:z-auto w-72 bg-[#F8FAFF] border-r border-slate-200 flex flex-col shrink-0 transition-transform duration-200 lg:translate-x-0 ${
          sidebarOpenMobile ? 'translate-x-0 shadow-2xl' : '-translate-x-full'
        }`}
      >
        <div className="p-3.5 border-b border-slate-200 flex items-center gap-2">
          <button
            type="button"
            onClick={handleNewChat}
            className="flex-1 flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl bg-[#101C36] hover:bg-[#1B2F5A] text-white text-xs font-bold transition-colors cursor-pointer"
          >
            <Plus className="w-4 h-4 text-[#FF922E]" />
            <span>New Chat</span>
          </button>
          <button
            type="button"
            onClick={() => setSidebarOpenMobile(false)}
            className="lg:hidden p-2 rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-100 cursor-pointer"
            aria-label="Close history"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-2.5 space-y-1">
          <p className="px-2.5 py-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-400">
            Conversations
          </p>

          {loadingInit ? (
            <div className="flex items-center justify-center py-8 text-slate-400">
              <Loader2 className="w-5 h-5 animate-spin" />
            </div>
          ) : conversations.length === 0 ? (
            <div className="px-3 py-8 text-center text-xs text-slate-500 space-y-1.5">
              <MessageSquare className="w-6 h-6 text-slate-300 mx-auto" />
              <p className="font-semibold text-[#101C36]">No conversations yet</p>
              <p>Start a chat to ask anything, upload documents, or search the web.</p>
            </div>
          ) : (
            conversations.map((conv) => {
              const isActive = conv.id === activeConversationId;
              const isConfirming = pendingDeleteId === conv.id;
              return (
                <div
                  key={conv.id}
                  className={`group rounded-xl border transition-colors ${
                    isActive
                      ? 'bg-[#EEF4FF] border-[#C5D6F5]'
                      : 'bg-transparent border-transparent hover:bg-white hover:border-slate-200'
                  }`}
                >
                  <div className="flex items-center gap-1.5 p-2">
                    <button
                      type="button"
                      onClick={() => void loadConversationMessages(conv.id)}
                      className="flex-1 min-w-0 text-left cursor-pointer"
                    >
                      <p
                        className={`text-xs font-bold truncate ${
                          isActive ? 'text-[#2457D6]' : 'text-[#101C36]'
                        }`}
                      >
                        {conv.title}
                      </p>
                      <p className="text-[10px] text-slate-500 truncate mt-0.5">
                        {formatRelativeTime(conv.updatedAt)} · {conv.messageCount} msgs
                      </p>
                    </button>

                    {!isConfirming ? (
                      <button
                        type="button"
                        onClick={() => setPendingDeleteId(conv.id)}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 opacity-80 lg:opacity-0 lg:group-hover:opacity-100 transition-opacity cursor-pointer"
                        title="Delete conversation"
                        aria-label="Delete conversation"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    ) : (
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          disabled={deletingId === conv.id}
                          onClick={() => void handleDeleteConversation(conv.id)}
                          className="px-2 py-1 rounded-md bg-rose-600 hover:bg-rose-700 text-white text-[10px] font-bold cursor-pointer"
                        >
                          {deletingId === conv.id ? '...' : 'Del'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setPendingDeleteId(null)}
                          className="p-1 rounded-md text-slate-500 hover:bg-slate-200 cursor-pointer"
                          aria-label="Cancel delete"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Provider / Usage Footer */}
        <div className="p-3 border-t border-slate-200 bg-white space-y-2">
          <div className="flex items-center justify-between gap-2 text-[11px]">
            <span className="font-bold text-[#101C36] truncate">
              {status?.modelLabel || 'STOQWISE AI'}
            </span>
            <button
              type="button"
              onClick={() => {
                const next = !usageOpen;
                setUsageOpen(next);
                if (next) void loadUsage();
              }}
              className="inline-flex items-center gap-1 text-[#2457D6] font-semibold hover:underline cursor-pointer shrink-0"
            >
              <BarChart2 className="w-3.5 h-3.5" />
              <span>Usage</span>
            </button>
          </div>
          {usageOpen && (
            <div className="rounded-xl bg-[#F8FAFF] border border-[#DCE6FA] p-2.5 text-[11px] text-[#2D3B55] space-y-1">
              {usageSummary ? (
                <>
                  <div className="flex justify-between">
                    <span>Conversations</span>
                    <strong className="text-[#101C36] tabular-nums">{usageSummary.totalConversations}</strong>
                  </div>
                  <div className="flex justify-between">
                    <span>Requests (30d)</span>
                    <strong className="text-[#101C36] tabular-nums">{usageSummary.last30DaysRequests}</strong>
                  </div>
                  <div className="flex justify-between">
                    <span>Web searches</span>
                    <strong className="text-[#101C36] tabular-nums">{usageSummary.webSearchRequests}</strong>
                  </div>
                  <div className="flex justify-between">
                    <span>Avg response</span>
                    <strong className="text-[#101C36] tabular-nums">
                      {usageSummary.avgLatencyMs ? `${(usageSummary.avgLatencyMs / 1000).toFixed(1)}s` : '—'}
                    </strong>
                  </div>
                </>
              ) : (
                <div className="flex items-center gap-1.5 text-slate-500">
                  <Loader2 className="w-3 h-3 animate-spin" />
                  <span>Loading usage...</span>
                </div>
              )}
            </div>
          )}
        </div>
      </aside>

      {/* Right Main Chat Surface */}
      <section className="flex-1 flex flex-col min-w-0 bg-white">
        {/* Header Bar */}
        <header className="px-4 sm:px-6 py-3.5 border-b border-slate-200 flex items-center justify-between gap-3 bg-white shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setSidebarOpenMobile(true)}
              className="lg:hidden p-2 rounded-xl border border-slate-200 text-[#101C36] hover:bg-slate-50 cursor-pointer"
              aria-label="Open conversations"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-[#101C36] to-[#2457D6] text-white flex items-center justify-center shrink-0 shadow-xs">
              <Sparkles className="w-4 h-4 text-[#FF922E]" />
            </div>
            <div className="min-w-0">
              <h1 className="text-sm sm:text-base font-extrabold text-[#101C36] truncate">
                {activeConversation ? activeConversation.title : 'AI Assistant'}
              </h1>
              <p className="text-[11px] text-slate-500 truncate">
                Ask anything · Text, voice, images, documents &amp; live web search
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleNewChat}
            className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 hover:bg-[#F8FAFF] text-xs font-bold text-[#101C36] cursor-pointer shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>New</span>
          </button>
        </header>

        {/* Scrollable Chat Messages */}
        <div
          ref={messagesContainerRef}
          className="flex-1 overflow-y-auto overscroll-contain px-4 sm:px-6 py-5 space-y-5"
        >
          {errorBanner && (
            <div className="max-w-3xl mx-auto rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800 flex items-start justify-between gap-2.5">
              <div className="flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                <span className="font-medium">{errorBanner}</span>
              </div>
              <button
                type="button"
                onClick={() => setErrorBanner(null)}
                className="text-rose-600 hover:text-rose-900 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {loadingMessages ? (
            <div className="flex items-center justify-center py-20 text-slate-500 gap-2 text-sm">
              <Loader2 className="w-5 h-5 animate-spin text-[#2457D6]" />
              <span>Loading conversation...</span>
            </div>
          ) : messages.length === 0 && !sending ? (
            <div className="max-w-2xl mx-auto py-8 sm:py-12 space-y-7">
              <div className="text-center space-y-2.5">
                <div className="w-14 h-14 mx-auto rounded-2xl bg-gradient-to-br from-[#101C36] via-[#1B3466] to-[#2457D6] flex items-center justify-center shadow-md">
                  <Bot className="w-7 h-7 text-[#FF922E]" />
                </div>
                <h2 className="text-xl sm:text-2xl font-extrabold text-[#101C36] tracking-tight">
                  How can I help you today?
                </h2>
                <p className="text-xs sm:text-sm text-slate-500 max-w-md mx-auto">
                  Your general-purpose AI assistant—write emails, solve math, analyze photos or PDFs,
                  research current events, brainstorm ideas, or get help with STOQWISE.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {STARTER_PROMPTS.map((starter) => {
                  const Icon = starter.icon;
                  return (
                    <button
                      key={starter.title}
                      type="button"
                      onClick={() => void sendMessage(starter.prompt, Boolean(starter.webSearch))}
                      className="text-left p-4 rounded-2xl border border-slate-200 hover:border-[#2457D6] hover:bg-[#F8FAFF] transition-all space-y-1.5 cursor-pointer group"
                    >
                      <div className="flex items-center gap-2">
                        <Icon className="w-4 h-4 text-[#2457D6]" />
                        <span className="text-xs font-bold text-[#101C36] group-hover:text-[#2457D6]">
                          {starter.title}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500 line-clamp-2">{starter.prompt}</p>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="max-w-3xl mx-auto space-y-5">
              {messages.map((msg) => {
                const isUser = msg.role === 'user';
                return (
                  <div
                    key={msg.id}
                    className={`flex gap-3 ${isUser ? 'justify-end' : 'justify-start'}`}
                  >
                    {!isUser && (
                      <div className="w-8 h-8 rounded-xl bg-[#101C36] text-[#FF922E] flex items-center justify-center shrink-0 mt-0.5">
                        <Sparkles className="w-4 h-4" />
                      </div>
                    )}

                    <div
                      className={`max-w-[88%] sm:max-w-[82%] space-y-2 ${
                        isUser
                          ? 'bg-[#2457D6] text-white rounded-2xl rounded-tr-sm px-4 py-3 shadow-xs'
                          : 'bg-[#F8FAFF] border border-[#DCE6FA] text-[#101C36] rounded-2xl rounded-tl-sm px-4 py-3'
                      }`}
                    >
                      {/* Attachments */}
                      {msg.attachments && msg.attachments.length > 0 && (
                        <div className="flex flex-wrap gap-2">
                          {msg.attachments.map((att, idx) => (
                            <div
                              key={`${msg.id}-att-${idx}`}
                              className={`flex items-center gap-2 rounded-xl px-2.5 py-1.5 text-[11px] ${
                                isUser
                                  ? 'bg-white/15 text-white border border-white/20'
                                  : 'bg-white text-[#101C36] border border-slate-200'
                              }`}
                            >
                              {att.previewDataUrl ? (
                                <img
                                  src={att.previewDataUrl}
                                  alt={att.name}
                                  className="w-8 h-8 rounded-lg object-cover shrink-0"
                                />
                              ) : att.kind === 'image' ? (
                                <ImageIcon className="w-4 h-4 shrink-0" />
                              ) : (
                                <FileText className="w-4 h-4 shrink-0" />
                              )}
                              <div className="min-w-0">
                                <p className="font-semibold truncate max-w-[160px]">{att.name}</p>
                                <p className="text-[10px] opacity-80">{formatBytes(att.sizeBytes)}</p>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}

                      {isUser ? (
                        <p className="text-xs sm:text-sm leading-relaxed whitespace-pre-wrap break-words">
                          {msg.content}
                        </p>
                      ) : (
                        <AiMarkdownMessage content={msg.content} />
                      )}

                      {/* Web search citations */}
                      {!isUser && msg.sources && msg.sources.length > 0 && (
                        <div className="pt-2 border-t border-slate-200/80 space-y-1.5">
                          <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1">
                            <Globe className="w-3 h-3 text-[#2457D6]" />
                            Sources
                          </p>
                          <div className="flex flex-wrap gap-1.5">
                            {msg.sources.map((src, idx) => {
                              const href = safeCitationHref(src.url);
                              if (!href) return null;
                              let label = src.title || '';
                              if (!label) {
                                try {
                                  label = new URL(href).hostname.replace(/^www\./, '');
                                } catch {
                                  label = 'Source';
                                }
                              }
                              return (
                                <a
                                  key={`${msg.id}-src-${idx}`}
                                  href={href}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-slate-200 hover:border-[#2457D6] text-[11px] font-semibold text-[#101C36] hover:text-[#2457D6] transition-colors"
                                >
                                  <span className="truncate max-w-[180px]">{label}</span>
                                  <ExternalLink className="w-3 h-3 shrink-0 opacity-70" />
                                </a>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {/* Assistant message action bar */}
                      {!isUser && (
                        <div className="flex items-center gap-1.5 pt-1 text-[11px] text-slate-500">
                          <button
                            type="button"
                            onClick={() => void handleCopyMessage(msg)}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg hover:bg-white hover:text-[#101C36] cursor-pointer"
                          >
                            {copiedMessageId === msg.id ? (
                              <Check className="w-3.5 h-3.5 text-emerald-600" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                            <span>{copiedMessageId === msg.id ? 'Copied' : 'Copy'}</span>
                          </button>

                          {status?.capabilities.voiceOutput !== false && (
                            <button
                              type="button"
                              onClick={() => void handleSpeakMessage(msg)}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg hover:bg-white hover:text-[#101C36] cursor-pointer"
                            >
                              {loadingSpeakId === msg.id ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#2457D6]" />
                              ) : speakingMessageId === msg.id ? (
                                <VolumeX className="w-3.5 h-3.5 text-[#FF922E]" />
                              ) : (
                                <Volume2 className="w-3.5 h-3.5" />
                              )}
                              <span>
                                {loadingSpeakId === msg.id
                                  ? 'Loading...'
                                  : speakingMessageId === msg.id
                                  ? 'Stop'
                                  : 'Listen'}
                              </span>
                            </button>
                          )}

                          {msg.toolsUsed && msg.toolsUsed.length > 0 && (
                            <span className="ml-auto inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-700">
                              <BookOpen className="w-3 h-3" />
                              STOQWISE Data
                            </span>
                          )}
                          {msg.usedWebSearch && (
                            <span className={`${msg.toolsUsed && msg.toolsUsed.length > 0 ? '' : 'ml-auto '}inline-flex items-center gap-1 text-[10px] font-semibold text-[#2457D6]`}>
                              <Globe className="w-3 h-3" />
                              Web Search
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}

              {/* Live Streaming Assistant Bubble */}
              {sending && (
                <div className="flex gap-3 justify-start">
                  <div className="w-8 h-8 rounded-xl bg-[#101C36] text-[#FF922E] flex items-center justify-center shrink-0 mt-0.5">
                    <Sparkles className="w-4 h-4 animate-pulse" />
                  </div>
                  <div className="max-w-[88%] sm:max-w-[82%] bg-[#F8FAFF] border border-[#DCE6FA] rounded-2xl rounded-tl-sm px-4 py-3 space-y-2">
                    {streamingText ? (
                      <AiMarkdownMessage content={streamingText} />
                    ) : (
                      <div className="flex items-center gap-2 text-xs text-slate-500">
                        <Loader2 className="w-4 h-4 animate-spin text-[#2457D6]" />
                        <span>
                          {streamingStatus ||
                            (webSearchEnabled ? 'Searching web & thinking...' : 'Thinking...')}
                        </span>
                      </div>
                    )}
                    {streamingSources.length > 0 && (
                      <div className="pt-2 border-t border-slate-200/80 flex flex-wrap gap-1.5">
                        {streamingSources.map((src, idx) => {
                          const href = safeCitationHref(src.url);
                          if (!href) return null;
                          return (
                            <a
                              key={`stream-src-${idx}`}
                              href={href}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-white border border-slate-200 text-[10px] font-semibold text-[#2457D6]"
                            >
                              <span className="truncate max-w-[160px]">{src.title || href}</span>
                              <ExternalLink className="w-2.5 h-2.5" />
                            </a>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              )}

              <div ref={bottomRef} />
            </div>
          )}
        </div>

        {/* Composer */}
        <footer className="p-3 sm:p-4 border-t border-slate-200 bg-white shrink-0">
          <div className="max-w-3xl mx-auto space-y-2.5">
            {/* Pending attachment chips */}
            {attachments.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {attachments.map((att) => (
                  <div
                    key={att.id}
                    className="flex items-center gap-2 pl-2 pr-1.5 py-1.5 rounded-xl bg-[#EEF4FF] border border-[#C5D6F5] text-xs text-[#101C36]"
                  >
                    {att.previewDataUrl ? (
                      <img
                        src={att.previewDataUrl}
                        alt={att.name}
                        className="w-7 h-7 rounded-lg object-cover shrink-0"
                      />
                    ) : att.kind === 'image' ? (
                      <ImageIcon className="w-4 h-4 text-[#2457D6] shrink-0" />
                    ) : (
                      <FileText className="w-4 h-4 text-[#2457D6] shrink-0" />
                    )}
                    <div className="min-w-0">
                      <p className="font-semibold truncate max-w-[140px]">{att.name}</p>
                      <p className="text-[10px] text-slate-500">{formatBytes(att.sizeBytes)}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setAttachments((prev) => prev.filter((a) => a.id !== att.id))}
                      className="p-1 rounded-lg hover:bg-white text-slate-500 hover:text-rose-600 cursor-pointer"
                      aria-label={`Remove ${att.name}`}
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            <div className="rounded-2xl border border-[#C5D6F5] bg-[#F8FAFF] focus-within:bg-white focus-within:border-[#2457D6] focus-within:ring-2 focus-within:ring-[#2457D6]/15 transition-all p-2">
              <textarea
                ref={textareaRef}
                rows={1}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder={
                  isRecording
                    ? 'Recording voice... tap mic to stop & transcribe'
                    : isTranscribing
                    ? 'Transcribing your voice...'
                    : 'Message STOQWISE AI... (Press Enter for new line)'
                }
                disabled={sending}
                className="w-full resize-none bg-transparent px-2.5 py-1.5 text-sm text-[#101C36] placeholder:text-slate-400 focus:outline-none max-h-[160px]"
              />

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 px-1 border-t border-slate-200/70">
                <div className="flex items-center gap-1">
                  {/* Hidden file pickers */}
                  <input
                    ref={imageInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp,image/gif"
                    multiple
                    className="hidden"
                    onChange={(e) => {
                      void handleFilesSelected(e.target.files);
                      e.target.value = '';
                    }}
                  />
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".pdf,.txt,.csv,.tsv,.json,.md,.log,application/pdf,text/plain,text/csv,application/json,text/markdown"
                    multiple
                    className="hidden"
                    onChange={(e) => {
                      void handleFilesSelected(e.target.files);
                      e.target.value = '';
                    }}
                  />

                  <button
                    type="button"
                    onClick={() => imageInputRef.current?.click()}
                    disabled={sending}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-semibold text-slate-600 hover:bg-white hover:text-[#2457D6] cursor-pointer disabled:opacity-50"
                    title="Attach image"
                  >
                    <ImageIcon className="w-4 h-4" />
                    <span className="hidden sm:inline">Image</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={sending}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-semibold text-slate-600 hover:bg-white hover:text-[#2457D6] cursor-pointer disabled:opacity-50"
                    title="Attach document (PDF, TXT, CSV, JSON, MD)"
                  >
                    <Paperclip className="w-4 h-4" />
                    <span className="hidden sm:inline">Document</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setWebSearchEnabled((v) => !v)}
                    disabled={sending}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-bold border transition-colors cursor-pointer disabled:opacity-50 ${
                      webSearchEnabled
                        ? 'bg-[#EEF4FF] border-[#2457D6] text-[#2457D6]'
                        : 'border-transparent text-slate-600 hover:bg-white hover:text-[#2457D6]'
                    }`}
                    title="Toggle live web search"
                  >
                    <Globe className="w-4 h-4" />
                    <span className="hidden sm:inline">Web Search</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setReasoningMode((m) => (m === 'fast' ? 'deep' : 'fast'))}
                    disabled={sending}
                    className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-bold border transition-colors cursor-pointer disabled:opacity-50 ${
                      reasoningMode === 'deep'
                        ? 'bg-[#FFF7ED] border-[#FF922E] text-[#9A3412]'
                        : 'border-transparent text-slate-600 hover:bg-white hover:text-[#101C36]'
                    }`}
                    title={
                      reasoningMode === 'fast'
                        ? 'Fast mode (STOQWISE AI) — click to switch to Deep reasoning'
                        : 'Deep reasoning mode (STOQWISE AI) — click to switch to Fast'
                    }
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">{reasoningMode === 'fast' ? 'Fast' : 'Deep'}</span>
                  </button>
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void handleToggleRecording()}
                    disabled={sending || isTranscribing}
                    className={`inline-flex items-center justify-center w-9 h-9 rounded-xl border transition-colors cursor-pointer disabled:opacity-50 ${
                      isRecording
                        ? 'bg-rose-600 border-rose-700 text-white animate-pulse'
                        : 'bg-white border-slate-200 text-[#101C36] hover:border-[#2457D6] hover:text-[#2457D6]'
                    }`}
                    title={isRecording ? 'Stop recording' : 'Voice input'}
                    aria-label={isRecording ? 'Stop recording' : 'Start voice input'}
                  >
                    {isTranscribing ? (
                      <Loader2 className="w-4 h-4 animate-spin text-[#2457D6]" />
                    ) : isRecording ? (
                      <Square className="w-3.5 h-3.5 fill-current" />
                    ) : (
                      <Mic className="w-4 h-4" />
                    )}
                  </button>

                  {sending ? (
                    <button
                      type="button"
                      onClick={() => streamAbortRef.current?.abort()}
                      className="inline-flex items-center gap-1.5 px-3.5 h-9 rounded-xl bg-[#101C36] hover:bg-[#1B2F5A] text-white text-xs font-bold cursor-pointer"
                    >
                      <Square className="w-3.5 h-3.5 fill-current text-[#FF922E]" />
                      <span>Stop</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void sendMessage()}
                      disabled={!input.trim() && attachments.length === 0}
                      className="inline-flex items-center gap-1.5 px-4 h-9 rounded-xl bg-[#2457D6] hover:bg-[#1D46B8] disabled:opacity-45 text-white text-xs font-bold cursor-pointer disabled:cursor-not-allowed shadow-xs"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>Send</span>
                    </button>
                  )}
                </div>
              </div>
            </div>

            {status && !status.available && (
              <p className="text-[11px] text-amber-700 text-center font-medium">
                AI service is currently unavailable on the server. Please contact your platform administrator.
              </p>
            )}
          </div>
        </footer>
      </section>
    </div>
  );
};
