import express, { Express, NextFunction, Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import type { GwApiKeyRecord, GwDeviceRecord, GwUserAccount } from '../src/types.ts';
import { ensureSourceBundleZip, gatewayEngine } from './gatewayEngine.ts';
import { streamGithubReleaseApk } from './githubReleaseService.ts';
import { sha256Hex } from './gatewaySecurity.ts';

function extractBearer(req: Request): string {
  const authHeader = req.headers.authorization || '';
  return authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
}

async function requireGatewayPortalAuth(req: Request, res: Response, next: NextFunction) {
  const token = extractBearer(req);
  if (!token) {
    return res.status(401).json({ error: 'Firebase authentication token required.' });
  }
  const account = await gatewayEngine.authenticateFirebaseToken(token);
  if (!account) {
    return res.status(401).json({ error: 'Invalid or expired Firebase session.' });
  }
  if (account.status === 'suspended') {
    return res.status(403).json({ error: 'Your STOQWISE SMS Gateway account is currently suspended.' });
  }
  (req as any).gwAccount = account;
  next();
}

function requireVerifiedEmail(req: Request, res: Response, next: NextFunction) {
  const account = (req as any).gwAccount as GwUserAccount | undefined;
  if (!account?.emailVerified) {
    return res.status(403).json({
      error: 'Please verify your email address before generating API keys, pairing devices, or sending SMS.',
      emailVerificationRequired: true,
    });
  }
  next();
}

async function requireGatewayApiKey(req: Request, res: Response, next: NextFunction) {
  const rawKey = extractBearer(req) || String(req.headers['x-api-key'] || '').trim();
  if (!rawKey) {
    return res.status(401).json({ error: 'Bearer API key required.' });
  }
  const auth = await gatewayEngine.authenticateApiKey(rawKey);
  if (!auth) {
    return res.status(401).json({ error: 'Invalid or revoked STOQWISE SMS Gateway API key.' });
  }
  (req as any).gwAccount = auth.account;
  (req as any).gwApiKey = auth.apiKey;
  next();
}

async function requireGatewayDeviceBearer(req: Request, res: Response, next: NextFunction) {
  const token = extractBearer(req);
  if (!token) {
    return res.status(401).json({ error: 'Device bearer token required.' });
  }
  const auth = await gatewayEngine.authenticateDeviceToken(token);
  if (!auth) {
    return res.status(401).json({ error: 'Device token is invalid or device has been disconnected.' });
  }
  (req as any).gwDevice = auth.device;
  (req as any).gwAccount = auth.account;
  next();
}

function requireApiScope(scope: string) {
  return (req: Request, res: Response, next: NextFunction) => {
    const apiKey = (req as any).gwApiKey as GwApiKeyRecord | undefined;
    if (!apiKey) return next();
    if (apiKey.scopes.includes('*') || apiKey.scopes.includes(scope)) {
      return next();
    }
    return res.status(403).json({ error: `API key missing required scope '${scope}'.` });
  };
}

export function registerGatewayRoutes(
  app: Express,
  opts: {
    requirePlatformAdmin: (req: Request, res: Response, next: NextFunction) => any;
    getRequestBaseUrl: (req: Request) => string;
  }
) {
  // ==========================================
  // 1. PORTAL AUTHENTICATION (FIREBASE AUTH ONLY)
  // ==========================================

  app.post('/api/gateway/auth/sync', async (req: Request, res: Response) => {
    try {
      const idToken = extractBearer(req) || String(req.body?.idToken || '').trim();
      if (!idToken) {
        return res.status(401).json({ error: 'Firebase ID token is required.' });
      }
      const { account, created } = await gatewayEngine.syncFirebaseAccount({
        idToken,
        fullName: req.body?.fullName ? String(req.body.fullName) : undefined,
      });
      return res.json({ success: true, account, created });
    } catch (err: any) {
      return res.status(401).json({ error: err?.message || 'Unable to verify Firebase credentials.' });
    }
  });

  app.get('/api/gateway/auth/me', requireGatewayPortalAuth, async (req: Request, res: Response) => {
    const account = (req as any).gwAccount as GwUserAccount;
    return res.json({ success: true, account });
  });

  // ==========================================
  // 2. DASHBOARD, DEVICES, API KEYS, LOGS, WEBHOOKS
  // ==========================================

  app.get('/api/gateway/dashboard', requireGatewayPortalAuth, async (req: Request, res: Response) => {
    try {
      const account = (req as any).gwAccount as GwUserAccount;
      const summary = await gatewayEngine.getDashboardSummary(account.id);
      return res.json({ success: true, account, ...summary });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed to load gateway dashboard.' });
    }
  });

  app.get('/api/gateway/devices', requireGatewayPortalAuth, async (req: Request, res: Response) => {
    try {
      const account = (req as any).gwAccount as GwUserAccount;
      const devices = await gatewayEngine.listDevices(account.id);
      return res.json({ success: true, devices });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed to load paired devices.' });
    }
  });

  app.post(
    '/api/gateway/devices/pair-init',
    requireGatewayPortalAuth,
    requireVerifiedEmail,
    async (req: Request, res: Response) => {
      try {
        const account = (req as any).gwAccount as GwUserAccount;
        const session = await gatewayEngine.createPairingSession({
          accountId: account.id,
          deviceNameHint: req.body?.deviceName ? String(req.body.deviceName) : undefined,
          actorLabel: account.email,
        });
        const baseUrl = opts.getRequestBaseUrl(req);
        const qrPayload = JSON.stringify({
          serverUrl: baseUrl,
          pairingCode: session.pairingCode,
        });
        return res.status(201).json({
          success: true,
          ...session,
          serverUrl: baseUrl,
          qrPayload,
        });
      } catch (err: any) {
        return res.status(400).json({ error: err?.message || 'Unable to create pairing session.' });
      }
    }
  );

  app.patch(
    '/api/gateway/devices/:id',
    requireGatewayPortalAuth,
    requireVerifiedEmail,
    async (req: Request, res: Response) => {
      try {
        const account = (req as any).gwAccount as GwUserAccount;
        const updated = await gatewayEngine.updateDevice({
          accountId: account.id,
          deviceId: req.params.id,
          deviceName: req.body?.deviceName ? String(req.body.deviceName) : undefined,
          selectedSimSlot:
            req.body?.selectedSimSlot !== undefined ? Number(req.body.selectedSimSlot) : undefined,
          isDefault: req.body?.isDefault !== undefined ? Boolean(req.body.isDefault) : undefined,
          status:
            req.body?.status === 'paused' || req.body?.status === 'online'
              ? req.body.status
              : undefined,
          actorLabel: account.email,
        });
        if (!updated) {
          return res.status(404).json({ error: 'Device not found.' });
        }
        return res.json({ success: true, device: updated });
      } catch (err: any) {
        return res.status(400).json({ error: err?.message || 'Failed to update device.' });
      }
    }
  );

  app.post(
    '/api/gateway/devices/:id/disconnect',
    requireGatewayPortalAuth,
    requireVerifiedEmail,
    async (req: Request, res: Response) => {
      try {
        const account = (req as any).gwAccount as GwUserAccount;
        const result = await gatewayEngine.disconnectDevice({
          accountId: account.id,
          deviceId: req.params.id,
          actorType: 'user',
          actorLabel: account.email,
        });
        if (!result.success) {
          return res.status(404).json({ error: result.error });
        }
        return res.json({ success: true });
      } catch (err: any) {
        return res.status(500).json({ error: err?.message || 'Failed to disconnect device.' });
      }
    }
  );

  app.get('/api/gateway/api-keys', requireGatewayPortalAuth, async (req: Request, res: Response) => {
    try {
      const account = (req as any).gwAccount as GwUserAccount;
      const apiKeys = await gatewayEngine.listApiKeys(account.id);
      return res.json({ success: true, apiKeys });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed to load API keys.' });
    }
  });

  app.post(
    '/api/gateway/api-keys',
    requireGatewayPortalAuth,
    requireVerifiedEmail,
    async (req: Request, res: Response) => {
      try {
        const account = (req as any).gwAccount as GwUserAccount;
        const created = await gatewayEngine.createApiKey({
          accountId: account.id,
          name: String(req.body?.name || ''),
          scopes: Array.isArray(req.body?.scopes) ? req.body.scopes.map(String) : undefined,
          rateLimitPerMinute:
            req.body?.rateLimitPerMinute !== undefined ? Number(req.body.rateLimitPerMinute) : null,
          actorLabel: account.email,
        });
        return res.status(201).json({ success: true, ...created });
      } catch (err: any) {
        return res.status(400).json({ error: err?.message || 'Failed to create API key.' });
      }
    }
  );

  app.delete(
    '/api/gateway/api-keys/:id',
    requireGatewayPortalAuth,
    requireVerifiedEmail,
    async (req: Request, res: Response) => {
      try {
        const account = (req as any).gwAccount as GwUserAccount;
        const result = await gatewayEngine.revokeApiKey({
          accountId: account.id,
          keyId: req.params.id,
          actorLabel: account.email,
        });
        if (!result.success) {
          return res.status(404).json({ error: result.error });
        }
        return res.json({ success: true });
      } catch (err: any) {
        return res.status(500).json({ error: err?.message || 'Failed to revoke API key.' });
      }
    }
  );

  app.get('/api/gateway/messages', requireGatewayPortalAuth, async (req: Request, res: Response) => {
    try {
      const account = (req as any).gwAccount as GwUserAccount;
      const data = await gatewayEngine.listMessages({
        accountId: account.id,
        status: req.query.status ? String(req.query.status) : undefined,
        search: req.query.search ? String(req.query.search) : undefined,
        page: req.query.page ? Number(req.query.page) : 1,
        pageSize: req.query.pageSize ? Number(req.query.pageSize) : 20,
      });
      return res.json({ success: true, ...data });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed to list messages.' });
    }
  });

  app.get(
    '/api/gateway/messages/:id/attempts',
    requireGatewayPortalAuth,
    async (req: Request, res: Response) => {
      try {
        const account = (req as any).gwAccount as GwUserAccount;
        const attempts = await gatewayEngine.getMessageAttempts(account.id, req.params.id);
        return res.json({ success: true, attempts });
      } catch (err: any) {
        return res.status(500).json({ error: err?.message || 'Failed to load attempts.' });
      }
    }
  );

  app.post(
    '/api/gateway/messages/send',
    requireGatewayPortalAuth,
    requireVerifiedEmail,
    async (req: Request, res: Response) => {
      try {
        const account = (req as any).gwAccount as GwUserAccount;
        const resEnqueue = await gatewayEngine.enqueueMessage({
          accountId: account.id,
          recipient: String(req.body?.recipient || ''),
          message: String(req.body?.message || ''),
          deviceId: req.body?.deviceId ? String(req.body.deviceId) : undefined,
          idempotencyKey:
            (req.headers['idempotency-key'] as string | undefined) ||
            (req.body?.idempotencyKey ? String(req.body.idempotencyKey) : undefined),
          sourceApp: 'dashboard',
          externalReference: req.body?.externalReference ? String(req.body.externalReference) : undefined,
        });
        if (!resEnqueue.success) {
          return res.status(resEnqueue.statusCode || 400).json({ error: resEnqueue.error });
        }
        return res.status(resEnqueue.statusCode || 201).json({
          success: true,
          deduplicated: resEnqueue.deduplicated,
          message: resEnqueue.messageRecord,
        });
      } catch (err: any) {
        return res.status(500).json({ error: err?.message || 'Failed to queue SMS.' });
      }
    }
  );

  app.get('/api/gateway/usage', requireGatewayPortalAuth, async (req: Request, res: Response) => {
    try {
      const account = (req as any).gwAccount as GwUserAccount;
      const days = req.query.days ? Number(req.query.days) : 14;
      const usage = await gatewayEngine.getUsageStats(account.id, days);
      return res.json({ success: true, ...usage });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed to fetch usage stats.' });
    }
  });

  app.get('/api/gateway/webhooks', requireGatewayPortalAuth, async (req: Request, res: Response) => {
    try {
      const account = (req as any).gwAccount as GwUserAccount;
      const webhooks = await gatewayEngine.listWebhooks(account.id);
      return res.json({ success: true, webhooks });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed to list webhooks.' });
    }
  });

  app.post(
    '/api/gateway/webhooks',
    requireGatewayPortalAuth,
    requireVerifiedEmail,
    async (req: Request, res: Response) => {
      try {
        const account = (req as any).gwAccount as GwUserAccount;
        const result = await gatewayEngine.registerWebhook({
          accountId: account.id,
          url: String(req.body?.url || ''),
          events: Array.isArray(req.body?.events) ? req.body.events.map(String) : undefined,
          actorLabel: account.email,
        });
        if (!result.success) {
          return res.status(400).json({ error: result.error });
        }
        return res.status(201).json({
          success: true,
          webhook: result.webhook,
          signingSecret: result.signingSecret,
        });
      } catch (err: any) {
        return res.status(500).json({ error: err?.message || 'Failed to register webhook.' });
      }
    }
  );

  app.delete(
    '/api/gateway/webhooks/:id',
    requireGatewayPortalAuth,
    requireVerifiedEmail,
    async (req: Request, res: Response) => {
      try {
        const account = (req as any).gwAccount as GwUserAccount;
        const ok = await gatewayEngine.deleteWebhook(account.id, req.params.id, account.email);
        if (!ok) {
          return res.status(404).json({ error: 'Webhook not found.' });
        }
        return res.json({ success: true });
      } catch (err: any) {
        return res.status(500).json({ error: err?.message || 'Failed to delete webhook.' });
      }
    }
  );

  app.get(
    '/api/gateway/webhooks/:id/deliveries',
    requireGatewayPortalAuth,
    async (req: Request, res: Response) => {
      try {
        const account = (req as any).gwAccount as GwUserAccount;
        const deliveries = await gatewayEngine.listWebhookDeliveries(account.id, req.params.id);
        return res.json({ success: true, deliveries });
      } catch (err: any) {
        return res.status(500).json({ error: err?.message || 'Failed to load webhook deliveries.' });
      }
    }
  );

  app.get('/api/gateway/audit-logs', requireGatewayPortalAuth, async (req: Request, res: Response) => {
    try {
      const account = (req as any).gwAccount as GwUserAccount;
      const logs = await gatewayEngine.listAuditLogs(account.id);
      return res.json({ success: true, logs });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed to load audit logs.' });
    }
  });

  // ==========================================
  // 3. PUBLIC DEVELOPER REST API (/api/v1/*)
  // ==========================================

  app.post('/api/v1/messages', requireGatewayApiKey, requireApiScope('sms:send'), async (req: Request, res: Response) => {
    try {
      const account = (req as any).gwAccount as GwUserAccount;
      const apiKey = (req as any).gwApiKey as GwApiKeyRecord;
      const result = await gatewayEngine.enqueueMessage({
        accountId: account.id,
        apiKey,
        recipient: String(req.body?.recipient || ''),
        message: String(req.body?.message || ''),
        deviceId: req.body?.deviceId ? String(req.body.deviceId) : undefined,
        idempotencyKey:
          (req.headers['idempotency-key'] as string | undefined) ||
          (req.body?.idempotencyKey ? String(req.body.idempotencyKey) : undefined),
        sourceApp: req.body?.sourceApp ? String(req.body.sourceApp) as any : 'api',
        externalReference: req.body?.externalReference ? String(req.body.externalReference) : undefined,
      });

      if (!result.success) {
        return res.status(result.statusCode || 400).json({ error: result.error });
      }
      return res.status(result.statusCode || 201).json({
        success: true,
        deduplicated: result.deduplicated,
        message: result.messageRecord,
      });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed to submit SMS message.' });
    }
  });

  app.get('/api/v1/messages', requireGatewayApiKey, requireApiScope('sms:read'), async (req: Request, res: Response) => {
    try {
      const account = (req as any).gwAccount as GwUserAccount;
      const data = await gatewayEngine.listMessages({
        accountId: account.id,
        status: req.query.status ? String(req.query.status) : undefined,
        search: req.query.search ? String(req.query.search) : undefined,
        page: req.query.page ? Number(req.query.page) : 1,
        pageSize: req.query.pageSize ? Number(req.query.pageSize) : 20,
      });
      return res.json({ success: true, ...data });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed to list messages.' });
    }
  });

  app.get('/api/v1/messages/:id', requireGatewayApiKey, requireApiScope('sms:read'), async (req: Request, res: Response) => {
    try {
      const account = (req as any).gwAccount as GwUserAccount;
      const message = await gatewayEngine.getMessageById(account.id, req.params.id);
      if (!message) {
        return res.status(404).json({ error: 'Message not found.' });
      }
      const attempts = await gatewayEngine.getMessageAttempts(account.id, req.params.id);
      return res.json({ success: true, message, attempts });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed to retrieve message.' });
    }
  });

  app.get('/api/v1/devices', requireGatewayApiKey, requireApiScope('devices:read'), async (req: Request, res: Response) => {
    try {
      const account = (req as any).gwAccount as GwUserAccount;
      const devices = await gatewayEngine.listDevices(account.id);
      return res.json({ success: true, devices });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed to list devices.' });
    }
  });

  app.get('/api/v1/usage', requireGatewayApiKey, requireApiScope('usage:read'), async (req: Request, res: Response) => {
    try {
      const account = (req as any).gwAccount as GwUserAccount;
      const days = req.query.days ? Number(req.query.days) : 14;
      const usage = await gatewayEngine.getUsageStats(account.id, days);
      return res.json({ success: true, ...usage });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed to fetch usage stats.' });
    }
  });

  app.post('/api/v1/webhooks', requireGatewayApiKey, requireApiScope('webhooks:manage'), async (req: Request, res: Response) => {
    try {
      const account = (req as any).gwAccount as GwUserAccount;
      const result = await gatewayEngine.registerWebhook({
        accountId: account.id,
        url: String(req.body?.url || ''),
        events: Array.isArray(req.body?.events) ? req.body.events.map(String) : undefined,
        actorLabel: account.email,
      });
      if (!result.success) {
        return res.status(400).json({ error: result.error });
      }
      return res.status(201).json({
        success: true,
        webhook: result.webhook,
        signingSecret: result.signingSecret,
      });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed to create webhook.' });
    }
  });

  app.get('/api/v1/webhooks', requireGatewayApiKey, requireApiScope('webhooks:manage'), async (req: Request, res: Response) => {
    try {
      const account = (req as any).gwAccount as GwUserAccount;
      const webhooks = await gatewayEngine.listWebhooks(account.id);
      return res.json({ success: true, webhooks });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed to list webhooks.' });
    }
  });

  app.delete('/api/v1/webhooks/:id', requireGatewayApiKey, requireApiScope('webhooks:manage'), async (req: Request, res: Response) => {
    try {
      const account = (req as any).gwAccount as GwUserAccount;
      const ok = await gatewayEngine.deleteWebhook(account.id, req.params.id, account.email);
      if (!ok) {
        return res.status(404).json({ error: 'Webhook not found.' });
      }
      return res.json({ success: true });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed to delete webhook.' });
    }
  });

  // ==========================================
  // 4. ANDROID DEVICE POLLING & HEARTBEAT PROTOCOL
  // ==========================================

  app.post('/api/gateway/device/pair', async (req: Request, res: Response) => {
    try {
      const result = await gatewayEngine.completePairing({
        pairingCode: String(req.body?.pairingCode || ''),
        deviceName: req.body?.deviceName ? String(req.body.deviceName) : undefined,
        hardwareFingerprint: req.body?.hardwareFingerprint ? String(req.body.hardwareFingerprint) : undefined,
        deviceModel: req.body?.deviceModel ? String(req.body.deviceModel) : undefined,
        manufacturer: req.body?.manufacturer ? String(req.body.manufacturer) : undefined,
        androidVersion: req.body?.androidVersion ? String(req.body.androidVersion) : undefined,
        appVersion: req.body?.appVersion ? String(req.body.appVersion) : undefined,
        simSlots: Array.isArray(req.body?.simSlots) ? req.body.simSlots : undefined,
        selectedSimSlot: req.body?.selectedSimSlot !== undefined ? Number(req.body.selectedSimSlot) : undefined,
        smsPermissionGranted: !!req.body?.smsPermissionGranted,
        phonePermissionGranted: !!req.body?.phonePermissionGranted,
        batteryOptimizationIgnored: !!req.body?.batteryOptimizationIgnored,
        batteryLevel: req.body?.batteryLevel !== undefined ? Number(req.body.batteryLevel) : undefined,
        networkType: req.body?.networkType ? String(req.body.networkType) : undefined,
      });
      if (!result.success) {
        return res.status(result.statusCode || 400).json({ error: result.error });
      }
      return res.json(result);
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed to complete device pairing.' });
    }
  });

  app.post('/api/gateway/device/heartbeat', requireGatewayDeviceBearer, async (req: Request, res: Response) => {
    try {
      const device = (req as any).gwDevice as GwDeviceRecord;
      const updated = await gatewayEngine.recordDeviceHeartbeat(device, req.body || {});
      return res.json({ success: true, device: updated });
    } catch (err: any) {
      return res.status(400).json({ error: err?.message || 'Failed to record heartbeat.' });
    }
  });

  app.get('/api/gateway/device/poll', requireGatewayDeviceBearer, async (req: Request, res: Response) => {
    try {
      const device = (req as any).gwDevice as GwDeviceRecord;
      const poll = await gatewayEngine.pollNextJob(device);
      return res.json({ success: true, ...poll });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed to poll SMS jobs.' });
    }
  });

  app.post('/api/gateway/device/report', requireGatewayDeviceBearer, async (req: Request, res: Response) => {
    try {
      const device = (req as any).gwDevice as GwDeviceRecord;
      const { messageId, outcome, errorCode, errorMessage, carrierHandoffRaw, simSlotUsed, simCarrier, permanentFailure } = req.body || {};
      if (!messageId || !['sent', 'delivered', 'failed', 'unknown'].includes(String(outcome))) {
        return res.status(400).json({ error: 'Valid messageId and outcome (sent | delivered | failed | unknown) are required.' });
      }
      const result = await gatewayEngine.reportJobResult({
        device,
        messageId: String(messageId),
        outcome,
        errorCode: errorCode ? String(errorCode) : undefined,
        errorMessage: errorMessage ? String(errorMessage) : undefined,
        carrierHandoffRaw: carrierHandoffRaw ? String(carrierHandoffRaw) : undefined,
        simSlotUsed: simSlotUsed ? String(simSlotUsed) : undefined,
        simCarrier: simCarrier ? String(simCarrier) : undefined,
        permanentFailure: !!permanentFailure,
      });
      if (!result.success) {
        return res.status(result.statusCode || 400).json({ error: result.error });
      }
      return res.json({ success: true, message: result.messageRecord });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed to report SMS outcome.' });
    }
  });

  app.post('/api/gateway/device/disconnect', requireGatewayDeviceBearer, async (req: Request, res: Response) => {
    try {
      const device = (req as any).gwDevice as GwDeviceRecord;
      await gatewayEngine.disconnectDevice({
        accountId: device.accountId,
        deviceId: device.id,
        actorType: 'device',
        actorLabel: device.deviceName,
      });
      return res.json({ success: true });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed to disconnect device.' });
    }
  });

  // ==========================================
  // 5. DOWNLOAD AVAILABILITY & APK SERVING
  // ==========================================

  const streamVerifiedApk = async (packageId: string, downloadFilename: string, res: Response) => {
    try {
      const releaseStatus = await gatewayEngine.getPackageReleaseStatus(packageId);
      if (releaseStatus.buildSource === 'github_releases') {
        const streamed = await streamGithubReleaseApk(packageId, downloadFilename, res);
        if (streamed) return;
      }

      const active = await gatewayEngine.getActiveApkFile(packageId);
      if (active) {
        const stat = fs.statSync(active.filePath);
        res.setHeader('Content-Type', 'application/vnd.android.package-archive');
        res.setHeader('Content-Disposition', `attachment; filename="${downloadFilename}"`);
        res.setHeader('Content-Length', String(stat.size));
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Cache-Control', 'no-cache');
        return fs.createReadStream(active.filePath).pipe(res);
      }

      const fallbackStreamed = await streamGithubReleaseApk(packageId, downloadFilename, res);
      if (fallbackStreamed) return;

      return res.status(404).json({
        error: `No verified signed Android APK release is currently available for ${packageId}.`,
      });
    } catch (err: any) {
      if (res.headersSent) return;
      return res.status(500).json({ error: err?.message || 'Unable to stream APK binary.' });
    }
  };

  app.get('/api/downloads/status', async (req: Request, res: Response) => {
    try {
      const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
      const apps = await gatewayEngine.getAllAppDownloadStatuses(forceRefresh);
      return res.json({ success: true, apps });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed to check Android app availability.' });
    }
  });

  app.get('/downloads/stoqwise.apk', async (_req: Request, res: Response) => {
    const localCandidates = [
      path.resolve(process.cwd(), 'public', 'Stoqwise.apk'),
      path.resolve(process.cwd(), 'public', 'stoqwise.apk'),
      path.resolve(process.cwd(), 'dist', 'Stoqwise.apk'),
      path.resolve(process.cwd(), 'dist', 'stoqwise.apk'),
    ];
    const localApk = localCandidates.find((p) => fs.existsSync(p));
    if (localApk) {
      const stat = fs.statSync(localApk);
      res.setHeader('Content-Type', 'application/vnd.android.package-archive');
      res.setHeader('Content-Disposition', 'attachment; filename="Stoqwise.apk"');
      res.setHeader('Content-Length', String(stat.size));
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'no-cache');
      return fs.createReadStream(localApk).pipe(res);
    }
    return streamVerifiedApk('com.stoqwise.app', 'Stoqwise.apk', res);
  });

  app.get('/downloads/stoqwise-sms-gateway.apk', async (_req: Request, res: Response) => {
    return streamVerifiedApk('com.stoqwise.smsgateway', 'stoqwise-sms-gateway.apk', res);
  });

  app.get('/api/gateway/downloads/status', async (req: Request, res: Response) => {
    try {
      const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
      const status = await gatewayEngine.getDownloadStatus(forceRefresh);
      return res.json({ success: true, ...status });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed to check download status.' });
    }
  });

  app.get('/api/gateway/downloads/stoqwise-sms-gateway.apk', async (_req: Request, res: Response) => {
    return streamVerifiedApk('com.stoqwise.smsgateway', 'stoqwise-sms-gateway.apk', res);
  });

  app.get('/api/gateway/downloads/android-source.zip', async (_req: Request, res: Response) => {
    try {
      const bundle = await ensureSourceBundleZip();
      if (!bundle.exists) {
        return res.status(404).json({ error: 'Android Studio source archive is not available.' });
      }
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', 'attachment; filename="stoqwise-android-gateway-source.zip"');
      res.setHeader('Content-Length', String(bundle.sizeBytes));
      res.setHeader('X-Content-Type-Options', 'nosniff');
      return fs.createReadStream(bundle.filePath).pipe(res);
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed to download Android Studio source bundle.' });
    }
  });

  app.post(
    '/api/gateway/releases/publish',
    express.raw({ type: 'application/vnd.android.package-archive', limit: '90mb' }),
    async (req: Request, res: Response) => {
      try {
        const publishSecret = extractBearer(req) || String(req.headers['x-release-publish-secret'] || '').trim();
        let apkBuffer: Buffer;
        let versionName: string;
        let versionCode: number;
        let packageId: string | undefined;
        let signingCertSha256: string;
        let apkSha256Expected: string;
        let releaseNotes: string | undefined;
        let buildSource: string | undefined;

        if (Buffer.isBuffer(req.body)) {
          apkBuffer = req.body;
          versionName = String(req.headers['x-version-name'] || req.query.versionName || '');
          versionCode = Number(req.headers['x-version-code'] || req.query.versionCode || 0);
          packageId = String(req.headers['x-package-id'] || req.query.packageId || 'com.stoqwise.smsgateway');
          signingCertSha256 = String(req.headers['x-signing-cert-sha256'] || req.query.signingCertSha256 || '');
          apkSha256Expected = String(req.headers['x-apk-sha256'] || req.query.apkSha256 || '') || sha256Hex(apkBuffer);
          releaseNotes = req.headers['x-release-notes'] ? String(req.headers['x-release-notes']) : undefined;
          buildSource = String(req.headers['x-build-source'] || 'local_release_build');
        } else {
          const b64 = String(req.body?.apkBase64 || '').trim();
          if (!b64) {
            return res.status(400).json({ error: 'APK binary stream or apkBase64 payload is required.' });
          }
          apkBuffer = Buffer.from(b64, 'base64');
          versionName = String(req.body?.versionName || '');
          versionCode = Number(req.body?.versionCode || 0);
          packageId = req.body?.packageId ? String(req.body.packageId) : 'com.stoqwise.smsgateway';
          signingCertSha256 = String(req.body?.signingCertSha256 || '');
          apkSha256Expected = String(req.body?.apkSha256 || '');
          releaseNotes = req.body?.releaseNotes ? String(req.body.releaseNotes) : undefined;
          buildSource = req.body?.buildSource ? String(req.body.buildSource) : 'local_release_build';
        }

        const result = await gatewayEngine.publishApkRelease({
          publishSecret,
          versionName,
          versionCode,
          packageId,
          signingCertSha256,
          apkSha256Expected,
          releaseNotes,
          buildSource,
          apkBuffer,
        });
        if (!result.success) {
          return res.status(result.statusCode || 400).json({ error: result.error });
        }
        return res.status(201).json(result);
      } catch (err: any) {
        return res.status(500).json({ error: err?.message || 'Failed to publish APK release.' });
      }
    }
  );

  // ==========================================
  // 6. GATEWAY SUPER ADMIN ROUTES
  // ==========================================

  app.get('/api/gateway/admin/overview', opts.requirePlatformAdmin, async (_req: Request, res: Response) => {
    try {
      const overview = await gatewayEngine.adminGetOverview();
      return res.json({ success: true, ...overview });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed to load Gateway Admin console.' });
    }
  });

  app.put('/api/gateway/admin/accounts/:id', opts.requirePlatformAdmin, async (req: Request, res: Response) => {
    try {
      const updated = await gatewayEngine.adminUpdateAccount({
        accountId: req.params.id,
        status: req.body?.status,
        rateLimitPerMinute:
          req.body?.rateLimitPerMinute !== undefined ? Number(req.body.rateLimitPerMinute) : undefined,
        dailySmsLimit:
          req.body?.dailySmsLimit !== undefined ? Number(req.body.dailySmsLimit) : undefined,
        maxDevices:
          req.body?.maxDevices !== undefined ? Number(req.body.maxDevices) : undefined,
      });
      if (!updated) {
        return res.status(404).json({ error: 'Gateway account not found.' });
      }
      return res.json({ success: true, account: updated });
    } catch (err: any) {
      return res.status(400).json({ error: err?.message || 'Failed to update gateway account.' });
    }
  });
}
