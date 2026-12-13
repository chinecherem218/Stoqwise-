import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Camera,
  CheckCircle2,
  Eye,
  FileEdit,
  Flashlight,
  FlashlightOff,
  ImageUp,
  Loader2,
  MapPin,
  Package,
  RefreshCw,
  RotateCcw,
  ScanSearch,
  Search,
  Sparkles,
  SwitchCamera,
  User as UserIcon,
  X,
} from 'lucide-react';
import { Consignment, NIGERIAN_STATES } from '../types';
import { useAuth } from '../context/AuthContext';
import { useSync } from '../context/SyncContext';
import { ModalPortal } from './ModalPortal';
import {
  captureLensFrame,
  computeSignatureDiff,
  fileToOcrCanvas,
  isMeaningfulOcrText,
  isOcrWorkerWarm,
  normalizeOcrHash,
  prewarmOnDeviceOcr,
  runOnDeviceOcr,
  sampleVideoFrameSignature,
  terminateOnDeviceOcr,
} from '../utils/onDeviceOcr';
import {
  ensureLocalNigeriaGeoCache,
  previewLocalConsignmentMatches,
  quickParseWaybillOcr,
} from '../utils/waybillPreview';

interface MatchedParcelCandidate {
  consignment: Consignment;
  confidence: number;
  confidenceLevel: 'high' | 'medium' | 'low';
  matchedCustomerRole: 'receiver' | 'sender' | 'both' | 'none';
  resolvedDestination: {
    town: string;
    state: string;
    display: string;
  };
  matchReasons: string[];
  conflicts: string[];
}

interface WaybillMatchResult {
  matches: MatchedParcelCandidate[];
  needsDisambiguation: boolean;
  isUncertain: boolean;
  summaryMessage: string;
}

interface ScanWaybillLensModalProps {
  isOpen: boolean;
  onClose: () => void;
  onOpenConsignment: (consignment: Consignment) => void;
}

type ScanPhase =
  | 'starting'
  | 'live_ready'
  | 'ocr_reading'
  | 'ai_analyzing'
  | 'matching'
  | 'results'
  | 'manual_only'
  | 'error';

export const ScanWaybillLensModal: React.FC<ScanWaybillLensModalProps> = ({
  isOpen,
  onClose,
  onOpenConsignment,
}) => {
  const { user, company } = useAuth();
  const { consignments, branches } = useSync();

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const uploadInputRef = useRef<HTMLInputElement | null>(null);

  const lastSampleSigRef = useRef<Uint8Array | null>(null);
  const lastScannedSigRef = useRef<Uint8Array | null>(null);
  const lastAnalyzedOcrHashRef = useRef<string>('');
  const stableTicksRef = useRef<number>(0);
  const busyRef = useRef<boolean>(false);
  const cachedResponsesRef = useRef<Map<string, any>>(new Map());
  const capturedPreviewRef = useRef<string | null>(null);
  const lastCapturedRef = useRef<{ displayDataUrl: string; ocrText: string; ocrConfidence: number } | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const abortReasonRef = useRef<'user' | 'timeout' | null>(null);
  const latestConsignmentsRef = useRef(consignments);
  const latestBranchesRef = useRef(branches);

  useEffect(() => {
    latestConsignmentsRef.current = consignments;
    latestBranchesRef.current = branches;
  }, [consignments, branches]);

  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);

  const [autoRecognize, setAutoRecognize] = useState(true);
  const [scanPhase, setScanPhase] = useState<ScanPhase>('starting');
  const [statusFeedback, setStatusFeedback] = useState('Align waybill text inside the frame');
  const [capturedPreviewUrl, setCapturedPreviewUrl] = useState<string | null>(null);
  const [rawOcrText, setRawOcrText] = useState('');
  const [showRawOcr, setShowRawOcr] = useState(false);
  const [ocrEngineUsed, setOcrEngineUsed] = useState<string>('');
  const [usedVisionLastScan, setUsedVisionLastScan] = useState(false);

  // Extracted + editable fields for manual correction
  const [customerName, setCustomerName] = useState('');
  const [senderName, setSenderName] = useState('');
  const [destinationTown, setDestinationTown] = useState('');
  const [destinationState, setDestinationState] = useState('');
  const [parcelDescription, setParcelDescription] = useState('');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [quantity, setQuantity] = useState('');
  const [waybillRefText, setWaybillRefText] = useState('');

  const [uncertainFields, setUncertainFields] = useState<string[]>([]);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [matchResult, setMatchResult] = useState<WaybillMatchResult | null>(null);
  const [showSheet, setShowSheet] = useState(false);
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const [researching, setResearching] = useState(false);

  useEffect(() => {
    capturedPreviewRef.current = capturedPreviewUrl;
  }, [capturedPreviewUrl]);

  const stopCameraStream = useCallback(() => {
    const stream = streamRef.current;
    if (stream) {
      stream.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {
          // Ignore track stop errors
        }
      });
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setTorchOn(false);
    setTorchSupported(false);
  }, []);

  const startCameraStream = useCallback(async () => {
    if (!isOpen) return;
    setCameraError(null);
    setScanPhase((prev) => (prev === 'results' ? prev : 'starting'));

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setCameraError(
        'Live camera preview is unavailable on this browser. You can upload or test a waybill photo, or enter details manually.'
      );
      setScanPhase('manual_only');
      return;
    }

    stopCameraStream();

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: { ideal: facingMode },
          width: { ideal: 1920 },
          height: { ideal: 1080 },
        },
      });
      streamRef.current = stream;

      const videoTrack = stream.getVideoTracks()[0];
      if (videoTrack && typeof videoTrack.getCapabilities === 'function') {
        const caps = videoTrack.getCapabilities() as MediaTrackCapabilities & { torch?: boolean };
        setTorchSupported(Boolean(caps?.torch));
      }

      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
      }

      if (!capturedPreviewRef.current) {
        setScanPhase('live_ready');
        setStatusFeedback('Point at a handwritten or printed Nigerian waybill');
      }
    } catch (err: any) {
      const msg = String(err?.name || err?.message || '');
      if (/NotAllowedError|PermissionDenied/i.test(msg)) {
        setCameraError(
          'Camera permission was declined. Allow camera access in your device/browser settings, or upload a waybill photo below.'
        );
      } else if (/NotFoundError|DevicesNotFound/i.test(msg)) {
        setCameraError(
          'No camera was detected on this device. Upload a waybill photo or search by details manually.'
        );
      } else {
        setCameraError(
          'Could not open the live camera right now. You can upload a waybill photo or search manually.'
        );
      }
      setScanPhase('manual_only');
    }
  }, [isOpen, facingMode, stopCameraStream]);

  // Terminate OCR worker only when modal unmounts so reopening scanner reuses warm worker
  useEffect(() => {
    return () => {
      terminateOnDeviceOcr();
    };
  }, []);

  // Lock Android WebView pull-to-refresh + prewarm OCR & Nigeria geo cache while scanner is active
  useEffect(() => {
    if (!isOpen) return;
    const bridge = (window as any).StoqwiseAndroidUi;
    try {
      bridge?.setSwipeRefreshLocked?.(true);
    } catch {
      // Ignore bridge errors
    }

    ensureLocalNigeriaGeoCache();
    prewarmOnDeviceOcr();
    void startCameraStream();

    return () => {
      abortReasonRef.current = 'user';
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
      busyRef.current = false;
      stopCameraStream();
      try {
        bridge?.setSwipeRefreshLocked?.(false);
      } catch {
        // Ignore bridge errors
      }
    };
  }, [isOpen, startCameraStream, stopCameraStream]);

  const applyExtractedFields = useCallback((ext: any, uncertain?: string[], warn?: string[]) => {
    setCustomerName(ext?.customerName || '');
    setSenderName(ext?.senderName || '');
    setDestinationTown(ext?.destinationTown || '');
    setDestinationState(ext?.destinationState || '');
    setParcelDescription(ext?.parcelDescription || '');
    setPhoneNumber(ext?.phoneNumber || '');
    setQuantity(
      typeof ext?.quantity === 'number' && ext.quantity >= 1 ? String(ext.quantity) : ''
    );
    setWaybillRefText(ext?.waybillRefText || '');
    if (ext?.rawOcrText) {
      setRawOcrText(String(ext.rawOcrText));
    }
    if (Array.isArray(uncertain)) {
      setUncertainFields(uncertain);
    }
    if (Array.isArray(warn)) {
      setWarnings(warn);
    }
  }, []);

  const applyServerAnalysis = useCallback(
    (data: any) => {
      applyExtractedFields(data?.extracted || {}, data?.uncertainFields || [], data?.warnings || []);
      setMatchResult(data?.matchResult || null);
      setScanPhase('results');
      setShowSheet(true);
      setStatusFeedback('Waybill analysis complete');
    },
    [applyExtractedFields]
  );

  const streamLensBackend = useCallback(
    async (payload: {
      ocrText: string;
      ocrConfidence: number;
      imageDataUrl?: string;
      mimeType?: string;
    }) => {
      if (!user) return null;

      abortReasonRef.current = 'user';
      abortControllerRef.current?.abort();
      abortReasonRef.current = null;
      const controller = new AbortController();
      abortControllerRef.current = controller;
      const timeoutId = window.setTimeout(() => {
        abortReasonRef.current = 'timeout';
        controller.abort();
      }, 16000);

      try {
        const res = await fetch('/api/ai/scan-waybill-lens-stream', {
          method: 'POST',
          signal: controller.signal,
          headers: {
            'Content-Type': 'application/json',
            'x-user-id': user.id,
            'x-company-id': user.companyId,
          },
          body: JSON.stringify(payload),
        });

        if (!res.ok) {
          const errJson = await res.json().catch(() => ({}));
          throw new Error(errJson?.error || 'Could not interpret waybill.');
        }

        const contentType = res.headers.get('content-type') || '';
        if (!res.body || contentType.includes('application/json')) {
          const singleData = await res.json();
          if (!singleData?.success) {
            throw new Error(singleData?.error || 'Could not interpret waybill.');
          }
          applyServerAnalysis(singleData);
          return singleData;
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let latestExtracted: any = null;
        let latestUncertain: string[] = [];
        let latestWarnings: string[] = [];
        let finalMatchResult: WaybillMatchResult | null = null;
        let analysisMode: 'vision' | 'ocr_text' = payload.imageDataUrl ? 'vision' : 'ocr_text';

        const handleLine = (line: string) => {
          const trimmed = line.trim();
          if (!trimmed) return;
          const evt = JSON.parse(trimmed);
          if (evt.type === 'error') {
            throw new Error(evt.error || 'Could not interpret waybill.');
          }
          if (evt.type === 'extracted') {
            analysisMode = evt.analysisMode || analysisMode;
            latestExtracted = evt.extracted || {};
            latestUncertain = Array.isArray(evt.uncertainFields) ? evt.uncertainFields : [];
            latestWarnings = Array.isArray(evt.warnings) ? evt.warnings : [];

            applyExtractedFields(latestExtracted, latestUncertain, latestWarnings);
            setScanPhase('matching');
            setStatusFeedback('Verifying live STOQWISE parcel records...');

            // Update local candidate matches immediately while authoritative Postgres verification completes
            if (latestConsignmentsRef.current.length > 0) {
              const localMatches = previewLocalConsignmentMatches(
                latestExtracted,
                latestConsignmentsRef.current,
                latestBranchesRef.current
              );
              setMatchResult(localMatches);
            }
          } else if (evt.type === 'matches') {
            finalMatchResult = evt.matchResult || null;
            setMatchResult(finalMatchResult);
            setScanPhase('results');
            setStatusFeedback('Waybill analysis complete');
          }
        };

        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let newlineIdx = buffer.indexOf('\n');
          while (newlineIdx !== -1) {
            const line = buffer.slice(0, newlineIdx);
            buffer = buffer.slice(newlineIdx + 1);
            handleLine(line);
            newlineIdx = buffer.indexOf('\n');
          }
        }
        if (buffer.trim()) {
          handleLine(buffer);
        }

        return {
          success: true,
          analysisMode,
          extracted: latestExtracted,
          uncertainFields: latestUncertain,
          warnings: latestWarnings,
          matchResult: finalMatchResult,
        };
      } finally {
        window.clearTimeout(timeoutId);
      }
    },
    [user, applyExtractedFields, applyServerAnalysis]
  );

  const analyzeCapture = useCallback(
    async (opts: {
      ocrCanvas: HTMLCanvasElement;
      displayDataUrl: string;
      mode: 'auto' | 'manual' | 'deep_vision';
      ocrCacheKey?: string;
    }) => {
      if (!user || busyRef.current) return;
      if (company?.aiScannerEnabled === false) {
        setAnalysisError('AI Waybill Scanner is currently disabled for your company.');
        setScanPhase('error');
        setShowSheet(true);
        return;
      }

      busyRef.current = true;
      setAnalysisError(null);

      try {
        if (opts.mode !== 'auto') {
          setCapturedPreviewUrl(opts.displayDataUrl);
          setShowSheet(true);
        }

        setScanPhase('ocr_reading');
        setStatusFeedback(
          isOcrWorkerWarm() ? 'Reading waybill text...' : 'Capturing waybill...'
        );

        const ocrRes = await runOnDeviceOcr(opts.ocrCanvas, {
          cacheKey: opts.ocrCacheKey,
          maxWaitMs:
            opts.mode === 'auto'
              ? 2800
              : isOcrWorkerWarm()
              ? 3200
              : 900,
        });
        if (ocrRes.text) {
          setRawOcrText(ocrRes.text);
        }
        setOcrEngineUsed(ocrRes.engine);

        const ocrHash = normalizeOcrHash(ocrRes.text);
        const hasReadableOcr = isMeaningfulOcrText(ocrRes.text);

        // Auto mode efficiency guard: never hit the server if no readable text or same text as previous frame
        if (opts.mode === 'auto') {
          if (!hasReadableOcr) {
            setScanPhase('live_ready');
            setStatusFeedback('Hold steady over waybill text, or tap Capture for handwriting');
            return;
          }
          if (ocrHash && ocrHash === lastAnalyzedOcrHashRef.current) {
            setScanPhase('live_ready');
            setStatusFeedback('Waybill already scanned — tap Capture or move to next waybill');
            return;
          }
        }

        lastCapturedRef.current = {
          displayDataUrl: opts.displayDataUrl,
          ocrText: ocrRes.text,
          ocrConfidence: ocrRes.confidence,
        };

        // Reuse session cache when identical OCR text was already analyzed
        if (opts.mode !== 'deep_vision' && ocrHash && cachedResponsesRef.current.has(ocrHash)) {
          lastAnalyzedOcrHashRef.current = ocrHash;
          setCapturedPreviewUrl(opts.displayDataUrl);
          applyServerAnalysis(cachedResponsesRef.current.get(ocrHash));
          return;
        }

        // Freeze captured preview & open sheet immediately with instant <10ms local OCR preview
        setCapturedPreviewUrl(opts.displayDataUrl);
        setShowSheet(true);

        if (hasReadableOcr) {
          const quick = quickParseWaybillOcr(ocrRes.text);
          applyExtractedFields(quick, [], []);
          if (latestConsignmentsRef.current.length > 0) {
            const instantMatches = previewLocalConsignmentMatches(
              quick,
              latestConsignmentsRef.current,
              latestBranchesRef.current
            );
            setMatchResult(instantMatches);
          }
        }

        setScanPhase('ai_analyzing');
        setStatusFeedback('Extracting customer, town, state & matching parcels...');

        // Smart payload sizing: skip uploading image bytes when on-device OCR already read clean text
        const shouldAttachImage =
          opts.mode === 'deep_vision' ||
          !hasReadableOcr ||
          ocrRes.confidence < 74 ||
          ocrRes.text.length < 22;

        setUsedVisionLastScan(shouldAttachImage);

        const fullData = await streamLensBackend({
          ocrText: ocrRes.text,
          ocrConfidence: ocrRes.confidence,
          ...(shouldAttachImage
            ? { imageDataUrl: opts.displayDataUrl, mimeType: 'image/jpeg' }
            : {}),
        });

        if (ocrHash && fullData?.extracted) {
          lastAnalyzedOcrHashRef.current = ocrHash;
          cachedResponsesRef.current.set(ocrHash, fullData);
        }
      } catch (err: any) {
        if (err?.name === 'AbortError') {
          if (abortReasonRef.current === 'user') {
            return;
          }
          setAnalysisError('Scan request took too long. Please retry or search manually.');
        } else {
          setAnalysisError(err?.message || 'Unable to analyze this waybill capture.');
        }
        setScanPhase('error');
        setShowSheet(true);
        setStatusFeedback('Analysis failed — retry or search manually');
      } finally {
        busyRef.current = false;
      }
    },
    [user, company?.aiScannerEnabled, applyExtractedFields, applyServerAnalysis, streamLensBackend]
  );

  // Intelligent background auto-scan loop: zero server calls until frame stabilizes and on-device OCR detects new text
  useEffect(() => {
    if (!isOpen || !autoRecognize || capturedPreviewUrl || showSheet || scanPhase === 'manual_only') {
      return;
    }

    const timer = window.setInterval(() => {
      const video = videoRef.current;
      if (!video || video.readyState < 2 || busyRef.current) return;

      const sample = sampleVideoFrameSignature(video);
      if (!sample) return;

      // Require adequate light & edge sharpness (avoid blurred camera motion)
      if (sample.meanLuma < 28 || sample.sharpness < 14) {
        stableTicksRef.current = 0;
        lastSampleSigRef.current = sample.signature;
        return;
      }

      const deltaFromPrev = computeSignatureDiff(sample.signature, lastSampleSigRef.current);
      lastSampleSigRef.current = sample.signature;

      if (deltaFromPrev < 7.5) {
        stableTicksRef.current += 1;
      } else {
        stableTicksRef.current = 0;
      }

      const deltaFromLastScan = computeSignatureDiff(sample.signature, lastScannedSigRef.current);
      if (stableTicksRef.current >= 2 && deltaFromLastScan >= 9) {
        stableTicksRef.current = 0;
        lastScannedSigRef.current = sample.signature;
        const captured = captureLensFrame(video);
        if (captured) {
          void analyzeCapture({ ...captured, mode: 'auto' });
        }
      }
    }, 850);

    return () => window.clearInterval(timer);
  }, [isOpen, autoRecognize, capturedPreviewUrl, showSheet, scanPhase, analyzeCapture]);

  const handleToggleTorch = async () => {
    const stream = streamRef.current;
    if (!stream) return;
    const track = stream.getVideoTracks()[0];
    if (!track) return;
    const next = !torchOn;
    try {
      await track.applyConstraints({ advanced: [{ torch: next } as any] });
      setTorchOn(next);
    } catch {
      setTorchSupported(false);
    }
  };

  const handleManualCapture = async (deepVision = false) => {
    const video = videoRef.current;
    if (!video || video.readyState < 2 || busyRef.current) return;
    const captured = captureLensFrame(video);
    if (!captured) return;
    await analyzeCapture({
      ...captured,
      mode: deepVision ? 'deep_vision' : 'manual',
    });
  };

  const handleRescanWithVision = async () => {
    const prev = lastCapturedRef.current;
    if (!prev || busyRef.current || !user) return;
    busyRef.current = true;
    setAnalysisError(null);
    setUsedVisionLastScan(true);
    setScanPhase('ai_analyzing');
    setStatusFeedback('Running deep AI Vision on captured photo...');
    try {
      await streamLensBackend({
        ocrText: prev.ocrText,
        ocrConfidence: prev.ocrConfidence,
        imageDataUrl: prev.displayDataUrl,
        mimeType: 'image/jpeg',
      });
    } catch (err: any) {
      if (err?.name === 'AbortError' && abortReasonRef.current === 'user') {
        return;
      }
      setAnalysisError(
        err?.name === 'AbortError'
          ? 'Vision scan took too long. Please retry or edit details manually.'
          : err?.message || 'Unable to run Vision analysis.'
      );
      setScanPhase('error');
    } finally {
      busyRef.current = false;
    }
  };

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || busyRef.current) return;
    try {
      const prepared = await fileToOcrCanvas(file);
      await analyzeCapture({
        ...prepared,
        mode: 'manual',
        ocrCacheKey: prepared.fileSignature,
      });
    } catch (err: any) {
      setAnalysisError(err?.message || 'Could not read the selected image.');
      setShowSheet(true);
    }
  };

  const handleRetryScan = () => {
    abortReasonRef.current = 'user';
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    busyRef.current = false;
    lastCapturedRef.current = null;
    setCapturedPreviewUrl(null);
    setShowSheet(false);
    setAnalysisError(null);
    setMatchResult(null);
    setWarnings([]);
    setUncertainFields([]);
    setUsedVisionLastScan(false);
    lastAnalyzedOcrHashRef.current = '';
    lastScannedSigRef.current = null;
    stableTicksRef.current = 0;
    if (streamRef.current) {
      setScanPhase('live_ready');
      setStatusFeedback('Align waybill text inside the frame');
    } else {
      void startCameraStream();
    }
  };

  const handleManualReMatch = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!user || researching) return;
    setResearching(true);
    setAnalysisError(null);
    try {
      const res = await fetch('/api/ai/match-waybills', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-user-id': user.id,
          'x-company-id': user.companyId,
        },
        body: JSON.stringify({
          customerName,
          senderName,
          destinationTown,
          destinationState,
          parcelDescription,
          phoneNumber,
          quantity: quantity.trim() ? Number(quantity) : null,
          waybillRefText,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Could not match parcel records.');
      }
      setMatchResult(data.matchResult);
      setScanPhase('results');
    } catch (err: any) {
      setAnalysisError(err?.message || 'Failed to search STOQWISE records.');
    } finally {
      setResearching(false);
    }
  };

  const renderStatusLabel = (status: string) => {
    const map: Record<string, { dot: string; text: string; label: string }> = {
      collected: { dot: 'bg-emerald-500', text: 'text-emerald-700', label: 'Collected' },
      partially_collected: { dot: 'bg-[#FF922E]', text: 'text-[#B85908]', label: 'Partially Collected' },
      damaged: { dot: 'bg-rose-500', text: 'text-rose-700', label: 'Damaged' },
      dispatched: { dot: 'bg-teal-600', text: 'text-teal-700', label: 'Dispatched' },
      customer_registered: { dot: 'bg-amber-500', text: 'text-amber-700', label: 'Pre-Registered' },
      in_storage: { dot: 'bg-[#2457D6]', text: 'text-[#2457D6]', label: 'In Storage' },
    };
    const cfg = map[status] || { dot: 'bg-slate-500', text: 'text-slate-700', label: status.replace(/_/g, ' ') };
    return (
      <span className={`inline-flex items-center gap-1.5 text-xs font-bold ${cfg.text}`}>
        <span className={`w-2 h-2 rounded-full ${cfg.dot}`} />
        <span>{cfg.label}</span>
      </span>
    );
  };

  if (!isOpen) return null;

  const isProcessing =
    scanPhase === 'ocr_reading' || scanPhase === 'ai_analyzing' || scanPhase === 'matching';

  return (
    <ModalPortal closeOnEscape onClose={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="STOQWISE AI Waybill Lens Scanner"
        className="fixed inset-0 z-[120] bg-[#060D1C] text-white flex flex-col lg:flex-row overflow-hidden select-none"
      >
        {/* LEFT / MAIN: Full-Screen Camera Viewfinder */}
        <div className="relative flex-1 min-h-0 flex flex-col bg-black overflow-hidden">
          {/* Live Video Stream or Frozen Capture */}
          {capturedPreviewUrl ? (
            <img
              src={capturedPreviewUrl}
              alt="Captured waybill preview"
              className="absolute inset-0 w-full h-full object-contain bg-[#060D1C]"
            />
          ) : (
            <video
              ref={videoRef}
              playsInline
              autoPlay
              muted
              className={`absolute inset-0 w-full h-full object-cover ${
                facingMode === 'user' ? '-scale-x-100' : ''
              }`}
            />
          )}

          {/* Top Gradient Scrim + Optical Controls */}
          <div className="relative z-20 flex items-center justify-between gap-3 px-4 sm:px-6 pt-4 pb-6 bg-gradient-to-b from-black/80 via-black/45 to-transparent">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[44px] min-w-[44px] rounded-full bg-white/15 hover:bg-white/25 backdrop-blur-md flex items-center justify-center text-white transition-colors cursor-pointer shrink-0"
                aria-label="Close Scan Waybill"
              >
                <X className="w-5 h-5" />
              </button>
              <div className="min-w-0">
                <h2 className="text-base sm:text-lg font-bold text-white truncate flex items-center gap-2">
                  <ScanSearch className="w-4 h-4 text-[#FF922E] shrink-0" />
                  <span>Scan Waybill</span>
                </h2>
                <p className="text-xs text-slate-300 truncate">
                  Handwritten &amp; printed waybill recognition
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setAutoRecognize((v) => !v)}
                className={`min-h-[40px] px-3 rounded-xl text-xs font-semibold backdrop-blur-md border transition-colors cursor-pointer whitespace-nowrap ${
                  autoRecognize
                    ? 'bg-[#2457D6]/85 border-[#9EC0FF]/50 text-white'
                    : 'bg-black/50 border-white/20 text-slate-200 hover:bg-white/15'
                }`}
              >
                {autoRecognize ? 'Auto OCR: On' : 'Auto OCR: Off'}
              </button>

              {torchSupported && !capturedPreviewUrl && (
                <button
                  type="button"
                  onClick={handleToggleTorch}
                  className={`min-h-[44px] min-w-[44px] rounded-full backdrop-blur-md border flex items-center justify-center transition-colors cursor-pointer ${
                    torchOn
                      ? 'bg-[#FF922E] border-[#FF922E] text-[#101C36]'
                      : 'bg-black/50 border-white/25 text-white hover:bg-white/15'
                  }`}
                  aria-label={torchOn ? 'Turn off flashlight' : 'Turn on flashlight'}
                  title={torchOn ? 'Flashlight On' : 'Flashlight'}
                >
                  {torchOn ? <Flashlight className="w-5 h-5" /> : <FlashlightOff className="w-5 h-5" />}
                </button>
              )}

              {!capturedPreviewUrl && !cameraError && (
                <button
                  type="button"
                  onClick={() =>
                    setFacingMode((m) => (m === 'environment' ? 'user' : 'environment'))
                  }
                  className="min-h-[44px] min-w-[44px] rounded-full bg-black/50 border border-white/25 text-white hover:bg-white/15 backdrop-blur-md flex items-center justify-center transition-colors cursor-pointer"
                  aria-label="Switch camera"
                  title="Switch camera"
                >
                  <SwitchCamera className="w-5 h-5" />
                </button>
              )}
            </div>
          </div>

          {/* Center Lens Viewfinder Reticle / Camera Fallback */}
          <div className="relative z-10 flex-1 flex flex-col items-center justify-center px-5 pointer-events-none">
            {cameraError && !capturedPreviewUrl ? (
              <div className="pointer-events-auto max-w-md w-full bg-[#101C36]/95 border border-white/15 rounded-3xl p-6 text-center space-y-4 shadow-2xl">
                <div className="w-12 h-12 rounded-2xl bg-[#2457D6]/25 text-[#9EC0FF] flex items-center justify-center mx-auto">
                  <Camera className="w-6 h-6" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-white">Camera Preview Unavailable</h3>
                  <p className="text-xs text-slate-300 mt-1.5 leading-relaxed">{cameraError}</p>
                </div>
                <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() => uploadInputRef.current?.click()}
                    className="flex-1 min-h-[44px] px-4 py-2.5 rounded-xl bg-[#2457D6] hover:bg-[#1D46B8] text-white text-xs font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <ImageUp className="w-4 h-4" />
                    <span>Upload Waybill Photo</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowSheet(true)}
                    className="flex-1 min-h-[44px] px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <FileEdit className="w-4 h-4 text-[#FF922E]" />
                    <span>Search Manually</span>
                  </button>
                </div>
              </div>
            ) : (
              <>
                {/* Google Lens-inspired Corner Frame */}
                <div className="relative w-full max-w-md aspect-[4/3] sm:aspect-[16/10] rounded-2xl">
                  {/* Subtle dark vignette mask outside frame when live */}
                  <div className="absolute inset-0 rounded-2xl ring-1 ring-white/20 shadow-[0_0_0_9999px_rgba(6,13,28,0.42)]" />

                  {/* Four crisp Lens corner brackets */}
                  <span className="absolute -top-0.5 -left-0.5 w-8 h-8 border-t-[3px] border-l-[3px] border-[#FF922E] rounded-tl-2xl" />
                  <span className="absolute -top-0.5 -right-0.5 w-8 h-8 border-t-[3px] border-r-[3px] border-[#FF922E] rounded-tr-2xl" />
                  <span className="absolute -bottom-0.5 -left-0.5 w-8 h-8 border-b-[3px] border-l-[3px] border-[#2457D6] rounded-bl-2xl" />
                  <span className="absolute -bottom-0.5 -right-0.5 w-8 h-8 border-b-[3px] border-r-[3px] border-[#2457D6] rounded-br-2xl" />

                  {/* Animated Scanning Sweep Beam (compositor transform only) */}
                  {(isProcessing || (!capturedPreviewUrl && autoRecognize)) && (
                    <div className="absolute inset-x-3 top-2 bottom-2 overflow-hidden rounded-xl">
                      <div
                        className={`w-full h-0.5 translate-y-12 bg-gradient-to-r from-transparent via-[#FF922E] to-transparent shadow-[0_0_12px_rgba(255,146,46,0.9)] ${
                          isProcessing ? 'animate-bounce' : 'animate-pulse'
                        }`}
                      />
                    </div>
                  )}

                  {/* Active Processing Indicator inside Frame */}
                  {isProcessing && (
                    <div className="absolute inset-0 flex items-center justify-center bg-[#060D1C]/50 backdrop-blur-[1px] rounded-2xl">
                      <div className="bg-[#101C36]/95 border border-white/20 px-4 py-3 rounded-2xl flex items-center gap-2.5 shadow-xl">
                        <Loader2 className="w-4 h-4 text-[#FF922E] animate-spin shrink-0" />
                        <span className="text-xs font-semibold text-white">{statusFeedback}</span>
                      </div>
                    </div>
                  )}
                </div>

                {/* Live Guidance Text Below Frame */}
                <div className="mt-5 px-4 py-2 rounded-xl bg-black/65 backdrop-blur-md text-center max-w-md">
                  <p className="text-xs font-medium text-slate-100">{statusFeedback}</p>
                </div>
              </>
            )}
          </div>

          {/* Bottom Thumb-Zone Camera Controls */}
          <div className="relative z-20 px-4 sm:px-6 pt-6 pb-6 bg-gradient-to-t from-black/90 via-black/65 to-transparent flex items-center justify-between gap-3">
            {/* Left: Upload / Test Image */}
            <button
              type="button"
              disabled={isProcessing}
              onClick={() => uploadInputRef.current?.click()}
              className="min-h-[44px] px-3.5 py-2.5 rounded-xl bg-white/12 hover:bg-white/22 border border-white/20 text-white text-xs font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer disabled:opacity-50"
            >
              <ImageUp className="w-4 h-4 text-[#9EC0FF]" />
              <span className="whitespace-nowrap">Upload Photo</span>
            </button>
            <input
              ref={uploadInputRef}
              type="file"
              accept="image/*"
              onChange={handlePhotoUpload}
              className="hidden"
            />

            {/* Center: Shutter / Retry */}
            {capturedPreviewUrl ? (
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={handleRetryScan}
                  className="min-h-[48px] px-5 py-2.5 rounded-full bg-[#FF922E] hover:bg-[#EA7C17] text-[#101C36] text-xs font-bold inline-flex items-center gap-2 shadow-lg transition-transform active:scale-95 cursor-pointer"
                >
                  <RotateCcw className="w-4 h-4" />
                  <span>Scan Again</span>
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={isProcessing || Boolean(cameraError)}
                onClick={() => handleManualCapture(false)}
                aria-label="Capture waybill photo and analyze"
                className="w-16 h-16 rounded-full border-4 border-white bg-[#2457D6] hover:bg-[#2F66EE] disabled:opacity-40 flex items-center justify-center shadow-xl transition-transform active:scale-95 cursor-pointer shrink-0"
              >
                {isProcessing ? (
                  <Loader2 className="w-6 h-6 text-white animate-spin" />
                ) : (
                  <Camera className="w-6 h-6 text-white" />
                )}
              </button>
            )}

            {/* Right: Manual Correction / Results Drawer Toggle */}
            <button
              type="button"
              onClick={() => setShowSheet((v) => !v)}
              className="min-h-[44px] px-3.5 py-2.5 rounded-xl bg-white/12 hover:bg-white/22 border border-white/20 text-white text-xs font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer"
            >
              <FileEdit className="w-4 h-4 text-[#FF922E]" />
              <span className="whitespace-nowrap">
                {matchResult ? `Results (${matchResult.matches.length})` : 'Manual'}
              </span>
            </button>
          </div>
        </div>

        {/* RIGHT / BOTTOM SHEET: Extracted AI Intelligence, Manual Correction & Ranked STOQWISE Matches */}
        {(showSheet || matchResult || analysisError) && (
          <div className="w-full lg:w-[480px] xl:w-[520px] max-h-[68vh] lg:max-h-full bg-white text-[#101C36] border-t lg:border-t-0 lg:border-l border-[#DCE6FA] flex flex-col overflow-hidden z-30 shadow-2xl">
            {/* Sheet Header */}
            <div className="px-5 py-4 bg-[#101C36] text-white flex items-center justify-between gap-3 shrink-0">
              <div>
                <h3 className="text-sm sm:text-base font-bold text-white flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-[#FF922E]" />
                  <span>Waybill Recognition &amp; Matches</span>
                </h3>
                <p className="text-xs text-slate-300 mt-0.5">
                  {isProcessing
                    ? statusFeedback
                    : 'Verify extracted fields and select the exact parcel record'}
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleRetryScan}
                  className="min-h-[40px] px-3 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Retry</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowSheet(false)}
                  className="lg:hidden min-h-[40px] min-w-[40px] rounded-xl bg-white/10 hover:bg-white/20 text-white flex items-center justify-center cursor-pointer"
                  aria-label="Hide results sheet"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Scrollable Body */}
            <div className="flex-1 overflow-y-auto overscroll-contain p-5 space-y-5">
              {isProcessing && (
                <div className="p-3.5 rounded-2xl bg-[#EEF4FF] border border-[#C5D6F5] text-[#101C36] text-xs flex items-center gap-2.5">
                  <Loader2 className="w-4 h-4 text-[#2457D6] animate-spin shrink-0" />
                  <span className="font-semibold">{statusFeedback}</span>
                </div>
              )}

              {!isProcessing && lastCapturedRef.current && !usedVisionLastScan && (
                <div className="p-3 rounded-2xl bg-[#F5F8FF] border border-[#DCE6FA] flex items-center justify-between gap-3">
                  <p className="text-[11px] text-slate-600">
                    Fast text-only recognition used. Handwritten label incomplete?
                  </p>
                  <button
                    type="button"
                    onClick={handleRescanWithVision}
                    className="shrink-0 min-h-[34px] px-3 py-1.5 rounded-xl bg-[#2457D6] hover:bg-[#1D46B8] text-white text-[11px] font-bold cursor-pointer whitespace-nowrap"
                  >
                    Scan Photo with AI Vision
                  </button>
                </div>
              )}

              {analysisError && (
                <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start gap-2.5">
                  <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-bold">Recognition Notice</p>
                    <p className="mt-0.5">{analysisError}</p>
                  </div>
                </div>
              )}

              {warnings.length > 0 && (
                <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-xs space-y-1">
                  <p className="font-bold flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                    <span>Uncertainty Detected — Review Before Opening</span>
                  </p>
                  <ul className="list-disc list-inside text-[11px] text-amber-800 space-y-0.5">
                    {warnings.map((w, i) => (
                      <li key={i}>{w}</li>
                    ))}
                  </ul>
                </div>
              )}

              {/* RANKED MATCHING PARCELS */}
              {matchResult && (
                <section aria-label="Matching STOQWISE Parcels" className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="text-xs font-bold uppercase tracking-wider text-[#2457D6]">
                      Matching STOQWISE Parcels ({matchResult.matches.length})
                    </h4>
                    {matchResult.needsDisambiguation && (
                      <span className="text-[11px] font-bold text-[#B85908]">
                        Choose exact parcel
                      </span>
                    )}
                  </div>

                  <p className="text-xs text-slate-600 leading-relaxed">
                    {matchResult.summaryMessage}
                  </p>

                  {matchResult.matches.length === 0 ? (
                    <div className="p-5 rounded-2xl bg-[#EEF4FF] border border-[#C5D6F5] text-center space-y-1.5">
                      <Package className="w-7 h-7 text-[#2457D6] mx-auto opacity-75" />
                      <p className="text-xs font-bold text-[#101C36]">
                        No matching company parcels found
                      </p>
                      <p className="text-[11px] text-slate-600">
                        Correct the customer name, destination town, Nigerian state, or description below and tap Search Matching Parcels.
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {matchResult.matches.map((m, idx) => {
                        const c = m.consignment;
                        const confColor =
                          m.confidenceLevel === 'high'
                            ? 'text-emerald-700'
                            : m.confidenceLevel === 'medium'
                            ? 'text-[#B85908]'
                            : 'text-rose-700';

                        return (
                          <div
                            key={c.id}
                            className={`rounded-2xl border p-4 space-y-3 transition-colors ${
                              idx === 0 && !matchResult.isUncertain
                                ? 'bg-[#EEF4FF]/65 border-[#2457D6]'
                                : 'bg-white border-[#DCE6FA]'
                            }`}
                          >
                            {/* Header Row: Waybill Code & Confidence */}
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-2 min-w-0">
                                <span className="font-mono text-base font-bold text-[#2457D6]">
                                  {c.code}
                                </span>
                                <span className="text-slate-300" aria-hidden="true">·</span>
                                {renderStatusLabel(c.status)}
                              </div>
                              <span className={`text-xs font-bold tabular-nums shrink-0 ${confColor}`}>
                                {m.confidence}% confidence
                              </span>
                            </div>

                            {/* Core Parcel Record Details */}
                            <div className="grid grid-cols-2 gap-3 text-xs pt-2 border-t border-[#DCE6FA]">
                              <div>
                                <span className="text-slate-500 block">Customer Name</span>
                                <p className="font-bold text-[#101C36] mt-0.5">
                                  {c.receiverName || c.senderName || 'Unspecified'}
                                </p>
                                {c.receiverPhone && (
                                  <p className="text-[11px] text-slate-500 tabular-nums">
                                    {c.receiverPhone}
                                  </p>
                                )}
                              </div>
                              <div>
                                <span className="text-slate-500 block">Destination</span>
                                <p className="font-semibold text-[#101C36] mt-0.5">
                                  {m.resolvedDestination.display || c.toCity || 'Not specified'}
                                </p>
                                {c.fromCity && (
                                  <p className="text-[11px] text-slate-500">From {c.fromCity}</p>
                                )}
                              </div>
                              <div>
                                <span className="text-slate-500 block">Parcel Description</span>
                                <p className="font-medium text-[#101C36] mt-0.5">
                                  {c.description || 'Not recorded'}
                                </p>
                              </div>
                              <div>
                                <span className="text-slate-500 block">Quantity</span>
                                <p className="font-bold text-[#101C36] tabular-nums mt-0.5">
                                  {c.remainingCount} remaining / {c.parcelCount} total
                                </p>
                              </div>
                            </div>

                            {/* Match Reasons & Conflicts */}
                            {(m.matchReasons.length > 0 || m.conflicts.length > 0) && (
                              <div className="text-[11px] space-y-1 pt-2 border-t border-[#EEF4FF]">
                                {m.matchReasons.length > 0 && (
                                  <p className="text-emerald-800 flex items-start gap-1.5">
                                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                                    <span>{m.matchReasons.join(' · ')}</span>
                                  </p>
                                )}
                                {m.conflicts.length > 0 && (
                                  <p className="text-[#B85908] flex items-start gap-1.5">
                                    <AlertTriangle className="w-3.5 h-3.5 text-[#FF922E] shrink-0 mt-0.5" />
                                    <span>{m.conflicts.join(' · ')}</span>
                                  </p>
                                )}
                              </div>
                            )}

                            {/* Action: Open Full Parcel Record */}
                            <button
                              type="button"
                              onClick={() => {
                                onClose();
                                onOpenConsignment(c);
                              }}
                              className="w-full min-h-[42px] px-4 py-2 rounded-xl bg-[#101C36] hover:bg-[#1D46B8] text-white text-xs font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
                            >
                              <span>Open Full Parcel Record</span>
                              <ArrowRight className="w-3.5 h-3.5 text-[#FF922E]" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>
              )}

              {/* MANUAL CORRECTION & EXTRACTED DETAILS FORM */}
              <form
                onSubmit={handleManualReMatch}
                className="pt-4 border-t border-[#DCE6FA] space-y-3.5"
              >
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-[#101C36]">
                    Extracted Details (Editable)
                  </h4>
                  {rawOcrText && (
                    <button
                      type="button"
                      onClick={() => setShowRawOcr((v) => !v)}
                      className="text-[11px] font-semibold text-[#2457D6] hover:underline inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Eye className="w-3 h-3" />
                      <span>{showRawOcr ? 'Hide OCR Text' : 'View OCR Text'}</span>
                    </button>
                  )}
                </div>

                {showRawOcr && rawOcrText && (
                  <div className="p-3 rounded-xl bg-[#F5F8FF] border border-[#DCE6FA] text-[11px] font-mono text-slate-700 whitespace-pre-wrap max-h-32 overflow-y-auto">
                    {ocrEngineUsed && (
                      <p className="text-[10px] font-sans font-semibold text-slate-500 mb-1">
                        On-device engine: {ocrEngineUsed === 'text_detector' ? 'Native TextDetector' : 'Tesseract OCR'}
                      </p>
                    )}
                    {rawOcrText}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-semibold text-[#101C36] mb-1">
                      <span className="inline-flex items-center gap-1">
                        <UserIcon className="w-3.5 h-3.5 text-[#2457D6]" />
                        <span>Customer / Receiver Name</span>
                      </span>
                      {uncertainFields.includes('customerName') && (
                        <span className="ml-2 text-[10px] font-bold text-[#B85908]">
                          Verify name
                        </span>
                      )}
                    </label>
                    <input
                      type="text"
                      value={customerName}
                      onChange={(e) => setCustomerName(e.target.value)}
                      placeholder="e.g. John Okafor"
                      className={`w-full px-3 py-2 min-h-[42px] rounded-xl text-xs font-medium text-[#101C36] border focus:outline-none ${
                        uncertainFields.includes('customerName')
                          ? 'bg-amber-50 border-amber-400 focus:border-[#2457D6]'
                          : 'bg-[#EEF4FF] border-[#C5D6F5] focus:bg-white focus:border-[#2457D6]'
                      }`}
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-[#101C36] mb-1">
                      <span className="inline-flex items-center gap-1">
                        <MapPin className="w-3.5 h-3.5 text-[#2457D6]" />
                        <span>Destination Town / City</span>
                      </span>
                    </label>
                    <input
                      type="text"
                      value={destinationTown}
                      onChange={(e) => setDestinationTown(e.target.value)}
                      placeholder="e.g. Aba, Onitsha, Warri"
                      className={`w-full px-3 py-2 min-h-[42px] rounded-xl text-xs font-medium text-[#101C36] border focus:outline-none ${
                        uncertainFields.includes('destinationTown')
                          ? 'bg-amber-50 border-amber-400 focus:border-[#2457D6]'
                          : 'bg-[#EEF4FF] border-[#C5D6F5] focus:bg-white focus:border-[#2457D6]'
                      }`}
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-[#101C36] mb-1">
                      Destination State (Nigeria)
                    </label>
                    <select
                      value={destinationState}
                      onChange={(e) => setDestinationState(e.target.value)}
                      className="w-full px-3 py-2 min-h-[42px] bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl text-xs font-medium text-[#101C36] focus:bg-white focus:border-[#2457D6] focus:outline-none"
                    >
                      <option value="">Any / Unknown State</option>
                      {NIGERIAN_STATES.map((st) => (
                        <option key={st} value={st}>
                          {st}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="sm:col-span-2">
                    <label className="block text-xs font-semibold text-[#101C36] mb-1">
                      Parcel Description
                    </label>
                    <input
                      type="text"
                      value={parcelDescription}
                      onChange={(e) => setParcelDescription(e.target.value)}
                      placeholder="e.g. 2 cartons provisions, spare parts"
                      className="w-full px-3 py-2 min-h-[42px] bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl text-xs font-medium text-[#101C36] focus:bg-white focus:border-[#2457D6] focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-[#101C36] mb-1">
                      Phone Number (Optional)
                    </label>
                    <input
                      type="tel"
                      value={phoneNumber}
                      onChange={(e) => setPhoneNumber(e.target.value)}
                      placeholder="e.g. 0803..."
                      className="w-full px-3 py-2 min-h-[42px] bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl text-xs font-medium text-[#101C36] tabular-nums focus:bg-white focus:border-[#2457D6] focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-[#101C36] mb-1">
                      Sender Name (Optional)
                    </label>
                    <input
                      type="text"
                      value={senderName}
                      onChange={(e) => setSenderName(e.target.value)}
                      placeholder="If customer is sender"
                      className="w-full px-3 py-2 min-h-[42px] bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl text-xs font-medium text-[#101C36] focus:bg-white focus:border-[#2457D6] focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-[#101C36] mb-1">
                      Quantity (Optional)
                    </label>
                    <input
                      type="number"
                      min={1}
                      value={quantity}
                      onChange={(e) => setQuantity(e.target.value)}
                      placeholder="e.g. 2"
                      className="w-full px-3 py-2 min-h-[42px] bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl text-xs font-medium text-[#101C36] tabular-nums focus:bg-white focus:border-[#2457D6] focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-[#101C36] mb-1">
                      Written Ref (Optional)
                    </label>
                    <input
                      type="text"
                      value={waybillRefText}
                      onChange={(e) => setWaybillRefText(e.target.value.toUpperCase())}
                      placeholder="e.g. 58321"
                      className="w-full px-3 py-2 min-h-[42px] bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl text-xs font-mono font-bold text-[#101C36] uppercase focus:bg-white focus:border-[#2457D6] focus:outline-none"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={researching}
                  className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-gradient-to-r from-[#2457D6] to-[#1D46B8] hover:from-[#1D46B8] hover:to-[#101C36] text-white text-xs font-bold inline-flex items-center justify-center gap-2 transition-all shadow-sm cursor-pointer disabled:opacity-50"
                >
                  {researching ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Searching Parcels...</span>
                    </>
                  ) : (
                    <>
                      <Search className="w-4 h-4 text-[#FF922E]" />
                      <span>Search Matching Parcels</span>
                    </>
                  )}
                </button>
              </form>
            </div>
          </div>
        )}
      </div>
    </ModalPortal>
  );
};
