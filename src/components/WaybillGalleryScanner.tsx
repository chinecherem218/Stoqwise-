import React, { useEffect, useRef, useState } from 'react';
import {
  ScanLine,
  Loader2,
  AlertTriangle,
  CheckCircle2,
  RotateCcw,
  ZoomIn,
  WifiOff,
  X,
} from 'lucide-react';
import {
  IntakeProgressStage,
  WAYBILL_FIELD_LABELS,
  WAYBILL_OFFLINE_ERROR_MESSAGE,
  WaybillIntakeResult,
  submitWaybillForExtraction,
  validateGalleryWaybillFile,
} from '../utils/waybillIntakeEngine';

interface WaybillGalleryScannerProps {
  userId: string;
  companyId: string;
  isOpen: boolean;
  resetSignal: number;
  onScanResult: (result: WaybillIntakeResult) => void;
  onScanningChange?: (scanning: boolean) => void;
  onBeforeOpenGallery?: () => void;
}

interface SuccessBannerState {
  tone: 'emerald' | 'amber';
  title: string;
  warnings: string[];
  uncertainLabels: string[];
  imageTips: string[];
  metaNotes: string[];
  deepVerified: boolean;
}

function formatUncertainLabels(fields: string[]): string[] {
  const seen = new Set<string>();
  const labels: string[] = [];
  for (const key of fields) {
    const label = WAYBILL_FIELD_LABELS[key] || key;
    if (label && !seen.has(label)) {
      seen.add(label);
      labels.push(label);
    }
  }
  return labels;
}

const PROGRESS_WIDTH_STEPS = [
  'w-[6%]',
  'w-[10%]',
  'w-[15%]',
  'w-[20%]',
  'w-[25%]',
  'w-[30%]',
  'w-[35%]',
  'w-[40%]',
  'w-[45%]',
  'w-[50%]',
  'w-[55%]',
  'w-[60%]',
  'w-[65%]',
  'w-[70%]',
  'w-[75%]',
  'w-[80%]',
  'w-[85%]',
  'w-[90%]',
  'w-[95%]',
  'w-full',
] as const;

function getProgressWidthClass(pct: number): string {
  const clamped = Math.max(0, Math.min(100, pct));
  const idx = Math.min(PROGRESS_WIDTH_STEPS.length - 1, Math.floor(clamped / 5));
  return PROGRESS_WIDTH_STEPS[idx];
}

function buildMetaNotes(result: WaybillIntakeResult): string[] {
  const notes: string[] = [];
  if (result.autoCropped) notes.push('Auto-cropped');
  if (result.autoEnhanced || result.shadowNormalized) notes.push('Enhanced');
  if (result.autoRotatedDegrees || result.autoDeskewedDegrees) notes.push('Straightened');
  if (result.deepVerified) notes.push('Deep-verified');
  return notes;
}

export const WaybillGalleryScanner: React.FC<WaybillGalleryScannerProps> = ({
  userId,
  companyId,
  isOpen,
  resetSignal,
  onScanResult,
  onScanningChange,
  onBeforeOpenGallery,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const runSeqRef = useRef<number>(0);
  const lastFileRef = useRef<File | null>(null);

  const [stage, setStage] = useState<IntakeProgressStage>('idle');
  const [stageDetail, setStageDetail] = useState<string>('');
  const [progressPct, setProgressPct] = useState<number>(0);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [errorTips, setErrorTips] = useState<string[]>([]);
  const [lastAttemptWasDeep, setLastAttemptWasDeep] = useState<boolean>(false);
  const [successBanner, setSuccessBanner] = useState<SuccessBannerState | null>(null);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine !== false
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    setIsOnline(navigator.onLine !== false);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  const isScanning =
    stage === 'preparing' ||
    stage === 'uploading' ||
    stage === 'extracting' ||
    stage === 'rotating' ||
    stage === 'retrying';

  useEffect(() => {
    onScanningChange?.(isScanning);
  }, [isScanning, onScanningChange]);

  useEffect(() => {
    if (stage !== 'extracting' && stage !== 'rotating') return;
    const startedAt = Date.now();
    const timer = window.setInterval(() => {
      setProgressPct((prev) => {
        if (prev >= 91) return prev;
        const step = Math.max(1, Math.round((92 - prev) * 0.14));
        return Math.min(91, prev + step);
      });
      if (stage === 'extracting' && Date.now() - startedAt >= 4_200) {
        setStageDetail((prev) =>
          prev === 'Reading waybill details…' || prev === 'Deep-reading waybill details…'
            ? 'Still reading — double-checking details…'
            : prev
        );
      }
    }, 380);
    return () => window.clearInterval(timer);
  }, [stage]);

  const abortActiveScan = () => {
    runSeqRef.current += 1;
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
  };

  useEffect(() => {
    if (!isOpen) {
      abortActiveScan();
      setStage('idle');
      setStageDetail('');
      setProgressPct(0);
    }
  }, [isOpen]);

  useEffect(() => {
    abortActiveScan();
    lastFileRef.current = null;
    setStage('idle');
    setStageDetail('');
    setProgressPct(0);
    setErrorMessage(null);
    setErrorTips([]);
    setLastAttemptWasDeep(false);
    setSuccessBanner(null);
  }, [resetSignal]);

  useEffect(() => {
    return () => {
      abortActiveScan();
    };
  }, []);

  const executeScan = async (
    file: File,
    bypassCache = false,
    accuracyMode: 'balanced' | 'deep' = 'balanced'
  ) => {
    if (!isOnline || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
      setIsOnline(false);
      setErrorMessage(WAYBILL_OFFLINE_ERROR_MESSAGE);
      setErrorTips([]);
      setSuccessBanner(null);
      setStage('error');
      setProgressPct(0);
      return;
    }
    const validation = validateGalleryWaybillFile(file);
    if (!validation.valid) {
      setErrorMessage(validation.error || 'Invalid waybill image file.');
      setErrorTips([]);
      setSuccessBanner(null);
      setStage('error');
      setProgressPct(0);
      return;
    }

    abortActiveScan();
    const mySeq = ++runSeqRef.current;
    const controller = new AbortController();
    abortRef.current = controller;
    lastFileRef.current = file;

    setErrorMessage(null);
    setErrorTips([]);
    setSuccessBanner(null);
    setLastAttemptWasDeep(accuracyMode === 'deep');
    setStage('preparing');
    setStageDetail(
      accuracyMode === 'deep' ? 'Preparing high-clarity scan…' : 'Enhancing waybill image…'
    );
    setProgressPct(8);

    try {
      const result = await submitWaybillForExtraction({
        file,
        userId,
        companyId,
        signal: controller.signal,
        bypassCache,
        accuracyMode,
        onStageChange: (nextStage, detail, pct) => {
          if (runSeqRef.current !== mySeq) return;
          setStage(nextStage);
          if (detail !== undefined) setStageDetail(detail);
          if (typeof pct === 'number' && Number.isFinite(pct)) {
            setProgressPct(Math.max(0, Math.min(100, Math.round(pct))));
          }
        },
      });

      if (runSeqRef.current !== mySeq) return;

      const seconds = (result.elapsedMs / 1000).toFixed(1);
      const countLabel = `${result.populatedCount} field${result.populatedCount === 1 ? '' : 's'}`;
      const tips = Array.isArray(result.imageTips) ? result.imageTips.slice(0, 2) : [];

      if (result.populatedCount === 0) {
        setStage('error');
        setStageDetail('');
        setProgressPct(0);
        setErrorMessage(
          'No clear waybill fields could be read from that photo. Your current form fields were kept unchanged — try Deep Re-Scan or pick a clearer photo.'
        );
        setErrorTips(tips);
        return;
      }

      onScanResult(result);
      setStage('done');
      setStageDetail('');
      setProgressPct(100);

      const uncertainLabels = formatUncertainLabels(result.uncertainFields || []);
      const metaNotes = buildMetaNotes(result);
      const needsCare =
        result.warnings.length > 0 ||
        uncertainLabels.length > 0 ||
        result.confidence === 'low';

      if (result.mode === 'cached') {
        setSuccessBanner({
          tone: needsCare ? 'amber' : 'emerald',
          title: `Loaded ${countLabel} from recent scan — review and register`,
          warnings: result.warnings,
          uncertainLabels,
          imageTips: tips,
          metaNotes,
          deepVerified: Boolean(result.deepVerified),
        });
      } else if (result.deepVerified || result.mode === 'ai_verified') {
        setSuccessBanner({
          tone: needsCare ? 'amber' : 'emerald',
          title: `Deep scan extracted ${countLabel} in ${seconds}s — review before registering`,
          warnings: result.warnings,
          uncertainLabels,
          imageTips: tips,
          metaNotes,
          deepVerified: true,
        });
      } else {
        setSuccessBanner({
          tone: needsCare ? 'amber' : 'emerald',
          title: `Extracted ${countLabel} in ${seconds}s — please review before registering`,
          warnings: result.warnings,
          uncertainLabels,
          imageTips: tips,
          metaNotes,
          deepVerified: false,
        });
      }
    } catch (err: any) {
      if (runSeqRef.current !== mySeq) return;
      if (err?.name === 'AbortError') {
        setStage('idle');
        setStageDetail('');
        setProgressPct(0);
        return;
      }
      setStage('error');
      setStageDetail('');
      setProgressPct(0);
      setErrorMessage(
        err?.message || 'Unable to scan this waybill image. Your entered fields were kept intact.'
      );
      setErrorTips([]);
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
    }
  };

  const handleOpenGallery = () => {
    if (isScanning || !isOnline) return;
    onBeforeOpenGallery?.();
    const input = fileInputRef.current;
    if (!input) return;
    input.value = '';
    input.click();
  };

  const handleFileSelected = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    void executeScan(file, false, 'balanced');
  };

  const handleCancelScan = () => {
    abortActiveScan();
    setStage('idle');
    setStageDetail('');
    setProgressPct(0);
  };

  const handleRetryLast = () => {
    if (!lastFileRef.current || isScanning || !isOnline) return;
    void executeScan(lastFileRef.current, true, 'balanced');
  };

  const handleDeepRescan = () => {
    if (!lastFileRef.current || isScanning || !isOnline) return;
    void executeScan(lastFileRef.current, true, 'deep');
  };

  const activeStageLabel =
    stageDetail ||
    (stage === 'rotating'
      ? 'Straightening rotated waybill and re-reading…'
      : stage === 'uploading'
        ? 'Uploading waybill photo…'
        : stage === 'extracting'
          ? 'Reading waybill details…'
          : 'Scanning waybill…');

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
            Select a waybill photo from your gallery to extract sender, receiver, route, pricing, and parcel details for review.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={isScanning || !isOnline}
            onClick={handleOpenGallery}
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
              onClick={handleCancelScan}
              className="inline-flex items-center justify-center gap-1 px-3 min-h-[44px] rounded-xl text-xs font-semibold text-[#101C36] bg-white hover:bg-[#DCE6FA] border border-[#C5D6F5] transition-colors whitespace-nowrap cursor-pointer"
              aria-label="Cancel scan"
            >
              <X className="w-3.5 h-3.5" />
              <span>Cancel</span>
            </button>
          )}
        </div>
      </div>

      {/* Single gallery-only input (intentionally no capture attribute so the image gallery opens directly) */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        disabled={isScanning || !isOnline}
        onChange={handleFileSelected}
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
          <span className="leading-snug">{WAYBILL_OFFLINE_ERROR_MESSAGE}</span>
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
              <span className="font-medium truncate">{activeStageLabel}</span>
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
              className={`h-full bg-[#2457D6] transition-[width] duration-300 ease-out ${getProgressWidthClass(progressPct)}`}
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
          {errorTips.length > 0 && (
            <ul className="list-disc list-inside text-[11px] space-y-0.5 pl-6 text-rose-800/90">
              {errorTips.map((tip, idx) => (
                <li key={idx}>{tip}</li>
              ))}
            </ul>
          )}
          {lastFileRef.current && isOnline && (
            <div className="flex flex-wrap items-center gap-2 pl-6">
              {!lastAttemptWasDeep && (
                <button
                  type="button"
                  disabled={!isOnline}
                  onClick={handleDeepRescan}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#2457D6] hover:bg-[#1D46B8] text-white font-semibold text-[11px] transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <ZoomIn className="w-3 h-3" />
                  <span>Deep Re-Scan</span>
                </button>
              )}
              <button
                type="button"
                disabled={!isOnline}
                onClick={handleRetryLast}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white hover:bg-rose-100 border border-rose-300 text-rose-800 font-semibold text-[11px] transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Retry Scan</span>
              </button>
              <button
                type="button"
                disabled={!isOnline}
                onClick={handleOpenGallery}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white hover:bg-rose-100 border border-rose-300 text-rose-800 font-semibold text-[11px] transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <span>Choose Another Photo</span>
              </button>
            </div>
          )}
        </div>
      )}

      {successBanner && !isScanning && !errorMessage && (
        <div
          role="status"
          aria-live="polite"
          className={`p-3 rounded-xl text-xs space-y-2 border ${
            successBanner.tone === 'emerald'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-amber-50 border-amber-200 text-amber-900'
          }`}
        >
          <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2">
            <div className="space-y-1 min-w-0">
              <p className="font-semibold flex items-start gap-2">
                {successBanner.tone === 'emerald' ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                ) : (
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                )}
                <span className="tabular-nums leading-snug">{successBanner.title}</span>
              </p>
              {successBanner.metaNotes.length > 0 && (
                <p className="pl-6 text-[11px] font-medium opacity-75">
                  {successBanner.metaNotes.join(' · ')}
                </p>
              )}
            </div>

            {lastFileRef.current && !successBanner.deepVerified && (
              <button
                type="button"
                disabled={!isOnline}
                onClick={handleDeepRescan}
                className={`self-start ml-6 sm:ml-0 shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border font-semibold text-[11px] transition-colors whitespace-nowrap disabled:opacity-50 disabled:cursor-not-allowed ${
                  !isOnline
                    ? 'bg-white border-amber-200 text-amber-700'
                    : successBanner.tone === 'amber'
                      ? 'bg-white hover:bg-amber-100 border-amber-300 text-amber-900 cursor-pointer'
                      : 'bg-white hover:bg-emerald-100 border-emerald-300 text-emerald-900 cursor-pointer'
                }`}
              >
                <ZoomIn className="w-3 h-3" />
                <span>Deep Re-Scan</span>
              </button>
            )}
          </div>

          {successBanner.uncertainLabels.length > 0 && (
            <p className="pl-6 text-[11px] leading-snug">
              <span className="font-semibold">Double-check:</span>{' '}
              {successBanner.uncertainLabels.join(', ')}
            </p>
          )}

          {successBanner.warnings.length > 0 && (
            <ul className="list-disc list-inside text-[11px] space-y-0.5 pl-6 opacity-90">
              {successBanner.warnings.map((w, idx) => (
                <li key={idx}>{w}</li>
              ))}
            </ul>
          )}

          {successBanner.imageTips.length > 0 && (
            <p className="pl-6 text-[11px] opacity-80 leading-snug">
              {successBanner.imageTips.join(' ')}
            </p>
          )}
        </div>
      )}
    </section>
  );
};
