import { Branch, Consignment } from '../src/types.ts';
import {
  normalizeGeoText,
  normalizeNigerianState,
  resolveNigerianDestination,
} from './nigeriaGeography.ts';

export interface ExtractedWaybillQuery {
  customerName: string;
  senderName?: string;
  destinationTown: string;
  destinationState: string;
  parcelDescription: string;
  phoneNumber?: string;
  quantity?: number | null;
  waybillRefText?: string;
  rawOcrText?: string;
  uncertainFields?: string[];
  warnings?: string[];
}

export interface MatchedParcelCandidate {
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
  breakdown: {
    nameScore: number;
    townScore: number;
    stateScore: number;
    descriptionScore: number;
    extraScore: number;
  };
}

export interface WaybillMatchResult {
  matches: MatchedParcelCandidate[];
  needsDisambiguation: boolean;
  isUncertain: boolean;
  summaryMessage: string;
}

const HONORIFICS = new Set([
  'mr',
  'mrs',
  'ms',
  'miss',
  'dr',
  'prof',
  'engr',
  'chief',
  'alhaji',
  'alhaja',
  'pastor',
  'rev',
  'pst',
  'hon',
  'sir',
  'madam',
  'bro',
  'sis',
  'mallam',
  'mall',
  'elder',
  'prince',
  'princess',
]);

const DESC_STOPWORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'from',
  'into',
  'onto',
  'parcel',
  'parcels',
  'goods',
  'item',
  'items',
  'bag',
  'bags',
  'carton',
  'cartons',
  'box',
  'boxes',
  'pack',
  'packs',
  'pcs',
  'piece',
  'pieces',
  'unit',
  'units',
  'sack',
  'sacks',
  'nylon',
  'ghana',
  'must',
  'go',
  'of',
  'to',
  'in',
  'on',
  'a',
  'an',
  'general',
  'unspecified',
]);

function cleanAlphaTokens(input: string, dropHonorifics = false): string[] {
  return String(input || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length > 0 && (!dropHonorifics || !HONORIFICS.has(t)));
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const dp: number[] = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = i - 1;
    dp[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const temp = dp[j];
      if (a[i - 1] === b[j - 1]) {
        dp[j] = prev;
      } else {
        dp[j] = Math.min(prev, dp[j], dp[j - 1]) + 1;
      }
      prev = temp;
    }
  }
  return dp[b.length];
}

function stringSimilarity(a: string, b: string): number {
  const s1 = a.trim().toLowerCase();
  const s2 = b.trim().toLowerCase();
  if (!s1 || !s2) return 0;
  if (s1 === s2) return 1;
  const maxLen = Math.max(s1.length, s2.length);
  if (maxLen === 0) return 1;
  return Math.max(0, 1 - levenshtein(s1, s2) / maxLen);
}

function computeNameSimilarity(queryName: string, recordName: string): {
  ratio: number;
  isExact: boolean;
  isPartialSingleToken: boolean;
} {
  const qTokens = cleanAlphaTokens(queryName, true);
  const rTokens = cleanAlphaTokens(recordName, true);
  if (qTokens.length === 0 || rTokens.length === 0) {
    return { ratio: 0, isExact: false, isPartialSingleToken: false };
  }

  const qJoined = qTokens.join(' ');
  const rJoined = rTokens.join(' ');
  if (qJoined === rJoined) {
    return { ratio: 1, isExact: true, isPartialSingleToken: false };
  }

  // Order-insensitive exact match ("Okafor John" vs "John Okafor")
  const qSorted = [...qTokens].sort().join(' ');
  const rSorted = [...rTokens].sort().join(' ');
  if (qSorted === rSorted) {
    return { ratio: 0.97, isExact: true, isPartialSingleToken: false };
  }

  // Check token-by-token best pairing (handles initials like "J. Okafor" or slight OCR typos like "Okaf0r")
  let matchedCount = 0;
  let totalTokenScore = 0;
  const usedR = new Set<number>();

  for (const qt of qTokens) {
    let bestIdx = -1;
    let bestScore = 0;
    for (let i = 0; i < rTokens.length; i++) {
      if (usedR.has(i)) continue;
      const rt = rTokens[i];
      let sc = 0;
      if (qt === rt) {
        sc = 1;
      } else if (qt.length === 1 && rt.startsWith(qt)) {
        sc = 0.78;
      } else if (rt.length === 1 && qt.startsWith(rt)) {
        sc = 0.78;
      } else if (qt.length >= 3 && rt.length >= 3) {
        const sim = stringSimilarity(qt, rt);
        if (sim >= 0.75) sc = sim * 0.95;
      }
      if (sc > bestScore) {
        bestScore = sc;
        bestIdx = i;
      }
    }
    if (bestIdx >= 0 && bestScore >= 0.7) {
      usedR.add(bestIdx);
      matchedCount += 1;
      totalTokenScore += bestScore;
    }
  }

  const maxTokens = Math.max(qTokens.length, rTokens.length);
  const wholeSim = stringSimilarity(qJoined, rJoined);
  const tokenCoverageRatio = totalTokenScore / maxTokens;
  const ratio = Math.max(wholeSim * 0.9, tokenCoverageRatio);

  const isPartialSingleToken =
    matchedCount === 1 && (qTokens.length >= 2 || rTokens.length >= 2) && ratio < 0.75;

  return { ratio, isExact: false, isPartialSingleToken };
}

function normalizePhoneDigits(phone?: string | null): string {
  const digits = String(phone || '').replace(/\D+/g, '');
  if (digits.length < 7) return '';
  if (digits.startsWith('234') && digits.length >= 13) {
    return digits.slice(-10);
  }
  if (digits.startsWith('0') && digits.length === 11) {
    return digits.slice(-10);
  }
  return digits.slice(-9);
}

function computeDescriptionSimilarity(queryDesc: string, recordDesc: string): {
  score: number;
  matchedTerms: string[];
} {
  const qTokens = cleanAlphaTokens(queryDesc, false).filter((t) => t.length >= 2 && !DESC_STOPWORDS.has(t));
  const rTokens = cleanAlphaTokens(recordDesc, false).filter((t) => t.length >= 2 && !DESC_STOPWORDS.has(t));
  if (qTokens.length === 0 || rTokens.length === 0) {
    return { score: 0, matchedTerms: [] };
  }

  const matchedTerms: string[] = [];
  let hits = 0;

  for (const qt of qTokens) {
    let best = 0;
    for (const rt of rTokens) {
      if (qt === rt || (qt.length >= 4 && (rt.startsWith(qt) || qt.startsWith(rt)))) {
        best = 1;
        break;
      }
      if (qt.length >= 4 && rt.length >= 4) {
        const sim = stringSimilarity(qt, rt);
        if (sim >= 0.78 && sim > best) {
          best = sim;
        }
      }
    }
    if (best >= 0.78) {
      hits += best;
      matchedTerms.push(qt);
    }
  }

  if (hits === 0) {
    const overall = stringSimilarity(qTokens.join(' '), rTokens.join(' '));
    if (overall >= 0.6) {
      return { score: Math.round(overall * 14), matchedTerms: [] };
    }
    return { score: 0, matchedTerms: [] };
  }

  const denom = Math.max(1, Math.min(qTokens.length, rTokens.length) + 0.5);
  const ratio = Math.min(1, hits / denom);
  return {
    score: Math.round(ratio * 14),
    matchedTerms: Array.from(new Set(matchedTerms)),
  };
}

export function rankConsignmentMatches(
  query: ExtractedWaybillQuery,
  consignments: Consignment[],
  branches: Branch[]
): WaybillMatchResult {
  const branchMap = new Map<string, Branch>();
  for (const b of branches) {
    branchMap.set(b.id, b);
  }

  const normalizedQueryDest = resolveNigerianDestination({
    rawTown: query.destinationTown,
    rawState: query.destinationState,
  });

  const qTownNorm = normalizeGeoText(normalizedQueryDest.town || query.destinationTown);
  const qStateNorm = normalizeNigerianState(normalizedQueryDest.state || query.destinationState);
  const qCustomer = (query.customerName || '').trim();
  const qSender = (query.senderName || '').trim();
  const qDesc = (query.parcelDescription || '').trim();
  const qPhoneNorm = normalizePhoneDigits(query.phoneNumber);
  const qWaybillRef = (query.waybillRefText || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');

  const hasAnySignal =
    Boolean(qCustomer) ||
    Boolean(qSender) ||
    Boolean(qTownNorm) ||
    Boolean(qStateNorm) ||
    Boolean(qDesc) ||
    Boolean(qPhoneNorm) ||
    Boolean(qWaybillRef);

  if (!hasAnySignal) {
    return {
      matches: [],
      needsDisambiguation: false,
      isUncertain: true,
      summaryMessage:
        'No identifying waybill details were detected. Capture a clearer image or enter the customer name or destination manually.',
    };
  }

  const candidates: MatchedParcelCandidate[] = [];

  for (const c of consignments) {
    const destBranch = c.destinationBranchId ? branchMap.get(c.destinationBranchId) : undefined;
    const handlingBranch = c.branchId ? branchMap.get(c.branchId) : undefined;

    const recordDest = resolveNigerianDestination({
      rawTown: c.toCity || '',
      rawState: destBranch?.state || '',
      fallbackText: [destBranch?.name, destBranch?.address, c.toCity].filter(Boolean).join(', '),
    });

    const rTownNorm = normalizeGeoText(recordDest.town || c.toCity || '');
    const rStateNorm =
      recordDest.state ||
      normalizeNigerianState(destBranch?.state) ||
      (!c.toCity && handlingBranch ? normalizeNigerianState(handlingBranch.state) : '');

    const matchReasons: string[] = [];
    const conflicts: string[] = [];

    // 1. Name Similarity (receiverName prioritized, senderName also checked)
    let nameScore = 0;
    let matchedCustomerRole: 'receiver' | 'sender' | 'both' | 'none' = 'none';
    const recName = (c.receiverName || '').trim();
    const sndName = (c.senderName || '').trim();

    const recvSim =
      qCustomer && recName && recName.toLowerCase() !== 'unspecified receiver'
        ? computeNameSimilarity(qCustomer, recName)
        : { ratio: 0, isExact: false, isPartialSingleToken: false };

    const sendAsCustomerSim =
      qCustomer && sndName && sndName.toLowerCase() !== 'walk-in consignor'
        ? computeNameSimilarity(qCustomer, sndName)
        : { ratio: 0, isExact: false, isPartialSingleToken: false };

    const explicitSenderSim =
      qSender && sndName && sndName.toLowerCase() !== 'walk-in consignor'
        ? computeNameSimilarity(qSender, sndName)
        : { ratio: 0, isExact: false, isPartialSingleToken: false };

    if (recvSim.ratio >= 0.45 || sendAsCustomerSim.ratio >= 0.55 || explicitSenderSim.ratio >= 0.55) {
      const bestRecvPts = Math.round(recvSim.ratio * 36);
      const bestSendPts = Math.round(Math.max(sendAsCustomerSim.ratio * 28, explicitSenderSim.ratio * 30));

      if (bestRecvPts >= bestSendPts) {
        nameScore = bestRecvPts;
        matchedCustomerRole =
          explicitSenderSim.ratio >= 0.65 && bestRecvPts > 0 ? 'both' : 'receiver';
        if (recvSim.isPartialSingleToken) {
          matchReasons.push(`Partial receiver name match (${recName})`);
        } else {
          matchReasons.push(`Receiver name matched (${recName})`);
        }
      } else {
        nameScore = bestSendPts;
        matchedCustomerRole = 'sender';
        matchReasons.push(`Sender name matched (${sndName})`);
      }

      if (explicitSenderSim.ratio >= 0.65 && matchedCustomerRole === 'receiver') {
        nameScore = Math.min(40, nameScore + 6);
        matchedCustomerRole = 'both';
      }
    }

    // 2. Destination Town / City Match
    let townScore = 0;
    if (qTownNorm && rTownNorm) {
      if (qTownNorm === rTownNorm) {
        townScore = 28;
        matchReasons.push(`Destination town matched (${recordDest.town || c.toCity})`);
      } else if (qTownNorm.includes(rTownNorm) || rTownNorm.includes(qTownNorm)) {
        townScore = 22;
        matchReasons.push(`Destination area matched (${recordDest.town || c.toCity})`);
      } else {
        const tSim = stringSimilarity(qTownNorm, rTownNorm);
        if (tSim >= 0.78) {
          townScore = Math.round(tSim * 25);
          matchReasons.push(`Destination town close match (${recordDest.town || c.toCity})`);
        } else {
          townScore = -16;
          conflicts.push(
            `Destination town differs (Record: ${c.toCity || recordDest.town}, Waybill: ${normalizedQueryDest.town || query.destinationTown})`
          );
        }
      }
    }

    // 3. Destination State Match
    let stateScore = 0;
    if (qStateNorm && rStateNorm) {
      if (qStateNorm === rStateNorm) {
        stateScore = 18;
        matchReasons.push(`State matched (${rStateNorm})`);
      } else {
        stateScore = -14;
        conflicts.push(`State differs (Record: ${rStateNorm}, Waybill: ${qStateNorm})`);
      }
    }

    // 4. Parcel Description Match
    let descriptionScore = 0;
    if (qDesc && c.description) {
      const descMatch = computeDescriptionSimilarity(qDesc, c.description);
      if (descMatch.score > 0) {
        descriptionScore = descMatch.score;
        matchReasons.push(
          descMatch.matchedTerms.length > 0
            ? `Parcel description matched (${descMatch.matchedTerms.slice(0, 3).join(', ')})`
            : `Parcel description similar`
        );
      }
    }

    // 5. Supporting Identifiers (Phone, Quantity, Printed/Written Waybill Code Text)
    let extraScore = 0;
    if (qPhoneNorm) {
      const recPhone = normalizePhoneDigits(c.receiverPhone);
      const sndPhone = normalizePhoneDigits(c.senderPhone);
      if ((recPhone && recPhone === qPhoneNorm) || (sndPhone && sndPhone === qPhoneNorm)) {
        extraScore += 22;
        matchReasons.push(`Phone number matched`);
      }
    }

    if (typeof query.quantity === 'number' && query.quantity >= 1) {
      if (c.parcelCount === query.quantity || c.remainingCount === query.quantity) {
        extraScore += 4;
        matchReasons.push(`Quantity matched (${query.quantity})`);
      }
    }

    if (qWaybillRef && qWaybillRef.length >= 5 && c.code.toUpperCase() === qWaybillRef) {
      extraScore += 26;
      matchReasons.push(`Written/printed waybill number matched (${c.code})`);
    }

    let rawTotal = nameScore + townScore + stateScore + descriptionScore + extraScore;

    // Crucial Safeguard: Name alone (without town/state/description/phone/ref corroboration)
    // must NEVER pretend to be a high-confidence match because two customers can have the same name!
    const hasNonNameSupport =
      townScore > 0 || stateScore > 0 || descriptionScore >= 5 || extraScore >= 10;
    if (!hasNonNameSupport && nameScore > 0) {
      rawTotal = Math.min(rawTotal, 54);
      conflicts.push('Matched on customer name only — verify destination or description');
    }

    const confidence = Math.max(0, Math.min(99, Math.round(rawTotal)));

    // Keep candidates with meaningful signal
    const hasPositiveMatch =
      nameScore >= 16 ||
      townScore >= 20 ||
      extraScore >= 20 ||
      (stateScore > 0 && descriptionScore >= 8) ||
      confidence >= 32;

    if (!hasPositiveMatch || confidence < 24) continue;

    const confidenceLevel: 'high' | 'medium' | 'low' =
      confidence >= 80 && conflicts.length === 0
        ? 'high'
        : confidence >= 52
        ? 'medium'
        : 'low';

    candidates.push({
      consignment: c,
      confidence,
      confidenceLevel,
      matchedCustomerRole,
      resolvedDestination: {
        town: recordDest.town || c.toCity || '',
        state: rStateNorm || '',
        display:
          recordDest.display ||
          (c.toCity && rStateNorm ? `${c.toCity}, ${rStateNorm} State` : c.toCity || rStateNorm || 'Not specified'),
      },
      matchReasons,
      conflicts,
      breakdown: {
        nameScore,
        townScore,
        stateScore,
        descriptionScore,
        extraScore,
      },
    });
  }

  candidates.sort((a, b) => {
    if (b.confidence !== a.confidence) return b.confidence - a.confidence;
    if (a.conflicts.length !== b.conflicts.length) return a.conflicts.length - b.conflicts.length;
    return (b.consignment.updatedAt || b.consignment.createdAt).localeCompare(
      a.consignment.updatedAt || a.consignment.createdAt
    );
  });

  const topMatches = candidates.slice(0, 8);
  const top = topMatches[0];
  const second = topMatches[1];

  const isSingleConfident =
    topMatches.length === 1 &&
    top.confidence >= 80 &&
    top.conflicts.length === 0;

  const isClearWinner =
    top &&
    top.confidence >= 84 &&
    top.conflicts.length === 0 &&
    (!second || top.confidence - second.confidence >= 18);

  const needsDisambiguation =
    topMatches.length > 1 && (!isClearWinner || (second && second.confidence >= 52));

  const isUncertain =
    topMatches.length === 0 || (!isSingleConfident && !isClearWinner) || needsDisambiguation;

  let summaryMessage = '';
  if (topMatches.length === 0) {
    summaryMessage =
      'No existing STOQWISE parcel matched those extracted details. Edit any field below to refine your search.';
  } else if (needsDisambiguation) {
    summaryMessage = `${topMatches.length} possible parcels found. Review destination, description, and status before opening a record.`;
  } else if (isUncertain) {
    summaryMessage = `Top candidate (${top.confidence}% confidence) has incomplete confirmation — please verify details before opening.`;
  } else {
    summaryMessage = `Strong match identified for waybill ${top.consignment.code} (${top.confidence}% confidence).`;
  }

  return {
    matches: topMatches,
    needsDisambiguation,
    isUncertain,
    summaryMessage,
  };
}
