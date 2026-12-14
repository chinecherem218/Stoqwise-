export interface WaybillExtractedFields {
  senderName: string;
  senderPhone: string;
  receiverName: string;
  receiverPhone: string;
  fromCity: string;
  toCity: string;
  parcelCount: number | null;
  description: string;
  waybillPaymentStatus?: 'paid' | 'not_paid';
  waybillPrice?: number | null;
}

export interface PreparedWaybillScan {
  croppedDataUrl: string;
  ocrText: string;
  localResult: {
    extracted: WaybillExtractedFields;
    uncertainFields: string[];
    warnings: string[];
    populatedCount: number;
    isHighConfidence: boolean;
  } | null;
  prepMs: number;
  cropped: boolean;
}

const NIGERIA_LOCATIONS = [
  // 36 States + FCT
  'abia', 'adamawa', 'akwa ibom', 'anambra', 'bauchi', 'bayelsa', 'benue', 'borno',
  'cross river', 'delta', 'ebonyi', 'edo', 'ekiti', 'enugu', 'gombe', 'imo',
  'jigawa', 'kaduna', 'kano', 'katsina', 'kebbi', 'kogi', 'kwara', 'lagos',
  'nasarawa', 'niger', 'ogun', 'ondo', 'osun', 'oyo', 'plateau', 'rivers',
  'sokoto', 'taraba', 'yobe', 'zamfara', 'fct', 'abuja',
  // Major cities, towns & transport parks
  'aba', 'abakaliki', 'abeokuta', 'ado-ekiti', 'ado ekiti', 'agbor', 'akure', 'asaba',
  'auchi', 'awka', 'badagry', 'benin city', 'benin', 'birnin kebbi', 'bonny', 'calabar',
  'damaturu', 'dutse', 'ede', 'eket', 'ekpoma', 'festac', 'gboko', 'gusau', 'gwagwalada',
  'ibadan', 'ife', 'ijebu-ode', 'ijebu ode', 'ikeja', 'ikire', 'ikorodu', 'ikot ekpene',
  'ile-ife', 'ilesa', 'ilorin', 'jalingo', 'jos', 'kafanchan', 'katsina', 'keffi',
  'kontagora', 'kubwa', 'lafia', 'lekki', 'lokoja', 'maiduguri', 'makurdi', 'mazamaza',
  'minna', 'mubi', 'nnewi', 'nsukka', 'nyanya', 'obudu', 'ogbomosho', 'ogbomoso',
  'ogoja', 'ojota', 'okene', 'okigwe', 'okitipupa', 'ondo', 'onitsha', 'orlu',
  'oshodi', 'osogbo', 'ota', 'owerri', 'owo', 'port harcourt', 'ph', 'potiskum',
  'sagamu', 'sapele', 'suleja', 'ughelli', 'umuahia', 'uyo', 'warri', 'wukari',
  'yenagoa', 'yola', 'zaria', 'mile 2', 'alaba', 'trade fair', 'berger', 'utako', 'jabi',
];

const LOCATION_SET = new Set(NIGERIA_LOCATIONS);

function titleCase(value: string): string {
  return value
    .trim()
    .replace(/\s+/g, ' ')
    .split(' ')
    .map((word) => {
      if (!word) return '';
      if (/^[A-Z0-9-]{2,4}$/.test(word)) return word;
      return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
    })
    .join(' ');
}

function normalizePhone(raw: string): string {
  const digits = raw.replace(/[^\d+]/g, '');
  if (/^\+234\d{10}$/.test(digits)) return '0' + digits.slice(4);
  if (/^234\d{10}$/.test(digits)) return '0' + digits.slice(3);
  if (/^0(70|80|81|90|91)\d{8}$/.test(digits)) return digits;
  return '';
}

function containsNigeriaLocation(text: string): string {
  const lower = text.toLowerCase();
  let bestLoc = '';
  let bestIndex = Number.POSITIVE_INFINITY;
  for (const loc of NIGERIA_LOCATIONS) {
    const escaped = loc.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`\\b${escaped}\\b`, 'i');
    const m = re.exec(lower);
    if (m && (m.index < bestIndex || (m.index === bestIndex && loc.length > bestLoc.length))) {
      bestIndex = m.index;
      bestLoc = loc;
    }
  }
  if (!bestLoc) return '';
  const escapedBest = bestLoc.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const fullMatch = text.match(new RegExp(`(${escapedBest}(?:\\s*,\\s*[a-zA-Z\\s]+(?:state)?)?)`, 'i'));
  return titleCase((fullMatch?.[1] || bestLoc).replace(/\s*,\s*/g, ', '));
}

function isLikelyLocationOnly(value: string): boolean {
  const cleaned = value.toLowerCase().replace(/\bstate\b/g, '').replace(/[,\s]+/g, ' ').trim();
  if (!cleaned) return false;
  if (LOCATION_SET.has(cleaned)) return true;
  const parts = cleaned.split(' ').filter(Boolean);
  return parts.length <= 3 && parts.some((p) => LOCATION_SET.has(p));
}

function stripPhonesAndNoise(value: string): string {
  return value
    .replace(/(?:\+?234|0)[\s-]?(?:70|80|81|90|91)\d(?:[\s-]?\d){7}/g, '')
    .replace(/[|/\\]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function parseWaybillTextLocally(rawText: string): {
  extracted: WaybillExtractedFields;
  uncertainFields: string[];
  warnings: string[];
  populatedCount: number;
  isHighConfidence: boolean;
} {
  const lines = rawText
    .split(/\r?\n+/)
    .map((l) => l.trim())
    .filter(Boolean);

  const extracted: WaybillExtractedFields = {
    senderName: '',
    senderPhone: '',
    receiverName: '',
    receiverPhone: '',
    fromCity: '',
    toCity: '',
    parcelCount: null,
    description: '',
  };

  const allPhones: Array<{ phone: string; line: string }> = [];
  for (const line of lines) {
    const matches = line.match(/(?:\+?234|0)[\s-]?(?:70|80|81|90|91)\d(?:[\s-]?\d){7}/g) || [];
    for (const m of matches) {
      const norm = normalizePhone(m);
      if (norm && !allPhones.some((p) => p.phone === norm)) {
        allPhones.push({ phone: norm, line });
      }
    }
  }

  for (const item of allPhones) {
    const lowerLine = item.line.toLowerCase();
    if (/(sender|consignor|from|shipper)/i.test(lowerLine) && !extracted.senderPhone) {
      extracted.senderPhone = item.phone;
    } else if (/(receiver|consignee|customer|recipient|to|collect)/i.test(lowerLine) && !extracted.receiverPhone) {
      extracted.receiverPhone = item.phone;
    }
  }
  if (!extracted.receiverPhone && allPhones.length > 0) {
    const unused = allPhones.find((p) => p.phone !== extracted.senderPhone);
    if (unused) extracted.receiverPhone = unused.phone;
  }
  if (!extracted.senderPhone && allPhones.length > 1) {
    const unused = allPhones.find((p) => p.phone !== extracted.receiverPhone);
    if (unused) extracted.senderPhone = unused.phone;
  }

  for (const line of lines) {
    const fromMatch = line.match(/^(?:from|origin|loading\s*park|dispatch(?:ed)?\s*from)\s*[:\-]\s*(.+)$/i);
    if (fromMatch && !extracted.fromCity) {
      const candidate = stripPhonesAndNoise(fromMatch[1]);
      const loc = containsNigeriaLocation(candidate) || candidate;
      if (loc && loc.length <= 48) extracted.fromCity = titleCase(loc);
    }

    const toMatch = line.match(/^(?:to|dest(?:ination)?|to\s*city|branch)\s*[:\-]\s*(.+)$/i);
    if (toMatch && !extracted.toCity) {
      const candidate = stripPhonesAndNoise(toMatch[1]);
      const loc = containsNigeriaLocation(candidate) || candidate;
      if (loc && loc.length <= 48) extracted.toCity = titleCase(loc);
    }

    const senderMatch = line.match(/^(?:sender(?:\s*name)?|consignor|shipper)\s*[:\-]\s*(.+)$/i);
    if (senderMatch && !extracted.senderName) {
      const candidate = stripPhonesAndNoise(senderMatch[1]);
      if (candidate && !isLikelyLocationOnly(candidate) && candidate.length <= 60) {
        extracted.senderName = titleCase(candidate);
      }
    }

    const receiverMatch = line.match(/^(?:receiver(?:\s*name)?|consignee|customer(?:\s*\/\s*receiver|\s*name)?|recipient)\s*[:\-]\s*(.+)$/i);
    if (receiverMatch && !extracted.receiverName) {
      const candidate = stripPhonesAndNoise(receiverMatch[1]);
      if (candidate && !isLikelyLocationOnly(candidate) && candidate.length <= 60) {
        extracted.receiverName = titleCase(candidate);
      }
    }

    const descMatch = line.match(/^(?:item(?:s)?|desc(?:ription)?|goods|contents?|parcel\s*desc(?:ription)?)\s*[:\-]\s*(.+)$/i);
    if (descMatch && !extracted.description) {
      const candidate = descMatch[1].trim();
      if (candidate && candidate.length <= 120) extracted.description = candidate;
    }

    const qtyMatch = line.match(/(?:parcels?|qty|quantity|pieces?|pcs|cartons?|bags?|packages?)\s*[:\-]?\s*(\d{1,3})\b/i)
      || line.match(/\b(\d{1,3})\s*(?:cartons?|bags?|parcels?|packages?|boxes?)\b/i);
    if (qtyMatch && extracted.parcelCount === null) {
      const n = parseInt(qtyMatch[1], 10);
      if (n >= 1 && n <= 999) extracted.parcelCount = n;
    }

    if (/\b(?:waybill|freight|carriage)\b/i.test(line)) {
      if (/\b(?:not\s*paid|unpaid|pod|to\s*pay)\b/i.test(line)) {
        extracted.waybillPaymentStatus = 'not_paid';
      } else if (/\bpaid\b/i.test(line)) {
        extracted.waybillPaymentStatus = 'paid';
      }
      const amt = line.match(/(?:₦|NGN|N)\s*([0-9][0-9,]{2,8})/i);
      if (amt) {
        const val = Number(amt[1].replace(/,/g, ''));
        if (!isNaN(val) && val >= 0) extracted.waybillPrice = val;
      }
    }
  }

  // Fallback route parsing for inline "FROM X TO Y"
  const inlineRoute = rawText.match(/\bFROM\s*[:\-]?\s*([A-Za-z][A-Za-z\s,-]{2,28}?)\s+TO\s*[:\-]?\s*([A-Za-z][A-Za-z\s,-]{2,32})/i);
  if (inlineRoute) {
    if (!extracted.fromCity) {
      const loc = containsNigeriaLocation(inlineRoute[1]);
      if (loc) extracted.fromCity = loc;
    }
    if (!extracted.toCity) {
      const loc = containsNigeriaLocation(inlineRoute[2]);
      if (loc) extracted.toCity = loc;
    }
  }

  // Fallback city detection if still missing destination
  if (!extracted.toCity) {
    for (const line of lines) {
      const loc = containsNigeriaLocation(line);
      if (loc && loc.toLowerCase() !== extracted.fromCity.toLowerCase()) {
        extracted.toCity = loc;
        break;
      }
    }
  }

  const populatedKeys = [
    extracted.senderName,
    extracted.senderPhone,
    extracted.receiverName,
    extracted.receiverPhone,
    extracted.fromCity,
    extracted.toCity,
    extracted.description,
    extracted.parcelCount ? String(extracted.parcelCount) : '',
  ].filter(Boolean);

  const populatedCount = populatedKeys.length;
  const hasCoreIdentity = Boolean(extracted.receiverName || extracted.senderName) && Boolean(extracted.receiverPhone || extracted.senderPhone);
  const hasCoreDestinationOrGoods = Boolean(extracted.toCity || extracted.fromCity || extracted.description);
  const isHighConfidence = populatedCount >= 4 && hasCoreIdentity && hasCoreDestinationOrGoods;

  return {
    extracted,
    uncertainFields: [],
    warnings: [],
    populatedCount,
    isHighConfidence,
  };
}

function detectWaybillCropRect(bitmap: ImageBitmap | HTMLImageElement, origW: number, origH: number): {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
  cropped: boolean;
} {
  const sampleMax = 160;
  const scale = Math.min(1, sampleMax / Math.max(origW, origH));
  const sw = Math.max(16, Math.round(origW * scale));
  const sh = Math.max(16, Math.round(origH * scale));

  const sampleCanvas = document.createElement('canvas');
  sampleCanvas.width = sw;
  sampleCanvas.height = sh;
  const sctx = sampleCanvas.getContext('2d', { willReadFrequently: true });
  if (!sctx) {
    return { sx: 0, sy: 0, sw: origW, sh: origH, cropped: false };
  }

  sctx.drawImage(bitmap, 0, 0, sw, sh);
  const { data } = sctx.getImageData(0, 0, sw, sh);

  // Measure row and column contrast/brightness energy to isolate paper/ink waybill regions
  const rowScore = new Float32Array(sh);
  const colScore = new Float32Array(sw);
  let totalEnergy = 0;

  for (let y = 1; y < sh - 1; y++) {
    for (let x = 1; x < sw - 1; x++) {
      const idx = (y * sw + x) * 4;
      const idxLeft = (y * sw + (x - 1)) * 4;
      const idxUp = ((y - 1) * sw + x) * 4;
      const lum = (data[idx] * 299 + data[idx + 1] * 587 + data[idx + 2] * 114) / 1000;
      const lumL = (data[idxLeft] * 299 + data[idxLeft + 1] * 587 + data[idxLeft + 2] * 114) / 1000;
      const lumU = (data[idxUp] * 299 + data[idxUp + 1] * 587 + data[idxUp + 2] * 114) / 1000;
      const edge = Math.abs(lum - lumL) + Math.abs(lum - lumU);
      const brightWeight = lum > 165 ? 0.35 : 0;
      const score = (edge > 22 ? edge : 0) + brightWeight;
      rowScore[y] += score;
      colScore[x] += score;
      totalEnergy += score;
    }
  }

  if (totalEnergy <= 0) {
    return { sx: 0, sy: 0, sw: origW, sh: origH, cropped: false };
  }

  const rowAvg = totalEnergy / sh;
  const colAvg = totalEnergy / sw;
  const rowThresh = rowAvg * 0.38;
  const colThresh = colAvg * 0.38;

  let minY = 0;
  while (minY < sh - 1 && rowScore[minY] < rowThresh) minY++;
  let maxY = sh - 1;
  while (maxY > minY && rowScore[maxY] < rowThresh) maxY--;

  let minX = 0;
  while (minX < sw - 1 && colScore[minX] < colThresh) minX++;
  let maxX = sw - 1;
  while (maxX > minX && colScore[maxX] < colThresh) maxX--;

  const boxRatioW = (maxX - minX + 1) / sw;
  const boxRatioH = (maxY - minY + 1) / sh;
  const areaRatio = boxRatioW * boxRatioH;

  // Only crop when margins are genuinely empty (between 30% and 88% area)
  if (areaRatio < 0.3 || areaRatio > 0.88) {
    return { sx: 0, sy: 0, sw: origW, sh: origH, cropped: false };
  }

  const padX = Math.round(sw * 0.08);
  const padY = Math.round(sh * 0.08);
  const sx = Math.max(0, Math.floor(((minX - padX) / sw) * origW));
  const sy = Math.max(0, Math.floor(((minY - padY) / sh) * origH));
  const ex = Math.min(origW, Math.ceil(((maxX + 1 + padX) / sw) * origW));
  const ey = Math.min(origH, Math.ceil(((maxY + 1 + padY) / sh) * origH));

  return {
    sx,
    sy,
    sw: Math.max(1, ex - sx),
    sh: Math.max(1, ey - sy),
    cropped: true,
  };
}

async function runOnDeviceTextDetector(source: HTMLCanvasElement): Promise<string> {
  try {
    const TextDetectorCtor = (window as any).TextDetector;
    if (typeof TextDetectorCtor !== 'function') return '';
    const detector = new TextDetectorCtor();
    const detected = await Promise.race([
      detector.detect(source),
      new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 600)),
    ]);
    if (!Array.isArray(detected) || detected.length === 0) return '';
    return detected
      .map((block: any) => String(block?.rawValue || '').trim())
      .filter(Boolean)
      .join('\n');
  } catch {
    return '';
  }
}

async function loadImageSource(file: File): Promise<{
  source: ImageBitmap | HTMLImageElement;
  width: number;
  height: number;
  cleanup: () => void;
}> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file);
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        cleanup: () => bitmap.close(),
      };
    } catch {
      // Fall through to HTMLImageElement
    }
  }

  return await new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      resolve({
        source: img,
        width: img.width,
        height: img.height,
        cleanup: () => URL.revokeObjectURL(objectUrl),
      });
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Failed to decode waybill photograph.'));
    };
    img.src = objectUrl;
  });
}

export async function prepareWaybillScan(file: File): Promise<PreparedWaybillScan> {
  const start = performance.now();
  const loaded = await loadImageSource(file);

  try {
    const rect = detectWaybillCropRect(loaded.source, loaded.width, loaded.height);
    const maxEdge = 768;
    const scale = Math.min(1, maxEdge / Math.max(rect.sw, rect.sh));
    const targetW = Math.max(1, Math.round(rect.sw * scale));
    const targetH = Math.max(1, Math.round(rect.sh * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Canvas 2D context unavailable');
    }

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(loaded.source, rect.sx, rect.sy, rect.sw, rect.sh, 0, 0, targetW, targetH);

    const croppedDataUrl = canvas.toDataURL('image/jpeg', 0.72);
    const ocrText = await runOnDeviceTextDetector(canvas);
    const localResult = ocrText.length >= 12 ? parseWaybillTextLocally(ocrText) : null;

    return {
      croppedDataUrl,
      ocrText,
      localResult,
      prepMs: performance.now() - start,
      cropped: rect.cropped,
    };
  } finally {
    loaded.cleanup();
  }
}
