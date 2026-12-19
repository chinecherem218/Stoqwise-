/**
 * STOQWISE ScanCore — Online-Only Server-Side Tesseract OCR Service
 *
 * Optimizations:
 * - Lazy singleton worker with `PSM.SINGLE_BLOCK` (benchmarked faster with equal recall)
 * - Optional non-blocking background prewarm (`prewarmScanOcr`) so the first
 *   waybill scan avoids the ~1.2-2.0s WASM + model cold start
 * - 15-minute idle teardown keeps storekeeper queues hot without leaking RAM
 * - Strict online-only server execution using local `eng.traineddata`
 */

import fs from 'fs';
import path from 'path';
import { createWorker, PSM, type Worker } from 'tesseract.js';
import { extractPhonesFromRawText } from '../../src/scanCore/fieldClassifier.ts';
import type { ScanOcrSignal } from '../../src/scanCore/types.ts';

const OCR_TIMEOUT_MS = 4_500;
const OCR_IDLE_TERMINATE_MS = 15 * 60 * 1000;

let worker: Worker | null = null;
let spawning: Promise<Worker> | null = null;
let idleTimer: NodeJS.Timeout | null = null;
let ocrQueue: Promise<unknown> = Promise.resolve();

function clearIdleTimer(): void {
  if (idleTimer) {
    clearTimeout(idleTimer);
    idleTimer = null;
  }
}

function scheduleIdleTerminate(): void {
  clearIdleTimer();
  idleTimer = setTimeout(() => {
    void destroyWorker(worker);
  }, OCR_IDLE_TERMINATE_MS);
  if (typeof idleTimer.unref === 'function') idleTimer.unref();
}

async function ensureWorker(): Promise<Worker> {
  if (worker) return worker;
  if (spawning) return spawning;
  const rootDir = process.cwd();
  const hasLocalModel = fs.existsSync(path.join(rootDir, 'eng.traineddata'));
  spawning = (async () => {
    const w = await createWorker(
      'eng',
      1,
      hasLocalModel
        ? {
            langPath: rootDir,
            cachePath: rootDir,
            gzip: false,
            logger: () => {},
          }
        : {
            logger: () => {},
          }
    );
    await w.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_BLOCK });
    worker = w;
    return w;
  })().finally(() => {
    spawning = null;
  });
  return spawning;
}

async function destroyWorker(target: Worker | null): Promise<void> {
  clearIdleTimer();
  if (!target) return;
  if (worker === target) worker = null;
  try {
    await Promise.race([
      target.terminate(),
      new Promise<void>((resolve) => setTimeout(resolve, 2_000)),
    ]);
  } catch {
    // Ignore teardown failures
  }
}

/**
 * Non-blocking background prewarm so storekeepers rarely wait on a cold
 * Tesseract WASM spawn during their first waybill scan.
 */
export function prewarmScanOcr(): void {
  if (worker || spawning) return;
  void ensureWorker()
    .then(() => scheduleIdleTerminate())
    .catch(() => {});
}

const PAID_MARK_RE = /\b(?:PAID|P\.?I\.?F\.?|SETTLED|CLEARED)\b/i;
const UNPAID_MARK_RE = /\b(?:UNPAID|NOT\s*PAID|TO\s*PAY|P\.?O\.?D\.?|C\.?O\.?D\.?|OWING|BALANCE\s*DUE)\b/i;
const STOREKEEPING_RE = /\b(?:STORE[\s-]*KEEP(?:ING)?|STORAGE|WAREHOUS(?:E|ING)|DEMURRAGE|KEEPING\s*FEE)\b/i;

export function runServerOcr(imageBuffer: Buffer, timeoutMs = OCR_TIMEOUT_MS): Promise<ScanOcrSignal> {
  const task = async (): Promise<ScanOcrSignal> => {
    const startedAt = Date.now();
    let active: Worker | null = null;
    clearIdleTimer();
    try {
      active = await ensureWorker();

      let timer: NodeJS.Timeout | undefined;
      const timeoutPromise = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`OCR timed out after ${timeoutMs}ms`)), timeoutMs);
        if (typeof timer.unref === 'function') timer.unref();
      });

      const result = await Promise.race([active.recognize(imageBuffer), timeoutPromise]);
      if (timer) clearTimeout(timer);
      scheduleIdleTerminate();

      const text = String(result?.data?.text || '').trim();
      const confidence = typeof result?.data?.confidence === 'number' ? Math.round(result.data.confidence) : 0;
      const phoneCandidates = extractPhonesFromRawText(text);

      return {
        ok: true,
        text,
        confidence,
        elapsedMs: Date.now() - startedAt,
        phoneCandidates,
        hasPaidMark: PAID_MARK_RE.test(text),
        hasUnpaidMark: UNPAID_MARK_RE.test(text),
        hasStorekeepingLabel: STOREKEEPING_RE.test(text),
      };
    } catch (err) {
      await destroyWorker(active);
      return {
        ok: false,
        text: '',
        confidence: 0,
        elapsedMs: Date.now() - startedAt,
        phoneCandidates: [],
        hasPaidMark: false,
        hasUnpaidMark: false,
        hasStorekeepingLabel: false,
        error: err instanceof Error ? err.message : 'Server OCR failed',
      };
    }
  };

  const queued = ocrQueue.then(task, task);
  ocrQueue = queued.catch(() => {});
  return queued;
}

export async function shutdownScanOcr(): Promise<void> {
  await destroyWorker(worker);
}
