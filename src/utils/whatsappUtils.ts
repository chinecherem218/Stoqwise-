export interface ArrivalWhatsAppMessageInput {
  companyName: string;
  waybillCode: string;
  receiverName?: string | null;
}

export interface FormattedWhatsAppPhone {
  isValid: boolean;
  waDigits: string;
  displayPhone: string;
  reason?: string;
}

const MISSING_RECEIVER_PLACEHOLDERS = new Set([
  'to be collected',
  'to be identified',
  'to be identified upon arrival',
  'unspecified receiver',
  'unspecified',
  'not specified',
  'not provided',
  'no receiver',
  'no receiver name',
  'no name',
  'missing',
  'none',
  'nil',
  'null',
  'undefined',
  'n/a',
  'na',
  'unknown',
  'unknown receiver',
  'walk-in receiver',
  'pending',
  'receiver',
]);

export function normalizeReceiverNameForWhatsApp(rawName?: string | null): string {
  const collapsed = (rawName || '').trim().replace(/\s+/g, ' ');
  if (!collapsed) return '';
  // Reject values with no alphanumeric characters (e.g. "-", "--", "...")
  if (!/[a-zA-Z0-9\p{L}\p{N}]/u.test(collapsed)) return '';
  const normalizedKey = collapsed.toLowerCase().replace(/[.!,;:]+$/g, '').trim();
  if (!normalizedKey || MISSING_RECEIVER_PLACEHOLDERS.has(normalizedKey)) {
    return '';
  }
  return collapsed;
}

export function hasReceiverPhoneNumber(rawPhone?: string | null): boolean {
  const trimmed = (rawPhone || '').trim();
  if (!trimmed) return false;
  const lower = trimmed.toLowerCase();
  if (lower === 'not provided' || lower === 'no phone') return false;
  return trimmed.replace(/\D/g, '').length > 0;
}

export function buildConsignmentArrivalWhatsAppMessage({
  companyName,
  waybillCode,
  receiverName,
}: ArrivalWhatsAppMessageInput): string {
  const cleanReceiver = normalizeReceiverNameForWhatsApp(receiverName);
  const cleanCompany = (companyName || '').trim() || 'our transport office';
  const cleanWaybill = (waybillCode || '').trim();

  const greeting = cleanReceiver ? `Hello ${cleanReceiver},` : 'Hello,';

  return `${greeting}

Your parcel has arrived at ${cleanCompany}.

Your waybill number is ${cleanWaybill}.

Please present this code when collecting your parcel.

Thank you for choosing us.`;
}

export function formatPhoneForWhatsApp(rawPhone?: string | null): FormattedWhatsAppPhone {
  const trimmed = (rawPhone || '').trim();
  if (!trimmed) {
    return {
      isValid: false,
      waDigits: '',
      displayPhone: '',
      reason: 'Receiver phone number is missing on this consignment.',
    };
  }

  // Strip formatting spaces, dashes, brackets, dots while keeping leading '+' check
  const compact = trimmed.replace(/[\s\-().]/g, '');
  const hasLeadingPlus = compact.startsWith('+');
  let digits = compact.replace(/\D/g, '');

  if (!digits) {
    return {
      isValid: false,
      waDigits: '',
      displayPhone: trimmed,
      reason: 'Receiver phone number contains no dialable digits.',
    };
  }

  // Handle international "00" dialing prefix (e.g. 0023480...)
  if (!hasLeadingPlus && digits.startsWith('00') && digits.length > 10) {
    digits = digits.slice(2);
  }

  // Normalize Nigerian local mobile/landline format (080..., 081..., 070..., 090..., 091..., etc.)
  if (!hasLeadingPlus && digits.startsWith('0') && digits.length === 11) {
    digits = `234${digits.slice(1)}`;
  } else if (!hasLeadingPlus && digits.startsWith('0') && digits.length >= 10 && digits.length <= 12) {
    digits = `234${digits.slice(1)}`;
  } else if (!hasLeadingPlus && digits.length === 10 && /^[789][01]\d{8}$/.test(digits)) {
    // Handles 10-digit Nigerian number stored without leading zero (e.g. 8031234567)
    digits = `234${digits}`;
  } else if (/^2340[789]\d{9}$/.test(digits)) {
    // Handles common Nigerian "+234 080..." entry typo by stripping the extra trunk zero
    digits = `234${digits.slice(4)}`;
  }

  // Standard E.164 requires between 7 and 15 digits
  if (digits.length < 7 || digits.length > 15) {
    return {
      isValid: false,
      waDigits: '',
      displayPhone: trimmed,
      reason: 'Receiver phone number appears incomplete or invalid for WhatsApp.',
    };
  }

  return {
    isValid: true,
    waDigits: digits,
    displayPhone: `+${digits}`,
  };
}

export function buildWhatsAppDirectUrl(waDigits: string, message: string): string {
  const cleanDigits = (waDigits || '').replace(/\D/g, '');
  return `https://wa.me/${cleanDigits}?text=${encodeURIComponent(message)}`;
}
