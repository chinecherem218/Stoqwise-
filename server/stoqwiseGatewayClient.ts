import type { GwMessageRecord, StoqwiseGatewayDeviceSnapshot } from '../src/types.ts';
import { gatewayEngine } from './gatewayEngine.ts';
import {
  decryptGatewaySecret,
  encryptGatewaySecret,
  hmacSha256Hex,
  maskSecretValue,
  timingSafeEqualStrings,
  validateWebhookUrl,
} from './gatewaySecurity.ts';

export { decryptGatewaySecret, encryptGatewaySecret, maskSecretValue };

const INTERNAL_GATEWAY_URL = (process.env.STOQWISE_GATEWAY_INTERNAL_URL || '').trim().replace(/\/+$/, '');

function mapDeviceToSnapshot(d: {
  id: string;
  deviceName: string;
  manufacturer?: string;
  deviceModel?: string;
  status: string;
  isDefault: boolean;
  effectiveOnline: boolean;
  smsPermissionGranted: boolean;
  simSlots?: Array<any>;
  simAvailable?: boolean;
  batteryLevel?: number;
  appVersion?: string;
  lastHeartbeatAt?: string;
}): StoqwiseGatewayDeviceSnapshot {
  const model = [d.manufacturer, d.deviceModel].filter(Boolean).join(' ').trim() || undefined;
  const hasSim =
    typeof d.simAvailable === 'boolean'
      ? d.simAvailable
      : Array.isArray(d.simSlots) && d.simSlots.length > 0;
  return {
    id: d.id,
    name: d.deviceName,
    model,
    status: d.status,
    isDefault: d.isDefault,
    online: d.effectiveOnline,
    smsPermissionGranted: d.smsPermissionGranted,
    simAvailable: hasSim,
    batteryLevel: d.batteryLevel,
    appVersion: d.appVersion,
    lastHeartbeatAt: d.lastHeartbeatAt,
  };
}

export const stoqwiseGatewayClient = {
  async verifyAndFetchDevices(apiKey: string): Promise<{
    valid: boolean;
    status: number;
    error?: string;
    accountId?: string;
    accountEmail?: string;
    devices: StoqwiseGatewayDeviceSnapshot[];
  }> {
    const cleanKey = String(apiKey || '').trim();
    if (!cleanKey) {
      return { valid: false, status: 400, error: 'STOQWISE SMS Gateway API key is required.', devices: [] };
    }

    if (INTERNAL_GATEWAY_URL) {
      try {
        const res = await fetch(`${INTERNAL_GATEWAY_URL}/api/v1/devices`, {
          headers: { Authorization: `Bearer ${cleanKey}` },
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          return {
            valid: false,
            status: res.status,
            error: data?.error || 'Could not authenticate API key with STOQWISE SMS Gateway.',
            devices: [],
          };
        }
        const devices: StoqwiseGatewayDeviceSnapshot[] = Array.isArray(data?.devices)
          ? data.devices.map((d: any) => mapDeviceToSnapshot(d))
          : [];
        return { valid: true, status: 200, devices };
      } catch (err: any) {
        return {
          valid: false,
          status: 503,
          error: err?.message || 'Unable to reach STOQWISE SMS Gateway.',
          devices: [],
        };
      }
    }

    const auth = await gatewayEngine.authenticateApiKey(cleanKey);
    if (!auth) {
      return {
        valid: false,
        status: 401,
        error: 'Invalid or revoked STOQWISE SMS Gateway API key.',
        devices: [],
      };
    }

    const devices = await gatewayEngine.listDevices(auth.account.id);
    return {
      valid: true,
      status: 200,
      accountId: auth.account.id,
      accountEmail: auth.account.email,
      devices: devices.map(mapDeviceToSnapshot),
    };
  },

  async sendSms(params: {
    apiKey: string;
    deviceId?: string | null;
    recipient: string;
    message: string;
    idempotencyKey: string;
    externalReference: string;
  }): Promise<{
    ok: boolean;
    status: number;
    error?: string;
    providerMessageId?: string;
    messageRecord?: GwMessageRecord;
  }> {
    const cleanKey = String(params.apiKey || '').trim();
    if (!cleanKey) {
      return { ok: false, status: 401, error: 'STOQWISE SMS Gateway API key missing.' };
    }

    if (INTERNAL_GATEWAY_URL) {
      try {
        const res = await fetch(`${INTERNAL_GATEWAY_URL}/api/v1/messages`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${cleanKey}`,
            'Idempotency-Key': params.idempotencyKey,
          },
          body: JSON.stringify({
            recipient: params.recipient,
            message: params.message,
            deviceId: params.deviceId || undefined,
            sourceApp: 'stoqwise',
            externalReference: params.externalReference,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data?.message?.id) {
          return {
            ok: false,
            status: res.status,
            error: data?.error || 'Gateway API rejected SMS submission.',
          };
        }
        return {
          ok: true,
          status: res.status,
          providerMessageId: data.message.id,
          messageRecord: data.message,
        };
      } catch (err: any) {
        return { ok: false, status: 503, error: err?.message || 'Gateway request failed.' };
      }
    }

    const auth = await gatewayEngine.authenticateApiKey(cleanKey);
    if (!auth) {
      return { ok: false, status: 401, error: 'Invalid or revoked STOQWISE SMS Gateway API key.' };
    }

    const res = await gatewayEngine.enqueueMessage({
      accountId: auth.account.id,
      apiKey: auth.apiKey,
      recipient: params.recipient,
      message: params.message,
      deviceId: params.deviceId || undefined,
      idempotencyKey: params.idempotencyKey,
      sourceApp: 'stoqwise',
      externalReference: params.externalReference,
    });

    if (!res.success || !res.messageRecord) {
      return { ok: false, status: res.statusCode || 400, error: res.error || 'Unable to queue SMS.' };
    }

    return {
      ok: true,
      status: res.statusCode || 201,
      providerMessageId: res.messageRecord.id,
      messageRecord: res.messageRecord,
    };
  },

  async getMessageStatus(params: {
    apiKey: string;
    providerMessageId: string;
  }): Promise<{ ok: boolean; messageRecord?: GwMessageRecord; error?: string }> {
    const cleanKey = String(params.apiKey || '').trim();
    if (!cleanKey) return { ok: false, error: 'API key missing.' };

    if (INTERNAL_GATEWAY_URL) {
      try {
        const res = await fetch(
          `${INTERNAL_GATEWAY_URL}/api/v1/messages/${encodeURIComponent(params.providerMessageId)}`,
          { headers: { Authorization: `Bearer ${cleanKey}` } }
        );
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data?.message) {
          return { ok: false, error: data?.error || 'Message status unavailable.' };
        }
        return { ok: true, messageRecord: data.message };
      } catch (err: any) {
        return { ok: false, error: err?.message || 'Failed to check message status.' };
      }
    }

    const auth = await gatewayEngine.authenticateApiKey(cleanKey);
    if (!auth) return { ok: false, error: 'Invalid API key.' };

    const msg = await gatewayEngine.getMessageById(auth.account.id, params.providerMessageId);
    if (!msg) return { ok: false, error: 'Message not found.' };
    return { ok: true, messageRecord: msg };
  },

  async ensureWebhookRegistered(params: {
    apiKey: string;
    webhookUrl: string;
  }): Promise<{
    autoRegistered: boolean;
    webhookId?: string;
    signingSecret?: string;
    error?: string;
  }> {
    const check = validateWebhookUrl(params.webhookUrl);
    if (!check.valid || !check.normalizedUrl) {
      return {
        autoRegistered: false,
        error: check.error || 'Webhook URL is not publicly reachable from gateway webhooks.',
      };
    }

    const cleanKey = String(params.apiKey || '').trim();
    if (!cleanKey) return { autoRegistered: false, error: 'API key missing.' };

    if (INTERNAL_GATEWAY_URL) {
      try {
        const res = await fetch(`${INTERNAL_GATEWAY_URL}/api/v1/webhooks`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${cleanKey}`,
          },
          body: JSON.stringify({
            url: check.normalizedUrl,
            events: ['message.processing', 'message.sent', 'message.delivered', 'message.failed'],
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data?.webhook?.id && data?.signingSecret) {
          return {
            autoRegistered: true,
            webhookId: data.webhook.id,
            signingSecret: data.signingSecret,
          };
        }
        return { autoRegistered: false, error: data?.error || 'Could not register callback webhook.' };
      } catch (err: any) {
        return { autoRegistered: false, error: err?.message || 'Webhook registration failed.' };
      }
    }

    const auth = await gatewayEngine.authenticateApiKey(cleanKey);
    if (!auth) return { autoRegistered: false, error: 'Invalid API key.' };

    const registered = await gatewayEngine.registerWebhook({
      accountId: auth.account.id,
      url: check.normalizedUrl,
      events: ['message.processing', 'message.sent', 'message.delivered', 'message.failed'],
      actorLabel: `STOQWISE Parcel Integration (${auth.account.email})`,
    });

    if (!registered.success || !registered.webhook || !registered.signingSecret) {
      return { autoRegistered: false, error: registered.error || 'Could not register callback webhook.' };
    }

    return {
      autoRegistered: true,
      webhookId: registered.webhook.id,
      signingSecret: registered.signingSecret,
    };
  },

  verifyWebhookSignature(params: {
    secret: string;
    signatureHeader?: string;
    timestampHeader?: string;
    rawBody: string;
    maxSkewSeconds?: number;
  }): { valid: boolean; reason?: string } {
    const header = String(params.signatureHeader || '').trim();
    if (!header) {
      return { valid: false, reason: 'Missing X-Stoqwise-Signature header.' };
    }

    let timestampSec = Number(params.timestampHeader || 0);
    let sigHex = '';
    for (const part of header.split(',')) {
      const [k, v] = part.split('=').map((s) => s.trim());
      if (k === 't' && v) timestampSec = Number(v);
      if (k === 'v1' && v) sigHex = v;
    }

    if (!Number.isFinite(timestampSec) || timestampSec <= 0 || !sigHex) {
      return { valid: false, reason: 'Malformed webhook signature header.' };
    }

    const maxSkew = params.maxSkewSeconds ?? 300;
    const nowSec = Math.floor(Date.now() / 1000);
    if (Math.abs(nowSec - timestampSec) > maxSkew) {
      return { valid: false, reason: 'Webhook timestamp outside 300-second replay window.' };
    }

    const expected = hmacSha256Hex(params.secret, `${timestampSec}.${params.rawBody}`);
    if (!timingSafeEqualStrings(sigHex.toLowerCase(), expected.toLowerCase())) {
      return { valid: false, reason: 'Webhook HMAC signature mismatch.' };
    }

    return { valid: true };
  },
};
