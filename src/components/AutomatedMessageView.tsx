import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { API_BASE_URL } from '../utils/api';
import {
  Activity,
  AlertTriangle,
  Ban,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  Eye,
  EyeOff,
  FileText,
  History,
  KeyRound,
  Loader2,
  MapPin,
  MessageSquareText,
  PhoneCall,
  PowerOff,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  ShieldCheck,
  Smartphone,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useSync } from '../context/SyncContext';
import {
  ALLOWED_SMS_TEMPLATE_VARIABLES,
  SmsGatewayDashboardData,
  SmsGatewayLogRecord,
  SmsGatewayLogStatus,
} from '../types';
import {
  DEFAULT_SMS_TEMPLATES,
  buildConditionalPriceInfo,
  estimateSmsSegments,
  renderSmsTemplate,
} from '../utils/smsTemplateUtils';
import {
  isHeadquartersBranch,
  isPlaceholderAddress,
  isValidPhoneNumberInput,
  resolveParcelCollectionAddress,
} from '../utils/collectionAddressUtils';
import { ModalPortal } from './ModalPortal';

type GatewayTab = 'logs' | 'template';

function formatDateTime(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-NG', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function StatusBadge({ status }: { status: SmsGatewayLogStatus }) {
  const styles: Record<SmsGatewayLogStatus, string> = {
    PENDING: 'bg-amber-50 text-amber-800 border-amber-200',
    SENT: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    DELIVERED: 'bg-green-100 text-green-800 border-green-300',
    FAILED: 'bg-rose-50 text-rose-700 border-rose-200',
    CANCELLED: 'bg-slate-100 text-slate-600 border-slate-300',
    SKIPPED: 'bg-slate-100 text-slate-600 border-slate-300',
  };

  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-lg text-[11px] font-bold border ${
        styles[status] || styles.PENDING
      }`}
    >
      {status === 'PENDING' && <Clock className="w-3 h-3" />}
      {(status === 'SENT' || status === 'DELIVERED') && <CheckCircle2 className="w-3 h-3" />}
      {status === 'FAILED' && <AlertTriangle className="w-3 h-3" />}
      {(status === 'CANCELLED' || status === 'SKIPPED') && <Ban className="w-3 h-3" />}
      {status}
    </span>
  );
}

interface AutomatedMessageViewProps {
  onNavigateToSettings?: (tab: 'company' | 'branches') => void;
}

export const AutomatedMessageView: React.FC<AutomatedMessageViewProps> = ({
  onNavigateToSettings,
}) => {
  const { user, company } = useAuth();
  const { branches, refreshData } = useSync();

  const canManage =
    user?.role === 'admin' || user?.role === 'manager' || !!user?.permissions?.canManageSettings;
  const canRetry = canManage || !!user?.permissions?.canEdit;

  const [dashboard, setDashboard] = useState<SmsGatewayDashboardData | null>(null);
  const [logs, setLogs] = useState<SmsGatewayLogRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const [activeTab, setActiveTab] = useState<GatewayTab>('logs');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  // Cloud Server Credentials Form
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [ownerTestPhone, setOwnerTestPhone] = useState('');
  const [connecting, setConnecting] = useState(false);
  const [togglingKillSwitch, setTogglingKillSwitch] = useState(false);

  // Test SMS
  const [testPhoneInput, setTestPhoneInput] = useState('');
  const [sendingTest, setSendingTest] = useState(false);

  // Disconnect Modal
  const [confirmDisconnectOpen, setConfirmDisconnectOpen] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);

  // Log actions
  const [retryingLogId, setRetryingLogId] = useState<string | null>(null);
  const [syncingLogId, setSyncingLogId] = useState<string | null>(null);

  // Arrival Template & Branch Contact State
  const [arrivalTemplateDraft, setArrivalTemplateDraft] = useState<{
    body: string;
    isActive: boolean;
  }>({
    body: DEFAULT_SMS_TEMPLATES.arrival,
    isActive: true,
  });
  const [savingTemplate, setSavingTemplate] = useState(false);

  const [selectedBranchId, setSelectedBranchId] = useState<string>('');
  const [branchAddressDraft, setBranchAddressDraft] = useState('');
  const [branchPhoneDraft, setBranchPhoneDraft] = useState('');
  const [savingBranchProfile, setSavingBranchProfile] = useState(false);

  // Direct APK download state
  const [downloadingApk, setDownloadingApk] = useState(false);
  const [copiedSha, setCopiedSha] = useState(false);

  const [banner, setBanner] = useState<{
    type: 'success' | 'error' | 'info';
    text: string;
  } | null>(null);

  const authHeaders = useMemo(
    () => ({
      'Content-Type': 'application/json',
      'x-user-id': user?.id || '',
      'x-company-id': user?.companyId || '',
    }),
    [user?.id, user?.companyId]
  );

  const fetchAll = useCallback(
    async (silent = false) => {
      if (!user) return;
      try {
        if (!silent) setRefreshing(true);
        const params = new URLSearchParams();
        if (statusFilter !== 'ALL') params.set('status', statusFilter);
        if (searchQuery.trim()) params.set('search', searchQuery.trim());

        const [dashRes, logsRes] = await Promise.all([
          fetch('/api/sms-gateway/dashboard', { headers: authHeaders }),
          fetch(`/api/sms-gateway/logs?${params.toString()}`, { headers: authHeaders }),
        ]);

        if (dashRes.ok) {
          const dashJson = (await dashRes.json()) as {
            success: boolean;
          } & SmsGatewayDashboardData;
          setDashboard(dashJson);
          if (dashJson.config?.username) {
            setUsername((prev) => prev || dashJson.config.username || '');
          }
          if (dashJson.config?.ownerTestPhone) {
            setOwnerTestPhone((prev) => prev || dashJson.config.ownerTestPhone || '');
            setTestPhoneInput((prev) => prev || dashJson.config.ownerTestPhone || '');
          }
          const arrivalTpl = (dashJson.templates || []).find(
            (t) => t.eventType === 'arrival'
          );
          if (arrivalTpl) {
            setArrivalTemplateDraft({
              body: arrivalTpl.templateBody,
              isActive: arrivalTpl.isActive,
            });
          }
        }

        if (logsRes.ok) {
          const logsJson = await logsRes.json();
          setLogs(logsJson.logs || []);
        }
      } catch (err) {
        console.error('Failed to load Android SMS Gateway dashboard:', err);
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [user, authHeaders, statusFilter, searchQuery]
  );

  useEffect(() => {
    void fetchAll(true);
  }, [user?.id, user?.companyId, statusFilter]);

  useEffect(() => {
    if (!selectedBranchId && branches.length > 0) {
      const initialBranch = branches.find((b) => b.id === user?.branchId) || branches[0];
      setSelectedBranchId(initialBranch.id);
      setBranchAddressDraft(initialBranch.address || '');
      setBranchPhoneDraft(initialBranch.phone || '');
    }
  }, [branches, selectedBranchId, user?.branchId]);

  useEffect(() => {
    if (!dashboard) return;
    const pollMs = dashboard.stats.pendingCount > 0 ? 6000 : 30000;
    const timer = window.setInterval(() => {
      void fetchAll(true);
    }, pollMs);
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        void fetchAll(true);
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [dashboard, fetchAll]);

  const handleSaveAndConnect = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManage || connecting) return;
    setConnecting(true);
    setBanner(null);
    try {
      const browserOrigin =
        API_BASE_URL ||
        (typeof window !== 'undefined' &&
        window.location.origin.startsWith('https://') &&
        !window.location.hostname.includes('localhost')
          ? window.location.origin
          : undefined);

      const res = await fetch('/api/sms-gateway/connect', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          username: username.trim(),
          password: password.trim() || undefined,
          ownerTestPhone: ownerTestPhone.trim() || undefined,
          targetBaseUrl: browserOrigin,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setBanner({
          type: 'error',
          text: data.error || 'Could not verify Cloud Server credentials.',
        });
        return;
      }

      setPassword('');
      setBanner({
        type: 'success',
        text: data.testSmsLog
          ? `Connected! Test SMS queued to ${data.testSmsLog.recipientPhone} (${data.testSmsLog.status}).${data.warning ? ` ${data.warning}` : ''}`
          : `Android SMS Gateway connected and Auto-SMS turned ON.${data.warning ? ` ${data.warning}` : ''}`,
      });
      await fetchAll(true);
    } catch {
      setBanner({
        type: 'error',
        text: 'Network error while connecting Android SMS Gateway.',
      });
    } finally {
      setConnecting(false);
    }
  };

  const handleToggleMasterKillSwitch = async (nextEnabled: boolean) => {
    if (!canManage || togglingKillSwitch) return;
    setTogglingKillSwitch(true);
    setBanner(null);
    try {
      const res = await fetch('/api/sms-gateway/toggle', {
        method: 'PUT',
        headers: authHeaders,
        body: JSON.stringify({ enabled: nextEnabled }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setBanner({
          type: 'error',
          text: data.error || 'Could not update Auto-SMS master switch.',
        });
        return;
      }
      setBanner({
        type: nextEnabled ? 'success' : 'info',
        text: nextEnabled
          ? 'Auto-SMS Master Switch turned ON. Branch Arrival notifications will dispatch automatically.'
          : `Auto-SMS Master Switch turned OFF.${data.cancelledCount ? ` Cancelled ${data.cancelledCount} pending SMS.` : ''}`,
      });
      await fetchAll(true);
    } catch {
      setBanner({
        type: 'error',
        text: 'Network error while updating Auto-SMS switch.',
      });
    } finally {
      setTogglingKillSwitch(false);
    }
  };

  const handleDisconnect = async () => {
    if (!canManage || disconnecting) return;
    setDisconnecting(true);
    setBanner(null);
    try {
      const res = await fetch('/api/sms-gateway/disconnect', {
        method: 'POST',
        headers: authHeaders,
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setBanner({ type: 'error', text: data.error || 'Failed to disconnect gateway.' });
        return;
      }
      setConfirmDisconnectOpen(false);
      setPassword('');
      setBanner({
        type: 'info',
        text: 'Android SMS Gateway disconnected and Auto-SMS turned OFF.',
      });
      await fetchAll(true);
    } catch {
      setBanner({ type: 'error', text: 'Network error while disconnecting.' });
    } finally {
      setDisconnecting(false);
    }
  };

  const handleSendTestSms = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManage || sendingTest) return;
    setSendingTest(true);
    setBanner(null);
    try {
      const res = await fetch('/api/sms-gateway/test-sms', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ recipientPhone: testPhoneInput.trim() }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setBanner({
          type: 'error',
          text: data.error || 'Failed to send Test SMS.',
        });
        await fetchAll(true);
        return;
      }
      setBanner({
        type: 'success',
        text: `Test SMS submitted to ${data.log?.recipientPhone || testPhoneInput} via your Android phone (${data.log?.status}).`,
      });
      await fetchAll(true);
    } catch {
      setBanner({ type: 'error', text: 'Network error while sending test SMS.' });
    } finally {
      setSendingTest(false);
    }
  };

  const handleDownloadGatewayApk = async () => {
    if (downloadingApk) return;
    setDownloadingApk(true);
    setBanner(null);

    const downloadEndpoint = dashboard?.apkInfo?.downloadUrl || '/api/sms-gateway/download-apk';
    const fileName = dashboard?.apkInfo?.fileName || 'stoqwise-sms-gateway.apk';

    try {
      // Check availability via STOQWISE API first so download errors surface cleanly in-app
      const infoRes = await fetch('/api/sms-gateway/apk-info');
      const infoData = await infoRes.json().catch(() => null);
      if (!infoRes.ok || !infoData?.apkInfo?.available) {
        setBanner({
          type: 'error',
          text:
            infoData?.error ||
            'The Android SMS Gateway APK is temporarily unavailable from STOQWISE. Please try again shortly.',
        });
        return;
      }

      const trigger = document.createElement('a');
      trigger.href = downloadEndpoint;
      trigger.setAttribute('download', fileName);
      document.body.appendChild(trigger);
      trigger.click();
      document.body.removeChild(trigger);

      setBanner({
        type: 'success',
        text: `Download started (${fileName}${infoData.apkInfo.versionName ? ` · v${infoData.apkInfo.versionName}` : ''}). Once complete, tap the APK in your phone's Downloads to install.`,
      });
    } catch {
      setBanner({
        type: 'error',
        text: 'Could not start the Android SMS Gateway download. Please check your internet connection and try again.',
      });
    } finally {
      setDownloadingApk(false);
    }
  };

  const handleCopyApkChecksum = async (checksum: string) => {
    try {
      await navigator.clipboard.writeText(checksum);
      setCopiedSha(true);
      window.setTimeout(() => setCopiedSha(false), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  const handleRetryLog = async (logId: string) => {
    if (!canRetry || retryingLogId) return;
    setRetryingLogId(logId);
    setBanner(null);
    try {
      const res = await fetch(`/api/sms-gateway/logs/${logId}/retry`, {
        method: 'POST',
        headers: authHeaders,
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setBanner({ type: 'error', text: data.error || 'Retry failed.' });
      } else {
        setBanner({
          type: 'success',
          text: `SMS re-submitted to Android gateway (${data.log?.status}).`,
        });
      }
      await fetchAll(true);
    } catch {
      setBanner({ type: 'error', text: 'Network error while retrying SMS.' });
    } finally {
      setRetryingLogId(null);
    }
  };

  const handleSyncLogStatus = async (logId: string) => {
    if (syncingLogId) return;
    setSyncingLogId(logId);
    try {
      const res = await fetch(`/api/sms-gateway/logs/${logId}/sync-status`, {
        method: 'POST',
        headers: authHeaders,
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setBanner({
          type: 'info',
          text: `Latest status from Cloud Server: ${data.log?.status}.`,
        });
        await fetchAll(true);
      } else {
        setBanner({ type: 'error', text: data.error || 'Could not check live status.' });
      }
    } finally {
      setSyncingLogId(null);
    }
  };

  const handleSaveTemplate = async () => {
    if (!canManage) return;
    setSavingTemplate(true);
    setBanner(null);
    try {
      const res = await fetch('/api/sms-gateway/templates/arrival', {
        method: 'PUT',
        headers: authHeaders,
        body: JSON.stringify({
          templateBody: arrivalTemplateDraft.body,
          isActive: arrivalTemplateDraft.isActive,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setBanner({ type: 'error', text: data.error || 'Failed to save message template.' });
        return;
      }
      setBanner({ type: 'success', text: 'Saved Branch Arrival SMS template.' });
      await fetchAll(true);
    } catch {
      setBanner({ type: 'error', text: 'Network error while saving template.' });
    } finally {
      setSavingTemplate(false);
    }
  };

  const selectedBranch = useMemo(
    () => branches.find((b) => b.id === selectedBranchId) || branches[0],
    [branches, selectedBranchId]
  );

  const selectedBranchIsHq = useMemo(
    () => isHeadquartersBranch(selectedBranch),
    [selectedBranch]
  );

  const handleBranchSelectionChange = (branchId: string) => {
    setSelectedBranchId(branchId);
    const b = branches.find((br) => br.id === branchId);
    setBranchAddressDraft(b?.address || '');
    setBranchPhoneDraft(b?.phone || '');
  };

  const handleSaveBranchProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedBranchId || savingBranchProfile) return;
    setBanner(null);

    if (!selectedBranchIsHq && isPlaceholderAddress(branchAddressDraft)) {
      setBanner({
        type: 'error',
        text: 'Full Branch Address is required and cannot be blank or a placeholder.',
      });
      return;
    }
    if (!isValidPhoneNumberInput(branchPhoneDraft)) {
      setBanner({
        type: 'error',
        text: 'Please enter a valid Station Desk Phone Number.',
      });
      return;
    }

    setSavingBranchProfile(true);
    try {
      const payload: { branchId: string; phone: string; address?: string } = {
        branchId: selectedBranchId,
        phone: branchPhoneDraft.trim(),
      };
      if (!selectedBranchIsHq) {
        payload.address = branchAddressDraft.trim();
      }
      const res = await fetch('/api/automated-message/branch-profile', {
        method: 'PUT',
        headers: authHeaders,
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        setBanner({
          type: 'error',
          text: data.error || 'Failed to save branch contact details.',
        });
        return;
      }
      setBanner({
        type: 'success',
        text: `Updated contact details for ${data.branch.name}.`,
      });
      await refreshData();
      await fetchAll(true);
    } catch {
      setBanner({
        type: 'error',
        text: 'Network error while updating branch contact details.',
      });
    } finally {
      setSavingBranchProfile(false);
    }
  };

  const previewResolution = useMemo(() => {
    const editedBranches = branches.map((b) =>
      b.id === selectedBranchId && !isHeadquartersBranch(b)
        ? { ...b, address: branchAddressDraft || b.address, phone: branchPhoneDraft || b.phone }
        : b
    );
    return resolveParcelCollectionAddress({
      company,
      branches: editedBranches,
      overrideBranchId: selectedBranch?.id,
    });
  }, [branches, company, selectedBranch, selectedBranchId, branchAddressDraft, branchPhoneDraft]);

  const previewText = useMemo(() => {
    const body = arrivalTemplateDraft.body || DEFAULT_SMS_TEMPLATES.arrival;
    return renderSmsTemplate(body, {
      customer_name: 'Chinedu Okafor',
      company_name: company?.name || 'STOQWISE Express',
      branch_name: previewResolution.branchName,
      waybill_number: '58321',
      parcel_description: '2 Cartons Electronics',
      destination: previewResolution.branchName,
      branch_address:
        previewResolution.address || '[Complete Address in Settings]',
      branch_phone: previewResolution.branchPhone || '08030001122',
      conditional_price_info: buildConditionalPriceInfo({
        waybillPrice: 6500,
        storekeepingPrice: 500,
      }),
      transportation_price: '₦6,500',
      storekeeping_price: '₦500',
      total_amount: '₦7,000',
    });
  }, [arrivalTemplateDraft.body, company?.name, previewResolution]);

  const previewSegments = useMemo(() => estimateSmsSegments(previewText), [previewText]);

  if (loading) {
    return (
      <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center">
        <Loader2 className="w-8 h-8 text-[#2457D6] animate-spin mx-auto" />
        <p className="text-sm font-semibold text-[#101C36] mt-3">
          Loading Automated Message Gateway...
        </p>
      </div>
    );
  }

  const config = dashboard?.config;
  const isConnected = config?.connectionStatus === 'connected' && !!config.hasPassword;
  const autoSmsEnabled = Boolean(config?.autoSmsEnabled);
  const stats = dashboard?.stats || {
    totalLogs: 0,
    pendingCount: 0,
    sentCount: 0,
    deliveredCount: 0,
    failedCount: 0,
    cancelledCount: 0,
  };

  return (
    <div className="space-y-6">
      {/* Top Hero */}
      <div className="bg-gradient-to-br from-[#101C36] via-[#142547] to-[#1B3466] rounded-3xl p-6 sm:p-7 text-white shadow-lg border border-white/10">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-5">
          <div className="space-y-2 max-w-2xl">
            <div className="flex items-center gap-2.5">
              <div className="w-10 h-10 rounded-xl bg-[#FF922E] text-[#101C36] flex items-center justify-center shrink-0 shadow">
                <MessageSquareText className="w-5 h-5" />
              </div>
              <div>
                <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight">
                  AUTOMATED MESSAGE
                </h1>
                <p className="text-xs sm:text-sm text-slate-300">
                  Free Android SMS Gateway (Cloud Relay) for Branch Arrival Alerts
                </p>
              </div>
            </div>
            <p className="text-xs text-slate-300/90 leading-relaxed">
              Send automatic SMS notifications using your station&apos;s Android phone and regular
              SIM card via <strong>Cloud Server</strong>—zero third-party SMS fees and zero manual
              automation scripts. Automatic SMS triggers <strong>strictly on Branch Arrival</strong>.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <div
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold border ${
                isConnected && autoSmsEnabled
                  ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-200'
                  : isConnected
                  ? 'bg-amber-500/15 border-amber-400/40 text-amber-200'
                  : 'bg-white/10 border-white/15 text-slate-200'
              }`}
            >
              {isConnected ? (
                <Wifi className="w-4 h-4" />
              ) : (
                <WifiOff className="w-4 h-4" />
              )}
              <span>
                {isConnected && autoSmsEnabled
                  ? 'Gateway Active'
                  : isConnected
                  ? 'Connected · Auto-SMS OFF'
                  : 'Not Connected'}
              </span>
            </div>
            <button
              type="button"
              onClick={() => fetchAll(false)}
              disabled={refreshing}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-semibold border border-white/15 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          </div>
        </div>
      </div>

      {/* Missing Collection Address Warning */}
      {(dashboard?.hqAddressMissing || (dashboard?.branchesMissingAddress?.length || 0) > 0) && (
        <div className="rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3.5 text-xs text-amber-950 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              {dashboard?.hqAddressMissing && (
                <p>
                  <strong>Headquarters Address missing:</strong> Complete your Headquarters Address in
                  Company Profile so Headquarters arrival SMS can include your pickup address.
                </p>
              )}
              {(dashboard?.branchesMissingAddress?.length || 0) > 0 && (
                <p>
                  <strong>Branch address missing:</strong>{' '}
                  {dashboard?.branchesMissingAddress?.map((b) => b.name).join(', ')} — add branch
                  address under Administration &rarr; Branches so arrival SMS can send.
                </p>
              )}
            </div>
          </div>
          {onNavigateToSettings && (
            <button
              type="button"
              onClick={() =>
                onNavigateToSettings(dashboard?.hqAddressMissing ? 'company' : 'branches')
              }
              className="px-3.5 py-2 rounded-xl bg-[#101C36] hover:bg-[#1B2F5A] text-white font-bold text-xs whitespace-nowrap shrink-0 cursor-pointer"
            >
              Complete in Settings
            </button>
          )}
        </div>
      )}

      {banner && (
        <div
          className={`rounded-2xl border px-4 py-3 flex items-start justify-between gap-3 text-xs sm:text-sm ${
            banner.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : banner.type === 'error'
              ? 'bg-rose-50 border-rose-200 text-rose-900'
              : 'bg-[#EEF4FF] border-[#C5D6F5] text-[#101C36]'
          }`}
        >
          <div className="flex items-start gap-2.5">
            {banner.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
            ) : banner.type === 'error' ? (
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
            ) : (
              <Activity className="w-4 h-4 shrink-0 mt-0.5 text-[#2457D6]" />
            )}
            <span className="font-medium">{banner.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setBanner(null)}
            className="text-current opacity-60 hover:opacity-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Main Setup + Controls Grid */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        {/* Left: 60-Second Android Phone Setup & Cloud Server Credentials */}
        <div className="xl:col-span-7 bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 shadow-xs space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-[#EEF4FF] border border-[#C5D6F5] text-[#2457D6] flex items-center justify-center shrink-0">
                <Smartphone className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-sm sm:text-base font-bold text-[#101C36]">
                  60-Second Android Phone Connection
                </h2>
                <p className="text-xs text-slate-500">
                  Link your Android SMS Gateway app via Cloud Server username &amp; password
                </p>
              </div>
            </div>

            {canManage && isConnected && (
              <button
                type="button"
                onClick={() => setConfirmDisconnectOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-bold cursor-pointer self-start sm:self-auto"
              >
                <PowerOff className="w-3.5 h-3.5" />
                <span>Disconnect</span>
              </button>
            )}
          </div>

          {/* Step 1: Direct Download & Android Phone Setup */}
          <div className="rounded-2xl bg-[#F8FAFF] border border-[#DCE6FA] p-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <span className="text-[11px] font-extrabold uppercase tracking-wider text-[#2457D6]">
                  Step 1 · On Your Android Phone
                </span>
                <p className="text-xs text-slate-600 mt-0.5">
                  Download the verified Android SMS Gateway directly from STOQWISE, install it,
                  grant SMS &amp; Phone permissions, and turn <strong>Cloud Server</strong> ON.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => void handleDownloadGatewayApk()}
                  disabled={downloadingApk}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#2457D6] hover:bg-[#1D46B8] disabled:opacity-60 text-white font-bold text-xs shadow-xs cursor-pointer whitespace-nowrap"
                >
                  {downloadingApk ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Download className="w-4 h-4" />
                  )}
                  <span>
                    {downloadingApk
                      ? 'Preparing Download...'
                      : 'Download and Install Android Gateway'}
                  </span>
                </button>
              </div>
            </div>

            {dashboard?.apkInfo?.available && (
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 rounded-xl bg-white border border-slate-200/80 px-3 py-2 text-[11px] text-slate-600">
                <span className="inline-flex items-center gap-1 font-semibold text-emerald-700">
                  <ShieldCheck className="w-3.5 h-3.5" />
                  {dashboard.apkInfo.projectName || 'Capcom6 Android SMS Gateway'} ·{' '}
                  {dashboard.apkInfo.signatureVerified ? 'SHA-256 Verified' : 'STOQWISE Hosted'}
                </span>
                <span>
                  Version: <strong className="text-[#101C36]">v{dashboard.apkInfo.versionName}</strong>
                </span>
                {dashboard.apkInfo.sizeBytes ? (
                  <span>
                    Size:{' '}
                    <strong className="text-[#101C36]">
                      {(dashboard.apkInfo.sizeBytes / (1024 * 1024)).toFixed(1)} MB
                    </strong>
                  </span>
                ) : null}
                <span>
                  Compatibility:{' '}
                  <strong className="text-[#101C36]">{dashboard.apkInfo.minAndroidVersion}</strong>
                </span>
                <a
                  href="/api/sms-gateway/license"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[#2457D6] font-semibold hover:underline"
                >
                  {dashboard.apkInfo.license || 'Apache-2.0'} License
                </a>
                {dashboard.apkInfo.sha256 && (
                  <button
                    type="button"
                    onClick={() => void handleCopyApkChecksum(dashboard.apkInfo!.sha256!)}
                    className="inline-flex items-center gap-1 font-mono text-[10px] text-[#2457D6] hover:underline cursor-pointer"
                    title="Copy full SHA-256 checksum"
                  >
                    {copiedSha ? (
                      <Check className="w-3 h-3 text-emerald-600" />
                    ) : (
                      <Copy className="w-3 h-3" />
                    )}
                    <span>
                      {copiedSha
                        ? 'SHA-256 copied'
                        : `SHA-256: ${dashboard.apkInfo.sha256.slice(0, 12)}…`}
                    </span>
                  </button>
                )}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] text-slate-700 pt-1">
              <div className="bg-white rounded-xl border border-slate-200/80 px-3 py-2">
                <strong>1. Install APK:</strong> Open the downloaded{' '}
                <code className="font-mono text-[10px]">
                  {dashboard?.apkInfo?.fileName || 'capcom6-sms-gateway-v1.80.1.apk'}
                </code>
                . If Android asks, tap <em>Settings &rarr; Allow from this source</em>, then tap{' '}
                <strong>Install</strong>.
              </div>
              <div className="bg-white rounded-xl border border-slate-200/80 px-3 py-2">
                <strong>2. Permissions &amp; Cloud Server:</strong> Allow <em>Send SMS</em> and{' '}
                <em>Read Phone State</em>, toggle <strong>Cloud Server</strong> ON, and enter the
                Username &amp; Password below.
              </div>
              <div className="bg-white rounded-xl border border-slate-200/80 px-3 py-2 sm:col-span-2">
                <strong>3. Keep Awake (Tecno / Infinix / Xiaomi):</strong> Open Recent Apps and tap the{' '}
                <strong>Lock</strong> icon on the SMS Gateway app so Android battery saver never closes it.
              </div>
            </div>
          </div>

          {/* Step 2: Enter Username & Password */}
          <form onSubmit={handleSaveAndConnect} className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-extrabold uppercase tracking-wider text-[#101C36]">
                Step 2 · Enter Cloud Server Credentials
              </span>
              {isConnected && config?.lastConnectedAt && (
                <span className="text-[11px] text-emerald-700 font-semibold">
                  Verified {formatDateTime(config.lastConnectedAt)}
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-[#101C36] mb-1">
                  Cloud Server Username
                </label>
                <input
                  type="text"
                  value={username}
                  disabled={!canManage || connecting}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="e.g. X7K9M2"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#EEF4FF] border border-[#C5D6F5] text-sm font-mono text-[#101C36] focus:bg-white focus:border-[#2457D6] focus:outline-none"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#101C36] mb-1">
                  Cloud Server Password
                </label>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    disabled={!canManage || connecting}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={
                      config?.hasPassword
                        ? `Saved (${config.passwordMasked || '••••'}) · leave blank to keep`
                        : 'Paste Cloud Server password'
                    }
                    className="w-full pl-3.5 pr-10 py-2.5 rounded-xl bg-[#EEF4FF] border border-[#C5D6F5] text-sm font-mono text-[#101C36] focus:bg-white focus:border-[#2457D6] focus:outline-none"
                    required={!config?.hasPassword}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-500 hover:text-[#101C36] p-1 cursor-pointer"
                    aria-label="Toggle password visibility"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#101C36] mb-1">
                Owner / Station Phone for Instant Verification SMS{' '}
                <span className="text-[11px] font-normal text-slate-500">(Optional)</span>
              </label>
              <div className="flex flex-col sm:flex-row gap-2.5">
                <input
                  type="tel"
                  value={ownerTestPhone}
                  disabled={!canManage || connecting}
                  onChange={(e) => setOwnerTestPhone(e.target.value)}
                  placeholder="e.g. 08031234567"
                  className="flex-1 px-3.5 py-2.5 rounded-xl bg-[#EEF4FF] border border-[#C5D6F5] text-sm text-[#101C36] focus:bg-white focus:border-[#2457D6] focus:outline-none"
                />
                {canManage && (
                  <button
                    type="submit"
                    disabled={connecting || !username.trim()}
                    className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-[#FF922E] hover:bg-[#ff9f47] disabled:opacity-50 text-[#101C36] font-bold text-xs sm:text-sm shadow-xs cursor-pointer whitespace-nowrap"
                  >
                    {connecting ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>Verifying...</span>
                      </>
                    ) : (
                      <>
                        <KeyRound className="w-4 h-4" />
                        <span>{isConnected ? 'Update & Re-Verify' : 'Save & Connect'}</span>
                      </>
                    )}
                  </button>
                )}
              </div>
            </div>

            {config?.lastError && (
              <div className="rounded-xl bg-rose-50 border border-rose-200 px-3 py-2 text-xs text-rose-800 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 text-rose-600" />
                <span>{config.lastError}</span>
              </div>
            )}
          </form>
        </div>

        {/* Right: Master Kill-Switch + Webhook Status + Quick Test SMS */}
        <div className="xl:col-span-5 flex flex-col gap-5">
          {/* Master Kill-Switch Card */}
          <div className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 shadow-xs space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-sm sm:text-base font-bold text-[#101C36]">
                  Auto-SMS Master Control
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Instant kill-switch for all automatic parcel arrival texts
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={autoSmsEnabled}
                disabled={!canManage || togglingKillSwitch}
                onClick={() => handleToggleMasterKillSwitch(!autoSmsEnabled)}
                className={`relative inline-flex h-7 w-13 shrink-0 items-center rounded-full border transition-colors cursor-pointer disabled:opacity-50 ${
                  autoSmsEnabled
                    ? 'bg-emerald-600 border-emerald-700'
                    : 'bg-slate-200 border-slate-300'
                }`}
              >
                <span
                  className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
                    autoSmsEnabled ? 'translate-x-7' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>

            <div
              className={`rounded-xl border p-3.5 space-y-1.5 ${
                autoSmsEnabled
                  ? 'bg-emerald-50 border-emerald-200'
                  : 'bg-slate-50 border-slate-200'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-[#101C36]">
                  Trigger: Branch Arrival Only
                </span>
                <span
                  className={`text-[11px] font-bold px-2 py-0.5 rounded-md border ${
                    autoSmsEnabled
                      ? 'bg-white text-emerald-700 border-emerald-200'
                      : 'bg-white text-slate-600 border-slate-200'
                  }`}
                >
                  {autoSmsEnabled ? 'ON · Sending Active' : 'OFF · All Auto-SMS Stopped'}
                </span>
              </div>
              <p className="text-[11px] text-slate-600 leading-relaxed">
                {autoSmsEnabled
                  ? 'Automatic SMS fires when a destination storekeeper confirms a parcel has arrived at its destination branch.'
                  : 'Turning this OFF cancels all queued pending SMS and blocks automatic sending until switched back ON.'}
              </p>
            </div>

            <div className="flex items-center justify-between text-xs pt-1 border-t border-slate-100">
              <span className="text-slate-500 font-medium">Delivery Callback Webhooks</span>
              <span
                className={`font-bold ${
                  config?.webhookRegistered ? 'text-emerald-700' : 'text-amber-700'
                }`}
              >
                {config?.webhookRegistered
                  ? 'Active (sms:sent / sms:failed)'
                  : isConnected
                  ? 'Ready on Live HTTPS Domain'
                  : 'Waiting for Connection'}
              </span>
            </div>
          </div>

          {/* Send Test SMS Card */}
          <div className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 shadow-xs space-y-3">
            <div className="flex items-center gap-2">
              <Send className="w-4 h-4 text-[#2457D6]" />
              <h2 className="text-sm font-bold text-[#101C36]">Send Instant Test SMS</h2>
            </div>
            <p className="text-xs text-slate-500">
              Dispatches <em>&quot;STOQWISE: Auto-SMS connected successfully!&quot;</em> directly
              from your phone&apos;s SIM card.
            </p>
            <form onSubmit={handleSendTestSms} className="flex flex-col sm:flex-row gap-2">
              <input
                type="tel"
                value={testPhoneInput}
                disabled={!canManage || !isConnected || sendingTest}
                onChange={(e) => setTestPhoneInput(e.target.value)}
                placeholder="Receiver phone (e.g. 08031234567)"
                className="flex-1 px-3.5 py-2 rounded-xl bg-[#EEF4FF] border border-[#C5D6F5] text-xs sm:text-sm text-[#101C36] focus:bg-white focus:border-[#2457D6] focus:outline-none disabled:opacity-50"
                required
              />
              <button
                type="submit"
                disabled={!canManage || !isConnected || sendingTest || !testPhoneInput.trim()}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-[#2457D6] hover:bg-[#1D46B8] disabled:opacity-45 text-white text-xs font-bold cursor-pointer disabled:cursor-not-allowed whitespace-nowrap"
              >
                {sendingTest ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Send className="w-3.5 h-3.5" />
                )}
                <span>Send Test</span>
              </button>
            </form>
          </div>
        </div>
      </div>

      {/* Daily KPI Status Strip (Africa/Lagos) */}
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-bold text-[#101C36]">Today&apos;s SMS Statistics</span>
          <span className="text-slate-500 font-medium tabular-nums">
            Daily counts only · Africa/Lagos (WAT){stats.statsDate ? ` · ${stats.statsDate}` : ''}
          </span>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
          {(
            [
              { key: 'PENDING', label: 'PENDING', desc: 'Waiting on phone/SIM today', count: stats.pendingCount },
              { key: 'SENT', label: 'SENT', desc: 'Sent by phone SIM today', count: stats.sentCount },
              { key: 'DELIVERED', label: 'DELIVERED', desc: 'Handset confirmed today', count: stats.deliveredCount },
              { key: 'FAILED', label: 'FAILED', desc: 'Failed today (tap Retry)', count: stats.failedCount },
              { key: 'CANCELLED', label: 'CANCELLED', desc: 'Cancelled today', count: stats.cancelledCount },
            ] as const
          ).map((item) => {
            const isSelected = statusFilter === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => {
                  setActiveTab('logs');
                  setStatusFilter((prev) => (prev === item.key ? 'ALL' : item.key));
                }}
                className={`text-left bg-white rounded-2xl p-4 border transition-all cursor-pointer ${
                  isSelected
                    ? 'border-[#2457D6] ring-2 ring-[#2457D6]/20 shadow-sm'
                    : 'border-slate-200 hover:border-slate-300'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <StatusBadge status={item.key} />
                  <span className="text-xl font-extrabold text-[#101C36] tabular-nums">
                    {item.count}
                  </span>
                </div>
                <p className="text-[11px] text-slate-500 mt-2 font-medium">{item.desc}</p>
              </button>
            );
          })}
        </div>
      </div>

      {/* Lower Tabs */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="border-b border-slate-200 px-4 sm:px-6 flex items-center gap-2 overflow-x-auto bg-slate-50/70">
          {(
            [
              { id: 'logs', label: 'SMS Delivery Logs', icon: History },
              { id: 'template', label: 'Arrival Message & Branch Address', icon: FileText },
            ] as const
          ).map((t) => {
            const Icon = t.icon;
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveTab(t.id)}
                className={`inline-flex items-center gap-2 px-4 py-3.5 text-xs sm:text-sm font-bold border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
                  active
                    ? 'border-[#2457D6] text-[#2457D6]'
                    : 'border-transparent text-slate-500 hover:text-[#101C36]'
                }`}
              >
                <Icon className="w-4 h-4" />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>

        {/* TAB 1: LOGS */}
        {activeTab === 'logs' && (
          <div className="p-4 sm:p-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  className="px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-[#101C36]"
                >
                  <option value="ALL">All Statuses</option>
                  <option value="PENDING">PENDING</option>
                  <option value="SENT">SENT</option>
                  <option value="DELIVERED">DELIVERED</option>
                  <option value="FAILED">FAILED</option>
                  <option value="CANCELLED">CANCELLED</option>
                  <option value="SKIPPED">SKIPPED</option>
                </select>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void fetchAll(false);
                  }}
                  className="relative"
                >
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search waybill, name, phone..."
                    className="pl-8 pr-3 py-2 rounded-xl border border-slate-200 bg-white text-xs text-[#101C36] w-56"
                  />
                </form>
              </div>
              <span className="text-xs text-slate-500 font-medium">
                Showing {logs.length} of {stats.totalLogs} logged messages
              </span>
            </div>

            {logs.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-200 p-10 text-center space-y-2">
                <MessageSquareText className="w-8 h-8 text-slate-300 mx-auto" />
                <p className="text-sm font-bold text-[#101C36]">No SMS logs yet</p>
                <p className="text-xs text-slate-500 max-w-md mx-auto">
                  Connect your Android SMS Gateway phone above and confirm parcel arrivals (or send
                  a Test SMS) to see live delivery logs here.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                      <th className="py-2.5 pr-4">Waybill</th>
                      <th className="py-2.5 pr-4">Recipient</th>
                      <th className="py-2.5 pr-4">Status</th>
                      <th className="py-2.5 pr-4">Message</th>
                      <th className="py-2.5 pr-4">Time</th>
                      <th className="py-2.5 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs">
                    {logs.map((log) => (
                      <tr key={log.id} className="hover:bg-slate-50/80">
                        <td className="py-3 pr-4 font-mono font-bold text-[#101C36] whitespace-nowrap">
                          {log.waybillNumber}
                          {log.branchName && (
                            <div className="text-[10px] font-sans font-normal text-slate-500">
                              {log.branchName}
                            </div>
                          )}
                        </td>
                        <td className="py-3 pr-4 whitespace-nowrap">
                          <div className="font-semibold text-[#101C36]">
                            {log.recipientName || 'Customer'}
                          </div>
                          <div className="text-[11px] font-mono text-slate-500">
                            {log.recipientPhone}
                          </div>
                        </td>
                        <td className="py-3 pr-4 whitespace-nowrap">
                          <StatusBadge status={log.status} />
                          {log.errorMessage && (
                            <p className="text-[10px] text-rose-600 mt-1 max-w-[200px] whitespace-normal">
                              {log.errorMessage}
                            </p>
                          )}
                        </td>
                        <td className="py-3 pr-4 max-w-xs">
                          <p className="text-slate-700 line-clamp-2 whitespace-pre-line">
                            {log.messageBody || '—'}
                          </p>
                        </td>
                        <td className="py-3 pr-4 whitespace-nowrap text-slate-500">
                          <div>{formatDateTime(log.createdAt)}</div>
                          {log.sentAt && (
                            <div className="text-[10px] text-emerald-700">
                              Sent {formatDateTime(log.sentAt)}
                            </div>
                          )}
                        </td>
                        <td className="py-3 text-right whitespace-nowrap space-x-2">
                          {log.status === 'PENDING' && log.gatewayMessageId && (
                            <button
                              type="button"
                              onClick={() => handleSyncLogStatus(log.id)}
                              disabled={syncingLogId === log.id}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-[#101C36] font-semibold text-[11px] cursor-pointer"
                            >
                              {syncingLogId === log.id ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : (
                                <RefreshCw className="w-3 h-3" />
                              )}
                              <span>Check</span>
                            </button>
                          )}
                          {(log.status === 'FAILED' || log.status === 'CANCELLED') &&
                            canRetry &&
                            Boolean(log.messageBody) && (
                              <button
                                type="button"
                                onClick={() => handleRetryLog(log.id)}
                                disabled={retryingLogId === log.id}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#2457D6] hover:bg-[#1D46B8] text-white font-bold text-[11px] cursor-pointer"
                              >
                                {retryingLogId === log.id ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : (
                                  <RotateCcw className="w-3 h-3" />
                                )}
                                <span>Retry</span>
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

        {/* TAB 2: ARRIVAL TEMPLATE & BRANCH ADDRESS */}
        {activeTab === 'template' && (
          <div className="p-4 sm:p-6 grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-7 space-y-4">
              <div>
                <h3 className="text-sm font-bold text-[#101C36]">
                  Branch Arrival SMS Template
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Automatically sent via your Android SIM when a parcel reaches its destination branch.
                </p>
              </div>

              <textarea
                rows={8}
                value={arrivalTemplateDraft.body}
                disabled={!canManage}
                onChange={(e) =>
                  setArrivalTemplateDraft((prev) => ({ ...prev, body: e.target.value }))
                }
                className="w-full px-3.5 py-3 rounded-xl border border-slate-200 bg-white text-xs sm:text-sm font-mono text-[#101C36] focus:border-[#2457D6] focus:outline-none"
              />

              <div className="flex flex-wrap gap-1.5">
                {ALLOWED_SMS_TEMPLATE_VARIABLES.map((v) => (
                  <button
                    key={v}
                    type="button"
                    disabled={!canManage}
                    onClick={() =>
                      setArrivalTemplateDraft((prev) => ({
                        ...prev,
                        body: `${prev.body} {{${v}}}`,
                      }))
                    }
                    className="px-2 py-1 rounded-lg bg-[#EEF4FF] hover:bg-[#DCE6FA] text-[#2457D6] font-mono text-[11px] font-semibold cursor-pointer"
                  >
                    + {`{{${v}}}`}
                  </button>
                ))}
              </div>

              {canManage && (
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={handleSaveTemplate}
                    disabled={savingTemplate}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#2457D6] hover:bg-[#1D46B8] text-white text-xs font-bold cursor-pointer"
                  >
                    {savingTemplate && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    <span>Save Template</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setArrivalTemplateDraft((prev) => ({
                        ...prev,
                        body: DEFAULT_SMS_TEMPLATES.arrival,
                      }))
                    }
                    className="px-3 py-2 rounded-xl border border-slate-200 text-slate-600 hover:text-[#101C36] text-xs font-semibold cursor-pointer"
                  >
                    Reset Default
                  </button>
                </div>
              )}

              {/* Quick Branch Address & Phone */}
              <form
                onSubmit={handleSaveBranchProfile}
                className="pt-4 border-t border-slate-200 space-y-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <h4 className="text-xs font-bold text-[#101C36] flex items-center gap-1.5">
                    <MapPin className="w-3.5 h-3.5 text-[#2457D6]" />
                    <span>Branch Collection Address &amp; Desk Phone</span>
                  </h4>
                  <select
                    value={selectedBranchId}
                    onChange={(e) => handleBranchSelectionChange(e.target.value)}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-[#101C36]"
                  >
                    {branches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name} [{b.code}]
                      </option>
                    ))}
                  </select>
                </div>

                {selectedBranchIsHq ? (
                  <p className="text-xs text-slate-600 bg-[#F8FAFF] border border-[#DCE6FA] rounded-xl px-3 py-2">
                    Headquarters Address is managed in Administration &rarr; Company Profile:{' '}
                    <strong>{company?.address || 'Not set'}</strong>
                  </p>
                ) : (
                  <input
                    type="text"
                    value={branchAddressDraft}
                    onChange={(e) => setBranchAddressDraft(e.target.value)}
                    placeholder="Full branch pickup address"
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs text-[#101C36]"
                  />
                )}

                <div className="flex gap-2">
                  <div className="relative flex-1">
                    <PhoneCall className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="tel"
                      value={branchPhoneDraft}
                      onChange={(e) => setBranchPhoneDraft(e.target.value)}
                      placeholder="Station desk phone"
                      className="w-full pl-8 pr-3 py-2 rounded-xl border border-slate-200 text-xs text-[#101C36]"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={savingBranchProfile}
                    className="px-4 py-2 rounded-xl bg-[#101C36] hover:bg-[#1B2F5A] text-white text-xs font-bold cursor-pointer"
                  >
                    {savingBranchProfile ? 'Saving...' : 'Save Contact'}
                  </button>
                </div>
              </form>
            </div>

            {/* Live SMS Preview */}
            <div className="lg:col-span-5">
              <div className="rounded-2xl bg-[#0B152A] text-white p-5 space-y-3 border border-white/10">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold text-[#FF922E] uppercase tracking-wider">
                    Live Customer SMS Preview
                  </span>
                  <span className="text-slate-300">
                    {previewSegments.charCount} chars · {previewSegments.segments} SMS part(s)
                  </span>
                </div>
                <div className="rounded-xl bg-white/10 p-4 text-xs leading-relaxed whitespace-pre-line font-sans text-slate-100">
                  {previewText}
                </div>
                <div className="flex items-center gap-2 text-[11px] text-slate-300">
                  <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span>
                    Missing receiver names automatically simplify to &quot;Hello,&quot; with no
                    awkward spacing.
                  </span>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Disconnect Confirmation Modal */}
      {confirmDisconnectOpen && (
        <ModalPortal closeOnEscape={true} onClose={() => setConfirmDisconnectOpen(false)}>
          <div
            role="dialog"
            aria-modal="true"
            className="fixed inset-0 z-[110] bg-[#0B152A]/65 backdrop-blur-xs flex items-center justify-center p-4"
          >
            <div className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4 shadow-2xl border border-slate-200">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-rose-50 text-rose-600 flex items-center justify-center">
                  <PowerOff className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-[#101C36]">
                    Disconnect Android SMS Gateway?
                  </h3>
                  <p className="text-xs text-slate-500">
                    This clears stored Cloud Server credentials and turns Auto-SMS OFF.
                  </p>
                </div>
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                Any pending SMS waiting for delivery will be marked <strong>CANCELLED</strong>.
                Past delivery logs remain intact for your audit records.
              </p>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setConfirmDisconnectOpen(false)}
                  className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleDisconnect}
                  disabled={disconnecting}
                  className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold cursor-pointer"
                >
                  {disconnecting ? 'Disconnecting...' : 'Confirm Disconnect'}
                </button>
              </div>
            </div>
          </div>
        </ModalPortal>
      )}
    </div>
  );
};
