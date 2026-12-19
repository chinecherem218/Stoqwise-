import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  RotateCcw,
  ScanLine,
  ShieldCheck,
  WifiOff,
  X,
} from 'lucide-react';
import {
  SCAN_OFFLINE_ERROR_MESSAGE,
  isScanOffline,
  runWaybillScan,
} from '../scanCore/client';
import {
  SCAN_FIELD_LABELS,
  type ScanCoreResult,
  type ScanProgressEvent,
} from '../scanCore/types';
import { validateScanFile } from '../scanCore/imagePipeline';

interface WaybillScannerV2Props {
  userId: string;
  companyId: string;
  userEmail?: string;
  isOpen: boolean;
  resetSignal: number;
  onScanResult: (result: ScanCoreResult) => void;
  onScanningChange?: (scanning: boolean) => void;
  onBeforeOpenGallery?: () => void;
}

interface BannerState {
  tone: 'emerald' | 'amber';
  title: string;
  meta: string[];
  uncertainLabels: string[];
  warnings: string[];
  verified: boolean;
}

const PROGRESS_WIDTH_CLASSES = [
  'w-[6%]', 'w-[10%]', 'w-[15%]', 'w-[20%]', 'w-[25%]', 'w-[30%]', 'w-[35%]', 'w-[40%]',
  'w-[45%]', 'w-[50%]', 'w-[55%]', 'w-[60%]', 'w-[65%]', 'w-[70%]', 'w-[75%]', 'w-[80%]',
  'w-[85%]', 'w-[90%]', 'w-[95%]', 'w-full',
] as const;

function widthClassForPct(pct: number): string {
  const clamped = Math.max(0, Math.min(100, pct));
  return PROGRESS_WIDTH_CLASSES[Math.min(PROGRESS_WIDTH_CLASSES.length - 1, Math.floor(clamped / 5))];
}

function labelUncertain(fields: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const key of fields) {
    const label = SCAN_FIELD_LABELS[key] || key;
    if (label && !seen.has(label)) {
      seen.add(label);
      out.push(label);
    }
  }
  return out;
}

function buildMetaNotes(result: ScanCoreResult): string[] {
  const notes: string[] = [];
  if (result.preservedOriginal) notes.push('Original quality preserved');
  if (result.autoCropped) notes.push('Cropped');
  if (result.autoEnhanced) notes.push('Enhanced');
  if (result.rotatedDegrees || result.deskewDegrees) notes.push('Straightened');
  if (result.ocrUsed) notes.push('AI + OCR cross-checked');
  if (result.verified) notes.push('Verified');
  return notes;
}

export const WaybillScannerV2: React.FC<WaybillScannerV2Props> = ({
  userId,
  companyId,
  userEmail,
  isOpen,
  resetSignal,
  onScanResult,
  onScanningChange,
  onBeforeOpenGallery,
}) => {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const seqRef = useRef<number>(0);
  const lastFileRef = useRef<File | null>(null);

  const [stage, setStage] = useState<ScanProgressEvent['stage'] | 'idle'>('idle');
  const [stageMessage, setStageMessage] = useState<string>('');
  const [progressPct, setProgressPct] = useState<number>(0);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [banner, setBanner] = useState<BannerState | null>(null);
  const [lastWasDeep, setLastWasDeep] = useState<boolean>(false);
  const [isOnline, setIsOnline] = useState<boolean>(() => !isScanOffline());

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    setIsOnline(!isScanOffline());
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const isScanning =
    stage === 'analyzing' ||
    stage === 'preparing' ||
    stage === 'uploading' ||
    stage === 'scanning' ||
    stage === 'verifying' ||
    stage === 'rotating' ||
    stage === 'retrying';

  useEffect(() => {
    onScanningChange?.(isScanning);
  }, [isScanning, onScanningChange]);

  useEffect(() => {
    if (stage !== 'scanning' && stage !== 'verifying' && stage !== 'rotating') return;
    const timer = window.setInterval(() => {
      setProgressPct((prev) => (prev >= 92 ? prev : Math.min(92, prev + Math.max(1, Math.round((93 - prev) * 0.16)))));
    }, 350);
    return () => window.clearInterval(timer);
  }, [stage]);

  const cancelActive = () => {
    seqRef.current += 1;
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
  };

  useEffect(() => {
    if (!isOpen) {
      cancelActive();
      setStage('idle');
      setStageMessage('');
      setProgressPct(0);
    }
  }, [isOpen]);

  useEffect(() => {
    cancelActive();
    lastFileRef.current = null;
    setStage('idle');
    setStageMessage('');
    setProgressPct(0);
    setErrorMessage(null);
    setBanner(null);
    setLastWasDeep(false);
  }, [resetSignal]);

  useEffect(() => () => cancelActive(), []);

  const executeScan = async (file: File, options: { forceVerify?: boolean; bypassCache?: boolean } = {}) => {
    if (!isOnline || isScanOffline()) {
      setIsOnline(false);
      setErrorMessage(SCAN_OFFLINE_ERROR_MESSAGE);
      setBanner(null);
      setStage('error');
      setProgressPct(0);
      return;
    }

    const validation = validateScanFile(file);
    if (!validation.valid) {
      setErrorMessage(validation.error || 'Invalid waybill image.');
      setBanner(null);
      setStage('error');
      setProgressPct(0);
      return;
    }

    cancelActive();
    const mySeq = ++seqRef.current;
    const controller = new AbortController();
    abortRef.current = controller;
    lastFileRef.current = file;

    setErrorMessage(null);
    setBanner(null);
    setLastWasDeep(Boolean(options.forceVerify));
    setStage('analyzing');
    setStageMessage(options.forceVerify ? 'Preparing 2-pass verification scan…' : 'Checking image clarity…');
    setProgressPct(8);

    try {
      const result = await runWaybillScan({
        file,
        userId,
        companyId,
        userEmail,
        forceVerify: Boolean(options.forceVerify),
        bypassCache: Boolean(options.bypassCache),
        signal: controller.signal,
        onProgress: (ev) => {
          if (seqRef.current !== mySeq) return;
          setStage(ev.stage);
          setStageMessage(ev.message);
          setProgressPct(Math.max(0, Math.min(100, Math.round(ev.percent))));
        },
      });

      if (seqRef.current !== mySeq) return;

      if (result.populatedCount === 0) {
        setStage('error');
        setStageMessage('');
        setProgressPct(0);
        setErrorMessage(
          'No clear waybill details could be read from that photo. Your existing fields were kept unchanged — try Verify Scan or pick a clearer photo.'
        );
        return;
      }

      onScanResult(result);
      setStage('done');
      setStageMessage('');
      setProgressPct(100);

      const uncertainLabels = labelUncertain(result.uncertainFields);
      const needsReview =
        result.warnings.length > 0 || uncertainLabels.length > 0 || result.confidence === 'low';
      const seconds = (result.elapsedMs / 1000).toFixed(1);
      const fieldText = `${result.populatedCount} field${result.populatedCount === 1 ? '' : 's'}`;

      setBanner({
        tone: needsReview ? 'amber' : 'emerald',
        title: result.cached
          ? `Loaded ${fieldText} from recent scan — review before registering`
          : `Extracted ${fieldText} in ${seconds}s — review before registering`,
        meta: buildMetaNotes(result),
        uncertainLabels,
        warnings: result.warnings,
        verified: result.verified,
      });
    } catch (err: any) {
      if (seqRef.current !== mySeq) return;
      if (err?.name === 'AbortError') {
        setStage('idle');
        setStageMessage('');
        setProgressPct(0);
        return;
      }
      setStage('error');
      setStageMessage('');
      setProgressPct(0);
      setErrorMessage(
        err?.message || 'Unable to scan this waybill photo. Your entered fields were kept intact.'
      );
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
    }
  };

  const openGallery = () => {
    if (isScanning || !isOnline) return;
    onBeforeOpenGallery?.();
    const input = inputRef.current;
    if (!input) return;
    input.value = '';
    input.click();
  };

  const onFileSelected = (ev: React.ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    ev.target.value = '';
    if (!file) return;
    void executeScan(file);
  };

  const onCancel = () => {
    cancelActive();
    setStage('idle');
    setStageMessage('');
    setProgressPct(0);
  };

  const onRetry = () => {
    if (!lastFileRef.current || isScanning || !isOnline) return;
    void executeScan(lastFileRef.current, { bypassCache: true });
  };

  const onVerifyScan = () => {
    if (!lastFileRef.current || isScanning || !isOnline) return;
    void executeScan(lastFileRef.current, { forceVerify: true, bypassCache: true });
  };

  return (
    <section
      aria-label="Waybill scanner"
      className="p-4 rounded-2xl bg-[#EEF4FF] border border-[#C5D6F5] space-y-3"
    >
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
        <div className="min-w-0">
          <p className="text-xs font-bold text-[#101C36] flex items-center gap-1.5">
            <ScanLine className="w-4 h-4 text-[#2457D6] shrink-0" />
            <span>Scan Paper Waybill</span>
          </p>
          <p className="text-[11px] text-[#5C6F91] mt-0.5 leading-snug">
            Select a waybill photo to extract sender, receiver, route, pricing, stamps, and parcel details for review.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={isScanning || !isOnline}
            onClick={openGallery}
            className={`w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 min-h-[44px] rounded-xl text-xs font-bold text-white transition-all whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2457D6] focus-visible:ring-offset-2 ${
              !isOnline
                ? 'bg-[#5C6F91]/60 cursor-not-allowed'
                : isScanning
                  ? 'bg-[#2457D6]/75 cursor-wait'
                  : 'bg-[#2457D6] hover:bg-[#1D46B8] shadow-xs shadow-[#2457D6]/20 cursor-pointer'
            }`}
          >
            {isScanning ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                <span>Scanning…</span>
              </>
            ) : !isOnline ? (
              <>
                <WifiOff className="w-4 h-4 shrink-0" />
                <span>Scan Waybill</span>
              </>
            ) : (
              <>
                <ScanLine className="w-4 h-4 shrink-0" />
                <span>Scan Waybill</span>
              </>
            )}
          </button>

          {isScanning && (
            <button
              type="button"
              onClick={onCancel}
              className="inline-flex items-center justify-center gap-1 px-3 min-h-[44px] rounded-xl text-xs font-semibold text-[#101C36] bg-white hover:bg-[#DCE6FA] border border-[#C5D6F5] transition-colors whitespace-nowrap cursor-pointer"
              aria-label="Cancel scan"
            >
              <X className="w-3.5 h-3.5" />
              <span>Cancel</span>
            </button>
          )}
        </div>
      </div>

      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        disabled={isScanning || !isOnline}
        onChange={onFileSelected}
        className="sr-only"
        aria-label="Select waybill image from gallery"
      />

      {!isOnline && (
        <div
          role="status"
          aria-live="polite"
          className="px-3 py-2.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-start gap-2"
        >
          <WifiOff className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          <span className="leading-snug">{SCAN_OFFLINE_ERROR_MESSAGE}</span>
        </div>
      )}

      {isScanning && (
        <div
          role="status"
          aria-live="polite"
          className="px-3 py-2.5 rounded-xl bg-white border border-[#C5D6F5] text-xs text-[#101C36] space-y-2"
        >
          <div className="flex items-center justify-between gap-2.5">
            <div className="flex items-center gap-2 min-w-0">
              <Loader2 className="w-4 h-4 text-[#2457D6] animate-spin shrink-0" />
              <span className="font-medium truncate">{stageMessage || 'Reading waybill…'}</span>
            </div>
            {progressPct > 0 && (
              <span className="text-[11px] font-semibold text-[#5C6F91] tabular-nums shrink-0">
                {progressPct}%
              </span>
            )}
          </div>
          <div
            className="h-1.5 w-full rounded-full bg-[#DCE6FA] overflow-hidden"
            role="progressbar"
            aria-valuenow={progressPct}
            aria-valuemin={0}
            aria-valuemax={100}
          >
            <div
              className={`h-full bg-[#2457D6] transition-[width] duration-300 ease-out ${widthClassForPct(progressPct)}`}
            />
          </div>
        </div>
      )}

      {errorMessage && !isScanning && (
        <div
          role="alert"
          className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-900 text-xs space-y-2"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
            <span className="leading-relaxed">{errorMessage}</span>
          </div>
          {lastFileRef.current && isOnline && (
            <div className="flex flex-wrap items-center gap-2 pl-6">
              {!lastWasDeep && (
                <button
                  type="button"
                  onClick={onVerifyScan}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#2457D6] hover:bg-[#1D46B8] text-white font-semibold text-[11px] transition-colors cursor-pointer"
                >
                  <ShieldCheck className="w-3 h-3" />
                  <span>Deep Re-Scan (Verify)</span>
                </button>
              )}
              <button
                type="button"
                onClick={onRetry}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white hover:bg-rose-100 border border-rose-300 text-rose-800 font-semibold text-[11px] transition-colors cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Retry Scan</span>
              </button>
              <button
                type="button"
                onClick={openGallery}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white hover:bg-rose-100 border border-rose-300 text-rose-800 font-semibold text-[11px] transition-colors cursor-pointer"
              >
                <span>Choose Another Photo</span>
              </button>
            </div>
          )}
        </div>
      )}

      {banner && !isScanning && !errorMessage && (
        <div
          role="status"
          aria-live="polite"
          className={`p-3 rounded-xl text-xs space-y-2 border ${
            banner.tone === 'emerald'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-amber-50 border-amber-200 text-amber-900'
          }`}
        >
          <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2">
            <div className="space-y-1 min-w-0">
              <p className="font-semibold flex items-start gap-2">
                {banner.tone === 'emerald' ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                ) : (
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                )}
                <span className="tabular-nums leading-snug">{banner.title}</span>
              </p>
              {banner.meta.length > 0 && (
                <p className="pl-6 text-[11px] font-medium opacity-75">
                  {banner.meta.join(' · ')}
                </p>
              )}
            </div>

            {lastFileRef.current && !banner.verified && (
              <button
                type="button"
                disabled={!isOnline}
                onClick={onVerifyScan}
                className={`self-start ml-6 sm:ml-0 shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border font-semibold text-[11px] transition-colors whitespace-nowrap disabled:opacity-50 disabled:cursor-not-allowed ${
                  banner.tone === 'amber'
                    ? 'bg-white hover:bg-amber-100 border-amber-300 text-amber-900 cursor-pointer'
                    : 'bg-white hover:bg-emerald-100 border-emerald-300 text-emerald-900 cursor-pointer'
                }`}
              >
                <ShieldCheck className="w-3 h-3" />
                <span>Deep Re-Scan (Verify)</span>
              </button>
            )}
          </div>

          {banner.uncertainLabels.length > 0 && (
            <p className="pl-6 text-[11px] leading-snug">
              <span className="font-semibold">Double-check:</span>{' '}
              {banner.uncertainLabels.join(', ')}
            </p>
          )}

          {banner.warnings.length > 0 && (
            <ul className="list-disc list-inside text-[11px] space-y-0.5 pl-6 opacity-90">
              {banner.warnings.map((w, idx) => (
                <li key={idx}>{w}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
};
