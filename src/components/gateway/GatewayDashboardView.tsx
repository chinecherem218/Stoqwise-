import React, { useCallback, useEffect, useState } from 'react';
import QRCode from 'qrcode';
import {
  Activity,
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  KeyRound,
  MessageSquare,
  Plus,
  QrCode,
  RefreshCw,
  Send,
  Smartphone,
  Trash2,
  Webhook,
  X,
} from 'lucide-react';
import type {
  GwApiKeyRecord,
  GwAuditLogRecord,
  GwDeviceRecord,
  GwMessageAttemptRecord,
  GwMessageRecord,
  GwUsageDayPoint,
  GwUserAccount,
  GwWebhookDeliveryRecord,
  GwWebhookRecord,
} from '../../types';

type DashboardTab = 'overview' | 'devices' | 'messages' | 'api_keys' | 'webhooks' | 'audit';

interface GatewayDashboardViewProps {
  account: GwUserAccount;
  getIdToken: (forceRefresh?: boolean) => Promise<string>;
  onRefreshAccount: () => Promise<void>;
  onResendVerification: () => Promise<void>;
}

const INPUT_CLASS =
  'w-full px-3.5 py-2.5 min-h-[42px] bg-slate-50 border border-slate-200 rounded-lg text-sm text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-[#0D9488] focus:outline-none focus:ring-2 focus:ring-[#0D9488]/20';

const STATUS_LABELS: Record<string, { label: string; cls: string }> = {
  queued: { label: 'Pending (Queued)', cls: 'text-amber-700' },
  processing: { label: 'Processing on Phone', cls: 'text-[#2563EB]' },
  sent: { label: 'Sent (Carrier Handoff)', cls: 'text-[#0D9488]' },
  delivered: { label: 'Delivered (Confirmed)', cls: 'text-emerald-700' },
  failed: { label: 'Failed', cls: 'text-rose-700' },
  unknown: { label: 'Unknown', cls: 'text-slate-600' },
};

export const GatewayDashboardView: React.FC<GatewayDashboardViewProps> = ({
  account,
  getIdToken,
  onRefreshAccount,
  onResendVerification,
}) => {
  const [tab, setTab] = useState<DashboardTab>('overview');
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [kpis, setKpis] = useState({
    totalSms: 0,
    pendingSms: 0,
    sentSms: 0,
    deliveredSms: 0,
    failedSms: 0,
    connectedDevices: 0,
    totalDevices: 0,
    activeApiKeys: 0,
    activeWebhooks: 0,
  });
  const [usage7Days, setUsage7Days] = useState<GwUsageDayPoint[]>([]);
  const [devices, setDevices] = useState<GwDeviceRecord[]>([]);
  const [messages, setMessages] = useState<GwMessageRecord[]>([]);
  const [msgTotal, setMsgTotal] = useState(0);
  const [msgStatusFilter, setMsgStatusFilter] = useState('all');
  const [msgSearch, setMsgSearch] = useState('');
  const [msgPage, setMsgPage] = useState(1);

  const [apiKeys, setApiKeys] = useState<GwApiKeyRecord[]>([]);
  const [webhooks, setWebhooks] = useState<GwWebhookRecord[]>([]);
  const [auditLogs, setAuditLogs] = useState<GwAuditLogRecord[]>([]);

  // Pairing Modal
  const [showPairModal, setShowPairModal] = useState(false);
  const [pairNameInput, setPairNameInput] = useState('Dispatch Desk Phone');
  const [pairLoading, setPairLoading] = useState(false);
  const [pairingSession, setPairingSession] = useState<{
    pairingCode: string;
    expiresAt: string;
    serverUrl: string;
    qrDataUrl: string;
    deviceNameHint: string;
  } | null>(null);

  // Send SMS Form
  const [sendRecipient, setSendRecipient] = useState('');
  const [sendMessage, setSendMessage] = useState('');
  const [sendDeviceId, setSendDeviceId] = useState('');
  const [sendBusy, setSendBusy] = useState(false);

  // Create API Key
  const [newKeyName, setNewKeyName] = useState('');
  const [newKeyBusy, setNewKeyBusy] = useState(false);
  const [revealedKey, setRevealedKey] = useState<string | null>(null);

  // Create Webhook
  const [newWebhookUrl, setNewWebhookUrl] = useState('');
  const [newWebhookBusy, setNewWebhookBusy] = useState(false);
  const [revealedWebhookSecret, setRevealedWebhookSecret] = useState<string | null>(null);
  const [deliveriesTarget, setDeliveriesTarget] = useState<GwWebhookRecord | null>(null);
  const [deliveries, setDeliveries] = useState<GwWebhookDeliveryRecord[]>([]);

  // Attempts Modal
  const [attemptsTarget, setAttemptsTarget] = useState<GwMessageRecord | null>(null);
  const [attempts, setAttempts] = useState<GwMessageAttemptRecord[]>([]);

  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [verifyBusy, setVerifyBusy] = useState(false);

  const copyText = (id: string, value: string) => {
    navigator.clipboard.writeText(value).then(() => {
      setCopiedId(id);
      setTimeout(() => setCopiedId((p) => (p === id ? null : p)), 2000);
    });
  };

  const apiFetch = useCallback(
    async (url: string, init?: RequestInit) => {
      const token = await getIdToken();
      const res = await fetch(url, {
        ...init,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          ...(init?.headers || {}),
        },
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || `Request failed (${res.status})`);
      return json;
    },
    [getIdToken]
  );

  const loadOverview = useCallback(async () => {
    try {
      const data = await apiFetch('/api/gateway/dashboard');
      setKpis(data.kpis);
      setUsage7Days(data.usage7Days || []);
      setDevices(data.devices || []);
      setAuditLogs(data.recentAuditLogs || []);
    } catch (err: any) {
      setFeedback({ type: 'error', text: err.message });
    } finally {
      setLoading(false);
    }
  }, [apiFetch]);

  const loadMessages = useCallback(async () => {
    try {
      const params = new URLSearchParams();
      if (msgStatusFilter !== 'all') params.set('status', msgStatusFilter);
      if (msgSearch.trim()) params.set('search', msgSearch.trim());
      params.set('page', String(msgPage));
      params.set('pageSize', '15');
      const data = await apiFetch(`/api/gateway/messages?${params.toString()}`);
      setMessages(data.messages || []);
      setMsgTotal(data.total || 0);
    } catch (err: any) {
      console.error(err);
    }
  }, [apiFetch, msgStatusFilter, msgSearch, msgPage]);

  const loadKeysAndHooks = useCallback(async () => {
    try {
      const [kData, wData] = await Promise.all([
        apiFetch('/api/gateway/api-keys'),
        apiFetch('/api/gateway/webhooks'),
      ]);
      setApiKeys(kData.apiKeys || []);
      setWebhooks(wData.webhooks || []);
    } catch (err) {
      console.error(err);
    }
  }, [apiFetch]);

  useEffect(() => {
    loadOverview();
    loadKeysAndHooks();
  }, [loadOverview, loadKeysAndHooks]);

  useEffect(() => {
    loadMessages();
  }, [loadMessages]);

  const handleKpiDrilldown = (target: 'all' | 'pending' | 'sent' | 'failed' | 'devices') => {
    if (target === 'devices') {
      setTab('devices');
      return;
    }
    setMsgStatusFilter(target);
    setMsgPage(1);
    setTab('messages');
  };

  const handleGeneratePairing = async (e: React.FormEvent) => {
    e.preventDefault();
    setPairLoading(true);
    setFeedback(null);
    try {
      const data = await apiFetch('/api/gateway/devices/pair-init', {
        method: 'POST',
        body: JSON.stringify({ deviceName: pairNameInput }),
      });
      const qrDataUrl = await QRCode.toDataURL(data.qrPayload, {
        width: 220,
        margin: 1,
        color: { dark: '#0B1220', light: '#FFFFFF' },
      });
      setPairingSession({
        pairingCode: data.pairingCode,
        expiresAt: data.expiresAt,
        serverUrl: data.serverUrl,
        qrDataUrl,
        deviceNameHint: data.deviceNameHint,
      });
    } catch (err: any) {
      setFeedback({ type: 'error', text: err.message });
    } finally {
      setPairLoading(false);
    }
  };

  const handleUpdateDevice = async (
    deviceId: string,
    payload: { deviceName?: string; selectedSimSlot?: number; isDefault?: boolean; status?: 'online' | 'paused' }
  ) => {
    try {
      await apiFetch(`/api/gateway/devices/${deviceId}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      await loadOverview();
      setFeedback({ type: 'success', text: 'Device configuration saved.' });
    } catch (err: any) {
      setFeedback({ type: 'error', text: err.message });
    }
  };

  const handleDisconnectDevice = async (deviceId: string) => {
    try {
      await apiFetch(`/api/gateway/devices/${deviceId}/disconnect`, { method: 'POST' });
      await loadOverview();
      setFeedback({ type: 'success', text: 'Android device disconnected.' });
    } catch (err: any) {
      setFeedback({ type: 'error', text: err.message });
    }
  };

  const handleSendSms = async (e: React.FormEvent) => {
    e.preventDefault();
    setSendBusy(true);
    setFeedback(null);
    try {
      await apiFetch('/api/gateway/messages/send', {
        method: 'POST',
        body: JSON.stringify({
          recipient: sendRecipient,
          message: sendMessage,
          deviceId: sendDeviceId || undefined,
        }),
      });
      setSendRecipient('');
      setSendMessage('');
      await Promise.all([loadOverview(), loadMessages()]);
      setFeedback({ type: 'success', text: 'SMS queued for delivery on your paired Android gateway.' });
    } catch (err: any) {
      setFeedback({ type: 'error', text: err.message });
    } finally {
      setSendBusy(false);
    }
  };

  const handleCreateApiKey = async (e: React.FormEvent) => {
    e.preventDefault();
    setNewKeyBusy(true);
    setFeedback(null);
    try {
      const data = await apiFetch('/api/gateway/api-keys', {
        method: 'POST',
        body: JSON.stringify({ name: newKeyName }),
      });
      setRevealedKey(data.rawKey);
      setNewKeyName('');
      await Promise.all([loadKeysAndHooks(), loadOverview()]);
    } catch (err: any) {
      setFeedback({ type: 'error', text: err.message });
    } finally {
      setNewKeyBusy(false);
    }
  };

  const handleRevokeKey = async (keyId: string) => {
    try {
      await apiFetch(`/api/gateway/api-keys/${keyId}`, { method: 'DELETE' });
      await Promise.all([loadKeysAndHooks(), loadOverview()]);
      setFeedback({ type: 'success', text: 'API key revoked immediately.' });
    } catch (err: any) {
      setFeedback({ type: 'error', text: err.message });
    }
  };

  const handleCreateWebhook = async (e: React.FormEvent) => {
    e.preventDefault();
    setNewWebhookBusy(true);
    setFeedback(null);
    try {
      const data = await apiFetch('/api/gateway/webhooks', {
        method: 'POST',
        body: JSON.stringify({ url: newWebhookUrl }),
      });
      setRevealedWebhookSecret(data.signingSecret);
      setNewWebhookUrl('');
      await Promise.all([loadKeysAndHooks(), loadOverview()]);
    } catch (err: any) {
      setFeedback({ type: 'error', text: err.message });
    } finally {
      setNewWebhookBusy(false);
    }
  };

  const handleDeleteWebhook = async (id: string) => {
    try {
      await apiFetch(`/api/gateway/webhooks/${id}`, { method: 'DELETE' });
      await Promise.all([loadKeysAndHooks(), loadOverview()]);
      setFeedback({ type: 'success', text: 'Webhook deleted.' });
    } catch (err: any) {
      setFeedback({ type: 'error', text: err.message });
    }
  };

  const openDeliveries = async (hook: GwWebhookRecord) => {
    setDeliveriesTarget(hook);
    try {
      const data = await apiFetch(`/api/gateway/webhooks/${hook.id}/deliveries`);
      setDeliveries(data.deliveries || []);
    } catch (err: any) {
      setFeedback({ type: 'error', text: err.message });
    }
  };

  const openAttempts = async (msg: GwMessageRecord) => {
    setAttemptsTarget(msg);
    try {
      const data = await apiFetch(`/api/gateway/messages/${msg.id}/attempts`);
      setAttempts(data.attempts || []);
    } catch (err: any) {
      setFeedback({ type: 'error', text: err.message });
    }
  };

  const maxChartVal = Math.max(1, ...usage7Days.map((d) => Math.max(d.submittedCount, d.sentCount)));

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      {/* Verification Guard Banner */}
      {!account.emailVerified && (
        <div className="rounded-xl bg-amber-50 border border-amber-200 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="text-sm font-semibold text-amber-950">
                Verify your email address ({account.email}) to unlock API keys &amp; device pairing
              </p>
              <p className="text-xs text-amber-800">
                Click the Firebase verification link sent to your inbox, then tap &quot;I Verified My Email&quot;.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={verifyBusy}
              onClick={async () => {
                setVerifyBusy(true);
                try {
                  await onResendVerification();
                  setFeedback({ type: 'success', text: 'Verification link sent to your email.' });
                } catch (err: any) {
                  setFeedback({ type: 'error', text: err.message });
                } finally {
                  setVerifyBusy(false);
                }
              }}
              className="px-3.5 py-2 rounded-lg border border-amber-300 bg-white text-xs font-semibold text-amber-900 cursor-pointer"
            >
              Resend Link
            </button>
            <button
              type="button"
              disabled={verifyBusy}
              onClick={async () => {
                setVerifyBusy(true);
                try {
                  await onRefreshAccount();
                } finally {
                  setVerifyBusy(false);
                }
              }}
              className="px-3.5 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-xs font-semibold text-white cursor-pointer"
            >
              I Verified My Email
            </button>
          </div>
        </div>
      )}

      {feedback && (
        <div
          className={`px-4 py-3 rounded-lg border text-xs font-medium flex items-center justify-between gap-3 ${
            feedback.type === 'success'
              ? 'bg-teal-50 border-teal-200 text-teal-900'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          <span>{feedback.text}</span>
          <button type="button" onClick={() => setFeedback(null)} className="cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* 5 Clickable Actionable KPI Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4 tabular-nums">
        {[
          { label: 'Total SMS', value: kpis.totalSms, color: 'text-slate-900', action: () => handleKpiDrilldown('all') },
          { label: 'Pending SMS', value: kpis.pendingSms, color: 'text-amber-700', action: () => handleKpiDrilldown('pending') },
          { label: 'Sent SMS', value: kpis.sentSms, color: 'text-[#0D9488]', action: () => handleKpiDrilldown('sent') },
          { label: 'Failed SMS', value: kpis.failedSms, color: 'text-rose-700', action: () => handleKpiDrilldown('failed') },
          {
            label: 'Connected Devices',
            value: kpis.connectedDevices,
            sub: `of ${kpis.totalDevices} paired`,
            color: 'text-[#2563EB]',
            action: () => handleKpiDrilldown('devices'),
          },
        ].map((card) => (
          <button
            key={card.label}
            type="button"
            onClick={card.action}
            className="bg-white rounded-xl border border-slate-200 hover:border-[#0D9488] p-4 text-left transition-colors cursor-pointer space-y-1"
          >
            <span className="text-xs font-medium text-slate-500 block">{card.label}</span>
            <span className={`text-2xl font-bold block ${card.color}`}>
              {loading ? '—' : card.value.toLocaleString()}
            </span>
            {card.sub && <span className="text-[11px] text-slate-500 block">{card.sub}</span>}
          </button>
        ))}
      </div>

      {/* Navigation Tabs + Quick Actions */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 pb-3">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
          {[
            { id: 'overview' as const, label: 'Overview', icon: Activity },
            { id: 'devices' as const, label: `Devices (${devices.length})`, icon: Smartphone },
            { id: 'messages' as const, label: 'Messages', icon: MessageSquare },
            { id: 'api_keys' as const, label: `API Keys (${apiKeys.filter((k) => k.isActive).length})`, icon: KeyRound },
            { id: 'webhooks' as const, label: `Webhooks (${webhooks.length})`, icon: Webhook },
            { id: 'audit' as const, label: 'Activity Log', icon: CheckCircle2 },
          ].map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
                  active ? 'bg-white text-slate-900 border border-slate-200' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              loadOverview();
              loadMessages();
              loadKeysAndHooks();
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            disabled={!account.emailVerified}
            onClick={() => {
              setPairingSession(null);
              setShowPairModal(true);
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0D9488] hover:bg-[#0F766E] disabled:opacity-50 text-xs font-semibold text-white cursor-pointer whitespace-nowrap"
          >
            <QrCode className="w-3.5 h-3.5" />
            <span>Add Device</span>
          </button>
        </div>
      </div>

      {/* TAB: OVERVIEW */}
      {tab === 'overview' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* 7-Day Real Usage Chart */}
          <div className="lg:col-span-2 bg-white rounded-xl border border-slate-200 p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-base font-semibold text-slate-900">7-Day SMS Volume</h2>
                <p className="text-xs text-slate-500">Live submitted vs. sent messages from Cloud SQL</p>
              </div>
              <span className="text-xs font-mono text-slate-500 tabular-nums">
                Limits: {account.rateLimitPerMinute}/min · {account.dailySmsLimit}/day
              </span>
            </div>

            {usage7Days.length === 0 ? (
              <div className="py-12 text-center text-xs text-slate-500">
                No SMS traffic recorded in the last 7 days yet. Send an SMS or connect an API key to populate live usage telemetry.
              </div>
            ) : (
              <div className="grid grid-cols-7 gap-3 items-end h-44 pt-4">
                {usage7Days.map((day) => {
                  const subPct = Math.max(6, Math.round((day.submittedCount / maxChartVal) * 100));
                  const sentPct = Math.max(4, Math.round((day.sentCount / maxChartVal) * 100));
                  return (
                    <div key={day.dateKey} className="flex flex-col items-center gap-1.5 h-full justify-end">
                      <div className="w-full flex items-end justify-center gap-1 h-32">
                        <div
                          title={`Submitted: ${day.submittedCount}`}
                          style={{ height: `${subPct}%` }}
                          className="w-3 bg-slate-200 rounded-t-sm"
                        />
                        <div
                          title={`Sent: ${day.sentCount}`}
                          style={{ height: `${sentPct}%` }}
                          className="w-3 bg-[#0D9488] rounded-t-sm"
                        />
                      </div>
                      <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                        {day.dateKey.slice(5)}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Quick Connected Devices Summary */}
          <div className="bg-white rounded-xl border border-slate-200 p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900">Paired Phones</h2>
              <button
                type="button"
                onClick={() => setTab('devices')}
                className="text-xs font-semibold text-[#2563EB] hover:underline cursor-pointer"
              >
                Manage
              </button>
            </div>
            {devices.length === 0 ? (
              <div className="py-8 text-center space-y-3">
                <p className="text-xs text-slate-500">No Android devices paired yet.</p>
                <button
                  type="button"
                  disabled={!account.emailVerified}
                  onClick={() => {
                    setPairingSession(null);
                    setShowPairModal(true);
                  }}
                  className="px-4 py-2 rounded-lg bg-[#0D9488] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                >
                  Pair Android Phone
                </button>
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {devices.slice(0, 4).map((d) => (
                  <div key={d.id} className="py-3 flex items-center justify-between gap-2 text-xs">
                    <div>
                      <p className="font-semibold text-slate-900">
                        {d.deviceName} {d.isDefault ? '· Default' : ''}
                      </p>
                      <p className="text-slate-500">
                        {d.simSlots[0]?.carrierName || 'SIM Pending'}
                        {d.batteryLevel !== undefined ? ` · ${d.batteryLevel}%` : ''}
                      </p>
                    </div>
                    <span className={`font-semibold ${d.effectiveOnline ? 'text-[#0D9488]' : 'text-amber-700'}`}>
                      {d.effectiveOnline ? 'Online' : d.status}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB: DEVICES */}
      {tab === 'devices' && (
        <div className="bg-white rounded-xl border border-slate-200 overflow-x-auto">
          <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
            <div>
              <h2 className="text-base font-semibold text-slate-900">Paired Android Devices</h2>
              <p className="text-xs text-slate-500">
                Single-use QR codes bind each phone exclusively to your account. Disconnecting clears binding safely.
              </p>
            </div>
          </div>
          <table className="w-full text-left border-collapse text-xs tabular-nums">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                <th className="py-3 px-6">Device</th>
                <th className="py-3 px-4">SIM Slot</th>
                <th className="py-3 px-4">Permissions &amp; Heartbeat</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-6 text-right">Controls</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {devices.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-10 text-center text-slate-500">
                    No paired Android devices. Click &quot;Add Device&quot; to pair a phone via QR code.
                  </td>
                </tr>
              ) : (
                devices.map((d) => (
                  <tr key={d.id} className="hover:bg-slate-50">
                    <td className="py-3.5 px-6">
                      <p className="font-semibold text-slate-900">
                        {d.deviceName} {d.isDefault ? '· Default' : ''}
                      </p>
                      <p className="text-slate-500">
                        {[d.manufacturer, d.deviceModel].filter(Boolean).join(' ') || 'Android'} · ID{' '}
                        <span className="font-mono">{d.id.slice(0, 14)}</span>
                      </p>
                    </td>
                    <td className="py-3.5 px-4">
                      {d.simSlots.length > 0 ? (
                        <select
                          value={d.selectedSimSlot}
                          onChange={(e) => handleUpdateDevice(d.id, { selectedSimSlot: Number(e.target.value) })}
                          className="px-2.5 py-1.5 rounded-md border border-slate-200 bg-white text-xs"
                        >
                          {d.simSlots.map((slot) => (
                            <option key={slot.slotIndex} value={slot.slotIndex}>
                              SIM {slot.slotIndex + 1}: {slot.carrierName || slot.displayName || 'Carrier'}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <span className="text-slate-500">Slot {d.selectedSimSlot + 1}</span>
                      )}
                    </td>
                    <td className="py-3.5 px-4 text-slate-600">
                      <p>{d.smsPermissionGranted ? 'SEND_SMS Granted' : 'Missing SEND_SMS Permission'}</p>
                      <p className="text-[11px] text-slate-500">
                        Last seen: {d.lastHeartbeatAt ? new Date(d.lastHeartbeatAt).toLocaleString() : 'Never'}
                      </p>
                    </td>
                    <td className="py-3.5 px-4 font-semibold capitalize">
                      <span className={d.effectiveOnline ? 'text-[#0D9488]' : 'text-amber-700'}>
                        {d.effectiveOnline ? 'Online' : d.status}
                      </span>
                    </td>
                    <td className="py-3.5 px-6 text-right space-x-2 whitespace-nowrap">
                      {!d.isDefault && (
                        <button
                          type="button"
                          onClick={() => handleUpdateDevice(d.id, { isDefault: true })}
                          className="px-2.5 py-1.5 rounded-md border border-slate-200 hover:bg-slate-100 font-semibold text-slate-700 cursor-pointer"
                        >
                          Set Default
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          handleUpdateDevice(d.id, { status: d.status === 'paused' ? 'online' : 'paused' })
                        }
                        className="px-2.5 py-1.5 rounded-md border border-slate-200 hover:bg-slate-100 font-semibold text-slate-700 cursor-pointer"
                      >
                        {d.status === 'paused' ? 'Resume' : 'Pause'}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDisconnectDevice(d.id)}
                        className="px-2.5 py-1.5 rounded-md bg-rose-50 hover:bg-rose-100 text-rose-700 font-semibold cursor-pointer"
                      >
                        Disconnect
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* TAB: MESSAGES */}
      {tab === 'messages' && (
        <div className="space-y-6">
          {/* Manual Send Form */}
          <form onSubmit={handleSendSms} className="bg-white rounded-xl border border-slate-200 p-6 space-y-4">
            <h2 className="text-base font-semibold text-slate-900">Send SMS via Paired Android Phone</h2>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Recipient Phone (E.164)</label>
                <input
                  type="text"
                  required
                  value={sendRecipient}
                  onChange={(e) => setSendRecipient(e.target.value)}
                  placeholder="+2348012345678"
                  className={INPUT_CLASS}
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Target Device (Optional)</label>
                <select
                  value={sendDeviceId}
                  onChange={(e) => setSendDeviceId(e.target.value)}
                  className={INPUT_CLASS}
                >
                  <option value="">Default Online Device</option>
                  {devices.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.deviceName} ({d.effectiveOnline ? 'Online' : d.status})
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex items-end">
                <button
                  type="submit"
                  disabled={sendBusy || !account.emailVerified}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[42px] rounded-lg bg-[#0D9488] hover:bg-[#0F766E] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>{sendBusy ? 'Queueing...' : 'Queue SMS'}</span>
                </button>
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Message Text</label>
              <textarea
                rows={2}
                required
                value={sendMessage}
                onChange={(e) => setSendMessage(e.target.value)}
                placeholder="Write your SMS message..."
                className={INPUT_CLASS}
              />
            </div>
          </form>

          {/* Filter Bar + Log Table */}
          <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
            <div className="p-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
                {['all', 'pending', 'sent', 'delivered', 'failed'].map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => {
                      setMsgStatusFilter(st);
                      setMsgPage(1);
                    }}
                    className={`px-3 py-1 rounded-md text-xs font-semibold capitalize cursor-pointer ${
                      msgStatusFilter === st ? 'bg-white text-slate-900 border border-slate-200' : 'text-slate-600'
                    }`}
                  >
                    {st}
                  </button>
                ))}
              </div>
              <input
                type="search"
                value={msgSearch}
                onChange={(e) => {
                  setMsgSearch(e.target.value);
                  setMsgPage(1);
                }}
                placeholder="Search recipient, text, or ref..."
                className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs w-full sm:w-64"
              />
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs tabular-nums">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                    <th className="py-3 px-6">Recipient · Message</th>
                    <th className="py-3 px-4">Device</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4">Attempts</th>
                    <th className="py-3 px-6 text-right">Submitted</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {messages.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-10 text-center text-slate-500">
                        No SMS messages match this filter yet.
                      </td>
                    </tr>
                  ) : (
                    messages.map((m) => {
                      const badge = STATUS_LABELS[m.status] || { label: m.status, cls: 'text-slate-700' };
                      return (
                        <tr
                          key={m.id}
                          onClick={() => openAttempts(m)}
                          className="hover:bg-slate-50 cursor-pointer"
                        >
                          <td className="py-3.5 px-6 max-w-md">
                            <p className="font-mono font-semibold text-slate-900">
                              {m.recipient} {m.externalReference ? `· ${m.externalReference}` : ''}
                            </p>
                            <p className="text-slate-600 truncate">{m.message}</p>
                            {m.failureReason && <p className="text-rose-700 text-[11px]">{m.failureReason}</p>}
                          </td>
                          <td className="py-3.5 px-4 text-slate-600">{m.deviceName || 'Unassigned'}</td>
                          <td className={`py-3.5 px-4 font-semibold ${badge.cls}`}>{badge.label}</td>
                          <td className="py-3.5 px-4">
                            {m.attemptCount}/{m.maxRetries}
                          </td>
                          <td className="py-3.5 px-6 text-right text-slate-500">
                            {new Date(m.createdAt).toLocaleString()}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {msgTotal > 15 && (
              <div className="p-4 border-t border-slate-200 flex items-center justify-between text-xs text-slate-600">
                <span>Total: {msgTotal}</span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={msgPage <= 1}
                    onClick={() => setMsgPage((p) => Math.max(1, p - 1))}
                    className="px-3 py-1 rounded border border-slate-200 disabled:opacity-40 cursor-pointer"
                  >
                    Previous
                  </button>
                  <button
                    type="button"
                    disabled={msgPage * 15 >= msgTotal}
                    onClick={() => setMsgPage((p) => p + 1)}
                    className="px-3 py-1 rounded border border-slate-200 disabled:opacity-40 cursor-pointer"
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB: API KEYS */}
      {tab === 'api_keys' && (
        <div className="space-y-6">
          <form onSubmit={handleCreateApiKey} className="bg-white rounded-xl border border-slate-200 p-6 flex flex-col sm:flex-row gap-3 items-end">
            <div className="flex-1 w-full">
              <label className="block text-xs font-medium text-slate-600 mb-1">New API Key Name</label>
              <input
                type="text"
                required
                value={newKeyName}
                onChange={(e) => setNewKeyName(e.target.value)}
                placeholder="e.g. STOQWISE Parcel Dispatch Key"
                className={INPUT_CLASS}
              />
            </div>
            <button
              type="submit"
              disabled={newKeyBusy || !account.emailVerified}
              className="inline-flex items-center gap-1.5 px-5 py-2.5 min-h-[42px] rounded-lg bg-[#0D9488] hover:bg-[#0F766E] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              <span>{newKeyBusy ? 'Creating...' : 'Create API Key'}</span>
            </button>
          </form>

          {revealedKey && (
            <div className="rounded-xl bg-[#0B1220] text-white p-5 space-y-2 border border-slate-800">
              <p className="text-xs font-semibold text-teal-400">
                Copy your API key now — for security, it will never be shown again.
              </p>
              <div className="flex items-center justify-between gap-3 bg-slate-900 rounded-lg px-3.5 py-2.5">
                <code className="text-xs font-mono break-all">{revealedKey}</code>
                <button
                  type="button"
                  onClick={() => copyText('apikey', revealedKey)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-xs shrink-0 cursor-pointer"
                >
                  {copiedId === 'apikey' ? <Check className="w-3.5 h-3.5 text-teal-400" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedId === 'apikey' ? 'Copied' : 'Copy'}</span>
                </button>
              </div>
            </div>
          )}

          <div className="bg-white rounded-xl border border-slate-200 overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs tabular-nums">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                  <th className="py-3 px-6">Name</th>
                  <th className="py-3 px-4">Prefix</th>
                  <th className="py-3 px-4">Last Used</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-6 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {apiKeys.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-slate-500">
                      No API keys generated yet.
                    </td>
                  </tr>
                ) : (
                  apiKeys.map((k) => (
                    <tr key={k.id} className="hover:bg-slate-50">
                      <td className="py-3.5 px-6 font-semibold text-slate-900">{k.name}</td>
                      <td className="py-3.5 px-4 font-mono text-slate-600">{k.keyPrefix}••••</td>
                      <td className="py-3.5 px-4 text-slate-500">
                        {k.lastUsedAt ? new Date(k.lastUsedAt).toLocaleString() : 'Never'}
                      </td>
                      <td className="py-3.5 px-4 font-semibold">
                        <span className={k.isActive ? 'text-[#0D9488]' : 'text-slate-400'}>
                          {k.isActive ? 'Active' : 'Revoked'}
                        </span>
                      </td>
                      <td className="py-3.5 px-6 text-right">
                        {k.isActive && (
                          <button
                            type="button"
                            onClick={() => handleRevokeKey(k.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-rose-50 hover:bg-rose-100 text-rose-700 font-semibold cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                            <span>Revoke</span>
                          </button>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB: WEBHOOKS */}
      {tab === 'webhooks' && (
        <div className="space-y-6">
          <form onSubmit={handleCreateWebhook} className="bg-white rounded-xl border border-slate-200 p-6 flex flex-col sm:flex-row gap-3 items-end">
            <div className="flex-1 w-full">
              <label className="block text-xs font-medium text-slate-600 mb-1">Webhook HTTPS Endpoint URL</label>
              <input
                type="url"
                required
                value={newWebhookUrl}
                onChange={(e) => setNewWebhookUrl(e.target.value)}
                placeholder="https://example.com/webhooks/stoqwise-sms"
                className={INPUT_CLASS}
              />
            </div>
            <button
              type="submit"
              disabled={newWebhookBusy || !account.emailVerified}
              className="inline-flex items-center gap-1.5 px-5 py-2.5 min-h-[42px] rounded-lg bg-[#2563EB] hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              <span>{newWebhookBusy ? 'Saving...' : 'Register Webhook'}</span>
            </button>
          </form>

          {revealedWebhookSecret && (
            <div className="rounded-xl bg-[#0B1220] text-white p-5 space-y-2 border border-slate-800">
              <p className="text-xs font-semibold text-teal-400">
                Webhook Signing Secret (HMAC-SHA256) — copy now, shown once:
              </p>
              <div className="flex items-center justify-between gap-3 bg-slate-900 rounded-lg px-3.5 py-2.5">
                <code className="text-xs font-mono break-all">{revealedWebhookSecret}</code>
                <button
                  type="button"
                  onClick={() => copyText('whsec', revealedWebhookSecret)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-slate-800 text-xs shrink-0 cursor-pointer"
                >
                  {copiedId === 'whsec' ? <Check className="w-3.5 h-3.5 text-teal-400" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedId === 'whsec' ? 'Copied' : 'Copy'}</span>
                </button>
              </div>
            </div>
          )}

          <div className="bg-white rounded-xl border border-slate-200 overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs tabular-nums">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                  <th className="py-3 px-6">Endpoint URL</th>
                  <th className="py-3 px-4">Secret Prefix</th>
                  <th className="py-3 px-4">Last Triggered</th>
                  <th className="py-3 px-6 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {webhooks.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-8 text-center text-slate-500">
                      No webhooks configured yet.
                    </td>
                  </tr>
                ) : (
                  webhooks.map((w) => (
                    <tr key={w.id} className="hover:bg-slate-50">
                      <td className="py-3.5 px-6 font-mono text-slate-900 break-all">{w.url}</td>
                      <td className="py-3.5 px-4 font-mono text-slate-500">{w.secretPrefix}</td>
                      <td className="py-3.5 px-4 text-slate-500">
                        {w.lastTriggeredAt ? new Date(w.lastTriggeredAt).toLocaleString() : 'Never'}
                      </td>
                      <td className="py-3.5 px-6 text-right space-x-2 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => openDeliveries(w)}
                          className="px-2.5 py-1.5 rounded-md border border-slate-200 hover:bg-slate-100 font-semibold text-slate-700 cursor-pointer"
                        >
                          Deliveries
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteWebhook(w.id)}
                          className="px-2.5 py-1.5 rounded-md bg-rose-50 text-rose-700 font-semibold cursor-pointer"
                        >
                          Delete
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB: AUDIT LOGS */}
      {tab === 'audit' && (
        <div className="bg-white rounded-xl border border-slate-200 overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs tabular-nums">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                <th className="py-3 px-6">Action</th>
                <th className="py-3 px-4">Actor</th>
                <th className="py-3 px-4">Details</th>
                <th className="py-3 px-6 text-right">Time</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {auditLogs.map((l) => (
                <tr key={l.id} className="hover:bg-slate-50">
                  <td className="py-3 px-6 font-mono font-semibold text-slate-900">{l.action}</td>
                  <td className="py-3 px-4 text-slate-600">{l.actorLabel}</td>
                  <td className="py-3 px-4 text-slate-700">{l.details}</td>
                  <td className="py-3 px-6 text-right text-slate-500">
                    {new Date(l.createdAt).toLocaleString()}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* PAIR DEVICE QR MODAL */}
      {showPairModal && (
        <div
          onClick={() => setShowPairModal(false)}
          className="fixed inset-0 z-[120] bg-slate-950/60 flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-2xl max-w-md w-full p-6 border border-slate-200 space-y-5"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">Pair Android Gateway Device</h3>
              <button type="button" onClick={() => setShowPairModal(false)} className="cursor-pointer">
                <X className="w-4 h-4 text-slate-500" />
              </button>
            </div>

            {!pairingSession ? (
              <form onSubmit={handleGeneratePairing} className="space-y-4">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Device Label</label>
                  <input
                    type="text"
                    required
                    value={pairNameInput}
                    onChange={(e) => setPairNameInput(e.target.value)}
                    placeholder="e.g. Lagos Terminal SIM 1"
                    className={INPUT_CLASS}
                  />
                </div>
                <p className="text-xs text-slate-500 leading-relaxed">
                  Generates a 10-minute, single-use pairing QR code and manual code to connect the STOQWISE Android Gateway app exclusively to your account.
                </p>
                <button
                  type="submit"
                  disabled={pairLoading}
                  className="w-full py-2.5 rounded-lg bg-[#0D9488] hover:bg-[#0F766E] text-white text-xs font-semibold cursor-pointer"
                >
                  {pairLoading ? 'Generating Code...' : 'Generate QR Pairing Code'}
                </button>
              </form>
            ) : (
              <div className="space-y-4 text-center">
                <img
                  src={pairingSession.qrDataUrl}
                  alt="STOQWISE Android Pairing QR Code"
                  className="mx-auto rounded-lg border border-slate-200 p-2 bg-white"
                />
                <div className="bg-slate-50 rounded-lg border border-slate-200 p-3 space-y-1">
                  <span className="text-[11px] text-slate-500 block">Single-Use Manual Pairing Code</span>
                  <code className="text-lg font-mono font-bold text-slate-900 tracking-wider">
                    {pairingSession.pairingCode}
                  </code>
                  <p className="text-[11px] text-slate-500">
                    Expires {new Date(pairingSession.expiresAt).toLocaleTimeString()}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setShowPairModal(false);
                    loadOverview();
                  }}
                  className="w-full py-2.5 rounded-lg bg-slate-900 text-white text-xs font-semibold cursor-pointer"
                >
                  Done
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* MESSAGE ATTEMPTS MODAL */}
      {attemptsTarget && (
        <div
          onClick={() => setAttemptsTarget(null)}
          className="fixed inset-0 z-[120] bg-slate-950/60 flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-2xl max-w-lg w-full p-6 border border-slate-200 space-y-4 max-h-[85vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-slate-900">Message Delivery Attempts</h3>
                <p className="text-xs font-mono text-slate-500">{attemptsTarget.recipient}</p>
              </div>
              <button type="button" onClick={() => setAttemptsTarget(null)} className="cursor-pointer">
                <X className="w-4 h-4 text-slate-500" />
              </button>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-700 space-y-1">
              <p className="font-semibold">
                Status: {STATUS_LABELS[attemptsTarget.status]?.label || attemptsTarget.status} · Delivery Confirmed:{' '}
                {attemptsTarget.deliveryConfirmed ? 'Yes (Carrier SMS_DELIVERED)' : 'No (Handoff/Pending)'}
              </p>
              <p>{attemptsTarget.message}</p>
            </div>
            <div className="space-y-2">
              {attempts.length === 0 ? (
                <p className="text-xs text-slate-500">No carrier handoff attempts recorded yet (message queued).</p>
              ) : (
                attempts.map((a) => (
                  <div key={a.id} className="p-3 rounded-lg border border-slate-200 text-xs space-y-0.5">
                    <p className="font-semibold text-slate-900">
                      Attempt #{a.attemptNumber} · {a.status} {a.deviceName ? `· ${a.deviceName}` : ''}
                    </p>
                    {a.carrierHandoffRaw && <p className="font-mono text-slate-600">{a.carrierHandoffRaw}</p>}
                    {a.errorMessage && <p className="text-rose-700">{a.errorMessage}</p>}
                    <p className="text-[11px] text-slate-400">{new Date(a.createdAt).toLocaleString()}</p>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* WEBHOOK DELIVERIES MODAL */}
      {deliveriesTarget && (
        <div
          onClick={() => setDeliveriesTarget(null)}
          className="fixed inset-0 z-[120] bg-slate-950/60 flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-2xl max-w-lg w-full p-6 border border-slate-200 space-y-4 max-h-[85vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">Webhook Deliveries</h3>
              <button type="button" onClick={() => setDeliveriesTarget(null)} className="cursor-pointer">
                <X className="w-4 h-4 text-slate-500" />
              </button>
            </div>
            <div className="space-y-2">
              {deliveries.length === 0 ? (
                <p className="text-xs text-slate-500">No webhook events dispatched to this endpoint yet.</p>
              ) : (
                deliveries.map((d) => (
                  <div key={d.id} className="p-3 rounded-lg border border-slate-200 text-xs space-y-1">
                    <p className="font-mono font-semibold text-slate-900">
                      {d.eventType} · {d.status} {d.responseStatus ? `(HTTP ${d.responseStatus})` : ''}
                    </p>
                    {d.errorMessage && <p className="text-rose-700">{d.errorMessage}</p>}
                    <p className="text-[11px] text-slate-400">{new Date(d.createdAt).toLocaleString()}</p>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
