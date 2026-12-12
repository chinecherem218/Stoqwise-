import React, { useState, useEffect, useCallback } from 'react';
import {
  Smartphone,
  RefreshCw,
  ShieldAlert,
  CheckCircle2,
  XCircle,
  Lock,
  Building2,
  AlertTriangle,
  FileCheck2,
  X,
} from 'lucide-react';
import { SmsSenderApprovalStatus } from '../types';
import { ModalPortal } from './ModalPortal';

interface AdminSmsMonitorViewProps {
  adminToken: string;
}

interface AdminSmsOverviewPayload {
  summary: {
    connectedPhonesCount: number;
    disconnectedPhonesCount: number;
    suspendedPhonesCount: number;
    gatewayConnectedCount?: number;
    gatewayDisconnectedCount?: number;
    gatewayErrorCount?: number;
    pendingQueueCount: number;
    sentCount: number;
    deliveredCount: number;
    failedCount: number;
    totalMessages: number;
    activeSmsCompanies: number;
  };
  stoqwiseConnections?: Array<{
    companyId: string;
    companyName: string;
    companyCode: string;
    connectionStatus: string;
    apiKeyMasked?: string | null;
    selectedDeviceId?: string | null;
    selectedDeviceName?: string | null;
    selectedDeviceOnline: boolean;
    deviceCount: number;
    lastSyncedAt?: string | null;
    lastError?: string | null;
    connectedAt?: string | null;
    disconnectedAt?: string | null;
  }>;
  gateways: Array<{
    id: string;
    companyId: string;
    companyName: string;
    companyCode: string;
    deviceName: string;
    deviceModel?: string;
    simCarrier?: string;
    simPhoneNumber?: string;
    status: string;
    effectiveOnline: boolean;
    smsPermissionGranted: boolean;
    simAvailable: boolean;
    lastHeartbeatAt?: string;
    lastError?: string;
    suspendedReason?: string;
  }>;
  companyUsage: Array<{
    companyId: string;
    companyName: string;
    companyCode: string;
    state: string;
    smsEnabled: boolean;
    testSmsVerified: boolean;
    stoqwiseGatewayStatus?: string;
    stoqwiseDeviceName?: string | null;
    connectedPhones: number;
    totalPairedPhones: number;
    total: number;
    pending: number;
    sent: number;
    delivered: number;
    failed: number;
    segments: number;
  }>;
  recentErrors: Array<{
    id: string;
    companyName: string;
    companyCode: string;
    waybillNumber: string;
    eventType: string;
    status: string;
    deliveryProvider?: string;
    recipientPhoneMasked: string;
    contentPrivacyNote?: string;
    failureReason: string;
    gatewayDeviceName?: string;
    attemptCount: number;
    updatedAt: string;
  }>;
  senderApplications: Array<{
    id: string;
    companyId: string;
    companyCode: string;
    scopeType: 'company' | 'branch';
    registeredCompanyName: string;
    companyAddress: string;
    contactPersonName: string;
    contactPhone: string;
    requestedSenderId: string;
    status: SmsSenderApprovalStatus;
    rejectionReason?: string;
    submittedAt?: string;
  }>;
}

export const AdminSmsMonitorView: React.FC<AdminSmsMonitorViewProps> = ({ adminToken }) => {
  const [data, setData] = useState<AdminSmsOverviewPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [subTab, setSubTab] = useState<'gateways' | 'companies' | 'errors' | 'applications'>('gateways');

  const [rejectAppTarget, setRejectAppTarget] = useState<{ id: string; senderId: string } | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  const loadMonitor = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/admin/sms-centre/overview', {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      const json = await res.json();
      if (res.ok && json.success) {
        setData(json);
      }
    } catch (err) {
      console.error('Failed to load Admin SMS monitor:', err);
    } finally {
      setLoading(false);
    }
  }, [adminToken]);

  useEffect(() => {
    loadMonitor();
  }, [loadMonitor]);

  const handleToggleGatewaySuspend = async (gatewayId: string, suspend: boolean) => {
    setBusyId(gatewayId);
    setFeedback(null);
    try {
      const res = await fetch(`/api/admin/sms-centre/gateways/${gatewayId}/suspend`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          suspend,
          reason: suspend ? 'Suspended by STOQWISE Platform Security Monitor' : undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to update gateway.');
      await loadMonitor();
      setFeedback({
        type: 'success',
        text: suspend ? 'Gateway connection suspended immediately.' : 'Gateway suspension lifted.',
      });
    } catch (err: any) {
      setFeedback({ type: 'error', text: err.message });
    } finally {
      setBusyId(null);
    }
  };

  const handleUpdateApplication = async (
    applicationId: string,
    status: SmsSenderApprovalStatus,
    rejectionReason?: string
  ) => {
    setBusyId(applicationId);
    setFeedback(null);
    try {
      const res = await fetch(`/api/admin/sms-centre/sender-applications/${applicationId}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ status, rejectionReason }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to update sender application.');
      setRejectAppTarget(null);
      setRejectReason('');
      await loadMonitor();
      setFeedback({ type: 'success', text: `Sender application updated to '${status.replace('_', ' ')}'.` });
    } catch (err: any) {
      setFeedback({ type: 'error', text: err.message });
    } finally {
      setBusyId(null);
    }
  };

  if (loading && !data) {
    return (
      <div className="bg-white rounded-3xl border border-[#DCE6FA] p-10 text-center text-xs font-semibold text-slate-600">
        Loading STOQWISE SMS Gateway Telemetry...
      </div>
    );
  }

  if (!data) return null;

  const {
    summary,
    stoqwiseConnections = [],
    gateways,
    companyUsage,
    recentErrors,
    senderApplications,
  } = data;

  return (
    <div className="space-y-6">
      {/* Privacy Banner + Refresh */}
      <div className="bg-white rounded-2xl border border-[#DCE6FA] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <Lock className="w-5 h-5 text-[#2457D6] shrink-0 mt-0.5" />
          <div>
            <h2 className="text-base font-bold text-[#101C36]">
              Platform SMS Centre &amp; Gateway Monitor
            </h2>
            <p className="text-xs text-slate-600 mt-0.5">
              Monitor company STOQWISE SMS Gateway connections, Android gateway health, active queues, and transmission errors. API keys, customer SMS text, and phone numbers remain masked/hidden for privacy.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={loadMonitor}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#EEF4FF] hover:bg-[#DCE6FA] text-xs font-bold text-[#101C36] cursor-pointer shrink-0"
        >
          <RefreshCw className="w-3.5 h-3.5 text-[#2457D6]" />
          <span>Refresh Telemetry</span>
        </button>
      </div>

      {feedback && (
        <div
          className={`p-3.5 rounded-2xl border text-xs flex items-center justify-between gap-3 ${
            feedback.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          <span className="font-semibold">{feedback.text}</span>
          <button type="button" onClick={() => setFeedback(null)} className="cursor-pointer">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Summary KPI Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3.5 tabular-nums text-xs">
        <div className="bg-white p-4 rounded-2xl border border-[#DCE6FA]">
          <span className="text-slate-500 block">Gateway Connected</span>
          <span className="text-2xl font-bold text-emerald-700">{summary.gatewayConnectedCount ?? 0}</span>
        </div>
        <div className="bg-white p-4 rounded-2xl border border-[#DCE6FA]">
          <span className="text-slate-500 block">Offline / Disconnected</span>
          <span className="text-2xl font-bold text-[#B85908]">{summary.disconnectedPhonesCount}</span>
        </div>
        <div className="bg-white p-4 rounded-2xl border border-[#DCE6FA]">
          <span className="text-slate-500 block">Pending Queue</span>
          <span className="text-2xl font-bold text-[#2457D6]">{summary.pendingQueueCount}</span>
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
        <div className="bg-white p-4 rounded-2xl border border-[#DCE6FA]">
          <span className="text-slate-500 block">SMS-Enabled Companies</span>
          <span className="text-2xl font-bold text-[#101C36]">{summary.activeSmsCompanies}</span>
        </div>
      </div>

      {/* Sub-navigation */}
      <div className="bg-white p-1.5 rounded-2xl border border-[#DCE6FA] flex flex-wrap gap-1">
        {[
          {
            id: 'gateways' as const,
            label: `Gateway Connections (${stoqwiseConnections.length + gateways.length})`,
            icon: Smartphone,
          },
          { id: 'companies' as const, label: `Company Usage (${companyUsage.length})`, icon: Building2 },
          {
            id: 'errors' as const,
            label: `Errors & Diagnostics (${recentErrors.length})`,
            icon: AlertTriangle,
          },
          { id: 'applications' as const, label: `Sender Applications (${senderApplications.length})`, icon: FileCheck2 },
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

      {/* STOQWISE GATEWAY CONNECTIONS & LEGACY GATEWAYS */}
      {subTab === 'gateways' && (
        <div className="space-y-5">
          <div className="bg-white rounded-2xl border border-[#DCE6FA] overflow-x-auto">
            <div className="px-4 py-3 border-b border-[#DCE6FA] flex items-center justify-between">
              <h3 className="text-xs font-bold uppercase tracking-wider text-[#101C36]">
                Company STOQWISE Gateway Connections ({stoqwiseConnections.length})
              </h3>
              <span className="text-[11px] text-slate-500">Full API keys are encrypted and never exposed</span>
            </div>
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-[#EEF4FF] border-b border-[#DCE6FA] text-[11px] font-bold uppercase tracking-wider text-[#2D3B55]">
                  <th className="py-3 px-4">Company</th>
                  <th className="py-3 px-3">Masked Key</th>
                  <th className="py-3 px-3">Selected Phone</th>
                  <th className="py-3 px-3">Status &amp; Errors</th>
                  <th className="py-3 px-4 text-right">Last Sync</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EEF4FF]">
                {stoqwiseConnections.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-slate-500">
                      No companies have connected STOQWISE SMS Gateway yet.
                    </td>
                  </tr>
                ) : (
                  stoqwiseConnections.map((gwConn) => (
                    <tr key={gwConn.companyId} className="hover:bg-[#F5F8FF]">
                      <td className="py-3 px-4">
                        <p className="font-bold text-[#101C36]">{gwConn.companyName}</p>
                        <p className="font-mono text-[#2457D6]">{gwConn.companyCode}</p>
                      </td>
                      <td className="py-3 px-3 font-mono text-slate-600">{gwConn.apiKeyMasked || 'Not set'}</td>
                      <td className="py-3 px-3">
                        <p className="font-semibold text-[#101C36]">{gwConn.selectedDeviceName || 'None selected'}</p>
                        <p className="text-[11px] text-slate-500">
                          {gwConn.deviceCount} device(s) · {gwConn.selectedDeviceOnline ? 'Online' : 'Offline'}
                        </p>
                      </td>
                      <td className="py-3 px-3">
                        <span
                          className={`font-bold capitalize ${
                            gwConn.connectionStatus === 'connected'
                              ? 'text-emerald-700'
                              : gwConn.connectionStatus === 'error'
                              ? 'text-rose-700'
                              : 'text-[#B85908]'
                          }`}
                        >
                          {gwConn.connectionStatus}
                        </span>
                        {gwConn.lastError && <p className="text-[11px] text-rose-700 mt-0.5">{gwConn.lastError}</p>}
                      </td>
                      <td className="py-3 px-4 text-right tabular-nums text-slate-600">
                        {gwConn.lastSyncedAt ? new Date(gwConn.lastSyncedAt).toLocaleString() : 'Never'}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {gateways.length > 0 && (
            <div className="bg-white rounded-2xl border border-[#DCE6FA] overflow-x-auto">
              <div className="px-4 py-3 border-b border-[#DCE6FA]">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  Legacy Direct Android Gateways ({gateways.length})
                </h3>
              </div>
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-[#EEF4FF] border-b border-[#DCE6FA] text-[11px] font-bold uppercase tracking-wider text-[#2D3B55]">
                    <th className="py-3 px-4">Company</th>
                    <th className="py-3 px-3">Device &amp; SIM</th>
                    <th className="py-3 px-3">Status</th>
                    <th className="py-3 px-3">Last Heartbeat</th>
                    <th className="py-3 px-4 text-right">Security Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EEF4FF]">
                  {gateways.map((g) => (
                    <tr key={g.id} className="hover:bg-[#F5F8FF]">
                      <td className="py-3 px-4">
                        <p className="font-bold text-[#101C36]">{g.companyName}</p>
                        <p className="font-mono text-[#2457D6]">{g.companyCode}</p>
                      </td>
                      <td className="py-3 px-3">
                        <p className="font-semibold text-[#101C36]">{g.deviceName}</p>
                        <p className="text-slate-500">
                          {g.simCarrier || 'Pending SIM'} {g.simPhoneNumber ? `· ${g.simPhoneNumber}` : ''}
                        </p>
                      </td>
                      <td className="py-3 px-3">
                        <span
                          className={`font-bold capitalize ${
                            g.status === 'suspended'
                              ? 'text-rose-700'
                              : g.effectiveOnline && g.status === 'connected'
                              ? 'text-emerald-700'
                              : 'text-[#B85908]'
                          }`}
                        >
                          {g.status.replace('_', ' ')}
                        </span>
                        {g.lastError && <p className="text-rose-700 text-[11px] mt-0.5">{g.lastError}</p>}
                      </td>
                      <td className="py-3 px-3 tabular-nums text-slate-600">
                        {g.lastHeartbeatAt ? new Date(g.lastHeartbeatAt).toLocaleString() : 'Never'}
                      </td>
                      <td className="py-3 px-4 text-right">
                        {g.status === 'suspended' ? (
                          <button
                            type="button"
                            disabled={busyId === g.id}
                            onClick={() => handleToggleGatewaySuspend(g.id, false)}
                            className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white font-bold cursor-pointer"
                          >
                            Restore Gateway
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={busyId === g.id}
                            onClick={() => handleToggleGatewaySuspend(g.id, true)}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-rose-600 text-white font-bold cursor-pointer"
                          >
                            <ShieldAlert className="w-3.5 h-3.5" />
                            <span>Suspend</span>
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* COMPANY USAGE TABLE */}
      {subTab === 'companies' && (
        <div className="bg-white rounded-2xl border border-[#DCE6FA] overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs tabular-nums">
            <thead>
              <tr className="bg-[#EEF4FF] border-b border-[#DCE6FA] text-[11px] font-bold uppercase tracking-wider text-[#2D3B55]">
                <th className="py-3 px-4">Company</th>
                <th className="py-3 px-3">Activation</th>
                <th className="py-3 px-3 text-right">Online Phones</th>
                <th className="py-3 px-3 text-right">Pending</th>
                <th className="py-3 px-3 text-right">Sent / Delivered</th>
                <th className="py-3 px-3 text-right">Failed</th>
                <th className="py-3 px-4 text-right">Est. Segments</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EEF4FF]">
              {companyUsage.map((c) => (
                <tr key={c.companyId} className="hover:bg-[#F5F8FF]">
                  <td className="py-3 px-4">
                    <p className="font-bold text-[#101C36]">{c.companyName}</p>
                    <p className="font-mono text-[#2457D6]">{c.companyCode} · {c.state}</p>
                  </td>
                  <td className="py-3 px-3">
                    <span className={`font-bold ${c.smsEnabled ? 'text-emerald-700' : 'text-slate-500'}`}>
                      {c.smsEnabled ? 'Active' : 'Disabled'}
                    </span>
                    <span className="text-slate-500 block text-[11px]">
                      {c.testSmsVerified ? 'Test verified' : 'Not test-verified'}
                    </span>
                  </td>
                  <td className="py-3 px-3 text-right font-bold">
                    {c.connectedPhones}/{c.totalPairedPhones}
                  </td>
                  <td className="py-3 px-3 text-right font-bold text-[#B85908]">{c.pending}</td>
                  <td className="py-3 px-3 text-right font-bold text-emerald-700">{c.sent + c.delivered}</td>
                  <td className="py-3 px-3 text-right font-bold text-rose-700">{c.failed}</td>
                  <td className="py-3 px-4 text-right font-bold text-[#101C36]">{c.segments}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* DIAGNOSTIC ERRORS (MESSAGE BODIES HIDDEN) */}
      {subTab === 'errors' && (
        <div className="space-y-5">
          <div className="bg-white rounded-2xl border border-[#DCE6FA] overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-[#EEF4FF] border-b border-[#DCE6FA] text-[11px] font-bold uppercase tracking-wider text-[#2D3B55]">
                  <th className="py-3 px-4">Company · Waybill</th>
                  <th className="py-3 px-3">Masked Recipient</th>
                  <th className="py-3 px-3">Privacy Guard</th>
                  <th className="py-3 px-3">Failure Reason</th>
                  <th className="py-3 px-4 text-right">Time</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EEF4FF]">
                {recentErrors.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-10 text-center text-slate-500">
                      No recent SMS transmission errors recorded.
                    </td>
                  </tr>
                ) : (
                  recentErrors.map((e) => (
                    <tr key={e.id} className="hover:bg-[#F5F8FF]">
                      <td className="py-3 px-4">
                        <p className="font-bold text-[#101C36]">{e.companyName}</p>
                        <p className="font-mono text-[#2457D6]">{e.waybillNumber} · {e.eventType}</p>
                      </td>
                      <td className="py-3 px-3 font-mono text-slate-600 tabular-nums">{e.recipientPhoneMasked}</td>
                      <td className="py-3 px-3 text-slate-500 italic">{e.contentPrivacyNote}</td>
                      <td className="py-3 px-3 text-rose-700 font-medium">{e.failureReason}</td>
                      <td className="py-3 px-4 text-right tabular-nums text-slate-600">
                        {new Date(e.updatedAt).toLocaleString()}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SENDER APPLICATIONS */}
      {subTab === 'applications' && (
        <div className="bg-white rounded-2xl border border-[#DCE6FA] overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-[#EEF4FF] border-b border-[#DCE6FA] text-[11px] font-bold uppercase tracking-wider text-[#2D3B55]">
                <th className="py-3 px-4">Company &amp; Scope</th>
                <th className="py-3 px-3">Requested Sender ID</th>
                <th className="py-3 px-3">Contact</th>
                <th className="py-3 px-3">Status</th>
                <th className="py-3 px-4 text-right">Review Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EEF4FF]">
              {senderApplications.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-10 text-center text-slate-500">
                    No operator alphanumeric sender identity applications submitted yet.
                  </td>
                </tr>
              ) : (
                senderApplications.map((app) => (
                  <tr key={app.id} className="hover:bg-[#F5F8FF]">
                    <td className="py-3 px-4">
                      <p className="font-bold text-[#101C36]">{app.registeredCompanyName}</p>
                      <p className="text-slate-500 capitalize">
                        {app.companyCode} · {app.scopeType} application
                      </p>
                    </td>
                    <td className="py-3 px-3 font-mono font-bold text-[#2457D6]">{app.requestedSenderId}</td>
                    <td className="py-3 px-3">
                      <p className="font-semibold text-[#101C36]">{app.contactPersonName}</p>
                      <p className="text-slate-500">{app.contactPhone}</p>
                    </td>
                    <td className="py-3 px-3 capitalize font-bold text-[#101C36]">
                      {app.status.replace('_', ' ')}
                      {app.rejectionReason && (
                        <p className="text-rose-700 font-normal text-[11px]">{app.rejectionReason}</p>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap space-x-1.5">
                      <button
                        type="button"
                        disabled={busyId === app.id}
                        onClick={() => handleUpdateApplication(app.id, 'under_review')}
                        className="px-2.5 py-1.5 rounded-lg bg-[#EEF4FF] text-[#2457D6] font-bold cursor-pointer"
                      >
                        Review
                      </button>
                      <button
                        type="button"
                        disabled={busyId === app.id}
                        onClick={() => handleUpdateApplication(app.id, 'approved')}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 text-white font-bold cursor-pointer"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Approve</span>
                      </button>
                      <button
                        type="button"
                        disabled={busyId === app.id}
                        onClick={() => {
                          setRejectAppTarget({ id: app.id, senderId: app.requestedSenderId });
                          setRejectReason('');
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-600 text-white font-bold cursor-pointer"
                      >
                        <XCircle className="w-3.5 h-3.5" />
                        <span>Reject</span>
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {rejectAppTarget && (
        <ModalPortal onClose={() => setRejectAppTarget(null)}>
          <div
            onClick={() => setRejectAppTarget(null)}
            className="fixed inset-0 z-[120] bg-[#101C36]/70 backdrop-blur-xs flex items-center justify-center p-4"
          >
            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleUpdateApplication(rejectAppTarget.id, 'rejected', rejectReason);
              }}
              onClick={(e) => e.stopPropagation()}
              className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4 border border-[#DCE6FA]"
            >
              <h3 className="text-sm font-bold text-[#101C36]">
                Reject Sender ID: <span className="font-mono">{rejectAppTarget.senderId}</span>
              </h3>
              <input
                type="text"
                required
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                placeholder="Reason visible to the transport company..."
                className="w-full px-3.5 py-2.5 bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl text-sm"
              />
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setRejectAppTarget(null)}
                  className="flex-1 py-2 rounded-xl bg-[#EEF4FF] text-[#101C36] font-bold text-xs cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="flex-1 py-2 rounded-xl bg-rose-600 text-white font-bold text-xs cursor-pointer"
                >
                  Confirm Rejection
                </button>
              </div>
            </form>
          </div>
        </ModalPortal>
      )}
    </div>
  );
};
