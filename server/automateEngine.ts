import crypto from 'crypto';
import { db } from '../src/db/index.ts';
import {
  auditLogs,
  automateDevices,
  automateFlowTemplates,
  automateJobAttempts,
  automateJobs,
  branches,
  companies,
  smsCompanySettings,
  smsTemplates,
} from '../src/db/schema.ts';
import { and, desc, eq, inArray, lte, sql } from 'drizzle-orm';
import {
  AutomateDeliveryStatus,
  AutomateDeviceRecord,
  AutomateDeviceStatus,
  AutomatedMessageDashboardData,
  AutomateFlowTemplateMeta,
  AutomateJobAttemptRecord,
  AutomateJobStatus,
  AutomateSetupBundle,
  AutomateSmsJobRecord,
  Consignment,
  SmsCompanySettings,
  SmsEventType,
  SmsMessageEventType,
  SmsTemplateRecord,
} from '../src/types.ts';
import {
  DEFAULT_SMS_TEMPLATES,
  formatConsignmentPricesForSms,
  normalizeReceiverNameForSms,
  renderSmsTemplate,
  validateSmsTemplateVariables,
} from '../src/utils/smsTemplateUtils.ts';
import {
  formatCollectionArrivalMessage,
  isHeadquartersBranch,
  isPlaceholderAddress,
  resolveParcelCollectionAddress,
} from '../src/utils/collectionAddressUtils.ts';
import { validateAndNormalizeSmsPhone } from './smsEngine.ts';

const DEVICE_ONLINE_THRESHOLD_MS = 3 * 60 * 1000; // 3 minutes without poll/heartbeat => offline
const JOB_LEASE_DURATION_MS = 180 * 1000; // 3 minutes for Android Automate SIM send + report
const SMS_EVENTS: SmsEventType[] = ['arrival'];
const OLD_DEFAULT_ARRIVAL_TEMPLATE =
  'Hello {{customer_name}}, your parcel ({{waybill_number}}) has arrived at {{company_name}} - {{branch_name}} ({{branch_address}}). Transport: {{transportation_price}}, Storekeeping: {{storekeeping_price}}. Call {{branch_phone}} for collection.';

function hashDeviceToken(rawToken: string): string {
  const pepper = process.env.STOQWISE_AUTOMATE_SECRET || process.env.STOQWISE_GATEWAY_SECRET || 'stoqwise-automate-v1';
  return crypto.createHmac('sha256', pepper).update(String(rawToken || '')).digest('hex');
}

function generateDeviceToken(): string {
  return `stqauto_${crypto.randomBytes(24).toString('hex')}`;
}

function computeDeviceOnline(row: typeof automateDevices.$inferSelect): boolean {
  if (row.status !== 'connected') return false;
  const latestPing = row.lastPolledAt || row.lastAuthenticatedAt;
  if (!latestPing) return false;
  const ts = new Date(latestPing).getTime();
  if (isNaN(ts)) return false;
  return Date.now() - ts <= DEVICE_ONLINE_THRESHOLD_MS;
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

function mapDevice(row: typeof automateDevices.$inferSelect): AutomateDeviceRecord {
  return {
    id: row.id,
    companyId: row.companyId,
    branchId: row.branchId ?? undefined,
    deviceName: row.deviceName,
    deviceModel: row.deviceModel ?? undefined,
    androidVersion: row.androidVersion ?? undefined,
    simCarrier: row.simCarrier ?? undefined,
    simSlot: row.simSlot ?? undefined,
    tokenPrefix: row.tokenPrefix ?? undefined,
    status: row.status as AutomateDeviceStatus,
    effectiveOnline: computeDeviceOnline(row),
    permissionsConfirmed: row.permissionsConfirmed,
    batteryLevel: row.batteryLevel ?? undefined,
    networkType: row.networkType ?? undefined,
    lastPolledAt: row.lastPolledAt ?? undefined,
    lastAuthenticatedAt: row.lastAuthenticatedAt ?? undefined,
    lastSentAt: row.lastSentAt ?? undefined,
    lastError: row.lastError ?? undefined,
    disconnectedAt: row.disconnectedAt ?? undefined,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapJob(row: typeof automateJobs.$inferSelect): AutomateSmsJobRecord {
  return {
    id: row.id,
    companyId: row.companyId,
    branchId: row.branchId ?? undefined,
    branchName: row.branchName ?? undefined,
    deviceId: row.deviceId ?? undefined,
    deviceName: row.deviceName ?? undefined,
    consignmentId: row.consignmentId ?? undefined,
    waybillNumber: row.waybillNumber,
    eventType: row.eventType as SmsMessageEventType,
    idempotencyKey: row.idempotencyKey,
    recipientName: row.recipientName,
    recipientPhone: row.recipientPhone,
    message: row.message,
    status: row.status as AutomateJobStatus,
    deliveryConfirmed: row.deliveryConfirmed,
    deliveryStatus: row.deliveryStatus as AutomateDeliveryStatus,
    attemptCount: row.attemptCount,
    maxRetries: row.maxRetries,
    nextAttemptAt: row.nextAttemptAt ?? undefined,
    failureReason: row.failureReason ?? undefined,
    failureCode: row.failureCode ?? undefined,
    isTest: row.isTest,
    processingStartedAt: row.processingStartedAt ?? undefined,
    sentAt: row.sentAt ?? undefined,
    deliveredAt: row.deliveredAt ?? undefined,
    failedAt: row.failedAt ?? undefined,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapAttempt(row: typeof automateJobAttempts.$inferSelect): AutomateJobAttemptRecord {
  return {
    id: row.id,
    jobId: row.jobId,
    deviceId: row.deviceId ?? undefined,
    deviceName: row.deviceName ?? undefined,
    attemptNumber: row.attemptNumber,
    triggerSource: row.triggerSource,
    status: row.status,
    errorCode: row.errorCode ?? undefined,
    errorMessage: row.errorMessage ?? undefined,
    carrierReport: row.carrierReport ?? undefined,
    createdAt: row.createdAt,
    completedAt: row.completedAt ?? undefined,
  };
}

function resolveCleanAppBase(baseUrl?: string): string {
  const envUrl = (process.env.APP_URL || '').trim();
  const safeEnvUrl = envUrl && envUrl !== 'MY_APP_URL' ? envUrl : '';
  return (baseUrl || safeEnvUrl || '').trim().replace(/\/+$/, '');
}

function buildEndpoints(baseUrl?: string) {
  const cleanBase = resolveCleanAppBase(baseUrl);
  const prefix = cleanBase || '';
  return {
    baseUrl: cleanBase,
    authenticateUrl: `${prefix}/api/automate/device/authenticate`,
    pollUrl: `${prefix}/api/automate/jobs/next`,
    reportUrl: `${prefix}/api/automate/jobs/report`,
    workflowDownloadUrl: `${prefix}/api/automated-message/workflow-blueprint`,
    flowFileDownloadUrl: `${prefix}/api/automated-message/flow-file`,
  };
}

function buildSetupBundle(params: {
  companyId: string;
  companyName?: string;
  deviceId: string;
  deviceName: string;
  deviceToken: string;
  baseUrl?: string;
}): AutomateSetupBundle {
  const endpoints = buildEndpoints(params.baseUrl);
  return {
    schemaVersion: 'stoqwise-automate-setup/v1',
    companyId: params.companyId,
    companyName: (params.companyName || '').trim() || 'STOQWISE Company',
    deviceId: params.deviceId,
    deviceName: params.deviceName,
    baseUrl: endpoints.baseUrl,
    deviceToken: params.deviceToken,
    authenticateUrl: endpoints.authenticateUrl,
    pollUrl: endpoints.pollUrl,
    reportUrl: endpoints.reportUrl,
    pollIntervalSeconds: 15,
  };
}

function buildWorkflowBlueprintObject(params: {
  companyId: string;
  companyName?: string;
  baseUrl?: string;
  deviceId?: string;
  deviceName?: string;
  deviceToken?: string;
}) {
  const endpoints = buildEndpoints(params.baseUrl);
  const tokenValue = params.deviceToken || 'AUTO_READ_FROM_CLIPBOARD_SETUP_BUNDLE';
  return {
    schemaVersion: 'stoqwise-automate-blueprint/v1',
    name: `STOQWISE Automated Message Flow${params.companyName ? ` (${params.companyName})` : ''}`,
    description:
      'Connects LlamaLab Automate on any compatible Android phone (single or dual-SIM, Android 7.0+) to STOQWISE using the auto-copied clipboard setup bundle so parcel Branch Arrivals automatically send SIM SMS notifications and report results back.',
    companyId: params.companyId,
    deviceId: params.deviceId || null,
    deviceName: params.deviceName || 'Company Android Phone',
    pollIntervalSeconds: 15,
    requiredAndroidPermissions: [
      'SEND_SMS (Send SMS messages)',
      'READ_PHONE_STATE (Detect SIM carrier & slot on single/dual-SIM devices)',
      'IGNORE_BATTERY_OPTIMIZATION (Unrestricted background execution)',
    ],
    endpoints: {
      authenticate: {
        method: 'POST',
        url: endpoints.authenticateUrl,
        headers: {
          Authorization: `Bearer ${tokenValue}`,
          'Content-Type': 'application/json',
        },
        body: {
          deviceModel: '{deviceModel}',
          androidVersion: '{androidVersion}',
          simCarrier: '{carrierName}',
          simSlot: '{simSlot}',
          permissionsConfirmed: true,
          batteryLevel: '{batteryLevel}',
          networkType: '{networkType}',
        },
      },
      pollNextJob: {
        method: 'GET',
        url: endpoints.pollUrl,
        headers: {
          Authorization: `Bearer ${tokenValue}`,
        },
        responseFields: {
          hasJob: 'boolean (true when an SMS job is waiting)',
          jobId: 'string (unique STOQWISE SMS job ID)',
          leaseToken: 'string (lease token for safe duplicate prevention)',
          recipientPhone: 'string (E.164 receiver phone number)',
          message: 'string (rendered SMS body)',
          waybillNumber: 'string',
          retryAfterSeconds: 'number',
        },
      },
      reportResult: {
        method: 'POST',
        url: endpoints.reportUrl,
        headers: {
          Authorization: `Bearer ${tokenValue}`,
          'Content-Type': 'application/json',
        },
        bodyOnSent: {
          jobId: '{jobId}',
          leaseToken: '{leaseToken}',
          status: 'sent',
          deliveryConfirmed: false,
        },
        bodyOnDelivered: {
          jobId: '{jobId}',
          leaseToken: '{leaseToken}',
          status: 'delivered',
          deliveryConfirmed: true,
        },
        bodyOnFailed: {
          jobId: '{jobId}',
          leaseToken: '{leaseToken}',
          status: 'failed',
          failureReason: '{smsError}',
        },
      },
    },
    automateBlocks: [
      {
        step: 1,
        block: 'Flow beginning',
        notes: 'Start flow and enable "Run when Android starts" in Automate flow settings.',
      },
      {
        step: 2,
        block: 'Clipboard get -> Variable set: stoqwiseConfig = jsonDecode(clipText)',
        notes:
          'Reads the STOQWISE Setup Bundle copied automatically when Connect Automate was clicked. Keep existing saved stoqwiseConfig if clipboard no longer starts with {"schemaVersion":"stoqwise-automate-setup/v1".',
      },
      {
        step: 3,
        block: 'Device auto-detection (Phone/Battery/Network blocks)',
        notes:
          'Read battery level, network connection type, device model, Android version, and active SIM carrier/subscription dynamically without hardcoding phone model, OS, or SIM slot.',
      },
      {
        step: 4,
        block: 'HTTP request (Authenticate Device - Run on start)',
        method: 'POST',
        urlExpression: 'stoqwiseConfig["authenticateUrl"]',
        url: endpoints.authenticateUrl,
        headersExpression: '{"Authorization": "Bearer " ++ stoqwiseConfig["deviceToken"]}',
        contentType: 'application/json',
      },
      {
        step: 5,
        block: 'HTTP request (Poll Next SMS Job)',
        method: 'GET',
        urlExpression: 'stoqwiseConfig["pollUrl"]',
        url: endpoints.pollUrl,
        headersExpression: '{"Authorization": "Bearer " ++ stoqwiseConfig["deviceToken"]}',
        saveResponseTo: 'pollResponse',
      },
      {
        step: 6,
        block: 'Variable set: jobData = jsonDecode(pollResponse)',
        notes: 'Parse JSON response from STOQWISE into dictionary jobData.',
      },
      {
        step: 7,
        block: 'Expression true?: jobData["hasJob"] = 1',
        onFalse: 'Delay 15 seconds -> loop back to Step 5',
        onTrue: 'Proceed to Step 8 (SMS send)',
      },
      {
        step: 8,
        block: 'SMS send',
        phoneNumber: 'jobData["recipientPhone"]',
        message: 'jobData["message"]',
        simSelection: 'Default SMS SIM (or company SIM chosen during dual-SIM prompt)',
        proceed: 'When sent (or When delivered for handset delivery confirmation)',
        onSuccess: 'Set sendStatus = "sent" (or "delivered") -> Step 9',
        onFailure: 'Set sendStatus = "failed" -> Step 9',
      },
      {
        step: 9,
        block: 'HTTP request (Report Result with Offline Recovery Loop)',
        method: 'POST',
        urlExpression: 'stoqwiseConfig["reportUrl"]',
        url: endpoints.reportUrl,
        headersExpression: '{"Authorization": "Bearer " ++ stoqwiseConfig["deviceToken"]}',
        contentType: 'application/json',
        requestBodyExpression:
          'jsonEncode({"jobId": jobData["jobId"], "leaseToken": jobData["leaseToken"], "status": sendStatus, "deliveryConfirmed": deliveryConfirmed, "failureReason": failureReason})',
        offlineRecoveryNote:
          'If HTTP request fails (no internet), Delay 10s and retry Step 9 ONLY before returning to Step 5 so SMS is never resent.',
      },
    ],
  };
}

export const automateEngine = {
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
    } else if (
      settingsRow.triggerOnRegistration ||
      settingsRow.triggerOnDispatch ||
      settingsRow.triggerOnCollection ||
      !settingsRow.triggerOnArrival
    ) {
      const [normalizedSettings] = await db
        .update(smsCompanySettings)
        .set({
          triggerOnRegistration: false,
          triggerOnDispatch: false,
          triggerOnArrival: true,
          triggerOnCollection: false,
          updatedAt: now,
        })
        .where(eq(smsCompanySettings.companyId, companyId))
        .returning();
      if (normalizedSettings) {
        settingsRow = normalizedSettings;
      }
    }

    const existingTemplates = await db
      .select()
      .from(smsTemplates)
      .where(eq(smsTemplates.companyId, companyId));

    const existingArrival = existingTemplates.find((t) => t.eventType === 'arrival');
    if (existingArrival && existingArrival.templateBody.trim() === OLD_DEFAULT_ARRIVAL_TEMPLATE) {
      await db
        .update(smsTemplates)
        .set({
          templateBody: DEFAULT_SMS_TEMPLATES.arrival,
          updatedAt: now,
        })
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
      settings: mapSettings(settingsRow),
      templates: finalTemplates.map(mapTemplate),
    };
  },

  buildWorkflowBlueprint: buildWorkflowBlueprintObject,

  async recoverExpiredJobLeases(companyId?: string): Promise<number> {
    const nowIso = new Date().toISOString();
    const baseConditions = [
      eq(automateJobs.status, 'PROCESSING'),
      lte(automateJobs.leaseExpiresAt, nowIso),
    ];
    if (companyId) {
      baseConditions.push(eq(automateJobs.companyId, companyId));
    }

    const expiredRows = await db
      .select()
      .from(automateJobs)
      .where(and(...baseConditions));

    if (expiredRows.length === 0) return 0;

    let recovered = 0;
    for (const job of expiredRows) {
      await db.transaction(async (tx) => {
        await tx
          .update(automateJobAttempts)
          .set({
            status: 'TIMEOUT',
            errorCode: 'AUTOMATE_LEASE_TIMEOUT',
            errorMessage: 'Android Automate device did not report result before lease expired.',
            completedAt: nowIso,
          })
          .where(and(eq(automateJobAttempts.jobId, job.id), eq(automateJobAttempts.status, 'PROCESSING')));

        const canRetry = job.attemptCount < job.maxRetries;
        const nextAttemptAt = canRetry ? new Date(Date.now() + 30_000).toISOString() : null;

        await tx
          .update(automateJobs)
          .set({
            status: canRetry ? 'RETRYING' : 'FAILED',
            deliveryStatus: canRetry ? job.deliveryStatus : 'failed',
            leaseToken: null,
            leaseExpiresAt: null,
            nextAttemptAt,
            failureCode: canRetry ? 'LEASE_TIMEOUT' : 'MAX_RETRIES_TIMEOUT',
            failureReason: canRetry
              ? 'Device report timed out; waiting to be attempted again.'
              : 'Device did not confirm sending after maximum retry attempts.',
            failedAt: canRetry ? null : nowIso,
            updatedAt: nowIso,
          })
          .where(and(eq(automateJobs.id, job.id), eq(automateJobs.status, 'PROCESSING')));
      });
      recovered++;
    }

    return recovered;
  },

  async getDashboard(
    companyId: string,
    branchFilterId?: string,
    baseUrl?: string
  ): Promise<AutomatedMessageDashboardData> {
    await this.recoverExpiredJobLeases(companyId);
    const { settings, templates } = await this.ensureCompanyDefaults(companyId);

    const jobCondition =
      branchFilterId && branchFilterId !== 'all'
        ? and(eq(automateJobs.companyId, companyId), eq(automateJobs.branchId, branchFilterId))
        : eq(automateJobs.companyId, companyId);

    const [[companyRow], branchRows, deviceRows, jobRows, flowMeta] = await Promise.all([
      db.select().from(companies).where(eq(companies.id, companyId)).limit(1),
      db.select().from(branches).where(eq(branches.companyId, companyId)),
      db
        .select()
        .from(automateDevices)
        .where(eq(automateDevices.companyId, companyId))
        .orderBy(desc(automateDevices.updatedAt)),
      db.select().from(automateJobs).where(jobCondition),
      this.getFlowTemplateMeta(),
    ]);

    const hqAddressMissing = !companyRow || isPlaceholderAddress(companyRow.address);
    const branchesMissingAddress = branchRows
      .filter((b) => !isHeadquartersBranch(b) && isPlaceholderAddress(b.address))
      .map((b) => ({
        id: b.id,
        name: b.name,
        code: b.code,
        isHeadquarters: isHeadquartersBranch(b),
      }));

    const devices = deviceRows.map(mapDevice);
    const activeDevice =
      devices.find((d) => d.status === 'connected' && d.effectiveOnline) ||
      devices.find((d) => d.status === 'connected') ||
      devices.find((d) => d.status === 'pending_auth') ||
      null;

    let connectionStatus: AutomatedMessageDashboardData['connectionStatus'] = 'disconnected';
    if (activeDevice) {
      if (activeDevice.status === 'connected' && activeDevice.effectiveOnline) {
        connectionStatus = 'connected';
      } else if (activeDevice.status === 'connected') {
        connectionStatus = 'offline';
      } else if (activeDevice.status === 'pending_auth') {
        connectionStatus = 'pending_auth';
      }
    }

    let pendingCount = 0;
    let processingCount = 0;
    let sentCount = 0;
    let deliveredConfirmedCount = 0;
    let failedCount = 0;
    let retryingCount = 0;

    for (const j of jobRows) {
      if (j.status === 'PENDING') pendingCount++;
      else if (j.status === 'PROCESSING') processingCount++;
      else if (j.status === 'SENT') {
        sentCount++;
        if (j.deliveryConfirmed) deliveredConfirmedCount++;
      } else if (j.status === 'FAILED') failedCount++;
      else if (j.status === 'RETRYING') retryingCount++;
    }

    const setupCompleted =
      Boolean(activeDevice && activeDevice.status === 'connected') &&
      Boolean(settings.testSmsVerifiedAt || sentCount > 0);

    return {
      settings,
      devices,
      activeDevice,
      connectionStatus,
      setupCompleted,
      hqAddressMissing,
      branchesMissingAddress,
      flowFileAvailable: Boolean(flowMeta),
      flowFileMeta: flowMeta,
      templates,
      endpoints: buildEndpoints(baseUrl),
      stats: {
        totalJobs: jobRows.length,
        pendingCount,
        processingCount,
        sentCount,
        deliveredConfirmedCount,
        failedCount,
        retryingCount,
      },
    };
  },

  async getFlowTemplateMeta(): Promise<AutomateFlowTemplateMeta | null> {
    const [row] = await db
      .select({
        fileName: automateFlowTemplates.fileName,
        sizeBytes: automateFlowTemplates.sizeBytes,
        sha256: automateFlowTemplates.sha256,
        updatedAt: automateFlowTemplates.updatedAt,
        uploadedByName: automateFlowTemplates.uploadedByName,
      })
      .from(automateFlowTemplates)
      .where(eq(automateFlowTemplates.id, 'global_default'))
      .limit(1);

    if (!row) return null;
    return {
      fileName: row.fileName,
      sizeBytes: row.sizeBytes,
      sha256: row.sha256,
      updatedAt: row.updatedAt,
      uploadedByName: row.uploadedByName ?? undefined,
    };
  },

  async getFlowTemplateDownload(): Promise<{
    fileName: string;
    mimeType: string;
    buffer: Buffer;
  } | null> {
    const [row] = await db
      .select()
      .from(automateFlowTemplates)
      .where(eq(automateFlowTemplates.id, 'global_default'))
      .limit(1);

    if (!row) return null;
    return {
      fileName: row.fileName,
      mimeType: row.mimeType || 'application/octet-stream',
      buffer: Buffer.from(row.contentBase64, 'base64'),
    };
  },

  async saveFlowTemplate(params: {
    fileName: string;
    mimeType?: string;
    contentBase64: string;
    notes?: string;
    userId: string;
    userName: string;
  }): Promise<AutomateFlowTemplateMeta> {
    const cleanName = params.fileName.trim().replace(/[^a-zA-Z0-9._-]/g, '_') || 'stoqwise-sms-gateway.flo';
    if (!cleanName.toLowerCase().endsWith('.flo')) {
      const err = new Error('Please upload a valid LlamaLab Automate .flo flow file.');
      (err as any).statusCode = 400;
      throw err;
    }

    const stripped = params.contentBase64.replace(/^data:[^;]+;base64,/, '').trim();
    const buffer = Buffer.from(stripped, 'base64');
    if (buffer.length < 32 || buffer.length > 5 * 1024 * 1024) {
      const err = new Error('The .flo file must be between 32 bytes and 5 MB.');
      (err as any).statusCode = 400;
      throw err;
    }

    const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
    const now = new Date().toISOString();

    await db
      .insert(automateFlowTemplates)
      .values({
        id: 'global_default',
        fileName: cleanName,
        mimeType: params.mimeType || 'application/octet-stream',
        sizeBytes: buffer.length,
        sha256,
        contentBase64: buffer.toString('base64'),
        notes: params.notes?.trim() || null,
        uploadedByUserId: params.userId,
        uploadedByName: params.userName,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: automateFlowTemplates.id,
        set: {
          fileName: cleanName,
          mimeType: params.mimeType || 'application/octet-stream',
          sizeBytes: buffer.length,
          sha256,
          contentBase64: buffer.toString('base64'),
          notes: params.notes?.trim() || null,
          uploadedByUserId: params.userId,
          uploadedByName: params.userName,
          updatedAt: now,
        },
      });

    return {
      fileName: cleanName,
      sizeBytes: buffer.length,
      sha256,
      updatedAt: now,
      uploadedByName: params.userName,
    };
  },

  async updateSettings(
    companyId: string,
    userId: string,
    userName: string,
    updates: Partial<{
      smsEnabled: boolean;
      triggerOnRegistration: boolean;
      triggerOnDispatch: boolean;
      triggerOnArrival: boolean;
      triggerOnCollection: boolean;
      minIntervalSeconds: number;
      maxRetries: number;
    }>
  ): Promise<SmsCompanySettings> {
    await this.ensureCompanyDefaults(companyId);

    if (updates.smsEnabled === true) {
      const [companyRow] = await db
        .select({ address: companies.address })
        .from(companies)
        .where(eq(companies.id, companyId))
        .limit(1);
      if (!companyRow || isPlaceholderAddress(companyRow.address)) {
        const err = new Error(
          'Complete Headquarters Address in Company Profile (Administration -> Company Profile) before activating Automated Message.'
        );
        (err as any).statusCode = 400;
        throw err;
      }
    }

    const now = new Date().toISOString();
    const patch: Partial<typeof smsCompanySettings.$inferInsert> = {
      updatedByUserId: userId,
      updatedAt: now,
      triggerOnRegistration: false,
      triggerOnDispatch: false,
      triggerOnArrival: true,
      triggerOnCollection: false,
    };

    if (updates.smsEnabled !== undefined) patch.smsEnabled = !!updates.smsEnabled;
    if (updates.minIntervalSeconds !== undefined) {
      patch.minIntervalSeconds = Math.min(120, Math.max(2, Math.floor(Number(updates.minIntervalSeconds) || 5)));
    }
    if (updates.maxRetries !== undefined) {
      patch.maxRetries = Math.min(5, Math.max(0, Math.floor(Number(updates.maxRetries) || 3)));
    }

    const [updated] = await db
      .update(smsCompanySettings)
      .set(patch)
      .where(eq(smsCompanySettings.companyId, companyId))
      .returning();

    await db.insert(auditLogs).values({
      id: `aud_${Date.now()}_${Math.floor(Math.random() * 10000)}`,
      companyId,
      userId,
      userName,
      action: 'AUTOMATED_MESSAGE_SETTINGS_UPDATED',
      entityType: 'AUTOMATED_MESSAGE',
      entityId: companyId,
      details: `Updated Automated Message settings (enabled=${updated.smsEnabled}, trigger=arrival-only, maxRetries=${updated.maxRetries})`,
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
    if (params.eventType !== 'arrival') {
      return {
        success: false,
        error: 'Automatic SMS is strictly limited to Branch Arrival notifications.',
      };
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

    return { success: true, template: mapTemplate(updated) };
  },

  async createDeviceConnection(params: {
    companyId: string;
    branchId?: string;
    deviceName: string;
    userId: string;
    userName: string;
    baseUrl?: string;
  }): Promise<{
    device: AutomateDeviceRecord;
    deviceToken: string;
    endpoints: ReturnType<typeof buildEndpoints>;
    setupBundle: AutomateSetupBundle;
    setupBundleJson: string;
    blueprint: ReturnType<typeof buildWorkflowBlueprintObject>;
  }> {
    await this.ensureCompanyDefaults(params.companyId);
    const now = new Date().toISOString();
    const cleanName = params.deviceName.trim() || 'Company Android Phone';
    const rawToken = generateDeviceToken();
    const tokenHash = hashDeviceToken(rawToken);
    const tokenPrefix = `${rawToken.slice(0, 14)}...`;
    const id = `autodev_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;

    const [saved] = await db
      .insert(automateDevices)
      .values({
        id,
        companyId: params.companyId,
        branchId: params.branchId || null,
        deviceName: cleanName,
        tokenHash,
        tokenPrefix,
        status: 'pending_auth',
        permissionsConfirmed: false,
        createdByUserId: params.userId,
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    const [comp] = await db
      .select({ name: companies.name })
      .from(companies)
      .where(eq(companies.id, params.companyId))
      .limit(1);

    await db.insert(auditLogs).values({
      id: `aud_${Date.now()}_${Math.floor(Math.random() * 10000)}`,
      companyId: params.companyId,
      userId: params.userId,
      userName: params.userName,
      action: 'AUTOMATE_DEVICE_CREATED',
      entityType: 'AUTOMATE_DEVICE',
      entityId: saved.id,
      details: `Generated Automate device token (${tokenPrefix}) for '${cleanName}'`,
      timestamp: now,
    });

    const setupBundle = buildSetupBundle({
      companyId: params.companyId,
      companyName: comp?.name,
      deviceId: saved.id,
      deviceName: cleanName,
      deviceToken: rawToken,
      baseUrl: params.baseUrl,
    });

    return {
      device: mapDevice(saved),
      deviceToken: rawToken,
      endpoints: buildEndpoints(params.baseUrl),
      setupBundle,
      setupBundleJson: JSON.stringify(setupBundle),
      blueprint: this.buildWorkflowBlueprint({
        companyId: params.companyId,
        companyName: comp?.name,
        baseUrl: params.baseUrl,
        deviceId: saved.id,
        deviceName: cleanName,
        deviceToken: rawToken,
      }),
    };
  },

  async disconnectDevice(params: {
    companyId: string;
    deviceId: string;
    userId: string;
    userName: string;
  }): Promise<{ success: boolean; device?: AutomateDeviceRecord; error?: string }> {
    const now = new Date().toISOString();
    const [existing] = await db
      .select()
      .from(automateDevices)
      .where(and(eq(automateDevices.id, params.deviceId), eq(automateDevices.companyId, params.companyId)))
      .limit(1);

    if (!existing) {
      return { success: false, error: 'Automate device not found in your company.' };
    }

    const [updated] = await db
      .update(automateDevices)
      .set({
        status: 'disconnected',
        tokenHash: null,
        disconnectedAt: now,
        updatedAt: now,
      })
      .where(eq(automateDevices.id, existing.id))
      .returning();

    await db.insert(auditLogs).values({
      id: `aud_${Date.now()}_${Math.floor(Math.random() * 10000)}`,
      companyId: params.companyId,
      userId: params.userId,
      userName: params.userName,
      action: 'AUTOMATE_DEVICE_DISCONNECTED',
      entityType: 'AUTOMATE_DEVICE',
      entityId: updated.id,
      details: `Disconnected Automate Android device '${updated.deviceName}' and revoked bearer token.`,
      timestamp: now,
    });

    return { success: true, device: mapDevice(updated) };
  },

  async authenticateDeviceToken(rawToken: string): Promise<{
    device?: typeof automateDevices.$inferSelect;
    error?: string;
    statusCode?: number;
  }> {
    const clean = String(rawToken || '').trim();
    if (!clean) {
      return { error: 'Automate device bearer token is required.', statusCode: 401 };
    }

    const tokenHash = hashDeviceToken(clean);
    const [device] = await db
      .select()
      .from(automateDevices)
      .where(eq(automateDevices.tokenHash, tokenHash))
      .limit(1);

    if (!device) {
      return { error: 'Invalid or revoked Automate device token.', statusCode: 401 };
    }
    if (device.status === 'disconnected' || device.status === 'revoked') {
      return { error: 'This Automate device has been disconnected. Generate a new device token in STOQWISE.', statusCode: 403 };
    }

    return { device };
  },

  async authenticateDeviceFromAndroid(
    device: typeof automateDevices.$inferSelect,
    payload: {
      deviceName?: string;
      deviceModel?: string;
      androidVersion?: string;
      simCarrier?: string;
      simSlot?: string;
      permissionsConfirmed?: boolean;
      batteryLevel?: number;
      networkType?: string;
    }
  ): Promise<{
    device: AutomateDeviceRecord;
    companyName: string;
    pollIntervalSeconds: number;
  }> {
    const now = new Date().toISOString();
    const [updated] = await db
      .update(automateDevices)
      .set({
        deviceName: payload.deviceName?.trim() || device.deviceName,
        deviceModel: payload.deviceModel !== undefined ? String(payload.deviceModel).trim() || null : device.deviceModel,
        androidVersion: payload.androidVersion !== undefined ? String(payload.androidVersion).trim() || null : device.androidVersion,
        simCarrier: payload.simCarrier !== undefined ? String(payload.simCarrier).trim() || null : device.simCarrier,
        simSlot: payload.simSlot !== undefined ? String(payload.simSlot).trim() || null : device.simSlot,
        permissionsConfirmed:
          payload.permissionsConfirmed !== undefined ? Boolean(payload.permissionsConfirmed) : true,
        batteryLevel:
          payload.batteryLevel !== undefined && !isNaN(Number(payload.batteryLevel))
            ? Math.max(0, Math.min(100, Math.round(Number(payload.batteryLevel))))
            : device.batteryLevel,
        networkType: payload.networkType !== undefined ? String(payload.networkType).trim() || null : device.networkType,
        status: 'connected',
        lastAuthenticatedAt: now,
        lastPolledAt: now,
        lastError: null,
        disconnectedAt: null,
        updatedAt: now,
      })
      .where(eq(automateDevices.id, device.id))
      .returning();

    // Auto-enable Automated Message triggers once customer's device authenticates if still false?
    // Keep explicit toggle control, or auto-enable only when first device connects if desired.
    // Let's preserve user's toggle in settings, and ensure company defaults exist.
    await this.ensureCompanyDefaults(device.companyId);

    const [comp] = await db
      .select({ name: companies.name })
      .from(companies)
      .where(eq(companies.id, device.companyId))
      .limit(1);

    return {
      device: mapDevice(updated),
      companyName: comp?.name || 'STOQWISE Company',
      pollIntervalSeconds: 15,
    };
  },

  // ==========================================
  // PARCEL LIFECYCLE AUTOMATIC JOB CREATION
  // ==========================================
  async handleParcelLifecycleEvent(params: {
    companyId: string;
    consignment: Consignment;
    eventType: SmsEventType;
    idempotencyKey: string;
    overrideBranchId?: string;
    collectionQuantity?: number;
  }): Promise<{ queued: boolean; jobId?: string; status?: AutomateJobStatus; reason?: string }> {
    try {
      if (params.eventType !== 'arrival') {
        return {
          queued: false,
          reason: 'Automatic SMS is enabled for Branch Arrival only.',
        };
      }

      const { settings, templates } = await this.ensureCompanyDefaults(params.companyId);
      if (!settings.smsEnabled) {
        return { queued: false, reason: 'Automated Message is currently paused for this company.' };
      }

      if (!settings.triggerOnArrival) {
        return { queued: false, reason: "Trigger 'arrival' is disabled." };
      }

      const template = templates.find((t) => t.eventType === 'arrival');
      if (!template || !template.isActive) {
        return { queued: false, reason: "Template for 'arrival' is disabled." };
      }

      // Duplicate prevention via idempotency key
      const [existing] = await db
        .select({ id: automateJobs.id, status: automateJobs.status })
        .from(automateJobs)
        .where(eq(automateJobs.idempotencyKey, params.idempotencyKey))
        .limit(1);

      if (existing) {
        return {
          queued: false,
          jobId: existing.id,
          status: existing.status as AutomateJobStatus,
          reason: 'Duplicate event skipped',
        };
      }

      const [[companyRow], companyBranches] = await Promise.all([
        db.select().from(companies).where(eq(companies.id, params.companyId)).limit(1),
        db.select().from(branches).where(eq(branches.companyId, params.companyId)),
      ]);
      if (!companyRow || companyRow.isSuspended) {
        return { queued: false, reason: 'Company record unavailable or suspended.' };
      }

      const resolution = resolveParcelCollectionAddress({
        company: companyRow,
        branches: companyBranches,
        consignment: params.consignment,
        overrideBranchId: params.overrideBranchId,
      });

      const prices = formatConsignmentPricesForSms({
        waybillPaymentStatus: params.consignment.waybillPaymentStatus,
        waybillPrice: params.consignment.waybillPrice,
        storekeepingPaymentStatus: params.consignment.storekeepingPaymentStatus,
        storekeepingPrice: params.consignment.storekeepingPrice,
      });

      const branchPhone = resolution.branchPhone || 'Station Desk';
      const branchName = resolution.branchName;
      const cleanCustomerName = normalizeReceiverNameForSms(params.consignment.receiverName);

      const now = new Date().toISOString();
      const jobId = `smsjob_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;

      if (resolution.isMissing) {
        const missingMsgPreview = formatCollectionArrivalMessage({
          companyName: companyRow.name,
          waybillNumber: params.consignment.code,
          receiverName: cleanCustomerName,
          collectionAddress: '[Missing Collection Address]',
        });

        await db
          .insert(automateJobs)
          .values({
            id: jobId,
            companyId: params.companyId,
            branchId: resolution.branch?.id ?? (params.overrideBranchId || null),
            branchName,
            consignmentId: params.consignment.id,
            waybillNumber: params.consignment.code,
            eventType: 'arrival',
            idempotencyKey: params.idempotencyKey,
            recipientName: cleanCustomerName,
            recipientPhone: String(params.consignment.receiverPhone || '').trim(),
            message: missingMsgPreview,
            status: 'FAILED',
            deliveryConfirmed: false,
            deliveryStatus: 'failed',
            attemptCount: 0,
            maxRetries: 0,
            failureCode: resolution.targetType === 'headquarters' ? 'MISSING_HQ_ADDRESS' : 'MISSING_BRANCH_ADDRESS',
            failureReason: resolution.missingReason,
            isTest: false,
            failedAt: now,
            createdAt: now,
            updatedAt: now,
          })
          .onConflictDoNothing();

        return {
          queued: false,
          jobId,
          status: 'FAILED',
          reason: resolution.missingReason,
        };
      }

      const renderedMessage = renderSmsTemplate(template.templateBody, {
        customer_name: cleanCustomerName,
        company_name: companyRow.name,
        branch_name: branchName,
        waybill_number: params.consignment.code,
        parcel_description: params.consignment.description || `${params.consignment.parcelCount} parcel(s)`,
        destination: params.consignment.toCity || branchName,
        branch_address: resolution.address,
        branch_phone: branchPhone,
        transportation_price: prices.transportation_price,
        storekeeping_price: prices.storekeeping_price,
        total_amount: prices.total_amount,
      });

      const phoneCheck = validateAndNormalizeSmsPhone(params.consignment.receiverPhone);

      if (!phoneCheck.isValid) {
        await db
          .insert(automateJobs)
          .values({
            id: jobId,
            companyId: params.companyId,
            branchId: resolution.branch?.id ?? (params.overrideBranchId || null),
            branchName,
            consignmentId: params.consignment.id,
            waybillNumber: params.consignment.code,
            eventType: 'arrival',
            idempotencyKey: params.idempotencyKey,
            recipientName: cleanCustomerName,
            recipientPhone: String(params.consignment.receiverPhone || '').trim(),
            message: renderedMessage,
            status: 'FAILED',
            deliveryConfirmed: false,
            deliveryStatus: 'failed',
            attemptCount: 0,
            maxRetries: 0,
            failureCode: 'INVALID_PHONE',
            failureReason: phoneCheck.reason || 'Invalid or missing receiver phone number.',
            isTest: false,
            failedAt: now,
            createdAt: now,
            updatedAt: now,
          })
          .onConflictDoNothing();

        return {
          queued: false,
          jobId,
          status: 'FAILED',
          reason: phoneCheck.reason,
        };
      }

      await db
        .insert(automateJobs)
        .values({
          id: jobId,
          companyId: params.companyId,
          branchId: resolution.branch?.id ?? (params.overrideBranchId || null),
          branchName,
          consignmentId: params.consignment.id,
          waybillNumber: params.consignment.code,
          eventType: 'arrival',
          idempotencyKey: params.idempotencyKey,
          recipientName: cleanCustomerName,
          recipientPhone: phoneCheck.e164,
          message: renderedMessage,
          status: 'PENDING',
          deliveryConfirmed: false,
          deliveryStatus: 'not_confirmed',
          attemptCount: 0,
          maxRetries: settings.maxRetries,
          nextAttemptAt: now,
          isTest: false,
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoNothing();

      return { queued: true, jobId, status: 'PENDING' };
    } catch (err) {
      console.error('[STOQWISE Automate Engine] Failed to create SMS job:', err);
      return { queued: false, reason: 'SMS job creation skipped due to internal error.' };
    }
  },

  async queueTestJob(params: {
    companyId: string;
    branchId?: string;
    recipientPhone: string;
    recipientName?: string;
    eventType?: SmsEventType;
    userId: string;
    userName: string;
  }): Promise<{ success: boolean; job?: AutomateSmsJobRecord; error?: string }> {
    const phoneCheck = validateAndNormalizeSmsPhone(params.recipientPhone);
    if (!phoneCheck.isValid) {
      return { success: false, error: phoneCheck.reason || 'Invalid recipient phone number.' };
    }

    const { settings, templates } = await this.ensureCompanyDefaults(params.companyId);

    const activeDevices = await db
      .select()
      .from(automateDevices)
      .where(
        and(
          eq(automateDevices.companyId, params.companyId),
          inArray(automateDevices.status, ['connected', 'pending_auth'])
        )
      );

    if (activeDevices.length === 0) {
      return {
        success: false,
        error: 'Connect an Android device with Automate first before sending a test SMS.',
      };
    }

    const [[companyRow], companyBranches] = await Promise.all([
      db.select().from(companies).where(eq(companies.id, params.companyId)).limit(1),
      db.select().from(branches).where(eq(branches.companyId, params.companyId)),
    ]);
    if (!companyRow) return { success: false, error: 'Company account not found.' };

    const overrideBranchId =
      params.branchId && params.branchId !== 'all' ? params.branchId : undefined;
    const resolution = resolveParcelCollectionAddress({
      company: companyRow,
      branches: companyBranches,
      overrideBranchId,
    });

    if (resolution.isMissing) {
      return { success: false, error: resolution.missingReason };
    }

    const template = templates.find((t) => t.eventType === 'arrival')!;
    const cleanName = normalizeReceiverNameForSms(params.recipientName);
    const rendered = renderSmsTemplate(template.templateBody, {
      customer_name: cleanName,
      company_name: companyRow.name,
      branch_name: resolution.branchName,
      waybill_number: 'TEST-10001',
      parcel_description: 'Test Connection Verification',
      destination: companyRow.state || 'Lagos',
      branch_address: resolution.address,
      branch_phone: resolution.branchPhone || 'Station Desk',
      transportation_price: 'NGN 3,000',
      storekeeping_price: 'NGN 500',
      total_amount: 'NGN 3,500',
    });

    const now = new Date().toISOString();
    const jobId = `smsjob_test_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;

    const [saved] = await db
      .insert(automateJobs)
      .values({
        id: jobId,
        companyId: params.companyId,
        branchId: resolution.branch?.id ?? null,
        branchName: resolution.branchName,
        waybillNumber: 'TEST-10001',
        eventType: 'test',
        idempotencyKey: `test:${jobId}`,
        recipientName: cleanName,
        recipientPhone: phoneCheck.e164,
        message: rendered,
        status: 'PENDING',
        deliveryConfirmed: false,
        deliveryStatus: 'not_confirmed',
        attemptCount: 0,
        maxRetries: settings.maxRetries,
        nextAttemptAt: now,
        isTest: true,
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    await db.insert(auditLogs).values({
      id: `aud_${Date.now()}_${Math.floor(Math.random() * 10000)}`,
      companyId: params.companyId,
      userId: params.userId,
      userName: params.userName,
      action: 'AUTOMATE_TEST_SMS_QUEUED',
      entityType: 'AUTOMATE_JOB',
      entityId: saved.id,
      details: `Queued real Automate test SMS (${saved.id}) to ${phoneCheck.e164} as PENDING`,
      timestamp: now,
    });

    return { success: true, job: mapJob(saved) };
  },

  async pollNextJobForDevice(device: typeof automateDevices.$inferSelect): Promise<{
    hasJob: boolean;
    jobId: string;
    idempotencyKey: string;
    leaseToken: string;
    recipientPhone: string;
    recipientName: string;
    message: string;
    waybillNumber: string;
    eventType: string;
    attemptNumber: number;
    retryAfterSeconds: number;
  }> {
    const now = new Date();
    const nowIso = now.toISOString();

    await this.recoverExpiredJobLeases(device.companyId);
    const { settings } = await this.ensureCompanyDefaults(device.companyId);

    const [refreshedDevice] = await db
      .update(automateDevices)
      .set({
        status: 'connected',
        lastPolledAt: nowIso,
        lastAuthenticatedAt: device.lastAuthenticatedAt || nowIso,
        updatedAt: nowIso,
      })
      .where(eq(automateDevices.id, device.id))
      .returning();

    if (refreshedDevice.lastSentAt) {
      const elapsedSec = (now.getTime() - new Date(refreshedDevice.lastSentAt).getTime()) / 1000;
      if (elapsedSec < settings.minIntervalSeconds) {
        return {
          hasJob: false,
          jobId: '',
          idempotencyKey: '',
          leaseToken: '',
          recipientPhone: '',
          recipientName: '',
          message: '',
          waybillNumber: '',
          eventType: '',
          attemptNumber: 0,
          retryAfterSeconds: Math.max(2, Math.ceil(settings.minIntervalSeconds - elapsedSec)),
        };
      }
    }

    const claimed = await db.transaction(async (tx) => {
      const candidateRes = await tx.execute(sql`
        SELECT id
        FROM automate_jobs
        WHERE company_id = ${device.companyId}
          AND status IN ('PENDING', 'RETRYING')
          AND (next_attempt_at IS NULL OR next_attempt_at <= ${nowIso})
        ORDER BY is_test DESC, created_at ASC
        LIMIT 1
        FOR UPDATE SKIP LOCKED
      `);

      const candidateId = (candidateRes.rows?.[0] as any)?.id as string | undefined;
      if (!candidateId) return null;

      const [row] = await tx
        .select()
        .from(automateJobs)
        .where(eq(automateJobs.id, candidateId))
        .limit(1);
      if (!row) return null;

      const nextAttemptNumber = row.attemptCount + 1;
      const leaseToken = `lease_${crypto.randomBytes(12).toString('hex')}`;
      const leaseExpiresAt = new Date(now.getTime() + JOB_LEASE_DURATION_MS).toISOString();

      const [updatedJob] = await tx
        .update(automateJobs)
        .set({
          status: 'PROCESSING',
          deviceId: refreshedDevice.id,
          deviceName: refreshedDevice.deviceName,
          attemptCount: nextAttemptNumber,
          leaseToken,
          leaseExpiresAt,
          processingStartedAt: nowIso,
          failureReason: null,
          failureCode: null,
          updatedAt: nowIso,
        })
        .where(eq(automateJobs.id, row.id))
        .returning();

      await tx.insert(automateJobAttempts).values({
        id: `autoatt_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
        jobId: row.id,
        companyId: device.companyId,
        deviceId: refreshedDevice.id,
        deviceName: refreshedDevice.deviceName,
        attemptNumber: nextAttemptNumber,
        triggerSource: row.isTest ? 'test' : nextAttemptNumber > 1 ? 'auto_retry' : 'automatic',
        status: 'PROCESSING',
        createdAt: nowIso,
      });

      await tx
        .update(automateDevices)
        .set({ lastSentAt: nowIso, updatedAt: nowIso })
        .where(eq(automateDevices.id, refreshedDevice.id));

      return updatedJob;
    });

    if (!claimed) {
      return {
        hasJob: false,
        jobId: '',
        idempotencyKey: '',
        leaseToken: '',
        recipientPhone: '',
        recipientName: '',
        message: '',
        waybillNumber: '',
        eventType: '',
        attemptNumber: 0,
        retryAfterSeconds: 15,
      };
    }

    return {
      hasJob: true,
      jobId: claimed.id,
      idempotencyKey: claimed.idempotencyKey,
      leaseToken: claimed.leaseToken || '',
      recipientPhone: claimed.recipientPhone,
      recipientName: claimed.recipientName,
      message: claimed.message,
      waybillNumber: claimed.waybillNumber,
      eventType: claimed.eventType,
      attemptNumber: claimed.attemptCount,
      retryAfterSeconds: settings.minIntervalSeconds,
    };
  },

  async reportJobResult(params: {
    device: typeof automateDevices.$inferSelect;
    jobId: string;
    leaseToken?: string;
    status: string;
    deliveryConfirmed?: boolean;
    failureReason?: string;
    failureCode?: string;
    carrierReport?: string;
    permanentFailure?: boolean;
  }): Promise<{
    success: boolean;
    duplicateIgnored?: boolean;
    job?: AutomateSmsJobRecord;
    error?: string;
    statusCode?: number;
  }> {
    const rawStatus = String(params.status || '').trim().toLowerCase();
    if (!['sent', 'delivered', 'failed', 'retrying'].includes(rawStatus)) {
      return {
        success: false,
        statusCode: 400,
        error: "Status must be one of: 'sent', 'delivered', 'failed', or 'retrying'.",
      };
    }

    const [job] = await db
      .select()
      .from(automateJobs)
      .where(eq(automateJobs.id, params.jobId))
      .limit(1);

    if (!job) {
      return { success: false, statusCode: 404, error: 'SMS job not found.' };
    }
    if (job.companyId !== params.device.companyId) {
      return { success: false, statusCode: 403, error: 'Cross-company Automate job report rejected.' };
    }

    const nowIso = new Date().toISOString();

    // Duplicate prevention: if already SENT, never re-open or duplicate; allow upgrading delivery confirmation
    if (job.status === 'SENT') {
      const incomingDelivery = rawStatus === 'delivered' || Boolean(params.deliveryConfirmed);
      if (incomingDelivery && !job.deliveryConfirmed) {
        const [upgraded] = await db
          .update(automateJobs)
          .set({
            deliveryConfirmed: true,
            deliveryStatus: 'delivered_to_handset',
            deliveredAt: nowIso,
            updatedAt: nowIso,
          })
          .where(eq(automateJobs.id, job.id))
          .returning();

        await db.insert(automateJobAttempts).values({
          id: `autoatt_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
          jobId: job.id,
          companyId: job.companyId,
          deviceId: params.device.id,
          deviceName: params.device.deviceName,
          attemptNumber: Math.max(1, job.attemptCount),
          triggerSource: 'delivery_confirmation',
          status: 'DELIVERED',
          carrierReport: params.carrierReport || null,
          createdAt: nowIso,
          completedAt: nowIso,
        });

        return { success: true, duplicateIgnored: false, job: mapJob(upgraded) };
      }

      return { success: true, duplicateIgnored: true, job: mapJob(job) };
    }

    // Stale lease protection for failure reports when a newer attempt is already running
    if (
      (rawStatus === 'failed' || rawStatus === 'retrying') &&
      params.leaseToken &&
      job.leaseToken &&
      params.leaseToken !== job.leaseToken
    ) {
      return { success: true, duplicateIgnored: true, job: mapJob(job) };
    }

    const updated = await db.transaction(async (tx) => {
      let nextStatus: AutomateJobStatus = job.status as AutomateJobStatus;
      let nextDeliveryConfirmed = job.deliveryConfirmed;
      let nextDeliveryStatus: AutomateDeliveryStatus = job.deliveryStatus as AutomateDeliveryStatus;
      let nextAttemptAt: string | null = null;
      let failureReason: string | null = null;
      let failureCode: string | null = null;
      let sentAt = job.sentAt;
      let deliveredAt = job.deliveredAt;
      let failedAt = job.failedAt;

      if (rawStatus === 'sent' || rawStatus === 'delivered') {
        nextStatus = 'SENT';
        sentAt = sentAt || nowIso;
        nextDeliveryConfirmed = rawStatus === 'delivered' || Boolean(params.deliveryConfirmed);
        nextDeliveryStatus = nextDeliveryConfirmed ? 'delivered_to_handset' : 'submitted_to_network';
        if (nextDeliveryConfirmed) {
          deliveredAt = deliveredAt || nowIso;
        }
        failedAt = null;
      } else {
        const cleanReason =
          params.failureReason?.trim() ||
          params.failureCode?.trim() ||
          'SIM SMS sending failed on Android Automate device.';
        failureCode = params.failureCode?.trim() || 'AUTOMATE_SEND_FAILED';

        const shouldAutoRetry =
          !params.permanentFailure &&
          (rawStatus === 'retrying' || job.attemptCount < job.maxRetries);

        if (shouldAutoRetry) {
          nextStatus = 'RETRYING';
          nextDeliveryStatus = 'failed';
          nextAttemptAt = new Date(Date.now() + 30_000 * Math.max(1, job.attemptCount)).toISOString();
          failureReason = `${cleanReason} (Scheduled for automatic retry)`;
        } else {
          nextStatus = 'FAILED';
          nextDeliveryStatus = 'failed';
          failureReason = cleanReason;
          failedAt = nowIso;
        }
      }

      const [savedJob] = await tx
        .update(automateJobs)
        .set({
          status: nextStatus,
          deliveryConfirmed: nextDeliveryConfirmed,
          deliveryStatus: nextDeliveryStatus,
          leaseToken: null,
          leaseExpiresAt: null,
          nextAttemptAt,
          failureReason,
          failureCode,
          sentAt,
          deliveredAt,
          failedAt,
          updatedAt: nowIso,
        })
        .where(eq(automateJobs.id, job.id))
        .returning();

      const attemptOutcomeStatus =
        rawStatus === 'delivered'
          ? 'DELIVERED'
          : rawStatus === 'sent'
          ? 'SENT'
          : 'FAILED';

      const closed = await tx
        .update(automateJobAttempts)
        .set({
          status: attemptOutcomeStatus,
          errorCode: failureCode,
          errorMessage: failureReason,
          carrierReport: params.carrierReport || null,
          completedAt: nowIso,
        })
        .where(and(eq(automateJobAttempts.jobId, job.id), eq(automateJobAttempts.status, 'PROCESSING')))
        .returning();

      if (closed.length === 0) {
        await tx.insert(automateJobAttempts).values({
          id: `autoatt_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
          jobId: job.id,
          companyId: job.companyId,
          deviceId: params.device.id,
          deviceName: params.device.deviceName,
          attemptNumber: Math.max(1, job.attemptCount),
          triggerSource: job.isTest ? 'test' : 'reconnect_report',
          status: attemptOutcomeStatus,
          errorCode: failureCode,
          errorMessage: failureReason,
          carrierReport: params.carrierReport || null,
          createdAt: nowIso,
          completedAt: nowIso,
        });
      }

      if (job.isTest && nextStatus === 'SENT') {
        await tx
          .update(smsCompanySettings)
          .set({ testSmsVerifiedAt: nowIso, updatedAt: nowIso })
          .where(eq(smsCompanySettings.companyId, job.companyId));
      }

      await tx
        .update(automateDevices)
        .set({
          status: 'connected',
          lastPolledAt: nowIso,
          lastError: nextStatus === 'SENT' ? null : failureReason,
          ...(nextStatus === 'SENT' ? { lastSentAt: nowIso } : {}),
          updatedAt: nowIso,
        })
        .where(eq(automateDevices.id, params.device.id));

      return savedJob;
    });

    return { success: true, duplicateIgnored: false, job: mapJob(updated) };
  },

  async listJobs(params: {
    companyId: string;
    status?: string;
    eventType?: string;
    branchId?: string;
    search?: string;
    page?: number;
    pageSize?: number;
  }): Promise<{ jobs: AutomateSmsJobRecord[]; total: number; page: number; pageSize: number }> {
    await this.recoverExpiredJobLeases(params.companyId);

    const conditions = [eq(automateJobs.companyId, params.companyId)];
    if (params.branchId && params.branchId !== 'all') {
      conditions.push(eq(automateJobs.branchId, params.branchId));
    }
    if (params.eventType && params.eventType !== 'all') {
      conditions.push(eq(automateJobs.eventType, params.eventType));
    }
    if (params.status && params.status !== 'all') {
      conditions.push(eq(automateJobs.status, params.status.toUpperCase()));
    }

    const allRows = await db
      .select()
      .from(automateJobs)
      .where(and(...conditions))
      .orderBy(desc(automateJobs.createdAt));

    const q = (params.search || '').trim().toLowerCase();
    const filtered = q
      ? allRows.filter(
          (j) =>
            j.id.toLowerCase().includes(q) ||
            j.waybillNumber.toLowerCase().includes(q) ||
            j.recipientName.toLowerCase().includes(q) ||
            j.recipientPhone.toLowerCase().includes(q) ||
            j.message.toLowerCase().includes(q) ||
            (j.branchName || '').toLowerCase().includes(q)
        )
      : allRows;

    const pageSize = Math.min(100, Math.max(10, Number(params.pageSize) || 20));
    const page = Math.max(1, Number(params.page) || 1);
    const start = (page - 1) * pageSize;

    return {
      jobs: filtered.slice(start, start + pageSize).map(mapJob),
      total: filtered.length,
      page,
      pageSize,
    };
  },

  async getJobAttempts(companyId: string, jobId: string): Promise<AutomateJobAttemptRecord[]> {
    const rows = await db
      .select()
      .from(automateJobAttempts)
      .where(and(eq(automateJobAttempts.companyId, companyId), eq(automateJobAttempts.jobId, jobId)))
      .orderBy(desc(automateJobAttempts.createdAt));
    return rows.map(mapAttempt);
  },

  async retryFailedJobs(params: {
    companyId: string;
    jobIds?: string[];
    userId: string;
    userName: string;
  }): Promise<{ retriedCount: number; skippedCount: number }> {
    const nowIso = new Date().toISOString();
    const conditions = [
      eq(automateJobs.companyId, params.companyId),
      eq(automateJobs.status, 'FAILED'),
    ];
    if (params.jobIds && params.jobIds.length > 0) {
      conditions.push(inArray(automateJobs.id, params.jobIds));
    }

    const candidates = await db
      .select()
      .from(automateJobs)
      .where(and(...conditions));

    let retriedCount = 0;
    let skippedCount = 0;

    for (const job of candidates) {
      const phoneCheck = validateAndNormalizeSmsPhone(job.recipientPhone);
      if (!phoneCheck.isValid) {
        skippedCount++;
        continue;
      }

      let refreshedMessage = job.message;
      if (job.failureCode === 'MISSING_HQ_ADDRESS' || job.failureCode === 'MISSING_BRANCH_ADDRESS') {
        const [[companyRow], companyBranches, { templates }] = await Promise.all([
          db.select().from(companies).where(eq(companies.id, params.companyId)).limit(1),
          db.select().from(branches).where(eq(branches.companyId, params.companyId)),
          this.ensureCompanyDefaults(params.companyId),
        ]);
        const resolution = resolveParcelCollectionAddress({
          company: companyRow,
          branches: companyBranches,
          overrideBranchId: job.branchId || undefined,
        });
        if (resolution.isMissing) {
          skippedCount++;
          continue;
        }
        const arrivalTemplate = templates.find((t) => t.eventType === 'arrival')?.templateBody || DEFAULT_SMS_TEMPLATES.arrival;
        refreshedMessage = renderSmsTemplate(arrivalTemplate, {
          customer_name: job.recipientName,
          company_name: companyRow?.name || '',
          branch_name: resolution.branchName,
          waybill_number: job.waybillNumber,
          parcel_description: 'Parcel',
          destination: resolution.branchName,
          branch_address: resolution.address,
          branch_phone: resolution.branchPhone || 'Station Desk',
          transportation_price: 'Not set',
          storekeeping_price: 'Not set',
          total_amount: 'Not set',
        });
      }

      const [updated] = await db
        .update(automateJobs)
        .set({
          status: 'RETRYING',
          recipientPhone: phoneCheck.e164,
          message: refreshedMessage,
          leaseToken: null,
          leaseExpiresAt: null,
          nextAttemptAt: nowIso,
          maxRetries: Math.max(job.maxRetries, job.attemptCount + 1),
          failureReason: null,
          failureCode: null,
          failedAt: null,
          updatedAt: nowIso,
        })
        .where(and(eq(automateJobs.id, job.id), eq(automateJobs.status, 'FAILED')))
        .returning();

      if (updated) {
        retriedCount++;
      }
    }

    if (retriedCount > 0) {
      await db.insert(auditLogs).values({
        id: `aud_${Date.now()}_${Math.floor(Math.random() * 10000)}`,
        companyId: params.companyId,
        userId: params.userId,
        userName: params.userName,
        action: 'AUTOMATED_MESSAGE_RETRIED',
        entityType: 'AUTOMATE_JOB',
        entityId: params.jobIds?.[0] || params.companyId,
        details: `Queued ${retriedCount} failed Automate SMS job(s) as RETRYING`,
        timestamp: nowIso,
      });
    }

    return { retriedCount, skippedCount };
  },

  async getAdminOverview() {
    const [allCompanies, allSettings, allDevices, allJobs] = await Promise.all([
      db.select({ id: companies.id, name: companies.name, code: companies.code, state: companies.state }).from(companies),
      db.select().from(smsCompanySettings),
      db.select().from(automateDevices).orderBy(desc(automateDevices.updatedAt)),
      db.select().from(automateJobs).orderBy(desc(automateJobs.createdAt)),
    ]);

    const companyMap = new Map(allCompanies.map((c) => [c.id, c]));
    const settingsMap = new Map(allSettings.map((s) => [s.companyId, s]));

    let connectedPhonesCount = 0;
    let disconnectedPhonesCount = 0;
    const devicesList = allDevices.map((d) => {
      const mapped = mapDevice(d);
      if (mapped.status === 'connected' && mapped.effectiveOnline) connectedPhonesCount++;
      else disconnectedPhonesCount++;
      const comp = companyMap.get(d.companyId);
      return {
        ...mapped,
        companyName: comp?.name || 'Unknown Company',
        companyCode: comp?.code || '',
      };
    });

    let pendingQueueCount = 0;
    let sentCount = 0;
    let deliveredCount = 0;
    let failedCount = 0;

    for (const j of allJobs) {
      if (j.status === 'PENDING' || j.status === 'PROCESSING' || j.status === 'RETRYING') pendingQueueCount++;
      else if (j.status === 'SENT') {
        sentCount++;
        if (j.deliveryConfirmed) deliveredCount++;
      } else if (j.status === 'FAILED') failedCount++;
    }

    return {
      summary: {
        connectedPhonesCount,
        disconnectedPhonesCount,
        pendingQueueCount,
        sentCount,
        deliveredCount,
        failedCount,
        totalMessages: allJobs.length,
        activeSmsCompanies: allSettings.filter((s) => s.smsEnabled).length,
      },
      devices: devicesList,
      companyUsage: allCompanies.map((c) => {
        const s = settingsMap.get(c.id);
        const compDevs = devicesList.filter((d) => d.companyId === c.id);
        const compJobs = allJobs.filter((j) => j.companyId === c.id);
        return {
          companyId: c.id,
          companyName: c.name,
          companyCode: c.code,
          state: c.state,
          smsEnabled: !!s?.smsEnabled,
          testSmsVerified: !!s?.testSmsVerifiedAt,
          connectedPhones: compDevs.filter((d) => d.status === 'connected' && d.effectiveOnline).length,
          totalDevices: compDevs.length,
          total: compJobs.length,
          pending: compJobs.filter((j) => j.status === 'PENDING' || j.status === 'PROCESSING' || j.status === 'RETRYING').length,
          sent: compJobs.filter((j) => j.status === 'SENT').length,
          delivered: compJobs.filter((j) => j.status === 'SENT' && j.deliveryConfirmed).length,
          failed: compJobs.filter((j) => j.status === 'FAILED').length,
        };
      }),
    };
  },
};
