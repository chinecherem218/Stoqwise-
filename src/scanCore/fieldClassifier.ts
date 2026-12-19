/**
 * STOQWISE ScanCore — Deterministic Field Classifier, Contamination Firewall & OCR Cross-Checker
 *
 * Built from scratch with zero legacy dependencies:
 * - Strict Nigerian phone parsing & OCR-adjacent character recovery
 * - S/R shorthand stripping without breaking initials ("S. Okonkwo", "R. Ibrahim")
 * - Full location preservation + person-name separation ("John Okoro, Lagos" -> R + Destination)
 * - Goods-only description firewall + destination rescue ("Electronics, Lagos", "destination Abuja")
 * - Payment-stamp separation (PAID clears amount; printed amount alone = not_paid; waybill vs storekeeping)
 * - Independent OCR <-> Gemini conflict detection for targeted verification
 */

import type {
  ScanCompanyContext,
  ScanConflict,
  ScanFormPaymentStatus,
  ScanOcrSignal,
  ScanPaymentState,
  ScanRawAiExtraction,
  ScanWaybillFields,
} from './types';

// ==========================================
// NIGERIAN GEOGRAPHY & NAME DISAMBIGUATION
// ==========================================

const NG_LOCATIONS = new Set([
  '9th mile', 'aba', 'abak', 'abakaliki', 'abakpa', 'abeokuta', 'abia', 'abj', 'abk',
  'abraka', 'abuja', 'ada george', 'adamawa', 'ado ekiti', 'ado-ekiti', 'afikpo', 'agbor',
  'agege', 'ajah', 'akure', 'akwa ibom', 'akwanga', 'alaba', 'alaba international', 'alimosho',
  'allen', 'amakaohia', 'amuwo odofin', 'amuwo-odofin', 'anambra', 'anthony', 'apapa', 'apo',
  'area 1', 'area 10', 'area 11', 'area 3', 'area 8', 'arepo', 'ariaria', 'aroma', 'asaba',
  'asokoro', 'auchi', 'awka', 'badagry', 'balogun market', 'bariga', 'barnawa', 'bata',
  'bauchi', 'bayelsa', 'benin', 'benin city', 'benue', 'berger', 'bida', 'bodija', 'bonny',
  'borno', 'brass', 'bridge head', 'bridgehead', 'bukuru', 'bwari', 'calabar', 'cele',
  'challenge', 'choba', 'cms', 'computer village', 'control post', 'cross river', 'd-line',
  'damaturu', 'dei-dei', 'deidei', 'delta', 'douglas', 'dugbe', 'dutse', 'ebonyi', 'edo',
  'effurun', 'egbeda', 'ejigbo', 'eke awka', 'ekehuan', 'eket', 'ekiti', 'ekpoma',
  'ekwulobia', 'elelenwo', 'eleme', 'enerhen', 'enugu', 'epe', 'fadeyi', 'fct', 'festac',
  'garki', 'garki 2', 'garrison', 'gbagada', 'gboko', 'gombe', 'gra', 'gudu', 'gusau',
  'gwagwalada', 'gwarinpa', 'head bridge', 'holy ghost', 'ibadan', 'ibafo', 'ibeju-lekki',
  'idumota', 'ifite', 'igando', 'ihiala', 'ijebu ode', 'ijebu-ode', 'ikeja', 'ikom',
  'ikorodu', 'ikot ekpene', 'ikotun', 'ikoyi', 'ikwerre', 'ile ife', 'ile-ife', 'ilesa',
  'ilorin', 'imo', 'independent layout', 'iron market', 'irrua', 'iseyin', 'isi gate',
  'isolo', 'iwo road', 'iyana iba', 'iyana ipaja', 'jabi', 'jakpa', 'jalingo', 'jibowu',
  'jigawa', 'jos', 'kado', 'kaduna', 'kano', 'karmo', 'karu', 'katsina', 'kawo', 'kebbi',
  'keffi', 'ketu', 'kogi', 'koka', 'kontagora', 'kubwa', 'kuje', 'kwale', 'kwara', 'ladipo',
  'lafia', 'lagos', 'lagos island', 'lekki', 'life camp', 'lokoja', 'lokogoma', 'lugbe',
  'mabushi', 'magboro', 'magodo', 'maiduguri', 'main market', 'maitama', 'makurdi', 'mando',
  'maraba', 'mararaba', 'marian', 'marina', 'maryland', 'maza maza', 'maza-maza', 'mbiama',
  'mgbidi', 'mile 1', 'mile 12', 'mile 2', 'mile 3', 'mile 4', 'minna', 'mowe', 'mpape',
  'mubi', 'mushin', 'naibawa', 'nasarawa', 'new benin', 'new haven', 'new market',
  'ngwa road', 'niger', 'nkwo', 'nnewi', 'nsukka', 'nyanya', 'obiagu', 'obosi', 'ochanga',
  'offa', 'ogba', 'ogbete', 'ogbomoso', 'ogoja', 'ogun', 'oil mill', 'ojoo', 'ojota',
  'ojuelegba', 'okene', 'okigwe', 'okoko', 'okota', 'oleh', 'ondo', 'onipanu', 'onitsha',
  'ore', 'oregun', 'orlu', 'oron', 'oshodi', 'osisioma', 'osogbo', 'osun', 'ota', 'otukpo',
  'owerri', 'oyigbo', 'oyo', 'ozoro', 'palmgrove', 'ph', 'phc', 'port harcourt',
  'port-harcourt', 'potiskum', 'relief market', 'ring road', 'rivers', 'rumuola',
  'rumuokoro', 'rumuomasi', 'sabon gari', 'sagamu', 'sango ota', 'sangotedo', 'sapele',
  'shomolu', 'sokoto', 'suleja', 'surulere', 'swali', 'taiwo road', 'tanke', 'taraba',
  'tombia', 'trade fair', 'trans amadi', 'trans ekulu', 'ubiaja', 'ughelli', 'umuahia',
  'unizik', 'upper iweka', 'uselu', 'utako', 'uyo', 'victoria island', 'warri', 'waterlines',
  'waterside', 'watt market', 'wetheral', 'woji', 'wukari', 'wuse', 'wuse 2', 'yaba',
  'yenagoa', 'yobe', 'yola', 'zamfara', 'zaria', 'zuba',
]);

// Words that double as common Nigerian personal names or surnames — never hijack a name field
const AMBIGUOUS_PERSONAL_LOCATIONS = new Set([
  'aba', 'abak', 'ado', 'aja', 'allen', 'anthony', 'apo', 'balogun', 'benin', 'bida', 'bonny',
  'brass', 'bwari', 'douglas', 'edo', 'eket', 'epe', 'garki', 'garrison', 'gombe', 'ife', 'igando',
  'ikom', 'irrua', 'jos', 'ketu', 'kogi', 'lafia', 'lugbe', 'magodo', 'marian', 'marina', 'nnewi',
  'obiagu', 'offa', 'ogba', 'ogoja', 'ogun', 'ojo', 'okene', 'okigwe', 'okota', 'ondo', 'ore',
  'orlu', 'oron', 'ota', 'oyo', 'sapele', 'taiwo', 'tombia', 'uyo', 'vi', 'woji', 'yola', 'zaria',
]);

const LOCATION_CANONICAL: Record<string, string> = {
  ph: 'Port Harcourt',
  phc: 'Port Harcourt',
  'p/h': 'Port Harcourt',
  'p.h': 'Port Harcourt',
  'p.h.c': 'Port Harcourt',
  'p/harcourt': 'Port Harcourt',
  portharcourt: 'Port Harcourt',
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
  abk: 'Abakaliki',
  benin: 'Benin City',
  'benin-city': 'Benin City',
  'onisha': 'Onitsha',
  'onitcha': 'Onitsha',
  'onitsa': 'Onitsha',
  'oweri': 'Owerri',
  'calaba': 'Calabar',
  'warry': 'Warri',
  'oshogbo': 'Osogbo',
  'shagamu': 'Sagamu',
  'somolu': 'Shomolu',
  'mazamaza': 'Maza-Maza',
  'maza maza': 'Maza-Maza',
  'iworoad': 'Iwo Road',
  'mile2': 'Mile 2',
  'mile12': 'Mile 12',
  'deidei': 'Dei-Dei',
  'dline': 'D-Line',
  'tradefair': 'Trade Fair',
  'headbridge': 'Head Bridge',
  'u/iweka': 'Upper Iweka',
  'wuse ii': 'Wuse 2',
  'garki ii': 'Garki 2',
  'ado ekiti': 'Ado-Ekiti',
  'ijebu ode': 'Ijebu-Ode',
  'ile ife': 'Ile-Ife',
};

const UPPER_TOKENS = new Set([
  'FCT', 'GRA', 'LGA', 'CBD', 'NNPC', 'CBN', 'PH', 'PHC', 'TV', 'LED', 'LCD', 'AC', 'POS',
  'GSM', 'PVC', 'VIP', 'LG', 'HP', 'MTN', 'GLO', 'USB', 'DVD', 'CPU', 'RAM', 'UPS', 'PC',
  'PCS', 'ID', 'NYSC', 'LTD', 'PLC', 'CO', 'C/O', 'M/S', 'S/O', 'D/O', 'UK', 'USA', 'HQ',
  'II', 'III', 'IV', 'VI', 'KM', 'KG', 'ML', 'XL', 'XXL', 'HD', 'CCTV', 'WIFI', 'UBA', 'FCMB', 'GTB',
]);

function normalizeCaseName(s: string): string {
  const t = s.trim();
  if (!t) return '';
  const letters = t.replace(/[^A-Za-z]/g, '');
  const isAllUpper = letters.length >= 2 && letters === letters.toUpperCase();
  const isAllLower = letters.length >= 2 && letters === letters.toLowerCase();
  if (!isAllUpper && !isAllLower) return t;
  return t
    .split(/\s+/)
    .map((word) => {
      const bare = word.replace(/^[^A-Za-z0-9/]+|[^A-Za-z0-9/]+$/g, '').toUpperCase();
      if (UPPER_TOKENS.has(bare)) return word.toUpperCase();
      if (/^\d+(?:ST|ND|RD|TH)[.,;:]*$/i.test(word)) return word.toLowerCase();
      if (/^[A-Za-z]'[A-Za-z]{2,}/.test(word)) {
        return word.charAt(0).toUpperCase() + "'" + word.charAt(2).toUpperCase() + word.slice(3).toLowerCase();
      }
      return word
        .split('-')
        .map((p) => (p ? (UPPER_TOKENS.has(p.toUpperCase()) ? p.toUpperCase() : /^\d+(?:ST|ND|RD|TH)[.,;:]*$/i.test(p) ? p.toLowerCase() : p.charAt(0).toUpperCase() + p.slice(1).toLowerCase()) : p))
        .join('-');
    })
    .join(' ');
}

function normalizeCaseDescription(s: string): string {
  const t = s.trim();
  if (!t) return '';
  const letters = t.replace(/[^A-Za-z]/g, '');
  if (letters.length < 4 || letters !== letters.toUpperCase()) return t;
  const lowered = t
    .split(/\s+/)
    .map((w) => {
      const bare = w.replace(/^[^A-Za-z0-9/]+|[^A-Za-z0-9/]+$/g, '').toUpperCase();
      return UPPER_TOKENS.has(bare) ? w.toUpperCase() : w.toLowerCase();
    })
    .join(' ');
  return lowered.replace(/[a-z]/, (c) => c.toUpperCase());
}

export function isKnownNgLocation(value: string): boolean {
  const norm = value
    .trim()
    .toLowerCase()
    .replace(/\b(state|city|park|terminal|station|branch|motor park|garage|nigeria|junction|mkt|market)\b/g, '')
    .replace(/[.,:/-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!norm) return false;
  return NG_LOCATIONS.has(norm) || norm === 'p h' || norm === 'p h c';
}

function isUnambiguousNgLocation(value: string): boolean {
  const norm = value
    .trim()
    .toLowerCase()
    .replace(/\b(state|city|park|terminal|station|branch|motor park|garage|nigeria)\b/g, '')
    .replace(/[.,:/-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!norm || AMBIGUOUS_PERSONAL_LOCATIONS.has(norm)) return false;
  return isKnownNgLocation(norm);
}

// ==========================================
// NIGERIAN PHONE PARSING & OCR RECOVERY
// ==========================================

const VALID_NG_MOBILE_RE = /^(070[1-9]|080[2-9]|081[0-9]|090[1-9]|091[1-8])\d{7}$/;
const VALID_NG_LANDLINE_RE = /^(?:020[129]\d{7}|(?:01|02|09[2-9])\d{6,8})$/;
const INLINE_PHONE_RE = /(?:\+?234|0)[\s\-().]*(?:[789Iil][01Iil]|[\dOoQqIilSBZ]{1,2})[\s\-().\dOoQqIilSBZ]{7,14}/g;

export interface ParsedPhone {
  normalized: string;
  rawDigits: string;
  isValid: boolean;
  isTollFree: boolean;
  reason?: 'short' | 'long' | 'unusual_prefix';
}

function repairDigitTokens(raw: string): string {
  const cleaned = raw
    .replace(/\((?:mtn|airtel|glo|9mobile|etisalat|whatsapp|wa|sms|call|office|alt\.?|main)\)/gi, ' ')
    .replace(/^(?:phone|tel(?:ephone)?|gsm|mobile|mob|ph|call|dial|whatsapp|wa|contact|line|alt\.?|no\.?|s\/p|r\/p|d\/phone)(?:\s*[:;.\-]+\s*|\s+)/i, '')
    .replace(/\b(?:mtn|airtel|glo|9mobile|etisalat|whatsapp|tel|phone|gsm|mobile|call|dial|sms|paid|unpaid)\b/gi, ' ')
    .trim();

  return cleaned
    .split(/\s+/)
    .map((tok) => {
      const stripped = tok.replace(/[()[\],:;.\-+]/g, '');
      if (!/\d/.test(stripped)) return /^[A-Za-z]+$/.test(stripped) ? '' : tok;
      let work = tok.replace(/[A-Za-z]{2,}/g, (m) => (/^[OoQqIilSBZsbz]+$/.test(m) ? m : '')).replace(/[^0-9OoQqIil|!SBZsbz\-().+]/g, '');
      for (let i = 0; i < 3; i++) {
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

export function parseNgPhone(raw: unknown): ParsedPhone {
  if (typeof raw !== 'string' && typeof raw !== 'number') {
    return { normalized: '', rawDigits: '', isValid: false, isTollFree: false };
  }
  let digits = repairDigitTokens(String(raw)).replace(/\D/g, '');
  if (!digits) return { normalized: '', rawDigits: '', isValid: false, isTollFree: false };

  if (digits.startsWith('00234') && digits.length >= 14) digits = digits.slice(2);
  if (digits.startsWith('2340') && digits.length >= 13) digits = digits.slice(3);
  else if (digits.startsWith('234') && digits.length >= 12) digits = `0${digits.slice(3)}`;

  const isTollFree = /^(0700|0800)\d{6,8}$/.test(digits);
  if (digits.length === 10 && /^(70[1-9]|80[2-9]|81[0-9]|90[1-9]|91[1-8])/.test(digits)) {
    digits = `0${digits}`;
  }

  if (VALID_NG_MOBILE_RE.test(digits) || VALID_NG_LANDLINE_RE.test(digits)) {
    return { normalized: digits, rawDigits: digits, isValid: true, isTollFree };
  }
  if (digits.length === 11 && digits.startsWith('0')) {
    return { normalized: digits, rawDigits: digits, isValid: false, isTollFree, reason: 'unusual_prefix' };
  }
  if (digits.length >= 8 && digits.length <= 10 && /^0[789]/.test(digits)) {
    return { normalized: '', rawDigits: digits, isValid: false, isTollFree, reason: 'short' };
  }
  if (digits.length === 12 && /^0[789]/.test(digits)) {
    return { normalized: '', rawDigits: digits, isValid: false, isTollFree, reason: 'long' };
  }
  return { normalized: '', rawDigits: digits, isValid: false, isTollFree };
}

function splitPhoneCandidates(raw: string): string[] {
  const parts = raw
    .split(/(?:[/,;\n&]|\s*\|\s*|\s+(?:or|and|alt\.?)\s+)/i)
    .map((p) => p.trim())
    .filter((p) => p.replace(/\D/g, '').length >= 4);
  return parts.length > 0 ? parts : [raw.trim()];
}

export function extractPhonesFromRawText(text: string): string[] {
  const found = new Set<string>();
  const matches = text.match(/(?:\+?234|0)[\s\-().\d]{8,18}/g) || [];
  for (const m of matches) {
    const p = parseNgPhone(m);
    if (p.isValid && !p.isTollFree) found.add(p.normalized);
  }
  return Array.from(found);
}

// ==========================================
// LABEL, NAME, LOCATION & GOODS FIREWALL
// ==========================================

const PERSON_PREFIX_RE =
  /^(?:[\(\[]\s*[sr]\s*[\)\]]\s*[:;\-–—\/]?\s*|s\/name|r\/name|s\/(?:p|no\.?|tel|mob|phone)|r\/(?:p|no\.?|tel|mob|phone)|s\/n(?=\s*[:;\-–—]?\s*[a-z])|r\/n(?=\s*[:;\-–—]?\s*[a-z])|sender(?:'s)?|receiver(?:'s)?|reciever(?:'s)?|recipient|consignor|consignee|shipper|depositor|sdr\.?|snd\.?|rcvr\.?|rcv\.?|rec\.?|sent\s*by|collect(?:ed)?\s*by|driver(?:'s)?|attn\.?|c\/o|from|to|name)(?:\s*[:;\-–—\/)]+\s*|\s+)|^[sr]\s*[:;\-–—\/)]+\s*/i;

const PERSON_ONLY_LABEL_RE =
  /^(?:[\(\[]\s*[sr]\s*[\)\]]|s|r|s\/name|r\/name|s\/n|r\/n|s\/p|r\/p|s\/no\.?|r\/no\.?|sender(?:'s)?|receiver(?:'s)?|reciever(?:'s)?|recipient|consignor|consignee|shipper|depositor|sdr\.?|snd\.?|rcvr\.?|rcv\.?|rec\.?|driver(?:'s)?|attn\.?|c\/o|from|to|name)$/i;

const LOCATION_PREFIX_RE =
  /^(?:(?:delivery|pickup|office|home|receiver(?:'s)?|sender(?:'s)?|residential|street|shop|branch|park|loading)\s+(?:address|park|point|location)|address|addr\.?|deliver(?:y)?\s+to|ship\s+to|drop\s+(?:at|off(?:\s+at)?)|pick\s*up\s+(?:from|at)|from|to|origin|destination|dest\.?|loading|offloading|bound\s*for|location|loc\.?)(?:\s*[:;\-–—]+\s*|\s+)|^(?:state|city|branch|station|park)\s*[:;\-–—]+\s*/i;

const EMBEDDED_LABEL_PAREN_RE =
  /\s*\((?:sender(?:'s)?|receiver(?:'s)?|reciever(?:'s)?|origin|destination|dest\.?|from|to|s|r|drop[\s-]*off|pick[\s-]*up)\s+(?:addr(?:ess)?|loc(?:ation)?|park|terminal|branch)\s*[:;\-–—]?[^)]*\)\s*/gi;

const NON_PERSON_WORD_RE =
  /\b(?:road|rd\.?|street|st\.?|avenue|ave\.?|close|cl\.?|crescent|cres\.?|drive|dr\.?|lane|ln\.?|way|boulevard|blvd\.?|expressway|exp\.?|highway|hwy\.?|layout|estate|phase|zone|plaza|complex|mall|market|mkt\.?|shop|stall|store|plot|house|hse\.?|flat|suite|ste\.?|room|rm\.?|block|blk\.?|line|km|park|motor\s*park|garage|terminal|station|branch|office|depot|warehouse|junction|roundabout|bus[\s-]*stop|underbridge|flyover|bypass|bridge|island|town|city|state|village|district|area|quarters|l\.?g\.?a\.?|secretariat|barracks|airport|hospital|university|college|school|church|mosque|hotel|bank|gtbank|zenith|access|uba|fcmb|nnpc|total|conoil|mobil|oando|filling|express|motors|transport|logistics|courier|transit|cargo|ventures|enterprises|ltd|limited|plc|company|nigeria|upper|lower|new|old|central|main|opp\.?|opposite|beside|behind|near|next\s+to|adjacent|along|off)\b/i;

const HONORIFIC_RE =
  /^(?:mr\.?|mrs\.?|ms\.?|miss|dr\.?|prof\.?|alh\.?|alhaji|hajiya|mallam|chief|engr\.?|barr\.?|pastor|rev\.?|bishop|elder|deacon|imam|mama|baba|bro\.?|sis\.?|prince|princess|hon\.?|c\/o|attn\.?|m\/s)\s+/i;

const ADDRESS_UNIT_RE =
  /^(?:no\.?\s*\d+[a-z]?(?:[\/\-]\d+)?\b|#\s*\d+[a-z]?\b|plot\s+\d+[a-z]?\b|house\s+\d+[a-z]?\b|flat\s+\d+[a-z]?\b|suite\s+\d+[a-z]?\b|shop\s+(?:no\.?\s*)?[a-z0-9\-]+|stall\s+(?:no\.?\s*)?[a-z0-9\-]+|store\s+(?:no\.?\s*)?\d+[a-z]?|block\s+[a-z0-9]+\b|phase\s+(?:\d+|i{1,3}|iv)\b|zone\s+[a-z0-9]+\b|km\s*\d+\b|\d{1,4}[a-z]?\s+[a-z][a-z'.-]{2,}\s+(?:road|rd\.?|street|st\.?|avenue|ave\.?|close|crescent|drive|lane|way|layout|estate)\b)/i;

const ADDRESS_KEYWORD_RE =
  /\b(?:opp\.?|opposite|beside|behind|underbridge|flyover|bus[\s-]*stop|roundabout|junction|l\.?g\.?a\.?|shopping\s+complex|shopping\s+mall|plaza|block\s+[a-z0-9]|suite\s+\d|plot\s+\d|no\.?\s*\d+\s+[a-z]|shop\s+\d|flat\s+\d|house\s+\d|stall\s+\d|phase\s+\d|g\.?r\.?a\.?|gtbank|access\s+bank|zenith\s+bank|first\s+bank|uba|fidelity|ecobank|fcmb|nnpc|filling\s+station|police\s+station|secretariat)\b/i;

const STREET_SUFFIX_RE =
  /\b(?:[A-Z][a-z]{2,}(?:\s+[A-Z][a-z]{2,}){0,2})\s+(?:Road|Rd\.?|Street|St\.?|Avenue|Ave\.?|Crescent|Boulevard|Expressway|Highway|Drive|Lane|Way|Layout|Estate|Plaza|Complex|Junction|Roundabout|Bus[\s-]*Stop|Bypass|G\.?R\.?A\.?)\b/;

const GOODS_WORD_RE =
  /\b(?:carton|cartons|ctn|ctns|bag|bags|sack|sacks|bale|bales|box|boxes|crate|crates|drum|drums|keg|kegs|roll|rolls|bundle|bundles|pack|packs|piece|pieces|pcs|dozen|pair|pairs|set|sets|unit|units|bottle|bottles|tin|tins|can|cans|bucket|buckets|parcel|parcels|package|packages|envelope|document|documents|letter|goods|item|items|content|contents|fragile|handle\s+with\s+care|perishable|keep\s+dry|shoes|shoe|clothes|clothing|fabric|fabrics|ankara|lace|garri|rice|beans|yam|oil|palm\s+oil|provision|provisions|drug|drugs|medicine|medical|hospital|equipment|machine|machinery|engine|spare\s*part|spare\s*parts|tyre|tyres|battery|batteries|charger|chargers|phone|phones|screen|screens|laptop|laptops|printer|printers|plotter|tv|television|fan|fans|fridge|freezer|solar|panel|panels|inverter|cable|cables|wire|paint|tile|tiles|cement|pipe|pipes|wood|book|books|paper|stationery|cosmetic|cosmetics|cream|soap|detergent|toothpaste|umbrella|bike|bicycle|motorbike|generator|pump|motor|tool|tools|hardware|building\s+material|building\s+materials|hair|wig|wigs|perfume|watch|jewelry|food|drink|drinks|water|milk|tea|coffee|sugar|flour|salt|spice|fish|meat|chicken|egg|eggs|fruit|vegetable|sandal|slipper|belt|shirt|trouser|dress|gown|material|materials|curtain|carpet|mattress|foam|pillow|chair|table|plastic|pot|plate|cup|glass|glassware|mirror|toy|toys|baby|diaper|electronic|electronics|gadget|accessory|accessories|speaker|radio|camera|switch|switches)\b/i;

function cleanText(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[:;\-–—,.|#\s]+/, '')
    .replace(/[:;\-–—,\s]+$/, '')
    .trim()
    .slice(0, maxLen);
}

function stripPrefixes(text: string, re: RegExp): string {
  let out = text.trim();
  for (let i = 0; i < 3; i++) {
    const next = out.replace(re, '').trim();
    if (!next || next === out) break;
    out = next;
  }
  return out;
}

function looksLikePureLocation(seg: string): boolean {
  const s = stripPrefixes(seg, LOCATION_PREFIX_RE).trim();
  if (!s) return false;
  if (isKnownNgLocation(s)) return true;
  if (ADDRESS_UNIT_RE.test(s) || STREET_SUFFIX_RE.test(s) || ADDRESS_KEYWORD_RE.test(s)) return true;
  return false;
}

function looksLikePersonOnly(seg: string): boolean {
  const raw = seg.trim().replace(/^[,;:|•\-\s]+|[,;:|•\-\s]+$/g, '');
  if (!raw || raw.length < 3 || raw.length > 60 || /\d/.test(raw)) return false;
  const hasHonorific = HONORIFIC_RE.test(raw);
  const stripped = stripPrefixes(raw, PERSON_PREFIX_RE).replace(/^(?:c\/o|attn\.?(?:\s+to)?)\s*[:;\-–—]?\s*/i, '').trim();
  if (!stripped || stripped.length < 3 || PERSON_ONLY_LABEL_RE.test(stripped)) return false;
  if (NON_PERSON_WORD_RE.test(stripped) || isKnownNgLocation(stripped)) return false;
  if (ADDRESS_UNIT_RE.test(stripped) || STREET_SUFFIX_RE.test(stripped) || ADDRESS_KEYWORD_RE.test(stripped)) return false;
  const words = stripped.split(/\s+/).filter(Boolean);
  if (words.length < 1 || words.length > 4) return false;
  if (!words.every((w) => /^[A-Za-z][A-Za-z'.-]*$/.test(w))) return false;
  if (words.length === 1 && !hasHonorific) return false;
  if (!hasHonorific && words.some((w) => w.length >= 4 && isUnambiguousNgLocation(w))) return false;
  return true;
}

function looksLikeAddressSegment(segRaw: string): boolean {
  const seg = segRaw.trim().replace(/^[,;:|•\-\s]+|[,;:|•\-\s]+$/g, '');
  if (!seg) return true;
  if (/^(?:delivery|pickup|office|home|receiver(?:'s)?|sender(?:'s)?)\s+address|^address|^addr\.?|^deliver(?:y)?\s+to|^ship\s+to|^destination|^dest\.?/i.test(seg)) {
    return true;
  }
  if (GOODS_WORD_RE.test(seg)) {
    return ADDRESS_UNIT_RE.test(seg) && (ADDRESS_KEYWORD_RE.test(seg) || STREET_SUFFIX_RE.test(seg));
  }
  if (ADDRESS_UNIT_RE.test(seg) || ADDRESS_KEYWORD_RE.test(seg) || STREET_SUFFIX_RE.test(seg) || isUnambiguousNgLocation(seg)) {
    return true;
  }
  if (seg.includes(',')) {
    const parts = seg.split(',').map((p) => p.trim()).filter(Boolean);
    if (parts.length >= 2 && parts.every((p) => isKnownNgLocation(p) || ADDRESS_UNIT_RE.test(p) || ADDRESS_KEYWORD_RE.test(p))) {
      return true;
    }
  }
  return false;
}

export function classifyPersonName(raw: unknown, allowLocation = false): string {
  let text = cleanText(raw, 90).replace(INLINE_PHONE_RE, ' ');
  if (/^(?:s\/?n|serial|ref|rcpt|receipt|waybill|wb|inv)\b\s*[:#.\-]*\s*[a-z0-9\-/]*\d{2,}[a-z0-9\-/]*$/i.test(text)) {
    return '';
  }
  text = stripPrefixes(text, PERSON_PREFIX_RE)
    .replace(/\b(phone|tel|gsm|no\.?|mobile)\s*[:.-]*\s*$/i, '')
    .replace(/[\s/,:;\-]+$/, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text || text.length < 2 || PERSON_ONLY_LABEL_RE.test(text)) return '';
  if (/^\d+$/.test(text.replace(/\s/g, ''))) return '';
  if (!allowLocation && isUnambiguousNgLocation(text)) return '';
  if (/^(n\/a|na|none|nil|null|unknown|walk-?in|unspecified|-+)$/i.test(text)) return '';
  return normalizeCaseName(text);
}

export function splitNameAndLocation(raw: string): {
  location: string;
  name: string;
  isCareOf: boolean;
  repaired: boolean;
} {
  const cleaned = stripPrefixes(raw, LOCATION_PREFIX_RE)
    .replace(EMBEDDED_LABEL_PAREN_RE, ' ')
    .replace(/\s+(?:sender(?:'s)?|receiver(?:'s)?|reciever(?:'s)?)\s+(?:addr(?:ess)?|loc(?:ation)?)\s*[:;\-–—]\s*.+$/i, '')
    .replace(/\s+/g, ' ')
    .replace(/[\s,;:.\-–—]+$/, '')
    .trim();
  if (!cleaned) return { location: '', name: '', isCareOf: false, repaired: false };

  const careOf = cleaned.match(/^(?:c\/o|attn\.?(?:\s+to)?)\s*[:;\-–—]?\s*([^,;\-–—]+?)\s*(?:,|;|–|—|\s+-\s+)\s*(.+)$/i);
  if (careOf && looksLikePureLocation(careOf[2].split(',')[0]) && !NON_PERSON_WORD_RE.test(careOf[1]) && !/\d/.test(careOf[1])) {
    return { location: careOf[2].trim(), name: careOf[1].trim(), isCareOf: true, repaired: true };
  }

  if (cleaned.includes(',')) {
    const parts = cleaned.split(/\s*,\s*/).map((p) => p.trim()).filter(Boolean);
    if (parts.length >= 2) {
      const rest = parts.slice(1).join(', ');
      if (parts.slice(1).some((p) => looksLikePureLocation(p)) && looksLikePersonOnly(parts[0])) {
        return {
          location: rest,
          name: stripPrefixes(parts[0], PERSON_PREFIX_RE).replace(/^(?:c\/o|attn\.?)\s*[:;\-–—]?\s*/i, '').trim(),
          isCareOf: /^(?:c\/o|attn)/i.test(parts[0]),
          repaired: true,
        };
      }
      const head = parts.slice(0, -1).join(', ');
      const last = parts[parts.length - 1];
      if (parts.slice(0, -1).some((p) => looksLikePureLocation(p)) && looksLikePersonOnly(last)) {
        return {
          location: head,
          name: stripPrefixes(last, PERSON_PREFIX_RE).replace(/^(?:c\/o|attn\.?)\s*[:;\-–—]?\s*/i, '').trim(),
          isCareOf: /^(?:c\/o|attn)/i.test(last),
          repaired: true,
        };
      }
    }
  }

  const dash = cleaned.match(/^(.+?)\s+[-–—]\s+(.+)$/);
  if (dash) {
    if (looksLikePersonOnly(dash[1]) && looksLikePureLocation(dash[2].split(',')[0])) {
      return { location: dash[2].trim(), name: stripPrefixes(dash[1], PERSON_PREFIX_RE).trim(), isCareOf: false, repaired: true };
    }
    if (looksLikePureLocation(dash[1].split(',')[0]) && looksLikePersonOnly(dash[2])) {
      return { location: dash[1].trim(), name: stripPrefixes(dash[2], PERSON_PREFIX_RE).trim(), isCareOf: false, repaired: true };
    }
  }

  return {
    location: cleaned,
    name: '',
    isCareOf: false,
    repaired: cleaned !== stripPrefixes(raw, LOCATION_PREFIX_RE).trim(),
  };
}

export function classifyLocation(raw: unknown): string {
  const cleaned = stripPrefixes(cleanText(raw, 180).replace(INLINE_PHONE_RE, ' '), LOCATION_PREFIX_RE)
    .replace(EMBEDDED_LABEL_PAREN_RE, ' ')
    .replace(/(?<=\s)state$/i, '')
    .replace(/[\s,.\-–—]+$/, '')
    .trim();
  if (!cleaned || cleaned.length < 2 || /^\d+$/.test(cleaned.replace(/\s/g, ''))) return '';
  if (/^(n\/a|na|none|nil|null|unknown|-+)$/i.test(cleaned)) return '';
  const low = cleaned.toLowerCase();
  if (LOCATION_CANONICAL[low]) return LOCATION_CANONICAL[low];
  if (cleaned.includes(',')) {
    return cleaned
      .split(',')
      .map((seg) => seg.replace(/(?<=\s)state$/i, '').trim())
      .filter(Boolean)
      .map((seg) => LOCATION_CANONICAL[seg.toLowerCase()] || normalizeCaseName(seg))
      .join(', ');
  }
  return normalizeCaseName(cleaned);
}

export function classifyDescriptionAndRescue(raw: unknown): {
  description: string;
  rescuedDestination: string;
  repaired: boolean;
} {
  let text = cleanText(raw, 300);
  if (!text || /^(n\/a|na|none|nil|null|unknown|-+)$/i.test(text)) {
    return { description: '', rescuedDestination: '', repaired: false };
  }
  const initial = text.replace(/^(?:goods|items?|contents?|parcels?|package|description|desc\.?)\s*[:;\-–—]\s*/i, '').trim();
  text = initial;
  let rescuedDestination = '';

  const capture = (loc: string) => {
    const cleanLoc = stripPrefixes(loc, LOCATION_PREFIX_RE)
      .replace(/^[\s,;:.\-–—()]+|[\s,;:.\-–—()]+$/g, '')
      .trim();
    if (cleanLoc.length >= 2 && cleanLoc.length > rescuedDestination.length) {
      rescuedDestination = cleanLoc;
    }
  };

  // Inline labeled tail ("2 cartons shoes destination Abuja" or "1 crate glass, Deliver to: No. 44 Trans Amadi")
  const inlineTail = text.match(
    /(?:^|[\s,;|•]+)(?:delivery\s+address|pickup\s+address|address|addr\.?|destination|dest\.?|deliver(?:y)?\s+to|ship\s+to|drop\s+(?:at|off(?:\s+at)?))(?:\s*[:;\-–—]\s*|\s+)(.+)$/i
  );
  if (inlineTail && typeof inlineTail.index === 'number') {
    const tail = inlineTail[1].trim();
    const hasDelim = /[:;\-–—]/.test(inlineTail[0].slice(0, inlineTail[0].length - tail.length));
    if (hasDelim || looksLikePureLocation(tail.split(',')[0]) || ADDRESS_UNIT_RE.test(tail)) {
      capture(tail);
      text = text.slice(0, inlineTail.index).trim();
    }
  }

  // Trailing parenthetical location "(Ikeja, Lagos)" — never strips inner counts like "(24 pcs)"
  const parenTail = text.match(/\s*\(([^()]+)\)\s*$/);
  if (parenTail && looksLikeAddressSegment(parenTail[1])) {
    capture(parenTail[1]);
    text = text.slice(0, parenTail.index).trim();
  }

  // "Shoes for John Okoro, Lagos" BEFORE comma split
  const forPerson = text.match(/^(.+?)\s+for\s+([^,]+)\s*,\s*(.+)$/i);
  if (forPerson && GOODS_WORD_RE.test(forPerson[1]) && looksLikePersonOnly(forPerson[2]) && looksLikeAddressSegment(forPerson[3])) {
    capture(forPerson[3]);
    text = forPerson[1].trim();
  }

  // "2 bags rice to Wuse 2, Abuja" BEFORE comma split so multi-segment destination stays intact
  const toTailEarly = text.match(/^(.+?)\s+(?:to|bound\s+for)\s+([^,;]+(?:,\s*[^,;]+)*)$/i);
  if (toTailEarly && GOODS_WORD_RE.test(toTailEarly[1])) {
    const segs = toTailEarly[2].split(/\s*,\s*/).map((s) => s.trim()).filter(Boolean);
    if (segs.length > 0 && segs.every((s) => looksLikeAddressSegment(s) || isKnownNgLocation(s))) {
      capture(toTailEarly[2]);
      text = toTailEarly[1].trim();
    }
  }

  // Chunk & comma stripping
  const chunks = text.split(/\s*(?:\||;|•|\s\/\s)\s*/).map((c) => c.trim()).filter(Boolean);
  const kept: string[] = [];
  for (const chunk of chunks) {
    const parts = chunk.split(/\s*,\s*/).map((p) => p.trim()).filter(Boolean);
    if (parts.length >= 2) {
      let end = parts.length;
      const tailRemoved: string[] = [];
      while (end > 0 && looksLikeAddressSegment(parts[end - 1])) {
        tailRemoved.unshift(parts[end - 1]);
        end--;
      }
      if (tailRemoved.length > 0) capture(tailRemoved.join(', '));
      let start = 0;
      while (start < end && looksLikeAddressSegment(parts[start])) start++;
      const rem = parts.slice(start, end).join(', ').trim();
      if (rem) kept.push(rem);
    } else if (looksLikeAddressSegment(chunk)) {
      capture(chunk);
    } else {
      kept.push(chunk);
    }
  }

  let result = kept.join(', ').replace(/[\s,;:.\-–—]+$/, '').replace(/^[\s,;:.\-–—]+/, '').trim();
  const dashSplit = result.match(/^(.+?)\s+[-–—]\s+(.+)$/);
  if (dashSplit) {
    if (GOODS_WORD_RE.test(dashSplit[1]) && looksLikeAddressSegment(dashSplit[2])) {
      capture(dashSplit[2]);
      result = dashSplit[1].trim();
    } else if (GOODS_WORD_RE.test(dashSplit[2]) && (looksLikeAddressSegment(dashSplit[1]) || looksLikePersonOnly(dashSplit[1]))) {
      if (looksLikeAddressSegment(dashSplit[1])) capture(dashSplit[1]);
      result = dashSplit[2].trim();
    }
  }

  result = result.replace(/[\s,;:.\-–—]+$/, '').replace(/^[\s,;:.\-–—]+/, '').trim();
  if (result && looksLikeAddressSegment(result)) {
    capture(result);
    result = '';
  }

  return {
    description: result ? normalizeCaseDescription(result) : '',
    rescuedDestination,
    repaired: result !== initial,
  };
}

// ==========================================
// PAYMENT, AMOUNT, QUANTITY & VEHICLE
// ==========================================

function parseDigitsAmount(raw: unknown): string {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0 && raw < 50_000_000) {
    return String(Math.round(raw));
  }
  if (typeof raw !== 'string') return '';
  let text = raw.trim();
  if (!text) return '';
  const kMatch = text.match(/(?:₦|NGN|N|#)?\s*(\d{1,4}(?:\.\d{1,2})?)\s*k\b/i);
  if (kMatch) {
    const v = Math.round(Number(kMatch[1]) * 1000);
    return v > 0 && v < 50_000_000 ? String(v) : '';
  }
  text = text
    .replace(/\/[=-]/g, '')
    .replace(/(?:₦|NGN|NAIRA|\bN(?=\s*\d)|#(?=\s*\d))/gi, '')
    .replace(/,/g, '')
    .replace(/(\d)\.(\d{3})(?!\d)/g, '$1$2')
    .replace(/\b(\d{1,3})\s+(\d{3})\b/g, '$1$2')
    .trim();
  for (const m of text.matchAll(/(\d{1,12})(?:\.(\d{1,2}))?/g)) {
    const d = m[1];
    if ((d.length >= 10 && d.startsWith('0')) || d.length > 8) continue;
    const num = Number(m[2] ? `${d}.${m[2]}` : d);
    if (Number.isFinite(num) && num > 0 && num < 50_000_000) return String(Math.round(num));
  }
  return '';
}

function normalizePaymentState(raw?: ScanPaymentState | string): ScanFormPaymentStatus {
  const s = String(raw || '').trim().toLowerCase();
  if (!s || s === 'unmarked') return '';
  if (/(unpaid|not[_\s-]*paid|to[_\s-]*pay|pod|cod|owing|due|pending|balance)/.test(s)) return 'not_paid';
  if (/(^paid$|p\.?i\.?f|\bpaid\b|settled|cleared)/.test(s)) return 'paid';
  return '';
}

function inferOuterQty(rawQty: unknown, description: string): number {
  if (typeof rawQty === 'number' && Number.isFinite(rawQty)) {
    const n = Math.round(rawQty);
    if (n >= 1 && n <= 999) return n;
  }
  if (typeof rawQty === 'string') {
    const m = rawQty.match(/\b(\d{1,3})\b/);
    if (m) {
      const n = Number(m[1]);
      if (n >= 1 && n <= 999) return n;
    }
  }
  const outer = description.replace(/\([^)]*\)/g, ' ');
  const unitRe = /(?:carton|ctn|bag|sack|box|boxes|bale|piece|pc|pack|pkt|bundle|gallon|roll|drum|crate|pair|parcel|pkg|package|doz|dozen|bucket|keg|tyre|tire|envelope|unit|tin|bottle)s?\b/i;
  const segs = outer.split(/\s*(?:,|\+|\band\b|&)\s*/i);
  let sum = 0;
  let hits = 0;
  for (const seg of segs) {
    const m = seg.trim().match(new RegExp(`^(\\d{1,3})\\s*(?:x\\s*)?${unitRe.source}`, 'i'));
    if (m) {
      sum += Number(m[1]);
      hits++;
    }
  }
  if (hits >= 2 && sum >= 1 && sum <= 999) return sum;
  const first = outer.match(new RegExp(`^(\\d{1,3})\\s*(?:x\\s*)?${unitRe.source}`, 'i'));
  return first ? Math.min(999, Math.max(1, Number(first[1]))) : 1;
}

function classifyVehicleCode(raw: unknown): string {
  const s = cleanText(raw, 28)
    .toUpperCase()
    .replace(/^(?:BUS|VEHICLE|VEH|MOTOR|PLATE|REG|TRUCK|VAN|CAR|FLEET|UNIT)\s*(?:NO\.?|#|NUMBER)?(?:\s*[:.-]+\s*|\s+)/, '')
    .replace(/[^A-Z0-9 -]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 20);
  if (!s || s.length < 2 || /^(N\/A|NONE|NIL|UNKNOWN|NA)$/.test(s)) return '';
  if (/^(?:19|20)\d{2}$/.test(s)) return '';
  return s;
}

// ==========================================
// MAIN CLASSIFICATION + FIREWALL PIPELINE
// ==========================================

export interface ClassificationResult {
  fields: ScanWaybillFields;
  warnings: string[];
  uncertainFields: string[];
  hasSuspectPhone: boolean;
  contaminationRepaired: boolean;
}

export function classifyRawExtraction(
  raw: ScanRawAiExtraction | Record<string, unknown>,
  companyContext?: ScanCompanyContext
): ClassificationResult {
  const warnings: string[] = [];
  const uncertain = new Set<string>();
  const src = raw as Record<string, unknown>;
  let hasSuspectPhone = false;
  let contaminationRepaired = false;

  const hotlines = new Set<string>();
  for (const hp of companyContext?.companyPhones || []) {
    const p = parseNgPhone(hp);
    if (p.normalized) hotlines.add(p.normalized);
  }
  if (Array.isArray(src.detectedHeaderPhones)) {
    for (const hp of src.detectedHeaderPhones) {
      const p = parseNgPhone(hp);
      if (p.normalized) hotlines.add(p.normalized);
    }
  }

  let rawSenderName = cleanText(src.senderName, 100);
  let rawReceiverName = cleanText(src.receiverName, 100);
  let rawDriverName = cleanText(src.driverName, 100);
  let rawSenderPhone = String(src.senderPhone ?? '');
  let rawReceiverPhone = String(src.receiverPhone ?? '');
  let rawDriverPhone = String(src.driverPhone ?? '');
  let rawFrom = cleanText(src.originLocation ?? src.fromCity, 180);
  let rawTo = cleanText(src.destinationLocation ?? src.toCity, 180);

  // Pull inline phone out of name if phone field blank
  const rescueInlinePhone = (name: string, phone: string): [string, string] => {
    if (!name || phone.trim()) return [name, phone];
    const matches = name.match(INLINE_PHONE_RE) || [];
    for (const m of matches) {
      const p = parseNgPhone(m);
      if (p.isValid) {
        return [name.replace(m, ' ').replace(/\s+/g, ' ').trim(), p.normalized];
      }
    }
    return [name, phone];
  };
  [rawSenderName, rawSenderPhone] = rescueInlinePhone(rawSenderName, rawSenderPhone);
  [rawReceiverName, rawReceiverPhone] = rescueInlinePhone(rawReceiverName, rawReceiverPhone);
  [rawDriverName, rawDriverPhone] = rescueInlinePhone(rawDriverName, rawDriverPhone);

  // Rescue unambiguous location wrongly placed in name
  const senderStrip = stripPrefixes(rawSenderName, PERSON_PREFIX_RE);
  if (senderStrip && isUnambiguousNgLocation(senderStrip) && !rawFrom) {
    rawFrom = senderStrip;
    rawSenderName = '';
    contaminationRepaired = true;
  }
  const receiverStrip = stripPrefixes(rawReceiverName, PERSON_PREFIX_RE);
  if (receiverStrip && isUnambiguousNgLocation(receiverStrip) && !rawTo) {
    rawTo = receiverStrip;
    rawReceiverName = '';
    contaminationRepaired = true;
  }

  // Separate person name accidentally embedded inside origin/destination ("John Okoro, Lagos")
  if (rawFrom) {
    const sf = splitNameAndLocation(rawFrom);
    if (sf.repaired) {
      rawFrom = sf.location;
      contaminationRepaired = true;
      if (sf.name && !rawSenderName.trim()) rawSenderName = sf.name;
      else if (sf.name && !sf.isCareOf && sf.name.toLowerCase() !== rawSenderName.trim().toLowerCase()) {
        uncertain.add('fromCity');
        warnings.push(`Removed "${sf.name}" from origin — verify sender name.`);
      }
    }
  }
  if (rawTo) {
    const st = splitNameAndLocation(rawTo);
    if (st.repaired) {
      rawTo = st.location;
      contaminationRepaired = true;
      if (st.name && !rawReceiverName.trim()) rawReceiverName = st.name;
      else if (st.name && !st.isCareOf && st.name.toLowerCase() !== rawReceiverName.trim().toLowerCase()) {
        uncertain.add('toCity');
        warnings.push(`Removed "${st.name}" from destination — verify receiver name.`);
      }
    }
  }

  // Goods-only description + rescue stripped location
  const descInfo = classifyDescriptionAndRescue(src.parcelDescription ?? src.description);
  if (descInfo.repaired) contaminationRepaired = true;
  if (!rawTo && descInfo.rescuedDestination) rawTo = descInfo.rescuedDestination;

  const senderName = classifyPersonName(rawSenderName);
  const receiverName = classifyPersonName(rawReceiverName);
  const driverName = classifyPersonName(rawDriverName);
  const fromCity = classifyLocation(rawFrom);
  const toCity = classifyLocation(rawTo);

  const pickPhone = (rawVal: string, key: 'senderPhone' | 'receiverPhone' | 'driverPhone', label: string): string => {
    const trimmed = rawVal.trim();
    if (!trimmed) return '';
    const evaluated = splitPhoneCandidates(trimmed).map((cand) => {
      const p = parseNgPhone(cand);
      const isHotline = p.isTollFree || (Boolean(p.normalized) && hotlines.has(p.normalized));
      return { p, isHotline, kept: p.normalized || p.rawDigits || cand };
    });
    const chosen =
      evaluated.find((e) => e.p.isValid && !e.isHotline) ||
      evaluated.find((e) => e.p.isValid) ||
      evaluated.find((e) => !e.isHotline && e.p.rawDigits.length >= 4) ||
      evaluated[0];
    if (!chosen) return '';
    if (chosen.isHotline) {
      uncertain.add(key);
      warnings.push(`${label} matches a company hotline — double-check.`);
      return chosen.kept;
    }
    if (chosen.p.isValid) return chosen.p.normalized;
    hasSuspectPhone = true;
    uncertain.add(key);
    warnings.push(`${label} (${chosen.kept}) looks incomplete or unusual — double-check.`);
    return chosen.kept;
  };

  const senderPhone = pickPhone(rawSenderPhone, 'senderPhone', 'Sender phone');
  const receiverPhone = pickPhone(rawReceiverPhone, 'receiverPhone', 'Receiver phone');
  const driverPhone = pickPhone(rawDriverPhone, 'driverPhone', 'Driver phone');

  if (senderPhone && receiverPhone && senderPhone === receiverPhone) {
    uncertain.add('senderPhone');
    uncertain.add('receiverPhone');
    warnings.push('Same phone number appeared for sender and receiver — double-check.');
  }
  if (fromCity && toCity && fromCity.toLowerCase() === toCity.toLowerCase()) {
    uncertain.add('fromCity');
    uncertain.add('toCity');
    warnings.push('Origin and destination are the same — double-check.');
  }

  // Stamp-aware payment resolution: PAID ALWAYS clears price; printed amount alone => not_paid
  const stamps = Array.isArray(src.paymentStamps) ? (src.paymentStamps as Array<Record<string, unknown>>) : [];
  let wbStatus = normalizePaymentState(String(src.waybillPaymentStatus ?? ''));
  let skStatus = normalizePaymentState(String(src.storekeepingPaymentStatus ?? ''));
  let wbPrice = parseDigitsAmount(src.waybillAmount ?? src.waybillPrice);
  let skPrice = parseDigitsAmount(src.storekeepingAmount ?? src.storekeepingPrice);

  for (const st of stamps) {
    const label = String(st?.label || '').trim().toUpperCase();
    const target = String(st?.appliesTo || 'other');
    if (target === 'waybill') {
      if (/\b(?:UNPAID|NOT\s*PAID|OWING|DUE|COD|POD)\b/.test(label)) wbStatus = 'not_paid';
      else if (/\b(?:PAID|SETTLED|CLEARED|P\.?I\.?F)\b/.test(label)) wbStatus = 'paid';
    } else if (target === 'storekeeping') {
      if (/\b(?:UNPAID|NOT\s*PAID|OWING|DUE|COD|POD)\b/.test(label)) skStatus = 'not_paid';
      else if (/\b(?:PAID|SETTLED|CLEARED|P\.?I\.?F)\b/.test(label)) skStatus = 'paid';
    }
  }

  if (wbStatus === 'paid') {
    wbPrice = '';
  } else if (wbPrice && !wbStatus) {
    wbStatus = 'not_paid';
  }
  if (skStatus === 'paid') {
    skPrice = '';
  } else if (skPrice && !skStatus) {
    skStatus = 'not_paid';
  }

  const parcelCount = inferOuterQty(src.outerPackageCount ?? src.parcelCount, descInfo.description);
  const vehicleNumber = classifyVehicleCode(src.vehicleNumber);
  if (vehicleNumber && vehicleNumber.length < 5) uncertain.add('vehicleNumber');

  const fields: ScanWaybillFields = {
    senderName,
    senderPhone,
    receiverName,
    receiverPhone,
    fromCity,
    toCity,
    description: descInfo.description,
    parcelCount,
    driverName,
    driverPhone,
    vehicleNumber,
    waybillPaymentStatus: wbStatus,
    waybillPrice: wbPrice,
    storekeepingPaymentStatus: skStatus,
    storekeepingPrice: skPrice,
  };

  if (Array.isArray(src.uncertainFields)) {
    for (const f of src.uncertainFields) {
      if (typeof f !== 'string') continue;
      const key = f.trim() as keyof ScanWaybillFields;
      const val = fields[key];
      const hasVal = typeof val === 'number' ? val > 0 : Boolean(String(val || '').trim());
      if (hasVal && (key in fields)) uncertain.add(key);
    }
  }

  return {
    fields,
    warnings: Array.from(new Set(warnings)).slice(0, 6),
    uncertainFields: Array.from(uncertain),
    hasSuspectPhone,
    contaminationRepaired,
  };
}

// ==========================================
// INDEPENDENT OCR <-> GEMINI CROSS-CHECKER
// ==========================================

function hammingDistance(a: string, b: string): number {
  if (a.length !== b.length) return 99;
  let d = 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) d++;
  return d;
}

export function crossCheckWithOcr(
  fields: ScanWaybillFields,
  ocr: ScanOcrSignal | null
): ScanConflict[] {
  if (!ocr || !ocr.ok || ocr.text.length < 10) return [];
  const conflicts: ScanConflict[] = [];

  // 1. Phone digit conflicts (catches single-digit slips like 08068521903 vs 08068821903!)
  const ocrPhones = ocr.phoneCandidates;
  if (ocrPhones.length > 0) {
    const checkPhone = (key: 'senderPhone' | 'receiverPhone' | 'driverPhone') => {
      const val = fields[key].replace(/\D/g, '');
      if (!val || val.length !== 11) return;
      if (ocrPhones.includes(val)) return; // Exact match confirmed!
      const near = ocrPhones.find((op) => {
        const dist = hammingDistance(val, op);
        return dist >= 1 && dist <= 2;
      });
      if (near) {
        conflicts.push({
          field: key,
          geminiValue: val,
          ocrValue: near,
          reason: `Gemini read ${val} while OCR read ${near}`,
        });
      }
    };
    checkPhone('senderPhone');
    checkPhone('receiverPhone');
    checkPhone('driverPhone');
  }

  // 2. Payment stamp disagreement (only when OCR strongly sees PAID with NO UNPAID anywhere and Gemini says not_paid with NO storekeeping)
  if (
    fields.waybillPaymentStatus === 'not_paid' &&
    ocr.hasPaidMark &&
    !ocr.hasUnpaidMark &&
    !fields.storekeepingPaymentStatus
  ) {
    conflicts.push({
      field: 'waybillPaymentStatus',
      geminiValue: 'not_paid',
      ocrValue: 'paid',
      reason: 'OCR spotted a PAID mark without UNPAID nearby',
    });
  }

  return conflicts;
}
