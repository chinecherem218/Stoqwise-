import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { and, desc, eq, ilike, or } from 'drizzle-orm';
import { db } from '../src/db/index.ts';
import {
  auditLogs,
  branches,
  companies,
  smsCompanySettings,
  smsGatewayConfigs,
  smsGatewayLogs,
  smsTemplates,
} from '../src/db/schema.ts';
import type {
  Consignment,
  SmsCompanySettings,
  SmsGatewayApkInfo,
  SmsGatewayConfigSummary,
  SmsGatewayDashboardData,
  SmsGatewayLogRecord,
  SmsGatewayLogStatus,
  SmsTemplateRecord,
} from '../src/types.ts';
import {
  DEFAULT_SMS_TEMPLATES,
  PREVIOUS_DEFAULT_ARRIVAL_TEMPLATE,
  buildConditionalPriceInfo,
  normalizeReceiverNameForSms,
  renderSmsTemplate,
  validateSmsTemplateVariables,
} from '../src/utils/smsTemplateUtils.ts';
import {
  isHeadquartersBranch,
  isPlaceholderAddress,
  resolveParcelCollectionAddress,
} from '../src/utils/collectionAddressUtils.ts';
import {
  decryptGatewaySecret,
  encryptGatewaySecret,
  maskSecretValue,
  timingSafeEqualStrings,
  validateWebhookUrl,
} from './gatewaySecurity.ts';
import {
  getCapcom6ApkInfo,
  getCapcom6HostedApkPath,
} from './capcom6GatewayHosting.ts';
import { validateAndNormalizeSmsPhone } from './smsEngine.ts';

const SMS_GATE_CLOUD_BASE = (
  process.env.SMS_GATE_API_BASE || 'https://api.sms-gate.app/3rdparty/v1'
)
  .trim()
  .replace(/\/+$/, '');

const DIRECT_SMS_GATEWAY_DOWNLOAD_URL = '/api/sms-gateway/download-apk';

const OLD_DEFAULT_ARRIVAL_TEMPLATE =
  'Hello {{customer_name}}, your parcel ({{waybill_number}}) has arrived at {{company_name}} - {{branch_name}} ({{branch_address}}). Transport: {{transportation_price}}, Storekeeping: {{storekeeping_price}}. Call {{branch_phone}} for collection.';

export function getLocalSmsGatewayApkPath(): string | null {
  return getCapcom6HostedApkPath();
}

export function isLocalApkAvailable(): boolean {
  return Boolean(getCapcom6HostedApkPath());
}

export async function getDirectSmsGatewayApkInfo(): Promise<SmsGatewayApkInfo> {
  return getCapcom6ApkInfo();
}

function buildBasicAuthHeader(username: string, password: string): string {
  const token = Buffer.from(`${username}:${password}`, 'utf8').toString('base64');
  return `Basic ${token}`;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = 10000
): Promise<globalThis.Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function mapSettings(row: typeof smsCompanySettings.$inferSelect): SmsCompanySettings {
  return {
    companyId: row.companyId,
    smsEnabled: row.smsEnabled,
    triggerOnRegistration: false,
    triggerOnDispatch: false,
    triggerOnArrival: true,
    triggerOnCollection: false,
    rateLimitPerMinute: row.rateLimitPerMinute,
    minIntervalSeconds: row.minIntervalSeconds,
    maxRetries: row.maxRetries,
    testSmsVerifiedAt: row.testSmsVerifiedAt ?? undefined,
    updatedAt: row.updatedAt,
  };
}

function mapTemplate(row: typeof smsTemplates.$inferSelect): SmsTemplateRecord {
  return {
    id: row.id,
    companyId: row.companyId,
    eventType: 'arrival',
    templateBody: row.templateBody,
    isActive: row.isActive,
    updatedByName: row.updatedByName ?? undefined,
    updatedAt: row.updatedAt,
  };
}

function mapConfigSummary(
  row: typeof smsGatewayConfigs.$inferSelect | undefined,
  companyId: string
): SmsGatewayConfigSummary {
  if (!row) {
    return {
      companyId,
      connectionStatus: 'disconnected',
      hasPassword: false,
      autoSmsEnabled: false,
      webhookRegistered: false,
    };
  }
  return {
    companyId: row.companyId,
    connectionStatus:
      (row.connectionStatus as 'disconnected' | 'connected' | 'error') || 'disconnected',
    username: row.username ?? undefined,
    passwordMasked: row.passwordMasked ?? undefined,
    hasPassword: Boolean(row.passwordEncrypted),
    autoSmsEnabled: Boolean(row.autoSmsEnabled),
    ownerTestPhone: row.ownerTestPhone ?? undefined,
    webhookRegistered: Boolean(row.webhookSentId || row.webhookFailedId),
    webhookUrl: row.webhookRegisteredUrl ?? undefined,
    lastConnectedAt: row.lastConnectedAt ?? undefined,
    lastWebhookAt: row.lastWebhookAt ?? undefined,
    lastError: row.lastError ?? undefined,
  };
}

function mapLog(row: typeof smsGatewayLogs.$inferSelect): SmsGatewayLogRecord {
  return {
    id: row.id,
    companyId: row.companyId,
    branchId: row.branchId ?? undefined,
    branchName: row.branchName ?? undefined,
    consignmentId: row.consignmentId ?? undefined,
    waybillNumber: row.waybillNumber,
    eventType: row.eventType,
    recipientName: row.recipientName,
    recipientPhone: row.recipientPhone,
    messageBody: row.messageBody,
    gatewayMessageId: row.gatewayMessageId ?? undefined,
    status: row.status as SmsGatewayLogStatus,
    errorMessage: row.errorMessage ?? undefined,
    attemptCount: row.attemptCount,
    isTest: row.isTest,
    sentAt: row.sentAt ?? undefined,
    deliveredAt: row.deliveredAt ?? undefined,
    failedAt: row.failedAt ?? undefined,
    cancelledAt: row.cancelledAt ?? undefined,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

async function verifyCloudCredentials(params: {
  username: string;
  password: string;
}): Promise<{
  valid: boolean;
  existingWebhooks: Array<{ id?: string; url?: string; event?: string }>;
  error?: string;
}> {
  try {
    const res = await fetchWithTimeout(
      `${SMS_GATE_CLOUD_BASE}/webhooks`,
      {
        method: 'GET',
        headers: {
          Authorization: buildBasicAuthHeader(params.username, params.password),
        },
      },
      10000
    );

    if (res.status === 401 || res.status === 403) {
      return {
        valid: false,
        existingWebhooks: [],
        error:
          'Invalid Cloud Server username or password. Check the Cloud Server card inside the SMS Gateway app on your Android phone.',
      };
    }

    const data = await res.json().catch(() => null);
    if (!res.ok) {
      return {
        valid: false,
        existingWebhooks: [],
        error:
          (data && (data.message || data.error)) ||
          `SMS Gateway Cloud Server rejected verification (HTTP ${res.status}).`,
      };
    }

    return {
      valid: true,
      existingWebhooks: Array.isArray(data) ? data : [],
    };
  } catch (err: any) {
    return {
      valid: false,
      existingWebhooks: [],
      error:
        err?.name === 'AbortError'
          ? 'Timed out connecting to api.sms-gate.app. Check internet connection and try again.'
          : err?.message || 'Unable to reach api.sms-gate.app Cloud Server.',
    };
  }
}

async function registerCloudWebhooks(params: {
  companyId: string;
  username: string;
  password: string;
  webhookSecret: string;
  baseUrl?: string;
  existingWebhooks?: Array<{ id?: string; url?: string; event?: string }>;
}): Promise<{
  registered: boolean;
  webhookSentId?: string;
  webhookFailedId?: string;
  webhookDeliveredId?: string;
  webhookRegisteredUrl?: string;
  warning?: string;
}> {
  const cleanBase = String(params.baseUrl || process.env.APP_URL || '')
    .trim()
    .replace(/\/+$/, '');
  const candidateUrl = cleanBase
    ? `${cleanBase}/api/sms-gateway/webhook/${encodeURIComponent(params.companyId)}?token=${encodeURIComponent(params.webhookSecret)}`
    : '';

  const check = validateWebhookUrl(candidateUrl);
  if (!check.valid || !check.normalizedUrl || !check.normalizedUrl.startsWith('https://')) {
    return {
      registered: false,
      warning:
        'Connected to Cloud Server. Webhook status callbacks activate automatically once STOQWISE is accessed over a live HTTPS domain.',
    };
  }

  const webhookUrl = check.normalizedUrl;
  const authHeader = buildBasicAuthHeader(params.username, params.password);
  const safeSlug = params.companyId.replace(/[^a-zA-Z0-9]/g, '').slice(-10) || 'company';

  const targets = [
    { key: 'sent' as const, id: `stq_${safeSlug}_sent`, event: 'sms:sent' },
    { key: 'failed' as const, id: `stq_${safeSlug}_failed`, event: 'sms:failed' },
    { key: 'delivered' as const, id: `stq_${safeSlug}_delivered`, event: 'sms:delivered' },
  ];

  const existingById = new Map<string, { id?: string; url?: string; event?: string }>();
  for (const w of params.existingWebhooks || []) {
    if (w?.id) existingById.set(String(w.id), w);
  }

  const ids: Partial<Record<'sent' | 'failed' | 'delivered', string>> = {};
  const errors: string[] = [];

  for (const t of targets) {
    const existing = existingById.get(t.id);
    if (existing && existing.url === webhookUrl && existing.event === t.event) {
      ids[t.key] = t.id;
      continue;
    }

    if (existing) {
      await fetchWithTimeout(
        `${SMS_GATE_CLOUD_BASE}/webhooks/${encodeURIComponent(t.id)}`,
        {
          method: 'DELETE',
          headers: { Authorization: authHeader },
        },
        8000
      ).catch(() => {});
    }

    try {
      const res = await fetchWithTimeout(
        `${SMS_GATE_CLOUD_BASE}/webhooks`,
        {
          method: 'POST',
          headers: {
            Authorization: authHeader,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            id: t.id,
            url: webhookUrl,
            event: t.event,
          }),
        },
        8000
      );
      if (res.ok || res.status === 409) {
        ids[t.key] = t.id;
      } else {
        const body = await res.json().catch(() => ({}));
        errors.push(`${t.event}: ${body?.message || body?.error || `HTTP ${res.status}`}`);
      }
    } catch (err: any) {
      errors.push(`${t.event}: ${err?.message || 'network error'}`);
    }
  }

  return {
    registered: Boolean(ids.sent && ids.failed),
    webhookSentId: ids.sent,
    webhookFailedId: ids.failed,
    webhookDeliveredId: ids.delivered,
    webhookRegisteredUrl: webhookUrl,
    warning: errors.length > 0 ? `Webhook notice: ${errors.join('; ')}` : undefined,
  };
}

async function sendViaCloudServer(params: {
  username: string;
  password: string;
  phone: string;
  messageBody: string;
}): Promise<{
  ok: boolean;
  gatewayMessageId?: string;
  initialStatus: SmsGatewayLogStatus;
  error?: string;
}> {
  try {
    const res = await fetchWithTimeout(
      `${SMS_GATE_CLOUD_BASE}/messages`,
      {
        method: 'POST',
        headers: {
          Authorization: buildBasicAuthHeader(params.username, params.password),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          textMessage: { text: params.messageBody },
          phoneNumbers: [params.phone],
        }),
      },
      10000
    );

    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.id) {
      return {
        ok: false,
        initialStatus: 'FAILED',
        error:
          data?.message ||
          data?.error ||
          `Cloud Server rejected SMS request (HTTP ${res.status}).`,
      };
    }

    const rawState = String(data.state || '').toLowerCase();
    let initialStatus: SmsGatewayLogStatus = 'PENDING';
    if (rawState === 'sent') initialStatus = 'SENT';
    else if (rawState === 'delivered') initialStatus = 'DELIVERED';
    else if (rawState === 'failed') initialStatus = 'FAILED';

    return {
      ok: true,
      gatewayMessageId: String(data.id),
      initialStatus,
    };
  } catch (err: any) {
    return {
      ok: false,
      initialStatus: 'FAILED',
      error:
        err?.name === 'AbortError'
          ? 'Timed out sending SMS to api.sms-gate.app.'
          : err?.message || 'Failed to send SMS to Cloud Server.',
    };
  }
}

export const smsGateAppEngine = {
  async ensureCompanyDefaults(companyId: string): Promise<{
    config: typeof smsGatewayConfigs.$inferSelect;
    settings: SmsCompanySettings;
    templates: SmsTemplateRecord[];
  }> {
    const now = new Date().toISOString();

    let [configRow] = await db
      .select()
      .from(smsGatewayConfigs)
      .where(eq(smsGatewayConfigs.companyId, companyId))
      .limit(1);

    if (!configRow) {
      await db
        .insert(smsGatewayConfigs)
        .values({
          companyId,
          autoSmsEnabled: false,
          connectionStatus: 'disconnected',
          webhookSecret: crypto.randomBytes(20).toString('hex'),
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoNothing();

      [configRow] = await db
        .select()
        .from(smsGatewayConfigs)
        .where(eq(smsGatewayConfigs.companyId, companyId))
        .limit(1);
    }

    let [settingsRow] = await db
      .select()
      .from(smsCompanySettings)
      .where(eq(smsCompanySettings.companyId, companyId))
      .limit(1);

    if (!settingsRow) {
      await db
        .insert(smsCompanySettings)
        .values({
          companyId,
          smsEnabled: false,
          triggerOnRegistration: false,
          triggerOnDispatch: false,
          triggerOnArrival: true,
          triggerOnCollection: false,
          rateLimitPerMinute: 10,
          minIntervalSeconds: 5,
          maxRetries: 3,
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoNothing();

      [settingsRow] = await db
        .select()
        .from(smsCompanySettings)
        .where(eq(smsCompanySettings.companyId, companyId))
        .limit(1);
    }

    const existingTemplates = await db
      .select()
      .from(smsTemplates)
      .where(eq(smsTemplates.companyId, companyId));
    const existingArrival = existingTemplates.find((t) => t.eventType === 'arrival');

    if (
      existingArrival &&
      (existingArrival.templateBody.trim() === OLD_DEFAULT_ARRIVAL_TEMPLATE ||
        existingArrival.templateBody.trim() === PREVIOUS_DEFAULT_ARRIVAL_TEMPLATE.trim())
    ) {
      await db
        .update(smsTemplates)
        .set({ templateBody: DEFAULT_SMS_TEMPLATES.arrival, updatedAt: now })
        .where(eq(smsTemplates.id, existingArrival.id));
    } else if (!existingArrival) {
      await db
        .insert(smsTemplates)
        .values({
          id: `smstpl_${companyId}_arrival`,
          companyId,
          eventType: 'arrival',
          templateBody: DEFAULT_SMS_TEMPLATES.arrival,
          isActive: true,
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoNothing();
    }

    const finalTemplates = await db
      .select()
      .from(smsTemplates)
      .where(and(eq(smsTemplates.companyId, companyId), eq(smsTemplates.eventType, 'arrival')));

    return {
      config: configRow,
      settings: mapSettings(settingsRow),
      templates: finalTemplates.map(mapTemplate),
    };
  },

  async getDashboard(companyId: string): Promise<SmsGatewayDashboardData> {
    const { config, settings, templates } = await this.ensureCompanyDefaults(companyId);

    const [[companyRow], companyBranches, logRows] = await Promise.all([
      db.select().from(companies).where(eq(companies.id, companyId)).limit(1),
      db.select().from(branches).where(eq(branches.companyId, companyId)),
      db.select().from(smsGatewayLogs).where(eq(smsGatewayLogs.companyId, companyId)),
    ]);

    const hqAddressMissing = !companyRow || isPlaceholderAddress(companyRow.address);
    const branchesMissingAddress = companyBranches
      .filter((b) => b.status === 'active' && !isHeadquartersBranch(b) && isPlaceholderAddress(b.address))
      .map((b) => ({
        id: b.id,
        name: b.name,
        code: b.code,
        isHeadquarters: isHeadquartersBranch(b),
      }));

    const lagosDateParts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Africa/Lagos',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    const toLagosDateKey = (value: string | number | Date): string => {
      const d = value instanceof Date ? value : new Date(value);
      if (Number.isNaN(d.getTime())) return '';
      const parts = lagosDateParts.formatToParts(d);
      const y = parts.find((p) => p.type === 'year')?.value;
      const m = parts.find((p) => p.type === 'month')?.value;
      const day = parts.find((p) => p.type === 'day')?.value;
      return y && m && day ? `${y}-${m}-${day}` : '';
    };

    const todayLagosKey = toLagosDateKey(new Date());

    let pendingCount = 0;
    let sentCount = 0;
    let deliveredCount = 0;
    let failedCount = 0;
    let cancelledCount = 0;
    let todayTotal = 0;

    for (const row of logRows) {
      if (toLagosDateKey(row.createdAt) !== todayLagosKey) continue;
      todayTotal++;
      if (row.status === 'PENDING') pendingCount++;
      else if (row.status === 'SENT') sentCount++;
      else if (row.status === 'DELIVERED') deliveredCount++;
      else if (row.status === 'FAILED') failedCount++;
      else if (row.status === 'CANCELLED') cancelledCount++;
    }

    const apkInfo = await getDirectSmsGatewayApkInfo();

    return {
      config: mapConfigSummary(config, companyId),
      settings,
      templates,
      localApkAvailable: apkInfo.available,
      apkDownloadUrl: DIRECT_SMS_GATEWAY_DOWNLOAD_URL,
      officialApkUrl: DIRECT_SMS_GATEWAY_DOWNLOAD_URL,
      apkInfo,
      hqAddressMissing,
      branchesMissingAddress,
      stats: {
        totalLogs: logRows.length,
        todayTotal,
        statsDate: todayLagosKey,
        timezone: 'Africa/Lagos',
        pendingCount,
        sentCount,
        deliveredCount,
        failedCount,
        cancelledCount,
      },
    };
  },

  async connectCompanyGateway(params: {
    companyId: string;
    username: string;
    password?: string;
    ownerTestPhone?: string;
    baseUrl?: string;
    userId: string;
    userName: string;
  }): Promise<{
    success: boolean;
    config?: SmsGatewayConfigSummary;
    testSmsLog?: SmsGatewayLogRecord;
    warning?: string;
    error?: string;
  }> {
    const cleanUsername = String(params.username || '').trim();
    if (!cleanUsername) {
      return { success: false, error: 'Cloud Server Username is required.' };
    }

    const { config } = await this.ensureCompanyDefaults(params.companyId);

    let effectivePassword = String(params.password || '').trim();
    if (!effectivePassword && config.passwordEncrypted && config.username === cleanUsername) {
      try {
        effectivePassword = await decryptGatewaySecret(config.passwordEncrypted);
      } catch {
        effectivePassword = '';
      }
    }

    if (!effectivePassword) {
      return { success: false, error: 'Cloud Server Password is required.' };
    }

    const cleanOwnerPhone = String(params.ownerTestPhone || '').trim();
    let normalizedOwnerPhone = '';
    if (cleanOwnerPhone) {
      const check = validateAndNormalizeSmsPhone(cleanOwnerPhone);
      if (!check.isValid) {
        return { success: false, error: check.reason || 'Test phone number is invalid.' };
      }
      normalizedOwnerPhone = check.e164;
    }

    const verify = await verifyCloudCredentials({
      username: cleanUsername,
      password: effectivePassword,
    });

    if (!verify.valid) {
      const nowErr = new Date().toISOString();
      await db
        .update(smsGatewayConfigs)
        .set({
          lastError: verify.error || 'Credential check failed.',
          updatedByUserId: params.userId,
          updatedAt: nowErr,
        })
        .where(eq(smsGatewayConfigs.companyId, params.companyId));
      return { success: false, error: verify.error || 'Unable to verify Cloud Server credentials.' };
    }

    const webhookSecret = config.webhookSecret || crypto.randomBytes(20).toString('hex');
    const webhookRes = await registerCloudWebhooks({
      companyId: params.companyId,
      username: cleanUsername,
      password: effectivePassword,
      webhookSecret,
      baseUrl: params.baseUrl,
      existingWebhooks: verify.existingWebhooks,
    });

    const encryptedPassword = await encryptGatewaySecret(effectivePassword);
    const passwordMasked = maskSecretValue(effectivePassword, 2, 2);
    const now = new Date().toISOString();

    const [updated] = await db
      .update(smsGatewayConfigs)
      .set({
        username: cleanUsername,
        passwordEncrypted: encryptedPassword,
        passwordMasked,
        autoSmsEnabled: true,
        webhookSecret,
        webhookSentId: webhookRes.webhookSentId ?? null,
        webhookFailedId: webhookRes.webhookFailedId ?? null,
        webhookDeliveredId: webhookRes.webhookDeliveredId ?? null,
        webhookRegisteredUrl: webhookRes.webhookRegisteredUrl ?? null,
        connectionStatus: 'connected',
        ownerTestPhone: normalizedOwnerPhone || config.ownerTestPhone || null,
        lastConnectedAt: now,
        lastError: null,
        updatedByUserId: params.userId,
        updatedAt: now,
      })
      .where(eq(smsGatewayConfigs.companyId, params.companyId))
      .returning();

    await db
      .update(smsCompanySettings)
      .set({ smsEnabled: true, updatedByUserId: params.userId, updatedAt: now })
      .where(eq(smsCompanySettings.companyId, params.companyId));

    await db.insert(auditLogs).values({
      id: `aud_${Date.now()}_${Math.floor(Math.random() * 10000)}`,
      companyId: params.companyId,
      userId: params.userId,
      userName: params.userName,
      action: 'SMS_GATEWAY_CONNECTED',
      entityType: 'SMS_GATEWAY',
      entityId: params.companyId,
      details: `Connected Android SMS Gateway Cloud Server (user=${cleanUsername}, webhooks=${webhookRes.registered ? 'registered' : 'pending_https'})`,
      timestamp: now,
    });

    let testSmsLog: SmsGatewayLogRecord | undefined;
    if (normalizedOwnerPhone) {
      const testRes = await this.sendTestSms({
        companyId: params.companyId,
        recipientPhone: normalizedOwnerPhone,
        userId: params.userId,
        userName: params.userName,
      });
      testSmsLog = testRes.log;
    }

    return {
      success: true,
      config: mapConfigSummary(updated, params.companyId),
      testSmsLog,
      warning: webhookRes.warning,
    };
  },

  async setMasterKillSwitch(params: {
    companyId: string;
    enabled: boolean;
    userId: string;
    userName: string;
  }): Promise<{
    success: boolean;
    config?: SmsGatewayConfigSummary;
    cancelledCount?: number;
    error?: string;
  }> {
    const { config } = await this.ensureCompanyDefaults(params.companyId);

    if (params.enabled && (config.connectionStatus !== 'connected' || !config.passwordEncrypted)) {
      return {
        success: false,
        error: 'Save & Connect your Android SMS Gateway phone credentials first before turning Auto-SMS ON.',
      };
    }

    const now = new Date().toISOString();
    let cancelledCount = 0;

    if (!params.enabled) {
      const pendingRows = await db
        .update(smsGatewayLogs)
        .set({
          status: 'CANCELLED',
          cancelledAt: now,
          errorMessage: 'Cancelled because Auto-SMS Kill-Switch was turned OFF.',
          updatedAt: now,
        })
        .where(
          and(
            eq(smsGatewayLogs.companyId, params.companyId),
            eq(smsGatewayLogs.status, 'PENDING')
          )
        )
        .returning({ id: smsGatewayLogs.id, gatewayMessageId: smsGatewayLogs.gatewayMessageId });
      cancelledCount = pendingRows.length;

      // Best-effort cancellation on api.sms-gate.app for pending messages
      if (config.username && config.passwordEncrypted && pendingRows.length > 0) {
        try {
          const password = await decryptGatewaySecret(config.passwordEncrypted);
          const authHeader = buildBasicAuthHeader(config.username, password);
          for (const row of pendingRows) {
            if (row.gatewayMessageId) {
              void fetchWithTimeout(
                `${SMS_GATE_CLOUD_BASE}/messages/${encodeURIComponent(row.gatewayMessageId)}`,
                { method: 'DELETE', headers: { Authorization: authHeader } },
                5000
              ).catch(() => {});
            }
          }
        } catch {
          // ignore best-effort external cancel
        }
      }
    }

    const [updated] = await db
      .update(smsGatewayConfigs)
      .set({
        autoSmsEnabled: Boolean(params.enabled),
        updatedByUserId: params.userId,
        updatedAt: now,
      })
      .where(eq(smsGatewayConfigs.companyId, params.companyId))
      .returning();

    await db
      .update(smsCompanySettings)
      .set({
        smsEnabled: Boolean(params.enabled),
        updatedByUserId: params.userId,
        updatedAt: now,
      })
      .where(eq(smsCompanySettings.companyId, params.companyId));

    await db.insert(auditLogs).values({
      id: `aud_${Date.now()}_${Math.floor(Math.random() * 10000)}`,
      companyId: params.companyId,
      userId: params.userId,
      userName: params.userName,
      action: params.enabled ? 'SMS_GATEWAY_ENABLED' : 'SMS_GATEWAY_KILL_SWITCH_OFF',
      entityType: 'SMS_GATEWAY',
      entityId: params.companyId,
      details: params.enabled
        ? 'Turned Auto-SMS Master Switch ON'
        : `Turned Auto-SMS Master Switch OFF (cancelled ${cancelledCount} pending SMS)`,
      timestamp: now,
    });

    return {
      success: true,
      config: mapConfigSummary(updated, params.companyId),
      cancelledCount,
    };
  },

  async disconnectGateway(params: {
    companyId: string;
    userId: string;
    userName: string;
  }): Promise<{ success: boolean; config: SmsGatewayConfigSummary }> {
    const { config } = await this.ensureCompanyDefaults(params.companyId);
    const now = new Date().toISOString();

    if (config.username && config.passwordEncrypted) {
      try {
        const password = await decryptGatewaySecret(config.passwordEncrypted);
        const authHeader = buildBasicAuthHeader(config.username, password);
        for (const whId of [config.webhookSentId, config.webhookFailedId, config.webhookDeliveredId]) {
          if (whId) {
            await fetchWithTimeout(
              `${SMS_GATE_CLOUD_BASE}/webhooks/${encodeURIComponent(whId)}`,
              { method: 'DELETE', headers: { Authorization: authHeader } },
              5000
            ).catch(() => {});
          }
        }
      } catch {
        // ignore cleanup failure
      }
    }

    await db
      .update(smsGatewayLogs)
      .set({
        status: 'CANCELLED',
        cancelledAt: now,
        errorMessage: 'Cancelled when Android SMS Gateway was disconnected.',
        updatedAt: now,
      })
      .where(
        and(
          eq(smsGatewayLogs.companyId, params.companyId),
          eq(smsGatewayLogs.status, 'PENDING')
        )
      );

    const [updated] = await db
      .update(smsGatewayConfigs)
      .set({
        passwordEncrypted: null,
        passwordMasked: null,
        autoSmsEnabled: false,
        webhookSentId: null,
        webhookFailedId: null,
        webhookDeliveredId: null,
        webhookRegisteredUrl: null,
        connectionStatus: 'disconnected',
        lastError: null,
        updatedByUserId: params.userId,
        updatedAt: now,
      })
      .where(eq(smsGatewayConfigs.companyId, params.companyId))
      .returning();

    await db
      .update(smsCompanySettings)
      .set({ smsEnabled: false, updatedByUserId: params.userId, updatedAt: now })
      .where(eq(smsCompanySettings.companyId, params.companyId));

    await db.insert(auditLogs).values({
      id: `aud_${Date.now()}_${Math.floor(Math.random() * 10000)}`,
      companyId: params.companyId,
      userId: params.userId,
      userName: params.userName,
      action: 'SMS_GATEWAY_DISCONNECTED',
      entityType: 'SMS_GATEWAY',
      entityId: params.companyId,
      details: 'Disconnected Android SMS Gateway credentials and turned Auto-SMS OFF.',
      timestamp: now,
    });

    return { success: true, config: mapConfigSummary(updated, params.companyId) };
  },

  async saveArrivalTemplate(params: {
    companyId: string;
    templateBody: string;
    isActive?: boolean;
    userId: string;
    userName: string;
  }): Promise<{ success: boolean; template?: SmsTemplateRecord; error?: string }> {
    const validation = validateSmsTemplateVariables(params.templateBody);
    if (!validation.valid) {
      return { success: false, error: validation.error };
    }

    await this.ensureCompanyDefaults(params.companyId);
    const now = new Date().toISOString();

    const [updated] = await db
      .insert(smsTemplates)
      .values({
        id: `smstpl_${params.companyId}_arrival`,
        companyId: params.companyId,
        eventType: 'arrival',
        templateBody: params.templateBody.trim(),
        isActive: params.isActive !== undefined ? Boolean(params.isActive) : true,
        updatedByUserId: params.userId,
        updatedByName: params.userName,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [smsTemplates.companyId, smsTemplates.eventType],
        set: {
          templateBody: params.templateBody.trim(),
          isActive: params.isActive !== undefined ? Boolean(params.isActive) : true,
          updatedByUserId: params.userId,
          updatedByName: params.userName,
          updatedAt: now,
        },
      })
      .returning();

    return { success: true, template: mapTemplate(updated) };
  },

  async sendTestSms(params: {
    companyId: string;
    recipientPhone: string;
    userId: string;
    userName: string;
  }): Promise<{ success: boolean; log?: SmsGatewayLogRecord; error?: string }> {
    const phoneCheck = validateAndNormalizeSmsPhone(params.recipientPhone);
    if (!phoneCheck.isValid) {
      return { success: false, error: phoneCheck.reason || 'Invalid test phone number.' };
    }

    const { config } = await this.ensureCompanyDefaults(params.companyId);
    if (config.connectionStatus !== 'connected' || !config.username || !config.passwordEncrypted) {
      return {
        success: false,
        error: 'Connect your Android SMS Gateway username and password first before sending a Test SMS.',
      };
    }

    const password = await decryptGatewaySecret(config.passwordEncrypted);
    const now = new Date().toISOString();
    const id = `gwlog_test_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const messageBody = 'STOQWISE: Auto-SMS connected successfully!';

    const sendRes = await sendViaCloudServer({
      username: config.username,
      password,
      phone: phoneCheck.e164,
      messageBody,
    });

    const status: SmsGatewayLogStatus = sendRes.ok ? sendRes.initialStatus : 'FAILED';

    const [saved] = await db
      .insert(smsGatewayLogs)
      .values({
        id,
        companyId: params.companyId,
        waybillNumber: 'TEST-SMS',
        eventType: 'test',
        idempotencyKey: `test_${id}`,
        recipientName: params.userName,
        recipientPhone: phoneCheck.e164,
        messageBody,
        gatewayMessageId: sendRes.gatewayMessageId ?? null,
        status,
        errorMessage: sendRes.ok ? null : sendRes.error || 'Failed to queue test SMS.',
        attemptCount: 1,
        isTest: true,
        sentAt: status === 'SENT' ? now : null,
        deliveredAt: status === 'DELIVERED' ? now : null,
        failedAt: status === 'FAILED' ? now : null,
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    if (!sendRes.ok) {
      return {
        success: false,
        log: mapLog(saved),
        error: sendRes.error || 'Failed to dispatch test SMS.',
      };
    }

    return { success: true, log: mapLog(saved) };
  },

  async dispatchConsignmentNotification(params: {
    companyId: string;
    consignment: Consignment;
    eventType: 'registration' | 'arrival';
    overrideBranchId?: string;
  }): Promise<{ queued: boolean; logId?: string; status?: string; reason?: string }> {
    try {
      const { config, templates } = await this.ensureCompanyDefaults(params.companyId);

      if (!config.autoSmsEnabled) {
        return { queued: false, reason: 'Auto-SMS is turned OFF for this company.' };
      }
      if (config.connectionStatus !== 'connected' || !config.username || !config.passwordEncrypted) {
        return { queued: false, reason: 'Android SMS Gateway phone is not connected.' };
      }

      const idempotencyKey = `${params.eventType}:${params.consignment.id}`;
      const [existing] = await db
        .select({ id: smsGatewayLogs.id, status: smsGatewayLogs.status })
        .from(smsGatewayLogs)
        .where(eq(smsGatewayLogs.idempotencyKey, idempotencyKey))
        .limit(1);

      if (existing) {
        return {
          queued: false,
          logId: existing.id,
          status: existing.status,
          reason: `Duplicate ${params.eventType} SMS skipped.`,
        };
      }

      const [[companyRow], companyBranches] = await Promise.all([
        db.select().from(companies).where(eq(companies.id, params.companyId)).limit(1),
        db.select().from(branches).where(eq(branches.companyId, params.companyId)),
      ]);

      if (!companyRow || companyRow.isSuspended) {
        return { queued: false, reason: 'Company unavailable or suspended.' };
      }

      const resolution = resolveParcelCollectionAddress({
        company: companyRow,
        branches: companyBranches,
        consignment: params.consignment,
        overrideBranchId: params.overrideBranchId,
      });

      const phoneCheck = validateAndNormalizeSmsPhone(params.consignment.receiverPhone);
      const cleanName = normalizeReceiverNameForSms(params.consignment.receiverName);
      const now = new Date().toISOString();
      const logId = `gwlog_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;

      if (!phoneCheck.isValid) {
        await db
          .insert(smsGatewayLogs)
          .values({
            id: logId,
            companyId: params.companyId,
            branchId: resolution.branch?.id ?? params.overrideBranchId ?? null,
            branchName: resolution.branchName,
            consignmentId: params.consignment.id,
            waybillNumber: params.consignment.code,
            eventType: params.eventType,
            idempotencyKey,
            recipientName: cleanName,
            recipientPhone: String(params.consignment.receiverPhone || '').trim(),
            messageBody: '',
            status: 'SKIPPED',
            errorMessage: phoneCheck.reason || 'Receiver phone number is missing or invalid.',
            attemptCount: 0,
            isTest: false,
            createdAt: now,
            updatedAt: now,
          })
          .onConflictDoNothing();
        return { queued: false, logId, status: 'SKIPPED', reason: phoneCheck.reason };
      }

      if (resolution.isMissing) {
        await db
          .insert(smsGatewayLogs)
          .values({
            id: logId,
            companyId: params.companyId,
            branchId: resolution.branch?.id ?? params.overrideBranchId ?? null,
            branchName: resolution.branchName,
            consignmentId: params.consignment.id,
            waybillNumber: params.consignment.code,
            eventType: params.eventType,
            idempotencyKey,
            recipientName: cleanName,
            recipientPhone: phoneCheck.e164,
            messageBody: '',
            status: 'FAILED',
            errorMessage: resolution.missingReason,
            attemptCount: 0,
            isTest: false,
            failedAt: now,
            createdAt: now,
            updatedAt: now,
          })
          .onConflictDoNothing();
        return { queued: false, logId, status: 'FAILED', reason: resolution.missingReason };
      }

      const templateBody =
        templates.find((t) => t.eventType === 'arrival')?.templateBody ||
        DEFAULT_SMS_TEMPLATES.arrival;

      const conditionalPriceInfo = buildConditionalPriceInfo({
        waybillPrice: params.consignment.waybillPrice,
        storekeepingPrice: params.consignment.storekeepingPrice,
      });

      const hasWaybill =
        typeof params.consignment.waybillPrice === 'number' &&
        Number.isFinite(params.consignment.waybillPrice) &&
        params.consignment.waybillPrice > 0;
      const hasStorekeeping =
        typeof params.consignment.storekeepingPrice === 'number' &&
        Number.isFinite(params.consignment.storekeepingPrice) &&
        params.consignment.storekeepingPrice > 0;

      const totalNumeric =
        (hasWaybill ? Number(params.consignment.waybillPrice) : 0) +
        (hasStorekeeping ? Number(params.consignment.storekeepingPrice) : 0);

      const messageBody = renderSmsTemplate(templateBody, {
        customer_name: cleanName,
        company_name: companyRow.name,
        branch_name: resolution.branchName,
        waybill_number: params.consignment.code,
        parcel_description: params.consignment.description || `${params.consignment.parcelCount} parcel(s)`,
        destination: params.consignment.toCity || resolution.branchName,
        branch_address: resolution.address,
        branch_phone: resolution.branchPhone || companyRow.contactPhone || '',
        conditional_price_info: conditionalPriceInfo,
        transportation_price: hasWaybill ? `₦${Number(params.consignment.waybillPrice).toLocaleString('en-NG')}` : '',
        storekeeping_price: hasStorekeeping ? `₦${Number(params.consignment.storekeepingPrice).toLocaleString('en-NG')}` : '',
        total_amount: totalNumeric > 0 ? `₦${totalNumeric.toLocaleString('en-NG')}` : '',
      });

      const password = await decryptGatewaySecret(config.passwordEncrypted);
      const sendRes = await sendViaCloudServer({
        username: config.username,
        password,
        phone: phoneCheck.e164,
        messageBody,
      });

      const status: SmsGatewayLogStatus = sendRes.ok ? sendRes.initialStatus : 'FAILED';
      await db
        .insert(smsGatewayLogs)
        .values({
          id: logId,
          companyId: params.companyId,
          branchId: resolution.branch?.id ?? params.overrideBranchId ?? null,
          branchName: resolution.branchName,
          consignmentId: params.consignment.id,
          waybillNumber: params.consignment.code,
          eventType: params.eventType,
          idempotencyKey,
          recipientName: cleanName,
          recipientPhone: phoneCheck.e164,
          messageBody,
          gatewayMessageId: sendRes.gatewayMessageId ?? null,
          status,
          errorMessage: sendRes.ok ? null : sendRes.error || 'Failed to submit SMS to Cloud Server.',
          attemptCount: 1,
          isTest: false,
          sentAt: status === 'SENT' ? now : null,
          deliveredAt: status === 'DELIVERED' ? now : null,
          failedAt: status === 'FAILED' ? now : null,
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoNothing();

      return { queued: sendRes.ok, logId, status };
    } catch (err) {
      console.error(`[STOQWISE Android SMS Gateway] ${params.eventType} SMS failed:`, err);
      return { queued: false, reason: `${params.eventType} SMS trigger encountered an error.` };
    }
  },

  async handleParcelRegistration(params: {
    companyId: string;
    consignment: Consignment;
  }): Promise<{ queued: boolean; logId?: string; status?: string; reason?: string }> {
    return this.dispatchConsignmentNotification({
      companyId: params.companyId,
      consignment: params.consignment,
      eventType: 'registration',
    });
  },

  async handleParcelArrival(params: {
    companyId: string;
    consignment: Consignment;
    overrideBranchId?: string;
  }): Promise<{ queued: boolean; logId?: string; status?: string; reason?: string }> {
    return this.dispatchConsignmentNotification({
      companyId: params.companyId,
      consignment: params.consignment,
      eventType: 'arrival',
      overrideBranchId: params.overrideBranchId,
    });
  },

  async retryLog(params: {
    companyId: string;
    logId: string;
    userId: string;
    userName: string;
  }): Promise<{ success: boolean; log?: SmsGatewayLogRecord; error?: string }> {
    const [row] = await db
      .select()
      .from(smsGatewayLogs)
      .where(and(eq(smsGatewayLogs.id, params.logId), eq(smsGatewayLogs.companyId, params.companyId)))
      .limit(1);

    if (!row) {
      return { success: false, error: 'SMS log record not found in your company.' };
    }

    const { config } = await this.ensureCompanyDefaults(params.companyId);
    if (config.connectionStatus !== 'connected' || !config.username || !config.passwordEncrypted) {
      return { success: false, error: 'Connect your Android SMS Gateway phone before retrying.' };
    }

    const phoneCheck = validateAndNormalizeSmsPhone(row.recipientPhone);
    if (!phoneCheck.isValid) {
      return { success: false, error: phoneCheck.reason || 'Recipient phone number is invalid.' };
    }
    if (!row.messageBody.trim()) {
      return { success: false, error: 'Message content is empty (check missing address before retry).' };
    }

    const password = await decryptGatewaySecret(config.passwordEncrypted);
    const now = new Date().toISOString();
    const sendRes = await sendViaCloudServer({
      username: config.username,
      password,
      phone: phoneCheck.e164,
      messageBody: row.messageBody,
    });

    const nextStatus: SmsGatewayLogStatus = sendRes.ok ? sendRes.initialStatus : 'FAILED';
    const [updated] = await db
      .update(smsGatewayLogs)
      .set({
        gatewayMessageId: sendRes.gatewayMessageId ?? row.gatewayMessageId,
        status: nextStatus,
        attemptCount: (row.attemptCount || 0) + 1,
        errorMessage: sendRes.ok ? null : sendRes.error || 'Retry failed.',
        sentAt: nextStatus === 'SENT' ? now : row.sentAt,
        deliveredAt: nextStatus === 'DELIVERED' ? now : row.deliveredAt,
        failedAt: nextStatus === 'FAILED' ? now : null,
        updatedAt: now,
      })
      .where(eq(smsGatewayLogs.id, row.id))
      .returning();

    if (!sendRes.ok) {
      return { success: false, log: mapLog(updated), error: sendRes.error };
    }
    return { success: true, log: mapLog(updated) };
  },

  async syncLogStatusFromCloud(params: {
    companyId: string;
    logId: string;
  }): Promise<{ success: boolean; log?: SmsGatewayLogRecord; error?: string }> {
    const [row] = await db
      .select()
      .from(smsGatewayLogs)
      .where(and(eq(smsGatewayLogs.id, params.logId), eq(smsGatewayLogs.companyId, params.companyId)))
      .limit(1);

    if (!row || !row.gatewayMessageId) {
      return { success: false, error: 'No gateway message ID recorded for this SMS.' };
    }

    const { config } = await this.ensureCompanyDefaults(params.companyId);
    if (!config.username || !config.passwordEncrypted) {
      return { success: false, error: 'Gateway credentials not configured.' };
    }

    const password = await decryptGatewaySecret(config.passwordEncrypted);
    try {
      const res = await fetchWithTimeout(
        `${SMS_GATE_CLOUD_BASE}/messages/${encodeURIComponent(row.gatewayMessageId)}`,
        {
          method: 'GET',
          headers: { Authorization: buildBasicAuthHeader(config.username, password) },
        },
        8000
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        return {
          success: false,
          error: data?.message || data?.error || `Cloud Server status check returned HTTP ${res.status}`,
        };
      }

      const state = String(data?.state || '').toLowerCase();
      const now = new Date().toISOString();
      let nextStatus: SmsGatewayLogStatus = row.status as SmsGatewayLogStatus;
      if (state === 'sent' && row.status !== 'DELIVERED') nextStatus = 'SENT';
      else if (state === 'delivered') nextStatus = 'DELIVERED';
      else if (state === 'failed') nextStatus = 'FAILED';

      const [updated] = await db
        .update(smsGatewayLogs)
        .set({
          status: nextStatus,
          sentAt: nextStatus === 'SENT' || nextStatus === 'DELIVERED' ? row.sentAt || now : row.sentAt,
          deliveredAt: nextStatus === 'DELIVERED' ? row.deliveredAt || now : row.deliveredAt,
          failedAt: nextStatus === 'FAILED' ? row.failedAt || now : row.failedAt,
          updatedAt: now,
        })
        .where(eq(smsGatewayLogs.id, row.id))
        .returning();

      return { success: true, log: mapLog(updated) };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Failed to sync message status.' };
    }
  },

  async listLogs(params: {
    companyId: string;
    status?: string;
    search?: string;
    limit?: number;
  }): Promise<SmsGatewayLogRecord[]> {
    const conditions = [eq(smsGatewayLogs.companyId, params.companyId)];
    if (params.status && params.status !== 'ALL') {
      conditions.push(eq(smsGatewayLogs.status, params.status));
    }
    const q = (params.search || '').trim();
    if (q) {
      conditions.push(
        or(
          ilike(smsGatewayLogs.waybillNumber, `%${q}%`),
          ilike(smsGatewayLogs.recipientName, `%${q}%`),
          ilike(smsGatewayLogs.recipientPhone, `%${q}%`)
        )!
      );
    }

    const rows = await db
      .select()
      .from(smsGatewayLogs)
      .where(and(...conditions))
      .orderBy(desc(smsGatewayLogs.createdAt))
      .limit(Math.min(100, Math.max(1, params.limit || 50)));

    return rows.map(mapLog);
  },

  async handleIncomingWebhook(params: {
    companyId: string;
    token: string;
    body: any;
  }): Promise<{ statusCode: number; ok: boolean; matched?: boolean; error?: string }> {
    const [config] = await db
      .select()
      .from(smsGatewayConfigs)
      .where(eq(smsGatewayConfigs.companyId, params.companyId))
      .limit(1);

    if (!config || !config.webhookSecret) {
      return { statusCode: 404, ok: false, error: 'Company SMS Gateway webhook configuration not found.' };
    }

    if (!params.token || !timingSafeEqualStrings(params.token, config.webhookSecret)) {
      return { statusCode: 401, ok: false, error: 'Invalid webhook authentication token.' };
    }

    const event = String(params.body?.event || '').toLowerCase().trim();
    const payload = params.body?.payload || {};
    const gatewayMessageId = String(
      payload.messageId || payload.id || params.body?.messageId || ''
    ).trim();

    const now = new Date().toISOString();
    await db
      .update(smsGatewayConfigs)
      .set({ lastWebhookAt: now, updatedAt: now })
      .where(eq(smsGatewayConfigs.companyId, params.companyId));

    if (!gatewayMessageId) {
      return { statusCode: 200, ok: true, matched: false };
    }

    const [logRow] = await db
      .select()
      .from(smsGatewayLogs)
      .where(
        and(
          eq(smsGatewayLogs.companyId, params.companyId),
          eq(smsGatewayLogs.gatewayMessageId, gatewayMessageId)
        )
      )
      .limit(1);

    if (!logRow) {
      return { statusCode: 200, ok: true, matched: false };
    }

    if (event === 'sms:sent') {
      if (logRow.status !== 'DELIVERED') {
        await db
          .update(smsGatewayLogs)
          .set({
            status: 'SENT',
            sentAt: String(payload.sentAt || now),
            errorMessage: null,
            updatedAt: now,
          })
          .where(eq(smsGatewayLogs.id, logRow.id));
      }
    } else if (event === 'sms:delivered') {
      await db
        .update(smsGatewayLogs)
        .set({
          status: 'DELIVERED',
          sentAt: logRow.sentAt || now,
          deliveredAt: String(payload.deliveredAt || now),
          errorMessage: null,
          updatedAt: now,
        })
        .where(eq(smsGatewayLogs.id, logRow.id));
    } else if (event === 'sms:failed') {
      await db
        .update(smsGatewayLogs)
        .set({
          status: 'FAILED',
          failedAt: String(payload.failedAt || now),
          errorMessage: String(payload.reason || 'Phone or SIM card failed to send SMS.'),
          updatedAt: now,
        })
        .where(eq(smsGatewayLogs.id, logRow.id));
    }

    return { statusCode: 200, ok: true, matched: true };
  },

  async getAdminOverview(): Promise<{
    summary: {
      totalCompanies: number;
      connectedCount: number;
      autoSmsActiveCount: number;
      errorConnectionsCount: number;
      disconnectedCount: number;
      pendingQueueCount: number;
      sentCount: number;
      deliveredCount: number;
      failedCount: number;
      totalMessages: number;
      todayMessages: number;
    };
    connections: Array<{
      companyId: string;
      companyName: string;
      companyCode: string;
      state: string;
      connectionStatus: string;
      autoSmsEnabled: boolean;
      usernameMasked: string | null;
      passwordMasked: string | null;
      webhookRegistered: boolean;
      lastConnectedAt: string | null;
      lastWebhookAt: string | null;
      lastError: string | null;
    }>;
    companyUsage: Array<{
      companyId: string;
      companyName: string;
      companyCode: string;
      state: string;
      connectionStatus: string;
      autoSmsEnabled: boolean;
      total: number;
      todayTotal: number;
      pending: number;
      sent: number;
      delivered: number;
      failed: number;
      cancelled: number;
    }>;
    recentErrors: Array<{
      id: string;
      companyName: string;
      companyCode: string;
      waybillNumber: string;
      branchName: string;
      eventType: string;
      recipientPhoneMasked: string;
      contentPrivacyNote: string;
      failureReason: string;
      attemptCount: number;
      updatedAt: string;
    }>;
  }> {
    const [companyRows, configRows, logRows] = await Promise.all([
      db.select().from(companies),
      db.select().from(smsGatewayConfigs),
      db.select().from(smsGatewayLogs).orderBy(desc(smsGatewayLogs.updatedAt)),
    ]);

    const companyMap = new Map(companyRows.map((c) => [c.id, c]));
    const configMap = new Map(configRows.map((cfg) => [cfg.companyId, cfg]));

    const maskPhone = (raw: string | null | undefined): string => {
      const digits = String(raw || '').replace(/[^\d+]/g, '');
      if (!digits) return '—';
      if (digits.length <= 6) return '***';
      return `${digits.slice(0, 4)}****${digits.slice(-3)}`;
    };

    const lagosDateParts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Africa/Lagos',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    const toLagosDateKey = (value: string | number | Date): string => {
      const d = value instanceof Date ? value : new Date(value);
      if (Number.isNaN(d.getTime())) return '';
      const parts = lagosDateParts.formatToParts(d);
      const y = parts.find((p) => p.type === 'year')?.value;
      const m = parts.find((p) => p.type === 'month')?.value;
      const day = parts.find((p) => p.type === 'day')?.value;
      return y && m && day ? `${y}-${m}-${day}` : '';
    };
    const todayLagosKey = toLagosDateKey(new Date());

    let connectedCount = 0;
    let autoSmsActiveCount = 0;
    let errorConnectionsCount = 0;
    let disconnectedCount = 0;

    const connections = companyRows
      .map((c) => {
        const cfg = configMap.get(c.id);
        const status = cfg?.connectionStatus || 'disconnected';
        const autoOn = Boolean(cfg?.autoSmsEnabled && status === 'connected');
        if (status === 'connected') connectedCount++;
        else if (status === 'error') errorConnectionsCount++;
        else disconnectedCount++;
        if (autoOn) autoSmsActiveCount++;

        return {
          companyId: c.id,
          companyName: c.name,
          companyCode: c.code || '',
          state: c.state || '',
          connectionStatus: status,
          autoSmsEnabled: autoOn,
          usernameMasked: cfg?.username ? maskSecretValue(cfg.username, 2, 2) : null,
          passwordMasked: cfg?.passwordMasked || null,
          webhookRegistered: Boolean(cfg?.webhookRegisteredUrl),
          lastConnectedAt: cfg?.lastConnectedAt || null,
          lastWebhookAt: cfg?.lastWebhookAt || null,
          lastError: cfg?.lastError || null,
        };
      })
      .sort((a, b) => {
        const rank = (s: string) => (s === 'connected' ? 0 : s === 'error' ? 1 : 2);
        return rank(a.connectionStatus) - rank(b.connectionStatus) || a.companyName.localeCompare(b.companyName);
      });

    let pendingQueueCount = 0;
    let sentCount = 0;
    let deliveredCount = 0;
    let failedCount = 0;
    let todayMessages = 0;

    const usageMap = new Map<
      string,
      {
        total: number;
        todayTotal: number;
        pending: number;
        sent: number;
        delivered: number;
        failed: number;
        cancelled: number;
      }
    >();

    for (const row of logRows) {
      const isToday = toLagosDateKey(row.createdAt) === todayLagosKey;
      if (isToday) todayMessages++;
      if (row.status === 'PENDING') pendingQueueCount++;
      else if (row.status === 'SENT') sentCount++;
      else if (row.status === 'DELIVERED') deliveredCount++;
      else if (row.status === 'FAILED') failedCount++;

      const cur = usageMap.get(row.companyId) || {
        total: 0,
        todayTotal: 0,
        pending: 0,
        sent: 0,
        delivered: 0,
        failed: 0,
        cancelled: 0,
      };
      cur.total++;
      if (isToday) cur.todayTotal++;
      if (row.status === 'PENDING') cur.pending++;
      else if (row.status === 'SENT') cur.sent++;
      else if (row.status === 'DELIVERED') cur.delivered++;
      else if (row.status === 'FAILED') cur.failed++;
      else if (row.status === 'CANCELLED' || row.status === 'SKIPPED') cur.cancelled++;
      usageMap.set(row.companyId, cur);
    }

    const companyUsage = companyRows
      .map((c) => {
        const cfg = configMap.get(c.id);
        const u = usageMap.get(c.id) || {
          total: 0,
          todayTotal: 0,
          pending: 0,
          sent: 0,
          delivered: 0,
          failed: 0,
          cancelled: 0,
        };
        return {
          companyId: c.id,
          companyName: c.name,
          companyCode: c.code || '',
          state: c.state || '',
          connectionStatus: cfg?.connectionStatus || 'disconnected',
          autoSmsEnabled: Boolean(cfg?.autoSmsEnabled && cfg?.connectionStatus === 'connected'),
          ...u,
        };
      })
      .sort((a, b) => b.total - a.total || a.companyName.localeCompare(b.companyName));

    const recentErrors = logRows
      .filter((row) => row.status === 'FAILED')
      .slice(0, 50)
      .map((row) => {
        const comp = companyMap.get(row.companyId);
        return {
          id: row.id,
          companyName: comp?.name || 'Unknown Company',
          companyCode: comp?.code || '',
          waybillNumber: row.waybillNumber,
          branchName: row.branchName || '—',
          eventType: row.eventType,
          recipientPhoneMasked: maskPhone(row.recipientPhone),
          contentPrivacyNote: 'Message body hidden for privacy',
          failureReason: row.errorMessage || 'Phone or SIM card failed to send SMS.',
          attemptCount: row.attemptCount || 1,
          updatedAt: row.updatedAt,
        };
      });

    return {
      summary: {
        totalCompanies: companyRows.length,
        connectedCount,
        autoSmsActiveCount,
        errorConnectionsCount,
        disconnectedCount,
        pendingQueueCount,
        sentCount,
        deliveredCount,
        failedCount,
        totalMessages: logRows.length,
        todayMessages,
      },
      connections,
      companyUsage,
      recentErrors,
    };
  },
};
