/**
 * STOQWISE ScanCore — Original-First, Zero-Unnecessary-Compression Image Pipeline
 *
 * Design principles:
 * 1. NEVER automatically compress or re-encode an already-clear photograph.
 *    If the image is sharp, well-lit, upright, has minimal wasted border, and
 *    is within practical upload limits (<= 2048px longest side, <= 3.5 MB),
 *    upload the ORIGINAL file bytes untouched (`preservedOriginal: true`).
 * 2. When correction IS genuinely beneficial:
 *    - Conservative dark/white border crop (keeps 4% safety margin)
 *    - Adaptive deskew correction in [-10 deg, +10 deg]
 *    - Gentle shadow flattening (24x24 local background normalization, blend 0.55)
 *    - Mild edge-preserving noise reduction ONLY on high-grain/carbon-copy images
 *    - Color-preserving contrast/brightness lift (keeps green/red/blue stamps vivid!)
 *    - High-quality resize cap (2048px on 4G, 1600px on 3G, 1280px on 2G) at 0.92-0.94 quality
 *    - NO aggressive sharpening (protects thin handwriting & small digits)
 */

import type { ScanImageCondition } from './types';

export const MAX_SCAN_RAW_BYTES = 25 * 1024 * 1024;
const CLEAR_ORIGINAL_MAX_BYTES = 3.5 * 1024 * 1024;
const CLEAR_ORIGINAL_MAX_DIM = 2048;

export const ALLOWED_SCAN_MIMES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif',
]);

export interface PreparedScanImage {
  blob: Blob;
  mimeType: string;
  sha256: string;
  originalBytes: number;
  preparedBytes: number;
  width: number;
  height: number;
  preservedOriginal: boolean;
  autoEnhanced: boolean;
  autoCropped: boolean;
  perspectiveCorrected: boolean;
  deskewDegrees: number;
  imageCondition: ScanImageCondition;
  timeoutMs: number;
}

export interface PrepareScanOptions {
  extraRotationCW?: 0 | 90 | 180 | 270;
  forceEnhance?: boolean;
}

export function validateScanFile(file: File | null | undefined): { valid: boolean; error?: string } {
  if (!file) return { valid: false, error: 'No image file was selected.' };
  if (file.size <= 0) return { valid: false, error: 'The selected image file is empty.' };
  if (file.size > MAX_SCAN_RAW_BYTES) {
    return { valid: false, error: 'Image is too large (maximum 25 MB). Choose a smaller waybill photo.' };
  }
  const mime = (file.type || '').toLowerCase();
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  const validExt = ['jpg', 'jpeg', 'png', 'webp', 'heic', 'heif'].includes(ext);
  if (mime === 'image/svg+xml' || mime === 'image/gif' || ext === 'svg' || ext === 'gif') {
    return { valid: false, error: 'Please select a JPG, PNG, or WebP photograph of the waybill.' };
  }
  if (mime && !ALLOWED_SCAN_MIMES.has(mime) && !validExt) {
    return { valid: false, error: 'Unsupported file format. Please select a JPG, PNG, or WebP waybill photo.' };
  }
  return { valid: true };
}

function getUploadProfile(): { maxDim: number; quality: number; timeoutMs: number } {
  if (typeof navigator === 'undefined') {
    return { maxDim: 2048, quality: 0.93, timeoutMs: 26_000 };
  }
  const conn = (navigator as unknown as { connection?: { effectiveType?: string; saveData?: boolean } }).connection;
  const eff = conn?.effectiveType || '4g';
  const saveData = Boolean(conn?.saveData);
  if (eff === 'slow-2g' || eff === '2g' || saveData) {
    return { maxDim: 1280, quality: 0.88, timeoutMs: 36_000 };
  }
  if (eff === '3g') {
    return { maxDim: 1600, quality: 0.91, timeoutMs: 30_000 };
  }
  return { maxDim: 2048, quality: 0.93, timeoutMs: 26_000 };
}

interface ImageDiagnostics {
  condition: ScanImageCondition;
  meanLum: number;
  p2: number;
  p92: number;
  p98: number;
  span: number;
  shadowSpread: number;
  maxBlockBg: number;
  lapVar: number;
  noiseMad: number;
  tintDiff: number;
  needsToneFix: boolean;
  needsShadowFix: boolean;
  needsDenoise: boolean;
  needsMildCrisp: boolean;
}

function analyzePixels(data: Uint8ClampedArray, w: number, h: number): ImageDiagnostics {
  const hist = new Uint32Array(256);
  const blockHists = new Uint16Array(9 * 32);
  const blockCounts = new Uint32Array(9);
  const stride = Math.max(2, Math.floor(Math.sqrt((w * h) / 42_000)));
  let count = 0;
  let lumSum = 0;
  let rSum = 0;
  let gSum = 0;
  let bSum = 0;
  let lapSum = 0;
  let lapSqSum = 0;
  let noiseSum = 0;
  let noiseCount = 0;

  for (let y = stride; y < h - stride; y += stride) {
    const by = Math.min(2, Math.floor((y * 3) / h));
    for (let x = stride; x < w - stride; x += stride) {
      const i = (y * w + x) * 4;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const lum = (77 * r + 150 * g + 29 * b) >> 8;
      hist[lum]++;
      const bx = Math.min(2, Math.floor((x * 3) / w));
      const bi = by * 3 + bx;
      blockHists[bi * 32 + (lum >> 3)]++;
      blockCounts[bi]++;
      lumSum += lum;
      rSum += r;
      gSum += g;
      bSum += b;
      count++;

      const lL = (77 * data[i - 4] + 150 * data[i - 3] + 29 * data[i - 2]) >> 8;
      const lR = (77 * data[i + 4] + 150 * data[i + 5] + 29 * data[i + 6]) >> 8;
      const lU = (77 * data[i - w * 4] + 150 * data[i - w * 4 + 1] + 29 * data[i - w * 4 + 2]) >> 8;
      const lD = (77 * data[i + w * 4] + 150 * data[i + w * 4 + 1] + 29 * data[i + w * 4 + 2]) >> 8;
      const lap = 4 * lum - lL - lR - lU - lD;
      lapSum += lap;
      lapSqSum += lap * lap;
      // Flat-region noise estimator
      if (Math.abs(lR - lL) < 16 && Math.abs(lD - lU) < 16) {
        noiseSum += Math.abs(lap);
        noiseCount++;
      }
    }
  }

  const pct = (p: number) => {
    const target = count * p;
    let acc = 0;
    for (let v = 0; v < 256; v++) {
      acc += hist[v];
      if (acc >= target) return v;
    }
    return 255;
  };

  let minBg = 255;
  let maxBg = 0;
  for (let b = 0; b < 9; b++) {
    const c = blockCounts[b];
    if (!c) continue;
    let acc = 0;
    let bg = 250;
    for (let bin = 0; bin < 32; bin++) {
      acc += blockHists[b * 32 + bin];
      if (acc >= c * 0.9) {
        bg = bin * 8 + 4;
        break;
      }
    }
    if (bg < minBg) minBg = bg;
    if (bg > maxBg) maxBg = bg;
  }

  const p2 = pct(0.02);
  const p92 = pct(0.92);
  const p98 = pct(0.98);
  const span = p98 - p2;
  const meanLum = count > 0 ? lumSum / count : 180;
  const lapMean = count > 0 ? lapSum / count : 0;
  const lapVar = count > 0 ? lapSqSum / count - lapMean * lapMean : 500;
  const noiseMad = noiseCount > 20 ? noiseSum / noiseCount : 0;
  const avgR = count > 0 ? rSum / count : 128;
  const avgG = count > 0 ? gSum / count : 128;
  const avgB = count > 0 ? bSum / count : 128;
  const avgGray = (avgR + avgG + avgB) / 3;
  const tintDiff = Math.max(Math.abs(avgR - avgGray), Math.abs(avgG - avgGray), Math.abs(avgB - avgGray));
  const shadowSpread = Math.max(0, maxBg - minBg);

  const needsShadowFix = w >= 96 && h >= 96 && shadowSpread > 44 && maxBg >= 110 && minBg >= 18;
  const needsToneFix = (p92 < 168 || meanLum < 100 || (span > 16 && span < 145) || (p2 > 55 && span < 180) || tintDiff > 22) && span >= 14;
  const needsDenoise = noiseMad > 10.5 && w * h <= 4_500_000;
  const needsMildCrisp = lapVar < 140 && span > 20 && !needsDenoise;

  let condition: ScanImageCondition = 'clear';
  if (needsShadowFix) condition = 'shadowed';
  else if (meanLum < 95 || p92 < 155) condition = 'dim';
  else if (span < 120) condition = 'low_contrast';
  else if (needsDenoise) condition = 'noisy';
  else if (lapVar < 90) condition = 'blurry';

  return {
    condition,
    meanLum,
    p2,
    p92,
    p98,
    span,
    shadowSpread,
    maxBlockBg: maxBg,
    lapVar,
    noiseMad,
    tintDiff,
    needsToneFix,
    needsShadowFix,
    needsDenoise,
    needsMildCrisp,
  };
}

function detectBorderCrop(
  rgba: Uint8ClampedArray,
  w: number,
  h: number
): { x: number; y: number; cw: number; ch: number; cropped: boolean } {
  if (w < 90 || h < 90) return { x: 0, y: 0, cw: w, ch: h, cropped: false };
  const lum = (x: number, y: number) => {
    const i = (y * w + x) * 4;
    return (77 * rgba[i] + 150 * rgba[i + 1] + 29 * rgba[i + 2]) >> 8;
  };
  const inset = Math.min(4, Math.floor(Math.min(w, h) * 0.03));
  const corners = [lum(inset, inset), lum(w - 1 - inset, inset), lum(inset, h - 1 - inset), lum(w - 1 - inset, h - 1 - inset)];
  const cAvg = (corners[0] + corners[1] + corners[2] + corners[3]) / 4;
  const cSpread = Math.max(...corners) - Math.min(...corners);

  let midSum = 0;
  let midCount = 0;
  const step = Math.max(2, Math.floor(Math.min(w, h) / 40));
  for (let y = Math.floor(h * 0.3); y < Math.floor(h * 0.7); y += step) {
    for (let x = Math.floor(w * 0.3); x < Math.floor(w * 0.7); x += step) {
      midSum += lum(x, y);
      midCount++;
    }
  }
  const midAvg = midCount ? midSum / midCount : cAvg;
  const darkBorder = cAvg <= 120 && cSpread <= 48 && midAvg - cAvg >= 40;
  const brightMargin = cAvg >= 242 && cSpread <= 10;
  if (!darkBorder && !brightMargin) return { x: 0, y: 0, cw: w, ch: h, cropped: false };

  const thr = darkBorder ? cAvg + (midAvg - cAvg) * 0.42 : cAvg - 14;
  const sX = Math.max(1, Math.floor(w / 120));
  const sY = Math.max(1, Math.floor(h / 120));
  const minRatio = darkBorder ? 0.2 : 0.015;
  const rowHas = (y: number) => {
    let hits = 0;
    let total = 0;
    for (let x = 0; x < w; x += sX) {
      if (darkBorder ? lum(x, y) >= thr : lum(x, y) < thr) hits++;
      total++;
    }
    return total > 0 && hits / total >= minRatio;
  };
  const colHas = (x: number) => {
    let hits = 0;
    let total = 0;
    for (let y = 0; y < h; y += sY) {
      if (darkBorder ? lum(x, y) >= thr : lum(x, y) < thr) hits++;
      total++;
    }
    return total > 0 && hits / total >= minRatio;
  };

  let top = 0;
  while (top < h * 0.35 && !rowHas(top)) top += 2;
  let bottom = h - 1;
  while (bottom > h * 0.65 && !rowHas(bottom)) bottom -= 2;
  let left = 0;
  while (left < w * 0.35 && !colHas(left)) left += 2;
  let right = w - 1;
  while (right > w * 0.65 && !colHas(right)) right -= 2;

  const padX = Math.round(w * 0.045);
  const padY = Math.round(h * 0.045);
  const x = Math.max(0, left - padX);
  const y = Math.max(0, top - padY);
  const cw = Math.min(w - x, right - left + 1 + padX * 2);
  const ch = Math.min(h - y, bottom - top + 1 + padY * 2);
  const ratio = (cw * ch) / (w * h);
  if (ratio > 0.87 || ratio < 0.38) return { x: 0, y: 0, cw: w, ch: h, cropped: false };
  return { x, y, cw, ch, cropped: true };
}

function estimateDeskewDeg(
  rgba: Uint8ClampedArray,
  w: number,
  h: number,
  crop: { x: number; y: number; cw: number; ch: number }
): number {
  const rw = crop.cw;
  const rh = crop.ch;
  if (rw < 70 || rh < 70) return 0;
  const x0 = Math.max(1, crop.x + Math.round(rw * 0.12));
  const x1 = Math.min(w - 2, crop.x + rw - Math.round(rw * 0.12));
  const y0 = Math.max(1, crop.y + Math.round(rh * 0.12));
  const y1 = Math.min(h - 2, crop.y + rh - Math.round(rh * 0.12));
  const step = Math.max(1, Math.floor(Math.max(rw, rh) / 260));
  const lum = (x: number, y: number) => {
    const i = (y * w + x) * 4;
    return (77 * rgba[i] + 150 * rgba[i + 1] + 29 * rgba[i + 2]) >> 8;
  };
  let maxGy = 0;
  for (let y = y0; y < y1; y += step) {
    for (let x = x0; x < x1; x += step) {
      const gy = Math.abs(lum(x, y + 1) - lum(x, y - 1));
      if (gy > maxGy) maxGy = gy;
    }
  }
  if (maxGy < 10) return 0;
  const thr = Math.max(10, Math.round(maxGy * 0.28));
  const cx = (x0 + x1) * 0.5;
  const cy = (y0 + y1) * 0.5;
  const px: number[] = [];
  const py: number[] = [];
  const pw: number[] = [];
  for (let y = y0; y < y1; y += step) {
    for (let x = x0; x < x1; x += step) {
      const gy = Math.abs(lum(x, y + 1) - lum(x, y - 1));
      if (gy < thr) continue;
      const gx = Math.abs(lum(x + 1, y) - lum(x - 1, y));
      if (gy < gx * 0.9) continue;
      px.push(x - cx);
      py.push(y - cy);
      pw.push(gy);
    }
  }
  if (px.length < 30) return 0;
  const bins = new Float32Array(Math.ceil(Math.hypot(x1 - x0, y1 - y0) / step) + 12);
  const half = bins.length >> 1;
  const score = (deg: number) => {
    bins.fill(0);
    const rad = (deg * Math.PI) / 180;
    const s = Math.sin(rad);
    const c = Math.cos(rad);
    for (let i = 0; i < px.length; i++) {
      const b = Math.round((px[i] * s + py[i] * c) / step) + half;
      if (b >= 0 && b < bins.length) bins[b] += pw[i];
    }
    let e = 0;
    for (let b = 0; b < bins.length; b++) e += bins[b] * bins[b];
    return e;
  };
  const zero = score(0);
  if (zero <= 0) return 0;
  let bestDeg = 0;
  let bestScore = zero;
  for (let d = -10; d <= 10; d += 2) {
    if (d === 0) continue;
    const s = score(d);
    if (s > bestScore) {
      bestScore = s;
      bestDeg = d;
    }
  }
  for (let d = Math.max(-10, bestDeg - 1.5); d <= Math.min(10, bestDeg + 1.5); d += 0.5) {
    const r = Math.round(d * 2) / 2;
    const s = score(r);
    if (s > bestScore) {
      bestScore = s;
      bestDeg = r;
    }
  }
  return Math.abs(bestDeg) >= 2 && bestScore >= zero * 1.12 ? bestDeg : 0;
}

function applyGentleEnhancement(data: Uint8ClampedArray, w: number, h: number, diag: ImageDiagnostics): boolean {
  let changed = false;

  // 1. Gentle local shadow flattening (preserves colored ink & stamps)
  if (diag.needsShadowFix) {
    const G = 24;
    const grid = new Float32Array(G * G);
    const cw = w / G;
    const ch = h / G;
    const sub = Math.max(1, Math.floor(Math.min(cw, ch) / 6));
    for (let gy = 0; gy < G; gy++) {
      for (let gx = 0; gx < G; gx++) {
        let maxL = 0;
        const y0 = Math.floor(gy * ch);
        const y1 = Math.min(h, Math.ceil((gy + 1) * ch));
        const x0 = Math.floor(gx * cw);
        const x1 = Math.min(w, Math.ceil((gx + 1) * cw));
        for (let y = y0; y < y1; y += sub) {
          for (let x = x0; x < x1; x += sub) {
            const idx = (y * w + x) << 2;
            const l = (77 * data[idx] + 150 * data[idx + 1] + 29 * data[idx + 2]) >> 8;
            if (l > maxL) maxL = l;
          }
        }
        grid[gy * G + gx] = maxL;
      }
    }
    const smooth = new Float32Array(G * G);
    for (let gy = 0; gy < G; gy++) {
      for (let gx = 0; gx < G; gx++) {
        let sum = 0;
        let cnt = 0;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const ny = gy + dy;
            const nx = gx + dx;
            if (ny >= 0 && ny < G && nx >= 0 && nx < G) {
              sum += grid[ny * G + nx];
              cnt++;
            }
          }
        }
        smooth[gy * G + gx] = sum / cnt;
      }
    }
    const targetBg = Math.min(244, Math.max(205, diag.maxBlockBg));
    const blend = 0.55;
    for (let y = 0; y < h; y++) {
      const fy = (y * (G - 1)) / Math.max(1, h - 1);
      const y0 = Math.min(G - 2, Math.floor(fy));
      const ty = fy - y0;
      for (let x = 0; x < w; x++) {
        const fx = (x * (G - 1)) / Math.max(1, w - 1);
        const x0 = Math.min(G - 2, Math.floor(fx));
        const tx = fx - x0;
        const top = smooth[y0 * G + x0] * (1 - tx) + smooth[y0 * G + x0 + 1] * tx;
        const bot = smooth[(y0 + 1) * G + x0] * (1 - tx) + smooth[(y0 + 1) * G + x0 + 1] * tx;
        const gain = Math.min(2.0, Math.max(0.8, 1 + (targetBg / Math.max(24, top * (1 - ty) + bot * ty) - 1) * blend));
        const di = (y * w + x) << 2;
        data[di] = Math.min(255, data[di] * gain);
        data[di + 1] = Math.min(255, data[di + 1] * gain);
        data[di + 2] = Math.min(255, data[di + 2] * gain);
      }
    }
    changed = true;
  }

  // 2. Mild edge-preserving noise reduction ONLY on grainy/carbon-copy images
  if (diag.needsDenoise) {
    const lumBuf = new Uint8Array(w * h);
    for (let p = 0, i = 0; p < lumBuf.length; p++, i += 4) {
      lumBuf[p] = (77 * data[i] + 150 * data[i + 1] + 29 * data[i + 2]) >> 8;
    }
    for (let y = 1; y < h - 1; y++) {
      const row = y * w;
      for (let x = 1; x < w - 1; x++) {
        const idx = row + x;
        const c = lumBuf[idx];
        // Smooth only gentle local fluctuations (threshold 24 keeps ink edges sharp!)
        let sum = c * 2;
        let wt = 2;
        const nbrs = [lumBuf[idx - 1], lumBuf[idx + 1], lumBuf[idx - w], lumBuf[idx + w]];
        for (const nv of nbrs) {
          if (Math.abs(nv - c) <= 24) {
            sum += nv;
            wt++;
          }
        }
        if (wt > 2) {
          const delta = sum / wt - c;
          const di = idx << 2;
          data[di] = Math.max(0, Math.min(255, data[di] + delta));
          data[di + 1] = Math.max(0, Math.min(255, data[di + 1] + delta));
          data[di + 2] = Math.max(0, Math.min(255, data[di + 2] + delta));
        }
      }
    }
    changed = true;
  }

  // 3. Color-preserving contrast & brightness stretch (gentle 0.35 white-balance so stamps stay vivid)
  if (diag.needsToneFix) {
    const low = Math.max(0, diag.p2 - 3);
    const high = Math.min(255, diag.p98 + 3);
    const inv = 255 / Math.max(18, high - low);
    const gamma = diag.meanLum < 105 ? 0.86 : 1.0;
    const lut = new Uint8Array(256);
    for (let v = 0; v < 256; v++) {
      let m = Math.max(0, Math.min(255, (v - low) * inv));
      if (gamma !== 1.0) m = Math.pow(m / 255, gamma) * 255;
      lut[v] = Math.max(0, Math.min(255, Math.round(m)));
    }
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const l = (77 * r + 150 * g + 29 * b) >> 8;
      if (l > 1) {
        const ratio = Math.min(2.4, lut[l] / l);
        data[i] = Math.min(255, r * ratio);
        data[i + 1] = Math.min(255, g * ratio);
        data[i + 2] = Math.min(255, b * ratio);
      } else {
        data[i] = lut[0];
        data[i + 1] = lut[0];
        data[i + 2] = lut[0];
      }
    }
    changed = true;
  }

  // 4. Subtle micro-contrast only on clean blurry images (never aggressive!)
  if (diag.needsMildCrisp && w * h <= 4_200_000) {
    const lumBuf = new Uint8Array(w * h);
    for (let p = 0, i = 0; p < lumBuf.length; p++, i += 4) {
      lumBuf[p] = (77 * data[i] + 150 * data[i + 1] + 29 * data[i + 2]) >> 8;
    }
    for (let y = 1; y < h - 1; y++) {
      const row = y * w;
      for (let x = 1; x < w - 1; x++) {
        const idx = row + x;
        const c = lumBuf[idx];
        const blur = (lumBuf[idx - w] + lumBuf[idx - 1] + (c << 2) + lumBuf[idx + 1] + lumBuf[idx + w]) >> 3;
        const diff = c - blur;
        if (Math.abs(diff) >= 10) {
          const delta = diff * 0.24;
          const di = idx << 2;
          data[di] = Math.max(0, Math.min(255, data[di] + delta));
          data[di + 1] = Math.max(0, Math.min(255, data[di + 1] + delta));
          data[di + 2] = Math.max(0, Math.min(255, data[di + 2] + delta));
        }
      }
    }
    changed = true;
  }

  return changed;
}

async function sha256Hex(buffer: ArrayBuffer): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    try {
      const digest = await crypto.subtle.digest('SHA-256', buffer);
      return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
    } catch {
      // fallback below
    }
  }
  const bytes = new Uint8Array(buffer);
  let h = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i += Math.max(1, Math.floor(bytes.length / 4096))) {
    h ^= bytes[i];
    h = Math.imul(h, 0x01000193);
  }
  return `fb_${bytes.length}_${(h >>> 0).toString(16).padStart(8, '0')}`;
}

function canvasToBlob(canvas: HTMLCanvasElement, mime: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => {
    try {
      canvas.toBlob((b) => resolve(b), mime, quality);
    } catch {
      resolve(null);
    }
  });
}

export async function prepareScanImage(
  file: File,
  opts: PrepareScanOptions = {}
): Promise<PreparedScanImage> {
  const profile = getUploadProfile();
  const rotation = opts.extraRotationCW ?? 0;
  let mimeType = (file.type || 'image/jpeg').toLowerCase();
  if (mimeType === 'image/jpg') mimeType = 'image/jpeg';

  let blob: Blob = file;
  let width = 0;
  let height = 0;
  let preservedOriginal = true;
  let autoEnhanced = false;
  let autoCropped = false;
  let deskewDegrees = 0;
  let imageCondition: ScanImageCondition = 'clear';

  if (typeof document !== 'undefined') {
    let source: CanvasImageSource | null = null;
    let bitmap: ImageBitmap | null = null;
    let objectUrl: string | null = null;
    let srcW = 0;
    let srcH = 0;

    try {
      if (typeof createImageBitmap === 'function') {
        try {
          bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
          source = bitmap;
          srcW = bitmap.width;
          srcH = bitmap.height;
        } catch {
          bitmap = null;
        }
      }
      if (!source) {
        objectUrl = URL.createObjectURL(file);
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
          const el = new Image();
          el.onload = () => resolve(el);
          el.onerror = () => reject(new Error('Could not decode image.'));
          el.src = objectUrl!;
        });
        source = img;
        srcW = img.naturalWidth || img.width;
        srcH = img.naturalHeight || img.height;
      }

      if (source && srcW > 0 && srcH > 0) {
        const swap = rotation === 90 || rotation === 270;
        const rotW = swap ? srcH : srcW;
        const rotH = swap ? srcW : srcH;
        width = rotW;
        height = rotH;

        // Read-only 320px analysis proxy
        const pScale = Math.max(rotW, rotH) > 320 ? 320 / Math.max(rotW, rotH) : 1;
        const pW = Math.max(1, Math.round(rotW * pScale));
        const pH = Math.max(1, Math.round(rotH * pScale));
        const pCanvas = document.createElement('canvas');
        pCanvas.width = pW;
        pCanvas.height = pH;
        const pCtx = pCanvas.getContext('2d', { alpha: false, willReadFrequently: true });
        let crop = { x: 0, y: 0, cw: pW, ch: pH, cropped: false };
        let diag: ImageDiagnostics = {
          condition: 'clear', meanLum: 200, p2: 10, p92: 245, p98: 252, span: 242,
          shadowSpread: 0, maxBlockBg: 250, lapVar: 500, noiseMad: 0, tintDiff: 0,
          needsToneFix: false, needsShadowFix: false, needsDenoise: false, needsMildCrisp: false,
        };

        if (pCtx) {
          pCtx.fillStyle = '#FFFFFF';
          pCtx.fillRect(0, 0, pW, pH);
          pCtx.save();
          pCtx.translate(pW / 2, pH / 2);
          if (rotation) pCtx.rotate((rotation * Math.PI) / 180);
          pCtx.drawImage(source, -(srcW * pScale) / 2, -(srcH * pScale) / 2, srcW * pScale, srcH * pScale);
          pCtx.restore();
          const px = pCtx.getImageData(0, 0, pW, pH);
          crop = detectBorderCrop(px.data, pW, pH);
          deskewDegrees = estimateDeskewDeg(px.data, pW, pH, crop);
          diag = analyzePixels(px.data, pW, pH);
          imageCondition = diag.condition;
        }
        pCanvas.width = 0;
        pCanvas.height = 0;

        const isStandardFormat = mimeType === 'image/jpeg' || mimeType === 'image/png' || mimeType === 'image/webp';
        const fitsLimits = Math.max(rotW, rotH) <= Math.min(profile.maxDim, CLEAR_ORIGINAL_MAX_DIM) && file.size <= CLEAR_ORIGINAL_MAX_BYTES;
        const needsGeometry = rotation !== 0 || crop.cropped || deskewDegrees !== 0;
        const needsPixelFix = diag.needsShadowFix || diag.needsToneFix || diag.needsDenoise || diag.needsMildCrisp || Boolean(opts.forceEnhance);

        // ORIGINAL PRESERVATION: skip ALL re-encoding when the photo is already clear & fits limits!
        if (isStandardFormat && fitsLimits && !needsGeometry && !needsPixelFix) {
          preservedOriginal = true;
        } else {
          preservedOriginal = false;
          autoCropped = crop.cropped;
          const fullCropW = (crop.cw / pW) * rotW;
          const fullCropH = (crop.ch / pH) * rotH;
          const cxRot = ((crop.x + crop.cw * 0.5) / pW) * rotW;
          const cyRot = ((crop.y + crop.ch * 0.5) / pH) * rotH;
          const deskewRad = (deskewDegrees * Math.PI) / 180;
          const boundW = deskewDegrees ? fullCropW * Math.abs(Math.cos(deskewRad)) + fullCropH * Math.abs(Math.sin(deskewRad)) : fullCropW;
          const boundH = deskewDegrees ? fullCropW * Math.abs(Math.sin(deskewRad)) + fullCropH * Math.abs(Math.cos(deskewRad)) : fullCropH;
          const scale = Math.max(boundW, boundH) > profile.maxDim ? profile.maxDim / Math.max(boundW, boundH) : 1;
          const outW = Math.max(1, Math.round(boundW * scale));
          const outH = Math.max(1, Math.round(boundH * scale));

          const out = document.createElement('canvas');
          out.width = outW;
          out.height = outH;
          const ctx = out.getContext('2d', { alpha: false, willReadFrequently: true });
          if (ctx) {
            ctx.fillStyle = '#FFFFFF';
            ctx.fillRect(0, 0, outW, outH);
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = 'high';
            ctx.save();
            ctx.translate(outW / 2, outH / 2);
            if (deskewRad) ctx.rotate(deskewRad);
            ctx.scale(scale, scale);
            ctx.translate(rotW / 2 - cxRot, rotH / 2 - cyRot);
            if (rotation) ctx.rotate((rotation * Math.PI) / 180);
            ctx.drawImage(source, -srcW / 2, -srcH / 2, srcW, srcH);
            ctx.restore();

            if (needsPixelFix) {
              const imgData = ctx.getImageData(0, 0, outW, outH);
              const fullDiag = opts.forceEnhance ? { ...diag, needsToneFix: true } : diag;
              autoEnhanced = applyGentleEnhancement(imgData.data, outW, outH, fullDiag);
              if (autoEnhanced) ctx.putImageData(imgData, 0, 0);
            }

            width = outW;
            height = outH;
            // High-quality JPEG (or PNG when original was a crisp PNG under 2 MB) to avoid compression loss
            const outMime = mimeType === 'image/png' && file.size <= 2 * 1024 * 1024 && !needsPixelFix ? 'image/png' : 'image/jpeg';
            const encoded = await canvasToBlob(out, outMime, profile.quality);
            if (encoded && encoded.size > 0) {
              blob = encoded;
              mimeType = outMime;
            }
          }
          out.width = 0;
          out.height = 0;
        }
      }
    } catch {
      preservedOriginal = true;
      blob = file;
    } finally {
      if (bitmap) {
        try { bitmap.close(); } catch { /* ignore */ }
      }
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    }
  }

  const buffer = await blob.arrayBuffer();
  const sha256 = await sha256Hex(buffer);

  return {
    blob,
    mimeType,
    sha256,
    originalBytes: file.size,
    preparedBytes: blob.size,
    width,
    height,
    preservedOriginal,
    autoEnhanced,
    autoCropped,
    perspectiveCorrected: false,
    deskewDegrees,
    imageCondition,
    timeoutMs: profile.timeoutMs,
  };
}
