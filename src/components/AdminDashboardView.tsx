import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  ReferralCommission,
  AdminActivityLog,
  CompanySubscriptionInfo,
  Referrer,
  SubscriptionPayment,
  PricingHistoryRecord,
  InAppNotification,
  PricingApplyMode,
  TrialApplyScope,
  BillingCycle,
  SubscriptionStatus,
  SubscriptionTier,
  STOQWISE_PLAN_CONFIG,
} from '../types';
import { ModalPortal } from './ModalPortal';
import { PasswordInput } from './PasswordInput';
import { AdminAnalyticsPanel, AdminAnalyticsPayload } from './AdminAnalyticsPanel';
import { AdminSmsMonitorView } from './AdminSmsMonitorView';
import { renderFormattedRichText } from '../utils/formatRichText';
import {
  ShieldCheck,
  Lock,
  Building2,
  CreditCard,
  Users2,
  Settings,
  History,
  LogOut,
  Search,
  CheckCircle2,
  XCircle,
  Clock,
  Eye,
  AlertTriangle,
  Key,
  Ban,
  RotateCcw,
  LayoutDashboard,
  X,
  DollarSign,
  BarChart3,
  Tag,
  Timer,
  Bell,
  Send,
  Plus,
  Users,
  Package,
  SlidersHorizontal,
  MessageSquareText,
  Sparkles,
} from 'lucide-react';

type AdminTab =
  | 'overview'
  | 'analytics'
  | 'pricing'
  | 'trials'
  | 'companies'
  | 'subscriptions'
  | 'referrals'
  | 'sms_centre'
  | 'notifications'
  | 'settings'
  | 'logs';

interface AdminOverviewData {
  totalCompanies: number;
  activeCompanies: number;
  inactiveCompanies: number;
  trialCompanies: number;
  activeProCompanies: number;
  expiredCompanies: number;
  suspendedCompanies: number;
  pendingPaymentsCount: number;
  approvedPaymentsCount: number;
  totalSubscriptionRevenueNgn: number;
  pendingCommissionsCount: number;
  pendingCommissionsNgn: number;
  paidCommissionsCount: number;
  paidCommissionsNgn: number;
  totalReferrersCount: number;
  pendingReferrersCount: number;
  approvedReferrersCount: number;
  userStats: {
    totalUsers: number;
    activeUsers: number;
    newUsersToday: number;
    newUsersThisMonth: number;
  };
  parcelStats: {
    totalConsignments: number;
    totalParcels: number;
    registeredTodayConsignments: number;
    consignmentsThisWeek: number;
    consignmentsThisMonth: number;
    registeredTodayParcels: number;
    parcelsReceivedThisMonth: number;
    totalParcelsCollected: number;
    parcelsCollectedToday: number;
    parcelsCollectedThisMonth: number;
    pendingCollections: number;
    inStorageCount: number;
    collectedCount: number;
  };
  financialStats: {
    totalSubscriptionRevenueNgn: number;
    revenueTodayNgn: number;
    revenueThisMonthNgn: number;
    totalPaidSubscriptions: number;
  };
  referralStats: {
    totalReferralsCount: number;
    successfulReferralsCount: number;
    totalReferralExpenditureNgn: number;
  };
  settings: {
    proPriceNgn: number;
    annualPriceNgn: number;
    businessPriceNgn?: number;
    businessAnnualPriceNgn?: number;
    trialDays: number;
    commissionPercentage: number;
    paymentBankName: string;
    paymentAccountName: string;
    paymentAccountNumber: string;
  };
}

interface AdminCompanyRow {
  id: string;
  name: string;
  code?: string;
  contactEmail: string;
  contactPhone: string;
  state: string;
  referredByCode?: string;
  referredByUsername?: string;
  subscription: CompanySubscriptionInfo;
  consignmentCount: number;
  parcelCount: number;
  collectedParcelsCount?: number;
  pendingCollectionsCount?: number;
  staffCount: number;
  lastActivityAt?: string;
  latestPaymentStatus?: string;
  latestPaymentAmountNgn?: number;
  latestPaymentDate?: string | null;
  trialStartsAt?: string;
  trialEndsAt?: string;
  aiScannerEnabled?: boolean;
  createdAt: string;
}

interface AdminCompanyDetailPayload {
  company: AdminCompanyRow & {
    address?: string;
    cacNumber?: string;
    profile?: string;
    subscriptionPlanType?: string | null;
    lockedMonthlyPriceNgn?: number | null;
    lockedAnnualPriceNgn?: number | null;
    suspendedReason?: string;
  };
  subscription: CompanySubscriptionInfo;
  users: Array<{
    id: string;
    fullName: string;
    email: string;
    role: string;
    status: string;
    emailVerified?: boolean;
    createdAt: string;
    lastLoginAt?: string;
  }>;
  branches: Array<{
    id: string;
    name: string;
    code: string;
    state: string;
    phone: string;
    status: string;
  }>;
  payments: SubscriptionPayment[];
  recentAuditLogs: Array<{
    id: string;
    userName: string;
    action: string;
    entityType: string;
    details?: string;
    timestamp: string;
  }>;
  stats: {
    consignmentsCount: number;
    parcelsReceived: number;
    parcelsCollected: number;
    pendingCollections: number;
    registeredUsersCount: number;
    branchesCount: number;
    lastActivityAt: string;
  };
}

interface AdminPaymentRow extends SubscriptionPayment {
  isReferred: boolean;
  commission: ReferralCommission | null;
  referrer: Referrer | null;
}

interface AdminReferrerRow extends Referrer {
  referredCompaniesCount: number;
  referredCompanies: Array<{ id: string; name: string; code: string; createdAt: string }>;
  totalCommissionEarnedNgn: number;
  totalCommissionPaidNgn: number;
  totalCommissionUnpaidNgn: number;
}

interface AdminSubscriptionsCompanyRow {
  companyId: string;
  companyName: string;
  companyCode: string;
  contactEmail: string;
  subscriptionStatus: SubscriptionStatus;
  subscriptionType: string;
  amountNgn: number;
  paymentStatus: string;
  paymentDate: string | null;
  subscriptionStartDate: string | null;
  subscriptionExpiryDate: string | null;
  daysRemaining: number;
  subscription: CompanySubscriptionInfo;
}

const INPUT_CLASS =
  'w-full px-3.5 py-2.5 min-h-[42px] bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl text-sm text-[#101C36] placeholder:text-slate-500 focus:bg-white focus:border-[#2457D6] focus:outline-none focus:ring-3 focus:ring-[#2457D6]/15 transition-all';

export const AdminDashboardView: React.FC = () => {
  // Token kept strictly in React memory — never persisted to localStorage or sessionStorage
  const [adminToken, setAdminToken] = useState<string | null>(null);
  const [statusLoading, setStatusLoading] = useState(true);
  const [setupCompleted, setSetupCompleted] = useState<boolean>(false);
  const [setupTokenRequired, setSetupTokenRequired] = useState<boolean>(false);

  // First-time setup & sign-in states
  const [setupPassword, setSetupPassword] = useState('');
  const [setupConfirmPassword, setSetupConfirmPassword] = useState('');
  const [setupTokenInput, setSetupTokenInput] = useState('');
  const [setupEmail, setSetupEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [authSubmitting, setAuthSubmitting] = useState(false);

  // Dashboard tabs & shared data
  const [activeTab, setActiveTab] = useState<AdminTab>('overview');
  const [overview, setOverview] = useState<AdminOverviewData | null>(null);
  const [companies, setCompanies] = useState<AdminCompanyRow[]>([]);
  const [companySearch, setCompanySearch] = useState('');
  const [payments, setPayments] = useState<AdminPaymentRow[]>([]);
  const [referrers, setReferrers] = useState<AdminReferrerRow[]>([]);
  const [commissions, setCommissions] = useState<ReferralCommission[]>([]);
  const [commissionTotals, setCommissionTotals] = useState({
    totalCount: 0,
    paidCount: 0,
    unpaidCount: 0,
    totalEarnedNgn: 0,
    totalPaidNgn: 0,
    totalUnpaidNgn: 0,
  });
  const [logs, setLogs] = useState<AdminActivityLog[]>([]);
  const [dataLoading, setDataLoading] = useState(false);
  const [actionMsg, setActionMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Analytics state
  const [analytics, setAnalytics] = useState<AdminAnalyticsPayload | null>(null);
  const [analyticsRange, setAnalyticsRange] = useState<string>('this_month');
  const [analyticsFrom, setAnalyticsFrom] = useState<string>(
    new Date(Date.now() - 29 * 86400000).toISOString().slice(0, 10)
  );
  const [analyticsTo, setAnalyticsTo] = useState<string>(new Date().toISOString().slice(0, 10));

  // Pricing state (PRO & BUSINESS plans; Monthly & Annual; ONLY TWO MODES: new_only & next_renewal)
  const [monthlyPriceInput, setMonthlyPriceInput] = useState('10000');
  const [annualPriceInput, setAnnualPriceInput] = useState('100000');
  const [businessPriceInput, setBusinessPriceInput] = useState('15000');
  const [businessAnnualPriceInput, setBusinessAnnualPriceInput] = useState('150000');
  const [pricingApplyMode, setPricingApplyMode] = useState<PricingApplyMode>('new_only');
  const [pricingNotes, setPricingNotes] = useState('');
  const [pricingHistory, setPricingHistory] = useState<PricingHistoryRecord[]>([]);
  const [confirmPricingOpen, setConfirmPricingOpen] = useState(false);

  // Trial state (ONLY TWO SCOPES: new_only & existing_trial)
  const [trialDaysInput, setTrialDaysInput] = useState('14');
  const [trialApplyScope, setTrialApplyScope] = useState<TrialApplyScope>('new_only');
  const [trialModalTarget, setTrialModalTarget] = useState<AdminCompanyRow | null>(null);
  const [trialActionType, setTrialActionType] = useState<'extend_days' | 'set_custom_expiry'>('extend_days');
  const [trialExtendDays, setTrialExtendDays] = useState('7');
  const [trialCustomDate, setTrialCustomDate] = useState(
    new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10)
  );

  // Subscriptions section state
  const [subFilter, setSubFilter] = useState<
    'all' | 'active' | 'expired' | 'trial' | 'pending_payments' | 'completed_payments'
  >('all');
  const [subSearch, setSubSearch] = useState('');
  const [subCompanies, setSubCompanies] = useState<AdminSubscriptionsCompanyRow[]>([]);
  const [subPayments, setSubPayments] = useState<AdminPaymentRow[]>([]);
  const [subCounts, setSubCounts] = useState({
    allCompanies: 0,
    active: 0,
    expired: 0,
    trial: 0,
    pendingPayments: 0,
    completedPayments: 0,
  });

  // Company Detail Inspector modal
  const [inspectDetail, setInspectDetail] = useState<AdminCompanyDetailPayload | null>(null);
  const [inspectLoading, setInspectLoading] = useState(false);
  const [aiToggleBusyId, setAiToggleBusyId] = useState<string | null>(null);

  // Adjust Subscription modal
  const [subOverrideTarget, setSubOverrideTarget] = useState<{
    companyId: string;
    companyName: string;
    currentStatus: SubscriptionStatus;
  } | null>(null);
  const [subOverrideStatus, setSubOverrideStatus] = useState<SubscriptionStatus>('active');
  const [subOverrideTier, setSubOverrideTier] = useState<SubscriptionTier>('pro');
  const [subOverridePlan, setSubOverridePlan] = useState<BillingCycle>('monthly');
  const [subOverrideMode, setSubOverrideMode] = useState<'days' | 'date'>('days');
  const [subOverrideDays, setSubOverrideDays] = useState('30');
  const [subOverrideEndDate, setSubOverrideEndDate] = useState(
    new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10)
  );

  // Record Manual Payment modal
  const [manualPayOpen, setManualPayOpen] = useState(false);
  const [manualPayCompanyId, setManualPayCompanyId] = useState('');
  const [manualPayTier, setManualPayTier] = useState<SubscriptionTier>('pro');
  const [manualPayCycle, setManualPayCycle] = useState<BillingCycle>('monthly');
  const [manualPayAmount, setManualPayAmount] = useState('10000');
  const [manualPayRef, setManualPayRef] = useState('');
  const [manualPayDate, setManualPayDate] = useState(new Date().toISOString().slice(0, 10));
  const [manualPayNotes, setManualPayNotes] = useState('');

  // Notifications state (ONLY TWO TARGETS: all vs company)
  const [notifTitle, setNotifTitle] = useState('');
  const [notifMessage, setNotifMessage] = useState('');
  const [notifTargetType, setNotifTargetType] = useState<'all' | 'company'>('all');
  const [notifTargetCompanyId, setNotifTargetCompanyId] = useState('');
  const [notifCompanyFilter, setNotifCompanyFilter] = useState('');
  const [confirmNotifOpen, setConfirmNotifOpen] = useState(false);
  const [sentNotifications, setSentNotifications] = useState<InAppNotification[]>([]);

  // Commission filters
  const [commStatusFilter, setCommStatusFilter] = useState<'all' | 'not_paid' | 'paid'>('all');
  const [commReferrerFilter, setCommReferrerFilter] = useState('');
  const [commCompanyFilter, setCommCompanyFilter] = useState('');
  const [commDateFrom, setCommDateFrom] = useState('');
  const [commDateTo, setCommDateTo] = useState('');

  // Settings forms
  const [bankName, setBankName] = useState('');
  const [accountName, setAccountName] = useState('');
  const [accountNumber, setAccountNumber] = useState('');
  const [commissionPct, setCommissionPct] = useState('30');
  const [savingSettings, setSavingSettings] = useState(false);

  // Owner password change
  const [currPass, setCurrPass] = useState('');
  const [newPass, setNewPass] = useState('');
  const [confirmNewPass, setConfirmNewPass] = useState('');
  const [changingPass, setChangingPass] = useState(false);

  // Existing Modals
  const [previewEvidence, setPreviewEvidence] = useState<string | null>(null);
  const [suspendTarget, setSuspendTarget] = useState<AdminCompanyRow | null>(null);
  const [suspendReason, setSuspendReason] = useState('');
  const [rejectPaymentTarget, setRejectPaymentTarget] = useState<SubscriptionPayment | null>(null);
  const [rejectPaymentReason, setRejectPaymentReason] = useState('');
  const [rejectReferrerTarget, setRejectReferrerTarget] = useState<AdminReferrerRow | null>(null);
  const [rejectReferrerReason, setRejectReferrerReason] = useState('');
  const [markPaidTarget, setMarkPaidTarget] = useState<ReferralCommission | null>(null);
  const [payoutDate, setPayoutDate] = useState(new Date().toISOString().split('T')[0]);
  const [amountPaidNgn, setAmountPaidNgn] = useState('');
  const [payoutReference, setPayoutReference] = useState('');
  const [modalBusy, setModalBusy] = useState(false);

  const checkStatus = useCallback(async () => {
    setStatusLoading(true);
    try {
      const res = await fetch('/api/admin/auth/status');
      const data = await res.json();
      if (res.ok && data.success) {
        setSetupCompleted(!!data.setupCompleted);
        setSetupTokenRequired(!!data.setupTokenRequired);
      }
    } catch {
      setAuthError('Unable to reach STOQWISE admin server.');
    } finally {
      setStatusLoading(false);
    }
  }, []);

  useEffect(() => {
    document.title = 'STOQWISE Owner Control Room';
    checkStatus();
  }, [checkStatus]);

  const adminFetch = useCallback(
    async (url: string, init?: RequestInit) => {
      const res = await fetch(url, {
        ...init,
        headers: {
          ...(init?.headers || {}),
          Authorization: `Bearer ${adminToken || ''}`,
        },
      });
      if (res.status === 401) {
        setAdminToken(null);
        setAuthError('Admin session expired. Please sign in again.');
        throw new Error('Admin session expired.');
      }
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Admin request failed.');
      }
      return data;
    },
    [adminToken]
  );

  const loadOverview = useCallback(async () => {
    if (!adminToken) return;
    const data = await adminFetch('/api/admin/overview');
    setOverview(data.overview);
    if (data.overview?.settings) {
      setBankName(data.overview.settings.paymentBankName || '');
      setAccountName(data.overview.settings.paymentAccountName || '');
      setAccountNumber(data.overview.settings.paymentAccountNumber || '');
      setCommissionPct(String(data.overview.settings.commissionPercentage ?? 30));
      setMonthlyPriceInput(String(data.overview.settings.proPriceNgn ?? 10000));
      setAnnualPriceInput(String(data.overview.settings.annualPriceNgn ?? 100000));
      setBusinessPriceInput(String(data.overview.settings.businessPriceNgn ?? 15000));
      setBusinessAnnualPriceInput(String(data.overview.settings.businessAnnualPriceNgn ?? 150000));
      setTrialDaysInput(String(data.overview.settings.trialDays ?? 14));
    }
  }, [adminToken, adminFetch]);

  const loadCompanies = useCallback(async () => {
    if (!adminToken) return;
    const q = companySearch.trim() ? `?search=${encodeURIComponent(companySearch.trim())}` : '';
    const data = await adminFetch(`/api/admin/companies${q}`);
    setCompanies(data.companies || []);
  }, [adminToken, adminFetch, companySearch]);

  const loadAnalytics = useCallback(
    async (overrideRange?: string) => {
      if (!adminToken) return;
      const r = overrideRange || analyticsRange;
      const params = new URLSearchParams({ range: r });
      if (r === 'custom') {
        if (analyticsFrom) params.set('dateFrom', analyticsFrom);
        if (analyticsTo) params.set('dateTo', analyticsTo);
      }
      const data = await adminFetch(`/api/admin/analytics?${params.toString()}`);
      setAnalytics(data.analytics || null);
    },
    [adminToken, adminFetch, analyticsRange, analyticsFrom, analyticsTo]
  );

  const loadPricing = useCallback(async () => {
    if (!adminToken) return;
    const data = await adminFetch('/api/admin/pricing');
    setMonthlyPriceInput(String(data.monthlyPriceNgn ?? 10000));
    setAnnualPriceInput(String(data.annualPriceNgn ?? 100000));
    setBusinessPriceInput(String(data.businessPriceNgn ?? 15000));
    setBusinessAnnualPriceInput(String(data.businessAnnualPriceNgn ?? 150000));
    setTrialDaysInput(String(data.trialDays ?? 14));
    setPricingHistory(data.history || []);
  }, [adminToken, adminFetch]);

  const loadSubscriptionsData = useCallback(async () => {
    if (!adminToken) return;
    const params = new URLSearchParams({ filter: subFilter });
    if (subSearch.trim()) params.set('search', subSearch.trim());
    const [subRes, payRes] = await Promise.all([
      adminFetch(`/api/admin/subscriptions?${params.toString()}`),
      adminFetch('/api/admin/payments?status=all'),
    ]);
    setSubCompanies(subRes.companies || []);
    if (subRes.counts) setSubCounts(subRes.counts);
    const enrichedPayments: AdminPaymentRow[] = payRes.payments || [];
    setPayments(enrichedPayments);
    const q = subSearch.trim().toLowerCase();
    const filteredPays = enrichedPayments.filter((p) => {
      if (q && !p.companyName.toLowerCase().includes(q) && !p.companyCode.toLowerCase().includes(q)) return false;
      if (subFilter === 'pending_payments') return p.status === 'pending';
      if (subFilter === 'completed_payments') return p.status === 'approved';
      return true;
    });
    setSubPayments(filteredPays);
  }, [adminToken, adminFetch, subFilter, subSearch]);

  const loadReferrals = useCallback(async () => {
    if (!adminToken) return;
    const params = new URLSearchParams();
    if (commStatusFilter !== 'all') params.set('status', commStatusFilter);
    if (commReferrerFilter.trim()) params.set('referrer', commReferrerFilter.trim());
    if (commCompanyFilter.trim()) params.set('company', commCompanyFilter.trim());
    if (commDateFrom) params.set('dateFrom', commDateFrom);
    if (commDateTo) params.set('dateTo', commDateTo);

    const [refRes, commRes] = await Promise.all([
      adminFetch('/api/admin/referrers'),
      adminFetch(`/api/admin/commissions?${params.toString()}`),
    ]);
    setReferrers(refRes.referrers || []);
    setCommissions(commRes.commissions || []);
    if (commRes.totals) setCommissionTotals(commRes.totals);
  }, [
    adminToken,
    adminFetch,
    commStatusFilter,
    commReferrerFilter,
    commCompanyFilter,
    commDateFrom,
    commDateTo,
  ]);

  const loadNotificationsAdmin = useCallback(async () => {
    if (!adminToken) return;
    const [notifRes, compRes] = await Promise.all([
      adminFetch('/api/admin/notifications?limit=100'),
      adminFetch('/api/admin/companies'),
    ]);
    setSentNotifications(notifRes.notifications || []);
    setCompanies(compRes.companies || []);
  }, [adminToken, adminFetch]);

  const loadLogs = useCallback(async () => {
    if (!adminToken) return;
    const data = await adminFetch('/api/admin/activity-logs?limit=200');
    setLogs(data.logs || []);
  }, [adminToken, adminFetch]);

  const refreshActiveTab = useCallback(async () => {
    if (!adminToken) return;
    setDataLoading(true);
    try {
      await loadOverview();
      if (activeTab === 'analytics') await loadAnalytics();
      else if (activeTab === 'pricing') await loadPricing();
      else if (activeTab === 'trials') await loadCompanies();
      else if (activeTab === 'companies') await loadCompanies();
      else if (activeTab === 'subscriptions') {
        await Promise.all([loadSubscriptionsData(), loadCompanies()]);
      } else if (activeTab === 'referrals') await loadReferrals();
      else if (activeTab === 'notifications') await loadNotificationsAdmin();
      else if (activeTab === 'logs') await loadLogs();
    } catch (err: any) {
      if (err.message !== 'Admin session expired.') {
        setActionMsg({ type: 'error', text: err.message || 'Failed to load admin data.' });
      }
    } finally {
      setDataLoading(false);
    }
  }, [
    adminToken,
    activeTab,
    loadOverview,
    loadAnalytics,
    loadPricing,
    loadCompanies,
    loadSubscriptionsData,
    loadReferrals,
    loadNotificationsAdmin,
    loadLogs,
  ]);

  useEffect(() => {
    if (adminToken) {
      refreshActiveTab();
    }
  }, [adminToken, activeTab, subFilter, refreshActiveTab]);

  // Helper: inspect company detail
  const openCompanyInspector = async (companyId: string) => {
    setInspectLoading(true);
    setInspectDetail(null);
    try {
      const data = await adminFetch(`/api/admin/companies/${companyId}`);
      setInspectDetail(data.detail);
    } catch (err: any) {
      setActionMsg({ type: 'error', text: err.message });
    } finally {
      setInspectLoading(false);
    }
  };

  // Auth handlers
  const handleSetupOwner = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    if (setupPassword.length < 8) {
      setAuthError('Owner password must be at least 8 characters long.');
      return;
    }
    if (setupPassword !== setupConfirmPassword) {
      setAuthError('Password and confirmation do not match.');
      return;
    }

    setAuthSubmitting(true);
    try {
      const res = await fetch('/api/admin/auth/setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          password: setupPassword,
          confirmPassword: setupConfirmPassword,
          setupToken: setupTokenInput.trim() || undefined,
          ownerEmail: setupEmail.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to complete first-time owner setup.');
      }
      setSetupCompleted(true);
      setAdminToken(data.token);
      setSetupPassword('');
      setSetupConfirmPassword('');
      setSetupTokenInput('');
    } catch (err: any) {
      setAuthError(err.message || 'Owner setup failed.');
    } finally {
      setAuthSubmitting(false);
    }
  };

  const handleLoginOwner = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthSubmitting(true);
    try {
      const res = await fetch('/api/admin/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: loginPassword }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Invalid owner password.');
      }
      setAdminToken(data.token);
      setLoginPassword('');
    } catch (err: any) {
      setAuthError(err.message || 'Admin sign in failed.');
    } finally {
      setAuthSubmitting(false);
    }
  };

  const handleLogout = async () => {
    if (adminToken) {
      await fetch('/api/admin/auth/logout', {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
      }).catch(() => {});
    }
    setAdminToken(null);
    setOverview(null);
  };

  // Pricing update
  const handleConfirmSavePricing = async () => {
    setModalBusy(true);
    setActionMsg(null);
    try {
      const data = await adminFetch('/api/admin/settings/pricing', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          monthlyPriceNgn: Number(monthlyPriceInput),
          annualPriceNgn: Number(annualPriceInput),
          businessPriceNgn: Number(businessPriceInput),
          businessAnnualPriceNgn: Number(businessAnnualPriceInput),
          applyMode: pricingApplyMode,
          confirmed: true,
          notes: pricingNotes.trim() || undefined,
        }),
      });
      setConfirmPricingOpen(false);
      setPricingNotes('');
      setActionMsg({
        type: 'success',
        text: `Updated pricing: PRO ₦${Number(data.monthlyPriceNgn).toLocaleString()}/mo (₦${Number(data.annualPriceNgn).toLocaleString()}/yr) · BUSINESS ₦${Number(data.businessPriceNgn ?? businessPriceInput).toLocaleString()}/mo (₦${Number(data.businessAnnualPriceNgn ?? businessAnnualPriceInput).toLocaleString()}/yr).`,
      });
      await Promise.all([loadOverview(), loadPricing()]);
    } catch (err: any) {
      setActionMsg({ type: 'error', text: err.message });
    } finally {
      setModalBusy(false);
    }
  };

  // Trial duration update
  const handleSaveTrialDuration = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    setActionMsg(null);
    try {
      const data = await adminFetch('/api/admin/settings/trial', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          trialDays: Number(trialDaysInput),
          applyScope: trialApplyScope,
        }),
      });
      setActionMsg({
        type: 'success',
        text:
          trialApplyScope === 'new_only'
            ? `Default free-trial duration set to ${data.trialDays} days for all new company registrations.`
            : `Default free-trial duration set to ${data.trialDays} days and applied to ${data.updatedExistingTrialsCount} existing company/companies on trial.`,
      });
      await Promise.all([loadOverview(), loadCompanies()]);
    } catch (err: any) {
      setActionMsg({ type: 'error', text: err.message });
    } finally {
      setSavingSettings(false);
    }
  };

  const handleManageCompanyTrialSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!trialModalTarget) return;
    setModalBusy(true);
    setActionMsg(null);
    try {
      await adminFetch(`/api/admin/companies/${trialModalTarget.id}/trial`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: trialActionType,
          extendDays: trialActionType === 'extend_days' ? Number(trialExtendDays) : undefined,
          customExpiryDate: trialActionType === 'set_custom_expiry' ? trialCustomDate : undefined,
        }),
      });
      setActionMsg({
        type: 'success',
        text: `Updated free-trial expiry for ${trialModalTarget.name}.`,
      });
      const targetId = trialModalTarget.id;
      setTrialModalTarget(null);
      await Promise.all([loadOverview(), loadCompanies()]);
      if (inspectDetail?.company.id === targetId) {
        await openCompanyInspector(targetId);
      }
    } catch (err: any) {
      setActionMsg({ type: 'error', text: err.message });
    } finally {
      setModalBusy(false);
    }
  };

  const handleToggleAiScanner = async (companyId: string, nextEnabled: boolean) => {
    setAiToggleBusyId(companyId);
    setActionMsg(null);
    try {
      await adminFetch(`/api/admin/companies/${companyId}/ai-scanner`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: nextEnabled }),
      });
      setCompanies((prev) =>
        prev.map((c) => (c.id === companyId ? { ...c, aiScannerEnabled: nextEnabled } : c))
      );
      setInspectDetail((prev) =>
        prev && prev.company.id === companyId
          ? { ...prev, company: { ...prev.company, aiScannerEnabled: nextEnabled } }
          : prev
      );
      setActionMsg({
        type: 'success',
        text: `AI Waybill Scanner ${nextEnabled ? 'enabled' : 'disabled'} for company.`,
      });
    } catch (err: any) {
      setActionMsg({ type: 'error', text: err.message });
    } finally {
      setAiToggleBusyId(null);
    }
  };

  // Payments & subscriptions handlers
  const handleApprovePayment = async (p: SubscriptionPayment) => {
    setActionMsg(null);
    try {
      await adminFetch(`/api/admin/payments/${p.id}/approve`, { method: 'POST' });
      const days = p.durationDays || (p.billingCycle === 'annual' ? 365 : 30);
      setActionMsg({
        type: 'success',
        text: `Approved ₦${Number(p.amountNgn).toLocaleString()} for ${p.companyName} and activated STOQWISE Pro for ${days} days.`,
      });
      await Promise.all([loadOverview(), loadSubscriptionsData()]);
    } catch (err: any) {
      setActionMsg({ type: 'error', text: err.message });
    }
  };

  const handleRejectPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejectPaymentTarget) return;
    setModalBusy(true);
    try {
      await adminFetch(`/api/admin/payments/${rejectPaymentTarget.id}/reject`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: rejectPaymentReason.trim() }),
      });
      setRejectPaymentTarget(null);
      setRejectPaymentReason('');
      setActionMsg({ type: 'success', text: 'Payment rejected and logged.' });
      await Promise.all([loadOverview(), loadSubscriptionsData()]);
    } catch (err: any) {
      setActionMsg({ type: 'error', text: err.message });
    } finally {
      setModalBusy(false);
    }
  };

  const handleUpdateCompanySubscriptionSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!subOverrideTarget) return;
    setModalBusy(true);
    setActionMsg(null);
    try {
      await adminFetch(`/api/admin/companies/${subOverrideTarget.companyId}/subscription`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          subscriptionStatus: subOverrideStatus,
          subscriptionTier: subOverrideStatus === 'active' ? subOverrideTier : undefined,
          subscriptionPlanType: subOverrideStatus === 'active' ? subOverridePlan : undefined,
          extendDays:
            subOverrideStatus === 'active' || subOverrideStatus === 'trial'
              ? subOverrideMode === 'days'
                ? Number(subOverrideDays)
                : undefined
              : undefined,
          subscriptionEndsAt:
            (subOverrideStatus === 'active' || subOverrideStatus === 'trial') && subOverrideMode === 'date'
              ? subOverrideEndDate
              : undefined,
        }),
      });
      const cid = subOverrideTarget.companyId;
      setActionMsg({
        type: 'success',
        text: `Updated subscription status for ${subOverrideTarget.companyName} to ${subOverrideStatus}.`,
      });
      setSubOverrideTarget(null);
      await Promise.all([loadOverview(), loadSubscriptionsData(), loadCompanies()]);
      if (inspectDetail?.company.id === cid) {
        await openCompanyInspector(cid);
      }
    } catch (err: any) {
      setActionMsg({ type: 'error', text: err.message });
    } finally {
      setModalBusy(false);
    }
  };

  const openManualPaymentModal = (presetCompanyId?: string) => {
    const cid = presetCompanyId || companies[0]?.id || '';
    setManualPayCompanyId(cid);
    const comp = companies.find((c) => c.id === cid);
    const tier: SubscriptionTier = comp?.subscription?.subscriptionTier === 'business' ? 'business' : 'pro';
    setManualPayTier(tier);
    setManualPayCycle('monthly');
    setManualPayAmount(
      String(
        tier === 'business'
          ? overview?.settings.businessPriceNgn ?? STOQWISE_PLAN_CONFIG.business.defaultMonthlyPriceNgn
          : comp?.subscription?.renewalMonthlyPriceNgn ?? overview?.settings.proPriceNgn ?? STOQWISE_PLAN_CONFIG.pro.defaultMonthlyPriceNgn
      )
    );
    setManualPayRef('');
    setManualPayDate(new Date().toISOString().slice(0, 10));
    setManualPayNotes('');
    setManualPayOpen(true);
  };

  const handleManualPaySelectionChange = (
    nextCid: string,
    nextTier: SubscriptionTier,
    nextCycle: BillingCycle
  ) => {
    setManualPayCompanyId(nextCid);
    setManualPayTier(nextTier);
    setManualPayCycle(nextCycle);
    const comp = companies.find((c) => c.id === nextCid);
    const defaultAmt =
      nextTier === 'business'
        ? nextCycle === 'annual'
          ? overview?.settings.businessAnnualPriceNgn ?? STOQWISE_PLAN_CONFIG.business.defaultAnnualPriceNgn
          : overview?.settings.businessPriceNgn ?? STOQWISE_PLAN_CONFIG.business.defaultMonthlyPriceNgn
        : nextCycle === 'annual'
        ? comp?.subscription?.renewalAnnualPriceNgn ?? overview?.settings.annualPriceNgn ?? STOQWISE_PLAN_CONFIG.pro.defaultAnnualPriceNgn
        : comp?.subscription?.renewalMonthlyPriceNgn ?? overview?.settings.proPriceNgn ?? STOQWISE_PLAN_CONFIG.pro.defaultMonthlyPriceNgn;
    setManualPayAmount(String(defaultAmt));
  };

  const handleRecordManualPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualPayCompanyId) return;
    setModalBusy(true);
    setActionMsg(null);
    try {
      const res = await adminFetch(`/api/admin/companies/${manualPayCompanyId}/payments/manual`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          planTier: manualPayTier,
          billingCycle: manualPayCycle,
          amountNgn: Number(manualPayAmount),
          paymentReference: manualPayRef.trim() || undefined,
          paymentDate: manualPayDate || undefined,
          notes: manualPayNotes.trim() || undefined,
        }),
      });
      setManualPayOpen(false);
      setActionMsg({
        type: 'success',
        text: `Recorded ₦${Number(res.payment?.amountNgn || manualPayAmount).toLocaleString()} ${manualPayTier === 'business' ? 'STOQWISE BUSINESS' : 'STOQWISE PRO'} ${manualPayCycle} payment for ${res.payment?.companyName}.`,
      });
      await Promise.all([loadOverview(), loadSubscriptionsData(), loadCompanies()]);
      if (inspectDetail?.company.id === manualPayCompanyId) {
        await openCompanyInspector(manualPayCompanyId);
      }
    } catch (err: any) {
      setActionMsg({ type: 'error', text: err.message });
    } finally {
      setModalBusy(false);
    }
  };

  // Company suspend / reactivate
  const handleSuspendCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!suspendTarget) return;
    setModalBusy(true);
    try {
      await adminFetch(`/api/admin/companies/${suspendTarget.id}/suspend`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: suspendReason.trim() }),
      });
      const cid = suspendTarget.id;
      const cname = suspendTarget.name;
      setSuspendTarget(null);
      setSuspendReason('');
      setActionMsg({ type: 'success', text: `Suspended ${cname}.` });
      await Promise.all([loadOverview(), loadCompanies()]);
      if (inspectDetail?.company.id === cid) {
        await openCompanyInspector(cid);
      }
    } catch (err: any) {
      setActionMsg({ type: 'error', text: err.message });
    } finally {
      setModalBusy(false);
    }
  };

  const handleReactivateCompany = async (c: AdminCompanyRow) => {
    setActionMsg(null);
    try {
      await adminFetch(`/api/admin/companies/${c.id}/reactivate`, { method: 'POST' });
      setActionMsg({ type: 'success', text: `Reactivated ${c.name}.` });
      await Promise.all([loadOverview(), loadCompanies()]);
      if (inspectDetail?.company.id === c.id) {
        await openCompanyInspector(c.id);
      }
    } catch (err: any) {
      setActionMsg({ type: 'error', text: err.message });
    }
  };

  // Referrals handlers
  const handleApproveReferrer = async (r: AdminReferrerRow) => {
    setActionMsg(null);
    try {
      const res = await adminFetch(`/api/admin/referrers/${r.id}/approve`, { method: 'POST' });
      setActionMsg({
        type: 'success',
        text: `Approved @${r.stoqwiseUsername}. Referral code: ${res.referrer?.referralCode}`,
      });
      await Promise.all([loadOverview(), loadReferrals()]);
    } catch (err: any) {
      setActionMsg({ type: 'error', text: err.message });
    }
  };

  const handleRejectReferrer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejectReferrerTarget) return;
    setModalBusy(true);
    try {
      await adminFetch(`/api/admin/referrers/${rejectReferrerTarget.id}/reject`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: rejectReferrerReason.trim() }),
      });
      setRejectReferrerTarget(null);
      setRejectReferrerReason('');
      setActionMsg({ type: 'success', text: 'Referral application declined.' });
      await Promise.all([loadOverview(), loadReferrals()]);
    } catch (err: any) {
      setActionMsg({ type: 'error', text: err.message });
    } finally {
      setModalBusy(false);
    }
  };

  const handleConfirmMarkPaid = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!markPaidTarget) return;
    setModalBusy(true);
    try {
      await adminFetch(`/api/admin/commissions/${markPaidTarget.id}/status`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status: 'paid',
          payoutDate: payoutDate || new Date().toISOString(),
          amountPaidNgn: Number(amountPaidNgn || markPaidTarget.commissionAmountNgn),
          paymentReference: payoutReference.trim(),
        }),
      });
      setMarkPaidTarget(null);
      setPayoutReference('');
      setActionMsg({
        type: 'success',
        text: `Marked ₦${Number(amountPaidNgn || markPaidTarget.commissionAmountNgn).toLocaleString()} commission as Paid for @${markPaidTarget.referrerUsername}.`,
      });
      await Promise.all([loadOverview(), loadReferrals()]);
    } catch (err: any) {
      setActionMsg({ type: 'error', text: err.message });
    } finally {
      setModalBusy(false);
    }
  };

  const handleRevertUnpaid = async (comm: ReferralCommission) => {
    setActionMsg(null);
    try {
      await adminFetch(`/api/admin/commissions/${comm.id}/status`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'not_paid' }),
      });
      setActionMsg({
        type: 'success',
        text: `Reverted commission for @${comm.referrerUsername} back to Not Paid.`,
      });
      await Promise.all([loadOverview(), loadReferrals()]);
    } catch (err: any) {
      setActionMsg({ type: 'error', text: err.message });
    }
  };

  // Notifications send
  const filteredNotifCompanies = useMemo(() => {
    const q = notifCompanyFilter.trim().toLowerCase();
    if (!q) return companies;
    return companies.filter(
      (c) => c.name.toLowerCase().includes(q) || (c.code || '').toLowerCase().includes(q)
    );
  }, [companies, notifCompanyFilter]);

  const handleConfirmSendNotification = async () => {
    setModalBusy(true);
    setActionMsg(null);
    try {
      await adminFetch('/api/admin/notifications', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: notifTitle.trim(),
          message: notifMessage.trim(),
          targetType: notifTargetType,
          targetCompanyId: notifTargetType === 'company' ? notifTargetCompanyId : undefined,
        }),
      });
      setConfirmNotifOpen(false);
      setNotifTitle('');
      setNotifMessage('');
      setActionMsg({
        type: 'success',
        text:
          notifTargetType === 'all'
            ? 'In-app announcement delivered to all registered companies.'
            : 'In-app message delivered to selected company.',
      });
      await loadNotificationsAdmin();
    } catch (err: any) {
      setActionMsg({ type: 'error', text: err.message });
    } finally {
      setModalBusy(false);
    }
  };

  // Settings & password handlers
  const handleSavePaymentSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    setActionMsg(null);
    try {
      await adminFetch('/api/admin/settings/payment', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          bankName: bankName.trim(),
          accountName: accountName.trim(),
          accountNumber: accountNumber.trim(),
        }),
      });
      setActionMsg({
        type: 'success',
        text: 'STOQWISE receiving bank details updated. Companies will immediately see the new account details.',
      });
      await loadOverview();
    } catch (err: any) {
      setActionMsg({ type: 'error', text: err.message });
    } finally {
      setSavingSettings(false);
    }
  };

  const handleSaveCommissionSetting = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    setActionMsg(null);
    try {
      await adminFetch('/api/admin/settings/commission', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ commissionPercentage: Number(commissionPct) }),
      });
      setActionMsg({
        type: 'success',
        text: `Referral commission rate updated to ${Number(commissionPct)}% for all future approved payments.`,
      });
      await loadOverview();
    } catch (err: any) {
      setActionMsg({ type: 'error', text: err.message });
    } finally {
      setSavingSettings(false);
    }
  };

  const handleChangeOwnerPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionMsg(null);
    if (newPass.length < 8) {
      setActionMsg({ type: 'error', text: 'New owner password must be at least 8 characters long.' });
      return;
    }
    if (newPass !== confirmNewPass) {
      setActionMsg({ type: 'error', text: 'New password and confirmation do not match.' });
      return;
    }
    setChangingPass(true);
    try {
      await adminFetch('/api/admin/auth/change-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          currentPassword: currPass,
          newPassword: newPass,
          confirmNewPassword: confirmNewPass,
        }),
      });
      setCurrPass('');
      setNewPass('');
      setConfirmNewPass('');
      setActionMsg({ type: 'success', text: 'Owner admin password updated securely.' });
    } catch (err: any) {
      setActionMsg({ type: 'error', text: err.message });
    } finally {
      setChangingPass(false);
    }
  };

  if (statusLoading) {
    return (
      <div className="min-h-screen bg-[#EEF4FF] flex items-center justify-center p-4">
        <div className="text-center space-y-3">
          <div className="w-9 h-9 mx-auto rounded-full border-3 border-[#DCE6FA] border-t-[#2457D6] animate-spin" />
          <p className="text-sm font-bold text-[#101C36]">Checking STOQWISE Owner Console...</p>
        </div>
      </div>
    );
  }

  /* 1. FIRST-TIME OWNER SETUP SCREEN OR OWNER SIGN-IN SCREEN */
  if (!adminToken) {
    return (
      <div className="min-h-screen bg-[#EEF4FF] bg-stoq-dots flex items-center justify-center p-4">
        <div className="w-full max-w-md bg-white rounded-3xl border border-[#DCE6FA] shadow-xl overflow-hidden">
          <div className="bg-stoq-navy-mesh text-white px-7 py-6 space-y-1.5">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-white/10 text-[#FF922E] flex items-center justify-center">
                <ShieldCheck className="w-5 h-5" />
              </div>
              <div>
                <span className="text-[11px] font-bold uppercase tracking-wider text-[#FF922E] block">
                  Private Owner Console
                </span>
                <h1 className="text-lg font-bold text-white leading-tight">
                  {!setupCompleted ? 'First-Time Owner Setup' : 'STOQWISE Owner Sign In'}
                </h1>
              </div>
            </div>
            <p className="text-xs text-slate-300 pt-1">
              {!setupCompleted
                ? 'Create your private platform owner password to initialize STOQWISE administration. This password is stored with scrypt hashing and cannot be viewed in plain text.'
                : 'Enter your private platform owner password to access billing approvals, analytics, pricing, and platform controls.'}
            </p>
          </div>

          <div className="p-6 sm:p-7 space-y-4">
            {authError && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                <span>{authError}</span>
              </div>
            )}

            {!setupCompleted ? (
              <form onSubmit={handleSetupOwner} className="space-y-4">
                {setupTokenRequired && (
                  <div>
                    <label className="block text-xs font-semibold text-[#101C36] mb-1">
                      Server Setup Token *
                    </label>
                    <PasswordInput
                      required
                      value={setupTokenInput}
                      onChange={(e) => setSetupTokenInput(e.target.value)}
                      placeholder="Enter ADMIN_SETUP_TOKEN"
                      className={INPUT_CLASS}
                    />
                  </div>
                )}

                <div>
                  <label className="block text-xs font-semibold text-[#101C36] mb-1">
                    Owner Contact Email (Optional)
                  </label>
                  <input
                    type="email"
                    value={setupEmail}
                    onChange={(e) => setSetupEmail(e.target.value)}
                    placeholder="stoqwise@gmail.com"
                    className={INPUT_CLASS}
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#101C36] mb-1">
                    Create Owner Password * (Min 8 characters)
                  </label>
                  <PasswordInput
                    required
                    minLength={8}
                    value={setupPassword}
                    onChange={(e) => setSetupPassword(e.target.value)}
                    placeholder="Choose a strong private password"
                    className={INPUT_CLASS}
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#101C36] mb-1">
                    Confirm Owner Password *
                  </label>
                  <PasswordInput
                    required
                    minLength={8}
                    value={setupConfirmPassword}
                    onChange={(e) => setSetupConfirmPassword(e.target.value)}
                    placeholder="Re-enter password"
                    className={INPUT_CLASS}
                  />
                </div>

                <button
                  type="submit"
                  disabled={authSubmitting}
                  className="w-full min-h-[46px] py-2.5 bg-gradient-to-r from-[#2457D6] to-[#1D46B8] hover:from-[#1D46B8] hover:to-[#16389A] text-white font-bold text-sm rounded-xl cursor-pointer shadow-sm"
                >
                  {authSubmitting ? 'Initializing Console...' : 'Complete Setup & Open Console'}
                </button>
              </form>
            ) : (
              <form onSubmit={handleLoginOwner} className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-[#101C36] mb-1.5">
                    Platform Owner Password *
                  </label>
                  <PasswordInput
                    required
                    autoComplete="current-password"
                    value={loginPassword}
                    onChange={(e) => setLoginPassword(e.target.value)}
                    placeholder="Enter your owner password"
                    leftIcon={<Lock className="w-4 h-4 text-[#2457D6]" />}
                    className="w-full py-2.5 min-h-[44px] bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl text-sm text-[#101C36] focus:bg-white focus:border-[#2457D6] focus:outline-none focus:ring-3 focus:ring-[#2457D6]/15"
                  />
                </div>

                <button
                  type="submit"
                  disabled={authSubmitting}
                  className="w-full min-h-[46px] py-2.5 bg-gradient-to-r from-[#2457D6] to-[#1D46B8] hover:from-[#1D46B8] hover:to-[#16389A] text-white font-bold text-sm rounded-xl cursor-pointer shadow-sm"
                >
                  {authSubmitting ? 'Signing In...' : 'Sign In to Owner Console'}
                </button>
              </form>
            )}
          </div>
        </div>
      </div>
    );
  }

  const navItems: Array<{ id: AdminTab; label: string; icon: any }> = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'analytics', label: 'Analytics', icon: BarChart3 },
    { id: 'pricing', label: 'Pricing', icon: Tag },
    { id: 'trials', label: 'Trial Settings', icon: Timer },
    { id: 'companies', label: `Companies (${overview?.totalCompanies ?? 0})`, icon: Building2 },
    {
      id: 'subscriptions',
      label: `Subscriptions (${overview?.pendingPaymentsCount ?? 0} pending)`,
      icon: CreditCard,
    },
    {
      id: 'referrals',
      label: `Referrals (${overview?.pendingCommissionsCount ?? 0} unpaid)`,
      icon: Users2,
    },
    { id: 'sms_centre', label: 'Automated Message Monitor', icon: MessageSquareText },
    { id: 'notifications', label: 'Notifications', icon: Bell },
    { id: 'settings', label: 'Settings & Security', icon: Settings },
    { id: 'logs', label: 'Audit Logs', icon: History },
  ];

  /* 2. AUTHENTICATED SUPER ADMIN CONTROL ROOM */
  return (
    <div className="min-h-screen bg-[#F5F8FF] text-[#101C36] flex flex-col">
      {/* Top Bar */}
      <header className="bg-[#101C36] text-white border-b border-white/10 sticky top-0 z-30">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <img
              src="/assets/aistudio/1794745645915_b3e090ec.jpg"
              alt="STOQWISE"
              className="w-8 h-8 rounded-lg object-cover bg-white shrink-0"
            />
            <div className="min-w-0">
              <span className="font-bold text-base tracking-tight text-white block leading-none">
                STOQWISE Super Admin
              </span>
              <span className="text-[11px] font-semibold text-[#FF922E]">
                Platform Control Room &amp; Revenue Operations
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={handleLogout}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-bold text-white cursor-pointer whitespace-nowrap shrink-0"
          >
            <LogOut className="w-3.5 h-3.5 text-[#FF922E]" />
            <span>Sign Out</span>
          </button>
        </div>
      </header>

      <main className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
        {/* Clean Navigation Sections */}
        <div className="bg-white p-1.5 rounded-2xl border border-[#DCE6FA] flex flex-wrap gap-1 shadow-xs">
          {navItems.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setActiveTab(tab.id);
                  setActionMsg(null);
                }}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer whitespace-nowrap tabular-nums ${
                  active
                    ? 'bg-[#101C36] text-white shadow-sm'
                    : 'text-slate-600 hover:text-[#101C36] hover:bg-[#EEF4FF]'
                }`}
              >
                <Icon className={`w-3.5 h-3.5 ${active ? 'text-[#FF922E]' : 'text-[#2457D6]'}`} />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {actionMsg && (
          <div
            className={`p-3.5 rounded-2xl border text-xs flex items-center justify-between gap-3 ${
              actionMsg.type === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-rose-50 border-rose-200 text-rose-800'
            }`}
          >
            <div className="flex items-center gap-2 font-semibold">
              {actionMsg.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
              )}
              <span>{actionMsg.text}</span>
            </div>
            <button
              type="button"
              onClick={() => setActionMsg(null)}
              className="p-1 rounded-lg hover:bg-black/5 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* 1. OVERVIEW */}
        {activeTab === 'overview' && overview && (
          <div className="space-y-6">
            {/* D. Financial & A. Company Highlights */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
              <div className="lg:col-span-5 rounded-3xl bg-stoq-navy-mesh text-white p-6 flex flex-col justify-between shadow-md">
                <div>
                  <span className="text-xs font-bold uppercase tracking-wider text-[#FF922E]">
                    D. Financial &amp; Subscription Revenue
                  </span>
                  <p className="text-3xl sm:text-4xl font-bold text-white tabular-nums mt-2">
                    ₦{Number(overview.financialStats?.totalSubscriptionRevenueNgn ?? overview.totalSubscriptionRevenueNgn ?? 0).toLocaleString()}
                  </p>
                  <p className="text-xs text-slate-300 mt-1 tabular-nums">
                    {overview.financialStats?.totalPaidSubscriptions ?? overview.approvedPaymentsCount} paid subscription(s) ·{' '}
                    {overview.pendingPaymentsCount} payment(s) awaiting verification
                  </p>
                </div>
                <div className="pt-4 mt-5 border-t border-white/10 grid grid-cols-3 gap-3 text-xs tabular-nums">
                  <div>
                    <span className="text-slate-400 block">Revenue Today</span>
                    <span className="font-bold text-emerald-300 text-sm">
                      ₦{Number(overview.financialStats?.revenueTodayNgn || 0).toLocaleString()}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-400 block">This Month</span>
                    <span className="font-bold text-white text-sm">
                      ₦{Number(overview.financialStats?.revenueThisMonthNgn || 0).toLocaleString()}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-400 block">Monthly / Annual</span>
                    <span className="font-bold text-[#FF922E] text-sm">
                      ₦{overview.settings.proPriceNgn.toLocaleString()} / ₦{overview.settings.annualPriceNgn.toLocaleString()}
                    </span>
                  </div>
                </div>
              </div>

              {/* A. Company Statistics */}
              <div className="lg:col-span-7 bg-white rounded-3xl border border-[#DCE6FA] p-6 shadow-xs flex flex-col justify-between">
                <div className="flex items-center justify-between mb-4">
                  <h2 className="text-sm font-bold text-[#101C36] flex items-center gap-2">
                    <Building2 className="w-4 h-4 text-[#2457D6]" />
                    <span>A. Company Statistics</span>
                  </h2>
                  <span className="text-xs font-semibold text-slate-500 tabular-nums">
                    Default Trial: {overview.settings.trialDays} days
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5 tabular-nums">
                  <div className="p-3.5 rounded-2xl bg-[#EEF4FF] border border-[#DCE6FA]">
                    <span className="text-[11px] font-semibold text-slate-600 block">Total Registered</span>
                    <span className="text-2xl font-bold text-[#101C36]">{overview.totalCompanies}</span>
                  </div>
                  <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200">
                    <span className="text-[11px] font-semibold text-emerald-800 block">Active (30d)</span>
                    <span className="text-2xl font-bold text-emerald-700">{overview.activeCompanies}</span>
                  </div>
                  <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200">
                    <span className="text-[11px] font-semibold text-slate-600 block">Inactive</span>
                    <span className="text-2xl font-bold text-slate-700">{overview.inactiveCompanies}</span>
                  </div>
                  <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200">
                    <span className="text-[11px] font-semibold text-rose-800 block">Suspended</span>
                    <span className="text-2xl font-bold text-rose-700">{overview.suspendedCompanies}</span>
                  </div>
                  <div className="p-3.5 rounded-2xl border border-[#DCE6FA]">
                    <span className="text-[11px] font-semibold text-slate-600 block">On Free Trial</span>
                    <span className="text-2xl font-bold text-[#2457D6]">{overview.trialCompanies}</span>
                  </div>
                  <div className="p-3.5 rounded-2xl border border-[#DCE6FA]">
                    <span className="text-[11px] font-semibold text-slate-600 block">Active Paid</span>
                    <span className="text-2xl font-bold text-emerald-700">{overview.activeProCompanies}</span>
                  </div>
                  <div className="p-3.5 rounded-2xl border border-[#DCE6FA] col-span-2">
                    <span className="text-[11px] font-semibold text-slate-600 block">Expired Subscriptions</span>
                    <span className="text-2xl font-bold text-[#B85908]">{overview.expiredCompanies}</span>
                  </div>
                </div>
              </div>
            </div>

            {/* B. User Statistics & C. Consignment and Parcel Statistics */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              {/* B. User Statistics */}
              <div className="lg:col-span-4 bg-white rounded-3xl border border-[#DCE6FA] p-6 shadow-xs space-y-4">
                <h2 className="text-sm font-bold text-[#101C36] flex items-center gap-2">
                  <Users className="w-4 h-4 text-[#2457D6]" />
                  <span>B. User Statistics</span>
                </h2>
                <div className="grid grid-cols-2 gap-3 tabular-nums">
                  <div className="p-3.5 rounded-2xl bg-[#EEF4FF] border border-[#DCE6FA]">
                    <span className="text-[11px] text-slate-600 block">Total Users</span>
                    <span className="text-2xl font-bold text-[#101C36]">
                      {overview.userStats?.totalUsers ?? 0}
                    </span>
                  </div>
                  <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200">
                    <span className="text-[11px] text-emerald-800 block">Active Users</span>
                    <span className="text-2xl font-bold text-emerald-700">
                      {overview.userStats?.activeUsers ?? 0}
                    </span>
                  </div>
                  <div className="p-3.5 rounded-2xl border border-[#DCE6FA]">
                    <span className="text-[11px] text-slate-600 block">New Today</span>
                    <span className="text-xl font-bold text-[#2457D6]">
                      {overview.userStats?.newUsersToday ?? 0}
                    </span>
                  </div>
                  <div className="p-3.5 rounded-2xl border border-[#DCE6FA]">
                    <span className="text-[11px] text-slate-600 block">New This Month</span>
                    <span className="text-xl font-bold text-[#101C36]">
                      {overview.userStats?.newUsersThisMonth ?? 0}
                    </span>
                  </div>
                </div>
              </div>

              {/* C. Consignment and Parcel Statistics */}
              <div className="lg:col-span-8 bg-white rounded-3xl border border-[#DCE6FA] p-6 shadow-xs space-y-4">
                <h2 className="text-sm font-bold text-[#101C36] flex items-center gap-2">
                  <Package className="w-4 h-4 text-[#FF922E]" />
                  <span>C. Consignment &amp; Parcel Statistics</span>
                </h2>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 tabular-nums">
                  <div className="p-3 rounded-2xl bg-[#EEF4FF] border border-[#DCE6FA]">
                    <span className="text-[11px] text-slate-600 block">Total Consignments</span>
                    <span className="text-xl font-bold text-[#101C36]">
                      {overview.parcelStats.totalConsignments}
                    </span>
                  </div>
                  <div className="p-3 rounded-2xl border border-[#DCE6FA]">
                    <span className="text-[11px] text-slate-600 block">Consignments Today</span>
                    <span className="text-xl font-bold text-[#2457D6]">
                      {overview.parcelStats.registeredTodayConsignments}
                    </span>
                  </div>
                  <div className="p-3 rounded-2xl border border-[#DCE6FA]">
                    <span className="text-[11px] text-slate-600 block">Consignments Week</span>
                    <span className="text-xl font-bold text-[#101C36]">
                      {overview.parcelStats.consignmentsThisWeek}
                    </span>
                  </div>
                  <div className="p-3 rounded-2xl border border-[#DCE6FA]">
                    <span className="text-[11px] text-slate-600 block">Consignments Month</span>
                    <span className="text-xl font-bold text-[#101C36]">
                      {overview.parcelStats.consignmentsThisMonth}
                    </span>
                  </div>

                  <div className="p-3 rounded-2xl bg-[#EEF4FF] border border-[#DCE6FA]">
                    <span className="text-[11px] text-slate-600 block">Parcels Received (All)</span>
                    <span className="text-xl font-bold text-[#2457D6]">
                      {overview.parcelStats.totalParcels}
                    </span>
                  </div>
                  <div className="p-3 rounded-2xl border border-[#DCE6FA]">
                    <span className="text-[11px] text-slate-600 block">Received Today / Month</span>
                    <span className="text-base font-bold text-[#101C36] block mt-0.5">
                      {overview.parcelStats.registeredTodayParcels} / {overview.parcelStats.parcelsReceivedThisMonth}
                    </span>
                  </div>
                  <div className="p-3 rounded-2xl bg-emerald-50 border border-emerald-200">
                    <span className="text-[11px] text-emerald-800 block">Parcels Collected (All)</span>
                    <span className="text-xl font-bold text-emerald-700">
                      {overview.parcelStats.totalParcelsCollected}
                    </span>
                    <span className="text-[10px] text-emerald-700 block">
                      Today: {overview.parcelStats.parcelsCollectedToday} · Month: {overview.parcelStats.parcelsCollectedThisMonth}
                    </span>
                  </div>
                  <div className="p-3 rounded-2xl bg-[#FFF7ED] border border-[#FDBA74]">
                    <span className="text-[11px] text-[#9A3412] block">Pending Collections</span>
                    <span className="text-xl font-bold text-[#B85908]">
                      {overview.parcelStats.pendingCollections}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* Referral Program Summary Strip */}
            <div className="bg-white rounded-3xl border border-[#DCE6FA] p-5 sm:p-6 grid grid-cols-2 sm:grid-cols-5 gap-4 divide-y sm:divide-y-0 sm:divide-x divide-[#EEF4FF] shadow-xs tabular-nums">
              <div className="sm:pr-4">
                <span className="text-xs text-slate-500 block">Approved Referrers</span>
                <span className="text-2xl font-bold text-[#101C36]">
                  {overview.approvedReferrersCount}{' '}
                  <span className="text-xs font-semibold text-[#B85908]">
                    ({overview.pendingReferrersCount} pending)
                  </span>
                </span>
              </div>
              <div className="sm:px-4">
                <span className="text-xs text-slate-500 block">Total Referrals</span>
                <span className="text-2xl font-bold text-[#2457D6]">
                  {overview.referralStats?.totalReferralsCount ?? 0}
                </span>
              </div>
              <div className="sm:px-4">
                <span className="text-xs text-slate-500 block">Successful Referrals</span>
                <span className="text-2xl font-bold text-emerald-700">
                  {overview.referralStats?.successfulReferralsCount ?? 0}
                </span>
              </div>
              <div className="sm:px-4">
                <span className="text-xs text-slate-500 block">Pending Commissions</span>
                <span className="text-2xl font-bold text-[#B85908]">
                  ₦{Number(overview.pendingCommissionsNgn || 0).toLocaleString()}
                </span>
              </div>
              <div className="sm:pl-4">
                <span className="text-xs text-slate-500 block">Total Referral Spend</span>
                <span className="text-2xl font-bold text-[#101C36]">
                  ₦{Number(overview.referralStats?.totalReferralExpenditureNgn ?? 0).toLocaleString()}
                </span>
              </div>
            </div>
          </div>
        )}

        {/* 2. ANALYTICS */}
        {activeTab === 'analytics' && (
          <AdminAnalyticsPanel
            analytics={analytics}
            loading={dataLoading}
            range={analyticsRange}
            dateFrom={analyticsFrom}
            dateTo={analyticsTo}
            onChangeRange={(nextRange) => {
              setAnalyticsRange(nextRange);
              if (nextRange !== 'custom') {
                loadAnalytics(nextRange);
              }
            }}
            onChangeDateFrom={setAnalyticsFrom}
            onChangeDateTo={setAnalyticsTo}
            onApplyCustom={() => loadAnalytics('custom')}
          />
        )}

        {/* 3. PRICING & SUBSCRIPTIONS (ONLY TWO PLANS & ONLY TWO APPLY OPTIONS) */}
        {activeTab === 'pricing' && (
          <div className="space-y-6">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              <div className="lg:col-span-6 bg-white rounded-3xl border border-[#DCE6FA] p-6 space-y-5 shadow-xs">
                <div>
                  <h2 className="text-base font-bold text-[#101C36]">
                    STOQWISE Subscription Pricing (PRO &amp; BUSINESS)
                  </h2>
                  <p className="text-xs text-slate-500 mt-1">
                    Configure official Monthly (30-day) and Annual (365-day) prices for STOQWISE PRO (2 branches, 3 workers) and STOQWISE BUSINESS (4 branches, 6 workers).
                  </p>
                </div>

                <div className="space-y-3">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-[#2457D6]">
                    STOQWISE PRO (Max 2 Branches · 3 Workers)
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-semibold text-[#101C36] mb-1">
                        PRO Monthly Price (NGN) *
                      </label>
                      <input
                        type="number"
                        min={100}
                        step={50}
                        value={monthlyPriceInput}
                        onChange={(e) => setMonthlyPriceInput(e.target.value)}
                        className={`${INPUT_CLASS} font-bold tabular-nums`}
                      />
                      <span className="text-[11px] text-slate-500 block mt-1">30-day billing cycle</span>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-[#101C36] mb-1">
                        PRO Annual Price (NGN) *
                      </label>
                      <input
                        type="number"
                        min={100}
                        step={100}
                        value={annualPriceInput}
                        onChange={(e) => setAnnualPriceInput(e.target.value)}
                        className={`${INPUT_CLASS} font-bold tabular-nums`}
                      />
                      <span className="text-[11px] text-slate-500 block mt-1">365-day billing cycle</span>
                    </div>
                  </div>
                </div>

                <div className="space-y-3 pt-2 border-t border-[#DCE6FA]">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-700">
                    STOQWISE BUSINESS (Max 4 Branches · 6 Workers)
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-semibold text-[#101C36] mb-1">
                        BUSINESS Monthly Price (NGN) *
                      </label>
                      <input
                        type="number"
                        min={100}
                        step={50}
                        value={businessPriceInput}
                        onChange={(e) => setBusinessPriceInput(e.target.value)}
                        className={`${INPUT_CLASS} font-bold tabular-nums`}
                      />
                      <span className="text-[11px] text-slate-500 block mt-1">30-day billing cycle</span>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-[#101C36] mb-1">
                        BUSINESS Annual Price (NGN) *
                      </label>
                      <input
                        type="number"
                        min={100}
                        step={100}
                        value={businessAnnualPriceInput}
                        onChange={(e) => setBusinessAnnualPriceInput(e.target.value)}
                        className={`${INPUT_CLASS} font-bold tabular-nums`}
                      />
                      <span className="text-[11px] text-slate-500 block mt-1">365-day billing cycle</span>
                    </div>
                  </div>
                </div>

                <div className="space-y-2.5">
                  <label className="block text-xs font-semibold text-[#101C36]">
                    Pricing Change Application Policy (Choose One)
                  </label>
                  <label className="flex items-start gap-3 p-3.5 rounded-2xl border border-[#C5D6F5] bg-[#EEF4FF]/60 cursor-pointer">
                    <input
                      type="radio"
                      name="pricingApplyMode"
                      checked={pricingApplyMode === 'new_only'}
                      onChange={() => setPricingApplyMode('new_only')}
                      className="mt-0.5"
                    />
                    <div className="text-xs">
                      <span className="font-bold text-[#101C36] block">
                        Option A: Apply to new subscriptions only
                      </span>
                      <span className="text-slate-600">
                        Existing registered companies retain their locked renewal price; new registrations pay the updated price.
                      </span>
                    </div>
                  </label>
                  <label className="flex items-start gap-3 p-3.5 rounded-2xl border border-[#C5D6F5] bg-[#EEF4FF]/60 cursor-pointer">
                    <input
                      type="radio"
                      name="pricingApplyMode"
                      checked={pricingApplyMode === 'next_renewal'}
                      onChange={() => setPricingApplyMode('next_renewal')}
                      className="mt-0.5"
                    />
                    <div className="text-xs">
                      <span className="font-bold text-[#101C36] block">
                        Option B: Apply to existing customers at next renewal
                      </span>
                      <span className="text-slate-600">
                        Active paid cycles remain untouched until expiry; every customer renews at the new price thereafter.
                      </span>
                    </div>
                  </label>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#101C36] mb-1">
                    Reason / Audit Note (Optional)
                  </label>
                  <input
                    type="text"
                    value={pricingNotes}
                    onChange={(e) => setPricingNotes(e.target.value)}
                    placeholder="e.g. Q4 2026 platform pricing update"
                    className={INPUT_CLASS}
                  />
                </div>

                <button
                  type="button"
                  onClick={() => setConfirmPricingOpen(true)}
                  className="px-5 py-2.5 min-h-[44px] bg-gradient-to-r from-[#2457D6] to-[#1D46B8] hover:from-[#1D46B8] hover:to-[#16389A] text-white font-bold text-xs rounded-xl cursor-pointer shadow-sm"
                >
                  Review &amp; Save Pricing Changes
                </button>
              </div>

              {/* Pricing History Table */}
              <div className="lg:col-span-6 bg-white rounded-3xl border border-[#DCE6FA] overflow-hidden shadow-xs">
                <div className="px-6 py-4 bg-[#EEF4FF] border-b border-[#DCE6FA]">
                  <h3 className="text-base font-bold text-[#101C36]">Pricing Change History</h3>
                  <p className="text-xs text-slate-600">Immutable record of past Monthly &amp; Annual rate changes.</p>
                </div>
                {pricingHistory.length === 0 ? (
                  <div className="p-8 text-center text-xs text-slate-500">
                    No pricing adjustments recorded yet.
                  </div>
                ) : (
                  <div className="divide-y divide-[#EEF4FF] max-h-[480px] overflow-y-auto">
                    {pricingHistory.map((h) => (
                      <div key={h.id} className="p-4 sm:px-6 text-xs space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-[#101C36] tabular-nums">
                            Monthly: ₦{h.previousMonthlyPriceNgn.toLocaleString()} →{' '}
                            <span className="text-[#2457D6]">₦{h.newMonthlyPriceNgn.toLocaleString()}</span>
                            {' · '}Annual: ₦{h.previousAnnualPriceNgn.toLocaleString()} →{' '}
                            <span className="text-emerald-700">₦{h.newAnnualPriceNgn.toLocaleString()}</span>
                          </span>
                          <span className="text-[11px] text-slate-500 tabular-nums shrink-0">
                            {new Date(h.createdAt).toLocaleString()}
                          </span>
                        </div>
                        <p className="text-slate-600">
                          Policy:{' '}
                          <span className="font-semibold text-[#101C36]">
                            {h.applyMode === 'new_only'
                              ? 'New subscriptions only'
                              : 'Existing customers at next renewal'}
                          </span>{' '}
                          · By {h.changedBy}
                        </p>
                        {h.notes && <p className="text-slate-500 italic">Note: {h.notes}</p>}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* 4. TRIAL SETTINGS */}
        {activeTab === 'trials' && (
          <div className="space-y-6">
            <div className="bg-white rounded-3xl border border-[#DCE6FA] p-6 space-y-5 shadow-xs">
              <div>
                <h2 className="text-base font-bold text-[#101C36]">
                  Dynamic Free-Trial Duration Settings
                </h2>
                <p className="text-xs text-slate-500 mt-1">
                  Enter any positive duration in days for new company onboarding. Trial companies retain full data when expired.
                </p>
              </div>

              <form onSubmit={handleSaveTrialDuration} className="space-y-4">
                <div className="flex flex-wrap items-end gap-4">
                  <div className="w-48">
                    <label className="block text-xs font-semibold text-[#101C36] mb-1">
                      Trial Duration (Days) *
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={3650}
                      required
                      value={trialDaysInput}
                      onChange={(e) => setTrialDaysInput(e.target.value)}
                      className={`${INPUT_CLASS} font-bold tabular-nums`}
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-2 pb-1">
                    {[7, 14, 21, 30].map((d) => (
                      <button
                        key={d}
                        type="button"
                        onClick={() => setTrialDaysInput(String(d))}
                        className={`px-3 py-2 rounded-xl text-xs font-bold cursor-pointer border ${
                          Number(trialDaysInput) === d
                            ? 'bg-[#101C36] text-white border-[#101C36]'
                            : 'bg-[#EEF4FF] text-[#101C36] border-[#C5D6F5] hover:bg-[#DCE6FA]'
                        }`}
                      >
                        {d} Days
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="flex items-start gap-3 p-3.5 rounded-2xl border border-[#C5D6F5] bg-[#EEF4FF]/60 cursor-pointer">
                    <input
                      type="radio"
                      name="trialApplyScope"
                      checked={trialApplyScope === 'new_only'}
                      onChange={() => setTrialApplyScope('new_only')}
                      className="mt-0.5"
                    />
                    <div className="text-xs">
                      <span className="font-bold text-[#101C36] block">
                        New registrations only
                      </span>
                      <span className="text-slate-600">
                        Only companies registering after this change receive {trialDaysInput || 14} trial days.
                      </span>
                    </div>
                  </label>
                  <label className="flex items-start gap-3 p-3.5 rounded-2xl border border-[#C5D6F5] bg-[#EEF4FF]/60 cursor-pointer">
                    <input
                      type="radio"
                      name="trialApplyScope"
                      checked={trialApplyScope === 'existing_trial'}
                      onChange={() => setTrialApplyScope('existing_trial')}
                      className="mt-0.5"
                    />
                    <div className="text-xs">
                      <span className="font-bold text-[#101C36] block">
                        Also apply to existing companies currently on trial
                      </span>
                      <span className="text-slate-600">
                        Recalculates trial expiry from each trial company&apos;s trial start date.
                      </span>
                    </div>
                  </label>
                </div>

                <button
                  type="submit"
                  disabled={savingSettings}
                  className="px-5 py-2.5 min-h-[42px] bg-gradient-to-r from-[#2457D6] to-[#1D46B8] text-white font-bold text-xs rounded-xl cursor-pointer shadow-sm"
                >
                  {savingSettings ? 'Saving...' : 'Save Trial Duration Settings'}
                </button>
              </form>
            </div>

            {/* Per-Company Trial Table */}
            <div className="bg-white rounded-3xl border border-[#DCE6FA] overflow-hidden shadow-xs">
              <div className="px-6 py-4 bg-[#EEF4FF] border-b border-[#DCE6FA] flex items-center justify-between">
                <div>
                  <h3 className="text-base font-bold text-[#101C36]">
                    Company Trial Expiry &amp; Individual Extensions
                  </h3>
                  <p className="text-xs text-slate-600">
                    Inspect trial start/expiry timestamps or grant custom extensions per company.
                  </p>
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-white text-slate-500 text-[11px] uppercase font-bold tracking-wider border-b border-[#DCE6FA]">
                    <tr>
                      <th className="py-3 px-6">Company</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4">Trial Start</th>
                      <th className="py-3 px-4">Trial Expiry</th>
                      <th className="py-3 px-4 text-right">Days Remaining</th>
                      <th className="py-3 px-6 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EEF4FF]">
                    {companies.map((c) => {
                      const sub = c.subscription;
                      const startIso = sub?.trialStartsAt || c.trialStartsAt || c.createdAt;
                      const endIso = sub?.trialEndsAt || c.trialEndsAt;
                      return (
                        <tr key={c.id} className="hover:bg-[#EEF4FF]/50">
                          <td className="py-3 px-6">
                            <span className="font-bold text-[#101C36] block">{c.name}</span>
                            <span className="font-mono text-[#2457D6]">{c.code}</span>
                          </td>
                          <td className="py-3 px-4 capitalize font-bold text-[#101C36]">
                            {sub?.effectiveStatus || 'trial'}
                          </td>
                          <td className="py-3 px-4 tabular-nums text-slate-600">
                            {startIso ? new Date(startIso).toLocaleDateString() : '—'}
                          </td>
                          <td className="py-3 px-4 tabular-nums text-slate-600">
                            {endIso ? new Date(endIso).toLocaleDateString() : '—'}
                          </td>
                          <td className="py-3 px-4 text-right font-bold tabular-nums text-[#2457D6]">
                            {sub?.daysRemaining ?? 0}d
                          </td>
                          <td className="py-3 px-6 text-right">
                            <button
                              type="button"
                              onClick={() => {
                                setTrialModalTarget(c);
                                setTrialActionType('extend_days');
                                setTrialExtendDays('7');
                                setTrialCustomDate(
                                  endIso
                                    ? new Date(endIso).toISOString().slice(0, 10)
                                    : new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10)
                                );
                              }}
                              className="px-3 py-1.5 rounded-xl bg-[#EEF4FF] hover:bg-[#DCE6FA] text-[#2457D6] font-bold text-xs cursor-pointer"
                            >
                              Manage Trial
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* 5. COMPANIES DIRECTORY + INSPECTOR */}
        {activeTab === 'companies' && (
          <div className="bg-white rounded-3xl border border-[#DCE6FA] overflow-hidden shadow-xs">
            <div className="p-5 sm:p-6 bg-[#EEF4FF] border-b border-[#DCE6FA] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-[#101C36]">Registered Transport Companies</h2>
                <p className="text-xs text-slate-600">
                  Inspect company users, branches, parcel activity, payments, and manage access.
                </p>
              </div>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  loadCompanies();
                }}
                className="flex items-center gap-2"
              >
                <div className="relative">
                  <Search className="w-4 h-4 text-[#2457D6] absolute left-3 top-2.5" />
                  <input
                    type="text"
                    value={companySearch}
                    onChange={(e) => setCompanySearch(e.target.value)}
                    placeholder="Search name, code, state..."
                    className="pl-9 pr-3 py-2 bg-white border border-[#C5D6F5] rounded-xl text-xs text-[#101C36] focus:outline-none focus:border-[#2457D6]"
                  />
                </div>
                <button
                  type="submit"
                  className="px-4 py-2 bg-[#101C36] text-white text-xs font-bold rounded-xl cursor-pointer whitespace-nowrap"
                >
                  Search
                </button>
              </form>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs sm:text-sm">
                <thead className="bg-white text-slate-500 text-[11px] uppercase font-bold tracking-wider border-b border-[#DCE6FA]">
                  <tr>
                    <th className="py-3.5 px-6">Company</th>
                    <th className="py-3.5 px-4">State &amp; Contact</th>
                    <th className="py-3.5 px-4">Subscription</th>
                    <th className="py-3.5 px-4 text-right">Usage</th>
                    <th className="py-3.5 px-4">AI Scanner</th>
                    <th className="py-3.5 px-4">Referral</th>
                    <th className="py-3.5 px-6 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EEF4FF]">
                  {companies.map((c) => {
                    const st = c.subscription?.effectiveStatus || 'trial';
                    const aiEnabled = c.aiScannerEnabled !== false;
                    return (
                      <tr key={c.id} className="hover:bg-[#EEF4FF]/50">
                        <td className="py-3.5 px-6">
                          <p className="font-bold text-[#101C36]">{c.name}</p>
                          <p className="font-mono text-xs text-[#2457D6] font-semibold">
                            {c.code || c.id}
                          </p>
                        </td>
                        <td className="py-3.5 px-4 text-xs text-slate-600">
                          <p className="font-semibold text-[#101C36]">{c.state}</p>
                          <p>{c.contactEmail}</p>
                        </td>
                        <td className="py-3.5 px-4">
                          <span
                            className={`inline-flex items-center gap-1.5 text-xs font-bold capitalize ${
                              st === 'active'
                                ? 'text-emerald-700'
                                : st === 'trial'
                                ? 'text-[#2457D6]'
                                : st === 'suspended'
                                ? 'text-rose-700'
                                : 'text-[#B85908]'
                            }`}
                          >
                            <span
                              className={`w-2 h-2 rounded-full ${
                                st === 'active'
                                  ? 'bg-emerald-600'
                                  : st === 'trial'
                                  ? 'bg-[#2457D6]'
                                  : st === 'suspended'
                                  ? 'bg-rose-600'
                                  : 'bg-[#FF922E]'
                              }`}
                            />
                            <span>{st}</span>
                          </span>
                          <p className="text-[11px] text-slate-500 tabular-nums mt-0.5">
                            {c.subscription?.daysRemaining ?? 0} day(s) left · {c.subscription?.planName}
                          </p>
                        </td>
                        <td className="py-3.5 px-4 text-right text-xs tabular-nums">
                          <p className="font-bold text-[#101C36]">{c.consignmentCount} waybills</p>
                          <p className="text-slate-500">
                            {c.parcelCount} parcels · {c.staffCount} staff
                          </p>
                        </td>
                        <td className="py-3.5 px-4 text-xs">
                          <button
                            type="button"
                            disabled={aiToggleBusyId === c.id}
                            onClick={() => handleToggleAiScanner(c.id, !aiEnabled)}
                            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg font-bold text-[11px] border cursor-pointer transition-colors ${
                              aiEnabled
                                ? 'bg-emerald-50 border-emerald-200 text-emerald-700 hover:bg-emerald-100'
                                : 'bg-slate-100 border-slate-200 text-slate-600 hover:bg-slate-200'
                            }`}
                            title="Toggle STOQWISE AI Waybill Scanner for this company"
                          >
                            <Sparkles className="w-3 h-3" />
                            <span>{aiToggleBusyId === c.id ? 'Saving...' : aiEnabled ? 'Enabled' : 'Disabled'}</span>
                          </button>
                        </td>
                        <td className="py-3.5 px-4 text-xs text-slate-600">
                          {c.referredByCode ? (
                            <span className="font-mono font-bold text-[#2457D6]">
                              {c.referredByCode} (@{c.referredByUsername})
                            </span>
                          ) : (
                            <span className="text-slate-400">Direct</span>
                          )}
                        </td>
                        <td className="py-3.5 px-6 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => openCompanyInspector(c.id)}
                              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-[#EEF4FF] border border-[#C5D6F5] text-[#2457D6] font-bold text-xs hover:bg-[#DCE6FA] cursor-pointer"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              <span>Inspect</span>
                            </button>
                            {st === 'suspended' ? (
                              <button
                                type="button"
                                onClick={() => handleReactivateCompany(c)}
                                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 font-bold text-xs hover:bg-emerald-100 cursor-pointer"
                              >
                                <RotateCcw className="w-3.5 h-3.5" />
                                <span>Reactivate</span>
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => {
                                  setSuspendTarget(c);
                                  setSuspendReason('');
                                }}
                                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 font-bold text-xs hover:bg-rose-100 cursor-pointer"
                              >
                                <Ban className="w-3.5 h-3.5" />
                                <span>Suspend</span>
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* 6. SUBSCRIPTIONS & PAYMENTS MANAGEMENT */}
        {activeTab === 'subscriptions' && (
          <div className="space-y-6">
            <div className="bg-white rounded-3xl border border-[#DCE6FA] p-5 sm:p-6 shadow-xs space-y-4">
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                <div>
                  <h2 className="text-base font-bold text-[#101C36]">
                    Company Subscription Status &amp; Payment Verification
                  </h2>
                  <p className="text-xs text-slate-600">
                    Manage active, expired, and trial accounts, approve manual transfers, or record off-platform payments.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      loadSubscriptionsData();
                    }}
                    className="flex items-center gap-2"
                  >
                    <input
                      type="text"
                      value={subSearch}
                      onChange={(e) => setSubSearch(e.target.value)}
                      placeholder="Filter company name or code..."
                      className="px-3 py-2 bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl text-xs text-[#101C36]"
                    />
                    <button
                      type="submit"
                      className="px-3.5 py-2 bg-[#101C36] text-white font-bold text-xs rounded-xl cursor-pointer"
                    >
                      Filter
                    </button>
                  </form>
                  <button
                    type="button"
                    onClick={() => openManualPaymentModal()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 bg-gradient-to-r from-[#2457D6] to-[#1D46B8] text-white font-bold text-xs rounded-xl cursor-pointer shadow-xs"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Record Manual Payment</span>
                  </button>
                </div>
              </div>

              {/* Filter Tabs */}
              <div className="flex flex-wrap gap-1.5">
                {(
                  [
                    { id: 'all', label: `All (${subCounts.allCompanies})` },
                    { id: 'active', label: `Active (${subCounts.active})` },
                    { id: 'expired', label: `Expired (${subCounts.expired})` },
                    { id: 'trial', label: `Trial (${subCounts.trial})` },
                    { id: 'pending_payments', label: `Pending Payments (${subCounts.pendingPayments})` },
                    { id: 'completed_payments', label: `Completed Payments (${subCounts.completedPayments})` },
                  ] as const
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setSubFilter(f.id)}
                    className={`px-3.5 py-1.5 rounded-xl text-xs font-bold cursor-pointer tabular-nums ${
                      subFilter === f.id
                        ? 'bg-[#101C36] text-white'
                        : 'bg-[#EEF4FF] text-[#101C36] hover:bg-[#DCE6FA]'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Subscription Companies Table (when not strictly payment-only filter) */}
            {subFilter !== 'pending_payments' && subFilter !== 'completed_payments' && (
              <div className="bg-white rounded-3xl border border-[#DCE6FA] overflow-hidden shadow-xs">
                <div className="px-6 py-4 bg-[#EEF4FF] border-b border-[#DCE6FA]">
                  <h3 className="text-sm font-bold text-[#101C36]">
                    Company Subscription Lifecycle ({subCompanies.length})
                  </h3>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-white text-slate-500 text-[11px] uppercase font-bold tracking-wider border-b border-[#DCE6FA]">
                      <tr>
                        <th className="py-3 px-6">Company</th>
                        <th className="py-3 px-4">Type &amp; Status</th>
                        <th className="py-3 px-4 text-right">Amount</th>
                        <th className="py-3 px-4">Latest Payment</th>
                        <th className="py-3 px-4">Start → Expiry</th>
                        <th className="py-3 px-6 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EEF4FF]">
                      {subCompanies.map((sc) => (
                        <tr key={sc.companyId} className="hover:bg-[#EEF4FF]/40">
                          <td className="py-3 px-6">
                            <p className="font-bold text-[#101C36]">{sc.companyName}</p>
                            <p className="font-mono text-[#2457D6]">{sc.companyCode}</p>
                          </td>
                          <td className="py-3 px-4">
                            <span
                              className={`font-bold capitalize ${
                                sc.subscriptionStatus === 'active'
                                  ? 'text-emerald-700'
                                  : sc.subscriptionStatus === 'trial'
                                  ? 'text-[#2457D6]'
                                  : sc.subscriptionStatus === 'suspended'
                                  ? 'text-rose-700'
                                  : 'text-[#B85908]'
                              }`}
                            >
                              {sc.subscriptionStatus}
                            </span>
                            <span className="block text-[11px] text-slate-500">{sc.subscriptionType}</span>
                          </td>
                          <td className="py-3 px-4 text-right font-bold tabular-nums text-[#101C36]">
                            ₦{Number(sc.amountNgn || 0).toLocaleString()}
                          </td>
                          <td className="py-3 px-4 capitalize text-slate-600 tabular-nums">
                            {sc.paymentStatus}
                            {sc.paymentDate && (
                              <span className="block text-[11px] text-slate-400">
                                {new Date(sc.paymentDate).toLocaleDateString()}
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-4 text-slate-600 tabular-nums">
                            <span>
                              {sc.subscriptionStartDate
                                ? new Date(sc.subscriptionStartDate).toLocaleDateString()
                                : '—'}
                            </span>{' '}
                            →{' '}
                            <span className="font-semibold text-[#101C36]">
                              {sc.subscriptionExpiryDate
                                ? new Date(sc.subscriptionExpiryDate).toLocaleDateString()
                                : '—'}
                            </span>
                            <span className="block text-[11px] text-[#2457D6] font-semibold">
                              {sc.daysRemaining} day(s) left
                            </span>
                          </td>
                          <td className="py-3 px-6 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  setSubOverrideTarget({
                                    companyId: sc.companyId,
                                    companyName: sc.companyName,
                                    currentStatus: sc.subscriptionStatus,
                                  });
                                  setSubOverrideStatus(
                                    sc.subscriptionStatus === 'suspended' ? 'active' : sc.subscriptionStatus
                                  );
                                  setSubOverrideTier(
                                    sc.subscription?.subscriptionTier === 'business' ? 'business' : 'pro'
                                  );
                                  setSubOverridePlan('monthly');
                                  setSubOverrideMode('days');
                                  setSubOverrideDays('30');
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-[#EEF4FF] border border-[#C5D6F5] text-[#2457D6] font-bold cursor-pointer"
                              >
                                <SlidersHorizontal className="w-3 h-3" />
                                <span>Adjust</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => openManualPaymentModal(sc.companyId)}
                                className="px-2.5 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 font-bold cursor-pointer"
                              >
                                + Pay
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* Payment Submissions & Approval Queue */}
            <div className="bg-white rounded-3xl border border-[#DCE6FA] overflow-hidden shadow-xs">
              <div className="px-6 py-4 bg-[#EEF4FF] border-b border-[#DCE6FA]">
                <h3 className="text-sm font-bold text-[#101C36]">
                  Payment Verification &amp; History ({subPayments.length})
                </h3>
              </div>

              {subPayments.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500">
                  No subscription payments match the current filter.
                </div>
              ) : (
                <div className="divide-y divide-[#EEF4FF]">
                  {subPayments.map((p) => {
                    const days = p.durationDays || (p.billingCycle === 'annual' ? 365 : 30);
                    return (
                      <div
                        key={p.id}
                        className="p-5 sm:p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4 hover:bg-[#EEF4FF]/40"
                      >
                        <div className="space-y-2 flex-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2.5">
                            <span className="text-sm font-bold text-[#101C36]">{p.companyName}</span>
                            <span className="font-mono text-xs font-bold text-[#2457D6]">({p.companyCode})</span>
                            <span className="font-bold text-sm text-[#101C36] tabular-nums">
                              ₦{Number(p.amountNgn).toLocaleString()}
                            </span>
                            <span className="text-[11px] font-semibold text-slate-600 bg-[#EEF4FF] px-2 py-0.5 rounded-md">
                              {p.planName} ({days}d)
                            </span>
                            {p.recordedManually && (
                              <span className="text-[11px] font-bold text-[#2457D6] bg-blue-50 px-2 py-0.5 rounded-md">
                                Manual Entry
                              </span>
                            )}
                            <span
                              className={`inline-flex items-center gap-1 text-xs font-bold capitalize ${
                                p.status === 'approved'
                                  ? 'text-emerald-700'
                                  : p.status === 'pending'
                                  ? 'text-[#B85908]'
                                  : 'text-rose-700'
                              }`}
                            >
                              {p.status === 'approved' ? (
                                <CheckCircle2 className="w-3.5 h-3.5" />
                              ) : p.status === 'pending' ? (
                                <Clock className="w-3.5 h-3.5 text-[#FF922E]" />
                              ) : (
                                <XCircle className="w-3.5 h-3.5" />
                              )}
                              <span>{p.status}</span>
                            </span>
                          </div>

                          <div className="text-xs text-slate-600 flex flex-wrap gap-x-4 gap-y-1 tabular-nums">
                            <span>Date: {new Date(p.createdAt).toLocaleString()}</span>
                            <span>By: {p.submittedByName}</span>
                            <span>Ref: {p.transferReference || 'None'}</span>
                            <span>
                              Account: {p.bankNameUsed} · {p.accountNumberUsed}
                            </span>
                          </div>

                          {p.notes && <p className="text-xs text-slate-600">Note: {p.notes}</p>}

                          {(p.isReferred || p.referrer || p.commission) && (
                            <div className="mt-2 p-3 rounded-xl bg-[#EEF4FF] border border-[#C5D6F5] text-xs space-y-1">
                              <p className="font-bold text-[#101C36]">
                                Referred Payment · Referrer:{' '}
                                {p.commission?.referrerLegalName || p.referrer?.fullLegalName || 'Partner'}{' '}
                                (@{p.commission?.referrerUsername || p.referrer?.stoqwiseUsername || p.referredByUsername})
                              </p>
                              {p.commission && (
                                <p className="font-semibold text-[#2457D6] tabular-nums">
                                  Commission: ₦{Number(p.commission.commissionAmountNgn).toLocaleString()} (
                                  {p.commission.commissionPercentage}%) —{' '}
                                  <span
                                    className={
                                      p.commission.status === 'paid' ? 'text-emerald-700' : 'text-[#B85908]'
                                    }
                                  >
                                    {p.commission.status === 'paid' ? 'Paid' : 'Not Paid'}
                                  </span>
                                </p>
                              )}
                            </div>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          {p.evidenceImage && p.evidenceImage !== 'manual-admin-entry' && (
                            <button
                              type="button"
                              onClick={() => setPreviewEvidence(p.evidenceImage)}
                              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#EEF4FF] hover:bg-[#DCE6FA] text-[#2457D6] font-bold text-xs cursor-pointer"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              <span>View Proof</span>
                            </button>
                          )}

                          {p.status === 'pending' && (
                            <>
                              <button
                                type="button"
                                onClick={() => handleApprovePayment(p)}
                                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs cursor-pointer shadow-xs"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>Approve &amp; Activate {days}d</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setRejectPaymentTarget(p);
                                  setRejectPaymentReason('');
                                }}
                                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 font-bold text-xs cursor-pointer"
                              >
                                <XCircle className="w-3.5 h-3.5" />
                                <span>Reject</span>
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}

        {/* 7. REFERRALS & COMMISSIONS LEDGER */}
        {activeTab === 'referrals' && (
          <div className="space-y-6">
            {/* Referral Commission Totals + Live Rate Control */}
            {overview && (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
                <div className="lg:col-span-8 bg-white rounded-3xl border border-[#DCE6FA] p-5 sm:p-6 grid grid-cols-2 sm:grid-cols-5 gap-3 tabular-nums shadow-xs">
                  <div className="p-3 rounded-2xl bg-[#EEF4FF] border border-[#DCE6FA]">
                    <span className="text-[11px] text-slate-600 block">Total Referrals</span>
                    <span className="text-xl font-bold text-[#101C36]">
                      {overview.referralStats?.totalReferralsCount ?? 0}
                    </span>
                  </div>
                  <div className="p-3 rounded-2xl bg-emerald-50 border border-emerald-200">
                    <span className="text-[11px] text-emerald-800 block">Successful</span>
                    <span className="text-xl font-bold text-emerald-700">
                      {overview.referralStats?.successfulReferralsCount ?? 0}
                    </span>
                  </div>
                  <div className="p-3 rounded-2xl bg-[#FFF7ED] border border-[#FDBA74]">
                    <span className="text-[11px] text-[#9A3412] block">Pending Payouts</span>
                    <span className="text-lg font-bold text-[#B85908]">
                      ₦{commissionTotals.totalUnpaidNgn.toLocaleString()}
                    </span>
                  </div>
                  <div className="p-3 rounded-2xl border border-[#DCE6FA]">
                    <span className="text-[11px] text-slate-600 block">Paid Commissions</span>
                    <span className="text-lg font-bold text-emerald-700">
                      ₦{commissionTotals.totalPaidNgn.toLocaleString()}
                    </span>
                  </div>
                  <div className="p-3 rounded-2xl border border-[#DCE6FA]">
                    <span className="text-[11px] text-slate-600 block">Total Expenditure</span>
                    <span className="text-lg font-bold text-[#101C36]">
                      ₦{commissionTotals.totalEarnedNgn.toLocaleString()}
                    </span>
                  </div>
                </div>

                <div className="lg:col-span-4 bg-white rounded-3xl border border-[#DCE6FA] p-5 sm:p-6 shadow-xs flex flex-col justify-center">
                  <h3 className="text-sm font-bold text-[#101C36]">Commission Percentage (%)</h3>
                  <p className="text-[11px] text-slate-500 mb-3">
                    Applies to all future approved referred payments. Past records stay unchanged.
                  </p>
                  <form onSubmit={handleSaveCommissionSetting} className="flex items-center gap-2">
                    <input
                      type="number"
                      min={0}
                      max={100}
                      step={0.5}
                      required
                      value={commissionPct}
                      onChange={(e) => setCommissionPct(e.target.value)}
                      className={`${INPUT_CLASS} tabular-nums font-bold`}
                    />
                    <button
                      type="submit"
                      disabled={savingSettings}
                      className="px-4 py-2.5 min-h-[42px] bg-[#101C36] text-white font-bold text-xs rounded-xl cursor-pointer whitespace-nowrap"
                    >
                      Save %
                    </button>
                  </form>
                </div>
              </div>
            )}

            {/* Section A: Referrer Applications */}
            <div className="bg-white rounded-3xl border border-[#DCE6FA] overflow-hidden shadow-xs">
              <div className="px-6 py-4 bg-[#EEF4FF] border-b border-[#DCE6FA] flex items-center justify-between">
                <div>
                  <h2 className="text-base font-bold text-[#101C36]">
                    Referral Partner Applications &amp; Directory
                  </h2>
                  <p className="text-xs text-slate-600">
                    Approve applicants to generate their unique referral code and shareable link.
                  </p>
                </div>
                <span className="text-xs font-bold text-[#2457D6] tabular-nums">
                  {referrers.length} partner(s)
                </span>
              </div>

              {referrers.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500">
                  No referral applications submitted yet.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs sm:text-sm">
                    <thead className="bg-white text-slate-500 text-[11px] uppercase font-bold tracking-wider border-b border-[#DCE6FA]">
                      <tr>
                        <th className="py-3 px-6">Referrer &amp; Username</th>
                        <th className="py-3 px-4">Bank Payout Details</th>
                        <th className="py-3 px-4">Referral Code</th>
                        <th className="py-3 px-4 text-right">Earnings</th>
                        <th className="py-3 px-4">Status</th>
                        <th className="py-3 px-6 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EEF4FF]">
                      {referrers.map((r) => (
                        <tr key={r.id} className="hover:bg-[#EEF4FF]/50">
                          <td className="py-3.5 px-6">
                            <p className="font-bold text-[#101C36]">{r.fullLegalName}</p>
                            <p className="font-mono text-xs text-[#2457D6] font-semibold">
                              @{r.stoqwiseUsername}
                            </p>
                            <p className="text-xs text-slate-500 tabular-nums">{r.phoneNumber}</p>
                          </td>
                          <td className="py-3.5 px-4 text-xs text-slate-700">
                            <p className="font-bold text-[#101C36]">{r.bankName}</p>
                            <p className="font-mono font-semibold tabular-nums">{r.bankAccountNumber}</p>
                            <p className="text-slate-500">{r.bankAccountName}</p>
                          </td>
                          <td className="py-3.5 px-4 font-mono text-xs font-bold text-[#101C36]">
                            {r.referralCode || '—'}
                            <p className="font-sans text-[11px] text-slate-500 font-normal mt-0.5 tabular-nums">
                              {r.referredCompaniesCount} company(ies)
                            </p>
                          </td>
                          <td className="py-3.5 px-4 text-right text-xs tabular-nums">
                            <p className="font-bold text-[#101C36]">
                              ₦{r.totalCommissionEarnedNgn.toLocaleString()}
                            </p>
                            <p className="text-emerald-700">
                              Paid: ₦{r.totalCommissionPaidNgn.toLocaleString()}
                            </p>
                            <p className="text-[#B85908] font-semibold">
                              Unpaid: ₦{r.totalCommissionUnpaidNgn.toLocaleString()}
                            </p>
                          </td>
                          <td className="py-3.5 px-4 capitalize font-bold text-xs">
                            <span
                              className={
                                r.status === 'approved'
                                  ? 'text-emerald-700'
                                  : r.status === 'pending'
                                  ? 'text-[#B85908]'
                                  : 'text-rose-700'
                              }
                            >
                              {r.status}
                            </span>
                          </td>
                          <td className="py-3.5 px-6 text-right whitespace-nowrap">
                            {r.status !== 'approved' && (
                              <div className="inline-flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => handleApproveReferrer(r)}
                                  className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs cursor-pointer"
                                >
                                  Approve
                                </button>
                                {r.status === 'pending' && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setRejectReferrerTarget(r);
                                      setRejectReferrerReason('');
                                    }}
                                    className="px-3 py-1.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 font-bold text-xs hover:bg-rose-100 cursor-pointer"
                                  >
                                    Reject
                                  </button>
                                )}
                              </div>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Section B: Commissions Ledger & Payout Filters */}
            <div className="bg-white rounded-3xl border border-[#DCE6FA] overflow-hidden shadow-xs">
              <div className="p-5 sm:p-6 bg-[#EEF4FF] border-b border-[#DCE6FA] space-y-4">
                <div>
                  <h2 className="text-base font-bold text-[#101C36]">
                    Referral Commissions &amp; Payout Settlement Ledger
                  </h2>
                  <p className="text-xs text-slate-600">
                    Unpaid commissions are highlighted below. Mark commissions Paid manually only after sending the transfer.
                  </p>
                </div>

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    loadReferrals();
                  }}
                  className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5"
                >
                  <select
                    value={commStatusFilter}
                    onChange={(e) => setCommStatusFilter(e.target.value as any)}
                    className="px-3 py-2 bg-white border border-[#C5D6F5] rounded-xl text-xs font-semibold text-[#101C36]"
                  >
                    <option value="all">All Statuses</option>
                    <option value="not_paid">Unpaid Only</option>
                    <option value="paid">Paid Only</option>
                  </select>

                  <input
                    type="text"
                    value={commReferrerFilter}
                    onChange={(e) => setCommReferrerFilter(e.target.value)}
                    placeholder="Filter by referrer..."
                    className="px-3 py-2 bg-white border border-[#C5D6F5] rounded-xl text-xs text-[#101C36]"
                  />

                  <input
                    type="text"
                    value={commCompanyFilter}
                    onChange={(e) => setCommCompanyFilter(e.target.value)}
                    placeholder="Filter by company..."
                    className="px-3 py-2 bg-white border border-[#C5D6F5] rounded-xl text-xs text-[#101C36]"
                  />

                  <input
                    type="date"
                    value={commDateFrom}
                    onChange={(e) => setCommDateFrom(e.target.value)}
                    className="px-3 py-2 bg-white border border-[#C5D6F5] rounded-xl text-xs text-[#101C36]"
                    aria-label="Date from"
                  />

                  <input
                    type="date"
                    value={commDateTo}
                    onChange={(e) => setCommDateTo(e.target.value)}
                    className="px-3 py-2 bg-white border border-[#C5D6F5] rounded-xl text-xs text-[#101C36]"
                    aria-label="Date to"
                  />

                  <button
                    type="submit"
                    className="px-4 py-2 bg-[#101C36] text-white text-xs font-bold rounded-xl cursor-pointer"
                  >
                    Apply Filters
                  </button>
                </form>
              </div>

              {commissions.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500">
                  No referral commission records match these filters.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs sm:text-sm">
                    <thead className="bg-white text-slate-500 text-[11px] uppercase font-bold tracking-wider border-b border-[#DCE6FA]">
                      <tr>
                        <th className="py-3 px-6">Earned</th>
                        <th className="py-3 px-4">Referrer &amp; Bank Details</th>
                        <th className="py-3 px-4">Referred Company</th>
                        <th className="py-3 px-4 text-right">Commission</th>
                        <th className="py-3 px-4">Payout Status</th>
                        <th className="py-3 px-6 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EEF4FF]">
                      {commissions.map((comm) => {
                        const isUnpaid = comm.status === 'not_paid';
                        return (
                          <tr key={comm.id} className={isUnpaid ? 'bg-[#FFF9F2]' : 'hover:bg-[#EEF4FF]/50'}>
                            <td className="py-3.5 px-6 whitespace-nowrap tabular-nums text-xs text-slate-600">
                              {new Date(comm.earnedAt).toLocaleDateString()}
                            </td>
                            <td className="py-3.5 px-4 text-xs">
                              <p className="font-bold text-[#101C36]">
                                {comm.referrerLegalName}{' '}
                                <span className="font-mono text-[#2457D6]">(@{comm.referrerUsername})</span>
                              </p>
                              <p className="text-slate-600 tabular-nums">{comm.referrerPhone}</p>
                              <p className="text-slate-700 font-medium mt-0.5">
                                {comm.referrerBankName} ·{' '}
                                <span className="font-mono font-bold">{comm.referrerBankAccountNumber}</span> ·{' '}
                                {comm.referrerBankAccountName}
                              </p>
                            </td>
                            <td className="py-3.5 px-4 text-xs">
                              <p className="font-bold text-[#101C36]">{comm.referredCompanyName}</p>
                              <p className="font-mono text-[#2457D6]">{comm.referredCompanyCode}</p>
                              <p className="text-slate-500 tabular-nums">
                                Payment: ₦{Number(comm.paymentAmountNgn).toLocaleString()} ({comm.commissionPercentage}%)
                              </p>
                            </td>
                            <td className="py-3.5 px-4 text-right font-bold text-[#101C36] tabular-nums whitespace-nowrap">
                              ₦{Number(comm.commissionAmountNgn).toLocaleString()}
                            </td>
                            <td className="py-3.5 px-4 text-xs whitespace-nowrap">
                              {isUnpaid ? (
                                <span className="inline-flex items-center gap-1.5 font-bold text-[#B85908]">
                                  <span className="w-2 h-2 rounded-full bg-[#FF922E]" />
                                  <span>Not Paid</span>
                                </span>
                              ) : (
                                <div className="space-y-0.5">
                                  <span className="inline-flex items-center gap-1.5 font-bold text-emerald-700">
                                    <CheckCircle2 className="w-3.5 h-3.5" />
                                    <span>Paid</span>
                                  </span>
                                  {comm.payoutDate && (
                                    <p className="text-[11px] text-slate-500 tabular-nums">
                                      {new Date(comm.payoutDate).toLocaleDateString()} · Ref:{' '}
                                      {comm.paymentReference || '—'}
                                    </p>
                                  )}
                                </div>
                              )}
                            </td>
                            <td className="py-3.5 px-6 text-right whitespace-nowrap">
                              {isUnpaid ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setMarkPaidTarget(comm);
                                    setAmountPaidNgn(String(comm.commissionAmountNgn));
                                    setPayoutDate(new Date().toISOString().split('T')[0]);
                                    setPayoutReference('');
                                  }}
                                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs cursor-pointer shadow-xs"
                                >
                                  <DollarSign className="w-3.5 h-3.5" />
                                  <span>Mark Paid</span>
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => handleRevertUnpaid(comm)}
                                  className="px-3 py-1.5 rounded-xl bg-[#EEF4FF] hover:bg-[#DCE6FA] text-[#101C36] font-bold text-xs cursor-pointer"
                                >
                                  Revert Not Paid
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
            </div>
          </div>
        )}

        {/* 8. IN-APP NOTIFICATIONS & ANNOUNCEMENTS */}
        {activeTab === 'notifications' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Composer */}
            <div className="lg:col-span-6 bg-white rounded-3xl border border-[#DCE6FA] p-6 space-y-4 shadow-xs">
              <div>
                <h2 className="text-base font-bold text-[#101C36] flex items-center gap-2">
                  <Send className="w-4 h-4 text-[#2457D6]" />
                  <span>Send In-App Announcement</span>
                </h2>
                <p className="text-xs text-slate-500 mt-1">
                  Deliver announcements to the notification bell inside company workspaces. Supports paragraphs, **bold text**, and https:// links.
                </p>
              </div>

              <div className="space-y-3">
                <label className="block text-xs font-semibold text-[#101C36]">
                  Recipient Target (Choose One)
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="flex items-start gap-2.5 p-3 rounded-2xl border border-[#C5D6F5] bg-[#EEF4FF]/60 cursor-pointer text-xs">
                    <input
                      type="radio"
                      name="notifTarget"
                      checked={notifTargetType === 'all'}
                      onChange={() => setNotifTargetType('all')}
                      className="mt-0.5"
                    />
                    <div>
                      <span className="font-bold text-[#101C36] block">All registered companies</span>
                      <span className="text-slate-600">Platform-wide announcement</span>
                    </div>
                  </label>

                  <label className="flex items-start gap-2.5 p-3 rounded-2xl border border-[#C5D6F5] bg-[#EEF4FF]/60 cursor-pointer text-xs">
                    <input
                      type="radio"
                      name="notifTarget"
                      checked={notifTargetType === 'company'}
                      onChange={() => {
                        setNotifTargetType('company');
                        if (!notifTargetCompanyId && companies[0]) {
                          setNotifTargetCompanyId(companies[0].id);
                        }
                      }}
                      className="mt-0.5"
                    />
                    <div>
                      <span className="font-bold text-[#101C36] block">Specific company</span>
                      <span className="text-slate-600">Private to one company</span>
                    </div>
                  </label>
                </div>
              </div>

              {notifTargetType === 'company' && (
                <div className="space-y-2 p-3.5 rounded-2xl bg-[#EEF4FF] border border-[#C5D6F5]">
                  <input
                    type="text"
                    value={notifCompanyFilter}
                    onChange={(e) => setNotifCompanyFilter(e.target.value)}
                    placeholder="Filter companies by name or code..."
                    className="w-full px-3 py-2 bg-white border border-[#C5D6F5] rounded-xl text-xs text-[#101C36]"
                  />
                  <select
                    value={notifTargetCompanyId}
                    onChange={(e) => setNotifTargetCompanyId(e.target.value)}
                    className="w-full px-3 py-2 bg-white border border-[#C5D6F5] rounded-xl text-xs font-semibold text-[#101C36]"
                  >
                    {filteredNotifCompanies.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} ({c.code}) — {c.contactEmail}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-[#101C36] mb-1">
                  Notification Title *
                </label>
                <input
                  type="text"
                  value={notifTitle}
                  onChange={(e) => setNotifTitle(e.target.value)}
                  placeholder="e.g. Scheduled System Maintenance Notice"
                  className={INPUT_CLASS}
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#101C36] mb-1">
                  Message Content * (Separate paragraphs with blank lines)
                </label>
                <textarea
                  rows={5}
                  value={notifMessage}
                  onChange={(e) => setNotifMessage(e.target.value)}
                  placeholder="Write your announcement... Use **important text** for bold and https://stoqwise.com.ng for clickable links."
                  className="w-full px-3.5 py-2.5 bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl text-sm text-[#101C36] placeholder:text-slate-500 focus:bg-white focus:border-[#2457D6] focus:outline-none"
                />
              </div>

              {(notifTitle.trim() || notifMessage.trim()) && (
                <div className="p-4 rounded-2xl bg-[#F5F8FF] border border-[#DCE6FA] space-y-2">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-[#2457D6] block">
                    Live Recipient Preview
                  </span>
                  {notifTitle.trim() && (
                    <p className="text-sm font-bold text-[#101C36]">{notifTitle.trim()}</p>
                  )}
                  <div className="text-xs text-slate-700 leading-relaxed">
                    {renderFormattedRichText(notifMessage.trim())}
                  </div>
                </div>
              )}

              <button
                type="button"
                disabled={
                  !notifTitle.trim() ||
                  !notifMessage.trim() ||
                  (notifTargetType === 'company' && !notifTargetCompanyId)
                }
                onClick={() => setConfirmNotifOpen(true)}
                className="px-5 py-2.5 min-h-[44px] bg-gradient-to-r from-[#2457D6] to-[#1D46B8] disabled:opacity-50 text-white font-bold text-xs rounded-xl cursor-pointer shadow-sm"
              >
                Preview &amp; Send Notification
              </button>
            </div>

            {/* Sent Announcements History */}
            <div className="lg:col-span-6 bg-white rounded-3xl border border-[#DCE6FA] overflow-hidden shadow-xs">
              <div className="px-6 py-4 bg-[#EEF4FF] border-b border-[#DCE6FA] flex items-center justify-between">
                <div>
                  <h3 className="text-base font-bold text-[#101C36]">Sent Announcements Log</h3>
                  <p className="text-xs text-slate-600">Delivered notifications with read engagement count.</p>
                </div>
                <span className="text-xs font-bold text-[#2457D6] tabular-nums">
                  {sentNotifications.length} sent
                </span>
              </div>
              {sentNotifications.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500">
                  No announcements sent yet.
                </div>
              ) : (
                <div className="divide-y divide-[#EEF4FF] max-h-[580px] overflow-y-auto">
                  {sentNotifications.map((n) => (
                    <div key={n.id} className="p-5 space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <h4 className="text-sm font-bold text-[#101C36]">{n.title}</h4>
                        <span className="text-[11px] text-slate-500 tabular-nums shrink-0">
                          {new Date(n.createdAt).toLocaleString()}
                        </span>
                      </div>
                      <div className="text-xs text-slate-700 leading-relaxed">
                        {renderFormattedRichText(n.message)}
                      </div>
                      <div className="flex flex-wrap items-center gap-3 text-[11px] font-semibold pt-1">
                        <span className="px-2 py-0.5 rounded-md bg-[#EEF4FF] text-[#2457D6]">
                          Target:{' '}
                          {n.targetType === 'all'
                            ? 'All Companies'
                            : n.targetCompanyName || n.targetCompanyId}
                        </span>
                        <span className="text-slate-500 tabular-nums">
                          Read receipts: {n.readCount ?? 0} user(s)
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* 9. PAYMENT SETTINGS & OWNER SECURITY */}
        {activeTab === 'settings' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
            <div className="bg-white rounded-3xl border border-[#DCE6FA] p-6 space-y-4 shadow-xs">
              <div>
                <h2 className="text-base font-bold text-[#101C36]">
                  STOQWISE Receiving Payment Account
                </h2>
                <p className="text-xs text-slate-500 mt-1">
                  Displayed dynamically to every company on their Subscription &amp; Billing page.
                </p>
              </div>
              <form onSubmit={handleSavePaymentSettings} className="space-y-3.5">
                <div>
                  <label className="block text-xs font-semibold text-[#101C36] mb-1">Bank Name *</label>
                  <input
                    type="text"
                    required
                    value={bankName}
                    onChange={(e) => setBankName(e.target.value)}
                    className={INPUT_CLASS}
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#101C36] mb-1">Account Name *</label>
                  <input
                    type="text"
                    required
                    value={accountName}
                    onChange={(e) => setAccountName(e.target.value)}
                    className={INPUT_CLASS}
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#101C36] mb-1">Account Number *</label>
                  <input
                    type="text"
                    required
                    value={accountNumber}
                    onChange={(e) => setAccountNumber(e.target.value)}
                    className={`${INPUT_CLASS} font-mono tabular-nums`}
                  />
                </div>
                <button
                  type="submit"
                  disabled={savingSettings}
                  className="px-5 py-2.5 min-h-[42px] bg-gradient-to-r from-[#2457D6] to-[#1D46B8] text-white font-bold text-xs rounded-xl cursor-pointer shadow-sm"
                >
                  Save Payment Account Details
                </button>
              </form>
            </div>

            <div className="bg-white rounded-3xl border border-[#DCE6FA] p-6 space-y-4 shadow-xs">
              <div>
                <h2 className="text-base font-bold text-[#101C36] flex items-center gap-2">
                  <Key className="w-4 h-4 text-[#2457D6]" />
                  <span>Change Owner Admin Password</span>
                </h2>
                <p className="text-xs text-slate-500 mt-1">
                  Requires verification of your current owner password.
                </p>
              </div>
              <form onSubmit={handleChangeOwnerPassword} className="space-y-3">
                <PasswordInput
                  required
                  value={currPass}
                  onChange={(e) => setCurrPass(e.target.value)}
                  placeholder="Current owner password"
                  className={INPUT_CLASS}
                />
                <PasswordInput
                  required
                  minLength={8}
                  value={newPass}
                  onChange={(e) => setNewPass(e.target.value)}
                  placeholder="New owner password (min 8 chars)"
                  className={INPUT_CLASS}
                />
                <PasswordInput
                  required
                  minLength={8}
                  value={confirmNewPass}
                  onChange={(e) => setConfirmNewPass(e.target.value)}
                  placeholder="Confirm new owner password"
                  className={INPUT_CLASS}
                />
                <button
                  type="submit"
                  disabled={changingPass}
                  className="px-5 py-2.5 min-h-[42px] bg-gradient-to-r from-[#2457D6] to-[#1D46B8] text-white font-bold text-xs rounded-xl cursor-pointer shadow-sm"
                >
                  {changingPass ? 'Updating Password...' : 'Update Owner Password'}
                </button>
              </form>
            </div>
          </div>
        )}

        {/* 10. AUDIT LOGS */}
        {activeTab === 'logs' && (
          <div className="bg-white rounded-3xl border border-[#DCE6FA] overflow-hidden shadow-xs">
            <div className="px-6 py-4 bg-[#EEF4FF] border-b border-[#DCE6FA] flex items-center justify-between">
              <h2 className="text-base font-bold text-[#101C36]">Platform Owner Audit Log</h2>
              <span className="text-xs font-bold text-[#2457D6] tabular-nums">
                {dataLoading ? 'Refreshing...' : `${logs.length} event(s)`}
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-white text-slate-500 text-[11px] uppercase font-bold tracking-wider border-b border-[#DCE6FA]">
                  <tr>
                    <th className="py-3 px-5">Timestamp</th>
                    <th className="py-3 px-4">Action</th>
                    <th className="py-3 px-4">Target Entity</th>
                    <th className="py-3 px-4">Previous Value</th>
                    <th className="py-3 px-4">New Value</th>
                    <th className="py-3 px-4">Performed By</th>
                    <th className="py-3 px-5">Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EEF4FF]">
                  {logs.map((l) => (
                    <tr key={l.id} className="hover:bg-[#EEF4FF]/40">
                      <td className="py-3 px-5 whitespace-nowrap tabular-nums text-slate-500">
                        {new Date(l.timestamp).toLocaleString()}
                      </td>
                      <td className="py-3 px-4 font-mono font-bold text-[#2457D6]">{l.action}</td>
                      <td className="py-3 px-4 font-mono text-slate-600">
                        {l.entityType} · {l.entityId}
                      </td>
                      <td className="py-3 px-4 text-slate-500 max-w-[180px] break-words">
                        {l.previousValue || '—'}
                      </td>
                      <td className="py-3 px-4 font-semibold text-[#101C36] max-w-[200px] break-words">
                        {l.newValue || '—'}
                      </td>
                      <td className="py-3 px-4 font-semibold text-slate-700 whitespace-nowrap">
                        {l.performedBy || 'Platform Owner'}
                      </td>
                      <td className="py-3 px-5 text-[#101C36] min-w-[220px]">{l.details}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* 11. AUTOMATED MESSAGE MONITOR */}
        {activeTab === 'sms_centre' && adminToken && (
          <AdminSmsMonitorView adminToken={adminToken} />
        )}
      </main>

      {/* Pricing Confirmation Modal */}
      {confirmPricingOpen && (
        <ModalPortal onClose={() => !modalBusy && setConfirmPricingOpen(false)}>
          <div
            onClick={() => !modalBusy && setConfirmPricingOpen(false)}
            className="fixed inset-0 z-[100] bg-[#101C36]/70 backdrop-blur-xs flex items-center justify-center p-4"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="bg-white rounded-3xl max-w-md w-full p-6 space-y-4 border border-[#DCE6FA] shadow-2xl"
            >
              <h3 className="text-base font-bold text-[#101C36]">Confirm Subscription Pricing Update</h3>
              <div className="p-4 rounded-2xl bg-[#EEF4FF] border border-[#C5D6F5] text-xs space-y-1.5 tabular-nums">
                <p>
                  <span className="text-slate-600">PRO Monthly / Annual:</span>{' '}
                  <strong className="text-[#2457D6]">₦{Number(monthlyPriceInput || 0).toLocaleString()}</strong> /{' '}
                  <strong className="text-emerald-700">₦{Number(annualPriceInput || 0).toLocaleString()}</strong>
                </p>
                <p>
                  <span className="text-slate-600">BUSINESS Monthly / Annual:</span>{' '}
                  <strong className="text-[#2457D6]">₦{Number(businessPriceInput || 0).toLocaleString()}</strong> /{' '}
                  <strong className="text-emerald-700">₦{Number(businessAnnualPriceInput || 0).toLocaleString()}</strong>
                </p>
                <p>
                  <span className="text-slate-600">Policy:</span>{' '}
                  <strong className="text-[#101C36]">
                    {pricingApplyMode === 'new_only'
                      ? 'Apply to new subscriptions only (lock existing companies)'
                      : 'Apply to existing customers at next renewal'}
                  </strong>
                </p>
              </div>
              <p className="text-xs text-slate-600">
                Active paid billing cycles will never be shortened or altered. Confirm to save this update and record it in pricing history.
              </p>
              <div className="flex gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setConfirmPricingOpen(false)}
                  className="flex-1 py-2.5 bg-[#EEF4FF] text-[#101C36] font-bold text-xs rounded-xl cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={modalBusy}
                  onClick={handleConfirmSavePricing}
                  className="flex-1 py-2.5 bg-[#2457D6] text-white font-bold text-xs rounded-xl cursor-pointer"
                >
                  {modalBusy ? 'Saving...' : 'Confirm & Save'}
                </button>
              </div>
            </div>
          </div>
        </ModalPortal>
      )}

      {/* Manage Company Trial Modal */}
      {trialModalTarget && (
        <ModalPortal onClose={() => !modalBusy && setTrialModalTarget(null)}>
          <div
            onClick={() => !modalBusy && setTrialModalTarget(null)}
            className="fixed inset-0 z-[100] bg-[#101C36]/70 backdrop-blur-xs flex items-center justify-center p-4"
          >
            <form
              onSubmit={handleManageCompanyTrialSubmit}
              onClick={(e) => e.stopPropagation()}
              className="bg-white rounded-3xl max-w-md w-full p-6 space-y-4 border border-[#DCE6FA] shadow-2xl"
            >
              <h3 className="text-base font-bold text-[#101C36]">
                Manage Trial — {trialModalTarget.name}
              </h3>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setTrialActionType('extend_days')}
                  className={`py-2 px-3 rounded-xl text-xs font-bold cursor-pointer border ${
                    trialActionType === 'extend_days'
                      ? 'bg-[#101C36] text-white border-[#101C36]'
                      : 'bg-[#EEF4FF] text-[#101C36] border-[#C5D6F5]'
                  }`}
                >
                  Extend +N Days
                </button>
                <button
                  type="button"
                  onClick={() => setTrialActionType('set_custom_expiry')}
                  className={`py-2 px-3 rounded-xl text-xs font-bold cursor-pointer border ${
                    trialActionType === 'set_custom_expiry'
                      ? 'bg-[#101C36] text-white border-[#101C36]'
                      : 'bg-[#EEF4FF] text-[#101C36] border-[#C5D6F5]'
                  }`}
                >
                  Custom Expiry Date
                </button>
              </div>

              {trialActionType === 'extend_days' ? (
                <div>
                  <label className="block text-xs font-semibold text-[#101C36] mb-1">
                    Add Days to Trial *
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={3650}
                    required
                    value={trialExtendDays}
                    onChange={(e) => setTrialExtendDays(e.target.value)}
                    className={`${INPUT_CLASS} font-bold tabular-nums`}
                  />
                </div>
              ) : (
                <div>
                  <label className="block text-xs font-semibold text-[#101C36] mb-1">
                    Custom Trial Expiry Date *
                  </label>
                  <input
                    type="date"
                    required
                    value={trialCustomDate}
                    onChange={(e) => setTrialCustomDate(e.target.value)}
                    className={INPUT_CLASS}
                  />
                </div>
              )}

              <div className="flex gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setTrialModalTarget(null)}
                  className="flex-1 py-2.5 bg-[#EEF4FF] text-[#101C36] font-bold text-xs rounded-xl cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={modalBusy}
                  className="flex-1 py-2.5 bg-[#2457D6] text-white font-bold text-xs rounded-xl cursor-pointer"
                >
                  {modalBusy ? 'Updating...' : 'Apply Trial Change'}
                </button>
              </div>
            </form>
          </div>
        </ModalPortal>
      )}

      {/* Company Detail Inspector Modal */}
      {(inspectLoading || inspectDetail) && (
        <ModalPortal onClose={() => !inspectLoading && setInspectDetail(null)}>
          <div
            onClick={() => !inspectLoading && setInspectDetail(null)}
            className="fixed inset-0 z-[100] bg-[#101C36]/75 backdrop-blur-xs flex items-center justify-center p-4"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="bg-white rounded-3xl max-w-4xl w-full max-h-[90vh] overflow-y-auto p-6 space-y-5 border border-[#DCE6FA] shadow-2xl"
            >
              {inspectLoading || !inspectDetail ? (
                <div className="py-12 text-center text-xs font-bold text-slate-600">
                  Loading company telemetry from Cloud SQL...
                </div>
              ) : (
                <>
                  <div className="flex items-start justify-between gap-4 border-b border-[#DCE6FA] pb-4">
                    <div>
                      <div className="flex items-center gap-2.5 flex-wrap">
                        <h3 className="text-lg font-bold text-[#101C36]">{inspectDetail.company.name}</h3>
                        <span className="font-mono text-xs font-bold text-[#2457D6] bg-[#EEF4FF] px-2.5 py-0.5 rounded-lg">
                          {inspectDetail.company.code}
                        </span>
                        <span className="px-2.5 py-0.5 rounded-lg bg-slate-100 text-xs font-bold capitalize text-[#101C36]">
                          {inspectDetail.subscription.effectiveStatus} · {inspectDetail.subscription.planName}
                        </span>
                      </div>
                      <p className="text-xs text-slate-600 mt-1">
                        {inspectDetail.company.contactEmail} · {inspectDetail.company.contactPhone} ·{' '}
                        {inspectDetail.company.state}
                      </p>
                      <p className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                        Registered {new Date(inspectDetail.company.createdAt).toLocaleString()} · Last activity{' '}
                        {new Date(inspectDetail.stats.lastActivityAt).toLocaleString()}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setInspectDetail(null)}
                      className="p-2 rounded-xl bg-[#EEF4FF] text-[#101C36] cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  {/* Quick Actions */}
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => openManualPaymentModal(inspectDetail.company.id)}
                      className="px-3.5 py-2 rounded-xl bg-emerald-600 text-white text-xs font-bold cursor-pointer"
                    >
                      Record Manual Payment
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setSubOverrideTarget({
                          companyId: inspectDetail.company.id,
                          companyName: inspectDetail.company.name,
                          currentStatus: inspectDetail.subscription.effectiveStatus,
                        });
                        setSubOverrideStatus(
                          inspectDetail.subscription.effectiveStatus === 'suspended'
                            ? 'active'
                            : inspectDetail.subscription.effectiveStatus
                        );
                        setSubOverrideTier(
                          inspectDetail.subscription.subscriptionTier === 'business' ? 'business' : 'pro'
                        );
                        setSubOverridePlan('monthly');
                      }}
                      className="px-3.5 py-2 rounded-xl bg-[#EEF4FF] border border-[#C5D6F5] text-[#2457D6] text-xs font-bold cursor-pointer"
                    >
                      Adjust Subscription
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setTrialModalTarget({
                          ...inspectDetail.company,
                          consignmentCount: inspectDetail.stats.consignmentsCount,
                          parcelCount: inspectDetail.stats.parcelsReceived,
                          staffCount: inspectDetail.stats.registeredUsersCount,
                        });
                        setTrialActionType('extend_days');
                        setTrialExtendDays('7');
                      }}
                      className="px-3.5 py-2 rounded-xl bg-[#EEF4FF] border border-[#C5D6F5] text-[#101C36] text-xs font-bold cursor-pointer"
                    >
                      Manage Trial
                    </button>
                    <button
                      type="button"
                      disabled={aiToggleBusyId === inspectDetail.company.id}
                      onClick={() =>
                        handleToggleAiScanner(
                          inspectDetail.company.id,
                          inspectDetail.company.aiScannerEnabled === false
                        )
                      }
                      className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border text-xs font-bold cursor-pointer ${
                        inspectDetail.company.aiScannerEnabled !== false
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                          : 'bg-slate-100 border-slate-200 text-slate-600'
                      }`}
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>
                        AI Waybill Scanner: {inspectDetail.company.aiScannerEnabled !== false ? 'Enabled' : 'Disabled'}
                      </span>
                    </button>
                  </div>

                  {/* Stats */}
                  <div className="grid grid-cols-2 sm:grid-cols-6 gap-3 tabular-nums text-xs">
                    <div className="p-3 rounded-2xl bg-[#EEF4FF]">
                      <span className="text-slate-500 block">Users</span>
                      <span className="text-lg font-bold">{inspectDetail.stats.registeredUsersCount}</span>
                    </div>
                    <div className="p-3 rounded-2xl bg-[#EEF4FF]">
                      <span className="text-slate-500 block">Branches</span>
                      <span className="text-lg font-bold">{inspectDetail.stats.branchesCount}</span>
                    </div>
                    <div className="p-3 rounded-2xl bg-[#EEF4FF]">
                      <span className="text-slate-500 block">Consignments</span>
                      <span className="text-lg font-bold">{inspectDetail.stats.consignmentsCount}</span>
                    </div>
                    <div className="p-3 rounded-2xl bg-[#EEF4FF]">
                      <span className="text-slate-500 block">Received</span>
                      <span className="text-lg font-bold text-[#2457D6]">{inspectDetail.stats.parcelsReceived}</span>
                    </div>
                    <div className="p-3 rounded-2xl bg-[#EEF4FF]">
                      <span className="text-slate-500 block">Collected</span>
                      <span className="text-lg font-bold text-emerald-700">{inspectDetail.stats.parcelsCollected}</span>
                    </div>
                    <div className="p-3 rounded-2xl bg-[#EEF4FF]">
                      <span className="text-slate-500 block">Pending</span>
                      <span className="text-lg font-bold text-[#B85908]">{inspectDetail.stats.pendingCollections}</span>
                    </div>
                  </div>

                  {/* Users & Branches */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                    <div className="p-4 rounded-2xl border border-[#DCE6FA] space-y-2">
                      <h4 className="font-bold text-[#101C36]">Registered Accounts ({inspectDetail.users.length})</h4>
                      <div className="space-y-1.5 max-h-40 overflow-y-auto">
                        {inspectDetail.users.map((u) => (
                          <div key={u.id} className="flex items-center justify-between gap-2 py-1 border-b border-[#EEF4FF]">
                            <div>
                              <p className="font-semibold text-[#101C36]">{u.fullName}</p>
                              <p className="text-slate-500">{u.email}</p>
                            </div>
                            <span className="capitalize font-bold text-[#2457D6]">{u.role}</span>
                          </div>
                        ))}
                      </div>
                    </div>

                    <div className="p-4 rounded-2xl border border-[#DCE6FA] space-y-2">
                      <h4 className="font-bold text-[#101C36]">Branches ({inspectDetail.branches.length})</h4>
                      <div className="space-y-1.5 max-h-40 overflow-y-auto">
                        {inspectDetail.branches.map((b) => (
                          <div key={b.id} className="flex items-center justify-between gap-2 py-1 border-b border-[#EEF4FF]">
                            <div>
                              <p className="font-semibold text-[#101C36]">{b.name}</p>
                              <p className="text-slate-500">{b.state} · {b.phone}</p>
                            </div>
                            <span className="font-mono font-bold text-[#2457D6]">{b.code}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Payments & Activity */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                    <div className="p-4 rounded-2xl border border-[#DCE6FA] space-y-2">
                      <h4 className="font-bold text-[#101C36]">Payment History ({inspectDetail.payments.length})</h4>
                      {inspectDetail.payments.length === 0 ? (
                        <p className="text-slate-400">No payments submitted yet.</p>
                      ) : (
                        <div className="space-y-1.5 max-h-44 overflow-y-auto tabular-nums">
                          {inspectDetail.payments.map((p) => (
                            <div key={p.id} className="flex items-center justify-between py-1 border-b border-[#EEF4FF]">
                              <div>
                                <p className="font-bold text-[#101C36]">
                                  ₦{p.amountNgn.toLocaleString()} ({p.planName})
                                </p>
                                <p className="text-slate-500">{new Date(p.createdAt).toLocaleDateString()}</p>
                              </div>
                              <span className="capitalize font-bold">{p.status}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="p-4 rounded-2xl border border-[#DCE6FA] space-y-2">
                      <h4 className="font-bold text-[#101C36]">Recent Company Logs</h4>
                      {inspectDetail.recentAuditLogs.length === 0 ? (
                        <p className="text-slate-400">No recent audit logs.</p>
                      ) : (
                        <div className="space-y-1.5 max-h-44 overflow-y-auto">
                          {inspectDetail.recentAuditLogs.map((al) => (
                            <div key={al.id} className="py-1 border-b border-[#EEF4FF]">
                              <p className="font-semibold text-[#101C36]">
                                {al.action} · <span className="text-slate-500 font-normal">{al.userName}</span>
                              </p>
                              <p className="text-slate-500 truncate">{al.details || al.entityType}</p>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>
        </ModalPortal>
      )}

      {/* Adjust Subscription Modal */}
      {subOverrideTarget && (
        <ModalPortal onClose={() => !modalBusy && setSubOverrideTarget(null)}>
          <div
            onClick={() => !modalBusy && setSubOverrideTarget(null)}
            className="fixed inset-0 z-[100] bg-[#101C36]/70 backdrop-blur-xs flex items-center justify-center p-4"
          >
            <form
              onSubmit={handleUpdateCompanySubscriptionSubmit}
              onClick={(e) => e.stopPropagation()}
              className="bg-white rounded-3xl max-w-md w-full p-6 space-y-4 border border-[#DCE6FA] shadow-2xl"
            >
              <h3 className="text-base font-bold text-[#101C36]">
                Adjust Subscription — {subOverrideTarget.companyName}
              </h3>

              <div>
                <label className="block text-xs font-semibold text-[#101C36] mb-1">
                  Subscription Status *
                </label>
                <select
                  value={subOverrideStatus}
                  onChange={(e) => setSubOverrideStatus(e.target.value as SubscriptionStatus)}
                  className={INPUT_CLASS}
                >
                  <option value="active">Active Paid Subscription</option>
                  <option value="trial">Free Trial</option>
                  <option value="expired">Expired (Read-Only Retention)</option>
                  <option value="suspended">Suspended</option>
                </select>
              </div>

              {subOverrideStatus === 'active' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-[#101C36] mb-1">
                      Subscription Tier
                    </label>
                    <select
                      value={subOverrideTier}
                      onChange={(e) => setSubOverrideTier(e.target.value as SubscriptionTier)}
                      className={INPUT_CLASS}
                    >
                      <option value="pro">STOQWISE PRO (2 br · 3 wk)</option>
                      <option value="business">STOQWISE BUSINESS (4 br · 6 wk)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#101C36] mb-1">
                      Billing Cycle
                    </label>
                    <select
                      value={subOverridePlan}
                      onChange={(e) => {
                        const next = e.target.value as BillingCycle;
                        setSubOverridePlan(next);
                        setSubOverrideDays(next === 'annual' ? '365' : '30');
                      }}
                      className={INPUT_CLASS}
                    >
                      <option value="monthly">Monthly (30 days)</option>
                      <option value="annual">Annual (365 days)</option>
                    </select>
                  </div>
                </div>
              )}

              {(subOverrideStatus === 'active' || subOverrideStatus === 'trial') && (
                <>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setSubOverrideMode('days')}
                      className={`py-2 rounded-xl text-xs font-bold cursor-pointer border ${
                        subOverrideMode === 'days'
                          ? 'bg-[#101C36] text-white border-[#101C36]'
                          : 'bg-[#EEF4FF] text-[#101C36] border-[#C5D6F5]'
                      }`}
                    >
                      Extend / Grant Days
                    </button>
                    <button
                      type="button"
                      onClick={() => setSubOverrideMode('date')}
                      className={`py-2 rounded-xl text-xs font-bold cursor-pointer border ${
                        subOverrideMode === 'date'
                          ? 'bg-[#101C36] text-white border-[#101C36]'
                          : 'bg-[#EEF4FF] text-[#101C36] border-[#C5D6F5]'
                      }`}
                    >
                      Set Custom Expiry Date
                    </button>
                  </div>

                  {subOverrideMode === 'days' ? (
                    <div>
                      <label className="block text-xs font-semibold text-[#101C36] mb-1">
                        Duration (Days) *
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={3650}
                        required
                        value={subOverrideDays}
                        onChange={(e) => setSubOverrideDays(e.target.value)}
                        className={`${INPUT_CLASS} font-bold tabular-nums`}
                      />
                    </div>
                  ) : (
                    <div>
                      <label className="block text-xs font-semibold text-[#101C36] mb-1">
                        Expiry Date *
                      </label>
                      <input
                        type="date"
                        required
                        value={subOverrideEndDate}
                        onChange={(e) => setSubOverrideEndDate(e.target.value)}
                        className={INPUT_CLASS}
                      />
                    </div>
                  )}
                </>
              )}

              <div className="flex gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setSubOverrideTarget(null)}
                  className="flex-1 py-2.5 bg-[#EEF4FF] text-[#101C36] font-bold text-xs rounded-xl cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={modalBusy}
                  className="flex-1 py-2.5 bg-[#2457D6] text-white font-bold text-xs rounded-xl cursor-pointer"
                >
                  {modalBusy ? 'Saving...' : 'Update Subscription'}
                </button>
              </div>
            </form>
          </div>
        </ModalPortal>
      )}

      {/* Record Manual Payment Modal */}
      {manualPayOpen && (
        <ModalPortal onClose={() => !modalBusy && setManualPayOpen(false)}>
          <div
            onClick={() => !modalBusy && setManualPayOpen(false)}
            className="fixed inset-0 z-[100] bg-[#101C36]/70 backdrop-blur-xs flex items-center justify-center p-4"
          >
            <form
              onSubmit={handleRecordManualPayment}
              onClick={(e) => e.stopPropagation()}
              className="bg-white rounded-3xl max-w-md w-full p-6 space-y-4 border border-[#DCE6FA] shadow-2xl"
            >
              <h3 className="text-base font-bold text-[#101C36]">
                Record Manual Subscription Payment
              </h3>

              <div>
                <label className="block text-xs font-semibold text-[#101C36] mb-1">Company *</label>
                <select
                  required
                  value={manualPayCompanyId}
                  onChange={(e) => handleManualPaySelectionChange(e.target.value, manualPayTier, manualPayCycle)}
                  className={INPUT_CLASS}
                >
                  {companies.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.code})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#101C36] mb-1">Plan Tier *</label>
                  <select
                    value={manualPayTier}
                    onChange={(e) =>
                      handleManualPaySelectionChange(
                        manualPayCompanyId,
                        e.target.value as SubscriptionTier,
                        manualPayCycle
                      )
                    }
                    className={INPUT_CLASS}
                  >
                    <option value="pro">STOQWISE PRO</option>
                    <option value="business">STOQWISE BUSINESS</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#101C36] mb-1">Billing Cycle *</label>
                  <select
                    value={manualPayCycle}
                    onChange={(e) =>
                      handleManualPaySelectionChange(
                        manualPayCompanyId,
                        manualPayTier,
                        e.target.value as BillingCycle
                      )
                    }
                    className={INPUT_CLASS}
                  >
                    <option value="monthly">Monthly (30 days)</option>
                    <option value="annual">Annual (365 days)</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#101C36] mb-1">Amount (NGN) *</label>
                  <input
                    type="number"
                    min={0}
                    required
                    value={manualPayAmount}
                    onChange={(e) => setManualPayAmount(e.target.value)}
                    className={`${INPUT_CLASS} font-bold tabular-nums`}
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#101C36] mb-1">Payment Date *</label>
                  <input
                    type="date"
                    required
                    value={manualPayDate}
                    onChange={(e) => setManualPayDate(e.target.value)}
                    className={INPUT_CLASS}
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#101C36] mb-1">Transfer Reference</label>
                <input
                  type="text"
                  value={manualPayRef}
                  onChange={(e) => setManualPayRef(e.target.value)}
                  placeholder="Optional bank transfer reference"
                  className={INPUT_CLASS}
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#101C36] mb-1">Admin Notes</label>
                <input
                  type="text"
                  value={manualPayNotes}
                  onChange={(e) => setManualPayNotes(e.target.value)}
                  placeholder="e.g. Direct cash/transfer verified by owner"
                  className={INPUT_CLASS}
                />
              </div>

              <div className="flex gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setManualPayOpen(false)}
                  className="flex-1 py-2.5 bg-[#EEF4FF] text-[#101C36] font-bold text-xs rounded-xl cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={modalBusy}
                  className="flex-1 py-2.5 bg-emerald-600 text-white font-bold text-xs rounded-xl cursor-pointer"
                >
                  {modalBusy ? 'Recording...' : 'Record & Activate'}
                </button>
              </div>
            </form>
          </div>
        </ModalPortal>
      )}

      {/* Notification Send Confirmation Modal */}
      {confirmNotifOpen && (
        <ModalPortal onClose={() => !modalBusy && setConfirmNotifOpen(false)}>
          <div
            onClick={() => !modalBusy && setConfirmNotifOpen(false)}
            className="fixed inset-0 z-[100] bg-[#101C36]/70 backdrop-blur-xs flex items-center justify-center p-4"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="bg-white rounded-3xl max-w-md w-full p-6 space-y-4 border border-[#DCE6FA] shadow-2xl"
            >
              <h3 className="text-base font-bold text-[#101C36]">Confirm In-App Notification Delivery</h3>
              <p className="text-xs text-slate-600">
                Recipient:{' '}
                <strong className="text-[#2457D6]">
                  {notifTargetType === 'all'
                    ? 'All Registered Companies'
                    : companies.find((c) => c.id === notifTargetCompanyId)?.name || notifTargetCompanyId}
                </strong>
              </p>
              <div className="p-4 rounded-2xl bg-[#EEF4FF] border border-[#C5D6F5] space-y-2 max-h-60 overflow-y-auto">
                <p className="text-sm font-bold text-[#101C36]">{notifTitle.trim()}</p>
                <div className="text-xs text-slate-700 leading-relaxed">
                  {renderFormattedRichText(notifMessage.trim())}
                </div>
              </div>
              <div className="flex gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setConfirmNotifOpen(false)}
                  className="flex-1 py-2.5 bg-[#EEF4FF] text-[#101C36] font-bold text-xs rounded-xl cursor-pointer"
                >
                  Back to Edit
                </button>
                <button
                  type="button"
                  disabled={modalBusy}
                  onClick={handleConfirmSendNotification}
                  className="flex-1 py-2.5 bg-[#2457D6] text-white font-bold text-xs rounded-xl cursor-pointer"
                >
                  {modalBusy ? 'Sending...' : 'Confirm & Send'}
                </button>
              </div>
            </div>
          </div>
        </ModalPortal>
      )}

      {/* Proof Image Lightbox */}
      {previewEvidence && (
        <ModalPortal onClose={() => setPreviewEvidence(null)}>
          <div
            onClick={() => setPreviewEvidence(null)}
            role="dialog"
            aria-modal="true"
            className="fixed inset-0 z-[100] bg-[#101C36]/80 backdrop-blur-xs flex items-center justify-center p-4 overflow-hidden"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="relative max-w-2xl max-h-[90vh] bg-white rounded-3xl p-4 shadow-2xl border border-[#DCE6FA] animate-stoq-modal"
            >
              <button
                type="button"
                onClick={() => setPreviewEvidence(null)}
                className="absolute top-3 right-3 p-2 rounded-full bg-[#101C36] text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
              <img
                src={previewEvidence}
                alt="Payment proof"
                className="max-h-[80vh] w-auto mx-auto rounded-2xl object-contain"
              />
            </div>
          </div>
        </ModalPortal>
      )}

      {/* Suspend Company Modal */}
      {suspendTarget && (
        <ModalPortal onClose={() => !modalBusy && setSuspendTarget(null)}>
          <div
            onClick={() => !modalBusy && setSuspendTarget(null)}
            className="fixed inset-0 z-[100] bg-[#101C36]/65 backdrop-blur-xs flex items-center justify-center p-4"
          >
            <form
              onSubmit={handleSuspendCompany}
              onClick={(e) => e.stopPropagation()}
              className="bg-white rounded-3xl max-w-md w-full p-6 space-y-4 border border-[#DCE6FA] shadow-2xl"
            >
              <h3 className="text-base font-bold text-[#101C36]">Suspend {suspendTarget.name}?</h3>
              <p className="text-xs text-slate-600">
                Existing parcel records remain preserved, while company operations and billing access are paused until reactivated.
              </p>
              <input
                type="text"
                value={suspendReason}
                onChange={(e) => setSuspendReason(e.target.value)}
                placeholder="Reason for suspension (optional)"
                className={INPUT_CLASS}
              />
              <div className="flex gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setSuspendTarget(null)}
                  className="flex-1 py-2.5 bg-[#EEF4FF] text-[#101C36] font-bold text-xs rounded-xl cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={modalBusy}
                  className="flex-1 py-2.5 bg-rose-600 text-white font-bold text-xs rounded-xl cursor-pointer"
                >
                  {modalBusy ? 'Suspending...' : 'Confirm Suspend'}
                </button>
              </div>
            </form>
          </div>
        </ModalPortal>
      )}

      {/* Reject Payment Modal */}
      {rejectPaymentTarget && (
        <ModalPortal onClose={() => !modalBusy && setRejectPaymentTarget(null)}>
          <div
            onClick={() => !modalBusy && setRejectPaymentTarget(null)}
            className="fixed inset-0 z-[100] bg-[#101C36]/65 backdrop-blur-xs flex items-center justify-center p-4"
          >
            <form
              onSubmit={handleRejectPayment}
              onClick={(e) => e.stopPropagation()}
              className="bg-white rounded-3xl max-w-md w-full p-6 space-y-4 border border-[#DCE6FA] shadow-2xl"
            >
              <h3 className="text-base font-bold text-[#101C36]">
                Reject Payment from {rejectPaymentTarget.companyName}
              </h3>
              <input
                type="text"
                required
                value={rejectPaymentReason}
                onChange={(e) => setRejectPaymentReason(e.target.value)}
                placeholder="Reason shown to company (e.g. Receipt amount unclear)"
                className={INPUT_CLASS}
              />
              <div className="flex gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setRejectPaymentTarget(null)}
                  className="flex-1 py-2.5 bg-[#EEF4FF] text-[#101C36] font-bold text-xs rounded-xl cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={modalBusy}
                  className="flex-1 py-2.5 bg-rose-600 text-white font-bold text-xs rounded-xl cursor-pointer"
                >
                  {modalBusy ? 'Rejecting...' : 'Confirm Reject'}
                </button>
              </div>
            </form>
          </div>
        </ModalPortal>
      )}

      {/* Reject Referrer Modal */}
      {rejectReferrerTarget && (
        <ModalPortal onClose={() => !modalBusy && setRejectReferrerTarget(null)}>
          <div
            onClick={() => !modalBusy && setRejectReferrerTarget(null)}
            className="fixed inset-0 z-[100] bg-[#101C36]/65 backdrop-blur-xs flex items-center justify-center p-4"
          >
            <form
              onSubmit={handleRejectReferrer}
              onClick={(e) => e.stopPropagation()}
              className="bg-white rounded-3xl max-w-md w-full p-6 space-y-4 border border-[#DCE6FA] shadow-2xl"
            >
              <h3 className="text-base font-bold text-[#101C36]">
                Decline Referrer @{rejectReferrerTarget.stoqwiseUsername}
              </h3>
              <input
                type="text"
                required
                value={rejectReferrerReason}
                onChange={(e) => setRejectReferrerReason(e.target.value)}
                placeholder="Reason for declining application"
                className={INPUT_CLASS}
              />
              <div className="flex gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setRejectReferrerTarget(null)}
                  className="flex-1 py-2.5 bg-[#EEF4FF] text-[#101C36] font-bold text-xs rounded-xl cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={modalBusy}
                  className="flex-1 py-2.5 bg-rose-600 text-white font-bold text-xs rounded-xl cursor-pointer"
                >
                  Confirm Decline
                </button>
              </div>
            </form>
          </div>
        </ModalPortal>
      )}

      {/* Mark Commission Paid Modal */}
      {markPaidTarget && (
        <ModalPortal onClose={() => !modalBusy && setMarkPaidTarget(null)}>
          <div
            onClick={() => !modalBusy && setMarkPaidTarget(null)}
            className="fixed inset-0 z-[100] bg-[#101C36]/65 backdrop-blur-xs flex items-center justify-center p-4"
          >
            <form
              onSubmit={handleConfirmMarkPaid}
              onClick={(e) => e.stopPropagation()}
              className="bg-white rounded-3xl max-w-md w-full p-6 space-y-4 border border-[#DCE6FA] shadow-2xl"
            >
              <h3 className="text-base font-bold text-[#101C36]">Record Commission Payout</h3>
              <div className="p-3 rounded-xl bg-[#EEF4FF] border border-[#C5D6F5] text-xs space-y-1">
                <p className="font-bold text-[#101C36]">
                  {markPaidTarget.referrerLegalName} (@{markPaidTarget.referrerUsername})
                </p>
                <p>
                  {markPaidTarget.referrerBankName} ·{' '}
                  <span className="font-mono font-bold">{markPaidTarget.referrerBankAccountNumber}</span> (
                  {markPaidTarget.referrerBankAccountName})
                </p>
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#101C36] mb-1">Payout Date *</label>
                <input
                  type="date"
                  required
                  value={payoutDate}
                  onChange={(e) => setPayoutDate(e.target.value)}
                  className={INPUT_CLASS}
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#101C36] mb-1">Amount Paid (NGN) *</label>
                <input
                  type="number"
                  required
                  min={1}
                  value={amountPaidNgn}
                  onChange={(e) => setAmountPaidNgn(e.target.value)}
                  className={`${INPUT_CLASS} tabular-nums font-bold`}
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#101C36] mb-1">Transfer Reference *</label>
                <input
                  type="text"
                  required
                  value={payoutReference}
                  onChange={(e) => setPayoutReference(e.target.value)}
                  placeholder="e.g. PALM-TRX-994821"
                  className={INPUT_CLASS}
                />
              </div>
              <div className="flex gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setMarkPaidTarget(null)}
                  className="flex-1 py-2.5 bg-[#EEF4FF] text-[#101C36] font-bold text-xs rounded-xl cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={modalBusy}
                  className="flex-1 py-2.5 bg-emerald-600 text-white font-bold text-xs rounded-xl cursor-pointer"
                >
                  {modalBusy ? 'Saving...' : 'Confirm Payout'}
                </button>
              </div>
            </form>
          </div>
        </ModalPortal>
      )}
    </div>
  );
};
