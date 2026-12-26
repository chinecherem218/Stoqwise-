import React, { useState, useEffect, useCallback } from 'react';
import {
  Wifi,
  RefreshCw,
  Lock,
  Building2,
  AlertTriangle,
  X,
  MessageSquareText,
} from 'lucide-react';

interface AdminSmsMonitorViewProps {
  adminToken: string;
}

interface AdminAutomatedMessageOverview {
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
}

export const AdminSmsMonitorView: React.FC<AdminSmsMonitorViewProps> = ({ adminToken }) => {
  const [data, setData] = useState<AdminAutomatedMessageOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [subTab, setSubTab] = useState<'connections' | 'companies' | 'errors'>('connections');

  const loadMonitor = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/admin/sms-centre/overview', {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Failed to load Automated Message monitor.');
      }
      setData(json);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Unable to load Automated Message telemetry.');
    } finally {
      setLoading(false);
    }
  }, [adminToken]);

  useEffect(() => {
    loadMonitor();
  }, [loadMonitor]);

  if (loading && !data) {
    return (
      <div className="bg-white rounded-3xl border border-[#DCE6FA] p-10 text-center text-xs font-semibold text-slate-600">
        Loading Automated Message Cloud Relay status...
      </div>
    );
  }

  if (!data) {
    return (
      <div className="bg-white rounded-3xl border border-rose-200 p-8 text-center space-y-3">
        <p className="text-sm font-bold text-rose-700">
          {errorMsg || 'Automated Message telemetry is unavailable.'}
        </p>
        <button
          type="button"
          onClick={loadMonitor}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#EEF4FF] text-xs font-bold text-[#101C36] cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5 text-[#2457D6]" />
          <span>Retry</span>
        </button>
      </div>
    );
  }

  const { summary, connections, companyUsage, recentErrors } = data;

  return (
    <div className="space-y-6">
      {/* Privacy Banner + Refresh */}
      <div className="bg-white rounded-2xl border border-[#DCE6FA] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <Lock className="w-5 h-5 text-[#2457D6] shrink-0 mt-0.5" />
          <div>
            <h2 className="text-base font-bold text-[#101C36] flex items-center gap-2">
              <MessageSquareText className="w-4 h-4 text-[#FF922E]" />
              <span>Automated Message Monitor (Cloud Relay)</span>
            </h2>
            <p className="text-xs text-slate-600 mt-0.5">
              Live telemetry for branch-arrival automated SMS across all companies using the Android SMS Gateway Cloud Relay. Credentials, customer phone numbers, and message bodies remain masked for privacy.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={loadMonitor}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#EEF4FF] hover:bg-[#DCE6FA] disabled:opacity-60 text-xs font-bold text-[#101C36] cursor-pointer shrink-0"
        >
          <RefreshCw className={`w-3.5 h-3.5 text-[#2457D6] ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </button>
      </div>

      {errorMsg && (
        <div className="p-3.5 rounded-2xl border bg-rose-50 border-rose-200 text-rose-800 text-xs flex items-center justify-between gap-3">
          <span className="font-semibold">{errorMsg}</span>
          <button type="button" onClick={() => setErrorMsg(null)} className="cursor-pointer">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Summary KPI Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3.5 tabular-nums text-xs">
        <div className="bg-white p-4 rounded-2xl border border-[#DCE6FA]">
          <span className="text-slate-500 block">Connected</span>
          <span className="text-2xl font-bold text-emerald-700">{summary.connectedCount}</span>
        </div>
        <div className="bg-white p-4 rounded-2xl border border-[#DCE6FA]">
          <span className="text-slate-500 block">Auto-SMS ON</span>
          <span className="text-2xl font-bold text-[#2457D6]">{summary.autoSmsActiveCount}</span>
        </div>
        <div className="bg-white p-4 rounded-2xl border border-[#DCE6FA]">
          <span className="text-slate-500 block">Not Connected</span>
          <span className="text-2xl font-bold text-slate-600">{summary.disconnectedCount}</span>
        </div>
        <div className="bg-white p-4 rounded-2xl border border-[#DCE6FA]">
          <span className="text-slate-500 block">Relay Errors</span>
          <span className="text-2xl font-bold text-rose-700">{summary.errorConnectionsCount}</span>
        </div>
        <div className="bg-white p-4 rounded-2xl border border-[#DCE6FA]">
          <span className="text-slate-500 block">Today / Pending</span>
          <span className="text-xl font-bold text-[#101C36]">
            {summary.todayMessages}{' '}
            <span className="text-xs font-semibold text-[#B85908]">({summary.pendingQueueCount})</span>
          </span>
        </div>
        <div className="bg-white p-4 rounded-2xl border border-[#DCE6FA]">
          <span className="text-slate-500 block">Sent + Delivered</span>
          <span className="text-2xl font-bold text-emerald-700">
            {(summary.sentCount + summary.deliveredCount).toLocaleString()}
          </span>
        </div>
        <div className="bg-white p-4 rounded-2xl border border-[#DCE6FA]">
          <span className="text-slate-500 block">Failed Sends</span>
          <span className="text-2xl font-bold text-rose-700">{summary.failedCount}</span>
        </div>
      </div>

      {/* Sub-navigation */}
      <div className="bg-white p-1.5 rounded-2xl border border-[#DCE6FA] flex flex-wrap gap-1">
        {[
          {
            id: 'connections' as const,
            label: `Relay Connections (${connections.length})`,
            icon: Wifi,
          },
          {
            id: 'companies' as const,
            label: `Company Usage (${companyUsage.length})`,
            icon: Building2,
          },
          {
            id: 'errors' as const,
            label: `Delivery Errors (${recentErrors.length})`,
            icon: AlertTriangle,
          },
        ].map((tab) => {
          const Icon = tab.icon;
          const active = subTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubTab(tab.id)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold cursor-pointer ${
                active ? 'bg-[#101C36] text-white' : 'text-slate-600 hover:bg-[#EEF4FF]'
              }`}
            >
              <Icon className={`w-3.5 h-3.5 ${active ? 'text-[#FF922E]' : 'text-[#2457D6]'}`} />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* 1. CLOUD RELAY CONNECTIONS */}
      {subTab === 'connections' && (
        <div className="bg-white rounded-2xl border border-[#DCE6FA] overflow-x-auto">
          <div className="px-4 py-3 border-b border-[#DCE6FA] flex items-center justify-between gap-2">
            <h3 className="text-xs font-bold uppercase tracking-wider text-[#101C36]">
              Company Cloud Relay Connections ({connections.length})
            </h3>
            <span className="text-[11px] text-slate-500">Credentials encrypted and masked</span>
          </div>
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-[#EEF4FF] border-b border-[#DCE6FA] text-[11px] font-bold uppercase tracking-wider text-[#2D3B55]">
                <th className="py-3 px-4">Company</th>
                <th className="py-3 px-3">Cloud Login</th>
                <th className="py-3 px-3">Relay Status</th>
                <th className="py-3 px-3">Auto-SMS &amp; Webhook</th>
                <th className="py-3 px-4 text-right">Last Connected / Callback</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EEF4FF]">
              {connections.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-slate-500">
                    No registered companies found.
                  </td>
                </tr>
              ) : (
                connections.map((conn) => (
                  <tr key={conn.companyId} className="hover:bg-[#F5F8FF]">
                    <td className="py-3 px-4">
                      <p className="font-bold text-[#101C36]">{conn.companyName}</p>
                      <p className="font-mono text-[#2457D6]">
                        {conn.companyCode}
                        {conn.state ? ` · ${conn.state}` : ''}
                      </p>
                    </td>
                    <td className="py-3 px-3 font-mono text-slate-600">
                      {conn.usernameMasked ? (
                        <>
                          <span className="block">{conn.usernameMasked}</span>
                          <span className="text-[10px] text-slate-400">
                            {conn.passwordMasked || 'Saved'}
                          </span>
                        </>
                      ) : (
                        <span className="text-slate-400 font-sans">Not configured</span>
                      )}
                    </td>
                    <td className="py-3 px-3">
                      <span
                        className={`font-bold capitalize ${
                          conn.connectionStatus === 'connected'
                            ? 'text-emerald-700'
                            : conn.connectionStatus === 'error'
                            ? 'text-rose-700'
                            : 'text-slate-500'
                        }`}
                      >
                        {conn.connectionStatus}
                      </span>
                      {conn.lastError && (
                        <p className="text-[11px] text-rose-700 mt-0.5 max-w-[260px] truncate" title={conn.lastError}>
                          {conn.lastError}
                        </p>
                      )}
                    </td>
                    <td className="py-3 px-3">
                      <span
                        className={`font-bold block ${
                          conn.autoSmsEnabled ? 'text-emerald-700' : 'text-slate-500'
                        }`}
                      >
                        {conn.autoSmsEnabled ? 'Auto-SMS ON' : 'Auto-SMS OFF'}
                      </span>
                      <span className="text-[11px] text-slate-500">
                        {conn.webhookRegistered ? 'Webhook registered' : 'Webhook pending'}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right tabular-nums text-slate-600">
                      <span className="block">
                        {conn.lastConnectedAt
                          ? new Date(conn.lastConnectedAt).toLocaleString()
                          : 'Never'}
                      </span>
                      {conn.lastWebhookAt && (
                        <span className="text-[10px] text-slate-400 block">
                          Callback: {new Date(conn.lastWebhookAt).toLocaleString()}
                        </span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* 2. COMPANY USAGE TABLE */}
      {subTab === 'companies' && (
        <div className="bg-white rounded-2xl border border-[#DCE6FA] overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs tabular-nums">
            <thead>
              <tr className="bg-[#EEF4FF] border-b border-[#DCE6FA] text-[11px] font-bold uppercase tracking-wider text-[#2D3B55]">
                <th className="py-3 px-4">Company</th>
                <th className="py-3 px-3">Status</th>
                <th className="py-3 px-3 text-right">Today</th>
                <th className="py-3 px-3 text-right">Pending</th>
                <th className="py-3 px-3 text-right">Sent / Delivered</th>
                <th className="py-3 px-3 text-right">Failed</th>
                <th className="py-3 px-4 text-right">All-Time Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EEF4FF]">
              {companyUsage.map((c) => (
                <tr key={c.companyId} className="hover:bg-[#F5F8FF]">
                  <td className="py-3 px-4">
                    <p className="font-bold text-[#101C36]">{c.companyName}</p>
                    <p className="font-mono text-[#2457D6]">
                      {c.companyCode}
                      {c.state ? ` · ${c.state}` : ''}
                    </p>
                  </td>
                  <td className="py-3 px-3">
                    <span className={`font-bold ${c.autoSmsEnabled ? 'text-emerald-700' : 'text-slate-500'}`}>
                      {c.autoSmsEnabled ? 'Active' : c.connectionStatus === 'connected' ? 'Paused' : 'Off'}
                    </span>
                  </td>
                  <td className="py-3 px-3 text-right font-semibold text-[#101C36]">{c.todayTotal}</td>
                  <td className="py-3 px-3 text-right font-bold text-[#B85908]">{c.pending}</td>
                  <td className="py-3 px-3 text-right font-bold text-emerald-700">
                    {c.sent + c.delivered}
                  </td>
                  <td className="py-3 px-3 text-right font-bold text-rose-700">{c.failed}</td>
                  <td className="py-3 px-4 text-right font-bold text-[#101C36]">{c.total}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* 3. DELIVERY ERRORS (MESSAGE BODIES HIDDEN) */}
      {subTab === 'errors' && (
        <div className="bg-white rounded-2xl border border-[#DCE6FA] overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-[#EEF4FF] border-b border-[#DCE6FA] text-[11px] font-bold uppercase tracking-wider text-[#2D3B55]">
                <th className="py-3 px-4">Company · Waybill</th>
                <th className="py-3 px-3">Branch</th>
                <th className="py-3 px-3">Masked Recipient</th>
                <th className="py-3 px-3">Failure Reason</th>
                <th className="py-3 px-4 text-right">Attempts · Time</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EEF4FF]">
              {recentErrors.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-10 text-center text-slate-500">
                    No failed Automated Message deliveries recorded.
                  </td>
                </tr>
              ) : (
                recentErrors.map((e) => (
                  <tr key={e.id} className="hover:bg-[#F5F8FF]">
                    <td className="py-3 px-4">
                      <p className="font-bold text-[#101C36]">{e.companyName}</p>
                      <p className="font-mono text-[#2457D6]">
                        {e.waybillNumber} · {e.eventType}
                      </p>
                    </td>
                    <td className="py-3 px-3 text-slate-600">{e.branchName}</td>
                    <td className="py-3 px-3 font-mono text-slate-600 tabular-nums">
                      {e.recipientPhoneMasked}
                      <span className="block font-sans text-[10px] text-slate-400 italic">
                        {e.contentPrivacyNote}
                      </span>
                    </td>
                    <td className="py-3 px-3 text-rose-700 font-medium">{e.failureReason}</td>
                    <td className="py-3 px-4 text-right tabular-nums text-slate-600">
                      <span className="block font-semibold">{e.attemptCount}x</span>
                      <span className="text-[11px]">{new Date(e.updatedAt).toLocaleString()}</span>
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
