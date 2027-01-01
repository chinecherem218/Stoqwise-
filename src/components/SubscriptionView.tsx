import React, { useState, useEffect, useCallback } from 'react';
import { useAuth } from '../context/AuthContext';
import {
  CompanySubscriptionInfo,
  PaymentReceivingDetails,
  SubscriptionPayment,
  SubscriptionTier,
  STOQWISE_PLAN_CONFIG,
  BillingCycle,
} from '../types';
import { compressImageFile } from '../utils/imageUtils';
import { ModalPortal } from './ModalPortal';
import {
  CreditCard,
  Copy,
  Check,
  Upload,
  Clock,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  ShieldCheck,
  Eye,
  X,
  Building2,
} from 'lucide-react';

export const SubscriptionView: React.FC = () => {
  const { user, company, subscription: ctxSub, refreshSubscription } = useAuth();

  const [subscription, setSubscription] = useState<CompanySubscriptionInfo | null>(ctxSub);
  const [paymentDetails, setPaymentDetails] = useState<PaymentReceivingDetails | null>(null);
  const [payments, setPayments] = useState<SubscriptionPayment[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [selectedTier, setSelectedTier] = useState<SubscriptionTier>(
    ctxSub?.subscriptionTier === 'business' ? 'business' : 'pro'
  );
  const [billingCycle, setBillingCycle] = useState<BillingCycle>('monthly');

  const [transferReference, setTransferReference] = useState('');
  const [notes, setNotes] = useState('');
  const [evidenceImage, setEvidenceImage] = useState('');
  const [evidenceFileName, setEvidenceFileName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitSuccess, setSubmitSuccess] = useState<string | null>(null);

  const [previewEvidence, setPreviewEvidence] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/subscription/status', {
        headers: {
          'x-user-id': user.id,
          'x-company-id': user.companyId,
        },
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to load subscription details.');
      }
      setSubscription(data.subscription || null);
      if (data.subscription?.subscriptionTier === 'business') {
        setSelectedTier('business');
      }
      setPaymentDetails(data.paymentDetails || null);
      setPayments(data.payments || []);
    } catch (err: any) {
      setError(err.message || 'Unable to load subscription billing details.');
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleCopy = (label: string, value: string) => {
    if (!value) return;
    navigator.clipboard?.writeText(value).catch(() => {});
    setCopiedField(label);
    setTimeout(() => setCopiedField(null), 1800);
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setSubmitError(null);

    if (!file.type.startsWith('image/')) {
      setSubmitError('Please upload an image file (JPG, PNG, or WEBP screenshot).');
      return;
    }

    try {
      const compressed = await compressImageFile(file, 1400, 0.8);
      setEvidenceImage(compressed);
      setEvidenceFileName(file.name);
    } catch {
      setSubmitError('Could not process the selected image file. Please try another screenshot.');
    }
  };

  const handleSubmitPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setSubmitError(null);
    setSubmitSuccess(null);

    if (!evidenceImage) {
      setSubmitError('Please upload a transfer screenshot or receipt image before submitting.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/subscription/payments', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-user-id': user.id,
          'x-company-id': user.companyId,
        },
        body: JSON.stringify({
          planTier: selectedTier,
          billingCycle,
          transferReference: transferReference.trim(),
          evidenceImage,
          notes: notes.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to submit payment evidence.');
      }

      setSubmitSuccess(
        data.message ||
          `Payment evidence submitted and marked Pending Review. Your ${STOQWISE_PLAN_CONFIG[selectedTier].label} subscription activates after manual verification.`
      );
      setTransferReference('');
      setNotes('');
      setEvidenceImage('');
      setEvidenceFileName('');
      await Promise.all([loadData(), refreshSubscription()]);
    } catch (err: any) {
      setSubmitError(err.message || 'Unable to submit payment evidence.');
    } finally {
      setSubmitting(false);
    }
  };

  const activeSub = subscription || ctxSub;
  const proMonthlyPriceNgn =
    paymentDetails?.proPriceNgn ?? activeSub?.proPriceNgn ?? 10000;
  const proAnnualPriceNgn =
    paymentDetails?.annualPriceNgn ?? activeSub?.annualPriceNgn ?? 100000;
  const bizMonthlyPriceNgn =
    paymentDetails?.businessPriceNgn ?? activeSub?.businessPriceNgn ?? 15000;
  const bizAnnualPriceNgn =
    paymentDetails?.businessAnnualPriceNgn ?? activeSub?.businessAnnualPriceNgn ?? 150000;
  const selectedPlanDef = STOQWISE_PLAN_CONFIG[selectedTier];
  const monthlyPriceNgn =
    selectedTier === 'business'
      ? bizMonthlyPriceNgn
      : (activeSub?.lockedMonthlyPriceNgn ?? proMonthlyPriceNgn);
  const annualPriceNgn =
    selectedTier === 'business'
      ? bizAnnualPriceNgn
      : (activeSub?.lockedAnnualPriceNgn ?? proAnnualPriceNgn);
  const selectedPriceNgn = billingCycle === 'annual' ? annualPriceNgn : monthlyPriceNgn;
  const selectedDurationDays = billingCycle === 'annual' ? 365 : 30;
  const trialDays = activeSub?.trialDays ?? paymentDetails?.trialDays ?? 14;
  const currentTierLabel =
    activeSub?.subscriptionTier === 'business' ? 'STOQWISE BUSINESS' : 'STOQWISE PRO';

  const statusMeta = (() => {
    switch (activeSub?.effectiveStatus) {
      case 'active':
        return {
          label: `${currentTierLabel} Active`,
          dot: 'bg-emerald-500',
          tone: 'text-emerald-300',
          desc: activeSub.subscriptionEndsAt
            ? `Active through ${new Date(activeSub.subscriptionEndsAt).toLocaleDateString('en-NG', {
                year: 'numeric',
                month: 'short',
                day: 'numeric',
              })} (${activeSub.daysRemaining} day(s) remaining · up to ${activeSub.maxBranches} branches & ${activeSub.maxWorkers} workers)`
            : `Full unrestricted access enabled (up to ${activeSub.maxBranches} branches & ${activeSub.maxWorkers} workers)`,
        };
      case 'trial':
        return {
          label: `${trialDays}-Day Free Trial`,
          dot: 'bg-[#FF922E]',
          tone: 'text-[#FF922E]',
          desc: activeSub.trialEndsAt
            ? `${activeSub.daysRemaining} day(s) left — trial ends ${new Date(
                activeSub.trialEndsAt
              ).toLocaleDateString('en-NG', {
                year: 'numeric',
                month: 'short',
                day: 'numeric',
              })}`
            : 'Unrestricted access during trial',
        };
      case 'suspended':
        return {
          label: 'Account Suspended',
          dot: 'bg-rose-500',
          tone: 'text-rose-300',
          desc:
            activeSub.suspendedReason ||
            'Operational access paused by STOQWISE administration.',
        };
      default:
        return {
          label: 'Trial or Subscription Expired',
          dot: 'bg-amber-400',
          tone: 'text-amber-300',
          desc: 'Read-only custody mode: existing parcels can be viewed and collected. Subscribe to STOQWISE PRO or STOQWISE BUSINESS to resume full operations.',
        };
    }
  })();

  return (
    <div className="space-y-6 pb-8">
      {/* Architectural Navy Hero Header */}
      <div className="rounded-3xl bg-stoq-navy-mesh text-white p-6 sm:p-8 shadow-lg shadow-[#101C36]/15 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
        <div className="space-y-2 max-w-2xl">
          <p className="text-xs font-bold uppercase tracking-wider text-[#FF922E] flex items-center gap-1.5">
            <span className="w-1.5 h-1.5 rounded-full bg-[#FF922E]" />
            <span>STOQWISE Billing &amp; Plan</span>
          </p>
          <h1 className="text-xl sm:text-2xl font-bold text-white tracking-tight">
            {company?.name || 'Company'} Subscription
          </h1>
          <div className="flex items-center gap-2 text-xs sm:text-sm font-semibold">
            <span className={`w-2 h-2 rounded-full ${statusMeta.dot}`} />
            <span className={statusMeta.tone}>{statusMeta.label}</span>
          </div>
          <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
            {statusMeta.desc}
          </p>
        </div>

        <div className="rounded-2xl bg-white/[0.07] border border-white/15 p-3.5 shrink-0 min-w-[270px] space-y-2">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-300 block">
            Select Billing Cycle ({selectedPlanDef.shortLabel})
          </span>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setBillingCycle('monthly')}
              className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                billingCycle === 'monthly'
                  ? 'bg-white text-[#101C36] border-white shadow-sm'
                  : 'bg-white/5 text-white border-white/15 hover:bg-white/10'
              }`}
            >
              <span className="text-[10px] font-bold uppercase tracking-wider block opacity-75">
                Monthly
              </span>
              <span className="text-base font-bold tabular-nums">
                ₦{monthlyPriceNgn.toLocaleString()}
              </span>
              <span className="text-[10px] block opacity-75">30 days</span>
            </button>
            <button
              type="button"
              onClick={() => setBillingCycle('annual')}
              className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                billingCycle === 'annual'
                  ? 'bg-white text-[#101C36] border-white shadow-sm'
                  : 'bg-white/5 text-white border-white/15 hover:bg-white/10'
              }`}
            >
              <span className="text-[10px] font-bold uppercase tracking-wider block opacity-75">
                Annual
              </span>
              <span className="text-base font-bold tabular-nums">
                ₦{annualPriceNgn.toLocaleString()}
              </span>
              <span className="text-[10px] block opacity-75">365 days</span>
            </button>
          </div>
        </div>
      </div>

      {/* Plan Comparison & Selection: STOQWISE PRO vs STOQWISE BUSINESS */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {(['pro', 'business'] as SubscriptionTier[]).map((tier) => {
          const def = STOQWISE_PLAN_CONFIG[tier];
          const isSelected = selectedTier === tier;
          const isCurrent = activeSub?.effectiveStatus === 'active' && activeSub?.subscriptionTier === tier;
          const tierMonthly = tier === 'business' ? bizMonthlyPriceNgn : (activeSub?.lockedMonthlyPriceNgn ?? proMonthlyPriceNgn);
          const tierAnnual = tier === 'business' ? bizAnnualPriceNgn : (activeSub?.lockedAnnualPriceNgn ?? proAnnualPriceNgn);
          return (
            <button
              key={tier}
              type="button"
              onClick={() => setSelectedTier(tier)}
              className={`text-left rounded-3xl p-5 sm:p-6 border-2 transition-all cursor-pointer ${
                isSelected
                  ? 'bg-white border-[#2457D6] shadow-md shadow-[#2457D6]/10'
                  : 'bg-white border-[#DCE6FA] hover:border-[#2457D6]/50'
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <span className="text-[11px] font-bold uppercase tracking-wider text-[#2457D6]">
                    {tier === 'business' ? 'Higher Capacity' : 'Standard Plan'}
                  </span>
                  <h2 className="text-lg font-bold text-[#101C36] mt-0.5">{def.label}</h2>
                </div>
                <div className="flex flex-col items-end gap-1">
                  {isCurrent && (
                    <span className="text-[10px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                      Current Plan
                    </span>
                  )}
                  <span
                    className={`w-5 h-5 rounded-full border-2 flex items-center justify-center ${
                      isSelected ? 'border-[#2457D6] bg-[#2457D6] text-white' : 'border-slate-300'
                    }`}
                  >
                    {isSelected && <Check className="w-3 h-3" />}
                  </span>
                </div>
              </div>

              <div className="mt-3 flex items-baseline gap-2">
                <span className="text-2xl font-bold text-[#101C36] tabular-nums">
                  ₦{(billingCycle === 'annual' ? tierAnnual : tierMonthly).toLocaleString()}
                </span>
                <span className="text-xs font-semibold text-slate-500">
                  / {billingCycle === 'annual' ? 'year (365 days)' : 'month (30 days)'}
                </span>
              </div>

              <p className="text-xs text-slate-600 mt-1.5">{def.tagline}</p>

              <div className="mt-4 pt-4 border-t border-[#EEF4FF] grid grid-cols-2 gap-2 text-xs font-bold text-[#101C36]">
                <div className="rounded-xl bg-[#EEF4FF] border border-[#C5D6F5] px-3 py-2">
                  <span className="text-[10px] font-semibold text-slate-500 block uppercase">Max Branches</span>
                  <span className="text-sm tabular-nums">{def.maxBranches} branches</span>
                </div>
                <div className="rounded-xl bg-[#EEF4FF] border border-[#C5D6F5] px-3 py-2">
                  <span className="text-[10px] font-semibold text-slate-500 block uppercase">Max Workers</span>
                  <span className="text-sm tabular-nums">{def.maxWorkers} workers</span>
                </div>
              </div>

              <ul className="mt-3 space-y-1 text-xs text-slate-600">
                <li className="flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  <span>
                    {tier === 'business'
                      ? 'Includes ALL STOQWISE PRO features'
                      : 'All core parcels, AI scanner, World Search & exports'}
                  </span>
                </li>
                <li className="flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  <span>
                    {tier === 'business'
                      ? 'Double branch & staff capacity (4 branches, 6 workers)'
                      : 'Up to 2 branches and 3 worker accounts'}
                  </span>
                </li>
              </ul>
            </button>
          );
        })}
      </div>

      {error && (
        <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-center gap-2.5">
          <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Split Layout: Payment Instructions & Manual Proof Upload */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Column: Plan Entitlements & Bank Transfer Details */}
        <div className="lg:col-span-5 space-y-5">
          <div className="bg-white rounded-3xl border border-[#DCE6FA] p-6 space-y-5 shadow-xs">
            <div>
              <h2 className="text-base font-bold text-[#101C36] flex items-center gap-2">
                <Building2 className="w-4 h-4 text-[#2457D6]" />
                <span>Official STOQWISE Payment Account</span>
              </h2>
              <p className="text-xs text-slate-500 mt-1">
                Transfer <strong>₦{selectedPriceNgn.toLocaleString()}</strong> for <strong>{selectedPlanDef.label}</strong> ({billingCycle === 'annual' ? 'Annual · 365 days' : 'Monthly · 30 days'}) to the account below, then upload your receipt for verification.
              </p>
            </div>

            {loading && !paymentDetails ? (
              <div className="py-6 text-xs text-slate-500">Loading current payment account...</div>
            ) : (
              <div className="rounded-2xl bg-[#EEF4FF] border border-[#C5D6F5] divide-y divide-[#DCE6FA]">
                <div className="px-4 py-3 flex items-center justify-between gap-2">
                  <div>
                    <span className="text-[11px] font-semibold text-slate-500 block">Bank Name</span>
                    <span className="text-sm font-bold text-[#101C36]">
                      {paymentDetails?.bankName || 'PalmPay'}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleCopy('bank', paymentDetails?.bankName || 'PalmPay')}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white border border-[#C5D6F5] text-xs font-semibold text-[#2457D6] hover:bg-[#DCE6FA] cursor-pointer"
                  >
                    {copiedField === 'bank' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copiedField === 'bank' ? 'Copied' : 'Copy'}</span>
                  </button>
                </div>

                <div className="px-4 py-3 flex items-center justify-between gap-2">
                  <div>
                    <span className="text-[11px] font-semibold text-slate-500 block">Account Name</span>
                    <span className="text-sm font-bold text-[#101C36]">
                      {paymentDetails?.accountName || 'OGADINMA PRINCE UCHENDU'}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      handleCopy(
                        'acctName',
                        paymentDetails?.accountName || 'OGADINMA PRINCE UCHENDU'
                      )
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white border border-[#C5D6F5] text-xs font-semibold text-[#2457D6] hover:bg-[#DCE6FA] cursor-pointer"
                  >
                    {copiedField === 'acctName' ? (
                      <Check className="w-3.5 h-3.5" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    <span>{copiedField === 'acctName' ? 'Copied' : 'Copy'}</span>
                  </button>
                </div>

                <div className="px-4 py-3 flex items-center justify-between gap-2">
                  <div>
                    <span className="text-[11px] font-semibold text-slate-500 block">Account Number</span>
                    <span className="text-base font-mono font-bold text-[#2457D6] tracking-wider tabular-nums">
                      {paymentDetails?.accountNumber || '09126254032'}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      handleCopy('acctNum', paymentDetails?.accountNumber || '09126254032')
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white border border-[#C5D6F5] text-xs font-semibold text-[#2457D6] hover:bg-[#DCE6FA] cursor-pointer"
                  >
                    {copiedField === 'acctNum' ? (
                      <Check className="w-3.5 h-3.5" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    <span>{copiedField === 'acctNum' ? 'Copied' : 'Copy'}</span>
                  </button>
                </div>

                <div className="px-4 py-3 flex items-center justify-between gap-2">
                  <div>
                    <span className="text-[11px] font-semibold text-slate-500 block">
                      {billingCycle === 'annual' ? 'Annual Plan Amount (365 Days)' : 'Monthly Plan Amount (30 Days)'}
                    </span>
                    <span className="text-sm font-bold text-[#101C36] tabular-nums">
                      ₦{selectedPriceNgn.toLocaleString()}
                    </span>
                  </div>
                  <span className="text-[11px] font-semibold text-slate-500">
                    Include code {company?.code || ''}
                  </span>
                </div>
              </div>
            )}

            <div className="pt-2 border-t border-[#DCE6FA] space-y-2">
              <p className="text-xs font-bold text-[#101C36] flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-[#2457D6]" />
                <span>Included in {selectedPlanDef.label}</span>
              </p>
              <ul className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-xs text-slate-600">
                <li className="flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  <span>Unlimited parcels</span>
                </li>
                <li className="flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  <span>Network World Search</span>
                </li>
                <li className="flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  <span>Multi-branch terminals</span>
                </li>
                <li className="flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  <span>Staff access &amp; roles</span>
                </li>
                <li className="flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  <span>Custom PDF waybills</span>
                </li>
                <li className="flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  <span>Excel (.xlsx) export</span>
                </li>
              </ul>
            </div>
          </div>
        </div>

        {/* Right Column: Submit Payment Evidence */}
        <div className="lg:col-span-7">
          <div className="bg-white rounded-3xl border border-[#DCE6FA] p-6 sm:p-7 space-y-5 shadow-xs">
            <div>
              <h2 className="text-base font-bold text-[#101C36] flex items-center gap-2">
                <CreditCard className="w-4 h-4 text-[#FF922E]" />
                <span>Submit Payment Evidence for Approval</span>
              </h2>
              <p className="text-xs text-slate-500 mt-1">
                Payments enter <strong>Pending Review</strong> upon upload and never auto-activate. Once confirmed, your <strong>{selectedPlanDef.label}</strong> ({billingCycle === 'annual' ? 'Annual' : 'Monthly'}) access activates for {selectedDurationDays} days with up to {selectedPlanDef.maxBranches} branches and {selectedPlanDef.maxWorkers} workers.
              </p>
            </div>

            {submitError && (
              <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                <span>{submitError}</span>
              </div>
            )}

            {submitSuccess && (
              <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>{submitSuccess}</span>
              </div>
            )}

            <form onSubmit={handleSubmitPayment} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-[#101C36] mb-1.5">
                  Transfer Reference / Sender Bank Name (Optional)
                </label>
                <input
                  type="text"
                  value={transferReference}
                  onChange={(e) => setTransferReference(e.target.value)}
                  placeholder="e.g. GTB Ref 0094821 or Paid from Chinez Groups"
                  className="w-full px-3.5 py-2.5 min-h-[44px] bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl text-sm text-[#101C36] placeholder:text-slate-500 focus:bg-white focus:border-[#2457D6] focus:outline-none focus:ring-3 focus:ring-[#2457D6]/15"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#101C36] mb-1.5">
                  Payment Receipt / Transfer Screenshot *
                </label>
                <label className="flex flex-col items-center justify-center p-5 rounded-2xl border-2 border-dashed border-[#C5D6F5] bg-[#EEF4FF]/60 hover:bg-[#EEF4FF] transition-colors cursor-pointer text-center">
                  <Upload className="w-6 h-6 text-[#2457D6] mb-2" />
                  <span className="text-xs font-bold text-[#101C36]">
                    {evidenceFileName ? evidenceFileName : 'Click to upload transfer screenshot (JPG or PNG)'}
                  </span>
                  <span className="text-[11px] text-slate-500 mt-0.5">
                    Clearly showing amount ₦{selectedPriceNgn.toLocaleString()}, date, and recipient account
                  </span>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={handleFileChange}
                    className="hidden"
                  />
                </label>

                {evidenceImage && (
                  <div className="mt-3 relative inline-block">
                    <img
                      src={evidenceImage}
                      alt="Payment screenshot preview"
                      className="max-h-44 rounded-xl border border-[#C5D6F5] object-contain bg-slate-50"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        setEvidenceImage('');
                        setEvidenceFileName('');
                      }}
                      className="absolute -top-2 -right-2 p-1 rounded-full bg-[#101C36] text-white hover:bg-rose-600 cursor-pointer"
                      aria-label="Remove uploaded screenshot"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#101C36] mb-1.5">
                  Additional Notes (Optional)
                </label>
                <textarea
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Optional sender account name or transfer time"
                  className="w-full px-3.5 py-2.5 bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl text-sm text-[#101C36] placeholder:text-slate-500 focus:bg-white focus:border-[#2457D6] focus:outline-none focus:ring-3 focus:ring-[#2457D6]/15"
                />
              </div>

              <div className="pt-2">
                <button
                  type="submit"
                  disabled={submitting || !evidenceImage}
                  className="w-full sm:w-auto px-6 py-3 min-h-[44px] bg-gradient-to-r from-[#2457D6] to-[#1D46B8] hover:from-[#1D46B8] hover:to-[#16389A] disabled:from-slate-200 disabled:to-slate-200 disabled:text-slate-500 text-white font-bold text-xs sm:text-sm rounded-xl transition-all cursor-pointer disabled:cursor-not-allowed shadow-sm"
                >
                  {submitting ? 'Submitting Payment Proof...' : 'Submit Payment for Review'}
                </button>
              </div>
            </form>
          </div>
        </div>
      </div>

      {/* Payment History Table */}
      <div className="bg-white rounded-3xl border border-[#DCE6FA] overflow-hidden shadow-xs">
        <div className="px-6 py-4 bg-[#EEF4FF] border-b border-[#DCE6FA] flex items-center justify-between gap-2">
          <div>
            <h2 className="text-sm sm:text-base font-bold text-[#101C36]">
              Subscription Payment History
            </h2>
            <p className="text-xs text-slate-600">
              Complete record of submitted transfers, approval status, and covered Pro periods.
            </p>
          </div>
          <span className="text-xs font-bold text-[#2457D6] tabular-nums">
            {payments.length} record(s)
          </span>
        </div>

        {payments.length === 0 ? (
          <div className="p-10 text-center text-xs text-slate-500">
            No subscription payment submissions recorded yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs sm:text-sm">
              <thead className="bg-white text-slate-500 text-[11px] uppercase font-bold tracking-wider border-b border-[#DCE6FA]">
                <tr>
                  <th className="py-3.5 px-6">Submitted</th>
                  <th className="py-3.5 px-4">Amount</th>
                  <th className="py-3.5 px-4">Reference / Account</th>
                  <th className="py-3.5 px-4">Status</th>
                  <th className="py-3.5 px-4">Pro Period / Notes</th>
                  <th className="py-3.5 px-6 text-right">Receipt</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EEF4FF]">
                {payments.map((p) => (
                  <tr key={p.id} className="hover:bg-[#EEF4FF]/60 transition-colors">
                    <td className="py-3.5 px-6 whitespace-nowrap tabular-nums text-slate-600">
                      {new Date(p.createdAt).toLocaleString()}
                    </td>
                    <td className="py-3.5 px-4 font-bold text-[#101C36] tabular-nums whitespace-nowrap">
                      ₦{Number(p.amountNgn || 0).toLocaleString()}
                      <span className="block text-[11px] font-semibold text-slate-500">
                        {p.planName}
                      </span>
                    </td>
                    <td className="py-3.5 px-4">
                      <p className="font-mono font-semibold text-[#101C36] text-xs">
                        {p.transferReference || 'No reference entered'}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        Paid to {p.bankNameUsed} · {p.accountNumberUsed}
                      </p>
                    </td>
                    <td className="py-3.5 px-4 whitespace-nowrap">
                      {p.status === 'approved' && (
                        <span className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-700">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Approved</span>
                        </span>
                      )}
                      {p.status === 'pending' && (
                        <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#B85908]">
                          <Clock className="w-3.5 h-3.5 text-[#FF922E]" />
                          <span>Pending Review</span>
                        </span>
                      )}
                      {p.status === 'rejected' && (
                        <span className="inline-flex items-center gap-1.5 text-xs font-bold text-rose-700">
                          <XCircle className="w-3.5 h-3.5" />
                          <span>Rejected</span>
                        </span>
                      )}
                    </td>
                    <td className="py-3.5 px-4 text-xs text-slate-600">
                      {p.status === 'approved' && p.subscriptionStartAt && p.subscriptionEndAt ? (
                        <span className="tabular-nums font-medium text-[#101C36]">
                          {new Date(p.subscriptionStartAt).toLocaleDateString()} –{' '}
                          {new Date(p.subscriptionEndAt).toLocaleDateString()}
                        </span>
                      ) : p.status === 'rejected' ? (
                        <span className="text-rose-700">
                          {p.rejectionReason || 'Payment evidence could not be confirmed.'}
                        </span>
                      ) : (
                        <span>Awaiting verification</span>
                      )}
                    </td>
                    <td className="py-3.5 px-6 text-right whitespace-nowrap">
                      {p.evidenceImage && p.evidenceImage !== 'manual-admin-entry' ? (
                        <button
                          type="button"
                          onClick={() => setPreviewEvidence(p.evidenceImage)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-[#EEF4FF] hover:bg-[#DCE6FA] text-[#2457D6] font-bold text-xs cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span>View</span>
                        </button>
                      ) : (
                        <span className="text-[11px] font-semibold text-slate-500">Admin Recorded</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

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
                className="absolute top-3 right-3 p-2 rounded-full bg-[#101C36] text-white hover:bg-slate-800 cursor-pointer"
                aria-label="Close receipt preview"
              >
                <X className="w-4 h-4" />
              </button>
              <img
                src={previewEvidence}
                alt="Submitted transfer receipt"
                className="max-h-[80vh] w-auto mx-auto rounded-2xl object-contain"
              />
            </div>
          </div>
        </ModalPortal>
      )}
    </div>
  );
};
