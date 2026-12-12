import crypto from 'crypto';
import net from 'net';
import { eq } from 'drizzle-orm';
import { db } from '../src/db/index.ts';
import { platformSettings } from '../src/db/schema.ts';

let cachedEncryptionKey: Buffer | null = null;

export function sha256Hex(raw: string | Buffer): string {
  return crypto.createHash('sha256').update(raw).digest('hex');
}

export function hmacSha256Hex(secret: string, data: string): string {
  return crypto.createHmac('sha256', secret).update(data).digest('hex');
}

export function timingSafeEqualStrings(a: string, b: string): boolean {
  const bufA = Buffer.from(String(a || ''), 'utf8');
  const bufB = Buffer.from(String(b || ''), 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function maskSecretValue(secret: string, prefixLen = 8, suffixLen = 4): string {
  const s = String(secret || '').trim();
  if (!s) return '••••';
  if (s.length <= prefixLen + suffixLen + 2) {
    return `${s.slice(0, 4)}••••`;
  }
  return `${s.slice(0, prefixLen)}••••${s.slice(-suffixLen)}`;
}

async function getEncryptionKey(): Promise<Buffer> {
  if (cachedEncryptionKey) return cachedEncryptionKey;

  const envKey = (
    process.env.STOQWISE_GATEWAY_ENCRYPTION_KEY ||
    process.env.STOQWISE_GATEWAY_SECRET ||
    ''
  ).trim();
  if (envKey.length >= 16) {
    cachedEncryptionKey = crypto.createHash('sha256').update(envKey).digest();
    return cachedEncryptionKey;
  }

  const [existing] = await db
    .select({ id: platformSettings.id, seed: platformSettings.textbeeEncryptionSeed })
    .from(platformSettings)
    .where(eq(platformSettings.id, 'global'))
    .limit(1);

  if (existing?.seed) {
    cachedEncryptionKey = crypto.createHash('sha256').update(existing.seed).digest();
    return cachedEncryptionKey;
  }

  const generatedSeed = crypto.randomBytes(32).toString('hex');
  const now = new Date().toISOString();
  if (existing) {
    await db
      .update(platformSettings)
      .set({ textbeeEncryptionSeed: generatedSeed, updatedAt: now })
      .where(eq(platformSettings.id, 'global'));
  } else {
    await db
      .insert(platformSettings)
      .values({ id: 'global', textbeeEncryptionSeed: generatedSeed, updatedAt: now })
      .onConflictDoNothing();
  }

  const [reloaded] = await db
    .select({ seed: platformSettings.textbeeEncryptionSeed })
    .from(platformSettings)
    .where(eq(platformSettings.id, 'global'))
    .limit(1);

  cachedEncryptionKey = crypto
    .createHash('sha256')
    .update(reloaded?.seed || generatedSeed)
    .digest();
  return cachedEncryptionKey;
}

export async function encryptGatewaySecret(plaintext: string): Promise<string> {
  const key = await getEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `v1:${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted.toString('hex')}`;
}

export async function decryptGatewaySecret(ciphertext: string): Promise<string> {
  const parts = String(ciphertext || '').split(':');
  if (parts.length !== 4 || parts[0] !== 'v1') {
    throw new Error('Malformed encrypted gateway secret.');
  }
  const [, ivHex, tagHex, dataHex] = parts;
  const key = await getEncryptionKey();
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'));
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  const decrypted = Buffer.concat([decipher.update(Buffer.from(dataHex, 'hex')), decipher.final()]);
  return decrypted.toString('utf8');
}

function isPrivateOrBlockedIp(ip: string): boolean {
  const clean = ip.replace(/^\[|\]$/g, '').toLowerCase();
  if (!net.isIP(clean)) return false;

  if (net.isIPv4(clean)) {
    const parts = clean.split('.').map(Number);
    if (parts.length !== 4) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true; // link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a >= 224) return true; // multicast / reserved
    return false;
  }

  // IPv6
  if (clean === '::' || clean === '::1') return true;
  if (clean.startsWith('fc') || clean.startsWith('fd')) return true; // ULA
  if (clean.startsWith('fe80:') || clean.startsWith('ff')) return true; // link-local / multicast
  if (clean.startsWith('::ffff:')) {
    return isPrivateOrBlockedIp(clean.slice(7));
  }
  return false;
}

export function validateWebhookUrl(rawUrl: string): { valid: boolean; normalizedUrl?: string; error?: string } {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) {
    return { valid: false, error: 'Webhook URL is required.' };
  }
  if (trimmed.length > 1000) {
    return { valid: false, error: 'Webhook URL exceeds maximum length (1000 characters).' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, error: 'Please enter a valid http:// or https:// webhook URL.' };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { valid: false, error: 'Only http:// and https:// webhook URLs are permitted.' };
  }
  if (parsed.username || parsed.password) {
    return { valid: false, error: 'Webhook URLs must not contain embedded credentials.' };
  }

  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal' ||
    isPrivateOrBlockedIp(host)
  ) {
    return { valid: false, error: 'Private, loopback, and metadata addresses are not allowed as webhook URLs.' };
  }

  return { valid: true, normalizedUrl: parsed.toString() };
}

export function normalizeE164Phone(rawPhone?: string | null): {
  isValid: boolean;
  e164: string;
  reason?: string;
} {
  const trimmed = String(rawPhone || '').trim();
  if (!trimmed) {
    return { isValid: false, e164: '', reason: 'Recipient phone number is required.' };
  }

  const compact = trimmed.replace(/[\s\-().]/g, '');
  const hasPlus = compact.startsWith('+');
  let digits = compact.replace(/\D/g, '');

  if (!digits) {
    return { isValid: false, e164: trimmed, reason: 'Recipient phone number contains no dialable digits.' };
  }

  if (!hasPlus && digits.startsWith('00') && digits.length > 10) {
    digits = digits.slice(2);
  } else if (!hasPlus && digits.startsWith('0') && digits.length >= 10 && digits.length <= 12) {
    digits = `234${digits.slice(1)}`;
  } else if (!hasPlus && digits.length === 10 && /^[789][01]\d{8}$/.test(digits)) {
    digits = `234${digits}`;
  } else if (/^2340[789]\d{9}$/.test(digits)) {
    digits = `234${digits.slice(4)}`;
  }

  if (digits.length < 7 || digits.length > 15) {
    return {
      isValid: false,
      e164: trimmed,
      reason: `Phone number '${trimmed}' must contain 7 to 15 dialable digits.`,
    };
  }

  return { isValid: true, e164: `+${digits}` };
}

export function estimateSmsSegmentsCount(body: string): number {
  const text = String(body || '');
  if (!text.length) return 1;
  // Detect non-GSM-7 characters
  const isUnicode = /[^\x20-\x7E\r\n£¥èéùìòÇØøÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ¤¡ÄÖÑÜ§¿äöñüà]/.test(text);
  const singleMax = isUnicode ? 70 : 160;
  const concatMax = isUnicode ? 67 : 153;
  if (text.length <= singleMax) return 1;
  return Math.ceil(text.length / concatMax);
}

export function generateGatewayApiKey(): { rawKey: string; keyPrefix: string; keyHash: string } {
  const rawKey = `stq_live_${crypto.randomBytes(24).toString('hex')}`;
  return {
    rawKey,
    keyPrefix: rawKey.slice(0, 16),
    keyHash: sha256Hex(rawKey),
  };
}

export function generateGatewayPairingCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(8);
  let part1 = '';
  let part2 = '';
  for (let i = 0; i < 4; i++) part1 += alphabet[bytes[i] % alphabet.length];
  for (let i = 4; i < 8; i++) part2 += alphabet[bytes[i] % alphabet.length];
  return `STQ-${part1}-${part2}`;
}

export function generateGatewayDeviceToken(): string {
  return `stq_dev_${crypto.randomBytes(28).toString('hex')}`;
}

export function generateWebhookSigningSecret(): string {
  return `stq_whsec_${crypto.randomBytes(24).toString('hex')}`;
}
