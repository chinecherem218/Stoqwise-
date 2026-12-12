import crypto from 'crypto';
import { db } from '../src/db/index.ts';
import {
  branches,
  companies,
  consignments,
  auditLogs,
  smsCompanySettings,
  smsGateways,
  smsTemplates,
  smsSenderApplications,
  smsMessages,
  smsAttempts,
  stoqwiseGatewayConnections,
} from '../src/db/schema.ts';
import { and, desc, eq, gte, inArray, isNull, lte, sql } from 'drizzle-orm';
import {
  Consignment,
  SmsActivationChecklist,
  SmsAttemptRecord,
  SmsCompanySettings,
  SmsDashboardOverview,
  SmsEventType,
  SmsGatewayDevice,
  SmsGatewayStatus,
  SmsMessageEventType,
  SmsMessageRecord,
  SmsMessageStatus,
  SmsSenderApplication,
  SmsSenderApprovalStatus,
  SmsTemplateRecord,
  StoqwiseGatewayConnectionSummary,
  StoqwiseGatewayDeviceSnapshot,
} from '../src/types.ts';
import {
  DEFAULT_SMS_TEMPLATES,
  estimateSmsSegments,
  formatConsignmentPricesForSms,
  normalizeReceiverNameForSms,
  renderSmsTemplate,
  validateSmsTemplateVariables,
} from '../src/utils/smsTemplateUtils.ts';
import {
  decryptGatewaySecret,
  encryptGatewaySecret,
  maskSecretValue,
  stoqwiseGatewayClient,
} from './stoqwiseGatewayClient.ts';

const HEARTBEAT_OFFLINE_THRESHOLD_MS = 3 * 60 * 1000; // 3 minutes without heartbeat => disconnected
const PAIRING_CODE_TTL_MS = 30 * 60 * 1000; // 30 minutes
const JOB_LEASE_DURATION_MS = 120 * 1000; // 2 minutes for Android phone to confirm SIM transmission

const SMS_EVENTS: SmsEventType[] = ['registration', 'dispatch', 'arrival', 'collection'];

function hashSecret(raw: string): string {
  const pepper = process.env.STOQWISE_GATEWAY_SECRET || 'stoqwise-sms-gateway-v1';
  return crypto.createHmac('sha256', pepper).update(String(raw || '')).digest('hex');
}

function generatePairingCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let part1 = '';
  let part2 = '';
  const bytes = crypto.randomBytes(8);
  for (let i = 0; i < 4; i++) part1 += alphabet[bytes[i] % alphabet.length];
  for (let i = 4; i < 8; i++) part2 += alphabet[bytes[i] % alphabet.length];
  return `STQ-${part1}-${part2}`;
}

function generateGatewayToken(): string {
  return `stqgw_${crypto.randomBytes(32).toString('hex')}`;
}

export interface NormalizedSmsPhone {
  isValid: boolean;
  e164: string;
  reason?: string;
}

export function validateAndNormalizeSmsPhone(rawPhone?: string | null): NormalizedSmsPhone {
  const trimmed = String(rawPhone || '').trim();
  if (!trimmed) {
    return { isValid: false, e164: '', reason: 'Receiver phone number is missing.' };
  }
  const lower = trimmed.toLowerCase();
  if (
    lower === 'not provided' ||
    lower === 'no phone' ||
    lower === 'none' ||
    lower === 'n/a' ||
    lower === 'pending'
  ) {
    return { isValid: false, e164: trimmed, reason: 'Receiver phone number was marked as not provided.' };
  }

  const compact = trimmed.replace(/[\s\-().]/g, '');
  const hasPlus = compact.startsWith('+');
  let digits = compact.replace(/\D/g, '');

  if (!digits) {
    return { isValid: false, e164: trimmed, reason: 'Phone number contains no dialable digits.' };
  }
  if (!hasPlus && digits.startsWith('00') && digits.length > 10) {
    digits = digits.slice(2);
  }
  if (!hasPlus && digits.startsWith('0') && digits.length >= 10 && digits.length <= 12) {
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
      reason: `Phone number '${trimmed}' is incomplete or invalid (requires 7-15 dialable digits).`,
    };
  }

  return {
    isValid: true,
    e164: `+${digits}`,
  };
}

function computeGatewayOnline(row: typeof smsGateways.$inferSelect): boolean {
  if (row.status === 'suspended' || row.status === 'replaced' || row.status === 'pending_pairing') {
    return false;
  }
  if (row.status === 'disconnected' || row.status === 'error') {
    return false;
  }
  if (!row.lastHeartbeatAt) return false;
  const lastMs = new Date(row.lastHeartbeatAt).getTime();
  if (isNaN(lastMs)) return false;
  return Date.now() - lastMs <= HEARTBEAT_OFFLINE_THRESHOLD_MS;
}

function mapSettings(row: typeof smsCompanySettings.$inferSelect): SmsCompanySettings {
  return {
    companyId: row.companyId,
    smsEnabled: row.smsEnabled,
    triggerOnRegistration: row.triggerOnRegistration,
    triggerOnDispatch: row.triggerOnDispatch,
    triggerOnArrival: row.triggerOnArrival,
    triggerOnCollection: row.triggerOnCollection,
    rateLimitPerMinute: row.rateLimitPerMinute,
    minIntervalSeconds: row.minIntervalSeconds,
    maxRetries: row.maxRetries,
    testSmsVerifiedAt: row.testSmsVerifiedAt ?? undefined,
    updatedAt: row.updatedAt,
  };
}

function mapGateway(row: typeof smsGateways.$inferSelect): SmsGatewayDevice {
  const effectiveOnline = computeGatewayOnline(row);
  let effectiveStatus: SmsGatewayStatus = row.status as SmsGatewayStatus;
  if (effectiveStatus === 'connected' && !effectiveOnline) {
    effectiveStatus = 'disconnected';
  }
  return {
    id: row.id,
    companyId: row.companyId,
    branchId: row.branchId ?? undefined,
    deviceName: row.deviceName,
    deviceModel: row.deviceModel ?? undefined,
    androidVersion: row.androidVersion ?? undefined,
    appVersion: row.appVersion ?? undefined,
    simSlotLabel: row.simSlotLabel ?? undefined,
    simCarrier: row.simCarrier ?? undefined,
    simPhoneNumber: row.simPhoneNumber ?? undefined,
    status: effectiveStatus,
    effectiveOnline,
    smsPermissionGranted: row.smsPermissionGranted,
    simAvailable: row.simAvailable,
    batteryLevel: row.batteryLevel ?? undefined,
    networkType: row.networkType ?? undefined,
    lastHeartbeatAt: row.lastHeartbeatAt ?? undefined,
    lastSentAt: row.lastSentAt ?? undefined,
    lastError: row.lastError ?? undefined,
    suspendedReason: row.suspendedReason ?? undefined,
    pairedAt: row.pairedAt ?? undefined,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapTemplate(row: typeof smsTemplates.$inferSelect): SmsTemplateRecord {
  return {
    id: row.id,
    companyId: row.companyId,
    eventType: row.eventType as SmsEventType,
    templateBody: row.templateBody,
    isActive: row.isActive,
    updatedByName: row.updatedByName ?? undefined,
    updatedAt: row.updatedAt,
  };
}

function mapSenderApp(row: typeof smsSenderApplications.$inferSelect): SmsSenderApplication {
  return {
    id: row.id,
    companyId: row.companyId,
    branchId: row.branchId ?? undefined,
    scopeType: (row.scopeType as 'company' | 'branch') || 'company',
    registeredCompanyName: row.registeredCompanyName,
    companyAddress: row.companyAddress,
    contactPersonName: row.contactPersonName,
    contactPhone: row.contactPhone,
    requestedSenderId: row.requestedSenderId,
    supportingDocs: Array.isArray(row.supportingDocs) ? row.supportingDocs : [],
    status: row.status as SmsSenderApprovalStatus,
    rejectionReason: row.rejectionReason ?? undefined,
    adminNotes: row.adminNotes ?? undefined,
    submittedAt: row.submittedAt ?? undefined,
    reviewedAt: row.reviewedAt ?? undefined,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapMessage(row: typeof smsMessages.$inferSelect, companyName?: string): SmsMessageRecord {
  return {
    id: row.id,
    companyId: row.companyId,
    companyName,
    branchId: row.branchId ?? undefined,
    branchName: row.branchName ?? undefined,
    consignmentId: row.consignmentId ?? undefined,
    waybillNumber: row.waybillNumber,
    eventType: row.eventType as SmsMessageEventType,
    recipientName: row.recipientName,
    recipientPhone: row.recipientPhone,
    renderedContent: row.renderedContent,
    branchAddressUsed: row.branchAddressUsed ?? undefined,
    estimatedSegments: row.estimatedSegments,
    status: row.status as SmsMessageStatus,
    deliveryProvider: (row.deliveryProvider as 'stoqwise_gateway' | 'android_gateway' | string) || 'stoqwise_gateway',
    gatewayId: row.gatewayId ?? undefined,
    gatewayDeviceName: row.gatewayDeviceName ?? undefined,
    providerDeviceId: row.providerDeviceId ?? undefined,
    providerBatchId: row.providerBatchId ?? undefined,
    providerMessageId: row.providerMessageId ?? undefined,
    attemptCount: row.attemptCount,
    maxRetries: row.maxRetries,
    nextAttemptAt: row.nextAttemptAt ?? undefined,
    failureReason: row.failureReason ?? undefined,
    isTest: row.isTest,
    submittedAt: row.submittedAt ?? undefined,
    sentAt: row.sentAt ?? undefined,
    deliveredAt: row.deliveredAt ?? undefined,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapAttempt(row: typeof smsAttempts.$inferSelect): SmsAttemptRecord {
  return {
    id: row.id,
    messageId: row.messageId,
    gatewayId: row.gatewayId ?? undefined,
    gatewayDeviceName: row.gatewayDeviceName ?? undefined,
    attemptNumber: row.attemptNumber,
    triggerSource: row.triggerSource as SmsAttemptRecord['triggerSource'],
    status: row.status,
    errorCode: row.errorCode ?? undefined,
    errorMessage: row.errorMessage ?? undefined,
    createdAt: row.createdAt,
    completedAt: row.completedAt ?? undefined,
  };
}

function maskPhoneForLog(raw?: string | null): string {
  const s = String(raw || '').trim();
  if (!s) return '—';
  if (s.length <= 6) return '***';
  return `${s.slice(0, 4)}***${s.slice(-3)}`;
}

function buildStoqwiseWebhookUrl(companyId: string, baseUrl?: string): string {
  const cleanBase = (baseUrl || process.env.APP_URL || '').trim().replace(/\/+$/, '');
  return cleanBase
    ? `${cleanBase}/api/webhooks/stoqwise-gateway/${companyId}`
    : `/api/webhooks/stoqwise-gateway/${companyId}`;
}

function mapStoqwiseGatewaySummary(
  row: typeof stoqwiseGatewayConnections.$inferSelect | undefined,
  companyId: string,
  baseUrl?: string
): StoqwiseGatewayConnectionSummary {
  if (!row) {
    return {
      companyId,
      connectionStatus: 'disconnected',
      hasApiKey: false,
      devices: [],
      webhookUrl: buildStoqwiseWebhookUrl(companyId, baseUrl),
      webhookAutoRegistered: false,
      webhookConfigured: false,
    };
  }
  return {
    companyId: row.companyId,
    connectionStatus: (row.connectionStatus as 'disconnected' | 'connected' | 'error') || 'disconnected',
    hasApiKey: !!row.apiKeyEncrypted,
    apiKeyMasked: row.apiKeyMasked ?? undefined,
    selectedDeviceId: row.selectedDeviceId ?? undefined,
    selectedDeviceName: row.selectedDeviceName ?? undefined,
    devices: Array.isArray(row.devicesSnapshot) ? row.devicesSnapshot : [],
    webhookId: row.webhookId ?? undefined,
    webhookUrl: row.webhookRegisteredUrl || buildStoqwiseWebhookUrl(companyId, baseUrl),
    webhookAutoRegistered: !!row.webhookAutoRegistered,
    webhookConfigured: !!row.webhookSecretEncrypted,
    lastSyncedAt: row.lastSyncedAt ?? undefined,
    lastError: row.lastError ?? undefined,
    connectedAt: row.connectedAt ?? undefined,
    disconnectedAt: row.disconnectedAt ?? undefined,
  };
}

export const smsEngine = {
  async ensureCompanyDefaults(companyId: string): Promise<{
    settings: SmsCompanySettings;
    templates: SmsTemplateRecord[];
  }> {
    const now = new Date().toISOString();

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
          smsEnabled: false, // Never auto-send on new company registration
          triggerOnRegistration: true,
          triggerOnDispatch: true,
          triggerOnArrival: true,
          triggerOnCollection: true,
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

    const existingEvents = new Set(existingTemplates.map((t) => t.eventType));
    const missing = SMS_EVENTS.filter((evt) => !existingEvents.has(evt));

    if (missing.length > 0) {
      await db
        .insert(smsTemplates)
        .values(
          missing.map((eventType) => ({
            id: `smstpl_${companyId}_${eventType}`,
            companyId,
            eventType,
            templateBody: DEFAULT_SMS_TEMPLATES[eventType],
            isActive: true,
            createdAt: now,
            updatedAt: now,
          }))
        )
        .onConflictDoNothing();
    }

    const finalTemplates = await db
      .select()
      .from(smsTemplates)
      .where(eq(smsTemplates.companyId, companyId));

    const ordered = SMS_EVENTS.map((evt) => finalTemplates.find((t) => t.eventType === evt)).filter(
      Boolean
    ) as typeof finalTemplates;

    return {
      settings: mapSettings(settingsRow),
      templates: ordered.map(mapTemplate),
    };
  },

  async ensureStoqwiseGatewayRow(companyId: string): Promise<typeof stoqwiseGatewayConnections.$inferSelect> {
    const [existing] = await db
      .select()
      .from(stoqwiseGatewayConnections)
      .where(eq(stoqwiseGatewayConnections.companyId, companyId))
      .limit(1);

    if (existing) {
      if (!existing.webhookSecretEncrypted) {
        const encryptedSecret = await encryptGatewaySecret(crypto.randomBytes(24).toString('hex'));
        const [updated] = await db
          .update(stoqwiseGatewayConnections)
          .set({ webhookSecretEncrypted: encryptedSecret, updatedAt: new Date().toISOString() })
          .where(eq(stoqwiseGatewayConnections.companyId, companyId))
          .returning();
        return updated;
      }
      return existing;
    }

    const now = new Date().toISOString();
    const webhookSecretEncrypted = await encryptGatewaySecret(crypto.randomBytes(24).toString('hex'));
    await db
      .insert(stoqwiseGatewayConnections)
      .values({
        companyId,
        connectionStatus: 'disconnected',
        devicesSnapshot: [],
        webhookSecretEncrypted,
        webhookAutoRegistered: false,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing();

    const [created] = await db
      .select()
      .from(stoqwiseGatewayConnections)
      .where(eq(stoqwiseGatewayConnections.companyId, companyId))
      .limit(1);
    return created;
  },

  async computeActivationChecklist(
    companyId: string,
    settings: SmsCompanySettings,
    gatewaysList: SmsGatewayDevice[],
    stoqwiseGatewaySummary?: StoqwiseGatewayConnectionSummary
  ): Promise<SmsActivationChecklist> {
    const [comp] = await db.select({ id: companies.id }).from(companies).where(eq(companies.id, companyId)).limit(1);
    const activeGateways = gatewaysList.filter((g) => g.status !== 'replaced' && g.status !== 'pending_pairing');
    const onlineGateways = activeGateways.filter((g) => g.effectiveOnline && g.status === 'connected');
    const legacyReady = onlineGateways.some((g) => g.smsPermissionGranted && g.simAvailable);

    const stoqwiseGatewayConnected =
      !!stoqwiseGatewaySummary &&
      stoqwiseGatewaySummary.hasApiKey &&
      stoqwiseGatewaySummary.connectionStatus === 'connected';
    const selectedGwDevice =
      stoqwiseGatewaySummary?.devices.find((d) => d.id === stoqwiseGatewaySummary.selectedDeviceId) ||
      stoqwiseGatewaySummary?.devices.find((d) => d.status !== 'paused' && d.online);
    const stoqwiseDeviceSelected = stoqwiseGatewayConnected && !!selectedGwDevice;
    const stoqwiseDeviceOnline =
      stoqwiseDeviceSelected && selectedGwDevice?.status !== 'paused' && !!selectedGwDevice?.online;

    const smsPermissionsConfirmed =
      activeGateways.some((g) => g.smsPermissionGranted) || !!selectedGwDevice?.smsPermissionGranted;
    const simServiceAvailable =
      activeGateways.some((g) => g.simAvailable) ||
      (stoqwiseDeviceOnline && !!selectedGwDevice?.simAvailable);
    const testSmsSucceeded = !!settings.testSmsVerifiedAt;

    return {
      companyAccountExists: !!comp,
      smsAccessEnabled: !!settings.smsEnabled,
      stoqwiseGatewayConnected,
      stoqwiseDeviceSelected,
      androidGatewayPaired: activeGateways.length > 0 || stoqwiseDeviceSelected,
      androidGatewayOnline: onlineGateways.length > 0 || stoqwiseDeviceOnline,
      smsPermissionsConfirmed,
      simServiceAvailable,
      testSmsSucceeded,
      readyForAutomaticSending: !!comp && settings.smsEnabled && (stoqwiseDeviceOnline || legacyReady),
    };
  },

  async getCompanyDashboard(
    companyId: string,
    branchFilterId?: string,
    baseUrl?: string
  ): Promise<SmsDashboardOverview> {
    await this.recoverTimedOutLeases(companyId);
    const { settings, templates } = await this.ensureCompanyDefaults(companyId);
    const gwConnRow = await this.ensureStoqwiseGatewayRow(companyId);

    const [gatewayRows, senderRows, messageRows] = await Promise.all([
      db
        .select()
        .from(smsGateways)
        .where(eq(smsGateways.companyId, companyId))
        .orderBy(desc(smsGateways.updatedAt)),
      db
        .select()
        .from(smsSenderApplications)
        .where(eq(smsSenderApplications.companyId, companyId))
        .orderBy(desc(smsSenderApplications.updatedAt)),
      db
        .select()
        .from(smsMessages)
        .where(
          branchFilterId && branchFilterId !== 'all'
            ? and(eq(smsMessages.companyId, companyId), eq(smsMessages.branchId, branchFilterId))
            : eq(smsMessages.companyId, companyId)
        ),
    ]);

    const gatewaysList = gatewayRows.map(mapGateway);
    const stoqwiseGatewaySummary = mapStoqwiseGatewaySummary(gwConnRow, companyId, baseUrl);
    const checklist = await this.computeActivationChecklist(
      companyId,
      settings,
      gatewaysList,
      stoqwiseGatewaySummary
    );

    const oneMinuteAgo = new Date(Date.now() - 60_000).toISOString();
    let pendingCount = 0;
    let submittedCount = 0;
    let sentCount = 0;
    let deliveredCount = 0;
    let failedCount = 0;
    let skippedCount = 0;
    let estimatedSegmentsTotal = 0;
    let sentLastMinute = 0;

    for (const m of messageRows) {
      if (m.status === 'queued') pendingCount++;
      else if (m.status === 'submitted') {
        pendingCount++;
        submittedCount++;
      } else if (m.status === 'sent') sentCount++;
      else if (m.status === 'delivered') deliveredCount++;
      else if (m.status === 'failed' || m.status === 'unknown') failedCount++;
      else if (m.status === 'skipped_invalid_phone') skippedCount++;

      if (m.status === 'sent' || m.status === 'delivered' || m.status === 'submitted') {
        estimatedSegmentsTotal += m.estimatedSegments || 1;
      }
      if (m.submittedAt && m.submittedAt >= oneMinuteAgo) {
        sentLastMinute++;
      }
    }

    return {
      settings,
      checklist,
      stoqwiseGateway: stoqwiseGatewaySummary,
      gateways: gatewaysList,
      templates,
      senderApplications: senderRows.map(mapSenderApp),
      stats: {
        totalMessages: messageRows.length,
        pendingCount,
        submittedCount,
        sentCount,
        deliveredCount,
        failedCount,
        skippedCount,
        estimatedSegmentsTotal,
        sentLastMinute,
      },
    };
  },

  async updateCompanySettings(
    companyId: string,
    userId: string,
    userName: string,
    updates: Partial<{
      smsEnabled: boolean;
      triggerOnRegistration: boolean;
      triggerOnDispatch: boolean;
      triggerOnArrival: boolean;
      triggerOnCollection: boolean;
      rateLimitPerMinute: number;
      minIntervalSeconds: number;
      maxRetries: number;
    }>
  ): Promise<SmsCompanySettings> {
    await this.ensureCompanyDefaults(companyId);
    const now = new Date().toISOString();
    const setPayload: Partial<typeof smsCompanySettings.$inferInsert> = {
      updatedByUserId: userId,
      updatedAt: now,
    };

    if (updates.smsEnabled !== undefined) setPayload.smsEnabled = !!updates.smsEnabled;
    if (updates.triggerOnRegistration !== undefined) {
      setPayload.triggerOnRegistration = !!updates.triggerOnRegistration;
    }
    if (updates.triggerOnDispatch !== undefined) setPayload.triggerOnDispatch = !!updates.triggerOnDispatch;
    if (updates.triggerOnArrival !== undefined) setPayload.triggerOnArrival = !!updates.triggerOnArrival;
    if (updates.triggerOnCollection !== undefined) {
      setPayload.triggerOnCollection = !!updates.triggerOnCollection;
    }
    if (updates.rateLimitPerMinute !== undefined) {
      const rate = Math.min(30, Math.max(1, Math.floor(Number(updates.rateLimitPerMinute) || 10)));
      setPayload.rateLimitPerMinute = rate;
    }
    if (updates.minIntervalSeconds !== undefined) {
      const interval = Math.min(120, Math.max(2, Math.floor(Number(updates.minIntervalSeconds) || 5)));
      setPayload.minIntervalSeconds = interval;
    }
    if (updates.maxRetries !== undefined) {
      const retries = Math.min(5, Math.max(0, Math.floor(Number(updates.maxRetries) || 3)));
      setPayload.maxRetries = retries;
    }

    const [updated] = await db
      .update(smsCompanySettings)
      .set(setPayload)
      .where(eq(smsCompanySettings.companyId, companyId))
      .returning();

    await db.insert(auditLogs).values({
      id: `aud_${Date.now()}_${Math.floor(Math.random() * 10000)}`,
      companyId,
      userId,
      userName,
      action: 'SMS_SETTINGS_UPDATED',
      entityType: 'SMS_CENTRE',
      entityId: companyId,
      details: `Updated SMS Centre settings (enabled=${updated.smsEnabled}, rate=${updated.rateLimitPerMinute}/min, interval=${updated.minIntervalSeconds}s)`,
      timestamp: now,
    });

    return mapSettings(updated);
  },

  async saveTemplate(params: {
    companyId: string;
    eventType: SmsEventType;
    templateBody: string;
    isActive?: boolean;
    userId: string;
    userName: string;
  }): Promise<{ success: boolean; template?: SmsTemplateRecord; error?: string }> {
    if (!SMS_EVENTS.includes(params.eventType)) {
      return { success: false, error: 'Unsupported SMS template event type.' };
    }

    const validation = validateSmsTemplateVariables(params.templateBody);
    if (!validation.valid) {
      return { success: false, error: validation.error };
    }

    await this.ensureCompanyDefaults(params.companyId);
    const now = new Date().toISOString();

    const [updated] = await db
      .insert(smsTemplates)
      .values({
        id: `smstpl_${params.companyId}_${params.eventType}`,
        companyId: params.companyId,
        eventType: params.eventType,
        templateBody: params.templateBody.trim(),
        isActive: params.isActive !== undefined ? !!params.isActive : true,
        updatedByUserId: params.userId,
        updatedByName: params.userName,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [smsTemplates.companyId, smsTemplates.eventType],
        set: {
          templateBody: params.templateBody.trim(),
          isActive: params.isActive !== undefined ? !!params.isActive : true,
          updatedByUserId: params.userId,
          updatedByName: params.userName,
          updatedAt: now,
        },
      })
      .returning();

    await db.insert(auditLogs).values({
      id: `aud_${Date.now()}_${Math.floor(Math.random() * 10000)}`,
      companyId: params.companyId,
      userId: params.userId,
      userName: params.userName,
      action: 'SMS_TEMPLATE_UPDATED',
      entityType: 'SMS_TEMPLATE',
      entityId: updated.id,
      details: `Updated ${params.eventType} SMS template (${validation.usedVariables.length} variables)`,
      timestamp: now,
    });

    return { success: true, template: mapTemplate(updated) };
  },

  // ==========================================
  // PARCEL LIFECYCLE AUTOMATIC TRIGGER ENGINE
  // ==========================================
  async handleParcelLifecycleEvent(params: {
    companyId: string;
    consignment: Consignment;
    eventType: SmsEventType;
    idempotencyKey: string;
    overrideBranchId?: string;
    collectionQuantity?: number;
  }): Promise<{ queued: boolean; messageId?: string; status?: string; reason?: string }> {
    try {
      const { settings, templates } = await this.ensureCompanyDefaults(params.companyId);

      if (!settings.smsEnabled) {
        return { queued: false, reason: 'SMS Centre is not activated for this company.' };
      }

      const eventEnabled =
        (params.eventType === 'registration' && settings.triggerOnRegistration) ||
        (params.eventType === 'dispatch' && settings.triggerOnDispatch) ||
        (params.eventType === 'arrival' && settings.triggerOnArrival) ||
        (params.eventType === 'collection' && settings.triggerOnCollection);

      if (!eventEnabled) {
        return { queued: false, reason: `Trigger '${params.eventType}' is disabled.` };
      }

      const template = templates.find((t) => t.eventType === params.eventType);
      if (!template || !template.isActive) {
        return { queued: false, reason: `Template for '${params.eventType}' is disabled.` };
      }

      // Idempotency guard: prevent duplicate notification for the same logical parcel event
      const [existing] = await db
        .select({ id: smsMessages.id, status: smsMessages.status })
        .from(smsMessages)
        .where(eq(smsMessages.idempotencyKey, params.idempotencyKey))
        .limit(1);

      if (existing) {
        return { queued: false, messageId: existing.id, status: existing.status, reason: 'Duplicate event skipped' };
      }

      const [companyRow] = await db
        .select()
        .from(companies)
        .where(eq(companies.id, params.companyId))
        .limit(1);

      if (!companyRow || companyRow.isSuspended) {
        return { queued: false, reason: 'Company record unavailable or suspended.' };
      }

      const targetBranchId =
        params.overrideBranchId ||
        (params.eventType === 'arrival'
          ? params.consignment.destinationBranchId || params.consignment.branchId
          : params.consignment.originBranchId || params.consignment.branchId);

      let branchRow: typeof branches.$inferSelect | undefined;
      if (targetBranchId) {
        const [b] = await db
          .select()
          .from(branches)
          .where(and(eq(branches.id, targetBranchId), eq(branches.companyId, params.companyId)))
          .limit(1);
        branchRow = b;
      }

      // Always pull prices straight from the saved consignment record
      const prices = formatConsignmentPricesForSms({
        waybillPaymentStatus: params.consignment.waybillPaymentStatus,
        waybillPrice: params.consignment.waybillPrice,
        storekeepingPaymentStatus: params.consignment.storekeepingPaymentStatus,
        storekeepingPrice: params.consignment.storekeepingPrice,
      });

      const branchAddress = (branchRow?.address || '').trim() || (companyRow.address || '').trim() || 'Station Office';
      const branchPhone = (branchRow?.phone || '').trim() || (companyRow.contactPhone || '').trim() || 'Station Desk';
      const branchName = (branchRow?.name || '').trim() || 'Main Terminal';

      const cleanCustomerName = normalizeReceiverNameForSms(params.consignment.receiverName);
      const renderedContent = renderSmsTemplate(template.templateBody, {
        customer_name: cleanCustomerName,
        company_name: companyRow.name,
        branch_name: branchName,
        waybill_number: params.consignment.code,
        parcel_description: params.consignment.description || `${params.consignment.parcelCount} parcel(s)`,
        destination: params.consignment.toCity || branchName,
        branch_address: branchAddress,
        branch_phone: branchPhone,
        transportation_price: prices.transportation_price,
        storekeeping_price: prices.storekeeping_price,
        total_amount: prices.total_amount,
      });

      const segInfo = estimateSmsSegments(renderedContent);
      const phoneCheck = validateAndNormalizeSmsPhone(params.consignment.receiverPhone);
      const now = new Date().toISOString();
      const messageId = `sms_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;

      if (!phoneCheck.isValid) {
        await db
          .insert(smsMessages)
          .values({
            id: messageId,
            companyId: params.companyId,
            branchId: branchRow?.id ?? (targetBranchId || null),
            branchName,
            consignmentId: params.consignment.id,
            waybillNumber: params.consignment.code,
            eventType: params.eventType,
            idempotencyKey: params.idempotencyKey,
            recipientName: cleanCustomerName,
            recipientPhone: String(params.consignment.receiverPhone || '').trim(),
            renderedContent,
            estimatedSegments: segInfo.segments,
            status: 'skipped_invalid_phone',
            attemptCount: 0,
            maxRetries: 0,
            failureReason: phoneCheck.reason || 'Invalid or missing receiver phone number.',
            isTest: false,
            createdAt: now,
            updatedAt: now,
          })
          .onConflictDoNothing();

        return {
          queued: false,
          messageId,
          status: 'skipped_invalid_phone',
          reason: phoneCheck.reason,
        };
      }

      // Choose company's active delivery provider (STOQWISE SMS Gateway primary; legacy direct gateway fallback)
      const [gwConn] = await db
        .select()
        .from(stoqwiseGatewayConnections)
        .where(eq(stoqwiseGatewayConnections.companyId, params.companyId))
        .limit(1);

      let chosenProvider: 'stoqwise_gateway' | 'android_gateway' = 'stoqwise_gateway';
      if (!gwConn || (!gwConn.apiKeyEncrypted && gwConn.connectionStatus === 'disconnected')) {
        const legacyGateways = await db
          .select({ id: smsGateways.id, status: smsGateways.status })
          .from(smsGateways)
          .where(eq(smsGateways.companyId, params.companyId));
        if (legacyGateways.some((g) => g.status === 'connected' || g.status === 'disconnected')) {
          chosenProvider = 'android_gateway';
        }
      }

      await db
        .insert(smsMessages)
        .values({
          id: messageId,
          companyId: params.companyId,
          branchId: branchRow?.id ?? (targetBranchId || null),
          branchName,
          consignmentId: params.consignment.id,
          waybillNumber: params.consignment.code,
          eventType: params.eventType,
          idempotencyKey: params.idempotencyKey,
          recipientName: cleanCustomerName,
          recipientPhone: phoneCheck.e164,
          renderedContent,
          estimatedSegments: segInfo.segments,
          status: 'queued',
          deliveryProvider: chosenProvider,
          attemptCount: 0,
          maxRetries: settings.maxRetries,
          nextAttemptAt: now,
          isTest: false,
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoNothing();

      if (chosenProvider === 'stoqwise_gateway') {
        await this.attemptStoqwiseGatewayDispatchForMessage(messageId);
      }

      const [latest] = await db
        .select({ status: smsMessages.status })
        .from(smsMessages)
        .where(eq(smsMessages.id, messageId))
        .limit(1);

      return { queued: true, messageId, status: latest?.status || 'queued' };
    } catch (err) {
      // Never crash core parcel custody operations because of SMS queueing
      console.error('[STOQWISE SMS Engine] Failed to queue lifecycle SMS:', err);
      return { queued: false, reason: 'SMS queue write skipped due to internal error.' };
    }
  },

  // Controlled single-number test SMS (submits via company's STOQWISE SMS Gateway or legacy Android gateway)
  async queueTestSms(params: {
    companyId: string;
    branchId?: string;
    recipientPhone: string;
    recipientName?: string;
    eventType?: SmsEventType;
    userId: string;
    userName: string;
  }): Promise<{ success: boolean; message?: SmsMessageRecord; error?: string }> {
    const phoneCheck = validateAndNormalizeSmsPhone(params.recipientPhone);
    if (!phoneCheck.isValid) {
      return { success: false, error: phoneCheck.reason || 'Invalid test recipient phone number.' };
    }

    const { settings, templates } = await this.ensureCompanyDefaults(params.companyId);
    const [gwConn] = await db
      .select()
      .from(stoqwiseGatewayConnections)
      .where(eq(stoqwiseGatewayConnections.companyId, params.companyId))
      .limit(1);

    const gatewaysList = (
      await db.select().from(smsGateways).where(eq(smsGateways.companyId, params.companyId))
    ).map(mapGateway);
    const pairedActive = gatewaysList.filter((g) => g.status !== 'replaced' && g.status !== 'pending_pairing');

    const hasStoqwiseGw = !!gwConn && gwConn.connectionStatus === 'connected' && !!gwConn.apiKeyEncrypted;
    if (!hasStoqwiseGw && pairedActive.length === 0) {
      return {
        success: false,
        error: 'Connect STOQWISE SMS Gateway with your API key and Android phone first before sending a test SMS.',
      };
    }

    const deliveryProvider: 'stoqwise_gateway' | 'android_gateway' = hasStoqwiseGw
      ? 'stoqwise_gateway'
      : 'android_gateway';

    const [companyRow] = await db
      .select()
      .from(companies)
      .where(eq(companies.id, params.companyId))
      .limit(1);
    if (!companyRow) return { success: false, error: 'Company account not found.' };

    let branchRow: typeof branches.$inferSelect | undefined;
    if (params.branchId) {
      const [b] = await db
        .select()
        .from(branches)
        .where(and(eq(branches.id, params.branchId), eq(branches.companyId, params.companyId)))
        .limit(1);
      branchRow = b;
    }

    const chosenEvent: SmsEventType = params.eventType && SMS_EVENTS.includes(params.eventType) ? params.eventType : 'arrival';
    const template = templates.find((t) => t.eventType === chosenEvent)!;

    const cleanName = normalizeReceiverNameForSms(params.recipientName);
    const renderedContent = renderSmsTemplate(template.templateBody, {
      customer_name: cleanName,
      company_name: companyRow.name,
      branch_name: branchRow?.name || 'Main Station',
      waybill_number: 'TEST-10001',
      parcel_description: 'Test Parcel Verification',
      destination: branchRow?.state || companyRow.state || 'Lagos',
      branch_address: branchRow?.address || companyRow.address || 'Main Station Office',
      branch_phone: branchRow?.phone || companyRow.contactPhone || 'Station Desk',
      transportation_price: 'NGN 3,000',
      storekeeping_price: 'NGN 500',
      total_amount: 'NGN 3,500',
    });

    const now = new Date().toISOString();
    const id = `sms_test_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const segInfo = estimateSmsSegments(renderedContent);

    const [saved] = await db
      .insert(smsMessages)
      .values({
        id,
        companyId: params.companyId,
        branchId: branchRow?.id ?? null,
        branchName: branchRow?.name || 'Main Station',
        waybillNumber: 'TEST-10001',
        eventType: 'test',
        idempotencyKey: `test_${id}`,
        recipientName: cleanName,
        recipientPhone: phoneCheck.e164,
        renderedContent,
        estimatedSegments: segInfo.segments,
        status: 'queued',
        deliveryProvider,
        attemptCount: 0,
        maxRetries: settings.maxRetries,
        nextAttemptAt: now,
        isTest: true,
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    if (deliveryProvider === 'stoqwise_gateway') {
      await this.attemptStoqwiseGatewayDispatchForMessage(saved.id);
    }

    const [finalRow] = await db.select().from(smsMessages).where(eq(smsMessages.id, saved.id)).limit(1);

    await db.insert(auditLogs).values({
      id: `aud_${Date.now()}_${Math.floor(Math.random() * 10000)}`,
      companyId: params.companyId,
      userId: params.userId,
      userName: params.userName,
      action: 'SMS_TEST_QUEUED',
      entityType: 'SMS_MESSAGE',
      entityId: saved.id,
      details: `Queued test SMS to ${phoneCheck.e164} via ${deliveryProvider} (${finalRow?.status || 'queued'})`,
      timestamp: now,
    });

    return { success: true, message: mapMessage(finalRow || saved, companyRow.name) };
  },

  // ==========================================
  // BULK ARRIVAL SMS (COMPANY ANDROID SIM ONLY)
  // ==========================================
  async getBulkArrivalCandidates(params: {
    companyId: string;
    branchId?: string;
    search?: string;
  }): Promise<{
    branchAddressDefault: string;
    branchPhoneDefault: string;
    candidates: Array<{
      id: string;
      code: string;
      receiverName: string;
      receiverPhone: string;
      phoneValid: boolean;
      phoneError?: string;
      branchId: string;
      branchName: string;
      parcelCount: number;
      remainingCount: number;
      status: string;
      description: string;
      storageLocation: string;
      waybillPaymentStatus?: string;
      waybillPrice?: number;
      storekeepingPaymentStatus?: string;
      storekeepingPrice?: number;
      arrivalConfirmedAt?: string;
      receivedAt: string;
      alreadyNotifiedCount: number;
      lastNotifiedAt?: string;
      lastNotifiedStatus?: string;
    }>;
  }> {
    const conditions = [
      eq(consignments.companyId, params.companyId),
      sql`${consignments.remainingCount} > 0`,
      inArray(consignments.status, ['in_storage', 'received', 'partially_collected', 'damaged']),
    ];
    if (params.branchId && params.branchId !== 'all') {
      conditions.push(eq(consignments.branchId, params.branchId));
    }

    const [companyRow, branchRows, parcelRows, msgRows] = await Promise.all([
      db.select().from(companies).where(eq(companies.id, params.companyId)).limit(1).then((r) => r[0]),
      db.select().from(branches).where(eq(branches.companyId, params.companyId)),
      db.select().from(consignments).where(and(...conditions)).orderBy(desc(consignments.updatedAt)),
      db
        .select({
          consignmentId: smsMessages.consignmentId,
          eventType: smsMessages.eventType,
          status: smsMessages.status,
          createdAt: smsMessages.createdAt,
        })
        .from(smsMessages)
        .where(
          and(
            eq(smsMessages.companyId, params.companyId),
            inArray(smsMessages.eventType, ['arrival', 'bulk_arrival'])
          )
        )
        .orderBy(desc(smsMessages.createdAt)),
    ]);

    const branchMap = new Map(branchRows.map((b) => [b.id, b]));
    const activeBranch =
      params.branchId && params.branchId !== 'all'
        ? branchMap.get(params.branchId)
        : branchRows[0];

    const branchAddressDefault =
      (activeBranch?.address || '').trim() || (companyRow?.address || '').trim() || 'Main Station Office';
    const branchPhoneDefault =
      (activeBranch?.phone || '').trim() || (companyRow?.contactPhone || '').trim() || 'Station Desk';

    const msgStats = new Map<string, { count: number; lastAt?: string; lastStatus?: string }>();
    for (const m of msgRows) {
      if (!m.consignmentId) continue;
      if (m.status === 'failed' || m.status === 'skipped_invalid_phone') continue;
      const cur = msgStats.get(m.consignmentId) || { count: 0 };
      cur.count += 1;
      if (!cur.lastAt) {
        cur.lastAt = m.createdAt;
        cur.lastStatus = m.status;
      }
      msgStats.set(m.consignmentId, cur);
    }

    const q = (params.search || '').trim().toLowerCase();
    const candidates = parcelRows
      .filter((c) => {
        if (!q) return true;
        return (
          c.code.toLowerCase().includes(q) ||
          (c.receiverName || '').toLowerCase().includes(q) ||
          (c.receiverPhone || '').toLowerCase().includes(q) ||
          (c.description || '').toLowerCase().includes(q)
        );
      })
      .map((c) => {
        const b = branchMap.get(c.branchId) || (c.destinationBranchId ? branchMap.get(c.destinationBranchId) : undefined);
        const phoneCheck = validateAndNormalizeSmsPhone(c.receiverPhone);
        const stat = msgStats.get(c.id);
        return {
          id: c.id,
          code: c.code,
          receiverName: normalizeReceiverNameForSms(c.receiverName),
          receiverPhone: (c.receiverPhone || '').trim(),
          phoneValid: phoneCheck.isValid,
          phoneError: phoneCheck.isValid ? undefined : phoneCheck.reason,
          branchId: c.branchId,
          branchName: b?.name || 'Main Station',
          parcelCount: c.parcelCount,
          remainingCount: c.remainingCount,
          status: c.status,
          description: c.description || '',
          storageLocation: c.storageLocation,
          waybillPaymentStatus: c.waybillPaymentStatus ?? undefined,
          waybillPrice: c.waybillPrice ?? undefined,
          storekeepingPaymentStatus: c.storekeepingPaymentStatus ?? undefined,
          storekeepingPrice: c.storekeepingPrice ?? undefined,
          arrivalConfirmedAt: c.arrivalConfirmedAt ?? undefined,
          receivedAt: c.receivedAt,
          alreadyNotifiedCount: stat?.count || 0,
          lastNotifiedAt: stat?.lastAt,
          lastNotifiedStatus: stat?.lastStatus,
        };
      });

    return {
      branchAddressDefault,
      branchPhoneDefault,
      candidates,
    };
  },

  async sendBulkArrivalSms(params: {
    companyId: string;
    branchId?: string;
    consignmentIds: string[];
    branchAddressOverride?: string;
    customTemplate?: string;
    skipAlreadyNotified?: boolean;
    userId: string;
    userName: string;
  }): Promise<{
    success: boolean;
    queuedCount: number;
    skippedDuplicateCount: number;
    skippedInvalidPhoneCount: number;
    results: Array<{ consignmentId: string; waybillNumber: string; status: string; messageId?: string; reason?: string }>;
    error?: string;
  }> {
    const uniqueIds = Array.from(new Set((params.consignmentIds || []).map((id) => String(id).trim()).filter(Boolean)));
    if (uniqueIds.length === 0) {
      return {
        success: false,
        queuedCount: 0,
        skippedDuplicateCount: 0,
        skippedInvalidPhoneCount: 0,
        results: [],
        error: 'Select at least one arrived parcel to notify.',
      };
    }

    const { settings, templates } = await this.ensureCompanyDefaults(params.companyId);
    const [companyRow] = await db.select().from(companies).where(eq(companies.id, params.companyId)).limit(1);
    if (!companyRow || companyRow.isSuspended) {
      return {
        success: false,
        queuedCount: 0,
        skippedDuplicateCount: 0,
        skippedInvalidPhoneCount: 0,
        results: [],
        error: 'Company account unavailable or suspended.',
      };
    }

    const [gwConn, legacyGateways, branchRows, targetParcels] = await Promise.all([
      db
        .select()
        .from(stoqwiseGatewayConnections)
        .where(eq(stoqwiseGatewayConnections.companyId, params.companyId))
        .limit(1)
        .then((r) => r[0]),
      db.select().from(smsGateways).where(eq(smsGateways.companyId, params.companyId)),
      db.select().from(branches).where(eq(branches.companyId, params.companyId)),
      db
        .select()
        .from(consignments)
        .where(
          and(
            eq(consignments.companyId, params.companyId),
            inArray(consignments.id, uniqueIds),
            sql`${consignments.remainingCount} > 0`
          )
        ),
    ]);

    const hasStoqwiseGw = !!gwConn && gwConn.connectionStatus === 'connected' && !!gwConn.apiKeyEncrypted;
    const hasLegacyGw = legacyGateways.some((g) => g.status !== 'replaced' && g.status !== 'pending_pairing');
    if (!hasStoqwiseGw && !hasLegacyGw) {
      return {
        success: false,
        queuedCount: 0,
        skippedDuplicateCount: 0,
        skippedInvalidPhoneCount: 0,
        results: [],
        error: 'Connect your company Android SMS Gateway phone & SIM first before sending bulk arrival SMS.',
      };
    }

    const deliveryProvider: 'stoqwise_gateway' | 'android_gateway' = hasStoqwiseGw
      ? 'stoqwise_gateway'
      : 'android_gateway';

    const arrivalTpl = templates.find((t) => t.eventType === 'arrival')?.templateBody || DEFAULT_SMS_TEMPLATES.arrival;
    const templateBody = params.customTemplate && params.customTemplate.trim() ? params.customTemplate.trim() : arrivalTpl;
    const tplValidation = validateSmsTemplateVariables(templateBody);
    if (!tplValidation.valid) {
      return {
        success: false,
        queuedCount: 0,
        skippedDuplicateCount: 0,
        skippedInvalidPhoneCount: 0,
        results: [],
        error: tplValidation.error || 'Template contains unsupported variables.',
      };
    }

    const branchMap = new Map(branchRows.map((b) => [b.id, b]));
    const todayStr = new Date().toISOString().split('T')[0];

    // Check existing non-failed bulk_arrival / arrival notifications if skipAlreadyNotified is enabled
    const existingSentMap = new Set<string>();
    if (params.skipAlreadyNotified) {
      const prior = await db
        .select({ consignmentId: smsMessages.consignmentId, status: smsMessages.status })
        .from(smsMessages)
        .where(
          and(
            eq(smsMessages.companyId, params.companyId),
            inArray(smsMessages.consignmentId, targetParcels.map((p) => p.id)),
            inArray(smsMessages.eventType, ['arrival', 'bulk_arrival'])
          )
        );
      for (const row of prior) {
        if (row.consignmentId && row.status !== 'failed' && row.status !== 'skipped_invalid_phone') {
          existingSentMap.add(row.consignmentId);
        }
      }
    }

    const seenPhonesInBatch = new Set<string>();
    const results: Array<{ consignmentId: string; waybillNumber: string; status: string; messageId?: string; reason?: string }> = [];
    let queuedCount = 0;
    let skippedDuplicateCount = 0;
    let skippedInvalidPhoneCount = 0;

    for (const c of targetParcels) {
      if (params.branchId && params.branchId !== 'all' && c.branchId !== params.branchId) {
        continue;
      }

      if (params.skipAlreadyNotified && existingSentMap.has(c.id)) {
        skippedDuplicateCount++;
        results.push({
          consignmentId: c.id,
          waybillNumber: c.code,
          status: 'skipped_duplicate',
          reason: 'Arrival SMS already sent or queued for this parcel',
        });
        continue;
      }

      const phoneCheck = validateAndNormalizeSmsPhone(c.receiverPhone);
      if (!phoneCheck.isValid) {
        skippedInvalidPhoneCount++;
        results.push({
          consignmentId: c.id,
          waybillNumber: c.code,
          status: 'skipped_invalid_phone',
          reason: phoneCheck.reason || 'Invalid or missing receiver phone number',
        });
        continue;
      }

      const batchDedupeKey = `${phoneCheck.e164}:${c.code}`;
      if (seenPhonesInBatch.has(batchDedupeKey)) {
        skippedDuplicateCount++;
        results.push({
          consignmentId: c.id,
          waybillNumber: c.code,
          status: 'skipped_duplicate',
          reason: 'Duplicate recipient/waybill in batch',
        });
        continue;
      }
      seenPhonesInBatch.add(batchDedupeKey);

      const branchRow = branchMap.get(c.branchId) || (c.destinationBranchId ? branchMap.get(c.destinationBranchId) : undefined);
      const branchName = branchRow?.name || 'Main Station';
      const branchAddress =
        (params.branchAddressOverride || '').trim() ||
        (branchRow?.address || '').trim() ||
        (companyRow.address || '').trim() ||
        'Station Office';
      const branchPhone = (branchRow?.phone || '').trim() || (companyRow.contactPhone || '').trim() || 'Station Desk';

      const prices = formatConsignmentPricesForSms({
        waybillPaymentStatus: c.waybillPaymentStatus,
        waybillPrice: c.waybillPrice,
        storekeepingPaymentStatus: c.storekeepingPaymentStatus,
        storekeepingPrice: c.storekeepingPrice,
      });

      const cleanCustomerName = normalizeReceiverNameForSms(c.receiverName);
      const renderedContent = renderSmsTemplate(templateBody, {
        customer_name: cleanCustomerName,
        company_name: companyRow.name,
        branch_name: branchName,
        waybill_number: c.code,
        parcel_description: c.description || `${c.remainingCount} parcel(s)`,
        destination: c.toCity || branchName,
        branch_address: branchAddress,
        branch_phone: branchPhone,
        transportation_price: prices.transportation_price,
        storekeeping_price: prices.storekeeping_price,
        total_amount: prices.total_amount,
      });

      const segInfo = estimateSmsSegments(renderedContent);
      const now = new Date().toISOString();
      const messageId = `sms_bulk_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
      const idempotencyKey = `bulk_arrival:${c.id}:${todayStr}:${crypto.randomBytes(3).toString('hex')}`;

      await db.insert(smsMessages).values({
        id: messageId,
        companyId: params.companyId,
        branchId: branchRow?.id ?? (c.branchId || null),
        branchName,
        consignmentId: c.id,
        waybillNumber: c.code,
        eventType: 'bulk_arrival',
        idempotencyKey,
        recipientName: cleanCustomerName,
        recipientPhone: phoneCheck.e164,
        renderedContent,
        branchAddressUsed: branchAddress,
        estimatedSegments: segInfo.segments,
        status: 'queued',
        deliveryProvider,
        attemptCount: 0,
        maxRetries: settings.maxRetries,
        nextAttemptAt: now,
        isTest: false,
        createdAt: now,
        updatedAt: now,
      });

      if (deliveryProvider === 'stoqwise_gateway') {
        await this.attemptStoqwiseGatewayDispatchForMessage(messageId);
      }

      const [latest] = await db
        .select({ status: smsMessages.status })
        .from(smsMessages)
        .where(eq(smsMessages.id, messageId))
        .limit(1);

      queuedCount++;
      results.push({
        consignmentId: c.id,
        waybillNumber: c.code,
        status: latest?.status || 'queued',
        messageId,
      });
    }

    const nowIso = new Date().toISOString();
    await db.insert(auditLogs).values({
      id: `aud_${Date.now()}_${Math.floor(Math.random() * 10000)}`,
      companyId: params.companyId,
      userId: params.userId,
      userName: params.userName,
      action: 'BULK_ARRIVAL_SMS_DISPATCHED',
      entityType: 'SMS_CENTRE',
      entityId: params.branchId || params.companyId,
      details: `Queued ${queuedCount} bulk arrival SMS notice(s) via ${deliveryProvider} (skipped duplicates=${skippedDuplicateCount}, invalid=${skippedInvalidPhoneCount})`,
      timestamp: nowIso,
    });

    return {
      success: true,
      queuedCount,
      skippedDuplicateCount,
      skippedInvalidPhoneCount,
      results,
    };
  },

  // ==========================================
  // STOQWISE SMS GATEWAY PER-COMPANY BRIDGE
  // ==========================================
  async getCompanyStoqwiseGatewaySummary(companyId: string, baseUrl?: string): Promise<{
    stoqwiseGateway: StoqwiseGatewayConnectionSummary;
  }> {
    const row = await this.ensureStoqwiseGatewayRow(companyId);
    return {
      stoqwiseGateway: mapStoqwiseGatewaySummary(row, companyId, baseUrl),
    };
  },

  async getStoqwiseGatewayWebhookSecretForManage(companyId: string): Promise<string> {
    const row = await this.ensureStoqwiseGatewayRow(companyId);
    if (!row.webhookSecretEncrypted) return '';
    return decryptGatewaySecret(row.webhookSecretEncrypted);
  },

  async connectStoqwiseGateway(params: {
    companyId: string;
    apiKey: string;
    webhookBaseUrl?: string;
    preferredDeviceId?: string;
    userId: string;
    userName: string;
  }): Promise<{
    success: boolean;
    stoqwiseGateway?: StoqwiseGatewayConnectionSummary;
    error?: string;
    statusCode?: number;
  }> {
    const cleanKey = String(params.apiKey || '').trim();
    if (!cleanKey) {
      return { success: false, statusCode: 400, error: 'Please paste your STOQWISE SMS Gateway API key.' };
    }

    const verification = await stoqwiseGatewayClient.verifyAndFetchDevices(cleanKey);
    if (!verification.valid) {
      return {
        success: false,
        statusCode: verification.status === 401 || verification.status === 403 ? 401 : 400,
        error: verification.error || 'Could not verify STOQWISE SMS Gateway API key.',
      };
    }

    const existing = await this.ensureStoqwiseGatewayRow(params.companyId);
    const nowIso = new Date().toISOString();
    const apiKeyEncrypted = await encryptGatewaySecret(cleanKey);
    const apiKeyMasked = maskSecretValue(cleanKey);

    const devices = verification.devices;
    const requestedDevice = params.preferredDeviceId
      ? devices.find((d) => d.id === params.preferredDeviceId)
      : existing.selectedDeviceId
      ? devices.find((d) => d.id === existing.selectedDeviceId)
      : undefined;

    const chosenDevice =
      requestedDevice ||
      devices.find((d) => d.isDefault && d.status !== 'paused' && d.online) ||
      devices.find((d) => d.status !== 'paused' && d.online) ||
      devices[0];

    let webhookAutoRegistered = existing.webhookAutoRegistered;
    let webhookId = existing.webhookId;
    let webhookSecretEncrypted = existing.webhookSecretEncrypted;
    let webhookRegisteredUrl = existing.webhookRegisteredUrl;
    const targetWebhookUrl = buildStoqwiseWebhookUrl(params.companyId, params.webhookBaseUrl);

    if (
      targetWebhookUrl.startsWith('https://') &&
      !targetWebhookUrl.includes('localhost') &&
      !targetWebhookUrl.includes('127.0.0.1')
    ) {
      const reg = await stoqwiseGatewayClient.ensureWebhookRegistered({
        apiKey: cleanKey,
        webhookUrl: targetWebhookUrl,
      });
      if (reg.autoRegistered && reg.signingSecret) {
        webhookAutoRegistered = true;
        webhookId = reg.webhookId || webhookId;
        webhookSecretEncrypted = await encryptGatewaySecret(reg.signingSecret);
        webhookRegisteredUrl = targetWebhookUrl;
      }
    }

    const [updated] = await db
      .update(stoqwiseGatewayConnections)
      .set({
        apiKeyEncrypted,
        apiKeyMasked,
        connectionStatus: 'connected',
        selectedDeviceId: chosenDevice?.id || null,
        selectedDeviceName: chosenDevice?.name || null,
        devicesSnapshot: devices,
        webhookId: webhookId || null,
        webhookSecretEncrypted,
        webhookRegisteredUrl: webhookRegisteredUrl || targetWebhookUrl,
        webhookAutoRegistered,
        lastSyncedAt: nowIso,
        lastError: null,
        connectedAt: nowIso,
        disconnectedAt: null,
        updatedByUserId: params.userId,
        updatedAt: nowIso,
      })
      .where(eq(stoqwiseGatewayConnections.companyId, params.companyId))
      .returning();

    await db.insert(auditLogs).values({
      id: `aud_${Date.now()}_${Math.floor(Math.random() * 10000)}`,
      companyId: params.companyId,
      userId: params.userId,
      userName: params.userName,
      action: 'STOQWISE_GATEWAY_CONNECTED',
      entityType: 'STOQWISE_GATEWAY_CONNECTION',
      entityId: params.companyId,
      details: `Connected STOQWISE SMS Gateway (${apiKeyMasked}) with ${devices.length} device(s)${
        chosenDevice ? `; selected '${chosenDevice.name}'` : ''
      }`,
      timestamp: nowIso,
    });

    await this.processCompanyStoqwiseGatewayQueue(params.companyId);

    return {
      success: true,
      stoqwiseGateway: mapStoqwiseGatewaySummary(updated, params.companyId, params.webhookBaseUrl),
    };
  },

  async syncStoqwiseGatewayDevices(params: {
    companyId: string;
    webhookBaseUrl?: string;
  }): Promise<{
    success: boolean;
    stoqwiseGateway?: StoqwiseGatewayConnectionSummary;
    error?: string;
  }> {
    const row = await this.ensureStoqwiseGatewayRow(params.companyId);
    if (!row.apiKeyEncrypted) {
      return {
        success: false,
        error: 'STOQWISE SMS Gateway is not connected for this company yet.',
        stoqwiseGateway: mapStoqwiseGatewaySummary(row, params.companyId, params.webhookBaseUrl),
      };
    }

    const apiKey = await decryptGatewaySecret(row.apiKeyEncrypted);
    const overview = await stoqwiseGatewayClient.verifyAndFetchDevices(apiKey);
    const nowIso = new Date().toISOString();

    if (!overview.valid) {
      const nextStatus =
        overview.status === 401 || overview.status === 403 ? 'error' : row.connectionStatus;
      const [errored] = await db
        .update(stoqwiseGatewayConnections)
        .set({
          connectionStatus: nextStatus,
          lastError: overview.error || 'Failed to reach STOQWISE SMS Gateway.',
          updatedAt: nowIso,
        })
        .where(eq(stoqwiseGatewayConnections.companyId, params.companyId))
        .returning();

      return {
        success: false,
        error: overview.error,
        stoqwiseGateway: mapStoqwiseGatewaySummary(errored, params.companyId, params.webhookBaseUrl),
      };
    }

    const devices = overview.devices;
    const stillSelected = row.selectedDeviceId
      ? devices.find((d) => d.id === row.selectedDeviceId)
      : undefined;
    const chosen =
      stillSelected ||
      devices.find((d) => d.isDefault && d.status !== 'paused' && d.online) ||
      devices.find((d) => d.status !== 'paused' && d.online) ||
      devices[0];

    const [updated] = await db
      .update(stoqwiseGatewayConnections)
      .set({
        connectionStatus: 'connected',
        devicesSnapshot: devices,
        selectedDeviceId: chosen?.id || null,
        selectedDeviceName: chosen?.name || null,
        lastSyncedAt: nowIso,
        lastError: null,
        updatedAt: nowIso,
      })
      .where(eq(stoqwiseGatewayConnections.companyId, params.companyId))
      .returning();

    await this.syncPendingStoqwiseGatewayStatuses(params.companyId);
    await this.processCompanyStoqwiseGatewayQueue(params.companyId);

    return {
      success: true,
      stoqwiseGateway: mapStoqwiseGatewaySummary(updated, params.companyId, params.webhookBaseUrl),
    };
  },

  async selectStoqwiseGatewayDevice(params: {
    companyId: string;
    deviceId: string;
    webhookBaseUrl?: string;
    userId: string;
    userName: string;
  }): Promise<{ success: boolean; stoqwiseGateway?: StoqwiseGatewayConnectionSummary; error?: string }> {
    const row = await this.ensureStoqwiseGatewayRow(params.companyId);
    if (!row.apiKeyEncrypted || row.connectionStatus === 'disconnected') {
      return { success: false, error: 'Connect STOQWISE SMS Gateway first before selecting a device.' };
    }

    const device = (row.devicesSnapshot || []).find((d) => d.id === params.deviceId);
    if (!device) {
      return { success: false, error: 'Selected gateway phone was not found on this gateway account.' };
    }

    const nowIso = new Date().toISOString();
    const [updated] = await db
      .update(stoqwiseGatewayConnections)
      .set({
        selectedDeviceId: device.id,
        selectedDeviceName: device.name,
        updatedByUserId: params.userId,
        updatedAt: nowIso,
      })
      .where(eq(stoqwiseGatewayConnections.companyId, params.companyId))
      .returning();

    await db.insert(auditLogs).values({
      id: `aud_${Date.now()}_${Math.floor(Math.random() * 10000)}`,
      companyId: params.companyId,
      userId: params.userId,
      userName: params.userName,
      action: 'STOQWISE_GATEWAY_DEVICE_SELECTED',
      entityType: 'STOQWISE_GATEWAY_CONNECTION',
      entityId: device.id,
      details: `Selected STOQWISE Gateway phone '${device.name}'`,
      timestamp: nowIso,
    });

    return {
      success: true,
      stoqwiseGateway: mapStoqwiseGatewaySummary(updated, params.companyId, params.webhookBaseUrl),
    };
  },

  async registerStoqwiseGatewayWebhook(params: {
    companyId: string;
    webhookBaseUrl: string;
    userId: string;
    userName: string;
  }): Promise<{ success: boolean; stoqwiseGateway?: StoqwiseGatewayConnectionSummary; error?: string }> {
    const row = await this.ensureStoqwiseGatewayRow(params.companyId);
    if (!row.apiKeyEncrypted || row.connectionStatus !== 'connected') {
      return { success: false, error: 'Connect STOQWISE SMS Gateway before registering the webhook.' };
    }

    const apiKey = await decryptGatewaySecret(row.apiKeyEncrypted);
    const url = buildStoqwiseWebhookUrl(params.companyId, params.webhookBaseUrl);
    const reg = await stoqwiseGatewayClient.ensureWebhookRegistered({
      apiKey,
      webhookUrl: url,
    });

    if (!reg.autoRegistered || !reg.signingSecret) {
      return { success: false, error: reg.error || 'Could not register callback webhook on STOQWISE SMS Gateway.' };
    }

    const nowIso = new Date().toISOString();
    const encryptedSecret = await encryptGatewaySecret(reg.signingSecret);
    const [updated] = await db
      .update(stoqwiseGatewayConnections)
      .set({
        webhookId: reg.webhookId || row.webhookId,
        webhookSecretEncrypted: encryptedSecret,
        webhookRegisteredUrl: url,
        webhookAutoRegistered: true,
        updatedByUserId: params.userId,
        updatedAt: nowIso,
      })
      .where(eq(stoqwiseGatewayConnections.companyId, params.companyId))
      .returning();

    return {
      success: true,
      stoqwiseGateway: mapStoqwiseGatewaySummary(updated, params.companyId, params.webhookBaseUrl),
    };
  },

  async rotateStoqwiseGatewayWebhookSecret(params: {
    companyId: string;
    baseUrl?: string;
    userId: string;
    userName: string;
  }): Promise<{ success: boolean; signingSecret: string; stoqwiseGateway: StoqwiseGatewayConnectionSummary }> {
    const row = await this.ensureStoqwiseGatewayRow(params.companyId);
    const nowIso = new Date().toISOString();
    const url = buildStoqwiseWebhookUrl(params.companyId, params.baseUrl);

    if (
      row.connectionStatus === 'connected' &&
      row.apiKeyEncrypted &&
      url.startsWith('https://') &&
      !url.includes('localhost') &&
      !url.includes('127.0.0.1')
    ) {
      const apiKey = await decryptGatewaySecret(row.apiKeyEncrypted);
      const reg = await stoqwiseGatewayClient.ensureWebhookRegistered({ apiKey, webhookUrl: url });
      if (reg.autoRegistered && reg.signingSecret) {
        const encrypted = await encryptGatewaySecret(reg.signingSecret);
        const [updated] = await db
          .update(stoqwiseGatewayConnections)
          .set({
            webhookId: reg.webhookId || row.webhookId,
            webhookSecretEncrypted: encrypted,
            webhookRegisteredUrl: url,
            webhookAutoRegistered: true,
            updatedByUserId: params.userId,
            updatedAt: nowIso,
          })
          .where(eq(stoqwiseGatewayConnections.companyId, params.companyId))
          .returning();
        return {
          success: true,
          signingSecret: reg.signingSecret,
          stoqwiseGateway: mapStoqwiseGatewaySummary(updated, params.companyId, params.baseUrl),
        };
      }
    }

    const newSecret = crypto.randomBytes(24).toString('hex');
    const encrypted = await encryptGatewaySecret(newSecret);
    const [updated] = await db
      .update(stoqwiseGatewayConnections)
      .set({
        webhookSecretEncrypted: encrypted,
        updatedByUserId: params.userId,
        updatedAt: nowIso,
      })
      .where(eq(stoqwiseGatewayConnections.companyId, params.companyId))
      .returning();

    return {
      success: true,
      signingSecret: newSecret,
      stoqwiseGateway: mapStoqwiseGatewaySummary(updated, params.companyId, params.baseUrl),
    };
  },

  async disconnectStoqwiseGateway(params: {
    companyId: string;
    userId: string;
    userName: string;
    webhookBaseUrl?: string;
  }): Promise<{ success: boolean; stoqwiseGateway: StoqwiseGatewayConnectionSummary }> {
    const nowIso = new Date().toISOString();
    await this.ensureStoqwiseGatewayRow(params.companyId);

    const [updated] = await db
      .update(stoqwiseGatewayConnections)
      .set({
        apiKeyEncrypted: null,
        apiKeyMasked: null,
        connectionStatus: 'disconnected',
        selectedDeviceId: null,
        selectedDeviceName: null,
        devicesSnapshot: [],
        webhookId: null,
        webhookAutoRegistered: false,
        lastError: null,
        disconnectedAt: nowIso,
        updatedByUserId: params.userId,
        updatedAt: nowIso,
      })
      .where(eq(stoqwiseGatewayConnections.companyId, params.companyId))
      .returning();

    await db.insert(auditLogs).values({
      id: `aud_${Date.now()}_${Math.floor(Math.random() * 10000)}`,
      companyId: params.companyId,
      userId: params.userId,
      userName: params.userName,
      action: 'STOQWISE_GATEWAY_DISCONNECTED',
      entityType: 'STOQWISE_GATEWAY_CONNECTION',
      entityId: params.companyId,
      details: 'Disconnected STOQWISE SMS Gateway API key for this company',
      timestamp: nowIso,
    });

    return {
      success: true,
      stoqwiseGateway: mapStoqwiseGatewaySummary(updated, params.companyId, params.webhookBaseUrl),
    };
  },

  async attemptStoqwiseGatewayDispatchForMessage(messageId: string): Promise<{
    dispatched: boolean;
    status: string;
    reason?: string;
  }> {
    const now = new Date();
    const nowIso = now.toISOString();
    const lockUntil = new Date(now.getTime() + 45_000).toISOString();

    const [lockedMsg] = await db
      .update(smsMessages)
      .set({
        leaseExpiresAt: lockUntil,
        updatedAt: nowIso,
      })
      .where(
        and(
          eq(smsMessages.id, messageId),
          eq(smsMessages.status, 'queued'),
          eq(smsMessages.deliveryProvider, 'stoqwise_gateway'),
          sql`(lease_expires_at IS NULL OR lease_expires_at <= ${nowIso})`
        )
      )
      .returning();

    if (!lockedMsg) {
      const [existing] = await db
        .select({ status: smsMessages.status })
        .from(smsMessages)
        .where(eq(smsMessages.id, messageId))
        .limit(1);
      return { dispatched: false, status: existing?.status || 'unknown', reason: 'Message not eligible or already processing' };
    }

    const conn = await this.ensureStoqwiseGatewayRow(lockedMsg.companyId);
    if (conn.connectionStatus !== 'connected' || !conn.apiKeyEncrypted) {
      const nextRetry = new Date(Date.now() + 60_000).toISOString();
      await db
        .update(smsMessages)
        .set({
          leaseExpiresAt: null,
          nextAttemptAt: nextRetry,
          failureReason:
            conn.connectionStatus === 'error'
              ? `STOQWISE Gateway error: ${conn.lastError || 'Check API key'}`
              : 'Waiting for company STOQWISE SMS Gateway connection.',
          updatedAt: new Date().toISOString(),
        })
        .where(eq(smsMessages.id, lockedMsg.id));
      return { dispatched: false, status: 'queued', reason: 'STOQWISE Gateway disconnected' };
    }

    let apiKey: string;
    try {
      apiKey = await decryptGatewaySecret(conn.apiKeyEncrypted);
    } catch {
      await db
        .update(smsMessages)
        .set({
          status: 'failed',
          leaseExpiresAt: null,
          failureReason: 'Unable to decrypt stored STOQWISE Gateway API key. Reconnect in SMS Centre.',
          updatedAt: new Date().toISOString(),
        })
        .where(eq(smsMessages.id, lockedMsg.id));
      return { dispatched: false, status: 'failed', reason: 'Credential decrypt error' };
    }

    const devices: StoqwiseGatewayDeviceSnapshot[] = Array.isArray(conn.devicesSnapshot)
      ? conn.devicesSnapshot
      : [];
    const selectedDevice =
      devices.find((d) => d.id === conn.selectedDeviceId) ||
      devices.find((d) => d.status !== 'paused' && d.online) ||
      devices[0];

    const nextAttemptNumber = lockedMsg.attemptCount + 1;
    const sendRes = await stoqwiseGatewayClient.sendSms({
      apiKey,
      deviceId: selectedDevice?.id || null,
      recipient: lockedMsg.recipientPhone,
      message: lockedMsg.renderedContent,
      idempotencyKey: lockedMsg.idempotencyKey,
      externalReference: lockedMsg.waybillNumber,
    });

    const completedIso = new Date().toISOString();

    if (sendRes.ok && sendRes.providerMessageId) {
      await db.transaction(async (tx) => {
        await tx
          .update(smsMessages)
          .set({
            status: 'submitted',
            deliveryProvider: 'stoqwise_gateway',
            providerDeviceId: selectedDevice?.id || null,
            gatewayDeviceName: selectedDevice?.name || 'STOQWISE Gateway Phone',
            providerMessageId: sendRes.providerMessageId,
            attemptCount: nextAttemptNumber,
            leaseExpiresAt: null,
            nextAttemptAt: null,
            submittedAt: completedIso,
            failureReason: null,
            updatedAt: completedIso,
          })
          .where(eq(smsMessages.id, lockedMsg.id));

        await tx.insert(smsAttempts).values({
          id: `att_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
          messageId: lockedMsg.id,
          companyId: lockedMsg.companyId,
          gatewayDeviceName: selectedDevice?.name || 'STOQWISE Gateway Phone',
          attemptNumber: nextAttemptNumber,
          triggerSource: lockedMsg.isTest
            ? 'test'
            : nextAttemptNumber > 1
            ? 'retry_backoff'
            : 'stoqwise_gateway_queue',
          status: 'submitted',
          createdAt: nowIso,
          completedAt: completedIso,
        });

        await tx
          .update(stoqwiseGatewayConnections)
          .set({ lastError: null, updatedAt: completedIso })
          .where(eq(stoqwiseGatewayConnections.companyId, lockedMsg.companyId));
      });

      return { dispatched: true, status: 'submitted' };
    }

    const errText = sendRes.error || 'STOQWISE SMS Gateway rejected submission.';
    const isAuthErr = sendRes.status === 401 || sendRes.status === 403;

    await db.insert(smsAttempts).values({
      id: `att_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
      messageId: lockedMsg.id,
      companyId: lockedMsg.companyId,
      gatewayDeviceName: selectedDevice?.name || 'STOQWISE Gateway Phone',
      attemptNumber: nextAttemptNumber,
      triggerSource: lockedMsg.isTest
        ? 'test'
        : nextAttemptNumber > 1
        ? 'retry_backoff'
        : 'stoqwise_gateway_queue',
      status: 'failed',
      errorCode: sendRes.status ? `HTTP_${sendRes.status}` : 'GATEWAY_ERROR',
      errorMessage: errText,
      createdAt: nowIso,
      completedAt: completedIso,
    });

    if (isAuthErr) {
      await db
        .update(stoqwiseGatewayConnections)
        .set({ connectionStatus: 'error', lastError: errText, updatedAt: completedIso })
        .where(eq(stoqwiseGatewayConnections.companyId, lockedMsg.companyId));
    }

    const canAutoRetry = !isAuthErr && nextAttemptNumber < lockedMsg.maxRetries;
    const backoffNextAt = new Date(Date.now() + 60_000 * nextAttemptNumber).toISOString();

    await db
      .update(smsMessages)
      .set({
        status: canAutoRetry ? 'queued' : 'failed',
        attemptCount: nextAttemptNumber,
        leaseExpiresAt: null,
        nextAttemptAt: canAutoRetry ? backoffNextAt : null,
        failureReason: canAutoRetry ? `${errText} (Auto-retry scheduled)` : errText,
        updatedAt: completedIso,
      })
      .where(eq(smsMessages.id, lockedMsg.id));

    return {
      dispatched: false,
      status: canAutoRetry ? 'queued' : 'failed',
      reason: errText,
    };
  },

  async processCompanyStoqwiseGatewayQueue(companyId: string, limit = 15): Promise<{ processed: number; submitted: number }> {
    const row = await this.ensureStoqwiseGatewayRow(companyId);
    if (row.connectionStatus !== 'connected' || !row.apiKeyEncrypted) {
      return { processed: 0, submitted: 0 };
    }

    const { settings } = await this.ensureCompanyDefaults(companyId);
    const nowIso = new Date().toISOString();
    const oneMinuteAgo = new Date(Date.now() - 60_000).toISOString();

    const [recentCountRow] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(smsAttempts)
      .where(and(eq(smsAttempts.companyId, companyId), gte(smsAttempts.createdAt, oneMinuteAgo)));

    const remainingBudget = Math.max(0, settings.rateLimitPerMinute - (recentCountRow?.count ?? 0));
    if (remainingBudget <= 0) {
      return { processed: 0, submitted: 0 };
    }

    const candidates = await db
      .select({ id: smsMessages.id })
      .from(smsMessages)
      .where(
        and(
          eq(smsMessages.companyId, companyId),
          eq(smsMessages.status, 'queued'),
          eq(smsMessages.deliveryProvider, 'stoqwise_gateway'),
          sql`(next_attempt_at IS NULL OR next_attempt_at <= ${nowIso})`
        )
      )
      .limit(Math.min(limit, remainingBudget));

    let processed = 0;
    let submitted = 0;
    for (const c of candidates) {
      const res = await this.attemptStoqwiseGatewayDispatchForMessage(c.id);
      processed++;
      if (res.dispatched) submitted++;
      if (res.reason?.includes('disconnected')) {
        break;
      }
    }

    return { processed, submitted };
  },

  async processAllActiveGatewayQueues(): Promise<void> {
    const activeRows = await db
      .select({ companyId: stoqwiseGatewayConnections.companyId })
      .from(stoqwiseGatewayConnections)
      .where(eq(stoqwiseGatewayConnections.connectionStatus, 'connected'));

    for (const row of activeRows) {
      try {
        await this.syncPendingStoqwiseGatewayStatuses(row.companyId);
        await this.processCompanyStoqwiseGatewayQueue(row.companyId);
      } catch (err) {
        console.error(`[STOQWISE Gateway Worker] Error sweeping queue for ${row.companyId}:`, err);
      }
    }
  },

  async syncPendingStoqwiseGatewayStatuses(companyId: string): Promise<number> {
    const conn = await this.ensureStoqwiseGatewayRow(companyId);
    if (conn.connectionStatus !== 'connected' || !conn.apiKeyEncrypted) return 0;

    const pendingMsgs = await db
      .select()
      .from(smsMessages)
      .where(
        and(
          eq(smsMessages.companyId, companyId),
          eq(smsMessages.deliveryProvider, 'stoqwise_gateway'),
          inArray(smsMessages.status, ['submitted', 'sent']),
          sql`provider_message_id IS NOT NULL`
        )
      )
      .limit(30);

    if (pendingMsgs.length === 0) return 0;
    const apiKey = await decryptGatewaySecret(conn.apiKeyEncrypted);
    let updatedCount = 0;

    for (const target of pendingMsgs) {
      if (!target.providerMessageId) continue;
      const statusRes = await stoqwiseGatewayClient.getMessageStatus({
        apiKey,
        providerMessageId: target.providerMessageId,
      });
      if (!statusRes.ok || !statusRes.messageRecord) continue;

      const remote = statusRes.messageRecord;
      const nowIso = new Date().toISOString();

      if (remote.status === 'delivered' && target.status !== 'delivered') {
        await db
          .update(smsMessages)
          .set({
            status: 'delivered',
            gatewayDeviceName: remote.deviceName || target.gatewayDeviceName,
            sentAt: remote.sentAt || target.sentAt || nowIso,
            deliveredAt: remote.deliveredAt || nowIso,
            failureReason: null,
            updatedAt: nowIso,
          })
          .where(eq(smsMessages.id, target.id));
        if (target.isTest) {
          await db
            .update(smsCompanySettings)
            .set({ testSmsVerifiedAt: nowIso, updatedAt: nowIso })
            .where(eq(smsCompanySettings.companyId, companyId));
        }
        updatedCount++;
      } else if (remote.status === 'sent' && target.status === 'submitted') {
        await db
          .update(smsMessages)
          .set({
            status: 'sent',
            gatewayDeviceName: remote.deviceName || target.gatewayDeviceName,
            sentAt: remote.sentAt || target.sentAt || nowIso,
            failureReason: null,
            updatedAt: nowIso,
          })
          .where(eq(smsMessages.id, target.id));
        if (target.isTest) {
          await db
            .update(smsCompanySettings)
            .set({ testSmsVerifiedAt: nowIso, updatedAt: nowIso })
            .where(eq(smsCompanySettings.companyId, companyId));
        }
        updatedCount++;
      } else if ((remote.status === 'failed' || remote.status === 'unknown') && target.status !== 'delivered' && target.status !== remote.status) {
        await db
          .update(smsMessages)
          .set({
            status: remote.status,
            failureReason: remote.failureReason || 'Failed on STOQWISE Android Gateway phone.',
            updatedAt: nowIso,
          })
          .where(eq(smsMessages.id, target.id));
        updatedCount++;
      }
    }

    return updatedCount;
  },

  async handleStoqwiseGatewayWebhook(params: {
    companyId: string;
    signatureHeader?: string;
    timestampHeader?: string;
    rawBody: string;
    parsedBody: any;
  }): Promise<{ statusCode: number; ok: boolean; status: string; error?: string; matchedMessageId?: string }> {
    const conn = await this.ensureStoqwiseGatewayRow(params.companyId);
    if (!conn.webhookSecretEncrypted) {
      return { statusCode: 401, ok: false, status: 'rejected_signature', error: 'Webhook secret not configured.' };
    }

    const secret = await decryptGatewaySecret(conn.webhookSecretEncrypted);
    const sigCheck = stoqwiseGatewayClient.verifyWebhookSignature({
      secret,
      signatureHeader: params.signatureHeader,
      timestampHeader: params.timestampHeader,
      rawBody: params.rawBody,
    });

    if (!sigCheck.valid) {
      return {
        statusCode: 401,
        ok: false,
        status: 'rejected_signature',
        error: sigCheck.reason || 'Invalid STOQWISE webhook signature.',
      };
    }

    const payload = params.parsedBody && typeof params.parsedBody === 'object' ? params.parsedBody : {};
    const event = String(payload.event || '');
    const data = payload.data && typeof payload.data === 'object' ? payload.data : {};
    const providerMessageId = data.messageId ? String(data.messageId) : undefined;
    if (!providerMessageId) {
      return { statusCode: 200, ok: true, status: 'ignored_no_message_id' };
    }

    const [matchedMsg] = await db
      .select()
      .from(smsMessages)
      .where(and(eq(smsMessages.companyId, params.companyId), eq(smsMessages.providerMessageId, providerMessageId)))
      .limit(1);

    if (!matchedMsg) {
      return { statusCode: 200, ok: true, status: 'unmatched_message' };
    }

    const nowIso = new Date().toISOString();
    await db.transaction(async (tx) => {
      let nextStatus: SmsMessageStatus = matchedMsg.status as SmsMessageStatus;
      let sentAt = matchedMsg.sentAt;
      let deliveredAt = matchedMsg.deliveredAt;
      let failureReason = matchedMsg.failureReason;
      let attemptOutcome: 'sent' | 'delivered' | 'failed' | 'unknown' = 'unknown';

      if (event === 'message.sent') {
        attemptOutcome = 'sent';
        nextStatus = matchedMsg.status === 'delivered' ? 'delivered' : 'sent';
        sentAt = sentAt || nowIso;
        failureReason = null;
      } else if (event === 'message.delivered') {
        attemptOutcome = 'delivered';
        nextStatus = 'delivered';
        sentAt = sentAt || nowIso;
        deliveredAt = data.deliveredAt ? String(data.deliveredAt) : nowIso;
        failureReason = null;
      } else if (event === 'message.failed') {
        attemptOutcome = 'failed';
        if (matchedMsg.status !== 'delivered') {
          nextStatus = 'failed';
          failureReason = data.error ? String(data.error) : 'Delivery failed via STOQWISE Android Gateway.';
        }
      } else {
        return;
      }

      await tx
        .update(smsMessages)
        .set({
          status: nextStatus,
          gatewayDeviceName: data.deviceName ? String(data.deviceName) : matchedMsg.gatewayDeviceName,
          sentAt,
          deliveredAt,
          failureReason,
          updatedAt: nowIso,
        })
        .where(eq(smsMessages.id, matchedMsg.id));

      await tx.insert(smsAttempts).values({
        id: `att_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
        messageId: matchedMsg.id,
        companyId: params.companyId,
        gatewayDeviceName: data.deviceName ? String(data.deviceName) : matchedMsg.gatewayDeviceName || 'STOQWISE Gateway',
        attemptNumber: Math.max(1, matchedMsg.attemptCount),
        triggerSource: 'stoqwise_gateway_webhook',
        status: attemptOutcome,
        errorMessage: data.error ? String(data.error) : null,
        carrierReportRaw: JSON.stringify({ event, providerMessageId }).slice(0, 500),
        createdAt: nowIso,
        completedAt: nowIso,
      });

      if (matchedMsg.isTest && (nextStatus === 'sent' || nextStatus === 'delivered')) {
        await tx
          .update(smsCompanySettings)
          .set({ testSmsVerifiedAt: nowIso, updatedAt: nowIso })
          .where(eq(smsCompanySettings.companyId, params.companyId));
      }
    });

    return {
      statusCode: 200,
      ok: true,
      status: 'processed',
      matchedMessageId: matchedMsg.id,
    };
  },

  // ==========================================
  // ANDROID PHONE GATEWAY PAIRING & PROTOCOL
  // ==========================================
  async initiateGatewayPairing(params: {
    companyId: string;
    branchId?: string;
    deviceName: string;
    replacesGatewayId?: string;
    userId: string;
    userName: string;
  }): Promise<{
    gateway: SmsGatewayDevice;
    pairingCode: string;
    expiresAt: string;
  }> {
    const now = new Date();
    const nowIso = now.toISOString();
    const expiresAt = new Date(now.getTime() + PAIRING_CODE_TTL_MS).toISOString();
    const pairingCode = generatePairingCode();
    const id = `gw_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;

    const [saved] = await db
      .insert(smsGateways)
      .values({
        id,
        companyId: params.companyId,
        branchId: params.branchId || null,
        deviceName: params.deviceName.trim() || 'Company Android Phone',
        pairingCodeHash: hashSecret(pairingCode),
        pairingCodeExpiresAt: expiresAt,
        replacesGatewayId: params.replacesGatewayId || null,
        status: 'pending_pairing',
        smsPermissionGranted: false,
        simAvailable: false,
        createdByUserId: params.userId,
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .returning();

    await db.insert(auditLogs).values({
      id: `aud_${Date.now()}_${Math.floor(Math.random() * 10000)}`,
      companyId: params.companyId,
      userId: params.userId,
      userName: params.userName,
      action: 'SMS_GATEWAY_PAIRING_INITIATED',
      entityType: 'SMS_GATEWAY',
      entityId: saved.id,
      details: `Generated Android SMS gateway pairing code for device '${saved.deviceName}'`,
      timestamp: nowIso,
    });

    return {
      gateway: mapGateway(saved),
      pairingCode,
      expiresAt,
    };
  },

  async completeGatewayPairing(params: {
    pairingCode: string;
    deviceName?: string;
    deviceModel?: string;
    androidVersion?: string;
    appVersion?: string;
    simSlotLabel?: string;
    simCarrier?: string;
    simPhoneNumber?: string;
    smsPermissionGranted?: boolean;
    simAvailable?: boolean;
    batteryLevel?: number;
    networkType?: string;
  }): Promise<{
    success: boolean;
    gatewayToken?: string;
    gateway?: SmsGatewayDevice;
    companyName?: string;
    error?: string;
  }> {
    const cleanCode = String(params.pairingCode || '').trim().toUpperCase();
    if (!cleanCode) {
      return { success: false, error: 'Pairing code is required.' };
    }

    const codeHash = hashSecret(cleanCode);
    const [pendingRow] = await db
      .select()
      .from(smsGateways)
      .where(and(eq(smsGateways.pairingCodeHash, codeHash), eq(smsGateways.status, 'pending_pairing')))
      .limit(1);

    if (!pendingRow) {
      return { success: false, error: 'Invalid or already consumed pairing code.' };
    }
    if (pendingRow.pairingCodeExpiresAt && new Date(pendingRow.pairingCodeExpiresAt).getTime() < Date.now()) {
      return { success: false, error: 'Pairing code has expired. Generate a fresh pairing code in STOQWISE SMS Centre.' };
    }

    const rawToken = generateGatewayToken();
    const nowIso = new Date().toISOString();

    const updated = await db.transaction(async (tx) => {
      if (pendingRow.replacesGatewayId) {
        await tx
          .update(smsGateways)
          .set({
            status: 'replaced',
            tokenHash: null,
            updatedAt: nowIso,
          })
          .where(and(eq(smsGateways.id, pendingRow.replacesGatewayId), eq(smsGateways.companyId, pendingRow.companyId)));
      }

      const [saved] = await tx
        .update(smsGateways)
        .set({
          deviceName: params.deviceName?.trim() || pendingRow.deviceName,
          deviceModel: params.deviceModel?.trim() || null,
          androidVersion: params.androidVersion?.trim() || null,
          appVersion: params.appVersion?.trim() || '1.0.0',
          simSlotLabel: params.simSlotLabel?.trim() || 'SIM 1',
          simCarrier: params.simCarrier?.trim() || null,
          simPhoneNumber: params.simPhoneNumber?.trim() || null,
          tokenHash: hashSecret(rawToken),
          pairingCodeHash: null,
          pairingCodeExpiresAt: null,
          status: 'connected',
          smsPermissionGranted: !!params.smsPermissionGranted,
          simAvailable: !!params.simAvailable,
          batteryLevel: params.batteryLevel !== undefined ? Number(params.batteryLevel) : null,
          networkType: params.networkType?.trim() || null,
          lastHeartbeatAt: nowIso,
          lastError: null,
          pairedAt: nowIso,
          updatedAt: nowIso,
        })
        .where(eq(smsGateways.id, pendingRow.id))
        .returning();

      return saved;
    });

    const [comp] = await db
      .select({ name: companies.name })
      .from(companies)
      .where(eq(companies.id, updated.companyId))
      .limit(1);

    await db.insert(auditLogs).values({
      id: `aud_${Date.now()}_${Math.floor(Math.random() * 10000)}`,
      companyId: updated.companyId,
      userId: 'android_gateway',
      userName: updated.deviceName,
      action: 'SMS_GATEWAY_PAIRED',
      entityType: 'SMS_GATEWAY',
      entityId: updated.id,
      details: `Paired Android gateway '${updated.deviceName}' (${updated.simCarrier || 'SIM'} / ${updated.simPhoneNumber || 'number unavailable'})`,
      timestamp: nowIso,
    });

    return {
      success: true,
      gatewayToken: rawToken,
      gateway: mapGateway(updated),
      companyName: comp?.name || 'STOQWISE Company',
    };
  },

  async authenticateGatewayToken(rawToken: string): Promise<{
    gateway?: typeof smsGateways.$inferSelect;
    error?: string;
    statusCode?: number;
  }> {
    const cleanToken = String(rawToken || '').trim();
    if (!cleanToken) {
      return { error: 'Gateway bearer token is required.', statusCode: 401 };
    }
    const tokenHash = hashSecret(cleanToken);
    const [gw] = await db
      .select()
      .from(smsGateways)
      .where(eq(smsGateways.tokenHash, tokenHash))
      .limit(1);

    if (!gw) {
      return { error: 'Invalid or revoked Android gateway token.', statusCode: 401 };
    }
    if (gw.status === 'replaced') {
      return { error: 'This phone gateway was replaced by a newer device.', statusCode: 403 };
    }
    if (gw.status === 'suspended') {
      return {
        error: gw.suspendedReason || 'This Android SMS gateway has been suspended by STOQWISE administration.',
        statusCode: 403,
      };
    }

    return { gateway: gw };
  },

  async recordGatewayHeartbeat(
    gateway: typeof smsGateways.$inferSelect,
    payload: {
      smsPermissionGranted?: boolean;
      simAvailable?: boolean;
      simCarrier?: string;
      simPhoneNumber?: string;
      simSlotLabel?: string;
      batteryLevel?: number;
      networkType?: string;
      appVersion?: string;
      lastError?: string | null;
      disconnected?: boolean;
    }
  ): Promise<SmsGatewayDevice> {
    const nowIso = new Date().toISOString();
    const nextStatus: SmsGatewayStatus = payload.disconnected
      ? 'disconnected'
      : payload.lastError
      ? 'error'
      : 'connected';

    const [updated] = await db
      .update(smsGateways)
      .set({
        status: nextStatus,
        smsPermissionGranted:
          payload.smsPermissionGranted !== undefined ? !!payload.smsPermissionGranted : gateway.smsPermissionGranted,
        simAvailable: payload.simAvailable !== undefined ? !!payload.simAvailable : gateway.simAvailable,
        simCarrier: payload.simCarrier !== undefined ? payload.simCarrier.trim() : gateway.simCarrier,
        simPhoneNumber:
          payload.simPhoneNumber !== undefined ? payload.simPhoneNumber.trim() : gateway.simPhoneNumber,
        simSlotLabel: payload.simSlotLabel !== undefined ? payload.simSlotLabel.trim() : gateway.simSlotLabel,
        batteryLevel: payload.batteryLevel !== undefined ? Number(payload.batteryLevel) : gateway.batteryLevel,
        networkType: payload.networkType !== undefined ? payload.networkType.trim() : gateway.networkType,
        appVersion: payload.appVersion !== undefined ? payload.appVersion.trim() : gateway.appVersion,
        lastError: payload.lastError !== undefined ? payload.lastError : null,
        lastHeartbeatAt: nowIso,
        updatedAt: nowIso,
      })
      .where(eq(smsGateways.id, gateway.id))
      .returning();

    return mapGateway(updated);
  },

  async disconnectOrRevokeGateway(params: {
    companyId: string;
    gatewayId: string;
    userId: string;
    userName: string;
    revokeToken?: boolean;
  }): Promise<{ success: boolean; gateway?: SmsGatewayDevice; error?: string }> {
    const nowIso = new Date().toISOString();
    const [existing] = await db
      .select()
      .from(smsGateways)
      .where(and(eq(smsGateways.id, params.gatewayId), eq(smsGateways.companyId, params.companyId)))
      .limit(1);

    if (!existing) return { success: false, error: 'Gateway device not found in your company.' };

    const [updated] = await db
      .update(smsGateways)
      .set({
        status: params.revokeToken ? 'replaced' : 'disconnected',
        tokenHash: params.revokeToken ? null : existing.tokenHash,
        updatedAt: nowIso,
      })
      .where(eq(smsGateways.id, existing.id))
      .returning();

    await db.insert(auditLogs).values({
      id: `aud_${Date.now()}_${Math.floor(Math.random() * 10000)}`,
      companyId: params.companyId,
      userId: params.userId,
      userName: params.userName,
      action: params.revokeToken ? 'SMS_GATEWAY_REVOKED' : 'SMS_GATEWAY_DISCONNECTED',
      entityType: 'SMS_GATEWAY',
      entityId: updated.id,
      details: `${params.revokeToken ? 'Revoked' : 'Marked disconnected'} Android SMS gateway '${updated.deviceName}'`,
      timestamp: nowIso,
    });

    return { success: true, gateway: mapGateway(updated) };
  },

  // Timeout check for submitted messages without gateway confirmation
  async recoverTimedOutLeases(companyId: string): Promise<number> {
    const nowIso = new Date().toISOString();
    const expiredRows = await db
      .select()
      .from(smsMessages)
      .where(
        and(
          eq(smsMessages.companyId, companyId),
          eq(smsMessages.status, 'submitted'),
          eq(smsMessages.deliveryProvider, 'android_gateway'),
          lte(smsMessages.leaseExpiresAt, nowIso)
        )
      );

    if (expiredRows.length === 0) return 0;

    let recovered = 0;
    for (const msg of expiredRows) {
      await db.transaction(async (tx) => {
        await tx
          .update(smsAttempts)
          .set({
            status: 'timeout',
            errorCode: 'GATEWAY_ACK_TIMEOUT',
            errorMessage: 'Android phone did not confirm SMS submission within lease timeout.',
            completedAt: nowIso,
          })
          .where(and(eq(smsAttempts.messageId, msg.id), eq(smsAttempts.status, 'submitted')));

        const canRetry = msg.attemptCount < msg.maxRetries;
        const nextAttempt = new Date(Date.now() + 30_000).toISOString();

        await tx
          .update(smsMessages)
          .set({
            status: canRetry ? 'queued' : 'failed',
            leaseExpiresAt: null,
            nextAttemptAt: canRetry ? nextAttempt : null,
            failureReason: canRetry
              ? 'Gateway confirmation timed out; queued safely for retry.'
              : 'Gateway confirmation timed out after maximum retry attempts.',
            updatedAt: nowIso,
          })
          .where(and(eq(smsMessages.id, msg.id), eq(smsMessages.status, 'submitted')));
      });
      recovered++;
    }

    return recovered;
  },

  async pollNextJobForGateway(gateway: typeof smsGateways.$inferSelect): Promise<{
    job: {
      messageId: string;
      recipientPhone: string;
      content: string;
      waybillNumber: string;
      eventType: string;
      attemptNumber: number;
    } | null;
    retryAfterSeconds: number;
    blockedReason?: string;
  }> {
    const now = new Date();
    const nowIso = now.toISOString();

    await this.recoverTimedOutLeases(gateway.companyId);

    const { settings } = await this.ensureCompanyDefaults(gateway.companyId);

    // Refresh gateway heartbeat cleanly
    const [refreshedGw] = await db
      .update(smsGateways)
      .set({
        status: 'connected',
        lastHeartbeatAt: nowIso,
        updatedAt: nowIso,
      })
      .where(eq(smsGateways.id, gateway.id))
      .returning();

    if (!refreshedGw.smsPermissionGranted || !refreshedGw.simAvailable) {
      return {
        job: null,
        retryAfterSeconds: 10,
        blockedReason: !refreshedGw.smsPermissionGranted
          ? 'Android SMS permission not granted on gateway phone.'
          : 'No active SIM card service reported by gateway phone.',
      };
    }

    // Enforce minimum sending interval between SMS sends on this SIM
    if (refreshedGw.lastSentAt) {
      const elapsedSec = (now.getTime() - new Date(refreshedGw.lastSentAt).getTime()) / 1000;
      if (elapsedSec < settings.minIntervalSeconds) {
        return {
          job: null,
          retryAfterSeconds: Math.max(1, Math.ceil(settings.minIntervalSeconds - elapsedSec)),
        };
      }
    }

    // Enforce company per-minute SIM rate limit
    const oneMinuteAgo = new Date(now.getTime() - 60_000).toISOString();
    const recentSubmissions = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(smsAttempts)
      .where(and(eq(smsAttempts.companyId, gateway.companyId), gte(smsAttempts.createdAt, oneMinuteAgo)));

    if ((recentSubmissions[0]?.count ?? 0) >= settings.rateLimitPerMinute) {
      return {
        job: null,
        retryAfterSeconds: 15,
      };
    }

    // Atomically lease 1 queued message belonging strictly to this company
    const leased = await db.transaction(async (tx) => {
      const candidateRes = await tx.execute(sql`
        SELECT id
        FROM sms_messages
        WHERE company_id = ${gateway.companyId}
          AND status = 'queued'
          AND (next_attempt_at IS NULL OR next_attempt_at <= ${nowIso})
        ORDER BY is_test DESC, created_at ASC
        LIMIT 1
        FOR UPDATE SKIP LOCKED
      `);

      const candidateId = (candidateRes.rows?.[0] as any)?.id as string | undefined;
      if (!candidateId) return null;

      const [row] = await tx.select().from(smsMessages).where(eq(smsMessages.id, candidateId)).limit(1);
      if (!row) return null;

      const nextAttemptNumber = row.attemptCount + 1;
      const leaseExpiresAt = new Date(now.getTime() + JOB_LEASE_DURATION_MS).toISOString();

      const [updatedMsg] = await tx
        .update(smsMessages)
        .set({
          status: 'submitted',
          gatewayId: refreshedGw.id,
          gatewayDeviceName: refreshedGw.deviceName,
          attemptCount: nextAttemptNumber,
          leaseExpiresAt,
          submittedAt: nowIso,
          failureReason: null,
          updatedAt: nowIso,
        })
        .where(eq(smsMessages.id, row.id))
        .returning();

      await tx.insert(smsAttempts).values({
        id: `att_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
        messageId: row.id,
        companyId: gateway.companyId,
        gatewayId: refreshedGw.id,
        gatewayDeviceName: refreshedGw.deviceName,
        attemptNumber: nextAttemptNumber,
        triggerSource: row.isTest ? 'test' : nextAttemptNumber > 1 ? 'retry_backoff' : 'automatic',
        status: 'submitted',
        createdAt: nowIso,
      });

      await tx
        .update(smsGateways)
        .set({ lastSentAt: nowIso, updatedAt: nowIso })
        .where(eq(smsGateways.id, refreshedGw.id));

      return updatedMsg;
    });

    if (!leased) {
      return { job: null, retryAfterSeconds: 5 };
    }

    return {
      job: {
        messageId: leased.id,
        recipientPhone: leased.recipientPhone,
        content: leased.renderedContent,
        waybillNumber: leased.waybillNumber,
        eventType: leased.eventType,
        attemptNumber: leased.attemptCount,
      },
      retryAfterSeconds: settings.minIntervalSeconds,
    };
  },

  async reportJobOutcome(params: {
    gateway: typeof smsGateways.$inferSelect;
    messageId: string;
    outcome: 'sent' | 'delivered' | 'failed' | 'unknown';
    errorCode?: string;
    errorMessage?: string;
    permanentFailure?: boolean;
    carrierReportRaw?: string;
  }): Promise<{ success: boolean; message?: SmsMessageRecord; error?: string; statusCode?: number }> {
    const [msg] = await db
      .select()
      .from(smsMessages)
      .where(eq(smsMessages.id, params.messageId))
      .limit(1);

    if (!msg) return { success: false, error: 'SMS message not found.', statusCode: 404 };
    if (msg.companyId !== params.gateway.companyId) {
      return { success: false, error: 'Cross-company gateway report rejected.', statusCode: 403 };
    }

    const nowIso = new Date().toISOString();

    const updated = await db.transaction(async (tx) => {
      let nextMsgStatus: SmsMessageStatus = msg.status as SmsMessageStatus;
      let nextAttemptAt: string | null = null;
      let failureReason: string | null = msg.failureReason;
      let sentAt = msg.sentAt;
      let deliveredAt = msg.deliveredAt;

      if (params.outcome === 'sent') {
        nextMsgStatus = msg.status === 'delivered' ? 'delivered' : 'sent';
        sentAt = sentAt || nowIso;
        failureReason = null;
      } else if (params.outcome === 'delivered') {
        nextMsgStatus = 'delivered';
        sentAt = sentAt || nowIso;
        deliveredAt = nowIso;
        failureReason = null;
      } else if (params.outcome === 'unknown') {
        // Uncertain outcome: never auto-resend blindly
        nextMsgStatus = 'unknown';
        failureReason = params.errorMessage?.trim() || 'Carrier delivery status unknown; manual verification advised.';
      } else if (params.outcome === 'failed') {
        const reason = params.errorMessage?.trim() || params.errorCode || 'SIM transmission failed on gateway device.';
        const shouldAutoRetry = !params.permanentFailure && msg.attemptCount < msg.maxRetries;
        if (shouldAutoRetry) {
          nextMsgStatus = 'queued';
          nextAttemptAt = new Date(Date.now() + 60_000 * Math.max(1, msg.attemptCount)).toISOString();
          failureReason = `${reason} (Auto-retry scheduled)`;
        } else {
          nextMsgStatus = 'failed';
          failureReason = reason;
        }
      }

      const [savedMsg] = await tx
        .update(smsMessages)
        .set({
          status: nextMsgStatus,
          leaseExpiresAt: null,
          nextAttemptAt,
          failureReason,
          sentAt,
          deliveredAt,
          updatedAt: nowIso,
        })
        .where(eq(smsMessages.id, msg.id))
        .returning();

      // Update latest open attempt or insert outcome record
      const updatedAttempt = await tx
        .update(smsAttempts)
        .set({
          status: params.outcome,
          errorCode: params.errorCode || null,
          errorMessage: params.errorMessage || null,
          carrierReportRaw: params.carrierReportRaw || null,
          completedAt: nowIso,
        })
        .where(and(eq(smsAttempts.messageId, msg.id), eq(smsAttempts.status, 'submitted')))
        .returning();

      if (updatedAttempt.length === 0) {
        await tx.insert(smsAttempts).values({
          id: `att_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
          messageId: msg.id,
          companyId: msg.companyId,
          gatewayId: params.gateway.id,
          gatewayDeviceName: params.gateway.deviceName,
          attemptNumber: Math.max(1, msg.attemptCount),
          triggerSource: msg.isTest ? 'test' : 'automatic',
          status: params.outcome,
          errorCode: params.errorCode || null,
          errorMessage: params.errorMessage || null,
          carrierReportRaw: params.carrierReportRaw || null,
          createdAt: nowIso,
          completedAt: nowIso,
        });
      }

      if (msg.isTest && (params.outcome === 'sent' || params.outcome === 'delivered')) {
        await tx
          .update(smsCompanySettings)
          .set({ testSmsVerifiedAt: nowIso, updatedAt: nowIso })
          .where(eq(smsCompanySettings.companyId, msg.companyId));
      }

      if (params.outcome === 'failed') {
        await tx
          .update(smsGateways)
          .set({
            lastError: params.errorMessage || params.errorCode || 'Last SMS send failed',
            updatedAt: nowIso,
          })
          .where(eq(smsGateways.id, params.gateway.id));
      } else if (params.outcome === 'sent' || params.outcome === 'delivered') {
        await tx
          .update(smsGateways)
          .set({
            lastError: null,
            lastHeartbeatAt: nowIso,
            updatedAt: nowIso,
          })
          .where(eq(smsGateways.id, params.gateway.id));
      }

      return savedMsg;
    });

    return { success: true, message: mapMessage(updated) };
  },

  // ==========================================
  // MESSAGE LOGS, FILTERS & SAFE RETRY
  // ==========================================
  async listCompanyMessages(params: {
    companyId: string;
    status?: string;
    eventType?: string;
    branchId?: string;
    search?: string;
    page?: number;
    pageSize?: number;
  }): Promise<{ messages: SmsMessageRecord[]; total: number; page: number; pageSize: number }> {
    await this.recoverTimedOutLeases(params.companyId);

    const conditions = [eq(smsMessages.companyId, params.companyId)];
    if (params.branchId && params.branchId !== 'all') {
      conditions.push(eq(smsMessages.branchId, params.branchId));
    }
    if (params.eventType && params.eventType !== 'all') {
      conditions.push(eq(smsMessages.eventType, params.eventType));
    }
    if (params.status && params.status !== 'all') {
      if (params.status === 'pending') {
        conditions.push(inArray(smsMessages.status, ['queued', 'submitted']));
      } else if (params.status === 'failed') {
        conditions.push(inArray(smsMessages.status, ['failed', 'unknown']));
      } else {
        conditions.push(eq(smsMessages.status, params.status));
      }
    }

    const [comp] = await db
      .select({ name: companies.name })
      .from(companies)
      .where(eq(companies.id, params.companyId))
      .limit(1);

    const allRows = await db
      .select()
      .from(smsMessages)
      .where(and(...conditions))
      .orderBy(desc(smsMessages.createdAt));

    const q = (params.search || '').trim().toLowerCase();
    const filtered = q
      ? allRows.filter(
          (m) =>
            m.recipientName.toLowerCase().includes(q) ||
            m.recipientPhone.toLowerCase().includes(q) ||
            m.waybillNumber.toLowerCase().includes(q) ||
            m.renderedContent.toLowerCase().includes(q) ||
            (m.branchName || '').toLowerCase().includes(q)
        )
      : allRows;

    const pageSize = Math.min(100, Math.max(10, Number(params.pageSize) || 20));
    const page = Math.max(1, Number(params.page) || 1);
    const start = (page - 1) * pageSize;
    const paged = filtered.slice(start, start + pageSize);

    return {
      messages: paged.map((r) => mapMessage(r, comp?.name)),
      total: filtered.length,
      page,
      pageSize,
    };
  },

  async getMessageAttempts(companyId: string, messageId: string): Promise<SmsAttemptRecord[]> {
    const rows = await db
      .select()
      .from(smsAttempts)
      .where(and(eq(smsAttempts.companyId, companyId), eq(smsAttempts.messageId, messageId)))
      .orderBy(desc(smsAttempts.createdAt));
    return rows.map(mapAttempt);
  },

  // Safe retry: ONLY retries 'failed' or 'unknown'. Never touches delivered, sent, submitted, or skipped_invalid_phone!
  async retryMessages(params: {
    companyId: string;
    messageIds?: string[];
    userId: string;
    userName: string;
  }): Promise<{ retriedCount: number; skippedCount: number }> {
    const nowIso = new Date().toISOString();
    const baseConditions = [
      eq(smsMessages.companyId, params.companyId),
      inArray(smsMessages.status, ['failed', 'unknown']),
    ];
    if (params.messageIds && params.messageIds.length > 0) {
      baseConditions.push(inArray(smsMessages.id, params.messageIds));
    }

    const candidates = await db
      .select()
      .from(smsMessages)
      .where(and(...baseConditions));

    const [gwConn] = await db
      .select({ connectionStatus: stoqwiseGatewayConnections.connectionStatus, apiKeyEncrypted: stoqwiseGatewayConnections.apiKeyEncrypted })
      .from(stoqwiseGatewayConnections)
      .where(eq(stoqwiseGatewayConnections.companyId, params.companyId))
      .limit(1);
    const useStoqwiseGw = !!gwConn && gwConn.connectionStatus === 'connected' && !!gwConn.apiKeyEncrypted;

    let retriedCount = 0;
    let skippedCount = 0;

    for (const msg of candidates) {
      const phoneCheck = validateAndNormalizeSmsPhone(msg.recipientPhone);
      if (!phoneCheck.isValid) {
        skippedCount++;
        continue;
      }

      await db
        .update(smsMessages)
        .set({
          status: 'queued',
          deliveryProvider: useStoqwiseGw ? 'stoqwise_gateway' : msg.deliveryProvider,
          nextAttemptAt: nowIso,
          leaseExpiresAt: null,
          maxRetries: Math.max(msg.maxRetries, msg.attemptCount + 1),
          failureReason: null,
          updatedAt: nowIso,
        })
        .where(and(eq(smsMessages.id, msg.id), inArray(smsMessages.status, ['failed', 'unknown'])));

      retriedCount++;
    }

    if (retriedCount > 0) {
      await db.insert(auditLogs).values({
        id: `aud_${Date.now()}_${Math.floor(Math.random() * 10000)}`,
        companyId: params.companyId,
        userId: params.userId,
        userName: params.userName,
        action: 'SMS_FAILED_MESSAGES_RETRIED',
        entityType: 'SMS_MESSAGE',
        entityId: params.messageIds?.[0] || params.companyId,
        details: `Manually queued ${retriedCount} failed SMS message(s) for retry`,
        timestamp: nowIso,
      });

      if (useStoqwiseGw) {
        await this.processCompanyStoqwiseGatewayQueue(params.companyId, retriedCount + 5);
      }
    }

    return { retriedCount, skippedCount };
  },

  // ==========================================
  // SENDER IDENTITY & OPERATOR APPROVAL
  // ==========================================
  async submitSenderApplication(params: {
    companyId: string;
    branchId?: string;
    scopeType: 'company' | 'branch';
    companyAddress: string;
    contactPersonName: string;
    contactPhone: string;
    requestedSenderId: string;
    supportingDocs?: Array<{ name: string; docType: string; sizeBytes?: number; uploadedAt: string }>;
    userId: string;
    userName: string;
  }): Promise<{ success: boolean; application?: SmsSenderApplication; error?: string }> {
    const [companyRow] = await db
      .select()
      .from(companies)
      .where(eq(companies.id, params.companyId))
      .limit(1);
    if (!companyRow) return { success: false, error: 'Company account not found.' };

    const cleanSenderId = String(params.requestedSenderId || '')
      .trim()
      .replace(/[^A-Za-z0-9.\-_ ]/g, '');
    if (!cleanSenderId || cleanSenderId.length < 3 || cleanSenderId.length > 11) {
      return {
        success: false,
        error: 'Alphanumeric Sender Identity must be 3 to 11 characters (letters/numbers only per telecom rules).',
      };
    }

    if (!params.companyAddress.trim() || !params.contactPersonName.trim() || !params.contactPhone.trim()) {
      return {
        success: false,
        error: 'Address, contact person name, and contact phone are required for operator registration.',
      };
    }

    const scopeType: 'company' | 'branch' = params.scopeType === 'branch' && params.branchId ? 'branch' : 'company';
    const targetBranchId = scopeType === 'branch' ? params.branchId! : null;
    const nowIso = new Date().toISOString();

    const existingRows = await db
      .select()
      .from(smsSenderApplications)
      .where(
        and(
          eq(smsSenderApplications.companyId, params.companyId),
          eq(smsSenderApplications.scopeType, scopeType),
          targetBranchId ? eq(smsSenderApplications.branchId, targetBranchId) : isNull(smsSenderApplications.branchId)
        )
      )
      .limit(1);

    if (existingRows[0]) {
      const [updated] = await db
        .update(smsSenderApplications)
        .set({
          registeredCompanyName: companyRow.name,
          companyAddress: params.companyAddress.trim(),
          contactPersonName: params.contactPersonName.trim(),
          contactPhone: params.contactPhone.trim(),
          requestedSenderId: cleanSenderId,
          supportingDocs: params.supportingDocs || existingRows[0].supportingDocs || [],
          status: 'submitted',
          rejectionReason: null,
          submittedByUserId: params.userId,
          submittedAt: nowIso,
          updatedAt: nowIso,
        })
        .where(eq(smsSenderApplications.id, existingRows[0].id))
        .returning();

      return { success: true, application: mapSenderApp(updated) };
    }

    const [created] = await db
      .insert(smsSenderApplications)
      .values({
        id: `smsapp_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
        companyId: params.companyId,
        branchId: targetBranchId,
        scopeType,
        registeredCompanyName: companyRow.name,
        companyAddress: params.companyAddress.trim(),
        contactPersonName: params.contactPersonName.trim(),
        contactPhone: params.contactPhone.trim(),
        requestedSenderId: cleanSenderId,
        supportingDocs: params.supportingDocs || [],
        status: 'submitted',
        submittedByUserId: params.userId,
        submittedAt: nowIso,
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .returning();

    await db.insert(auditLogs).values({
      id: `aud_${Date.now()}_${Math.floor(Math.random() * 10000)}`,
      companyId: params.companyId,
      userId: params.userId,
      userName: params.userName,
      action: 'SMS_SENDER_IDENTITY_SUBMITTED',
      entityType: 'SMS_SENDER_APPLICATION',
      entityId: created.id,
      details: `Submitted operator sender identity application '${cleanSenderId}' (${scopeType})`,
      timestamp: nowIso,
    });

    return { success: true, application: mapSenderApp(created) };
  },

  // ==========================================
  // PLATFORM OWNER ADMIN MONITOR (/admin)
  // ==========================================
  async getAdminSmsOverview(includeMaskedNote = true) {
    const [allCompanies, allSettings, allGateways, allMessages, allApplications, allGwConns] =
      await Promise.all([
        db.select({ id: companies.id, name: companies.name, code: companies.code, state: companies.state }).from(companies),
        db.select().from(smsCompanySettings),
        db.select().from(smsGateways).orderBy(desc(smsGateways.updatedAt)),
        db.select().from(smsMessages).orderBy(desc(smsMessages.createdAt)),
        db.select().from(smsSenderApplications).orderBy(desc(smsSenderApplications.updatedAt)),
        db.select().from(stoqwiseGatewayConnections).orderBy(desc(stoqwiseGatewayConnections.updatedAt)),
      ]);

    const companyMap = new Map(allCompanies.map((c) => [c.id, c]));
    const settingsMap = new Map(allSettings.map((s) => [s.companyId, s]));
    const gwConnMap = new Map(allGwConns.map((t) => [t.companyId, t]));

    let connectedPhonesCount = 0;
    let disconnectedPhonesCount = 0;
    let suspendedPhonesCount = 0;

    const gatewaySummaries = allGateways
      .filter((g) => g.status !== 'replaced')
      .map((g) => {
        const mapped = mapGateway(g);
        if (mapped.status === 'suspended') suspendedPhonesCount++;
        else if (mapped.effectiveOnline && mapped.status === 'connected') connectedPhonesCount++;
        else if (mapped.status !== 'pending_pairing') disconnectedPhonesCount++;

        const comp = companyMap.get(g.companyId);
        return {
          ...mapped,
          companyName: comp?.name || 'Unknown Company',
          companyCode: comp?.code || '',
        };
      });

    let gatewayConnectedCount = 0;
    let gatewayDisconnectedCount = 0;
    let gatewayErrorCount = 0;

    const stoqwiseConnectionList = allGwConns.map((gw) => {
      const comp = companyMap.get(gw.companyId);
      const devices = Array.isArray(gw.devicesSnapshot) ? gw.devicesSnapshot : [];
      const selectedDev =
        devices.find((d) => d.id === gw.selectedDeviceId) || devices.find((d) => d.status !== 'paused' && d.online) || devices[0];

      if (gw.connectionStatus === 'connected' && gw.apiKeyEncrypted) {
        if (selectedDev && selectedDev.status !== 'paused' && selectedDev.online) {
          connectedPhonesCount++;
        } else {
          disconnectedPhonesCount++;
        }
        gatewayConnectedCount++;
      } else if (gw.connectionStatus === 'error') {
        gatewayErrorCount++;
        disconnectedPhonesCount++;
      } else {
        gatewayDisconnectedCount++;
      }

      return {
        companyId: gw.companyId,
        companyName: comp?.name || 'Unknown Company',
        companyCode: comp?.code || '',
        connectionStatus: gw.connectionStatus,
        apiKeyMasked: gw.apiKeyMasked || null,
        selectedDeviceId: gw.selectedDeviceId || null,
        selectedDeviceName: gw.selectedDeviceName || null,
        selectedDeviceOnline: selectedDev ? selectedDev.status !== 'paused' && selectedDev.online : false,
        deviceCount: devices.length,
        lastSyncedAt: gw.lastSyncedAt || null,
        lastError: gw.lastError || null,
        connectedAt: gw.connectedAt || null,
        disconnectedAt: gw.disconnectedAt || null,
      };
    });

    let pendingQueueCount = 0;
    let sentCount = 0;
    let deliveredCount = 0;
    let failedCount = 0;

    const perCompanyStats = new Map<
      string,
      { total: number; pending: number; sent: number; delivered: number; failed: number; segments: number }
    >();

    for (const m of allMessages) {
      const bucket = perCompanyStats.get(m.companyId) || {
        total: 0,
        pending: 0,
        sent: 0,
        delivered: 0,
        failed: 0,
        segments: 0,
      };
      bucket.total++;
      if (m.status === 'queued' || m.status === 'submitted') {
        pendingQueueCount++;
        bucket.pending++;
      } else if (m.status === 'sent') {
        sentCount++;
        bucket.sent++;
        bucket.segments += m.estimatedSegments || 1;
      } else if (m.status === 'delivered') {
        deliveredCount++;
        bucket.delivered++;
        bucket.segments += m.estimatedSegments || 1;
      } else if (m.status === 'failed' || m.status === 'unknown') {
        failedCount++;
        bucket.failed++;
      }
      perCompanyStats.set(m.companyId, bucket);
    }

    const companyUsage = allCompanies.map((c) => {
      const s = settingsMap.get(c.id);
      const gw = gwConnMap.get(c.id);
      const gwDevices = Array.isArray(gw?.devicesSnapshot) ? gw!.devicesSnapshot : [];
      const gwOnline =
        gw?.connectionStatus === 'connected' &&
        gwDevices.some((d) => (!gw.selectedDeviceId || d.id === gw.selectedDeviceId) && d.status !== 'paused' && d.online);

      const compGateways = gatewaySummaries.filter((g) => g.companyId === c.id);
      const counts = perCompanyStats.get(c.id) || {
        total: 0,
        pending: 0,
        sent: 0,
        delivered: 0,
        failed: 0,
        segments: 0,
      };
      return {
        companyId: c.id,
        companyName: c.name,
        companyCode: c.code,
        state: c.state,
        smsEnabled: !!s?.smsEnabled,
        testSmsVerified: !!s?.testSmsVerifiedAt,
        stoqwiseGatewayStatus: gw?.connectionStatus || 'disconnected',
        stoqwiseDeviceName: gw?.selectedDeviceName || null,
        connectedPhones: compGateways.filter((g) => g.effectiveOnline && g.status === 'connected').length + (gwOnline ? 1 : 0),
        totalPairedPhones: compGateways.filter((g) => g.status !== 'pending_pairing').length + (gwDevices.length > 0 ? 1 : 0),
        ...counts,
      };
    });

    const recentErrors = allMessages
      .filter((m) => m.status === 'failed' || m.status === 'unknown' || m.status === 'skipped_invalid_phone')
      .slice(0, 50)
      .map((m) => {
        const comp = companyMap.get(m.companyId);
        const maskedPhone = maskPhoneForLog(m.recipientPhone);
        return {
          id: m.id,
          companyId: m.companyId,
          companyName: comp?.name || 'Unknown Company',
          companyCode: comp?.code || '',
          waybillNumber: m.waybillNumber,
          eventType: m.eventType,
          status: m.status,
          deliveryProvider: m.deliveryProvider,
          recipientPhoneMasked: maskedPhone,
          contentPrivacyNote: includeMaskedNote ? 'Customer message body hidden for privacy' : undefined,
          failureReason: m.failureReason || 'Unknown failure',
          gatewayDeviceName: m.gatewayDeviceName || undefined,
          attemptCount: m.attemptCount,
          updatedAt: m.updatedAt,
        };
      });

    const senderApplications = allApplications.map((a) => {
      const comp = companyMap.get(a.companyId);
      return {
        ...mapSenderApp(a),
        companyCode: comp?.code || '',
      };
    });

    return {
      summary: {
        connectedPhonesCount,
        disconnectedPhonesCount,
        suspendedPhonesCount,
        gatewayConnectedCount,
        gatewayDisconnectedCount,
        gatewayErrorCount,
        pendingQueueCount,
        sentCount,
        deliveredCount,
        failedCount,
        totalMessages: allMessages.length,
        activeSmsCompanies: companyUsage.filter((u) => u.smsEnabled).length,
      },
      gateways: gatewaySummaries,
      stoqwiseConnections: stoqwiseConnectionList,
      companyUsage,
      recentErrors,
      senderApplications,
    };
  },

  async adminSetGatewaySuspension(params: {
    gatewayId: string;
    suspend: boolean;
    reason?: string;
  }): Promise<{ success: boolean; gateway?: SmsGatewayDevice; error?: string }> {
    const nowIso = new Date().toISOString();
    const [existing] = await db
      .select()
      .from(smsGateways)
      .where(eq(smsGateways.id, params.gatewayId))
      .limit(1);
    if (!existing) return { success: false, error: 'Gateway record not found.' };

    const [updated] = await db
      .update(smsGateways)
      .set({
        status: params.suspend ? 'suspended' : 'disconnected',
        suspendedReason: params.suspend
          ? params.reason?.trim() || 'Suspended by STOQWISE platform administration.'
          : null,
        updatedAt: nowIso,
      })
      .where(eq(smsGateways.id, existing.id))
      .returning();

    return { success: true, gateway: mapGateway(updated) };
  },

  async adminUpdateSenderApplicationStatus(params: {
    applicationId: string;
    status: SmsSenderApprovalStatus;
    rejectionReason?: string;
    adminNotes?: string;
  }): Promise<{ success: boolean; application?: SmsSenderApplication; error?: string }> {
    const allowed: SmsSenderApprovalStatus[] = [
      'not_submitted',
      'awaiting_information',
      'submitted',
      'under_review',
      'approved',
      'rejected',
      'suspended',
    ];
    if (!allowed.includes(params.status)) {
      return { success: false, error: 'Invalid sender identity approval status.' };
    }
    if (params.status === 'rejected' && !params.rejectionReason?.trim()) {
      return { success: false, error: 'Provide a clear rejection reason when rejecting a sender application.' };
    }

    const nowIso = new Date().toISOString();
    const [updated] = await db
      .update(smsSenderApplications)
      .set({
        status: params.status,
        rejectionReason: params.status === 'rejected' ? params.rejectionReason?.trim() || null : null,
        adminNotes: params.adminNotes !== undefined ? params.adminNotes.trim() : undefined,
        reviewedAt: nowIso,
        updatedAt: nowIso,
      })
      .where(eq(smsSenderApplications.id, params.applicationId))
      .returning();

    if (!updated) return { success: false, error: 'Sender application not found.' };
    return { success: true, application: mapSenderApp(updated) };
  },
};
