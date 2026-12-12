import crypto from 'crypto';
import dns from 'dns/promises';
import fs from 'fs';
import net from 'net';
import path from 'path';
import JSZip from 'jszip';
import { and, desc, eq, gte, inArray, isNull, lte, ne, or, sql } from 'drizzle-orm';
import { db, pool } from '../src/db/index.ts';
import {
  gwApiKeys,
  gwAppReleases,
  gwAuditLogs,
  gwDevices,
  gwMessageAttempts,
  gwMessages,
  gwPairingSessions,
  gwUsageDaily,
  gwUsers,
  gwWebhookDeliveries,
  gwWebhooks,
} from '../src/db/schema.ts';
import { adminAuth } from '../src/lib/firebase-admin.ts';
import type {
  GwApiKeyRecord,
  GwAuditLogRecord,
  GwDeviceRecord,
  GwDeviceStatus,
  GwMessageAttemptRecord,
  GwMessageRecord,
  GwMessageStatus,
  GwReleaseStatusPayload,
  GwSimSlotInfo,
  GwUsageDayPoint,
  GwUserAccount,
  GwWebhookDeliveryRecord,
  GwWebhookRecord,
} from '../src/types.ts';
import {
  decryptGatewaySecret,
  encryptGatewaySecret,
  estimateSmsSegmentsCount,
  generateGatewayApiKey,
  generateGatewayDeviceToken,
  generateGatewayPairingCode,
  generateWebhookSigningSecret,
  hmacSha256Hex,
  normalizeE164Phone,
  sha256Hex,
  timingSafeEqualStrings,
  validateWebhookUrl,
} from './gatewaySecurity.ts';
import {
  getGithubLatestVerifiedReleases,
  type GithubVerifiedAppRelease,
} from './githubReleaseService.ts';

const HEARTBEAT_ONLINE_WINDOW_MS = 3 * 60 * 1000;
const PAIRING_SESSION_TTL_MS = 10 * 60 * 1000;
const MESSAGE_LEASE_DURATION_MS = 120 * 1000;
const DEFAULT_PACKAGE_ID = 'com.stoqwise.smsgateway';
const MAIN_APP_PACKAGE_ID = 'com.stoqwise.app';
const SUPPORTED_PACKAGE_IDS = new Set([DEFAULT_PACKAGE_ID, MAIN_APP_PACKAGE_ID]);
const MIN_ANDROID_VERSION = 'Android 7.0+ (API 24)';
const SOURCE_ZIP_FILENAME = 'stoqwise-android-gateway-source.zip';

const RELEASES_DIR = path.resolve(process.cwd(), 'data', 'gateway-releases');
const ANDROID_SOURCE_DIR = path.resolve(process.cwd(), 'android-gateway');
const SOURCE_ZIP_PATH = path.resolve(RELEASES_DIR, SOURCE_ZIP_FILENAME);

function ensureReleasesDir() {
  if (!fs.existsSync(RELEASES_DIR)) {
    fs.mkdirSync(RELEASES_DIR, { recursive: true });
  }
}

function isConfinedPath(candidatePath: string): boolean {
  const resolved = path.resolve(candidatePath);
  return resolved.startsWith(RELEASES_DIR + path.sep);
}

function getTodayDateKey(): string {
  return new Date().toISOString().slice(0, 10);
}

function computeDeviceEffectiveOnline(row: typeof gwDevices.$inferSelect): boolean {
  if (row.status === 'disconnected' || row.status === 'paused' || row.status === 'offline') {
    return false;
  }
  if (!row.lastHeartbeatAt) return false;
  const ms = new Date(row.lastHeartbeatAt).getTime();
  if (Number.isNaN(ms)) return false;
  return Date.now() - ms <= HEARTBEAT_ONLINE_WINDOW_MS;
}

function mapUser(row: typeof gwUsers.$inferSelect): GwUserAccount {
  return {
    id: row.id,
    firebaseUid: row.firebaseUid,
    email: row.email,
    fullName: row.fullName,
    emailVerified: row.emailVerified,
    role: row.role as 'user' | 'admin',
    status: row.status as 'active' | 'suspended',
    rateLimitPerMinute: row.rateLimitPerMinute,
    dailySmsLimit: row.dailySmsLimit,
    maxDevices: row.maxDevices,
    webhookMaxRetries: row.webhookMaxRetries,
    lastLoginAt: row.lastLoginAt ?? undefined,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapDevice(row: typeof gwDevices.$inferSelect): GwDeviceRecord {
  const effectiveOnline = computeDeviceEffectiveOnline(row);
  let derivedStatus = row.status as GwDeviceStatus;
  if (derivedStatus === 'online' && !effectiveOnline) {
    derivedStatus = 'offline';
  }
  return {
    id: row.id,
    accountId: row.accountId,
    deviceName: row.deviceName,
    deviceModel: row.deviceModel ?? undefined,
    manufacturer: row.manufacturer ?? undefined,
    androidVersion: row.androidVersion ?? undefined,
    appVersion: row.appVersion ?? undefined,
    simSlots: Array.isArray(row.simSlots) ? row.simSlots : [],
    selectedSimSlot: row.selectedSimSlot,
    status: derivedStatus,
    effectiveOnline,
    isDefault: row.isDefault,
    smsPermissionGranted: row.smsPermissionGranted,
    phonePermissionGranted: row.phonePermissionGranted,
    batteryOptimizationIgnored: row.batteryOptimizationIgnored,
    batteryLevel: row.batteryLevel ?? undefined,
    networkType: row.networkType ?? undefined,
    lastHeartbeatAt: row.lastHeartbeatAt ?? undefined,
    lastSentAt: row.lastSentAt ?? undefined,
    lastError: row.lastError ?? undefined,
    pairedAt: row.pairedAt,
    disconnectedAt: row.disconnectedAt ?? undefined,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapApiKey(row: typeof gwApiKeys.$inferSelect): GwApiKeyRecord {
  return {
    id: row.id,
    accountId: row.accountId,
    name: row.name,
    keyPrefix: row.keyPrefix,
    scopes: Array.isArray(row.scopes) ? row.scopes : [],
    rateLimitPerMinute: row.rateLimitPerMinute,
    isActive: row.isActive,
    lastUsedAt: row.lastUsedAt ?? undefined,
    revokedAt: row.revokedAt ?? undefined,
    createdAt: row.createdAt,
  };
}

function mapMessage(row: typeof gwMessages.$inferSelect): GwMessageRecord {
  return {
    id: row.id,
    accountId: row.accountId,
    apiKeyId: row.apiKeyId ?? undefined,
    deviceId: row.deviceId ?? undefined,
    deviceName: row.deviceName ?? undefined,
    requestedDeviceId: row.requestedDeviceId ?? undefined,
    simSlotUsed: row.simSlotUsed ?? undefined,
    simCarrier: row.simCarrier ?? undefined,
    recipient: row.recipient,
    message: row.message,
    segments: row.segments,
    idempotencyKey: row.idempotencyKey,
    status: row.status as GwMessageStatus,
    deliveryConfirmed: row.deliveryConfirmed,
    deliveredAt: row.deliveredAt ?? undefined,
    attemptCount: row.attemptCount,
    maxRetries: row.maxRetries,
    leaseExpiresAt: row.leaseExpiresAt ?? undefined,
    nextAttemptAt: row.nextAttemptAt ?? undefined,
    failureReason: row.failureReason ?? undefined,
    sourceApp: row.sourceApp,
    externalReference: row.externalReference ?? undefined,
    submittedAt: row.submittedAt,
    sentAt: row.sentAt ?? undefined,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapAttempt(row: typeof gwMessageAttempts.$inferSelect): GwMessageAttemptRecord {
  return {
    id: row.id,
    messageId: row.messageId,
    deviceId: row.deviceId ?? undefined,
    deviceName: row.deviceName ?? undefined,
    attemptNumber: row.attemptNumber,
    status: row.status,
    errorCode: row.errorCode ?? undefined,
    errorMessage: row.errorMessage ?? undefined,
    carrierHandoffRaw: row.carrierHandoffRaw ?? undefined,
    createdAt: row.createdAt,
    completedAt: row.completedAt ?? undefined,
  };
}

function mapWebhook(row: typeof gwWebhooks.$inferSelect): GwWebhookRecord {
  return {
    id: row.id,
    accountId: row.accountId,
    url: row.url,
    secretPrefix: row.secretPrefix,
    events: Array.isArray(row.events) ? row.events : [],
    isActive: row.isActive,
    lastTriggeredAt: row.lastTriggeredAt ?? undefined,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapWebhookDelivery(row: typeof gwWebhookDeliveries.$inferSelect): GwWebhookDeliveryRecord {
  return {
    id: row.id,
    webhookId: row.webhookId,
    eventId: row.eventId,
    eventType: row.eventType,
    status: row.status,
    attemptCount: row.attemptCount,
    maxAttempts: row.maxAttempts,
    nextRetryAt: row.nextRetryAt ?? undefined,
    responseStatus: row.responseStatus ?? undefined,
    responseBody: row.responseBody ?? undefined,
    errorMessage: row.errorMessage ?? undefined,
    createdAt: row.createdAt,
    deliveredAt: row.deliveredAt ?? undefined,
  };
}

function mapAuditLog(row: typeof gwAuditLogs.$inferSelect): GwAuditLogRecord {
  return {
    id: row.id,
    actorType: row.actorType,
    actorLabel: row.actorLabel,
    action: row.action,
    targetType: row.targetType,
    targetId: row.targetId,
    details: row.details,
    createdAt: row.createdAt,
  };
}

async function writeAuditLog(params: {
  accountId: string;
  actorType: string;
  actorLabel: string;
  action: string;
  targetType: string;
  targetId: string;
  details: string;
}) {
  await db.insert(gwAuditLogs).values({
    id: `gwaud_${crypto.randomUUID()}`,
    accountId: params.accountId,
    actorType: params.actorType,
    actorLabel: params.actorLabel,
    action: params.action,
    targetType: params.targetType,
    targetId: params.targetId,
    details: params.details,
    createdAt: new Date().toISOString(),
  });
}

async function incrementUsageDaily(
  accountId: string,
  deltas: { submitted?: number; sent?: number; failed?: number; segments?: number }
) {
  const dateKey = getTodayDateKey();
  const now = new Date().toISOString();
  const submitted = deltas.submitted || 0;
  const sent = deltas.sent || 0;
  const failed = deltas.failed || 0;
  const segments = deltas.segments || 0;

  await db
    .insert(gwUsageDaily)
    .values({
      id: `gwuse_${crypto.randomUUID()}`,
      accountId,
      dateKey,
      submittedCount: submitted,
      sentCount: sent,
      failedCount: failed,
      segmentsCount: segments,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [gwUsageDaily.accountId, gwUsageDaily.dateKey],
      set: {
        submittedCount: sql`${gwUsageDaily.submittedCount} + ${submitted}`,
        sentCount: sql`${gwUsageDaily.sentCount} + ${sent}`,
        failedCount: sql`${gwUsageDaily.failedCount} + ${failed}`,
        segmentsCount: sql`${gwUsageDaily.segmentsCount} + ${segments}`,
        updatedAt: now,
      },
    });
}

async function assertHostnameNotPrivate(rawUrl: string): Promise<void> {
  const parsed = new URL(rawUrl);
  const host = parsed.hostname;
  if (net.isIP(host)) return;
  try {
    const records = await dns.lookup(host, { all: true });
    for (const rec of records) {
      const addr = rec.address;
      if (
        addr === '127.0.0.1' ||
        addr === '::1' ||
        addr.startsWith('10.') ||
        addr.startsWith('192.168.') ||
        addr.startsWith('169.254.') ||
        /^172\.(1[6-9]|2\d|3[01])\./.test(addr) ||
        addr.toLowerCase().startsWith('fe80:') ||
        addr.toLowerCase().startsWith('fc') ||
        addr.toLowerCase().startsWith('fd')
      ) {
        throw new Error('Resolved webhook destination points to a private or reserved network.');
      }
    }
  } catch (err: any) {
    if (err?.message?.includes('private or reserved')) {
      throw err;
    }
  }
}

async function dispatchWebhookDelivery(
  delivery: typeof gwWebhookDeliveries.$inferSelect,
  webhook: typeof gwWebhooks.$inferSelect
): Promise<void> {
  const now = new Date();
  const nowIso = now.toISOString();
  const attempt = delivery.attemptCount + 1;

  try {
    const urlCheck = validateWebhookUrl(webhook.url);
    if (!urlCheck.valid || !urlCheck.normalizedUrl) {
      throw new Error(urlCheck.error || 'Invalid webhook URL');
    }
    await assertHostnameNotPrivate(urlCheck.normalizedUrl);

    const secret = await decryptGatewaySecret(webhook.signingSecretEncrypted);
    const bodyString = JSON.stringify(delivery.payloadJson);
    const timestampSec = Math.floor(now.getTime() / 1000);
    const sigHex = hmacSha256Hex(secret, `${timestampSec}.${bodyString}`);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    let responseStatus = 0;
    let responseBody = '';
    try {
      const res = await fetch(urlCheck.normalizedUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Stoqwise-Event': delivery.eventType,
          'X-Stoqwise-Delivery-Id': delivery.eventId,
          'X-Stoqwise-Timestamp': String(timestampSec),
          'X-Stoqwise-Signature': `t=${timestampSec},v1=${sigHex}`,
          'User-Agent': 'STOQWISE-SMS-Gateway-Webhooks/1.0',
        },
        body: bodyString,
        signal: controller.signal,
      });
      responseStatus = res.status;
      responseBody = (await res.text().catch(() => '')).slice(0, 600);
    } finally {
      clearTimeout(timer);
    }

    if (responseStatus >= 200 && responseStatus < 300) {
      await db
        .update(gwWebhookDeliveries)
        .set({
          status: 'delivered',
          attemptCount: attempt,
          responseStatus,
          responseBody,
          errorMessage: null,
          nextRetryAt: null,
          deliveredAt: nowIso,
        })
        .where(eq(gwWebhookDeliveries.id, delivery.id));

      await db
        .update(gwWebhooks)
        .set({ lastTriggeredAt: nowIso, updatedAt: nowIso })
        .where(eq(gwWebhooks.id, webhook.id));
      return;
    }

    const canRetry = attempt < delivery.maxAttempts;
    const backoffSec = 30 * Math.pow(2, attempt - 1);
    await db
      .update(gwWebhookDeliveries)
      .set({
        status: canRetry ? 'pending' : 'failed',
        attemptCount: attempt,
        responseStatus,
        responseBody,
        errorMessage: `HTTP ${responseStatus}`,
        nextRetryAt: canRetry ? new Date(now.getTime() + backoffSec * 1000).toISOString() : null,
      })
      .where(eq(gwWebhookDeliveries.id, delivery.id));
  } catch (err: any) {
    const canRetry = attempt < delivery.maxAttempts;
    const backoffSec = 30 * Math.pow(2, attempt - 1);
    await db
      .update(gwWebhookDeliveries)
      .set({
        status: canRetry ? 'pending' : 'failed',
        attemptCount: attempt,
        errorMessage: String(err?.message || 'Webhook delivery request failed').slice(0, 400),
        nextRetryAt: canRetry ? new Date(now.getTime() + backoffSec * 1000).toISOString() : null,
      })
      .where(eq(gwWebhookDeliveries.id, delivery.id));
  }
}

function shouldSkipSourceFile(relPath: string): boolean {
  const normalized = relPath.replace(/\\/g, '/').toLowerCase();
  const segments = normalized.split('/');
  if (
    segments.some((seg) => seg === '.git' || seg === '.gradle' || seg === 'build' || seg === '.idea') ||
    normalized.endsWith('.jks') ||
    normalized.endsWith('.keystore') ||
    normalized.endsWith('.p12') ||
    normalized.endsWith('.b64') ||
    normalized.endsWith('.pem') ||
    normalized.endsWith('signing.env') ||
    normalized.endsWith('keystore-credentials.txt') ||
    normalized.endsWith('keystore.properties') ||
    normalized.endsWith('local.properties')
  ) {
    return true;
  }
  return false;
}

async function addDirToZip(zip: JSZip, rootDir: string, currentDir: string) {
  const entries = fs.readdirSync(currentDir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(currentDir, entry.name);
    const relPath = path.relative(rootDir, fullPath);
    if (shouldSkipSourceFile(relPath)) continue;
    if (entry.isDirectory()) {
      await addDirToZip(zip, rootDir, fullPath);
    } else if (entry.isFile()) {
      zip.file(path.join('android-gateway', relPath).replace(/\\/g, '/'), fs.readFileSync(fullPath));
    }
  }
}

export async function ensureSourceBundleZip(): Promise<{ exists: boolean; filePath: string; sizeBytes: number }> {
  if (!fs.existsSync(ANDROID_SOURCE_DIR)) {
    return { exists: false, filePath: SOURCE_ZIP_PATH, sizeBytes: 0 };
  }
  ensureReleasesDir();
  if (fs.existsSync(SOURCE_ZIP_PATH)) {
    const stat = fs.statSync(SOURCE_ZIP_PATH);
    if (stat.size > 0) {
      return { exists: true, filePath: SOURCE_ZIP_PATH, sizeBytes: stat.size };
    }
  }
  const zip = new JSZip();
  await addDirToZip(zip, ANDROID_SOURCE_DIR, ANDROID_SOURCE_DIR);
  const buffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  fs.writeFileSync(SOURCE_ZIP_PATH, buffer);
  return { exists: true, filePath: SOURCE_ZIP_PATH, sizeBytes: buffer.length };
}

export async function rebuildSourceBundleZip(): Promise<{ exists: boolean; filePath: string; sizeBytes: number }> {
  if (!fs.existsSync(ANDROID_SOURCE_DIR)) {
    return { exists: false, filePath: SOURCE_ZIP_PATH, sizeBytes: 0 };
  }
  ensureReleasesDir();
  if (fs.existsSync(SOURCE_ZIP_PATH)) {
    fs.unlinkSync(SOURCE_ZIP_PATH);
  }
  return ensureSourceBundleZip();
}

export const gatewayEngine = {
  async syncFirebaseAccount(params: {
    idToken: string;
    fullName?: string;
  }): Promise<{ account: GwUserAccount; created: boolean }> {
    const decoded = await adminAuth.verifyIdToken(String(params.idToken || '').trim());
    const email = String(decoded.email || '').trim().toLowerCase();
    if (!email) {
      throw new Error('Firebase account must include an email address.');
    }

    const now = new Date().toISOString();
    const emailVerified = !!decoded.email_verified;
    const derivedName =
      String(params.fullName || decoded.name || '').trim() || email.split('@')[0] || 'Gateway User';

    const [byUid] = await db
      .select()
      .from(gwUsers)
      .where(eq(gwUsers.firebaseUid, decoded.uid))
      .limit(1);

    if (byUid) {
      const [updated] = await db
        .update(gwUsers)
        .set({
          email,
          emailVerified,
          fullName: params.fullName ? derivedName : byUid.fullName,
          lastLoginAt: now,
          updatedAt: now,
        })
        .where(eq(gwUsers.id, byUid.id))
        .returning();
      return { account: mapUser(updated), created: false };
    }

    const [byEmail] = await db
      .select()
      .from(gwUsers)
      .where(eq(gwUsers.email, email))
      .limit(1);

    if (byEmail) {
      const [updated] = await db
        .update(gwUsers)
        .set({
          firebaseUid: decoded.uid,
          emailVerified,
          lastLoginAt: now,
          updatedAt: now,
        })
        .where(eq(gwUsers.id, byEmail.id))
        .returning();
      return { account: mapUser(updated), created: false };
    }

    const id = `gwusr_${crypto.randomUUID()}`;
    const [inserted] = await db
      .insert(gwUsers)
      .values({
        id,
        firebaseUid: decoded.uid,
        email,
        fullName: derivedName,
        emailVerified,
        role: 'user',
        status: 'active',
        rateLimitPerMinute: 30,
        dailySmsLimit: 500,
        maxDevices: 5,
        webhookMaxRetries: 4,
        lastLoginAt: now,
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    await writeAuditLog({
      accountId: inserted.id,
      actorType: 'user',
      actorLabel: inserted.email,
      action: 'GATEWAY_ACCOUNT_CREATED',
      targetType: 'account',
      targetId: inserted.id,
      details: `Created STOQWISE SMS Gateway account via Firebase Authentication (${inserted.email}).`,
    });

    return { account: mapUser(inserted), created: true };
  },

  async authenticateFirebaseToken(idToken: string): Promise<GwUserAccount | null> {
    const clean = String(idToken || '').trim();
    if (!clean) return null;
    try {
      const decoded = await adminAuth.verifyIdToken(clean);
      const [row] = await db
        .select()
        .from(gwUsers)
        .where(eq(gwUsers.firebaseUid, decoded.uid))
        .limit(1);

      if (!row) {
        const synced = await this.syncFirebaseAccount({ idToken: clean });
        return synced.account;
      }

      if (Boolean(decoded.email_verified) !== row.emailVerified) {
        const [updated] = await db
          .update(gwUsers)
          .set({ emailVerified: !!decoded.email_verified, updatedAt: new Date().toISOString() })
          .where(eq(gwUsers.id, row.id))
          .returning();
        return mapUser(updated);
      }
      return mapUser(row);
    } catch {
      return null;
    }
  },

  async authenticateApiKey(
    rawKey: string
  ): Promise<{ apiKey: GwApiKeyRecord; account: GwUserAccount } | null> {
    const clean = String(rawKey || '').trim();
    if (!clean) return null;

    const hash = sha256Hex(clean);
    const [keyRow] = await db
      .select()
      .from(gwApiKeys)
      .where(and(eq(gwApiKeys.keyHash, hash), eq(gwApiKeys.isActive, true), isNull(gwApiKeys.revokedAt)))
      .limit(1);

    if (!keyRow) return null;

    const [accountRow] = await db
      .select()
      .from(gwUsers)
      .where(eq(gwUsers.id, keyRow.accountId))
      .limit(1);

    if (!accountRow || accountRow.status !== 'active') return null;

    db.update(gwApiKeys)
      .set({ lastUsedAt: new Date().toISOString() })
      .where(eq(gwApiKeys.id, keyRow.id))
      .catch(() => {});

    return { apiKey: mapApiKey(keyRow), account: mapUser(accountRow) };
  },

  async createApiKey(params: {
    accountId: string;
    name: string;
    scopes?: string[];
    rateLimitPerMinute?: number | null;
    actorLabel: string;
  }): Promise<{ apiKey: GwApiKeyRecord; rawKey: string }> {
    const cleanName = String(params.name || '').trim();
    if (!cleanName) throw new Error('API key name is required.');

    const { rawKey, keyPrefix, keyHash } = generateGatewayApiKey();
    const now = new Date().toISOString();
    const scopes =
      Array.isArray(params.scopes) && params.scopes.length > 0
        ? params.scopes
        : ['sms:send', 'sms:read', 'devices:read', 'usage:read', 'webhooks:manage'];

    const [inserted] = await db
      .insert(gwApiKeys)
      .values({
        id: `gwkey_${crypto.randomUUID()}`,
        accountId: params.accountId,
        name: cleanName.slice(0, 80),
        keyHash,
        keyPrefix,
        scopes,
        rateLimitPerMinute:
          typeof params.rateLimitPerMinute === 'number' && params.rateLimitPerMinute > 0
            ? Math.min(300, params.rateLimitPerMinute)
            : null,
        isActive: true,
        createdAt: now,
      })
      .returning();

    await writeAuditLog({
      accountId: params.accountId,
      actorType: 'user',
      actorLabel: params.actorLabel,
      action: 'API_KEY_CREATED',
      targetType: 'api_key',
      targetId: inserted.id,
      details: `Created API key '${inserted.name}' (${inserted.keyPrefix}...).`,
    });

    return { apiKey: mapApiKey(inserted), rawKey };
  },

  async listApiKeys(accountId: string): Promise<GwApiKeyRecord[]> {
    const rows = await db
      .select()
      .from(gwApiKeys)
      .where(eq(gwApiKeys.accountId, accountId))
      .orderBy(desc(gwApiKeys.createdAt));
    return rows.map(mapApiKey);
  },

  async revokeApiKey(params: {
    accountId: string;
    keyId: string;
    actorLabel: string;
  }): Promise<{ success: boolean; error?: string }> {
    const [existing] = await db
      .select()
      .from(gwApiKeys)
      .where(and(eq(gwApiKeys.id, params.keyId), eq(gwApiKeys.accountId, params.accountId)))
      .limit(1);

    if (!existing) {
      return { success: false, error: 'API key not found.' };
    }

    const now = new Date().toISOString();
    await db
      .update(gwApiKeys)
      .set({ isActive: false, revokedAt: now })
      .where(and(eq(gwApiKeys.id, params.keyId), eq(gwApiKeys.accountId, params.accountId)));

    await writeAuditLog({
      accountId: params.accountId,
      actorType: 'user',
      actorLabel: params.actorLabel,
      action: 'API_KEY_REVOKED',
      targetType: 'api_key',
      targetId: existing.id,
      details: `Revoked API key '${existing.name}' (${existing.keyPrefix}...).`,
    });

    return { success: true };
  },

  async createPairingSession(params: {
    accountId: string;
    deviceNameHint?: string;
    actorLabel: string;
  }): Promise<{
    id: string;
    pairingCode: string;
    expiresAt: string;
    deviceNameHint: string;
  }> {
    const [account] = await db
      .select()
      .from(gwUsers)
      .where(eq(gwUsers.id, params.accountId))
      .limit(1);

    if (!account || account.status !== 'active') {
      throw new Error('Account is inactive or suspended.');
    }

    const activeDevices = await db
      .select({ id: gwDevices.id })
      .from(gwDevices)
      .where(and(eq(gwDevices.accountId, params.accountId), ne(gwDevices.status, 'disconnected')));

    if (activeDevices.length >= account.maxDevices) {
      throw new Error(`Device limit reached (${account.maxDevices} active devices). Disconnect an existing device first.`);
    }

    const pairingCode = generateGatewayPairingCode();
    const now = new Date();
    const expiresAt = new Date(now.getTime() + PAIRING_SESSION_TTL_MS).toISOString();
    const deviceNameHint = String(params.deviceNameHint || '').trim() || 'Android Gateway Phone';

    const [inserted] = await db
      .insert(gwPairingSessions)
      .values({
        id: `gwpair_${crypto.randomUUID()}`,
        accountId: params.accountId,
        deviceNameHint: deviceNameHint.slice(0, 80),
        pairingCodeHash: sha256Hex(pairingCode),
        pairingCodeHint: `${pairingCode.slice(0, 6)}••••`,
        status: 'pending',
        expiresAt,
        createdAt: now.toISOString(),
      })
      .returning();

    await writeAuditLog({
      accountId: params.accountId,
      actorType: 'user',
      actorLabel: params.actorLabel,
      action: 'PAIRING_SESSION_CREATED',
      targetType: 'pairing_session',
      targetId: inserted.id,
      details: `Generated single-use pairing code for '${deviceNameHint}'.`,
    });

    return {
      id: inserted.id,
      pairingCode,
      expiresAt,
      deviceNameHint,
    };
  },

  async completePairing(params: {
    pairingCode: string;
    deviceName?: string;
    hardwareFingerprint?: string;
    deviceModel?: string;
    manufacturer?: string;
    androidVersion?: string;
    appVersion?: string;
    simSlots?: GwSimSlotInfo[];
    selectedSimSlot?: number;
    smsPermissionGranted?: boolean;
    phonePermissionGranted?: boolean;
    batteryOptimizationIgnored?: boolean;
    batteryLevel?: number;
    networkType?: string;
  }): Promise<{
    success: boolean;
    error?: string;
    statusCode?: number;
    deviceToken?: string;
    device?: GwDeviceRecord;
  }> {
    const cleanCode = String(params.pairingCode || '').trim().toUpperCase();
    if (!cleanCode) {
      return { success: false, statusCode: 400, error: 'Pairing code is required.' };
    }

    const codeHash = sha256Hex(cleanCode);
    const [session] = await db
      .select()
      .from(gwPairingSessions)
      .where(eq(gwPairingSessions.pairingCodeHash, codeHash))
      .limit(1);

    if (!session) {
      return { success: false, statusCode: 404, error: 'Invalid pairing code.' };
    }

    if (session.status !== 'pending' || session.consumedAt) {
      return { success: false, statusCode: 409, error: 'This pairing code has already been used.' };
    }

    const now = new Date();
    const nowIso = now.toISOString();
    if (new Date(session.expiresAt).getTime() < now.getTime()) {
      await db
        .update(gwPairingSessions)
        .set({ status: 'expired' })
        .where(eq(gwPairingSessions.id, session.id));
      return { success: false, statusCode: 410, error: 'Pairing code expired. Generate a new code from your dashboard.' };
    }

    const fingerprint = String(params.hardwareFingerprint || '').trim() || undefined;
    if (fingerprint) {
      const [boundElsewhere] = await db
        .select()
        .from(gwDevices)
        .where(
          and(
            eq(gwDevices.hardwareFingerprint, fingerprint),
            ne(gwDevices.status, 'disconnected'),
            ne(gwDevices.accountId, session.accountId)
          )
        )
        .limit(1);

      if (boundElsewhere) {
        return {
          success: false,
          statusCode: 409,
          error: 'This Android phone is currently bound to another STOQWISE SMS Gateway account. Disconnect it from that account first.',
        };
      }
    }

    const existingDevices = await db
      .select()
      .from(gwDevices)
      .where(and(eq(gwDevices.accountId, session.accountId), ne(gwDevices.status, 'disconnected')));

    const shouldBeDefault = !existingDevices.some((d) => d.isDefault);
    const deviceToken = generateGatewayDeviceToken();
    const deviceId = `gwdev_${crypto.randomUUID()}`;
    const resolvedName =
      String(params.deviceName || '').trim() ||
      session.deviceNameHint ||
      [params.manufacturer, params.deviceModel].filter(Boolean).join(' ') ||
      'Android Phone';

    const simSlots = Array.isArray(params.simSlots) ? params.simSlots : [];

    // Mark pairing session consumed atomically before activating device
    const consumedRows = await db
      .update(gwPairingSessions)
      .set({
        status: 'consumed',
        consumedAt: nowIso,
        consumedDeviceId: deviceId,
      })
      .where(and(eq(gwPairingSessions.id, session.id), eq(gwPairingSessions.status, 'pending')))
      .returning();

    if (consumedRows.length === 0) {
      return { success: false, statusCode: 409, error: 'Pairing code has already been redeemed.' };
    }

    const [inserted] = await db
      .insert(gwDevices)
      .values({
        id: deviceId,
        accountId: session.accountId,
        deviceName: resolvedName.slice(0, 80),
        hardwareFingerprint: fingerprint ?? null,
        deviceTokenHash: sha256Hex(deviceToken),
        deviceModel: params.deviceModel?.slice(0, 80) ?? null,
        manufacturer: params.manufacturer?.slice(0, 80) ?? null,
        androidVersion: params.androidVersion?.slice(0, 40) ?? null,
        appVersion: params.appVersion?.slice(0, 40) ?? null,
        simSlots,
        selectedSimSlot: typeof params.selectedSimSlot === 'number' ? params.selectedSimSlot : 0,
        status: 'online',
        isDefault: shouldBeDefault,
        smsPermissionGranted: !!params.smsPermissionGranted,
        phonePermissionGranted: !!params.phonePermissionGranted,
        batteryOptimizationIgnored: !!params.batteryOptimizationIgnored,
        batteryLevel: typeof params.batteryLevel === 'number' ? params.batteryLevel : null,
        networkType: params.networkType?.slice(0, 40) ?? null,
        lastHeartbeatAt: nowIso,
        pairedAt: nowIso,
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .returning();

    const mapped = mapDevice(inserted);

    await writeAuditLog({
      accountId: session.accountId,
      actorType: 'device',
      actorLabel: mapped.deviceName,
      action: 'DEVICE_PAIRED',
      targetType: 'device',
      targetId: mapped.id,
      details: `Paired Android device '${mapped.deviceName}' (${mapped.manufacturer || ''} ${mapped.deviceModel || ''}).`.trim(),
    });

    this.emitWebhookEvent(session.accountId, 'device.connected', {
      deviceId: mapped.id,
      deviceName: mapped.deviceName,
      status: mapped.status,
      simSlots: mapped.simSlots,
    }).catch(() => {});

    return {
      success: true,
      deviceToken,
      device: mapped,
    };
  },

  async authenticateDeviceToken(
    rawToken: string
  ): Promise<{ device: GwDeviceRecord; account: GwUserAccount } | null> {
    const clean = String(rawToken || '').trim();
    if (!clean) return null;

    const [row] = await db
      .select()
      .from(gwDevices)
      .where(eq(gwDevices.deviceTokenHash, sha256Hex(clean)))
      .limit(1);

    if (!row || row.status === 'disconnected') return null;

    const [accountRow] = await db
      .select()
      .from(gwUsers)
      .where(eq(gwUsers.id, row.accountId))
      .limit(1);

    if (!accountRow || accountRow.status !== 'active') return null;

    return { device: mapDevice(row), account: mapUser(accountRow) };
  },

  async recordDeviceHeartbeat(
    device: GwDeviceRecord,
    telemetry: {
      deviceModel?: string;
      manufacturer?: string;
      androidVersion?: string;
      appVersion?: string;
      simSlots?: GwSimSlotInfo[];
      selectedSimSlot?: number;
      smsPermissionGranted?: boolean;
      phonePermissionGranted?: boolean;
      batteryOptimizationIgnored?: boolean;
      batteryLevel?: number;
      networkType?: string;
      lastError?: string | null;
    }
  ): Promise<GwDeviceRecord> {
    const nowIso = new Date().toISOString();
    const [current] = await db
      .select()
      .from(gwDevices)
      .where(eq(gwDevices.id, device.id))
      .limit(1);

    if (!current || current.status === 'disconnected') {
      throw new Error('Device has been disconnected.');
    }

    const nextStatus = current.status === 'paused' ? 'paused' : 'online';
    const [updated] = await db
      .update(gwDevices)
      .set({
        deviceModel: telemetry.deviceModel ?? current.deviceModel,
        manufacturer: telemetry.manufacturer ?? current.manufacturer,
        androidVersion: telemetry.androidVersion ?? current.androidVersion,
        appVersion: telemetry.appVersion ?? current.appVersion,
        simSlots: Array.isArray(telemetry.simSlots) ? telemetry.simSlots : current.simSlots,
        selectedSimSlot:
          typeof telemetry.selectedSimSlot === 'number'
            ? telemetry.selectedSimSlot
            : current.selectedSimSlot,
        smsPermissionGranted:
          telemetry.smsPermissionGranted !== undefined
            ? !!telemetry.smsPermissionGranted
            : current.smsPermissionGranted,
        phonePermissionGranted:
          telemetry.phonePermissionGranted !== undefined
            ? !!telemetry.phonePermissionGranted
            : current.phonePermissionGranted,
        batteryOptimizationIgnored:
          telemetry.batteryOptimizationIgnored !== undefined
            ? !!telemetry.batteryOptimizationIgnored
            : current.batteryOptimizationIgnored,
        batteryLevel:
          typeof telemetry.batteryLevel === 'number' ? telemetry.batteryLevel : current.batteryLevel,
        networkType: telemetry.networkType ?? current.networkType,
        lastError: telemetry.lastError !== undefined ? telemetry.lastError : current.lastError,
        status: nextStatus,
        lastHeartbeatAt: nowIso,
        updatedAt: nowIso,
      })
      .where(eq(gwDevices.id, device.id))
      .returning();

    return mapDevice(updated);
  },

  async listDevices(accountId: string): Promise<GwDeviceRecord[]> {
    const rows = await db
      .select()
      .from(gwDevices)
      .where(and(eq(gwDevices.accountId, accountId), ne(gwDevices.status, 'disconnected')))
      .orderBy(desc(gwDevices.isDefault), desc(gwDevices.createdAt));
    return rows.map(mapDevice);
  },

  async updateDevice(params: {
    accountId: string;
    deviceId: string;
    deviceName?: string;
    selectedSimSlot?: number;
    isDefault?: boolean;
    status?: 'online' | 'paused';
    actorLabel: string;
  }): Promise<GwDeviceRecord | null> {
    const [existing] = await db
      .select()
      .from(gwDevices)
      .where(and(eq(gwDevices.id, params.deviceId), eq(gwDevices.accountId, params.accountId)))
      .limit(1);

    if (!existing || existing.status === 'disconnected') return null;
    const nowIso = new Date().toISOString();

    if (params.isDefault === true) {
      await db
        .update(gwDevices)
        .set({ isDefault: false, updatedAt: nowIso })
        .where(eq(gwDevices.accountId, params.accountId));
    }

    const [updated] = await db
      .update(gwDevices)
      .set({
        deviceName: params.deviceName ? params.deviceName.trim().slice(0, 80) : existing.deviceName,
        selectedSimSlot:
          typeof params.selectedSimSlot === 'number' ? params.selectedSimSlot : existing.selectedSimSlot,
        isDefault: params.isDefault !== undefined ? !!params.isDefault : existing.isDefault,
        status: params.status === 'paused' || params.status === 'online' ? params.status : existing.status,
        updatedAt: nowIso,
      })
      .where(eq(gwDevices.id, params.deviceId))
      .returning();

    await writeAuditLog({
      accountId: params.accountId,
      actorType: 'user',
      actorLabel: params.actorLabel,
      action: 'DEVICE_UPDATED',
      targetType: 'device',
      targetId: updated.id,
      details: `Updated device settings for '${updated.deviceName}'.`,
    });

    return mapDevice(updated);
  },

  async disconnectDevice(params: {
    accountId: string;
    deviceId: string;
    actorType: string;
    actorLabel: string;
  }): Promise<{ success: boolean; error?: string }> {
    const [existing] = await db
      .select()
      .from(gwDevices)
      .where(and(eq(gwDevices.id, params.deviceId), eq(gwDevices.accountId, params.accountId)))
      .limit(1);

    if (!existing) {
      return { success: false, error: 'Device not found.' };
    }

    const nowIso = new Date().toISOString();
    await db
      .update(gwDevices)
      .set({
        status: 'disconnected',
        isDefault: false,
        disconnectedAt: nowIso,
        updatedAt: nowIso,
      })
      .where(eq(gwDevices.id, params.deviceId));

    // Promote another active device to default if needed
    if (existing.isDefault) {
      const [other] = await db
        .select()
        .from(gwDevices)
        .where(and(eq(gwDevices.accountId, params.accountId), ne(gwDevices.status, 'disconnected')))
        .limit(1);
      if (other) {
        await db
          .update(gwDevices)
          .set({ isDefault: true, updatedAt: nowIso })
          .where(eq(gwDevices.id, other.id));
      }
    }

    await writeAuditLog({
      accountId: params.accountId,
      actorType: params.actorType,
      actorLabel: params.actorLabel,
      action: 'DEVICE_DISCONNECTED',
      targetType: 'device',
      targetId: existing.id,
      details: `Disconnected Android device '${existing.deviceName}'.`,
    });

    this.emitWebhookEvent(params.accountId, 'device.disconnected', {
      deviceId: existing.id,
      deviceName: existing.deviceName,
      disconnectedAt: nowIso,
    }).catch(() => {});

    return { success: true };
  },

  async enqueueMessage(params: {
    accountId: string;
    apiKey?: GwApiKeyRecord;
    recipient: string;
    message: string;
    deviceId?: string;
    idempotencyKey?: string;
    sourceApp?: 'dashboard' | 'api' | 'stoqwise';
    externalReference?: string;
  }): Promise<{
    success: boolean;
    statusCode?: number;
    error?: string;
    deduplicated?: boolean;
    messageRecord?: GwMessageRecord;
  }> {
    const [account] = await db
      .select()
      .from(gwUsers)
      .where(eq(gwUsers.id, params.accountId))
      .limit(1);

    if (!account || account.status !== 'active') {
      return { success: false, statusCode: 403, error: 'Gateway account is suspended or inactive.' };
    }

    const phone = normalizeE164Phone(params.recipient);
    if (!phone.isValid) {
      return { success: false, statusCode: 400, error: phone.reason || 'Invalid recipient phone number.' };
    }

    const bodyText = String(params.message || '').trim();
    if (!bodyText) {
      return { success: false, statusCode: 400, error: 'SMS message body is required.' };
    }
    if (bodyText.length > 1600) {
      return { success: false, statusCode: 400, error: 'SMS message exceeds 1,600 character limit.' };
    }

    const idempKey = String(params.idempotencyKey || '').trim() || `msg_${crypto.randomUUID()}`;
    const [duplicate] = await db
      .select()
      .from(gwMessages)
      .where(and(eq(gwMessages.accountId, params.accountId), eq(gwMessages.idempotencyKey, idempKey)))
      .limit(1);

    if (duplicate) {
      return {
        success: true,
        statusCode: 200,
        deduplicated: true,
        messageRecord: mapMessage(duplicate),
      };
    }

    // Verify requested device ownership if specified
    if (params.deviceId) {
      const [targetDevice] = await db
        .select()
        .from(gwDevices)
        .where(
          and(
            eq(gwDevices.id, params.deviceId),
            eq(gwDevices.accountId, params.accountId),
            ne(gwDevices.status, 'disconnected')
          )
        )
        .limit(1);
      if (!targetDevice) {
        return {
          success: false,
          statusCode: 404,
          error: 'Specified gateway device was not found or is disconnected for your account.',
        };
      }
    }

    // Enforce rate limit per minute
    const oneMinAgo = new Date(Date.now() - 60_000).toISOString();
    const effectiveRateLimit = params.apiKey?.rateLimitPerMinute || account.rateLimitPerMinute;
    const [recentCountRow] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(gwMessages)
      .where(and(eq(gwMessages.accountId, params.accountId), gte(gwMessages.createdAt, oneMinAgo)));

    if ((recentCountRow?.count || 0) >= effectiveRateLimit) {
      return {
        success: false,
        statusCode: 429,
        error: `Rate limit exceeded (${effectiveRateLimit} SMS/minute). Please retry shortly.`,
      };
    }

    // Enforce daily SMS quota
    const [todayUsage] = await db
      .select()
      .from(gwUsageDaily)
      .where(and(eq(gwUsageDaily.accountId, params.accountId), eq(gwUsageDaily.dateKey, getTodayDateKey())))
      .limit(1);

    if ((todayUsage?.submittedCount || 0) >= account.dailySmsLimit) {
      return {
        success: false,
        statusCode: 429,
        error: `Daily SMS limit reached (${account.dailySmsLimit} messages/day).`,
      };
    }

    const nowIso = new Date().toISOString();
    const segments = estimateSmsSegmentsCount(bodyText);
    const id = `gwmsg_${crypto.randomUUID()}`;

    const [inserted] = await db
      .insert(gwMessages)
      .values({
        id,
        accountId: params.accountId,
        apiKeyId: params.apiKey?.id ?? null,
        requestedDeviceId: params.deviceId ?? null,
        recipient: phone.e164,
        message: bodyText,
        segments,
        idempotencyKey: idempKey,
        status: 'queued',
        deliveryConfirmed: false,
        attemptCount: 0,
        maxRetries: 3,
        sourceApp: params.sourceApp || 'api',
        externalReference: params.externalReference ?? null,
        submittedAt: nowIso,
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .returning();

    await incrementUsageDaily(params.accountId, { submitted: 1, segments });
    const mapped = mapMessage(inserted);

    this.emitWebhookEvent(params.accountId, 'message.queued', {
      messageId: mapped.id,
      recipient: mapped.recipient,
      status: mapped.status,
      segments: mapped.segments,
      externalReference: mapped.externalReference,
    }).catch(() => {});

    return {
      success: true,
      statusCode: 201,
      deduplicated: false,
      messageRecord: mapped,
    };
  },

  async recoverExpiredLeases(accountId?: string): Promise<number> {
    const nowIso = new Date().toISOString();
    const conditions = [
      eq(gwMessages.status, 'processing'),
      lte(gwMessages.leaseExpiresAt, nowIso),
    ];
    if (accountId) {
      conditions.push(eq(gwMessages.accountId, accountId));
    }

    const expired = await db
      .select()
      .from(gwMessages)
      .where(and(...conditions))
      .limit(50);

    let recoveredCount = 0;
    for (const msg of expired) {
      const exhausted = msg.attemptCount >= msg.maxRetries;
      const nextStatus: GwMessageStatus = exhausted ? 'failed' : 'queued';
      const nextAttemptAt = exhausted ? null : new Date(Date.now() + 15_000).toISOString();

      await db
        .update(gwMessages)
        .set({
          status: nextStatus,
          leaseExpiresAt: null,
          nextAttemptAt,
          failureReason: exhausted
            ? 'Device lease timed out across all retries without carrier handoff.'
            : 'Device lease timed out; re-queued for retry.',
          updatedAt: nowIso,
        })
        .where(eq(gwMessages.id, msg.id));

      await db.insert(gwMessageAttempts).values({
        id: `gwatt_${crypto.randomUUID()}`,
        messageId: msg.id,
        accountId: msg.accountId,
        deviceId: msg.deviceId,
        deviceName: msg.deviceName,
        attemptNumber: msg.attemptCount,
        status: 'timeout',
        errorCode: 'LEASE_TIMEOUT',
        errorMessage: 'Android phone did not report carrier result before lease expired.',
        createdAt: nowIso,
        completedAt: nowIso,
      });

      if (exhausted) {
        await incrementUsageDaily(msg.accountId, { failed: 1 });
        this.emitWebhookEvent(msg.accountId, 'message.failed', {
          messageId: msg.id,
          recipient: msg.recipient,
          status: 'failed',
          failureReason: 'Device lease timed out across all retries.',
          externalReference: msg.externalReference,
        }).catch(() => {});
      }

      recoveredCount++;
    }
    return recoveredCount;
  },

  async pollNextJob(device: GwDeviceRecord): Promise<{
    job: GwMessageRecord | null;
    reason?: string;
  }> {
    await this.recoverExpiredLeases(device.accountId);

    if (device.status === 'paused' || device.status === 'disconnected') {
      return { job: null, reason: 'Device is paused or disconnected.' };
    }
    if (!device.smsPermissionGranted) {
      return { job: null, reason: 'SEND_SMS permission is required before dispatching jobs.' };
    }

    const now = new Date();
    const nowIso = now.toISOString();
    const leaseUntil = new Date(now.getTime() + MESSAGE_LEASE_DURATION_MS).toISOString();

    const result = await pool.query(
      `
      UPDATE gw_messages
      SET
        status = 'processing',
        device_id = $1,
        device_name = $2,
        attempt_count = attempt_count + 1,
        lease_expires_at = $3,
        next_attempt_at = NULL,
        updated_at = $4
      WHERE id = (
        SELECT id
        FROM gw_messages
        WHERE account_id = $5
          AND status = 'queued'
          AND (requested_device_id IS NULL OR requested_device_id = $1)
          AND (next_attempt_at IS NULL OR next_attempt_at <= $4)
        ORDER BY created_at ASC
        FOR UPDATE SKIP LOCKED
        LIMIT 1
      )
      RETURNING *
      `,
      [device.id, device.deviceName, leaseUntil, nowIso, device.accountId]
    );

    if (result.rows.length === 0) {
      return { job: null };
    }

    const r = result.rows[0];
    const mapped: GwMessageRecord = {
      id: r.id,
      accountId: r.account_id,
      apiKeyId: r.api_key_id ?? undefined,
      deviceId: r.device_id ?? undefined,
      deviceName: r.device_name ?? undefined,
      requestedDeviceId: r.requested_device_id ?? undefined,
      simSlotUsed: r.sim_slot_used ?? undefined,
      simCarrier: r.sim_carrier ?? undefined,
      recipient: r.recipient,
      message: r.message,
      segments: r.segments,
      idempotencyKey: r.idempotency_key,
      status: r.status,
      deliveryConfirmed: !!r.delivery_confirmed,
      deliveredAt: r.delivered_at ?? undefined,
      attemptCount: r.attempt_count,
      maxRetries: r.max_retries,
      leaseExpiresAt: r.lease_expires_at ?? undefined,
      nextAttemptAt: r.next_attempt_at ?? undefined,
      failureReason: r.failure_reason ?? undefined,
      sourceApp: r.source_app,
      externalReference: r.external_reference ?? undefined,
      submittedAt: r.submitted_at,
      sentAt: r.sent_at ?? undefined,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    };

    await db.insert(gwMessageAttempts).values({
      id: `gwatt_${crypto.randomUUID()}`,
      messageId: mapped.id,
      accountId: mapped.accountId,
      deviceId: device.id,
      deviceName: device.deviceName,
      attemptNumber: mapped.attemptCount,
      status: 'processing',
      createdAt: nowIso,
    });

    this.emitWebhookEvent(mapped.accountId, 'message.processing', {
      messageId: mapped.id,
      deviceId: device.id,
      deviceName: device.deviceName,
      attemptCount: mapped.attemptCount,
      externalReference: mapped.externalReference,
    }).catch(() => {});

    return { job: mapped };
  },

  async reportJobResult(params: {
    device: GwDeviceRecord;
    messageId: string;
    outcome: 'sent' | 'delivered' | 'failed' | 'unknown';
    errorCode?: string;
    errorMessage?: string;
    carrierHandoffRaw?: string;
    simSlotUsed?: string;
    simCarrier?: string;
    permanentFailure?: boolean;
  }): Promise<{ success: boolean; statusCode?: number; error?: string; messageRecord?: GwMessageRecord }> {
    const [msg] = await db
      .select()
      .from(gwMessages)
      .where(and(eq(gwMessages.id, params.messageId), eq(gwMessages.accountId, params.device.accountId)))
      .limit(1);

    if (!msg) {
      return { success: false, statusCode: 404, error: 'Message not found on this gateway account.' };
    }

    const now = new Date();
    const nowIso = now.toISOString();

    if (params.outcome === 'sent') {
      // Honest delivery semantics: Android RESULT_OK means carrier handoff ONLY (deliveryConfirmed stays false)
      const [updated] = await db
        .update(gwMessages)
        .set({
          status: 'sent',
          deviceId: params.device.id,
          deviceName: params.device.deviceName,
          simSlotUsed: params.simSlotUsed ?? msg.simSlotUsed,
          simCarrier: params.simCarrier ?? msg.simCarrier,
          sentAt: msg.sentAt || nowIso,
          deliveryConfirmed: false,
          leaseExpiresAt: null,
          failureReason: null,
          updatedAt: nowIso,
        })
        .where(eq(gwMessages.id, msg.id))
        .returning();

      await db
        .update(gwDevices)
        .set({ lastSentAt: nowIso, lastHeartbeatAt: nowIso, updatedAt: nowIso })
        .where(eq(gwDevices.id, params.device.id));

      await db.insert(gwMessageAttempts).values({
        id: `gwatt_${crypto.randomUUID()}`,
        messageId: msg.id,
        accountId: msg.accountId,
        deviceId: params.device.id,
        deviceName: params.device.deviceName,
        attemptNumber: Math.max(1, msg.attemptCount),
        status: 'sent',
        carrierHandoffRaw: params.carrierHandoffRaw ?? 'RESULT_OK carrier handoff accepted',
        createdAt: nowIso,
        completedAt: nowIso,
      });

      if (msg.status !== 'sent' && msg.status !== 'delivered') {
        await incrementUsageDaily(msg.accountId, { sent: 1 });
      }

      const mapped = mapMessage(updated);
      this.emitWebhookEvent(msg.accountId, 'message.sent', {
        messageId: mapped.id,
        recipient: mapped.recipient,
        status: mapped.status,
        deliveryConfirmed: false,
        deviceId: params.device.id,
        deviceName: params.device.deviceName,
        sentAt: mapped.sentAt,
        externalReference: mapped.externalReference,
      }).catch(() => {});

      return { success: true, messageRecord: mapped };
    }

    if (params.outcome === 'delivered') {
      // Explicit carrier SMS_DELIVERED confirmation
      const [updated] = await db
        .update(gwMessages)
        .set({
          status: 'delivered',
          deviceId: params.device.id,
          deviceName: params.device.deviceName,
          simSlotUsed: params.simSlotUsed ?? msg.simSlotUsed,
          simCarrier: params.simCarrier ?? msg.simCarrier,
          sentAt: msg.sentAt || nowIso,
          deliveryConfirmed: true,
          deliveredAt: nowIso,
          leaseExpiresAt: null,
          failureReason: null,
          updatedAt: nowIso,
        })
        .where(eq(gwMessages.id, msg.id))
        .returning();

      await db.insert(gwMessageAttempts).values({
        id: `gwatt_${crypto.randomUUID()}`,
        messageId: msg.id,
        accountId: msg.accountId,
        deviceId: params.device.id,
        deviceName: params.device.deviceName,
        attemptNumber: Math.max(1, msg.attemptCount),
        status: 'delivered',
        carrierHandoffRaw: params.carrierHandoffRaw ?? 'SMS_DELIVERED carrier receipt',
        createdAt: nowIso,
        completedAt: nowIso,
      });

      if (msg.status !== 'sent' && msg.status !== 'delivered') {
        await incrementUsageDaily(msg.accountId, { sent: 1 });
      }

      const mapped = mapMessage(updated);
      this.emitWebhookEvent(msg.accountId, 'message.delivered', {
        messageId: mapped.id,
        recipient: mapped.recipient,
        status: 'delivered',
        deliveryConfirmed: true,
        deliveredAt: mapped.deliveredAt,
        deviceId: params.device.id,
        externalReference: mapped.externalReference,
      }).catch(() => {});

      return { success: true, messageRecord: mapped };
    }

    if (params.outcome === 'unknown') {
      const [updated] = await db
        .update(gwMessages)
        .set({
          status: 'unknown',
          leaseExpiresAt: null,
          failureReason: params.errorMessage || 'Indeterminate carrier response on device.',
          updatedAt: nowIso,
        })
        .where(eq(gwMessages.id, msg.id))
        .returning();

      await db.insert(gwMessageAttempts).values({
        id: `gwatt_${crypto.randomUUID()}`,
        messageId: msg.id,
        accountId: msg.accountId,
        deviceId: params.device.id,
        deviceName: params.device.deviceName,
        attemptNumber: Math.max(1, msg.attemptCount),
        status: 'unknown',
        errorCode: params.errorCode,
        errorMessage: params.errorMessage,
        carrierHandoffRaw: params.carrierHandoffRaw,
        createdAt: nowIso,
        completedAt: nowIso,
      });

      return { success: true, messageRecord: mapMessage(updated) };
    }

    // Failed outcome
    const exhausted = !!params.permanentFailure || msg.attemptCount >= msg.maxRetries;
    const nextStatus: GwMessageStatus = exhausted ? 'failed' : 'queued';
    const retryDelaySec = 30 * Math.pow(2, Math.max(0, msg.attemptCount - 1));
    const nextAttemptAt = exhausted ? null : new Date(now.getTime() + retryDelaySec * 1000).toISOString();

    const [updated] = await db
      .update(gwMessages)
      .set({
        status: nextStatus,
        leaseExpiresAt: null,
        nextAttemptAt,
        failureReason: params.errorMessage || params.errorCode || 'Carrier SMS transmission failed.',
        updatedAt: nowIso,
      })
      .where(eq(gwMessages.id, msg.id))
      .returning();

    await db.insert(gwMessageAttempts).values({
      id: `gwatt_${crypto.randomUUID()}`,
      messageId: msg.id,
      accountId: msg.accountId,
      deviceId: params.device.id,
      deviceName: params.device.deviceName,
      attemptNumber: Math.max(1, msg.attemptCount),
      status: 'failed',
      errorCode: params.errorCode,
      errorMessage: params.errorMessage,
      carrierHandoffRaw: params.carrierHandoffRaw,
      createdAt: nowIso,
      completedAt: nowIso,
    });

    await db
      .update(gwDevices)
      .set({
        lastError: params.errorMessage || params.errorCode || null,
        lastHeartbeatAt: nowIso,
        updatedAt: nowIso,
      })
      .where(eq(gwDevices.id, params.device.id));

    if (exhausted) {
      await incrementUsageDaily(msg.accountId, { failed: 1 });
      this.emitWebhookEvent(msg.accountId, 'message.failed', {
        messageId: msg.id,
        recipient: msg.recipient,
        status: 'failed',
        failureReason: updated.failureReason,
        deviceId: params.device.id,
        externalReference: msg.externalReference,
      }).catch(() => {});
    }

    return { success: true, messageRecord: mapMessage(updated) };
  },

  async listMessages(params: {
    accountId: string;
    status?: string;
    search?: string;
    page?: number;
    pageSize?: number;
  }): Promise<{ messages: GwMessageRecord[]; total: number; page: number; pageSize: number }> {
    const page = Math.max(1, Number(params.page) || 1);
    const pageSize = Math.min(100, Math.max(5, Number(params.pageSize) || 20));
    const offset = (page - 1) * pageSize;

    const conditions = [eq(gwMessages.accountId, params.accountId)];
    if (params.status && params.status !== 'all') {
      if (params.status === 'pending') {
        conditions.push(inArray(gwMessages.status, ['queued', 'processing']));
      } else {
        conditions.push(eq(gwMessages.status, params.status));
      }
    }
    if (params.search && params.search.trim()) {
      const q = `%${params.search.trim()}%`;
      conditions.push(
        or(
          sql`${gwMessages.recipient} ILIKE ${q}`,
          sql`${gwMessages.message} ILIKE ${q}`,
          sql`${gwMessages.externalReference} ILIKE ${q}`
        )!
      );
    }

    const whereClause = and(...conditions);
    const [countRow] = await db
      .select({ total: sql<number>`count(*)::int` })
      .from(gwMessages)
      .where(whereClause);

    const rows = await db
      .select()
      .from(gwMessages)
      .where(whereClause)
      .orderBy(desc(gwMessages.createdAt))
      .limit(pageSize)
      .offset(offset);

    return {
      messages: rows.map(mapMessage),
      total: countRow?.total || 0,
      page,
      pageSize,
    };
  },

  async getMessageById(accountId: string, messageId: string): Promise<GwMessageRecord | null> {
    const [row] = await db
      .select()
      .from(gwMessages)
      .where(and(eq(gwMessages.id, messageId), eq(gwMessages.accountId, accountId)))
      .limit(1);
    return row ? mapMessage(row) : null;
  },

  async getMessageAttempts(accountId: string, messageId: string): Promise<GwMessageAttemptRecord[]> {
    const rows = await db
      .select()
      .from(gwMessageAttempts)
      .where(and(eq(gwMessageAttempts.accountId, accountId), eq(gwMessageAttempts.messageId, messageId)))
      .orderBy(desc(gwMessageAttempts.attemptNumber), desc(gwMessageAttempts.createdAt));
    return rows.map(mapAttempt);
  },

  async getUsageStats(accountId: string, days = 14): Promise<{
    daily: GwUsageDayPoint[];
    totals: {
      totalMessages: number;
      pendingCount: number;
      sentCount: number;
      deliveredCount: number;
      failedCount: number;
      segmentsTotal: number;
    };
  }> {
    const startDate = new Date(Date.now() - (Math.max(1, Math.min(90, days)) - 1) * 86_400_000)
      .toISOString()
      .slice(0, 10);

    const dailyRows = await db
      .select()
      .from(gwUsageDaily)
      .where(and(eq(gwUsageDaily.accountId, accountId), gte(gwUsageDaily.dateKey, startDate)))
      .orderBy(gwUsageDaily.dateKey);

    const [totalsRow] = await db
      .select({
        totalMessages: sql<number>`count(*)::int`,
        pendingCount: sql<number>`count(*) filter (where ${gwMessages.status} in ('queued', 'processing'))::int`,
        sentCount: sql<number>`count(*) filter (where ${gwMessages.status} = 'sent')::int`,
        deliveredCount: sql<number>`count(*) filter (where ${gwMessages.status} = 'delivered')::int`,
        failedCount: sql<number>`count(*) filter (where ${gwMessages.status} = 'failed')::int`,
        segmentsTotal: sql<number>`coalesce(sum(${gwMessages.segments}), 0)::int`,
      })
      .from(gwMessages)
      .where(eq(gwMessages.accountId, accountId));

    return {
      daily: dailyRows.map((d) => ({
        dateKey: d.dateKey,
        submittedCount: d.submittedCount,
        sentCount: d.sentCount,
        failedCount: d.failedCount,
        segmentsCount: d.segmentsCount,
      })),
      totals: {
        totalMessages: totalsRow?.totalMessages || 0,
        pendingCount: totalsRow?.pendingCount || 0,
        sentCount: totalsRow?.sentCount || 0,
        deliveredCount: totalsRow?.deliveredCount || 0,
        failedCount: totalsRow?.failedCount || 0,
        segmentsTotal: totalsRow?.segmentsTotal || 0,
      },
    };
  },

  async getDashboardSummary(accountId: string) {
    const [devices, usage, recentMsgs, logs, apiKeys, webhooks] = await Promise.all([
      this.listDevices(accountId),
      this.getUsageStats(accountId, 7),
      this.listMessages({ accountId, page: 1, pageSize: 8 }),
      db
        .select()
        .from(gwAuditLogs)
        .where(eq(gwAuditLogs.accountId, accountId))
        .orderBy(desc(gwAuditLogs.createdAt))
        .limit(10),
      this.listApiKeys(accountId),
      this.listWebhooks(accountId),
    ]);

    return {
      kpis: {
        totalSms: usage.totals.totalMessages,
        pendingSms: usage.totals.pendingCount,
        sentSms: usage.totals.sentCount + usage.totals.deliveredCount,
        deliveredSms: usage.totals.deliveredCount,
        failedSms: usage.totals.failedCount,
        connectedDevices: devices.filter((d) => d.effectiveOnline).length,
        totalDevices: devices.length,
        activeApiKeys: apiKeys.filter((k) => k.isActive).length,
        activeWebhooks: webhooks.filter((w) => w.isActive).length,
      },
      usage7Days: usage.daily,
      devices,
      recentMessages: recentMsgs.messages,
      recentAuditLogs: logs.map(mapAuditLog),
    };
  },

  async registerWebhook(params: {
    accountId: string;
    url: string;
    events?: string[];
    actorLabel: string;
  }): Promise<{ success: boolean; error?: string; webhook?: GwWebhookRecord; signingSecret?: string }> {
    const urlValidation = validateWebhookUrl(params.url);
    if (!urlValidation.valid || !urlValidation.normalizedUrl) {
      return { success: false, error: urlValidation.error };
    }

    const signingSecret = generateWebhookSigningSecret();
    const encrypted = await encryptGatewaySecret(signingSecret);
    const nowIso = new Date().toISOString();
    const events =
      Array.isArray(params.events) && params.events.length > 0
        ? params.events
        : [
            'message.queued',
            'message.processing',
            'message.sent',
            'message.delivered',
            'message.failed',
            'device.connected',
            'device.disconnected',
          ];

    const [inserted] = await db
      .insert(gwWebhooks)
      .values({
        id: `gwwh_${crypto.randomUUID()}`,
        accountId: params.accountId,
        url: urlValidation.normalizedUrl,
        signingSecretEncrypted: encrypted,
        secretPrefix: `${signingSecret.slice(0, 14)}••••`,
        events,
        isActive: true,
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .returning();

    await writeAuditLog({
      accountId: params.accountId,
      actorType: 'user',
      actorLabel: params.actorLabel,
      action: 'WEBHOOK_REGISTERED',
      targetType: 'webhook',
      targetId: inserted.id,
      details: `Registered webhook endpoint ${inserted.url}.`,
    });

    return { success: true, webhook: mapWebhook(inserted), signingSecret };
  },

  async listWebhooks(accountId: string): Promise<GwWebhookRecord[]> {
    const rows = await db
      .select()
      .from(gwWebhooks)
      .where(eq(gwWebhooks.accountId, accountId))
      .orderBy(desc(gwWebhooks.createdAt));
    return rows.map(mapWebhook);
  },

  async deleteWebhook(accountId: string, webhookId: string, actorLabel: string): Promise<boolean> {
    const deleted = await db
      .delete(gwWebhooks)
      .where(and(eq(gwWebhooks.id, webhookId), eq(gwWebhooks.accountId, accountId)))
      .returning();

    if (deleted.length > 0) {
      await writeAuditLog({
        accountId,
        actorType: 'user',
        actorLabel,
        action: 'WEBHOOK_DELETED',
        targetType: 'webhook',
        targetId: webhookId,
        details: `Deleted webhook ${deleted[0].url}.`,
      });
      return true;
    }
    return false;
  },

  async listWebhookDeliveries(accountId: string, webhookId: string): Promise<GwWebhookDeliveryRecord[]> {
    const rows = await db
      .select()
      .from(gwWebhookDeliveries)
      .where(and(eq(gwWebhookDeliveries.accountId, accountId), eq(gwWebhookDeliveries.webhookId, webhookId)))
      .orderBy(desc(gwWebhookDeliveries.createdAt))
      .limit(40);
    return rows.map(mapWebhookDelivery);
  },

  async emitWebhookEvent(accountId: string, eventType: string, data: Record<string, any>): Promise<void> {
    const hooks = await db
      .select()
      .from(gwWebhooks)
      .where(and(eq(gwWebhooks.accountId, accountId), eq(gwWebhooks.isActive, true)));

    if (hooks.length === 0) return;

    const eventId = `gwevt_${crypto.randomUUID()}`;
    const nowIso = new Date().toISOString();
    const payloadJson = {
      id: eventId,
      event: eventType,
      timestamp: nowIso,
      data,
    };

    for (const hook of hooks) {
      const subscribed = Array.isArray(hook.events) ? hook.events : [];
      if (subscribed.length > 0 && !subscribed.includes(eventType) && !subscribed.includes('*')) {
        continue;
      }

      const [delivery] = await db
        .insert(gwWebhookDeliveries)
        .values({
          id: `gwwd_${crypto.randomUUID()}`,
          webhookId: hook.id,
          accountId,
          eventId,
          eventType,
          payloadJson,
          status: 'pending',
          attemptCount: 0,
          maxAttempts: 4,
          createdAt: nowIso,
        })
        .returning();

      dispatchWebhookDelivery(delivery, hook).catch(() => {});
    }
  },

  async processPendingWebhookDeliveries(): Promise<void> {
    const nowIso = new Date().toISOString();
    const pending = await db
      .select()
      .from(gwWebhookDeliveries)
      .where(
        and(
          eq(gwWebhookDeliveries.status, 'pending'),
          or(isNull(gwWebhookDeliveries.nextRetryAt), lte(gwWebhookDeliveries.nextRetryAt, nowIso))!
        )
      )
      .limit(25);

    for (const d of pending) {
      const [hook] = await db
        .select()
        .from(gwWebhooks)
        .where(eq(gwWebhooks.id, d.webhookId))
        .limit(1);
      if (!hook || !hook.isActive) continue;
      await dispatchWebhookDelivery(d, hook);
    }
  },

  async listAuditLogs(accountId: string): Promise<GwAuditLogRecord[]> {
    const rows = await db
      .select()
      .from(gwAuditLogs)
      .where(eq(gwAuditLogs.accountId, accountId))
      .orderBy(desc(gwAuditLogs.createdAt))
      .limit(60);
    return rows.map(mapAuditLog);
  },

  async getPackageReleaseStatus(
    packageId: string,
    githubReleases?: Record<string, GithubVerifiedAppRelease>
  ) {
    const [activeRelease] = await db
      .select()
      .from(gwAppReleases)
      .where(
        and(
          eq(gwAppReleases.packageId, packageId),
          eq(gwAppReleases.isActive, true),
          eq(gwAppReleases.signatureVerified, true)
        )
      )
      .orderBy(desc(gwAppReleases.versionCode), desc(gwAppReleases.publishedAt))
      .limit(1);

    const apkStoragePath = activeRelease?.apkStoragePath || '';
    const localAvailable = Boolean(
      activeRelease &&
        apkStoragePath &&
        isConfinedPath(apkStoragePath) &&
        fs.existsSync(apkStoragePath) &&
        fs.statSync(apkStoragePath).size > 0
    );

    const ghMap =
      githubReleases ??
      (await getGithubLatestVerifiedReleases().catch(
        () => ({}) as Record<string, GithubVerifiedAppRelease>
      ));
    const ghRelease = ghMap[packageId];
    const ghAvailable = Boolean(ghRelease && ghRelease.signatureVerified && ghRelease.apkSizeBytes > 0);

    const useGithub =
      ghAvailable &&
      (!localAvailable ||
        (ghRelease!.versionCode > (activeRelease?.versionCode ?? 0) ||
          (ghRelease!.versionCode === (activeRelease?.versionCode ?? 0) &&
            new Date(ghRelease!.publishedAt).getTime() >
              new Date(activeRelease?.publishedAt || 0).getTime())));

    const apkAvailable = localAvailable || ghAvailable;
    const isMainApp = packageId === MAIN_APP_PACKAGE_ID;
    const canonicalUrl = isMainApp
      ? '/downloads/stoqwise.apk'
      : '/downloads/stoqwise-sms-gateway.apk';
    const canonicalFileName = isMainApp ? 'stoqwise.apk' : 'stoqwise-sms-gateway.apk';

    return {
      appName: isMainApp ? 'STOQWISE' : 'STOQWISE SMS Gateway',
      packageId,
      description: isMainApp
        ? 'Full STOQWISE parcel management, storekeeping, customer waybill portal, and company dashboard Android app.'
        : 'Dedicated companion Android app that pairs with STOQWISE and transmits queued SMS messages through your company phone SIM card.',
      minAndroidVersion:
        (useGithub ? ghRelease?.minAndroidVersion : undefined) || MIN_ANDROID_VERSION,
      apkAvailable,
      versionName: useGithub
        ? ghRelease!.versionName
        : localAvailable
          ? activeRelease.versionName
          : undefined,
      versionCode: useGithub
        ? ghRelease!.versionCode
        : localAvailable
          ? activeRelease.versionCode
          : undefined,
      apkFileName: useGithub
        ? ghRelease!.assetName
        : localAvailable
          ? activeRelease.apkFileName || canonicalFileName
          : undefined,
      apkSizeBytes: useGithub
        ? ghRelease!.apkSizeBytes
        : localAvailable
          ? activeRelease.apkSizeBytes ?? fs.statSync(apkStoragePath).size
          : undefined,
      apkSha256: useGithub
        ? ghRelease!.apkSha256
        : localAvailable
          ? activeRelease.apkSha256 ?? undefined
          : undefined,
      signingCertSha256: useGithub
        ? ghRelease!.signingCertSha256
        : localAvailable
          ? activeRelease.signingCertSha256 ?? undefined
          : undefined,
      signatureVerified: apkAvailable,
      releaseNotes: useGithub
        ? `Published via GitHub Release ${ghRelease!.releaseTag}`
        : localAvailable
          ? activeRelease.releaseNotes ?? undefined
          : undefined,
      buildSource: useGithub
        ? 'github_releases'
        : localAvailable
          ? activeRelease.buildSource
          : undefined,
      releaseTag: useGithub ? ghRelease!.releaseTag : undefined,
      releaseUrl: useGithub ? ghRelease!.releaseUrl : undefined,
      publishedAt: useGithub
        ? ghRelease!.publishedAt
        : localAvailable
          ? activeRelease.publishedAt
          : undefined,
      apkDownloadUrl: apkAvailable ? canonicalUrl : undefined,
    };
  },

  async getAllAppDownloadStatuses(forceRefresh = false) {
    const ghReleases = await getGithubLatestVerifiedReleases(forceRefresh).catch(
      () => ({}) as Record<string, GithubVerifiedAppRelease>
    );
    const [mainApp, gatewayApp] = await Promise.all([
      this.getPackageReleaseStatus(MAIN_APP_PACKAGE_ID, ghReleases),
      this.getPackageReleaseStatus(DEFAULT_PACKAGE_ID, ghReleases),
    ]);
    return [mainApp, gatewayApp];
  },

  async getDownloadStatus(forceRefresh = false): Promise<GwReleaseStatusPayload> {
    const [apps, sourceInfo] = await Promise.all([
      this.getAllAppDownloadStatuses(forceRefresh),
      ensureSourceBundleZip().catch(() => ({
        exists: false,
        filePath: SOURCE_ZIP_PATH,
        sizeBytes: 0,
      })),
    ]);

    const gatewayApp = apps.find((a) => a.packageId === DEFAULT_PACKAGE_ID) || apps[1];

    return {
      apkAvailable: gatewayApp.apkAvailable,
      sourceAvailable: sourceInfo.exists,
      packageId: gatewayApp.packageId,
      appName: gatewayApp.appName,
      minAndroidVersion: gatewayApp.minAndroidVersion,
      versionName: gatewayApp.versionName,
      versionCode: gatewayApp.versionCode,
      apkFileName: gatewayApp.apkFileName,
      apkSizeBytes: gatewayApp.apkSizeBytes,
      apkSha256: gatewayApp.apkSha256,
      signingCertSha256: gatewayApp.signingCertSha256,
      signatureVerified: gatewayApp.signatureVerified,
      releaseNotes: gatewayApp.releaseNotes,
      buildSource: gatewayApp.buildSource,
      publishedAt: gatewayApp.publishedAt,
      sourceZipName: SOURCE_ZIP_FILENAME,
      sourceZipSizeBytes: sourceInfo.exists ? sourceInfo.sizeBytes : undefined,
      apkDownloadUrl: gatewayApp.apkAvailable ? '/downloads/stoqwise-sms-gateway.apk' : undefined,
      sourceDownloadUrl: sourceInfo.exists ? '/api/gateway/downloads/android-source.zip' : undefined,
      apps,
    };
  },

  async registerVerifiedApk(params: {
    versionName: string;
    versionCode: number;
    packageId: string;
    signingCertSha256: string;
    apkSha256Expected: string;
    releaseNotes?: string;
    buildSource?: string;
    apkBuffer: Buffer;
  }): Promise<{ success: boolean; statusCode?: number; error?: string; release?: any }> {
    const packageId = String(params.packageId || DEFAULT_PACKAGE_ID).trim();
    if (!SUPPORTED_PACKAGE_IDS.has(packageId)) {
      return {
        success: false,
        statusCode: 400,
        error: `Unexpected Android packageId '${packageId}'.`,
      };
    }

    const versionName = String(params.versionName || '').trim();
    const versionCode = Number(params.versionCode);
    const signingCertSha256 = String(params.signingCertSha256 || '').trim().toLowerCase();
    const expectedSha = String(params.apkSha256Expected || '').trim().toLowerCase();

    if (!versionName || !Number.isInteger(versionCode) || versionCode <= 0) {
      return { success: false, statusCode: 400, error: 'Valid versionName and positive integer versionCode are required.' };
    }
    if (!/^[a-f0-9]{64}$/.test(signingCertSha256)) {
      return { success: false, statusCode: 400, error: 'Valid 64-hex signingCertSha256 is required.' };
    }
    if (!Buffer.isBuffer(params.apkBuffer) || params.apkBuffer.length < 50_000) {
      return { success: false, statusCode: 400, error: 'APK binary is too small or corrupt.' };
    }
    if (params.apkBuffer.length > 150 * 1024 * 1024) {
      return { success: false, statusCode: 413, error: 'APK exceeds 150 MB size limit.' };
    }
    if (
      params.apkBuffer[0] !== 0x50 ||
      params.apkBuffer[1] !== 0x4b ||
      params.apkBuffer[2] !== 0x03 ||
      params.apkBuffer[3] !== 0x04
    ) {
      return { success: false, statusCode: 400, error: 'Binary failed APK/ZIP magic header check.' };
    }

    const computedSha = sha256Hex(params.apkBuffer);
    if (!/^[a-f0-9]{64}$/.test(expectedSha) || !timingSafeEqualStrings(computedSha, expectedSha)) {
      return { success: false, statusCode: 400, error: 'APK SHA-256 checksum mismatch.' };
    }

    ensureReleasesDir();
    const safeVersion = versionName.replace(/[^a-zA-Z0-9._-]/g, '_');
    const prefix = packageId === MAIN_APP_PACKAGE_ID ? 'stoqwise' : 'stoqwise-sms-gateway';
    const apkFileName = `${prefix}-v${safeVersion}-${versionCode}.apk`;
    const targetPath = path.resolve(RELEASES_DIR, apkFileName);
    if (!isConfinedPath(targetPath)) {
      return { success: false, statusCode: 400, error: 'Invalid release storage path.' };
    }

    fs.writeFileSync(targetPath, params.apkBuffer);
    const nowIso = new Date().toISOString();

    await db
      .update(gwAppReleases)
      .set({ isActive: false })
      .where(and(eq(gwAppReleases.isActive, true), eq(gwAppReleases.packageId, packageId)));

    const [inserted] = await db
      .insert(gwAppReleases)
      .values({
        id: `gwrel_${crypto.randomUUID()}`,
        packageId,
        versionName,
        versionCode,
        apkFileName,
        apkStoragePath: targetPath,
        apkSizeBytes: params.apkBuffer.length,
        apkSha256: computedSha,
        signingCertSha256,
        signatureVerified: true,
        releaseNotes: params.releaseNotes?.slice(0, 2000) ?? null,
        buildSource: params.buildSource || 'local_release_build',
        isActive: true,
        publishedAt: nowIso,
        createdAt: nowIso,
      })
      .returning();

    return {
      success: true,
      release: {
        id: inserted.id,
        packageId: inserted.packageId,
        versionName: inserted.versionName,
        versionCode: inserted.versionCode,
        apkSha256: inserted.apkSha256,
        apkSizeBytes: inserted.apkSizeBytes,
        publishedAt: inserted.publishedAt,
      },
    };
  },

  async publishApkRelease(params: {
    publishSecret: string;
    versionName: string;
    versionCode: number;
    packageId?: string;
    signingCertSha256: string;
    apkSha256Expected: string;
    releaseNotes?: string;
    buildSource?: string;
    apkBuffer: Buffer;
  }): Promise<{ success: boolean; statusCode?: number; error?: string; release?: any }> {
    const expectedSecret = (process.env.STOQWISE_RELEASE_PUBLISH_SECRET || '').trim();
    if (!expectedSecret) {
      return {
        success: false,
        statusCode: 503,
        error: 'STOQWISE_RELEASE_PUBLISH_SECRET is not configured on the server.',
      };
    }

    if (!timingSafeEqualStrings(params.publishSecret, expectedSecret)) {
      return { success: false, statusCode: 401, error: 'Invalid release publish authorization secret.' };
    }

    return this.registerVerifiedApk({
      versionName: params.versionName,
      versionCode: params.versionCode,
      packageId: String(params.packageId || DEFAULT_PACKAGE_ID).trim(),
      signingCertSha256: params.signingCertSha256,
      apkSha256Expected: params.apkSha256Expected,
      releaseNotes: params.releaseNotes,
      buildSource: params.buildSource || 'local_release_build',
      apkBuffer: params.apkBuffer,
    });
  },

  async getActiveApkFile(packageId: string = DEFAULT_PACKAGE_ID): Promise<{ filePath: string; fileName: string } | null> {
    const [active] = await db
      .select()
      .from(gwAppReleases)
      .where(
        and(
          eq(gwAppReleases.packageId, packageId),
          eq(gwAppReleases.isActive, true),
          eq(gwAppReleases.signatureVerified, true)
        )
      )
      .orderBy(desc(gwAppReleases.versionCode), desc(gwAppReleases.publishedAt))
      .limit(1);

    if (!active || !active.apkStoragePath) return null;
    if (!isConfinedPath(active.apkStoragePath) || !fs.existsSync(active.apkStoragePath)) {
      return null;
    }
    const defaultName =
      packageId === MAIN_APP_PACKAGE_ID ? 'stoqwise.apk' : 'stoqwise-sms-gateway.apk';
    return {
      filePath: active.apkStoragePath,
      fileName: active.apkFileName || defaultName,
    };
  },

  async adminGetOverview() {
    const [accounts, devices, msgStats, releases] = await Promise.all([
      db.select().from(gwUsers).orderBy(desc(gwUsers.createdAt)),
      db.select().from(gwDevices).orderBy(desc(gwDevices.updatedAt)),
      db
        .select({
          total: sql<number>`count(*)::int`,
          queued: sql<number>`count(*) filter (where ${gwMessages.status} in ('queued', 'processing'))::int`,
          sent: sql<number>`count(*) filter (where ${gwMessages.status} = 'sent')::int`,
          delivered: sql<number>`count(*) filter (where ${gwMessages.status} = 'delivered')::int`,
          failed: sql<number>`count(*) filter (where ${gwMessages.status} = 'failed')::int`,
        })
        .from(gwMessages),
      db.select().from(gwAppReleases).orderBy(desc(gwAppReleases.createdAt)).limit(20),
    ]);

    const mappedDevices = devices.map(mapDevice);
    const activeDevices = mappedDevices.filter((d) => d.status !== 'disconnected');
    const onlineDevices = activeDevices.filter((d) => d.effectiveOnline);

    // Aggregate per-account counts without exposing raw message bodies or private API keys
    const accountCounts = await db
      .select({
        accountId: gwMessages.accountId,
        total: sql<number>`count(*)::int`,
        failed: sql<number>`count(*) filter (where ${gwMessages.status} = 'failed')::int`,
      })
      .from(gwMessages)
      .groupBy(gwMessages.accountId);

    const countByAcc = new Map(accountCounts.map((r) => [r.accountId, r]));

    return {
      summary: {
        totalAccounts: accounts.length,
        activeAccounts: accounts.filter((a) => a.status === 'active').length,
        totalDevices: activeDevices.length,
        onlineDevices: onlineDevices.length,
        totalMessages: msgStats[0]?.total || 0,
        queuedMessages: msgStats[0]?.queued || 0,
        sentMessages: (msgStats[0]?.sent || 0) + (msgStats[0]?.delivered || 0),
        failedMessages: msgStats[0]?.failed || 0,
      },
      accounts: accounts.map((a) => ({
        id: a.id,
        email: a.email,
        fullName: a.fullName,
        emailVerified: a.emailVerified,
        status: a.status,
        rateLimitPerMinute: a.rateLimitPerMinute,
        dailySmsLimit: a.dailySmsLimit,
        maxDevices: a.maxDevices,
        deviceCount: activeDevices.filter((d) => d.accountId === a.id).length,
        onlineDeviceCount: onlineDevices.filter((d) => d.accountId === a.id).length,
        totalMessages: countByAcc.get(a.id)?.total || 0,
        failedMessages: countByAcc.get(a.id)?.failed || 0,
        createdAt: a.createdAt,
        lastLoginAt: a.lastLoginAt,
      })),
      devices: activeDevices.map((d) => ({
        id: d.id,
        accountId: d.accountId,
        deviceName: d.deviceName,
        manufacturer: d.manufacturer,
        deviceModel: d.deviceModel,
        status: d.status,
        effectiveOnline: d.effectiveOnline,
        smsPermissionGranted: d.smsPermissionGranted,
        batteryLevel: d.batteryLevel,
        lastHeartbeatAt: d.lastHeartbeatAt,
        lastError: d.lastError,
      })),
      releases: releases.map((r) => ({
        id: r.id,
        packageId: r.packageId,
        versionName: r.versionName,
        versionCode: r.versionCode,
        apkSizeBytes: r.apkSizeBytes,
        apkSha256: r.apkSha256,
        signatureVerified: r.signatureVerified,
        buildSource: r.buildSource,
        isActive: r.isActive,
        publishedAt: r.publishedAt,
      })),
    };
  },

  async adminUpdateAccount(params: {
    accountId: string;
    status?: 'active' | 'suspended';
    rateLimitPerMinute?: number;
    dailySmsLimit?: number;
    maxDevices?: number;
  }): Promise<GwUserAccount | null> {
    const [existing] = await db
      .select()
      .from(gwUsers)
      .where(eq(gwUsers.id, params.accountId))
      .limit(1);

    if (!existing) return null;
    const nowIso = new Date().toISOString();

    const [updated] = await db
      .update(gwUsers)
      .set({
        status:
          params.status === 'active' || params.status === 'suspended' ? params.status : existing.status,
        rateLimitPerMinute:
          typeof params.rateLimitPerMinute === 'number' && params.rateLimitPerMinute > 0
            ? Math.min(500, params.rateLimitPerMinute)
            : existing.rateLimitPerMinute,
        dailySmsLimit:
          typeof params.dailySmsLimit === 'number' && params.dailySmsLimit > 0
            ? Math.min(50000, params.dailySmsLimit)
            : existing.dailySmsLimit,
        maxDevices:
          typeof params.maxDevices === 'number' && params.maxDevices > 0
            ? Math.min(50, params.maxDevices)
            : existing.maxDevices,
        updatedAt: nowIso,
      })
      .where(eq(gwUsers.id, params.accountId))
      .returning();

    await writeAuditLog({
      accountId: updated.id,
      actorType: 'admin',
      actorLabel: 'STOQWISE Platform Admin',
      action: 'ACCOUNT_UPDATED_BY_ADMIN',
      targetType: 'account',
      targetId: updated.id,
      details: `Updated status=${updated.status}, rate=${updated.rateLimitPerMinute}/min, daily=${updated.dailySmsLimit}, maxDevices=${updated.maxDevices}.`,
    });

    return mapUser(updated);
  },
};
