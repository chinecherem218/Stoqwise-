/**
 * STOQWISE Waybill Intake Engine (v3 — Fast, Complete & Online-Only)
 *
 * Shared Nigerian waybill normalization, fill-and-flag validation (never
 * silently discards extracted fields — fills and marks them for user
 * double-check), smart city/name rescue, pure-JS client-side document
 * enhancement (single-proxy dark/white border auto-crop, adaptive projection
 * deskew, 24x24 uneven-lighting shadow flattening, color-preserving auto-levels,
 * luminance unsharp mask, WebP-first encoding), instant cache + in-flight
 * deduplication, XHR upload progress, and strict online-only scanning.
 */

import { apiUrl } from './api';

export interface ExtractedWaybillDraft {
  senderName: string;
  senderPhone: string;
  receiverName: string;
  receiverPhone: string;
  fromCity: string;
  toCity: string;
  description: string;
  parcelCount: number;
  driverName: string;
  driverPhone: string;
  vehicleNumber: string;
  waybillPaymentStatus: 'paid' | 'not_paid' | '';
  waybillPrice: string;
  storekeepingPaymentStatus: 'paid' | 'not_paid' | '';
  storekeepingPrice: string;
}

export type ExtractionMode =
  | 'ai_fast'
  | 'ai_verified'
  | 'ai_vision_ocr'
  | 'ai_vision'
  | 'cached';

export type ImageQualityFlag = 'ok' | 'dim' | 'soft' | 'low_contrast';

export interface WaybillCompanyContext {
  companyName?: string;
  companyPhones?: string[];
  branchCities?: string[];
}

export interface WaybillIntakeResult {
  success: true;
  mode: ExtractionMode;
  confidence: 'high' | 'medium' | 'low';
  aiAvailable: boolean;
  aiError?: string;
  deepVerified?: boolean;
  ocrAssisted?: boolean;
  autoEnhanced?: boolean;
  autoCropped?: boolean;
  shadowNormalized?: boolean;
  autoDeskewedDegrees?: number;
  autoRotatedDegrees?: number;
  suggestedRotationCW?: 90 | 180 | 270;
  extracted: ExtractedWaybillDraft;
  populatedCount: number;
  uncertainFields: string[];
  warnings: string[];
  imageTips: string[];
  elapsedMs: number;
  serverOcrConfidence?: number;
  cached?: boolean;
}

export type IntakeProgressStage =
  | 'idle'
  | 'preparing'
  | 'uploading'
  | 'extracting'
  | 'rotating'
  | 'retrying'
  | 'done'
  | 'error';

export const WAYBILL_OFFLINE_ERROR_MESSAGE =
  'Waybill scanning requires an internet connection. Connect to the internet to scan, or enter parcel details manually and save offline.';

export function createWaybillOfflineError(): Error {
  const err = new Error(WAYBILL_OFFLINE_ERROR_MESSAGE);
  err.name = 'WaybillOfflineError';
  (err as unknown as { code: string }).code = 'WAYBILL_OFFLINE';
  return err;
}

export function isWaybillOfflineError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const candidate = err as { code?: string; name?: string };
  return candidate.code === 'WAYBILL_OFFLINE' || candidate.name === 'WaybillOfflineError';
}

export function isDeviceOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

export const MAX_RAW_WAYBILL_FILE_BYTES = 25 * 1024 * 1024;
export const ALLOWED_WAYBILL_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif',
]);

const LEGACY_SESSION_CACHE_KEYS = [
  'stoqwise_intake_extract_cache_v3',
  'stoqwise_intake_extract_cache_v4',
];
const SESSION_CACHE_KEY = 'stoqwise_intake_extract_cache_v5';
const MAX_MEMORY_CACHE_ENTRIES = 16;
const MAX_SESSION_CACHE_ENTRIES = 8;
const memoryExtractCache = new Map<string, WaybillIntakeResult>();
const inFlightClientScans = new Map<string, Promise<WaybillIntakeResult>>();

export const WAYBILL_FIELD_LABELS: Record<string, string> = {
  senderName: 'Sender Name',
  senderPhone: 'Sender Phone',
  receiverName: 'Receiver Name',
  receiverPhone: 'Receiver Phone',
  fromCity: 'Origin',
  toCity: 'Destination',
  description: 'Description',
  parcelCount: 'Quantity',
  driverName: 'Driver Name',
  driverPhone: 'Driver Phone',
  vehicleNumber: 'Vehicle No.',
  waybillPaymentStatus: 'Waybill Status',
  waybillPrice: 'Waybill Price',
  storekeepingPaymentStatus: 'Storekeeping Status',
  storekeepingPrice: 'Storekeeping Price',
};

export function createBlankWaybillDraft(): ExtractedWaybillDraft {
  return {
    senderName: '',
    senderPhone: '',
    receiverName: '',
    receiverPhone: '',
    fromCity: '',
    toCity: '',
    description: '',
    parcelCount: 1,
    driverName: '',
    driverPhone: '',
    vehicleNumber: '',
    waybillPaymentStatus: '',
    waybillPrice: '',
    storekeepingPaymentStatus: '',
    storekeepingPrice: '',
  };
}

export function countPopulatedDraftFields(draft: Partial<ExtractedWaybillDraft>): number {
  let count = 0;
  if (draft.senderName?.trim()) count++;
  if (draft.senderPhone?.trim()) count++;
  if (draft.receiverName?.trim()) count++;
  if (draft.receiverPhone?.trim()) count++;
  if (draft.fromCity?.trim()) count++;
  if (draft.toCity?.trim()) count++;
  if (draft.description?.trim()) count++;
  if (typeof draft.parcelCount === 'number' && draft.parcelCount > 1) count++;
  if (draft.driverName?.trim()) count++;
  if (draft.driverPhone?.trim()) count++;
  if (draft.vehicleNumber?.trim()) count++;
  if (draft.waybillPaymentStatus === 'paid' || draft.waybillPaymentStatus === 'not_paid') count++;
  if (draft.waybillPrice?.trim()) count++;
  if (draft.storekeepingPaymentStatus === 'paid' || draft.storekeepingPaymentStatus === 'not_paid') count++;
  if (draft.storekeepingPrice?.trim()) count++;
  return count;
}

const NIGERIAN_LOCATIONS = new Set([
  '9th mile', 'aba', 'abak', 'abakaliki', 'abakiliki', 'abakpa', 'abeokuta', 'abia', 'abj', 'abk',
  'abraka', 'abuja', 'ada george', 'adamawa', 'ado ekiti', 'ado-ekiti', 'afikpo', 'agbor', 'agege',
  'airport road', 'ajah', 'akure', 'akwa ibom', 'akwanga', 'alaba', 'alaba international',
  'alaba intl', 'alimosho', 'allen', 'amakaohia', 'amuwo odofin', 'amuwo-odofin', 'anambra',
  'anthony', 'apapa', 'apo', 'area 1', 'area 10', 'area 11', 'area 3', 'area 8', 'arepo', 'ariaria',
  'aroma', 'asaba', 'asokoro', 'auchi', 'awka', 'badagry', 'balogun market', 'bariga', 'barnawa',
  'bata', 'bauchi', 'bayelsa', 'benin', 'benin city', 'benin-city', 'benue', 'berger', 'bida',
  'bodija', 'bonny', 'borno', 'brass', 'bridge head', 'bridgehead', 'bukuru', 'bwari', 'calaba',
  'calabar', 'calaber', 'cele', 'challenge', 'choba', 'cms', 'computer village', 'control post',
  'cross river', 'd-line', 'damaturu', 'dei-dei', 'deidei', 'delta', 'dline', 'douglas', 'dugbe',
  'dutse', 'ebonyi', 'edo', 'effurun', 'egbeda', 'ejigbo', 'eke awka', 'ekehuan', 'ekeki', 'eket',
  'ekiti', 'ekpoma', 'ekwulobia', 'elelenwo', 'eleme', 'enerhen', 'enugu', 'enugun', 'epe', 'fadeyi',
  'fct', 'festac', 'festac town', 'gariki', 'garki', 'garki 2', 'garki ii', 'garrison', 'gbagada',
  'gboko', 'gombe', 'gra', 'gudu', 'gusau', 'gwagwalada', 'gwarinpa', 'head bridge', 'headbridge',
  'holy ghost', 'ib', 'ibadan', 'ibafo', 'ibd', 'ibeju-lekki', 'idumota', 'ifite', 'igando',
  'igboho', 'ihiala', 'ijebu ode', 'ijebu-ode', 'ikeja', 'ikenne', 'ikom', 'ikorodu', 'ikot ekpene',
  'ikotun', 'ikoyi', 'ikwerre', 'ile ife', 'ile-ife', 'ilesa', 'ilorin', 'imo', 'independent layout',
  'iron market', 'irrua', 'iseyin', 'isi gate', 'isolo', 'iwo road', 'iworoad', 'iyana iba',
  'iyana ipaja', 'jabi', 'jakpa', 'jalingo', 'jibowu', 'jigawa', 'jos', 'kado', 'kaduna', 'kano',
  'karmo', 'karu', 'katsina', 'kawo', 'kd', 'kdn', 'kebbi', 'keffi', 'ketu', 'kn', 'kogi', 'koka',
  'koka junction', 'kontagora', 'koton karfe', 'kubwa', 'kuje', 'kwale', 'kwara', 'ladipo', 'lafia',
  'lag', 'lagos', 'lagos island', 'lekki', 'life camp', 'lokoja', 'lokogoma', 'lugbe', 'mabushi',
  'magboro', 'magodo', 'maiduguri', 'main market', 'maitama', 'makurdi', 'mando', 'maraba',
  'mararaba', 'marian', 'marina', 'maryland', 'maza maza', 'maza-maza', 'mazamaza', 'mbiama',
  'mgbidi', 'mile 1', 'mile 12', 'mile 2', 'mile 3', 'mile 4', 'mile12', 'mile2', 'milverton',
  'minna', 'mowe', 'mpape', 'mubi', 'mushin', 'naibawa', 'nasarawa', 'new benin', 'new haven',
  'new market', 'ngwa road', 'niger', 'ninth mile', 'nkwo', 'nkwo nnewi', 'nnewi', 'nsit', 'nsuka',
  'nsukka', 'nyanya', 'obiagu', 'obosi', 'ochanga', 'offa', 'ogba', 'ogbete', 'ogbomoso', 'ogoja',
  'ogun', 'oil mill', 'ojoo', 'ojota', 'ojuelegba', 'okene', 'okigwe', 'okoko', 'okota', 'oleh',
  'ondo', 'onipanu', 'onisha', 'onitca', 'onitcha', 'onitsa', 'onitsha', 'ore', 'oregun', 'orlu',
  'orokam', 'oron', 'oshodi', 'oshogbo', 'osisioma', 'osogbo', 'osun', 'ota', 'otukpo', 'oweri',
  'owerri', 'owr', 'owwerri', 'oyigbo', 'oyo', 'ozoro', 'p.h', 'p.h.c', 'p/h', 'p/harcourt',
  'palmgrove', 'park road', 'ph', 'phc', 'port harcourt', 'port-harcourt', 'portharcort',
  'portharcourt', 'potiskum', 'pti', 'relief market', 'ring road', 'rivers', 'rumuola', 'rumuokoro',
  'rumuomasi', 'sabon gari', 'sagamu', 'sango', 'sango ota', 'sangotedo', 'sapele', 'shagamu',
  'shomolu', 'slaughter', 'sokoto', 'somolu', 'suleja', 'surulere', 'swali', 'taiwo road', 'tanke',
  'taraba', 'tombia', 'trade fair', 'tradefair', 'trans amadi', 'trans ekulu', 'u/iweka', 'ubiaja',
  'ughelli', 'umuahia', 'unizik', 'upper iweka', 'uselu', 'utako', 'uyo', 'victoria island',
  'warri', 'warry', 'waterlines', 'waterside', 'watt market', 'wetheral', 'woji', 'wukari', 'wuse',
  'wuse 2', 'wuse ii', 'yaba', 'yenagoa', 'yobe', 'yola', 'zamfara', 'zaria', 'zuba',
]);

// Tokens that are also common Nigerian personal names — never hijack sender/receiver name into city
const AMBIGUOUS_NAME_LOCATIONS = new Set([
  'aja', 'allen', 'anthony', 'balogun', 'brass', 'douglas', 'ife', 'marian', 'marina', 'ore',
  'taiwo', 'vi',
]);

const CITY_CANONICAL_MAP: Record<string, string> = {
  ph: 'Port Harcourt',
  phc: 'Port Harcourt',
  'p/h': 'Port Harcourt',
  'p.h': 'Port Harcourt',
  'p.h.c': 'Port Harcourt',
  'p/harcourt': 'Port Harcourt',
  portharcourt: 'Port Harcourt',
  portharcort: 'Port Harcourt',
  'port-harcourt': 'Port Harcourt',
  'port harcourt': 'Port Harcourt',
  abj: 'Abuja',
  fct: 'Abuja',
  'fct abuja': 'Abuja',
  lag: 'Lagos',
  ib: 'Ibadan',
  ibd: 'Ibadan',
  kd: 'Kaduna',
  kdn: 'Kaduna',
  kn: 'Kano',
  owr: 'Owerri',
  owwerri: 'Owerri',
  abk: 'Abakaliki',
  abakiliki: 'Abakaliki',
  benin: 'Benin City',
  'benin-city': 'Benin City',
  'benin city': 'Benin City',
  onisha: 'Onitsha',
  onitca: 'Onitsha',
  onitcha: 'Onitsha',
  onitsa: 'Onitsha',
  onitsha: 'Onitsha',
  enugun: 'Enugu',
  nsuka: 'Nsukka',
  oweri: 'Owerri',
  owerri: 'Owerri',
  calaba: 'Calabar',
  calaber: 'Calabar',
  calabar: 'Calabar',
  warry: 'Warri',
  oshogbo: 'Osogbo',
  osogbo: 'Osogbo',
  shagamu: 'Sagamu',
  sagamu: 'Sagamu',
  somolu: 'Shomolu',
  'maza maza': 'Maza-Maza',
  'maza-maza': 'Maza-Maza',
  mazamaza: 'Maza-Maza',
  iworoad: 'Iwo Road',
  'iwo road': 'Iwo Road',
  mile2: 'Mile 2',
  'mile 2': 'Mile 2',
  mile12: 'Mile 12',
  'mile 12': 'Mile 12',
  deidei: 'Dei-Dei',
  dline: 'D-Line',
  tradefair: 'Trade Fair',
  headbridge: 'Head Bridge',
  'bridge head': 'Head Bridge',
  bridgehead: 'Head Bridge',
  'u/iweka': 'Upper Iweka',
  'ninth mile': '9th Mile',
  'wuse ii': 'Wuse 2',
  'garki ii': 'Garki 2',
  'alaba intl': 'Alaba International',
  "alaba int'l": 'Alaba International',
  'amuwo-odofin': 'Amuwo Odofin',
  'ado ekiti': 'Ado-Ekiti',
  'ado-ekiti': 'Ado-Ekiti',
  'ijebu ode': 'Ijebu-Ode',
  'ijebu-ode': 'Ijebu-Ode',
  'ile ife': 'Ile-Ife',
  'ile-ife': 'Ile-Ife',
};

const PRESERVE_UPPERCASE_WORDS = new Set([
  'FCT', 'GRA', 'PH', 'PHC', 'TV', 'LED', 'LCD', 'AC', 'POS', 'GSM', 'PVC', 'VIP',
  'LG', 'HP', 'MTN', 'GLO', 'USB', 'DVD', 'CPU', 'RAM', 'UPS', 'PC', 'PCS', 'ID',
  'NYSC', 'NLC', 'LTD', 'PLC', 'CO', 'C/O', 'UK', 'USA', 'HQ', 'II', 'III', 'IV',
  'VI', 'KM', 'KG', 'ML', 'XL', 'XXL', 'HD', 'SIM', 'ATM', 'SUV', 'PCB', 'LED',
  'BMW', 'DIY', 'PPE', 'POP', 'HDPE', 'MP3', 'MP4', 'CCTV', 'WIFI',
]);

function toSmartTitleCase(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return '';
  // Only re-case when the string is shouting ALL CAPS or completely lowercase
  const letters = trimmed.replace(/[^A-Za-z]/g, '');
  const isAllUpper = letters.length >= 2 && letters === letters.toUpperCase();
  const isAllLower = letters.length >= 2 && letters === letters.toLowerCase();
  if (!isAllUpper && !isAllLower) return trimmed;

  return trimmed
    .split(/\s+/)
    .map((word) => {
      const bare = word.replace(/^[^A-Za-z0-9/]+|[^A-Za-z0-9/]+$/g, '').toUpperCase();
      if (PRESERVE_UPPERCASE_WORDS.has(bare)) return word.toUpperCase();
      // Preserve hyphenated words like Ado-Ekiti, Okafor-Eze
      return word
        .split('-')
        .map((part) => {
          if (!part) return part;
          const up = part.toUpperCase();
          if (PRESERVE_UPPERCASE_WORDS.has(up)) return up;
          return part.charAt(0).toUpperCase() + part.slice(1).toLowerCase();
        })
        .join('-');
    })
    .join(' ');
}

function toSmartDescriptionCase(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return '';
  const letters = trimmed.replace(/[^A-Za-z]/g, '');
  const isAllUpper = letters.length >= 4 && letters === letters.toUpperCase();
  if (!isAllUpper) return trimmed;

  const lowerWords = trimmed.split(/\s+/).map((w) => {
    const bare = w.replace(/^[^A-Za-z0-9/]+|[^A-Za-z0-9/]+$/g, '').toUpperCase();
    if (PRESERVE_UPPERCASE_WORDS.has(bare)) return w.toUpperCase();
    return w.toLowerCase();
  });
  const joined = lowerWords.join(' ');
  return joined.replace(/[a-z]/, (c) => c.toUpperCase());
}

export function isKnownNigerianLocation(value: string): boolean {
  const cleaned = value
    .trim()
    .toLowerCase()
    .replace(/\b(state|city|park|terminal|station|branch|motor park|garage|nigeria|junction)\b/g, '')
    .replace(/[.,:/-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return false;
  if (NIGERIAN_LOCATIONS.has(cleaned)) return true;
  if (cleaned === 'p h' || cleaned === 'p h c') return true;
  return false;
}

function isUnambiguousLocationName(value: string): boolean {
  const cleaned = value
    .trim()
    .toLowerCase()
    .replace(/\b(state|city|park|terminal|station|branch|motor park|garage|nigeria)\b/g, '')
    .replace(/[.,:/-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned || AMBIGUOUS_NAME_LOCATIONS.has(cleaned)) return false;
  return isKnownNigerianLocation(cleaned);
}

// Valid Nigerian GSM mobile prefixes (4 digits starting with 0)
const VALID_NG_MOBILE_PREFIX = /^(070[1-9]|080[2-9]|081[0-9]|090[1-9]|091[1-8])/;

export interface PhoneNormalizationDetail {
  normalized: string;
  rawDigits: string;
  isValidMobile: boolean;
  isValidLandline: boolean;
  suspectReason?: 'short' | 'long' | 'unusual_prefix';
}

function stripPhoneLabelNoise(raw: string): string {
  return raw
    .replace(/\((?:mtn|airtel|glo|9mobile|etisalat|whatsapp|wa|sms|call|office|alt\.?|primary|backup|main|paid|unpaid|only|calls? only|or [^)]*)\)/gi, ' ')
    .replace(/^(?:phone|tel(?:ephone)?|gsm|mobile|mob|ph|call|dial|whatsapp|wa|contact|line|alt\.?|no\.?)(?:\s*[:;.\-]+\s*|\s+)/i, '')
    .replace(/\b(?:mtn|airtel|glo|9mobile|etisalat|whatsapp|tel|phone|gsm|mobile|call|dial|paid|unpaid|only|sms)\b/gi, ' ')
    .trim();
}

/**
 * Repairs OCR-confused letters ONLY inside digit-bearing chunks, never inside
 * normal alphabetic words like "Tel", "Call", "Mobile", "Airtel", or "Glo".
 */
function repairOcrPhoneDigits(raw: string): string {
  const cleaned = stripPhoneLabelNoise(raw);
  return cleaned
    .split(/\s+/)
    .map((tok) => {
      const stripped = tok.replace(/[()[\],:;.\-+]/g, '');
      // Skip tokens with no real digit unless they are tiny pure-confused fragments next to digits
      if (!/\d/.test(stripped)) {
        // Pure alphabetic English word -> drop so "Tel"/"Call"/"Glo" never turn into "1"/"0"
        if (/^[A-Za-z]+$/.test(stripped)) return '';
        return tok;
      }
      // Strip glued alphabetic labels like "Tel:0803" or "0803(Airtel)" while preserving short OCR-confused runs like "OOO" or "IIl"
      let work = tok
        .replace(/[A-Za-z]{2,}/g, (m) => (/^[OoIil]{2,3}$/.test(m) ? m : ''))
        .replace(/[^0-9OoQqIil|!SBZsbz\-().+]/g, '');
      // Replace confused chars only when adjacent to a digit (3 passes handle runs like "0OO3" or "II1")
      for (let pass = 0; pass < 3; pass++) {
        work = work
          .replace(/[OoQq](?=[\d\-().]*\d)/g, '0')
          .replace(/(?<=\d[\d\-().]*)[OoQq]/g, '0')
          .replace(/[Iil|!](?=[\d\-().]*\d)/g, '1')
          .replace(/(?<=\d[\d\-().]*)[Iil|!]/g, '1')
          .replace(/[Ss](?=[\d\-().]*\d)/g, '5')
          .replace(/(?<=\d[\d\-().]*)[Ss]/g, '5')
          .replace(/[Bb](?=[\d\-().]*\d)/g, '8')
          .replace(/(?<=\d[\d\-().]*)[Bb]/g, '8')
          .replace(/[Zz](?=[\d\-().]*\d)/g, '2')
          .replace(/(?<=\d[\d\-().]*)[Zz]/g, '2');
      }
      return work;
    })
    .filter(Boolean)
    .join(' ');
}

export function extractPhoneCandidates(raw: string): string[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];

  const parts = trimmed
    .split(/(?:[/,;\n&]|\s*\|\s*|\s+(?:or|and|alt\.?|also)\s+)/i)
    .map((p) => p.trim())
    .filter((p) => p.replace(/\D/g, '').length >= 4);

  const candidates = parts.length > 0 ? parts : [trimmed];
  const expanded: string[] = [];

  for (const cand of candidates) {
    const digitsOnly = repairOcrPhoneDigits(cand).replace(/\D/g, '');
    if (
      digitsOnly.length === 22 &&
      /^0[789]/.test(digitsOnly) &&
      /^0[789]/.test(digitsOnly.slice(11))
    ) {
      expanded.push(digitsOnly.slice(0, 11), digitsOnly.slice(11));
    } else if (
      digitsOnly.length === 20 &&
      /^[789]/.test(digitsOnly) &&
      /^[789]/.test(digitsOnly.slice(10))
    ) {
      expanded.push(digitsOnly.slice(0, 10), digitsOnly.slice(10));
    } else if (
      digitsOnly.length === 26 &&
      digitsOnly.startsWith('234') &&
      digitsOnly.slice(13).startsWith('234')
    ) {
      expanded.push(digitsOnly.slice(0, 13), digitsOnly.slice(13));
    } else {
      expanded.push(cand);
    }
  }
  return expanded;
}

export function inspectNigerianPhone(raw: unknown): PhoneNormalizationDetail {
  if (typeof raw !== 'string' && typeof raw !== 'number') {
    return { normalized: '', rawDigits: '', isValidMobile: false, isValidLandline: false };
  }
  const text = String(raw).trim();
  if (!text) {
    return { normalized: '', rawDigits: '', isValidMobile: false, isValidLandline: false };
  }

  let digits = repairOcrPhoneDigits(text).replace(/\D/g, '');
  if (!digits) {
    return { normalized: '', rawDigits: '', isValidMobile: false, isValidLandline: false };
  }

  if (digits.startsWith('00234') && digits.length >= 14) {
    digits = digits.slice(2);
  }
  if (digits.startsWith('2340') && digits.length >= 13) {
    digits = digits.slice(3);
  } else if (digits.startsWith('234') && digits.length >= 12) {
    digits = `0${digits.slice(3)}`;
  }

  // 10-digit Nigerian mobile missing leading 0 (e.g. 8031234567 -> 08031234567)
  if (digits.length === 10 && /^(70[1-9]|80[2-9]|81[0-9]|90[1-9]|91[1-8])/.test(digits)) {
    const normalized = `0${digits}`;
    return { normalized, rawDigits: digits, isValidMobile: true, isValidLandline: false };
  }

  // Standard 11-digit Nigerian mobile
  if (digits.length === 11 && VALID_NG_MOBILE_PREFIX.test(digits)) {
    return { normalized: digits, rawDigits: digits, isValidMobile: true, isValidLandline: false };
  }

  // Dropped digit in a Nigerian mobile prefix (MUST check BEFORE landline so 090/091 10-digit phones are caught!)
  if (digits.length >= 8 && digits.length <= 10 && /^0(?:70|80|81|90|91)/.test(digits)) {
    return {
      normalized: '',
      rawDigits: digits,
      isValidMobile: false,
      isValidLandline: false,
      suspectReason: 'short',
    };
  }

  // New NCC 11-digit Nigerian landline (0201 Lagos, 0202 Ibadan, 0209 Abuja)
  if (digits.length === 11 && /^020[129]\d{7}$/.test(digits)) {
    return { normalized: digits, rawDigits: digits, isValidMobile: false, isValidLandline: true };
  }

  // Legacy Nigerian landline (Lagos 01, Ibadan 02, Abuja 09 excluding 090/091 mobile prefixes: 8-10 digits)
  if (digits.length >= 8 && digits.length <= 10 && /^(?:01|02|09[2-9])\d{6,8}$/.test(digits)) {
    return { normalized: digits, rawDigits: digits, isValidMobile: false, isValidLandline: true };
  }

  // 11 digits starting with 0, but unusual prefix (e.g. 089..., 071..., possible OCR misread)
  if (digits.length === 11 && digits.startsWith('0')) {
    return {
      normalized: digits,
      rawDigits: digits,
      isValidMobile: false,
      isValidLandline: false,
      suspectReason: 'unusual_prefix',
    };
  }

  // Other short 07/08/09 numbers (8-10 digits)
  if (digits.length >= 8 && digits.length <= 10 && /^0[789]/.test(digits)) {
    return {
      normalized: '',
      rawDigits: digits,
      isValidMobile: false,
      isValidLandline: false,
      suspectReason: 'short',
    };
  }

  // Extra digit (e.g. 12 digits starting with 07/08/09)
  if (digits.length === 12 && /^0[789]/.test(digits)) {
    return {
      normalized: '',
      rawDigits: digits,
      isValidMobile: false,
      isValidLandline: false,
      suspectReason: 'long',
    };
  }

  return { normalized: '', rawDigits: digits, isValidMobile: false, isValidLandline: false };
}

export function normalizeNigerianPhone(raw: unknown): string {
  return inspectNigerianPhone(raw).normalized;
}

const PHONE_INLINE_REGEX = /(?:\+?234|0)[\s\-().]*(?:[789Iil][01Iil]|[\dOoQqIilSBZ]{1,2})[\s\-().\dOoQqIilSBZ]{7,13}/g;

function extractFirstInlinePhone(text: string): { phone: string; remainder: string } {
  const matches = text.match(PHONE_INLINE_REGEX) || [];
  for (const m of matches) {
    const norm = normalizeNigerianPhone(m);
    if (norm) {
      return { phone: norm, remainder: text.replace(m, ' ').replace(/\s+/g, ' ').trim() };
    }
  }
  return { phone: '', remainder: text };
}

function cleanTextField(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[:;\-–—,.|#\s]+/, '')
    .replace(/[:;\-–—,\s]+$/, '')
    .trim()
    .slice(0, maxLen);
}

function normalizeCompanyToken(name: string): string {
  return name
    .toLowerCase()
    .replace(/\b(ltd|limited|plc|nigeria|nig|enterprises|motors|transport|logistics|express|services|transit|company|co)\b/g, '')
    .replace(/[^a-z0-9]/g, '');
}

function isLikelyCompanyName(candidate: string, companyName?: string): boolean {
  if (!candidate) return false;
  if (companyName) {
    const a = normalizeCompanyToken(candidate);
    const b = normalizeCompanyToken(companyName);
    if (a.length >= 4 && b.length >= 4 && (a === b || a.includes(b) || b.includes(a))) {
      return true;
    }
  }
  // Reject obvious standalone letterhead transport company titles
  if (/\b(transport|transit|motors|logistics)\s+(ltd|limited|nig|plc|express|services)\b/i.test(candidate)) {
    return true;
  }
  return false;
}

const PERSON_LABEL_PREFIX_RE =
  /^(?:s\/name|r\/name|sender(?:'s)?|receiver(?:'s)?|recipient|consignor|consignee|shipper|depositor|sent\s*by|collect(?:ed)?\s*by|driver(?:'s)?|attn|c\/o|from|to|name)(?:\s*[:;.\-]+\s*|\s+)/i;
const PERSON_LABEL_ONLY_RE =
  /^(?:s\/name|r\/name|sender(?:'s)?|receiver(?:'s)?|recipient|consignor|consignee|shipper|depositor|driver(?:'s)?|attn|c\/o|from|to|name)$/i;
const CITY_LABEL_PREFIX_RE =
  /^(?:from|to|origin|destination|dest|state|city|branch|station|loading|offloading|bound\s*for|dep\.?)(?:\s*[:;.\-]+\s*|\s+)/i;

function stripLeadingLabels(text: string, re: RegExp): string {
  let out = text.trim();
  for (let i = 0; i < 3; i++) {
    const next = out.replace(re, '').trim();
    if (next === out || !next) break;
    out = next;
  }
  return out;
}

function cleanPersonName(raw: unknown, allowLocation = false): string {
  let cleaned = cleanTextField(raw, 80).replace(PHONE_INLINE_REGEX, ' ');
  cleaned = stripLeadingLabels(cleaned, PERSON_LABEL_PREFIX_RE)
    .replace(/\b(phone|tel|gsm|no\.?|mobile)\s*[:.-]*\s*$/i, '')
    .replace(/[\s/,:;\-]+$/, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned || cleaned.length < 2) return '';
  if (PERSON_LABEL_ONLY_RE.test(cleaned)) return '';
  if (/^\d+$/.test(cleaned.replace(/\s/g, ''))) return '';
  if (!allowLocation && isUnambiguousLocationName(cleaned)) return '';
  if (/^(n\/a|na|none|nil|null|unknown|walk-?in|unspecified|-+)$/i.test(cleaned)) return '';
  cleaned = toSmartTitleCase(cleaned);
  return cleaned;
}

function cleanCityName(raw: unknown): string {
  const stripped = stripLeadingLabels(
    cleanTextField(raw, 64).replace(PHONE_INLINE_REGEX, ' '),
    CITY_LABEL_PREFIX_RE
  );
  const cleaned = stripped
    .replace(/\bstate$/i, '')
    .replace(/[\s,.-]+$/, '')
    .trim();
  if (!cleaned || cleaned.length < 2) return '';
  if (/^\d+$/.test(cleaned.replace(/\s/g, ''))) return '';
  if (/^(n\/a|na|none|nil|null|unknown|-+)$/i.test(cleaned)) return '';

  const lower = cleaned.toLowerCase();
  if (CITY_CANONICAL_MAP[lower]) {
    return CITY_CANONICAL_MAP[lower];
  }
  if (cleaned.includes(',')) {
    const parts = cleaned
      .split(',')
      .map((seg) => seg.replace(/\bstate$/i, '').trim())
      .filter(Boolean)
      .map((seg) => CITY_CANONICAL_MAP[seg.toLowerCase()] || toSmartTitleCase(seg));
    if (parts.length > 0) return parts.join(', ');
  }
  return toSmartTitleCase(cleaned);
}

function cleanPriceString(raw: unknown): string {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0 && raw < 50_000_000) {
    return String(Math.round(raw));
  }
  if (typeof raw !== 'string') return '';
  let text = raw.trim();
  if (!text) return '';

  // Support Nigerian shorthand like "4.5k", "5K", "#12.5k", "About N12.5k"
  const kMatch = text.match(/(?:₦|NGN|N|#)?\s*(\d{1,4}(?:\.\d{1,2})?)\s*k\b/i);
  if (kMatch) {
    const val = Math.round(Number(kMatch[1]) * 1000);
    return val > 0 && val < 50_000_000 ? String(val) : '';
  }

  // Strip currency markers, trailing "/=" or "/-", normalize spaced/dotted thousands
  text = text
    .replace(/\/[=-]/g, '')
    .replace(/(?:₦|NGN|NAIRA|\bN(?=\s*\d)|#(?=\s*\d))/gi, '')
    .replace(/(\d),\s+(\d{3}\b)/g, '$1$2')
    .replace(/,/g, '')
    .replace(/(\d)\.(\d{3})(?!\d)/g, '$1$2')
    .replace(/\b(\d{1,3})\s+(\d{3})\b/g, '$1$2')
    .trim();

  const matches = text.matchAll(/(\d{1,12})(?:\.(\d{1,2}))?/g);
  for (const numMatch of matches) {
    const rawDigits = numMatch[1];
    // Guard against a 10-12 digit leading-zero phone number accidentally placed into price
    if (rawDigits.length >= 10 && rawDigits.startsWith('0')) continue;
    if (rawDigits.length > 8) continue;
    const num = Number(numMatch[2] ? `${rawDigits}.${numMatch[2]}` : rawDigits);
    if (Number.isFinite(num) && num > 0 && num < 50_000_000) {
      return String(Math.round(num));
    }
  }
  return '';
}

function cleanPaymentStatus(raw: unknown): 'paid' | 'not_paid' | '' {
  if (typeof raw !== 'string') return '';
  const lower = raw.trim().toLowerCase();
  if (!lower) return '';
  if (/(unpaid|not[_\s-]*paid|to[_\s-]*pay|pay on delivery|pay on collection|pod|owing|collect|cod|balance|due|pending)/.test(lower)) {
    return 'not_paid';
  }
  if (/(^paid$|^yes$|^settled$|^cleared$|p\.?i\.?f|paid in full|\bpaid\b|\bsettled\b|\bcleared\b)/.test(lower)) {
    return 'paid';
  }
  return '';
}

function cleanParcelCount(raw: unknown): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    const n = Math.round(raw);
    return n >= 1 && n <= 999 ? n : 1;
  }
  if (typeof raw === 'string') {
    const match = raw.match(/\b(\d{1,3})\b/);
    if (match) {
      const n = Number(match[1]);
      return n >= 1 && n <= 999 ? n : 1;
    }
  }
  return 1;
}

function cleanVehicleNumber(raw: unknown): string {
  const cleaned = cleanTextField(raw, 28)
    .toUpperCase()
    .replace(/^(?:BUS|VEHICLE|VEH|MOTOR|PLATE|REG|TRUCK|VAN|CAR|FLEET|UNIT)\s*(?:NO\.?|#|NUMBER)?(?:\s*[:.-]+\s*|\s+)/, '')
    .replace(/\s+(?:AMOUNT|AMT|FARE|PRICE|QTY|DATE|TEL|PHONE|DRIVER|PAID|UNPAID|ROUTE|FROM|TO|TIME|DEP|ARR)\b.*$/, '')
    .replace(/[^A-Z0-9 -]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 20);
  if (!cleaned || cleaned.length < 2) return '';
  if (/^(N\/A|NONE|NIL|UNKNOWN|NA)$/.test(cleaned)) return '';
  if (/^(?:19|20)\d{2}$/.test(cleaned) || /^\d{1,2}-\d{1,2}-\d{2,4}$/.test(cleaned)) return '';
  return cleaned;
}

const PACKAGE_UNIT_RE =
  /(?:carton|ctn|bag|sack|box|boxes|bale|piece|pc|pack|pkt|bundle|gallon|gal|roll|drum|crate|pair|parcel|pkg|package|doz|dozen|ghana[\s-]?must[\s-]?go|gmg|bucket|keg|jerry[\s-]?can|tyre|tire|envelope|letter|item|unit|tin|bottle)s?\b/i;

function inferQuantityFromDescription(description: string): number {
  // Strip parenthetical inner-pack notes like "(24 pcs)" or "(48 pieces)" so 1 carton (24 pcs) stays 1
  const outer = description.replace(/\([^)]*\)/g, ' ').trim();
  const single = outer.match(new RegExp(`^(\\d{1,3})\\s*(?:x\\s*)?${PACKAGE_UNIT_RE.source}`, 'i'));
  if (!single) return 1;

  // Sum multiple top-level items like "2 cartons shoes, 1 bag rice" or "2 bags + 1 sack"
  const segments = outer.split(/\s*(?:,|\+|\band\b|&)\s*/i);
  if (segments.length > 1 && segments.length <= 6) {
    let total = 0;
    let matchedSegments = 0;
    for (const seg of segments) {
      const m = seg.trim().match(new RegExp(`^(\\d{1,3})\\s*(?:x\\s*)?${PACKAGE_UNIT_RE.source}`, 'i'));
      if (m) {
        total += Number(m[1]);
        matchedSegments++;
      }
    }
    if (matchedSegments >= 2 && total >= 1 && total <= 999) return total;
  }

  const n = Number(single[1]);
  return n >= 1 && n <= 999 ? n : 1;
}

export interface SanitizeResult {
  draft: ExtractedWaybillDraft;
  warnings: string[];
  uncertainFields: string[];
  hasSuspectPhone: boolean;
}

/**
 * Sanitizes, normalizes, and cross-validates extracted waybill fields using a
 * fill-and-flag policy: never silently discards short/long/company phones,
 * business names, duplicate self-send details, location-like names (when city
 * is already filled), short bus numbers, or prices without payment status.
 */
export function sanitizeExtractedDraft(
  raw: Record<string, unknown> | null | undefined,
  extraWarnings: string[] = [],
  companyContext?: WaybillCompanyContext
): SanitizeResult {
  const warnings = [...extraWarnings];
  const uncertain = new Set<string>();
  const src = raw && typeof raw === 'object' ? raw : {};
  let hasSuspectPhone = false;

  // Known company/letterhead hotlines (used strictly to flag for double-check, NEVER to erase)
  const knownHotlinePhones = new Set<string>();
  const addHotline = (p: unknown) => {
    const info = inspectNigerianPhone(p);
    if (info.normalized) knownHotlinePhones.add(info.normalized);
    if (info.rawDigits.length >= 7) knownHotlinePhones.add(info.rawDigits);
  };
  for (const p of companyContext?.companyPhones || []) addHotline(p);
  if (Array.isArray(src.detectedHeaderPhones)) {
    for (const p of src.detectedHeaderPhones) addHotline(p);
  }
  const detectedCompanyName = cleanTextField(src.detectedCompanyName, 100);

  let rawSenderName = cleanTextField(src.senderName, 100);
  let rawReceiverName = cleanTextField(src.receiverName, 100);
  let rawDriverName = cleanTextField(src.driverName, 100);
  let rawSenderPhone = typeof src.senderPhone === 'string' || typeof src.senderPhone === 'number' ? String(src.senderPhone) : '';
  let rawReceiverPhone = typeof src.receiverPhone === 'string' || typeof src.receiverPhone === 'number' ? String(src.receiverPhone) : '';
  let rawDriverPhone = typeof src.driverPhone === 'string' || typeof src.driverPhone === 'number' ? String(src.driverPhone) : '';
  let rawFromCity = cleanTextField(src.fromCity ?? src.originCity, 80);
  let rawToCity = cleanTextField(src.toCity ?? src.destinationCity, 80);

  // Rescue embedded phone inside name fields when phone field is blank
  if (rawSenderName && !rawSenderPhone.trim()) {
    const rescued = extractFirstInlinePhone(rawSenderName);
    if (rescued.phone) {
      rawSenderPhone = rescued.phone;
      rawSenderName = rescued.remainder;
    }
  }
  if (rawReceiverName && !rawReceiverPhone.trim()) {
    const rescued = extractFirstInlinePhone(rawReceiverName);
    if (rescued.phone) {
      rawReceiverPhone = rescued.phone;
      rawReceiverName = rescued.remainder;
    }
  }
  if (rawDriverName && !rawDriverPhone.trim()) {
    const rescued = extractFirstInlinePhone(rawDriverName);
    if (rescued.phone) {
      rawDriverPhone = rescued.phone;
      rawDriverName = rescued.remainder;
    }
  }

  // Move unambiguous location-like name into city ONLY when city is blank; otherwise keep and flag
  let senderLooksLikeLocation = false;
  const senderLabelStripped = stripLeadingLabels(rawSenderName, PERSON_LABEL_PREFIX_RE);
  if (senderLabelStripped && isUnambiguousLocationName(senderLabelStripped)) {
    if (!rawFromCity) {
      rawFromCity = senderLabelStripped;
      rawSenderName = '';
    } else {
      senderLooksLikeLocation = true;
    }
  }
  let receiverLooksLikeLocation = false;
  const receiverLabelStripped = stripLeadingLabels(rawReceiverName, PERSON_LABEL_PREFIX_RE);
  if (receiverLabelStripped && isUnambiguousLocationName(receiverLabelStripped)) {
    if (!rawToCity) {
      rawToCity = receiverLabelStripped;
      rawReceiverName = '';
    } else {
      receiverLooksLikeLocation = true;
    }
  }

  // Split combined route string ("Aba -> Lagos", "Aba to Lagos", "LAG-PHC", "Aba / Lagos")
  // Never split an already-known hyphenated location like "Ado-Ekiti" or "Maza-Maza".
  const isLocationPhrase = (seg: string): boolean => {
    const s = seg.trim();
    if (!s || s.length > 32) return false;
    if (isKnownNigerianLocation(s)) return true;
    if (s.includes(',')) {
      const parts = s.split(',').map((p) => p.trim()).filter(Boolean);
      return parts.length > 0 && parts.some((p) => isKnownNigerianLocation(p));
    }
    return false;
  };
  const splitRoute = (text: string): [string, string] | null => {
    const t = stripLeadingLabels(text, CITY_LABEL_PREFIX_RE).trim();
    if (!t || isKnownNigerianLocation(t)) return null;
    const patterns = [
      /^(.+?)\s*(?:->|→|=>|\bto\b)\s*(.+)$/i,
      /^(.+?)\s+-\s+(.+)$/,
      /^(.+?)\s*\/\s*(.+)$/,
      /^(.+?)\s*-\s*(.+)$/,
    ];
    for (const re of patterns) {
      const m = t.match(re);
      if (m && isLocationPhrase(m[1]) && isLocationPhrase(m[2])) {
        return [m[1].trim(), m[2].trim()];
      }
    }
    return null;
  };
  if (rawFromCity && !rawToCity) {
    const pair = splitRoute(rawFromCity);
    if (pair) {
      rawFromCity = pair[0];
      rawToCity = pair[1];
    }
  } else if (rawToCity && !rawFromCity) {
    const pair = splitRoute(rawToCity);
    if (pair) {
      rawFromCity = pair[0];
      rawToCity = pair[1];
    }
  }

  const processPhone = (rawVal: string, fieldKey: 'senderPhone' | 'receiverPhone' | 'driverPhone', label: string): string => {
    const trimmed = rawVal.trim();
    if (!trimmed) return '';

    const rawCandidates = extractPhoneCandidates(trimmed);
    const evaluated = rawCandidates.map((cand) => {
      const info = inspectNigerianPhone(cand);
      const kept = info.normalized || info.rawDigits || cand.trim();
      const isTollFree = /^(0700|0800)\d{6,8}$/.test(info.rawDigits);
      const isKnownHotline =
        (Boolean(info.normalized) && knownHotlinePhones.has(info.normalized)) ||
        (info.rawDigits.length >= 7 && knownHotlinePhones.has(info.rawDigits));
      const isHotline = isTollFree || isKnownHotline;
      const isValid = info.isValidMobile || info.isValidLandline;
      return { info, kept, isHotline, isValid };
    });

    // Prefer first valid non-hotline phone -> first valid phone -> first non-hotline suspect -> first entry
    const chosen =
      evaluated.find((c) => c.isValid && !c.isHotline) ||
      evaluated.find((c) => c.isValid) ||
      evaluated.find((c) => !c.isHotline && c.info.rawDigits.length >= 4) ||
      evaluated[0];

    if (!chosen) return '';

    // Surface any distinct valid alternate phone so nothing on a dual-phone line is lost
    const altValid = evaluated.find(
      (c) => c !== chosen && c.isValid && !c.isHotline && c.kept !== chosen.kept
    );

    const { info, kept, isHotline, isValid } = chosen;

    if (isHotline) {
      uncertain.add(fieldKey);
      warnings.push(`${label} matches a company/hotline number — double-check.`);
      return kept;
    }

    if (isValid) {
      if (altValid) {
        warnings.push(`${label} also listed ${altValid.kept} — using ${info.normalized}.`);
      }
      return info.normalized;
    }

    if (info.suspectReason === 'unusual_prefix' && info.normalized) {
      hasSuspectPhone = true;
      uncertain.add(fieldKey);
      warnings.push(`${label} (${info.normalized}) has an unusual Nigerian prefix — double-check.`);
      return info.normalized;
    }

    if (info.suspectReason === 'short' || info.suspectReason === 'long') {
      hasSuspectPhone = true;
      uncertain.add(fieldKey);
      warnings.push(`${label} has ${info.rawDigits.length} digits — double-check.`);
      return kept;
    }

    if (info.rawDigits.length >= 4) {
      hasSuspectPhone = true;
      uncertain.add(fieldKey);
      warnings.push(`${label} (${kept}) looks incomplete — double-check.`);
      return kept;
    }

    return '';
  };

  const senderName = cleanPersonName(rawSenderName, senderLooksLikeLocation);
  const receiverName = cleanPersonName(rawReceiverName, receiverLooksLikeLocation);
  const driverName = cleanPersonName(rawDriverName, false);

  if (senderLooksLikeLocation && senderName) {
    uncertain.add('senderName');
    warnings.push('Sender name looks like a location — double-check.');
  }
  if (receiverLooksLikeLocation && receiverName) {
    uncertain.add('receiverName');
    warnings.push('Receiver name looks like a location — double-check.');
  }

  const matchesCompany = (name: string) =>
    Boolean(name) &&
    (isLikelyCompanyName(name, companyContext?.companyName) ||
      (Boolean(detectedCompanyName) && isLikelyCompanyName(name, detectedCompanyName)));

  if (matchesCompany(senderName)) {
    uncertain.add('senderName');
    warnings.push('Sender name looks like a company/letterhead name — double-check.');
  }
  if (matchesCompany(receiverName)) {
    uncertain.add('receiverName');
    warnings.push('Receiver name looks like a company/letterhead name — double-check.');
  }
  if (matchesCompany(driverName)) {
    uncertain.add('driverName');
    warnings.push('Driver name looks like a company/letterhead name — double-check.');
  }

  const senderPhone = processPhone(rawSenderPhone, 'senderPhone', 'Sender phone');
  const receiverPhone = processPhone(rawReceiverPhone, 'receiverPhone', 'Receiver phone');
  const driverPhone = processPhone(rawDriverPhone, 'driverPhone', 'Driver phone');

  // Keep duplicate phones & names filled (supports self-sent parcels), flagged for review
  if (senderPhone && receiverPhone && senderPhone === receiverPhone) {
    uncertain.add('senderPhone');
    uncertain.add('receiverPhone');
    warnings.push('Same phone appeared for sender and receiver — double-check.');
  }
  if (driverPhone && (driverPhone === senderPhone || driverPhone === receiverPhone)) {
    uncertain.add('driverPhone');
    warnings.push('Driver phone matches sender or receiver — double-check.');
  }
  if (
    senderName &&
    receiverName &&
    senderName.toLowerCase() === receiverName.toLowerCase() &&
    (!senderPhone || !receiverPhone || senderPhone === receiverPhone)
  ) {
    uncertain.add('senderName');
    uncertain.add('receiverName');
    warnings.push('Same name appeared for sender and receiver — double-check.');
  }

  let description = cleanTextField(src.description, 260);
  if (/^(n\/a|na|none|nil|null|unknown|-+)$/i.test(description)) {
    description = '';
  } else {
    description = toSmartDescriptionCase(description);
  }

  let parcelCount = cleanParcelCount(src.parcelCount ?? src.quantity);
  if (parcelCount === 1 && description) {
    const inferred = inferQuantityFromDescription(description);
    if (inferred > 1) parcelCount = inferred;
  }

  const fromCity = cleanCityName(rawFromCity);
  const toCity = cleanCityName(rawToCity);
  if (fromCity && toCity && fromCity.toLowerCase() === toCity.toLowerCase()) {
    uncertain.add('fromCity');
    uncertain.add('toCity');
    warnings.push('Origin and destination are the same — double-check.');
  }

  const vehicleNumber = cleanVehicleNumber(src.vehicleNumber);
  if (vehicleNumber && vehicleNumber.length < 5) {
    uncertain.add('vehicleNumber');
  }

  const rawWaybillPriceText = src.waybillPrice ?? src.amount ?? src.price;
  const rawStorekeepingPriceText = src.storekeepingPrice;
  const waybillPrice = cleanPriceString(rawWaybillPriceText);
  let waybillPaymentStatus = cleanPaymentStatus(src.waybillPaymentStatus ?? src.paymentStatus);
  const storekeepingPrice = cleanPriceString(rawStorekeepingPriceText);
  let storekeepingPaymentStatus = cleanPaymentStatus(src.storekeepingPaymentStatus);

  const inferInlineStatus = (rawPrice: unknown): 'paid' | 'not_paid' | '' => {
    if (typeof rawPrice !== 'string') return '';
    return cleanPaymentStatus(rawPrice);
  };
  if (!waybillPaymentStatus && waybillPrice) {
    waybillPaymentStatus = inferInlineStatus(rawWaybillPriceText);
  }
  if (!storekeepingPaymentStatus && storekeepingPrice) {
    storekeepingPaymentStatus = inferInlineStatus(rawStorekeepingPriceText);
  }

  const checkPriceSanity = (price: string, fieldKey: 'waybillPrice' | 'storekeepingPrice', label: string) => {
    if (!price) return;
    const n = Number(price);
    if (!Number.isFinite(n)) return;
    if (n < 100) {
      uncertain.add(fieldKey);
      warnings.push(`${label} (₦${price}) looks unusually low — double-check.`);
    } else if (n > 2_000_000) {
      uncertain.add(fieldKey);
      warnings.push(`${label} (₦${n.toLocaleString()}) looks unusually high — double-check.`);
    }
  };
  checkPriceSanity(waybillPrice, 'waybillPrice', 'Waybill price');
  checkPriceSanity(storekeepingPrice, 'storekeepingPrice', 'Storekeeping price');

  if (waybillPrice && !waybillPaymentStatus) {
    uncertain.add('waybillPaymentStatus');
    warnings.push('Waybill price was read — select PAID or NOT PAID to save it.');
  }
  if (storekeepingPrice && !storekeepingPaymentStatus) {
    uncertain.add('storekeepingPaymentStatus');
    warnings.push('Storekeeping price was read — select PAID or NOT PAID to save it.');
  }

  const draft: ExtractedWaybillDraft = {
    senderName,
    senderPhone,
    receiverName,
    receiverPhone,
    fromCity,
    toCity,
    description,
    parcelCount,
    driverName,
    driverPhone,
    vehicleNumber,
    waybillPaymentStatus,
    waybillPrice,
    storekeepingPaymentStatus,
    storekeepingPrice,
  };

  // Preserve AI-flagged uncertainty only for fields that actually hold a value
  if (Array.isArray(src.uncertainFields)) {
    for (const f of src.uncertainFields) {
      if (typeof f !== 'string') continue;
      const key = f.trim() as keyof ExtractedWaybillDraft;
      if (!key || !WAYBILL_FIELD_LABELS[key]) continue;
      const val = draft[key];
      const hasValue = typeof val === 'number' ? val > 0 : typeof val === 'string' && val.trim().length > 0;
      if (hasValue) {
        uncertain.add(key);
      }
    }
  }

  return {
    draft,
    warnings: Array.from(new Set(warnings)).slice(0, 6),
    uncertainFields: Array.from(uncertain),
    hasSuspectPhone,
  };
}

function coerceSanitizedServerDraft(raw: unknown): ExtractedWaybillDraft {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const str = (v: unknown) => (typeof v === 'string' ? v : '');
  const status = (v: unknown): 'paid' | 'not_paid' | '' =>
    v === 'paid' || v === 'not_paid' ? v : '';
  const rawCount = typeof src.parcelCount === 'number' && Number.isFinite(src.parcelCount) ? Math.round(src.parcelCount) : 1;
  return {
    senderName: str(src.senderName),
    senderPhone: str(src.senderPhone),
    receiverName: str(src.receiverName),
    receiverPhone: str(src.receiverPhone),
    fromCity: str(src.fromCity),
    toCity: str(src.toCity),
    description: str(src.description),
    parcelCount: rawCount >= 1 && rawCount <= 999 ? rawCount : 1,
    driverName: str(src.driverName),
    driverPhone: str(src.driverPhone),
    vehicleNumber: str(src.vehicleNumber),
    waybillPaymentStatus: status(src.waybillPaymentStatus),
    waybillPrice: str(src.waybillPrice),
    storekeepingPaymentStatus: status(src.storekeepingPaymentStatus),
    storekeepingPrice: str(src.storekeepingPrice),
  };
}

// ==========================================
// CLIENT-SIDE DOCUMENT ENHANCEMENT PIPELINE
// ==========================================

export function validateGalleryWaybillFile(file: File | null | undefined): { valid: boolean; error?: string } {
  if (!file) return { valid: false, error: 'No image file was selected.' };
  if (file.size <= 0) return { valid: false, error: 'The selected image file is empty.' };
  if (file.size > MAX_RAW_WAYBILL_FILE_BYTES) {
    return { valid: false, error: 'Image is too large (maximum 25 MB). Please choose a smaller waybill photo.' };
  }
  const mime = (file.type || '').toLowerCase();
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  const validExt = ['jpg', 'jpeg', 'png', 'webp', 'heic', 'heif'].includes(ext);
  if (mime === 'image/svg+xml' || mime === 'image/gif' || ext === 'svg' || ext === 'gif') {
    return { valid: false, error: 'Please select a standard photograph (JPG, PNG, or WebP) of the waybill.' };
  }
  if (mime && !ALLOWED_WAYBILL_MIME_TYPES.has(mime) && !validExt) {
    return { valid: false, error: 'Unsupported file type. Please select a JPG, PNG, or WebP waybill photo from your gallery.' };
  }
  return { valid: true };
}

function getNetworkProfile(highResolution: boolean): {
  effectiveType: string;
  maxDim: number;
  quality: number;
  timeoutMs: number;
} {
  if (typeof navigator === 'undefined') {
    return { effectiveType: '4g', maxDim: highResolution ? 1280 : 1024, quality: highResolution ? 0.84 : 0.8, timeoutMs: highResolution ? 22_000 : 16_000 };
  }
  const conn = (navigator as unknown as { connection?: { effectiveType?: string; saveData?: boolean } }).connection;
  const effectiveType = conn?.effectiveType || '4g';
  const saveData = Boolean(conn?.saveData);

  if (effectiveType === 'slow-2g' || effectiveType === '2g' || saveData) {
    return { effectiveType, maxDim: highResolution ? 1024 : 896, quality: highResolution ? 0.76 : 0.72, timeoutMs: highResolution ? 34_000 : 28_000 };
  }
  if (effectiveType === '3g') {
    return { effectiveType, maxDim: highResolution ? 1152 : 960, quality: highResolution ? 0.8 : 0.76, timeoutMs: highResolution ? 28_000 : 22_000 };
  }
  // Keep balanced at 1024px (empirically ~2.8x faster than 1280px while staying sharp on WebP)
  return { effectiveType, maxDim: highResolution ? 1280 : 1024, quality: highResolution ? 0.84 : 0.8, timeoutMs: highResolution ? 22_000 : 16_000 };
}

let cachedWebpSupport: boolean | null = null;
function supportsWebpEncoding(): boolean {
  if (cachedWebpSupport !== null) return cachedWebpSupport;
  if (typeof document === 'undefined') return false;
  try {
    const c = document.createElement('canvas');
    c.width = 2;
    c.height = 2;
    cachedWebpSupport = c.toDataURL('image/webp').startsWith('data:image/webp');
  } catch {
    cachedWebpSupport = false;
  }
  return cachedWebpSupport;
}

/**
 * Finds a conservative crop rectangle around a paper waybill when photographed
 * against a dark desk/floor or uniform bright white screenshot margins. Never
 * crops when there is no clear uniform outer border, and keeps a 4% safety margin.
 */
export function detectConservativeBorderCrop(
  rgba: Uint8ClampedArray,
  w: number,
  h: number
): { x: number; y: number; cw: number; ch: number; cropped: boolean } {
  if (w < 80 || h < 80) return { x: 0, y: 0, cw: w, ch: h, cropped: false };

  const lumAt = (x: number, y: number) => {
    const i = (y * w + x) * 4;
    return 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2];
  };

  const inset = Math.min(4, Math.floor(Math.min(w, h) * 0.03));
  const corners = [
    lumAt(inset, inset),
    lumAt(w - 1 - inset, inset),
    lumAt(inset, h - 1 - inset),
    lumAt(w - 1 - inset, h - 1 - inset),
  ];
  const cornerAvg = (corners[0] + corners[1] + corners[2] + corners[3]) / 4;
  const cornerSpread = Math.max(...corners) - Math.min(...corners);

  const stepSample = Math.max(2, Math.floor(Math.min(w, h) / 40));
  let centerSum = 0;
  let centerCount = 0;
  const x0 = Math.floor(w * 0.3);
  const x1 = Math.floor(w * 0.7);
  const y0 = Math.floor(h * 0.3);
  const y1 = Math.floor(h * 0.7);
  for (let y = y0; y < y1; y += stepSample) {
    for (let x = x0; x < x1; x += stepSample) {
      centerSum += lumAt(x, y);
      centerCount++;
    }
  }
  const centerAvg = centerCount > 0 ? centerSum / centerCount : cornerAvg;

  const isDarkBorder =
    (cornerAvg <= 105 && cornerSpread <= 50 && centerAvg - cornerAvg >= 36) ||
    (cornerAvg <= 180 && cornerSpread <= 35 && centerAvg - cornerAvg >= 45);
  const isWhiteMargin = cornerAvg >= 238 && cornerSpread <= 12;

  if (!isDarkBorder && !isWhiteMargin) {
    return { x: 0, y: 0, cw: w, ch: h, cropped: false };
  }

  const threshold = isDarkBorder ? cornerAvg + (centerAvg - cornerAvg) * 0.42 : cornerAvg - 14;
  const stepX = Math.max(1, Math.floor(w / 120));
  const stepY = Math.max(1, Math.floor(h / 120));
  const minRatio = isDarkBorder ? 0.22 : 0.015;
  const minSavedMaxKept = isDarkBorder ? 0.88 : 0.82;

  const rowHasContent = (y: number) => {
    let hits = 0;
    let total = 0;
    for (let x = 0; x < w; x += stepX) {
      const lum = lumAt(x, y);
      if (isDarkBorder ? lum >= threshold : lum < threshold) hits++;
      total++;
    }
    return total > 0 && hits / total >= minRatio;
  };

  const colHasContent = (x: number) => {
    let hits = 0;
    let total = 0;
    for (let y = 0; y < h; y += stepY) {
      const lum = lumAt(x, y);
      if (isDarkBorder ? lum >= threshold : lum < threshold) hits++;
      total++;
    }
    return total > 0 && hits / total >= minRatio;
  };

  const scanStep = w > 400 ? 2 : 1;
  let top = 0;
  while (top < h * 0.35 && !rowHasContent(top)) top += scanStep;
  let bottom = h - 1;
  while (bottom > h * 0.65 && !rowHasContent(bottom)) bottom -= scanStep;
  let left = 0;
  while (left < w * 0.35 && !colHasContent(left)) left += scanStep;
  let right = w - 1;
  while (right > w * 0.65 && !colHasContent(right)) right -= scanStep;

  const padX = Math.round(w * 0.04);
  const padY = Math.round(h * 0.04);
  const cx = Math.max(0, left - padX);
  const cy = Math.max(0, top - padY);
  const cw = Math.min(w - cx, right - left + 1 + padX * 2);
  const ch = Math.min(h - cy, bottom - top + 1 + padY * 2);

  const keptRatio = (cw * ch) / (w * h);
  const minDim = Math.max(56, Math.round(Math.min(w, h) * 0.42));
  if (keptRatio > minSavedMaxKept || keptRatio < 0.38 || cw < minDim || ch < minDim) {
    return { x: 0, y: 0, cw: w, ch: h, cropped: false };
  }
  return { x: cx, y: cy, cw, ch, cropped: true };
}

/**
 * Estimates slight document tilt in [-10°, +10°] using horizontal-edge projection
 * variance with an adaptive gradient threshold so it works even on dim/blurred slips.
 * Returns clockwise correction angle in degrees (0 if upright or ambiguous).
 */
export function estimateSkewAngleDeg(
  rgba: Uint8ClampedArray,
  w: number,
  h: number,
  crop?: { x: number; y: number; cw: number; ch: number }
): number {
  const rx = crop ? Math.max(0, crop.x) : 0;
  const ry = crop ? Math.max(0, crop.y) : 0;
  const rw = crop ? Math.min(w - rx, crop.cw) : w;
  const rh = crop ? Math.min(h - ry, crop.ch) : h;
  if (rw < 60 || rh < 60) return 0;

  const marginX = Math.max(2, Math.round(rw * 0.12));
  const marginY = Math.max(2, Math.round(rh * 0.12));
  const xStart = rx + marginX;
  const xEnd = rx + rw - marginX;
  const yStart = ry + marginY;
  const yEnd = ry + rh - marginY;
  if (xEnd - xStart < 24 || yEnd - yStart < 24) return 0;

  const step = Math.max(1, Math.floor(Math.max(rw, rh) / 280));
  const lumAt = (x: number, y: number) => {
    const i = (y * w + x) * 4;
    return (77 * rgba[i] + 150 * rgba[i + 1] + 29 * rgba[i + 2]) >> 8;
  };

  let maxGy = 0;
  for (let y = yStart + 1; y < yEnd - 1; y += step) {
    for (let x = xStart + 1; x < xEnd - 1; x += step) {
      const gy = Math.abs(lumAt(x, y + 1) - lumAt(x, y - 1));
      if (gy > maxGy) maxGy = gy;
    }
  }
  if (maxGy < 8) return 0;

  const edgeThreshold = Math.max(8, Math.round(maxGy * 0.25));
  const cx = (xStart + xEnd) * 0.5;
  const cy = (yStart + yEnd) * 0.5;
  const ptsX: number[] = [];
  const ptsY: number[] = [];
  const ptsW: number[] = [];

  for (let y = yStart + 1; y < yEnd - 1; y += step) {
    for (let x = xStart + 1; x < xEnd - 1; x += step) {
      const gy = Math.abs(lumAt(x, y + 1) - lumAt(x, y - 1));
      if (gy < edgeThreshold) continue;
      const gx = Math.abs(lumAt(x + 1, y) - lumAt(x - 1, y));
      if (gy < gx * 0.85) continue;
      ptsX.push(x - cx);
      ptsY.push(y - cy);
      ptsW.push(gy);
    }
  }

  if (ptsX.length < 25) return 0;

  const diag = Math.ceil(Math.hypot(xEnd - xStart, yEnd - yStart));
  const binCount = Math.max(32, Math.ceil(diag / step) + 8);
  const halfBins = binCount >> 1;
  const invStep = 1 / step;
  const bins = new Float32Array(binCount);

  const scoreAngle = (deg: number): number => {
    bins.fill(0);
    const rad = (deg * Math.PI) / 180;
    const s = Math.sin(rad);
    const c = Math.cos(rad);
    for (let i = 0; i < ptsX.length; i++) {
      const proj = ptsX[i] * s + ptsY[i] * c;
      const b = Math.round(proj * invStep) + halfBins;
      if (b >= 0 && b < binCount) bins[b] += ptsW[i];
    }
    let energy = 0;
    for (let b = 0; b < binCount; b++) {
      const v = bins[b];
      if (v > 0) energy += v * v;
    }
    return energy;
  };

  const zeroScore = scoreAngle(0);
  if (zeroScore <= 0) return 0;

  let bestDeg = 0;
  let bestScore = zeroScore;

  for (let deg = -10; deg <= 10; deg += 2) {
    if (deg === 0) continue;
    const sc = scoreAngle(deg);
    if (sc > bestScore) {
      bestScore = sc;
      bestDeg = deg;
    }
  }

  const refineStart = Math.max(-10, bestDeg - 1.5);
  const refineEnd = Math.min(10, bestDeg + 1.5);
  for (let deg = refineStart; deg <= refineEnd + 1e-6; deg += 0.5) {
    const rounded = Math.round(deg * 2) / 2;
    const sc = scoreAngle(rounded);
    if (sc > bestScore) {
      bestScore = sc;
      bestDeg = rounded;
    }
  }

  if (Math.abs(bestDeg) >= 1.5 && bestScore >= zeroScore * 1.1) {
    return Math.round(bestDeg * 2) / 2;
  }
  return 0;
}

/**
 * Pure-JS pixel enhancement (works identically across all Android/iOS WebViews
 * and in Node tests):
 * 1. 3x3 block uneven-lighting check + 24x24 local background-max shadow flattening.
 * 2. Sampled luminance histogram -> detects dim / low-contrast / washed-out / tinted paper.
 * 3. Color-preserving percentile contrast stretch + mild shadow gamma lift.
 * 4. Mild luminance-only 3x3 unsharp mask when edges are slightly soft (with noise gate).
 */
export function enhanceImagePixels(
  data: Uint8ClampedArray,
  w: number,
  h: number
): { enhanced: boolean; shadowNormalized: boolean; qualityFlag: ImageQualityFlag; imageTips: string[] } {
  const imageTips: string[] = [];
  if (w < 40 || h < 40) return { enhanced: false, shadowNormalized: false, qualityFlag: 'ok', imageTips };

  const sampleStats = () => {
    const hist = new Uint32Array(256);
    const blockHists = new Uint16Array(9 * 32);
    const blockCounts = new Uint32Array(9);
    let sampleCount = 0;
    let rSum = 0;
    let gSum = 0;
    let bSum = 0;
    let lumSum = 0;
    let lapSum = 0;
    let lapSqSum = 0;
    let lapCount = 0;
    const stride = Math.max(2, Math.floor(Math.sqrt((w * h) / 45_000)));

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
        const bIdx = by * 3 + bx;
        blockHists[bIdx * 32 + (lum >> 3)]++;
        blockCounts[bIdx]++;
        rSum += r;
        gSum += g;
        bSum += b;
        lumSum += lum;
        sampleCount++;

        const iL = i - 4;
        const iR = i + 4;
        const iU = i - w * 4;
        const iD = i + w * 4;
        const lL = (77 * data[iL] + 150 * data[iL + 1] + 29 * data[iL + 2]) >> 8;
        const lR = (77 * data[iR] + 150 * data[iR + 1] + 29 * data[iR + 2]) >> 8;
        const lU = (77 * data[iU] + 150 * data[iU + 1] + 29 * data[iU + 2]) >> 8;
        const lD = (77 * data[iD] + 150 * data[iD + 1] + 29 * data[iD + 2]) >> 8;
        const lap = 4 * lum - lL - lR - lU - lD;
        lapSum += lap;
        lapSqSum += lap * lap;
        lapCount++;
      }
    }

    let minBlockBg = 255;
    let maxBlockBg = 0;
    for (let b = 0; b < 9; b++) {
      const cnt = blockCounts[b];
      if (cnt === 0) continue;
      const target = cnt * 0.9;
      let acc = 0;
      let bg = 252;
      for (let bin = 0; bin < 32; bin++) {
        acc += blockHists[b * 32 + bin];
        if (acc >= target) {
          bg = bin * 8 + 4;
          break;
        }
      }
      if (bg < minBlockBg) minBlockBg = bg;
      if (bg > maxBlockBg) maxBlockBg = bg;
    }

    return { hist, sampleCount, rSum, gSum, bSum, lumSum, lapSum, lapSqSum, lapCount, minBlockBg, maxBlockBg };
  };

  let stats = sampleStats();
  if (stats.sampleCount === 0) return { enhanced: false, shadowNormalized: false, qualityFlag: 'ok', imageTips };

  let enhanced = false;
  let shadowNormalized = false;

  if (
    w >= 96 &&
    h >= 96 &&
    stats.maxBlockBg - stats.minBlockBg > 40 &&
    stats.maxBlockBg >= 110 &&
    stats.minBlockBg >= 20
  ) {
    const G = 24;
    const grid = new Float32Array(G * G);
    const cellW = w / G;
    const cellH = h / G;
    const subStep = Math.max(1, Math.floor(Math.min(cellW, cellH) / 6));

    for (let gy = 0; gy < G; gy++) {
      const y0 = Math.floor(gy * cellH);
      const y1 = Math.min(h, Math.ceil((gy + 1) * cellH));
      for (let gx = 0; gx < G; gx++) {
        const x0 = Math.floor(gx * cellW);
        const x1 = Math.min(w, Math.ceil((gx + 1) * cellW));
        let maxLum = 0;
        for (let y = y0; y < y1; y += subStep) {
          for (let x = x0; x < x1; x += subStep) {
            const idx = (y * w + x) << 2;
            const lum = (77 * data[idx] + 150 * data[idx + 1] + 29 * data[idx + 2]) >> 8;
            if (lum > maxLum) maxLum = lum;
          }
        }
        grid[gy * G + gx] = maxLum;
      }
    }

    const smooth = new Float32Array(G * G);
    for (let gy = 0; gy < G; gy++) {
      for (let gx = 0; gx < G; gx++) {
        let sum = 0;
        let cnt = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const ny = gy + dy;
          if (ny < 0 || ny >= G) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const nx = gx + dx;
            if (nx < 0 || nx >= G) continue;
            sum += grid[ny * G + nx];
            cnt++;
          }
        }
        smooth[gy * G + gx] = sum / cnt;
      }
    }

    const targetBg = Math.min(242, Math.max(200, stats.maxBlockBg));
    const blend = 0.62;
    const invW = (G - 1) / Math.max(1, w - 1);
    const invH = (G - 1) / Math.max(1, h - 1);

    for (let y = 0; y < h; y++) {
      const fy = y * invH;
      const y0 = Math.min(G - 2, Math.floor(fy));
      const ty = fy - y0;
      const row0 = y0 * G;
      const row1 = row0 + G;
      const pxRow = y * w;
      for (let x = 0; x < w; x++) {
        const fx = x * invW;
        const x0 = Math.min(G - 2, Math.floor(fx));
        const tx = fx - x0;
        const top = smooth[row0 + x0] * (1 - tx) + smooth[row0 + x0 + 1] * tx;
        const bot = smooth[row1 + x0] * (1 - tx) + smooth[row1 + x0 + 1] * tx;
        const localBg = Math.max(24, top * (1 - ty) + bot * ty);
        const gain = Math.min(2.15, Math.max(0.75, 1 + (targetBg / localBg - 1) * blend));
        const di = (pxRow + x) << 2;
        data[di] = Math.min(255, data[di] * gain);
        data[di + 1] = Math.min(255, data[di + 1] * gain);
        data[di + 2] = Math.min(255, data[di + 2] * gain);
      }
    }

    shadowNormalized = true;
    enhanced = true;
    stats = sampleStats();
  }

  const { hist, sampleCount, rSum, gSum, bSum, lumSum, lapSum, lapSqSum, lapCount } = stats;
  const percentile = (p: number) => {
    const target = sampleCount * p;
    let acc = 0;
    for (let v = 0; v < 256; v++) {
      acc += hist[v];
      if (acc >= target) return v;
    }
    return 255;
  };

  const p2 = percentile(0.02);
  const p50 = percentile(0.5);
  const p92 = percentile(0.92);
  const p98 = percentile(0.98);
  const span = p98 - p2;
  const meanLum = lumSum / sampleCount;

  const lapMean = lapCount > 0 ? lapSum / lapCount : 0;
  const lapVar = lapCount > 0 ? lapSqSum / lapCount - lapMean * lapMean : 999;

  const isDim = p92 < 175 || meanLum < 105;
  const isLowContrast = span > 18 && span < 165;
  const isWashedOut = p2 > 48 && span < 195;
  const isSoft = lapVar < 210 && span > 20;
  const isVeryBlurry = lapVar < 65 && span > 20;

  let qualityFlag: ImageQualityFlag = 'ok';
  if (isVeryBlurry) {
    qualityFlag = 'soft';
    imageTips.push('This photo appears blurry — double-check phone numbers and amounts.');
  } else if (isDim && meanLum < 75) {
    qualityFlag = 'dim';
    imageTips.push('This photo was quite dark and was brightened automatically — verify faint handwriting.');
  } else if (isLowContrast && span < 95) {
    qualityFlag = 'low_contrast';
    imageTips.push('Low-contrast waybill detected (e.g. faded carbon copy) — contrast was boosted automatically.');
  } else if (isSoft) {
    qualityFlag = 'soft';
  } else if (isDim) {
    qualityFlag = 'dim';
  }

  const avgR = rSum / sampleCount;
  const avgG = gSum / sampleCount;
  const avgB = bSum / sampleCount;
  const avgGray = (avgR + avgG + avgB) / 3;
  const maxTintDiff = Math.max(Math.abs(avgR - avgGray), Math.abs(avgG - avgGray), Math.abs(avgB - avgGray));
  const applyTintBalance = maxTintDiff > 16 && avgGray > 70;
  const rGain = applyTintBalance ? 1 + (Math.min(1.28, Math.max(0.78, avgGray / Math.max(1, avgR))) - 1) * 0.42 : 1;
  const gGain = applyTintBalance ? 1 + (Math.min(1.28, Math.max(0.78, avgGray / Math.max(1, avgG))) - 1) * 0.42 : 1;
  const bGain = applyTintBalance ? 1 + (Math.min(1.28, Math.max(0.78, avgGray / Math.max(1, avgB))) - 1) * 0.42 : 1;

  const needsToneStretch = (isDim || isLowContrast || isWashedOut) && span >= 14;

  if (needsToneStretch || applyTintBalance) {
    const low = Math.max(0, p2 - 4);
    const high = Math.min(255, p98 + 4);
    const invSpan = 255 / Math.max(16, high - low);
    const gamma = isDim && p50 < 120 ? 0.82 : isDim ? 0.9 : 1.0;

    const lut = new Uint8Array(256);
    for (let v = 0; v < 256; v++) {
      let mapped = needsToneStretch ? (v - low) * invSpan : v;
      mapped = Math.max(0, Math.min(255, mapped));
      if (gamma !== 1.0) {
        mapped = Math.pow(mapped / 255, gamma) * 255;
      }
      if (needsToneStretch) {
        const t = mapped / 255;
        mapped = (t + 0.08 * Math.sin(Math.PI * (2 * t - 1)) * 0.5) * 255;
      }
      lut[v] = Math.max(0, Math.min(255, Math.round(mapped)));
    }

    for (let i = 0; i < data.length; i += 4) {
      const r = data[i] * rGain;
      const g = data[i + 1] * gGain;
      const b = data[i + 2] * bGain;
      const lum = Math.min(255, (77 * r + 150 * g + 29 * b) >> 8);
      if (lum > 1) {
        const safeRatio = Math.min(2.8, lut[lum] / lum);
        data[i] = Math.max(0, Math.min(255, r * safeRatio));
        data[i + 1] = Math.max(0, Math.min(255, g * safeRatio));
        data[i + 2] = Math.max(0, Math.min(255, b * safeRatio));
      } else {
        data[i] = lut[0];
        data[i + 1] = lut[0];
        data[i + 2] = lut[0];
      }
    }
    enhanced = true;
  }

  const shouldSharpen = (isSoft || isLowContrast) && w * h <= 2_600_000;
  if (shouldSharpen) {
    const lumBuf = new Uint8Array(w * h);
    for (let p = 0, i = 0; p < lumBuf.length; p++, i += 4) {
      lumBuf[p] = (77 * data[i] + 150 * data[i + 1] + 29 * data[i + 2]) >> 8;
    }
    const amount = isVeryBlurry ? 0.65 : isSoft ? 0.5 : 0.35;
    const threshold = 5;
    for (let y = 1; y < h - 1; y++) {
      const row = y * w;
      for (let x = 1; x < w - 1; x++) {
        const idx = row + x;
        const center = lumBuf[idx];
        const blur =
          (lumBuf[idx - w - 1] + (lumBuf[idx - w] << 1) + lumBuf[idx - w + 1] +
            (lumBuf[idx - 1] << 1) + (center << 2) + (lumBuf[idx + 1] << 1) +
            lumBuf[idx + w - 1] + (lumBuf[idx + w] << 1) + lumBuf[idx + w + 1]) >> 4;
        const diff = center - blur;
        if (diff >= threshold || diff <= -threshold) {
          const delta = diff * amount;
          const di = idx << 2;
          data[di] = Math.max(0, Math.min(255, data[di] + delta));
          data[di + 1] = Math.max(0, Math.min(255, data[di + 1] + delta));
          data[di + 2] = Math.max(0, Math.min(255, data[di + 2] + delta));
        }
      }
    }
    enhanced = true;
  }

  return { enhanced, shadowNormalized, qualityFlag, imageTips };
}

function enhanceWaybillCanvasPixels(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number
): { enhanced: boolean; shadowNormalized: boolean; qualityFlag: ImageQualityFlag; imageTips: string[] } {
  if (w < 40 || h < 40) return { enhanced: false, shadowNormalized: false, qualityFlag: 'ok', imageTips: [] };
  const imgData = ctx.getImageData(0, 0, w, h);
  const res = enhanceImagePixels(imgData.data, w, h);
  if (res.enhanced) {
    ctx.putImageData(imgData, 0, 0);
  }
  return res;
}

async function computeSha256Hex(buffer: ArrayBuffer): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    try {
      const digest = await crypto.subtle.digest('SHA-256', buffer);
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    } catch {
      // Fallback hash below
    }
  }
  const bytes = new Uint8Array(buffer);
  let h1 = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i += Math.max(1, Math.floor(bytes.length / 4096))) {
    h1 ^= bytes[i];
    h1 = Math.imul(h1, 0x01000193);
  }
  return `fb_${bytes.length}_${(h1 >>> 0).toString(16).padStart(8, '0')}`;
}

export interface PreparedGalleryWaybill {
  blob: Blob;
  mimeType: string;
  sha256: string;
  originalBytes: number;
  preparedBytes: number;
  width: number;
  height: number;
  effectiveType: string;
  timeoutMs: number;
  enhanced: boolean;
  shadowNormalized: boolean;
  cropped: boolean;
  deskewDegrees: number;
  qualityFlag: ImageQualityFlag;
  imageTips: string[];
}

export interface PrepareImageOptions {
  extraRotationCW?: 0 | 90 | 180 | 270;
  highResolution?: boolean;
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

export async function prepareGalleryWaybillImage(
  file: File,
  opts: PrepareImageOptions = {}
): Promise<PreparedGalleryWaybill> {
  const highResolution = Boolean(opts.highResolution);
  const rotation = opts.extraRotationCW ?? 0;
  const profile = getNetworkProfile(highResolution);

  let blob: Blob = file;
  let mimeType = (file.type || 'image/jpeg').toLowerCase();
  if (mimeType === 'image/jpg') mimeType = 'image/jpeg';
  let width = 0;
  let height = 0;
  let enhanced = false;
  let shadowNormalized = false;
  let cropped = false;
  let deskewDegrees = 0;
  let qualityFlag: ImageQualityFlag = 'ok';
  let imageTips: string[] = [];

  if (typeof document !== 'undefined') {
    let source: CanvasImageSource | null = null;
    let srcW = 0;
    let srcH = 0;
    let bitmap: ImageBitmap | null = null;
    let objectUrl: string | null = null;
    let proxyCanvas: HTMLCanvasElement | null = null;
    let outCanvas: HTMLCanvasElement | null = null;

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
          el.onerror = () => reject(new Error('Unable to decode selected image.'));
          el.src = objectUrl!;
        });
        source = img;
        srcW = img.naturalWidth || img.width;
        srcH = img.naturalHeight || img.height;
      }

      if (source && srcW > 0 && srcH > 0) {
        const swapAxes = rotation === 90 || rotation === 270;
        const fullRotW = swapAxes ? srcH : srcW;
        const fullRotH = swapAxes ? srcW : srcH;

        // Single tiny 280px proxy canvas (<250 KB) for border crop + skew detection
        const proxyMax = 280;
        const proxyScale = Math.max(fullRotW, fullRotH) > proxyMax ? proxyMax / Math.max(fullRotW, fullRotH) : 1;
        const proxyW = Math.max(1, Math.round(fullRotW * proxyScale));
        const proxyH = Math.max(1, Math.round(fullRotH * proxyScale));

        let crop = { x: 0, y: 0, cw: proxyW, ch: proxyH, cropped: false };
        proxyCanvas = document.createElement('canvas');
        proxyCanvas.width = proxyW;
        proxyCanvas.height = proxyH;
        const pCtx = proxyCanvas.getContext('2d', { alpha: false, willReadFrequently: true });
        if (pCtx) {
          pCtx.fillStyle = '#FFFFFF';
          pCtx.fillRect(0, 0, proxyW, proxyH);
          pCtx.imageSmoothingEnabled = true;
          pCtx.imageSmoothingQuality = 'medium';
          const pDrawW = Math.max(1, srcW * proxyScale);
          const pDrawH = Math.max(1, srcH * proxyScale);
          pCtx.save();
          pCtx.translate(proxyW / 2, proxyH / 2);
          if (rotation !== 0) pCtx.rotate((rotation * Math.PI) / 180);
          pCtx.drawImage(source, -pDrawW / 2, -pDrawH / 2, pDrawW, pDrawH);
          pCtx.restore();

          const proxyPixels = pCtx.getImageData(0, 0, proxyW, proxyH);
          crop = detectConservativeBorderCrop(proxyPixels.data, proxyW, proxyH);
          cropped = crop.cropped;
          deskewDegrees = estimateSkewAngleDeg(proxyPixels.data, proxyW, proxyH, crop);
        }
        proxyCanvas.width = 0;
        proxyCanvas.height = 0;
        proxyCanvas = null;

        // Map cropped rectangle back into full rotated source dimensions
        const fullCropW = (crop.cw / proxyW) * fullRotW;
        const fullCropH = (crop.ch / proxyH) * fullRotH;
        const cxRot = ((crop.x + crop.cw * 0.5) / proxyW) * fullRotW;
        const cyRot = ((crop.y + crop.ch * 0.5) / proxyH) * fullRotH;

        const deskewRad = (deskewDegrees * Math.PI) / 180;
        const absCos = Math.abs(Math.cos(deskewRad));
        const absSin = Math.abs(Math.sin(deskewRad));
        const boundW = deskewDegrees !== 0 ? fullCropW * absCos + fullCropH * absSin : fullCropW;
        const boundH = deskewDegrees !== 0 ? fullCropW * absSin + fullCropH * absCos : fullCropH;

        const longest = Math.max(boundW, boundH);
        const finalScale = longest > profile.maxDim ? profile.maxDim / longest : 1;
        const outW = Math.max(1, Math.round(boundW * finalScale));
        const outH = Math.max(1, Math.round(boundH * finalScale));

        // Fuse crop + extraRotationCW + deskew + scale into a SINGLE drawImage call
        outCanvas = document.createElement('canvas');
        outCanvas.width = outW;
        outCanvas.height = outH;
        const outCtx = outCanvas.getContext('2d', { alpha: false, willReadFrequently: true });
        if (outCtx) {
          outCtx.fillStyle = '#FFFFFF';
          outCtx.fillRect(0, 0, outW, outH);
          outCtx.imageSmoothingEnabled = true;
          outCtx.imageSmoothingQuality = 'high';

          outCtx.save();
          outCtx.translate(outW / 2, outH / 2);
          if (deskewRad !== 0) outCtx.rotate(deskewRad);
          outCtx.scale(finalScale, finalScale);
          outCtx.translate(fullRotW / 2 - cxRot, fullRotH / 2 - cyRot);
          if (rotation !== 0) outCtx.rotate((rotation * Math.PI) / 180);
          outCtx.drawImage(source, -srcW / 2, -srcH / 2, srcW, srcH);
          outCtx.restore();

          const enh = enhanceWaybillCanvasPixels(outCtx, outW, outH);
          enhanced = enh.enhanced;
          shadowNormalized = enh.shadowNormalized;
          qualityFlag = enh.qualityFlag;
          imageTips = enh.imageTips;
          width = outW;
          height = outH;

          const tryWebp = supportsWebpEncoding();
          const webpBlob = tryWebp ? await canvasToBlob(outCanvas, 'image/webp', profile.quality) : null;
          if (webpBlob && webpBlob.type === 'image/webp' && webpBlob.size > 0) {
            blob = webpBlob;
            mimeType = 'image/webp';
          } else {
            const jpegBlob = await canvasToBlob(outCanvas, 'image/jpeg', profile.quality);
            if (jpegBlob && jpegBlob.size > 0) {
              blob = jpegBlob;
              mimeType = 'image/jpeg';
            }
          }
        }
      }
    } catch {
      if (!ALLOWED_WAYBILL_MIME_TYPES.has(mimeType)) {
        mimeType = 'image/jpeg';
      }
    } finally {
      if (proxyCanvas) {
        proxyCanvas.width = 0;
        proxyCanvas.height = 0;
      }
      if (outCanvas) {
        outCanvas.width = 0;
        outCanvas.height = 0;
      }
      if (bitmap) {
        try {
          bitmap.close();
        } catch {
          // ignore
        }
      }
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
    }
  }

  const buffer = await blob.arrayBuffer();
  const sha256 = await computeSha256Hex(buffer);

  return {
    blob,
    mimeType,
    sha256,
    originalBytes: file.size,
    preparedBytes: blob.size,
    width,
    height,
    effectiveType: profile.effectiveType,
    timeoutMs: profile.timeoutMs,
    enhanced,
    shadowNormalized,
    cropped,
    deskewDegrees,
    qualityFlag,
    imageTips,
  };
}

// ==========================================
// DEDUPLICATION CACHE (MEMORY + SESSION)
// ==========================================

function readCachedExtraction(cacheKey: string): WaybillIntakeResult | null {
  const inMem = memoryExtractCache.get(cacheKey);
  if (inMem) return inMem;
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(SESSION_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, WaybillIntakeResult>;
    if (parsed && parsed[cacheKey]) {
      memoryExtractCache.set(cacheKey, parsed[cacheKey]);
      return parsed[cacheKey];
    }
  } catch {
    // ignore
  }
  return null;
}

function writeCachedExtraction(keys: string[], value: WaybillIntakeResult): void {
  for (const key of keys) {
    if (!key) continue;
    if (memoryExtractCache.size >= MAX_MEMORY_CACHE_ENTRIES) {
      const oldest = memoryExtractCache.keys().next().value;
      if (oldest) memoryExtractCache.delete(oldest);
    }
    memoryExtractCache.set(key, value);
  }
  if (typeof window === 'undefined') return;
  try {
    const raw = window.sessionStorage.getItem(SESSION_CACHE_KEY);
    const parsed: Record<string, WaybillIntakeResult> = raw ? JSON.parse(raw) : {};
    for (const key of keys) {
      if (key) parsed[key] = value;
    }
    const allKeys = Object.keys(parsed);
    if (allKeys.length > MAX_SESSION_CACHE_ENTRIES) {
      for (const drop of allKeys.slice(0, allKeys.length - MAX_SESSION_CACHE_ENTRIES)) {
        delete parsed[drop];
      }
    }
    for (const oldKey of LEGACY_SESSION_CACHE_KEYS) {
      window.sessionStorage.removeItem(oldKey);
    }
    window.sessionStorage.setItem(SESSION_CACHE_KEY, JSON.stringify(parsed));
  } catch {
    // ignore storage quota errors
  }
}

function delay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = window.setTimeout(resolve, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function postBinaryWithProgress(params: {
  url: string;
  blob: Blob;
  headers: Record<string, string>;
  timeoutMs: number;
  signal: AbortSignal;
  onUploadProgress?: (fraction: number) => void;
  onUploadComplete?: () => void;
}): Promise<{ status: number; body: any }> {
  const { url, blob, headers, timeoutMs, signal, onUploadProgress, onUploadComplete } = params;

  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException('Scan cancelled', 'AbortError'));
      return;
    }

    const xhr = new XMLHttpRequest();
    let settled = false;

    const cleanup = () => {
      signal.removeEventListener('abort', onAbort);
    };
    const onAbort = () => {
      if (settled) return;
      settled = true;
      xhr.abort();
      cleanup();
      reject(new DOMException('Scan cancelled', 'AbortError'));
    };
    signal.addEventListener('abort', onAbort, { once: true });

    xhr.open('POST', apiUrl(url), true);
    xhr.timeout = timeoutMs;
    xhr.responseType = 'text';
    for (const [k, v] of Object.entries(headers)) {
      xhr.setRequestHeader(k, v);
    }

    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable && ev.total > 0) {
        onUploadProgress?.(Math.min(1, ev.loaded / ev.total));
      }
    };
    xhr.upload.onload = () => {
      onUploadProgress?.(1);
      onUploadComplete?.();
    };

    xhr.onload = () => {
      if (settled) return;
      settled = true;
      cleanup();
      let parsed: any = {};
      try {
        parsed = xhr.responseText ? JSON.parse(xhr.responseText) : {};
      } catch {
        parsed = {};
      }
      resolve({ status: xhr.status, body: parsed });
    };

    xhr.ontimeout = () => {
      if (settled) return;
      settled = true;
      cleanup();
      const err = new Error('REQUEST_TIMEOUT');
      err.name = 'TimeoutError';
      reject(err);
    };

    xhr.onerror = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new TypeError('Failed to fetch'));
    };

    xhr.send(blob);
  });
}

function scoreClientResult(r: WaybillIntakeResult): number {
  const d = r.extracted;
  let score = r.populatedCount * 10 - r.uncertainFields.length * 4;
  const scorePhone = (p: string) => {
    if (!p) return 0;
    const info = inspectNigerianPhone(p);
    return info.isValidMobile || info.isValidLandline ? 12 : 3;
  };
  score += scorePhone(d.senderPhone);
  score += scorePhone(d.receiverPhone);
  if (d.toCity) score += 5;
  if (d.fromCity) score += 4;
  if (d.fromCity && d.toCity && d.fromCity.toLowerCase() === d.toCity.toLowerCase()) score -= 10;
  if (r.confidence === 'high') score += 10;
  else if (r.confidence === 'medium') score += 4;
  if (r.deepVerified) score += 5;
  return score;
}

export interface SubmitWaybillOptions {
  file: File;
  userId: string;
  companyId: string;
  signal: AbortSignal;
  onStageChange?: (stage: IntakeProgressStage, detail?: string, progressPct?: number) => void;
  bypassCache?: boolean;
  accuracyMode?: 'balanced' | 'deep';
}

function awaitWithAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(new DOMException('Scan cancelled', 'AbortError'));
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new DOMException('Scan cancelled', 'AbortError'));
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (val) => {
        signal.removeEventListener('abort', onAbort);
        resolve(val);
      },
      (err) => {
        signal.removeEventListener('abort', onAbort);
        reject(err);
      }
    );
  });
}

export async function submitWaybillForExtraction(
  options: SubmitWaybillOptions
): Promise<WaybillIntakeResult> {
  const {
    file,
    userId,
    companyId,
    signal,
    onStageChange,
    bypassCache = false,
    accuracyMode = 'balanced',
  } = options;
  const startedAt = performance.now();
  const isDeep = accuracyMode === 'deep';

  // Online-only: fail immediately before cache lookup, canvas decode, or upload
  if (isDeviceOffline()) {
    throw createWaybillOfflineError();
  }

  // Instant (<5ms) metadata cache check BEFORE decoding canvas or hashing
  const fastFileKey = `${companyId}:f:${accuracyMode}:${file.name}:${file.size}:${file.lastModified}`;
  if (!bypassCache && file.size > 0 && file.lastModified > 0) {
    const quickHit = readCachedExtraction(fastFileKey);
    if (quickHit) {
      onStageChange?.('done', undefined, 100);
      return {
        ...quickHit,
        mode: 'cached',
        cached: true,
        elapsedMs: Math.round(performance.now() - startedAt),
      };
    }

    const inFlightByFile = inFlightClientScans.get(fastFileKey);
    if (inFlightByFile) {
      onStageChange?.('extracting', 'Joining active scan…', 55);
      const shared = await awaitWithAbort(inFlightByFile, signal);
      onStageChange?.('done', undefined, 100);
      return {
        ...shared,
        mode: 'cached',
        cached: true,
        elapsedMs: Math.round(performance.now() - startedAt),
      };
    }
  }

  onStageChange?.('preparing', isDeep ? 'Preparing high-clarity scan…' : 'Enhancing waybill image…', 8);
  const prepared = await prepareGalleryWaybillImage(file, { highResolution: isDeep });
  if (signal.aborted) {
    throw new DOMException('Scan cancelled', 'AbortError');
  }
  if (isDeviceOffline()) {
    throw createWaybillOfflineError();
  }

  const hashCacheKey = `${companyId}:h:${accuracyMode}:${prepared.sha256}`;
  if (!bypassCache) {
    const cached = readCachedExtraction(hashCacheKey);
    if (cached) {
      writeCachedExtraction([fastFileKey], cached);
      onStageChange?.('done', undefined, 100);
      return {
        ...cached,
        mode: 'cached',
        cached: true,
        elapsedMs: Math.round(performance.now() - startedAt),
      };
    }

    const inFlightByHash = inFlightClientScans.get(hashCacheKey);
    if (inFlightByHash) {
      onStageChange?.('extracting', 'Joining active scan…', 60);
      const shared = await awaitWithAbort(inFlightByHash, signal);
      onStageChange?.('done', undefined, 100);
      return {
        ...shared,
        mode: 'cached',
        cached: true,
        elapsedMs: Math.round(performance.now() - startedAt),
      };
    }
  }

  const runServerUpload = async (
    img: PreparedGalleryWaybill,
    passLabel: 'initial' | 'rotated',
    requestMode: 'balanced' | 'deep'
  ): Promise<WaybillIntakeResult> => {
    const maxAttempts = passLabel === 'initial' ? 2 : 1;
    let lastError: Error | null = null;
    const kb = Math.max(1, Math.round(img.preparedBytes / 1024));

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      if (signal.aborted) throw new DOMException('Scan cancelled', 'AbortError');
      if (isDeviceOffline()) throw createWaybillOfflineError();

      if (attempt === 1) {
        if (passLabel === 'rotated') {
          onStageChange?.('rotating', 'Straightening rotated waybill for accuracy…', 68);
        } else {
          onStageChange?.('uploading', `Uploading ${kb} KB image…`, 18);
        }
      } else {
        onStageChange?.('retrying', 'Connection hiccup — retrying scan…', 25);
        await delay(450, signal);
        if (isDeviceOffline()) throw createWaybillOfflineError();
      }

      try {
        const { status, body: payload } = await postBinaryWithProgress({
          url: '/api/waybill-intake/extract',
          blob: img.blob,
          headers: {
            'Content-Type': img.mimeType,
            'x-user-id': userId,
            'x-company-id': companyId,
            'x-waybill-sha256': img.sha256,
            'x-waybill-network': img.effectiveType,
            'x-waybill-quality': img.qualityFlag,
            'x-waybill-accuracy': requestMode,
            'x-waybill-pass': passLabel,
          },
          timeoutMs: img.timeoutMs,
          signal,
          onUploadProgress: (frac) => {
            if (passLabel === 'initial') {
              const pct = Math.round(18 + frac * 34);
              const pctText = Math.round(frac * 100);
              if (pctText < 100) {
                onStageChange?.('uploading', `Uploading ${kb} KB · ${pctText}%`, pct);
              }
            }
          },
          onUploadComplete: () => {
            if (passLabel === 'rotated') {
              onStageChange?.('rotating', 'Re-reading straightened waybill…', 82);
            } else {
              onStageChange?.(
                'extracting',
                requestMode === 'deep' ? 'Deep-reading waybill details…' : 'Reading waybill details…',
                62
              );
            }
          },
        });

        if (status >= 200 && status < 300 && payload && payload.success === true) {
          let draft: ExtractedWaybillDraft;
          let warnings: string[];
          let mergedUncertain: string[];

          if (payload.sanitized === true) {
            draft = coerceSanitizedServerDraft(payload.extracted);
            warnings = Array.isArray(payload.warnings)
              ? payload.warnings.filter((w: unknown): w is string => typeof w === 'string')
              : [];
            mergedUncertain = Array.isArray(payload.uncertainFields)
              ? Array.from(new Set(payload.uncertainFields.map(String)))
              : [];
          } else {
            const sanitized = sanitizeExtractedDraft(
              payload.extracted,
              Array.isArray(payload.warnings) ? payload.warnings : []
            );
            draft = sanitized.draft;
            warnings = sanitized.warnings;
            mergedUncertain = Array.from(
              new Set([
                ...sanitized.uncertainFields,
                ...(Array.isArray(payload.uncertainFields) ? payload.uncertainFields.map(String) : []),
              ])
            );
          }

          const rot = payload.suggestedRotationCW;
          return {
            success: true,
            mode: (payload.mode as ExtractionMode) || 'ai_fast',
            confidence:
              payload.confidence === 'high' || payload.confidence === 'medium' || payload.confidence === 'low'
                ? payload.confidence
                : 'medium',
            aiAvailable: payload.aiAvailable !== false,
            aiError: typeof payload.aiError === 'string' ? payload.aiError : undefined,
            deepVerified: Boolean(payload.deepVerified),
            ocrAssisted: Boolean(payload.ocrAssisted),
            autoEnhanced: img.enhanced,
            autoCropped: img.cropped,
            shadowNormalized: img.shadowNormalized,
            autoDeskewedDegrees: img.deskewDegrees || undefined,
            suggestedRotationCW: rot === 90 || rot === 180 || rot === 270 ? rot : undefined,
            extracted: draft,
            populatedCount: countPopulatedDraftFields(draft),
            uncertainFields: mergedUncertain,
            warnings,
            imageTips: img.imageTips,
            elapsedMs: Math.round(performance.now() - startedAt),
            serverOcrConfidence: typeof payload.serverOcrConfidence === 'number' ? payload.serverOcrConfidence : undefined,
            cached: Boolean(payload.cached),
          };
        }

        const serverMsg =
          typeof payload?.error === 'string' && payload.error.trim()
            ? payload.error.trim()
            : `Waybill extraction failed (HTTP ${status}).`;
        // Only retry an early transient 502 (never retry 4xx/429/503/504 or after >6.5s)
        const elapsedSoFar = performance.now() - startedAt;
        const canQuickRetry = status === 502 && attempt < maxAttempts && elapsedSoFar < 6_500;
        lastError = new Error(serverMsg);
        if (canQuickRetry) continue;
        throw lastError;
      } catch (err: any) {
        if (signal.aborted || err?.name === 'AbortError') {
          throw new DOMException('Scan cancelled', 'AbortError');
        }
        if (isWaybillOfflineError(err) || isDeviceOffline()) {
          throw createWaybillOfflineError();
        }
        if (err?.name === 'TimeoutError') {
          const sec = Math.round(img.timeoutMs / 1000);
          throw new Error(
            `The scan took longer than ${sec}s on this connection. Tap Retry Scan or enter the details manually.`
          );
        }
        const isNetwork = err instanceof TypeError || /failed to fetch|networkerror/i.test(String(err?.message || ''));
        const elapsedSoFar = performance.now() - startedAt;
        if (isNetwork && attempt < maxAttempts && elapsedSoFar < 6_500 && !isDeviceOffline()) {
          lastError = new Error('Network connection was interrupted while scanning the waybill.');
          continue;
        }
        if (isNetwork) {
          throw createWaybillOfflineError();
        }
        throw err instanceof Error ? err : new Error('Unable to scan waybill image.');
      }
    }

    throw lastError || new Error('Unable to scan waybill image. Please try again or enter details manually.');
  };

  const executePipeline = async (): Promise<WaybillIntakeResult> => {
    let bestResult = await runServerUpload(prepared, 'initial', accuracyMode);
    const elapsedBeforeRotate = performance.now() - startedAt;

    if (
      bestResult.suggestedRotationCW &&
      !signal.aborted &&
      !isDeviceOffline() &&
      (elapsedBeforeRotate < 7_500 || bestResult.populatedCount < 3)
    ) {
      try {
        onStageChange?.('rotating', 'Straightening rotated waybill…', 65);
        const rotated = await prepareGalleryWaybillImage(file, {
          extraRotationCW: bestResult.suggestedRotationCW,
          highResolution: isDeep,
        });
        rotated.timeoutMs = Math.min(rotated.timeoutMs, rotated.effectiveType === '4g' ? 10_000 : 14_000);
        if (!signal.aborted && !isDeviceOffline()) {
          const rotatedResult = await runServerUpload(rotated, 'rotated', accuracyMode);
          if (scoreClientResult(rotatedResult) >= scoreClientResult(bestResult)) {
            bestResult = {
              ...rotatedResult,
              autoRotatedDegrees: bestResult.suggestedRotationCW,
            };
          }
        }
      } catch {
        // Keep the already-valid initial scan if the rotation pass fails
      }
    }

    bestResult.elapsedMs = Math.round(performance.now() - startedAt);
    delete bestResult.suggestedRotationCW;

    if (bestResult.aiAvailable && bestResult.populatedCount > 0) {
      writeCachedExtraction([fastFileKey, hashCacheKey], bestResult);
    }
    return bestResult;
  };

  const pipelinePromise = executePipeline();
  const dedupKeys = !bypassCache ? [hashCacheKey, ...(file.size > 0 && file.lastModified > 0 ? [fastFileKey] : [])] : [];
  for (const k of dedupKeys) {
    inFlightClientScans.set(k, pipelinePromise);
  }

  try {
    const finalResult = await pipelinePromise;
    onStageChange?.('done', undefined, 100);
    return finalResult;
  } finally {
    for (const k of dedupKeys) {
      if (inFlightClientScans.get(k) === pipelinePromise) {
        inFlightClientScans.delete(k);
      }
    }
  }
}
