/**
 * Consignment Code Generator & Vehicle Number Validator
 * STOQWISE Waybill Code Rules:
 * - Newly generated waybill codes are strictly 6 characters long, supporting digits and 1 or 2 letters:
 *   - Tier 1: 6 numeric digits (e.g. 583219)
 *   - Tier 2: 5 digits + 1 letter (e.g. 58321A or A58321)
 *   - Tier 3: 4 digits + 2 letters (e.g. AB5832 or 5832AB)
 * - Existing legacy waybill codes (e.g. 5-digit '79666') remain valid for World Search lookups.
 */

const UPPERCASE_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; // Exclude I and O to prevent confusion with 1 and 0
const DIGITS = '0123456789';

export function isValidConsignmentCode(code: string): boolean {
  if (!code || typeof code !== 'string') return false;
  const trimmed = code.trim().toUpperCase();

  // Primary 6-character rule (6 digits, or 5 digits + 1 letter, or 4 digits + 2 letters, or legacy 6-char alphanumeric)
  if (/^[A-Z0-9]{6}$/.test(trimmed)) return true;

  // Legacy 5-digit codes (preserves lookup compatibility for existing records like 79666)
  if (/^[0-9]{5}$/.test(trimmed)) return true;

  // Legacy tiered formats
  if (/^[A-Z]{2}[0-9]{3}$/.test(trimmed)) return true;
  if (/^[A-Z]{4}[0-9]{1}$/.test(trimmed)) return true;
  if (/^[A-Z]{5}[0-9]{1,2}$/.test(trimmed)) return true;

  return false;
}

function randomLetters(count: number): string {
  let res = '';
  for (let i = 0; i < count; i++) {
    res += UPPERCASE_LETTERS[Math.floor(Math.random() * UPPERCASE_LETTERS.length)];
  }
  return res;
}

function randomDigits(count: number): string {
  let res = '';
  for (let i = 0; i < count; i++) {
    res += DIGITS[Math.floor(Math.random() * DIGITS.length)];
  }
  return res;
}

export function generateConsignmentCode(existingCodes: Set<string>, parcelCount: number = 1): string {
  // Tier 1: 6 numeric digits for single parcel, or 5 digits + 1 letter when multi-parcel
  if (parcelCount <= 1) {
    for (let i = 0; i < 5000; i++) {
      const candidate = randomDigits(6);
      if (!existingCodes.has(candidate)) {
        return candidate;
      }
    }
  } else {
    for (let i = 0; i < 5000; i++) {
      const candidate = `${randomDigits(5)}${randomLetters(1)}`;
      if (!existingCodes.has(candidate)) {
        return candidate;
      }
    }
  }

  // Tier 2: 5 digits + 1 letter (all parcel counts)
  for (let i = 0; i < 4000; i++) {
    const candidate = Math.random() < 0.5
      ? `${randomDigits(5)}${randomLetters(1)}`
      : `${randomLetters(1)}${randomDigits(5)}`;
    if (!existingCodes.has(candidate)) {
      return candidate;
    }
  }

  // Tier 3: 4 digits + 2 letters (all parcel counts)
  for (let i = 0; i < 4000; i++) {
    const candidate = Math.random() < 0.5
      ? `${randomLetters(2)}${randomDigits(4)}`
      : `${randomDigits(4)}${randomLetters(2)}`;
    if (!existingCodes.has(candidate)) {
      return candidate;
    }
  }

  // Fallback 6-character code
  const t = Date.now().toString().slice(-4);
  return `${randomLetters(2)}${t}`;
}

/**
 * Dynamic Company Code Generator based on company registration
 */
export function generateCompanyCode(companyName: string, existingCodes: Set<string>): string {
  if (!companyName || typeof companyName !== 'string') {
    return 'CMP-' + Math.floor(100 + Math.random() * 900);
  }

  const clean = companyName
    .replace(/[^\w\s]/gi, ' ')
    .trim();

  const words = clean
    .split(/\s+/)
    .filter((w) => {
      const lower = w.toLowerCase();
      return (
        lower.length > 0 &&
        !['ltd', 'limited', 'plc', 'logistics', 'transport', 'express', 'motors', 'services', 'co', 'company', 'mass', 'transit', 'group', 'global', 'nigeria', 'intl', 'international'].includes(lower)
      );
    });

  let prefix = '';
  if (words.length >= 2) {
    prefix = words.slice(0, 4).map((w) => w[0].toUpperCase()).join('');
  }

  if (!prefix || prefix.length < 2) {
    const rawWord = clean.replace(/\s+/g, '').toUpperCase();
    prefix = rawWord.slice(0, Math.min(4, Math.max(3, rawWord.length)));
  }

  if (prefix.length < 2) {
    prefix = 'TRN';
  }

  const candidate1 = `${prefix}-NG`.toUpperCase();
  if (!existingCodes.has(candidate1)) {
    return candidate1;
  }

  for (let i = 0; i < 30; i++) {
    const num = Math.floor(100 + Math.random() * 900);
    const candidate2 = `${prefix}-${num}`.toUpperCase();
    if (!existingCodes.has(candidate2)) {
      return candidate2;
    }
  }

  return `${prefix}-${Date.now().toString().slice(-4)}`;
}

/**
 * Vehicle and Bus Number Validation
 */
export function isValidVehicleNumber(vehicleNumber: string): { valid: boolean; error?: string } {
  if (!vehicleNumber || typeof vehicleNumber !== 'string') {
    return { valid: false, error: 'Vehicle number is required' };
  }

  const trimmed = vehicleNumber.trim().toUpperCase();
  if (trimmed.length < 2 || trimmed.length > 15) {
    return { valid: false, error: 'Vehicle number must be between 2 and 15 characters' };
  }

  const pattern = /^[A-Z0-9]{1,6}([- ][A-Z0-9]{1,6}){0,4}$/;
  if (!pattern.test(trimmed)) {
    return {
      valid: false,
      error: 'Invalid vehicle number format. Use numbers, hyphens, and letters (e.g., KTU-492XA or BUS-04).',
    };
  }

  return { valid: true };
}
