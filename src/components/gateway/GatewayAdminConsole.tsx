import React, { useCallback, useEffect, useState } from 'react';
import {
  Ban,
  CheckCircle2,
  Lock,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Users,
} from 'lucide-react';

interface GatewayAdminConsoleProps {
  adminToken: string;
}

interface AdminOverviewData {
  summary: {
    totalAccounts: number;
    activeAccounts: number;
    totalDevices: number;
    onlineDevices: number;
    totalMessages: number;
    queuedMessages: number;
    sentMessages: number;
    failedMessages: number;
  };
  accounts: Array<{
    id: string;
    email: string;
    fullName: string;
    emailVerified: boolean;
    status: 'active' | 'suspended';
    rateLimitPerMinute: number;
    dailySmsLimit: number;
    maxDevices: number;
    deviceCount: number;
    onlineDeviceCount: number;
    totalMessages: number;
    failedMessages: number;
    createdAt: string;
    lastLoginAt?: string;
  }>;
  devices: Array<{
    id: string;
    accountId: string;
    deviceName: string;
    manufacturer?: string;
    deviceModel?: string;
    status: string;
    effectiveOnline: boolean;
    smsPermissionGranted: boolean;
    batteryLevel?: number;
    lastHeartbeatAt?: string;
    lastError?: string;
  }>;
  releases: Array<{
    id: string;
    packageId: string;
    versionName: string;
    versionCode: number;
    apkSizeBytes?: number;
    apkSha256?: string;
    signatureVerified: boolean;
    buildSource: string;
    isActive: boolean;
    publishedAt: string;
  }>;
}

export const GatewayAdminConsole: React.FC<GatewayAdminConsoleProps> = ({ adminToken }) => {
  const [data, setData] = useState<AdminOverviewData | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [subTab, setSubTab] = useState<'accounts' | 'devices' | 'releases'>('accounts');

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/gateway/admin/overview', {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      const json = await res.json();
      if (res.ok && json.success) {
        setData(json);
      }
    } catch (err) {
      console.error('Failed to load gateway admin overview:', err);
    } finally {
      setLoading(false);
    }
  }, [adminToken]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const updateAccount = async (
    accountId: string,
    payload: {
      status?: 'active' | 'suspended';
      rateLimitPerMinute?: number;
      dailySmsLimit?: number;
    }
  ) => {
    setBusyId(accountId);
    setFeedback(null);
    try {
      const res = await fetch(`/api/gateway/admin/accounts/${accountId}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to update account.');
      await loadData();
      setFeedback(`Updated gateway account (${json.account.email}).`);
    } catch (err: any) {
      setFeedback(err?.message || 'Update failed.');
    } finally {
      setBusyId(null);
    }
  };

  if (loading && !data) {
    return (
      <div className="bg-white rounded-xl border border-slate-200 p-8 text-center text-xs font-medium text-slate-600">
        Loading STOQWISE SMS Gateway platform telemetry...
      </div>
    );
  }

  if (!data) return null;

  return (
    <div className="space-y-6">
      <div className="bg-white rounded-xl border border-slate-200 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <Lock className="w-5 h-5 text-[#0D9488] shrink-0 mt-0.5" />
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              STOQWISE SMS Gateway Platform Console
            </h2>
            <p className="text-xs text-slate-600 mt-0.5">
              Inspect global gateway accounts, device heartbeats, daily/minute rate limits, and verified signed APK releases. Private API keys and customer SMS payloads are never exposed.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={loadData}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-800 cursor-pointer shrink-0"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Refresh</span>
        </button>
      </div>

      {feedback && (
        <div className="px-4 py-3 rounded-lg bg-teal-50 border border-teal-200 text-xs font-medium text-teal-900">
          {feedback}
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-4 tabular-nums text-xs">
        <div className="bg-white p-4 rounded-xl border border-slate-200">
          <span className="text-slate-500 block">Accounts</span>
          <span className="text-2xl font-bold text-slate-900">{data.summary.totalAccounts}</span>
        </div>
        <div className="bg-white p-4 rounded-xl border border-slate-200">
          <span className="text-slate-500 block">Online Phones</span>
          <span className="text-2xl font-bold text-[#0D9488]">
            {data.summary.onlineDevices}/{data.summary.totalDevices}
          </span>
        </div>
        <div className="bg-white p-4 rounded-xl border border-slate-200">
          <span className="text-slate-500 block">Total SMS</span>
          <span className="text-2xl font-bold text-slate-900">{data.summary.totalMessages}</span>
        </div>
        <div className="bg-white p-4 rounded-xl border border-slate-200">
          <span className="text-slate-500 block">Queued / Active</span>
          <span className="text-2xl font-bold text-[#2563EB]">{data.summary.queuedMessages}</span>
        </div>
        <div className="bg-white p-4 rounded-xl border border-slate-200">
          <span className="text-slate-500 block">Sent / Delivered</span>
          <span className="text-2xl font-bold text-emerald-700">{data.summary.sentMessages}</span>
        </div>
        <div className="bg-white p-4 rounded-xl border border-slate-200">
          <span className="text-slate-500 block">Failed</span>
          <span className="text-2xl font-bold text-rose-700">{data.summary.failedMessages}</span>
        </div>
      </div>

      {/* Sub-tabs */}
      <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit">
        {[
          { id: 'accounts' as const, label: `Accounts (${data.accounts.length})`, icon: Users },
          { id: 'devices' as const, label: `Devices (${data.devices.length})`, icon: Smartphone },
          { id: 'releases' as const, label: `APK Releases (${data.releases.length})`, icon: ShieldCheck },
        ].map((t) => {
          const Icon = t.icon;
          const active = subTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0 ${
                active ? 'bg-white text-slate-900 border border-slate-200' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {subTab === 'accounts' && (
        <div className="bg-white rounded-xl border border-slate-200 overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs tabular-nums">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                <th className="py-3 px-4">Account</th>
                <th className="py-3 px-3">Status</th>
                <th className="py-3 px-3 text-right">Phones</th>
                <th className="py-3 px-3 text-right">Sent / Failed</th>
                <th className="py-3 px-3 text-right">Limits (/min · /day)</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.accounts.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-slate-500">
                    No standalone STOQWISE SMS Gateway accounts registered yet.
                  </td>
                </tr>
              ) : (
                data.accounts.map((acc) => (
                  <tr key={acc.id} className="hover:bg-slate-50">
                    <td className="py-3 px-4">
                      <p className="font-semibold text-slate-900">{acc.fullName}</p>
                      <p className="text-slate-500 font-mono">{acc.email}</p>
                    </td>
                    <td className="py-3 px-3 font-semibold capitalize">
                      <span className={acc.status === 'active' ? 'text-emerald-700' : 'text-rose-700'}>
                        {acc.status}
                      </span>
                      <span className="text-slate-500 font-normal block">
                        {acc.emailVerified ? 'Verified email' : 'Unverified email'}
                      </span>
                    </td>
                    <td className="py-3 px-3 text-right font-semibold">
                      {acc.onlineDeviceCount}/{acc.deviceCount}
                    </td>
                    <td className="py-3 px-3 text-right">
                      {acc.totalMessages} · <span className="text-rose-700">{acc.failedMessages}</span>
                    </td>
                    <td className="py-3 px-3 text-right font-mono">
                      {acc.rateLimitPerMinute}/m · {acc.dailySmsLimit}/d
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap space-x-2">
                      {acc.status === 'active' ? (
                        <button
                          type="button"
                          disabled={busyId === acc.id}
                          onClick={() => updateAccount(acc.id, { status: 'suspended' })}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-rose-600 text-white font-semibold cursor-pointer"
                        >
                          <Ban className="w-3 h-3" />
                          <span>Suspend</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={busyId === acc.id}
                          onClick={() => updateAccount(acc.id, { status: 'active' })}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-emerald-600 text-white font-semibold cursor-pointer"
                        >
                          <CheckCircle2 className="w-3 h-3" />
                          <span>Activate</span>
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {subTab === 'devices' && (
        <div className="bg-white rounded-xl border border-slate-200 overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs tabular-nums">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                <th className="py-3 px-4">Device</th>
                <th className="py-3 px-3">State</th>
                <th className="py-3 px-3">Permissions &amp; Battery</th>
                <th className="py-3 px-4 text-right">Last Heartbeat</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.devices.length === 0 ? (
                <tr>
                  <td colSpan={4} className="py-8 text-center text-slate-500">
                    No Android gateway devices paired yet.
                  </td>
                </tr>
              ) : (
                data.devices.map((d) => (
                  <tr key={d.id} className="hover:bg-slate-50">
                    <td className="py-3 px-4">
                      <p className="font-semibold text-slate-900">{d.deviceName}</p>
                      <p className="text-slate-500">
                        {[d.manufacturer, d.deviceModel].filter(Boolean).join(' ') || d.id}
                      </p>
                    </td>
                    <td className="py-3 px-3 font-semibold capitalize">
                      <span className={d.effectiveOnline ? 'text-emerald-700' : 'text-amber-700'}>
                        {d.effectiveOnline ? 'Online' : d.status}
                      </span>
                      {d.lastError && <p className="text-rose-700 font-normal">{d.lastError}</p>}
                    </td>
                    <td className="py-3 px-3 text-slate-600">
                      {d.smsPermissionGranted ? 'SMS Granted' : 'Missing SMS Permission'}
                      {d.batteryLevel !== undefined ? ` · ${d.batteryLevel}%` : ''}
                    </td>
                    <td className="py-3 px-4 text-right text-slate-600">
                      {d.lastHeartbeatAt ? new Date(d.lastHeartbeatAt).toLocaleString() : 'Never'}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {subTab === 'releases' && (
        <div className="bg-white rounded-xl border border-slate-200 overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs tabular-nums">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                <th className="py-3 px-4">Version</th>
                <th className="py-3 px-3">Package ID</th>
                <th className="py-3 px-3">Verification</th>
                <th className="py-3 px-3">SHA-256</th>
                <th className="py-3 px-4 text-right">Published</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.releases.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-slate-500">
                    No signed APK releases published yet.
                  </td>
                </tr>
              ) : (
                data.releases.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50">
                    <td className="py-3 px-4 font-mono font-semibold text-slate-900">
                      v{r.versionName} ({r.versionCode}) {r.isActive ? '· Active' : ''}
                    </td>
                    <td className="py-3 px-3 font-mono text-slate-600">{r.packageId}</td>
                    <td className="py-3 px-3 font-semibold text-emerald-700">
                      {r.signatureVerified ? 'Signed & Verified' : 'Unverified'}
                    </td>
                    <td className="py-3 px-3 font-mono text-slate-500 truncate max-w-[180px]">
                      {r.apkSha256 || '—'}
                    </td>
                    <td className="py-3 px-4 text-right text-slate-600">
                      {new Date(r.publishedAt).toLocaleString()}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
