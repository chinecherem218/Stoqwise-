import { Branch, Consignment } from '../types.ts';
import {
  NIGERIA_STATES_GEOGRAPHY,
  normalizeNigerianState,
  resolveNigerianDestination,
} from '../../server/nigeriaGeography.ts';
import {
  ExtractedWaybillQuery,
  rankConsignmentMatches,
  WaybillMatchResult,
} from '../../server/waybillMatcher.ts';

const GEO_CACHE_KEY = 'stoqwise_ng_geo_ref_v1';

/**
 * Ensures Nigerian 36-state + FCT Abuja reference data is locally cached without network roundtrips.
 */
export function ensureLocalNigeriaGeoCache(): void {
  if (typeof window === 'undefined') return;
  try {
    if (!window.localStorage.getItem(GEO_CACHE_KEY)) {
      window.localStorage.setItem(
        GEO_CACHE_KEY,
        JSON.stringify({
          version: 1,
          count: NIGERIA_STATES_GEOGRAPHY.length,
          states: NIGERIA_STATES_GEOGRAPHY.map((s) => ({
            state: s.state,
            capital: s.capital,
            towns: s.towns,
          })),
        })
      );
    }
  } catch {
    // Ignore storage quota errors
  }
}

const NON_NAME_WORDS =
  /\b(waybill|consignment|receipt|express|transport|logistics|motors|cargo|nigeria|nig|ltd|limited|plc|date|time|branch|from|to|dest|destination|state|phone|tel|gsm|qty|quantity|carton|cartons|bag|bags|parcel|parcels|goods|description|desc|paid|balance|driver|bus|vehicle|thank|patronizing|customer|receiver|sender|address|market|park|station)\b/i;

/**
 * Deterministic <2ms local pre-parser for raw OCR text so the UI can show
 * preliminary extracted details and cached local matches immediately while AI refines.
 */
export function quickParseWaybillOcr(rawText: string): ExtractedWaybillQuery {
  const cleanText = String(rawText || '').trim();
  if (!cleanText) {
    return {
      customerName: '',
      senderName: '',
      destinationTown: '',
      destinationState: '',
      parcelDescription: '',
      phoneNumber: '',
      quantity: null,
      waybillRefText: '',
      rawOcrText: '',
    };
  }

  const lines = cleanText
    .split(/[\r\n]+/)
    .map((l) => l.trim())
    .filter((l) => l.length >= 2);

  let customerName = '';
  let senderName = '';
  let phoneNumber = '';
  let parcelDescription = '';
  let quantity: number | null = null;
  let waybillRefText = '';

  const phoneMatch = cleanText.match(/(?:\+?234|0)[789][01]\d{8}/);
  if (phoneMatch) {
    phoneNumber = phoneMatch[0];
  }

  const qtyMatch = cleanText.match(/\b(\d{1,3})\s*(?:carton|cartons|bag|bags|pcs|pieces|box|boxes|pack|packs|unit|units|sack|sacks)\b/i);
  if (qtyMatch) {
    const parsedQty = parseInt(qtyMatch[1], 10);
    if (parsedQty >= 1 && parsedQty <= 999) {
      quantity = parsedQty;
    }
  }

  const refMatch = cleanText.match(/\b(?:waybill|ref|code|no\.?)[:#\s-]*([A-Z0-9]{5,8})\b/i);
  if (refMatch) {
    waybillRefText = refMatch[1].toUpperCase();
  }

  for (const line of lines) {
    const recLabel = line.match(/^(?:to|receiver|consignee|customer|name)[:\s-]+(.+)$/i);
    if (recLabel && !customerName) {
      const val = recLabel[1].trim();
      if (val.length >= 3 && !normalizeNigerianState(val)) {
        customerName = val.replace(/\b(0\d{10}|\+?234\d{10})\b/g, '').trim();
      }
    }
    const sndLabel = line.match(/^(?:from|sender|consignor)[:\s-]+(.+)$/i);
    if (sndLabel && !senderName) {
      const val = sndLabel[1].trim();
      if (val.length >= 3 && !normalizeNigerianState(val)) {
        senderName = val;
      }
    }
    const descLabel = line.match(/^(?:goods|desc|description|contents|item|items|parcel)[:\s-]+(.+)$/i);
    if (descLabel && !parcelDescription) {
      parcelDescription = descLabel[1].trim();
    }
  }

  const resolvedDest = resolveNigerianDestination({
    rawTown: '',
    rawState: '',
    fallbackText: cleanText,
  });

  // Heuristic fallback for recipient name when unlabelled (2-3 alpha words, not a Nigerian location)
  if (!customerName) {
    for (const line of lines) {
      const stripped = line.replace(/[^a-zA-Z\s.-]/g, ' ').replace(/\s+/g, ' ').trim();
      const words = stripped.split(' ').filter((w) => w.length >= 2);
      if (words.length >= 2 && words.length <= 4 && !NON_NAME_WORDS.test(stripped)) {
        const geoCheck = resolveNigerianDestination({ rawTown: stripped, rawState: '' });
        if (!geoCheck.town && !geoCheck.state) {
          customerName = stripped;
          break;
        }
      }
    }
  }

  return {
    customerName,
    senderName,
    destinationTown: resolvedDest.town,
    destinationState: resolvedDest.state,
    parcelDescription,
    phoneNumber,
    quantity,
    waybillRefText,
    rawOcrText: cleanText,
  };
}

export function previewLocalConsignmentMatches(
  query: ExtractedWaybillQuery,
  localConsignments: Consignment[],
  branches: Branch[]
): WaybillMatchResult {
  ensureLocalNigeriaGeoCache();
  return rankConsignmentMatches(query, localConsignments, branches);
}
