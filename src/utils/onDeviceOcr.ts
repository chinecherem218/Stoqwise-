import type { Worker } from 'tesseract.js';

export interface OnDeviceOcrResult {
  text: string;
  confidence: number;
  engine: 'text_detector' | 'tesseract' | 'none';
  elapsedMs: number;
  timedOut?: boolean;
  cached?: boolean;
}

let tesseractWorkerPromise: Promise<Worker> | null = null;
let tesseractWorkerReady = false;

// Cache recent OCR runs in-session so identical frames/uploads never repeat extraction
const ocrResultCache = new Map<string, OnDeviceOcrResult>();

async function getTesseractWorker(): Promise<Worker> {
  if (!tesseractWorkerPromise) {
    tesseractWorkerPromise = (async () => {
      const { createWorker, PSM } = await import('tesseract.js');
      const worker = await createWorker('eng', 1, {
        // Keep console silent so live OCR never spams browser logs
        logger: () => {},
      });
      await worker.setParameters({
        // Single uniform text block avoids expensive layout page segmentation passes
        tessedit_pageseg_mode: PSM.SINGLE_BLOCK,
      });
      tesseractWorkerReady = true;
      return worker;
    })().catch((err) => {
      tesseractWorkerPromise = null;
      tesseractWorkerReady = false;
      throw err;
    });
  }
  return tesseractWorkerPromise;
}

/**
 * Starts loading Tesseract WASM & English traineddata in background as soon as scanner opens,
 * eliminating the 8-15s cold-start stall on the first mobile capture.
 */
export function prewarmOnDeviceOcr(): void {
  if (typeof window === 'undefined') return;
  const TextDetectorCtor = (window as any).TextDetector;
  if (typeof TextDetectorCtor === 'function') {
    // Native TextDetector has no cold init cost, still prewarm Tesseract only if needed later
    return;
  }
  void getTesseractWorker().catch(() => {});
}

export function isOcrWorkerWarm(): boolean {
  if (typeof window !== 'undefined' && typeof (window as any).TextDetector === 'function') {
    return true;
  }
  return tesseractWorkerReady;
}

export async function terminateOnDeviceOcr(): Promise<void> {
  if (!tesseractWorkerPromise) return;
  try {
    const worker = await tesseractWorkerPromise;
    await worker.terminate();
  } catch {
    // Ignore cleanup errors
  } finally {
    tesseractWorkerPromise = null;
    tesseractWorkerReady = false;
  }
}

/**
 * Lightweight frame metrics on a 64x48 downsampled region to:
 * 1) Avoid running OCR on blurry motion frames
 * 2) Avoid re-running OCR on identical stationary frames
 */
export function sampleVideoFrameSignature(
  video: HTMLVideoElement,
  roiNorm = { x: 0.08, y: 0.16, w: 0.84, h: 0.56 }
): { signature: Uint8Array; sharpness: number; meanLuma: number } | null {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (!vw || !vh) return null;

  const w = 64;
  const h = 48;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;

  const sx = Math.max(0, Math.round(vw * roiNorm.x));
  const sy = Math.max(0, Math.round(vh * roiNorm.y));
  const sw = Math.max(16, Math.round(vw * roiNorm.w));
  const sh = Math.max(16, Math.round(vh * roiNorm.h));

  ctx.drawImage(video, sx, sy, sw, sh, 0, 0, w, h);
  const { data } = ctx.getImageData(0, 0, w, h);
  const luma = new Uint8Array(w * h);
  let sum = 0;

  for (let i = 0; i < w * h; i++) {
    const p = i * 4;
    const y = Math.round(data[p] * 0.299 + data[p + 1] * 0.587 + data[p + 2] * 0.114);
    luma[i] = y;
    sum += y;
  }

  let gradSum = 0;
  let gradCount = 0;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const idx = y * w + x;
      const gx = Math.abs(luma[idx + 1] - luma[idx - 1]);
      const gy = Math.abs(luma[idx + w] - luma[idx - w]);
      gradSum += gx + gy;
      gradCount++;
    }
  }

  return {
    signature: luma,
    sharpness: gradCount > 0 ? gradSum / gradCount : 0,
    meanLuma: sum / (w * h),
  };
}

export function computeSignatureDiff(a: Uint8Array | null, b: Uint8Array | null): number {
  if (!a || !b || a.length !== b.length) return 255;
  let total = 0;
  for (let i = 0; i < a.length; i++) {
    total += Math.abs(a[i] - b[i]);
  }
  return total / a.length;
}

function buildContrastOcrCanvas(sourceCanvas: HTMLCanvasElement, maxOcrDim = 880): HTMLCanvasElement {
  let outW = sourceCanvas.width;
  let outH = sourceCanvas.height;
  if (outW > maxOcrDim || outH > maxOcrDim) {
    if (outW >= outH) {
      outH = Math.max(1, Math.round((outH * maxOcrDim) / outW));
      outW = maxOcrDim;
    } else {
      outW = Math.max(1, Math.round((outW * maxOcrDim) / outH));
      outH = maxOcrDim;
    }
  }

  const ocrCanvas = document.createElement('canvas');
  ocrCanvas.width = outW;
  ocrCanvas.height = outH;
  const ocrCtx = ocrCanvas.getContext('2d');
  if (!ocrCtx) return sourceCanvas;

  ocrCtx.filter = 'grayscale(1) contrast(1.38) brightness(1.04)';
  ocrCtx.drawImage(sourceCanvas, 0, 0, outW, outH);
  ocrCtx.filter = 'none';
  return ocrCanvas;
}

function computeCanvasKey(canvas: HTMLCanvasElement): string {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return `${canvas.width}x${canvas.height}`;
  const sw = Math.min(24, canvas.width);
  const sh = Math.min(18, canvas.height);
  const sample = ctx.getImageData(0, 0, sw, sh).data;
  let hash = 2166136261;
  for (let i = 0; i < sample.length; i += 4) {
    hash ^= sample[i];
    hash = Math.imul(hash, 16777619);
  }
  return `${canvas.width}x${canvas.height}:${hash >>> 0}`;
}

/**
 * Captures and crops ONLY the Lens target rectangle from the live stream:
 * - displayDataUrl: compact <= 960px JPEG (q=0.78) for fast upload & Vision readability
 * - ocrCanvas: downscaled <= 880px contrast-enhanced grayscale canvas (~3-5x faster OCR)
 */
export function captureLensFrame(
  video: HTMLVideoElement,
  roiNorm = { x: 0.08, y: 0.16, w: 0.84, h: 0.56 },
  maxVisionDim = 960
): { displayDataUrl: string; ocrCanvas: HTMLCanvasElement; captureMs: number } | null {
  const t0 = performance.now();
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (!vw || !vh) return null;

  const sx = Math.max(0, Math.round(vw * roiNorm.x));
  const sy = Math.max(0, Math.round(vh * roiNorm.y));
  const sw = Math.max(32, Math.min(vw - sx, Math.round(vw * roiNorm.w)));
  const sh = Math.max(32, Math.min(vh - sy, Math.round(vh * roiNorm.h)));

  let outW = sw;
  let outH = sh;
  if (outW > maxVisionDim || outH > maxVisionDim) {
    if (outW >= outH) {
      outH = Math.round((outH * maxVisionDim) / outW);
      outW = maxVisionDim;
    } else {
      outW = Math.round((outW * maxVisionDim) / outH);
      outH = maxVisionDim;
    }
  }

  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = outW;
  colorCanvas.height = outH;
  const colorCtx = colorCanvas.getContext('2d');
  if (!colorCtx) return null;
  colorCtx.drawImage(video, sx, sy, sw, sh, 0, 0, outW, outH);

  const displayDataUrl = colorCanvas.toDataURL('image/jpeg', 0.78);
  const ocrCanvas = buildContrastOcrCanvas(colorCanvas, 880);

  return {
    displayDataUrl,
    ocrCanvas,
    captureMs: Math.round(performance.now() - t0),
  };
}

export async function fileToOcrCanvas(
  file: File,
  maxVisionDim = 960
): Promise<{
  displayDataUrl: string;
  ocrCanvas: HTMLCanvasElement;
  captureMs: number;
  fileSignature: string;
}> {
  const t0 = performance.now();
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Failed to load waybill image.'));
      el.src = objectUrl;
    });

    let { width, height } = img;
    if (width > maxVisionDim || height > maxVisionDim) {
      if (width >= height) {
        height = Math.round((height * maxVisionDim) / width);
        width = maxVisionDim;
      } else {
        width = Math.round((width * maxVisionDim) / height);
        height = maxVisionDim;
      }
    }

    const colorCanvas = document.createElement('canvas');
    colorCanvas.width = Math.max(1, width);
    colorCanvas.height = Math.max(1, height);
    const colorCtx = colorCanvas.getContext('2d');
    if (!colorCtx) throw new Error('Canvas 2D unavailable.');
    colorCtx.drawImage(img, 0, 0, colorCanvas.width, colorCanvas.height);

    const displayDataUrl = colorCanvas.toDataURL('image/jpeg', 0.8);
    const ocrCanvas = buildContrastOcrCanvas(colorCanvas, 880);
    const fileSignature = `${file.name}:${file.size}:${file.lastModified}`;

    return {
      displayDataUrl,
      ocrCanvas,
      captureMs: Math.round(performance.now() - t0),
      fileSignature,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export function normalizeOcrHash(text: string): string {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .trim();
}

export function isMeaningfulOcrText(text: string): boolean {
  const cleaned = String(text || '').replace(/[^a-zA-Z0-9\s]/g, ' ').trim();
  const words = cleaned.split(/\s+/).filter((w) => w.length >= 2);
  const alnumCount = cleaned.replace(/\s+/g, '').length;
  return words.length >= 2 && alnumCount >= 8;
}

function storeOcrCache(key: string, result: OnDeviceOcrResult) {
  if (ocrResultCache.size >= 16) {
    const firstKey = ocrResultCache.keys().next().value;
    if (firstKey) ocrResultCache.delete(firstKey);
  }
  ocrResultCache.set(key, result);
}

export async function runOnDeviceOcr(
  source: HTMLCanvasElement,
  options?: { cacheKey?: string; maxWaitMs?: number }
): Promise<OnDeviceOcrResult> {
  const start = performance.now();
  const key = options?.cacheKey || computeCanvasKey(source);
  const cached = ocrResultCache.get(key);
  if (cached) {
    return { ...cached, elapsedMs: 0, cached: true };
  }

  // Fast path: native Chromium Shape Detection TextDetector (~15-40ms)
  const TextDetectorCtor = typeof window !== 'undefined' ? (window as any).TextDetector : undefined;
  if (typeof TextDetectorCtor === 'function') {
    try {
      const detector = new TextDetectorCtor();
      const blocks = await detector.detect(source);
      if (Array.isArray(blocks) && blocks.length > 0) {
        const text = blocks
          .map((b: any) => String(b?.rawValue || '').trim())
          .filter(Boolean)
          .join('\n')
          .trim();
        if (isMeaningfulOcrText(text)) {
          const out: OnDeviceOcrResult = {
            text,
            confidence: 84,
            engine: 'text_detector',
            elapsedMs: Math.round(performance.now() - start),
          };
          storeOcrCache(key, out);
          return out;
        }
      }
    } catch {
      // Fall back to Tesseract.js WASM worker seamlessly
    }
  }

  // Tesseract WASM with optional time cap so cold mobile worker download never stalls manual capture
  const maxWaitMs = options?.maxWaitMs ?? (tesseractWorkerReady ? 3500 : 1200);

  try {
    const ocrTask = (async (): Promise<OnDeviceOcrResult> => {
      const worker = await getTesseractWorker();
      const res = await worker.recognize(source);
      const text = String(res?.data?.text || '').trim();
      const confidence = Number(res?.data?.confidence || 0);
      return {
        text,
        confidence: Number.isFinite(confidence) ? Math.round(confidence) : 0,
        engine: 'tesseract',
        elapsedMs: Math.round(performance.now() - start),
      };
    })();

    const timeoutTask = new Promise<OnDeviceOcrResult>((resolve) => {
      window.setTimeout(() => {
        resolve({
          text: '',
          confidence: 0,
          engine: 'none',
          elapsedMs: Math.round(performance.now() - start),
          timedOut: true,
        });
      }, maxWaitMs);
    });

    const result = await Promise.race([ocrTask, timeoutTask]);
    if (!result.timedOut && result.text) {
      storeOcrCache(key, result);
    }
    return result;
  } catch {
    return {
      text: '',
      confidence: 0,
      engine: 'none',
      elapsedMs: Math.round(performance.now() - start),
    };
  }
}
