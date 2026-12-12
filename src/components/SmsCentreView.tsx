import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useAuth } from '../context/AuthContext';
import { useSync } from '../context/SyncContext';
import {
  ALLOWED_SMS_TEMPLATE_VARIABLES,
  SmsAttemptRecord,
  SmsDashboardOverview,
  SmsEventType,
  SmsMessageRecord,
} from '../types';
import {
  DEFAULT_SMS_TEMPLATES,
  estimateSmsSegments,
  renderSmsTemplate,
  validateSmsTemplateVariables,
} from '../utils/smsTemplateUtils';
import {
  MessageSquareText,
  Smartphone,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Clock,
  RefreshCw,
  Search,
  RotateCcw,
  ShieldCheck,
  Building2,
  MapPin,
  Sliders,
  Copy,
  Check,
  FileText,
  Send,
  X,
  Unplug,
  Plus,
  ExternalLink,
  KeyRound,
  Webhook,
  Eye,
  EyeOff,
} from 'lucide-react';
import { ModalPortal } from './ModalPortal';

type SmsCentreTab = 'messages' | 'bulk_arrival' | 'gateway' | 'templates' | 'branch_profile' | 'sender_usage';

const INPUT_CLASS =
  'w-full px-3.5 py-2.5 min-h-[42px] bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl text-sm text-[#101C36] placeholder:text-slate-500 focus:bg-white focus:border-[#2457D6] focus:outline-none focus:ring-3 focus:ring-[#2457D6]/15 transition-all';

const EVENT_LABELS: Record<string, string> = {
  registration: 'Parcel Registration',
  dispatch: 'Parcel Dispatch',
  arrival: 'Destination Arrival',
  bulk_arrival: 'Bulk Arrival Notice',
  collection: 'Parcel Collection',
  test: 'Gateway Test SMS',
};

const STATUS_DISPLAY: Record<string, { label: string; colorClass: string }> = {
  queued: { label: 'Pending (In Queue)', colorClass: 'text-[#B85908]' },
  submitted: { label: 'Submitted to Gateway', colorClass: 'text-[#2457D6]' },
  sent: { label: 'Sent via SIM', colorClass: 'text-emerald-700' },
  delivered: { label: 'Delivered (Confirmed)', colorClass: 'text-emerald-800' },
  failed: { label: 'Failed', colorClass: 'text-rose-700' },
  unknown: { label: 'Unknown Status', colorClass: 'text-amber-800' },
  skipped_invalid_phone: { label: 'Skipped (Invalid Phone)', colorClass: 'text-slate-500' },
};

const SENDER_STATUS_LABELS: Record<string, { label: string; colorClass: string }> = {
  not_submitted: { label: 'Not submitted', colorClass: 'text-slate-600' },
  awaiting_information: { label: 'Awaiting information', colorClass: 'text-[#B85908]' },
  submitted: { label: 'Submitted', colorClass: 'text-[#2457D6]' },
  under_review: { label: 'Under review', colorClass: 'text-[#2457D6]' },
  approved: { label: 'Approved', colorClass: 'text-emerald-700' },
  rejected: { label: 'Rejected', colorClass: 'text-rose-700' },
  suspended: { label: 'Suspended', colorClass: 'text-rose-800' },
};

export const SmsCentreView: React.FC = () => {
  const { user, company } = useAuth();
  const { branches, refreshData } = useSync();

  const canManage = user?.role === 'admin' || user?.role === 'manager' || !!user?.permissions?.canManageSettings;
  const canEdit = canManage || !!user?.permissions?.canEdit;

  const [activeTab, setActiveTab] = useState<SmsCentreTab>('messages');
  const [overview, setOverview] = useState<SmsDashboardOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [bannerMsg, setBannerMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Messages filter & pagination state
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [eventFilter, setEventFilter] = useState<string>('all');
  const [branchFilter, setBranchFilter] = useState<string>(
    !user?.permissions?.canAccessAllBranches && user?.branchId ? user.branchId : 'all'
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [page, setPage] = useState(1);
  const [messages, setMessages] = useState<SmsMessageRecord[]>([]);
  const [totalMessagesCount, setTotalMessagesCount] = useState(0);
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [retryingBusy, setRetryingBusy] = useState(false);

  // Attempts audit modal
  const [inspectMessage, setInspectMessage] = useState<SmsMessageRecord | null>(null);
  const [attemptsList, setAttemptsList] = useState<SmsAttemptRecord[]>([]);
  const [attemptsLoading, setAttemptsLoading] = useState(false);

  // STOQWISE SMS Gateway connection modal & controls state
  const [showConnectGatewayModal, setShowConnectGatewayModal] = useState(false);
  const [gatewayApiKeyInput, setGatewayApiKeyInput] = useState('');
  const [gatewayConnectBusy, setGatewayConnectBusy] = useState(false);
  const [gatewaySyncBusy, setGatewaySyncBusy] = useState(false);
  const [gatewayDeviceBusy, setGatewayDeviceBusy] = useState(false);
  const [gatewayDisconnectBusy, setGatewayDisconnectBusy] = useState(false);
  const [webhookSecretValue, setWebhookSecretValue] = useState<string | null>(null);
  const [webhookBusy, setWebhookBusy] = useState(false);

  // Legacy Gateway pairing state (preserved for existing paired gateways)
  const [pairDeviceName, setPairDeviceName] = useState('Dispatch Desk Android Phone');
  const [pairBranchId, setPairBranchId] = useState<string>(user?.branchId || '');
  const [replacesGatewayId, setReplacesGatewayId] = useState<string>('');
  const [pairInitLoading, setPairInitLoading] = useState(false);
  const [pairingOutput, setPairingOutput] = useState<{
    pairingCode: string;
    expiresAt: string;
    serverUrl: string;
    pairingUri: string;
    deviceName: string;
  } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Single-number Test SMS state
  const [testPhone, setTestPhone] = useState('');
  const [testName, setTestName] = useState('');
  const [testEventType, setTestEventType] = useState<SmsEventType>('arrival');
  const [testBusy, setTestBusy] = useState(false);

  // Template editor state
  const [selectedTemplateEvent, setSelectedTemplateEvent] = useState<SmsEventType>('registration');
  const [templateDraft, setTemplateDraft] = useState('');
  const [templateActive, setTemplateActive] = useState(true);
  const [previewSampleWithMissingName, setPreviewSampleWithMissingName] = useState(false);
  const [templateSaving, setTemplateSaving] = useState(false);

  // Branch address & phone editor state
  const accessibleBranches = useMemo(() => {
    if (user?.permissions?.canAccessAllBranches) return branches;
    return branches.filter((b) => b.id === user?.branchId);
  }, [branches, user?.permissions?.canAccessAllBranches, user?.branchId]);

  const [editBranchId, setEditBranchId] = useState<string>(user?.branchId || branches[0]?.id || '');
  const [branchAddressInput, setBranchAddressInput] = useState('');
  const [branchPhoneInput, setBranchPhoneInput] = useState('');
  const [branchSaving, setBranchSaving] = useState(false);

  // Sender identity & rate limits state
  const [senderScopeType, setSenderScopeType] = useState<'company' | 'branch'>('company');
  const [senderBranchId, setSenderBranchId] = useState<string>(user?.branchId || branches[0]?.id || '');
  const [senderAddress, setSenderAddress] = useState(company?.address || '');
  const [senderContactName, setSenderContactName] = useState(user?.fullName || '');
  const [senderContactPhone, setSenderContactPhone] = useState(company?.contactPhone || '');
  const [requestedSenderId, setRequestedSenderId] = useState('');
  const [supportingDocName, setSupportingDocName] = useState('');
  const [supportingDocType, setSupportingDocType] = useState('CAC Registration / Authorisation Letter');
  const [senderSubmitting, setSenderSubmitting] = useState(false);

  const [rateLimitInput, setRateLimitInput] = useState(10);
  const [minIntervalInput, setMinIntervalInput] = useState(5);
  const [maxRetriesInput, setMaxRetriesInput] = useState(3);
  const [settingsSaving, setSettingsSaving] = useState(false);

  // Bulk Arrival SMS state (company Android phone + SIM only)
  interface BulkArrivalCandidate {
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
  }
  const [bulkSearch, setBulkSearch] = useState('');
  const [bulkCandidates, setBulkCandidates] = useState<BulkArrivalCandidate[]>([]);
  const [bulkLoading, setBulkLoading] = useState(false);
  const [bulkSelectedIds, setBulkSelectedIds] = useState<string[]>([]);
  const [bulkAddressOverride, setBulkAddressOverride] = useState('');
  const [bulkDefaultAddress, setBulkDefaultAddress] = useState('');
  const [bulkDefaultPhone, setBulkDefaultPhone] = useState('');
  const [bulkCustomTemplate, setBulkCustomTemplate] = useState('');
  const [bulkSkipAlreadyNotified, setBulkSkipAlreadyNotified] = useState(true);
  const [bulkSending, setBulkSending] = useState(false);
  const [bulkLastResult, setBulkLastResult] = useState<{
    queuedCount: number;
    skippedDuplicateCount: number;
    skippedInvalidPhoneCount: number;
    results: Array<{ consignmentId: string; waybillNumber: string; status: string; messageId?: string; reason?: string }>;
  } | null>(null);

  const authHeaders = useMemo(
    () => ({
      'Content-Type': 'application/json',
      'x-user-id': user?.id || '',
      'x-company-id': user?.companyId || '',
    }),
    [user?.id, user?.companyId]
  );

  const loadDashboard = useCallback(async () => {
    if (!user) return;
    try {
      const qs = branchFilter !== 'all' ? `?branchId=${encodeURIComponent(branchFilter)}` : '';
      const res = await fetch(`/api/sms-centre/dashboard${qs}`, { headers: authHeaders });
      const ct = res.headers.get('content-type') || '';
      if (!ct.includes('application/json')) return;
      const data = await res.json();
      if (res.ok && data.success) {
        setOverview(data);
        setRateLimitInput(data.settings.rateLimitPerMinute);
        setMinIntervalInput(data.settings.minIntervalSeconds);
        setMaxRetriesInput(data.settings.maxRetries);
      }
    } catch (err) {
      console.error('Failed to load SMS Centre dashboard:', err);
    } finally {
      setLoading(false);
    }
  }, [user, branchFilter, authHeaders]);

  const loadMessages = useCallback(async () => {
    if (!user) return;
    setMessagesLoading(true);
    try {
      const params = new URLSearchParams();
      if (statusFilter !== 'all') params.set('status', statusFilter);
      if (eventFilter !== 'all') params.set('eventType', eventFilter);
      if (branchFilter !== 'all') params.set('branchId', branchFilter);
      if (searchQuery.trim()) params.set('search', searchQuery.trim());
      params.set('page', String(page));
      params.set('pageSize', '15');

      const res = await fetch(`/api/sms-centre/messages?${params.toString()}`, { headers: authHeaders });
      const ct = res.headers.get('content-type') || '';
      if (!ct.includes('application/json')) return;
      const data = await res.json();
      if (res.ok && data.success) {
        setMessages(data.messages || []);
        setTotalMessagesCount(data.total || 0);
      }
    } catch (err) {
      console.error('Failed to load SMS messages:', err);
    } finally {
      setMessagesLoading(false);
    }
  }, [user, statusFilter, eventFilter, branchFilter, searchQuery, page, authHeaders]);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  useEffect(() => {
    loadMessages();
  }, [loadMessages]);

  const loadBulkCandidates = useCallback(async () => {
    if (!user) return;
    setBulkLoading(true);
    try {
      const params = new URLSearchParams();
      if (branchFilter !== 'all') params.set('branchId', branchFilter);
      if (bulkSearch.trim()) params.set('search', bulkSearch.trim());
      const res = await fetch(`/api/sms-centre/bulk-arrival/candidates?${params.toString()}`, {
        headers: authHeaders,
      });
      const data = await res.json();
      if (res.ok && data.success) {
        const list: BulkArrivalCandidate[] = data.candidates || [];
        setBulkCandidates(list);
        setBulkDefaultAddress(data.branchAddressDefault || '');
        setBulkDefaultPhone(data.branchPhoneDefault || '');
        setBulkSelectedIds((prev) => prev.filter((id) => list.some((c) => c.id === id)));
      }
    } catch (err) {
      console.error('Failed to load bulk arrival candidates:', err);
    } finally {
      setBulkLoading(false);
    }
  }, [user, branchFilter, bulkSearch, authHeaders]);

  useEffect(() => {
    if (activeTab === 'bulk_arrival') {
      loadBulkCandidates();
    }
  }, [activeTab, loadBulkCandidates]);

  useEffect(() => {
    if (!bulkCustomTemplate && overview?.templates) {
      const arrivalTpl = overview.templates.find((t) => t.eventType === 'arrival')?.templateBody || DEFAULT_SMS_TEMPLATES.arrival;
      setBulkCustomTemplate(arrivalTpl);
    }
  }, [overview?.templates, bulkCustomTemplate]);

  // Sync template editor draft when switching selected event
  useEffect(() => {
    const found = overview?.templates.find((t) => t.eventType === selectedTemplateEvent);
    if (found) {
      setTemplateDraft(found.templateBody);
      setTemplateActive(found.isActive);
    } else {
      setTemplateDraft(DEFAULT_SMS_TEMPLATES[selectedTemplateEvent]);
      setTemplateActive(true);
    }
  }, [overview?.templates, selectedTemplateEvent]);

  // Sync selected branch address & phone
  useEffect(() => {
    const chosenId = editBranchId || accessibleBranches[0]?.id || '';
    if (!editBranchId && chosenId) setEditBranchId(chosenId);
    const branch = accessibleBranches.find((b) => b.id === chosenId);
    if (branch) {
      setBranchAddressInput(branch.address || '');
      setBranchPhoneInput(branch.phone || '');
    }
  }, [editBranchId, accessibleBranches]);

  const copyToClipboard = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 2500);
    } catch {
      setBannerMsg({ type: 'error', text: 'Clipboard access blocked. Please select and copy manually.' });
    }
  };

  const handleToggleSetting = async (patch: Record<string, any>) => {
    setSettingsSaving(true);
    setBannerMsg(null);
    try {
      const res = await fetch('/api/sms-centre/settings', {
        method: 'PUT',
        headers: authHeaders,
        body: JSON.stringify(patch),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to update setting.');
      await loadDashboard();
      setBannerMsg({ type: 'success', text: 'SMS Centre configuration updated.' });
    } catch (err: any) {
      setBannerMsg({ type: 'error', text: err.message });
    } finally {
      setSettingsSaving(false);
    }
  };

  const handleSaveTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    setBannerMsg(null);
    const check = validateSmsTemplateVariables(templateDraft);
    if (!check.valid) {
      setBannerMsg({ type: 'error', text: check.error || 'Template contains invalid variables.' });
      return;
    }

    setTemplateSaving(true);
    try {
      const res = await fetch(`/api/sms-centre/templates/${selectedTemplateEvent}`, {
        method: 'PUT',
        headers: authHeaders,
        body: JSON.stringify({ templateBody: templateDraft, isActive: templateActive }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to save template.');
      await loadDashboard();
      setBannerMsg({
        type: 'success',
        text: `Saved ${EVENT_LABELS[selectedTemplateEvent]} template successfully.`,
      });
    } catch (err: any) {
      setBannerMsg({ type: 'error', text: err.message });
    } finally {
      setTemplateSaving(false);
    }
  };

  const handleInitiatePairing = async (e: React.FormEvent) => {
    e.preventDefault();
    setPairInitLoading(true);
    setBannerMsg(null);
    try {
      const res = await fetch('/api/sms-centre/gateways/pair-init', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          deviceName: pairDeviceName.trim(),
          branchId: pairBranchId || undefined,
          replacesGatewayId: replacesGatewayId || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to generate pairing code.');
      setPairingOutput({
        pairingCode: data.pairingCode,
        expiresAt: data.expiresAt,
        serverUrl: data.serverUrl,
        pairingUri: data.pairingUri,
        deviceName: data.gateway.deviceName,
      });
      setReplacesGatewayId('');
      await loadDashboard();
    } catch (err: any) {
      setBannerMsg({ type: 'error', text: err.message });
    } finally {
      setPairInitLoading(false);
    }
  };

  const handleDisconnectGateway = async (gatewayId: string, revokeToken: boolean) => {
    setBannerMsg(null);
    try {
      const res = await fetch(`/api/sms-centre/gateways/${gatewayId}/disconnect`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ revokeToken }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to update gateway.');
      await loadDashboard();
      setBannerMsg({
        type: 'success',
        text: revokeToken
          ? 'Android gateway revoked. Pair a replacement phone when ready.'
          : 'Android gateway marked disconnected.',
      });
    } catch (err: any) {
      setBannerMsg({ type: 'error', text: err.message });
    }
  };

  const handleConnectGateway = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!gatewayApiKeyInput.trim()) return;
    setGatewayConnectBusy(true);
    setBannerMsg(null);
    try {
      const res = await fetch('/api/sms-centre/gateway/connect', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          apiKey: gatewayApiKeyInput.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not verify STOQWISE SMS Gateway API key.');
      setGatewayApiKeyInput('');
      setShowConnectGatewayModal(false);
      await Promise.all([loadDashboard(), loadMessages()]);
      setActiveTab('gateway');
      setBannerMsg({
        type: 'success',
        text: `STOQWISE SMS Gateway connected cleanly (${data.stoqwiseGateway?.devices?.length || 0} Android device(s) loaded).`,
      });
    } catch (err: any) {
      setBannerMsg({ type: 'error', text: err.message });
    } finally {
      setGatewayConnectBusy(false);
    }
  };

  const handleSyncGateway = async () => {
    setGatewaySyncBusy(true);
    setBannerMsg(null);
    try {
      const res = await fetch('/api/sms-centre/gateway/sync', {
        method: 'POST',
        headers: authHeaders,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to sync STOQWISE Gateway devices.');
      await fetch('/api/sms-centre/gateway/sync-statuses', { method: 'POST', headers: authHeaders });
      await Promise.all([loadDashboard(), loadMessages()]);
      setBannerMsg({
        type: 'success',
        text: 'Refreshed STOQWISE Gateway devices and message transmission statuses.',
      });
    } catch (err: any) {
      setBannerMsg({ type: 'error', text: err.message });
    } finally {
      setGatewaySyncBusy(false);
    }
  };

  const handleSelectGatewayDevice = async (deviceId: string) => {
    setGatewayDeviceBusy(true);
    setBannerMsg(null);
    try {
      const res = await fetch('/api/sms-centre/gateway/device', {
        method: 'PUT',
        headers: authHeaders,
        body: JSON.stringify({ deviceId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to select gateway phone.');
      await loadDashboard();
      setBannerMsg({
        type: 'success',
        text: `Active sending phone set to '${data.stoqwiseGateway?.selectedDeviceName || deviceId}'.`,
      });
    } catch (err: any) {
      setBannerMsg({ type: 'error', text: err.message });
    } finally {
      setGatewayDeviceBusy(false);
    }
  };

  const handleDisconnectGatewayAccount = async () => {
    setGatewayDisconnectBusy(true);
    setBannerMsg(null);
    try {
      const res = await fetch('/api/sms-centre/gateway/disconnect', {
        method: 'POST',
        headers: authHeaders,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to disconnect STOQWISE SMS Gateway.');
      setWebhookSecretValue(null);
      await loadDashboard();
      setBannerMsg({
        type: 'success',
        text: 'Disconnected STOQWISE SMS Gateway and removed the encrypted API key from STOQWISE. Queued SMS messages remain safe.',
      });
    } catch (err: any) {
      setBannerMsg({ type: 'error', text: err.message });
    } finally {
      setGatewayDisconnectBusy(false);
    }
  };

  const handleRevealWebhookSecret = async () => {
    if (webhookSecretValue) {
      setWebhookSecretValue(null);
      return;
    }
    setWebhookBusy(true);
    try {
      const res = await fetch('/api/sms-centre/gateway/webhook-secret', { headers: authHeaders });
      const data = await res.json();
      if (res.ok && data.signingSecret) {
        setWebhookSecretValue(data.signingSecret);
      }
    } catch {
      setBannerMsg({ type: 'error', text: 'Unable to load webhook signing secret.' });
    } finally {
      setWebhookBusy(false);
    }
  };

  const handleRotateWebhookSecret = async () => {
    setWebhookBusy(true);
    setBannerMsg(null);
    try {
      const res = await fetch('/api/sms-centre/gateway/webhook-secret/rotate', {
        method: 'POST',
        headers: authHeaders,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to rotate webhook signing secret.');
      setWebhookSecretValue(data.signingSecret);
      await loadDashboard();
      setBannerMsg({
        type: 'success',
        text: 'Webhook signing secret rotated. Re-register or update your webhook secret inside the Gateway Portal if needed.',
      });
    } catch (err: any) {
      setBannerMsg({ type: 'error', text: err.message });
    } finally {
      setWebhookBusy(false);
    }
  };

  const handleRegisterGatewayWebhook = async () => {
    setWebhookBusy(true);
    setBannerMsg(null);
    try {
      const res = await fetch('/api/sms-centre/gateway/register-webhook', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({}),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not register callback webhook automatically.');
      await loadDashboard();
      setBannerMsg({
        type: 'success',
        text: 'STOQWISE Gateway webhook registered cleanly for live transmission status callbacks.',
      });
    } catch (err: any) {
      setBannerMsg({ type: 'error', text: err.message });
    } finally {
      setWebhookBusy(false);
    }
  };

  const handleSendTestSms = async (e: React.FormEvent) => {
    e.preventDefault();
    setTestBusy(true);
    setBannerMsg(null);
    try {
      const res = await fetch('/api/sms-centre/test-sms', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          recipientPhone: testPhone.trim(),
          recipientName: testName.trim(),
          eventType: testEventType,
          branchId: branchFilter !== 'all' ? branchFilter : user?.branchId,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to send test SMS.');
      setTestPhone('');
      await Promise.all([loadDashboard(), loadMessages()]);
      const st = data.message?.status;
      setBannerMsg({
        type: 'success',
        text:
          st === 'submitted'
            ? `Test SMS submitted to STOQWISE SMS Gateway (Job ${data.message?.providerBatchId || 'created'}). Delivery updates automatically once the phone transmits it.`
            : 'Test SMS queued cleanly and will dispatch as soon as your Android phone is online.',
      });
    } catch (err: any) {
      setBannerMsg({ type: 'error', text: err.message });
    } finally {
      setTestBusy(false);
    }
  };

  const handleRetryMessages = async (messageIds?: string[]) => {
    setRetryingBusy(true);
    setBannerMsg(null);
    try {
      const res = await fetch('/api/sms-centre/messages/retry', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify(messageIds ? { messageIds } : {}),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Retry failed.');
      await Promise.all([loadDashboard(), loadMessages()]);
      setBannerMsg({
        type: 'success',
        text:
          data.retriedCount > 0
            ? `Queued ${data.retriedCount} failed SMS message(s) for safe retry.`
            : 'No eligible failed messages to retry (invalid phone numbers and delivered messages are skipped).',
      });
    } catch (err: any) {
      setBannerMsg({ type: 'error', text: err.message });
    } finally {
      setRetryingBusy(false);
    }
  };

  const handleInspectAttempts = async (msg: SmsMessageRecord) => {
    setInspectMessage(msg);
    setAttemptsLoading(true);
    try {
      const res = await fetch(`/api/sms-centre/messages/${msg.id}/attempts`, { headers: authHeaders });
      const data = await res.json();
      setAttemptsList(data.attempts || []);
    } catch {
      setAttemptsList([]);
    } finally {
      setAttemptsLoading(false);
    }
  };

  const handleSaveBranchProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editBranchId) return;
    setBranchSaving(true);
    setBannerMsg(null);
    try {
      const res = await fetch('/api/sms-centre/branch-profile', {
        method: 'PUT',
        headers: authHeaders,
        body: JSON.stringify({
          branchId: editBranchId,
          address: branchAddressInput.trim(),
          phone: branchPhoneInput.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to update branch contact details.');
      await refreshData();
      setBannerMsg({
        type: 'success',
        text: `Updated address and phone for ${data.branch.name}. Existing sender identity approvals remain intact.`,
      });
    } catch (err: any) {
      setBannerMsg({ type: 'error', text: err.message });
    } finally {
      setBranchSaving(false);
    }
  };

  const handleSubmitSenderApplication = async (e: React.FormEvent) => {
    e.preventDefault();
    setSenderSubmitting(true);
    setBannerMsg(null);
    try {
      const docs = supportingDocName.trim()
        ? [
            {
              name: supportingDocName.trim(),
              docType: supportingDocType,
              uploadedAt: new Date().toISOString(),
            },
          ]
        : [];
      const res = await fetch('/api/sms-centre/sender-applications', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          scopeType: senderScopeType,
          branchId: senderScopeType === 'branch' ? senderBranchId : undefined,
          companyAddress: senderAddress.trim(),
          contactPersonName: senderContactName.trim(),
          contactPhone: senderContactPhone.trim(),
          requestedSenderId: requestedSenderId.trim(),
          supportingDocs: docs,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to submit sender identity application.');
      await loadDashboard();
      setSupportingDocName('');
      setBannerMsg({
        type: 'success',
        text: 'Operator sender identity application submitted. Meanwhile, physical SIM transmission remains immediately usable once your Android gateway is paired.',
      });
    } catch (err: any) {
      setBannerMsg({ type: 'error', text: err.message });
    } finally {
      setSenderSubmitting(false);
    }
  };

  const templateValidation = useMemo(() => validateSmsTemplateVariables(templateDraft), [templateDraft]);
  const livePreviewBody = useMemo(() => {
    const activeBranch =
      accessibleBranches.find((b) => b.id === (branchFilter !== 'all' ? branchFilter : user?.branchId)) ||
      accessibleBranches[0];
    return renderSmsTemplate(templateDraft, {
      customer_name: previewSampleWithMissingName ? 'To be collected' : 'Chiamaka Obi',
      company_name: company?.name || 'STOQWISE Carrier Ltd',
      branch_name: activeBranch?.name || 'Lagos Jibowu Terminal',
      waybill_number: '5832A1',
      parcel_description: '3 Cartons of Fabrics',
      destination: 'Abuja Utako',
      branch_address: activeBranch?.address || company?.address || '24 Ikorodu Road, Jibowu, Lagos',
      branch_phone: activeBranch?.phone || company?.contactPhone || '+2348031234567',
      transportation_price: 'NGN 3,000',
      storekeeping_price: 'NGN 500',
      total_amount: 'NGN 3,500',
    });
  }, [templateDraft, previewSampleWithMissingName, accessibleBranches, branchFilter, user?.branchId, company]);

  const livePreviewSegments = useMemo(() => estimateSmsSegments(livePreviewBody), [livePreviewBody]);

  const bulkTemplateValidation = useMemo(
    () => validateSmsTemplateVariables(bulkCustomTemplate || DEFAULT_SMS_TEMPLATES.arrival),
    [bulkCustomTemplate]
  );

  const firstSelectedBulkCandidate = useMemo(() => {
    return bulkCandidates.find((c) => bulkSelectedIds.includes(c.id)) || bulkCandidates[0] || null;
  }, [bulkCandidates, bulkSelectedIds]);

  const bulkPreviewText = useMemo(() => {
    const tpl = bulkCustomTemplate.trim() || DEFAULT_SMS_TEMPLATES.arrival;
    if (!firstSelectedBulkCandidate) return '';
    const branchRow = accessibleBranches.find((b) => b.id === firstSelectedBulkCandidate.branchId);
    const addr = bulkAddressOverride.trim() || branchRow?.address || bulkDefaultAddress || company?.address || 'Station Office';
    const ph = branchRow?.phone || bulkDefaultPhone || company?.contactPhone || 'Station Desk';
    const wbPaid = firstSelectedBulkCandidate.waybillPaymentStatus === 'paid';
    const skPaid = firstSelectedBulkCandidate.storekeepingPaymentStatus === 'paid';
    const wbPrice = Number(firstSelectedBulkCandidate.waybillPrice || 0);
    const skPrice = Number(firstSelectedBulkCandidate.storekeepingPrice || 0);
    const totalAmt = (wbPaid ? 0 : wbPrice) + (skPaid ? 0 : skPrice);
    return renderSmsTemplate(tpl, {
      customer_name: firstSelectedBulkCandidate.receiverName || 'Valued Customer',
      company_name: company?.name || 'STOQWISE Logistics',
      branch_name: firstSelectedBulkCandidate.branchName || 'Main Station',
      waybill_number: firstSelectedBulkCandidate.code,
      parcel_description: firstSelectedBulkCandidate.description || `${firstSelectedBulkCandidate.remainingCount} parcel(s)`,
      destination: firstSelectedBulkCandidate.branchName || 'Main Station',
      branch_address: addr,
      branch_phone: ph,
      transportation_price: wbPaid ? 'PAID' : wbPrice > 0 ? `NGN ${wbPrice.toLocaleString()}` : 'Not Paid',
      storekeeping_price: skPaid ? 'PAID' : skPrice > 0 ? `NGN ${skPrice.toLocaleString()}` : 'Not Paid',
      total_amount: totalAmt > 0 ? `NGN ${totalAmt.toLocaleString()}` : wbPaid && skPaid ? 'PAID' : 'Station Desk',
    });
  }, [bulkCustomTemplate, firstSelectedBulkCandidate, accessibleBranches, bulkAddressOverride, bulkDefaultAddress, bulkDefaultPhone, company]);

  const handleToggleBulkSelect = (id: string) => {
    setBulkSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleSelectAllBulkEligible = () => {
    const eligible = bulkCandidates.filter(
      (c) => c.phoneValid && (!bulkSkipAlreadyNotified || c.alreadyNotifiedCount === 0)
    );
    if (eligible.length > 0 && eligible.every((c) => bulkSelectedIds.includes(c.id))) {
      setBulkSelectedIds([]);
    } else {
      setBulkSelectedIds(eligible.map((c) => c.id));
    }
  };

  const handleSendBulkArrival = async () => {
    if (bulkSelectedIds.length === 0) {
      setBannerMsg({ type: 'error', text: 'Select at least one arrived parcel to notify.' });
      return;
    }
    if (!bulkTemplateValidation.valid) {
      setBannerMsg({ type: 'error', text: bulkTemplateValidation.error || 'Invalid template variables.' });
      return;
    }
    setBulkSending(true);
    setBannerMsg(null);
    setBulkLastResult(null);
    try {
      const res = await fetch('/api/sms-centre/bulk-arrival/send', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          branchId: branchFilter !== 'all' ? branchFilter : undefined,
          consignmentIds: bulkSelectedIds,
          branchAddressOverride: bulkAddressOverride.trim() || undefined,
          customTemplate: bulkCustomTemplate.trim() || undefined,
          skipAlreadyNotified: bulkSkipAlreadyNotified,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to dispatch bulk arrival SMS.');
      }
      setBulkLastResult({
        queuedCount: data.queuedCount || 0,
        skippedDuplicateCount: data.skippedDuplicateCount || 0,
        skippedInvalidPhoneCount: data.skippedInvalidPhoneCount || 0,
        results: data.results || [],
      });
      setBulkSelectedIds([]);
      setBannerMsg({
        type: 'success',
        text: `Queued ${data.queuedCount || 0} personalised arrival SMS message(s) via your company Android SIM gateway.`,
      });
      await Promise.all([loadBulkCandidates(), loadDashboard(), loadMessages()]);
    } catch (err: any) {
      setBannerMsg({ type: 'error', text: err.message });
    } finally {
      setBulkSending(false);
    }
  };

  if (loading || !overview) {
    return (
      <div className="bg-white rounded-2xl border border-[#DCE6FA] p-12 text-center">
        <div className="w-8 h-8 mx-auto rounded-full border-3 border-[#EEF4FF] border-t-[#2457D6] animate-spin" />
        <p className="text-xs font-semibold text-slate-600 mt-3">Loading STOQWISE SMS Centre...</p>
      </div>
    );
  }

  const { settings, checklist, stoqwiseGateway, gateways, stats, senderApplications } = overview;
  const connectedLegacyCount = gateways.filter((g) => g.effectiveOnline && g.status === 'connected').length;
  const selectedGwDevice =
    stoqwiseGateway?.devices.find((d) => d.id === stoqwiseGateway.selectedDeviceId) ||
    stoqwiseGateway?.devices.find((d) => d.status !== 'paused' && d.online);
  const gatewayActive = stoqwiseGateway?.connectionStatus === 'connected' && stoqwiseGateway?.hasApiKey;

  return (
    <div className="space-y-6">
      {/* Header Bar */}
      <div className="bg-white rounded-2xl border border-[#DCE6FA] p-5 sm:p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="text-xl font-bold text-[#101C36] tracking-tight">STOQWISE SMS Centre</h1>
            <span
              className={`text-xs font-bold tabular-nums ${
                gatewayActive
                  ? selectedGwDevice?.online
                    ? 'text-emerald-700'
                    : 'text-[#B85908]'
                  : stoqwiseGateway?.connectionStatus === 'error'
                  ? 'text-rose-700'
                  : connectedLegacyCount > 0
                  ? 'text-emerald-700'
                  : 'text-[#B85908]'
              }`}
            >
              {gatewayActive
                ? `· Gateway Connected (${selectedGwDevice?.name || `${stoqwiseGateway.devices.length} device`})`
                : stoqwiseGateway?.connectionStatus === 'error'
                ? '· Gateway Connection Error'
                : connectedLegacyCount > 0
                ? `· ${connectedLegacyCount} Legacy Gateway Connected`
                : '· Gateway Not Connected'}
            </span>
          </div>
          <p className="text-xs text-slate-600 max-w-2xl">
            STOQWISE generates, templates, queues, and tracks parcel SMS notifications, while delivering each message through your company&apos;s own STOQWISE SMS Gateway account and paired Android SIM phone.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {canManage && (
            <button
              type="button"
              disabled={settingsSaving}
              onClick={() => handleToggleSetting({ smsEnabled: !settings.smsEnabled })}
              className={`px-4 py-2.5 min-h-[42px] rounded-xl text-xs font-bold whitespace-nowrap cursor-pointer transition-colors ${
                settings.smsEnabled
                  ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                  : 'bg-[#101C36] hover:bg-[#1B2F5A] text-white'
              }`}
            >
              {settings.smsEnabled ? 'SMS Automation Enabled' : 'Enable SMS Automation'}
            </button>
          )}
          <a
            href="/gateway"
            className="inline-flex items-center gap-1.5 px-3.5 py-2.5 min-h-[42px] rounded-xl border border-[#C5D6F5] bg-[#EEF4FF] hover:bg-[#DCE6FA] text-[#2457D6] text-xs font-bold whitespace-nowrap"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            <span>Gateway Portal</span>
          </a>
          <button
            type="button"
            onClick={() => {
              if (!gatewayActive && canManage) {
                setShowConnectGatewayModal(true);
              } else {
                setActiveTab('gateway');
              }
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 min-h-[42px] rounded-xl bg-[#2457D6] hover:bg-[#1D46B8] text-white text-xs font-bold whitespace-nowrap cursor-pointer"
          >
            <Smartphone className="w-4 h-4" />
            <span>{gatewayActive ? 'Manage Gateway' : 'Connect SMS Gateway'}</span>
          </button>
        </div>
      </div>

      {bannerMsg && (
        <div
          className={`p-3.5 rounded-2xl border text-xs flex items-center justify-between gap-3 ${
            bannerMsg.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          <div className="flex items-center gap-2 font-semibold">
            {bannerMsg.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
            )}
            <span>{bannerMsg.text}</span>
          </div>
          <button type="button" onClick={() => setBannerMsg(null)} className="p-1 cursor-pointer">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Activation Checklist + Automatic Event Toggles */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7 bg-white rounded-2xl border border-[#DCE6FA] p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-[#101C36] flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-[#2457D6]" />
              <span>Company SMS Gateway Activation Checklist</span>
            </h2>
            <span
              className={`text-xs font-bold ${
                checklist.readyForAutomaticSending ? 'text-emerald-700' : 'text-[#B85908]'
              }`}
            >
              {checklist.readyForAutomaticSending ? 'Ready to Transmit' : 'Setup Incomplete'}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
            {[
              { ok: checklist.companyAccountExists, label: '1. Company account verified' },
              { ok: checklist.smsAccessEnabled, label: '2. Company SMS automation enabled' },
              {
                ok: checklist.stoqwiseGatewayConnected,
                label: checklist.stoqwiseGatewayConnected
                  ? `3. Gateway connected (${stoqwiseGateway?.apiKeyMasked || 'verified'})`
                  : '3. Connect your STOQWISE Gateway API key',
              },
              {
                ok: checklist.stoqwiseDeviceSelected && checklist.androidGatewayOnline,
                label: checklist.androidGatewayOnline
                  ? `4. Android SIM device online (${selectedGwDevice?.name || 'Active'})`
                  : checklist.stoqwiseDeviceSelected
                  ? '4. Selected Android device offline'
                  : '4. Pair & select Android Gateway phone',
              },
              { ok: checklist.simServiceAvailable, label: '5. Active SIM gateway ready for SMS' },
              { ok: checklist.testSmsSucceeded, label: '6. Test SMS confirmed sent' },
            ].map((item) => (
              <div
                key={item.label}
                className="flex items-center gap-2 px-3 py-2 rounded-xl bg-[#EEF4FF]/60 border border-[#DCE6FA]"
              >
                {item.ok ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                ) : (
                  <Clock className="w-4 h-4 text-slate-400 shrink-0" />
                )}
                <span className={item.ok ? 'font-semibold text-[#101C36]' : 'text-slate-600'}>{item.label}</span>
              </div>
            ))}
          </div>
          <p className="text-[11px] text-slate-500">
            Each transport company connects its own STOQWISE SMS Gateway account and Android SIM phone. No keys, devices, or quotas are ever shared across companies.
          </p>
        </div>

        {/* Automatic Parcel Lifecycle Triggers */}
        <div className="lg:col-span-5 bg-white rounded-2xl border border-[#DCE6FA] p-5 space-y-3">
          <h2 className="text-sm font-bold text-[#101C36]">Automatic Parcel Event Triggers</h2>
          <p className="text-xs text-slate-500">
            Messages generate automatically only when these real parcel workflow events occur.
          </p>
          <div className="space-y-2 text-xs">
            {[
              { key: 'triggerOnRegistration', label: '1. Parcel Registration / Custody Intake', val: settings.triggerOnRegistration },
              { key: 'triggerOnDispatch', label: '2. Parcel Dispatch', val: settings.triggerOnDispatch },
              { key: 'triggerOnArrival', label: '3. Arrival at Destination Branch', val: settings.triggerOnArrival },
              { key: 'triggerOnCollection', label: '4. Parcel Collection / Partial Pickup', val: settings.triggerOnCollection },
            ].map((t) => (
              <label
                key={t.key}
                className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl border border-[#DCE6FA] bg-[#F5F8FF] cursor-pointer"
              >
                <span className="font-semibold text-[#101C36]">{t.label}</span>
                <input
                  type="checkbox"
                  disabled={!canManage || settingsSaving}
                  checked={t.val}
                  onChange={(e) => handleToggleSetting({ [t.key]: e.target.checked })}
                  className="w-4 h-4 accent-[#2457D6] cursor-pointer"
                />
              </label>
            ))}
          </div>
        </div>
      </div>

      {/* 5 Interactive Summary Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3.5 tabular-nums">
        {[
          { key: 'all', label: 'Total Messages', count: stats.totalMessages, accent: 'text-[#101C36]' },
          { key: 'pending', label: 'Pending / Submitted', count: stats.pendingCount, accent: 'text-[#B85908]' },
          { key: 'sent', label: 'Sent (SIM Confirmed)', count: stats.sentCount, accent: 'text-[#2457D6]' },
          { key: 'delivered', label: 'Delivered (Confirmed)', count: stats.deliveredCount, accent: 'text-emerald-700' },
          { key: 'failed', label: 'Failed / Uncertain', count: stats.failedCount, accent: 'text-rose-700' },
        ].map((card) => {
          const isSelected = statusFilter === card.key && activeTab === 'messages';
          return (
            <button
              key={card.key}
              type="button"
              onClick={() => {
                setStatusFilter(card.key);
                setPage(1);
                setActiveTab('messages');
              }}
              className={`text-left p-4 rounded-2xl border transition-all cursor-pointer ${
                isSelected
                  ? 'bg-[#EEF4FF] border-[#2457D6] ring-2 ring-[#2457D6]/15'
                  : 'bg-white border-[#DCE6FA] hover:border-[#2457D6]/50'
              }`}
            >
              <span className="text-[11px] font-semibold text-slate-600 block">{card.label}</span>
              <span className={`text-2xl font-bold mt-1 block ${card.accent}`}>{card.count.toLocaleString()}</span>
            </button>
          );
        })}
      </div>

      {/* Sub-navigation Tabs */}
      <div className="bg-white p-1.5 rounded-2xl border border-[#DCE6FA] flex flex-wrap gap-1">
        {[
          { id: 'messages' as SmsCentreTab, label: 'Messages & Logs', icon: MessageSquareText },
          { id: 'bulk_arrival' as SmsCentreTab, label: 'Bulk Arrival SMS', icon: Send },
          { id: 'gateway' as SmsCentreTab, label: 'Gateway Connection', icon: Smartphone },
          { id: 'templates' as SmsCentreTab, label: 'Templates & Preview', icon: FileText },
          { id: 'branch_profile' as SmsCentreTab, label: 'Branch Address & Phone', icon: MapPin },
          { id: 'sender_usage' as SmsCentreTab, label: 'Sender Identity & Limits', icon: Sliders },
        ].map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold cursor-pointer whitespace-nowrap transition-colors ${
                active ? 'bg-[#101C36] text-white' : 'text-slate-600 hover:bg-[#EEF4FF] hover:text-[#101C36]'
              }`}
            >
              <Icon className={`w-3.5 h-3.5 ${active ? 'text-[#FF922E]' : 'text-[#2457D6]'}`} />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* TAB 1: MESSAGES LOG */}
      {activeTab === 'messages' && (
        <div className="bg-white rounded-2xl border border-[#DCE6FA] overflow-hidden">
          <div className="p-4 border-b border-[#DCE6FA] flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5 flex-1">
              <div className="relative flex-1 min-w-[210px] max-w-sm">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-3 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setPage(1);
                  }}
                  placeholder="Search waybill, customer, phone, text..."
                  className={`${INPUT_CLASS} pl-9`}
                />
              </div>

              <select
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value);
                  setPage(1);
                }}
                className="px-3 py-2 min-h-[42px] rounded-xl border border-[#C5D6F5] bg-[#EEF4FF] text-xs font-semibold text-[#101C36]"
              >
                <option value="all">All Statuses</option>
                <option value="pending">Pending</option>
                <option value="sent">Sent</option>
                <option value="delivered">Delivered</option>
                <option value="failed">Failed / Unknown</option>
                <option value="skipped_invalid_phone">Skipped (Invalid Phone)</option>
              </select>

              <select
                value={eventFilter}
                onChange={(e) => {
                  setEventFilter(e.target.value);
                  setPage(1);
                }}
                className="px-3 py-2 min-h-[42px] rounded-xl border border-[#C5D6F5] bg-[#EEF4FF] text-xs font-semibold text-[#101C36]"
              >
                <option value="all">All Message Types</option>
                <option value="registration">Parcel Registration</option>
                <option value="dispatch">Parcel Dispatch</option>
                <option value="arrival">Destination Arrival</option>
                <option value="bulk_arrival">Bulk Arrival Notice</option>
                <option value="collection">Parcel Collection</option>
                <option value="test">Gateway Test SMS</option>
              </select>

              {user?.permissions?.canAccessAllBranches && (
                <select
                  value={branchFilter}
                  onChange={(e) => {
                    setBranchFilter(e.target.value);
                    setPage(1);
                  }}
                  className="px-3 py-2 min-h-[42px] rounded-xl border border-[#C5D6F5] bg-[#EEF4FF] text-xs font-semibold text-[#101C36]"
                >
                  <option value="all">All Branches</option>
                  {branches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div className="flex items-center gap-2 shrink-0 flex-wrap">
              <button
                type="button"
                onClick={() => {
                  loadDashboard();
                  loadMessages();
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-xl border border-[#C5D6F5] bg-white hover:bg-[#EEF4FF] text-xs font-bold text-[#101C36] cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5 text-[#2457D6]" />
                <span>Refresh</span>
              </button>

              {gatewayActive && (
                <button
                  type="button"
                  disabled={gatewaySyncBusy}
                  onClick={handleSyncGateway}
                  className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-xl border border-[#C5D6F5] bg-[#EEF4FF] hover:bg-[#DCE6FA] text-xs font-bold text-[#2457D6] cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${gatewaySyncBusy ? 'animate-spin' : ''}`} />
                  <span>{gatewaySyncBusy ? 'Syncing...' : 'Sync Gateway'}</span>
                </button>
              )}

              {canEdit && stats.failedCount > 0 && (
                <button
                  type="button"
                  disabled={retryingBusy}
                  onClick={() => handleRetryMessages()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-xl bg-[#FF922E] hover:bg-[#EA7C17] text-[#101C36] text-xs font-bold cursor-pointer whitespace-nowrap"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>{retryingBusy ? 'Retrying...' : `Retry Failed (${stats.failedCount})`}</span>
                </button>
              )}
            </div>
          </div>

          {messagesLoading ? (
            <div className="p-10 text-center text-xs text-slate-500">Loading SMS records...</div>
          ) : messages.length === 0 ? (
            <div className="p-12 text-center space-y-2">
              <MessageSquareText className="w-8 h-8 text-slate-300 mx-auto" />
              <p className="text-sm font-bold text-[#101C36]">No SMS messages recorded yet</p>
              <p className="text-xs text-slate-500 max-w-md mx-auto">
                Enable SMS Automation, pair your company Android phone, and personalised SMS notifications will appear here automatically when parcels are registered, dispatched, arrive, or are collected.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-[#EEF4FF] border-b border-[#DCE6FA] text-[11px] font-bold uppercase tracking-wider text-[#2D3B55]">
                    <th className="py-3 px-4">Customer</th>
                    <th className="py-3 px-3">Waybill · Type</th>
                    <th className="py-3 px-3">Company · Branch</th>
                    <th className="py-3 px-4 min-w-[260px]">Message Content</th>
                    <th className="py-3 px-3">Date &amp; Time</th>
                    <th className="py-3 px-3">Status &amp; Failure Reason</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EEF4FF]">
                  {messages.map((m) => {
                    const statusMeta = STATUS_DISPLAY[m.status] || { label: m.status, colorClass: 'text-slate-700' };
                    const canRetryOne = canEdit && (m.status === 'failed' || m.status === 'unknown');
                    return (
                      <tr key={m.id} className="hover:bg-[#F5F8FF] align-top">
                        <td className="py-3 px-4">
                          <p className="font-bold text-[#101C36]">{m.recipientName || 'Receiver'}</p>
                          <p className="font-mono text-slate-600 tabular-nums mt-0.5">{m.recipientPhone || 'Missing'}</p>
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          <p className="font-mono font-bold text-[#2457D6]">{m.waybillNumber}</p>
                          <p className="text-slate-600 mt-0.5">{EVENT_LABELS[m.eventType] || m.eventType}</p>
                        </td>
                        <td className="py-3 px-3">
                          <p className="font-semibold text-[#101C36]">{m.companyName || company?.name}</p>
                          <p className="text-slate-500 mt-0.5">{m.branchName || 'Main Terminal'}</p>
                        </td>
                        <td className="py-3 px-4">
                          <p className="text-slate-700 leading-relaxed max-w-md">{m.renderedContent}</p>
                          <p className="text-[11px] text-slate-400 mt-1 tabular-nums">
                            {m.estimatedSegments} segment{m.estimatedSegments === 1 ? '' : 's'}
                            {m.gatewayDeviceName ? ` · via ${m.gatewayDeviceName}` : ''}
                            {m.providerBatchId ? ` · Job ${m.providerBatchId}` : ''}
                          </p>
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap tabular-nums text-slate-600">
                          <p>{new Date(m.createdAt).toLocaleDateString()}</p>
                          <p className="text-[11px] text-slate-400">{new Date(m.createdAt).toLocaleTimeString()}</p>
                        </td>
                        <td className="py-3 px-3">
                          <p className={`font-bold ${statusMeta.colorClass}`}>{statusMeta.label}</p>
                          <p className="text-[11px] text-slate-500 tabular-nums mt-0.5">
                            Attempts: {m.attemptCount}/{m.maxRetries}
                          </p>
                          {m.failureReason && (
                            <p className="text-[11px] text-rose-700 mt-1 max-w-[220px]">{m.failureReason}</p>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap space-x-1.5">
                          <button
                            type="button"
                            onClick={() => handleInspectAttempts(m)}
                            className="px-2.5 py-1.5 rounded-lg bg-[#EEF4FF] hover:bg-[#DCE6FA] text-[#101C36] font-semibold cursor-pointer"
                          >
                            Log
                          </button>
                          {canRetryOne && (
                            <button
                              type="button"
                              disabled={retryingBusy}
                              onClick={() => handleRetryMessages([m.id])}
                              className="px-2.5 py-1.5 rounded-lg bg-[#FF922E] hover:bg-[#EA7C17] text-[#101C36] font-bold cursor-pointer"
                            >
                              Retry
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {totalMessagesCount > 15 && (
            <div className="px-4 py-3 border-t border-[#DCE6FA] flex items-center justify-between text-xs tabular-nums">
              <span className="text-slate-600">
                Showing {(page - 1) * 15 + 1}–{Math.min(page * 15, totalMessagesCount)} of {totalMessagesCount}
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="px-3 py-1.5 rounded-lg border border-[#C5D6F5] bg-white disabled:opacity-40 font-semibold cursor-pointer"
                >
                  Previous
                </button>
                <button
                  type="button"
                  disabled={page * 15 >= totalMessagesCount}
                  onClick={() => setPage((p) => p + 1)}
                  className="px-3 py-1.5 rounded-lg border border-[#C5D6F5] bg-white disabled:opacity-40 font-semibold cursor-pointer"
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB: BULK ARRIVAL SMS (COMPANY ANDROID PHONE + SIM ONLY) */}
      {activeTab === 'bulk_arrival' && (
        <div className="space-y-5">
          <div className="bg-white rounded-2xl border border-[#DCE6FA] p-5 space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-[#101C36]">
                  Bulk Arrival SMS Dispatch (Company Phone &amp; SIM Only)
                </h2>
                <p className="text-xs text-slate-600 mt-0.5">
                  Notify arrived parcels still in store in one batch. Each SMS is sent directly from your company&apos;s paired Android SIM gateway with the receiver&apos;s exact unique waybill number and pickup address.
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={loadBulkCandidates}
                  disabled={bulkLoading}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#C5D6F5] bg-[#EEF4FF] hover:bg-[#DCE6FA] text-xs font-bold text-[#101C36] cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 text-[#2457D6] ${bulkLoading ? 'animate-spin' : ''}`} />
                  <span>Refresh Arrived Parcels</span>
                </button>
              </div>
            </div>

            {!gatewayActive && connectedLegacyCount === 0 && (
              <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold">
                  Connect and pair your company Android phone &amp; SIM first before dispatching bulk arrival SMS.
                </span>
                <button
                  type="button"
                  onClick={() => setActiveTab('gateway')}
                  className="px-3 py-1.5 rounded-lg bg-[#101C36] text-white font-bold cursor-pointer"
                >
                  Open Gateway Setup
                </button>
              </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
              {/* Left 7 Cols: Arrived Parcels Selection Table */}
              <div className="lg:col-span-7 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2.5">
                  <div className="relative flex-1 min-w-[200px]">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-3 pointer-events-none" />
                    <input
                      type="text"
                      value={bulkSearch}
                      onChange={(e) => setBulkSearch(e.target.value)}
                      placeholder="Filter arrived parcels by code, receiver, phone..."
                      className={`${INPUT_CLASS} pl-9`}
                    />
                  </div>
                  <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#101C36] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={bulkSkipAlreadyNotified}
                      onChange={(e) => setBulkSkipAlreadyNotified(e.target.checked)}
                      className="w-4 h-4 accent-[#2457D6]"
                    />
                    <span>Skip already notified</span>
                  </label>
                  <button
                    type="button"
                    onClick={handleSelectAllBulkEligible}
                    className="px-3 py-2 rounded-xl border border-[#C5D6F5] bg-[#EEF4FF] hover:bg-[#DCE6FA] text-xs font-bold text-[#2457D6] cursor-pointer"
                  >
                    Select / Deselect Eligible
                  </button>
                </div>

                <div className="border border-[#DCE6FA] rounded-2xl overflow-hidden">
                  {bulkLoading ? (
                    <div className="p-8 text-center text-xs text-slate-500">Loading arrived parcels in store...</div>
                  ) : bulkCandidates.length === 0 ? (
                    <div className="p-8 text-center text-xs text-slate-500">
                      No arrived parcels with remaining stock match your current filter.
                    </div>
                  ) : (
                    <div className="max-h-[420px] overflow-y-auto divide-y divide-[#EEF4FF]">
                      {bulkCandidates.map((c) => {
                        const checked = bulkSelectedIds.includes(c.id);
                        const disabledRow = !c.phoneValid || (bulkSkipAlreadyNotified && c.alreadyNotifiedCount > 0);
                        return (
                          <label
                            key={c.id}
                            className={`flex items-start gap-3 p-3.5 text-xs transition-colors ${
                              disabledRow ? 'bg-slate-50/70 opacity-75' : 'hover:bg-[#EEF4FF]/50 cursor-pointer'
                            }`}
                          >
                            <input
                              type="checkbox"
                              disabled={!c.phoneValid}
                              checked={checked}
                              onChange={() => handleToggleBulkSelect(c.id)}
                              className="mt-1 w-4 h-4 accent-[#2457D6]"
                            />
                            <div className="flex-1 min-w-0">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex items-center gap-2">
                                  <span className="font-mono font-bold text-[#2457D6]">{c.code}</span>
                                  <span className="font-bold text-[#101C36]">{c.receiverName}</span>
                                </div>
                                <span className="font-semibold text-slate-600 tabular-nums">
                                  {c.remainingCount}/{c.parcelCount} left · {c.branchName}
                                </span>
                              </div>
                              <div className="flex flex-wrap items-center gap-2 mt-1">
                                <span className={`font-mono ${c.phoneValid ? 'text-slate-700' : 'text-rose-700 font-semibold'}`}>
                                  {c.receiverPhone || 'No receiver phone'}
                                </span>
                                {!c.phoneValid && (
                                  <span className="text-[11px] text-rose-600">({c.phoneError || 'Invalid phone'})</span>
                                )}
                                {c.alreadyNotifiedCount > 0 && (
                                  <span className="text-[11px] font-semibold text-emerald-700">
                                    · Notified {c.alreadyNotifiedCount}× ({c.lastNotifiedStatus || 'sent'})
                                  </span>
                                )}
                              </div>
                              {c.description && (
                                <p className="text-[11px] text-slate-500 mt-0.5 truncate">{c.description}</p>
                              )}
                            </div>
                          </label>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>

              {/* Right 5 Cols: Address Override, Message Body, Live Preview & Send */}
              <div className="lg:col-span-5 bg-[#F5F8FF] border border-[#DCE6FA] rounded-2xl p-4 space-y-3.5">
                <div>
                  <label className="block text-xs font-bold text-[#101C36] mb-1">
                    Pickup Branch Address Override (Optional)
                  </label>
                  <input
                    type="text"
                    value={bulkAddressOverride}
                    onChange={(e) => setBulkAddressOverride(e.target.value)}
                    placeholder={bulkDefaultAddress || 'Uses branch/company station address'}
                    className={`${INPUT_CLASS} bg-white`}
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-xs font-bold text-[#101C36]">Arrival SMS Template</label>
                    <button
                      type="button"
                      onClick={() => setBulkCustomTemplate(DEFAULT_SMS_TEMPLATES.arrival)}
                      className="text-[11px] font-semibold text-[#2457D6] hover:underline cursor-pointer"
                    >
                      Reset Default
                    </button>
                  </div>
                  <textarea
                    rows={4}
                    value={bulkCustomTemplate}
                    onChange={(e) => setBulkCustomTemplate(e.target.value)}
                    className="w-full p-3 bg-white border border-[#C5D6F5] rounded-xl text-xs text-[#101C36] focus:border-[#2457D6] focus:outline-none"
                  />
                  {!bulkTemplateValidation.valid && (
                    <p className="text-[11px] text-rose-700 font-semibold mt-1">{bulkTemplateValidation.error}</p>
                  )}
                </div>

                {bulkPreviewText && (
                  <div className="space-y-1">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 block">
                      Live Sample Preview ({firstSelectedBulkCandidate?.code})
                    </span>
                    <div className="p-3 rounded-xl bg-white border border-[#C5D6F5] text-xs text-[#101C36] leading-relaxed whitespace-pre-wrap">
                      {bulkPreviewText}
                    </div>
                  </div>
                )}

                <button
                  type="button"
                  disabled={bulkSending || bulkSelectedIds.length === 0 || !bulkTemplateValidation.valid || !canEdit}
                  onClick={handleSendBulkArrival}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-[#2457D6] hover:bg-[#1D46B8] disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
                >
                  <Send className="w-4 h-4" />
                  <span>
                    {bulkSending
                      ? 'Queueing via Android SIM...'
                      : `Send Bulk Arrival SMS (${bulkSelectedIds.length} Selected)`}
                  </span>
                </button>

                {bulkLastResult && (
                  <div className="p-3 rounded-xl bg-white border border-emerald-200 text-xs space-y-1">
                    <p className="font-bold text-emerald-800">
                      Batch Summary: {bulkLastResult.queuedCount} queued · {bulkLastResult.skippedDuplicateCount} duplicate skipped · {bulkLastResult.skippedInvalidPhoneCount} invalid phone skipped
                    </p>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: STOQWISE SMS GATEWAY CONNECTION & DEVICE SETUP */}
      {activeTab === 'gateway' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Left Column: Gateway API Key Onboarding & Test SMS */}
            <div className="lg:col-span-5 space-y-5">
              <div className="bg-white rounded-2xl border border-[#DCE6FA] p-5 space-y-4">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h2 className="text-base font-bold text-[#101C36] flex items-center gap-2">
                      <KeyRound className="w-4 h-4 text-[#2457D6]" />
                      <span>STOQWISE SMS Gateway Connection</span>
                    </h2>
                    <p className="text-xs text-slate-600 mt-0.5">
                      Each company connects its own STOQWISE SMS Gateway API key and Android SIM phone.
                    </p>
                  </div>
                  <a
                    href="/gateway"
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#EEF4FF] hover:bg-[#DCE6FA] text-[11px] font-bold text-[#2457D6] shrink-0"
                  >
                    <span>/gateway</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                </div>

                {/* Current Encrypted Connection Status */}
                <div className="p-3.5 rounded-xl bg-[#F5F8FF] border border-[#DCE6FA] space-y-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-600">Status</span>
                    <span
                      className={`font-bold capitalize ${
                        gatewayActive
                          ? 'text-emerald-700'
                          : stoqwiseGateway?.connectionStatus === 'error'
                          ? 'text-rose-700'
                          : 'text-[#B85908]'
                      }`}
                    >
                      {stoqwiseGateway?.connectionStatus || 'disconnected'}
                    </span>
                  </div>
                  {stoqwiseGateway?.apiKeyMasked && (
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-600">Stored Key (Encrypted)</span>
                      <span className="font-mono font-bold text-[#101C36]">{stoqwiseGateway.apiKeyMasked}</span>
                    </div>
                  )}
                  {stoqwiseGateway?.selectedDeviceName && (
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-600">Active Phone</span>
                      <span className="font-semibold text-[#101C36]">{stoqwiseGateway.selectedDeviceName}</span>
                    </div>
                  )}
                  {stoqwiseGateway?.lastSyncedAt && (
                    <div className="flex items-center justify-between gap-2 tabular-nums">
                      <span className="font-semibold text-slate-600">Last Synced</span>
                      <span className="text-slate-600">{new Date(stoqwiseGateway.lastSyncedAt).toLocaleString()}</span>
                    </div>
                  )}
                  {stoqwiseGateway?.lastError && (
                    <p className="text-[11px] text-rose-700 font-semibold pt-1 border-t border-rose-100">
                      {stoqwiseGateway.lastError}
                    </p>
                  )}
                </div>

                {/* Official Setup Walkthrough */}
                <div className="p-3.5 rounded-xl bg-[#EEF4FF]/60 border border-[#C5D6F5] space-y-1.5 text-xs text-slate-700">
                  <p className="font-bold text-[#101C36]">Setup Walkthrough</p>
                  <ol className="list-decimal list-inside space-y-1 text-[11px] leading-relaxed">
                    <li>
                      Open your{' '}
                      <a href="/gateway" className="text-[#2457D6] font-bold underline">
                        STOQWISE SMS Gateway Portal (/gateway)
                      </a>{' '}
                      and sign in or create your company&apos;s gateway account.
                    </li>
                    <li>
                      Install the Android Gateway app from{' '}
                      <a href="/gateway/download" className="text-[#2457D6] font-bold underline">
                        /gateway/download
                      </a>{' '}
                      on your station&apos;s Android phone with an active SIM card and pair it.
                    </li>
                    <li>Generate an API key in your Gateway Portal and paste it below. STOQWISE encrypts and never displays your full key again.</li>
                  </ol>
                </div>

                {canManage ? (
                  <form onSubmit={handleConnectGateway} className="space-y-3">
                    <div>
                      <label className="block text-xs font-semibold text-[#101C36] mb-1">
                        {gatewayActive ? 'Replace Gateway API Key' : 'Paste Gateway API Key *'}
                      </label>
                      <input
                        type="password"
                        required
                        autoComplete="off"
                        value={gatewayApiKeyInput}
                        onChange={(e) => setGatewayApiKeyInput(e.target.value)}
                        placeholder="Paste your STOQWISE Gateway API key (sqw_live_...)..."
                        className={`${INPUT_CLASS} font-mono`}
                      />
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="submit"
                        disabled={gatewayConnectBusy}
                        className="flex-1 min-h-[42px] py-2.5 px-4 bg-[#2457D6] hover:bg-[#1D46B8] text-white font-bold text-xs rounded-xl cursor-pointer"
                      >
                        {gatewayConnectBusy
                          ? 'Verifying Key...'
                          : gatewayActive
                          ? 'Verify & Replace Key'
                          : 'Verify & Connect Gateway'}
                      </button>
                      {gatewayActive && (
                        <button
                          type="button"
                          disabled={gatewayDisconnectBusy}
                          onClick={handleDisconnectGatewayAccount}
                          className="inline-flex items-center gap-1 px-3.5 min-h-[42px] rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 font-bold text-xs cursor-pointer"
                        >
                          <Unplug className="w-3.5 h-3.5" />
                          <span>{gatewayDisconnectBusy ? '...' : 'Disconnect'}</span>
                        </button>
                      )}
                    </div>
                  </form>
                ) : (
                  <p className="text-xs text-slate-600 p-3 rounded-xl bg-[#EEF4FF]">
                    Only company administrators or managers can connect or replace the company STOQWISE Gateway API key.
                  </p>
                )}

                {/* Controlled Single-Number Test SMS */}
                {canManage && (
                  <form onSubmit={handleSendTestSms} className="pt-4 border-t border-[#DCE6FA] space-y-3">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-[#101C36]">
                      Send Single Test SMS via Gateway
                    </h3>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <input
                        type="tel"
                        required
                        value={testPhone}
                        onChange={(e) => setTestPhone(e.target.value)}
                        placeholder="Phone e.g. +234803..."
                        className={INPUT_CLASS}
                      />
                      <input
                        type="text"
                        value={testName}
                        onChange={(e) => setTestName(e.target.value)}
                        placeholder="Test Name (optional)"
                        className={INPUT_CLASS}
                      />
                    </div>
                    <div className="flex items-center gap-2">
                      <select
                        value={testEventType}
                        onChange={(e) => setTestEventType(e.target.value as SmsEventType)}
                        className={`${INPUT_CLASS} flex-1`}
                      >
                        <option value="registration">Registration Template</option>
                        <option value="dispatch">Dispatch Template</option>
                        <option value="arrival">Arrival Template</option>
                        <option value="collection">Collection Template</option>
                      </select>
                      <button
                        type="submit"
                        disabled={testBusy}
                        className="inline-flex items-center gap-1.5 px-4 min-h-[42px] rounded-xl bg-[#101C36] hover:bg-[#1B2F5A] text-white text-xs font-bold cursor-pointer whitespace-nowrap"
                      >
                        <Send className="w-3.5 h-3.5 text-[#FF922E]" />
                        <span>{testBusy ? 'Sending...' : 'Send Test SMS'}</span>
                      </button>
                    </div>
                  </form>
                )}
              </div>
            </div>

            {/* Right Column: Gateway Devices & Signed Webhook Config */}
            <div className="lg:col-span-7 space-y-5">
              {/* Devices Selection */}
              <div className="bg-white rounded-2xl border border-[#DCE6FA] overflow-hidden">
                <div className="px-5 py-4 border-b border-[#DCE6FA] flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-bold text-[#101C36]">
                      Paired Android Gateway Phones ({stoqwiseGateway?.devices.length || 0})
                    </h3>
                    <p className="text-xs text-slate-500">
                      Select which paired Android SIM phone dispatches your company&apos;s SMS notifications. SIM slot preferences are configured in your{' '}
                      <a href="/gateway" className="text-[#2457D6] font-semibold underline">
                        Gateway Portal
                      </a>
                      .
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={gatewaySyncBusy || !gatewayActive}
                      onClick={handleSyncGateway}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#EEF4FF] disabled:opacity-50 text-xs font-bold text-[#101C36] cursor-pointer"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 text-[#2457D6] ${gatewaySyncBusy ? 'animate-spin' : ''}`} />
                      <span>Sync Devices</span>
                    </button>
                  </div>
                </div>

                {!gatewayActive || stoqwiseGateway.devices.length === 0 ? (
                  <div className="p-8 text-center space-y-2">
                    <Smartphone className="w-8 h-8 text-slate-300 mx-auto" />
                    <p className="text-sm font-bold text-[#101C36]">
                      {gatewayActive ? 'No Android devices paired in your Gateway Portal yet' : 'Connect STOQWISE SMS Gateway to load devices'}
                    </p>
                    <p className="text-xs text-slate-500 max-w-md mx-auto">
                      {gatewayActive
                        ? 'Install and pair the STOQWISE Android Gateway app on your company phone via /gateway, then click Sync Devices.'
                        : 'Paste your company Gateway API key on the left or click Connect SMS Gateway above.'}
                    </p>
                  </div>
                ) : (
                  <div className="divide-y divide-[#EEF4FF]">
                    {stoqwiseGateway.devices.map((dev) => {
                      const isSelected = stoqwiseGateway.selectedDeviceId === dev.id;
                      const isPaused = dev.status === 'paused';
                      return (
                        <div
                          key={dev.id}
                          className={`p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs ${
                            isSelected ? 'bg-[#EEF4FF]/50' : ''
                          }`}
                        >
                          <div className="space-y-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-bold text-sm text-[#101C36]">{dev.name}</span>
                              <span
                                className={`font-bold ${
                                  isPaused
                                    ? 'text-rose-700'
                                    : dev.online
                                    ? 'text-emerald-700'
                                    : 'text-[#B85908]'
                                }`}
                              >
                                · {isPaused ? 'Paused' : dev.online ? 'Online' : 'Offline'}
                              </span>
                              <span className={`font-semibold ${dev.simAvailable ? 'text-emerald-700' : 'text-amber-700'}`}>
                                · {dev.simAvailable ? 'SIM Ready' : 'No SIM Reported'}
                              </span>
                              {isSelected && <span className="font-bold text-[#2457D6]">· Active in STOQWISE</span>}
                            </div>
                            <p className="text-slate-600 tabular-nums">
                              ID: <span className="font-mono">{dev.id}</span>
                              {dev.model ? ` · ${dev.model}` : ''}
                              {dev.appVersion ? ` · App v${dev.appVersion}` : ''}
                              {typeof dev.batteryLevel === 'number' ? ` · ${dev.batteryLevel}% Battery` : ''}
                            </p>
                            {dev.lastHeartbeatAt && (
                              <p className="text-[11px] text-slate-500 tabular-nums">
                                Last heartbeat: {new Date(dev.lastHeartbeatAt).toLocaleString()}
                              </p>
                            )}
                          </div>

                          {canManage && (
                            <button
                              type="button"
                              disabled={gatewayDeviceBusy || isSelected}
                              onClick={() => handleSelectGatewayDevice(dev.id)}
                              className={`px-3.5 py-2 rounded-xl text-xs font-bold shrink-0 cursor-pointer ${
                                isSelected
                                  ? 'bg-emerald-600 text-white cursor-default'
                                  : 'bg-[#101C36] hover:bg-[#1B2F5A] text-white'
                              }`}
                            >
                              {isSelected ? 'Selected Device' : 'Use This Phone'}
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Webhook Configuration */}
              <div className="bg-white rounded-2xl border border-[#DCE6FA] p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-[#101C36] flex items-center gap-2">
                      <Webhook className="w-4 h-4 text-[#2457D6]" />
                      <span>Signed Delivery Webhook</span>
                    </h3>
                    <p className="text-xs text-slate-500">
                      STOQWISE SMS Gateway signs callbacks with <span className="font-mono">X-Stoqwise-Signature</span> so only verified SIM and delivery status updates are accepted.
                    </p>
                  </div>
                  {canManage && gatewayActive && (
                    <button
                      type="button"
                      disabled={webhookBusy}
                      onClick={handleRegisterGatewayWebhook}
                      className="px-3 py-1.5 rounded-lg bg-[#2457D6] hover:bg-[#1D46B8] text-white text-xs font-bold cursor-pointer"
                    >
                      {stoqwiseGateway.webhookAutoRegistered ? 'Re-Register Webhook' : 'Auto-Register Webhook'}
                    </button>
                  )}
                </div>

                <div className="space-y-2.5 text-xs">
                  <div>
                    <span className="font-semibold text-slate-600 block mb-1">Company Webhook Endpoint URL</span>
                    <div className="flex items-center justify-between gap-2 bg-[#EEF4FF] px-3 py-2 rounded-xl border border-[#C5D6F5]">
                      <span className="font-mono text-[11px] truncate text-[#101C36]">{stoqwiseGateway?.webhookUrl}</span>
                      <button
                        type="button"
                        onClick={() => copyToClipboard('webhookUrl', stoqwiseGateway?.webhookUrl || '')}
                        className="text-[#2457D6] font-bold shrink-0 cursor-pointer"
                      >
                        {copiedKey === 'webhookUrl' ? 'Copied' : 'Copy'}
                      </button>
                    </div>
                  </div>

                  {canManage && (
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={webhookBusy}
                        onClick={handleRevealWebhookSecret}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#F5F8FF] border border-[#DCE6FA] font-semibold text-[#101C36] cursor-pointer"
                      >
                        {webhookSecretValue ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                        <span>{webhookSecretValue ? 'Hide Signing Secret' : 'Show Signing Secret'}</span>
                      </button>
                      <button
                        type="button"
                        disabled={webhookBusy}
                        onClick={handleRotateWebhookSecret}
                        className="px-3 py-1.5 rounded-lg border border-[#C5D6F5] bg-white font-semibold text-[#101C36] cursor-pointer"
                      >
                        Rotate Secret
                      </button>
                      {webhookSecretValue && (
                        <div className="w-full flex items-center justify-between gap-2 bg-[#F5F8FF] px-3 py-2 rounded-xl border border-[#C5D6F5]">
                          <span className="font-mono text-[11px] truncate text-[#101C36]">{webhookSecretValue}</span>
                          <button
                            type="button"
                            onClick={() => copyToClipboard('whSecret', webhookSecretValue)}
                            className="text-[#2457D6] font-bold shrink-0 cursor-pointer"
                          >
                            {copiedKey === 'whSecret' ? 'Copied' : 'Copy'}
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* Legacy Direct Android APK Gateways (Shown only if previously paired) */}
              {gateways.length > 0 && (
                <div className="bg-white rounded-2xl border border-[#DCE6FA] p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                      Legacy Direct APK Gateways ({gateways.length})
                    </h3>
                    {canManage && (
                      <button
                        type="button"
                        onClick={handleInitiatePairing}
                        disabled={pairInitLoading}
                        className="text-xs font-bold text-[#2457D6] cursor-pointer"
                      >
                        Generate Legacy Code
                      </button>
                    )}
                  </div>
                  {pairingOutput && (
                    <div className="p-3 rounded-xl bg-[#EEF4FF] text-xs font-mono font-bold text-[#2457D6]">
                      Pairing Code: {pairingOutput.pairingCode}
                    </div>
                  )}
                  <div className="divide-y divide-[#EEF4FF]">
                    {gateways.map((gw) => (
                      <div key={gw.id} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                        <div>
                          <span className="font-bold text-[#101C36]">{gw.deviceName}</span>
                          <span className="text-slate-500"> · {gw.status.replace('_', ' ')}</span>
                        </div>
                        {canManage && gw.status !== 'replaced' && (
                          <button
                            type="button"
                            onClick={() => handleDisconnectGateway(gw.id, true)}
                            className="text-rose-700 font-bold cursor-pointer"
                          >
                            Revoke
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: TEMPLATE EDITOR & LIVE PREVIEW (NO BULK COMPOSER) */}
      {activeTab === 'templates' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <form onSubmit={handleSaveTemplate} className="lg:col-span-7 bg-white rounded-2xl border border-[#DCE6FA] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-bold text-[#101C36]">Automated Parcel Message Templates</h2>
                <p className="text-xs text-slate-500">
                  Every SMS is generated from approved event templates. Unsupported variables are rejected automatically.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {(['registration', 'dispatch', 'arrival', 'collection'] as SmsEventType[]).map((evt) => (
                <button
                  key={evt}
                  type="button"
                  onClick={() => setSelectedTemplateEvent(evt)}
                  className={`px-3 py-2 rounded-xl text-xs font-bold border cursor-pointer ${
                    selectedTemplateEvent === evt
                      ? 'bg-[#2457D6] text-white border-[#2457D6]'
                      : 'bg-[#EEF4FF] text-[#101C36] border-[#C5D6F5]'
                  }`}
                >
                  {EVENT_LABELS[evt]}
                </button>
              ))}
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="text-xs font-bold text-[#101C36]">
                  Template Content ({EVENT_LABELS[selectedTemplateEvent]})
                </label>
                <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#101C36] cursor-pointer">
                  <input
                    type="checkbox"
                    disabled={!canManage}
                    checked={templateActive}
                    onChange={(e) => setTemplateActive(e.target.checked)}
                    className="w-3.5 h-3.5 accent-[#2457D6]"
                  />
                  <span>Active</span>
                </label>
              </div>
              <textarea
                rows={5}
                disabled={!canManage}
                value={templateDraft}
                onChange={(e) => setTemplateDraft(e.target.value)}
                className="w-full p-3.5 bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl text-sm text-[#101C36] focus:bg-white focus:border-[#2457D6] focus:outline-none"
              />
            </div>

            {!templateValidation.valid && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 font-medium flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <span>{templateValidation.error}</span>
              </div>
            )}

            <div className="space-y-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 block">
                Supported Variables (Click to Insert)
              </span>
              <div className="flex flex-wrap gap-1.5">
                {ALLOWED_SMS_TEMPLATE_VARIABLES.map((v) => (
                  <button
                    key={v}
                    type="button"
                    disabled={!canManage}
                    onClick={() => setTemplateDraft((prev) => `${prev}${prev.endsWith(' ') || !prev ? '' : ' '}{{${v}}}`)}
                    className="px-2.5 py-1 rounded-lg bg-[#EEF4FF] hover:bg-[#DCE6FA] border border-[#C5D6F5] text-[11px] font-mono font-semibold text-[#2457D6] cursor-pointer"
                  >
                    {`{{${v}}}`}
                  </button>
                ))}
              </div>
            </div>

            {canManage && (
              <div className="flex items-center justify-between gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setTemplateDraft(DEFAULT_SMS_TEMPLATES[selectedTemplateEvent])}
                  className="px-3.5 py-2 rounded-xl border border-[#C5D6F5] bg-white text-xs font-semibold text-[#101C36] cursor-pointer"
                >
                  Reset to Default
                </button>
                <button
                  type="submit"
                  disabled={templateSaving || !templateValidation.valid}
                  className="px-5 py-2.5 min-h-[42px] rounded-xl bg-[#2457D6] hover:bg-[#1D46B8] disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
                >
                  {templateSaving ? 'Saving...' : 'Save Approved Template'}
                </button>
              </div>
            )}
          </form>

          {/* Live Preview */}
          <div className="lg:col-span-5 bg-white rounded-2xl border border-[#DCE6FA] p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-[#101C36]">Live Message Preview</h3>
              <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#2457D6] cursor-pointer">
                <input
                  type="checkbox"
                  checked={previewSampleWithMissingName}
                  onChange={(e) => setPreviewSampleWithMissingName(e.target.checked)}
                  className="w-3.5 h-3.5 accent-[#2457D6]"
                />
                <span>Test Missing Name</span>
              </label>
            </div>

            <div className="p-4 rounded-2xl bg-[#EEF4FF] border border-[#C5D6F5] text-sm text-[#101C36] leading-relaxed whitespace-pre-wrap">
              {livePreviewBody || 'Enter template text to preview...'}
            </div>

            <div className="grid grid-cols-3 gap-2.5 text-xs tabular-nums">
              <div className="p-2.5 rounded-xl bg-[#F5F8FF] border border-[#DCE6FA]">
                <span className="text-[11px] text-slate-500 block">Length</span>
                <span className="font-bold text-[#101C36]">{livePreviewSegments.charCount} chars</span>
              </div>
              <div className="p-2.5 rounded-xl bg-[#F5F8FF] border border-[#DCE6FA]">
                <span className="text-[11px] text-slate-500 block">Segments</span>
                <span className="font-bold text-[#2457D6]">{livePreviewSegments.segments} SMS</span>
              </div>
              <div className="p-2.5 rounded-xl bg-[#F5F8FF] border border-[#DCE6FA]">
                <span className="text-[11px] text-slate-500 block">Encoding</span>
                <span className="font-bold text-[#101C36]">{livePreviewSegments.encoding}</span>
              </div>
            </div>

            <p className="text-[11px] text-slate-500 leading-relaxed">
              Prices (<span className="font-mono">{'{{transportation_price}}'}</span>,{' '}
              <span className="font-mono">{'{{storekeeping_price}}'}</span>,{' '}
              <span className="font-mono">{'{{total_amount}}'}</span>) are read directly from each consignment&apos;s saved record. Missing or &ldquo;To be collected&rdquo; receiver names render as <span className="font-semibold text-[#101C36]">&ldquo;Hello,&rdquo;</span> automatically.
            </p>
          </div>
        </div>
      )}

      {/* TAB 4: BRANCH ADDRESS & PHONE SEPARATION */}
      {activeTab === 'branch_profile' && (
        <div className="bg-white rounded-2xl border border-[#DCE6FA] p-5 sm:p-6 max-w-2xl space-y-4">
          <div className="flex items-start gap-3">
            <Building2 className="w-5 h-5 text-[#2457D6] shrink-0 mt-0.5" />
            <div>
              <h2 className="text-base font-bold text-[#101C36]">Branch Contact Address &amp; Phone</h2>
              <p className="text-xs text-slate-600 mt-0.5">
                Branches keep the company&apos;s registered name read-only and may independently update only their own physical station address and phone number used inside outgoing SMS notices.
              </p>
            </div>
          </div>

          <form onSubmit={handleSaveBranchProfile} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-[#101C36] mb-1">
                Registered Company Name (Read-Only)
              </label>
              <input
                type="text"
                readOnly
                value={company?.name || ''}
                className={`${INPUT_CLASS} bg-slate-100 text-slate-600 cursor-not-allowed`}
              />
            </div>

            {accessibleBranches.length === 0 ? (
              <p className="text-xs text-slate-500">No branch terminal assigned to your account.</p>
            ) : (
              <>
                <div>
                  <label className="block text-xs font-semibold text-[#101C36] mb-1">Select Branch</label>
                  <select
                    value={editBranchId}
                    disabled={!user?.permissions?.canAccessAllBranches && accessibleBranches.length <= 1}
                    onChange={(e) => setEditBranchId(e.target.value)}
                    className={INPUT_CLASS}
                  >
                    {accessibleBranches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name} ({b.code})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#101C36] mb-1">Branch Physical Address</label>
                  <input
                    type="text"
                    required
                    value={branchAddressInput}
                    onChange={(e) => setBranchAddressInput(e.target.value)}
                    placeholder="e.g. Plot 18, Jibowu Terminal, Lagos"
                    className={INPUT_CLASS}
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#101C36] mb-1">Branch Contact Phone</label>
                  <input
                    type="tel"
                    required
                    value={branchPhoneInput}
                    onChange={(e) => setBranchPhoneInput(e.target.value)}
                    placeholder="e.g. +234 803 111 2233"
                    className={INPUT_CLASS}
                  />
                </div>

                <button
                  type="submit"
                  disabled={branchSaving}
                  className="px-5 py-2.5 min-h-[42px] rounded-xl bg-[#2457D6] hover:bg-[#1D46B8] text-white text-xs font-bold cursor-pointer"
                >
                  {branchSaving ? 'Saving...' : 'Save Branch Contact Details'}
                </button>
              </>
            )}
          </form>
        </div>
      )}

      {/* TAB 5: SENDER IDENTITY & USAGE LIMITS */}
      {activeTab === 'sender_usage' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Sender Identity Section */}
          <div className="lg:col-span-7 space-y-5">
            {/* Method A vs Method B Distinction */}
            <div className="bg-white rounded-2xl border border-[#DCE6FA] p-5 space-y-3">
              <h2 className="text-base font-bold text-[#101C36]">SMS Sender Identity Modes</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 space-y-1">
                  <p className="font-bold text-emerald-900">A. Physical SIM Number (Active Immediately)</p>
                  <p className="text-emerald-800 leading-relaxed">
                    Uses your paired Android phone&apos;s SIM phone number directly. Works right away without waiting for operator approval.
                  </p>
                </div>
                <div className="p-3.5 rounded-xl bg-[#EEF4FF] border border-[#C5D6F5] space-y-1">
                  <p className="font-bold text-[#101C36]">B. Network-Approved Alphanumeric Sender ID</p>
                  <p className="text-slate-700 leading-relaxed">
                    Requires telecom registration &amp; approval (e.g. <span className="font-mono font-bold">ABCEXPRESS</span>). Never blocks your SIM SMS operations.
                  </p>
                </div>
              </div>
            </div>

            {/* Application Form */}
            <div className="bg-white rounded-2xl border border-[#DCE6FA] p-5 space-y-4">
              <h3 className="text-sm font-bold text-[#101C36]">
                Submit / Update Network Sender Identity Application
              </h3>
              <form onSubmit={handleSubmitSenderApplication} className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-[#101C36] mb-1">Application Scope</label>
                    <select
                      value={senderScopeType}
                      onChange={(e) => setSenderScopeType(e.target.value as 'company' | 'branch')}
                      className={INPUT_CLASS}
                    >
                      <option value="company">Company-Wide Application</option>
                      {accessibleBranches.length > 0 && <option value="branch">Branch-Specific Application</option>}
                    </select>
                  </div>

                  {senderScopeType === 'branch' && (
                    <div>
                      <label className="block text-xs font-semibold text-[#101C36] mb-1">Target Branch</label>
                      <select
                        value={senderBranchId}
                        onChange={(e) => setSenderBranchId(e.target.value)}
                        className={INPUT_CLASS}
                      >
                        {accessibleBranches.map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#101C36] mb-1">
                    Registered Company Name (From Registration)
                  </label>
                  <input
                    type="text"
                    readOnly
                    value={company?.name || ''}
                    className={`${INPUT_CLASS} bg-slate-100 text-slate-600 cursor-not-allowed`}
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-[#101C36] mb-1">
                      Requested Sender ID (3–11 chars) *
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={11}
                      value={requestedSenderId}
                      onChange={(e) => setRequestedSenderId(e.target.value.toUpperCase())}
                      placeholder="e.g. STOQCARGO"
                      className={`${INPUT_CLASS} font-mono font-bold uppercase`}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#101C36] mb-1">Contact Person *</label>
                    <input
                      type="text"
                      required
                      value={senderContactName}
                      onChange={(e) => setSenderContactName(e.target.value)}
                      className={INPUT_CLASS}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-[#101C36] mb-1">Contact Phone *</label>
                    <input
                      type="tel"
                      required
                      value={senderContactPhone}
                      onChange={(e) => setSenderContactPhone(e.target.value)}
                      className={INPUT_CLASS}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#101C36] mb-1">Official Address *</label>
                    <input
                      type="text"
                      required
                      value={senderAddress}
                      onChange={(e) => setSenderAddress(e.target.value)}
                      className={INPUT_CLASS}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-[#101C36] mb-1">Supporting Document Name</label>
                    <input
                      type="text"
                      value={supportingDocName}
                      onChange={(e) => setSupportingDocName(e.target.value)}
                      placeholder="e.g. CAC-Certificate-2026.pdf"
                      className={INPUT_CLASS}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#101C36] mb-1">Document Type</label>
                    <input
                      type="text"
                      value={supportingDocType}
                      onChange={(e) => setSupportingDocType(e.target.value)}
                      className={INPUT_CLASS}
                    />
                  </div>
                </div>

                {canManage && (
                  <button
                    type="submit"
                    disabled={senderSubmitting}
                    className="px-5 py-2.5 min-h-[42px] rounded-xl bg-[#2457D6] hover:bg-[#1D46B8] text-white text-xs font-bold cursor-pointer"
                  >
                    {senderSubmitting ? 'Submitting...' : 'Submit Sender Application'}
                  </button>
                )}
              </form>

              {senderApplications.length > 0 && (
                <div className="pt-4 border-t border-[#DCE6FA] space-y-2.5">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                    Submitted Sender Applications
                  </h4>
                  {senderApplications.map((app) => {
                    const meta = SENDER_STATUS_LABELS[app.status] || { label: app.status, colorClass: 'text-slate-700' };
                    return (
                      <div key={app.id} className="p-3 rounded-xl bg-[#F5F8FF] border border-[#DCE6FA] text-xs space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono font-bold text-[#101C36]">
                            {app.requestedSenderId} · {app.scopeType === 'branch' ? 'Branch' : 'Company'}
                          </span>
                          <span className={`font-bold ${meta.colorClass}`}>{meta.label}</span>
                        </div>
                        <p className="text-slate-600">
                          {app.registeredCompanyName} · {app.contactPersonName} ({app.contactPhone})
                        </p>
                        {app.rejectionReason && (
                          <p className="text-rose-700 font-semibold">Rejection reason: {app.rejectionReason}</p>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Usage & SIM Rate Limits Panel (No billing charges) */}
          <div className="lg:col-span-5 bg-white rounded-2xl border border-[#DCE6FA] p-5 space-y-4">
            <h2 className="text-base font-bold text-[#101C36]">Company Usage &amp; SIM Rate Limits</h2>
            <div className="grid grid-cols-2 gap-3 tabular-nums text-xs">
              <div className="p-3 rounded-xl bg-[#EEF4FF] border border-[#DCE6FA]">
                <span className="text-slate-500 block">Successful Sends</span>
                <span className="text-xl font-bold text-emerald-700">
                  {(stats.sentCount + stats.deliveredCount).toLocaleString()}
                </span>
              </div>
              <div className="p-3 rounded-xl bg-[#EEF4FF] border border-[#DCE6FA]">
                <span className="text-slate-500 block">Est. SMS Segments</span>
                <span className="text-xl font-bold text-[#2457D6]">{stats.estimatedSegmentsTotal.toLocaleString()}</span>
              </div>
              <div className="p-3 rounded-xl bg-[#EEF4FF] border border-[#DCE6FA]">
                <span className="text-slate-500 block">Failed / Uncertain</span>
                <span className="text-xl font-bold text-rose-700">{stats.failedCount.toLocaleString()}</span>
              </div>
              <div className="p-3 rounded-xl bg-[#EEF4FF] border border-[#DCE6FA]">
                <span className="text-slate-500 block">Skipped Invalid Phone</span>
                <span className="text-xl font-bold text-slate-700">{stats.skippedCount.toLocaleString()}</span>
              </div>
            </div>

            <div className="pt-3 border-t border-[#DCE6FA] space-y-3 text-xs">
              <p className="font-bold text-[#101C36]">Carrier-Safe SIM Throttling</p>
              <div>
                <label className="block text-slate-600 mb-1">Max SMS per Minute (1–30)</label>
                <input
                  type="number"
                  min={1}
                  max={30}
                  disabled={!canManage}
                  value={rateLimitInput}
                  onChange={(e) => setRateLimitInput(Number(e.target.value))}
                  className={`${INPUT_CLASS} tabular-nums font-bold`}
                />
              </div>
              <div>
                <label className="block text-slate-600 mb-1">Minimum Seconds Between Sends (2–120s)</label>
                <input
                  type="number"
                  min={2}
                  max={120}
                  disabled={!canManage}
                  value={minIntervalInput}
                  onChange={(e) => setMinIntervalInput(Number(e.target.value))}
                  className={`${INPUT_CLASS} tabular-nums font-bold`}
                />
              </div>
              <div>
                <label className="block text-slate-600 mb-1">Auto-Retry Cap for Temporary Failures (0–5)</label>
                <input
                  type="number"
                  min={0}
                  max={5}
                  disabled={!canManage}
                  value={maxRetriesInput}
                  onChange={(e) => setMaxRetriesInput(Number(e.target.value))}
                  className={`${INPUT_CLASS} tabular-nums font-bold`}
                />
              </div>

              {canManage && (
                <button
                  type="button"
                  disabled={settingsSaving}
                  onClick={() =>
                    handleToggleSetting({
                      rateLimitPerMinute: rateLimitInput,
                      minIntervalSeconds: minIntervalInput,
                      maxRetries: maxRetriesInput,
                    })
                  }
                  className="w-full py-2.5 min-h-[42px] rounded-xl bg-[#101C36] hover:bg-[#1B2F5A] text-white font-bold cursor-pointer"
                >
                  Save Sending Rate Limits
                </button>
              )}
              <p className="text-[11px] text-slate-500">
                SMS Centre sends through your own Android SIM card plan without extra STOQWISE SMS billing fees or wallets.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Attempt Audit History Modal */}
      {inspectMessage && (
        <ModalPortal onClose={() => setInspectMessage(null)}>
          <div
            onClick={() => setInspectMessage(null)}
            className="fixed inset-0 z-[110] bg-[#101C36]/75 backdrop-blur-xs flex items-center justify-center p-4"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="bg-white rounded-2xl max-w-lg w-full max-h-[85vh] overflow-y-auto p-5 space-y-4 border border-[#DCE6FA] shadow-2xl"
            >
              <div className="flex items-start justify-between gap-2 border-b border-[#DCE6FA] pb-3">
                <div>
                  <h3 className="text-sm font-bold text-[#101C36]">
                    Delivery Attempt History · {inspectMessage.waybillNumber}
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                    {inspectMessage.recipientPhone} · {EVENT_LABELS[inspectMessage.eventType]}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setInspectMessage(null)}
                  className="p-1.5 rounded-lg bg-[#EEF4FF] text-[#101C36] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {attemptsLoading ? (
                <p className="text-xs text-slate-500 py-6 text-center">Loading attempt log...</p>
              ) : attemptsList.length === 0 ? (
                <p className="text-xs text-slate-500 py-6 text-center">
                  No transmission attempts recorded yet for this queued/skipped message.
                </p>
              ) : (
                <div className="space-y-2.5 text-xs">
                  {attemptsList.map((att) => (
                    <div key={att.id} className="p-3 rounded-xl bg-[#F5F8FF] border border-[#DCE6FA] space-y-1">
                      <div className="flex items-center justify-between font-bold">
                        <span className="text-[#101C36]">
                          Attempt #{att.attemptNumber} ({att.triggerSource.replace('_', ' ')})
                        </span>
                        <span className="uppercase text-[#2457D6]">{att.status}</span>
                      </div>
                      <p className="text-slate-600 tabular-nums">
                        Device: {att.gatewayDeviceName || 'STOQWISE Gateway Device'} ·{' '}
                        {new Date(att.createdAt).toLocaleString()}
                      </p>
                      {att.errorMessage && <p className="text-rose-700 font-medium">{att.errorMessage}</p>}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </ModalPortal>
      )}

      {/* Connect STOQWISE SMS Gateway Guided Modal */}
      {showConnectGatewayModal && (
        <ModalPortal onClose={() => setShowConnectGatewayModal(false)}>
          <div
            onClick={() => setShowConnectGatewayModal(false)}
            className="fixed inset-0 z-[115] bg-[#101C36]/75 backdrop-blur-xs flex items-center justify-center p-4"
          >
            <form
              onSubmit={handleConnectGateway}
              onClick={(e) => e.stopPropagation()}
              className="bg-white rounded-2xl max-w-lg w-full p-6 space-y-4 border border-[#DCE6FA] shadow-2xl"
            >
              <div className="flex items-start justify-between gap-2 border-b border-[#DCE6FA] pb-3">
                <div>
                  <h3 className="text-base font-bold text-[#101C36]">Connect STOQWISE SMS Gateway</h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Deliver automated parcel SMS notifications using your company&apos;s own Android phone SIM.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowConnectGatewayModal(false)}
                  className="p-1.5 rounded-lg bg-[#EEF4FF] text-[#101C36] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-3.5 rounded-xl bg-[#EEF4FF] border border-[#C5D6F5] space-y-2 text-xs text-slate-700">
                <p className="font-bold text-[#101C36]">Quick Setup Steps:</p>
                <ol className="list-decimal list-inside space-y-1.5">
                  <li>
                    Open your STOQWISE Gateway Portal:{' '}
                    <a
                      href="/gateway"
                      className="inline-flex items-center gap-1 font-bold text-[#2457D6] underline"
                    >
                      <span>/gateway</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  </li>
                  <li>Sign in or create a STOQWISE SMS Gateway account for your transport company.</li>
                  <li>
                    Install the Android Gateway app from{' '}
                    <a href="/gateway/download" className="font-bold text-[#2457D6] underline">
                      /gateway/download
                    </a>{' '}
                    on your station&apos;s Android phone with an active SIM card and pair it.
                  </li>
                  <li>Generate your Gateway API key from your Gateway Portal and paste it below.</li>
                </ol>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#101C36] mb-1">
                  Company Gateway API Key *
                </label>
                <input
                  type="password"
                  required
                  autoComplete="off"
                  value={gatewayApiKeyInput}
                  onChange={(e) => setGatewayApiKeyInput(e.target.value)}
                  placeholder="Paste API key (sqw_live_...) from /gateway..."
                  className={`${INPUT_CLASS} font-mono`}
                />
                <p className="text-[11px] text-slate-500 mt-1">
                  Stored encrypted at rest. STOQWISE never exposes your raw API key after saving.
                </p>
              </div>

              <div className="flex items-center gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowConnectGatewayModal(false)}
                  className="flex-1 py-2.5 rounded-xl bg-[#EEF4FF] text-[#101C36] font-bold text-xs cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={gatewayConnectBusy}
                  className="flex-1 py-2.5 rounded-xl bg-[#2457D6] hover:bg-[#1D46B8] text-white font-bold text-xs cursor-pointer"
                >
                  {gatewayConnectBusy ? 'Verifying Key...' : 'Verify & Connect'}
                </button>
              </div>
            </form>
          </div>
        </ModalPortal>
      )}
    </div>
  );
};
